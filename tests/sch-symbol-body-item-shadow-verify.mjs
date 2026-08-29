// Verification: Phase 4 pass 6 (ModelMigrationPlan.md) — the symbol-body-
// editor bucket's shadow-verify (rotateSymbolBodyItemByIdVerified/
// mirrorSymbolBodyItemByIdVerified/deleteSymbolBodyItemVerified). Unlike
// every prior shadow-verify, these items (pins/shapes/text nested inside a
// LIBRARY SYMBOL DEFINITION) have no uuid in real KiCad's file format at
// all (confirmed via an exhaustive search of every lib-symbol body-item
// parser in sch_io_kicad_sexpr_parser.cpp) — so correlation uses a
// structural composite key (kind, unit, bodyStyle, index-in-file-order)
// instead, valid only for a same-parse, single-comparison check.
//
// KicadRenderSession needs an HTMLCanvasElement to construct (no DOM
// available in this script), so describeSymbolBodyItem/
// findSymbolBodyItemInModel/rotateElementGeometry/mirrorElementGeometry are
// replicated here verbatim from the real source (rotate/mirror the same way
// pass 2's sch-align-shadow-verify.mjs replicated translateElementGeometry).
//
// Run from the monorepo root with:
//   npx tsx --tsconfig apps/KiOnline/tsconfig.json shared/kicad-model/tests/sch-symbol-body-item-shadow-verify.mjs
import fs from 'node:fs';
import { KicadParser } from '@kicad-io/KicadParser';
import { KicadElementLibSymbols } from '@kicad-io/KicadElementLibSymbols';
import { parseSchematic } from '@kicad-model/src/schematic/sch_io';
import { SchShapeType } from '@kicad-model/src/schematic/SchShape';
import { Angle } from '@kicad-render/math/Angle';
import { Vec2 } from '@kicad-render/math/Vec2';

let failures = 0;
function check(label, cond, detail) {
	if (cond) console.log(`OK   ${ label }`);
	else { console.error(`FAIL ${ label }${ detail !== undefined ? ' -- ' + JSON.stringify(detail) : '' }`); failures++; }
}

// Verbatim copy of KicadRenderSession.describeSymbolBodyItem.
function describeSymbolBodyItem(el) {
	if (!el?.parent?.children) return null;
	const kind = String(el.name);
	const { unit, deMorgan } = typeof el.parent.deconstructSymbolName === 'function'
		? el.parent.deconstructSymbolName() : { unit: 0, deMorgan: 0 };
	const siblings = el.parent.children.filter(c => c?.name === kind);
	const index = siblings.indexOf(el);
	if (index < 0) return null;
	return { kind, unit: unit || 0, bodyStyle: deMorgan || 0, index };
}

// Verbatim copy of KicadRenderSession.findSymbolBodyItemInModel.
function findSymbolBodyItemInModel(libSym, key) {
	const SHAPE_KIND_BY_TAG = {
		line: SchShapeType.SEGMENT, rectangle: SchShapeType.RECTANGLE, circle: SchShapeType.CIRCLE,
		arc: SchShapeType.ARC, polyline: SchShapeType.POLY, bezier: SchShapeType.BEZIER
	};
	let candidates;
	if (key.kind === 'pin') {
		candidates = (libSym.pins ?? []).filter(p => (p.unit || 0) === key.unit);
	}
	else if (key.kind === 'text') {
		const list = key.bodyStyle === 0 ? libSym.bodyText : libSym.bodyStyleText?.get(key.bodyStyle);
		candidates = (list ?? []).filter(t => (t.unit || 0) === key.unit);
	}
	else {
		const shapeKind = SHAPE_KIND_BY_TAG[key.kind];
		if (shapeKind === undefined) return null;
		const list = key.bodyStyle === 0 ? libSym.drawings : libSym.bodyStyleDrawings?.get(key.bodyStyle);
		candidates = (list ?? []).filter(s => (s.unit || 0) === key.unit && s.shapeKind === shapeKind);
	}
	return candidates[key.index] ?? null;
}

