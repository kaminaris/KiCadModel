/*
 * SCH_CONNECTION — direct port of eeschema/sch_connection.h/.cpp (KiCad's
 * actual net/bus connectivity descriptor, confirmed against the user's
 * local KiCad checkout at apps/kicad/eeschema/sch_connection.{h,cpp}).
 * Every graphical item that can drive or carry a net (symbol pins, labels,
 * sheet pins) gets one of these; CONNECTION_GRAPH (not yet ported) builds
 * and owns them during connectivity resolution.
 *
 * This is a foundational piece for a real KiCad connectivity port — see
 * apps/KiOnline/RipAndReplacePlan.md's Connectivity.ts entry for the
 * broader context (the currently-live `shared/kicad-layout/Connectivity.ts`
 * is a KiOnline-invented geometric-snap heuristic, not this). Deliberately
 * scoped to what's usable standalone before CONNECTION_GRAPH exists:
 * - Bus alias lookup takes an optional resolver interface instead of a
 *   hard CONNECTION_GRAPH dependency (real KiCad: `m_graph->GetBusAlias()`).
 * - IsDriver() dispatches on `instanceof` against this project's own
 *   model classes instead of SCH_ITEM's KICAD_T switch (SCH_PIN/SCH_LABEL/
 *   SCH_GLOBAL_LABEL/SCH_HIER_LABEL/SCH_SHEET_PIN/SCH_SHEET all map 1:1 to
 *   ported classes already).
 * - GetNetName() (which reads back through CONNECTION_GRAPH's own
 *   subgraph map) is omitted until that exists; callers needing the
 *   resolved net name will get it from CONNECTION_GRAPH directly once
 *   that's ported, same as real KiCad does.
 *
 * Copyright The KiCad Developers, see AUTHORS.txt for contributors.
 * GPL-2.0-or-later.
 */
import { SchematicSheetPath } from './SheetPath';
import { SchPin } from './SchPin';
import { SchLabel, SchGlobalLabel, SchHierLabel, SchLabelBase } from './SchLabel';
import { SchematicSheetPin } from './SchematicSheetPin';
import { SchematicSheet } from './SchematicSheet';
import { SchematicSymbol } from './SchematicSymbol';
import { ElectricalPinType } from './types';

export enum ConnectionType {
	NONE,
	NET,
	BUS,
	BUS_GROUP,
}

/** Anything that can own a SCH_CONNECTION (mirrors real KiCad's `SCH_ITEM*`
 *  parent — a symbol pin, a label of any kind, or a sheet pin). */
export type ConnectionOwner = SchPin | SchLabelBase | SchematicSheetPin | SchematicSheet;

export interface BusAliasResolver {
	/** Real KiCad: `CONNECTION_GRAPH::GetBusAlias()` — resolves a bus alias
	 *  name (e.g. from a project-wide bus alias definition) to its member
	 *  net names. Not yet backed by anything (CONNECTION_GRAPH isn't
	 *  ported), so `ConfigureFromLabel` treats an unresolved alias name as
	 *  an ordinary bus group member instead of expanding it — same
	 *  fallback shape as a resolver that always returns undefined. */
	getBusAlias(name: string): { members: string[] } | undefined;
}

const isSuperSubOverbar = (c: string): boolean => c === '_' || c === '^' || c === '~';

const isEscaped = (str: string, pos: number): boolean => {
	if (pos === 0) return false;
	let backslashCount = 0;
	let p = pos;
	while (p > 0 && str[p - 1] === '\\') {
		backslashCount++;
		p--;
	}
	return (backslashCount % 2) === 1;
};

/** Narrow, netname-context-only port of real KiCad's general-purpose
 *  `EscapeString(aSource, CTX_NETNAME)` (common/string_utils.cpp) — the
 *  only escape context this connectivity code path ever uses. The full
 *  function also handles CTX_LIBID/CTX_IPC/etc., irrelevant here. */
