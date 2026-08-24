/*
 * Model-backed BOARD_COMMIT — port of KiCad's pcbnew/board_commit.{h,cpp}
 * (COMMIT / BOARD_COMMIT) over the kicad-model EdaItem world.
 *
 * A commit collects mutations (added / removed / modified items) during a
 * transaction and, on Push(board), applies them to the model Board, records
 * enough to undo (pre-modify snapshots, added/removed membership), and (when a
 * connectivity callback is supplied) refreshes the incremental connectivity
 * controller for the affected nets.
 *
 * Copyright The KiCad Developers, see AUTHORS.txt for contributors.
 * GPL-2.0-or-later.
 */
import { Board } from './Board';
import { EdaItem } from '../core/EdaItem';
import { BoardConnectedItem } from './BoardConnectedItem';

/** Mirrors CHANGE_TYPE from include/commit.h. */
export const enum CHANGE_TYPE {
	CHT_ADD = 1,
	CHT_REMOVE = 2,
	CHT_MODIFY = 4,
	CHT_ADDED = CHT_ADD | 32,
	CHT_REMOVED = CHT_REMOVE | 32,
	CHT_MODIFIED = CHT_MODIFY | 32,
}

/** One staged change (mirrors COMMIT::COMMIT_LINE). */
export interface COMMIT_ENTRY {
	item: EdaItem;
	/** Pre-modify copy (for CHT_MODIFY undo) or null. */
	copy: EdaItem | null;
	type: number;
}

/** How the renderer refreshes connectivity for a changed item. */
export interface ConnectivitySink {
	/** Notify that `item`'s net(s) changed and recompute the dirty nets. */
	notifyChanged(item: EdaItem): boolean;
	/** Notify that `item` was removed and recompute. */
	notifyRemoved(item: EdaItem): boolean;
}

/**
 * A transaction over a model Board. Collects edits then applies them to the
 * board on Push(); Push also calls the connectivity sink (if any) so the
 * ratsnest is refreshed incrementally, not by a full rebuild. Revert() rolls
 * the staged (not-yet-pushed) changes back; the returned UNDO_REDO_ITEM can
 * be pushed onto an UNDO_REDO stack and applied with applyUndo()/applyRedo().
 */
export class BOARD_COMMIT {
	protected entries: COMMIT_ENTRY[] = [];
	private description = '';

	constructor(description = '', private connectivity?: ConnectivitySink | null) {
		this.description = description;
	}

	/** Stage an ADD. */
	Add(item: EdaItem): BOARD_COMMIT {
		this.entries.push({ item, copy: null, type: CHANGE_TYPE.CHT_ADD });
		return this;
	}

	/** Stage a REMOVE. KiCad's Remove() captures the removed item as the undo
	 *  copy so undo can re-add the exact same instance. */
	Remove(item: EdaItem): BOARD_COMMIT {
		this.entries.push({ item, copy: item, type: CHANGE_TYPE.CHT_REMOVE });
		return this;
	}

	/** Stage a MODIFY. **Must be called before the item is mutated** (this is
	 *  what lets undo restore the pre-modification state). Snapshot is made
	 *  eagerly via the item's clone(). */
	Modify(item: EdaItem): BOARD_COMMIT {
		this.entries.push({ item, copy: item.clone() as EdaItem, type: CHANGE_TYPE.CHT_MODIFY });
		return this;
	}

	/** Whether any changes are staged. */
	Empty(): boolean {
		return this.entries.length === 0;
	}

	Size(): number {
		return this.entries.length;
	}

