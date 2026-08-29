/*
 * CONNECTION_GRAPH — direct port of the single-sheet slice of eeschema/
 * connection_graph.cpp's orchestrator (`buildConnectionGraph()`,
 * `resolveAllDrivers()`, `collectAllDriverValues()`, the same-name
 * same-sheet merge pass at the top of `processSubGraphs()`, and that same
 * pass's bus/net `m_bus_neighbors`/`m_bus_parents` registration —
 * `registerBusNeighbors()`, own doc comment below), confirmed against the
 * real source at apps/kicad/eeschema/connection_graph.cpp.
 * Ties together `ConnectionGraphBuilder` (adjacency + subgraph
 * construction) and `ConnectionSubgraph` (driver resolution) into the
 * actual per-sheet connectivity result: which items ended up on which
 * named net.
 *
 * Deliberately scoped to ONE sheet — real KiCad's `CONNECTION_GRAPH`
 * spans a whole hierarchy in a single pass (global power pins merging
 * across sheets, `propagateToNeighbors()` linking parent sheet pins to
 * child hierarchical labels, bus splitting/merging across sheet
 * boundaries). None of that cross-sheet propagation is ported yet — see
 * apps/KiOnline/RipAndReplacePlan.md's Connectivity.ts entry for what's
 * still missing before this can replace the hand-rolled multi-sheet
 * `SchematicConnectivityService.buildFromLoadedTree()`.
 *
 * Also scoped down within the single-sheet pass itself, each noted at
 * point of use:
 * - `processSubGraphs()`'s weak-driver auto-suffix disambiguation
 *   (e.g. renaming a second same-named-by-coincidence net to `NAME_1`)
 *   isn't ported — same-named subgraphs are merged instead of
 *   disambiguated, which is correct when the name genuinely IS the same
 *   net (two wire ends both auto-named `Net-(U1-Pad3)` because they
 *   share a pin) but would incorrectly merge the rarer case real KiCad's
 *   suffix logic exists to split apart.
 * - `generateGlobalPowerPinSubGraphs()`'s cross-sheet unconnected-power-pin
 *   merging isn't ported (single-sheet scope makes "cross-sheet" moot
 *   here; unconnected power pins on the SAME sheet still merge via the
 *   generic same-name pass below).
 * - `generateBusAliasMembers()` (project-wide named bus aliases) isn't
 *   ported.
 * - Net/bus code assignment (`assignNewNetCode`/`assignNetCodesToBus`)
 *   isn't ported — nothing here needs an integer code yet, only names.
 *
 * Copyright The KiCad Developers, see AUTHORS.txt for contributors.
 * GPL-2.0-or-later.
 */
import { SchematicSheetPath } from './SheetPath';
import { SchConnection, type ConnectionOwner, type BusAliasResolver } from './SchConnection';
import { ConnectionSubgraph, compareDrivers } from './ConnectionSubgraph';
import { buildItemSubGraphs, type GraphItem } from './ConnectionGraphBuilder';
import { SchPin } from './SchPin';
import { SchLabelBase } from './SchLabel';
import { SchematicSheetPin } from './SchematicSheetPin';
import { SchNoConnect } from './SchNoConnect';
import { ElectricalPinType } from './types';

export interface SheetNetResult {
	/** Every subgraph that ended up with a real driver, after same-name
	 *  merging — one per distinct net/bus on this sheet. */
	subgraphs: ConnectionSubgraph[];
	/** Net name -> the (post-merge) subgraph driving it. */
	byName: Map<string, ConnectionSubgraph>;
}

/**
 * Port of the single-sheet slice of `CONNECTION_GRAPH::buildConnectionGraph()`
 * (see file header for exact scope). Builds subgraphs from `items`,
 * resolves each one's driver by real KiCad's priority rules, then merges
 * same-named subgraphs on this sheet — the same-sheet analogue of what
 * `SchematicConnectivityService`'s union-find in `Connectivity.ts`
 * currently does geometrically, done here by name after real driver
 * resolution instead.
 */
