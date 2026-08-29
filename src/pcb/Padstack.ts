/**
 * PadStack — TS port of KiCad's PADSTACK (pcbnew/padstack.h).
 *
 * A padstack carries per-copper-layer shape/size data for a pad, plus
 * drill/offset/clearance/quasi-pad flags. Layer-independent members are kept
 * directly; per-layer shape/size/offset maps default to the anchor values.
 */
import { PcbLayerId } from '../core/types';
import { Vec2i } from '../core/Vec2i';
import { LayerSet } from './LayerSet';
import { BoardShape } from './BoardShape';

export const enum PAD_SHAPE {
	CIRCLE = 0,
	RECTANGLE = 1,
	OVAL = 2,
	TRAPEZOID = 3,
	ROUNDRECT = 4,
	CHAMFERED_RECT = 5,
	CUSTOM = 6,
}

export const enum PAD_ROUNDRECT_RADIUS_MODE {
	FORGED = 0, // uses m_SizeScale or m_SizeRadiusRatio
}

export const enum PAD_ATTRIB {
	PTH = 0,
	SMD = 1,
	CONNECT = 2, // "connector" pads, previously "Jumper"
	NPTH = 3,
	HEATSINK = 4,
	PRESSFIT = 5,
}

export const enum PAD_DRILL_SHAPE {
	CIRCLE = 0,
	OBLONG = 1,
}

export const enum UNCONNECTED_LAYER_MODE {
	CONNECT_ALL = 0,
	CONNECT_OUTLINE = 1,
	CONNECT_NO = 2,
}

export const enum CUSTOM_SHAPE_ZONE_MODE {
	DIODE = 0,
	OUTLINE = 1,
	CONVEXHULL = 2,
}

export const enum ZONE_CONNECTION {
	INHERIT = 0,
	FULL = 1,
	THERMAL = 2,
	NONE = 3,
	THT_THERMAL = 4,
}

export class PadLayerInfo {
	shape: PAD_SHAPE = PAD_SHAPE.CIRCLE;
	size: Vec2i = new Vec2i(0, 0);
	offset: Vec2i = new Vec2i(0, 0);
	delta: Vec2i = new Vec2i(0, 0); // trapezoid delta
	radiusRatio = 0; // roundrect radius scale
	shockleyRadius = 0;
	chamferWidthRatio = 0;
	chamferPositions = 0;
	/** custom pad primitive set (optional; a flat list of {type,data}). */
	custom = null as unknown;
}

export class Padstack {
	/** Anchor values (KiCad's m_padState / per-layer default). */
	anchorSize: Vec2i = new Vec2i(0, 0);
	anchorShape: PAD_SHAPE = PAD_SHAPE.CIRCLE;
	anchorOffset: Vec2i = new Vec2i(0, 0);

	private layers: Map<PcbLayerId, PadLayerInfo> = new Map();

	setLayerInfo(layer: PcbLayerId, info: PadLayerInfo): void {
		this.layers.set(layer, info);
	}

	/** Per-layer info, or a synthesized default from the anchor if absent. */
	getLayerInfo(layer: PcbLayerId): PadLayerInfo {
		const hit = this.layers.get(layer);
		if (hit) return hit;
		return {
			shape: this.anchorShape,
			size: new Vec2i(this.anchorSize.x, this.anchorSize.y),
			offset: new Vec2i(this.anchorOffset.x, this.anchorOffset.y),
			delta: new Vec2i(0, 0),
			radiusRatio: this.anchorRoundRectRadiusRatio,
			shockleyRadius: 0,
			chamferWidthRatio: 0,
			chamferPositions: 0,
			custom: null,
		};
	}

	anchorRoundRectRadiusRatio = 0;

	/** CUSTOM shape only — `(options (clearance ...)(anchor ...))` +
	 *  `(primitives ...)` (KiCad's `PAD::GetPrimitives`/`m_customShapeInZoneOpt`).
	 *  ALL_LAYERS only (the rarer per-copper-layer padstack primitives form
	 *  isn't ported). */
	customShapeInZoneOpt: CUSTOM_SHAPE_ZONE_MODE = CUSTOM_SHAPE_ZONE_MODE.OUTLINE;
	/** `(anchor circle|rect)` — the CUSTOM pad's hit-test fallback shape
	 *  (KiCad's `GetAnchorPadShape()`), distinct from `anchorShape` above
	 *  (which is this codebase's per-layer-default PAD_SHAPE, i.e. `custom`
	 *  itself for a custom pad — NOT the same concept despite the name). */
	customAnchorShape: PAD_SHAPE = PAD_SHAPE.CIRCLE;
	primitives: BoardShape[] = [];

	/** Shape for a layer (KiCad's Shape(aLayer)). */
	shape(layer: PcbLayerId): PAD_SHAPE {
		return this.getLayerInfo(layer).shape;
	}

	/** Size for a layer (KiCad's Size(aLayer)). */
	size(layer: PcbLayerId): Vec2i {
		return this.getLayerInfo(layer).size;
	}

	setShape(shape: PAD_SHAPE, layer: PcbLayerId): void {
		this.getLayerInfo(layer).shape = shape;
		if (this.layers.size === 0) this.anchorShape = shape;
	}

	/** All layers this padstack has explicit info for, else F.Cu/B.Cu default. */
	layerSet(): LayerSet {
		if (this.layers.size > 0) return LayerSet.fromList([...this.layers.keys()]);
		return LayerSet.fromList([PcbLayerId.F_Cu, PcbLayerId.B_Cu]);
	}

	clone(): Padstack {
		const c = new Padstack();
		c.anchorSize = this.anchorSize.clone();
		c.anchorShape = this.anchorShape;
		c.anchorOffset = this.anchorOffset.clone();
		c.anchorRoundRectRadiusRatio = this.anchorRoundRectRadiusRatio;
		c.customShapeInZoneOpt = this.customShapeInZoneOpt;
		c.customAnchorShape = this.customAnchorShape;
		c.primitives = this.primitives.map(p => p.clone());
		for (const [layer, info] of this.layers) {
			c.layers.set(layer, {
				shape: info.shape, size: info.size.clone(), offset: info.offset.clone(),
				delta: info.delta.clone(), radiusRatio: info.radiusRatio, shockleyRadius: info.shockleyRadius,
				chamferWidthRatio: info.chamferWidthRatio, chamferPositions: info.chamferPositions, custom: info.custom,
			});
		}
		return c;
	}
}
