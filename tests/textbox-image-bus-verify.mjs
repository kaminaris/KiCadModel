// Verification: SchTextBox / SchImage load+render, and SchWire(isBus)/
// SchBusEntry, against real upstream KiCad files that actually use them
// (none of the KiOnline project's own .kicad_sch sheets do). Run from the
// monorepo root with:
//   npx tsx --tsconfig apps/KiOnline/tsconfig.json shared/kicad-model/tests/textbox-image-bus-verify.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseSchematic, serializeSchematic } from '@kicad-model/src/schematic/sch_io';
import { SchTextBox } from '@kicad-model/src/schematic/SchTextBox';
import { SchImage } from '@kicad-model/src/schematic/SchImage';
import { SchWire } from '@kicad-model/src/schematic/SchWire';
import { SchBusEntry } from '@kicad-model/src/schematic/SchBusEntry';
import { SchematicPainter } from '@kicad-render/paint/SchematicPainter';
import { registerDefaultKicadClasses } from '@kicad-render/RegisterDefaultClasses';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
let failures = 0;
function check(label, cond, detail) {
	if (cond) { console.log(`OK   ${ label }`); }
	else { console.error(`FAIL ${ label }${ detail ? ' -- ' + detail : '' }`); failures++; }
}

registerDefaultKicadClasses();

// --- 1) text_box + bus wiring: front-panel-io.kicad_sch --------------------
{
	const file = path.join(ROOT, 'apps/kicad/demos/vme-wren/front-panel-io.kicad_sch');
	const text = fs.readFileSync(file, 'utf8');
	const sch = parseSchematic(text);
	const items = sch.rootSheet.screen.items;
	const textBoxes = items.filter(i => i instanceof SchTextBox);
	check('front-panel-io: 1 SchTextBox loaded', textBoxes.length === 1, `got ${ textBoxes.length }`);
	const tb = textBoxes[0];
	if (tb) {
		check('text_box: text content', tb.getText().startsWith('The SN74LVTH125'), tb.getText().slice(0, 30));
		const size = tb.getSize();
		check('text_box: size ~86.36x20.32mm', Math.abs(size.width - 86.36) < 0.01 && Math.abs(size.height - 20.32) < 0.01,
			JSON.stringify(size));
		check('text_box: fill type color', tb.getFill() === 'color', tb.getFill());
		check('text_box: fill color override', tb.getFillColorOverride() === 'rgba(255,255,150,1)', tb.getFillColorOverride());
	}

	// bus wiring on the same sheet: 34 `(bus ...)` wires, 32 `(bus_entry ...)`.
	const busWires = items.filter(i => i instanceof SchWire && i.isBus);
	const busEntries = items.filter(i => i instanceof SchBusEntry);
	check('front-panel-io: 34 bus wires', busWires.length === 34, `got ${ busWires.length }`);
	check('front-panel-io: 32 bus entries', busEntries.length === 32, `got ${ busEntries.length }`);
	const be0 = busEntries[0];
	check('bus entry: position parsed (not 0,0)', be0 && (be0.getOrigin().x !== 0 || be0.getOrigin().y !== 0),
		be0 ? JSON.stringify(be0.getOrigin()) : 'none');
	check('bus entry: size parsed (2.54mm diagonal)', be0 && Math.abs(Math.abs(be0.getSize().width) - 2.54) < 0.01
		&& Math.abs(Math.abs(be0.getSize().height) - 2.54) < 0.01, be0 ? JSON.stringify(be0.getSize()) : 'none');
	const negEntry = busEntries.find(e => e.getSize().height < 0);
	check('bus entry: negative (reverse-diagonal) size parsed', !!negEntry, 'no reverse-diagonal entry found');

	// render through the model-backed painter path.
	const painter = new SchematicPainter();
	const scene = painter.buildSchematicFromModel(sch);
	let textBoxPaintItems = 0;
	let busPaintItems = 0;
	let busEntryPaintItems = 0;
	for (const bucket of scene.layerBuckets.values()) {
		for (const item of bucket) {
			if (item.element === tb) textBoxPaintItems++;
			if (item.kind === 'bus') busPaintItems++;
			if (item.element instanceof SchBusEntry) busEntryPaintItems++;
		}
	}
	check('text_box renders a paint item', textBoxPaintItems === 1, `got ${ textBoxPaintItems }`);
	check('bus wires render paint items', busPaintItems === 34, `got ${ busPaintItems }`);
	check('bus entries render paint items', busEntryPaintItems === 32, `got ${ busEntryPaintItems }`);

	// round-trip: parse -> serialize -> parse, counts + content preserved.
	const reText = serializeSchematic(sch);
	const sch2 = parseSchematic(reText);
	const items2 = sch2.rootSheet.screen.items;
	check('round-trip: text_box count preserved', items2.filter(i => i instanceof SchTextBox).length === 1);
	check('round-trip: bus wire count preserved', items2.filter(i => i instanceof SchWire && i.isBus).length === 34);
	const busEntries2 = items2.filter(i => i instanceof SchBusEntry);
	check('round-trip: bus entry count preserved', busEntries2.length === 32, `got ${ busEntries2.length }`);
	const be0_2 = busEntries2[0];
	check('round-trip: bus entry position preserved', be0_2 && be0
		&& Math.abs(be0_2.getOrigin().x - be0.getOrigin().x) < 0.001 && Math.abs(be0_2.getOrigin().y - be0.getOrigin().y) < 0.001,
		be0_2 ? JSON.stringify(be0_2.getOrigin()) : 'none');
	const tb2 = items2.find(i => i instanceof SchTextBox);
	check('round-trip: text_box text preserved', tb2 && tb2.getText() === tb.getText());
	const size2 = tb2 ? tb2.getSize() : null;
	check('round-trip: text_box size preserved', size2 && Math.abs(size2.width - tb.getSize().width) < 0.001
		&& Math.abs(size2.height - tb.getSize().height) < 0.001, JSON.stringify(size2));
}

