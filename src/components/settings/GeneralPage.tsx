import { useAgentAvatars } from "@/agentAvatars";
import { useSession } from "@/auth/session";

import { SettingsPageFrame, SettingsSection, SettingsSwitchRow } from "./SettingsUI";

/**
 * The web's Agents → Settings → General page. Agent avatars are saved per
 * user on this device, as the web saves them per browser.
 */
export function GeneralPage() {
	const { state } = useSession();
	const avatars = useAgentAvatars(state.status === "signedIn" ? state.user?.id : undefined);
	return (
		<SettingsPageFrame title="General">
			<SettingsSection title="Display" footer="Saved on this device.">
				<SettingsSwitchRow
					label="Agent avatars"
					description="Show a small astronaut for each agent in the chat list instead of a status icon. It moves while the agent works and changes pose when the agent needs you."
					value={avatars.on}
					onChange={avatars.setOn}
					last
				/>
			</SettingsSection>
		</SettingsPageFrame>
	);
}
