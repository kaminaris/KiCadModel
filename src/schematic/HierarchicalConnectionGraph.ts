/*
 * Whole-hierarchy connectivity build — the glue tying `ConnectionGraph.ts`
 * (per-sheet subgraph construction + same-sheet merge) and
 * `HierarchicalPropagation.ts` (cross-sheet name linking) into a single
 * entry point over a real `Schematic`, mirroring the outer shape of real
 * KiCad's `CONNECTION_GRAPH::buildConnectionGraph()` (which iterates every
 * sheet in a `SCH_SHEET_LIST`, builds each sheet's subgraphs, then runs
 * propagation before/interleaved with `processSubGraphs()`'s bus/global
 * work — see `ConnectionGraph.ts`'s and `HierarchicalPropagation.ts`'s own
 * headers for exactly which parts of that are and aren't ported).
 *
 * Still not wired to any live call site — `shared/kicad-layout/
 * Connectivity.ts` already calls `buildSheetConnectionGraph()`
 * (per-sheet only) directly and does its own cross-sheet/global-name
 * merge in `finalizeFromExtracts()`; swapping it over to call THIS
 * whole-hierarchy entry point instead (retiring that separate merge pass)
 * hasn't happened yet.
 *
 * Runs `propagateHierarchy()` (sheet-pin <-> hier-label linking) then
 * `mergeGlobalDrivenSubgraphs()` (project-wide GLOBAL_POWER_PIN/GLOBAL
 * name merge, own doc comment below) — together the two real cross-sheet
 * mechanisms real KiCad's `buildConnectionGraph()` runs before its
 * bus/net-code work (still not ported, see each file's own scope notes).
 *
 * Copyright The KiCad Developers, see AUTHORS.txt for contributors.
 * GPL-2.0-or-later.
 */
import { Schematic } from './Schematic';
import { SheetList } from './SheetList';
import { SchematicSheetPath } from './SheetPath';
import { ConnectionSubgraph, DriverPriority, getDriverPriority, compareDrivers } from './ConnectionSubgraph';
import { buildSheetConnectionGraph } from './ConnectionGraph';
import { propagateHierarchy, type SheetSubgraphMap } from './HierarchicalPropagation';
import type { GraphItem } from './ConnectionGraphBuilder';
import type { BusAliasResolver } from './SchConnection';
import { SchematicSymbol } from './SchematicSymbol';
import { SchPin } from './SchPin';
import type { SchematicItem } from './SchematicItem';
import type { SchematicScreen } from './SchematicScreen';

export interface HierarchicalNetResult {
	/** Every (post same-sheet-merge, post cross-sheet-propagation) subgraph
	 *  across the whole hierarchy, keyed by sheet path string. */
	sheetSubgraphs: SheetSubgraphMap;
	/** Convenience flat list of every subgraph, for callers that don't care
	 *  which sheet an item's net was resolved on. */
	all: ConnectionSubgraph[];
	/** item -> its subgraph's final (post-propagation) net name, across the
	 *  whole hierarchy. Built after propagation so a net that crosses a
	 *  sheet boundary reports the same winning name on every sheet it
	 *  touches. */
	netNameByItem: Map<unknown, string>;
	/** Net name -> project-wide integer net code, assignment order matching
	 *  each name's first encounter (`getOrCreateNetCode()`'s own doc
	 *  comment). Net 0 is never assigned here — real KiCad reserves it for
	 *  "No Net" / unconnected, which this engine never produces a driven
	 *  subgraph for. */
	netCodeByName: Map<string, number>;
}

/**
 * Port of `CONNECTION_GRAPH::GetBusAlias()` / the `m_bus_alias_cache`
 * rebuild at the top of `buildConnectionGraph()` (connection_graph.cpp,
 * ~line 2457) — a `BusAliasResolver` backed by every `(bus_alias ...)`
 * declared anywhere in the schematic (`Schematic.getAllBusAliases()`),
 * so a `{ALIAS}`-style bus-group label actually expands to its declared
 * member net names (`SchConnection.configureFromLabel()`'s own bus-group
 * branch already does this expansion — it just had nothing to resolve
 * against until aliases were parsed at all, see `SchematicBuilder.ts`'s
 * `parseBusAlias()`).
 */
export function busAliasResolverFor(schematic: Schematic): BusAliasResolver {
	const byName = new Map(schematic.getAllBusAliases().map(a => [a.name, a]));
	return {
		getBusAlias: (name: string) => byName.get(name),
	};
}

