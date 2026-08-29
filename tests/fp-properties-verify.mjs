// Verification: Footprint.getVisibleProperties()/getAllProperties() — the
// gap that left BoardPainter.buildFootprint()'s Reference/Value/custom-field
// rendering block entirely skipped on the model path (typeof
// footprint.getVisibleProperties === 'function' was always false), so a
// model-rendered board showed pads only, no reference/value silkscreen/fab
// text. getAllProperties() also feeds footprintTextVars() for `${REFERENCE}`/
// `${VALUE}` resolution inside fp_text body graphics. Run from the monorepo
// root with:
//   npx tsx --tsconfig apps/KiOnline/tsconfig.json shared/kicad-model/tests/fp-properties-verify.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseBoard } from '@kicad-model/src/pcb/io';
import { BoardPainter } from '@kicad-render/paint/BoardPainter';
import { registerDefaultKicadClasses } from '@kicad-render/RegisterDefaultClasses';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
let failures = 0;
function check(label, cond, detail) {
	if (cond) console.log(`OK   ${ label }`);
	else { console.error(`FAIL ${ label }${ detail !== undefined ? ' -- ' + detail : '' }`); failures++; }
}

registerDefaultKicadClasses();

const file = path.join(ROOT, 'apps/kicad/demos/jetson-agx-thor-baseboard/jetson-agx-thor-baseboard.kicad_pcb');
const board = parseBoard(fs.readFileSync(file, 'utf8'));

const fp = board.footprints.find(f => f.getVisibleProperties().Reference?.propertyValue) ?? board.footprints[0];
const visible = fp.getVisibleProperties();
console.log('sample footprint visible properties:', Object.keys(visible), { ref: visible.Reference?.propertyValue, val: visible.Value?.propertyValue });
check('getVisibleProperties returns non-empty', Object.keys(visible).length > 0, Object.keys(visible));
check('Reference field present with real text', !!visible.Reference?.propertyValue, visible.Reference?.propertyValue);
check('getOrigin/getLayer/getFont/getAnchorPoint are callable', ['getOrigin', 'getLayer', 'getFont', 'getAnchorPoint'].every(m => typeof visible.Reference?.[m] === 'function'));

const allProps = fp.getAllProperties();
check('getAllProperties includes Reference', typeof allProps.Reference === 'string' && allProps.Reference.length > 0, allProps.Reference);

// A hidden field must be excluded from getVisibleProperties() but still
// present in getAllProperties() (var resolution shouldn't care about
// visibility) — find one if this fixture has any.
const fpWithHidden = board.footprints.find(f => f.fields.some(field => field.hide));
if (fpWithHidden) {
	const hiddenField = fpWithHidden.fields.find(field => field.hide);
	check('hidden field excluded from getVisibleProperties', fpWithHidden.getVisibleProperties()[hiddenField.name] === undefined, hiddenField.name);
	check('hidden field still present in getAllProperties', fpWithHidden.getAllProperties()[hiddenField.name] === hiddenField.text, hiddenField.name);
}

const painter = new BoardPainter();
const scene = painter.buildFromModel(board);
let refItemCount = 0;
for (const items of scene.layerBuckets.values()) {
	for (const item of items) if (item.kind === 'footprint-ref') refItemCount++;
}
console.log('footprint-ref painted items:', refItemCount, 'across', board.footprints.length, 'footprints');
check('footprint-ref items now render on the model path (was 0 before this fix)', refItemCount > 0, refItemCount);

console.log(failures === 0 ? '\nALL CHECKS PASSED' : `\n${ failures } CHECK(S) FAILED`);
process.exit(failures === 0 ? 0 : 1);
