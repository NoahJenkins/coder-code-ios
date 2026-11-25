import { useQuery } from "@tanstack/react-query";
import { router } from "expo-router";
import { SymbolView } from "expo-symbols";
import { useMemo, useState } from "react";
import { ActivityIndicator, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from "react-native";

import { getChat } from "@/api/chats";
import { getWorkspace } from "@/api/workspaces";
import { useClient } from "@/auth/session";
import { type DiffFile, parseUnifiedDiff } from "@/chat/unifiedDiff";
import { useRemoteDiff, useWorkingChanges } from "@/chat/useChatDiff";
import { ColumnSafeArea } from "@/layout/ColumnSafeArea";
import { useLayoutClass } from "@/layout/useLayoutClass";
import { colors, fonts, space } from "@/theme";
import { workspaceAgents } from "@/workspace/model";

/** Lines per file before "Show all"; very large diffs stay readable on a phone. */
const MAX_LINES = 400;

const STATUS_LABEL: Record<DiffFile["status"], string> = {
	modified: "Modified",
	added: "Added",
	deleted: "Deleted",
	renamed: "Renamed",
	binary: "Binary",
};

/** The hunks that fit in `budget` lines (a header counts as one). */
const limitHunks = (hunks: DiffFile["hunks"], budget: number) => {
	const out: DiffFile["hunks"] = [];
	let left = budget;
	for (const h of hunks) {
		if (left <= 1) break;
		const lines = h.lines.slice(0, left - 1);
		out.push({ header: h.header, lines });
		left -= lines.length + 1;
	}
	return out;
};

function FileDiff({ file }: { file: DiffFile }) {
	const [open, setOpen] = useState(false);
	const [all, setAll] = useState(false);
	const total = file.hunks.reduce((n, h) => n + h.lines.length + 1, 0);
	const visible = limitHunks(file.hunks, all ? Number.POSITIVE_INFINITY : MAX_LINES);
	return (
		<View style={styles.file}>
			<Pressable
				onPress={() => setOpen(!open)}
				style={({ pressed }) => [styles.fileHeader, pressed && styles.pressed]}
				accessibilityRole="button"
				accessibilityState={{ expanded: open }}
				accessibilityLabel={`${file.path}, ${STATUS_LABEL[file.status]}, ${file.additions} added, ${file.deletions} removed`}
			>
				<SymbolView name={open ? "chevron.down" : "chevron.right"} size={12} tintColor={colors.secondaryLabel} />
				<View style={styles.fileText}>
					<Text style={styles.path} numberOfLines={1} ellipsizeMode="head">
						{file.path}
					</Text>
					<Text style={styles.meta}>
						{STATUS_LABEL[file.status]}
						{file.prevPath && file.status === "renamed" ? ` from ${file.prevPath}` : ""}
					</Text>
				</View>
				<Text style={styles.added}>+{file.additions}</Text>
				<Text style={styles.removed}>−{file.deletions}</Text>
			</Pressable>
			{open ? (
				<ScrollView horizontal style={styles.code} contentContainerStyle={styles.codeContent}>
					<View>
						{file.hunks.length === 0 ? <Text style={styles.meta}>No text changes to show.</Text> : null}
						{visible.map((h, i) => {
							return (
								<View key={`${i}-${h.header}`}>
									<Text style={styles.hunk}>{h.header}</Text>
									{h.lines.map((l, j) => (
										<Text
											key={j}
											selectable
											style={[styles.line, l.sign === "+" && styles.lineAdded, l.sign === "-" && styles.lineRemoved]}
										>
											{l.sign}
											{l.text}
										</Text>
									))}
								</View>
							);
						})}
						{!all && total > MAX_LINES ? (
							<Pressable onPress={() => setAll(true)} accessibilityRole="button" style={styles.showAll}>
								<Text style={styles.link}>Show all {total} lines</Text>
							</Pressable>
						) : null}
					</View>
				</ScrollView>
			) : null}
		</View>
	);
}

function FileList({ diff, empty }: { diff: string; empty: string }) {
	// Parsed once per diff text: repository updates arrive often.
	const files = useMemo(() => parseUnifiedDiff(diff), [diff]);
	if (files.length === 0) return <Text style={styles.empty}>{empty}</Text>;
	const additions = files.reduce((n, f) => n + f.additions, 0);
	const deletions = files.reduce((n, f) => n + f.deletions, 0);
	return (
		<View style={styles.group}>
			<Text style={styles.summary}>
				{files.length} file{files.length === 1 ? "" : "s"} · <Text style={styles.added}>+{additions}</Text>{" "}
				<Text style={styles.removed}>−{deletions}</Text>
			</Text>
			{files.map((f) => (
				<FileDiff key={f.path} file={f} />
			))}
		</View>
	);
}

type Tab = "pr" | "working";

/** The chat's changes, as the web's git panel: the pull request diff and the workspace's working changes. */
export function DiffScreen({ chatId }: { chatId: string }) {
	const client = useClient();
	const layout = useLayoutClass();
	const chat = useQuery({ queryKey: ["chat", chatId], queryFn: ({ signal }) => getChat(client, chatId, signal) });
	const pr = chat.data?.diff_status;
	const hasRemote = !!pr?.url || !!pr?.git_branch;
	const hasWorkspace = !!chat.data?.workspace_id;
	// The stream needs a connected agent (the server refuses it otherwise), as on the web.
	const workspace = useQuery({
		queryKey: ["workspace", chat.data?.workspace_id],
		queryFn: ({ signal }) => getWorkspace(client, chat.data!.workspace_id!, signal),
		enabled: hasWorkspace,
	});
	const agent = workspace.data
		? (workspaceAgents(workspace.data).find((a) => a.id === chat.data?.agent_id) ?? workspaceAgents(workspace.data)[0])
		: undefined;
	const agentConnected = agent?.status === "connected";
	// The web opens the local changes when the remote diff has none.
	const remoteHasChanges = !!pr && (pr.additions > 0 || pr.deletions > 0 || pr.changed_files > 0);
	const [tab, setTab] = useState<Tab | null>(null);
	const shown: Tab = tab ?? (hasRemote && (remoteHasChanges || !hasWorkspace) ? "pr" : hasWorkspace ? "working" : "pr");
	const remote = useRemoteDiff(chatId, shown === "pr" && hasRemote);
	const working = useWorkingChanges(chatId, shown === "working" && hasWorkspace && agentConnected);

	return (
		<ColumnSafeArea edges={["top", "left", "right", "bottom"]} style={styles.root}>
			<View style={[styles.header, layout === "regular" && styles.headerRegular]}>
				<Pressable
					onPress={() => (router.canGoBack() ? router.back() : router.navigate({ pathname: "/chats/[id]", params: { id: chatId } }))}
					style={styles.back}
					accessibilityRole="button"
					accessibilityLabel="Back to the chat"
					hitSlop={8}
				>
					<SymbolView name="chevron.left" size={20} weight="semibold" tintColor={colors.tint} />
				</Pressable>
				<View style={styles.headerText}>
					<Text style={styles.title} accessibilityRole="header" numberOfLines={1}>
						Changes
					</Text>
					<Text style={styles.meta} numberOfLines={1}>
						{chat.data?.title ?? " "}
					</Text>
				</View>
			</View>
			{hasRemote && hasWorkspace ? (
				<View style={styles.tabs} accessibilityRole="tablist">
					{(["pr", "working"] as const).map((t) => (
						<Pressable
							key={t}
							onPress={() => setTab(t)}
							style={[styles.tab, shown === t && styles.tabOn]}
							accessibilityRole="tab"
							accessibilityState={{ selected: shown === t }}
						>
							<Text style={[styles.tabText, shown === t && styles.tabTextOn]}>
								{t === "pr" ? (pr?.pr_number ? `PR #${pr.pr_number}` : "Branch") : "Working changes"}
							</Text>
						</Pressable>
					))}
				</View>
			) : null}
			<ScrollView
				contentContainerStyle={[styles.content, layout === "regular" && styles.contentRegular]}
				refreshControl={
					<RefreshControl
						refreshing={remote.isRefetching}
						onRefresh={() => {
							void chat.refetch();
							if (shown === "pr") void remote.refetch();
						}}
					/>
				}
			>
				{chat.isLoading ? <ActivityIndicator /> : null}
				{chat.data && !hasRemote && !hasWorkspace ? (
					<Text style={styles.empty}>This chat has no branch, pull request, or workspace.</Text>
				) : null}
				{shown === "pr" && hasRemote ? (
					<>
						{pr?.pull_request_title ? (
							<Text style={styles.prTitle}>
								{pr.pull_request_title}
								{pr.pull_request_state ? ` · ${pr.pull_request_draft ? "draft" : pr.pull_request_state}` : ""}
							</Text>
						) : null}
						{remote.isLoading ? <ActivityIndicator /> : null}
						{remote.error ? (
							<Text style={styles.error}>{remote.error instanceof Error ? remote.error.message : "The diff did not load."}</Text>
						) : null}
						{remote.data ? (
							<FileList diff={remote.data.diff ?? ""} empty="No file changes." />
						) : null}
					</>
				) : null}
				{shown === "working" && hasWorkspace ? (
					<>
						{workspace.data && !agentConnected ? (
							<Text style={styles.empty}>The workspace agent is not connected. Start the workspace to see its working changes.</Text>
						) : null}
						{working.error ? <Text style={styles.error}>{working.error}</Text> : null}
						{agentConnected && working.status !== "open" && working.repos.length === 0 && !working.error ? (
							<Text style={styles.meta}>Connecting to the workspace…</Text>
						) : null}
						{agentConnected && working.status === "open" && working.repos.length === 0 && !working.error ? (
							<Text style={styles.empty}>No working changes.</Text>
						) : null}
						{working.repos.map((repo) => (
							<View key={repo.repo_root} style={styles.repo}>
								<Text style={styles.repoTitle}>
									{repo.repo_root.split("/").pop()} <Text style={styles.meta}>· {repo.branch}</Text>
								</Text>
								<FileList diff={repo.unified_diff ?? ""} empty="No file changes." />
							</View>
						))}
					</>
				) : null}
			</ScrollView>
		</ColumnSafeArea>
	);
}

const styles = StyleSheet.create({
	root: { flex: 1, backgroundColor: colors.background },
	header: {
		flexDirection: "row",
		alignItems: "center",
		gap: space.sm,
		paddingHorizontal: space.lg,
		paddingVertical: space.sm,
		borderBottomWidth: StyleSheet.hairlineWidth,
		borderBottomColor: colors.separator,
	},
	headerRegular: { paddingHorizontal: space.xl },
	back: { minWidth: 44, minHeight: 44, justifyContent: "center" },
	headerText: { flex: 1, gap: 2 },
	title: { fontSize: 20, fontWeight: "700", color: colors.label },
	tabs: { flexDirection: "row", margin: space.md, padding: 2, borderRadius: 10, backgroundColor: colors.fill },
	tab: { flex: 1, minHeight: 36, alignItems: "center", justifyContent: "center", borderRadius: 8 },
	tabOn: { backgroundColor: colors.segmentSelected },
	tabText: { fontSize: 15, color: colors.secondaryLabel },
	tabTextOn: { color: colors.label, fontWeight: "600" },
	content: { padding: space.lg, gap: space.md },
	contentRegular: { width: "100%", maxWidth: 900, alignSelf: "center" },
	prTitle: { fontSize: 17, fontWeight: "600", color: colors.label },
	group: { gap: space.sm },
	summary: { fontSize: 15, color: colors.secondaryLabel },
	file: { borderRadius: 10, backgroundColor: colors.secondaryBackground, overflow: "hidden" },
	fileHeader: { flexDirection: "row", alignItems: "center", gap: space.sm, minHeight: 48, paddingHorizontal: space.md },
	fileText: { flex: 1, gap: 2 },
	path: { fontFamily: fonts.mono, fontSize: 14, color: colors.label },
	meta: { fontSize: 13, color: colors.secondaryLabel },
	added: { fontSize: 14, color: colors.success, fontVariant: ["tabular-nums"] },
	removed: { fontSize: 14, color: colors.danger, fontVariant: ["tabular-nums"] },
	code: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.separator },
	codeContent: { padding: space.sm },
	hunk: { fontFamily: fonts.mono, fontSize: 12, color: colors.secondaryLabel, paddingVertical: 4 },
	line: { fontFamily: fonts.mono, fontSize: 13, color: colors.label, paddingHorizontal: 4 },
	lineAdded: { backgroundColor: "rgba(52, 199, 89, 0.18)" },
	lineRemoved: { backgroundColor: "rgba(255, 59, 48, 0.18)" },
	showAll: { paddingVertical: space.sm },
	link: { fontSize: 15, color: colors.tint },
	repo: { gap: space.sm },
	repoTitle: { fontSize: 16, fontWeight: "600", color: colors.label },
	empty: { fontSize: 15, color: colors.secondaryLabel, textAlign: "center", padding: space.lg },
	error: { fontSize: 15, color: colors.danger },
	pressed: { opacity: 0.6 },
});
