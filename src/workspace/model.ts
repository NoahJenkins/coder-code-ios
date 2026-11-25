/**
 * Pure workspace rules: status labels, allowed actions, app links, and build
 * parameters. They follow the web UI (site/src/modules/workspaces/actions.ts
 * and site/src/modules/apps/apps.ts in coder-code) so both clients agree.
 */
import { re2Match } from "./re2";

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
export type FormParameter = TemplateVersionParameter & {
	mask_input?: boolean;
	/** The parameter has a validation block (dynamic previews say so). */
	has_validation?: boolean;
};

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

/** The start of coderd's warning for a static preview (dynamicparameters/static.go). */
const STATIC_PREVIEW_WARNING = "This template version is missing required metadata to support dynamic parameters";

/** True when coderd answered with a static preview (a version imported before dynamic previews). */
export const isStaticPreview = (diagnostics: readonly FriendlyDiagnostic[] | null | undefined): boolean =>
	(diagnostics ?? []).some((d) => d.severity === "warning" && d.summary.startsWith(STATIC_PREVIEW_WARNING));

/**
 * The provider's error for an import-time min or max that a static preview
 * dropped (coderd drops a validation block that has only min or max). Use
 * it only for a static preview: a live preview's rules are complete.
 */
export const importBoundsError = (
	p: PreviewParameter,
	importRules: readonly TemplateVersionParameter[],
	value: string,
	previous: string | undefined,
): string | null => {
	if ((p.validations ?? []).length > 0) return null;
	const rule = importRules.find((r) => r.name === p.name);
	if (!rule || (rule.validation_min === undefined && rule.validation_max === undefined)) return null;
	return providerCheck(
		{ ...rule, options: [], validation_regex: undefined, validation_monotonic: undefined, has_validation: true },
		value,
		previous,
	);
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
	/**
	 * The version's import-time parameters (/rich-parameters). coderd's
	 * static preview (versions imported before dynamic previews) drops a
	 * validation block that has only min or max; the provider still
	 * applies it, so those bounds are checked from here.
	 */
	importRules: readonly TemplateVersionParameter[] = [],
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
	// coderd's static preview (a version imported before dynamic previews)
	// says so in a warning. Only then can a validation block be missing from
	// the preview; a live preview's rules are complete (and can depend on
	// other values), so import-time rules must not override them.
	const staticPreview = isStaticPreview(final.diagnostics);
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
		} else if (before !== undefined && p.value.valid && monotonicError(p, rendered, before)) {
			errors.set(p.name, monotonicError(p, rendered, before) as string);
		} else if (p.required && rendered === "" && !inputs.has(p.name)) {
			// A static preview (a version imported before dynamic previews)
			// can report a required field as empty without a diagnostic. An
			// explicit "" (an option such as "Disabled") is a real value.
			errors.set(p.name, "Required.");
		} else {
			// coderd stores the value as supplied (not normalized), and the
			// provider checks those bytes when it provisions.
			const kept = stored.get(p.name);
			const form = previewToParameter(p);
			const provider =
				kept === undefined
					? null
					: (providerCheck(form, kept, before) ??
						(staticPreview ? importBoundsError(p, importRules, kept, before) : null));
			if (provider) errors.set(p.name, provider);
			else if (
				kept !== undefined &&
				kept !== rendered &&
				form.validation_regex &&
				re2Match(form.validation_regex, kept) === null
			) {
				// The preview changed the text (it normalizes it) and the app
				// cannot run this rule on the stored bytes, which the provider
				// checks: ask for the value again, so it is stored as checked.
				errors.set(p.name, "Enter this value again: the app cannot check it against the template's rule as stored.");
			}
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
		// coderd stores the resolved value as is (an empty value stays empty)
		// and validates an empty optional value through its default.
		const value = given ?? (p.ephemeral ? undefined : before) ?? p.default_value ?? "";
		const checked = value === "" && !p.required ? (p.default_value ?? "") : value;
		// coderd checks an empty optional value through its default, but the
		// provider then gets the stored "" itself and checks it as a value.
		const error = validateParameter(p, checked, before) ?? providerCheck(p, value, before);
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
		return Array.isArray(parsed) ? parsed.map((v) => (v === null ? "" : String(v))) : [];
	} catch {
		return [];
	}
};

/**
 * Go's strconv.ParseFloat(value, 64) accepts it: the Terraform provider
 * checks every number parameter this way when it provisions.
 */
