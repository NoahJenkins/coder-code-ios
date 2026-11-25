import { router } from "expo-router";
import { SymbolView } from "expo-symbols";
import { Fragment } from "react";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";

import { useSession } from "@/auth/session";
import { BackButton } from "@/components/BackButton";
import { ColumnSafeArea } from "@/layout/ColumnSafeArea";
import { useLayoutClass } from "@/layout/useLayoutClass";
import { SETTINGS_GROUPS, SETTINGS_PAGES } from "@/settings/pages";
import { colors, space } from "@/theme";

/** True for users who can manage the deployment, as the web UI decides for admin pages. */
export const useIsAdmin = (): boolean => {
	const { state } = useSession();
	const user = state.status === "signedIn" ? state.user : null;
	return !!user?.roles?.some((r) => r.name === "owner");
};

/** The settings list: the web's Agents → Settings pages and its user settings. */
export function SettingsScreen() {
	const layout = useLayoutClass();
	const admin = useIsAdmin();
	return (
		<ColumnSafeArea edges={["top", "left", "right", "bottom"]} style={styles.root}>
			<View style={[styles.header, layout === "regular" && styles.headerRegular]}>
				<BackButton />
				<Text style={styles.title} accessibilityRole="header">
					Settings
				</Text>
			</View>
			<ScrollView contentContainerStyle={[styles.content, layout === "regular" && styles.contentRegular]}>
				{SETTINGS_GROUPS.map((group) => {
					const pages = SETTINGS_PAGES.filter((p) => p.group === group.key && (!p.adminOnly || admin));
					return (
						<View key={group.key} style={styles.groupWrap}>
							<Text style={styles.groupTitle} accessibilityRole="header">
								{group.title}
							</Text>
							<View style={styles.group}>
								{pages.map((page, i) => (
									<Fragment key={page.key}>
										<Pressable
											onPress={() => router.push({ pathname: "/settings/[page]", params: { page: page.key } })}
											style={({ pressed }) => [styles.row, pressed && styles.pressed]}
											accessibilityRole="button"
										>
											<SymbolView name={page.icon as never} size={20} tintColor={colors.tint} style={styles.icon} />
											<Text style={styles.rowLabel}>{page.title}</Text>
											<SymbolView name="chevron.right" size={14} tintColor={colors.tertiaryLabel} />
										</Pressable>
										{i < pages.length - 1 ? <View style={styles.separator} /> : null}
									</Fragment>
								))}
							</View>
						</View>
					);
				})}
			</ScrollView>
		</ColumnSafeArea>
	);
}

const styles = StyleSheet.create({
	root: { flex: 1, backgroundColor: colors.groupedBackground },
	header: {
		flexDirection: "row",
		alignItems: "center",
		gap: space.sm,
		minHeight: 52,
		paddingHorizontal: space.lg,
		paddingVertical: space.sm,
		borderBottomWidth: StyleSheet.hairlineWidth,
		borderBottomColor: colors.separator,
		backgroundColor: colors.background,
	},
	headerRegular: { paddingHorizontal: space.xl },
	title: { fontSize: 20, fontWeight: "700", color: colors.label },
	content: { padding: space.lg, gap: space.lg },
	contentRegular: { width: "100%", maxWidth: 760, alignSelf: "center" },
	groupWrap: { gap: space.xs },
	groupTitle: {
		fontSize: 13,
		fontWeight: "600",
		color: colors.secondaryLabel,
		textTransform: "uppercase",
		paddingHorizontal: space.md,
	},
	group: { borderRadius: 12, backgroundColor: colors.card, overflow: "hidden" },
	row: { flexDirection: "row", alignItems: "center", gap: space.md, minHeight: 48, paddingHorizontal: space.md },
	icon: { width: 24, height: 24 },
	rowLabel: { flex: 1, fontSize: 16, color: colors.label },
	separator: { height: StyleSheet.hairlineWidth, backgroundColor: colors.separator, marginLeft: space.md + 24 + space.md },
	pressed: { opacity: 0.6 },
});
