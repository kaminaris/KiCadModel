/*
 * SCH_SHAPE / SCH_LINE / SCH_BUS_ENTRY — port of eeschema/sch_shape.h,
 * sch_line.h, sch_bus_entry.h. A discriminated union of the simple graphics:
 * line segment, rectangle, circle, arc, append (poly), bezier.
 *
 * Copyright The KiCad Developers, see AUTHORS.txt for contributors.
 * GPL-2.0-or-later.
 */
import { SchematicItem } from './SchematicItem';
import { SCH_SHAPE_T } from '../core/types';
import { Box2i } from '../core/Box2i';
import { Vec2i } from '../core/Vec2i';
import { iuToMM, schIuScale } from '../core/IuScale';
import { SchFillType, SchRgba, rgbaCss } from './SchColor';

const mmShape = (iu: number) => iuToMM(schIuScale, iu);
const mmOriginShape = (x: number, y: number) => ({ x: mmShape(x), y: mmShape(y), rotation: 0 });

export enum SchShapeType {
	SEGMENT = 0,
	RECTANGLE = 1,
	CIRCLE = 2,
	ARC = 3,
	POLY = 4,
	BEZIER = 5,
}

/** A single graphic item: a line, rect, circle, arc, poly or bezier. */
export class SchShape extends SchematicItem {
	shapeKind: SchShapeType = SchShapeType.SEGMENT;
	/** For SEGMENT/RECT: ends; RECTANGLE uses top-left+bottom-right. */
	start = new Vec2i(0, 0);
	end = new Vec2i(0, 0);
	/** For CIRCLE: center (pos) + radius point. */
	radius = new Vec2i(0, 0);
	/** For ARC: center, start point, mid point (takes 3 points). */
	center = new Vec2i(0, 0);
	/// For POLY/BEZIER: the points.
	points: Vec2i[] = [];
	strokeWidth = 0; // IU
	strokeType = 'default';
	strokeColor?: SchRgba;
	/** Fill mode: true if the shape is filled (outline too). */
	filled = false;
	fillType: SchFillType = 'none';
	fillColor?: SchRgba;

	constructor(parent: import('../core/EdaItem').EdaItem | null = null, uuid?: import('../core/KicadUuid').KicadUuid, type = SCH_SHAPE_T) {
		super(type, parent, undefined, 0, 0, uuid);
	}

	getPosition(): Vec2i { return this.pos; }
	setPosition(p: Vec2i): void {
		const d = p.sub(this.pos);
		this.start.add(d); this.end.add(d); this.radius.add(d); this.center.add(d);
		this.points = this.points.map(pt => pt.add(d));
		this.pos = p.clone();
	}

	getUuid(): string { return this.uuid.asString(); }

	cloneItem(): SchShape {
		const c = new (this.constructor as new (...a: any[]) => SchShape)(this.parent, this.uuid);
		c.shapeKind = this.shapeKind;
		c.start = this.start.clone();
		c.end = this.end.clone();
		c.radius = this.radius.clone();
		c.center = this.center.clone();
		c.points = this.points.map(p => p.clone());
		c.strokeWidth = this.strokeWidth;
		c.strokeType = this.strokeType;
		c.strokeColor = this.strokeColor ? { ...this.strokeColor } : undefined;
		c.filled = this.filled;
		c.fillType = this.fillType;
		c.fillColor = this.fillColor ? { ...this.fillColor } : undefined;
		c.pos = this.pos.clone();
		c.layer = this.layer;
		c.unit = this.unit;
		c.bodyStyle = this.bodyStyle;
		return c;
	}

