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
	// footprint body (nested at depth 2, sibling to that footprint's own
	// fp_line/fp_circle/fp_text). Footprint-body graphics (fp_line/fp_rect/
	// fp_circle/fp_arc/fp_poly/fp_curve/fp_text/fp_text_box, and by
	// extension a footprint-embedded dimension) aren't ported to the model
	// yet — same pre-existing, already-documented gap as Board.ts's own
	// "Graphics/texts/dimensions aren't full model items yet" note — out of
	// scope for this (root/board-level) pass.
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
}

console.log(failures === 0 ? '\nALL CHECKS PASSED' : `\n${ failures } CHECK(S) FAILED`);
process.exit(failures === 0 ? 0 : 1);
