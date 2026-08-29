// Verification: footprint-embedded PCB_TABLE (parse, serialize, model
// render) — footprint-local coordinates (unlike a footprint-embedded
// dimension, which is board-absolute; see Footprint.tables' doc comment),
// justify parsing on table cells, and board-root PCB_TABLE_T=11 render
// dispatch. Run from the monorepo root with:
//   npx tsx --tsconfig apps/KiOnline/tsconfig.json shared/kicad-model/tests/pcb-table-embedded-verify.mjs
import fs from 'node:fs';
import { parseBoard, serializeBoard } from '@kicad-model/src/pcb/io';
import { BoardPainter } from '@kicad-render/paint/BoardPainter';
import { registerDefaultKicadClasses } from '@kicad-render/RegisterDefaultClasses';

let failures = 0;
function check(label, cond, detail) {
	if (cond) console.log(`OK   ${label}`);
	else { console.error(`FAIL ${label}${detail ? ' -- ' + JSON.stringify(detail) : ''}`); failures++; }
}

registerDefaultKicadClasses();

const file = 'apps/kicad/qa/data/pcbnew/embedded_table_rotated_legacy_v10.kicad_pcb';
const text = fs.readFileSync(file, 'utf8');
const board = parseBoard(text);
const fpTables = board.footprints.flatMap(fp => fp.tables);
check('footprint-embedded tables: 5 total', fpTables.length === 5, fpTables.length);
for (const t of fpTables) {
	check(`table ${t.uuid.asString()}: columnCount 2`, t.columnCount === 2, t.columnCount);
	check(`table ${t.uuid.asString()}: 4 cells`, t.cells.length === 4, t.cells.length);
	const c0 = t.cells[0];
	check(`table ${t.uuid.asString()}: cell has text`, typeof c0.value === 'string' && c0.value.length > 0, c0.value);
	check(`table ${t.uuid.asString()}: cell justify "left" parsed`, c0.hJustify === -1, c0.hJustify);
	// Footprint-local coords: small magnitude, same as fp_line siblings, NOT board-absolute.
	const startEnd = c0.getStartEnd();
	check(`table ${t.uuid.asString()}: footprint-local coords`, Math.abs(startEnd.start.x) < 50, startEnd.start);
}

const painter = new BoardPainter();
const scene = painter.buildFromModel(board);
let tableItems = 0;
for (const bucket of scene.layerBuckets.values()) {
	for (const it of bucket) {
		if (typeof it.id === 'string' && it.id.includes(':borders')) tableItems++;
	}
}
check('render: footprint-embedded tables produce border paint items', tableItems === 5, tableItems);

// Rotated footprint sanity: confirm table geometry actually moved off the
// footprint-local origin after the footprint transform is applied (proves
// footprintMatrix is really being used, not silently ignored).
let allNearOrigin = true;
for (const bucket of scene.layerBuckets.values()) {
	for (const it of bucket) {
		if (typeof it.id === 'string' && it.id.includes(':borders')) {
			const cx = it.bbox.x + it.bbox.w / 2, cy = it.bbox.y + it.bbox.h / 2;
			if (Math.abs(cx) > 1 || Math.abs(cy) > 1) allNearOrigin = false;
		}
	}
}
check('render: table paint items transformed by footprint placement (not stuck at local origin)', !allNearOrigin);

const reText = serializeBoard(board);
const board2 = parseBoard(reText);
const fpTables2 = board2.footprints.flatMap(fp => fp.tables);
check('round-trip: footprint-embedded table count preserved', fpTables2.length === 5, fpTables2.length);
const orig = fpTables.map(t => t.uuid.asString()).sort();
const round = fpTables2.map(t => t.uuid.asString()).sort();
check('round-trip: table uuids preserved', JSON.stringify(orig) === JSON.stringify(round));
const c0round = fpTables2[0].cells[0];
check('round-trip: cell justify preserved', c0round.hJustify === -1, c0round.hJustify);

// Board-root PCB_TABLE_T=11 render dispatch — no real root-table fixture
// found, so re-parent one real parsed table to the board root as a smoke test.
{
	const t = board.footprints[0].tables[0];
	t.parent = board;
	board.drawings.push(t);
	const scene2 = painter.buildFromModel(board);
	let found = false;
	for (const bucket of scene2.layerBuckets.values()) {
		for (const it of bucket) {
			if (it.id === `${ t.uuid.asString() }:borders`) found = true;
		}
	}
	check('render: board-root PCB_TABLE_T dispatch produces a border item (no footprintId prefix)', found);
}

console.log(failures === 0 ? '\nALL CHECKS PASSED' : `\n${failures} CHECK(S) FAILED`);
process.exit(failures === 0 ? 0 : 1);
