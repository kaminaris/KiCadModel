/**
 * BoardBuilder — TS port of the load side of pcbnew/pcb_io_kicad_sexpr.cpp.
 * Walks a kicad-io KicadElement AST (the S-expr parse tree) and produces a
 * Board. All on-disk mm values are converted to IU (pcbIUScale) here, so the
 * model never sees mm.
 *
 * The builder uses kicad-io's typed accessors (getOrigin/getSize/getDrill/
 * getStartEnd/getWidth/getNetId/getNetName, pad.number/shape, etc.) and the
 * parser's node tree (child axis for at/size/drill/layers/uuid) — mirroring
 * how pcb_io_kicad_sexpr drives the item constructors.
 */
import { Board } from './Board';
import { Footprint, FpField } from './Footprint';
import type { FpGraphic } from './FpGraphic';
import { Pad } from './Pad';
import { Padstack, PAD_SHAPE, PAD_ATTRIB, PAD_DRILL_SHAPE, ZONE_CONNECTION } from './Padstack';
import { Track, Via } from './Track';
import { Zone, ZONE_FILL_MODE, ZONE_ISLAND_REMOVAL_MODE } from './Zone';
import { LayerSet } from './LayerSet';
import { NetInfoItem } from './NetInfo';
import { BoardDesignSettings, LAYER_T } from './BoardDesignSettings';
import { BoardShape, BoardShapeType, BoardFillMode } from './BoardShape';
import { BoardText } from './BoardText';
import { BoardTextBox } from './BoardTextBox';
import { BoardDimension, BoardDimensionType, BoardDimensionFormat } from './BoardDimension';
import { Vec2i } from '../core/Vec2i';
import { KicadUuid } from '../core/KicadUuid';
import { PcbLayerId } from '../core/types';
import { pcbIuScale, mmToIU } from '../core/IuScale';
import { EdaItem } from '../core/EdaItem';
import type { KicadElement } from '@kicad-io/KicadElement';

/** Layer-name → layer-id map (KiCad's layer name tokens). */
const LAYER_NAME_TO_ID: Record<string, PcbLayerId> = {
	'F.Cu': PcbLayerId.F_Cu, 'B.Cu': PcbLayerId.B_Cu,
	'In1.Cu': PcbLayerId.In1_Cu, 'In2.Cu': PcbLayerId.In2_Cu, 'In3.Cu': PcbLayerId.In3_Cu, 'In4.Cu': PcbLayerId.In4_Cu,
	'In5.Cu': PcbLayerId.In5_Cu, 'In6.Cu': PcbLayerId.In6_Cu, 'In7.Cu': PcbLayerId.In7_Cu, 'In8.Cu': PcbLayerId.In8_Cu,
	'In9.Cu': PcbLayerId.In9_Cu, 'In10.Cu': PcbLayerId.In10_Cu,
	'F.Mask': PcbLayerId.F_Mask, 'B.Mask': PcbLayerId.B_Mask,
	'F.SilkS': PcbLayerId.F_SilkS, 'B.SilkS': PcbLayerId.B_SilkS,
	'F.Adhes': PcbLayerId.F_Adhes, 'B.Adhes': PcbLayerId.B_Adhes,
	'F.Paste': PcbLayerId.F_Paste, 'B.Paste': PcbLayerId.B_Paste,
	'Dwgs.User': PcbLayerId.Dwgs_User, 'Cmts.User': PcbLayerId.Cmts_User,
	'Eco1.User': PcbLayerId.Eco1_User, 'Eco2.User': PcbLayerId.Eco2_User,
	'Edge.Cuts': PcbLayerId.Edge_Cuts, 'Margin': PcbLayerId.Margin,
	'F.CrtYd': PcbLayerId.F_CrtYd, 'B.CrtYd': PcbLayerId.B_CrtYd,
	'F.Fab': PcbLayerId.F_Fab, 'B.Fab': PcbLayerId.B_Fab,
	'User.1': PcbLayerId.User_1, 'User.2': PcbLayerId.User_2, 'User.3': PcbLayerId.User_3, 'User.4': PcbLayerId.User_4,
};

function layerIdFromName(name: string): PcbLayerId {
	return LAYER_NAME_TO_ID[name] ?? PcbLayerId.UNDEFINED;
}

function attrNum(el: KicadElement, child: string, index = 0): number {
	const c = el.findFirstChildByName?.(child);
	const v = c?.attributes?.[index]?.value;
	return typeof v === 'number' ? v : (typeof v === 'string' ? parseFloat(v) : 0);
}

/** Reads a coordinate element (at/start/end/center/mid — all
 *  KicadElementXY/KicadElementAt subtypes) whose afterParse() clears
 *  `.attributes` into `.x`/`.y`/`.rotation` — that must be read FIRST, with
 *  `.attributes` only as a fallback for untyped/generic elements. Confirmed
 *  via kicad-io source (KicadElementXY.ts/KicadElementAt.ts both clear);
 *  every raw `el.attributes?.[0]?.value` read on one of these node kinds
 *  elsewhere in this file was silently always 0 before this fix — track
 *  starts/ends, footprint/pad/field positions, zone outline points. */
function xyOf(el: any): { x: number; y: number; rotation?: number } | null {
	if (!el) return null;
	const x = typeof el.x === 'number' ? el.x : el.attributes?.[0]?.value;
	const y = typeof el.y === 'number' ? el.y : el.attributes?.[1]?.value;
	const rotation = typeof el.rotation === 'number' ? el.rotation : el.attributes?.[2]?.value;
	if (typeof x !== 'number' || typeof y !== 'number') return null;
	return { x, y, rotation: typeof rotation === 'number' ? rotation : undefined };
}

/** mm `{x,y}` (as returned by xyOf) -> footprint-local IU Vec2i. */
function mmToIUVec(p: { x: number; y: number }): Vec2i {
	return new Vec2i(mmToIU(pcbIuScale, p.x), mmToIU(pcbIuScale, p.y));
}

