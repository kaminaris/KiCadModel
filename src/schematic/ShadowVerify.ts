/*
 * KiOnline-only migration-verification adapter code.
 *
 * Nothing in this file ports real KiCad logic. Real KiCad has no concept
 * of shadow-verifying two parallel document representations against each
 * other — it never had two competing internal representations (an AST and
 * a typed domain model) to reconcile in the first place. This file exists
 * purely to support the KiOnline-specific AST-to-model migration
 * (apps/KiOnline/ModelMigrationPlan.md's Phase 4): replaying an
 * already-completed AST edit against a freshly-parsed model via SCH_COMMIT
 * and comparing the results, to prove the model pipeline produces the same
 * outcome as the real edit before any gesture is allowed to depend on the
 * model as its source of truth.
 *
 * Deliberately kept separate from ported-from-real-KiCad code
 * (SchematicBuilder, SchematicSerializer, SchCommit's Add/Remove/Modify
 * semantics, and the gesture-math extractions inside
 * shared/kicad-render/KicadRenderSession.ts, e.g. applySymbolOriginDelta,
 * computeAndApplyAnnotations) so a reader can tell at a glance which code
 * is a translation of real KiCad C++ and which is a KiOnline-only
 * migration tool with no upstream equivalent.
 */
import { parseSchematic, serializeSchematic } from './sch_io';
import { SchematicSymbol } from './SchematicSymbol';
import { SCH_COMMIT } from './SchCommit';

export type FieldOp =
	| { kind: 'set'; name: string; value: string }
	| { kind: 'delete'; name: string };

export interface FieldVerifyResult {
	/** False if the symbol couldn't be resolved by uuid in the fresh parse
	 *  at all — `ok`/`roundTripOk`/`fields` are meaningless in that case. */
	found: boolean;
	/** True if every op applied without error and the resulting field set
	 *  matches expectations structurally (i.e. the apply pass itself didn't
	 *  throw) — callers compare `fields` against their own expected values
	 *  for the actual pass/fail judgement, since the op vocabulary here is
	 *  generic and this function doesn't know what the caller expects. */
	ok: boolean;
	/** True if the same fields are still present with the same values after
	 *  a serialize -> reparse round trip. */
	roundTripOk: boolean;
	/** Every field's current text, keyed by field name, after applying
	 *  `ops` — read back directly off the model symbol, not off the
	 *  round-tripped copy (that's what `roundTripOk` checks separately). */
	fields: Record<string, string>;
}

/**
 * Replays a sequence of field set/delete operations against the ONE
 * symbol identified by `uuid`, in a freshly-parsed `Schematic` model built
 * from `preEditText` — independent of and never affecting whatever real
 * edit already ran against the live AST. Used by bulk, multi-sheet
 * dialogs (starting with SymbolFieldsTable.ts) that touch symbols
 * `KicadRenderSession` has no live knowledge of, since those sheets exist
 * only as `KicadSchematic` AST objects elsewhere in the project tree —
 * `preEditText` here is whatever the CALLER captured for that symbol's own
 * sheet (e.g. `sheet.rootElement.write()`), not `session.getSchematicText()`.
 *
 * `set` applies via `SchematicSymbol.setProperty()`; `delete` has no
 * direct model equivalent (matching real KiCad's own `WithProperties.
 * deleteProperty()`, which the model doesn't port either) — filtering
 * `symbol.fields` directly is the correct KiOnline-side stand-in, same
 * "duck-type around a missing accessor" pattern used elsewhere in this
 * migration (e.g. `getProperties().find(...)` standing in for the AST's
 * `getPropertyByName()`).
 */
export function verifySymbolFieldOpsAgainstModel(preEditText: string, uuid: string, ops: FieldOp[]): FieldVerifyResult {
	const empty: FieldVerifyResult = { found: false, ok: false, roundTripOk: false, fields: {} };
	const model = parseSchematic(preEditText);
	const screen = model.allScreens()[0];
	if (!screen) {
		return empty;
	}
	const symbol = screen.getItemByUuid(uuid);
	if (!(symbol instanceof SchematicSymbol)) {
		return empty;
	}

	let ok = true;
	try {
		const commit = new SCH_COMMIT('Bulk field edit');
		commit.Modify(symbol);
		for (const op of ops) {
			if (op.kind === 'set') {
				symbol.setProperty(op.name, op.value);
			}
			else {
				symbol.fields = symbol.fields.filter(f => f.getName() !== op.name);
			}
		}
		commit.Push(screen);
	}
	catch {
		ok = false;
	}

	const fields: Record<string, string> = {};
	for (const f of symbol.getProperties()) {
		fields[f.getName()] = f.getText();
	}

	let roundTripOk = false;
	try {
		const text2 = serializeSchematic(model);
		const item2 = parseSchematic(text2).allScreens()[0]?.getItemByUuid(uuid);
		if (item2 instanceof SchematicSymbol) {
			const fields2: Record<string, string> = {};
			for (const f of item2.getProperties()) {
				fields2[f.getName()] = f.getText();
			}
			roundTripOk = JSON.stringify(fields2) === JSON.stringify(fields);
		}
	}
	catch {
		// leave roundTripOk false
	}

	return { found: true, ok, roundTripOk, fields };
}
