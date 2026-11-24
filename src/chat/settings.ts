import type {
	ChatHarnessConfigOption,
	ChatModel,
	OrganizationChatModelsResponse,
} from "@/api/typesGenerated";

/** A model the user can pick for the built-in agent. */
export interface ModelChoice {
	id: string;
	label: string;
	/** Selectable reasoning efforts, lowest to highest. Empty: none. */
	efforts: readonly string[];
	/** The model's configured default effort, when it has one. */
	defaultEffort?: string;
}

/**
 * The models the built-in agent can use: enabled models of providers that
 * are available to the user (for example with an API key set), as the web
 * UI offers them.
 */
export const modelChoices = (catalog: OrganizationChatModelsResponse | undefined): ModelChoice[] => {
	if (!catalog) return [];
	const available = new Set(catalog.providers.filter((p) => p.available && p.enabled).map((p) => p.id));
	return catalog.models
		.filter((m) => m.enabled && available.has(m.ai_provider_id))
		.map((m: ChatModel) => ({
			id: m.id,
			label: m.display_name || m.model,
			efforts: m.reasoning_efforts ?? [],
			defaultEffort: m.model_config?.reasoning_effort?.default || undefined,
		}));
};

/** The nil UUID: coderd's "no model selected". */
export const NIL_UUID = "00000000-0000-0000-0000-000000000000";

/**
 * The model to preselect: `preferred` (for example the chat's last model)
 * when it is still offered, else the organization default, else the first.
 */
export const pickModel = (
	choices: readonly ModelChoice[],
	catalog: OrganizationChatModelsResponse | undefined,
	preferred?: string,
): ModelChoice | undefined => {
	const offered = (id?: string) => (id && id !== NIL_UUID ? choices.find((c) => c.id === id) : undefined);
	const orgDefault = catalog?.models.find((m) => m.is_default)?.id;
	return offered(preferred) ?? offered(orgDefault) ?? choices[0];
};

/** The requested effort, then the model's default, then the highest (as the web UI). */
export const pickEffort = (
	value: string | undefined,
	efforts: readonly string[],
	defaultValue?: string,
): string | undefined => {
	if (efforts.length === 0) return undefined;
	if (value && efforts.includes(value)) return value;
	if (defaultValue && efforts.includes(defaultValue)) return defaultValue;
	return efforts[efforts.length - 1];
};

/** A readable effort label: "xhigh" reads as "Extra high". */
export const effortLabel = (effort: string): string => {
	const known: Record<string, string> = {
		none: "None",
		minimal: "Minimal",
		low: "Low",
		medium: "Medium",
		high: "High",
		xhigh: "Extra high",
		max: "Max",
	};
	return known[effort] ?? effort;
};

/** Only the values that the harness still offers (a stale choice is dropped). */
export const offeredHarnessConfig = (
	options: readonly ChatHarnessConfigOption[],
	config: Readonly<Record<string, string>>,
): Record<string, string> =>
	Object.fromEntries(
		Object.entries(config).filter(([id, value]) =>
			options.some((o) => o.id === id && o.values.some((v) => v.id === value)),
		),
	);

/**
 * The value an option shows: the chat's stored value when the option still
 * offers it, else the harness's current value.
 */
export const harnessValue = (option: ChatHarnessConfigOption, stored?: Readonly<Record<string, string>>): string => {
	const own = stored && Object.prototype.hasOwnProperty.call(stored, option.id) ? stored[option.id] : undefined;
	return own !== undefined && option.values.some((v) => v.id === own) ? own : option.current_value;
};

/** The display name of an option's value. */
export const harnessValueLabel = (option: ChatHarnessConfigOption, value: string): string =>
	option.values.find((v) => v.id === value)?.name || value;

/**
 * The model a chat last ran with, as stored, for display. A model that the
 * user cannot pick now (disabled, or its provider unavailable) is marked so.
 */
export const lastModelLabel = (
	catalog: OrganizationChatModelsResponse | undefined,
	choices: readonly ModelChoice[],
	id: string | undefined,
): string | undefined => {
	if (!id || id === NIL_UUID || !catalog) return undefined;
	const model = catalog.models.find((m) => m.id === id);
	if (!model) return "Unavailable model";
	const label = model.display_name || model.model;
	return choices.some((c) => c.id === id) ? label : `${label} (unavailable)`;
};

/** The terminal command that signs a harness in, as the web UI uses. */
const SIGN_IN_COMMANDS: Record<string, string> = {
	antigravity: "agy acp --login",
	claude: "claude auth login --claudeai",
	codex: "codex login --device-auth",
	copilot: "copilot login --device-code",
	cursor: "agent login",
	grok: "grok login --device-auth",
};

export const harnessSignInCommand = (slug: string): string | undefined => SIGN_IN_COMMANDS[slug];

/** Approvals: how a harness chat answers the harness's permission requests. */
export const APPROVALS = [
	{ id: "auto", name: "Automatic", detail: "The harness runs its tools without asking." },
	{ id: "ask", name: "Ask me", detail: "You approve each tool run in the chat." },
] as const;
