import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ActionSheetIOS, ActivityIndicator, StyleSheet, Text } from "react-native";

import { getPersonalModelOverrides, updatePersonalModelOverride } from "@/api/agentSettings";
import { getChatModels } from "@/api/chats";
import type { ChatModel, ChatPersonalModelOverride, UpdateUserChatPersonalModelOverrideRequest } from "@/api/typesGenerated";
import { useClient } from "@/auth/session";
import { colors } from "@/theme";

import { OrgPicker, useOrganizations } from "./OrgPicker";
import { errorText, SettingsNote, SettingsPageFrame, SettingsRow, SettingsSection } from "./SettingsUI";

type Context = "root" | "general" | "explore";

const CONTEXTS: { key: Context; title: string; description: string }[] = [
	{ key: "root", title: "Root agent model", description: "The model for new root agents." },
	{ key: "general", title: "General subagent model", description: "The model for delegated agents that can write." },
	{ key: "explore", title: "Explore subagent model", description: "The model for read-only Explore subagents." },
];

const modelName = (m: ChatModel | undefined) => (m ? m.display_name || m.model : undefined);

/** The web's Agents → Settings → Agents page: your model for each kind of agent. */
export function AgentsPage() {
	const client = useClient();
	const queryClient = useQueryClient();
	const { list, selected, setSelected, orgs } = useOrganizations();
	const orgId = selected?.id;
	const overridesKey = ["settings", "model-overrides", orgId];
	const overrides = useQuery({
		queryKey: overridesKey,
		queryFn: ({ signal }) => getPersonalModelOverrides(client, orgId!, signal),
		enabled: !!orgId,
	});
	const models = useQuery({
		queryKey: ["chat-models", orgId],
		queryFn: ({ signal }) => getChatModels(client, orgId!, signal),
		enabled: !!orgId,
		staleTime: 30_000,
	});
	const save = useMutation({
		mutationFn: ({ context, req }: { context: Context; req: UpdateUserChatPersonalModelOverrideRequest }) =>
			updatePersonalModelOverride(client, orgId!, context, req),
		onSettled: () => void queryClient.invalidateQueries({ queryKey: overridesKey }),
	});

	const enabledModels = (models.data?.models ?? []).filter((m) => m.enabled);
	const byId = new Map(enabledModels.map((m) => [m.id, m]));
	const chatDefault = modelName(enabledModels.find((m) => m.is_default)) ?? "Model definition default";

	const label = (context: Context, o: ChatPersonalModelOverride) => {
		if (o.mode === "model") {
			const m = byId.get(o.model_config_id);
			const name = m ? modelName(m) : `Unavailable model (${o.model_config_id})`;
			return o.reasoning_effort ? `${name} · ${o.reasoning_effort}` : name;
		}
		if (o.mode === "deployment_default") {
			if (context === "root") return "Invalid organization default";
			const id = overrides.data?.deployment_defaults[context].model_config_id;
			return `Organization default: ${id ? (modelName(byId.get(id)) ?? "unavailable model") : "chat default fallback"}`;
		}
		return context === "root" ? `Chat default: ${chatDefault}` : "Chat default: your current chat model";
	};

	const choose = (context: Context, title: string) => {
		const defaults: { label: string; req: UpdateUserChatPersonalModelOverrideRequest }[] =
			context === "root"
				? [{ label: `Chat default: ${chatDefault}`, req: { mode: "chat_default", model_config_id: "" } }]
				: [
						{ label: "Organization default", req: { mode: "deployment_default", model_config_id: "" } },
						{ label: "Chat default", req: { mode: "chat_default", model_config_id: "" } },
					];
		const options = [...defaults.map((d) => d.label), ...enabledModels.map((m) => modelName(m)!), "Cancel"];
		ActionSheetIOS.showActionSheetWithOptions({ title, options, cancelButtonIndex: options.length - 1 }, (i) => {
			if (i < defaults.length) return save.mutate({ context, req: defaults[i].req });
			const model = enabledModels[i - defaults.length];
			if (!model) return;
			const efforts = model.reasoning_efforts ?? [];
			if (efforts.length === 0) return save.mutate({ context, req: { mode: "model", model_config_id: model.id } });
			ActionSheetIOS.showActionSheetWithOptions(
				{ title: "Reasoning effort", options: ["Default", ...efforts, "Cancel"], cancelButtonIndex: efforts.length + 1 },
				(j) => {
					if (j > efforts.length) return;
					save.mutate({
						context,
						req: { mode: "model", model_config_id: model.id, ...(j > 0 ? { reasoning_effort: efforts[j - 1] } : {}) },
					});
				},
			);
		});
	};

	const loading = orgs.isLoading || overrides.isLoading || models.isLoading;
	const error = orgs.error ?? overrides.error ?? models.error;
	return (
		<SettingsPageFrame title="Agents" subtitle="Choose the model for each kind of agent.">
			<OrgPicker list={list} selected={selected} onChange={setSelected} />
			{loading ? <ActivityIndicator /> : null}
			{error ? <SettingsNote tone="danger">{errorText(error, "The agent settings did not load.")}</SettingsNote> : null}
			{list.length === 0 && orgs.data ? <SettingsNote>You are not in an organization.</SettingsNote> : null}
			{overrides.data && !overrides.data.enabled ? (
				<SettingsNote>An administrator turned off personal model choices. Your saved choices stay, but agents do not use them.</SettingsNote>
			) : null}
			{models.data && enabledModels.length === 0 ? <SettingsNote>This organization has no models.</SettingsNote> : null}
			{save.error ? <SettingsNote tone="danger">{errorText(save.error, "The model choice did not save.")}</SettingsNote> : null}
			{overrides.data ? (
				<SettingsSection>
					{CONTEXTS.map((c, i) => (
						<SettingsRow
							key={c.key}
							label={c.title}
							description={`${c.description}\n${label(c.key, overrides.data[c.key])}`}
							onPress={overrides.data.enabled && enabledModels.length > 0 ? () => choose(c.key, c.title) : undefined}
							last={i === CONTEXTS.length - 1}
						>
							{save.isPending && save.variables?.context === c.key ? (
								<ActivityIndicator />
							) : overrides.data.enabled ? (
								<Text style={styles.change}>Change</Text>
							) : null}
						</SettingsRow>
					))}
				</SettingsSection>
			) : null}
		</SettingsPageFrame>
	);
}

const styles = StyleSheet.create({ change: { fontSize: 15, color: colors.tint } });
