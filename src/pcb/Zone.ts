/**
 * Zone — TS port of KiCad's ZONE (pcbnew/zone.h). A copper pour area on one or
 * more layers, with an outline polygon, pad-connection/fill settings, and
 * per-layer filled polygon results.
 */
import { BoardConnectedItem } from './BoardConnectedItem';
import { KicadT, PcbLayerId } from '../core/types';
import { KicadUuid } from '../core/KicadUuid';
import { Vec2i } from '../core/Vec2i';
import { Box2i } from '../core/Box2i';
import { EdaItem } from '../core/EdaItem';
import { LayerSet } from './LayerSet';
import { ZONE_CONNECTION } from './Padstack';
import { iuToMM, pcbIuScale } from '../core/IuScale';
import { layerNameFromId } from './layerNames';

export const enum ZONE_FILL_MODE {
	SOLID = 0,
	HATCH_PATTERN = 1,
	COPPER_THIEVING = 2,
}

export const enum ZONE_ISLAND_REMOVAL_MODE {
	ALWAYS = 0,
	NEVER = 1,
	AREA = 2,
}

export const enum ZONE_CORNER_SMOOTHING_MODE {
	NOT_SMOOTHED = 0,
	CHAMFERED = 1,
	ARC = 2,
}

export const enum ZONE_BORDER_DISPLAY_STYLE {
	DIAGONAL_EDGE = 0,
	NONE = 1,
}

export const enum ZONE_HATCH_STYLE {
	NO_HATCH = 0,
	FULL = 1,
	BOUNDARY = 2,
	CROSS = 3,
}

/** A point ring (outline contour) in IU. Multiple rings = holes/bridged. */
export type ZoneOutline = Vec2i[];

export class Zone extends BoardConnectedItem {
	zoneName = '';
	layerSetInternal: LayerSet;
	priority = 0;
	outline: ZoneOutline = [];
	/** Keepout / rule-area settings carry their own structure, but a pour has
	  * physical clearance stored here too (KiCad's m_ZoneMinThickness). */
	minThickness = 0;
	padConnection: ZONE_CONNECTION = ZONE_CONNECTION.INHERIT;
	fillMode: ZONE_FILL_MODE = ZONE_FILL_MODE.SOLID;
	islandRemoval: ZONE_ISLAND_REMOVAL_MODE = ZONE_ISLAND_REMOVAL_MODE.ALWAYS;
	minIslandArea = 0; // IU^2
	cornerSmoothing: ZONE_CORNER_SMOOTHING_MODE = ZONE_CORNER_SMOOTHING_MODE.NOT_SMOOTHED;
	cornerSmoothingChamfer = 0;
	hatchThickness = 0;
	hatchGap = 0;
	hatchOrientationDegrees = 0;
	hatchStyle: ZONE_HATCH_STYLE = ZONE_HATCH_STYLE.NO_HATCH;
	/** Local clearance stored as a "local clearance override" (KiCad m_localClearance). */
	localClearance: number | null = null;
	/** Checked/keepout flags (KiCad's m_isKeepout / rule handling). */
	isKeepout = false;
	isCopperPour = true;
	/** Per-layer filled polygon results (KiCad's m_FilledPolysList). */
	filledPolygons: Map<PcbLayerId, { outline: ZoneOutline; holes: ZoneOutline[] }[]> = new Map();

