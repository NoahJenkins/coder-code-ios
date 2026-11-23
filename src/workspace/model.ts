/**
 * Pure workspace rules: status labels, allowed actions, app links, and build
 * parameters. They follow the web UI (site/src/modules/workspaces/actions.ts
 * and site/src/modules/apps/apps.ts in coder-code) so both clients agree.
 */
import type {
	DynamicParametersResponse,
	FriendlyDiagnostic,
	Preset,
	PreviewParameter,
	TemplateVersionParameter,
	Workspace,
	WorkspaceAgent,
	WorkspaceApp,
	WorkspaceBuildParameter,
	WorkspaceStatus,
} from "@/api/typesGenerated";

export type Tone = "busy" | "success" | "danger" | "warning" | "neutral";

const STATUS: Record<WorkspaceStatus, { label: string; tone: Tone }> = {
	pending: { label: "Queued", tone: "busy" },
	starting: { label: "Starting", tone: "busy" },
	running: { label: "Running", tone: "success" },
	stopping: { label: "Stopping", tone: "busy" },
	stopped: { label: "Stopped", tone: "neutral" },
	failed: { label: "Failed", tone: "danger" },
	canceling: { label: "Canceling", tone: "busy" },
	canceled: { label: "Canceled", tone: "neutral" },
	deleting: { label: "Deleting", tone: "busy" },
	deleted: { label: "Deleted", tone: "neutral" },
};

export const workspaceStatus = (ws: Workspace): { label: string; tone: Tone } => {
	if (ws.dormant_at) return { label: "Dormant", tone: "warning" };
	return STATUS[ws.latest_build.status] ?? { label: ws.latest_build.status, tone: "neutral" };
};

/** True while a build runs: the workspace accepts no other action. */
export const isTransitioning = (status: WorkspaceStatus): boolean =>
	status === "pending" ||
	status === "starting" ||
	status === "stopping" ||
	status === "canceling" ||
	status === "deleting";

export type WorkspaceAction = "start" | "stop" | "restart" | "update" | "retry" | "activate";

export interface WorkspaceAbilities {
	/** The actions to show, most useful first. */
	actions: WorkspaceAction[];
	canCancel: boolean;
	canDelete: boolean;
}

export const workspaceAbilities = (ws: Workspace): WorkspaceAbilities => {
	if (ws.dormant_at) return { actions: ["activate"], canCancel: false, canDelete: true };

	const status = ws.latest_build.status;
	const canCancelJob = ws.template_allow_user_cancel_workspace_jobs;
	// The server rejects a start on an old version when the template requires
	// the active one, so offer only "update" then.
	const mustUpdate = ws.template_require_active_version && ws.outdated;

	switch (status) {
		case "running":
			return {
				actions: mustUpdate
					? ["update", "stop"]
					: ws.outdated
						? ["update", "restart", "stop"]
						: ["restart", "stop"],
				canCancel: false,
				canDelete: true,
			};
		case "stopped":
			return {
				actions: mustUpdate ? ["update"] : ws.outdated ? ["update", "start"] : ["start"],
				canCancel: false,
				canDelete: true,
			};
		case "failed":
			// A failed delete is retried only through Delete, which asks for
			// the typed name, never through a one-tap Retry.
			if (ws.latest_build.transition === "delete") {
				return { actions: [], canCancel: false, canDelete: true };
			}
			return {
				actions: ws.outdated ? ["update", "retry"] : ["retry"],
				canCancel: false,
				canDelete: true,
			};
		case "canceled":
			return { actions: ["start", "stop"], canCancel: false, canDelete: true };
		case "pending":
			return { actions: [], canCancel: true, canDelete: false };
		case "starting":
		case "stopping":
			return { actions: [], canCancel: canCancelJob, canDelete: false };
		default:
			return { actions: [], canCancel: false, canDelete: false };
	}
};

export const ACTION_LABELS: Record<WorkspaceAction, string> = {
	start: "Start",
	stop: "Stop",
	restart: "Restart",
	update: "Update",
	retry: "Retry",
	activate: "Activate",
};

/** True when the last build was a delete that failed. */
export const isFailedDelete = (ws: Workspace): boolean =>
	ws.latest_build.status === "failed" && ws.latest_build.transition === "delete";

/** The latest moment a build or its job changed. */
/**
 * A sortable key for an RFC 3339 time with full fraction precision (coderd
 * sends microseconds; Date keeps only milliseconds).
 */
