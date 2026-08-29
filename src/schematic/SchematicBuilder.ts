/*
 * SchematicBuilder — KicadElement AST → Schematic model (the eeschema side of
 * Phase 2's builder pattern). Mirrors BoardBuilder: the kicad-io parser is the
 * tokenizer/front-end; this maps the resulting AST onto the typed Schematic
 * world (lib symbols, placed symbol instances, sheets, and screen items).
 *
 * Copyright The KiCad Developers, see AUTHORS.txt for contributors.
 * GPL-2.0-or-later.
 */
import { Schematic } from './Schematic';
import { SchematicSheet } from './SchematicSheet';
import { SchematicSheetPin } from './SchematicSheetPin';
import { SchematicScreen } from './SchematicScreen';
import { SchematicItem } from './SchematicItem';
import { SchematicSymbol, SymbolTransform } from './SchematicSymbol';
import { LibSymbol } from './LibSymbol';
import { SchPin, orientationFromRotationDeg } from './SchPin';
import { TextAttrs, SchTextBase, SchTextJustify, SchTextVJustify } from './SchTextBase';
import { SchText } from './SchText';
import { SchField } from './SchField';
import { SchTextBox, SchRgba } from './SchTextBox';
import { SchImage } from './SchImage';
import { SchRuleArea } from './SchRuleArea';
import { SchGroup } from './SchGroup';
import { SchTable } from './SchTable';
import { SchTableCell } from './SchTableCell';
import { SchShape, SchShapeType, SchLine } from './SchShape';
import { SchWire } from './SchWire';
import { SchBusEntry } from './SchBusEntry';
import { SchLabel, SchLabelBase, SchGlobalLabel, SchHierLabel, SchDirectiveLabel } from './SchLabel';
import { SchJunction } from './SchJunction';
import { SchNoConnect } from './SchNoConnect';
import { SchLayerId } from './types';
import { Vec2i } from '../core/Vec2i';
import { Box2i } from '../core/Box2i';
import { schIuScale, mmToIU, iuToMM } from '../core/IuScale';
import { KicadUuid } from '../core/KicadUuid';
import {
	ElectricalPinType, GraphicPinShape, PinOrientation, FieldT,
	getCanonicalElectricalTypeName, electricalTypeFromName, graphicShapeFromName,
} from './types';
import type { KicadElement } from '@kicad-io/KicadElement';
import { KicadElementSheet } from '@kicad-io/KicadElementSheet';
import type { KicadElementSymbol } from '@kicad-io/KicadElementSymbol';

const IU = (mm: number) => mmToIU(schIuScale, mm);

/** Read a numeric or string attribute. */
function attr(el: KicadElement | undefined, i: number): number | string | boolean | undefined {
	return el?.attributes?.[i]?.value;
}

/** Read a coordinate element that stores .x/.y after afterParse() (e.g.
 *  KicadElementXY/KicadElementAt), falling back to attributes. */
function coordPair(el: any): { x?: number; y?: number } | null {
	if (!el) return null;
	const x = typeof el.x === 'number' ? el.x : el.attributes?.[0]?.value;
	const y = typeof el.y === 'number' ? el.y : el.attributes?.[1]?.value;
	return {
		x: typeof x === 'number' ? x : undefined,
		y: typeof y === 'number' ? y : undefined,
	};
}

/** Read a child element's string value (many typed elements move the value
 *  from attributes into a `.value`/.data/.uuid member during afterParse() —
 *  KicadElementUUID in particular stores it as `.uuid`, not `.value`, so
 *  every `(uuid ...)` lookup depends on this checking that field too). */
function stringValue(c: any): string | undefined {
	if (!c) return undefined;
	const v = c.value !== undefined ? c.value
		: c.data !== undefined ? (c.data as string | { asString(): string })
			: c.uuid !== undefined ? (c.uuid as string) : undefined;
	if (typeof v === 'string') return v;
	if (v && typeof (v as { asString(): string }).asString === 'function') return (v as { asString(): string }).asString();
	return c.attributes?.[0]?.value !== undefined ? String(c.attributes[0].value) : undefined;
}

/** Read a `(at x y [rot])` child into numbers (KicadElementAt stores coords in
 *  `.x`/`.y`/`.rotation` after afterParse() — attributes are cleared). */
function parseAt(el: KicadElement): { x?: number; y?: number; rotation?: number } | null {
	const at = el.findFirstChildByName('at') as any;
	if (!at) return null;
	const x = at.x ?? at.attributes?.[0]?.value;
	const y = at.y ?? at.attributes?.[1]?.value;
	const rotation = at.rotation ?? at.attributes?.[2]?.value;
	return {
		x: typeof x === 'number' ? x : undefined,
		y: typeof y === 'number' ? y : undefined,
		rotation: typeof rotation === 'number' ? rotation : undefined,
	};
}

/** Find a child by name and read the value of a nested name child.
 *  KicadElementBoolean-typed children (in_bom/on_board/dnp/exclude_from_sim/
 *  duplicate_pin_numbers_are_jumpers/...) store a real boolean in `.value`,
 *  which `String()` would turn into "true"/"false" — every caller here
 *  compares against the file's own "yes"/"no" vocabulary, so normalize. */
function childValue(el: KicadElement, name: string): string | undefined {
	const c = el.findFirstChildByName(name) as any;
	if (!c) return undefined;
	const v = c.value !== undefined ? c.value : c.attributes?.[0]?.value;
	if (typeof v === 'boolean') return v ? 'yes' : 'no';
	return v !== undefined ? String(v) : undefined;
}

export class SchematicBuilder {
	/** Loader for a referenced sub-sheet: given its relative file name, return
	 *  the child's full Schematic (already recursively loaded) or null. */
	constructor(private subSheetLoader?: (fileName: string) => Schematic | null) {}

	build(root: KicadElement): Schematic {
		const sch = new Schematic();
		const versionEl = root.findFirstChildByName('version') as any;
		const v = Number(versionEl?.value ?? versionEl?.attributes?.[0]?.value);
		sch.version = Number.isFinite(v) ? v : 0;
		// uuid/paper handled by caller if needed; parse lib_symbols.
		this.parseLibSymbols(root, sch);
		this.parseRootItems(root, sch);
		sch.refreshHierarchy();
		return sch;
	}

	/** `(paper "A4")` (generic, not a registered typed class — attributes
	 *  stay raw) and `(title_block (title "..")(date "..")(rev "..")
	 *  (company "..")(comment N ".."))` — the latter's own child classes
	 *  (KicadElementTitle/Date/Rev/Company/Comment) already correctly move
	 *  their value into `.value` on afterParse() per kicad-io's own doc
	 *  comment on KicadElementTitleBlock. */
	private parsePaperAndTitleBlock(root: KicadElement, screen: SchematicScreen): void {
		const paperEl = root.findFirstChildByName('paper') as any;
		const paperName = paperEl?.attributes?.[0]?.value;
		if (typeof paperName === 'string') screen.page.name = paperName;
		const tbEl = root.findFirstChildByName('title_block') as any;
		if (!tbEl) return;
		if (typeof tbEl.getTitle === 'function') {
			screen.titleBlock.title = tbEl.getTitle();
			screen.titleBlock.date = tbEl.getDate();
			screen.titleBlock.rev = tbEl.getRev();
			screen.titleBlock.company = tbEl.getCompany();
			for (let i = 1; i <= 9; i++) {
				const c = tbEl.getComment(i);
				if (c) screen.titleBlock.comments.set(i, c);
			}
		}
	}