export function escapeNetName(source: string): string {
	let out = '';
	for (const c of source) {
		if (c === '/') out += '{slash}';
		else if (c === '\n' || c === '\r') continue;
		else out += c;
	}
	return out;
}

/** Narrow port of `UnescapeString()` covering just the `{slash}` token
 *  CTX_NETNAME actually produces — real KiCad's version is a general
 *  `{token}` -> character table shared across every escape context. */
export function unescapeNetName(source: string): string {
	if (source.length <= 2) return source;
	let out = '';
	for (let i = 0; i < source.length; i++) {
		const ch = source[i];
		if (ch === '{') {
			const close = source.indexOf('}', i + 1);
			if (close < 0) {
				out += ch;
				continue;
			}
			const token = source.slice(i + 1, close);
			if (token === 'slash') {
				out += '/';
				i = close;
				continue;
			}
			out += ch;
			continue;
		}
		out += ch;
	}
	return out;
}

/**
 * Direct port of `NET_SETTINGS::ParseBusVector` (common/project/
 * net_settings.cpp) — parses `PREFIX[M..N]` (optionally with `^{}`/`_{}`/
 * `~{}` formatting markers wrapping either the prefix or the range) into
 * a prefix + ordered member name list (`PREFIX0`, `PREFIX1`, ...).
 */
export function parseBusVector(bus: string, out?: { name?: string; members?: string[] }): boolean {
	const isDigit = (c: string) => c >= '0' && c <= '9';
	const busLen = bus.length;
	let i = 0;
	let prefix = '';
	let suffix = '';
	let tmp = '';
	let begin = 0;
	let end = 0;
	let braceNesting = 0;
	let fmtWrapsName = false;
	let inQuotes = false;

	for (; i < busLen; i++) {
		const c = bus[i]!;
		if (c === '"' && !isEscaped(bus, i)) {
			inQuotes = !inQuotes;
			continue;
		}
		if (inQuotes) {
			if (c === '\\' && i + 1 < busLen) {
				prefix += bus[++i];
			}
			else {
				prefix += c;
			}
			continue;
		}
		if (c === '{') {
			if (i > 0 && isSuperSubOverbar(bus[i - 1]!)) {
				braceNesting++;
				prefix += '{';
				continue;
			}
			return false;
		}
		else if (c === '}') {
			braceNesting--;
			prefix += '}';
			continue;
		}
		if (c === '\\' && i + 1 < busLen && bus[i + 1] === ' ') {
			prefix += bus[++i];
			continue;
		}
		if (c === ' ' || c === ']') {
			return false;
		}
		if (c === '[') {
			if (braceNesting > 0) {
				const fmtStart = prefix.lastIndexOf('{');
				if (fmtStart >= 0 && fmtStart > 0 && isSuperSubOverbar(prefix[fmtStart - 1]!)) {
					if (fmtStart === prefix.length - 1) {
						prefix = prefix.slice(0, fmtStart - 1);
					}
					else {
						fmtWrapsName = true;
					}
				}
			}
			break;
		}
		prefix += c;
	}

	i++; // '['
	if (i >= busLen) return false;

	for (; i < busLen; i++) {
		if (bus[i] === '.' && i + 1 < busLen && bus[i + 1] === '.') {
			begin = parseInt(tmp, 10) || 0;
			i += 2;
			break;
		}
		if (!isDigit(bus[i]!)) return false;
		tmp += bus[i];
	}

	tmp = '';
	if (i >= busLen) return false;

	for (; i < busLen; i++) {
		if (bus[i] === ']') {
			end = parseInt(tmp, 10) || 0;
			i++;
			break;
		}
		if (!isDigit(bus[i]!)) return false;
		tmp += bus[i];
	}

	for (; i < busLen; i++) {
		const c = bus[i]!;
		if (c === '}') {
			braceNesting--;
			if (fmtWrapsName) suffix += c;
		}
		else if (c === '+' || c === '-' || c === 'P' || c === 'N') {
			suffix += c;
		}
		else {
			return false;
		}
	}

	if (braceNesting !== 0) return false;
	if (begin === end) return false;
	if (begin > end) { const t = begin; begin = end; end = t; }

	if (out) {
		out.name = prefix;
		if (out.members !== undefined || 'members' in out) {
			out.members = [];
			for (let idx = begin; idx <= end; idx++) {
				out.members.push(`${ prefix }${ idx }${ suffix }`);
			}
		}
	}
	return true;
}

