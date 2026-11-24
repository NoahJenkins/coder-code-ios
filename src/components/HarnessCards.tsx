import { useMutation } from "@tanstack/react-query";
import * as Haptics from "expo-haptics";
import { useState } from "react";
import { SymbolView } from "expo-symbols";
import { ActivityIndicator, Pressable, StyleSheet, Switch, Text, TextInput, View } from "react-native";

import { answerChatSecret, answerHarnessPermission } from "@/api/chats";
import { ApiError } from "@/api/client";
import { useClient } from "@/auth/session";
import { useChatAnswer } from "@/chat/answerContext";
import { type PlanEntry, parsePermission, parsePlan, parseSecretRequest } from "@/chat/harnessTools";
import type { LiveBlock } from "@/chat/timeline";
import { colors, fonts, space } from "@/theme";

type ToolBlock = Extract<LiveBlock, { kind: "tool" }>;

const answerError = (err: unknown, fallback: string): string => {
	if (err instanceof ApiError && err.status === 409) return "This request no longer waits for an answer.";
	if (err instanceof ApiError && err.status === 403) return "Only the chat owner can answer.";
	return err instanceof Error && err.message ? err.message : fallback;
};

/**
 * A harness asks to run a tool (Ask me approvals). The owner answers with
 * one of its options. The chat stays "running" while the request waits.
 */
export function PermissionCard({ block }: { block: ToolBlock }) {
	const client = useClient();
	const answer = useChatAnswer();
	const request = parsePermission(block.args, block.result);
	const send = useMutation({
		mutationFn: (optionId: string) =>
			answerHarnessPermission(client, answer?.chatId ?? "", {
				request_id: request?.requestId ?? "",
				option_id: optionId,
			}),
		onSuccess: () => void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success),
	});
	if (!request) return null;
	const pending = request.answer === undefined;
	const chosen = request.options.find((o) => o.id === request.answer);
	const heading = pending
		? `Permission needed: ${request.title}`
		: chosen
			? `${chosen.name}: ${request.title}`
			: `No answer: ${request.title}`;
	const locked = send.isPending || send.isSuccess;
	return (
		<View style={[styles.card, pending && styles.cardWaiting]} accessibilityRole="summary">
			<View style={styles.headerRow}>
				<SymbolView
					name={pending ? "exclamationmark.shield" : chosen?.kind.startsWith("allow") ? "checkmark.shield" : "xmark.shield"}
					size={18}
					tintColor={pending ? colors.warning : chosen?.kind.startsWith("allow") ? colors.success : colors.secondaryLabel}
				/>
				<Text style={styles.heading}>{heading}</Text>
				{pending && send.isPending ? <ActivityIndicator size="small" /> : null}
			</View>
			{request.command ? (
				<Text style={styles.command} selectable>
					{request.command}
				</Text>
			) : null}
			{pending && answer?.canAnswer ? (
				<View style={styles.buttons}>
					{request.options.map((o) => {
						const allow = o.kind.startsWith("allow");
						return (
							<Pressable
								key={o.id}
								onPress={() => send.mutate(o.id)}
								disabled={locked}
								style={({ pressed }) => [
									styles.button,
									allow ? styles.buttonFilled : styles.buttonOutline,
									(pressed || locked) && styles.pressed,
								]}
								accessibilityRole="button"
								accessibilityState={{ disabled: locked }}
							>
								<Text style={[styles.buttonText, allow && styles.buttonTextFilled]}>{o.name}</Text>
							</Pressable>
						);
					})}
				</View>
			) : pending ? (
				<Text style={styles.note}>Waiting for the chat owner to answer.</Text>
			) : null}
			{send.error ? (
				<Text style={styles.error}>{answerError(send.error, "The answer was not sent.")}</Text>
			) : null}
		</View>
	);
}

/**
 * The agent asks for a secret (for example an API key). The value goes to
 * a file in the workspace, not into the chat.
 */
