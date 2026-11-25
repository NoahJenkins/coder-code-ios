import { useQuery } from "@tanstack/react-query";
import * as Haptics from "expo-haptics";
import { SymbolView } from "expo-symbols";
import { useState } from "react";
import { ActivityIndicator, Pressable, Share, StyleSheet, Text, TextInput, View } from "react-native";

import { getChatFileText } from "@/api/chats";
import { useChatAnswer } from "@/chat/answerContext";
import {
	type AskAnswer,
	askAnswerMessage,
	parseAskQuestions,
	parsePlanResult,
} from "@/chat/builtInTools";
import type { LiveBlock } from "@/chat/timeline";
import { useClient } from "@/auth/session";
import { colors, space } from "@/theme";

import { MarkdownText } from "./MarkdownText";

type ToolBlock = Extract<LiveBlock, { kind: "tool" }>;

const errorText = (err: unknown, fallback: string) => (err instanceof Error && err.message ? err.message : fallback);

/**
 * The built-in agent asks the user. Each question has the agent's options
 * and an "Other" choice with the user's own text; the answer goes as a
 * normal message, as on the web. Only the newest unanswered question in an
 * idle chat takes an answer.
 */
export function AskUserQuestionCard({ block }: { block: ToolBlock }) {
	const ctx = useChatAnswer();
	const questions = parseAskQuestions(block.args, block.result);
	const answered = ctx?.askAnswers.get(block.id);
	const canAnswer =
		!!ctx?.canAnswer &&
		ctx.idle &&
		block.result !== undefined &&
		!block.isError &&
		ctx.latestAskId === block.id &&
		answered === undefined;
	if (block.isError) {
		return (
			<View style={styles.card}>
				<Text style={styles.title}>The question from the agent failed</Text>
				<Text style={styles.error}>The question could not be shown.</Text>
			</View>
		);
	}
	if (questions.length === 0) {
		return (
			<View style={styles.card}>
				<Text style={styles.title}>The agent asked a question</Text>
				<Text style={styles.muted}>{block.result === undefined ? "Loading the question…" : "The question could not be read."}</Text>
			</View>
		);
	}
	// A new key when the questions change, so the answers always match them.
	return (
		<AskForm
			key={JSON.stringify(questions)}
			questions={questions}
			canAnswer={canAnswer}
			answered={answered}
			send={ctx?.send}
		/>
	);
}

