/**
 * Parses the tool calls of harness chats, as the coder-code web UI does
 * (site/src/pages/AgentsPage/components/ChatElements/tools/: Harness*.tsx,
 * harnessToolResult.ts, ChatSecretRequestTool.tsx). Tool blocks hold their
 * args and result as JSON text; everything here takes that text.
 */

/** Tool names that need the chat owner, or show a plan. */
export const PERMISSION_TOOL = "acp_permission";
export const PLAN_TOOL = "acp_plan";
export const SECRET_TOOLS = new Set(["acp_secret_request", "request_secret"]);

type Json = Record<string, unknown>;

const parseObject = (text: string | undefined): Json | null => {
	if (!text) return null;
	try {
		const value: unknown = JSON.parse(text);
		return value && typeof value === "object" && !Array.isArray(value) ? (value as Json) : null;
	} catch {
		return null;
	}
};

const str = (value: unknown): string | undefined => (typeof value === "string" ? value : undefined);

/**
 * The command of a shell tool: `command` or `cmd`, as text or as an argv
 * list. `bash -c <script>` shows the script.
 */
export const harnessCommand = (input: unknown, fallback = ""): string => {
	if (!input || typeof input !== "object") return fallback;
	const raw = (input as Json).command ?? (input as Json).cmd;
	if (typeof raw === "string") return raw;
	if (Array.isArray(raw) && raw.every((p) => typeof p === "string")) {
		const argv = raw as string[];
		if (argv.length === 3 && /(^|\/)(ba)?sh$/.test(argv[0]) && (argv[1] === "-c" || argv[1] === "-lc")) {
			return argv[2];
		}
		return argv.join(" ");
	}
	return fallback;
};

export interface PermissionOption {
	id: string;
	name: string;
	/** allow_once, allow_always, reject_once, or reject_always. */
	kind: string;
}

export interface PermissionRequest {
	requestId: string;
	title: string;
	command: string;
	options: PermissionOption[];
	/**
	 * The chosen option ID; "" when the turn ended without an answer;
	 * undefined while the request waits.
	 */
	answer: string | undefined;
}

/** An `acp_permission` call. Null when its args are not complete yet. */
export const parsePermission = (args: string, result: string | undefined): PermissionRequest | null => {
	const a = parseObject(args);
	const requestId = str(a?.id);
	if (!a || !requestId) return null;
	const options = (Array.isArray(a.options) ? a.options : []).flatMap((o): PermissionOption[] => {
		const id = str((o as Json)?.id);
		if (!id) return [];
		return [{ id, name: str((o as Json).name) || id, kind: str((o as Json).kind) ?? "" }];
	});
	let answer: string | undefined;
	if (result !== undefined) {
		const output = parseObject(result)?.output;
		answer = str((output as Json | undefined)?.option_id) ?? "";
	}
	return {
		requestId,
		title: str(a.title) || "the harness tool",
		command: harnessCommand(a.input),
		options,
		answer,
	};
};

export type SecretStatus = "provided" | "declined" | "canceled";

export interface SecretRequest {
	/** The ID to answer with: the args' `id`, or the tool call ID for `request_secret`. */
	requestId: string;
	name: string;
	label: string;
	reason: string;
	/** Undefined while the request waits. */
	status: SecretStatus | undefined;
	path?: string;
}

/** An `acp_secret_request` or `request_secret` call. */
export const parseSecretRequest = (
	toolName: string,
	toolCallId: string,
	args: string,
	result: string | undefined,
): SecretRequest | null => {
	const a = parseObject(args);
	if (!a) return null;
	const requestId = toolName === "request_secret" ? toolCallId : str(a.id);
	const name = str(a.name);
	if (!requestId || !name) return null;
	let status: SecretStatus | undefined;
	let path: string | undefined;
	if (result !== undefined) {
		const r = parseObject(result);
		const output = (r?.output as Json | undefined) ?? r ?? undefined;
		const s = str(output?.status);
		status = s === "provided" || s === "declined" ? s : "canceled";
		path = str(output?.path);
	}
	return { requestId, name, label: str(a.label) || name, reason: str(a.reason) ?? "", status, path };
};

export interface PlanEntry {
	content: string;
	status: "pending" | "in_progress" | "completed";
}

