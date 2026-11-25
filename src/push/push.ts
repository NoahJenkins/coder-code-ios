/**
 * Native push notifications (APNs) for finished, paused, and failed chats.
 *
 * The app registers its APNs device token with coder-code
 * (`POST /api/v2/users/me/push-devices`, coder-code PR #7). coderd then sends
 * the same chat notifications as web push. A deployment without that API
 * answers 404, and the app then skips push without an error.
 */
import * as Application from "expo-application";
import * as Notifications from "expo-notifications";
import * as SecureStore from "expo-secure-store";

import { ApiError, type CoderClient } from "@/api/client";
import { IN_EXPO_GO } from "@/expoGo";

const DEVICE_KEY = "coder.push.device.v1";
/** The saved registration's generation (servers that report one). */
const GENERATION_KEY = "coder.push.device-generation.v1";
/** Device rows that a sign-out could not delete, to retry at the next sign-in. */
const PENDING_KEY = "coder.push.pending-deletes.v1";

interface PendingDelete {
	baseURL: string;
	deviceId: string;
	/** The registration to delete; absent for servers without generations. */
	generation?: number;
}

const readPending = async (): Promise<PendingDelete[]> => {
	try {
		return JSON.parse((await SecureStore.getItemAsync(PENDING_KEY)) ?? "[]") as PendingDelete[];
	} catch {
		return [];
	}
};

const writePending = (pending: PendingDelete[]) =>
	pending.length > 0
		? SecureStore.setItemAsync(PENDING_KEY, JSON.stringify(pending))
		: SecureStore.deleteItemAsync(PENDING_KEY);

// The generation is part of an entry: a newer registration of the same row
// needs its own delete.
const samePending = (a: PendingDelete, b: PendingDelete) =>
	a.baseURL === b.baseURL && a.deviceId === b.deviceId && a.generation === b.generation;

/**
 * Runs queue changes one at a time. Each change reads the current queue and
 * writes it back, so two changes must not overlap: a retry that wrote back
 * an older copy would erase an entry that sign-out added meanwhile.
 */
let queueLock: Promise<unknown> = Promise.resolve();
const withQueue = <T,>(change: () => Promise<T>): Promise<T> => {
	const run = queueLock.then(change);
	queueLock = run.catch(() => undefined);
	return run;
};

export interface PushDevice {
	id: string;
	platform: "ios";
	bundle_id: string;
	environment: "sandbox" | "production";
	created_at: string;
	updated_at: string;
	/** Increments on every registration; older servers do not send it. */
	generation?: number;
}

export type PushRegistration =
	| { status: "registered"; device: PushDevice }
	| { status: "denied" }
	| { status: "unsupported" }
	| { status: "unavailable" };

/** Development builds get sandbox tokens. TestFlight and App Store builds get production tokens. */
const apnsEnvironment = async (): Promise<"sandbox" | "production"> => {
	try {
		const env = await Application.getIosPushNotificationServiceEnvironmentAsync();
		if (env === "production") return "production";
		if (env === "development") return "sandbox";
	} catch {
		// Fall through.
	}
	return __DEV__ ? "sandbox" : "production";
};

/**
 * Asks for permission (once), gets the APNs token, and registers it. Safe to
 * call on every launch: the server updates the existing row.
 */
/**
 * The registration that is running now, if any. Sign-out cancels it and
 * waits for it before it cleans up, so a registration cannot finish (and
 * save a device row) after the cleanup ran.
 */
interface RunningRegistration {
	cancelled: boolean;
	done: Promise<unknown>;
	cancelWait?: Promise<void>;
}
let current: RunningRegistration | null = null;

/**
 * Increments at every sign-out. A registration started under an older
 * generation stops, even one that starts after the sign-out began (for
 * example after a pending-delete retry that was still running).
 */
let generation = 0;

/** The generation to pass to `registerForPush`, read when the session starts. */
export const pushGeneration = (): number => generation;

/**
 * The key for ordering registrations: the server's deployment ID, so every
 * URL for one deployment shares one order. Null when it cannot be read; then
 * registration waits for a later attempt instead of using a different key,
 * which could put two sessions' POSTs in different orders.
 */
// Cached per API client, which is per session: a URL can point at another
// deployment in a later session, so every session reads the ID again.
const deploymentIds = new WeakMap<CoderClient, string>();
const deploymentKey = async (client: CoderClient): Promise<string | null> => {
	const known = deploymentIds.get(client);
	if (known) return known;
	try {
		const info = await client.request<{ deployment_id?: string }>("GET", "/api/v2/buildinfo");
		if (info?.deployment_id) {
			deploymentIds.set(client, info.deployment_id);
			return info.deployment_id;
		}
	} catch {
		// Try again at the next attempt.
	}
	return null;
};

