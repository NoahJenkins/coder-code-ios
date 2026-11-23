import { useGlobalSearchParams, usePathname } from "expo-router";
import { useMemo } from "react";
import { ActivityIndicator, FlatList, Pressable, RefreshControl, Text, View } from "react-native";

import type { Workspace } from "@/api/typesGenerated";
import { useSplit } from "@/layout/split";
import { workspaceAgents, workspaceStatus } from "@/workspace/model";
import { useWorkspaces } from "@/workspace/useWorkspaces";

import { listStyles as styles, relativeTime } from "./ChatList";
import { ToneBadge } from "./WorkspaceStatusBadge";

function WorkspaceRow({
	workspace,
	selected,
	onPress,
}: {
	workspace: Workspace;
	selected: boolean;
	onPress: () => void;
}) {
	const status = workspaceStatus(workspace);
	const agents = workspaceAgents(workspace);
	// An agent that is still connecting or starting is not unhealthy yet.
	const settling = agents.some(
		(a) => a.status === "connecting" || a.lifecycle_state === "created" || a.lifecycle_state === "starting",
	);
	const unhealthy =
		workspace.latest_build.status === "running" && !workspace.health.healthy && agents.length > 0 && !settling;
	return (
		<Pressable
			onPress={onPress}
			style={({ pressed }) => [styles.row, { paddingLeft: 24 }, selected && styles.rowSelected, pressed && styles.rowPressed]}
			accessibilityRole="button"
			accessibilityState={{ selected }}
			accessibilityLabel={`${workspace.name}, ${status.label}`}
		>
			<View style={styles.rowBody}>
				<View style={styles.rowTop}>
					<Text style={styles.rowTitle} numberOfLines={1}>
						{workspace.name}
					</Text>
					<Text style={styles.rowTime}>{relativeTime(workspace.last_used_at)}</Text>
				</View>
				<Text style={styles.rowSubtitle} numberOfLines={1}>
					{workspace.template_display_name || workspace.template_name}
				</Text>
				<View style={styles.rowMeta}>
					<ToneBadge {...status} />
					{workspace.outdated ? (
						<View style={styles.pill}>
							<Text style={styles.pillText}>Update available</Text>
						</View>
					) : null}
					{unhealthy ? (
						<View style={styles.pill}>
							<Text style={styles.pillText}>Unhealthy</Text>
						</View>
					) : null}
				</View>
			</View>
		</Pressable>
	);
}

/** The workspace rows of the first column, filtered by the search text. */
export function WorkspaceListBody({ search }: { search: string }) {
	const { data, isLoading, error, refetch, isRefetching } = useWorkspaces();
	const { openWorkspace } = useSplit();
	const pathname = usePathname();
	const params = useGlobalSearchParams<{ id?: string }>();
	const selectedId = pathname.startsWith("/workspaces/") ? params.id : undefined;

	const workspaces = useMemo(() => {
		const q = search.trim().toLowerCase();
		return (data?.workspaces ?? []).filter(
			(w) =>
				!q ||
				w.name.toLowerCase().includes(q) ||
				(w.template_display_name || w.template_name).toLowerCase().includes(q),
		);
	}, [data, search]);

	if (isLoading) return <ActivityIndicator style={styles.center} />;
	if (error) {
		return (
			<View style={styles.center}>
				<Text style={styles.errorText}>{(error as Error).message}</Text>
				<Pressable onPress={() => void refetch()} style={styles.retry}>
					<Text style={styles.link}>Try again</Text>
				</Pressable>
			</View>
		);
	}
	return (
		<FlatList
			data={workspaces}
			keyExtractor={(w) => w.id}
			renderItem={({ item }) => (
				<WorkspaceRow workspace={item} selected={item.id === selectedId} onPress={() => openWorkspace(item.id)} />
			)}
			ItemSeparatorComponent={() => <View style={styles.separator} />}
			refreshControl={<RefreshControl refreshing={isRefetching} onRefresh={() => void refetch()} />}
			contentInsetAdjustmentBehavior="automatic"
			keyboardDismissMode="on-drag"
			ListEmptyComponent={
				<Text style={styles.empty}>
					{search ? "No workspaces match your search." : "No workspaces yet. Tap New to create one."}
				</Text>
			}
		/>
	);
}
