/**
 * Track / Via — TS port of KiCad's PCB_TRACK / PCB_VIA (pcbnew/pcb_track.h).
 * A segment on a copper layer between two points, optionally a via of a given
 * drill/layers. A track carries a net (BoardConnectedItem).
 */
import { BoardConnectedItem } from './BoardConnectedItem';
import { KicadT, PcbLayerId } from '../core/types';
import { KicadUuid } from '../core/KicadUuid';
import { Vec2i } from '../core/Vec2i';
import { Box2i } from '../core/Box2i';
import { EdaItem } from '../core/EdaItem';
import { iuToMM, pcbIuScale } from '../core/IuScale';
import { layerNameFromId } from './layerNames';

export const enum ViaType {
	THROUGH = 0,
	BLIND = 1,
	BURIED = 2,
	MICRO = 3,
	WITHERASABLE = 4,
}

export class Track extends BoardConnectedItem {
	start: Vec2i = new Vec2i();
	end: Vec2i = new Vec2i();
	width = 0;

	constructor(parent: EdaItem | null = null, uuid?: KicadUuid, type = KicadT.PCB_TRACE_T) {
		super(type, parent, PcbLayerId.F_Cu, uuid);
	}

	// --- painter-compat accessors (mm) -------------------------------------
	// BoardPainter.buildTrack calls getStartEnd()/getWidth()/getUuid()/
	// getNetId()/getNetName() and expects mm. Internal geometry stays in IU
	// (fields `start`/`end`/`width`); these convert for the renderer.
	getStartEnd(): { start: Vec2i; end: Vec2i } {
		return {
			start: new Vec2i(iuToMM(pcbIuScale, this.start.x), iuToMM(pcbIuScale, this.start.y)),
			end: new Vec2i(iuToMM(pcbIuScale, this.end.x), iuToMM(pcbIuScale, this.end.y)),
		};
	}
	getStartIu(): Vec2i { return this.start; }
	getEndIu(): Vec2i { return this.end; }
	setStartIu(v: Vec2i): void { this.start = v; }
	setEndIu(v: Vec2i): void { this.end = v; }

	/** Width in mm (painter-compat). Use `width` field for IU. */
	getWidth(): number { return iuToMM(pcbIuScale, this.width); }
	setWidth(mmVal: number): void { this.width = Math.round(mmVal * pcbIuScale.iuPerMM); }

	getUuid(): string { return this.uuid.asString(); }
	getNetId(): number | null { return this.getNetCode() || null; }
	getNetName(): string | null { return this.getNetname() || null; }

	getPosition(): Vec2i {
		return this.start.clone();
	}

	setPosition(v: Vec2i): void {
		this.start = v.clone();
	}

	getFocusPosition(): Vec2i {
		return new Vec2i(
			Math.round((this.start.x + this.end.x) / 2),
			Math.round((this.start.y + this.end.y) / 2),
		);
	}

	getBoundingBox(): Box2i {
		const w2 = Math.round(this.width / 2);
		const minX = Math.min(this.start.x, this.end.x) - w2;
		const maxX = Math.max(this.start.x, this.end.x) + w2;
		const minY = Math.min(this.start.y, this.end.y) - w2;
		const maxY = Math.max(this.start.y, this.end.y) + w2;
		return new Box2i(minX, minY, maxX - minX, maxY - minY);
	}

	getLength(): number {
		return Math.hypot(this.end.x - this.start.x, this.end.y - this.start.y);
	}

	move(a: Vec2i): void {
		this.start = this.start.add(a);
		this.end = this.end.add(a);
	}

	flip(_m: Vec2i, _lr: boolean): void {
		this.setLayer(this.getLayerId() === PcbLayerId.F_Cu ? PcbLayerId.B_Cu : PcbLayerId.F_Cu);
	}

	clone(): Track {
		const t = new Track(this.parent, this.uuid);
		t.start = this.start.clone();
		t.end = this.end.clone();
		t.width = this.width;
		t.setLayer(this.getLayerId());
		t.setNet(this.getNet());
		return t;
	}
}

/** A via is a track whose start == end, carrying drill + via type + layers. */
export class Via extends Track {
	drill = 0;
	viaType: ViaType = ViaType.THROUGH;
	/** Span layers: top/bottom via layer ids (KiCad's via layer pair). */
	topLayer: PcbLayerId = PcbLayerId.F_Cu;
	bottomLayer: PcbLayerId = PcbLayerId.B_Cu;

	constructor(parent: EdaItem | null = null, uuid?: KicadUuid) {
		super(parent, uuid, KicadT.PCB_VIA_T);
	}

	getDrill(): number { return iuToMM(pcbIuScale, this.drill); }
	setDrill(d: number): void { this.drill = Math.round(d * pcbIuScale.iuPerMM); }
	getViaType(): ViaType { return this.viaType; }
	setViaType(t: ViaType): void { this.viaType = t; }

	// --- painter-compat accessors (mm) ---------------------------------------
	getOrigin(): { x: number; y: number; rotation: number } {
		return { x: iuToMM(pcbIuScale, this.start.x), y: iuToMM(pcbIuScale, this.start.y), rotation: 0 };
	}
	getSize(): { width: number; height: number } {
		return { width: iuToMM(pcbIuScale, this.width), height: iuToMM(pcbIuScale, this.width) };
	}
	getLayers(): string[] {
		return [layerNameFromId(this.topLayer), layerNameFromId(this.bottomLayer)];
	}

	override clone(): Via {
		const v = new Via(this.parent, this.uuid);
		v.start = this.start.clone();
		v.end = this.end.clone();
		v.width = this.width;
		v.drill = this.drill;
		v.viaType = this.viaType;
		v.topLayer = this.topLayer;
		v.bottomLayer = this.bottomLayer;
		v.setLayer(this.getLayerId());
		v.setNet(this.getNet());
		return v;
	}
}
