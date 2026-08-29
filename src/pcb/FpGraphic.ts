/**
 * FpGraphic — a lightweight footprint graphic item (fp_line/fp_rect/fp_circle/
 * fp_arc/fp_poly/fp_text). Modeled as a discriminated union with the geometry
 * in footprint-local space (mm→IU); `getBoundingBox(transform)` maps into board
 * space via the footprint transform.
 */
import { Vec2i } from '../core/Vec2i';
import { Box2i } from '../core/Box2i';
import { PcbLayerId } from '../core/types';
import { TransformTrs } from './TransformTrs';

export type FpGraphic =
	| FpLine
	| FpRect
	| FpCircle
	| FpArc
	| FpPoly
	| FpBezier
	| FpText
	| FpTextBox
	| FpGraphicUnknown;

export interface FpLine {
	kind: 'line';
	layer: PcbLayerId;
	start: Vec2i;
	end: Vec2i;
	width: number;
}
export interface FpRect {
	kind: 'rect';
	layer: PcbLayerId;
	start: Vec2i;
	end: Vec2i;
	width: number;
	filled: boolean;
}
export interface FpCircle {
	kind: 'circle';
	layer: PcbLayerId;
	center: Vec2i;
	radius: number;
	width: number;
	filled: boolean;
}
export interface FpArc {
	kind: 'arc';
	layer: PcbLayerId;
	start: Vec2i;
	mid: Vec2i;
	end: Vec2i;
	width: number;
}
export interface FpPoly {
	kind: 'poly';
	layer: PcbLayerId;
	points: Vec2i[];
	width: number;
	filled: boolean;
}
/** `fp_curve` — a 4-point Bezier (same `(pts (xy..)x4)` grammar as `fp_poly`,
 *  disambiguated by kind/shapeKind alone, same as the board-level `gr_curve`
 *  vs `gr_poly` split). */
export interface FpBezier {
	kind: 'bezier';
	layer: PcbLayerId;
	points: Vec2i[];
	width: number;
}
export interface FpText {
	kind: 'text';
	layer: PcbLayerId;
	pos0: Vec2i;
	text: string;
	orientationDegrees: number;
	fontSize: Vec2i;
	fontThickness: number;
	justifyX: string;
	justifyY: string;
	hide: boolean;
}
/** `fp_text_box` — same `PCB_TEXTBOX` grammar as the board-level
 *  `gr_text_box` (see `BoardTextBox.ts`), just footprint-parented and in
 *  footprint-local coordinates. */
export interface FpTextBox {
	kind: 'textbox';
	layer: PcbLayerId;
	start: Vec2i;
	end: Vec2i;
	value: string;
	angleDeg: number;
	margins: [number, number, number, number];
	fontSize: Vec2i;
	fontThickness: number;
	isBold: boolean;
	isItalic: boolean;
	hJustify: -1 | 0 | 1;
	vJustify: -1 | 0 | 1;
	strokeWidth: number;
	strokeType: string;
	border: boolean;
	knockout: boolean;
}
export interface FpGraphicUnknown {
	kind: 'unknown';
	layer: PcbLayerId;
}

export function fpGraphicBBox(g: FpGraphic, t: TransformTrs): Box2i {
	const box = new Box2i();
	if (g.kind === 'line') {
		box.merge(Box2i.fromPosSize(new Vec2i(Math.min(g.start.x, g.end.x), Math.min(g.start.y, g.end.y)), new Vec2i(Math.abs(g.end.x - g.start.x), Math.abs(g.end.y - g.start.y))));
	}
	else if (g.kind === 'rect') {
		box.merge(Box2i.fromPosSize(new Vec2i(Math.min(g.start.x, g.end.x), Math.min(g.start.y, g.end.y)), new Vec2i(Math.abs(g.end.x - g.start.x), Math.abs(g.end.y - g.start.y))));
	}
	else if (g.kind === 'circle') {
		box.merge(Box2i.fromPosSize(g.center.sub(new Vec2i(g.radius, g.radius)), new Vec2i(g.radius * 2, g.radius * 2)));
	}
	else if (g.kind === 'arc') {
		for (const p of [g.start, g.mid, g.end]) box.merge(Box2i.fromPosSize(p, new Vec2i(0, 0)));
	}
	else if (g.kind === 'poly' || g.kind === 'bezier') {
		for (const p of g.points) box.merge(Box2i.fromPosSize(p, new Vec2i(0, 0)));
	}
	else if (g.kind === 'text') {
		const p = t.apply(g.pos0);
		box.merge(Box2i.fromPosSize(p.add(new Vec2i(-g.fontSize.x, -g.fontSize.y)), new Vec2i(g.fontSize.x * 2, g.fontSize.y * 2)));
	}
	else if (g.kind === 'textbox') {
		box.merge(Box2i.fromPosSize(new Vec2i(Math.min(g.start.x, g.end.x), Math.min(g.start.y, g.end.y)), new Vec2i(Math.abs(g.end.x - g.start.x), Math.abs(g.end.y - g.start.y))));
	}
	return box;
}
