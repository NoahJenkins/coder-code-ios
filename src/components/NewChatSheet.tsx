import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import {
	ActivityIndicator,
	KeyboardAvoidingView,
	Modal,
	Pressable,
	ScrollView,
	StyleSheet,
	Text,
	TextInput,
	View,
} from "react-native";

import { createChat, getChatHarnesses, listMyWorkspaces } from "@/api/chats";
import type { ChatHarnessOption, Workspace } from "@/api/typesGenerated";
import { useClient, useSession } from "@/auth/session";
import { chatsQueryKey } from "@/chat/useChats";
import { useSplit } from "@/layout/split";
import { colors, space } from "@/theme";

/** The built-in Coder agent: no harness. */
const BUILT_IN = "";

function Choice({
	label,
	detail,
	selected,
	disabled,
	onPress,
}: {
	label: string;
	detail?: string;
	selected: boolean;
	disabled?: boolean;
	onPress: () => void;
}) {
	return (
		<Pressable
			onPress={onPress}
			disabled={disabled}
			style={({ pressed }) => [styles.choice, selected && styles.choiceSelected, pressed && styles.pressed, disabled && styles.disabled]}
			accessibilityRole="radio"
			accessibilityState={{ selected, disabled }}
		>
			<View style={styles.choiceText}>
				<Text style={styles.choiceLabel}>{label}</Text>
				{detail ? <Text style={styles.choiceDetail}>{detail}</Text> : null}
			</View>
			{selected ? <Text style={styles.check}>✓</Text> : null}
		</Pressable>
	);
}

/** A sheet to start a chat: workspace, harness, and the first message. */
export function NewChatSheet({ visible, onClose }: { visible: boolean; onClose: () => void }) {
	const client = useClient();
	const { state } = useSession();
	const queryClient = useQueryClient();
	const { openChat } = useSplit();
	const [workspace, setWorkspace] = useState<Workspace | null>(null);
	const [harness, setHarness] = useState(BUILT_IN);
	const [directory, setDirectory] = useState("");
	const [prompt, setPrompt] = useState("");
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<string | null>(null);

	const workspaces = useQuery({
		queryKey: ["workspaces", "me"],
		queryFn: ({ signal }) => listMyWorkspaces(client, signal),
		enabled: visible,
	});
	const harnesses = useQuery({
		queryKey: ["harnesses", workspace?.id],
		queryFn: () => getChatHarnesses(client, workspace?.id as string),
		enabled: visible && !!workspace,
	});

	const user = state.status === "signedIn" ? state.user : null;
	const orgId = workspace?.organization_id ?? user?.organization_ids[0];

	const reset = () => {
		setWorkspace(null);
		setHarness(BUILT_IN);
		setDirectory("");
		setPrompt("");
		setError(null);
	};

	const start = async () => {
		if (!prompt.trim() || !orgId || busy) return;
		setBusy(true);
		setError(null);
		try {
			const chat = await createChat(client, {
				organization_id: orgId,
				content: [{ type: "text", text: prompt.trim() }],
				workspace_id: workspace?.id,
				harness:
					harness && workspace
						? { slug: harness, working_directory: directory.trim() || undefined }
						: undefined,
			});
			void queryClient.invalidateQueries({ queryKey: chatsQueryKey });
			reset();
			onClose();
			openChat(chat.id);
		} catch (err) {
			setError(err instanceof Error ? err.message : "The chat did not start.");
		} finally {
			setBusy(false);
		}
	};

	const harnessDetail = (h: ChatHarnessOption) =>
		h.needs_sign_in ? "Sign in from the workspace terminal first." : h.error ? h.error : h.agent_name;

	return (
		<Modal visible={visible} animationType="slide" presentationStyle="pageSheet" onRequestClose={onClose}>
			<KeyboardAvoidingView behavior="padding" style={styles.root}>
				<View style={styles.header}>
					<Pressable onPress={onClose} hitSlop={8} accessibilityRole="button">
						<Text style={styles.link}>Cancel</Text>
					</Pressable>
					<Text style={styles.title} accessibilityRole="header">
						New chat
					</Text>
					<Pressable
						onPress={start}
						disabled={!prompt.trim() || busy}
						hitSlop={8}
						accessibilityRole="button"
					>
						{busy ? (
							<ActivityIndicator />
						) : (
							<Text style={[styles.link, styles.bold, !prompt.trim() && styles.disabled]}>Start</Text>
						)}
					</Pressable>
				</View>
				<ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
					<TextInput
						style={styles.prompt}
						value={prompt}
						onChangeText={setPrompt}
						placeholder="What should the agent do?"
						placeholderTextColor={colors.tertiaryLabel}
						multiline
						autoFocus
						accessibilityLabel="First message"
					/>

					<Text style={styles.section}>Workspace</Text>
					<Choice label="No workspace" selected={!workspace} onPress={() => { setWorkspace(null); setHarness(BUILT_IN); }} />
					{workspaces.isLoading ? <ActivityIndicator style={styles.spinner} /> : null}
					{(workspaces.data?.workspaces ?? []).map((w) => (
						<Choice
							key={w.id}
							label={w.name}
							detail={`${w.template_display_name || w.template_name} · ${w.latest_build.status}`}
							selected={workspace?.id === w.id}
							onPress={() => {
								setWorkspace(w);
								setHarness(BUILT_IN);
							}}
						/>
					))}

					{workspace ? (
						<>
							<Text style={styles.section}>Agent</Text>
							<Choice label="Coder agent" detail="The built-in agent" selected={harness === BUILT_IN} onPress={() => setHarness(BUILT_IN)} />
							{harnesses.isLoading ? <ActivityIndicator style={styles.spinner} /> : null}
							{harnesses.error ? (
								<Text style={styles.hint}>Harnesses are not available: {(harnesses.error as Error).message}</Text>
							) : null}
							{(harnesses.data ?? []).map((h) => (
								<Choice
									key={h.slug}
									label={h.display_name || h.slug}
									detail={harnessDetail(h)}
									selected={harness === h.slug}
									disabled={!!h.error}
									onPress={() => setHarness(h.slug)}
								/>
							))}
							{harness ? (
								<TextInput
									style={styles.input}
									value={directory}
									onChangeText={setDirectory}
									placeholder="Working directory (optional)"
									placeholderTextColor={colors.tertiaryLabel}
									autoCapitalize="none"
									autoCorrect={false}
									accessibilityLabel="Working directory"
								/>
							) : null}
						</>
					) : null}

					{error ? <Text style={styles.error}>{error}</Text> : null}
				</ScrollView>
			</KeyboardAvoidingView>
		</Modal>
	);
}

