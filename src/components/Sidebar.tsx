import { SymbolView } from "expo-symbols";
import { useState } from "react";
import { Pressable, StyleSheet, Text, TextInput, View } from "react-native";

import { useClient, useSession } from "@/auth/session";
import { activeFilterCount, type ChatFilters, DEFAULT_FILTERS } from "@/chat/chatList";
import { ColumnSafeArea } from "@/layout/ColumnSafeArea";
import { type Section, useSplit } from "@/layout/split";
import { cancelPushRegistration, unregisterPush } from "@/push/push";
import { badgeText } from "@/notifications/inboxLogic";
import { useInbox } from "@/notifications/useInbox";
import { colors, space } from "@/theme";

import { ChatFilterSheet } from "./ChatFilterSheet";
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
	const { section, setSection, openUsage, openSettings, openInbox } = useSplit();
	const unread = useInbox().query.data?.unread ?? 0;
	const { state, signOut } = useSession();
	const client = useClient();
	// One search text per section, so switching does not lose it.
	const [search, setSearch] = useState<Record<Section, string>>({ chats: "", workspaces: "" });
	const [composing, setComposing] = useState<Section | null>(null);
	const [filters, setFilters] = useState<ChatFilters>(DEFAULT_FILTERS);
	const [filtering, setFiltering] = useState(false);
	const filterCount = activeFilterCount(filters);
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
				<View style={styles.searchRow}>
				<TextInput
					style={[styles.search, styles.searchField]}
					value={search[section]}
					onChangeText={(text) => setSearch((prev) => ({ ...prev, [section]: text }))}
					placeholder="Search"
					placeholderTextColor={colors.tertiaryLabel}
					clearButtonMode="while-editing"
					autoCorrect={false}
					autoCapitalize="none"
					accessibilityLabel={`Search ${title.toLowerCase()}`}
				/>
				{section === "chats" ? (
					<Pressable
						onPress={() => setFiltering(true)}
						style={({ pressed }) => [styles.filterButton, pressed && styles.pressed]}
						accessibilityRole="button"
						accessibilityLabel={filterCount > 0 ? `Filters, ${filterCount} on` : "Filters"}
						hitSlop={6}
					>
						<SymbolView
							name={filterCount > 0 ? "line.3.horizontal.decrease.circle.fill" : "line.3.horizontal.decrease.circle"}
							size={24}
							tintColor={colors.tint}
						/>
					</Pressable>
				) : null}
				</View>
				{section === "chats" && filters.archived ? <Text style={styles.filterNote}>Archived chats</Text> : null}
			</View>
			{section === "chats" ? (
				<ChatListBody search={search.chats} filters={filters} />
			) : (
				<WorkspaceListBody search={search.workspaces} />
			)}
			<NewChatSheet visible={composing === "chats"} onClose={() => setComposing(null)} />
			<ChatFilterSheet
				visible={filtering}
				filters={filters}
				onChange={setFilters}
				onClose={() => setFiltering(false)}
			/>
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
					onPress={openInbox}
					accessibilityRole="button"
					accessibilityLabel={unread > 0 ? `Inbox, ${unread} unread` : "Inbox"}
					hitSlop={10}
				>
					<View>
						<SymbolView name="bell" size={20} tintColor={colors.tint} />
						{unread > 0 ? (
							<View style={styles.badge}>
								<Text style={styles.badgeText}>{badgeText(unread)}</Text>
							</View>
						) : null}
					</View>
				</Pressable>
				<Pressable
					onPress={openSettings}
					accessibilityRole="button"
					accessibilityLabel="Settings"
					hitSlop={10}
				>
					<SymbolView name="gearshape" size={20} tintColor={colors.tint} />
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
	searchRow: { flexDirection: "row", alignItems: "center", gap: space.sm },
	searchField: { flex: 1 },
	filterButton: { minWidth: 36, minHeight: 36, alignItems: "center", justifyContent: "center" },
	filterNote: { fontSize: 13, fontWeight: "600", color: colors.secondaryLabel },

	badge: {
		position: "absolute",
		top: -6,
		right: -10,
		minWidth: 18,
		height: 18,
		paddingHorizontal: 4,
		borderRadius: 9,
		alignItems: "center",
		justifyContent: "center",
		backgroundColor: colors.danger,
	},
	badgeText: { color: "white", fontSize: 11, fontWeight: "700" },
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
