import * as Notifications from "expo-notifications";
import { useGlobalSearchParams } from "expo-router";
import { useEffect, useRef } from "react";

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
		void (async () => {
			await retryPendingDeletes(client, client.baseURL).catch(() => undefined);
			if (!cancelled) await registerForPush(client, () => cancelled, startGeneration);
		})().catch(() => {
			// Push is optional. The app works without it.
		});
		return () => {
			cancelled = true;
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
