/*
 * Model-backed SCH_COMMIT — port of KiCad's eeschema/sch_commit.{h,cpp} over
 * the kicad-model SchematicItem world (the eeschema analog of the PCB-side
 * BOARD_COMMIT). A commit stages Add/Remove/Modify against a SchematicScreen's
 * flat item list; Push() applies them and returns an undo item; applyUndo/
 * applyRedo/Revert round-trip via snapshots (item.clone() before Modify).
 *
 * Copyright The KiCad Developers, see AUTHORS.txt for contributors.
 * GPL-2.0-or-later.
 */
import { SchematicScreen } from './SchematicScreen';
import { SchematicItem } from './SchematicItem';
import { SchematicSymbol } from './SchematicSymbol';
import { SchematicSheet } from './SchematicSheet';

/** Mirrors CHANGE_TYPE from include/commit.h. */
export const enum CHANGE_TYPE {
	CHT_ADD = 1,
	CHT_REMOVE = 2,
	CHT_MODIFY = 4,
}

/** One staged change (mirrors COMMIT::COMMIT_LINE). */
export interface SCH_COMMIT_ENTRY {
	item: SchematicItem;
	copy: SchematicItem | null;
	type: number;
}

export const enum UNDO_REDO_T {
	ADDED = 1,
	REMOVED = 2,
	CHANGED = 3,
	MULTI = 6,
}

export interface PICKED_ITEM {
	item: SchematicItem;
	type: UNDO_REDO_T;
	undo: SchematicItem | null;
	redo: SchematicItem | null;
}

export interface UNDO_REDO_ITEM {
	kind: UNDO_REDO_T;
	picked: PICKED_ITEM[];
	description: string;
}

/**
 * A transaction over a SchematicScreen. On Push(screen) each staged item is
 * added to / removed from the screen's flat item list (or, for placed symbols,
 * its owning screen). Modify() must be called before mutating. The returned
 * undo item can be applied with applyUndo()/applyRedo().
 */
export class SCH_COMMIT {
	private entries: SCH_COMMIT_ENTRY[] = [];
	private description = '';

	constructor(description = '') {
		this.description = description;
	}

	Add(item: SchematicItem): SCH_COMMIT {
		this.entries.push({ item, copy: null, type: CHANGE_TYPE.CHT_ADD });
		return this;
	}

	Remove(item: SchematicItem): SCH_COMMIT {
		this.entries.push({ item, copy: item, type: CHANGE_TYPE.CHT_REMOVE });
		return this;
	}

	/** Stage a MODIFY. **Must be called before the item is mutated.** */
	Modify(item: SchematicItem): SCH_COMMIT {
		this.entries.push({ item, copy: cloneItem(item), type: CHANGE_TYPE.CHT_MODIFY });
		return this;
	}

	Empty(): boolean {
		return this.entries.length === 0;
	}

	Size(): number {
		return this.entries.length;
	}

	/** Apply staged changes to `screen` and return an undo item. */
	Push(screen: SchematicScreen): UNDO_REDO_ITEM {
		const picked: PICKED_ITEM[] = [];
		for (const entry of this.entries) {
			switch (entry.type & 31) {
				case CHANGE_TYPE.CHT_ADD:
					screen.append(entry.item);
					picked.push({ item: entry.item, type: UNDO_REDO_T.REMOVED, undo: null, redo: null });
					break;
				case CHANGE_TYPE.CHT_REMOVE:
					screen.remove(entry.item);
					picked.push({ item: entry.item, type: UNDO_REDO_T.ADDED, undo: entry.copy, redo: null });
					break;
				case CHANGE_TYPE.CHT_MODIFY:
					picked.push({ item: entry.item, type: UNDO_REDO_T.CHANGED, undo: entry.copy, redo: cloneItem(entry.item) });
					break;
			}
		}
		const item: UNDO_REDO_ITEM = { kind: UNDO_REDO_T.MULTI, picked, description: this.description };
		this.entries = [];
		return item;
	}

	/** Roll back staged (not-yet-pushed) MODIFYs. */
	Revert(): void {
		for (const entry of this.entries) {
			if ((entry.type & 31) === CHANGE_TYPE.CHT_MODIFY && entry.copy) {
				copyItemState(entry.copy, entry.item);
			}
		}
		this.entries = [];
	}

	applyUndo(address: UNDO_REDO_ITEM, screen: SchematicScreen): void {
		for (const p of [...address.picked].reverse()) {
			switch (p.type) {
				case UNDO_REDO_T.ADDED:
					if (p.undo) screen.append(p.undo);
					break;
				case UNDO_REDO_T.REMOVED:
					screen.remove(p.item);
					break;
				case UNDO_REDO_T.CHANGED:
					if (p.undo) copyItemState(p.undo, p.item);
					break;
			}
		}
	}

	applyRedo(address: UNDO_REDO_ITEM, screen: SchematicScreen): void {
		for (const p of address.picked) {
			switch (p.type) {
				case UNDO_REDO_T.REMOVED:
					screen.append(p.item);
					break;
				case UNDO_REDO_T.ADDED:
					screen.remove(p.item);
					break;
				case UNDO_REDO_T.CHANGED:
					if (p.redo) copyItemState(p.redo, p.item);
					break;
			}
		}
	}
}

/** Clone a schematic item, dispatching to its concrete clone()/cloneItem(). */
export function cloneItem(item: SchematicItem): SchematicItem {
	const fn = (item as unknown as { clone?: () => unknown }).clone;
	if (typeof fn === 'function') return fn.call(item) as SchematicItem;
	const ci = (item as unknown as { cloneItem?: () => unknown }).cloneItem;
	if (typeof ci === 'function') return ci.call(item) as SchematicItem;
	// Fall back to a shallow field copy (preserves identity-bearing data).
	const c = Object.create(Object.getPrototypeOf(item)) as SchematicItem;
	Object.assign(c, item);
	return c;
}

/** Copy own enumerable fields (deep-cloning Vec2i/SymbolTransform as needed). */
export function copyItemState(src: SchematicItem, dst: SchematicItem): void {
	const srcAny = src as unknown as Record<string, unknown>;
	const dstAny = dst as unknown as Record<string, unknown>;
	for (const key of Object.keys(srcAny)) {
		const value = srcAny[key];
		if (value === undefined || value === null || typeof value === 'function') continue;
		if (typeof (value as { clone?: unknown }).clone === 'function') {
			(dstAny as Record<string, unknown>)[key] = (value as { clone: () => unknown }).clone();
		} else if (Array.isArray(value)) {
			(dstAny as Record<string, unknown>)[key] = (value as unknown[]).map(v =>
				v && typeof v === 'object' && typeof (v as { clone: unknown }).clone === 'function'
					? (v as { clone: () => unknown }).clone() : v);
		} else {
			dstAny[key] = value;
		}
	}
}

// re-export helpers consumers may import
export { SchematicSymbol, SchematicSheet };
