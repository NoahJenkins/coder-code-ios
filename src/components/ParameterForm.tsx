import { StyleSheet, Switch, Text, TextInput, View } from "react-native";

import { colors, space } from "@/theme";
import {
	type FormParameter,
	goTrue,
	isListParameter,
	isMultiSelect,
	type ParameterValues,
	parseList,
	valueOf,
} from "@/workspace/model";

import { Choice, formStyles } from "./Choice";

function Field({
	param,
	value,
	error,
	locked,
	lockedHint,
	normalize,
	onChange,
}: {
	param: FormParameter;
	value: string;
	error?: string;
	locked: boolean;
	lockedHint: string;
	normalize: boolean;
	onChange: (value: string) => void;
}) {
	const label = param.display_name || param.name;
	const isList = isListParameter(param);
	// A bool with declared options (for example "0" and "1") picks one of
	// them and sends its exact value; a switch would send "true" or "false".
	const isBool = param.type === "bool" && param.options.length === 0;

	let control: React.ReactNode;
	if (isBool) {
		control = (
			<View style={styles.switchRow}>
				{/* Go's true values (1, t, TRUE, ...) show On; a change sends "true" or "false". */}
				<Text style={styles.switchLabel}>{goTrue(value) ? "On" : "Off"}</Text>
				<Switch
					value={goTrue(value)}
					onValueChange={(on) => onChange(on ? "true" : "false")}
					disabled={locked}
					accessibilityLabel={label}
				/>
			</View>
		);
	} else if (param.options.length > 0) {
		// A multi-select picks several options; any other field picks one
		// option, whose value can be a whole list.
		const multiple = isMultiSelect(param);
		const selected = multiple ? parseList(value) : [value];
		control = (
			<View style={styles.choices}>
				{param.options.map((o) => {
					const on = selected.includes(o.value);
					return (
						<Choice
							key={o.value}
							label={o.name || o.value}
							detail={o.description || undefined}
							selected={on}
							multiple={multiple}
							disabled={locked}
							onPress={() => {
								if (!multiple) return onChange(o.value);
								const next = on ? selected.filter((v) => v !== o.value) : [...selected, o.value];
								onChange(JSON.stringify(next));
							}}
						/>
					);
				})}
			</View>
		);
	} else if (isList) {
		// Free-form tags: one value per comma.
		control = (
			<TextInput
				style={[formStyles.input, locked && styles.locked]}
				defaultValue={parseList(value).join(", ")}
				onChangeText={(text) =>
					onChange(
						JSON.stringify(
							(normalize ? nfc(text) : text)
								.split(",")
								.map((t) => t.trim())
								.filter(Boolean),
						),
					)
				}
				placeholder="Values, separated by commas"
				placeholderTextColor={colors.tertiaryLabel}
				editable={!locked}
				autoCapitalize="none"
				autoCorrect={false}
				accessibilityLabel={label}
			/>
		);
	} else {
		const multiline = param.form_type === "textarea";
		control = (
			<TextInput
				style={[formStyles.input, multiline && styles.multiline, locked && styles.locked]}
				value={value}
				// Composed Unicode (NFC), as HCL reads strings: the preview, coderd,
				// and the provider then all see the same text.
				onChangeText={(text) => onChange(normalize ? nfc(text) : text)}
				// A masked default is a secret too; never show it as a hint.
				placeholder={param.mask_input ? undefined : param.default_value || undefined}
				placeholderTextColor={colors.tertiaryLabel}
				keyboardType={param.type === "number" ? "numbers-and-punctuation" : "default"}
				multiline={multiline && !param.mask_input}
				// A masked parameter is a secret: hide it and keep it out of autofill.
				secureTextEntry={param.mask_input}
				textContentType={param.mask_input ? "oneTimeCode" : undefined}
				editable={!locked}
				autoCapitalize="none"
				autoCorrect={false}
				accessibilityLabel={label}
			/>
		);
	}

	return (
		<View style={styles.field}>
			<Text style={styles.label}>
				{label}
				{param.required ? <Text style={styles.required}> *</Text> : null}
			</Text>
			{param.description_plaintext ? (
				<Text style={formStyles.hint}>{param.description_plaintext}</Text>
			) : null}
			{locked ? <Text style={formStyles.hint}>{lockedHint}</Text> : null}
			{param.ephemeral ? <Text style={formStyles.hint}>Used for this build only.</Text> : null}
			{control}
			{error ? <Text style={formStyles.error}>{error}</Text> : null}
		</View>
	);
}

/** Form fields for template build parameters. */
/** NFC form of `text` (unchanged where the engine cannot normalize). */
const nfc = (text: string) => {
	try {
		return text.normalize("NFC");
	} catch {
		return text;
	}
};

export function ParameterForm({
	parameters,
	values,
	errors,
	locked = new Set(),
	lockedHint = "Set by the preset.",
	normalize = false,
	onChange,
}: {
	parameters: readonly FormParameter[];
	values: ParameterValues;
	errors: Record<string, string>;
	/** Names that cannot change here (set by a preset, or immutable). */
	locked?: Set<string>;
	/** Why locked fields cannot change. */
	lockedHint?: string;
	/**
	 * Store typed text in NFC, as HCL reads strings (dynamic templates).
	 * Classic templates keep text exactly as entered.
	 */
	normalize?: boolean;
	onChange: (name: string, value: string) => void;
}) {
	return (
		<View style={styles.root}>
			{parameters.map((p) => (
				<Field
					key={p.name}
					param={p}
					value={valueOf(values, p.name) ?? ""}
					error={valueOf(errors, p.name)}
					locked={locked.has(p.name)}
					lockedHint={lockedHint}
					normalize={normalize}
					onChange={(v) => onChange(p.name, v)}
				/>
			))}
		</View>
	);
}

const styles = StyleSheet.create({
	root: { gap: space.lg },
	field: { gap: space.xs },
	label: { fontSize: 15, fontWeight: "600", color: colors.label },
	required: { color: colors.danger },
	choices: { gap: space.xs },
	locked: { color: colors.secondaryLabel, opacity: 0.6 },
	multiline: { minHeight: 96, textAlignVertical: "top" },
	switchRow: {
		flexDirection: "row",
		alignItems: "center",
		justifyContent: "space-between",
		minHeight: 48,
		paddingHorizontal: space.md,
		borderRadius: 10,
		backgroundColor: colors.card,
	},
	switchLabel: { fontSize: 17, color: colors.label },
});
