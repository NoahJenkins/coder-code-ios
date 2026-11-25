/**
 * The web UI's Agents → Settings API (site/src/pages/AgentsPage/AgentSettingsPage):
 * preferences, personal instructions, model overrides, skills, MCP
 * connections, compaction thresholds, and personal AI provider keys.
 */
import type { CoderClient } from "./client";
import type {
	AdvisorConfig,
	ChatDebugLoggingAdminSettings,
	CreateSkillRequest,
	MCPServerConfig,
	MCPServerOAuth2DisconnectResponse,
	Organization,
	OrganizationSkillPreferences,
	Skill,
	SkillMetadata,
	UpdateOrganizationSkillPreferencesRequest,
	UpdateSkillRequest,
	UpdateUserChatPersonalModelOverrideRequest,
	UpdateUserPreferenceSettingsRequest,
	UserAIProviderKeyConfig,
	UserChatCompactionThresholds,
	UserChatCustomPrompt,
	UserChatDebugLoggingSettings,
	UserChatPersonalModelOverridesResponse,
	UserPreferenceSettings,
} from "./typesGenerated";

const org = (id: string) => `/api/v2/organizations/${encodeURIComponent(id)}`;
const seg = encodeURIComponent;

export const getMyOrganizations = (client: CoderClient, signal?: AbortSignal) =>
	client.request<Organization[]>("GET", "/api/v2/users/me/organizations", { signal });

// General.
export const getPreferences = (client: CoderClient, signal?: AbortSignal) =>
	client.request<UserPreferenceSettings>("GET", "/api/v2/users/me/preferences", { signal });

export const updatePreferences = (client: CoderClient, req: UpdateUserPreferenceSettingsRequest) =>
	client.request<UserPreferenceSettings>("PUT", "/api/v2/users/me/preferences", { body: req });

export const getCustomPrompt = (client: CoderClient, signal?: AbortSignal) =>
	client.request<UserChatCustomPrompt>("GET", "/api/v2/chats/config/user-prompt", { signal });

export const updateCustomPrompt = (client: CoderClient, customPrompt: string) =>
	client.request<UserChatCustomPrompt>("PUT", "/api/v2/chats/config/user-prompt", {
		body: { custom_prompt: customPrompt },
	});

export const getUserDebugLogging = (client: CoderClient, signal?: AbortSignal) =>
	client.request<UserChatDebugLoggingSettings>("GET", "/api/v2/chats/config/user-debug-logging", { signal });

export const updateUserDebugLogging = (client: CoderClient, enabled: boolean) =>
	client.request<void>("PUT", "/api/v2/chats/config/user-debug-logging", { body: { debug_logging_enabled: enabled } });

// Agents (personal model overrides).
export const getPersonalModelOverrides = (client: CoderClient, orgId: string, signal?: AbortSignal) =>
	client.request<UserChatPersonalModelOverridesResponse>("GET", `${org(orgId)}/members/me/chats/model-overrides`, {
		signal,
	});

export const updatePersonalModelOverride = (
	client: CoderClient,
	orgId: string,
	context: "root" | "general" | "explore",
	req: UpdateUserChatPersonalModelOverrideRequest,
) => client.request<void>("PUT", `${org(orgId)}/members/me/chats/model-overrides/${context}`, { body: req });

// Skills.
const mySkills = "/api/experimental/users/me/skills";

export const getMySkills = (client: CoderClient, signal?: AbortSignal) =>
	client.request<SkillMetadata[] | null>("GET", mySkills, { signal });

export const getMySkill = (client: CoderClient, name: string, signal?: AbortSignal) =>
	client.request<Skill>("GET", `${mySkills}/${seg(name)}`, { signal });

export const createMySkill = (client: CoderClient, req: CreateSkillRequest) =>
	client.request<Skill>("POST", mySkills, { body: req });

export const updateMySkill = (client: CoderClient, name: string, req: UpdateSkillRequest) =>
	client.request<Skill>("PATCH", `${mySkills}/${seg(name)}`, { body: req });

export const deleteMySkill = (client: CoderClient, name: string) =>
	client.request<void>("DELETE", `${mySkills}/${seg(name)}`);

