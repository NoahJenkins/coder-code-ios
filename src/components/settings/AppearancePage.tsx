import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { SymbolView } from "expo-symbols";
import { useColorScheme } from "react-native";

import type { UserAppearanceSettings } from "@/api/typesGenerated";
import { getAppearance, updateAppearance } from "@/api/userSettings";
import { APPEARANCE_LABELS, type AppearancePreference, useAppearancePreference } from "@/appearance";
import { useClient } from "@/auth/session";
import {
	appearanceRequest,
	appPreferenceFor,
	COLOR_VISION_LABELS,
	type ColorVision,
	colorVisionFor,
	TERMINAL_FONTS,
} from "@/settings/userSettingsLogic";
import { colors } from "@/theme";

import { errorText, SettingsNote, SettingsPageFrame, SettingsRow, SettingsSection } from "./SettingsUI";

export const appearanceKey = ["settings", "appearance"] as const;

const PREFS: AppearancePreference[] = ["system", "light", "dark"];
const VISIONS: ColorVision[] = ["default", "protan-deuter", "tritan"];

const Check = ({ on }: { on: boolean }) =>
	on ? <SymbolView name="checkmark" size={16} weight="semibold" tintColor={colors.tint} /> : null;

/**
 * The web's Settings → Appearance page. The theme is saved on the server, so
 * the web and the app share it: "System" is the web's "Sync with system".
 * The color vision themes and the terminal font change the web UI only;
 * the app uses the iOS system colors.
 */
export function AppearancePage() {
	const client = useClient();
	const queryClient = useQueryClient();
	const local = useAppearancePreference();
	const osScheme = useColorScheme() === "light" ? "light" : "dark";
	const server = useQuery({ queryKey: appearanceKey, queryFn: ({ signal }) => getAppearance(client, signal) });

	// The last reading that the server confirmed. Saves run one at a time, and
	// each builds its full request from this reading, not from a render's
	// optimistic data, so a queued save cannot send an old field back.
	// The cache holds only readings that the server confirmed. Saves run one
	// at a time (scope), and each builds its full request from the cache at
	// run time, so a queued save cannot send an old field back.
	const save = useMutation({
		mutationFn: (change: Parameters<typeof appearanceRequest>[1]) => {
			const base = queryClient.getQueryData<UserAppearanceSettings>(appearanceKey) ?? server.data!;
			return updateAppearance(client, appearanceRequest(base, change, osScheme));
		},
		onSuccess: (data) => queryClient.setQueryData(appearanceKey, data),
		scope: { id: "appearance" },
	});
	// Show the change that is saving now on top of the confirmed reading.
	const shown =
		server.data && save.isPending && save.variables
			? { ...server.data, ...appearanceRequest(server.data, save.variables, osScheme) }
			: server.data;

	const pref = shown ? appPreferenceFor(shown) : local.pref;
	const choose = (next: AppearancePreference) => {
		local.choose(next);
		if (server.data) save.mutate({ pref: next });
	};

	return (
		<SettingsPageFrame title="Appearance" subtitle="Saved to your account and shared with the web UI.">
			{server.error ? (
				<SettingsNote tone="danger">
					{errorText(server.error, "The saved theme did not load.")} Changes apply to this device only.
				</SettingsNote>
			) : null}
			{save.error ? <SettingsNote tone="danger">{errorText(save.error, "The theme did not save.")}</SettingsNote> : null}
			<SettingsSection title="Theme" footer='"System" follows the light or dark mode of this device.'>
				{PREFS.map((o, i) => (
					<SettingsRow key={o} label={APPEARANCE_LABELS[o]} onPress={() => choose(o)} last={i === PREFS.length - 1}>
						<Check on={pref === o} />
					</SettingsRow>
				))}
			</SettingsSection>
			{server.data ? (
				<>
					<SettingsSection title="Color vision" footer="Changes the web UI's colors. The app uses the iOS system colors.">
						{VISIONS.map((v, i) => (
							<SettingsRow
								key={v}
								label={COLOR_VISION_LABELS[v]}
								onPress={() => save.mutate({ vision: v })}
								last={i === VISIONS.length - 1}
							>
								<Check on={!!shown && colorVisionFor(shown) === v} />
							</SettingsRow>
						))}
					</SettingsSection>
					<SettingsSection title="Terminal font" footer="Used by the web terminal.">
						{TERMINAL_FONTS.map((f, i) => (
							<SettingsRow
								key={f.value}
								label={f.label}
								onPress={() => save.mutate({ font: f.value })}
								last={i === TERMINAL_FONTS.length - 1}
							>
								<Check on={(shown?.terminal_font || "geist-mono") === f.value} />
							</SettingsRow>
						))}
					</SettingsSection>
				</>
			) : null}
		</SettingsPageFrame>
	);
}
