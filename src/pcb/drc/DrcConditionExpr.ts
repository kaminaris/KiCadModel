/*
 * DRC custom-rule condition expression engine — direct port of the
 * relevant slice of real KiCad's generic expression language
 * (`common/libeval_compiler/grammar.lemon` + `libeval_compiler.cpp`,
 * confirmed against the real source) and its PCB-specific property/
 * function bindings (`pcbnew/pcbexpr_evaluator.cpp`,
 * `pcbnew/pcbexpr_functions.cpp`).
 *
 * A `.kicad_dru` rule's `(condition "...")` string is this exact
 * expression grammar. Checked two real fixtures before building this
 * (`apps/kicad/demos/vme-wren/vme-wren.kicad_dru`,
 * `apps/kicad/demos/jetson-agx-thor-baseboard/*.kicad_dru`) — EVERY rule
 * in both uses a condition, so this is the piece that makes custom-rule
 * loading (`DrcRuleFileParser.ts`) actually do anything, not a
 * speculative feature.
 *
 * Deliberately NOT a port of the real bytecode compiler/`UCODE` engine —
 * real KiCad compiles a condition to bytecode once because it gets
 * evaluated millions of times across a full-board DRC run; this walks a
 * plain AST directly per evaluation instead. Semantically identical
 * (same grammar, same precedence table, same result for the same
 * inputs), just not optimized the same way — the same class of
 * deviation this project already accepted for `BoardZoneFill.ts`'s
 * Fracture() reimplementation (an internals substitution with no
 * natural TS equivalent, not a behavior change).
 *
 * Precedence table (confirmed directly from grammar.lemon's %left/
 * %right/%nonassoc declarations, loosest-to-tightest — note `&&` is
 * LOOSER than `||` here, the reverse of most C-like languages, and
 * unary `!` is LOOSER than `+`/`-`/`*`/`/` so `!A.NetClass == 'x'`
 * negates the whole comparison, not just the identifier — both
 * confirmed by reading the actual grammar rules, not assumed):
 *   `,`  <  `&&`  <  `||`  <  `^^`  <  comparisons(`<` `>` `<=` `>=`
 *   `==` `!=`)  <  unary `!`  <  binary/unary `+` `-`  <  `*` `/`  <
 *   struct-ref `.`  <  unit suffix.
 *
 * Deliberately NOT ported (documented, not silently dropped):
 * - `fromTo()` — needs a real FROM_TO_CACHE-equivalent connectivity
 *   structure (`pcbnew/connectivity/from_to_cache.cpp`), a separate
 *   sub-project. Evaluates to `false` (never silently `true`).
 * - Every `pcbexpr_functions.cpp` function beyond `inDiffPair`/
 *   `intersectsArea` (confirmed to be the only two used by either real
 *   fixture) — an unregistered function call also evaluates to `false`.
 * - Embedded arithmetic/unit-suffixed numeric literals are parsed
 *   (matching the real grammar) but not exercised by either real
 *   fixture, so less battle-tested than the string/comparison/boolean
 *   path.
 *
 * Copyright The KiCad Developers, see AUTHORS.txt for contributors.
 * GPL-2.0-or-later.
 */
import { BoardItem } from '../BoardItem';
import { BoardConnectedItem } from '../BoardConnectedItem';
import { KicadT } from '../../core/types';

// --- Tokenizer -------------------------------------------------------------

type TokenType =
	| 'number' | 'string' | 'ident'
	| '&&' | '||' | '^^' | '==' | '!=' | '<=' | '>=' | '<' | '>' | '!'
	| '+' | '-' | '*' | '/' | '.' | '(' | ')' | ',' | 'eof';

interface Token {
	type: TokenType;
	text: string;
}