/**
 * Device POSTs and DELETEs per deployment, one after another in call order.
 * A DELETE from a sign-out must not land after the next session's POST of
 * the same device row (for example through another URL of the deployment).
 */
const deviceChains = new Map<string, Promise<unknown>>();
const serialPost = <T,>(key: string, request: () => Promise<T>): Promise<T> => {
	const run = (deviceChains.get(key) ?? Promise.resolve()).then(request, request);
	deviceChains.set(key, run.catch(() => undefined));
	return run;
};

/**
 * Deletes a device registration. With its generation, the server deletes
 * only that registration: a DELETE that lands after the next session
 * registered the device again changes nothing, so it needs no ordering and
 * never holds up a registration. Without one (an older server), the DELETE
 * goes in the deployment's order with the registration POSTs, and without
 * the deployment ID it is not sent: returns false, and the caller keeps it
 * pending.
 */
const serialDelete = async (client: CoderClient, deviceId: string, generation?: number): Promise<boolean> => {
	if (typeof generation === "number") {
		try {
			await client.request<void>("DELETE", `/api/v2/users/me/push-devices/${deviceId}/registrations/${generation}`);
			return true;
		} catch (err) {
			// A replica without the route (during a rolling upgrade) answers
			// "Route not found". An unconditional DELETE could remove a newer
			// registration that lands first, so keep this one pending until a
			// replica with the route answers.
			if (err instanceof ApiError && err.status === 404 && err.message === "Route not found.") return false;
			throw err;
		}
	}
	const key = await deploymentKey(client);
	if (!key) return false;
	await serialPost(key, () => client.request<void>("DELETE", `/api/v2/users/me/push-devices/${deviceId}`));
	return true;
};

/** The saved registration's generation, if the server reported one. */
const savedGeneration = async (): Promise<number | undefined> => {
	const raw = await SecureStore.getItemAsync(GENERATION_KEY).catch(() => null);
	const n = raw === null ? Number.NaN : Number(raw);
	return Number.isSafeInteger(n) ? n : undefined;
};

/** Clears the saved device only if it is still this one (not a newer session's). */
const clearDeviceId = async (id: string) => {
	if ((await SecureStore.getItemAsync(DEVICE_KEY).catch(() => null)) === id) {
		await SecureStore.deleteItemAsync(DEVICE_KEY).catch(() => undefined);
		await SecureStore.deleteItemAsync(GENERATION_KEY).catch(() => undefined);
	}
};

/**
 * How long sign-out waits for its DELETE. It can queue behind a stalled
 * registration POST; after this the delete stays pending for a later
 * sign-in to that deployment.
 */
const DELETE_WAIT_MS = 3_000;

/**
 * How long sign-out waits for a running registration. The APNs token request
 * can wait indefinitely without a network, so sign-out must not depend on it.
 * A registration that finishes later queues its own row for deletion.
 */
const CANCEL_WAIT_MS = 3_000;

/**
 * Closes registration for the ending session, then waits for a running
 * registration to settle. The generation changes before the first await, so
 * nothing can start registering in between.
 */
export const cancelPushRegistration = (): Promise<void> => {
	generation++;
	const running = current;
	if (!running) return Promise.resolve();
	running.cancelled = true;
	// One wait per registration: sign-out can call this twice (the sidebar,
	// then the session), and the second call shares the first wait.
	running.cancelWait ??= (async () => {
		let timer: ReturnType<typeof setTimeout> | undefined;
		await Promise.race([
			running.done.catch(() => undefined),
			new Promise((resolve) => {
				timer = setTimeout(resolve, CANCEL_WAIT_MS);
			}),
		]);
		clearTimeout(timer);
	})();
	return running.cancelWait;
};

export const registerForPush = (
	client: CoderClient,
	/** True after the session ended; registration then stops. */
	cancelled: () => boolean = () => false,
	/** The session's generation (`pushGeneration()` when it started). */
	startGeneration: number = generation,
): Promise<PushRegistration> => {
	const run: RunningRegistration = { cancelled: false, done: Promise.resolve() };
	const isCancelled = () => run.cancelled || cancelled() || startGeneration !== generation;
	const done = registerOnce(client, isCancelled).finally(() => {
		if (current === run) current = null;
	});
	run.done = done;
	current = run;
	return done;
};

