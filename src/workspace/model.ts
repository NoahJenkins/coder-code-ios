/**
 * Pure workspace rules: status labels, allowed actions, app links, and build
 * parameters. They follow the web UI (site/src/modules/workspaces/actions.ts
 * and site/src/modules/apps/apps.ts in coder-code) so both clients agree.
 */
import type {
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
	const values: ParameterValues = {};
	for (const param of params) {
		values[param.name] =
			fromPreset.get(param.name) ??
			(param.ephemeral ? undefined : fromPrevious.get(param.name)) ??
			param.default_value ??
			"";
	}
	return values;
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
	const next = { ...values };
	for (const p of params) {
		if (!p.mutable || !isListParameter(p) || p.options.length === 0) continue;
		const allowed = new Set(p.options.map((o) => o.value));
		const current = parseList(next[p.name] ?? "");
		const kept = current.filter((v) => allowed.has(v));
		if (kept.length !== current.length) next[p.name] = JSON.stringify(kept);
	}
	return next;
};

/** True for list(string) parameters, whose value is a JSON array. */
export const isListParameter = (param: TemplateVersionParameter): boolean =>
	param.type === "list(string)";

export const parseList = (value: string): string[] => {
	try {
		const parsed: unknown = JSON.parse(value || "[]");
		return Array.isArray(parsed) ? parsed.map(String) : [];
	} catch {
		return [];
	}
};

/** Returns an error message, or null when the value is valid. */
export const validateParameter = (
	param: TemplateVersionParameter,
	value: string,
	previous?: string,
): string | null => {
	const empty = isListParameter(param) ? parseList(value).length === 0 : value === "";
	if (empty) return param.required ? "Required." : null;

	if (param.options.length > 0) {
		const allowed = new Set(param.options.map((o) => o.value));
		// coderd checks every selected value of a list against the options.
		const chosen = isListParameter(param) ? parseList(value) : [value];
		if (chosen.some((v) => !allowed.has(v))) return "Choose one of the options.";
	}
	if (param.type === "number") {
		const n = Number(value);
		if (!Number.isFinite(n)) return "Enter a number.";
		if (param.validation_min !== undefined && n < param.validation_min) {
			return param.validation_error || `Use ${param.validation_min} or more.`;
		}
		if (param.validation_max !== undefined && n > param.validation_max) {
			return param.validation_error || `Use ${param.validation_max} or less.`;
		}
		if (previous !== undefined && previous !== "" && param.validation_monotonic) {
			const p = Number(previous);
			if (param.validation_monotonic === "increasing" && n < p) return `Use ${p} or more.`;
			if (param.validation_monotonic === "decreasing" && n > p) return `Use ${p} or less.`;
		}
	}
	if (param.type === "bool" && value !== "true" && value !== "false") {
		return "Choose true or false.";
	}
	if (param.type === "string" && param.validation_regex) {
		const re = goRegExp(param.validation_regex);
		// null: a pattern JavaScript cannot compile; the server still checks it.
		if (re && !re.test(value)) {
			return param.validation_error || "The value has the wrong format.";
		}
	}
	return null;
};

/**
 * RE2 syntax that JavaScript reads differently or not at all: \A, \z, \Z,
 * \Q...\E, \C, POSIX classes such as [[:alpha:]], (?P<name>...), and flags
 * anywhere but the start. A local check of such a pattern could reject a
 * value that coderd accepts, so the app leaves it to the server.
 */
const RE2_ONLY = /\\[AzZQEC]|\[\[:|\(\?P<|.\(\?[imsU-]+[):]/;

/**
 * Compiles a Go (RE2) pattern as a JavaScript RegExp, or returns null. Go
 * writes flags inline at the start, such as "(?i)^eu$"; JavaScript needs them
 * as flags. Returns null when JavaScript cannot compile the pattern or would
 * read it differently; the server still checks the value.
 */
export const goRegExp = (pattern: string): RegExp | null => {
	if (RE2_ONLY.test(pattern)) return null;
	const inline = /^\(\?([imsU]+)\)/.exec(pattern);
	let source = pattern;
	let flags = "";
	if (inline) {
		// RE2's U (ungreedy) has no JavaScript form.
		if (inline[1].includes("U")) return null;
		flags = [...new Set(inline[1])].join("");
		source = pattern.slice(inline[0].length);
	}
	try {
		return new RegExp(source, flags);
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
	const errors: Record<string, string> = {};
	for (const param of params) {
		const error = validateParameter(param, values[param.name] ?? "", prev.get(param.name));
		if (error) errors[param.name] = error;
	}
	return errors;
};

export const toBuildParameters = (
	params: readonly TemplateVersionParameter[],
	values: ParameterValues,
): WorkspaceBuildParameter[] =>
	params.map((p) => ({ name: p.name, value: values[p.name] ?? "" }));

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
	const errors: Record<string, string> = {};
	for (const p of params) {
		const d = p.diagnostics.find((x) => x.severity === "error");
		if (d) errors[p.name] = d.detail || d.summary;
	}
	return errors;
};