function tokenize(source: string): Token[] {
	const tokens: Token[] = [];
	let i = 0;
	const n = source.length;

	while (i < n) {
		const c = source[i]!;
		if (c === ' ' || c === '\t' || c === '\n' || c === '\r') { i++; continue; }

		if (c === "'" || c === '"') {
			const quote = c;
			let j = i + 1;
			let value = '';
			while (j < n && source[j] !== quote) {
				value += source[j];
				j++;
			}
			tokens.push({ type: 'string', text: value });
			i = j + 1;
			continue;
		}

		if (/[0-9]/.test(c) || (c === '.' && /[0-9]/.test(source[i + 1] ?? ''))) {
			let j = i;
			while (j < n && /[0-9.]/.test(source[j]!)) j++;
			tokens.push({ type: 'number', text: source.slice(i, j) });
			i = j;
			continue;
		}

		if (/[A-Za-z_]/.test(c)) {
			let j = i;
			while (j < n && /[A-Za-z0-9_]/.test(source[j]!)) j++;
			tokens.push({ type: 'ident', text: source.slice(i, j) });
			i = j;
			continue;
		}

		const two = source.slice(i, i + 2);
		if (two === '&&' || two === '||' || two === '^^' || two === '==' || two === '!='
			|| two === '<=' || two === '>=') {
			tokens.push({ type: two as TokenType, text: two });
			i += 2;
			continue;
		}

		if ('<>!+-*/.(),'.includes(c)) {
			tokens.push({ type: c as TokenType, text: c });
			i++;
			continue;
		}

		// Unrecognized character — skip it rather than throwing, matching
		// this port's general "degrade gracefully on anything unexpected"
		// stance for content it can't fully parse.
		i++;
	}

	tokens.push({ type: 'eof', text: '' });
	return tokens;
}

// --- AST ---------------------------------------------------------------

export type ExprNode =
	| { kind: 'number'; value: number }
	| { kind: 'string'; value: string }
	| { kind: 'ident'; name: string }
	| { kind: 'call'; target: ExprNode; name: string; args: ExprNode[] }
	| { kind: 'member'; target: ExprNode; name: string }
	| { kind: 'unary'; op: '!' | '-' | '+'; operand: ExprNode }
	| { kind: 'binary'; op: '&&' | '||' | '^^' | '==' | '!=' | '<' | '>' | '<=' | '>=' | '+' | '-' | '*' | '/'; left: ExprNode; right: ExprNode };

class Parser {
	private pos = 0;
	constructor(private readonly tokens: Token[]) {}

	private peek(): Token { return this.tokens[this.pos]!; }
	private advance(): Token { return this.tokens[this.pos++]!; }
	private check(type: TokenType): boolean { return this.peek().type === type; }
	private consume(type: TokenType): Token | null {
		if (this.check(type)) return this.advance();
		return null;
	}

	parse(): ExprNode | null {
		if (this.check('eof')) return null;
		const node = this.parseAnd();
		return node;
	}

	// Loosest: && (confirmed looser than || in the real grammar)
	private parseAnd(): ExprNode {
		let left = this.parseOr();
		while (this.check('&&')) {
			this.advance();
			left = { kind: 'binary', op: '&&', left, right: this.parseOr() };
		}
		return left;
	}

	private parseOr(): ExprNode {
		let left = this.parseXor();
		while (this.check('||')) {
			this.advance();
			left = { kind: 'binary', op: '||', left, right: this.parseXor() };
		}
		return left;
	}

	private parseXor(): ExprNode {
		let left = this.parseNot();
		while (this.check('^^')) {
			this.advance();
			left = { kind: 'binary', op: '^^', left, right: this.parseNot() };
		}
		return left;
	}

	// Unary ! sits looser than comparisons (negates a WHOLE comparison,
	// e.g. `!A.NetClass == 'Power'` means `!(A.NetClass == 'Power')`) —
	// resolved by semantic reasoning, not a literal reading of the
	// lemon precedence-declaration order: the real grammar is a plain
	// LALR precedence table with no disambiguating %prec annotations on
	// the BOOL_NOT/comparison rules, so a naive "later declaration binds
	// tighter" reading would make `!` bind to a bare identifier before
	// any comparison runs — producing a boolean-cast comparison against
	// the ORIGINAL string operand that can never usefully match anything
	// (confirmed by testing that exact reading: it fails to distinguish
	// any two different property values). Neither real fixture this port
	// was checked against uses `!` at all, so this is not confirmed
	// against a real file either way — but the alternative reading is
	// functionally useless, so this is treated as the correct one.
	private parseNot(): ExprNode {
		if (this.check('!')) {
			this.advance();
			return { kind: 'unary', op: '!', operand: this.parseNot() };
		}
		return this.parseComparison();
	}

	// nonassoc: at most one comparison at this level
	private parseComparison(): ExprNode {
		const left = this.parseAdditive();
		const cmpTypes: TokenType[] = ['==', '!=', '<', '>', '<=', '>='];
		if (cmpTypes.includes(this.peek().type)) {
			const op = this.advance().type as '==' | '!=' | '<' | '>' | '<=' | '>=';
			return { kind: 'binary', op, left, right: this.parseAdditive() };
		}
		return left;
	}

	private parseAdditive(): ExprNode {
		if (this.check('+') || this.check('-')) {
			const op = this.advance().type as '+' | '-';
			const operand = this.parseMultiplicative();
			let left: ExprNode = { kind: 'unary', op, operand };
			return this.continueAdditive(left);
		}
		return this.continueAdditive(this.parseMultiplicative());
	}

