/*
 * CONNECTION_SUBGRAPH — direct port of the core decision logic from
 * eeschema/connection_graph.{h,cpp} (confirmed against the real source at
 * apps/kicad/eeschema/connection_graph.cpp — a ~6300-line file; this is
 * the `CONNECTION_SUBGRAPH` class and its driver-resolution logic only,
 * not the full `CONNECTION_GRAPH` graph-building orchestrator that
 * constructs subgraphs by traversing a schematic's wires/junctions/pins).
 *
 * "A subgraph is a set of items that are electrically connected on a
 * single sheet. ... A net is composed of one or more subgraphs." — the
 * real class's own doc comment. This is what decides, given a set of
 * candidate drivers (pins/labels/sheet-pins) touching the same physical
 * point, which one's name actually becomes the net name — real KiCad's
 * priority chain (pin < sheet-pin < hier-label < local-label < power-pin
 * < global-label), not a first-wins/geometric heuristic.
 *
 * Deliberately scoped down from the real class in a few places, each
 * commented at the point of use:
 * - No per-sheet-instance connection map on items (real KiCad: every
 *   `SCH_ITEM` owns one `SCH_CONNECTION` per `SCH_SHEET_PATH` it appears
 *   on, since one sheet FILE can be instanced more than once in a
 *   hierarchy). This subgraph owns one `Map<owner, SchConnection>`
 *   instead, matching the single-sheet-instance scope the rest of this
 *   session's connectivity work already assumes.
 * - `GetDefaultNetName`'s stacked-pin / same-name-different-number
 *   disambiguation (sch_pin.cpp) is not ported — uses the common
 *   `REF-PinName(-PadNumber)` / `uuid-PadNumber` cases only.
 * - `GetShownText()` (schematic text-variable `${VAR}` expansion) isn't
 *   ported — label driver names use the raw label text.
 * - Rule-area netclass resolution (`GetNetclassesForDriver`) and bus
 *   label collection (`GetAllBusLabels`/`GetVectorBusLabels`) are out of
 *   scope for this pass.
 *
 * Copyright The KiCad Developers, see AUTHORS.txt for contributors.
 * GPL-2.0-or-later.
 */
import { SchematicSheetPath } from './SheetPath';
import { SchConnection, type ConnectionOwner, escapeNetName } from './SchConnection';
import { SchPin } from './SchPin';
import { SchLabel, SchGlobalLabel, SchHierLabel, SchLabelBase } from './SchLabel';
import { SchematicSheetPin } from './SchematicSheetPin';
import { SchematicSymbol } from './SchematicSymbol';
import { ElectricalPinType } from './types';

export { type ConnectionOwner };

/** Port of `CONNECTION_SUBGRAPH::PRIORITY`. Numeric order matters — real
 *  KiCad compares priorities with `>`/`<`. */
export enum DriverPriority {
	INVALID = -1,
	NONE = 0,
	PIN,
	SHEET_PIN,
	HIER_LABEL,
	LOCAL_LABEL,
	LOCAL_POWER_PIN,
	GLOBAL_POWER_PIN,
	GLOBAL,
}

function isPowerPin(pin: SchPin): { isPower: boolean; isGlobal: boolean } {
	const isPower = pin.electricalType === ElectricalPinType.PT_POWER_IN
		|| pin.electricalType === ElectricalPinType.PT_POWER_OUT;
	// Real KiCad: IsGlobalPower()/IsLocalPower() key off the *symbol*
	// being a power symbol (libId under the `power:` library, or a
	// `#PWR`/`#FLG` reference) with a visible vs. hidden pin — "local"
	// power symbols are the rare case where a power pin isn't globally
	// merged by name. Not modeled yet (every model power symbol treated
	// as global), so this always returns isGlobal === isPower.
	return { isPower, isGlobal: isPower };
}

