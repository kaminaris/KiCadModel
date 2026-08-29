/*
 * SchJunction — port of eeschema/sch_junction.h (SCH_JUNCTION), a wire
 * junction dot.
 *
 * Copyright The KiCad Developers, see AUTHORS.txt for contributors.
 * GPL-2.0-or-later.
 */
import { SchematicItem } from './SchematicItem';
import { SCH_JUNCTION_T } from '../core/types';
import { Vec2i } from '../core/Vec2i';
import { Box2i } from '../core/Box2i';
import { SchLayerId } from './types';
import { iuToMM, mmToIU, schIuScale } from '../core/IuScale';

const MM = (iu: number) => iuToMM(schIuScale, iu);
const IUV = (mm: number) => mmToIU(schIuScale, mm);

/** Painter-compat mm origin (mirrors kicad-io's accessors). Small enough to
 *  duplicate per-file (same convention as the local MM/IUV consts above)
 *  rather than introduce a cross-file dependency between otherwise-unrelated
 *  classes just to share one line. */
function mmOrigin(x: number, y: number): { x: number; y: number; rotation: number } {
	return { x: MM(x), y: MM(y), rotation: 0 };
}

export class SchJunction extends SchematicItem {
	/** IU; 0 means "use the theme default size" (real KiCad's own convention). */
	diameter = 0;
	colorOverride?: import('./SchColor').SchRgba;

	constructor(parent: import('../core/EdaItem').EdaItem | null = null, uuid?: import('../core/KicadUuid').KicadUuid) {
		super(SCH_JUNCTION_T, parent, undefined, 0, 0, uuid);
		this.layer = SchLayerId.LAYER_JUNCTION;
	}
	getBoundingBox(): Box2i { return new Box2i(this.pos.x - 50000, this.pos.y - 50000, 100000, 100000); }
	/** Setter parity — matches kicad-io's `KicadElementJunction.getDiameter()`/
	 *  `setDiameter()` (mm). */
	getDiameter(): number { return MM(this.diameter); }
	setDiameter(mm: number): void { this.diameter = IUV(mm); }
	/** Setter parity — matches kicad-io's `KicadElementJunction.
	 *  getColorOverride()`/`setColor()`: null (not undefined) distinguishes
	 *  "no override" from "explicitly set", and a present-but-all-zero color
	 *  counts as unset too (real KiCad's own COLOR4D::UNSPECIFIED sentinel). */
	getColorOverride(): string | null {
		const c = this.colorOverride;
		if (!c || (c.r === 0 && c.g === 0 && c.b === 0 && c.a === 0)) return null;
		return `rgba(${ c.r }, ${ c.g }, ${ c.b }, ${ c.a })`;
	}
	setColor(r: number, g: number, b: number, a: number): void { this.colorOverride = { r, g, b, a }; }
	getOrigin(): { x: number; y: number; rotation: number } { return mmOrigin(this.pos.x, this.pos.y); }
	/** Setter parity for live editing (translateElementGeometry's generic
	 *  drag path). */
	setOrigin(x: number, y: number): void { this.pos = new Vec2i(IUV(x), IUV(y)); }
	getUuid(): string { return this.uuid.asString(); }
	clone(): SchJunction {
		const c = new SchJunction(this.parent, this.uuid);
		c.pos = this.pos.clone(); c.layer = this.layer; c.unit = this.unit; c.bodyStyle = this.bodyStyle;
		return c;
	}
}
