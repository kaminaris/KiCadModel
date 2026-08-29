/**
 * BoardSerializer — TS port of the write side of pcbnew/pcb_io_kicad_sexpr.cpp.
 * Emits a Board as KiCad S-expression text (mm, tab-indented), matching the
 * field order / formatting KiCad's `format(...)` methods produce so a saved
 * file round-trips and opens in real KiCad.
 *
 * Values are converted IU → mm here (via pcbIuScale), the inverse of
 * BoardBuilder's mm→IU.
 */
import { Board } from './Board';
import { Footprint, FpField } from './Footprint';
import type { FpGraphic } from './FpGraphic';
import { Pad } from './Pad';
import { PAD_SHAPE, PAD_ATTRIB, PAD_DRILL_SHAPE, ZONE_CONNECTION, CUSTOM_SHAPE_ZONE_MODE } from './Padstack';
import { Track, TrackArc, Via, ViaType } from './Track';
import { Zone, ZONE_FILL_MODE } from './Zone';
import { BoardShape, BoardShapeType } from './BoardShape';
import { BoardText } from './BoardText';
import { BoardTextBox } from './BoardTextBox';
import { BoardTable } from './BoardTable';
import { BoardTableCell } from './BoardTableCell';
import { BoardDimension } from './BoardDimension';
import { BoardGroup } from './BoardGroup';
import { BoardReferenceImage } from './BoardReferenceImage';
import { BoardBarcode } from './BoardBarcode';
import { iuToMM, pcbIuScale } from '../core/IuScale';
import { PcbLayerId } from '../core/types';
import { EdaItem } from '../core/EdaItem';

function indent(n: number): string {
	return '\t'.repeat(n);
}

/** Format an mm number like KiCad (trailing zeros trimmed). */
function mm(value: number): string {
	return value.toFixed(12).replace(/\.?0+$/, '') || '0';
}

/** Escapes embedded backslashes/quotes (backslash FIRST, so it doesn't
 *  double-escape the one just inserted for a literal quote — same order as
 *  the schematic serializer's `quote()`). Unescaped, any field text
 *  containing a literal `"` (e.g. a Description mentioning `2.5" header`)
 *  silently truncated the string at that quote and spilled the remainder as
 *  extra bare/literal attributes on re-parse — confirmed via a real
 *  GigaMicroEPCV2.kicad_pcb footprint property that crashed
 *  KicadElementProperty.afterParse() on round-trip before this fix. */
function quoted(s: string): string {
	return `"${ s.replace(/\\/g, '\\\\').replace(/"/g, '\\"') }"`;
}

const LAYER_NAME: Record<number, string> = {
	[PcbLayerId.F_Cu]: 'F.Cu', [PcbLayerId.B_Cu]: 'B.Cu', [PcbLayerId.In1_Cu]: 'In1.Cu',
	[PcbLayerId.In2_Cu]: 'In2.Cu', [PcbLayerId.In3_Cu]: 'In3.Cu', [PcbLayerId.In4_Cu]: 'In4.Cu',
	[PcbLayerId.In5_Cu]: 'In5.Cu', [PcbLayerId.In6_Cu]: 'In6.Cu', [PcbLayerId.In7_Cu]: 'In7.Cu',
	[PcbLayerId.In8_Cu]: 'In8.Cu', [PcbLayerId.In9_Cu]: 'In9.Cu', [PcbLayerId.In10_Cu]: 'In10.Cu',
	[PcbLayerId.F_Mask]: 'F.Mask', [PcbLayerId.B_Mask]: 'B.Mask',
	[PcbLayerId.F_SilkS]: 'F.SilkS', [PcbLayerId.B_SilkS]: 'B.SilkS',
	[PcbLayerId.F_Adhes]: 'F.Adhes', [PcbLayerId.B_Adhes]: 'B.Adhes',
	[PcbLayerId.F_Paste]: 'F.Paste', [PcbLayerId.B_Paste]: 'B.Paste',
	[PcbLayerId.Dwgs_User]: 'Dwgs.User', [PcbLayerId.Cmts_User]: 'Cmts.User',
	[PcbLayerId.Eco1_User]: 'Eco1.User', [PcbLayerId.Eco2_User]: 'Eco2.User',
	[PcbLayerId.Edge_Cuts]: 'Edge.Cuts', [PcbLayerId.Margin]: 'Margin',
	[PcbLayerId.F_CrtYd]: 'F.CrtYd', [PcbLayerId.B_CrtYd]: 'B.CrtYd',
	[PcbLayerId.F_Fab]: 'F.Fab', [PcbLayerId.B_Fab]: 'B.Fab', [PcbLayerId.Rescue]: 'Rescue',
	[PcbLayerId.User_1]: 'User.1', [PcbLayerId.User_2]: 'User.2', [PcbLayerId.User_3]: 'User.3', [PcbLayerId.User_4]: 'User.4',
	[PcbLayerId.User_5]: 'User.5', [PcbLayerId.User_6]: 'User.6', [PcbLayerId.User_7]: 'User.7', [PcbLayerId.User_8]: 'User.8',
	[PcbLayerId.User_9]: 'User.9', [PcbLayerId.User_10]: 'User.10',
};

function layerName(id: PcbLayerId): string {
	return LAYER_NAME[id] ?? String(id);
}

/** IU → mm formatted string. */
const M = (iu: number): string => mm(iuToMM(pcbIuScale, iu));

/** `(justify [left|right] [top|bottom])` — real KiCad omits a token when
 *  centered on that axis, and omits the whole block when both are centered.
 *  Returns e.g. `' left top'`, or `''` when there's nothing to write. */
function justifyTokens(hJustify: -1 | 0 | 1, vJustify: -1 | 0 | 1, mirrored = false): string {
	const h = hJustify === -1 ? ' left' : hJustify === 1 ? ' right' : '';
	const v = vJustify === -1 ? ' top' : vJustify === 1 ? ' bottom' : '';
	const m = mirrored ? ' mirror' : '';
	return h + v + m;
}

