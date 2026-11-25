/**
 * A pure reducer for one chat's timeline: durable messages from REST and the
 * stream, plus the live (not yet durable) output of the running turn.
 *
 * It follows the stream rules of the coder-code web UI
 * (site/src/pages/AgentsPage/components/ChatConversation/useChatStore.ts):
 *
 * - `message_part` events build the live turn. They are dropped after the
 *   stream reports a completed turn (`waiting` or `paused`), because they are
 *   late leftovers.
 * - A durable assistant `message` replaces the live turn.
 * - `history_reset` starts a replacement run. The `message` events that follow
 *   are buffered and swapped in at the next non-message event, so a run split
 *   across frames never shows a cut-down history.
 * - `preview_reset`, `retry`, and `error` clear the live turn.
 * - Events for another chat (subagents) are ignored here.
 */
import type {
	ChatError,
	ChatMessage,
	ChatMessagePart,
	ChatMessagesResponse,
	ChatQueuedMessage,
	ChatStatus,
	ChatStreamEvent,
	ChatStreamRetry,
} from "@/api/typesGenerated";

export type LiveBlock =
	| { kind: "text"; text: string }
	| { kind: "reasoning"; text: string }
	| {
			kind: "tool";
			id: string;
			name: string;
			args: string;
			result?: string;
			isError?: boolean;
	  };

export interface TimelineState {
	chatId: string;
	/** Durable messages in ascending ID order. */
	messages: ChatMessage[];
	queued: readonly ChatQueuedMessage[];
	hasOlder: boolean;
	status?: ChatStatus;
	error?: ChatError;
	retry?: ChatStreamRetry;
	/** Output of the running turn that is not durable yet. */
	live: LiveBlock[];
	/** Set while a history replacement run is in progress. */
	replacement: ChatMessage[] | null;
	/** Set when the stream reported a completed turn. Gates late parts. */
	turnCompleted: boolean;
}

export const createTimeline = (chatId: string): TimelineState => ({
	chatId,
	messages: [],
	queued: [],
	hasOlder: false,
	live: [],
	replacement: null,
	turnCompleted: false,
});

export const isTurnCompleted = (status: ChatStatus): boolean =>
	status === "waiting" || status === "paused";

export const isBusy = (status: ChatStatus | undefined): boolean =>
	status === "running" || status === "interrupting";

const byID = (a: ChatMessage, b: ChatMessage) => a.id - b.id;

/** Merges messages by ID. Later copies win. The result is in ascending order. */
export const mergeMessages = (
	existing: readonly ChatMessage[],
	incoming: readonly ChatMessage[],
): ChatMessage[] => {
	if (incoming.length === 0) {
		return existing as ChatMessage[];
	}
	const map = new Map<number, ChatMessage>();
	for (const m of existing) map.set(m.id, m);
	for (const m of incoming) map.set(m.id, m);
	return Array.from(map.values()).sort(byID);
};

/** Applies a REST page (newest first) of messages and the queue. */
export const applyPage = (
	state: TimelineState,
	page: ChatMessagesResponse,
	opts: { older: boolean },
): TimelineState => ({
	...state,
	messages: mergeMessages(state.messages, page.messages),
	queued: opts.older ? state.queued : page.queued_messages,
	hasOlder: opts.older || state.messages.length === 0 ? page.has_more : state.hasOlder,
});

/** Adds messages that a send returned, so the user sees them at once. */
export const applySent = (
	state: TimelineState,
	messages: readonly ChatMessage[],
): TimelineState => ({ ...state, messages: mergeMessages(state.messages, messages) });

const stringify = (value: unknown): string => {
	if (value === undefined || value === null) return "";
	if (typeof value === "string") return value;
	try {
		return JSON.stringify(value, null, 2);
	} catch {
		return String(value);
	}
};

