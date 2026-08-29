/*
 * SchText — port of eeschema/sch_text.h (SCH_TEXT), a free-standing
 * text/comment body.
 *
 * Copyright The KiCad Developers, see AUTHORS.txt for contributors.
 * GPL-2.0-or-later.
 */
import { SCH_TEXT_T } from '../core/types';
import { SchTextBase } from './SchTextBase';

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
