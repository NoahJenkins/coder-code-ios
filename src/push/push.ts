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

const DEVICE_KEY = "coder.push.device.v1";

export interface PushDevice {
	id: string;
	platform: "ios";
	bundle_id: string;
	environment: "sandbox" | "production";
	created_at: string;
	updated_at: string;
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
export const registerForPush = async (client: CoderClient): Promise<PushRegistration> => {
	let permission = await Notifications.getPermissionsAsync();
	if (permission.status !== "granted" && permission.canAskAgain) {
		permission = await Notifications.requestPermissionsAsync({
			ios: { allowAlert: true, allowBadge: false, allowSound: true },
		});
	}
	if (permission.status !== "granted") return { status: "denied" };

	let token: string;
	try {
		token = (await Notifications.getDevicePushTokenAsync()).data as string;
	} catch {
		// The simulator without push support, or a build without the entitlement.
		return { status: "unavailable" };
	}

	try {
		const device = await client.request<PushDevice>("POST", "/api/v2/users/me/push-devices", {
			body: {
				platform: "ios",
				device_token: token,
				bundle_id: Application.applicationId ?? "",
				environment: await apnsEnvironment(),
			},
		});
		await SecureStore.setItemAsync(DEVICE_KEY, device.id);
		return { status: "registered", device };
	} catch (err) {
		if (err instanceof ApiError && err.status === 404) return { status: "unsupported" };
		throw err;
	}
};

/**
 * Removes this device's registration on the server, for sign-out. Errors are
 * ignored: `forgetPushOnDevice` (run by every sign-out) makes the APNs token
 * invalid anyway.
 */
export const unregisterPush = async (client: CoderClient): Promise<void> => {
	const id = await SecureStore.getItemAsync(DEVICE_KEY);
	if (!id) return;
	try {
		await client.request<void>("DELETE", `/api/v2/users/me/push-devices/${id}`);
	} catch {
		// Offline, or the device is already gone.
	}
};

/**
 * Unregisters the app from APNs on this phone and forgets the device row ID.
 * The old APNs token stops working, so the server's next push for it fails
 * with 410 and the server removes the row. This covers a sign-out that could
 * not reach the server (offline, or after an authentication failure). The next
 * sign-in registers a new token.
 */
export const forgetPushOnDevice = async (): Promise<void> => {
	try {
		await Notifications.unregisterForNotificationsAsync();
	} catch {
		// Push was never set up (for example in the simulator).
	}
	await SecureStore.deleteItemAsync(DEVICE_KEY).catch(() => undefined);
};

/** Reads the chat ID from a notification sent by coderd/apnspush. */
export const chatIdFromNotification = (notification: Notifications.Notification): string | null => {
	const data = notification.request.content.data as Record<string, unknown> | undefined;
	const trigger = notification.request.trigger as { payload?: Record<string, unknown> } | null;
	const id = data?.chat_id ?? trigger?.payload?.chat_id;
	return typeof id === "string" && id ? id : null;
};