/**
 * Builds connectivity for an entire loaded `Schematic`: one
 * `buildSheetConnectionGraph()` per sheet (root screen included, at the
 * empty/root `SchematicSheetPath`), then `propagateHierarchy()` to link
 * matching sheet-pin/hier-label pairs across sheet boundaries.
 */
export function buildHierarchicalConnectionGraph(
	schematic: Schematic, busAliasResolver: BusAliasResolver | null = busAliasResolverFor(schematic)
): HierarchicalNetResult {
	const sheetMap: SheetSubgraphMap = new Map();

	const addSheet = (path: SchematicSheetPath, screen: SchematicScreen | null | undefined): void => {
		const items = screenGraphItems(screen, schematic);
		const result = buildSheetConnectionGraph(items, path, busAliasResolver);
		sheetMap.set(path.pathAsString(), result.subgraphs);
	};

	// The virtual root's own screen holds the top-level sheet's items —
	// SheetList (mirroring SCH_SHEET_LIST::BuildSheetList) intentionally
	// skips the virtual root itself, so it's handled separately here at the
	// empty sheet path (same path an item on it would carry).
	addSheet(new SchematicSheetPath(), schematic.rootSheet.screen);

	for (const path of new SheetList(schematic)) {
		addSheet(path, path.path[path.path.length - 1]?.screen);
	}

	propagateHierarchy(sheetMap);
	mergeGlobalDrivenSubgraphs(sheetMap);
	const netCodeByName = assignNetCodes(sheetMap);

	const all: ConnectionSubgraph[] = [];
	const netNameByItem = new Map<unknown, string>();
	for (const subgraphs of sheetMap.values()) {
		for (const subgraph of subgraphs) {
			all.push(subgraph);
			const name = subgraph.getNetName();
			if (!name) continue;
			for (const item of subgraph.items) netNameByItem.set(item, name);
		}
	}

	return { sheetSubgraphs: sheetMap, all, netNameByItem, netCodeByName };
}

/**
 * Flattens a screen's top-level items into the connectivity engine's
 * `GraphItem` list — critically, ALSO extracting each placed symbol's
 * pins (`SchematicSymbol.pins`), since a `SchPin` is never itself a
 * top-level screen item (real KiCad: `SCH_PIN` lives inside its parent
 * `SCH_SYMBOL`, not the screen's own item list — `updateItemConnectivity()`
 * walks `sheet.Items()` AND each symbol's `GetPins()`, not just the
 * former). Missing this pin-extraction step was a real bug: the first
 * version of this function passed `screen.items` straight through,
 * silently building connectivity from wires/labels/junctions only, with
 * zero pins ever entering the graph — found by running this against a
 * real fixture (`apps/kicad/demos/ecc83/ecc83-pp.kicad_sch`) and getting
 * zero subgraphs despite 75 real screen items.
 *
 * Mirrors `shared/kicad-layout/Connectivity.ts`'s `extractSheet()`'s own
 * pin-resolution exactly, including the derived-symbol fallback (a
 * symbol with `(extends "Base")` has no pins of its own — resolve
 * `model.getLibSymbol(derivedFrom)`'s pins instead, synthesized as
 * instance-owned `SchPin` copies so `ConnectionGraphBuilder`'s
 * `pinWorldPosition()` can still resolve an owning `SchematicSymbol`
 * transform for them).
 */
export function screenGraphItems(screen: SchematicScreen | null | undefined, schematic: Schematic): GraphItem[] {
	const items: SchematicItem[] = screen?.items ?? [];
	const pins: SchPin[] = [];

	for (const item of items) {
		if (!(item instanceof SchematicSymbol)) continue;
		const placedUnit = item.getUnitId() || 1;

		let instancePins = item.pins;
		if (instancePins.length === 0 && item.libSymbol?.isDerived() && item.libSymbol.derivedFrom) {
			const base = schematic.getLibSymbol(item.libSymbol.derivedFrom);
			instancePins = (base?.pins ?? []).map(libPin => {
				const p = new SchPin(item, libPin.uuid);
				p.name = libPin.name;
				p.number = libPin.number;
				p.electricalType = libPin.electricalType;
				p.hidden = libPin.hidden;
				p.unit = libPin.unit;
				p.setPosition(libPin.getPos());
				return p;
			});
		}

		for (const pin of instancePins) {
			if (pin.unit !== 0 && pin.unit !== placedUnit) continue;
			pins.push(pin);
		}
	}

	return [...items, ...pins] as GraphItem[];
}

