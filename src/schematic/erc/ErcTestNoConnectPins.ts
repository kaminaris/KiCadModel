/*
 * ERC_TESTER::TestNoConnectPins — direct port of eeschema/erc/erc.cpp's
 * `TestNoConnectPins()` (confirmed against the real source at apps/kicad/
 * eeschema/erc/erc.cpp, lines 1161-1249). Flags a pin explicitly marked
 * "no connection" (`PT_NC`) that geometrically touches anything else —
 * a wire, another pin, a label, a bus entry, a sheet pin — since that's
 * a real contradiction: the pin was told nothing would be there.
 *
 * Purely geometric (point-based), unlike `TestPinToPin()` — this doesn't
 * need the connectivity engine's subgraph resolution at all, just each
 * item's own connection point(s) (`connectionPoints()`, exported from
 * `ConnectionGraphBuilder.ts` for exactly this kind of reuse — real
 * KiCad's own `GetConnectionPoints()` is a general `SCH_ITEM` method
 * several ERC checks call, not something owned by the graph builder).
 *
 * Deliberately scoped down from the real function:
 * - No-connect MARKERS (`SchNoConnect`, the `(no_connect ...)` graphic
 *   itself) are excluded from the "other item" scan, matching real
 *   KiCad's own `item->Type() != SCH_NO_CONNECT_T` check — a no-connect
 *   marker sitting on a PT_NC pin is the normal, correct way to draw one,
 *   not a violation.
 * - Two or more PT_NC pins touching each other (`all_nc`) is not a
 *   violation, matching real KiCad (stacked "don't connect" pins from
 *   different units of the same symbol are common and fine).
 *
 * Copyright The KiCad Developers, see AUTHORS.txt for contributors.
 * GPL-2.0-or-later.
 */
import type { Schematic } from '../Schematic';
import { SheetList } from '../SheetList';
import { SchematicSheetPath } from '../SheetPath';
import { screenGraphItems } from '../HierarchicalConnectionGraph';
import { connectionPoints, type GraphItem } from '../ConnectionGraphBuilder';
import { SchPin } from '../SchPin';
import { SchNoConnect } from '../SchNoConnect';
import { ElectricalPinType } from '../types';

export interface ErcNoConnectViolation {
	kind: 'noconnect-connected';
	severity: 'error';
	/** Every item found sitting on the same point as the no-connect pin
	 *  (the no-connect pin itself first). */
	items: GraphItem[];
	sheetPath: string;
}

function key(p: { x: number; y: number }): string { return `${ p.x },${ p.y }`; }

/**
 * Port of `TestNoConnectPins()` (see file header for scope). Runs once
 * per sheet in the schematic (root sheet included), since real KiCad's
 * own point map is per-`SCH_SHEET_PATH` too (a symbol instanced on two
 * sheets could legitimately have a no-connect pin collide on one
 * instance's sheet but not the other's).
 */
export function testNoConnectPins(schematic: Schematic): ErcNoConnectViolation[] {
	const violations: ErcNoConnectViolation[] = [];

	const runSheet = (sheetPath: string, items: readonly GraphItem[]): void => {
		const pointMap = new Map<string, GraphItem[]>();

		// Seed the map with every PT_NC pin's own position.
		for (const item of items) {
			if (item instanceof SchPin && item.electricalType === ElectricalPinType.PT_NC) {
				pointMap.set(key(item.getPosition()), [item]);
			}
		}

		// Add every OTHER connectable item's connection points, but only at
		// positions already seeded above (matches real KiCad's `addOther()`,
		// which never creates a new map entry).
		for (const item of items) {
			if (item instanceof SchNoConnect) continue;
			if (item instanceof SchPin && item.electricalType === ElectricalPinType.PT_NC) continue;

			for (const p of connectionPoints(item)) {
				const k = key(p);
				const bucket = pointMap.get(k);
				if (bucket) bucket.push(item);
			}
		}

		for (const bucket of pointMap.values()) {
			if (bucket.length <= 1) continue;

			const allNc = bucket.every(i => i instanceof SchPin && i.electricalType === ElectricalPinType.PT_NC);
			if (allNc) continue;

			violations.push({ kind: 'noconnect-connected', severity: 'error', items: bucket.slice(0, 4), sheetPath });
		}
	};

	runSheet(new SchematicSheetPath().pathAsString(), screenGraphItems(schematic.rootSheet.screen, schematic));
	for (const path of new SheetList(schematic)) {
		runSheet(path.pathAsString(), screenGraphItems(path.path[path.path.length - 1]?.screen, schematic));
	}

	return violations;
}

export function formatErcNoConnectViolation(v: ErcNoConnectViolation): string {
	return `Pin with 'no connection' type is connected (${ v.items.length } item(s) at this point) on sheet ${ v.sheetPath }.`;
}
