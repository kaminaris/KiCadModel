// Verification (2nd wave): standalone root-level shapes (rect/circle/arc/
// polyline), sheets (+ pins/properties), rule areas, netclass_flag
// (directive labels + properties), and the symbol-pin fixes (electrical
// type/shape/length/orientation/hidden) — against real upstream KiCad files.
// Run from the monorepo root with:
//   npx tsx --tsconfig apps/KiOnline/tsconfig.json shared/kicad-model/tests/sheets-shapes-rulearea-verify.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseSchematic, serializeSchematic } from '@kicad-model/src/schematic/sch_io';
import { SchShape, SchShapeType } from '@kicad-model/src/schematic/SchShape';
import { SchRuleArea } from '@kicad-model/src/schematic/SchRuleArea';
import { SchDirectiveLabel } from '@kicad-model/src/schematic/ConnectionItems';
import { SchematicSheet } from '@kicad-model/src/schematic/SchematicSheet';
import { SchematicPainter } from '@kicad-render/paint/SchematicPainter';
import { registerDefaultKicadClasses } from '@kicad-render/RegisterDefaultClasses';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
let failures = 0;
function check(label, cond, detail) {
	if (cond) { console.log(`OK   ${ label }`); }
	else { console.error(`FAIL ${ label }${ detail ? ' -- ' + detail : '' }`); failures++; }
}

registerDefaultKicadClasses();

