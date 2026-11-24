import { createContext, useContext } from "react";

/**
 * Who can answer a chat's permission and secret requests: only its owner,
 * and not in an archived chat (as the web UI).
 */
export interface ChatAnswer {
	chatId: string;
	canAnswer: boolean;
}

export const ChatAnswerContext = createContext<ChatAnswer | null>(null);

export const useChatAnswer = (): ChatAnswer | null => useContext(ChatAnswerContext);
