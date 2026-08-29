/*
 * DRC_RULE / DRC_CONSTRAINT / MINOPTMAX — direct port of the core rule/
 * constraint data model from pcbnew/drc/drc_rule.h and
 * libs/core/include/core/minoptmax.h (confirmed against the real source
 * at apps/kicad/pcbnew/drc/drc_rule.{h,cpp} and
 * apps/kicad/libs/core/include/core/minoptmax.h).
 *
 * This is the DATA MODEL only — the structures a rule/constraint is made
 * of. The orchestrator that resolves these into an actual answer for a
 * given item pair (`DRC_ENGINE::EvalRules()`, drc_engine.cpp, ~1200
 * lines) and the expression-language condition matcher
 * (`DRC_RULE_CONDITION`, libeval_compiler) are NOT ported yet — see
 * apps/KiOnline/KiCadFidelityPlan.md's DRC entry for the porting plan
 * this file is the first slice of.
 *
 * Deliberately scoped down from the real classes, each noted at point of
 * use:
 * - `DRC_RULE::AppliesTo()` (a virtual hook only ever overridden by
 *   generated/implicit rules in practice) isn't ported — no implicit-rule
 *   subclassing exists yet since `loadImplicitRules()` itself isn't
 *   ported.
 * - `DRC_RULE::FormatRuleFromProto()`/`ToProto()` (KiCad-API protobuf
 *   marshalling for the IPC API) aren't ported — no IPC API surface
 *   exists in this app.
 * - `m_ImplicitItemId`/`m_ImplicitItem` (back-reference from an implicit
 *   keepout rule to its generating zone, used only by
 *   `DRC_ENGINE::processConstraint()`'s bounding-box pre-filter fast
 *   path) aren't ported yet — no consumer exists until that pre-filter
 *   is ported.
 *
 * Copyright The KiCad Developers, see AUTHORS.txt for contributors.
 * GPL-2.0-or-later.
 */
import { LayerSet } from '../LayerSet';
import { ZONE_CONNECTION } from '../Padstack';

/** Port of `MINOPTMAX<int>` (minoptmax.h) — a nullable min/opt/max triple
 *  used for constraint values (e.g. a track-width constraint's minimum
 *  allowed and "preferred" width). */
export class MinOptMax {
	private isNullFlag = true;
	private minVal = 0;
	private optVal = 0;
	private maxVal = 0;
	private hasMinFlag = false;
	private hasOptFlag = false;
	private hasMaxFlag = false;

	min(): number { return this.hasMinFlag ? this.minVal : 0; }
	max(): number { return this.hasMaxFlag ? this.maxVal : Number.MAX_SAFE_INTEGER; }
	opt(): number { return this.hasOptFlag ? this.optVal : this.min(); }
	pinnedOpt(): number { return Math.max(this.min(), Math.min(this.max(), this.opt())); }

	hasMin(): boolean { return this.hasMinFlag; }
	hasMax(): boolean { return this.hasMaxFlag; }
	hasOpt(): boolean { return this.hasOptFlag; }

	setMin(v: number): void { this.isNullFlag = false; this.minVal = v; this.hasMinFlag = true; }
	setMax(v: number): void { this.isNullFlag = false; this.maxVal = v; this.hasMaxFlag = true; }
	setOpt(v: number): void { this.isNullFlag = false; this.optVal = v; this.hasOptFlag = true; }

	isNull(): boolean { return this.isNullFlag; }

	clone(): MinOptMax {
		const c = new MinOptMax();
		c.isNullFlag = this.isNullFlag;
		c.minVal = this.minVal; c.optVal = this.optVal; c.maxVal = this.maxVal;
		c.hasMinFlag = this.hasMinFlag; c.hasOptFlag = this.hasOptFlag; c.hasMaxFlag = this.hasMaxFlag;
		return c;
	}
}

/** Port of `DRC_CONSTRAINT_T` (drc_rule.h). Numeric order doesn't matter
 *  (unlike `DriverPriority` in the connectivity port) — this is just an
 *  identifier set, real KiCad keys its constraint map by this enum. */
