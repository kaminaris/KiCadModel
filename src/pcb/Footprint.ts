/**
 * Footprint — TS port of KiCad's FOOTPRINT (pcbnew/footprint.h). Owns a list
 * of pads, fields, and fp drawings/texts; carries a reference/value, a layer
 * (front/back), an orientation, and the translate-rotate-scale transform
 * mapping its contents into board space.
 */
import { BoardItem } from './BoardItem';
import { EdaItem } from '../core/EdaItem';
import { KicadT, PcbLayerId } from '../core/types';
import { KicadUuid } from '../core/KicadUuid';
import { Vec2i } from '../core/Vec2i';
import { Box2i } from '../core/Box2i';
import { LayerSet } from './LayerSet';
import { TransformTrs } from './TransformTrs';
import { Pad } from './Pad';
import { FpGraphic, fpGraphicBBox } from './FpGraphic';
import { BoardDimension } from './BoardDimension';
import { BoardTable } from './BoardTable';
import { iuToMM, mmToIU, pcbIuScale } from '../core/IuScale';
import { layerNameFromId } from './layerNames';

/** KiCad footprint attributes bit flags (FOOTPRINT::GetAttributes). */
export const enum FootprintAttribute {
	FP_AREA = 0,
	FP_THROUGH_HOLE = 1 << 0,
	FP_SMD = 1 << 1,
	FP_BOARD_ONLY = 1 << 2,
	FP_JUST_ADDED = 1 << 3,
	FP_EXCLUDE_FROM_POS_FILES = 1 << 4,
	FP_EXCLUDE_FROM_BOM = 1 << 5,
	FP_ALLOW_SOLDERING_OVERLAY = 1 << 6,
	FP_EXCLUDE_FROM_SIM = 1 << 7,
	FP_EXCLUDE_FROM_DRILL_FILES = 1 << 8,
	FP_EXCLUDE_FROM_ASSEMBLY_FILES = 1 << 9,
	FP_EXCLUDE_FROM_FAB_FILES = 1 << 10,
	FP_LOGIC_DRIVES_HIDDEN = 1 << 11,
}

export interface FpField {
	name: string;              // "Reference", "Value", or a user field
	text: string;
	layer: PcbLayerId;
	pos0: Vec2i;               // footprint-local position
	orientationDegrees: number;
	hide: boolean;
	// render attributes (font size/thickness) kept minimal
	fontSize: Vec2i;
	fontThickness: number;
}

export class Footprint extends BoardItem {
	pads: Pad[] = [];
	fields: FpField[] = [];
	/** fp drawings + texts. */
	drawings: FpGraphic[] = [];
	/** `(group ...)` children nested directly inside this footprint (grouping
	 *  the footprint's own sub-items) — distinct from a board-root group,
	 *  same `BoardGroup` shape though (shared kicad-io grammar). */
	groups: import('./BoardGroup').BoardGroup[] = [];
	/** `(dimension ...)` nested directly inside this footprint — same
	 *  PCB_DIMENSION_BASE grammar/class as a board-root dimension (confirmed:
	 *  `parseDIMENSION()`/`ADD_MODE::APPEND` in pcb_io_kicad_sexpr_parser.cpp
	 *  is the exact same function for both, only the parent differs).
	 *  UNLIKE every other fp graphic (`fp_line`/`fp_circle`/etc, which ARE
	 *  footprint-local), a real file stores these in ABSOLUTE BOARD
	 *  coordinates even when nested here — confirmed against
	 *  GigaMicroEPCV2.kicad_pcb, where a footprint-embedded dimension's `pts`
	 *  sit at board-scale mm while that same footprint's fp_line siblings sit
	 *  at small part-local offsets near 0,0. A mechanical measurement isn't
	 *  meaningful in a rotate/mirror-relative local frame. */
	dimensions: BoardDimension[] = [];
	/** `(table ...)` nested directly inside this footprint — UNLIKE a
	 *  footprint-embedded dimension, a real file stores these FOOTPRINT-LOCAL
	 *  (confirmed against `embedded_table_rotated_legacy_v10.kicad_pcb`:
	 *  cell points sit at small part-local offsets like `-4 6`, same
	 *  magnitude as that footprint's own `fp_line` siblings, and the whole
	 *  table is meant to rotate/move WITH the part, e.g. a per-part
	 *  reference/info table) — same convention as every OTHER fp graphic
	 *  except dimension. */
	tables: BoardTable[] = [];
	attributeFlags = 0;
	/** `(locked)` — real KiCad FOOTPRINT::IsLocked(); was previously never
	 *  parsed at all (BoardBuilder didn't read this token, and the base
	 *  `EdaItem.isLocked()` stub always returns false), silently no-opping
	 *  every "skip locked footprints" / "override locks" check anywhere a
	 *  caller asked a model Footprint whether it was locked. */
	locked = false;
	transform: TransformTrs = new TransformTrs();
	footprintName = '';
	description = '';
	keywords: string[] = [];
	/** Original library source (KiCad's m_fpLibName). */
	libName = '';

