/**
 * Board — TS port of KiCad's BOARD (pcbnew/board.h). The top-level PCB
 * container: owns footprints, tracks, zones, drawings, and the net list +
 * design settings, and keeps a uuid→item index.
 */
import { BoardItem } from './BoardItem';
import { Footprint } from './Footprint';
import { Track, Via } from './Track';
import { Zone } from './Zone';
import { FpGraphic } from './FpGraphic';
import { NetInfoItem, NetInfoList } from './NetInfo';
import { BoardDesignSettings } from './BoardDesignSettings';
import { EdaItem } from '../core/EdaItem';
import { KicadUuid } from '../core/KicadUuid';
import { KicadT, PcbLayerId } from '../core/types';
import { Box2i } from '../core/Box2i';
import { Vec2i } from '../core/Vec2i';
import { LayerSet } from './LayerSet';

/** A board-level graphic item (gr_line/gr_rect/gr_circle/gr_arc/gr_poly/gr_text). */
export type BoardGraphic = { layer: PcbLayerId; shape?: unknown; } | FpGraphic;

export interface BoardPageInfo {
	paper: string;
	width: number;
	height: number;
}

export class Board extends BoardItem {
	// KiCad's typed containers (BOARD::m_footprints / m_tracks / m_zones / ...).
	footprints: Footprint[] = [];
	tracks: Track[] = [];
	vias: Via[] = [];
	zones: Zone[] = [];
	drawings: BoardGraphic[] = [];
	groups: EdaItem[] = [];
	markers: EdaItem[] = [];
	/** net info list (code + name indexed). */
	netInfo: NetInfoList = new NetInfoList();
	designSettings: BoardDesignSettings = new BoardDesignSettings();
	/** uuid → item index (KiCad's m_itemByIdCache). */
	itemById: Map<string, EdaItem> = new Map();
	paper: BoardPageInfo = { paper: 'A4', width: 0, height: 0 };
	fileName = '';
	/** generation tag (KiCad's m_generator). */
	generator = '';
	/** Source S-expression version, used by version-sensitive image scaling. */
	fileVersion = 0;
	/** modification counter (KiCad's m_timeStamp). */
	modCounter = 0;
	/** true when the board has any intentionally-kept zone islands etc. */

	constructor(uuid?: KicadUuid, parent: EdaItem | null = null) {
		super(KicadT.PCB_T, parent, PcbLayerId.F_Cu, uuid);
	}

	// --- addition / removal -----------------------------------------------
	add(editable: EdaItem): void {
		if (editable instanceof Footprint) {
			this.footprints.push(editable);
			this.indexItem(editable);
			for (const p of editable.pads) this.indexItem(p);
		}
		else if (editable instanceof Via) {
			this.vias.push(editable);
			this.indexItem(editable);
		}
		else if (editable instanceof Track) {
			this.tracks.push(editable);
			this.indexItem(editable);
		}
		else if (editable instanceof Zone) {
			this.zones.push(editable);
			this.indexItem(editable);
		}
		else if (editable instanceof NetInfoItem) {
			// Real KiCad: BOARD::Add(NETINFO_ITEM*) goes to m_NetInfo, not the
			// generic drawing/item list — previously unreached (nets were only
			// ever built by BoardBuilder calling `netInfo.appendNet()` directly,
			// never through `Board.add()`/`BOARD_COMMIT`).
			this.netInfo.appendNet(editable);
			this.indexItem(editable);
		}
		else {
			// Generic EdaItem (marker/group/table/etc.) — keep in drawings
			// container and index it.
			this.drawings.push(editable as unknown as BoardGraphic);
			this.indexItem(editable);
		}
		this.modCounter++;
	}

	/** index an item (and resolve its pending net code). */
	indexItem(item: EdaItem): void {
		this.itemById.set(item.uuid.asString(), item);
		const connected = (item as unknown as { resolveNet?: (b: { getNetByCode(c: number): NetInfoItem | null }) => void });
		connected.resolveNet?.(this.netInfo);
	}

	unindexItem(item: EdaItem): void {
		this.itemById.delete(item.uuid.asString());
	}

