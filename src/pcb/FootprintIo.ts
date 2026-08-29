/**
 * Standalone footprint I/O — mirrors `io.ts`'s `parseBoard()` but for one
 * bare `.kicad_mod` library footprint file, via
 * `BoardBuilder.buildStandaloneFootprint()` (port of
 * `PCB_IO_KICAD_SEXPR::FootprintLoad()`).
 */
import { BoardBuilder } from './BoardBuilder';
import type { Footprint } from './Footprint';
import { KicadParser } from '@kicad-io/KicadParser';
import type { KicadElement } from '@kicad-io/KicadElement';

const parser = new KicadParser();

/** Parse raw `.kicad_mod` text into a standalone `Footprint`. */
export function parseFootprintText(text: string): Footprint {
	const root = parser.parse(text);
	return new BoardBuilder().buildStandaloneFootprint(root as KicadElement);
}