export enum DrcConstraintType {
	NULL_CONSTRAINT = 0,
	CLEARANCE_CONSTRAINT,
	CREEPAGE_CONSTRAINT,
	HOLE_CLEARANCE_CONSTRAINT,
	HOLE_TO_HOLE_CONSTRAINT,
	EDGE_CLEARANCE_CONSTRAINT,
	HOLE_SIZE_CONSTRAINT,
	COURTYARD_CLEARANCE_CONSTRAINT,
	SILK_CLEARANCE_CONSTRAINT,
	TEXT_HEIGHT_CONSTRAINT,
	TEXT_THICKNESS_CONSTRAINT,
	TRACK_WIDTH_CONSTRAINT,
	TRACK_SEGMENT_LENGTH_CONSTRAINT,
	ANNULAR_WIDTH_CONSTRAINT,
	ZONE_CONNECTION_CONSTRAINT,
	THERMAL_RELIEF_GAP_CONSTRAINT,
	THERMAL_SPOKE_WIDTH_CONSTRAINT,
	MIN_RESOLVED_SPOKES_CONSTRAINT,
	SOLDER_MASK_EXPANSION_CONSTRAINT,
	SOLDER_PASTE_ABS_MARGIN_CONSTRAINT,
	SOLDER_PASTE_REL_MARGIN_CONSTRAINT,
	DISALLOW_CONSTRAINT,
	VIA_DIAMETER_CONSTRAINT,
	LENGTH_CONSTRAINT,
	NET_CHAIN_LENGTH_CONSTRAINT,
	NET_CHAIN_STUB_LENGTH_CONSTRAINT,
	NET_CHAIN_RETURN_PATH_CONSTRAINT,
	SKEW_CONSTRAINT,
	DIFF_PAIR_GAP_CONSTRAINT,
	MAX_UNCOUPLED_CONSTRAINT,
	DIFF_PAIR_INTRA_SKEW_CONSTRAINT,
	VIA_COUNT_CONSTRAINT,
	PHYSICAL_CLEARANCE_CONSTRAINT,
	PHYSICAL_HOLE_CLEARANCE_CONSTRAINT,
	ASSERTION_CONSTRAINT,
	CONNECTION_WIDTH_CONSTRAINT,
	TRACK_ANGLE_CONSTRAINT,
	VIA_DANGLING_CONSTRAINT,
	BRIDGED_MASK_CONSTRAINT,
	SOLDER_MASK_SLIVER_CONSTRAINT,
}

/** Port of `DRC_DISALLOW_T` (drc_rule.h) — bit flags for the "disallow"
 *  constraint's item-type mask. */
export enum DrcDisallow {
	THROUGH_VIAS = 1 << 0,
	MICRO_VIAS = 1 << 1,
	BLIND_VIAS = 1 << 2,
	BURIED_VIAS = 1 << 3,
	TRACKS = 1 << 4,
	PADS = 1 << 5,
	ZONES = 1 << 6,
	TEXTS = 1 << 7,
	GRAPHICS = 1 << 8,
	HOLES = 1 << 9,
	FOOTPRINTS = 1 << 10,
}

export const DRC_DISALLOW_VIAS = DrcDisallow.THROUGH_VIAS;
export const DRC_DISALLOW_BB_VIAS = DrcDisallow.BLIND_VIAS | DrcDisallow.BURIED_VIAS;

/** Port of `DRC_IMPLICIT_SOURCE` (drc_rule.h) — which built-in generator
 *  produced a rule that wasn't authored by the user in a `.kicad_dru`
 *  file (`DRC_RULE::IsImplicit()` is `implicitSource !== NONE`). */
export enum DrcImplicitSource {
	NONE,
	BOARD_SETUP_CONSTRAINT,
	BARCODE_DEFAULTS,
	KEEPOUT,
	NET_CLASS,
	TUNING_PROFILE,
}

/** Port of `DRC_CONSTRAINT::OPTIONS` (drc_rule.h). */
export enum DrcConstraintOption {
	SKEW_WITHIN_DIFF_PAIRS,
	SPACE_DOMAIN,
	TIME_DOMAIN,
}