export class BoardSerializer {
	serialize(board: Board): string {
		const lines: string[] = [];
		lines.push(`(kicad_pcb`);
		lines.push(`\t(version 20241229)`);
		lines.push(`\t(generator ${ quoted(board.generator || 'pcbnew') })`);
		lines.push(`\t(generator_version ${ quoted('9.0') })`);
		lines.push(indent(1) + `(general`);
		lines.push(indent(2) + `(thickness ${ M(board.designSettings.boardThickness) })`);
		lines.push(indent(2) + `(legacy_teardrops no)`);
		lines.push(indent(1) + `)`);
		lines.push(`\t(paper ${ quoted(board.paper.paper) })`);
		this.writeLayers(board, lines);
		this.writeNets(board, lines);
		const { gridOrigin, auxOrigin } = board.designSettings;
		if (gridOrigin.x !== 0 || gridOrigin.y !== 0 || auxOrigin.x !== 0 || auxOrigin.y !== 0) {
			lines.push(`\t(setup`);
			if (gridOrigin.x !== 0 || gridOrigin.y !== 0) {
				lines.push(`\t\t(grid_origin ${ M(gridOrigin.x) } ${ M(gridOrigin.y) })`);
			}
			if (auxOrigin.x !== 0 || auxOrigin.y !== 0) {
				lines.push(`\t\t(aux_axis_origin ${ M(auxOrigin.x) } ${ M(auxOrigin.y) })`);
			}
			lines.push(`\t)`);
		}

		for (const fp of board.footprints) this.writeFootprint(fp, lines);
		for (const t of board.tracks) this.writeTrack(t, lines);
		for (const v of board.vias) this.writeVia(v, lines);
		for (const z of board.zones) this.writeZone(z, lines);
		for (const g of board.drawings) {
			if (!(g instanceof EdaItem)) continue;
			if (g instanceof BoardShape) this.writeGraphicShape(g, lines);
			else if (g instanceof BoardTextBox) this.writeGraphicTextBox(g, lines);
			else if (g instanceof BoardText) this.writeGraphicText(g, lines);
			else if (g instanceof BoardDimension) this.writeDimension(g, lines);
			else if (g instanceof BoardReferenceImage) this.writeReferenceImage(g, lines);
			else if (g instanceof BoardBarcode) this.writeBarcode(g, lines);
			else if (g instanceof BoardGroup) this.writeGroup(g, lines);
			else if (g instanceof BoardTable) this.writeTable(g, lines);
		}

		lines.push(`)`);
		return lines.join('\n') + '\n';
	}

	private writeReferenceImage(image: BoardReferenceImage, lines: string[]): void {
		lines.push(indent(1) + `(image`);
		lines.push(indent(2) + `(at ${ M(image.pos.x) } ${ M(image.pos.y) })`);
		lines.push(indent(2) + `(layer ${ quoted(layerName(image.getLayerId())) })`);
		if (image.imageScale !== 1) lines.push(indent(2) + `(scale ${ mm(image.imageScale) })`);
		if (image.locked) lines.push(indent(2) + `(locked yes)`);
		const base64 = btoa(image.data);
		const chunks = base64.match(/.{1,76}/g) ?? [''];
		if (chunks.length === 1) lines.push(indent(2) + `(data ${ quoted(chunks[0]!) })`);
		else {
			lines.push(indent(2) + `(data ${ quoted(chunks[0]!) }`);
			for (let i = 1; i < chunks.length; i++) lines.push(indent(3) + quoted(chunks[i]!));
			lines.push(indent(2) + `)`);
		}
		lines.push(indent(2) + `(uuid ${ quoted(image.uuid.asString()) })`);
		lines.push(indent(1) + `)`);
	}

	private writeBarcode(barcode: BoardBarcode, lines: string[]): void {
		lines.push(indent(1) + `(barcode`);
		if (barcode.locked) lines.push(indent(2) + `(locked yes)`);
		lines.push(indent(2) + `(at ${ M(barcode.pos.x) } ${ M(barcode.pos.y) } ${ mm(barcode.orientationDeg) })`);
		lines.push(indent(2) + `(layer ${ quoted(layerName(barcode.getLayerId())) })`);
		lines.push(indent(2) + `(size ${ M(barcode.size.x) } ${ M(barcode.size.y) })`);
		lines.push(indent(2) + `(text ${ quoted(barcode.text) })`);
		lines.push(indent(2) + `(text_height ${ M(barcode.textHeight) })`);
		lines.push(indent(2) + `(type ${ barcode.barcodeType })`);
		if (barcode.barcodeType === 'qr' || barcode.barcodeType === 'microqr') {
			lines.push(indent(2) + `(ecc_level ${ barcode.errorCorrection })`);
		}
		lines.push(indent(2) + `(hide ${ barcode.showText ? 'no' : 'yes' })`);
		lines.push(indent(2) + `(knockout ${ barcode.knockout ? 'yes' : 'no' })`);
		if (barcode.margin.x !== 0 || barcode.margin.y !== 0) {
			lines.push(indent(2) + `(margins ${ M(barcode.margin.x) } ${ M(barcode.margin.y) })`);
		}
		lines.push(indent(2) + `(uuid ${ quoted(barcode.uuid.asString()) })`);
		lines.push(indent(1) + `)`);
	}

	private writeLayers(board: Board, lines: string[]): void {
		lines.push(`\t(layers`);
		const copper = board.designSettings.copperLayers();
		const ordered: PcbLayerId[] = [
			...copper,
			PcbLayerId.F_Adhes, PcbLayerId.B_Adhes, PcbLayerId.F_Paste, PcbLayerId.B_Paste,
			PcbLayerId.F_SilkS, PcbLayerId.B_SilkS, PcbLayerId.F_Mask, PcbLayerId.B_Mask,
			PcbLayerId.Dwgs_User, PcbLayerId.Cmts_User, PcbLayerId.Eco1_User, PcbLayerId.Eco2_User,
			PcbLayerId.Edge_Cuts, PcbLayerId.Margin, PcbLayerId.B_CrtYd, PcbLayerId.F_CrtYd,
			PcbLayerId.B_Fab, PcbLayerId.F_Fab,
		];
		for (const id of ordered) {
			const def = board.designSettings.layers.get(id);
			if (!def) continue;
			const typeStr = def.name.endsWith('.Cu') ? 'signal' : 'user';
			const alias = def.userName ? ` ${ quoted(def.userName) }` : '';
			lines.push(`\t\t(${ def.number } ${ quoted(def.name) } ${ typeStr }${ alias })`);
		}
		lines.push(`\t)`);
	}

	private writeNets(board: Board, lines: string[]): void {
		for (const net of board.netInfo.all()) {
			lines.push(`\t(net ${ net.netCode } ${ quoted(net.netName) })`);
		}
	}

	private writeFootprint(fp: Footprint, lines: string[]): void {
		const libName = fp.footprintName || fp.libName || 'lib:footprint';
		lines.push(`\t(footprint ${ quoted(libName) }`);
		lines.push(`\t\t(layer ${ quoted(layerName(fp.getLayerId())) })`);
		lines.push(`\t\t(uuid ${ quoted(fp.uuid.asString()) })`);
		if (fp.locked) lines.push(`\t\t(locked yes)`);
		const t = fp.transform.translate;
		const rot = fp.transform.rotateDegrees;
		lines.push(`\t\t(at ${ M(t.x) } ${ M(t.y) }${ rot ? ` ${ mm(rot) }` : '' })`);
		for (const field of fp.fields) this.writeField(field, lines);
		for (const pad of fp.pads) this.writePad(pad, lines);
		for (const g of fp.drawings) this.writeFootprintGraphic(g, lines);
		for (const g of fp.groups) this.writeFootprintGroup(g, lines);
		for (const d of fp.dimensions) this.writeFootprintDimension(d, lines);
		for (const t of fp.tables) this.writeFootprintTable(t, lines);
		lines.push(`\t)`);
	}