	// --- painter-compat accessors (mm, mirrors kicad-io symbol shapes) ------
	getOrigin(): { x: number; y: number; rotation: number } { return mmOriginShape(this.pos.x, this.pos.y); }
	getPoints(): { x: number; y: number }[] {
		const pts = this.points.length ? this.points : [this.start, this.end];
		return pts.map(p => ({ x: mmShape(p.x), y: mmShape(p.y) }));
	}
	getStartEnd(): { start: { x: number; y: number }; end: { x: number; y: number } } {
		return { start: { x: mmShape(this.start.x), y: mmShape(this.start.y) }, end: { x: mmShape(this.end.x), y: mmShape(this.end.y) } };
	}
	getCenter(): { x: number; y: number } { return { x: mmShape(this.center.x || this.pos.x), y: mmShape(this.center.y || this.pos.y) }; }
	getRadius(): number {
		const r = Number(Math.hypot(this.radius.x - this.center.x, this.radius.y - this.center.y) || this.radius.x || 0);
		return mmShape(r);
	}
	getStroke(): { width: number; type: string } {
		return { width: mmShape(this.strokeWidth || 0) || 0.15, type: this.strokeType || 'solid' };
	}
	getStrokeColorOverride(): string | undefined { return rgbaCss(this.strokeColor); }
	getFill(): SchFillType { return this.fillType; }
	getFillColorOverride(): string | undefined { return rgbaCss(this.fillColor); }
	getStartMidEnd(): { start: { x: number; y: number }; mid: { x: number; y: number }; end: { x: number; y: number } } {
		const mid = this.points.length >= 3 ? this.points[1]! : this.center;
		return {
			start: { x: mmShape(this.start.x), y: mmShape(this.start.y) },
			mid: { x: mmShape(mid.x), y: mmShape(mid.y) },
			end: { x: mmShape(this.end.x), y: mmShape(this.end.y) },
		};
	}

	/** Center/radius/sweep-angle form of an ARC (start/mid/end stored via
	 *  getStartMidEnd() — ARC repurposes `center` to hold `mid`, matching
	 *  the file's own 3-point representation). Direct port of kicad-io's
	 *  WithStartMidEnd.getArcCenterRadiusAngles(): picks whichever of the
	 *  two circles through start/end actually passes through mid, sweeping
	 *  forward (increasing angle). */
	getArcCenterRadiusAngles(invert = false): { centerX: number; centerY: number; radius: number; startAngle: number; endAngle: number } {
		const { start, mid, end } = this.getStartMidEnd();
		const ax = invert ? start.x * -1 : start.x, ay = start.y;
		const bx = invert ? mid.x * -1 : mid.x, by = mid.y;
		const cx = invert ? end.x * -1 : end.x, cy = end.y;
		const d = 2 * (ax * (by - cy) + bx * (cy - ay) + cx * (ay - by));
		if (Math.abs(d) < 1e-10) throw new Error('Points are collinear, cannot form an arc');
		const centerX = ((ax * ax + ay * ay) * (by - cy) + (bx * bx + by * by) * (cy - ay) + (cx * cx + cy * cy) * (ay - by)) / d;
		const centerY = ((ax * ax + ay * ay) * (cx - bx) + (bx * bx + by * by) * (ax - cx) + (cx * cx + cy * cy) * (bx - ax)) / d;
		const radius = Math.hypot(ax - centerX, ay - centerY);
		const angleOf = (x: number, y: number) => Math.atan2(y - centerY, x - centerX);
		const rawStartAngle = angleOf(ax, ay), rawMidAngle = angleOf(bx, by), rawEndAngle = angleOf(cx, cy);
		const normalize = (a: number) => ((a % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
		const forward = (from: number, to: number) => normalize(to - from);
		const forwardStartToMid = forward(rawStartAngle, rawMidAngle);
		const forwardStartToEnd = forward(rawStartAngle, rawEndAngle);
		let startAngle: number, endAngle: number;
		if (forwardStartToMid < forwardStartToEnd) {
			startAngle = rawStartAngle;
			endAngle = rawStartAngle + forwardStartToEnd;
		}
		else {
			startAngle = rawEndAngle;
			endAngle = rawEndAngle + (2 * Math.PI - forwardStartToEnd);
		}
		return { centerX, centerY, radius, startAngle, endAngle };
	}

	getBoundingBox(): Box2i {
		const pts: Vec2i[] = [this.start, this.end, this.center, this.radius, this.pos].filter(p => p !== null);
		pts.push(...this.points);
		return Box2i.fromPoints(pts).inflate(Math.ceil(this.strokeWidth / 2));
	}

	/** Returns the bounding box of a set of points. */
	static fromPoints(pts: Vec2i[]): Box2i {
		return Box2i.fromPoints(pts);
	}
}

/** A wire/bus/notes line (SCH_LINE). `layer` is LAYER_WIRE / LAYER_BUS / LAYER_NOTES. */
export class SchLine extends SchShape {
	getPos(): Vec2i { return this.start; }
	getPosition(): Vec2i { return this.start; }
	setPosition(p: Vec2i): void {
		const d = p.sub(this.pos);
		this.start = this.start.add(d);
		this.end = this.end.add(d);
		this.pos = p.clone();
	}
	getBoundingBox(): Box2i {
		return Box2i.fromPoints([this.start, this.end]).inflate(Math.ceil(this.strokeWidth / 2));
	}
}
