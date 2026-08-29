// Verification: BoardPainter.buildFootprint()'s model-path rendering of
// footprint-body graphics (fp_line/fp_rect/fp_circle/fp_arc/fp_poly/fp_text)
// via wrapFpGraphicForPaint() — Footprint.findChildrenByClass() is a
// deliberate empty-array stub (see its own doc comment), so this wiring
// dispatches by FpGraphic.kind directly instead, wrapping each in the
// AST-shaped accessors buildFpLine/buildFpRect/etc already expect. Compares
// the model scene's rendered "graphic"-kind item counts against the AST
// scene's, per-layer, for the same real board. EVERY layer now matches
// exactly except "PadNumbers" (a legitimate, unrelated difference — the
// model resolves via net-name labels through the board's net table the way
// real KiCad does, while the AST path's naive file-literal reader can't,
// since a via's file entry only ever stores its net ID, never its name; see
// PLAN.md's own note on this, and pad-layers-verify.mjs for the fix that
// closed the other layers that were near this same code path). Total
// "graphic"-kind item count is therefore checked as an EXACT equation (ast +
// the known PadNumbers delta), not a loose ratio. Run from the monorepo root
// with:
//   npx tsx --tsconfig apps/KiOnline/tsconfig.json shared/kicad-model/tests/fp-graphics-render-verify.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { KicadParser } from '@kicad-io/KicadParser';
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
const painter = new BoardPainter();

// A smaller real board than jetson-agx-thor-baseboard's 523 footprints —
// building full AST + model scenes for that one in the same process runs
// the Node heap out of memory (confirmed: OOM crash mid-Mark-Compact).
const file = 'C:/Projects/Personal/GigaMicroEPCV2/GigaMicroEPCV2.kicad_pcb';
const text = fs.readFileSync(file, 'utf8');

const rootElement = new KicadParser().parse(text);
const astScene = painter.build({ rootElement }, undefined);
const board = parseBoard(text);
const modelScene = painter.buildFromModel(board);

// Footprint-embedded dimensions (ported in a later pass than this test) are
// a SECOND known, legitimate ast-vs-model delta, same spirit as PadNumbers:
// `BoardPainter.build()`'s AST path collects board-level dimensions via
// `board.rootElement.findChildrenByClass(...)`, which — confirmed in
// kicad-io's own KicadElement — is a SHALLOW `this.children.filter(...)`,
// not recursive, so it only ever sees DIRECT children of the board root and
// has never picked up a `(dimension ...)` nested inside a `(footprint ...)`
// block. The model path now renders these correctly (see PLAN.md's
// "Footprint-embedded dimension" entry); the AST path's omission is the
// pre-existing limitation, not something to match "down" to.
const fpDimensionUuids = new Set(board.footprints.flatMap(fp => fp.dimensions.map(d => d.uuid.asString())));

function graphicCount(scene, excludeFpDimensions = false) {
	let n = 0;
	for (const items of scene.layerBuckets.values()) {
		for (const item of items) {
			if (item.kind !== 'graphic') continue;
			if (excludeFpDimensions && typeof item.id === 'string' && [...fpDimensionUuids].some(u => item.id.startsWith(u))) continue;
			n++;
		}
	}
	return n;
}
function padNumbersCount(scene) {
	return (scene.layerBuckets.get('PadNumbers') ?? []).filter(i => i.kind === 'graphic').length;
}
const astGraphics = graphicCount(astScene);
const modelGraphics = graphicCount(modelScene, true);
const padNumbersDelta = padNumbersCount(modelScene) - padNumbersCount(astScene);
console.log('graphic-kind items: ast =', astGraphics, ' model (excl. footprint-embedded dimensions) =', modelGraphics, ' (PadNumbers delta:', padNumbersDelta, ')');
check('model path now renders footprint-body graphics (was 0 before this fix)', modelGraphics > 0, modelGraphics);
check('total graphic-kind items match exactly once the known PadNumbers delta is accounted for', modelGraphics === astGraphics + padNumbersDelta, `${ astGraphics } + ${ padNumbersDelta } != ${ modelGraphics }`);

// Every non-PadNumbers layer should now match the AST path exactly, once
// footprint-embedded-dimension items (see above) are excluded from the model side.
const layers = new Set([...astScene.layerBuckets.keys(), ...modelScene.layerBuckets.keys()]);
let layerMismatches = [];
for (const layer of layers) {
	if (layer === 'PadNumbers') continue;
	const ast = (astScene.layerBuckets.get(layer) ?? []).filter(i => i.kind === 'graphic').length;
	const model = (modelScene.layerBuckets.get(layer) ?? []).filter(i => i.kind === 'graphic'
		&& !(typeof i.id === 'string' && [...fpDimensionUuids].some(u => i.id.startsWith(u)))).length;
	if (ast !== model) layerMismatches.push(`${ layer }: ast=${ ast } model=${ model }`);
}
check('every non-PadNumbers layer matches exactly', layerMismatches.length === 0, layerMismatches.join(', '));

// The excluded items are exactly the footprint-embedded dimensions' own
// paint items (2 each: line + text) — not an accidental over-broad filter.
const excludedCount = graphicCount(modelScene, false) - graphicCount(modelScene, true);
check('excluded model items are exactly the footprint-embedded dimensions (2 each)', excludedCount === fpDimensionUuids.size * 2,
	{ excludedCount, expected: fpDimensionUuids.size * 2 });

const astSilk = (astScene.layerBuckets.get('F.SilkS') ?? []).filter(i => i.kind === 'graphic').length;
const modelSilk = (modelScene.layerBuckets.get('F.SilkS') ?? []).filter(i => i.kind === 'graphic').length;
console.log('F.SilkS graphic items: ast =', astSilk, ' model =', modelSilk);
check('F.SilkS matches exactly', modelSilk === astSilk && modelSilk > 0, `${ astSilk } vs ${ modelSilk }`);

// No duplicate ids among the NEW (fp-graphics-derived) items specifically —
// distinguishes a real bug in this fix from the separate, pre-existing
// pad-derived id-collision quirk (documented in buildPad's own comments).
const seen = new Set();
let fpGraphicDupes = 0;
for (const items of modelScene.layerBuckets.values()) {
	for (const item of items) {
		if (item.kind !== 'graphic' || !/:fp-(line|rect|circle|arc|poly):/.test(item.id) && !item.id.includes(':text:')) continue;
		if (seen.has(item.id)) fpGraphicDupes++;
		seen.add(item.id);
	}
}
check('no duplicate ids among fp-graphics-derived items', fpGraphicDupes === 0, fpGraphicDupes);

console.log(failures === 0 ? '\nALL CHECKS PASSED' : `\n${ failures } CHECK(S) FAILED`);
process.exit(failures === 0 ? 0 : 1);
