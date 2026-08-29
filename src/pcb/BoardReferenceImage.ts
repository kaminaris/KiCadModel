/** PCB_REFERENCE_IMAGE — direct model port of pcbnew/pcb_reference_image.h. */
import { BoardItem } from './BoardItem';
import { KicadT, PcbLayerId } from '../core/types';
import { Vec2i } from '../core/Vec2i';
import { Box2i } from '../core/Box2i';
import { EdaItem } from '../core/EdaItem';
import { KicadUuid } from '../core/KicadUuid';
import { iuToMM, mmToIU, pcbIuScale } from '../core/IuScale';

export class BoardReferenceImage extends BoardItem {
	readonly name = 'image';
	pos = new Vec2i(0, 0);
	imageScale = 1;
	data = '';
	locked = false;

	constructor(parent: EdaItem | null = null, uuid?: KicadUuid) {
		super(KicadT.PCB_REFERENCE_IMAGE_T, parent, PcbLayerId.F_Cu, uuid);
	}

	getPosition(): Vec2i { return this.pos; }
	setPosition(pos: Vec2i): void { this.pos = pos.clone(); }
	getUuid(): string { return this.uuid.asString(); }
	isLocked(): boolean { return this.locked; }
	setLocked(locked: boolean): void { this.locked = locked; }
	getData(): string { return this.data; }
	getScale(): number { return this.imageScale; }
	setScale(scale: number): void { this.imageScale = Number.isFinite(scale) && scale > 0 ? scale : 1; }

	// kicad-io/BoardPainter-compatible accessor; model coordinates remain IU.
	getOrigin(): { x: number; y: number } {
		return { x: iuToMM(pcbIuScale, this.pos.x), y: iuToMM(pcbIuScale, this.pos.y) };
	}
	setOrigin(x: number, y: number): void {
		this.pos = new Vec2i(mmToIU(pcbIuScale, x), mmToIU(pcbIuScale, y));
	}

	getBoundingBox(): Box2i { return new Box2i(this.pos.x, this.pos.y, 0, 0); }
	move(delta: Vec2i): void { this.pos = this.pos.add(delta); }
	flip(mirror: Vec2i, leftRight: boolean): void {
		this.pos = leftRight
			? new Vec2i(2 * mirror.x - this.pos.x, this.pos.y)
			: new Vec2i(this.pos.x, 2 * mirror.y - this.pos.y);
	}

	clone(): BoardReferenceImage {
		const copy = new BoardReferenceImage(this.parent, this.uuid);
		copy.pos = this.pos.clone();
		copy.imageScale = this.imageScale;
		copy.data = this.data;
		copy.locked = this.locked;
		copy.setLayer(this.getLayerId());
		return copy;
	}
}
