import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Stack, usePathname } from "expo-router";
import { SplitView } from "expo-router/unstable-split-view";
import * as SplashScreen from "expo-splash-screen";
import { StatusBar } from "expo-status-bar";
import { useEffect, useState } from "react";
import { Modal } from "react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";

import { restoreAppearance } from "@/appearance";
import { SessionProvider, useSession } from "@/auth/session";
import { Inspector } from "@/components/Inspector";
import { Sidebar } from "@/components/Sidebar";
import { SignInScreen } from "@/components/SignInScreen";
import { IN_EXPO_GO } from "@/expoGo";
import { SplitProvider, useSplit } from "@/layout/split";
import { InboxWatcher } from "@/notifications/useInbox";
import { AppearanceSync } from "@/settings/AppearanceSync";
import { usePushNotifications } from "@/push/usePushNotifications";

void SplashScreen.preventAutoHideAsync();
// Apply a saved Light or Dark choice before the first screen shows.
void restoreAppearance();

/**
 * One layout for both displays. The system split view shows the sidebar
 * (chats or workspaces), the selected chat or workspace, and the chat
 * inspector side by side on the inner display, and
 * collapses to one column (with a back button) on the outer display. It also
 * keeps content off the fold when the device is partly open.
 */
function SplitLayout() {
	const { ref, setCollapsed, inspectorOpen, setInspectorOpen } = useSplit();
	// The inspector shows chat details only. The workspace screen has its
	// details in the main column.
	const pathname = usePathname();
	const onChat = pathname.startsWith("/chats/");
	usePushNotifications();
	return (
		<SplitView
			ref={ref}
			// Folding the phone keeps the open chat or workspace in view. With
			// nothing open, the folded phone shows the list.
			topColumnForCollapsing={pathname === "/" ? "primary" : "secondary"}
			// Prefer the sidebar beside the main column on the inner display.
			// On iOS 26 and later it still floats over the main column, so
			// every column uses ColumnSafeArea to keep content clear of it.
			preferredDisplayMode="oneBesideSecondary"
			preferredSplitBehavior="tile"
			showInspector={inspectorOpen && onChat}
			onCollapse={() => setCollapsed(true)}
			onExpand={() => setCollapsed(false)}
			onInspectorHide={() => setInspectorOpen(false)}
			columnMetrics={{
				minimumPrimaryColumnWidth: 280,
				preferredPrimaryColumnWidthOrFraction: 0.32,
				maximumPrimaryColumnWidth: 380,
				preferredInspectorColumnWidthOrFraction: 0.28,
			}}
		>
			<SplitView.Column>
				<Sidebar />
			</SplitView.Column>
			<SplitView.Inspector>
				<Inspector />
			</SplitView.Inspector>
		</SplitView>
	);
}

/**
 * The layout in Expo Go, which has no system split view: a stack (the list,
 * then a chat, workspace, or Usage), with the inspector as a sheet.
 */
function StackLayout() {
	const { inspectorOpen, setInspectorOpen } = useSplit();
	const onChat = usePathname().startsWith("/chats/");
	usePushNotifications();
	// A sheet hidden by a move away from the chat must not open again over
	// the next chat.
	useEffect(() => {
		if (!onChat) setInspectorOpen(false);
	}, [onChat, setInspectorOpen]);
	return (
		<>
			<Stack screenOptions={{ headerShown: false }} />
			<Modal
				visible={inspectorOpen && onChat}
				animationType="slide"
				presentationStyle="pageSheet"
				onRequestClose={() => setInspectorOpen(false)}
			>
				{/* The sheet's own insets, not the window's. */}
				<SafeAreaProvider>
					<Inspector />
				</SafeAreaProvider>
			</Modal>
		</>
	);
}

const SignedInLayout = IN_EXPO_GO ? StackLayout : SplitLayout;

/**
 * Everything that belongs to one signed-in session: its query cache and the
 * signed-in screens. It mounts again for every sign-in (keyed by the session
 * ID), so no data, socket, or pending operation outlives its session.
 */
function SessionScope() {
	const [queryClient] = useState(
		() => new QueryClient({ defaultOptions: { queries: { staleTime: 10_000, retry: 1 } } }),
	);
	return (
		<QueryClientProvider client={queryClient}>
			<SplitProvider>
				<AppearanceSync />
				<InboxWatcher />
				<SignedInLayout />
			</SplitProvider>
		</QueryClientProvider>
	);
}

function Root() {
	const { state } = useSession();

	useEffect(() => {
		if (state.status !== "loading") void SplashScreen.hideAsync();
	}, [state.status]);

	if (state.status === "loading") return null;
	if (state.status === "signedOut") return <SignInScreen />;
	return <SessionScope key={state.id} />;
}

export default function RootLayout() {
	return (
		<SafeAreaProvider>
			<SessionProvider>
				<StatusBar style="auto" />
				<Root />
			</SessionProvider>
		</SafeAreaProvider>
	);
}
