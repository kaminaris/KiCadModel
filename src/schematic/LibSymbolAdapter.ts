/*
 * LibSymbol painter adapter — bridges the kicad-model LibSymbol/SchShape to
 * the kicad-render SchematicPainter's `buildSymbolInstance` contract.
 *
 * The painter expects libSymbols.findSymbolByName(name) to return a LIB_SYMBOL
 * whose getLayers() yields per-unit sub-symbols, each exposing
 * findChildrenByClass(rect/circle/arc/poly/bezier/text/pin) + deconstructSymbolName().
 * This adapter maps the model's flat shape/pin lists onto that shape without a
 * full C++-faithful sub-unit tree (the model keeps unit/bodyStyle on each item).
 *
 * Copyright The KiCad Developers, see AUTHORS.txt for contributors.
 * GPL-2.0-or-later.
 */
import type { Schematic } from './Schematic';
import { LibSymbol } from './LibSymbol';
import { SchShape, SchShapeType } from './SchShape';
import { SchPin } from './SchPin';
import { SchText } from './SchText';
import { iuToMM, schIuScale } from '../core/IuScale';

export interface PainterTextItem {
	value: string;
	getOrigin(): { x: number; y: number; rotation: number };
	getUuid(): string;
	getFont(): { height: number; thickness: number; bold: boolean; italic: boolean };
	getAnchorPoint(): { x: number; y: number };
	getFontColorOverride?(): string | undefined;
}

/** Build the `libSymbols` object the painter's findSymbolByName expects. */
export function buildModelLibSymbols(schematic: Schematic): { findSymbolByName(name: string): unknown } {
	const map = new Map<string, LibSymbol>();
	for (const [k, v] of schematic.symbolLibs) map.set(k, v);

	const find = (name: string): LibSymbol | undefined => {
		const direct = map.get(name);
		if (direct) return direct;
		const i = name.indexOf(':');
		const bare = i >= 0 ? name.slice(i + 1) : name;
		const byBare = map.get(bare);
		if (byBare) return byBare;
		for (const sym of map.values()) {
			if (sym.name === bare || sym.libId === bare || sym.libId === name) return sym;
		}
		return undefined;
	};

	return {
		findSymbolByName(name: string): unknown {
			const sym = find(name);
			return sym ? libSymbolAdapter(sym) : null;
		},
	};
}

function libSymbolAdapter(sym: LibSymbol): unknown {
	return {
		getLayers: () => subUnits(sym),
		getUnitCount: () => sym.unitCount || 1,
		isDerived: () => !!sym.derivedFrom,
		getExtends: () => sym.derivedFrom ?? '',
	};
}

/** One proxy per (unit, bodyStyle) PAIR actually present — matching real
 *  KiCad's own structure exactly (each `(symbol "Name_U_B" ...)` sub-element
 *  in the file IS one such pair; `deconstructSymbolName()`'s result is what
 *  `relevantSubUnits()` filters on for BOTH axes independently, mirroring
 *  `SCH_PAINTER::draw(LIB_SYMBOL*, ...)`'s own per-item filter in
 *  sch_painter.cpp: `unit === 0 || unit === aUnit` AND `bodyStyle === 0 ||
 *  bodyStyle === aBodyStyle`, 0 meaning "common to every unit/style").
 *  Previously ONE proxy per unit number merged every body style's shapes
 *  together unconditionally — correct for the "no alternate style" majority
 *  case, but double-painted every unit that genuinely has distinct content
 *  in more than one body style (real example: Power_Protection:ESD224DQA). */
function subUnits(sym: LibSymbol): unknown[] {
	const pairs = new Set<string>(['0_0']);
	// Pins have no bodyStyle of their own in this model (SchPin doesn't track
	// it — matches real KiCad, a pin is normally shared across body styles);
	// they're conventionally attached to the bodyStyle-1 proxy for their unit
	// (same convention writeLibSymbol() uses on save, confirmed against a
	// real file: `power:GND`'s one pin lives in `(symbol "GND_1_1" ...)`).
	// Bucketing them under bodyStyle 0 like drawings would return the SAME
	// pins from every body-style proxy of that unit once findChildrenByClass
	// stopped merging bodystyles together — doubling every pin.
	for (const p of sym.pins) pairs.add(`${ p.unit || 0 }_1`);
	for (const d of sym.drawings) pairs.add(`${ d.unit || 0 }_0`);
	for (const t of sym.bodyText) pairs.add(`${ t.unit || 0 }_0`);
	for (const [bodyStyle, list] of sym.bodyStyleDrawings) for (const d of list) pairs.add(`${ d.unit || 0 }_${ bodyStyle }`);
	for (const [bodyStyle, list] of sym.bodyStyleText) for (const t of list) pairs.add(`${ t.unit || 0 }_${ bodyStyle }`);
	const parsed = [...pairs].map(key => {
		const [unit, bodyStyle] = key.split('_').map(Number) as [number, number];
		return { unit, bodyStyle };
	});
	// unit 0 first (shared geometry paints before per-unit geometry), then by
	// unit, then by body style.
	parsed.sort((a, b) => a.unit - b.unit || a.bodyStyle - b.bodyStyle);
	return parsed.map(({ unit, bodyStyle }) => subUnitProxy(sym, unit, bodyStyle));
}

