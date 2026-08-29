/*
 * SchematicSheet — port of eeschema/sch_sheet.h (SCH_SHEET), model/
 * file-format state. A hierarchical sheet references a sub-schematic
 * through its SCH_SCREEN, exposes fields (Sheetname/Sheetfilename) and sheet
 * pins that connect the sub-sheet to the parent wires/buses.
 *
 * Copyright The KiCad Developers, see AUTHORS.txt for contributors.
 * GPL-2.0-or-later.
 */
import { SchematicItem } from './SchematicItem';
import { SCH_SHEET_T } from '../core/types';
import { Vec2i } from '../core/Vec2i';
import { Box2i } from '../core/Box2i';
import { SchField } from './SchField';
import { SchematicSheetPin } from './SchematicSheetPin';
import { KicadUuid } from '../core/KicadUuid';
import { iuToMM, mmToIU, schIuScale } from '../core/IuScale';
import type { SchematicScreen } from './SchematicScreen';

const MM = (iu: number) => iuToMM(schIuScale, iu);
const IU = (mm: number) => mmToIU(schIuScale, mm);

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
	/** Painter/editor compatibility accessor in schematic millimetres. */
	setOrigin(x: number, y: number): void { this.pos = new Vec2i(IU(x), IU(y)); }
	getSize(): { width: number; height: number } { return { width: MM(this.size.x), height: MM(this.size.y) }; }
	getUuid(): string { return this.uuid.asString(); }
	getProperties(): SchField[] { return this.fields; }

	clone(): SchematicSheet {
		const c = new SchematicSheet(this.parent, this.uuid);
		c.size = this.size.clone();
		c.fields = this.fields.map(f => {
			const n = new SchField(c, f.fieldId, f.uuid);
			n.name = f.name; n.text = f.text.cloneText(); n.setPosition(f.getPosition()); n.offset = f.offset.clone();
			return n;
		});
		c.pins = this.pins.map(p => {
			const pin = p.clone();
			pin.setParent(c);
			return pin;
		});
		c.screen = this.screen;
		c.pageNumbers = new Map(this.pageNumbers);
		c.pos = this.pos.clone();
		return c;
	}
}
