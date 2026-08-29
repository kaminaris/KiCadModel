/*
 * `.kicad_dru` custom design-rule file parser — direct port of the
 * outer rule-structure grammar from `pcbnew/drc/drc_rule_parser.cpp`'s
 * `DRC_RULES_PARSER` (confirmed against the real source), producing
 * `DrcRule`/`DrcConstraint` instances (`DrcRule.ts`, already ported
 * this session).
 *
 * This is a standard KiCad S-expression (confirmed against
 * `common/drc_rules.keywords` — the same `T_LEFT`/`T_RIGHT`/keyword-
 * lexer convention every other `.kicad_*` format uses), so it's parsed
 * with the SAME generic tokenizer every other format in this app
 * already uses (`@kicad-io/KicadParser`) rather than a new one — every
 * `.kicad_dru`-specific keyword (`rule`, `constraint`, `min`, `max`,
 * `opt`, `condition`, `severity`, `disallow`, ...) falls back to a
 * generic `KicadElement` node there, which is all this file needs.
 *
 * `(condition "...")` strings are compiled through `DrcConditionExpr.ts`
 * — see that file's own header for what that engine does and doesn't
 * cover (both real fixtures this port was checked against —
 * `apps/kicad/demos/vme-wren/vme-wren.kicad_dru`,
 * `apps/kicad/demos/jetson-agx-thor-baseboard/*.kicad_dru` — have every
 * single rule gated by a condition, so this compile step is what makes
 * loading a `.kicad_dru` file do anything at all, not incidental).
 *
 * Deliberately NOT ported (documented, not silently dropped):
 * - `(constraint assertion "...")`'s own separate per-constraint
 *   condition (`DRC_RULE::m_Test`) — parsed as a raw string on
 *   `DrcConstraint` would need a new field this port doesn't add yet;
 *   an assertion constraint is skipped entirely (not added to the
 *   rule) rather than added with a condition that's silently never
 *   checked.
 * - `assign_component_class`/`ParseComponentClassAssignmentRules` — a
 *   different KiCad feature (component classification), not a DRC
 *   constraint, out of scope for this file.
 * - Deprecated-keyword remapping IS ported (`mechanical_clearance` ->
 *   `physical_clearance`, `mechanical_hole_clearance` ->
 *   `physical_hole_clearance`, `hole` -> `hole_size`) since it's a
 *   trivial lookup and ensures an older real file still parses.
 * - Embedded arithmetic inside a `(min/max/opt EXPR)` value (real KiCad
 *   runs these through its own expression parser too, via
 *   `parseExpression()`/`numeric_evaluator.cpp`) — only a plain
 *   "number + unit suffix" is parsed here; neither real fixture uses
 *   composed arithmetic in a constraint value.
 * - `within_diff_pairs`'s constraint-value sub-option (`SKEW_CONSTRAINT`
 *   only) — parsed as a boolean flag on the constraint the same way
 *   `parseConstraint` does, not deeper than that.
 *
 * Copyright The KiCad Developers, see AUTHORS.txt for contributors.
 * GPL-2.0-or-later.
 */
import { KicadParser } from '@kicad-io/KicadParser';
import type { KicadElement } from '@kicad-io/KicadElement';
import { DrcRule, DrcConstraint, DrcConstraintType, DrcDisallow, DrcConstraintOption } from './DrcRule';
import { parseCondition } from './DrcConditionExpr';
import { LayerSet } from '../LayerSet';
import { allNamedLayerIds, layerNameFromId } from '../layerNames';
import { pcbIuScale, mmToIU } from '../../core/IuScale';

/** Real KiCad's wildcard layer-name matching (`entry.GetText().Matches
 *  (layerName)` in `parseLayer`) — same glob convention as
 *  `DrcConditionExpr.ts`'s string-equality matching. */
function wildMatch(pattern: string, value: string): boolean {
	const escaped = pattern.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.');
	return new RegExp(`^${ escaped }$`, 'i').test(value);
}

/** Port of `parseLayer` (drc_rule_parser.cpp): `outer`/`inner` map to the
 *  external/internal copper masks; anything else is a (possibly
 *  wildcarded) layer name matched against every real layer name. */
