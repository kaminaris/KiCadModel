/*
 * ERC_TESTER::TestPinToPin — scoped port of eeschema/erc/erc.cpp's
 * `TestPinToPin()` (confirmed against the real source at apps/kicad/
 * eeschema/erc/erc.cpp, lines 1252-1600 of a larger ~2900-line file).
 * This is the classic "ERC" check: for every net, flags incompatible
 * pin-type pairs (e.g. two outputs driving the same net) via the pin
 * matrix in `ErcSettings.ts`, and flags a net that needs a driver
 * (an input/power-input pin) but has none.
 *
 * Built entirely on this session's real schematic connectivity engine
 * (`buildHierarchicalConnectionGraph()`) — a net's actual member pins
 * come from `ConnectionSubgraph.items`, grouped by the connectivity
 * engine's own resolved net name, exactly mirroring real KiCad's own
 * `m_nets` (`NET_NAME_CODE_CACHE_KEY -> CONNECTION_SUBGRAPH*[]`).
 *
 * Deliberately scoped down from the real function, each noted at point
 * of use:
 * - The "nearest pin" mismatch-dedup logic (`pins_dsc`/`pin_mismatch_counts`,
 *   real KiCad's own heuristic for picking ONE representative violation
 *   marker per pin instead of reporting every pairwise mismatch) isn't
 *   ported — every conflicting pair is reported once, which is more
 *   verbose than real KiCad's UI but not less correct.
 * - `IsStacked()` (same-symbol/same-position pins that share a type/name,
 *   exempted from conflict checks) isn't ported — `SchPin` has no
 *   stacked-pin concept modeled yet.
 * - The net-chain power-driver suppression (`suppressForNetChainDriver` —
 *   a power net counted as "driven" if a DIFFERENT net in the same
 *   passive-component chain has a power driver) isn't ported — no net-
 *   chain-topology concept exists in this port (real KiCad's own
 *   `drc_chain_topology.cpp`/`GetCommittedNetChains()` equivalent).
 * - `m_showAllErrors`'s "mark every undriven pin vs. just one" toggle
 *   isn't exposed — this always reports every undriven pin needing one.
 * - No-connect suppression IS ported (`subgraph.noConnect`, from the
 *   connectivity engine).
 *
 * Copyright The KiCad Developers, see AUTHORS.txt for contributors.
 * GPL-2.0-or-later.
 */
import type { HierarchicalNetResult } from '../HierarchicalConnectionGraph';
import { SchPin } from '../SchPin';
import { SchematicSymbol } from '../SchematicSymbol';
import { getPinMapValue, PinError, DRIVING_PIN_TYPES, DRIVING_POWER_PIN_TYPES, DRIVEN_PIN_TYPES } from './ErcSettings';
import { ElectricalPinType, getCanonicalElectricalTypeName } from '../types';

export type ErcSeverity = 'error' | 'warning';

export interface ErcPinToPinViolation {
	kind: 'pin-conflict';
	severity: ErcSeverity;
	pinA: SchPin;
	pinB: SchPin;
	netName: string;
}

export interface ErcUndrivenNetViolation {
	kind: 'not-driven' | 'power-pin-not-driven';
	severity: ErcSeverity;
	pin: SchPin;
	netName: string;
}

export type ErcPinToPinResult = ErcPinToPinViolation | ErcUndrivenNetViolation;

function ownerRef(pin: SchPin): string {
	const owner = pin.getParent();
	return owner instanceof SchematicSymbol ? owner.getReference() : '?';
}

/**
 * Port of `TestPinToPin()` (see file header for scope). Groups every
 * driven subgraph in `net` by its resolved net name, then for each net:
 * checks every pin pair against the pin-compatibility matrix, and flags
 * the net if something needs a driver but nothing on the net provides one.
 */
export function testPinToPin(net: HierarchicalNetResult): ErcPinToPinResult[] {
	const violations: ErcPinToPinResult[] = [];

	const pinsByNet = new Map<string, { pins: SchPin[]; hasNoConnect: boolean }>();
	for (const subgraph of net.all) {
		const name = subgraph.getNetName();
		if (!name) continue;

		let entry = pinsByNet.get(name);
		if (!entry) pinsByNet.set(name, entry = { pins: [], hasNoConnect: false });
		if (subgraph.noConnect !== null) entry.hasNoConnect = true;

		for (const item of subgraph.items) {
			if (item instanceof SchPin) entry.pins.push(item);
		}
	}

	for (const [netName, { pins, hasNoConnect }] of pinsByNet) {
		if (pins.length === 0) continue;

		const isPowerNet = pins.some(p => p.electricalType === ElectricalPinType.PT_POWER_IN);
		const drivingSet = isPowerNet ? DRIVING_POWER_PIN_TYPES : DRIVING_PIN_TYPES;

		let hasDriver = false;
		let needsDriver: SchPin | null = null;

		for (let i = 0; i < pins.length; i++) {
			const refPin = pins[i]!;
			const refType = refPin.electricalType;

			if (DRIVEN_PIN_TYPES.has(refType) && !needsDriver) needsDriver = refPin;
			if (drivingSet.has(refType)) hasDriver = true;

			for (let j = i + 1; j < pins.length; j++) {
				const testPin = pins[j]!;
				const testType = testPin.electricalType;
				if (drivingSet.has(testType)) hasDriver = true;

				const erc = getPinMapValue(refType, testType);
				if (erc !== PinError.OK) {
					violations.push({
						kind: 'pin-conflict',
						severity: erc === PinError.WARNING ? 'warning' : 'error',
						pinA: refPin, pinB: testPin, netName,
					});
				}
			}
		}

		if (needsDriver && !hasDriver && !hasNoConnect) {
			violations.push({
				kind: isPowerNet ? 'power-pin-not-driven' : 'not-driven',
				severity: 'error',
				pin: needsDriver, netName,
			});
		}
	}

	return violations;
}

/** Formats a violation the same way real KiCad's error message reads
 *  (`ERC_ITEM`'s own text), for a UI report line. */
export function formatErcPinToPinViolation(v: ErcPinToPinResult): string {
	if (v.kind === 'pin-conflict') {
		return `${ ownerRef(v.pinA) }.${ v.pinA.number } (${ getCanonicalElectricalTypeName(v.pinA.electricalType) }) and `
			+ `${ ownerRef(v.pinB) }.${ v.pinB.number } (${ getCanonicalElectricalTypeName(v.pinB.electricalType) }) are connected on net "${ v.netName }".`;
	}
	const label = v.kind === 'power-pin-not-driven' ? 'Power pin' : 'Pin';
	return `${ label } ${ ownerRef(v.pin) }.${ v.pin.number } on net "${ v.netName }" has no driver.`;
}
