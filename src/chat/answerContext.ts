import { createContext, useContext } from "react";

/**
 * Who can answer a chat's permission and secret requests: only its owner,
 * and not in an archived chat (as the web UI).
 */
export interface ChatAnswer {
	chatId: string;
	canAnswer: boolean;
	/** No turn runs: the built-in agent's question cards take an answer. */
	idle: boolean;
	/** The newest ask_user_question call; only it takes an answer. */
	latestAskId?: string;
	/** Answers already sent, by question call. */
	askAnswers: Map<string, string>;
	/** Sends a message with the chat's model settings. */
	send?: (text: string) => Promise<unknown>;
	/** Sends "Implement the plan." and ends plan mode. */
	implementPlan?: () => Promise<unknown>;
}

export const ChatAnswerContext = createContext<ChatAnswer | null>(null);

export const useChatAnswer = (): ChatAnswer | null => useContext(ChatAnswerContext);
