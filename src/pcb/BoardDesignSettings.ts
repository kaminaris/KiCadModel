/**
 * BoardDesignSettings — TS port of KiCad's BOARD_DESIGN_SETTINGS
 * (pcbnew/board_design_settings.h). Holds the board's layer definitions /
 * stackup, board thickness, default netclass, and DRC rule values.
 */
import { PcbLayerId } from '../core/types';
import { LayerSet } from './LayerSet';
import { BoardStackup } from './BoardStackup';
import { Vec2i } from '../core/Vec2i';
import { pcbIuScale, mmToIU } from '../core/IuScale';

const IU = (mm: number) => mmToIU(pcbIuScale, mm);

export enum LAYER_T {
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
	/** overall min track width (BOARD_DESIGN_SETTINGS::m_TrackMinWidth). */
	trackMinWidth = IU(0.2);
	viaDiameter: number = 0;
	viaDrill: number = 0;
	uviaDiameter: number = 0;
	uviaDrill: number = 0;
	/** the copper edge clearance (KiCad's GetCopperEdgeClearance). */
	copperEdgeClearance: number = 0;
	/** board thickness (KiCad's GetBoardThickness()). */
	boardThickness: number = 0;
	/** Editor origins persisted in `(setup ...)`, in PCB internal units. */
	gridOrigin = new Vec2i(0, 0);
	auxOrigin = new Vec2i(0, 0);

	// --- DRC defaults (BOARD_DESIGN_SETTINGS m_Min*/m_*Min* fields) ---------
	// Real KiCad only ever persists these in the LEGACY `(defaults ...)`
	// block (`PCB_IO_KICAD_SEXPR_PARSER::parseDefaults()`) — the modern
	// writer never emits it, and modern boards get these from the PROJECT
	// file's design-rule settings instead (same "moved out of the .kicad_pcb
	// file" pattern confirmed for `(bus_alias ...)` on the schematic side).
	// No `.kicad_pro` parser exists in this app, so — matching what real
	// KiCad itself does for a `.kicad_pcb` with no project loaded — these
	// stay at KiCad's own hardcoded defaults (`DEFAULT_MINCLEARANCE` etc.,
	// board_design_settings.h) rather than being read from anywhere.
	/** overall min clearance (BOARD_DESIGN_SETTINGS::m_MinClearance). */
	minClearance = IU(0.0);
	/** overall min connection width (m_MinConn). */
	minConn = IU(0.0);
	/** min width of the via copper annular ring (m_ViasMinAnnularWidth). */
	viasMinAnnularWidth = IU((0.5 - 0.3) / 2);
	/** min via (not micro-via) diameter (m_ViasMinSize). */
	viasMinSize = IU(0.5);
	/** min through-hole (not micro-via) drill diameter (m_MinThroughDrill). */
	minThroughDrill = IU(0.3);
	/** min micro-via diameter (m_MicroViasMinSize). */
	microViasMinSize = IU(0.2);
	/** min micro-via drill diameter (m_MicroViasMinDrill). */
	microViasMinDrill = IU(0.1);
	/** hole-to-copper clearance (m_HoleClearance). */
	holeClearance = IU(0.25);
	/** min web thickness between two drilled holes (m_HoleToHoleMin). */
	holeToHoleMin = IU(0.25);
	/** min distance between two silkscreen items (m_SilkClearance). */
	silkClearance = IU(0.0);
	/** min resolved thermal-spoke count before a pad is "starved" (m_MinResolvedSpokes). */
	minResolvedSpokes = 2;
	/** min silkscreen text height (m_MinSilkTextHeight). */
	minSilkTextHeight = IU(1.0 * 0.8);
	/** min silkscreen text stroke thickness (m_MinSilkTextThickness). */
	minSilkTextThickness = IU(0.1 * 0.8);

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
