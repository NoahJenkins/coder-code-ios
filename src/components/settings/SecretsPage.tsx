import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { SymbolView } from "expo-symbols";
import { useState } from "react";
import { ActivityIndicator, Alert, Pressable, StyleSheet, Switch, Text, View } from "react-native";

import type { UpdateUserSecretRequest, UserSecret } from "@/api/typesGenerated";
import { createSecret, deleteSecret, getSecrets, importSecrets, updateSecret } from "@/api/userSettings";
import { useClient, useSession } from "@/auth/session";
import { filePathError, secretCanEnable, secretDelivery } from "@/settings/userSettingsLogic";
import { colors, fonts, space } from "@/theme";

import {
	errorText,
	relative,
	SettingsField,
	SettingsFormSheet,
	SettingsNote,
	SettingsPageFrame,
	SettingsRow,
	SettingsSection,
	settingsStyles,
} from "./SettingsUI";

/*
 * The web reads "file path delivery" from its page's metadata; no API gives
 * it to the app. The app assumes it is on, as the web does by default, and
 * shows the server's error if the deployment has turned it off.
 */
const FILE_PATH_ENABLED = true;
const MASK = "••••••••••••••••";

type Editing = { kind: "new" } | { kind: "edit"; secret: UserSecret } | { kind: "import" } | null;

function SecretSheet({ editing, onClose, userId }: { editing: Editing; onClose: () => void; userId: string }) {
	const client = useClient();
	const queryClient = useQueryClient();
	const secret = editing?.kind === "edit" ? editing.secret : null;
	const [name, setName] = useState(secret?.name ?? "");
	const [envName, setEnvName] = useState(secret?.env_name ?? "");
	const [filePath, setFilePath] = useState(secret?.file_path ?? "");
	const [value, setValue] = useState("");
	const [description, setDescription] = useState(secret?.description ?? "");
	const [clearValue, setClearValue] = useState(false);

	const save = useMutation({
		mutationFn: async () => {
			if (!secret) {
				return createSecret(client, userId, {
					name: name.trim(),
					value,
					...(description.trim() ? { description: description.trim() } : {}),
					...(envName.trim() ? { env_name: envName.trim() } : {}),
					...(filePath.trim() ? { file_path: filePath.trim() } : {}),
				});
			}
			const req: { -readonly [K in keyof UpdateUserSecretRequest]: UpdateUserSecretRequest[K] } = {};
			if (clearValue) req.value = "";
			else if (value) req.value = value;
			if (description.trim() !== secret.description) req.description = description.trim();
			if (envName.trim() !== secret.env_name) req.env_name = envName.trim();
			if (filePath.trim() !== secret.file_path) req.file_path = filePath.trim();
			// A secret with no way to reach the workspace cannot stay on.
			if (secret.enabled && !secretCanEnable({ env_name: envName.trim(), file_path: filePath.trim() }, FILE_PATH_ENABLED)) {
				req.enabled = false;
			}
			return updateSecret(client, userId, secret.name, req);
		},
		onSuccess: () => {
			void queryClient.invalidateQueries({ queryKey: ["settings", "secrets"] });
			onClose();
		},
	});

	const remove = useMutation({
		mutationFn: () => deleteSecret(client, userId, secret!.name),
		onSuccess: () => {
			void queryClient.invalidateQueries({ queryKey: ["settings", "secrets"] });
			onClose();
		},
	});

	const pathError = filePathError(filePath.trim());
	const changed = secret
		? clearValue ||
			!!value ||
			description.trim() !== secret.description ||
			envName.trim() !== secret.env_name ||
			filePath.trim() !== secret.file_path
		: true;
	const canSave = !!name.trim() && (secret ? true : !!value) && !pathError && changed;

	return (
		<SettingsFormSheet
			visible={!!editing}
			title={secret ? "Edit secret" : "Add secret"}
			onCancel={onClose}
			onSave={() => save.mutate()}
			saveLabel={secret ? "Update" : "Save"}
			saving={save.isPending}
			canSave={canSave}
			error={
				save.error
					? errorText(save.error, "The secret was not saved.")
					: remove.error
						? errorText(remove.error, "The secret was not deleted.")
						: null
			}
		>
			<SettingsNote>You cannot read a secret value after you save it.</SettingsNote>
			<SettingsField
				label="Name"
				placeholder="Secret name"
				value={name}
				onChangeText={setName}
				editable={!secret}
				autoCapitalize="none"
				autoCorrect={false}
				help={secret ? "You cannot change the name." : undefined}
			/>
			<SettingsField
				label="Environment variable"
				placeholder="SERVICE_TOKEN"
				value={envName}
				onChangeText={setEnvName}
				autoCapitalize="characters"
				autoCorrect={false}
				help="Optional. Your workspaces get the secret in an environment variable with this name."
			/>
			<SettingsField
				label="File path"
				placeholder="~/api-key.txt"
				value={filePath}
				onChangeText={setFilePath}
				autoCapitalize="none"
				autoCorrect={false}
				error={pathError}
				help="Optional. Your workspaces get the secret in a file at this path. Start it with ~/ or /."
			/>
			<SettingsField
				label="Value"
				placeholder={secret ? (clearValue ? "The value will be cleared" : MASK) : "Enter the secret value"}
				value={value}
				onChangeText={(v) => {
					setValue(v);
					setClearValue(false);
				}}
				secureTextEntry
				autoCapitalize="none"
				autoCorrect={false}
				textContentType="none"
				autoComplete="off"
				importantForAutofill="no"
				help={secret ? "Leave it empty to keep the saved value." : undefined}
			/>
			{secret ? (
				<Pressable
					onPress={() => {
						setClearValue((c) => !c);
						setValue("");
					}}
					style={settingsStyles.button}
					accessibilityRole="button"
				>
					<Text style={settingsStyles.buttonText}>{clearValue ? "Keep the saved value" : "Clear the saved value"}</Text>
				</Pressable>
			) : null}
			<SettingsField label="Description" placeholder="Optional" value={description} onChangeText={setDescription} multiline />
			{secret ? (
				<Pressable
					onPress={() =>
						Alert.alert(
							"Delete secret?",
							`You cannot undo this. Workspaces that use "${secret.name}" do not get it when they start again.`,
							[
								{ text: "Cancel", style: "cancel" },
								{ text: "Delete", style: "destructive", onPress: () => remove.mutate() },
							],
						)
					}
					style={settingsStyles.button}
					accessibilityRole="button"
				>
					{remove.isPending ? <ActivityIndicator /> : <Text style={settingsStyles.destructiveText}>Delete secret</Text>}
				</Pressable>
			) : null}
		</SettingsFormSheet>
	);
}

