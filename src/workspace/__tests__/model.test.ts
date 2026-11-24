/// <reference types="jest" />
import type {
	TemplateVersionParameter,
	Workspace,
	WorkspaceAgent,
	WorkspaceApp,
	WorkspaceStatus,
} from "@/api/typesGenerated";

import {
	appHref,
	defaultWorkspaceName,
	initialParameterValues,
	parametersToAsk,
	startVersionId,
	validateParameter,
	validateWorkspaceName,
	workspaceAbilities,
	workspaceStatus,
} from "../model";

const workspace = (
	status: WorkspaceStatus,
	extra: Partial<Workspace> = {},
): Workspace =>
	({
		id: "w1",
		name: "dev",
		owner_name: "noah",
		outdated: false,
		dormant_at: null,
		template_require_active_version: false,
		template_allow_user_cancel_workspace_jobs: true,
		template_active_version_id: "v2",
		latest_build: { status, template_version_id: "v1", resources: [] },
		...extra,
	}) as unknown as Workspace;

const agent = { name: "main" } as WorkspaceAgent;

const app = (extra: Partial<WorkspaceApp>): WorkspaceApp =>
	({ slug: "code-server", external: false, subdomain: false, ...extra }) as WorkspaceApp;

const param = (extra: Partial<TemplateVersionParameter>): TemplateVersionParameter =>
	({
		name: "p",
		type: "string",
		required: false,
		mutable: true,
		ephemeral: false,
		default_value: "",
		options: [],
		...extra,
	}) as TemplateVersionParameter;

describe("workspaceAbilities", () => {
	it("offers restart and stop for a running workspace", () => {
		expect(workspaceAbilities(workspace("running")).actions).toEqual(["restart", "stop"]);
	});

	it("puts update first when the workspace is outdated", () => {
		expect(workspaceAbilities(workspace("stopped", { outdated: true })).actions).toEqual([
			"update",
			"start",
		]);
	});

	it("allows only update when the template requires the active version", () => {
		const ws = workspace("stopped", { outdated: true, template_require_active_version: true });
		expect(workspaceAbilities(ws).actions).toEqual(["update"]);
		expect(startVersionId(ws)).toBe("v2");
	});

	it("allows cancel but no other action while a build runs", () => {
		const a = workspaceAbilities(workspace("starting"));
		expect(a.actions).toEqual([]);
		expect(a.canCancel).toBe(true);
		expect(a.canDelete).toBe(false);
	});

	it("does not allow cancel when the template forbids it", () => {
		const ws = workspace("stopping", { template_allow_user_cancel_workspace_jobs: false });
		expect(workspaceAbilities(ws).canCancel).toBe(false);
	});

	it("offers activate for a dormant workspace", () => {
		const ws = workspace("stopped", { dormant_at: "2026-11-01T00:00:00Z" });
		expect(workspaceAbilities(ws).actions).toEqual(["activate"]);
		expect(workspaceStatus(ws).label).toBe("Dormant");
	});

	it("offers retry for a failed build", () => {
		expect(workspaceAbilities(workspace("failed")).actions).toEqual(["retry"]);
	});
});

describe("appHref", () => {
	const ctx = {
		baseURL: "https://coder.example.com",
		appHost: "*.apps.example.com",
		workspace: workspace("running"),
		agent,
	};

	it("builds a path app URL with a trailing slash", () => {
		expect(appHref(app({}), ctx)).toBe(
			"https://coder.example.com/@noah/dev.main/apps/code-server/",
		);
	});

	it("builds a subdomain app URL from the wildcard host", () => {
		expect(appHref(app({ subdomain: true, subdomain_name: "code--main--dev--noah" }), ctx)).toBe(
			"https://code--main--dev--noah.apps.example.com/",
		);
	});

	it("returns null for a subdomain app without a wildcard host", () => {
		expect(appHref(app({ subdomain: true, subdomain_name: "x" }), { ...ctx, appHost: "" })).toBeNull();
	});

	it("opens command apps in the web terminal", () => {
		expect(appHref(app({ command: "htop", slug: "htop" }), ctx)).toBe(
			"https://coder.example.com/@noah/dev.main/terminal?app=htop",
		);
	});

	it("never puts the session token in an external URL", () => {
		expect(appHref(app({ external: true, url: "https://x.dev/?t=$SESSION_TOKEN" }), ctx)).toBeNull();
		expect(appHref(app({ external: true, url: "vscode://open" }), ctx)).toBeNull();
		expect(appHref(app({ external: true, url: "https://x.dev/" }), ctx)).toBe("https://x.dev/");
	});
});