/** Port of `CONNECTION_SUBGRAPH::GetDriverPriority()`. */
export function getDriverPriority(driver: ConnectionOwner | null): DriverPriority {
	if (!driver) return DriverPriority.NONE;

	if (driver instanceof SchematicSheetPin) return DriverPriority.SHEET_PIN;
	if (driver instanceof SchHierLabel) return DriverPriority.HIER_LABEL;
	if (driver instanceof SchLabel) return DriverPriority.LOCAL_LABEL;
	if (driver instanceof SchGlobalLabel) return DriverPriority.GLOBAL;

	if (driver instanceof SchPin) {
		const { isPower, isGlobal } = isPowerPin(driver);
		if (isPower && isGlobal) return DriverPriority.GLOBAL_POWER_PIN;
		if (isPower) return DriverPriority.LOCAL_POWER_PIN;
		const owner = driver.parent;
		if (owner instanceof SchematicSymbol) {
			const ref = owner.getLibId();
			// `sym->GetExcludedFromBoard() || libSymbolRef.StartsWith('#')`
			// — real KiCad excludes power/flag symbols' own reference-field
			// text (e.g. "#PWR01") from ever being treated as a real pin
			// driver; approximated here via the reference prefix check
			// already used throughout this session's connectivity code.
			if (ref.startsWith('#') || owner.getReference().startsWith('#')) {
				return DriverPriority.NONE;
			}
		}
		return DriverPriority.PIN;
	}

	return DriverPriority.NONE;
}

/** Port of the free function `compareDrivers()` — the tie-break order
 *  used both when picking one subgraph's winning driver and (in the real
 *  orchestrator, not ported here) globally across a hierarchical pass. */
export function compareDrivers(
	a: ConnectionOwner, aConn: SchConnection, aName: string,
	b: ConnectionOwner, bConn: SchConnection, bName: string
): number {
	const pa = getDriverPriority(a);
	const pb = getDriverPriority(b);
	if (pa !== pb) return pa > pb ? -1 : 1;

	if (aConn.isBus() && bConn.isBus()) {
		const aInB = aConn.isSubsetOf(bConn);
		const bInA = bConn.isSubsetOf(aConn);
		if (bInA && !aInB) return -1;
		if (aInB && !bInA) return 1;
	}

	if (a instanceof SchPin && b instanceof SchPin) {
		const aGlobal = isPowerPin(a).isGlobal;
		const bGlobal = isPowerPin(b).isGlobal;
		if (aGlobal !== bGlobal) return aGlobal ? -1 : 1;

		const aLocal = isPowerPin(a).isPower && !aGlobal;
		const bLocal = isPowerPin(b).isPower && !bGlobal;
		if (aLocal !== bLocal) return aLocal ? -1 : 1;
	}

	// Real KiCad also breaks ties between two sheet pins by I/O shape
	// (output wins) — SchematicSheetPin doesn't model pin shape/direction
	// yet, so that tier is skipped here.

	const aLowQuality = aName.includes('-Pad');
	const bLowQuality = bName.includes('-Pad');
	if (aLowQuality !== bLowQuality) return aLowQuality ? 1 : -1;

	if (aName < bName) return -1;
	if (bName < aName) return 1;
	return 0;
}

/** Port of `SCH_PIN::GetDefaultNetName()`, scope-reduced per the file
 *  header. `pinName` is the library pin's name (may be empty/"~" for
 *  unnamed pins); `pinNumber` its pad number. */
export function getDefaultPinNetName(
	ref: string, isAnnotated: boolean, symbolUuid: string,
	pinName: string, pinNumber: string, forceNoConnect: boolean, isNc: boolean
): string {
	const unconnected = forceNoConnect || isNc;
	const base = unconnected ? 'unconnected-(' : 'Net-(';

	if (!isAnnotated) {
		return `${ base }${ symbolUuid }-Pad${ escapeNetName(pinNumber) })`;
	}
	if (pinName && pinName !== pinNumber) {
		const suffix = unconnected ? `-Pad${ escapeNetName(pinNumber) }` : '';
		return `${ base }${ ref }-${ escapeNetName(pinName) }${ suffix })`;
	}
	return `${ base }${ ref }-Pad${ escapeNetName(pinNumber) })`;
}

export class ConnectionSubgraph {
	dirty = false;
	absorbed = false;
	isBusMember = false;
	absorbedBy: ConnectionSubgraph | null = null;
	absorbedSubgraphs = new Set<ConnectionSubgraph>();
	code = -1;
	multipleDrivers = false;
	strongDriver = false;
	localDriver = false;

