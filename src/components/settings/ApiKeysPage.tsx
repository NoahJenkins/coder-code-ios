import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ActivityIndicator, Alert, Pressable, StyleSheet, Text, View } from "react-native";

import { deleteProviderKey, getProviderKeys, saveProviderKey } from "@/api/agentSettings";
import type { UserAIProviderKeyConfig } from "@/api/typesGenerated";
import { useClient } from "@/auth/session";
import { space } from "@/theme";

import { errorText, SettingsNote, SettingsPageFrame, SettingsRow, SettingsSection, settingsStyles } from "./SettingsUI";

const keysKey = ["settings", "provider-keys"] as const;

const status = (c: UserAIProviderKeyConfig): { badge: string; note?: string } => {
	if (!c.byok_enabled) return { badge: "Personal keys off", note: "Your administrator turned off personal API keys." };
	if (c.has_user_api_key) return { badge: "Key saved" };
	if (c.has_provider_api_key)
		return { badge: "Shared key", note: "The shared deployment key is in use. Add a personal key to use your own." };
	return { badge: "No key", note: "Add a personal API key to use this provider." };
};

/** The web's Agents → Settings → Secrets (API keys) page: your own keys for AI providers. */
export function ApiKeysPage() {
	const client = useClient();
	const queryClient = useQueryClient();
	const keys = useQuery({ queryKey: keysKey, queryFn: ({ signal }) => getProviderKeys(client, signal) });
	const done = () => {
		void queryClient.invalidateQueries({ queryKey: keysKey });
		void queryClient.invalidateQueries({ queryKey: ["chat-models"] });
	};
	const save = useMutation({
		mutationFn: ({ id, key }: { id: string; key: string }) => saveProviderKey(client, id, key),
		onSettled: done,
		onError: (err) => Alert.alert("The key did not save", errorText(err, "Try again.")),
	});
	const remove = useMutation({
		mutationFn: (id: string) => deleteProviderKey(client, id),
		onSettled: done,
		onError: (err) => Alert.alert("The key was not removed", errorText(err, "Try again.")),
	});

	const providers = (keys.data ?? []).filter((c) => c.provider.enabled && !c.provider.deleted);
	const enter = (c: UserAIProviderKeyConfig) =>
		Alert.prompt(
			c.provider.display_name || c.provider.name,
			c.has_user_api_key ? "Enter a new key. It replaces the saved key." : "Enter your API key.",
			[
				{ text: "Cancel", style: "cancel" },
				{ text: "Save", onPress: (v?: string) => v?.trim() && save.mutate({ id: c.provider.id, key: v.trim() }) },
			],
			"secure-text",
		);
	const confirmRemove = (c: UserAIProviderKeyConfig) =>
		Alert.alert(
			"Remove API key?",
			c.has_provider_api_key
				? "Requests then use the shared deployment key."
				: "You then must add a new key to use this provider.",
			[
				{ text: "Cancel", style: "cancel" },
				{ text: "Remove", style: "destructive", onPress: () => remove.mutate(c.provider.id) },
			],
		);

	return (
		<SettingsPageFrame title="Secrets (API keys)" subtitle="Your own API keys for AI providers. You cannot read a key after you save it.">
			{keys.isLoading ? <ActivityIndicator /> : null}
			{keys.error ? <SettingsNote tone="danger">{errorText(keys.error, "The providers did not load.")}</SettingsNote> : null}
			{keys.data && providers.length === 0 ? <SettingsNote>No providers allow personal API keys.</SettingsNote> : null}
			{providers.length > 0 ? (
				<SettingsSection>
					{providers.map((c, i) => {
						const s = status(c);
						const busy =
							(save.isPending && save.variables?.id === c.provider.id) || (remove.isPending && remove.variables === c.provider.id);
						return (
							<SettingsRow
								key={c.provider.id}
								label={c.provider.display_name || c.provider.name}
								description={[s.badge, s.note].filter(Boolean).join(" · ")}
								last={i === providers.length - 1}
							>
								{busy ? (
									<ActivityIndicator />
								) : c.byok_enabled ? (
									<View style={styles.actions}>
										{c.has_user_api_key ? (
											<Pressable onPress={() => confirmRemove(c)} hitSlop={8} accessibilityRole="button">
												<Text style={settingsStyles.destructiveText}>Remove</Text>
											</Pressable>
										) : null}
										<Pressable onPress={() => enter(c)} hitSlop={8} accessibilityRole="button">
											<Text style={settingsStyles.buttonText}>{c.has_user_api_key ? "Replace" : "Add key"}</Text>
										</Pressable>
									</View>
								) : null}
							</SettingsRow>
						);
					})}
				</SettingsSection>
			) : null}
		</SettingsPageFrame>
	);
}

const styles = StyleSheet.create({ actions: { flexDirection: "row", gap: space.md } });
