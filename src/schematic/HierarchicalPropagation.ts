/*
 * Cross-sheet net-name propagation — port of the non-bus slice of
 * `CONNECTION_GRAPH::propagateToNeighbors()`
 * (apps/kicad/eeschema/connection_graph.cpp, line 4342), confirmed against
 * the real source. This is the piece `ConnectionGraph.ts` (single-sheet
 * only) explicitly named as its biggest missing gap: linking a parent
 * sheet's `(sheet_instance)` pins to the matching hierarchical labels on
 * the child sheet's own root, by name, so a net drawn on a parent sheet and
 * a same-named hierarchical label on the child sheet are recognized as one
 * net instead of two independently-named ones.
 *
 * Deliberately scoped down from the real function, each noted at point of
 * use:
 * - `propagateBusNeighbors()` (below) ports the common case of
 *   `propagate_bus_neighbors()`: broadcasting a bus subgraph's per-member
 *   names down into its registered same-sheet net subgraphs (and
 *   recursing into `propagateToNeighbors()` for each updated one, so a
 *   member that itself crosses a sheet boundary keeps propagating). NOT
 *   ported: `matchBusMember()`'s name-based re-resolution (this session's
 *   `SchConnection.clone()` mutates member objects in place rather than
 *   replacing the array, so the `busNeighbors`/`busParents` maps' object
 *   identity stays valid without it — see `propagateBusNeighbors()`'s own
 *   comment), the "try harder via a secondary/multiple-drivers member"
 *   fallback, the stale-owner disambiguation for a member with more than
 *   one bus parent, and the final stale-bus-member re-sync pass (only
 *   matters once a member's OWN priority upgrade needs reflecting back
 *   into the bus — e.g. a bus member turning out to be a global power net
 *   discovered through hierarchy).
 * - `aForce` (used by the real caller only when re-resolving a subgraph
 *   whose priority changed mid-pass) is not exposed — every caller here
 *   runs the single "both ports and pins" deferral check the same way,
 *   since a full incremental/re-dirty pass is out of scope.
 * - `wxLogTrace` tracing calls are dropped (no-op here, nothing consumes
 *   them).
 *
 * Copyright The KiCad Developers, see AUTHORS.txt for contributors.
 * GPL-2.0-or-later.
 */
import { SchematicSheetPath } from './SheetPath';
import { ConnectionSubgraph, getDriverPriority, DriverPriority } from './ConnectionSubgraph';
import { SchematicSheet } from './SchematicSheet';

/** Per-sheet subgraph lists, keyed by `SchematicSheetPath.pathAsString()` —
 *  the stand-in for real KiCad's `m_sheet_to_subgraphs_map`. Callers build
 *  this once (one entry per sheet in the hierarchy) from repeated
 *  `buildSheetConnectionGraph()` calls before running propagation. */
export type SheetSubgraphMap = Map<string, ConnectionSubgraph[]>;

function childPath(parent: SchematicSheetPath, sheetItem: SchematicSheet): SchematicSheetPath {
	const path = parent.clone();
	path.push({ sheetUuid: sheetItem.getUuid(), sheetName: sheetItem.getName() });
	return path;
}

function parentPath(sheet: SchematicSheetPath): SchematicSheetPath {
	const path = sheet.clone();
	path.pop();
	return path;
}

/**
 * Port of `CONNECTION_GRAPH::propagateToNeighbors()` (non-bus slice — see
 * file header). Walks from `subgraph` to every hierarchically-adjacent
 * subgraph whose driver name matches across a sheet-pin/hier-label
 * boundary, picks the single best driver among the whole visited chain
 * (real KiCad's priority-then-shortest-path-then-alphabetical rule), and
 * clones that winning connection's name onto every subgraph in the chain.
 */
