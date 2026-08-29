// Verification: a schematic-wide IU-scale bug — SchematicSymbol.getOrigin(),
// SchPin.getOrigin()/getLength(), SchTextBase.getOrigin()/getFont() (SchText/
// SchField), and LibSymbolAdapter's fieldTextAdapter() all hardcoded `/ 1e6`
// (the PCB scale) instead of the schematic scale (1e4/mm, SCH_IU_PER_MM).
// Every model-path symbol instance — and everything placed via it (pins,
// body shapes, field text) — rendered 100x too close to the sheet origin.
// A SECOND, independent bug in SchematicBuilder's pin-length parsing
// (`Math.round(len * 1e6)` instead of the schematic IU() helper) coincidentally
// CANCELLED OUT with the old, broken SchPin.getLength() (`length / 1e6`) to
// read back the correct mm value — fixing only the getter without also
// fixing the parse side would have made pins 100x too LONG instead of
// correctly-scaled. Found via a Phase 0 shadow-render diff: 74 spurious
// "dangling" flags on the model path where the AST path (correct scale)
// found 0, because pins/symbols were nowhere near the wire endpoints they
// should coincide with. Run from the monorepo root with:
//   npx tsx --tsconfig apps/KiOnline/tsconfig.json shared/kicad-model/tests/sch-iu-scale-verify.mjs
import fs from 'node:fs';
import { parseSchematic, serializeSchematic } from '@kicad-model/src/schematic/sch_io';
import { SchematicPainter } from '@kicad-render/paint/SchematicPainter';
import { registerDefaultKicadClasses } from '@kicad-render/RegisterDefaultClasses';
import { KicadParser } from '@kicad-io/KicadParser';

registerDefaultKicadClasses();
let failures = 0;
function check(label, cond, detail) {
	if (cond) console.log(`OK   ${ label }`);
	else { console.error(`FAIL ${ label }${ detail !== undefined ? ' -- ' + detail : '' }`); failures++; }
}

const file = 'C:/Projects/Personal/GigaMicroEPCV2/Connectors.kicad_sch';
const text = fs.readFileSync(file, 'utf8');
const sch = parseSchematic(text);

// A symbol instance's world position must be in real schematic coordinates
// (tens of mm on a normal sheet), not crushed near the origin (< 1mm).
const symbols = sch.rootSheet.screen.items.filter(i => i.type === 70);
check('at least one symbol parsed', symbols.length > 0, symbols.length);
const farFromOrigin = symbols.filter(s => {
	const o = s.getOrigin();
	return Math.abs(o.x) > 5 || Math.abs(o.y) > 5;
});
console.log('symbols with |x| or |y| > 5mm:', farFromOrigin.length, 'of', symbols.length);
check('most symbol origins are real schematic-scale coordinates, not crushed near 0', farFromOrigin.length > symbols.length * 0.5);

// A pin's length must be a real, plausible value (KiCad symbol pins are
// typically 2.54mm, occasionally shorter/longer, but always well under 1cm
// and well over 0.01mm).
let pinLengths = [];
for (const s of symbols) {
	for (const pin of s.pins ?? []) {
		if (typeof pin.getLength === 'function') pinLengths.push(pin.getLength());
	}
}
console.log('sample pin lengths (mm):', pinLengths.slice(0, 5));
// 0 is legitimate (real KiCad power-symbol pins, e.g. power:GND/+5V, are
// commonly defined with an explicit `(length 0)`) — anything else must be
// plausible (0.5-10mm); a scale bug would show up as ~0.025mm or ~279mm.
const nonZero = pinLengths.filter(l => l !== 0);
const plausible = nonZero.filter(l => l > 0.5 && l < 10);
check('non-zero pin lengths are plausible (0.5-10mm), not 100x off in either direction', nonZero.length > 0 && plausible.length === nonZero.length, nonZero.filter(l => !(l > 0.5 && l < 10)));

// End-to-end: the shadow-diff's own dangling-flag computation must now
// match the AST path exactly (was 0 ast vs 74 model before this fix).
const painter = new SchematicPainter();
const rootElement = new KicadParser().parse(text);
const astScene = painter.build({ rootElement }, undefined);
const modelScene = painter.buildSchematicFromModel(sch, undefined);
const astDangling = (astScene.layerBuckets.get('Dangling') ?? []).length;
const modelDangling = (modelScene.layerBuckets.get('Dangling') ?? []).length;
console.log('Dangling flags: ast =', astDangling, ' model =', modelDangling);
check('dangling-flag count now matches the AST path exactly (was 0 vs 74)', modelDangling === astDangling, `${ astDangling } vs ${ modelDangling }`);

// Round-trip: pin length and symbol position survive serialize/reparse.
const reText = serializeSchematic(sch);
const sch2 = parseSchematic(reText);
const symbols2 = sch2.rootSheet.screen.items.filter(i => i.type === 70);
check('round-trip: same symbol count', symbols2.length === symbols.length, `${ symbols.length } vs ${ symbols2.length }`);
if (symbols.length && symbols2.length) {
	const o1 = symbols[0].getOrigin(), o2 = symbols2[0].getOrigin();
	check('round-trip: first symbol origin preserved', Math.abs(o1.x - o2.x) < 0.001 && Math.abs(o1.y - o2.y) < 0.001, `${ JSON.stringify(o1) } vs ${ JSON.stringify(o2) }`);
}
let pinLengths2 = [];
for (const s of symbols2) for (const pin of s.pins ?? []) if (typeof pin.getLength === 'function') pinLengths2.push(pin.getLength());
check('round-trip: pin length values preserved', JSON.stringify(pinLengths.map(l => Math.round(l * 1000))) === JSON.stringify(pinLengths2.map(l => Math.round(l * 1000))), `${ pinLengths.length } vs ${ pinLengths2.length } pins`);

console.log(failures === 0 ? '\nALL CHECKS PASSED' : `\n${ failures } CHECK(S) FAILED`);
process.exit(failures === 0 ? 0 : 1);
