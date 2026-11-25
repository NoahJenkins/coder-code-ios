import * as Haptics from "expo-haptics";
import { SymbolView } from "expo-symbols";
import { useState } from "react";
import {
	ActionSheetIOS,
	ActivityIndicator,
	Pressable,
	ScrollView,
	StyleSheet,
	Text,
	TextInput,
	View,
} from "react-native";

import type { ChatHarnessCommand } from "@/api/typesGenerated";

import { getDraft, setDraft } from "@/chat/drafts";
import { matchCommands } from "@/chat/harnessTools";
import { useAttachments } from "@/chat/useAttachments";
import type { LayoutClass } from "@/layout/useLayoutClass";
import { colors, space } from "@/theme";

import { PendingAttachments } from "./Attachments";

interface Props {
	chatId: string;
	busy: boolean;
	layout: LayoutClass;
	onSend: (
		text: string,
		options?: { fileIds?: readonly string[]; busyBehavior?: "steer" | "queue" },
	) => Promise<unknown>;
	/** The chat's organization: attachments upload into it. No attach button without it. */
	organizationId?: string;
	onStop: () => Promise<unknown>;
	/** A settings bar sits right above: it draws the separator. */
	attached?: boolean;
	/** A harness's slash commands. A message "/<name> ..." runs one in the harness. */
	commands?: readonly ChatHarnessCommand[];
	/** Editing a sent message: the box starts with its text, and Send replaces it. */
	editing?: { text: string } | null;
	onCancelEdit?: () => void;
}

/**
 * The message box. Mount one per chat (use `key`). While the agent runs, a send steers the turn (the server
 * default) and the Stop button interrupts it.
 */
export function Composer({
	chatId,
	busy,
	layout,
	onSend,
	onStop,
	attached = false,
	commands,
	organizationId,
	editing,
	onCancelEdit,
}: Props) {
	const files = useAttachments(organizationId);
	// An edit starts with the message's text and does not touch the draft.
	const [text, setText] = useState(() => (editing ? editing.text : getDraft(chatId)));
	const [sending, setSending] = useState(false);
	const [stopping, setStopping] = useState(false);
	const [error, setError] = useState<string | null>(null);

	const update = (value: string) => {
		setText(value);
		if (!editing) setDraft(chatId, value);
	};

	const send = async (busyBehavior?: "steer" | "queue") => {
		const value = text.trim();
		// A failed file blocks Send: the text may refer to it. Remove it first.
		if ((!value && files.fileIds.length === 0) || sending || files.uploading || files.hasErrors) return;
		const sentKeys = files.doneKeys;
		setSending(true);
		setError(null);
		try {
			await onSend(value, {
				...(files.fileIds.length > 0 ? { fileIds: files.fileIds } : {}),
				...(busyBehavior ? { busyBehavior } : {}),
			});
			update("");
			files.clear(sentKeys);
			void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
		} catch (err) {
			setError(err instanceof Error ? err.message : "The message was not sent.");
		} finally {
			setSending(false);
		}
	};

	const stop = async () => {
		setStopping(true);
		try {
			await onStop();
		} catch (err) {
			setError(err instanceof Error ? err.message : "The chat did not stop.");
		} finally {
			setStopping(false);
		}
	};

	const canSend =
		(text.trim().length > 0 || files.fileIds.length > 0) && !sending && !files.uploading && !files.hasErrors;
	const suggestions = matchCommands(text, commands).slice(0, 6);

	return (
		<View style={[styles.root, layout === "regular" && styles.rootRegular, attached && styles.attached]}>
			{error ? <Text style={styles.error}>{error}</Text> : null}
			{editing ? (
				<View style={styles.editBar}>
					<Text style={styles.editText}>Editing your message. Later messages will be replaced.</Text>
					<Pressable onPress={onCancelEdit} hitSlop={8} accessibilityRole="button">
						<Text style={styles.editCancel}>Cancel</Text>
					</Pressable>
				</View>
			) : null}
			{suggestions.length > 0 ? (
				<ScrollView style={styles.commands} keyboardShouldPersistTaps="always" nestedScrollEnabled>
					{suggestions.map((c) => (
						<Pressable
							key={c.name}
							onPress={() => update(`/${c.name} `)}
							style={({ pressed }) => [styles.command, pressed && styles.commandPressed]}
							accessibilityRole="button"
							accessibilityLabel={`Command ${c.name}`}
							accessibilityHint={c.description}
						>
							<Text style={styles.commandName}>
								/{c.name}
								{c.input_hint ? <Text style={styles.commandHint}> {c.input_hint}</Text> : null}
							</Text>
							{c.description ? (
								<Text style={styles.commandDescription} numberOfLines={1}>
									{c.description}
								</Text>
							) : null}
						</Pressable>
					))}
				</ScrollView>
			) : null}
			<PendingAttachments items={files.items} onRemove={files.remove} />
			<View style={styles.row}>
				{organizationId && !editing ? (
					<Pressable
						onPress={files.pick}
						style={({ pressed }) => [styles.attach, pressed && styles.pressed]}
						accessibilityRole="button"
						accessibilityLabel="Attach a photo or file"
						hitSlop={6}
					>
						<SymbolView name="paperclip" size={22} tintColor={colors.tint} />
					</Pressable>
				) : null}
				<TextInput
					style={[styles.input, layout === "regular" && styles.inputRegular]}
					value={text}
					onChangeText={update}
					placeholder={editing ? "Edit your message" : busy ? "Steer the agent…" : "Message"}
					placeholderTextColor={colors.tertiaryLabel}
					multiline
					accessibilityLabel="Message"
				/>
				{busy && !canSend && !editing ? (
					<Pressable
						onPress={stop}
						disabled={stopping}
						style={({ pressed }) => [styles.button, styles.stop, pressed && styles.pressed]}
						accessibilityRole="button"
						accessibilityLabel="Stop the agent"
					>
						{stopping ? <ActivityIndicator color="white" /> : <View style={styles.stopIcon} />}
					</Pressable>
				) : (
					<Pressable
						onPress={() => void send()}
						onLongPress={
							busy && !editing
								? () =>
										ActionSheetIOS.showActionSheetWithOptions(
											{
												options: ["Send during turn", "Send after turn", "Cancel"],
												cancelButtonIndex: 2,
												message: "During the turn, the agent reads it before its next step.",
											},
											(i) => {
												if (i === 0) void send("steer");
												if (i === 1) void send("queue");
											},
										)
								: undefined
						}
						disabled={!canSend}
						style={({ pressed }) => [
							styles.button,
							!canSend && styles.disabled,
							pressed && styles.pressed,
						]}
						accessibilityRole="button"
						accessibilityLabel={editing ? "Save the edit" : "Send"}
						accessibilityHint={busy && !editing ? "Touch and hold to send after the turn instead" : undefined}
					>
						{sending ? (
							<ActivityIndicator color="white" />
						) : (
							<Text style={styles.arrow}>↑</Text>
						)}
					</Pressable>
				)}
			</View>
		</View>
	);
}

