import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { SymbolView } from "expo-symbols";
import { useState } from "react";
import { ActivityIndicator, Alert, Pressable, StyleSheet, Switch, Text } from "react-native";

import {
	createMySkill,
	deleteMySkill,
	getMySkill,
	getMySkills,
	getOrgSkillPreferences,
	getOrgSkills,
	updateMySkill,
	updateOrgSkillPreferences,
} from "@/api/agentSettings";
import type { SkillMetadata } from "@/api/typesGenerated";
import { useClient } from "@/auth/session";
import {
	editSkillMarkdown,
	MAX_PERSONAL_SKILLS,
	skillBody,
	skillMarkdown,
	skillNameError,
	skillSizeText,
	skillTooLarge,
} from "@/settings/agentSettingsLogic";
import { colors, fonts, space } from "@/theme";

import { OrgPicker, useOrganizations } from "./OrgPicker";
import {
	errorText,
	relative,
	SettingsField,
	SettingsFormSheet,
	SettingsNote,
	SettingsPageFrame,
	SettingsRow,
	SettingsSection,
	SettingsSwitchRow,
	settingsStyles,
} from "./SettingsUI";

const mineKey = ["settings", "skills", "me"] as const;

function SkillSheet({
	editing,
	taken,
	onClose,
}: {
	editing: SkillMetadata | "new";
	taken: string[];
	onClose: () => void;
}) {
	const client = useClient();
	const queryClient = useQueryClient();
	const existing = editing === "new" ? null : editing;
	const detail = useQuery({
		queryKey: ["settings", "skills", "me", existing?.name],
		queryFn: ({ signal }) => getMySkill(client, existing!.name, signal),
		enabled: !!existing,
	});
	const [name, setName] = useState(existing?.name ?? "");
	const [description, setDescription] = useState(existing?.description ?? "");
	const [body, setBody] = useState<string | null>(existing ? null : "");
	const shownBody = body ?? (detail.data ? skillBody(detail.data.content) : "");
	const content =
		existing && detail.data
			? editSkillMarkdown(detail.data.content, name, description, shownBody)
			: skillMarkdown(name, description, shownBody);
	const nameError = existing ? null : skillNameError(name.trim(), taken);

	const save = useMutation({
		mutationFn: () =>
			existing ? updateMySkill(client, existing.name, { content }) : createMySkill(client, { content }),
		onSuccess: () => {
			void queryClient.invalidateQueries({ queryKey: mineKey });
			onClose();
		},
	});

	return (
		<SettingsFormSheet
			visible
			title={existing ? "Edit skill" : "New skill"}
			onCancel={onClose}
			onSave={() => save.mutate()}
			saveLabel={existing ? "Save" : "Create"}
			saving={save.isPending}
			canSave={!nameError && !!shownBody.trim() && !skillTooLarge(content) && (!existing || !!detail.data)}
			error={
				save.error
					? errorText(save.error, "The skill was not saved.")
					: detail.error
						? errorText(detail.error, "The skill did not load.")
						: null
			}
		>
			<SettingsField
				label="Name"
				placeholder="review-database-query"
				value={name}
				onChangeText={setName}
				editable={!existing}
				autoCapitalize="none"
				autoCorrect={false}
				error={name ? nameError : null}
				help={existing ? "You cannot change the name." : undefined}
			/>
			<SettingsField
				label="Description"
				placeholder="When to use this skill"
				value={description}
				onChangeText={setDescription}
				multiline
			/>
			{existing && detail.isLoading ? <ActivityIndicator /> : null}
			<SettingsField
				label="Instructions"
				value={shownBody}
				onChangeText={setBody}
				multiline
				autoCapitalize="none"
				autoCorrect={false}
				style={{ fontFamily: fonts.mono, minHeight: 240 }}
				error={skillTooLarge(content) ? "The skill is larger than 64 KiB." : null}
				help={skillSizeText(content)}
			/>
		</SettingsFormSheet>
	);
}

