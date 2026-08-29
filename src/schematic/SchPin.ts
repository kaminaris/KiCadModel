/*
 * SCH_PIN — port of eeschema/sch_pin.h (model/file-format relevant state).
 * A pin belongs to a symbol (LIB_SYMBOL in the library, SCH_SYMBOL instance in
 * the schematic) and carries number/name, electrical type, graphic shape,
 * orientation, length and body-style/unit membership.
 *
 * Copyright The KiCad Developers, see AUTHORS.txt for contributors.
 * GPL-2.0-or-later.
 */
import { SchematicItem } from './SchematicItem';
import { SCH_PIN_T } from '../core/types';
import { Vec2i } from '../core/Vec2i';
import { Box2i } from '../core/Box2i';
import { iuToMM, mmToIU, schIuScale } from '../core/IuScale';
import {
	ElectricalPinType, GraphicPinShape, PinOrientation,
	getCanonicalElectricalTypeName, electricalTypeFromName,
	graphicShapeToName, graphicShapeFromName,
} from './types';

/** Alternate pin designation (SCH_PIN::ALT). */
export interface PinAlt {
	name: string;
	shape: GraphicPinShape;
	type: ElectricalPinType;
}

/**
 * A symbol pin. Position is stored at the connection (hot) point, and the pin
 * body extends inward by `length` in the given orientation.
 */
export class SchPin extends SchematicItem {
	name = '';
	/** Stacked numbers are comma-separated, e.g. "1,2" (file `(number "1,2")`). */
	number = '';
	/** Alternate names (named like `A1=/RESET`), split on `/`. */
	alts: PinAlt[] = [];
	orientation: PinOrientation = PinOrientation.PIN_RIGHT;
	/** Named `electricalType`, not `type` — `type` is already the EdaItem
	 *  kind discriminator (`KicadT`, e.g. `SCH_PIN_T`); shadowing it with an
	 *  incompatible enum broke every subclass's structural compatibility
	 *  with `EdaItem`. */
	electricalType: ElectricalPinType = ElectricalPinType.PT_UNSPECIFIED;
	shape: GraphicPinShape = GraphicPinShape.LINE;
	length = 0; // IU
	nameTextSize = 0; // IU
	numTextSize = 0; // IU
	/** `(hide yes)`. Named `hidden`, not `isHidden`, to avoid colliding with
	 *  the `isHidden()` accessor method below (a field and a method can't
	 *  share a name — the field would shadow the method as an own property,
	 *  making `typeof pin.isHidden === 'function'` false everywhere). */
	hidden = false;

	constructor(parent: import('../core/EdaItem').EdaItem | null = null, uuid?: import('../core/KicadUuid').KicadUuid) {
		super(SCH_PIN_T, parent, undefined, 0, 0, uuid);
	}

	/** The pin's connection point (this.pos is that hot point). */
	getPosition(): Vec2i { return this.pos; }
	setPosition(p: Vec2i): void { this.pos = p.clone(); }

	// --- painter-compat accessors (mm, mirrors kicad-io SCH_PIN) ------------
	// Schematic IU is 1e4 per mm (SCH_IU_PER_MM), NOT the PCB scale (1e6) —
	// these previously hardcoded `/ 1e6`, rendering every model-path pin's
	// world position and length 100x too small (crushed near the symbol's
	// own origin instead of extending out to the pin's real hot point).
	// Confirmed via a Phase 0 shadow-render diff of a real schematic: model
	// pin endpoints landed nowhere near their matching wire endpoints
	// (e.g. `10795,7239` vs the correct `1079500,723900`), producing 74
	// spurious "dangling" flags where the AST path (correct scale) found 0.
	getOrigin(): { x: number; y: number; rotation: number } {
		return { x: iuToMM(schIuScale, this.pos.x), y: iuToMM(schIuScale, this.pos.y), rotation: rotationDegOf(this.orientation) };
	}
	/** Setter parity for getOrigin() above — every other model item already
	 *  has this pair (moveSymbolByRef's applySymbolOriginDelta,
	 *  translateElementGeometry, rotateElementGeometry, etc. all dispatch
	 *  through a generic getOrigin()/setOrigin() fallback branch); SchPin
	 *  was missing the setter half entirely, silently making every one of
	 *  those generic dispatchers fail (return false) against a model pin —
	 *  found via Phase 4 pass 6's symbol-body-item shadow-verify, which is
	 *  the first thing to actually rotate/mirror a model pin. `rotation`
	 *  quantizes to the nearest orientation the same way the AST path's own
	 *  file `(at x y ANGLE)` always does (only 0/90/180/270 are meaningful
	 *  pin orientations). */
	setOrigin(x: number, y: number, rotation?: number): void {
		this.pos = new Vec2i(mmToIU(schIuScale, x), mmToIU(schIuScale, y));
		if (rotation !== undefined) {
			this.orientation = orientationFromRotationDeg(rotation);
		}
	}
	getLength(): number { return iuToMM(schIuScale, this.length); }
	getName(): string { return this.name; }
	getNumber(): string { return this.number; }
	/** Painter-compat combined accessor — `buildPin()` reads `{name, number}`
	 *  via a single `getPin()` call (mirroring kicad-io's `KicadElementPin.
	 *  getPin()`), not the separate `getName()`/`getNumber()` above. Missing
	 *  this meant `typeof pin.getPin === 'function'` was always false for a
	 *  model pin, silently falling back to `{name: '', number: ''}` — every
	 *  pin rendered its stem/shape correctly (a separate accessor path) but
	 *  never its name/number text label, on every symbol, on the model path. */
	getPin(): { name: string; number: string } { return { name: this.name, number: this.number }; }
	getTypeStringLocal(): string { return getCanonicalElectricalTypeName(this.electricalType); }
	getShapeStringLocal(): string { return graphicShapeToName(this.shape); }
	getPinOrientation(): PinOrientation { return this.orientation; }
	getUuid(): string { return this.uuid.asString(); }
	/** Painter's pin decoration info: { electricalType, shape } by name. */
	getType(): { electricalType: string; shape: string } {
		return { electricalType: getCanonicalElectricalTypeName(this.electricalType), shape: graphicShapeToName(this.shape) };
	}