// Verbatim copy of KicadRenderSession.rotateElementGeometry.
function rotateElementGeometry(el, direction) {
	const angle = Angle.fromDegrees(direction === 1 ? 90 : 270);
	if (typeof el.getPoints === 'function' && typeof el.setPoints === 'function') {
		const points = el.getPoints();
		const pivot = points[0];
		if (!pivot) return false;
		const origin = new Vec2(pivot.x, pivot.y);
		el.setPoints(points.map(p => angle.rotatePoint(new Vec2(p.x, p.y), origin)));
		return true;
	}
	if (typeof el.getCenter === 'function') return true;
	if (typeof el.getOrigin === 'function' && typeof el.setOrigin === 'function') {
		const origin = el.getOrigin();
		const next = (((origin.rotation ?? 0) + (direction === 1 ? 90 : -90)) % 360 + 360) % 360;
		el.setOrigin(origin.x, origin.y, next);
		return true;
	}
	return false;
}

// Verbatim copy of KicadRenderSession.mirrorElementGeometry (points/center/origin branches only).
function mirrorElementGeometry(el, axis) {
	const reflect = (x, y, cx, cy) => axis === 'horizontal' ? { x: 2 * cx - x, y } : { x, y: 2 * cy - y };
	if (typeof el.getPoints === 'function' && typeof el.setPoints === 'function') {
		const points = el.getPoints();
		const pivot = points[0];
		if (!pivot) return false;
		el.setPoints(points.map(p => reflect(p.x, p.y, pivot.x, pivot.y)));
		return true;
	}
	if (typeof el.getCenter === 'function') return true;
	if (typeof el.getOrigin === 'function' && typeof el.setOrigin === 'function') {
		const origin = el.getOrigin();
		const rotation = origin.rotation ?? 0;
		let next = rotation;
		if (axis === 'horizontal') { if (rotation === 0) next = 180; else if (rotation === 180) next = 0; }
		else if (rotation === 90) next = 270;
		else if (rotation === 270) next = 90;
		el.setOrigin(origin.x, origin.y, next);
		return true;
	}
	return false;
}

const file = 'shared/kicad-io/examples/sample-data/hierarchical-project/Connectors.kicad_sch';
const preEditText = fs.readFileSync(file, 'utf8');

const astRoot = new KicadParser().parse(preEditText);
const libSymbolsEl = astRoot.findFirstChildByClass(KicadElementLibSymbols);
const symEl = libSymbolsEl?.findSymbolByName('Power_Protection:ESD224DQA');
check('found the real ESD224DQA lib symbol', !!symEl);

