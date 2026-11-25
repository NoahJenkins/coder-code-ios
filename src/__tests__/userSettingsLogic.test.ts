import type { NotificationTemplate, UserAppearanceSettings } from "@/api/typesGenerated";
import {
	allowsCustomLifetime,
	appearanceRequest,
	appPreferenceFor,
	colorVisionFor,
	decodeTheme,
	defaultLifetime,
	filePathError,
	isZeroTime,
	lifetimeNs,
	lifetimeOptions,
	notificationGroups,
	secretCanEnable,
	secretDelivery,
	templateDisabled,
	usernameError,
} from "@/settings/userSettingsLogic";

const look = (over: Partial<UserAppearanceSettings>): UserAppearanceSettings => ({
	theme_preference: "",
	theme_mode: "",
	theme_light: "",
	theme_dark: "",
	terminal_font: "",
	...over,
});

describe("appearance", () => {
	it("decodes sync, single, and legacy auto values", () => {
		expect(decodeTheme(look({ theme_mode: "sync" }))).toEqual({
			mode: "sync",
			theme: "dark",
			light: "light",
			dark: "dark",
		});
		expect(decodeTheme(look({ theme_preference: "auto-tritan" }))).toMatchObject({
			mode: "sync",
			light: "light-tritan",
			dark: "dark-tritan",
		});
		expect(decodeTheme(look({ theme_mode: "single", theme_preference: "light-tritan" }))).toEqual({
			mode: "single",
			theme: "light-tritan",
			light: "light-tritan",
			dark: "dark-tritan",
		});
		expect(decodeTheme(look({ theme_preference: "nonsense" })).theme).toBe("dark");
	});

	it("maps to the app's three choices and the color vision variant", () => {
		expect(appPreferenceFor(look({ theme_mode: "sync" }))).toBe("system");
		expect(appPreferenceFor(look({ theme_mode: "single", theme_preference: "light" }))).toBe("light");
		expect(appPreferenceFor(look({ theme_preference: "dark-protan-deuter" }))).toBe("dark");
		expect(colorVisionFor(look({ theme_preference: "dark-protan-deuter" }))).toBe("protan-deuter");
	});

	it("builds the full request the web sends", () => {
		const current = look({
			theme_mode: "single",
			theme_preference: "dark-tritan",
			terminal_font: "fira-code",
		});
		expect(appearanceRequest(current, { pref: "system" }, "light")).toEqual({
			theme_mode: "sync",
			theme_light: "light-tritan",
			theme_dark: "dark-tritan",
			theme_preference: "light-tritan",
			terminal_font: "fira-code",
		});
		expect(appearanceRequest(current, { pref: "light" }, "dark").theme_preference).toBe("light-tritan");
		expect(appearanceRequest(current, { vision: "default" }, "dark")).toMatchObject({
			theme_mode: "single",
			theme_preference: "dark",
			theme_light: "light",
		});
	});
});

describe("account", () => {
	it("checks usernames as the web does", () => {
		expect(usernameError("noah-j")).toBeNull();
		expect(usernameError("")).not.toBeNull();
		expect(usernameError("a--b")).not.toBeNull();
		expect(usernameError("bad!")).not.toBeNull();
		expect(usernameError("x".repeat(33))).not.toBeNull();
	});
});

describe("tokens", () => {
	const DAY = 86_400_000_000_000;
	it("offers the presets that the maximum allows", () => {
		expect(lifetimeOptions(0).map((o) => o.days)).toEqual([7, 30, 60, 90]);
		expect(lifetimeOptions(45 * DAY).map((o) => o.days)).toEqual([7, 30]);
		expect(lifetimeOptions(DAY / 2)).toEqual([{ label: "12 hours", days: 0.5 }]);
		expect(allowsCustomLifetime(DAY / 2)).toBe(false);
		expect(defaultLifetime(lifetimeOptions(0))?.days).toBe(30);
	});
	it("caps the lifetime at the maximum", () => {
		expect(lifetimeNs(30, 0)).toBe(30 * DAY);
		expect(lifetimeNs(90, 45 * DAY)).toBe(45 * DAY);
	});
	it("reads the zero time as never", () => {
		expect(isZeroTime("0001-01-01T00:00:00Z")).toBe(true);
		expect(isZeroTime("2026-11-24T00:00:00Z")).toBe(false);
	});
});

describe("secrets", () => {
	it("names the delivery and decides if a secret can be on", () => {
		expect(secretDelivery({ env_name: "A", file_path: "~/a" }, true)).toBe("env var + file");
		expect(secretDelivery({ env_name: "", file_path: "~/a" }, false)).toBe("not injected");
		expect(secretCanEnable({ env_name: "", file_path: "" }, true)).toBe(false);
		expect(filePathError("relative")).not.toBeNull();
		expect(filePathError("~/ok")).toBeNull();
	});
});

describe("notifications", () => {
	const tpl = (id: string, group: string, name: string, enabled_by_default = true) =>
		({ id, group, name, enabled_by_default }) as NotificationTemplate;
	it("applies the disabled rule", () => {
		expect(templateDisabled(tpl("a", "g", "n", false), {})).toBe(true);
		expect(templateDisabled(tpl("a", "g", "n", false), { a: false })).toBe(false);
		expect(templateDisabled(tpl("a", "g", "n"), { a: true })).toBe(true);
	});
	it("groups, sorts, and hides groups without permission", () => {
		const groups = notificationGroups(
			[tpl("1", "Workspace Events", "b"), tpl("2", "Workspace Events", "a"), tpl("3", "User Events", "u")],
			[tpl("4", "Unknown", "x")],
			{ createUser: false },
		);
		expect(groups).toEqual([
			{
				group: "Workspace Events",
				templates: [expect.objectContaining({ name: "a" }), expect.objectContaining({ name: "b" })],
			},
		]);
	});
});
