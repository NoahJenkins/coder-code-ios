/**
 * Pure rules of the web UI's user settings pages, ported so the app makes
 * the same decisions (site/src/pages/UserSettingsPage and site/src/theme).
 */
import type { AppearancePreference } from "@/appearance";
import type {
	NotificationTemplate,
	TerminalFontName,
	UpdateUserAppearanceSettingsRequest,
	UserAppearanceSettings,
	UserSecret,
} from "@/api/typesGenerated";

// Appearance --------------------------------------------------------------

/** The web's color vision variants. Each has a light and a dark theme. */
export type ColorVision = "default" | "protan-deuter" | "tritan";

export const COLOR_VISION_LABELS: Record<ColorVision, string> = {
	default: "Default",
	"protan-deuter": "Protanopia and deuteranopia",
	tritan: "Tritanopia",
};

export const TERMINAL_FONTS: { value: TerminalFontName; label: string }[] = [
	{ value: "geist-mono", label: "Geist Mono" },
	{ value: "fira-code", label: "Fira Code" },
	{ value: "ibm-plex-mono", label: "IBM Plex Mono" },
	{ value: "jetbrains-mono", label: "JetBrains Mono" },
	{ value: "source-code-pro", label: "Source Code Pro" },
];

const THEMES = ["light", "light-protan-deuter", "light-tritan", "dark", "dark-protan-deuter", "dark-tritan"];
const isTheme = (t: string | undefined): t is string => !!t && THEMES.includes(t);

const visionOf = (theme: string): ColorVision =>
	theme.endsWith("-protan-deuter") ? "protan-deuter" : theme.endsWith("-tritan") ? "tritan" : "default";

const themeFor = (scheme: "light" | "dark", vision: ColorVision) =>
	vision === "default" ? scheme : `${scheme}-${vision}`;

const LEGACY_AUTO: Record<string, ColorVision> = {
	auto: "default",
	"auto-protan-deuter": "protan-deuter",
	"auto-tritan": "tritan",
};

/** The web's decoded appearance: a mode and the theme for each OS scheme. */
export interface ThemeDraft {
	mode: "sync" | "single";
	/** The single theme (single mode). */
	theme: string;
	light: string;
	dark: string;
}

/** Decodes stored settings as the web's themeMode.ts does. */
export const decodeTheme = (s: UserAppearanceSettings): ThemeDraft => {
	const pref = s.theme_preference;
	if (s.theme_mode === "sync" || (s.theme_mode !== "single" && pref in LEGACY_AUTO)) {
		const legacy = s.theme_mode === "sync" ? undefined : LEGACY_AUTO[pref];
		const light = legacy ? themeFor("light", legacy) : isTheme(s.theme_light) ? s.theme_light : "light";
		const dark = legacy ? themeFor("dark", legacy) : isTheme(s.theme_dark) ? s.theme_dark : "dark";
		return { mode: "sync", theme: dark, light, dark };
	}
	const theme = isTheme(pref) ? pref : "dark";
	const vision = visionOf(theme);
	return {
		mode: "single",
		theme,
		light: isTheme(s.theme_light) ? s.theme_light : themeFor("light", vision),
		dark: isTheme(s.theme_dark) ? s.theme_dark : themeFor("dark", vision),
	};
};

/** The app's choice for the server's settings: sync is System. */
export const appPreferenceFor = (s: UserAppearanceSettings): AppearancePreference => {
	const d = decodeTheme(s);
	if (d.mode === "sync") return "system";
	return d.theme.startsWith("light") ? "light" : "dark";
};

/** The color vision variant in use (of the single theme, or of the dark slot). */
export const colorVisionFor = (s: UserAppearanceSettings): ColorVision => {
	const d = decodeTheme(s);
	return visionOf(d.mode === "single" ? d.theme : d.dark);
};

/**
 * The full request (the web always sends all fields) for an app choice, a
 * color vision variant, and a terminal font. `osScheme` picks
 * theme_preference in sync mode, as the web does.
 */
export const appearanceRequest = (
	current: UserAppearanceSettings,
	change: { pref?: AppearancePreference; vision?: ColorVision; font?: TerminalFontName },
	osScheme: "light" | "dark",
): UpdateUserAppearanceSettingsRequest => {
	const d = decodeTheme(current);
	const pref = change.pref ?? appPreferenceFor(current);
	const vision = change.vision ?? colorVisionFor(current);
	const light = change.vision ? themeFor("light", vision) : d.light;
	const dark = change.vision ? themeFor("dark", vision) : d.dark;
	const mode = pref === "system" ? "sync" : "single";
	const preference = pref === "light" ? light : pref === "dark" ? dark : osScheme === "dark" ? dark : light;
	return {
		theme_mode: mode,
		theme_light: light,
		theme_dark: dark,
		theme_preference: preference,
		terminal_font: change.font ?? current.terminal_font ?? "",
	};
};

// Account ------------------------------------------------------------------

