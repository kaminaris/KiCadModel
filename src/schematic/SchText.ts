/*
 * SCH_TEXT / SCH_FIELD — port of eeschema/sch_text.h / sch_field.h (state
 * relevant to the model and the file format). Text attributes (string, font,
 * visibility, orientation, justify) are shared by real text items and fields.
 *
 * Copyright The KiCad Developers, see AUTHORS.txt for contributors.
 * GPL-2.0-or-later.
 */
import { SchematicItem } from './SchematicItem';
import { KicadT, SCH_TEXT_T, SCH_FIELD_T } from '../core/types';
import { Vec2i } from '../core/Vec2i';
import { Box2i } from '../core/Box2i';
import { FieldT } from './types';

/** Horizontal text justification. */
export enum SchTextJustify {
	GR_TEXT_HJUSTIFY_LEFT = -1,
	GR_TEXT_HJUSTIFY_CENTER = 0,
	GR_TEXT_HJUSTIFY_RIGHT = 1,
}

export enum SchTextVJustify {
	GR_TEXT_VJUSTIFY_TOP = -1,
	GR_TEXT_VJUSTIFY_CENTER = 0,
	GR_TEXT_VJUSTIFY_BOTTOM = 1,
}

/** Common text attributes (mirror EDA_TEXT's file-relevant state). */
export class TextAttrs {
	text = '';
	/** Font size in IU (EDA_TEXT m_Size). */
	size = new Vec2i(1524000, 1524000); // default 1.524mm high
	/** Rotation in 10ths of a degree (EDA_TEXT m_TextThickness/m_Orient). */
	rotation = 0; // degrees
	hJustify = SchTextJustify.GR_TEXT_HJUSTIFY_LEFT;
	vJustify = SchTextVJustify.GR_TEXT_VJUSTIFY_BOTTOM;
	/** Visibility flag (file `hide`). */
	isVisible = true;
	isItalic = false;
	isBold = false;
	/** True for placeholder text that isn't rendered directly (power/derived). */
	isPower = false;
	/** True if the text is mirrored (flip). */
	isMirrored = false;
	/** Soft line wrap width in mm (EDA_TEXT m_LineSpacing). */
	lineSpacing = 1.0;

	cloneText(): TextAttrs {
		const t = new TextAttrs();
		t.text = this.text;
		t.size = this.size.clone();
		t.rotation = this.rotation;
		t.hJustify = this.hJustify;
		t.vJustify = this.vJustify;
		t.isVisible = this.isVisible;
		t.isItalic = this.isItalic;
		t.isBold = this.isBold;
		t.isPower = this.isPower;
		t.isMirrored = this.isMirrored;
		t.lineSpacing = this.lineSpacing;
		return t;
	}
}

/** Positioned + attributes base for SCH_TEXT-like items. */
export abstract class SchTextBase extends SchematicItem {
	text: TextAttrs;

	constructor(type: KicadT, parent: import('../core/EdaItem').EdaItem | null = null, layer?: import('./types').SchLayerId, uuid?: import('../core/KicadUuid').KicadUuid) {
		super(type, parent, layer, 0, 0, uuid);
		this.text = new TextAttrs();
	}

	getText(): string { return this.text.text; }
	setText(s: string): void { this.text.text = s; }

	// --- painter-compat accessors (mm) --------------------------------------
	get value(): string { return this.text.text; }
	getOrigin(): { x: number; y: number; rotation: number } {
		return { x: this.pos.x / 1e6, y: this.pos.y / 1e6, rotation: this.text.rotation ?? 0 };
	}
	getUuid(): string { return this.uuid.asString(); }
	getFont(): { height: number; thickness: number; bold: boolean; italic: boolean } {
		return {
			height: Math.max(this.text.size.x, this.text.size.y) / 1e6 || 1.27,
			thickness: this.text.isBold ? Math.max(this.text.size.x, this.text.size.y) / 1e6 / 8 : 0.15,
			bold: this.text.isBold,
			italic: this.text.isItalic,
		};
	}
	getAnchorPoint(): { x: number; y: number } {
		return {
			x: this.text.hJustify === -1 ? 0 : this.text.hJustify === 1 ? 1 : 0.5,
			y: this.text.vJustify === -1 ? 0 : this.text.vJustify === 1 ? 1 : 0.5,
		};
	}

	getBoundingBox(): Box2i {
		// Approximate text extents from font size (KiCad uses glyph metrics).
		const w = Math.round(this.text.size.x * 0.6 * Math.max(1, this.text.text.length));
		return new Box2i(this.pos.x, this.pos.y - this.text.size.y, w, this.text.size.y);
	}
}

/** A concrete SCH_TEXT (free-standing text/comment/label body). */
export class SchText extends SchTextBase {
	constructor(parent: import('../core/EdaItem').EdaItem | null = null, uuid?: import('../core/KicadUuid').KicadUuid) {
		super(SCH_TEXT_T, parent, undefined, uuid);
	}

	clone(): SchText {
		const c = new SchText(this.parent, this.uuid);
		c.text = this.text.cloneText();
		c.pos = this.pos.clone();
		c.layer = this.layer;
		c.unit = this.unit;
		c.bodyStyle = this.bodyStyle;
		return c;
	}
}

/** SCH_FIELD — a field attached to a symbol/sheet (Reference/Value/etc.). */
export class SchField extends SchTextBase {
	/** FIELD_T id (Reference=0, Value=1, Footprint=2, Datasheet=3, ...). */
	fieldId: FieldT = FieldT.USER;
	/** Name override for USER fields (empty uses the default name). */
	name = '';
	/** Offset from the owning item's origin, in IU. */
	offset = new Vec2i(0, 0);

	constructor(parent: import('../core/EdaItem').EdaItem | null = null, fieldId = FieldT.USER, uuid?: import('../core/KicadUuid').KicadUuid) {
		super(SCH_FIELD_T, parent, undefined, uuid);
		this.fieldId = fieldId;
	}

	getName(): string {
		if (this.name) return this.name;
		return getDefaultFieldName(this.fieldId);
	}

	// --- painter-compat aliases (KicadElementProperty shape) — buildSheet()/
	// buildNetclassFlag() read a property list as {propertyName,
	// propertyValue, isHidden(), getOrigin()} regardless of AST vs model. ---
	get propertyName(): string { return this.getName(); }
	get propertyValue(): string { return this.text.text; }
	isHidden(): boolean { return !this.text.isVisible; }

	getBoundingBox(): Box2i {
		const w = Math.round(this.text.size.x * 0.6 * Math.max(1, this.text.text.length));
		return new Box2i(this.pos.x, this.pos.y - this.text.size.y, w, this.text.size.y);
	}
}

import { getDefaultFieldName } from './types';
