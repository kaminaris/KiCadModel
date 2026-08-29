/*
 * SchField — port of eeschema/sch_field.h (SCH_FIELD), a field attached to a
 * symbol/sheet (Reference/Value/etc.).
 *
 * Copyright The KiCad Developers, see AUTHORS.txt for contributors.
 * GPL-2.0-or-later.
 */
import { SCH_FIELD_T } from '../core/types';
import { Vec2i } from '../core/Vec2i';
import { Box2i } from '../core/Box2i';
import { FieldT, getDefaultFieldName } from './types';
import { SchTextBase } from './SchTextBase';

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

	clone(): SchField {
		const c = new SchField(this.parent, this.fieldId, this.uuid);
		c.name = this.name;
		c.text = this.text.cloneText();
		c.pos = this.pos.clone();
		c.offset = this.offset.clone();
		c.layer = this.layer;
		c.unit = this.unit;
		c.bodyStyle = this.bodyStyle;
		return c;
	}
}