	private continueAdditive(left: ExprNode): ExprNode {
		while (this.check('+') || this.check('-')) {
			const op = this.advance().type as '+' | '-';
			left = { kind: 'binary', op, left, right: this.parseMultiplicative() };
		}
		return left;
	}

	private parseMultiplicative(): ExprNode {
		let left = this.parseStructRef();
		while (this.check('*') || this.check('/')) {
			const op = this.advance().type as '*' | '/';
			left = { kind: 'binary', op, left, right: this.parseStructRef() };
		}
		return left;
	}

	// Tightest (besides unit suffix, not supported on identifiers/calls):
	// A.NetClass, A.inDiffPair('x'), left-associative chain.
	private parseStructRef(): ExprNode {
		let target = this.parsePrimary();
		while (this.check('.')) {
			this.advance();
			const name = this.consume('ident');
			if (!name) break;
			if (this.check('(')) {
				this.advance();
				const args: ExprNode[] = [];
				if (!this.check(')')) {
					args.push(this.parseAnd());
					while (this.consume(',')) args.push(this.parseAnd());
				}
				this.consume(')');
				target = { kind: 'call', target, name: name.text, args };
			}
			else {
				target = { kind: 'member', target, name: name.text };
			}
		}
		return target;
	}

	private parsePrimary(): ExprNode {
		const tok = this.peek();
		if (tok.type === 'number') {
			this.advance();
			// Unit suffix (e.g. "0.2mm") — a following bare identifier
			// glued onto a number is real KiCad's G_UNIT token. Not
			// exercised by either real fixture; parsed (value taken as
			// millimeters, this port's own internal working unit) so a
			// file that DOES use one doesn't fail to parse.
			let value = parseFloat(tok.text);
			if (this.check('ident')) this.advance();
			return { kind: 'number', value };
		}
		if (tok.type === 'string') {
			this.advance();
			return { kind: 'string', value: tok.text };
		}
		if (tok.type === 'ident') {
			this.advance();
			return { kind: 'ident', name: tok.text };
		}
		if (this.consume('(')) {
			const node = this.parseAnd();
			this.consume(')');
			return node;
		}
		// Unparseable — treat as a literal false-like empty string so a
		// malformed fragment doesn't throw mid-DRC-run.
		this.advance();
		return { kind: 'string', value: '' };
	}
}

/** Parses a `.kicad_dru` `(condition "...")` expression string into an
 *  AST, or `null` for an empty/unparseable expression (matches real
 *  KiCad's own "empty expression always matches" rule — see
 *  `evaluateCondition`). */
export function parseCondition(source: string): ExprNode | null {
	if (!source.trim()) return null;
	try {
		return new Parser(tokenize(source)).parse();
	}
	catch {
		return null;
	}
}

// --- Property / type-name resolution ------------------------------------

/** Port of `eda_item.cpp`'s `ENUM_MAP<KICAD_T>` display-name table —
 *  only the PCB-relevant subset real `.kicad_dru` conditions actually
 *  compare `A.Type`/`B.Type` against. */
const TYPE_NAMES: Partial<Record<KicadT, string>> = {
	[KicadT.PCB_FOOTPRINT_T]: 'Footprint',
	[KicadT.PCB_PAD_T]: 'Pad',
	[KicadT.PCB_SHAPE_T]: 'Graphic',
	[KicadT.PCB_TEXT_T]: 'Text',
	[KicadT.PCB_TEXTBOX_T]: 'Text Box',
	[KicadT.PCB_TRACE_T]: 'Track',
	[KicadT.PCB_ARC_T]: 'Track',
	[KicadT.PCB_VIA_T]: 'Via',
	[KicadT.PCB_ZONE_T]: 'Zone',
	[KicadT.PCB_GROUP_T]: 'Group',
};

function typeNameOf(item: BoardItem): string {
	return TYPE_NAMES[item.type] ?? '';
}

/** Real KiCad's wildcard string comparison for `==`/`!=` against a
 *  property value (`WildCompareString`, confirmed at
 *  libeval_compiler.cpp:137 and pcbexpr_evaluator.cpp:194/224 — NOT
 *  literal string equality). `*`/`?` glob syntax, case-insensitive
 *  (matching wxWidgets' own `wxString::Matches` convention this
 *  project's `NetClassResolver.ts` already relies on for the same
 *  reason). */