export const timeKey = (t: string | undefined): string => {
	if (!t) return "";
	const ms = new Date(t).getTime();
	if (Number.isNaN(ms)) return "";
	const fraction = /\.(\d+)/.exec(t)?.[1] ?? "";
	return `${String(ms).padStart(15, "0")}.${fraction.slice(3).padEnd(6, "0")}`;
};

/** The latest moment a build or its job changed, as a sortable key. */
const buildProgress = (ws: Workspace): string => {
	const b = ws.latest_build;
	const stamps = [b.updated_at, b.job?.started_at, b.job?.completed_at, b.job?.canceled_at];
	return stamps.map(timeKey).reduce((a, k) => (k > a ? k : a), "");
};

/**
 * True when `candidate` is an older snapshot than `current`: an earlier
 * build, or the same build at an earlier point (the job started, finished,
 * or was canceled later in `current`). A slow REST response must not replace
 * a newer watch event. Equal snapshots count as current, because workspace
 * fields such as `outdated` change without a new build.
 */
export const isOlderWorkspace = (candidate: Workspace, current: Workspace): boolean => {
	const a = candidate.latest_build;
	const b = current.latest_build;
	if (a.build_number !== b.build_number) return a.build_number < b.build_number;
	return buildProgress(candidate) < buildProgress(current);
};

/** The template version a plain start or restart builds. */
export const startVersionId = (ws: Workspace): string =>
	ws.template_require_active_version
		? ws.template_active_version_id
		: ws.latest_build.template_version_id;

// ---------------------------------------------------------------------------
// Apps

const SESSION_TOKEN_PLACEHOLDER = "$SESSION_TOKEN";

export interface AppLinkContext {
	baseURL: string;
	/** The wildcard app host, such as "*.coder.example.com", or "". */
	appHost: string;
	workspace: Workspace;
	agent: WorkspaceAgent;
}

/**
 * The URL that opens an app in the browser, or null when the app cannot open
 * from the phone. External apps that need the session token are skipped: the
 * app must not put its token in a URL that leaves the app.
 */
export const appHref = (app: WorkspaceApp, ctx: AppLinkContext): string | null => {
	const { baseURL, appHost, workspace, agent } = ctx;
	if (app.external) {
		if (!app.url || app.url.includes(SESSION_TOKEN_PLACEHOLDER)) return null;
		return /^https?:\/\//i.test(app.url) ? app.url : null;
	}
	const prefix = `${baseURL}/@${encodeURIComponent(workspace.owner_name)}/${encodeURIComponent(
		workspace.name,
	)}.${encodeURIComponent(agent.name)}`;
	if (app.command) {
		return `${prefix}/terminal?app=${encodeURIComponent(app.slug)}`;
	}
	if (app.subdomain) {
		if (!appHost || !app.subdomain_name) return null;
		const protocol = new URL(baseURL).protocol;
		return `${protocol}//${appHost.replace(/\*/g, app.subdomain_name)}/`;
	}
	// The backend redirects without the trailing slash.
	return `${prefix}/apps/${encodeURIComponent(app.slug)}/`;
};

export const terminalHref = (ctx: Omit<AppLinkContext, "appHost">): string =>
	`${ctx.baseURL}/@${encodeURIComponent(ctx.workspace.owner_name)}/${encodeURIComponent(
		ctx.workspace.name,
	)}.${encodeURIComponent(ctx.agent.name)}/terminal`;

/** All agents of the latest build, in resource order. */
export const workspaceAgents = (ws: Workspace): WorkspaceAgent[] =>
	ws.latest_build.resources.flatMap((r) => r.agents ?? []);

export const agentStatusLabel = (agent: WorkspaceAgent): { label: string; tone: Tone } => {
	switch (agent.status) {
		case "connected":
			switch (agent.lifecycle_state) {
				case "starting":
				case "created":
					return { label: "Starting", tone: "busy" };
				case "start_error":
				case "start_timeout":
					return { label: "Startup script failed", tone: "warning" };
				case "shutting_down":
					return { label: "Shutting down", tone: "busy" };
				default:
					return { label: "Connected", tone: "success" };
			}
		case "connecting":
			return { label: "Connecting", tone: "busy" };
		case "timeout":
			return { label: "Not connecting", tone: "warning" };
		default:
			return { label: "Disconnected", tone: "neutral" };
	}
};

// ---------------------------------------------------------------------------
// Workspace names

