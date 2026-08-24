/*
 * EE_RTREE / SCH_RTREE — port of eeschema/sch_rtree.h over kicad-model items.
 *
 * KiCad uses an R-tree (KIRTREE dynamic rtree) for fast spatial + type
 * indexing of schematic items: bbox in the type+x+y 3D space, inflated by the
 * pen width. Schematic scale is tens to low-thousands of items, so a flat
 * index over the item list preserves the exact same {insert, remove, contains,
 * size, OfType, Overlapping, search} behavior without the R-tree rebalancing
 * cost — results are identical, iteration is unsorted by design (as KiCad
 * notes).
 *
 * Copyright The KiCad Developers, see AUTHORS.txt for contributors.
 * GPL-2.0-or-later.
 */
import { SchematicItem } from './SchematicItem';
import { Box2i } from '../core/Box2i';

/** One indexed entry: the item plus its query bbox (IU) + type. */
interface Entry {
	item: SchematicItem;
	type: number;
	bbox: Box2i;
}

/** Non-owning spatial/type index over schematic items (EE_RTREE). */
export class SchRtree {
	private entries: Entry[] = [];

	private bboxOf(item: SchematicItem, inflate = 0): Box2i {
		const b = item.getBoundingBox().clone();
		if (inflate) b.inflate(inflate);
		return b;
	}

	/** Insert an item, bbox captured from getBoundingBox plus `inflate`. */
	insert(item: SchematicItem, inflate = 0): void {
		this.entries.push({ item, type: item.type, bbox: this.bboxOf(item, inflate) });
	}

	/** Remove an item (by identity). Returns false if not present.
	 *  Mirrors KiCad's remove() which needs the caller to reinstate moved
	 *  items, but this flat index finds by pointer regardless of movement. */
	remove(item: SchematicItem): boolean {
		const i = this.entries.findIndex(e => e.item === item);
		if (i >= 0) {
			this.entries.splice(i, 1);
			return true;
		}
		return false;
	}

	/** Remove all items. */
	clear(): void {
		this.entries.length = 0;
	}

	/** Recompute a moved item's bbox (KiCad removes + reinserts after a move). */
	update(item: SchematicItem, inflate = 0): void {
		const e = this.entries.find(x => x.item === item);
		if (e) e.bbox = this.bboxOf(item, inflate);
	}

	/** True if the item is present (robust: full scan regardless of bbox). */
	contains(item: SchematicItem, _robust = false): boolean {
		return this.entries.some(e => e.item === item);
	}

	size(): number {
		return this.entries.length;
	}

	empty(): boolean {
		return this.entries.length === 0;
	}

	/** All items of a given type (SCH_LOCATE_ANY_T (0) = any).
	 *  Iteration order is not meaningful (KiCad parity). */
	ofType(type: number): SchematicItem[] {
		if (type === 0) return this.entries.map(e => e.item);
		return this.entries.filter(e => e.type === type).map(e => e.item);
	}

	/** Items whose bbox overlaps the given IU rect (any type). */
	overlappingRect(rect: Box2i): SchematicItem[] {
		return this.entries
			.filter(e => e.bbox.intersects(rect))
			.map(e => e.item);
	}

	/** Items whose bbox overlaps the given IU rect and have the given type. */
	overlappingType(type: number, rect: Box2i): SchematicItem[] {
		return this.entries
			.filter(e => e.type === type && e.bbox.intersects(rect))
			.map(e => e.item);
	}

	/** Items overlapping a point (with `accuracy` inflate). */
	overlappingPoint(x: number, y: number, accuracy = 0): SchematicItem[] {
		const rect = new Box2i(x, y, 0, 0);
		if (accuracy) rect.inflate(accuracy);
		return this.overlappingRect(rect);
	}

	/** Visit every entry (equivalent of iterating the R-tree's elements). */
	forEach(fn: (item: SchematicItem) => void): void {
		for (const e of this.entries) fn(e.item);
	}

	/** All items in storage (KiCad's begin()/end() iteration — unsorted). */
	all(): SchematicItem[] {
		return this.entries.map(e => e.item);
	}
}

/** Build an index over a screen's items. Convenience helper. */
export function buildScreenRtree(screen: {
	items: SchematicItem[];
}, inflate = 0): SchRtree {
	const tree = new SchRtree();
	for (const item of screen.items) tree.insert(item, inflate);
	return tree;
}
