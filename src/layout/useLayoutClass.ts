import { useWindowDimensions } from "react-native";

/**
 * The one place that decides between the two layouts. React Native does not
 * expose size classes, so this uses the window width. Do not use orientation:
 * the iPhone Duo inner display does not follow supported orientations.
 *
 * - compact: the outer display, Split View windows, and standard iPhones.
 * - regular: the inner display and iPad-size windows.
 */
export const REGULAR_MIN_WIDTH = 600;

export type LayoutClass = "compact" | "regular";

export const layoutClassForWidth = (width: number): LayoutClass =>
	width >= REGULAR_MIN_WIDTH ? "regular" : "compact";

export const useLayoutClass = (): LayoutClass => layoutClassForWidth(useWindowDimensions().width);
