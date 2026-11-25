import { Image } from "expo-image";
import { router } from "expo-router";
import { SymbolView } from "expo-symbols";
import { useState } from "react";
import { ActivityIndicator, FlatList, Linking, Pressable, StyleSheet, Text, View } from "react-native";

import type { InboxNotification } from "@/api/typesGenerated";
import { getWorkspaceByName } from "@/api/workspaces";
import { useClient } from "@/auth/session";
import { ColumnSafeArea } from "@/layout/ColumnSafeArea";
import { useSplit } from "@/layout/split";
import { useLayoutClass } from "@/layout/useLayoutClass";
import { inboxSymbol, inboxTarget } from "@/notifications/inboxLogic";
import { useInbox } from "@/notifications/useInbox";
import { colors, space } from "@/theme";

import { BackButton } from "./BackButton";
import { MarkdownText } from "./Blocks";
import { relativeTime } from "./ChatList";

function Item({
	item,
	onAction,
	onRead,
}: {
	item: InboxNotification;
	onAction: (url: string) => void;
	onRead: () => void;
}) {
	const symbol = inboxSymbol(item.icon);
	const unread = !item.read_at;
	return (
		<View style={styles.item}>
			<View style={styles.icon}>
				{symbol ? (
					<SymbolView name={symbol as never} size={22} tintColor={colors.secondaryLabel} />
				) : (
					<Image source={{ uri: item.icon }} style={styles.iconImage} accessibilityIgnoresInvertColors />
				)}
			</View>
			<View style={styles.body}>
				<MarkdownText text={item.content} />
				{(item.actions ?? []).length > 0 ? (
					<View style={styles.actions}>
						{(item.actions ?? []).map((a) => (
							<Pressable
								key={`${a.label}-${a.url}`}
								onPress={() => onAction(a.url)}
								style={({ pressed }) => [styles.action, pressed && styles.pressed]}
								accessibilityRole="button"
							>
								<Text style={styles.actionText}>{a.label}</Text>
							</Pressable>
						))}
					</View>
				) : null}
				<Text style={styles.time}>{relativeTime(item.created_at)}</Text>
			</View>
			{unread ? (
				<Pressable onPress={onRead} hitSlop={10} accessibilityRole="button" accessibilityLabel="Mark as read">
					<View style={styles.dot} />
				</Pressable>
			) : null}
		</View>
	);
}

