/**
 * A small RE2 (Go regexp) matcher for parameter validation.
 *
 * coderd validates parameter values with Go's regexp package. JavaScript's
 * RegExp reads some of the same syntax differently and backtracks, so a
 * pattern can take exponential time. This file parses RE2 syntax and runs it
 * as a Thompson NFA (a Pike VM without captures): time is linear in the
 * value length times the pattern size, and the result matches Go's
 * `regexp.MatchString` (an unanchored search).
 *
 * It returns null for syntax it does not support; the caller then leaves
 * the check to the server.
 */

type CharTest = (cp: number) => boolean;

type Node =
	| { t: "char"; test: CharTest }
	| { t: "assert"; kind: "bol" | "eol" | "bot" | "eot" | "wb" | "nwb" }
	| { t: "cat"; items: Node[] }
	| { t: "alt"; items: Node[] }
	| { t: "rep"; node: Node; min: number; max: number };

type Flags = { i: boolean; m: boolean; s: boolean };

class Unsupported extends Error {}

const MAX_REPEAT = 1000;
const MAX_PROGRAM = 20_000;
const MAX_WORK = 5_000_000;

const range = (lo: number, hi: number): CharTest => (cp) => cp >= lo && cp <= hi;
const anyOf =
	(...tests: CharTest[]): CharTest =>
	(cp) =>
		tests.some((t) => t(cp));
const not =
	(test: CharTest): CharTest =>
	(cp) =>
		!test(cp);

const DIGIT = range(0x30, 0x39);
const WORD = anyOf(DIGIT, range(0x41, 0x5a), range(0x61, 0x7a), (cp) => cp === 0x5f);
const SPACE: CharTest = (cp) => cp === 0x09 || cp === 0x0a || cp === 0x0c || cp === 0x0d || cp === 0x20;

const POSIX: Record<string, CharTest> = {
	alnum: anyOf(DIGIT, range(0x41, 0x5a), range(0x61, 0x7a)),
	alpha: anyOf(range(0x41, 0x5a), range(0x61, 0x7a)),
	ascii: range(0x00, 0x7f),
	blank: (cp) => cp === 0x09 || cp === 0x20,
	cntrl: anyOf(range(0x00, 0x1f), (cp) => cp === 0x7f),
	digit: DIGIT,
	graph: range(0x21, 0x7e),
	lower: range(0x61, 0x7a),
	print: range(0x20, 0x7e),
	punct: anyOf(range(0x21, 0x2f), range(0x3a, 0x40), range(0x5b, 0x60), range(0x7b, 0x7e)),
	space: anyOf(range(0x09, 0x0d), (cp) => cp === 0x20),
	upper: range(0x41, 0x5a),
	word: WORD,
	xdigit: anyOf(DIGIT, range(0x41, 0x46), range(0x61, 0x66)),
};

/** A Unicode class (\pL, \p{Greek}) through JavaScript's property escapes. */
const unicodeClass = (name: string): CharTest => {
	for (const source of [`\\p{${name}}`, `\\p{Script=${name}}`]) {
		try {
			const re = new RegExp(`^${source}$`, "u");
			return (cp) => re.test(String.fromCodePoint(cp));
		} catch {
			// Try the next form.
		}
	}
	throw new Unsupported(`\\p{${name}}`);
};

/** ASCII-only case folding; see Parser.foldUsed for non-ASCII text. */
const asciiVariant = (cp: number): number | null => {
	if (cp >= 0x41 && cp <= 0x5a) return cp + 0x20;
	if (cp >= 0x61 && cp <= 0x7a) return cp - 0x20;
	return null;
};

const foldTest =
	(test: CharTest, fold: boolean): CharTest =>
	(cp) => {
		if (test(cp)) return true;
		if (!fold) return false;
		const other = asciiVariant(cp);
		return other !== null && test(other);
	};

const isWord = (cp: number | undefined) => cp !== undefined && WORD(cp);

class Parser {
	private pos = 0;
	private readonly src: number[];
	/**
	 * Case folding with non-ASCII characters needs Go's Unicode simple
	 * folding tables (ß and ẞ, Kelvin sign and k, dotless i, ...). The matcher
	 * folds ASCII only, so it gives up when folding meets non-ASCII text.
	 */
	foldUsed = false;
	nonAscii = false;

	constructor(pattern: string) {
		this.src = [...pattern].map((c) => c.codePointAt(0) as number);
	}