	/** `fp_line`/`fp_rect`/`fp_circle`/`fp_arc`/`fp_poly`/`fp_curve`/`fp_text` —
	 *  footprint-body graphics, in the footprint's own local frame. Same
	 *  per-kind geometry conventions as writeGraphicShape's `gr_*`
	 *  counterparts. No uuid is emitted (real KiCad's own files always carry
	 *  one; the model's FpGraphic doesn't store one, same simplification
	 *  already accepted for FpField/writeField above — a real KiCad open
	 *  regenerates it). */
	private writeFootprintGraphic(g: FpGraphic, lines: string[]): void {
		if (g.kind === 'unknown') return;
		const tag = g.kind === 'line' ? 'fp_line' : g.kind === 'rect' ? 'fp_rect'
			: g.kind === 'circle' ? 'fp_circle' : g.kind === 'arc' ? 'fp_arc'
				: g.kind === 'poly' ? 'fp_poly' : g.kind === 'bezier' ? 'fp_curve' : 'fp_text';
		if (g.kind === 'text') {
			lines.push(`\t\t(fp_text user ${ quoted(g.text) }`);
			lines.push(`\t\t\t(at ${ M(g.pos0.x) } ${ M(g.pos0.y) }${ g.orientationDegrees ? ` ${ mm(g.orientationDegrees) }` : '' })`);
			lines.push(`\t\t\t(layer ${ quoted(layerName(g.layer)) })`);
			if (g.hide) lines.push(`\t\t\t(hide yes)`);
			const justify = (g.justifyX !== 'center' || g.justifyY !== 'center')
				? ` (justify${ g.justifyX !== 'center' ? ` ${ g.justifyX }` : '' }${ g.justifyY !== 'center' ? ` ${ g.justifyY }` : '' })` : '';
			lines.push(`\t\t\t(effects (font (size ${ M(g.fontSize.x) } ${ M(g.fontSize.y) })(thickness ${ M(g.fontThickness) }))${ justify })`);
			lines.push(`\t\t)`);
			return;
		}
		if (g.kind === 'textbox') {
			lines.push(`\t\t(fp_text_box ${ quoted(g.value) }`);
			lines.push(`\t\t\t(start ${ M(g.start.x) } ${ M(g.start.y) })`);
			lines.push(`\t\t\t(end ${ M(g.end.x) } ${ M(g.end.y) })`);
			if (g.angleDeg) lines.push(`\t\t\t(angle ${ mm(g.angleDeg) })`);
			lines.push(`\t\t\t(margins ${ g.margins.map(v => M(v)).join(' ') })`);
			lines.push(`\t\t\t(layer ${ quoted(layerName(g.layer)) })`);
			lines.push(`\t\t\t(effects`);
			lines.push(`\t\t\t\t(font (size ${ M(g.fontSize.x) } ${ M(g.fontSize.y) }) (thickness ${ M(g.fontThickness) })${ g.isBold ? ' (bold yes)' : '' }${ g.isItalic ? ' (italic yes)' : '' })`);
			const justify = justifyTokens(g.hJustify, g.vJustify);
			if (justify) lines.push(`\t\t\t\t(justify${ justify })`);
			lines.push(`\t\t\t)`);
			lines.push(`\t\t\t(border ${ g.border ? 'yes' : 'no' })`);
			lines.push(`\t\t\t(stroke (width ${ M(g.strokeWidth) }) (type ${ g.strokeType || 'default' }))`);
			lines.push(`\t\t\t(knockout ${ g.knockout ? 'yes' : 'no' })`);
			lines.push(`\t\t)`);
			return;
		}
		lines.push(`\t\t(${ tag }`);
		if (g.kind === 'circle') {
			lines.push(`\t\t\t(center ${ M(g.center.x) } ${ M(g.center.y) })`);
			lines.push(`\t\t\t(end ${ M(g.center.x + g.radius) } ${ M(g.center.y) })`);
		}
		else if (g.kind === 'arc') {
			lines.push(`\t\t\t(start ${ M(g.start.x) } ${ M(g.start.y) })`);
			lines.push(`\t\t\t(mid ${ M(g.mid.x) } ${ M(g.mid.y) })`);
			lines.push(`\t\t\t(end ${ M(g.end.x) } ${ M(g.end.y) })`);
		}
		else if (g.kind === 'poly' || g.kind === 'bezier') {
			lines.push(`\t\t\t(pts${ g.points.map(p => ` (xy ${ M(p.x) } ${ M(p.y) })`).join('') })`);
		}
		else {
			lines.push(`\t\t\t(start ${ M(g.start.x) } ${ M(g.start.y) })`);
			lines.push(`\t\t\t(end ${ M(g.end.x) } ${ M(g.end.y) })`);
		}
		lines.push(`\t\t\t(stroke (width ${ M(g.width) }) (type solid))`);
		if (g.kind !== 'line' && g.kind !== 'arc' && g.kind !== 'bezier') {
			lines.push(`\t\t\t(fill ${ g.filled ? 'yes' : 'no' })`);
		}
		lines.push(`\t\t\t(layer ${ quoted(layerName(g.layer)) })`);
		lines.push(`\t\t)`);
	}

	private writeField(field: FpField, lines: string[]): void {
		lines.push(`\t\t(property ${ quoted(field.name) } ${ quoted(field.text) }`);
		lines.push(`\t\t\t(at ${ M(field.pos0.x) } ${ M(field.pos0.y) }${ field.orientationDegrees ? ` ${ mm(field.orientationDegrees) }` : '' })`);
		lines.push(`\t\t\t(layer ${ quoted(layerName(field.layer)) })`);
		if (field.hide) lines.push(`\t\t\t(hide yes)`);
		lines.push(`\t\t\t(effects (font (size ${ M(field.fontSize.x) } ${ M(field.fontSize.y) })(thickness ${ M(field.fontThickness) })))`);
		lines.push(`\t\t)`);
	}

