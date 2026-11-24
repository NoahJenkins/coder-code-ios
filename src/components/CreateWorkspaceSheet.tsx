import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import { useRef, useState } from "react";
import {
	ActivityIndicator,
	KeyboardAvoidingView,
	Modal,
	Pressable,
	ScrollView,
	StyleSheet,
	Text,
	TextInput,
	View,
} from "react-native";

import { getMe } from "@/api/chats";
import { ApiError } from "@/api/client";
import type { Preset, Template } from "@/api/typesGenerated";
import {
	createWorkspace,
	evaluateDynamicParameters,
	getPresets,
	getRichParameters,
	listTemplates,
} from "@/api/workspaces";
import { useClient, useSession } from "@/auth/session";
import { useSplit } from "@/layout/split";
import { useDebounced } from "@/lib/useDebounced";
import { useSheetInsets } from "@/layout/useSheetInsets";
import { colors, space } from "@/theme";
import {
	defaultWorkspaceName,
	type FormParameter,
	initialParameterValues,
	type ParameterValues,
	presetParameterNames,
	previewErrors,
	previewToParameter,
	toBuildParameters,
	validateParameters,
	validateWorkspaceName,
	hasValue,
	importBoundsError,
	isStaticPreview,
	providerCheck,
} from "@/workspace/model";
import { storeWorkspace, workspacesQueryKey } from "@/workspace/useWorkspaces";

import { Choice, formStyles } from "./Choice";
import { ParameterForm } from "./ParameterForm";

function TemplateStep({ onPick }: { onPick: (t: Template) => void }) {
	const client = useClient();
	const templates = useQuery({
		queryKey: ["templates"],
		queryFn: ({ signal }) => listTemplates(client, signal),
	});
	if (templates.isLoading) return <ActivityIndicator style={styles.spinner} />;
	if (templates.error) return <Text style={styles.error}>{(templates.error as Error).message}</Text>;
	const list = (templates.data ?? [])
		.filter((t) => !t.deleted)
		.sort((a, b) => Number(a.deprecated) - Number(b.deprecated) || a.name.localeCompare(b.name));
	if (list.length === 0) {
		return <Text style={formStyles.hint}>There are no templates. An admin must add one first.</Text>;
	}
	return (
		<>
			<Text style={formStyles.section}>Template</Text>
			{list.map((t) => (
				<Choice
					key={t.id}
					label={t.display_name || t.name}
					detail={t.deprecated ? `Deprecated. ${t.deprecation_message}`.trim() : t.description || undefined}
					selected={false}
					disabled={t.deprecated}
					onPress={() => onPick(t)}
				/>
			))}
		</>
	);
}