/**
 * Direct port of `NET_SETTINGS::ParseBusGroup` — parses `[PREFIX]{A B C}`
 * (space/comma-separated members, quoted or backslash-escaped spaces
 * allowed inside a member name) into a prefix + member name list.
 */
export function parseBusGroup(group: string, out?: { name?: string; members?: string[] }): boolean {
	const groupLen = group.length;
	let i = 0;
	let prefix = '';
	let tmp = '';
	let braceNesting = 0;
	let inQuotes = false;

	const escapeSpacesForBus = (member: string): string => {
		let escaped = '';
		for (const c of member) escaped += c === ' ' ? '\\ ' : c;
		return escaped;
	};

	for (; i < groupLen; i++) {
		const c = group[i]!;
		if (c === '"' && !isEscaped(group, i)) {
			inQuotes = !inQuotes;
			continue;
		}
		if (inQuotes) {
			if (c === '\\' && i + 1 < groupLen) {
				prefix += group[++i];
			}
			else {
				prefix += c;
			}
			continue;
		}
		if (c === '{') {
			if (i > 0 && isSuperSubOverbar(group[i - 1]!)) {
				braceNesting++;
				prefix += '{';
				continue;
			}
			break;
		}
		else if (c === '}') {
			braceNesting--;
			prefix += '}';
			continue;
		}
		if (c === '\\' && i + 1 < groupLen && group[i + 1] === ' ') {
			prefix += group[++i];
			continue;
		}
		if (c === ' ' || c === '[' || c === ']') {
			return false;
		}
		prefix += c;
	}

	if (braceNesting !== 0) return false;
	if (out) out.name = prefix;

	i++; // '{'
	if (i >= groupLen) return false;

	inQuotes = false;
	const members: string[] = [];

	for (; i < groupLen; i++) {
		const c = group[i]!;
		if (c === '"' && !isEscaped(group, i)) {
			inQuotes = !inQuotes;
			continue;
		}
		if (inQuotes) {
			if (c === '\\' && i + 1 < groupLen) {
				tmp += group[++i];
			}
			else {
				tmp += c;
			}
			continue;
		}
		if (c === '{') {
			if (i > 0 && isSuperSubOverbar(group[i - 1]!)) {
				braceNesting++;
				tmp += '{';
				continue;
			}
			return false;
		}
		else if (c === '}') {
			if (braceNesting) {
				braceNesting--;
				tmp += '}';
				continue;
			}
			if (tmp !== '') {
				members.push(escapeNetName(escapeSpacesForBus(tmp)));
			}
			if (out) out.members = members;
			return true;
		}
		if (c === '\\' && i + 1 < groupLen && group[i + 1] === ' ') {
			tmp += group[++i];
			continue;
		}
		if (c === ' ' || c === ',') {
			if (tmp !== '') {
				members.push(escapeNetName(escapeSpacesForBus(tmp)));
			}
			tmp = '';
			continue;
		}
		tmp += c;
	}
	return false;
}

/**
 * A symbol pin/label/sheet-pin's logical connection to a net or bus.
 * Direct port of SCH_CONNECTION (see file header for scope notes).
 */
export class SchConnection {
	private dirty = true;
	private sheet: SchematicSheetPath;
	private localSheet: SchematicSheetPath;
	/** Real KiCad: `SCH_ITEM* m_parent` — any connectable item, not just a
	 *  driver-capable `ConnectionOwner` (wires/junctions/bus-entries/
	 *  no-connects get a `SchConnection` too, just never a driving one). */
	private parent: unknown;
	private lastDriver: ConnectionOwner | null = null;
	private driver: ConnectionOwner | null = null;
	private type: ConnectionType = ConnectionType.NONE;

