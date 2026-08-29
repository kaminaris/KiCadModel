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
import { iuToMM, mmToIU, pcbIuScale } from '../core/IuScale';
import { layerIdFromName, layerNameFromId } from './layerNames';

export type ZoneHatchStyleName = 'none' | 'edge' | 'full';
export type ZonePadConnectionType = 'thermal' | 'full' | 'none' | 'thru_hole_only';
export type ZoneSmoothingType = 'none' | 'chamfer' | 'fillet';
export type ZoneIslandRemovalMode = 'always' | 'never' | 'area';
export interface ZoneKeepoutSettings { tracks: boolean; vias: boolean; pads: boolean; zoneFills: boolean; footprints: boolean; }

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
	readonly name = 'zone';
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
	locked = false;
	thermalGap = mmToIU(pcbIuScale, 0.5);
	thermalSpokeWidth = mmToIU(pcbIuScale, 0.5);
	hatchStyleName: ZoneHatchStyleName = 'edge';
	hatchPitch = mmToIU(pcbIuScale, 0.5);
	keepout: ZoneKeepoutSettings = { tracks: false, vias: false, pads: false, zoneFills: false, footprints: false };
	filled = false;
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
			return { attributes: [ { value: this.hatchStyleName }, { value: iuToMM(pcbIuScale, this.hatchPitch) } ] };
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
	getMinThickness(): number { return iuToMM(pcbIuScale, this.minThickness); }
	getFillMode(): ZONE_FILL_MODE { return this.fillMode; }
	setFillMode(m: ZONE_FILL_MODE): void { this.fillMode = m; }
	isLocked(): boolean { return this.locked; }
	setLocked(value: boolean): void { this.locked = value; }
	isRuleArea(): boolean { return this.isKeepout; }
	getDoNotAllowZoneFills(): boolean { return this.isKeepout && this.keepout.zoneFills; }
	getKeepoutSettings(): ZoneKeepoutSettings { return { ...this.keepout }; }
	setKeepoutSettings(settings: ZoneKeepoutSettings): void { this.isKeepout = true; this.isCopperPour = false; this.keepout = { ...settings }; }
	getPriority(): number { return this.priority; }
	getClearance(): number { return iuToMM(pcbIuScale, this.localClearance ?? 0); }
	getHatch(): { style: ZoneHatchStyleName; pitchMm: number } { return { style: this.hatchStyleName, pitchMm: iuToMM(pcbIuScale, this.hatchPitch) }; }
	getPadConnectionType(): ZonePadConnectionType {
		return this.padConnection === ZONE_CONNECTION.NONE ? 'none'
			: this.padConnection === ZONE_CONNECTION.FULL ? 'full'
				: this.padConnection === ZONE_CONNECTION.THT_THERMAL ? 'thru_hole_only' : 'thermal';
	}
	getThermalRelief(): { gapMm: number; spokeWidthMm: number } {
		return { gapMm: iuToMM(pcbIuScale, this.thermalGap), spokeWidthMm: iuToMM(pcbIuScale, this.thermalSpokeWidth) };
	}
	getCornerSmoothing(): { type: ZoneSmoothingType; radiusMm: number } {
		const type: ZoneSmoothingType = this.cornerSmoothing === ZONE_CORNER_SMOOTHING_MODE.CHAMFERED ? 'chamfer'
			: this.cornerSmoothing === ZONE_CORNER_SMOOTHING_MODE.ARC ? 'fillet' : 'none';
		return { type, radiusMm: iuToMM(pcbIuScale, this.cornerSmoothingChamfer) };
	}
	getIslandRemovalMode(): { mode: ZoneIslandRemovalMode; areaMinMm: number } {
		const mode: ZoneIslandRemovalMode = this.islandRemoval === ZONE_ISLAND_REMOVAL_MODE.NEVER ? 'never'
			: this.islandRemoval === ZONE_ISLAND_REMOVAL_MODE.AREA ? 'area' : 'always';
		return { mode, areaMinMm: this.minIslandArea / (pcbIuScale.iuPerMM ** 2) };
	}
	setPolygon(points: { x: number; y: number }[]): void { this.outline = points.map(p => new Vec2i(mmToIU(pcbIuScale, p.x), mmToIU(pcbIuScale, p.y))); }
	setLayers(layers: string[]): void {
		this.layerSetInternal = LayerSet.fromList(layers.map(layerIdFromName).filter(id => id !== PcbLayerId.UNDEFINED));
	}
	setClearance(mm: number): void { this.localClearance = mmToIU(pcbIuScale, mm); }
	setMinThickness(mm: number): void { this.minThickness = mmToIU(pcbIuScale, mm); }
	setPadConnectionType(type: ZonePadConnectionType): void {
		this.padConnection = type === 'none' ? ZONE_CONNECTION.NONE : type === 'full' ? ZONE_CONNECTION.FULL
			: type === 'thru_hole_only' ? ZONE_CONNECTION.THT_THERMAL : ZONE_CONNECTION.THERMAL;
	}
	setThermalRelief(gap: number, spoke: number): void { this.thermalGap = mmToIU(pcbIuScale, gap); this.thermalSpokeWidth = mmToIU(pcbIuScale, spoke); }
	setCornerSmoothing(type: ZoneSmoothingType, radius: number): void {
		this.cornerSmoothing = type === 'chamfer' ? ZONE_CORNER_SMOOTHING_MODE.CHAMFERED : type === 'fillet' ? ZONE_CORNER_SMOOTHING_MODE.ARC : ZONE_CORNER_SMOOTHING_MODE.NOT_SMOOTHED;
		this.cornerSmoothingChamfer = mmToIU(pcbIuScale, radius);
	}
	setIslandRemovalMode(mode: ZoneIslandRemovalMode, area: number): void {
		this.islandRemoval = mode === 'never' ? ZONE_ISLAND_REMOVAL_MODE.NEVER : mode === 'area' ? ZONE_ISLAND_REMOVAL_MODE.AREA : ZONE_ISLAND_REMOVAL_MODE.ALWAYS;
		this.minIslandArea = Math.round(area * pcbIuScale.iuPerMM ** 2);
	}
	setPriority(priority: number): void { this.priority = priority; }
	setHatch(style: ZoneHatchStyleName, pitch: number): void { this.hatchStyleName = style; this.hatchPitch = mmToIU(pcbIuScale, pitch); }
	setFilledPolygons(polys: { layer: string; points: { x: number; y: number }[] }[]): void {
		this.filledPolygons.clear();
		for (const poly of polys) {
			const layer = layerIdFromName(poly.layer); if (layer === PcbLayerId.UNDEFINED) continue;
			const regions = this.filledPolygons.get(layer) ?? [];
			regions.push({ outline: poly.points.map(p => new Vec2i(mmToIU(pcbIuScale, p.x), mmToIU(pcbIuScale, p.y))), holes: [] });
			this.filledPolygons.set(layer, regions);
		}
	}
	setFilled(value: boolean): void { this.filled = value; }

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
		z.locked = this.locked; z.thermalGap = this.thermalGap; z.thermalSpokeWidth = this.thermalSpokeWidth;
		z.hatchStyleName = this.hatchStyleName; z.hatchPitch = this.hatchPitch; z.keepout = { ...this.keepout }; z.filled = this.filled;
		z.filledPolygons = new Map();
		for (const [layer, polys] of this.filledPolygons) {
			z.filledPolygons.set(layer, polys.map(f => ({ outline: f.outline.map(p => p.clone()), holes: f.holes.map(h => h.map(p => p.clone())) })));
		}
		z.setNet(this.getNet());
		return z;
	}
}

export { ZONE_CONNECTION };
