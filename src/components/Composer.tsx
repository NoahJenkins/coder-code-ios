import * as Haptics from "expo-haptics";
import { useState } from "react";
import { ActivityIndicator, Pressable, StyleSheet, Text, TextInput, View } from "react-native";

import { getDraft, setDraft } from "@/chat/drafts";
import type { LayoutClass } from "@/layout/useLayoutClass";
import { colors, space } from "@/theme";

interface Props {
	chatId: string;
	busy: boolean;
	layout: LayoutClass;
	onSend: (text: string) => Promise<unknown>;
	onStop: () => Promise<unknown>;
	/** A settings bar sits right above: it draws the separator. */
	attached?: boolean;
}

/**
 * The message box. Mount one per chat (use `key`). While the agent runs, a send steers the turn (the server
 * default) and the Stop button interrupts it.
 */
export function Composer({ chatId, busy, layout, onSend, onStop, attached = false }: Props) {
	const [text, setText] = useState(() => getDraft(chatId));
	const [sending, setSending] = useState(false);
	const [stopping, setStopping] = useState(false);
	const [error, setError] = useState<string | null>(null);

	const update = (value: string) => {
		setText(value);
		setDraft(chatId, value);
	};

	const send = async () => {
		const value = text.trim();
		if (!value || sending) return;
		setSending(true);
		setError(null);
		try {
			await onSend(value);
			update("");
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

	const canSend = text.trim().length > 0 && !sending;

	return (
		<View style={[styles.root, layout === "regular" && styles.rootRegular, attached && styles.attached]}>
			{error ? <Text style={styles.error}>{error}</Text> : null}
			<View style={styles.row}>
				<TextInput
					style={[styles.input, layout === "regular" && styles.inputRegular]}
					value={text}
					onChangeText={update}
					placeholder={busy ? "Steer the agent…" : "Message"}
					placeholderTextColor={colors.tertiaryLabel}
					multiline
					accessibilityLabel="Message"
				/>
				{busy && !canSend ? (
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
						onPress={send}
						disabled={!canSend}
						style={({ pressed }) => [
							styles.button,
							!canSend && styles.disabled,
							pressed && styles.pressed,
						]}
						accessibilityRole="button"
						accessibilityLabel="Send"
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
});