/** Reads a single-attribute leaf child, preferring a typed `.value` field
 *  (KicadElementNumeric/Boolean/Literal subtypes clear their attributes)
 *  over the raw attribute. */
function childRaw(el: any, name: string): unknown {
	const c = el?.findFirstChildByName?.(name);
	if (!c) return undefined;
	return c.value !== undefined ? c.value : c.attributes?.[0]?.value;
}
function childStr(el: any, name: string): string | undefined {
	const v = childRaw(el, name);
	return typeof v === 'string' ? v : undefined;
}

export class BoardBuilder {
	build(root: KicadElement): Board {
		const board = new Board();
		board.generator = String(root.findFirstChildByName?.('generator')?.attributes?.[0]?.value ?? '');

		// layers (top-level `(layers ...)` node) -> design settings
		this.buildLayers(board, root);
		this.buildGeneral(board, root);
		this.buildNetsFromRoot(board, root);

		for (const child of root.children ?? []) {
			switch (child.name) {
				case 'footprint': this.buildFootprint(board, child); break;
				case 'segment': this.buildSegment(board, child); break;
				case 'via': this.buildVia(board, child); break;
				case 'zone': this.buildZone(board, child); break;
				case 'gr_line':
				case 'gr_rect':
				case 'gr_circle':
				case 'gr_arc':
				case 'gr_poly':
				case 'gr_curve':
					this.buildGraphicShape(board, child);
					break;
				case 'gr_text':
					this.buildGraphicText(board, child);
					break;
				case 'gr_text_box':
					this.buildGraphicTextBox(board, child);
					break;
				case 'dimension':
					this.buildDimension(board, child);
					break;
			}
		}

		board.rebuildIndex();
		return board;
	}

	private buildGeneral(board: Board, root: KicadElement): void {
		const general = root.findFirstChildByName?.('general');
		if (general) {
			board.designSettings.boardThickness = mmToIU(pcbIuScale, attrNum(general, 'thickness', 0));
		}
	}

	private buildLayers(board: Board, root: KicadElement): void {
		const layers = root.findFirstChildByName?.('layers') as (KicadElement & { layers?: Array<{ id: number; name: string; type: string; alias?: string }> }) | undefined;
		let copperCount = 0;
		const defs: Array<{ id: number; name: string; type: string; alias?: string }> = layers?.layers?.length
			? layers.layers
			: (layers?.children ?? [])
				.filter(c => typeof c.attributes?.[0]?.value === 'number')
				.map(c => ({ id: c.attributes[0]!.value as number, name: String(c.attributes[1]?.value ?? ''), type: String(c.attributes[2]?.value ?? 'user'), alias: typeof c.attributes[3]?.value === 'string' ? c.attributes[3]!.value as string : undefined }));
		for (const d of defs) {
			const type = (LAYER_T as unknown as Record<string, LAYER_T>)[String(d.type).toUpperCase()] ?? LAYER_T.SIGNAL;
			board.designSettings.addLayer({
				number: d.id as PcbLayerId,
				name: d.name,
				type,
				visible: true,
				opposite: -1,
				userName: d.alias,
			});
			if (d.name.endsWith('.Cu')) copperCount++;
		}
		if (board.designSettings.layers.size === 0) {
			for (const d of BoardDesignSettings.defaultLayers(2)) board.designSettings.addLayer(d);
		}
		board.designSettings.copperLayerCount = copperCount || 2;
	}

	private buildNetsFromRoot(board: Board, root: KicadElement): void {
		// Top-level `(net id "name")` definitions. KiCad reserves 0 = unconnected,
		// 1 = default. kicad-io's KicadElementNet exposes `.id` and `.netName`.
		const seen = new Set<number>();
		for (const child of root.children ?? []) {
			if (child.name !== 'net') continue;
			const id = (child as unknown as { id?: number }).id ?? attrNum(child, 'net', 0);
			const netName = (child as unknown as { netName?: string }).netName
				?? String(child.attributes?.[1]?.value ?? '') ?? '';
			if (typeof id === 'number' && !seen.has(id)) {
				seen.add(id);
				board.netInfo.appendNet(new NetInfoItem(id, netName, board));
			}
		}
	}

	// --- footprints / pads ---------------------------------------------------
	private buildFootprint(board: Board, el: KicadElement): void {
		const fp = new Footprint(PcbLayerId.F_Cu, board);
		const mapAttr = (key: string, def: number, value?: string) => Number(value ?? LAYER_NAME_TO_ID[key] ?? def);
		void mapAttr;

		const layerName = typeof el.findFirstChildByName?.('layer')?.attributes?.[0]?.value === 'string'
			? el.findFirstChildByName('layer')!.attributes[0]!.value as string
			: 'F.Cu';
		fp.setLayer(layerIdFromName(layerName) === PcbLayerId.UNDEFINED ? PcbLayerId.F_Cu : layerIdFromName(layerName));

		// at
		this.applyAtToTransform(el, fp);

		for (const child of el.children ?? []) {
			if (child.name === 'property') this.buildField(fp, child);
			else if (child.name === 'pad') this.buildPad(fp, child, board);
			else if (child.name === 'fp_line' || child.name === 'fp_rect' || child.name === 'fp_circle'
				|| child.name === 'fp_arc' || child.name === 'fp_poly' || child.name === 'fp_text') {
				this.buildFootprintGraphic(fp, child);
			}
		}

		const u = this.uuidOf(el);
		if (u) fp.uuid = u;
		board.add(fp);
	}

