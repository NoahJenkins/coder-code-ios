import { useMemo } from "react";
import {
	ActivityIndicator,
	FlatList,
	KeyboardAvoidingView,
	Pressable,
	StyleSheet,
	Text,
	View,
} from "react-native";

import { deleteQueuedMessage } from "@/api/chats";
import { useClient } from "@/auth/session";
import { buildRows, type Row } from "@/chat/rows";
import { isBusy } from "@/chat/timeline";
import { useChatSettings } from "@/chat/useChatSettings";
import { useChatTimeline } from "@/chat/useChatTimeline";
import { useSplit } from "@/layout/split";
import { type LayoutClass, useLayoutClass } from "@/layout/useLayoutClass";
import { ColumnSafeArea } from "@/layout/ColumnSafeArea";
import { colors, space } from "@/theme";

import { BlockView } from "./Blocks";
import { ChatSettingsBar } from "./ChatSettingsBar";
import { Composer } from "./Composer";
import { StatusBadge } from "./StatusBadge";

/** The widest a message column gets, so lines stay readable on the inner display. */
const MAX_CONTENT_WIDTH = 760;

function RowView({
	row,
	layout,
	onCancelQueued,
}: {
	row: Row;
	layout: LayoutClass;
	onCancelQueued: (id: number) => void;
}) {
	const width = layout === "regular" ? styles.regularWidth : undefined;
	switch (row.kind) {
		case "user":
			return (
				<View style={[styles.userRow, width]}>
					<View style={styles.userBubble}>
						<Text style={styles.userText} selectable>
							{row.text || "(attachment)"}
						</Text>
						{row.attachments > 0 && row.text ? (
							<Text style={styles.attachments}>
								{row.attachments === 1 ? "1 attachment" : `${row.attachments} attachments`}
							</Text>
						) : null}
					</View>
				</View>
			);
		case "assistant":
			return (
				<View style={[styles.assistantRow, width]}>
					{row.blocks.map((block, i) => (
						<BlockView key={block.kind === "tool" ? block.id : `${block.kind}-${i}`} block={block} live={row.live} />
					))}
					{row.live && row.blocks.length === 0 ? <ActivityIndicator style={styles.liveSpinner} /> : null}
				</View>
			);
		case "queued":
			return (
				<View style={[styles.userRow, width]}>
					<View style={[styles.userBubble, styles.queuedBubble]}>
						<Text style={styles.queuedLabel}>Queued</Text>
						<Text style={styles.queuedText}>{row.text}</Text>
						<Pressable onPress={() => onCancelQueued(row.id)} hitSlop={8} accessibilityRole="button">
							<Text style={styles.cancel}>Remove</Text>
						</Pressable>
					</View>
				</View>
			);
	}
}

