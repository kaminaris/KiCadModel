/**
 * LayerSet — TS port of KiCad's LSET (include/lset.h).
 *
 * A set of PCB_LAYER_IDs. KiCad stores it as a fixed-width bit array of
 * PCB_LAYER_ID_COUNT (~101) bits; JS numbers can't represent 101 bits exactly,
 * so we use a JS Set<PcbLayerId>. The semantics (contains, add, remove,
 * intersect, subset, Seq order, masks) mirror the C++.
 */
import { PcbLayerId, LAYER_ID_COUNT } from '../core/types';

export const MAX_CU_LAYERS = 32; // KiCad supports up to 32 copper layers.

export class LayerSet {
	private bits: Set<PcbLayerId>;

	constructor(initial?: Iterable<PcbLayerId>) {
		this.bits = initial ? new Set(initial) : new Set();
	}

	static fromList(layers: readonly PcbLayerId[]): LayerSet {
		return new LayerSet(layers);
	}

	static empty(): LayerSet {
		return new LayerSet();
	}

	contains(layer: PcbLayerId): boolean {
		return layer >= 0 && this.bits.has(layer);
	}

	addLayer(layer: PcbLayerId): void {
		this.bits.add(layer);
	}

	setLayer(layer: PcbLayerId): void {
		this.bits.add(layer);
	}

	removeLayer(layer: PcbLayerId): void {
		this.bits.delete(layer);
	}

	toggleLayer(layer: PcbLayerId): void {
		if (this.bits.has(layer)) this.bits.delete(layer);
		else this.bits.add(layer);
	}

	/** Does this set contain every layer of `other`? (KiCad ContainsAll). */
	containsAll(other: LayerSet): boolean {
		for (const l of other.bits) if (!this.bits.has(l)) return false;
		return true;
	}

	/** Does this set contain ANY layer of `other`? (KiCad Intersects). */
	intersects(other: LayerSet): boolean {
		for (const l of other.bits) if (this.bits.has(l)) return true;
		return false;
	}

	isSubsetOf(other: LayerSet): boolean {
		for (const l of this.bits) if (!other.bits.has(l)) return false;
		return true;
	}

	isEmpty(): boolean {
		return this.bits.size === 0;
	}

	get size(): number {
		return this.bits.size;
	}

	/** Ordered sequence of layers (KiCad's Seq()). */
	seq(): PcbLayerId[] {
		return [...this.bits].sort((a, b) => a - b);
	}

	hasLayer(layer: PcbLayerId): boolean {
		return this.contains(layer);
	}

	count(): number {
		return this.bits.size;
	}

	[Symbol.iterator](): IterableIterator<PcbLayerId> {
		return this.bits.values();
	}

	clone(): LayerSet {
		return new LayerSet(this.bits);
	}

	// --- standard masks (mirror KiCad's LSET statics) -----------------------
	private static cuLayerIds(): PcbLayerId[] {
		const ids: PcbLayerId[] = [PcbLayerId.F_Cu, PcbLayerId.B_Cu];
		for (let i = 0; i < MAX_CU_LAYERS - 2; i++) ids.push((4 + i * 2) as PcbLayerId); // In1_Cu..In30_Cu
		return ids;
	}

	static allCu(count = MAX_CU_LAYERS): LayerSet {
		return LayerSet.fromList(LayerSet.cuLayerIds().slice(0, count));
	}

	static internalCu(count = MAX_CU_LAYERS - 2): LayerSet {
		const all = LayerSet.cuLayerIds();
		return LayerSet.fromList(all.slice(1, 1 + count)); // exclude F_Cu, include In1..InN
	}

	static externalCu(): LayerSet {
		return LayerSet.fromList([PcbLayerId.F_Cu, PcbLayerId.B_Cu]);
	}

	static frontMask(): LayerSet {
		return LayerSet.fromList([
			PcbLayerId.F_Cu, PcbLayerId.F_Mask, PcbLayerId.F_Paste, PcbLayerId.F_SilkS,
		]);
	}

	static backMask(): LayerSet {
		return LayerSet.fromList([
			PcbLayerId.B_Cu, PcbLayerId.B_Mask, PcbLayerId.B_Paste, PcbLayerId.B_SilkS,
		]);
	}
}

/** Default copper layer count KiCad uses for a new board. */
export const DEFAULT_COPPER_LAYERS = 2;
