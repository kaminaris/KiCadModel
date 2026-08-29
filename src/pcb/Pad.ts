/**
 * Pad — TS port of KiCad's PAD (pcbnew/pad.h). A pad belongs to a FOOTPRINT,
 * carries a padstack (shape/size/drill per layer), an attribute (PTH/SMD/...),
 * a pad number, and a net.
 */
import { BoardConnectedItem } from './BoardConnectedItem';
import { Padstack, PAD_SHAPE, PAD_ATTRIB, PAD_DRILL_SHAPE, UNCONNECTED_LAYER_MODE, CUSTOM_SHAPE_ZONE_MODE, ZONE_CONNECTION } from './Padstack';
import { KicadT, PcbLayerId } from '../core/types';
import { KicadUuid } from '../core/KicadUuid';
import { Vec2i } from '../core/Vec2i';
import { Box2i } from '../core/Box2i';
import { LayerSet } from './LayerSet';
import { EdaItem } from '../core/EdaItem';
import { iuToMM, mmToIU, pcbIuScale } from '../core/IuScale';
import { layerNameFromId } from './layerNames';

export class Pad extends BoardConnectedItem {
	/** Visual pad number (KiCad's m_number, e.g. "1", "A1"). */
	number: string;
	attribute: PAD_ATTRIB = PAD_ATTRIB.PTH;
	padstack: Padstack = new Padstack();
	/** Position within the footprint (KiCad's m_pos, footprint-local). */
	pos0: Vec2i = new Vec2i();
	/** Offset in footprint-local space (KiCad's m_offset). */
	offsetPos: Vec2i = new Vec2i();
	orientationDegrees = 0;
	padToDieLength = 0;
	zoneConnectionOverride: ZONE_CONNECTION | null = null;
	localClearanceOverride: number | null = null;

	constructor(number = '', footprint: EdaItem | null = null, uuid?: KicadUuid) {
		super(KicadT.PCB_PAD_T, footprint, PcbLayerId.F_Cu, uuid);
		this.number = number;
	}

	// --- geometry ------------------------------------------------------------
	/** World position of the pad: footprint transform applied to pos0. */
	getPosition(): Vec2i {
		const fp = this.getParent();
		if (fp && typeof (fp as any).getTransform === 'function') {
			return (fp as any).getTransform().apply(this.pos0);
		}
		return this.pos0.clone();
	}

	setPosition(pos: Vec2i): void {
		this.pos0 = pos.clone();
	}

	/** Footprint-local anchor position (KiCad's GetPos0/SetPos0). */
	getPos0(): Vec2i {
		return this.pos0.clone();
	}

	setPos0(v: Vec2i): void {
		this.pos0 = v.clone();
	}

	getShape(): PAD_SHAPE {
		return this.padstack.anchorShape;
	}

	/** Anchor size in IU as a `Vec2i` — distinct from the painter-compat
	 *  `getSize()` below (mm, `{width, height}`); two methods can't share
	 *  the name with different signatures. */
	getSizeVec(): Vec2i {
		return new Vec2i(this.padstack.anchorSize.x, this.padstack.anchorSize.y);
	}

	setSize(size: Vec2i): void {
		this.padstack.anchorSize = size.clone();
	}

	getDrillSize(): Vec2i {
		return this.drillSize.clone();
	}

	setDrillSize(v: Vec2i): void {
		this.drillSize = v.clone();
	}

	/** Pad bounding box in board space (approx. by size at position). */
	getBoundingBox(): Box2i {
		const pos = this.getPosition();
		const s = this.getSizeVec();
		const hw = Math.round(s.x / 2);
		const hh = Math.round(s.y / 2);
		return new Box2i(pos.x - hw, pos.y - hh, s.x, s.y);
	}

	drillSize: Vec2i = new Vec2i();
	drillShape: PAD_DRILL_SHAPE = PAD_DRILL_SHAPE.CIRCLE;

	isThroughHole(): boolean {
		return this.attribute === PAD_ATTRIB.PTH;
	}

	isNpth(): boolean {
		return this.attribute === PAD_ATTRIB.NPTH;
	}

	getLayerSet(): LayerSet {
		return this.padstack.layerSet();
	}

	move(aMoveVector: Vec2i): void {
		this.pos0 = this.pos0.add(aMoveVector);
	}

	flip(_aMirror: Vec2i, _aLR: boolean): void {
		// A pad flips to the opposite layer; orientation mirrors. The full
		// footprint "flip" (which rotates and re-faces pads) is handled by
		// Footprint.flip — pads store front/back symmetry.
		this.orientationDegrees = -this.orientationDegrees;
	}