	/** `fp_line`/`fp_rect`/`fp_circle`/`fp_arc`/`fp_poly`/`fp_text` — footprint-
	 *  body graphics, in the footprint's own local (unrotated, untranslated)
	 *  coordinate frame — geometry conventions confirmed identical to their
	 *  `gr_*` board-level counterparts (see buildGraphicShape's doc comment),
	 *  just written into `fp.drawings` (a plain FpGraphic union, not an
	 *  EdaItem list) instead of the board's own item list. Previously entirely
	 *  unparsed: `fp.drawings` was always `[]`, silently dropping every
	 *  footprint's silkscreen/fab/courtyard artwork on save. */
	private buildFootprintGraphic(fp: Footprint, el: KicadElement): void {
		const width = mmToIU(pcbIuScale, childRaw(el.findFirstChildByName?.('stroke'), 'width') as number ?? 0);
		const layerName = el.findFirstChildByName?.('layer')?.attributes?.[0]?.value;
		const layer = typeof layerName === 'string' ? layerIdFromName(layerName) : fp.getLayerId();
		const fillRaw = el.findFirstChildByName?.('fill')?.attributes?.[0]?.value;
		const filled = fillRaw === true || fillRaw === 'yes' || fillRaw === 'solid';

		let g: FpGraphic | null = null;
		if (el.name === 'fp_line') {
			const start = xyOf(el.findFirstChildByName?.('start'));
			const end = xyOf(el.findFirstChildByName?.('end'));
			if (start && end) {
				g = { kind: 'line', layer, width, start: mmToIUVec(start), end: mmToIUVec(end) };
			}
		}
		else if (el.name === 'fp_rect') {
			const start = xyOf(el.findFirstChildByName?.('start'));
			const end = xyOf(el.findFirstChildByName?.('end'));
			if (start && end) {
				g = { kind: 'rect', layer, width, filled, start: mmToIUVec(start), end: mmToIUVec(end) };
			}
		}
		else if (el.name === 'fp_circle') {
			const center = xyOf(el.findFirstChildByName?.('center'));
			const end = xyOf(el.findFirstChildByName?.('end'));
			if (center && end) {
				const radius = Math.hypot(end.x - center.x, end.y - center.y);
				g = { kind: 'circle', layer, width, filled, center: mmToIUVec(center), radius: mmToIU(pcbIuScale, radius) };
			}
		}
		else if (el.name === 'fp_arc') {
			const start = xyOf(el.findFirstChildByName?.('start'));
			const mid = xyOf(el.findFirstChildByName?.('mid'));
			const end = xyOf(el.findFirstChildByName?.('end'));
			if (start && mid && end) {
				g = { kind: 'arc', layer, width, start: mmToIUVec(start), mid: mmToIUVec(mid), end: mmToIUVec(end) };
			}
		}
		else if (el.name === 'fp_poly') {
			const ptsEl = el.findFirstChildByName?.('pts');
			const points: Vec2i[] = [];
			for (const xy of ptsEl?.children ?? []) {
				if (xy.name !== 'xy') continue;
				const p = xyOf(xy);
				if (p) points.push(mmToIUVec(p));
			}
			if (points.length >= 2) {
				g = { kind: 'poly', layer, width, filled, points };
			}
		}
		else if (el.name === 'fp_text') {
			const anyEl = el as any;
			const text = typeof anyEl.value === 'string' ? anyEl.value
				: (typeof el.attributes?.[1]?.value === 'string' ? el.attributes[1]!.value as string : '');
			const at = xyOf(el.findFirstChildByName?.('at'));
			const effects = el.findFirstChildByName?.('effects');
			const font = effects?.findFirstChildByName?.('font');
			const sizeEl = font?.findFirstChildByName?.('size') as any;
			const fontSize = sizeEl
				? new Vec2i(mmToIU(pcbIuScale, sizeEl.width ?? sizeEl.attributes?.[0]?.value ?? 1), mmToIU(pcbIuScale, sizeEl.height ?? sizeEl.attributes?.[1]?.value ?? 1))
				: new Vec2i(mmToIU(pcbIuScale, 1), mmToIU(pcbIuScale, 1));
			const thick = font?.findFirstChildByName?.('thickness') as any;
			const fontThickness = thick ? mmToIU(pcbIuScale, thick.value ?? thick.attributes?.[0]?.value ?? 0) : 0;
			// KicadElementJustify (afterParse) clears .attributes into typed
			// .horizontal/.vertical fields ('left'/'right'/'middle',
			// 'top'/'bottom'/'middle') — same "clears .attributes" gotcha
			// found repeatedly elsewhere this session; read those first.
			const justifyEl = effects?.findFirstChildByName?.('justify') as any;
			const justifyVals = justifyEl
				? [justifyEl.horizontal, justifyEl.vertical].filter((v: unknown) => typeof v === 'string')
				: (justifyEl?.attributes ?? []).map((a: any) => a.value);
			g = {
				kind: 'text', layer,
				pos0: at ? mmToIUVec(at) : new Vec2i(0, 0),
				text,
				orientationDegrees: at?.rotation ?? 0,
				fontSize, fontThickness,
				justifyX: justifyVals.includes('left') ? 'left' : justifyVals.includes('right') ? 'right' : 'center',
				justifyY: justifyVals.includes('top') ? 'top' : justifyVals.includes('bottom') ? 'bottom' : 'center',
				hide: !!el.findFirstChildByName?.('hide'),
			} as FpGraphic;
		}
		if (g) fp.drawings.push(g);
	}