const styles = StyleSheet.create({
	root: { flex: 1, backgroundColor: colors.groupedBackground },
	header: {
		flexDirection: "row",
		alignItems: "center",
		justifyContent: "space-between",
		paddingHorizontal: space.lg,
		paddingVertical: space.md,
		borderBottomWidth: StyleSheet.hairlineWidth,
		borderBottomColor: colors.separator,
		backgroundColor: colors.background,
	},
	title: { fontSize: 17, fontWeight: "600", color: colors.label },
	link: { fontSize: 17, color: colors.tint },
	bold: { fontWeight: "600" },
	content: { padding: space.lg, gap: space.sm, width: "100%", maxWidth: 640, alignSelf: "center" },
	prompt: {
		minHeight: 120,
		fontSize: 17,
		padding: space.md,
		borderRadius: 12,
		backgroundColor: colors.background,
		color: colors.label,
		textAlignVertical: "top",
	},
	section: {
		marginTop: space.lg,
		fontSize: 13,
		fontWeight: "600",
		color: colors.secondaryLabel,
		textTransform: "uppercase",
	},
	choice: {
		flexDirection: "row",
		alignItems: "center",
		minHeight: 48,
		paddingHorizontal: space.md,
		paddingVertical: space.sm,
		borderRadius: 10,
		backgroundColor: colors.background,
	},
	choiceSelected: { backgroundColor: colors.fill },
	choiceText: { flex: 1, gap: 2 },
	choiceLabel: { fontSize: 17, color: colors.label },
	choiceDetail: { fontSize: 13, color: colors.secondaryLabel },
	check: { fontSize: 17, color: colors.tint, fontWeight: "600" },
	input: {
		fontSize: 16,
		padding: space.md,
		borderRadius: 10,
		backgroundColor: colors.background,
		color: colors.label,
	},
	spinner: { marginVertical: space.sm },
	hint: { fontSize: 13, color: colors.secondaryLabel },
	error: { fontSize: 15, color: colors.danger, marginTop: space.md },
	pressed: { opacity: 0.7 },
	disabled: { opacity: 0.4 },
});