	// --- library symbols ----------------------------------------------------
	private parseLibSymbols(root: KicadElement, sch: Schematic): void {
		const libSymbolsEl = root.findFirstChildByName('lib_symbols');
		if (!libSymbolsEl) return;
		for (const symEl of libSymbolsEl.findChildrenByName('symbol')) {
			const sym = this.buildLibSymbol(symEl);
			if (sym) sch.addLibSymbol(sym);
		}
	}

	buildLibSymbol(symEl: any): LibSymbol | null {
		const sym = new LibSymbol();
		const name = symEl.symbolName ?? symEl.attributes?.[0]?.value ?? '';
		sym.name = name;
		sym.libId = name; // Library:Name when a library prefix exists
		const libId = symEl.getLibId?.();
		if (libId) sym.libId = libId;
		const ext = symEl.getExtends?.();
		if (ext) sym.derivedFrom = ext;
		const unitCount = symEl.getUnitCount?.() ?? 1;
		sym.unitCount = Math.max(1, unitCount);
		sym.inBom = childValue(symEl, 'in_bom') !== 'no';
		sym.excludeFromSim = childValue(symEl, 'exclude_from_sim') === 'yes';
		sym.duplicatePinNumbersAreJumpers = childValue(symEl, 'duplicate_pin_numbers_are_jumpers') === 'yes';
		sym.pinNumbersHidden = symEl.arePinNumbersHidden?.() ?? false;
		sym.pinNamesHidden = symEl.arePinNameLabelsHidden?.() ?? false;
		sym.pinNameOffset = symEl.getPinNameOffset?.() ?? 0;
		sym.associatedFootprints = symEl.getFPFilters?.() ?? [];

		// Pins: KiCad stores `(pin (number "1") (name "A") (type "input") (shape? ) (at x y) (length L) ...)` —
		// NO `(unit ...)` child on the pin element itself (confirmed against
		// a real file); like body shapes, a pin's unit/body-style come
		// entirely from which `(symbol "LibName_UNIT_BODYSTYLE" ...)`
		// sub-element it's nested inside (parsePin's own `(unit ...)` read
		// is dead code for real files — kept for any synthetic/legacy input
		// that might still use it). Real pins are always nested this way,
		// so the authoritative scan is inside the nested-symbol loop below
		// (which sets pin.unit/bodyStyle from the wrapper's own name,
		// exactly like it already does for shapes); this flat, DIRECT-child-
		// only scan is only the legacy/synthetic fallback for a pin placed
		// straight under the outer element, same fallback shape the shape/
		// text loop below already has. Was `findAllChildrenByName` (a
		// recursive scan) — that silently gave every pin unit 0 regardless
		// of its real containing unit (whichever value the nested loop
		// below would separately compute never got applied, since this
		// flat scan claimed every pin first), a real bug for any multi-unit
		// symbol, independent of body-graphics rendering.
		for (const pinEl of symEl.findChildrenByName('pin')) {
			const pin = new SchPin(sym);
			this.parsePin(pinEl, pin);
			sym.pins.push(pin);
		}

		// Fields (properties)
		for (const propEl of symEl.findAllChildrenByName('property')) {
			this.parseProperty(propEl, sym);
		}

		// Body shapes (line/rect/circle/arc/poly on a body style). Real KiCad
		// ALWAYS nests these inside a `(symbol "LibName_UNIT_BODYSTYLE" ...)`
		// sub-element (confirmed against a real file — even a trivial
		// single-unit power symbol like power:GND wraps its one polyline in
		// `(symbol "GND_0_1" (polyline ...))`), never as a direct child of
		// the outer `(symbol "Library:Name" ...)` — the old direct-children-
		// only scan here NEVER matched a real symbol's body shapes at all,
		// silently rendering every symbol as pins with no body outline on
		// the model path. Found via a live-browser check against a real
		// project (a hand-picked test fixture had never exercised this).
		// Only a handful of legacy/synthetic symbols (if any) put shapes
		// directly under the outer element, so that flat case is still
		// handled as a fallback.
		for (const child of symEl.children) {
			if (['line', 'rectangle', 'circle', 'arc', 'polyline', 'bezier'].includes(child.name)) {
				const shape = this.parseShape(child, sym);
				if (shape) sym.drawings.push(shape);
			}
			else if (child.name === 'text') {
				const text = this.parseSymbolBodyText(child, sym, 0, 0);
				if (text) sym.bodyText.push(text);
			}
			else if (child.name === 'symbol') {
				const { unit, deMorgan } = typeof child.deconstructSymbolName === 'function'
					? child.deconstructSymbolName() : { unit: 0, deMorgan: 0 };
				for (const shapeEl of child.children) {
					if (shapeEl.name === 'pin') {
						const pin = new SchPin(sym);
						this.parsePin(shapeEl, pin);
						pin.unit = unit;
						pin.bodyStyle = deMorgan;
						sym.pins.push(pin);
						continue;
					}
					if (shapeEl.name === 'text') {
						const text = this.parseSymbolBodyText(shapeEl, sym, unit, deMorgan);
						if (!text) continue;
						if (deMorgan === 0) sym.bodyText.push(text);
						else {
							const list = sym.bodyStyleText.get(deMorgan) ?? [];
							list.push(text);
							sym.bodyStyleText.set(deMorgan, list);
						}
						continue;
					}
					if (!['line', 'rectangle', 'circle', 'arc', 'polyline', 'bezier'].includes(shapeEl.name)) continue;
					const shape = this.parseShape(shapeEl, sym);
					if (!shape) continue;
					shape.unit = unit;
					shape.bodyStyle = deMorgan;
					if (deMorgan === 0) sym.drawings.push(shape);
					else {
						const list = sym.bodyStyleDrawings.get(deMorgan) ?? [];
						list.push(shape);
						sym.bodyStyleDrawings.set(deMorgan, list);
					}
				}
			}
		}
		sym.rebuildPinIndex();
		return sym;
	}

