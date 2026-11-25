import { useQuery } from "@tanstack/react-query";
import { SymbolView } from "expo-symbols";
import { useState } from "react";
import { ActionSheetIOS, Text } from "react-native";

import { getMyOrganizations } from "@/api/agentSettings";
import type { Organization } from "@/api/typesGenerated";
import { useClient } from "@/auth/session";
import { colors } from "@/theme";

import { SettingsRow, SettingsSection } from "./SettingsUI";

/**
 * The user's organizations and the selected one. Pages that are per
 * organization (models, skills, MCP servers) show a picker only when the
 * user has more than one, as the web does.
 */
export const useOrganizations = () => {
	const client = useClient();
	const orgs = useQuery({
		queryKey: ["settings", "organizations"],
		queryFn: ({ signal }) => getMyOrganizations(client, signal),
		staleTime: 5 * 60_000,
	});
	const [chosen, setChosen] = useState<string | null>(null);
	const list = orgs.data ?? [];
	const selected: Organization | undefined =
		list.find((o) => o.id === chosen) ?? list.find((o) => o.is_default) ?? list[0];
	return { orgs, list, selected, setSelected: setChosen };
};

export function OrgPicker({
	list,
	selected,
	onChange,
}: {
	list: Organization[];
	selected: Organization | undefined;
	onChange: (id: string) => void;
}) {
	if (list.length < 2 || !selected) return null;
	const pick = () =>
		ActionSheetIOS.showActionSheetWithOptions(
			{
				title: "Organization",
				options: [...list.map((o) => o.display_name || o.name), "Cancel"],
				cancelButtonIndex: list.length,
			},
			(i) => {
				if (i < list.length) onChange(list[i].id);
			},
		);
	return (
		<SettingsSection>
			<SettingsRow label="Organization" onPress={pick} last>
				<Text style={{ color: colors.secondaryLabel, fontSize: 15 }}>{selected.display_name || selected.name}</Text>
				<SymbolView name="chevron.up.chevron.down" size={14} tintColor={colors.tertiaryLabel} />
			</SettingsRow>
		</SettingsSection>
	);
}
