import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useState } from "react";

import { INBOX_PAGE_SIZE, listInbox, markAllInboxRead, markInboxRead } from "@/api/notifications";
import { openReconnectingSocket } from "@/api/socket";
import type { GetInboxNotificationResponse, InboxNotification } from "@/api/typesGenerated";
import { useClient } from "@/auth/session";

import { mergeInbox } from "./inboxLogic";

export const inboxKey = ["inbox"] as const;

interface InboxData {
	items: InboxNotification[];
	unread: number;
	/** The last page was full, so older items may exist. */
	more: boolean;
}

const useInboxQuery = () => {
	const client = useClient();
	return useQuery({
		queryKey: inboxKey,
		queryFn: async ({ signal }): Promise<InboxData> => {
			const res = await listInbox(client, undefined, signal);
			return {
				items: [...res.notifications],
				unread: res.unread_count,
				more: res.notifications.length === INBOX_PAGE_SIZE,
			};
		},
	});
};

/**
 * Keeps the inbox current while signed in: new notifications arrive on the
 * watch socket, as on the web. A reconnect reads the list again, because
 * events sent while the app was away are lost. Mount it once.
 */
export function InboxWatcher() {
	const client = useClient();
	const queryClient = useQueryClient();
	useInboxQuery();
	useEffect(
		() =>
			openReconnectingSocket<GetInboxNotificationResponse>({
				client,
				url: () =>
					client.webSocketURL("/api/v2/notifications/inbox/watch", { read_status: "unread", format: "markdown" }),
				onOpen: () => void queryClient.invalidateQueries({ queryKey: inboxKey }),
				onMessage: (msg) =>
					queryClient.setQueryData<InboxData>(inboxKey, (prev) =>
						prev
							? { ...prev, items: mergeInbox(prev.items, [msg.notification]), unread: msg.unread_count }
							: prev,
					),
			}),
		[client, queryClient],
	);
	return null;
}

/** The inbox for the bell and the inbox screen. */
export const useInbox = () => {
	const client = useClient();
	const queryClient = useQueryClient();
	const query = useInboxQuery();
	const [loadingMore, setLoadingMore] = useState(false);
	const [error, setError] = useState<string | null>(null);

	const loadMore = useCallback(async () => {
		const data = queryClient.getQueryData<InboxData>(inboxKey);
		const last = data?.items.at(-1);
		if (!data?.more || !last || loadingMore) return;
		setLoadingMore(true);
		try {
			const res = await listInbox(client, last.id);
			queryClient.setQueryData<InboxData>(inboxKey, (prev) =>
				prev
					? {
							items: mergeInbox(prev.items, res.notifications),
							unread: res.unread_count,
							more: res.notifications.length === INBOX_PAGE_SIZE,
						}
					: prev,
			);
		} catch (err) {
			setError(err instanceof Error ? err.message : "Older notifications did not load.");
		} finally {
			setLoadingMore(false);
		}
	}, [client, queryClient, loadingMore]);

	const markRead = useCallback(
		async (n: InboxNotification) => {
			if (n.read_at) return;
			try {
				const res = await markInboxRead(client, n.id);
				queryClient.setQueryData<InboxData>(inboxKey, (prev) =>
					prev
						? {
								...prev,
								items: prev.items.map((x) => (x.id === n.id ? res.notification : x)),
								unread: res.unread_count,
							}
						: prev,
				);
			} catch (err) {
				setError(err instanceof Error ? err.message : "The notification was not marked as read.");
			}
		},
		[client, queryClient],
	);

	const markAllRead = useCallback(async () => {
		try {
			await markAllInboxRead(client);
			const now = new Date().toISOString();
			queryClient.setQueryData<InboxData>(inboxKey, (prev) =>
				prev ? { ...prev, unread: 0, items: prev.items.map((x) => (x.read_at ? x : { ...x, read_at: now })) } : prev,
			);
		} catch (err) {
			setError(err instanceof Error ? err.message : "The notifications were not marked as read.");
		}
	}, [client, queryClient]);

	return { query, loadMore, loadingMore, markRead, markAllRead, error };
};
