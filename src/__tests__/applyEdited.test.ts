import type { ChatMessage } from "@/api/typesGenerated";
import { applyEdited, createTimeline } from "@/chat/timeline";

const msg = (id: number) => ({ id, role: "user", content: [] }) as unknown as ChatMessage;

describe("applyEdited", () => {
	it("drops the deleted messages and adds the new ones", () => {
		const state = { ...createTimeline("c"), messages: [msg(1), msg(2), msg(3), msg(4)] };
		const next = applyEdited(state, 3, { message: msg(5), deleted_message_ids: [3, 4] });
		expect(next.messages.map((m) => m.id)).toEqual([1, 2, 5]);
	});

	it("keeps a new turn that the stream sent before the response", () => {
		const state = { ...createTimeline("c"), messages: [msg(1), msg(5), msg(6)] };
		const next = applyEdited(state, 3, { message: msg(5), deleted_message_ids: [3, 4] });
		expect(next.messages.map((m) => m.id)).toEqual([1, 5, 6]);
	});

	it("without a deleted list, drops the edited message and later ones", () => {
		const state = { ...createTimeline("c"), messages: [msg(1), msg(3), msg(4)] };
		expect(applyEdited(state, 3, { message: msg(5) }).messages.map((m) => m.id)).toEqual([1, 5]);
	});
});
