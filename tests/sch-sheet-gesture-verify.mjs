// Verification: KicadRenderSession.moveSheetById()/moveSheetPinById() widened
// from a hard `instanceof KicadElementSheet`/`instanceof KicadElementPin`
// gate to a duck-typed AST/model fallback (ModelMigrationPlan.md Phase 1
// blocker — these two gestures don't accept setter parity alone, since the
// gate rejects a model-sourced item before any setter is even checked).
// KicadRenderSession itself needs an HTMLCanvasElement to construct (no DOM
// available in this script), so the model-branch logic is replicated here
// verbatim from the real method (not reimplemented from memory) and run
// against real parsed model sheets/pins — the AST branch is unchanged code,
// not what's being verified. Run from the monorepo root with:
//   npx tsx --tsconfig apps/KiOnline/tsconfig.json shared/kicad-model/tests/sch-sheet-gesture-verify.mjs
import fs from 'node:fs';
import { parseSchematic } from '@kicad-model/src/schematic/sch_io';

let failures = 0;
function check(label, cond, detail) {
	if (cond) console.log(`OK   ${ label }`);
	else { console.error(`FAIL ${ label }${ detail !== undefined ? ' -- ' + detail : '' }`); failures++; }
}
function close(a, b, eps = 0.001) { return Math.abs(a - b) < eps; }

function distanceToSegment(px, py, x1, y1, x2, y2) {
	const dx = x2 - x1, dy = y2 - y1;
	const lenSq = dx * dx + dy * dy;
	let t = lenSq === 0 ? 0 : ((px - x1) * dx + (py - y1) * dy) / lenSq;
	t = Math.max(0, Math.min(1, t));
	const cx = x1 + t * dx, cy = y1 + t * dy;
	return Math.hypot(px - cx, py - cy);
}

// Replicates the WIDENED moveSheetById() logic exactly (model-object branch
// only, since this script has no AST/KicadElement to compare against —
// KicadRenderSession's own instanceof-based AST branch is unchanged and not
// what's being verified here).
function moveSheetByIdModel(sheet, x, y) {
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

// Replicates the WIDENED moveSheetPinById() logic exactly (model branch).
function moveSheetPinByIdModel(pin, x, y) {
	const sheet = pin?.parent;
	const sheetOk = typeof sheet?.getOrigin === 'function' && typeof sheet?.getSize === 'function';
	if (!pin || typeof pin.setOrigin !== 'function' || !sheetOk) return false;
	const { x: sx, y: sy } = sheet.getOrigin();
	const { width: sw, height: sh } = sheet.getSize();
	const left = sx, right = sx + sw, top = sy, bottom = sy + sh;
	const edgeRotation = { left: 180, right: 0, top: 90, bottom: 270 };
	const edgeJustify = { left: 'left', right: 'right', top: 'right', bottom: 'left' };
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
	return { side: nearest.side, px, py };
}

const file = 'C:/Projects/Personal/GigaMicroEPCV2/GigaMicroEPCV2.kicad_sch';
const sch = parseSchematic(fs.readFileSync(file, 'utf8'));
const screen = sch.rootSheet.screen;
const allSheets = screen.items.filter(i => i.type === 73 /* SCH_SHEET_T */);
console.log('sheets found:', allSheets.length, 'pin counts:', allSheets.map(s => s.pins.length));
const sheet = allSheets.find(s => s.pins.length > 0) ?? allSheets[0];
check('found a sheet to test', !!sheet);
if (sheet) {
	const before = sheet.getOrigin();
	const fieldBefore = sheet.getProperties()[0]?.getOrigin();
	const pinBefore = sheet.pins[0]?.getOrigin();
	const ok = moveSheetByIdModel(sheet, before.x + 20, before.y + 15);
	check('moveSheetById (model branch) returns true', ok);
	const after = sheet.getOrigin();
	check('sheet moved by (20,15)', close(after.x, before.x + 20) && close(after.y, before.y + 15), JSON.stringify({ before, after }));
	if (fieldBefore) {
		const fieldAfter = sheet.getProperties()[0].getOrigin();
		check('sheet field moved along with the sheet', close(fieldAfter.x, fieldBefore.x + 20) && close(fieldAfter.y, fieldBefore.y + 15), JSON.stringify({ fieldBefore, fieldAfter }));
	}
	if (pinBefore) {
		const pinAfter = sheet.pins[0].getOrigin();
		check('sheet pin moved along with the sheet', close(pinAfter.x, pinBefore.x + 20) && close(pinAfter.y, pinBefore.y + 15), JSON.stringify({ pinBefore, pinAfter }));
	}

	// --- sheet-pin edge-constrained drag ---
	if (sheet.pins.length > 0) {
		const pin = sheet.pins[0];
		const size = sheet.getSize();
		const origin = sheet.getOrigin();
		// Drag toward a point well outside the right edge — should snap to
		// the right edge, x = origin.x + size.width.
		const targetX = origin.x + size.width + 50, targetY = origin.y + size.height / 2;
		const result = moveSheetPinByIdModel(pin, targetX, targetY);
		check('sheet pin drag (model branch) returns a result', !!result, result);
		if (result) {
			check('pin snapped to the nearest edge (right)', result.side === 'right', result.side);
			check('pin x constrained to the sheet edge, not the raw drag target', close(result.px, origin.x + size.width), `${ result.px } vs ${ origin.x + size.width }`);
			const pinNow = pin.getOrigin();
			check('pin getOrigin() reflects the new position', close(pinNow.x, result.px) && close(pinNow.y, result.py), JSON.stringify({ pinNow, result }));
		}
	}
}

console.log(failures === 0 ? '\nALL CHECKS PASSED' : `\n${ failures } CHECK(S) FAILED`);
process.exit(failures === 0 ? 0 : 1);
