// Verification: Phase 2 (ModelMigrationPlan.md) — SCH_COMMIT's Push()/
// applyUndo()/applyRedo() mechanism, exercised end-to-end for the first
// time ever (every prior shadow-verify this session used .Modify()/.Add()/
// .Remove()/.Push() only, one-way — never applyUndo/applyRedo, since every
// pass so far was a one-way observational check, not an actual undo).
//
// Reading every relevant .clone() (not just planning to test them) found 3
// real, pre-existing aliasing bugs this test would otherwise have caught
// the hard way: SchematicSymbol.clone() and SchematicSheet.clone() both did
// `n.text = f.text` (a bare reference to the field's mutable TextAttrs
// object, not an independent copy) instead of `f.text.cloneText()`, and
// SchematicSheet.clone() didn't clone its pins array at all (SchematicSheetPin
// had no clone() method to call). All three fixed as part of this pass.
//
// Run from the monorepo root with:
//   npx tsx --tsconfig apps/KiOnline/tsconfig.json shared/kicad-model/tests/sch-commit-undo-redo-verify.mjs
import fs from 'node:fs';
import { parseSchematic } from '@kicad-model/src/schematic/sch_io';
import { SchematicSymbol } from '@kicad-model/src/schematic/SchematicSymbol';
import { SchematicSheet } from '@kicad-model/src/schematic/SchematicSheet';
import { SchWire } from '@kicad-model/src/schematic/SchWire';
import { SCH_COMMIT } from '@kicad-model/src/schematic/SchCommit';

let failures = 0;
function check(label, cond, detail) {
	if (cond) console.log(`OK   ${ label }`);
	else { console.error(`FAIL ${ label }${ detail !== undefined ? ' -- ' + JSON.stringify(detail) : '' }`); failures++; }
}

const file = 'shared/kicad-io/examples/sample-data/hierarchical-project/Connectors.kicad_sch';
const text = fs.readFileSync(file, 'utf8');

// --- ADD -> undo -> redo (a new wire) ---
{
	const schematic = parseSchematic(text);
	const screen = schematic.allScreens()[0];
	const before = screen.items.length;

	const wire = new SchWire(screen, undefined, 'wire');
	wire.setPoints([{ x: 300, y: 300 }, { x: 320, y: 300 }]);
	const uuid = wire.getUuid();

	const commit = new SCH_COMMIT('Add wire');
	commit.Add(wire);
	const addressAdd = commit.Push(screen);
	check('add: item count increased by 1', screen.items.length === before + 1);
	check('add: item findable by uuid', !!screen.getItemByUuid(uuid));

	commit.applyUndo(addressAdd, screen);
	check('add-undo: item count back to original', screen.items.length === before);
	check('add-undo: item no longer findable', !screen.getItemByUuid(uuid));

	commit.applyRedo(addressAdd, screen);
	check('add-redo: item count increased again', screen.items.length === before + 1);
	check('add-redo: item findable again', !!screen.getItemByUuid(uuid));

	// idempotency: undo/redo again
	commit.applyUndo(addressAdd, screen);
	commit.applyRedo(addressAdd, screen);
	check('add: repeated undo/redo cycle is stable', screen.items.length === before + 1 && !!screen.getItemByUuid(uuid));
}

// --- REMOVE -> undo -> redo (an existing wire) ---
{
	const schematic = parseSchematic(text);
	const screen = schematic.allScreens()[0];
	const target = screen.items.find(i => i instanceof SchWire);
	check('remove: found a real wire to remove', !!target);
	if (target) {
		const uuid = target.getUuid();
		const before = screen.items.length;

		const commit = new SCH_COMMIT('Remove wire');
		commit.Remove(target);
		const addressRemove = commit.Push(screen);
		check('remove: item count decreased by 1', screen.items.length === before - 1);
		check('remove: item no longer findable', !screen.getItemByUuid(uuid));

		commit.applyUndo(addressRemove, screen);
		check('remove-undo: item count restored', screen.items.length === before);
		check('remove-undo: item findable again', !!screen.getItemByUuid(uuid));

		commit.applyRedo(addressRemove, screen);
		check('remove-redo: item count decreased again', screen.items.length === before - 1);
		check('remove-redo: item no longer findable', !screen.getItemByUuid(uuid));
	}
}

