import type { CoderClient } from "./client";
import type {
	Chat,
	ChatHarnessOption,
	ChatMessagesResponse,
	CreateChatMessageRequest,
	CreateChatMessageResponse,
	CreateChatRequest,
	User,
	WorkspacesResponse,
} from "./typesGenerated";

export const getMe = (client: CoderClient, signal?: AbortSignal) =>
	client.request<User>("GET", "/api/v2/users/me", { signal });

export const listChats = (
	client: CoderClient,
	opts: { q?: string; limit?: number; offset?: number } = {},
	signal?: AbortSignal,
) => client.request<Chat[]>("GET", "/api/v2/chats", { query: opts, signal });

export const getChat = (client: CoderClient, chatId: string, signal?: AbortSignal) =>
	client.request<Chat>("GET", `/api/v2/chats/${chatId}`, { signal });

/** Messages come back newest first unless only `after_id` is set. */
export const getChatMessages = (
	client: CoderClient,
	chatId: string,
	opts: { before_id?: number; after_id?: number; limit?: number } = {},
	signal?: AbortSignal,
) =>
	client.request<ChatMessagesResponse>("GET", `/api/v2/chats/${chatId}/messages`, {
		query: opts,
		signal,
	});

export const createChat = (client: CoderClient, req: CreateChatRequest) =>
	client.request<Chat>("POST", "/api/v2/chats", { body: req });

export const sendChatMessage = (
	client: CoderClient,
	chatId: string,
	req: CreateChatMessageRequest,
) =>
	client.request<CreateChatMessageResponse>(
		"POST",
		`/api/v2/chats/${chatId}/messages`,
		{ body: req },
	);

export const interruptChat = (client: CoderClient, chatId: string) =>
	client.request<Chat>("POST", `/api/v2/chats/${chatId}/interrupt`);

export const deleteQueuedMessage = (
	client: CoderClient,
	chatId: string,
	queuedMessageId: number,
) =>
	client.request<void>(
		"DELETE",
		`/api/v2/chats/${chatId}/queue/${queuedMessageId}`,
	);

export const markChatRead = (client: CoderClient, chatId: string) =>
	client.request<void>("PATCH", `/api/v2/chats/${chatId}`, {
		body: { read: true },
	});

export const getChatHarnesses = (client: CoderClient, workspaceId: string) =>
	client.request<ChatHarnessOption[]>("GET", "/api/v2/chats/harnesses", {
		query: { workspace_id: workspaceId },
	});

export const listMyWorkspaces = (client: CoderClient, signal?: AbortSignal) =>
	client.request<WorkspacesResponse>("GET", "/api/v2/workspaces", {
		query: { q: "owner:me", limit: 100 },
		signal,
	});
