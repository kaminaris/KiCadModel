/**
 * BoardTableCell — TS port of KiCad's PCB_TABLECELL (pcbnew/pcb_tablecell.h).
 * Cells are PCB_TEXTBOX-derived (`(start)/(end)` rectangles, not `(at)/(size)`
 * like the schematic side's SchTableCell).
 */
import { BoardTextBox } from './BoardTextBox';
import { KicadT } from '../core/types';
import { EdaItem } from '../core/EdaItem';
import { KicadUuid } from '../core/KicadUuid';

export class BoardTableCell extends BoardTextBox {
	colSpan = 1;
	rowSpan = 1;

	constructor(parent: EdaItem | null = null, uuid?: KicadUuid) {
		super(parent, uuid, KicadT.PCB_TABLECELL_T);
	}

	clone(): BoardTableCell {
		const c = new BoardTableCell(this.parent, this.uuid);
		c.value = this.value; c.start = this.start.clone(); c.end = this.end.clone(); c.angleDeg = this.angleDeg;
		c.margins = [...this.margins];
		c.fontSize = this.fontSize.clone(); c.fontThickness = this.fontThickness;
		c.isBold = this.isBold; c.isItalic = this.isItalic;
		c.hJustify = this.hJustify; c.vJustify = this.vJustify;
		c.strokeWidth = this.strokeWidth; c.strokeType = this.strokeType;
		c.border = this.border; c.knockout = this.knockout;
		c.setLayer(this.getLayerId());
		c.colSpan = this.colSpan; c.rowSpan = this.rowSpan;
		return c;
	}
}
