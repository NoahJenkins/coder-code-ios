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
import { ApiError, CoderClient, SessionEndedError } from "@/api/client";
import type { User } from "@/api/typesGenerated";
import { cancelPushRegistration, forgetPushOnDevice } from "@/push/push";

import {
	authorize,
	discover,
	forgetClient,
	getOrRegisterClient,
	normalizeDeploymentURL,
	type OAuthTokens,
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
	| {
			status: "signedIn";
			/** Changes with every sign-in. Key per-session state on it. */
			id: number;
			baseURL: string;
			user: User | null;
			client: CoderClient;
	  };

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

/** OAuth error codes that mean the server rejected the client itself. */
const isRejectedClient = (err: unknown) => {
	const code = (err as { code?: string } | null)?.code;
	return code === "invalid_client" || code === "unauthorized_client";
};

/**
 * One signed-in session: its tokens and the credentials its API client uses.
 * The credentials work only while the session is live. After sign-out they
 * throw, so an operation that is still running (for example a restart that
 * polls) cannot send another session's token to this deployment.
 */
class LiveSession {
	private live = true;
	private discovery: DiscoveryDocument | null = null;
	private refreshing: Promise<string | null> | null = null;
	readonly client: CoderClient;

	constructor(
		private stored: StoredSession,
		/** Called when the server rejects the refresh token or the client. */
		private readonly onRejected: () => void,
		discovery?: DiscoveryDocument,
	) {
		this.discovery = discovery ?? null;
		this.client = new CoderClient({
			baseURL: stored.baseURL,
			getAccessToken: () => this.getAccessToken(),
			refreshAccessToken: () => this.refreshAccessToken(),
		});
	}

	get baseURL() {
		return this.stored.baseURL;
	}

	end() {
		this.live = false;
	}

	private assertLive() {
		if (!this.live) throw new SessionEndedError();
	}

	async getAccessToken(): Promise<string> {
		this.assertLive();
		const { expiresAt, accessToken } = this.stored.tokens;
		if (expiresAt && expiresAt - Date.now() < REFRESH_MARGIN_MS) {
			const fresh = await this.refreshAccessToken();
			this.assertLive();
			return fresh ?? accessToken;
		}
		return accessToken;
	}

	/** Refreshes the access token once, even when many requests ask at the same time. */
	refreshAccessToken(): Promise<string | null> {
		this.assertLive();
		if (this.refreshing) return this.refreshing;
		const run = (async () => {
			const session = this.stored;
			if (session.method !== "oauth" || !session.tokens.refreshToken) return null;
			try {
				this.discovery ??= await discover(session.baseURL);
				const tokens = await refresh(this.discovery, session.clientId, session.tokens.refreshToken);
				if (!this.live) return null;
				this.stored = { ...session, tokens };
				await save(this.stored);
				return tokens.accessToken;
			} catch (err) {
				// Sign out only when the server rejects the refresh token or the
				// client. A network failure keeps the session for a later retry.
				const code = (err as { code?: string }).code;
				if (this.live && (code === "invalid_grant" || isRejectedClient(err))) {
					this.onRejected();
				}
				return null;
			}
		})();
		this.refreshing = run;
		void run.finally(() => {
			this.refreshing = null;
		});
		return run;
	}
}

export function SessionProvider({ children }: { children: ReactNode }) {
	const [state, setState] = useState<SessionState>({ status: "loading" });
	const liveRef = useRef<LiveSession | null>(null);
	const nextId = useRef(1);

	const signOut = useCallback(async () => {
		// Stop a push registration that is running, and wait for it, so it
		// cannot save a device row after the cleanup below.
		await cancelPushRegistration();
		const baseURL = liveRef.current?.baseURL ?? null;
		liveRef.current?.end();
		liveRef.current = null;
		await save(null);
		// Also covers sign-outs that cannot reach the server, such as after an
		// authentication failure: APNs unregisters on the phone, and the server
		// delete is retried at the next sign-in to this deployment.
		await forgetPushOnDevice(baseURL);
		setState({ status: "signedOut" });
	}, []);

	const start = useCallback(
		(stored: StoredSession, discovery?: DiscoveryDocument) => {
			liveRef.current?.end();
			const live = new LiveSession(stored, () => void signOut(), discovery);
			liveRef.current = live;
			return live;
		},
		[signOut],
	);

	const publish = useCallback((live: LiveSession, user: User | null) => {
		if (liveRef.current !== live) return;
		setState({ status: "signedIn", id: nextId.current++, baseURL: live.baseURL, user, client: live.client });
	}, []);

	useEffect(() => {
		let cancelled = false;
		void (async () => {
			const stored = await load();
			if (cancelled) return;
			if (!stored) {
				setState({ status: "signedOut" });
				return;
			}
			// A session saved by an older version can have a URL that the
			// current rules refuse (plain http:// to a remote host). Never send
			// its token; sign out instead.
			let urlOK = false;
			try {
				urlOK = normalizeDeploymentURL(stored.baseURL) === stored.baseURL;
			} catch {
				urlOK = false;
			}
			if (!urlOK) {
				await save(null);
				// Unregister push on the phone too. No request goes to the
				// refused URL.
				await forgetPushOnDevice(null);
				setState({ status: "signedOut" });
				return;
			}
			const live = start(stored);
			try {
				publish(live, await getMe(live.client));
			} catch (err) {
				if (err instanceof ApiError && err.status === 401) {
					await signOut();
					return;
				}
				// Stay signed in when offline, so the app opens and can retry.
				publish(live, null);
			}
		})();
		return () => {
			cancelled = true;
		};
	}, [publish, signOut, start]);

	/** Starts a new session. A failure leaves the user signed out. */
	const startNew = useCallback(
		async (stored: StoredSession, discovery?: DiscoveryDocument) => {
			const live = start(stored, discovery);
			try {
				const user = await getMe(live.client);
				await save(stored);
				publish(live, user);
			} catch (err) {
				live.end();
				if (liveRef.current === live) liveRef.current = null;
				throw err;
			}
		},
		[publish, start],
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
				// Forget a saved client only when the server rejects it (deleted
				// by an admin, or a reset database). A network failure keeps it,
				// so sign-in still works with dynamic registration turned off.
				if (saved && isRejectedClient(err)) await forgetClient(baseURL);
				throw err;
			}
			if (!tokens) return false;
			await startNew({ method: "oauth", baseURL, clientId, tokens }, discovery);
			return true;
		},
		[startNew],
	);

	const signInWithToken = useCallback(
		async (deploymentURL: string, token: string) => {
			const baseURL = normalizeDeploymentURL(deploymentURL);
			await startNew({ method: "token", baseURL, tokens: { accessToken: token.trim() } });
		},
		[startNew],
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
