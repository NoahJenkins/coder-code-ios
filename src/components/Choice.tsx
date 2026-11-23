import { Pressable, StyleSheet, Text, View } from "react-native";

import { colors, space } from "@/theme";

/** One row of a choice list: a radio button, or a check box with `multiple`. */
export function Choice({
	label,
	detail,
	selected,
	disabled,
	multiple,
	onPress,
}: {
	label: string;
	detail?: string;
	selected: boolean;
	disabled?: boolean;
	multiple?: boolean;
	onPress: () => void;
}) {
	return (
		<Pressable
			onPress={onPress}
			disabled={disabled}
			style={({ pressed }) => [
				styles.choice,
				selected && styles.choiceSelected,
				pressed && styles.pressed,
				disabled && styles.disabled,
			]}
			accessibilityRole={multiple ? "checkbox" : "radio"}
			accessibilityState={multiple ? { checked: selected, disabled } : { selected, disabled }}
		>
			<View style={styles.choiceText}>
				<Text style={styles.choiceLabel}>{label}</Text>
				{detail ? <Text style={styles.choiceDetail}>{detail}</Text> : null}
			</View>
			{selected ? <Text style={styles.check}>✓</Text> : null}
		</Pressable>
	);
}

export const formStyles = StyleSheet.create({
	section: {
		marginTop: space.lg,
		fontSize: 13,
		fontWeight: "600",
		color: colors.secondaryLabel,
		textTransform: "uppercase",
	},
	input: {
		fontSize: 16,
		padding: space.md,
		borderRadius: 10,
		backgroundColor: colors.card,
		color: colors.label,
	},
	hint: { fontSize: 13, color: colors.secondaryLabel },
	error: { fontSize: 13, color: colors.danger },
});

const styles = StyleSheet.create({
	choice: {
		flexDirection: "row",
		alignItems: "center",
		minHeight: 48,
		paddingHorizontal: space.md,
		paddingVertical: space.sm,
		borderRadius: 10,
		backgroundColor: colors.card,
	},
	choiceSelected: { backgroundColor: colors.fill },
	choiceText: { flex: 1, gap: 2 },
	choiceLabel: { fontSize: 17, color: colors.label },
	choiceDetail: { fontSize: 13, color: colors.secondaryLabel },
	check: { fontSize: 17, color: colors.tint, fontWeight: "600" },
	pressed: { opacity: 0.7 },
	disabled: { opacity: 0.4 },
});
