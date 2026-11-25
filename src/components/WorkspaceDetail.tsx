import { useQuery } from "@tanstack/react-query";
import { useEffect, useMemo, useRef, useState } from "react";
import {
	ActivityIndicator,
	Alert,
	Linking,
	Pressable,
	ScrollView,
	StyleSheet,
	Text,
	View,
} from "react-native";

import type { Workspace, WorkspaceAgent, WorkspaceBuild } from "@/api/typesGenerated";
import { getAppHost } from "@/api/workspaces";
import { useClient, useSession } from "@/auth/session";
import { chatsQueryOptions } from "@/chat/useChats";
import { useLayoutClass } from "@/layout/useLayoutClass";
import { useSplit } from "@/layout/split";
import { IN_EXPO_GO } from "@/expoGo";
import { ColumnSafeArea } from "@/layout/ColumnSafeArea";
import { colors, fonts, space } from "@/theme";
import {
	ACTION_LABELS,
	agentStatusLabel,
	appHref,
	isFailedDelete,
	terminalHref,
	workspaceAbilities,
	workspaceAgents,
	workspaceStatus,
	agentLogsStartOpen,
	deadlineInfo,
	logLineText,
} from "@/workspace/model";
import { useAgentLogs, useBuildLogs, useDeadline, useWorkspace, useWorkspaceActions } from "@/workspace/useWorkspaces";

import { BackButton } from "./BackButton";
import { relativeTime } from "./ChatList";
import { NewChatSheet } from "./NewChatSheet";
import { ParameterSheet } from "./ParameterSheet";
import { StatusBadge } from "./StatusBadge";
import { ToneBadge } from "./WorkspaceStatusBadge";

/** The most log lines to render. A long build can have thousands. */
const MAX_LOG_LINES = 400;

function Section({ title, children, action }: { title: string; children: React.ReactNode; action?: React.ReactNode }) {
	return (
		<View style={styles.section}>
			<View style={styles.sectionHeader}>
				<Text style={styles.sectionTitle} accessibilityRole="header">
					{title}
				</Text>
				{action}
			</View>
			{children}
		</View>
	);
}

function LinkRow({ label, detail, onPress }: { label: string; detail?: string; onPress: () => void }) {
	return (
		<Pressable
			onPress={onPress}
			style={({ pressed }) => [styles.linkRow, pressed && styles.pressed]}
			accessibilityRole="link"
		>
			<View style={styles.flex}>
				<Text style={styles.linkRowLabel}>{label}</Text>
				{detail ? <Text style={styles.linkRowDetail}>{detail}</Text> : null}
			</View>
			<Text style={styles.chevron}>↗</Text>
		</Pressable>
	);
}

/** The time now, every 30 seconds. */
const useMinuteClock = () => {
	const [now, setNow] = useState(() => Date.now());
	useEffect(() => {
		const timer = setInterval(() => setNow(Date.now()), 30_000);
		return () => clearInterval(timer);
	}, []);
	return now;
};

/** The auto-stop time with the web's -1 hour and +1 hour buttons. */
function DeadlineRow({ workspace }: { workspace: Workspace }) {
	const now = useMinuteClock();
	const { shift, error } = useDeadline(workspace);
	const info = deadlineInfo(workspace, now);
	if (!info) return null;
	return (
		<View style={styles.deadline}>
			<Text
				style={[styles.meta, info.danger && { color: colors.danger }]}
				accessibilityLabel={`${info.text}. ${workspace.latest_build.deadline ? new Date(workspace.latest_build.deadline).toLocaleString() : ""}`}
			>
				{info.text}
			</Text>
			<Pressable
				onPress={() => shift(-1)}
				disabled={!info.canShorten}
				style={({ pressed }) => [styles.stepButton, !info.canShorten && styles.disabled, pressed && styles.pressed]}
				accessibilityRole="button"
				accessibilityLabel="Subtract 1 hour from the stop time"
				hitSlop={6}
			>
				<Text style={styles.stepText}>−1h</Text>
			</Pressable>
			<Pressable
				onPress={() => shift(1)}
				disabled={!info.canExtend}
				style={({ pressed }) => [styles.stepButton, !info.canExtend && styles.disabled, pressed && styles.pressed]}
				accessibilityRole="button"
				accessibilityLabel="Add 1 hour to the stop time"
				hitSlop={6}
			>
				<Text style={styles.stepText}>+1h</Text>
			</Pressable>
			{error ? <Text style={[styles.meta, { color: colors.danger }]}>{error}</Text> : null}
		</View>
	);
}

