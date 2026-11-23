import * as Notifications from "expo-notifications";
import { useGlobalSearchParams } from "expo-router";
import { useEffect, useRef } from "react";
import { AppState } from "react-native";

import { useClient } from "@/auth/session";
import { useSplit } from "@/layout/split";

import { chatIdFromNotification, pushGeneration, registerForPush, retryPendingDeletes } from "./push";

/**
 * Registers for push after sign-in, opens the chat when the user taps a
 * notification, and hides the banner for the chat that is already open.
 */
export const usePushNotifications = () => {
	const client = useClient();
	const { openChat } = useSplit();
	const { id: openChatId } = useGlobalSearchParams<{ id?: string }>();
	const openChatRef = useRef(openChatId);
	useEffect(() => {
		openChatRef.current = openChatId;
	}, [openChatId]);

	useEffect(() => {
		Notifications.setNotificationHandler({
			handleNotification: async (notification) => {
				const visible = chatIdFromNotification(notification) !== openChatRef.current;
				return {
					shouldShowBanner: visible,
					shouldShowList: true,
					shouldPlaySound: visible,
					shouldSetBadge: false,
				};
			},
		});
		return () => Notifications.setNotificationHandler(null);
	}, []);

	useEffect(() => {
		let cancelled = false;
		// Read now: a sign-out during the retry below changes the generation,
		// and the registration then stops.
		const startGeneration = pushGeneration();
		let registered = false;
		// One attempt at a time for this session, from the pending deletes
		// through the registration. Another session (for example on another
		// deployment) has its own guard and never waits on this one.
		let running: Promise<void> | null = null;
		const attempt = () => {
			if (cancelled || registered || running) return running ?? Promise.resolve();
			running = (async () => {
				await retryPendingDeletes(client, client.baseURL, { waitForConditional: false }).catch(() => undefined);
				if (cancelled) return;
				const result = await registerForPush(client, () => cancelled, startGeneration);
				registered = result.status === "registered" || result.status === "denied" || result.status === "unsupported";
			})().finally(() => {
				running = null;
			});
			return running;
		};
		void attempt().catch(() => {
			// Push is optional. The app works without it.
		});
		// A registration that could not finish (offline, no deployment ID yet)
		// tries again when the app comes back to the foreground.
		const sub = AppState.addEventListener("change", (next) => {
			if (next === "active") void attempt().catch(() => undefined);
		});
		return () => {
			cancelled = true;
			sub.remove();
		};
	}, [client]);

	useEffect(() => {
		const open = (notification: Notifications.Notification) => {
			const chatId = chatIdFromNotification(notification);
			if (chatId) openChat(chatId);
		};
		// A tap that launched the app.
		const last = Notifications.getLastNotificationResponse();
		if (last) {
			open(last.notification);
			Notifications.clearLastNotificationResponse();
		}
		const sub = Notifications.addNotificationResponseReceivedListener((response) => {
			open(response.notification);
		});
		return () => sub.remove();
	}, [openChat]);
};
