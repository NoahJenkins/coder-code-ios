import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { ActionSheetIOS, ActivityIndicator, Pressable, StyleSheet, Text, View } from "react-native";

import {
	getCustomPrompt,
	getUserDebugLogging,
	updateCustomPrompt,
	updatePreferences,
	updateUserDebugLogging,
} from "@/api/agentSettings";
import type { UpdateUserPreferenceSettingsRequest, UserPreferenceSettings } from "@/api/typesGenerated";
import { useAgentAvatars } from "@/agentAvatars";
import { useClient, useSession } from "@/auth/session";
import { preferencesKey, useDisplayPreferences } from "@/settings/displayPrefs";
import { colors, space } from "@/theme";

import {
	errorText,
	SettingsField,
	SettingsNote,
	SettingsPageFrame,
	SettingsRow,
	SettingsSection,
	SettingsSwitchRow,
	settingsStyles,
} from "./SettingsUI";

const MODE_LABELS: Record<string, string> = {
	auto: "Auto",
	preview: "Preview",
	always_expanded: "Always expanded",
	always_collapsed: "Always collapsed",
};

function ChoiceRow({
	label,
	description,
	value,
	options,
	onChange,
	last,
}: {
	label: string;
	description: string;
	value: string;
	options: string[];
	onChange: (v: string) => void;
	last?: boolean;
}) {
	const pick = () =>
		ActionSheetIOS.showActionSheetWithOptions(
			{
				title: label,
				message: description,
				options: [...options.map((o) => (o === value ? `${MODE_LABELS[o]} ✓` : MODE_LABELS[o])), "Cancel"],
				cancelButtonIndex: options.length,
			},
			(i) => {
				if (i < options.length) onChange(options[i]);
			},
		);
	return (
		<SettingsRow label={label} description={description} onPress={pick} last={last}>
			<Text style={styles.value}>{MODE_LABELS[value] ?? MODE_LABELS.auto}</Text>
		</SettingsRow>
	);
}

function PersonalInstructions() {
	const client = useClient();
	const queryClient = useQueryClient();
	const key = ["settings", "user-prompt"];
	const prompt = useQuery({ queryKey: key, queryFn: ({ signal }) => getCustomPrompt(client, signal) });
	const [draft, setDraft] = useState<string | null>(null);
	const saved = prompt.data?.custom_prompt ?? "";
	const value = draft ?? saved;
	const save = useMutation({
		mutationFn: (text: string) => updateCustomPrompt(client, text),
		onSuccess: (res) => {
			queryClient.setQueryData(key, res);
			setDraft(null);
		},
	});
	const dirty = draft !== null && draft !== saved;
	return (
		<SettingsSection title="Personal instructions" footer="Applied to all your conversations. Only you can see them.">
			<View style={styles.prompt}>
				<SettingsField
					label="Instructions"
					placeholder="Additional behavior, style, and tone preferences"
					value={value}
					onChangeText={setDraft}
					editable={!prompt.isLoading}
					multiline
				/>
				{save.error ? <SettingsNote tone="danger">{errorText(save.error, "The instructions did not save.")}</SettingsNote> : null}
				{dirty || save.isPending ? (
					<View style={styles.buttons}>
						<Pressable onPress={() => setDraft("")} style={settingsStyles.button} accessibilityRole="button">
							<Text style={settingsStyles.buttonText}>Clear</Text>
						</Pressable>
						<Pressable
							onPress={() => save.mutate(value)}
							disabled={save.isPending}
							style={settingsStyles.button}
							accessibilityRole="button"
						>
							{save.isPending ? <ActivityIndicator /> : <Text style={[settingsStyles.buttonText, styles.bold]}>Save</Text>}
						</Pressable>
					</View>
				) : null}
			</View>
		</SettingsSection>
	);
}

/**
 * The web's Agents → Settings → General page. Most settings are saved to the
 * account and shared with the web UI; agent avatars are saved on this
 * device, as the web saves them per browser.
 */
