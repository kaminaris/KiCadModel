/*
 * DRC_ENGINE — port of the constraint-resolution core from
 * pcbnew/drc/drc_engine.cpp (confirmed against the real source at
 * apps/kicad/pcbnew/drc/drc_engine.cpp, a ~3300-line file; this ports
 * `loadImplicitRules()`'s unconditional board-setup-constraint rules +
 * netclass-clearance map, and `EvalRules()`'s core constraint-merge loop
 * for unconditional rules plus the netclass-clearance fast path — NOT
 * the full engine). See apps/KiOnline/KiCadFidelityPlan.md's DRC entry
 * for the overall porting plan this file is one slice of.
 *
 * Deliberately scoped down from the real engine, each noted at point of
 * use:
 * - `DRC_RULE_CONDITION` (the `libeval_compiler`-based expression
 *   language, e.g. `A.NetClass == 'x'`, `A.Type == 'Via'`) IS now ported
 *   (2026-08-29, `DrcConditionExpr.ts`) for CUSTOM `.kicad_dru` rules
 *   loaded via `initEngine(customRulesText)` — see that file's own
 *   header for its scope (a real but scoped-down subset: `NetClass`/
 *   `Layer`/`Type`/`NetName` properties, `inDiffPair`/`intersectsArea`
 *   functions; `fromTo()` and everything else evaluates to `false`, not
 *   silently `true`). The IMPLICIT rules `loadImplicitRules()` below
 *   constructs are still all unconditional by construction (real
 *   KiCad's own per-netclass track-width/diff-pair rules and the micro-
 *   via/barcode implicit rules, which DO need a condition, aren't
 *   constructed here at all — same reasoning as before: not constructed
 *   with a condition that's silently never matched).
 * - The netclass CLEARANCE fast path IS ported, because real KiCad's own
 *   fast path (drc_engine.cpp ~line 1863) bypasses the condition
 *   evaluator entirely for the common case — it's a direct
 *   netclass-name -> clearance map lookup, not an expression eval. This
 *   is therefore already a faithful port of that specific path, not a
 *   simplification of it.
 * - Local clearance overrides (`GetClearanceOverrides()`), net-tie
 *   zero-clearance, footprint-inheritance fallback (pad ->
 *   parent footprint), the `DIFF_PAIR_GAP_CONSTRAINT`-respects-clearance
 *   recursion, `MAXIMUM_CLEARANCE` clamping, batch evaluation
 *   (`EvalClearanceBatch`), and the own-clearance cache are not ported.
 * - `.kicad_dru` custom-rule STRUCTURE loading (`loadRules()`) IS ported
 *   (2026-08-29, `DrcRuleFileParser.ts`) — pass the file's raw text to
 *   `initEngine()`.
 * - Board-setup-constraint values that real KiCad's own modern file
 *   writer never persists to `.kicad_pcb` (see the new fields' own doc
 *   comments in `BoardDesignSettings.ts`) are read from hardcoded
 *   defaults here too, matching what a project-file-less board gets in
 *   real KiCad itself — not a gap introduced by this port.
 *
 * Copyright The KiCad Developers, see AUTHORS.txt for contributors.
 * GPL-2.0-or-later.
 */
import { Board } from '../Board';
import { pcbIuScale, mmToIU } from '../../core/IuScale';
import { LayerSet } from '../LayerSet';
import { PcbLayerId } from '../../core/types';
import { layerNameFromId } from '../layerNames';
import { isCopperLayer, BoardItem } from '../BoardItem';
import { BoardConnectedItem } from '../BoardConnectedItem';
import { DrcRule, DrcConstraint, DrcConstraintType, DrcImplicitSource } from './DrcRule';
import { parseDrcRuleFile } from './DrcRuleFileParser';
import { parseCondition, evaluateCondition, DrcConditionFunctions } from './DrcConditionExpr';

