/// <reference types="jest" />
import type { ChatMessage, ChatStreamEvent } from "@/api/typesGenerated";

import {
	applyPage,
	applyStreamBatch,
	createTimeline,
	resetTransport,
} from "../timeline";

const CHAT = "chat-1";

const msg = (id: number, role: ChatMessage["role"], text = `m${id}`): ChatMessage => ({
	id,
	chat_id: CHAT,
	role,
	created_at: "2026-11-19T00:00:00Z",
	content: [{ type: "text", text }],
});

const text = (t: string): ChatStreamEvent => ({
	type: "message_part",
	chat_id: CHAT,
	message_part: { part: { type: "text", text: t } },
});

const status = (s: NonNullable<ChatStreamEvent["status"]>["status"]): ChatStreamEvent => ({
	type: "status",
	chat_id: CHAT,
	status: { status: s },
});

const message = (m: ChatMessage): ChatStreamEvent => ({
	type: "message",
	chat_id: CHAT,
	message: m,
});

describe("timeline", () => {
	it("orders a newest-first REST page ascending", () => {
		const state = applyPage(
			createTimeline(CHAT),
			{ messages: [msg(3, "assistant"), msg(2, "user")], queued_messages: [], has_more: true },
			{ older: false },
		);
		expect(state.messages.map((m) => m.id)).toEqual([2, 3]);
		expect(state.hasOlder).toBe(true);
	});

	it("merges text deltas into one live block", () => {
		const state = applyStreamBatch(createTimeline(CHAT), [
			status("running"),
			text("Hel"),
			text("lo"),
		]);
		expect(state.live).toEqual([{ kind: "text", text: "Hello" }]);
	});

	it("replaces the live turn with the durable assistant message", () => {
		let state = applyStreamBatch(createTimeline(CHAT), [status("running"), text("Hi")]);
		state = applyStreamBatch(state, [message(msg(5, "assistant", "Hi")), text("next")]);
		expect(state.messages.map((m) => m.id)).toEqual([5]);
		// Parts after the durable message belong to the next turn.
		expect(state.live).toEqual([{ kind: "text", text: "next" }]);
	});

	it("drops late parts after the turn completes", () => {
		let state = applyStreamBatch(createTimeline(CHAT), [status("running"), text("a")]);
		state = applyStreamBatch(state, [status("waiting"), text("late")]);
		expect(state.live).toEqual([{ kind: "text", text: "a" }]);
		state = applyStreamBatch(state, [status("running"), text("b")]);
		expect(state.live.at(-1)).toEqual({ kind: "text", text: "ab" });
	});

	it("buffers a history replacement across frames", () => {
		let state = applyStreamBatch(createTimeline(CHAT), [
			message(msg(1, "user")),
			message(msg(2, "assistant")),
			message(msg(3, "user")),
		]);
		state = applyStreamBatch(state, [
			{ type: "history_reset", chat_id: CHAT },
			message(msg(1, "user")),
		]);
		// The run has not ended, so the old history still shows.
		expect(state.messages.map((m) => m.id)).toEqual([1, 2, 3]);
		state = applyStreamBatch(state, [
			message(msg(2, "assistant")),
			{ type: "preview_reset", chat_id: CHAT },
		]);
		expect(state.messages.map((m) => m.id)).toEqual([1, 2]);
		expect(state.replacement).toBeNull();
	});

	it("merges tool call args and result deltas", () => {
		const state = applyStreamBatch(createTimeline(CHAT), [
			{
				type: "message_part",
				chat_id: CHAT,
				message_part: {
					part: { type: "tool-call", tool_call_id: "t1", tool_name: "execute", args_delta: '{"cmd":' },
				},
			},
			{
				type: "message_part",
				chat_id: CHAT,
				message_part: { part: { type: "tool-call", tool_call_id: "t1", args_delta: '"ls"}' } },
			},
			{
				type: "message_part",
				chat_id: CHAT,
				message_part: { part: { type: "tool-result", tool_call_id: "t1", result_delta: "a\n" } },
			},
			{
				type: "message_part",
				chat_id: CHAT,
				message_part: { part: { type: "tool-result", tool_call_id: "t1", result_delta: "b" } },
			},
		]);
		expect(state.live).toEqual([
			{ kind: "tool", id: "t1", name: "execute", args: '{"cmd":"ls"}', result: "a\nb", isError: undefined },
		]);
	});

	it("ignores events for other chats", () => {
		const state = applyStreamBatch(createTimeline(CHAT), [
			{ type: "message_part", chat_id: "sub", message_part: { part: { type: "text", text: "x" } } },
			{ type: "status", chat_id: "sub", status: { status: "running" } },
		]);
		expect(state.live).toEqual([]);
		expect(state.status).toBeUndefined();
	});

	it("keeps an error until an errored chat starts a new turn", () => {
		let state = applyStreamBatch(createTimeline(CHAT), [
			{ type: "error", chat_id: CHAT, error: { message: "boom", retryable: false } },
		]);
		expect(state.status).toBe("error");
		expect(state.error?.message).toBe("boom");
		state = applyStreamBatch(state, [status("running")]);
		expect(state.error).toBeUndefined();
	});

	it("drops transport state on reconnect", () => {
		let state = applyStreamBatch(createTimeline(CHAT), [
			status("running"),
			text("partial"),
			{ type: "history_reset", chat_id: CHAT },
		]);
		state = resetTransport(state);
		expect(state.live).toEqual([]);
		expect(state.replacement).toBeNull();
	});
});
