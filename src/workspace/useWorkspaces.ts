import { type QueryClient, useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useRef, useState } from "react";

import { ApiError, type CoderClient } from "@/api/client";
import { openReconnectingSocket, type SocketStatus } from "@/api/socket";
import type {
	ProvisionerJobLog,
	ServerSentEvent,
	TemplateVersionParameter,
	Workspace,
	WorkspaceBuild,
	WorkspaceBuildParameter,
	WorkspacesResponse,
} from "@/api/typesGenerated";
import {
	activateWorkspace,
	cancelWorkspaceBuild,
	createWorkspaceBuild,
	getBuildLogs,
	getBuildParameters,
	getRichParameters,
	getTemplate,
	getWorkspace,
	listWorkspaces,
} from "@/api/workspaces";
import { useClient } from "@/auth/session";

import {
	blockedParameters,
	isOlderWorkspace,
	isTransitioning,
	parametersToAsk,
	startVersionId,
	type WorkspaceAction,
} from "./model";

export const workspacesQueryKey = ["workspaces", "me"] as const;
export const workspaceQueryKey = (id: string) => ["workspace", id] as const;

/** Applies a fresh workspace to the list. A deleted workspace leaves it. */
export const mergeWorkspace = (list: WorkspacesResponse, ws: Workspace): WorkspacesResponse => {
	if (ws.latest_build.status === "deleted") {
		const workspaces = list.workspaces.filter((w) => w.id !== ws.id);
		return { ...list, workspaces, count: workspaces.length };
	}
	return {
		...list,
		workspaces: list.workspaces.map((w) => (w.id === ws.id && !isOlderWorkspace(ws, w) ? ws : w)),
	};
};

/**
 * Writes a fresh workspace to its own cache entry and to the list. An older
 * snapshot (for example a slow REST response after a watch event) is ignored.
 */
export const storeWorkspace = (queryClient: QueryClient, ws: Workspace) => {
	queryClient.setQueryData<Workspace>(workspaceQueryKey(ws.id), (prev) =>
		prev && isOlderWorkspace(ws, prev) ? prev : ws,
	);
	queryClient.setQueryData<WorkspacesResponse>(workspacesQueryKey, (prev) =>
		prev ? mergeWorkspace(prev, ws) : prev,
	);
};

/**
 * The user's workspaces. There is no watch socket for a list, so it polls:
 * fast while a build runs, slow otherwise.
 */
export const useWorkspaces = () => {
	const client = useClient();
	const queryClient = useQueryClient();
	return useQuery({
		queryKey: workspacesQueryKey,
		queryFn: async ({ signal }) => {
			const fresh = await listWorkspaces(client, signal);
			// A watch event can be newer than this list. Keep the newer one.
			const cached = new Map(
				(queryClient.getQueryData<WorkspacesResponse>(workspacesQueryKey)?.workspaces ?? []).map((w) => [w.id, w]),
			);
			return {
				...fresh,
				workspaces: fresh.workspaces.map((w) => {
					const c = cached.get(w.id);
					return c && isOlderWorkspace(w, c) ? c : w;
				}),
			};
		},
		refetchInterval: (query) =>
			query.state.data?.workspaces.some((w) => isTransitioning(w.latest_build.status))
				? 3_000
				: 30_000,
	});
};

/** One workspace, kept live with the workspace watch socket. */
export const useWorkspace = (workspaceId: string) => {
	const client = useClient();
	const queryClient = useQueryClient();
	const [socketStatus, setSocketStatus] = useState<SocketStatus>("connecting");

	const query = useQuery({
		queryKey: workspaceQueryKey(workspaceId),
		queryFn: async ({ signal }) => {
			const fresh = await getWorkspace(client, workspaceId, signal);
			// The watch socket can deliver a newer state while this request runs.
			const cached = queryClient.getQueryData<Workspace>(workspaceQueryKey(workspaceId));
			return cached && isOlderWorkspace(fresh, cached) ? cached : fresh;
		},
		// A backstop for missed watch events while a build runs.
		refetchInterval: (q) => (q.state.data && isTransitioning(q.state.data.latest_build.status) ? 5_000 : false),
		initialData: () =>
			queryClient
				.getQueryData<WorkspacesResponse>(workspacesQueryKey)
				?.workspaces.find((w) => w.id === workspaceId),
		initialDataUpdatedAt: () => queryClient.getQueryState(workspacesQueryKey)?.dataUpdatedAt,
	});

	useEffect(
		() =>
			openReconnectingSocket<ServerSentEvent>({
				client,
				url: () => client.webSocketURL(`/api/v2/workspaces/${workspaceId}/watch-ws`),
				onStatus: setSocketStatus,
				onMessage: (event) => {
					if (event.type !== "data" || !event.data) return;
					storeWorkspace(queryClient, event.data as Workspace);
				},
			}),
		[client, queryClient, workspaceId],
	);

	return { ...query, socketStatus };
};