export function propagateToNeighbors(subgraph: ConnectionSubgraph, sheetMap: SheetSubgraphMap): void {
	const conn = subgraph.driverConnection;
	if (!conn) return;

	// Real KiCad runs this unconditionally, before the hier-pin/port checks
	// below — a same-sheet bus needs to push its resolved member names down
	// regardless of whether the bus itself crosses a sheet boundary.
	if (conn.isBus()) propagateBusNeighbors(subgraph, sheetMap);

	const searchList: ConnectionSubgraph[] = [];
	const visited = new Set<ConnectionSubgraph>();

	const visit = (parent: ConnectionSubgraph): void => {
		// Parent's sheet-pins -> matching hier-labels on the child sheet.
		for (const pin of parent.hierPins) {
			const sheetItem = pin.getParent();
			if (!(sheetItem instanceof SchematicSheet)) continue;
			const path = childPath(parent.sheet, sheetItem);
			const candidates = sheetMap.get(path.pathAsString());
			if (!candidates) continue;

			for (const candidate of candidates) {
				if (!candidate.strongDriver || candidate.hierPorts.size === 0 || visited.has(candidate)) continue;

				for (const label of candidate.hierPorts) {
					if (candidate.getNameForDriver(label) === parent.getNameForDriver(pin)) {
						candidate.hierParent = parent;
						parent.hierChildren.add(candidate);
						searchList.push(candidate);
						break;
					}
				}
			}
		}

		// Parent's hier-labels -> matching sheet-pins on the *parent* sheet
		// (i.e. this sheet's own instantiating `(sheet)` symbol, one level up).
		for (const label of parent.hierPorts) {
			const path = parentPath(parent.sheet);
			const candidates = sheetMap.get(path.pathAsString());
			if (!candidates) continue;

			const lastUuid = parent.sheet.lastUuid();

			for (const candidate of candidates) {
				if (candidate.hierPins.size === 0 || visited.has(candidate)) continue;
				if (candidate.driverConnection?.getType() !== conn.getType()) continue;

				for (const pin of candidate.hierPins) {
					const sheetItem = pin.getParent();
					if (!(sheetItem instanceof SchematicSheet) || sheetItem.getUuid() !== lastUuid) continue;

					const pinPath = childPath(path, sheetItem);
					if (!pinPath.equals(parent.sheet)) continue;

					if (parent.getNameForDriver(label) === candidate.getNameForDriver(pin)) {
						parent.hierChildren.add(candidate);
						searchList.push(candidate);
						break;
					}
				}
			}
		}
	};

	// Real KiCad skips (defers to the other end) when a subgraph has both a
	// sheet-pin and a hier-label — it'll be reached from the other direction.
	if (subgraph.hierPorts.size > 0 && subgraph.hierPins.size > 0) return;
	if (subgraph.hierPorts.size === 0 && subgraph.hierPins.size === 0) {
		subgraph.dirty = false;
		return;
	}

	visited.add(subgraph);
	visit(subgraph);

	for (let i = 0; i < searchList.length; i++) {
		const child = searchList[i]!;
		if (!visited.has(child)) {
			visited.add(child);
			visit(child);
		}
		child.dirty = false;
	}

	// Port of the "find the best driver for this chain" pass.
	let bestDriver = subgraph;
	let highest = getDriverPriority(subgraph.driver);
	let bestIsStrong = highest >= DriverPriority.HIER_LABEL;
	let bestName = conn.name_();

	if (highest < DriverPriority.GLOBAL_POWER_PIN) {
		for (const candidate of visited) {
			if (candidate === subgraph) continue;
			const priority = getDriverPriority(candidate.driver);
			const candidateStrong = priority >= DriverPriority.HIER_LABEL;
			const candidateName = candidate.driverConnection?.name_() ?? '';
			const shorterPath = candidate.sheet.path.length < bestDriver.sheet.path.length;
			const asGoodPath = candidate.sheet.path.length <= bestDriver.sheet.path.length;

			if (
				priority >= DriverPriority.GLOBAL_POWER_PIN
				|| (!bestIsStrong && candidateStrong)
				|| (priority > highest && candidateStrong)
				|| (priority === highest && candidateStrong && shorterPath)
				|| (bestIsStrong === candidateStrong && asGoodPath && priority === highest && candidateName < bestName)
			) {
				bestDriver = candidate;
				highest = priority;
				bestIsStrong = candidateStrong;
				bestName = candidateName;
			}
		}
	}

	const winningConn = bestDriver.driverConnection;
	if (!winningConn) return;

	for (const candidate of visited) {
		if (!candidate.driverConnection) continue;
		candidate.driverConnection.clone(winningConn);
		// The chain's winning name may have just changed a bus subgraph's own
		// name (e.g. picked up a shorter/higher-priority path) — re-broadcast
		// to its same-sheet members so they don't keep the pre-chain name.
		if (candidate.driverConnection.isBus()) propagateBusNeighbors(candidate, sheetMap);
	}

	subgraph.dirty = false;
}

