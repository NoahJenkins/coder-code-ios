import type { Response as CoderResponse, ValidationError } from "./typesGenerated";

/** An error from the Coder API, with the server's message when it sent one. */
export class ApiError extends Error {
	readonly status: number;
	readonly detail?: string;
	/** Field errors, for example build parameters that failed validation. */
	readonly validations: readonly ValidationError[];

	constructor(
		status: number,
		message: string,
		detail?: string,
		validations: readonly ValidationError[] = [],
	) {
		super(message);
		this.name = "ApiError";
		this.status = status;
		this.detail = detail;
		this.validations = validations;
	}
}

/** Thrown for a request from a session that has signed out. Never retry it. */
export class SessionEndedError extends Error {
	constructor() {
		super("Signed out.");
		this.name = "SessionEndedError";
	}
}

/**
 * Supplies the deployment URL and a valid access token. The session layer
 * implements it, so the client can refresh a token and retry once.
 */
export interface Credentials {
	baseURL: string;
	getAccessToken: () => Promise<string>;
	/** Called after a 401. Returns a new token, or null when sign-in is needed. */
	refreshAccessToken: () => Promise<string | null>;
}

type Query = Record<string, string | number | boolean | undefined>;

export const buildURL = (baseURL: string, path: string, query?: Query): string => {
	const url = new URL(path, baseURL);
	for (const [key, value] of Object.entries(query ?? {})) {
		if (value !== undefined) {
			url.searchParams.set(key, String(value));
		}
	}
	return url.toString();
};

const readError = async (res: Response): Promise<ApiError> => {
	let message = `Request failed with status ${res.status}`;
	let detail: string | undefined;
	let validations: readonly ValidationError[] = [];
	try {
		const body = (await res.json()) as Partial<CoderResponse> & {
			error_description?: string;
		};
		message = body.message || body.error_description || message;
		detail = body.detail;
		validations = body.validations ?? [];
	} catch {
		// The body was not JSON. Keep the generic message.
	}
	return new ApiError(res.status, message, detail, validations);
};

export class CoderClient {
	constructor(private readonly credentials: Credentials) {}

	get baseURL(): string {
		return this.credentials.baseURL;
	}

	async request<T>(
		method: "GET" | "POST" | "PATCH" | "PUT" | "DELETE",
		path: string,
		options: {
			query?: Query;
			body?: unknown;
			signal?: AbortSignal;
			/**
			 * Resend after a 401 and a token refresh (default true). Set false
			 * for requests that depend on state checked just before them, such
			 * as workspace builds: the state can change during the refresh.
			 */
			replayAfterRefresh?: boolean;
			/** Return the body as text, not parsed JSON (for example a stored file). */
			text?: boolean;
		} = {},
	): Promise<T> {
		const send = async (token: string) =>
			fetch(buildURL(this.credentials.baseURL, path, options.query), {
				method,
				signal: options.signal,
				headers: {
					Accept: "application/json",
					Authorization: `Bearer ${token}`,
					...(options.body !== undefined
						? { "Content-Type": "application/json" }
						: {}),
				},
				body:
					options.body !== undefined ? JSON.stringify(options.body) : undefined,
			});

		let res = await send(await this.credentials.getAccessToken());
		if (res.status === 401) {
			const token = await this.credentials.refreshAccessToken();
			if (token && options.replayAfterRefresh === false) {
				throw new ApiError(401, "Your sign-in was renewed. Try the action again.");
			}
			if (token) {
				res = await send(token);
			}
		}
		if (!res.ok) {
			throw await readError(res);
		}
		if (res.status === 204) {
			return undefined as T;
		}
		const text = await res.text();
		if (options.text) return text as T;
		return (text ? JSON.parse(text) : undefined) as T;
	}

	/**
	 * Sends a file as the raw request body (the chat files API is not
	 * multipart). `body` is called again for a resend after a token refresh,
	 * because a body cannot be read twice.
	 */
	async upload<T>(
		path: string,
		options: { query?: Query; body: () => Promise<Blob>; headers: Record<string, string> },
	): Promise<T> {
		const send = async (token: string) =>
			fetch(buildURL(this.credentials.baseURL, path, options.query), {
				method: "POST",
				headers: { Accept: "application/json", Authorization: `Bearer ${token}`, ...options.headers },
				body: await options.body(),
			});
		let res = await send(await this.credentials.getAccessToken());
		if (res.status === 401) {
			const token = await this.credentials.refreshAccessToken();
			if (token) res = await send(token);
		}
		if (!res.ok) throw await readError(res);
		const text = await res.text();
		return (text ? JSON.parse(text) : undefined) as T;
	}

	/** Builds a WebSocket URL for an API path. */
	webSocketURL(path: string, query?: Query): string {
		return buildURL(this.credentials.baseURL, path, query).replace(
			/^http/,
			"ws",
		);
	}

	getAccessToken(): Promise<string> {
		return this.credentials.getAccessToken();
	}
}