export function GeneralPage() {
	const client = useClient();
	const queryClient = useQueryClient();
	const { state } = useSession();
	const avatars = useAgentAvatars(state.status === "signedIn" ? state.user?.id : undefined);
	const prefs = useDisplayPreferences();
	const loaded = Object.keys(prefs).length > 0;
	const debug = useQuery({
		queryKey: ["settings", "user-debug-logging"],
		queryFn: ({ signal }) => getUserDebugLogging(client, signal),
	});

	const save = useMutation({
		mutationFn: (req: UpdateUserPreferenceSettingsRequest) => updatePreferences(client, req),
		onMutate: async (req) => {
			await queryClient.cancelQueries({ queryKey: preferencesKey });
			const before = queryClient.getQueryData<UserPreferenceSettings>(preferencesKey);
			if (before) queryClient.setQueryData(preferencesKey, { ...before, ...req });
			return { before };
		},
		onError: (_e, _r, ctx) => queryClient.setQueryData(preferencesKey, ctx?.before),
		onSettled: () => void queryClient.invalidateQueries({ queryKey: preferencesKey }),
		scope: { id: "preferences" },
	});
	const setDebug = useMutation({
		mutationFn: (on: boolean) => updateUserDebugLogging(client, on),
		onSettled: () => void queryClient.invalidateQueries({ queryKey: ["settings", "user-debug-logging"] }),
	});

	return (
		<SettingsPageFrame title="General" subtitle="Personal preferences for your chats.">
			<PersonalInstructions />
			<SettingsSection title="Display">
				<SettingsSwitchRow
					label="Agent avatars"
					description="Show a small astronaut for each agent in the chat list instead of a status icon. It moves while the agent works and changes pose when the agent needs you. Saved on this device."
					value={avatars.on}
					onChange={avatars.setOn}
				/>
				<ChoiceRow
					label="Thinking display"
					description="Auto opens thinking while it streams, then closes it."
					value={prefs.thinking_display_mode || "auto"}
					options={["auto", "preview", "always_expanded", "always_collapsed"]}
					onChange={(v) => save.mutate({ thinking_display_mode: v as UserPreferenceSettings["thinking_display_mode"] })}
				/>
				<ChoiceRow
					label="Shell output display"
					description="Auto opens running commands and commands with output."
					value={prefs.shell_tool_display_mode || "auto"}
					options={["auto", "always_expanded", "always_collapsed"]}
					onChange={(v) => save.mutate({ shell_tool_display_mode: v as UserPreferenceSettings["shell_tool_display_mode"] })}
				/>
				<ChoiceRow
					label="Code diff display"
					description="Auto keeps one-file writes closed and opens edits of more than one file."
					value={prefs.code_diff_display_mode || "auto"}
					options={["auto", "always_expanded", "always_collapsed"]}
					onChange={(v) => save.mutate({ code_diff_display_mode: v as UserPreferenceSettings["code_diff_display_mode"] })}
				/>
				<SettingsSwitchRow
					label="Collapse assistant steps"
					description="On the web, each turn's steps fold into one row with the time the agent worked. The app shows every step for now."
					value={!!prefs.collapse_assistant_steps}
					onChange={(on) => save.mutate({ collapse_assistant_steps: on })}
					disabled={!loaded}
					last
				/>
			</SettingsSection>
			<SettingsSection
				title="Keyboard"
				footer="On a touch keyboard, Return always adds a new line, and the send button sends, as on the web."
			>
				<SettingsSwitchRow
					label="Require Cmd/Ctrl+Enter to send"
					description="On a computer, Enter then adds a new line instead of sending."
					value={prefs.agent_chat_send_shortcut === "modifier_enter"}
					onChange={(on) => save.mutate({ agent_chat_send_shortcut: on ? "modifier_enter" : "enter" })}
					disabled={!loaded}
					last
				/>
			</SettingsSection>
			{save.error ? <SettingsNote tone="danger">{errorText(save.error, "The preference did not save.")}</SettingsNote> : null}
			{debug.data?.user_toggle_allowed ? (
				<SettingsSection title="Debug logs">
					<SettingsSwitchRow
						label="Record debug logs for my chats"
						description={
							debug.data.forced_by_deployment
								? "An administrator turned on debug logs for every chat on this deployment, so this stays on."
								: "Save a detailed trace of your chats: each turn and the raw API requests and responses."
						}
						value={debug.data.forced_by_deployment || debug.data.debug_logging_enabled}
						onChange={(on) => setDebug.mutate(on)}
						disabled={debug.data.forced_by_deployment || setDebug.isPending}
						last
					/>
				</SettingsSection>
			) : null}
		</SettingsPageFrame>
	);
}

const styles = StyleSheet.create({
	value: { fontSize: 15, color: colors.secondaryLabel },
	prompt: { padding: space.md, gap: space.sm },
	buttons: { flexDirection: "row", justifyContent: "flex-end", gap: space.md },
	bold: { fontWeight: "600" },
});