function resolveLayerCondition(raw: string): { layerSet: LayerSet; source: string } {
	if (raw === 'outer') return { layerSet: LayerSet.externalCu(), source: raw };
	if (raw === 'inner') return { layerSet: LayerSet.internalCu(), source: raw };
	const matched = allNamedLayerIds().filter(id => wildMatch(raw, layerNameFromId(id)));
	return { layerSet: LayerSet.fromList(matched), source: raw };
}

/** Real KiCad's unit suffixes for a DRC constraint value
 *  (`parseValueWithUnits`'s `EDA_UNITS` set, the subset actually used in
 *  practice — mm/mil/in/um). A bare number with no suffix is taken as
 *  already being in mm (this port's own internal working unit for
 *  constraint authoring) for a genuinely unitless constraint type
 *  (via_count, track_angle, min_resolved_spokes, via_dangling,
 *  bridged_mask — `parseConstraint`'s own `unitless` list), or as mm
 *  otherwise if a file omits the suffix it should have had — never
 *  thrown away as unparseable. */
function parseValueMm(raw: string): number | null {
	const match = /^(-?[0-9]*\.?[0-9]+)\s*(mm|mil|in|um)?$/.exec(raw.trim());
	if (!match) return null;
	const num = parseFloat(match[1]!);
	switch (match[2]) {
		case 'mil': return num * 0.0254;
		case 'in': return num * 25.4;
		case 'um': return num * 0.001;
		case 'mm':
		default:
			return num;
	}
}

/** Strips a `#`-to-end-of-line comment, respecting quoted strings (a
 *  `#` inside `"..."` is real content, not a comment start) — a plain
 *  character scan since this needs to run BEFORE tokenizing. */
function stripLineComments(text: string): string {
	let out = '';
	let inString = false;
	for (let i = 0; i < text.length; i++) {
		const ch = text[i]!;
		if (ch === '"' && text[i - 1] !== '\\') inString = !inString;
		if (ch === '#' && !inString) {
			while (i < text.length && text[i] !== '\n') i++;
			out += '\n';
			continue;
		}
		out += ch;
	}
	return out;
}

function attrString(el: KicadElement, index = 0): string {
	const v = el.attributes[index]?.value;
	return v === undefined ? '' : String(v);
}

const DEPRECATED_CONSTRAINT_NAMES: Record<string, string> = {
	mechanical_clearance: 'physical_clearance',
	mechanical_hole_clearance: 'physical_hole_clearance',
	hole: 'hole_size',
};

/** Port of `parseConstraint`'s constraint-type keyword table
 *  (drc_rule_parser.cpp), confirmed field-for-field against
 *  `DrcConstraintType` (`DrcRule.ts`, already a complete 1:1 port of
 *  the real enum — every keyword here has a matching enum member). */