export const getOrgSkills = (client: CoderClient, orgId: string, signal?: AbortSignal) =>
	client.request<SkillMetadata[] | null>(
		"GET",
		`/api/experimental/organizations/${seg(orgId)}/skills`,
		{ signal },
	);

export const getOrgSkillPreferences = (client: CoderClient, orgId: string, signal?: AbortSignal) =>
	client.request<OrganizationSkillPreferences>(
		"GET",
		`/api/experimental/organizations/${seg(orgId)}/members/me/skill-preferences`,
		{ signal },
	);

export const updateOrgSkillPreferences = (
	client: CoderClient,
	orgId: string,
	req: UpdateOrganizationSkillPreferencesRequest,
) =>
	client.request<OrganizationSkillPreferences>(
		"PATCH",
		`/api/experimental/organizations/${seg(orgId)}/members/me/skill-preferences`,
		{ body: req },
	);

// MCP connections.
export const getMcpServers = (client: CoderClient, orgId: string, signal?: AbortSignal) =>
	client.request<MCPServerConfig[] | null>("GET", `${org(orgId)}/mcp-servers`, { signal });

export const mcpConnectURL = (baseURL: string, orgId: string, serverId: string) =>
	`${baseURL}${org(orgId)}/mcp-servers/${seg(serverId)}/oauth2/connect`;

export const disconnectMcpServer = (client: CoderClient, serverId: string) =>
	client.request<MCPServerOAuth2DisconnectResponse>("DELETE", `/api/v2/mcp/servers/${seg(serverId)}/oauth2/disconnect`);

// Compaction.
const thresholds = "/api/v2/chats/config/user-compaction-thresholds";

export const getCompactionThresholds = (client: CoderClient, signal?: AbortSignal) =>
	client.request<UserChatCompactionThresholds>("GET", thresholds, { signal });

export const setCompactionThreshold = (client: CoderClient, modelId: string, percent: number) =>
	client.request<void>("PUT", `${thresholds}/${seg(modelId)}`, { body: { threshold_percent: percent } });

export const resetCompactionThreshold = (client: CoderClient, modelId: string) =>
	client.request<void>("DELETE", `${thresholds}/${seg(modelId)}`);

// Secrets (API keys).
const keys = "/api/v2/users/me/ai-provider-keys";

export const getProviderKeys = (client: CoderClient, signal?: AbortSignal) =>
	client.request<UserAIProviderKeyConfig[] | null>("GET", keys, { signal });

export const saveProviderKey = (client: CoderClient, providerId: string, apiKey: string) =>
	client.request<void>("PUT", `${keys}/${seg(providerId)}`, { body: { api_key: apiKey } });

export const deleteProviderKey = (client: CoderClient, providerId: string) =>
	client.request<void>("DELETE", `${keys}/${seg(providerId)}`);

// Manage agents (deployment admins).
export const getAllowPersonalOverrides = (client: CoderClient, signal?: AbortSignal) =>
	client.request<{ allow_users: boolean }>("GET", "/api/v2/chats/config/personal-model-overrides", { signal });

export const setAllowPersonalOverrides = (client: CoderClient, allow: boolean) =>
	client.request<void>("PUT", "/api/v2/chats/config/personal-model-overrides", { body: { allow_users: allow } });

export const getAdvisor = (client: CoderClient, signal?: AbortSignal) =>
	client.request<AdvisorConfig>("GET", "/api/v2/chats/config/advisor", { signal });

export const setAdvisor = (client: CoderClient, req: { max_uses_per_run: number; max_output_tokens: number }) =>
	client.request<void>("PUT", "/api/v2/chats/config/advisor", { body: req });

export const getAdminDebugLogging = (client: CoderClient, signal?: AbortSignal) =>
	client.request<ChatDebugLoggingAdminSettings>("GET", "/api/v2/chats/config/debug-logging", { signal });

export const setAdminDebugLogging = (client: CoderClient, allow: boolean) =>
	client.request<void>("PUT", "/api/v2/chats/config/debug-logging", { body: { allow_users: allow } });
