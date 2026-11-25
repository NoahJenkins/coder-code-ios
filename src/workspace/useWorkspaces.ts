import { type QueryClient, useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useRef, useState } from "react";

import { ApiError, type CoderClient, SessionEndedError } from "@/api/client";
import { openReconnectingSocket, type SocketStatus } from "@/api/socket";
import type {
	WorkspaceAgentLog,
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
	evaluateDynamicParameters,
	extendWorkspace,
	getBuildLogs,
	getBuildParameters,
	getRichParameters,
	getTemplate,
	getWorkspace,
	listWorkspaces,
} from "@/api/workspaces";
import { useClient } from "@/auth/session";

import {
	type BuildSimulation,
	blockedParameters,
	type Evaluate,
	hasValue,
	isOlderWorkspace,
	isTransitioning,
	type ParameterValues,
	parametersToAsk,
	previewToParameter,
	simulateBuild,
	simulateClassicBuild,
	startVersionId,
	toValueMap,
	type WorkspaceAction,
	workspaceAbilities,
} from "./model";

export const workspacesQueryKey = ["workspaces", "me"] as const;
/** Deleted workspaces seen on a watch socket, so an older poll cannot bring them back. */
const deletedQueryKey = ["workspaces", "deleted"] as const;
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
	if (ws.latest_build.status === "deleted") {
		// Keep deletion records for the whole session (the query client is
		// per session), so a slow poll can never bring a workspace back.
		queryClient.setQueryDefaults(deletedQueryKey, { gcTime: Infinity, staleTime: Infinity });
		queryClient.setQueryData<Record<string, Workspace>>(deletedQueryKey, (prev) => ({ ...prev, [ws.id]: ws }));
	}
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
			// A watch event can be newer than this list. Keep the newer one,
			// and keep out a workspace that a newer event showed as deleted.
			const cached = new Map(
				(queryClient.getQueryData<WorkspacesResponse>(workspacesQueryKey)?.workspaces ?? []).map((w) => [w.id, w]),
			);
			const deleted = queryClient.getQueryData<Record<string, Workspace>>(deletedQueryKey) ?? {};
			const workspaces = fresh.workspaces
				.filter((w) => {
					const gone = deleted[w.id];
					return !gone || isOlderWorkspace(gone, w);
				})
				.map((w) => {
					const c = cached.get(w.id);
					return c && isOlderWorkspace(w, c) ? c : w;
				});
			return { ...fresh, workspaces, count: workspaces.length };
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
 * Reads a Go %q-quoted string body; returns it as is if it cannot. Go's
 * escapes are JSON's plus \xHH, \UHHHHHHHH, \a, and \v.
 */
const unquoteGo = (inner: string): string => {
	try {
		const json = inner.replace(/\\(x[0-9a-fA-F]{2}|U[0-9a-fA-F]{8}|a|v|\\)/g, (all, esc: string) => {
			if (esc === "\\") return all;
			if (esc === "a") return "\\u0007";
			if (esc === "v") return "\\u000b";
			const code = Number.parseInt(esc.slice(1), 16);
			return JSON.stringify(String.fromCodePoint(code)).slice(1, -1);
		});
		return JSON.parse(`"${json}"`) as string;
	} catch {
		return inner;
	}
};

/**
 * Counts form openings for the app's lifetime (not per screen), so a form
 * opened again after the screen remounts never reuses an earlier
 * evaluation.
 */
let formOpenings = 0;

/**
 * The parameters a rejected build names. Field errors come first (dynamic
 * templates send them). Without them, the whole message must be classic
 * coderd's `Unable to validate parameter %q`. The detail is not read: it
 * names the same parameter, and a template's own validation text in it can
 * mention other names.
 */
export const rejectedParameterNames = (err: ApiError): string[] => {
	// Field errors name parameters only in a parameter rejection; workspace
	// tag and preset errors use their own names.
	const fields = /^Unable to validate parameters$/.test(err.message)
		? err.validations.map((v) => v.field).filter(Boolean)
		: [];
	if (fields.length > 0) return [...new Set(fields)];
	const classic = /^Unable to validate parameter "((?:[^"\\]|\\.)*)"$/.exec(err.message);
	return classic ? [unquoteGo(classic[1])] : [];
};