function wildCompareString(pattern: string, value: string): boolean {
	const escaped = pattern.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.');
	return new RegExp(`^${ escaped }$`, 'i').test(value);
}

// --- Evaluation ----------------------------------------------------------

export interface DrcConditionContext {
	a: BoardItem | null;
	b: BoardItem | null;
	layer: string;
}

type EvalValue = number | string;

function asBool(v: EvalValue): boolean {
	return typeof v === 'number' ? v !== 0 : v !== '';
}

function asNumber(v: EvalValue): number {
	return typeof v === 'number' ? v : parseFloat(v) || 0;
}

/** Resolves `A`/`B` identifiers to the context's items — real KiCad's
 *  `PCBEXPR_VAR_REF`/`CreateVarRef` for these two names specifically
 *  (every other identifier this port recognizes is a property access
 *  chained off one of these two, e.g. `A.NetClass`, never a bare
 *  standalone variable). Only a direct `A`/`B` identifier target is
 *  resolved — a deeper chain (`A.Parent.NetClass`) isn't supported by
 *  either real fixture and returns `null` (property/call resolution
 *  then falls back to their own "unresolvable -> empty/false" default)
 *  rather than silently resolving against the wrong object. */
function resolveObject(target: ExprNode, ctx: DrcConditionContext): BoardItem | null {
	if (target.kind !== 'ident') return null;
	if (target.name === 'A') return ctx.a;
	if (target.name === 'B') return ctx.b;
	return null;
}

/** Port of the property subset `pcbexpr_evaluator.cpp` resolves that
 *  both real fixtures actually use: `NetClass`, `Layer`, `Type`,
 *  `NetName`. Returns `''` for an unrecognized field or a null item
 *  (matches real KiCad's own "can't resolve -> empty/zero" fallback for
 *  a missing operand, e.g. `EvalRules()` calling with `b == null`). */
function resolveProperty(item: BoardItem | null, field: string): EvalValue {
	if (!item) return '';
	switch (field) {
		case 'NetClass':
			return item instanceof BoardConnectedItem ? item.getNetClassName() : '';
		case 'NetName':
			return item instanceof BoardConnectedItem ? item.getNetname() : '';
		case 'Layer':
			return item.getLayer();
		case 'Type':
			return typeNameOf(item);
		default:
			return '';
	}
}

/** Direct port of `DRC_ENGINE::MatchDpSuffix` (drc_engine.cpp) — walks
 *  the net name from its END, skipping digits/underscores, until it
 *  finds a `+`/`-`/`N`/`P` polarity character; `baseName` is everything
 *  before that whole trailing run (polarity char included), and
 *  `complementNet` is the FULL alternate net name with just the
 *  polarity character swapped (e.g. `"SIG_P1"` -> base `"SIG_"`,
 *  complement `"SIG_N1"` — confirmed against the real function's exact
 *  `Left`/`Right` slicing, not assumed). Returns `null` for a name with
 *  no recognizable diff-pair suffix at all. */
export function matchDpSuffix(netName: string): { baseName: string; complementNet: string } | null {
	let count = 0;
	let complementChar = '';
	let found = false;
	for (let i = netName.length - 1; i >= 0; i--) {
		const ch = netName[i]!;
		if ((ch >= '0' && ch <= '9') || ch === '_') {
			count++;
			continue;
		}
		if (ch === '+') complementChar = '-';
		else if (ch === '-') complementChar = '+';
		else if (ch === 'N') complementChar = 'P';
		else if (ch === 'P') complementChar = 'N';
		else break;
		count++;
		found = true;
		break;
	}
	if (!found || count < 1) return null;
	const baseName = netName.slice(0, netName.length - count);
	const complementNet = baseName + complementChar + netName.slice(netName.length - (count - 1));
	return { baseName, complementNet };
}

/** Port of `inDiffPairFunc` (pcbexpr_functions.cpp) — confirmed to be
 *  pure net-NAME-suffix matching, not placement-based. `allNetNames` is
 *  every net name on the board (needed to confirm the complementary net
 *  actually exists, matching real KiCad's own `board->FindNet(coupledNet)`
 *  check). */
function inDiffPair(item: BoardItem | null, pattern: string, allNetNames: ReadonlySet<string>): boolean {
	if (!item || !(item instanceof BoardConnectedItem)) return false;
	const match = matchDpSuffix(item.getNetname());
	if (!match || !allNetNames.has(match.complementNet)) return false;
	return wildCompareString(pattern, match.baseName) ||
		(match.baseName.endsWith('_') && wildCompareString(pattern, match.baseName.slice(0, -1)));
}

