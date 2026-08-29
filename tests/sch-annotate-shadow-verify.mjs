// Verification: Phase 4 pass 4 (ModelMigrationPlan.md) — annotateSchematic's
// shadow-verify (annotateSchematicVerified). Unlike the AST-vs-model
// comparisons every prior test does, computeAndApplyAnnotations is a single
// SHARED, duck-typed core both the real AST path and the model shadow-verify
// path already call — so this test verifies it directly against two
// independent model parses of the same pre-edit text (same precedent as
// sch-sheet-gesture-verify.mjs's own doc comment: "the AST branch is
// unchanged code, not what's being verified here").
//
// KicadRenderSession needs an HTMLCanvasElement to construct (no DOM
// available in this script), so computeAndApplyAnnotations is replicated
// here verbatim from the real source.
//
// Run from the monorepo root with:
//   npx tsx --tsconfig apps/KiOnline/tsconfig.json shared/kicad-model/tests/sch-annotate-shadow-verify.mjs
import fs from 'node:fs';
import { parseSchematic, serializeSchematic } from '@kicad-model/src/schematic/sch_io';
import { SchematicSymbol } from '@kicad-model/src/schematic/SchematicSymbol';
import { SCH_COMMIT } from '@kicad-model/src/schematic/SchCommit';

let failures = 0;
function check(label, cond, detail) {
	if (cond) console.log(`OK   ${ label }`);
	else { console.error(`FAIL ${ label }${ detail !== undefined ? ' -- ' + JSON.stringify(detail) : '' }`); failures++; }
}

// Verbatim copy of KicadRenderSession.computeAndApplyAnnotations.
function computeAndApplyAnnotations(symbols, onBeforeMutate) {
	const usedByPrefix = new Map();
	const valueOf = symbol => {
		if (typeof symbol.getAllProperties === 'function') return String(symbol.getAllProperties().Value ?? '');
		const prop = typeof symbol.getProperties === 'function' ? symbol.getProperties().find(f => f.getName() === 'Value') : null;
		return prop && typeof prop.getText === 'function' ? prop.getText() : '';
	};
	const keyOf = symbol => ({
		libId: symbol.getLibId?.() ?? '',
		value: valueOf(symbol),
		unit: symbol.getUnitId?.() || 1
	});
	const claim = (prefix, num, libId, value, unit) => {
		let byNum = usedByPrefix.get(prefix);
		if (!byNum) { byNum = new Map(); usedByPrefix.set(prefix, byNum); }
		let slot = byNum.get(num);
		if (!slot) { slot = { libId, value, units: new Set() }; byNum.set(num, slot); }
		slot.units.add(unit);
	};
	for (const symbol of symbols) {
		const ref = symbol.getReference();
		if (!ref || ref.endsWith('?')) continue;
		const match = /^(.*?)(\d+)$/.exec(ref);
		if (!match) continue;
		const { libId, value, unit } = keyOf(symbol);
		claim(match[1], Number(match[2]), libId, value, unit);
	}
	let annotated = 0;
	const assignments = new Map();
	const toAnnotate = symbols.filter(symbol => symbol.getReference()?.endsWith('?'));
	for (const symbol of toAnnotate) {
		const ref = symbol.getReference();
		const prefix = ref.slice(0, -1);
		const { libId, value, unit } = keyOf(symbol);
		const byNum = usedByPrefix.get(prefix);
		let num = 1;
		while (true) {
			const slot = byNum?.get(num);
			if (!slot || (slot.libId === libId && slot.value === value && !slot.units.has(unit))) break;
			num++;
		}
		claim(prefix, num, libId, value, unit);
		onBeforeMutate?.(symbol);
		const newRef = `${ prefix }${ num }`;
		symbol.setProperty('Reference', newRef);
		annotated++;
		const uuid = typeof symbol.getUuid === 'function' ? symbol.getUuid() : null;
		if (uuid) assignments.set(uuid, newRef);
	}
	return { count: annotated, assignments };
}

const file = 'shared/kicad-io/examples/sample-data/hierarchical-project/Connectors.kicad_sch';
const originalText = fs.readFileSync(file, 'utf8');

// Pick 2 real symbols sharing a libId (same physical part, different
// placements) and un-annotate them (set Reference back to "<prefix>?"),
// matching what a real un-annotated placement looks like, to build the
// "pre-edit text" this test verifies against.
const setup = parseSchematic(originalText);
const setupScreen = setup.allScreens()[0];
const candidates = setupScreen.items.filter(i => i instanceof SchematicSymbol && /^U\d+$/.test(i.getReference() ?? ''));
check('found at least 2 real "U"-prefixed symbols to un-annotate', candidates.length >= 2, candidates.map(c => c.getReference()));

if (candidates.length >= 2) {
	const [a, b] = candidates;
	const aUuid = a.getUuid(), bUuid = b.getUuid();
	a.setProperty('Reference', 'U?');
	b.setProperty('Reference', 'U?');
	const preEditText = serializeSchematic(setup);

	// 1. Direct application (stands in for "the real AST edit").
	const direct = parseSchematic(preEditText);
	const directScreen = direct.allScreens()[0];
	const directSymbols = directScreen.items.filter(i => i instanceof SchematicSymbol);
	const directResult = computeAndApplyAnnotations(directSymbols);
	check('direct annotation assigned both symbols', directResult.count === 2, directResult.count);
	check('direct annotation produced 2 distinct references', new Set(directResult.assignments.values()).size === 2, [...directResult.assignments.values()]);

	// 2. Shadow-verify: independently replay via SCH_COMMIT against a
	// SEPARATE fresh parse of the SAME pre-edit text, exactly as
	// shadowVerifyAnnotateViaModel does.
	const shadow = parseSchematic(preEditText);
	const shadowScreen = shadow.allScreens()[0];
	const shadowSymbols = shadowScreen.items.filter(i => i instanceof SchematicSymbol);
	const commit = new SCH_COMMIT('Annotate Schematic');
	const shadowResult = computeAndApplyAnnotations(shadowSymbols, symbol => commit.Modify(symbol));
	commit.Push(shadowScreen);

	check('shadow assignment count matches direct', shadowResult.assignments.size === directResult.assignments.size);
	let exactMatch = true;
	for (const [uuid, ref] of directResult.assignments) {
		if (shadowResult.assignments.get(uuid) !== ref) exactMatch = false;
	}
	check('shadow assignments exactly match direct (same uuid -> same new reference)', exactMatch,
		{ direct: [...directResult.assignments], shadow: [...shadowResult.assignments] });

	// 3. Round-trip: the assigned references survive serialize -> reparse.
	let roundTripOk = true;
	try {
		const text2 = serializeSchematic(shadow);
		const reparsed = parseSchematic(text2).allScreens()[0];
		for (const [uuid, ref] of directResult.assignments) {
			const sym = reparsed?.getItemByUuid(uuid);
			if (!(sym instanceof SchematicSymbol) || sym.getReference() !== ref) roundTripOk = false;
		}
	}
	catch (e) { roundTripOk = false; }
	check('annotated references survive serialize -> reparse round trip', roundTripOk);

	// 4. Sanity: re-running annotation on an already-fully-annotated model
	// is a no-op (no "?" references left).
	const noop = computeAndApplyAnnotations(shadowSymbols);
	check('re-running annotation on an already-annotated set is a no-op', noop.count === 0, noop.count);

	check('original fixture file on disk is untouched', fs.readFileSync(file, 'utf8') === originalText);
}

console.log(failures === 0 ? '\nALL CHECKS PASSED' : `\n${ failures } CHECK(S) FAILED`);
process.exit(failures === 0 ? 0 : 1);
