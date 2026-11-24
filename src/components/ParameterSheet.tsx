import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { ActivityIndicator, Keyboard, KeyboardAvoidingView, Modal, Pressable, ScrollView, Text, View } from "react-native";

import type { WorkspaceBuildParameter } from "@/api/typesGenerated";
import { evaluateDynamicParameters } from "@/api/workspaces";
import { useClient } from "@/auth/session";
import { useSheetInsets } from "@/layout/useSheetInsets";
import { useDebounced } from "@/lib/useDebounced";
import {
	dropRetiredOptions,
	hasValue,
	initialParameterValues,
	type ParameterValues,
	previewToParameter,
	providerCheck,
	simulateBuild,
	toBuildParameters,
	toValueMap,
	validateParameters,
	valueOf,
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

/** `busy` shows a spinner (sending or checking); `disabled` only dims it. */
function SubmitButton({ busy, disabled, onPress }: { busy: boolean; disabled: boolean; onPress: () => void }) {
	const off = busy || disabled;
	return (
		<Pressable
			onPress={onPress}
			disabled={off}
			style={({ pressed }) => [styles.primary, (pressed || off) && styles.primaryPressed]}
			accessibilityRole="button"
			accessibilityState={{ disabled: off, busy }}
		>
			{busy ? <ActivityIndicator color="#fff" /> : <Text style={styles.primaryText}>Update workspace</Text>}
		</Pressable>
	);
}

/** A classic template: its rules are static, so the form checks locally. */
function ClassicBody({ request, busy, error, onSubmit }: BodyProps) {
	// Values the user already entered (a reopened form) come first.
	const [values, setValues] = useState<ParameterValues>(() => ({
		...dropRetiredOptions(request.ask, initialParameterValues(request.ask, { previous: request.previous })),
		...Object.fromEntries(
			request.ask.flatMap((p) => {
				const drafted = request.draft ? valueOf(request.draft, p.name) : undefined;
				return drafted === undefined ? [] : [[p.name, drafted]];
			}),
		),
	}));
	// Errors show after the first tap on Update and then follow the values.
	const [attempted, setAttempted] = useState(false);
	const errors = attempted ? validateParameters(request.ask, values, request.previous) : {};
	// Immutable fields that already have a value cannot change.
	const [locked] = useState(
		() => new Set(request.ask.filter((p) => !p.mutable && request.previous.some((v) => v.name === p.name)).map((p) => p.name)),
	);

	const submit = () => {
		setAttempted(true);
		const next = validateParameters(request.ask, values, request.previous);
		if (Object.keys(next).length > 0) return;
		// A focused field could still take typing after the values are sent.
		Keyboard.dismiss();
		onSubmit(toBuildParameters(request.ask, values));
	};

	return (
		<ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled" keyboardDismissMode="interactive">
			<Text style={formStyles.hint}>
				The new template version needs these values. The workspace keeps its other values.
			</Text>
			{/* No edits while an update runs: its values are already sent. */}
			<View pointerEvents={busy ? "none" : "auto"} style={busy ? { opacity: 0.6 } : undefined}>
			<ParameterForm
				parameters={request.ask}
				values={values}
				errors={errors}
				locked={locked}
				lockedHint={LOCKED_HINT}
				onChange={(n, v) => setValues((prev) => ({ ...prev, [n]: v }))}
			/>
			</View>
			{error ? <Text style={styles.error}>{error}</Text> : null}
			<SubmitButton busy={busy} disabled={false} onPress={submit} />
		</ScrollView>
	);
}

/**
 * A dynamic template: rules, options, and even which parameters exist can
 * depend on other values and on the owner. The form resolves the build the
 * way coderd will (the stored values with ephemeral ones reset, then the
 * user's edits) on the server, and shows the fields, masking, and errors it
 * returns. It submits only the edits, so the build resolves the same values.
 */
function DynamicBody({ request, busy, error, onSubmit }: BodyProps) {
	const client = useClient();
	const { workspace, versionId } = request;
	// The values the start builds on (after the stop, if there is one).
	const baseline = toValueMap(request.previous);
	const asked = new Set(request.ask.map((p) => p.name));
	const [edited, setEdited] = useState<ParameterValues>(() => ({ ...request.draft }));
	// Edits dropped because their field became fixed or went away.
	const [dropped, setDropped] = useState<Record<string, "fixed" | "gone">>({});
	const [attempted, setAttempted] = useState(false);

	const inputs = useDebounced(JSON.stringify(edited), 300);
	const evaluated = useQuery({
		// The revision makes a reopened form ask the server again, even for
		// the same values: what changed can be outside them (the owner's
		// groups, for example).
		queryKey: ["dynamic-build", request.revision, versionId, workspace.owner_id, JSON.stringify(baseline), inputs],
		queryFn: ({ signal }) =>
			simulateBuild(
				(version, values) => evaluateDynamicParameters(client, version, values, workspace.owner_id, signal),
				versionId,
				baseline,
				JSON.parse(inputs) as ParameterValues,
				"start",
				request.parameters,
			),
		placeholderData: keepPreviousData,
	});
	const sim = evaluated.data;
	// Only a result for the current edits counts. Placeholder data is the
	// previous edits' result: it keeps the layout but shows no errors.
	const current =
		evaluated.isSuccess && !evaluated.isPlaceholderData && !evaluated.isFetching && inputs === JSON.stringify(edited);

	const parameters = (sim?.parameters ?? []).map(previewToParameter);
	const byName = new Map(parameters.map((p) => [p.name, p]));
	// Show what the user can change (ephemeral ones too), plus the fixed
	// values the update is about or that fail; those show locked.
	const shown = parameters.filter(
		(p) =>
			p.mutable ||
			!hasValue(baseline, p.name) ||
			asked.has(p.name) ||
			(current && hasValue(sim?.errors ?? {}, p.name)),
	);
	const isLocked = (name: string) => {
		const p = byName.get(name);
		return !!p && !p.mutable && hasValue(baseline, name);
	};
	const locked = new Set(shown.filter((p) => isLocked(p.name)).map((p) => p.name));
	const editable = shown.filter((p) => !locked.has(p.name));
	const values: ParameterValues = { ...(sim?.values ?? baseline), ...edited };

	// Render-time updates (the React pattern for state that follows other
	// data), only from a current result. Both settle: they remove or clean
	// edits, and the next result agrees.
	if (current && sim) {
		// An edit to a field that is now fixed or gone would not reach the
		// build. Drop it, so the server checks what the build will use, and
		// tell the user. Only a complete render shows that a field is gone.
		const lost = sim.complete ? Object.keys(edited).filter((n) => !byName.has(n) || isLocked(n)) : [];
		if (lost.length > 0) {
			setEdited((prev) => Object.fromEntries(Object.entries(prev).filter(([n]) => !lost.includes(n))));
			const changed = lost.filter((n) => edited[n] !== valueOf(baseline, n));
			if (changed.length > 0) {
				setDropped((prev) => ({
					...prev,
					...Object.fromEntries(changed.map((n) => [n, byName.has(n) ? ("fixed" as const) : ("gone" as const)])),
				}));
			}
		} else {
			// A list value whose option the new version no longer offers
			// cannot be removed in the form. Drop it as an edit.
			const cleaned = dropRetiredOptions(editable, values);
			const changes = Object.entries(cleaned).filter(([n, v]) => valueOf(values, n) !== v);
			if (changes.length > 0) setEdited((prev) => ({ ...prev, ...Object.fromEntries(changes) }));
		}
	}

	if (evaluated.isLoading) return <ActivityIndicator style={styles.spinner} />;
	const retry = (
		<Pressable onPress={() => void evaluated.refetch()} accessibilityRole="button" hitSlop={8}>
			<Text style={styles.link}>Try again</Text>
		</Pressable>
	);
	if (!sim) {
		return (
			<View style={[styles.content, styles.retryBox]}>
				<Text style={styles.error}>
					The template did not load: {(evaluated.error as Error | null)?.message ?? "no response."}
				</Text>
				{retry}
			</View>
		);
	}

	const evaluating = !evaluated.isError && !current;
	const topErrors = [
		...(evaluated.error ? [(evaluated.error as Error).message] : []),
		...(current ? sim.topErrors : []),
	];
	const fixedDrops = Object.keys(dropped).filter((n) => dropped[n] === "fixed");
	const goneDrops = Object.keys(dropped).filter((n) => dropped[n] === "gone");
	const names = (list: readonly string[]) => list.map((n) => byName.get(n)?.display_name || n).join(", ");
	// Server errors for shown fields, from the current result only. A field
	// that masks its input never shows the error text, which can quote the
	// value.
	// coderd stores an edit as sent, and the provider checks those exact
	// bytes when it provisions; the server preview can normalize them. So
	// edits also get the provider's checks locally, on the current rules.
	// The provider's checks on the user's edits as sent (see providerCheck).
	const editErrors = (): Record<string, string> =>
		Object.fromEntries(
			Object.entries(edited).flatMap(([n, v]) => {
				const p = byName.get(n);
				const error = p ? providerCheck(p, v, valueOf(baseline, n)) : null;
				return error ? [[n, error]] : [];
			}),
		);
	const rawErrors = attempted && current ? editErrors() : {};
	const merged: Record<string, string> = current
		? {
				...Object.fromEntries(Object.entries(sim.errors).filter(([n]) => shown.some((p) => p.name === n))),
				...rawErrors,
			}
		: {};
	const fieldErrors = Object.fromEntries(
		Object.entries(merged).map(([n, e]) => [n, byName.get(n)?.mask_input ? "The value is not valid." : e]),
	);

	const submit = () => {
		if (!current) return;
		setAttempted(true);
		const raw = editErrors();
		if (sim.failed || Object.keys(raw).length > 0) return;
		Keyboard.dismiss();
		onSubmit(Object.entries(edited).map(([name, value]) => ({ name, value })));
	};

	return (
		<ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled" keyboardDismissMode="interactive">
			<Text style={formStyles.hint}>
				Check these values for the new template version. Rules can depend on other values. The workspace keeps
				values that are not shown.
			</Text>
			{fixedDrops.length > 0 ? (
				<Text style={styles.error}>
					Your change to {names(fixedDrops)} was removed: with these values it cannot change, so the workspace keeps
					its value.
				</Text>
			) : null}
			{goneDrops.length > 0 ? (
				<Text style={styles.error}>
					Your change to {names(goneDrops)} was removed: the new version does not use{" "}
					{goneDrops.length > 1 ? "these parameters" : "this parameter"} with these values.
				</Text>
			) : null}
			{/* No edits while an update runs: its values are already sent. */}
			<View pointerEvents={busy ? "none" : "auto"} style={busy ? { opacity: 0.6 } : undefined}>
			<ParameterForm
				parameters={shown}
				values={values}
				errors={fieldErrors}
				locked={locked}
				lockedHint={LOCKED_HINT}
				normalize
				onChange={(n, v) => {
					setEdited((prev) => ({ ...prev, [n]: v }));
					// The user edits the field again: the notice no longer applies.
					setDropped((prev) => Object.fromEntries(Object.entries(prev).filter(([k]) => k !== n)));
				}}
			/>
			</View>
			{topErrors.length > 0 ? <Text style={styles.error}>{topErrors.join(" ")}</Text> : null}
			{evaluated.isError || topErrors.length > 0 ? retry : null}
			{attempted && Object.keys(fieldErrors).length > 0 ? (
				<Text style={styles.error}>Fix the marked fields.</Text>
			) : null}
			{error ? <Text style={styles.error}>{error}</Text> : null}
			<SubmitButton busy={busy || evaluating} disabled={evaluated.isError} onPress={submit} />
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
	const sheetInsets = useSheetInsets();
	return (
		// While an update runs it can still stop the workspace, so the form
		// cannot be closed until it finishes.
		<Modal
			visible={!!request}
			animationType="slide"
			presentationStyle="pageSheet"
			onRequestClose={() => {
				if (!busy) onClose();
			}}
		>
			<KeyboardAvoidingView behavior="padding" style={[styles.root, sheetInsets]}>
				<View style={styles.header}>
					<Pressable
						onPress={onClose}
						disabled={busy}
						hitSlop={8}
						accessibilityRole="button"
						accessibilityState={{ disabled: busy }}
						style={busy ? { opacity: 0.4 } : undefined}
					>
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
						const key = `${request.revision}:${request.buildId}`;
						const Body = request.dynamic ? DynamicBody : ClassicBody;
						return <Body key={key} request={request} busy={busy} error={error} onSubmit={onSubmit} />;
					})()
				) : null}
			</KeyboardAvoidingView>
		</Modal>
	);
}
