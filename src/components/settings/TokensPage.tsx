import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { SymbolView } from "expo-symbols";
import { useState } from "react";
import { ActivityIndicator, Alert, Pressable, Share, StyleSheet, Text, View } from "react-native";

import { createToken, deleteToken, getTokenConfig, getTokens } from "@/api/userSettings";
import { useClient } from "@/auth/session";
import {
	allowsCustomLifetime,
	defaultLifetime,
	isZeroTime,
	lifetimeNs,
	lifetimeOptions,
} from "@/settings/userSettingsLogic";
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

const tokensKey = ["settings", "tokens"] as const;

function CreateTokenSheet({ visible, onClose }: { visible: boolean; onClose: () => void }) {
	const client = useClient();
	const queryClient = useQueryClient();
	const config = useQuery({
		queryKey: ["settings", "token-config"],
		queryFn: ({ signal }) => getTokenConfig(client, signal),
		enabled: visible,
	});
	const maxNs = config.data?.max_token_lifetime ?? 0;
	const options = lifetimeOptions(maxNs);
	const [name, setName] = useState("");
	const [days, setDays] = useState<number | "custom" | null>(null);
	const [customDays, setCustomDays] = useState("1");
	const [key, setKey] = useState<string | null>(null);
	const chosen = days ?? defaultLifetime(options)?.days ?? (allowsCustomLifetime(maxNs) ? "custom" : null);
	const custom = Number.parseInt(customDays, 10);
	const maxDays = maxNs > 0 ? Math.floor(maxNs / 86_400_000_000_000) : Number.POSITIVE_INFINITY;
	const lifetimeDays = chosen === "custom" ? (custom >= 1 && custom <= maxDays ? custom : null) : chosen;

	// Not a useMutation: the new key must live only in this sheet's state,
	// never in the mutation cache, and only for the request of this sheet.
	const [creating, setCreating] = useState(false);
	const [createError, setCreateError] = useState<unknown>(null);
	const create = async () => {
		setCreating(true);
		setCreateError(null);
		try {
			const res = await createToken(client, {
				token_name: name.trim(),
				lifetime: lifetimeNs(lifetimeDays ?? 0, maxNs),
				scope: "all",
			});
			setKey(res.key);
			void queryClient.invalidateQueries({ queryKey: tokensKey });
		} catch (err) {
			setCreateError(err);
		} finally {
			setCreating(false);
		}
	};

	const close = () => {
		// The token exists once the request is sent: wait for it, so the user
		// sees the key or the error.
		if (creating) return;
		setName("");
		setDays(null);
		setKey(null);
		setCreateError(null);
		onClose();
	};

	if (key) {
		return (
			<SettingsFormSheet visible={visible} title="Token created" onCancel={close}>
				<SettingsNote>Copy the token now. You cannot see it again.</SettingsNote>
				<View style={styles.keyBox}>
					<Text selectable style={styles.key}>
						{key}
					</Text>
				</View>
				<Pressable
					onPress={() => void Share.share({ message: key })}
					style={({ pressed }) => [styles.share, pressed && settingsStyles.pressed]}
					accessibilityRole="button"
					accessibilityHint="Opens the share sheet, where you can copy the token"
				>
					<SymbolView name="square.and.arrow.up" size={18} tintColor={colors.tint} />
					<Text style={settingsStyles.buttonText}>Copy or share</Text>
				</Pressable>
			</SettingsFormSheet>
		);
	}

	return (
		<SettingsFormSheet
			visible={visible}
			title="Create token"
			onCancel={close}
			onSave={() => void create()}
			saveLabel="Create"
			saving={creating}
			canSave={!!name.trim() && lifetimeDays !== null && !!config.data}
			error={createError ? errorText(createError, "The token was not created.") : null}
		>
			<SettingsNote>Tokens have full access to the Coder API as you.</SettingsNote>
			<SettingsField
				label="Name"
				placeholder="What is this token for?"
				value={name}
				onChangeText={(v) => setName(v.trim())}
				autoCapitalize="none"
				autoCorrect={false}
			/>
			{config.isLoading ? <ActivityIndicator /> : null}
			{config.error ? <SettingsNote tone="danger">{errorText(config.error, "The token rules did not load.")}</SettingsNote> : null}
			{config.data ? (
				<SettingsSection title="Lifetime">
					{options.map((o) => (
						<SettingsRow key={o.label} label={o.label} onPress={() => setDays(o.days)}>
							{chosen === o.days ? <SymbolView name="checkmark" size={16} tintColor={colors.tint} /> : null}
						</SettingsRow>
					))}
					{allowsCustomLifetime(maxNs) ? (
						<SettingsRow label="Custom" onPress={() => setDays("custom")} last>
							{chosen === "custom" ? <SymbolView name="checkmark" size={16} tintColor={colors.tint} /> : null}
						</SettingsRow>
					) : null}
				</SettingsSection>
			) : null}
			{chosen === "custom" ? (
				<SettingsField
					label="Days"
					value={customDays}
					onChangeText={setCustomDays}
					keyboardType="number-pad"
					error={lifetimeDays === null ? `Enter a whole number from 1 to ${Number.isFinite(maxDays) ? maxDays : "any"}.` : null}
				/>
			) : null}
		</SettingsFormSheet>
	);
}

