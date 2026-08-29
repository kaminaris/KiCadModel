// Verification: property-panel write-path setter parity — the last piece of
// ModelMigrationPlan.md's Phase 1 prerequisites. `mutateSymbolByPaintId()`'s
// gate was ALREADY duck-typed (`instanceof KicadElementSymbol || symbol?.name
// === 'symbol'`, evidently written in anticipation of this), and
// `mutateElementByPaintId()` has no gate at all — but their `mutate`
// callbacks have NO `typeof` guard, calling whatever method the specific
// property-panel row needs directly. Widening those gates without every one
// of those methods existing would trade a safe no-op for a real uncaught
// exception the moment a user edits a model-sourced item's properties.
// Added `readonly name = 'symbol'` to SchematicSymbol (activating the
// existing gate) plus every setter apps/KiOnline/src/ui/PropertyRenderers.ts
// actually calls: SchematicSymbol (setProperty, setDnp/setExcludeFromSim/
// setInBom/setOnBoard/setInPosFiles, setMirror), SchShape (setStroke/
// setStrokeColor/setFill/setFillColor — covers SchWire/SchBusEntry via
// inheritance), SchTextBox (its own copies, since it doesn't extend
// SchShape), SchTextBase (setFont/setFontColor — covers SchField/SchText/
// labels), SchJunction (setDiameter/setColor), SchDirectiveLabel
// (setPinLength), SchRuleArea (setDnp/setExcludedFromSim/setInBom/
// setOnBoard). Run from the monorepo root with:
//   npx tsx --tsconfig apps/KiOnline/tsconfig.json shared/kicad-model/tests/sch-property-panel-verify.mjs
import fs from 'node:fs';
import { parseSchematic, serializeSchematic } from '@kicad-model/src/schematic/sch_io';

let failures = 0;
function check(label, cond, detail) {
	if (cond) console.log(`OK   ${ label }`);
	else { console.error(`FAIL ${ label }${ detail !== undefined ? ' -- ' + detail : '' }`); failures++; }
}
function close(a, b, eps = 0.001) { return Math.abs(a - b) < eps; }

const file = 'C:/Projects/Personal/GigaMicroEPCV2/Connectors.kicad_sch';
const sch = parseSchematic(fs.readFileSync(file, 'utf8'));
const screen = sch.rootSheet.screen;

// --- SchematicSymbol: property panel's exact call patterns ---
const symbol = screen.items.find(i => i.type === 70);
check('symbol.name === "symbol" (mutateSymbolByPaintId gate)', symbol.name === 'symbol');

// setProperty (Fields grid)
symbol.setProperty('Value', 'CHANGED_VALUE');
check('setProperty updates an existing field', symbol.fields.find(f => f.getName() === 'Value')?.getText() === 'CHANGED_VALUE', symbol.fields.find(f => f.getName() === 'Value')?.getText());
symbol.setProperty('CustomField', 'hello');
check('setProperty creates a new field', symbol.fields.some(f => f.getName() === 'CustomField' && f.getText() === 'hello'));

// setDnp / setExcludeFromSim / setInBom / setOnBoard / setInPosFiles
symbol.setDnp(true);
check('setDnp sets isDnp() true', symbol.isDnp() === true);
symbol.setDnp(false);
check('setDnp sets isDnp() false', symbol.isDnp() === false);
symbol.setExcludeFromSim(true);
check('setExcludeFromSim sets instances[0].excludedFromSim', symbol.instances[0].excludedFromSim === true);
symbol.setInBom(false); // "exclude from bom" checked -> setInBom(false)
check('setInBom(false) marks excludedFromBom true', symbol.instances[0].excludedFromBom === true);
symbol.setOnBoard(false);
check('setOnBoard(false) marks excludedFromBoard true', symbol.instances[0].excludedFromBoard === true);
symbol.setInPosFiles(false);
check('setInPosFiles(false) marks excludedFromPosFiles true', symbol.instances[0].excludedFromPosFiles === true);

// setMirror
symbol.setMirror('x');
check('setMirror("x") -> getMirror() "x"', symbol.getMirror() === 'x');
symbol.setMirror('y');
check('setMirror("y") -> getMirror() "y" (replace, not compose)', symbol.getMirror() === 'y');
symbol.setMirror(null);
check('setMirror(null) clears mirror', symbol.getMirror() === null);

// --- SchShape: style setters (find a shape with a border/fill, e.g. via a rule area's polyline, or a wire) ---
const wire = screen.items.find(i => i.type === 61);
wire.setStroke(0.5, 'dash');
const wireStroke = wire.getStroke();
check('wire setStroke updates width+type', close(wireStroke.width, 0.5) && wireStroke.type === 'dash', JSON.stringify(wireStroke));
wire.setStrokeColor(255, 0, 0, 1);
check('wire setStrokeColor readable via getStrokeColorOverride', wire.getStrokeColorOverride() === 'rgba(255,0,0,1)', wire.getStrokeColorOverride());

// --- SchJunction: diameter + color ---
const junction = screen.items.find(i => i.type === 57);
if (junction) {
	junction.setDiameter(0.8);
	check('junction setDiameter readable via getDiameter', close(junction.getDiameter(), 0.8), junction.getDiameter());
	check('junction getColorOverride starts null', junction.getColorOverride() === null);
	junction.setColor(0, 255, 0, 1);
	check('junction setColor readable via getColorOverride', junction.getColorOverride() === 'rgba(0, 255, 0, 1)', junction.getColorOverride());
}

// --- SchTextBase: setFont / setFontColor / value setter (labels) ---
const label = screen.items.find(i => i.type === 66);
if (label) {
	label.setFont(2, 2, true, true, 0.3);
	check('label setFont updates size (both italic+bold touched)', label.text.isItalic === true && label.text.isBold === true);
	check('label getFontColorOverride starts null', label.getFontColorOverride() === null);
	label.setFontColor(10, 20, 30, 1);
	check('label setFontColor readable via getFontColorOverride', label.getFontColorOverride() === 'rgba(10, 20, 30, 1)', label.getFontColorOverride());
}

// --- Round-trip: everything above still serializes/reparses without throwing ---
const reText = serializeSchematic(sch);
const sch2 = parseSchematic(reText);
check('mutated schematic (property-panel setters) re-parses without throwing', sch2.rootSheet.screen.items.length === screen.items.length, `${ screen.items.length } vs ${ sch2.rootSheet.screen.items.length }`);

console.log(failures === 0 ? '\nALL CHECKS PASSED' : `\n${ failures } CHECK(S) FAILED`);
process.exit(failures === 0 ? 0 : 1);
