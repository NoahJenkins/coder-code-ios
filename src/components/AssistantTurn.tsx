import * as Haptics from "expo-haptics";
import { SymbolView } from "expo-symbols";
import { useEffect, useState } from "react";
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from "react-native";

import type { Row } from "@/chat/rows";
import { foldTurn, stepsLabel } from "@/chat/steps";
import { useDisplayPreferences } from "@/settings/displayPrefs";
import { colors, space } from "@/theme";

import { BlockView } from "./Blocks";

type AssistantRow = Extract<Row, { kind: "assistant" }>;

/** The time now, once a second while `on`. */
const useClock = (on: boolean) => {
	const [now, setNow] = useState(() => Date.now());
	useEffect(() => {
		if (!on) return;
		const timer = setInterval(() => setNow(Date.now()), 1000);
		return () => clearInterval(timer);
	}, [on]);
	return now;
};

function StepsFold({
	row,
	blocks,
	stepCount,
}: {
	row: AssistantRow;
	blocks: { block: AssistantRow["blocks"][number]; index: number }[];
	stepCount: number;
}) {
	const [open, setOpen] = useState(false);
	const now = useClock(row.live);
	const label = stepsLabel({ live: row.live, stepCount, startedAt: row.startedAt, endedAt: row.endedAt, now });
	return (
		<View style={styles.fold}>
			<Pressable
				onPress={() => {
					void Haptics.selectionAsync();
					setOpen(!open);
				}}
				style={({ pressed }) => [styles.header, pressed && styles.pressed]}
				accessibilityRole="button"
				accessibilityState={{ expanded: open }}
				accessibilityHint={open ? "Hides the steps" : "Shows the steps"}
			>
				{row.live ? (
					<ActivityIndicator size="small" />
				) : (
					<SymbolView name="checkmark.circle" size={16} tintColor={colors.secondaryLabel} />
				)}
				<Text style={styles.label}>{label}</Text>
				<SymbolView name={open ? "chevron.up" : "chevron.down"} size={12} tintColor={colors.tertiaryLabel} />
			</Pressable>
			{open ? (
				<View style={styles.steps}>
					{blocks.map(({ block, index }) => (
						<BlockView key={block.kind === "tool" ? block.id : `${block.kind}-${index}`} block={block} live={row.live} />
					))}
				</View>
			) : null}
		</View>
	);
}

/**
 * One assistant turn. With "Collapse assistant steps" on (a setting shared
 * with the web UI), the turn's work folds into one row.
 */
export function AssistantTurn({ row }: { row: AssistantRow }) {
	const prefs = useDisplayPreferences();
	if (!prefs.collapse_assistant_steps) {
		return row.blocks.map((block, i) => (
			<BlockView key={block.kind === "tool" ? block.id : `${block.kind}-${i}`} block={block} live={row.live} />
		));
	}
	return foldTurn(row.blocks, row.live).map((piece) =>
		piece.kind === "steps" ? (
			<StepsFold key={`steps-${piece.blocks[0].index}`} row={row} blocks={piece.blocks} stepCount={piece.stepCount} />
		) : (
			<BlockView
				key={piece.block.kind === "tool" ? piece.block.id : `${piece.block.kind}-${piece.index}`}
				block={piece.block}
				live={row.live}
			/>
		),
	);
}

const styles = StyleSheet.create({
	fold: { gap: space.sm },
	header: {
		flexDirection: "row",
		alignItems: "center",
		gap: space.sm,
		minHeight: 44,
		paddingHorizontal: space.md,
		borderRadius: 10,
		backgroundColor: colors.secondaryBackground,
		alignSelf: "flex-start",
	},
	label: { fontSize: 15, color: colors.secondaryLabel, fontVariant: ["tabular-nums"] },
	steps: { gap: space.sm, paddingLeft: space.md, borderLeftWidth: 2, borderLeftColor: colors.separator },
	pressed: { opacity: 0.6 },
});
