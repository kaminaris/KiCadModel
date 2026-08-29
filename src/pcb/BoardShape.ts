/**
 * BoardShape — TS port of KiCad's PCB_SHAPE (pcbnew/pcb_shape.h). A
 * standalone board-level graphic: gr_line/gr_rect/gr_circle/gr_arc/gr_poly/
 * gr_curve. BOARD_CONNECTED_ITEM in real KiCad (a shape CAN carry a net,
 * rare but real — confirmed via kicad-io's WithGrShapeFillNet mixin).
 *
 * Geometry conventions (confirmed against kicad-io's element classes, NOT
 * assumed from the schematic side, which differs):
 *  - CIRCLE is `(center x y)(end x y)` — a point ON the circle, NOT a
 *    scalar radius like schematic circles.
 *  - ARC is `(start)(mid)(end)` — same 3-point form as schematic.
 *  - RECTANGLE is `(start)(end)`.
 *  - POLY/BEZIER are `(pts (xy ..)...)`.
 *  - Fill is a bare `(fill yes|no|hatch|reverse_hatch|cross_hatch)`
 *    attribute, never schematic's nested `(fill (type ...))`.
 */
import { BoardConnectedItem } from './BoardConnectedItem';
import { KicadT, PcbLayerId } from '../core/types';
import { Vec2i } from '../core/Vec2i';
import { Box2i } from '../core/Box2i';
import { EdaItem } from '../core/EdaItem';
import { KicadUuid } from '../core/KicadUuid';
import { iuToMM, pcbIuScale } from '../core/IuScale';

const MM = (iu: number) => iuToMM(pcbIuScale, iu);

export enum BoardShapeType {
	SEGMENT = 0,
	RECTANGLE = 1,
	CIRCLE = 2,
	ARC = 3,
	POLY = 4,
	BEZIER = 5,
	/** `gr_ellipse`/`fp_ellipse` — real KiCad's `SHAPE_T::ELLIPSE` (pcbnew's
	 *  own PCB_SHAPE also unifies this into one class, same as every other
	 *  shape kind here). */
	ELLIPSE = 6,
	/** `gr_ellipse_arc`/`fp_ellipse_arc` — `SHAPE_T::ELLIPSE_ARC`. */
	ELLIPSE_ARC = 7,
}

/** `WithGrShapeFillNet.GrShapeFillMode` parity. */
export type BoardFillMode = 'no' | 'yes' | 'hatch' | 'reverse_hatch' | 'cross_hatch';

export class BoardShape extends BoardConnectedItem {
	shapeKind: BoardShapeType = BoardShapeType.SEGMENT;
	start = new Vec2i(0, 0);
	end = new Vec2i(0, 0);
	/** For ARC: the mid point (start/end shared with the line fields above). */
	mid = new Vec2i(0, 0);
	points: Vec2i[] = [];
	strokeWidth = 0; // IU
	strokeType = 'default';
	fillMode: BoardFillMode = 'no';
	locked = false;
	/** `(radius ...)` on a gr_rect — rounded-corner radius, absolute mm, only
	 *  written when > 0. */
	cornerRadius = 0; // IU
	/** ELLIPSE/ELLIPSE_ARC only — real KiCad's GetLibraryEllipseCenter/
	 *  MajorRadius/MinorRadius/Rotation/StartAngle/EndAngle. `start`/`end`
	 *  above are unused for this shapeKind. */
	ellipseCenter = new Vec2i(0, 0);
	ellipseMajorRadius = 0; // IU
	ellipseMinorRadius = 0; // IU
	ellipseRotationDeg = 0;
	ellipseStartAngleDeg = 0;
	ellipseEndAngleDeg = 360;
	/** Real KiCad's `PCB_SHAPE::SetIsProxyItem()` — marks a SEGMENT/RECTANGLE
	 *  pad-primitive as a UI-only helper item (thermal-spoke direction vector
	 *  / custom-pad number-box), written as `gr_vector`/`gr_bbox` instead of
	 *  `gr_line`/`gr_rect`. Only meaningful inside `Padstack.primitives`. */
	isProxyItem = false;

	constructor(parent: EdaItem | null = null, uuid?: KicadUuid) {
		super(KicadT.PCB_SHAPE_T, parent, PcbLayerId.F_SilkS, uuid);
	}

	getPosition(): Vec2i { return this.start; }
	setPosition(p: Vec2i): void {
		const d = p.sub(this.start);
		this.start = this.start.add(d); this.end = this.end.add(d); this.mid = this.mid.add(d);
		this.points = this.points.map(pt => pt.add(d));
	}

	getUuid(): string { return this.uuid.asString(); }

