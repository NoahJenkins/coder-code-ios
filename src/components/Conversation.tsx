import { useQueryClient } from "@tanstack/react-query";
import * as Haptics from "expo-haptics";
import { useMemo, useState } from "react";
import {
	ActionSheetIOS,
	ActivityIndicator,
	Alert,
	FlatList,
	KeyboardAvoidingView,
	Pressable,
	Share,
	StyleSheet,
	Text,
	View,
} from "react-native";

import { deleteQueuedMessage, editQueuedMessage, promoteQueuedMessage, updateChat } from "@/api/chats";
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
import { MessageAttachments } from "./Attachments";
import { BackButton } from "./BackButton";
import { ChatErrorCallout } from "./ChatErrorCallout";
import { ChatSettingsBar } from "./ChatSettingsBar";
import { Composer } from "./Composer";
import { StatusBadge } from "./StatusBadge";

/** The widest a message column gets, so lines stay readable on the inner display. */
const MAX_CONTENT_WIDTH = 760;

/** What a row's long press and queued buttons do. */
interface RowActions {
	canEdit: boolean;
	onEdit: (messageId: number, text: string) => void;
	onPromote: (queuedId: number) => void;
	onEditQueued: (queuedId: number, text: string) => void;
	/** Ends a held edit (for example after a failed save or a restart). */
	onRelease: (queuedId: number) => void;
}

const showError = (title: string) => (err: unknown) =>
	Alert.alert(title, err instanceof Error && err.message ? err.message : "Try again.");

/** Copies text; the module loads on first use (older builds lack it). */
const copyText = async (text: string) => {
	try {
		const Clipboard = await import("expo-clipboard");
		await Clipboard.setStringAsync(text);
		void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
	} catch {
		// No clipboard module in this build: the share sheet can copy.
		void Share.share({ message: text });
	}
};

/** Edits a queued message: it waits while the user types, as on the web. */
const editQueued = async (client: ReturnType<typeof useClient>, chatId: string, id: number, text: string) => {
	try {
		await editQueuedMessage(client, chatId, id, { editing: true });
	} catch (err) {
		return showError("The message cannot be edited")(err);
	}
	Alert.prompt(
		"Edit queued message",
		undefined,
		[
			{
				text: "Cancel",
				style: "cancel",
				onPress: () => void editQueuedMessage(client, chatId, id, { editing: false }).catch(() => undefined),
			},
			{
				text: "Save",
				onPress: (next?: string) => {
					const value = (next ?? "").trim();
					void editQueuedMessage(client, chatId, id, {
						...(value ? { content: [{ type: "text", text: value }] } : {}),
						editing: false,
					}).catch(showError("The message was not saved."));
				},
			},
		],
		"plain-text",
		text,
	);
};

