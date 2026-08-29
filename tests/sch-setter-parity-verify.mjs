// Verification: setter parity for live schematic editing (ModelMigrationPlan.md
// Phase 1 prerequisite) — KicadRenderSession's generic mutation gestures
// (translateElementGeometry, moveSymbolByRef, resize/rename handlers) call
// setter methods directly on the item's `.element` (setOrigin/setPoints/
// setStartEnd/setCenter/setRadius/setStartMidEnd/setName/setShape). The
// model classes only had matching GETTERS (built earlier for rendering), so
// if the live app's initial scene were ever painted from the model, the
// first edit gesture on any item would silently no-op (the duck-type check
// fails, so the branch is skipped) rather than crash — a real, confusing
// live regression. Added the missing setters across SchematicSymbol,
// SchTextBase (SchField/SchText/SchTextBox), SchLabelBase, SchShape (covers
// SchWire/SchLine/SchBusEntry via inheritance), SchJunction, SchNoConnect,
// SchImage, SchematicSheet/SchematicSheetPin, plus `.name` identity fields
// where gesture code checks `el.name === '...'` instead of duck-typing.
//
// Along the way, found and fixed a genuine PRE-EXISTING bug this exposed:
// `Vec2i` is immutable (its own doc comment says so), but
// `SchShape.setPosition()` and `SchematicItem.move()` called `.add()` as a
// bare statement without reassigning the result — computing a new value and
// discarding it. Every field except `pos` itself silently never moved on
// any setPosition() call before this fix (confirmed with a circle: `pos`
// shifted but `center`/`radius` — what rendering actually reads — did not).
//
// Note: `moveSheetById()`/`moveSheetPinById()` gate on `instanceof
// KicadElementSheet`/`instanceof KicadElementPin` (a hard AST-class check,
// not a duck-typed capability check), so sheet/sheet-pin drag remains
// AST-only regardless of the setters added here — that's separate,
// additional work (relaxing those gates), not something setter parity alone
// can close. Setters were still added to SchematicSheet/SchematicSheetPin
// for completeness/future use.
//
// Run from the monorepo root with:
//   npx tsx --tsconfig apps/KiOnline/tsconfig.json shared/kicad-model/tests/sch-setter-parity-verify.mjs
import fs from 'node:fs';
import { parseSchematic, serializeSchematic } from '@kicad-model/src/schematic/sch_io';
import { SchematicPainter } from '@kicad-render/paint/SchematicPainter';
import { registerDefaultKicadClasses } from '@kicad-render/RegisterDefaultClasses';

registerDefaultKicadClasses();
let failures = 0;
function check(label, cond, detail) {
	if (cond) console.log(`OK   ${ label }`);
	else { console.error(`FAIL ${ label }${ detail !== undefined ? ' -- ' + detail : '' }`); failures++; }
}
function close(a, b, eps = 0.001) { return Math.abs(a - b) < eps; }

// This mirrors KicadRenderSession.translateElementGeometry() exactly (same
// dispatch order/logic) — verifies the model's new setters actually satisfy
// the SAME generic duck-typed drag path the live app uses, not just that
// the setter exists in isolation.
function translateElementGeometry(el, dx, dy) {
	if (typeof el.getPolyline === 'function') {
		const polyline = el.getPolyline();
		return polyline ? translateElementGeometry(polyline, dx, dy) : false;
	}
	if (typeof el.getPoints === 'function' && typeof el.setPoints === 'function') {
		el.setPoints(el.getPoints().map(p => ({ x: p.x + dx, y: p.y + dy })));
	}
	else if (typeof el.getStartMidEnd === 'function' && typeof el.setStartMidEnd === 'function') {
		const { start, mid, end } = el.getStartMidEnd();
		el.setStartMidEnd(start.x + dx, start.y + dy, mid.x + dx, mid.y + dy, end.x + dx, end.y + dy);
	}
	else if (typeof el.getStartEnd === 'function' && typeof el.setStartEnd === 'function') {
		const { start, end } = el.getStartEnd();
		el.setStartEnd(start.x + dx, start.y + dy, end.x + dx, end.y + dy);
	}
	else if (typeof el.getCenter === 'function' && typeof el.setCenter === 'function') {
		const c = el.getCenter();
		el.setCenter(c.x + dx, c.y + dy);
	}
	else if (typeof el.getOrigin === 'function' && typeof el.setOrigin === 'function') {
		const o = el.getOrigin();
		el.setOrigin(o.x + dx, o.y + dy, o.rotation);
	}
	else return false;
	return true;
}