	/** `(text ["private"] "value" (at X Y ANGLE) (effects ...))` — a symbol
	 *  BODY text graphic (gate markings like "&"/"≥1", pin-count labels),
	 *  real KiCad reuses SCH_TEXT for this (no separate LIB_TEXT class) with
	 *  `SetLayer(LAYER_DEVICE)`/`SetUnit`/`SetBodyStyle` — confirmed against
	 *  `sch_io_kicad_sexpr_parser.cpp`'s `parseSymbolText()`. NOT a property
	 *  field (Reference/Value/etc — those are `(property ...)`, parsed
	 *  separately into `sym.fields`). */
	private parseSymbolBodyText(el: any, parent: LibSymbol, unit: number, bodyStyle: number): SchText | null {
		const value = el.value ?? el.attributes?.[0]?.value;
		if (typeof value !== 'string') return null;
		const text = new SchText(parent);
		text.unit = unit;
		text.bodyStyle = bodyStyle;
		text.setText(value);
		const ap = parseAt(el);
		if (ap && ap.x !== undefined && ap.y !== undefined) {
			text.setPosition(new Vec2i(IU(ap.x), IU(ap.y)));
			text.text.rotation = ap.rotation ?? 0;
		}
		const sizeEl = el.findFirstChildByName?.('effects')?.findFirstChildByName?.('font')
			?.findFirstChildByName?.('size') as any;
		if (sizeEl) {
			const sx = sizeEl.width ?? sizeEl.attributes?.[0]?.value;
			const sy = sizeEl.height ?? sizeEl.attributes?.[1]?.value;
			if (typeof sx === 'number' && typeof sy === 'number') text.text.size = new Vec2i(IU(sx), IU(sy));
		}
		const font = el.findFirstChildByName?.('effects')?.findFirstChildByName?.('font') as any;
		if (font?.findFirstChildByName?.('bold')?.value) text.text.isBold = true;
		if (font?.findFirstChildByName?.('italic')?.value) text.text.isItalic = true;
		return text;
	}

	private parsePin(pinEl: any, pin: SchPin): void {
		const number = childValue(pinEl, 'number') ?? '';
		const name = childValue(pinEl, 'name') ?? '';
		pin.number = number;
		pin.name = name;
		// `(pin <electricalType> <shape> (at ...) ...)` — type/shape are the
		// pin element's own bare attributes[0]/[1], NOT `(type)`/`(shape)`
		// children (KicadElementPin has no afterParse, so attributes survive).
		const type = (pinEl.attributes?.[0]?.value as string | undefined) ?? 'unspecified';
		pin.electricalType = electricalTypeFromName(type);
		const shape = pinEl.attributes?.[1]?.value as string | undefined;
		if (shape) pin.shape = graphicShapeFromName(shape);
		// `(length ...)`/`(unit ...)` are KicadElementNumeric — attributes
		// clear into `.value`, same gotcha as elsewhere in this file.
		// Was `Math.round(len * 1e6)` — the PCB IU scale, not schematic's
		// (1e4/mm, same as the `IU()` helper used for pin.pos two lines
		// below). This alone stored pin.length 100x too large in IU terms;
		// paired with SchPin.getLength()'s OWN matching `/1e6` bug (now
		// fixed, see SchPin.ts) the two cancelled out to read back the
		// correct mm value by coincidence — fixing only one side without
		// the other would have made pins render 100x too LONG instead.
		const len = (pinEl.findFirstChildByName('length') as any)?.value;
		if (typeof len === 'number') pin.length = IU(len);
		const unit = (pinEl.findFirstChildByName('unit') as any)?.value;
		if (typeof unit === 'number') pin.unit = unit;
		const alt = pinEl.findFirstChildByName('alt')?.attributes?.[0]?.value;
		if (typeof alt === 'string' && alt) pin.name = alt || pin.name;
		// A hidden pin's bare `hide` token lands as a 3rd bare attribute
		// (after electricalType/shape) — pin has no `(hide ...)` child.
		pin.hidden = pinEl.attributes?.some((a: any) => a?.value === 'hide') ?? false;
		const ap = parseAt(pinEl);
		if (ap && ap.x !== undefined && ap.y !== undefined) pin.setPosition(new Vec2i(IU(ap.x), IU(ap.y)));
		if (ap && ap.rotation !== undefined) pin.orientation = orientationFromRotationDeg(ap.rotation);
		const uid = stringValue(pinEl.findFirstChildByName('uuid'));
		if (uid) pin.uuid = KicadUuid.fromString(uid);
	}

	private parseProperty(propEl: any, owner: { fields: SchField[] }): void {
		const fieldName = propEl.propertyName ?? propEl.attributes?.[0]?.value ?? '';
		const value = propEl.propertyValue ?? propEl.attributes?.[1]?.value ?? '';
		const f = new SchField(null, fieldIdFromName(fieldName), undefined);
		f.name = fieldName;
		f.setText(value);
		const ap = parseAt(propEl);
		if (ap && ap.x !== undefined && ap.y !== undefined) {
			f.setPosition(new Vec2i(IU(ap.x), IU(ap.y)));
			f.text.rotation = ap.rotation ?? 0;
		}
		const effects = propEl.findFirstChildByName?.('effects') as any;
		const font = effects?.findFirstChildByName?.('font');
		const sizeEl = font?.findFirstChildByName?.('size');
		if (sizeEl && typeof sizeEl.width === 'number' && typeof sizeEl.height === 'number') {
			f.text.size = new Vec2i(IU(sizeEl.width), IU(sizeEl.height));
		}
		// `(hide yes)` is a direct child of `(property ...)` itself — a
		// SIBLING of `(effects ...)`, not nested inside it (confirmed against
		// a real file: `power:GND`'s Reference property has `(at ..)(show_name
		// no)(do_not_autoplace no)(hide yes)(effects ...)` all as one flat
		// list). Checking `effects?.findFirstChildByName('hide')` — one
		// nesting level too deep — never found it, so EVERY field on EVERY
		// symbol silently reported `isVisible: true` regardless of what the
		// file actually said, inflating (or wrongly suppressing, for the
		// inverse case) every visible-field text render on the model path.
		const hideEl = propEl.findFirstChildByName?.('hide') as any;
		if (hideEl?.value === true || hideEl?.attributes?.[0]?.value === true || hideEl?.attributes?.[0]?.value === 'yes') {
			f.text.isVisible = false;
		}
		if (font?.findFirstChildByName?.('bold')?.value) f.text.isBold = true;
		if (font?.findFirstChildByName?.('italic')?.value) f.text.isItalic = true;
		owner.fields.push(f);
	}