function DetailsStep({
	template,
	onCreated,
}: {
	template: Template;
	onCreated: (workspaceId: string) => void;
}) {
	const client = useClient();
	const { state } = useSession();
	const sessionUserId = state.status === "signedIn" ? state.user?.id : undefined;
	// A session restored offline has no user yet. Dynamic parameters need the
	// owner, so fetch it (React Query retries after the network returns).
	const me = useQuery({
		queryKey: ["me"],
		queryFn: ({ signal }) => getMe(client, signal),
		enabled: !sessionUserId,
	});
	const ownerId = sessionUserId ?? me.data?.id;
	const queryClient = useQueryClient();
	// The form and the create request use this one version, even if an admin
	// promotes another version meanwhile.
	const versionId = template.active_version_id;
	// Dynamic-parameter templates can add or change parameters from other
	// values, so the form asks the server again as values change.
	const dynamic = !template.use_classic_parameter_flow;
	const form = useQuery({
		queryKey: ["template-form", versionId],
		queryFn: async () => {
			const [parameters, presets] = await Promise.all([
				dynamic ? Promise.resolve([]) : getRichParameters(client, versionId),
				getPresets(client, versionId),
			]);
			return { parameters, presets };
		},
	});

	const [name, setName] = useState(() => defaultWorkspaceName(template.name));
	const [nameError, setNameError] = useState<string | null>(null);
	// Null until the user picks; then the default preset applies.
	const [presetId, setPresetId] = useState<string | null | undefined>(undefined);
	const [edited, setEdited] = useState<ParameterValues>({});
	// Free-text fields the user cleared. An option whose value is "" is a
	// choice, not a clear, so it is not in this set.
	const [cleared, setCleared] = useState<ReadonlySet<string>>(new Set());
	const [errors, setErrors] = useState<Record<string, string>>({});
	const [error, setError] = useState<string | null>(null);
	const [busy, setBusy] = useState(false);
	// Changes after a create request make its errors stale: a late response
	// then sets no field errors.
	const selection = useRef(0);
	// Show the server's errors for a field only after the user changed it or
	// tried to create, not on a fresh form.
	const [attempted, setAttempted] = useState(false);

	const presets = form.data?.presets ?? [];
	const preset: Preset | null =
		presetId === undefined
			? (presets.find((p) => p.Default) ?? null)
			: (presets.find((p) => p.ID === presetId) ?? null);
	// What the user chose. A cleared free-text field is absent, so the
	// server resolves its default with the other values (a default can
	// depend on them). Preset values win.
	const chosen: ParameterValues = {
		...Object.fromEntries(Object.entries(edited).filter(([n, v]) => !(v === "" && cleared.has(n)))),
		...Object.fromEntries((preset?.Parameters ?? []).map((p) => [p.Name, p.Value])),
	};
	const inputs = useDebounced(JSON.stringify(chosen), 300);

	const evaluated = useQuery({
		queryKey: ["dynamic-parameters", versionId, inputs],
		queryFn: ({ signal }) =>
			evaluateDynamicParameters(client, versionId, JSON.parse(inputs) as ParameterValues, ownerId, signal),
		enabled: dynamic && form.isSuccess && !!ownerId,
		placeholderData: keepPreviousData,
	});

	// A static preview (a version imported before dynamic previews) drops a
	// min or max that the provider still applies: load the version's
	// import-time rules to check them, as update does.
	const staticPreview = dynamic && isStaticPreview(evaluated.data?.diagnostics);
	const importRules = useQuery({
		queryKey: ["rich-parameters", versionId],
		queryFn: () => getRichParameters(client, versionId),
		enabled: staticPreview,
	});

	if (dynamic && !ownerId && me.isError) {
		return (
			<View style={styles.retryBox}>
				<Text style={styles.error}>Your account did not load: {(me.error as Error).message}</Text>
				<Pressable onPress={() => void me.refetch()} accessibilityRole="button" hitSlop={8}>
					<Text style={styles.link}>Try again</Text>
				</Pressable>
			</View>
		);
	}
	const loading = form.isLoading || (dynamic && (!ownerId || evaluated.isLoading));
	const loadError = form.error ?? (dynamic ? evaluated.error : null);
	if (loading) return <ActivityIndicator style={styles.spinner} />;
	if (loadError || !form.data || (dynamic && !evaluated.data)) {
		return <Text style={styles.error}>{(loadError as Error | null)?.message ?? "The template did not load."}</Text>;
	}

	const parameters = dynamic
		? (evaluated.data?.parameters ?? []).map(previewToParameter)
		: form.data.parameters;
	const serverErrors = dynamic ? previewErrors(evaluated.data?.parameters ?? []) : {};
	// Create waits until the server checked the current values: a dynamic
	// template can add a required field after a change.
	// Placeholder data is the previous inputs' result (also while a query is
	// paused offline), so it never counts.
	const evaluating =
		dynamic &&
		(inputs !== JSON.stringify(chosen) ||
			evaluated.isFetching ||
			evaluated.isPlaceholderData ||
			!evaluated.isSuccess ||
			(staticPreview && !importRules.isSuccess && !importRules.isError));
	const evaluationErrors = dynamic
		? [
				...(evaluated.error ? [(evaluated.error as Error).message] : []),
				...(staticPreview && importRules.error
					? [`The template's rules did not load: ${(importRules.error as Error).message}`]
					: []),
				...(evaluated.data?.diagnostics ?? [])
					.filter((d) => d.severity === "error")
					.map((d) => d.detail || d.summary),
			]
		: [];
	const shownServerErrors = Object.fromEntries(
		Object.entries(serverErrors).filter(([n]) => attempted || n in edited),
	);
	const locked = presetParameterNames(preset);
	// What the form shows: a cleared field stays empty while the user types.
	// Create sends a cleared optional field as the default that the server
	// resolved for it (toBuildParameters), the value the preview checked.
	const values: ParameterValues = {
		...initialParameterValues(parameters, { preset }),
		...edited,
		...Object.fromEntries((preset?.Parameters ?? []).map((p) => [p.Name, p.Value])),
	};

	// A field that masks its input never shows error text, which can quote
	// the value. Saved errors are redacted when they are saved, so a later
	// change of the field's masking cannot reveal them.
	const redact = (found: Record<string, string>) =>
		Object.fromEntries(
			Object.entries(found).map(([n, e]) => [
				n,
				(parameters.find((p) => p.name === n) as FormParameter | undefined)?.mask_input ? "The value is not valid." : e,
			]),
		);
	// A preset changes values, so earlier errors no longer apply.
	const choosePreset = (id: string | null) => {
		selection.current += 1;
		setPresetId(id);
		setErrors({});
		setError(null);
	};

	const submit = async () => {
		if (evaluating) return;
		// The import-time rules did not load: load them again, and keep the
		// form (and the user's values) open.
		if (staticPreview && importRules.isError) {
			void importRules.refetch();
			setError(
				`The template's rules did not load: ${(importRules.error as Error).message} The app tries again at each tap on Create.`,
			);
			return;
		}
		setAttempted(true);
		const nameErr = validateWorkspaceName(name);
		// A dynamic template's rules ran on the server. coderd stores what the
		// user typed as sent, and the provider checks those bytes, so typed
		// values also get the provider's checks locally.
		const paramErrors = dynamic
			? {
					...serverErrors,
					// A static preview (a version imported before dynamic
					// previews) can report a required field as empty without a
					// diagnostic.
					...Object.fromEntries(
						(evaluated.data?.parameters ?? [])
							.filter((p) => p.required && !hasValue(chosen, p.name) && (!p.value.valid || p.value.value === ""))
							.map((p) => [p.name, "Required."]),
					),
					...Object.fromEntries(
						parameters.flatMap((p) => {
							if (!hasValue(chosen, p.name)) return [];
							const preview = (evaluated.data?.parameters ?? []).find((e) => e.name === p.name);
							const error =
								providerCheck(p, chosen[p.name], undefined) ??
								(staticPreview && preview
									? importBoundsError(preview, importRules.data ?? [], chosen[p.name], undefined)
									: null);
							return error ? [[p.name, error]] : [];
						}),
					),
				}
			: validateParameters(parameters, values);
		setNameError(nameErr);
		setErrors(redact(paramErrors));
		setError(null);
		if (evaluationErrors.length > 0) {
			setError(evaluationErrors.join(" "));
			return;
		}
		if (nameErr || Object.keys(paramErrors).length > 0) {
			setError("Fix the marked fields.");
			return;
		}
		setBusy(true);
		const sent = selection.current;
		try {
			const ws = await createWorkspace(client, {
				template_version_id: versionId,
				name,
				// A dynamic template gets exactly the inputs the preview
				// evaluated (a cleared field stays absent, so coderd resolves its
				// default the same way). A classic one gets every field.
				rich_parameter_values: dynamic
					? Object.entries(chosen).map(([name, value]) => ({ name, value }))
					: toBuildParameters(parameters, values),
				template_version_preset_id: preset?.ID,
			});
			storeWorkspace(queryClient, ws);
			void queryClient.invalidateQueries({ queryKey: workspacesQueryKey });
			onCreated(ws.id);
		} catch (err) {
			if (sent !== selection.current) {
				setError("The workspace was not created. Check the values, then try again.");
				return;
			}
			if (err instanceof ApiError && err.validations.length > 0) {
				// coderd names a parameter's error by the parameter's name, and a
				// template can have a parameter called "name". Parameter errors
				// come with "Unable to validate parameter(s)"; only other
				// responses describe the workspace name.
				const forParameters = /^Unable to validate parameter/.test(err.message);
				// Workspace tag and preset errors name tags and presets, not
				// fields of this form: they show in the message below.
				const forTemplate = /^Unable to (parse workspace tags|validate presets)/.test(err.message);
				const name = forParameters || forTemplate ? undefined : err.validations.find((v) => v.field === "name");
				if (name) setNameError(name.detail);
				if (!forTemplate) {
					setErrors(
						redact(
							Object.fromEntries(
								err.validations
									.filter((v) => forParameters || v.field !== "name")
									.map((v) => [v.field, v.detail]),
							),
						),
					);
				}
			}
			const tagDetails =
				err instanceof ApiError && /^Unable to (parse workspace tags|validate presets)/.test(err.message)
					? err.validations.map((v) => `${v.field}: ${v.detail}`)
					: [];
			setError(
				err instanceof Error
					? [err.message, ...tagDetails].join(" ")
					: "The workspace was not created.",
			);
		} finally {
			setBusy(false);
		}
	};

	return (
		<>
			<Text style={formStyles.section}>Name</Text>
			<TextInput
				style={formStyles.input}
				value={name}
				onChangeText={(t) => {
					selection.current += 1;
					setName(t);
					setNameError(null);
				}}
				autoCapitalize="none"
				autoCorrect={false}
				accessibilityLabel="Workspace name"
			/>
			{nameError ? <Text style={formStyles.error}>{nameError}</Text> : null}

			{presets.length > 0 ? (
				<>
					<Text style={formStyles.section}>Preset</Text>
					<Choice label="None" selected={!preset} onPress={() => choosePreset(null)} />
					{presets.map((p) => (
						<Choice
							key={p.ID}
							label={p.Name}
							detail={p.Description || undefined}
							selected={preset?.ID === p.ID}
							onPress={() => choosePreset(p.ID)}
						/>
					))}
				</>
			) : null}

			{parameters.length > 0 ? (
				<>
					<Text style={formStyles.section}>Parameters</Text>
					<ParameterForm
						parameters={parameters}
						values={values}
						// Redacted again here: masking can change after an error
						// was saved.
						errors={redact({ ...shownServerErrors, ...errors })}
						locked={locked}
						normalize={dynamic}
						onChange={(n, v) => {
							selection.current += 1;
							setEdited((prev) => ({ ...prev, [n]: v }));
							const isText = (parameters.find((p) => p.name === n)?.options.length ?? 0) === 0;
							setCleared((prev) => {
								const next = new Set(prev);
								if (v === "" && isText) next.add(n);
								else next.delete(n);
								return next;
							});
							setErrors((prev) => {
								const { [n]: _removed, ...rest } = prev;
								return rest;
							});
						}}
					/>
				</>
			) : null}
			{evaluationErrors.length > 0 && !error ? (
				<Text style={styles.error}>{evaluationErrors.join(" ")}</Text>
			) : null}
			{error ? <Text style={styles.error}>{error}</Text> : null}
			<Pressable
				onPress={() => void submit()}
				disabled={busy || evaluating}
				style={({ pressed }) => [styles.primary, (pressed || busy || evaluating) && styles.primaryPressed]}
				accessibilityRole="button"
				accessibilityState={{ disabled: busy || evaluating, busy: busy || evaluating }}
			>
				{busy || evaluating ? (
					<ActivityIndicator color="#fff" />
				) : (
					<Text style={styles.primaryText}>Create workspace</Text>
				)}
			</Pressable>
		</>
	);
}

