/**
 * Layer id → canonical name (KiCad's LSET::Name). Shared by the model's
 * kicad-io-compatible accessors (getLayers) and the BoardSerializer so both
 * emit/accept the same layer tokens.
 */
import { PcbLayerId } from '../core/types';

const LAYER_NAME: Record<number, string> = {
	[PcbLayerId.F_Cu]: 'F.Cu', [PcbLayerId.B_Cu]: 'B.Cu', [PcbLayerId.In1_Cu]: 'In1.Cu',
	[PcbLayerId.In2_Cu]: 'In2.Cu', [PcbLayerId.In3_Cu]: 'In3.Cu', [PcbLayerId.In4_Cu]: 'In4.Cu',
	[PcbLayerId.In5_Cu]: 'In5.Cu', [PcbLayerId.In6_Cu]: 'In6.Cu', [PcbLayerId.In7_Cu]: 'In7.Cu',
	[PcbLayerId.In8_Cu]: 'In8.Cu', [PcbLayerId.In9_Cu]: 'In9.Cu', [PcbLayerId.In10_Cu]: 'In10.Cu',
	[PcbLayerId.F_Mask]: 'F.Mask', [PcbLayerId.B_Mask]: 'B.Mask',
	[PcbLayerId.F_SilkS]: 'F.SilkS', [PcbLayerId.B_SilkS]: 'B.SilkS',
	[PcbLayerId.F_Adhes]: 'F.Adhes', [PcbLayerId.B_Adhes]: 'B.Adhes',
	[PcbLayerId.F_Paste]: 'F.Paste', [PcbLayerId.B_Paste]: 'B.Paste',
	[PcbLayerId.Dwgs_User]: 'Dwgs.User', [PcbLayerId.Cmts_User]: 'Cmts.User',
	[PcbLayerId.Eco1_User]: 'Eco1.User', [PcbLayerId.Eco2_User]: 'Eco2.User',
	[PcbLayerId.Edge_Cuts]: 'Edge.Cuts', [PcbLayerId.Margin]: 'Margin',
	[PcbLayerId.F_CrtYd]: 'F.CrtYd', [PcbLayerId.B_CrtYd]: 'B.CrtYd',
	[PcbLayerId.F_Fab]: 'F.Fab', [PcbLayerId.B_Fab]: 'B.Fab', [PcbLayerId.Rescue]: 'Rescue',
	[PcbLayerId.User_1]: 'User.1', [PcbLayerId.User_2]: 'User.2', [PcbLayerId.User_3]: 'User.3', [PcbLayerId.User_4]: 'User.4',
	[PcbLayerId.User_5]: 'User.5', [PcbLayerId.User_6]: 'User.6', [PcbLayerId.User_7]: 'User.7', [PcbLayerId.User_8]: 'User.8',
	[PcbLayerId.User_9]: 'User.9', [PcbLayerId.User_10]: 'User.10',
};

export function layerNameFromId(id: PcbLayerId): string {
	return LAYER_NAME[id] ?? String(id);
}

export function layerIdFromName(name: string): PcbLayerId {
	for (const [id, candidate] of Object.entries(LAYER_NAME)) {
		if (candidate === name) return Number(id) as PcbLayerId;
	}
	return PcbLayerId.UNDEFINED;
}

/** Every real, named layer id — used for wildcard layer-name matching
 *  (e.g. a `.kicad_dru` rule's `(layer "*.Cu")`). */
export function allNamedLayerIds(): readonly PcbLayerId[] {
	return Object.keys(LAYER_NAME).map(id => Number(id) as PcbLayerId);
}
