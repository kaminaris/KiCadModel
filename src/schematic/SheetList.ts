/*
 * SCH_SHEET_LIST — port of eeschema/sch_sheet_path.cpp (SCH_SHEET_LIST).
 *
 * A flattened list of sheet paths (root-to-leaf) over a Schematic's hierarchy
 * (virtual root → child sheets → grandchildren). Each entry is a
 * SchematicSheetPath whose last sheet is the leaf; the model's instance
 * annotations are keyed by these paths. Also provides uuid→item lookup across
 * the whole flattened hierarchy (ResolveItem / FillItemMap).
 *
 * Copyright The KiCad Developers, see AUTHORS.txt for contributors.
 * GPL-2.0-or-later.
 */
import { Schematic } from './Schematic';
import { SchematicSheet } from './SchematicSheet';
import { SchematicSheetPath, SheetPathSegment } from './SheetPath';
import { SchematicItem } from './SchematicItem';
import { SCH_SHEET_T } from '../core/types';

/** A flattened sheet-path list over a Schematic (SCH_SHEET_LIST). */
export class SheetList extends Array<SchematicSheetPath> {
	/** Construct by flattening the schematic's hierarchy from its virtual
	 *  root (mirrors SCH_SHEET_LIST::BuildSheetList: virtual root is skipped,
	 *  its direct children become the top-level paths). */
	constructor(sch: Schematic) {
		super();
		// Clean up the Array exotic-type length: reset to a normal array.
		this.length = 0;
		buildSheetList(this, sch.rootSheet, new SchematicSheetPath());
	}

	/** The schematic this list was built from (for page-number access). */
	pathForSheet(sheet: SchematicSheet): SchematicSheetPath | undefined {
		return this.find(p => (p.path.length ? p.path[p.path.length - 1]!.sheetUuid : undefined) === sheet.uuid.asString());
	}

	/** True if any item in any path has the modified flag set. */
	isModified(): boolean {
		for (const path of this) {
			const screen = lastScreen(path);
			if (!screen) continue;
			for (const item of screen.items) {
				if (item.isModified()) return true;
			}
		}
		return false;
	}

	/** Clear the modified flag on every item. */
	clearModifyStatus(): void {
		for (const path of this) {
			const screen = lastScreen(path);
			if (!screen) continue;
			for (const item of screen.items) item.clearFlags(0xFFFFFFFF);
		}
	}

	/** Resolve an item by uuid anywhere in the flattened hierarchy, returning
	 *  the item and (optionally) the sheet path that contained it. */
	resolveItem(uuid: string): { item: SchematicItem; path: SchematicSheetPath } | null {
		for (const path of this) {
			const screen = lastScreen(path);
			if (!screen) continue;
			for (const item of screen.items) {
				if (item.uuid.asString() === uuid) return { item, path };
			}
		}
		return null;
	}

	/** Build a uuid → item map across the whole hierarchy (FillItemMap). */
	fillItemMap(map: Map<string, SchematicItem>): void {
		for (const path of this) {
			const screen = lastScreen(path);
			if (!screen) continue;
			for (const item of screen.items) {
				map.set(item.uuid.asString(), item);
			}
		}
	}

	/** Find the sheet path whose KIID path matches `uuidPath` (a `/`-joined
	 *  uuid string), optionally including the last sheet. Mirrors
	 *  SCH_SHEET_LIST::GetSheetPathByKIIDPath. */
	getSheetPathByKIIDPath(uuidPath: string, includeLastSheet = true): SchematicSheetPath | undefined {
		const target = uuidPath.split('/').filter(Boolean);
		for (const path of this) {
			const names = path.path.map(s => s.sheetUuid);
			const test = includeLastSheet ? names : names.slice(0, -1);
			if (sameUuidPath(test, target)) return path;
		}
		return undefined;
	}
}

function sameUuidPath(a: string[], b: string[]): boolean {
	if (a.length !== b.length) return false;
	for (let i = 0; i < a.length; i++) {
		if (a[i]!.replace(/-/g, '') !== b[i]!.replace(/-/g, '')) return false;
	}
	return true;
}

function lastScreen(path: SchematicSheetPath): import('./SchematicScreen').SchematicScreen | undefined {
	const last = path.path[path.path.length - 1];
	return last?.screen ?? undefined;
}

function buildSheetList(out: SheetList, sheet: SchematicSheet, currentPath: SchematicSheetPath): void {
	const isVirtual = sheet.uuid.asString() === '00000000-0000-0000-0000-000000000000'
		|| sheet.uuid.asString() === '00000000000000000000000000000000';
	if (isVirtual) {
		if (sheet.screen) {
			for (const item of sheet.screen.items) {
				if (item.type === SCH_SHEET_T && item instanceof SchematicSheetOf()) {
					buildSheetList(out, item as SchematicSheet, currentPath);
				}
			}
		}
		return;
	}

	const seg: SheetPathSegment = { sheetUuid: sheet.uuid.asString(), sheetName: sheet.getName(), screen: sheet.screen };
	currentPath.push(seg);
	out.push(currentPath.clone());

	if (sheet.screen) {
		for (const item of sheet.screen.items) {
			if (item.type === SCH_SHEET_T && item instanceof SchematicSheetOf()) {
				buildSheetList(out, item as SchematicSheet, currentPath.clone());
			}
		}
	}
	currentPath.pop();
}

/** instanceof guard helper kept concrete. */
function SchematicSheetOf(): new (...a: any[]) => { uuid: { asString(): string } } {
	return SchematicSheet as unknown as new (...a: any[]) => { uuid: { asString(): string } };
}
