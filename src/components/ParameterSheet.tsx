import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { ActivityIndicator, KeyboardAvoidingView, Modal, Pressable, ScrollView, Text, View } from "react-native";

import type { WorkspaceBuildParameter } from "@/api/typesGenerated";
import { evaluateDynamicParameters } from "@/api/workspaces";
import { useClient } from "@/auth/session";
import { useDebounced } from "@/lib/useDebounced";
import {
	dropRetiredOptions,
	initialParameterValues,
	type ParameterValues,
	previewErrors,
	previewToParameter,
	toBuildParameters,
	validateParameters,
} from "@/workspace/model";
import type { ParameterRequest } from "@/workspace/useWorkspaces";

import { formStyles } from "./Choice";
import { sheetStyles as styles } from "./CreateWorkspaceSheet";
import { ParameterForm } from "./ParameterForm";

type BodyProps = {
	request: ParameterRequest;
	busy: boolean;
	error: string | null;
	onSubmit: (values: WorkspaceBuildParameter[]) => void;
};

const LOCKED_HINT = "Set when the workspace was created. It cannot change.";

function SubmitButton({ busy, disabled, onPress }: { busy: boolean; disabled: boolean; onPress: () => void }) {
	return (
		<Pressable
			onPress={onPress}
			disabled={busy || disabled}
			style={({ pressed }) => [styles.primary, (pressed || busy || disabled) && styles.primaryPressed]}
			accessibilityRole="button"
			accessibilityState={{ disabled: busy || disabled, busy: busy || disabled }}
		>
			{busy || disabled ? <ActivityIndicator color="#fff" /> : <Text style={styles.primaryText}>Update workspace</Text>}
		</Pressable>
	);
}

/** A classic template: its rules are static, so the form checks locally. */
function ClassicBody({ request, busy, error, onSubmit }: BodyProps) {
	// Values the user already entered (a reopened form) come first.
	const [values, setValues] = useState<ParameterValues>(() => {
		const start = dropRetiredOptions(request.ask, initialParameterValues(request.ask, { previous: request.previous }));
		for (const p of request.ask) {
			const drafted = request.draft?.[p.name];
			if (drafted !== undefined) start[p.name] = drafted;
		}
		return start;
	});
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
				lockedHint={LOCKED_HINT}
				onChange={(n, v) => setValues((prev) => ({ ...prev, [n]: v }))}
			/>
			{error ? <Text style={styles.error}>{error}</Text> : null}
			<SubmitButton busy={busy} disabled={false} onPress={submit} />
		</ScrollView>
	);
}

/**
 * A dynamic template: rules, options, and even which parameters exist can
 * depend on other values and on the owner. Like the create form, this one
 * sends the current values (the workspace's, then the user's edits) to the
 * server and shows the fields, masking, and errors it returns.
 */