/** An `acp_plan` call: the whole list (each update replaces it). */
export const parsePlan = (args: string): PlanEntry[] | null => {
	const a = parseObject(args);
	if (!a || !Array.isArray(a.entries)) return null;
	return a.entries.flatMap((e): PlanEntry[] => {
		const content = str((e as Json)?.content);
		if (!content) return [];
		const s = str((e as Json).status);
		return [{ content, status: s === "completed" || s === "in_progress" ? s : "pending" }];
	});
};

export interface HarnessDiff {
	path: string;
	/** Absent for a new file. */
	oldText?: string;
	newText: string;
}

export interface HarnessToolResult {
	status: string;
	/** ACP tool kind: execute, edit, read, search, fetch, other, ... */
	kind: string;
	text: string;
	diffs: HarnessDiff[];
	/** The first location's path, if any. */
	path?: string;
}

/** A fence around the whole text (```lang ... ```) is removed. */
const unfence = (text: string): string => {
	const m = /^```[^\n]*\n([\s\S]*?)\n?```\s*$/.exec(text.trim());
	return m ? m[1] : text;
};

const outputText = (output: unknown): string => {
	if (typeof output === "string") return output;
	if (!output || typeof output !== "object") return "";
	const o = output as Json;
	// An empty field does not hide a later one with the output.
	for (const key of ["formatted_output", "aggregated_output", "output", "stdout"]) {
		if (typeof o[key] === "string" && (o[key] as string).trim() !== "") return o[key] as string;
	}
	return "";
};

/**
 * A harness tool result: `{status, output, content, locations, kind}`.
 * Null for any other result (built-in tools).
 */
export const parseHarnessResult = (result: string | undefined): HarnessToolResult | null => {
	const r = parseObject(result);
	// coderd stores `{kind, status, output, content, locations}` and can
	// leave out the empty ones; built-in tool results have no kind and status.
	if (!r || typeof r.kind !== "string" || typeof r.status !== "string") return null;
	if (!["content", "locations", "output"].some((k) => k in r)) return null;
	const content = Array.isArray(r.content) ? (r.content as Json[]) : [];
	const texts: string[] = [];
	const diffs: HarnessDiff[] = [];
	for (const item of content) {
		if (item?.type === "content") {
			const inner = item.content as Json | undefined;
			// Each block loses its own fence; empty blocks fall back to the output.
			const text = inner?.type === "text" && typeof inner.text === "string" ? unfence(inner.text) : "";
			if (text.trim() !== "") texts.push(text);
		} else if (item?.type === "diff" && typeof item.path === "string" && typeof item.newText === "string") {
			diffs.push({
				path: item.path,
				oldText: typeof item.oldText === "string" ? item.oldText : undefined,
				newText: item.newText,
			});
		}
	}
	const locations = Array.isArray(r.locations) ? (r.locations as Json[]) : [];
	return {
		status: str(r.status) ?? "",
		kind: str(r.kind) ?? "",
		text: texts.length > 0 ? texts.join("\n") : outputText(r.output),
		diffs,
		path: str(locations[0]?.path),
	};
};

/** The file a tool works on, from its result or its args. */
export const toolPath = (args: string, harness: HarnessToolResult | null): string | undefined => {
	if (harness?.path) return harness.path;
	const a = parseObject(args);
	return str(a?.file_path) ?? str(a?.path) ?? str(a?.absolute_path);
};

export interface DiffLine {
	sign: " " | "+" | "-";
	text: string;
}

/**
 * A line diff of two texts (longest common subsequence). Large texts fall
 * back to all old lines removed and all new lines added.
 */
export const diffLines = (oldText: string | undefined, newText: string): DiffLine[] => {
	// A file's final newline is not a line of its own.
	const lines = (text: string) => (text.endsWith("\n") ? text.slice(0, -1) : text).split("\n");
	const b = lines(newText);
	if (oldText === undefined) return b.map((text) => ({ sign: "+", text }));
	const fullA = lines(oldText);
	// Equal lines at the start and the end need no LCS, so a small edit in a
	// large file stays exact.
	let head = 0;
	while (head < fullA.length && head < b.length && fullA[head] === b[head]) head++;
	let tail = 0;
	while (
		tail < fullA.length - head &&
		tail < b.length - head &&
		fullA[fullA.length - 1 - tail] === b[b.length - 1 - tail]
	) {
		tail++;
	}
	const same = (from: number, to: number) => fullA.slice(from, to).map((text) => ({ sign: " " as const, text }));
	const middle = diffMiddle(fullA.slice(head, fullA.length - tail), b.slice(head, b.length - tail));
	return [...same(0, head), ...middle, ...same(fullA.length - tail, fullA.length)];
};