	/** Parse a graphic shape child (line/rect/circle/arc/poly/bezier). */
	private parseShape(shapeEl: any, parent: any): SchShape | null {
		const s = new SchShape(parent);
		const pts = shapeEl.findChildrenByName('pts');
		switch (shapeEl.name) {
			case 'line':
				s.shapeKind = SchShapeType.SEGMENT;
				break;
			case 'rectangle':
				s.shapeKind = SchShapeType.RECTANGLE;
				break;
			case 'circle':
				s.shapeKind = SchShapeType.CIRCLE;
				break;
			case 'arc':
				s.shapeKind = SchShapeType.ARC;
				break;
			case 'polyline':
				s.shapeKind = SchShapeType.POLY;
				break;
			case 'bezier':
				s.shapeKind = SchShapeType.BEZIER;
				break;
			default:
				return null;
		}
		if (s.shapeKind === SchShapeType.CIRCLE) {
			// `(circle (center x y) (radius r) ...)` — NOT (start)/(end) like
			// every other shape; radius is a scalar, stored as a point on the
			// circle at distance r along +x so getRadius()'s hypot recovers it.
			const center = coordPair(shapeEl.findFirstChildByName('center'));
			if (center && center.x !== undefined && center.y !== undefined) {
				s.center = new Vec2i(IU(center.x), IU(center.y));
			}
			const radiusEl = shapeEl.findFirstChildByName('radius') as any;
			const r = radiusEl?.value ?? radiusEl?.attributes?.[0]?.value;
			if (typeof r === 'number') s.radius = new Vec2i(s.center.x + IU(r), s.center.y);
		}
		else if (s.shapeKind === SchShapeType.ARC) {
			// `(arc (start x y) (mid x y) (end x y) ...)` — mid is stored into
			// `center` (repurposed field), matching getStartMidEnd()'s own
			// fallback (`points.length<3 ? center : points[1]`) with no
			// further changes needed there.
			const start = coordPair(shapeEl.findFirstChildByName('start'));
			if (start && start.x !== undefined && start.y !== undefined) s.start = new Vec2i(IU(start.x), IU(start.y));
			const mid = coordPair(shapeEl.findFirstChildByName('mid'));
			if (mid && mid.x !== undefined && mid.y !== undefined) s.center = new Vec2i(IU(mid.x), IU(mid.y));
			const end = coordPair(shapeEl.findFirstChildByName('end'));
			if (end && end.x !== undefined && end.y !== undefined) s.end = new Vec2i(IU(end.x), IU(end.y));
		}
		else {
			const st = coordPair(shapeEl.findFirstChildByName('start'));
			if (st && st.x !== undefined && st.y !== undefined) s.start = new Vec2i(IU(st.x), IU(st.y));
			const en = coordPair(shapeEl.findFirstChildByName('end'));
			if (en && en.x !== undefined && en.y !== undefined) s.end = new Vec2i(IU(en.x), IU(en.y));
		}
		for (const p of pts) {
			// `(pts (xy ..)(xy ..)...)` — a `pts` container can hold MANY xy
			// children; findFirstChildByName() here only ever captured the
			// first one, silently truncating every multi-point polyline/
			// bezier/wire-with-bends down to a single point.
			for (const xyEl of p.findChildrenByName('xy')) {
				const xy = coordPair(xyEl);
				if (xy && xy.x !== undefined && xy.y !== undefined) s.points.push(new Vec2i(IU(xy.x), IU(xy.y)));
			}
		}
		const strokeEl = shapeEl.findFirstChildByName('stroke') as any;
		if (strokeEl) {
			const w = strokeEl.findFirstChildByName('width')?.value;
			if (typeof w === 'number') s.strokeWidth = IU(w);
			const t = strokeEl.findFirstChildByName('type')?.attributes?.[0]?.value;
			if (typeof t === 'string') s.strokeType = t;
			s.strokeColor = parseColorChild(strokeEl);
		}
		const fillEl = shapeEl.findFirstChildByName('fill') as any;
		if (fillEl) {
			const t = fillEl.findFirstChildByName('type')?.attributes?.[0]?.value;
			if (t === 'none' || t === 'outline' || t === 'background' || t === 'color') s.fillType = t;
			s.filled = s.fillType !== 'none';
			s.fillColor = parseColorChild(fillEl);
		}
		const uid = stringValue(shapeEl.findFirstChildByName('uuid'));
		if (uid) s.uuid = KicadUuid.fromString(uid);
		return s;
	}

	// --- root items ---------------------------------------------------------
	private parseRootItems(root: KicadElement, sch: Schematic): void {
		if (sch.rootSheet.screen === null) {
			sch.rootSheet.screen = new SchematicScreen(sch.rootSheet);
		}
		const screen = sch.rootSheet.screen;
		this.parsePaperAndTitleBlock(root, screen);
		const instancePaths: Record<string, string> = {};

		// collect `(instances (path ...))` and `(sheet_instances (path ...))`
		const instancesEl = root.findFirstChildByName('instances');
		if (instancesEl) {
			for (const pathEl of instancesEl.findAllChildrenByName('path')) {
				const path = childValue(pathEl, 'path') ?? attr(pathEl, 0) ?? '';
				const ref = childValue(pathEl, 'reference') ?? '';
				const unit = pathEl.findFirstChildByName('unit')?.attributes?.[0]?.value;
				if (typeof path === 'string' && path) {
					screen.symbolInstances.set(path, [{ reference: ref, unit: typeof unit === 'number' ? unit : 1 }]);
				}
			}
		}

		for (const child of root.children) {
			if (child.name === 'symbol' && (child as any).getLibId) {
				this.parsePlacedSymbol(child as any, screen, sch);
			}
			else if (child.name === 'sheet') {
				this.parseSheet(child as any, sch, screen);
			}
			else if (child.name === 'bus_alias') {
				this.parseBusAlias(child, screen);
			}
			else {
				const item = this.parseGenericItem(child, screen);
				if (item) screen.append(item);
			}
		}
	}

	private parsePlacedSymbol(symEl: KicadElementSymbol, screen: SchematicScreen, sch: Schematic): void {
		const s = new SchematicSymbol(screen);
		const uid = stringValue(symEl.findFirstChildByName('uuid'));
		if (uid) s.uuid = KicadUuid.fromString(uid);
		const libId = symEl.getLibId() ?? symEl.symbolName ?? '';
		s.libId = libId;
		const libSym = sch.getLibSymbol(libId);
		if (!libSym) {
			// try by name only
			const byName = sch.getLibSymbol(symEl.symbolName ?? '');
			s.libSymbol = byName ?? null;
		} else {
			s.libSymbol = libSym;
		}
		// position + rotation
		const ap = parseAt(symEl as unknown as KicadElement);
		if (ap && ap.x !== undefined && ap.y !== undefined) {
			s.setPosition(new Vec2i(IU(ap.x), IU(ap.y)));
			if (ap.rotation !== undefined) {
				const rad = (ap.rotation * Math.PI) / 180;
				s.transform.a = Math.round(Math.cos(rad));
				s.transform.b = Math.round(-Math.sin(rad));
				s.transform.c = Math.round(Math.sin(rad));
				s.transform.d = Math.round(Math.cos(rad));
			}
		}
		const mir = symEl.getMirror?.();
		if (mir) s.transform.mirrorX = mir === 'x';
		// `(convert N)`/`(body_style N)` (legacy token: convert) — which De
		// Morgan/alternate body style this instance shows. Confirmed against
		// `sch_io_kicad_sexpr_parser.cpp`: parsed directly on the placed
		// symbol element, defaults to BASE=1 when absent (SchematicSymbol's
		// own constructor default).
		const bodyStyleEl = symEl.findFirstChildByName?.('body_style') ?? symEl.findFirstChildByName?.('convert');
		const bodyStyleRaw = (bodyStyleEl as any)?.value ?? bodyStyleEl?.attributes?.[0]?.value;
		if (typeof bodyStyleRaw === 'number') s.activeBodyStyle = bodyStyleRaw;
		// fields
		for (const propEl of symEl.findAllChildrenByName('property')) {
			this.parseProperty(propEl, s);
		}
		// instance annotations (unit/reference) via typed accessors
		for (const instEl of symEl.findAllChildrenByName('instances')) {
			for (const projectEl of instEl.findChildrenByName('project')) {
				const projectName = String(projectEl.attributes?.[0]?.value ?? '');
				for (const pathEl of projectEl.findChildrenByName('path')) {
					const path = (pathEl as any).pathValue ?? String(pathEl.attributes?.[0]?.value ?? '');
					const refEl = pathEl.findFirstChildByName('reference') as any;
					const reference = String(refEl?.value ?? refEl?.attributes?.[0]?.value ?? '');
					const unitEl = pathEl.findFirstChildByName('unit') as any;
					const unit = typeof unitEl?.value === 'number' ? unitEl.value
						: typeof unitEl?.attributes?.[0]?.value === 'number' ? unitEl.attributes[0].value : 1;
					s.instances.push({
						path, reference, unit: unit,
						projectName, dnp: false, excludedFromBom: false, excludedFromSim: false,
						excludedFromBoard: false, excludedFromPosFiles: false,
					});
				}
			}
		}
		s.updatePins();
		screen.append(s);
	}