const CONSTRAINT_TYPE_BY_KEYWORD: Record<string, DrcConstraintType> = {
	assertion: DrcConstraintType.ASSERTION_CONSTRAINT,
	clearance: DrcConstraintType.CLEARANCE_CONSTRAINT,
	creepage: DrcConstraintType.CREEPAGE_CONSTRAINT,
	hole_clearance: DrcConstraintType.HOLE_CLEARANCE_CONSTRAINT,
	edge_clearance: DrcConstraintType.EDGE_CLEARANCE_CONSTRAINT,
	hole_size: DrcConstraintType.HOLE_SIZE_CONSTRAINT,
	hole_to_hole: DrcConstraintType.HOLE_TO_HOLE_CONSTRAINT,
	courtyard_clearance: DrcConstraintType.COURTYARD_CLEARANCE_CONSTRAINT,
	silk_clearance: DrcConstraintType.SILK_CLEARANCE_CONSTRAINT,
	text_height: DrcConstraintType.TEXT_HEIGHT_CONSTRAINT,
	text_thickness: DrcConstraintType.TEXT_THICKNESS_CONSTRAINT,
	track_width: DrcConstraintType.TRACK_WIDTH_CONSTRAINT,
	track_angle: DrcConstraintType.TRACK_ANGLE_CONSTRAINT,
	track_segment_length: DrcConstraintType.TRACK_SEGMENT_LENGTH_CONSTRAINT,
	connection_width: DrcConstraintType.CONNECTION_WIDTH_CONSTRAINT,
	annular_width: DrcConstraintType.ANNULAR_WIDTH_CONSTRAINT,
	via_diameter: DrcConstraintType.VIA_DIAMETER_CONSTRAINT,
	via_dangling: DrcConstraintType.VIA_DANGLING_CONSTRAINT,
	zone_connection: DrcConstraintType.ZONE_CONNECTION_CONSTRAINT,
	thermal_relief_gap: DrcConstraintType.THERMAL_RELIEF_GAP_CONSTRAINT,
	thermal_spoke_width: DrcConstraintType.THERMAL_SPOKE_WIDTH_CONSTRAINT,
	min_resolved_spokes: DrcConstraintType.MIN_RESOLVED_SPOKES_CONSTRAINT,
	solder_mask_expansion: DrcConstraintType.SOLDER_MASK_EXPANSION_CONSTRAINT,
	solder_mask_sliver: DrcConstraintType.SOLDER_MASK_SLIVER_CONSTRAINT,
	solder_paste_abs_margin: DrcConstraintType.SOLDER_PASTE_ABS_MARGIN_CONSTRAINT,
	solder_paste_rel_margin: DrcConstraintType.SOLDER_PASTE_REL_MARGIN_CONSTRAINT,
	disallow: DrcConstraintType.DISALLOW_CONSTRAINT,
	length: DrcConstraintType.LENGTH_CONSTRAINT,
	net_chain_length: DrcConstraintType.NET_CHAIN_LENGTH_CONSTRAINT,
	stub_length: DrcConstraintType.NET_CHAIN_STUB_LENGTH_CONSTRAINT,
	return_path: DrcConstraintType.NET_CHAIN_RETURN_PATH_CONSTRAINT,
	skew: DrcConstraintType.SKEW_CONSTRAINT,
	via_count: DrcConstraintType.VIA_COUNT_CONSTRAINT,
	diff_pair_gap: DrcConstraintType.DIFF_PAIR_GAP_CONSTRAINT,
	diff_pair_uncoupled: DrcConstraintType.MAX_UNCOUPLED_CONSTRAINT,
	physical_clearance: DrcConstraintType.PHYSICAL_CLEARANCE_CONSTRAINT,
	physical_hole_clearance: DrcConstraintType.PHYSICAL_HOLE_CLEARANCE_CONSTRAINT,
	bridged_mask: DrcConstraintType.BRIDGED_MASK_CONSTRAINT,
};

const UNITLESS_CONSTRAINT_TYPES = new Set<DrcConstraintType>([
	DrcConstraintType.VIA_COUNT_CONSTRAINT,
	DrcConstraintType.MIN_RESOLVED_SPOKES_CONSTRAINT,
	DrcConstraintType.TRACK_ANGLE_CONSTRAINT,
	DrcConstraintType.VIA_DANGLING_CONSTRAINT,
	DrcConstraintType.BRIDGED_MASK_CONSTRAINT,
]);

const DISALLOW_FLAG_BY_KEYWORD: Record<string, number> = {
	track: DrcDisallow.TRACKS,
	via: DrcDisallow.THROUGH_VIAS | DrcDisallow.BLIND_VIAS | DrcDisallow.BURIED_VIAS,
	through_via: DrcDisallow.THROUGH_VIAS,
	blind_via: DrcDisallow.BLIND_VIAS,
	buried_via: DrcDisallow.BURIED_VIAS,
	micro_via: DrcDisallow.MICRO_VIAS,
	pad: DrcDisallow.PADS,
	zone: DrcDisallow.ZONES,
	text: DrcDisallow.TEXTS,
	graphic: DrcDisallow.GRAPHICS,
	hole: DrcDisallow.HOLES,
	footprint: DrcDisallow.FOOTPRINTS,
};

