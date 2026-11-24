/// <reference types="jest" />
import { ApiError, type CoderClient } from "@/api/client";

const mockStore = new Map<string, string>();

jest.mock("expo-secure-store", () => ({
	getItemAsync: jest.fn(async (k: string) => mockStore.get(k) ?? null),
	setItemAsync: jest.fn(async (k: string, v: string) => {
		mockStore.set(k, v);
	}),
	deleteItemAsync: jest.fn(async (k: string) => {
		mockStore.delete(k);
	}),
}));

jest.mock("expo-notifications", () => ({
	getPermissionsAsync: jest.fn(async () => ({ status: "granted", canAskAgain: false })),
	requestPermissionsAsync: jest.fn(),
	getDevicePushTokenAsync: jest.fn(async () => ({ data: "ab".repeat(32) })),
	unregisterForNotificationsAsync: jest.fn(async () => undefined),
}));

jest.mock("expo-application", () => ({
	applicationId: "com.example.app",
	getIosPushNotificationServiceEnvironmentAsync: jest.fn(async () => "development"),
}));

// Imported after the mocks.
const push = jest.requireActual<typeof import("../push")>("../push");

/** Build info answers with a deployment ID per URL, unless `deploymentId` is null. */
const withBuildInfo = (
	handler: (method: string, path: string) => Promise<unknown>,
	deploymentId: string | null,
) =>
	jest.fn((method: string, path: string) => {
		if (path !== "/api/v2/buildinfo") return handler(method, path);
		return deploymentId ? Promise.resolve({ deployment_id: deploymentId }) : Promise.reject(new Error("offline"));
	});

const fakeClient = (
	handler: (method: string, path: string) => Promise<unknown>,
	baseURL = "https://coder.example.com",
	deploymentId: string | null = `deployment-of-${baseURL}`,
) => ({ baseURL, request: withBuildInfo(handler, deploymentId) }) as unknown as CoderClient;

/** Calls other than the build info lookup. */
const apiCalls = (client: CoderClient) =>
	(client.request as jest.Mock).mock.calls.filter((c) => c[1] !== "/api/v2/buildinfo");

beforeEach(() => mockStore.clear());

