import { ActivityIndicator, StyleSheet, Text, View } from "react-native";

import type { ChatStatus } from "@/api/typesGenerated";
import { colors } from "@/theme";

const LABELS: Record<ChatStatus, string> = {
	running: "Running",
	interrupting: "Stopping",
	waiting: "Idle",
	paused: "Paused",
	requires_action: "Needs input",
	error: "Error",
};

export const statusLabel = (status: ChatStatus | undefined): string =>
	status ? LABELS[status] : "";

/** A compact status: a spinner while busy, a colored dot otherwise. */
export function StatusBadge({ status }: { status: ChatStatus | undefined }) {
	if (!status || status === "waiting") return null;
	const busy = status === "running" || status === "interrupting";
	const color =
		status === "error"
			? colors.danger
			: status === "requires_action"
				? colors.warning
				: status === "paused"
					? colors.secondaryLabel
					: colors.tint;
	return (
		<View style={styles.row} accessibilityLabel={`Status: ${LABELS[status]}`}>
			{busy ? (
				<ActivityIndicator size="small" />
			) : (
				<View style={[styles.dot, { backgroundColor: color }]} />
			)}
			<Text style={[styles.text, { color }]}>{LABELS[status]}</Text>
		</View>
	);
}

const styles = StyleSheet.create({
	row: { flexDirection: "row", alignItems: "center", gap: 6 },
	dot: { width: 8, height: 8, borderRadius: 4 },
	text: { fontSize: 13, fontWeight: "600" },
});
