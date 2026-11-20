import * as Haptics from "expo-haptics";
import { memo, useState } from "react";
import {
	Pressable,
	ScrollView,
	StyleSheet,
	Text,
	useColorScheme,
	View,
} from "react-native";
import { useMarkdown } from "react-native-marked";

import type { LiveBlock } from "@/chat/timeline";
import { colors, fonts, space } from "@/theme";

/** Markdown for assistant text. */
export const MarkdownText = memo(function MarkdownText({ text }: { text: string }) {
	const scheme = useColorScheme();
	const elements = useMarkdown(text, {
		colorScheme: scheme ?? undefined,
		styles: {
			text: { fontSize: 17, lineHeight: 24, color: colors.label },
			paragraph: { paddingVertical: 3 },
			code: { backgroundColor: colors.secondaryBackground, borderRadius: 8, padding: space.md },
			codespan: { fontFamily: fonts.mono, fontSize: 15, backgroundColor: colors.tertiaryFill },
			link: { color: colors.tint },
		},
	});
	return <View>{elements}</View>;
});

const summarizeArgs = (args: string): string => {
	try {
		const parsed = JSON.parse(args) as Record<string, unknown>;
		const first = ["command", "cmd", "path", "file_path", "query", "pattern", "url", "description"]
			.map((k) => parsed[k])
			.find((v) => typeof v === "string");
		if (typeof first === "string") return first;
	} catch {
		// Partial JSON while it streams.
	}
	return args.replace(/\s+/g, " ").slice(0, 120);
};

const MAX_RESULT_CHARS = 4_000;

/** A collapsed card for one tool call and its result. */
export function ToolCard({ block }: { block: Extract<LiveBlock, { kind: "tool" }> }) {
	const [open, setOpen] = useState(false);
	const done = block.result !== undefined;
	const summary = summarizeArgs(block.args);
	const result = block.result ?? "";
	return (
		<View style={styles.tool}>
			<Pressable
				onPress={() => {
					void Haptics.selectionAsync();
					setOpen((v) => !v);
				}}
				style={styles.toolHeader}
				accessibilityRole="button"
				accessibilityState={{ expanded: open }}
				accessibilityLabel={`Tool ${block.name}${block.isError ? ", failed" : done ? "" : ", running"}`}
			>
				<View
					style={[
						styles.toolDot,
						{ backgroundColor: block.isError ? colors.danger : done ? colors.success : colors.warning },
					]}
				/>
				<Text style={styles.toolName}>{block.name}</Text>
				<Text style={styles.toolSummary} numberOfLines={1}>
					{summary}
				</Text>
				<Text style={styles.chevron}>{open ? "▾" : "▸"}</Text>
			</Pressable>
			{open ? (
				<View style={styles.toolBody}>
					{block.args ? (
						<ScrollView style={styles.codeScroll} nestedScrollEnabled>
							<Text style={styles.code} selectable>
								{block.args}
							</Text>
						</ScrollView>
					) : null}
					{done ? (
						<ScrollView style={styles.codeScroll} nestedScrollEnabled>
							<Text style={[styles.code, block.isError && { color: colors.danger }]} selectable>
								{result.length > MAX_RESULT_CHARS
									? `${result.slice(0, MAX_RESULT_CHARS)}\n… ${result.length - MAX_RESULT_CHARS} more characters`
									: result || "(no output)"}
							</Text>
						</ScrollView>
					) : null}
				</View>
			) : null}
		</View>
	);
}

/** Reasoning, collapsed to one line by default. */
export function ReasoningBlock({ text, live }: { text: string; live: boolean }) {
	const [open, setOpen] = useState(false);
	return (
		<Pressable
			onPress={() => setOpen((v) => !v)}
			style={styles.reasoning}
			accessibilityRole="button"
			accessibilityState={{ expanded: open }}
		>
			<Text style={styles.reasoningLabel}>{live ? "Thinking…" : "Thought"}</Text>
			<Text style={styles.reasoningText} numberOfLines={open ? undefined : 2}>
				{text.trim()}
			</Text>
		</Pressable>
	);
}

export function BlockView({ block, live }: { block: LiveBlock; live: boolean }) {
	switch (block.kind) {
		case "text":
			return <MarkdownText text={block.text} />;
		case "reasoning":
			return <ReasoningBlock text={block.text} live={live} />;
		case "tool":
			return <ToolCard block={block} />;
	}
}

const styles = StyleSheet.create({
	tool: {
		borderRadius: 10,
		backgroundColor: colors.secondaryBackground,
		overflow: "hidden",
	},
	toolHeader: {
		flexDirection: "row",
		alignItems: "center",
		gap: space.sm,
		paddingHorizontal: space.md,
		minHeight: 44,
	},
	toolDot: { width: 8, height: 8, borderRadius: 4 },
	toolName: { fontFamily: fonts.mono, fontSize: 14, fontWeight: "600", color: colors.label },
	toolSummary: { flex: 1, fontFamily: fonts.mono, fontSize: 14, color: colors.secondaryLabel },
	chevron: { color: colors.tertiaryLabel, fontSize: 14 },
	toolBody: { paddingHorizontal: space.md, paddingBottom: space.md, gap: space.sm },
	codeScroll: { maxHeight: 320, borderRadius: 8, backgroundColor: colors.tertiaryFill },
	code: { fontFamily: fonts.mono, fontSize: 13, lineHeight: 18, color: colors.label, padding: space.sm },
	reasoning: { gap: 2, paddingVertical: space.xs },
	reasoningLabel: { fontSize: 13, fontWeight: "600", color: colors.secondaryLabel },
	reasoningText: { fontSize: 15, lineHeight: 21, color: colors.secondaryLabel, fontStyle: "italic" },
});