/** A sheet to create a workspace: pick a template, then name and parameters. */
export function CreateWorkspaceSheet({ visible, onClose }: { visible: boolean; onClose: () => void }) {
	const { openWorkspace } = useSplit();
	const [template, setTemplate] = useState<Template | null>(null);
	const sheetInsets = useSheetInsets();

	const close = () => {
		setTemplate(null);
		onClose();
	};

	return (
		<Modal visible={visible} animationType="slide" presentationStyle="pageSheet" onRequestClose={close}>
			<KeyboardAvoidingView behavior="padding" style={[styles.root, sheetInsets]}>
				<View style={styles.header}>
					<Pressable onPress={template ? () => setTemplate(null) : close} hitSlop={8} accessibilityRole="button">
						<Text style={styles.link}>{template ? "Templates" : "Cancel"}</Text>
					</Pressable>
					<Text style={styles.title} accessibilityRole="header" numberOfLines={1}>
						{template ? template.display_name || template.name : "New workspace"}
					</Text>
					<View style={styles.headerSpacer} />
				</View>
				<ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled" keyboardDismissMode="interactive">
					{template ? (
						<DetailsStep
							key={template.id}
							template={template}
							onCreated={(id) => {
								close();
								openWorkspace(id);
							}}
						/>
					) : (
						<TemplateStep onPick={setTemplate} />
					)}
				</ScrollView>
			</KeyboardAvoidingView>
		</Modal>
	);
}