/** An agent's startup logs, as the web shows them. */
function AgentLogs({ agent, inLatestBuild }: { agent: WorkspaceAgent; inLatestBuild: boolean }) {
	const logs = useAgentLogs(agent.id, true, inLatestBuild);
	const scrollRef = useRef<React.ComponentRef<typeof ScrollView>>(null);
	const sources = new Map((agent.log_sources ?? []).map((s) => [s.id, s.display_name]));
	const shown = logs.slice(-MAX_LOG_LINES);
	return (
		<ScrollView
			ref={scrollRef}
			style={styles.logs}
			contentContainerStyle={styles.logsContent}
			nestedScrollEnabled
			onContentSizeChange={() => scrollRef.current?.scrollToEnd({ animated: false })}
			accessibilityLabel={`Startup logs of ${agent.name}`}
		>
			{agent.logs_overflowed ? (
				<Text style={styles.logMeta}>
					The logs are larger than 1 MB, so they stop here. The rest is in /tmp/coder-startup-script.log in the workspace.
				</Text>
			) : null}
			{logs.length > shown.length ? (
				<Text style={styles.logMeta}>Showing the last {MAX_LOG_LINES} of {logs.length} lines.</Text>
			) : null}
			{shown.map((log, i) => {
				const source = sources.get(log.source_id) ?? "Logs";
				const first = i === 0 || shown[i - 1].source_id !== log.source_id;
				return (
					<Text
						key={log.id}
						selectable
						style={[
							styles.logLine,
							log.level === "error" && { color: colors.danger },
							log.level === "warn" && { color: colors.warning },
						]}
					>
						{first ? `[${source}] ` : ""}
						{logLineText(log.output)}
					</Text>
				);
			})}
			{logs.length === 0 ? <Text style={styles.logMeta}>No logs yet.</Text> : null}
		</ScrollView>
	);
}

function AgentApps({ workspace, agent, appHost }: { workspace: Workspace; agent: WorkspaceAgent; appHost: string }) {
	const { state } = useSession();
	const baseURL = state.status === "signedIn" ? state.baseURL : "";
	const status = agentStatusLabel(agent);
	const ctx = { baseURL, appHost, workspace, agent };
	const apps = agent.apps.filter((a) => !a.hidden);
	const hasTerminal = agent.display_apps.includes("web_terminal");
	const open = (url: string) => void Linking.openURL(url);
	// Opens by itself while the agent has a problem, until the user chooses.
	const [choice, setLogsOpen] = useState<boolean | null>(null);
	const logsOpen = choice ?? agentLogsStartOpen(agent);

	return (
		<View style={styles.agent}>
			<View style={styles.agentHeader}>
				<Text style={styles.agentName}>{agent.name}</Text>
				<ToneBadge {...status} />
			</View>
			{hasTerminal ? <LinkRow label="Terminal" detail="Web terminal" onPress={() => open(terminalHref(ctx))} /> : null}
			{apps.map((app) => {
				const href = appHref(app, ctx);
				const label = app.display_name || app.slug;
				if (!href) {
					return (
						<View key={app.id} style={styles.linkRow}>
							<View style={styles.flex}>
								<Text style={[styles.linkRowLabel, styles.muted]}>{label}</Text>
								<Text style={styles.linkRowDetail}>
									{app.subdomain ? "Needs a wildcard access URL." : "Opens only from a computer."}
								</Text>
							</View>
						</View>
					);
				}
				return (
					<LinkRow
						key={app.id}
						label={label}
						detail={app.health === "unhealthy" ? "Unhealthy" : app.health === "initializing" ? "Starting" : undefined}
						onPress={() => open(href)}
					/>
				);
			})}
			{!hasTerminal && apps.length === 0 ? <Text style={styles.hint}>This agent has no apps.</Text> : null}
			{agent.logs_length > 0 || logsOpen ? (
				<Pressable
					onPress={() => setLogsOpen(!logsOpen)}
					style={({ pressed }) => [styles.linkRow, pressed && styles.pressed]}
					accessibilityRole="button"
					accessibilityState={{ expanded: logsOpen }}
				>
					<View style={styles.flex}>
						<Text style={styles.linkRowLabel}>Startup logs</Text>
						<Text style={styles.linkRowDetail}>{agent.logs_length} lines</Text>
					</View>
					<Text style={styles.chevron}>{logsOpen ? "▾" : "▸"}</Text>
				</Pressable>
			) : null}
			{logsOpen ? <AgentLogs agent={agent} inLatestBuild={workspace.latest_build.status !== "deleted"} /> : null}
		</View>
	);
}

