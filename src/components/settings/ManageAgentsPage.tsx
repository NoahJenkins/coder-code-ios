import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import * as WebBrowser from "expo-web-browser";
import { useState } from "react";
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from "react-native";

import {
	getAdminDebugLogging,
	getAdvisor,
	getAllowPersonalOverrides,
	setAdminDebugLogging,
	setAdvisor,
	setAllowPersonalOverrides,
} from "@/api/agentSettings";
import type { AdvisorConfig } from "@/api/typesGenerated";
import { useClient } from "@/auth/session";
import { space } from "@/theme";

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

const wholeNumber = (t: string) => (/^\d+$/.test(t.trim()) ? Number(t.trim()) : null);

function AdvisorForm({ config }: { config: AdvisorConfig }) {
	const client = useClient();
	const queryClient = useQueryClient();
	const [uses, setUses] = useState(String(config.max_uses_per_run));
	const [tokens, setTokens] = useState(String(config.max_output_tokens));
	const save = useMutation({
		mutationFn: (req: { max_uses_per_run: number; max_output_tokens: number }) => setAdvisor(client, req),
		onSettled: () => void queryClient.invalidateQueries({ queryKey: ["settings", "advisor"] }),
	});
	const u = wholeNumber(uses);
	const t = wholeNumber(tokens);
	const dirty = u !== config.max_uses_per_run || t !== config.max_output_tokens;
	return (
		<View style={styles.form}>
			<SettingsField
				label="Uses per turn"
				value={uses}
				onChangeText={setUses}
				keyboardType="number-pad"
				error={u === null ? "Enter a whole number. 0 means no limit." : null}
				help="0 means no limit."
			/>
			<SettingsField
				label="Maximum tokens"
				value={tokens}
				onChangeText={setTokens}
				keyboardType="number-pad"
				error={t === null ? "Enter a whole number. 0 uses the server default." : null}
				help="0 uses the server default."
			/>
			{save.error ? <SettingsNote tone="danger">{errorText(save.error, "The advisor settings did not save.")}</SettingsNote> : null}
			<View style={styles.buttons}>
				<Pressable onPress={() => save.mutate({ max_uses_per_run: 0, max_output_tokens: 0 })} style={settingsStyles.button} accessibilityRole="button">
					<Text style={settingsStyles.buttonText}>Clear</Text>
				</Pressable>
				<Pressable
					onPress={() => u !== null && t !== null && save.mutate({ max_uses_per_run: u, max_output_tokens: t })}
					disabled={!dirty || u === null || t === null || save.isPending}
					style={settingsStyles.button}
					accessibilityRole="button"
				>
					{save.isPending ? <ActivityIndicator /> : <Text style={[settingsStyles.buttonText, styles.bold]}>Save</Text>}
				</Pressable>
			</View>
		</View>
	);
}

/**
 * The web's Manage agents page (AI settings), for deployment administrators.
 * The app has the deployment switches. Providers, models, MCP servers, and
 * the other large sections open in the web UI.
 */
export function ManageAgentsPage() {
	const client = useClient();
	const queryClient = useQueryClient();
	const allow = useQuery({
		queryKey: ["settings", "allow-overrides"],
		queryFn: ({ signal }) => getAllowPersonalOverrides(client, signal),
	});
	const advisor = useQuery({ queryKey: ["settings", "advisor"], queryFn: ({ signal }) => getAdvisor(client, signal) });
	const debug = useQuery({ queryKey: ["settings", "admin-debug"], queryFn: ({ signal }) => getAdminDebugLogging(client, signal) });
	const setAllow = useMutation({
		mutationFn: (on: boolean) => setAllowPersonalOverrides(client, on),
		onSettled: () => void queryClient.invalidateQueries({ queryKey: ["settings", "allow-overrides"] }),
	});
	const setDebug = useMutation({
		mutationFn: (on: boolean) => setAdminDebugLogging(client, on),
		onSettled: () => void queryClient.invalidateQueries({ queryKey: ["settings", "admin-debug"] }),
	});
	const openWeb = (path: string) => void WebBrowser.openBrowserAsync(`${client.baseURL}${path}`);
	const error = allow.error ?? advisor.error ?? debug.error ?? setAllow.error ?? setDebug.error;

	return (
		<SettingsPageFrame title="Manage agents" subtitle="Deployment settings for Coder Agents. Only administrators see this page.">
			{error ? <SettingsNote tone="danger">{errorText(error, "Some settings did not load or save.")}</SettingsNote> : null}
			<SettingsSection>
				{allow.data ? (
					<SettingsSwitchRow
						label="Allow personal model overrides"
						description="Users can choose their own models for agents. Saved choices stay but are ignored while this is off."
						value={allow.data.allow_users}
						onChange={(on) => setAllow.mutate(on)}
						disabled={setAllow.isPending}
					/>
				) : (
					<ActivityIndicator style={styles.spinner} />
				)}
				{debug.data ? (
					<SettingsSwitchRow
						label="Let users record chat debug logs"
						description={
							debug.data.forced_by_deployment
								? "Debug logs are on for the whole deployment, so this setting has no effect now."
								: "Users can turn on detailed traces of their own chats."
						}
						value={debug.data.allow_users}
						onChange={(on) => setDebug.mutate(on)}
						disabled={debug.data.forced_by_deployment || setDebug.isPending}
						last
					/>
				) : null}
			</SettingsSection>
			<SettingsSection title="Advisor">{advisor.data ? <AdvisorForm key={JSON.stringify(advisor.data)} config={advisor.data} /> : <ActivityIndicator style={styles.spinner} />}</SettingsSection>
			<SettingsSection title="In the web UI" footer="These sections are large forms. They open in the browser.">
				<SettingsRow label="Coder Agents (default model and model overrides)" onPress={() => openWeb("/ai/settings/coder-agents")} />
				<SettingsRow label="Providers" onPress={() => openWeb("/ai/settings/providers")} />
				<SettingsRow label="Models" onPress={() => openWeb("/ai/settings/models")} />
				<SettingsRow label="MCP servers" onPress={() => openWeb("/ai/settings/mcp-servers")} last />
			</SettingsSection>
		</SettingsPageFrame>
	);
}

const styles = StyleSheet.create({
	form: { padding: space.md, gap: space.md },
	buttons: { flexDirection: "row", justifyContent: "flex-end", gap: space.md },
	bold: { fontWeight: "600" },
	spinner: { margin: space.md },
});
