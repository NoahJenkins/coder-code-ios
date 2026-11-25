import { Image } from "expo-image";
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
import { toolResultImage } from "@/chat/attachments";
import { reasoningStartsOpen, toolStartsOpen, useDisplayPreferences } from "@/settings/displayPrefs";
import { useMarkdown } from "react-native-marked";

import {
	type DiffItem,
	diffHunks,
	diffLines,
	type HarnessDiff,
	harnessCommand,
	PERMISSION_TOOL,
	PLAN_TOOL,
	parseHarnessResult,
	SECRET_TOOLS,
	toolPath,
} from "@/chat/harnessTools";
import type { LiveBlock } from "@/chat/timeline";
import { colors, fonts, space } from "@/theme";

import { PermissionCard, PlanCard, SecretCard } from "./HarnessCards";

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
const MAX_DIFF_LINES = 400;
const MAX_WHOLE_FILE_LINES = 5_000;

const clip = (text: string) =>
	text.length > MAX_RESULT_CHARS
		? `${text.slice(0, MAX_RESULT_CHARS)}\n… ${text.length - MAX_RESULT_CHARS} more characters`
		: text;

const parseArgs = (args: string): unknown => {
	try {
		return JSON.parse(args);
	} catch {
		return undefined;
	}
};

/**
 * One file's change: the changed lines with a few lines around them. The
 * unchanged lines in between show as a gap; "Show whole file" shows all.
 */
function DiffView({ diff }: { diff: HarnessDiff }) {
	const [whole, setWhole] = useState(false);
	const lines = diffLines(diff.oldText, diff.newText);
	const items: DiffItem[] = whole ? lines : diffHunks(lines);
	// The whole file can be long; the preview stays short.
	const shown = items.slice(0, whole ? MAX_WHOLE_FILE_LINES : MAX_DIFF_LINES);
	const hidden = items.length - shown.length;
	const hasGaps = !whole && items.some((it) => "gap" in it);
	return (
		<View style={styles.diff}>
			<View style={styles.diffHeader}>
				<Text style={styles.diffPath} numberOfLines={1} ellipsizeMode="head">
					{diff.oldText === undefined ? `New file: ${diff.path}` : diff.path}
				</Text>
				{hasGaps || whole ? (
					<Pressable onPress={() => setWhole((v) => !v)} hitSlop={8} accessibilityRole="button">
						<Text style={styles.diffToggle}>{whole ? "Show changes" : "Show whole file"}</Text>
					</Pressable>
				) : null}
			</View>
			<ScrollView horizontal style={styles.codeScroll} nestedScrollEnabled>
				<View style={styles.diffLines}>
					{shown.map((it, i) =>
						"gap" in it ? (
							<Text key={i} style={[styles.code, styles.diffLine, styles.diffGap]}>
								{`  ⋯ ${it.gap} unchanged ${it.gap === 1 ? "line" : "lines"}`}
							</Text>
						) : (
							<Text
								key={i}
								style={[
									styles.code,
									styles.diffLine,
									it.sign === "+" && styles.added,
									it.sign === "-" && styles.removed,
								]}
								selectable
							>
								{`${it.sign} ${it.text}`}
							</Text>
						),
					)}
					{hidden > 0 ? (
						<Text style={[styles.code, styles.diffLine, styles.diffGap]}>… {hidden} more lines</Text>
					) : null}
				</View>
			</ScrollView>
		</View>
	);
}

/**
 * A collapsed card for one tool call and its result. A harness result (an
 * ACP tool) shows its command and output, its file changes, or the file it
 * read, as the web UI does.
 */