function BuildLogs({ build, open }: { build: WorkspaceBuild; open: boolean }) {
	const { logs, error, streaming } = useBuildLogs(build, open);
	const scrollRef = useRef<React.ComponentRef<typeof ScrollView>>(null);
	if (!open) return null;
	if (error) return <Text style={styles.errorText}>{error}</Text>;
	const shown = logs.slice(-MAX_LOG_LINES);
	// A box with its own scroll keeps the newest lines in view, like a
	// terminal, while the rest of the screen stays in place.
	return (
		<ScrollView
			ref={scrollRef}
			style={styles.logs}
			contentContainerStyle={styles.logsContent}
			nestedScrollEnabled
			onContentSizeChange={() => scrollRef.current?.scrollToEnd({ animated: streaming })}
			accessibilityLabel="Build logs"
		>
			{logs.length > shown.length ? (
				<Text style={styles.logMeta}>Showing the last {MAX_LOG_LINES} of {logs.length} lines.</Text>
			) : null}
			{shown.map((log) => (
				<Text
					key={log.id}
					style={[styles.logLine, log.log_level === "error" && { color: colors.danger }]}
					selectable
				>
					{log.stage && !log.output ? `== ${log.stage}` : log.output}
				</Text>
			))}
			{streaming ? <ActivityIndicator style={styles.logSpinner} /> : null}
			{!streaming && logs.length === 0 ? <Text style={styles.logMeta}>No logs.</Text> : null}
		</ScrollView>
	);
}

