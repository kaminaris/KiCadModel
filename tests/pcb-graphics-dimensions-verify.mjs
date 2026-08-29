// Verification: board-level graphics (BoardShape: line/rect/circle/arc/poly/
// curve), text (BoardText), text boxes (BoardTextBox), and dimensions
// (BoardDimension: aligned/orthogonal/leader/center/radial) — parse,
// serialize, and render on the model path. Run from the monorepo root with:
//   npx tsx --tsconfig apps/KiOnline/tsconfig.json shared/kicad-model/tests/pcb-graphics-dimensions-verify.mjs
import fs from 'node:fs';
import { parseBoard, serializeBoard } from '@kicad-model/src/pcb/io';
import { BoardShape, BoardShapeType } from '@kicad-model/src/pcb/BoardShape';
import { BoardText } from '@kicad-model/src/pcb/BoardText';
import { BoardTextBox } from '@kicad-model/src/pcb/BoardTextBox';
import { BoardDimension } from '@kicad-model/src/pcb/BoardDimension';
import { BoardPainter } from '@kicad-render/paint/BoardPainter';
import { registerDefaultKicadClasses } from '@kicad-render/RegisterDefaultClasses';

let failures = 0;
function check(label, cond, detail) {
	if (cond) console.log(`OK   ${ label }`);
	else { console.error(`FAIL ${ label }${ detail ? ' -- ' + detail : '' }`); failures++; }
}

registerDefaultKicadClasses();

// --- 1) GigaMicroEPCV2.kicad_pcb: real-world gr_line/rect/poly + dimensions
{
	const file = 'C:/Projects/Personal/GigaMicroEPCV2/GigaMicroEPCV2.kicad_pcb';
	const text = fs.readFileSync(file, 'utf8');
	const board = parseBoard(text);
	const lines = board.drawings.filter(g => g instanceof BoardShape && g.shapeKind === BoardShapeType.SEGMENT);
	const rects = board.drawings.filter(g => g instanceof BoardShape && g.shapeKind === BoardShapeType.RECTANGLE);
	const polys = board.drawings.filter(g => g instanceof BoardShape && g.shapeKind === BoardShapeType.POLY);
	const dims = board.drawings.filter(g => g instanceof BoardDimension);
	check('gr_line: 202', lines.length === 202, lines.length);
	check('gr_rect: 15', rects.length === 15, rects.length);
	check('gr_poly: 16', polys.length === 16, polys.length);
	// 110 root-level dimensions, not 113 — 3 more are embedded INSIDE a
	// footprint body (see the footprint-dimensions block below).
	check('dimension: 110 at board root', dims.length === 110, dims.length);
	const alignedCount = dims.filter(d => d.dimType === 'aligned').length;
	const orthoCount = dims.filter(d => d.dimType === 'orthogonal').length;
	check('dimension: 17 aligned', alignedCount === 17, alignedCount);
	check('dimension: 93 orthogonal (3 more are footprint-embedded, out of scope)', orthoCount === 93, orthoCount);

	const d0 = dims.find(d => d.dimType === 'orthogonal');
	check('orthogonal dimension: height/orientation parsed', d0 && d0.height !== undefined && d0.orientation !== undefined,
		d0 ? { height: d0.height, orientation: d0.orientation } : 'none');
	check('orthogonal dimension: text value parsed', d0 && typeof d0.textValue === 'string' && d0.textValue.length > 0, d0?.textValue);

	// render smoke test.
	const painter = new BoardPainter();
	const scene = painter.buildFromModel(board);
	let graphicItems = 0, dimItems = 0;
	for (const bucket of scene.layerBuckets.values()) {
		for (const it of bucket) {
			if (it.element instanceof BoardShape) graphicItems++;
			if (it.element instanceof BoardDimension) dimItems++;
		}
	}
	check('render: shapes produce paint items', graphicItems >= lines.length + rects.length + polys.length, graphicItems);
	check('render: dimensions produce paint items (line + text)', dimItems > 0, dimItems);

	// round-trip.
	const reText = serializeBoard(board);
	const board2 = parseBoard(reText);
	check('round-trip: gr_line preserved', board2.drawings.filter(g => g instanceof BoardShape && g.shapeKind === BoardShapeType.SEGMENT).length === 202);
	check('round-trip: gr_rect preserved', board2.drawings.filter(g => g instanceof BoardShape && g.shapeKind === BoardShapeType.RECTANGLE).length === 15);
	check('round-trip: gr_poly preserved', board2.drawings.filter(g => g instanceof BoardShape && g.shapeKind === BoardShapeType.POLY).length === 16);
	const dims2 = board2.drawings.filter(g => g instanceof BoardDimension);
	check('round-trip: dimension count preserved', dims2.length === 110, dims2.length);
	check('round-trip: dimension types preserved', dims2.filter(d => d.dimType === 'aligned').length === 17
		&& dims2.filter(d => d.dimType === 'orthogonal').length === 93);
}

