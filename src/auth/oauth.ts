/**
 * Sign-in with the coderd OAuth2 provider.
 *
 * The app registers itself as a public client with dynamic client
 * registration (RFC 7591), once per deployment, then uses the authorization
 * code flow with PKCE. coderd accepts custom-scheme redirect URIs for native
 * apps (codersdk.ValidateRedirectURIScheme). The deployment must run with
 * `--oauth2-provider-enable`, and an admin must allow dynamic client
 * registration (Deployment → OAuth2 applications in the web UI).
 */
import {
	AuthRequest,
	type DiscoveryDocument,
	exchangeCodeAsync,
	fetchDiscoveryAsync,
	refreshAsync,
	type TokenResponse,
} from "expo-auth-session";

import * as Linking from "expo-linking";
import * as SecureStore from "expo-secure-store";

import { ApiError } from "@/api/client";
import { IN_EXPO_GO } from "@/expoGo";

const APP_REDIRECT_URI = "codercode://oauth/callback";

/**
 * Where the sign-in page sends the browser back to. The app's own build
 * owns the codercode:// scheme. Expo Go does not, so it uses Expo Go's own
 * address for this project (exp://<dev server>/--/oauth/callback), which
 * changes with the dev server address.
 */
export const redirectUri = (): string => (IN_EXPO_GO ? Linking.createURL("oauth/callback") : APP_REDIRECT_URI);

/** The RFC 8414 metadata fields that the app uses. */
interface AuthorizationServerMetadata {
	authorization_endpoint?: unknown;
	token_endpoint?: unknown;
	revocation_endpoint?: unknown;
	registration_endpoint?: unknown;
}

const originOf = (url: string): string | null => {
	try {
		return new URL(url).origin;
	} catch {
		return null;
	}
};

/**
 * An endpoint only when it is an absolute URL on the deployment's own
 * origin. coderd is its own authorization server, so an endpoint on another
 * host is wrong or hostile: the app would send codes and refresh tokens to it.
 */
const sameOrigin = (v: unknown, origin: string): string | undefined =>
	typeof v === "string" && v && originOf(v) === origin ? v : undefined;

/**
 * Maps RFC 8414 authorization server metadata to a discovery document. Null
 * when a required endpoint is missing or is not on the deployment's origin.
 */
export const discoveryFromMetadata = (
	metadata: AuthorizationServerMetadata,
	baseURL: string,
): DiscoveryDocument | null => {
	const origin = originOf(baseURL);
	if (!origin) return null;
	const authorizationEndpoint = sameOrigin(metadata.authorization_endpoint, origin);
	const tokenEndpoint = sameOrigin(metadata.token_endpoint, origin);
	if (!authorizationEndpoint || !tokenEndpoint) return null;
	return {
		authorizationEndpoint,
		tokenEndpoint,
		revocationEndpoint: sameOrigin(metadata.revocation_endpoint, origin),
		registrationEndpoint: sameOrigin(metadata.registration_endpoint, origin),
	};
};

/** The OpenID fallback, held to the same origin rule. */
const checkedDiscovery = (doc: DiscoveryDocument, baseURL: string): DiscoveryDocument | null =>
	discoveryFromMetadata(
		{
			authorization_endpoint: doc.authorizationEndpoint,
			token_endpoint: doc.tokenEndpoint,
			revocation_endpoint: doc.revocationEndpoint,
			registration_endpoint: doc.registrationEndpoint,
		},
		baseURL,
	);

export interface OAuthTokens {
	accessToken: string;
	refreshToken?: string;
	/** Epoch milliseconds. Undefined when the server sent no lifetime. */
	expiresAt?: number;
}

export { normalizeDeploymentURL } from "./url";

/**
 * coderd publishes OAuth2 authorization server metadata (RFC 8414), not an
 * OpenID configuration: /.well-known/openid-configuration returns the web
 * UI's HTML page. The OpenID path stays as a fallback for other servers.
 */
const fetchMetadata = async (baseURL: string): Promise<DiscoveryDocument | null> => {
	const res = await fetch(`${baseURL}/.well-known/oauth-authorization-server`, {
		headers: { Accept: "application/json" },
	});
	// A redirect to another origin is not this deployment's metadata.
	if (res.url && originOf(res.url) !== originOf(baseURL)) return null;
	if (!res.ok || !(res.headers.get("content-type") ?? "").includes("json")) return null;
	return discoveryFromMetadata((await res.json()) as AuthorizationServerMetadata, baseURL);
};

export const discover = async (baseURL: string): Promise<DiscoveryDocument> => {
	try {
		const metadata = await fetchMetadata(baseURL).catch(() => null);
		const doc = metadata ?? checkedDiscovery(await fetchDiscoveryAsync(baseURL), baseURL);
		if (!doc) throw new Error("no usable discovery document");
		return doc;
	} catch {
		throw new ApiError(
			404,
			"This deployment does not offer OAuth2 sign-in.",
			"Enter the deployment's own address (its access URL). The server must run with --oauth2-provider-enable. You can also sign in with a session token.",
		);
	}
};

interface RegistrationResponse {
	client_id: string;
}

