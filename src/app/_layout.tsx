import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { SplitView } from "expo-router/unstable-split-view";
import * as SplashScreen from "expo-splash-screen";
import { StatusBar } from "expo-status-bar";
import { useEffect, useState } from "react";
import { SafeAreaProvider } from "react-native-safe-area-context";

import { SessionProvider, useSession } from "@/auth/session";
import { ChatList } from "@/components/ChatList";
import { Inspector } from "@/components/Inspector";
import { SignInScreen } from "@/components/SignInScreen";
import { SplitProvider, useSplit } from "@/layout/split";
import { usePushNotifications } from "@/push/usePushNotifications";

void SplashScreen.preventAutoHideAsync();

/**
 * One layout for both displays. The system split view shows the chat list,
 * the conversation, and the inspector side by side on the inner display, and
 * collapses to one column (with a back button) on the outer display. It also
 * keeps content off the fold when the device is partly open.
 */
function SignedInLayout() {
	const { ref, setCollapsed, inspectorOpen, setInspectorOpen } = useSplit();
	usePushNotifications();
	return (
		<SplitView
			ref={ref}
			topColumnForCollapsing="primary"
			showInspector={inspectorOpen}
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
				<ChatList />
			</SplitView.Column>
			<SplitView.Inspector>
				<Inspector />
			</SplitView.Inspector>
		</SplitView>
	);
}

function Root() {
	const { state } = useSession();

	useEffect(() => {
		if (state.status !== "loading") void SplashScreen.hideAsync();
	}, [state.status]);

	if (state.status === "loading") return null;
	if (state.status === "signedOut") return <SignInScreen />;
	return (
		<SplitProvider>
			<SignedInLayout />
		</SplitProvider>
	);
}

export default function RootLayout() {
	const [queryClient] = useState(
		() => new QueryClient({ defaultOptions: { queries: { staleTime: 10_000, retry: 1 } } }),
	);
	return (
		<SafeAreaProvider>
			<QueryClientProvider client={queryClient}>
				<SessionProvider>
					<StatusBar style="auto" />
					<Root />
				</SessionProvider>
			</QueryClientProvider>
		</SafeAreaProvider>
	);
}