function DynamicBody({ request, busy, error, onSubmit }: BodyProps) {
	const client = useClient();
	const { workspace, versionId } = request;
	const hasPrevious = new Set(request.previous.map((p) => p.name));
	const asked = new Set(request.ask.map((p) => p.name));
	const [edited, setEdited] = useState<ParameterValues>(() => ({ ...request.draft }));
	const [errors, setErrors] = useState<Record<string, string>>({});
	const [attempted, setAttempted] = useState(false);

	const chosen: ParameterValues = {
		...Object.fromEntries(request.previous.map((p) => [p.name, p.value])),
		...edited,
	};
	const inputs = useDebounced(JSON.stringify(chosen), 300);
	const evaluated = useQuery({
		queryKey: ["dynamic-parameters", versionId, workspace.owner_id, inputs],
		queryFn: ({ signal }) =>
			evaluateDynamicParameters(client, versionId, JSON.parse(inputs) as ParameterValues, workspace.owner_id, signal),
		placeholderData: keepPreviousData,
	});

	const parameters = (evaluated.data?.parameters ?? []).map(previewToParameter);
	const serverErrors = previewErrors(evaluated.data?.parameters ?? []);
	// Show what the user can change (ephemeral ones too, which start from
	// their defaults), plus the fixed values the update is about or that the
	// server rejects; those show locked.
	const shown = parameters.filter(
		(p) => p.mutable || !hasPrevious.has(p.name) || asked.has(p.name) || p.name in serverErrors,
	);
	const locked = new Set(shown.filter((p) => !p.mutable && hasPrevious.has(p.name)).map((p) => p.name));
	const base = initialParameterValues(parameters, { previous: request.previous });
	const values: ParameterValues = { ...base, ...edited };

	// A list value whose option the new version no longer offers cannot be
	// removed in the form. Drop it as an edit (during render, the React
	// pattern for state that follows other data), so the server checks the
	// cleaned value too. Only a current evaluation counts: options can
	// depend on other values. Dropping is idempotent, so this settles.
	if (evaluated.isSuccess && !evaluated.isPlaceholderData && !evaluated.isFetching) {
		const cleaned = dropRetiredOptions(parameters, values);
		const changes = Object.entries(cleaned).filter(([n, v]) => values[n] !== v);
		if (changes.length > 0) setEdited((prev) => ({ ...prev, ...Object.fromEntries(changes) }));
	}

	if (evaluated.isLoading) return <ActivityIndicator style={styles.spinner} />;
	if (!evaluated.data) {
		return (
			<View style={[styles.content, styles.retryBox]}>
				<Text style={styles.error}>
					The template did not load: {(evaluated.error as Error | null)?.message ?? "no response."}
				</Text>
				<Pressable onPress={() => void evaluated.refetch()} accessibilityRole="button" hitSlop={8}>
					<Text style={styles.link}>Try again</Text>
				</Pressable>
			</View>
		);
	}

	// Update waits until the server checked the current values. Placeholder
	// data is the previous inputs' result, so it never counts.
	const evaluating =
		inputs !== JSON.stringify(chosen) || evaluated.isFetching || evaluated.isPlaceholderData || !evaluated.isSuccess;
	const evaluationErrors = [
		...(evaluated.error ? [(evaluated.error as Error).message] : []),
		...(evaluated.data.diagnostics ?? []).filter((d) => d.severity === "error").map((d) => d.detail || d.summary),
	];
	// The form opened because something needs a fix, so show the server's
	// field errors at once.
	const fieldErrors = Object.fromEntries(Object.entries(serverErrors).filter(([n]) => shown.some((p) => p.name === n)));
	const editable = shown.filter((p) => !locked.has(p.name));

	const submit = () => {
		if (evaluating) return;
		setAttempted(true);
		const next = { ...fieldErrors, ...validateParameters(editable, values, request.previous) };
		setErrors(next);
		if (evaluationErrors.length > 0 || Object.keys(next).length > 0) return;
		onSubmit(toBuildParameters(editable, values));
	};

	return (
		<ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled" keyboardDismissMode="interactive">
			<Text style={formStyles.hint}>
				Check these values for the new template version. Rules can depend on other values. The workspace keeps
				values that are not shown.
			</Text>
			<ParameterForm
				parameters={shown}
				values={values}
				errors={{ ...fieldErrors, ...errors }}
				locked={locked}
				lockedHint={LOCKED_HINT}
				onChange={(n, v) => {
					setEdited((prev) => ({ ...prev, [n]: v }));
					setErrors((prev) => {
						const { [n]: _removed, ...rest } = prev;
						return rest;
					});
				}}
			/>
			{evaluationErrors.length > 0 ? <Text style={styles.error}>{evaluationErrors.join(" ")}</Text> : null}
			{attempted && Object.keys(errors).length > 0 ? <Text style={styles.error}>Fix the marked fields.</Text> : null}
			{error ? <Text style={styles.error}>{error}</Text> : null}
			<SubmitButton busy={busy} disabled={evaluating} onPress={submit} />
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
					(() => {
						// A new build means new values: start the form again.
						const key = `${request.dynamic ? "d" : "c"}:${request.buildId}:${request.versionId}:${request.ask.map((p) => p.name).join()}`;
						const Body = request.dynamic ? DynamicBody : ClassicBody;
						return <Body key={key} request={request} busy={busy} error={error} onSubmit={onSubmit} />;
					})()
				) : null}
			</KeyboardAvoidingView>
		</Modal>
	);
}