describe("sign-out and push registration", () => {
	it("waits for an in-flight registration, then queues its row for deletion", async () => {
		let finishPost: (v: unknown) => void = () => undefined;
		const client = fakeClient((method) =>
			method === "POST" ? new Promise((resolve) => (finishPost = resolve)) : Promise.resolve(undefined),
		);

		const registration = push.registerForPush(client);
		// Let the registration reach its POST.
		await new Promise((r) => setTimeout(r, 0));

		let cancelled = false;
		const cancel = push.cancelPushRegistration().then(() => {
			cancelled = true;
		});
		await new Promise((r) => setTimeout(r, 0));
		// Sign-out must not continue while the POST is still running.
		expect(cancelled).toBe(false);

		finishPost({ id: "row-1" });
		await registration;
		await cancel;
		expect(cancelled).toBe(true);

		// The row that the late POST saved is queued, not lost.
		await push.forgetPushOnDevice("https://coder.example.com");
		expect(JSON.parse(mockStore.get("coder.push.pending-deletes.v1") ?? "[]")).toEqual([
			{ baseURL: "https://coder.example.com", deviceId: "row-1" },
		]);
	});

	it("keeps pending deletes on server errors and drops them on 404", async () => {
		mockStore.set(
			"coder.push.pending-deletes.v1",
			JSON.stringify([
				{ baseURL: "https://a", deviceId: "server-error" },
				{ baseURL: "https://a", deviceId: "gone" },
				{ baseURL: "https://a", deviceId: "deleted" },
				{ baseURL: "https://b", deviceId: "other-deployment" },
			]),
		);
		const client = fakeClient(async (_method, path) => {
			if (path.endsWith("server-error")) throw new ApiError(500, "db down");
			if (path.endsWith("gone")) throw new ApiError(404, "not found");
			return undefined;
		});

		await push.retryPendingDeletes(client, "https://a");
		expect(JSON.parse(mockStore.get("coder.push.pending-deletes.v1") ?? "[]")).toEqual([
			{ baseURL: "https://a", deviceId: "server-error" },
			{ baseURL: "https://b", deviceId: "other-deployment" },
		]);
	});

	it("stops a registration that starts after sign-out began", async () => {
		const client = fakeClient(async () => ({ id: "late-row" }));
		// The session started, then a pending-delete retry ran ...
		const startGeneration = push.pushGeneration();
		// ... and sign-out began before the retry finished.
		await push.cancelPushRegistration();
		const result = await push.registerForPush(client, () => false, startGeneration);
		expect(result.status).toBe("unavailable");
		expect(apiCalls(client)).toHaveLength(0);
		expect(mockStore.has("coder.push.device.v1")).toBe(false);
	});

	it("keeps an entry that sign-out queues while a retry is running", async () => {
		mockStore.set("coder.push.pending-deletes.v1", JSON.stringify([{ baseURL: "https://a", deviceId: "old" }]));
		let finishDelete: () => void = () => undefined;
		const client = fakeClient(
			() => new Promise<undefined>((resolve) => (finishDelete = () => resolve(undefined))),
		);

		const retry = push.retryPendingDeletes(client, "https://a");
		await new Promise((r) => setTimeout(r, 0));

		// Sign-out queues a new row while the retry's DELETE is in flight.
		mockStore.set("coder.push.device.v1", "new");
		await push.forgetPushOnDevice("https://a");

		finishDelete();
		await retry;
		expect(JSON.parse(mockStore.get("coder.push.pending-deletes.v1") ?? "[]")).toEqual([
			{ baseURL: "https://a", deviceId: "new" },
		]);
	});

	it("does not let a stuck APNs token request hold sign-out", async () => {
		const Notifications = jest.requireMock<typeof import("expo-notifications")>("expo-notifications");
		(Notifications.getDevicePushTokenAsync as jest.Mock).mockImplementationOnce(() => new Promise(() => undefined));
		const client = fakeClient(async () => ({ id: "never" }));
		void push.registerForPush(client);
		await new Promise((r) => setTimeout(r, 0));

		const started = Date.now();
		await push.cancelPushRegistration();
		// Bounded by the cancel wait (3 s), not by the token request.
		expect(Date.now() - started).toBeLessThan(5_000);
		expect(apiCalls(client)).toHaveLength(0);
	}, 10_000);

	it("sends the next session's registration only after a late one from the ended session", async () => {
		let finishA: (v: unknown) => void = () => undefined;
		const clientA = fakeClient(() => new Promise((resolve) => (finishA = resolve)));
		const clientB = fakeClient(async () => ({ id: "row-b" }));

		const a = push.registerForPush(clientA);
		await new Promise((r) => setTimeout(r, 0));
		expect(apiCalls(clientA)).toHaveLength(1);

		// Session A signs out without waiting; session B starts and registers.
		void push.cancelPushRegistration();
		const b = push.registerForPush(clientB, () => false, push.pushGeneration());
		await new Promise((r) => setTimeout(r, 0));
		// B's POST waits for A's, so B's lands last on the server.
		expect(apiCalls(clientB)).toHaveLength(0);

		finishA({ id: "row-a" });
		await a;
		await b;
		expect(apiCalls(clientB)).toHaveLength(1);
		expect(mockStore.get("coder.push.device.v1")).toBe("row-b");
		// A's late row is queued for deletion, not kept.
		expect(JSON.parse(mockStore.get("coder.push.pending-deletes.v1") ?? "[]")).toEqual([
			{ baseURL: "https://coder.example.com", deviceId: "row-a" },
		]);
	});

	it("sends a new registration only after the sign-out DELETE on the same deployment", async () => {
		const order: string[] = [];
		let finishDelete: (v: unknown) => void = () => undefined;
		const old = fakeClient(
			(method) => {
				if (method === "DELETE") {
					order.push("delete");
					return new Promise((resolve) => (finishDelete = resolve));
				}
				order.push("post-old");
				return Promise.resolve({ id: "row" });
			},
			"https://a.example.com",
			"same-deployment",
		);
		await push.registerForPush(old);
		const signOut = push.unregisterPush(old);
		await new Promise((r) => setTimeout(r, 0));

		// The next session reaches the same deployment through another URL.
		const next = fakeClient(
			async () => {
				order.push("post-new");
				return { id: "row" };
			},
			"https://b.example.com",
			"same-deployment",
		);
		const registration = push.registerForPush(next);
		await new Promise((r) => setTimeout(r, 20));
		expect(order).toEqual(["post-old", "delete"]);

		finishDelete(undefined);
		await signOut;
		expect((await registration).status).toBe("registered");
		expect(order).toEqual(["post-old", "delete", "post-new"]);
	});

	it("does not let a DELETE queued behind a stalled POST hold sign-out", async () => {
		jest.useFakeTimers({ doNotFake: ["setImmediate", "nextTick", "queueMicrotask"] });
		const flush = () => new Promise<void>((resolve) => setImmediate(() => resolve()));
		try {
			mockStore.set("coder.push.device.v1", "row-saved");
			let posts = 0;
			const client = fakeClient(
				(method) => {
					if (method === "POST") {
						posts++;
						return new Promise(() => undefined);
					}
					return Promise.resolve(undefined);
				},
				"https://stall.example.com",
			);
			// A launch-time re-registration stalls in its POST.
			void push.registerForPush(client);
			await flush();
			expect(posts).toBe(1);

			let signedOut = false;
			const signOut = push.unregisterPush(client).then(() => {
				signedOut = true;
			});
			await flush();
			expect(signedOut).toBe(false);
			jest.advanceTimersByTime(3_000);
			await signOut;
			// The DELETE never ran: the saved ID stays for a pending delete.
			expect(apiCalls(client).filter((c) => c[0] === "DELETE")).toHaveLength(0);
			expect(mockStore.get("coder.push.device.v1")).toBe("row-saved");
		} finally {
			jest.useRealTimers();
		}
	});

	it("sends a DELETE for its own registration without waiting for a stalled POST", async () => {
		const deletes: string[] = [];
		let stalled = 0;
		const client = fakeClient(
			(method, path) => {
				if (method === "POST") {
					stalled++;
					// The first POST registers generation 7; the next one stalls.
					return stalled === 1 ? Promise.resolve({ id: "row-g", generation: 7 }) : new Promise(() => undefined);
				}
				deletes.push(path);
				return Promise.resolve(undefined);
			},
			"https://gen.example.com",
		);
		expect((await push.registerForPush(client)).status).toBe("registered");
		void push.registerForPush(client);
		await new Promise((r) => setTimeout(r, 0));
		await push.unregisterPush(client);
		expect(deletes).toEqual(["/api/v2/users/me/push-devices/row-g/registrations/7"]);
		expect(mockStore.get("coder.push.device.v1")).toBeUndefined();
	});

	it("deletes a registration that finished during sign-out with its own generation", async () => {
		mockStore.set("coder.push.device.v1", "row-r");
		mockStore.set("coder.push.device-generation.v1", "7");
		let finishPost: (v: unknown) => void = () => undefined;
		const deletes: string[] = [];
		const client = fakeClient(
			(method, path) => {
				if (method === "POST") return new Promise((resolve) => (finishPost = resolve));
				deletes.push(path);
				return Promise.reject(new ApiError(404, "Resource not found"));
			},
			"https://late-gen.example.com",
		);
		// A launch-time refresh is in flight when the user signs out.
		void push.registerForPush(client);
		await new Promise((r) => setTimeout(r, 0));
		const cancel = push.cancelPushRegistration();
		finishPost({ id: "row-r", generation: 8 });
		await cancel;
		await push.unregisterPush(client);
		expect(deletes).toEqual(
			expect.arrayContaining([
				"/api/v2/users/me/push-devices/row-r/registrations/7",
				"/api/v2/users/me/push-devices/row-r/registrations/8",
			]),
		);
	});

	it("keeps a generation delete pending on a replica without the route", async () => {
		mockStore.set("coder.push.device.v1", "row-old");
		mockStore.set("coder.push.device-generation.v1", "3");
		const deletes: string[] = [];
		const client = fakeClient(
			(method, path) => {
				deletes.push(path);
				return Promise.reject(new ApiError(404, "Route not found."));
			},
			"https://old-replica.example.com",
		);
		await push.unregisterPush(client);
		// No unordered, unconditional DELETE: it could remove a newer
		// registration. The saved ID stays for a pending delete.
		expect(deletes).toEqual(["/api/v2/users/me/push-devices/row-old/registrations/3"]);
		expect(mockStore.get("coder.push.device.v1")).toBe("row-old");
	});

	it("deletes a registration that finishes while sign-out deletes the saved one", async () => {
		mockStore.set("coder.push.device.v1", "row-h");
		mockStore.set("coder.push.device-generation.v1", "4");
		let finishPost: (v: unknown) => void = () => undefined;
		let finishDelete: (v: unknown) => void = () => undefined;
		const deletes: string[] = [];
		const client = fakeClient(
			(method, path) => {
				if (method === "POST") return new Promise((resolve) => (finishPost = resolve));
				deletes.push(path);
				if (path.endsWith("/4")) return new Promise((resolve) => (finishDelete = resolve));
				return Promise.resolve(undefined);
			},
			"https://handoff.example.com",
		);
		void push.registerForPush(client);
		await new Promise((r) => setTimeout(r, 0));
		// The registration is cancelled; its POST is still running.
		void push.cancelPushRegistration();
		const signOut = push.unregisterPush(client);
		await new Promise((r) => setTimeout(r, 0));
		// The POST finishes during the cleanup, then the saved delete.
		finishPost({ id: "row-h", generation: 5 });
		await new Promise((r) => setTimeout(r, 10));
		finishDelete(undefined);
		await signOut;
		expect(deletes).toEqual(
			expect.arrayContaining([
				"/api/v2/users/me/push-devices/row-h/registrations/4",
				"/api/v2/users/me/push-devices/row-h/registrations/5",
			]),
		);
	});

	it("deletes a late registration whose queue write outlasts the rest of the cleanup", async () => {
		mockStore.set("coder.push.device.v1", "row-s");
		mockStore.set("coder.push.device-generation.v1", "1");
		const store = jest.requireMock<{ setItemAsync: jest.Mock }>("expo-secure-store");
		let finishWrite: () => void = () => undefined;
		const slowWrite = new Promise<void>((resolve) => (finishWrite = resolve));
		store.setItemAsync.mockImplementation(async (k: string, v: string) => {
			if (k === "coder.push.pending-deletes.v1") await slowWrite;
			mockStore.set(k, v);
		});
		let finishPost: (v: unknown) => void = () => undefined;
		let finishDelete: (v: unknown) => void = () => undefined;
		const deletes: string[] = [];
		const client = fakeClient(
			(method, path) => {
				if (method === "POST") return new Promise((resolve) => (finishPost = resolve));
				deletes.push(path);
				if (path.endsWith("/1")) return new Promise((resolve) => (finishDelete = resolve));
				return Promise.resolve(undefined);
			},
			"https://slow-queue.example.com",
		);
		try {
			void push.registerForPush(client);
			await new Promise((r) => setTimeout(r, 0));
			void push.cancelPushRegistration();
			const signOut = push.unregisterPush(client);
			await new Promise((r) => setTimeout(r, 0));
			// The POST finishes; its queue write stalls.
			finishPost({ id: "row-n", generation: 2 });
			await new Promise((r) => setTimeout(r, 10));
			// The rest of the cleanup ends during that write.
			finishDelete(undefined);
			await new Promise((r) => setTimeout(r, 10));
			finishWrite();
			await signOut;
			expect(deletes).toContain("/api/v2/users/me/push-devices/row-n/registrations/2");
		} finally {
			store.setItemAsync.mockImplementation(async (k: string, v: string) => {
				mockStore.set(k, v);
			});
		}
	});

	it("lets a registration go ahead of a stalled conditional retry", async () => {
		mockStore.set(
			"coder.push.pending-deletes.v1",
			JSON.stringify([{ baseURL: "https://retry.example.com", deviceId: "row-p", generation: 2 }]),
		);
		const client = fakeClient(
			(method) => (method === "DELETE" ? new Promise(() => undefined) : Promise.resolve({ id: "row-n", generation: 3 })),
			"https://retry.example.com",
		);
		await push.retryPendingDeletes(client, client.baseURL, { waitForConditional: false });
		expect((await push.registerForPush(client)).status).toBe("registered");
	});

	it("sends no DELETE when the deployment ID cannot be read", async () => {
		mockStore.set("coder.push.device.v1", "row-x");
		const client = fakeClient(async () => undefined, "https://noid.example.com", null);
		await push.unregisterPush(client);
		expect(apiCalls(client)).toHaveLength(0);
		expect(mockStore.get("coder.push.device.v1")).toBe("row-x");
	});

	it("does not make another deployment wait for a stalled POST", async () => {
		const stalled = fakeClient(() => new Promise(() => undefined));
		const other = fakeClient(async () => ({ id: "row-other" }), "https://other.example.com");

		void push.registerForPush(stalled);
		await new Promise((r) => setTimeout(r, 0));
		const cancel = push.cancelPushRegistration();
		await push.registerForPush(other, () => false, push.pushGeneration());
		expect(apiCalls(other)).toHaveLength(1);
		await cancel;
	}, 10_000);

	it("registers with a token that arrives late", async () => {
		const Notifications = jest.requireMock<typeof import("expo-notifications")>("expo-notifications");
		let deliver: (v: unknown) => void = () => undefined;
		(Notifications.getDevicePushTokenAsync as jest.Mock).mockImplementationOnce(
			() => new Promise((resolve) => (deliver = resolve)),
		);
		const client = fakeClient(async () => ({ id: "row-late" }), "https://late.example.com");
		const registration = push.registerForPush(client);
		await new Promise((r) => setTimeout(r, 50));
		deliver({ data: "cd".repeat(32) });
		expect((await registration).status).toBe("registered");
		expect(apiCalls(client)).toHaveLength(1);
	});

	it("waits instead of registering when the deployment ID cannot be read", async () => {
		const client = fakeClient(async () => ({ id: "row" }), "https://nobuildinfo.example.com", null);
		expect((await push.registerForPush(client)).status).toBe("unavailable");
		expect(apiCalls(client)).toHaveLength(0);
	});

	it("shares one sign-out wait between two cancel calls", async () => {
		const Notifications = jest.requireMock<typeof import("expo-notifications")>("expo-notifications");
		(Notifications.getDevicePushTokenAsync as jest.Mock).mockImplementationOnce(() => new Promise(() => undefined));
		// Fake timers decide the 3 s wait; promise callbacks still run.
		jest.useFakeTimers({ doNotFake: ["setImmediate", "nextTick", "queueMicrotask"] });
		const flush = () => new Promise<void>((resolve) => setImmediate(() => resolve()));
		try {
			void push.registerForPush(fakeClient(async () => ({ id: "never" }), "https://stuck.example.com"));
			await flush();

			// The sidebar awaits its cancel, then the session's sign-out
			// cancels again.
			let firstDone = false;
			const first = push.cancelPushRegistration().then(() => {
				firstDone = true;
			});
			await flush();
			expect(firstDone).toBe(false);
			jest.advanceTimersByTime(3_000);
			await first;

			// The second call reuses the wait, which is over: no new timer.
			let secondDone = false;
			const second = push.cancelPushRegistration().then(() => {
				secondDone = true;
			});
			await flush();
			expect(secondDone).toBe(true);
			await second;
		} finally {
			jest.useRealTimers();
		}
	});

	it("reads the deployment ID again for each session", async () => {
		const first = fakeClient(async () => ({ id: "row-1" }), "https://reused.example.com", "deployment-old");
		const second = fakeClient(async () => ({ id: "row-2" }), "https://reused.example.com", "deployment-new");
		await push.registerForPush(first);
		await push.registerForPush(second);
		const buildInfoCalls = (c: CoderClient) =>
			(c.request as jest.Mock).mock.calls.filter((call) => call[1] === "/api/v2/buildinfo");
		expect(buildInfoCalls(first)).toHaveLength(1);
		expect(buildInfoCalls(second)).toHaveLength(1);
	});

	it("does not touch the permission flow for an ended session", async () => {
		const Notifications = jest.requireMock<typeof import("expo-notifications")>("expo-notifications");
		const startGeneration = push.pushGeneration();
		await push.cancelPushRegistration();
		(Notifications.getPermissionsAsync as jest.Mock).mockClear();
		(Notifications.requestPermissionsAsync as jest.Mock).mockClear();
		const result = await push.registerForPush(fakeClient(async () => ({ id: "x" })), () => false, startGeneration);
		expect(result.status).toBe("unavailable");
		expect(Notifications.getPermissionsAsync).not.toHaveBeenCalled();
		expect(Notifications.requestPermissionsAsync).not.toHaveBeenCalled();
	});
});

