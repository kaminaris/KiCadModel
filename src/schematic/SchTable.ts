/*
 * SCH_TABLE / SCH_TABLECELL — port of eeschema/sch_table.h / sch_tablecell.h
 * (KiCad 8+ root-level table, model/file-format state). Parse+serialize only
 * for now (no project sheet uses tables, and the AST-shaped painter's
 * buildTable() is dense enough — border/separator strokes, per-cell margins/
 * span/fill, row/col text-var expansion — that a model render path is left
 * as a follow-up rather than risking the verified AST path via a rushed
 * shim); this at least keeps tables from being silently dropped on save.
 *
 * Copyright The KiCad Developers, see AUTHORS.txt for contributors.
 * GPL-2.0-or-later.
 */
import { SchematicItem } from './SchematicItem';
import { SchTextBase } from './SchText';
import { SCH_TABLE_T, SCH_TABLECELL_T } from '../core/types';
import { Vec2i } from '../core/Vec2i';
import { Box2i } from '../core/Box2i';
import { SchLayerId } from './types';
import { iuToMM, schIuScale } from '../core/IuScale';
import { SchFillType, SchRgba } from './SchColor';

const MM = (iu: number) => iuToMM(schIuScale, iu);

export class SchTableCell extends SchTextBase {
	size = new Vec2i(0, 0); // IU
	margins: [number, number, number, number] = [0, 0, 0, 0]; // IU (left, right, top, bottom)
	colSpan = 1;
	rowSpan = 1;
	fillType: SchFillType = 'none';
	fillColor?: SchRgba;
	strokeWidth = 0;
	strokeType = 'default';

	constructor(parent: import('../core/EdaItem').EdaItem | null = null, uuid?: import('../core/KicadUuid').KicadUuid) {
		super(SCH_TABLECELL_T, parent, undefined, uuid);
		this.layer = SchLayerId.LAYER_NOTES;
	}

	getBoundingBox(): Box2i { return new Box2i(this.pos.x, this.pos.y, this.size.x, this.size.y); }

	getSize(): { width: number; height: number } { return { width: MM(this.size.x), height: MM(this.size.y) }; }
	getMarginsMM(): number[] { return this.margins.map(MM); }
	getFill(): SchFillType { return this.fillType; }
}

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
}
