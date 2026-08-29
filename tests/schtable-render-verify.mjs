// Verification: SchTable model rendering (border/separator lines + per-cell
// text, via wrapSchTableForPaint()'s AST-shaped shim over buildTable()) —
// previously deliberately deferred; parse/serialize was already verified
// elsewhere (see group-table-verify.mjs). Run from the monorepo root with:
//   npx tsx --tsconfig apps/KiOnline/tsconfig.json shared/kicad-model/tests/schtable-render-verify.mjs
import fs from 'node:fs';
import { parseSchematic, serializeSchematic } from '@kicad-model/src/schematic/sch_io';
import { SchTable } from '@kicad-model/src/schematic/SchTable';
import { SchematicPainter } from '@kicad-render/paint/SchematicPainter';

let failures = 0;
function check(label, cond, detail) {
	if (cond) console.log(`OK   ${label}`);
	else { console.error(`FAIL ${label}${detail ? ' -- ' + JSON.stringify(detail) : ''}`); failures++; }
}

const file = 'apps/kicad/demos/jetson-agx-thor-baseboard/power.kicad_sch';
const text = fs.readFileSync(file, 'utf8');
const schematic = parseSchematic(text);
const tables = schematic.allScreens().flatMap(s => s.items.filter(i => i instanceof SchTable));
check('SchTable: 1 found', tables.length === 1, tables.length);
const t = tables[0];
check('SchTable: column_count 4', t.columnCount === 4, t.columnCount);
check('SchTable: 44 cells', t.cells.length === 44, t.cells.length);

const painter = new SchematicPainter();
const scene = painter.buildSchematicFromModel(schematic, { sheetNumber: 1, sheetCount: 1, sheetPath: '/', filename: 'power.kicad_sch' });
const allItems = [...scene.layerBuckets.values()].flat();
console.log('  (total painted items:', allItems.length, ', layers:', [...scene.layerBuckets.keys()].join(','), ')');
let borderItem = null, textItems = 0, fillItems = 0;
for (const item of allItems) {
	if (typeof item.id === 'string' && item.id.includes(':borders')) borderItem = item;
	if (typeof item.id === 'string' && item.id.includes(':cell:') && item.id.endsWith(':text')) textItems++;
	if (typeof item.id === 'string' && item.id.includes(':cell:') && item.id.endsWith(':fill')) fillItems++;
}
check('render: table border item produced', borderItem !== null);
check('render: table cell text items produced (<=44, some cells may be empty)', textItems > 0 && textItems <= 44, textItems);
console.log('  (fill items:', fillItems, ')');

if (borderItem) {
	const cx = borderItem.bbox.x + borderItem.bbox.w / 2, cy = borderItem.bbox.y + borderItem.bbox.h / 2;
	check('render: table position is plausible (not at origin)', Math.abs(cx) > 1 || Math.abs(cy) > 1, { cx, cy });
}

const reText = serializeSchematic(schematic);
const schematic2 = parseSchematic(reText);
const tables2 = schematic2.allScreens().flatMap(s => s.items.filter(i => i instanceof SchTable));
check('round-trip: table count preserved', tables2.length === 1, tables2.length);
check('round-trip: cell count preserved', tables2[0]?.cells.length === 44, tables2[0]?.cells.length);
const scene2 = painter.buildSchematicFromModel(schematic2, { sheetNumber: 1, sheetCount: 1, sheetPath: '/', filename: 'power.kicad_sch' });
let border2 = false;
for (const item of [...scene2.layerBuckets.values()].flat()) if (typeof item.id === 'string' && item.id.includes(':borders')) border2 = true;
check('round-trip: still renders after reparse', border2);

console.log(failures === 0 ? '\nALL CHECKS PASSED' : `\n${failures} CHECK(S) FAILED`);
process.exit(failures === 0 ? 0 : 1);