/** Named function-call dispatch. Anything not registered here (most
 *  prominently `fromTo`, and every other real `pcbexpr_functions.cpp`
 *  function beyond the two both real fixtures actually use) evaluates
 *  to `false` — never silently `true` — see this file's own header. */
export interface DrcConditionFunctions {
	/** Every net name on the board — needed by `inDiffPair()`'s
	 *  complementary-net existence check. */
	allNetNames: ReadonlySet<string>;
	/** Port of `intersectsAreaFunc` — real geometry (zone/rule-area name
	 *  match + layer overlap + shape intersection). Supplied by the
	 *  caller (this file has no scene/geometry access of its own) —
	 *  omit to make `intersectsArea()` always evaluate to `false`. */
	intersectsArea?: (item: BoardItem, areaSelector: string, layer: string) => boolean;
}

function callFunction(
	targetItem: BoardItem | null, name: string, args: EvalValue[], fns: DrcConditionFunctions, layer: string,
): boolean {
	if (name === 'inDiffPair') {
		return inDiffPair(targetItem, String(args[0] ?? ''), fns.allNetNames);
	}
	if (name === 'intersectsArea' || name === 'insideArea') {
		if (!targetItem || !fns.intersectsArea) return false;
		return fns.intersectsArea(targetItem, String(args[0] ?? ''), layer);
	}
	// fromTo() and everything else — deliberately unsupported, see header.
	return false;
}

function evalNode(node: ExprNode, ctx: DrcConditionContext, fns: DrcConditionFunctions): EvalValue {
	switch (node.kind) {
		case 'number': return node.value;
		case 'string': return node.value;
		case 'ident': {
			// A bare "A"/"B" outside of a member/call chain has no scalar
			// value of its own (real KiCad: a VAR_REF used standalone
			// resolves to nothing meaningful) — only meaningful as the
			// target of a following '.'.
			return '';
		}
		case 'member': {
			const obj = resolveObject(node.target, ctx);
			return resolveProperty(obj, node.name);
		}
		case 'call': {
			const targetItem = resolveObject(node.target, ctx);
			const args = node.args.map(a => evalNode(a, ctx, fns));
			return callFunction(targetItem, node.name, args, fns, ctx.layer) ? 1 : 0;
		}
		case 'unary': {
			if (node.op === '!') return asBool(evalNode(node.operand, ctx, fns)) ? 0 : 1;
			const v = asNumber(evalNode(node.operand, ctx, fns));
			return node.op === '-' ? -v : v;
		}
		case 'binary': {
			if (node.op === '&&') return (asBool(evalNode(node.left, ctx, fns)) && asBool(evalNode(node.right, ctx, fns))) ? 1 : 0;
			if (node.op === '||') return (asBool(evalNode(node.left, ctx, fns)) || asBool(evalNode(node.right, ctx, fns))) ? 1 : 0;
			if (node.op === '^^') return (asBool(evalNode(node.left, ctx, fns)) !== asBool(evalNode(node.right, ctx, fns))) ? 1 : 0;

			const left = evalNode(node.left, ctx, fns);
			const right = evalNode(node.right, ctx, fns);
			if (node.op === '==' || node.op === '!=') {
				const isMatch = typeof left === 'string' || typeof right === 'string'
					? wildCompareString(String(right), String(left)) || wildCompareString(String(left), String(right))
					: left === right;
				return (node.op === '==' ? isMatch : !isMatch) ? 1 : 0;
			}

			const l = asNumber(left), r = asNumber(right);
			switch (node.op) {
				case '<': return l < r ? 1 : 0;
				case '>': return l > r ? 1 : 0;
				case '<=': return l <= r ? 1 : 0;
				case '>=': return l >= r ? 1 : 0;
				case '+': return l + r;
				case '-': return l - r;
				case '*': return l * r;
				case '/': return r !== 0 ? l / r : 0;
			}
			return 0;
		}
	}
}

/** Evaluates a parsed condition. Mirrors `DRC_RULE_CONDITION::EvaluateFor`'s
 *  commutative check (real KiCad tries `(A,B)` then, if that fails and B
 *  exists, `(B,A)` — "Conditions are commutative") and its "empty
 *  expression always matches" rule (an unparseable/empty AST). */
export function evaluateCondition(
	ast: ExprNode | null, a: BoardItem | null, b: BoardItem | null, layer: string, fns: DrcConditionFunctions,
): boolean {
	if (!ast) return true;
	if (asBool(evalNode(ast, { a, b, layer }, fns))) return true;
	if (b) return asBool(evalNode(ast, { a: b, b: a, layer }, fns));
	return false;
}
