import { useIsMutating, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

import { getChatHarnesses, getChatModels, updateChatHarness } from "@/api/chats";
import type { Chat, ChatHarnessConfigOption } from "@/api/typesGenerated";
import { useClient } from "@/auth/session";

import { type ModelChoice, harnessValue, lastModelLabel, modelChoices, pickEffort, pickModel } from "./settings";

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
			/** The model the chat last ran with, as stored (not the next message's). */
			lastModel: string | undefined;
			/** The reasoning effort the chat last ran with, as stored. */
			lastEffort: string | undefined;
			loading: boolean;
			error: string | null;
			setModel: (id: string) => void;
			setEffort: (effort: string) => void;
			/** What the next message sends: the model and effort apply per message. */
			messageSettings: () => MessageSettings;
	  }
	| {
			kind: "harness";
			options: readonly ChatHarnessConfigOption[];
			value: (option: ChatHarnessConfigOption) => string;
			/** The option that is changing now, if any. */
			pending: string | null;
			/** True while any change for this chat runs: one change at a time. */
			busy: boolean;
			loading: boolean;
			error: string | null;
			/** Applies one option to the harness session at once (running or idle). */
			set: (optionId: string, value: string) => void;
	  };

/**
 * The model and reasoning effort of a built-in agent chat, or
 * the config options of a harness chat, and how to change them after the
 * chat started.
 */
export function useChatSettings(chat: Chat | undefined): ChatSettings {
	const client = useClient();
	const queryClient = useQueryClient();
	const harness = chat?.harness;
	const [chosenModel, setChosenModel] = useState<string | undefined>();
	const [chosenEffort, setChosenEffort] = useState<string | undefined>();
	// One harness change at a time per chat, also across screens: a later
	// response must not overwrite a newer value with an older one. The scope
	// runs them in order; the bar also waits until the running one ends.
	const harnessKey = ["chat-harness", chat?.id] as const;
	const harnessChange = useMutation({
		mutationKey: harnessKey,
		scope: { id: `chat-harness:${chat?.id}` },
		mutationFn: ({ chatId, optionId, value }: { chatId: string; optionId: string; value: string }) =>
			updateChatHarness(client, chatId, { config: { [optionId]: value } }),
		onSuccess: (updated, { chatId }) => {
			queryClient.setQueryData<Chat>(["chat", chatId], (prev) => (prev ? { ...prev, harness: updated } : prev));
		},
		// Read the chat again: the server's copy is the one that counts. Do
		// not wait for that read: a slow one must not keep the change pending
		// (and the other options disabled).
		onSettled: (_data, _error, { chatId }) => {
			void queryClient.invalidateQueries({ queryKey: ["chat", chatId] });
		},
	});
	const changing = useIsMutating({ mutationKey: harnessKey }) > 0;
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
			pending: harnessChange.isPending ? harnessChange.variables.optionId : null,
			busy: changing,
			loading: harnesses.isLoading,
			error: harnessChange.error
				? harnessChange.error.message || "The setting did not change."
				: harnesses.error
					? (harnesses.error as Error).message
					: null,
			set: (optionId, value) => {
				if (changing) return;
				harnessChange.mutate({ chatId: chat.id, optionId, value });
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
		lastModel: lastModelLabel(catalog.data, models, chat.last_model_config_id),
		lastEffort: chat.last_reasoning_effort || undefined,
		loading: catalog.isLoading,
		error: catalog.error ? (catalog.error as Error).message : null,
		setModel: setChosenModel,
		setEffort: setChosenEffort,
		messageSettings: () => ({ model_config_id: model?.id, reasoning_effort: effort }),
	};
}