	// --- painter-compat accessors (mm) ---------------------------------------
	getUuid(): string { return this.uuid.asString(); }
	getNetId(): number | null { return this.getNetCode() || null; }
	getNetName(): string | null { return this.getNetname() || null; }
	/** Outline pts in mm (mirror of kicad-io `getPolygon()`). */
	getPolygon(): { x: number; y: number }[] {
		return this.outline.map(p => ({ x: iuToMM(pcbIuScale, p.x), y: iuToMM(pcbIuScale, p.y) }));
	}
	getLayers(): string[] {
		return this.layerSetInternal.seq().map(layerNameFromId);
	}
	/** Filled polygons in mm (mirror of kicad-io `getFilledPolygons()`). */
	getFilledPolygons(): { layer: string; points: { x: number; y: number }[] }[] {
		const out: { layer: string; points: { x: number; y: number }[] }[] = [];
		for (const [layer, regions] of this.filledPolygons) {
			for (const region of regions) {
				out.push({ layer: layerNameFromId(layer), points: region.outline.map(p => ({ x: iuToMM(pcbIuScale, p.x), y: iuToMM(pcbIuScale, p.y) })) });
			}
		}
		return out;
	}
	/** Minimal findFirstChildByName for the painter's `(hatch ...)` read: the
	 *  model stores hatch fields directly, so answer a small synth object. */
	findFirstChildByName(name: string): { attributes: ({ value: string | number })[] } | undefined {
		if (name === 'hatch') {
			const style: string = this.hatchStyle === 1 ? 'full' : this.hatchStyle === 2 ? 'boundary' : this.hatchStyle === 3 ? 'cross' : 'edge';
			return { attributes: [ { value: style }, { value: this.hatchGap > 0 ? iuToMM(pcbIuScale, this.hatchGap) : 0.5 } ] };
		}
		return undefined;
	}

	constructor(parent: EdaItem | null = null, uuid?: KicadUuid) {
		super(KicadT.PCB_ZONE_T, parent, PcbLayerId.F_Cu, uuid);
		this.layerSetInternal = LayerSet.fromList([PcbLayerId.F_Cu, PcbLayerId.B_Cu]);
	}

	getZoneName(): string { return this.zoneName; }
	setZoneName(n: string): void { this.zoneName = n; }
	getAssignedPriority(): number { return this.priority; }
	setAssignedPriority(p: number): void { this.priority = p; }
	getPadConnection(): ZONE_CONNECTION { return this.padConnection; }
	setPadConnection(c: ZONE_CONNECTION): void { this.padConnection = c; }
	getMinThickness(): number { return this.minThickness; }
	getFillMode(): ZONE_FILL_MODE { return this.fillMode; }
	setFillMode(m: ZONE_FILL_MODE): void { this.fillMode = m; }

	override getLayerSet(): LayerSet {
		return this.layerSetInternal.clone();
	}

	override isOnLayer(layer: PcbLayerId): boolean {
		return this.layerSetInternal.contains(layer);
	}

	override getBoundingBox(): Box2i {
		let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
		for (const p of this.outline) {
			if (p.x < minX) minX = p.x;
			if (p.y < minY) minY = p.y;
			if (p.x > maxX) maxX = p.x;
			if (p.y > maxY) maxY = p.y;
		}
		if (this.outline.length === 0) return new Box2i();
		return new Box2i(minX, minY, maxX - minX, maxY - minY);
	}

	move(v: Vec2i): void {
		this.outline = this.outline.map(p => p.add(v));
	}

	flip(_m: Vec2i, _lr: boolean): void {
		// Flipping a zone mirrors its outline X and moves layers to opposites.
		this.outline = this.outline.map(p => new Vec2i(-p.x, p.y));
	}

	clone(): Zone {
		const z = new Zone(this.parent, this.uuid);
		z.zoneName = this.zoneName;
		z.layerSetInternal = this.layerSetInternal.clone();
		z.priority = this.priority;
		z.outline = this.outline.map(p => p.clone());
		z.minThickness = this.minThickness;
		z.padConnection = this.padConnection;
		z.fillMode = this.fillMode;
		z.islandRemoval = this.islandRemoval;
		z.minIslandArea = this.minIslandArea;
		z.cornerSmoothing = this.cornerSmoothing;
		z.cornerSmoothingChamfer = this.cornerSmoothingChamfer;
		z.hatchThickness = this.hatchThickness;
		z.hatchGap = this.hatchGap;
		z.hatchOrientationDegrees = this.hatchOrientationDegrees;
		z.hatchStyle = this.hatchStyle;
		z.localClearance = this.localClearance;
		z.isKeepout = this.isKeepout;
		z.isCopperPour = this.isCopperPour;
		z.filledPolygons = new Map();
		for (const [layer, polys] of this.filledPolygons) {
			z.filledPolygons.set(layer, polys.map(f => ({ outline: f.outline.map(p => p.clone()), holes: f.holes.map(h => h.map(p => p.clone())) })));
		}
		z.setNet(this.getNet());
		return z;
	}
}

export { ZONE_CONNECTION };
