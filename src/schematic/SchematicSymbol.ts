/*
 * SCH_SYMBOL — port of eeschema/sch_symbol.h (model/file-format state).
 * The symbol instance placed on a schematic sheet. Owns resolved pins (from
 * the referenced LIB_SYMBOL), fields, unit/body-style, a transform, and the
 * per-instance (sheet-path) annotations (SCH_SYMBOL_INSTANCE).
 *
 * Copyright The KiCad Developers, see AUTHORS.txt for contributors.
 * GPL-2.0-or-later.
 */
import { SchematicItem } from './SchematicItem';
import { SCH_SYMBOL_T } from '../core/types';
import { Vec2i } from '../core/Vec2i';
import { Box2i } from '../core/Box2i';
import { LibSymbol } from './LibSymbol';
import { SchPin } from './SchPin';
import { SchField } from './SchText';
import { KicadUuid } from '../core/KicadUuid';

/** Per-sheet-path annotation (SCH_SYMBOL_INSTANCE, sch_sheet_path.h). */
export interface SymbolInstance {
	/** KiCad path (UUID path) for the sheet instance. */
	path: string;
	reference: string;
	unit: number;      // 1-based
	projectName: string;
	dnp: boolean;
	excludedFromBom: boolean;
	excludedFromSim: boolean;
	excludedFromBoard: boolean;
	excludedFromPosFiles: boolean;
}

/** A 2D transform applied to the symbol body (SCH_SYMBOL m_transformation). */
export class SymbolTransform {
	a = 1; b = 0; c = 0; d = 1; // 2x2 matrix (in LIB_SYMBOL order: (a b c d)).
	/** Mirror in x (transform flag). */
	mirrorX = false;
	/** Mirror in y (rare, normalized by KiCad to 180° rotation). */
	mirrorY = false;

	identity(): boolean { return this.a === 1 && this.b === 0 && this.c === 0 && this.d === 1; }
}

/** Rotation in degrees from a SymbolTransform's 2x2 (mirror applied by caller). */
export function transformRotation(t: SymbolTransform): number {
	const rad = Math.atan2(t.c, t.a);
	let deg = (rad * 180) / Math.PI;
	if (deg < 0) deg += 360;
	return deg;
}

/**
 * The symbol placed on a sheet.
 */
export class SchematicSymbol extends SchematicItem {
	/** Library id (e.g. `Device:R`). */
	libId = '';
	/** Resolved library symbol (owned locally or by the sheet's root library). */
	libSymbol: LibSymbol | null = null;
	/** Reference/Value/etc. fields (SCH_SYMBOL::m_fields). */
	fields: SchField[] = [];
	/** Resolved pins (from libSymbol) — SCH_SYMBOL::m_pins. */
	pins: SchPin[] = [];
	/** Transform (rotation/mirror) of the symbol body. */
	transform: SymbolTransform = new SymbolTransform();
	/** Per-sheet-path annotations (reference/unit) — SCH_SYMBOL::m_instances. */
	instances: SymbolInstance[] = [];
	/** Sim/BOM/board/pos exclusions per path (mirror the flags on instance). */
	excludedFromSim = new Map<string, boolean>();

	/** The currently selected unit number (1-based; 0 = all). */
	activeUnit = 1;

	constructor(parent: import('../core/EdaItem').EdaItem | null = null, uuid?: KicadUuid) {
		super(SCH_SYMBOL_T, parent, undefined, 1, 0, uuid);
	}

	getUuid(): string { return this.uuid.asString(); }

	// --- painter-compat accessors (mirrors kicad-io placed symbol) ----------
	getLibId(): string { return this.libId; }
	getOrigin(): { x: number; y: number; rotation: number } {
		return { x: this.pos.x / 1e6, y: this.pos.y / 1e6, rotation: transformRotation(this.transform) };
	}
	getUnitId(): number { return this.activeUnit || (this.instances[0] ? this.instances[0]!.unit : 1); }
	isDnp(): boolean { return this.instances[0]?.dnp ?? false; }
	getVisibleProperties(): Set<string> { return new Set(); }
	getMirror(): 'x' | 'y' | null { return this.transform.mirrorX ? 'x' : this.transform.mirrorY === true ? 'y' : null; }