export function SecretCard({ block }: { block: ToolBlock }) {
	const client = useClient();
	const answer = useChatAnswer();
	const request = parseSecretRequest(block.name, block.id, block.args, block.result);
	const [value, setValue] = useState("");
	const [save, setSave] = useState(false);
	const send = useMutation({
		mutationFn: (provide: boolean) =>
			answerChatSecret(
				client,
				answer?.chatId ?? "",
				provide
					? { request_id: request?.requestId ?? "", value, save_as_user_secret: save, name: request?.name }
					: { request_id: request?.requestId ?? "" },
			),
		onSuccess: () => setValue(""),
	});
	if (!request) return null;
	const status = request.status ?? send.data?.status;
	const locked = send.isPending || send.isSuccess;
	return (
		<View style={[styles.card, !status && styles.cardWaiting]}>
			<View style={styles.headerRow}>
				<SymbolView name="key" size={18} tintColor={status ? colors.secondaryLabel : colors.warning} />
				<Text style={styles.heading}>
					{status === "provided"
						? `Secret sent: ${request.label}`
						: status === "declined"
							? `Secret declined: ${request.label}`
							: status === "canceled"
								? `Secret request ended: ${request.label}`
								: `Secret needed: ${request.label}`}
				</Text>
			</View>
			{request.reason ? <Text style={styles.note}>{request.reason}</Text> : null}
			{status === "provided" && (request.path ?? send.data?.path) ? (
				<Text style={styles.command} selectable>
					{request.path ?? send.data?.path}
				</Text>
			) : null}
			{send.data?.user_secret_error ? (
				<Text style={styles.error}>Not saved as a user secret: {send.data.user_secret_error}</Text>
			) : null}
			{!status && answer?.canAnswer ? (
				<>
					<TextInput
						style={styles.input}
						value={value}
						onChangeText={setValue}
						secureTextEntry
						textContentType="oneTimeCode"
						autoCapitalize="none"
						autoCorrect={false}
						placeholder={request.name}
						placeholderTextColor={colors.tertiaryLabel}
						editable={!locked}
						accessibilityLabel={request.label}
					/>
					<View style={styles.switchRow}>
						<Text style={styles.switchLabel}>Also save as my user secret {request.name}</Text>
						<Switch value={save} onValueChange={setSave} disabled={locked} />
					</View>
					<View style={styles.buttons}>
						<Pressable
							onPress={() => send.mutate(true)}
							disabled={locked || value === ""}
							style={({ pressed }) => [
								styles.button,
								styles.buttonFilled,
								(pressed || locked || value === "") && styles.pressed,
							]}
							accessibilityRole="button"
						>
							<Text style={[styles.buttonText, styles.buttonTextFilled]}>Send secret</Text>
						</Pressable>
						<Pressable
							onPress={() => send.mutate(false)}
							disabled={locked}
							style={({ pressed }) => [styles.button, styles.buttonOutline, (pressed || locked) && styles.pressed]}
							accessibilityRole="button"
						>
							<Text style={styles.buttonText}>Decline</Text>
						</Pressable>
					</View>
				</>
			) : !status ? (
				<Text style={styles.note}>Waiting for the chat owner to answer.</Text>
			) : null}
			{send.error ? <Text style={styles.error}>{answerError(send.error, "The answer was not sent.")}</Text> : null}
		</View>
	);
}

const PLAN_ICON: Record<PlanEntry["status"], string> = { completed: "✓", in_progress: "●", pending: "○" };

/** The harness's plan as a checklist. Each update replaces the list. */
export function PlanCard({ block }: { block: ToolBlock }) {
	const entries = parsePlan(block.args);
	if (!entries || entries.length === 0) return null;
	const done = entries.filter((e) => e.status === "completed").length;
	return (
		<View style={styles.card}>
			<Text style={styles.heading}>
				Plan, {done} of {entries.length} done
			</Text>
			{entries.map((e, i) => (
				<View key={`${i}-${e.content}`} style={styles.planRow}>
					<Text
						style={[
							styles.planIcon,
							e.status === "in_progress" && { color: colors.tint },
							e.status === "completed" && { color: colors.success },
						]}
						accessibilityLabel={e.status === "completed" ? "Done" : e.status === "in_progress" ? "In progress" : "To do"}
					>
						{PLAN_ICON[e.status]}
					</Text>
					<Text style={[styles.planText, e.status === "completed" && styles.planDone]}>{e.content}</Text>
				</View>
			))}
		</View>
	);
}

const styles = StyleSheet.create({
	card: {
		borderRadius: 10,
		backgroundColor: colors.secondaryBackground,
		padding: space.md,
		gap: space.sm,
	},
	cardWaiting: { borderWidth: 1, borderColor: colors.warning },
	headerRow: { flexDirection: "row", alignItems: "center", gap: space.sm },
	heading: { flex: 1, fontSize: 15, fontWeight: "600", color: colors.label },
	command: {
		fontFamily: fonts.mono,
		fontSize: 13,
		lineHeight: 18,
		color: colors.label,
		backgroundColor: colors.tertiaryFill,
		borderRadius: 8,
		padding: space.sm,
	},
	buttons: { flexDirection: "row", flexWrap: "wrap", gap: space.sm },
	button: {
		minHeight: 44,
		paddingHorizontal: space.lg,
		borderRadius: 10,
		alignItems: "center",
		justifyContent: "center",
	},
	buttonFilled: { backgroundColor: colors.tint },
	buttonOutline: { borderWidth: 1, borderColor: colors.separator },
	buttonText: { fontSize: 16, fontWeight: "600", color: colors.tint },
	buttonTextFilled: { color: "white" },
	pressed: { opacity: 0.5 },
	note: { fontSize: 14, color: colors.secondaryLabel },
	error: { fontSize: 14, color: colors.danger },
	input: {
		minHeight: 44,
		borderRadius: 10,
		paddingHorizontal: space.md,
		fontSize: 16,
		color: colors.label,
		backgroundColor: colors.background,
	},
	switchRow: { flexDirection: "row", alignItems: "center", gap: space.sm },
	switchLabel: { flex: 1, fontSize: 14, color: colors.label },
	planRow: { flexDirection: "row", gap: space.sm, alignItems: "flex-start" },
	planIcon: { width: 18, fontSize: 15, lineHeight: 21, color: colors.tertiaryLabel, textAlign: "center" },
	planText: { flex: 1, fontSize: 15, lineHeight: 21, color: colors.label },
	planDone: { color: colors.secondaryLabel, textDecorationLine: "line-through" },
});
