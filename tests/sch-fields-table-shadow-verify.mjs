// Verification: Phase 4 pass 7 (ModelMigrationPlan.md) — SymbolFieldsTable's
// bulk multi-sheet edit shadow-verify (commitVerified, calling the new
// shared shared/kicad-model/src/schematic/ShadowVerify.ts adapter). Unlike
// every prior shadow-verify, KicadRenderSession has no live knowledge of
// the sheets this dialog can touch — each sheet is an independent
// KicadSchematic AST object, so `preEditText` here is whatever the CALLER
// captured per sheet (sheet.rootElement.write()), not
// session.getSchematicText(). This test exercises the same
// verifySymbolFieldOpsAgainstModel() function commitVerified() calls,
// directly, against real field data (a delete, a rename, and a plain edit).
//
// Run from the monorepo root with:
//   npx tsx --tsconfig apps/KiOnline/tsconfig.json shared/kicad-model/tests/sch-fields-table-shadow-verify.mjs
import fs from 'node:fs';
import { parseSchematic } from '@kicad-model/src/schematic/sch_io';
import { SchematicSymbol } from '@kicad-model/src/schematic/SchematicSymbol';
import { verifySymbolFieldOpsAgainstModel } from '@kicad-model/src/schematic/ShadowVerify';

let failures = 0;
function check(label, cond, detail) {
	if (cond) console.log(`OK   ${ label }`);
	else { console.error(`FAIL ${ label }${ detail !== undefined ? ' -- ' + JSON.stringify(detail) : '' }`); failures++; }
}

const file = 'shared/kicad-io/examples/sample-data/hierarchical-project/Connectors.kicad_sch';
const preEditText = fs.readFileSync(file, 'utf8');

const schematic = parseSchematic(preEditText);
const screen = schematic.allScreens()[0];
const symbol = screen.items.find(i => i instanceof SchematicSymbol && i.fields.some(f => f.getName() === 'Description'));
check('found a real symbol with a custom Description field', !!symbol);

if (symbol) {
	const uuid = symbol.getUuid();

	// --- Case 1: field delete ---
	{
		const result = verifySymbolFieldOpsAgainstModel(preEditText, uuid, [{ kind: 'delete', name: 'Description' }]);
		check('delete: symbol found', result.found);
		check('delete: apply succeeded', result.ok);
		check('delete: field no longer present', result.fields.Description === undefined, result.fields);
		check('delete: other fields untouched', result.fields.Reference === 'U8' && result.fields.Value, result.fields);
		check('delete: survives round trip', result.roundTripOk);
	}

	// --- Case 2: field rename (delete old + set new, matching SymbolFieldsTable.commit()'s own two-op sequence) ---
	{
		const before = symbol.getProperties().find(f => f.getName() === 'Description')?.getText();
		const result = verifySymbolFieldOpsAgainstModel(preEditText, uuid, [
			{ kind: 'delete', name: 'Description' },
			{ kind: 'set', name: 'Notes', value: before ?? '' },
		]);
		check('rename: symbol found', result.found);
		check('rename: apply succeeded', result.ok);
		check('rename: old field gone', result.fields.Description === undefined);
		check('rename: new field carries the old value', result.fields.Notes === before, { before, got: result.fields.Notes });
		check('rename: survives round trip', result.roundTripOk);
	}

	// --- Case 3: plain per-symbol field edit ---
	{
		const result = verifySymbolFieldOpsAgainstModel(preEditText, uuid, [{ kind: 'set', name: 'Value', value: 'PESD4USB5U-CHANGED' }]);
		check('edit: symbol found', result.found);
		check('edit: apply succeeded', result.ok);
		check('edit: Value updated', result.fields.Value === 'PESD4USB5U-CHANGED', result.fields.Value);
		check('edit: Reference untouched', result.fields.Reference === 'U8');
		check('edit: survives round trip', result.roundTripOk);
	}

	// --- Case 4: unknown uuid ---
	{
		const result = verifySymbolFieldOpsAgainstModel(preEditText, 'not-a-real-uuid', [{ kind: 'set', name: 'Value', value: 'x' }]);
		check('unknown uuid: found is false', result.found === false);
	}
}

check('original fixture file on disk is untouched', fs.readFileSync(file, 'utf8') === preEditText);

console.log(failures === 0 ? '\nALL CHECKS PASSED' : `\n${ failures } CHECK(S) FAILED`);
process.exit(failures === 0 ? 0 : 1);