	private name = '';
	private cachedName = '';
	private cachedNameWithPath = '';
	private localName = '';
	private prefix = '';
	private localPrefix = '';
	private busPrefix = '';
	private suffix = '';

	private netCode = 0;
	private busCode = 0;
	private subgraphCode = 0;

	private vectorIndex = 0;
	private vectorStart = 0;
	private vectorEnd = 0;
	private vectorPrefix = '';

	private members: SchConnection[] = [];

	constructor(
		parent: unknown = null,
		sheet: SchematicSheetPath = new SchematicSheetPath(),
		private busAliasResolver: BusAliasResolver | null = null
	) {
		this.parent = parent;
		this.sheet = sheet.clone();
		this.localSheet = sheet.clone();
		this.reset();
	}

	setBusAliasResolver(resolver: BusAliasResolver | null): void { this.busAliasResolver = resolver; }

	equals(other: SchConnection): boolean {
		return other.driver === this.driver && other.type === this.type
			&& other.name === this.name && other.sheet.equals(this.sheet);
	}

	getParent(): unknown { return this.parent; }

	getDriver(): ConnectionOwner | null { return this.driver; }
	setDriver(item: ConnectionOwner | null): void {
		this.driver = item;
		this.recacheName();
		for (const m of this.members) m.setDriver(item);
	}

	getSheet(): SchematicSheetPath { return this.sheet; }
	setSheet(sheet: SchematicSheetPath): void {
		this.sheet = sheet.clone();
		this.localSheet = sheet.clone();
		this.recacheName();
		for (const m of this.members) m.setSheet(sheet);
	}

	getLocalSheet(): SchematicSheetPath { return this.localSheet; }

	/** Port of `SCH_CONNECTION::IsDriver()` — dispatches on the owning
	 *  item's own class instead of a KICAD_T switch (see file header). */
	isDriver(): boolean {
		const p = this.parent;
		if (!p) return false;
		if (p instanceof SchLabel || p instanceof SchGlobalLabel || p instanceof SchHierLabel
			|| p instanceof SchematicSheetPin || p instanceof SchematicSheet) {
			return true;
		}
		if (p instanceof SchPin) {
			const isPower = p.electricalType === ElectricalPinType.PT_POWER_IN
				|| p.electricalType === ElectricalPinType.PT_POWER_OUT;
			if (isPower) return true;
			const owner = p.parent;
			if (owner instanceof SchematicSymbol) {
				// SCH_SYMBOL::IsAnnotated() — a reference ending in "?" (the
				// default before annotation) means unassigned.
				return !/\?\s*$/.test(owner.getReference(this.sheet.pathAsString()));
			}
			return true;
		}
		return false;
	}

	isBus(): boolean { return this.type === ConnectionType.BUS || this.type === ConnectionType.BUS_GROUP; }
	isNet(): boolean { return this.type === ConnectionType.NET; }
	isUnconnected(): boolean { return this.type === ConnectionType.NONE; }

	isDirty(): boolean { return this.dirty; }
	setDirty(): void { this.dirty = true; }
	clearDirty(): void { this.dirty = false; }

	hasDriverChanged(): boolean { return this.driver !== this.lastDriver; }
	clearDriverChanged(): void { this.lastDriver = this.driver; }

	/** `aIgnoreSheet=false` (the default) matches real KiCad's `Name()`. */
	name_(ignoreSheet = false): string {
		return ignoreSheet ? this.cachedName : this.cachedNameWithPath;
	}

	getLocalName(): string { return this.localName; }
	getFullLocalName(): string { return this.localPrefix + this.localName + this.suffix; }

	setName(name: string): void {
		this.name = name;
		this.recacheName();
	}

	getPrefix(): string { return this.prefix; }
	setPrefix(prefix: string): void {
		this.prefix = prefix;
		this.recacheName();
		for (const m of this.members) m.setPrefix(prefix);
	}