// --- 1) api_kitchen_sink.kicad_sch: shapes, sheet, rule_area, netclass_flag
{
	const file = path.join(ROOT, 'apps/kicad/qa/data/eeschema/api_kitchen_sink.kicad_sch');
	const text = fs.readFileSync(file, 'utf8');
	const sch = parseSchematic(text);
	const items = sch.rootSheet.screen.items;

	const rects = items.filter(i => i instanceof SchShape && i.shapeKind === SchShapeType.RECTANGLE);
	const circles = items.filter(i => i instanceof SchShape && i.shapeKind === SchShapeType.CIRCLE);
	const arcs = items.filter(i => i instanceof SchShape && i.shapeKind === SchShapeType.ARC);
	const polys = items.filter(i => i instanceof SchShape && i.shapeKind === SchShapeType.POLY);
	check('root rectangles: 2', rects.length === 2, `got ${ rects.length }`);
	check('root circles: 7', circles.length === 7, `got ${ circles.length }`);
	check('root arcs: 2', arcs.length === 2, `got ${ arcs.length }`);
	check('root polylines: 7', polys.length === 7, `got ${ polys.length }`);

	const c0 = circles[0];
	check('circle 0: center (175.26, 50.8)', c0 && Math.abs(c0.getCenter().x - 175.26) < 0.001
		&& Math.abs(c0.getCenter().y - 50.8) < 0.001, c0 ? JSON.stringify(c0.getCenter()) : 'none');
	check('circle 0: radius 4.0161', c0 && Math.abs(c0.getRadius() - 4.0161) < 0.001, c0 ? c0.getRadius() : 'none');
	check('circle 0: fill cross_hatch (unsupported -> none, not crash)', c0 && c0.getFill() === 'none', c0?.getFill());

	const a0 = arcs[0];
	if (a0) {
		const { start, mid, end } = a0.getStartMidEnd();
		check('arc 0: start/mid/end parsed', Math.abs(start.x - 173.99) < 0.001 && Math.abs(mid.x - 171.7146) < 0.001
			&& Math.abs(end.x - 169.7794) < 0.001, JSON.stringify({ start, mid, end }));
		check('arc 0: getArcCenterRadiusAngles does not throw', (() => {
			try { a0.getArcCenterRadiusAngles(); return true; } catch { return false; }
		})());
	}

	const rect0 = rects[0];
	check('rectangle 0: start/end parsed', rect0 && Math.abs(rect0.getStartEnd().start.x - 138.43) < 0.001
		&& Math.abs(rect0.getStartEnd().end.x - 156.21) < 0.001, rect0 ? JSON.stringify(rect0.getStartEnd()) : 'none');

	const ruleAreas = items.filter(i => i instanceof SchRuleArea);
	check('rule areas: 1', ruleAreas.length === 1, `got ${ ruleAreas.length }`);
	const ra = ruleAreas[0];
	if (ra) {
		check('rule area: polyline has 6 points', ra.getPolyline().getPoints().length === 6,
			ra.getPolyline().getPoints().length);
		check('rule area: stroke type dash', ra.getPolyline().getStroke().type === 'dash', ra.getPolyline().getStroke());
		check('rule area: fill none', ra.getPolyline().getFill() === 'none', ra.getPolyline().getFill());
		check('rule area: flags parsed', ra.inBom === true && ra.onBoard === true && ra.dnp === false
			&& ra.excludeFromSim === false, JSON.stringify({ inBom: ra.inBom, onBoard: ra.onBoard, dnp: ra.dnp }));
	}

	const flags = items.filter(i => i instanceof SchDirectiveLabel);
	check('netclass flags: 2', flags.length === 2, `got ${ flags.length }`);
	const f0 = flags[0];
	if (f0) {
		check('netclass_flag 0: pinLength 3.81mm', Math.abs(f0.getPinLength() - 3.81) < 0.001, f0.getPinLength());
		check('netclass_flag 0: shape dot', f0.shape === 'dot', f0.shape);
		check('netclass_flag 0: 2 properties', f0.properties.length === 2, f0.properties.length);
		const netClassProp = f0.properties.find(p => p.getName() === 'Net Class');
		const compClassProp = f0.properties.find(p => p.getName() === 'Component Class');
		check('netclass_flag 0: "Component Class" = "Classy"', compClassProp?.text.text === 'Classy', compClassProp?.text.text);
		check('netclass_flag 0: "Component Class" italic parsed', compClassProp?.text.isItalic === true);
		check('netclass_flag 0: "Net Class" property present', !!netClassProp);
	}

	const sheets = items.filter(i => i instanceof SchematicSheet);
	check('sheets: 1', sheets.length === 1, `got ${ sheets.length }`);
	const sheet = sheets[0];
	if (sheet) {
		check('sheet: name "Subsheet"', sheet.getName() === 'Subsheet', sheet.getName());
		check('sheet: file "erc_test_dynamic_power_symbol_subsheet.kicad_sch"',
			sheet.getFileName() === 'erc_test_dynamic_power_symbol_subsheet.kicad_sch', sheet.getFileName());
		check('sheet: 3 fields', sheet.fields.length === 3, sheet.fields.length);
		check('sheet: size ~26.67x12.7mm', Math.abs(sheet.getSize().width - 26.67) < 0.001
			&& Math.abs(sheet.getSize().height - 12.7) < 0.001, JSON.stringify(sheet.getSize()));
		check('sheet: has pins', sheet.pins.length > 0, sheet.pins.length);
		const pin0 = sheet.pins[0];
		check('sheet pin 0: text "${param}"', pin0 && pin0.getText() === '${param}', pin0?.getText());
		check('sheet pin 0: type input', pin0 && pin0.type === 'input', pin0?.type);
		check('sheet pin 0: rotation 180', pin0 && pin0.rotationDeg === 180, pin0?.rotationDeg);
	}

	// render smoke test — sheet/graphics/rule-area/netclass-flag dispatch.
	const painter = new SchematicPainter();
	const scene = painter.buildSchematicFromModel(sch);
	let sheetItems = 0, graphicItems = 0, ruleAreaItems = 0, flagItems = 0;
	for (const bucket of scene.layerBuckets.values()) {
		for (const item of bucket) {
			if (item.element instanceof SchematicSheet) sheetItems++;
			if (item.element instanceof SchShape && !(item.element instanceof SchRuleArea)) graphicItems++;
			if (item.layer === 'RuleAreas') ruleAreaItems++;
			if (item.element instanceof SchDirectiveLabel) flagItems++;
		}
	}
	check('render: sheet produces paint items', sheetItems > 0, sheetItems);
	check('render: root shapes produce paint items', graphicItems >= rects.length + circles.length + arcs.length + polys.length,
		graphicItems);
	check('render: rule area produces a RuleAreas item', ruleAreaItems > 0, ruleAreaItems);
	check('render: netclass flags produce paint items', flagItems > 0, flagItems);

	// round-trip: parse -> serialize -> parse, counts preserved.
	const reText = serializeSchematic(sch);
	const sch2 = parseSchematic(reText);
	const items2 = sch2.rootSheet.screen.items;
	check('round-trip: rectangles preserved', items2.filter(i => i instanceof SchShape && i.shapeKind === SchShapeType.RECTANGLE).length === 2);
	check('round-trip: circles preserved', items2.filter(i => i instanceof SchShape && i.shapeKind === SchShapeType.CIRCLE).length === 7);
	check('round-trip: arcs preserved', items2.filter(i => i instanceof SchShape && i.shapeKind === SchShapeType.ARC).length === 2);
	check('round-trip: polylines preserved', items2.filter(i => i instanceof SchShape && i.shapeKind === SchShapeType.POLY).length === 7);
	check('round-trip: rule areas preserved', items2.filter(i => i instanceof SchRuleArea).length === 1);
	check('round-trip: netclass flags preserved', items2.filter(i => i instanceof SchDirectiveLabel).length === 2);
	check('round-trip: sheets preserved', items2.filter(i => i instanceof SchematicSheet).length === 1);
	const c0_2 = items2.filter(i => i instanceof SchShape && i.shapeKind === SchShapeType.CIRCLE)[0];
	check('round-trip: circle center/radius preserved', c0_2 && Math.abs(c0_2.getCenter().x - c0.getCenter().x) < 0.001
		&& Math.abs(c0_2.getRadius() - c0.getRadius()) < 0.001);
	const sheet2 = items2.find(i => i instanceof SchematicSheet);
	check('round-trip: sheet name/file preserved', sheet2 && sheet2.getName() === 'Subsheet'
		&& sheet2.getFileName() === 'erc_test_dynamic_power_symbol_subsheet.kicad_sch');
	check('round-trip: sheet pin count preserved', sheet2 && sheet2.pins.length === sheet.pins.length,
		sheet2 ? sheet2.pins.length : 'none');
}