describe("workspace names", () => {
	it("accepts valid names and rejects bad ones", () => {
		expect(validateWorkspaceName("my-dev-1")).toBeNull();
		expect(validateWorkspaceName("")).not.toBeNull();
		expect(validateWorkspaceName("-dev")).not.toBeNull();
		expect(validateWorkspaceName("dev--box")).not.toBeNull();
		expect(validateWorkspaceName("a".repeat(33))).not.toBeNull();
	});

	it("makes a valid default name from any template name", () => {
		const name = defaultWorkspaceName("Docker (Ubuntu) Template With A Very Long Name", () => 0.5);
		expect(validateWorkspaceName(name)).toBeNull();
		expect(defaultWorkspaceName("***", () => 0)).toBe("workspace-0000");
	});
});

describe("parameters", () => {
	it("prefers the preset, then the current build, then the default", () => {
		const params = [
			param({ name: "a", default_value: "da" }),
			param({ name: "b", default_value: "db" }),
			param({ name: "c", default_value: "dc" }),
			param({ name: "e", default_value: "de", ephemeral: true }),
		];
		const values = initialParameterValues(params, {
			preset: { Parameters: [{ Name: "a", Value: "preset" }] } as never,
			previous: [
				{ name: "a", value: "prev" },
				{ name: "b", value: "prev" },
				{ name: "e", value: "prev" },
			],
		});
		expect(values).toEqual({ a: "preset", b: "prev", c: "dc", e: "de" });
	});

	it("checks required, options, numbers, and patterns", () => {
		expect(validateParameter(param({ required: true }), "")).toBe("Required.");
		expect(validateParameter(param({}), "")).toBeNull();
		expect(
			validateParameter(param({ options: [{ value: "x" } as never] }), "y"),
		).toBe("Choose one of the options.");
		const n = param({ type: "number", validation_min: 1, validation_max: 8 });
		expect(validateParameter(n, "0")).toMatch(/1 or more/);
		expect(validateParameter(n, "9")).toMatch(/8 or less/);
		expect(validateParameter(n, "four")).toBe("Enter a number.");
		// Go's strconv.Atoi: whole numbers only, exact for 64-bit values.
		expect(validateParameter(n, "2.5")).toBe("Enter a whole number.");
		const big = param({ type: "number", validation_monotonic: "decreasing" });
		expect(validateParameter(big, "9007199254740993", "9007199254740992")).toMatch(/or less/);
		// A previous value that is not a whole number is not compared.
		expect(validateParameter(param({ type: "number", validation_monotonic: "increasing" }), "2", "2.5")).toBeNull();
		// Without rules any Go float is fine; other text fails when the
		// provider provisions it.
		expect(validateParameter(param({ type: "number" }), "2.5")).toBeNull();
		expect(validateParameter(param({ type: "number" }), "1e3")).toBeNull();
		expect(validateParameter(param({ type: "number" }), "-")).toBe("Enter a number.");
		expect(validateParameter(param({ type: "number" }), "auto")).toBe("Enter a number.");
		// Go decodes JSON null into an empty list.
		expect(validateParameter(param({ type: "list(string)" }), "null")).toBeNull();
		// A multi-select value must be a JSON list.
		expect(
			validateParameter(param({ type: "list(string)", form_type: "multi-select", options: [{ value: "a" } as never] }), "one"),
		).toBe("Choose one of the options.");
		expect(validateParameter(param({ type: "number", validation_monotonic: "increasing" }), "2", "4")).toMatch(
			/4 or more/,
		);
		expect(validateParameter(param({ validation_regex: "^[a-z]+$" }), "ABC")).not.toBeNull();
		// Like coderd, only "" is no value; "[]" is a chosen (empty) list.
		expect(validateParameter(param({ type: "list(string)", required: true }), "")).toBe("Required.");
		expect(validateParameter(param({ type: "list(string)", required: true }), "[]")).toBeNull();
	});

	it("asks for new required parameters and rejected ones on update", () => {
		const params = [
			param({ name: "old", required: true }),
			param({ name: "new_required", required: true }),
			param({ name: "new_default", required: true, default_value: "x" }),
			param({ name: "bad" }),
		];
		const ask = parametersToAsk(params, [{ name: "old", value: "1" }, { name: "bad", value: "1" }], ["bad"]);
		expect(ask.map((p) => p.name)).toEqual(["new_required", "bad"]);
	});
});

