import { SymbolView } from "expo-symbols";

import { APPEARANCE_LABELS, type AppearancePreference, useAppearancePreference } from "@/appearance";
import { colors } from "@/theme";

import { SettingsPageFrame, SettingsRow, SettingsSection } from "./SettingsUI";

const OPTIONS: AppearancePreference[] = ["system", "light", "dark"];

/** The web's Settings → Appearance page: the color theme. */
export function AppearancePage() {
	const appearance = useAppearancePreference();
	return (
		<SettingsPageFrame title="Appearance">
			<SettingsSection title="Theme">
				{OPTIONS.map((o, i) => (
					<SettingsRow
						key={o}
						label={APPEARANCE_LABELS[o]}
						onPress={() => appearance.choose(o)}
						last={i === OPTIONS.length - 1}
					>
						{appearance.pref === o ? (
							<SymbolView name="checkmark" size={16} weight="semibold" tintColor={colors.tint} />
						) : null}
					</SettingsRow>
				))}
			</SettingsSection>
		</SettingsPageFrame>
	);
}
