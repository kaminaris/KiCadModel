// Verification: a cluster of real bugs found via a live-browser check
// against a real project (shadow-diff on the actual dev server, worked
// around the File System Access API block by scripting a drop event) —
// none of the previously hand-picked test fixtures happened to exercise
// this file's specific content. Run from the monorepo root with:
//   npx tsx --tsconfig apps/KiOnline/tsconfig.json shared/kicad-model/tests/lib-symbol-body-graphics-verify.mjs
//
// 1. LIB_SYMBOL body graphics (line/rect/circle/arc/polyline/bezier) nested
//    inside a `(symbol "LibName_UNIT_BODYSTYLE" ...)` sub-symbol wrapper —
//    the standard real-KiCad structure (confirmed even a trivial single-unit
//    power symbol, power:GND, uses it) — were never parsed at all (only
//    symEl's DIRECT children were scanned), so every real symbol's body
//    outline silently rendered as nothing on the model path.
// 2. The serializer had the identical bug on write, PLUS stripped the
//    outer symbol's own `Library:` prefix — opening and saving a real
//    schematic would have silently deleted every symbol's body graphics.
// 3. Body-style ("De Morgan"/convert) selection was never ported at all —
//    confirmed via apps/kicad's real C++ source (SCH_PAINTER::draw,
//    sch_painter.cpp) and ported exactly: a placed instance's own
//    `(convert N)`/`(body_style N)` (default 1/BASE) must independently
//    gate BOTH unit and body style per drawing item.
// 4. Symbol-body TEXT graphics (gate markings, pin-count labels) were never
//    modeled — real KiCad reuses SCH_TEXT for these (confirmed via
//    sch_io_kicad_sexpr_parser.cpp's parseSymbolText()), ported the same way.
// 5. SchPin had no getPin() accessor (the painter's `buildPin()` reads
//    `{name, number}` via one call) — every pin's NAME/NUMBER text label
//    silently rendered empty on the model path (the pin's stem/shape still
//    worked, via separate accessors, masking this).
// 6. A field's `(hide yes)` is a direct child of `(property ...)`, a SIBLING
//    of `(effects ...)` — parsing (and writing) checked one nesting level
//    too deep, so `f.text.isVisible` was always true regardless of the file.
import fs from 'node:fs';
import { KicadParser } from '@kicad-io/KicadParser';
import { parseSchematic, serializeSchematic } from '@kicad-model/src/schematic/sch_io';
import { registerDefaultKicadClasses } from '@kicad-render/RegisterDefaultClasses';
import { SchematicPainter } from '@kicad-render/paint/SchematicPainter';

let failures = 0;
function check(label, cond, detail) {
	if (cond) console.log(`OK   ${ label }`);
	else { console.error(`FAIL ${ label }${ detail !== undefined ? ' -- ' + JSON.stringify(detail) : '' }`); failures++; }
}

registerDefaultKicadClasses();
const file = 'shared/kicad-io/examples/sample-data/hierarchical-project/Connectors.kicad_sch';
const text = fs.readFileSync(file, 'utf8');

const schematic = parseSchematic(text);
const sym = schematic.symbolLibs.get('power:GND');
check('power:GND lib symbol found', !!sym);
check('power:GND has a body drawing (was 0 before this fix — the polyline lives inside "GND_0_1", a sub-symbol wrapper)',
	sym && (sym.drawings.length + [...sym.bodyStyleDrawings.values()].flat().length) > 0,
	sym ? { drawings: sym.drawings.length, bodyStyleDrawingsTotal: [...sym.bodyStyleDrawings.values()].flat().length } : 'none');

const esd = schematic.symbolLibs.get('Power_Protection:ESD224DQA');
const esdShapeTotal = esd ? esd.drawings.length + [...esd.bodyStyleDrawings.values()].flat().length : 0;
check('Power_Protection:ESD224DQA has many body drawings across body styles (was 0 before this fix)', esdShapeTotal > 20, esdShapeTotal);

// Field hide-flag: power:GND's own Reference field is (hide yes) in the file.
const gndSym = [...schematic.allScreens()[0].items].find(i => i?.constructor?.name === 'SchematicSymbol' && i.libId === 'power:GND');
const gndRef = gndSym?.fields.find(f => f.getName() === 'Reference');
check('power:GND Reference field correctly parsed as hidden (was always visible before this fix)',
	gndRef && gndRef.text.isVisible === false, gndRef ? gndRef.text.isVisible : 'field not found');

// render smoke test: AST vs model layer counts should now be close, not off
// by 60%+ like before any of these fixes (Symbols 65/150, Text 44/152).
const rootElement = new KicadParser().parse(text);
const painter = new SchematicPainter();
const docInfo = { sheetNumber: 1, sheetCount: 1, sheetPath: '/', filename: 'Connectors.kicad_sch' };
const astScene = painter.build({ rootElement }, docInfo);
const modelScene = painter.buildSchematicFromModel(schematic, docInfo);
for (const layer of ['Symbols', 'Text', 'Pins']) {
	const ast = (astScene.layerBuckets.get(layer) ?? []).length;
	const model = (modelScene.layerBuckets.get(layer) ?? []).length;
	console.log(`  ${ layer } layer: ast = ${ ast }  model = ${ model }`);
	check(`model ${ layer }-layer count is within 25% of ast (was off by 60%+ before these fixes)`,
		model > ast * 0.75 && model < ast * 1.25, { ast, model });
}
const astPins = astScene.layerBuckets.get('Pins') ?? [];
const modelPins = modelScene.layerBuckets.get('Pins') ?? [];
check('Pins layer matches ast exactly', modelPins.length === astPins.length, { ast: astPins.length, model: modelPins.length });

// round-trip: shapes/text/hide-flag survive serialize -> reparse -> render,
// with STABLE counts (re-serializing again must not drift further).
const reText = serializeSchematic(schematic);
const schematic2 = parseSchematic(reText);
const sym2 = schematic2.symbolLibs.get('power:GND');
const esd2 = schematic2.symbolLibs.get('Power_Protection:ESD224DQA');
const esd2ShapeTotal = esd2 ? esd2.drawings.length + [...esd2.bodyStyleDrawings.values()].flat().length : 0;
check('round-trip: power:GND still has its body drawing', sym2 && (sym2.drawings.length + [...sym2.bodyStyleDrawings.values()].flat().length) > 0);
check('round-trip: ESD224DQA body drawing count preserved', esd2ShapeTotal === esdShapeTotal, { before: esdShapeTotal, after: esd2ShapeTotal });

const gndSym2 = [...schematic2.allScreens()[0].items].find(i => i?.constructor?.name === 'SchematicSymbol' && i.libId === 'power:GND');
const gndRef2 = gndSym2?.fields.find(f => f.getName() === 'Reference');
check('round-trip: hidden field STAYS hidden (was previously lost on save — round-tripped back as visible)',
	gndRef2 && gndRef2.text.isVisible === false, gndRef2 ? gndRef2.text.isVisible : 'field not found');

const modelScene2 = painter.buildSchematicFromModel(schematic2, docInfo);
for (const layer of ['Symbols', 'Text']) {
	const before = (modelScene.layerBuckets.get(layer) ?? []).length;
	const after = (modelScene2.layerBuckets.get(layer) ?? []).length;
	check(`round-trip: ${ layer }-layer count is stable (not still drifting)`, before === after, { before, after });
}

console.log(failures === 0 ? '\nALL CHECKS PASSED' : `\n${ failures } CHECK(S) FAILED`);
process.exit(failures === 0 ? 0 : 1);
