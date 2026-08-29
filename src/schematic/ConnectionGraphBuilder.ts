/*
 * Direct port of the core item-adjacency + subgraph-building traversal
 * from eeschema/connection_graph.cpp's `updateItemConnectivity()` and
 * `buildItemSubGraphs()` (confirmed against the real source at
 * apps/kicad/eeschema/connection_graph.cpp), plus the per-item-type
 * `ConnectionPropagatesTo()` overrides from sch_line.cpp/sch_pin.cpp/
 * sch_bus_entry.cpp. This is what `CONNECTION_SUBGRAPH`
 * (ConnectionSubgraph.ts) needs fed to it: a set of subgraphs, each one
 * "a set of items that are electrically connected on a single sheet".
 *
 * Real KiCad builds an adjacency graph first (exact-point matching, since
 * schematic coordinates are integer IU with no fuzzy tolerance needed),
 * then flood-fills it into subgraphs — NOT a geometric ±tolerance
 * union-find over floating point, which is what the currently-live
 * `shared/kicad-layout/Connectivity.ts` does. Exact-point matching is
 * possible here for the same reason it is in real KiCad: `Vec2i`
 * coordinates are already integers.
 *
 * Deliberately scoped down from the real function, each noted at the
 * point of use:
 * - No dirty-item incremental tracking (`IsConnectivityDirty()` etc.) —
 *   always a full rebuild, matching every other connectivity pass this
 *   project has done so far.
 *   the label-overlapping-a-wire special case, and the "junction
 *   mid-point of an unsplit wire" special case are ported; bus-entry
 *   virtual-connection-point resolution (`m_connected_bus_item`) is not
 *   (no interactive bus-entry drag/dangling-end feature depends on it
 *   yet).
 * - `SCH_BUS_WIRE_ENTRY::ConnectionPropagatesTo`'s bus-label exclusion
 *   clause (labels landing on a bus entry's own bus-side point) is not
 *   ported — the simpler line/junction-layer checks are.
 *
 * Copyright The KiCad Developers, see AUTHORS.txt for contributors.
 * GPL-2.0-or-later.
 */
import { Vec2i } from '../core/Vec2i';
import { SchematicSheetPath } from './SheetPath';
import { SchConnection, type ConnectionOwner } from './SchConnection';
import { ConnectionSubgraph } from './ConnectionSubgraph';
import { SchPin } from './SchPin';
import { SchematicSymbol } from './SchematicSymbol';
import { SchWire } from './SchWire';
import { SchBusEntry } from './SchBusEntry';
import { SchJunction } from './SchJunction';
import { SchNoConnect } from './SchNoConnect';
import { SchLabel, SchGlobalLabel, SchHierLabel, SchLabelBase } from './SchLabel';
import { SchematicSheetPin } from './SchematicSheetPin';
import { SchLayerId, ElectricalPinType } from './types';

/** Anything this builder can place in the adjacency graph — the union of
 *  `ConnectionOwner` (drivers) with the non-driving connectable items
 *  (wires, bus entries, junctions, no-connects). */
export type GraphItem = ConnectionOwner | SchWire | SchBusEntry | SchJunction | SchNoConnect;

function key(p: Vec2i): string { return `${ p.x },${ p.y }`; }

/** `SCH_PIN::GetPosition()` — a symbol's pins are stored library-local
 *  (`SchematicSymbol.updatePins()` copies the lib pin's raw local position);
 *  every OTHER item type here already stores true world coordinates. Without
 *  this transform, any pin on a moved/rotated/mirrored symbol lands at the
 *  wrong adjacency-graph point — same mirror-then-2x2-then-translate math as
 *  `shared/kicad-render/connectivity/ModelSchematicNetlist.ts`'s
 *  `pinWorldPosition()` and `shared/kicad-layout/Connectivity.ts`'s
 *  `flippedTransform()`, kept in integer IU here since the symbol
 *  transform's `a/b/c/d` are always exact -1/0/1. */
function pinWorldPosition(pin: SchPin): Vec2i {
	const owner = pin.getParent();
	if (!(owner instanceof SchematicSymbol)) return pin.getPosition();

	const local = pin.getPosition();
	const x = owner.transform.mirrorX ? -local.x : local.x;
	const y = local.y;
	const { a, b, c, d } = owner.transform;
	const rx = x * a + y * c;
	const ry = x * b + y * d;
	const symbolPos = owner.getPosition();
	return new Vec2i(symbolPos.x + rx, symbolPos.y + ry);
}

/** Port of each item type's own `GetConnectionPoints()` — the point(s) a
 *  graphical item can be touched at. Exported for other real-KiCad-check
 *  ports that need the same per-item-type point dispatch (e.g. ERC's
 *  `TestNoConnectPins()`), not just this file's own adjacency builder. */
export function connectionPoints(item: GraphItem): Vec2i[] {
	if (item instanceof SchWire) {
		const pts = item.points.length ? item.points : [item.start, item.end];
		return pts.length >= 2 ? [pts[0]!, pts[pts.length - 1]!] : [];
	}
	if (item instanceof SchBusEntry) {
		return [item.start, item.end];
	}
	if (item instanceof SchPin) {
		return [pinWorldPosition(item)];
	}
	if (item instanceof SchLabelBase || item instanceof SchJunction || item instanceof SchNoConnect) {
		return [item.getPosition()];
	}
	if (item instanceof SchematicSheetPin) {
		return [item.getPos()];
	}
	return [];
}

function isBusWire(item: GraphItem): boolean {
	return item instanceof SchWire && item.isBus;
}

/** Port of `SCH_LINE`/`SCH_PIN`/`SCH_BUS_WIRE_ENTRY`'s own
 *  `ConnectionPropagatesTo()` overrides (default for everything else:
 *  real KiCad's base `SCH_ITEM::ConnectionPropagatesTo()` is `true`). */
