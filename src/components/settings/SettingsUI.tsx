import { router } from "expo-router";
import { SymbolView } from "expo-symbols";
import type { ReactNode } from "react";
import {
	ActivityIndicator,
	Modal,
	Pressable,
	ScrollView,
	StyleSheet,
	Switch,
	Text,
	TextInput,
	type TextInputProps,
	View,
} from "react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";

import { ColumnSafeArea } from "@/layout/ColumnSafeArea";
import { useLayoutClass } from "@/layout/useLayoutClass";
import { colors, space } from "@/theme";

/**
 * Shared parts for settings pages, so every page looks the same: a header
 * with a way back to the settings list, then grouped cards.
 */
export function SettingsPageFrame({
	title,
	subtitle,
	children,
	scroll = true,
}: {
	title: string;
	subtitle?: string;
	children: ReactNode;
	/** False when the page has its own list (FlatList). */
	scroll?: boolean;
}) {
	const layout = useLayoutClass();
	return (
		<ColumnSafeArea edges={["top", "left", "right", "bottom"]} style={styles.root}>
			<View style={[styles.header, layout === "regular" && styles.headerRegular]}>
				<Pressable
					onPress={() => (router.canGoBack() ? router.back() : router.navigate("/settings"))}
					style={({ pressed }) => [styles.back, pressed && styles.pressed]}
					accessibilityRole="button"
					accessibilityLabel="Settings"
					accessibilityHint="Goes back to the settings list"
					hitSlop={8}
				>
					<SymbolView name="chevron.left" size={20} weight="semibold" tintColor={colors.tint} />
				</Pressable>
				<View style={styles.headerText}>
					<Text style={styles.title} accessibilityRole="header" numberOfLines={1}>
						{title}
					</Text>
					{subtitle ? <Text style={styles.subtitle}>{subtitle}</Text> : null}
				</View>
			</View>
			{scroll ? (
				<ScrollView
					contentContainerStyle={[styles.content, layout === "regular" && styles.contentRegular]}
					keyboardShouldPersistTaps="handled"
					keyboardDismissMode="interactive"
				>
					{children}
				</ScrollView>
			) : (
				children
			)}
		</ColumnSafeArea>
	);
}

/** A titled card that groups related settings. */
export function SettingsSection({ title, footer, children }: { title?: string; footer?: string; children: ReactNode }) {
	return (
		<View style={styles.sectionWrap}>
			{title ? <Text style={styles.sectionTitle}>{title}</Text> : null}
			<View style={styles.section}>{children}</View>
			{footer ? <Text style={styles.footer}>{footer}</Text> : null}
		</View>
	);
}

/** One row with a label, an optional description, and a control on the right. */
export function SettingsRow({
	label,
	description,
	children,
	onPress,
	selected,
	last,
}: {
	label: string;
	description?: string;
	children?: ReactNode;
	onPress?: () => void;
	/** For a choice row: VoiceOver says whether it is on. */
	selected?: boolean;
	/** No separator under the last row of a section. */
	last?: boolean;
}) {
	const body = (
		<View style={[styles.row, !last && styles.rowSeparator]}>
			<View style={styles.rowText}>
				<Text style={styles.rowLabel}>{label}</Text>
				{description ? <Text style={styles.rowDescription}>{description}</Text> : null}
			</View>
			{children}
		</View>
	);
	return onPress ? (
		<Pressable
			onPress={onPress}
			accessibilityRole="button"
			accessibilityState={selected === undefined ? undefined : { selected }}
			style={({ pressed }) => pressed && styles.pressed}
		>
			{body}
		</Pressable>
	) : (
		body
	);
}

/** A row with a switch. The label is the switch's accessibility label. */
export function SettingsSwitchRow({
	label,
	description,
	value,
	onChange,
	disabled,
	last,
}: {
	label: string;
	description?: string;
	value: boolean;
	onChange: (next: boolean) => void;
	disabled?: boolean;
	last?: boolean;
}) {
	return (
		<SettingsRow label={label} description={description} last={last}>
			<Switch
				value={value}
				onValueChange={onChange}
				disabled={disabled}
				accessibilityLabel={label}
				accessibilityHint={description}
			/>
		</SettingsRow>
	);
}

