/*
 * SCH_ITEM base — port of eeschema/sch_item.h (state relevant to the model
 * and the KiCad file format). Extends EdaItem with the schematic layer, unit,
 * body-style and position that every schematic item carries.
 *
 * Copyright The KiCad Developers, see AUTHORS.txt for contributors.
 * GPL-2.0-or-later.
 */
import { EdaItem } from '../core/EdaItem';
import { KicadT, SCH_PIN_T } from '../core/types';
import { Vec2i } from '../core/Vec2i';
import { Box2i } from '../core/Box2i';
import { SchLayerId } from './types';

export abstract class SchematicItem extends EdaItem {
	layer: SchLayerId;
	/** 0 = common to all units (KiCad: "All Units"), not the first unit. */
	unit: number;
	/** 0 = common to all body styles. */
	bodyStyle: number;
	protected pos: Vec2i;

	constructor(type: KicadT, parent: EdaItem | null = null, layer = SchLayerId.LAYER_DEVICE,
		unit = 0, bodyStyle = 0, uuid?: import('../core/KicadUuid').KicadUuid) {
		super(type, parent, uuid);
		this.layer = layer;
		this.unit = unit;
		this.bodyStyle = bodyStyle;
		this.pos = new Vec2i(0, 0);
	}

	getPosition(): Vec2i { return this.pos; }
	setPosition(p: Vec2i): void { this.pos = p.clone(); }
	getPos(): Vec2i { return this.pos; }

	getUnit(): number { return this.unit; }
	setUnit(u: number): void { this.unit = u; }

	getBodyStyle(): number { return this.bodyStyle; }
	setBodyStyle(b: number): void { this.bodyStyle = b; }

	getLayer(): SchLayerId { return this.layer; }
	setLayer(l: SchLayerId): void { this.layer = l; }

	/** True if this item sits on the wire layer (SCH_ITEM::IsType SCH_ITEM_LOCATE_WIRE_T). */
	isWireLike(): boolean { return this.layer === SchLayerId.LAYER_WIRE; }
	isBusLike(): boolean { return this.layer === SchLayerId.LAYER_BUS; }

	/** The schematic renderer/netlist surface. Subclasses must implement. */
	abstract getBoundingBox(): Box2i;

	/** Mirror SCH_ITEM::IsType — a needle is 'matched' by type OR the wire/bus
	 *  layer aliases. */
	matches(scanTypes: readonly KicadT[]): boolean {
		if (scanTypes.includes(this.type)) return true;
		for (const t of scanTypes) {
			if (t === 78 /* SCH_ITEM_LOCATE_WIRE_T */ && this.layer === SchLayerId.LAYER_WIRE) return true;
			if (t === 79 /* SCH_ITEM_LOCATE_BUS_T */ && this.layer === SchLayerId.LAYER_BUS) return true;
		}
		return false;
	}

	/** True for pins (SCH_PIN_T). */
	isPin(): boolean { return this.type === SCH_PIN_T; }

	/** Move by delta (KiCad SCH_ITEM::Move). `Vec2i` is immutable ("All
	 *  operations that return a vector are pure" — its own doc comment), so
	 *  `.add()` must be reassigned, not called as a bare statement — same
	 *  bug (and same fix) as SchShape.setPosition(). */
	move(delta: Vec2i): void {
		this.pos = this.pos.add(delta);
	}

	rotate(center: Vec2i, angle45deg: number): void {
		const rel = this.pos.sub(center);
		const a = (angle45deg & 0x7) * 45;
		const rad = (a * Math.PI) / 180;
		const cos = Math.round(Math.cos(rad));
		const sin = Math.round(Math.sin(rad));
		this.pos = new Vec2i(center.x + rel.x * cos - rel.y * sin, center.y + rel.x * sin + rel.y * cos);
	}
}
