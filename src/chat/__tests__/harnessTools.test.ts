/// <reference types="jest" />
import {
	compactTokens,
	contextUsage,
	diffHunks,
	diffLines,
	harnessCommand,
	matchCommands,
	parseHarnessResult,
	parsePermission,
	parsePlan,
	parseSecretRequest,
	toolPath,
	waitsForAnswer,
} from "../harnessTools";

const permissionArgs = JSON.stringify({
	id: "req-1",
	tool_call_id: "call-1",
	title: "Run tests",
	kind: "execute",
	input: { command: ["bash", "-lc", "go test ./..."] },
	options: [
		{ id: "allow", name: "Allow once", kind: "allow_once" },
		{ id: "always", name: "Always allow", kind: "allow_always" },
		{ id: "reject", kind: "reject_once" },
	],
});

describe("harness permission requests", () => {
	it("waits until a result arrives", () => {
		const p = parsePermission(permissionArgs, undefined);
		expect(p).toMatchObject({ requestId: "req-1", title: "Run tests", command: "go test ./...", answer: undefined });
		expect(p?.options.map((o) => o.name)).toEqual(["Allow once", "Always allow", "reject"]);
	});

	it("reads the chosen option, or no answer when the turn ended", () => {
		const answered = JSON.stringify({ status: "completed", output: { request_id: "req-1", option_id: "always" } });
		expect(parsePermission(permissionArgs, answered)?.answer).toBe("always");
		const ended = JSON.stringify({ status: "completed", output: { request_id: "req-1", option_id: "" } });
		expect(parsePermission(permissionArgs, ended)?.answer).toBe("");
	});

	it("ignores args that are still streaming", () => {
		expect(parsePermission('{"id": "req', undefined)).toBeNull();
	});
});

describe("secret requests", () => {
	it("uses the args ID for a harness, the tool call ID for the built-in tool", () => {
		const args = JSON.stringify({ id: "s-1", name: "OPENAI_API_KEY", label: "OpenAI key", reason: "To call the API" });
		expect(parseSecretRequest("acp_secret_request", "call-9", args, undefined)).toMatchObject({
			requestId: "s-1",
			name: "OPENAI_API_KEY",
			label: "OpenAI key",
			status: undefined,
		});
		expect(parseSecretRequest("request_secret", "call-9", args, undefined)?.requestId).toBe("call-9");
		const done = JSON.stringify({ output: { request_id: "s-1", name: "OPENAI_API_KEY", status: "provided", path: "/p" } });
		expect(parseSecretRequest("acp_secret_request", "call-9", args, done)).toMatchObject({ status: "provided", path: "/p" });
	});
});