// --- MODIFY, single symbol: position+rotation AND a field text edit ---
// (the exact case the SchematicSymbol.clone() text-aliasing bug broke)
{
	const schematic = parseSchematic(text);
	const screen = schematic.allScreens()[0];
	const symbol = screen.items.find(i => i instanceof SchematicSymbol && i.fields.some(f => f.getName() === 'Reference'));
	check('modify-symbol: found a real symbol', !!symbol);
	if (symbol) {
		const uuid = symbol.getUuid();
		const beforeOrigin = symbol.getOrigin();
		const beforeRef = symbol.getProperties().find(f => f.getName() === 'Reference')?.getText();

		const commit = new SCH_COMMIT('Move + rename symbol');
		commit.Modify(symbol);
		symbol.setOrigin(beforeOrigin.x + 10, beforeOrigin.y + 5, (beforeOrigin.rotation + 90) % 360);
		symbol.setProperty('Reference', 'ZZZ99');
		const address = commit.Push(screen);

		const afterRef = symbol.getProperties().find(f => f.getName() === 'Reference')?.getText();
		check('modify-symbol: field actually changed before undo', afterRef === 'ZZZ99', afterRef);

		commit.applyUndo(address, screen);
		const undoneOrigin = symbol.getOrigin();
		const undoneRef = symbol.getProperties().find(f => f.getName() === 'Reference')?.getText();
		check('modify-symbol undo: origin restored', Math.abs(undoneOrigin.x - beforeOrigin.x) < 1e-3 && Math.abs(undoneOrigin.y - beforeOrigin.y) < 1e-3 && undoneOrigin.rotation === beforeOrigin.rotation, { beforeOrigin, undoneOrigin });
		check('modify-symbol undo: field text GENUINELY restored (the aliasing bug this test targets)', undoneRef === beforeRef, { beforeRef, undoneRef });

		commit.applyRedo(address, screen);
		const redoneOrigin = symbol.getOrigin();
		const redoneRef = symbol.getProperties().find(f => f.getName() === 'Reference')?.getText();
		check('modify-symbol redo: origin re-applied', Math.abs(redoneOrigin.x - (beforeOrigin.x + 10)) < 1e-3);
		check('modify-symbol redo: field text re-applied', redoneRef === 'ZZZ99', redoneRef);
	}
}

