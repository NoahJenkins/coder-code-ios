import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import {
	ActivityIndicator,
	KeyboardAvoidingView,
	Modal,
	Pressable,
	ScrollView,
	StyleSheet,
	Switch,
	Text,
	TextInput,
	View,
} from "react-native";

import { createChat, getChatHarnesses, getChatModels } from "@/api/chats";
import type { ChatHarnessOption, Workspace } from "@/api/typesGenerated";
import { listWorkspaces } from "@/api/workspaces";
import { useClient, useSession } from "@/auth/session";
import { effortLabel, modelChoices, offeredHarnessConfig, pickEffort } from "@/chat/settings";
import { chatsQueryKey } from "@/chat/useChats";
import { useSplit } from "@/layout/split";
import { colors, space } from "@/theme";
import { workspacesQueryKey } from "@/workspace/useWorkspaces";

import { Choice } from "./Choice";

/** The built-in Coder agent: no harness. */
const BUILT_IN = "";

/** A sheet to start a chat: workspace, harness, and the first message. */
export function NewChatSheet({
	visible,
	onClose,
	initialWorkspace = null,
}: {
	visible: boolean;
	onClose: () => void;
	/** Preselects a workspace, for example from the workspace screen. */
	initialWorkspace?: Workspace | null;
}) {
	const client = useClient();
	const { state } = useSession();
	const queryClient = useQueryClient();
	const { openChat } = useSplit();
	const [workspace, setWorkspace] = useState<Workspace | null>(initialWorkspace);
	const [harness, setHarness] = useState(BUILT_IN);
	const [directory, setDirectory] = useState("");
	const [prompt, setPrompt] = useState("");
	// The built-in agent's model, reasoning effort, and plan mode.
	const [modelId, setModelId] = useState<string | undefined>();
	const [effortChoice, setEffortChoice] = useState<string | undefined>();
	const [planMode, setPlanMode] = useState(false);
	// A harness's config option values that the user picked.
	const [harnessConfig, setHarnessConfig] = useState<Record<string, string>>({});
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<string | null>(null);

	const workspaces = useQuery({
		queryKey: workspacesQueryKey,
		queryFn: ({ signal }) => listWorkspaces(client, signal),
		enabled: visible,
	});
	const harnesses = useQuery({
		queryKey: ["harnesses", workspace?.id],
		queryFn: () => getChatHarnesses(client, workspace?.id as string),
		enabled: visible && !!workspace,
	});

	const user = state.status === "signedIn" ? state.user : null;
	const orgId = workspace?.organization_id ?? user?.organization_ids[0];
	const catalog = useQuery({
		queryKey: ["chat-models", orgId],
		queryFn: ({ signal }) => getChatModels(client, orgId as string, signal),
		enabled: visible && !!orgId && harness === BUILT_IN,
		staleTime: 60_000,
	});
	const models = modelChoices(catalog.data);
	// Until the user picks a model, coderd chooses it (the user's personal
	// default, else the organization's), so the sheet shows "Default".
	// A picked model that is no longer offered falls back to "Default", not
	// to another model.
	const model = modelId ? models.find((m) => m.id === modelId) : undefined;
	const effort = model ? pickEffort(effortChoice, model.efforts, model.defaultEffort) : undefined;
	const chooseModel = (id: string | undefined) => {
		setModelId(id);
		setEffortChoice(undefined);
	};
	const harnessOptions = (harnesses.data ?? []).find((h) => h.slug === harness)?.config_options ?? [];
	const chooseHarness = (slug: string) => {
		setHarness(slug);
		setHarnessConfig({});
		// Models belong to the workspace's organization: choose again.
		chooseModel(undefined);
	};

	const reset = () => {
		setWorkspace(initialWorkspace);
		setHarness(BUILT_IN);
		setDirectory("");
		setPrompt("");
		setModelId(undefined);
		setEffortChoice(undefined);
		setPlanMode(false);
		setHarnessConfig({});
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
						? {
								slug: harness,
								working_directory: directory.trim() || undefined,
								// Only the values the user picked that the harness
								// still offers; the rest keep the harness defaults.
								config: offeredHarnessConfig(harnessOptions, harnessConfig),
							}
						: undefined,
				// The built-in agent's settings; a harness uses its own.
				...(harness
					? {}
					: {
							// Only a model the user picked, with its effort: otherwise
							// coderd applies the user's personal default model and
							// effort.
							model_config_id: model?.id,
							reasoning_effort: model ? effort : undefined,
							plan_mode: planMode ? ("plan" as const) : undefined,
						}),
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
				<ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled" keyboardDismissMode="interactive">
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
					<Choice label="No workspace" selected={!workspace} onPress={() => { setWorkspace(null); chooseHarness(BUILT_IN); }} />
					{workspaces.isLoading ? <ActivityIndicator style={styles.spinner} /> : null}
					{(workspaces.data?.workspaces ?? []).map((w) => (
						<Choice
							key={w.id}
							label={w.name}
							detail={`${w.template_display_name || w.template_name} · ${w.latest_build.status}`}
							selected={workspace?.id === w.id}
							onPress={() => {
								setWorkspace(w);
								chooseHarness(BUILT_IN);
							}}
						/>
					))}

					{workspace ? (
						<>
							<Text style={styles.section}>Agent</Text>
							<Choice label="Coder agent" detail="The built-in agent" selected={harness === BUILT_IN} onPress={() => chooseHarness(BUILT_IN)} />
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
									onPress={() => chooseHarness(h.slug)}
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

					{harness
						? harnessOptions.map((option) => {
								const value = harnessConfig[option.id] ?? option.current_value;
								return (
									<View key={option.id} style={styles.group}>
										<Text style={styles.section}>{option.name}</Text>
										{option.description ? <Text style={styles.hint}>{option.description}</Text> : null}
										{option.values.map((v) => (
											<Choice
												key={v.id}
												label={v.name || v.id}
												detail={v.description || undefined}
												selected={value === v.id}
												onPress={() => setHarnessConfig((prev) => ({ ...prev, [option.id]: v.id }))}
											/>
										))}
									</View>
								);
							})
						: null}

					{!harness ? (
						<>
							<Text style={styles.section}>Model</Text>
							{catalog.isLoading ? <ActivityIndicator style={styles.spinner} /> : null}
							{catalog.error ? (
								<Text style={styles.hint}>Models did not load: {(catalog.error as Error).message}</Text>
							) : null}
							{catalog.data && models.length === 0 ? (
								<Text style={styles.hint}>No model is available. An admin must add one, or you must add an API key.</Text>
							) : null}
							{models.length > 0 ? (
								<Choice
									label="Default"
									detail="Your default model, or the organization's"
									selected={!model}
									onPress={() => chooseModel(undefined)}
								/>
							) : null}
							{models.map((m) => (
								<Choice key={m.id} label={m.label} selected={model?.id === m.id} onPress={() => chooseModel(m.id)} />
							))}
							{model && model.efforts.length > 0 ? (
								<>
									<Text style={styles.section}>Reasoning effort</Text>
									{model.efforts.map((e) => (
										<Choice key={e} label={effortLabel(e)} selected={effort === e} onPress={() => setEffortChoice(e)} />
									))}
								</>
							) : null}
							<View style={styles.switchRow}>
								<View style={styles.switchText}>
									<Text style={styles.switchLabel}>Plan mode</Text>
									<Text style={styles.hint}>{"The agent follows the deployment's plan mode instructions. In this app you can set it only when you start a chat."}</Text>
								</View>
								<Switch value={planMode} onValueChange={setPlanMode} accessibilityLabel="Plan mode" />
							</View>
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
		backgroundColor: colors.card,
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
	input: {
		fontSize: 16,
		padding: space.md,
		borderRadius: 10,
		backgroundColor: colors.card,
		color: colors.label,
	},
	spinner: { marginVertical: space.sm },
	group: { gap: space.sm },
	switchRow: {
		flexDirection: "row",
		alignItems: "center",
		gap: space.md,
		marginTop: space.lg,
		padding: space.md,
		borderRadius: 10,
		backgroundColor: colors.card,
	},
	switchText: { flex: 1, gap: 2 },
	switchLabel: { fontSize: 16, color: colors.label },
	hint: { fontSize: 13, color: colors.secondaryLabel },
	error: { fontSize: 15, color: colors.danger, marginTop: space.md },
	pressed: { opacity: 0.7 },
	disabled: { opacity: 0.4 },
});
