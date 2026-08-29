// Verification: Phase 4 pass 1 (ModelMigrationPlan.md) — the first-ever
// exercise of SCH_COMMIT.Add()/Remove() (previously fully ported, like
// .Modify() was before Phase 3, but never actually run). KicadRenderSession's
// addJunction/addNoConnect/addWireLike/deleteElements now each wrap their
// real (unchanged) AST mutation with a shadow-verify pass that replays the
// identical operation against a freshly-parsed model via SCH_COMMIT, then
// round-trips it through SchematicSerializer. KicadRenderSession itself
// needs an HTMLCanvasElement to construct (no DOM available in this script),
// so those shadow-verify methods (shadowVerifyAddViaModel/
// shadowVerifyRemoveViaModel) are replicated here verbatim from the real
// KicadRenderSession.ts source (not reimplemented from memory), matching
// sch-sheet-gesture-verify.mjs's and sch-move-symbol-shadow-verify.mjs's
// existing precedent for this constraint.
//
// Building this surfaced three real read/write gaps (fixed this same pass,
// confirmed against real KiCad's parser/writer):
//   - wire/bus: uuid + stroke width/type never read or written (write side
//     hardcoded `(width 0)` regardless of the real value — data loss)
//   - junction: uuid never written; diameter/color never read OR written at
//     all, despite SchJunction already having full setter parity for them
//   - no_connect: uuid never written
//
// Run from the monorepo root with:
//   npx tsx --tsconfig apps/KiOnline/tsconfig.json shared/kicad-model/tests/sch-add-remove-shadow-verify.mjs
import fs from 'node:fs';
import { parseSchematic, serializeSchematic } from '@kicad-model/src/schematic/sch_io';
import { SchWire } from '@kicad-model/src/schematic/SchWire';
import { SchJunction } from '@kicad-model/src/schematic/SchJunction';
import { SchNoConnect } from '@kicad-model/src/schematic/SchNoConnect';
import { SchematicSymbol } from '@kicad-model/src/schematic/SchematicSymbol';
import { SCH_COMMIT } from '@kicad-model/src/schematic/SchCommit';
import { KicadUuid } from '@kicad-model/src/core/KicadUuid';

let failures = 0;
function check(label, cond, detail) {
	if (cond) console.log(`OK   ${ label }`);
	else { console.error(`FAIL ${ label }${ detail !== undefined ? ' -- ' + JSON.stringify(detail) : '' }`); failures++; }
}
function close(a, b, eps = 0.001) { return Math.abs(a - b) < eps; }

// Verbatim copy of KicadRenderSession.shadowVerifyAddViaModel's core (minus
// console logging), returning the pass/fail booleans directly.
function shadowVerifyAdd(preEditText, uuid, buildItem) {
	const model = parseSchematic(preEditText);
	const screen = model.allScreens()[0];
	if (!screen) return { found: false };
	const item = buildItem(screen);
	if (!item) return { found: false };
	const commit = new SCH_COMMIT('Add Item');
	commit.Add(item);
	commit.Push(screen);
	const ok = !!screen.getItemByUuid(uuid);
	let roundTripOk = false;
	let text2;
	try {
		text2 = serializeSchematic(model);
		roundTripOk = !!parseSchematic(text2).allScreens()[0]?.getItemByUuid(uuid);
	}
	catch (e) { /* leave roundTripOk false */ }
	return { found: true, ok, roundTripOk, text2 };
}

// Verbatim copy of KicadRenderSession.shadowVerifyRemoveViaModel's core.
function shadowVerifyRemove(preEditText, uuid) {
	const model = parseSchematic(preEditText);
	const screen = model.allScreens()[0];
	const item = screen?.getItemByUuid(uuid);
	if (!screen || !item) return { found: false };
	const commit = new SCH_COMMIT('Delete Item');
	commit.Remove(item);
	commit.Push(screen);
	const ok = !screen.getItemByUuid(uuid);
	let roundTripOk = false;
	try {
		const text2 = serializeSchematic(model);
		roundTripOk = !parseSchematic(text2).allScreens()[0]?.getItemByUuid(uuid);
	}
	catch (e) { /* leave roundTripOk false */ }
	return { found: true, ok, roundTripOk };
}

const file = 'shared/kicad-io/examples/sample-data/hierarchical-project/Connectors.kicad_sch';
const preEditText = fs.readFileSync(file, 'utf8');

