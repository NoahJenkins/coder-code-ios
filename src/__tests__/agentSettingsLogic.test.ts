import {
	compactsAt,
	editSkillMarkdown,
	parseThreshold,
	skillBody,
	skillMarkdown,
	skillNameError,
	skillTooLarge,
	thresholdLabel,
} from "@/settings/agentSettingsLogic";

describe("skills", () => {
	it("checks names as the web does", () => {
		expect(skillNameError("review-db")).toBeNull();
		expect(skillNameError("Review")).not.toBeNull();
		expect(skillNameError("a--b")).not.toBeNull();
		expect(skillNameError("taken", ["TAKEN"])).not.toBeNull();
	});

	it("builds and reads SKILL.md", () => {
		const md = skillMarkdown("review-db", 'Use when "queries" run\nslow', "  Do the thing.\n");
		expect(md).toBe('---\nname: "review-db"\ndescription: "Use when \\"queries\\" run slow"\n---\nDo the thing.\n');
		expect(skillBody(md)).toBe("Do the thing.");
		expect(skillMarkdown("x", "", "b")).toBe('---\nname: "x"\n---\nb\n');
		expect(skillMarkdown("123", "", "b")).toContain('name: "123"');
		expect(skillBody("no frontmatter")).toBe("no frontmatter");
	});

	it("limits the size to 64 KiB", () => {
		expect(skillTooLarge("a".repeat(64 * 1024))).toBe(false);
		expect(skillTooLarge("a".repeat(64 * 1024 + 1))).toBe(true);
	});
});

describe("editSkillMarkdown", () => {
	it("keeps other frontmatter fields", () => {
		const existing = "---\nname: old\ndescription: >\n  long\n  text\ndisable-model-invocation: true\n---\nold body\n";
		expect(editSkillMarkdown(existing, "old", "New", "new body")).toBe(
			'---\nname: "old"\ndescription: "New"\ndisable-model-invocation: true\n---\nnew body\n',
		);
	});
	it("rebuilds content without frontmatter", () => {
		expect(editSkillMarkdown("plain", "x", "", "b")).toBe('---\nname: "x"\n---\nb\n');
	});
});

describe("compaction", () => {
	it("accepts whole numbers from 0 to 100", () => {
		expect(parseThreshold("70")).toEqual({ value: 70 });
		expect(parseThreshold("100")).toEqual({ value: 100 });
		expect(parseThreshold("101")).toHaveProperty("error");
		expect(parseThreshold("7.5")).toHaveProperty("error");
	});
	it("reads 100 as off", () => {
		expect(thresholdLabel(100)).toBe("Off");
		expect(compactsAt(200_000, 100)).toBeNull();
		expect(compactsAt(200_000, 70)).toBe(140_000);
	});
});