const diffMiddle = (a: string[], b: string[]): DiffLine[] => {
	if (a.length * b.length > 250_000) {
		return [...a.map((text) => ({ sign: "-" as const, text })), ...b.map((text) => ({ sign: "+" as const, text }))];
	}
	// lcs[i][j]: the common length of a[i..] and b[j..].
	const lcs: number[][] = Array.from({ length: a.length + 1 }, () => new Array<number>(b.length + 1).fill(0));
	for (let i = a.length - 1; i >= 0; i--) {
		for (let j = b.length - 1; j >= 0; j--) {
			lcs[i][j] = a[i] === b[j] ? lcs[i + 1][j + 1] + 1 : Math.max(lcs[i + 1][j], lcs[i][j + 1]);
		}
	}
	const out: DiffLine[] = [];
	let i = 0;
	let j = 0;
	while (i < a.length && j < b.length) {
		if (a[i] === b[j]) {
			out.push({ sign: " ", text: a[i] });
			i++;
			j++;
		} else if (lcs[i + 1][j] >= lcs[i][j + 1]) {
			out.push({ sign: "-", text: a[i++] });
		} else {
			out.push({ sign: "+", text: b[j++] });
		}
	}
	while (i < a.length) out.push({ sign: "-", text: a[i++] });
	while (j < b.length) out.push({ sign: "+", text: b[j++] });
	return out;
};

/**
 * True when a permission or secret request waits for the owner. The chat
 * status stays "running" meanwhile, so the app looks at the tool calls.
 */
export const waitsForAnswer = (
	blocks: readonly { kind: string; name?: string; id?: string; args?: string; result?: string }[],
): boolean =>
	blocks.some((b) => {
		if (b.kind !== "tool" || b.result !== undefined || !b.name) return false;
		if (b.name === PERMISSION_TOOL) return parsePermission(b.args ?? "", undefined) !== null;
		if (SECRET_TOOLS.has(b.name)) return parseSecretRequest(b.name, b.id ?? "", b.args ?? "", undefined) !== null;
		return false;
	});

/** The harness context fill, when the harness reported both numbers. */
export const contextUsage = (
	harness: { context_tokens?: number; context_limit?: number } | undefined,
): { used: number; limit: number; percent: number } | null => {
	const used = harness?.context_tokens;
	const limit = harness?.context_limit;
	if (used === undefined || limit === undefined || !(limit > 0)) return null;
	return { used, limit, percent: Math.round((used / limit) * 100) };
};

/** 38600 → "38.6K", 1000000 → "1M". */
export const compactTokens = (n: number): string => {
	if (n >= 1_000_000) return `${+(n / 1_000_000).toFixed(1)}M`;
	if (n >= 1_000) return `${+(n / 1_000).toFixed(1)}K`;
	return String(n);
};

/**
 * The harness commands that match a message that is only "/<prefix>" so
 * far. Names that start with the prefix come first, then names that contain
 * it.
 */
export const matchCommands = <C extends { name: string }>(text: string, commands: readonly C[] | undefined): C[] => {
	const m = /^\/(\S*)$/.exec(text);
	if (!m || !commands) return [];
	const q = m[1].toLowerCase();
	const starts = commands.filter((c) => c.name.toLowerCase().startsWith(q));
	const contains = commands.filter((c) => !starts.includes(c) && c.name.toLowerCase().includes(q));
	return [...starts, ...contains];
};

/** A shown diff line, or a gap of unchanged lines that the preview hides. */
export type DiffItem = DiffLine | { gap: number };

/**
 * The changed lines with `context` unchanged lines around each change, as
 * a review tool shows a diff. Unchanged runs in between become gaps.
 */
export const diffHunks = (lines: readonly DiffLine[], context = 3): DiffItem[] => {
	const keep = new Array<boolean>(lines.length).fill(false);
	lines.forEach((l, i) => {
		if (l.sign === " ") return;
		for (let j = Math.max(0, i - context); j <= Math.min(lines.length - 1, i + context); j++) keep[j] = true;
	});
	const out: DiffItem[] = [];
	let gap = 0;
	lines.forEach((l, i) => {
		if (keep[i]) {
			if (gap > 0) out.push({ gap });
			gap = 0;
			out.push(l);
		} else {
			gap++;
		}
	});
	if (gap > 0) out.push({ gap });
	return out;
};