/** Port of `DRC_CONSTRAINT` (drc_rule.h). Real KiCad's `m_Test`
 *  (`DRC_RULE_CONDITION*`, a just-in-time per-constraint condition
 *  distinct from the parent rule's own `m_Condition`) isn't ported —
 *  `DRC_RULE_CONDITION` itself doesn't exist here yet (see file header). */
export class DrcConstraint {
	type: DrcConstraintType;
	value = new MinOptMax();
	disallowFlags = 0;
	zoneConnection: ZONE_CONNECTION = ZONE_CONNECTION.INHERIT;
	implicitMin = false;
	/** Reference layer for NET_CHAIN_RETURN_PATH_CONSTRAINT — empty means
	 *  "no reference layer specified". User-visible layer NAME (not a
	 *  `PcbLayerId`), matching real KiCad's own save/load-stable choice. */
	referenceLayer = '';
	/** Optional reference-zone net name for NET_CHAIN_RETURN_PATH_CONSTRAINT. */
	referenceNet = '';

	private name: string;
	private parentRule: DrcRule | null = null;
	private options = new Set<DrcConstraintOption>();

	constructor(type: DrcConstraintType = DrcConstraintType.NULL_CONSTRAINT, name = '') {
		this.type = type;
		this.name = name;
	}

	isNull(): boolean { return this.type === DrcConstraintType.NULL_CONSTRAINT; }

	setParentRule(rule: DrcRule | null): void { this.parentRule = rule; }
	getParentRule(): DrcRule | null { return this.parentRule; }

	setName(name: string): void { this.name = name; }
	getName(): string {
		if (this.parentRule) {
			return this.parentRule.isImplicit() ? this.parentRule.name : `rule '${ this.parentRule.name }'`;
		}
		return this.name;
	}

	setOption(option: DrcConstraintOption): void { this.options.add(option); }
	clearOption(option: DrcConstraintOption): void { this.options.delete(option); }
	getOption(option: DrcConstraintOption): boolean { return this.options.has(option); }
	setOptionsFromOther(other: DrcConstraint): void { this.options = new Set(other.options); }

	clone(): DrcConstraint {
		const c = new DrcConstraint(this.type, this.name);
		c.value = this.value.clone();
		c.disallowFlags = this.disallowFlags;
		c.zoneConnection = this.zoneConnection;
		c.implicitMin = this.implicitMin;
		c.referenceLayer = this.referenceLayer;
		c.referenceNet = this.referenceNet;
		c.parentRule = this.parentRule;
		c.options = new Set(this.options);
		return c;
	}
}

/** Port of `DRC_RULE` (drc_rule.h/.cpp). A named set of constraints, gated
 *  by an optional layer mask (`m_LayerCondition`) and — once
 *  `DRC_RULE_CONDITION` is ported — an item-matching expression
 *  (`m_Condition`, currently untyped `unknown` as a placeholder for that
 *  future type). */
export class DrcRule {
	unary = false;
	name: string;
	layerSource = '';
	layerCondition: LayerSet = LayerSet.fromList([]);
	/** Placeholder for `DRC_RULE_CONDITION*` — not ported yet (see file
	 *  header). Holds the raw expression string only, for now. */
	conditionExpression: string | null = null;
	constraints: DrcConstraint[] = [];
	severity: 'error' | 'warning' | 'ignore' | 'undefined' = 'undefined';

	private implicitSource: DrcImplicitSource = DrcImplicitSource.NONE;

	constructor(name = '') {
		this.name = name;
	}

	isImplicit(): boolean { return this.implicitSource !== DrcImplicitSource.NONE; }
	setImplicitSource(source: DrcImplicitSource): void { this.implicitSource = source; }
	getImplicitSource(): DrcImplicitSource { return this.implicitSource; }

	addConstraint(constraint: DrcConstraint): void {
		constraint.setParentRule(this);
		this.constraints.push(constraint);
	}

	findConstraint(type: DrcConstraintType): DrcConstraint | undefined {
		return this.constraints.find(c => c.type === type);
	}
}

/** Port of `IsComponentClassSelector()` (drc_rule.cpp) — `${Class:X}`
 *  inside a DRC rule expression is a component-class selector, not a
 *  text variable. */
export function isComponentClassSelector(token: string): boolean {
	return token.toUpperCase().startsWith('CLASS:');
}
