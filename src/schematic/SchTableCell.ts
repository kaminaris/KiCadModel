/*
 * SchTableCell — port of eeschema/sch_tablecell.h (SCH_TABLECELL).
 *
 * Copyright The KiCad Developers, see AUTHORS.txt for contributors.
 * GPL-2.0-or-later.
 */
import { SchTextBase } from './SchTextBase';
import { SCH_TABLECELL_T } from '../core/types';
import { Vec2i } from '../core/Vec2i';
import { Box2i } from '../core/Box2i';
import { SchLayerId } from './types';
import { iuToMM, schIuScale } from '../core/IuScale';
import { SchFillType, SchRgba, rgbaCss } from './SchColor';

const MM = (iu: number) => iuToMM(schIuScale, iu);

export class SchTableCell extends SchTextBase {
	size = new Vec2i(0, 0); // IU
	margins: [number, number, number, number] = [0, 0, 0, 0]; // IU (left, right, top, bottom)
	colSpan = 1;
	rowSpan = 1;
	fillType: SchFillType = 'none';
	fillColor?: SchRgba;
	strokeWidth = 0;
	strokeType = 'default';

	constructor(parent: import('../core/EdaItem').EdaItem | null = null, uuid?: import('../core/KicadUuid').KicadUuid) {
		super(SCH_TABLECELL_T, parent, undefined, uuid);
		this.layer = SchLayerId.LAYER_NOTES;
	}

	getBoundingBox(): Box2i { return new Box2i(this.pos.x, this.pos.y, this.size.x, this.size.y); }

	getSize(): { width: number; height: number } { return { width: MM(this.size.x), height: MM(this.size.y) }; }
	getMarginsMM(): number[] { return this.margins.map(MM); }
	getFill(): SchFillType { return this.fillType; }
	getFillColorOverride(): string | undefined { return rgbaCss(this.fillColor); }

	clone(): SchTableCell {
		const c = new SchTableCell(this.parent, this.uuid);
		c.text = this.text.cloneText();
		c.size = this.size.clone();
		c.margins = [...this.margins];
		c.colSpan = this.colSpan;
		c.rowSpan = this.rowSpan;
		c.fillType = this.fillType;
		c.fillColor = this.fillColor ? { ...this.fillColor } : undefined;
		c.strokeWidth = this.strokeWidth;
		c.strokeType = this.strokeType;
		c.pos = this.pos.clone();
		c.layer = this.layer;
		c.unit = this.unit;
		c.bodyStyle = this.bodyStyle;
		return c;
	}
}