	getBoundingBox(): Box2i {
		// Pin body extends `length` inward. Bbox covers body + the hot point.
		const dir = orientationVector(this.orientation);
		const end = new Vec2i(this.pos.x + dir.x * this.length, this.pos.y + dir.y * this.length);
		return Box2i.fromPoints([this.pos, end]);
	}

	/** Shape as the S-expr `(shape "name")` string (SCH_PIN SetShapeFromString). */
	getShapeString(): string { return graphicShapeToName(this.shape); }
	setShapeFromString(s: string): void { this.shape = graphicShapeFromName(s); }

	getTypeString(): string { return getCanonicalElectricalTypeName(this.electricalType); }
	setTypeFromString(s: string): void { this.electricalType = electricalTypeFromName(s); }

	/** Pin electrical type serialized as the `(type "name")` attr. */
	getElectricalTypeString(): string { return getCanonicalElectricalTypeName(this.electricalType); }

	isHidden(): boolean { return this.hidden; }
	isVisible(): boolean { return !this.hidden; }
	setVisible(v: boolean): void { this.hidden = !v; }

	/** True if the pin number uses stacked notation (e.g. "1,2"). */
	isStacked(): boolean { return this.number.includes(','); }

	clone(): SchPin {
		const p = new SchPin(this.parent, this.uuid);
		p.name = this.name;
		p.number = this.number;
		p.alts = this.alts.map(a => ({ ...a }));
		p.orientation = this.orientation;
		p.electricalType = this.electricalType;
		p.shape = this.shape;
		p.length = this.length;
		p.nameTextSize = this.nameTextSize;
		p.numTextSize = this.numTextSize;
		p.hidden = this.hidden;
		p.pos = this.pos.clone();
		p.unit = this.unit;
		p.bodyStyle = this.bodyStyle;
		return p;
	}
}

/** Unit vector for a pin of the given orientation — the direction the pin
 *  body extends FROM its connection (hot) point. Per the pin_type.h comments:
 *  PIN_RIGHT draws `x---|` (extends rightwards from the connection point). */
export function orientationVector(o: PinOrientation): Vec2i {
	switch (o) {
		case PinOrientation.PIN_RIGHT: return new Vec2i(1, 0);
		case PinOrientation.PIN_LEFT: return new Vec2i(-1, 0);
		case PinOrientation.PIN_UP: return new Vec2i(0, -1);
		case PinOrientation.PIN_DOWN: return new Vec2i(0, 1);
		default: return new Vec2i(1, 0);
	}
}

/** File `(at x y rot)` -> PIN_ORIENTATION — direct port of the real parser's
 *  own mapping (sch_io_kicad_sexpr_parser.cpp's pin-orientation switch,
 *  confirmed in the user's local KiCad checkout: 0->RIGHT, 90->UP,
 *  180->LEFT, 270->DOWN — NOT the same sense as a plain CCW rotation). */
export function orientationFromRotationDeg(rot: number): PinOrientation {
	switch (((Math.round(rot) % 360) + 360) % 360) {
		case 90: return PinOrientation.PIN_UP;
		case 180: return PinOrientation.PIN_LEFT;
		case 270: return PinOrientation.PIN_DOWN;
		default: return PinOrientation.PIN_RIGHT;
	}
}

/** PIN_ORIENTATION -> file `(at x y rot)` rotation degree (inverse of
 *  orientationFromRotationDeg) — what getOrigin() reports, matching the
 *  AST path's WithOrigin.getOrigin() (which just echoes the raw file value
 *  with no enum layer at all). */
export function rotationDegOf(o: PinOrientation): number {
	switch (o) {
		case PinOrientation.PIN_UP: return 90;
		case PinOrientation.PIN_LEFT: return 180;
		case PinOrientation.PIN_DOWN: return 270;
		default: return 0;
	}
}