	/** Applies every staged change to `board`, refreshing the connectivity
	 *  sink incrementally, and returns an undo item carrying the inverse
	 *  operations (for an UNDO_REDO stack). */
	Push(board: Board): UNDO_REDO_ITEM {
		const picked: PICKED_ITEM[] = [];

		for (const entry of this.entries) {
			switch (entry.type & 31) {
				case CHANGE_TYPE.CHT_ADD:
					board.add(entry.item);
					this.connectivity?.notifyChanged(entry.item);
					picked.push({ item: entry.item, type: UNDO_REDO_T.REMOVED, undo: null, redo: null });
					break;

				case CHANGE_TYPE.CHT_REMOVE:
					this.connectivity?.notifyRemoved(entry.item);
					board.remove(entry.item);
					picked.push({ item: entry.item, type: UNDO_REDO_T.ADDED, undo: entry.copy, redo: null });
					break;

				case CHANGE_TYPE.CHT_MODIFY:
					this.connectivity?.notifyChanged(entry.item);
					picked.push({ item: entry.item, type: UNDO_REDO_T.CHANGED, undo: entry.copy, redo: entry.item.clone() as EdaItem });
					break;
			}
		}

		const item: UNDO_REDO_ITEM = { kind: UNDO_REDO_T.MULTI, picked, description: this.description };
		this.entries = [];
		return item;
	}

	/** Roll back staged changes that have NOT yet been pushed (KiCad's
	 *  COMMIT::Revert): restore MODIFY copies and re-stage REMOVEs. For a
	 *  truly applied array this is called before Push() to cancel a tool. */
	Revert(): void {
		for (const entry of this.entries) {
			if ((entry.type & 31) === CHANGE_TYPE.CHT_MODIFY && entry.copy) {
				copyState(entry.copy, entry.item);
			}
		}
		this.entries = [];
	}

	/** Applies a committed undo item to `board` (undo direction). */
	applyUndo(address: UNDO_REDO_ITEM, board: Board): void {
		for (const p of [...address.picked].reverse()) {
			switch (p.type) {
				case UNDO_REDO_T.ADDED:
					if (p.undo instanceof Object) {
						board.add(p.undo as EdaItem);
						this.connectivity?.notifyChanged(p.undo as EdaItem);
					}
					break;
				case UNDO_REDO_T.REMOVED:
					board.remove(p.item);
					this.connectivity?.notifyRemoved(p.item);
					break;
				case UNDO_REDO_T.CHANGED:
					if (p.undo) {
						copyState(p.undo as EdaItem, p.item);
						this.connectivity?.notifyChanged(p.item);
					}
					break;
			}
		}
	}

	/** Applies a committed undo item to `board` (redo direction). The redo
	 *  action is the inverse of the recorded undo `type` (an entry recorded
	 *  with `REMOVED` means undo removes it, so redo re-adds it, etc.). */
	applyRedo(address: UNDO_REDO_ITEM, board: Board): void {
		for (const p of address.picked) {
			switch (p.type) {
				case UNDO_REDO_T.REMOVED:
					board.add(p.item);
					this.connectivity?.notifyChanged(p.item);
					break;
				case UNDO_REDO_T.ADDED:
					board.remove(p.item);
					this.connectivity?.notifyRemoved(p.item);
					break;
				case UNDO_REDO_T.CHANGED:
					if (p.redo) {
						copyState(p.redo as EdaItem, p.item);
						this.connectivity?.notifyChanged(p.item);
					}
					break;
			}
		}
	}
}

/** Copies own enumerable data fields from `src` onto `dst` (the live item),
 *  preserving the live item's identity so containers/indices keep pointing at
 *  it. Mirrors KiCad restoring an item from its undo copy. */
export function copyState(src: EdaItem, dst: EdaItem): void {
	for (const key of Object.keys(src)) {
		const value = (src as any)[key];
		if (value !== undefined && typeof value !== 'function') {
			(dst as any)[key] = value;
		}
	}
}

/** Mirrors UNDO_REDO_T from pcbnew/undoredo.h (re-exported here so the model
 *  commit is self-contained). */
export const enum UNDO_REDO_T {
	ADDED = 1,
	REMOVED = 2,
	CHANGED = 3,
	MULTI = 6,
}

export interface PICKED_ITEM {
	item: EdaItem;
	type: UNDO_REDO_T;
	undo: EdaItem | null;
	redo: EdaItem | null;
}

export interface UNDO_REDO_ITEM {
	kind: UNDO_REDO_T;
	picked: PICKED_ITEM[];
	description: string;
}
