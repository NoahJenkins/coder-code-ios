import type { ChatMessage, ChatMessagePart, ChatQueuedMessage } from "@/api/typesGenerated";

import { applyLivePart, type LiveBlock } from "./timeline";

export type Row =
	| { kind: "user"; key: string; text: string; attachments: number; createdAt: string }
	| { kind: "assistant"; key: string; blocks: LiveBlock[]; live: boolean }
	| { kind: "queued"; key: string; id: number; text: string };

const textOf = (parts: readonly ChatMessagePart[] | undefined): string =>
	(parts ?? [])
		.map((p) => (p.type === "text" ? p.text : ""))
		.filter(Boolean)
		.join("\n\n");

const countAttachments = (parts: readonly ChatMessagePart[] | undefined): number =>
	(parts ?? []).filter((p) => p.type !== "text").length;

/**
 * Turns durable messages, the live turn, and queued messages into display
 * rows, oldest first. Tool results arrive in `tool` messages; they attach to
 * the matching tool call in an earlier assistant row. Consecutive assistant
 * messages of one turn join into one row.
 */
export const buildRows = (
	messages: readonly ChatMessage[],
	live: readonly LiveBlock[],
	queued: readonly ChatQueuedMessage[],
): Row[] => {
	const rows: Row[] = [];
	const lastAssistant = (): Extract<Row, { kind: "assistant" }> | undefined => {
		const last = rows.at(-1);
		return last?.kind === "assistant" ? last : undefined;
	};

	for (const message of messages) {
		switch (message.role) {
			case "user": {
				rows.push({
					kind: "user",
					key: `m${message.id}`,
					text: textOf(message.content),
					attachments: countAttachments(message.content),
					createdAt: message.created_at,
				});
				break;
			}
			case "assistant":
			case "tool": {
				let row = lastAssistant();
				if (!row) {
					if (message.role === "tool") break;
					row = { kind: "assistant", key: `m${message.id}`, blocks: [], live: false };
					rows.push(row);
				}
				for (const part of message.content ?? []) {
					row.blocks = applyLivePart(row.blocks, part);
				}
				break;
			}
			default:
				// System messages are not shown.
				break;
		}
	}

	if (live.length > 0) {
		const row = lastAssistant();
		// A live turn after a user message is a new row. A live turn that
		// continues a turn (for example after a tool message) extends it.
		if (row && rows.at(-1) === row && messages.at(-1)?.role !== "user") {
			row.blocks = [...row.blocks, ...live];
			row.live = true;
		} else {
			rows.push({ kind: "assistant", key: "live", blocks: [...live], live: true });
		}
	}

	for (const q of queued) {
		rows.push({ kind: "queued", key: `q${q.id}`, id: q.id, text: textOf(q.content) });
	}

	return rows.filter((r) => r.kind !== "assistant" || r.blocks.length > 0 || r.live);
};
