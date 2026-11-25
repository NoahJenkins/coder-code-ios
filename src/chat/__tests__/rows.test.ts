/// <reference types="jest" />
import type { Chat, ChatMessage, ChatWatchEvent } from "@/api/typesGenerated";

import { buildRows } from "../rows";
import { applyWatchEvent } from "../useChats";

jest.mock("@/auth/session", () => ({ useClient: jest.fn() }));

const base = { chat_id: "c", created_at: "2026-11-19T00:00:00Z" };

const messages: ChatMessage[] = [
	{ ...base, id: 1, role: "user", content: [{ type: "text", text: "list files" }] },
	{
		...base,
		id: 2,
		role: "assistant",
		content: [
			{ type: "text", text: "Running ls." },
			{ type: "tool-call", tool_call_id: "t1", tool_name: "execute", args: { command: "ls" } },
		],
	},
	{ ...base, id: 3, role: "tool", content: [{ type: "tool-result", tool_call_id: "t1", result: "a\nb" }] },
	{ ...base, id: 4, role: "assistant", content: [{ type: "text", text: "Two files." }] },
];

describe("buildRows", () => {
	it("joins a turn into one assistant row and attaches tool results", () => {
		const rows = buildRows(messages, [], []);
		expect(rows.map((r) => r.kind)).toEqual(["user", "assistant"]);
		const assistant = rows[1];
		if (assistant.kind !== "assistant") throw new Error("expected assistant");
		expect(assistant.blocks).toEqual([
			{ kind: "text", text: "Running ls." },
			{ kind: "tool", id: "t1", name: "execute", args: '{\n  "command": "ls"\n}', result: "a\nb", isError: undefined },
			{ kind: "text", text: "Two files." },
		]);
	});

	it("puts a live turn after a user message in a new row", () => {
		const rows = buildRows(messages.slice(0, 1), [{ kind: "text", text: "Work" }], []);
		expect(rows.map((r) => r.key)).toEqual(["m1", "live"]);
	});

	it("shows queued messages last", () => {
		const rows = buildRows(messages.slice(0, 1), [], [
			{ id: 9, chat_id: "c", busy_behavior: "queue", created_at: base.created_at, content: [{ type: "text", text: "then test" }] },
		]);
		expect(rows.at(-1)).toEqual({
			kind: "queued",
			key: "q9",
			id: 9,
			text: "then test",
			busyBehavior: "queue",
			editing: false,
		});
	});
});

const chat = (id: string, updated: string, extra: Partial<Chat> = {}): Chat =>
	({ id, title: id, updated_at: updated, pin_order: 0, archived: false, ...extra }) as Chat;

describe("applyWatchEvent", () => {
	const list = [chat("a", "2026-11-19T02:00:00Z"), chat("b", "2026-11-19T01:00:00Z")];

	it("moves an updated chat to the top", () => {
		const next = applyWatchEvent(list, {
			kind: "status_change",
			chat: chat("b", "2026-11-19T03:00:00Z", { status: "running" }),
		} as ChatWatchEvent);
		expect(next.map((c) => c.id)).toEqual(["b", "a"]);
	});

	it("removes deleted and archived chats", () => {
		expect(applyWatchEvent(list, { kind: "deleted", chat: list[0] } as ChatWatchEvent).map((c) => c.id)).toEqual(["b"]);
		expect(
			applyWatchEvent(list, { kind: "status_change", chat: { ...list[1], archived: true } } as ChatWatchEvent).map((c) => c.id),
		).toEqual(["a"]);
	});

	it("does not add subagent chats", () => {
		const next = applyWatchEvent(list, {
			kind: "created",
			chat: chat("child", "2026-11-19T04:00:00Z", { parent_chat_id: "a" }),
		} as ChatWatchEvent);
		expect(next).toHaveLength(2);
	});
});
