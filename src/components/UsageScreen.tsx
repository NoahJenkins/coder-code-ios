import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { ActivityIndicator, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from "react-native";

import { getChatHarnesses, getHarnessRateLimits, refreshHarnessRateLimits } from "@/api/chats";
import type { ChatHarnessRateLimits } from "@/api/typesGenerated";
import { listWorkspaces } from "@/api/workspaces";
import { useClient } from "@/auth/session";
import { humanDuration, latestRateLimits, type LimitRow, limitRow, type Severity } from "@/chat/usage";
import { ColumnSafeArea } from "@/layout/ColumnSafeArea";
import { useLayoutClass } from "@/layout/useLayoutClass";
import { colors, space } from "@/theme";

const rateLimitsKey = ["harness-rate-limits"] as const;

const time = (d: Date | string) =>
	new Date(d).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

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
				accessibilityValue={
					row.remaining === undefined ? { text: row.status } : { min: 0, max: 100, now: Math.round(row.remaining) }
				}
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
			// The first running workspace that offers each harness without an error.
			const where = new Map<string, { workspaceId: string; workspace: string; name: string }>();
			const lists = await Promise.allSettled(running.map((w) => getChatHarnesses(client, w.id)));
			lists.forEach((list, i) => {
				if (list.status !== "fulfilled") return;
				for (const h of list.value) {
					if (h.error || where.has(h.slug)) continue;
					where.set(h.slug, { workspaceId: running[i].id, workspace: running[i].name, name: h.display_name || h.slug });
				}
			});
			if (where.size === 0) return ["No running workspace offers a harness. Start one, then refresh."];
			const done = await Promise.allSettled(
				[...where].map(([slug, w]) => refreshHarnessRateLimits(client, { workspace_id: w.workspaceId, harness_slug: slug })),
			);
			return [...where.values()].map((w, i) => {
				const r = done[i];
				if (r.status === "rejected") {
					const message = r.reason instanceof Error ? r.reason.message : "The read failed.";
					return `${w.name}: ${message} The saved reading has not been replaced.`;
				}
				return r.value.unsupported
					? `${w.name}: a separate limits read is not supported. Showing any saved reading.`
					: `${w.name}: updated from ${w.workspace}.`;
			});
		},
		onSuccess: setResults,
		onError: (err) => setResults([err instanceof Error ? err.message : "The refresh failed."]),
		onSettled: () => void queryClient.invalidateQueries({ queryKey: rateLimitsKey }),
	});

	const now = new Date();
	const latest = latestRateLimits(reports.data ?? []).filter((r) => r.limits.length > 0);

	return (
		<ColumnSafeArea edges={["top", "left", "right", "bottom"]} style={styles.root}>
			<View style={[styles.header, layout === "regular" && styles.headerRegular]}>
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
