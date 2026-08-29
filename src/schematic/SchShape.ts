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
import { iuToMM, mmToIU, schIuScale } from '../core/IuScale';
import { SchFillType, SchRgba, rgbaCss } from './SchColor';

const mmShape = (iu: number) => iuToMM(schIuScale, iu);
const iuShape = (mm: number) => mmToIU(schIuScale, mm);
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
	/** Pre-existing bug fixed here: `Vec2i` is immutable ("All operations
	 *  that return a vector are pure (no in-place mutation)" — its own doc
	 *  comment), but this previously called `.add(d)` as a bare statement on
	 *  start/end/radius/center without reassigning the result — computing
	 *  and immediately discarding it. Only `pos` (via `=`) and `points` (via
	 *  `.map()`, whose result WAS assigned) ever actually moved; every other
	 *  field silently stayed put on every setPosition() call. Surfaced by
	 *  the new setPoints()/setOrigin() setters below, which depend on this
	 *  moving every field together — a circle dragged via the live app's
	 *  generic translate path shifted `pos` but visibly stayed in place
	 *  (rendering reads center/radius, never pos, for a circle). */
	setPosition(p: Vec2i): void {
		const d = p.sub(this.pos);
		this.start = this.start.add(d);
		this.end = this.end.add(d);
		this.radius = this.radius.add(d);
		this.center = this.center.add(d);
		this.points = this.points.map(pt => pt.add(d));
		this.pos = p.clone();
	}

	getUuid(): string { return this.uuid.asString(); }

	/** AST tag-name compatibility — some KicadRenderSession gesture gates
	 *  (`resizeElementBoundsById`'s per-element-kind dispatch, this file's
	 *  own curveAnchorsFor) check `el.name === 'rectangle'`/`'polyline'`/etc.
	 *  directly rather than duck-typing a capability, so a model shape needs
	 *  to answer the same string a real KicadElementRect/Circle/Arc/Polyline/
	 *  Bezier/Line would. `SchWire` (SchWire.ts) / `SchLine` (below) override
	 *  this with their own 'wire'/'bus'/'notes' identity instead. */
	get name(): string {
		switch (this.shapeKind) {
			case SchShapeType.RECTANGLE: return 'rectangle';
			case SchShapeType.CIRCLE: return 'circle';
			case SchShapeType.ARC: return 'arc';
			case SchShapeType.POLY: return 'polyline';
			case SchShapeType.BEZIER: return 'bezier';
			default: return 'line';
		}
	}

	clone(): SchShape { return this.cloneItem(); }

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
	/** Setter parity for live editing — this is a fallback path only:
	 *  getPoints()/setPoints() below is reached first by every generic
	 *  duck-typed drag caller (translateElementGeometry etc.) since
	 *  getPoints() is unconditionally defined for a SchShape, so setOrigin
	 *  here mainly exists for any caller that reads/writes origin directly
	 *  (matching kicad-io's own WithOrigin-mixed shape classes). Absolute
	 *  reposition via setPosition(), which already moves every relevant
	 *  field (start/end/center/radius/points) together correctly regardless
	 *  of shapeKind. */
	setOrigin(x: number, y: number): void {
		this.setPosition(new Vec2i(iuShape(x), iuShape(y)));
	}
	getPoints(): { x: number; y: number }[] {
		const pts = this.points.length ? this.points : [this.start, this.end];
		return pts.map(p => ({ x: mmShape(p.x), y: mmShape(p.y) }));
	}
	/** Setter parity for live editing. `translateElementGeometry` (uniform
	 *  shift) and `rotateElementGeometry`/`mirrorElementGeometry` (each
	 *  point moves by a DIFFERENT amount around a shared pivot) both go
	 *  through this same generic points-branch, since `getPoints()` above
	 *  is unconditionally defined for every SchShape. For POLY/BEZIER
	 *  (whose `points` field IS the real geometry) and SEGMENT/RECTANGLE
	 *  (whose `start`/`end` ARE the real geometry, per `getPoints()`'s own
	 *  `[start, end]` fallback), the given array is applied directly — this
	 *  fixes a real bug: the previous "derive one delta from point[0], call
	 *  setPosition()" approach only worked for a UNIFORM shift; a rotation
	 *  around point[0] leaves point[0] itself unmoved (rotating a point
	 *  around itself is a no-op), so the derived delta was always (0,0),
	 *  silently dropping every OTHER point's real movement — a rectangle
	 *  "rotated" via this path never actually moved at all. Found via
	 *  Phase 4 pass 6's symbol-body-item shadow-verify, the first thing to
	 *  actually rotate/mirror a model shape (translate's own uniform-shift
	 *  case happened to work either way, so this went unnoticed until now).
	 *  ARC and CIRCLE are deliberately excluded and keep the old delta-only
	 *  behavior. ARC: its `start`/`end` also fall out of `getPoints()`'s
	 *  2-point fallback, but its real geometry is 3 points (start/mid/end,
	 *  mid stored in `center` — see getStartMidEnd()) — writing only 2
	 *  rotated points into start/end without also rotating `center` would
	 *  leave the arc's bulge point stale, corrupting its shape rather than
	 *  just failing to move it. CIRCLE: its real geometry is `center`/
	 *  `radius`, never `start`/`end` (confirmed by a regression this
	 *  exclusion fixes — a plain translate/drag on a root-level circle
	 *  needs the delta-then-setPosition() path to move `center`+`radius`
	 *  together; direct-writing degenerate start/end left the circle
	 *  visually stuck in place on drag). For both, rotate/mirror's own
	 *  no-op-on-a-circle / no-op-because-pivot-is-fixed expectations still
	 *  hold via the delta path (a pivot rotated/mirrored around itself always
	 *  yields dx=dy=0). Properly dispatching arcs/circles to
	 *  getStartMidEnd()/getCenter() instead needs getPoints() to stop being
	 *  unconditionally present for every shapeKind (a bigger, separate
	 *  change) — not fixed in this pass. */
	setPoints(points: { x: number; y: number }[]): void {
		if (points.length === 0) return;
		if (this.shapeKind === SchShapeType.ARC || this.shapeKind === SchShapeType.CIRCLE) {
			const cur = this.getPoints();
			if (cur.length === 0) return;
			const dx = iuShape(points[0]!.x) - iuShape(cur[0]!.x);
			const dy = iuShape(points[0]!.y) - iuShape(cur[0]!.y);
			if (dx === 0 && dy === 0) return;
			this.setPosition(this.pos.add(new Vec2i(dx, dy)));
			return;
		}
		if (this.points.length) {
			this.points = points.map(p => new Vec2i(iuShape(p.x), iuShape(p.y)));
			this.pos = this.points[0]!.clone();
			return;
		}
		if (points.length >= 2) {
			this.start = new Vec2i(iuShape(points[0]!.x), iuShape(points[0]!.y));
			this.end = new Vec2i(iuShape(points[1]!.x), iuShape(points[1]!.y));
			this.pos = this.start.clone();
		}
	}
	getStartEnd(): { start: { x: number; y: number }; end: { x: number; y: number } } {
		return { start: { x: mmShape(this.start.x), y: mmShape(this.start.y) }, end: { x: mmShape(this.end.x), y: mmShape(this.end.y) } };
	}
	/** Setter parity for live editing (endpoint-handle resize — a LINE/RECT
	 *  reshape, not a whole-shape translate, so this writes start/end
	 *  directly rather than delegating to setPosition()). */
	setStartEnd(sx: number, sy: number, ex: number, ey: number): void {
		this.start = new Vec2i(iuShape(sx), iuShape(sy));
		this.end = new Vec2i(iuShape(ex), iuShape(ey));
	}
	getCenter(): { x: number; y: number } { return { x: mmShape(this.center.x || this.pos.x), y: mmShape(this.center.y || this.pos.y) }; }
	/** Setter parity for live editing (CIRCLE center-handle drag) — moves
	 *  `radius` by the SAME delta so the circle's actual radius (the
	 *  distance between `center` and `radius`, per getRadius()) is
	 *  unchanged; only the center-radius-handle resize path (setRadius,
	 *  below) is meant to change the radius itself. */
	setCenter(x: number, y: number): void {
		const newCenter = new Vec2i(iuShape(x), iuShape(y));
		const d = newCenter.sub(this.center);
		this.radius = this.radius.add(d);
		this.center = newCenter;
	}
	getRadius(): number {
		const r = Number(Math.hypot(this.radius.x - this.center.x, this.radius.y - this.center.y) || this.radius.x || 0);
		return mmShape(r);
	}
	/** Setter parity for live editing (CIRCLE radius-handle drag) — rescales
	 *  the existing center->radius vector's length, preserving its angle
	 *  (a circle is rotationally symmetric, so the angle has no visual
	 *  effect, but preserving it keeps the stored radius point stable
	 *  across repeated small drags instead of snapping to a fixed axis). */
	setRadius(r: number): void {
		const rIu = iuShape(r);
		const dx = this.radius.x - this.center.x, dy = this.radius.y - this.center.y;
		const curLen = Math.hypot(dx, dy);
		const angle = curLen > 0 ? Math.atan2(dy, dx) : 0;
		this.radius = new Vec2i(this.center.x + Math.round(rIu * Math.cos(angle)), this.center.y + Math.round(rIu * Math.sin(angle)));
	}
	getStroke(): { width: number; type: string } {
		return { width: mmShape(this.strokeWidth || 0) || 0.15, type: this.strokeType || 'solid' };
	}
	/** Setter parity for live editing (property panel's Border section —
	 *  `KicadRenderSession.mutateElementByPaintId()`, which has no gate of
	 *  its own to widen, just needed this method to exist). Matches
	 *  kicad-io's `WithStroke.setStroke(width, type)` signature exactly. */
	setStroke(width: number, type = 'default'): void {
		this.strokeWidth = iuShape(width);
		this.strokeType = type;
	}
	getStrokeColorOverride(): string | undefined { return rgbaCss(this.strokeColor); }
	/** Setter parity — matches kicad-io's `WithStroke.setStrokeColor(r,g,b,a)`
	 *  (0-255 RGB, 0-1 alpha). */
	setStrokeColor(r: number, g: number, b: number, a: number): void { this.strokeColor = { r, g, b, a }; }
	getFill(): SchFillType { return this.fillType; }
	/** Setter parity — matches kicad-io's `WithFill.setFill(type)`; also
	 *  keeps the boolean `filled` flag (read by some painters/hit-testers
	 *  directly) consistent with the type, same rule the parser itself
	 *  already applies (`s.filled = s.fillType !== 'none'`). */
	setFill(type: SchFillType): void {
		this.fillType = type;
		this.filled = type !== 'none';
	}
	getFillColorOverride(): string | undefined { return rgbaCss(this.fillColor); }
	/** Setter parity — matches kicad-io's `WithFill.setFillColor(r,g,b,a)`. */
	setFillColor(r: number, g: number, b: number, a: number): void { this.fillColor = { r, g, b, a }; }
	getStartMidEnd(): { start: { x: number; y: number }; mid: { x: number; y: number }; end: { x: number; y: number } } {
		const mid = this.points.length >= 3 ? this.points[1]! : this.center;
		return {
			start: { x: mmShape(this.start.x), y: mmShape(this.start.y) },
			mid: { x: mmShape(mid.x), y: mmShape(mid.y) },
			end: { x: mmShape(this.end.x), y: mmShape(this.end.y) },
		};
	}
	/** Setter parity for live editing (ARC reshape via its 3 points) — mirrors
	 *  the parser's own storage convention: `center` holds the arc's MID
	 *  point (see getStartMidEnd()'s own doc comment), not a geometric
	 *  center. */
	setStartMidEnd(sx: number, sy: number, mx: number, my: number, ex: number, ey: number): void {
		this.start = new Vec2i(iuShape(sx), iuShape(sy));
		this.center = new Vec2i(iuShape(mx), iuShape(my));
		this.end = new Vec2i(iuShape(ex), iuShape(ey));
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
