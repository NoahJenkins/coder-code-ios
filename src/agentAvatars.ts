import * as SecureStore from "expo-secure-store";
import { useCallback, useEffect, useSyncExternalStore } from "react";

/**
 * Agent avatars, as the coder-code web UI draws them
 * (site/src/pages/AgentsPage/components/ChatsSidebar/tree/AgentAvatar.tsx).
 * Suit colors are illustration colors (Tailwind 300 shades), the same in
 * light and dark mode.
 */
export const SUIT_COLORS = [
	"#e7e5e4", // stone-200
	"#ffb86a", // orange-300
	"#5ee9b5", // emerald-300
	"#8ec5ff", // blue-300
	"#f4a8ff", // fuchsia-300
	"#ffa2a2", // red-300
	"#bbf451", // lime-300
	"#cad5e2", // slate-300
] as const;

export const ACCESSORIES = ["none", "stripe", "patch", "longAntenna", "backpack"] as const;
export type Accessory = (typeof ACCESSORIES)[number];

/**
 * A stable suit and accessory from the chat ID (32-bit FNV-1a, as the web
 * UI), so a chat has the same avatar on every device.
 */
export const avatarAppearance = (chatId: string): { suit: string; accessory: Accessory } => {
	let hash = 2166136261;
	for (const char of chatId) {
		hash ^= char.charCodeAt(0);
		hash = Math.imul(hash, 16777619);
	}
	hash >>>= 0;
	return { suit: SUIT_COLORS[hash % SUIT_COLORS.length], accessory: ACCESSORIES[(hash >>> 8) % ACCESSORIES.length] };
};

// The setting: off by default, per user on this device (as the web UI keeps
// it per user in the browser). One store, so every row updates together.
const keyFor = (userId: string) => `coder.agent-avatars.${userId}.v1`;
const values = new Map<string, boolean>();
const listeners = new Set<() => void>();
const loading = new Set<string>();
/** The newest write per user: only its failure may undo the choice. */
const writes = new Map<string, number>();

const subscribe = (listener: () => void) => {
	listeners.add(listener);
	return () => listeners.delete(listener);
};
const emit = () => {
	for (const l of listeners) l();
};

const load = (userId: string) => {
	if (values.has(userId) || loading.has(userId)) return;
	loading.add(userId);
	void SecureStore.getItemAsync(keyFor(userId))
		.then((v) => {
			// A choice made while this read ran wins.
			if (!values.has(userId)) values.set(userId, v === "true");
		})
		.catch(() => undefined)
		.finally(() => {
			loading.delete(userId);
			emit();
		});
};

/** Whether agent avatars are on for this user, and a way to change it. */
export const useAgentAvatars = (userId: string | undefined) => {
	useEffect(() => {
		if (userId) load(userId);
	}, [userId]);
	const on = useSyncExternalStore(subscribe, () => (userId ? (values.get(userId) ?? false) : false));
	const setOn = useCallback(
		(next: boolean) => {
			if (!userId) return;
			values.set(userId, next);
			emit();
			const write = (writes.get(userId) ?? 0) + 1;
			writes.set(userId, write);
			void SecureStore.setItemAsync(keyFor(userId), next ? "true" : "false").catch(() => {
				// Not saved: go back to the saved value, unless a newer choice
				// came meanwhile (its own write decides), so the screen does not
				// show a choice that a relaunch would lose.
				if (writes.get(userId) === write) {
					values.set(userId, !next);
					emit();
				}
			});
		},
		[userId],
	);
	return { on, setOn };
};
