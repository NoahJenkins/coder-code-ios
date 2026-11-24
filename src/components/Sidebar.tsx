import { SymbolView } from "expo-symbols";
import { useState } from "react";
import { ActionSheetIOS, Pressable, StyleSheet, Text, TextInput, View } from "react-native";

import { useAgentAvatars } from "@/agentAvatars";
import { APPEARANCE_LABELS, type AppearancePreference, useAppearancePreference } from "@/appearance";
import { useClient, useSession } from "@/auth/session";
import { ColumnSafeArea } from "@/layout/ColumnSafeArea";
import { type Section, useSplit } from "@/layout/split";
import { cancelPushRegistration, unregisterPush } from "@/push/push";
import { colors, space } from "@/theme";

import { ChatListBody } from "./ChatList";
import { CreateWorkspaceSheet } from "./CreateWorkspaceSheet";
import { NewChatSheet } from "./NewChatSheet";
import { WorkspaceListBody } from "./WorkspaceList";

const SECTIONS: { key: Section; label: string }[] = [
	{ key: "chats", label: "Chats" },
	{ key: "workspaces", label: "Workspaces" },
];

function SegmentedControl({ value, onChange }: { value: Section; onChange: (s: Section) => void }) {
	return (
		<View style={styles.segments} accessibilityRole="tablist">
			{SECTIONS.map((s) => {
				const selected = s.key === value;
				return (
					<Pressable
						key={s.key}
						onPress={() => onChange(s.key)}
						style={[styles.segment, selected && styles.segmentSelected]}
						accessibilityRole="tab"
						accessibilityState={{ selected }}
					>
						<Text style={[styles.segmentText, selected && styles.segmentTextSelected]}>{s.label}</Text>
					</Pressable>
				);
			})}
		</View>
	);
}

/** The first column: chats or workspaces, with search and a New button. */
export function Sidebar() {
	const { section, setSection, openUsage } = useSplit();
	const { state, signOut } = useSession();
	const client = useClient();
	// One search text per section, so switching does not lose it.
	const [search, setSearch] = useState<Record<Section, string>>({ chats: "", workspaces: "" });
	const [composing, setComposing] = useState<Section | null>(null);
	const appearance = useAppearancePreference();
	const avatars = useAgentAvatars(state.status === "signedIn" ? state.user?.id : undefined);

	const chooseAppearance = () => {
		const options: AppearancePreference[] = ["system", "light", "dark"];
		ActionSheetIOS.showActionSheetWithOptions(
			{
				title: "Appearance",
				options: [...options.map((o) => (o === appearance.pref ? `${APPEARANCE_LABELS[o]} ✓` : APPEARANCE_LABELS[o])), "Cancel"],
				cancelButtonIndex: options.length,
			},
			(index) => {
				if (index < options.length) appearance.choose(options[index]);
			},
		);
	};

	// Display settings: appearance and agent avatars.
	const chooseDisplay = () => {
		ActionSheetIOS.showActionSheetWithOptions(
			{
				title: "Display",
				options: [
					`Appearance: ${APPEARANCE_LABELS[appearance.pref]}`,
					avatars.on ? "Turn off agent avatars" : "Turn on agent avatars",
					"Cancel",
				],
				cancelButtonIndex: 2,
			},
			(index) => {
				if (index === 0) chooseAppearance();
				else if (index === 1) avatars.setOn(!avatars.on);
			},
		);
	};

	const user = state.status === "signedIn" ? state.user : null;
	const title = section === "chats" ? "Chats" : "Workspaces";

	return (
		<ColumnSafeArea edges={["top", "left", "right"]} style={styles.root}>
			<View style={styles.header}>
				<View style={styles.titleRow}>
					<Text style={styles.title} accessibilityRole="header">
						{title}
					</Text>
					<Pressable
						onPress={() => setComposing(section)}
						style={({ pressed }) => [styles.newButton, pressed && styles.pressed]}
						accessibilityRole="button"
						accessibilityLabel={section === "chats" ? "New chat" : "New workspace"}
						hitSlop={8}
					>
						<Text style={styles.newButtonText}>New</Text>
					</Pressable>
				</View>
				<SegmentedControl value={section} onChange={setSection} />
				<TextInput
					style={styles.search}
					value={search[section]}
					onChangeText={(text) => setSearch((prev) => ({ ...prev, [section]: text }))}
					placeholder="Search"
					placeholderTextColor={colors.tertiaryLabel}
					clearButtonMode="while-editing"
					autoCorrect={false}
					autoCapitalize="none"
					accessibilityLabel={`Search ${title.toLowerCase()}`}
				/>
			</View>
			{section === "chats" ? (
				<ChatListBody search={search.chats} />
			) : (
				<WorkspaceListBody search={search.workspaces} />
			)}
			<NewChatSheet visible={composing === "chats"} onClose={() => setComposing(null)} />
			<CreateWorkspaceSheet visible={composing === "workspaces"} onClose={() => setComposing(null)} />
			<View style={styles.footer}>
				<Text style={styles.footerText} numberOfLines={1}>
					{user ? `${user.username} · ` : ""}
					{state.status === "signedIn" ? new URL(state.baseURL).host : ""}
				</Text>
				<Pressable
					onPress={openUsage}
					accessibilityRole="button"
					accessibilityLabel="Usage"
					accessibilityHint="Shows the subscription limits of your coding agents"
					hitSlop={10}
				>
					<SymbolView name="gauge.with.dots.needle.33percent" size={20} tintColor={colors.tint} />
				</Pressable>
				<Pressable
					onPress={chooseDisplay}
					accessibilityRole="button"
					accessibilityLabel="Display settings"
					accessibilityHint={`Appearance: ${APPEARANCE_LABELS[appearance.pref]}. Agent avatars: ${avatars.on ? "on" : "off"}.`}
					hitSlop={10}
				>
					<SymbolView name="circle.lefthalf.filled" size={20} tintColor={colors.tint} />
				</Pressable>
				<Pressable
					onPress={() =>
						void (async () => {
							// Settle a running registration first, so its row is
							// the one deleted.
							await cancelPushRegistration();
							await unregisterPush(client);
						})().finally(() => void signOut())
					}
					accessibilityRole="button"
					hitSlop={8}
				>
					<Text style={styles.link}>Sign out</Text>
				</Pressable>
			</View>
		</ColumnSafeArea>
	);
}