/** The form an update submits from: the build, version, and flow it showed. */
export type UpdateForm = { versionId: string; buildId: string; dynamic: boolean; stopBuildId?: string };

/**
 * Reads the workspace and returns it if its latest build is still the one the
 * user saw, in the same state. Otherwise it throws, and nothing is sent.
 */
const assertUnchanged = async (client: CoderClient, seen: Workspace): Promise<Workspace> => {
	const latest = await getWorkspace(client, seen.id);
	if (
		latest.latest_build.id !== seen.latest_build.id ||
		latest.latest_build.status !== seen.latest_build.status
	) {
		throw new Error("The workspace changed since you looked at it. Check it, then try again.");
	}
	return latest;
};

/**
 * Polls until `build` is no longer running. Fails if another build replaced
 * it (for example a stop or start from another client), so a restart never
 * continues after a build it did not start.
 */
const waitForBuild = async (client: CoderClient, workspaceId: string, build: WorkspaceBuild): Promise<Workspace> => {
	const deadline = Date.now() + 15 * 60_000;
	for (;;) {
		let ws: Workspace;
		try {
			ws = await getWorkspace(client, workspaceId);
		} catch (err) {
			// A network error or a 5xx/429 is temporary: keep checking the same
			// build until the deadline. Other errors (403, 404) stop.
			// A request from an ended session is final.
			const temporary =
				!(err instanceof SessionEndedError) &&
				(!(err instanceof ApiError) || err.status >= 500 || err.status === 429);
			if (!temporary || Date.now() > deadline) throw err;
			await new Promise((r) => setTimeout(r, 3_000));
			continue;
		}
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
	/** The build that `previous` came from. The form's values belong to it. */
	buildId: string;
	versionId: string;
	/** All parameters of the new version. */
	parameters: TemplateVersionParameter[];
	/** The parameters to show in the form. */
	ask: TemplateVersionParameter[];
	previous: WorkspaceBuildParameter[];
	/**
	 * The template uses dynamic parameters. The form then evaluates the
	 * template on the server with the stored values and the edits, and uses
	 * its fields, masking, and errors; rules can depend on other values.
	 */
	dynamic: boolean;
	/** Values the user already entered, carried into a reopened form. */
	draft?: ParameterValues;
	/** Changes on every opening, so the form starts again and checks anew. */
	revision: number;
	/**
	 * This form's update stopped the workspace (this build), but a later
	 * step failed. The next tap reloads that stop's values and shows the
	 * form again with the draft.
	 */
	stopBuildId?: string;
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
		/**
		 * Returns the stop build's ID, or null when the workspace was not
		 * running. `onStop` runs as soon as coderd accepts the stop, before
		 * the wait (which can time out on a busy provisioner).
		 */
		async (ws: Workspace, onStop?: (stopBuildId: string) => void): Promise<string | null> => {
			if (ws.latest_build.status !== "running") return null;
			const stop = await createWorkspaceBuild(client, ws.id, { transition: "stop" });
			onStop?.(stop.id);
			void refresh(ws.id);
			const stopped = await waitForBuild(client, ws.id, stop);
			if (stopped.latest_build.status !== "stopped") {
				throw new Error(`The stop build ended as "${stopped.latest_build.status}".`);
			}
			return stop.id;
		},
		[client, refresh],
	);

	/**
	 * Starts the new template version, or asks for missing parameters.
	 *
	 * It stops, waits for that stop build, then starts the checked version
	 * (pinned). It does not use a chained start (on_success): coderd checks
	 * the chained start's parameters only after the stop and records a
	 * rejection itself, so the stop request cannot report it, and a rejected
	 * update would leave the workspace stopped with no error. A start error
	 * is reported, and the form stays open for a value the user can change.
	 * When a value that cannot change blocks the update, a classic template
	 * closes the form (nothing in it can help); a dynamic template keeps it
	 * open, because the rejection can depend on other values. Like the web
	 * UI, this leaves a short gap between the stop and the start; closing it
	 * needs a pinned chained start, which needs template update permission.
	 */
	const update = useCallback(
		async (ws: Workspace, values?: WorkspaceBuildParameter[], form?: UpdateForm) => {
			const targetVersion = form?.versionId ?? (await getTemplate(client, ws.template_id)).active_version_id;
			// Always work from the current state, never from the snapshot a
			// form was opened with.
			const now = await getWorkspace(client, ws.id);
			const [parameters, previous] = await Promise.all([
				getRichParameters(client, targetVersion),
				getBuildParameters(client, now.latest_build.id),
			]);
			const isDynamic = (at: Workspace) => !at.template_use_classic_parameter_flow;
			// The form and the start use one version. If another one became
			// active, coderd can refuse the start (when the template requires
			// the active version), so the update starts again from the top.
			const versionMoved = (at: Workspace) => at.template_active_version_id !== targetVersion;
			const openForm = (
				at: Workspace,
				atPrevious: WorkspaceBuildParameter[],
				ask: TemplateVersionParameter[],
				draft?: ParameterValues,
			) => {
				formOpenings += 1;
				setParameterRequest({
					workspace: at,
					buildId: at.latest_build.id,
					versionId: targetVersion,
					parameters,
					ask,
					previous: atPrevious,
					dynamic: isDynamic(at),
					draft,
					revision: formOpenings,
				});
			};
			const names = (blocked: readonly { name: string; display_name?: string }[]) =>
				blocked.map((p) => `"${p.display_name || p.name}"`).join(", ");
			// A value the user cannot change blocks the update. In a classic
			// template its rules do not depend on other values, so the form has
			// no use: close it, so the error shows on the workspace screen and
			// the stale form cannot be submitted again.
			const explainBlocked = (blocked: readonly { name: string; display_name?: string }[]) => {
				setParameterRequest(null);
				return new Error(
					`The new template version does not accept the current value of ${names(blocked)}, and it cannot change after creation. Ask a template admin to fix the template, or create a new workspace.`,
				);
			};
			// The same case for a dynamic template: a rule can depend on other
			// values, so the form stays open. It evaluates the template on the
			// server and shows the blocked fields locked.
			const keepOpenBlocked = (blocked: readonly { name: string; display_name?: string }[]) =>
				new Error(
					`The new template version does not accept the current value of ${names(blocked)}, which cannot change after creation. Its rules can depend on other values: change them and try again, or ask a template admin.`,
				);
			const evaluate: Evaluate = (version, inputs) =>
				evaluateDynamicParameters(client, version, inputs, now.owner_id);
			const asBuildParameters = (v: ParameterValues): WorkspaceBuildParameter[] =>
				Object.entries(v).map(([name, value]) => ({ name, value }));
			// The values a start builds on. A running workspace stops first,
			// and coderd resolves the stop on its current version, which resets
			// that version's ephemeral values.
			const startBaseline = async (at: Workspace, atPrevious: WorkspaceBuildParameter[]) => {
				const prev = toValueMap(atPrevious);
				if (at.latest_build.status !== "running") return prev;
				const version = at.latest_build.template_version_id;
				if (isDynamic(at)) {
					const stop = await simulateBuild(evaluate, version, prev, {}, "stop");
					return stop.failed ? prev : stop.values;
				}
				const stop = simulateClassicBuild(await getRichParameters(client, version), prev, {}, "stop");
				return Object.keys(stop.errors).length > 0 ? prev : stop.values;
			};
			// Edits that a dynamic start would not apply: their field is gone,
			// or fixed with another value. Known only from a complete render.
			const lostEdits = (sim: BuildSimulation, baseline: ParameterValues, draft: ParameterValues) => {
				if (!sim.complete) return [];
				const byName = new Map(sim.parameters.map((p) => [p.name, p]));
				return Object.keys(draft).filter((n) => {
					const p = byName.get(n);
					return !p || (!p.mutable && hasValue(baseline, n) && baseline[n] !== draft[n]);
				});
			};
			// Resolves the start on `baseline` with `draft` the way coderd will.
			// Returns the fields that need a change, and the ones among them
			// that cannot change.
			const simulateStart = async (at: Workspace, baseline: ParameterValues, draft: ParameterValues) => {
				let ask: TemplateVersionParameter[];
				let failed: boolean;
				if (isDynamic(at)) {
					const sim = await simulateBuild(evaluate, targetVersion, baseline, draft, "start", parameters);
					ask = sim.parameters.filter((p) => hasValue(sim.errors, p.name)).map(previewToParameter);
					failed = sim.failed || lostEdits(sim, baseline, draft).length > 0;
				} else {
					const sim = simulateClassicBuild(parameters, baseline, draft);
					ask = parameters.filter((p) => hasValue(sim.errors, p.name));
					failed = ask.length > 0;
				}
				const blocked = ask.filter((p) => !p.mutable && hasValue(baseline, p.name));
				return { failed, ask, blocked };
			};
			// Checks the form's values for a start on `at`. When the start
			// would fail, opens the form again (with the values) and throws.
			const checkDraft = async (
				at: Workspace,
				baseline: ParameterValues,
				draft: ParameterValues,
				prefix: string,
			): Promise<void> => {
				const { failed, ask, blocked } = await simulateStart(at, baseline, draft);
				if (!failed) return;
				if (!isDynamic(at) && blocked.length > 0) throw new Error(prefix + explainBlocked(blocked).message);
				// A classic form keeps the fields the user already set.
				const fields = isDynamic(at)
					? ask
					: parameters.filter((p) => ask.includes(p) || hasValue(draft, p.name));
				openForm(at, asBuildParameters(baseline), fields, draft);
				throw new Error(
					prefix +
						(blocked.length > 0
							? keepOpenBlocked(blocked).message
							: "The new version needs other values. Check them, then update again."),
				);
			};
			// What the new version needs, from one snapshot. Opens the form
			// when a value needs a change (always when `reopen`); a classic
			// blocked value closes it.
			const check = async (
				at: Workspace,
				atPrevious: WorkspaceBuildParameter[],
				reopen: boolean,
				draft?: ParameterValues,
			): Promise<{ needsForm: boolean; blockedError: Error | null }> => {
				const baseline = await startBaseline(at, atPrevious);
				const { failed, ask, blocked } = await simulateStart(at, baseline, {});
				if (!isDynamic(at) && blocked.length > 0) return { needsForm: true, blockedError: explainBlocked(blocked) };
				if (!failed && !reopen) return { needsForm: false, blockedError: null };
				// A classic form reopened with nothing to fix offers every
				// changeable field.
				const fields =
					!isDynamic(at) && ask.length === 0 ? parameters.filter((p) => p.mutable && !p.ephemeral) : ask;
				// A classic form also shows the fields the draft sets.
				const withDraft =
					draft && !isDynamic(at)
						? parameters.filter((p) => fields.includes(p) || hasValue(draft, p.name))
						: fields;
				openForm(at, asBuildParameters(baseline), withDraft, draft);
				return { needsForm: failed, blockedError: blocked.length > 0 ? keepOpenBlocked(blocked) : null };
			};
			// A form belongs to one build and one parameter flow. If either
			// changed (another build ran, or an admin switched the template's
			// flow), the right form opens again with fresh values.
			const formStale = (at: Workspace) =>
				!!values && (form?.buildId !== at.latest_build.id || form?.dynamic !== isDynamic(at));
			const newerVersion = () => {
				setParameterRequest(null);
				return new Error("A newer template version became active. Tap Update again to use it.");
			};

			// A tap on Update belongs to the build on screen. If another build
			// ran since, do nothing and let the user look again.
			if (
				!values &&
				(now.latest_build.id !== ws.latest_build.id || now.latest_build.status !== ws.latest_build.status)
			) {
				throw new Error("The workspace changed since you looked at it. Check it, then try again.");
			}
			if (versionMoved(now)) throw newerVersion();
			if (formStale(now)) {
				// This form's own stop: its values still apply. Show them again
				// on the stop's real values, so the user checks them first.
				const ownStop =
					form?.stopBuildId === now.latest_build.id && form?.dynamic === isDynamic(now) && !!values;
				// That stop may still run, or may have failed: keep the form and
				// its values as they are until it has stopped.
				if (ownStop && now.latest_build.status !== "stopped") {
					setParameterRequest((r) => (r ? { ...r, draft: toValueMap(values) } : r));
					throw new Error(
						isTransitioning(now.latest_build.status)
							? "This update's stop is still running. Wait until it finishes, then tap Update workspace again."
							: `This update's stop ended as "${now.latest_build.status}". Check the workspace, then try again.`,
					);
				}
				const { blockedError } = await check(now, previous, true, ownStop ? toValueMap(values) : undefined);
				if (ownStop && !blockedError) {
					throw new Error(
						"This update stopped the workspace, and the new version did not start yet. Check the values, then tap Update workspace again.",
					);
				}
				throw (
					blockedError ??
					new Error("The workspace changed while the form was open. Check the values, then update again.")
				);
			}
			// Check everything before anything stops the workspace. A form's
			// values are checked again: rules can depend on things that changed
			// since the form showed them (for example the owner's groups).
			if (values) {
				await checkDraft(now, await startBaseline(now, previous), toValueMap(values), "");
			} else {
				const { needsForm, blockedError } = await check(now, previous, false);
				if (blockedError) throw blockedError;
				if (needsForm) return;
			}

			// Another build can finish while the reads above run. Check again
			// right before the stop, so the stop never hits a build that the
			// checks did not see. (A build can still land between this read and
			// the stop request; coderd has no expected-build precondition.)
			const latest = await getWorkspace(client, ws.id);
			if (versionMoved(latest)) throw newerVersion();
			const latestChanged = latest.latest_build.id !== now.latest_build.id;
			if (latestChanged || formStale(latest) || isDynamic(latest) !== isDynamic(now)) {
				if (values) {
					const latestPrevious = latestChanged ? await getBuildParameters(client, latest.latest_build.id) : previous;
					const { blockedError } = await check(latest, latestPrevious, true);
					if (blockedError) throw blockedError;
				}
				throw new Error(
					latestChanged
						? "Another build ran on this workspace just now. Check it, then update again."
						: "The template's parameter settings changed. Check the values, then update again.",
				);
			}
			// Decide from this final snapshot: the same build can have moved on
			// (for example from starting to running) since the first read.
			if (isTransitioning(latest.latest_build.status)) {
				throw new Error("A build is running on this workspace. Update again when it finishes.");
			}
			// The same build can have finished (for example from starting to
			// running) since the checks above. A running workspace stops first,
			// which changes the values the start builds on: check again on this
			// snapshot, then make sure nothing moved during that check.
			if (latest.latest_build.status !== now.latest_build.status) {
				if (values) {
					await checkDraft(latest, await startBaseline(latest, previous), toValueMap(values), "");
				} else {
					const { needsForm, blockedError } = await check(latest, previous, false);
					if (blockedError) throw blockedError;
					if (needsForm) return;
				}
				const again = await getWorkspace(client, ws.id);
				if (versionMoved(again)) throw newerVersion();
				if (
					again.latest_build.id !== latest.latest_build.id ||
					again.latest_build.status !== latest.latest_build.status ||
					isDynamic(again) !== isDynamic(latest)
				) {
					throw new Error("Another build ran on this workspace just now. Check it, then update again.");
				}
			}
			const wasRunning = latest.latest_build.status === "running";
			// The build the start follows: this update's stop, or the build
			// that was already there.
			const draft: ParameterValues = toValueMap(values ?? []);
			// Remember the stop as soon as coderd accepts it: if the wait for it
			// fails (for example a busy provisioner), the next tap still knows
			// the stop is this form's own and keeps the values.
			const stopBuildId = await stopAndWait(latest, (id) => {
				if (values) setParameterRequest((r) => (r ? { ...r, draft, stopBuildId: id } : r));
			});
			const ownBuildId = stopBuildId ?? latest.latest_build.id;
			if (stopBuildId) {
				// Check again after the stop: another client or an admin can act
				// while it runs, and the stop's own values are now known.
				const stopped = "The workspace stopped, but the new version did not start. ";
				const unchanged = (at: Workspace) =>
					at.latest_build.id === stopBuildId && isDynamic(at) === isDynamic(latest) && !versionMoved(at);
				let ready: Workspace;
				let readyPrevious: WorkspaceBuildParameter[];
				try {
					const at = await getWorkspace(client, ws.id);
					const atPrevious = await getBuildParameters(client, at.latest_build.id);
					if (unchanged(at)) await checkDraft(at, toValueMap(atPrevious), draft, stopped);
					// The checks take time; read again right before the start.
					ready = unchanged(at) ? await getWorkspace(client, ws.id) : at;
					readyPrevious =
						ready.latest_build.id === at.latest_build.id
							? atPrevious
							: await getBuildParameters(client, ready.latest_build.id);
				} catch (err) {
					if (err instanceof Error && err.message.startsWith(stopped)) throw err;
					// A read failed. Keep the form and its values, and remember
					// this update's stop: the next tap reloads the stop's values
					// (a build ID always comes with its own parameters).
					setParameterRequest((r) => (r ? { ...r, draft, stopBuildId } : r));
					throw new Error(
						`${stopped}A check after the stop failed: ${err instanceof Error ? err.message : "unknown error"}. Tap Update to try again.`,
					);
				}
				if (!unchanged(ready)) {
					if (versionMoved(ready)) throw new Error(stopped + newerVersion().message);
					let blocked = "";
					if (values) {
						try {
							blocked = (await check(ready, readyPrevious, true)).blockedError?.message ?? "";
						} catch {
							setParameterRequest(null);
						}
					}
					throw new Error(
						`${stopped}The workspace changed meanwhile. ${blocked ? `${blocked} ` : ""}Check it, then update again.`,
					);
				}
			}
			try {
				await createWorkspaceBuild(client, ws.id, {
					transition: "start",
					template_version_id: targetVersion,
					rich_parameter_values: values ?? [],
				});
			} catch (err) {
				const prefix = wasRunning ? "The workspace stopped, but the new version did not start. " : "";
				// A 400 about workspace tags or presets is the template's
				// problem, not the parameters': no parameter form can fix it.
				// Only coderd's parameter messages mean that a value was
				// rejected. Any other 400 (workspace tags, presets, an archived
				// version, ...) is not something the parameter form can fix.
				const parameterRejection =
					err instanceof ApiError &&
					err.status === 400 &&
					/^(Unable to validate parameter|resolve parameters|Unable to build workspace with unsupported parameters)/.test(
						err.message,
					);
				const templateError = err instanceof ApiError && err.status === 400 && !parameterRejection;
				// Not a parameter rejection (for example a 503, or a tag error):
				// keep the form and its values, now on this update's stop and
				// that stop's own values, so the next tap checks again from
				// there.
				if (stopBuildId && !parameterRejection) {
					try {
						const after = await getWorkspace(client, ws.id);
						if (after.latest_build.id !== ownBuildId) throw new Error("another build");
						const afterPrevious = await getBuildParameters(client, ownBuildId);
						formOpenings += 1;
						const revision = formOpenings;
						setParameterRequest((r) =>
							r ? { ...r, workspace: after, buildId: ownBuildId, previous: afterPrevious, draft, revision } : r,
						);
					} catch {
						// The next tap reloads the stop's values with the draft.
						setParameterRequest((r) => (r ? { ...r, draft, stopBuildId: ownBuildId } : r));
					}
				}
				if (templateError) {
					const details = [
						err.detail,
						...err.validations.map((v) => `${v.field}: ${v.detail}`),
					].filter(Boolean);
					throw new Error(
						`${prefix}coderd did not start the new version: ${[err.message, ...details].join(". ")}. If this names the template, ask a template admin.`,
					);
				}
				if (parameterRejection) {
					// Rebuild the form from one consistent state after the
					// failure: the current build and its own parameters.
					// The build ID and its parameters always come as a pair. If
					// either read fails, report it and open no form, so stale
					// values are never labelled with a newer build.
					let after: Workspace;
					let afterPrevious: WorkspaceBuildParameter[];
					try {
						after = await getWorkspace(client, ws.id);
						afterPrevious =
							after.latest_build.id === now.latest_build.id
								? previous
								: await getBuildParameters(client, after.latest_build.id);
					} catch {
						setParameterRequest(null);
						throw new Error(
							`${prefix}The new version did not accept the parameters, and the current values did not load. Tap Update to try again.`,
						);
					}
					// Another client's build ran after this update's stop. The
					// values entered here belong to the old state: show that
					// build's values instead and ask the user to check them.
					if (after.latest_build.id !== ownBuildId) {
						let blocked = "";
						try {
							blocked = (await check(after, afterPrevious, true)).blockedError?.message ?? "";
						} catch {
							setParameterRequest(null);
						}
						throw new Error(
							`${prefix}${blocked ? `${blocked} ` : ""}Another build ran on this workspace meanwhile. Check the values, then update again.`,
						);
					}
					// Field errors name the parameters. Classic coderd names one
					// parameter per rejection in its message, so keep the fields
					// the user already corrected (with their values) and add the
					// newly rejected one; retries then converge instead of
					// alternating. Without any name, offer every changeable field.
					const rejected = rejectedParameterNames(err);
					const submitted = values ?? [];
					const asked = [...new Set([...rejected, ...submitted.map((v) => v.name)])];
					const ask =
						asked.length > 0
							? parametersToAsk(parameters, afterPrevious, asked)
							: parameters.filter((p) => p.mutable && !p.ephemeral);
					if (!isDynamic(after)) {
						// Only a rejected (or now invalid) value blocks; an
						// unchanged immutable field the user submitted shows
						// locked.
						const blocked = blockedParameters(parametersToAsk(parameters, afterPrevious, rejected), afterPrevious);
						if (blocked.length > 0) throw new Error(prefix + explainBlocked(blocked).message);
					}
					// A dynamic form evaluates again and shows the server's
					// errors, also for a value that cannot change. Values typed
					// for one parameter flow do not carry over to another.
					openForm(after, afterPrevious, ask, isDynamic(after) === isDynamic(latest) ? draft : undefined);
					throw new Error(`${prefix}The new version did not accept the parameters: ${err.message}`);
				}
				if (prefix && err instanceof Error) throw new Error(prefix + err.message);
				throw err;
			}
		},
		[client, stopAndWait],
	);

	const run = useCallback(
		async (ws: Workspace, action: Exclude<PendingAction, null>, values?: WorkspaceBuildParameter[]) => {
			setPending(action);
			setError(null);
			try {
				// Act only on the build the user saw. If another client changed
				// the workspace since, do nothing and let the user look again.
				const current = ["start", "stop", "restart", "retry", "delete"].includes(action)
					? await assertUnchanged(client, ws)
					: ws;
				// The action must still be offered for that state. For example a
				// template promotion can make Restart start a newer version when
				// the template requires the active one; Restart is then gone and
				// Update is offered instead.
				const abilities = workspaceAbilities(current);
				const allowed =
					action === "delete"
						? abilities.canDelete
						: action === "start" || action === "stop" || action === "restart" || action === "retry"
							? abilities.actions.includes(action)
							: true;
				if (!allowed) {
					throw new Error("That action is no longer available for this workspace. Check it, then try again.");
				}
				switch (action) {
					case "start":
						await createWorkspaceBuild(client, ws.id, {
							transition: "start",
							template_version_id: startVersionId(current),
						});
						break;
					case "stop":
						await createWorkspaceBuild(client, ws.id, { transition: "stop" });
						break;
					case "restart":
						// Stop, wait for that build, then start the same version
						// (pinned, so a promotion meanwhile is not an upgrade). See
						// update for why this does not use a chained start.
						await stopAndWait(current);
						try {
							await createWorkspaceBuild(client, ws.id, {
								transition: "start",
								template_version_id: startVersionId(current),
							});
						} catch (err) {
							throw new Error(
								`The workspace stopped, but it did not start again. ${err instanceof Error ? err.message : ""}`.trim(),
							);
						}
						break;
					case "retry":
						await createWorkspaceBuild(client, ws.id, {
							transition: current.latest_build.transition,
							template_version_id: current.latest_build.template_version_id,
						});
						break;
					case "update":
						await update(
							ws,
							values,
							parameterRequest
								? {
										versionId: parameterRequest.versionId,
										buildId: parameterRequest.buildId,
										dynamic: parameterRequest.dynamic,
										stopBuildId: parameterRequest.stopBuildId,
									}
								: undefined,
						);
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

/**
 * The startup logs of an agent, streamed while `enabled`. Each socket frame
 * is a batch of lines; the first is the backlog. The server ends the stream
 * when the agent leaves the latest build.
 */
export const useAgentLogs = (agentId: string, enabled: boolean, inLatestBuild: boolean) => {
	const client = useClient();
	const [logs, setLogs] = useState<WorkspaceAgentLog[]>([]);
	const lastId = useRef(0);
	const liveRef = useRef(inLatestBuild);
	useEffect(() => {
		liveRef.current = inLatestBuild;
	}, [inLatestBuild]);

	useEffect(() => {
		if (!enabled) return;
		return openReconnectingSocket<WorkspaceAgentLog[]>({
			client,
			url: () =>
				client.webSocketURL(`/api/v2/workspaceagents/${encodeURIComponent(agentId)}/logs`, {
					follow: true,
					after: lastId.current || 0,
					// Safari (and so iOS) has a bug with compressed large frames.
					no_compression: true,
				}),
			onMessage: (batch) => {
				const fresh = (batch ?? []).filter((l) => l.id > lastId.current);
				if (fresh.length === 0) return;
				lastId.current = fresh[fresh.length - 1].id;
				// Shown in time order, as the web sorts them; the ID only finds new lines.
				setLogs((prev) =>
					[...prev, ...fresh].sort((a, b) => a.created_at.localeCompare(b.created_at) || a.id - b.id),
				);
			},
			shouldReconnect: () => liveRef.current,
		});
	}, [client, agentId, enabled]);

	return logs;
};

/**
 * Moves the auto-stop time by whole hours, as the web's ±1 hour buttons
 * do: the screen changes at once, and one request goes out 500 ms after
 * the last tap. On an error the last time that the server accepted comes back.
 */
export const useDeadline = (workspace: Workspace | undefined) => {
	const client = useClient();
	const queryClient = useQueryClient();
	const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
	const confirmed = useRef<string | undefined>(undefined);
	const [error, setError] = useState<string | null>(null);
	useEffect(() => () => {
		if (timer.current) clearTimeout(timer.current);
	}, []);

	const shift = useCallback(
		(hours: number) => {
			if (!workspace?.latest_build.deadline) return;
			const key = workspaceQueryKey(workspace.id);
			const current = queryClient.getQueryData<Workspace>(key) ?? workspace;
			const from = current.latest_build.deadline;
			if (!from) return;
			confirmed.current ??= from;
			const next = new Date(Date.parse(from) + hours * 3_600_000).toISOString();
			queryClient.setQueryData<Workspace>(key, { ...current, latest_build: { ...current.latest_build, deadline: next } });
			setError(null);
			if (timer.current) clearTimeout(timer.current);
			timer.current = setTimeout(() => {
				timer.current = null;
				extendWorkspace(client, workspace.id, next)
					.then(() => {
						confirmed.current = undefined;
					})
					.catch((err: unknown) => {
						const back = confirmed.current;
						confirmed.current = undefined;
						setError(err instanceof Error ? err.message : "The stop time did not change.");
						const now = queryClient.getQueryData<Workspace>(key);
						if (now && back) {
							queryClient.setQueryData<Workspace>(key, { ...now, latest_build: { ...now.latest_build, deadline: back } });
						}
					});
			}, 500);
		},
		[client, queryClient, workspace],
	);

	return { shift, error };
};
