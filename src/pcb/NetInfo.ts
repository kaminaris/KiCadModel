/**
 * NetInfo — TS port of KiCad's NETINFO_ITEM + NETINFO_LIST (pcbnew/netinfo.h).
 *
 * The board keeps net code 0/1 reserved: 0 = no net / UNCONNECTED,
 * 1 = default (KiCad's NetNameOrEmpty default net). NETINFO_LIST is keyed by
 * net code (index into a sparse array) and by net name.
 */
import { BoardItem } from './BoardItem';
import { KicadT, PcbLayerId } from '../core/types';
import { KicadUuid } from '../core/KicadUuid';
import { NetClass } from './NetClass';
import { Vec2i } from '../core/Vec2i';
import { EdaItem } from '../core/EdaItem';

export class NetInfoItem extends BoardItem {
	readonly netCode: number;
	netName: string;
	shortNetName: string;
	netClass: NetClass | null = null;
	/** A net can name a "link" to another net (KiCad's NETINFO_ITEM m_link). */
	link: number | null = null;

	constructor(netCode: number, netName: string, parent: EdaItem | null = null, uuid?: KicadUuid) {
		super(KicadT.PCB_NETINFO_T, parent, PcbLayerId.UNDEFINED, uuid);
		this.netCode = netCode;
		this.netName = netName;
		this.shortNetName = netName;
	}

	getNetCode(): number {
		return this.netCode;
	}
	getNetname(): string {
		return this.netName;
	}
	getShortNetname(): string {
		return this.shortNetName;
	}

	clone(): NetInfoItem {
		return new NetInfoItem(this.netCode, this.netName, this.parent, this.uuid);
	}

	move(_v: Vec2i): void {
		// nets have no geometry
	}
	flip(_m: Vec2i, _l: boolean): void {
		// no geometry
	}
}

/** Reserved codes (KiCad netinfo): code 0 = unconnected, 1 = "" (default). */
export const NETINFO_UNCONNECTED = 0;
export const NETINFO_DEFAULT = 1;

export class NetInfoList {
	private nets: Map<number, NetInfoItem>;
	private byNameIndex: Map<string, NetInfoItem>;

	constructor() {
		this.nets = new Map();
		this.byNameIndex = new Map();
	}

	/** Get a net by code; null if absent (KiCad GetNetItem(int)). */
	getNetByCode(netCode: number): NetInfoItem | null {
		return this.nets.get(netCode) ?? null;
	}

	/** Get a net by name; null if absent (KiCad GetNetItem(name)). */
	getNetByName(netName: string): NetInfoItem | null {
		// KiCad matches the "short" name in the name map; also try exact.
		return this.byNameIndex.get(netName) ?? null;
	}

	appendNet(net: NetInfoItem): void {
		this.nets.set(net.netCode, net);
		this.byNameIndex.set(net.netName, net);
		if (net.netName !== net.shortNetName) this.byNameIndex.set(net.shortNetName, net);
	}

	removeNet(net: NetInfoItem): void {
		this.nets.delete(net.netCode);
		// Best-effort removal from name index.
		this.byNameIndex.delete(net.netName);
	}

	removeAll(): void {
		this.nets.clear();
		this.byNameIndex.clear();
	}

	getItemCount(): number {
		return this.nets.size;
	}

	hasNet(netCode: number): boolean {
		return this.nets.has(netCode);
	}

	/** Ordered list by net code. */
	all(): NetInfoItem[] {
		return [...this.nets.values()].sort((a, b) => a.netCode - b.netCode);
	}

	dirty = false; // KiCad's NETINFO_LIST dirty flag
}
