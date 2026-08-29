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
import { SchField } from './SchField';
import { KicadUuid } from '../core/KicadUuid';
import { iuToMM, mmToIU, schIuScale } from '../core/IuScale';
import { FieldT } from './types';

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
	/** AST tag-name compatibility — `KicadRenderSession.mutateSymbolByPaintId()`
	 *  already checks `instanceof KicadElementSymbol || symbol?.name === 'symbol'`
	 *  (written to anticipate exactly this), and `findLibSymbolForInstance()`
	 *  uses the same pattern — see SchShape.name's own doc comment for why
	 *  this identity-field approach beats a hard instanceof check. */
	readonly name = 'symbol';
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
	/** `(convert N)`/`(body_style N)` — which De Morgan/alternate body style
	 *  this placed instance shows (real KiCad's `BODY_STYLE`: BASE=1,
	 *  DEMORGAN=2). Defaults to 1 (BASE), matching `SCH_SYMBOL`'s own C++
	 *  constructor default — confirmed via `apps/kicad/eeschema/sch_symbol.cpp`. */
	activeBodyStyle = 1;

	constructor(parent: import('../core/EdaItem').EdaItem | null = null, uuid?: KicadUuid) {
		super(SCH_SYMBOL_T, parent, undefined, 1, 1, uuid);
	}

	getUuid(): string { return this.uuid.asString(); }

	// --- painter-compat accessors (mirrors kicad-io placed symbol) ----------
	getLibId(): string { return this.libId; }
	// Schematic IU is 1e4/mm (SCH_IU_PER_MM), not the PCB scale (1e6) this
	// hardcoded — every model-path symbol instance's world position (and
	// therefore every one of its pins/body-shapes/field-text, all placed via
	// this origin) rendered 100x too close to the sheet origin. Found via a
	// Phase 0 shadow-render diff: real pin/wire endpoints that should
	// coincide landed nowhere near each other on the model path, producing
	// dozens of spurious "dangling" flags the AST path never showed.
	getOrigin(): { x: number; y: number; rotation: number } {
		return { x: iuToMM(schIuScale, this.pos.x), y: iuToMM(schIuScale, this.pos.y), rotation: transformRotation(this.transform) };
	}
	/** Setter parity for live editing (moveSymbolByRef's `instance.setOrigin(x,y,rotation)`
	 *  call) — mirrors kicad-io's `WithOrigin.setOrigin()` contract exactly:
	 *  rotation is only touched when passed (an omitted 3rd arg must leave an
	 *  already-rotated symbol's rotation untouched, matching the AST behavior
	 *  the same call site already relies on for footprints/vias). Rebuilds
	 *  the 2x2 transform from the angle using the SAME rounding as
	 *  SchematicBuilder.parsePlacedSymbol() (its exact inverse), leaving
	 *  mirrorX/mirrorY untouched — mirror is a separate concern real KiCad
	 *  stores as its own `(mirror x|y)` token, not derived from rotation. */
	setOrigin(x: number, y: number, rotation?: number): void {
		this.pos = new Vec2i(mmToIU(schIuScale, x), mmToIU(schIuScale, y));
		if (rotation !== undefined) {
			const rad = (rotation * Math.PI) / 180;
			this.transform.a = Math.round(Math.cos(rad));
			this.transform.b = Math.round(-Math.sin(rad));
			this.transform.c = Math.round(Math.sin(rad));
			this.transform.d = Math.round(Math.cos(rad));
		}
	}
	getUnitId(): number { return this.activeUnit || (this.instances[0] ? this.instances[0]!.unit : 1); }
	getBodyStyle(): number { return this.activeBodyStyle || 1; }
	isDnp(): boolean { return this.instances[0]?.dnp ?? false; }
	/** Ensures at least one per-sheet-path instance entry exists (a
	 *  successfully-parsed placed symbol always has one; this only guards a
	 *  freshly-constructed-in-memory edge case) — the write target for
	 *  setDnp()/setExcludeFromSim()/etc. below, matching isDnp()'s own
	 *  instances[0] read convention. */
	private ensureInstance(): SymbolInstance {
		if (!this.instances[0]) {
			this.instances.push({
				path: '', reference: '', unit: 1, projectName: '',
				dnp: false, excludedFromBom: false, excludedFromSim: false,
				excludedFromBoard: false, excludedFromPosFiles: false,
			});
		}
		return this.instances[0]!;
	}
	/** Setter parity for live editing (property panel's attribute checkboxes
	 *  — `KicadRenderSession.mutateSymbolByPaintId()`'s actual write path).
	 *  Argument convention matches kicad-io's own setters exactly (same
	 *  value the caller passes either way): setDnp/setExcludeFromSim take
	 *  the flag directly; setInBom/setOnBoard/setInPosFiles take the
	 *  "included" sense (true = normal/included), inverted here into this
	 *  model's `excludedFromXxx` fields. Written onto `instances[0]`
	 *  (real KiCad actually stores these on the symbol element itself, not
	 *  per-instance, but this model already represents them per-instance —
	 *  kept consistent with the existing isDnp()-style getters rather than
	 *  changing that modeling decision as a side effect of this pass). */
	setDnp(value: boolean): void { this.ensureInstance().dnp = value; }
	setExcludeFromSim(value: boolean): void { this.ensureInstance().excludedFromSim = value; }
	setInBom(value: boolean): void { this.ensureInstance().excludedFromBom = !value; }
	setOnBoard(value: boolean): void { this.ensureInstance().excludedFromBoard = !value; }
	setInPosFiles(value: boolean): void { this.ensureInstance().excludedFromPosFiles = !value; }
	/** Setter parity — mirrors kicad-io's `WithProperties.setProperty()`:
	 *  find-or-create by name (the property panel's Fields-grid row edit).
	 *  "Reference" is special-cased to ALSO sync `instances[0].reference` —
	 *  `getReference()` reads from the instance table, not the field text
	 *  (matching real KiCad: `SCH_SYMBOL::GetRef()` is instance-path-aware,
	 *  since one symbol can show a different reference per hierarchical
	 *  sheet instance) — mirrors `SCH_SYMBOL::SetFieldText()`'s own
	 *  Reference special-case, which routes to `SetRef()` (writes the
	 *  instance table) instead of a plain field-text write. Without this,
	 *  `setProperty('Reference', ...)` silently had no effect on
	 *  `getReference()` at all. */
	setProperty(name: string, value: string): void {
		if (name === 'Reference' && this.instances.length > 0) {
			this.instances[0]!.reference = value;
		}
		const existing = this.fields.find(f => f.getName() === name);
		if (existing) {
			existing.setText(value);
			return;
		}
		const f = new SchField(this, FieldT.USER);
		f.name = name;
		f.setText(value);
		this.fields.push(f);
	}
	/** AST-shape-compatible visible-property map — SchematicPainter.
	 *  buildSymbolInstance() reads Reference/Value/custom fields this way
	 *  (propertyName/propertyValue + getOrigin/getFont/getAnchorPoint), same
	 *  pattern as Footprint.getVisibleProperties() on the PCB side. This was
	 *  previously a stub returning an empty Set (`Object.keys()` on a Set
	 *  yields `[]`, not its entries), so EVERY symbol's Reference/Value/
	 *  custom-field text was silently skipped on the model path — SchField
	 *  already implements every accessor this needs (via SchTextBase), so
	 *  this only needs to filter+key them. */
	getVisibleProperties(): Record<string, SchField> {
		const out: Record<string, SchField> = {};
		for (const f of this.fields) {
			if (!f.text.isVisible) continue;
			out[f.getName()] = f;
		}
		return out;
	}
	getMirror(): 'x' | 'y' | null { return this.transform.mirrorX ? 'x' : this.transform.mirrorY === true ? 'y' : null; }
	/** Setter parity for live editing (the mirror-toggle context menu action
	 *  — `ContextMenuController`'s `symbol.setMirror(...)` call). Replace,
	 *  not compose-with-rotation semantics, matching kicad-io's own
	 *  `KicadElementSymbol.setMirror()` (see its doc comment on why a simple
	 *  replace is correct for this app's model). */
	setMirror(axis: 'x' | 'y' | null): void {
		this.transform.mirrorX = axis === 'x';
		this.transform.mirrorY = axis === 'y';
	}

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
			p.electricalType = libPin.electricalType;
			p.shape = libPin.shape;
			p.length = libPin.length;
			p.nameTextSize = libPin.nameTextSize;
			p.numTextSize = libPin.numTextSize;
			p.hidden = libPin.hidden;
			p.setPosition(libPin.getPos());
			p.unit = libPin.unit;
			p.bodyStyle = libPin.bodyStyle;
			this.pins.push(p);
		}
	}

	/** The pin at a given position (for hit-test / connection). */
	getPinAt(pos: Vec2i): SchPin | undefined {
		return this.pins.find(p => p.getPos().equals(pos));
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
			n.name = f.name; n.text = f.text.cloneText(); n.setPosition(f.getPos()); n.offset = f.offset.clone();
			return n;
		});
		s.pins = this.pins.map(p => p.clone());
		s.transform = new SymbolTransform();
		s.transform.a = this.transform.a; s.transform.b = this.transform.b;
		s.transform.c = this.transform.c; s.transform.d = this.transform.d;
		s.transform.mirrorX = this.transform.mirrorX; s.transform.mirrorY = this.transform.mirrorY;
		s.instances = this.instances.map(i => ({ ...i }));
		s.activeUnit = this.activeUnit;
		s.activeBodyStyle = this.activeBodyStyle;
		s.pos = this.pos.clone();
		return s;
	}
}
