/**
 * BoardStackup — TS port of KiCad's BOARD_STACKUP
 * (pcbnew/board_stackup_manager/board_stackup.h). Physical manufacturing
 * stackup (copper/dielectric layer materials/thicknesses) — distinct from
 * BoardDesignSettings' logical layer set.
 */
export class BoardStackup {
	boardThickness: number = 0; // IU (copper+dielectric total)
	/** physical stackup layers (copper + dielectric), in order. */
	physicalLayers: { type: 'copper' | 'dielectric'; name: string; thickness: number }[] = [];
}