describe("harness results", () => {
	it("reads text content without its fence, and the command", () => {
		const result = JSON.stringify({
			status: "completed",
			kind: "execute",
			locations: null,
			content: [{ type: "content", content: { type: "text", text: "```console\nok  all tests passed\n```" } }],
			output: null,
		});
		expect(parseHarnessResult(result)).toMatchObject({ kind: "execute", status: "completed", text: "ok  all tests passed" });
		expect(harnessCommand({ cmd: "ls -la" })).toBe("ls -la");
		expect(harnessCommand({ command: ["git", "status"] })).toBe("git status");
	});

	it("reads diffs and the location", () => {
		const result = JSON.stringify({
			status: "completed",
			kind: "edit",
			locations: [{ path: "/w/main.go" }],
			content: [{ type: "diff", path: "/w/main.go", oldText: "a\nb", newText: "a\nc" }],
			output: null,
		});
		const r = parseHarnessResult(result);
		expect(r?.diffs).toEqual([{ path: "/w/main.go", oldText: "a\nb", newText: "a\nc" }]);
		expect(toolPath("{}", r)).toBe("/w/main.go");
		expect(diffLines("a\nb", "a\nc")).toEqual([
			{ sign: " ", text: "a" },
			{ sign: "-", text: "b" },
			{ sign: "+", text: "c" },
		]);
		expect(diffLines(undefined, "x")).toEqual([{ sign: "+", text: "x" }]);
		// A small edit deep in a large file stays exact and keeps its context.
		const old = Array.from({ length: 2000 }, (_, i) => `line ${i}`);
		const edited = old.map((l, i) => (i === 1500 ? "changed" : l));
		const big = diffLines(old.join("\n"), edited.join("\n"));
		expect(big.filter((l) => l.sign !== " ")).toEqual([
			{ sign: "-", text: "line 1500" },
			{ sign: "+", text: "changed" },
		]);
		const hunks = diffHunks(big);
		expect(hunks[0]).toEqual({ gap: 1497 });
		expect(hunks.filter((h) => !("gap" in h))).toHaveLength(8);
		expect(hunks.at(-1)).toEqual({ gap: 496 });
	});

	it("falls back to the output, and ignores built-in results", () => {
		const result = JSON.stringify({ status: "completed", kind: "other", locations: [], content: [], output: { stdout: "hi" } });
		expect(parseHarnessResult(result)?.text).toBe("hi");
		expect(parseHarnessResult(JSON.stringify({ output: "x" }))).toBeNull();
		// As stored, without the empty fields.
		const stored = JSON.stringify({
			kind: "execute",
			status: "completed",
			output: { output: "ok  all tests passed", exit_code: 0 },
			content: [{ type: "content", content: { type: "text", text: "ok  all tests passed" } }],
		});
		expect(parseHarnessResult(stored)?.text).toBe("ok  all tests passed");
		expect(parseHarnessResult(JSON.stringify({ kind: "execute", status: "failed", output: { output: "boom" } }))?.text).toBe("boom");
		// Empty fields and empty text blocks do not hide the output.
		expect(
			parseHarnessResult(JSON.stringify({ kind: "execute", status: "failed", output: { formatted_output: "", stdout: "tests failed" } }))
				?.text,
		).toBe("tests failed");
		expect(
			parseHarnessResult(
				JSON.stringify({
					kind: "execute",
					status: "completed",
					content: [{ type: "content", content: { type: "text", text: "" } }],
					output: { output: "real" },
				}),
			)?.text,
		).toBe("real");
		expect(
			parseHarnessResult(
				JSON.stringify({
					kind: "execute",
					status: "completed",
					content: [{ type: "content", content: { type: "text", text: "```\n\n```" } }],
					output: { stdout: "tests failed" },
				}),
			)?.text,
		).toBe("tests failed");
		expect(parseHarnessResult(undefined)).toBeNull();
	});
});

describe("plans, waiting, context, and commands", () => {
	it("reads plan entries", () => {
		const plan = parsePlan(
			JSON.stringify({
				entries: [
					{ content: "Read", priority: "high", status: "completed" },
					{ content: "Write", status: "in_progress" },
					{ content: "Test", status: "weird" },
				],
			}),
		);
		expect(plan?.map((e) => e.status)).toEqual(["completed", "in_progress", "pending"]);
	});

	it("finds a request that waits", () => {
		const waiting = { kind: "tool", id: "permission-req-1", name: "acp_permission", args: permissionArgs };
		expect(waitsForAnswer([waiting])).toBe(true);
		expect(waitsForAnswer([{ ...waiting, result: "{}" }])).toBe(false);
		expect(waitsForAnswer([{ kind: "text" }])).toBe(false);
	});

	it("shows the context fill only with both numbers", () => {
		expect(contextUsage({ context_tokens: 38_600, context_limit: 1_000_000 })).toEqual({
			used: 38_600,
			limit: 1_000_000,
			percent: 4,
		});
		expect(contextUsage({ context_tokens: 5 })).toBeNull();
		expect(contextUsage({ context_tokens: 5, context_limit: 0 })).toBeNull();
		expect(compactTokens(38_600)).toBe("38.6K");
		expect(compactTokens(1_000_000)).toBe("1M");
	});

	it("matches commands for a leading slash only", () => {
		const commands = [{ name: "review" }, { name: "init" }, { name: "preview" }];
		expect(matchCommands("/", commands).map((c) => c.name)).toEqual(["review", "init", "preview"]);
		expect(matchCommands("/rev", commands).map((c) => c.name)).toEqual(["review", "preview"]);
		expect(matchCommands("/review now", commands)).toEqual([]);
		expect(matchCommands("hello", commands)).toEqual([]);
		expect(matchCommands("/x", undefined)).toEqual([]);
	});
});
