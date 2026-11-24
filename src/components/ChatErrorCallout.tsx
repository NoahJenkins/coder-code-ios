import { useIsMutating, useMutation, useQueryClient } from "@tanstack/react-query";
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from "react-native";

import { updateChatHarness } from "@/api/chats";
import type { Chat, ChatError } from "@/api/typesGenerated";
import { useClient } from "@/auth/session";
import { colors, space } from "@/theme";

const TITLES: Partial<Record<NonNullable<ChatError["kind"]>, string>> = {
	usage_limit: "Usage limit reached",
	auth: "Sign-in needed",
	config: "The chat cannot run",
	rate_limit: "Rate limited",
	overloaded: "The provider is overloaded",
	timeout: "The request timed out",
};

const resumeTime = (iso: string): string =>
	new Date(iso).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

/**
 * The chat's last error. A harness chat stopped by a subscription limit can
 * resume on its own at `resume_at`; the owner can cancel that.
 */
export function ChatErrorCallout({
	chat,
	error,
	canChange,
	style,
}: {
	chat: Chat | undefined;
	error: ChatError;
	canChange: boolean;
	style?: object;
}) {
	const client = useClient();
	const queryClient = useQueryClient();
	const resumeAt = chat?.harness?.resume_at;
	// The same key and scope as the chat's other harness changes
	// (useChatSettings): they run one at a time, so an older response cannot
	// bring back a canceled resume.
	const harnessKey = ["chat-harness", chat?.id] as const;
	const changing = useIsMutating({ mutationKey: harnessKey }) > 0;
	const cancel = useMutation({
		mutationKey: harnessKey,
		scope: { id: `chat-harness:${chat?.id}` },
		mutationFn: () => updateChatHarness(client, chat?.id ?? "", { cancel_resume: true }),
		onSuccess: (updated) => {
			queryClient.setQueryData<Chat>(["chat", chat?.id], (prev) =>
				prev ? { ...prev, harness: { ...prev.harness, ...updated, resume_at: undefined } } : prev,
			);
		},
		onSettled: () => void queryClient.invalidateQueries({ queryKey: ["chat", chat?.id] }),
	});
	const title = (error.kind && TITLES[error.kind]) || error.message;
	return (
		<View style={[styles.callout, style]}>
			<Text style={styles.title}>{title}</Text>
			{title !== error.message ? (
				<Text style={styles.detail} selectable>
					{error.message}
				</Text>
			) : null}
			{error.detail ? (
				<Text style={styles.detail} numberOfLines={3} selectable>
					{error.detail}
				</Text>
			) : null}
			{resumeAt && canChange ? (
				<Pressable
					onPress={() => cancel.mutate()}
					disabled={changing}
					style={({ pressed }) => [styles.pill, pressed && styles.pressed]}
					accessibilityRole="button"
					accessibilityLabel={`Resumes ${resumeTime(resumeAt)}. Cancel the resume.`}
				>
					<Text style={styles.pillText}>Resumes {resumeTime(resumeAt)}</Text>
					{cancel.isPending ? <ActivityIndicator size="small" /> : <Text style={styles.pillX}>✕</Text>}
				</Pressable>
			) : null}
			{cancel.error ? <Text style={styles.error}>The resume was not canceled: {cancel.error.message}</Text> : null}
		</View>
	);
}

const styles = StyleSheet.create({
	callout: {
		marginHorizontal: space.lg,
		marginBottom: space.sm,
		padding: space.md,
		borderRadius: 10,
		backgroundColor: colors.secondaryBackground,
		gap: space.xs,
	},
	title: { fontSize: 15, fontWeight: "600", color: colors.danger },
	detail: { fontSize: 13, color: colors.secondaryLabel },
	pill: {
		alignSelf: "flex-start",
		flexDirection: "row",
		alignItems: "center",
		gap: space.sm,
		minHeight: 36,
		marginTop: space.xs,
		paddingHorizontal: space.md,
		borderRadius: 18,
		borderWidth: 1,
		borderColor: colors.separator,
	},
	pillText: { fontSize: 14, fontWeight: "600", color: colors.label },
	pillX: { fontSize: 13, color: colors.secondaryLabel },
	pressed: { opacity: 0.6 },
	error: { fontSize: 13, color: colors.danger },
});
