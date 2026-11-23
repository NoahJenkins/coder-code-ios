import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";

import { listChats } from "@/api/chats";
import type { CoderClient } from "@/api/client";
import { openReconnectingSocket, type SocketStatus } from "@/api/socket";
import type { Chat, ChatWatchEvent } from "@/api/typesGenerated";
import { useClient } from "@/auth/session";

export const chatsQueryKey = ["chats", "active"] as const;

const sortChats = (chats: Chat[]): Chat[] =>
	chats.slice().sort((a, b) => {
		if (a.pin_order !== b.pin_order) {
			// Pinned chats (pin_order > 0) first, in pin order.
			if (a.pin_order === 0) return 1;
			if (b.pin_order === 0) return -1;
			return a.pin_order - b.pin_order;
		}
		return b.updated_at.localeCompare(a.updated_at);
	});

/** Applies one watch event to the cached list. Exported for tests. */
export const applyWatchEvent = (chats: Chat[], event: ChatWatchEvent): Chat[] => {
	const { chat } = event;
	if (event.kind === "deleted" || chat.archived) {
		return chats.filter((c) => c.id !== chat.id);
	}
	// Subagent chats show inside their parent chat, not in the list.
	if (chat.parent_chat_id) {
		return chats;
	}
	const index = chats.findIndex((c) => c.id === chat.id);
	if (index === -1) {
		return sortChats([chat, ...chats]);
	}
	const next = chats.slice();
	next[index] = { ...chats[index], ...chat };
	return sortChats(next);
};

/** The query for active chats. useChats adds the live socket on top. */
export const chatsQueryOptions = (client: CoderClient) => ({
	queryKey: chatsQueryKey,
	queryFn: async ({ signal }: { signal: AbortSignal }) =>
		sortChats(await listChats(client, { q: "archived:false", limit: 100 }, signal)),
});

/** The active (not archived) chats, kept live with the chat watch socket. */
export const useChats = () => {
	const client = useClient();
	const queryClient = useQueryClient();
	const [socketStatus, setSocketStatus] = useState<SocketStatus>("connecting");

	const query = useQuery(chatsQueryOptions(client));

	useEffect(
		() =>
			openReconnectingSocket<ChatWatchEvent>({
				client,
				url: () => client.webSocketURL("/api/v2/chats/watch"),
				onStatus: setSocketStatus,
				// Events can be missed while the socket is down, so reload once.
				onOpen: () => void queryClient.invalidateQueries({ queryKey: chatsQueryKey }),
				onMessage: (event) => {
					queryClient.setQueryData<Chat[]>(chatsQueryKey, (prev) =>
						prev ? applyWatchEvent(prev, event) : prev,
					);
					queryClient.setQueryData<Chat>(["chat", event.chat.id], (prev) =>
						prev ? { ...prev, ...event.chat } : prev,
					);
				},
			}),
		[client, queryClient],
	);

	return { ...query, socketStatus };
};