// --- Add-exercise: wire ---
{
	const uuid = '11111111-1111-1111-1111-111111111111';
	const x1 = 100, y1 = 50, x2 = 150, y2 = 50, strokeWidth = 0.3;
	const result = shadowVerifyAdd(preEditText, uuid, (screen) => {
		const w = new SchWire(screen, KicadUuid.fromString(uuid), 'wire');
		w.setStartEnd(x1, y1, x2, y2);
		w.setStroke(strokeWidth, 'default');
		return w;
	});
	check('add wire: item added and found by uuid', result.ok, result);
	check('add wire: survives serialize -> reparse round trip', result.roundTripOk, result);
	if (result.text2) {
		const reparsed = parseSchematic(result.text2);
		const w2 = reparsed.allScreens()[0].getItemByUuid(uuid);
		check('add wire: round-tripped item is a SchWire', w2 instanceof SchWire);
		if (w2 instanceof SchWire) {
			const pts = w2.getPoints();
			check('add wire: endpoints preserved', close(pts[0].x, x1) && close(pts[0].y, y1) && close(pts[1].x, x2) && close(pts[1].y, y2), pts);
			check('add wire: stroke width preserved (was hardcoded to 0 before this fix)', close(w2.getStroke().width, strokeWidth), w2.getStroke());
		}
	}
}

// --- Add-exercise: junction (with a non-default diameter/color, to prove the parse+write fix) ---
{
	const uuid = '22222222-2222-2222-2222-222222222222';
	const x = 80, y = 40;
	const result = shadowVerifyAdd(preEditText, uuid, (screen) => {
		const j = new SchJunction(screen, KicadUuid.fromString(uuid));
		j.setOrigin(x, y);
		j.setDiameter(0.8);
		j.setColor(255, 0, 0, 1);
		return j;
	});
	check('add junction: item added and found by uuid', result.ok, result);
	check('add junction: survives serialize -> reparse round trip', result.roundTripOk, result);
	if (result.text2) {
		const j2 = parseSchematic(result.text2).allScreens()[0].getItemByUuid(uuid);
		check('add junction: round-tripped item is a SchJunction', j2 instanceof SchJunction);
		if (j2 instanceof SchJunction) {
			check('add junction: origin preserved', close(j2.getOrigin().x, x) && close(j2.getOrigin().y, y));
			check('add junction: diameter preserved (was never read/written before this fix)', close(j2.getDiameter(), 0.8), j2.getDiameter());
			check('add junction: color preserved (was never read/written before this fix)', j2.getColorOverride() === 'rgba(255, 0, 0, 1)', j2.getColorOverride());
		}
	}
}

// --- Add-exercise: no-connect ---
{
	const uuid = '33333333-3333-3333-3333-333333333333';
	const x = 60, y = 30;
	const result = shadowVerifyAdd(preEditText, uuid, (screen) => {
		const nc = new SchNoConnect(screen, KicadUuid.fromString(uuid));
		nc.setOrigin(x, y);
		return nc;
	});
	check('add no-connect: item added and found by uuid', result.ok, result);
	check('add no-connect: survives serialize -> reparse round trip', result.roundTripOk, result);
	if (result.text2) {
		const nc2 = parseSchematic(result.text2).allScreens()[0].getItemByUuid(uuid);
		check('add no-connect: round-tripped item is a SchNoConnect', nc2 instanceof SchNoConnect);
	}
}

// --- Remove-exercise: delete a real wire from the fixture ---
{
	const schematic = parseSchematic(preEditText);
	const screen = schematic.allScreens()[0];
	const wire = screen.items.find(i => i instanceof SchWire);
	check('found a real wire in the fixture to delete', !!wire);
	if (wire) {
		const uuid = wire.getUuid();
		const result = shadowVerifyRemove(preEditText, uuid);
		check('remove wire: found in a fresh model parse', result.found);
		check('remove wire: gone immediately after Remove/Push', result.ok, result);
		check('remove wire: still gone after serialize -> reparse round trip', result.roundTripOk, result);
	}
}

// --- Remove-exercise: symbols are explicitly excluded (matches deleteElements' own AST-side exclusion) ---
{
	const schematic = parseSchematic(preEditText);
	const screen = schematic.allScreens()[0];
	const symbol = screen.items.find(i => i instanceof SchematicSymbol);
	check('found a real symbol in the fixture (for the exclusion check)', !!symbol);
	// Deliberately NOT calling shadowVerifyRemove for a symbol here — this
	// documents the scoping decision (deleteElements' own AST behavior
	// already excludes symbols; the shadow-verify wrapper mirrors that by
	// only collecting uuids for non-symbol hit-test kinds) rather than
	// asserting on it, since SCH_COMMIT.Remove() itself has no opinion about
	// item kind — the exclusion lives in KicadRenderSession.deleteElements'
	// own uuid-collection loop, not in the model layer.
}

// --- Confirm the shadow-verify passes never touched the real file ---
{
	const reread = fs.readFileSync(file, 'utf8');
	check('original fixture file on disk is untouched by any shadow-verify pass', reread === preEditText);
}

console.log(failures === 0 ? '\nALL CHECKS PASSED' : `\n${ failures } CHECK(S) FAILED`);
process.exit(failures === 0 ? 0 : 1);
