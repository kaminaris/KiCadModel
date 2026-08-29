/*
 * SchematicSheetPin — port of eeschema/sch_sheet_pin.h (SCH_SHEET_PIN), a
 * connection pin on the edge of a hierarchical sheet.
 *
 * Copyright The KiCad Developers, see AUTHORS.txt for contributors.
 * GPL-2.0-or-later.
 */
import { SchematicItem } from './SchematicItem';
import { SCH_SHEET_PIN_T } from '../core/types';
import { Vec2i } from '../core/Vec2i';
import { Box2i } from '../core/Box2i';
import { KicadUuid } from '../core/KicadUuid';
import { iuToMM, mmToIU, schIuScale } from '../core/IuScale';

const MM = (iu: number) => iuToMM(schIuScale, iu);
const IU = (mm: number) => mmToIU(schIuScale, mm);

export class SchematicSheetPin extends SchematicItem {
	/** Pin text (the label / hierarchical label it connects to). */
	text = '';
	/** Sheet pin shape/type (input/output/tristate...). */
	shape = '';
	/** The pin's connection point on the sheet border (pos is the anchor). */
	anchor = new Vec2i(0, 0);
	/** `(at x y rot)`'s rotation — which edge of the sheet the pin sits on. */
	rotationDeg = 0;
	/** KiCad effects justification, preserved and updated with sheet side. */
	hJustify: 'left' | 'middle' | 'right' = 'middle';
	vJustify: 'top' | 'middle' | 'bottom' = 'middle';

	constructor(parent: import('../core/EdaItem').EdaItem | null = null, uuid?: KicadUuid) {
		super(SCH_SHEET_PIN_T, parent, undefined, 0, 0, uuid);
	}

	getText(): string { return this.text; }
	setText(s: string): void { this.text = s; }

	getBoundingBox(): Box2i {
		return new Box2i(this.pos.x, this.pos.y, this.text.length * 200000, 200000);
	}

	// --- painter-compat accessors (mm) --------------------------------------
	getOrigin(): { x: number; y: number; rotation: number } {
		return { x: MM(this.pos.x), y: MM(this.pos.y), rotation: this.rotationDeg };
	}
	/** Painter/editor compatibility accessor in schematic millimetres. */
	setOrigin(x: number, y: number, rotation?: number): void {
		this.pos = new Vec2i(IU(x), IU(y));
		if (rotation !== undefined) this.rotationDeg = rotation;
	}
	setJustify(horizontal: 'left' | 'middle' | 'right', vertical: 'top' | 'middle' | 'bottom'): void {
		this.hJustify = horizontal;
		this.vJustify = vertical;
	}
	getAnchorPoint(): { x: number; y: number } {
		return {
			x: this.hJustify === 'left' ? 0 : this.hJustify === 'right' ? 1 : 0.5,
			y: this.vJustify === 'top' ? 0 : this.vJustify === 'bottom' ? 1 : 0.5,
		};
	}
	getUuid(): string { return this.uuid.asString(); }

	/** Was missing entirely — SchematicSheet.clone() previously copied its
	 *  pins array by bare reference (`this.pins.map(p => p)`) since there
	 *  was nothing here to call instead, silently aliasing a sheet's "undo
	 *  snapshot" pins with its live ones. Found via Phase 2's SCH_COMMIT
	 *  undo/redo proof. */
	clone(): SchematicSheetPin {
		const c = new SchematicSheetPin(this.parent, this.uuid);
		c.text = this.text;
		c.shape = this.shape;
		c.anchor = this.anchor.clone();
		c.rotationDeg = this.rotationDeg;
		c.hJustify = this.hJustify;
		c.vJustify = this.vJustify;
		c.pos = this.pos.clone();
		c.unit = this.unit;
		c.bodyStyle = this.bodyStyle;
		return c;
	}
}
