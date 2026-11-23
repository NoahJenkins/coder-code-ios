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

	it("returns null for syntax it does not support", () => {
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
