/*
 * SCHEMATIC — port of eeschema/schematic.h (model/file-format state). The
 * document root: owns the root SCH_SHEET, a flat sheet hierarchy, libraries
 * of symbol definitions (local + cached), and instance-level annotation state.
 *
 * Copyright The KiCad Developers, see AUTHORS.txt for contributors.
 * GPL-2.0-or-later.
 */
import { EdaItem } from '../core/EdaItem';
import { SCHEMATIC_T } from '../core/types';
import { SchematicSheet } from './SchematicSheet';
import { SchematicSheetPath, SheetPathSegment } from './SheetPath';
import { LibSymbol } from './LibSymbol';
import { KicadUuid } from '../core/KicadUuid';

export class Schematic extends EdaItem {
	/** The root (virtual) sheet. */
	rootSheet: SchematicSheet;
	/** Flat list of all sheets in the hierarchy. */
	sheets: SchematicSheet[] = [];
	/** Symbol definitions embedded/cached (by LIB_ID `Library:Name`). */
	symbolLibs = new Map<string, LibSymbol>();
	/** The current sheet path (used to resolve instance annotations). */
	currentSheet: SchematicSheetPath = new SchematicSheetPath();
	/** Project/variant name shown in the title block. */
	projectName = '';
	/** Sheet filename being edited (used for save). */
	schematicFileName = '';
	/** True if the schematic has more than one sheet (hierarchy). */
	hasHierarchy = false;
	/** File format version (`(version ...)`), e.g. 20230121 — drives the
	 *  painter's image-scale era compensation (SchImage). */
	version = 0;

	constructor(parent: EdaItem | null = null, uuid?: KicadUuid) {
		super(SCHEMATIC_T, parent, uuid);
		this.rootSheet = new SchematicSheet(this);
		this.sheets.push(this.rootSheet);
	}

	/** Flat list of all screens (root + children sheets). */
	allScreens(): import('./SchematicScreen').SchematicScreen[] {
		const out: import('./SchematicScreen').SchematicScreen[] = [];
		for (const sheet of this.sheets) {
			if (sheet.screen) out.push(sheet.screen);
			// include the root's screen even if not on a sheet
		}
		if (this.rootSheet.screen && !out.includes(this.rootSheet.screen)) out.unshift(this.rootSheet.screen);
		return out;
	}

	/** Port of `SCHEMATIC::GetAllBusAliases()` — every `(bus_alias ...)`
	 *  declared across every screen, name-keyed with later screens winning a
	 *  same-name collision (mirrors real KiCad's own
	 *  `m_bus_alias_cache[alias->GetName()] = alias` overwrite-on-iterate). */
	getAllBusAliases(): import('./SchematicScreen').BusAlias[] {
		const byName = new Map<string, import('./SchematicScreen').BusAlias>();
		for (const screen of this.allScreens()) {
			for (const alias of screen.busAliases) byName.set(alias.name, alias);
		}
		return [...byName.values()];
	}

	/** Resolve (and record) a library symbol by its LIB_ID. */
	addLibSymbol(sym: LibSymbol): void {
		if (sym.libId) this.symbolLibs.set(sym.libId, sym);
		if (sym.name) {
			// Some local symbols are keyed by name only inside a screen.
			this.symbolLibs.set(sym.name, sym);
		}
	}

	getLibSymbol(libId: string): LibSymbol | undefined {
		const direct = this.symbolLibs.get(libId);
		if (direct) return direct;
		// A placed symbol's `lib_id` is `Library:Name` but the embedded
		// `lib_symbols` entry may be keyed only by the unqualified `Name`
		// (KiCad resolves through the symbol library table). Fall back to a
		// name-suffix match.
		const i = libId.indexOf(':');
		if (i >= 0) {
			const name = libId.slice(i + 1);
			const byName = this.symbolLibs.get(name);
			if (byName) return byName;
			// Match any lib symbol whose stored name/libId ends with `:Name`.
			for (const sym of this.symbolLibs.values()) {
				if (sym.name === name || sym.libId === name || sym.libId === libId) return sym;
			}
		}
		return undefined;
	}

	/** Recompute hasHierarchy from the flat sheet list. */
	refreshHierarchy(): void {
		this.hasHierarchy = this.sheets.some(s => s !== this.rootSheet && s.screen !== null);
	}

	/** The path segments composing the current sheet path. */
	currentSheetPath(): SheetPathSegment[] {
		return this.currentSheet.path;
	}

	clone(): Schematic {
		const c = new Schematic(this.parent, this.uuid);
		c.rootSheet = this.rootSheet.clone() as SchematicSheet;
		c.sheets = this.sheets.map(s => s === this.rootSheet ? c.rootSheet : s.clone() as SchematicSheet);
		c.symbolLibs = new Map(this.symbolLibs);
		c.currentSheet = this.currentSheet;
		c.projectName = this.projectName;
		c.schematicFileName = this.schematicFileName;
		c.hasHierarchy = this.hasHierarchy;
		c.version = this.version;
		return c;
	}
}
