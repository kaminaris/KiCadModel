// Verification: Pad `(layers ...)` parsing (BoardBuilder.applyPadLayers) —
// Padstack.layerSet() defaults to [F.Cu, B.Cu] whenever no layer has
// explicit info, and BoardBuilder.buildPad() never called setLayerInfo() at
// all, so EVERY model pad silently got the wrong layer set regardless of the
// real file: a back-side SMD pad's real `(layers "B.Cu" "B.Mask" "B.Paste")`
// became [F.Cu, B.Cu] (both copper sides, no mask/paste at all), and a
// thru_hole pad's `*.Cu *.Mask` wildcard shorthand never expanded against
// the board's real declared layers. This fed both BoardPainter's solder-
// mask/paste aperture rendering (buildPadTechnicalItems) and
// BoardSerializer.writePad's round-trip output (both read
// padstack.layerSet()). Checks parsing (SMD front/back correctness, PTH
// wildcard expansion), round-trip, and end-to-end scene rendering. Run from
// the monorepo root with:
//   npx tsx --tsconfig apps/KiOnline/tsconfig.json shared/kicad-model/tests/pad-layers-verify.mjs
import fs from 'node:fs';
import { KicadParser } from '@kicad-io/KicadParser';
import { parseBoard } from '@kicad-model/src/pcb/io';
import { BoardSerializer } from '@kicad-model/src/pcb/BoardSerializer';
import { BoardPainter } from '@kicad-render/paint/BoardPainter';
import { registerDefaultKicadClasses } from '@kicad-render/RegisterDefaultClasses';

registerDefaultKicadClasses();
let failures = 0;
function check(label, cond, detail) {
	if (cond) console.log(`OK   ${ label }`);
	else { console.error(`FAIL ${ label }${ detail !== undefined ? ' -- ' + detail : '' }`); failures++; }
}

const file = 'C:/Projects/Personal/GigaMicroEPCV2/GigaMicroEPCV2.kicad_pcb';
const text = fs.readFileSync(file, 'utf8');
const board = parseBoard(text);

// A real SMD pad should get F.Cu/F.Mask/F.Paste, NOT B.Cu (the pre-fix
// default was hardcoded [F.Cu, B.Cu] for every pad regardless of type).
const smdFp = board.footprints.find(fp => fp.pads.some(p => p.padType === 'smd'));
const smdPad = smdFp.pads.find(p => p.padType === 'smd');
const smdLayers = smdPad.getLayers();
console.log('sample SMD pad layers:', smdLayers);
check('SMD pad layers include F.Cu', smdLayers.includes('F.Cu'), smdLayers);
check('SMD pad layers do NOT include B.Cu', !smdLayers.includes('B.Cu'), smdLayers);
check('SMD pad layers include F.Mask', smdLayers.includes('F.Mask'), smdLayers);

// A real thru_hole pad should get all copper layers + both masks (wildcard
// *.Cu/*.Mask expansion against the board's declared layer set).
const pthFp = board.footprints.find(fp => fp.pads.some(p => p.padType === 'thru_hole'));
const pthPad = pthFp?.pads.find(p => p.padType === 'thru_hole');
if (pthPad) {
	const pthLayers = pthPad.getLayers();
	console.log('sample PTH pad layers:', pthLayers);
	check('PTH pad layers include F.Cu and B.Cu', pthLayers.includes('F.Cu') && pthLayers.includes('B.Cu'), pthLayers);
	check('PTH pad layers include F.Mask and B.Mask', pthLayers.includes('F.Mask') && pthLayers.includes('B.Mask'), pthLayers);
}

// Round-trip: serialize -> reparse -> same layer set.
const serializer = new BoardSerializer();
const reText = serializer.serialize(board);
const board2 = parseBoard(reText);
const smdFp2 = board2.footprints.find(fp => fp.uuid.asString() === smdFp.uuid.asString());
const smdPad2 = smdFp2.pads.find(p => p.number === smdPad.number);
const smdLayers2 = smdPad2.getLayers();
check('round-trip: SMD pad layer set preserved', JSON.stringify([...smdLayers].sort()) === JSON.stringify([...smdLayers2].sort()), `${ smdLayers } vs ${ smdLayers2 }`);

// Pad-level layer membership must now match the AST path EXACTLY (not just
// "in the same ballpark") — walk every pad in the real file through both
// KicadElementPad.getLayers() and the model Pad.getLayers() and compare.
const rootElement = new KicadParser().parse(text);
const globalLayers = (rootElement.findFirstChildByName('layers')?.layers ?? []).map(l => l.name);
let astFMaskCount = 0, modelFMaskCount = 0, totalPads = 0;
for (const fpEl of rootElement.children.filter(c => c.name === 'footprint')) {
	for (const padEl of fpEl.children.filter(c => c.name === 'pad')) {
		totalPads++;
		if (padEl.getLayers(globalLayers).includes('F.Mask')) astFMaskCount++;
	}
}
for (const fp of board.footprints) {
	for (const pad of fp.pads) {
		if (pad.getLayers().includes('F.Mask')) modelFMaskCount++;
	}
}
console.log('pads with F.Mask membership: ast =', astFMaskCount, ' model =', modelFMaskCount, ' of', totalPads, 'total pads');
check('pad-level F.Mask membership matches the AST path exactly', astFMaskCount === modelFMaskCount && astFMaskCount > 0, `${ astFMaskCount } vs ${ modelFMaskCount }`);

// End-to-end scene check, all four pad/via-technical-item layers — these
// now match EXACTLY (a second bug, in BoardPainter.buildVia(), compounded
// with this one: getElementLayers(via) is AST-shaped and always returned []
// for a model Via, so no via ever got a mask aperture either — see
// BoardPainter.buildVia's own doc comment on the fix).
const painter = new BoardPainter();
const astScene = painter.build({ rootElement }, undefined);
const modelScene = painter.buildFromModel(board);
for (const layer of ['F.Mask', 'B.Mask', 'F.Paste', 'B.Paste']) {
	const ast = (astScene.layerBuckets.get(layer) ?? []).length;
	const model = (modelScene.layerBuckets.get(layer) ?? []).length;
	console.log(`${ layer } scene items: ast =`, ast, ' model =', model);
	check(`${ layer } scene items match exactly (was massively undercounted before this fix)`, model === ast && model > 0, `${ ast } vs ${ model }`);
}

console.log(failures === 0 ? '\nALL CHECKS PASSED' : `\n${ failures } CHECK(S) FAILED`);
process.exit(failures === 0 ? 0 : 1);
