#!/usr/bin/env node
/**
 * parity-check.mjs — quick fuzzy file-level parity check between real
 * KiCad's C++ source (apps/kicad/) and this repo's TS port
 * (shared/kicad-model/src/...).
 *
 * NOT a semantic/correctness check — just "does a plausibly-named TS file
 * exist for this C++ file", via case-insensitive, underscore-insensitive,
 * synonym-aware token overlap. Meant to give a quick "what's been touched
 * vs never looked at" view, not a verdict on completeness. Extend the
 * SYNONYMS table / EXCLUDE_CPP pattern / GROUPS list as real mismatches or
 * noise show up — this is meant to be iterated on, not exhaustive on day 1.
 *
 * Usage:
 *   node shared/kicad-model/tools/parity-check.mjs
 *   node shared/kicad-model/tools/parity-check.mjs --group pcb-model
 *   node shared/kicad-model/tools/parity-check.mjs --show-excluded
 *   node shared/kicad-model/tools/parity-check.mjs --show-unmatched-ts
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const args = process.argv.slice(2);
const groupFilter = args.includes('--group') ? args[args.indexOf('--group') + 1] : null;
const showExcluded = args.includes('--show-excluded');
const showUnmatchedTs = args.includes('--show-unmatched-ts');

// --- config: which real-KiCad folders map to which ported folders --------
// Non-recursive by default (KiCad's own subfolders like `dialogs/`, `tools/`,
// `widgets/` are UI/tooling, out of scope for a domain-model port) — pass
// `recursive: true` on an entry to walk subdirectories too.
const GROUPS = [
	{
		id: 'pcb-model',
		label: 'PCB domain model (pcbnew/*.h,cpp -> kicad-model/src/pcb)',
		cppDirs: [{ dir: 'apps/kicad/pcbnew', recursive: false }],
		tsDirs: ['shared/kicad-model/src/pcb'],
	},
	{
		id: 'pcb-io',
		label: 'PCB file IO (pcbnew/pcb_io/kicad_sexpr -> kicad-model/src/pcb)',
		cppDirs: [{ dir: 'apps/kicad/pcbnew/pcb_io/kicad_sexpr', recursive: false }],
		tsDirs: ['shared/kicad-model/src/pcb'],
	},
	{
		id: 'sch-model',
		label: 'Schematic domain model (eeschema/*.h,cpp -> kicad-model/src/schematic)',
		cppDirs: [{ dir: 'apps/kicad/eeschema', recursive: false }],
		tsDirs: ['shared/kicad-model/src/schematic'],
	},
	{
		id: 'sch-io',
		label: 'Schematic file IO (eeschema/sch_io/kicad_sexpr -> kicad-model/src/schematic)',
		cppDirs: [{ dir: 'apps/kicad/eeschema/sch_io/kicad_sexpr', recursive: false }],
		tsDirs: ['shared/kicad-model/src/schematic'],
	},
];

// Filenames matching this (case-insensitive, no extension) are almost always
// wxWidgets UI/tooling (frames, dialogs, panels, wizards) rather than the
// domain model kicad-model actually ports — excluded from the "backlog"
// list so it stays a short, useful list instead of hundreds of irrelevant
// UI classes. Tune freely; re-run with --show-excluded to sanity-check it.
const EXCLUDE_CPP = /(^dialog_|_dialog$|frame$|_frame_|panel$|_panel_|wizard|viewer|_pane$|pane_|chooser|_tool$|tool_|preview|_settings$|settings_|_helpers?$|helpers?_|_utils$|utils_|_mgr$|mgr_|handler|_job$|job_|download|clipboard|collector|_grid$|grid_|editor|explorer|inspector|_report$|report_|statistics|reconciler|synchroniz|_adapter$|_id$|^invoke_|plugin$|_plugin_|import_job|rescue)/i;

// --- naming-scheme bridge: KiCad's PCB_SHAPE vs this repo's BoardShape,
// etc. Small and deliberately conservative — extend as real mismatches
// surface (that's the "later extend" the parity check is for). Note: no
// entry here maps to '' (deleting a token outright) — even "noise" words
// like io/kicad/sexpr are kept as low-weight tokens (see LOW_SIGNAL_WEIGHT
// below) rather than erased, so e.g. "sch_io" and bare "schematic" don't
// collapse into the same, now-indistinguishable, single token.
const SYNONYMS = {
	pcb: 'board', fp: 'footprint',
	// this port sometimes spells KiCad's "sch_" prefix out in full
	// (SchematicItem/SchematicSymbol/SchematicSheet/SchematicScreen/
	// SchematicBuilder/SchematicSerializer) and sometimes keeps it short
	// (SchPin/SchShape/SchText/SchGroup/...) — fold both to one token so
	// file-name matching doesn't care which the port picked.
	schematic: 'sch',
};

// Exact 1:1 pairs the token/synonym matching structurally can't derive —
// e.g. KiCad's read/write split lives in *_parser.{h,cpp} (read) vs the
// plain *_kicad_sexpr.{h,cpp} (write, no lexical hint of "serializer" at
// all) rather than a name overlap token matching could ever bridge. Keep
// this table small and only add a pair once you've actually confirmed the
// correspondence — it's a hint list, not a guess generator.
const MANUAL_OVERRIDES = {
	pcb_io_kicad_sexpr: 'BoardSerializer',
	pcb_io_kicad_sexpr_parser: 'BoardBuilder',
	sch_io_kicad_sexpr: 'SchematicSerializer',
	sch_io_kicad_sexpr_parser: 'SchematicBuilder',
};

function splitWords(basename) {
	return basename
		.replace(/\.(h|hpp|hh|cpp|cc|cxx|ts|tsx)$/i, '')
		.replace(/([a-z0-9])([A-Z])/g, '$1_$2')
		.toLowerCase()
		.split(/[_\-]+/)
		.filter(Boolean);
}

function canonicalTokens(basename) {
	return splitWords(basename).map(w => (w in SYNONYMS ? SYNONYMS[w] : w)).filter(Boolean);
}

// Domain-prefix words (pcb/board/sch/fp) and very generic nouns (item) carry
// almost no distinguishing signal WITHIN a single group — nearly every file
// on both sides has one, so counting them at full weight makes an unrelated
// pair like "sch_field" / "SchColor" (sharing only "sch") score as a 0.5
// "fuzzy match", which is noise, not a lead. Down-weighted, not dropped
// entirely, so a file whose ONLY token is "board"/"item" still matches
// "Board"/"...Item" at a normalized score of 1.0 (weights cancel in the
// ratio) rather than silently disappearing.
const LOW_SIGNAL_WEIGHT = {
	pcb: 0.1, board: 0.1, sch: 0.1, fp: 0.1, item: 0.3,
	io: 0.2, kicad: 0.15, sexpr: 0.2, base: 0.3, eda: 0.2, t: 0.1,
};
const tokenWeight = t => LOW_SIGNAL_WEIGHT[t] ?? 1;

function overlapScore(aTokens, bTokens) {
	if (aTokens.length === 0 || bTokens.length === 0) return 0;
	const bSet = new Set(bTokens);
	const aWeight = aTokens.reduce((sum, t) => sum + tokenWeight(t), 0);
	const bWeight = bTokens.reduce((sum, t) => sum + tokenWeight(t), 0);
	let overlapWeight = 0;
	for (const t of new Set(aTokens)) if (bSet.has(t)) overlapWeight += tokenWeight(t);
	return overlapWeight / Math.max(aWeight, bWeight);
}

// KiCad's snake_case sometimes keeps a multi-word concept as one token
// ("tablecell", "textbox") while this port's PascalCase always splits it back
// ("Table"+"Cell", "Text"+"Box") — a plain token-set overlap then sees no
// match at all. Try every single-adjacent-pair merge of the (typically
// over-split) TS side and keep whichever merge scores best; this only
// changes minds that were otherwise headed for a low score, never displaces
// a genuinely better match (see bestOverlapScore's caller).
function mergeVariants(tokens) {
	const variants = [tokens];
	for (let i = 0; i < tokens.length - 1; i++) {
		variants.push([...tokens.slice(0, i), tokens[i] + tokens[i + 1], ...tokens.slice(i + 2)]);
	}
	return variants;
}

function bestOverlapScore(cppTokens, tsTokens) {
	let best = 0;
	for (const variant of mergeVariants(tsTokens)) best = Math.max(best, overlapScore(cppTokens, variant));
	return best;
}

function listFiles(dir, recursive, exts) {
	const abs = path.join(REPO_ROOT, dir);
	if (!fs.existsSync(abs)) return [];
	const out = [];
	const walk = d => {
		for (const entry of fs.readdirSync(d, { withFileTypes: true })) {
			const full = path.join(d, entry.name);
			if (entry.isDirectory()) { if (recursive) walk(full); continue; }
			if (exts.includes(path.extname(entry.name).toLowerCase())) out.push(full);
		}
	};
	walk(abs);
	return out;
}

// Dedupe C++ .h/.cpp pairs into one "source unit" per basename (KiCad
// convention: pcb_shape.h + pcb_shape.cpp are one logical class).
function cppSourceUnits(cppDirs) {
	const seen = new Map(); // basename (no ext) -> { basename, exts: Set, excluded }
	for (const { dir, recursive } of cppDirs) {
		for (const f of listFiles(dir, recursive, ['.h', '.hpp', '.cpp', '.cc'])) {
			const base = path.basename(f).replace(/\.(h|hpp|cpp|cc)$/i, '');
			const ext = path.extname(f).toLowerCase();
			if (!seen.has(base)) seen.set(base, { basename: base, exts: new Set(), excluded: EXCLUDE_CPP.test(base) });
			seen.get(base).exts.add(ext);
		}
	}
	return [...seen.values()].sort((a, b) => a.basename.localeCompare(b.basename));
}

function tsSourceUnits(tsDirs) {
	const out = [];
	for (const dir of tsDirs) {
		for (const f of listFiles(dir, false, ['.ts', '.tsx'])) {
			out.push(path.basename(f).replace(/\.tsx?$/i, ''));
		}
	}
	return [...new Set(out)].sort();
}

const EXACT_THRESHOLD = 0.999;
const FUZZY_THRESHOLD = 0.4;

function classify(cppUnit, tsUnits) {
	const override = MANUAL_OVERRIDES[cppUnit.basename];
	if (override && tsUnits.includes(override)) return { ts: override, score: 1, tier: 'EXACT (manual)' };
	const cppTokens = canonicalTokens(cppUnit.basename);
	let best = { ts: null, score: 0 };
	for (const ts of tsUnits) {
		const score = bestOverlapScore(cppTokens, canonicalTokens(ts));
		if (score > best.score) best = { ts, score };
	}
	const tier = best.score >= EXACT_THRESHOLD ? 'EXACT' : best.score >= FUZZY_THRESHOLD ? 'FUZZY' : 'NONE';
	return { ...best, tier };
}

let totalExact = 0, totalFuzzy = 0, totalNone = 0, totalExcluded = 0;
const allMatchedTs = new Set();

for (const group of GROUPS) {
	if (groupFilter && group.id !== groupFilter) continue;
	const cppUnits = cppSourceUnits(group.cppDirs);
	const tsUnits = tsSourceUnits(group.tsDirs);
	const included = cppUnits.filter(u => !u.excluded);
	const excluded = cppUnits.filter(u => u.excluded);

	console.log(`\n=== ${ group.label } ===`);
	console.log(`  ${ cppUnits.length } C++ source units (${ excluded.length } excluded as UI/tooling, ${ included.length } in scope) vs ${ tsUnits.length } TS files`);

	const exact = [], fuzzy = [], none = [];
	for (const unit of included) {
		const result = classify(unit, tsUnits);
		if (result.tier.startsWith('EXACT')) { exact.push({ unit, result }); allMatchedTs.add(result.ts); }
		else if (result.tier === 'FUZZY') { fuzzy.push({ unit, result }); allMatchedTs.add(result.ts); }
		else none.push({ unit, result });
	}
	totalExact += exact.length; totalFuzzy += fuzzy.length; totalNone += none.length; totalExcluded += excluded.length;

	if (exact.length) {
		console.log(`\n  PORTED (exact name match, ${ exact.length }):`);
		for (const { unit, result } of exact) console.log(`    ${ unit.basename.padEnd(38) } -> ${ result.ts }.ts`);
	}
	if (fuzzy.length) {
		console.log(`\n  POSSIBLY PORTED (fuzzy match, needs eyeballing, ${ fuzzy.length }):`);
		for (const { unit, result } of fuzzy) console.log(`    ${ unit.basename.padEnd(38) } ~> ${ result.ts }.ts  (score ${ result.score.toFixed(2) })`);
	}
	if (none.length) {
		console.log(`\n  NOT PORTED / NO MATCH (${ none.length }):`);
		for (const { unit } of none) console.log(`    ${ unit.basename }`);
	}
	if (showExcluded && excluded.length) {
		console.log(`\n  EXCLUDED as UI/tooling (${ excluded.length }):`);
		for (const u of excluded) console.log(`    ${ u.basename }`);
	}
	if (showUnmatchedTs) {
		const unmatchedTs = tsUnits.filter(ts => !allMatchedTs.has(ts));
		if (unmatchedTs.length) {
			console.log(`\n  TS files with no C++ name match in this group (helpers/infra, or renamed beyond SYNONYMS, ${ unmatchedTs.length }):`);
			for (const ts of unmatchedTs) console.log(`    ${ ts }.ts`);
		}
	}
}

console.log(`\n=== TOTAL ===`);
console.log(`  exact: ${ totalExact }   fuzzy: ${ totalFuzzy }   no match: ${ totalNone }   excluded: ${ totalExcluded }`);
console.log(`  (fuzzy + exact = "ported or attempted"; no-match = backlog candidates, but re-check EXCLUDE_CPP/SYNONYMS before trusting the count)`);