describe("mergeWorkspace", () => {
	// Imported here so the model tests above stay free of React Query.
	const { mergeWorkspace } = jest.requireActual<typeof import("../useWorkspaces")>("../useWorkspaces");

	it("updates a workspace in place and drops a deleted one", () => {
		const list = { workspaces: [workspace("running"), { ...workspace("stopped"), id: "w2" }], count: 2 };
		const updated = mergeWorkspace(list, workspace("stopping"));
		expect(updated.workspaces.map((w) => w.latest_build.status)).toEqual(["stopping", "stopped"]);
		const removed = mergeWorkspace(list, workspace("deleted"));
		expect(removed.workspaces.map((w) => w.id)).toEqual(["w2"]);
		expect(removed.count).toBe(1);
	});
});

describe("review fixes", () => {
	const {
		isOlderWorkspace,
		parametersToAsk: ask,
		previewToParameter,
		previewErrors,
		workspaceAbilities: abilities,
	} = jest.requireActual<typeof import("../model")>("../model");

	it("never offers one-tap retry for a failed delete", () => {
		const ws = workspace("failed", {
			latest_build: { status: "failed", transition: "delete", template_version_id: "v1", resources: [] },
		} as never);
		expect(abilities(ws).actions).toEqual([]);
		expect(abilities(ws).canDelete).toBe(true);
	});

	it("treats an earlier build or an earlier update as older", () => {
		const at = (n: number, updated: string) =>
			({ latest_build: { build_number: n, updated_at: updated } }) as unknown as Workspace;
		expect(isOlderWorkspace(at(3, "2026-01-01T00:00:02Z"), at(4, "2026-01-01T00:00:01Z"))).toBe(true);
		expect(isOlderWorkspace(at(4, "2026-01-01T00:00:01Z"), at(4, "2026-01-01T00:00:02Z"))).toBe(true);
		// Equal snapshots are current: fields like `outdated` change without a build.
		expect(isOlderWorkspace(at(4, "2026-01-01T00:00:02Z"), at(4, "2026-01-01T00:00:02Z"))).toBe(false);
	});

	it("asks again for a current value the new version rejects", () => {
		const region = param({ name: "region", options: [{ value: "us" } as never] });
		expect(ask([region], [{ name: "region", value: "eu" }]).map((p) => p.name)).toEqual(["region"]);
		expect(ask([region], [{ name: "region", value: "us" }])).toEqual([]);
	});

	it("converts dynamic parameters and their errors", () => {
		const preview = {
			name: "ides",
			display_name: "IDEs",
			description: "Pick IDEs",
			type: "list(string)",
			form_type: "multi-select",
			mutable: true,
			default_value: { value: "[]", valid: true },
			icon: "",
			options: [{ name: "GoLand", description: "", value: { value: "GO", valid: true }, icon: "" }],
			validations: [],
			required: true,
			order: 1,
			ephemeral: false,
			value: { value: "[]", valid: true },
			diagnostics: [{ severity: "error", summary: "Required", detail: "Pick at least one.", extra: {} }],
			styling: {},
		} as never;
		const p = previewToParameter(preview);
		expect(p.options[0].value).toBe("GO");
		expect(p.default_value).toBe("[]");
		expect(previewErrors([preview])).toEqual({ ides: "Pick at least one." });
	});
});