/** A message for a page or section: loading failed, empty, or not available. */
export function SettingsNote({ children, tone = "secondary" }: { children: ReactNode; tone?: "secondary" | "danger" }) {
	return <Text style={[styles.note, tone === "danger" && styles.noteDanger]}>{children}</Text>;
}

export const settingsStyles = StyleSheet.create({
	input: {
		minHeight: 44,
		paddingHorizontal: space.md,
		paddingVertical: space.sm,
		borderRadius: 10,
		backgroundColor: colors.secondaryBackground,
		color: colors.label,
		fontSize: 16,
	},
	button: { minHeight: 44, justifyContent: "center", alignItems: "center", paddingHorizontal: space.md },
	buttonText: { fontSize: 16, color: colors.tint },
	destructiveText: { fontSize: 16, color: colors.danger },
	pressed: { opacity: 0.6 },
});

const styles = StyleSheet.create({
	root: { flex: 1, backgroundColor: colors.groupedBackground },
	header: {
		flexDirection: "row",
		alignItems: "center",
		gap: space.sm,
		paddingHorizontal: space.lg,
		paddingVertical: space.sm,
		borderBottomWidth: StyleSheet.hairlineWidth,
		borderBottomColor: colors.separator,
		backgroundColor: colors.background,
	},
	headerRegular: { paddingHorizontal: space.xl },
	back: { minWidth: 44, minHeight: 44, justifyContent: "center" },
	headerText: { flex: 1, gap: 2 },
	title: { fontSize: 20, fontWeight: "700", color: colors.label },
	subtitle: { fontSize: 13, color: colors.secondaryLabel },
	content: { padding: space.lg, gap: space.lg },
	contentRegular: { width: "100%", maxWidth: 760, alignSelf: "center" },
	sectionWrap: { gap: space.xs },
	sectionTitle: {
		fontSize: 13,
		fontWeight: "600",
		color: colors.secondaryLabel,
		textTransform: "uppercase",
		paddingHorizontal: space.md,
	},
	section: { borderRadius: 12, backgroundColor: colors.card, overflow: "hidden" },
	footer: { fontSize: 13, color: colors.secondaryLabel, paddingHorizontal: space.md },
	row: {
		flexDirection: "row",
		alignItems: "center",
		gap: space.md,
		minHeight: 44,
		paddingHorizontal: space.md,
		paddingVertical: space.sm,
	},
	rowSeparator: { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.separator },
	rowText: { flex: 1, gap: 2 },
	rowLabel: { fontSize: 16, color: colors.label },
	rowDescription: { fontSize: 13, color: colors.secondaryLabel },
	note: { fontSize: 15, color: colors.secondaryLabel, padding: space.md },
	noteDanger: { color: colors.danger },
	pressed: { opacity: 0.6 },
});

/**
 * A page sheet for a form (create or edit), with Cancel and a save button
 * in its header. It has its own safe area, as the inspector sheet does.
 */
