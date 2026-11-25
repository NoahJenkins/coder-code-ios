import { useState } from "react";
import {
	ActivityIndicator,
	KeyboardAvoidingView,
	Pressable,
	ScrollView,
	StyleSheet,
	Text,
	TextInput,
	View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { ApiError } from "@/api/client";
import { useSession } from "@/auth/session";
import { IN_EXPO_GO } from "@/expoGo";
import { colors, space } from "@/theme";

/** Shown instead of the app while signed out. */
export function SignInScreen() {
	const { signInWithOAuth, signInWithToken } = useSession();
	const [url, setURL] = useState("");
	const [token, setToken] = useState("");
	// Expo Go cannot get the codercode:// sign-in redirect: token only.
	const [useToken, setUseToken] = useState(IN_EXPO_GO);
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<{ message: string; detail?: string } | null>(null);

	const submit = async () => {
		if (!url.trim() || busy) return;
		setBusy(true);
		setError(null);
		try {
			if (useToken) {
				await signInWithToken(url, token);
			} else {
				await signInWithOAuth(url);
			}
		} catch (err) {
			setError(
				err instanceof ApiError
					? { message: err.message, detail: err.detail }
					: { message: err instanceof Error ? err.message : "Sign-in failed." },
			);
		} finally {
			setBusy(false);
		}
	};

	return (
		<SafeAreaView style={styles.root}>
			<KeyboardAvoidingView behavior="padding" style={styles.flex}>
				<ScrollView
					contentContainerStyle={styles.content}
					keyboardShouldPersistTaps="handled"
					keyboardDismissMode="interactive"
				>
					<View style={styles.card}>
						<Text style={styles.title}>Coder Code</Text>
						<Text style={styles.subtitle}>
							Sign in to your coder-code deployment to see and run your agent
							chats.
						</Text>

						<Text style={styles.label}>Deployment URL</Text>
						<TextInput
							style={styles.input}
							value={url}
							onChangeText={setURL}
							placeholder="https://coder.example.com"
							placeholderTextColor={colors.tertiaryLabel}
							autoCapitalize="none"
							autoCorrect={false}
							keyboardType="url"
							textContentType="URL"
							returnKeyType="go"
							onSubmitEditing={submit}
							accessibilityLabel="Deployment URL"
						/>

						{useToken ? (
							<>
								<Text style={styles.label}>Session token</Text>
								<TextInput
									style={styles.input}
									value={token}
									onChangeText={setToken}
									placeholder="Paste a token from coder tokens create"
									placeholderTextColor={colors.tertiaryLabel}
									autoCapitalize="none"
									autoCorrect={false}
									secureTextEntry
									// A token is not a password. Keep iOS from offering to save it.
									textContentType="oneTimeCode"
									autoComplete="off"
									accessibilityLabel="Session token"
								/>
							</>
						) : null}

						{error ? (
							<View style={styles.error} accessibilityLiveRegion="polite">
								<Text style={styles.errorText}>{error.message}</Text>
								{error.detail ? (
									<Text style={styles.errorDetail}>{error.detail}</Text>
								) : null}
							</View>
						) : null}

						<Pressable
							onPress={submit}
							disabled={busy || !url.trim() || (useToken && !token.trim())}
							style={({ pressed }) => [
								styles.button,
								(busy || !url.trim()) && styles.buttonDisabled,
								pressed && styles.pressed,
							]}
							accessibilityRole="button"
						>
							{busy ? (
								<ActivityIndicator color="white" />
							) : (
								<Text style={styles.buttonText}>
									{useToken ? "Sign in with token" : "Sign in"}
								</Text>
							)}
						</Pressable>

						{IN_EXPO_GO ? null : (
							<Pressable
								onPress={() => {
									setUseToken((v) => !v);
									setError(null);
								}}
								style={styles.link}
								accessibilityRole="button"
							>
								<Text style={styles.linkText}>
									{useToken ? "Sign in with the browser instead" : "Use a session token instead"}
								</Text>
							</Pressable>
						)}
					</View>
				</ScrollView>
			</KeyboardAvoidingView>
		</SafeAreaView>
	);
}

const styles = StyleSheet.create({
	root: { flex: 1, backgroundColor: colors.groupedBackground },
	flex: { flex: 1 },
	content: { flexGrow: 1, justifyContent: "center", padding: space.xl },
	card: { width: "100%", maxWidth: 440, alignSelf: "center", gap: space.sm },
	title: { fontSize: 34, fontWeight: "700", color: colors.label },
	subtitle: { fontSize: 17, color: colors.secondaryLabel, marginBottom: space.lg },
	label: { fontSize: 13, fontWeight: "600", color: colors.secondaryLabel, marginTop: space.sm },
	input: {
		fontSize: 17,
		paddingHorizontal: space.md,
		paddingVertical: space.md,
		borderRadius: 10,
		backgroundColor: colors.secondaryBackground,
		color: colors.label,
	},
	error: { padding: space.md, borderRadius: 10, backgroundColor: colors.fill, gap: space.xs },
	errorText: { color: colors.danger, fontSize: 15, fontWeight: "600" },
	errorDetail: { color: colors.secondaryLabel, fontSize: 13 },
	button: {
		marginTop: space.lg,
		minHeight: 50,
		borderRadius: 12,
		backgroundColor: colors.tint,
		alignItems: "center",
		justifyContent: "center",
	},
	buttonDisabled: { opacity: 0.5 },
	pressed: { opacity: 0.7 },
	buttonText: { color: "white", fontSize: 17, fontWeight: "600" },
	link: { alignSelf: "center", padding: space.md },
	linkText: { color: colors.tint, fontSize: 15 },
});