const FORMATS = ["env", "json", "yaml"] as const;

function ImportSheet({ visible, onClose, userId }: { visible: boolean; onClose: () => void; userId: string }) {
	const client = useClient();
	const queryClient = useQueryClient();
	const [format, setFormat] = useState<(typeof FORMATS)[number]>("env");
	const [content, setContent] = useState("");
	const run = useMutation({
		mutationFn: () => importSecrets(client, userId, { format, content }),
		onSuccess: (made) => {
			void queryClient.invalidateQueries({ queryKey: ["settings", "secrets"] });
			setContent("");
			onClose();
			Alert.alert("Secrets imported", `${made.length} secret${made.length === 1 ? "" : "s"} imported.`);
		},
	});
	return (
		<SettingsFormSheet
			visible={visible}
			title="Import secrets"
			onCancel={onClose}
			onSave={() => run.mutate()}
			saveLabel="Import"
			saving={run.isPending}
			canSave={!!content.trim() && content.length <= 1024 * 1024}
			error={run.error ? errorText(run.error, "The secrets were not imported.") : null}
		>
			<SettingsSection title="Format">
				{FORMATS.map((f, i) => (
					<SettingsRow key={f} label={f === "env" ? ".env" : f.toUpperCase()} onPress={() => setFormat(f)} last={i === FORMATS.length - 1}>
						{format === f ? <SymbolView name="checkmark" size={16} tintColor={colors.tint} /> : null}
					</SettingsRow>
				))}
			</SettingsSection>
			<SettingsField
				label="Content"
				placeholder={format === "env" ? "API_KEY=…" : "Paste the file content"}
				value={content}
				onChangeText={setContent}
				multiline
				autoCapitalize="none"
				autoCorrect={false}
				style={{ fontFamily: fonts.mono, minHeight: 200 }}
				help="Paste up to 1 MiB."
			/>
		</SettingsFormSheet>
	);
}

