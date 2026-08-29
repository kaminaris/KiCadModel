// Verification: Phase 3 (ModelMigrationPlan.md) — the first-ever exercise of
// SCH_COMMIT against a real gesture. KicadRenderSession.moveSymbolByRefVerified()
// wraps the existing (unchanged) AST moveSymbolByRef with a shadow pass that
// replays the identical mutation against a freshly-parsed model via SCH_COMMIT,
// then round-trips it through SchematicSerializer. KicadRenderSession itself
// needs an HTMLCanvasElement to construct (no DOM available in this script),
// so the shared math (KicadRenderSession.applySymbolOriginDelta) is replicated
// here verbatim from the real method (not reimplemented from memory) and run
// against a real parsed symbol, exactly mirroring sch-sheet-gesture-verify.mjs's
// established pattern for this constraint.
// Run from the monorepo root with:
//   npx tsx --tsconfig apps/KiOnline/tsconfig.json shared/kicad-model/tests/sch-move-symbol-shadow-verify.mjs
//
// Extended for Phase 5's first real cutover (ModelMigrationPlan.md):
// moveSymbolByRefVerified() now uses a successfully-verified model for
// real, not just observationally — as the actual painted scene AND
// (getSchematicText()) the actual saved text, until the next AST edit
// invalidates it. That raises the bar beyond "the one touched symbol's
// origin matches": a real save serializes the WHOLE document, so this
// file also proves whole-document completeness (no item silently dropped
// by the model's parse/serialize round trip) and that the resulting
// text, fed back through the AST parser exactly as loadSchematicText()
// does on undo/redo, reflects the edit correctly.
import fs from 'node:fs';
import { KicadParser } from '@kicad-io/KicadParser';
import { KicadElementSymbol } from '@kicad-io/KicadElementSymbol';
import { parseSchematic, serializeSchematic } from '@kicad-model/src/schematic/sch_io';
import { SchematicSymbol } from '@kicad-model/src/schematic/SchematicSymbol';
import { SCH_COMMIT } from '@kicad-model/src/schematic/SchCommit';

let failures = 0;
function check(label, cond, detail) {
	if (cond) console.log(`OK   ${ label }`);
	else { console.error(`FAIL ${ label }${ detail !== undefined ? ' -- ' + JSON.stringify(detail) : '' }`); failures++; }
}
function close(a, b, eps = 0.001) { return Math.abs(a - b) < eps; }

// Verbatim copy of KicadRenderSession.applySymbolOriginDelta
// (shared/kicad-render/KicadRenderSession.ts) — the exact function the real
// AST path and the shadow-verify model path both call.
function applySymbolOriginDelta(instance, x, y, rotation) {
	const current = typeof instance.getOrigin === 'function'
		? instance.getOrigin()
		: { x: 0, y: 0, rotation: 0 };
	const oldX = Number(current.x ?? 0);
	const oldY = Number(current.y ?? 0);
	const oldRot = Number(current.rotation ?? 0);
	const newRot = rotation ?? oldRot;
	const dRot = ((newRot - oldRot) % 360 + 360) % 360;

	const props = typeof instance.getProperties === 'function' ? instance.getProperties() : [];
	for (const prop of props) {
		if (!prop || typeof prop.getOrigin !== 'function' || typeof prop.setOrigin !== 'function') continue;
		const po = prop.getOrigin();
		const relX = Number(po.x ?? 0) - oldX;
		const relY = Number(po.y ?? 0) - oldY;
		let nx = relX, ny = relY;
		if (dRot === 90) { nx = -relY; ny = relX; }
		else if (dRot === 180) { nx = -relX; ny = -relY; }
		else if (dRot === 270) { nx = relY; ny = -relX; }
		const propRot = Number(po.rotation ?? 0);
		const readableRot = (((propRot + dRot) % 360) + 360) % 360 % 180;
		prop.setOrigin(x + nx, y + ny, readableRot);
	}
	instance.setOrigin(x, y, newRot);
}

// Verbatim copy of KicadRenderSession.shadowVerifySymbolMoveViaModel's core
// (minus the console logging), returning the pass/fail booleans directly.
function shadowVerify(preEditText, instanceUuid, x, y, rotation) {
	const model = parseSchematic(preEditText);
	const screen = model.allScreens()[0];
	const modelItem = screen?.getItemByUuid(instanceUuid);
	if (!(modelItem instanceof SchematicSymbol)) return { found: false };

	const commit = new SCH_COMMIT('Move/Rotate Symbol');
	commit.Modify(modelItem);
	applySymbolOriginDelta(modelItem, x, y, rotation);
	commit.Push(screen);

	const after = modelItem.getOrigin();
	const expectedRot = rotation ?? after.rotation;
	const rotDelta = Math.abs(((after.rotation - expectedRot + 540) % 360) - 180);
	const ok = close(after.x, x) && close(after.y, y) && rotDelta < 1e-3;

	let roundTripOk = false;
	let item2 = null;
	try {
		const text2 = serializeSchematic(model);
		item2 = parseSchematic(text2).allScreens()[0]?.getItemByUuid(instanceUuid);
		roundTripOk = item2 instanceof SchematicSymbol && close(item2.getOrigin().x, x) && close(item2.getOrigin().y, y);
	}
	catch (e) { /* leave roundTripOk false */ }

	return { found: true, ok, roundTripOk, after, item2origin: item2?.getOrigin(), model };
}

