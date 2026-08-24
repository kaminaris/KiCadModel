/**
 * NetClass — TS port of KiCad's NETCLASS (pcbnew/class_net.h area / netclass.h).
 *
 * A net class holds the design-rule defaults (clearance, track/via size) that
 * a set of nets shares. Kept minimal here; the DRC rules live with the design
 * settings (Phase 1 BoardDesignSettings / later rule engine).
 */

/** MINOPTMAX<T> — KiCad's MINOPTMAX<int> for design rules. */
export interface MinOptMax {
	min: number;
	opt: number;
	max: number;
}

export class NetClass {
	name: string;
	description = '';
	// Clearance, in IU. Optional entries carry a source string like KiCad's
	// GetOwnClearance(aSource).
	clearance: MinOptMax = { min: 0, opt: 0, max: 0 };
	/** Track width, IU. */
	trackWidth: MinOptMax = { min: 0, opt: 0, max: 0 };
	viaDiameter: MinOptMax = { min: 0, opt: 0, max: 0 };
	viaDrill: MinOptMax = { min: 0, opt: 0, max: 0 };
	uviaDiameter: MinOptMax = { min: 0, opt: 0, max: 0 };
	uviaDrill: MinOptMax = { min: 0, opt: 0, max: 0 };
	diffPairWidth: MinOptMax = { min: 0, opt: 0, max: 0 };
	diffPairGap: MinOptMax = { min: 0, opt: 0, max: 0 };
	diffPairViaGap: MinOptMax = { min: 0, opt: 0, max: 0 };
	/** Name of this class's own name for self-reference, KiCad's m_name. */
	private internals?: unknown;

	constructor(name: string) {
		this.name = name;
	}

	clone(): NetClass {
		const c = new NetClass(this.name);
		c.description = this.description;
		c.clearance = { ...this.clearance };
		c.trackWidth = { ...this.trackWidth };
		c.viaDiameter = { ...this.viaDiameter };
		c.viaDrill = { ...this.viaDrill };
		c.uviaDiameter = { ...this.uviaDiameter };
		c.uviaDrill = { ...this.uviaDrill };
		c.diffPairWidth = { ...this.diffPairWidth };
		c.diffPairGap = { ...this.diffPairGap };
		c.diffPairViaGap = { ...this.diffPairViaGap };
		return c;
	}
}
