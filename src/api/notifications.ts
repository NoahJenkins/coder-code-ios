/** The notifications inbox (web: site/src/modules/notifications/NotificationsInbox). */
import type { CoderClient } from "./client";
import type {
	InboxNotification,
	ListInboxNotificationsResponse,
	UpdateInboxNotificationReadStatusResponse,
} from "./typesGenerated";

/** The server always sends pages of 25, newest first. */
export const INBOX_PAGE_SIZE = 25;

export const listInbox = (client: CoderClient, startingBefore?: string, signal?: AbortSignal) =>
	client.request<ListInboxNotificationsResponse>("GET", "/api/v2/notifications/inbox", {
		// No other parameters: the server refuses unknown ones.
		query: startingBefore ? { starting_before: startingBefore } : undefined,
		signal,
	});

export const markInboxRead = (client: CoderClient, id: string, isRead = true) =>
	client.request<UpdateInboxNotificationReadStatusResponse>(
		"PUT",
		`/api/v2/notifications/inbox/${encodeURIComponent(id)}/read-status`,
		{ body: { is_read: isRead } },
	);

export const markAllInboxRead = (client: CoderClient) =>
	client.request<void>("PUT", "/api/v2/notifications/inbox/mark-all-as-read");

export type { InboxNotification };
