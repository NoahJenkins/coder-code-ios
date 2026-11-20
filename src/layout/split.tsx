import { router } from "expo-router";
import type { SplitHostCommands } from "react-native-screens/experimental";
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

interface SplitContextValue {
	ref: RefObject<SplitHostCommands | null>;
	/** True when the split view shows one column (the outer display). */
	collapsed: boolean;
	setCollapsed: (collapsed: boolean) => void;
	inspectorOpen: boolean;
	setInspectorOpen: (open: boolean) => void;
	openChat: (chatId: string) => void;
}

const SplitContext = createContext<SplitContextValue | null>(null);

export function SplitProvider({ children }: { children: ReactNode }) {
	const ref = useRef<SplitHostCommands | null>(null);
	const [collapsed, setCollapsed] = useState(true);
	const [inspectorOpen, setInspectorOpen] = useState(false);

	const openChat = useCallback((chatId: string) => {
		router.navigate({ pathname: "/chats/[id]", params: { id: chatId } });
		// In one-column mode, move from the list to the conversation.
		ref.current?.show("secondary");
	}, []);

	const value = useMemo(
		() => ({ ref, collapsed, setCollapsed, inspectorOpen, setInspectorOpen, openChat }),
		[collapsed, inspectorOpen, openChat],
	);
	return <SplitContext.Provider value={value}>{children}</SplitContext.Provider>;
}

export const useSplit = (): SplitContextValue => {
	const ctx = useContext(SplitContext);
	if (!ctx) throw new Error("useSplit must be used inside SplitProvider.");
	return ctx;
};
