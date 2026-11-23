import { useState } from "react";
import { ActivityIndicator, KeyboardAvoidingView, Modal, Pressable, ScrollView, Text, View } from "react-native";

import type { WorkspaceBuildParameter } from "@/api/typesGenerated";
import {
	dropRetiredOptions,
	initialParameterValues,
	type ParameterValues,
	toBuildParameters,
	validateParameters,
} from "@/workspace/model";
import type { ParameterRequest } from "@/workspace/useWorkspaces";

import { formStyles } from "./Choice";
import { sheetStyles as styles } from "./CreateWorkspaceSheet";
import { ParameterForm } from "./ParameterForm";

function Body({
	request,
	busy,
	error,
	onSubmit,
}: {
	request: ParameterRequest;
	busy: boolean;
	error: string | null;
	onSubmit: (values: WorkspaceBuildParameter[]) => void;
}) {
	const [values, setValues] = useState<ParameterValues>(() =>
		dropRetiredOptions(request.ask, initialParameterValues(request.ask, { previous: request.previous })),
	);
	const [errors, setErrors] = useState<Record<string, string>>({});
	// Immutable fields that already have a value cannot change.
	const [locked] = useState(
		() => new Set(request.ask.filter((p) => !p.mutable && request.previous.some((v) => v.name === p.name)).map((p) => p.name)),
	);

	const submit = () => {
		const next = validateParameters(request.ask, values, request.previous);
		setErrors(next);
		if (Object.keys(next).length === 0) onSubmit(toBuildParameters(request.ask, values));
	};

	return (
		<ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled" keyboardDismissMode="interactive">
			<Text style={formStyles.hint}>
				The new template version needs these values. The workspace keeps its other values.
			</Text>
			<ParameterForm
				parameters={request.ask}
				values={values}
				errors={errors}
				locked={locked}
				lockedHint="Set when the workspace was created. It cannot change."
				onChange={(n, v) => setValues((prev) => ({ ...prev, [n]: v }))}
			/>
			{error ? <Text style={styles.error}>{error}</Text> : null}
			<Pressable
				onPress={submit}
				disabled={busy}
				style={({ pressed }) => [styles.primary, (pressed || busy) && styles.primaryPressed]}
				accessibilityRole="button"
			>
				{busy ? <ActivityIndicator color="#fff" /> : <Text style={styles.primaryText}>Update workspace</Text>}
			</Pressable>
		</ScrollView>
	);
}

/** Asks for the parameter values that an update needs. */
export function ParameterSheet({
	request,
	busy,
	error,
	onSubmit,
	onClose,
}: {
	request: ParameterRequest | null;
	busy: boolean;
	error: string | null;
	onSubmit: (values: WorkspaceBuildParameter[]) => void;
	onClose: () => void;
}) {
	return (
		<Modal visible={!!request} animationType="slide" presentationStyle="pageSheet" onRequestClose={onClose}>
			<KeyboardAvoidingView behavior="padding" style={styles.root}>
				<View style={styles.header}>
					<Pressable onPress={onClose} hitSlop={8} accessibilityRole="button">
						<Text style={styles.link}>Cancel</Text>
					</Pressable>
					<Text style={styles.title} accessibilityRole="header">
						Update parameters
					</Text>
					<View style={styles.headerSpacer} />
				</View>
				{request ? (
					<Body
						// A new build means new values: start the form again.
						key={`${request.buildId}:${request.versionId}:${request.ask.map((p) => p.name).join()}`}
						request={request}
						busy={busy}
						error={error}
						onSubmit={onSubmit}
					/>
				) : null}
			</KeyboardAvoidingView>
		</Modal>
	);
}
