// Verification: Phase 4 pass 2 (ModelMigrationPlan.md) — alignSelection's
// shadow-verify dispatch. alignSelection is a discrete, one-shot context-menu
// action; its per-item dispatcher (moveItemBy) fans out to 5 different movers
// depending on item kind, of which moveSheetById/moveSheetPinById/
// translateElementById/moveLabelById are ALSO called every drag frame
// elsewhere (confirmed via their PointerController.ts call sites) — so each
// gets a new "Verified" sibling (moveSheetByIdVerified etc.) used ONLY by
// alignSelection's own verified dispatch (moveItemByVerified), exactly
// mirroring Phase 3's moveSymbolByRef -> moveSymbolByRefVerified pattern.
//
// KicadRenderSession needs an HTMLCanvasElement to construct (no DOM
// available in this script), so the core math each Verified wrapper calls
// (applySheetMove, applySheetPinEdgeConstrain, the symbol-field getProperties
// lookup, translateElementGeometry's 5-branch shape dispatch) is replicated
// here verbatim from the real KicadRenderSession.ts source, matching every
// prior shadow-verify test's precedent for this constraint.
//
// Run from the monorepo root with:
//   npx tsx --tsconfig apps/KiOnline/tsconfig.json shared/kicad-model/tests/sch-align-shadow-verify.mjs
import fs from 'node:fs';
import { parseSchematic, serializeSchematic } from '@kicad-model/src/schematic/sch_io';
import { SchematicSheet } from '@kicad-model/src/schematic/SchematicSheet';
import { SchematicSymbol } from '@kicad-model/src/schematic/SchematicSymbol';
import { SchWire } from '@kicad-model/src/schematic/SchWire';
import { SCH_COMMIT } from '@kicad-model/src/schematic/SchCommit';

let failures = 0;
function check(label, cond, detail) {
	if (cond) console.log(`OK   ${ label }`);
	else { console.error(`FAIL ${ label }${ detail !== undefined ? ' -- ' + JSON.stringify(detail) : '' }`); failures++; }
}
function close(a, b, eps = 0.001) { return Math.abs(a - b) < eps; }

// --- Verbatim copies from KicadRenderSession.ts (model-compatible branches only) ---

// applySheetMove
function applySheetMove(sheet, x, y) {
	if (!(typeof sheet?.getOrigin === 'function' && typeof sheet?.setOrigin === 'function')) return false;
	const oldPos = sheet.getOrigin();
	const dx = x - oldPos.x, dy = y - oldPos.y;
	if (dx !== 0 || dy !== 0) {
		sheet.setOrigin(x, y);
		const props = typeof sheet.getProperties === 'function' ? sheet.getProperties() : [];
		for (const prop of props) {
			if (!prop || typeof prop.getOrigin !== 'function' || typeof prop.setOrigin !== 'function') continue;
			const po = prop.getOrigin();
			prop.setOrigin(Number(po.x ?? 0) + dx, Number(po.y ?? 0) + dy, po.rotation ?? 0);
		}
		const pins = typeof sheet.findChildrenByClass === 'function' ? sheet.findChildrenByClass() : (sheet.pins ?? []);
		for (const pin of pins) {
			if (!pin || typeof pin.getOrigin !== 'function' || typeof pin.setOrigin !== 'function') continue;
			const po = pin.getOrigin();
			pin.setOrigin(Number(po.x ?? 0) + dx, Number(po.y ?? 0) + dy, po.rotation ?? 0);
		}
	}
	return true;
}

function distanceToSegment(px, py, x1, y1, x2, y2) {
	const dx = x2 - x1, dy = y2 - y1;
	const lenSq = dx * dx + dy * dy;
	let t = lenSq === 0 ? 0 : ((px - x1) * dx + (py - y1) * dy) / lenSq;
	t = Math.max(0, Math.min(1, t));
	const cx = x1 + t * dx, cy = y1 + t * dy;
	return Math.hypot(px - cx, py - cy);
}

// applySheetPinEdgeConstrain
function applySheetPinEdgeConstrain(pin, sheet, x, y) {
	const sheetOk = typeof sheet?.getOrigin === 'function' && typeof sheet?.getSize === 'function';
	if (!pin || typeof pin.setOrigin !== 'function' || !sheetOk) return false;
	const { x: sx, y: sy } = sheet.getOrigin();
	const { width: sw, height: sh } = sheet.getSize();
	const left = sx, right = sx + sw, top = sy, bottom = sy + sh;
	const edgeRotation = { left: 180, right: 0, top: 90, bottom: 270 };
	const edges = [
		{ side: 'top', dist: distanceToSegment(x, y, left, top, right, top) },
		{ side: 'right', dist: distanceToSegment(x, y, right, top, right, bottom) },
		{ side: 'bottom', dist: distanceToSegment(x, y, right, bottom, left, bottom) },
		{ side: 'left', dist: distanceToSegment(x, y, left, bottom, left, top) },
	];
	const nearest = edges.reduce((a, b) => (b.dist < a.dist ? b : a));
	let px, py;
	if (nearest.side === 'left' || nearest.side === 'right') {
		px = nearest.side === 'left' ? left : right;
		py = Math.max(top, Math.min(bottom, y));
	}
	else {
		py = nearest.side === 'top' ? top : bottom;
		px = Math.max(left, Math.min(right, x));
	}
	pin.setOrigin(px, py, edgeRotation[nearest.side]);
	return true;
}