export const isGoFloat = (value: string): boolean => {
	// Specials: "inf" or "infinity" with an optional sign; "nan" without.
	if (/^[+-]?(inf|infinity)$/i.test(value) || /^nan$/i.test(value)) return true;
	if (value.includes("_") && !underscoreOK(value)) return false;
	const plain = value.replace(/_/g, "");
	const hex = /^([+-]?)0[xX]([0-9a-fA-F]*)(?:\.([0-9a-fA-F]*))?[pP]([+-]?\d+)$/.exec(plain);
	if (hex) {
		const [, , int, frac = "", exp] = hex;
		if (int === "" && frac === "") return false;
		let mantissa = BigInt(`0x${int || "0"}${frac}`);
		if (mantissa === 0n) return true;
		// Round to binary64's 53 bits (half to even), as Go does; the
		// rounded value's highest bit must stay below 2^1024, or Go
		// reports a range error.
		let shift = mantissa.toString(2).length - 53;
		if (shift > 0) {
			const big = BigInt(shift);
			const rest = mantissa & ((1n << big) - 1n);
			const half = 1n << (big - 1n);
			mantissa >>= big;
			if (rest > half || (rest === half && (mantissa & 1n) === 1n)) mantissa += 1n;
			if (mantissa === 1n << 53n) {
				mantissa >>= 1n;
				shift += 1;
			}
		} else shift = 0;
		const top = mantissa.toString(2).length - 1 + shift + Number(exp) - 4 * frac.length;
		return top < 1024;
	}
	// A decimal; one that overflows is a range error in Go.
	return /^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/.test(plain) && Number.isFinite(Number(plain));
};

/** Go's strconv underscoreOK: "_" only between digits, or after a base prefix. */
const underscoreOK = (value: string): boolean => {
	let s = value;
	if (s.startsWith("+") || s.startsWith("-")) s = s.slice(1);
	let saw = "^";
	let i = 0;
	let hexDigits = false;
	if (s.length >= 2 && s[0] === "0" && "bBoOxX".includes(s[1])) {
		i = 2;
		saw = "0";
		hexDigits = s[1] === "x" || s[1] === "X";
	}
	for (; i < s.length; i++) {
		const c = s[i];
		if ((c >= "0" && c <= "9") || (hexDigits && /[a-fA-F]/.test(c))) {
			saw = "0";
			continue;
		}
		if (c === "_") {
			if (saw !== "0") return false;
			saw = "_";
			continue;
		}
		if (saw === "_") return false;
		saw = "!";
	}
	return saw !== "_";
};

