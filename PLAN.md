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
- [ ] **Still not ported (footprint-body graphics)**: `fp_line`/`fp_rect`/`fp_circle`/`fp_arc`/`fp_poly`/`fp_curve`/`fp_text`/`fp_text_box` — a footprint's OWN silkscreen/fab/courtyard graphics are still the loose `FpGraphic` plain-data union (`shared/kicad-model/src/pcb/FpGraphic.ts`), not real EdaItem-backed model items; a dimension embedded inside a footprint body inherits this same gap (confirmed 3 such cases in GigaMicroEPCV2.kicad_pcb). This is the PCB-side analog of what the schematic pass closed for symbol-body shapes vs. root-level ones — same kind of work, not attempted this pass.
- [ ] **Also not attempted**: `gr_ellipse`/`gr_ellipse_arc`/`gr_vector` (rare/legacy board shapes — confirmed absent from both GigaMicroEPCV2.kicad_pcb and the api_kitchen_sink fixture, so no real file to verify against yet), `PCB_TABLE`/`PCB_GROUP` (same deferred treatment as the schematic side's `SchTable`/`SchGroup` — parse/serialize would close the "silently dropped on save" gap but wasn't done this pass).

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
- [x] **`SchTable`/`SchTableCell`** (SCH_TABLE_T/SCH_TABLECELL_T, KiCad 8+ root-level tables) — parse+serialize only; **model rendering deliberately deferred** (`buildTable()` on the AST path is unusually dense — border/separator strokes, per-cell margins/span/fill, ROW/COL/ADDR text-var expansion — chose not to risk it with a rushed model-fallback shim; see SchTable.ts's doc comment). Still closes the "silently dropped/corrupted on save" gap. **Verified on `apps/kicad/demos/jetson-agx-thor-baseboard/power.kicad_sch`**: 1 table, column_count 4, 44 cells, 4 column widths, 11 row heights, border/separator flags, per-cell text/size/span/margins all correct, round-trips.
- [x] **The drawing-sheet/title-block frame border** — found via `apps/KiOnline/ModelMigrationPlan.md`'s Phase 0 shadow-render diff (2026-08-24: 54-item "Frame" layer present in the AST scene, absent from the model scene on `Connectors.kicad_sch`). Closed same day: added `SchTitleBlock` to `SchematicScreen` with parse (`(paper ...)`/`(title_block ...)`) and serialize (also fixed a pre-existing unquoted `(paper A4)` serializer bug found alongside it); `SchematicPainter.buildSchematicFromModel()` now builds a real duck-typed `modelRootShim` for `prepareTextVars()` (replacing a non-functional stub) and calls `buildDrawingSheet()` before `buildDanglingFlags`, matching `build()`'s ordering. **Verified**: `Connectors.kicad_sch` shadow-diff now shows Frame 54=54 (was 54 vs 0); `front-panel-io.kicad_sch` (real, non-default title-block content) confirms title/rev/company/comments parse correctly, `${TITLE}`-family text vars resolve in the rendered frame, and round-trip through serialize→reparse is lossless.
- [ ] **Still not ported**: `SchTable` model-backed rendering (parse/serialize done, see above), schematic-side incremental connectivity (still lower-priority per the whole-project ~100ms build time).
- [ ] **`tsc`/type-safety pass** — still explicitly deferred per user instruction; this pass added more of the same deliberate looseness (`as any` on AST duck-typing, etc.) rather than reducing it.

Verification scripts (committed, run via `npx tsx --tsconfig apps/KiOnline/tsconfig.json <path>` from the repo root):
- `shared/kicad-model/tests/textbox-image-bus-verify.mjs` — text_box/image/bus wiring.
- `shared/kicad-model/tests/sheets-shapes-rulearea-verify.mjs` — sheets, root shapes, rule areas, netclass flags, pin fixes.
- `shared/kicad-model/tests/group-table-verify.mjs` — groups, tables/cells.
- `shared/kicad-model/tests/pcb-position-reference-verify.mjs` — PCB footprint/pad position, reference, track width, uuid stability (the critical-bug-fix regression suite).
- `shared/kicad-model/tests/pcb-graphics-dimensions-verify.mjs` — board-level shapes (line/rect/circle/arc/poly), text/text-box, and all 5 dimension types.
- `shared/kicad-model/tests/titleblock-frame-verify.mjs` — `SchTitleBlock` parse/round-trip and `buildSchematicFromModel()`'s Frame-layer rendering.