interface EngineConstraint {
	layerTest: LayerSet;
	constraint: DrcConstraint;
	parentRule: DrcRule;
}

/**
 * Port of the constraint-resolution slice of `DRC_ENGINE` (see file
 * header for exact scope). Construct with a `Board`, call `initEngine()`
 * once (port of `loadImplicitRules()` + `compileRules()`'s unconditional
 * subset), then `evalRules()` per item pair (port of `EvalRules()`'s
 * unconditional-rule + netclass-fast-path subset).
 */
export class DrcEngine {
	private rules: DrcRule[] = [];
	private constraintMap = new Map<DrcConstraintType, EngineConstraint[]>();
	/** Port of `m_netclassClearances` — netclass name -> clearance (IU),
	 *  populated once in `initEngine()` for `evalRules()`'s fast path. */
	private netclassClearances = new Map<string, number>();
	/** Compiled `(condition "...")` ASTs, keyed by rule — compiled once
	 *  in `initEngine()` (matching real KiCad's own `Compile()`-at-parse-
	 *  time behavior) rather than re-parsed on every `evalRules()` call. */
	private conditionAsts = new Map<DrcRule, ReturnType<typeof parseCondition>>();
	/** Every net name on the board — `DrcConditionExpr.ts`'s `inDiffPair()`
	 *  needs the full set to confirm a diff pair's complementary net
	 *  actually exists (real KiCad's own `board->FindNet(coupledNet)`). */
	private allNetNames = new Set<string>();
	/** Port of `m_hasExplicitClearanceRules` — true once any non-implicit
	 *  (custom `.kicad_dru`) rule carries a `CLEARANCE_CONSTRAINT`. Gates
	 *  `evalRules()`'s netclass-clearance fast path exactly like real
	 *  KiCad's own `EvalRules()` does (drc_engine.cpp ~line 1863): a
	 *  custom clearance rule must actually get a chance to run, not be
	 *  silently bypassed by the netclass-only shortcut. */
	private hasExplicitClearanceRules = false;

	constructor(private readonly board: Board) {}

	/** Port of `loadImplicitRules()` (unconditional subset) +
	 *  `loadRules()` (custom `.kicad_dru` rules, if the caller has the
	 *  project's raw file text — real KiCad's own
	 *  `loadImplicitRules(); loadRules(aRulePath); compileRules();` order,
	 *  confirmed against drc_engine.cpp: custom rules load AFTER implicit
	 *  ones, so "later rule wins" already gives them priority with no new
	 *  merge logic needed) + `compileRules()`'s constraint-map bucketing.
	 *  Call once after the board (and its net classes) are fully loaded. */
	initEngine(customRulesText?: string): void {
		this.rules = [];
		this.constraintMap.clear();
		this.netclassClearances.clear();
		this.conditionAsts.clear();
		this.hasExplicitClearanceRules = false;
		this.allNetNames = new Set(this.board.netInfo.all().map(n => n.netName));

		this.loadImplicitRules();
		if (customRulesText) {
			for (const rule of parseDrcRuleFile(customRulesText)) {
				this.addRule(rule);
			}
		}
		this.compileRules();
	}

	private addRule(rule: DrcRule): void {
		this.rules.push(rule);
	}

	private createImplicitRule(name: string, source: DrcImplicitSource): DrcRule {
		const rule = new DrcRule(name);
		rule.setImplicitSource(source);
		this.addRule(rule);
		return rule;
	}

