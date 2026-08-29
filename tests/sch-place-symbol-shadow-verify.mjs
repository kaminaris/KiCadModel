// Verification: Phase 4 pass 5 (ModelMigrationPlan.md) — addLibrarySymbolFromText's
// shadow-verify (addLibrarySymbolFromTextVerified). Places a real library
// symbol via SCH_COMMIT.Add(), independently re-deriving the LibSymbol from
// the SAME raw .kicad_sym-format source text the real AST path would parse,
// and constructing a matching SchematicSymbol by hand (fields, instances,
// pins via updatePins()) — the first shadow-verify to also register a new
// LibSymbol into the model, not just place an already-known item kind.
//
// KicadRenderSession needs an HTMLCanvasElement to construct (no DOM
// available in this script), so resolveDetachedLibSymbol/
// computeNextSymbolRef/propertyOriginFor are replicated here verbatim from
// the real source, same no-DOM constraint as every prior test.
//
// Run from the monorepo root with:
//   npx tsx --tsconfig apps/KiOnline/tsconfig.json shared/kicad-model/tests/sch-place-symbol-shadow-verify.mjs
import fs from 'node:fs';
import { KicadParser } from '@kicad-io/KicadParser';
import { KicadElementLibSymbols } from '@kicad-io/KicadElementLibSymbols';
import { KicadElementSymbol } from '@kicad-io/KicadElementSymbol';
import { parseText } from '@kicad-render/parser';
import { parseSchematic, serializeSchematic } from '@kicad-model/src/schematic/sch_io';
import { SchematicBuilder } from '@kicad-model/src/schematic/SchematicBuilder';
import { SchematicSymbol } from '@kicad-model/src/schematic/SchematicSymbol';
import { SchField } from '@kicad-model/src/schematic/SchField';
import { FieldT } from '@kicad-model/src/schematic/types';
import { KicadUuid } from '@kicad-model/src/core/KicadUuid';
import { SCH_COMMIT } from '@kicad-model/src/schematic/SchCommit';

let failures = 0;
function check(label, cond, detail) {
	if (cond) console.log(`OK   ${ label }`);
	else { console.error(`FAIL ${ label }${ detail !== undefined ? ' -- ' + JSON.stringify(detail) : '' }`); failures++; }
}

// Verbatim copy of KicadRenderSession.resolveDetachedLibSymbol (the
// non-derived path only — the fixture symbol used below isn't derived;
// flattenDerivedLibSymbol is untouched pre-existing AST logic, not part of
// what this pass ports).
function resolveDetachedLibSymbol(sourceText, symbolName, libIdOverride) {
	const parsed = parseText(sourceText);
	const candidates = parsed.name === 'symbol'
		? [parsed]
		: parsed.children.filter(child => child instanceof KicadElementSymbol);
	const source = candidates.find(symbol => symbol.symbolName === symbolName)
		?? candidates.find(symbol => symbol.symbolName?.endsWith(`:${ symbolName }`));
	if (!source) return null;
	const libId = libIdOverride ?? source.symbolName ?? symbolName;
	const sourceForClone = parseText(source.write());
	sourceForClone.symbolName = libId;
	const detached = parseText(sourceForClone.write());
	return { detached, libId, source };
}

// Verbatim copy of KicadRenderSession.propertyOriginFor.
function propertyOriginFor(source, name, x, y, fallbackY) {
	const property = source.getPropertyByName(name);
	const origin = property?.getOrigin?.();
	return {
		x: x + Number(origin?.x ?? 0),
		y: y + Number(origin?.y ?? fallbackY),
		rot: Number(origin?.rotation ?? 0),
		hide: property?.isHidden?.() ?? (name !== 'Reference' && name !== 'Value')
	};
}

// Verbatim copy of KicadRenderSession.computeNextSymbolRef.
function computeNextSymbolRef(symbols, base) {
	const prefix = base.replace(/[0-9?]+$/g, '') || 'U';
	let max = 0;
	for (const symbol of symbols) {
		if (typeof symbol?.getReference !== 'function') continue;
		const value = String(symbol.getReference() ?? '');
		const escapedPrefix = prefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
		const match = new RegExp(`^${ escapedPrefix }(\\d+)$`).exec(value);
		if (match) max = Math.max(max, Number(match[1]));
	}
	return `${ prefix }${ max + 1 }`;
}

const file = 'shared/kicad-io/examples/sample-data/hierarchical-project/Connectors.kicad_sch';
const preEditText = fs.readFileSync(file, 'utf8');

