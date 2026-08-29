/** PCB_BARCODE — direct model port of pcbnew/pcb_barcode.h. */
import { BoardItem } from './BoardItem';
import { KicadT, PcbLayerId } from '../core/types';
import { Vec2i } from '../core/Vec2i';
import { Box2i } from '../core/Box2i';
import { EdaItem } from '../core/EdaItem';
import { KicadUuid } from '../core/KicadUuid';
import { iuToMM, mmToIU, pcbIuScale } from '../core/IuScale';

export type BoardBarcodeType = 'code39' | 'code128' | 'datamatrix' | 'qr' | 'microqr';
export type BoardBarcodeEcc = 'L' | 'M' | 'Q' | 'H';
const MM = (iu: number) => iuToMM(pcbIuScale, iu);
const IU = (mm: number) => mmToIU(pcbIuScale, mm);

export class BoardBarcode extends BoardItem {
	readonly name = 'barcode';
	pos = new Vec2i(0, 0);
	orientationDeg = 0;
	size = new Vec2i(IU(40), IU(40));
	text = '';
	textHeight = IU(1);
	barcodeType: BoardBarcodeType = 'qr';
	errorCorrection: BoardBarcodeEcc = 'L';
	showText = true;
	knockout = false;
	margin = new Vec2i(0, 0);
	locked = false;

	constructor(parent: EdaItem | null = null, uuid?: KicadUuid) {
		super(KicadT.PCB_BARCODE_T, parent, PcbLayerId.F_SilkS, uuid);
	}

	getPosition(): Vec2i { return this.pos; }
	setPosition(pos: Vec2i): void { this.pos = pos.clone(); }
	getUuid(): string { return this.uuid.asString(); }
	isLocked(): boolean { return this.locked; }
	setLocked(value: boolean): void { this.locked = value; }
	getOrigin(): { x: number; y: number; rotation: number } {
		return { x: MM(this.pos.x), y: MM(this.pos.y), rotation: this.orientationDeg };
	}
	setOrigin(x: number, y: number, rotation = this.orientationDeg): void {
		this.pos = new Vec2i(IU(x), IU(y)); this.orientationDeg = rotation;
	}
	getSize(): { width: number; height: number } { return { width: MM(this.size.x), height: MM(this.size.y) }; }
	setSize(width: number, height: number): void { this.size = new Vec2i(IU(width), IU(height)); }
	getBarcodeText(): string { return this.text; }
	setBarcodeText(text: string): void { this.text = text; }
	getBarcodeType(): BoardBarcodeType { return this.barcodeType; }
	setBarcodeType(type: BoardBarcodeType): void { this.barcodeType = type; }
	getErrorCorrection(): BoardBarcodeEcc { return this.errorCorrection; }
	setErrorCorrection(ecc: BoardBarcodeEcc): void {
		this.errorCorrection = this.barcodeType === 'microqr' && ecc === 'H' ? 'Q' : ecc;
	}
	isTextHidden(): boolean { return !this.showText; }
	setTextHidden(hidden: boolean): void { this.showText = !hidden; }
	getTextHeight(): number { return MM(this.textHeight); }
	setTextHeight(height: number): void { this.textHeight = IU(height); }
	isKnockout(): boolean { return this.knockout; }
	setKnockout(value: boolean): void { this.knockout = value; }
	getMargins(): { x: number; y: number } { return { x: MM(this.margin.x), y: MM(this.margin.y) }; }
	setMargins(x: number, y: number): void { this.margin = new Vec2i(IU(x), IU(y)); }

	getBoundingBox(): Box2i {
		return new Box2i(this.pos.x - this.size.x / 2, this.pos.y - this.size.y / 2, this.size.x, this.size.y);
	}
	move(delta: Vec2i): void { this.pos = this.pos.add(delta); }
	flip(mirror: Vec2i, leftRight: boolean): void {
		this.pos = leftRight ? new Vec2i(2 * mirror.x - this.pos.x, this.pos.y) : new Vec2i(this.pos.x, 2 * mirror.y - this.pos.y);
		this.orientationDeg = ((leftRight ? 180 - this.orientationDeg : -this.orientationDeg) % 360 + 360) % 360;
	}

	clone(): BoardBarcode {
		const copy = new BoardBarcode(this.parent, this.uuid);
		copy.pos = this.pos.clone(); copy.orientationDeg = this.orientationDeg; copy.size = this.size.clone();
		copy.text = this.text; copy.textHeight = this.textHeight; copy.barcodeType = this.barcodeType;
		copy.errorCorrection = this.errorCorrection; copy.showText = this.showText; copy.knockout = this.knockout;
		copy.margin = this.margin.clone(); copy.locked = this.locked; copy.setLayer(this.getLayerId());
		return copy;
	}
}
