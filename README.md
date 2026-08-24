# kicad-model

KiCad-parity **domain model** for KiOnline — the typed, unit-normalized, indexed
document model that `kicad-io`'s S-expression parse tree is *not*.

```
file (.kicad_pcb / .kicad_sch, mm / mils)
   │  kicad-io (grammar/AST — kept, parser only)
   ▼
KicadElement AST  ──►  kicad-model  ──►  kicad-render (painters, scenes)
                     (Board / Schematic)   │
                          │                ├─ connectivity / ratsnest / routing
                          │                └─ editing (commit / undo)
                          ▼
                     serializer → file
```

- **Single domain model** — typed `EdaItem` hierarchy, ownership/containment,
  methods (bbox, transform, hit-test), like KiCad's `EDA_ITEM` / `BOARD` /
  `SCHEMATIC` world.
- **Units normalized to IU (nanometers)** at the IO boundary (`schIUScale` parity);
  no consumer ever converts mm/mils.
- **Indexes as first-class data** — UUID cache, nets (`NetInfoList`),
  connectivity, spatial index — built once, maintained incrementally.
- **File format is one serialization, never the model.** `kicad-io`'s parser
  stays as the S-expr front-end; `BoardBuilder`/`BoardSerializer` are the
  `PCB_IO`-style boundary (schematic equivalents later).
- **Editing model** — KiCad's `BOARD_COMMIT`-style staged add/remove/change +
  undo, replacing today's mutate-AST / re-parse-text round-trips
  (`apps/KiOnline/src/app/SessionController.ts:823`).

Progress is tracked in [`PLAN.md`](./PLAN.md).
