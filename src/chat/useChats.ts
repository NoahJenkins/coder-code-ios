import { type InfiniteData, useInfiniteQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";

import { listChats } from "@/api/chats";
import type { CoderClient } from "@/api/client";
import { openReconnectingSocket, type SocketStatus } from "@/api/socket";
import type { Chat, ChatWatchEvent } from "@/api/typesGenerated";
import { useClient } from "@/auth/session";

import {
	applyWatchEvent,
	CHAT_PAGE_SIZE,
	type ChatFilters,
	chatListQuery,
	DEFAULT_FILTERS,
	sortChats,
} from "./chatList";

export { applyWatchEvent } from "./chatList";

/** Every chat list query starts with this key (invalidate it after a change). */
export const chatsQueryKey = ["chats", "list"] as const;

/** All active chats in one list (for a workspace's chats). useChatList keeps it live. */
export const chatsQueryOptions = (client: CoderClient) => ({
	queryKey: [...chatsQueryKey, "all"] as const,
	queryFn: async ({ signal }: { signal: AbortSignal }) =>
		sortChats(await listChats(client, { q: "archived:false", limit: 100 }, signal)),
});

type Pages = InfiniteData<Chat[], number>;

const isPages = (data: unknown): data is Pages =>
	!!data && typeof data === "object" && Array.isArray((data as Pages).pages);

/**
 * Applies a watch event to every cached chat list, whatever its shape. A
 * list with filters or search is read again instead: only the server knows
 * whether the changed chat still matches it.
 */
const applyToCaches = (queryClient: ReturnType<typeof useQueryClient>, event: ChatWatchEvent) => {
	for (const [key, data] of queryClient.getQueriesData<Chat[] | Pages>({ queryKey: chatsQueryKey })) {
		// Paged keys: [...chatsQueryKey, "paged", { archived, filtered }, q].
		const view = key[3] as { archived?: boolean; filtered?: boolean } | undefined;
		if (view?.filtered) {
			void queryClient.invalidateQueries({ queryKey: key, exact: true });
			continue;
		}
		const archivedView = !!view?.archived;
		if (Array.isArray(data)) {
			queryClient.setQueryData(key, applyWatchEvent(data, event, archivedView));
		} else if (isPages(data)) {
			// A new chat goes to the first page; changes and removals apply where the chat is.
			const known = data.pages.some((p) => p.some((c) => c.id === event.chat.id));
			queryClient.setQueryData<Pages>(key, {
				...data,
				pages: data.pages.map((page, i) =>
					known || i === 0 ? applyWatchEvent(page, event, archivedView) : page,
				),
			});
		}
	}
	queryClient.setQueryData<Chat>(["chat", event.chat.id], (prev) => (prev ? { ...prev, ...event.chat } : prev));
};

/**
 * The chat list for filters and search text, 50 at a time, kept live with
 * the chat watch socket (one socket for all lists).
 */
export const useChatList = (filters: ChatFilters, search: string) => {
	const client = useClient();
	const queryClient = useQueryClient();
	const [socketStatus, setSocketStatus] = useState<SocketStatus>("connecting");
	const q = chatListQuery(filters, search);

	const query = useInfiniteQuery({
		queryKey: [
			...chatsQueryKey,
			"paged",
			{ archived: filters.archived, filtered: q !== chatListQuery({ ...DEFAULT_FILTERS, archived: filters.archived }, "") },
			q,
		],
		initialPageParam: 0,
		queryFn: ({ pageParam, signal }) => listChats(client, { q, limit: CHAT_PAGE_SIZE, offset: pageParam }, signal),
		getNextPageParam: (last, all) =>
			last.length === CHAT_PAGE_SIZE ? all.reduce((n, p) => n + p.length, 0) : undefined,
	});

	useEffect(
		() =>
			openReconnectingSocket<ChatWatchEvent>({
				client,
				url: () => client.webSocketURL("/api/v2/chats/watch"),
				onStatus: setSocketStatus,
				// Events can be missed while the socket is down, so reload once.
				onOpen: () => void queryClient.invalidateQueries({ queryKey: chatsQueryKey }),
				onMessage: (event) => applyToCaches(queryClient, event),
			}),
		[client, queryClient],
	);

	// Pages can overlap after a change moved a chat; keep one row per chat.
	const seen = new Set<string>();
	const chats = sortChats(
		(query.data?.pages ?? []).flat().filter((c) => (seen.has(c.id) ? false : (seen.add(c.id), true))),
	);
	return { ...query, chats, socketStatus };
};