function AskForm({
	questions,
	canAnswer,
	answered,
	send: sendMessage,
}: {
	questions: ReturnType<typeof parseAskQuestions>;
	canAnswer: boolean;
	answered: string | undefined;
	send?: (text: string) => Promise<unknown>;
}) {
	const [step, setStep] = useState(0);
	const [answers, setAnswers] = useState<AskAnswer[]>(() =>
		questions.map((q) => (q.options[0] ? { kind: "option", label: q.options[0].label } : { kind: "other", text: "" })),
	);
	const [sending, setSending] = useState(false);
	const [error, setError] = useState<string | null>(null);

	const q = questions[step];
	const answer = answers[step];
	const set = (a: AskAnswer) => setAnswers((prev) => prev.map((x, i) => (i === step ? a : x)));
	const complete = answers.every((a) => a.kind === "option" || a.text.trim().length > 0);
	const last = step === questions.length - 1;

	const submit = async () => {
		if (!sendMessage) return;
		setSending(true);
		setError(null);
		try {
			await sendMessage(askAnswerMessage(questions, answers));
			void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
		} catch (err) {
			setError(errorText(err, "The answer was not sent."));
		} finally {
			setSending(false);
		}
	};

	return (
		<View style={[styles.card, canAnswer && styles.cardActive]}>
			<View style={styles.header}>
				<SymbolView name="questionmark.bubble" size={18} tintColor={canAnswer ? colors.warning : colors.secondaryLabel} />
				<Text style={styles.title}>{q.header || "Question"}</Text>
				{questions.length > 1 ? (
					<Text style={styles.muted}>
						{step + 1} of {questions.length}
					</Text>
				) : null}
			</View>
			<Text style={styles.question}>{q.question}</Text>
			{answered !== undefined ? (
				<Text style={styles.answered}>Your answer: {answered}</Text>
			) : canAnswer ? (
				<>
					{q.options.map((o) => {
						const on = answer.kind === "option" && answer.label === o.label;
						return (
							<Pressable
								key={o.label}
								onPress={() => set({ kind: "option", label: o.label })}
								style={({ pressed }) => [styles.option, on && styles.optionOn, pressed && styles.pressed]}
								accessibilityRole="radio"
								accessibilityState={{ checked: on }}
							>
								<SymbolView
									name={on ? "largecircle.fill.circle" : "circle"}
									size={18}
									tintColor={on ? colors.tint : colors.tertiaryLabel}
								/>
								<View style={styles.optionText}>
									<Text style={styles.optionLabel}>{o.label}</Text>
									{o.description ? <Text style={styles.muted}>{o.description}</Text> : null}
								</View>
							</Pressable>
						);
					})}
					<Pressable
						onPress={() => set({ kind: "other", text: answer.kind === "other" ? answer.text : "" })}
						style={({ pressed }) => [styles.option, answer.kind === "other" && styles.optionOn, pressed && styles.pressed]}
						accessibilityRole="radio"
						accessibilityState={{ checked: answer.kind === "other" }}
					>
						<SymbolView
							name={answer.kind === "other" ? "largecircle.fill.circle" : "circle"}
							size={18}
							tintColor={answer.kind === "other" ? colors.tint : colors.tertiaryLabel}
						/>
						<View style={styles.optionText}>
							<Text style={styles.optionLabel}>Other</Text>
							<Text style={styles.muted}>Give a different answer.</Text>
						</View>
					</Pressable>
					{answer.kind === "other" ? (
						<TextInput
							value={answer.text}
							onChangeText={(text) => set({ kind: "other", text })}
							placeholder="Describe another answer"
							placeholderTextColor={colors.tertiaryLabel}
							style={styles.input}
							multiline
							accessibilityLabel="Your answer"
						/>
					) : null}
					{error ? <Text style={styles.error}>{error}</Text> : null}
					<View style={styles.buttons}>
						{step > 0 ? (
							<Pressable onPress={() => setStep(step - 1)} style={styles.secondary} accessibilityRole="button">
								<Text style={styles.secondaryText}>Back</Text>
							</Pressable>
						) : null}
						<Pressable
							onPress={() => (last ? void submit() : setStep(step + 1))}
							disabled={sending || (last && !complete) || (answer.kind === "other" && !answer.text.trim())}
							style={({ pressed }) => [
								styles.primary,
								(sending || (last && !complete) || (answer.kind === "other" && !answer.text.trim())) &&
									styles.disabled,
								pressed && styles.pressed,
							]}
							accessibilityRole="button"
						>
							{sending ? (
								<ActivityIndicator color="white" />
							) : (
								<Text style={styles.primaryText}>{last ? "Send answer" : "Next"}</Text>
							)}
						</Pressable>
					</View>
				</>
			) : (
				<Text style={styles.muted}>
					{q.options.map((o) => o.label).join(" · ") || "The agent waits for a free answer."}
				</Text>
			)}
		</View>
	);
}

/**
 * The built-in agent proposes a plan. "Implement" sends the web's message
 * and ends plan mode; "Share" offers the plan text.
 */
