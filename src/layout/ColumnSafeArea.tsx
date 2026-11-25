import type { ReactNode } from "react";
import { type StyleProp, StyleSheet, View, type ViewStyle } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { SafeAreaView as ColumnSafeAreaView } from "react-native-screens/experimental";

import { IN_EXPO_GO } from "@/expoGo";

import { useLayoutClass } from "./useLayoutClass";

type Edge = "top" | "right" | "bottom" | "left";

/**
 * A safe area for content inside a split view column. Use it in every column.
 *
 * - Split layout (inner display): it uses the column's own UIKit safe area.
 *   On iOS 26 and later the sidebar floats over the main column, and only
 *   the column's safe area includes the sidebar width. The window insets do
 *   not, so content would start under the sidebar.
 * - One-column layout (outer display): the column fills the window, but a
 *   pushed column reports no inset for the camera strip. The window insets
 *   are correct there.
 *
 * - Expo Go: it has no column safe area view (and no split view), so the
 *   window insets are used, as in the one-column layout.
 *
 * The component tree is the same in both layouts; only props change. A fold
 * therefore does not remount the column, so its state (a half-filled form, a
 * scroll position) survives.
 */
export function ColumnSafeArea({
	edges,
	style,
	children,
}: {
	edges: readonly Edge[];
	style?: StyleProp<ViewStyle>;
	children: ReactNode;
}) {
	const compact = useLayoutClass() === "compact" || IN_EXPO_GO;
	const insets = useSafeAreaInsets();
	const columnEdges = compact
		? {}
		: (Object.fromEntries(edges.map((e) => [e, true])) as Partial<Record<Edge, boolean>>);
	const windowPadding: ViewStyle | null = compact
		? {
				paddingTop: edges.includes("top") ? insets.top : 0,
				paddingRight: edges.includes("right") ? insets.right : 0,
				paddingBottom: edges.includes("bottom") ? insets.bottom : 0,
				paddingLeft: edges.includes("left") ? insets.left : 0,
			}
		: null;
	// The outer view sizes the column and paints the background under the
	// insets. The inner view gets the caller's layout (alignment, gap,
	// padding), inside the insets.
	const { backgroundColor, flex, ...layout } = StyleSheet.flatten(style) ?? {};
	return (
		<View style={{ flex: flex ?? 1, backgroundColor }}>
			{IN_EXPO_GO ? (
				<View style={[styles.fill, layout, windowPadding]}>{children}</View>
			) : (
				<ColumnSafeAreaView edges={columnEdges} style={styles.fill}>
					<View style={[styles.fill, layout, windowPadding]}>{children}</View>
				</ColumnSafeAreaView>
			)}
		</View>
	);
}

const styles = StyleSheet.create({ fill: { flex: 1 } });