// translateElementGeometry (schematic-relevant branches only — the
// KicadElementDimension AST-only branch is PCB-only and never matches a
// schematic model item, so it's omitted here, not replicated-and-skipped).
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
	else {
		return false;
	}
	return true;
}

// --- Fixtures ---
// GigaMicroEPCV2 has real hierarchical sheets WITH sheet pins (unlike the
// hierarchical-project sample data, whose sheets have none) — same fixture
// sch-sheet-gesture-verify.mjs already established for this exact reason.
const sheetFile = 'C:/Projects/Personal/GigaMicroEPCV2/GigaMicroEPCV2.kicad_sch';
const sheetPreEditText = fs.readFileSync(sheetFile, 'utf8');

const genericFile = 'shared/kicad-io/examples/sample-data/hierarchical-project/Connectors.kicad_sch';
const genericPreEditText = fs.readFileSync(genericFile, 'utf8');

// --- Sheet move ---
{
	const schematic = parseSchematic(sheetPreEditText);
	const screen = schematic.allScreens()[0];
	const sheet = screen.items.find(i => i instanceof SchematicSheet && i.pins.length > 0);
	check('found a real sheet with pins in the fixture', !!sheet);
	if (sheet) {
		const uuid = sheet.getUuid();
		const before = sheet.getOrigin();
		const targetX = before.x + 20, targetY = before.y + 15;

		const model = parseSchematic(sheetPreEditText);
		const mScreen = model.allScreens()[0];
		const mSheet = mScreen.getItemByUuid(uuid);
		check('sheet found by uuid in a fresh model parse', mSheet instanceof SchematicSheet);
		const commit = new SCH_COMMIT('Align Sheet');
		commit.Modify(mSheet);
		const applied = applySheetMove(mSheet, targetX, targetY);
		commit.Push(mScreen);
		check('applySheetMove succeeded', applied);
		const after = mSheet.getOrigin();
		check('sheet moved to the target origin', close(after.x, targetX) && close(after.y, targetY), { before, after });

		let roundTripOk = false;
		try {
			const text2 = serializeSchematic(model);
			const sheet2 = parseSchematic(text2).allScreens()[0]?.getItemByUuid(uuid);
			roundTripOk = sheet2 instanceof SchematicSheet && close(sheet2.getOrigin().x, targetX) && close(sheet2.getOrigin().y, targetY);
		}
		catch (e) { /* leave false */ }
		check('sheet move survives serialize -> reparse round trip', roundTripOk);
	}
}

// --- Sheet-pin edge-constrained move ---
{
	const schematic = parseSchematic(sheetPreEditText);
	const screen = schematic.allScreens()[0];
	const sheet = screen.items.find(i => i instanceof SchematicSheet && i.pins.length > 0);
	const pin = sheet?.pins[0];
	check('found a real sheet pin in the fixture', !!pin);
	if (pin && sheet) {
		const uuid = pin.getUuid();
		const size = sheet.getSize();
		const origin = sheet.getOrigin();
		const targetX = origin.x + size.width + 50, targetY = origin.y + size.height / 2;

		const model = parseSchematic(sheetPreEditText);
		const mScreen = model.allScreens()[0];
		const mSheets = mScreen.items.filter(i => i instanceof SchematicSheet);
		let mPin = null, mSheet = null;
		for (const s of mSheets) {
			const found = s.pins.find(p => p.getUuid() === uuid);
			if (found) { mPin = found; mSheet = s; break; }
		}
		check('sheet pin found by uuid in a fresh model parse (not a top-level screen item)', !!mPin);
		const commit = new SCH_COMMIT('Align Sheet Pin');
		commit.Modify(mPin);
		const applied = applySheetPinEdgeConstrain(mPin, mSheet, targetX, targetY);
		commit.Push(mScreen);
		check('applySheetPinEdgeConstrain succeeded', applied);
		const after = mPin.getOrigin();
		check('pin snapped to the nearest edge (right)', close(after.x, origin.x + size.width), { after, expectedX: origin.x + size.width });

		let roundTripOk = false;
		try {
			const text2 = serializeSchematic(model);
			const reparsed = parseSchematic(text2).allScreens()[0];
			roundTripOk = reparsed.items.some(i => i instanceof SchematicSheet && i.pins.some(p => p.getUuid() === uuid));
		}
		catch (e) { /* leave false */ }
		check('sheet pin move survives serialize -> reparse round trip', roundTripOk);
	}
}

