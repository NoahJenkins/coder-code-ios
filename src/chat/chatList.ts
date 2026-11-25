/**
 * The chat list query, as the web UI builds it (site/src/api/queries/chats.ts
 * getChatListQueryString and ChatSearchDialog): filters become `key:value`
 * terms of `q`, free text becomes `search:"…"`, and pages hold 50 chats.
 */
import type { Chat, ChatStatus, ChatWatchEvent } from "@/api/typesGenerated";

export const CHAT_PAGE_SIZE = 50;

export type PrStatus = "draft" | "open" | "merged" | "closed" | "none";
export type ChatSource = "created_by_me" | "shared_with_me";

export interface ChatFilters {
	archived: boolean;
	unreadOnly: boolean;
	statuses: ChatStatus[];
	prStatuses: PrStatus[];
	/** Empty: the server default (your chats). */
	sources: ChatSource[];
}

export const DEFAULT_FILTERS: ChatFilters = {
	archived: false,
	unreadOnly: false,
	statuses: [],
	prStatuses: [],
	sources: [],
};

/** The status choices, as the web groups them ("Working" is running and interrupting). */
export const STATUS_CHOICES: { label: string; statuses: ChatStatus[] }[] = [
	{ label: "Needs input", statuses: ["requires_action"] },
	{ label: "Working", statuses: ["running", "interrupting"] },
	{ label: "Paused", statuses: ["paused"] },
	{ label: "Idle", statuses: ["waiting"] },
	{ label: "Error", statuses: ["error"] },
];

export const PR_CHOICES: { label: string; value: PrStatus }[] = [
	{ label: "Open", value: "open" },
	{ label: "Draft", value: "draft" },
	{ label: "Merged", value: "merged" },
	{ label: "Closed", value: "closed" },
	{ label: "No PR", value: "none" },
];

const ALL_STATUSES = STATUS_CHOICES.flatMap((c) => c.statuses);

/** The `q` parameter for filters and search text. */
export const chatListQuery = (filters: ChatFilters, search: string): string => {
	const terms = [`archived:${filters.archived}`];
	if (filters.prStatuses.length > 0) terms.push(`pr_status:${filters.prStatuses.join(",")}`);
	if (filters.unreadOnly) terms.push("has_unread:true");
	// All statuses selected is the same as none.
	const statuses = [...new Set(filters.statuses)];
	if (statuses.length > 0 && statuses.length < ALL_STATUSES.length) terms.push(`status:${statuses.join(",")}`);
	if (filters.sources.length > 0) terms.push(`source:${filters.sources.join(",")}`);
	const text = search.replace(/"/g, "").trim();
	if (text) terms.push(`search:"${text}"`);
	return terms.join(" ");
};

/** How many filters differ from the default (for the filter button). */
export const activeFilterCount = (f: ChatFilters) =>
	(f.archived ? 1 : 0) + (f.unreadOnly ? 1 : 0) + (f.statuses.length > 0 ? 1 : 0) + (f.prStatuses.length > 0 ? 1 : 0) + (f.sources.length > 0 ? 1 : 0);

/** Pinned chats first in pin order, then the newest. */
export const sortChats = (chats: readonly Chat[]): Chat[] =>
	chats.slice().sort((a, b) => {
		if (a.pin_order !== b.pin_order) {
			if (a.pin_order === 0) return 1;
			if (b.pin_order === 0) return -1;
			return a.pin_order - b.pin_order;
		}
		return b.updated_at.localeCompare(a.updated_at);
	});

/**
 * Applies one watch event to a list. An archive arrives as "deleted" or as
 * an archived chat; an unarchive as a chat that is not archived. The
 * archived view keeps the archived chats instead.
 */
export const applyWatchEvent = (chats: Chat[], event: ChatWatchEvent, archivedView = false): Chat[] => {
	const { chat } = event;
	// Subagent chats show inside their parent chat, not in the list.
	if (chat.parent_chat_id) return chats;
	const belongs = event.kind !== "deleted" ? chat.archived === archivedView : archivedView && chat.archived;
	if (!belongs) return chats.filter((c) => c.id !== chat.id);
	const index = chats.findIndex((c) => c.id === chat.id);
	if (index === -1) return sortChats([chat, ...chats]);
	const next = chats.slice();
	next[index] = { ...chats[index], ...chat };
	return sortChats(next);
};

/** Why a chat cannot be archived now, as the web says; null when it can. */
export const archiveBlockedReason = (chat: Chat): string | null => {
	const all = [chat, ...(chat.children ?? [])];
	if (all.some((c) => c.status === "running" || c.status === "requires_action" || c.status === "interrupting")) {
		return "Interrupt or wait for the agent to finish first.";
	}
	if (all.some((c) => c.status === "paused")) return "Finish editing the queued message first.";
	return null;
};