	private buildField(fp: Footprint, el: KicadElement): void {
		// KicadElementProperty clears `.attributes` into `.propertyName`/
		// `.propertyValue` during afterParse() — the raw attributes read
		// here always returned '', so EVERY footprint field (Reference,
		// Value, Footprint, Datasheet, custom fields) was silently dropped
		// before this fix (confirmed empirically: every parsed footprint's
		// `.reference` came out `undefined` on GigaMicroEPCV2.kicad_pcb).
		const anyEl = el as any;
		const name = typeof anyEl.propertyName === 'string' ? anyEl.propertyName
			: (typeof el.attributes?.[0]?.value === 'string' ? el.attributes[0]!.value as string : '');
		if (!name) return;
		const value = typeof anyEl.propertyValue === 'string' ? anyEl.propertyValue
			: (typeof el.attributes?.[1]?.value === 'string' ? el.attributes[1]!.value as string : '');
		const field: FpField = {
			name, text: value, layer: PcbLayerId.F_SilkS, pos0: new Vec2i(0, 0),
			orientationDegrees: 0, hide: false, fontSize: new Vec2i(0, 0), fontThickness: 0,
		};
		const at = xyOf(el.findFirstChildByName?.('at'));
		if (at) {
			field.pos0 = new Vec2i(mmToIU(pcbIuScale, at.x), mmToIU(pcbIuScale, at.y));
			field.orientationDegrees = at.rotation ?? 0;
		}
		const layerEl = el.findFirstChildByName?.('layer');
		const ln = layerEl?.attributes?.[0]?.value;
		if (typeof ln === 'string') field.layer = layerIdFromName(ln);
		if (el.findFirstChildByName?.('hide')) field.hide = true;
		const font = el.findFirstChildByName?.('effects')?.findFirstChildByName?.('font');
		const sizeEl = font?.findFirstChildByName?.('size');
		if (sizeEl) {
			field.fontSize = new Vec2i(mmToIU(pcbIuScale, sizeEl.attributes?.[0]?.value ?? 0), mmToIU(pcbIuScale, sizeEl.attributes?.[1]?.value ?? 0));
			const thick = font?.findFirstChildByName?.('thickness') as any;
			// KicadElementThickness (a KicadElementNumeric) clears attributes
			// into `.value` during afterParse() — same gotcha found/fixed on
			// the schematic side this session; `.attributes[0]` here always
			// read undefined, silently keeping every fp field's stroke
			// thickness at its class default.
			if (thick) field.fontThickness = mmToIU(pcbIuScale, thick.value ?? thick.attributes?.[0]?.value ?? 0);
		}
		fp.fields.push(field);
	}

	private buildPad(fp: Footprint, el: KicadElement, board: Board): void {
		const pad = new Pad(String((el as unknown as { number?: string }).number ?? (el as any).padNumber ?? ''), fp);
		// attribute + shape come from the pad node's positional attrs:
		// (pad number  thru_hole  circle  ...)
		const attrMap: Record<string, PAD_ATTRIB> = {
			thru_hole: PAD_ATTRIB.PTH, smd: PAD_ATTRIB.SMD,
			np_thru_hole: PAD_ATTRIB.NPTH, connect: PAD_ATTRIB.CONNECT,
		};
		const shapeMap: Record<string, PAD_SHAPE> = {
			circle: PAD_SHAPE.CIRCLE, rect: PAD_SHAPE.RECTANGLE, roundrect: PAD_SHAPE.ROUNDRECT,
			oval: PAD_SHAPE.OVAL, trapezoid: PAD_SHAPE.TRAPEZOID, custom: PAD_SHAPE.CUSTOM,
			chamfer_rect: PAD_SHAPE.CHAMFERED_RECT,
		};
		const typeStr = (el as any).padType ?? (el as any).attribute;
		if (typeof typeStr === 'string') pad.attribute = attrMap[typeStr] ?? PAD_ATTRIB.PTH;
		const shapeStr = (el as any).shape;
		if (typeof shapeStr === 'string') pad.padstack.anchorShape = shapeMap[shapeStr] ?? PAD_SHAPE.CIRCLE;

		// at
		this.applyAtToTarget(el, pad);
		// size
		const size = (el as any).getSize?.();
		if (size) pad.padstack.anchorSize = new Vec2i(mmToIU(pcbIuScale, size.width ?? 0), mmToIU(pcbIuScale, size.height ?? size.width ?? 0));
		// drill
		const drill = (el as any).getDrill?.();
		if (drill && drill.width) {
			const w = mmToIU(pcbIuScale, drill.width);
			const h = drill.height !== undefined ? mmToIU(pcbIuScale, drill.height) : w;
			pad.drillSize = new Vec2i(w, h);
			pad.drillShape = drill.height !== undefined && drill.height !== drill.width ? PAD_DRILL_SHAPE.OBLONG : PAD_DRILL_SHAPE.CIRCLE;
		}
		// net
		const netId = (el as any).getNetId?.();
		if (typeof netId === 'number') pad.setNetCode(netId);
		// zone_connect
		const zc = el.findFirstChildByName?.('zone_connect');
		if (zc) pad.zoneConnectionOverride = Number(zc.attributes?.[0]?.value ?? 1) as ZONE_CONNECTION;
		// uuid
		const u = this.uuidOf(el);
		if (u) pad.uuid = u;
		const at = xyOf(el.findFirstChildByName?.('at'));
		if (at) {
			pad.pos0 = new Vec2i(mmToIU(pcbIuScale, at.x), mmToIU(pcbIuScale, at.y));
			pad.orientationDegrees = at.rotation ?? 0;
		}
		// size fallback if getSize missing
		if (pad.padstack.anchorSize.x === 0 && pad.padstack.anchorSize.y === 0) {
			const sizeEl = el.findFirstChildByName?.('size');
			if (sizeEl) pad.padstack.anchorSize = new Vec2i(mmToIU(pcbIuScale, sizeEl.attributes?.[0]?.value ?? 0), mmToIU(pcbIuScale, sizeEl.attributes?.[1]?.value ?? sizeEl.attributes?.[0]?.value ?? 0));
		}
		fp.addPad(pad);
	}

	// --- tracks / vias ---------------------------------------------------------
	private buildSegment(board: Board, el: KicadElement): void {
		const track = new Track(board);
		this.applyNetCode(el, track);
		this.applyStartEnd(el, track);
		const w = el.findFirstChildByName?.('width') as any;
		// KicadElementWidth (a KicadElementNumeric) clears attributes into
		// `.value` during afterParse() — `.attributes[0]` here always read
		// undefined, so every track in every board silently loaded with
		// zero width (confirmed empirically against GigaMicroEPCV2.kicad_pcb:
		// all 4131 segments read 0mm width before this fix).
		if (w) track.width = mmToIU(pcbIuScale, w.value ?? w.attributes?.[0]?.value ?? 0);
		this.applyLayer(el, track);
		const u = this.uuidOf(el);
		if (u) track.uuid = u;
		board.add(track);
	}

