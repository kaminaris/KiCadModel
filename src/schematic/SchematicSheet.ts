/*
 * SCH_SHEET / SCH_SHEET_PIN — port of eeschema/sch_sheet.h / sch_sheet_pin.h
 * (model/file-format state). A hierarchical sheet references a sub-schematic
 * through its SCH_SCREEN, exposes fields (Sheetname/Sheetfilename) and sheet
 * pins that connect the sub-sheet to the parent wires/buses.
 *
 * Copyright The KiCad Developers, see AUTHORS.txt for contributors.
 * GPL-2.0-or-later.
 */
import { SchematicItem } from './SchematicItem';
import { SCH_SHEET_T, SCH_SHEET_PIN_T } from '../core/types';
import { Vec2i } from '../core/Vec2i';
import { Box2i } from '../core/Box2i';
import { SchField } from './SchText';
import { KicadUuid } from '../core/KicadUuid';
import { iuToMM, schIuScale } from '../core/IuScale';
import type { SchematicScreen } from './SchematicScreen';

const MM = (iu: number) => iuToMM(schIuScale, iu);

export class SchematicSheet extends SchematicItem {
	/** Sheet-local size in IU. */
	size = new Vec2i(0, 0);
	/** Sheetname/Sheetfilename/user fields (SCH_SHEET::m_fields). */
	fields: SchField[] = [];
	/** Sheet pins (SCH_SHEET::m_pins). */
	pins: SchematicSheetPin[] = [];
	/** The referenced screen (sub-schematic contents). */
	screen: SchematicScreen | null = null;
	/** Per-sheet-instance page number (SCH_SHEET_INSTANCE). */
	pageNumbers = new Map<string, string>();

	constructor(parent: import('../core/EdaItem').EdaItem | null = null, uuid?: KicadUuid) {
		super(SCH_SHEET_T, parent, undefined, 0, 0, uuid);
	}

	getPosition(): Vec2i { return this.pos; }

	getField(id: number): SchField | undefined {
		return this.fields.find(f => f.fieldId === id);
	}

	getName(): string {
		const byId = this.getField(4);
		if (byId) return byId.getText();
		return this.fields.find(f => /^Sheetname$/i.test(f.getName()))?.getText() ?? '';
	}
	getFileName(): string {
		const byId = this.getField(5);
		if (byId) return byId.getText();
		return this.fields.find(f => /^Sheetfile(name)?$/i.test(f.getName()))?.getText() ?? '';
	}

	/** True if this is the virtual root sheet (SCH_SHEET::IsVirtualRootSheet). */
	isVirtualRootSheet(): boolean {
		return this.uuid?.asString() === '00000000-0000-0000-0000-000000000000';
	}

	getBoundingBox(): Box2i {
		return new Box2i(this.pos.x, this.pos.y, this.size.x, this.size.y);
	}

	// --- painter-compat accessors (mm) — buildSheet() falls back to these
	// when findFirstChildByClass()/getPinClass() (AST-only) is unavailable. --
	getOrigin(): { x: number; y: number; rotation: number } { return { x: MM(this.pos.x), y: MM(this.pos.y), rotation: 0 }; }
	getSize(): { width: number; height: number } { return { width: MM(this.size.x), height: MM(this.size.y) }; }
	getUuid(): string { return this.uuid.asString(); }
	getProperties(): SchField[] { return this.fields; }

	clone(): SchematicSheet {
		const c = new SchematicSheet(this.parent, this.uuid);
		c.size = this.size.clone();
		c.fields = this.fields.map(f => {
			const n = new SchField(c, f.fieldId, f.uuid);
			n.name = f.name; n.text = f.text; n.pos = f.pos.clone(); n.offset = f.offset.clone();
			return n;
		});
		c.pins = this.pins.map(p => p);
		c.screen = this.screen;
		c.pageNumbers = new Map(this.pageNumbers);
		c.pos = this.pos.clone();
		return c;
	}
}

/** SCH_SHEET_PIN — a connection pin on the edge of a hierarchical sheet. */
export class SchematicSheetPin extends SchematicItem {
	/** Pin text (the label / hierarchical label it connects to). */
	text = '';
	/** Sheet pin shape/type (input/output/tristate...). */
	type = '';
	/** The pin's connection point on the sheet border (pos is the anchor). */
	anchor = new Vec2i(0, 0);
	/** `(at x y rot)`'s rotation — which edge of the sheet the pin sits on. */
	rotationDeg = 0;

	constructor(parent: import('../core/EdaItem').EdaItem | null = null, uuid?: KicadUuid) {
		super(SCH_SHEET_PIN_T, parent, undefined, 0, 0, uuid);
	}

	getText(): string { return this.text; }
	setText(s: string): void { this.text = s; }

	getBoundingBox(): Box2i {
		return new Box2i(this.pos.x, this.pos.y, this.text.length * 200000, 200000);
	}

	// --- painter-compat accessors (mm) --------------------------------------
	getOrigin(): { x: number; y: number; rotation: number } {
		return { x: MM(this.pos.x), y: MM(this.pos.y), rotation: this.rotationDeg };
	}
	getUuid(): string { return this.uuid.asString(); }
}