// --- 2) image: jetson csi.kicad_sch (2 embedded images) --------------------
{
	const file = path.join(ROOT, 'apps/kicad/demos/jetson-agx-thor-baseboard/csi.kicad_sch');
	const text = fs.readFileSync(file, 'utf8');
	const sch = parseSchematic(text);
	const items = sch.rootSheet.screen.items;
	const images = items.filter(i => i instanceof SchImage);
	check('csi: 2 SchImage loaded', images.length === 2, `got ${ images.length }`);
	for (const img of images) {
		check(`image ${ img.getUuid() }: has decoded data`, img.data.length > 1000, `len=${ img.data.length }`);
		check(`image ${ img.getUuid() }: data looks like PNG`, img.data.charCodeAt(0) === 0x89 && img.data.slice(1, 4) === 'PNG',
			`first bytes=${ [...img.data.slice(0, 4)].map(c => c.charCodeAt(0)) }`);
		check(`image ${ img.getUuid() }: scale > 0`, img.getScale() > 0, String(img.getScale()));
	}

	const painter = new SchematicPainter();
	const scene = painter.buildSchematicFromModel(sch);
	let imagePaintItems = 0;
	for (const bucket of scene.layerBuckets.values()) {
		for (const item of bucket) {
			if (item.element instanceof SchImage) imagePaintItems++;
		}
	}
	check('images render paint items', imagePaintItems === 2, `got ${ imagePaintItems }`);
	check('schematic.version parsed', sch.version > 0, String(sch.version));

	// round-trip: parse -> serialize -> parse, image payload byte-identical.
	const reText = serializeSchematic(sch);
	const sch2 = parseSchematic(reText);
	const images2 = sch2.rootSheet.screen.items.filter(i => i instanceof SchImage);
	check('round-trip: image count preserved', images2.length === 2, `got ${ images2.length }`);
	if (images2.length === 2) {
		const byUuid = new Map(images.map(i => [i.getUuid(), i]));
		for (const img2 of images2) {
			const orig = byUuid.get(img2.getUuid());
			check(`round-trip image ${ img2.getUuid() }: data byte-identical`, !!orig && orig.data === img2.data,
				orig ? `len ${ orig.data.length } vs ${ img2.data.length }` : 'no matching uuid');
			check(`round-trip image ${ img2.getUuid() }: scale preserved`, !!orig && orig.scale === img2.scale);
		}
	}
}

// --- 3) bus in a small dedicated QA fixture (structural sanity) ------------
{
	const file = path.join(ROOT, 'apps/kicad/qa/data/eeschema/netlists/bus_entries/bus_entries.kicad_sch');
	const text = fs.readFileSync(file, 'utf8');
	const sch = parseSchematic(text);
	const items = sch.rootSheet.screen.items;
	const busWires = items.filter(i => i instanceof SchWire && i.isBus);
	const plainWires = items.filter(i => i instanceof SchWire && !i.isBus);
	const busEntries = items.filter(i => i instanceof SchBusEntry);
	check('bus_entries.kicad_sch: 3 bus wires', busWires.length === 3, `got ${ busWires.length }`);
	check('bus_entries.kicad_sch: 7 plain wires', plainWires.length === 7, `got ${ plainWires.length }`);
	check('bus_entries.kicad_sch: 2 bus entries', busEntries.length === 2, `got ${ busEntries.length }`);
}

console.log(failures === 0 ? '\nALL CHECKS PASSED' : `\n${ failures } CHECK(S) FAILED`);
process.exit(failures === 0 ? 0 : 1);