	private buildVia(board: Board, el: KicadElement): void {
		const via = new Via(board);
		this.applyNetCode(el, via);
		this.applyAtToTarget(el, via);
		via.start = via.end = via.getPosition();
		const size = el.findFirstChildByName?.('size');
		if (size) via.width = mmToIU(pcbIuScale, size.attributes?.[0]?.value ?? 0);
		const drill = el.findFirstChildByName?.('drill');
		if (drill) via.drill = mmToIU(pcbIuScale, drill.attributes?.[0]?.value ?? 0);
		const layersEl = el.findFirstChildByName?.('layers');
		if (layersEl) {
			const names = (layersEl.attributes ?? []).map(a => a.value).filter((v): v is string => typeof v === 'string');
			if (names.length >= 2) {
				via.topLayer = layerIdFromName(names[0]!);
				via.bottomLayer = layerIdFromName(names[names.length - 1]!);
			}
		}
		// blind/buried: via type derived from via_type child
		const viaTypeEl = el.findFirstChildByName?.('via_type');
		if (viaTypeEl) {
			const t = String(viaTypeEl.attributes?.[0]?.value ?? '');
			via.viaType = t === 'blind' ? 1 : t === 'buried' ? 2 : t === 'micro' ? 3 : 0;
		}
		const u = this.uuidOf(el);
		if (u) via.uuid = u;
		board.add(via);
	}

	// --- zones -----------------------------------------------------------------
	private buildZone(board: Board, el: KicadElement): void {
		const zone = new Zone(board);
		// Use kicad-io's KicadElementZone typed accessors where available — the
		// parser normalizes `(polygon (pts ...))` / `(net ...)` / etc., so raw
		// child reads don't see them.
		const zoneEl = el as any;
		const netId = typeof zoneEl.getNetId === 'function' ? zoneEl.getNetId() : (el as any).getNetId?.();
		if (typeof netId === 'number') zone.setNetCode(netId);
		if (typeof zoneEl.getZoneName === 'function') zone.zoneName = zoneEl.getZoneName() ?? '';
		else {
			const nameEl = el.findFirstChildByName?.('name');
			if (nameEl && typeof nameEl.attributes?.[0]?.value === 'string') zone.zoneName = nameEl.attributes[0]!.value as string;
		}
		// layers
		const layers = typeof zoneEl.getLayers === 'function' ? zoneEl.getLayers() : undefined;
		if (Array.isArray(layers) && layers.length) {
			const ids = layers.map((l: string) => layerIdFromName(l) as PcbLayerId).filter(l => l !== PcbLayerId.UNDEFINED);
			if (ids.length) zone.layerSetInternal = LayerSet.fromList(ids);
		}
		else {
			const layerEls = (el.children ?? []).filter(c => c.name === 'layer');
			if (layerEls.length) {
				const ids = layerEls.map(l => layerIdFromName(String(l.attributes?.[0]?.value ?? '')) as PcbLayerId).filter(l => l !== PcbLayerId.UNDEFINED);
				if (ids.length) zone.layerSetInternal = LayerSet.fromList(ids);
			}
		}
		// outline
		const poly = typeof zoneEl.getPolygon === 'function' ? zoneEl.getPolygon() : undefined;
		if (Array.isArray(poly)) {
			for (const p of poly) if (p && typeof p.x === 'number' && typeof p.y === 'number') zone.outline.push(new Vec2i(mmToIU(pcbIuScale, p.x), mmToIU(pcbIuScale, p.y)));
		}
		else {
			const polyEl = el.findFirstChildByName?.('polygon');
			const pts = polyEl?.findFirstChildByName?.('pts');
			for (const xy of pts?.children ?? []) {
				if (xy.name !== 'xy') continue;
				const x = xy.attributes?.[0]?.value;
				const y = xy.attributes?.[1]?.value;
				if (x !== undefined && y !== undefined) zone.outline.push(new Vec2i(mmToIU(pcbIuScale, x), mmToIU(pcbIuScale, y)));
			}
		}
		const prio = typeof zoneEl.getPriority === 'function' ? zoneEl.getPriority() : Number(el.findFirstChildByName?.('priority')?.attributes?.[0]?.value ?? 0);
		if (prio) zone.priority = prio;
		const minThick = typeof zoneEl.getMinThickness === 'function' ? zoneEl.getMinThickness() : undefined;
		if (typeof minThick === 'number') zone.minThickness = mmToIU(pcbIuScale, minThick);
		const conn = el.findFirstChildByName?.('connect_pads');
		if (conn) {
			const mode = conn.attributes?.[0]?.value;
			if (mode === 'no' || mode === false) zone.padConnection = ZONE_CONNECTION.NONE;
			else if (mode === 'thermal') zone.padConnection = ZONE_CONNECTION.THERMAL;
			else if (mode === 'thru_hole_only') zone.padConnection = ZONE_CONNECTION.THT_THERMAL;
		}
		const fill = el.findFirstChildByName?.('fill');
		if (fill) {
			if (fill.attributes?.[0]?.value === 'hatch') zone.fillMode = ZONE_FILL_MODE.HATCH_PATTERN;
		}
		// Per-layer filled polygons (for the connectivity/zone-fill inputs).
		if (typeof zoneEl.getFilledPolygons === 'function') {
			const filled = zoneEl.getFilledPolygons() as { layer: string; points: { x: number; y: number }[] }[];
			for (const fp of filled) {
				const lid = layerIdFromName(fp.layer) as PcbLayerId;
				if (lid === PcbLayerId.UNDEFINED || fp.points.length < 3) continue;
				let list = zone.filledPolygons.get(lid);
				if (!list) { list = []; zone.filledPolygons.set(lid, list); }
				const outline = fp.points.map(p => new Vec2i(mmToIU(pcbIuScale, p.x), mmToIU(pcbIuScale, p.y)));
				list.push({ outline, holes: [] });
			}
		}
		const u = this.uuidOf(el);
		if (u) zone.uuid = u;
		board.add(zone);
	}

