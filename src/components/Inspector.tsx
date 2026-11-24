import { useQuery } from "@tanstack/react-query";
import { useGlobalSearchParams } from "expo-router";
import * as WebBrowser from "expo-web-browser";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";

import { getChat } from "@/api/chats";
import type { Chat, ChatDiffStatus } from "@/api/typesGenerated";
import { useClient, useSession } from "@/auth/session";
import { ColumnSafeArea } from "@/layout/ColumnSafeArea";
import { useSplit } from "@/layout/split";
import { useLayoutClass } from "@/layout/useLayoutClass";
import { colors, space } from "@/theme";

import { effortLabel, harnessValueLabel } from "@/chat/settings";
import { useChatSettings } from "@/chat/useChatSettings";

import { statusLabel } from "./StatusBadge";

function Field({ label, value }: { label: string; value?: string | number | null }) {
	if (value === undefined || value === null || value === "") return null;
	return (
		<View style={styles.field}>
			<Text style={styles.fieldLabel}>{label}</Text>
			<Text style={styles.fieldValue} selectable>
				{value}
			</Text>
		</View>
	);
}

function PullRequest({ diff }: { diff: ChatDiffStatus }) {
	return (
		<View style={styles.section}>
			<Text style={styles.sectionTitle}>Pull request</Text>
			<Text style={styles.prTitle}>{diff.pull_request_title || diff.head_branch || diff.git_branch}</Text>
			<View style={styles.diffRow}>
				<Text style={[styles.diffStat, { color: colors.success }]}>+{diff.additions}</Text>
				<Text style={[styles.diffStat, { color: colors.danger }]}>−{diff.deletions}</Text>
				<Text style={styles.fieldValue}>
					{diff.changed_files} {diff.changed_files === 1 ? "file" : "files"}
				</Text>
			</View>
			<Field label="State" value={diff.pull_request_draft ? "draft" : diff.pull_request_state} />
			<Field label="Branch" value={diff.head_branch ?? diff.git_branch} />
			{diff.url ? (
				<Pressable onPress={() => void WebBrowser.openBrowserAsync(diff.url as string)} accessibilityRole="link">
					<Text style={styles.link}>Open on GitHub</Text>
				</Pressable>
			) : null}
		</View>
	);
}

/**
 * What the chat runs with, as the server has it: the built-in agent's model
 * and effort of the last message, or the harness's options.
 */
function Settings({ chat }: { chat: Chat }) {
	const settings = useChatSettings(chat);
	if (settings.kind === "harness") {
		return (
			<>
				{settings.options.map((option) => (
					<Field key={option.id} label={option.name} value={harnessValueLabel(option, settings.value(option))} />
				))}
			</>
		);
	}
	if (settings.kind === "builtIn") {
		return (
			<>
				{/* What the chat last ran with, as stored: the next message's choice is in the settings bar. */}
				<Field label="Model" value={settings.lastModel} />
				<Field label="Effort" value={settings.lastEffort ? effortLabel(settings.lastEffort) : undefined} />
			</>
		);
	}
	return null;
}

function Details({ chat }: { chat: Chat }) {
	const { state } = useSession();
	const baseURL = state.status === "signedIn" ? state.baseURL : "";
	return (
		<>
			<View style={styles.section}>
				<Text style={styles.sectionTitle}>Chat</Text>
				<Field label="Status" value={statusLabel(chat.status)} />
				<Field label="Harness" value={chat.harness?.slug} />
				<Field label="Directory" value={chat.harness?.working_directory} />
				<Settings chat={chat} />
				<Field label="Created" value={new Date(chat.created_at).toLocaleString()} />
				<Field label="Summary" value={chat.summary} />
				<Pressable
					onPress={() => void WebBrowser.openBrowserAsync(`${baseURL}/agents/${chat.id}`)}
					accessibilityRole="link"
				>
					<Text style={styles.link}>Open in the web UI</Text>
				</Pressable>
			</View>
			{chat.diff_status ? <PullRequest diff={chat.diff_status} /> : null}
			{chat.children.length > 0 ? (
				<View style={styles.section}>
					<Text style={styles.sectionTitle}>Subagents</Text>
					{chat.children.map((child) => (
						<View key={child.id} style={styles.child}>
							<Text style={styles.fieldValue} numberOfLines={1}>
								{child.title}
							</Text>
							<Text style={styles.fieldLabel}>{statusLabel(child.status)}</Text>
						</View>
					))}
				</View>
			) : null}
		</>
	);
}

/** The trailing column on the inner display (a sheet on the outer display). */
export function Inspector() {
	const client = useClient();
	const { id } = useGlobalSearchParams<{ id?: string }>();
	const layout = useLayoutClass();
	const { setInspectorOpen } = useSplit();
	const chat = useQuery({
		queryKey: ["chat", id],
		queryFn: ({ signal }) => getChat(client, id as string, signal),
		enabled: !!id,
	});
	return (
		<ColumnSafeArea edges={["top", "right", "bottom"]} style={styles.root}>
			{layout === "compact" ? (
				// On the outer display iOS shows the inspector as a sheet.
				<View style={styles.sheetHeader}>
					<Text style={styles.sheetTitle} accessibilityRole="header">
						Details
					</Text>
					<Pressable onPress={() => setInspectorOpen(false)} hitSlop={8} accessibilityRole="button">
						<Text style={styles.done}>Done</Text>
					</Pressable>
				</View>
			) : null}
			<ScrollView contentContainerStyle={styles.content} contentInsetAdjustmentBehavior="automatic">
				{chat.data ? (
					<Details chat={chat.data} />
				) : (
					<Text style={styles.empty}>Select a chat to see its details.</Text>
				)}
			</ScrollView>
		</ColumnSafeArea>
	);
}

const styles = StyleSheet.create({
	root: { flex: 1, backgroundColor: colors.groupedBackground },
	content: { padding: space.lg, gap: space.lg },
	section: { gap: space.sm, padding: space.md, borderRadius: 12, backgroundColor: colors.card },
	sectionTitle: { fontSize: 13, fontWeight: "600", color: colors.secondaryLabel, textTransform: "uppercase" },
	field: { gap: 2 },
	fieldLabel: { fontSize: 13, color: colors.secondaryLabel },
	fieldValue: { fontSize: 15, color: colors.label },
	prTitle: { fontSize: 16, fontWeight: "600", color: colors.label },
	diffRow: { flexDirection: "row", gap: space.md, alignItems: "baseline" },
	diffStat: { fontSize: 15, fontWeight: "600", fontVariant: ["tabular-nums"] },
	child: { flexDirection: "row", justifyContent: "space-between", gap: space.sm },
	link: { color: colors.tint, fontSize: 15, paddingVertical: space.xs },
	sheetHeader: {
		flexDirection: "row",
		alignItems: "center",
		justifyContent: "space-between",
		paddingHorizontal: space.lg,
		paddingTop: space.lg,
	},
	sheetTitle: { fontSize: 17, fontWeight: "600", color: colors.label },
	done: { fontSize: 17, fontWeight: "600", color: colors.tint },
	empty: { color: colors.secondaryLabel, fontSize: 15, textAlign: "center", marginTop: space.xl },
});
