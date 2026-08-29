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
import { Padstack, PadLayerInfo, PAD_SHAPE, PAD_ATTRIB, PAD_DRILL_SHAPE, ZONE_CONNECTION, CUSTOM_SHAPE_ZONE_MODE } from './Padstack';
import { Track, TrackArc, Via } from './Track';
import { Zone, ZONE_FILL_MODE, ZONE_ISLAND_REMOVAL_MODE } from './Zone';
import { LayerSet } from './LayerSet';
import { NetInfoItem } from './NetInfo';
import { BoardDesignSettings, LAYER_T } from './BoardDesignSettings';
import { BoardShape, BoardShapeType, BoardFillMode } from './BoardShape';
import { BoardText } from './BoardText';
import { BoardTextBox } from './BoardTextBox';
import { BoardTable } from './BoardTable';
import { BoardTableCell } from './BoardTableCell';
import { BoardDimension, BoardDimensionType, BoardDimensionFormat } from './BoardDimension';
import { BoardGroup } from './BoardGroup';
import { BoardReferenceImage } from './BoardReferenceImage';
import { BoardBarcode, BoardBarcodeType, BoardBarcodeEcc } from './BoardBarcode';
import { Vec2i } from '../core/Vec2i';
import { KicadUuid } from '../core/KicadUuid';
import { PcbLayerId } from '../core/types';
import { pcbIuScale, mmToIU } from '../core/IuScale';
import { EdaItem } from '../core/EdaItem';
import type { KicadElement } from '@kicad-io/KicadElement';
import { KicadElementFootprint } from '@kicad-io/KicadElementFootprint';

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
	'F.Fab': PcbLayerId.F_Fab, 'B.Fab': PcbLayerId.B_Fab, 'Rescue': PcbLayerId.Rescue,
	'User.1': PcbLayerId.User_1, 'User.2': PcbLayerId.User_2, 'User.3': PcbLayerId.User_3, 'User.4': PcbLayerId.User_4,
	'User.5': PcbLayerId.User_5, 'User.6': PcbLayerId.User_6, 'User.7': PcbLayerId.User_7, 'User.8': PcbLayerId.User_8,
	'User.9': PcbLayerId.User_9, 'User.10': PcbLayerId.User_10,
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
		board.fileVersion = Number(root.findFirstChildByName?.('version')?.attributes?.[0]?.value ?? 0);

		// layers (top-level `(layers ...)` node) -> design settings
		this.buildLayers(board, root);
		this.buildGeneral(board, root);
		this.buildSetup(board, root);
		this.buildNetsFromRoot(board, root);

		for (const child of root.children ?? []) {
			switch (child.name) {
				case 'footprint': this.buildFootprint(board, child); break;
				case 'segment': this.buildSegment(board, child); break;
				case 'arc': this.buildTrackArc(board, child); break;
				case 'via': this.buildVia(board, child); break;
				case 'zone': this.buildZone(board, child); break;
				case 'gr_line':
				case 'gr_rect':
				case 'gr_circle':
				case 'gr_arc':
				case 'gr_poly':
				case 'gr_curve':
				case 'gr_ellipse':
				case 'gr_ellipse_arc':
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
				case 'image':
					this.buildReferenceImage(board, child);
					break;
				case 'barcode':
					this.buildBarcode(board, child);
					break;
				case 'group':
					board.add(this.buildGroup(board, child));
					break;
				case 'table':
					board.add(this.buildTable(board, child));
					break;
			}
		}

		board.rebuildIndex();
		return board;
	}

	/**
	 * Port of `PCB_IO_KICAD_SEXPR::FootprintLoad()` (pcbnew/plugins/kicad/
	 * pcb_plugin.cpp) — loads one `.kicad_mod` library footprint file
	 * standalone, outside any board. Real KiCad parses it with the exact
	 * same S-expr grammar/constructors `build()` uses for a footprint
	 * embedded in a board file; there is no separate "library footprint"
	 * parser to port. The only board-shaped state `buildFootprint()`/
	 * `buildPad()` actually consult is the design-settings layer table (for
	 * `*.Cu`/`*.Mask` wildcard expansion on each pad's `(layers ...)`) — real
	 * KiCad's footprint editor/library browser run against a default 2-layer
	 * board for the exact same reason when no project is loaded, so that's
	 * what this passes a throwaway `Board` for; the scratch board itself is
	 * discarded, only the parsed `Footprint` is returned.
	 */
	buildStandaloneFootprint(root: KicadElement): Footprint {
		const footprintEl = root.name === 'footprint' ? root : root.findFirstChildByClass(KicadElementFootprint);
		if (!footprintEl) {
			throw new Error('No (footprint ...) node found');
		}
		const scratch = new Board();
		for (const d of BoardDesignSettings.defaultLayers(2).values()) scratch.designSettings.addLayer(d);
		this.buildFootprint(scratch, footprintEl);
		const fp = scratch.footprints[scratch.footprints.length - 1];
		if (!fp) {
			throw new Error('Footprint failed to build');
		}
		fp.parent = null;
		return fp;
	}

	private buildGeneral(board: Board, root: KicadElement): void {
		const general = root.findFirstChildByName?.('general');
		if (general) {
			board.designSettings.boardThickness = mmToIU(pcbIuScale, attrNum(general, 'thickness', 0));
		}
	}

	private buildSetup(board: Board, root: KicadElement): void {
		const setup = root.findFirstChildByName?.('setup');
		const grid = xyOf(setup?.findFirstChildByName?.('grid_origin'));
		const aux = xyOf(setup?.findFirstChildByName?.('aux_axis_origin'));
		if (grid) board.designSettings.gridOrigin = mmToIUVec(grid);
		if (aux) board.designSettings.auxOrigin = mmToIUVec(aux);
	}

	private buildReferenceImage(board: Board, el: KicadElement): void {
		const image = new BoardReferenceImage(board);
		const origin = (el as any).getOrigin?.();
		if (origin) image.pos = new Vec2i(mmToIU(pcbIuScale, origin.x), mmToIU(pcbIuScale, origin.y));
		const layer = (el as any).getLayer?.();
		if (layer) image.setLayer(layerIdFromName(layer) as PcbLayerId);
		image.setScale(Number((el as any).getScale?.() ?? 1));
		image.data = String((el as any).getData?.() ?? '');
		const locked = el.findFirstChildByName?.('locked') as any;
		image.locked = locked?.value === true || locked?.attributes?.[0]?.value === true || locked?.attributes?.[0]?.value === 'yes';
		const uuid = this.uuidOf(el);
		if (uuid) image.uuid = uuid;
		board.add(image);
	}

	private buildBarcode(board: Board, el: KicadElement): void {
		const barcode = new BoardBarcode(board);
		const origin = (el as any).getOrigin?.();
		if (origin) {
			barcode.pos = new Vec2i(mmToIU(pcbIuScale, origin.x), mmToIU(pcbIuScale, origin.y));
			barcode.orientationDeg = Number(origin.rotation ?? 0);
		}
		const layer = (el as any).getLayer?.();
		if (layer) barcode.setLayer(layerIdFromName(layer));
		const size = (el as any).getSize?.();
		if (size) barcode.size = new Vec2i(mmToIU(pcbIuScale, size.width), mmToIU(pcbIuScale, size.height));
		barcode.text = String((el as any).getBarcodeText?.() ?? '');
		const rawType = String((el as any).getBarcodeType?.() ?? 'qr').toLowerCase();
		barcode.barcodeType = (rawType === 'data_matrix' ? 'datamatrix'
			: rawType === 'qrcode' ? 'qr' : rawType === 'micro_qr' ? 'microqr' : rawType) as BoardBarcodeType;
		barcode.setErrorCorrection(String((el as any).getErrorCorrection?.() ?? 'L').toUpperCase() as BoardBarcodeEcc);
		barcode.showText = !(el as any).isTextHidden?.();
		barcode.textHeight = mmToIU(pcbIuScale, Number((el as any).getTextHeight?.() ?? 1));
		barcode.knockout = !!(el as any).isKnockout?.();
		const margins = (el as any).getMargins?.();
		if (margins) barcode.margin = new Vec2i(mmToIU(pcbIuScale, margins.x), mmToIU(pcbIuScale, margins.y));
		const locked = el.findFirstChildByName?.('locked') as any;
		barcode.locked = locked?.value === true || locked?.attributes?.[0]?.value === true || locked?.attributes?.[0]?.value === 'yes';
		const uuid = this.uuidOf(el);
		if (uuid) barcode.uuid = uuid;
		board.add(barcode);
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
			for (const d of BoardDesignSettings.defaultLayers(2).values()) board.designSettings.addLayer(d);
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

		const lockedEl = el.findFirstChildByName?.('locked') as any;
		fp.locked = lockedEl?.value === true || lockedEl?.attributes?.[0]?.value === 'yes'
			|| lockedEl?.attributes?.[0]?.value === true;

		// at
		this.applyAtToTransform(el, fp);

		for (const child of el.children ?? []) {
			if (child.name === 'property') this.buildField(fp, child);
			else if (child.name === 'pad') this.buildPad(fp, child, board);
			else if (child.name === 'fp_line' || child.name === 'fp_rect' || child.name === 'fp_circle'
				|| child.name === 'fp_arc' || child.name === 'fp_poly' || child.name === 'fp_curve' || child.name === 'fp_text'
				|| child.name === 'fp_text_box') {
				this.buildFootprintGraphic(fp, child);
			}
			else if (child.name === 'group') {
				fp.groups.push(this.buildGroup(fp, child));
			}
			else if (child.name === 'dimension') {
				fp.dimensions.push(this.buildDimensionItem(fp, child));
			}
			else if (child.name === 'table') {
				fp.tables.push(this.buildTable(fp, child));
			}
		}

		const u = this.uuidOf(el);
		if (u) fp.uuid = u;
		board.add(fp);
	}

	/** `fp_line`/`fp_rect`/`fp_circle`/`fp_arc`/`fp_poly`/`fp_curve`/`fp_text`/`fp_text_box` — footprint-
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
		else if (el.name === 'fp_curve') {
			const ptsEl = el.findFirstChildByName?.('pts');
			const points: Vec2i[] = [];
			for (const xy of ptsEl?.children ?? []) {
				if (xy.name !== 'xy') continue;
				const p = xyOf(xy);
				if (p) points.push(mmToIUVec(p));
			}
			if (points.length >= 2) {
				g = { kind: 'bezier', layer, width, points };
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
		else if (el.name === 'fp_text_box') {
			const anyEl = el as any;
			const value = typeof anyEl.value === 'string' ? anyEl.value
				: (typeof el.attributes?.[0]?.value === 'string' ? el.attributes[0]!.value as string : '');
			const start = xyOf(el.findFirstChildByName?.('start'));
			const end = xyOf(el.findFirstChildByName?.('end'));
			const angleEl = el.findFirstChildByName?.('angle') as any;
			const angleDeg = angleEl ? Number(angleEl.value ?? angleEl.attributes?.[0]?.value ?? 0) : 0;
			const marginsEl = el.findFirstChildByName?.('margins') as any;
			const margins: [number, number, number, number] = marginsEl
				? [0, 1, 2, 3].map(i => typeof marginsEl.attributes?.[i]?.value === 'number' ? mmToIU(pcbIuScale, marginsEl.attributes[i].value as number) : 0) as [number, number, number, number]
				: [0, 0, 0, 0];
			const effects = el.findFirstChildByName?.('effects');
			const font = effects?.findFirstChildByName?.('font');
			const sizeEl = font?.findFirstChildByName?.('size') as any;
			const fontSize = sizeEl
				? new Vec2i(mmToIU(pcbIuScale, sizeEl.width ?? sizeEl.attributes?.[0]?.value ?? 1), mmToIU(pcbIuScale, sizeEl.height ?? sizeEl.attributes?.[1]?.value ?? 1))
				: new Vec2i(mmToIU(pcbIuScale, 1), mmToIU(pcbIuScale, 1));
			const thick = font?.findFirstChildByName?.('thickness') as any;
			const fontThickness = thick ? mmToIU(pcbIuScale, thick.value ?? thick.attributes?.[0]?.value ?? 0) : 0;
			const isBold = !!font?.findFirstChildByName?.('bold');
			const isItalic = !!font?.findFirstChildByName?.('italic');
			const justify: { hJustify: -1 | 0 | 1; vJustify: -1 | 0 | 1 } = { hJustify: 0, vJustify: 0 };
			this.applyJustify(effects, justify);
			const strokeEl = el.findFirstChildByName?.('stroke');
			const strokeWidth = mmToIU(pcbIuScale, childRaw(strokeEl, 'width') as number ?? 0);
			const strokeType = String(strokeEl?.findFirstChildByName?.('type')?.attributes?.[0]?.value ?? 'default');
			const borderEl = el.findFirstChildByName?.('border') as any;
			const border = borderEl ? (borderEl.value === true || borderEl.attributes?.[0]?.value === true || borderEl.attributes?.[0]?.value === 'yes') : true;
			const knockoutEl = el.findFirstChildByName?.('knockout') as any;
			const knockout = !!knockoutEl && (knockoutEl.value === true || knockoutEl.attributes?.[0]?.value === true || knockoutEl.attributes?.[0]?.value === 'yes');
			if (start && end) {
				g = {
					kind: 'textbox', layer, value, angleDeg, margins,
					fontSize, fontThickness, isBold, isItalic,
					hJustify: justify.hJustify, vJustify: justify.vJustify,
					strokeWidth, strokeType, border, knockout,
					start: mmToIUVec(start), end: mmToIUVec(end),
				};
			}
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
			field.fontSize = new Vec2i(mmToIU(pcbIuScale, Number(sizeEl.attributes?.[0]?.value ?? 0)), mmToIU(pcbIuScale, Number(sizeEl.attributes?.[1]?.value ?? 0)));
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
			if (sizeEl) pad.padstack.anchorSize = new Vec2i(mmToIU(pcbIuScale, Number(sizeEl.attributes?.[0]?.value ?? 0)), mmToIU(pcbIuScale, Number(sizeEl.attributes?.[1]?.value ?? sizeEl.attributes?.[0]?.value ?? 0)));
		}
		this.applyPadLayers(pad, el, board);
		// options + primitives — CUSTOM shape only (real KiCad's `(options
		// (clearance outline|convexhull)(anchor circle|rect))` + `(primitives
		// gr_line/gr_arc/gr_circle/gr_rect/gr_poly/gr_curve/gr_bbox/gr_vector ...)`).
		const optionsEl = el.findFirstChildByName?.('options');
		if (optionsEl) {
			const clearanceEl = optionsEl.findFirstChildByName?.('clearance');
			if (String(clearanceEl?.attributes?.[0]?.value ?? '') === 'convexhull') {
				pad.padstack.customShapeInZoneOpt = CUSTOM_SHAPE_ZONE_MODE.CONVEXHULL;
			}
			const anchorEl = optionsEl.findFirstChildByName?.('anchor');
			if (String(anchorEl?.attributes?.[0]?.value ?? '') === 'rect') {
				pad.padstack.customAnchorShape = PAD_SHAPE.RECTANGLE;
			}
		}
		const primitivesEl = el.findFirstChildByName?.('primitives');
		if (primitivesEl) {
			for (const child of primitivesEl.children ?? []) {
				const prim = this.buildGraphicShapeItem(pad, child);
				if (prim) pad.padstack.primitives.push(prim);
			}
		}
		fp.addPad(pad);
	}

	/** `(layers "F.Cu" "F.Mask" ...)` — previously entirely unparsed:
	 *  `Padstack.layerSet()` defaults to `[F.Cu, B.Cu]` whenever no layer has
	 *  explicit info (see its own doc comment), so EVERY pad's technical-
	 *  layer flashing (solder mask/paste aperture rendering — see
	 *  BoardPainter.buildPadTechnicalItems) and `(layers ...)` round-trip
	 *  (BoardSerializer.writePad reads `padstack.layerSet()` too) silently
	 *  used the wrong layer set for every pad in every real file. Mirrors
	 *  kicad-io's own `KicadElementPad.getLayers()`: an absent `(layers ...)`
	 *  child falls back to a default by pad type (SMD: `F.Cu F.Paste F.Mask`;
	 *  else `*.Cu *.Mask`), then any `*`-wildcard token expands via the same
	 *  regex-substitution approach against the board's OWN declared layer
	 *  names (parsed earlier in build(), before any footprint) — not
	 *  BoardPainter's `getGlobalLayerNames()`, which reads
	 *  `board.rootElement` and is always empty for a model board (`buildFromModel`
	 *  passes a `{ rootElement: {} }` stand-in), so wildcard expansion must
	 *  happen here at parse time instead of at render time. */
	private applyPadLayers(pad: Pad, el: KicadElement, board: Board): void {
		const layersEl = el.findFirstChildByName?.('layers');
		const raw: string[] = layersEl?.attributes?.map(a => String(a.value)) ?? [];
		const isSmd = pad.attribute === PAD_ATTRIB.SMD;
		const names = raw.length > 0 ? raw : (isSmd ? ['F.Cu', 'F.Paste', 'F.Mask'] : ['*.Cu', '*.Mask']);
		const allLayerNames = [...board.designSettings.layers.values()].map(d => d.name);

		const expanded: string[] = [];
		for (const name of names) {
			if (name.includes('*')) {
				const regex = new RegExp('^' + name.replace(/\*/g, '.*') + '$');
				expanded.push(...allLayerNames.filter(n => regex.test(n)));
			}
			else {
				expanded.push(name);
			}
		}

		for (const name of expanded) {
			const id = layerIdFromName(name);
			if (id === PcbLayerId.UNDEFINED) continue;
			const info = new PadLayerInfo();
			info.shape = pad.padstack.anchorShape;
			info.size = pad.padstack.anchorSize.clone();
			info.offset = pad.padstack.anchorOffset.clone();
			info.radiusRatio = pad.padstack.anchorRoundRectRadiusRatio;
			pad.padstack.setLayerInfo(id, info);
		}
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

	private buildTrackArc(board: Board, el: KicadElement): void {
		const arc = new TrackArc(board);
		this.applyNetCode(el, arc);
		const start = xyOf(el.findFirstChildByName?.('start'));
		const mid = xyOf(el.findFirstChildByName?.('mid'));
		const end = xyOf(el.findFirstChildByName?.('end'));
		if (start && mid && end) arc.setStartMidEnd(start.x, start.y, mid.x, mid.y, end.x, end.y);
		const w = el.findFirstChildByName?.('width') as any;
		if (w) arc.width = mmToIU(pcbIuScale, w.value ?? w.attributes?.[0]?.value ?? 0);
		this.applyLayer(el, arc);
		const u = this.uuidOf(el); if (u) arc.uuid = u;
		board.add(arc);
	}

	private buildVia(board: Board, el: KicadElement): void {
		const via = new Via(board);
		this.applyNetCode(el, via);
		// Via has no `pos0` (unlike Pad) — applyAtToTarget only sets that
		// field, so `(at x y)` is applied directly via setPosition() instead
		// (Track/Via's own start==end position accessor).
		const at = xyOf(el.findFirstChildByName?.('at'));
		if (at) via.setPosition(new Vec2i(mmToIU(pcbIuScale, at.x), mmToIU(pcbIuScale, at.y)));
		const size = el.findFirstChildByName?.('size');
		if (size) via.width = mmToIU(pcbIuScale, Number(size.attributes?.[0]?.value ?? 0));
		const drill = el.findFirstChildByName?.('drill');
		if (drill) via.drill = mmToIU(pcbIuScale, Number(drill.attributes?.[0]?.value ?? 0));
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
				if (x !== undefined && y !== undefined) zone.outline.push(new Vec2i(mmToIU(pcbIuScale, Number(x)), mmToIU(pcbIuScale, Number(y))));
			}
		}
		const prio = typeof zoneEl.getPriority === 'function' ? zoneEl.getPriority() : Number(el.findFirstChildByName?.('priority')?.attributes?.[0]?.value ?? 0);
		if (prio) zone.priority = prio;
		zone.locked = typeof zoneEl.isLocked === 'function' ? !!zoneEl.isLocked() : !!el.findFirstChildByName?.('locked');
		if (typeof zoneEl.getHatch === 'function') {
			const hatch = zoneEl.getHatch(); zone.hatchStyleName = hatch.style; zone.hatchPitch = mmToIU(pcbIuScale, hatch.pitchMm);
		}
		if (typeof zoneEl.getClearance === 'function') zone.localClearance = mmToIU(pcbIuScale, zoneEl.getClearance());
		const minThick = typeof zoneEl.getMinThickness === 'function' ? zoneEl.getMinThickness() : undefined;
		if (typeof minThick === 'number') zone.minThickness = mmToIU(pcbIuScale, minThick);
		const conn = el.findFirstChildByName?.('connect_pads');
		if (conn) {
			const mode = conn.attributes?.[0]?.value;
			if (mode === 'no' || mode === false) zone.padConnection = ZONE_CONNECTION.NONE;
			else if (mode === 'thermal') zone.padConnection = ZONE_CONNECTION.THERMAL;
			else if (mode === 'thru_hole_only') zone.padConnection = ZONE_CONNECTION.THT_THERMAL;
		}
		if (typeof zoneEl.getPadConnectionType === 'function') zone.setPadConnectionType(zoneEl.getPadConnectionType());
		const fill = el.findFirstChildByName?.('fill');
		if (fill) {
			if (fill.attributes?.[0]?.value === 'hatch') zone.fillMode = ZONE_FILL_MODE.HATCH_PATTERN;
		}
		if (typeof zoneEl.getThermalRelief === 'function') {
			const thermal = zoneEl.getThermalRelief(); zone.thermalGap = mmToIU(pcbIuScale, thermal.gapMm); zone.thermalSpokeWidth = mmToIU(pcbIuScale, thermal.spokeWidthMm);
		}
		if (typeof zoneEl.getCornerSmoothing === 'function') {
			const smoothing = zoneEl.getCornerSmoothing(); zone.setCornerSmoothing(smoothing.type, smoothing.radiusMm);
		}
		if (typeof zoneEl.getIslandRemovalMode === 'function') {
			const island = zoneEl.getIslandRemovalMode(); zone.setIslandRemovalMode(island.mode, island.areaMinMm);
		}
		if (typeof zoneEl.isRuleArea === 'function' && zoneEl.isRuleArea()) {
			zone.setKeepoutSettings(zoneEl.getKeepoutSettings());
		}
		zone.filled = typeof zoneEl.isFilled === 'function' ? !!zoneEl.isFilled() : false;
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

	/** `(group "name" (uuid ...) (members "uuid1" "uuid2" ...))` — same
	 *  grammar as the schematic side's SCH_GROUP (shared kicad-io
	 *  KicadElementGroup class). Two real call sites: a board-root group
	 *  (added to `board.drawings` — Board has no dedicated `groups` field
	 *  wired up yet, see BoardGroup.ts's own doc comment) and a group nested
	 *  INSIDE a `(footprint ...)` block, grouping the footprint's own
	 *  sub-items (confirmed in `jetson-agx-thor-baseboard.kicad_pcb`, 3
	 *  instances) — same grammar, different parent, so this just builds and
	 *  returns the item; each caller attaches it appropriately. Both were
	 *  previously entirely unparsed, silently dropping every group on save. */
	private buildGroup(parent: EdaItem, el: KicadElement): BoardGroup {
		const g = new BoardGroup(parent);
		g.groupName = (el as any).groupName ?? (el.attributes?.[0]?.value as string | undefined) ?? '';
		const lockedEl = el.findFirstChildByName?.('locked') as any;
		g.locked = lockedEl?.value === true || lockedEl?.attributes?.[0]?.value === 'yes' || lockedEl?.attributes?.[0]?.value === true;
		const membersEl = el.findFirstChildByName?.('members') as any;
		g.memberUuids = (membersEl?.attributes ?? []).map((a: any) => String(a.value));
		const u = this.uuidOf(el);
		if (u) g.uuid = u;
		return g;
	}

	/** `gr_line`/`gr_rect`/`gr_circle`/`gr_arc`/`gr_poly`/`gr_curve` — a
	 *  standalone board-level graphic. Geometry conventions per shape kind
	 *  are confirmed against kicad-io's own element classes (NOT assumed
	 *  from the schematic side, which differs): CIRCLE is `(center)/(end)`
	 *  — a point ON the circle, not a scalar radius; ARC is `(start)/(mid)/
	 *  (end)`; RECTANGLE/SEGMENT are `(start)/(end)`; POLY/BEZIER are
	 *  `(pts (xy ..)...)`. */
	private buildGraphicShape(board: Board, el: KicadElement): void {
		const s = this.buildGraphicShapeItem(board, el);
		if (s) board.add(s);
	}

	/** Shared shape-building core for board-root `gr_*` graphics AND pad
	 *  `(primitives ...)` sub-shapes (`gr_vector`/`gr_bbox` proxy tags only
	 *  appear inside the latter). Returns without adding to any parent. */
	private buildGraphicShapeItem(parent: EdaItem, el: KicadElement): BoardShape | null {
		const s = new BoardShape(parent);
		switch (el.name) {
			case 'gr_line': s.shapeKind = BoardShapeType.SEGMENT; break;
			case 'gr_rect': s.shapeKind = BoardShapeType.RECTANGLE; break;
			case 'gr_circle': s.shapeKind = BoardShapeType.CIRCLE; break;
			case 'gr_arc': s.shapeKind = BoardShapeType.ARC; break;
			case 'gr_poly': s.shapeKind = BoardShapeType.POLY; break;
			case 'gr_curve': s.shapeKind = BoardShapeType.BEZIER; break;
			case 'gr_ellipse': s.shapeKind = BoardShapeType.ELLIPSE; break;
			case 'gr_ellipse_arc': s.shapeKind = BoardShapeType.ELLIPSE_ARC; break;
			case 'gr_vector': s.shapeKind = BoardShapeType.SEGMENT; s.isProxyItem = true; break;
			case 'gr_bbox': s.shapeKind = BoardShapeType.RECTANGLE; s.isProxyItem = true; break;
			default: return null;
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
		else if (s.shapeKind === BoardShapeType.ELLIPSE || s.shapeKind === BoardShapeType.ELLIPSE_ARC) {
			const center = xyOf(el.findFirstChildByName?.('center'));
			if (center) s.ellipseCenter = new Vec2i(mmToIU(pcbIuScale, center.x), mmToIU(pcbIuScale, center.y));
			const majorEl = el.findFirstChildByName?.('major_radius') as any;
			s.ellipseMajorRadius = mmToIU(pcbIuScale, Number(majorEl?.value ?? majorEl?.attributes?.[0]?.value ?? 0));
			const minorEl = el.findFirstChildByName?.('minor_radius') as any;
			s.ellipseMinorRadius = mmToIU(pcbIuScale, Number(minorEl?.value ?? minorEl?.attributes?.[0]?.value ?? 0));
			const rotEl = el.findFirstChildByName?.('rotation_angle') as any;
			s.ellipseRotationDeg = Number(rotEl?.value ?? rotEl?.attributes?.[0]?.value ?? 0);
			if (s.shapeKind === BoardShapeType.ELLIPSE_ARC) {
				const startEl = el.findFirstChildByName?.('start_angle') as any;
				s.ellipseStartAngleDeg = Number(startEl?.value ?? startEl?.attributes?.[0]?.value ?? 0);
				const endEl = el.findFirstChildByName?.('end_angle') as any;
				s.ellipseEndAngleDeg = Number(endEl?.value ?? endEl?.attributes?.[0]?.value ?? 360);
			}
		}
		else {
			this.applyStartEnd(el, s);
		}
		this.applyStroke(el, s);
		this.applyFillMode(el, s);
		const lockedEl = el.findFirstChildByName?.('locked') as any;
		s.locked = lockedEl?.value === true || lockedEl?.attributes?.[0]?.value === 'yes'
			|| lockedEl?.attributes?.[0]?.value === true;
		this.applyLayer(el, s);
		this.applyNetCode(el, s);
		const u = this.uuidOf(el);
		if (u) s.uuid = u;
		return s;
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
		this.applyJustify(el.findFirstChildByName?.('effects'), t);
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
		this.applyJustify(el.findFirstChildByName?.('effects'), tb);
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

	/** `(table (column_count N)(layer ..)(border ..)(separators ..)
	 *  (column_widths ..)(row_heights ..)(cells (table_cell ..)...))` — same
	 *  grammar as the schematic side (see SchematicBuilder.parseTable's own
	 *  doc comment) except cells are PCB_TEXTBOX-shaped (`start`/`end`, not
	 *  `at`/`size`) and the table itself carries a board layer. Two real call
	 *  sites, same as buildGroup()/buildDimensionItem(): board-root AND
	 *  footprint-nested (confirmed in `embedded_table_rotated_legacy_v10.
	 *  kicad_pcb`) — UNLIKE dimension, a footprint-nested table stores
	 *  footprint-LOCAL coordinates (see Footprint.tables' own doc comment),
	 *  same convention as every other fp graphic. Returns without adding to
	 *  any parent. */
	private buildTable(parent: EdaItem, el: KicadElement): BoardTable {
		const t = new BoardTable(parent);
		const ccEl = el.findFirstChildByName?.('column_count') as any;
		const cc = ccEl?.value ?? ccEl?.attributes?.[0]?.value;
		if (typeof cc === 'number') t.columnCount = Math.max(1, Math.round(cc));
		const cwEl = el.findFirstChildByName?.('column_widths') as any;
		t.columnWidths = (cwEl?.attributes ?? []).map((a: any) => mmToIU(pcbIuScale, Number(a.value) || 0));
		const rhEl = el.findFirstChildByName?.('row_heights') as any;
		t.rowHeights = (rhEl?.attributes ?? []).map((a: any) => mmToIU(pcbIuScale, Number(a.value) || 0));
		this.applyLayer(el, t);
		const boolAttr = (owner: any, name: string): boolean => {
			const v = owner?.findFirstChildByName?.(name)?.attributes?.[0]?.value;
			return v === true || v === 'yes';
		};
		const border = el.findFirstChildByName?.('border') as any;
		if (border) {
			t.borderExternal = boolAttr(border, 'external');
			t.borderHeader = boolAttr(border, 'header');
			const strokeEl = border.findFirstChildByName?.('stroke') as any;
			if (strokeEl) {
				const w = strokeEl.findFirstChildByName?.('width')?.value;
				if (typeof w === 'number') t.borderStrokeWidth = mmToIU(pcbIuScale, w);
				const ty = strokeEl.findFirstChildByName?.('type')?.attributes?.[0]?.value;
				if (typeof ty === 'string') t.borderStrokeType = ty;
			}
		}
		const separators = el.findFirstChildByName?.('separators') as any;
		if (separators) {
			t.separatorRows = boolAttr(separators, 'rows');
			t.separatorCols = boolAttr(separators, 'cols');
			const strokeEl = separators.findFirstChildByName?.('stroke') as any;
			if (strokeEl) {
				const w = strokeEl.findFirstChildByName?.('width')?.value;
				if (typeof w === 'number') t.separatorStrokeWidth = mmToIU(pcbIuScale, w);
				const ty = strokeEl.findFirstChildByName?.('type')?.attributes?.[0]?.value;
				if (typeof ty === 'string') t.separatorStrokeType = ty;
			}
		}
		const cellsEl = el.findFirstChildByName?.('cells');
		for (const cellEl of (cellsEl?.children ?? []).filter(c => c.name === 'table_cell')) {
			t.cells.push(this.buildTableCell(t, cellEl));
		}
		const u = this.uuidOf(el);
		if (u) t.uuid = u;
		return t;
	}

	private buildTableCell(table: BoardTable, el: KicadElement): BoardTableCell {
		const c = new BoardTableCell(table);
		const anyEl = el as any;
		c.value = typeof anyEl.value === 'string' ? anyEl.value
			: (typeof el.attributes?.[0]?.value === 'string' ? el.attributes[0]!.value as string : '');
		const start = xyOf(el.findFirstChildByName?.('start'));
		const end = xyOf(el.findFirstChildByName?.('end'));
		if (start) c.start = new Vec2i(mmToIU(pcbIuScale, start.x), mmToIU(pcbIuScale, start.y));
		if (end) c.end = new Vec2i(mmToIU(pcbIuScale, end.x), mmToIU(pcbIuScale, end.y));
		const angleEl = el.findFirstChildByName?.('angle') as any;
		if (angleEl) c.angleDeg = angleEl.value ?? angleEl.attributes?.[0]?.value ?? 0;
		const spanEl = el.findFirstChildByName?.('span') as any;
		if (spanEl) {
			c.colSpan = Math.max(1, Number(spanEl.attributes?.[0]?.value) || 1);
			c.rowSpan = Math.max(1, Number(spanEl.attributes?.[1]?.value) || 1);
		}
		const marginsEl = el.findFirstChildByName?.('margins') as any;
		if (marginsEl) {
			const m = marginsEl.attributes ?? [];
			c.margins = [0, 1, 2, 3].map(i => typeof m[i]?.value === 'number' ? mmToIU(pcbIuScale, m[i].value as number) : 0) as
				[number, number, number, number];
		}
		this.applyFontEffects(el, c);
		this.applyJustify(el.findFirstChildByName?.('effects'), c);
		this.applyStroke(el, c);
		const borderEl = el.findFirstChildByName?.('border') as any;
		if (borderEl) c.border = borderEl.value === true || borderEl.attributes?.[0]?.value === true || borderEl.attributes?.[0]?.value === 'yes';
		const knockoutEl = el.findFirstChildByName?.('knockout') as any;
		if (knockoutEl) c.knockout = knockoutEl.value === true || knockoutEl.attributes?.[0]?.value === true || knockoutEl.attributes?.[0]?.value === 'yes';
		const u = this.uuidOf(el);
		if (u) c.uuid = u;
		return c;
	}

	/** `dimension` — ALIGNED/ORTHOGONAL/LEADER/CENTER/RADIAL. `format` is
	 *  entirely omitted for a `center` dimension, matching the real file. */
	private buildDimension(board: Board, el: KicadElement): void {
		board.add(this.buildDimensionItem(board, el));
	}

	/** Shared core for board-root dimensions AND footprint-embedded ones —
	 *  real KiCad parses both with the literal same function
	 *  (`parseDIMENSION`), only the parent differs; both store absolute board
	 *  coordinates (see Footprint.dimensions' own doc comment for why a
	 *  footprint-embedded one is NOT footprint-local like other fp graphics),
	 *  so no coordinate-frame handling differs between the two call sites
	 *  either. Returns without adding to any parent. */
	private buildDimensionItem(parent: EdaItem, el: KicadElement): BoardDimension {
		const d = new BoardDimension(parent);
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
		const lockedEl = el.findFirstChildByName?.('locked') as any;
		d.locked = lockedEl?.value === true || lockedEl?.attributes?.[0]?.value === 'yes'
			|| lockedEl?.attributes?.[0]?.value === true;
		const u = this.uuidOf(el);
		if (u) d.uuid = u;
		return d;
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

	/** `(effects (justify [left|right] [top|bottom]) ...)` — real KiCad omits
	 *  either/both tokens when centered on that axis. Mirrors `buildFootprintGraphic`'s
	 *  'fp_text' justify parsing (KicadElementJustify clears `.attributes`
	 *  into typed `.horizontal`/`.vertical`, same gotcha as everywhere else
	 *  this session) — shared here since `gr_text_box`/`fp_text_box` never
	 *  read justify at all before this, always defaulting to center. */
	private applyJustify(effects: KicadElement | undefined, target: { hJustify: -1 | 0 | 1; vJustify: -1 | 0 | 1; mirrored?: boolean }): void {
		const justifyEl = effects?.findFirstChildByName?.('justify') as any;
		if (!justifyEl) return;
		// KicadElementJustify.afterParse() clears `.attributes` into typed
		// `.horizontal`/`.vertical`/`.mirrored` (the LAST token, 'mirror', is
		// popped off before the remaining 1-2 tokens are classified — a lone
		// `(justify bottom)` is vertical-only, not mistaken for horizontal).
		if (justifyEl.horizontal !== undefined || justifyEl.vertical !== undefined || justifyEl.mirrored !== undefined) {
			if (justifyEl.horizontal === 'left') target.hJustify = -1;
			else if (justifyEl.horizontal === 'right') target.hJustify = 1;
			if (justifyEl.vertical === 'top') target.vJustify = -1;
			else if (justifyEl.vertical === 'bottom') target.vJustify = 1;
			if (justifyEl.mirrored === true && 'mirrored' in target) target.mirrored = true;
			return;
		}
		const vals: unknown[] = (justifyEl.attributes ?? []).map((a: any) => a.value);
		if (vals.includes('left')) target.hJustify = -1;
		else if (vals.includes('right')) target.hJustify = 1;
		if (vals.includes('top')) target.vJustify = -1;
		else if (vals.includes('bottom')) target.vJustify = 1;
		if (vals.includes('mirror') && 'mirrored' in target) target.mirrored = true;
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
		if ((font?.findFirstChildByName?.('bold') as any)?.value) target.isBold = true;
		if ((font?.findFirstChildByName?.('italic') as any)?.value) target.isItalic = true;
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
