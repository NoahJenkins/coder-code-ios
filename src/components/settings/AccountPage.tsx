import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from "react-native";

import { getEntitlements, getMe, getMyGroups, getPermissions, updateProfile } from "@/api/userSettings";
import type { User } from "@/api/typesGenerated";
import { useClient } from "@/auth/session";
import { usernameError } from "@/settings/userSettingsLogic";
import { colors, space } from "@/theme";

import {
	errorText,
	SettingsField,
	SettingsNote,
	SettingsPageFrame,
	SettingsRow,
	SettingsSection,
	settingsStyles,
} from "./SettingsUI";

export const meKey = ["settings", "me"] as const;
export const permissionsKey = ["settings", "permissions"] as const;
export const entitlementsKey = ["settings", "entitlements"] as const;

function AccountForm({ me, canEditUsername }: { me: User; canEditUsername: boolean }) {
	const client = useClient();
	const queryClient = useQueryClient();
	const [username, setUsername] = useState(me.username);
	const [name, setName] = useState(me.name ?? "");
	const [saved, setSaved] = useState(false);
	const save = useMutation({
		mutationFn: () =>
			updateProfile(client, {
				username: username.trim(),
				name: name.trim(),
				avatar_url: me.avatar_url ?? "",
			}),
		onSuccess: (user) => {
			queryClient.setQueryData(meKey, user);
			setSaved(true);
		},
	});
	const nameError = canEditUsername ? usernameError(username.trim()) : null;
	const dirty = username.trim() !== me.username || name.trim() !== (me.name ?? "");
	return (
		<View style={styles.form}>
			<SettingsField label="Email" value={me.email} editable={false} />
			<SettingsField
				label="Username"
				value={username}
				onChangeText={(v) => {
					setUsername(v.trim());
					setSaved(false);
				}}
				editable={canEditUsername}
				autoCapitalize="none"
				autoCorrect={false}
				error={nameError}
				help={canEditUsername ? undefined : "Only an administrator can change your username."}
			/>
			<SettingsField
				label="Name"
				value={name}
				onChangeText={(v) => {
					setName(v);
					setSaved(false);
				}}
				autoCorrect={false}
				help='Optional. Templates can read it as "data.coder_workspace_owner.me.full_name".'
			/>
			{save.error ? (
				<SettingsNote tone="danger">{errorText(save.error, "Your account did not update.")}</SettingsNote>
			) : null}
			<Pressable
				onPress={() => save.mutate()}
				disabled={!dirty || !!nameError || save.isPending}
				style={({ pressed }) => [
					styles.button,
					(!dirty || !!nameError) && styles.disabled,
					pressed && settingsStyles.pressed,
				]}
				accessibilityRole="button"
				accessibilityState={{ disabled: !dirty || !!nameError }}
			>
				{save.isPending ? (
					<ActivityIndicator color="white" />
				) : (
					<Text style={styles.buttonText}>{saved && !dirty ? "Saved" : "Update account"}</Text>
				)}
			</Pressable>
		</View>
	);
}

/** The web's Settings → Account page: email, username, and name, and your groups. */
export function AccountPage() {
	const client = useClient();
	const me = useQuery({
		queryKey: meKey,
		queryFn: ({ signal }) => getMe(client, signal),
	});
	const perms = useQuery({
		queryKey: permissionsKey,
		queryFn: ({ signal }) => getPermissions(client, signal),
	});
	const entitlements = useQuery({
		queryKey: entitlementsKey,
		queryFn: ({ signal }) => getEntitlements(client, signal),
	});
	const showGroups = !!entitlements.data?.features.user_role_management?.enabled;
	const groups = useQuery({
		queryKey: ["settings", "groups", me.data?.id],
		queryFn: ({ signal }) => getMyGroups(client, me.data!.id, signal),
		enabled: !!me.data && showGroups,
	});

	if (me.isLoading) {
		return (
			<SettingsPageFrame title="Account">
				<ActivityIndicator />
			</SettingsPageFrame>
		);
	}
	if (!me.data) {
		return (
			<SettingsPageFrame title="Account">
				<SettingsNote tone="danger">{errorText(me.error, "Your account did not load.")}</SettingsNote>
			</SettingsPageFrame>
		);
	}

	return (
		<SettingsPageFrame title="Account" subtitle="Update your account info.">
			<AccountForm key={me.data.id} me={me.data} canEditUsername={!!perms.data?.updateUsers} />

			{showGroups ? (
				<SettingsSection
					title="Your groups"
					footer={
						groups.data ? `You are in ${groups.data.length} group${groups.data.length === 1 ? "" : "s"}.` : undefined
					}
				>
					{groups.isLoading ? <ActivityIndicator style={styles.spinner} /> : null}
					{groups.error ? (
						<SettingsNote tone="danger">{errorText(groups.error, "Your groups did not load.")}</SettingsNote>
					) : null}
					{(groups.data ?? []).map((g, i, all) => (
						<SettingsRow
							key={g.id}
							label={g.display_name || g.name}
							description={`${g.total_member_count} member${g.total_member_count === 1 ? "" : "s"}`}
							last={i === all.length - 1}
						/>
					))}
				</SettingsSection>
			) : null}
		</SettingsPageFrame>
	);
}

const styles = StyleSheet.create({
	form: { gap: space.md },
	button: {
		minHeight: 48,
		borderRadius: 12,
		alignItems: "center",
		justifyContent: "center",
		backgroundColor: colors.tint,
	},
	buttonText: { color: "white", fontSize: 17, fontWeight: "600" },
	disabled: { opacity: 0.45 },
	spinner: { margin: space.md },
});