const NAME_PATTERN = /^[a-zA-Z0-9]+(?:-[a-zA-Z0-9]+)*$/;
export const MAX_NAME_LENGTH = 32;

/** Returns an error message, or null when the name is valid. */
export const validateWorkspaceName = (name: string): string | null => {
	if (!name) return "Enter a name.";
	if (name.length > MAX_NAME_LENGTH) return `Use ${MAX_NAME_LENGTH} characters or fewer.`;
	if (!NAME_PATTERN.test(name)) {
		return "Use letters, numbers, and single hyphens. Do not start or end with a hyphen.";
	}
	return null;
};

/** A valid default name, such as "docker-4f2a", from a template name. */
export const defaultWorkspaceName = (templateName: string, random = Math.random): string => {
	const suffix = Math.floor(random() * 0xffff)
		.toString(16)
		.padStart(4, "0");
	const base = templateName
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, "-")
		.replace(/^-+|-+$/g, "")
		.slice(0, MAX_NAME_LENGTH - suffix.length - 1)
		.replace(/-+$/, "");
	return base ? `${base}-${suffix}` : `workspace-${suffix}`;
};

// ---------------------------------------------------------------------------
// Build parameters

export type ParameterValues = Record<string, string>;

/** A form field. Dynamic parameters can ask to mask the input (a secret). */
export type FormParameter = TemplateVersionParameter & { mask_input?: boolean };

/**
 * Parameters in `ask` that the user cannot fix: immutable ones that already
 * have a value. An update that needs them would fail after the stop.
 */
export const blockedParameters = (
	ask: readonly TemplateVersionParameter[],
	previous: readonly WorkspaceBuildParameter[],
): TemplateVersionParameter[] => {
	const has = new Set(previous.map((p) => p.name));
	return ask.filter((p) => !p.mutable && has.has(p.name));
};

/** Evaluates a template version's dynamic parameters with these values. */
export type Evaluate = (versionId: string, inputs: ParameterValues) => Promise<DynamicParametersResponse>;

/** True when `values` has its own entry `name` (not one from Object.prototype). */
export const hasValue = (values: object, name: string): boolean => Object.prototype.hasOwnProperty.call(values, name);

/**
 * The record's own entry `name`, or undefined. Parameter names come from
 * templates, so a name such as "constructor" must not read Object.prototype.
 */
export const valueOf = <T>(record: Readonly<Record<string, T>>, name: string): T | undefined =>
	hasValue(record, name) ? record[name] : undefined;

/** What a build of a dynamic template would do, as coderd resolves it. */
export type BuildSimulation = {
	/** The build would be rejected. */
	failed: boolean;
	/** The final render ran without top-level errors and returned parameters. */
	complete: boolean;
	/** Errors that belong to no parameter. */
	topErrors: string[];
	/** Errors by parameter name (rule failures, immutable and monotonic checks). */
	errors: Record<string, string>;
	/** The parameters of the final render. */
	parameters: PreviewParameter[];
	/**
	 * The values the build would store: the supplied ones as given, and the
	 * rendered value of each parameter that had none.
	 */
	values: ParameterValues;
};

const errorText = (diagnostics: readonly FriendlyDiagnostic[] | null | undefined): string[] =>
	(diagnostics ?? []).filter((d) => d.severity === "error").map((d) => d.detail || d.summary);

export const toValueMap = (params: readonly { name: string; value: string }[]): ParameterValues =>
	Object.fromEntries(params.map((p) => [p.name, p.value]));

/** coderd's monotonic check for a number against the previous build's value. */
const monotonicError = (p: PreviewParameter, value: string, previous: string): string | null => {
	const n = atoi(value);
	if (n === null) return null;
	for (const v of p.validations ?? []) {
		const message = monotonicMessage(v.validation_monotonic, n, previous);
		if (message) return message;
	}
	return null;
};

/** A module that did not load hides its parameters: the render is incomplete. */
const incompleteRender = (diagnostics: readonly FriendlyDiagnostic[] | null | undefined): boolean =>
	(diagnostics ?? []).some((d) => d.extra?.code === "module_not_loaded");

