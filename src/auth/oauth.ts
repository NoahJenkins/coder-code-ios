/**
 * Sign-in with the coderd OAuth2 provider.
 *
 * The app registers itself as a public client with dynamic client
 * registration (RFC 7591), once per deployment, then uses the authorization
 * code flow with PKCE. coderd accepts custom-scheme redirect URIs for native
 * apps (codersdk.ValidateRedirectURIScheme). The deployment must run with
 * `--oauth2-provider-enable`.
 */
import {
	AuthRequest,
	type DiscoveryDocument,
	exchangeCodeAsync,
	fetchDiscoveryAsync,
	refreshAsync,
	type TokenResponse,
} from "expo-auth-session";

import * as SecureStore from "expo-secure-store";

import { ApiError } from "@/api/client";

export const REDIRECT_URI = "codercode://oauth/callback";

export interface OAuthTokens {
	accessToken: string;
	refreshToken?: string;
	/** Epoch milliseconds. Undefined when the server sent no lifetime. */
	expiresAt?: number;
}

/** Normalizes user input such as "coder.example.com" to "https://coder.example.com". */
export const normalizeDeploymentURL = (input: string): string => {
	const trimmed = input.trim().replace(/\/+$/, "");
	const withScheme = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
	const url = new URL(withScheme);
	return url.origin;
};

export const discover = async (baseURL: string): Promise<DiscoveryDocument> => {
	try {
		return await fetchDiscoveryAsync(baseURL);
	} catch {
		throw new ApiError(
			404,
			"This deployment does not offer OAuth2 sign-in.",
			"Start coderd with --oauth2-provider-enable, or sign in with a session token.",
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
			"An admin must turn on dynamic client registration (PUT /api/v2/oauth2-provider/settings with dynamic_client_registration_enabled). You can also sign in with a session token.",
		);
	}
	const res = await fetch(endpoint, {
		method: "POST",
		headers: { "Content-Type": "application/json", Accept: "application/json" },
		body: JSON.stringify({
			client_name: "Coder Code for iOS",
			redirect_uris: [REDIRECT_URI],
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

const clientKey = (baseURL: string) =>
	`coder.oauth.client.${baseURL.replace(/[^A-Za-z0-9.-]/g, "_")}`;

/**
 * Returns this app's OAuth2 client ID for a deployment. The first sign-in
 * registers the client and saves its ID, so later sign-ins work even after
 * an admin turns dynamic client registration off again.
 */
export const getOrRegisterClient = async (
	discovery: DiscoveryDocument,
	baseURL: string,
): Promise<{ clientId: string; saved: boolean }> => {
	const saved = await SecureStore.getItemAsync(clientKey(baseURL));
	if (saved) return { clientId: saved, saved: true };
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
		redirectUri: REDIRECT_URI,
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
		throw new ApiError(400, message);
	}
	const token = await exchangeCodeAsync(
		{
			clientId,
			code: result.params.code,
			redirectUri: REDIRECT_URI,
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
