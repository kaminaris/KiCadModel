/*
 * LIB_SYMBOL — port of eeschema/lib_symbol.h (model/file-format state).
 * A symbol-library definition: name, pins, fields (Reference/Value/... and
 * user fields), body shapes (per body-style), unit count, power/derived/
 * duplicate flags, and pin maps.
 *
 * Copyright The KiCad Developers, see AUTHORS.txt for contributors.
 * GPL-2.0-or-later.
 */
import { EdaItem } from '../core/EdaItem';
import { LIB_SYMBOL_T } from '../core/types';
import { Vec2i } from '../core/Vec2i';
import { Box2i } from '../core/Box2i';
import { SchPin } from './SchPin';
import { SchShape } from './SchShape';
import { SchField } from './SchField';
import { SchText } from './SchText';
import { TextAttrs } from './SchTextBase';
import { KicadUuid } from '../core/KicadUuid';

/**
 * A symbol from the library (LIB_SYMBOL). Owns pins, fields, and body shapes.
 * `derivedFrom` names the root symbol for derived(/in inherited) symbols.
 */
export class LibSymbol extends EdaItem {
	name = '';
	/** Library id in `Library:SymbolName` form (LIB_ID::Format). */
	libId = '';
	/** Unit count (GetUnitCount). */
	unitCount = 1;
	/** Root `unit` count keyed by unit; power symbols are 1. */
	unitsLocked = false;

	/** Symbol is a power symbol (GND/VCC). */
	isPower: boolean | null = null;   // null = unspecified
	/** Symbol excludes itself from simulation. */
	excludeFromSim = false;
	inBom = true;
	onBoard = true;
	inPosFiles = true;
	/** duplicate_pin_numbers_are_jumpers. */
	duplicatePinNumbersAreJumpers = false;
	/** exclude_from_sim (lib version). */
	extendedName = '';

	/** Pins (in symbol-local coords). */
	pins: SchPin[] = [];
	/** Fields (Reference, Value, Footprint, Datasheet, user). */
	fields: SchField[] = [];
	/** Body shapes for this symbol (body shapes keyed by BODY_STYLE). */
	drawings: SchShape[] = [];
	/** Body style -> shapes map (drawings grouped by body style). */
	bodyStyleDrawings = new Map<number, SchShape[]>();
	/** Symbol-body TEXT graphics (KiCad reuses SCH_TEXT for these — gate
	 *  markings like "&"/"≥1", pin-count labels, etc. — NOT the Reference/
	 *  Value/Footprint/Datasheet property fields, which are `fields` above).
	 *  Same bodyStyle-0-default / per-alternate-style split as drawings. */
	bodyText: SchText[] = [];
	bodyStyleText = new Map<number, SchText[]>();

	/** True if this is a derived (child) symbol inheriting from `derivedFrom`. */
	derivedFrom: string | null = null;

	/** Pin maps: only names present here override footprint pad names. */
	pinMaps = new Map<string, string>();
	associatedFootprints: string[] = [];
	/** Library-symbol display settings (`pin_names`/`pin_numbers`). */
	pinNumbersHidden = false;
	pinNamesHidden = false;
	pinNameOffset = 0;

	/** Pin number -> the pin(s) with that number (populated for lookup). */
	private pinNumberIndex = new Map<string, SchPin[]>();

	constructor(parent: EdaItem | null = null, uuid?: KicadUuid) {
		super(LIB_SYMBOL_T, parent, uuid);
	}

	isRoot(): boolean { return this.derivedFrom === null; }
	isDerived(): boolean { return this.derivedFrom !== null; }

	getPinCount(): number { return this.pins.length; }
	getFPFilters(): string[] { return [...this.associatedFootprints]; }
	arePinNumbersHidden(): boolean { return this.pinNumbersHidden; }
	arePinNameLabelsHidden(): boolean { return this.pinNamesHidden; }
	togglePinNumbers(visible: boolean): this { this.pinNumbersHidden = !visible; return this; }
	togglePinNames(visible: boolean, offsetMm?: number): this {
		this.pinNamesHidden = !visible;
		if (offsetMm !== undefined) this.pinNameOffset = offsetMm;
		return this;
	}
	setPinNameOffset(offsetMm: number): this { this.pinNameOffset = offsetMm; return this; }
	getPinNameOffset(): number { return this.pinNameOffset; }

	/** All pins of a given unit (0 = any). */
	getUnitPins(unit: number): SchPin[] {
		if (unit === 0) return this.pins;
		return this.pins.filter(p => p.unit === 0 || p.unit === unit);
	}

	/** Rebuild the pin-number index. */
	rebuildPinIndex(): void {
		this.pinNumberIndex.clear();
		for (const p of this.pins) {
			const list = this.pinNumberIndex.get(p.number) ?? [];
			list.push(p);
			this.pinNumberIndex.set(p.number, list);
		}
	}

	getPinByNumber(number: string): SchPin | undefined {
		return (this.pinNumberIndex.get(number) ?? [])[0];
	}

	/** The body drawing of the given shape kind on a body style (0 = any). */
	getBodyDrawings(bodyStyle: number): SchShape[] {
		if (bodyStyle === 0) return this.drawings;
		const list = this.bodyStyleDrawings.get(bodyStyle);
		return list ?? [];
	}

	getBodyBoundingBox(unit: number, bodyStyle: number, includePins: boolean, includePrivate = false): Box2i {
		const pts: Vec2i[] = [];
		for (const d of this.getBodyDrawings(bodyStyle)) {
			const box = d.getBoundingBox();
			pts.push(new Vec2i(box.left, box.top), new Vec2i(box.left + box.width, box.top + box.height));
		}
		if (includePins) {
			for (const p of this.getUnitPins(unit)) {
				const box = p.getBoundingBox();
				pts.push(new Vec2i(box.left, box.top), new Vec2i(box.left + box.width, box.top + box.height));
			}
		}
		return Box2i.fromPoints(pts);
	}

	clone(): LibSymbol {
		const s = new LibSymbol(this.parent, this.uuid);
		s.name = this.name;
		s.libId = this.libId;
		s.unitCount = this.unitCount;
		s.unitsLocked = this.unitsLocked;
		s.isPower = this.isPower;
		s.excludeFromSim = this.excludeFromSim;
		s.inBom = this.inBom;
		s.onBoard = this.onBoard;
		s.inPosFiles = this.inPosFiles;
		s.duplicatePinNumbersAreJumpers = this.duplicatePinNumbersAreJumpers;
		s.pinNumbersHidden = this.pinNumbersHidden;
		s.pinNamesHidden = this.pinNamesHidden;
		s.pinNameOffset = this.pinNameOffset;
		s.pins = this.pins.map(p => p.clone());
		s.fields = this.fields.map(f => cloneField(f, s));
		s.drawings = this.drawings;
		s.bodyStyleDrawings = new Map([...this.bodyStyleDrawings].map(([k, v]) => [k, v]));
		s.bodyText = this.bodyText;
		s.bodyStyleText = new Map([...this.bodyStyleText].map(([k, v]) => [k, v]));
		s.derivedFrom = this.derivedFrom;
		s.pinMaps = new Map(this.pinMaps);
		s.associatedFootprints = [...this.associatedFootprints];
		return s;
	}
}

function cloneField(f: SchField, parent: EdaItem): SchField {
	const n = new SchField(parent, f.fieldId, f.uuid);
	n.name = f.name;
	n.text = f.text.cloneText() as TextAttrs;
	n.setPosition(f.getPosition());
	n.offset = f.offset.clone();
	return n;
}
