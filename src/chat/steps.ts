/**
 * "Collapse assistant steps", as the web UI does it
 * (site/src/pages/AgentsPage/components/ChatConversation/workingBlockGrouping.ts):
 * a turn's work (thinking, tool calls, and the narration between them)
 * folds into one row that says how long the agent worked. The answer, and
 * steps that need the user or mark a context boundary, stay visible.
 */
import { PERMISSION_TOOL, SECRET_TOOLS } from "./harnessTools";
import type { LiveBlock } from "./timeline";

const ALWAYS_SHOWN = new Set<string>([
	"ask_user_question",
	"propose_plan",
	PERMISSION_TOOL,
	...SECRET_TOOLS,
	"chat_summarized",
	"chat_cleared",
]);

const shown = (b: LiveBlock) => b.kind === "tool" && ALWAYS_SHOWN.has(b.name);
const isWork = (b: LiveBlock) => b.kind === "reasoning" || (b.kind === "tool" && !shown(b));

export type TurnPiece =
	| { kind: "block"; block: LiveBlock; index: number }
	| { kind: "steps"; blocks: { block: LiveBlock; index: number }[]; stepCount: number };

/**
 * The turn's blocks with its work folded into "steps" pieces, in order. A
 * piece ends at every block that stays visible (an answer, a question, a
 * permission card, a boundary), so opening a piece never shows a step
 * before the card that allowed it. In a finished turn, text before the last
 * work block is narration and folds too; the text after it is the answer.
 * In an open turn (running or waiting for the user), all text stays
 * visible. A piece without a tool call (thinking only) is not folded, as
 * on the web.
 */
export const foldTurn = (blocks: readonly LiveBlock[], open: boolean): TurnPiece[] => {
	let lastWork = -1;
	blocks.forEach((b, i) => {
		if (isWork(b)) lastWork = i;
	});
	const folds = (b: LiveBlock, i: number) => isWork(b) || (!open && b.kind === "text" && i < lastWork);
	const pieces: TurnPiece[] = [];
	let steps: Extract<TurnPiece, { kind: "steps" }> | null = null;
	const flush = () => {
		if (!steps) return;
		if (steps.stepCount > 0) pieces.push(steps);
		else for (const b of steps.blocks) pieces.push({ kind: "block", ...b });
		steps = null;
	};
	blocks.forEach((block, index) => {
		if (folds(block, index)) {
			steps ??= { kind: "steps", blocks: [], stepCount: 0 };
			steps.blocks.push({ block, index });
			if (block.kind === "tool") steps.stepCount++;
		} else {
			flush();
			pieces.push({ kind: "block", block, index });
		}
	});
	flush();
	return pieces;
};

/** "45s", "1m 05s", "2h 03m". */
export const workDuration = (ms: number): string => {
	const s = Math.max(0, Math.floor(ms / 1000));
	if (s < 60) return `${s}s`;
	const m = Math.floor(s / 60);
	if (m < 60) return `${m}m ${String(s % 60).padStart(2, "0")}s`;
	return `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, "0")}m`;
};

/** The fold's label, with the web's words. */
export const stepsLabel = (opts: {
	live: boolean;
	stepCount: number;
	startedAt?: string;
	endedAt?: string;
	now: number;
}): string => {
	const start = opts.startedAt ? Date.parse(opts.startedAt) : Number.NaN;
	const end = opts.live ? opts.now : opts.endedAt ? Date.parse(opts.endedAt) : Number.NaN;
	const steps = `${opts.stepCount} step${opts.stepCount === 1 ? "" : "s"}`;
	if (Number.isNaN(start) || Number.isNaN(end)) return opts.live ? "Working" : `Completed ${steps}`;
	const time = workDuration(end - start);
	if (opts.live) return `Working for ${time}`;
	return opts.stepCount > 0 ? `Worked for ${time} (${steps})` : `Worked for ${time}`;
};
