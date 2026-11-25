/**
 * The built-in agent's answer cards, as the web UI has them
 * (site/src/pages/AgentsPage/components/ChatElements/tools/AskUserQuestionTool.tsx
 * and ProposePlanTool.tsx). The user answers a question with a normal
 * message; "Implement" sends a message that also ends plan mode.
 */
import type { Row } from "./rows";
import type { LiveBlock } from "./timeline";

export const ASK_TOOL = "ask_user_question";
export const PROPOSE_PLAN_TOOL = "propose_plan";
export const IMPLEMENT_PLAN_TEXT = "Implement the plan.";

export interface AskOption {
	label: string;
	description: string;
}

export interface AskQuestion {
	header: string;
	question: string;
	options: AskOption[];
}

const parse = (text: string | undefined): unknown => {
	if (!text) return undefined;
	try {
		return JSON.parse(text);
	} catch {
		return undefined;
	}
};

const str = (v: unknown) => (typeof v === "string" ? v : "");

const questionsOf = (value: unknown): AskQuestion[] => {
	const list = (value as { questions?: unknown } | undefined)?.questions;
	if (!Array.isArray(list)) return [];
	return list
		.map((q) => ({
			header: str(q?.header),
			question: str(q?.question),
			options: (Array.isArray(q?.options) ? q.options : [])
				.map((o: unknown) => ({
					label: str((o as AskOption | undefined)?.label),
					description: str((o as AskOption | undefined)?.description),
				}))
				// The card adds its own "Other" choice.
				.filter((o: AskOption) => o.label && o.label.trim().toLowerCase() !== "other"),
		}))
		.filter((q) => q.question || q.header);
};

/** The questions, from the tool's arguments or else its result. */
export const parseAskQuestions = (args: string, result?: string): AskQuestion[] => {
	const fromArgs = questionsOf(parse(args));
	return fromArgs.length > 0 ? fromArgs : questionsOf(parse(result));
};

/** One answer: a chosen option label, or the user's own text. */
export type AskAnswer = { kind: "option"; label: string } | { kind: "other"; text: string };

const answerText = (a: AskAnswer) => (a.kind === "option" ? a.label : `Other: ${a.text.trim()}`);

/** The message text the web sends: the answer, or "1. Header: answer" lines. */
export const askAnswerMessage = (questions: readonly AskQuestion[], answers: readonly AskAnswer[]): string =>
	questions.length === 1
		? answerText(answers[0])
		: questions.map((q, i) => `${i + 1}. ${q.header || `Question ${i + 1}`}: ${answerText(answers[i])}`).join("\n");

/**
 * Which question cards can still be answered, and the answers already sent.
 * The answer goes to the newest question before the next user message (an
 * older question that a newer one replaced gets none), as on the web.
 */
export const askState = (rows: readonly Row[]): { latestAskId?: string; answers: Map<string, string> } => {
	const answers = new Map<string, string>();
	let latestAskId: string | undefined;
	let waiting: string | undefined;
	for (const row of rows) {
		if (row.kind === "assistant") {
			for (const b of row.blocks) {
				if (b.kind === "tool" && b.name === ASK_TOOL) {
					waiting = b.id;
					latestAskId = b.id;
				}
			}
		} else if (row.kind === "user" && waiting) {
			answers.set(waiting, row.text);
			waiting = undefined;
		}
	}
	return { latestAskId, answers };
};

/** The plan of a propose_plan result: its text, or a stored file to fetch. */
export const parsePlanResult = (block: Extract<LiveBlock, { kind: "tool" }>) => {
	const args = parse(block.args) as { path?: unknown } | undefined;
	const result = parse(block.result) as { content?: unknown; file_id?: unknown } | undefined;
	return {
		path: str(args?.path) || "PLAN.md",
		content: str(result?.content),
		fileId: str(result?.file_id),
	};
};