	drivers = new Set<ConnectionOwner>();
	/** Real KiCad: `std::set<SCH_ITEM*>` — every item in the subgraph, not
	 *  just the driver-capable ones (wires/junctions/bus-entries/no-connects
	 *  participate in the adjacency graph but can't drive a net name). */
	items = new Set<unknown>();
	/** Real KiCad: `SCH_ITEM*` (any item type, not just drivers) — a
	 *  no-connect flag isn't itself a `ConnectionOwner`. */
	noConnect: unknown = null;
	driver: ConnectionOwner | null = null;
	driverConnection: SchConnection | null = null;

	hierPins = new Set<SchematicSheetPin>();
	hierPorts = new Set<SchHierLabel>();
	hierParent: ConnectionSubgraph | null = null;
	hierChildren = new Set<ConnectionSubgraph>();

	/** Port of `m_bus_neighbors`/`m_bus_parents` — same-sheet links between a
	 *  BUS-driven subgraph and the plain-NET subgraph representing one of its
	 *  members (registered by `registerBusNeighbors()` in `ConnectionGraph.ts`,
	 *  not here — a subgraph can't discover its own same-sheet siblings by
	 *  itself). Keyed by the member `SchConnection` object from THIS
	 *  subgraph's own `driverConnection.getMembers()` (the bus side) for
	 *  `busNeighbors`, or from the PARENT bus subgraph's member for
	 *  `busParents` (the net side) — same asymmetric keying real KiCad uses. */
	busNeighbors = new Map<SchConnection, Set<ConnectionSubgraph>>();
	busParents = new Map<SchConnection, Set<ConnectionSubgraph>>();

	private driverNameCache = new Map<ConnectionOwner, string>();

	constructor(
		public readonly sheet: SchematicSheetPath,
		/** Per-item connection lookup — the single-sheet-instance stand-in
		 *  for real KiCad's per-item, per-sheet-path connection map (see
		 *  file header). Shared across every subgraph on the same sheet. */
		private readonly connections: Map<ConnectionOwner, SchConnection>
	) {}

	getConnection(item: ConnectionOwner): SchConnection | undefined {
		return this.connections.get(item);
	}

	/** Port of `CONNECTION_SUBGRAPH::AddItem()` — `item` is any connectable
	 *  item (wires/junctions/bus-entries/no-connects included), not just a
	 *  `ConnectionOwner`; only driver-capable ones ever have a connection
	 *  in `connections` or land in `drivers`. */
	addItem(item: unknown): void {
		this.items.add(item);
		const conn = this.connections.get(item as ConnectionOwner);
		if (conn?.isDriver()) this.drivers.add(item as ConnectionOwner);
		if (item instanceof SchematicSheetPin) this.hierPins.add(item);
		else if (item instanceof SchHierLabel) this.hierPorts.add(item);
	}

	/** Port of `CONNECTION_SUBGRAPH::Absorb()` — merges `other` (same
	 *  sheet) into this subgraph. */
	absorb(other: ConnectionSubgraph): void {
		for (const item of other.items) {
			const conn = this.connections.get(item as ConnectionOwner);
			conn?.setSubgraphCode(this.code);
			this.addItem(item);
		}
		this.absorbedSubgraphs.add(other);
		for (const s of other.absorbedSubgraphs) this.absorbedSubgraphs.add(s);
		this.multipleDrivers = this.multipleDrivers || other.multipleDrivers;

		const setAbsorbedBy = (child: ConnectionSubgraph): void => {
			child.absorbedBy = this;
			for (const sub of child.absorbedSubgraphs) setAbsorbedBy(sub);
		};
		other.absorbed = true;
		other.dirty = false;
		other.driver = null;
		other.driverConnection = null;
		setAbsorbedBy(other);
	}

