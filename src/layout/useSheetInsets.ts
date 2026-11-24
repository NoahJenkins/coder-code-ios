import type { ViewStyle } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { useLayoutClass } from "./useLayoutClass";

/**
 * Side padding for a page sheet. On the outer display a sheet fills the
 * window, and the camera strip covers its edge (for example the Start
 * button), so it keeps the window's side insets. On the inner display the
 * sheet is a centered card and needs none.
 */
export const useSheetInsets = (): ViewStyle => {
	const compact = useLayoutClass() === "compact";
	const insets = useSafeAreaInsets();
	return compact ? { paddingLeft: insets.left, paddingRight: insets.right } : {};
};
