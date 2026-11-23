/// <reference types="jest" />
import { re2Match } from "../re2";

// Expected results follow Go's regexp.MatchString.
describe("re2Match", () => {
	const cases: [string, string, boolean][] = [
		// Unanchored search, anchors, and \A \z.
		["abc", "xxabcxx", true],
		["^abc$", "abc", true],
		["^abc$", "abc\n", false],
		["(?i)\\Aeu\\z", "EU", true],
		["(?m)^[a-z]+$", "valid\r!", false],
		["(?m)^[a-z]+$", "1\nok", true],
		// Slug rules with nested groups and alternation.
		["^[a-z]+(-[a-z]+)*$", "my-workspace", true],
		["^[a-z]+(-[a-z]+)*$", "My Workspace", false],
		["^(?:us|eu)-\\d+$", "eu-12", true],
		["^(?:us|eu)-\\d+$", "ap-12", false],
		// "." is one code point and excludes only \n (unless s).
		["^.{2}$", "😀\r", true],
		["^.$", "\n", false],
		["(?s)^.$", "\n", true],
		// POSIX and Unicode classes.
		["^[^[:digit:]]+$", "abc", true],
		["^[^[:digit:]]+$", "a1", false],
		["^[[:alpha:]_]+$", "ab_c", true],
		["^\\p{Greek}+$", "αβ", true],
		["^\\p{Greek}+$", "ab", false],
		["^\\pL+$", "héllo", true],
		// Perl classes are ASCII in RE2.
		["^\\S+$", "a b", true],
		["^\\w+$", "é", false],
		["^\\s$", " ", false],
		// Case folding, also in classes and before negation.
		["(?i)^[a-z]+$", "ABC", true],
		["(?i)^[^a]$", "A", false],
		["(?i:ab)c", "ABc", true],
		["(?i:ab)c", "ABC", false],
		// Counted repetition and literal "{".
		["^a{2,3}$", "aaa", true],
		["^a{2,3}$", "aaaa", false],
		["^a{,3}$", "a{,3}", true],
		// Escapes.
		["^\\Qa.b\\E$", "a.b", true],
		["^\\Qa.b\\E$", "axb", false],
		["^\\x{41}\\x42$", "AB", true],
		["^\\$\\.$", "$.", true],
		// Word boundaries.
		["\\bcat\\b", "a cat!", true],
		["\\bcat\\b", "concat", false],
		// Named groups and empty alternatives.
		["^(?P<x>a|)b$", "b", true],
		["^(?<x>a)b$", "ab", true],
	];
	it.each(cases)("%s on %j is %s", (pattern, value, expected) => {
		expect(re2Match(pattern, value)).toBe(expected);
	});

	it("repeats only the last character of \\Q...\\E", () => {
		expect(re2Match("^\\Qab\\E+$", "abbb")).toBe(true);
		expect(re2Match("^\\Qab\\E+$", "abab")).toBe(false);
	});

	it("reads a zero-padded count as literal text, as Go does", () => {
		expect(re2Match("^worker{02}$", "worker{02}")).toBe(true);
		expect(re2Match("^worker{02}$", "workerr")).toBe(false);
	});

	it("leaves case folding of non-ASCII text to coderd", () => {
		expect(re2Match("(?i)^\u1e9e$", "ß")).toBeNull();
		expect(re2Match("(?i)^[a-z]+$", "ı")).toBeNull();
		expect(re2Match("(?i)^\\P{Lu}$", "a")).toBeNull();
		expect(re2Match("(?i)^[^\\W]+$", "\u212a")).toBeNull();
		// Without folding, non-ASCII text is exact.
		expect(re2Match("^\\p{Greek}+$", "αβ")).toBe(true);
	});

	it("parses long generated patterns quickly", () => {
		const started = Date.now();
		expect(re2Match(`^${"a{1}".repeat(900)}$`, "a".repeat(900))).toBe(true);
		expect(Date.now() - started).toBeLessThan(1_000);
	});

	it("folds POSIX and Perl classes before negating them", () => {
		expect(re2Match("(?i)^[[:^lower:]]+$", "A")).toBe(false);
		expect(re2Match("(?i)^[[:^lower:]]+$", "1")).toBe(true);
		expect(re2Match("(?i)^[\\W]+$", "-")).toBe(true);
		expect(re2Match("(?i)^[^\\W]+$", "K")).toBe(true);
	});

	it("returns null for syntax it does not support", () => {
		expect(re2Match("^a\\Q\\E{2}$", "aa")).toBeNull();
		expect(re2Match("(a)\\1", "aa")).toBeNull();
		expect(re2Match("a**", "a")).toBeNull();
		expect(re2Match("(", "a")).toBeNull();
	});

	it("runs in linear time on patterns that backtrack in JavaScript", () => {
		const started = Date.now();
		expect(re2Match("^(a+)+$", `${"a".repeat(5000)}b`)).toBe(false);
		expect(re2Match("^(a|a)*$", `${"a".repeat(5000)}b`)).toBe(false);
		expect(re2Match(`^${"(a|ab)(c|bcd)".repeat(23)}$`, "abcd".repeat(30))).toBe(false);
		expect(Date.now() - started).toBeLessThan(2_000);
	});
});
