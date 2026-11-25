import { useLocalSearchParams } from "expo-router";

import { DiffScreen } from "@/components/DiffScreen";

export default function Diff() {
	const { id } = useLocalSearchParams<{ id: string }>();
	return <DiffScreen key={id} chatId={id} />;
}
