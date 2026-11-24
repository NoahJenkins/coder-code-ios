import { useSyncExternalStore } from "react";
import { AccessibilityInfo } from "react-native";

// One app-wide value that follows the iOS setting while the app runs (also
// when the user changes it in Settings and comes back).
let reduceMotion = false;
const listeners = new Set<() => void>();
let started = false;

const start = () => {
	if (started) return;
	started = true;
	const set = (on: boolean) => {
		if (on === reduceMotion) return;
		reduceMotion = on;
		for (const l of listeners) l();
	};
	void AccessibilityInfo.isReduceMotionEnabled().then(set, () => undefined);
	AccessibilityInfo.addEventListener("reduceMotionChanged", set);
};

const subscribe = (listener: () => void) => {
	start();
	listeners.add(listener);
	return () => listeners.delete(listener);
};

/** True while iOS Reduce Motion is on. */
export const useReduceMotion = (): boolean => useSyncExternalStore(subscribe, () => reduceMotion);