describe("second review fixes", () => {
	const { isOlderWorkspace, blockedParameters, previewToParameter } =
		jest.requireActual<typeof import("../model")>("../model");

	it("treats a job that started later as newer, with equal build timestamps", () => {
		const snap = (started?: string) =>
			({
				latest_build: {
					build_number: 5,
					updated_at: "2026-01-01T00:00:00Z",
					job: { started_at: started },
				},
			}) as unknown as Workspace;
		expect(isOlderWorkspace(snap(undefined), snap("2026-01-01T00:00:03Z"))).toBe(true);
		expect(isOlderWorkspace(snap("2026-01-01T00:00:03Z"), snap(undefined))).toBe(false);
	});

	it("blocks immutable parameters that already have a value", () => {
		const region = param({ name: "region", mutable: false });
		const cpu = param({ name: "cpu", mutable: true });
		const fresh = param({ name: "fresh", mutable: false });
		const previous = [
			{ name: "region", value: "eu" },
			{ name: "cpu", value: "2" },
		];
		expect(blockedParameters([region, cpu, fresh], previous).map((p) => p.name)).toEqual(["region"]);
	});

	it("keeps the mask flag of a dynamic parameter", () => {
		const p = previewToParameter({
			name: "token",
			display_name: "",
			description: "",
			type: "string",
			form_type: "input",
			styling: { mask_input: true },
			mutable: true,
			default_value: { value: "", valid: false },
			icon: "",
			options: [],
			validations: [],
			required: false,
			order: 0,
			ephemeral: false,
			value: { value: "", valid: false },
			diagnostics: [],
		} as never);
		expect(p.mask_input).toBe(true);
	});
});

describe("third review fixes", () => {
	const { validateParameter: check, timeKey, isOlderWorkspace } =
		jest.requireActual<typeof import("../model")>("../model");

	it("rejects a stored list value whose option was removed", () => {
		const ides = param({
			name: "ides",
			type: "list(string)",
			form_type: "multi-select",
			options: [{ value: "GO" } as never, { value: "PY" } as never],
		});
		expect(check(ides, JSON.stringify(["GO"]))).toBeNull();
		expect(check(ides, JSON.stringify(["GO", "RUBY"]))).toBe("Choose one of the options.");
	});

	it("orders times by microseconds, not only milliseconds", () => {
		expect(timeKey("2026-01-01T00:00:00.123456Z") > timeKey("2026-01-01T00:00:00.123455Z")).toBe(true);
		expect(timeKey("2026-01-01T00:00:01Z") > timeKey("2026-01-01T00:00:00.999999Z")).toBe(true);
		const snap = (t: string) =>
			({ latest_build: { build_number: 1, updated_at: t, job: {} } }) as unknown as Workspace;
		expect(isOlderWorkspace(snap("2026-01-01T00:00:00.123455Z"), snap("2026-01-01T00:00:00.123456Z"))).toBe(true);
	});
});