	private writePad(pad: Pad, lines: string[]): void {
		const attrStr: Record<PAD_ATTRIB, string> = {
			[PAD_ATTRIB.PTH]: 'thru_hole', [PAD_ATTRIB.SMD]: 'smd', [PAD_ATTRIB.CONNECT]: 'connect',
			[PAD_ATTRIB.NPTH]: 'np_thru_hole', [PAD_ATTRIB.HEATSINK]: 'heatsink', [PAD_ATTRIB.PRESSFIT]: 'pressfit',
		};
		const shapeStr: Record<PAD_SHAPE, string> = {
			[PAD_SHAPE.CIRCLE]: 'circle', [PAD_SHAPE.RECTANGLE]: 'rect', [PAD_SHAPE.OVAL]: 'oval',
			[PAD_SHAPE.TRAPEZOID]: 'trapezoid', [PAD_SHAPE.CHAMFERED_RECT]: 'roundrect',
			[PAD_SHAPE.ROUNDRECT]: 'roundrect', [PAD_SHAPE.CUSTOM]: 'custom',
		};
		lines.push(`\t\t(pad ${ quoted(pad.number) } ${ attrStr[pad.attribute] ?? 'smd' } ${ shapeStr[pad.padstack.anchorShape] ?? 'circle' }`);
		lines.push(`\t\t\t(at ${ M(pad.pos0.x) } ${ M(pad.pos0.y) }${ pad.orientationDegrees ? ` ${ mm(pad.orientationDegrees) }` : '' })`);
		lines.push(`\t\t\t(size ${ M(pad.padstack.anchorSize.x) } ${ M(pad.padstack.anchorSize.y) })`);
		if (pad.drillSize.x > 0 || pad.drillSize.y > 0) {
			const oval = pad.drillShape === PAD_DRILL_SHAPE.OBLONG ? ' oval' : '';
			const y = pad.drillSize.y && pad.drillSize.y !== pad.drillSize.x ? ` ${ M(pad.drillSize.y) }` : '';
			lines.push(`\t\t\t(drill${ oval } ${ M(pad.drillSize.x) }${ y })`);
		}
		const layers = pad.padstack.layerSet().seq();
		lines.push(`\t\t\t(layers${ layers.map(l => ` ${ quoted(layerName(l)) }`).join('') })`);
		if (pad.zoneConnectionOverride !== null && pad.zoneConnectionOverride !== ZONE_CONNECTION.INHERIT) {
			const zc = pad.zoneConnectionOverride;
			const val = zc === ZONE_CONNECTION.NONE ? 0 : zc === ZONE_CONNECTION.THERMAL ? 3 : zc === ZONE_CONNECTION.THT_THERMAL ? 2 : 1;
			lines.push(`\t\t\t(zone_connect ${ val })`);
		}
		if (pad.getNetCode() > 1) {
			const netName = pad.getNetname();
			lines.push(`\t\t\t(net ${ pad.getNetCode() }${ netName ? ` ${ quoted(netName) }` : '' })`);
		}
		if (pad.padstack.anchorShape === PAD_SHAPE.CUSTOM) this.writePadOptionsAndPrimitives(pad, lines);
		lines.push(`\t\t\t(uuid ${ quoted(pad.uuid.asString()) })`);
		lines.push(`\t\t)`);
	}

	/** CUSTOM pad shape only — `(options (clearance ...)(anchor ...))` +
	 *  `(primitives gr_line/gr_arc/gr_circle/gr_rect/gr_poly/gr_curve/gr_bbox/
	 *  gr_vector ...)`, matching pcb_io_kicad_sexpr.cpp's formatPrimitives(). */
	private writePadOptionsAndPrimitives(pad: Pad, lines: string[]): void {
		const clearanceStr = pad.padstack.customShapeInZoneOpt === CUSTOM_SHAPE_ZONE_MODE.CONVEXHULL ? 'convexhull' : 'outline';
		const anchorStr = pad.padstack.customAnchorShape === PAD_SHAPE.RECTANGLE ? 'rect' : 'circle';
		lines.push(`\t\t\t(options (clearance ${ clearanceStr }) (anchor ${ anchorStr }))`);
		lines.push(`\t\t\t(primitives`);
		for (const s of pad.padstack.primitives) this.writePadPrimitiveShape(s, lines);
		lines.push(`\t\t\t)`);
	}

	private writePadPrimitiveShape(s: BoardShape, lines: string[]): void {
		const tag = s.shapeKind === BoardShapeType.RECTANGLE ? (s.isProxyItem ? 'gr_bbox' : 'gr_rect')
			: s.shapeKind === BoardShapeType.CIRCLE ? 'gr_circle'
				: s.shapeKind === BoardShapeType.ARC ? 'gr_arc'
					: s.shapeKind === BoardShapeType.BEZIER ? 'gr_curve'
						: s.shapeKind === BoardShapeType.POLY ? 'gr_poly'
							: (s.isProxyItem ? 'gr_vector' : 'gr_line');
		let geom: string;
		if (s.shapeKind === BoardShapeType.CIRCLE) {
			geom = `(center ${ M(s.start.x) } ${ M(s.start.y) }) (end ${ M(s.end.x) } ${ M(s.end.y) })`;
		}
		else if (s.shapeKind === BoardShapeType.ARC) {
			geom = `(start ${ M(s.start.x) } ${ M(s.start.y) }) (mid ${ M(s.mid.x) } ${ M(s.mid.y) }) (end ${ M(s.end.x) } ${ M(s.end.y) })`;
		}
		else if (s.shapeKind === BoardShapeType.POLY || s.shapeKind === BoardShapeType.BEZIER) {
			geom = `(pts${ s.points.map(p => ` (xy ${ M(p.x) } ${ M(p.y) })`).join('') })`;
		}
		else if (s.shapeKind === BoardShapeType.RECTANGLE) {
			geom = `(start ${ M(s.start.x) } ${ M(s.start.y) }) (end ${ M(s.end.x) } ${ M(s.end.y) })`;
			if (s.cornerRadius > 0) geom += ` (radius ${ M(s.cornerRadius) })`;
		}
		else {
			geom = `(start ${ M(s.start.x) } ${ M(s.start.y) }) (end ${ M(s.end.x) } ${ M(s.end.y) })`;
		}
		let trailer = '';
		if (!s.isProxyItem) trailer += ` (width ${ M(s.strokeWidth) })`;
		if (s.shapeKind === BoardShapeType.POLY || s.shapeKind === BoardShapeType.RECTANGLE || s.shapeKind === BoardShapeType.CIRCLE) {
			trailer += ` (fill ${ s.fillMode === 'yes' ? 'yes' : 'no' })`;
		}
		lines.push(`\t\t\t\t(${ tag } ${ geom }${ trailer })`);
	}

	private writeTrack(track: Track, lines: string[]): void {
		lines.push(track instanceof TrackArc ? `\t(arc` : `\t(segment`);
		lines.push(`\t\t(start ${ M(track.start.x) } ${ M(track.start.y) })`);
		if (track instanceof TrackArc) lines.push(`\t\t(mid ${ M(track.mid.x) } ${ M(track.mid.y) })`);
		lines.push(`\t\t(end ${ M(track.end.x) } ${ M(track.end.y) })`);
		lines.push(`\t\t(width ${ M(track.width) })`);
		lines.push(`\t\t(layer ${ quoted(layerName(track.getLayerId())) })`);
		const code = track.getNetCode();
		lines.push(`\t\t(net ${ code }${ track.getNetname() ? ` ${ quoted(track.getNetname()) }` : '' })`);
		lines.push(`\t\t(uuid ${ quoted(track.uuid.asString()) })`);
		lines.push(`\t)`);
	}

	private writeVia(via: Via, lines: string[]): void {
		lines.push(`\t(via`);
		const typeStr = via.viaType === ViaType.BLIND ? 'blind' : via.viaType === ViaType.BURIED ? 'buried' : via.viaType === ViaType.MICRO ? 'micro' : '';
		if (typeStr) lines.push(`\t\t${ typeStr }`);
		lines.push(`\t\t(at ${ M(via.start.x) } ${ M(via.start.y) })`);
		lines.push(`\t\t(size ${ M(via.width) })`);
		lines.push(`\t\t(drill ${ M(via.drill) })`);
		lines.push(`\t\t(layers ${ quoted(layerName(via.topLayer)) } ${ quoted(layerName(via.bottomLayer)) })`);
		const code = via.getNetCode();
		lines.push(`\t\t(net ${ code }${ via.getNetname() ? ` ${ quoted(via.getNetname()) }` : '' })`);
		lines.push(`\t\t(uuid ${ quoted(via.uuid.asString()) })`);
		lines.push(`\t)`);
	}

