import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

import { getChat, getChatHarnesses, getChatMessages, getChatModels, updateChatHarness } from "@/api/chats";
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
			 * Plan mode cannot change while a turn runs or messages wait:
			 * coderd keeps one plan mode per chat, so those messages would
			 * run with whichever mode came last.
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
			 * show. A plan mode change is sent only when the server shows no
			 * running turn and no waiting messages, read just before the
			 * send; otherwise this throws.
			 */
			prepareSend: () => Promise<MessageSettings>;
			/** After a send that changed plan mode: record it, and read the chat again. */
			sent: (settings: MessageSettings, ok: boolean) => void;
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
/** Statuses in which no turn runs or waits to resume. */
const PLAN_CHANGE_STATUSES = new Set(["waiting", "error", "paused"]);

export function useChatSettings(chat: Chat | undefined, locked = false): ChatSettings {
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
		// While locked, the switch shows the chat's own mode.
		planMode: locked ? planModeOn(chat) : (chosenPlan ?? planModeOn(chat)),
		planModeLocked: locked,
		loading: catalog.isLoading,
		error: catalog.error ? (catalog.error as Error).message : null,
		setModel: setChosenModel,
		setEffort: setChosenEffort,
		setPlanMode: setChosenPlan,
		prepareSend: async () => {
			const settings: MessageSettings = { model_config_id: model?.id, reasoning_effort: effort };
			if (locked || chosenPlan === undefined) return settings;
			// The app's view of the chat can be stale (a stalled stream, a
			// queued steer): ask the server right before the send.
			const [fresh, messages] = await Promise.all([
				getChat(client, chat.id),
				getChatMessages(client, chat.id, { limit: 1 }),
			]);
			if (planModeOn(fresh) === chosenPlan) return settings;
			if (!PLAN_CHANGE_STATUSES.has(fresh.status) || (messages.queued_messages ?? []).length > 0) {
				throw new Error(
					"Plan mode can change only when the agent is idle and no messages wait. Wait for it, or switch plan mode back to send now.",
				);
			}
			// coderd sets the chat's plan mode with the message: "plan" on, ""
			// off (codersdk.CreateChatMessageRequest; the generated type lists
			// only "plan").
			return { ...settings, plan_mode: (chosenPlan ? "plan" : "") as ChatPlanMode };
		},
		sent: (settings, ok) => {
			if (settings.plan_mode === undefined) return;
			// coderd accepted the message, so the chat has its plan mode now:
			// show it at once (watch events omit a cleared plan mode, and a
			// steer sent next must see it).
			if (ok) {
				const plan = settings.plan_mode === "plan" ? "plan" : undefined;
				queryClient.setQueryData<Chat>(["chat", chat.id], (prev) => (prev ? { ...prev, plan_mode: plan } : prev));
			}
			// Then read the chat again (a failed or lost response leaves the
			// outcome unknown).
			void queryClient.invalidateQueries({ queryKey: ["chat", chat.id] });
		},
	};
}