describe("retired list options", () => {
	const { dropRetiredOptions } = jest.requireActual<typeof import("../model")>("../model");
	it("drops retired values from editable list fields only", () => {
		const ides = param({ name: "ides", type: "list(string)", form_type: "multi-select", mutable: true, options: [{ value: "GO" } as never] });
		const fixed = param({ name: "fixed", type: "list(string)", form_type: "multi-select", mutable: false, options: [{ value: "GO" } as never] });
		const values = { ides: JSON.stringify(["GO", "RUBY"]), fixed: JSON.stringify(["RUBY"]) };
		expect(dropRetiredOptions([ides, fixed], values)).toEqual({
			ides: JSON.stringify(["GO"]),
			fixed: JSON.stringify(["RUBY"]),
		});
	});
});

describe("Go regular expressions in validation", () => {
	const { validateParameter: check } = jest.requireActual<typeof import("../model")>("../model");
	it("validates with Go's regexp semantics", () => {
		expect(check(param({ validation_regex: "(?i)^eu$" }), "us")).not.toBeNull();
		expect(check(param({ validation_regex: "(?i)^eu$" }), "Eu")).toBeNull();
		// A slug rule a template can tighten: checked before anything stops.
		expect(check(param({ validation_regex: "^[a-z]+(-[a-z]+)*$" }), "My Workspace")).not.toBeNull();
		// Unsupported syntax is left to coderd.
		expect(check(param({ validation_regex: "(a)\\1" }), "zz")).toBeNull();
	});
});

describe("simulateBuild", () => {
	const { simulateBuild } = jest.requireActual<typeof import("../model")>("../model");
	type P = { name: string; value?: string; ephemeral?: boolean; mutable?: boolean; error?: string };
	const preview = (p: P) =>
		({
			name: p.name,
			value: { value: p.value ?? "", valid: p.value !== undefined },
			ephemeral: p.ephemeral ?? false,
			mutable: p.mutable ?? true,
			diagnostics: p.error ? [{ severity: "error", summary: p.error, detail: "" }] : [],
			type: "string",
			form_type: "input",
			options: [],
			validations: [],
			required: false,
			default_value: { value: "", valid: false },
			display_name: "",
			description: "",
			icon: "",
			styling: {},
		}) as never;
	// mode is ephemeral (default "normal"); size must be "big" when mode is "burst".
	const evaluate = jest.fn(async (_v: string, inputs: Record<string, string>) => {
		const mode = inputs.mode ?? "normal";
		return {
			id: 0,
			diagnostics: [],
			parameters: [
				preview({ name: "mode", value: mode, ephemeral: true }),
				preview({
					name: "size",
					value: inputs.size,
					error: mode === "burst" && inputs.size !== "big" ? "size must be big" : undefined,
				}),
				preview({ name: "region", value: inputs.region ?? "us", mutable: false }),
			],
		} as never;
	});

	it("resets ephemeral values from the previous build, as coderd does", async () => {
		const sim = await simulateBuild(evaluate, "v2", { mode: "burst", size: "small", region: "us" }, {});
		expect(sim.failed).toBe(false);
		expect(sim.values.mode).toBe("normal");
	});

	it("uses build values over previous ones", async () => {
		const sim = await simulateBuild(evaluate, "v2", { size: "small", region: "us" }, { mode: "burst" });
		expect(sim.failed).toBe(true);
		expect(sim.errors.size).toBe("size must be big");
	});

	it("reports a changed immutable value", async () => {
		const sim = await simulateBuild(evaluate, "v2", { size: "small", region: "us" }, { region: "eu" });
		expect(sim.errors.region).toMatch(/cannot change/);
	});

	it("applies the monotonic check against the previous value", async () => {
		const limit = jest.fn(async (_v: string, inputs: Record<string, string>) => ({
			id: 0,
			diagnostics: [],
			parameters: [
				{
					...(preview({ name: "limit", value: inputs.limit ?? "5", ephemeral: true }) as object),
					validations: [{ validation_monotonic: "increasing" }],
				},
			],
		})) as never;
		const sim = await simulateBuild(limit, "v2", { limit: "10" }, {});
		expect(sim.errors.limit).toBe("Use 10 or more.");
	});

	it("stores supplied values as given and fills only missing ones", async () => {
		const normalize = jest.fn(async (_v: string, inputs: Record<string, string>) => ({
			id: 0,
			diagnostics: [],
			parameters: [
				preview({ name: "label", value: (inputs.label ?? "x").normalize("NFC") }),
				preview({ name: "fresh", value: "default" }),
			],
		})) as never;
		const decomposed = "e\u0301";
		const sim = await simulateBuild(normalize, "v2", { label: decomposed }, {});
		expect(sim.values).toEqual({ label: decomposed, fresh: "default" });
	});

	it("does not treat Object.prototype names as stored values", async () => {
		const ctor = jest.fn(async () => ({
			id: 0,
			diagnostics: [],
			parameters: [preview({ name: "constructor", value: "new", mutable: false })],
		})) as never;
		const sim = await simulateBuild(ctor, "v2", {}, {});
		expect(sim.failed).toBe(false);
		expect(sim.complete).toBe(true);
	});

	it("fails on top-level errors of the first render", async () => {
		const failing = jest.fn(async () => ({
			id: 0,
			diagnostics: [{ severity: "error", summary: "owner not found", detail: "" }],
			parameters: null,
		})) as never;
		const sim = await simulateBuild(failing, "v2", {}, {});
		expect(sim.failed).toBe(true);
		expect(sim.topErrors).toEqual(["owner not found"]);
		expect(sim.parameters).toEqual([]);
		expect(sim.complete).toBe(false);
	});
});