/** One workspace: status, actions, apps, chats, the latest build, and delete. */
export function WorkspaceDetail({ workspaceId }: { workspaceId: string }) {
	const client = useClient();
	const layout = useLayoutClass();
	const { openChat, showList } = useSplit();
	const { data: workspace, error, socketStatus } = useWorkspace(workspaceId);
	const actions = useWorkspaceActions();
	const appHost = useQuery({ queryKey: ["app-host"], queryFn: () => getAppHost(client), staleTime: Infinity });
	const chats = useQuery(chatsQueryOptions(client));
	const [logsOpen, setLogsOpen] = useState(false);
	const [composing, setComposing] = useState(false);

	const workspaceChats = useMemo(
		() => (chats.data ?? []).filter((c) => c.workspace_id === workspaceId),
		[chats.data, workspaceId],
	);

	if (!workspace) {
		const body = (
			<View style={styles.center}>
				{error ? <Text style={styles.errorText}>{(error as Error).message}</Text> : <ActivityIndicator />}
			</View>
		);
		// The Expo Go stack has no system back button.
		return IN_EXPO_GO ? (
			<ColumnSafeArea edges={["top", "left", "right"]} style={styles.root}>
				<View style={styles.backBar}>
					<BackButton />
				</View>
				{body}
			</ColumnSafeArea>
		) : (
			body
		);
	}

	const build = workspace.latest_build;
	const status = workspaceStatus(workspace);
	const abilities = workspaceAbilities(workspace);
	const agents = workspaceAgents(workspace);
	const building = abilities.actions.length === 0 && build.status !== "deleted" && !workspace.dormant_at;
	const showLogs = logsOpen || building;
	const busy = actions.pending !== null;

	if (build.status === "deleted") {
		return (
			<View style={styles.center}>
				<Text style={styles.title}>{workspace.name}</Text>
				<Text style={styles.hint}>This workspace was deleted.</Text>
				<Pressable onPress={showList} accessibilityRole="button" style={styles.secondaryButton}>
					<Text style={styles.link}>Back to workspaces</Text>
				</Pressable>
			</View>
		);
	}

	const confirmDelete = () => {
		Alert.prompt(
			"Delete workspace?",
			`This deletes "${workspace.name}" and its resources. Type the name to confirm.`,
			[
				{ text: "Cancel", style: "cancel" },
				{
					text: "Delete",
					style: "destructive",
					onPress: (typed?: string) => {
						if (typed?.trim() !== workspace.name) {
							Alert.alert("Not deleted", "The name did not match.");
							return;
						}
						setLogsOpen(true);
						void actions.run(workspace, "delete");
					},
				},
			],
			"plain-text",
			"",
			"default",
		);
	};

	return (
		<ColumnSafeArea edges={["left", "right"]} style={styles.root}>
			<ScrollView
				contentContainerStyle={[styles.content, layout === "regular" && styles.contentRegular]}
				contentInsetAdjustmentBehavior="automatic"
			>
				<View style={styles.header}>
					<BackButton />
					<Text style={styles.title} accessibilityRole="header" numberOfLines={2}>
						{workspace.name}
					</Text>
					<Text style={styles.subtitle}>
						{workspace.template_display_name || workspace.template_name} · {build.template_version_name}
					</Text>
					<View style={styles.headerMeta}>
						<ToneBadge {...status} />
						{workspace.outdated ? <Text style={styles.meta}>Update available</Text> : null}
						{socketStatus !== "open" ? <Text style={styles.meta}>Reconnecting…</Text> : null}
					</View>
					<DeadlineRow workspace={workspace} />
				</View>

				{abilities.actions.length > 0 || abilities.canCancel ? (
					<View style={styles.actions}>
						{abilities.actions.map((action, i) => (
							<Pressable
								key={action}
								onPress={() => void actions.run(workspace, action)}
								disabled={busy}
								style={({ pressed }) => [
									styles.actionButton,
									i === 0 && styles.actionPrimary,
									(pressed || busy) && styles.pressed,
								]}
								accessibilityRole="button"
							>
								{actions.pending === action ? (
									<ActivityIndicator color={i === 0 ? "#fff" : undefined} />
								) : (
									<Text style={[styles.actionText, i === 0 && styles.actionTextPrimary]}>
										{ACTION_LABELS[action]}
									</Text>
								)}
							</Pressable>
						))}
						{abilities.canCancel ? (
							<Pressable
								onPress={() => void actions.run(workspace, "cancel")}
								disabled={busy}
								style={({ pressed }) => [styles.actionButton, (pressed || busy) && styles.pressed]}
								accessibilityRole="button"
							>
								{actions.pending === "cancel" ? (
									<ActivityIndicator />
								) : (
									<Text style={[styles.actionText, { color: colors.danger }]}>Cancel build</Text>
								)}
							</Pressable>
						) : null}
					</View>
				) : null}

				{actions.error && !actions.parameterRequest ? (
					<Pressable onPress={actions.clearError} style={styles.callout} accessibilityRole="alert">
						<Text style={styles.calloutText}>{actions.error}</Text>
					</Pressable>
				) : null}
				{build.status === "failed" && build.job.error ? (
					<View style={styles.callout}>
						<Text style={styles.calloutTitle}>The last build failed</Text>
						<Text style={styles.calloutText} numberOfLines={6} selectable>
							{build.job.error}
						</Text>
					</View>
				) : null}

				{build.status === "running" && agents.length > 0 ? (
					<Section title="Apps">
						{agents.map((agent) => (
							<AgentApps key={agent.id} workspace={workspace} agent={agent} appHost={appHost.data ?? ""} />
						))}
					</Section>
				) : null}

				<Section
					title="Chats"
					action={
						<Pressable onPress={() => setComposing(true)} hitSlop={8} accessibilityRole="button">
							<Text style={styles.link}>New chat</Text>
						</Pressable>
					}
				>
					{workspaceChats.length === 0 ? (
						<Text style={styles.hint}>No chats use this workspace.</Text>
					) : (
						workspaceChats.map((chat) => (
							<Pressable
								key={chat.id}
								onPress={() => openChat(chat.id)}
								style={({ pressed }) => [styles.chatRow, pressed && styles.pressed]}
								accessibilityRole="button"
							>
								<View style={styles.flex}>
									<Text style={styles.linkRowLabel} numberOfLines={1}>
										{chat.title || "Untitled chat"}
									</Text>
									<StatusBadge status={chat.status} />
								</View>
								<Text style={styles.meta}>{relativeTime(chat.updated_at)}</Text>
							</Pressable>
						))
					)}
				</Section>

				<Section
					title="Latest build"
					action={
						building ? null : (
							<Pressable onPress={() => setLogsOpen(!logsOpen)} hitSlop={8} accessibilityRole="button">
								<Text style={styles.link}>{logsOpen ? "Hide logs" : "Show logs"}</Text>
							</Pressable>
						)
					}
				>
					<Text style={styles.buildLine}>
						#{build.build_number} · {build.transition} · {build.initiator_name} ·{" "}
						{relativeTime(build.created_at)}
					</Text>
					<BuildLogs key={build.id} build={build} open={showLogs} />
				</Section>

				{abilities.canDelete ? (
					<Section title="Delete">
						<Text style={styles.hint}>Deletes the workspace and its resources. You cannot undo this.</Text>
						<Pressable
							onPress={confirmDelete}
							disabled={busy}
							style={({ pressed }) => [styles.deleteButton, (pressed || busy) && styles.pressed]}
							accessibilityRole="button"
						>
							{actions.pending === "delete" ? (
								<ActivityIndicator />
							) : (
								<Text style={styles.deleteText}>
									{isFailedDelete(workspace) ? "Retry delete…" : "Delete workspace…"}
								</Text>
							)}
						</Pressable>
					</Section>
				) : null}
			</ScrollView>

			<NewChatSheet visible={composing} onClose={() => setComposing(false)} initialWorkspace={workspace} />
			<ParameterSheet
				request={actions.parameterRequest}
				busy={actions.pending === "update"}
				error={actions.error}
				onClose={actions.dismissParameters}
				onSubmit={(values) => {
					const ws = actions.parameterRequest?.workspace ?? workspace;
					void actions.run(ws, "update", values);
				}}
			/>
		</ColumnSafeArea>
	);
}

