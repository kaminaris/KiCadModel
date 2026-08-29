/**
 * BoardTextBox — TS port of KiCad's PCB_TEXTBOX (pcbnew/pcb_textbox.h).
 * A root-level `gr_text_box`: an axis-aligned `(start)/(end)` rectangle
 * (NOT schematic's `(at)/(size)` form) with a border, margins, and text.
 */
import { BoardItem } from './BoardItem';
import { KicadT, PcbLayerId } from '../core/types';
import { Vec2i } from '../core/Vec2i';
import { Box2i } from '../core/Box2i';
import { EdaItem } from '../core/EdaItem';
import { KicadUuid } from '../core/KicadUuid';
import { iuToMM, pcbIuScale } from '../core/IuScale';

const MM = (iu: number) => iuToMM(pcbIuScale, iu);

export class BoardTextBox extends BoardItem {
	value = '';
	start = new Vec2i(0, 0);
	end = new Vec2i(0, 0);
	angleDeg = 0;
	margins: [number, number, number, number] = [0, 0, 0, 0]; // IU
	fontSize = new Vec2i(1000000, 1000000); // IU
	fontThickness = 150000; // IU
	isBold = false;
	isItalic = false;
	hJustify: -1 | 0 | 1 = 0;
	vJustify: -1 | 0 | 1 = 0;
	mirrored = false;
	strokeWidth = 0; // IU
	strokeType = 'default';
	border = true;
	knockout = false;

	constructor(parent: EdaItem | null = null, uuid?: KicadUuid, type: KicadT = KicadT.PCB_TEXTBOX_T) {
		super(type, parent, PcbLayerId.F_SilkS, uuid);
	}

	getUuid(): string { return this.uuid.asString(); }
	getBoundingBox(): Box2i { return Box2i.fromPoints([this.start, this.end]); }
	move(v: Vec2i): void { this.start = this.start.add(v); this.end = this.end.add(v); }
	flip(_m: Vec2i, _lr: boolean): void { /* handled at the layer level by callers */ }

	// --- painter-compat accessors (mm) --------------------------------------
	getStartEnd(): { start: { x: number; y: number }; end: { x: number; y: number } } {
		return { start: { x: MM(this.start.x), y: MM(this.start.y) }, end: { x: MM(this.end.x), y: MM(this.end.y) } };
	}
	getFont(): { height: number; thickness: number; bold: boolean; italic: boolean } {
		return { height: MM(this.fontSize.y || this.fontSize.x) || 1, thickness: MM(this.fontThickness) || 0.15, bold: this.isBold, italic: this.isItalic };
	}
	getAnchorPoint(): { x: number; y: number } {
		return { x: this.hJustify === -1 ? 0 : this.hJustify === 1 ? 1 : 0.5, y: this.vJustify === -1 ? 0 : this.vJustify === 1 ? 1 : 0.5 };
	}
	getStroke(): { width: number; type: string } { return { width: MM(this.strokeWidth || 0) || 0.1, type: this.strokeType || 'default' }; }
	getAngleDeg(): number { return this.angleDeg; }
	getMarginsMM(): number[] { return this.margins.map(MM); }
	/** Painter-compat shim for the AST's generic getSimpleChildValue('border'/'knockout') reads. */
	getSimpleChildValue(name: string): unknown {
		if (name === 'border') return this.border;
		if (name === 'knockout') return this.knockout;
		return undefined;
	}

	clone(): BoardTextBox {
		const c = new BoardTextBox(this.parent, this.uuid);
		c.value = this.value; c.start = this.start.clone(); c.end = this.end.clone(); c.angleDeg = this.angleDeg;
		c.margins = [...this.margins];
		c.fontSize = this.fontSize.clone(); c.fontThickness = this.fontThickness;
		c.isBold = this.isBold; c.isItalic = this.isItalic;
		c.hJustify = this.hJustify; c.vJustify = this.vJustify;
		c.mirrored = this.mirrored;
		c.strokeWidth = this.strokeWidth; c.strokeType = this.strokeType;
		c.border = this.border; c.knockout = this.knockout;
		c.setLayer(this.getLayerId());
		return c;
	}
}
