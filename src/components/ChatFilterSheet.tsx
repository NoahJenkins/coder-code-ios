import { SymbolView } from "expo-symbols";
import { Pressable, Text } from "react-native";

import {
	type ChatFilters,
	type ChatSource,
	DEFAULT_FILTERS,
	PR_CHOICES,
	type PrStatus,
	STATUS_CHOICES,
} from "@/chat/chatList";
import { colors } from "@/theme";

import {
	SettingsFormSheet,
	SettingsRow,
	SettingsSection,
	SettingsSwitchRow,
	settingsStyles,
} from "./settings/SettingsUI";

const Check = ({ on }: { on: boolean }) =>
	on ? <SymbolView name="checkmark" size={16} weight="semibold" tintColor={colors.tint} /> : null;

const toggle = <T,>(list: readonly T[], items: readonly T[]): T[] => {
	const on = items.every((i) => list.includes(i));
	return on ? list.filter((x) => !items.includes(x)) : [...list, ...items.filter((i) => !list.includes(i))];
};

const SOURCES: { label: string; value: ChatSource }[] = [
	{ label: "Created by me", value: "created_by_me" },
	{ label: "Shared with me", value: "shared_with_me" },
];

/** The web's chat filters: archived, unread, status, PR status, and source. */
export function ChatFilterSheet({
	visible,
	filters,
	onChange,
	onClose,
}: {
	visible: boolean;
	filters: ChatFilters;
	onChange: (next: ChatFilters) => void;
	onClose: () => void;
}) {
	const set = (patch: Partial<ChatFilters>) => onChange({ ...filters, ...patch });
	return (
		<SettingsFormSheet visible={visible} title="Filter chats" onCancel={onClose}>
			<SettingsSection>
				<SettingsSwitchRow
					label="Archived chats"
					description="Show archived chats instead of active ones."
					value={filters.archived}
					onChange={(archived) => set({ archived })}
				/>
				<SettingsSwitchRow
					label="Unread only"
					value={filters.unreadOnly}
					onChange={(unreadOnly) => set({ unreadOnly })}
					last
				/>
			</SettingsSection>
			<SettingsSection title="Status" footer="No choice shows every status.">
				{STATUS_CHOICES.map((c, i) => (
					<SettingsRow
						key={c.label}
						label={c.label}
						onPress={() => set({ statuses: toggle(filters.statuses, c.statuses) })}
						selected={c.statuses.every((s) => filters.statuses.includes(s))}
						last={i === STATUS_CHOICES.length - 1}
					>
						<Check on={c.statuses.every((s) => filters.statuses.includes(s))} />
					</SettingsRow>
				))}
			</SettingsSection>
			<SettingsSection title="Pull request">
				{PR_CHOICES.map((c, i) => (
					<SettingsRow
						key={c.value}
						label={c.label}
						onPress={() => set({ prStatuses: toggle<PrStatus>(filters.prStatuses, [c.value]) })}
						selected={filters.prStatuses.includes(c.value)}
						last={i === PR_CHOICES.length - 1}
					>
						<Check on={filters.prStatuses.includes(c.value)} />
					</SettingsRow>
				))}
			</SettingsSection>
			<SettingsSection title="Source" footer="No choice shows your own chats.">
				{SOURCES.map((c, i) => (
					<SettingsRow
						key={c.value}
						label={c.label}
						onPress={() => set({ sources: toggle<ChatSource>(filters.sources, [c.value]) })}
						selected={filters.sources.includes(c.value)}
						last={i === SOURCES.length - 1}
					>
						<Check on={filters.sources.includes(c.value)} />
					</SettingsRow>
				))}
			</SettingsSection>
			<Pressable onPress={() => onChange(DEFAULT_FILTERS)} style={settingsStyles.button} accessibilityRole="button">
				<Text style={settingsStyles.buttonText}>Reset filters</Text>
			</Pressable>
		</SettingsFormSheet>
	);
}
