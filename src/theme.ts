import { Color } from "expo-router";
import { DynamicColorIOS } from "react-native";

/** iOS semantic colors. They follow light and dark mode on their own. */
export const colors = {
	label: Color.ios.label,
	secondaryLabel: Color.ios.secondaryLabel,
	tertiaryLabel: Color.ios.tertiaryLabel,
	background: Color.ios.systemBackground,
	groupedBackground: Color.ios.systemGroupedBackground,
	secondaryBackground: Color.ios.secondarySystemBackground,
	/** A card or row on groupedBackground. It stays visible in dark mode. */
	card: Color.ios.secondarySystemGroupedBackground,
	/** The selected segment of a segmented control, as iOS draws it. */
	segmentSelected: DynamicColorIOS({ light: "#FFFFFF", dark: "#636366" }),
	fill: Color.ios.secondarySystemFill,
	tertiaryFill: Color.ios.tertiarySystemFill,
	separator: Color.ios.separator,
	tint: Color.ios.systemBlue,
	danger: Color.ios.systemRed,
	success: Color.ios.systemGreen,
	warning: Color.ios.systemOrange,
	accent: Color.ios.systemIndigo,
};

export const fonts = {
	mono: "ui-monospace",
};

export const space = { xs: 4, sm: 8, md: 12, lg: 16, xl: 24 } as const;