const styles = StyleSheet.create({
	attach: { minWidth: 40, minHeight: 44, alignItems: "center", justifyContent: "center" },
	editBar: { flexDirection: "row", alignItems: "center", gap: space.sm, paddingVertical: space.xs },
	editText: { flex: 1, fontSize: 13, color: colors.secondaryLabel },
	editCancel: { fontSize: 15, color: colors.tint },
	root: {
		paddingHorizontal: space.md,
		paddingTop: space.sm,
		paddingBottom: space.sm,
		gap: space.xs,
		borderTopWidth: StyleSheet.hairlineWidth,
		borderTopColor: colors.separator,
		backgroundColor: colors.background,
	},
	rootRegular: { paddingHorizontal: space.xl },
	attached: { borderTopWidth: 0 },
	row: { flexDirection: "row", alignItems: "flex-end", gap: space.sm },
	input: {
		flex: 1,
		minHeight: 40,
		maxHeight: 160,
		fontSize: 17,
		paddingHorizontal: space.md,
		paddingTop: 9,
		paddingBottom: 9,
		borderRadius: 20,
		backgroundColor: colors.secondaryBackground,
		color: colors.label,
	},
	inputRegular: { maxHeight: 280 },
	button: {
		width: 40,
		height: 40,
		borderRadius: 20,
		backgroundColor: colors.tint,
		alignItems: "center",
		justifyContent: "center",
	},
	stop: { backgroundColor: colors.danger },
	stopIcon: { width: 13, height: 13, borderRadius: 2, backgroundColor: "white" },
	disabled: { opacity: 0.4 },
	pressed: { opacity: 0.7 },
	arrow: { color: "white", fontSize: 22, fontWeight: "700", marginTop: -2 },
	error: { color: colors.danger, fontSize: 13, paddingHorizontal: space.xs },
	commands: { maxHeight: 240, borderRadius: 12, backgroundColor: colors.secondaryBackground },
	command: { minHeight: 44, justifyContent: "center", paddingHorizontal: space.md, paddingVertical: space.xs },
	commandPressed: { backgroundColor: colors.tertiaryFill },
	commandName: { fontSize: 16, fontWeight: "600", color: colors.label },
	commandHint: { fontWeight: "400", color: colors.tertiaryLabel },
	commandDescription: { fontSize: 13, color: colors.secondaryLabel },
});