const jobActive = (build: WorkspaceBuild) =>
	build.job.status === "pending" || build.job.status === "running" || build.job.status === "canceling";

/**
 * Logs of one build. A running build streams new lines; a finished build
 * loads them once, and only when `enabled`. Mount it with `key={build.id}`,
 * so a new build starts with an empty log.
 */
export const useBuildLogs = (build: WorkspaceBuild | undefined, enabled: boolean) => {
	const client = useClient();
	const [logs, setLogs] = useState<ProvisionerJobLog[]>([]);
	const [error, setError] = useState<string | null>(null);
	const buildId = build?.id;
	const active = build ? jobActive(build) : false;
	const activeRef = useRef(active);
	const lastId = useRef(0);

	useEffect(() => {
		activeRef.current = active;
	}, [active]);

	const append = useCallback((next: ProvisionerJobLog[]) => {
		const fresh = next.filter((l) => l.id > lastId.current);
		if (fresh.length === 0) return;
		lastId.current = fresh[fresh.length - 1].id;
		setLogs((prev) => [...prev, ...fresh]);
	}, []);

	useEffect(() => {
		if (!buildId || !enabled || !active) return;
		return openReconnectingSocket<ProvisionerJobLog>({
			client,
			url: () =>
				client.webSocketURL(`/api/v2/workspacebuilds/${buildId}/logs`, {
					follow: true,
					after: lastId.current || undefined,
				}),
			onMessage: (log) => append([log]),
			// The server closes the stream when the job ends.
			shouldReconnect: () => activeRef.current,
		});
	}, [client, buildId, enabled, active, append]);

	useEffect(() => {
		// Load the full log once a build is finished (and after a stream, to
		// catch the last lines).
		if (!buildId || !enabled || active) return;
		const controller = new AbortController();
		getBuildLogs(client, buildId, controller.signal)
			.then(append)
			.catch((err: unknown) => {
				if (!controller.signal.aborted) {
					setError(err instanceof Error ? err.message : "The logs did not load.");
				}
			});
		return () => controller.abort();
	}, [client, buildId, enabled, active, append]);

	return { logs, error, streaming: active && enabled };
};

/**
 * Polls until `build` is no longer running. Fails if another build replaced
 * it (for example a stop or start from another client), so a restart never
 * continues after a build it did not start.
 */
const waitForBuild = async (client: CoderClient, workspaceId: string, build: WorkspaceBuild): Promise<Workspace> => {
	const deadline = Date.now() + 15 * 60_000;
	for (;;) {
		const ws = await getWorkspace(client, workspaceId);
		if (ws.latest_build.id !== build.id) {
			throw new Error("Another build started on this workspace. Check it, then try again.");
		}
		if (!isTransitioning(ws.latest_build.status)) return ws;
		if (Date.now() > deadline) throw new Error("The build did not finish in 15 minutes.");
		await new Promise((r) => setTimeout(r, 1_500));
	}
};

/** An update that needs values for some parameters first. */
export interface ParameterRequest {
	workspace: Workspace;
	versionId: string;
	/** All parameters of the new version. */
	parameters: TemplateVersionParameter[];
	/** The parameters to show in the form. */
	ask: TemplateVersionParameter[];
	previous: WorkspaceBuildParameter[];
}

export type PendingAction = WorkspaceAction | "cancel" | "delete" | null;