	/** `parent` is `EdaItem`, not the narrower `BoardItem` — matches every
	 *  sibling top-level item's own constructor (Track/Via/BoardGroup/...),
	 *  which accept the board itself as their loose "owning container"
	 *  parent, not strictly a `BoardItem`. */
	constructor(layer = PcbLayerId.F_Cu, parent?: EdaItem | null, uuid?: KicadUuid) {
		super(KicadT.PCB_FOOTPRINT_T, parent, layer, uuid);
	}

	// --- pads ----------------------------------------------------------------
	getPads(): Pad[] {
		return this.pads;
	}

	getPosition(): Vec2i {
		return this.transform.getTranslate();
	}

	setPosition(pos: Vec2i): void {
		this.transform.translate = pos.clone();
	}

	getOrientation(): number {
		return this.transform.getRotate();
	}

	getOrientationDegrees(): number {
		return this.transform.getRotate();
	}

	setOrientationDegrees(a: number): void {
		this.transform.rotateDegrees = a;
	}

	isFlipped(): boolean {
		return this.getLayerId() === PcbLayerId.B_Cu;
	}

	override isLocked(): boolean { return this.locked; }
	override setLocked(locked: boolean): void { this.locked = locked; }

	// --- painter-compat accessors (mm) ---------------------------------------
	getUuid(): string { return this.uuid.asString(); }
	/** Footprint origin in mm (mirror of kicad-io `getOrigin()`). */
	getOrigin(): { x: number; y: number; rotation: number } {
		const t = this.transform.translate;
		return { x: iuToMM(pcbIuScale, t.x), y: iuToMM(pcbIuScale, t.y), rotation: this.transform.rotateDegrees };
	}
	setOrigin(x: number, y: number, rotation = this.transform.rotateDegrees): void {
		this.transform.translate = new Vec2i(mmToIU(pcbIuScale, x), mmToIU(pcbIuScale, y));
		this.transform.rotateDegrees = rotation;
	}
	/** Model footprint-body graphics (fp_line/fp_rect/fp_circle/fp_arc/
	 *  fp_poly/fp_text/...) aren't ported as real items yet (`drawings` is a
	 *  plain-data FpGraphic union, not AST-shaped) — this can't discriminate
	 *  "give me pads" from "give me fp_line" the way real class-registry
	 *  lookup does, so it must return empty rather than pretend every class
	 *  query means pads (that previously crashed BoardPainter.buildFromModel
	 *  on any real footprint with body graphics — buildFpLine() etc. called
	 *  on a Pad has no getStartEnd()). The painter reads pads via getPads()
	 *  directly instead — see buildFootprint()'s own comment. */
	findChildrenByClass(_cls: unknown): never[] {
		return [];
	}

	// --- fields --------------------------------------------------------------
	getReference(): string {
		return this.fields.find(f => f.name === 'Reference')?.text ?? '';
	}

	setReference(s: string): void {
		const ref = this.fields.find(f => f.name === 'Reference');
		if (ref) ref.text = s;
		else this.fields.push({ name: 'Reference', text: s, layer: PcbLayerId.F_SilkS, pos0: new Vec2i(), orientationDegrees: 0, hide: false, fontSize: new Vec2i(), fontThickness: 0 });
	}

	getValue(): string {
		return this.fields.find(f => f.name === 'Value')?.text ?? '';
	}

	setValue(s: string): void {
		const v = this.fields.find(f => f.name === 'Value');
		if (v) v.text = s;
		else this.fields.push({ name: 'Value', text: s, layer: PcbLayerId.F_Fab, pos0: new Vec2i(), orientationDegrees: 0, hide: false, fontSize: new Vec2i(), fontThickness: 0 });
	}