	private writeZone(zone: Zone, lines: string[]): void {
		lines.push(`\t(zone`);
		if (zone.locked) lines.push(`\t\t(locked yes)`);
		const netCode = zone.getNetCode();
		if (!zone.isKeepout) {
			lines.push(`\t\t(net ${ netCode })`);
			lines.push(`\t\t(net_name ${ quoted(zone.getNetname() || '') })`);
		}
		const layers = zone.layerSetInternal.seq();
		if (layers.length > 1) lines.push(`\t\t(layers${ layers.map(id => ` ${ quoted(layerName(id)) }`).join('') })`);
		else lines.push(`\t\t(layer ${ quoted(layerName(layers[0] ?? PcbLayerId.F_Cu)) })`);
		lines.push(`\t\t(uuid ${ quoted(zone.uuid.asString()) })`);
		if (zone.zoneName) lines.push(`\t\t(name ${ quoted(zone.zoneName) })`);
		lines.push(`\t\t(hatch ${ zone.hatchStyleName } ${ M(zone.hatchPitch) })`);
		if (zone.priority) lines.push(`\t\t(priority ${ zone.priority })`);
		if (zone.isKeepout) {
			const allowed = (blocked: boolean) => blocked ? 'not_allowed' : 'allowed';
			lines.push(`\t\t(keepout`);
			lines.push(`\t\t\t(tracks ${ allowed(zone.keepout.tracks) })`);
			lines.push(`\t\t\t(vias ${ allowed(zone.keepout.vias) })`);
			lines.push(`\t\t\t(pads ${ allowed(zone.keepout.pads) })`);
			lines.push(`\t\t\t(copperpour ${ allowed(zone.keepout.zoneFills) })`);
			lines.push(`\t\t\t(footprints ${ allowed(zone.keepout.footprints) })`);
			lines.push(`\t\t)`);
		}
		else {
			const conn = zone.padConnection === ZONE_CONNECTION.NONE ? ' no' : zone.padConnection === ZONE_CONNECTION.FULL ? ' yes' : zone.padConnection === ZONE_CONNECTION.THT_THERMAL ? ' thru_hole_only' : '';
			lines.push(`\t\t(connect_pads${ conn }`);
			if (zone.localClearance !== null) lines.push(`\t\t\t(clearance ${ M(zone.localClearance) })`);
			lines.push(`\t\t)`);
			lines.push(`\t\t(min_thickness ${ M(zone.minThickness) })`);
			lines.push(`\t\t(filled_areas_thickness no)`);
			lines.push(`\t\t(fill${ zone.filled ? ' yes' : '' }`);
			lines.push(`\t\t\t(thermal_gap ${ M(zone.thermalGap) })`);
			lines.push(`\t\t\t(thermal_bridge_width ${ M(zone.thermalSpokeWidth) })`);
			if (zone.cornerSmoothing !== 0) {
				lines.push(`\t\t\t(smoothing ${ zone.cornerSmoothing === 1 ? 'chamfer' : 'fillet' })`);
				lines.push(`\t\t\t(radius ${ M(zone.cornerSmoothingChamfer) })`);
			}
			if (zone.islandRemoval !== 0) lines.push(`\t\t\t(island_removal_mode ${ zone.islandRemoval })`);
			if (zone.islandRemoval === 2) lines.push(`\t\t\t(island_area_min ${ mm(zone.minIslandArea / (pcbIuScale.iuPerMM ** 2)) })`);
			lines.push(`\t\t)`);
		}
		lines.push(`\t\t(polygon`);
		lines.push(`\t\t\t(pts`);
		let buf = '';
		for (const p of zone.outline) {
			const entry = ` (xy ${ M(p.x) } ${ M(p.y) })`;
			if ((buf.trimStart().length + entry.length) > 150) {
				lines.push(`\t\t\t\t${ buf.trimStart() }`);
				buf = entry;
			}
			else {
				buf += entry;
			}
		}
		if (buf) lines.push(`\t\t\t\t${ buf.trimStart() }`);
		lines.push(`\t\t\t)`);
		lines.push(`\t\t)`);

		// Per-layer filled polygons (persisted like KiCad so a re-parse
		// yields the same fill inputs).
		for (const [layerId, regions] of zone.filledPolygons) {
			for (const region of regions) {
				lines.push(`\t\t(filled_polygon`);
				lines.push(`\t\t\t(layer ${ quoted(layerName(layerId)) })`);
				lines.push(`\t\t\t(pts`);
				let fillBuf = '';
				for (const p of region.outline) {
					const entry = ` (xy ${ M(p.x) } ${ M(p.y) })`;
					if ((fillBuf.trimStart().length + entry.length) > 150) {
						lines.push(`\t\t\t\t${ fillBuf.trimStart() }`);
						fillBuf = entry;
					}
					else {
						fillBuf += entry;
					}
				}
				if (fillBuf) lines.push(`\t\t\t\t${ fillBuf.trimStart() }`);
				lines.push(`\t\t\t)`);
				lines.push(`\t\t)`);
			}
		}

		lines.push(`\t)`);
	}

	/** `gr_line`/`gr_rect`/`gr_circle`/`gr_arc`/`gr_poly`/`gr_curve` — real
	 *  per-kind geometry (CIRCLE is `(center)/(end)`, ARC is `(start)/(mid)/
	 *  (end)`, POLY/BEZIER are `(pts ...)`), confirmed against kicad-io's
	 *  own element classes. */
	private writeGraphicShape(s: BoardShape, lines: string[]): void {
		const tag = s.shapeKind === BoardShapeType.RECTANGLE ? 'gr_rect'
			: s.shapeKind === BoardShapeType.CIRCLE ? 'gr_circle'
				: s.shapeKind === BoardShapeType.ARC ? 'gr_arc'
					: s.shapeKind === BoardShapeType.BEZIER ? 'gr_curve'
						: s.shapeKind === BoardShapeType.POLY ? 'gr_poly'
							: s.shapeKind === BoardShapeType.ELLIPSE ? 'gr_ellipse'
								: s.shapeKind === BoardShapeType.ELLIPSE_ARC ? 'gr_ellipse_arc' : 'gr_line';
		lines.push(`\t(${ tag }`);
		if (s.shapeKind === BoardShapeType.CIRCLE) {
			lines.push(`\t\t(center ${ M(s.start.x) } ${ M(s.start.y) })`);
			lines.push(`\t\t(end ${ M(s.end.x) } ${ M(s.end.y) })`);
		}
		else if (s.shapeKind === BoardShapeType.ARC) {
			lines.push(`\t\t(start ${ M(s.start.x) } ${ M(s.start.y) })`);
			lines.push(`\t\t(mid ${ M(s.mid.x) } ${ M(s.mid.y) })`);
			lines.push(`\t\t(end ${ M(s.end.x) } ${ M(s.end.y) })`);
		}
		else if (s.shapeKind === BoardShapeType.POLY || s.shapeKind === BoardShapeType.BEZIER) {
			lines.push(`\t\t(pts${ s.points.map(p => ` (xy ${ M(p.x) } ${ M(p.y) })`).join('') })`);
		}
		else if (s.shapeKind === BoardShapeType.ELLIPSE || s.shapeKind === BoardShapeType.ELLIPSE_ARC) {
			lines.push(`\t\t(center ${ M(s.ellipseCenter.x) } ${ M(s.ellipseCenter.y) })`);
			lines.push(`\t\t(major_radius ${ M(s.ellipseMajorRadius) })`);
			lines.push(`\t\t(minor_radius ${ M(s.ellipseMinorRadius) })`);
			lines.push(`\t\t(rotation_angle ${ mm(s.ellipseRotationDeg) })`);
			if (s.shapeKind === BoardShapeType.ELLIPSE_ARC) {
				lines.push(`\t\t(start_angle ${ mm(s.ellipseStartAngleDeg) })`);
				lines.push(`\t\t(end_angle ${ mm(s.ellipseEndAngleDeg) })`);
			}
		}
		else {
			lines.push(`\t\t(start ${ M(s.start.x) } ${ M(s.start.y) })`);
			lines.push(`\t\t(end ${ M(s.end.x) } ${ M(s.end.y) })`);
		}
		lines.push(`\t\t(stroke (width ${ M(s.strokeWidth) }) (type ${ s.strokeType || 'default' }))`);
		lines.push(`\t\t(fill ${ s.fillMode })`);
		if (s.locked) lines.push(`\t\t(locked yes)`);
		lines.push(`\t\t(layer ${ quoted(layerName(s.getLayerId())) })`);
		if (s.getNetCode() > 0) lines.push(`\t\t(net ${ s.getNetCode() })`);
		lines.push(`\t\t(uuid ${ quoted(s.uuid.asString()) })`);
		lines.push(`\t)`);
	}