// --- MODIFY, a sheet with pins (the SchematicSheet.clone() pins-not-cloned bug) ---
{
	const sheetFile = 'C:/Projects/Personal/GigaMicroEPCV2/GigaMicroEPCV2.kicad_sch';
	const sheetText = fs.readFileSync(sheetFile, 'utf8');
	const schematic = parseSchematic(sheetText);
	const screen = schematic.allScreens()[0];
	const sheet = screen.items.find(i => i instanceof SchematicSheet && i.pins.length > 0);
	check('modify-sheet: found a real sheet with pins', !!sheet);
	if (sheet) {
		const pin = sheet.pins[0];
		const beforeSheetOrigin = sheet.getOrigin();
		const beforePinOrigin = pin.getOrigin();
		const beforePinText = pin.getText();

		const commit = new SCH_COMMIT('Move sheet');
		commit.Modify(sheet);
		sheet.setOrigin(beforeSheetOrigin.x + 20, beforeSheetOrigin.y + 15);
		pin.setOrigin(beforePinOrigin.x + 20, beforePinOrigin.y + 15);
		pin.setText('CHANGED');
		const address = commit.Push(screen);

		// copyItemState() replaces the whole `pins` array with fresh clones
		// (the correct undo/redo behavior) — re-fetch sheet.pins[0] fresh
		// after each undo/redo rather than reusing the pre-mutation `pin`
		// reference, same "fresh lookup, not a stale captured reference"
		// pattern the symbol/field case above already uses correctly.
		commit.applyUndo(address, screen);
		const undoneSheetOrigin = sheet.getOrigin();
		const undonePin = sheet.pins[0];
		const undonePinOrigin = undonePin.getOrigin();
		const undonePinText = undonePin.getText();
		check('modify-sheet undo: sheet origin restored', Math.abs(undoneSheetOrigin.x - beforeSheetOrigin.x) < 1e-3 && Math.abs(undoneSheetOrigin.y - beforeSheetOrigin.y) < 1e-3, { beforeSheetOrigin, undoneSheetOrigin });
		check('modify-sheet undo: pin origin GENUINELY restored (the pins-not-cloned bug this test targets)', Math.abs(undonePinOrigin.x - beforePinOrigin.x) < 1e-3 && Math.abs(undonePinOrigin.y - beforePinOrigin.y) < 1e-3, { beforePinOrigin, undonePinOrigin });
		check('modify-sheet undo: pin text GENUINELY restored', undonePinText === beforePinText, { beforePinText, undonePinText });

		commit.applyRedo(address, screen);
		const redonePin = sheet.pins[0];
		check('modify-sheet redo: sheet origin re-applied', Math.abs(sheet.getOrigin().x - (beforeSheetOrigin.x + 20)) < 1e-3);
		check('modify-sheet redo: pin origin re-applied', Math.abs(redonePin.getOrigin().x - (beforePinOrigin.x + 20)) < 1e-3);
		check('modify-sheet redo: pin text re-applied', redonePin.getText() === 'CHANGED');
	}
}

// --- MULTI-entry commit: two symbols Modified in one Push() (matching annotateSchematic's batch shape) ---
{
	const schematic = parseSchematic(text);
	const screen = schematic.allScreens()[0];
	const symbols = screen.items.filter(i => i instanceof SchematicSymbol && i.fields.some(f => f.getName() === 'Reference')).slice(0, 2);
	check('multi-modify: found at least 2 real symbols', symbols.length >= 2, symbols.length);
	if (symbols.length >= 2) {
		const [a, b] = symbols;
		const beforeA = a.getOrigin(), beforeB = b.getOrigin();

		const commit = new SCH_COMMIT('Move two symbols');
		commit.Modify(a);
		commit.Modify(b);
		a.setOrigin(beforeA.x + 5, beforeA.y, beforeA.rotation);
		b.setOrigin(beforeB.x + 7, beforeB.y, beforeB.rotation);
		const address = commit.Push(screen);
		check('multi-modify: one commit staged both entries', address.picked.length === 2, address.picked.length);

		commit.applyUndo(address, screen);
		check('multi-undo: BOTH symbols restored', Math.abs(a.getOrigin().x - beforeA.x) < 1e-3 && Math.abs(b.getOrigin().x - beforeB.x) < 1e-3,
			{ a: a.getOrigin(), b: b.getOrigin() });

		commit.applyRedo(address, screen);
		check('multi-redo: BOTH symbols re-moved', Math.abs(a.getOrigin().x - (beforeA.x + 5)) < 1e-3 && Math.abs(b.getOrigin().x - (beforeB.x + 7)) < 1e-3,
			{ a: a.getOrigin(), b: b.getOrigin() });

		// idempotency
		commit.applyUndo(address, screen);
		commit.applyRedo(address, screen);
		commit.applyUndo(address, screen);
		check('multi: repeated undo/redo/undo cycle stable', Math.abs(a.getOrigin().x - beforeA.x) < 1e-3 && Math.abs(b.getOrigin().x - beforeB.x) < 1e-3);
	}
}

check('original fixture files on disk are untouched', fs.readFileSync(file, 'utf8') === text);

console.log(failures === 0 ? '\nALL CHECKS PASSED' : `\n${ failures } CHECK(S) FAILED`);
process.exit(failures === 0 ? 0 : 1);