	getBusPrefix(): string { return this.busPrefix; }
	getSuffix(): string { return this.suffix; }
	setSuffix(suffix: string): void {
		this.suffix = suffix;
		this.recacheName();
	}

	getType(): ConnectionType { return this.type; }
	setType(type: ConnectionType): void {
		this.type = type;
		this.recacheName();
	}

	getNetCode(): number { return this.netCode; }
	setNetCode(code: number): void { this.netCode = code; }
	getBusCode(): number { return this.busCode; }
	setBusCode(code: number): void { this.busCode = code; }
	getSubgraphCode(): number { return this.subgraphCode; }
	setSubgraphCode(code: number): void { this.subgraphCode = code; }

	getVectorStart(): number { return this.vectorStart; }
	getVectorEnd(): number { return this.vectorEnd; }
	getVectorIndex(): number { return this.vectorIndex; }
	getVectorPrefix(): string { return this.vectorPrefix; }

	getMembers(): readonly SchConnection[] { return this.members; }

	/** Port of `SCH_CONNECTION::AllMembers()` — flattens one level of
	 *  nested bus-vector members inside a bus group. */
	getAllMembers(): SchConnection[] {
		const ret = [...this.members];
		for (const m of this.members) {
			if (m.isBus()) ret.push(...m.members);
		}
		return ret;
	}

	/** Port of `SCH_CONNECTION::ConfigureFromLabel()`. */
	configureFromLabel(label: string): void {
		this.members = [];
		this.name = label;
		this.localName = label;
		this.localPrefix = this.prefix;

		const unescaped = unescapeNetName(label);
		const vec: { name?: string; members?: string[] } = { members: [] };
		const grp: { name?: string; members?: string[] } = { members: [] };

		if (parseBusVector(unescaped, vec)) {
			this.type = ConnectionType.BUS;
			this.vectorPrefix = vec.name ?? '';
			let idx = 0;
			for (const vectorMember of vec.members ?? []) {
				const member = new SchConnection(this.parent, this.sheet, this.busAliasResolver);
				member.type = ConnectionType.NET;
				member.prefix = this.prefix;
				member.localName = vectorMember;
				member.localPrefix = this.prefix;
				member.vectorIndex = idx++;
				member.setName(vectorMember);
				this.members.push(member);
			}
		}
		else if (parseBusGroup(unescaped, grp)) {
			this.type = ConnectionType.BUS_GROUP;
			this.busPrefix = grp.name ?? '';
			let namePrefix = this.busPrefix;
			if (namePrefix !== '') namePrefix += '.';

			for (const groupMember of grp.members ?? []) {
				const alias = this.busAliasResolver?.getBusAlias(groupMember);
				if (alias) {
					for (const aliasMember of alias.members) {
						const member = new SchConnection(this.parent, this.sheet, this.busAliasResolver);
						member.setPrefix(namePrefix);
						member.configureFromLabel(escapeNetName(aliasMember));
						this.members.push(member);
					}
				}
				else {
					const member = new SchConnection(this.parent, this.sheet, this.busAliasResolver);
					member.setPrefix(namePrefix);
					member.configureFromLabel(groupMember);
					this.members.push(member);
				}
			}
		}
		else {
			this.type = ConnectionType.NET;
		}

		this.recacheName();
	}

	reset(): void {
		this.type = ConnectionType.NONE;
		this.name = '';
		this.localName = '';
		this.localPrefix = '';
		this.cachedName = '';
		this.cachedNameWithPath = '';
		this.prefix = '';
		this.busPrefix = '';
		this.suffix = '';
		this.lastDriver = this.driver;
		this.driver = null;
		this.members = [];
		this.dirty = true;
		this.netCode = 0;
		this.busCode = 0;
		this.subgraphCode = 0;
		this.vectorStart = 0;
		this.vectorEnd = 0;
		this.vectorIndex = 0;
		this.vectorPrefix = '';
	}