	/** The reference of the given sheet path (or the first instance's). */
	getReference(path?: string): string {
		const inst = this.instanceFor(path);
		return inst ? inst.reference : '';
	}

	/** The value field text (SCH_SYMBOL::GetValue). */
	getValue(): string {
		const f = this.fields.find(f => f.fieldId === 1 /* VALUE */);
		return f ? f.getText() : '';
	}

	instanceFor(path?: string): SymbolInstance | undefined {
		if (this.instances.length === 0) return undefined;
		if (path) return this.instances.find(i => i.path === path);
		return this.instances[0];
	}

	setInstanceFor(path: string, inst: SymbolInstance): void {
		const i = this.instanceFor(path);
		if (i && i.path === path) {
			Object.assign(i, inst);
		} else {
			this.instances.push({ ...inst, path });
		}
	}

	getField(id: number): SchField | undefined {
		return this.fields.find(f => f.fieldId === id);
	}

	/** AST-shape-compatible property list (SchField already exposes
	 *  propertyName/propertyValue getters) — consumed by
	 *  SchematicPainter.prepareTextVars() to resolve `${REFDES:FIELD}`. */
	getProperties(): SchField[] {
		return this.fields;
	}

	/** Resolve pins from the referenced library symbol (SCH_SYMBOL::UpdatePins). */
	updatePins(): void {
		this.pins = [];
		if (!this.libSymbol) return;
		for (const libPin of this.libSymbol.pins) {
			const p = new SchPin(this, libPin.uuid);
			p.name = libPin.name;
			p.number = libPin.number;
			p.alts = libPin.alts.map(a => ({ ...a }));
			p.orientation = libPin.orientation;
			p.type = libPin.type;
			p.shape = libPin.shape;
			p.length = libPin.length;
			p.nameTextSize = libPin.nameTextSize;
			p.numTextSize = libPin.numTextSize;
			p.hidden = libPin.hidden;
			p.pos = libPin.pos.clone();
			p.unit = libPin.unit;
			p.bodyStyle = libPin.bodyStyle;
			this.pins.push(p);
		}
	}

	/** The pin at a given position (for hit-test / connection). */
	getPinAt(pos: Vec2i): SchPin | undefined {
		return this.pins.find(p => p.pos.equals(pos));
	}

	getBoundingBox(): Box2i {
		const pts: Vec2i[] = [];
		for (const p of this.pins) {
			const b = p.getBoundingBox();
			pts.push(new Vec2i(b.left, b.top), new Vec2i(b.left + b.width, b.top + b.height));
		}
		for (const f of this.fields) {
			if (!f.text.isVisible) continue;
			const b = f.getBoundingBox();
			pts.push(new Vec2i(b.left, b.top), new Vec2i(b.left + b.width, b.top + b.height));
		}
		return Box2i.fromPoints(pts);
	}

	clone(): SchematicSymbol {
		const s = new SchematicSymbol(this.parent, this.uuid);
		s.libId = this.libId;
		s.libSymbol = this.libSymbol;
		s.fields = this.fields.map(f => {
			const n = new SchField(s, f.fieldId, f.uuid);
			n.name = f.name; n.text = f.text; n.pos = f.pos.clone(); n.offset = f.offset.clone();
			return n;
		});
		s.pins = this.pins.map(p => p.clone());
		s.transform = { a: this.transform.a, b: this.transform.b, c: this.transform.c, d: this.transform.d, mirrorX: this.transform.mirrorX };
		s.instances = this.instances.map(i => ({ ...i }));
		s.activeUnit = this.activeUnit;
		s.pos = this.pos.clone();
		return s;
	}
}
