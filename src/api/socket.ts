import { AppState } from "react-native";

import type { CoderClient } from "./client";

export type SocketStatus = "connecting" | "open" | "closed";

interface Options<T> {
	client: CoderClient;
	/** Called before each attempt, so a reconnect can use fresh query values. */
	url: () => string;
	onMessage: (data: T) => void;
	onOpen?: () => void;
	onStatus?: (status: SocketStatus) => void;
	/** Called after a close. Return false to stop, for example after a build log ends. */
	shouldReconnect?: () => boolean;
}

const MIN_DELAY_MS = 1_000;
const MAX_DELAY_MS = 30_000;

/**
 * Opens a JSON WebSocket to coderd and reconnects with backoff. It also
 * reconnects at once when the app comes back to the foreground, because iOS
 * drops sockets in the background. Returns a function that closes it.
 */
export const openReconnectingSocket = <T,>({
	client,
	url,
	onMessage,
	onOpen,
	onStatus,
	shouldReconnect = () => true,
}: Options<T>): (() => void) => {
	let socket: WebSocket | null = null;
	let disposed = false;
	let delay = MIN_DELAY_MS;
	let timer: ReturnType<typeof setTimeout> | null = null;

	const schedule = (ms: number) => {
		if (disposed || timer) return;
		timer = setTimeout(() => {
			timer = null;
			void connect();
		}, ms);
	};

	const connect = async () => {
		if (disposed) return;
		onStatus?.("connecting");
		let token: string;
		try {
			token = await client.getAccessToken();
		} catch {
			onStatus?.("closed");
			return;
		}
		if (disposed) return;
		// React Native's WebSocket accepts headers as a third argument.
		const Ctor = WebSocket as unknown as new (
			url: string,
			protocols: string[] | undefined,
			options: { headers: Record<string, string> },
		) => WebSocket;
		const ws = new Ctor(url(), undefined, {
			headers: { Authorization: `Bearer ${token}` },
		});
		socket = ws;
		ws.onopen = () => {
			delay = MIN_DELAY_MS;
			onStatus?.("open");
			onOpen?.();
		};
		ws.onmessage = (event) => {
			try {
				onMessage(JSON.parse(String(event.data)) as T);
			} catch {
				// Ignore a frame that is not JSON.
			}
		};
		ws.onclose = () => {
			if (socket !== ws) return;
			socket = null;
			onStatus?.("closed");
			if (!disposed && AppState.currentState === "active" && shouldReconnect()) {
				schedule(delay);
				delay = Math.min(delay * 2, MAX_DELAY_MS);
			}
		};
		ws.onerror = () => {
			ws.close();
		};
	};

	const appStateSub = AppState.addEventListener("change", (next) => {
		if (next === "active" && !socket && !disposed && shouldReconnect()) {
			if (timer) {
				clearTimeout(timer);
				timer = null;
			}
			delay = MIN_DELAY_MS;
			void connect();
		}
	});

	void connect();

	return () => {
		disposed = true;
		appStateSub.remove();
		if (timer) clearTimeout(timer);
		const ws = socket;
		socket = null;
		ws?.close();
	};
};
