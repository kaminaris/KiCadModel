// Verification: critical BoardBuilder position/reference/width/uuid parsing
// fixes found while porting board-level graphics/text/dimensions (2026-08-24).
// Before this fix, EVERY footprint/pad/track/field position, footprint
// reference/value, track width, and item uuid was silently wrong across the
// whole PCB model — all because several `(at)/(start)/(end)/(width)/
// (property)/(uuid)` reads used raw `.attributes[N]` after kicad-io's typed
// element classes had already cleared that array into `.x`/`.y`/`.value`/
// `.propertyName`/`.uuid`. Run from the monorepo root with:
//   npx tsx --tsconfig apps/KiOnline/tsconfig.json shared/kicad-model/tests/pcb-position-reference-verify.mjs
import fs from 'node:fs';
import { parseBoard } from '@kicad-model/src/pcb/io';
import { iuToMM, pcbIuScale } from '@kicad-model/src/core/IuScale';

const MM = v => ({ x: iuToMM(pcbIuScale, v.x), y: iuToMM(pcbIuScale, v.y) });
let failures = 0;
function check(label, cond, detail) {
	if (cond) console.log(`OK   ${ label }`);
	else { console.error(`FAIL ${ label }${ detail ? ' -- ' + detail : '' }`); failures++; }
}

const file = 'C:/Projects/Personal/GigaMicroEPCV2/GigaMicroEPCV2.kicad_pcb';
const text = fs.readFileSync(file, 'utf8');
const board = parseBoard(text);

check('footprints: 257', board.footprints.length === 257, board.footprints.length);
check('pads: 955', board.getPads().length === 955, board.getPads().length);

const refs = board.footprints.map(f => f.getReference()).filter(Boolean);
check('footprint references populated (was: all "")', refs.length === board.footprints.length, `${ refs.length }/${ board.footprints.length }`);

const fpPositions = board.footprints.map(f => MM(f.getPosition()));
const nonZeroFp = fpPositions.filter(p => p.x !== 0 || p.y !== 0).length;
check('footprint positions not all zero (was: all at origin)', nonZeroFp > board.footprints.length * 0.9, `${ nonZeroFp }/${ board.footprints.length }`);

let padZero = 0, padNonZero = 0;
for (const fp of board.footprints) for (const p of fp.pads) { const m = MM(p.pos0); if (m.x === 0 && m.y === 0) padZero++; else padNonZero++; }
check('pad local positions not all zero (was: all stacked at 0,0)', padNonZero > 0, `zero=${ padZero } nonzero=${ padNonZero }`);

const widths = board.tracks.slice(0, 50).map(t => t.getWidth());
check('track widths non-zero (was: all 0mm)', widths.every(w => w > 0), widths.slice(0, 5));

const degenerate = board.tracks.filter(t => t.start.x === t.end.x && t.start.y === t.end.y).length;
check('few/no degenerate (start===end) tracks (was: all degenerate)', degenerate < board.tracks.length * 0.05, `${ degenerate }/${ board.tracks.length }`);

check('zone outlines have real points (already correct via typed getPolygon())', board.zones[0]?.outline.length > 2, board.zones[0]?.outline.length);

// uuid stability: re-parsing the same file must yield the same uuids (was:
// random per parse, since (uuid ...) was silently unread).
const board2 = parseBoard(text);
const uuidsMatch = board.footprints.every((f, i) => f.uuid.asString() === board2.footprints[i].uuid.asString());
check('footprint uuids stable across re-parse (was: random every time)', uuidsMatch);
const trackUuidsMatch = board.tracks.slice(0, 50).every((t, i) => t.uuid.asString() === board2.tracks[i].uuid.asString());
check('track uuids stable across re-parse', trackUuidsMatch);

console.log(failures === 0 ? '\nALL CHECKS PASSED' : `\n${ failures } CHECK(S) FAILED`);
process.exit(failures === 0 ? 0 : 1);