// --- 1b) GigaMicroEPCV2.kicad_pcb: footprint-embedded dimensions (3, absolute board coords)
{
	const file = 'C:/Projects/Personal/GigaMicroEPCV2/GigaMicroEPCV2.kicad_pcb';
	const text = fs.readFileSync(file, 'utf8');
	const board = parseBoard(text);
	const fpDims = board.footprints.flatMap(fp => fp.dimensions.map(d => ({ fp, d })));
	check('footprint-embedded dimension: 3 total', fpDims.length === 3, fpDims.length);
	for (const { d } of fpDims) {
		check(`footprint dimension ${ d.uuid.asString() }: type orthogonal`, d.dimType === 'orthogonal', d.dimType);
		// Real file coords are board-scale (100+ mm), NOT small footprint-
		// local offsets near 0,0 like that footprint's own fp_line/fp_circle
		// — confirms these are stored absolute, unlike every other fp
		// graphic (see Footprint.dimensions' own doc comment).
		const p0 = d.getPoints()[0];
		check(`footprint dimension ${ d.uuid.asString() }: absolute board-scale coords`, p0.x > 50 && p0.y > 50, p0);
	}

	// render smoke test — footprint-embedded dimensions must paint too, with
	// NO footprint-transform applied to their (already-absolute) points.
	const painter = new BoardPainter();
	const scene = painter.buildFromModel(board);
	let fpDimItems = 0;
	const fpDimUuids = new Set(fpDims.map(({ d }) => d.uuid.asString()));
	for (const bucket of scene.layerBuckets.values()) {
		for (const it of bucket) {
			if (it.element instanceof BoardDimension && fpDimUuids.has(it.element.uuid.asString())) fpDimItems++;
		}
	}
	check('render: footprint-embedded dimensions produce paint items', fpDimItems > 0, fpDimItems);
	// Position sanity: the painted item's world bbox should land near the
	// dimension's own real board-scale points, not near the origin (which
	// is what a wrongly-double-applied footprintMatrix transform would do).
	let positionOk = true;
	for (const bucket of scene.layerBuckets.values()) {
		for (const it of bucket) {
			if (it.element instanceof BoardDimension && fpDimUuids.has(it.element.uuid.asString())) {
				const cx = it.bbox.x + it.bbox.w / 2, cy = it.bbox.y + it.bbox.h / 2;
				if (cx < 50 || cy < 50) positionOk = false;
			}
		}
	}
	check('render: footprint-embedded dimension paint items land at board-scale position (not origin)', positionOk);

	// round-trip.
	const reText = serializeBoard(board);
	const board2 = parseBoard(reText);
	const fpDims2 = board2.footprints.flatMap(fp => fp.dimensions);
	check('round-trip: footprint-embedded dimension count preserved', fpDims2.length === 3, fpDims2.length);
	const orig = fpDims.map(({ d }) => `${ d.uuid.asString() }:${ d.points[0].x },${ d.points[0].y }`).sort();
	const round = fpDims2.map(d => `${ d.uuid.asString() }:${ d.points[0].x },${ d.points[0].y }`).sort();
	check('round-trip: footprint-embedded dimension points preserved exactly', JSON.stringify(orig) === JSON.stringify(round),
		{ orig, round });
}