describe("list(string) options", () => {
	const { validateParameter: check } = jest.requireActual<typeof import("../model")>("../model");
	const options = [
		{ name: "Base", value: '["base"]', description: "", icon: "" },
		{ name: "Full", value: '["base","extra"]', description: "", icon: "" },
	];
	it("checks a radio value as a whole", () => {
		expect(check(param({ type: "list(string)", form_type: "radio", options }), '["base"]')).toBeNull();
		expect(check(param({ type: "list(string)", form_type: "radio", options }), '["other"]')).not.toBeNull();
	});
	it("checks each multi-select item", () => {
		const items = [
			{ name: "A", value: "a", description: "", icon: "" },
			{ name: "B", value: "b", description: "", icon: "" },
		];
		expect(check(param({ type: "list(string)", form_type: "multi-select", options: items }), '["a","b"]')).toBeNull();
		expect(check(param({ type: "list(string)", form_type: "multi-select", options: items }), '["c"]')).not.toBeNull();
	});
});

describe("simulateClassicBuild", () => {
	const { simulateClassicBuild } = jest.requireActual<typeof import("../model")>("../model");
	it("resets an ephemeral value at the stop and checks the start against it", () => {
		const v1 = [param({ name: "limit", type: "number", ephemeral: true, default_value: "3" })];
		const stop = simulateClassicBuild(v1, { limit: "1" }, {}, "stop");
		expect(stop.values.limit).toBe("3");
		const v2 = [
			param({ name: "limit", type: "number", ephemeral: true, default_value: "2", validation_monotonic: "increasing" }),
		];
		expect(simulateClassicBuild(v2, stop.values, {}).errors.limit).toBe("Use 3 or more.");
	});

	it("reports a changed immutable value and a missing required one", () => {
		const params = [param({ name: "region", mutable: false }), param({ name: "size", required: true })];
		const sim = simulateClassicBuild(params, { region: "us" }, { region: "eu" });
		expect(sim.errors.region).toMatch(/cannot change/);
		expect(sim.errors.size).toBe("Required.");
	});

	it("keeps an empty stored value empty and checks it as required", () => {
		const v1 = [param({ name: "label", default_value: "dev" })];
		const stop = simulateClassicBuild(v1, { label: "" }, {}, "stop");
		expect(stop.values.label).toBe("");
		const v2 = [param({ name: "label", required: true })];
		expect(simulateClassicBuild(v2, stop.values, {}).errors.label).toBe("Required.");
	});

	it("keeps previous values that a stop's version lacks", () => {
		expect(simulateClassicBuild([], { old: "x" }, {}, "stop").values).toEqual({ old: "x" });
		expect(simulateClassicBuild([], { old: "x" }, {}).values).toEqual({});
	});
});