export const useWorkspaceActions = () => {
	const client = useClient();
	const queryClient = useQueryClient();
	const [pending, setPending] = useState<PendingAction>(null);
	const [error, setError] = useState<string | null>(null);
	const [parameterRequest, setParameterRequest] = useState<ParameterRequest | null>(null);

	const refresh = useCallback(
		async (workspaceId: string) => {
			try {
				storeWorkspace(queryClient, await getWorkspace(client, workspaceId));
			} catch {
				// The watch socket or the next poll catches up.
			}
			void queryClient.invalidateQueries({ queryKey: workspacesQueryKey });
		},
		[client, queryClient],
	);

	const stopAndWait = useCallback(
		async (ws: Workspace) => {
			if (ws.latest_build.status !== "running") return;
			const stop = await createWorkspaceBuild(client, ws.id, { transition: "stop" });
			void refresh(ws.id);
			const stopped = await waitForBuild(client, ws.id, stop);
			if (stopped.latest_build.status !== "stopped") {
				throw new Error(`The stop build ended as "${stopped.latest_build.status}".`);
			}
		},
		[client, refresh],
	);

	/** Starts the new template version, or asks for missing parameters. */
	/**
	 * Starts the new template version, or asks for missing parameters. A
	 * running workspace gets one stop build with a chained start (on_success),
	 * so coderd starts it right after the stop and no other build can come
	 * between them.
	 */
	const update = useCallback(
		async (ws: Workspace, values?: WorkspaceBuildParameter[], versionId?: string) => {
			const targetVersion =
				versionId ?? (await getTemplate(client, ws.template_id)).active_version_id;
			const [parameters, previous] = await Promise.all([
				getRichParameters(client, targetVersion),
				getBuildParameters(client, ws.latest_build.id),
			]);
			const explainBlocked = (blocked: readonly { name: string; display_name?: string }[]) =>
				new Error(
					`The new template version does not accept the current value of ${blocked
						.map((p) => `"${p.display_name || p.name}"`)
						.join(", ")}, and it cannot change after creation. Ask a template admin to fix the template, or create a new workspace.`,
				);
			// Check every value the new version needs before anything stops
			// the workspace.
			if (!values) {
				const ask = parametersToAsk(parameters, previous);
				const blocked = blockedParameters(ask, previous);
				if (blocked.length > 0) throw explainBlocked(blocked);
				if (ask.length > 0) {
					setParameterRequest({ workspace: ws, versionId: targetVersion, parameters, ask, previous });
					return;
				}
			}
			try {
				if (ws.latest_build.status === "running") {
					// The chained start uses the template's active version.
					await createWorkspaceBuild(client, ws.id, {
						transition: "stop",
						on_success: { transition: "start", rich_parameter_values: values ?? [] },
					});
				} else {
					await createWorkspaceBuild(client, ws.id, {
						transition: "start",
						template_version_id: targetVersion,
						rich_parameter_values: values ?? [],
					});
				}
			} catch (err) {
				if (err instanceof ApiError && err.status === 400) {
					// Field errors name the parameters. Classic templates can
					// fail without them; then offer every changeable parameter.
					const rejected = err.validations.map((v) => v.field);
					const ask =
						rejected.length > 0
							? parametersToAsk(parameters, previous, rejected)
							: parameters.filter((p) => p.mutable && !p.ephemeral);
					const blocked = blockedParameters(ask, previous);
					if (blocked.length > 0) throw explainBlocked(blocked);
					setParameterRequest({ workspace: ws, versionId: targetVersion, parameters, ask, previous });
					throw new Error(`The new version did not accept the parameters: ${err.message}`);
				}
				throw err;
			}
		},
		[client],
	);

	const run = useCallback(
		async (ws: Workspace, action: Exclude<PendingAction, null>, values?: WorkspaceBuildParameter[]) => {
			setPending(action);
			setError(null);
			try {
				switch (action) {
					case "start":
						await createWorkspaceBuild(client, ws.id, {
							transition: "start",
							template_version_id: startVersionId(ws),
						});
						break;
					case "stop":
						await createWorkspaceBuild(client, ws.id, { transition: "stop" });
						break;
					case "restart":
						if (startVersionId(ws) === ws.template_active_version_id) {
							// One stop build with a chained start: coderd starts the
							// workspace right after the stop, with no gap for another
							// build.
							await createWorkspaceBuild(client, ws.id, {
								transition: "stop",
								on_success: { transition: "start" },
							});
						} else {
							// A chained start can pin an older version only with
							// template admin rights, so stop, wait, and start.
							await stopAndWait(ws);
							await createWorkspaceBuild(client, ws.id, {
								transition: "start",
								template_version_id: startVersionId(ws),
							});
						}
						break;
					case "retry":
						await createWorkspaceBuild(client, ws.id, {
							transition: ws.latest_build.transition,
							template_version_id: ws.latest_build.template_version_id,
						});
						break;
					case "update":
						await update(ws, values, parameterRequest?.versionId);
						break;
					case "activate":
						await activateWorkspace(client, ws.id);
						break;
					case "cancel":
						try {
							await cancelWorkspaceBuild(
								client,
								ws.latest_build.id,
								ws.latest_build.job.status === "pending" ? "pending" : undefined,
							);
						} catch (err) {
							if (err instanceof ApiError && err.status === 412) {
								throw new Error("The build started before the cancel arrived.");
							}
							throw err;
						}
						break;
					case "delete":
						await createWorkspaceBuild(client, ws.id, { transition: "delete" });
						break;
				}
				if (action === "update" && values) setParameterRequest(null);
			} catch (err) {
				setError(err instanceof Error ? err.message : "The action failed.");
			} finally {
				setPending(null);
				void refresh(ws.id);
			}
		},
		[client, stopAndWait, update, refresh, parameterRequest],
	);

	return {
		run,
		pending,
		error,
		clearError: () => setError(null),
		parameterRequest,
		dismissParameters: () => setParameterRequest(null),
	};
};
