/*
 * SchWire — port of eeschema/sch_line.h (SCH_LINE), model/file-format state.
 * A wire or bus connection line; `layer` is LAYER_WIRE / LAYER_BUS.
 *
 * Copyright The KiCad Developers, see AUTHORS.txt for contributors.
 * GPL-2.0-or-later.
 */
import { SCH_LINE_T } from '../core/types';
import { Vec2i } from '../core/Vec2i';
import { Box2i } from '../core/Box2i';
import { SchShape } from './SchShape';
import { SchLayerId } from './types';
import { iuToMM, mmToIU, schIuScale } from '../core/IuScale';

const MM = (iu: number) => iuToMM(schIuScale, iu);
const IUV = (mm: number) => mmToIU(schIuScale, mm);

/** Painter-compat mm origin (mirrors kicad-io's accessors). Small enough to
 *  duplicate per-file (same convention as the local MM/IUV consts above)
 *  rather than introduce a cross-file dependency between otherwise-unrelated
 *  classes just to share one line. */
function mmOrigin(x: number, y: number): { x: number; y: number; rotation: number } {
	return { x: MM(x), y: MM(y), rotation: 0 };
}

export class SchWire extends SchShape {
	/** True if this is a bus line (LAYER_BUS). */
	isBus = false;
	strokeType = 'default';
	strokeWidth = 0;

	constructor(parent: import('../core/EdaItem').EdaItem | null = null, uuid?: import('../core/KicadUuid').KicadUuid, name = 'wire') {
		super(parent, uuid, SCH_LINE_T);
		this.isBus = name === 'bus';
		this.layer = this.isBus ? SchLayerId.LAYER_BUS : SchLayerId.LAYER_WIRE;
	}

	getStartPt(): Vec2i { return this.start; }
	getEndPt(): Vec2i { return this.end; }

	getBoundingBox(): Box2i {
		const pts = this.points.length >= 2 ? this.points : [this.start, this.end];
		return Box2i.fromPoints(pts).inflate(Math.ceil(this.strokeWidth / 2));
	}

	// --- painter-compat (mm) ------------------------------------------------
	getUuid(): string { return this.uuid.asString(); }
	getPoints(): { x: number; y: number }[] {
		const pts = this.points.length ? this.points : [this.start, this.end];
		return pts.map(p => ({ x: MM(p.x), y: MM(p.y) }));
	}
	getStroke(): { width: number; type: string } {
		return { width: MM(this.strokeWidth || 0) || (this.isBus ? 0.3 : 0.15), type: this.strokeType || 'solid' };
	}
	getOrigin(): { x: number; y: number; rotation: number } {
		return mmOrigin(this.start.x, this.start.y);
	}
	/** Setter parity — overrides the inherited SchShape.setOrigin() (which
	 *  computes its delta from `this.pos`) because getOrigin() above reads
	 *  `this.start` instead; a generic caller reading getOrigin() then
	 *  writing setOrigin() must round-trip through the SAME field pair. Not
	 *  actually reached by the main drag path (getPoints/setPoints, inherited
	 *  from SchShape, is checked first and always succeeds for a wire) —
	 *  kept for any direct caller and for consistency with getOrigin(). */
	setOrigin(x: number, y: number): void {
		const dx = IUV(x) - this.start.x, dy = IUV(y) - this.start.y;
		if (dx === 0 && dy === 0) return;
		this.setPosition(this.pos.add(new Vec2i(dx, dy)));
	}
	/** AST tag-name compatibility — see SchShape.name's own doc comment. */
	get name(): string { return this.isBus ? 'bus' : 'wire'; }
	clone(): SchWire {
		const c = new SchWire(this.parent, this.uuid, this.isBus ? 'bus' : 'wire');
		c.start = this.start.clone();
		c.end = this.end.clone();
		c.points = this.points.map(p => p.clone());
		c.strokeWidth = this.strokeWidth;
		c.strokeType = this.strokeType;
		c.layer = this.layer;
		c.unit = this.unit;
		c.bodyStyle = this.bodyStyle;
		c.filled = this.filled;
		return c;
	}
}