	parse(): Node {
		this.nonAscii = this.src.some((cp) => cp > 0x7f) || /\\[pP]|\\x\{|\\x[89a-fA-F]|\\0/.test(String.fromCodePoint(...this.src));
		const node = this.alternation({ i: false, m: false, s: false });
		if (this.pos < this.src.length) throw new Unsupported("unbalanced )");
		return node;
	}

	private peek(offset = 0): string | undefined {
		const cp = this.src[this.pos + offset];
		return cp === undefined ? undefined : String.fromCodePoint(cp);
	}

	private next(): string {
		const c = this.peek();
		if (c === undefined) throw new Unsupported("unexpected end");
		this.pos++;
		return c;
	}

	private alternation(flags: Flags): Node {
		// Flags set by (?i) inside a group last until the group ends, across
		// alternatives, as in RE2.
		const scoped = { ...flags };
		const items = [this.concat(scoped)];
		while (this.peek() === "|") {
			this.pos++;
			items.push(this.concat(scoped));
		}
		return items.length === 1 ? items[0] : { t: "alt", items };
	}

	private concat(flags: Flags): Node {
		const items: Node[] = [];
		for (;;) {
			const c = this.peek();
			if (c === undefined || c === "|" || c === ")") break;
			if (c === "\\" && this.peek(1) === "Q") {
				// \Q...\E: each character is its own atom, so a repeat after it
				// applies to the last character only, as in Go.
				this.pos += 2;
				const literals: Node[] = [];
				while (this.peek() !== undefined && !(this.peek() === "\\" && this.peek(1) === "E")) {
					const cp = this.next().codePointAt(0) as number;
					literals.push({ t: "char", test: foldTest((x) => x === cp, flags.i) });
				}
				if (this.peek() === "\\") this.pos += 2;
				// An empty quote lets a following repeat apply to the atom
				// before it, with Go's nesting rules: leave that to coderd.
				if (literals.length === 0) throw new Unsupported("empty \\Q\\E");
				const last = literals.pop();
				items.push(...literals);
				if (last) items.push(this.repeat(last));
				continue;
			}
			const atom = this.atom(flags);
			if (atom === null) continue;
			items.push(this.repeat(atom));
		}
		return { t: "cat", items };
	}

	private repeat(atom: Node): Node {
		let node = atom;
		for (;;) {
			const c = this.peek();
			let min: number;
			let max: number;
			if (c === "*") [min, max] = [0, Infinity];
			else if (c === "+") [min, max] = [1, Infinity];
			else if (c === "?") [min, max] = [0, 1];
			else if (c === "{") {
				const counted = this.counted();
				if (!counted) return node;
				[min, max] = counted;
			} else return node;
			if (c !== "{") this.pos++;
			// RE2 rejects a repeat of a repeat such as a** ; Go reports
			// "invalid nested repetition operator".
			if (node.t === "rep" && node !== atom) throw new Unsupported("nested repetition");
			if (this.peek() === "?") this.pos++; // Lazy: same match result.
			if (min > MAX_REPEAT || (max !== Infinity && max > MAX_REPEAT)) throw new Unsupported("repeat count");
			node = { t: "rep", node, min, max };
		}
	}

	/** {n}, {n,}, or {n,m}; anything else is a literal "{" (RE2). */
	private counted(): [number, number] | null {
		// Scans in place (no copy of the rest of the pattern).
		let at = this.pos + 1;
		const digits = () => {
			const start = at;
			while (this.src[at] !== undefined && this.src[at] >= 0x30 && this.src[at] <= 0x39) at++;
			return String.fromCodePoint(...this.src.slice(start, at));
		};
		const lo = digits();
		let hi: string | undefined = lo;
		if (this.src[at] === 0x2c) {
			at++;
			hi = digits();
		}
		if (lo === "" || this.src[at] !== 0x7d) return null;
		// Go reads a count with a leading zero ({02}) as literal text.
		const bad = (n: string) => n.length > 1 && n.startsWith("0");
		if (bad(lo) || (hi !== "" && bad(hi))) return null;
		this.pos = at + 1;
		const min = Number(lo);
		const max = hi === "" ? Infinity : Number(hi);
		if (max < min) throw new Unsupported("bad repeat");
		return [min, max];
	}

	private atom(flags: Flags): Node | null {
		const c = this.next();
		switch (c) {
			case "(":
				return this.group(flags);
			case "[": {
				// Fold case before negating: (?i)[^a] excludes both a and A.
				const { test, negate } = this.charClass(flags.i);
				const folded = foldTest(test, flags.i);
				return { t: "char", test: negate ? not(folded) : folded };
			}
			case ".":
				return { t: "char", test: flags.s ? () => true : (cp) => cp !== 0x0a };
			case "^":
				return { t: "assert", kind: flags.m ? "bol" : "bot" };
			case "$":
				return { t: "assert", kind: flags.m ? "eol" : "eot" };
			case "\\":
				return this.escape(flags);
			case "*":
			case "+":
			case "?":
				throw new Unsupported("missing argument to repetition operator");
			default: {
				const cp = c.codePointAt(0) as number;
				return { t: "char", test: foldTest((x) => x === cp, flags.i) };
			}
		}
	}

	private group(flags: Flags): Node | null {
		if (this.peek() === "?") {
			this.pos++;
			const c = this.peek();
			if (c === "P" || c === "<") {
				// Named group: (?P<name>...) or (?<name>...).
				if (c === "P") this.pos++;
				if (this.next() !== "<") throw new Unsupported("bad named group");
				while (this.next() !== ">") {
					// Skip the name.
				}
				return this.groupBody({ ...flags });
			}
			// Flags: (?flags) or (?flags:...).
			const set = { ...flags };
			let negate = false;
			for (;;) {
				const f = this.next();
				if (f === "-") negate = true;
				else if (f === "i" || f === "m" || f === "s") {
					set[f] = !negate;
					if (f === "i" && !negate) this.foldUsed = true;
				}
				else if (f === "U") {
					// Ungreedy: same match result.
				} else if (f === ")") {
					Object.assign(flags, set);
					return null;
				} else if (f === ":") return this.groupBody(set);
				else throw new Unsupported("bad flag");
			}
		}
		return this.groupBody({ ...flags });
	}

	private groupBody(flags: Flags): Node {
		const node = this.alternation(flags);
		if (this.next() !== ")") throw new Unsupported("missing )");
		return node;
	}

	private escape(flags: Flags): Node {
		const c = this.next();
		const fold = (test: CharTest): Node => ({ t: "char", test: foldTest(test, flags.i) });
		switch (c) {
			case "A":
				return { t: "assert", kind: "bot" };
			case "z":
				return { t: "assert", kind: "eot" };
			case "b":
				return { t: "assert", kind: "wb" };
			case "B":
				return { t: "assert", kind: "nwb" };
			default:
				return fold(this.escapeClass(c));
		}
	}

	/** An escape that stands for characters: inside or outside a class. */
	private escapeClass(c: string): CharTest {
		switch (c) {
			case "d":
				return DIGIT;
			case "D":
				return not(DIGIT);
			case "w":
				return WORD;
			case "W":
				return not(WORD);
			case "s":
				return SPACE;
			case "S":
				return not(SPACE);
			case "p":
			case "P": {
				let name: string;
				if (this.peek() === "{") {
					this.pos++;
					name = "";
					for (let ch = this.next(); ch !== "}"; ch = this.next()) name += ch;
				} else name = this.next();
				let negate = c === "P";
				if (name.startsWith("^")) {
					negate = !negate;
					name = name.slice(1);
				}
				const test = name === "Any" ? () => true : unicodeClass(name);
				return negate ? not(test) : test;
			}
			default: {
				const cp = this.escapeLiteral(c);
				return (x) => x === cp;
			}
		}
	}

	private escapeLiteral(c: string): number {
		const simple: Record<string, number> = { t: 9, n: 10, v: 11, f: 12, r: 13, a: 7 };
		if (c in simple) return simple[c];
		if (c === "x") {
			if (this.peek() === "{") {
				this.pos++;
				let hex = "";
				for (let ch = this.next(); ch !== "}"; ch = this.next()) hex += ch;
				if (!/^[0-9a-fA-F]+$/.test(hex)) throw new Unsupported("bad \\x");
				return Number.parseInt(hex, 16);
			}
			const hex = this.next() + this.next();
			if (!/^[0-9a-fA-F]{2}$/.test(hex)) throw new Unsupported("bad \\x");
			return Number.parseInt(hex, 16);
		}
		if (/^[0-7]$/.test(c)) {
			// RE2 octal: \1 to \7 are backreferences there too (unsupported),
			// \0 starts an octal escape.
			if (c !== "0") throw new Unsupported("backreference");
			let oct = c;
			while (oct.length < 3 && /^[0-7]$/.test(this.peek() ?? "")) oct += this.next();
			return Number.parseInt(oct, 8);
		}
		// Go allows escaping any punctuation character.
		if (/^[!-/:-@[-`{-~]$/.test(c)) return c.codePointAt(0) as number;
		throw new Unsupported(`escape \\${c}`);
	}

	private charClass(fold: boolean): { test: CharTest; negate: boolean } {
		let negate = false;
		if (this.peek() === "^") {
			this.pos++;
			negate = true;
		}
		const tests: CharTest[] = [];
		let first = true;
		for (;;) {
			const c = this.next();
			if (c === "]" && !first) break;
			first = false;
			if (c === "[" && this.peek() === ":") {
				const rest = String.fromCodePoint(...this.src.slice(this.pos, this.pos + 12));
				const m = /^:(\^?)([a-z]+):\]/.exec(rest);
				if (m) {
					const posix = POSIX[m[2]];
					if (!posix) throw new Unsupported("bad POSIX class");
					// Fold before negating, as Go does: (?i)[[:^lower:]] excludes A.
					tests.push(m[1] ? not(foldTest(posix, fold)) : posix);
					this.pos += m[0].length;
					continue;
				}
			}
			let lo: number;
			if (c === "\\") {
				const e = this.next();
				if ("dDwWsSpP".includes(e)) {
					// \D \W \S \P are negations: fold their positive form first.
					const negated = "DWSP".includes(e);
					const positive = negated ? this.escapeClass(e.toLowerCase()) : this.escapeClass(e);
					tests.push(negated ? not(foldTest(positive, fold)) : positive);
					continue;
				}
				lo = this.escapeLiteral(e);
			} else lo = c.codePointAt(0) as number;
			if (this.peek() === "-" && this.peek(1) !== "]" && this.peek(1) !== undefined) {
				this.pos++;
				const d = this.next();
				const hi = d === "\\" ? this.escapeLiteral(this.next()) : (d.codePointAt(0) as number);
				if (hi < lo) throw new Unsupported("bad range");
				tests.push(range(lo, hi));
			} else tests.push((x) => x === lo);
		}
		return { test: anyOf(...tests), negate };
	}
}

type Inst =
	| { op: "char"; test: CharTest; next: number }
	| { op: "split"; a: number; b: number }
	| { op: "jmp"; to: number }
	| { op: "assert"; kind: "bol" | "eol" | "bot" | "eot" | "wb" | "nwb"; next: number }
	| { op: "match" };

/** Compiles the tree to an instruction list; returns the entry point. */
const compile = (root: Node): Inst[] => {
	const prog: Inst[] = [];
	const emit = (inst: Inst) => {
		if (prog.length >= MAX_PROGRAM) throw new Unsupported("pattern too large");
		prog.push(inst);
		return prog.length - 1;
	};
	// Emits `node` so that it continues at the index the caller patches in.
	// Returns the list of instructions whose `next`/`to`/`b` must point on.
	type Patch = { at: number; field: "next" | "to" | "b" | "a" };
	const patch = (list: Patch[], to: number) => {
		for (const p of list) (prog[p.at] as Record<string, unknown>)[p.field] = to;
	};
	const gen = (node: Node): { start: number; out: Patch[] } => {
		switch (node.t) {
			case "char": {
				const at = emit({ op: "char", test: node.test, next: -1 });
				return { start: at, out: [{ at, field: "next" }] };
			}
			case "assert": {
				const at = emit({ op: "assert", kind: node.kind, next: -1 });
				return { start: at, out: [{ at, field: "next" }] };
			}
			case "cat": {
				if (node.items.length === 0) {
					const at = emit({ op: "jmp", to: -1 });
					return { start: at, out: [{ at, field: "to" }] };
				}
				let first: { start: number; out: Patch[] } | null = null;
				let out: Patch[] = [];
				for (const item of node.items) {
					const g = gen(item);
					if (!first) first = g;
					else patch(out, g.start);
					out = g.out;
				}
				return { start: (first as { start: number }).start, out };
			}
			case "alt": {
				const out: Patch[] = [];
				// split a, (split b, (... last))
				let entry = -1;
				let pending: Patch | null = null;
				node.items.forEach((item, index) => {
					if (index < node.items.length - 1) {
						const at = emit({ op: "split", a: -1, b: -1 });
						if (pending) patch([pending], at);
						else entry = at;
						const g = gen(item);
						(prog[at] as { a: number }).a = g.start;
						out.push(...g.out);
						pending = { at, field: "b" };
					} else {
						const g = gen(item);
						if (pending) patch([pending], g.start);
						else entry = g.start;
						out.push(...g.out);
					}
				});
				return { start: entry, out };
			}
			case "rep": {
				const { min, max } = node;
				let start = -1;
				let out: Patch[] = [];
				const chain = (g: { start: number; out: Patch[] }) => {
					if (start === -1) start = g.start;
					else patch(out, g.start);
					out = g.out;
				};
				for (let k = 0; k < min; k++) chain(gen(node.node));
				if (max === Infinity) {
					// L: split body, exit; body -> L
					const loop = emit({ op: "split", a: -1, b: -1 });
					const body = gen(node.node);
					(prog[loop] as { a: number }).a = body.start;
					patch(body.out, loop);
					chain({ start: loop, out: [{ at: loop, field: "b" }] });
				} else {
					// Optional copies: each one may skip to the end.
					const skips: Patch[] = [];
					for (let k = min; k < max; k++) {
						const split = emit({ op: "split", a: -1, b: -1 });
						const body = gen(node.node);
						(prog[split] as { a: number }).a = body.start;
						chain({ start: split, out: body.out });
						skips.push({ at: split, field: "b" });
					}
					out = [...out, ...skips];
				}
				if (start === -1) {
					const at = emit({ op: "jmp", to: -1 });
					return { start: at, out: [{ at, field: "to" }] };
				}
				return { start, out };
			}
		}
	};
	const g = gen(root);
	const match = emit({ op: "match" });
	patch(g.out, match);
	// Entry point first: prepend a jump so index 0 is the start.
	prog.unshift({ op: "jmp", to: g.start + 1 });
	// Shift every target by one for the prepended instruction.
	for (let k = 1; k < prog.length; k++) {
		const inst = prog[k];
		if (inst.op === "char" || inst.op === "assert") inst.next += 1;
		else if (inst.op === "jmp") inst.to += 1;
		else if (inst.op === "split") {
			inst.a += 1;
			inst.b += 1;
		}
	}
	return prog;
};

/** Runs the program over `text` (code points) as an unanchored search. */
const run = (prog: Inst[], text: number[]): boolean => {
	const assertOk = (kind: string, i: number) => {
		const prev = text[i - 1];
		const next = text[i];
		switch (kind) {
			case "bot":
				return i === 0;
			case "eot":
				return i === text.length;
			case "bol":
				return i === 0 || prev === 0x0a;
			case "eol":
				return i === text.length || next === 0x0a;
			case "wb":
				return isWord(prev) !== isWord(next);
			default:
				return isWord(prev) === isWord(next);
		}
	};
	let current: number[] = [];
	let seen = new Uint32Array(prog.length);
	let mark = 1;
	// Adds `pc` and its empty-transition closure at position `i`.
	const add = (list: number[], pc: number, i: number): boolean => {
		const stack = [pc];
		while (stack.length > 0) {
			const at = stack.pop() as number;
			if (seen[at] === mark) continue;
			seen[at] = mark;
			const inst = prog[at];
			switch (inst.op) {
				case "match":
					return true;
				case "jmp":
					stack.push(inst.to);
					break;
				case "split":
					stack.push(inst.b, inst.a);
					break;
				case "assert":
					if (assertOk(inst.kind, i)) stack.push(inst.next);
					break;
				case "char":
					list.push(at);
					break;
			}
		}
		return false;
	};
	for (let i = 0; i <= text.length; i++) {
		// Unanchored: a match may start at every position.
		if (add(current, 0, i)) return true;
		if (i === text.length) break;
		const cp = text[i];
		const next: number[] = [];
		mark++;
		if (mark === 0xffffffff) {
			seen = new Uint32Array(prog.length);
			mark = 1;
		}
		for (const pc of current) {
			const inst = prog[pc] as Extract<Inst, { op: "char" }>;
			if (inst.test(cp) && add(next, inst.next, i + 1)) return true;
		}
		current = next;
	}
	return false;
};

type Compiled = { prog: Inst[]; foldAsciiOnly: boolean };
const cache = new Map<string, Compiled | null>();
const MAX_PATTERN = 4_000;

/**
 * Go's `regexp.MustCompile(pattern).MatchString(value)`, or null when this
 * matcher does not support the pattern (or the check would be too large).
 */
export const re2Match = (pattern: string, value: string): boolean | null => {
	let compiled = cache.get(pattern);
	if (compiled === undefined) {
		compiled = null;
		if (pattern.length <= MAX_PATTERN) {
			try {
				const parser = new Parser(pattern);
				const prog = compile(parser.parse());
				// Folding with non-ASCII pattern text needs Go's tables.
				compiled = parser.foldUsed && parser.nonAscii ? null : { prog, foldAsciiOnly: parser.foldUsed };
			} catch {
				compiled = null;
			}
		}
		if (cache.size > 200) cache.clear();
		cache.set(pattern, compiled);
	}
	if (compiled === null) return null;
	const text = [...value].map((c) => c.codePointAt(0) as number);
	// The same for non-ASCII values under case folding.
	if (compiled.foldAsciiOnly && text.some((cp) => cp > 0x7f)) return null;
	if (compiled.prog.length * (text.length + 1) > MAX_WORK) return null;
	return run(compiled.prog, text);
};
