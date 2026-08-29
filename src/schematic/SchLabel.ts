/*
 * Label-family items — port of eeschema/sch_label.h (SCH_LABEL_BASE,
 * SCH_LABEL, SCH_GLOBALLABEL, SCH_HIERLABEL, SCH_DIRECTIVE_LABEL — all one
 * real KiCad file, kept together here too).
 *
 * Copyright The KiCad Developers, see AUTHORS.txt for contributors.
 * GPL-2.0-or-later.
 */
import {
	SCH_LABEL_T, SCH_GLOBAL_LABEL_T, SCH_HIER_LABEL_T, SCH_DIRECTIVE_LABEL_T,
} from '../core/types';
import { Vec2i } from '../core/Vec2i';
import { SchTextBase } from './SchTextBase';
import { SchField } from './SchField';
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
	/** Setter parity for live editing (translateElementGeometry's generic
	 *  drag path) — overrides SchTextBase's own setOrigin() since a label
	 *  stores its rotation in `rotationDeg`, not `text.rotation` (see
	 *  getOrigin()'s own doc comment on why). */
	setOrigin(x: number, y: number, rotation?: number): void {
		this.pos = new Vec2i(IUV(x), IUV(y));
		if (rotation !== undefined) this.rotationDeg = rotation;
	}
	getUuid(): string { return this.uuid.asString(); }
	getShape(): string { return this.shape; }
	/** Setter parity for live editing (`setLabelShape()` — global/hier/
	 *  directive label shape change after placement). */
	setShape(shape: string): void { this.shape = shape; }
	/** The label's text, under the painter's `getName()` name. */
	getName(): string { return this.getText(); }
	/** Setter parity for live editing (`renameLabel()`'s `el.setName()` path). */
	setName(s: string): void { this.setText(s); }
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
				n.name = p.name; n.text = p.text.cloneText(); n.setPosition(p.getPos()); n.offset = p.offset.clone();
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
	/** Setter parity for live editing (property panel's "Pin Length" row for
	 *  a directive label). */
	setPinLength(mm: number): void { this.pinLength = IUV(mm); }
	getProperties(): SchField[] { return this.properties; }
}
