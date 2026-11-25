import type { InboxNotification } from "@/api/typesGenerated";
import { badgeText, inboxSymbol, inboxTarget, mergeInbox } from "@/notifications/inboxLogic";

const n = (id: string, at: string) => ({ id, created_at: at }) as InboxNotification;

describe("inbox", () => {
	it("merges newest first without duplicates", () => {
		expect(
			mergeInbox(
				[n("a", "2026-11-24T10:00:00Z"), n("b", "2026-11-24T09:00:00Z")],
				[n("c", "2026-11-24T11:00:00Z"), n("a", "2026-11-24T10:00:00Z")],
			).map((x) => x.id),
		).toEqual(["c", "a", "b"]);
	});
	it("caps the badge", () => {
		expect(badgeText(7)).toBe("7");
		expect(badgeText(120)).toBe("99+");
	});
	it("maps the web's fallback icons", () => {
		expect(inboxSymbol("DEFAULT_ICON_WORKSPACE")).toBe("laptopcomputer");
		expect(inboxSymbol("https://x/icon.png")).toBeNull();
	});
	it("opens chats and workspaces of this deployment in the app", () => {
		const base = "https://coder.example";
		expect(inboxTarget(`${base}/agents/6f1c2a9e-0000-4000-8000-000000000001`, base)).toEqual({
			kind: "chat",
			id: "6f1c2a9e-0000-4000-8000-000000000001",
		});
		expect(inboxTarget(`${base}/@noah/dev`, base)).toEqual({ kind: "workspace", owner: "noah", name: "dev" });
		expect(inboxTarget(`${base}/@noah/dev/builds/3`, base).kind).toBe("url");
		expect(inboxTarget("https://github.com/x", base)).toEqual({ kind: "url", url: "https://github.com/x" });
	});
});