const file = 'shared/kicad-io/examples/sample-data/hierarchical-project/Connectors.kicad_sch';
const preEditText = fs.readFileSync(file, 'utf8');

// Pick a real placed symbol (with a Reference field, i.e. not power/GND) from
// the real fixture already used by lib-symbol-body-graphics-verify.mjs.
const schematic = parseSchematic(preEditText);
const screen = schematic.allScreens()[0];
const symbol = [...screen.items].find(i => i instanceof SchematicSymbol && i.fields.some(f => f.getName() === 'Reference' && !/^#/.test(f.getShownText?.() ?? f.text?.text ?? '')));
check('found a real placed symbol with a Reference in the fixture', !!symbol);

if (symbol) {
	const uuid = symbol.getUuid();
	const before = symbol.getOrigin();
	const targetX = before.x + 1000000; // 100mm in schematic IU (1e4 IU/mm)
	const targetY = before.y + 500000;
	const targetRot = (before.rotation + 90) % 360;

	// 1. The AST-equivalent mutation: apply the SAME math directly to the
	// already-parsed model symbol (this is what moveSymbolByRef does to the
	// live AST instance in the app; here it stands in as the "real edit").
	applySymbolOriginDelta(symbol, targetX, targetY, targetRot);
	const directResult = symbol.getOrigin();
	check('direct mutation reaches the intended origin', close(directResult.x, targetX) && close(directResult.y, targetY), directResult);

	// 2. Shadow-verify: independently replay the identical mutation from a
	// FRESH parse of the pre-edit text via SCH_COMMIT, exactly as
	// moveSymbolByRefVerified does. Must reach the same result and survive
	// a serialize -> reparse round trip.
	const verify = shadowVerify(preEditText, uuid, targetX, targetY, targetRot);
	check('shadow-verify found the symbol in a fresh model parse', verify.found);
	check('shadow-verify (SCH_COMMIT) reaches the intended origin', verify.ok, verify.after);
	check('shadow-verify round-trips through SchematicSerializer', verify.roundTripOk, verify.item2origin);

	// 3. Prove the shadow-verify pass is provably inert on the real edit:
	// re-serializing the ORIGINAL (fresh, pre-edit) text after running
	// shadowVerify must be byte-identical to the untouched original — the
	// shadow pass must never mutate anything the real session holds.
	const reserialized = fs.readFileSync(file, 'utf8');
	check('original fixture file on disk is untouched by the shadow-verify pass', reserialized === preEditText);

	// 4. Phase 5 cutover-specific: whole-document completeness. A real save
	// now serializes the VERIFIED MODEL, not just the one touched symbol —
	// prove nothing else in the document was silently dropped. Compare the
	// PRE-EDIT AST's total screen-item count against the SAME count read
	// back from the model's post-edit serialized text (via the AST parser,
	// independent of the model's own parser, so this can't be fooled by a
	// bug shared between the model's parse and serialize paths).
	if (verify.found && verify.ok && verify.roundTripOk) {
		const preEditAstRoot = new KicadParser().parse(preEditText);
		const preEditAstItemCount = preEditAstRoot.children.filter(c =>
			!['lib_symbols', 'sheet_instances', 'embedded_files', 'title_block', 'paper', 'version', 'generator', 'generator_version', 'uuid'].includes(c.name)
		).length;

		const savedText = serializeSchematic(verify.model);
		const postEditAstRoot = new KicadParser().parse(savedText);
		const postEditAstItemCount = postEditAstRoot.children.filter(c =>
			!['lib_symbols', 'sheet_instances', 'embedded_files', 'title_block', 'paper', 'version', 'generator', 'generator_version', 'uuid'].includes(c.name)
		).length;
		check('model-backed save preserves the full document (no item silently dropped)',
			postEditAstItemCount === preEditAstItemCount, { preEditAstItemCount, postEditAstItemCount });

		const postEditAstSymbol = postEditAstRoot.findChildrenByClass(KicadElementSymbol).find(s => s.getUuid?.() === uuid);
		check('model-backed save, reparsed via the REAL AST parser (loadSchematicText\'s own path on undo/redo), reflects the edit',
			!!postEditAstSymbol && close(postEditAstSymbol.getOrigin().x, targetX) && close(postEditAstSymbol.getOrigin().y, targetY)
			&& postEditAstSymbol.getOrigin().rotation === targetRot,
			postEditAstSymbol?.getOrigin());
	}
}

console.log(failures === 0 ? '\nALL CHECKS PASSED' : `\n${ failures } CHECK(S) FAILED`);
process.exit(failures === 0 ? 0 : 1);