	/** Port of `loadImplicitRules()`'s section 1 ("global defaults") — the
	 *  unconditional board-setup-constraint rules — plus the netclass
	 *  clearance-map population from section 3 ("per-netclass rules").
	 *  Conditional sections (micro-via, barcode, per-netclass track-width/
	 *  diff-pair rules) are NOT ported — see file header. */
	private loadImplicitRules(): void {
		const bds = this.board.designSettings;
		const SOURCE = DrcImplicitSource.BOARD_SETUP_CONSTRAINT;

		let rule = this.createImplicitRule('board setup constraints', SOURCE);
		this.addUnconditional(rule, DrcConstraintType.TRACK_WIDTH_CONSTRAINT, bds.trackMinWidth);
		this.addUnconditional(rule, DrcConstraintType.CONNECTION_WIDTH_CONSTRAINT, bds.minConn);
		this.addUnconditional(rule, DrcConstraintType.HOLE_SIZE_CONSTRAINT, bds.minThroughDrill);
		this.addUnconditional(rule, DrcConstraintType.ANNULAR_WIDTH_CONSTRAINT, bds.viasMinAnnularWidth);
		this.addUnconditional(rule, DrcConstraintType.VIA_DIAMETER_CONSTRAINT, bds.viasMinSize);
		this.addUnconditional(rule, DrcConstraintType.HOLE_TO_HOLE_CONSTRAINT, bds.holeToHoleMin);

		rule = this.createImplicitRule('board setup constraints zone fill strategy', SOURCE);
		this.addUnconditional(rule, DrcConstraintType.MIN_RESOLVED_SPOKES_CONSTRAINT, bds.minResolvedSpokes);

		rule = this.createImplicitRule('board setup constraints silk', SOURCE);
		rule.layerCondition = LayerSet.fromList([PcbLayerId.F_SilkS, PcbLayerId.B_SilkS]);
		this.addUnconditional(rule, DrcConstraintType.SILK_CLEARANCE_CONSTRAINT, bds.silkClearance);

		rule = this.createImplicitRule('board setup constraints silk text height', SOURCE);
		rule.layerCondition = LayerSet.fromList([PcbLayerId.F_SilkS, PcbLayerId.B_SilkS]);
		this.addUnconditional(rule, DrcConstraintType.TEXT_HEIGHT_CONSTRAINT, bds.minSilkTextHeight);

		rule = this.createImplicitRule('board setup constraints silk text thickness', SOURCE);
		rule.layerCondition = LayerSet.fromList([PcbLayerId.F_SilkS, PcbLayerId.B_SilkS]);
		this.addUnconditional(rule, DrcConstraintType.TEXT_THICKNESS_CONSTRAINT, bds.minSilkTextThickness);

		rule = this.createImplicitRule('board setup constraints hole', SOURCE);
		this.addUnconditional(rule, DrcConstraintType.HOLE_CLEARANCE_CONSTRAINT, bds.holeClearance);

		rule = this.createImplicitRule('board setup constraints edge', SOURCE);
		this.addUnconditional(rule, DrcConstraintType.EDGE_CLEARANCE_CONSTRAINT, bds.copperEdgeClearance);

		rule = this.createImplicitRule('board setup constraints courtyard', SOURCE);
		this.addUnconditional(rule, DrcConstraintType.COURTYARD_CLEARANCE_CONSTRAINT, 0);

		// Netclass clearance fast-path map (real KiCad populates this
		// alongside constructing the per-netclass DRC_RULE objects in
		// `makeNetclassRules()`; those conditional rules aren't
		// constructed here — see file header — but the map itself is the
		// actual thing `EvalRules()`'s fast path reads).
		//
		// Real KiCad's "Default" netclass always exists (`NETCLASS::
		// NETCLASS()`, common/netclass.cpp) with a real, non-zero default
		// clearance (`DEFAULT_CLEARANCE = 0.2mm`) even on a brand-new
		// project — nets aren't explicitly assigned to it, they just fall
		// back to it. This app has no per-net netclass assignment yet
		// (`NetInfoItem.netClass` is never set anywhere — netclasses live
		// in the `.kicad_pro` project file in modern KiCad, same
		// "moved out of the board file" pattern as bus aliases and the
		// board-setup defaults, and no project-file parser exists here),
		// so every net implicitly falls back to this same 'Default' entry
		// — matching what a project-file-less board gets in real KiCad
		// itself, not a gap this port introduces.
		this.netclassClearances.set('Default', DEFAULT_NETCLASS_CLEARANCE);

		const seen = new Set<string>();
		for (const net of this.board.netInfo.all()) {
			const nc = net.netClass;
			if (!nc || seen.has(nc.name)) continue;
			seen.add(nc.name);
			if (nc.clearance.min > 0) this.netclassClearances.set(nc.name, nc.clearance.min);
		}
	}

