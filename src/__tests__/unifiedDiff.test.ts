import { countDiffLines, parseUnifiedDiff } from "@/chat/unifiedDiff";

const DIFF = `diff --git a/main.go b/main.go
index 1111111..2222222 100644
--- a/main.go
+++ b/main.go
@@ -1,3 +1,3 @@ package main
 package main
-import "os"
+import "fmt"
 func main() {}
diff --git a/new.txt b/new.txt
new file mode 100644
--- /dev/null
+++ b/new.txt
@@ -0,0 +1 @@
+hello
\\ No newline at end of file
diff --git a/old.go b/renamed.go
similarity index 90%
rename from old.go
rename to renamed.go
diff --git a/logo.png b/logo.png
Binary files a/logo.png and b/logo.png differ
`;

describe("parseUnifiedDiff", () => {
	it("reads files, statuses, hunks, and counts", () => {
		const files = parseUnifiedDiff(DIFF);
		expect(files.map((f) => [f.path, f.status, f.additions, f.deletions])).toEqual([
			["main.go", "modified", 1, 1],
			["new.txt", "added", 1, 0],
			["renamed.go", "renamed", 0, 0],
			["logo.png", "binary", 0, 0],
		]);
		expect(files[0].hunks[0].header).toBe("@@ -1,3 +1,3 @@ package main");
		expect(files[0].hunks[0].lines).toEqual([
			{ sign: " ", text: "package main" },
			{ sign: "-", text: 'import "os"' },
			{ sign: "+", text: 'import "fmt"' },
			{ sign: " ", text: "func main() {}" },
		]);
		expect(files[2].prevPath).toBe("old.go");
	});

	it("is empty for empty text", () => {
		expect(parseUnifiedDiff("")).toEqual([]);
	});
});

describe("countDiffLines", () => {
	it("counts added and removed lines without file headers", () => {
		expect(countDiffLines(DIFF)).toEqual({ additions: 2, deletions: 1 });
	});
});