/** The web's Settings → Secrets page: secrets that your workspaces get when they start. */
export function SecretsPage() {
	const client = useClient();
	const queryClient = useQueryClient();
	const { state } = useSession();
	const userId = state.status === "signedIn" ? (state.user?.id ?? "me") : "me";
	const [editing, setEditing] = useState<Editing>(null);
	const secrets = useQuery({
		queryKey: ["settings", "secrets", userId],
		queryFn: ({ signal }) => getSecrets(client, userId, signal),
	});
	const toggle = useMutation({
		mutationFn: (s: UserSecret) => updateSecret(client, userId, s.name, { enabled: !s.enabled }),
		onSettled: () => void queryClient.invalidateQueries({ queryKey: ["settings", "secrets"] }),
		onError: (err) => Alert.alert("The secret did not change", errorText(err, "Try again.")),
	});
	const list = secrets.data ?? [];

	return (
		<SettingsPageFrame
			title="Secrets"
			subtitle="Workspaces that you own get these secrets as environment variables or files when they start. Each name and path must be unique."
		>
			<View style={styles.actions}>
				<Pressable onPress={() => setEditing({ kind: "new" })} style={styles.action} accessibilityRole="button">
					<SymbolView name="plus" size={16} tintColor={colors.tint} />
					<Text style={settingsStyles.buttonText}>Add secret</Text>
				</Pressable>
				<Pressable onPress={() => setEditing({ kind: "import" })} style={styles.action} accessibilityRole="button">
					<SymbolView name="square.and.arrow.down" size={16} tintColor={colors.tint} />
					<Text style={settingsStyles.buttonText}>Import</Text>
				</Pressable>
			</View>
			{secrets.isLoading ? <ActivityIndicator /> : null}
			{secrets.error ? <SettingsNote tone="danger">{errorText(secrets.error, "The secrets did not load.")}</SettingsNote> : null}
			{secrets.data && list.length === 0 ? <SettingsNote>You have no secrets yet.</SettingsNote> : null}
			{list.length > 0 ? (
				<SettingsSection>
					{list.map((s, i) => {
						const canEnable = secretCanEnable(s, FILE_PATH_ENABLED);
						const where = [s.env_name && `$${s.env_name}`, s.file_path].filter(Boolean).join(" · ") || "Not injected";
						return (
							<SettingsRow
								key={s.id}
								label={s.name}
								description={`${where} · ${secretDelivery(s, FILE_PATH_ENABLED)} · updated ${relative(s.updated_at)}${s.description ? `\n${s.description}` : ""}`}
								onPress={() => setEditing({ kind: "edit", secret: s })}
								last={i === list.length - 1}
							>
								<Switch
									value={s.enabled}
									onValueChange={() => toggle.mutate(s)}
									disabled={toggle.isPending || (!s.enabled && !canEnable)}
									accessibilityLabel={`${s.name} enabled`}
									accessibilityHint={canEnable ? undefined : "Add an environment variable or a file path first."}
								/>
							</SettingsRow>
						);
					})}
				</SettingsSection>
			) : null}
			{editing && editing.kind !== "import" ? (
				<SecretSheet
					key={editing.kind === "edit" ? editing.secret.id : "new"}
					editing={editing}
					onClose={() => setEditing(null)}
					userId={userId}
				/>
			) : null}
			<ImportSheet visible={editing?.kind === "import"} onClose={() => setEditing(null)} userId={userId} />
		</SettingsPageFrame>
	);
}

const styles = StyleSheet.create({
	actions: { flexDirection: "row", gap: space.lg },
	action: { flexDirection: "row", alignItems: "center", gap: space.sm, minHeight: 44 },
});
