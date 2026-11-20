import { useGlobalSearchParams } from "expo-router";
import { useMemo, useState } from "react";
import {
	ActivityIndicator,
	FlatList,
	Pressable,
	RefreshControl,
	StyleSheet,
	Text,
	TextInput,
	View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import type { Chat } from "@/api/typesGenerated";
import { useClient, useSession } from "@/auth/session";
import { useChats } from "@/chat/useChats";
import { useSplit } from "@/layout/split";
import { unregisterPush } from "@/push/push";
import { colors, space } from "@/theme";

import { NewChatSheet } from "./NewChatSheet";
import { StatusBadge } from "./StatusBadge";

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

function ChatRow({ chat, selected, onPress }: { chat: Chat; selected: boolean; onPress: () => void }) {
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
			<View style={styles.unreadColumn}>
				{chat.has_unread ? <View style={styles.unreadDot} /> : null}
			</View>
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

/** The first column: all active chats, newest first. */
export function ChatList() {
	const { data, isLoading, error, refetch, isRefetching } = useChats();
	const { openChat } = useSplit();
	const { state, signOut } = useSession();
	const client = useClient();
	const params = useGlobalSearchParams<{ id?: string }>();
	const [query, setQuery] = useState("");
	const [composing, setComposing] = useState(false);

	const chats = useMemo(() => {
		const q = query.trim().toLowerCase();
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
	}, [data, query]);

	const user = state.status === "signedIn" ? state.user : null;

	return (
		<SafeAreaView edges={["top", "left"]} style={styles.root}>
			<View style={styles.header}>
				<View style={styles.titleRow}>
					<Text style={styles.title} accessibilityRole="header">
						Chats
					</Text>
					<Pressable
						onPress={() => setComposing(true)}
						style={({ pressed }) => [styles.newButton, pressed && styles.rowPressed]}
						accessibilityRole="button"
						accessibilityLabel="New chat"
						hitSlop={8}
					>
						<Text style={styles.newButtonText}>New</Text>
					</Pressable>
				</View>
				<TextInput
					style={styles.search}
					value={query}
					onChangeText={setQuery}
					placeholder="Search"
					placeholderTextColor={colors.tertiaryLabel}
					clearButtonMode="while-editing"
					autoCorrect={false}
					accessibilityLabel="Search chats"
				/>
			</View>
			{isLoading ? (
				<ActivityIndicator style={styles.center} />
			) : error ? (
				<View style={styles.center}>
					<Text style={styles.errorText}>{(error as Error).message}</Text>
					<Pressable onPress={() => void refetch()} style={styles.retry}>
						<Text style={styles.link}>Try again</Text>
					</Pressable>
				</View>
			) : (
				<FlatList
					data={chats}
					keyExtractor={(c) => c.id}
					renderItem={({ item }) => (
						<ChatRow chat={item} selected={item.id === params.id} onPress={() => openChat(item.id)} />
					)}
					ItemSeparatorComponent={() => <View style={styles.separator} />}
					refreshControl={<RefreshControl refreshing={isRefetching} onRefresh={() => void refetch()} />}
					contentInsetAdjustmentBehavior="automatic"
					ListEmptyComponent={
						<Text style={styles.empty}>
							{query ? "No chats match your search." : "No chats yet. Tap New to start one."}
						</Text>
					}
				/>
			)}
			<NewChatSheet visible={composing} onClose={() => setComposing(false)} />
			<View style={styles.footer}>
				<Text style={styles.footerText} numberOfLines={1}>
					{user ? `${user.username} · ` : ""}
					{state.status === "signedIn" ? new URL(state.baseURL).host : ""}
				</Text>
				<Pressable
					onPress={() => void unregisterPush(client).finally(() => void signOut())}
					accessibilityRole="button"
					hitSlop={8}
				>
					<Text style={styles.link}>Sign out</Text>
				</Pressable>
			</View>
		</SafeAreaView>
	);
}

const styles = StyleSheet.create({
	root: { flex: 1, backgroundColor: colors.background },
	header: { paddingHorizontal: space.lg, paddingTop: space.sm, paddingBottom: space.sm, gap: space.sm },
	titleRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
	title: { fontSize: 28, fontWeight: "700", color: colors.label },
	newButton: { paddingHorizontal: space.md, minHeight: 36, borderRadius: 18, justifyContent: "center", backgroundColor: colors.tertiaryFill },
	newButtonText: { fontSize: 15, fontWeight: "600", color: colors.tint },
	search: {
		fontSize: 17,
		paddingHorizontal: space.md,
		paddingVertical: space.sm,
		borderRadius: 10,
		backgroundColor: colors.tertiaryFill,
		color: colors.label,
	},
	row: { flexDirection: "row", paddingVertical: space.md, paddingRight: space.lg, minHeight: 64 },
	rowSelected: { backgroundColor: colors.fill },
	rowPressed: { backgroundColor: colors.tertiaryFill },
	unreadColumn: { width: 24, alignItems: "center", paddingTop: 7 },
	unreadDot: { width: 9, height: 9, borderRadius: 5, backgroundColor: colors.tint },
	rowBody: { flex: 1, gap: 3 },
	rowTop: { flexDirection: "row", alignItems: "baseline", gap: space.sm },
	rowTitle: { flex: 1, fontSize: 17, fontWeight: "600", color: colors.label },
	rowTime: { fontSize: 14, color: colors.secondaryLabel, fontVariant: ["tabular-nums"] },
	rowSubtitle: { fontSize: 15, color: colors.secondaryLabel },
	rowMeta: { flexDirection: "row", alignItems: "center", gap: space.sm, marginTop: 2 },
	pill: { paddingHorizontal: 6, paddingVertical: 1, borderRadius: 6, backgroundColor: colors.fill },
	pillText: { fontSize: 12, fontWeight: "600", color: colors.secondaryLabel },
	separator: { height: StyleSheet.hairlineWidth, backgroundColor: colors.separator, marginLeft: 24 },
	center: { flex: 1, alignItems: "center", justifyContent: "center", padding: space.xl, gap: space.sm },
	errorText: { color: colors.danger, fontSize: 15, textAlign: "center" },
	retry: { padding: space.sm },
	link: { color: colors.tint, fontSize: 15 },
	empty: { padding: space.xl, textAlign: "center", color: colors.secondaryLabel, fontSize: 15 },
	footer: {
		flexDirection: "row",
		alignItems: "center",
		gap: space.sm,
		paddingHorizontal: space.lg,
		paddingVertical: space.md,
		borderTopWidth: StyleSheet.hairlineWidth,
		borderTopColor: colors.separator,
	},
	footerText: { flex: 1, fontSize: 13, color: colors.secondaryLabel },
});
