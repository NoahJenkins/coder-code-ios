import { useGlobalSearchParams, usePathname } from "expo-router";
import { useMemo } from "react";
import {
	ActivityIndicator,
	FlatList,
	Pressable,
	RefreshControl,
	StyleSheet,
	Text,
	View,
} from "react-native";

import { useAgentAvatars } from "@/agentAvatars";
import type { Chat } from "@/api/typesGenerated";
import { useSession } from "@/auth/session";
import { useChats } from "@/chat/useChats";
import { useSplit } from "@/layout/split";
import { colors, space } from "@/theme";

import { AgentAvatar } from "./AgentAvatar";
import { StatusBadge, statusLabel } from "./StatusBadge";

export const relativeTime = (iso: string, now = Date.now()): string => {
	const seconds = Math.max(0, Math.round((now - new Date(iso).getTime()) / 1000));
	if (seconds < 60) return "now";
	const minutes = Math.round(seconds / 60);
	if (minutes < 60) return `${minutes}m`;
	const hours = Math.round(minutes / 60);
	if (hours < 24) return `${hours}h`;
	const days = Math.round(hours / 24);
	if (days < 7) return `${days}d`;
	return new Date(iso).toLocaleDateString();
};

/** Chats that need the user come first: needs input, error, then running. */
const ATTENTION: Partial<Record<Chat["status"], number>> = {
	requires_action: 0,
	error: 1,
	running: 2,
	interrupting: 2,
};

function ChatRow({
	chat,
	selected,
	avatars,
	onPress,
}: {
	chat: Chat;
	selected: boolean;
	avatars: boolean;
	onPress: () => void;
}) {
	const subtitle = chat.last_turn_summary || chat.summary || "";
	return (
		<Pressable
			onPress={onPress}
			style={({ pressed }) => [
				styles.row,
				selected && styles.rowSelected,
				pressed && styles.rowPressed,
			]}
			accessibilityRole="button"
			accessibilityState={{ selected }}
			accessibilityLabel={chat.title}
		>
			{avatars ? (
				<View style={styles.avatarColumn}>
					<AgentAvatar chatId={chat.id} status={chat.status} label={statusLabel(chat.status)} />
					{chat.has_unread ? <View style={[styles.unreadDot, styles.avatarUnread]} /> : null}
				</View>
			) : (
				<View style={styles.unreadColumn}>
					{chat.has_unread ? <View style={styles.unreadDot} /> : null}
				</View>
			)}
			<View style={styles.rowBody}>
				<View style={styles.rowTop}>
					<Text style={styles.rowTitle} numberOfLines={1}>
						{chat.title || "Untitled chat"}
					</Text>
					<Text style={styles.rowTime}>{relativeTime(chat.updated_at)}</Text>
				</View>
				{subtitle ? (
					<Text style={styles.rowSubtitle} numberOfLines={2}>
						{subtitle}
					</Text>
				) : null}
				<View style={styles.rowMeta}>
					<StatusBadge status={chat.status} />
					{chat.harness ? (
						<View style={styles.pill}>
							<Text style={styles.pillText}>{chat.harness.slug}</Text>
						</View>
					) : null}
					{chat.diff_status?.url ? (
						<View style={styles.pill}>
							<Text style={styles.pillText}>PR</Text>
						</View>
					) : null}
				</View>
			</View>
		</Pressable>
	);
}

/** The chat rows of the first column, filtered by the search text. */
export function ChatListBody({ search }: { search: string }) {
	const { data, isLoading, error, refetch, isRefetching } = useChats();
	const { openChat } = useSplit();
	const { state } = useSession();
	const avatars = useAgentAvatars(state.status === "signedIn" ? state.user?.id : undefined).on;
	const pathname = usePathname();
	const params = useGlobalSearchParams<{ id?: string }>();
	const selectedId = pathname.startsWith("/chats/") ? params.id : undefined;

	const chats = useMemo(() => {
		const q = search.trim().toLowerCase();
		const list = (data ?? []).filter((c) => !q || c.title.toLowerCase().includes(q));
		// Keep the server order, but lift chats that need attention.
		return list
			.map((chat, index) => ({ chat, index }))
			.sort((a, b) => {
				const pa = ATTENTION[a.chat.status] ?? 9;
				const pb = ATTENTION[b.chat.status] ?? 9;
				return pa - pb || a.index - b.index;
			})
			.map(({ chat }) => chat);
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
			data={chats}
			keyExtractor={(c) => c.id}
			renderItem={({ item }) => (
				<ChatRow
					chat={item}
					selected={item.id === selectedId}
					avatars={avatars}
					onPress={() => openChat(item.id)}
				/>
			)}
			ItemSeparatorComponent={() => <View style={[styles.separator, avatars && styles.avatarSeparator]} />}
			refreshControl={<RefreshControl refreshing={isRefetching} onRefresh={() => void refetch()} />}
			contentInsetAdjustmentBehavior="automatic"
			keyboardDismissMode="on-drag"
			ListEmptyComponent={
				<Text style={styles.empty}>
					{search ? "No chats match your search." : "No chats yet. Tap New to start one."}
				</Text>
			}
		/>
	);
}

export const listStyles = StyleSheet.create({
	row: { flexDirection: "row", paddingVertical: space.md, paddingRight: space.lg, minHeight: 64 },
	rowSelected: { backgroundColor: colors.fill },
	rowPressed: { backgroundColor: colors.tertiaryFill },
	rowBody: { flex: 1, gap: 3 },
	rowTop: { flexDirection: "row", alignItems: "baseline", gap: space.sm },
	rowTitle: { flex: 1, fontSize: 17, fontWeight: "600", color: colors.label },
	rowTime: { fontSize: 14, color: colors.secondaryLabel, fontVariant: ["tabular-nums"] },
	rowSubtitle: { fontSize: 15, color: colors.secondaryLabel },
	rowMeta: { flexDirection: "row", alignItems: "center", gap: space.sm, marginTop: 2, flexWrap: "wrap" },
	pill: { paddingHorizontal: 6, paddingVertical: 1, borderRadius: 6, backgroundColor: colors.fill },
	pillText: { fontSize: 12, fontWeight: "600", color: colors.secondaryLabel },
	separator: { height: StyleSheet.hairlineWidth, backgroundColor: colors.separator, marginLeft: 24 },
	center: { flex: 1, alignItems: "center", justifyContent: "center", padding: space.xl, gap: space.sm },
	errorText: { color: colors.danger, fontSize: 15, textAlign: "center" },
	retry: { padding: space.sm },
	link: { color: colors.tint, fontSize: 15 },
	empty: { padding: space.xl, textAlign: "center", color: colors.secondaryLabel, fontSize: 15 },
});

const styles = StyleSheet.create({
	...listStyles,
	unreadColumn: { width: 24, alignItems: "center", paddingTop: 7 },
	unreadDot: { width: 9, height: 9, borderRadius: 5, backgroundColor: colors.tint },
	avatarColumn: { width: 64, alignItems: "center", paddingTop: 2 },
	avatarUnread: { position: "absolute", top: 0, left: 6 },
	avatarSeparator: { marginLeft: 64 },
});