const file = 'C:/Projects/Personal/GigaMicroEPCV2/Connectors.kicad_sch';
const text = fs.readFileSync(file, 'utf8');
const sch = parseSchematic(text);
const screen = sch.rootSheet.screen;

// A second real fixture with root-level circle/arc shapes for tests 3b/3c
// (Connectors.kicad_sch has none at the root level).
const kitchenFile = 'C:/Projects/Personal/KiOnline/apps/kicad/qa/data/eeschema/api_kitchen_sink.kicad_sch';
const kitchenSch = parseSchematic(fs.readFileSync(kitchenFile, 'utf8'));
const kitchenScreen = kitchenSch.rootSheet.screen;

// --- 1. Wire drag (SchWire.setPoints, the primary drag path) ---
const wire = screen.items.find(i => i.type === 61 /* SCH_LINE_T */);
if (wire) {
	const before = wire.getPoints();
	check('wire drag returns true', translateElementGeometry(wire, 5, -3));
	const after = wire.getPoints();
	check('wire moved by exactly (5,-3)', before.every((p, i) => close(after[i].x, p.x + 5) && close(after[i].y, p.y - 3)), JSON.stringify({ before, after }));
}

// --- 2. Symbol move + field reposition (moveSymbolByRef's own logic, replicated) ---
const symbol = screen.items.find(i => i.type === 70 /* SCH_SYMBOL_T */);
if (symbol) {
	const before = symbol.getOrigin();
	const fieldsBefore = symbol.getProperties().map(f => ({ name: f.getName(), origin: f.getOrigin() }));
	symbol.setOrigin(before.x + 10, before.y + 4, before.rotation);
	const after = symbol.getOrigin();
	check('symbol moved by (10,4), rotation preserved', close(after.x, before.x + 10) && close(after.y, before.y + 4) && close(after.rotation, before.rotation), JSON.stringify({ before, after }));
	// Fields aren't auto-moved by symbol.setOrigin() alone (moveSymbolByRef
	// does that explicitly per-field) — verify the field setter itself works.
	const field = symbol.getProperties()[0];
	if (field) {
		const fb = field.getOrigin();
		field.setOrigin(fb.x + 1, fb.y + 2, 90);
		const fa = field.getOrigin();
		check('symbol field moved + rotation set via setOrigin', close(fa.x, fb.x + 1) && close(fa.y, fb.y + 2) && close(fa.rotation, 90), JSON.stringify({ fb, fa }));
	}
}

// --- 3. Circle center/radius (find a shape with shapeKind CIRCLE=2) ---
const circle = kitchenScreen.items.find(i => i.type === 51 && i.shapeKind === 2);
check('kitchen-sink fixture has a root-level circle', !!circle, kitchenScreen.items.map(i => i.type));
if (circle) {
	const beforeC = circle.getCenter(), beforeR = circle.getRadius();
	translateElementGeometry(circle, 2, 2);
	const afterC = circle.getCenter(), afterR = circle.getRadius();
	check('circle drag moves center, preserves radius', close(afterC.x, beforeC.x + 2) && close(afterC.y, beforeC.y + 2) && close(afterR, beforeR), JSON.stringify({ beforeC, afterC, beforeR, afterR }));
	circle.setRadius(beforeR + 1);
	check('circle setRadius changes radius, not center', close(circle.getRadius(), beforeR + 1) && close(circle.getCenter().x, afterC.x), circle.getRadius());
}

