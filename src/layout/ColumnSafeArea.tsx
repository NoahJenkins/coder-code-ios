import type { ReactNode } from "react";
import { type StyleProp, StyleSheet, View, type ViewStyle } from "react-native";
import { SafeAreaView as WindowSafeAreaView } from "react-native-safe-area-context";
import { SafeAreaView as ColumnSafeAreaView } from "react-native-screens/experimental";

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
	const layout = useLayoutClass();
	if (layout === "compact") {
		return (
			<WindowSafeAreaView edges={edges} style={style}>
				{children}
			</WindowSafeAreaView>
		);
	}
	const record = Object.fromEntries(edges.map((e) => [e, true])) as Partial<Record<Edge, boolean>>;
	// The outer view paints the background under the insets too.
	return (
		<View style={style}>
			<ColumnSafeAreaView edges={record} style={styles.fill}>
				{children}
			</ColumnSafeAreaView>
		</View>
	);
}

const styles = StyleSheet.create({ fill: { flex: 1 } });