// --- 2) front-panel-io.kicad_sch: library pin electrical type/shape/length/
// orientation/hidden fixes -----------------------------------------------
{
	const file = path.join(ROOT, 'apps/kicad/demos/vme-wren/front-panel-io.kicad_sch');
	const text = fs.readFileSync(file, 'utf8');
	const sch = parseSchematic(text);
	// The 74LVC2G17GV lib symbol has two hidden power_in pins: GND (rot 180,
	// length 5.08) and VCC (rot 0, length 5.08).
	const sym = [...sch.symbolLibs.values()].find(s => s.name === '74LVC2G17GV' || s.libId?.endsWith('74LVC2G17GV'));
	check('lib symbol 74LVC2G17GV found', !!sym, [...sch.symbolLibs.keys()].join(','));
	if (sym) {
		const gnd = sym.pins.find(p => p.name === 'GND');
		const vcc = sym.pins.find(p => p.name === 'VCC');
		check('pin GND found', !!gnd);
		if (gnd) {
			check('pin GND: type power_in', gnd.getTypeString() === 'power_in', gnd.getTypeString());
			check('pin GND: length 5.08mm', Math.abs(gnd.getLength() - 5.08) < 0.001, gnd.getLength());
			check('pin GND: hidden', gnd.isHidden() === true, gnd.isHidden());
			check('pin GND: orientation from rot180 -> PIN_LEFT (origin.rotation=180)', gnd.getOrigin().rotation === 180,
				gnd.getOrigin().rotation);
		}
		check('pin VCC found', !!vcc);
		if (vcc) {
			check('pin VCC: rotation 0 (PIN_RIGHT)', vcc.getOrigin().rotation === 0, vcc.getOrigin().rotation);
			check('pin VCC: hidden', vcc.isHidden() === true, vcc.isHidden());
		}
	}
}

console.log(failures === 0 ? '\nALL CHECKS PASSED' : `\n${ failures } CHECK(S) FAILED`);
process.exit(failures === 0 ? 0 : 1);
