import { StyleSheet, Text, View } from "react-native";

import { colors, space } from "@/theme";

/** The main column before a chat is selected (inner display only). */
export default function NoChatSelected() {
	return (
		<View style={styles.root}>
			<Text style={styles.title}>No chat selected</Text>
			<Text style={styles.body}>Choose a chat from the list.</Text>
		</View>
	);
}

const styles = StyleSheet.create({
	root: { flex: 1, alignItems: "center", justifyContent: "center", gap: space.sm, backgroundColor: colors.background },
	title: { fontSize: 22, fontWeight: "700", color: colors.label },
	body: { fontSize: 17, color: colors.secondaryLabel },
});