/** The web's notifications inbox: workspace, template, and account events. */
export function InboxScreen() {
	const client = useClient();
	const layout = useLayoutClass();
	const { openChat, openWorkspace } = useSplit();
	const { query, loadMore, loadingMore, markRead, markAllRead, error } = useInbox();
	const [opening, setOpening] = useState<string | null>(null);
	const data = query.data;

	const open = async (n: InboxNotification, url: string) => {
		void markRead(n);
		const target = inboxTarget(url, client.baseURL);
		if (target.kind === "chat") return openChat(target.id);
		if (target.kind === "workspace") {
			setOpening(n.id);
			try {
				const ws = await getWorkspaceByName(client, target.owner, target.name);
				return openWorkspace(ws.id);
			} catch {
				// Not found here (for example deleted): the web page can say why.
				return void Linking.openURL(new URL(url, client.baseURL).toString()).catch(() => undefined);
			} finally {
				setOpening(null);
			}
		}
		void Linking.openURL(target.url).catch(() => undefined);
	};

	return (
		<ColumnSafeArea edges={["top", "left", "right", "bottom"]} style={styles.root}>
			<View style={[styles.header, layout === "regular" && styles.headerRegular]}>
				<BackButton />
				<View style={styles.headerText}>
					<Text style={styles.title} accessibilityRole="header">
						Inbox
					</Text>
					<Text style={styles.subtitle}>{data ? `${data.unread} unread` : " "}</Text>
				</View>
				<Pressable
					onPress={() => void markAllRead()}
					disabled={!data || data.unread === 0}
					style={({ pressed }) => [styles.headerButton, pressed && styles.pressed]}
					accessibilityRole="button"
				>
					<Text style={[styles.link, (!data || data.unread === 0) && styles.disabled]}>Mark all read</Text>
				</Pressable>
				<Pressable
					onPress={() => router.navigate({ pathname: "/settings/[page]", params: { page: "notifications" } })}
					style={({ pressed }) => [styles.headerButton, pressed && styles.pressed]}
					accessibilityRole="button"
					accessibilityLabel="Notification settings"
				>
					<SymbolView name="gearshape" size={20} tintColor={colors.tint} />
				</Pressable>
			</View>
			{error ? <Text style={styles.error}>{error}</Text> : null}
			{query.isLoading ? <ActivityIndicator style={styles.spinner} /> : null}
			{query.error ? (
				<View style={styles.empty}>
					<Text style={styles.emptyTitle}>The notifications did not load.</Text>
					<Pressable onPress={() => void query.refetch()} accessibilityRole="button">
						<Text style={styles.link}>Try again</Text>
					</Pressable>
				</View>
			) : null}
			{data ? (
				<FlatList
					data={data.items}
					keyExtractor={(n) => n.id}
					contentContainerStyle={[styles.list, layout === "regular" && styles.listRegular]}
					refreshing={query.isRefetching}
					onRefresh={() => void query.refetch()}
					onEndReached={() => void loadMore()}
					onEndReachedThreshold={0.5}
					ItemSeparatorComponent={() => <View style={styles.separator} />}
					renderItem={({ item }) => (
						<View>
							<Item item={item} onAction={(url) => void open(item, url)} onRead={() => void markRead(item)} />
							{opening === item.id ? <ActivityIndicator /> : null}
						</View>
					)}
					ListEmptyComponent={
						<View style={styles.empty}>
							<Text style={styles.emptyTitle}>No notifications</Text>
							<Text style={styles.emptyBody}>New notifications show here.</Text>
						</View>
					}
					ListFooterComponent={loadingMore ? <ActivityIndicator style={styles.spinner} /> : undefined}
				/>
			) : null}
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
	headerText: { flex: 1, gap: 2 },
	title: { fontSize: 20, fontWeight: "700", color: colors.label },
	subtitle: { fontSize: 13, color: colors.secondaryLabel },
	headerButton: { minHeight: 44, minWidth: 44, alignItems: "center", justifyContent: "center" },
	link: { fontSize: 16, color: colors.tint },
	disabled: { opacity: 0.4 },
	pressed: { opacity: 0.6 },
	error: { color: colors.danger, padding: space.md },
	spinner: { margin: space.lg },
	list: { paddingVertical: space.sm },
	listRegular: { width: "100%", maxWidth: 760, alignSelf: "center" },
	separator: { height: StyleSheet.hairlineWidth, backgroundColor: colors.separator, marginLeft: space.lg + 32 + space.md },
	item: { flexDirection: "row", gap: space.md, paddingHorizontal: space.lg, paddingVertical: space.md },
	icon: { width: 32, alignItems: "center", paddingTop: 2 },
	iconImage: { width: 28, height: 28, borderRadius: 6 },
	body: { flex: 1, gap: space.xs },
	actions: { flexDirection: "row", flexWrap: "wrap", gap: space.sm },
	action: {
		minHeight: 36,
		paddingHorizontal: space.md,
		borderRadius: 8,
		borderWidth: StyleSheet.hairlineWidth,
		borderColor: colors.separator,
		justifyContent: "center",
	},
	actionText: { fontSize: 15, color: colors.tint },
	time: { fontSize: 13, color: colors.secondaryLabel },
	dot: { width: 10, height: 10, borderRadius: 5, marginTop: 6, backgroundColor: colors.tint },
	empty: { alignItems: "center", gap: space.sm, padding: space.xl },
	emptyTitle: { fontSize: 17, fontWeight: "600", color: colors.label },
	emptyBody: { fontSize: 15, color: colors.secondaryLabel },
});