	/** Port of `SCH_CONNECTION::Clone()`. */
	clone(other: SchConnection): void {
		this.busAliasResolver = other.busAliasResolver;
		this.driver = other.driver;
		this.sheet = other.sheet.clone();
		this.name = other.name;

		const origType = this.type;
		this.type = other.type;

		if (this.localName === '') {
			this.localName = other.localName;
			this.localPrefix = other.prefix;
		}

		this.prefix = other.prefix;
		this.suffix = other.suffix;
		this.netCode = other.netCode;
		this.busCode = other.busCode;
		this.vectorStart = other.vectorStart;
		this.vectorEnd = other.vectorEnd;
		this.vectorPrefix = other.vectorPrefix;

		const otherMembers = other.members;
		const cloneMember = (src: SchConnection): SchConnection => {
			const copy = new SchConnection(this.parent, this.sheet, this.busAliasResolver);
			copy.clone(src);
			copy.vectorIndex = src.vectorIndex;
			return copy;
		};

		if (origType === ConnectionType.BUS && other.type === ConnectionType.BUS) {
			if (this.members.length === 0) {
				this.members = otherMembers.map(cloneMember);
			}
			else {
				const limit = Math.min(this.members.length, otherMembers.length);
				for (let i = 0; i < limit; i++) this.members[i]!.clone(otherMembers[i]!);
			}
		}
		else if (origType === ConnectionType.BUS_GROUP && other.type === ConnectionType.BUS_GROUP) {
			if (this.members.length === 0) {
				this.members = otherMembers.map(cloneMember);
			}
			else {
				for (const member of this.members) {
					const match = otherMembers.find(m => m.localName === member.localName);
					if (match) member.clone(match);
				}
			}
		}
		else if (other.isBus()) {
			this.members = otherMembers.map(cloneMember);
		}

		this.type = other.type;
		this.recacheName();
	}

	/** Port of `SCH_CONNECTION::recacheName()`. */
	private recacheName(): void {
		this.cachedName = this.name === '' ? '<NO NET>' : `${ this.prefix }${ this.name }${ this.suffix }`;

		let prependPath = !(!this.parent || this.type === ConnectionType.NONE);

		if (this.driver instanceof SchGlobalLabel) {
			prependPath = false;
		}
		else if (this.driver instanceof SchPin) {
			// Normal pins and global power pins don't need a path; local
			// power pins do. No "local power" concept ported yet (real
			// KiCad: SCH_PIN::IsLocalPower(), tied to per-sheet power
			// symbol scoping) — defaults to the common case.
			prependPath = false;
		}

		this.cachedNameWithPath = prependPath
			? `${ this.sheet.pathHumanReadable() }${ this.cachedName }`
			: this.cachedName;
	}

	/** Port of `SCH_CONNECTION::IsBusLabel()`. */
	static isBusLabel(label: string): boolean {
		const unescaped = unescapeNetName(label);
		return parseBusVector(unescaped) || parseBusGroup(unescaped);
	}

	/** Port of `SCH_CONNECTION::MightBeBusLabel()` — cheap heuristic. */
	static mightBeBusLabel(label: string): boolean {
		const l = unescapeNetName(label);
		return l.includes('[') || l.includes('{');
	}

	/** Port of `SCH_CONNECTION::IsSubsetOf()`. */
	isSubsetOf(other: SchConnection): boolean {
		if (!other.isBus()) return false;
		if (!this.isBus()) {
			return other.members.some(m => m.getFullLocalName() === this.getFullLocalName());
		}
		return this.members.every(member =>
			other.members.some(om => om.getFullLocalName() === member.getFullLocalName()));
	}

	/** Port of `SCH_CONNECTION::IsMemberOfBus()`. */
	isMemberOfBus(other: SchConnection): boolean {
		if (!other.isBus()) return false;
		const me = this.name_(true);
		return other.members.some(m => m.name_(true) === me);
	}
}