	clone(): Pad {
		const p = new Pad(this.number, this.parent, this.uuid);
		p.attribute = this.attribute;
		p.padstack = this.padstack.clone();
		p.pos0 = this.pos0.clone();
		p.offsetPos = this.offsetPos.clone();
		p.orientationDegrees = this.orientationDegrees;
		p.padToDieLength = this.padToDieLength;
		p.drillSize = this.drillSize.clone();
		p.drillShape = this.drillShape;
		p.zoneConnectionOverride = this.zoneConnectionOverride;
		p.localClearanceOverride = this.localClearanceOverride;
		p.setNet(this.getNet());
		return p;
	}

	protected getTransform(): never {
		throw new Error('Pad.getTransform is on the footprint; use Footprint.getTransform');
	}

	// --- kicad-io / BoardPainter-compatible accessors (mm) ------------------
	// The renderer (BoardPainter.buildPad) reads pads through the same
	// kicad-io element accessor surface, so a model Pad satisfies it directly.
	// All lengths are converted IU→mm (pcbIuScale) — the painter renders in
	// world-mm.
	getUuid(): string {
		return this.uuid.asString();
	}

	/** Footprint-local origin in mm (mirror of kicad-io `getOrigin()`). */
	getOrigin(): { x: number; y: number; rotation: number } {
		return { x: iuToMM(pcbIuScale, this.pos0.x), y: iuToMM(pcbIuScale, this.pos0.y), rotation: this.orientationDegrees };
	}
	setOrigin(x: number, y: number, rotation = this.orientationDegrees): void {
		this.pos0 = new Vec2i(mmToIU(pcbIuScale, x), mmToIU(pcbIuScale, y));
		this.orientationDegrees = rotation;
	}

	/** Pad size in mm (mirror of kicad-io `getSize()`). */
	getSize(): { width: number; height: number } {
		return { width: iuToMM(pcbIuScale, this.padstack.anchorSize.x), height: iuToMM(pcbIuScale, this.padstack.anchorSize.y) };
	}

	/** Drill size in mm, `{width, height?}` (mirror of kicad-io `getDrill()`). */
	getDrill(): { width: number; height?: number } | null {
		if (this.drillSize.x <= 0 && this.drillSize.y <= 0) return null;
		const width = iuToMM(pcbIuScale, this.drillSize.x);
		const height = iuToMM(pcbIuScale, this.drillSize.y);
		if (this.drillShape === PAD_DRILL_SHAPE.OBLONG && height !== width) {
			return { width, height };
		}
		return { width };
	}

	/** Copper+technical layers as names (mirror of kicad-io `getLayers()`). */
	getLayers(_globalLayers?: string[]): string[] {
		return this.padstack.layerSet().seq().map((l: PcbLayerId) => layerNameFromId(l));
	}

	/** `padType` alias (BoardPainter reads `pad.padType`, e.g. 'np_thru_hole'). */
	get padType(): string {
		switch (this.attribute) {
			case PAD_ATTRIB.PTH: return 'thru_hole';
			case PAD_ATTRIB.SMD: return 'smd';
			case PAD_ATTRIB.CONNECT: return 'connect';
			case PAD_ATTRIB.NPTH: return 'np_thru_hole';
			case PAD_ATTRIB.HEATSINK: return 'heatsink';
			case PAD_ATTRIB.PRESSFIT: return 'pressfit';
			default: return 'smd';
		}
	}

	/** `padNumber` alias (BoardPainter builds `id = fp:pad:${pad.padNumber}`). */
	get padNumber(): string {
		return this.number;
	}

	/** `shape` alias (BoardPainter reads `pad.shape` — a string like 'circle'). */
	get shape(): string {
		switch (this.padstack.anchorShape) {
			case PAD_SHAPE.CIRCLE: return 'circle';
			case PAD_SHAPE.RECTANGLE: return 'rect';
			case PAD_SHAPE.OVAL: return 'oval';
			case PAD_SHAPE.TRAPEZOID: return 'trapezoid';
			case PAD_SHAPE.ROUNDRECT:
			case PAD_SHAPE.CHAMFERED_RECT: return 'roundrect';
			case PAD_SHAPE.CUSTOM: return 'custom';
			default: return 'circle';
		}
	}

	getNetId(): number | null {
		return this.getNetCode() || null;
	}

	getNetName(): string | null {
		return this.getNetname() || null;
	}
}

// Re-export enum values used by consumers tersely.
export { PAD_SHAPE, PAD_ATTRIB, PAD_DRILL_SHAPE, UNCONNECTED_LAYER_MODE, CUSTOM_SHAPE_ZONE_MODE };