const registerOnce = async (
	client: CoderClient,
	cancelled: () => boolean,
): Promise<PushRegistration> => {
	// An ended session must not even show the permission prompt.
	if (cancelled()) return { status: "unavailable" };
	// Expo Go's push token is Expo Go's, not this app's.
	if (IN_EXPO_GO) return { status: "unsupported" };
	let permission = await Notifications.getPermissionsAsync();
	if (permission.status !== "granted" && permission.canAskAgain) {
		if (cancelled()) return { status: "unavailable" };
		permission = await Notifications.requestPermissionsAsync({
			ios: { allowAlert: true, allowBadge: false, allowSound: true },
		});
	}
	if (permission.status !== "granted") return { status: "denied" };
	// The permission prompt can stay open across a sign-out. Do not register
	// with APNs again after the sign-out unregistered.
	if (cancelled()) return { status: "unavailable" };

	let token: string;
	try {
		// Without a network, iOS can hold the token request until it connects.
		// Wait for it: a late token still registers the session (the checks
		// below stop an ended one), and sign-out never waits on this for more
		// than CANCEL_WAIT_MS. Expo shares one native request across callers;
		// that is harmless, because the token belongs to the app on this
		// phone, not to an account.
		token = (await Notifications.getDevicePushTokenAsync()).data as string;
	} catch {
		// The simulator without push support, or a build without the entitlement.
		return { status: "unavailable" };
	}

	if (cancelled()) return { status: "unavailable" };
	try {
		const body = {
			platform: "ios",
			device_token: token,
			bundle_id: Application.applicationId ?? "",
			environment: await apnsEnvironment(),
		};
		// One registration POST at a time per deployment, across sessions. The
		// server moves a token to whoever registers it last, so a late POST
		// from a session that ended must not land after the next session's
		// POST. Other deployments have their own rows and do not wait.
		const key = await deploymentKey(client);
		if (!key) return { status: "unavailable" };
		const device = await serialPost(key, async () => {
			if (cancelled()) return null;
			return client.request<PushDevice>("POST", "/api/v2/users/me/push-devices", { body });
		});
		if (!device) return { status: "unavailable" };
		if (cancelled()) {
			// The session ended while the POST ran (sign-out may not have
			// waited for it). Queue the new row for deletion instead of
			// keeping it.
			const entry = { baseURL: client.baseURL, deviceId: device.id, generation: device.generation };
			const queued = withQueue(async () => {
				const pending = await readPending();
				if (!pending.some((p) => samePending(p, entry))) await writePending([...pending, entry]);
			}).catch(() => undefined);
			// A sign-out of this deployment still running (with a session that
			// can authenticate) deletes it now, within its time limit. Join it
			// before the queue write: the cleanup can end during that write.
			if (cleanup && cleanup.baseURL === client.baseURL) {
				const { client: live } = cleanup;
				cleanup.tasks.push(queued.then(() => retryPendingDeletes(live, live.baseURL)).catch(() => undefined));
			}
			await queued;
			return { status: "unavailable" };
		}
		await SecureStore.setItemAsync(DEVICE_KEY, device.id);
		if (typeof device.generation === "number") {
			await SecureStore.setItemAsync(GENERATION_KEY, String(device.generation));
		} else await SecureStore.deleteItemAsync(GENERATION_KEY).catch(() => undefined);
		return { status: "registered", device };
	} catch (err) {
		if (err instanceof ApiError && err.status === 404) return { status: "unsupported" };
		throw err;
	}
};

/**
 * Removes this device's registration on the server, for sign-out. When the
 * server cannot be reached, `forgetPushOnDevice` keeps a record so the next
 * sign-in to that deployment retries the delete.
 */
/**
 * The sign-out cleanup running now. A registration that finishes during it
 * (its POST outlived the cancellation wait) adds the delete of its own row,
 * so that row goes while the session can still authenticate.
 */
let cleanup: { baseURL: string; client: CoderClient; tasks: Promise<unknown>[] } | null = null;

