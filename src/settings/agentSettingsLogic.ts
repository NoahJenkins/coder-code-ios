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

/**
 * The SKILL.md file that the web sends: YAML frontmatter with the name and
 * a quoted description, then the body.
 */
export const skillMarkdown = (name: string, description: string, body: string): string => {
	const lines = ["---", `name: ${name.trim()}`];
	const d = description.replace(/[\r\n]+/g, " ").trim();
	if (d) lines.push(`description: ${JSON.stringify(d)}`);
	lines.push("---");
	return `${lines.join("\n")}\n${body.trim()}\n`;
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
