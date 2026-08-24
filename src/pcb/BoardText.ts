/**
 * BoardText — TS port of KiCad's PCB_TEXT (pcbnew/pcb_text.h). A standalone
 * board-level text annotation (`gr_text`). Not BOARD_CONNECTED_ITEM (real
 * KiCad text carries no net).
 */
import { BoardItem } from './BoardItem';
import { KicadT, PcbLayerId } from '../core/types';
import { Vec2i } from '../core/Vec2i';
import { Box2i } from '../core/Box2i';
import { EdaItem } from '../core/EdaItem';
import { KicadUuid } from '../core/KicadUuid';
import { iuToMM, pcbIuScale } from '../core/IuScale';

const MM = (iu: number) => iuToMM(pcbIuScale, iu);

export class BoardText extends BoardItem {
	value = '';
	pos = new Vec2i(0, 0);
	rotationDeg = 0;
	fontSize = new Vec2i(1000000, 1000000); // IU, default 1mm
	fontThickness = 150000; // IU
	isBold = false;
	isItalic = false;
	hJustify: -1 | 0 | 1 = 0; // left/center/right
	vJustify: -1 | 0 | 1 = 0; // top/center/bottom
	hidden = false;
	knockout = false;
	mirrored = false;

	constructor(parent: EdaItem | null = null, uuid?: KicadUuid) {
		super(KicadT.PCB_TEXT_T, parent, PcbLayerId.F_SilkS, uuid);
	}

	getPosition(): Vec2i { return this.pos; }
	setPosition(p: Vec2i): void { this.pos = p.clone(); }
	getUuid(): string { return this.uuid.asString(); }

	getBoundingBox(): Box2i {
		const w = Math.round(this.fontSize.x * 0.6 * Math.max(1, this.value.length));
		return new Box2i(this.pos.x, this.pos.y - this.fontSize.y, w, this.fontSize.y);
	}

	move(v: Vec2i): void { this.pos = this.pos.add(v); }
	flip(_m: Vec2i, _lr: boolean): void { this.mirrored = !this.mirrored; }

	// --- painter-compat accessors (mm) --------------------------------------
	getOrigin(): { x: number; y: number; rotation: number } {
		return { x: MM(this.pos.x), y: MM(this.pos.y), rotation: this.rotationDeg };
	}
	getFont(): { height: number; thickness: number; bold: boolean; italic: boolean } {
		return {
			height: MM(this.fontSize.y || this.fontSize.x) || 1,
			thickness: MM(this.fontThickness) || 0.15,
			bold: this.isBold,
			italic: this.isItalic,
		};
	}
	getAnchorPoint(): { x: number; y: number } {
		return { x: this.hJustify === -1 ? 0 : this.hJustify === 1 ? 1 : 0.5, y: this.vJustify === -1 ? 0 : this.vJustify === 1 ? 1 : 0.5 };
	}
	isHidden(): boolean { return this.hidden; }
	isKnockout(): boolean { return this.knockout; }

	clone(): BoardText {
		const c = new BoardText(this.parent, this.uuid);
		c.value = this.value; c.pos = this.pos.clone(); c.rotationDeg = this.rotationDeg;
		c.fontSize = this.fontSize.clone(); c.fontThickness = this.fontThickness;
		c.isBold = this.isBold; c.isItalic = this.isItalic;
		c.hJustify = this.hJustify; c.vJustify = this.vJustify;
		c.hidden = this.hidden; c.knockout = this.knockout; c.mirrored = this.mirrored;
		c.setLayer(this.getLayerId());
		return c;
	}
}