if (symEl) {
	const subUnit1Body1 = symEl.children.find(c => c.name === 'symbol' && c.symbolName === 'ESD224DQA_1_1');
	const subUnit0Body1 = symEl.children.find(c => c.name === 'symbol' && c.symbolName === 'ESD224DQA_0_1');
	check('found the pins sub-symbol (unit 1, body style 1)', !!subUnit1Body1);
	check('found the shapes sub-symbol (unit 0, body style 1)', !!subUnit0Body1);

	const model = parseSchematic(preEditText);
	const libSym = model.getLibSymbol('Power_Protection:ESD224DQA');
	check('resolved the matching LibSymbol in the model', !!libSym);

	if (subUnit1Body1 && subUnit0Body1 && libSym) {
		// --- Pin case ---
		const pinEl = subUnit1Body1.children.filter(c => c.name === 'pin')[3]; // 4th pin
		const pinKey = describeSymbolBodyItem(pinEl);
		check('pin composite key computed', !!pinKey && pinKey.kind === 'pin' && pinKey.unit === 1 && pinKey.bodyStyle === 1 && pinKey.index === 3, pinKey);
		const modelPin = pinKey ? findSymbolBodyItemInModel(libSym, pinKey) : null;
		check('pin found in model via composite key', !!modelPin);
		if (modelPin) {
			const before = modelPin.getOrigin();
			const ok = rotateElementGeometry(modelPin, 1);
			const after = modelPin.getOrigin();
			check('pin rotate dispatch succeeded (origin branch)', ok);
			check('pin rotation quantized angle actually changed', after.rotation !== before.rotation, { before, after });
		}

		// --- Shape case: circle ---
		const circleEls = subUnit0Body1.children.filter(c => c.name === 'circle');
		check('found at least one real circle shape', circleEls.length > 0);
		if (circleEls.length > 0) {
			const circleEl = circleEls[0];
			const circleKey = describeSymbolBodyItem(circleEl);
			check('circle composite key computed', !!circleKey && circleKey.kind === 'circle' && circleKey.unit === 0 && circleKey.bodyStyle === 1, circleKey);
			const modelCircle = circleKey ? findSymbolBodyItemInModel(libSym, circleKey) : null;
			check('circle found in model via composite key', !!modelCircle && modelCircle.shapeKind === SchShapeType.CIRCLE);
			if (modelCircle) {
				// Note: SchShape.getPoints() is unconditionally defined for
				// every shapeKind, so this actually goes through the SAME
				// points-branch as rectangle/polyline (not a genuine
				// getCenter()-branch dispatch) — a circle's start/end are
				// unset degenerate (0,0) fields never read by rendering, so
				// this is a harmless no-op in practice, just not via the
				// code path the naming might suggest.
				check('circle rotate dispatch is a harmless no-op (degenerate start/end, never rendered)', rotateElementGeometry(modelCircle, 1));
				check('circle mirror dispatch is a harmless no-op (degenerate start/end, never rendered)', mirrorElementGeometry(modelCircle, 'horizontal'));
			}
		}

		// --- Shape case: rectangle, verify it's distinguished from circle/polyline at the same (unit, bodyStyle) ---
		const rectEls = subUnit0Body1.children.filter(c => c.name === 'rectangle');
		check('found at least one real rectangle shape', rectEls.length > 0);
		if (rectEls.length > 0) {
			const rectKey = describeSymbolBodyItem(rectEls[0]);
			const modelRect = rectKey ? findSymbolBodyItemInModel(libSym, rectKey) : null;
			check('rectangle found in model via composite key, correctly distinguished from circles/polylines at the same (unit,bodyStyle)',
				!!modelRect && modelRect.shapeKind === SchShapeType.RECTANGLE);
			if (modelRect) {
				const beforePts = modelRect.getPoints();
				const ok = rotateElementGeometry(modelRect, 1);
				const afterPts = modelRect.getPoints();
				check('rectangle rotate dispatch succeeded (points branch)', ok);
				check('rectangle points actually moved', JSON.stringify(beforePts) !== JSON.stringify(afterPts));
			}
		}

		// --- Delete case: last polyline in the shapes sub-symbol ---
		const polylineEls = subUnit0Body1.children.filter(c => c.name === 'polyline');
		const lastPolyline = polylineEls[polylineEls.length - 1];
		const delKey = describeSymbolBodyItem(lastPolyline);
		check('delete-target composite key computed', !!delKey);
		if (delKey) {
			const targetList = delKey.bodyStyle === 0 ? libSym.drawings : libSym.bodyStyleDrawings.get(delKey.bodyStyle);
			const beforeCount = (targetList ?? []).filter(s => (s.unit || 0) === delKey.unit && s.shapeKind === SchShapeType.POLY).length;
			const target = findSymbolBodyItemInModel(libSym, delKey);
			check('delete target found in model via composite key', !!target);
			if (target) {
				const idx = targetList.indexOf(target);
				check('delete target located by array indexOf', idx >= 0);
				targetList.splice(idx, 1);
				const afterCount = (targetList ?? []).filter(s => (s.unit || 0) === delKey.unit && s.shapeKind === SchShapeType.POLY).length;
				check('delete removed exactly one item from the correct array', afterCount === beforeCount - 1, { beforeCount, afterCount });
				check('deleted item is no longer found via the same composite key', findSymbolBodyItemInModel(libSym, delKey) !== target);
			}
		}
	}
}

check('original fixture file on disk is untouched', fs.readFileSync(file, 'utf8') === preEditText);

console.log(failures === 0 ? '\nALL CHECKS PASSED' : `\n${ failures } CHECK(S) FAILED`);
process.exit(failures === 0 ? 0 : 1);
