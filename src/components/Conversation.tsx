import { useQueryClient } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import {
	ActivityIndicator,
	FlatList,
	KeyboardAvoidingView,
	Pressable,
	StyleSheet,
	Text,
	View,
} from "react-native";

import { deleteQueuedMessage, updateChat } from "@/api/chats";
import type { Chat } from "@/api/typesGenerated";
import { useClient, useSession } from "@/auth/session";
import { ChatAnswerContext } from "@/chat/answerContext";
import { askState, IMPLEMENT_PLAN_TEXT } from "@/chat/builtInTools";
import { compactTokens, contextUsage, waitsForAnswer } from "@/chat/harnessTools";
import { buildRows, type Row } from "@/chat/rows";
import { isBusy } from "@/chat/timeline";
import { useChatSettings } from "@/chat/useChatSettings";
import { useChatTimeline } from "@/chat/useChatTimeline";
import { useSplit } from "@/layout/split";
import { type LayoutClass, useLayoutClass } from "@/layout/useLayoutClass";
import { ColumnSafeArea } from "@/layout/ColumnSafeArea";
import { colors, space } from "@/theme";

import { AssistantTurn, FoldStateProvider } from "./AssistantTurn";
import { BackButton } from "./BackButton";
import { ChatErrorCallout } from "./ChatErrorCallout";
import { ChatSettingsBar } from "./ChatSettingsBar";
import { Composer } from "./Composer";
import { StatusBadge } from "./StatusBadge";

/** The widest a message column gets, so lines stay readable on the inner display. */
const MAX_CONTENT_WIDTH = 760;

function RowView({
	row,
	open,
	layout,
	onCancelQueued,
}: {
	row: Row;
	/** The newest turn, while the agent runs or waits for the user. */
	open: boolean;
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
					<AssistantTurn row={row} open={open} />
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
	// Open folds of this chat (see AssistantTurn).
	const [folds] = useState(() => new Map<string, boolean>());
	// The newest assistant turn is open while the agent runs or waits for the
	// user; its text stays visible when steps are collapsed. Rows are newest
	// first here.
	const openTurnKey =
		busy || status === "requires_action" ? rows.find((r) => r.kind === "assistant")?.key : undefined;
	const { state } = useSession();
	const userId = state.status === "signedIn" ? state.user?.id : undefined;
	// Only the owner answers requests and changes settings (the server checks
	// too). A session restored offline has no user yet: let the server decide.
	const isOwner = !!chat && !chat.archived && (!userId || userId === chat.owner_id);
	const queryClient = useQueryClient();
	const asks = useMemo(() => askState([...rows].reverse()), [rows]);
	const idle = !busy && status !== "requires_action" && timeline.live.length === 0;
	// A harness that waits for a permission or secret answer keeps the chat
	// "running": show that it needs the user.
	const waiting = useMemo(
		() => busy && rows.some((r) => r.kind === "assistant" && waitsForAnswer(r.blocks)),
		[busy, rows],
	);
	const usage = contextUsage(chat?.harness);
	const lastError = timeline.error ?? chat?.last_error;
	const settings = useChatSettings(chat);
	const withSettings = (text: string, extra: { plan_mode?: "plan" | "" } = {}) =>
		send(text, { ...(settings.kind === "builtIn" ? settings.messageSettings() : {}), ...extra });
	const answer = {
		chatId,
		canAnswer: isOwner,
		idle,
		latestAskId: asks.latestAskId,
		askAnswers: asks.answers,
		send: (text: string) => withSettings(text),
		implementPlan: async () => {
			const res = await withSettings(IMPLEMENT_PLAN_TEXT, { plan_mode: "" });
			queryClient.setQueryData<Chat>(["chat", chatId], (prev) => (prev ? { ...prev, plan_mode: undefined } : prev));
			return res;
		},
	};
	// Plan mode (built-in agent only): the agent plans before it changes code.
	const planMode =
		settings.kind === "builtIn" && chat && !chat.harness && isOwner
			? {
					on: chat.plan_mode === "plan",
					set: async (on: boolean) => {
						const before = chat.plan_mode;
						queryClient.setQueryData<Chat>(["chat", chatId], (prev) =>
							prev ? { ...prev, plan_mode: on ? "plan" : undefined } : prev,
						);
						try {
							await updateChat(client, chatId, { plan_mode: on ? "plan" : "" });
						} catch (err) {
							queryClient.setQueryData<Chat>(["chat", chatId], (prev) =>
								prev ? { ...prev, plan_mode: before } : prev,
							);
							throw err;
						}
					},
				}
			: undefined;

	return (
		<ChatAnswerContext.Provider value={answer}>
		<ColumnSafeArea edges={["top", "left", "right", "bottom"]} style={styles.root}>
			<KeyboardAvoidingView behavior="padding" style={styles.flex} keyboardVerticalOffset={0}>
				<View style={[styles.header, layout === "regular" && styles.headerRegular]}>
					<BackButton />
					<View style={styles.headerText}>
						<Text style={styles.title} numberOfLines={1} accessibilityRole="header">
							{chat?.title || "Chat"}
						</Text>
						<View style={styles.headerMeta}>
							<StatusBadge status={waiting ? "requires_action" : status} />
							{chat?.harness ? <Text style={styles.meta}>{chat.harness.slug}</Text> : null}
							{usage ? (
								<Text
									style={[
										styles.meta,
										usage.percent >= 95 ? styles.metaDanger : usage.percent >= 90 ? styles.metaWarning : null,
									]}
									accessibilityLabel={`Context: ${usage.used} of ${usage.limit} tokens used.`}
								>
									{usage.percent}% context ({compactTokens(usage.used)}/{compactTokens(usage.limit)})
								</Text>
							) : null}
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
					<FoldStateProvider value={folds}>
					<FlatList
						inverted
						data={rows}
						keyExtractor={(r) => r.key}
						renderItem={({ item }) => (
							<RowView
								row={item}
								open={item.key === openTurnKey}
								layout={layout}
								onCancelQueued={(id) => void deleteQueuedMessage(client, chatId, id)}
							/>
						)}
						onEndReached={() => void loadOlder()}
						onEndReachedThreshold={0.5}
						contentContainerStyle={styles.list}
						keyboardDismissMode="interactive"
						// Keep the place when older rows load, but follow new rows
						// (a reply, a permission request) while the newest is in view.
						maintainVisibleContentPosition={{ minIndexForVisible: 0, autoscrollToTopThreshold: 120 }}
						ListEmptyComponent={<Text style={styles.empty}>No messages yet.</Text>}
					/>
					</FoldStateProvider>
				)}

				{lastError && status === "error" ? (
					<ChatErrorCallout
						chat={chat}
						error={lastError}
						canChange={isOwner}
						style={layout === "regular" ? styles.regularWidth : undefined}
					/>
				) : timeline.retry ? (
					<View style={[styles.callout, layout === "regular" && styles.regularWidth]}>
						<Text style={styles.calloutDetail}>
							Retrying (attempt {timeline.retry.attempt}) after a provider error…
						</Text>
					</View>
				) : null}

				<ChatSettingsBar settings={settings} layout={layout} planMode={planMode} />
				<Composer
					chatId={chatId}
					busy={busy}
					layout={layout}
					onSend={withSettings}
					onStop={interrupt}
					attached={settings.kind !== "none"}
					commands={chat?.harness?.commands}
				/>
			</KeyboardAvoidingView>
		</ColumnSafeArea>
		</ChatAnswerContext.Provider>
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
	metaWarning: { color: colors.warning },
	metaDanger: { color: colors.danger },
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
