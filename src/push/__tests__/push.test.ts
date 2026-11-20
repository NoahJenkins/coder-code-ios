/// <reference types="jest" />
import type * as Notifications from "expo-notifications";

import { chatIdFromNotification } from "../push";

const notification = (data: unknown, payload?: unknown) =>
	({ request: { content: { data }, trigger: payload ? { type: "push", payload } : null } }) as unknown as Notifications.Notification;

describe("chatIdFromNotification", () => {
	it("reads chat_id from the content data", () => {
		expect(chatIdFromNotification(notification({ chat_id: "c1", url: "/chats/c1" }))).toBe("c1");
	});
	it("falls back to the raw APNs payload", () => {
		expect(chatIdFromNotification(notification({}, { aps: {}, chat_id: "c2" }))).toBe("c2");
	});
	it("returns null for other notifications", () => {
		expect(chatIdFromNotification(notification({ other: 1 }))).toBeNull();
	});
});
