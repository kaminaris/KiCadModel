/**
 * TransformTrs — TS port of KiCad's TRANSFORM_TRS (math/transform_trs.h),
 * the translate-rotate-scale transform a footprint applies to its contents.
 * A footprint's pads/graphics live in footprint-local space; the transform
 * maps them to board space.
 */
import { Vec2i } from '../core/Vec2i';

export class TransformTrs {
	translate = new Vec2i(0, 0);
	rotateDegrees = 0;
	scaleX = 1;
	scaleY = 1;

	getTranslate(): Vec2i {
		return this.translate;
	}

	getRotate(): number {
		return this.rotateDegrees;
	}

	static rotation(degrees: number): TransformTrs {
		const t = new TransformTrs();
		t.rotateDegrees = degrees;
		return t;
	}

	/** Apply this transform to a point in local (footprint) space. */
	apply(p: Vec2i): Vec2i {
		const cos = Math.cos((this.rotateDegrees * Math.PI) / 180);
		const sin = Math.sin((this.rotateDegrees * Math.PI) / 180);
		const sx = p.x * this.scaleX;
		const sy = p.y * this.scaleY;
		return new Vec2i(
			Math.round(this.translate.x + sx * cos - sy * sin),
			Math.round(this.translate.y + sx * sin + sy * cos),
		);
	}

	/** Inverse-translate a board-space point into footprint-local space. */
	applyReverse(p: Vec2i): Vec2i {
		const cos = Math.cos((this.rotateDegrees * Math.PI) / 180);
		const sin = Math.sin((this.rotateDegrees * Math.PI) / 180);
		const dx = p.x - this.translate.x;
		const dy = p.y - this.translate.y;
		// Rotate back by -angle.
		const rx = dx * cos + dy * sin;
		const ry = -dx * sin + dy * cos;
		return new Vec2i(Math.round(rx / this.scaleX), Math.round(ry / this.scaleY));
	}
}
