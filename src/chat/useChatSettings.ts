import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

import { getChatHarnesses, getChatModels, updateChatHarness } from "@/api/chats";
import type { Chat, ChatHarnessConfigOption, ChatPlanMode } from "@/api/typesGenerated";
import { useClient } from "@/auth/session";

import { type ModelChoice, harnessValue, modelChoices, pickEffort, pickModel, planModeOn } from "./settings";

/** The values a message to the built-in agent carries. */
export interface MessageSettings {
	model_config_id?: string;
	reasoning_effort?: string;
	plan_mode?: ChatPlanMode;
}

export type ChatSettings =
	| { kind: "none" }
	| {
			kind: "builtIn";
			models: readonly ModelChoice[];
			model: ModelChoice | undefined;
			effort: string | undefined;
			/** Plan mode for the next message, as the switch shows it. */
			planMode: boolean;
			/**
			 * Plan mode cannot change while a turn runs: coderd keeps one
			 * plan mode per chat, so messages sent during a turn would
			 * share whichever mode came last.
			 */
			planModeLocked: boolean;
			loading: boolean;
			error: string | null;
			setModel: (id: string) => void;
			setEffort: (effort: string) => void;
			setPlanMode: (on: boolean) => void;
			/**
			 * What the next message sends. Model, effort, and plan mode go
			 * with the message, so a new turn runs with what the controls
			 * show. Plan mode is sent only when the user changed it here and
			 * no turn runs.
			 */
			messageSettings: () => MessageSettings;
			/** Records a plan mode that a sent message set. */
			sent: (settings: MessageSettings) => void;
	  }
	| {
			kind: "harness";
			options: readonly ChatHarnessConfigOption[];
			value: (option: ChatHarnessConfigOption) => string;
			pending: string | null;
			loading: boolean;
			error: string | null;
			/** Applies one option to the harness session at once (running or idle). */
			set: (optionId: string, value: string) => Promise<void>;
	  };

/**
 * The model, reasoning effort, and plan mode of a built-in agent chat, or
 * the config options of a harness chat, and how to change them after the
 * chat started.
 */
export function useChatSettings(chat: Chat | undefined, busy = false): ChatSettings {
	const client = useClient();
	const queryClient = useQueryClient();
	const harness = chat?.harness;
	const [chosenModel, setChosenModel] = useState<string | undefined>();
	const [chosenEffort, setChosenEffort] = useState<string | undefined>();
	const [pending, setPending] = useState<string | null>(null);
	const [error, setError] = useState<string | null>(null);
	// Plan mode the user set on this screen; until then, the chat's own.
	const [chosenPlan, setChosenPlan] = useState<boolean | undefined>();

	const catalog = useQuery({
		queryKey: ["chat-models", chat?.organization_id],
		queryFn: ({ signal }) => getChatModels(client, chat?.organization_id as string, signal),
		enabled: !!chat && !harness,
		staleTime: 60_000,
	});
	const harnesses = useQuery({
		queryKey: ["harnesses", chat?.workspace_id],
		queryFn: () => getChatHarnesses(client, chat?.workspace_id as string),
		enabled: !!harness && !!chat?.workspace_id,
		staleTime: 60_000,
	});

	if (!chat) return { kind: "none" };

	if (harness) {
		const offered = harnesses.data?.find((h) => h.slug === harness.slug);
		return {
			kind: "harness",
			options: offered?.config_options ?? [],
			value: (option) => harnessValue(option, harness.config),
			pending,
			loading: harnesses.isLoading,
			error: error ?? (harnesses.error ? (harnesses.error as Error).message : null),
			set: async (optionId, value) => {
				setPending(optionId);
				setError(null);
				try {
					const updated = await updateChatHarness(client, chat.id, { config: { [optionId]: value } });
					queryClient.setQueryData<Chat>(["chat", chat.id], (prev) => (prev ? { ...prev, harness: updated } : prev));
				} catch (err) {
					setError(err instanceof Error ? err.message : "The setting did not change.");
				} finally {
					setPending(null);
				}
			},
		};
	}

	const models = modelChoices(catalog.data);
	const model = pickModel(models, catalog.data, chosenModel ?? chat.last_model_config_id);
	// A new model keeps the chosen effort only when it offers it.
	const effort = model
		? pickEffort(chosenEffort ?? chat.last_reasoning_effort, model.efforts, model.defaultEffort)
		: undefined;
	return {
		kind: "builtIn",
		models,
		model,
		effort,
		// While a turn runs, the switch shows the chat's own mode.
		planMode: busy ? planModeOn(chat) : (chosenPlan ?? planModeOn(chat)),
		planModeLocked: busy,
		loading: catalog.isLoading,
		error: catalog.error ? (catalog.error as Error).message : null,
		setModel: setChosenModel,
		setEffort: setChosenEffort,
		setPlanMode: setChosenPlan,
		messageSettings: () => ({
			model_config_id: model?.id,
			reasoning_effort: effort,
			// coderd sets the chat's plan mode with the message: "plan" on, ""
			// off (codersdk.CreateChatMessageRequest; the generated type lists
			// only "plan"). Omitted: no change.
			plan_mode: !busy && chosenPlan !== undefined ? ((chosenPlan ? "plan" : "") as ChatPlanMode) : undefined,
		}),
		sent: (settings) => {
			if (settings.plan_mode === undefined) return;
			const plan = settings.plan_mode === "plan" ? "plan" : undefined;
			queryClient.setQueryData<Chat>(["chat", chat.id], (prev) => (prev ? { ...prev, plan_mode: plan } : prev));
		},
	};
}