	private addUnconditional(rule: DrcRule, type: DrcConstraintType, min: number): void {
		const constraint = new DrcConstraint(type);
		constraint.value.setMin(min);
		rule.addConstraint(constraint);
	}

	/** Port of `compileRules()`'s constraint-map bucketing, plus
	 *  compiling each rule's `(condition "...")` string (if any) through
	 *  `DrcConditionExpr.ts` once up front — real KiCad's own rules
	 *  compile their condition once too (`DRC_RULE_CONDITION::Compile()`,
	 *  called from the parser at load time), not on every evaluation. */
	private compileRules(): void {
		for (const rule of this.rules) {
			if (rule.conditionExpression && !this.conditionAsts.has(rule)) {
				this.conditionAsts.set(rule, parseCondition(rule.conditionExpression));
			}
			for (const constraint of rule.constraints) {
				let bucket = this.constraintMap.get(constraint.type);
				if (!bucket) this.constraintMap.set(constraint.type, bucket = []);
				bucket.push({ layerTest: rule.layerCondition, constraint, parentRule: rule });
				if (constraint.type === DrcConstraintType.CLEARANCE_CONSTRAINT && !rule.isImplicit()) {
					this.hasExplicitClearanceRules = true;
				}
			}
		}
	}

	/**
	 * Port of `EvalRules()` (unconditional-rule + netclass-clearance-
	 * fast-path subset — see file header). Given two board items (`b`
	 * optional, matching real KiCad's own single-item constraint queries
	 * like `TRACK_WIDTH_CONSTRAINT`), a constraint type, and a layer,
	 * returns the resolved `DrcConstraint`.
	 */
	evalRules(type: DrcConstraintType, a: BoardItem | null, b: BoardItem | null, layer: PcbLayerId): DrcConstraint {
		const constraint = new DrcConstraint(type);

		const aIsNonCopper = !!a && !isCopperLayer(a.getLayerId());
		const bIsNonCopper = !!b && !isCopperLayer(b.getLayerId());

		if (type === DrcConstraintType.CLEARANCE_CONSTRAINT && !aIsNonCopper && (!b || !bIsNonCopper)) {
			const ac = a instanceof BoardConnectedItem ? a : null;
			const bc = b instanceof BoardConnectedItem ? b : null;
			const clearance = this.netclassClearance(ac?.getNetCode() ?? -1, bc?.getNetCode() ?? -1);

			if (clearance > 0) {
				// Fast path: no explicit/custom clearance rule exists anywhere
				// on the board, so nothing could ever override this anyway —
				// return immediately (real KiCad's own `!m_hasExplicitClearanceRules`
				// gate, drc_engine.cpp ~line 1863). Otherwise seed it as a
				// baseline and fall through to the bucket loop below, which
				// can still overlay a matching explicit rule's own min on top
				// (`applyConstraint` unconditionally overwrites `setMin` when
				// the matching rule has one) — this is this port's own
				// mechanism for the same outcome real KiCad gets from
				// constructing an actual implicit per-netclass CLEARANCE_
				// CONSTRAINT rule with an `A.hasExactNetclass(...)` condition
				// (`makeNetclassRules()`, drc_engine.cpp ~line 271) — NOT
				// ported as a real conditioned rule (would need a
				// `hasExactNetclass()` function plus per-netclass 'Default'-
				// fallback modeling this port's `NetInfoItem.netClass` doesn't
				// have — see that field's own nullable/no-'Default'-sentinel
				// shape), but produces an identical resolved constraint for
				// every case that matters: netclass clearance applies unless
				// a real matching custom rule overrides it.
				if (!this.hasExplicitClearanceRules) {
					constraint.value.setMin(clearance);
					constraint.implicitMin = true;
					return constraint;
				}
				constraint.value.setMin(clearance);
				constraint.implicitMin = true;
			}
		}

		const bucket = this.constraintMap.get(type);
		if (!bucket) return constraint;

		const conditionFns: DrcConditionFunctions = { allNetNames: this.allNetNames };
		for (const c of bucket) {
			if (!layerMatches(c.layerTest, a, layer)) continue;
			if (c.parentRule.conditionExpression) {
				const ast = this.conditionAsts.get(c.parentRule) ?? null;
				if (!evaluateCondition(ast, a, b, layerNameFromId(layer), conditionFns)) continue;
			}
			applyConstraint(constraint, c);
		}

		return constraint;
	}

