/*
 * Schematic I/O entry — the eeschema side of the builder pattern. The kicad-io
 * parser is the tokenizer/front-end; SchematicBuilder maps the AST onto the
 * typed Schematic world. parseSchematic supports recursive multi-sheet loading
 * when a sourceLoader is supplied (callers resolve relative sub-sheet paths).
 */
import { SchematicBuilder } from './SchematicBuilder';
import { SchematicSerializer } from './SchematicSerializer';
import { Schematic } from './Schematic';
import { KicadParser } from '@kicad-io/KicadParser';

const parser = new KicadParser();

const DIR_RE = /^(.*)[/\\]/;

/** Loader options: how to fetch a referenced sub-sheet's text by its relative
 *  file name. If omitted, sub-sheets are not auto-loaded. */
export interface SchematicLoaderOptions {
	/** Resolve a relative sub-sheet file name to its text (or null absent). */
	sourceLoader?: (relFileName: string) => string | null;
}

/** Parse raw .kicad_sch text into a typed Schematic (optionally recursively
 *  loading child sheets referenced by `(sheet ...)` entries). */
export function parseSchematic(text: string, opts: SchematicLoaderOptions = {}): Schematic {
	const rootDir = opts.sourceLoader ? '' : undefined;
	return loadSchematicText(text, opts, rootDir);
}

function loadSchematicText(text: string, opts: SchematicLoaderOptions, _dir: string | undefined): Schematic {
	const root = parser.parse(text);
	const builder = new SchematicBuilder(
		opts.sourceLoader ? (relFileName: string) => {
			const subText = opts.sourceLoader!(relFileName);
			if (subText === null) return null;
			// Recurse with the same loader (relative paths are handled by the
			// caller's sourceLoader, which knows the project directory).
			return loadSchematicText(subText, opts, undefined);
		} : undefined
	);
	return builder.build(root);
}

/** Parse a kicad-io KicadElement AST into a Schematic. */
export function schematicFromElement(root: import('@kicad-io/KicadElement').KicadElement): Schematic {
	return new SchematicBuilder().build(root);
}

/** Serialize a Schematic to KiCad S-expression .kicad_sch text. */
export function serializeSchematic(sch: Schematic): string {
	return new SchematicSerializer().serialize(sch);
}

export { DIR_RE };