/** A JSON list of strings, or null when the value is not one (coderd's check). */
export const parseListStrict = (value: string): string[] | null => {
	try {
		const parsed: unknown = JSON.parse(value);
		// Go decodes JSON null into an empty list, and a null item into "".
		if (parsed === null) return [];
		if (!Array.isArray(parsed) || !parsed.every((v) => typeof v === "string" || v === null)) return null;
		return parsed.map((v) => (v === null ? "" : (v as string)));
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

const GO_TRUE = new Set(["1", "t", "T", "TRUE", "true", "True"]);
const GO_BOOLS = new Set([...GO_TRUE, "0", "f", "F", "FALSE", "false", "False"]);

/** Go's strconv.ParseBool result for display: true only for its true values. */
export const goTrue = (value: string): boolean => GO_TRUE.has(value);

/**
 * The Terraform provider's check of a value it gets at provisioning
 * (coder_parameter ValidateInput): options, the validation block, then the
 * type. coderd stores values as sent, so this is the check that decides
 * whether a build that coderd accepted can provision.
 */
export const providerCheck = (param: FormParameter, value: string, previous: string | undefined): string | null => {
	if (param.options.length > 0) {
		const allowed = new Set(param.options.map((o) => o.value));
		const chosen = isMultiSelect(param) ? parseListStrict(value) : [value];
		if (chosen === null || chosen.some((v) => !allowed.has(v))) return "Choose one of the options.";
	}
	const hasValidation =
		param.has_validation ??
		(!!param.validation_regex ||
			param.validation_min !== undefined ||
			param.validation_max !== undefined ||
			!!param.validation_monotonic);
	if (hasValidation) {
		if (param.type === "bool" && value !== "true" && value !== "false") return "Choose true or false.";
		if (param.type === "string" && param.validation_regex && re2Match(param.validation_regex, value) === false) {
			return param.validation_error || "The value has the wrong format.";
		}
		if (param.type === "number") {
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
	}
	if (param.type === "number" && !isGoFloat(value)) return param.validation_error || "Enter a number.";
	if (param.type === "bool" && !GO_BOOLS.has(value)) return "Choose true or false.";
	if (isListParameter(param) && parseListStrict(value) === null) return "Enter a list of values.";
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
	// Every number must parse as a float, or provisioning fails. With a rule
	// (min, max, or monotonic), coderd also needs a whole number
	// (Go's strconv.Atoi).
	if (param.type === "number" && !isGoFloat(value)) return param.validation_error || "Enter a number.";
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
	if (param.type === "string" && param.validation_regex) {
		// Go's regexp semantics, in linear time. null: a pattern the matcher
		// does not support (for example a backreference); coderd checks it.
		if (re2Match(param.validation_regex, value) === false) {
			return param.validation_error || "The value has the wrong format.";
		}
	}
	return null;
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

/**
 * The build values for a form. A cleared optional field means its default:
 * coderd would store "" itself, which the provider checks as a value and
 * can reject (for example against a regex).
 */
export const toBuildParameters = (
	params: readonly TemplateVersionParameter[],
	values: ParameterValues,
): WorkspaceBuildParameter[] =>
	params.map((p) => {
		const value = valueOf(values, p.name) ?? "";
		// An option whose value is "" (for example "Disabled") is a choice.
		const cleared = value === "" && !p.required && p.options.length === 0;
		return { name: p.name, value: cleared ? (p.default_value ?? "") : value };
	});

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
		has_validation: (p.validations ?? []).length > 0,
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

// Deadline (the web's WorkspaceScheduleControls) ---------------------------

const HOUR = 3_600_000;
/** The server refuses a deadline less than 30 minutes away. */
export const DEADLINE_MIN_MS = 30 * 60_000;
/** The web lets users extend up to 24 hours after the build's last update. */
export const DEADLINE_MAX_MS = 24 * HOUR;

/** "in 3 hours", "in 45 minutes". */
const fromNow = (ms: number): string => {
	const minutes = Math.round(ms / 60_000);
	if (minutes < 60) return `in ${Math.max(1, minutes)} minute${minutes === 1 ? "" : "s"}`;
	const hours = Math.round(ms / HOUR);
	return `in ${hours} hour${hours === 1 ? "" : "s"}`;
};

export interface DeadlineInfo {
	text: string;
	/** Less than an hour left, or the template makes it stop soon. */
	danger: boolean;
	canShorten: boolean;
	canExtend: boolean;
}

/**
 * The auto-stop text and the ±1 hour rules, as the web shows them. Null when
 * the workspace is not running or stops only by hand.
 */
export const deadlineInfo = (ws: Workspace, now: number): DeadlineInfo | null => {
	const build = ws.latest_build;
	if (build.status !== "running" || !build.deadline) return null;
	const deadline = Date.parse(build.deadline);
	if (Number.isNaN(deadline) || deadline <= 0) return null;
	const max = build.max_deadline ? Date.parse(build.max_deadline) : Number.NaN;
	const requiredSoon = !Number.isNaN(max) && max > 0 && max - deadline < 2 * HOUR && max - now < 2 * HOUR;
	const left = deadline - now;
	const text = requiredSoon ? "Required to stop soon" : left <= 0 ? "Workspace is shutting down" : `Stops ${fromNow(left)}`;
	// The web allows 24 hours after the build's last update; the server also
	// refuses a time past the template's maximum.
	const webLimit = Date.parse(build.updated_at) + DEADLINE_MAX_MS;
	const limit = !Number.isNaN(max) && max > 0 ? Math.min(webLimit, max) : webLimit;
	return {
		text,
		danger: requiredSoon || left < HOUR,
		canShorten: Math.floor((deadline - (now + DEADLINE_MIN_MS)) / HOUR) >= 1,
		canExtend: Math.floor((limit - deadline) / HOUR) >= 1,
	};
};

// Agent startup logs (the web's AgentLogs) --------------------------------

const scriptFailed = (s: { exit_code?: number; status?: string }) =>
	(s.exit_code !== undefined && s.exit_code !== 0) || (!!s.status && s.status !== "ok");

/** The web opens the logs by itself when the agent is not ready or a script failed. */
export const agentLogsStartOpen = (agent: WorkspaceAgent): boolean =>
	agent.logs_length > 0 &&
	(agent.lifecycle_state !== "ready" ||
		agent.status !== "connected" ||
		(agent.scripts ?? []).some((s) => scriptFailed(s) || s.status === "timed_out"));

// biome-ignore lint: the escape character is the point of this pattern.
const ANSI = /\u001b\[[0-9;?]*[ -/]*[@-~]/g;

/** A log line as the web shows it: no color codes, and only the text after the last carriage return. */
export const logLineText = (output: string): string => {
	const plain = output.replace(ANSI, "");
	const cr = plain.lastIndexOf("\r");
	return cr >= 0 ? plain.slice(cr + 1) : plain;
};
