// Verification: SchTitleBlock (drawing-sheet/title-block frame border) —
// the gap found via apps/KiOnline/ModelMigrationPlan.md's Phase 0
// shadow-render diff (Frame layer: 54 ast vs 0 model on Connectors.kicad_sch).
// Checks parsing, model-path text-var-ready fields, buildSchematicFromModel's
// Frame layer rendering, and serialize/reparse round-trip. Run from the
// monorepo root with:
//   npx tsx --tsconfig apps/KiOnline/tsconfig.json shared/kicad-model/tests/titleblock-frame-verify.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseSchematic, serializeSchematic } from '@kicad-model/src/schematic/sch_io';
import { SchematicPainter } from '@kicad-render/paint/SchematicPainter';
import { registerDefaultKicadClasses } from '@kicad-render/RegisterDefaultClasses';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
let failures = 0;
function check(label, cond, detail) {
	if (cond) console.log(`OK   ${ label }`);
	else { console.error(`FAIL ${ label }${ detail ? ' -- ' + detail : '' }`); failures++; }
}

registerDefaultKicadClasses();

const file = path.join(ROOT, 'apps/kicad/demos/vme-wren/front-panel-io.kicad_sch');
const text = fs.readFileSync(file, 'utf8');
const sch = parseSchematic(text);
const tb = sch.rootSheet.screen.titleBlock;
console.log('parsed title block:', {
	title: tb.title, rev: tb.rev, company: tb.company,
	comments: Object.fromEntries(tb.comments),
});

check('title parsed', tb.title === 'Front-Panel Connections', tb.title);
check('rev parsed', tb.rev === '-', tb.rev);
check('company parsed', tb.company === 'CERN', tb.company);
check('comment 1 parsed', tb.comments.get(1) === 'PXIE-WREN', tb.comments.get(1));
check('comment 3 parsed', tb.comments.get(3) === 'BE-CEM', tb.comments.get(3));

class Probe extends SchematicPainter {
	symbolFields() { return this.symbolFieldsByRef; }
}
const painter = new Probe();
const scene = painter.buildSchematicFromModel(sch, { sheetNumber: 1, sheetCount: 1, sheetPath: '/', filename: 'front-panel-io.kicad_sch' });
const frameItems = scene.layerBuckets.get('Frame') ?? [];
check('frame items rendered', frameItems.length > 0, frameItems.length);

// ${REFDES:FIELD} resolution depends on symbolFieldsByRef, which needs a
// findChildrenByClass shim (modelRootShim) same as the title-block needed
// findFirstChildByName — same class of gap, closed alongside this one.
const fieldsMap = painter.symbolFields();
check('symbolFieldsByRef populated', fieldsMap.size > 0, fieldsMap.size);

// Round-trip: title block survives serialize/reparse.
const reText = serializeSchematic(sch);
const sch2 = parseSchematic(reText);
const tb2 = sch2.rootSheet.screen.titleBlock;
check('round-trip: title preserved', tb2.title === tb.title, tb2.title);
check('round-trip: company preserved', tb2.company === tb.company, tb2.company);
check('round-trip: comment 4 preserved', tb2.comments.get(4) === tb.comments.get(4), tb2.comments.get(4));
check('round-trip: paper size preserved', sch2.rootSheet.screen.page.name === sch.rootSheet.screen.page.name, sch2.rootSheet.screen.page.name);

console.log(failures === 0 ? '\nALL CHECKS PASSED' : `\n${ failures } CHECK(S) FAILED`);
process.exit(failures === 0 ? 0 : 1);
