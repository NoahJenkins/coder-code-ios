import { useLocalSearchParams } from "expo-router";

import { useIsAdmin } from "@/components/settings/SettingsScreen";
import { SettingsNote, SettingsPageFrame } from "@/components/settings/SettingsUI";
import { settingsPage } from "@/settings/pages";

export default function SettingsPageRoute() {
	const { page } = useLocalSearchParams<{ page: string }>();
	const admin = useIsAdmin();
	const info = settingsPage(page);
	if (!info || (info.adminOnly && !admin)) {
		return (
			<SettingsPageFrame title="Settings">
				<SettingsNote>This settings page does not exist.</SettingsNote>
			</SettingsPageFrame>
		);
	}
	const Page = info.component;
	return <Page key={info.key} />;
}
