import { useGlobalSearchParams, usePathname } from "expo-router";
import { SymbolView } from "expo-symbols";
import { useEffect, useMemo, useRef, useState } from "react";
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
import { activeFilterCount, type ChatFilters } from "@/chat/chatList";
import { useChatActions } from "@/chat/useChatActions";
import { useChatList } from "@/chat/useChats";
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
	onLongPress,
}: {
	chat: Chat;
	selected: boolean;
	avatars: boolean;
	onPress: () => void;
	onLongPress: () => void;
}) {
	const subtitle = chat.last_turn_summary || chat.summary || "";
	return (
		<Pressable
			onPress={onPress}
			onLongPress={onLongPress}
			style={({ pressed }) => [
				styles.row,
				selected && styles.rowSelected,
				pressed && styles.rowPressed,
			]}
			accessibilityRole="button"
			accessibilityState={{ selected }}
			accessibilityLabel={chat.title}
			accessibilityActions={[{ name: "longpress", label: "Chat actions" }]}
			onAccessibilityAction={(e) => {
				if (e.nativeEvent.actionName === "longpress") onLongPress();
			}}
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
					{chat.pin_order > 0 ? (
						<SymbolView name="pin.fill" size={12} tintColor={colors.secondaryLabel} accessibilityLabel="Pinned" />
					) : null}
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

/** The text after the user stops typing for `ms`. */
const useDebounced = (value: string, ms: number) => {
	const [debounced, setDebounced] = useState(value);
	useEffect(() => {
		const timer = setTimeout(() => setDebounced(value), ms);
		return () => clearTimeout(timer);
	}, [value, ms]);
	return debounced;
};

/** The chat rows of the first column: server search and filters, 50 at a time. */
export function ChatListBody({ search, filters }: { search: string; filters: ChatFilters }) {
	const query = useDebounced(search, 500);
	const { chats: data, isLoading, error, refetch, isRefetching, fetchNextPage, hasNextPage, isFetchingNextPage } =
		useChatList(filters, query);
	const { openChat, showList } = useSplit();
	const { state } = useSession();
	const avatars = useAgentAvatars(state.status === "signedIn" ? state.user?.id : undefined).on;
	const pathname = usePathname();
	const params = useGlobalSearchParams<{ id?: string }>();
	const selectedId = pathname.startsWith("/chats/") ? params.id : undefined;
	// The open chat now, not when the menu opened: the user can switch meanwhile.
	const openIdRef = useRef(selectedId);
	useEffect(() => {
		openIdRef.current = selectedId;
	}, [selectedId]);
	const { showMenu } = useChatActions((chat) => {
		// An archived chat leaves the list: close it when it is still open.
		if (chat.id === openIdRef.current && !filters.archived) showList();
	});
	const chats = useMemo(() => {
		// The web also hides read chats at once in the unread view.
		const list = filters.unreadOnly ? data.filter((c) => c.has_unread) : data;
		// Keep pinned chats on top; among the others, lift chats that need attention.
		return list
			.map((chat, index) => ({ chat, index }))
			.sort((a, b) => {
				const pinA = a.chat.pin_order > 0 ? 0 : 1;
				const pinB = b.chat.pin_order > 0 ? 0 : 1;
				if (pinA !== pinB || pinA === 0) return pinA - pinB || a.index - b.index;
				const pa = ATTENTION[a.chat.status] ?? 9;
				const pb = ATTENTION[b.chat.status] ?? 9;
				return pa - pb || a.index - b.index;
			})
			.map(({ chat }) => chat);
	}, [data, filters.unreadOnly]);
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
					onLongPress={() => showMenu(item)}
				/>
			)}
			ItemSeparatorComponent={() => <View style={[styles.separator, avatars && styles.avatarSeparator]} />}
			refreshControl={<RefreshControl refreshing={isRefetching} onRefresh={() => void refetch()} />}
			contentInsetAdjustmentBehavior="automatic"
			keyboardDismissMode="on-drag"
			onEndReached={() => {
				if (hasNextPage && !isFetchingNextPage) void fetchNextPage();
			}}
			onEndReachedThreshold={0.5}
			ListFooterComponent={isFetchingNextPage ? <ActivityIndicator style={styles.more} /> : undefined}
			ListEmptyComponent={
				<Text style={styles.empty}>
					{search || activeFilterCount(filters) > 0
						? filters.archived
							? "No archived chats match."
							: "No chats match your search or filters."
						: "No chats yet. Tap New to start one."}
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
	more: { margin: space.lg },
	...listStyles,
	unreadColumn: { width: 24, alignItems: "center", paddingTop: 7 },
	unreadDot: { width: 9, height: 9, borderRadius: 5, backgroundColor: colors.tint },
	avatarColumn: { width: 64, alignItems: "center", paddingTop: 2 },
	avatarUnread: { position: "absolute", top: 0, left: 6 },
	avatarSeparator: { marginLeft: 64 },
});
