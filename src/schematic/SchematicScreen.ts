/*
 * SCH_SCREEN — port of eeschema/sch_screen.h (model/file-format state). Owns
 * the flat list of schematic items on a sheet, plus per-sheet symbol/sheet
 * instance annotations and the page (paper) settings.
 *
 * Copyright The KiCad Developers, see AUTHORS.txt for contributors.
 * GPL-2.0-or-later.
 */
import { EdaItem } from '../core/EdaItem';
import { SCH_SCREEN_T } from '../core/types';
import { SchematicItem } from './SchematicItem';
import { KicadUuid } from '../core/KicadUuid';

/** Per-sheet-page annotation entry (SCH_SHEET_INSTANCE). */
export interface SheetInstance {
	path: string;
	pageNumber: string;
}

/** `(bus_alias "NAME" (members "A" "B" ...))` — port of eeschema's
 *  `BUS_ALIAS` (bus_alias.h): a project-wide named group of net names a
 *  `{NAME}` bus-group label expands to, resolved by
 *  `SchConnection.configureFromLabel()` via a `BusAliasResolver`. */
export interface BusAlias {
	name: string;
	members: string[];
}

/** Page (paper) settings — mirrors PAGE_INFO essentials (mm/Name). */
export class PageInfo {
	widthMm = 297;
	heightMm = 210;
	name = 'A4';
}

/** `(title_block ...)` — mirrors TITLE_BLOCK (title/date/rev/company + up
 *  to 9 comment slots), used to resolve `${TITLE}`/`${REVISION}`/`${COMMENT1}`
 *  text-variable placeholders and to paint the drawing-sheet/frame border. */
export class SchTitleBlock {
	title = '';
	date = '';
	rev = '';
	company = '';
	comments = new Map<number, string>();
}

/** One schematic screen: the items drawn on a sheet + its annotations. */
export class SchematicScreen extends EdaItem {
	/** Flat list of top-level items on this sheet. */
	items: SchematicItem[] = [];
	/** Per-path symbol instance annotations (SCH_SCREEN::m_symbolInstances). */
	symbolInstances = new Map<string, { reference: string; unit: number }[]>();
	/** Per-path sheet page numbers. */
	sheetInstances = new Map<string, string>();
	/** Page (paper) settings. */
	page: PageInfo = new PageInfo();
	/** `(title_block ...)` — absent on a file with no title block (KiCad's
	 *  own default-generated content, in that case). */
	titleBlock: SchTitleBlock = new SchTitleBlock();
	/** True if sheetname/sheetfilename changed since load (dirty). */
	isDirty = false;
	/** Local library symbols embedded in this screen (in `lib_symbols`). */
	localSymbols = new Map<string, import('./LibSymbol').LibSymbol>();
	/** `(bus_alias ...)` declarations on this screen (SCH_SCREEN::m_aliases). */
	busAliases: BusAlias[] = [];

	constructor(parent: EdaItem | null = null, uuid?: KicadUuid) {
		super(SCH_SCREEN_T, parent, uuid);
	}

	append(item: SchematicItem): void {
		this.items.push(item);
	}

	remove(item: SchematicItem): void {
		const i = this.items.indexOf(item);
		if (i >= 0) this.items.splice(i, 1);
	}

	/** The screen's drawn items (all non-container items in flat order). */
	getContentDrawItems(): SchematicItem[] {
		return this.items;
	}

	/** GetItem by uuid. */
	getItemByUuid(uuid: string): SchematicItem | undefined {
		return this.items.find(it => it.uuid.asString() === uuid);
	}

	clear(): void {
		this.items = [];
		this.localSymbols.clear();
	}

	clone(): SchematicScreen {
		const c = new SchematicScreen(this.parent, this.uuid);
		c.items = this.items.map(i => i.clone() as SchematicItem);
		c.symbolInstances = new Map(
			[...this.symbolInstances].map(([k, v]) => [k, v.map(e => ({ ...e }))]));
		c.sheetInstances = new Map(this.sheetInstances);
		c.page = { ...this.page };
		c.titleBlock = { ...this.titleBlock, comments: new Map(this.titleBlock.comments) };
		c.isDirty = this.isDirty;
		c.localSymbols = new Map(this.localSymbols);
		c.busAliases = this.busAliases.map(a => ({ name: a.name, members: [...a.members] }));
		return c;
	}
}
