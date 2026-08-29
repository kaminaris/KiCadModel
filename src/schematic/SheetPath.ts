/*
 * SCH_SHEET_PATH / KIID_PATH — port of eeschema/sch_sheet_path.h model state.
 * A sheet path is the ordered list of sheet UUIDs from the root to a given
 * sheet; it is also formatted into a "uuid path" string (e.g.
 * "0142abcd/0000000000000000") used as the map key for instance annotations.
 *
 * Copyright The KiCad Developers, see AUTHORS.txt for contributors.
 * GPL-2.0-or-later.
 */

/** One step in a sheet path: the sheet instance + its screen. */
export interface SheetPathSegment {
	/** The sheet's uuid (asString). */
	sheetUuid: string;
	/** Optional child sheet index / sheet name. */
	sheetName: string;
	/** The sheet's screen (the sub-schematic's items). */
	screen?: import('./SchematicScreen').SchematicScreen | null;
}

/** A mutable sheet path (SCH_SHEET_PATH). */
export class SchematicSheetPath {
	path: SheetPathSegment[] = [];

	constructor(path?: SheetPathSegment[]) {
		if (path) this.path = path.map(s => ({ ...s }));
	}

	push(seg: SheetPathSegment): void {
		this.path.push(seg);
	}

	pop(): void {
		this.path.pop();
	}

	clone(): SchematicSheetPath {
		return new SchematicSheetPath(this.path);
	}

	/** Format as the KiCad uuid path string (`uuid/.../uuid`, root is
	 *  `00000000000000000000000000000000`). */
	pathAsString(): string {
		if (this.path.length === 0) {
			return '00000000000000000000000000000000';
		}
		return this.path.map(s => s.sheetUuid.replace(/-/g, '')).join('/');
	}

	lastUuid(): string | undefined {
		const last = this.path[this.path.length - 1];
		return last?.sheetUuid;
	}

	/** Port of `SCH_SHEET_PATH::PathHumanReadable()` (partial: name-based
	 *  form only, `aStopAtSheetName`/`aStripTrailingSeparator` args not
	 *  needed by any current caller) — the "/Sheet1/SubSheet/" prefix used
	 *  to disambiguate local nets across hierarchy. Root path is "/". */
	pathHumanReadable(): string {
		if (this.path.length === 0) {
			return '/';
		}
		return `/${ this.path.map(s => s.sheetName).join('/') }/`;
	}

	/** Port of `SCH_SHEET_PATH::operator==` (path-identity by uuid chain). */
	equals(other: SchematicSheetPath): boolean {
		return this.pathAsString() === other.pathAsString();
	}
}
