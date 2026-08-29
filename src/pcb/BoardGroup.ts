/**
 * PCB_GROUP — TS port of pcbnew/pcb_group.h (model/file-format state). A
 * named, uuid-referenced collection of other items' uuids (selection/editing
 * convenience only — real KiCad draws no outline for a group by default).
 * Groups can nest: a group's member list may itself contain another group's
 * uuid. Same shape as the schematic side's SchGroup (shared grammar via
 * kicad-io's one KicadElementGroup class, used for both file formats).
 */
import { BoardItem } from './BoardItem';
import { EdaItem } from '../core/EdaItem';
import { KicadT, PcbLayerId } from '../core/types';
import { Box2i } from '../core/Box2i';
import { Vec2i } from '../core/Vec2i';
import { KicadUuid } from '../core/KicadUuid';

export class BoardGroup extends BoardItem {
	groupName = '';
	/** Member uuids (may reference ordinary items or nested groups). */
	memberUuids: string[] = [];
	locked = false;

	/** `parent` is `EdaItem`, not the narrower `BoardItem` — matches every
	 *  sibling top-level item (Track/Via/Zone/...), which accept the board
	 *  itself (not a BoardItem) as their loose "owning container" parent. */
	constructor(parent: EdaItem | null = null, uuid?: KicadUuid) {
		super(KicadT.PCB_GROUP_T, parent, PcbLayerId.UNDEFINED, uuid);
	}

	getUuid(): string { return this.uuid.asString(); }
	/** No geometry of its own (real bbox would need resolving every member,
	 *  out of scope — a group isn't independently spatial-indexed). */
	getBoundingBox(): Box2i { return new Box2i(0, 0, 0, 0); }
	/** No geometry of its own to move/flip directly — real KiCad's
	 *  PCB_GROUP::Move()/Flip() move/flip every resolved member instead,
	 *  which this deliberately-uuid-only, non-spatially-indexed model
	 *  doesn't resolve (same scope boundary as getBoundingBox() above). */
	move(_v: Vec2i): void {}
	flip(_mirrorPoint: Vec2i, _flipLeftRight: boolean): void {}

	clone(): BoardGroup {
		const c = new BoardGroup(this.parent, this.uuid);
		c.groupName = this.groupName;
		c.memberUuids = [...this.memberUuids];
		c.locked = this.locked;
		c.setLayer(this.getLayerId());
		return c;
	}
}