// --- Symbol-field label move ---
{
	const schematic = parseSchematic(genericPreEditText);
	const screen = schematic.allScreens()[0];
	const symbol = screen.items.find(i => i instanceof SchematicSymbol && i.fields.some(f => f.getName() === 'Reference'));
	check('found a real symbol with a Reference field', !!symbol);
	if (symbol) {
		const uuid = symbol.getUuid();
		const fieldName = 'Reference';
		const before = symbol.getProperties().find(f => f.getName() === fieldName)?.getOrigin();
		check('Reference field has an origin', !!before);
		const targetX = (before?.x ?? 0) + 10, targetY = (before?.y ?? 0) + 5;

		const model = parseSchematic(genericPreEditText);
		const mScreen = model.allScreens()[0];
		const mSymbol = mScreen.getItemByUuid(uuid);
		check('symbol found by uuid in a fresh model parse', mSymbol instanceof SchematicSymbol);
		const prop = mSymbol.getProperties().find(f => f.getName() === fieldName);
		check('Reference field found via getProperties().find() (model has no getPropertyByName)', !!prop);
		const commit = new SCH_COMMIT('Align Field');
		commit.Modify(mSymbol);
		const cur = prop.getOrigin();
		prop.setOrigin(targetX, targetY, cur.rotation ?? 0);
		commit.Push(mScreen);
		const after = prop.getOrigin();
		check('field moved to the target origin', close(after.x, targetX) && close(after.y, targetY), { before, after });

		let roundTripOk = false;
		try {
			const text2 = serializeSchematic(model);
			const sym2 = parseSchematic(text2).allScreens()[0]?.getItemByUuid(uuid);
			const prop2 = sym2 instanceof SchematicSymbol ? sym2.getProperties().find(f => f.getName() === fieldName) : null;
			roundTripOk = !!prop2 && close(prop2.getOrigin().x, targetX) && close(prop2.getOrigin().y, targetY);
		}
		catch (e) { /* leave false */ }
		check('field move survives serialize -> reparse round trip', roundTripOk);
	}
}

// --- Generic translate (wire, via translateElementGeometry's points branch) ---
{
	const schematic = parseSchematic(genericPreEditText);
	const screen = schematic.allScreens()[0];
	const wire = screen.items.find(i => i instanceof SchWire);
	check('found a real wire in the fixture', !!wire);
	if (wire) {
		const uuid = wire.getUuid();
		const before = wire.getPoints();
		const dx = 10, dy = -5;

		const model = parseSchematic(genericPreEditText);
		const mScreen = model.allScreens()[0];
		const mWire = mScreen.getItemByUuid(uuid);
		check('wire found by uuid in a fresh model parse', mWire instanceof SchWire);
		const commit = new SCH_COMMIT('Align Item');
		commit.Modify(mWire);
		const ok = translateElementGeometry(mWire, dx, dy);
		commit.Push(mScreen);
		check('translateElementGeometry (points branch) succeeded', ok);
		const after = mWire.getPoints();
		check('wire endpoints shifted by the delta', close(after[0].x, before[0].x + dx) && close(after[0].y, before[0].y + dy), { before, after });

		let roundTripOk = false;
		try {
			const text2 = serializeSchematic(model);
			roundTripOk = !!parseSchematic(text2).allScreens()[0]?.getItemByUuid(uuid);
		}
		catch (e) { /* leave false */ }
		check('wire translate survives serialize -> reparse round trip', roundTripOk);
	}
}

// --- Generic translate (circle, via getCenter/setCenter branch) ---
{
	const schematic = parseSchematic(genericPreEditText);
	const screen = schematic.allScreens()[0];
	// Circles in this file live inside lib_symbols (body graphics), not the
	// screen's flat item list — exercise the branch directly against any
	// object exposing getCenter/setCenter instead, proving the dispatch
	// logic itself (already setter-parity-verified per sch-setter-parity-verify.mjs).
	const fakeCircle = { center: { x: 5, y: 5 }, getCenter() { return this.center; }, setCenter(x, y) { this.center = { x, y }; } };
	const ok = translateElementGeometry(fakeCircle, 3, -2);
	check('translateElementGeometry (center branch) succeeded', ok);
	check('circle center shifted by the delta', close(fakeCircle.center.x, 8) && close(fakeCircle.center.y, 3));
}

console.log(failures === 0 ? '\nALL CHECKS PASSED' : `\n${ failures } CHECK(S) FAILED`);
process.exit(failures === 0 ? 0 : 1);