export function SettingsFormSheet({
	visible,
	title,
	onCancel,
	onSave,
	saveLabel = "Save",
	saving,
	canSave,
	error,
	children,
}: {
	visible: boolean;
	title: string;
	onCancel: () => void;
	/** No save button when absent (a sheet that only shows a result). */
	onSave?: () => void;
	saveLabel?: string;
	saving?: boolean;
	canSave?: boolean;
	error?: string | null;
	children: ReactNode;
}) {
	return (
		<Modal visible={visible} animationType="slide" presentationStyle="pageSheet" onRequestClose={onCancel}>
			<SafeAreaProvider>
				<ColumnSafeArea edges={["left", "right", "bottom"]} style={styles.root}>
					<View style={sheetStyles.header}>
						<Pressable onPress={onCancel} hitSlop={8} accessibilityRole="button" style={sheetStyles.side}>
							<Text style={settingsStyles.buttonText}>{onSave ? "Cancel" : "Done"}</Text>
						</Pressable>
						<Text style={sheetStyles.title} accessibilityRole="header" numberOfLines={1}>
							{title}
						</Text>
						<View style={[sheetStyles.side, sheetStyles.right]}>
							{onSave ? (
								saving ? (
									<ActivityIndicator />
								) : (
									<Pressable
										onPress={onSave}
										disabled={!canSave}
										hitSlop={8}
										accessibilityRole="button"
										accessibilityState={{ disabled: !canSave }}
									>
										<Text style={[settingsStyles.buttonText, sheetStyles.save, !canSave && sheetStyles.disabled]}>
											{saveLabel}
										</Text>
									</Pressable>
								)
							) : null}
						</View>
					</View>
					<ScrollView
						contentContainerStyle={styles.content}
						keyboardShouldPersistTaps="handled"
						keyboardDismissMode="interactive"
						automaticallyAdjustKeyboardInsets
					>
						{error ? <SettingsNote tone="danger">{error}</SettingsNote> : null}
						{children}
					</ScrollView>
				</ColumnSafeArea>
			</SafeAreaProvider>
		</Modal>
	);
}

/** A labelled text input for a form sheet. */
export function SettingsField({
	label,
	help,
	error,
	...input
}: TextInputProps & { label: string; help?: string; error?: string | null }) {
	return (
		<View style={sheetStyles.field}>
			<Text style={sheetStyles.fieldLabel}>{label}</Text>
			<TextInput
				placeholderTextColor={colors.tertiaryLabel}
				accessibilityLabel={label}
				accessibilityHint={help}
				{...input}
				style={[settingsStyles.input, input.multiline && sheetStyles.multiline, input.editable === false && sheetStyles.readOnly, input.style]}
			/>
			{error ? <Text style={sheetStyles.fieldError}>{error}</Text> : help ? <Text style={sheetStyles.fieldHelp}>{help}</Text> : null}
		</View>
	);
}

/** "3 days ago", "in 2 hours". */
export const relative = (iso: string | undefined, now = Date.now()): string => {
	if (!iso) return "never";
	const ms = new Date(iso).getTime() - now;
	if (!Number.isFinite(ms)) return "never";
	const abs = Math.abs(ms);
	const units: [number, string][] = [
		[86_400_000 * 365, "year"],
		[86_400_000 * 30, "month"],
		[86_400_000, "day"],
		[3_600_000, "hour"],
		[60_000, "minute"],
	];
	for (const [size, unit] of units) {
		if (abs >= size) {
			const n = Math.floor(abs / size);
			const text = `${n} ${unit}${n === 1 ? "" : "s"}`;
			return ms < 0 ? `${text} ago` : `in ${text}`;
		}
	}
	return ms < 0 ? "just now" : "in less than a minute";
};

/** The error text of a failed request. */
export const errorText = (err: unknown, fallback: string): string =>
	err instanceof Error && err.message ? err.message : fallback;

const sheetStyles = StyleSheet.create({
	header: {
		flexDirection: "row",
		alignItems: "center",
		minHeight: 56,
		paddingHorizontal: space.lg,
		borderBottomWidth: StyleSheet.hairlineWidth,
		borderBottomColor: colors.separator,
		backgroundColor: colors.background,
	},
	side: { minWidth: 72, minHeight: 44, justifyContent: "center" },
	right: { alignItems: "flex-end" },
	title: { flex: 1, textAlign: "center", fontSize: 17, fontWeight: "600", color: colors.label },
	save: { fontWeight: "600" },
	disabled: { opacity: 0.4 },
	field: { gap: space.xs },
	fieldLabel: { fontSize: 13, fontWeight: "600", color: colors.secondaryLabel },
	fieldHelp: { fontSize: 13, color: colors.secondaryLabel },
	fieldError: { fontSize: 13, color: colors.danger },
	multiline: { minHeight: 96, textAlignVertical: "top" },
	readOnly: { color: colors.secondaryLabel },
});