/** Adds one streamed part to the live turn. */
export const applyLivePart = (
	live: readonly LiveBlock[],
	part: ChatMessagePart,
): LiveBlock[] => {
	const blocks = live.slice();
	const last = blocks.at(-1);
	switch (part.type) {
		case "text":
		case "reasoning": {
			const kind = part.type;
			if (!part.text) return blocks;
			if (last && last.kind === kind) {
				blocks[blocks.length - 1] = { kind, text: last.text + part.text };
			} else {
				blocks.push({ kind, text: part.text });
			}
			return blocks;
		}
		case "tool-call": {
			const id = part.tool_call_id || `${part.tool_name ?? "tool"}-${blocks.length}`;
			const index = blocks.findIndex((b) => b.kind === "tool" && b.id === id);
			if (index === -1) {
				blocks.push({
					kind: "tool",
					id,
					name: part.tool_name ?? "tool",
					args: part.args ? stringify(part.args) : (part.args_delta ?? ""),
				});
				return blocks;
			}
			const tool = blocks[index] as Extract<LiveBlock, { kind: "tool" }>;
			blocks[index] = {
				...tool,
				name: part.tool_name || tool.name,
				args: part.args
					? stringify(part.args)
					: tool.args + (part.args_delta ?? ""),
			};
			return blocks;
		}
		case "tool-result": {
			const id = part.tool_call_id ?? "";
			let index = blocks.findIndex((b) => b.kind === "tool" && b.id === id);
			if (index === -1) {
				blocks.push({ kind: "tool", id, name: part.tool_name ?? "tool", args: "" });
				index = blocks.length - 1;
			}
			const tool = blocks[index] as Extract<LiveBlock, { kind: "tool" }>;
			const base = part.result_reset ? "" : (tool.result ?? "");
			const result =
				part.result !== undefined
					? stringify(part.result)
					: base + (part.result_delta ?? "");
			blocks[index] = {
				...tool,
				result,
				isError: part.is_error ?? tool.isError,
			};
			return blocks;
		}
		default:
			return blocks;
	}
};

/** Applies one frame (a batch of events) from the chat stream. */
export const applyStreamBatch = (
	state: TimelineState,
	events: readonly ChatStreamEvent[],
): TimelineState => {
	let next: TimelineState = state;

	const commitReplacement = () => {
		if (next.replacement === null) return;
		next = {
			...next,
			messages: next.replacement.slice().sort(byID),
			replacement: null,
		};
	};

	for (const event of events) {
		if (event.chat_id && event.chat_id !== state.chatId) {
			continue;
		}

		if (event.type === "message_part") {
			commitReplacement();
			const part = event.message_part?.part;
			if (!part || next.turnCompleted) continue;
			next = { ...next, retry: undefined, live: applyLivePart(next.live, part) };
			continue;
		}

		if (event.type === "history_reset") {
			next = { ...next, live: [], replacement: [] };
			continue;
		}

		if (event.type !== "message") {
			commitReplacement();
		}

		switch (event.type) {
			case "message": {
				const message = event.message;
				if (!message) break;
				if (next.replacement !== null) {
					next = { ...next, replacement: [...next.replacement, message] };
					break;
				}
				next = {
					...next,
					retry: undefined,
					messages: mergeMessages(next.messages, [message]),
					live: message.role === "assistant" ? [] : next.live,
				};
				break;
			}
			case "preview_reset":
				next = { ...next, live: [] };
				break;
			case "queue_update":
				next = { ...next, queued: event.queued_messages ?? [] };
				break;
			case "status": {
				const status = event.status?.status;
				if (!status) break;
				const completed = isTurnCompleted(status);
				next = {
					...next,
					status,
					retry: undefined,
					turnCompleted: completed,
					// A new turn on an errored chat supersedes the old error.
					error:
						status === "error" || next.status !== "error" ? next.error : undefined,
				};
				break;
			}
			case "error":
				next = {
					...next,
					status: "error",
					error: event.error ?? {
						message: "Chat processing failed.",
						retryable: false,
					},
					live: [],
					retry: undefined,
				};
				break;
			case "retry":
				if (event.retry) {
					next = { ...next, live: [], retry: event.retry };
				}
				break;
			default:
				break;
		}
	}
	return next;
};

/** Called when a new stream connection opens: transport state does not carry over. */
export const resetTransport = (state: TimelineState): TimelineState => ({
	...state,
	live: [],
	replacement: null,
	retry: undefined,
});

export const lastMessageID = (state: TimelineState): number | undefined =>
	state.messages.at(-1)?.id;

/**
 * An edited user message: drop the messages that the server deleted and
 * add its new ones. The stream can already have sent the new turn (after
 * its history reset), so newer messages, the live output, and the queue
 * stay. Without a deleted list (an older server), drop the edited message
 * and everything after it, as the server did.
 */
export const applyEdited = (
	state: TimelineState,
	editedId: number,
	res: { message: ChatMessage; messages?: readonly ChatMessage[]; deleted_message_ids?: readonly number[] },
): TimelineState => {
	const incoming = res.messages ?? [res.message];
	const deleted = res.deleted_message_ids;
	const kept =
		deleted && deleted.length > 0
			? state.messages.filter((m) => !deleted.includes(m.id))
			: state.messages.filter((m) => m.id < editedId);
	return { ...state, messages: mergeMessages(kept, incoming) };
};