function subUnitProxy(sym: LibSymbol, unit: number, bodyStyle: number): unknown {
	return {
		deconstructSymbolName: (): { unit: number; deMorgan: number } => ({ unit, deMorgan: bodyStyle }),
		findChildrenByClass: (cls: any): unknown[] => {
			const kind = classNameOf(cls);
			// Return the shapes/pins/text that the painter's builder consumes,
			// each carrying the mm accessors it expects. Only this ONE
			// (unit, bodyStyle) pair's own content — relevantSubUnits() already
			// decided which pairs are relevant for the placed instance.
			const items: unknown[] = [];
			if (kind === 'rect' || kind === 'circle' || kind === 'arc' || kind === 'polyline' || kind === 'bezier') {
				const source = bodyStyle === 0 ? sym.drawings : (sym.bodyStyleDrawings.get(bodyStyle) ?? []);
				for (const d of source) {
					if (d.unit !== unit) continue;
					if (shapeKindName(d.shapeKind) === kind) items.push(d);
				}
			} else if (kind === 'text') {
				// Symbol-BODY text graphics (gate markings like "&"/"≥1", pin-
				// count labels) — NOT Reference/Value/etc property fields
				// (those render separately via SchematicSymbol.getVisibleProperties()).
				// Previously this branch returned sym.fields instead — the
				// wrong data source entirely, and body text wasn't modeled at
				// all yet, so it always came back empty regardless.
				const source = bodyStyle === 0 ? sym.bodyText : (sym.bodyStyleText.get(bodyStyle) ?? []);
				for (const t of source) {
					if (t.unit !== unit) continue;
					items.push(bodyTextAdapter(t));
				}
			} else if (kind === 'pin') {
				// Only the bodyStyle-1 proxy for this unit returns pins (see
				// subUnits()'s own comment) — every OTHER body-style proxy of
				// the same unit would otherwise return the identical pins too.
				if (bodyStyle !== 1) return items;
				for (const p of sym.pins) {
					if (p.unit !== 0 && p.unit !== unit) continue;
					items.push(p);
				}
			}
			return items;
		},
	};
}

/** Identify which painter class a given class reference is by its name. */
function classNameOf(cls: any): string {
	if (!cls) return '';
	const name = (cls as { name?: string }).name ?? '';
	if (/\[object.*(Rect|Rectangle)/i.test(name)) return 'rect';
	if (/Circle/i.test(name)) return 'circle';
	if (/Arc/i.test(name)) return 'arc';
	if (/Polyline/i.test(name)) return 'polyline';
	if (/Bezier/i.test(name)) return 'bezier';
	if (/Text/i.test(name)) return 'text';
	if (/Pin/i.test(name)) return 'pin';
	return name.toLowerCase();
}

function shapeKindName(k: SchShapeType): string {
	switch (k) {
		case SchShapeType.RECTANGLE: return 'rect';
		case SchShapeType.CIRCLE: return 'circle';
		case SchShapeType.ARC: return 'arc';
		case SchShapeType.POLY: return 'polyline';
		case SchShapeType.BEZIER: return 'bezier';
		default: return 'line';
	}
}

/** Wrap a model symbol-body SchText as a painter text item. Schematic IU is
 *  1e4/mm (SCH_IU_PER_MM), not the PCB scale (1e6) this hardcoded — every
 *  library-body text item (gate markings like "&"/">=1", pin-function
 *  labels, etc.) rendered 100x too close to the symbol's own local origin.
 *  Same bug, same fix, as SchematicSymbol/SchPin/SchText's own
 *  getOrigin()/getFont(). */
function bodyTextAdapter(t: SchText): PainterTextItem {
	return {
		value: t.getText(),
		getOrigin: () => ({ x: iuToMM(schIuScale, t.getPos().x), y: iuToMM(schIuScale, t.getPos().y), rotation: t.text.rotation ?? 0 }),
		getUuid: () => t.uuid.asString(),
		getFont: () => ({ height: iuToMM(schIuScale, Math.max(t.text.size.x, t.text.size.y)) || 1.27, thickness: 0.15, bold: t.text.isBold, italic: t.text.isItalic }),
		getAnchorPoint: () => ({ x: 0.5, y: 0.5 }),
	};
}

export type { SchShape, SchPin };