// --- 3b. Arc reshape via setStartMidEnd ---
const arc = kitchenScreen.items.find(i => i.type === 51 && i.shapeKind === 3);
check('kitchen-sink fixture has a root-level arc', !!arc);
if (arc) {
	const before = arc.getStartMidEnd();
	arc.setStartMidEnd(before.start.x + 1, before.start.y + 1, before.mid.x + 1, before.mid.y + 1, before.end.x + 1, before.end.y + 1);
	const after = arc.getStartMidEnd();
	check('arc reshaped via setStartMidEnd (all 3 points moved)',
		close(after.start.x, before.start.x + 1) && close(after.mid.x, before.mid.x + 1) && close(after.end.x, before.end.x + 1),
		JSON.stringify({ before, after }));
}

// --- 4. Label rename + shape change ---
const label = screen.items.find(i => i.type === 66 /* SCH_GLOBAL_LABEL_T */);
if (label) {
	const beforeText = label.getName();
	label.setName('RENAMED_NET');
	check('label renamed via setName', label.getName() === 'RENAMED_NET', label.getName());
	label.setShape('output');
	check('label shape changed via setShape', label.getShape() === 'output', label.getShape());
	const bo = label.getOrigin();
	translateElementGeometry(label, 3, 3);
	const ao = label.getOrigin();
	check('label moved via translateElementGeometry (getOrigin/setOrigin path)', close(ao.x, bo.x + 3) && close(ao.y, bo.y + 3), JSON.stringify({ bo, ao }));
}

// --- 5. Round-trip: mutated schematic still serializes/reparses cleanly ---
const reText = serializeSchematic(sch);
const sch2 = parseSchematic(reText);
check('mutated schematic re-parses without throwing', sch2.rootSheet.screen.items.length === screen.items.length, `${ screen.items.length } vs ${ sch2.rootSheet.screen.items.length }`);

// --- 6. Render the mutated schematic through the real painter — proves the
// setters produce geometry the SAME render pipeline actually draws with,
// not just internally-consistent getter readbacks. ---
const painter = new SchematicPainter();
const scene = painter.buildSchematicFromModel(sch, undefined);
check('mutated schematic still renders (non-empty scene)', scene.layersPresent.length > 0, scene.layersPresent);

// Paint before/after a further, unambiguous mutation and confirm the
// painted circle's world position moved by that same delta — proves
// setCenter()'s effect actually reaches the renderer, not just getCenter()'s
// own readback.
const kitchenSceneBefore = painter.buildSchematicFromModel(kitchenSch, undefined);
const beforePaintCenter = circle.getCenter();
circle.setCenter(beforePaintCenter.x + 50, beforePaintCenter.y + 50);
const kitchenSceneAfter = painter.buildSchematicFromModel(kitchenSch, undefined);
const circleId = circle.getUuid();
const paintedBefore = kitchenSceneBefore.hitTestItems.find(i => i.id?.includes(circleId));
const paintedAfter = kitchenSceneAfter.hitTestItems.find(i => i.id?.includes(circleId));
if (paintedBefore && paintedAfter && paintedBefore.shape.type === 'circle' && paintedAfter.shape.type === 'circle') {
	check('setCenter()\'s effect reaches the actual painted scene (cx moved by 50mm)',
		close(paintedAfter.shape.cx, paintedBefore.shape.cx + 50), `${ paintedBefore.shape.cx } -> ${ paintedAfter.shape.cx }`);
}
else {
	check('found the painted circle item by uuid in both scenes to compare', false, `before=${ !!paintedBefore } after=${ !!paintedAfter }`);
}

console.log(failures === 0 ? '\nALL CHECKS PASSED' : `\n${ failures } CHECK(S) FAILED`);
process.exit(failures === 0 ? 0 : 1);
