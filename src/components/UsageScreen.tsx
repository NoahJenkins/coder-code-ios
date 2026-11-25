import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { ActivityIndicator, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from "react-native";

import { getChatHarnesses, getHarnessRateLimits, getMyAISpend, refreshHarnessRateLimits } from "@/api/chats";
import type { ChatHarnessRateLimits } from "@/api/typesGenerated";
import { listWorkspaces } from "@/api/workspaces";
import { useClient } from "@/auth/session";
import {
	formatCostMicros,
	humanDuration,
	latestRateLimits,
	type LimitRow,
	limitRow,
	type Severity,
} from "@/chat/usage";
import { ColumnSafeArea } from "@/layout/ColumnSafeArea";
import { useLayoutClass } from "@/layout/useLayoutClass";
import { colors, space } from "@/theme";

import { BackButton } from "./BackButton";

const rateLimitsKey = ["harness-rate-limits"] as const;

const time = (d: Date | string) =>
	new Date(d).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

const SEVERITY_TEXT: Record<Severity, string> = { normal: "", warning: ", near the limit", exceeded: ", limit reached" };

const barColor = (s: Severity) => (s === "exceeded" ? colors.danger : s === "warning" ? colors.warning : colors.tint);

function LimitWindow({ row, provider, now }: { row: LimitRow; provider: string; now: Date }) {
	return (
		<View style={styles.window}>
			<View style={styles.windowTop}>
				<Text style={styles.windowName}>{row.name}</Text>
				{row.remaining === undefined ? (
					<Text style={[styles.windowStatus, row.severity === "exceeded" && { color: colors.danger }]}>
						{row.status}
					</Text>
				) : (
					<Text style={styles.remaining}>
						{Math.round(row.remaining)}%<Text style={styles.left}> left</Text>
					</Text>
				)}
			</View>
			<View
				style={styles.track}
				accessible
				accessibilityRole="progressbar"
				accessibilityLabel={`${provider} ${row.name}`}
				accessibilityValue={{
					text:
						row.remaining === undefined
							? row.status
							: `${Math.round(row.remaining)} percent remaining${SEVERITY_TEXT[row.severity]}`,
				}}
			>
				{row.remaining !== undefined ? (
					<View
						style={[styles.fill, { width: `${row.remaining}%`, backgroundColor: barColor(row.severity) }]}
					/>
				) : null}
			</View>
			<Text style={styles.detail}>{row.detail}</Text>
			{row.resetsAt ? (
				<Text style={styles.detail}>
					{row.expired ? "Reset" : `Resets in ${humanDuration(Math.max(0, row.resetsAt.getTime() - now.getTime()))}`}{" "}
					· {time(row.resetsAt)}
				</Text>
			) : null}
		</View>
	);
}

/**
 * Your AI spend against your budget, as the web's sidebar shows it. Hidden
 * without a budget, or when the deployment has no AI Gateway.
 */
function AISpend() {
	const client = useClient();
	const spend = useQuery({
		queryKey: ["ai-spend"],
		queryFn: ({ signal }) => getMyAISpend(client, signal),
		refetchInterval: 60_000,
		retry: false,
	});
	const budget = spend.data?.effective_budget;
	// The web hides the section on an error too (for example AI Gateway off).
	if (!spend.data || !budget || spend.isError) return null;
	const used = spend.data.current_spend_micros;
	const limit = budget.spend_limit_micros;
	const exceeded = used >= limit;
	const percentLeft = limit > 0 ? Math.max(0, 100 - (used / limit) * 100) : 0;
	const severity: Severity = exceeded ? "exceeded" : used / limit >= 0.85 ? "warning" : "normal";
	return (
		<View style={styles.section}>
			<View style={styles.sectionHeader}>
				<Text style={styles.sectionTitle}>AI spend</Text>
				<Text style={styles.detail}>
					This period: {time(spend.data.period_start)} to {time(spend.data.period_end)}
				</Text>
			</View>
			<View style={styles.window}>
				<View style={styles.windowTop}>
					<Text style={styles.windowName}>
						{formatCostMicros(used)} of {formatCostMicros(limit)} used
					</Text>
					{exceeded ? <Text style={[styles.windowStatus, { color: colors.danger }]}>Limit exceeded</Text> : null}
				</View>
				<View
					style={styles.track}
					accessible
					accessibilityRole="progressbar"
					accessibilityLabel="AI spend"
					accessibilityValue={{ text: `${Math.round(percentLeft)} percent of the budget left${SEVERITY_TEXT[severity]}` }}
				>
					<View style={[styles.fill, { width: `${percentLeft}%`, backgroundColor: barColor(severity) }]} />
				</View>
				<Text style={styles.detail}>
					{budget.limit_source === "user_override" ? "Your own limit." : "Your group's limit."}
				</Text>
			</View>
		</View>
	);
}

function Provider({ report, now }: { report: ChatHarnessRateLimits; now: Date }) {
	const name = report.display_name || report.harness_slug;
	return (
		<View style={styles.section}>
			<View style={styles.sectionHeader}>
				<Text style={styles.sectionTitle}>{name}</Text>
				<Text style={styles.detail}>Last reported {time(report.observed_at)}</Text>
			</View>
			{report.limits.map((limit) => (
				<LimitWindow key={limit.id} row={limitRow(limit, now)} provider={name} now={now} />
			))}
		</View>
	);
}

/**
 * The subscription limits of the user's harnesses (for example a 5-hour
 * and a weekly window). Coder updates them after each harness chat turn;
 * Refresh reads them again in a running workspace that offers the harness.
 */
export function UsageScreen() {
	const client = useClient();
	const queryClient = useQueryClient();
	const layout = useLayoutClass();
	const [results, setResults] = useState<string[]>([]);
	const reports = useQuery({
		queryKey: rateLimitsKey,
		queryFn: ({ signal }) => getHarnessRateLimits(client, signal),
		refetchInterval: 60_000,
	});

	const refresh = useMutation({
		mutationFn: async (): Promise<string[]> => {
			const { workspaces } = await listWorkspaces(client);
			const running = workspaces.filter((w) => w.latest_build.status === "running");
			if (running.length === 0) return ["No workspace is running. Start one that offers a harness, then refresh."];
			const lines: string[] = [];
			// Every running workspace that offers each harness without an error,
			// in list order: a refresh tries the next one when one cannot read.
			const sources = new Map<string, { name: string; workspaces: { id: string; name: string }[] }>();
			const failed = new Map<string, { name: string; errors: string[] }>();
			const lists = await Promise.allSettled(running.map((w) => getChatHarnesses(client, w.id)));
			lists.forEach((list, i) => {
				if (list.status !== "fulfilled") {
					const why = list.reason instanceof Error ? list.reason.message : "unknown error";
					lines.push(`${running[i].name}: its harnesses did not load (${why}).`);
					return;
				}
				for (const h of list.value) {
					if (h.error) {
						// Kept for the result: for example a harness that is not signed in.
						const errs = failed.get(h.slug) ?? { name: h.display_name || h.slug, errors: [] };
						errs.errors.push(`${running[i].name}: ${h.error}`);
						failed.set(h.slug, errs);
						continue;
					}
					const entry = sources.get(h.slug) ?? { name: h.display_name || h.slug, workspaces: [] };
					entry.workspaces.push({ id: running[i].id, name: running[i].name });
					sources.set(h.slug, entry);
				}
			});
			// A harness that no workspace can run says why.
			for (const [slug, f] of failed) {
				if (!sources.has(slug)) lines.push(`${f.name}: not updated (${f.errors.join("; ")}).`);
			}
			if (sources.size === 0 && lines.length === 0) {
				return ["No running workspace offers a harness that can start."];
			}
			const refreshOne = async (slug: string, source: { name: string; workspaces: { id: string; name: string }[] }) => {
				const problems: string[] = [];
				let unsupported = false;
				for (const w of source.workspaces) {
					try {
						const r = await refreshHarnessRateLimits(client, { workspace_id: w.id, harness_slug: slug });
						if (!r.unsupported) return `${source.name}: updated from ${w.name}.`;
						unsupported = true;
					} catch (err) {
						problems.push(`${w.name}: ${err instanceof Error ? err.message : "the read failed"}`);
					}
				}
				if (problems.length > 0) {
					return `${source.name}: not updated (${problems.join("; ")}). The saved reading has not been replaced.`;
				}
				return unsupported
					? `${source.name}: a separate limits read is not supported. Showing any saved reading.`
					: `${source.name}: not updated.`;
			};
			const results = await Promise.all([...sources].map(([slug, source]) => refreshOne(slug, source)));
			return [...results, ...lines];
		},
		onSuccess: setResults,
		onError: (err) => setResults([err instanceof Error ? err.message : "The refresh failed."]),
		onSettled: () => void queryClient.invalidateQueries({ queryKey: rateLimitsKey }),
	});

	// A clock of its own (as the web page), so a window that resets between
	// polls stops showing its old reading.
	const [now, setNow] = useState(() => new Date());
	useEffect(() => {
		const timer = setInterval(() => setNow(new Date()), 30_000);
		return () => clearInterval(timer);
	}, []);
	const latest = latestRateLimits(reports.data ?? []).filter((r) => r.limits.length > 0);

	return (
		<ColumnSafeArea edges={["top", "left", "right", "bottom"]} style={styles.root}>
			<View style={[styles.header, layout === "regular" && styles.headerRegular]}>
				<BackButton />
				<View style={styles.headerText}>
					<Text style={styles.title} accessibilityRole="header">
						Usage
					</Text>
					<Text style={styles.subtitle}>Subscription limits of your coding agents</Text>
				</View>
				<Pressable
					onPress={() => refresh.mutate()}
					disabled={refresh.isPending}
					style={({ pressed }) => [styles.button, pressed && styles.pressed]}
					accessibilityRole="button"
					accessibilityHint="Reads the limits again in a running workspace"
				>
					{refresh.isPending ? <ActivityIndicator /> : <Text style={styles.link}>Refresh</Text>}
				</Pressable>
			</View>
			<ScrollView
				contentContainerStyle={[styles.content, layout === "regular" && styles.contentRegular]}
				refreshControl={
					<RefreshControl refreshing={reports.isRefetching} onRefresh={() => void reports.refetch()} />
				}
			>
				{results.length > 0 ? (
					<View style={styles.results} accessibilityLiveRegion="polite">
						{results.map((r) => (
							<Text key={r} style={styles.detail}>
								{r}
							</Text>
						))}
					</View>
				) : null}
				<AISpend />
				{reports.isLoading ? <ActivityIndicator style={styles.spinner} /> : null}
				{reports.error ? (
					<Text style={styles.error}>The limits did not load: {(reports.error as Error).message}</Text>
				) : null}
				{reports.data && latest.length === 0 ? (
					<Text style={styles.empty}>
						No limits reported yet. Coder reads them from your harness subscription after each harness chat
						turn.
					</Text>
				) : null}
				{latest.map((report) => (
					<Provider key={report.harness_slug} report={report} now={now} />
				))}
			</ScrollView>
		</ColumnSafeArea>
	);
}

const styles = StyleSheet.create({
	root: { flex: 1, backgroundColor: colors.groupedBackground },
	header: {
		flexDirection: "row",
		alignItems: "center",
		gap: space.md,
		paddingHorizontal: space.lg,
		paddingVertical: space.sm,
		borderBottomWidth: StyleSheet.hairlineWidth,
		borderBottomColor: colors.separator,
		backgroundColor: colors.background,
	},
	headerRegular: { paddingHorizontal: space.xl },
	headerText: { flex: 1, gap: 2 },
	title: { fontSize: 20, fontWeight: "700", color: colors.label },
	subtitle: { fontSize: 13, color: colors.secondaryLabel },
	button: { minHeight: 44, minWidth: 44, justifyContent: "center", alignItems: "center" },
	pressed: { opacity: 0.6 },
	link: { color: colors.tint, fontSize: 16 },
	content: { padding: space.lg, gap: space.lg },
	contentRegular: { width: "100%", maxWidth: 760, alignSelf: "center" },
	results: { gap: space.xs, padding: space.md, borderRadius: 10, backgroundColor: colors.card },
	spinner: { marginTop: space.xl },
	error: { fontSize: 15, color: colors.danger },
	empty: { fontSize: 15, color: colors.secondaryLabel, textAlign: "center", padding: space.xl },
	section: { borderRadius: 12, backgroundColor: colors.card, overflow: "hidden" },
	sectionHeader: { padding: space.md, gap: 2, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.separator },
	sectionTitle: { fontSize: 17, fontWeight: "600", color: colors.label },
	window: { padding: space.md, gap: space.xs, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.separator },
	windowTop: { flexDirection: "row", alignItems: "baseline", justifyContent: "space-between", gap: space.sm },
	windowName: { fontSize: 15, fontWeight: "600", color: colors.label },
	windowStatus: { fontSize: 15, color: colors.secondaryLabel },
	remaining: { fontSize: 28, fontWeight: "600", color: colors.label, fontVariant: ["tabular-nums"] },
	left: { fontSize: 14, fontWeight: "400", color: colors.secondaryLabel },
	track: { height: 10, borderRadius: 5, backgroundColor: colors.tertiaryFill, overflow: "hidden", marginVertical: space.xs },
	fill: { height: "100%", borderRadius: 5 },
	detail: { fontSize: 13, color: colors.secondaryLabel },
});
