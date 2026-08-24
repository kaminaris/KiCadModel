/*
 * Connection + label + junction items — port of eeschema/sch_line.h,
 * sch_bus_entry.h, sch_label.h, sch_global_label.h, sch_hier_label.h,
 * sch_directive_label.h, sch_junction.h, sch_no_connect.h (model/file-format
 * state). Wires/bus lines carry a start/end; labels carry text + a shape;
 * junctions/no-connects just carry a position.
 *
 * Copyright The KiCad Developers, see AUTHORS.txt for contributors.
 * GPL-2.0-or-later.
 */
import { SchematicItem } from './SchematicItem';
import {
	SCH_LINE_T, SCH_LABEL_T, SCH_GLOBAL_LABEL_T, SCH_HIER_LABEL_T,
	SCH_DIRECTIVE_LABEL_T, SCH_JUNCTION_T, SCH_NO_CONNECT_T, SCH_BUS_WIRE_ENTRY_T,
} from '../core/types';
import { Vec2i } from '../core/Vec2i';
import { Box2i } from '../core/Box2i';
import { SchShape } from './SchShape';
import { SchTextBase, SchField } from './SchText';
import { SchLayerId } from './types';
import { iuToMM, schIuScale } from '../core/IuScale';

const MM = (iu: number) => iuToMM(schIuScale, iu);

/** Painter-compat mm origin/points (mirrors kicad-io's accessors). */
export function mmOrigin(x: number, y: number): { x: number; y: number; rotation: number } {
	return { x: MM(x), y: MM(y), rotation: 0 };
}

/** A wire or bus connection line (SCH_LINE). `layer` is LAYER_WIRE / LAYER_BUS. */
export class SchWire extends SchShape {
	/** True if this is a bus line (LAYER_BUS). */
	isBus = false;
	strokeType = 'default';
	strokeWidth = 0;

	constructor(parent: import('../core/EdaItem').EdaItem | null = null, uuid?: import('../core/KicadUuid').KicadUuid, name = 'wire') {
		super(parent, uuid, SCH_LINE_T);
		this.isBus = name === 'bus';
		this.layer = this.isBus ? SchLayerId.LAYER_BUS : SchLayerId.LAYER_WIRE;
	}

	getStartPt(): Vec2i { return this.start; }
	getEndPt(): Vec2i { return this.end; }

	getBoundingBox(): Box2i {
		const pts = this.points.length >= 2 ? this.points : [this.start, this.end];
		return Box2i.fromPoints(pts).inflate(Math.ceil(this.strokeWidth / 2));
	}

	// --- painter-compat (mm) ------------------------------------------------
	getUuid(): string { return this.uuid.asString(); }
	getPoints(): { x: number; y: number }[] {
		const pts = this.points.length ? this.points : [this.start, this.end];
		return pts.map(p => ({ x: MM(p.x), y: MM(p.y) }));
	}
	getStroke(): { width: number; type: string } {
		return { width: MM(this.strokeWidth || 0) || (this.isBus ? 0.3 : 0.15), type: this.strokeType || 'solid' };
	}
	getOrigin(): { x: number; y: number; rotation: number } {
		return mmOrigin(this.start.x, this.start.y);
	}
	clone(): SchWire {
		const c = new SchWire(this.parent, this.uuid, this.isBus ? 'bus' : 'wire');
		c.start = this.start.clone();
		c.end = this.end.clone();
		c.points = this.points.map(p => p.clone());
		c.strokeWidth = this.strokeWidth;
		c.strokeType = this.strokeType;
		c.layer = this.layer;
		c.unit = this.unit;
		c.bodyStyle = this.bodyStyle;
		c.filled = this.filled;
		return c;
	}
}

/** A bus entry (45° stub connecting a wire/bus into a bus) — SCH_BUS_WIRE_ENTRY
 *  (eeschema/sch_bus_entry.h). `(at x y)` is its `start` corner, `(size w h)`
 *  the signed diagonal offset to `end` (size components can be negative —
 *  the four 45° orientations). */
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

/** Base for LABEL-family items (label / global / hierarchical / directive). */
export abstract class SchLabelBase extends SchTextBase {
	/** Label shape (input/output/tristate/passive not applicable for labels). */
	shape = 'input';
	/** Direction the label points (rotation in 10ths, from `(at x y rot)`). */
	rotationDeg = 0;

	constructor(type: number, parent: import('../core/EdaItem').EdaItem | null = null, uuid?: import('../core/KicadUuid').KicadUuid) {
		super(type as never, parent, undefined, uuid);
	}

	// mmOrigin() hardcodes rotation:0 (fine for wires/junctions, which have
	// no orientation) — labels DO carry one via the file's `(at x y rot)`,
	// stored in `rotationDeg`; every label-flag/arrow-direction computation
	// downstream (buildGlobalLabel/buildHierLabel/buildNetclassFlag) reads
	// getOrigin().rotation, so reusing the wire/junction helper as-is here
	// silently zeroed every model-path label's orientation.
	getOrigin(): { x: number; y: number; rotation: number } {
		return { ...mmOrigin(this.pos.x, this.pos.y), rotation: this.rotationDeg };
	}
	getUuid(): string { return this.uuid.asString(); }
	getShape(): string { return this.shape; }
	/** The label's text, under the painter's `getName()` name. */
	getName(): string { return this.getText(); }
	/** Painter font metrics (mm) — readElementFontMetrics' `getFont()` path. */
	getFont(): { height: number; thickness: number; bold: boolean; italic: boolean } {
		return {
			height: MM(this.text.size.y || this.text.size.x) || 1.27,
			thickness: this.text.isBold ? this.text.size.y / 8 : 0.15,
			bold: this.text.isBold,
			italic: this.text.isItalic,
		};
	}
	/** Painter justify anchor — default centered. */
	getAnchorPoint(): { x: number; y: number } { return { x: 0.5, y: 0.5 }; }