export const unregisterPush = async (client: CoderClient): Promise<void> => {
	const id = await SecureStore.getItemAsync(DEVICE_KEY);
	const generation = await savedGeneration();
	let deleted = false;
	const deleteSaved = id
		? (async () => {
				try {
					deleted = await serialDelete(client, id, generation);
				} catch (err) {
					// Already gone counts as done.
					deleted = err instanceof ApiError && err.status === 404;
				}
			})()
		: Promise.resolve();
	// A registration that finished while sign-out waited for it queued its
	// own row (with its generation): delete it now too.
	const pending = retryPendingDeletes(client, client.baseURL).catch(() => undefined);
	const own = { baseURL: client.baseURL, client, tasks: [deleteSaved, pending] as Promise<unknown>[] };
	cleanup = own;
	let timer: ReturnType<typeof setTimeout> | undefined;
	const slow = new Promise<"slow">((resolve) => {
		timer = setTimeout(() => resolve("slow"), DELETE_WAIT_MS);
	});
	// Wait for every task, including ones added meanwhile, within the limit.
	let waited = 0;
	while (waited < own.tasks.length) {
		const batch = own.tasks.slice(waited);
		waited = own.tasks.length;
		if ((await Promise.race([Promise.all(batch).then(() => "done" as const), slow])) === "slow") break;
	}
	clearTimeout(timer);
	if (cleanup === own) cleanup = null;
	// Not done in time (or not sent): the saved ID stays, so sign-out keeps
	// a pending delete. A DELETE that finishes later changes nothing here.
	if (id && deleted) await clearDeviceId(id);
};

/**
 * Runs at every sign-out. It unregisters the app from APNs on this phone, so
 * the old token stops working (Apple does not promise when; the server
 * removes the row once APNs rejects the token). A device row that the server
 * did not delete is kept as a pending delete for `baseURL`.
 */
export const forgetPushOnDevice = async (baseURL: string | null): Promise<void> => {
	const id = await SecureStore.getItemAsync(DEVICE_KEY).catch(() => null);
	if (id && baseURL) {
		const entry = { baseURL, deviceId: id, generation: await savedGeneration() };
		await withQueue(async () => {
			const pending = await readPending();
			if (!pending.some((p) => samePending(p, entry))) await writePending([...pending, entry]);
		}).catch(() => undefined);
	}
	try {
		await Notifications.unregisterForNotificationsAsync();
	} catch {
		// Push was never set up (for example in the simulator).
	}
	await SecureStore.deleteItemAsync(DEVICE_KEY).catch(() => undefined);
	await SecureStore.deleteItemAsync(GENERATION_KEY).catch(() => undefined);
};

/**
 * Retries device deletes that an earlier sign-out to this deployment could
 * not finish. A delete that the server refuses (the row belongs to another
 * user, or is gone) is dropped: only that user could remove it.
 */
export const retryPendingDeletes = async (
	client: CoderClient,
	baseURL: string,
	options: { waitForConditional?: boolean } = { waitForConditional: true },
): Promise<void> => {
	const mine = (await withQueue(readPending)).filter((p) => p.baseURL === baseURL);
	const settle = async (entries: PendingDelete[]) => {
		const resolved: PendingDelete[] = [];
		await Promise.all(
			entries.map(async (p) => {
				try {
					// Not sent without the deployment ID: keep it for the next try.
					if (await serialDelete(client, p.deviceId, p.generation)) resolved.push(p);
				} catch (err) {
					// Drop the entry only when the row is gone or belongs to
					// another account (404). Keep it on network, auth, and server
					// errors.
					if (err instanceof ApiError && err.status === 404) resolved.push(p);
				}
			}),
		);
		if (resolved.length === 0) return;
		// Remove only what this retry resolved, from the queue as it is now.
		await withQueue(async () => {
			const now = await readPending();
			await writePending(now.filter((e) => !resolved.some((r) => samePending(r, e))));
		}).catch(() => undefined);
	};
	// A DELETE with a generation cannot remove a newer registration, so a
	// registration need not wait for it (a stalled one would hold it up).
	// A DELETE without one is ordered with the registration POSTs anyway.
	const conditional = settle(mine.filter((p) => typeof p.generation === "number"));
	const legacy = settle(mine.filter((p) => typeof p.generation !== "number"));
	if (options.waitForConditional) await Promise.all([conditional, legacy]);
	else {
		void conditional.catch(() => undefined);
		await legacy;
	}
};

/** Reads the chat ID from a notification sent by coderd/apnspush. */
export const chatIdFromNotification = (notification: Notifications.Notification): string | null => {
	const data = notification.request.content.data as Record<string, unknown> | undefined;
	const trigger = notification.request.trigger as { payload?: Record<string, unknown> } | null;
	const id = data?.chat_id ?? trigger?.payload?.chat_id;
	return typeof id === "string" && id ? id : null;
};