function connectionPropagatesTo(a: GraphItem, b: GraphItem): boolean {
	if (a instanceof SchWire && b instanceof SchWire) {
		return a.isBus === b.isBus;
	}
	if (a instanceof SchPin && a.electricalType === ElectricalPinType.PT_NC) return false;
	if (b instanceof SchPin && b.electricalType === ElectricalPinType.PT_NC) return false;
	if (a instanceof SchBusEntry) {
		if (b instanceof SchWire && b.isBus) return false;
		if (b instanceof SchJunction && b.layer === SchLayerId.LAYER_BUS_JUNCTION) return false;
	}
	if (b instanceof SchBusEntry) {
		if (a instanceof SchWire && a.isBus) return false;
		if (a instanceof SchJunction && a.layer === SchLayerId.LAYER_BUS_JUNCTION) return false;
	}
	return true;
}

/**
 * Port of `CONNECTION_GRAPH::updateItemConnectivity()` — groups items by
 * exact touching point, applies `ConnectionPropagatesTo` in both
 * directions, and returns the resulting adjacency graph (item -> set of
 * items it electrically touches).
 */
export function buildAdjacency(items: readonly GraphItem[]): Map<GraphItem, Set<GraphItem>> {
	const byPoint = new Map<string, GraphItem[]>();

	for (const item of items) {
		for (const p of connectionPoints(item)) {
			const k = key(p);
			const list = byPoint.get(k) ?? [];
			list.push(item);
			byPoint.set(k, list);
		}
	}

	// Real KiCad: junctions also bridge any wire/bus passing THROUGH their
	// point as a midpoint (not just endpoints) — an unsplit wire under a
	// junction. Emulated by adding the junction to every wire's endpoint
	// bucket it geometrically sits on top of (wires only ever expose their
	// own endpoints to `connectionPoints`, so this is the one place a
	// mid-segment touch needs handling explicitly).
	const junctions = items.filter((i): i is SchJunction => i instanceof SchJunction);
	const wires = items.filter((i): i is SchWire => i instanceof SchWire);
	for (const j of junctions) {
		const jp = j.getPosition();
		for (const w of wires) {
			const pts = w.points.length ? w.points : [w.start, w.end];
			for (let i = 0; i + 1 < pts.length; i++) {
				if (pointOnSegment(jp, pts[i]!, pts[i + 1]!)) {
					const k = key(jp);
					const list = byPoint.get(k) ?? [];
					if (!list.includes(w)) list.push(w);
					byPoint.set(k, list);
				}
			}
		}
	}

	const adjacency = new Map<GraphItem, Set<GraphItem>>();
	const link = (a: GraphItem, b: GraphItem): void => {
		if (!adjacency.has(a)) adjacency.set(a, new Set());
		adjacency.get(a)!.add(b);
	};

	for (const list of byPoint.values()) {
		for (const a of list) {
			for (const b of list) {
				if (a === b) continue;
				if (connectionPropagatesTo(a, b) && connectionPropagatesTo(b, a)) {
					link(a, b);
				}
			}
		}
	}

	return adjacency;
}

function pointOnSegment(p: Vec2i, a: Vec2i, b: Vec2i): boolean {
	// Collinearity via cross product, then bounds check — exact-integer
	// version of the same test `pointOnSegment`/`pointLiesOnSegmentInterior`
	// use elsewhere in this codebase's (floating-point, snapped) geometry.
	const cross = (b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x);
	if (cross !== 0) return false;
	const dot = (p.x - a.x) * (b.x - a.x) + (p.y - a.y) * (b.y - a.y);
	if (dot < 0) return false;
	const lenSq = (b.x - a.x) ** 2 + (b.y - a.y) ** 2;
	return dot <= lenSq;
}

/**
 * Port of `CONNECTION_GRAPH::buildItemSubGraphs()` — BFS-floods the
 * adjacency graph built above into `ConnectionSubgraph`s, one per
 * connected component, seeding each item's `SchConnection` along the way
 * (mirrors `GetOrInitConnection()`'s lazy-create-on-first-touch behavior).
 */
export function buildItemSubGraphs(
	items: readonly GraphItem[], sheet: SchematicSheetPath, connections: Map<ConnectionOwner, SchConnection>
): ConnectionSubgraph[] {
	const adjacency = buildAdjacency(items);
	const visited = new Set<GraphItem>();
	const subgraphs: ConnectionSubgraph[] = [];
	let nextCode = 1;

	const ensureConnection = (item: GraphItem): SchConnection | null => {
		if (!isDriverCapable(item)) return null;
		let conn = connections.get(item);
		if (!conn) {
			conn = new SchConnection(item, sheet);
			connections.set(item, conn);
		}
		return conn;
	};

	for (const item of items) {
		if (visited.has(item)) continue;

		const subgraph = new ConnectionSubgraph(sheet, connections);
		subgraph.code = nextCode++;
		subgraphs.push(subgraph);

		const queue: GraphItem[] = [item];
		visited.add(item);

		while (queue.length > 0) {
			const current = queue.shift()!;
			const conn = ensureConnection(current);
			conn?.setSubgraphCode(subgraph.code);
			if (isDriverCapable(current)) subgraph.addItem(current);
			if (current instanceof SchNoConnect) subgraph.noConnect = current;

			for (const neighbor of adjacency.get(current) ?? []) {
				if (visited.has(neighbor)) continue;
				visited.add(neighbor);
				queue.push(neighbor);
			}
		}
	}

	return subgraphs;
}

function isDriverCapable(item: GraphItem): item is ConnectionOwner {
	return item instanceof SchPin || item instanceof SchLabelBase || item instanceof SchematicSheetPin;
}