export const sheetStyles = StyleSheet.create({
	root: { flex: 1, backgroundColor: colors.groupedBackground },
	header: {
		flexDirection: "row",
		alignItems: "center",
		justifyContent: "space-between",
		gap: space.md,
		paddingHorizontal: space.lg,
		paddingVertical: space.md,
		borderBottomWidth: StyleSheet.hairlineWidth,
		borderBottomColor: colors.separator,
		backgroundColor: colors.background,
	},
	headerSpacer: { width: 56 },
	title: { flex: 1, textAlign: "center", fontSize: 17, fontWeight: "600", color: colors.label },
	link: { fontSize: 17, color: colors.tint },
	bold: { fontWeight: "600" },
	content: { padding: space.lg, gap: space.sm, width: "100%", maxWidth: 640, alignSelf: "center" },
	spinner: { marginVertical: space.lg },
	retryBox: { gap: space.sm, alignItems: "flex-start" },
	error: { fontSize: 15, color: colors.danger, marginTop: space.md },
	primary: {
		marginTop: space.xl,
		minHeight: 50,
		borderRadius: 12,
		alignItems: "center",
		justifyContent: "center",
		backgroundColor: colors.tint,
	},
	primaryPressed: { opacity: 0.7 },
	primaryText: { color: "#fff", fontSize: 17, fontWeight: "600" },
});

const styles = sheetStyles;
