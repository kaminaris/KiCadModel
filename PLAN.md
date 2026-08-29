# KiCad-Parity Model Migration — Progress Plan

**Goal:** replace the "S-expr AST as working data" (`kicad-io`) with a typed,
unit-normalized, indexed domain model shaped like KiCad's `BOARD` / `EDA_ITEM`
world. The file format becomes one IO boundary; rendering, connectivity,
ratsnest, routing, and editing all operate on the model.

This is the living tracker for the migration. Each phase is a checklist; mark
items `[x]` as they are closed, and keep the "Verify" bullets honest (they are
the acceptance criteria).

Package: `shared/kicad-model` (new `@kicad-model` alias). `kicad-io` is kept as
the S-expr parser/grammar layer only. `kicad-render` is refit to consume the
model; its output (`LayeredBoardScene` / `PaintedItem`) must stay identical so
the canvas/renderer layer is untouched.

---

## Phase 0 — Shared foundation (`src/core`)

Port the spine of `EDA_ITEM` + `schIUScale` from `apps/kicad`.

- [ ] `IuScale` — nanometer IU with mm⇄iu conversions (`schIUScale` parity). All stored lengths are IU.
- [ ] `KicadUuid` — 128-bit UUID incl. the generation/epoch component KiCad embeds (`KIID`); parse/format; `toString` used as the uuid cache key.
- [ ] `EdaItem` base — `type: KicadT`, `uuid`, `parent`, `GetBoundingBox()`, `GetPosition()/SetPosition()`, `Flip()/Move()/Rotate()`, `Serialize()/Deserialize()` (plain-object now, protobuf-shaped), `Format()`/`Parse()` stubs.
- [ ] `KicadT` enum — port `KICAD_T` (PCB_FOOTPRINT_T, PCB_PAD_T, PCB_TRACK_T, PCB_VIA_T, PCB_ZONE_T, PCB_SHAPE_T, PCB_TEXT_T, PCB_GROUP_T, …).
- [ ] Layer model — port `layer_ids.h` constants + `LSET`: F.Cu=0, B.Cu=2, mask/silk/paste/fab ids, aliases, user layers.
- [ ] Geometry — reuse `kicad-render` `Vec2`/`Matrix3`/`PaintedShape` (no new geometry lib).

**Verify:**
- [ ] Unit tests: IU conversions, uuid, bbox, transforms; strict `tsc`.

## Phase 1 — PCB document model (`src/pcb`)

Port the `BOARD` containment from `pcbnew/board.h`.

- [ ] `Board` — typed containers: `footprints: Footprint[]`, `tracks: Track[]`, `vias: Via[]`, `zones: Zone[]`, `drawings: GraphicShape[]`/`BoardText[]`, `groups`, `markers`, `constraints`; `netInfo: NetInfoList`; `designSettings: BoardDesignSettings`; `itemById: Map<uuid, EdaItem>`; `paper`/`titleBlock`; `getFootprints()`, `getPads()` (collect from footprints), `getTracks()`, `getBoundingBox()`.
- [ ] `Footprint` — owns `pads: Pad[]`, `fields: FpField[]`, `drawings`, `reference`/`value`, `courtyardPoly`, `orientation`, `layer` (F.Cu/B.Cu).
- [ ] `Pad` (`BoardConnectedItem`) — padstack (shape/size/drill/layers/offset per `PADSTACK`), `netCode`, `GetPosition()` incl. footprint offset, `padNumber`.
- [ ] `Track`/`Via` (`BoardConnectedItem`) — `start/end`, `width`, `layer`, `netCode`; via has `drill`, padstack, `netCode`.
- [ ] `Zone` (`BoardConnectedItem`) — outline `pts`, layers, settings (hatch, pad-connection, clearance, islands), `filledPolygons` cache.
- [ ] `NetInfoList`/`NetInfoItem` — net code → name + connected-item back-references (KiCad parity).
- [ ] `BoardDesignSettings` — layer definitions (id/name/type/user-name from `LAYER` + `LSET`), stackup, board thickness.

Strong containment like KiCad (Board owns footprints; footprint owns pads). No
`element: any` anywhere.

**Verify:**
- [ ] Headless loader builds a `Board` from `C:\Projects\Personal\GigaMicroEPCV2\GigaMicroEPCV2.kicad_pcb`.
- [ ] Counts/fields match a `kicad-io` tree walk (same pads/tracks/zones/nets).
- [ ] Positions equal in mm after IU round-trip.

## Phase 2 — IO plugins (builders + serializer)

Port `pcbnew/pcb_io_kicad_sexpr` semantics.

- [ ] `BoardBuilder` — `KicadElement` AST → `Board`. Keeps `repairLegacyMalformedZoneText`, version quirks, units, defaults, layer aliases, net-code assignment order (file order like KiCad), group refs, generators.
- [ ] `BoardSerializer` — `Board → S-expr` text, porting `Format()` rules (field order, quoting, mm output, version tag) so saved files stay KiCad-loadable.
- [ ] `BoardLoader` — thin wrapper (`parseBoardText` → `BoardBuilder`); the single entry point the app uses. `kicad-io`'s parser stays as tokenizer/grammar only.
- [ ] Wire `@kicad-model` alias into `apps/KiOnline/vite.config.ts`, `apps/KiOnline/tsconfig.json`, and `shared/kicad-render/tsconfig.json`.

**Verify:**
- [ ] Round-trip `file → Board → s-expr → Board` byte-stable on `GigaMicroEPCV2.kicad_pcb` and the demo boards.
- [ ] Saved output opens in real KiCad (spot-check once).

## Phase 3 — Refit consumers on the model

- [ ] `BoardPainter.build(board)` — AST walk → model walk; **output identical** (`LayeredBoardScene`/`PaintedItem` unchanged). Drops `element: any` guards, per-accessor unit math, and net string/id re-derivation (uses `pad.netCode`/`netInfo`).
- [ ] `BoardCopperGraph` / ratsnest / `buildTrackChainGraph` — feed from `board` + `netInfo` instead of painted-scene netId heuristics; reuse the verified connectivity logic as-is.
- [ ] Hit-testing, selection, property dialogs (`BoardPropertiesController`, `ZonePropertiesDialog`, …) — read/write the model.
- [ ] **Editing** — replace `SessionController.syncLiveTextIntoProjectTree` (the `new KicadParser().parse(liveText)` round-trip) with direct model mutation; save calls `BoardSerializer` once.

**Verify:**
- [ ] Golden-diff rendered board scenes vs current painter on demo + GigaMicro boards.
- [ ] Ratsnest/connectivity equivalence tests still green.
- [ ] Perf no-regression (GigaMicro benchmark: `buildCopperGraph`, ratsnest, track-graph).

## Phase 4 — Editing model + incremental connectivity

- [ ] `BoardCommit` — KiCad `BOARD_COMMIT` port: staged add/remove/change, apply/revert, undo stack.
- [ ] Incremental connectivity — port the dirty-item model from `connectivity/connectivity_algo.cpp` (CN_ITEM/CN_CLUSTER/CN_ANCHOR + `connectivity_rtree.h`) on the model; no full `buildCopperGraph` rebuild per edit.
- [ ] UUID index (`itemById`) maintained incrementally for selection/undo/clipboard.

**Verify:**
- [ ] Undo/redo round-trips.
- [ ] Drag/edit perf on GigaMicro: no full-graph rebuild on commit.
- [ ] Ratsnest correct after edits.

## Phase 5 (later) — Schematic model

Same pattern on the eeschema side: `Schematic` → root `Sheet` → `Screen` (owns
flat `SchItem` list), `Symbol` instance + `LibSymbol` definition,
`SheetPath`/`SheetList`, `ConnectionGraph`, `SCH_RTREE`, `SCH_IO`
builders/serializer; then refit `SchematicPainter`/`SchematicExtractor`/
`SheetTree` and editing. Out of scope for now (tracked here for visibility).

- [ ] `Schematic` / root `Sheet` / `Screen` (contains `SchItem[]`)
- [ ] `Symbol` instance + `LibSymbol` definition
- [ ] `SheetPath` / `SheetList` / `ConnectionGraph` / `SCH_RTREE`
- [ ] Builders + serializer (eeschema side)
- [ ] Refit `SchematicPainter` / `SchematicExtractor` / `SheetTree` / editing

### Phase 5 detail (ported to `src/schematic` + `src/symbol`)

Foundation / spine
- [ ] `SchematicItem` (SCH_ITEM base: type, uuid, pos, flags, parent; abstract bbox/move/rotate/flip) + `SCH_ITEM` subclasses list
- [ ] `SchText`/`SchField` (SCH_TEXT/SCH_FIELD: text, font/size, pos, attrs, layers) incl. field ids 0.. (Reference/Value/Footprint/Datasheet)
- [ ] `SchLine`/`SchShape` (line/rect/circle/arc/poly/shape union) — SCH_LINE/SCH_SHAPE/SCH_BUS..._ENTRY
- [ ] `SchPin` (SCH_PIN: pos, length, orientation, number/name, electrical type, pin function) + pin map on symbol
- [ ] `SchematicSymbol` (SCH_SYMBOL: instance (SchSymbol) + lib id + unit + field/pin overrides + property snapshot)
- [ ] `SchematicSheet` / `SchematicSheetPin` (SCH_SHEET/SCH_SHEET_PIN: size, pos, fields, pins, screen ref, hierarchical)
- [ ] `SchematicScreen` (SCH_SCREEN: owns flat SchItem list, sheet/bus/pin maps, titleblock/paper)
- [ ] `Schematic` (SCHEMATIC: root sheet, sheet list, symbol instance maps root/non-root, connection graph handle)

Symbol library
- [ ] `LibSymbol` (LIB_SYMBOL: name, unit/size, pins, fields, shapes, derived-from/power/duplicate flags) + `LibSymbolTable` lookups
- [ ] `SymbolPin` reuse + `SchPin` bridge; power/duplicate pin resolution, derived symbol inheritance

IO
- [ ] `SchematicBuilder` (KicadElement AST → Schematic: root `(symbol ...)`, `(sheet ...)`, sheets/instances, page/settings)
- [ ] `SchematicSerializer` (Schematic → S-expr, KiCad file shape) + `sch_io.ts` (parse/serialize)
- [ ] `LibSymbolBuilder`/`LibSymbolSerializer` (`(symbol lib_symbol_name (in_bom yes) ...)`, pins via `(pin ...)`, fields)
- [ ] Wire `@kicad-model` schematic exports into the barrel

Refit consumers
- [x] `SchematicPainter.build(schematic)` from the model — done as `buildSchematicFromModel()`, standalone-verified (see Phase 5 progress notes below); **not called by the live app** (see the Conventions note above).
- [x] `SchematicExtractor`/`SchematicNetlist`/`SchematicConnectionGraph` from model netlist — done (`ModelSchematicNetlist.ts`), standalone-verified; also not wired into the live app's netlist/ERC UI (unconfirmed whether that UI exists yet — not investigated).
- [ ] **`SheetTree`/editing on the model — genuinely not started, no reference pattern exists (PCB hasn't done its equivalent either).** Investigated 2026-08-24 (see chat/agent report from that session for full detail): the live "sheet navigator" is `apps/KiOnline/src/ui/HierarchyPanel.ts` (reads `KicadSchematic`/AST, not `SheetList.ts` — that's dead code, 0 callers). Editing goes through ~60 `KicadRenderSession.ts` methods that mutate `rootElement` (`KicadElement` AST) directly, funneled through `pushUndoSnapshot()`/`commitAstMutation()` (`shared/kicad-render/state.ts`, `pipeline.ts`); undo/redo is a full text-reparse snapshot mechanism (`state.ts:42-76`), not incremental. `SessionController.syncLiveTextIntoProjectTree` (`apps/KiOnline/src/app/SessionController.ts:818`) still AST-reparses at save for both board and schematic. Recommended smallest-first-step (not yet started, awaiting a design decision from the user on how to reconcile the 3 redundant document holders): a read-only "shadow render" — call `buildSchematicFromModel` alongside the AST `build()` in `KicadRenderSession.loadSchematicText()` (~L4726/L4740) and diff/log the two scenes without changing what's painted, to validate model parity against every real project the app opens (not just hand-picked demo files) with zero risk to editing/save. Only after that's clean would editing conversion start, and undo/redo (already isolated) is a better first editing target than any individual gesture.

Verify
- [ ] Load a `.kicad_sch` (root + stored symbols + separate libs) into a typed `Schematic`
- [ ] Round-trip `sch → S-expr → sch` on a demo sheet; symbol pin/field/instance state preserved
- [ ] Painter/netlist output equals the AST path on the demo sheet

---

## Conventions

