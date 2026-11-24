/// <reference types="jest" />
import type { ChatHarnessConfigOption, OrganizationChatModelsResponse } from "@/api/typesGenerated";

import {
	effortLabel,
	harnessValue,
	harnessValueLabel,
	lastModelLabel,
	modelChoices,
	NIL_UUID,
	offeredHarnessConfig,
	pickEffort,
	pickModel,
} from "../settings";

const catalog = {
	providers: [
		{ id: "p-on", enabled: true, available: true },
		{ id: "p-nokey", enabled: true, available: false },
		{ id: "p-off", enabled: false, available: true },
	],
	models: [
		{ id: "m1", ai_provider_id: "p-on", enabled: true, is_default: false, model: "gpt-x", display_name: "GPT X", reasoning_efforts: ["low", "medium", "high"], model_config: { reasoning_effort: { default: "medium" } } },
		{ id: "m2", ai_provider_id: "p-on", enabled: true, is_default: true, model: "claude-y", display_name: "" },
		{ id: "m3", ai_provider_id: "p-on", enabled: false, is_default: false, model: "disabled", display_name: "" },
		{ id: "m4", ai_provider_id: "p-nokey", enabled: true, is_default: false, model: "needs-key", display_name: "" },
		{ id: "m5", ai_provider_id: "p-off", enabled: true, is_default: false, model: "provider-off", display_name: "" },
	],
	unsupported_providers: [],
} as unknown as OrganizationChatModelsResponse;

describe("model choices", () => {
	it("offers enabled models of available, enabled providers", () => {
		expect(modelChoices(catalog).map((c) => c.id)).toEqual(["m1", "m2"]);
		expect(modelChoices(catalog)[0]).toEqual({
			id: "m1",
			label: "GPT X",
			efforts: ["low", "medium", "high"],
			defaultEffort: "medium",
		});
		expect(modelChoices(catalog)[1].label).toBe("claude-y");
	});

	it("preselects the chat's model, then the default, then the first", () => {
		const choices = modelChoices(catalog);
		expect(pickModel(choices, catalog, "m1")?.id).toBe("m1");
		expect(pickModel(choices, catalog, "m3")?.id).toBe("m2");
		expect(pickModel(choices, catalog, NIL_UUID)?.id).toBe("m2");
		expect(pickModel(choices, undefined)?.id).toBe("m1");
	});

	it("names the model the chat last ran with, as stored", () => {
		const choices = modelChoices(catalog);
		expect(lastModelLabel(catalog, choices, "m1")).toBe("GPT X");
		// Disabled since: the stored model, marked, not a fallback.
		expect(lastModelLabel(catalog, choices, "m3")).toBe("disabled (unavailable)");
		expect(lastModelLabel(catalog, choices, "gone")).toBe("Unavailable model");
		expect(lastModelLabel(catalog, choices, NIL_UUID)).toBeUndefined();
		expect(lastModelLabel(undefined, [], "m1")).toBeUndefined();
	});

	it("picks an effort like the web UI", () => {
		expect(pickEffort("high", ["low", "high"])).toBe("high");
		expect(pickEffort("max", ["low", "high"], "low")).toBe("low");
		expect(pickEffort(undefined, ["low", "high"])).toBe("high");
		expect(pickEffort("low", [])).toBeUndefined();
		expect(effortLabel("xhigh")).toBe("Extra high");
		expect(effortLabel("custom")).toBe("custom");
	});
});

describe("harness config", () => {
	const mode: ChatHarnessConfigOption = {
		id: "mode",
		name: "Mode",
		current_value: "default",
		values: [
			{ id: "default", name: "Default" },
			{ id: "plan", name: "Plan" },
		],
	};
	it("keeps only values the harness offers", () => {
		expect(offeredHarnessConfig([mode], { mode: "plan", gone: "x" })).toEqual({ mode: "plan" });
		expect(offeredHarnessConfig([mode], { mode: "retired" })).toEqual({});
	});

	it("shows the stored value when offered, else the current value", () => {
		expect(harnessValue(mode, { mode: "plan" })).toBe("plan");
		expect(harnessValue(mode, { mode: "retired" })).toBe("default");
		expect(harnessValue(mode, {})).toBe("default");
		expect(harnessValue({ ...mode, id: "constructor" }, {})).toBe("default");
		expect(harnessValueLabel(mode, "plan")).toBe("Plan");
	});
});