export function ProposePlanCard({ block }: { block: ToolBlock }) {
	const client = useClient();
	const ctx = useChatAnswer();
	const { path, content, fileId } = parsePlanResult(block);
	const done = block.result !== undefined && !block.isError;
	const file = useQuery({
		queryKey: ["chat-file-text", fileId],
		queryFn: ({ signal }) => getChatFileText(client, fileId, signal),
		enabled: done && !content && !!fileId,
		staleTime: Number.POSITIVE_INFINITY,
	});
	const plan = content || file.data || "";
	const [sending, setSending] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const canImplement = done && !!plan && !!ctx?.canAnswer && !!ctx.implementPlan;

	const implement = async () => {
		if (!ctx?.implementPlan) return;
		setSending(true);
		setError(null);
		try {
			await ctx.implementPlan();
			void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
		} catch (err) {
			setError(errorText(err, "The message was not sent."));
		} finally {
			setSending(false);
		}
	};

	return (
		<View style={styles.card}>
			<View style={styles.header}>
				<SymbolView name="list.bullet.clipboard" size={18} tintColor={colors.tint} />
				<Text style={styles.title}>{done ? `Proposed ${path}` : `Proposing ${path}…`}</Text>
			</View>
			{block.isError ? <Text style={styles.error}>The plan could not be written.</Text> : null}
			{file.isLoading ? <ActivityIndicator /> : null}
			{file.error ? <Text style={styles.error}>{errorText(file.error, "The plan did not load.")}</Text> : null}
			{plan ? <MarkdownText text={plan} /> : null}
			{error ? <Text style={styles.error}>{error}</Text> : null}
			{done && plan ? (
				<View style={styles.buttons}>
					<Pressable
						onPress={() => void Share.share({ message: plan })}
						style={styles.secondary}
						accessibilityRole="button"
						accessibilityHint="Opens the share sheet, where you can copy the plan"
					>
						<Text style={styles.secondaryText}>Share</Text>
					</Pressable>
					{canImplement ? (
						<Pressable
							onPress={() => void implement()}
							disabled={sending || !ctx?.idle}
							style={({ pressed }) => [styles.primary, (sending || !ctx?.idle) && styles.disabled, pressed && styles.pressed]}
							accessibilityRole="button"
							accessibilityLabel="Implement plan"
						>
							{sending ? <ActivityIndicator color="white" /> : <Text style={styles.primaryText}>Implement</Text>}
						</Pressable>
					) : null}
				</View>
			) : null}
		</View>
	);
}

const styles = StyleSheet.create({
	card: {
		gap: space.sm,
		padding: space.md,
		borderRadius: 12,
		backgroundColor: colors.secondaryBackground,
	},
	cardActive: { borderWidth: 1, borderColor: colors.warning },
	header: { flexDirection: "row", alignItems: "center", gap: space.sm },
	title: { flex: 1, fontSize: 16, fontWeight: "600", color: colors.label },
	question: { fontSize: 16, color: colors.label },
	muted: { fontSize: 14, color: colors.secondaryLabel },
	answered: { fontSize: 15, color: colors.secondaryLabel, fontStyle: "italic" },
	option: {
		flexDirection: "row",
		alignItems: "flex-start",
		gap: space.sm,
		minHeight: 44,
		padding: space.sm,
		borderRadius: 10,
	},
	optionOn: { backgroundColor: colors.fill },
	optionText: { flex: 1, gap: 2 },
	optionLabel: { fontSize: 16, color: colors.label },
	input: {
		minHeight: 60,
		padding: space.sm,
		borderRadius: 10,
		backgroundColor: colors.background,
		color: colors.label,
		fontSize: 16,
		textAlignVertical: "top",
	},
	buttons: { flexDirection: "row", justifyContent: "flex-end", gap: space.sm },
	primary: {
		minHeight: 44,
		minWidth: 96,
		paddingHorizontal: space.lg,
		borderRadius: 10,
		alignItems: "center",
		justifyContent: "center",
		backgroundColor: colors.tint,
	},
	primaryText: { color: "white", fontSize: 16, fontWeight: "600" },
	secondary: { minHeight: 44, paddingHorizontal: space.md, alignItems: "center", justifyContent: "center" },
	secondaryText: { color: colors.tint, fontSize: 16 },
	disabled: { opacity: 0.45 },
	pressed: { opacity: 0.6 },
	error: { color: colors.danger, fontSize: 14 },
});
