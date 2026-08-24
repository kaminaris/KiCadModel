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
import { PAD_SHAPE, PAD_ATTRIB, PAD_DRILL_SHAPE, ZONE_CONNECTION } from './Padstack';
import { Track, Via, ViaType } from './Track';
import { Zone, ZONE_FILL_MODE } from './Zone';
import { BoardShape, BoardShapeType } from './BoardShape';
import { BoardText } from './BoardText';
import { BoardTextBox } from './BoardTextBox';
import { BoardDimension } from './BoardDimension';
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
	[PcbLayerId.F_Fab]: 'F.Fab', [PcbLayerId.B_Fab]: 'B.Fab',
	[PcbLayerId.User_1]: 'User.1', [PcbLayerId.User_2]: 'User.2', [PcbLayerId.User_3]: 'User.3', [PcbLayerId.User_4]: 'User.4',
};

function layerName(id: PcbLayerId): string {
	return LAYER_NAME[id] ?? String(id);
}

/** IU → mm formatted string. */
const M = (iu: number): string => mm(iuToMM(pcbIuScale, iu));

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
		}

		lines.push(`)`);
		return lines.join('\n') + '\n';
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
		const t = fp.transform.translate;
		const rot = fp.transform.rotateDegrees;
		lines.push(`\t\t(at ${ M(t.x) } ${ M(t.y) }${ rot ? ` ${ mm(rot) }` : '' })`);
		for (const field of fp.fields) this.writeField(field, lines);
		for (const pad of fp.pads) this.writePad(pad, lines);
		for (const g of fp.drawings) this.writeFootprintGraphic(g, lines);
		lines.push(`\t)`);
	}

	/** `fp_line`/`fp_rect`/`fp_circle`/`fp_arc`/`fp_poly`/`fp_text` — footprint-
	 *  body graphics, in the footprint's own local frame. Same per-kind
	 *  geometry conventions as writeGraphicShape's `gr_*` counterparts. No
	 *  uuid is emitted (real KiCad's own files always carry one; the model's
	 *  FpGraphic doesn't store one, same simplification already accepted for
	 *  FpField/writeField above — a real KiCad open regenerates it). */
	private writeFootprintGraphic(g: FpGraphic, lines: string[]): void {
		if (g.kind === 'unknown') return;
		const tag = g.kind === 'line' ? 'fp_line' : g.kind === 'rect' ? 'fp_rect'
			: g.kind === 'circle' ? 'fp_circle' : g.kind === 'arc' ? 'fp_arc'
				: g.kind === 'poly' ? 'fp_poly' : 'fp_text';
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
		else if (g.kind === 'poly') {
			lines.push(`\t\t\t(pts${ g.points.map(p => ` (xy ${ M(p.x) } ${ M(p.y) })`).join('') })`);
		}
		else {
			lines.push(`\t\t\t(start ${ M(g.start.x) } ${ M(g.start.y) })`);
			lines.push(`\t\t\t(end ${ M(g.end.x) } ${ M(g.end.y) })`);
		}
		lines.push(`\t\t\t(stroke (width ${ M(g.width) }) (type solid))`);
		if (g.kind !== 'line' && g.kind !== 'arc') {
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
		if (pad.netInfoRef && pad.netInfoRef.netCode > 1) {
			lines.push(`\t\t\t(net ${ pad.netInfoRef.netCode }${ pad.netInfoRef.netName ? ` ${ quoted(pad.netInfoRef.netName) }` : '' })`);
		}
		lines.push(`\t\t\t(uuid ${ quoted(pad.uuid.asString()) })`);
		lines.push(`\t\t)`);
	}

	private writeTrack(track: Track, lines: string[]): void {
		lines.push(`\t(segment`);
		lines.push(`\t\t(start ${ M(track.start.x) } ${ M(track.start.y) })`);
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
		const netCode = zone.getNetCode();
		if (netCode > 0) lines.push(`\t\t(net ${ netCode })`);
		lines.push(`\t\t(net_name ${ quoted(zone.getNetname() || '') })`);
		lines.push(`\t\t(layer ${ quoted(layerName(zone.layerSetInternal.seq()[0] ?? PcbLayerId.F_Cu)) })`);
		lines.push(`\t\t(uuid ${ quoted(zone.uuid.asString()) })`);
		lines.push(`\t\t(hatch edge ${ M(0.5 * 1e6) })`);
		if (zone.priority) lines.push(`\t\t(priority ${ zone.priority })`);
		const conn = zone.padConnection === ZONE_CONNECTION.THERMAL ? 'thermal' : zone.padConnection === ZONE_CONNECTION.NONE ? 'no' : zone.padConnection === ZONE_CONNECTION.THT_THERMAL ? 'thru_hole_only' : 'yes';
		lines.push(`\t\t(connect_pads ${ conn }`);
		if (zone.localClearance) lines.push(`\t\t\t(clearance ${ M(zone.localClearance) })`);
		lines.push(`\t\t)`);
		lines.push(`\t\t(min_thickness ${ M(zone.minThickness) })`);
		lines.push(`\t\t(filled_areas_thickness no)`);
		lines.push(`\t\t(fill yes`);
		lines.push(`\t\t\t(thermal_gap 0.5)`);
		lines.push(`\t\t\t(thermal_bridge_width 0.5)`);
		lines.push(`\t\t)`);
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
						: s.shapeKind === BoardShapeType.POLY ? 'gr_poly' : 'gr_line';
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
		else {
			lines.push(`\t\t(start ${ M(s.start.x) } ${ M(s.start.y) })`);
			lines.push(`\t\t(end ${ M(s.end.x) } ${ M(s.end.y) })`);
		}
		lines.push(`\t\t(stroke (width ${ M(s.strokeWidth) }) (type ${ s.strokeType || 'default' }))`);
		lines.push(`\t\t(fill ${ s.fillMode })`);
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
		lines.push(`\t\t)`);
		lines.push(`\t\t(border ${ tb.border ? 'yes' : 'no' })`);
		lines.push(`\t\t(stroke (width ${ M(tb.strokeWidth) }) (type ${ tb.strokeType || 'default' }))`);
		lines.push(`\t\t(knockout ${ tb.knockout ? 'yes' : 'no' })`);
		lines.push(`\t)`);
	}

	private writeDimension(d: BoardDimension, lines: string[]): void {
		lines.push(`\t(dimension`);
		lines.push(`\t\t(type ${ d.dimType })`);
		lines.push(`\t\t(layer ${ quoted(layerName(d.getLayerId())) })`);
		lines.push(`\t\t(uuid ${ quoted(d.uuid.asString()) })`);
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
}
