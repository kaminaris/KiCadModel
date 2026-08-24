/**
 * Board I/O entry — a thin `BoardLoader` (parse text → Board) and a
 * `parseBoard`/`serializeBoard` wrapper, mirroring KiCad's PCB_IO interface.
 * The kicad-io parser is the tokenizer/front-end; BoardBuilder/BoardSerializer
 * translate between the AST and the model.
 */
import { BoardBuilder } from './BoardBuilder';
import { BoardSerializer } from './BoardSerializer';
import { Board } from './Board';
import { KicadParser } from '@kicad-io/KicadParser';
import type { KicadElement } from '@kicad-io/KicadElement';
import { repairLegacyMalformedZoneText } from '@kicad-render/utils';

export type BoardSource = string;

const parser = new KicadParser();

/** Parse raw .kicad_pcb text (with legacy zone-text repairs) into a Board. */
export function parseBoard(text: string, uuid?: unknown): Board {
	const root = parser.parse(repairLegacyMalformedZoneText(text));
	return new BoardBuilder().build(root as KicadElement);
}

/** Parse a kicad-io KicadElement AST into a Board. */
export function boardFromElement(root: KicadElement): Board {
	return new BoardBuilder().build(root);
}

/** Serialize a Board to KiCad S-expression .kicad_pcb text. */
export function serializeBoard(board: Board): string {
	return new BoardSerializer().serialize(board);
}