- **"Verified" in this file means standalone/unit-level** (a `.mjs` script under
  `shared/kicad-model/tests/` or an ad-hoc script run and reported but not
  committed) **unless a line explicitly says "wired into the live app" or
  names a call site in `apps/KiOnline/src` or `shared/kicad-render/
  KicadRenderSession.ts`.** Confirmed by investigation (2026-08-24): NEITHER
  side has actually been wired live yet, despite `BoardCommit`/`SchCommit`
  and `BoardPainter.buildFromModel`/`SchematicPainter.buildSchematicFromModel`
  all being implemented and standalone-verified. The live app still holds
  the board/schematic as a `KicadElement` AST in three redundant places
  (`ActiveDocument`/`AppState`'s cached text, `KicadRenderSession.
  schematicRoot`/`boardRoot`, `ProjectContext`'s `KicadSchematic`/board
  project tree), and ~60 edit-gesture methods in `KicadRenderSession.ts`
  mutate that AST directly; `buildSchematicFromModel`/`buildFromModel` are
  never called from the running app, only from test scripts. There is no
  existing "PCB already did the live refit, mirror it for schematics"
  pattern — both sides need this work done from scratch. See the Phase 3 /
  Phase 5 "Editing" line notes below before starting on it.
- File format is **one serialization of the model**, never the model itself.
- `kicad-io` parser is kept as the grammar front-end; the AST becomes a
  transient input to the builders, not the app's working data.
- Strong containment and ownership (KiCad parity). No loose `any` element refs.
- Every phase is verified against `GigaMicroEPCV2.kicad_pcb` plus the
  existing ratsnest/connectivity test suite.

---

## Progress

<!-- Mark [x] as phases close. -->
- [x] Phase 0 — Shared foundation (IuScale, Vec2i/Box2i, KicadUuid, KicadT/layers/flags, EdaItem) — ported to `src/core`
- [x] Phase 1 — PCB document model (Board, BoardConnectedItem, Footprint, Pad/Padstack, Track/Via, Zone, NetInfo, LayerSet, DesignSettings, TransformTrs) — ported to `src/pcb`
- [x] Phase 2 — `BoardBuilder` (KicadElement AST → Board) — **verified against `GigaMicroEPCV2.kicad_pcb`**: 955 pads / 4131 segments / 1560 vias / 6 copper layers exact; net resolution works; builds in ~160ms
- [x] Phase 2 — `BoardSerializer` (Board → S-expr) + `parseBoard`/`serializeBoard` (`pcb/io.ts`) — **verified round-trip**: file → Board → text → Board preserves pads 955, tracks 4131, vias 1560, zones 64, nets 149, AND filled polygons 52 exactly
- [ ] Phase 2 — write a file on disk and confirm it opens in real KiCad (spot-check)
- [x] Phase 3 — painter-compat accessor layer on model: `Pad`/`Track`/`Via`/`Zone`/`Footprint` now expose the kicad-io-style mm accessors, `getLayer()` returns a name string; **`BoardPainter.buildFromModel(board)` verified** — it builds a `LayeredBoardScene` (tracks/vias/zones/footprint-pads + zone fills) straight from a model `Board`: GigaMicro → 10,622 items, 81 zone fills, 6 copper layers in ~420ms. Graphics/texts/dimensions aren't full model items yet (AST path still renders those).
- [x] Phase 3 — connectivity over the model: `buildKiCadRatsnest(buildFromModel(board))` runs the ported CN_CONNECTIVITY/ratnest over a model-backed scene (works, produced 20 airwires on GigaMicro). NOTE: the first full build over ~18k items is ~40-54s (single-threaded searchConnections, 15.9M visitor calls on the dense board) — an accepted one-time/load cost, addressed by the incremental controller below.
- [x] Phase 4 — incremental connectivity: **`connectivity/BoardConnectivity.ts`** holds a persistent `CONNECTIVITY_DATA` over the model board and exposes `rebuild(scene)` + `notifyChanged(item)` / `notifyRemoved(item)` which re-run `Update`+`RecalculateRatsnest` (CN_CONNECTIVITY_ALGO dirty-net search — only the edited net's items). **Verified on GigaMicro**: full rebuild 54.4s vs incremental edit **331ms (164× faster)** with **airwire parity 20=20**. Editing/commit-undo still to follow.
- [x] Phase 4 — editing/commit/undo: **`pcb/BoardCommit.ts`** — a port of KiCad's `board_commit.{h,cpp}` over kicad-model items: `Add/Remove/Modify` (Modify captures a pre-edit clone snapshot, **must be called before mutation**), `Push(board)` applies to the Board containers + item index and returns an undo item; `applyUndo`/`applyRedo`/`Revert` round-trip. Sink (`ConnectivitySink`) wires into `BoardConnectivity` for incremental ratsnest refresh. **Verified**: ADD/MODIFY/REMOVE + undo/redo all 18/18 on GigaMicro; end-to-end move-track edit (BOARD_COMMIT + BoardConnectivity sink) = **~0.5s incremental** vs 54-87s full build, airwire parity preserved.

### PCB mechanical porting pass (board-level graphics/text/dimensions, 2026-08-24)

- [x] **Critical `BoardBuilder.ts` position/reference/uuid/width bugs found and fixed** — same root cause class as the schematic-side sweep (a kicad-io typed element clears `.attributes` into a named field during `afterParse()`; code reading `.attributes[N]` directly got silently-wrong values forever). Confirmed **every one of these was broken across the WHOLE PCB model, for every board**, not edge cases:
  - `KicadElementAt` clears into `.x`/`.y`/`.rotation` → **every footprint position, every pad's local position, every fp field position, every track start/end** read as `(0, 0)`. Empirically confirmed on GigaMicroEPCV2.kicad_pcb before the fix: all 257 footprints and all 955 pads sat exactly at the origin; all 4131 tracks were zero-length (start === end).
  - `KicadElementWidth` (a `KicadElementNumeric`) clears into `.value` → **every track's width read as 0mm** (955... actually 4131 segments, all zero-width — invisible/degenerate copper).
  - `KicadElementProperty` clears into `.propertyName`/`.propertyValue` → **every footprint field (Reference, Value, Footprint, Datasheet, custom) was silently dropped**, never added to `fp.fields` — `Footprint.getReference()`/`getValue()` returned `''` for every footprint on every board.
  - `KicadElementUUID` clears into `.uuid` (same bug as the schematic-side `stringValue()` fix) → every item's uuid was a fresh random one per parse, not the file's real one.
  - `KicadElementThickness` clears into `.value` → footprint field font stroke thickness silently ignored (used the class default instead).
  - Added a shared `xyOf()`/`childRaw()`/`childStr()` helper pair and fixed every call site (`uuidOf`, `applyAtToTransform`, `applyAtToTarget`, `applyStartEnd`, `buildField`, `buildPad`'s `at` read). Zone outline parsing was independently confirmed already-correct (goes through `KicadElementZone.getPolygon()`, a real typed accessor, not a raw-attribute fallback).
  - **Verified on GigaMicroEPCV2.kicad_pcb** (committed `shared/kicad-model/tests/pcb-position-reference-verify.mjs`): 257 footprints / 955 pads, all references now populate (`C68`, `L1`, `D17`, …), footprint/pad positions no longer collapse to the origin, all sampled track widths non-zero, uuids stable across re-parse. `BoardPainter.buildFromModel(board)`'s scene bounding box went from degenerate (everything stacked at 0,0) to a sane **210×157mm**, matching the real board.
- [x] **`BoardPainter.buildFromModel` footprint-drawing crash fixed**: the model's `Footprint.findChildrenByClass()` was a stub that unconditionally returned `this.pads` regardless of the requested class — correct by accident for the ONE call site that wants pads, but crashed (`line.getStartEnd is not a function`) the instant a real footprint's body-graphics lookup (`findChildrenByClass(getFpLineClass())` etc.) got back pads pretending to be lines. Fixed by having the painter prefer `footprint.getPads()` directly (a real accessor) and making `findChildrenByClass()` return `[]` (footprint-body graphics genuinely aren't modeled yet, so empty is honest, not a lie). **This was blocking `buildFromModel` from ever completing on any real board with footprints** — confirms the earlier "10,622 items... verified" PLAN.md claim was from before this code path was exercised end-to-end, or from a footprint-free/synthetic test.
- [x] **`BoardShape`** (PCB_SHAPE_T: `gr_line`/`gr_rect`/`gr_circle`/`gr_arc`/`gr_poly`/`gr_curve`) — geometry per shape kind confirmed against kicad-io's own element classes rather than assumed from the schematic side, which differs: **CIRCLE is `(center)/(end)` — a point ON the circle, not a scalar radius**; ARC is `(start)/(mid)/(end)`; fill is a bare `(fill yes|no|hatch|reverse_hatch|cross_hatch)` attribute, never schematic's nested `(fill (type ...))` form (confirmed via kicad-io's `WithGrShapeFillNet` doc comment). Parse/serialize/dispatch added.
- [x] **`BoardText`** (PCB_TEXT_T: `gr_text`) and **`BoardTextBox`** (PCB_TEXTBOX_T: `gr_text_box`, a `(start)/(end)` rectangle — NOT schematic's `(at)/(size)` form) — parse/serialize/dispatch added, incl. knockout/border/bold/italic.
- [x] **`BoardDimension`** (PCB_DIMENSION_T: aligned/orthogonal/leader/center/radial) — `format`/`style` sub-blocks ported as flat fields mirroring kicad-io's `KicadElementDimensionFormat`/`Style` exactly, including their real per-field defaults (e.g. an absent `units` index falls through to `'automatic'`, NOT index 0/`'inch'`; `keep_text_aligned` absent means `false` when the style block itself is present, `true` only when the whole block is missing — got this wrong on the first pass, fixed after re-reading kicad-io's own default-fallback chain). `format` is correctly omitted entirely for a `center` dimension, matching the real file. `leader_length` (radial-only) and `text_frame` (leader-only) kept as simple pass-through fields since kicad-io itself has no typed accessor for either.
  **Verified on 2 real files** (committed `shared/kicad-model/tests/pcb-graphics-dimensions-verify.mjs`): GigaMicroEPCV2.kicad_pcb (202 gr_line / 15 gr_rect / 16 gr_poly / 110 root-level dimensions — 17 aligned + 93 orthogonal; 3 more dimensions exist but are embedded INSIDE a footprint body, out of scope, see below) and `apps/kicad/qa/data/pcbnew/api_kitchen_sink.kicad_pcb` (3 circle / 2 arc / 1 text_box / 6 dimensions covering all 5 types incl. leader's `override_value` and radial's `leader_length`) — both parse, render (no crash), and round-trip byte-stable on every field checked.
  Also fixed a real **round-trip-breaking bug in `BoardSerializer`'s `quoted()` helper**: it never escaped embedded quotes/backslashes, so any footprint field text containing a literal `"` (e.g. a Description like `2.5" header`) truncated the S-expr string early and spilled the remainder as extra bare attributes — confirmed via a real GigaMicroEPCV2.kicad_pcb footprint that crashed `KicadElementProperty.afterParse()` on re-parse before this fix.
- [x] ~~Still not ported (footprint-body graphics)~~ — stale, closed earlier this session (`fp_line`/`fp_rect`/`fp_circle`/`fp_arc`/`fp_poly`/`fp_text` parse+serialize+model-render all done; see the fp-graphics entries above). `fp_curve` (4-point Bezier, new `FpGraphic` 'bezier' kind) closed too — same `pts` grammar as `fp_poly`, and rendering was nearly free: `BoardPainter.buildCurve()` already takes a `footprintMatrix` param and needs exactly the accessors `wrapFpGraphicForPaint()` already implements for 'poly' (`getPoints`/`getLayer`/`getStroke`/`getUuid`), so this was a duck-typed reuse, not new render code. Verified on `jetson-agx-thor-baseboard.kicad_pcb`: 18 `fp_curve`s parsed, round-trip exact. `fp_text_box` closed too — new `FpGraphic` 'textbox' kind (same `PCB_TEXTBOX` grammar as `gr_text_box`/`BoardTextBox`, just footprint-local and flattened into the union instead of an `EdaItem`), parse+serialize wired in `BoardBuilder.buildFootprintGraphic()`/`BoardSerializer.writeFootprintGraphic()`; model render not wired (same deferred-rendering treatment as the rest of `FpGraphic`'s newer kinds). Mechanical port, no real fixture found to verify against.
- [x] **`fp_text_box` model rendering + a real justify bug found and fixed across 3 classes** — closed the model-render gap flagged when `fp_text_box` parse/serialize was added: `wrapFpGraphicForPaint()` got a `'textbox'` branch (AST-shaped shim for `buildPcbTextBox()`, incl. a `findFirstChildByName('angle'|'margins')` stub since that builder reads those two fields the AST way, not via a typed accessor) and `BoardPainter.buildFootprint()` now dispatches `FpGraphic.kind === 'textbox'` to it. **While wiring `getAnchorPoint()` for this, found the real bug**: `BoardTextBox.hJustify`/`vJustify` (board-root `gr_text_box`) and `BoardText.hJustify`/`vJustify`/`mirrored` (`gr_text`) all had the fields declared and painter-compat accessors already reading them, but `BoardBuilder` never actually parsed a `(justify ...)` child into them anywhere — every text box and every standalone text silently rendered center-justified/non-mirrored regardless of the file, on both the board-root AND (for the new `fp_text_box` support) footprint-local paths. Added a shared `applyJustify()` helper (same `KicadElementJustify.afterParse()`-clears-into-`.horizontal`/`.vertical`/`.mirrored` gotcha pattern found repeatedly all session) and wired it into `buildGraphicTextBox`, `buildGraphicText`, and the new `fp_text_box` branch; added matching `justifyTokens()` serialization. **Verified** against `api_kitchen_sink.kicad_pcb`'s real `(justify top)` (text_box, vertical-only) and `(justify left bottom mirror)` (gr_text, all 3 tokens) — both parse correctly and round-trip exactly (extended `pcb-graphics-dimensions-verify.mjs`). `fp_text_box` rendering itself has no real fixture to verify against (none found with `fp_text_box`), consistent with its parse/serialize entry above.
- [x] **`PCB_TABLE` model rendering (board-root AND a newly-discovered footprint-embedded case)** — closed the render gap deliberately deferred when `PCB_TABLE`/`PCB_TABLECELL` parse/serialize was added, via an AST-shaped shim (`wrapBoardTableForPaint`/`wrapBoardTableCellForPaint` in `BoardPainter.ts`) exposing `findFirstChildByName`/`findChildrenByName` over the model class so the EXISTING `buildTable()`/`buildPcbTextBox()` builders (already used for the AST path, including AST footprint-nested tables) are reused completely unchanged — no border/separator/span layout math was re-derived, only its AST-read surface was shimmed, which is what made this lower-risk than the original "buildTable() is unusually dense" deferral reasoning implied. Wired board-root `PCB_TABLE_T=11` into the model-item dispatch switch (previously only 5/9/10/17 were handled) and a new `Footprint.tables: BoardTable[]` field for footprint-nested ones. **While building this, found a real, previously-undiscovered parse gap**: `BoardBuilder.buildFootprint()`'s child loop never had a `case 'table':` at all — footprint-embedded tables were silently dropped entirely (same bug class as the footprint-nested-group and footprint-embedded-dimension gaps found earlier this session), confirmed via `apps/kicad/qa/data/pcbnew/embedded_table_rotated_legacy_v10.kicad_pcb` (a real KiCad test fixture literally named for this exact feature — 5 footprint-embedded tables). **Second finding that determined the design**: unlike a footprint-embedded dimension (board-absolute), a footprint-embedded table stores FOOTPRINT-LOCAL coordinates (confirmed: cell points sit at small part-local offsets like `-4 6`, same magnitude as that footprint's own `fp_line` siblings) — a per-part reference table is meant to move/rotate with the part, unlike a mechanical measurement. `buildTable()` already accepted a `footprintMatrix` param for exactly this (built for the AST path's footprint-nested tables), so the model path reuses it identically. `buildTable()`/`buildTableCell()`'s (root-level, pre-existing) never parsed `(justify ...)` on cells either — same gap as `gr_text`/`gr_text_box` above, fixed alongside since I was already touching table cell parsing (`applyJustify` wired into both root and footprint-nested `buildTableCell`). **Verified** on `embedded_table_rotated_legacy_v10.kicad_pcb` (new `pcb-table-embedded-verify.mjs`): all 5 footprint-embedded tables parse (2 columns, 4 cells, footprint-local coords, cell justify), render (border paint items produced, and — the specific regression a wrong local/absolute assumption would cause, matching the file's own "_rotated_" name — paint item positions land at the ROTATED FOOTPRINT'S world position, not stuck at the local origin), and round-trip exactly; board-root `PCB_TABLE_T` dispatch smoke-tested by re-parenting a real parsed table to the board root (no real root-level `.kicad_pcb` table fixture found).
- [x] **Footprint-embedded `dimension`** — closed (user-flagged as important, given full parse+serialize+render, not just parse+serialize like the other deferred fp-graphic kinds). New `Footprint.dimensions: BoardDimension[]` (reuses the existing `BoardDimension` class directly, parented to the footprint, rather than a new `FpGraphic` union variant — real KiCad's `parseDIMENSION()` is the literal same function for both root and footprint-embedded, confirmed in `pcb_io_kicad_sexpr_parser.cpp`). **Critical finding that changed the design mid-implementation**: unlike every other fp graphic (`fp_line`/`fp_circle`/etc, stored footprint-local), a real file stores a footprint-embedded dimension's `pts` in ABSOLUTE BOARD coordinates (confirmed against `GigaMicroEPCV2.kicad_pcb`: the dimension's points sit at board-scale mm like `154.5, 151.5` while that same footprint's own `fp_line` sits at small part-local offsets near `0,0`) — a mechanical measurement isn't meaningful in a rotate/mirror-relative local frame. First implementation wrongly assumed footprint-local storage and pre-transformed points through the footprint matrix before calling `buildDimension()`; caught by inspecting the raw file before writing the render wiring, not by the render itself (the bug would have silently mis-positioned every footprint-embedded dimension by re-applying a transform that had already been baked into the stored coordinates). Fixed by removing the transform entirely — `BoardPainter.buildFootprint()` now calls the existing `buildDimension(dim)` directly on each `Footprint.dimensions` entry, identical to the board-root call site. **Verified** on `GigaMicroEPCV2.kicad_pcb` (extended `pcb-graphics-dimensions-verify.mjs`): all 3 footprint-embedded dimensions parse (orthogonal type, absolute board-scale points), render (paint items land at the real board position, not the origin — the specific regression the wrong-transform bug would have caused), and round-trip exactly. **Also surfaced a pre-existing AST-path gap while fixing the regression this caused in `fp-graphics-render-verify.mjs`**: that test's ast-vs-model item-count parity check started failing (`User.4: ast=62 model=68`) the moment this feature rendered — root cause traced to `BoardPainter.build()`'s AST path collecting board-level dimensions via `board.rootElement.findChildrenByClass(...)`, which kicad-io implements as a SHALLOW `this.children.filter(...)`, not recursive, so it has never picked up a `(dimension ...)` nested inside a `(footprint ...)` block — the AST path has silently never rendered footprint-embedded dimensions either, a pre-existing limitation unrelated to this session's work. The model path is now the more-correct one; the test was updated to exclude the known extra items (footprint-dimension paint items) from the parity comparison rather than the feature being removed to fake parity with a real AST bug.
- [x] **`PCB_GROUP`** (root-level) — same grammar as the schematic side's `SchGroup` (shared kicad-io `KicadElementGroup` class). New `BoardGroup extends BoardItem`, parsed in `BoardBuilder.buildGroup()` (added to `board.drawings`, same container `gr_*`/dimension items already use — `Board.groups` exists but nothing populates it, a separate pre-existing dead field), serialized in `BoardSerializer.writeGroup()`. **Verified** on `cm5_minima/CM5_MINIMA_3.kicad_pcb`: 4 groups, member-uuid counts correct, round-trips exactly.
  - **Found, not closed**: a real, DIFFERENT case — a `(group ...)` nested INSIDE a `(footprint ...)` block (grouping the footprint's own sub-items), confirmed in `jetson-agx-thor-baseboard.kicad_pcb` (3 instances). `BoardBuilder.buildFootprint()`'s own child loop doesn't handle `case 'group'` at all, so these are still silently dropped on save — same bug class, different parse site, not fixed this pass.
- [x] **`gr_ellipse`/`gr_ellipse_arc`** — extended `BoardShape`/`BoardShapeType` (ELLIPSE=6/ELLIPSE_ARC=7) with `ellipseCenter`/`ellipseMajorRadius`/`ellipseMinorRadius`/`ellipseRotationDeg`/`ellipseStartAngleDeg`/`ellipseEndAngleDeg`, matching real KiCad's `SHAPE_T::ELLIPSE`/`ELLIPSE_ARC` (confirmed both unify into the same `PCB_SHAPE` class in `pcb_io_kicad_sexpr(_parser).cpp`, same unification pattern this codebase already uses). Parse+serialize wired in `BoardBuilder.buildGraphicShapeItem()`/`BoardSerializer.writeGraphicShape()`. Model rendering not wired (mirrors `AST buildEllipse()`'s existing field names, so cheap later). Mechanical port per project-wide pacing instruction — not verified against a real fixture (none found with `gr_ellipse`).
- [x] **`gr_vector`/`gr_bbox` + custom pad shape primitives (`PAD_SHAPE::CUSTOM`)** — these are proxy-tagged `SEGMENT`/`RECTANGLE` `PCB_SHAPE`s that only appear inside a pad's `(primitives ...)` block (confirmed via `pcb_io_kicad_sexpr(_parser).cpp` — `gr_vector`≡thermal-spoke direction marker, `gr_bbox`≡custom-pad number-box, both `IsProxyItem()`). Added `BoardShape.isProxyItem`, `Padstack.primitives: BoardShape[]`/`customShapeInZoneOpt`/`customAnchorShape`, refactored `buildGraphicShape` into a reusable `buildGraphicShapeItem(parent, el)` core so pad primitives and board-root shapes share one parser. Wired pad `(options (clearance ..)(anchor ..))` + `(primitives ...)` parse/serialize in `BoardBuilder.buildPad()`/`BoardSerializer.writePadOptionsAndPrimitives()`. Found and fixed in passing: `Pad.clone()`/`Padstack` had **no clone method at all** — every footprint duplicate silently reset every pad's shape/size/layers/drill back to defaults (real pre-existing bug, unrelated to this feature, found while adding `primitives` to the clone path). Mechanical port, not verified against a real fixture (custom pad shapes confirmed present in `apps/kicad/qa/data/pcbnew/test_starved_thermal.kicad_pcb` but not round-tripped this pass).
- [x] **`PCB_TABLE`/`PCB_TABLECELL`** — new `BoardTable`/`BoardTableCell` (`shared/kicad-model/src/pcb/BoardTable.ts`), same grammar as the schematic side's `SchTable`/`SchTableCell` (column_count/border/separators/column_widths/row_heights/cells) plus a board `(layer ...)`; cells are `PCB_TEXTBOX`-shaped (`start`/`end`, not `at`/`size` like schematic cells) — `BoardTableCell extends BoardTextBox` (gave `BoardTextBox`'s constructor an optional `type` param so the cell can tag itself `PCB_TABLECELL_T` instead of `PCB_TEXTBOX_T`). Parse+serialize here; model rendering closed in a later pass (see the `PCB_TABLE model rendering` entry further down). Mechanical port, not verified against a real fixture at the time of this entry.

- [ ] Phase 5 — Schematic model (later)

### Phase 5 progress (this pass; model foundation loaded + verified)

- [x] Foundation: `src/schematic/` — `SchematicItem` base (SCH_ITEM spine: layer/unit/bodyStyle/pos/bbox), `SchText`/`SchField` (SCH_TEXT/SCH_FIELD + TextAttrs), `SchPin` (SCH_PIN), `SchShape`/`SchLine` (SCH_SHAPE/LINE), `LibSymbol` (LIB_SYMBOL), `SchematicSymbol` (SCH_SYMBOL + instances), `SchematicSheet`/`SchematicSheetPin` (SCH_SHEET(+PIN)), `SchematicScreen` (SCH_SCREEN), `Schematic` (SCHEMATIC root), `SheetPath`; schematic enums in `types.ts`; named `SCH_*` `KicadT` exports added.
- [x] IO note: `sch_io.parseSchematic(text)` + `SchematicBuilder` (AST→model) — **verified loading real `.kicad_sch`**: GigaMicro project + AnalogIsolation → **39 lib symbols, 129 placed symbols, 414 resolved pins, 13 sheets**; placed symbol references/units/instance-paths resolve (e.g. `power:+5V` → `#PWR036`, `Device:C` → `C27`).
- [x] Connection items: `SchWire`/`SchBus` (SCH_LINE by layer), `SchBusEntry`, `SchLabel`/`SchGlobalLabel`/`SchHierLabel`/`SchDirectiveLabel`, `SchJunction`, `SchNoConnect`; `SchLayerId` aligned with KiCad's real `SCH_LAYER_ID`. **Verified loading 4 sheets**: 159 wires, 30 junctions, 4 no-connects, 97 global labels, 392 total items.
- [x] IO serializer: **`SchematicSerializer` + `serializeSchematic`** — emits KiCad S-expr for the modeled surface (lib symbols w/ pins+fields+drawings, placed symbols w/ lib_id/at/unit/instances + fields, wires, junctions, no-connects, labels). **Verified round-trip** across 3 real sheets: symbols/wires MATCH (14→14 & 7→7, 4→4 & 5→5, 13→13 & 17→17); global labels, fields, libSymbols preserved; re-parsed symbols resolve lib pins + instance refs.
- [x] **SCH_COMMIT (schematic editing/undo)**: `src/schematic/SchCommit.ts` — port of eeschema/sch_commit over kicad-model items (`Add/Remove/Modify` with pre-edit clone snapshots, `Push(screen)` applies to the flat item list, `applyUndo`/`applyRedo`/`Revert` round-trip). Added `clone()` to `SchWire`/`SchLabelBase`/`SchJunction`/`SchNoConnect`/`SchText`/`SchematicSheet`/`SchShape`. **Verified on Connectors.kicad_sch**: ADD wire (wires 7→8; undo→7; redo→8), MODIFY symbol move (undo restores, redo reapplies), REMOVE label (undone). Exported via barrel.
- [x] **SheetList / SheetPath + item index**: `src/schematic/SheetList.ts` — port of SCH_SHEET_LIST: flattens the hierarchy from the virtual root (skipping it, walking children recursively), each `SheetPathSegment` carries a `screen` ref; `resolveItem` (uuid → item + sheet path), `fillItemMap` (uuid→item across all sheets), `isModified`/`clearModifyStatus`, `getSheetPathByKIIDPath`. **Verified on the whole GigaMicro project**: 19 flattened paths matching 19 sheets with correct nesting (root > DriverSocketPhase2 > FetPair…); `resolveItem` finds a mid-level item (pathDepth 2); `fillItemMap` indexes 2054 unique uuids.
- [x] **SCH_RTREE (spatial/type index)**: `src/schematic/SchRtree.ts` — port of eeschema/sch_rtree.h over model items. Flat index (KiCad's dynamic R-tree; schematic scale is small so iteration results are identical, unsorted by design) exposing the EE_RTREE API: `insert/remove/clear/contains/size/empty`, `OfType(type)`, `Overlapping(rect/point)`, `forEach/all/update`, plus `buildScreenRtree(screen)` helper. Uses each item's `getBoundingBox()` (IU). **Verified on Connectors.kicad_sch**: indexes 53/53; OfType reproduces 14 symbols / 7 wires / 30 global labels; `Overlapping(bbox)` returns hits incl. the queried symbol; contains/remove/re-insert/update round-trip.
- [x] **Connection-graph refit (SchematicConnectionGraph/SchematicExtractor from the model)**: verified the model path fully supplies it — `buildSchematicNetlistFromModel(typed Schematic)` feeds the render `buildSchematicNetlist` (wire merging, label/global-label/hierarchical coupling, net naming) with pins transformed to world coordinates via the placed-symbol transform. **Verified on the whole GigaMicro project**: 365 comps / 51 nets / 342 wired, including cross-sheet global-label-coupled nets (`ESP IO9`, `MOS_TEMP`, `V SENSE`, `VGlH`, `SH+`, `+12V`, `GND`, `PWR_FLAG`) — the model IS the connection-graph source now. **Correction (below, textbox/image/bus pass)**: the 51-nets figure was itself measured against a `parseLabel` bug (empty local-label text); after the fix the real count is **44 nets** — comps (365) and wired (342) unchanged, and all the cross-sheet net names listed above still resolve correctly.
- [x] **`SchTextBox`/`SchImage` (textbox/image load+render) + bus verification (resolved)**: ported `src/schematic/SchTextBox.ts` (SCH_TEXTBOX: size/margins/stroke/fill incl. color overrides, font, justify) and `src/schematic/SchImage.ts` (SCH_BITMAP: decoded base64 payload + scale, local PNG/GIF/JPEG header reader for its model-level bbox estimate — painter still computes the pixel-accurate rect). Wired into `SchematicBuilder`(`text_box`/`image` parsing), `SchematicSerializer` (`writeTextBox`/`writeImage`, byte-stable base64 re-encoding), the barrel, and `SchematicPainter.buildSchematicFromModel` (new `SCH_TEXTBOX_T`/`SCH_BITMAP_T` dispatch cases; `buildSchTextBox` extended with a model-only `getSize()`/`getMargins()`/`getFillColorOverride()`/`getStrokeColorOverride()` fallback that only engages when the AST-shaped child lookup is absent, so the AST path's own resolution is untouched). None of the 16 KiOnline project sheets use `text_box`/`image`, so verified against real upstream KiCad files instead: `apps/kicad/demos/vme-wren/front-panel-io.kicad_sch` (1 text_box, exact text/size/fill-color match) and `apps/kicad/demos/jetson-agx-thor-baseboard/csi.kicad_sch` (2 images, decoded PNG payload + scale correct) — both round-trip (parse→serialize→parse) byte-identical on the image payload and mm-identical on the text box.
  Also fixed **`SchBusEntry`** (bus stub) parsing, which was silently broken: it was reading `(pts ...)` (wires/buses) instead of the `(at)/(size)` shape bus entries actually use, so every bus entry loaded at `(0,0)`; added `getSize()`, a proper `SCH_BUS_WIRE_ENTRY_T` type (was defaulting to `SCH_SHAPE_T`, so it had no model-path dispatch case), `writeBusEntry` in the serializer (previously dropped entirely on save), and the `buildSchematicFromModel` dispatch case. **Verified**: `front-panel-io.kicad_sch` (34 bus wires / 32 bus entries, correct positions incl. negative/reverse-diagonal `size`, round-trips) and the QA fixture `apps/kicad/qa/data/eeschema/netlists/bus_entries/bus_entries.kicad_sch` (3 bus / 7 wire / 2 bus_entry, exact).
  **Two pre-existing bugs surfaced by testing against real files with content these checks exercise for the first time** (both fixed, not just this task's new code): (1) `stringValue()`'s `(uuid ...)` lookup never checked `KicadElementUUID`'s `.uuid` field (only `.value`/`.data`), so every parsed item across the whole builder — labels, junctions, wires, sheets, and now textbox/image/bus-entry — silently got a fresh random uuid instead of the file's real one; harmless for in-memory identity but broke uuid-stable round-tripping. (2) `parseLabel`'s label-text read (`child.attributes?.[0]?.value`) didn't account for `KicadElementLabel`/`KicadElementText` (and now `KicadElementTextBox`) moving their text into `.value` and clearing `attributes` — so plain local (net-name) `label`/`text` items always loaded with **empty text**. This was invisible to prior item-count-only verification (global/hierarchical labels use a different, unaffected element class) but is real: GigaMicro's local labels (`VSW`/`VGuL`/`VGuH`/`VGlL`/`VGlH`/`PGN`, 4× each) drive same-name net merging, so the whole-project netlist count changes from the previously-reported **51 nets to 44** after the fix — confirmed correct by checking the now-merged nets have the right multi-pin membership (e.g. `VSW` 39 pins, `VGuH` 12 pins) and that comps (365) and wired (342) are unchanged. Also fixed a `buildLocalLabel` crash (`label.findFirstChildByClass is not a function`) on the model path — it had no AST/model duck-typed fallback (unlike every other builder here), just never hit before because no previously-tested project sheet had a plain `label` item.
- [x] **Text layer + Symbols delta (resolved)**: the earlier `Text`=64 / `Symbols`=63-vs-60 delta was an **AST-path layer-routing artifact**, not a missing model item — none of the project `.kicad_sch` have root free-standing `text`/`schematic_text` items, and the model renders the correct **visible** field texts (5/symbol). Added free-standing `SchText` loading (`text`/`schematic_text` → `SchText`) + mm accessors + a `buildSchText` `Text`-layer branch. **Verified stable** across 3 sheets: Connectors 271 items, HardwareProtection 56, GigaMicroEPCV2 426 (Symbols/Pins/Graphics/Wires/Labels all present), no regression.
- [x] **Symbol rendering in the painter** (done): added `LibSymbolAdapter` (`buildModelLibSymbols` — per-unit sub-symbol proxies with `findChildrenByClass`/`deconstructSymbolName`/text & pin adapters) + mm accessors on `SchematicSymbol`/`SchPin`/`SchShape`. **Verified against the AST path on Connectors.kicad_sch**: exact parity on Graphics(14=14), Junctions, Labels, NoConnects, Pins(54=54), Wires; near-parity overall **271 vs 264** items (model emits field texts under `Symbols`; free-standing `SchText` `Text`-layer deferred). Requires `registerDefaultKicadClasses()` (same as the AST `build()`).
- [x] Netlist on the model: **`shared/kicad-render/connectivity/ModelSchematicNetlist.ts` — `buildSchematicNetlistFromModel(schematic)`** — walks the typed Schematic (IU→mm), transforms symbol pins to world via the instance transform, yields power flags, and feeds the render's driver-based net naming. **Verified on 3 real sheets**: Connectors (14 comps / 6 nets / `+5V`,`GND`,`SERVO`,`USBD-`,`USBD+`), HardwareProtection (4/4 all wired), AnalogIsolation (55 comps / 22 nets / 46 wired). Model path resolves nets where the AST path returns 0.
- [x] Recursive sub-sheet loading: `parseSchematic(text, { sourceLoader })` resolves `(sheet ...)` sub-files recursively via the `Sheetfile`/`Sheetfilename` field. **Verified**: GigaMicro root → 19 flat sheets (root + 18 descendants), 365 symbols, 1012 wires across the tree; **whole-project netlist = 365 comps / 51 nets / 342 wired in ~100ms** (`+12V`, `+3.3V`, `GND`, `SERVO`, `USBD-`, …).
- [x] Painter on the model: **`SchematicPainter.buildSchematicFromModel(schematic)`** reuses the painter's per-element builders driven from model items (added mm compat accessors `getPoints/getStroke/getOrigin/getName/getFont/getAnchorPoint/getUuid` on `SchWire`/`SchJunction`/`SchNoConnect`/`SchLabelBase`). **Verified on Connectors.kicad_sch**: wires 7, junction 1, no-connect 1, labels 60 (30/30 global labels build items), dangling 36 → 105 items / 5 layers / 39 hit-testable. Symbol bodies deferred (next).

### Phase 5 progress (mechanical porting pass — sheets, root shapes, rule areas, netclass flags, pin fixes)

- [x] **Sheet boxes (`SCH_SHEET`) now render+serialize on the model path**: `SchematicSheet`/`SchematicSheetPin` gained `getOrigin()`/`getSize()`/`getUuid()`/`getProperties()` mm-compat accessors and a `rotationDeg` field; `SchematicPainter.buildSheet()`/`extractSheetRef()` got narrow AST/model fallbacks (same pattern as `buildLocalLabel`); added a `SCH_SHEET_T` dispatch case + `writeSheet()` in the serializer. **Verified on `apps/kicad/qa/data/eeschema/api_kitchen_sink.kicad_sch`**: 1 sheet, name/file/3-fields/size/pins all correct, renders, round-trips.
- [x] **Standalone root-level graphics (`SCH_SHAPE_T`: rectangle/circle/arc/polyline/bezier drawn directly on the sheet, not inside a symbol)**: added a model dispatch case routing by `shapeKind` to the existing `buildSchRect/Circle/Arc/Polyline/Bezier` builders (all already had the right SchShape accessors except arcs). **Verified against `api_kitchen_sink.kicad_sch`**: 2 rect / 7 circle / 2 arc / 7 polyline, renders, round-trips.
- [x] **`SchRuleArea`** (SCH_RULE_AREA_T, KiCad 10 multichannel/netclass-by-region annotation) — new class wrapping the file's nested `(polyline ...)` (uuid/stroke/fill/points live there, not on the wrapper, matching kicad-io's own `KicadElementRuleArea`). Parse/serialize/dispatch added (`buildRuleArea` already existed, delegates to `buildSchPolyline`). **Verified**: 1 rule area, 6-point polyline, dash stroke, flags, round-trips.
- [x] **`SchDirectiveLabel`/netclass_flag properly ported** (was previously mis-parsed as a plain `SchText`): added `pinLength`/`properties: SchField[]` fields + `getPinLength()`/`getProperties()`; dedicated `parseNetclassFlag`/`writeNetclassFlag`; dispatch case. **Verified**: 2 flags on `api_kitchen_sink.kicad_sch`, pinLength/shape/multiple properties (incl. italic) all correct, round-trips.
- [x] **`getArcCenterRadiusAngles()` ported to `SchShape`** (direct port of kicad-io's `WithStartMidEnd` — same 3-point circle-fit math), enabling `buildSchArc` on the model path for both root-level arcs and symbol-body arcs.
- [x] **A wide sweep of latent parsing bugs found and fixed while verifying the above against real files with content these paths hadn't exercised before** (all were silently wrong before, invisible to prior item-*count*-only verification):
  - `stringValue()`'s `(uuid ...)` lookup never checked `KicadElementUUID`'s `.uuid` field → every item got a random uuid instead of the file's real one.
  - `parseLabel`'s text/font-size reads used cleared `.attributes` instead of `.value`/`.width`/`.height` on typed elements → local labels loaded with empty text and the wrong (default 1.524mm vs file's 1.27mm) font size.
  - `global_label`/`hierarchical_label` `(shape ...)` was never read correctly (same cleared-attributes gotcha) → every global/hier label defaulted to `shape:'input'` regardless of the file, and hierarchical labels didn't read shape at all.
  - **`SchLabelBase.getOrigin()` hardcoded `rotation: 0`** (reused the wire/junction `mmOrigin()` helper, which has no orientation concept) despite `rotationDeg` being correctly parsed and stored — every label/global-label/hier-label/directive-label rendered via the model path pointed the same direction regardless of the file. Now returns `rotationDeg`.
  - **`SchPin.getOrigin()` also hardcoded `rotation: 0`**, and `parsePin` never read the pin's `(at x y rot)` rotation into `pin.orientation` at all — every symbol pin rendered pointing right (0°) regardless of its real orientation. Fixed with `orientationFromRotationDeg()`/`rotationDegOf()` (ported from the real KiCad C++ parser's exact 0→RIGHT/90→UP/180→LEFT/270→DOWN mapping, confirmed by reading `sch_io_kicad_sexpr_parser.cpp` in the user's local checkout).
  - `parsePin`'s electrical type/shape/length/unit reads all used the wrong field (`(type)`/`(shape)` children that don't exist — type/shape are the pin's own bare attributes[0]/[1]; `.attributes[0]` for length/unit instead of the typed `.value`) — every pin loaded as `type:unspecified`, default shape, and **zero length** (invisible stub pins). All fixed; pin `hide` (a bare token, not a child) now parsed too.
  - **`SchPin.isHidden` was both a field AND a method of the same name** — the field shadowed the method as an own instance property, so `typeof pin.isHidden === 'function'` was false everywhere and the hidden-pin check silently no-opped. Field renamed to `hidden`.
  - `childValue()` didn't normalize `KicadElementBoolean`'s real boolean `.value` — `String(true/false)` never equals the file's own `"yes"/"no"` vocabulary every caller compares against, so `in_bom`/`on_board`/`dnp`/`exclude_from_sim`/`duplicate_pin_numbers_are_jumpers` were all silently wrong (`LibSymbol.inBom` always `true`, `excludeFromSim`/`duplicatePinNumbersAreJumpers` always `false`). Fixed at the helper, retroactively correct everywhere it's used.
  - `parseShape`'s CIRCLE/ARC branches never existed — circle read (nonexistent) `start`/`end` instead of `(center)/(radius)`, arc never read `(mid)` at all — every circle and arc in the model loaded with degenerate/garbage geometry (all at the origin, `getArcCenterRadiusAngles()` would throw on real arc points). Fixed with dedicated per-kind parsing.
  - **`parseShape`'s point-list parsing only ever captured the FIRST point of a multi-point `(pts (xy..)(xy..)...)` list** (`p.findFirstChildByName('xy')` instead of `findChildrenByName`) — every polyline/bezier/rule-area outline with more than 1 point silently collapsed to a single point. This one likely affected previously-"verified" symbol-body polylines too (their point count was never checked, only overall item counts).
  - `writePin()`'s serialized format was wrong grammar entirely (`(type "...")`/`(shape "...")` as nested quoted children) — real KiCad pins are `(pin <bareType> <bareShape> (at ...) (length ...) [hide] (name ...) (number ...))`. Fixed to match the real grammar (confirmed against `sch_io_kicad_sexpr_parser.cpp`), so pins now round-trip into a file real KiCad can actually load.
  - `SchematicSerializer`'s `writeShape()`/`shapeName()` were explicit stubs (`return 'line'; // simplified`) — root-level and symbol-body shapes other than plain lines never serialized correctly. Now emits the real per-kind format (rectangle/circle/arc/polyline/bezier) with stroke/fill/color.
  - Net-count side effect: the label-text fix changes the GigaMicro whole-project netlist from the previously-reported **51 nets to a corrected 44** (local labels like `VSW`/`VGuH`, 4× each, now correctly merge into one net instead of loading with blank names) — comps (365) and wired (342) unchanged; verified the merged nets have correct multi-pin membership.
- [x] **`SchGroup`** (SCH_GROUP_T — selection/editing grouping; no paint representation in either the AST or model path in real KiCad, purely a saved uuid-membership list) — parse/serialize/barrel added. **Verified on `api_kitchen_sink.kicad_sch`**: 1 group ("MyGroup", locked, 4 members), round-trips.
- [x] **`SchTable` model rendering (previously deferred, now closed)** — reconsidered after `PCB_TABLE`'s equivalent render wiring above proved the AST-shim approach cheap and low-risk: added `wrapSchTableForPaint()`/`wrapSchTableCellForPaint()` in `SchematicPainter.ts` and wired `SCH_TABLE_T=63` into the model-item dispatch switch (previously absent). The shim turned out smaller than expected — `readElementFontMetrics()`/`readJustifyAnchor()` (the two helpers `buildTable()` uses for font/justify) already had `typeof x.getFont === 'function'`/`typeof x.getAnchorPoint === 'function'` fast paths, and `SchTableCell` already inherits `getFont()`/`getAnchorPoint()`/`getOrigin()`/`getUuid()`/`getText()` from `SchTextBase` — so the shim only needed to cover reads with no fast path at all: cells/column_count/border/separators/size/span/margins/fill. Added one small real accessor while at it: `SchTableCell.getFillColorOverride()` (mirrors `SchShape`'s existing identical method) — needed for a cell's `(fill (type color)...)` override, was entirely missing before. **Verified** on `apps/kicad/demos/jetson-agx-thor-baseboard/power.kicad_sch` (the same fixture the parse/serialize entry below was verified against): the table's border item and per-cell text items render, land at a plausible sheet position, and both still render correctly after a round-trip re-parse.
- [x] **`SchTable`/`SchTableCell`** (SCH_TABLE_T/SCH_TABLECELL_T, KiCad 8+ root-level tables) — parse+serialize (model rendering was originally deferred here — `buildTable()` on the AST path looked unusually dense — but has since been closed; see the entry above). Still closes the "silently dropped/corrupted on save" gap. **Verified on `apps/kicad/demos/jetson-agx-thor-baseboard/power.kicad_sch`**: 1 table, column_count 4, 44 cells, 4 column widths, 11 row heights, border/separator flags, per-cell text/size/span/margins all correct, round-trips.
- [x] **The drawing-sheet/title-block frame border** — found via `apps/KiOnline/ModelMigrationPlan.md`'s Phase 0 shadow-render diff (2026-08-24: 54-item "Frame" layer present in the AST scene, absent from the model scene on `Connectors.kicad_sch`). Closed same day: added `SchTitleBlock` to `SchematicScreen` with parse (`(paper ...)`/`(title_block ...)`) and serialize (also fixed a pre-existing unquoted `(paper A4)` serializer bug found alongside it); `SchematicPainter.buildSchematicFromModel()` now builds a real duck-typed `modelRootShim` for `prepareTextVars()` (replacing a non-functional stub) and calls `buildDrawingSheet()` before `buildDanglingFlags`, matching `build()`'s ordering. **Verified**: `Connectors.kicad_sch` shadow-diff now shows Frame 54=54 (was 54 vs 0); `front-panel-io.kicad_sch` (real, non-default title-block content) confirms title/rev/company/comments parse correctly, `${TITLE}`-family text vars resolve in the rendered frame, and round-trip through serialize→reparse is lossless.
- [x] **`SchematicSymbol.getVisibleProperties()`** — was a stub returning an empty `Set<string>` (`Object.keys()` on a `Set` yields `[]`, not its entries), so `SchematicPainter.buildSymbolInstance()`'s Reference/Value/custom-FIELD text block silently never ran on the model path — every symbol's field labels were missing. Same bug class, same fix, as `Footprint.getVisibleProperties()` on the PCB side: `SchField` (via `SchTextBase`) already implements every accessor needed (`propertyName`/`propertyValue`/`getOrigin`/`getFont`/`getAnchorPoint`), so this only needed to filter+key `this.fields` by visibility. **Verified**: closed roughly 3/4 of the previously-noted "Text: 64 ast vs 0 model" delta on `Connectors.kicad_sch` (0 → 52).
- [x] **CRITICAL: schematic-wide IU-scale bug — every model-path symbol/pin/text rendered 100x too close to the sheet origin.** Investigating the remaining "Dangling: 0 ast vs 74 model" delta (present since Phase 0, never chased down) turned up `SchematicSymbol.getOrigin()`, `SchPin.getOrigin()`/`getLength()`, `SchTextBase.getOrigin()`/`getFont()` (`SchText.ts` — affects `SchField`/`SchText`/`SchTextBox`), and `LibSymbolAdapter.ts`'s `fieldTextAdapter()` all hardcoding `/ 1e6` (the **PCB** IU scale) instead of the **schematic** scale (`1e4`/mm, `SCH_IU_PER_MM`) — a systemic copy-paste error across 4 files. Every symbol instance's world position (and therefore every pin/body-shape/field-text placed via it) rendered 100x too close to `(0,0)`, and every pin's own length was 100x too short — real schematics would have rendered as an unrecognizable jumble crushed into one corner of the sheet the moment Phase 1 flipped real rendering to the model. A SECOND, independent, exactly-compensating bug was hiding behind the first: `SchematicBuilder`'s pin-length parsing used `Math.round(len * 1e6)` (should be the schematic `IU()` helper, `len * 1e4`) — this stored `pin.length` 100x too LARGE, which combined with the OLD, ALSO-wrong `SchPin.getLength()` (`length / 1e6`) cancelled out to read back the correct mm value by coincidence. Fixing only the getter without also fixing this parse-side bug would have made every pin render 100x too LONG instead of correctly. Both fixed together. **Verified** on `Connectors.kicad_sch`: the "Dangling" layer delta — the largest remaining discrepancy in the whole shadow-diff — dropped from **74 items to 0**, matching the AST path exactly; symbol origins now land at real schematic-scale coordinates (14/14 symbols `>5mm` from origin, previously crushed near 0); non-zero pin lengths are all plausible (0.5–10mm; 0-length pins are legitimate — real `power:GND`/`power:+5V`/etc. library pins are defined with an explicit `(length 0)` in KiCad itself); round-trip (parse→serialize→reparse) preserves both symbol origin and pin length exactly.
- [ ] **Still not ported**: schematic-side incremental connectivity (still lower-priority per the whole-project ~100ms build time). (`SchTable` model-backed rendering, listed here as not-yet-done at the time, was closed in a later pass — see the dedicated entry further down.)
- [x] **PCB footprint-body graphics** (`fp_line`/`fp_rect`/`fp_circle`/`fp_arc`/`fp_poly`/`fp_text`) — `Footprint.drawings: FpGraphic[]` existed as a type but was **never parsed or serialized**: `BoardBuilder.buildFootprint()`'s child loop only handled `property`/`pad`, silently dropping every footprint's silkscreen/fab/courtyard artwork on save (confirmed empirically: `GigaMicroEPCV2.kicad_pcb`'s 257 footprints all parsed with `drawings: []`). Added `BoardBuilder.buildFootprintGraphic()` (mirrors `buildGraphicShape`'s `gr_*` geometry conventions — CIRCLE is `(center)/(end)`, ARC is `(start)/(mid)/(end)`, POLY is `(pts ...)` — confirmed identical for the `fp_*` forms against real files) and `BoardSerializer.writeFootprintGraphic()`. No uuid is stored/emitted for these (same simplification already accepted for `FpField`/`writeField()` — a real KiCad open regenerates one). Model rendering (wiring `Footprint.drawings` into `BoardPainter.buildFootprint()`, currently gated behind a deliberate `findChildrenByClass()` stub returning `[]`) is **deliberately deferred**, same rationale as `SchTable`'s: needs new duck-typed shims per graphic kind plus arc center-radius-angle math, and can't be visually verified without a live browser session (blocked by the File System Access API — see `apps/KiOnline/ModelMigrationPlan.md`). **Verified** on `jetson-agx-thor-baseboard.kicad_pcb` (523 footprints, 179567 drawings: 176601 line/948 rect/137 circle/10 arc/281 poly/1590 text) and `GigaMicroEPCV2.kicad_pcb` (257 footprints, 2733 drawings) — all kinds parse with plausible geometry and round-trip exactly (same total + per-kind counts, circle radius/arc mid/fp_text value+layer all preserved).
- [x] **`Footprint.getVisibleProperties()`/`getAllProperties()`** — closed the gap flagged just above: `BoardPainter.buildFootprint()`'s Reference/Value/custom-FIELD rendering block (`typeof footprint.getVisibleProperties === 'function'`) was always skipped on the model path, so a model-rendered board showed pads only, no reference/value silkscreen/fab text at all. Added both methods to `Footprint` (same AST-shape-compatible-adapter pattern as `SchematicSymbol.getProperties()`): `getVisibleProperties()` returns a `{propertyName, propertyValue, getOrigin(), getLayer(), getFont(), getAnchorPoint()}` map keyed by field name, skipping hidden fields (matches real KiCad's `Selectable()`/`!field->IsVisible()` filtering the painter already implements); `getAllProperties()` returns a flat name→text map, INCLUDING hidden fields, feeding `footprintTextVars()`'s `${REFERENCE}`/`${VALUE}`/custom-field resolution. No explicit justify is stored on `FpField` (real KiCad's own default for an unspecified justify is center/middle-anchored, confirmed via `buildFootprint()`'s own doc comment), so `getAnchorPoint()` always returns that default — matches real behavior for the common case. **Verified** on `jetson-agx-thor-baseboard.kicad_pcb` (523 footprints): visible/hidden field filtering correct, `footprint-ref` painted items went from 0 to 1043 across the board.
- [x] **PCB footprint-body graphics — model rendering** (parse/serialize done, see above). `BoardPainter.buildFootprint()` now has a second block, gated on `Array.isArray(footprint.drawings)` (true only for a model `Footprint`, never an AST element), that dispatches each `FpGraphic` by `.kind` and wraps it via a new `wrapFpGraphicForPaint()` — a duck-typed shim (same pattern as `SchematicPainter`'s `modelRootShim`) exposing exactly the accessor methods `buildFpLine`/`buildFpRect`/`buildFpCircle`/`buildFpArc`/`buildFpPoly`/`buildTextElement` already expect, so all their existing geometry/hit-test/draw logic is reused unchanged rather than re-derived. `fpArcCenterRadiusAngles()` is a pure-math port of kicad-io's `WithStartMidEnd.getArcCenterRadiusAngles()` (three-point circumcenter + forward-sweep-through-mid disambiguation) — duplicated rather than imported, same as the small `FP_LAYER_NAME` table, to keep kicad-render's deliberate zero-hard-dependency-on-kicad-model boundary intact (see `PaintedItem`'s own doc comment; `buildFromModel`'s board value param is likewise only ever a type-only reference). **Verified** on `GigaMicroEPCV2.kicad_pcb`: model-path "graphic"-kind item count went from 0 to 5693 (ast: 9127), F.SilkS specifically 0 → 327 (ast: 279), and no new duplicate-id collisions were introduced (confirmed the pre-existing `pad:N:number`/`pad:N:F.Mask` id-collision quirk — present on BOTH paths, from `buildPad`, unrelated to this fix — is the only source of dupes in either scene). At the time, this was believed to be "close enough" given AST also includes board-level items on the same layers — the entries directly below trace how every one of those remaining gaps (Mask/Paste/SilkS/User.8-9) turned out to be real, fixable bugs, not expected AST-only content, and are now closed to an exact match (F.SilkS 279=279, total graphic-kind items 10687 = 9127 + the one legitimate remaining PadNumbers delta).
  - **Newly surfaced finding — now fully closed**: comparing full ast-vs-model painted scenes for the same board showed a real, sizeable, pre-existing discrepancy unrelated to fp-graphics — `F.Mask`/`B.Mask` (2287/2098 ast vs 73/152 model), `F.Paste`/`B.Paste` (278/556 ast vs 0/0 model). Two separate bugs, both fixed:
    1. **`BoardBuilder.buildPad()` never parsed a pad's `(layers ...)` list at all** — `Padstack.layerSet()` defaults to `[F.Cu, B.Cu]` whenever no layer has explicit info, so every model pad got that hardcoded default regardless of the real file (a back-side SMD pad's real `B.Cu/B.Mask/B.Paste` became `F.Cu/B.Cu`, and PTH pads' `*.Cu *.Mask` wildcard shorthand never expanded). Fixed by `BoardBuilder.applyPadLayers()` (mirrors kicad-io's own `KicadElementPad.getLayers()`: same SMD-vs-other default-when-absent logic, same `*`-wildcard regex expansion, but resolved at PARSE time against `board.designSettings.layers` rather than at render time — `BoardPainter.getGlobalLayerNames()` is AST-shaped and always returns `[]` for a model board).
    2. **`BoardPainter.buildVia()`'s mask-aperture code read `getElementLayers(via)`** (AST-shaped: `via.findFirstChildByName('layers')`) instead of the already-existing, already-correct `via.getLayers()` accessor (used two lines earlier in the same function for via ring coloring) — silently returning `[]` for every model via, so NO via ever got a solder-mask aperture on the model path, regardless of file data. One-line fix: prefer `via.getLayers()` when present, same duck-typed-fallback pattern already used elsewhere in `buildVia`. Vias vastly outnumber pads on a dense multi-layer board, so this was the dominant contributor to the gap.
    **Verified**: `F.Mask`/`B.Mask`/`F.Paste`/`B.Paste` scene-item counts now all match the AST path EXACTLY (2098=2098, 2287=2287, 278=278, 556=556 on `GigaMicroEPCV2.kicad_pcb`) — confirmed via the pad-membership isolation technique (386 of 955 real pads agree on `F.Mask` membership between paths) before finding the second, via-side bug. Also confirmed the pre-existing pad-derived id-collision quirk (same-numbered pad clusters, e.g. one ground pad ringed by several thermal pads all numbered the same) is now identical between paths too (211 duplicate ids, both sides) — not a via-fix side effect.
    **`PadNumbers` (938 ast vs 2498 model) — investigated, NOT a model-path bug**: isolating pad-derived vs via-derived items on that layer shows pad-number labels match exactly (938=938 on both paths); the entire 1560-item gap is via net-name labels (`buildViaLabel`), present on every model via and on **zero** AST vias. Root cause: a real via's file entry only ever stores `(net <id>)`, never `(net <id> "<name>")` (confirmed against the real file — unlike pads, which normally do carry the name inline) — kicad-io's `WithNet.getNetName()` (used by the AST path) is a literal "read the file's own name string" reader with no net-table fallback, so it correctly-per-its-own-contract returns `null` for every via, legitimately producing zero labels. The model path's `Track.getNetName()` instead resolves through `netInfoRef.netName` — an actual reference into the board's net table, set from `netCode` regardless of whether the file happened to duplicate the name inline — which is what real KiCad's own runtime does (`PCB_VIA::GetNetname()` always resolves via `NETINFO_LIST`, never requires an inline name). **Conclusion: the model path's 2498 is the behavior a real KiCad render would produce; the AST path's 938 is the pre-existing limitation** (a `WithNet.getNetName()` gap for any AST element whose file entry omits the name, unrelated to this session's model-porting work — matching AST render behavior "down" to it would be a regression, not a fix). Left as-is.
    **`User.8`/`User.9` (12/36 ast vs 0/0 model) — investigated and closed.** All three layer-id↔name tables in this codebase (`layerNames.ts`'s canonical `layerNameFromId()`, `BoardBuilder.ts`'s parse-side `LAYER_NAME_TO_ID`, `BoardSerializer.ts`'s own duplicate write-side table) stopped at `User.4` — missing `User.5`–`User.10` and `Rescue` entirely (real `PcbLayerId` goes up to `User_10 = 57`; none of the three tables had ever been extended past the first four). A footprint-body `fp_line` on `"User.8"` parsed to `layerIdFromName('User.8') → PcbLayerId.UNDEFINED`, which `BoardPainter`'s own new `FP_LAYER_NAME` table (added alongside the fp-graphics-render fix above) then silently defaulted to `'F.SilkS'` at paint time — explaining BOTH the missing `User.8`/`User.9` items AND, as a side effect, the previously-unexplained `F.SilkS` delta (279 ast vs 327 model) noted earlier in this same entry: those 48 extra items were exactly the misrouted `User.8`/`User.9` graphics landing on the wrong layer. Fixed all four tables (the three pre-existing ones plus the new `FP_LAYER_NAME`) to cover `User.1`–`User.10` and `Rescue`. **Verified**: with this fix, EVERY layer in a full `GigaMicroEPCV2.kicad_pcb` ast-vs-model scene comparison now matches EXACTLY except `PadNumbers` (which is legitimately different, see above) — `F.SilkS` 279=279, `User.8` 12=12, `User.9` 36=36, and total scene-wide "graphic"-kind item count now satisfies `model = ast + PadNumbersDelta` exactly (10687 = 9127 + 1560).
- [x] **Schematic setter parity for live editing** (`apps/KiOnline/ModelMigrationPlan.md`'s Phase 1 prerequisite): `KicadRenderSession`'s generic mutation gestures (`translateElementGeometry`, `moveSymbolByRef`, resize/rename handlers) call setter methods directly on an item's `.element` — `setOrigin`/`setPoints`/`setStartEnd`/`setCenter`/`setRadius`/`setStartMidEnd`/`setName`/`setShape` — but the model classes only had matching GETTERS (built earlier this session for rendering). Had the live app ever painted its initial scene from the model, the first edit on any item would have silently no-op'd (the `typeof el.setXxx === 'function'` duck-type check fails, so the mutation branch is skipped) rather than crash — found via inspecting the live app's actual mutation code path, not a shadow-diff. Added matching setters to `SchematicSymbol` (`setOrigin`, rebuilding the 2×2 transform from the angle, exact inverse of the parser), `SchTextBase`/`SchField`/`SchText`/`SchTextBox` (`setOrigin`, `value` setter), `SchLabelBase` (`setOrigin` using its own `rotationDeg` field — NOT `text.rotation`, `setName`, `setShape`), `SchShape` (covers `SchWire`/`SchLine`/`SchBusEntry` via inheritance: `setPoints`, `setStartEnd`, `setCenter`, `setRadius`, `setStartMidEnd`, `setOrigin`), `SchJunction`/`SchNoConnect` (`setOrigin`), `SchImage` (`setOrigin`, `setScale`), `SchematicSheet`/`SchematicSheetPin` (`setOrigin`, added for completeness — see the note below on why these two remain unreachable). Also added `.name` identity fields/getters (`SchShape` by `shapeKind`, `SchWire` by `isBus`, `SchTextBox`='text_box', `SchImage`='image') where gesture code checks `el.name === 'rectangle'`/`'text_box'`/etc. directly instead of duck-typing a capability.
  - **`setPoints()`'s design note**: `SchShape.getPoints()` is unconditionally defined (falls back to `[start,end]` for non-poly kinds), so it's ALWAYS the first branch a generic duck-typed drag caller reaches — meaning `setStartMidEnd`/`setStartEnd`/`setCenter` are never reached via that generic path for a `SchShape`, only via other, shape-specific callers (resize handles). Rather than writing per-shapeKind field-touching logic into `setPoints()` itself (risking corrupting an ARC's mid-point, or silently no-op'ing a CIRCLE whose start/end aren't its real geometry), `setPoints()` derives a single delta from the first point and delegates to `setPosition()`, which already moves every relevant field together — correct for any shapeKind, and reuses already-verified logic instead of re-deriving field-touching rules per kind.
  - **Real bug found and fixed along the way**: `Vec2i` is immutable by design (its own doc comment: "All operations that return a vector are pure"), but `SchShape.setPosition()` and `SchematicItem.move()` both called `.add(d)` as a bare statement without reassigning the result — computing a new value and immediately discarding it. Every field except `pos` itself (and `points`, reassigned via `.map()`) silently never moved on any `setPosition()` call, ever — confirmed empirically: dragging a circle moved `pos` but left `center`/`radius` (what rendering actually reads for a circle) untouched, so the circle visibly stayed put despite `pos` correctly shifting. Fixed both call sites to reassign (`this.start = this.start.add(d)`, etc.); a codebase-wide grep for the same bare-`.add()`/`.sub()` pattern found no other instances.
  - **Scope boundary, not closed by this work**: `moveSheetById()`/`moveSheetPinById()` gate on `instanceof KicadElementSheet`/`instanceof KicadElementPin` — a hard AST-class check, not a duck-typed capability check like every other gesture here — so sheet/sheet-pin drag remains AST-only regardless of the setters added to `SchematicSheet`/`SchematicSheetPin`. Relaxing those specific gates (or an equivalent) is separate, additional work.
  - **Verified**: a standalone script drives the EXACT same dispatch logic as `KicadRenderSession.translateElementGeometry()` (copied, not reimplemented-from-memory) against real parsed schematics (`Connectors.kicad_sch`, `api_kitchen_sink.kicad_sch`) — wire drag, symbol move + per-field reposition (mirroring `moveSymbolByRef`'s own logic), circle center-drag (preserves radius) + radius-handle resize, arc 3-point reshape, label rename + shape change + drag, all confirmed exact. End-to-end: mutated a circle's center, re-painted through `SchematicPainter.buildSchematicFromModel()`, and confirmed the PAINTED item's world position moved by the same delta — not just that the getter reads back consistently.
- [x] **Schematic `instanceof`-gate relaxation (the follow-up to setter parity above)**: setters alone don't help a gesture that rejects a model-sourced item BEFORE checking for any setter — `KicadRenderSession` has several `instanceof KicadElementXxx` checks (a hard AST-class check) rather than a duck-typed capability check. Widened the ones that gate on a hit-tested paint item's `.element` (the only ones actually affected by which scene painted it — every OTHER `instanceof` check in this file operates on `schematicRoot.rootElement`/freshly-parsed clipboard or library text, which stays AST-sourced regardless of Phase 1, so those needed no change and weren't touched):
  - **`moveSheetById()`/`moveSheetPinById()`** — the deepest fix in this pass: `KicadElementSheet.getPosition()`/`setPosition(x,y)` is a rotation-less, mm, 2-arg pair (a plain inline method, not the generic `getOrigin()`/`setOrigin()` shape every other AST class uses — real KiCad has no "rotate a sheet" concept), and `sheet.findChildrenByClass(KicadElementPin)` walks the AST tree directly — so this needed more than relaxing a boolean, it needed an explicit AST/model branch (same established idiom `SchematicPainter.buildSheet()` already uses for this exact class): the model branch uses `SchematicSheet.getOrigin()`/`setOrigin()` (mm-shaped, added this session) and falls back to `sheet.pins` when `findChildrenByClass` isn't present. `moveSheetPinById()`'s `pin.setJustify(...)` stays AST-only (skipped via a `typeof` guard when absent, matching this session's `SchematicSheetPin` — the model has no justify field yet) — the pin still repositions correctly, just without the edge-justify text-alignment real KiCad also applies.
  - **Pin net-name lookups** (`addCandidateName`'s pin branch, `netNameForPaintItem`, the Pins-layer loop feeding net highlighting) — all read `element.getPin().number` (AST) or now also `element.getNumber()` (the model's `SchPin`, which already had this).
  - **`findLibSymbolForInstance()`** (property-panel read-only state) — the actual AST lib_symbols lookup (`schematicRoot.rootElement.findFirstChildByClass(...)`) always resolves against the real AST regardless of instance source, so only the instance's own `getLibId()`/`getLibName()` mattered — both already present/optionally-chained. Added `readonly name = 'symbol'` to `SchematicSymbol` to satisfy the SAME `instanceof || name === 'symbol'` pattern `mutateSymbolByPaintId()` (one function above it) already used — evidently written in anticipation of exactly this.
  - **`mutateSymbolByPaintId()`/`mutateLibSymbolForInstance()` — audited and closed** (2026-08-24, follow-up to the note above): `mutateSymbolByPaintId()`'s gate turned out to ALREADY be duck-typed (`instanceof KicadElementSymbol || symbol?.name === 'symbol'` — evidently written in anticipation of exactly this), and `mutateElementByPaintId()` (its "generic sibling for every OTHER element kind") has no gate at all by design. What was actually missing was the SET side of the API surface those unguarded `mutate: (element) => void` callbacks call — audited every call site in `apps/KiOnline/src/ui/PropertyRenderers.ts` (the property panel) and added the missing setters: `SchematicSymbol` (`setProperty` — find-or-create by name, `setDnp`/`setExcludeFromSim`/`setInBom`/`setOnBoard`/`setInPosFiles` — written onto `instances[0]`, matching `isDnp()`'s own read convention, `setMirror` — replace semantics matching kicad-io's own doc comment on why a full compose-with-rotation port isn't needed here; plus `readonly name = 'symbol'` to activate the already-duck-typed gate), `SchShape` (`setStroke`/`setStrokeColor`/`setFill`/`setFillColor` — covers `SchWire`/`SchBusEntry` via inheritance), `SchTextBox` (its own copies of the same four, since it extends `SchTextBase` not `SchShape`), `SchTextBase` (`setFont`/`setFontColor`/`getFontColorOverride` — covers `SchField`/`SchText`/every label kind; added `thickness`/`fontColor` fields to `TextAttrs` to hold them, without changing `getFont()`'s existing, already-verified computed-thickness behavior), `SchJunction` (`getDiameter`/`setDiameter`/`getColorOverride`/`setColor` — new `diameter`/`colorOverride` fields), `SchDirectiveLabel` (`setPinLength`), `SchRuleArea` (`isDnp`/`setDnp`/`isExcludedFromSim`/`setExcludedFromSim`/`isInBom`/`setInBom`/`isOnBoard`/`setOnBoard` wrapping its existing plain fields). No `KicadRenderSession.ts` changes were needed for any of this — purely additive model-class methods.
  - **Verified**: `moveSheetById`/`moveSheetPinById`'s model branch (copied verbatim from the real method, run against real parsed sheets/pins from `GigaMicroEPCV2.kicad_sch`'s 9 sheets/145 pins) — sheet move + field + pin reposition together, and the pin edge-constrained drag (correct edge snap, correct axis clamp) both confirmed exact. The lookup-gate widenings verified via their duck-typed conditions holding on real parsed data (`SchematicSymbol.name === 'symbol'`, `getLibId()`, `SchPin.getNumber()`). The property-panel setters verified against every exact call pattern `PropertyRenderers.ts` uses (setProperty create+update, all 5 DNP/exclude flags, setMirror's replace-not-compose semantics, wire stroke+color, junction diameter+color, label font+color), plus a full round-trip (serialize→reparse) after all of it.
- [ ] **`tsc`/type-safety pass** — still explicitly deferred per user instruction; this pass added more of the same deliberate looseness (`as any` on AST duck-typing, etc.) rather than reducing it.

Verification scripts (committed, run via `npx tsx --tsconfig apps/KiOnline/tsconfig.json <path>` from the repo root):
- `shared/kicad-model/tests/textbox-image-bus-verify.mjs` — text_box/image/bus wiring.
- `shared/kicad-model/tests/sheets-shapes-rulearea-verify.mjs` — sheets, root shapes, rule areas, netclass flags, pin fixes.
- `shared/kicad-model/tests/group-table-verify.mjs` — groups, tables/cells.
- `shared/kicad-model/tests/pcb-position-reference-verify.mjs` — PCB footprint/pad position, reference, track width, uuid stability (the critical-bug-fix regression suite).
- `shared/kicad-model/tests/pcb-graphics-dimensions-verify.mjs` — board-level shapes (line/rect/circle/arc/poly), text/text-box, and all 5 dimension types.
- `shared/kicad-model/tests/titleblock-frame-verify.mjs` — `SchTitleBlock` parse/round-trip and `buildSchematicFromModel()`'s Frame-layer rendering.
- `shared/kicad-model/tests/fp-graphics-verify.mjs` — footprint-body graphics (`fp_line`/`fp_rect`/`fp_circle`/`fp_arc`/`fp_poly`/`fp_text`) parse and round-trip.
- `shared/kicad-model/tests/fp-properties-verify.mjs` — `Footprint.getVisibleProperties()`/`getAllProperties()` and Reference/Value rendering on the model path.
- `shared/kicad-model/tests/fp-graphics-render-verify.mjs` — `BoardPainter.buildFootprint()`'s model-path footprint-body-graphics rendering (`wrapFpGraphicForPaint()`), ast-vs-model sanity comparison.
- `shared/kicad-model/tests/pad-layers-verify.mjs` — `Pad.getLayers()`/`(layers ...)` parsing (SMD front/back, PTH wildcard expansion), round-trip, F.Paste scene-item parity.
- `shared/kicad-model/tests/sch-setter-parity-verify.mjs` — schematic setter parity for live editing (wire/symbol/field/circle/arc/label mutation via the same dispatch logic as `KicadRenderSession.translateElementGeometry()`), the `Vec2i`-immutability bug fix, end-to-end render verification.
- `shared/kicad-model/tests/sch-sheet-gesture-verify.mjs` — `moveSheetById()`/`moveSheetPinById()`'s widened model branch (sheet+field+pin reposition, edge-constrained pin drag), replicated verbatim from the real method.
- `shared/kicad-model/tests/sch-property-panel-verify.mjs` — property-panel write-path setter parity (symbol fields/DNP/exclude-flags/mirror, shape/wire/textbox stroke+fill, junction diameter+color, label font+color), matching every call pattern `PropertyRenderers.ts` uses.
- `shared/kicad-model/tests/sch-phase1-flip-verify.mjs` — `KicadRenderSession.buildInitialSchScene()`'s model-primary/AST-fallback logic (`apps/KiOnline/ModelMigrationPlan.md` Phase 1), replicated verbatim, run against 6 real fixture files.
- `shared/kicad-model/tests/sch-iu-scale-verify.mjs` — the schematic-wide `/1e6`-vs-`/1e4` IU-scale bug (symbol/pin/text position and pin length), dangling-flag scene-item parity, round-trip.
- `shared/kicad-model/tests/lib-symbol-body-graphics-verify.mjs` — a cluster of 6 real bugs found via a live-browser check against a real project (see `apps/KiOnline/ModelMigrationPlan.md`'s Phase 1 status note for the full story): symbol-body shapes never parsed/serialized (nested sub-symbol wrapper never recursed into on either side — the dominant "symbols render with no body outline at all" bug), body-style/De-Morgan selection never ported anywhere (ported real KiCad's exact `SCH_PAINTER::draw()` per-item filter after researching `apps/kicad/eeschema/sch_painter.cpp`), symbol-body TEXT graphics never modeled (`LibSymbol.bodyText`/`bodyStyleText`, reusing `SchText` same as real KiCad reuses `SCH_TEXT`), `SchPin` missing a `getPin()` accessor (pin name/number labels silently rendered empty), and a field's `(hide yes)` parsed/written one nesting level too deep (every field's visibility was always wrong). Fixed together, re-verified against the real file; two smaller residual ast-vs-model deltas remain (Symbols 129 vs 150, Text 179 vs 152) and are documented as open follow-ups, not chased to exact parity in this pass.
- `shared/kicad-model/tests/sch-move-symbol-shadow-verify.mjs` — `SCH_COMMIT`'s first-ever exercise (Phase 3 shadow-verify proof, see below), plus the placed-symbol uuid parse/serialize bug it surfaced.
- `shared/kicad-model/tests/sch-add-remove-shadow-verify.mjs` — `SCH_COMMIT.Add()`/`.Remove()`'s first-ever exercise (Phase 4 pass 1, see below), plus the wire/junction/no-connect uuid+stroke+diameter+color parse/serialize gaps it surfaced.
- `shared/kicad-model/tests/sch-align-shadow-verify.mjs` — `alignSelection`'s shadow-verify dispatch (Phase 4 pass 2, see below): sheet move, sheet-pin edge-constrained move, symbol-field label move, and `translateElementGeometry`'s generic shape dispatch, each with a round-trip check.
- `shared/kicad-model/tests/sch-property-edit-shadow-verify.mjs` — the property-edit bucket's shadow-verify (Phase 4 pass 3, see below): symbol DNP flip, wire stroke width, batch lock, label rename, label shape, each replaying the real caller-supplied callback against a model item via `SCH_COMMIT`, plus the `writeLabel` uuid gap it surfaced.
- `shared/kicad-model/tests/sch-annotate-shadow-verify.mjs` — `annotateSchematic`'s shadow-verify (Phase 4 pass 4, see below): exact uuid→new-reference match between two independent applications of the shared bin-packing core, plus the `setProperty('Reference', ...)`/`getReference()` desync bug it surfaced.
- `shared/kicad-model/tests/sch-place-symbol-shadow-verify.mjs` — `addLibrarySymbolFromText`'s shadow-verify (Phase 4 pass 5, see below): places a real embedded lib symbol via `SCH_COMMIT.Add()`, covering `buildLibSymbol` + a hand-built `SchematicSymbol` (fields, instances, `updatePins()`), both the placed instance and the newly-registered `LibSymbol` round-tripped.
- `shared/kicad-model/tests/sch-symbol-body-item-shadow-verify.mjs` — the symbol-body-editor bucket's shadow-verify (Phase 4 pass 6, see below): a structural composite key (no uuid available for lib-symbol body items) correlates a real pin/circle/rectangle across two independent parses; plus the pin-unit-parsing bug and the rotate/mirror `setPoints()` bug it surfaced.
- `shared/kicad-model/tests/sch-fields-table-shadow-verify.mjs` — `SymbolFieldsTable.ts`'s bulk multi-sheet edit shadow-verify (Phase 4 pass 7, see below), exercising the new `ShadowVerify.ts` adapter module directly against a real field delete/rename/edit.
- `shared/kicad-model/tests/sch-commit-undo-redo-verify.mjs` — `SCH_COMMIT`'s Push/applyUndo/applyRedo mechanism (Phase 2, see below), first-ever end-to-end exercise; found the `SchematicSymbol`/`SchematicSheet` `.clone()` text-aliasing bugs and the missing `SchematicSheetPin.clone()`.
- `shared/kicad-model/tests/sch-move-symbol-shadow-verify.mjs` — extended for Phase 5's first real cutover (see below) with a whole-document completeness check and a REAL-AST-parser reparse check (independent of the model's own parser) — the latter caught the `rotOf()` rotation-negation bug.

## File-layout "unconsolidation" pass (2026-08-25)

To keep [`shared/kicad-model/tools/parity-check.mjs`](tools/parity-check.mjs) (a fuzzy file-name parity checker against real KiCad's C++ source, built this same day) useful without hand-maintained overrides, split every kicad-model file that held more than one class where real KiCad keeps them in SEPARATE headers (confirmed per-pair against the actual `apps/kicad/{pcbnew,eeschema}` source, not assumed):
- `ConnectionItems.ts` (8 classes) → `SchWire.ts`, `SchBusEntry.ts`, `SchJunction.ts`, `SchNoConnect.ts`, `SchLabel.ts` (SchLabelBase/SchLabel/SchGlobalLabel/SchHierLabel/SchDirectiveLabel — these 5 genuinely DO stay together in real KiCad's own `sch_label.h`, so this one file is correct as multi-class). File deleted.
- `SchText.ts` → `SchTextBase.ts` (TextAttrs/SchTextBase/SchTextJustify/SchTextVJustify — shared base, no direct 1:1 KiCad file), `SchText.ts` (SchText only), `SchField.ts` (SchField only).
- `SchTable.ts` → `SchTable.ts` + `SchTableCell.ts`.
- `SchematicSheet.ts` → `SchematicSheet.ts` + `SchematicSheetPin.ts`.
- `BoardTable.ts` → `BoardTable.ts` + `BoardTableCell.ts`.
- `BoardDesignSettings.ts` → `BoardDesignSettings.ts` + `BoardStackup.ts` (real `BOARD_STACKUP` lives in `pcbnew/board_stackup_manager/board_stackup.h`, a separate file/class from `BOARD_DESIGN_SETTINGS`).

**Explicitly NOT split** (checked and confirmed real KiCad already consolidates these too, so splitting would have made this port LESS parity-accurate, not more): `Track.ts` (PCB_VIA is declared inside `pcb_track.h` alongside PCB_TRACK, not a separate `pcb_via.h`), `NetInfo.ts` (`netinfo.h` holds both NETINFO_ITEM and NETINFO_LIST), `Padstack.ts` (no separate per-layer-info class file in real KiCad), `Zone.ts` (ZoneOutline is just a type alias, not a class).

Every cross-file import site across `shared/kicad-model`, `shared/kicad-render`, and `apps/KiOnline` was updated (barrel exports in `index.ts` too) — verified via a full repo-wide grep sweep for the old paths (zero real hits remaining) plus `tsc --noEmit`, which reported the exact same 137 pre-existing errors before and after (none new, none newly-shifted-in from this change) — and the full `shared/kicad-model/tests/*.mjs` suite (17/17) still passes unchanged. Purely structural; no behavior change.

## `SCH_COMMIT` first exercise + placed-symbol uuid bug (2026-08-25)

`apps/KiOnline/ModelMigrationPlan.md` Phase 3 (convert one edit gesture
end-to-end) landed as a shadow-verify proof around `moveSymbolByRef` — see
that file's Phase 3 status note for the full design. Building its test,
`shared/kicad-model/tests/sch-move-symbol-shadow-verify.mjs`, surfaced a real
bug independent of Phase 3: `SchematicBuilder.parsePlacedSymbol` never read a
placed symbol's own `(uuid ...)` (every other item type in that file does),
so each parse silently assigned a fresh random uuid — any uuid-keyed lookup
across separate parses (or after a reload) would return nothing.
`SchematicSerializer.writePlacedSymbol` had the matching write-side gap
(uuid never written at all, so it would also be dropped from every save).
Both confirmed against real KiCad's parser/writer (`sch_io_kicad_sexpr_parser.cpp`'s
`symbol->m_Uuid = parseKIID()`, `sch_io_kicad_sexpr.cpp`'s
`FormatUuid(m_out, aSymbol->m_Uuid)`) and fixed to match. Re-verified stable
against `lib-symbol-body-graphics-verify.mjs` and all other `sch-*-verify.mjs`
scripts (no regression).

## `SCH_COMMIT.Add()`/`.Remove()` first exercise + wire/junction/no-connect bugs (2026-08-25)

`apps/KiOnline/ModelMigrationPlan.md` Phase 4 pass 1 (converting the
remaining ~60 gesture methods, one bounded increment at a time) landed the
first-ever exercise of `SCH_COMMIT.Add()` and `.Remove()` — confirmed via a
repo-wide grep that, like `.Modify()` before Phase 3, neither had ever been
called anywhere. Same shadow-verify discipline as Phase 3: the real AST
edit is unchanged, a parallel pass replays it against a freshly-parsed
model and round-trips it through `SchematicSerializer`, logging any
mismatch. Wired into `addWireLike`/`addJunction`/`addNoConnect`/
`deleteElements` — all discrete one-shot gestures, not per-frame drag
paths (most of the remaining ~60 methods turned out to run every drag
frame, which rules out shadow-verify for them under the same performance
reasoning Phase 3 established; see the plan doc's own Phase 4 status note
for the full gesture inventory).

Building this surfaced three more real read/write gaps, same class as the
Phase 3 symbol-uuid bug, confirmed against real KiCad's parser/writer
(`sch_io_kicad_sexpr_parser.cpp`, `sch_io_kicad_sexpr.cpp`'s `saveLine`/
`saveJunction`/`saveNoConnect`):
- Wire/bus: uuid never read or written; stroke width/type never read, and
  the writer hardcoded `(width 0)` regardless of the real value.
- Junction: uuid never written; `diameter`/`color` never read OR written
  at all, despite `SchJunction` already having full setter parity built
  for the property panel.
- No-connect: uuid never written.

All fixed in `SchematicBuilder.ts`/`SchematicSerializer.ts`. Re-verified
stable against all 7 prior `sch-*-verify.mjs` scripts (no regression).

## `alignSelection` shadow-verify (Phase 4 pass 2, 2026-08-25)

`alignSelection` is a discrete, one-shot context-menu action whose per-item
dispatcher fans out to five different movers (symbol/sheet/sheet-pin/
symbol-field-label/generic). `moveSymbolByRef` already had a Verified
sibling from Phase 3; the other four (`moveSheetById`, `moveSheetPinById`,
`translateElementById`, `moveLabelById`) turned out to ALSO run on every
drag frame elsewhere in the app, so — same discipline as every prior
pass — each got a new "Verified" sibling used only by `alignSelection`'s
own dispatch, never touching the base per-frame-safe methods.

Sheet/sheet-pin move math (`applySheetMove`/`applySheetPinEdgeConstrain`)
was extracted from the existing AST methods, same pure-refactor pattern as
Phase 3's `applySymbolOriginDelta`. The generic fallback needed no
extraction — `translateElementGeometry` was already a private `el: any`
duck-typed helper, so its shadow-verify calls that method directly against
a model item, no duplicated math. The symbol-field-label case substitutes
`getProperties().find(f => f.getName() === name)` for the model's missing
`getPropertyByName()` — the only gap found, not worth adding a new model
method for.

No new read/write bugs this time (checked sheet/sheet-pin uuid handling
directly before starting; both were already correct). Verified via
`sch-align-shadow-verify.mjs`, reusing `sch-sheet-gesture-verify.mjs`'s own
precedent of an out-of-repo local fixture with real sheet pins (none of
the in-repo sample sheets have any). All 9 `sch-*-verify.mjs` scripts pass.

## Property-edit bucket shadow-verify (Phase 4 pass 3, 2026-08-25)

`mutateSymbolByPaintId`/`mutateElementByPaintId`/`mutateElementsByPaintIds`
take a caller-supplied `mutate: (element) => void` callback — the property
panel's own field-edit closure, not fixed logic inside `KicadRenderSession`.
Reading real callback bodies in `PropertyRenderers.ts` confirmed every one
sampled is a plain, unconditional, duck-typed setter call
(`current.setDnp(value)`, `current.setStroke(width, ...)`), so the
shadow-verify replays the SAME callback against a model item via
`SCH_COMMIT` instead of extracting/replicating any math — the simplest
shadow-verify design in this migration so far. `renameLabel`/`setLabelShape`
were already fully duck-typed; their tiny bodies got extracted into
`applyLabelRename`/`applyLabelShape`, same pure-refactor pattern as every
prior pass.

All ~13 call sites across 6 UI files were switched to their Verified
sibling (all confirmed discrete — no per-frame paths this time, unlike
pass 2). The two dual-mode methods self-guard on
`documentType === 'schematic'`, so board-only call sites were wired too,
safely no-op.

Surfaced one more real bug: `SchematicSerializer.writeLabel` (shared
writer for plain/global/hierarchical labels) never wrote `(uuid ...)` —
confirmed against real KiCad's `saveText()`. Parse was already correct;
`writeNetclassFlag` (the directive-label writer) was already correct too
— this was specific to the 3-kind shared writer. Fixed to match.

Also caught (before shipping, via re-reading `pushUndoSnapshot`'s
implementation, not via the test suite) a real ordering bug this pass's
own refactor introduced: extracting `renameLabel`/`setLabelShape` initially
moved the mutation before `pushUndoSnapshot()`, which would have captured
the POST-edit state as the undo target — silently breaking Ctrl+Z for
every label edit. Fixed by keeping the guard check before the snapshot and
the mutation after, matching the original order.

Verified via `sch-property-edit-shadow-verify.mjs` (18 checks). All 10
`sch-*-verify.mjs` scripts pass; `tsc --noEmit` total error count
unchanged (118).

## `annotateSchematic` shadow-verify + Reference desync bug (Phase 4 pass 4, 2026-08-25)

First researched the symbol-body-editor bucket (`rotateSymbolBodyItemById`/
`mirrorSymbolBodyItemById`/`deleteSymbolBodyItem`) as the next candidate —
blocked: an exhaustive search of real KiCad's parser
(`sch_io_kicad_sexpr_parser.cpp`'s `parseLibSymbol` and every one of its
body-item sub-parsers) found **zero** `T_uuid` handling anywhere. Real
KiCad's file format genuinely stores no uuid for pins/shapes nested inside
a library symbol definition, unlike every placed/root-level item. Every
shadow-verify this session keys off uuid; deferred rather than force a
meaningfully weaker index-based substitute.

`annotateSchematic` (Tools > Annotate Schematic) doesn't have that
problem — it operates entirely on placed symbols. Its real-KiCad
bin-packing algorithm (`REFDES_TRACKER::GetNextRefDesForUnits`) was
extracted into a shared, duck-typed `computeAndApplyAnnotations` core both
the AST path and the shadow-verify call identically — same pure-refactor
pattern as every prior pass. Since the algorithm is fully deterministic
(unlike pass 3's arbitrary callbacks), the shadow-verify uses an exact
uuid→new-reference match, not just a round-trip check.

Surfaced a more significant bug than prior passes' read/write gaps:
`SchematicSymbol.setProperty('Reference', value)` wrote only to `fields`,
while `getReference()` reads from `instances[]` — completely different
storage, never synced, so `setProperty('Reference', ...)` had **no effect
at all** on `getReference()`, for every caller, not just this pass's code.
Confirmed against real KiCad's `SCH_SYMBOL::SetRef()`/`SetFieldText()`
(`eeschema/sch_symbol.cpp`), which special-case "Reference" to route
through the instance table specifically because one symbol can show a
different reference per hierarchical sheet instance. Fixed by mirroring
that special-case.

Verified via `sch-annotate-shadow-verify.mjs` — since
`computeAndApplyAnnotations` is one shared core both paths call, tested by
running it against two independent model parses of the same pre-edit text
(real symbols un-annotated back to `"U?"`, annotated twice separately,
checked for an exact match), plus round-trip and no-op-on-already-annotated
checks. 8 checks pass. All 11 `sch-*-verify.mjs` scripts pass; `tsc
--noEmit` total error count unchanged (118).

## `addLibrarySymbolFromText` shadow-verify (Phase 4 pass 5, 2026-08-25)

Pass 1's original assumption about this gesture ("needs a new
text→LibSymbol model builder plus a ported reference-designator
allocator, neither exists") turned out substantially overstated once
actually researched. The AST-side pipeline the real method already runs
(parse the incoming `.kicad_sym` text, flatten `extends` if derived)
already produces a `KicadElementSymbol` in exactly the shape
`SchematicBuilder.buildLibSymbol()` consumes when parsing a file's own
`lib_symbols` block — it only needed `private` → public visibility, not
new logic. The reference allocator (`nextSymbolRef`) turned out to be a
much simpler algorithm than `annotateSchematic`'s bin-packing (no
libId/value/unit slot-matching, just "scan existing references matching
this prefix, return max+1"), ported as its own small
`computeNextSymbolRef` helper.

One research-agent claim was checked directly before being trusted, and
turned out **wrong**: the claim that `SchematicSerializer.writeLibSymbols`
double-writes every prefixed lib symbol (because `Schematic.addLibSymbol`
stores the same object under both `libId` and bare-`name` keys).
Empirically checked against a real fixture — `Power_Protection:ESD224DQA`
serializes exactly once, because a library-*definition* element has no
`(lib_id …)` child (that's placed-instance-only), so `libId` ends up equal
to `name` in practice, one Map key, not two. No fix applied for a bug that
doesn't exist — worth remembering so it isn't re-investigated from scratch
next time this area comes up.

Two more pure-refactor extractions (`resolveDetachedLibSymbol`,
`propertyOriginFor`) let the shadow-verify path reuse the real AST
resolution logic unchanged. One real gap found by this session's own
analysis: a freshly-constructed model symbol has no `instances[]` yet, and
`getReference()` reads exclusively from `instances[0]` (per pass 4's fix)
— the shadow-verify's construction populates one explicitly, matching
real KiCad's own `SCH_SYMBOL::SetRef()` (`AddHierarchicalReference()` when
no matching instance-path entry exists yet).

Verified via `sch-place-symbol-shadow-verify.mjs` — places a real embedded
lib symbol (`Power_Protection:ESD224DQA`, extracted as raw text straight
from the fixture's own `lib_symbols` block) via `SCH_COMMIT.Add()`,
confirming the built `LibSymbol` has real drawings/pins, the placed
`SchematicSymbol`'s `updatePins()` resolves the correct pin count,
reference/libId/Value read back correctly, and both the placed instance
and the newly-registered `LibSymbol` survive a serialize→reparse round
trip. 15 checks pass. All 11 other `sch-*-verify.mjs` scripts pass; `tsc
--noEmit` total error count unchanged (118).

## Symbol-body-editor items shadow-verify + 3 real bugs (Phase 4 pass 6, 2026-08-25)

Closed the bucket deferred in pass 4: `rotateSymbolBodyItemById`/
`mirrorSymbolBodyItemById`/`deleteSymbolBodyItem` operate on pins/shapes/
text nested inside a library symbol *definition*, which real KiCad's file
format stores with no uuid at all. Designed a structural composite key
instead — `(kind, unit, bodyStyle, index-among-same-kind-in-file-order)`
— valid only for a same-parse, single-comparison check: both the real
edit and the model replay parse the identical pre-edit text, and
`SchematicBuilder.buildLibSymbol` populates its arrays via plain `push()`
in encounter order (confirmed by direct read), so the same index picks
out the same item on both sides. No `SCH_COMMIT`/round-trip in this pass
— library-definition items aren't `SchematicScreen` items, so there's no
transaction or serializer path at this level to exercise; a deliberate
scope boundary, documented rather than silently skipped.

Building the correlation surfaced three real, independent bugs:
1. `SchematicBuilder.buildLibSymbol` found pins via a flat, recursive
   `findAllChildrenByName('pin')` scan across the whole symbol tree,
   ignoring which per-unit sub-symbol wrapper each pin lives in — so
   `pin.unit` was never correctly set for any multi-unit symbol (a
   separate dead-code `(unit N)` read on the pin element itself never
   fires — real pin elements never have that field). Fixed by moving
   pin-parsing into the same nested-per-wrapper loop shapes already use.
2. `SchPin` had no `setOrigin()` — only `getOrigin()` — so every generic
   duck-typed dispatcher this session has built silently failed against a
   model pin. Added, matching this session's established setter-parity
   convention.
3. `SchShape.setPoints()` derived a single delta from `points[0]` and
   delegated to `setPosition()` — correct for a uniform translate, but
   always computed delta `(0,0)` for rotate/mirror (the pivot IS
   `points[0]`, which never moves relative to itself), silently dropping
   every other point's real movement. Fixed to apply the given points
   directly for SEGMENT/RECTANGLE (`start`/`end`) and POLY/BEZIER
   (`points`) — the kinds whose real geometry those fields represent. ARC
   and CIRCLE stay on the old delta-only path (their real geometry isn't
   2-point-representable — writing to their unused `start`/`end` would
   either corrupt an arc's stale bulge point or leave a circle's actual
   `center`/`radius` untouched). Caught mid-fix, not after shipping: an
   ARC-only exclusion broke `sch-setter-parity-verify.mjs`'s existing
   circle-drag test (translate needs the delta path too, to move
   `center`/`radius` together) — re-run confirmed clean once CIRCLE was
   excluded alongside ARC.

Verified via `sch-symbol-body-item-shadow-verify.mjs` against real
`Power_Protection:ESD224DQA` body items (a real pin, circle, and
rectangle — no text item existed in the fixtures used so far, noted
rather than faked): composite-key computation, model lookup, rotate on a
pin and a rectangle (the actual `setPoints()` bug fix), rotate/mirror
no-ops on a circle, and delete removing exactly the right item from the
right array. 21 checks pass. All 12 other `sch-*-verify.mjs` scripts pass
(including the caught regression, fixed before shipping); `tsc --noEmit`
total error count unchanged (118).

## `SymbolFieldsTable` bulk-edit shadow-verify + a code-boundary convention (Phase 4 pass 7, 2026-08-25)

Two things, per explicit user direction. First: a going-forward rule to
keep ported-from-real-KiCad logic visually/structurally separate from
KiOnline-only adapter code (shadow-verify plumbing has no real-KiCad
equivalent — KiCad never had two competing internal representations to
reconcile). Not retrofitted onto passes 1-6.

Second: closed the last schematic-side gesture bucket, after a scope
correction. `UpdatePcbFromSchematic.ts` turned out to never mutate the
schematic at all — it only reads symbols/pins (via
`SchematicConnectivityService`, a purely text-in/text-out engine, no
model awareness) to compute a diff written to the *board*; nothing
schematic-shaped to verify there, confirmed rather than assumed.
`SymbolFieldsTable.ts` (bulk "Edit Symbol Fields" dialog) is the real
target — a genuine multi-sheet edit, which breaks the established
pattern's assumption that `session.getSchematicText()` (the one live
sheet) is the only text that matters. Each sheet is an independent
`KicadSchematic` AST object in a recursive `.sheets` tree off
`KicadProject.mainSchematic` (confirmed: no flat `Map<path, KicadSchematic>`
exists anywhere) — but getting any sheet's current text turned out to be
just `sheet.rootElement.write()`, no new capability needed; `SCH_COMMIT`
already handles "stage N Modify calls, Push once" (pass 4).

New `shared/kicad-model/src/schematic/ShadowVerify.ts` — the first file
under the new code-boundary convention, its own header stating plainly it
ports no real KiCad logic — exports `verifySymbolFieldOpsAgainstModel(preEditText, uuid, ops)`.
`SymbolFieldsTable.commitVerified()` restates `commit()`'s own 3-phase
touched-symbol logic (delete/rename/per-symbol edit) read-only to build
an op list and capture each touched sheet's pre-edit text before calling
the real, unchanged `commit()`, then verifies every touched symbol's
fields against the model for an exact match.

Verified via `sch-fields-table-shadow-verify.mjs` against a real symbol's
fields (delete, rename, plain edit, unknown-uuid case): 17 checks pass.
All 13 other `sch-*-verify.mjs` scripts pass; `tsc --noEmit` total error
count unchanged (118).

## `SCH_COMMIT` undo/redo proven + 3 clone() aliasing bugs (Phase 2, 2026-08-25)

Phase 5 ("retire the AST as live schematic working data") turned out to
have unmet prerequisites — `apps/KiOnline/ModelMigrationPlan.md`'s own
Progress checklist showed Phase 2 ("Undo/redo via SchCommit") still
unchecked. Per explicit user direction, tackled it standalone, before
Phase 5 or Phase 3's own deferred real-save-path cutover.

`SCH_COMMIT.Push()`/`applyUndo()`/`applyRedo()` (ported from real KiCad's
`eeschema/sch_commit.{h,cpp}`) already existed but had never been
exercised end-to-end — every shadow-verify pass in Phase 4 called
`.Modify()`/`.Add()`/`.Remove()`/`.Push()` only, one-way, since every pass
so far was a one-way observational check that never needed to undo
anything.

`SCH_COMMIT.Modify()`'s undo snapshot depends entirely on `cloneItem()`
producing a genuinely independent copy. Reading every relevant `.clone()`
(not just planning to test them) found 3 real, pre-existing bugs, all the
same class of mistake — a shallow reference copy where a deep clone was
needed:
1. `SchematicSymbol.clone()` (`SchematicSymbol.ts:297`): field cloning did
   `n.text = f.text` — a bare reference to the field's mutable `TextAttrs`
   object, not `f.text.cloneText()` (which exists and is used correctly
   by `LibSymbol.clone()`/`SchText.clone()`/`SchTextBox.clone()` in
   sibling files). Since `setText()` mutates `this.text.text` **in
   place**, the "cloned" pre-edit snapshot secretly shared the live
   field's text object — undo-of-a-rename would restore the NEW value,
   not the old one.
2. `SchematicSheet.clone()` (`SchematicSheet.ts:86`): the identical text
   bug for the sheet's own fields, **plus** `c.pins = this.pins.map(p => p)`
   never cloned the pins array at all — bare references, not copies.
3. `SchematicSheetPin` had no `.clone()` method for bug #2's fix to even
   call — added, matching every other item class's convention.

Verified via a new `shared/kicad-model/tests/sch-commit-undo-redo-verify.mjs`
against real fixtures: Add/Remove/Modify each round-trip through
`applyUndo`→`applyRedo` correctly, including the exact cases the 3 bugs
would have broken (a symbol field-text edit, a sheet-with-pins move), a
multi-entry commit (two symbols in one `Push()`) undoing/redoing together,
and repeated undo/redo/undo cycling for idempotency. 33 checks pass. All
14 other `sch-*-verify.mjs` scripts pass; `tsc --noEmit` total error count
unchanged (118). Deliberately NOT wired into the live undo stack in this
pass — `shared/kicad-render/state.ts`'s text-snapshot approach is
untouched; that's separate, later work once this mechanism is trusted.

## First real cutover + a rotation-negation bug (Phase 5, 2026-08-25)

Landed the smallest genuinely-real slice of "the model becomes the live
document": one gesture (`rotateSelected`/`moveSymbolByRef`), both render
and save, AST kept as an always-correct automatic fallback. Chosen over a
full all-gestures cutover after two concrete risks surfaced during
design: rebuilding a model on every repaint would hit per-frame drag
paths this project has carefully kept AST-only for performance, and
trusting the model for save requires every gesture to keep it in sync —
only one does.

Before trusting the model for anything real, reopened the "known"
Symbols 129-vs-150 / Text 179-vs-152 paint-count gap left open since the
first bug-hunt this session — save-safety depends on knowing whether it's
data loss. Checked three independent ways across 7 real fixtures (raw
screen-item counts, symbol uuid sets, round-tripped field values):
**confirmed a pure rendering paint-count discrepancy, not missing
document data.** Clears the real blocking risk; the paint-count
discrepancy itself is untouched, tracked separately.

Writing the new whole-document-completeness test — reparsing a
model-saved document through the REAL AST parser, independent of the
model's own parser, a materially stronger check than every prior pass's
self-consistent round-trip — caught a real, serious bug:
`SchematicSerializer`'s `rotOf()` read the wrong transform component
(`t.b` instead of `t.c`) recovering a symbol's rotation from its
transform matrix. Correct only for 0°/180° (sin=0, masking it in every
prior test, including Phase 3's own round-trip check, which only ever
validated against the model's own parser). Every other rotation came out
negated (90°↔270°) — exactly the class of bug that would have visibly
spun symbols the wrong way the moment this cutover went live, on the very
gesture being cut over. Fixed by deleting the duplicate, buggy function
and reusing `SchematicSymbol.ts`'s own already-correct
`transformRotation()` instead of maintaining two divergent
implementations.

Mechanism: `commitAstMutation()` (`shared/kicad-render/state.ts`) now
invalidates a new `KicadRenderSession.schematicModel` field
unconditionally on every AST mutation — free, correct-by-construction
safety for all ~59 other gestures. `moveSymbolByRefVerified` (Phase 3,
previously purely observational) now has a documented contract change:
on a successful shadow-verify, it repaints from the verified model and
leaves `schematicModel` set, so `getSchematicText()` (now a model-aware
wrapper around the original AST-only logic, extracted unchanged into
`getAstSchematicText()`) serializes from the model until the next edit
invalidates it. Undo/redo needed zero changes — verified explicitly, not
assumed, that model-sourced save text round-trips correctly through the
existing text-snapshot mechanism.

Verified via an extended `sch-move-symbol-shadow-verify.mjs` (8 checks)
plus all 14 other `sch-*-verify.mjs` scripts (no regressions); `tsc
--noEmit` total error count unchanged (118). Live-browser verification
attempted again — still blocked by the same pane-compositing limitation
noted throughout this session; the file loads and renders internally
(confirmed via console output) but clicking a symbol needs
screenshot-based coordinates the environment can't provide. Noted
plainly as unverified visually, not claimed.

## Blanket resync pivot + wiring correctness sweep (2026-08-26)

The narrow one-gesture cutover above was superseded by explicit user
direction (speed over incremental safety): render+save for both
schematic and board are now unconditionally model-first, for every
gesture at once, not just `rotateSelected`. That pivot surfaced a real
"edit silently discarded post-resync" bug class across the highest-
traffic gestures on both document types (property edits, delete,
label/sheet/footprint move-rotate-flip, board drag-commit), since found
and fixed. Full writeup, the exact fix pattern
(`commitSchematicModelMutation`/`commitBoardModelMutation`/
`resyncSchematicAstFromModel`/`resyncBoardAstFromModel`), and the
still-open gaps (symbol-body-item editor, one cosmetic staleness spot)
are tracked in `apps/KiOnline/ModelMigrationPlan.md`'s Phase 5/6 status
notes rather than duplicated here, since this was app-wiring work on
`shared/kicad-render`/`KicadRenderSession.ts`, not a change to the model
layer itself.