	/** `gr_line`/`gr_rect`/`gr_circle`/`gr_arc`/`gr_poly`/`gr_curve` — a
	 *  standalone board-level graphic. Geometry conventions per shape kind
	 *  are confirmed against kicad-io's own element classes (NOT assumed
	 *  from the schematic side, which differs): CIRCLE is `(center)/(end)`
	 *  — a point ON the circle, not a scalar radius; ARC is `(start)/(mid)/
	 *  (end)`; RECTANGLE/SEGMENT are `(start)/(end)`; POLY/BEZIER are
	 *  `(pts (xy ..)...)`. */
	private buildGraphicShape(board: Board, el: KicadElement): void {
		const s = new BoardShape(board);
		switch (el.name) {
			case 'gr_line': s.shapeKind = BoardShapeType.SEGMENT; break;
			case 'gr_rect': s.shapeKind = BoardShapeType.RECTANGLE; break;
			case 'gr_circle': s.shapeKind = BoardShapeType.CIRCLE; break;
			case 'gr_arc': s.shapeKind = BoardShapeType.ARC; break;
			case 'gr_poly': s.shapeKind = BoardShapeType.POLY; break;
			case 'gr_curve': s.shapeKind = BoardShapeType.BEZIER; break;
			default: return;
		}
		if (s.shapeKind === BoardShapeType.CIRCLE) {
			const center = xyOf(el.findFirstChildByName?.('center'));
			const end = xyOf(el.findFirstChildByName?.('end'));
			if (center) s.start = new Vec2i(mmToIU(pcbIuScale, center.x), mmToIU(pcbIuScale, center.y));
			if (end) s.end = new Vec2i(mmToIU(pcbIuScale, end.x), mmToIU(pcbIuScale, end.y));
		}
		else if (s.shapeKind === BoardShapeType.ARC) {
			const start = xyOf(el.findFirstChildByName?.('start'));
			const mid = xyOf(el.findFirstChildByName?.('mid'));
			const end = xyOf(el.findFirstChildByName?.('end'));
			if (start) s.start = new Vec2i(mmToIU(pcbIuScale, start.x), mmToIU(pcbIuScale, start.y));
			if (mid) s.mid = new Vec2i(mmToIU(pcbIuScale, mid.x), mmToIU(pcbIuScale, mid.y));
			if (end) s.end = new Vec2i(mmToIU(pcbIuScale, end.x), mmToIU(pcbIuScale, end.y));
		}
		else if (s.shapeKind === BoardShapeType.POLY || s.shapeKind === BoardShapeType.BEZIER) {
			const ptsEl = el.findFirstChildByName?.('pts');
			for (const xy of ptsEl?.children ?? []) {
				if (xy.name !== 'xy') continue;
				const p = xyOf(xy);
				if (p) s.points.push(new Vec2i(mmToIU(pcbIuScale, p.x), mmToIU(pcbIuScale, p.y)));
			}
		}
		else {
			this.applyStartEnd(el, s);
		}
		this.applyStroke(el, s);
		this.applyFillMode(el, s);
		this.applyLayer(el, s);
		this.applyNetCode(el, s);
		const u = this.uuidOf(el);
		if (u) s.uuid = u;
		board.add(s);
	}

	/** `gr_text` — standalone board-level text. */
	private buildGraphicText(board: Board, el: KicadElement): void {
		const t = new BoardText(board);
		const anyEl = el as any;
		t.value = typeof anyEl.value === 'string' ? anyEl.value
			: (typeof el.attributes?.[0]?.value === 'string' ? el.attributes[0]!.value as string : '');
		const at = xyOf(el.findFirstChildByName?.('at'));
		if (at) { t.pos = new Vec2i(mmToIU(pcbIuScale, at.x), mmToIU(pcbIuScale, at.y)); t.rotationDeg = at.rotation ?? 0; }
		this.applyFontEffects(el, t);
		this.applyLayer(el, t);
		if (el.findFirstChildByName?.('hide')) t.hidden = true;
		const layerEl = el.findFirstChildByName?.('layer') as any;
		if (layerEl?.attributes?.[1]?.value === 'knockout') t.knockout = true;
		const u = this.uuidOf(el);
		if (u) t.uuid = u;
		board.add(t);
	}

	/** `gr_text_box` — a `(start)/(end)` rectangle with border/margins/text. */
	private buildGraphicTextBox(board: Board, el: KicadElement): void {
		const tb = new BoardTextBox(board);
		const anyEl = el as any;
		tb.value = typeof anyEl.value === 'string' ? anyEl.value
			: (typeof el.attributes?.[0]?.value === 'string' ? el.attributes[0]!.value as string : '');
		const start = xyOf(el.findFirstChildByName?.('start'));
		const end = xyOf(el.findFirstChildByName?.('end'));
		if (start) tb.start = new Vec2i(mmToIU(pcbIuScale, start.x), mmToIU(pcbIuScale, start.y));
		if (end) tb.end = new Vec2i(mmToIU(pcbIuScale, end.x), mmToIU(pcbIuScale, end.y));
		const angleEl = el.findFirstChildByName?.('angle') as any;
		if (angleEl) tb.angleDeg = angleEl.value ?? angleEl.attributes?.[0]?.value ?? 0;
		const marginsEl = el.findFirstChildByName?.('margins') as any;
		if (marginsEl) {
			const m = marginsEl.attributes ?? [];
			tb.margins = [0, 1, 2, 3].map(i => typeof m[i]?.value === 'number' ? mmToIU(pcbIuScale, m[i].value as number) : 0) as
				[number, number, number, number];
		}
		this.applyFontEffects(el, tb);
		this.applyStroke(el, tb);
		this.applyLayer(el, tb);
		const borderEl = el.findFirstChildByName?.('border') as any;
		if (borderEl) tb.border = borderEl.value === true || borderEl.attributes?.[0]?.value === true || borderEl.attributes?.[0]?.value === 'yes';
		const knockoutEl = el.findFirstChildByName?.('knockout') as any;
		if (knockoutEl) tb.knockout = knockoutEl.value === true || knockoutEl.attributes?.[0]?.value === true || knockoutEl.attributes?.[0]?.value === 'yes';
		const u = this.uuidOf(el);
		if (u) tb.uuid = u;
		board.add(tb);
	}

