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
import { SchField } from './SchText';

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

/** Per-unit sub-symbol proxies (unit 0 = shared; plus units 1..unitCount). */
function subUnits(sym: LibSymbol): unknown[] {
	const units = new Set<number>([0, ...sym.pins.map(p => p.unit), ...sym.drawings.map(d => d.unit)]);
	const list: number[] = [];
	for (const u of units) if (u !== 0) list.push(u);
	list.sort((a, b) => a - b);
	const out: unknown[] = [];
	// unit 0 (shared) first so shared geometry paints before per-unit geometry
	out.push(subUnitProxy(sym, 0));
	for (const u of list) out.push(subUnitProxy(sym, u));
	if (out.length > 0 && list.length === 0) { /* only shared */ }
	return out;
}

function subUnitProxy(sym: LibSymbol, unit: number): unknown {
	return {
		deconstructSymbolName: (): { unit: number; deMorgan: number } => ({ unit, deMorgan: 1 }),
		findChildrenByClass: (cls: any): unknown[] => {
			const kind = classNameOf(cls);
			// Return the shapes/pins that the painter's builder consumes, each
			// carrying the mm accessors it expects.
			const items: unknown[] = [];
			if (kind === 'rect' || kind === 'circle' || kind === 'arc' || kind === 'polyline' || kind === 'bezier') {
				for (const d of sym.drawings) {
					if (d.unit !== 0 && d.unit !== unit) continue;
					const dk = shapeKindName(d.shapeKind);
					if (dk === kind) items.push(d);
				}
			} else if (kind === 'text') {
				for (const f of sym.fields) items.push(fieldTextAdapter(f));
			} else if (kind === 'pin') {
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

/** Wrap a model field as a painter text item (symbol body `text` = field). */
function fieldTextAdapter(f: SchField): PainterTextItem {
	return {
		value: f.getText(),
		getOrigin: () => ({ x: f.pos.x / 1e6, y: f.pos.y / 1e6, rotation: f.text.rotation ?? 0 }),
		getUuid: () => f.uuid.asString(),
		getFont: () => ({ height: Math.max(f.text.size.x, f.text.size.y) / 1e6 || 1.27, thickness: 0.15, bold: f.text.isBold, italic: f.text.isItalic }),
		getAnchorPoint: () => ({ x: 0.5, y: 0.5 }),
	};
}

export type { SchShape, SchPin };
