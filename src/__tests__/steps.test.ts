import type { LiveBlock } from "@/chat/timeline";
import { foldTurn, stepsLabel, workDuration } from "@/chat/steps";

const text = (t: string): LiveBlock => ({ kind: "text", text: t });
const think = (t: string): LiveBlock => ({ kind: "reasoning", text: t });
const tool = (id: string, name = "execute"): LiveBlock => ({ kind: "tool", id, name, args: "{}", result: "ok" });

const shape = (blocks: LiveBlock[], live = false) =>
	foldTurn(blocks, live).map((p) =>
		p.kind === "steps" ? `steps(${p.blocks.map((b) => b.index).join(",")})` : `${p.index}`,
	);

describe("foldTurn", () => {
	it("folds work and narration, and keeps the answer", () => {
		expect(shape([text("plan"), think("t"), tool("a"), text("mid"), tool("b"), text("answer")])).toEqual([
			"steps(0,1,2,3,4)",
			"5",
		]);
	});

	it("keeps all text visible while the turn is live", () => {
		expect(shape([text("plan"), tool("a"), text("now")], true)).toEqual(["0", "steps(1)", "2"]);
	});

	it("never folds steps that need the user or mark a boundary", () => {
		// A visible card ends a piece, so the order stays right.
		expect(shape([tool("a"), tool("p", "acp_permission"), tool("b"), text("done")])).toEqual([
			"steps(0)",
			"1",
			"steps(2)",
			"3",
		]);
		expect(shape([tool("s", "chat_summarized"), text("x")])).toEqual(["0", "1"]);
	});

	it("keeps text of an open turn in place between pieces", () => {
		expect(shape([tool("a"), text("why"), tool("b"), tool("p", "acp_permission")], true)).toEqual([
			"steps(0)",
			"1",
			"steps(2)",
			"3",
		]);
	});

	it("does not fold thinking without a tool call, as the web", () => {
		expect(shape([think("t"), text("answer")])).toEqual(["0", "1"]);
	});

	it("leaves a turn without work alone", () => {
		expect(shape([text("hi")])).toEqual(["0"]);
	});

	it("counts tool calls as steps", () => {
		const [steps] = foldTurn([think("t"), tool("a"), tool("b"), text("x")], false);
		expect(steps.kind === "steps" && steps.stepCount).toBe(2);
	});
});

describe("labels", () => {
	it("formats durations", () => {
		expect(workDuration(45_000)).toBe("45s");
		expect(workDuration(65_000)).toBe("1m 05s");
		expect(workDuration(2 * 3_600_000 + 3 * 60_000)).toBe("2h 03m");
	});

	it("uses the web's words", () => {
		const startedAt = "2026-11-24T10:00:00Z";
		expect(stepsLabel({ live: false, stepCount: 3, startedAt, endedAt: "2026-11-24T10:03:12Z", now: 0 })).toBe(
			"Worked for 3m 12s (3 steps)",
		);
		expect(stepsLabel({ live: true, stepCount: 1, startedAt, now: Date.parse("2026-11-24T10:01:05Z") })).toBe(
			"Working for 1m 05s",
		);
		expect(stepsLabel({ live: false, stepCount: 1, now: 0 })).toBe("Completed 1 step");
	});
});
