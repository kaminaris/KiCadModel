/**
 * EdaItem — base class for all KiCad significant classes (schematics and
 * boards). TS port of include/eda_item.h.
 *
 * Mirrors the C++ shape: a runtime type (KICAD_T, set once in the constructor),
 * a uuid (m_Uuid), a parent + optional group, an edit/temp flag bitfield, a
 * rollover/force-visible display state, and virtual geometry/hit-test/clone
 * methods that derived classes override.
 *
 * Serialization is deferred to the IO builders/serializers (Phase 2); the
 * protobuf `Serialize()/Deserialize()` of the C++ model is represented by
 * plain-JSON `toJSON()/fromJSON()` stubs kept separate from the S-expr IO.
 */
import { KicadUuid } from './KicadUuid';
import { KicadT, EdaItemFlags as F } from './types';
import { Box2i } from './Box2i';
import { Vec2i } from './Vec2i';

/** InspectResult — KiCad's INSPECT_RESULT (QUIT / CONTINUE). */
export const enum InspectResult {
	QUIT = 0,
	CONTINUE = 1,
}

/** Recursion mode for walking item trees (RECURSE / NO_RECURSE). */
export const enum RecurseMode {
	RECURSE = 0,
	NO_RECURSE = 1,
}

/** Default implementation of Matches/Replace returns false (base has no text). */
export interface SearchData {
	// Minimal stand-in for EDA_SEARCH_DATA — filled in by the text-search phase.
	findString?: string;
}

export abstract class EdaItem {
	readonly type: KicadT;
	// Not `readonly`: BoardBuilder assigns a parsed uuid after construction
	// (KicadUuid.isNil avoids double-assign); KiCad's own KIID is const, but
	// the builder ports override that for file round-trip fidelity.
	uuid: KicadUuid;

	protected flags = 0;
	parent: EdaItem | null = null;
	group: EdaItem | null = null;

	/** @internal  leave these typed public so ViewGetLayers/rollover logic is reachable. */
	m_rolloverPos: Vec2i = new Vec2i();
	m_isRollover = false;
	m_forceVisible = false;

	constructor(type: KicadT, parent: EdaItem | null = null, uuid?: KicadUuid) {
		this.type = type;
		this.parent = parent;
		this.uuid = uuid ?? new KicadUuid();
	}

	// --- flags -------------------------------------------------------------
	isModified(): boolean { return (this.flags & F.IS_CHANGED) !== 0; }
	isNew(): boolean { return (this.flags & F.IS_NEW) !== 0; }
	isMoving(): boolean { return (this.flags & F.IS_MOVING) !== 0; }
	isSelected(): boolean { return (this.flags & F.SELECTED) !== 0; }
	isEntered(): boolean { return (this.flags & F.ENTERED) !== 0; }
	isBrightened(): boolean { return (this.flags & F.BRIGHTENED) !== 0; }
	isDeleted(): boolean { return (this.flags & F.IS_DELETED) !== 0; }
	isRollover(): boolean { return this.m_isRollover; }
	isForceVisible(): boolean { return this.m_forceVisible; }

	setSelected(): void { this.setFlags(F.SELECTED); }
	setBrightened(): void { this.setFlags(F.BRIGHTENED); }
	clearSelected(): void { this.clearFlags(F.SELECTED); }
	clearBrightened(): void { this.clearFlags(F.BRIGHTENED); }
	setForceVisible(v: boolean): void { this.m_forceVisible = v; }
	setRollover(v: boolean, pos: Vec2i): void { this.m_isRollover = v; this.m_rolloverPos = pos; }

	setFlags(mask: number): void { this.flags |= mask; }
	xorFlags(mask: number): void { this.flags ^= mask; }
	clearFlags(mask = 0xffffffff): void { this.flags &= ~mask; }
	getFlags(): number { return this.flags; }
	hasFlag(flag: number): boolean { return (this.flags & flag) === flag; }

	/** KiCad's GetEditFlags (IS_NEW|IS_PASTED|IS_MOVING|IS_BROKEN|IS_CHANGED|STRUCT_DELETED). */
	getEditFlags(): number {
		const mask = F.IS_NEW | F.IS_PASTED | F.IS_MOVING | F.IS_BROKEN | F.IS_CHANGED | F.STRUCT_DELETED;
		return this.flags & mask;
	}
	clearEditFlags(): void { this.clearFlags(this.getEditFlags()); }

	// --- ancestors ---------------------------------------------------------
	getParent(): EdaItem | null { return this.parent; }
	setParent(p: EdaItem | null): void { this.parent = p; }
	getParentGroup(): EdaItem | null { return this.group; }
	setParentGroup(g: EdaItem | null): void { this.group = g; }

	/** Recursively find an ancestor of the given type (KiCad's findParent). */
	protected findParent(type: KicadT): EdaItem | null {
		let p = this.parent;
		while (p) {
			if (p.type === type) return p;
			p = p.parent;
		}
		return null;
	}

	// --- locking -----------------------------------------------------------
	isLocked(): boolean { return false; }
	setLocked(_locked: boolean): void { /* base is never locked */ }

	// --- geometry (derived classes override) --------------------------------
	getBoundingBox(): Box2i {
		// Base behaviour — an empty box. Derived items (pad/track/zone/...) override.
		return new Box2i();
	}

	getPosition(): Vec2i {
		return new Vec2i();
	}

	setPosition(_pos: Vec2i): void {
		// base is movable only in derived classes
	}

	getFocusPosition(): Vec2i {
		return this.getPosition();
	}

	getSortPosition(): Vec2i {
		return this.getPosition();
	}

	// --- hit testing --------------------------------------------------------
	hitTestPoint(pos: Vec2i, accuracy = 0): boolean {
		void pos; void accuracy;
		return false; // derived classes override
	}

	hitTestRect(rect: Box2i, contained: boolean, accuracy = 0): boolean {
		void rect; void contained; void accuracy;
		return false;
	}

	// --- type predicates -----------------------------------------------------
	isType(types: readonly KicadT[]): boolean {
		for (const t of types) {
			if (t === KicadT.SCH_LOCATE_ANY_T || t === this.type) return true;
		}
		return false;
	}

	// --- cloning ------------------------------------------------------------
	/** Create a deep copy with a nil parent and a fresh (or kept) uuid. */
	abstract clone(): EdaItem;

	// --- serialization -------------------------------------------------------
	/** Plain-JSON form (persisted). Derived classes add their fields. */
	toJSON(): Record<string, unknown> {
		return { type: this.type, uuid: this.uuid.asString(), flags: this.flags };
	}
	static fromJSON(_json: Record<string, unknown>): EdaItem {
		throw new Error('fromJSON not implemented on base EdaItem');
	}

	/** KiCad-style operator< — ordering by uuid, then type (for sorting). */
	static compare(a: EdaItem, b: EdaItem): number {
		const sa = a.uuid.asString();
		const sb = b.uuid.asString();
		if (sa < sb) return -1;
		if (sa > sb) return 1;
		return a.type - b.type;
	}

	toString(): string {
		return `EdaItem[${ this.type }]`;
	}
}
