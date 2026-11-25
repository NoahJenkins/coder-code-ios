import type { ChatMessage } from "@/api/typesGenerated";
import { applyEdited, createTimeline } from "@/chat/timeline";

const msg = (id: number) => ({ id, role: "user", content: [] }) as unknown as ChatMessage;

describe("applyEdited", () => {
	it("keeps messages before the edit, adds the new ones, and clears the queue", () => {
		const state = { ...createTimeline("c"), messages: [msg(1), msg(2), msg(3), msg(4)], queued: [{ id: 9 }] as never };
		const next = applyEdited(state, 3, { message: msg(5), deleted_message_ids: [3, 4] });
		expect(next.messages.map((m) => m.id)).toEqual([1, 2, 5]);
		expect(next.queued).toEqual([]);
	});
});
