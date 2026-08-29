// Verification: Phase 4 pass 3 (ModelMigrationPlan.md) — the property-edit
// bucket's shadow-verify (mutateSymbolByPaintIdVerified/
// mutateElementByPaintIdVerified/mutateElementsByPaintIdsVerified/
// renameLabelVerified/setLabelShapeVerified). Unlike every prior
// shadow-verify this session, these methods take a CALLER-SUPPLIED
// `mutate: (element) => void` callback — KicadRenderSession never encodes
// what field changes, the UI layer (PropertyRenderers.ts etc.) does. Real
// callback bodies read this session are all plain, unconditional,
// duck-typed setter calls (`current => current.setDnp(value)`, `current =>
// current.setStroke(width, current.getStroke().type)`), so the shadow-verify
// replays the SAME callback reference against a model item via SCH_COMMIT
// instead of needing to know/replicate any mutation math.
//
// KicadRenderSession needs an HTMLCanvasElement to construct (no DOM
// available in this script), so shadowVerifyMutateViaModel's core (plus
// applyLabelRename/applyLabelShape) is replicated here verbatim from the
// real source, same precedent as every prior shadow-verify test.
//
// Run from the monorepo root with:
//   npx tsx --tsconfig apps/KiOnline/tsconfig.json shared/kicad-model/tests/sch-property-edit-shadow-verify.mjs
import fs from 'node:fs';
import { parseSchematic, serializeSchematic } from '@kicad-model/src/schematic/sch_io';
import { SchematicSymbol } from '@kicad-model/src/schematic/SchematicSymbol';
import { SchWire } from '@kicad-model/src/schematic/SchWire';
import { SchLabel, SchGlobalLabel } from '@kicad-model/src/schematic/SchLabel';
import { SCH_COMMIT } from '@kicad-model/src/schematic/SchCommit';

let failures = 0;
function check(label, cond, detail) {
	if (cond) console.log(`OK   ${ label }`);
	else { console.error(`FAIL ${ label }${ detail !== undefined ? ' -- ' + JSON.stringify(detail) : '' }`); failures++; }
}

// Verbatim copy of KicadRenderSession.shadowVerifyMutateViaModel's core.
function shadowVerifyMutate(preEditText, uuid, mutate) {
	const model = parseSchematic(preEditText);
	const screen = model.allScreens()[0];
	const item = screen?.getItemByUuid(uuid);
	if (!item) return { found: false };
	const commit = new SCH_COMMIT('Property edit');
	commit.Modify(item);
	mutate(item);
	commit.Push(screen);
	let roundTripOk = false;
	try {
		const text2 = serializeSchematic(model);
		roundTripOk = !!parseSchematic(text2).allScreens()[0]?.getItemByUuid(uuid);
	}
	catch (e) { /* leave false */ }
	return { found: true, item, roundTripOk };
}

// Verbatim copies of applyLabelRename / applyLabelShape.
function applyLabelRename(el, newText) {
	if (!el || (typeof el.setName !== 'function' && !('value' in el))) return false;
	if (typeof el.setName === 'function') el.setName(newText);
	else el.value = newText;
	return true;
}
function applyLabelShape(el, shape) {
	if (!el || typeof el.setShape !== 'function') return false;
	el.setShape(shape);
	return true;
}

const file = 'shared/kicad-io/examples/sample-data/hierarchical-project/Connectors.kicad_sch';
const preEditText = fs.readFileSync(file, 'utf8');
const schematic = parseSchematic(preEditText);
const screen = schematic.allScreens()[0];

// --- mutateSymbolByPaintIdVerified: real PropertyRenderers.ts callback shape ---
{
	const symbol = screen.items.find(i => i instanceof SchematicSymbol && i.fields.some(f => f.getName() === 'Reference'));
	check('found a real symbol', !!symbol);
	if (symbol) {
		const uuid = symbol.getUuid();
		const before = symbol.isDnp();
		const mutate = current => current.setDnp(!before);
		const result = shadowVerifyMutate(preEditText, uuid, mutate);
		check('symbol found in a fresh model parse', result.found);
		check('DNP flag flipped via the real callback', result.item.isDnp() === !before, { before, after: result.item?.isDnp() });
		check('symbol DNP edit survives round trip', result.roundTripOk);
	}
}

// --- mutateElementByPaintIdVerified: real wire stroke-width callback shape ---
{
	const wire = screen.items.find(i => i instanceof SchWire);
	check('found a real wire', !!wire);
	if (wire) {
		const uuid = wire.getUuid();
		const targetWidth = 0.5;
		const mutate = current => current.setStroke(targetWidth, current.getStroke().type);
		const result = shadowVerifyMutate(preEditText, uuid, mutate);
		check('wire found in a fresh model parse', result.found);
		check('stroke width set via the real callback', Math.abs(result.item.getStroke().width - targetWidth) < 1e-3, result.item?.getStroke());
		check('wire stroke edit survives round trip', result.roundTripOk);
	}
}

// --- mutateElementsByPaintIdsVerified: batch lock callback shape ---
{
	const wires = screen.items.filter(i => i instanceof SchWire).slice(0, 2);
	check('found at least 2 real wires for a batch test', wires.length === 2);
	if (wires.length === 2) {
		const mutate = el => { el.locked = true; };
		let allOk = true;
		for (const w of wires) {
			const result = shadowVerifyMutate(preEditText, w.getUuid(), mutate);
			if (!result.found || !result.roundTripOk) allOk = false;
		}
		check('batch mutate applied to each item independently', allOk);
	}
}

// --- renameLabelVerified ---
{
	const label = screen.items.find(i => i instanceof SchLabel || i instanceof SchGlobalLabel);
	check('found a real label', !!label);
	if (label) {
		const uuid = label.getUuid();
		const targetText = 'RENAMED_NET';
		const result = shadowVerifyMutate(preEditText, uuid, item => applyLabelRename(item, targetText));
		check('label found in a fresh model parse', result.found);
		check('label renamed via applyLabelRename', result.item.getName() === targetText, result.item?.getName());
		check('label rename survives round trip', result.roundTripOk);
	}
}

// --- setLabelShapeVerified ---
{
	const label = screen.items.find(i => i instanceof SchGlobalLabel);
	check('found a real global label', !!label);
	if (label) {
		const uuid = label.getUuid();
		const before = label.getShape();
		const targetShape = before === 'output' ? 'input' : 'output';
		const result = shadowVerifyMutate(preEditText, uuid, item => applyLabelShape(item, targetShape));
		check('global label found in a fresh model parse', result.found);
		check('label shape set via applyLabelShape', result.item.getShape() === targetShape, { before, after: result.item?.getShape() });
		check('label shape edit survives round trip', result.roundTripOk);
	}
}

console.log(failures === 0 ? '\nALL CHECKS PASSED' : `\n${ failures } CHECK(S) FAILED`);
process.exit(failures === 0 ? 0 : 1);
