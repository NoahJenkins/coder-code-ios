import { askAnswerMessage, askState, parseAskQuestions, parsePlanResult } from "@/chat/builtInTools";
import type { Row } from "@/chat/rows";

const ask = (id: string) => ({ kind: "tool" as const, id, name: "ask_user_question", args: "{}", result: "{}" });

describe("ask_user_question", () => {
	it("reads questions from the arguments, else the result, without an Other option", () => {
		const args = JSON.stringify({
			questions: [
				{
					header: "DB",
					question: "Which?",
					options: [
						{ label: "Postgres", description: "" },
						{ label: "other", description: "" },
					],
				},
			],
		});
		expect(parseAskQuestions(args)).toEqual([
			{ header: "DB", question: "Which?", options: [{ label: "Postgres", description: "" }] },
		]);
		expect(parseAskQuestions("{}", args)).toHaveLength(1);
		expect(parseAskQuestions("not json")).toEqual([]);
	});

	it("builds the web's answer text", () => {
		const one = [{ header: "DB", question: "Which?", options: [] }];
		expect(askAnswerMessage(one, [{ kind: "option", label: "Postgres" }])).toBe("Postgres");
		expect(askAnswerMessage(one, [{ kind: "other", text: " SQLite " }])).toBe("Other: SQLite");
		const two = [...one, { header: "", question: "Cache?", options: [] }];
		expect(
			askAnswerMessage(two, [
				{ kind: "option", label: "Postgres" },
				{ kind: "option", label: "Yes" },
			]),
		).toBe("1. DB: Postgres\n2. Question 2: Yes");
	});

	it("finds the newest question and the answers already sent", () => {
		const rows: Row[] = [
			{ kind: "assistant", key: "a", blocks: [ask("q1")], live: false, turnKey: "a" },
			{ kind: "user", key: "u", id: 1, text: "Postgres", attachments: 0, files: [], createdAt: "" },
			{ kind: "assistant", key: "b", blocks: [ask("q2")], live: false, turnKey: "b" },
		];
		const state = askState(rows);
		expect(state.latestAskId).toBe("q2");
		expect(state.answers.get("q1")).toBe("Postgres");
		expect(state.answers.has("q2")).toBe(false);
	});
});

describe("propose_plan", () => {
	it("reads the path and the plan", () => {
		expect(
			parsePlanResult({
				kind: "tool",
				id: "p",
				name: "propose_plan",
				args: "{}",
				result: JSON.stringify({ file_id: "f1" }),
			}),
		).toEqual({ path: "PLAN.md", content: "", fileId: "f1" });
	});
});