	private parseSheet(sheetEl: KicadElementSheet, sch: Schematic, parentScreen: SchematicScreen): void {
		const sheet = new SchematicSheet(parentScreen);
		const pos = sheetEl.getPosition?.();
		if (pos) sheet.setPosition(new Vec2i(IU(pos.x), IU(pos.y)));
		const sizeEl = sheetEl.findFirstChildByName('size') as any;
		if (sizeEl) {
			const x = sizeEl.width ?? sizeEl.attributes?.[0]?.value;
			const y = sizeEl.height ?? sizeEl.attributes?.[1]?.value;
			if (typeof x === 'number' && typeof y === 'number') sheet.size = new Vec2i(IU(x), IU(y));
		}
		const uid = stringValue(sheetEl.findFirstChildByName('uuid'));
		if (uid) sheet.uuid = KicadUuid.fromString(uid);
		for (const propEl of sheetEl.findAllChildrenByName('property')) {
			this.parseProperty(propEl, sheet);
		}
		// sheet pins: `(pin "name" type (at x y rot) (uuid ...) (effects ...))`
		// — name/type are the pin element's own bare attributes[0]/[1] (same
		// KicadElementPin quirk as library pins — no `(name)`/`(type)` children).
		for (const pinEl of sheetEl.findAllChildrenByName('pin')) {
			const pin = new SchematicSheetPin(sheet);
			pin.text = (pinEl.attributes?.[0]?.value as string | undefined) ?? '';
			pin.shape = (pinEl.attributes?.[1]?.value as string | undefined) ?? '';
			const pp = parseAt(pinEl as unknown as KicadElement);
			if (pp && pp.x !== undefined && pp.y !== undefined) pin.setPosition(new Vec2i(IU(pp.x), IU(pp.y)));
			pin.rotationDeg = pp?.rotation ?? 0;
			const effects = pinEl.findFirstChildByName('effects') as any;
			const justify = effects?.findFirstChildByName('justify');
			if (justify) {
				pin.hJustify = justify.horizontal === 'left' ? 'left' : justify.horizontal === 'right' ? 'right' : 'middle';
				pin.vJustify = justify.vertical === 'top' ? 'top' : justify.vertical === 'bottom' ? 'bottom' : 'middle';
			}
			const puid = stringValue(pinEl.findFirstChildByName('uuid')); if (puid) pin.uuid = KicadUuid.fromString(puid);
			sheet.pins.push(pin);
		}
		// child screen (loaded recursively from the file name if a sub-sheet
		// loader is supplied; otherwise a placeholder).
		const childFile = sheet.getFileName();
		let childScreen: SchematicScreen;
		if (childFile && this.subSheetLoader) {
			const childSch = this.subSheetLoader(childFile);
			if (childSch) {
				childScreen = childSch.rootSheet.screen ?? new SchematicScreen(sheet);
				// merge the child's descendant sheets (not its own root, which
				// is implicit) into the parent schematic's flat list.
				for (const s of childSch.sheets) {
					if (s !== childSch.rootSheet && !sch.sheets.includes(s)) sch.sheets.push(s);
				}
			} else {
				childScreen = new SchematicScreen(sheet);
			}
		} else {
			childScreen = new SchematicScreen(sheet);
		}
		childScreen.parent = sheet;
		sheet.screen = childScreen;
		sch.sheets.push(sheet);
		parentScreen.append(sheet);
	}

	/** `(bus_alias "NAME" (members "A" "B" "C"))` — port of
	 *  `SCH_IO_KICAD_SEXPR_PARSER::parseBusAlias()`. Not a drawable item
	 *  (no graphic, no position), so attached directly to the screen
	 *  (`SCH_SCREEN::AddBusAlias()`) rather than routed through
	 *  `parseGenericItem()`'s `SchematicItem`-returning switch. */
	private parseBusAlias(child: KicadElement, screen: SchematicScreen): void {
		const name = attr(child, 0);
		if (typeof name !== 'string' || !name.trim()) return;
		const membersEl = child.findFirstChildByName('members');
		const members = (membersEl?.attributes ?? [])
			.map(a => a.value)
			.filter((v): v is string => typeof v === 'string')
			.map(v => v.trim())
			.filter(v => v.length > 0);
		screen.busAliases.push({ name: name.trim(), members });
	}

