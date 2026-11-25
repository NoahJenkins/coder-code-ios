/** Pure rules of the web UI's Agents → Settings pages, ported for the app. */

// Skills -------------------------------------------------------------------

export const MAX_SKILL_BYTES = 64 * 1024;
export const MAX_PERSONAL_SKILLS = 100;

const bytes = (s: string) => new TextEncoder().encode(s).length;

/** The web's name rule. Null when valid. */
export const skillNameError = (name: string, taken: readonly string[] = []): string | null => {
	if (!name) return "Enter a name.";
	if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(name)) return "Use lowercase letters, numbers, and single hyphens between them.";
	if (bytes(name) > 256) return "The name is too long.";
	if (taken.some((t) => t.toLowerCase() === name.toLowerCase())) return "A skill with this name exists.";
	return null;
};

const oneLine = (s: string) => s.replace(/[\r\n]+/g, " ").trim();

/**
 * The SKILL.md file that the web sends: YAML frontmatter with the name and
 * the description, then the body. Both values are quoted, so YAML cannot
 * read a name such as "123" or "true" as a number or a boolean.
 */
export const skillMarkdown = (name: string, description: string, body: string): string => {
	const lines = ["---", `name: ${JSON.stringify(name.trim())}`];
	const d = oneLine(description);
	if (d) lines.push(`description: ${JSON.stringify(d)}`);
	lines.push("---");
	return `${lines.join("\n")}\n${body.trim()}\n`;
};

/**
 * An edit of an existing SKILL.md: the description and body change, and
 * every other frontmatter field (for example disable-model-invocation)
 * stays. Content without frontmatter is rebuilt.
 */
export const editSkillMarkdown = (existing: string, name: string, description: string, body: string): string => {
	const lines = existing.replace(/^\uFEFF/, "").split("\n");
	const close = lines.findIndex((l, i) => i > 0 && l.trim() === "---");
	if (lines[0]?.trim() !== "---" || close < 0) return skillMarkdown(name, description, body);
	const kept: string[] = [];
	let skipping = false;
	for (const line of lines.slice(1, close)) {
		// A field starts at column 0; its continuation lines are indented.
		if (/^\S/.test(line)) skipping = /^(name|description)\s*:/.test(line);
		if (!skipping) kept.push(line);
	}
	const d = oneLine(description);
	const head = ["---", `name: ${JSON.stringify(name.trim())}`, ...(d ? [`description: ${JSON.stringify(d)}`] : []), ...kept, "---"];
	return `${head.join("\n")}\n${body.trim()}\n`;
};

/** The body of a SKILL.md file: the text after the frontmatter. */
export const skillBody = (content: string): string => {
	const lines = content.replace(/^﻿/, "").split("\n");
	if (lines[0]?.trim() !== "---") return content.trim();
	const close = lines.findIndex((l, i) => i > 0 && l.trim() === "---");
	return close < 0 ? content.trim() : lines.slice(close + 1).join("\n").trim();
};

/** "12.3 KiB of 64 KiB used." */
export const skillSizeText = (content: string) => `${(bytes(content) / 1024).toFixed(1)} KiB of 64 KiB used.`;

export const skillTooLarge = (content: string) => bytes(content) > MAX_SKILL_BYTES;

// Compaction ---------------------------------------------------------------

/** A whole number from 0 to 100, or an error. */
export const parseThreshold = (text: string): { value: number } | { error: string } => {
	const t = text.trim();
	if (!/^\d{1,3}$/.test(t) || Number(t) > 100) return { error: "Enter a whole number from 0 to 100." };
	return { value: Number(t) };
};

/** The effective threshold text: 100 turns compaction off. */
export const thresholdLabel = (percent: number) => (percent >= 100 ? "Off" : `${percent}%`);

/** About when compaction starts, in tokens. */
export const compactsAt = (contextLimit: number, percent: number) =>
	percent >= 100 ? null : Math.round((contextLimit * percent) / 100);
