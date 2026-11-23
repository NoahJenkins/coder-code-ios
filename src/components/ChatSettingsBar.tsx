import { type ComponentRef, useRef } from "react";
import {
	ActionSheetIOS,
	ActivityIndicator,
	findNodeHandle,
	Pressable,
	ScrollView,
	StyleSheet,
	Text,
	View,
} from "react-native";

import type { ChatSettings } from "@/chat/useChatSettings";
import { effortLabel, harnessValueLabel } from "@/chat/settings";
import type { LayoutClass } from "@/layout/useLayoutClass";
import { colors, space } from "@/theme";

interface Choice {
	id: string;
	name: string;
}

/**
 * A setting as a pill ("Model · GPT X"). A tap opens the system action
 * sheet with the choices; it is anchored to the pill, so it also works as a
 * popover on the inner display.
 */
function OptionPill({
	label,
	value,
	choices,
	selected,
	busy,
	onSelect,
}: {
	label: string;
	value: string;
	choices: readonly Choice[];
	selected: string | undefined;
	busy?: boolean;
	onSelect: (id: string) => void;
}) {
	const ref = useRef<ComponentRef<typeof Pressable>>(null);
	const open = () => {
		const names = choices.map((c) => (c.id === selected ? `${c.name} ✓` : c.name));
		const anchor = ref.current ? (findNodeHandle(ref.current) ?? undefined) : undefined;
		ActionSheetIOS.showActionSheetWithOptions(
			{ title: label, options: [...names, "Cancel"], cancelButtonIndex: names.length, anchor },
			(index) => {
				const choice = choices[index];
				if (choice && choice.id !== selected) onSelect(choice.id);
			},
		);
	};
	return (
		<Pressable
			ref={ref}
			onPress={open}
			disabled={busy || choices.length === 0}
			style={({ pressed }) => [styles.pill, pressed && styles.pressed]}
			accessibilityRole="button"
			accessibilityLabel={`${label}: ${value}`}
			accessibilityHint="Opens the choices"
		>
			<Text style={styles.pillLabel}>{label}</Text>
			<Text style={styles.pillValue} numberOfLines={1}>
				{value}
			</Text>
			{busy ? <ActivityIndicator size="small" /> : null}
		</Pressable>
	);
}

/** A switch-like pill, for plan mode. */
function TogglePill({
	label,
	on,
	busy,
	onChange,
}: {
	label: string;
	on: boolean;
	busy?: boolean;
	onChange: (on: boolean) => void;
}) {
	return (
		<Pressable
			onPress={() => onChange(!on)}
			disabled={busy}
			style={({ pressed }) => [styles.pill, on && styles.pillOn, pressed && styles.pressed]}
			accessibilityRole="switch"
			accessibilityState={{ checked: on, busy }}
			accessibilityLabel={label}
		>
			<Text style={[styles.pillValue, on && styles.pillValueOn]}>{label}</Text>
			{busy ? <ActivityIndicator size="small" color={on ? "white" : undefined} /> : null}
		</Pressable>
	);
}

/**
 * The chat's settings above the message box. For the built-in agent: the
 * model and reasoning effort (they apply from the next message) and plan
 * mode (it applies at once). For a harness: its config options, such as its
 * model or mode (they apply at once, also during a turn).
 */
export function ChatSettingsBar({ settings, layout }: { settings: ChatSettings; layout: LayoutClass }) {
	if (settings.kind === "none") return null;
	const wrap = (children: React.ReactNode) => (
		<View style={[styles.root, layout === "regular" && styles.rootRegular]}>
			<ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.row}>
				{children}
			</ScrollView>
			{settings.error ? <Text style={styles.error}>{settings.error}</Text> : null}
		</View>
	);

	if (settings.kind === "harness") {
		if (settings.loading) return wrap(<ActivityIndicator size="small" />);
		if (settings.options.length === 0) return settings.error ? wrap(null) : null;
		return wrap(
			settings.options.map((option) => {
				const value = settings.value(option);
				return (
					<OptionPill
						key={option.id}
						label={option.name}
						value={harnessValueLabel(option, value)}
						choices={option.values.map((v) => ({ id: v.id, name: v.name || v.id }))}
						selected={value}
						busy={settings.pending === option.id}
						onSelect={(id) => void settings.set(option.id, id)}
					/>
				);
			}),
		);
	}

	if (settings.loading) return wrap(<ActivityIndicator size="small" />);
	return wrap(
		<>
			{settings.model ? (
				<OptionPill
					label="Model"
					value={settings.model.label}
					choices={settings.models.map((m) => ({ id: m.id, name: m.label }))}
					selected={settings.model.id}
					onSelect={settings.setModel}
				/>
			) : null}
			{settings.model && settings.model.efforts.length > 0 && settings.effort ? (
				<OptionPill
					label="Effort"
					value={effortLabel(settings.effort)}
					choices={settings.model.efforts.map((e) => ({ id: e, name: effortLabel(e) }))}
					selected={settings.effort}
					onSelect={settings.setEffort}
				/>
			) : null}
			<TogglePill
				label="Plan mode"
				on={settings.planMode}
				busy={settings.planModePending}
				onChange={(on) => void settings.setPlanMode(on)}
			/>
		</>,
	);
}

const styles = StyleSheet.create({
	root: {
		paddingTop: space.sm,
		paddingHorizontal: space.md,
		gap: space.xs,
		borderTopWidth: StyleSheet.hairlineWidth,
		borderTopColor: colors.separator,
		backgroundColor: colors.background,
	},
	rootRegular: { paddingHorizontal: space.xl },
	row: { flexDirection: "row", alignItems: "center", gap: space.sm },
	pill: {
		flexDirection: "row",
		alignItems: "center",
		gap: space.xs,
		minHeight: 32,
		paddingHorizontal: space.md,
		borderRadius: 16,
		backgroundColor: colors.secondaryBackground,
	},
	pillOn: { backgroundColor: colors.tint },
	pressed: { opacity: 0.6 },
	pillLabel: { fontSize: 13, color: colors.secondaryLabel },
	pillValue: { fontSize: 14, fontWeight: "600", color: colors.label, maxWidth: 220 },
	pillValueOn: { color: "white" },
	error: { fontSize: 13, color: colors.danger },
});