/**
 * Resolves a build of a dynamic template the way coderd does
 * (dynamicparameters.ResolveParameters):
 *
 * 1. Render with the previous build's values. Top-level errors fail the build.
 * 2. Start from the previous values plus the build's values, and drop the
 *    previous value of every parameter that render 1 marks ephemeral.
 * 3. Render with those values. Any error fails the build.
 * 4. An immutable parameter must keep its previous value, and a monotonic
 *    one must not go the wrong way.
 *
 * A stop build resolves its own (current) version the same way, so a start
 * after a stop must use the stop's result as its previous values. Only a
 * complete start render drops values of parameters it does not have.
 */
export const simulateBuild = async (
	evaluate: Evaluate,
	versionId: string,
	previous: ParameterValues,
	buildValues: ParameterValues,
	transition: "start" | "stop" = "start",
): Promise<BuildSimulation> => {
	const prev = new Map(Object.entries(previous));
	const build = new Map(Object.entries(buildValues));
	const first = await evaluate(versionId, previous);
	const firstErrors = errorText(first.diagnostics);
	if (firstErrors.length > 0) {
		return {
			failed: true,
			complete: false,
			topErrors: firstErrors,
			errors: {},
			parameters: [...(first.parameters ?? [])],
			values: previous,
		};
	}
	const inputs = new Map([...prev, ...build]);
	for (const p of first.parameters ?? []) {
		if (p.ephemeral && !build.has(p.name)) inputs.delete(p.name);
	}
	const final = await evaluate(versionId, Object.fromEntries(inputs));
	const parameters = [...(final.parameters ?? [])];
	const errors = new Map<string, string>();
	const stored = new Map(inputs);
	for (const p of parameters) {
		const rendered = p.value.valid ? p.value.value : "";
		if (!stored.has(p.name) && p.value.valid) stored.set(p.name, rendered);
		const [error] = errorText(p.diagnostics);
		const before = prev.get(p.name);
		if (error) errors.set(p.name, error);
		else if (!p.mutable && before !== undefined && rendered !== before) {
			errors.set(p.name, "It cannot change after the workspace was created.");
		} else if (before !== undefined && p.value.valid) {
			const monotonic = monotonicError(p, rendered, before);
			if (monotonic) errors.set(p.name, monotonic);
		}
	}
	const topErrors = errorText(final.diagnostics);
	const complete = topErrors.length === 0 && final.parameters != null && !incompleteRender(final.diagnostics);
	// A complete start render narrows the stored set to its parameters.
	if (transition === "start" && complete) {
		const names = new Set(parameters.map((p) => p.name));
		for (const name of [...stored.keys()]) if (!names.has(name)) stored.delete(name);
	}
	return {
		failed: topErrors.length > 0 || errors.size > 0,
		complete,
		topErrors,
		errors: Object.fromEntries(errors),
		parameters,
		values: Object.fromEntries(stored),
	};
};

/**
 * Resolves a build of a classic template the way coderd does
 * (codersdk.ParameterResolver.ValidateResolve): a supplied value, else the
 * previous value (not for ephemeral parameters), else the default; then the
 * immutable, required, option, and validation checks against the previous
 * value. A stop keeps previous values of parameters its version lacks.
 */
export const simulateClassicBuild = (
	params: readonly TemplateVersionParameter[],
	previous: ParameterValues,
	buildValues: ParameterValues,
	transition: "start" | "stop" = "start",
): { errors: Record<string, string>; values: ParameterValues } => {
	const prev = new Map(Object.entries(previous));
	const build = new Map(Object.entries(buildValues));
	const errors = new Map<string, string>();
	const stored = new Map<string, string>(transition === "start" ? [] : prev);
	for (const p of params) {
		const before = prev.get(p.name);
		const given = build.get(p.name);
		if (!p.mutable && given !== undefined && before !== undefined && given !== before) {
			errors.set(p.name, "It cannot change after the workspace was created.");
			continue;
		}
		if (p.required && given === undefined && before === undefined) {
			errors.set(p.name, "Required.");
			continue;
		}
		let value = given ?? (p.ephemeral ? undefined : before) ?? p.default_value ?? "";
		if (value === "" && !p.required) value = p.default_value ?? "";
		const error = validateParameter(p, value, before);
		if (error) errors.set(p.name, error);
		stored.set(p.name, value);
	}
	return { errors: Object.fromEntries(errors), values: Object.fromEntries(stored) };
};

/** Parameter names that the preset sets. The form locks these. */
export const presetParameterNames = (preset: Preset | null | undefined): Set<string> =>
	new Set((preset?.Parameters ?? []).map((p) => p.Name));

