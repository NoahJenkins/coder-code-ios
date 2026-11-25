import { router } from "expo-router";
import { SymbolView } from "expo-symbols";
import { Pressable, StyleSheet } from "react-native";

import { IN_EXPO_GO } from "@/expoGo";
import { useSplit } from "@/layout/split";
import { colors } from "@/theme";

/**
 * A back button for a screen header, only in Expo Go. The app's own build
 * uses the system split view, which shows its own back button when it has
 * one column.
 */
export function BackButton() {
	const { showList } = useSplit();
	if (!IN_EXPO_GO) return null;
	return (
		<Pressable
			onPress={() => (router.canGoBack() ? router.back() : showList())}
			style={({ pressed }) => [styles.button, pressed && styles.pressed]}
			accessibilityRole="button"
			accessibilityLabel="Back"
			hitSlop={8}
		>
			<SymbolView name="chevron.left" size={22} weight="semibold" tintColor={colors.tint} />
		</Pressable>
	);
}

const styles = StyleSheet.create({
	button: { minWidth: 44, minHeight: 44, justifyContent: "center", alignItems: "flex-start" },
	pressed: { opacity: 0.6 },
});