describe("simulateBuild render completeness", () => {
	const { simulateBuild } = jest.requireActual<typeof import("../model")>("../model");
	it("treats a module that did not load as an incomplete render and keeps values", async () => {
		const evaluate = jest.fn(async () => ({
			id: 0,
			diagnostics: [{ severity: "warning", summary: "module", detail: "", extra: { code: "module_not_loaded" } }],
			parameters: [],
		})) as never;
		const sim = await simulateBuild(evaluate, "v", { fromModule: "x" }, {});
		expect(sim.complete).toBe(false);
		expect(sim.values).toEqual({ fromModule: "x" });
	});

	it("drops values of parameters a complete start render does not have", async () => {
		const evaluate = jest.fn(async () => ({ id: 0, diagnostics: [], parameters: [] })) as never;
		expect((await simulateBuild(evaluate, "v", { gone: "x" }, {})).values).toEqual({});
		expect((await simulateBuild(evaluate, "v", { gone: "x" }, {}, "stop")).values).toEqual({ gone: "x" });
	});
});

describe("prototype names", () => {
	const { initialParameterValues, validateParameters, valueOf } = jest.requireActual<typeof import("../model")>("../model");
	it("treats constructor and __proto__ as ordinary names", () => {
		const params = [param({ name: "constructor", required: true }), param({ name: "__proto__", default_value: "p" })];
		const values = initialParameterValues(params);
		expect(valueOf(values, "__proto__")).toBe("p");
		expect(Object.getPrototypeOf(values)).toBe(Object.prototype);
		expect(validateParameters(params, {}).constructor).toBe("Required.");
		expect(valueOf({}, "constructor")).toBeUndefined();
	});
});

describe("Go value rules", () => {
	const { isGoFloat, parseListStrict, toBuildParameters, simulateClassicBuild } =
		jest.requireActual<typeof import("../model")>("../model");
	it("follows strconv.ParseFloat", () => {
		for (const ok of ["1", "-2.5", ".5", "1e3", "1_000.50", "Inf", "-infinity", "NaN", "0x1p-2", "0x1.8p1"]) {
			expect([ok, isGoFloat(ok)]).toEqual([ok, true]);
		}
		// The largest binary64 value is fine; one that rounds up overflows.
		expect(isGoFloat("0x1.fffffffffffffp1023")).toBe(true);
		for (const bad of ["", "-", "auto", "+NaN", "1__0", "_1", "1e400", "0x1p1024", "0x1", "infin", "0x1.fffffffffffff8p1023"]) {
			expect([bad, isGoFloat(bad)]).toEqual([bad, false]);
		}
	});

	it("decodes lists like Go's encoding/json", () => {
		expect(parseListStrict("null")).toEqual([]);
		expect(parseListStrict('[null,"us-east"]')).toEqual(["", "us-east"]);
		expect(parseListStrict("[1]")).toBeNull();
	});

	it("sends a cleared optional field as its default", () => {
		const params = [param({ name: "label", default_value: "dev" }), param({ name: "must", required: true })];
		expect(toBuildParameters(params, { label: "", must: "" })).toEqual([
			{ name: "label", value: "dev" },
			{ name: "must", value: "" },
		]);
	});

	it("checks a stored empty value the way the provider will", () => {
		const params = [param({ name: "label", default_value: "dev", validation_regex: "^[a-z]+$", validation_error: "Bad." })];
		expect(simulateClassicBuild(params, { label: "" }, {}).errors.label).toBe("Bad.");
		expect(simulateClassicBuild(params, { label: "ok" }, {}).errors.label).toBeUndefined();
	});
});