/**
 * Start values for the parameter form. A value from the current build comes
 * first, then the preset, then the template default.
 */
export const initialParameterValues = (
	params: readonly TemplateVersionParameter[],
	options: { preset?: Preset | null; previous?: readonly WorkspaceBuildParameter[] } = {},
): ParameterValues => {
	const fromPreset = new Map((options.preset?.Parameters ?? []).map((p) => [p.Name, p.Value]));
	const fromPrevious = new Map((options.previous ?? []).map((p) => [p.name, p.value]));
	// Built from entries, never by assignment: a parameter can be named
	// "__proto__".
	return Object.fromEntries(
		params.map((param) => [
			param.name,
			fromPreset.get(param.name) ??
				(param.ephemeral ? undefined : fromPrevious.get(param.name)) ??
				param.default_value ??
				"",
		]),
	);
};

/**
 * Drops list values whose option the template no longer offers, for fields
 * the user can edit. The form shows only current options, so a retired value
 * could not be removed otherwise. Immutable fields keep their value; the
 * update preflight reports them.
 */
export const dropRetiredOptions = (
	params: readonly TemplateVersionParameter[],
	values: ParameterValues,
): ParameterValues => {
	const changes: [string, string][] = [];
	for (const p of params) {
		if (!p.mutable || !isMultiSelect(p) || p.options.length === 0) continue;
		const allowed = new Set(p.options.map((o) => o.value));
		const current = parseList(valueOf(values, p.name) ?? "");
		const kept = current.filter((v) => allowed.has(v));
		if (kept.length !== current.length) changes.push([p.name, JSON.stringify(kept)]);
	}
	return { ...values, ...Object.fromEntries(changes) };
};

/** True for list(string) parameters, whose value is a JSON array. */
export const isListParameter = (param: TemplateVersionParameter): boolean =>
	param.type === "list(string)";

/**
 * True when each list item is one option (form type "multi-select"). Other
 * list(string) parameters with options (for example radio) pick one option
 * whose value is a whole JSON list, as coderd checks them.
 */
export const isMultiSelect = (param: TemplateVersionParameter): boolean =>
	isListParameter(param) && param.form_type === "multi-select";

export const parseList = (value: string): string[] => {
	try {
		const parsed: unknown = JSON.parse(value || "[]");
		return Array.isArray(parsed) ? parsed.map(String) : [];
	} catch {
		return [];
	}
};

/** A JSON list of strings, or null when the value is not one (coderd's check). */
export const parseListStrict = (value: string): string[] | null => {
	try {
		const parsed: unknown = JSON.parse(value);
		return Array.isArray(parsed) && parsed.every((v) => typeof v === "string") ? parsed : null;
	} catch {
		return null;
	}
};

const INT64_MIN = -(2n ** 63n);
const INT64_MAX = 2n ** 63n - 1n;

/** Go's strconv.Atoi on a 64-bit platform: a signed decimal integer in range, or null. */
export const atoi = (value: string): bigint | null => {
	if (!/^[+-]?\d+$/.test(value)) return null;
	const n = BigInt(value);
	return n < INT64_MIN || n > INT64_MAX ? null : n;
};

/** coderd's monotonic rule; a previous value that is not an integer is not compared. */
const monotonicMessage = (rule: string | null | undefined, value: bigint, previous: string | undefined) => {
	const prev = previous === undefined ? null : atoi(previous);
	if (!rule || prev === null) return null;
	if (rule === "increasing" && value < prev) return `Use ${prev} or more.`;
	if (rule === "decreasing" && value > prev) return `Use ${prev} or less.`;
	return null;
};

