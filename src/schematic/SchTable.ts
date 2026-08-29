/*
 * SCH_TABLE — port of eeschema/sch_table.h (KiCad 8+ root-level table,
 * model/file-format state). Parse+serialize+model-render (buildTable()'s
 * border/separator strokes, per-cell margins/span/fill, ROW/COL/ADDR
 * text-var expansion all reused via an AST-shaped shim — see
 * SchematicPainter.ts's wrapSchTableForPaint()).
 *
 * Copyright The KiCad Developers, see AUTHORS.txt for contributors.
 * GPL-2.0-or-later.
 */
import { SchematicItem } from './SchematicItem';
import { SchTableCell } from './SchTableCell';
import { SCH_TABLE_T } from '../core/types';
import { Box2i } from '../core/Box2i';
import { SchLayerId } from './types';

export class SchTable extends SchematicItem {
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
	cells: SchTableCell[] = [];

	constructor(parent: import('../core/EdaItem').EdaItem | null = null, uuid?: import('../core/KicadUuid').KicadUuid) {
		super(SCH_TABLE_T, parent, undefined, 0, 0, uuid);
		this.layer = SchLayerId.LAYER_NOTES;
	}

	getBoundingBox(): Box2i {
		if (!this.cells.length) return new Box2i(this.pos.x, this.pos.y, 0, 0);
		let box = this.cells[0]!.getBoundingBox().clone();
		for (const c of this.cells.slice(1)) box = box.merge(c.getBoundingBox());
		return box;
	}

	clone(): SchTable {
		const c = new SchTable(this.parent, this.uuid);
		c.columnCount = this.columnCount;
		c.columnWidths = [...this.columnWidths];
		c.rowHeights = [...this.rowHeights];
		c.borderExternal = this.borderExternal;
		c.borderHeader = this.borderHeader;
		c.borderStrokeWidth = this.borderStrokeWidth;
		c.borderStrokeType = this.borderStrokeType;
		c.separatorRows = this.separatorRows;
		c.separatorCols = this.separatorCols;
		c.separatorStrokeWidth = this.separatorStrokeWidth;
		c.separatorStrokeType = this.separatorStrokeType;
		c.cells = this.cells.map(cell => { const nc = cell.clone(); nc.parent = c; return nc; });
		c.pos = this.pos.clone();
		c.layer = this.layer;
		c.unit = this.unit;
		c.bodyStyle = this.bodyStyle;
		return c;
	}
}