	private parseGenericItem(child: KicadElement, screen: SchematicScreen): SchematicItem | null {
		switch (child.name) {
			case 'wire':
			case 'bus': {
				const w = new SchWire(screen, undefined, child.name);
				this.parseWirePoints(child, w);
				const strokeEl = child.findFirstChildByName('stroke') as any;
				const sw = strokeEl?.findFirstChildByName('width')?.value;
				if (typeof sw === 'number') w.strokeWidth = IU(sw);
				const st = strokeEl?.findFirstChildByName('type')?.value;
				if (typeof st === 'string') w.strokeType = st;
				const uid = stringValue(child.findFirstChildByName('uuid')); if (uid) w.uuid = KicadUuid.fromString(uid);
				return w;
			}
			case 'bus_entry':
			case 'bus_wire_entry':
			case 'bus_bus_entry': {
				// `(bus_entry (at x y) (size w h) ...)` — NOT `(pts ...)` like
				// wire/bus; size is the signed diagonal offset to the far end.
				const be = new SchBusEntry(screen);
				const ap = parseAt(child);
				const sizeEl = child.findFirstChildByName('size') as any;
				const sw = sizeEl?.width ?? sizeEl?.attributes?.[0]?.value;
				const sh = sizeEl?.height ?? sizeEl?.attributes?.[1]?.value;
				if (ap && ap.x !== undefined && ap.y !== undefined) {
					be.setPosition(new Vec2i(IU(ap.x), IU(ap.y)));
					be.start = be.getPos().clone();
					be.end = typeof sw === 'number' && typeof sh === 'number'
						? new Vec2i(IU(ap.x + sw), IU(ap.y + sh)) : be.start.clone();
				}
				const strokeEl = child.findFirstChildByName('stroke') as any;
				const w = strokeEl?.findFirstChildByName('width')?.value;
				if (typeof w === 'number') be.strokeWidth = IU(w);
				const uid = stringValue(child.findFirstChildByName('uuid')); if (uid) be.uuid = KicadUuid.fromString(uid);
				return be;
			}
			case 'junction': {
				const j = new SchJunction(screen);
				const ap = parseAt(child);
				if (ap && ap.x !== undefined && ap.y !== undefined) j.setPosition(new Vec2i(IU(ap.x), IU(ap.y)));
				const diaEl = child.findFirstChildByName('diameter') as any;
				const dia = diaEl?.value ?? diaEl?.attributes?.[0]?.value;
				if (typeof dia === 'number') j.setDiameter(dia);
				const jColor = parseColorChild(child as any);
				if (jColor) j.setColor(jColor.r, jColor.g, jColor.b, jColor.a);
				const uid = stringValue(child.findFirstChildByName('uuid')); if (uid) j.uuid = KicadUuid.fromString(uid);
				return j;
			}
			case 'no_connect': {
				const nc = new SchNoConnect(screen);
				const ap = parseAt(child);
				if (ap && ap.x !== undefined && ap.y !== undefined) nc.setPosition(new Vec2i(IU(ap.x), IU(ap.y)));
				const uid = stringValue(child.findFirstChildByName('uuid')); if (uid) nc.uuid = KicadUuid.fromString(uid);
				return nc;
			}
			case 'label':
				return this.parseLabel(child, screen, new SchLabel(screen));
			case 'global_label': {
				const gl = new SchGlobalLabel(screen);
				this.parseLabel(child, screen, gl);
				// KicadElementShape (a KicadElementLiteral) clears attributes
				// into `.value` during afterParse() — same gotcha as uuid/
				// label-text elsewhere in this file.
				const sh = child.findFirstChildByName('shape') as any;
				gl.shape = typeof sh?.value === 'string' ? sh.value : gl.shape;
				return gl;
			}
			case 'hierarchical_label': {
				const hl = new SchHierLabel(screen);
				this.parseLabel(child, screen, hl);
				const shEl = child.findFirstChildByName('shape') as any;
				hl.shape = typeof shEl?.value === 'string' ? shEl.value : hl.shape;
				return hl;
			}
			case 'netclass_flag':
			case 'netclass_references':
				return this.parseNetclassFlag(child, screen);
			case 'schematic_text':
			case 'text':
				return this.parseLabel(child, screen, new SchText(screen));
			case 'text_box':
				return this.parseTextBox(child, screen);
			case 'image':
				return this.parseImage(child, screen);
			case 'rule_area':
				return this.parseRuleArea(child, screen);
			case 'group':
				return this.parseGroup(child, screen);
			case 'table':
				return this.parseTable(child, screen);
			case 'line':
			case 'rectangle':
			case 'circle':
			case 'arc':
			case 'polyline':
			case 'bezier': {
				const s = this.parseShape(child as any, screen);
				if (s) (s as any).layer = child.name === 'line' ? SchLayerId.LAYER_NOTES : SchLayerId.LAYER_NOTES;
				return s;
			}
			default:
				return null;
		}
	}

	private parseWirePoints(child: KicadElement, w: { points: Vec2i[]; start: Vec2i; end: Vec2i }): void {
		const ptsEl = child.findFirstChildByName('pts');
		if (ptsEl) {
			const pts: Vec2i[] = [];
			for (const xyEl of ptsEl.findChildrenByName('xy')) {
				const c = coordPair(xyEl);
				if (c && c.x !== undefined && c.y !== undefined) pts.push(new Vec2i(IU(c.x), IU(c.y)));
			}
			w.points = pts;
			if (pts.length >= 2) { w.start = pts[0]!.clone(); w.end = pts[pts.length - 1]!.clone(); }
			else if (pts.length === 1) { w.start = pts[0]!.clone(); w.end = pts[0]!.clone(); }
		}
	}

	private parseLabel(child: KicadElement, screen: SchematicScreen, label: SchLabelBase | SchText): SchematicItem {
		// text = the first attribute (label name) — typed label/text classes
		// (KicadElementTextBase subclasses) move it into `.value` and clear
		// `attributes` during afterParse(), so that must be read first.
		const name = (child as any).value ?? child.attributes?.[0]?.value;
		if (name !== undefined) label.setText(String(name));
		const ap = parseAt(child);
		if (ap && ap.x !== undefined && ap.y !== undefined) {
			label.setPosition(new Vec2i(IU(ap.x), IU(ap.y)));
			// Label-family items store rotation in `rotationDeg` (see
			// SchLabelBase's own doc comment on why); a plain SchText (the
			// 'text'/'schematic_text' case) has no such field and uses
			// `text.rotation` instead, same as every other graphic item.
			if (label instanceof SchLabelBase) label.rotationDeg = ap.rotation ?? 0;
			else label.text.rotation = ap.rotation ?? 0;
		}
		// (KicadElementSize clears attributes into `.width`/`.height` during
		// afterParse(), same gotcha as everywhere else in this file — the raw
		// `.attributes[0]/[1]` read here always silently missed, leaving
		// every label at the TextAttrs default 1.524mm instead of the file's
		// real size, usually 1.27mm.)
		const eff = child.findFirstChildByName('effects')?.findFirstChildByName('font')
			?.findFirstChildByName('size') as any;
		if (eff) {
			const sx = eff.width ?? eff.attributes?.[0]?.value;
			const sy = eff.height ?? eff.attributes?.[1]?.value;
			if (typeof sx === 'number' && typeof sy === 'number') label.text.size = new Vec2i(IU(sx), IU(sy));
		}
		const font = child.findFirstChildByName('effects')?.findFirstChildByName('font') as any;
		if (font?.findFirstChildByName?.('bold')?.value) label.text.isBold = true;
		if (font?.findFirstChildByName?.('italic')?.value) label.text.isItalic = true;
		const uid = stringValue(child.findFirstChildByName('uuid'));
		if (uid) label.uuid = KicadUuid.fromString(uid);
		return label;
	}

