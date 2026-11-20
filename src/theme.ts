import { Color } from "expo-router";

/** iOS semantic colors. They follow light and dark mode on their own. */
export const colors = {
	label: Color.ios.label,
	secondaryLabel: Color.ios.secondaryLabel,
	tertiaryLabel: Color.ios.tertiaryLabel,
	background: Color.ios.systemBackground,
	groupedBackground: Color.ios.systemGroupedBackground,
	secondaryBackground: Color.ios.secondarySystemBackground,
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
