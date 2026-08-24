/**
 * BoardDesignSettings — TS port of KiCad's BOARD_DESIGN_SETTINGS
 * (pcbnew/board_design_settings.h). Holds the board's layer definitions /
 * stackup, board thickness, default netclass, and DRC rule values.
 */
import { PcbLayerId } from '../core/types';
import { LayerSet } from './LayerSet';

export const enum LAYER_T {
	UNDEFINED = -1,
	SIGNAL,
	POWER,
	MIXED,
	JUMPER,
	AUX,
	FRONT,
	BACK,
}

export interface LayerDef {
	/** canonical name, e.g. "F.Cu" (LSET::Name token used on disk). */
	name: string;
	/** optional user-visible alias (e.g. "F.Silkscreen" -> "F.SilkS"). */
	userName?: string;
	type: LAYER_T;
	number: PcbLayerId;
	visible: boolean;
	/** type stored for layer pair lookup. */
	opposite: number;
}

export class BoardStackup {
	boardThickness: number = 0; // IU (copper+dielectric total)
	/** physical stackup layers (copper + dielectric), in order. */
	physicalLayers: { type: 'copper' | 'dielectric'; name: string; thickness: number }[] = [];
}

export class BoardDesignSettings {
	/** layer definitions keyed by layer id. */
	layers: Map<PcbLayerId, LayerDef> = new Map();
	/** number of copper layers (KiCad's GetCopperLayerCount()). */
	copperLayerCount = 2;
	stackup: BoardStackup = new BoardStackup();
	/** the default net class (KiCad's m_DefaultClass). */
	defaultNetClassName = 'Default';
	/** default clearance / track widths (in IU) — the pre-CL board rules. */
	trackClearance: number = 0;
	trackMinWidth: number = 0;
	viaDiameter: number = 0;
	viaDrill: number = 0;
	uviaDiameter: number = 0;
	uviaDrill: number = 0;
	/** the copper edge clearance (KiCad's GetCopperEdgeClearance). */
	copperEdgeClearance: number = 0;
	/** board thickness (KiCad's GetBoardThickness()). */
	boardThickness: number = 0;

	addLayer(layer: LayerDef): void {
		this.layers.set(layer.number, layer);
	}

	getLayer(layer: PcbLayerId): LayerDef | undefined {
		return this.layers.get(layer);
	}

	copperLayers(): PcbLayerId[] {
		return [...this.layers.values()]
			.filter(l => l.name.endsWith('.Cu'))
			.sort((a, b) => a.number - b.number)
			.map(l => l.number);
	}

	/** Create the default 2-layer (F.Cu/B.Cu) or n-layer stackup layer set. */
	static defaultLayers(copperCount = 2): Map<PcbLayerId, LayerDef> {
		const m = new Map<PcbLayerId, LayerDef>();
		const add = (def: LayerDef) => m.set(def.number, def);
		// copper
		add({ name: 'F.Cu', type: LAYER_T.SIGNAL, number: PcbLayerId.F_Cu, visible: true, opposite: PcbLayerId.B_Cu });
		if (copperCount > 2) {
			for (let i = 0; i < copperCount - 2; i++) {
				const id = (4 + i * 2) as PcbLayerId; // In1_Cu..In(N).Cu
				add({ name: `In${ i + 1 }.Cu`, type: LAYER_T.SIGNAL, number: id, visible: true, opposite: -1 });
			}
		}
		add({ name: 'B.Cu', type: LAYER_T.SIGNAL, number: PcbLayerId.B_Cu, visible: true, opposite: PcbLayerId.F_Cu });
		// mask / silk / paste / adhes
		add({ name: 'F.Mask', type: LAYER_T.AUX, number: PcbLayerId.F_Mask, visible: true, opposite: PcbLayerId.B_Mask });
		add({ name: 'B.Mask', type: LAYER_T.AUX, number: PcbLayerId.B_Mask, visible: true, opposite: PcbLayerId.F_Mask });
		add({ name: 'F.SilkS', type: LAYER_T.AUX, number: PcbLayerId.F_SilkS, visible: true, opposite: PcbLayerId.B_SilkS });
		add({ name: 'B.SilkS', type: LAYER_T.AUX, number: PcbLayerId.B_SilkS, visible: true, opposite: PcbLayerId.F_SilkS });
		add({ name: 'F.Paste', type: LAYER_T.AUX, number: PcbLayerId.F_Paste, visible: true, opposite: PcbLayerId.B_Paste });
		add({ name: 'B.Paste', type: LAYER_T.AUX, number: PcbLayerId.B_Paste, visible: true, opposite: PcbLayerId.F_Paste });
		add({ name: 'F.Adhes', type: LAYER_T.AUX, number: PcbLayerId.F_Adhes, visible: true, opposite: PcbLayerId.B_Adhes });
		add({ name: 'B.Adhes', type: LAYER_T.AUX, number: PcbLayerId.B_Adhes, visible: true, opposite: PcbLayerId.F_Adhes });
		// drawings/comments/eco
		add({ name: 'Dwgs.User', type: LAYER_T.AUX, number: PcbLayerId.Dwgs_User, visible: true, opposite: -1 });
		add({ name: 'Cmts.User', type: LAYER_T.AUX, number: PcbLayerId.Cmts_User, visible: true, opposite: -1 });
		add({ name: 'Eco1.User', type: LAYER_T.AUX, number: PcbLayerId.Eco1_User, visible: true, opposite: -1 });
		add({ name: 'Eco2.User', type: LAYER_T.AUX, number: PcbLayerId.Eco2_User, visible: true, opposite: -1 });
		// edge cuts / margin
		add({ name: 'Edge.Cuts', type: LAYER_T.AUX, number: PcbLayerId.Edge_Cuts, visible: true, opposite: -1 });
		add({ name: 'Margin', type: LAYER_T.AUX, number: PcbLayerId.Margin, visible: true, opposite: -1 });
		// courtyard / fab
		add({ name: 'F.CrtYd', type: LAYER_T.AUX, number: PcbLayerId.F_CrtYd, visible: true, opposite: PcbLayerId.B_CrtYd });
		add({ name: 'B.CrtYd', type: LAYER_T.AUX, number: PcbLayerId.B_CrtYd, visible: true, opposite: PcbLayerId.F_CrtYd });
		add({ name: 'F.Fab', type: LAYER_T.AUX, number: PcbLayerId.F_Fab, visible: true, opposite: PcbLayerId.B_Fab });
		add({ name: 'B.Fab', type: LAYER_T.AUX, number: PcbLayerId.B_Fab, visible: true, opposite: PcbLayerId.F_Fab });
		return m;
	}
}

/** KiCad's DEFAULT_COPPEREDGECLEARANCE (board design settings default). */
export const DEFAULT_COPPER_EDGE_CLEARANCE = 0.5;
/** KiCad's DEFAULT_TRACK_MIN_WIDTH. */
export const DEFAULT_TRACK_MIN_WIDTH = 0.2;
/** KiCad's DEFAULT_VIA_SIZE etc. */
export const DEFAULT_VIA_DIAMETER = 0.6;
export const DEFAULT_VIA_DRILL = 0.3;
export const DEFAULT_UVIA_DIAMETER = 0.3;
export const DEFAULT_UVIA_DRILL = 0.1;
