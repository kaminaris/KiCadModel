// Verification: footprint-body graphics (fp_line/fp_rect/fp_circle/fp_arc/
// fp_poly/fp_text) — previously entirely unparsed (Footprint.drawings was
// always []), silently dropping every footprint's silkscreen/fab/courtyard
// artwork on save. Checks parsing, geometry sanity, and serialize/reparse
// round-trip. Run from the monorepo root with:
//   npx tsx --tsconfig apps/KiOnline/tsconfig.json shared/kicad-model/tests/fp-graphics-verify.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseBoard } from '@kicad-model/src/pcb/io';
import { BoardSerializer } from '@kicad-model/src/pcb/BoardSerializer';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
let failures = 0;
function check(label, cond, detail) {
	if (cond) console.log(`OK   ${ label }`);
	else { console.error(`FAIL ${ label }${ detail !== undefined ? ' -- ' + detail : '' }`); failures++; }
}

// --- line/rect/circle/text on a real, large multi-footprint board ---------
const file1 = path.join(ROOT, 'apps/kicad/demos/jetson-agx-thor-baseboard/jetson-agx-thor-baseboard.kicad_pcb');
const board = parseBoard(fs.readFileSync(file1, 'utf8'));

let totalDrawings = 0;
const kindCounts = {};
for (const fp of board.footprints) {
	totalDrawings += fp.drawings.length;
	for (const g of fp.drawings) kindCounts[g.kind] = (kindCounts[g.kind] ?? 0) + 1;
}
console.log('footprints:', board.footprints.length, 'total fp.drawings:', totalDrawings, kindCounts);
check('at least one footprint parsed', board.footprints.length > 0, board.footprints.length);
check('fp.drawings populated (not silently empty)', totalDrawings > 0, totalDrawings);
check('fp_line parsed', (kindCounts.line ?? 0) > 0, kindCounts.line);
check('fp_circle parsed', (kindCounts.circle ?? 0) > 0, kindCounts.circle);
check('fp_arc parsed', (kindCounts.arc ?? 0) > 0, kindCounts.arc);
check('fp_text parsed', (kindCounts.text ?? 0) > 0, kindCounts.text);

const fpWithCircle = board.footprints.find(fp => fp.drawings.some(g => g.kind === 'circle'));
const circle = fpWithCircle?.drawings.find(g => g.kind === 'circle');
if (circle) {
	const radiusMm = circle.radius / 1e6;
	check('circle radius plausible (0.01-10mm)', radiusMm > 0.01 && radiusMm < 10, radiusMm);
}

const fpWithArc = board.footprints.find(fp => fp.drawings.some(g => g.kind === 'arc'));
const arc = fpWithArc?.drawings.find(g => g.kind === 'arc');
if (arc) {
	const notCollinear = !(arc.start.x === arc.mid.x && arc.mid.x === arc.end.x) || !(arc.start.y === arc.mid.y && arc.mid.y === arc.end.y);
	check('arc start/mid/end distinct (not degenerate)', notCollinear);
}

// Round-trip: serialize -> reparse -> compare counts + one circle/arc/text exactly.
const serializer = new BoardSerializer();
const reText = serializer.serialize(board);
const board2 = parseBoard(reText);
let totalDrawings2 = 0;
const kindCounts2 = {};
for (const fp of board2.footprints) {
	totalDrawings2 += fp.drawings.length;
	for (const g of fp.drawings) kindCounts2[g.kind] = (kindCounts2[g.kind] ?? 0) + 1;
}
check('round-trip: same total drawing count', totalDrawings2 === totalDrawings, `${ totalDrawings } -> ${ totalDrawings2 }`);
check('round-trip: same per-kind counts', JSON.stringify(kindCounts) === JSON.stringify(kindCounts2), `${ JSON.stringify(kindCounts) } vs ${ JSON.stringify(kindCounts2) }`);

if (circle) {
	const fpWithCircle2 = board2.footprints.find(fp => fp.uuid.asString() === fpWithCircle.uuid.asString());
	const circle2 = fpWithCircle2?.drawings.find(g => g.kind === 'circle');
	check('round-trip: circle radius preserved', circle2 && Math.abs(circle2.radius - circle.radius) < 10, `${ circle.radius } vs ${ circle2?.radius }`);
}
if (arc) {
	const fpWithArc2 = board2.footprints.find(fp => fp.uuid.asString() === fpWithArc.uuid.asString());
	const arc2 = fpWithArc2?.drawings.find(g => g.kind === 'arc');
	check('round-trip: arc mid preserved', arc2 && Math.abs(arc2.mid.x - arc.mid.x) < 10 && Math.abs(arc2.mid.y - arc.mid.y) < 10, `${ JSON.stringify(arc.mid) } vs ${ JSON.stringify(arc2?.mid) }`);
}

const fpWithText = board.footprints.find(fp => fp.drawings.some(g => g.kind === 'text' && g.text));
const text1 = fpWithText?.drawings.find(g => g.kind === 'text' && g.text);
if (text1) {
	const fpWithText2 = board2.footprints.find(fp => fp.uuid.asString() === fpWithText.uuid.asString());
	const text2 = fpWithText2?.drawings.find(g => g.kind === 'text' && g.text === text1.text);
	check('round-trip: fp_text value preserved', !!text2, text1.text);
	if (text2) check('round-trip: fp_text layer preserved', text2.layer === text1.layer, `${ text1.layer } vs ${ text2.layer }`);
}

console.log(failures === 0 ? '\nALL CHECKS PASSED' : `\n${ failures } CHECK(S) FAILED`);
process.exit(failures === 0 ? 0 : 1);
