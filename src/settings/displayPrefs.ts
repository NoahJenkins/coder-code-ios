import { useQuery } from "@tanstack/react-query";

import { getPreferences } from "@/api/agentSettings";
import type { UserPreferenceSettings } from "@/api/typesGenerated";
import { useClient } from "@/auth/session";

export const preferencesKey = ["settings", "preferences"] as const;

/** The user's chat display preferences (server, shared with the web UI). */
export const useDisplayPreferences = (): Partial<UserPreferenceSettings> => {
	const client = useClient();
	const { data } = useQuery({
		queryKey: preferencesKey,
		queryFn: ({ signal }) => getPreferences(client, signal),
		staleTime: 60_000,
	});
	return data ?? {};
};

/** Reasoning starts open as the web decides: auto and preview open while it streams. */
export const reasoningStartsOpen = (mode: string | undefined, live: boolean): boolean => {
	if (mode === "always_expanded") return true;
	if (mode === "always_collapsed") return false;
	return live;
};

/** A tool card starts open for "always_expanded", closed for "always_collapsed", else as `auto` says. */
export const toolStartsOpen = (mode: string | undefined, auto: boolean): boolean => {
	if (mode === "always_expanded") return true;
	if (mode === "always_collapsed") return false;
	return auto;
};