	private writeGraphicText(t: BoardText, lines: string[]): void {
		lines.push(`\t(gr_text ${ quoted(t.value) }`);
		lines.push(`\t\t(at ${ M(t.pos.x) } ${ M(t.pos.y) }${ t.rotationDeg ? ` ${ mm(t.rotationDeg) }` : '' })`);
		lines.push(`\t\t(layer ${ quoted(layerName(t.getLayerId())) }${ t.knockout ? ' knockout' : '' })`);
		lines.push(`\t\t(uuid ${ quoted(t.uuid.asString()) })`);
		lines.push(`\t\t(effects`);
		lines.push(`\t\t\t(font (size ${ M(t.fontSize.x) } ${ M(t.fontSize.y) }) (thickness ${ M(t.fontThickness) })${ t.isBold ? ' (bold yes)' : '' }${ t.isItalic ? ' (italic yes)' : '' })`);
		const justify = justifyTokens(t.hJustify, t.vJustify, t.mirrored);
		if (justify) lines.push(`\t\t\t(justify${ justify })`);
		if (t.hidden) lines.push(`\t\t\t(hide yes)`);
		lines.push(`\t\t)`);
		lines.push(`\t)`);
	}

	private writeGraphicTextBox(tb: BoardTextBox, lines: string[]): void {
		lines.push(`\t(gr_text_box ${ quoted(tb.value) }`);
		lines.push(`\t\t(start ${ M(tb.start.x) } ${ M(tb.start.y) })`);
		lines.push(`\t\t(end ${ M(tb.end.x) } ${ M(tb.end.y) })`);
		if (tb.angleDeg) lines.push(`\t\t(angle ${ mm(tb.angleDeg) })`);
		lines.push(`\t\t(margins ${ tb.margins.map(v => M(v)).join(' ') })`);
		lines.push(`\t\t(layer ${ quoted(layerName(tb.getLayerId())) })`);
		lines.push(`\t\t(uuid ${ quoted(tb.uuid.asString()) })`);
		lines.push(`\t\t(effects`);
		lines.push(`\t\t\t(font (size ${ M(tb.fontSize.x) } ${ M(tb.fontSize.y) }) (thickness ${ M(tb.fontThickness) })${ tb.isBold ? ' (bold yes)' : '' }${ tb.isItalic ? ' (italic yes)' : '' })`);
		const justify = justifyTokens(tb.hJustify, tb.vJustify, tb.mirrored);
		if (justify) lines.push(`\t\t\t(justify${ justify })`);
		lines.push(`\t\t)`);
		lines.push(`\t\t(border ${ tb.border ? 'yes' : 'no' })`);
		lines.push(`\t\t(stroke (width ${ M(tb.strokeWidth) }) (type ${ tb.strokeType || 'default' }))`);
		lines.push(`\t\t(knockout ${ tb.knockout ? 'yes' : 'no' })`);
		lines.push(`\t)`);
	}

	/** `(table (column_count ..)(layer ..)(border ..)(separators ..)
	 *  (column_widths ..)(row_heights ..)(cells (table_cell ..)...))` — same
	 *  grammar as SchematicSerializer.writeTable, plus a board `(layer ...)`. */
	private writeTable(t: BoardTable, lines: string[]): void {
		lines.push(`\t(table`);
		lines.push(`\t\t(column_count ${ t.columnCount })`);
		lines.push(`\t\t(layer ${ quoted(layerName(t.getLayerId())) })`);
		lines.push(`\t\t(border`);
		lines.push(`\t\t\t(external ${ t.borderExternal ? 'yes' : 'no' })`);
		lines.push(`\t\t\t(header ${ t.borderHeader ? 'yes' : 'no' })`);
		lines.push(`\t\t\t(stroke (width ${ M(t.borderStrokeWidth) }) (type ${ t.borderStrokeType }))`);
		lines.push(`\t\t)`);
		lines.push(`\t\t(separators`);
		lines.push(`\t\t\t(rows ${ t.separatorRows ? 'yes' : 'no' })`);
		lines.push(`\t\t\t(cols ${ t.separatorCols ? 'yes' : 'no' })`);
		lines.push(`\t\t\t(stroke (width ${ M(t.separatorStrokeWidth) }) (type ${ t.separatorStrokeType }))`);
		lines.push(`\t\t)`);
		if (t.columnWidths.length) lines.push(`\t\t(column_widths ${ t.columnWidths.map(w => M(w)).join(' ') })`);
		if (t.rowHeights.length) lines.push(`\t\t(row_heights ${ t.rowHeights.map(h => M(h)).join(' ') })`);
		lines.push(`\t\t(uuid ${ quoted(t.uuid.asString()) })`);
		lines.push(`\t\t(cells`);
		for (const c of t.cells) this.writeTableCell(c, lines);
		lines.push(`\t\t)`);
		lines.push(`\t)`);
	}

