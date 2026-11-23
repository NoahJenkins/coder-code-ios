import type { CoderClient } from "./client";
import type {
	AppHostResponse,
	CreateWorkspaceBuildRequest,
	CreateWorkspaceRequest,
	Preset,
	ProvisionerJobLog,
	Template,
	TemplateVersionParameter,
	Workspace,
	WorkspaceBuild,
	WorkspaceBuildParameter,
	WorkspacesResponse,
} from "./typesGenerated";

export const listWorkspaces = (client: CoderClient, signal?: AbortSignal) =>
	client.request<WorkspacesResponse>("GET", "/api/v2/workspaces", {
		query: { q: "owner:me", limit: 100 },
		signal,
	});

export const getWorkspace = (client: CoderClient, workspaceId: string, signal?: AbortSignal) =>
	client.request<Workspace>("GET", `/api/v2/workspaces/${workspaceId}`, { signal });

export const createWorkspaceBuild = (
	client: CoderClient,
	workspaceId: string,
	req: CreateWorkspaceBuildRequest,
) =>
	client.request<WorkspaceBuild>("POST", `/api/v2/workspaces/${workspaceId}/builds`, {
		body: { reason: "dashboard", ...req },
	});

export const cancelWorkspaceBuild = (client: CoderClient, buildId: string) =>
	client.request<void>("PATCH", `/api/v2/workspacebuilds/${buildId}/cancel`);

export const activateWorkspace = (client: CoderClient, workspaceId: string) =>
	client.request<Workspace>("PUT", `/api/v2/workspaces/${workspaceId}/dormant`, {
		body: { dormant: false },
	});

export const getBuildLogs = (client: CoderClient, buildId: string, signal?: AbortSignal) =>
	client.request<ProvisionerJobLog[]>("GET", `/api/v2/workspacebuilds/${buildId}/logs`, {
		signal,
	});

export const getBuildParameters = (client: CoderClient, buildId: string) =>
	client.request<WorkspaceBuildParameter[]>(
		"GET",
		`/api/v2/workspacebuilds/${buildId}/parameters`,
	);

export const listTemplates = (client: CoderClient, signal?: AbortSignal) =>
	client.request<Template[]>("GET", "/api/v2/templates", { signal });

export const getTemplate = (client: CoderClient, templateId: string) =>
	client.request<Template>("GET", `/api/v2/templates/${templateId}`);

export const getRichParameters = (client: CoderClient, versionId: string) =>
	client.request<TemplateVersionParameter[]>(
		"GET",
		`/api/v2/templateversions/${versionId}/rich-parameters`,
	);

export const getPresets = async (client: CoderClient, versionId: string) =>
	(await client.request<Preset[] | null>(
		"GET",
		`/api/v2/templateversions/${versionId}/presets`,
	)) ?? [];

export const createWorkspace = (client: CoderClient, req: CreateWorkspaceRequest) =>
	client.request<Workspace>("POST", "/api/v2/users/me/workspaces", { body: req });

/** The wildcard host for subdomain apps, or "" when the deployment has none. */
export const getAppHost = async (client: CoderClient) =>
	(await client.request<AppHostResponse>("GET", "/api/v2/applications/host")).host;
