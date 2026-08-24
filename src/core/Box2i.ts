/**
 * Integer axis-aligned bounding box — TS port of KiCad's BOX2I (kimath
 * math/box2.h). Coordinates/lengths in internal units (IU). `left/top` is the
 * low corner; `right/bottom` the exclusive high corner (KiCad: right = GetRight(),
 * bottom = GetBottom() are the maximum INCLUSIVE coords).
 */
import { Vec2i } from './Vec2i';

export class Box2i {
	left = 0;
	top = 0;
	/** Width and height are stored as exact numbers (KiCad's int), right = left + width. */
	width = 0;
	height = 0;

	constructor(left = 0, top = 0, width = 0, height = 0) {
		this.left = left;
		this.top = top;
		this.width = width;
		this.height = height;
	}

	static fromPosSize(pos: Vec2i, size: Vec2i): Box2i {
		return new Box2i(pos.x, pos.y, size.x, size.y);
	}

	/** Bounding box enclosing all the given points. */
	static fromPoints(points: ReadonlyArray<Vec2i>): Box2i {
		if (points.length === 0) return new Box2i();
		let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
		for (const p of points) {
			if (p.x < minX) minX = p.x;
			if (p.y < minY) minY = p.y;
			if (p.x > maxX) maxX = p.x;
			if (p.y > maxY) maxY = p.y;
		}
		return new Box2i(minX, minY, maxX - minX, maxY - minY);
	}

	clone(): Box2i {
		return new Box2i(this.left, this.top, this.width, this.height);
	}

	get right(): number {
		return this.left + this.width;
	}

	get bottom(): number {
		return this.top + this.height;
	}

	get position(): Vec2i {
		return new Vec2i(this.left, this.top);
	}

	get size(): Vec2i {
		return new Vec2i(this.width, this.height);
	}

	get center(): Vec2i {
		return new Vec2i(Math.round(this.left + this.width / 2), Math.round(this.top + this.height / 2));
	}

	/** Whether a point is inside (or on) the box border. */
	contains(p: Vec2i): boolean {
		return p.x >= this.left && p.x <= this.right && p.y >= this.top && p.y <= this.bottom;
	}

	/** Whether this box intersects another (KiCad's Intersects). */
	intersects(other: Box2i): boolean {
		return this.IsIntersecting(other);
	}

	IsIntersecting(other: Box2i): boolean {
		// Zero-size handling mirrors KiCad (which handles degenerate boxes).
		return !(
			this.right < other.left || other.right < this.left
			|| this.bottom < other.top || other.bottom < this.top
		);
	}

	/** Move the box by a delta. */
	offset(delta: Vec2i): this {
		this.left += delta.x;
		this.top += delta.y;
		return this;
	}

	/** Grow (or shrink) on all sides by a margin. */
	inflate(margin: number): this {
		this.left -= margin;
		this.top -= margin;
		this.width += 2 * margin;
		this.height += 2 * margin;
		return this;
	}

	/** The union of this box and another. */
	merge(other: Box2i): this {
		if (other.width === 0 && other.height === 0) return this;
		if (this.width === 0 && this.height === 0) {
			this.left = other.left;
			this.top = other.top;
			this.width = other.width;
			this.height = other.height;
			return this;
		}
		const l = Math.min(this.left, other.left);
		const t = Math.min(this.top, other.top);
		const r = Math.max(this.right, other.right);
		const b = Math.max(this.bottom, other.bottom);
		this.left = l;
		this.top = t;
		this.width = r - l;
		this.height = b - t;
		return this;
	}

	normalize(): this {
		if (this.width < 0) {
			this.left += this.width;
			this.width = -this.width;
		}
		if (this.height < 0) {
			this.top += this.height;
			this.height = -this.height;
		}
		return this;
	}

	toString(): string {
		return `[(${ this.left },${ this.top })-(${ this.right },${ this.bottom })]`;
	}
}
