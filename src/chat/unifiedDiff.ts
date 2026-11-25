/**
 * Reads git's unified diff text (the chat's PR diff and the workspace's
 * working changes) into files, hunks, and lines, as the web's diff viewer
 * shows them.
 */
import type { DiffLine } from "./harnessTools";

export type FileStatus = "modified" | "added" | "deleted" | "renamed" | "binary";

export interface DiffHunk {
	header: string;
	lines: DiffLine[];
}

export interface DiffFile {
	path: string;
	prevPath?: string;
	status: FileStatus;
	additions: number;
	deletions: number;
	hunks: DiffHunk[];
}

const stripPrefix = (p: string) => p.replace(/^[ab]\//, "");

/** Splits a unified diff into files. Text before the first file is ignored. */
export const parseUnifiedDiff = (text: string): DiffFile[] => {
	const files: DiffFile[] = [];
	let file: DiffFile | null = null;
	let hunk: DiffHunk | null = null;
	for (const raw of text.replace(/\r\n/g, "\n").split("\n")) {
		if (raw.startsWith("diff --git ")) {
			const m = /^diff --git a\/(.+?) b\/(.+)$/.exec(raw);
			file = { path: m ? m[2] : raw.slice(11), status: "modified", additions: 0, deletions: 0, hunks: [] };
			if (m && m[1] !== m[2]) file.prevPath = m[1];
			files.push(file);
			hunk = null;
			continue;
		}
		if (!file) continue;
		if (!hunk) {
			if (raw.startsWith("new file mode")) file.status = "added";
			else if (raw.startsWith("deleted file mode")) file.status = "deleted";
			else if (raw.startsWith("rename from ")) {
				file.status = "renamed";
				file.prevPath = raw.slice(12);
			} else if (raw.startsWith("rename to ")) file.path = raw.slice(10);
			else if (raw.startsWith("Binary files ")) file.status = "binary";
			else if (raw.startsWith("+++ ") && raw !== "+++ /dev/null") file.path = stripPrefix(raw.slice(4));
		}
		if (raw.startsWith("@@")) {
			hunk = { header: raw, lines: [] };
			file.hunks.push(hunk);
			continue;
		}
		if (!hunk) continue;
		if (raw.startsWith("+")) {
			hunk.lines.push({ sign: "+", text: raw.slice(1) });
			file.additions++;
		} else if (raw.startsWith("-")) {
			hunk.lines.push({ sign: "-", text: raw.slice(1) });
			file.deletions++;
		} else if (raw.startsWith(" ")) {
			hunk.lines.push({ sign: " ", text: raw.slice(1) });
		}
		// "\ No newline at end of file" and empty trailing lines are skipped.
	}
	// The web lists each file once.
	const seen = new Set<string>();
	return files.filter((f) => (seen.has(f.path) ? false : (seen.add(f.path), true)));
};

/** Added and removed lines in a diff (the web's countDiffLines). */
export const countDiffLines = (text: string) => {
	let additions = 0;
	let deletions = 0;
	for (const line of text.split("\n")) {
		if (line.startsWith("+") && !line.startsWith("+++")) additions++;
		else if (line.startsWith("-") && !line.startsWith("---")) deletions++;
	}
	return { additions, deletions };
};