// --- 2) api_kitchen_sink.kicad_pcb: circle/arc/curve/text_box + all 5 dimension types
{
	const file = 'C:/Projects/Personal/KiOnline/apps/kicad/qa/data/pcbnew/api_kitchen_sink.kicad_pcb';
	const text = fs.readFileSync(file, 'utf8');
	const board = parseBoard(text);
	const circles = board.drawings.filter(g => g instanceof BoardShape && g.shapeKind === BoardShapeType.CIRCLE);
	const arcs = board.drawings.filter(g => g instanceof BoardShape && g.shapeKind === BoardShapeType.ARC);
	const textBoxes = board.drawings.filter(g => g instanceof BoardTextBox);
	const dims = board.drawings.filter(g => g instanceof BoardDimension);
	check('gr_circle: 3', circles.length === 3, circles.length);
	check('gr_arc: 2', arcs.length === 2, arcs.length);
	check('gr_text_box: 1', textBoxes.length === 1, textBoxes.length);
	check('dimension: 6 (2 aligned + 1 each of the other 4 types)', dims.length === 6, dims.length);
	for (const t of ['aligned', 'orthogonal', 'leader', 'center', 'radial']) {
		check(`dimension type "${ t }" present`, dims.some(d => d.dimType === t));
	}

	const c0 = circles[0];
	check('circle: center/end geometry (not radius scalar)', c0 && Math.abs(c0.getCenter().x - c0.getEnd().x) > 0.001
		|| Math.abs(c0.getCenter().y - c0.getEnd().y) > 0.001, c0 ? { center: c0.getCenter(), end: c0.getEnd() } : 'none');

	const tb = textBoxes[0];
	check('text_box: value "Box\\no\\nCharacters"', tb && tb.value === 'Box\no\nCharacters', tb?.value);
	check('text_box: bold parsed', tb && tb.isBold === true, tb?.isBold);
	check('text_box: border/knockout parsed', tb && tb.border === true && tb.knockout === false,
		tb ? { border: tb.border, knockout: tb.knockout } : 'none');
	// Real file has `(justify top)` — vertical-only, no horizontal token.
	// hJustify/vJustify existed on BoardTextBox but were never actually
	// parsed anywhere before this pass (always silently 0/center).
	check('text_box: justify "top" parsed (vJustify=-1, hJustify unset)', tb && tb.vJustify === -1 && tb.hJustify === 0,
		tb ? { hJustify: tb.hJustify, vJustify: tb.vJustify } : 'none');

	// gr_text "Text!" has `(justify left bottom mirror)` — exercises all
	// three axes (BoardText.hJustify/vJustify/mirrored had the exact same
	// "field exists, never parsed" gap as BoardTextBox above).
	const textItems = board.drawings.filter(g => g.constructor?.name === 'BoardText');
	const gt = textItems.find(t => t.value === 'Text!');
	check('gr_text: justify "left bottom mirror" parsed', gt && gt.hJustify === -1 && gt.vJustify === 1 && gt.mirrored === true,
		gt ? { hJustify: gt.hJustify, vJustify: gt.vJustify, mirrored: gt.mirrored } : 'none');

	const leader = dims.find(d => d.dimType === 'leader');
	check('leader dimension: override_value text', leader && leader.format?.overrideText === 'Leader', leader?.format);
	const radial = dims.find(d => d.dimType === 'radial');
	check('radial dimension: leader_length parsed', radial && radial.leaderLength !== undefined, radial?.leaderLength);
	const center = dims.find(d => d.dimType === 'center');
	check('center dimension: no format block (matches real file)', center && center.format === undefined, center?.format);
	check('center dimension: no gr_text value', center && center.textValue === undefined, center?.textValue);

	// render smoke test — must not crash on any of the 5 dimension types or
	// circle/arc/textbox.
	const painter = new BoardPainter();
	let threw = false;
	try { painter.buildFromModel(board); } catch (e) { threw = true; console.error(e); }
	check('render: whole api_kitchen_sink board does not throw', !threw);

	// round-trip.
	const reText = serializeBoard(board);
	const board2 = parseBoard(reText);
	check('round-trip: circles preserved', board2.drawings.filter(g => g instanceof BoardShape && g.shapeKind === BoardShapeType.CIRCLE).length === 3);
	check('round-trip: arcs preserved', board2.drawings.filter(g => g instanceof BoardShape && g.shapeKind === BoardShapeType.ARC).length === 2);
	check('round-trip: text_box preserved', board2.drawings.filter(g => g instanceof BoardTextBox).length === 1);
	const dims2 = board2.drawings.filter(g => g instanceof BoardDimension);
	check('round-trip: dimension count preserved', dims2.length === 6, dims2.length);
	for (const t of ['aligned', 'orthogonal', 'leader', 'center', 'radial']) {
		check(`round-trip: dimension type "${ t }" preserved`, dims2.some(d => d.dimType === t));
	}
	const leader2 = dims2.find(d => d.dimType === 'leader');
	check('round-trip: leader override_value preserved', leader2?.format?.overrideText === 'Leader', leader2?.format);
	const tb2 = board2.drawings.filter(g => g instanceof BoardTextBox)[0];
	check('round-trip: text_box justify preserved', tb2 && tb2.vJustify === -1 && tb2.hJustify === 0,
		tb2 ? { hJustify: tb2.hJustify, vJustify: tb2.vJustify } : 'none');
	const gt2 = board2.drawings.filter(g => g.constructor?.name === 'BoardText').find(t => t.value === 'Text!');
	check('round-trip: gr_text justify+mirror preserved', gt2 && gt2.hJustify === -1 && gt2.vJustify === 1 && gt2.mirrored === true,
		gt2 ? { hJustify: gt2.hJustify, vJustify: gt2.vJustify, mirrored: gt2.mirrored } : 'none');
}

console.log(failures === 0 ? '\nALL CHECKS PASSED' : `\n${ failures } CHECK(S) FAILED`);
process.exit(failures === 0 ? 0 : 1);
