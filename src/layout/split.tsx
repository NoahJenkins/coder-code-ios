import { router } from "expo-router";
import type { SplitHostCommands } from "react-native-screens/experimental";

import { IN_EXPO_GO } from "@/expoGo";
import {
	createContext,
	type ReactNode,
	type RefObject,
	useCallback,
	useContext,
	useMemo,
	useRef,
	useState,
} from "react";

/** What the first column lists. */
export type Section = "chats" | "workspaces";

interface SplitContextValue {
	ref: RefObject<SplitHostCommands | null>;
	/** True when the split view shows one column (the outer display). */
	collapsed: boolean;
	setCollapsed: (collapsed: boolean) => void;
	inspectorOpen: boolean;
	setInspectorOpen: (open: boolean) => void;
	section: Section;
	setSection: (section: Section) => void;
	openChat: (chatId: string) => void;
	openWorkspace: (workspaceId: string) => void;
	/** Opens the harness subscription limits. */
	openUsage: () => void;
	/** Opens the settings list. */
	openSettings: () => void;
	/** Opens the notifications inbox. */
	openInbox: () => void;
	/** Goes back to the list, for example after a workspace is deleted. */
	showList: () => void;
}

const SplitContext = createContext<SplitContextValue | null>(null);

export function SplitProvider({ children }: { children: ReactNode }) {
	const ref = useRef<SplitHostCommands | null>(null);
	const [collapsed, setCollapsed] = useState(true);
	const [inspectorOpen, setInspectorOpen] = useState(false);
	const [section, setSection] = useState<Section>("chats");

	const openChat = useCallback((chatId: string) => {
		setSection("chats");
		router.navigate({ pathname: "/chats/[id]", params: { id: chatId } });
		// In one-column mode, move from the list to the conversation.
		ref.current?.show("secondary");
	}, []);

	const openWorkspace = useCallback((workspaceId: string) => {
		setSection("workspaces");
		router.navigate({ pathname: "/workspaces/[id]", params: { id: workspaceId } });
		ref.current?.show("secondary");
	}, []);

	const openUsage = useCallback(() => {
		router.navigate("/usage");
		ref.current?.show("secondary");
	}, []);

	const openSettings = useCallback(() => {
		router.navigate("/settings");
		ref.current?.show("secondary");
	}, []);

	const openInbox = useCallback(() => {
		router.navigate("/inbox");
		ref.current?.show("secondary");
	}, []);

	const showList = useCallback(() => {
		// In the Expo Go stack, go back to the list (or replace the screen
		// with it), so a back swipe cannot return to a deleted workspace.
		if (IN_EXPO_GO) router.dismissTo("/");
		else router.navigate("/");
		ref.current?.show("primary");
	}, []);

	const value = useMemo(
		() => ({
			ref,
			collapsed,
			setCollapsed,
			inspectorOpen,
			setInspectorOpen,
			section,
			setSection,
			openChat,
			openWorkspace,
			openUsage,
			openSettings,
			openInbox,
			showList,
		}),
		[collapsed, inspectorOpen, section, openChat, openWorkspace, openUsage, openSettings, openInbox, showList],
	);
	return <SplitContext.Provider value={value}>{children}</SplitContext.Provider>;
}

export const useSplit = (): SplitContextValue => {
	const ctx = useContext(SplitContext);
	if (!ctx) throw new Error("useSplit must be used inside SplitProvider.");
	return ctx;
};
