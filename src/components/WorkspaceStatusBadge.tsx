import { ActivityIndicator, StyleSheet, Text, View } from "react-native";

import { colors } from "@/theme";
import type { Tone } from "@/workspace/model";

export const toneColor = (tone: Tone) =>
	tone === "success"
		? colors.success
		: tone === "danger"
			? colors.danger
			: tone === "warning"
				? colors.warning
				: tone === "busy"
					? colors.tint
					: colors.secondaryLabel;

/** A status label with a spinner while busy, a colored dot otherwise. */
export function ToneBadge({ label, tone }: { label: string; tone: Tone }) {
	const color = toneColor(tone);
	return (
		<View style={styles.row} accessibilityLabel={`Status: ${label}`}>
			{tone === "busy" ? (
				<ActivityIndicator size="small" />
			) : (
				<View style={[styles.dot, { backgroundColor: color }]} />
			)}
			<Text style={[styles.text, { color }]}>{label}</Text>
		</View>
	);
}

const styles = StyleSheet.create({
	row: { flexDirection: "row", alignItems: "center", gap: 6 },
	dot: { width: 8, height: 8, borderRadius: 4 },
	text: { fontSize: 13, fontWeight: "600" },
});
