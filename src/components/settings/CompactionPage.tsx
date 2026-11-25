import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ActivityIndicator, Alert, Text } from "react-native";

import { getCompactionThresholds, resetCompactionThreshold, setCompactionThreshold } from "@/api/agentSettings";
import { getChatModels } from "@/api/chats";
import type { ChatModel } from "@/api/typesGenerated";
import { useClient } from "@/auth/session";
import { compactsAt, parseThreshold, thresholdLabel } from "@/settings/agentSettingsLogic";
import { colors } from "@/theme";

import { OrgPicker, useOrganizations } from "./OrgPicker";
import { errorText, SettingsNote, SettingsPageFrame, SettingsRow, SettingsSection } from "./SettingsUI";

const thresholdsKey = ["settings", "compaction"] as const;

/**
 * The web's Agents → Settings → Compaction page: at what percent of a
 * model's context window a chat compacts its history. 100 turns it off.
 */
export function CompactionPage() {
	const client = useClient();
	const queryClient = useQueryClient();
	const { list, selected, setSelected } = useOrganizations();
	const orgId = selected?.id;
	const models = useQuery({
		queryKey: ["chat-models", orgId],
		queryFn: ({ signal }) => getChatModels(client, orgId!, signal),
		enabled: !!orgId,
		staleTime: 30_000,
	});
	const thresholds = useQuery({ queryKey: thresholdsKey, queryFn: ({ signal }) => getCompactionThresholds(client, signal) });
	const save = useMutation({
		mutationFn: ({ id, value }: { id: string; value: number | null }) =>
			value === null ? resetCompactionThreshold(client, id) : setCompactionThreshold(client, id, value),
		onSettled: () => void queryClient.invalidateQueries({ queryKey: thresholdsKey }),
		onError: (err) => Alert.alert("The threshold did not save", errorText(err, "Try again.")),
	});

	const overrides = new Map((thresholds.data?.thresholds ?? []).map((t) => [t.model_config_id, t.threshold_percent]));
	const enabled = (models.data?.models ?? []).filter((m) => m.enabled);

	const edit = (m: ChatModel) => {
		const current = overrides.get(m.id);
		Alert.prompt(
			m.display_name || m.model,
			`Default: ${m.compression_threshold}%. Enter a whole number from 0 to 100. 100 turns compaction off.`,
			[
				{ text: "Cancel", style: "cancel" },
				...(current !== undefined
					? [{ text: "Reset to default", onPress: () => save.mutate({ id: m.id, value: null }) }]
					: []),
				{
					text: "Save",
					onPress: (text?: string) => {
						const parsed = parseThreshold(text ?? "");
						if ("error" in parsed) Alert.alert("Not saved", parsed.error);
						else save.mutate({ id: m.id, value: parsed.value });
					},
				},
			],
			"plain-text",
			String(current ?? m.compression_threshold),
			"number-pad",
		);
	};

	return (
		<SettingsPageFrame title="Compaction" subtitle="When a chat compacts its history to stay in the context window.">
			<OrgPicker list={list} selected={selected} onChange={setSelected} />
			{models.isLoading || thresholds.isLoading ? <ActivityIndicator /> : null}
			{models.error || thresholds.error ? (
				<SettingsNote tone="danger">{errorText(models.error ?? thresholds.error, "The models did not load.")}</SettingsNote>
			) : null}
			{models.data && enabled.length === 0 ? <SettingsNote>This organization has no models.</SettingsNote> : null}
			{enabled.length > 0 ? (
				<SettingsSection footer="Tap a model to change its threshold.">
					{enabled.map((m, i) => {
						const percent = overrides.get(m.id) ?? m.compression_threshold;
						const at = compactsAt(m.context_limit, percent);
						return (
							<SettingsRow
								key={m.id}
								label={m.display_name || m.model}
								description={`${m.context_limit.toLocaleString()} tokens${at ? ` · compacts at about ${at.toLocaleString()}` : ""} · default ${m.compression_threshold}%${overrides.has(m.id) ? " · yours" : ""}`}
								onPress={() => edit(m)}
								last={i === enabled.length - 1}
							>
								{save.isPending && save.variables?.id === m.id ? (
									<ActivityIndicator />
								) : (
									<Text style={{ color: overrides.has(m.id) ? colors.tint : colors.secondaryLabel, fontSize: 15 }}>
										{thresholdLabel(percent)}
									</Text>
								)}
							</SettingsRow>
						);
					})}
				</SettingsSection>
			) : null}
		</SettingsPageFrame>
	);
}
