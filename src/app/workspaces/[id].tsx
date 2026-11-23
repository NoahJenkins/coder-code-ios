import { useLocalSearchParams } from "expo-router";

import { WorkspaceDetail } from "@/components/WorkspaceDetail";

export default function WorkspaceScreen() {
	const { id } = useLocalSearchParams<{ id: string }>();
	return <WorkspaceDetail key={id} workspaceId={id} />;
}
