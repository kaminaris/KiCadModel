/*
 * SchBusEntry — port of eeschema/sch_bus_entry.h (SCH_BUS_WIRE_ENTRY), a 45°
 * stub connecting a wire/bus into a bus. `(at x y)` is its `start` corner,
 * `(size w h)` the signed diagonal offset to `end` (size components can be
 * negative — the four 45° orientations).
 *
 * Copyright The KiCad Developers, see AUTHORS.txt for contributors.
 * GPL-2.0-or-later.
 */
import { SCH_BUS_WIRE_ENTRY_T } from '../core/types';
import { SchShape } from './SchShape';
import { SchLayerId } from './types';
import { iuToMM, schIuScale } from '../core/IuScale';

const MM = (iu: number) => iuToMM(schIuScale, iu);

export class SchBusEntry extends SchShape {
	constructor(parent: import('../core/EdaItem').EdaItem | null = null, uuid?: import('../core/KicadUuid').KicadUuid) {
		super(parent, uuid, SCH_BUS_WIRE_ENTRY_T);
		this.layer = SchLayerId.LAYER_BUS;
	}

	// --- painter-compat (mm) — buildBusEntry() reads getOrigin()+getSize() ---
	getSize(): { width: number; height: number } {
		return { width: MM(this.end.x - this.start.x), height: MM(this.end.y - this.start.y) };
	}

	clone(): SchBusEntry {
		const c = new SchBusEntry(this.parent, this.uuid);
		c.start = this.start.clone();
		c.end = this.end.clone();
		c.pos = this.pos.clone();
		c.strokeWidth = this.strokeWidth;
		c.layer = this.layer;
		c.unit = this.unit;
		c.bodyStyle = this.bodyStyle;
		return c;
	}
}