	/** AST-shape-compatible visible-property map — BoardPainter.buildFootprint()
	 *  reads Reference/Value/custom fields this way (propertyName/propertyValue
	 *  + getOrigin/getLayer/getFont/getAnchorPoint), same pattern as
	 *  SchematicSymbol.getProperties(). Every non-hidden field gets its own
	 *  paint item this way, not just Reference/Value. No explicit justify is
	 *  stored on FpField (real KiCad's own default for an unspecified justify
	 *  is center/middle-anchored — see buildFootprint()'s own doc comment on
	 *  that), so getAnchorPoint() always returns that default. */
	getVisibleProperties(): Record<string, {
		propertyName: string; propertyValue: string;
		getOrigin(): { x: number; y: number; rotation: number };
		getLayer(): string;
		getFont(): { height: number };
		getAnchorPoint(): { x: number; y: number };
	}> {
		const out: ReturnType<Footprint['getVisibleProperties']> = {};
		for (const f of this.fields) {
			if (f.hide) continue;
			out[f.name] = {
				propertyName: f.name,
				propertyValue: f.text,
				getOrigin: () => ({ x: iuToMM(pcbIuScale, f.pos0.x), y: iuToMM(pcbIuScale, f.pos0.y), rotation: f.orientationDegrees }),
				getLayer: () => layerNameFromId(f.layer),
				getFont: () => ({ height: Math.max(iuToMM(pcbIuScale, f.fontSize.x), iuToMM(pcbIuScale, f.fontSize.y)) || 1 }),
				getAnchorPoint: () => ({ x: 0.5, y: 0.5 }),
			};
		}
		return out;
	}

	/** Flat name->text map of every field, INCLUDING hidden ones — consumed
	 *  by footprintTextVars() to resolve `${REFERENCE}`/`${VALUE}`/custom
	 *  `${FieldName}` placeholders inside fp_text body graphics regardless of
	 *  whether the source FIELD itself is drawn. */
	getAllProperties(): Record<string, string> {
		const out: Record<string, string> = {};
		for (const f of this.fields) out[f.name] = f.text;
		return out;
	}

	getBoundingBox(includeText = true): Box2i {
		const box = new Box2i();
		for (const pad of this.pads) box.merge(pad.getBoundingBox());
		for (const g of this.drawings) {
			if (!includeText && g.kind === 'text') continue;
			box.merge(fpGraphicBBox(g, this.transform));
		}
		return box;
	}

	move(v: Vec2i): void {
		this.transform.translate = this.transform.translate.add(v);
	}

	flip(mirrorPoint: Vec2i, _lr: boolean): void {
		this.setLayer(this.getLayerId() === PcbLayerId.F_Cu ? PcbLayerId.B_Cu : PcbLayerId.F_Cu);
		// Mirror X about the flip point (KiCad flips position to the opposite side).
		this.transform.translate = new Vec2i(2 * mirrorPoint.x - this.transform.translate.x, this.transform.translate.y);
		this.transform.rotateDegrees = -this.transform.rotateDegrees;
	}

	addPad(pad: Pad): void {
		pad.parent = this;
		this.pads.push(pad);
	}

	removePad(pad: Pad): void {
		const i = this.pads.indexOf(pad);
		if (i >= 0) this.pads.splice(i, 1);
	}

	clone(): Footprint {
		const fp = new Footprint(this.getLayerId(), this.parent, this.uuid);
		fp.footprintName = this.footprintName;
		fp.description = this.description;
		fp.keywords = [...this.keywords];
		fp.libName = this.libName;
		fp.attributeFlags = this.attributeFlags;
		fp.locked = this.locked;
		fp.transform = new TransformTrs();
		fp.transform.translate = this.transform.translate.clone();
		fp.transform.rotateDegrees = this.transform.rotateDegrees;
		fp.fields = this.fields.map(f => ({ ...f, pos0: f.pos0.clone(), fontSize: f.fontSize.clone() }));
		fp.pads = this.pads.map(p => { const c = p.clone(); c.parent = fp; return c; });
		// FpGraphic is plain data (a discriminated union of interfaces), not a
		// class — it has no .clone() method. `this.drawings.map(d => d.clone())`
		// would throw the moment any footprint with body graphics (silkscreen/
		// fab/courtyard — the common case, now that BoardBuilder actually
		// parses `fp.drawings`) got duplicated. Vec2i is immutable (see its
		// own doc comment), so a shallow copy is a safe, correct clone — no
		// nested field can be mutated in place to alias the original.
		fp.drawings = this.drawings.map(d => ({ ...d }));
		fp.groups = this.groups.map(g => g.clone());
		fp.dimensions = this.dimensions.map(d => d.clone());
		fp.tables = this.tables.map(t => t.clone());
		return fp;
	}
}