	remove(item: EdaItem): void {
		const fpIdx = this.footprints.indexOf(item as Footprint);
		if (fpIdx >= 0) {
			this.footprints.splice(fpIdx, 1);
			this.unindexItem(item);
			return;
		}
		const trIdx = this.tracks.indexOf(item as Track);
		if (trIdx >= 0) { this.tracks.splice(trIdx, 1); this.unindexItem(item); return; }
		const viIdx = this.vias.indexOf(item as Via);
		if (viIdx >= 0) { this.vias.splice(viIdx, 1); this.unindexItem(item); return; }
		const zoIdx = this.zones.indexOf(item as Zone);
		if (zoIdx >= 0) { this.zones.splice(zoIdx, 1); this.unindexItem(item); return; }
		if (item instanceof NetInfoItem) { this.netInfo.removeNet(item); this.unindexItem(item); return; }
		const drawingIdx = this.drawings.indexOf(item as unknown as BoardGraphic);
		if (drawingIdx >= 0) { this.drawings.splice(drawingIdx, 1); this.unindexItem(item); return; }
		const groupIdx = this.groups.indexOf(item);
		if (groupIdx >= 0) { this.groups.splice(groupIdx, 1); this.unindexItem(item); return; }
		const markerIdx = this.markers.indexOf(item);
		if (markerIdx >= 0) { this.markers.splice(markerIdx, 1); this.unindexItem(item); return; }
		this.modCounter++;
	}

	// --- getters ------------------------------------------------------------
	getFootprints(): Footprint[] {
		return this.footprints;
	}

	/** All pads across every footprint (KiCad's BOARD::GetPads()). */
	getPads(): Footprint['pads'][number][] {
		const out: Footprint['pads'][number][] = [];
		for (const fp of this.footprints) out.push(...fp.pads);
		return out;
	}

	getTracks(): Track[] {
		return this.tracks;
	}

	getVias(): Via[] {
		return this.vias;
	}

	getZones(): Zone[] {
		return this.zones;
	}

	getCopperLayerCount(): number {
		return this.designSettings.copperLayerCount;
	}

	copperLayers(): PcbLayerId[] {
		return this.designSettings.copperLayers();
	}

	getBoundingBox(): Box2i {
		const box = new Box2i();
		for (const fp of this.footprints) box.merge(fp.getBoundingBox(false));
		for (const t of this.tracks) box.merge(t.getBoundingBox());
		for (const v of this.vias) box.merge(v.getBoundingBox());
		for (const z of this.zones) box.merge(z.getBoundingBox());
		return box;
	}

	/** The board edge.cuts outline (KiCad's board "outlines", simplified). */

	move(v: Vec2i): void {
		for (const fp of this.footprints) fp.move(v);
		for (const t of this.tracks) t.move(v);
		for (const via of this.vias) via.move(v);
		for (const z of this.zones) z.move(v);
	}

	flip(_m: Vec2i, _l: boolean): void {
		// boards aren't flipped as a whole
	}

	clone(): Board {
		const b = new Board(this.uuid);
		b.fileName = this.fileName;
		b.generator = this.generator;
		b.paper = { ...this.paper };
		b.footprints = this.footprints.map(f => { const c = f.clone(); c.parent = b; return c; });
		b.tracks = this.tracks.map(t => { const c = t.clone(); c.parent = b; return c; });
		b.vias = this.vias.map(v => { const c = v.clone(); c.parent = b; return c; });
		b.zones = this.zones.map(z => { const c = z.clone(); c.parent = b; return c; });
		b.designSettings = new BoardDesignSettings();
		b.designSettings.layers = new Map(this.designSettings.layers);
		b.designSettings.copperLayerCount = this.designSettings.copperLayerCount;
		// rebuild net list (clone net items by code/name)
		for (const net of this.netInfo.all()) {
			b.netInfo.appendNet(new NetInfoItem(net.netCode, net.netName, b, net.uuid));
		}
		// Rebind nets on cloned connected items.
		for (const connected of [...b.footprints.flatMap(f => f.pads)]) connected.resolveNet(b.netInfo);
		for (const t of [...b.tracks, ...b.vias]) t.resolveNet(b.netInfo);
		for (const z of b.zones) z.resolveNet(b.netInfo);
		b.rebuildIndex();
		return b;
	}

	rebuildIndex(): void {
		this.itemById.clear();
		for (const c of this.children()) {
			if (c instanceof EdaItem && c.uuid) this.indexItem(c);
		}
	}

	/** Iterate every EdaItem the board owns (KiCad's collectOwnedItems).
	 *  Plain-data drawings (FpGraphic) are NOT EdaItems and are excluded. */
	children(): EdaItem[] {
		const out: EdaItem[] = [];
		for (const fp of this.footprints) {
			out.push(fp);
			for (const p of fp.pads) out.push(p);
		}
		for (const t of this.tracks) out.push(t);
		for (const v of this.vias) out.push(v);
		for (const z of this.zones) out.push(z);
		for (const g of this.drawings) if (g instanceof EdaItem) out.push(g);
		for (const g of this.groups) if (g instanceof EdaItem) out.push(g);
		return out;
	}

	getNetInfo(): NetInfoList {
		return this.netInfo;
	}
}