const styles = StyleSheet.create({
	deadline: { flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: space.sm },
	stepButton: {
		minWidth: 44,
		minHeight: 32,
		paddingHorizontal: space.sm,
		borderRadius: 8,
		alignItems: "center",
		justifyContent: "center",
		backgroundColor: colors.secondaryBackground,
	},
	stepText: { fontSize: 14, fontWeight: "600", color: colors.tint, fontVariant: ["tabular-nums"] },
	disabled: { opacity: 0.4 },
	root: { flex: 1, backgroundColor: colors.groupedBackground },
	flex: { flex: 1, gap: 2 },
	content: { padding: space.lg, gap: space.lg, paddingBottom: space.xl * 2 },
	contentRegular: { paddingHorizontal: space.xl, width: "100%", maxWidth: 760, alignSelf: "center" },
	backBar: { paddingHorizontal: space.lg },
	center: { flex: 1, alignItems: "center", justifyContent: "center", gap: space.sm, padding: space.xl },
	header: { gap: 4 },
	title: { fontSize: 28, fontWeight: "700", color: colors.label },
	subtitle: { fontSize: 15, color: colors.secondaryLabel },
	headerMeta: { flexDirection: "row", alignItems: "center", gap: space.md, marginTop: 4, flexWrap: "wrap" },
	meta: { fontSize: 13, color: colors.secondaryLabel },
	actions: { flexDirection: "row", flexWrap: "wrap", gap: space.sm },
	actionButton: {
		minHeight: 44,
		minWidth: 96,
		paddingHorizontal: space.lg,
		borderRadius: 12,
		alignItems: "center",
		justifyContent: "center",
		backgroundColor: colors.card,
	},
	actionPrimary: { backgroundColor: colors.tint },
	actionText: { fontSize: 16, fontWeight: "600", color: colors.tint },
	actionTextPrimary: { color: "#fff" },
	pressed: { opacity: 0.6 },
	callout: {
		padding: space.md,
		borderRadius: 12,
		gap: 4,
		backgroundColor: colors.card,
		borderLeftWidth: 3,
		borderLeftColor: colors.danger,
	},
	calloutTitle: { fontSize: 15, fontWeight: "600", color: colors.danger },
	calloutText: { fontSize: 14, color: colors.label },
	section: { gap: space.sm },
	sectionHeader: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
	sectionTitle: {
		fontSize: 13,
		fontWeight: "600",
		color: colors.secondaryLabel,
		textTransform: "uppercase",
	},
	agent: { gap: 1, borderRadius: 12, overflow: "hidden", backgroundColor: colors.card },
	agentHeader: {
		flexDirection: "row",
		alignItems: "center",
		justifyContent: "space-between",
		paddingHorizontal: space.md,
		paddingVertical: space.sm,
	},
	agentName: { fontSize: 15, fontWeight: "600", color: colors.label },
	linkRow: {
		flexDirection: "row",
		alignItems: "center",
		minHeight: 48,
		paddingHorizontal: space.md,
		paddingVertical: space.sm,
		borderTopWidth: StyleSheet.hairlineWidth,
		borderTopColor: colors.separator,
	},
	linkRowLabel: { fontSize: 17, color: colors.label },
	linkRowDetail: { fontSize: 13, color: colors.secondaryLabel },
	muted: { color: colors.secondaryLabel },
	chevron: { fontSize: 17, color: colors.tint },
	chatRow: {
		flexDirection: "row",
		alignItems: "center",
		gap: space.md,
		minHeight: 56,
		padding: space.md,
		borderRadius: 12,
		backgroundColor: colors.card,
	},
	hint: { fontSize: 15, color: colors.secondaryLabel },
	link: { fontSize: 15, color: colors.tint },
	errorText: { fontSize: 15, color: colors.danger, textAlign: "center" },
	buildLine: { fontSize: 15, color: colors.label },
	logs: { maxHeight: 360, borderRadius: 12, backgroundColor: colors.card },
	logsContent: { padding: space.md, gap: 1 },
	logLine: { fontFamily: fonts.mono, fontSize: 12, lineHeight: 17, color: colors.label },
	logMeta: { fontSize: 12, color: colors.secondaryLabel, marginBottom: space.xs },
	logSpinner: { alignSelf: "flex-start", marginTop: space.sm },
	secondaryButton: { padding: space.md },
	deleteButton: {
		minHeight: 48,
		borderRadius: 12,
		alignItems: "center",
		justifyContent: "center",
		backgroundColor: colors.card,
	},
	deleteText: { fontSize: 17, fontWeight: "600", color: colors.danger },
});