/** Registers this app as a public OAuth2 client and returns its client ID. */
export const registerClient = async (discovery: DiscoveryDocument): Promise<string> => {
	const endpoint = discovery.registrationEndpoint;
	if (!endpoint) {
		throw new ApiError(
			403,
			"This deployment does not allow app sign-in yet.",
			"An admin must turn on dynamic client registration in the web UI (Deployment → OAuth2 applications). You can also sign in with a session token.",
		);
	}
	const res = await fetch(endpoint, {
		method: "POST",
		headers: { "Content-Type": "application/json", Accept: "application/json" },
		body: JSON.stringify({
			client_name: "Coder Code for iOS",
			redirect_uris: [redirectUri()],
			grant_types: ["authorization_code", "refresh_token"],
			response_types: ["code"],
			token_endpoint_auth_method: "none",
		}),
	});
	if (!res.ok) {
		let message = `Client registration failed with status ${res.status}.`;
		try {
			const body = (await res.json()) as { error_description?: string };
			if (body.error_description) message = body.error_description;
		} catch {
			// Keep the generic message.
		}
		throw new ApiError(res.status, message);
	}
	const body = (await res.json()) as RegistrationResponse;
	return body.client_id;
};

const safeKey = (s: string) => s.replace(/[^A-Za-z0-9.-]/g, "_");

/** 32-bit FNV-1a as 8 hex digits: a short, stable key part for an exact string. */
export const fnv1a = (s: string): string => {
	let hash = 2166136261;
	for (const char of s) {
		hash ^= char.charCodeAt(0);
		hash = Math.imul(hash, 16777619);
	}
	return (hash >>> 0).toString(16).padStart(8, "0");
};

/**
 * A client is registered for one redirect URI. The app's own build keeps
 * the original key, so saved clients stay valid. Expo Go saves one client
 * per exact deployment URL and redirect URI (hashed, because the key
 * characters are limited and a lossy escape could join two addresses).
 */
const clientKey = (baseURL: string) => {
	const redirect = redirectUri();
	const base = `coder.oauth.client.${safeKey(baseURL)}`;
	return redirect === APP_REDIRECT_URI ? base : `${base}.redirect.${fnv1a(`${baseURL}\n${redirect}`)}`;
};

/**
 * True unless the server says the client does not exist. coderd answers an
 * authorization request for an unknown client with `401 invalid_client`
 * before any sign-in page. A network error counts as "exists", so it never
 * throws away a good saved client.
 */
export const clientExists = async (discovery: DiscoveryDocument, clientId: string): Promise<boolean> => {
	if (!discovery.authorizationEndpoint) return true;
	const url = new URL(discovery.authorizationEndpoint);
	url.searchParams.set("client_id", clientId);
	url.searchParams.set("response_type", "code");
	url.searchParams.set("redirect_uri", redirectUri());
	try {
		const res = await fetch(url.toString(), { headers: { Accept: "application/json" } });
		if (res.status !== 401) return true;
		const body = (await res.json().catch(() => ({}))) as { error?: string };
		return body.error !== "invalid_client";
	} catch {
		return true;
	}
};

/**
 * Returns this app's OAuth2 client ID for a deployment. The first sign-in
 * registers the client and saves its ID, so later sign-ins work even after
 * an admin turns dynamic client registration off again. A saved client that
 * the server deleted is registered again.
 */
export const getOrRegisterClient = async (
	discovery: DiscoveryDocument,
	baseURL: string,
): Promise<{ clientId: string; saved: boolean }> => {
	const saved = await SecureStore.getItemAsync(clientKey(baseURL));
	if (saved && (await clientExists(discovery, saved))) return { clientId: saved, saved: true };
	const clientId = await registerClient(discovery);
	await SecureStore.setItemAsync(clientKey(baseURL), clientId);
	return { clientId, saved: false };
};

/** Forgets a saved client ID, for example after the server deleted the client. */
export const forgetClient = (baseURL: string) => SecureStore.deleteItemAsync(clientKey(baseURL));

const toTokens = (res: TokenResponse): OAuthTokens => ({
	accessToken: res.accessToken,
	refreshToken: res.refreshToken,
	expiresAt: res.expiresIn ? (res.issuedAt + res.expiresIn) * 1000 : undefined,
});

/**
 * Opens the deployment's sign-in page in an in-app browser session and
 * returns tokens. Returns null when the user cancels.
 */
export const authorize = async (
	discovery: DiscoveryDocument,
	clientId: string,
): Promise<OAuthTokens | null> => {
	const request = new AuthRequest({
		clientId,
		redirectUri: redirectUri(),
		usePKCE: true,
	});
	const result = await request.promptAsync(discovery);
	if (result.type === "cancel" || result.type === "dismiss") {
		return null;
	}
	if (result.type !== "success") {
		const message =
			result.type === "error"
				? (result.error?.description ?? result.error?.message ?? "Sign-in failed.")
				: "Sign-in failed.";
		// Keep the OAuth error code (for example invalid_client), so the caller
		// can tell a rejected client from a network failure.
		throw Object.assign(new ApiError(400, message), {
			code: result.type === "error" ? result.error?.code : undefined,
		});
	}
	const token = await exchangeCodeAsync(
		{
			clientId,
			code: result.params.code,
			redirectUri: request.redirectUri,
			extraParams: request.codeVerifier ? { code_verifier: request.codeVerifier } : {},
		},
		discovery,
	);
	return toTokens(token);
};

export const refresh = async (
	discovery: DiscoveryDocument,
	clientId: string,
	refreshToken: string,
): Promise<OAuthTokens> => {
	const token = await refreshAsync({ clientId, refreshToken }, discovery);
	return {
		...toTokens(token),
		// Keep the old refresh token if the server did not rotate it.
		refreshToken: token.refreshToken ?? refreshToken,
	};
};
