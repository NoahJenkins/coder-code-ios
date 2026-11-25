import type { Chat, ChatWatchEvent } from "@/api/typesGenerated";
import { applyWatchEvent, archiveBlockedReason, chatListQuery, DEFAULT_FILTERS } from "@/chat/chatList";

const chat = (over: Partial<Chat>) =>
	({
		id: "a",
		title: "A",
		pin_order: 0,
		updated_at: "2026-11-24T10:00:00Z",
		archived: false,
		status: "waiting",
		children: [],
		...over,
	}) as Chat;
const event = (kind: ChatWatchEvent["kind"], c: Chat) => ({ kind, chat: c }) as ChatWatchEvent;

describe("chatListQuery", () => {
	it("builds the web's q terms", () => {
		expect(chatListQuery(DEFAULT_FILTERS, "")).toBe("archived:false");
		expect(
			chatListQuery(
				{
					archived: true,
					unreadOnly: true,
					statuses: ["running", "interrupting"],
					prStatuses: ["open"],
					sources: ["shared_with_me"],
				},
				' fix "login" ',
			),
		).toBe(
			'archived:true pr_status:open has_unread:true status:running,interrupting source:shared_with_me search:"fix login"',
		);
	});
	it("leaves out a status filter that selects every status", () => {
		const all = ["requires_action", "running", "interrupting", "paused", "waiting", "error"] as Chat["status"][];
		expect(chatListQuery({ ...DEFAULT_FILTERS, statuses: all }, "")).toBe("archived:false");
	});
});

describe("applyWatchEvent", () => {
	it("removes an archived chat from the active list and adds it to the archived list", () => {
		const archived = chat({ archived: true });
		expect(applyWatchEvent([chat({})], event("deleted", archived))).toEqual([]);
		expect(applyWatchEvent([], event("status_change", archived), true).map((c) => c.id)).toEqual(["a"]);
	});
	it("removes an unarchived chat from the archived list", () => {
		expect(applyWatchEvent([chat({ archived: true })], event("created", chat({})), true)).toEqual([]);
	});
	it("ignores subagent chats", () => {
		expect(applyWatchEvent([], event("created", chat({ parent_chat_id: "p" })))).toEqual([]);
	});
});

describe("archiveBlockedReason", () => {
	it("blocks while the chat or a subagent works or waits", () => {
		expect(archiveBlockedReason(chat({}))).toBeNull();
		expect(archiveBlockedReason(chat({ status: "running" }))).not.toBeNull();
		expect(archiveBlockedReason(chat({ children: [chat({ status: "paused" })] }))).not.toBeNull();
	});
});