	getBoundingBox(): Box2i {
		const pts = [this.start, this.end, this.mid, ...this.points];
		if (this.shapeKind === BoardShapeType.CIRCLE) {
			const r = Math.hypot(this.end.x - this.start.x, this.end.y - this.start.y);
			return new Box2i(this.start.x - r, this.start.y - r, r * 2, r * 2).inflate(Math.ceil(this.strokeWidth / 2));
		}
		return Box2i.fromPoints(pts).inflate(Math.ceil(this.strokeWidth / 2));
	}

	move(v: Vec2i): void { this.setPosition(this.start.add(v)); }
	flip(_m: Vec2i, _lr: boolean): void { /* board shapes don't self-flip layer here */ }

	// --- painter-compat accessors (mm) --------------------------------------
	getStartEnd(): { start: { x: number; y: number }; end: { x: number; y: number } } {
		return { start: { x: MM(this.start.x), y: MM(this.start.y) }, end: { x: MM(this.end.x), y: MM(this.end.y) } };
	}
	/** CIRCLE only — the point-on-circle form (NOT schematic's radius scalar). */
	getCenter(): { x: number; y: number } { return { x: MM(this.start.x), y: MM(this.start.y) }; }
	getEnd(): { x: number; y: number } { return { x: MM(this.end.x), y: MM(this.end.y) }; }
	getPoints(): { x: number; y: number }[] {
		const pts = this.points.length ? this.points : [this.start, this.end];
		return pts.map(p => ({ x: MM(p.x), y: MM(p.y) }));
	}
	getStroke(): { width: number; type: string } {
		return { width: MM(this.strokeWidth || 0) || 0.1, type: this.strokeType || 'default' };
	}
	getSimpleChildValue(name: string): unknown {
		// Painter-compat shim: buildGrRect reads a plain (fill yes|no) via
		// this generic accessor — mirror it for the 'fill' key only.
		if (name === 'fill') return this.fillMode === 'yes';
		return undefined;
	}
	getFillMode(): BoardFillMode { return this.fillMode; }
	isLocked(): boolean { return this.locked; }
	setLocked(locked: boolean): void { this.locked = locked; }

	/** Center/radius/sweep-angle form of an ARC (start/mid/end 3-point fit —
	 *  same math as the schematic side's SchShape.getArcCenterRadiusAngles). */
	getArcCenterRadiusAngles(): { centerX: number; centerY: number; radius: number; startAngle: number; endAngle: number } {
		const start = { x: MM(this.start.x), y: MM(this.start.y) };
		const mid = { x: MM(this.mid.x), y: MM(this.mid.y) };
		const end = { x: MM(this.end.x), y: MM(this.end.y) };
		const ax = start.x, ay = start.y, bx = mid.x, by = mid.y, cx = end.x, cy = end.y;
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
		if (forwardStartToMid < forwardStartToEnd) { startAngle = rawStartAngle; endAngle = rawStartAngle + forwardStartToEnd; }
		else { startAngle = rawEndAngle; endAngle = rawEndAngle + (2 * Math.PI - forwardStartToEnd); }
		return { centerX, centerY, radius, startAngle, endAngle };
	}

	// --- painter-compat accessors (mm) — ELLIPSE/ELLIPSE_ARC ----------------
	getEllipseCenter(): { x: number; y: number } { return { x: MM(this.ellipseCenter.x), y: MM(this.ellipseCenter.y) }; }
	getEllipseMajorRadius(): number { return MM(this.ellipseMajorRadius); }
	getEllipseMinorRadius(): number { return MM(this.ellipseMinorRadius); }

	clone(): BoardShape {
		const c = new BoardShape(this.parent, this.uuid);
		c.shapeKind = this.shapeKind;
		c.start = this.start.clone(); c.end = this.end.clone(); c.mid = this.mid.clone();
		c.points = this.points.map(p => p.clone());
		c.strokeWidth = this.strokeWidth; c.strokeType = this.strokeType;
		c.fillMode = this.fillMode; c.locked = this.locked; c.cornerRadius = this.cornerRadius;
		c.ellipseCenter = this.ellipseCenter.clone();
		c.ellipseMajorRadius = this.ellipseMajorRadius; c.ellipseMinorRadius = this.ellipseMinorRadius;
		c.ellipseRotationDeg = this.ellipseRotationDeg;
		c.ellipseStartAngleDeg = this.ellipseStartAngleDeg; c.ellipseEndAngleDeg = this.ellipseEndAngleDeg;
		c.isProxyItem = this.isProxyItem;
		c.setLayer(this.getLayerId());
		c.setNet(this.getNet());
		return c;
	}
}
