import * as SecureStore from "expo-secure-store";
import { useCallback, useEffect, useState } from "react";
import { Appearance } from "react-native";

/** "system" follows the phone. "light" and "dark" override it for this app. */
export type AppearancePreference = "system" | "light" | "dark";

const KEY = "coder.appearance.v1";

export const APPEARANCE_LABELS: Record<AppearancePreference, string> = {
	system: "System",
	light: "Light",
	dark: "Dark",
};

const isPreference = (v: string | null): v is AppearancePreference =>
	v === "system" || v === "light" || v === "dark";

/**
 * Sets the app's interface style. iOS system colors, the split view, and
 * sheets all follow it, so no component needs its own theme logic.
 */
const apply = (pref: AppearancePreference) =>
	Appearance.setColorScheme(pref === "system" ? "unspecified" : pref);

/** Loads the saved preference and applies it. Call once at startup. */
export const restoreAppearance = async (): Promise<AppearancePreference> => {
	try {
		const saved = await SecureStore.getItemAsync(KEY);
		const pref = isPreference(saved) ? saved : "system";
		apply(pref);
		return pref;
	} catch {
		return "system";
	}
};

/** Applies and saves a choice on this device, for example the account's theme. */
export const setAppearancePreference = (pref: AppearancePreference) => {
	apply(pref);
	void SecureStore.setItemAsync(KEY, pref).catch(() => undefined);
};

export const useAppearancePreference = () => {
	const [pref, setPref] = useState<AppearancePreference>("system");

	useEffect(() => {
		let live = true;
		void restoreAppearance().then((p) => {
			if (live) setPref(p);
		});
		return () => {
			live = false;
		};
	}, []);

	const choose = useCallback((next: AppearancePreference) => {
		setPref(next);
		apply(next);
		void SecureStore.setItemAsync(KEY, next).catch(() => undefined);
	}, []);

	return { pref, choose };
};
