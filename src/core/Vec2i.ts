/**
 * Integer 2D vector — TS port of KiCad's VECTOR2I (kimath math/vector2.h).
 * Coordinates are in internal units (IU). All operations that return a vector
 * are pure (no in-place mutation), mirroring KiCad's value semantics.
 */
export class Vec2i {
	x: number;
	y: number;

	constructor(x = 0, y = 0) {
		this.x = x;
		this.y = y;
	}

	clone(): Vec2i {
		return new Vec2i(this.x, this.y);
	}

	/** True if both components are equal. */
	equals(other: Vec2i): boolean {
		return this.x === other.x && this.y === other.y;
	}

	/** Euclidean norm. */
	get magnitude(): number {
		return Math.hypot(this.x, this.y);
	}

	get squaredMagnitude(): number {
		return this.x * this.x + this.y * this.y;
	}

	/** Squared Euclidean distance to another point (KiCad's SquaredEuclideanNorm). */
	distSq(other: Vec2i): number {
		const dx = this.x - other.x;
		const dy = this.y - other.y;
		return dx * dx + dy * dy;
	}

	add(b: Vec2i): Vec2i {
		return new Vec2i(this.x + b.x, this.y + b.y);
	}

	sub(b: Vec2i): Vec2i {
		return new Vec2i(this.x - b.x, this.y - b.y);
	}

	negate(): Vec2i {
		return new Vec2i(-this.x, -this.y);
	}

	multiply(s: number): Vec2i {
		return new Vec2i(Math.round(this.x * s), Math.round(this.y * s));
	}

	/** Component-wise product (KiCad's VECTOR2I * VECTOR2I). */
	scale(b: Vec2i): Vec2i {
		return new Vec2i(this.x * b.x, this.y * b.y);
	}

	dividedBy(d: number): Vec2i {
		return new Vec2i(Math.round(this.x / d), Math.round(this.y / d));
	}

	/** Rotate by an angle in degrees (0/90/180/270 stay integer-exact). */
	rotate(degrees: number): Vec2i {
		const cos = Math.cos((degrees * Math.PI) / 180);
		const sin = Math.sin((degrees * Math.PI) / 180);
		return new Vec2i(
			Math.round(this.x * cos - this.y * sin),
			Math.round(this.x * sin + this.y * cos)
		);
	}

	dot(b: Vec2i): number {
		return this.x * b.x + this.y * b.y;
	}

	cross(b: Vec2i): number {
		return this.x * b.y - this.y * b.x;
	}

	/** True if this lies strictly inside `aStart..aEnd` (KiCad's Within). */
	within(aStart: Vec2i, aEnd: Vec2i): boolean {
		return this.x >= aStart.x && this.x <= aEnd.x && this.y >= aStart.y && this.y <= aEnd.y;
	}

	equals(b: Vec2i): boolean {
		return this.x === b.x && this.y === b.y;
	}

	static fromPoint(p: { x: number; y: number }): Vec2i {
		return new Vec2i(p.x, p.y);
	}

	toString(): string {
		return `(${ this.x }, ${ this.y })`;
	}
}
