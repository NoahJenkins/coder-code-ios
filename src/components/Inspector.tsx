import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { router, useGlobalSearchParams } from "expo-router";
import * as WebBrowser from "expo-web-browser";
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";

import { forkHarnessChat, getChat, getChatCost } from "@/api/chats";
import { chatsQueryKey } from "@/chat/useChats";
import type { Chat, ChatDiffStatus } from "@/api/typesGenerated";
import { useClient, useSession } from "@/auth/session";
import { IN_EXPO_GO } from "@/expoGo";
import { ColumnSafeArea } from "@/layout/ColumnSafeArea";
import { useSplit } from "@/layout/split";
import { useLayoutClass } from "@/layout/useLayoutClass";
import { colors, space } from "@/theme";

import { APPROVALS, effortLabel, harnessValueLabel } from "@/chat/settings";
import { formatCostMicros } from "@/chat/usage";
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
				<Field label="Approvals" value={APPROVALS.find((a) => a.id === settings.approvals)?.name} />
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

/**
 * Starts a new chat from this harness chat's session (its history and the
 * harness's own context), as the web UI's "Fork chat".
 */
function ForkChat({ chat }: { chat: Chat }) {
	const client = useClient();
	const queryClient = useQueryClient();
	const { openChat } = useSplit();
	const fork = useMutation({
		mutationFn: () => forkHarnessChat(client, chat.id),
		onSuccess: (forked) => {
			void queryClient.invalidateQueries({ queryKey: chatsQueryKey });
			openChat(forked.id);
		},
	});
	return (
		<>
			<Pressable
				onPress={() => fork.mutate()}
				disabled={fork.isPending}
				style={styles.action}
				accessibilityRole="button"
				accessibilityHint="Starts a new chat with this chat's harness session"
			>
				<Text style={styles.link}>Fork chat</Text>
				{fork.isPending ? <ActivityIndicator size="small" /> : null}
			</Pressable>
			{fork.error ? <Text style={styles.error}>The chat was not forked: {fork.error.message}</Text> : null}
		</>
	);
}

/**
 * The AI cost of the chat's whole tree, as the web's chat summary shows it.
 * Hidden when the deployment has no AI Gateway (the request fails).
 */
function Cost({ chat }: { chat: Chat }) {
	const client = useClient();
	const rootId = chat.root_chat_id ?? chat.parent_chat_id ?? chat.id;
	const cost = useQuery({
		queryKey: ["chat-cost", rootId],
		queryFn: ({ signal }) => getChatCost(client, rootId, signal),
		retry: false,
		staleTime: 30_000,
	});
	if (!cost.data) return null;
	const unpriced = cost.data.unpriced_request_count;
	const notes = [
		chat.parent_chat_id ? "Covers the whole chat, with the chat that started this agent and its other subagents." : null,
		unpriced > 0 ? `Without unpriced usage from ${unpriced} request${unpriced === 1 ? "" : "s"}.` : null,
	].filter(Boolean);
	return (
		<>
			<Field label="Cost" value={formatCostMicros(cost.data.total_cost_micros)} />
			{notes.length > 0 ? <Text style={styles.fieldLabel}>{notes.join(" ")}</Text> : null}
		</>
	);
}

function Details({ chat }: { chat: Chat }) {
	const split = useSplit();
	// In Expo Go the inspector is a sheet over the chat: close it before a link.
	const openChat = (id: string) => {
		split.setInspectorOpen(false);
		split.openChat(id);
	};
	const openWorkspace = (id: string) => {
		split.setInspectorOpen(false);
		split.openWorkspace(id);
	};
	const { state } = useSession();
	const baseURL = state.status === "signedIn" ? state.baseURL : "";
	const userId = state.status === "signedIn" ? state.user?.id : undefined;
	const canFork = !!chat.harness && !chat.archived && (!userId || userId === chat.owner_id);
	return (
		<>
			<View style={styles.section}>
				<Text style={styles.sectionTitle}>Chat</Text>
				<Field label="Status" value={statusLabel(chat.status)} />
				<Field label="Harness" value={chat.harness?.slug} />
				<Field label="Directory" value={chat.harness?.working_directory} />
				<Settings chat={chat} />
				<Field label="Created" value={new Date(chat.created_at).toLocaleString()} />
				{chat.workspace_id || chat.diff_status ? (
					<Pressable
						onPress={() => router.navigate({ pathname: "/diff/[id]", params: { id: chat.id } })}
						accessibilityRole="link"
					>
						<Text style={styles.link}>View changes</Text>
					</Pressable>
				) : null}
				<Field label="Summary" value={chat.summary} />
				<Cost chat={chat} />
				{chat.workspace_id ? (
					<Pressable onPress={() => openWorkspace(chat.workspace_id!)} accessibilityRole="link">
						<Text style={styles.link}>Open the workspace</Text>
					</Pressable>
				) : null}
				{chat.parent_chat_id ? (
					<Pressable onPress={() => openChat(chat.parent_chat_id!)} accessibilityRole="link">
						<Text style={styles.link}>Open the parent chat</Text>
					</Pressable>
				) : null}
				<Pressable
					onPress={() => void WebBrowser.openBrowserAsync(`${baseURL}/agents/${chat.id}`)}
					accessibilityRole="link"
				>
					<Text style={styles.link}>Open in the web UI</Text>
				</Pressable>
				{canFork ? <ForkChat chat={chat} /> : null}
			</View>
			{chat.diff_status ? <PullRequest diff={chat.diff_status} /> : null}
			{chat.children.length > 0 ? (
				<View style={styles.section}>
					<Text style={styles.sectionTitle}>Subagents</Text>
					{chat.children.map((child) => (
						<Pressable
							key={child.id}
							onPress={() => openChat(child.id)}
							style={({ pressed }) => [styles.child, pressed && styles.pressed]}
							accessibilityRole="button"
							accessibilityHint="Opens the subagent's chat"
						>
							<Text style={[styles.fieldValue, styles.linkText]} numberOfLines={1}>
								{child.title}
							</Text>
							<Text style={styles.fieldLabel}>{statusLabel(child.status)}</Text>
						</Pressable>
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
			{layout === "compact" || IN_EXPO_GO ? (
				// On the outer display (and in Expo Go) the inspector is a sheet.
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
	linkText: { color: colors.tint },
	pressed: { opacity: 0.6 },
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
	action: { flexDirection: "row", alignItems: "center", gap: space.sm, minHeight: 44 },
	error: { fontSize: 13, color: colors.danger },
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