	/** `(text_box "..." (at x y rot) (size w h) (stroke ...) (fill ...)
	 *  (effects (font ...) (justify ...)) (uuid ...))` — root-level text box
	 *  (SCH_TEXTBOX). Margins stay a plain (unregistered) element, read via
	 *  raw attributes like the AST painter path does. */
	private parseTextBox(child: KicadElement, screen: SchematicScreen): SchTextBox {
		const tb = new SchTextBox(screen);
		const name = (child as any).value ?? child.attributes?.[0]?.value;
		if (name !== undefined) tb.setText(String(name));
		const ap = parseAt(child);
		if (ap && ap.x !== undefined && ap.y !== undefined) {
			tb.setPosition(new Vec2i(IU(ap.x), IU(ap.y)));
			tb.text.rotation = ap.rotation ?? 0;
		}
		const sizeEl = child.findFirstChildByName('size') as any;
		if (sizeEl) {
			const w = sizeEl.width ?? sizeEl.attributes?.[0]?.value;
			const h = sizeEl.height ?? sizeEl.attributes?.[1]?.value;
			if (typeof w === 'number' && typeof h === 'number') tb.size = new Vec2i(IU(w), IU(h));
		}
		const marginsEl = child.findFirstChildByName('margins') as any;
		if (marginsEl) {
			const m = marginsEl.attributes ?? [];
			tb.margins = [0, 1, 2, 3].map(i => typeof m[i]?.value === 'number' ? IU(m[i].value as number) : 0) as
				[number, number, number, number];
		}
		const strokeEl = child.findFirstChildByName('stroke') as any;
		if (strokeEl) {
			const w = strokeEl.findFirstChildByName('width')?.value;
			if (typeof w === 'number') tb.strokeWidth = IU(w);
			const t = strokeEl.findFirstChildByName('type')?.attributes?.[0]?.value;
			if (typeof t === 'string') tb.strokeType = t;
			tb.strokeColor = parseColorChild(strokeEl);
		}
		const fillEl = child.findFirstChildByName('fill') as any;
		if (fillEl) {
			const t = fillEl.findFirstChildByName('type')?.attributes?.[0]?.value;
			if (t === 'none' || t === 'outline' || t === 'background' || t === 'color') tb.fillType = t;
			tb.fillColor = parseColorChild(fillEl);
		}
		const effects = child.findFirstChildByName('effects') as any;
		const font = effects?.findFirstChildByName('font');
		const sizeFontEl = font?.findFirstChildByName('size');
		if (sizeFontEl) {
			const sx = sizeFontEl.width, sy = sizeFontEl.height;
			if (typeof sx === 'number' && typeof sy === 'number') tb.text.size = new Vec2i(IU(sx), IU(sy));
		}
		if (font?.findFirstChildByName('bold')?.value) tb.text.isBold = true;
		if (font?.findFirstChildByName('italic')?.value) tb.text.isItalic = true;
		const justifyEl = effects?.findFirstChildByName('justify');
		if (justifyEl) {
			tb.text.hJustify = justifyEl.horizontal === 'left' ? SchTextJustify.GR_TEXT_HJUSTIFY_LEFT
				: justifyEl.horizontal === 'right' ? SchTextJustify.GR_TEXT_HJUSTIFY_RIGHT
					: SchTextJustify.GR_TEXT_HJUSTIFY_CENTER;
			tb.text.vJustify = justifyEl.vertical === 'top' ? SchTextVJustify.GR_TEXT_VJUSTIFY_TOP
				: justifyEl.vertical === 'bottom' ? SchTextVJustify.GR_TEXT_VJUSTIFY_BOTTOM
					: SchTextVJustify.GR_TEXT_VJUSTIFY_CENTER;
		}
		const uid = stringValue(child.findFirstChildByName('uuid'));
		if (uid) tb.uuid = KicadUuid.fromString(uid);
		return tb;
	}

	/** `(image (at x y) (scale s) (uuid ...) (data "..."))` — embedded raster
	 *  image (SCH_BITMAP). `data` is a KicadElementData child whose `.data`
	 *  field is already base64-decoded to a raw binary string. */
	private parseImage(child: KicadElement, screen: SchematicScreen): SchImage {
		const img = new SchImage(screen);
		const ap = parseAt(child);
		if (ap && ap.x !== undefined && ap.y !== undefined) img.setPosition(new Vec2i(IU(ap.x), IU(ap.y)));
		// KicadElementScale (a KicadElementOffsetLike) clears attributes into
		// `.offset`, not `.value` — the bare-`.value` read here always missed
		// and silently kept SchImage's default scale of 1.
		const scaleEl = child.findFirstChildByName('scale') as any;
		const scale = scaleEl?.offset ?? scaleEl?.attributes?.[0]?.value;
		if (typeof scale === 'number') img.scale = scale;
		const dataEl = child.findFirstChildByName('data') as any;
		if (typeof dataEl?.data === 'string') img.data = dataEl.data;
		const uid = stringValue(child.findFirstChildByName('uuid'));
		if (uid) img.uuid = KicadUuid.fromString(uid);
		return img;
	}

	/** `(netclass_flag "" (length L) (shape S) (at x y rot) (effects ...)
	 *  (uuid ...) (property "Netclass" "name" (at ...) (effects ...)))` — a
	 *  directive-label / netclass flag (SCH_DIRECTIVE_LABEL). The top-level
	 *  quoted attribute is vestigial (real files always leave it "" and
	 *  carry the user-facing text in the "Netclass" property instead — see
	 *  kicad-io's KicadElementNetclassFlag doc comment), so it's not read. */
	private parseNetclassFlag(child: KicadElement, screen: SchematicScreen): SchDirectiveLabel {
		const flag = new SchDirectiveLabel(screen);
		const ap = parseAt(child);
		if (ap && ap.x !== undefined && ap.y !== undefined) {
			flag.setPosition(new Vec2i(IU(ap.x), IU(ap.y)));
			flag.rotationDeg = ap.rotation ?? 0;
		}
		const lengthEl = child.findFirstChildByName('length') as any;
		if (typeof lengthEl?.value === 'number') flag.pinLength = IU(lengthEl.value);
		const shapeEl = child.findFirstChildByName('shape') as any;
		if (typeof shapeEl?.value === 'string') flag.shape = shapeEl.value;
		const eff = child.findFirstChildByName('effects')?.findFirstChildByName('font')
			?.findFirstChildByName('size') as any;
		if (eff) {
			const sx = eff.width, sy = eff.height;
			if (typeof sx === 'number' && typeof sy === 'number') flag.text.size = new Vec2i(IU(sx), IU(sy));
		}
		for (const propEl of child.findAllChildrenByName('property')) {
			this.parseProperty(propEl, { fields: flag.properties });
		}
		const uid = stringValue(child.findFirstChildByName('uuid'));
		if (uid) flag.uuid = KicadUuid.fromString(uid);
		return flag;
	}

	/** `(rule_area (exclude_from_sim no) (in_bom yes) (on_board yes) (dnp no)
	 *  (polyline (pts ...) (stroke ...) (fill ...) (uuid ...)))` — the
	 *  polyline is the real shape/uuid carrier (SCH_RULE_AREA_T extends
	 *  SCH_SHAPE/POLY in real KiCad; see kicad-io's KicadElementRuleArea doc). */
	private parseRuleArea(child: KicadElement, screen: SchematicScreen): SchRuleArea | null {
		const polyEl = child.findFirstChildByName('polyline');
		if (!polyEl) return null;
		const ra = new SchRuleArea(screen);
		const poly = this.parseShape(polyEl as any, ra);
		if (!poly) return null;
		poly.shapeKind = SchShapeType.POLY;
		ra.polyline = poly;
		ra.dnp = childValue(child, 'dnp') === 'yes';
		ra.excludeFromSim = childValue(child, 'exclude_from_sim') === 'yes';
		ra.inBom = childValue(child, 'in_bom') !== 'no';
		ra.onBoard = childValue(child, 'on_board') !== 'no';
		return ra;
	}