function RowView({
	row,
	open,
	actions,
	layout,
	onCancelQueued,
}: {
	row: Row;
	/** The newest turn, while the agent runs or waits for the user. */
	open: boolean;
	actions: RowActions;
	layout: LayoutClass;
	onCancelQueued: (id: number) => void;
}) {
	const width = layout === "regular" ? styles.regularWidth : undefined;
	switch (row.kind) {
		case "user": {
			// An edit sends text only, so a message with files cannot be edited without losing them.
			const editable = actions.canEdit && row.attachments === 0 && row.files.length === 0;
			const showMessageMenu = () => {
				const items = [
					{ label: "Copy", run: () => void copyText(row.text) },
					...(editable ? [{ label: "Edit", run: () => actions.onEdit(row.id, row.text) }] : []),
				];
				ActionSheetIOS.showActionSheetWithOptions(
					{ options: [...items.map((i) => i.label), "Cancel"], cancelButtonIndex: items.length },
					(i) => items[i]?.run(),
				);
			};
			return (
				<View style={[styles.userRow, width]}>
					<MessageAttachments files={row.files} />
					<Pressable
						style={[styles.userBubble, !row.text && row.files.length > 0 && styles.hidden]}
						onLongPress={showMessageMenu}
						accessibilityActions={[{ name: "longpress", label: "Message actions" }]}
						onAccessibilityAction={showMessageMenu}
					>
						<Text style={styles.userText} selectable>
							{row.text || (row.files.length > 0 ? "" : "(attachment)")}
						</Text>
						{row.attachments > 0 && row.text ? (
							<Text style={styles.attachments}>
								{row.attachments === 1 ? "1 attachment" : `${row.attachments} attachments`}
							</Text>
						) : null}
					</Pressable>
				</View>
			);
		}
		case "assistant":
			return (
				<Pressable
					style={[styles.assistantRow, width]}
					onLongPress={() => {
						const text = row.blocks.flatMap((b) => (b.kind === "text" ? [b.text] : [])).join("\n\n");
						if (text) void copyText(text);
					}}
					accessibilityHint="Touch and hold to copy the answer"
				>
					<AssistantTurn row={row} open={open} />
					{row.live && row.blocks.length === 0 ? <ActivityIndicator style={styles.liveSpinner} /> : null}
				</Pressable>
			);
		case "queued":
			return (
				<View style={[styles.userRow, width]}>
					<View style={[styles.userBubble, styles.queuedBubble]}>
						<Text style={styles.queuedLabel}>
							{row.editing ? "Editing" : row.busyBehavior === "steer" ? "Next step" : "After turn"}
						</Text>
						<Text style={styles.queuedText}>{row.text}</Text>
						<View style={styles.queuedButtons}>
							{row.busyBehavior !== "steer" && actions.canEdit ? (
								<Pressable onPress={() => actions.onPromote(row.id)} hitSlop={8} accessibilityRole="button">
									<Text style={styles.cancel}>Send now</Text>
								</Pressable>
							) : null}
							{actions.canEdit ? (
								<Pressable onPress={() => actions.onEditQueued(row.id, row.text)} hitSlop={8} accessibilityRole="button">
									<Text style={styles.cancel}>Edit</Text>
								</Pressable>
							) : null}
							{actions.canEdit && row.editing ? (
								<Pressable onPress={() => actions.onRelease(row.id)} hitSlop={8} accessibilityRole="button">
									<Text style={styles.cancel}>Release</Text>
								</Pressable>
							) : null}
							<Pressable onPress={() => onCancelQueued(row.id)} hitSlop={8} accessibilityRole="button">
								<Text style={styles.cancel}>Remove</Text>
							</Pressable>
						</View>
					</View>
				</View>
			);
	}
}

export function Conversation({ chatId }: { chatId: string }) {
	const client = useClient();
	const layout = useLayoutClass();
	const { inspectorOpen, setInspectorOpen } = useSplit();
	const { chat, timeline, status, loaded, loadError, socketStatus, loadOlder, send, edit, interrupt } =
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
	const withSettings = (
		text: string,
		extra: { plan_mode?: "plan" | ""; busyBehavior?: "steer" | "queue"; fileIds?: readonly string[] } = {},
	) => send(text, { ...(settings.kind === "builtIn" ? settings.messageSettings() : {}), ...extra });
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
	// A sent message being edited in the composer.
	const [editing, setEditing] = useState<{ id: number; text: string } | null>(null);
	const onSend = async (text: string, options?: { busyBehavior?: "steer" | "queue"; fileIds?: readonly string[] }) => {
		if (!editing) return withSettings(text, options);
		const session = editing;
		const res = await edit(session.id, text, settings.kind === "builtIn" ? settings.messageSettings() : {});
		// Close only this edit: the user may have started another one meanwhile.
		setEditing((current) => (current === session ? null : current));
		return res;
	};
	const rowActions: RowActions = {
		canEdit: isOwner,
		onEdit: (id, text) => setEditing({ id, text }),
		onPromote: (id) => void promoteQueuedMessage(client, chatId, id).catch(showError("The message was not sent.")),
		onEditQueued: (id, text) => editQueued(client, chatId, id, text),
		onRelease: (id) =>
			void editQueuedMessage(client, chatId, id, { editing: false }).catch(showError("The message was not released.")),
	};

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
								actions={rowActions}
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
					key={editing ? `edit-${editing.id}` : chatId}
					editing={editing}
					onCancelEdit={() => setEditing(null)}
					chatId={chatId}
					busy={busy}
					layout={layout}
					onSend={onSend}
					organizationId={chat?.organization_id}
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
	hidden: { display: "none" },
	queuedButtons: { flexDirection: "row", gap: space.lg },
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