export function Conversation({ chatId }: { chatId: string }) {
	const client = useClient();
	const layout = useLayoutClass();
	const { inspectorOpen, setInspectorOpen } = useSplit();
	const { chat, timeline, status, loaded, loadError, socketStatus, loadOlder, send, interrupt } =
		useChatTimeline(chatId);

	const rows = useMemo(
		() => buildRows(timeline.messages, timeline.live, timeline.queued).reverse(),
		[timeline.messages, timeline.live, timeline.queued],
	);
	const busy = isBusy(status);
	// Plan mode changes only between turns, with no messages waiting.
	const planLocked = busy || status === "requires_action" || timeline.queued.length > 0;
	const settings = useChatSettings(chat, planLocked);
	const withSettings = async (text: string) => {
		if (settings.kind !== "builtIn") return send(text);
		const chosen = await settings.prepareSend();
		let ok = false;
		try {
			const res = await send(text, chosen);
			ok = true;
			return res;
		} finally {
			settings.sent(chosen, ok);
		}
	};

	return (
		<ColumnSafeArea edges={["top", "left", "right", "bottom"]} style={styles.root}>
			<KeyboardAvoidingView behavior="padding" style={styles.flex} keyboardVerticalOffset={0}>
				<View style={[styles.header, layout === "regular" && styles.headerRegular]}>
					<View style={styles.headerText}>
						<Text style={styles.title} numberOfLines={1} accessibilityRole="header">
							{chat?.title || "Chat"}
						</Text>
						<View style={styles.headerMeta}>
							<StatusBadge status={status} />
							{chat?.harness ? <Text style={styles.meta}>{chat.harness.slug}</Text> : null}
							{socketStatus !== "open" && loaded ? <Text style={styles.meta}>Reconnecting…</Text> : null}
						</View>
					</View>
					<Pressable
						onPress={() => setInspectorOpen(!inspectorOpen)}
						style={({ pressed }) => [styles.headerButton, pressed && styles.pressed]}
						accessibilityRole="button"
						accessibilityState={{ selected: inspectorOpen }}
						hitSlop={8}
					>
						<Text style={styles.link}>{inspectorOpen ? "Hide details" : "Details"}</Text>
					</Pressable>
				</View>

				{loadError ? (
					<View style={styles.center}>
						<Text style={styles.errorText}>{loadError.message}</Text>
					</View>
				) : !loaded ? (
					<ActivityIndicator style={styles.center} />
				) : (
					<FlatList
						inverted
						data={rows}
						keyExtractor={(r) => r.key}
						renderItem={({ item }) => (
							<RowView
								row={item}
								layout={layout}
								onCancelQueued={(id) => void deleteQueuedMessage(client, chatId, id)}
							/>
						)}
						onEndReached={() => void loadOlder()}
						onEndReachedThreshold={0.5}
						contentContainerStyle={styles.list}
						keyboardDismissMode="interactive"
						maintainVisibleContentPosition={{ minIndexForVisible: 1 }}
						ListEmptyComponent={<Text style={styles.empty}>No messages yet.</Text>}
					/>
				)}

				{timeline.error && status === "error" ? (
					<View style={[styles.callout, layout === "regular" && styles.regularWidth]}>
						<Text style={styles.calloutTitle}>{timeline.error.message}</Text>
						{timeline.error.detail ? (
							<Text style={styles.calloutDetail} numberOfLines={3}>
								{timeline.error.detail}
							</Text>
						) : null}
					</View>
				) : timeline.retry ? (
					<View style={[styles.callout, layout === "regular" && styles.regularWidth]}>
						<Text style={styles.calloutDetail}>
							Retrying (attempt {timeline.retry.attempt}) after a provider error…
						</Text>
					</View>
				) : null}

				<ChatSettingsBar settings={settings} layout={layout} />
				<Composer
					chatId={chatId}
					busy={busy}
					layout={layout}
					onSend={withSettings}
					onStop={interrupt}
					attached={settings.kind !== "none"}
				/>
			</KeyboardAvoidingView>
		</ColumnSafeArea>
	);
}

const styles = StyleSheet.create({
	root: { flex: 1, backgroundColor: colors.background },
	flex: { flex: 1 },
	header: {
		flexDirection: "row",
		alignItems: "center",
		gap: space.md,
		paddingHorizontal: space.lg,
		paddingVertical: space.sm,
		borderBottomWidth: StyleSheet.hairlineWidth,
		borderBottomColor: colors.separator,
	},
	headerRegular: { paddingHorizontal: space.xl },
	headerText: { flex: 1, gap: 2 },
	title: { fontSize: 20, fontWeight: "700", color: colors.label },
	headerMeta: { flexDirection: "row", alignItems: "center", gap: space.sm, minHeight: 18 },
	meta: { fontSize: 13, color: colors.secondaryLabel },
	headerButton: { minHeight: 44, justifyContent: "center" },
	link: { color: colors.tint, fontSize: 16 },
	pressed: { opacity: 0.6 },
	list: { paddingHorizontal: space.lg, paddingVertical: space.md, gap: space.lg },
	regularWidth: { width: "100%", maxWidth: MAX_CONTENT_WIDTH, alignSelf: "center" },
	userRow: { alignItems: "flex-end" },
	userBubble: {
		maxWidth: "85%",
		paddingHorizontal: space.md,
		paddingVertical: space.sm,
		borderRadius: 18,
		backgroundColor: colors.fill,
		gap: space.xs,
	},
	userText: { fontSize: 17, lineHeight: 23, color: colors.label },
	attachments: { fontSize: 13, color: colors.secondaryLabel },
	queuedBubble: { backgroundColor: "transparent", borderWidth: 1, borderColor: colors.separator, borderStyle: "dashed" },
	queuedLabel: { fontSize: 12, fontWeight: "600", color: colors.secondaryLabel },
	queuedText: { fontSize: 16, color: colors.secondaryLabel },
	cancel: { fontSize: 13, color: colors.danger },
	assistantRow: { gap: space.sm },
	liveSpinner: { alignSelf: "flex-start" },
	center: { flex: 1, alignItems: "center", justifyContent: "center", padding: space.xl },
	errorText: { color: colors.danger, fontSize: 15, textAlign: "center" },
	empty: { textAlign: "center", color: colors.secondaryLabel, padding: space.xl, transform: [{ scaleY: -1 }] },
	callout: {
		marginHorizontal: space.lg,
		marginBottom: space.sm,
		padding: space.md,
		borderRadius: 10,
		backgroundColor: colors.secondaryBackground,
		gap: 2,
	},
	calloutTitle: { fontSize: 15, fontWeight: "600", color: colors.danger },
	calloutDetail: { fontSize: 13, color: colors.secondaryLabel },
});
