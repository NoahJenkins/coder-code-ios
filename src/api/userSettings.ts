/**
 * The web UI's user settings API (site/src/pages/UserSettingsPage): profile,
 * appearance, external auth, tokens, user secrets, and notification
 * preferences.
 */
import type { CoderClient } from "./client";
import type {
	APIKeyWithOwner,
	AuthorizationCheck,
	AuthorizationResponse,
	CreateTokenRequest,
	CreateUserSecretRequest,
	DeleteExternalAuthByIDResponse,
	Entitlements,
	ExternalAuth,
	ExternalAuthDevice,
	GenerateAPIKeyResponse,
	Group,
	ListUserExternalAuthResponse,
	NotificationMethodsResponse,
	NotificationPreference,
	NotificationTemplate,
	TokenConfig,
	UpdateUserAppearanceSettingsRequest,
	UpdateUserProfileRequest,
	UpdateUserSecretRequest,
	User,
	UserAppearanceSettings,
	UserSecret,
} from "./typesGenerated";

// Permissions, as in the web's site/permissions.json.
export const PERMISSION_CHECKS = {
	updateUsers: { object: { resource_type: "user" }, action: "update" },
	createUser: { object: { resource_type: "user" }, action: "create" },
	createTemplates: { object: { resource_type: "template", any_org: true }, action: "create" },
} satisfies Record<string, AuthorizationCheck>;

export type Permission = keyof typeof PERMISSION_CHECKS;

export const getPermissions = (client: CoderClient, signal?: AbortSignal) =>
	client.request<AuthorizationResponse>("POST", "/api/v2/authcheck", {
		body: { checks: PERMISSION_CHECKS },
		signal,
	}) as Promise<Record<Permission, boolean>>;

export const getEntitlements = (client: CoderClient, signal?: AbortSignal) =>
	client.request<Entitlements>("GET", "/api/v2/entitlements", { signal });

// Account.
export const getMe = (client: CoderClient, signal?: AbortSignal) =>
	client.request<User>("GET", "/api/v2/users/me", { signal });

export const updateProfile = (client: CoderClient, req: UpdateUserProfileRequest) =>
	client.request<User>("PUT", "/api/v2/users/me/profile", { body: req });

export const getMyGroups = (client: CoderClient, userId: string, signal?: AbortSignal) =>
	client.request<Group[]>("GET", "/api/v2/groups", { query: { has_member: userId }, signal });

// Appearance.
export const getAppearance = (client: CoderClient, signal?: AbortSignal) =>
	client.request<UserAppearanceSettings>("GET", "/api/v2/users/me/appearance", { signal });

export const updateAppearance = (client: CoderClient, req: UpdateUserAppearanceSettingsRequest) =>
	client.request<UserAppearanceSettings>("PUT", "/api/v2/users/me/appearance", { body: req });

// External authentication.
export const getExternalAuths = (client: CoderClient, signal?: AbortSignal) =>
	client.request<ListUserExternalAuthResponse>("GET", "/api/v2/external-auth", { signal });

export const getExternalAuth = (client: CoderClient, id: string, signal?: AbortSignal) =>
	client.request<ExternalAuth>("GET", `/api/v2/external-auth/${encodeURIComponent(id)}`, { signal });

export const getExternalAuthDevice = (client: CoderClient, id: string) =>
	client.request<ExternalAuthDevice>("GET", `/api/v2/external-auth/${encodeURIComponent(id)}/device`);

export const exchangeExternalAuthDevice = (client: CoderClient, id: string, deviceCode: string) =>
	client.request<void>("POST", `/api/v2/external-auth/${encodeURIComponent(id)}/device`, {
		body: { device_code: deviceCode },
	});

export const unlinkExternalAuth = (client: CoderClient, id: string) =>
	client.request<DeleteExternalAuthByIDResponse>("DELETE", `/api/v2/external-auth/${encodeURIComponent(id)}`);

// Tokens.
export const getTokens = (client: CoderClient, signal?: AbortSignal) =>
	client.request<APIKeyWithOwner[]>("GET", "/api/v2/users/me/keys/tokens", {
		query: { include_all: "false", include_expired: "false" },
		signal,
	});

export const getTokenConfig = (client: CoderClient, signal?: AbortSignal) =>
	client.request<TokenConfig>("GET", "/api/v2/users/me/keys/tokens/tokenconfig", { signal });

export const createToken = (client: CoderClient, req: CreateTokenRequest) =>
	client.request<GenerateAPIKeyResponse>("POST", "/api/v2/users/me/keys/tokens", { body: req });

export const deleteToken = (client: CoderClient, id: string) =>
	client.request<void>("DELETE", `/api/v2/users/me/keys/${encodeURIComponent(id)}`);

// User secrets.
const secretsPath = (userId: string) => `/api/v2/users/${encodeURIComponent(userId)}/secrets`;

export const getSecrets = (client: CoderClient, userId: string, signal?: AbortSignal) =>
	client.request<UserSecret[] | null>("GET", secretsPath(userId), { signal });

export const createSecret = (client: CoderClient, userId: string, req: CreateUserSecretRequest) =>
	client.request<UserSecret>("POST", secretsPath(userId), { body: req });

export const updateSecret = (client: CoderClient, userId: string, name: string, req: UpdateUserSecretRequest) =>
	client.request<UserSecret>("PATCH", `${secretsPath(userId)}/${encodeURIComponent(name)}`, { body: req });

export const deleteSecret = (client: CoderClient, userId: string, name: string) =>
	client.request<void>("DELETE", `${secretsPath(userId)}/${encodeURIComponent(name)}`);

export const importSecrets = (
	client: CoderClient,
	userId: string,
	req: { format: "env" | "json" | "yaml"; content: string },
) => client.request<UserSecret[]>("POST", `${secretsPath(userId)}/batch`, { body: req });

// Notifications.
export const getNotificationPreferences = (client: CoderClient, userId: string, signal?: AbortSignal) =>
	client.request<NotificationPreference[] | null>(
		"GET",
		`/api/v2/users/${encodeURIComponent(userId)}/notifications/preferences`,
		{ signal },
	);

export const putNotificationPreferences = (
	client: CoderClient,
	userId: string,
	templateDisabledMap: Record<string, boolean>,
) =>
	client.request<NotificationPreference[] | null>(
		"PUT",
		`/api/v2/users/${encodeURIComponent(userId)}/notifications/preferences`,
		{ body: { template_disabled_map: templateDisabledMap } },
	);

export const getNotificationTemplates = (client: CoderClient, kind: "system" | "custom", signal?: AbortSignal) =>
	client.request<NotificationTemplate[] | null>("GET", `/api/v2/notifications/templates/${kind}`, { signal });

export const getNotificationMethods = (client: CoderClient, signal?: AbortSignal) =>
	client.request<NotificationMethodsResponse>("GET", "/api/v2/notifications/dispatch-methods", { signal });