export function ToolCard({ block }: { block: Extract<LiveBlock, { kind: "tool" }> }) {
	const prefs = useDisplayPreferences();
	// Null until the user taps: then the card follows the display settings.
	const [toggled, setOpen] = useState<boolean | null>(null);
	const done = block.result !== undefined;
	const result = block.result ?? "";
	const harness = parseHarnessResult(block.result);
	// A screenshot or other image that the tool returned ({ data, mime_type }).
	const image = harness ? null : toolResultImage(block.result);
	const command = harnessCommand(parseArgs(block.args));
	const path = toolPath(block.args, harness);
	const failed = block.isError || harness?.status === "failed";
	const isShell = harness?.kind === "execute" || (!harness && !!command);
	const diffCount = harness?.diffs.length ?? 0;
	// The web's "auto": shell commands open while running or with output;
	// edits of more than one file open; one-file writes stay closed.
	const open =
		toggled ??
		(isShell
			? toolStartsOpen(prefs.shell_tool_display_mode, !done || !!(harness ? harness.text : result).trim())
			: diffCount > 0
				? toolStartsOpen(prefs.code_diff_display_mode, diffCount > 1)
				: false);
	const summary = isShell ? command || summarizeArgs(block.args) : path ?? summarizeArgs(block.args);
	return (
		<View style={styles.tool}>
			<Pressable
				onPress={() => {
					void Haptics.selectionAsync();
					setOpen(!open);
				}}
				style={styles.toolHeader}
				accessibilityRole="button"
				accessibilityState={{ expanded: open }}
				accessibilityLabel={`Tool ${block.name}${failed ? ", failed" : done ? "" : ", running"}`}
			>
				<View
					style={[
						styles.toolDot,
						{ backgroundColor: failed ? colors.danger : done ? colors.success : colors.warning },
					]}
				/>
				<Text style={styles.toolName} numberOfLines={1}>
					{block.name}
				</Text>
				<Text
					style={styles.toolSummary}
					numberOfLines={1}
					// A path's end (the file name) is the useful part.
					ellipsizeMode={summary === path ? "head" : "tail"}
				>
					{summary}
				</Text>
				{harness && harness.diffs.length > 0 ? (
					<Text style={styles.badge}>
						{harness.diffs.length === 1 ? "1 file" : `${harness.diffs.length} files`}
					</Text>
				) : null}
				<Text style={styles.chevron}>{open ? "▾" : "▸"}</Text>
			</Pressable>
			{open && harness ? (
				<View style={styles.toolBody}>
					{harness.kind === "execute" && command ? (
						<Text style={[styles.code, styles.commandLine]} selectable>
							$ {command}
						</Text>
					) : null}
					{harness.diffs.map((d, i) => (
						<DiffView key={`${i}-${d.path}`} diff={d} />
					))}
					{harness.text || harness.diffs.length === 0 ? (
						<ScrollView style={styles.codeScroll} nestedScrollEnabled>
							<Text style={[styles.code, failed && { color: colors.danger }]} selectable>
								{clip(harness.text) || "(no output)"}
							</Text>
						</ScrollView>
					) : null}
				</View>
			) : open ? (
				<View style={styles.toolBody}>
					{block.args ? (
						<ScrollView style={styles.codeScroll} nestedScrollEnabled>
							<Text style={styles.code} selectable>
								{block.args}
							</Text>
						</ScrollView>
					) : null}
					{done && image ? (
						<Image source={image} style={styles.resultImage} contentFit="contain" accessibilityLabel="Tool result image" />
					) : done ? (
						<ScrollView style={styles.codeScroll} nestedScrollEnabled>
							<Text style={[styles.code, block.isError && { color: colors.danger }]} selectable>
								{clip(result) || "(no output)"}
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
	const prefs = useDisplayPreferences();
	const [toggled, setOpen] = useState<boolean | null>(null);
	const open = toggled ?? reasoningStartsOpen(prefs.thinking_display_mode, live);
	return (
		<Pressable
			onPress={() => setOpen(!open)}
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
			if (block.name === PERMISSION_TOOL) return <PermissionCard block={block} />;
			if (SECRET_TOOLS.has(block.name)) return <SecretCard block={block} />;
			if (block.name === PLAN_TOOL) return <PlanCard block={block} />;
			return <ToolCard block={block} />;
	}
}

const styles = StyleSheet.create({
	resultImage: { width: "100%", height: 240, borderRadius: 8, backgroundColor: colors.fill },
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
	toolName: { flexShrink: 1, maxWidth: "50%", fontFamily: fonts.mono, fontSize: 14, fontWeight: "600", color: colors.label },
	toolSummary: { flex: 1, fontFamily: fonts.mono, fontSize: 14, color: colors.secondaryLabel },
	chevron: { color: colors.tertiaryLabel, fontSize: 14 },
	badge: { fontSize: 12, fontWeight: "600", color: colors.secondaryLabel },
	commandLine: { backgroundColor: colors.tertiaryFill, borderRadius: 8 },
	diff: { gap: space.xs },
	diffHeader: { flexDirection: "row", alignItems: "center", gap: space.sm },
	diffPath: { flex: 1, fontFamily: fonts.mono, fontSize: 12, color: colors.secondaryLabel },
	diffToggle: { fontSize: 13, color: colors.tint },
	diffGap: { color: colors.tertiaryLabel },
	diffLines: { paddingVertical: space.xs },
	diffLine: { paddingVertical: 0 },
	added: { color: colors.success },
	removed: { color: colors.danger },
	toolBody: { paddingHorizontal: space.md, paddingBottom: space.md, gap: space.sm },
	codeScroll: { maxHeight: 320, borderRadius: 8, backgroundColor: colors.tertiaryFill },
	code: { fontFamily: fonts.mono, fontSize: 13, lineHeight: 18, color: colors.label, padding: space.sm },
	reasoning: { gap: 2, paddingVertical: space.xs },
	reasoningLabel: { fontSize: 13, fontWeight: "600", color: colors.secondaryLabel },
	reasoningText: { fontSize: 15, lineHeight: 21, color: colors.secondaryLabel, fontStyle: "italic" },
});