/** The web's username rules. Null when valid. */
export const usernameError = (username: string): string | null => {
	if (!username) return "Enter a username.";
	if (username.length > 32) return "A username can have a maximum of 32 characters.";
	if (!/^[a-zA-Z0-9]+(?:-[a-zA-Z0-9]+)*$/.test(username)) {
		return "Use letters, numbers, and single hyphens between them only.";
	}
	return null;
};

// Tokens -------------------------------------------------------------------

const DAY_NS = 86_400_000_000_000;

export interface LifetimeOption {
	label: string;
	days: number;
}

/**
 * The web's lifetime choices: 7, 30, 60, and 90 days when the maximum
 * allows them, or one shorter choice when the maximum is under a day.
 * `maxNs` 0 means no maximum.
 */
export const lifetimeOptions = (maxNs: number): LifetimeOption[] => {
	const maxDays = maxNs > 0 ? maxNs / DAY_NS : Number.POSITIVE_INFINITY;
	if (maxDays < 1) {
		const hours = Math.max(1, Math.floor(maxNs / 3_600_000_000_000));
		return [{ label: `${hours} hour${hours === 1 ? "" : "s"}`, days: maxDays }];
	}
	return [7, 30, 60, 90].filter((d) => d <= maxDays).map((d) => ({ label: `${d} days`, days: d }));
};

/** True when the user can type a custom number of days. */
export const allowsCustomLifetime = (maxNs: number) => maxNs <= 0 || maxNs >= DAY_NS;

/** The default choice: 30 days if allowed, else the first. */
export const defaultLifetime = (options: LifetimeOption[]) =>
	options.find((o) => o.days === 30) ?? options[0];

/** The lifetime in nanoseconds for the request, capped at the maximum. */
export const lifetimeNs = (days: number, maxNs: number) => {
	const ns = Math.round(days * DAY_NS);
	return maxNs > 0 ? Math.min(ns, maxNs) : ns;
};

/** The server's zero time ("0001-01-01...") means never. */
export const isZeroTime = (iso: string | undefined) => !iso || new Date(iso).getTime() <= 0;

// Secrets ------------------------------------------------------------------

export type SecretDelivery = "env var" | "file" | "env var + file" | "not injected";

export const secretDelivery = (s: Pick<UserSecret, "env_name" | "file_path">, filePathEnabled: boolean): SecretDelivery => {
	const env = !!s.env_name;
	const file = filePathEnabled && !!s.file_path;
	if (env && file) return "env var + file";
	if (env) return "env var";
	if (file) return "file";
	return "not injected";
};

/** A secret can be on only when it reaches the workspace in some way. */
export const secretCanEnable = (s: Pick<UserSecret, "env_name" | "file_path">, filePathEnabled: boolean) =>
	secretDelivery(s, filePathEnabled) !== "not injected";

/** The web's file path rule. Null when valid or empty. */
export const filePathError = (path: string): string | null =>
	path && !path.startsWith("~/") && !path.startsWith("/") ? "The path must start with ~/ or /." : null;

// Notifications ------------------------------------------------------------

/** The web's rule: off by default and not chosen, or chosen off. */
export const templateDisabled = (t: NotificationTemplate, map: Record<string, boolean>) =>
	(!t.enabled_by_default && map[t.id] === undefined) || map[t.id] === true;

const GROUP_PERMISSION: Record<string, "createTemplates" | "createUser" | null> = {
	"Template Events": "createTemplates",
	"User Events": "createUser",
	"AI Cost Control Admin Events": "createUser",
	"Workspace Events": null,
	"Chat Events": null,
	"Custom Events": null,
	"AI Cost Control Events": null,
};

export const canSeeNotificationGroup = (
	group: string,
	perms: { createTemplates?: boolean; createUser?: boolean },
): boolean => {
	if (!(group in GROUP_PERMISSION)) return false;
	const need = GROUP_PERMISSION[group];
	return need === null || !!perms[need];
};

/** Templates grouped by `group`, sorted by name; custom templates win. */
export const notificationGroups = (
	system: readonly NotificationTemplate[],
	custom: readonly NotificationTemplate[],
	perms: { createTemplates?: boolean; createUser?: boolean },
): { group: string; templates: NotificationTemplate[] }[] => {
	const byId = new Map<string, NotificationTemplate>();
	for (const t of [...system, ...custom]) byId.set(t.id, t);
	const groups = new Map<string, NotificationTemplate[]>();
	for (const t of byId.values()) {
		if (!canSeeNotificationGroup(t.group, perms)) continue;
		groups.set(t.group, [...(groups.get(t.group) ?? []), t]);
	}
	return [...groups.entries()]
		.sort(([a], [b]) => a.localeCompare(b, "en-US"))
		.map(([group, templates]) => ({
			group,
			templates: templates.sort((a, b) => a.name.localeCompare(b.name, "en-US")),
		}));
};

export const METHOD_LABELS: Record<string, string> = { smtp: "Email (SMTP)", webhook: "Webhook", inbox: "Inbox" };

export const methodLabel = (method: string) => METHOD_LABELS[method] ?? method;
