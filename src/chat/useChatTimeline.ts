import { useQuery } from "@tanstack/react-query";
import { useCallback, useEffect, useRef, useState } from "react";

import { getChat, getChatMessages, interruptChat, sendChatMessage } from "@/api/chats";
import { openReconnectingSocket, type SocketStatus } from "@/api/socket";
import type { ChatBusyBehavior, ChatPlanMode, ChatStreamEvent } from "@/api/typesGenerated";
import { useClient } from "@/auth/session";

import {
	applyPage,
	applySent,
	applyStreamBatch,
	createTimeline,
	lastMessageID,
	resetTransport,
	type TimelineState,
} from "./timeline";

const PAGE_SIZE = 50;

/**
 * Loads a chat's history and follows its stream. Mount it once per chat
 * (give the screen a `key`), so state never leaks between chats. The REST page loads first,
 * then the stream connects with `after_id`, so the server sends only newer
 * events.
 */
export const useChatTimeline = (chatId: string) => {
	const client = useClient();
	const [timeline, setTimeline] = useState<TimelineState>(() => createTimeline(chatId));
	const [loadError, setLoadError] = useState<Error | null>(null);
	const [loaded, setLoaded] = useState(false);
	const [socketStatus, setSocketStatus] = useState<SocketStatus>("connecting");
	const lastIDRef = useRef<number | undefined>(undefined);
	const loadingOlderRef = useRef(false);

	const chat = useQuery({
		queryKey: ["chat", chatId],
		queryFn: ({ signal }) => getChat(client, chatId, signal),
	});

	useEffect(() => {
		lastIDRef.current = lastMessageID(timeline);
	}, [timeline]);

	useEffect(() => {
		const abort = new AbortController();
		let closeSocket: (() => void) | null = null;

		void (async () => {
			try {
				const page = await getChatMessages(client, chatId, { limit: PAGE_SIZE }, abort.signal);
				if (abort.signal.aborted) return;
				setTimeline((prev) => applyPage(prev, page, { older: false }));
				lastIDRef.current = page.messages[0]?.id;
				setLoaded(true);
			} catch (err) {
				if (abort.signal.aborted) return;
				setLoadError(err as Error);
				return;
			}
			closeSocket = openReconnectingSocket<ChatStreamEvent[]>({
				client,
				url: () =>
					client.webSocketURL(`/api/v2/chats/${chatId}/stream`, {
						after_id: lastIDRef.current,
					}),
				onStatus: setSocketStatus,
				onOpen: () => setTimeline(resetTransport),
				onMessage: (events) => {
					if (Array.isArray(events) && events.length > 0) {
						setTimeline((prev) => applyStreamBatch(prev, events));
					}
				},
			});
		})();

		return () => {
			abort.abort();
			closeSocket?.();
		};
	}, [client, chatId]);

	const loadOlder = useCallback(async () => {
		const oldest = timeline.messages[0]?.id;
		if (!timeline.hasOlder || oldest === undefined || loadingOlderRef.current) return;
		loadingOlderRef.current = true;
		try {
			const page = await getChatMessages(client, chatId, {
				before_id: oldest,
				limit: PAGE_SIZE,
			});
			setTimeline((prev) => applyPage(prev, page, { older: true }));
		} finally {
			loadingOlderRef.current = false;
		}
	}, [client, chatId, timeline.hasOlder, timeline.messages]);

	const send = useCallback(
		async (
			text: string,
			options: {
				busyBehavior?: ChatBusyBehavior;
				model_config_id?: string;
				reasoning_effort?: string;
				plan_mode?: ChatPlanMode;
			} = {},
		) => {
			const res = await sendChatMessage(client, chatId, {
				content: [{ type: "text", text }],
				busy_behavior: options.busyBehavior,
				// The built-in agent's model, effort, and plan mode go with the
				// message.
				model_config_id: options.model_config_id,
				reasoning_effort: options.reasoning_effort,
				plan_mode: options.plan_mode,
			});
			const sent = res.messages ?? (res.message ? [res.message] : []);
			setTimeline((prev) => {
				const next = applySent(prev, sent);
				return res.queued_message && !next.queued.some((q) => q.id === res.queued_message?.id)
					? { ...next, queued: [...next.queued, res.queued_message] }
					: next;
			});
			return res;
		},
		[client, chatId],
	);

	const interrupt = useCallback(async () => {
		setTimeline((prev) => ({ ...prev, status: "interrupting" }));
		await interruptChat(client, chatId);
	}, [client, chatId]);

	// The stream's status is newer than the REST chat's status once it arrives.
	const status = timeline.status ?? chat.data?.status;

	return {
		chat: chat.data,
		timeline,
		status,
		loaded,
		loadError,
		socketStatus,
		loadOlder,
		send,
		interrupt,
	};
};