/** The web's Agents → Settings → Skills page: your skills, and your organization's. */
export function SkillsPage() {
	const client = useClient();
	const queryClient = useQueryClient();
	const [editing, setEditing] = useState<SkillMetadata | "new" | null>(null);
	const mine = useQuery({ queryKey: mineKey, queryFn: ({ signal }) => getMySkills(client, signal) });
	const { list: orgs, selected, setSelected } = useOrganizations();
	const orgId = selected?.id;
	const orgSkills = useQuery({
		queryKey: ["settings", "skills", "org", orgId],
		queryFn: ({ signal }) => getOrgSkills(client, orgId!, signal),
		enabled: !!orgId,
	});
	const prefsKey = ["settings", "skill-prefs", orgId];
	const prefs = useQuery({
		queryKey: prefsKey,
		queryFn: ({ signal }) => getOrgSkillPreferences(client, orgId!, signal),
		enabled: !!orgId,
	});

	const toggle = useMutation({
		mutationFn: (s: SkillMetadata) => updateMySkill(client, s.name, { enabled: !s.enabled }),
		onSettled: () => void queryClient.invalidateQueries({ queryKey: mineKey }),
		onError: (err) => Alert.alert("The skill did not change", errorText(err, "Try again.")),
	});
	const remove = useMutation({
		mutationFn: (name: string) => deleteMySkill(client, name),
		onSettled: () => void queryClient.invalidateQueries({ queryKey: mineKey }),
		onError: (err) => Alert.alert("The skill was not deleted", errorText(err, "Try again.")),
	});
	const setPrefs = useMutation({
		mutationFn: (req: Parameters<typeof updateOrgSkillPreferences>[2]) => updateOrgSkillPreferences(client, orgId!, req),
		onSuccess: (data) => queryClient.setQueryData(prefsKey, data),
		onError: (err) => Alert.alert("The preference did not save", errorText(err, "Try again.")),
	});

	const myList = [...(mine.data ?? [])].sort((a, b) => a.name.localeCompare(b.name, "en-US"));
	const atLimit = myList.length >= MAX_PERSONAL_SKILLS;
	const enabledOrgSkills = (orgSkills.data ?? []).filter((s) => s.enabled);
	const p = prefs.data;
	const confirmDelete = (name: string) =>
		Alert.alert("Delete skill?", `Agents can no longer use "${name}". You cannot undo this.`, [
			{ text: "Cancel", style: "cancel" },
			{ text: "Delete skill", style: "destructive", onPress: () => remove.mutate(name) },
		]);

	return (
		<SettingsPageFrame title="Skills" subtitle="Instructions that agents can use in your chats.">
			<Pressable
				onPress={() => setEditing("new")}
				disabled={atLimit}
				style={({ pressed }) => [styles.add, atLimit && styles.disabled, pressed && settingsStyles.pressed]}
				accessibilityRole="button"
			>
				<SymbolView name="plus" size={16} tintColor={colors.tint} />
				<Text style={settingsStyles.buttonText}>Add skill</Text>
			</Pressable>
			{atLimit ? <SettingsNote>You have {MAX_PERSONAL_SKILLS} skills, the maximum. Delete one to add another.</SettingsNote> : null}
			{mine.isLoading ? <ActivityIndicator /> : null}
			{mine.error ? <SettingsNote tone="danger">{errorText(mine.error, "Your skills did not load.")}</SettingsNote> : null}
			<SettingsSection title="Personal skills">
				{mine.data && myList.length === 0 ? <SettingsNote>You have no personal skills yet.</SettingsNote> : null}
				{myList.map((s, i) => (
					<SettingsRow
						key={s.id}
						label={s.name}
						description={`${s.description || "No description"}\nUpdated ${relative(s.updated_at)}`}
						onPress={() =>
							Alert.alert(s.name, undefined, [
								{ text: "Edit", onPress: () => setEditing(s) },
								{ text: "Delete", style: "destructive", onPress: () => confirmDelete(s.name) },
								{ text: "Cancel", style: "cancel" },
							])
						}
						last={i === myList.length - 1}
					>
						<Switch
							value={s.enabled}
							onValueChange={() => toggle.mutate(s)}
							disabled={toggle.isPending}
							accessibilityLabel={`${s.name} enabled`}
						/>
					</SettingsRow>
				))}
			</SettingsSection>

			{enabledOrgSkills.length > 0 || orgs.length > 1 ? (
				<>
					<OrgPicker list={orgs} selected={selected} onChange={setSelected} />
					<SettingsSection title="From your organization" footer="An administrator manages these skills.">
						{p?.members_can_disable_skills ? (
							<SettingsSwitchRow
								label="Use organization skills in my chats"
								value={!p.all_skills_disabled}
								onChange={(on) => setPrefs.mutate({ all_skills_disabled: !on })}
								disabled={setPrefs.isPending}
								last={enabledOrgSkills.length === 0}
							/>
						) : null}
						{enabledOrgSkills.length === 0 ? (
							<SettingsNote>This organization has no skills.</SettingsNote>
						) : (
							enabledOrgSkills.map((s, i) => (
								<SettingsRow
									key={s.id}
									label={s.name}
									description={s.description || "No description"}
									last={i === enabledOrgSkills.length - 1}
								>
									{p?.members_can_disable_skills ? (
										<Switch
											value={!p.all_skills_disabled && !p.disabled_skill_ids.includes(s.id)}
											onValueChange={(on) => setPrefs.mutate({ skills: { [s.id]: on } })}
											disabled={p.all_skills_disabled || setPrefs.isPending}
											accessibilityLabel={`Use ${s.name} in my chats`}
										/>
									) : null}
								</SettingsRow>
							))
						)}
					</SettingsSection>
				</>
			) : null}
			{editing ? (
				<SkillSheet
					key={editing === "new" ? "new" : editing.id}
					editing={editing}
					taken={myList.map((s) => s.name)}
					onClose={() => setEditing(null)}
				/>
			) : null}
		</SettingsPageFrame>
	);
}

const styles = StyleSheet.create({
	add: { flexDirection: "row", alignItems: "center", gap: space.sm, minHeight: 44, alignSelf: "flex-start" },
	disabled: { opacity: 0.4 },
});