export function buildSheetConnectionGraph(
	items: readonly GraphItem[], sheet: SchematicSheetPath, busAliasResolver: BusAliasResolver | null = null
): SheetNetResult {
	const connections = new Map<ConnectionOwner, SchConnection>();
	for (const item of items) {
		if (isConnectionOwner(item)) {
			const conn = new SchConnection(item, sheet, busAliasResolver);
			connections.set(item, conn);
		}
	}

	// Port of buildItemSubGraphs().
	const subgraphs = buildItemSubGraphs(items, sheet, connections);

	// Port of resolveAllDrivers(): tag no-connect markers, then resolve.
	for (const subgraph of subgraphs) {
		for (const item of subgraph.items) {
			if (isNoConnectLike(item)) subgraph.noConnect = item;
		}
		subgraph.resolveDrivers();
		subgraph.dirty = false;
	}

	const driverSubgraphs = subgraphs.filter(sg => sg.driver !== null);

	// Port of collectAllDriverValues() + the same-name merge pass at the
	// top of processSubGraphs() (weak-driver auto-suffix disambiguation
	// not ported — see file header).
	const byName = new Map<string, ConnectionSubgraph>();

	for (const subgraph of driverSubgraphs) {
		if (subgraph.absorbed) continue;

		const name = subgraph.driverConnection?.name_() ?? '';
		if (!name) continue;

		const existing = byName.get(name);
		if (!existing) {
			byName.set(name, subgraph);
			continue;
		}
		if (existing === subgraph) continue;

		// Same net name, two subgraphs on the same sheet: merge the
		// weaker one into the stronger (compareDrivers' own tie-break —
		// the exact same rule ResolveDrivers() uses to pick a winner
		// within one subgraph, reused here across two).
		const aConn = existing.driverConnection!;
		const bConn = subgraph.driverConnection!;
		const winner = compareDrivers(existing.driver!, aConn, existing.getNameForDriver(existing.driver!),
			subgraph.driver!, bConn, subgraph.getNameForDriver(subgraph.driver!)) <= 0
			? existing : subgraph;
		const loser = winner === existing ? subgraph : existing;

		winner.absorb(loser);
		byName.set(name, winner);
	}

	for (const subgraph of driverSubgraphs) {
		if (!subgraph.absorbed) subgraph.updateItemConnections();
	}

	registerBusNeighbors(driverSubgraphs.filter(sg => !sg.absorbed));

	return {
		subgraphs: driverSubgraphs.filter(sg => !sg.absorbed),
		byName,
	};
}

/**
 * Scope-reduced port of the bus/net matching half of `processSubGraphs()`'s
 * per-sheet same-name pass (connection_graph.cpp, ~line 2390) — the piece
 * that populates `m_bus_neighbors`/`m_bus_parents`, registration only (not
 * a merge: a bus and one of its member nets stay separate subgraphs,
 * linked so `propagate_bus_neighbors()` can later re-broadcast a name
 * change from one side to the other — still not ported, see
 * `HierarchicalPropagation.ts`'s own header).
 *
 * Scoped down from the real function, each noted at point of use:
 * - Real KiCad also matches against a subgraph's non-chosen "secondary"
 *   drivers (`add_connections_to_check()`, `m_multiple_drivers`) — a
 *   same-point coincidence case (e.g. a power pin sharing a junction with
 *   a differently-named label) this port doesn't reach; only each
 *   subgraph's single resolved `driverConnection` name is checked.
 * - Nested bus-inside-bus-group members (`GetMembers(true)`) aren't
 *   walked — only `driverConnection.getMembers()`'s direct, one-level
 *   members.
 */
function registerBusNeighbors(subgraphs: readonly ConnectionSubgraph[]): void {
	const busSubgraphs = subgraphs.filter(sg => sg.driverConnection?.isBus());
	if (busSubgraphs.length === 0) return;

	const netSubgraphs = subgraphs.filter(sg => sg.driverConnection?.isNet());

	for (const bus of busSubgraphs) {
		for (const member of bus.driverConnection!.getMembers()) {
			if (member.isBus()) continue;
			const memberName = member.name_(true);
			if (!memberName) continue;

			for (const net of netSubgraphs) {
				if (net.driverConnection!.name_(true) !== memberName) continue;

				let neighbors = bus.busNeighbors.get(member);
				if (!neighbors) bus.busNeighbors.set(member, neighbors = new Set());
				neighbors.add(net);

				let parents = net.busParents.get(member);
				if (!parents) net.busParents.set(member, parents = new Set());
				parents.add(bus);
			}
		}
	}
}

function isConnectionOwner(item: GraphItem): item is ConnectionOwner {
	return item instanceof SchPin || item instanceof SchLabelBase || item instanceof SchematicSheetPin;
}

/** An item that makes its subgraph a no-connect: an actual `(no_connect)`
 *  marker, or a pin explicitly typed `PT_NC`. */
function isNoConnectLike(item: unknown): boolean {
	if (item instanceof SchNoConnect) return true;
	return item instanceof SchPin && item.electricalType === ElectricalPinType.PT_NC;
}