function convertConstraint(el: KicadElement, rule: DrcRule): void {
	const keywordRaw = el.name === 'constraint' ? attrString(el, 0) : el.name;
	const keyword = DEPRECATED_CONSTRAINT_NAMES[keywordRaw] ?? keywordRaw;
	const type = CONSTRAINT_TYPE_BY_KEYWORD[keyword];
	if (type === undefined) return;
	// `(constraint assertion "...")`'s own separate condition isn't
	// ported (see file header) — skip the whole constraint rather than
	// add one that's silently never checked.
	if (type === DrcConstraintType.ASSERTION_CONSTRAINT) return;

	const constraint = new DrcConstraint(type);
	const unitless = UNITLESS_CONSTRAINT_TYPES.has(type);

	// `constraint`'s own first attribute is the keyword; value/min/max/opt
	// live in child elements (or, for `disallow`, as sibling attributes).
	if (type === DrcConstraintType.DISALLOW_CONSTRAINT) {
		for (let i = 1; i < el.attributes.length; i++) {
			const flag = DISALLOW_FLAG_BY_KEYWORD[String(el.attributes[i]!.value)];
			if (flag) constraint.disallowFlags |= flag;
		}
	}

	for (const child of el.children) {
		if (child.name === 'within_diff_pairs') {
			constraint.setOption(DrcConstraintOption.SKEW_WITHIN_DIFF_PAIRS);
			continue;
		}
		if (child.name !== 'min' && child.name !== 'max' && child.name !== 'opt') continue;
		const raw = attrString(child, 0);
		const mmValue = parseValueMm(raw);
		if (mmValue === null) continue;
		const value = unitless ? mmValue : mmToIU(pcbIuScale, mmValue);
		if (child.name === 'min') constraint.value.setMin(value);
		else if (child.name === 'max') constraint.value.setMax(value);
		else constraint.value.setOpt(value);
	}

	rule.addConstraint(constraint);
}

function convertRule(el: KicadElement): DrcRule {
	const rule = new DrcRule(attrString(el, 0));
	for (const child of el.children) {
		if (child.name === 'constraint') {
			convertConstraint(child, rule);
		}
		else if (child.name === 'condition') {
			const expr = attrString(child, 0);
			rule.conditionExpression = expr || null;
			// Compiling eagerly (rather than lazily on first eval) surfaces
			// a malformed condition once, at load time, matching real
			// KiCad's own Compile()-at-parse-time behavior.
			parseCondition(expr);
		}
		else if (child.name === 'layer') {
			const { layerSet, source } = resolveLayerCondition(attrString(child, 0));
			rule.layerCondition = layerSet;
			rule.layerSource = source;
		}
		else if (child.name === 'severity') {
			const sev = attrString(child, 0);
			rule.severity = sev === 'error' || sev === 'warning' || sev === 'ignore' ? sev : 'undefined';
		}
	}
	return rule;
}

/** Parses `.kicad_dru` text into `DrcRule[]` — direct port of
 *  `DRC_RULES_PARSER::Parse`'s top-level loop (drc_rule_parser.cpp):
 *  a `(version N)` statement followed by any number of `(rule ...)`
 *  blocks. Malformed input degrades gracefully (skips what it can't
 *  parse) rather than throwing, matching this session's established
 *  "never let a custom-rule file crash DRC" stance. */
export function parseDrcRuleFile(text: string): DrcRule[] {
	// `.kicad_dru` supports `#`-to-end-of-line comments (confirmed
	// against a real fixture, jetson-agx-thor-baseboard.kicad_dru) — a
	// grammar quirk unique to this file's own lexer among every other
	// `.kicad_*` format, none of which have inline comments at all, so
	// `KicadParser`'s generic tokenizer has no concept of them. Stripped
	// here (a `#` inside a quoted string is preserved — the strip only
	// applies outside quotes) rather than taught to the shared tokenizer.
	const withoutComments = stripLineComments(text);
	const parser = new KicadParser();
	const tokens = parser.tokenizeKicad(withoutComments);
	parser.tokens = tokens;
	parser.i = 0;

	const rules: DrcRule[] = [];
	while (parser.i < tokens.length && tokens[parser.i]!.type !== undefined) {
		if (tokens[parser.i]!.type !== 'paren' || tokens[parser.i]!.value !== '(') break;
		const el = parser.parseElement();
		if (el.name === 'rule') {
			rules.push(convertRule(el));
		}
		// `(version N)` and anything else at the top level is otherwise
		// ignored — this port has no version-gate/deprecation-reporting
		// equivalent to refuse a too-new file with.
	}
	return rules;
}