	clone(): SchLabelBase {
		const c = new (this.constructor as new (p: any, u?: any) => SchLabelBase)(this.parent, this.uuid) as SchLabelBase;
		c.text.text = this.text.text;
		c.text.size = this.text.size.clone();
		c.text.rotation = this.text.rotation;
		c.text.hJustify = this.text.hJustify;
		c.text.vJustify = this.text.vJustify;
		c.text.isVisible = this.text.isVisible;
		c.text.isBold = this.text.isBold;
		c.text.isItalic = this.text.isItalic;
		c.text.isPower = this.text.isPower;
		c.pos = this.pos.clone();
		c.shape = this.shape;
		c.rotationDeg = this.rotationDeg;
		c.layer = this.layer;
		c.unit = this.unit;
		c.bodyStyle = this.bodyStyle;
		if (this instanceof SchDirectiveLabel && c instanceof SchDirectiveLabel) {
			c.pinLength = this.pinLength;
			c.properties = this.properties.map(p => {
				const n = new SchField(c, p.fieldId, p.uuid);
				n.name = p.name; n.text = p.text.cloneText(); n.pos = p.pos.clone(); n.offset = p.offset.clone();
				return n;
			});
		}
		return c;
	}
}

export class SchLabel extends SchLabelBase {
	constructor(parent: import('../core/EdaItem').EdaItem | null = null, uuid?: import('../core/KicadUuid').KicadUuid) {
		super(SCH_LABEL_T, parent, uuid);
		this.layer = SchLayerId.LAYER_LOCLABEL;
	}
}

export class SchGlobalLabel extends SchLabelBase {
	constructor(parent: import('../core/EdaItem').EdaItem | null = null, uuid?: import('../core/KicadUuid').KicadUuid) {
		super(SCH_GLOBAL_LABEL_T, parent, uuid);
		this.layer = SchLayerId.LAYER_GLOBLABEL;
	}
}

export class SchHierLabel extends SchLabelBase {
	constructor(parent: import('../core/EdaItem').EdaItem | null = null, uuid?: import('../core/KicadUuid').KicadUuid) {
		super(SCH_HIER_LABEL_T, parent, uuid);
		this.layer = SchLayerId.LAYER_HIERLABEL;
	}
}

/** `(netclass_flag "" (length L) (shape S) (at x y rot) ... (property "Netclass" "name" (at ...) ...))`
 *  — a netclass/rule-area directive flag (SCH_DIRECTIVE_LABEL, KiCad 10). */
export class SchDirectiveLabel extends SchLabelBase {
	/** `(length ...)` — the flag's pin/stem length, IU. Default 2.54mm. */
	pinLength = 2540000;
	/** `(property "Netclass" "value" ...)` children (0 or more). */
	properties: SchField[] = [];

	constructor(parent: import('../core/EdaItem').EdaItem | null = null, uuid?: import('../core/KicadUuid').KicadUuid) {
		super(SCH_DIRECTIVE_LABEL_T, parent, uuid);
		this.layer = SchLayerId.LAYER_WIRE;
	}

	getPinLength(): number { return MM(this.pinLength); }
	getProperties(): SchField[] { return this.properties; }
}

/** Wire junction dot (SCH_JUNCTION). */
export class SchJunction extends SchematicItem {
	constructor(parent: import('../core/EdaItem').EdaItem | null = null, uuid?: import('../core/KicadUuid').KicadUuid) {
		super(SCH_JUNCTION_T, parent, undefined, 0, 0, uuid);
		this.layer = SchLayerId.LAYER_JUNCTION;
	}
	getBoundingBox(): Box2i { return new Box2i(this.pos.x - 50000, this.pos.y - 50000, 100000, 100000); }
	getOrigin(): { x: number; y: number; rotation: number } { return mmOrigin(this.pos.x, this.pos.y); }
	getUuid(): string { return this.uuid.asString(); }
	clone(): SchJunction {
		const c = new SchJunction(this.parent, this.uuid);
		c.pos = this.pos.clone(); c.layer = this.layer; c.unit = this.unit; c.bodyStyle = this.bodyStyle;
		return c;
	}
}

/** No-connect flag (SCH_NO_CONNECT). */
export class SchNoConnect extends SchematicItem {
	constructor(parent: import('../core/EdaItem').EdaItem | null = null, uuid?: import('../core/KicadUuid').KicadUuid) {
		super(SCH_NO_CONNECT_T, parent, undefined, 0, 0, uuid);
		this.layer = SchLayerId.LAYER_NOCONNECT;
	}
	getBoundingBox(): Box2i { return new Box2i(this.pos.x - 50000, this.pos.y - 50000, 100000, 100000); }
	getOrigin(): { x: number; y: number; rotation: number } { return mmOrigin(this.pos.x, this.pos.y); }
	getUuid(): string { return this.uuid.asString(); }
	clone(): SchNoConnect {
		const c = new SchNoConnect(this.parent, this.uuid);
		c.pos = this.pos.clone(); c.layer = this.layer; c.unit = this.unit; c.bodyStyle = this.bodyStyle;
		return c;
	}
}
