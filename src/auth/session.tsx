import type { DiscoveryDocument } from "expo-auth-session";
import * as SecureStore from "expo-secure-store";
import {
	createContext,
	type ReactNode,
	useCallback,
	useContext,
	useEffect,
	useMemo,
	useRef,
	useState,
} from "react";

import { getMe } from "@/api/chats";
import { ApiError, CoderClient } from "@/api/client";
import type { User } from "@/api/typesGenerated";

import {
	authorize,
	discover,
	normalizeDeploymentURL,
	type OAuthTokens,
	forgetClient,
	getOrRegisterClient,
	refresh,
} from "./oauth";

const STORAGE_KEY = "coder.session.v1";
/** Refresh this long before the access token expires. */
const REFRESH_MARGIN_MS = 60_000;

type StoredSession =
	| { method: "oauth"; baseURL: string; clientId: string; tokens: OAuthTokens }
	| { method: "token"; baseURL: string; tokens: OAuthTokens };

type SessionState =
	| { status: "loading" }
	| { status: "signedOut" }
	| { status: "signedIn"; baseURL: string; user: User | null; client: CoderClient };

interface SessionContextValue {
	state: SessionState;
	signInWithOAuth: (deploymentURL: string) => Promise<boolean>;
	signInWithToken: (deploymentURL: string, token: string) => Promise<void>;
	signOut: () => Promise<void>;
}

const SessionContext = createContext<SessionContextValue | null>(null);

const save = (session: StoredSession | null) =>
	session
		? SecureStore.setItemAsync(STORAGE_KEY, JSON.stringify(session))
		: SecureStore.deleteItemAsync(STORAGE_KEY);

const load = async (): Promise<StoredSession | null> => {
	const raw = await SecureStore.getItemAsync(STORAGE_KEY);
	if (!raw) return null;
	try {
		return JSON.parse(raw) as StoredSession;
	} catch {
		return null;
	}
};

export function SessionProvider({ children }: { children: ReactNode }) {
	const [state, setState] = useState<SessionState>({ status: "loading" });
	const sessionRef = useRef<StoredSession | null>(null);
	const discoveryRef = useRef<DiscoveryDocument | null>(null);
	const refreshingRef = useRef<Promise<string | null> | null>(null);

	const signOut = useCallback(async () => {
		sessionRef.current = null;
		discoveryRef.current = null;
		await save(null);
		setState({ status: "signedOut" });
	}, []);

	/** Refreshes the access token once, even when many requests ask at the same time. */
	const refreshAccessToken = useCallback((): Promise<string | null> => {
		if (refreshingRef.current) return refreshingRef.current;
		const run = (async () => {
			const session = sessionRef.current;
			if (!session || session.method !== "oauth" || !session.tokens.refreshToken) {
				return null;
			}
			try {
				discoveryRef.current ??= await discover(session.baseURL);
				const tokens = await refresh(
					discoveryRef.current,
					session.clientId,
					session.tokens.refreshToken,
				);
				const next: StoredSession = { ...session, tokens };
				sessionRef.current = next;
				await save(next);
				return tokens.accessToken;
			} catch (err) {
				// Sign out only when the server rejects the refresh token or the
				// client. A network failure keeps the session for a later retry.
				const code = (err as { code?: string }).code;
				if (code === "invalid_grant" || code === "invalid_client" || code === "unauthorized_client") {
					await signOut();
				}
				return null;
			}
		})();
		refreshingRef.current = run;
		void run.finally(() => {
			refreshingRef.current = null;
		});
		return run;
	}, [signOut]);

	const getAccessToken = useCallback(async (): Promise<string> => {
		const session = sessionRef.current;
		if (!session) throw new Error("Not signed in.");
		const { expiresAt, accessToken } = session.tokens;
		if (expiresAt && expiresAt - Date.now() < REFRESH_MARGIN_MS) {
			return (await refreshAccessToken()) ?? accessToken;
		}
		return accessToken;
	}, [refreshAccessToken]);

	const activate = useCallback(
		async (session: StoredSession) => {
			sessionRef.current = session;
			const client = new CoderClient({
				baseURL: session.baseURL,
				getAccessToken,
				refreshAccessToken,
			});
			const user = await getMe(client);
			await save(session);
			setState({ status: "signedIn", baseURL: session.baseURL, user, client });
		},
		[getAccessToken, refreshAccessToken],
	);

	useEffect(() => {
		let cancelled = false;
		void (async () => {
			const stored = await load();
			if (cancelled) return;
			if (!stored) {
				setState({ status: "signedOut" });
				return;
			}
			try {
				await activate(stored);
			} catch (err) {
				if (err instanceof ApiError && err.status === 401) {
					await signOut();
					return;
				}
				// Stay signed in when offline, so the app opens and can retry.
				if (sessionRef.current) {
					const client = new CoderClient({
						baseURL: stored.baseURL,
						getAccessToken,
						refreshAccessToken,
					});
					setState({ status: "signedIn", baseURL: stored.baseURL, user: null, client });
				}
			}
		})();
		return () => {
			cancelled = true;
		};
	}, [activate, getAccessToken, refreshAccessToken, signOut]);

	/** Activates a new session. A failure leaves the user signed out. */
	const activateNew = useCallback(
		async (session: StoredSession) => {
			try {
				await activate(session);
			} catch (err) {
				sessionRef.current = null;
				throw err;
			}
		},
		[activate],
	);

	const signInWithOAuth = useCallback(
		async (deploymentURL: string): Promise<boolean> => {
			const baseURL = normalizeDeploymentURL(deploymentURL);
			const discovery = await discover(baseURL);
			const { clientId, saved } = await getOrRegisterClient(discovery, baseURL);
			let tokens: OAuthTokens | null;
			try {
				tokens = await authorize(discovery, clientId);
			} catch (err) {
				// A saved client can be gone (deleted by an admin, or a reset
				// database). Forget it, so the next attempt registers again.
				if (saved) await forgetClient(baseURL);
				throw err;
			}
			if (!tokens) return false;
			discoveryRef.current = discovery;
			await activateNew({ method: "oauth", baseURL, clientId, tokens });
			return true;
		},
		[activateNew],
	);

	const signInWithToken = useCallback(
		async (deploymentURL: string, token: string) => {
			const baseURL = normalizeDeploymentURL(deploymentURL);
			await activateNew({ method: "token", baseURL, tokens: { accessToken: token.trim() } });
		},
		[activateNew],
	);

	const value = useMemo(
		() => ({ state, signInWithOAuth, signInWithToken, signOut }),
		[state, signInWithOAuth, signInWithToken, signOut],
	);
	return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

export const useSession = (): SessionContextValue => {
	const ctx = useContext(SessionContext);
	if (!ctx) throw new Error("useSession must be used inside SessionProvider.");
	return ctx;
};

/** The API client. Only call this below the signed-in part of the tree. */
export const useClient = (): CoderClient => {
	const { state } = useSession();
	if (state.status !== "signedIn") throw new Error("Not signed in.");
	return state.client;
};
