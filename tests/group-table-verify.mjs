// Verification (3rd wave): SchGroup (selection grouping) and SchTable/
// SchTableCell (KiCad 8+ root-level tables) — parse+serialize only for
// tables (no model render path yet, see SchTable.ts). Run from the monorepo
// root with:
//   npx tsx --tsconfig apps/KiOnline/tsconfig.json shared/kicad-model/tests/group-table-verify.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseSchematic, serializeSchematic } from '@kicad-model/src/schematic/sch_io';
import { SchGroup } from '@kicad-model/src/schematic/SchGroup';
import { SchTable } from '@kicad-model/src/schematic/SchTable';
import { SchTableCell } from '@kicad-model/src/schematic/SchTableCell';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
let failures = 0;
function check(label, cond, detail) {
	if (cond) { console.log(`OK   ${ label }`); }
	else { console.error(`FAIL ${ label }${ detail ? ' -- ' + detail : '' }`); failures++; }
}

// --- 1) group: api_kitchen_sink.kicad_sch -----------------------------------
{
	const file = path.join(ROOT, 'apps/kicad/qa/data/eeschema/api_kitchen_sink.kicad_sch');
	const text = fs.readFileSync(file, 'utf8');
	const sch = parseSchematic(text);
	const items = sch.rootSheet.screen.items;
	const groups = items.filter(i => i instanceof SchGroup);
	check('groups: 1', groups.length === 1, `got ${ groups.length }`);
	const g = groups[0];
	if (g) {
		check('group: name "MyGroup"', g.groupName === 'MyGroup', g.groupName);
		check('group: locked', g.locked === true, g.locked);
		check('group: 4 members', g.memberUuids.length === 4, g.memberUuids.length);
		check('group: member uuid matches', g.memberUuids[0] === '1c20a5ba-7190-401a-b021-abb688d52ffd', g.memberUuids[0]);
	}

	const reText = serializeSchematic(sch);
	const sch2 = parseSchematic(reText);
	const groups2 = sch2.rootSheet.screen.items.filter(i => i instanceof SchGroup);
	check('round-trip: group preserved', groups2.length === 1, groups2.length);
	if (groups2[0]) {
		check('round-trip: group name preserved', groups2[0].groupName === 'MyGroup', groups2[0].groupName);
		check('round-trip: group locked preserved', groups2[0].locked === true);
		check('round-trip: group members preserved', JSON.stringify(groups2[0].memberUuids.slice().sort())
			=== JSON.stringify(g.memberUuids.slice().sort()));
	}
}

// --- 2) table: jetson power.kicad_sch ---------------------------------------
{
	const file = path.join(ROOT, 'apps/kicad/demos/jetson-agx-thor-baseboard/power.kicad_sch');
	const text = fs.readFileSync(file, 'utf8');
	const sch = parseSchematic(text);
	const items = sch.rootSheet.screen.items;
	const tables = items.filter(i => i instanceof SchTable);
	check('tables: 1', tables.length === 1, `got ${ tables.length }`);
	const t = tables[0];
	if (t) {
		check('table: column_count 4', t.columnCount === 4, t.columnCount);
		check('table: 44 cells', t.cells.length === 44, t.cells.length);
		check('table: 4 column widths', t.columnWidths.length === 4, t.columnWidths.length);
		check('table: 11 row heights', t.rowHeights.length === 11, t.rowHeights.length);
		check('table: border external+header', t.borderExternal === true && t.borderHeader === true);
		check('table: separators rows+cols', t.separatorRows === true && t.separatorCols === true);
		const c0 = t.cells[0];
		check('cell 0: text "Sequence"', c0 && c0.getText() === 'Sequence', c0?.getText());
		check('cell 0: size 22.86x5.08mm', c0 && Math.abs(c0.getSize().width - 22.86) < 0.001
			&& Math.abs(c0.getSize().height - 5.08) < 0.001, c0 ? JSON.stringify(c0.getSize()) : 'none');
		check('cell 0: span 1x1', c0 && c0.colSpan === 1 && c0.rowSpan === 1);
		check('cell 0: margins ~0.9525mm', c0 && c0.getMarginsMM().every(m => Math.abs(m - 0.9525) < 0.001),
			c0 ? c0.getMarginsMM() : 'none');
	}

	const reText = serializeSchematic(sch);
	const sch2 = parseSchematic(reText);
	const tables2 = sch2.rootSheet.screen.items.filter(i => i instanceof SchTable);
	check('round-trip: table preserved', tables2.length === 1, tables2.length);
	if (tables2[0]) {
		check('round-trip: cell count preserved', tables2[0].cells.length === 44, tables2[0].cells.length);
		check('round-trip: column_count preserved', tables2[0].columnCount === 4);
		check('round-trip: column widths preserved', tables2[0].columnWidths.length === 4);
		check('round-trip: first cell text preserved', tables2[0].cells[0]?.getText() === 'Sequence',
			tables2[0].cells[0]?.getText());
	}
}

console.log(failures === 0 ? '\nALL CHECKS PASSED' : `\n${ failures } CHECK(S) FAILED`);
process.exit(failures === 0 ? 0 : 1);
