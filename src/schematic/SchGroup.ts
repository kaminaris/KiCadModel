/*
 * SCH_GROUP — port of eeschema/sch_group.h (model/file-format state). A
 * named, uuid-referenced collection of other items' uuids (selection/editing
 * convenience only — real KiCad draws no outline for a group by default, and
 * neither painter path here does either). Groups can nest: a group's member
 * list may itself contain another group's uuid.
 *
 * Copyright The KiCad Developers, see AUTHORS.txt for contributors.
 * GPL-2.0-or-later.
 */
import { SchematicItem } from './SchematicItem';
import { SCH_GROUP_T } from '../core/types';
import { Box2i } from '../core/Box2i';

export class SchGroup extends SchematicItem {
	groupName = '';
	/** Member uuids (may reference ordinary items or nested groups). */
	memberUuids: string[] = [];
	locked = false;

	constructor(parent: import('../core/EdaItem').EdaItem | null = null, uuid?: import('../core/KicadUuid').KicadUuid) {
		super(SCH_GROUP_T, parent, undefined, 0, 0, uuid);
	}

	getUuid(): string { return this.uuid.asString(); }
	/** No geometry of its own (real bbox would need resolving every member,
	 *  out of scope — a group isn't independently spatial-indexed). */
	getBoundingBox(): Box2i { return new Box2i(0, 0, 0, 0); }

	clone(): SchGroup {
		const c = new SchGroup(this.parent, this.uuid);
		c.groupName = this.groupName;
		c.memberUuids = [...this.memberUuids];
		c.locked = this.locked;
		c.layer = this.layer;
		c.unit = this.unit;
		c.bodyStyle = this.bodyStyle;
		return c;
	}
}
