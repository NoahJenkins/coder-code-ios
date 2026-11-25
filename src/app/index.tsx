import { StyleSheet, Text } from "react-native";

import { Sidebar } from "@/components/Sidebar";
import { IN_EXPO_GO } from "@/expoGo";
import { ColumnSafeArea } from "@/layout/ColumnSafeArea";
import { useSplit } from "@/layout/split";
import { colors, space } from "@/theme";

/** The main column before anything is selected (inner display only). */
function NothingSelected() {
	const { section } = useSplit();
	const noun = section === "chats" ? "chat" : "workspace";
	return (
		<ColumnSafeArea edges={["left", "right"]} style={styles.root}>
			<Text style={styles.title}>No {noun} selected</Text>
			<Text style={styles.body}>Choose a {noun} from the list.</Text>
		</ColumnSafeArea>
	);
}

/** In Expo Go (no split view) the list is the first screen. */
export default function Index() {
	return IN_EXPO_GO ? <Sidebar /> : <NothingSelected />;
}

const styles = StyleSheet.create({
	root: { flex: 1, alignItems: "center", justifyContent: "center", gap: space.sm, backgroundColor: colors.background },
	title: { fontSize: 22, fontWeight: "700", color: colors.label },
	body: { fontSize: 17, color: colors.secondaryLabel },
});