const styles = StyleSheet.create({
	root: { flex: 1, backgroundColor: colors.background },
	header: { paddingHorizontal: space.lg, paddingTop: space.sm, paddingBottom: space.sm, gap: space.sm },
	titleRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
	title: { fontSize: 28, fontWeight: "700", color: colors.label },
	newButton: {
		paddingHorizontal: space.md,
		minHeight: 36,
		borderRadius: 18,
		justifyContent: "center",
		backgroundColor: colors.tertiaryFill,
	},
	newButtonText: { fontSize: 15, fontWeight: "600", color: colors.tint },
	pressed: { opacity: 0.7 },
	segments: { flexDirection: "row", padding: 2, borderRadius: 9, backgroundColor: colors.tertiaryFill },
	segment: { flex: 1, minHeight: 32, alignItems: "center", justifyContent: "center", borderRadius: 7 },
	segmentSelected: {
		backgroundColor: colors.segmentSelected,
		shadowColor: "#000",
		shadowOpacity: 0.12,
		shadowRadius: 3,
		shadowOffset: { width: 0, height: 1 },
	},
	segmentText: { fontSize: 14, fontWeight: "500", color: colors.label },
	segmentTextSelected: { fontWeight: "600" },
	search: {
		fontSize: 17,
		paddingHorizontal: space.md,
		paddingVertical: space.sm,
		borderRadius: 10,
		backgroundColor: colors.tertiaryFill,
		color: colors.label,
	},
	link: { color: colors.tint, fontSize: 15 },
	footer: {
		flexDirection: "row",
		alignItems: "center",
		gap: space.sm,
		paddingHorizontal: space.lg,
		paddingVertical: space.md,
		borderTopWidth: StyleSheet.hairlineWidth,
		borderTopColor: colors.separator,
	},
	footerText: { flex: 1, fontSize: 13, color: colors.secondaryLabel },
});
