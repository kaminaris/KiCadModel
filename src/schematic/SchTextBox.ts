/*
 * SCH_TEXTBOX — port of eeschema/sch_textbox.h (model/file-format state). A
 * rectangular text area: the stored `(at x y rot)` + `(size w h)` remain the
 * axis-aligned rectangle corners (SCH_TEXTBOX::GetDrawPos()); rotation only
 * affects text layout, not the box shape itself.
 *
 * Copyright The KiCad Developers, see AUTHORS.txt for contributors.
 * GPL-2.0-or-later.
 */
import { SchTextBase } from './SchText';
import { SCH_TEXTBOX_T } from '../core/types';
import { Vec2i } from '../core/Vec2i';
import { Box2i } from '../core/Box2i';
import { SchLayerId } from './types';
import { iuToMM, schIuScale } from '../core/IuScale';
import { SchFillType, SchRgba, rgbaCss } from './SchColor';

const MM = (iu: number) => iuToMM(schIuScale, iu);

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

	// --- painter-compat accessors (mm) --------------------------------------
	getSize(): { width: number; height: number } { return { width: MM(this.size.x), height: MM(this.size.y) }; }
	getMargins(): number[] { return this.margins.map(MM); }
	getStroke(): { width: number; type: string } {
		return { width: MM(this.strokeWidth || 0), type: this.strokeType || 'solid' };
	}
	getStrokeColorOverride(): string | undefined { return rgbaCss(this.strokeColor); }
	getFill(): SchFillType { return this.fillType; }
	getFillColorOverride(): string | undefined { return rgbaCss(this.fillColor); }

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