/**
 * Port of the non-hierarchy-crossing common case of
 * `propagate_bus_neighbors()` (connection_graph.cpp, ~line 4438) — pushes
 * `subgraph`'s per-member names onto every same-sheet net subgraph
 * registered in its `busNeighbors` (via `ConnectionGraph.ts`'s
 * `registerBusNeighbors()`), then recurses into `propagateToNeighbors()`
 * for each one actually changed, so a bus member that itself has
 * hierarchical pins/ports keeps propagating outward from its new name.
 *
 * Object identity note (why this doesn't need `matchBusMember()`): the
 * `member` key in `busNeighbors` is the actual `SchConnection` object
 * living inside `subgraph.driverConnection`'s own `members` array: real
 * KiCad's `SCH_CONNECTION::Clone()` reconstructs `m_members` from
 * scratch (so a stale pointer needs re-resolving by name), but this
 * port's `SchConnection.clone()` mutates each existing member object
 * in place instead — so the registered `member` object's identity, and
 * therefore the map lookup, stays valid across any number of `.clone()`
 * calls on the owning bus connection.
 */
function propagateBusNeighbors(subgraph: ConnectionSubgraph, sheetMap: SheetSubgraphMap): void {
	const entries = [...subgraph.busNeighbors.entries()]
		.sort((a, b) => a[0].name_().localeCompare(b[0].name_()));

	for (const [member, neighbors] of entries) {
		for (let neighbor of neighbors) {
			while (neighbor.absorbedBy) neighbor = neighbor.absorbedBy;

			const neighborConn = neighbor.driverConnection;
			if (!neighborConn) continue;
			if (neighborConn.name_() === member.name_()) continue;

			if (getDriverPriority(neighbor.driver) >= DriverPriority.GLOBAL_POWER_PIN) {
				// The member net itself outranks the bus (e.g. it's a global
				// power net) — the bus member takes the net's name, not the
				// other way around. (Real KiCad also marks this member
				// "stale" for a final re-sync pass across every bus that
				// shares it — not ported, single-bus-parent scope only.)
				member.clone(neighborConn);
			}
			else {
				neighborConn.clone(member);
				neighbor.dirty = true;
				propagateToNeighbors(neighbor, sheetMap);
			}
		}
	}
}

/** Runs `propagateToNeighbors()` over every subgraph in `sheetMap` that has
 *  at least one hierarchical pin or port — the driver loop real KiCad's
 *  `buildConnectionGraph()` runs once, up front, over all dirty subgraphs.
 *  (Real KiCad gates this on `m_dirty`, which defaults true at construction
 *  and is cleared as each subgraph is resolved; this session's
 *  `ConnectionGraph.ts` clears `dirty` immediately after `resolveDrivers()`
 *  for its own single-sheet purposes, so gating on it here would skip
 *  everything — this instead just runs every hier-connected subgraph once,
 *  which is correct for a one-shot whole-hierarchy build.) */
export function propagateHierarchy(sheetMap: SheetSubgraphMap): void {
	for (const subgraphs of sheetMap.values()) {
		for (const subgraph of subgraphs) {
			const hasHier = subgraph.hierPins.size > 0 || subgraph.hierPorts.size > 0;
			// A bus with no hierarchical pins/ports of its own still needs its
			// per-member broadcast to run once (`propagateToNeighbors()` does
			// this unconditionally at entry, before its own hier checks).
			if (!hasHier && !subgraph.driverConnection?.isBus()) continue;
			propagateToNeighbors(subgraph, sheetMap);
		}
	}
}