	/** Port of `CONNECTION_SUBGRAPH::driverName()`, scope-reduced (see
	 *  file header — no text-variable expansion, simplified pin naming). */
	private driverName(item: ConnectionOwner): string {
		if (item instanceof SchPin) {
			const owner = item.parent;
			const symbol = owner instanceof SchematicSymbol ? owner : null;
			const ref = symbol?.getReference(this.sheet.pathAsString()) ?? '??';
			const annotated = !ref.trim().endsWith('?');
			const uuid = symbol?.uuid.asString() ?? item.uuid.asString();
			return getDefaultPinNetName(
				ref, annotated, uuid, item.name, item.number,
				this.noConnect !== null, item.electricalType === ElectricalPinType.PT_NC);
		}
		if (item instanceof SchLabel || item instanceof SchGlobalLabel || item instanceof SchHierLabel) {
			return escapeNetName((item as SchLabelBase).getName());
		}
		if (item instanceof SchematicSheetPin) {
			return escapeNetName(item.getText());
		}
		return '';
	}

	/** Port of `CONNECTION_SUBGRAPH::GetNameForDriver()` (cached). */
	getNameForDriver(item: ConnectionOwner): string {
		const cached = this.driverNameCache.get(item);
		if (cached !== undefined) return cached;
		const name = this.driverName(item);
		this.driverNameCache.set(item, name);
		return name;
	}

	/**
	 * Port of `CONNECTION_SUBGRAPH::ResolveDrivers()`. Determines which
	 * candidate driver (if any) sets this subgraph's net name, per real
	 * KiCad's priority-then-tiebreak ordering — NOT "whichever was found
	 * first", which is what the geometric-snap heuristic in
	 * `shared/kicad-layout/Connectivity.ts` currently does.
	 */
	resolveDrivers(): boolean {
		let highest = DriverPriority.INVALID;
		let candidates: ConnectionOwner[] = [];
		const strongDrivers = new Set<ConnectionOwner>();

		this.driver = null;

		for (const item of this.drivers) {
			const priority = getDriverPriority(item);

			if (priority === DriverPriority.PIN && item instanceof SchPin) {
				// Real KiCad: `!symbol->IsInNetlist()` (excluded-from-board /
				// power-symbol-graphics-only parts don't drive nets). Not
				// modeled on SchematicSymbol yet — skipped.
			}

			if (priority >= DriverPriority.HIER_LABEL) strongDrivers.add(item);

			if (priority > highest) {
				candidates = [item];
				highest = priority;
			}
			else if (candidates.length > 0 && priority === highest) {
				candidates.push(item);
			}
		}

		if (highest >= DriverPriority.HIER_LABEL) this.strongDriver = true;
		this.localDriver = highest < DriverPriority.GLOBAL_POWER_PIN;

		if (candidates.length > 0) {
			candidates.sort((a, b) => {
				const aConn = this.connections.get(a);
				const bConn = this.connections.get(b);
				if (!aConn || !bConn) return 0;
				return compareDrivers(a, aConn, this.getNameForDriver(a), b, bConn, this.getNameForDriver(b));
			});
			this.driver = candidates[0]!;
		}

		if (strongDrivers.size > 1) this.multipleDrivers = true;

		if (this.strongDriver) {
			this.drivers = strongDrivers;
		}

		if (this.driver) {
			let conn = this.connections.get(this.driver);
			if (!conn) {
				conn = new SchConnection(this.driver, this.sheet);
				this.connections.set(this.driver, conn);
			}
			conn.configureFromLabel(this.getNameForDriver(this.driver));
			conn.setDriver(this.driver);
			conn.clearDirty();
			this.driverConnection = conn;
		}
		else if (!this.isBusMember) {
			this.driverConnection = null;
		}

		return this.driver !== null;
	}

	/** Port of `CONNECTION_SUBGRAPH::GetNetName()`. */
	getNetName(): string {
		if (!this.driver || this.dirty) return '';
		const conn = this.connections.get(this.driver);
		return conn ? conn.name_() : '';
	}

	/** Port of `CONNECTION_SUBGRAPH::UpdateItemConnections()`. */
	updateItemConnections(): void {
		if (!this.driverConnection) return;
		for (const item of this.items) {
			let itemConn = this.connections.get(item as ConnectionOwner);
			if (!itemConn) {
				itemConn = new SchConnection(item, this.sheet);
				this.connections.set(item as ConnectionOwner, itemConn);
			}
			const busNetMismatch = (this.driverConnection.isBus() && itemConn.isNet())
				|| (this.driverConnection.isNet() && itemConn.isBus());
			if (busNetMismatch) continue;
			itemConn.clone(this.driverConnection);
			itemConn.clearDirty();
		}
	}
}