// Extract a real embedded lib symbol's own raw text — same shape a real
// symbol-chooser dialog would pass into addLibrarySymbolFromText.
const astRoot = new KicadParser().parse(preEditText);
const libSymbolsEl = astRoot.findFirstChildByClass(KicadElementLibSymbols);
const sourceSymEl = libSymbolsEl?.findSymbolByName('Power_Protection:ESD224DQA');
check('found a real, non-derived embedded lib symbol to place', !!sourceSymEl && !sourceSymEl.isDerived());
const sourceText = sourceSymEl?.write() ?? '';
const symbolName = 'Power_Protection:ESD224DQA';

if (sourceSymEl) {
	const x = 200, y = 150, unit = 1;
	const uuid = new KicadUuid().asString();

	const resolved = resolveDetachedLibSymbol(sourceText, symbolName);
	check('resolveDetachedLibSymbol found the source symbol', !!resolved);

	const model = parseSchematic(preEditText);
	const screen = model.allScreens()[0];
	const libSym = resolved ? new SchematicBuilder().buildLibSymbol(resolved.detached) : null;
	check('buildLibSymbol produced a LibSymbol from the detached AST symbol', !!libSym);
	check('built LibSymbol has real body drawings', (libSym?.drawings.length ?? 0) + [...(libSym?.bodyStyleDrawings.values() ?? [])].flat().length > 0);
	check('built LibSymbol has real pins', (libSym?.pins.length ?? 0) > 0);

	if (libSym && resolved) {
		model.addLibSymbol(libSym);
		const { libId, source } = resolved;

		const referenceBase = String(source.getAllProperties().Reference ?? 'U').replace(/^~|\?.*$/g, '').trim() || 'U';
		const existingSymbols = screen.items.filter(i => i instanceof SchematicSymbol);
		const reference = computeNextSymbolRef(existingSymbols, referenceBase);
		check('allocated a fresh, non-colliding reference', reference.length > 0 && !existingSymbols.some(s => s.getReference() === reference), reference);

		const symbol = new SchematicSymbol(screen, KicadUuid.fromString(uuid));
		symbol.libId = libId;
		symbol.libSymbol = libSym;
		symbol.setOrigin(x, y, 0);
		symbol.activeUnit = unit;
		symbol.instances = [{
			path: '/', reference, unit, projectName: 'Default', dnp: false,
			excludedFromBom: false, excludedFromSim: false, excludedFromBoard: false, excludedFromPosFiles: false
		}];
		const value = String(source.getAllProperties().Value ?? libId);
		const addField = (name, fieldId, text, fallbackY) => {
			const origin = propertyOriginFor(source, name, x, y, fallbackY);
			const f = new SchField(symbol, fieldId);
			f.name = name;
			f.setText(text);
			f.setOrigin(origin.x, origin.y, origin.rot);
			f.text.isVisible = !origin.hide;
			symbol.fields.push(f);
		};
		addField('Reference', FieldT.REFERENCE, reference, -2.54);
		addField('Value', FieldT.VALUE, value, 2.54);
		addField('Footprint', FieldT.FOOTPRINT, '', 0);
		addField('Datasheet', FieldT.DATASHEET, '', 0);
		symbol.updatePins();
		check('updatePins() resolved real pins onto the placed instance', symbol.pins.length > 0, symbol.pins.length);
		check('updatePins() pin count matches the LibSymbol\'s own pin count', symbol.pins.length === libSym.pins.length);

		const commit = new SCH_COMMIT('Place symbol');
		commit.Add(symbol);
		commit.Push(screen);

		const found = screen.getItemByUuid(uuid);
		check('placed symbol found by uuid after Add/Push', found instanceof SchematicSymbol);
		check('placed symbol reports the allocated reference', found?.getReference() === reference, { got: found?.getReference(), expected: reference });
		check('placed symbol reports the correct libId', found?.getLibId() === libId);
		check('placed symbol Value field round-trips', found?.getValue() === value);

		let roundTripOk = false;
		let roundTripLibOk = false;
		try {
			const text2 = serializeSchematic(model);
			const reparsed = parseSchematic(text2);
			const item2 = reparsed.allScreens()[0]?.getItemByUuid(uuid);
			roundTripOk = item2 instanceof SchematicSymbol && item2.getReference() === reference && item2.getLibId() === libId;
			roundTripLibOk = !!reparsed.getLibSymbol(libId) && (reparsed.getLibSymbol(libId).pins.length === libSym.pins.length);
		}
		catch (e) { /* leave both false */ }
		check('placed symbol survives serialize -> reparse round trip', roundTripOk);
		check('registered LibSymbol survives serialize -> reparse round trip (same pin count)', roundTripLibOk);
	}
}

check('original fixture file on disk is untouched', fs.readFileSync(file, 'utf8') === preEditText);

console.log(failures === 0 ? '\nALL CHECKS PASSED' : `\n${ failures } CHECK(S) FAILED`);
process.exit(failures === 0 ? 0 : 1);