	private writeTableCell(c: BoardTableCell, lines: string[]): void {
		lines.push(`\t\t\t(table_cell ${ quoted(c.value) }`);
		lines.push(`\t\t\t\t(start ${ M(c.start.x) } ${ M(c.start.y) })`);
		lines.push(`\t\t\t\t(end ${ M(c.end.x) } ${ M(c.end.y) })`);
		if (c.angleDeg) lines.push(`\t\t\t\t(angle ${ mm(c.angleDeg) })`);
		lines.push(`\t\t\t\t(margins ${ c.margins.map(v => M(v)).join(' ') })`);
		lines.push(`\t\t\t\t(uuid ${ quoted(c.uuid.asString()) })`);
		lines.push(`\t\t\t\t(effects`);
		lines.push(`\t\t\t\t\t(font (size ${ M(c.fontSize.x) } ${ M(c.fontSize.y) }) (thickness ${ M(c.fontThickness) })${ c.isBold ? ' (bold yes)' : '' }${ c.isItalic ? ' (italic yes)' : '' })`);
		const justify = justifyTokens(c.hJustify, c.vJustify);
		if (justify) lines.push(`\t\t\t\t\t(justify${ justify })`);
		lines.push(`\t\t\t\t)`);
		lines.push(`\t\t\t\t(border ${ c.border ? 'yes' : 'no' })`);
		lines.push(`\t\t\t\t(stroke (width ${ M(c.strokeWidth) }) (type ${ c.strokeType || 'default' }))`);
		lines.push(`\t\t\t\t(knockout ${ c.knockout ? 'yes' : 'no' })`);
		lines.push(`\t\t\t\t(span ${ c.colSpan } ${ c.rowSpan })`);
		lines.push(`\t\t\t)`);
	}

	private writeDimension(d: BoardDimension, lines: string[]): void {
		lines.push(`\t(dimension`);
		lines.push(`\t\t(type ${ d.dimType })`);
		lines.push(`\t\t(layer ${ quoted(layerName(d.getLayerId())) })`);
		lines.push(`\t\t(uuid ${ quoted(d.uuid.asString()) })`);
		if (d.locked) lines.push(`\t\t(locked yes)`);
		lines.push(`\t\t(pts (xy ${ M(d.points[0].x) } ${ M(d.points[0].y) }) (xy ${ M(d.points[1].x) } ${ M(d.points[1].y) }))`);
		if (d.height !== undefined) lines.push(`\t\t(height ${ M(d.height) })`);
		if (d.orientation !== undefined) lines.push(`\t\t(orientation ${ d.orientation })`);
		if (d.leaderLength !== undefined) lines.push(`\t\t(leader_length ${ M(d.leaderLength) })`);
		if (d.format) {
			const f = d.format;
			lines.push(`\t\t(format`);
			lines.push(`\t\t\t(prefix ${ quoted(f.prefix) })`);
			lines.push(`\t\t\t(suffix ${ quoted(f.suffix) })`);
			lines.push(`\t\t\t(units ${ ['inch', 'mils', 'mm', 'automatic'].indexOf(f.unitsMode) })`);
			lines.push(`\t\t\t(units_format ${ ['no_suffix', 'bare_suffix', 'paren_suffix'].indexOf(f.unitsFormat) })`);
			lines.push(`\t\t\t(precision ${ f.precision })`);
			if (f.overrideText !== undefined) lines.push(`\t\t\t(override_value ${ quoted(f.overrideText) })`);
			if (f.suppressZeroes) lines.push(`\t\t\t(suppress_zeroes yes)`);
			lines.push(`\t\t)`);
		}
		lines.push(`\t\t(style`);
		lines.push(`\t\t\t(thickness ${ M(d.style.thickness) })`);
		lines.push(`\t\t\t(arrow_length ${ M(d.style.arrowLength) })`);
		lines.push(`\t\t\t(text_position_mode ${ ['outside', 'inline', 'manual'].indexOf(d.style.textPositionMode) })`);
		if (d.dimType === 'aligned' || d.dimType === 'orthogonal') {
			lines.push(`\t\t\t(arrow_direction ${ d.style.arrowDirection })`);
			lines.push(`\t\t\t(extension_height ${ M(d.style.extensionHeight) })`);
		}
		lines.push(`\t\t\t(extension_offset ${ M(d.style.extensionOffset) })`);
		if (d.style.textFrame !== undefined) lines.push(`\t\t\t(text_frame ${ d.style.textFrame })`);
		if (d.style.keepTextAligned) lines.push(`\t\t\t(keep_text_aligned yes)`);
		lines.push(`\t\t)`);
		if (d.textValue !== undefined) {
			lines.push(`\t\t(gr_text ${ quoted(d.textValue) }`);
			lines.push(`\t\t\t(at ${ M(d.textPos.x) } ${ M(d.textPos.y) }${ d.textRotationDeg ? ` ${ mm(d.textRotationDeg) }` : '' })`);
			lines.push(`\t\t\t(layer ${ quoted(layerName(d.getLayerId())) })`);
			lines.push(`\t\t\t(uuid ${ quoted(d.uuid.asString()) })`);
			lines.push(`\t\t\t(effects`);
			lines.push(`\t\t\t\t(font (size ${ M(d.textFontSize.x) } ${ M(d.textFontSize.y) }) (thickness ${ M(d.textFontThickness) }))`);
			lines.push(`\t\t\t)`);
			lines.push(`\t\t)`);
		}
		lines.push(`\t)`);
	}

	/** Same grammar as writeTable()/writeTableCell() above, one indent level
	 *  deeper — a table nested inside a `(footprint ...)` block (see
	 *  buildTable()'s own doc comment on this second real call site). */
	private writeFootprintTable(t: BoardTable, lines: string[]): void {
		lines.push(`\t\t(table`);
		lines.push(`\t\t\t(column_count ${ t.columnCount })`);
		lines.push(`\t\t\t(layer ${ quoted(layerName(t.getLayerId())) })`);
		lines.push(`\t\t\t(border`);
		lines.push(`\t\t\t\t(external ${ t.borderExternal ? 'yes' : 'no' })`);
		lines.push(`\t\t\t\t(header ${ t.borderHeader ? 'yes' : 'no' })`);
		lines.push(`\t\t\t\t(stroke (width ${ M(t.borderStrokeWidth) }) (type ${ t.borderStrokeType }))`);
		lines.push(`\t\t\t)`);
		lines.push(`\t\t\t(separators`);
		lines.push(`\t\t\t\t(rows ${ t.separatorRows ? 'yes' : 'no' })`);
		lines.push(`\t\t\t\t(cols ${ t.separatorCols ? 'yes' : 'no' })`);
		lines.push(`\t\t\t\t(stroke (width ${ M(t.separatorStrokeWidth) }) (type ${ t.separatorStrokeType }))`);
		lines.push(`\t\t\t)`);
		if (t.columnWidths.length) lines.push(`\t\t\t(column_widths ${ t.columnWidths.map(w => M(w)).join(' ') })`);
		if (t.rowHeights.length) lines.push(`\t\t\t(row_heights ${ t.rowHeights.map(h => M(h)).join(' ') })`);
		lines.push(`\t\t\t(uuid ${ quoted(t.uuid.asString()) })`);
		lines.push(`\t\t\t(cells`);
		for (const c of t.cells) this.writeFootprintTableCell(c, lines);
		lines.push(`\t\t\t)`);
		lines.push(`\t\t)`);
	}