/** The web's Settings → Tokens page: list, create, and delete API tokens. */
export function TokensPage() {
	const client = useClient();
	const queryClient = useQueryClient();
	const [creating, setCreating] = useState(false);
	const tokens = useQuery({ queryKey: tokensKey, queryFn: ({ signal }) => getTokens(client, signal) });
	const remove = useMutation({
		mutationFn: (id: string) => deleteToken(client, id),
		onSettled: () => void queryClient.invalidateQueries({ queryKey: tokensKey }),
		onError: (err) => Alert.alert("The token was not deleted", errorText(err, "Try again.")),
	});
	const confirmDelete = (id: string, name: string) =>
		Alert.alert("Delete token?", `This deletes the token "${name}". Apps that use it stop working.`, [
			{ text: "Cancel", style: "cancel" },
			{ text: "Delete", style: "destructive", onPress: () => remove.mutate(id) },
		]);

	const list = tokens.data ?? [];
	return (
		<SettingsPageFrame title="Tokens" subtitle="Tokens authenticate with the Coder API. The CLI can also make them: coder tokens create.">
			<Pressable
				onPress={() => setCreating(true)}
				style={({ pressed }) => [styles.add, pressed && settingsStyles.pressed]}
				accessibilityRole="button"
			>
				<SymbolView name="plus" size={16} tintColor={colors.tint} />
				<Text style={settingsStyles.buttonText}>Create token</Text>
			</Pressable>
			{tokens.isLoading ? <ActivityIndicator /> : null}
			{tokens.error ? <SettingsNote tone="danger">{errorText(tokens.error, "The tokens did not load.")}</SettingsNote> : null}
			{tokens.data && list.length === 0 ? <SettingsNote>You have no tokens.</SettingsNote> : null}
			{list.length > 0 ? (
				<SettingsSection>
					{list.map((t, i) => (
						<SettingsRow
							key={t.id}
							label={t.token_name || t.id}
							description={`Last used ${isZeroTime(t.last_used) ? "never" : relative(t.last_used)} · Expires ${relative(t.expires_at)} · Created ${relative(t.created_at)}`}
							last={i === list.length - 1}
						>
							<Pressable
								onPress={() => confirmDelete(t.id, t.token_name || t.id)}
								hitSlop={10}
								accessibilityRole="button"
								accessibilityLabel={`Delete token ${t.token_name || t.id}`}
							>
								<SymbolView name="trash" size={18} tintColor={colors.danger} />
							</Pressable>
						</SettingsRow>
					))}
				</SettingsSection>
			) : null}
			<CreateTokenSheet visible={creating} onClose={() => setCreating(false)} />
		</SettingsPageFrame>
	);
}

const styles = StyleSheet.create({
	add: { flexDirection: "row", alignItems: "center", gap: space.sm, minHeight: 44, alignSelf: "flex-start" },
	keyBox: { padding: space.md, borderRadius: 10, backgroundColor: colors.secondaryBackground },
	key: { fontFamily: fonts.mono, fontSize: 14, color: colors.label },
	share: { flexDirection: "row", alignItems: "center", gap: space.sm, minHeight: 44, alignSelf: "flex-start" },
});