	/** `dimension` — ALIGNED/ORTHOGONAL/LEADER/CENTER/RADIAL. `format` is
	 *  entirely omitted for a `center` dimension, matching the real file. */
	private buildDimension(board: Board, el: KicadElement): void {
		const d = new BoardDimension(board);
		const typeEl = el.findFirstChildByName?.('type') as any;
		const dt = typeEl?.attributes?.[0]?.value;
		if (dt === 'aligned' || dt === 'orthogonal' || dt === 'leader' || dt === 'center' || dt === 'radial') {
			d.dimType = dt as BoardDimensionType;
		}
		const ptsEl = el.findFirstChildByName?.('pts');
		const pts: Vec2i[] = [];
		for (const xy of ptsEl?.children ?? []) {
			if (xy.name !== 'xy') continue;
			const p = xyOf(xy);
			if (p) pts.push(new Vec2i(mmToIU(pcbIuScale, p.x), mmToIU(pcbIuScale, p.y)));
		}
		if (pts.length >= 2) d.points = [pts[0]!, pts[1]!];
		const heightEl = el.findFirstChildByName?.('height') as any;
		if (heightEl) d.height = mmToIU(pcbIuScale, heightEl.value ?? heightEl.attributes?.[0]?.value ?? 0);
		const orientEl = el.findFirstChildByName?.('orientation') as any;
		if (orientEl) d.orientation = orientEl.value ?? orientEl.attributes?.[0]?.value ?? 0;
		const leaderLenEl = el.findFirstChildByName?.('leader_length') as any;
		if (leaderLenEl) d.leaderLength = mmToIU(pcbIuScale, leaderLenEl.value ?? leaderLenEl.attributes?.[0]?.value ?? 0);
		const formatEl = el.findFirstChildByName?.('format');
		if (formatEl) {
			// Matches KicadElementDimensionFormat exactly: an absent/
			// out-of-range index falls through to the listed default, NOT
			// index 0 — `Number(undefined)` is NaN, which must fail the
			// array lookup rather than coerce to 0 ('inch'/'no_suffix').
			const unitsRaw = Number(childRaw(formatEl, 'units'));
			const unitsFormatRaw = Number(childRaw(formatEl, 'units_format'));
			const f: BoardDimensionFormat = {
				prefix: childStr(formatEl, 'prefix') ?? '',
				suffix: childStr(formatEl, 'suffix') ?? '',
				unitsMode: (['inch', 'mils', 'mm', 'automatic'][unitsRaw] ?? 'automatic') as BoardDimensionFormat['unitsMode'],
				unitsFormat: (['no_suffix', 'bare_suffix', 'paren_suffix'][unitsFormatRaw] ?? 'bare_suffix') as BoardDimensionFormat['unitsFormat'],
				precision: Number(childRaw(formatEl, 'precision') ?? 4),
				suppressZeroes: childRaw(formatEl, 'suppress_zeroes') === true || childRaw(formatEl, 'suppress_zeroes') === 'yes',
			};
			const ov = childStr(formatEl, 'override_value');
			if (ov !== undefined) f.overrideText = ov;
			d.format = f;
		}
		const styleEl = el.findFirstChildByName?.('style');
		if (styleEl) {
			const thicknessEl = styleEl.findFirstChildByName?.('thickness') as any;
			if (thicknessEl) d.style.thickness = mmToIU(pcbIuScale, thicknessEl.value ?? thicknessEl.attributes?.[0]?.value ?? 0.1);
			const arrowLenEl = styleEl.findFirstChildByName?.('arrow_length') as any;
			if (arrowLenEl) d.style.arrowLength = mmToIU(pcbIuScale, arrowLenEl.value ?? arrowLenEl.attributes?.[0]?.value ?? 1.27);
			const tpm = childRaw(styleEl, 'text_position_mode');
			if (tpm !== undefined) d.style.textPositionMode = (['outside', 'inline', 'manual'][Number(tpm)] ?? 'outside') as any;
			const ad = childStr(styleEl, 'arrow_direction');
			if (ad === 'inward' || ad === 'outward') d.style.arrowDirection = ad;
			const ehEl = styleEl.findFirstChildByName?.('extension_height') as any;
			if (ehEl) d.style.extensionHeight = mmToIU(pcbIuScale, ehEl.value ?? ehEl.attributes?.[0]?.value ?? 0.5);
			const eoEl = styleEl.findFirstChildByName?.('extension_offset') as any;
			if (eoEl) d.style.extensionOffset = mmToIU(pcbIuScale, eoEl.value ?? eoEl.attributes?.[0]?.value ?? 0.5);
			const kta = childRaw(styleEl, 'keep_text_aligned');
			// Matches KicadElementDimensionStyle.getKeepTextAligned(): false
			// when the field is absent (the `?? true` fallback only applies
			// when the WHOLE style block is missing — see d.style's own
			// constructor default for that case).
			d.style.keepTextAligned = kta === true || kta === 'yes';
			const tf = styleEl.findFirstChildByName?.('text_frame') as any;
			if (tf) d.style.textFrame = Number(tf.value ?? tf.attributes?.[0]?.value ?? 0);
		}
		const textEl = el.findFirstChildByName?.('gr_text');
		if (textEl) {
			const anyText = textEl as any;
			d.textValue = typeof anyText.value === 'string' ? anyText.value
				: (typeof textEl.attributes?.[0]?.value === 'string' ? textEl.attributes[0]!.value as string : '');
			const at = xyOf(textEl.findFirstChildByName?.('at'));
			if (at) { d.textPos = new Vec2i(mmToIU(pcbIuScale, at.x), mmToIU(pcbIuScale, at.y)); d.textRotationDeg = at.rotation ?? 0; }
			const effects = textEl.findFirstChildByName?.('effects');
			const font = effects?.findFirstChildByName?.('font');
			const sizeEl = font?.findFirstChildByName?.('size') as any;
			if (sizeEl) d.textFontSize = new Vec2i(mmToIU(pcbIuScale, sizeEl.width ?? sizeEl.attributes?.[0]?.value ?? 1), mmToIU(pcbIuScale, sizeEl.height ?? sizeEl.attributes?.[1]?.value ?? 1));
			const thick = font?.findFirstChildByName?.('thickness') as any;
			if (thick) d.textFontThickness = mmToIU(pcbIuScale, thick.value ?? thick.attributes?.[0]?.value ?? 0.15);
		}
		this.applyLayer(el, d);
		const u = this.uuidOf(el);
		if (u) d.uuid = u;
		board.add(d);
	}