	private writeFootprintTableCell(c: BoardTableCell, lines: string[]): void {
		lines.push(`\t\t\t\t(table_cell ${ quoted(c.value) }`);
		lines.push(`\t\t\t\t\t(start ${ M(c.start.x) } ${ M(c.start.y) })`);
		lines.push(`\t\t\t\t\t(end ${ M(c.end.x) } ${ M(c.end.y) })`);
		if (c.angleDeg) lines.push(`\t\t\t\t\t(angle ${ mm(c.angleDeg) })`);
		lines.push(`\t\t\t\t\t(margins ${ c.margins.map(v => M(v)).join(' ') })`);
		lines.push(`\t\t\t\t\t(uuid ${ quoted(c.uuid.asString()) })`);
		lines.push(`\t\t\t\t\t(effects`);
		lines.push(`\t\t\t\t\t\t(font (size ${ M(c.fontSize.x) } ${ M(c.fontSize.y) }) (thickness ${ M(c.fontThickness) })${ c.isBold ? ' (bold yes)' : '' }${ c.isItalic ? ' (italic yes)' : '' })`);
		const justify = justifyTokens(c.hJustify, c.vJustify);
		if (justify) lines.push(`\t\t\t\t\t\t(justify${ justify })`);
		lines.push(`\t\t\t\t\t)`);
		lines.push(`\t\t\t\t\t(border ${ c.border ? 'yes' : 'no' })`);
		lines.push(`\t\t\t\t\t(stroke (width ${ M(c.strokeWidth) }) (type ${ c.strokeType || 'default' }))`);
		lines.push(`\t\t\t\t\t(knockout ${ c.knockout ? 'yes' : 'no' })`);
		lines.push(`\t\t\t\t\t(span ${ c.colSpan } ${ c.rowSpan })`);
		lines.push(`\t\t\t\t)`);
	}

	/** Same grammar as writeDimension() above, one indent level deeper — a
	 *  dimension nested inside a `(footprint ...)` block (see
	 *  buildDimensionItem()'s own doc comment on this second real call site). */
	private writeFootprintDimension(d: BoardDimension, lines: string[]): void {
		lines.push(`\t\t(dimension`);
		lines.push(`\t\t\t(type ${ d.dimType })`);
		lines.push(`\t\t\t(layer ${ quoted(layerName(d.getLayerId())) })`);
		lines.push(`\t\t\t(uuid ${ quoted(d.uuid.asString()) })`);
		lines.push(`\t\t\t(pts (xy ${ M(d.points[0].x) } ${ M(d.points[0].y) }) (xy ${ M(d.points[1].x) } ${ M(d.points[1].y) }))`);
		if (d.height !== undefined) lines.push(`\t\t\t(height ${ M(d.height) })`);
		if (d.orientation !== undefined) lines.push(`\t\t\t(orientation ${ d.orientation })`);
		if (d.leaderLength !== undefined) lines.push(`\t\t\t(leader_length ${ M(d.leaderLength) })`);
		if (d.format) {
			const f = d.format;
			lines.push(`\t\t\t(format`);
			lines.push(`\t\t\t\t(prefix ${ quoted(f.prefix) })`);
			lines.push(`\t\t\t\t(suffix ${ quoted(f.suffix) })`);
			lines.push(`\t\t\t\t(units ${ ['inch', 'mils', 'mm', 'automatic'].indexOf(f.unitsMode) })`);
			lines.push(`\t\t\t\t(units_format ${ ['no_suffix', 'bare_suffix', 'paren_suffix'].indexOf(f.unitsFormat) })`);
			lines.push(`\t\t\t\t(precision ${ f.precision })`);
			if (f.overrideText !== undefined) lines.push(`\t\t\t\t(override_value ${ quoted(f.overrideText) })`);
			if (f.suppressZeroes) lines.push(`\t\t\t\t(suppress_zeroes yes)`);
			lines.push(`\t\t\t)`);
		}
		lines.push(`\t\t\t(style`);
		lines.push(`\t\t\t\t(thickness ${ M(d.style.thickness) })`);
		lines.push(`\t\t\t\t(arrow_length ${ M(d.style.arrowLength) })`);
		lines.push(`\t\t\t\t(text_position_mode ${ ['outside', 'inline', 'manual'].indexOf(d.style.textPositionMode) })`);
		if (d.dimType === 'aligned' || d.dimType === 'orthogonal') {
			lines.push(`\t\t\t\t(arrow_direction ${ d.style.arrowDirection })`);
			lines.push(`\t\t\t\t(extension_height ${ M(d.style.extensionHeight) })`);
		}
		lines.push(`\t\t\t\t(extension_offset ${ M(d.style.extensionOffset) })`);
		if (d.style.textFrame !== undefined) lines.push(`\t\t\t\t(text_frame ${ d.style.textFrame })`);
		if (d.style.keepTextAligned) lines.push(`\t\t\t\t(keep_text_aligned yes)`);
		lines.push(`\t\t\t)`);
		if (d.textValue !== undefined) {
			lines.push(`\t\t\t(gr_text ${ quoted(d.textValue) }`);
			lines.push(`\t\t\t\t(at ${ M(d.textPos.x) } ${ M(d.textPos.y) }${ d.textRotationDeg ? ` ${ mm(d.textRotationDeg) }` : '' })`);
			lines.push(`\t\t\t\t(layer ${ quoted(layerName(d.getLayerId())) })`);
			lines.push(`\t\t\t\t(uuid ${ quoted(d.uuid.asString()) })`);
			lines.push(`\t\t\t\t(effects`);
			lines.push(`\t\t\t\t\t(font (size ${ M(d.textFontSize.x) } ${ M(d.textFontSize.y) }) (thickness ${ M(d.textFontThickness) }))`);
			lines.push(`\t\t\t\t)`);
			lines.push(`\t\t\t)`);
		}
		lines.push(`\t\t)`);
	}

	/** `(group "name" (uuid ...) (members "uuid1" "uuid2" ...))` — same
	 *  grammar as the schematic side's SchGroup writer. */
	private writeGroup(g: BoardGroup, lines: string[]): void {
		lines.push(`\t(group ${ quoted(g.groupName) }`);
		lines.push(`\t\t(uuid ${ quoted(g.uuid.asString()) })`);
		if (g.locked) lines.push(`\t\t(locked yes)`);
		if (g.memberUuids.length) {
			lines.push(`\t\t(members ${ g.memberUuids.map(u => quoted(u)).join(' ') })`);
		}
		lines.push(`\t)`);
	}

	/** Same grammar as writeGroup() above, one indent level deeper — a group
	 *  nested inside a `(footprint ...)` block (see buildGroup()'s own doc
	 *  comment on this second real call site). */
	private writeFootprintGroup(g: BoardGroup, lines: string[]): void {
		lines.push(`\t\t(group ${ quoted(g.groupName) }`);
		lines.push(`\t\t\t(uuid ${ quoted(g.uuid.asString()) })`);
		if (g.locked) lines.push(`\t\t\t(locked yes)`);
		if (g.memberUuids.length) {
			lines.push(`\t\t\t(members ${ g.memberUuids.map(u => quoted(u)).join(' ') })`);
		}
		lines.push(`\t\t)`);
	}
}
