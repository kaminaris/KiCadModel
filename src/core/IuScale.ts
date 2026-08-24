/**
 * Internal Unit (IU) scale — faithful TS port of KiCad's EDA_IU_SCALE
 * (apps/kicad/include/base_units.h).
 *
 * KiCad stores all coordinates/lengths in integer "internal units" (IU).
 * Pcbnew uses nanometers (1e6 IU/mm), Eeschema uses 1e4 IU/mm, etc. On disk
 * the values are serialized to the file's natural unit (mm for .kicad_pcb,
 * mils for legacy), so the IO boundary is where the mm<->IU conversion
 * happens; everything above it deals in IU.
 */

export const GERB_IU_PER_MM = 1e5; // Gerbview IU is 10 nanometers.
export const PCB_IU_PER_MM = 1e6; // Pcbnew IU is 1 nanometer.
export const PL_IU_PER_MM = 1e3; // Internal units in micron (drawsheet).
export const SCH_IU_PER_MM = 1e4; // Schematic internal units 1=100nm.

export interface IuScale {
	readonly iuPerMM: number;
	readonly iuPerMils: number;
	readonly iuPerPs: number; // Internal time units are attoseconds
	readonly iuPerPsPerMm: number; // Internal delay units are attoseconds/mm
	readonly mmPerIu: number;
}

export function makeIuScale(iuPerMm: number): IuScale {
	return {
		iuPerMM: iuPerMm,
		iuPerMils: iuPerMm * 0.0254,
		iuPerPs: 1e6,
		iuPerPsPerMm: 1e6,
		mmPerIu: 1 / iuPerMm,
	};
}

/** mm -> IU, rounding half away from zero (KiCad's mmToIU). */
export function mmToIU(scale: IuScale, mm: number): number {
	const x = mm * scale.iuPerMM;
	return Math.trunc(mm < 0 ? x - 0.5 : x + 0.5);
}

/** IU -> mm. */
export function iuToMM(scale: IuScale, iu: number): number {
	return iu / scale.iuPerMM;
}

/** mils -> IU (KiCad's MilsToIU). */
export function milsToIU(scale: IuScale, mils: number): number {
	const x = mils * scale.iuPerMils;
	return Math.trunc(x < 0 ? x - 0.5 : x + 0.5);
}

/** IU -> mils (KiCad's IUToMils). */
export function iuToMils(scale: IuScale, iu: number): number {
	const mils = iu / scale.iuPerMils;
	return Math.trunc(mils < 0 ? mils - 0.5 : mils + 0.5);
}

/** IU -> nanometers (KiCad's IUToNm). */
export function iuToNm(scale: IuScale, iu: number): number {
	return Math.round(iu) * (1_000_000.0 / scale.iuPerMM);
}

/** nanometers -> IU (KiCad's NmToIU). */
export function nmToIU(scale: IuScale, nm: number): number {
	const iu = nm * scale.iuPerMM / 1_000_000.0;
	return Math.trunc(iu < 0 ? iu - 0.5 : iu + 0.5);
}

export const gerbIuScale = makeIuScale(GERB_IU_PER_MM);
export const pcbIuScale = makeIuScale(PCB_IU_PER_MM);
export const drawSheetIuScale = makeIuScale(PL_IU_PER_MM);
export const schIuScale = makeIuScale(SCH_IU_PER_MM);
export const unityScale = makeIuScale(1);