describe("round-13 rules", () => {
	const { simulateBuild, toBuildParameters, goTrue } = jest.requireActual<typeof import("../model")>("../model");
	const base = {
		type: "string",
		form_type: "input",
		options: [],
		validations: [],
		mutable: true,
		ephemeral: false,
		default_value: { value: "", valid: false },
		display_name: "",
		description: "",
		icon: "",
		styling: {},
		diagnostics: [],
	};
	const render = (params: object[]) => jest.fn(async () => ({ id: 0, diagnostics: [], parameters: params })) as never;

	it("accepts an explicit empty value for a required field", async () => {
		const evaluate = render([{ ...base, name: "proxy", required: true, value: { value: "", valid: true } }]);
		expect((await simulateBuild(evaluate, "v", {}, { proxy: "" })).errors.proxy).toBeUndefined();
		expect((await simulateBuild(evaluate, "v", {}, {})).errors.proxy).toBe("Required.");
	});

	it("applies import-time min and max only where a static preview dropped them", async () => {
		const cpu = { ...base, name: "cpu", type: "number", required: false, value: { value: "2", valid: true } };
		const rules = [param({ name: "cpu", type: "number", validation_min: 4 })];
		const staticPreview = jest.fn(async () => ({
			id: 0,
			diagnostics: [
				{
					severity: "warning",
					summary: "This template version is missing required metadata to support dynamic parameters.",
					detail: "",
				},
			],
			parameters: [cpu],
		})) as never;
		expect((await simulateBuild(staticPreview, "v", { cpu: "2" }, {}, "start", rules)).errors.cpu).toBe("Use 4 or more.");
		// A live preview without a rule means no rule now (it can be conditional).
		expect((await simulateBuild(render([cpu]), "v", { cpu: "2" }, {}, "start", rules)).errors.cpu).toBeUndefined();
	});

	it("shares the static-preview bound check with Create", () => {
		const { importBoundsError, isStaticPreview } = jest.requireActual<typeof import("../model")>("../model");
		const cpu = { ...base, name: "cpu", type: "number", required: false, value: { value: "2", valid: true } };
		const rules = [param({ name: "cpu", type: "number", validation_max: 8 })];
		expect(
			isStaticPreview([
				{
					severity: "warning",
					summary: "This template version is missing required metadata to support dynamic parameters.",
					detail: "",
				},
			] as never),
		).toBe(true);
		expect(isStaticPreview([])).toBe(false);
		expect(importBoundsError(cpu as never, rules, "9", undefined)).toBe("Use 8 or less.");
		expect(importBoundsError(cpu as never, rules, "8", undefined)).toBeNull();
		// A preview that has its own rule keeps it.
		expect(
			importBoundsError({ ...cpu, validations: [{ validation_max: 100 }] } as never, rules, "9", undefined),
		).toBeNull();
	});

	it("asks again for stored text the preview changed when its rule cannot run here", async () => {
		const evaluate = render([
			{
				...base,
				name: "label",
				required: false,
				value: { value: "Café", valid: true },
				validations: [{ validation_regex: "(?i)^\\p{L}+$", validation_error: "Letters." }],
			},
		]);
		const sim = await simulateBuild(evaluate, "v", { label: "Café" }, {});
		expect(sim.errors.label).toMatch(/Enter this value again/);
	});

	it("keeps an empty option value and Go's true values", () => {
		const options = [{ name: "Disabled", value: "", description: "", icon: "" }];
		expect(toBuildParameters([param({ name: "mode", default_value: "on", options })], { mode: "" })).toEqual([
			{ name: "mode", value: "" },
		]);
		expect(["1", "t", "TRUE", "True", "true"].every(goTrue)).toBe(true);
		expect(goTrue("false")).toBe(false);
	});
});