	/** Net-code-only extraction of `EvalRules()`'s netclass-clearance fast
	 *  path (drc_engine.cpp ~line 1863) — the same `GetEffectiveNetClass()`
	 *  -> name -> clearance-map lookup, exposed for callers that only have
	 *  net codes (e.g. a painted/rendered item, not a live `BoardItem`)
	 *  rather than a full `BOARD_CONNECTED_ITEM`. Pass `-1` for an
	 *  unconnected side. */
	netclassClearance(netCodeA: number, netCodeB: number): number {
		let clearance = 0;
		if (netCodeA >= 0) clearance = Math.max(clearance, this.netclassClearanceForCode(netCodeA));
		if (netCodeB >= 0) clearance = Math.max(clearance, this.netclassClearanceForCode(netCodeB));
		return clearance;
	}

	private netclassClearanceForCode(netCode: number): number {
		const name = this.board.netInfo.getNetByCode(netCode)?.netClass?.name ?? 'Default';
		return this.netclassClearances.get(name) ?? this.netclassClearances.get('Default') ?? 0;
	}
}

/** `NETCLASS::NETCLASS()`'s `DEFAULT_CLEARANCE` (common/netclass.cpp) —
 *  track-to-track / track-to-pad clearance the real "Default" netclass
 *  always carries, even with no project file loaded. */
const DEFAULT_NETCLASS_CLEARANCE = mmToIU(pcbIuScale, 0.2);

/** Port of the layer-test half of `processConstraint()`'s gate
 *  (drc_engine.cpp ~line 1752): the rule's own layer condition must
 *  include the item's/query's layer, unless the rule's layer condition
 *  is the default "all layers" (matching `DRC_RULE`'s own
 *  `m_LayerCondition = LSET::AllLayersMask()` default — modeled here as
 *  an empty `LayerSet`, since this session's `LayerSet` has no all-mask
 *  sentinel of its own). */
function layerMatches(layerTest: LayerSet, _a: BoardItem | null, layer: PcbLayerId): boolean {
	if (layerTest.isEmpty()) return true;
	return layerTest.contains(layer);
}

/** Port of `EvalRules()`'s `applyConstraint` lambda — a per-field
 *  MinOptMax overlay (each matching rule, in order, overwrites only the
 *  min/opt/max fields IT sets; later matching rules win). */
function applyConstraint(constraint: DrcConstraint, c: EngineConstraint): void {
	if (c.constraint.value.hasMin()) {
		constraint.implicitMin = !!c.parentRule.isImplicit();
		constraint.value.setMin(c.constraint.value.min());
	}
	if (c.constraint.value.hasOpt()) constraint.value.setOpt(c.constraint.value.opt());
	if (c.constraint.value.hasMax()) constraint.value.setMax(c.constraint.value.max());

	constraint.disallowFlags = c.constraint.disallowFlags;
	constraint.zoneConnection = c.constraint.zoneConnection;
	constraint.setParentRule(c.constraint.getParentRule());
	constraint.setOptionsFromOther(c.constraint);
}
