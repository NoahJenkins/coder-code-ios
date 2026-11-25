import type { CoderClient } from "./client";
import type {
	Chat,
	ChatCost,
	ChatDiffContents,
	ChatFileDownloadURLResponse,
	ChatHarness,
	ChatHarnessOption,
	ChatHarnessPermissionAnswer,
	ChatHarnessRateLimits,
	ChatMessagesResponse,
	ChatPlanMode,
	ChatSecretAnswerRequest,
	ChatSecretAnswerResponse,
	CreateChatMessageRequest,
	CreateChatMessageResponse,
	CreateChatRequest,
	EditChatMessageResponse,
	OrganizationChatModelsResponse,
	RefreshChatHarnessRateLimitsRequest,
	RefreshChatHarnessRateLimitsResponse,
	UpdateChatHarnessRequest,
	UpdateChatRequest,
	UploadChatFileResponse,
	User,
	UserAISpendStatus,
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

/** The organization's chat models and providers (for the built-in agent). */
export const getChatModels = (client: CoderClient, organizationId: string, signal?: AbortSignal) =>
	client.request<OrganizationChatModelsResponse>(
		"GET",
		`/api/v2/organizations/${encodeURIComponent(organizationId)}/chats/models`,
		{ signal },
	);

/**
 * Changes a harness chat's settings. coderd applies config options to the
 * running or idle harness session and keeps them for later sessions.
 */
export const updateChatHarness = (client: CoderClient, chatId: string, req: UpdateChatHarnessRequest) =>
	client.request<ChatHarness>("PATCH", `/api/v2/chats/${chatId}/harness`, { body: req });

/** The last known subscription limits of each harness the user ran. */
export const getHarnessRateLimits = (client: CoderClient, signal?: AbortSignal) =>
	client.request<ChatHarnessRateLimits[]>("GET", "/api/v2/chats/harnesses/rate-limits", { signal });

/** Reads a harness's limits again in a workspace that offers it. */
export const refreshHarnessRateLimits = (client: CoderClient, req: RefreshChatHarnessRateLimitsRequest) =>
	client.request<RefreshChatHarnessRateLimitsResponse>("POST", "/api/v2/chats/harnesses/rate-limits/refresh", {
		body: req,
	});

/** Answers a harness permission request that waits (204). 409: it no longer waits. */
export const answerHarnessPermission = (client: CoderClient, chatId: string, answer: ChatHarnessPermissionAnswer) =>
	client.request<void>("POST", `/api/v2/chats/${chatId}/harness/permissions`, { body: answer });

/** Answers a secret request: with `value` to send it, without to decline. */
export const answerChatSecret = (client: CoderClient, chatId: string, req: ChatSecretAnswerRequest) =>
	client.request<ChatSecretAnswerResponse>("POST", `/api/v2/chats/${chatId}/secrets`, { body: req });

/** Forks a harness chat with its session; returns the new chat. */
export const forkHarnessChat = (client: CoderClient, chatId: string) =>
	client.request<Chat>("POST", `/api/v2/chats/${chatId}/harness/fork`);

/** The file name in RFC 6266 form, as the web sends it. */
export const contentDisposition = (name: string) =>
	`attachment; filename="file"; filename*=UTF-8''${encodeURIComponent(name)}`;

/** Uploads a chat attachment (10 MiB at most) and returns its file ID. */
export const uploadChatFile = (
	client: CoderClient,
	organizationId: string,
	file: { uri: string; name: string; mimeType: string },
) =>
	client.upload<UploadChatFileResponse>("/api/v2/chats/files", {
		query: { organization: organizationId },
		body: async () => (await fetch(file.uri)).blob(),
		headers: { "Content-Type": file.mimeType, "Content-Disposition": contentDisposition(file.name) },
	});

/** The URL of a stored chat file. It needs the Authorization header. */
export const chatFileURL = (client: CoderClient, fileId: string) =>
	`${client.baseURL}/api/v2/chats/files/${encodeURIComponent(fileId)}`;

/** A signed download URL (valid for 5 minutes, no header needed), for the browser or the share sheet. */
export const getChatFileDownloadURL = (client: CoderClient, fileId: string) =>
	client.request<ChatFileDownloadURLResponse>("POST", `/api/v2/chats/files/${encodeURIComponent(fileId)}/download-url`);

/** The chat's pull request or branch diff as one unified diff. */
export const getChatDiff = (client: CoderClient, chatId: string, signal?: AbortSignal) =>
	client.request<ChatDiffContents>("GET", `/api/v2/chats/${encodeURIComponent(chatId)}/diff`, { signal });

/**
 * Edits a sent user message. The server removes it and every later
 * message, clears the queue, and runs a new turn from the edited text.
 */
export const editChatMessage = (
	client: CoderClient,
	chatId: string,
	messageId: number,
	req: { content: { type: "text"; text: string }[]; model_config_id?: string; reasoning_effort?: string },
) =>
	client.request<EditChatMessageResponse>("PATCH", `/api/v2/chats/${encodeURIComponent(chatId)}/messages/${messageId}`, {
		body: req,
	});

/** Moves a queued message into the current turn ("Send now"). */
export const promoteQueuedMessage = (client: CoderClient, chatId: string, queuedId: number) =>
	client.request<void>("POST", `/api/v2/chats/${encodeURIComponent(chatId)}/queue/${queuedId}/promote`);

/** Edits a queued message: `editing: true` holds it while the user types. */
export const editQueuedMessage = (
	client: CoderClient,
	chatId: string,
	queuedId: number,
	req: { content?: { type: "text"; text: string }[]; editing?: boolean },
) => client.request<unknown>("PATCH", `/api/v2/chats/${encodeURIComponent(chatId)}/queue/${queuedId}`, { body: req });

/**
 * Changes a chat: title, archived, pin order, read state, or plan mode.
 * An empty plan_mode clears it (the generated type cannot say so).
 */
export const updateChat = (
	client: CoderClient,
	chatId: string,
	body: Omit<UpdateChatRequest, "plan_mode"> & { plan_mode?: ChatPlanMode | "" },
) => client.request<void>("PATCH", `/api/v2/chats/${encodeURIComponent(chatId)}`, { body });

/** A stored chat file as text (for example a proposed plan). */
export const getChatFileText = (client: CoderClient, fileId: string, signal?: AbortSignal) =>
	client.request<string>("GET", `/api/v2/chats/files/${encodeURIComponent(fileId)}`, { signal, text: true });

/** The AI cost of a chat's whole tree (root and subagents). Needs the AI Gateway. */
export const getChatCost = (client: CoderClient, rootChatId: string, signal?: AbortSignal) =>
	client.request<ChatCost>("GET", `/api/v2/chats/${encodeURIComponent(rootChatId)}/cost`, { signal });

/** Your AI spend in the current budget period. */
export const getMyAISpend = (client: CoderClient, signal?: AbortSignal) =>
	client.request<UserAISpendStatus>("GET", "/api/v2/users/me/ai/spend", { signal });
