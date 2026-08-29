/*
 * SCH_BITMAP — port of eeschema/sch_bitmap.h (model/file-format state). An
 * embedded raster image; `(at x y)` is the image's center, `(scale s)`
 * multiplies its encoded pixel resolution. The actual on-page size depends
 * on the image's DPI metadata and KiCad's version-era scale compensation
 * (see kicad-render's embeddedImageInfo/buildSchImage) — this model class
 * only stores the raw decoded payload plus a rough bbox estimate for spatial
 * indexing; the painter computes the authoritative pixel-accurate rectangle.
 *
 * Copyright The KiCad Developers, see AUTHORS.txt for contributors.
 * GPL-2.0-or-later.
 */
import { SchematicItem } from './SchematicItem';
import { SCH_BITMAP_T } from '../core/types';
import { Box2i } from '../core/Box2i';
import { Vec2i } from '../core/Vec2i';
import { SchLayerId } from './types';
import { iuToMM, mmToIU, schIuScale } from '../core/IuScale';

const MM = (iu: number) => iuToMM(schIuScale, iu);
const IU = (mm: number) => mmToIU(schIuScale, mm);

/** Reads just the pixel width/height out of a decoded (raw-byte-string) PNG/
 *  GIF/JPEG payload — a small local copy of embeddedImageInfo's header
 *  parsing (kept independent so kicad-model doesn't depend on kicad-render). */
function decodedImagePixelSize(data: string): { width: number; height: number } | null {
	const byteAt = (i: number) => i < data.length ? data.charCodeAt(i) & 0xff : 0;
	const be16 = (i: number) => (byteAt(i) << 8) | byteAt(i + 1);
	const be32 = (i: number) => ((byteAt(i) * 0x1000000) + (byteAt(i + 1) << 16) + (byteAt(i + 2) << 8) + byteAt(i + 3)) >>> 0;
	const le16 = (i: number) => byteAt(i) | (byteAt(i + 1) << 8);
	if (data.length >= 24 && byteAt(0) === 0x89 && byteAt(1) === 0x50 && byteAt(2) === 0x4e && byteAt(3) === 0x47) {
		return { width: be32(16), height: be32(20) };
	}
	if (data.length >= 10 && data.slice(0, 3) === 'GIF') {
		return { width: le16(6), height: le16(8) };
	}
	if (data.length >= 4 && byteAt(0) === 0xff && byteAt(1) === 0xd8) {
		let index = 2;
		while (index + 8 < data.length) {
			if (byteAt(index) !== 0xff) { index++; continue; }
			while (byteAt(index) === 0xff) index++;
			const marker = byteAt(index++);
			if (marker === 0xd8 || marker === 0xd9 || (marker >= 0xd0 && marker <= 0xd7)) continue;
			const length = be16(index);
			if (length < 2 || index + length > data.length) break;
			if ((marker >= 0xc0 && marker <= 0xc3) || (marker >= 0xc5 && marker <= 0xc7)
				|| (marker >= 0xc9 && marker <= 0xcb) || (marker >= 0xcd && marker <= 0xcf)) {
				return { width: be16(index + 5), height: be16(index + 3) };
			}
			index += length;
		}
	}
	return null;
}

/** Default KiCad-authored image PPI (before any pHYs chunk / version-era
 *  compensation) — used only for the model's approximate bbox. */
const DEFAULT_PPI = 300;

export class SchImage extends SchematicItem {
	/** Decoded (already base64-decoded) raw binary payload, one char per
	 *  byte — matches kicad-io's KicadElementData.data. */
	data = '';
	scale = 1;

	constructor(parent: import('../core/EdaItem').EdaItem | null = null, uuid?: import('../core/KicadUuid').KicadUuid) {
		super(SCH_BITMAP_T, parent, undefined, 0, 0, uuid);
		this.layer = SchLayerId.LAYER_NOTES;
	}

	getBoundingBox(): Box2i {
		const size = this.data ? decodedImagePixelSize(this.data) : null;
		const pixelSizeMm = 25.4 / DEFAULT_PPI;
		const wMm = size ? size.width * pixelSizeMm * this.scale : 10 * this.scale;
		const hMm = size ? size.height * pixelSizeMm * this.scale : 10 * this.scale;
		const w = IU(wMm), h = IU(hMm);
		return new Box2i(this.pos.x - w / 2, this.pos.y - h / 2, w, h);
	}

	/** AST tag-name compatibility — see SchShape.name's own doc comment
	 *  (`resizeElementBoundsById` checks `el.name === 'image'`). */
	readonly name = 'image';

	// --- painter-compat accessors --------------------------------------------
	getData(): string { return this.data; }
	getScale(): number { return this.scale; }
	/** Setter parity for live editing (image resize-by-corner-handle:
	 *  `el.setScale(...)`). */
	setScale(s: number): void { this.scale = s; }
	getOrigin(): { x: number; y: number } { return { x: MM(this.pos.x), y: MM(this.pos.y) }; }
	/** Setter parity for live editing (translateElementGeometry's generic
	 *  getOrigin/setOrigin drag path, and the resize handlers' recenter
	 *  step). Third (rotation) arg accepted but ignored — a bitmap image has
	 *  no orientation concept, matching getOrigin()'s own 2-field return. */
	setOrigin(x: number, y: number, _rotation?: number): void { this.pos = new Vec2i(IU(x), IU(y)); }
	getUuid(): string { return this.uuid.asString(); }

	clone(): SchImage {
		const c = new SchImage(this.parent, this.uuid);
		c.data = this.data;
		c.scale = this.scale;
		c.pos = this.pos.clone();
		c.layer = this.layer;
		return c;
	}
}