/** Returns an error message, or null when the value is valid. */
export const validateParameter = (
	param: TemplateVersionParameter,
	value: string,
	previous?: string,
): string | null => {
	// Like coderd, only "" is no value; "[]" is a list the user chose.
	if (value === "") return param.required ? "Required." : null;

	if (param.options.length > 0) {
		const allowed = new Set(param.options.map((o) => o.value));
		// coderd checks every selected value of a multi-select against the
		// options, and any other value as a whole.
		const chosen = isMultiSelect(param) ? parseListStrict(value) : [value];
		if (chosen === null || chosen.some((v) => !allowed.has(v))) return "Choose one of the options.";
	}
	if (isListParameter(param) && parseListStrict(value) === null) return "Enter a list of values.";
	// Like coderd, a number is checked only when it has a rule (min, max, or
	// monotonic), and then it must be a whole number (Go's strconv.Atoi).
	const hasRule =
		param.validation_min !== undefined ||
		param.validation_max !== undefined ||
		!!param.validation_monotonic;
	if (param.type === "number" && hasRule) {
		const n = atoi(value);
		if (n === null) return param.validation_error || "Enter a whole number.";
		if (param.validation_min !== undefined && n < BigInt(param.validation_min)) {
			return param.validation_error || `Use ${param.validation_min} or more.`;
		}
		if (param.validation_max !== undefined && n > BigInt(param.validation_max)) {
			return param.validation_error || `Use ${param.validation_max} or less.`;
		}
		const monotonic = monotonicMessage(param.validation_monotonic, n, previous);
		if (monotonic) return monotonic;
	}
	if (param.type === "bool" && value !== "true" && value !== "false") {
		return "Choose true or false.";
	}
	if (param.type === "string" && param.validation_regex && value.length <= MAX_LOCAL_REGEX_INPUT) {
		const re = goRegExp(param.validation_regex);
		// null: a pattern the app does not check; the server still checks it.
		if (re && !re.test(value)) {
			return param.validation_error || "The value has the wrong format.";
		}
	}
	return null;
};

/** Longer values are left to the server, so a slow pattern cannot stall the app. */
const MAX_LOCAL_REGEX_INPUT = 256;

/**
 * Counts choice points outside character classes: quantifiers (*, +, ?,
 * {n,m}) and alternations (|). JavaScript backtracks, unlike RE2: with two
 * or more, a value that almost matches can take polynomial or exponential
 * time. With at most one, a check of a value up to MAX_LOCAL_REGEX_INPUT
 * stays fast.
 */
const choicePoints = (source: string): number => {
	let count = 0;
	for (let i = 0; i < source.length; i++) {
		const c = source[i];
		if (c === "\\") i++;
		else if (c === "[") {
			while (i < source.length && source[i] !== "]") i += source[i] === "\\" ? 2 : 1;
		} else if (c === "(" && source.startsWith("?:", i + 1)) i += 2;
		else if ("*+?{|".includes(c)) count++;
	}
	return count;
};

/**
 * Translates an RE2 pattern body to JavaScript (with the `u` flag), or
 * returns null. Only syntax that both engines read the same way passes:
 * literals, escaped punctuation, \d \w \b \t \n \r, simple character
 * classes, (...) and (?:...) groups, alternation, anchors, and quantifiers.
 * Anything else (POSIX classes, \p, \A, \z, \s, named groups, flags inside
 * the pattern, ...) returns null, and the server checks the value.
 */