	/** `(group "name" (uuid ...) [(locked yes)] (members "uuid1" "uuid2" ...))`
	 *  — selection/editing grouping (SCH_GROUP), no rendering in either
	 *  painter path; ported purely so groups round-trip through save. */
	private parseGroup(child: KicadElement, screen: SchematicScreen): SchGroup {
		const g = new SchGroup(screen);
		// KicadElementGroup clears its own name attribute into `.groupName`.
		g.groupName = (child as any).groupName ?? (child.attributes?.[0]?.value as string | undefined) ?? '';
		g.locked = childValue(child, 'locked') === 'yes';
		const membersEl = child.findFirstChildByName('members') as any;
		g.memberUuids = (membersEl?.attributes ?? []).map((a: any) => String(a.value));
		const uid = stringValue(child.findFirstChildByName('uuid'));
		if (uid) g.uuid = KicadUuid.fromString(uid);
		return g;
	}

	/** `(table (column_count N) (border ...) (separators ...)
	 *  (column_widths ...) (row_heights ...) (cells (table_cell ...)...))`
	 *  — root-level KiCad 8+ table. `column_widths`/`row_heights`/`external`/
	 *  `header`/`rows`/`cols` aren't registered typed classes (confirmed via
	 *  kicad-io's own KicadElementTable doc comment), so raw attributes are
	 *  safe to read directly here. Parse+serialize only (no model render
	 *  path yet — see SchTable.ts's doc comment). */
	private parseTable(child: KicadElement, screen: SchematicScreen): SchTable {
		const t = new SchTable(screen);
		const ccEl = child.findFirstChildByName('column_count') as any;
		const cc = ccEl?.attributes?.[0]?.value;
		if (typeof cc === 'number') t.columnCount = Math.max(1, Math.round(cc));
		const cwEl = child.findFirstChildByName('column_widths') as any;
		t.columnWidths = (cwEl?.attributes ?? []).map((a: any) => IU(Number(a.value) || 0));
		const rhEl = child.findFirstChildByName('row_heights') as any;
		t.rowHeights = (rhEl?.attributes ?? []).map((a: any) => IU(Number(a.value) || 0));
		const boolAttr = (el: any, name: string): boolean => {
			const v = el?.findFirstChildByName?.(name)?.attributes?.[0]?.value;
			return v === true || v === 'yes';
		};
		const strokeOf = (owner: any): { width: number; type: string } => {
			const strokeEl = owner?.findFirstChildByName?.('stroke');
			const w = strokeEl?.findFirstChildByName?.('width')?.value;
			const ty = strokeEl?.findFirstChildByName?.('type')?.attributes?.[0]?.value;
			return { width: typeof w === 'number' ? IU(w) : 0, type: typeof ty === 'string' ? ty : 'solid' };
		};
		const border = child.findFirstChildByName('border') as any;
		if (border) {
			t.borderExternal = boolAttr(border, 'external');
			t.borderHeader = boolAttr(border, 'header');
			const s = strokeOf(border);
			t.borderStrokeWidth = s.width; t.borderStrokeType = s.type;
		}
		const separators = child.findFirstChildByName('separators') as any;
		if (separators) {
			t.separatorRows = boolAttr(separators, 'rows');
			t.separatorCols = boolAttr(separators, 'cols');
			const s = strokeOf(separators);
			t.separatorStrokeWidth = s.width; t.separatorStrokeType = s.type;
		}
		const cellsEl = child.findFirstChildByName('cells');
		for (const cellEl of cellsEl?.findAllChildrenByName('table_cell') ?? []) {
			t.cells.push(this.parseTableCell(cellEl, t));
		}
		return t;
	}

	private parseTableCell(child: any, table: SchTable): SchTableCell {
		const c = new SchTableCell(table);
		c.setText(typeof child.value === 'string' ? child.value : String(child.attributes?.[0]?.value ?? ''));
		const ap = parseAt(child);
		if (ap && ap.x !== undefined && ap.y !== undefined) {
			c.setPosition(new Vec2i(IU(ap.x), IU(ap.y)));
			c.text.rotation = ap.rotation ?? 0;
		}
		const sizeEl = child.findFirstChildByName('size') as any;
		if (sizeEl) {
			const w = sizeEl.width ?? sizeEl.attributes?.[0]?.value;
			const h = sizeEl.height ?? sizeEl.attributes?.[1]?.value;
			if (typeof w === 'number' && typeof h === 'number') c.size = new Vec2i(IU(w), IU(h));
		}
		const spanEl = child.findFirstChildByName('span') as any;
		if (spanEl) {
			c.colSpan = Math.max(1, Number(spanEl.attributes?.[0]?.value) || 1);
			c.rowSpan = Math.max(1, Number(spanEl.attributes?.[1]?.value) || 1);
		}
		const marginsEl = child.findFirstChildByName('margins') as any;
		if (marginsEl) {
			const m = marginsEl.attributes ?? [];
			c.margins = [0, 1, 2, 3].map(i => typeof m[i]?.value === 'number' ? IU(m[i].value as number) : 0) as
				[number, number, number, number];
		}
		const strokeEl = child.findFirstChildByName('stroke') as any;
		if (strokeEl) {
			const w = strokeEl.findFirstChildByName('width')?.value;
			if (typeof w === 'number') c.strokeWidth = IU(w);
			const st = strokeEl.findFirstChildByName('type')?.attributes?.[0]?.value;
			if (typeof st === 'string') c.strokeType = st;
		}
		const fillEl = child.findFirstChildByName('fill') as any;
		if (fillEl) {
			const ft = fillEl.findFirstChildByName('type')?.attributes?.[0]?.value;
			if (ft === 'none' || ft === 'outline' || ft === 'background' || ft === 'color') c.fillType = ft;
			c.fillColor = parseColorChild(fillEl);
		}
		const eff = child.findFirstChildByName('effects')?.findFirstChildByName('font')
			?.findFirstChildByName('size') as any;
		if (eff && typeof eff.width === 'number' && typeof eff.height === 'number') {
			c.text.size = new Vec2i(IU(eff.width), IU(eff.height));
		}
		const uid = stringValue(child.findFirstChildByName('uuid'));
		if (uid) c.uuid = KicadUuid.fromString(uid);
		return c;
	}
}

/** Reads a nested `(color r g b a)` child into `{r,g,b,a}` — undefined when
 *  absent (KicadElementColor clears its attributes into `.red/.green/.blue
 *  /.alpha` during afterParse()). */
function parseColorChild(el: any): SchRgba | undefined {
	const c = el?.findFirstChildByName?.('color');
	if (!c || typeof c.red !== 'number' || typeof c.green !== 'number' || typeof c.blue !== 'number') return undefined;
	return { r: c.red, g: c.green, b: c.blue, a: typeof c.alpha === 'number' ? c.alpha : 1 };
}

/** A type helper: KicadElementSymbol referenced by name (for instanceof-free walking). */
/** Helper removed — library symbols are walked via findChildrenByName('symbol'). */

function fieldIdFromName(name: string): FieldT {
	switch (name) {
		case 'Reference': return FieldT.REFERENCE;
		case 'Value': return FieldT.VALUE;
		case 'Footprint': return FieldT.FOOTPRINT;
		case 'Datasheet': return FieldT.DATASHEET;
		case 'Sheetname': return FieldT.SHEETNAME;
		case 'Sheetfile':
		case 'Sheetfilename': return FieldT.SHEETFILENAME;
		default: return FieldT.USER;
	}
}