	private applyStroke(el: KicadElement, target: { strokeWidth: number; strokeType: string }): void {
		const strokeEl = el.findFirstChildByName?.('stroke');
		if (!strokeEl) return;
		const w = strokeEl.findFirstChildByName?.('width') as any;
		if (w) target.strokeWidth = mmToIU(pcbIuScale, w.value ?? w.attributes?.[0]?.value ?? 0);
		const t = strokeEl.findFirstChildByName?.('type') as any;
		const tv = t?.value ?? t?.attributes?.[0]?.value;
		if (typeof tv === 'string') target.strokeType = tv;
	}

	/** Board-side `(fill yes|no|hatch|reverse_hatch|cross_hatch)` is a bare
	 *  attribute directly on the shape's own `fill` child (never schematic's
	 *  nested `(fill (type ...))` — confirmed via kicad-io's
	 *  WithGrShapeFillNet doc comment), so the raw attribute read here (NOT
	 *  cleared, since KicadElementFill only clears a NESTED `type` child)
	 *  is correct as-is. */
	private applyFillMode(el: KicadElement, target: { fillMode: BoardFillMode }): void {
		const raw = el.findFirstChildByName?.('fill')?.attributes?.[0]?.value;
		if (raw === true || raw === 'yes' || raw === 'solid') target.fillMode = 'yes';
		else if (raw === 'hatch' || raw === 'reverse_hatch' || raw === 'cross_hatch') target.fillMode = raw;
		else target.fillMode = 'no';
	}

	private applyFontEffects(el: KicadElement, target: { fontSize: Vec2i; fontThickness: number; isBold: boolean; isItalic: boolean }): void {
		const effects = el.findFirstChildByName?.('effects');
		const font = effects?.findFirstChildByName?.('font');
		const sizeEl = font?.findFirstChildByName?.('size') as any;
		if (sizeEl) {
			const w = sizeEl.width ?? sizeEl.attributes?.[0]?.value;
			const h = sizeEl.height ?? sizeEl.attributes?.[1]?.value;
			if (typeof w === 'number' && typeof h === 'number') target.fontSize = new Vec2i(mmToIU(pcbIuScale, w), mmToIU(pcbIuScale, h));
		}
		const thick = font?.findFirstChildByName?.('thickness') as any;
		if (thick) target.fontThickness = mmToIU(pcbIuScale, thick.value ?? thick.attributes?.[0]?.value ?? 0);
		if (font?.findFirstChildByName?.('bold')?.value) target.isBold = true;
		if (font?.findFirstChildByName?.('italic')?.value) target.isItalic = true;
	}

	// --- helpers ---------------------------------------------------------------
	private uuidOf(el: KicadElement): KicadUuid | undefined {
		// KicadElementUUID stores the parsed value in `.uuid`, not `.value`/
		// attributes (clears attributes during afterParse()) — same gotcha
		// found/fixed on the schematic side this session (stringValue()).
		// Every item's uuid here was silently random before this fix.
		const u = el.findFirstChildByName?.('uuid') as any;
		const v = u?.uuid ?? u?.attributes?.[0]?.value;
		if (typeof v === 'string' && v.length) {
			try { return KicadUuid.fromString(v); }
			catch { return undefined; }
		}
		const legacy = el.findFirstChildByName?.('tstamp') as any;
		const tv = legacy?.uuid ?? legacy?.attributes?.[0]?.value;
		if (typeof tv === 'string' && tv.length) return KicadUuid.fromString(tv);
		return undefined;
	}

	private applyAtToTransform(el: KicadElement, target: { transform: { translate: Vec2i; rotateDegrees: number } }): void {
		const at = xyOf(el.findFirstChildByName?.('at'));
		if (at) {
			target.transform.translate = new Vec2i(mmToIU(pcbIuScale, at.x), mmToIU(pcbIuScale, at.y));
			target.transform.rotateDegrees = at.rotation ?? 0;
		}
	}

	private applyAtToTarget(el: KicadElement, target: { pos0: Vec2i }): void {
		const at = xyOf(el.findFirstChildByName?.('at'));
		if (at && 'pos0' in target) {
			target.pos0 = new Vec2i(mmToIU(pcbIuScale, at.x), mmToIU(pcbIuScale, at.y));
		}
	}

	private applyStartEnd(el: KicadElement, track: { start: Vec2i; end: Vec2i }): void {
		const start = xyOf(el.findFirstChildByName?.('start'));
		const end = xyOf(el.findFirstChildByName?.('end'));
		if (start) track.start = new Vec2i(mmToIU(pcbIuScale, start.x), mmToIU(pcbIuScale, start.y));
		if (end) track.end = new Vec2i(mmToIU(pcbIuScale, end.x), mmToIU(pcbIuScale, end.y));
	}

	private applyNetCode(el: KicadElement, target: { setNetCode(code: number): void }): void {
		const netId = (el as any).getNetId?.();
		if (typeof netId === 'number') target.setNetCode(netId);
	}

	private applyLayer(el: KicadElement, target: { setLayer(layer: PcbLayerId): void }): void {
		const layerEl = el.findFirstChildByName?.('layer');
		const name = layerEl?.attributes?.[0]?.value;
		if (typeof name === 'string') target.setLayer(layerIdFromName(name));
	}
}
