/**
 * BoardTable — TS port of KiCad's PCB_TABLE (pcbnew/pcb_table.h). A
 * root-level `(table ...)` — same grammar as the schematic side's SCH_TABLE
 * (see SchTable.ts's own doc comment). Parse+serialize+model-render (see
 * BoardPainter.ts's wrapBoardTableForPaint()).
 */
import { BoardItem } from './BoardItem';
import { BoardTableCell } from './BoardTableCell';
import { KicadT, PcbLayerId } from '../core/types';
import { Box2i } from '../core/Box2i';
import { EdaItem } from '../core/EdaItem';
import { KicadUuid } from '../core/KicadUuid';

export class BoardTable extends BoardItem {
	columnCount = 1;
	columnWidths: number[] = []; // IU
	rowHeights: number[] = []; // IU
	borderExternal = false;
	borderHeader = false;
	borderStrokeWidth = 0; // IU
	borderStrokeType = 'solid';
	separatorRows = false;
	separatorCols = false;
	separatorStrokeWidth = 0; // IU
	separatorStrokeType = 'solid';
	cells: BoardTableCell[] = [];

	constructor(parent: EdaItem | null = null, uuid?: KicadUuid) {
		super(KicadT.PCB_TABLE_T, parent, PcbLayerId.F_SilkS, uuid);
	}

	getUuid(): string { return this.uuid.asString(); }
	getBoundingBox(): Box2i {
		if (!this.cells.length) return new Box2i(0, 0, 0, 0);
		let box = this.cells[0]!.getBoundingBox().clone();
		for (const c of this.cells.slice(1)) box = box.merge(c.getBoundingBox());
		return box;
	}
	move(v: import('../core/Vec2i').Vec2i): void { for (const c of this.cells) c.move(v); }
	flip(_m: import('../core/Vec2i').Vec2i, _lr: boolean): void { /* handled at the layer level by callers */ }

	clone(): BoardTable {
		const c = new BoardTable(this.parent, this.uuid);
		c.columnCount = this.columnCount;
		c.columnWidths = [...this.columnWidths];
		c.rowHeights = [...this.rowHeights];
		c.borderExternal = this.borderExternal; c.borderHeader = this.borderHeader;
		c.borderStrokeWidth = this.borderStrokeWidth; c.borderStrokeType = this.borderStrokeType;
		c.separatorRows = this.separatorRows; c.separatorCols = this.separatorCols;
		c.separatorStrokeWidth = this.separatorStrokeWidth; c.separatorStrokeType = this.separatorStrokeType;
		c.cells = this.cells.map(cell => cell.clone());
		c.setLayer(this.getLayerId());
		return c;
	}
}
