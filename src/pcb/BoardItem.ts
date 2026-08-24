/**
 * BoardItem — TS port of KiCad's BOARD_ITEM (include/board_item.h) which is
 * the base class of everything that lives on a BOARD. Extends EdaItem with a
 * layer (m_layer) and a layer set (m_layers).
 */
import { EdaItem } from '../core/EdaItem';
import { KicadUuid } from '../core/KicadUuid';
import { KicadT, PcbLayerId } from '../core/types';
import { Box2i } from '../core/Box2i';
import { Vec2i } from '../core/Vec2i';
import { LayerSet } from './LayerSet';
import { layerNameFromId } from './layerNames';

export function isCopperLayer(layer: PcbLayerId): boolean {
	return layer >= PcbLayerId.F_Cu && layer <= PcbLayerId.B_Cu
		? layer === PcbLayerId.F_Cu || layer === PcbLayerId.B_Cu
		: layer >= 4 && layer <= 62 && layer % 2 === 0;
}

export abstract class BoardItem extends EdaItem {
	protected layerInternal: PcbLayerId;
	/** Per-item layer set; overrides single layer for items that span layers (pads, vias, zones). */
	protected layersInternal: LayerSet | null = null;

	constructor(type: KicadT, parent: EdaItem | null = null, layer: PcbLayerId = PcbLayerId.F_Cu, uuid?: KicadUuid) {
		super(type, parent, uuid);
		this.layerInternal = layer;
	}

	/** Layer NAME (kicad-io/BoardPainter-compatible — reads like `"F.Cu"`).
	 *  Use `getLayerId()` for the integer PcbLayerId. */
	getLayer(): string {
		return layerNameFromId(this.layerInternal);
	}

	/** The integer layer id (model-internal; KiCad's PCB_LAYER_ID). */
	getLayerId(): PcbLayerId {
		return this.layerInternal;
	}

	setLayer(layer: PcbLayerId): void {
		this.layerInternal = layer;
	}

	getLayerSet(): LayerSet {
		if (this.layersInternal) return this.layersInternal;
		return this.layerInternal === PcbLayerId.UNDEFINED ? LayerSet.empty() : LayerSet.fromList([this.layerInternal]);
	}

	setLayerSet(layers: LayerSet): void {
		const seq = layers.seq();
		if (seq.length === 1) {
			this.layerInternal = seq[0]!;
			this.layersInternal = null;
		}
		else {
			this.layersInternal = layers.clone();
		}
	}

	isOnLayer(layer: PcbLayerId): boolean {
		return this.layerInternal === layer;
	}

	isOnCopperLayer(): boolean {
		return isCopperLayer(this.layerInternal);
	}

	/** Geometry transform helpers (derived classes override for positioning). */
	abstract move(aMoveVector: Vec2i): void;
	abstract flip(aMirrorPoint: Vec2i, aFlipLeftRight: boolean): void;
}
