import { useQuery } from "@tanstack/react-query";
import { useEffect } from "react";

import { getAppearance } from "@/api/userSettings";
import { setAppearancePreference } from "@/appearance";
import { useClient } from "@/auth/session";
import { appearanceKey } from "@/components/settings/AppearancePage";
import { appPreferenceFor } from "@/settings/userSettingsLogic";

/**
 * Applies the account's theme (saved on the server, shared with the web UI)
 * after sign-in and after each change. Without a reading, the choice saved
 * on this device stays.
 */
export function AppearanceSync() {
	const client = useClient();
	const { data } = useQuery({ queryKey: appearanceKey, queryFn: ({ signal }) => getAppearance(client, signal) });
	useEffect(() => {
		// A user who never chose a theme has empty values. The web shows dark
		// then, but the app keeps this device's choice (System by default).
		if (data && (data.theme_mode || data.theme_preference)) setAppearancePreference(appPreferenceFor(data));
	}, [data]);
	return null;
}
