/*
 * SCH_TEXTBOX — port of eeschema/sch_textbox.h (model/file-format state). A
 * rectangular text area: the stored `(at x y rot)` + `(size w h)` remain the
 * axis-aligned rectangle corners (SCH_TEXTBOX::GetDrawPos()); rotation only
 * affects text layout, not the box shape itself.
 *
 * Copyright The KiCad Developers, see AUTHORS.txt for contributors.
 * GPL-2.0-or-later.
 */
import { SchTextBase } from './SchTextBase';
import { SCH_TEXTBOX_T } from '../core/types';
import { Vec2i } from '../core/Vec2i';
import { Box2i } from '../core/Box2i';
import { SchLayerId } from './types';
import { iuToMM, mmToIU, schIuScale } from '../core/IuScale';
import { SchFillType, SchRgba, rgbaCss } from './SchColor';

const MM = (iu: number) => iuToMM(schIuScale, iu);
const IU = (mm: number) => mmToIU(schIuScale, mm);

export type { SchFillType, SchRgba };

export class SchTextBox extends SchTextBase {
	/** Box extent in IU (`(size w h)`). */
	size = new Vec2i(0, 0);
	/** Inner text margins (left, top, right, bottom) in IU; 0 when absent
	 *  from the file (KiCad then derives them from the text size at draw
	 *  time — approximated here, same as the AST painter path). */
	margins: [number, number, number, number] = [0, 0, 0, 0];
	strokeWidth = 0; // IU
	strokeType = 'default';
	strokeColor?: SchRgba;
	fillType: SchFillType = 'none';
	fillColor?: SchRgba;

	constructor(parent: import('../core/EdaItem').EdaItem | null = null, uuid?: import('../core/KicadUuid').KicadUuid) {
		super(SCH_TEXTBOX_T, parent, undefined, uuid);
		this.layer = SchLayerId.LAYER_NOTES;
	}

	getBoundingBox(): Box2i {
		return new Box2i(this.pos.x, this.pos.y, this.size.x, this.size.y);
	}

	/** AST tag-name compatibility — see SchShape.name's own doc comment
	 *  (`resizeElementBoundsById` checks `el.name === 'text_box'`). */
	readonly name = 'text_box';

	// --- painter-compat accessors (mm) --------------------------------------
	getSize(): { width: number; height: number } { return { width: MM(this.size.x), height: MM(this.size.y) }; }
	/** Setter parity for live editing (`resizeElementBoundsById`'s text_box
	 *  branch: `el.setOrigin(x,y,rot); el.setSize(width,height);`). */
	setSize(width: number, height: number): void {
		this.size = new Vec2i(mmToIU(schIuScale, width), mmToIU(schIuScale, height));
	}
	getMargins(): number[] { return this.margins.map(MM); }
	getStroke(): { width: number; type: string } {
		return { width: MM(this.strokeWidth || 0), type: this.strokeType || 'solid' };
	}
	/** Setter parity — see SchShape.setStroke()'s own doc comment; same
	 *  kicad-io `WithStroke.setStroke(width,type)` contract. */
	setStroke(width: number, type = 'default'): void {
		this.strokeWidth = IU(width);
		this.strokeType = type;
	}
	getStrokeColorOverride(): string | undefined { return rgbaCss(this.strokeColor); }
	setStrokeColor(r: number, g: number, b: number, a: number): void { this.strokeColor = { r, g, b, a }; }
	getFill(): SchFillType { return this.fillType; }
	setFill(type: SchFillType): void { this.fillType = type; }
	getFillColorOverride(): string | undefined { return rgbaCss(this.fillColor); }
	setFillColor(r: number, g: number, b: number, a: number): void { this.fillColor = { r, g, b, a }; }

	clone(): SchTextBox {
		const c = new SchTextBox(this.parent, this.uuid);
		c.text = this.text.cloneText();
		c.pos = this.pos.clone();
		c.size = this.size.clone();
		c.margins = [...this.margins];
		c.strokeWidth = this.strokeWidth;
		c.strokeType = this.strokeType;
		c.strokeColor = this.strokeColor ? { ...this.strokeColor } : undefined;
		c.fillType = this.fillType;
		c.fillColor = this.fillColor ? { ...this.fillColor } : undefined;
		c.layer = this.layer;
		c.unit = this.unit;
		c.bodyStyle = this.bodyStyle;
		return c;
	}
}
