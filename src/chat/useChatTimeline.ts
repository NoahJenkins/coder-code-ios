import { useQuery } from "@tanstack/react-query";
import { useCallback, useEffect, useRef, useState } from "react";

import { editChatMessage, getChat, getChatMessages, interruptChat, sendChatMessage } from "@/api/chats";
import { openReconnectingSocket, type SocketStatus } from "@/api/socket";
import type { ChatBusyBehavior, ChatStreamEvent } from "@/api/typesGenerated";
import { useClient } from "@/auth/session";

import {
	applyEdited,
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
				/** Uploaded chat files, sent after the text as the web does. */
				fileIds?: readonly string[];

				/** "" ends plan mode with this message (the web's Implement). */
				plan_mode?: "plan" | "";
			} = {},
		) => {
			const res = await sendChatMessage(client, chatId, {
				content: [
					...(text ? [{ type: "text" as const, text }] : []),
					...(options.fileIds ?? []).map((file_id) => ({ type: "file" as const, file_id })),
				],
				busy_behavior: options.busyBehavior,
				...(options.plan_mode !== undefined ? { plan_mode: options.plan_mode as "plan" } : {}),
				// The built-in agent's model and effort apply per message.
				model_config_id: options.model_config_id,
				reasoning_effort: options.reasoning_effort,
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

	// A turn that ends changes what only the chat itself reports (a harness's
	// commands and context fill, a planned resume, the last error): read it
	// again.
	const refetchChat = chat.refetch;
	useEffect(() => {
		const s = timeline.status;
		if (s === "waiting" || s === "paused" || s === "error") void refetchChat();
	}, [timeline.status, refetchChat]);

	// The stream's status is newer than the REST chat's status once it arrives.
	const status = timeline.status ?? chat.data?.status;

	const edit = useCallback(
		async (messageId: number, text: string, options: { model_config_id?: string; reasoning_effort?: string } = {}) => {
			const res = await editChatMessage(client, chatId, messageId, {
				content: [{ type: "text", text }],
				model_config_id: options.model_config_id,
				reasoning_effort: options.reasoning_effort,
			});
			setTimeline((prev) => applyEdited(prev, messageId, res));
			return res;
		},
		[client, chatId],
	);

	return {
		chat: chat.data,
		timeline,
		status,
		loaded,
		loadError,
		socketStatus,
		loadOlder,
		send,
		edit,
		interrupt,
	};
};
