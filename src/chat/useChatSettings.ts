import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";

import { getChatHarnesses, getChatModels, updateChat, updateChatHarness } from "@/api/chats";
import type { Chat, ChatHarnessConfigOption, ChatPlanMode } from "@/api/typesGenerated";
import { useClient } from "@/auth/session";

import { type ModelChoice, harnessValue, modelChoices, pickEffort, pickModel, planModeOn } from "./settings";

/** The values a message to the built-in agent carries. */
export interface MessageSettings {
	model_config_id?: string;
	reasoning_effort?: string;
}

export type ChatSettings =
	| { kind: "none" }
	| {
			kind: "builtIn";
			models: readonly ModelChoice[];
			model: ModelChoice | undefined;
			effort: string | undefined;
			planMode: boolean;
			/** A plan mode change is on its way to the server. */
			planModePending: boolean;
			loading: boolean;
			error: string | null;
			setModel: (id: string) => void;
			setEffort: (effort: string) => void;
			setPlanMode: (on: boolean) => Promise<void>;
			/**
			 * What the next message sends (model and effort apply per
			 * message). It waits for a plan mode change on its way, so a
			 * prompt never runs before plan mode takes effect, and it throws
			 * when that change failed.
			 */
			messageSettings: () => Promise<MessageSettings>;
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
 * Plan mode changes on their way to the server, by chat ID, for the app's
 * lifetime: a chat screen that opens again while a change is still pending
 * also waits for it before it sends.
 */
const planChanges = new Map<string, Promise<void>>();

/**
 * The model, reasoning effort, and plan mode of a built-in agent chat, or
 * the config options of a harness chat, and how to change them after the
 * chat started.
 */
export function useChatSettings(chat: Chat | undefined): ChatSettings {
	const client = useClient();
	const queryClient = useQueryClient();
	const harness = chat?.harness;
	const [chosenModel, setChosenModel] = useState<string | undefined>();
	const [chosenEffort, setChosenEffort] = useState<string | undefined>();
	const [pending, setPending] = useState<string | null>(null);
	const [error, setError] = useState<string | null>(null);
	const chatId = chat?.id;
	// Re-renders when a plan mode change starts or ends.
	const [, setPlanTick] = useState(0);
	const pendingPlanChange = chatId ? planChanges.get(chatId) : undefined;
	// Follow a change that another screen of this chat started.
	useEffect(() => {
		if (!pendingPlanChange) return;
		let live = true;
		void pendingPlanChange
			.catch(() => undefined)
			.finally(() => {
				if (live) setPlanTick((t) => t + 1);
			});
		return () => {
			live = false;
		};
	}, [pendingPlanChange]);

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
		planMode: planModeOn(chat),
		planModePending: !!pendingPlanChange,
		loading: catalog.isLoading,
		error: error ?? (catalog.error ? (catalog.error as Error).message : null),
		setModel: setChosenModel,
		setEffort: setChosenEffort,
		setPlanMode: async (on) => {
			// One change at a time (the toggle is disabled meanwhile).
			if (planChanges.has(chat.id)) return;
			setError(null);
			const before = chat.plan_mode;
			queryClient.setQueryData<Chat>(["chat", chat.id], (prev) =>
				prev ? { ...prev, plan_mode: on ? "plan" : undefined } : prev,
			);
			const change = (async () => {
				try {
					// coderd clears plan mode with "" (codersdk.UpdateChatRequest);
					// the generated type lists only "plan".
					await updateChat(client, chat.id, { plan_mode: (on ? "plan" : "") as ChatPlanMode });
				} catch (err) {
					queryClient.setQueryData<Chat>(["chat", chat.id], (prev) =>
						prev ? { ...prev, plan_mode: before } : prev,
					);
					setError(err instanceof Error ? err.message : "Plan mode did not change.");
					throw err;
				} finally {
					planChanges.delete(chat.id);
					setPlanTick((t) => t + 1);
				}
			})();
			planChanges.set(chat.id, change);
			setPlanTick((t) => t + 1);
			await change.catch(() => undefined);
		},
		messageSettings: async () => {
			const pendingChange = planChanges.get(chat.id);
			if (pendingChange) {
				try {
					await pendingChange;
				} catch {
					throw new Error("Plan mode did not change, so the message was not sent. Check plan mode, then send again.");
				}
			}
			return { model_config_id: model?.id, reasoning_effort: effort };
		},
	};
}