/**
 * Port of `CONNECTION_GRAPH::getOrCreateNetCode()`/`assignNewNetCode()`
 * (connection_graph.cpp, lines 4291/4311) — a project-wide name -> integer
 * code table, assigned in first-encounter order (matching a real
 * `m_net_name_to_code_map`/`m_last_net_code`), called once every subgraph
 * across the hierarchy has its final (post-merge, post-propagation) name.
 *
 * `assignNetCodesToBus()` (line 4321, recurses through a bus's members so
 * each flat net inside it gets its own code) isn't ported — reaching it
 * requires a driver connection whose `getType()` is BUS/BUS_GROUP, which
 * never happens here since bus-vector/group *splitting* into per-member
 * subgraphs (the real `updateItemConnectivity()` bus-entry handling this
 * engine's `ConnectionGraphBuilder` doesn't do — see its own scope note)
 * isn't ported; every driven subgraph this engine produces is a plain net.
 */
function assignNetCodes(sheetMap: SheetSubgraphMap): Map<string, number> {
	const netCodeByName = new Map<string, number>();
	let nextCode = 1;

	for (const subgraphs of sheetMap.values()) {
		for (const subgraph of subgraphs) {
			if (subgraph.absorbed || !subgraph.driverConnection) continue;
			const name = subgraph.driverConnection.name_();
			if (!name) continue;

			let code = netCodeByName.get(name);
			if (code === undefined) {
				code = nextCode++;
				netCodeByName.set(name, code);
			}
			subgraph.driverConnection.setNetCode(code);
		}
	}

	return netCodeByName;
}

/**
 * Scope-reduced port of `CONNECTION_GRAPH::generateGlobalPowerPinSubGraphs()`
 * (connection_graph.cpp, line 1996) — real KiCad's project-wide merge of
 * same-named GLOBAL_POWER_PIN/GLOBAL-priority drivers (power symbols,
 * global labels) regardless of sheet or wiring, since by definition a
 * global driver's name means "the same net everywhere in the project," not
 * "the same net on this sheet." Ported as a flat name-based merge over
 * every already-resolved subgraph across the whole hierarchy, run after
 * `propagateHierarchy()` (matching the real orchestrator's own ordering —
 * `generateGlobalPowerPinSubGraphs()` runs right after driver resolution,
 * before `processSubGraphs()`'s own same-name pass, which
 * `buildSheetConnectionGraph()` already performs per-sheet).
 *
 * Scoped down from the real function, each noted at point of use:
 * - Real KiCad only creates a NEW subgraph here for power pins with zero
 *   connected items (i.e. genuinely unwired invisible power pins) — every
 *   pin already gets its own subgraph via `buildItemSubGraphs()`'s
 *   flood-fill regardless of wiring, so that half of the real function is
 *   moot here; this only needs the merge-by-name half.
 * - `assignNewNetCode()`/net-code bookkeeping isn't ported (see this
 *   file's other net-code note) — nothing here needs an integer code yet.
 * - The real function's deterministic pin-processing sort (by sheet path,
 *   then ref, then pin number) only matters for *net-code assignment*
 *   order, which isn't ported; `compareDrivers()` alone already produces a
 *   deterministic winner for the merge itself.
 */
function mergeGlobalDrivenSubgraphs(sheetMap: SheetSubgraphMap): void {
	const byName = new Map<string, ConnectionSubgraph>();

	for (const subgraphs of sheetMap.values()) {
		for (const subgraph of subgraphs) {
			if (subgraph.absorbed || !subgraph.driver || !subgraph.driverConnection) continue;
			if (getDriverPriority(subgraph.driver) < DriverPriority.GLOBAL_POWER_PIN) continue;

			// Bare name (no sheet-path prefix) — a global driver's identity is
			// project-wide by definition, so the merge key can't be the
			// per-sheet-qualified name real KiCad's own `Name()` default would
			// give a LOCAL net.
			const name = subgraph.driverConnection.name_(true);
			if (!name) continue;

			const existing = byName.get(name);
			if (!existing) {
				byName.set(name, subgraph);
				continue;
			}
			if (existing === subgraph) continue;

			const winner = compareDrivers(
				existing.driver!, existing.driverConnection!, existing.getNameForDriver(existing.driver!),
				subgraph.driver!, subgraph.driverConnection!, subgraph.getNameForDriver(subgraph.driver!)
			) <= 0 ? existing : subgraph;
			const loser = winner === existing ? subgraph : existing;

			winner.absorb(loser);
			byName.set(name, winner);
		}
	}
}
