import type { InboxNotification } from "@/api/typesGenerated";

/** Newest first, without duplicates (a watch event can repeat a listed item). */
export const mergeInbox = (
	current: readonly InboxNotification[],
	incoming: readonly InboxNotification[],
): InboxNotification[] => {
	const byId = new Map<string, InboxNotification>();
	for (const n of [...current, ...incoming]) byId.set(n.id, n);
	return [...byId.values()].sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
};

/** "99+" above 99, as the web's badge. */
export const badgeText = (count: number) => (count > 99 ? "99+" : String(count));

/** The SF Symbol for the web's fallback icons; null means a URL image. */
export const inboxSymbol = (icon: string): string | null => {
	switch (icon) {
		case "":
		case "DEFAULT_ICON_OTHER":
			return "info.circle";
		case "DEFAULT_ICON_WORKSPACE":
			return "laptopcomputer";
		case "DEFAULT_ICON_ACCOUNT":
			return "person.crop.circle";
		case "DEFAULT_ICON_TEMPLATE":
			return "square.grid.2x2";
		default:
			return /^https?:\/\//.test(icon) || icon.startsWith("/") ? null : "info.circle";
	}
};

export type InboxTarget =
	| { kind: "chat"; id: string }
	| { kind: "workspace"; owner: string; name: string }
	| { kind: "url"; url: string };

/**
 * Where an action link goes. Links to this deployment's chats and
 * workspaces open in the app; everything else opens in the browser.
 */
export const inboxTarget = (url: string, baseURL: string): InboxTarget => {
	let parsed: URL;
	try {
		parsed = new URL(url, baseURL);
	} catch {
		return { kind: "url", url };
	}
	if (parsed.origin === new URL(baseURL).origin) {
		const chat = /^\/agents\/([0-9a-f-]{36})\/?$/i.exec(parsed.pathname);
		if (chat) return { kind: "chat", id: chat[1] };
		const ws = /^\/@([^/]+)\/([^/]+)\/?$/.exec(parsed.pathname);
		if (ws) {
			try {
				return { kind: "workspace", owner: decodeURIComponent(ws[1]), name: decodeURIComponent(ws[2]) };
			} catch {
				// A broken escape: let the browser handle it.
			}
		}
	}
	return { kind: "url", url: parsed.toString() };
};
