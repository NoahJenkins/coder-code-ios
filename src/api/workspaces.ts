import type { CoderClient } from "./client";
import type {
	AppHostResponse,
	CreateWorkspaceBuildRequest,
	CreateWorkspaceRequest,
	DynamicParametersResponse,
	Preset,
	ProvisionerJobLog,
	Template,
	TemplateVersionParameter,
	Workspace,
	WorkspaceBuild,
	WorkspaceBuildParameter,
	WorkspacesResponse,
} from "./typesGenerated";

const PAGE_SIZE = 100;
/** A safety stop against a server that keeps returning full pages. */
const MAX_PAGES = 1_000;

/** All of the user's workspaces, page by page. */
export const listWorkspaces = async (client: CoderClient, signal?: AbortSignal): Promise<WorkspacesResponse> => {
	const workspaces: Workspace[] = [];
	let count = 0;
	let pages = 0;
	do {
		pages++;
		const page = await client.request<WorkspacesResponse>("GET", "/api/v2/workspaces", {
			query: { q: "owner:me", limit: PAGE_SIZE, offset: workspaces.length },
			signal,
		});
		count = page.count;
		workspaces.push(...page.workspaces);
		if (page.workspaces.length < PAGE_SIZE) break;
	} while (workspaces.length < count && pages < MAX_PAGES);
	return { workspaces, count };
};

export const getWorkspace = (client: CoderClient, workspaceId: string, signal?: AbortSignal) =>
	client.request<Workspace>("GET", `/api/v2/workspaces/${workspaceId}`, { signal });

export const createWorkspaceBuild = (
	client: CoderClient,
	workspaceId: string,
	req: CreateWorkspaceBuildRequest,
) =>
	client.request<WorkspaceBuild>("POST", `/api/v2/workspaces/${workspaceId}/builds`, {
		body: { reason: "dashboard", ...req },
		// The caller checked the workspace just before; do not resend blindly.
		replayAfterRefresh: false,
	});

/**
 * Cancels a build. Pass `expectStatus: "pending"` for a queued build: coderd
 * lets the owner cancel a queued build even when the template does not allow
 * cancel, but only with that status. It answers 412 if the build has started.
 */
export const cancelWorkspaceBuild = (
	client: CoderClient,
	buildId: string,
	expectStatus?: "pending" | "running",
) =>
	client.request<void>("PATCH", `/api/v2/workspacebuilds/${buildId}/cancel`, {
		query: { expect_status: expectStatus },
	});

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

/**
 * Evaluates a dynamic-parameter template version with the current inputs.
 * The answer has the parameters that apply to those inputs, with values and
 * diagnostics.
 */
export const evaluateDynamicParameters = (
	client: CoderClient,
	versionId: string,
	inputs: Record<string, string>,
	ownerId?: string,
	signal?: AbortSignal,
) =>
	client.request<DynamicParametersResponse>(
		"POST",
		`/api/v2/templateversions/${versionId}/dynamic-parameters/evaluate`,
		{ body: { id: 0, inputs, owner_id: ownerId }, signal },
	);

/** Pass `template_version_id`, so the build uses the version the form showed. */
export const createWorkspace = (client: CoderClient, req: CreateWorkspaceRequest) =>
	client.request<Workspace>("POST", "/api/v2/users/me/workspaces", { body: req });

/** The wildcard host for subdomain apps, or "" when the deployment has none. */
export const getAppHost = async (client: CoderClient) =>
	(await client.request<AppHostResponse>("GET", "/api/v2/applications/host")).host;

/** A workspace by its owner's username and its name, as in web links (/@owner/name). */
export const getWorkspaceByName = (client: CoderClient, owner: string, name: string, signal?: AbortSignal) =>
	client.request<Workspace>(
		"GET",
		`/api/v2/users/${encodeURIComponent(owner)}/workspace/${encodeURIComponent(name)}`,
		{ signal },
	);

/** Moves the auto-stop time of a running workspace (later or earlier). */
export const extendWorkspace = (client: CoderClient, workspaceId: string, deadline: string) =>
	client.request<{ message: string }>("PUT", `/api/v2/workspaces/${encodeURIComponent(workspaceId)}/extend`, {
		body: { deadline },
	});