const translateRE2 = (source: string, flags: string): string | null => {
	// With "i" and "u", JavaScript's \b also treats U+017F and U+212A as word
	// characters; RE2 does not.
	const dotAll = flags.includes("s");
	if (flags.includes("i") && /\\b/.test(source)) return null;
	const isPunct = (c: string) => /^[!-/:-@[-`{-~]$/.test(c);
	const escape = (c: string | undefined): string | null =>
		c !== undefined && ("dwbtnr".includes(c) || isPunct(c)) ? `\\${c}` : null;
	let out = "";
	let i = 0;
	while (i < source.length) {
		const c = source[i];
		if (c === "\\") {
			const e = escape(source[i + 1]);
			if (e === null) return null;
			out += e;
			i += 2;
		} else if (c === "[") {
			let j = i + 1;
			let cls = "[";
			if (source[j] === "^") {
				cls += "^";
				j++;
			}
			// RE2 reads a leading "]" as a literal; JavaScript as the end.
			if (source[j] === "]") return null;
			while (j < source.length && source[j] !== "]") {
				const d = source[j];
				if (d === "[" && source[j + 1] === ":") return null;
				if (d === "\\") {
					const next = source[j + 1];
					// \b means backspace in a JavaScript class, not in RE2.
					if (next === "b") return null;
					const e = escape(next);
					if (e === null) return null;
					cls += e;
					j += 2;
				} else {
					cls += d === "[" ? "\\[" : d;
					j++;
				}
			}
			if (j >= source.length) return null;
			out += `${cls}]`;
			i = j + 1;
		} else if (c === "(") {
			if (source[i + 1] === "?") {
				if (source[i + 2] !== ":") return null;
				out += "(?:";
				i += 3;
			} else {
				out += "(";
				i++;
			}
		} else if (c === "{") {
			const m = /^\{\d+(,\d*)?\}/.exec(source.slice(i));
			if (!m) return null;
			out += m[0];
			i += m[0].length;
		} else if (c === ".") {
			// RE2's "." excludes only \n; JavaScript's also \r, U+2028, U+2029.
			out += dotAll ? "." : "[^\\n]";
			i++;
		} else {
			out += c;
			i++;
		}
	}
	return out;
};

/**
 * Compiles a Go (RE2) pattern as a JavaScript RegExp, or returns null. Go
 * writes flags inline at the start, such as "(?i)^eu$"; JavaScript needs them
 * as flags. Returns null when JavaScript cannot read the pattern the same
 * way; the server still checks the value.
 */
export const goRegExp = (pattern: string): RegExp | null => {
	// Not "m": RE2 ends a line only at \n, JavaScript also at \r and others.
	const inline = /^\(\?([is]+)\)/.exec(pattern);
	const flags = inline ? [...new Set(inline[1])].join("") : "";
	const body = inline ? pattern.slice(inline[0].length) : pattern;
	if (choicePoints(body) > 1) return null;
	const source = translateRE2(body, flags);
	if (source === null) return null;
	try {
		return new RegExp(source, `${flags}u`);
	} catch {
		return null;
	}
};

export const validateParameters = (
	params: readonly TemplateVersionParameter[],
	values: ParameterValues,
	previous?: readonly WorkspaceBuildParameter[],
): Record<string, string> => {
	const prev = new Map((previous ?? []).map((p) => [p.name, p.value]));
	const errors: [string, string][] = [];
	for (const param of params) {
		const error = validateParameter(param, valueOf(values, param.name) ?? "", prev.get(param.name));
		if (error) errors.push([param.name, error]);
	}
	return Object.fromEntries(errors);
};

export const toBuildParameters = (
	params: readonly TemplateVersionParameter[],
	values: ParameterValues,
): WorkspaceBuildParameter[] =>
	params.map((p) => ({ name: p.name, value: valueOf(values, p.name) ?? "" }));

/**
 * Parameters to ask for on update, before anything stops the workspace:
 * - new required ones without a default and without a current value;
 * - current values that the new version no longer accepts (for example a
 *   removed option, or a new range);
 * - ones the server rejected.
 */
export const parametersToAsk = (
	params: readonly TemplateVersionParameter[],
	previous: readonly WorkspaceBuildParameter[],
	rejected: readonly string[] = [],
): TemplateVersionParameter[] => {
	const prev = new Map(previous.map((p) => [p.name, p.value]));
	return params.filter((p) => {
		if (rejected.includes(p.name)) return true;
		if (p.ephemeral) return false;
		const current = prev.get(p.name);
		if (current === undefined) return p.required && p.default_value === "";
		return validateParameter(p, current) !== null;
	});
};

// ---------------------------------------------------------------------------
// Dynamic parameters

/**
 * Converts a dynamic parameter (from `dynamic-parameters/evaluate`) to the
 * classic shape that the parameter form uses.
 */
export const previewToParameter = (p: PreviewParameter): FormParameter => {
	const v = p.validations[0];
	return {
		mask_input: p.styling?.mask_input ?? false,
		name: p.name,
		display_name: p.display_name || undefined,
		description: p.description,
		description_plaintext: p.description,
		type: p.type,
		form_type: p.form_type,
		mutable: p.mutable,
		default_value: p.default_value.valid ? p.default_value.value : "",
		icon: p.icon,
		options: p.options.map((o) => ({
			name: o.name,
			description: o.description,
			value: o.value.valid ? o.value.value : "",
			icon: o.icon,
		})),
		validation_error: v?.validation_error || undefined,
		validation_regex: v?.validation_regex ?? undefined,
		validation_min: v?.validation_min ?? undefined,
		validation_max: v?.validation_max ?? undefined,
		validation_monotonic: (v?.validation_monotonic ?? undefined) as TemplateVersionParameter["validation_monotonic"],
		required: p.required,
		ephemeral: p.ephemeral,
	};
};

/** Error diagnostics from the server, by parameter name. */
export const previewErrors = (params: readonly PreviewParameter[]): Record<string, string> => {
	const errors: [string, string][] = [];
	for (const p of params) {
		const d = p.diagnostics.find((x) => x.severity === "error");
		if (d) errors.push([p.name, d.detail || d.summary]);
	}
	return Object.fromEntries(errors);
};
