/*
 * SchematicSerializer — Schematic model → KiCad S-expr text (the eeschema
 * side of Phase 2's serializer, mirroring sch_io_kicad_sexpr_plugin.cpp's
 * declaration order for the modeled item set).
 *
 * Copyright The KiCad Developers, see AUTHORS.txt for contributors.
 * GPL-2.0-or-later.
 */
import { Schematic } from './Schematic';
import { SchematicScreen } from './SchematicScreen';
import { LibSymbol } from './LibSymbol';
import { SchematicSymbol } from './SchematicSymbol';
import { SchField, TextAttrs, SchTextJustify, SchTextVJustify } from './SchText';
import { SchPin, rotationDegOf } from './SchPin';
import {
	SchWire, SchBusEntry, SchLabel, SchGlobalLabel, SchHierLabel, SchJunction, SchNoConnect,
	SchDirectiveLabel,
} from './ConnectionItems';
import { SchShape, SchShapeType } from './SchShape';
import { SchTextBox } from './SchTextBox';
import { SchImage } from './SchImage';
import { SchRuleArea } from './SchRuleArea';
import { SchGroup } from './SchGroup';
import { SchTable, SchTableCell } from './SchTable';
import { SchematicSheet } from './SchematicSheet';
import { iuToMM, schIuScale } from '../core/IuScale';
import { SchLayerId, getCanonicalElectricalTypeName, graphicShapeToName } from './types';

const MM = (iu: number) => iuToMM(schIuScale, iu);

function fmt(n: number): string {
	// Trim to KiCad's typical float output.
	return (Math.round(n * 1e6) / 1e6).toString();
}

function quote(s: string): string {
	return `"${ s.replace(/\\/g, '\\\\').replace(/"/g, '\\"') }"`;
}

export class SchematicSerializer {
	serialize(sch: Schematic): string {
		const L: string[] = [];
		L.push('(kicad_sch');
		L.push('\t(version 20230121)');
		L.push('\t(generator "eeschema")');
		L.push('\t(generator_version "10.0")');
		L.push(`\t(uuid "${ sch.uuid?.asString() ?? '' }")`);
		const screen = sch.rootSheet.screen;
		if (screen) L.push(`\t(paper "${ screen.page.name || 'A4' }")`);
		if (screen) this.writeTitleBlock(screen, L);
		this.writeLibSymbols(sch, L);
		if (screen) this.writeScreenItems(screen, L);
		L.push(')');
		return L.join('\n') + '\n';
	}

	private writeTitleBlock(screen: SchematicScreen, L: string[]): void {
		const tb = screen.titleBlock;
		L.push('\t(title_block');
		if (tb.title) L.push(`\t\t(title ${ quote(tb.title) })`);
		if (tb.date) L.push(`\t\t(date ${ quote(tb.date) })`);
		if (tb.rev) L.push(`\t\t(rev ${ quote(tb.rev) })`);
		if (tb.company) L.push(`\t\t(company ${ quote(tb.company) })`);
		for (const [index, text] of [...tb.comments.entries()].sort((a, b) => a[0] - b[0])) {
			L.push(`\t\t(comment ${ index } ${ quote(text) })`);
		}
		L.push('\t)');
	}

	private writeLibSymbols(sch: Schematic, L: string[]): void {
		if (sch.symbolLibs.size === 0) { L.push('\t(lib_symbols)'); return; }
		L.push('\t(lib_symbols');
		for (const sym of sch.symbolLibs.values()) {
			this.writeLibSymbol(sym, L);
		}
		L.push('\t)');
	}

	private writeLibSymbol(sym: LibSymbol, L: string[]): void {
		L.push(`\t\t(symbol "${ this.relax(sym.libId || sym.name) }"`);
		L.push(`\t\t\t(in_bom ${ sym.inBom ? 'yes' : 'no' })`);
		L.push(`\t\t\t(on_board ${ sym.onBoard ? 'yes' : 'no' })`);
		if (sym.derivedFrom) L.push(`\t\t\t(extends "${ sym.derivedFrom }")`);
		for (const f of sym.fields) {
			this.writeField(f, L, 3);
		}
		for (const p of sym.pins) {
			this.writePin(p, L);
		}
		for (const d of sym.drawings) {
			this.writeShape(d, L, 3);
		}
		L.push('\t\t)');
	}

	/** `(pin <electricalType> <shape> (at x y rot) (length L) [hide]
	 *  (name "N" (effects ...)) (number "N" (effects ...)))` — matches real
	 *  KiCad's format (confirmed against sch_io_kicad_sexpr_parser.cpp):
	 *  type/shape are bare tokens right after the tag, NOT `(type)`/`(shape)`
	 *  children; name/number ARE nested children, in that order, AFTER at/
	 *  length/hide. */
	private writePin(p: SchPin, L: string[], indent = 3): void {
		const pad = '\t'.repeat(indent);
		const rot = rotationDegOf(p.getPinOrientation());
		L.push(`${ pad }(pin ${ p.getTypeString() } ${ graphicShapeToName(p.shape) }`);
		L.push(`${ pad }\t(at ${ fmt(MM(p.pos.x)) } ${ fmt(MM(p.pos.y)) } ${ rot })`);
		L.push(`${ pad }\t(length ${ fmt(MM(p.length || 0)) })`);
		if (p.hidden) L.push(`${ pad }\thide`);
		L.push(`${ pad }\t(name "${ escapeName(p.name) }")`);
		L.push(`${ pad }\t(number "${ p.number }")`);
		L.push(`${ pad })`);
	}

	/** Ports the real per-kind sexpr shapes (confirmed against real KiCad
	 *  files, not just kicad-io's mixins): RECTANGLE is `(start)/(end)`,
	 *  CIRCLE is `(center)/(radius)` (a scalar, NOT a second point), ARC is
	 *  `(start)/(mid)/(end)`, POLY/SEGMENT/BEZIER are `(pts (xy ...) ...)`.
	 *  `includeUuid` is false for symbol-body shapes (no uuid in the file)
	 *  and true for standalone root-level shapes. */
	private writeShape(s: SchShape, L: string[], indent: number, includeUuid = false): void {
		const pad = '\t'.repeat(indent);
		L.push(`${ pad }(${ shapeName(s) }`);
		if (s.shapeKind === SchShapeType.RECTANGLE) {
			L.push(`${ pad }\t(start ${ fmt(MM(s.start.x)) } ${ fmt(MM(s.start.y)) })`);
			L.push(`${ pad }\t(end ${ fmt(MM(s.end.x)) } ${ fmt(MM(s.end.y)) })`);
		}
		else if (s.shapeKind === SchShapeType.CIRCLE) {
			const { center, radius } = { center: s.getCenter(), radius: s.getRadius() };
			L.push(`${ pad }\t(center ${ fmt(center.x) } ${ fmt(center.y) })`);
			L.push(`${ pad }\t(radius ${ fmt(radius) })`);
		}
		else if (s.shapeKind === SchShapeType.ARC) {
			const { start, mid, end } = s.getStartMidEnd();
			L.push(`${ pad }\t(start ${ fmt(start.x) } ${ fmt(start.y) })`);
			L.push(`${ pad }\t(mid ${ fmt(mid.x) } ${ fmt(mid.y) })`);
			L.push(`${ pad }\t(end ${ fmt(end.x) } ${ fmt(end.y) })`);
		}
		else {
			// SEGMENT/POLY/BEZIER — all point-list shapes.
			const pts = s.points.length ? s.points : [s.start, s.end];
			L.push(`${ pad }\t(pts`);
			for (const p of pts) L.push(`${ pad }\t\t(xy ${ fmt(MM(p.x)) } ${ fmt(MM(p.y)) })`);
			L.push(`${ pad }\t)`);
		}
		L.push(`${ pad }\t(stroke`);
		L.push(`${ pad }\t\t(width ${ fmt(MM(s.strokeWidth || 0)) })`);
		L.push(`${ pad }\t\t(type ${ s.strokeType || 'default' })`);
		if (s.strokeColor) {
			L.push(`${ pad }\t\t(color ${ s.strokeColor.r } ${ s.strokeColor.g } ${ s.strokeColor.b } ${ s.strokeColor.a })`);
		}
		L.push(`${ pad }\t)`);
		L.push(`${ pad }\t(fill`);
		L.push(`${ pad }\t\t(type ${ s.fillType })`);
		if (s.fillColor) {
			L.push(`${ pad }\t\t(color ${ s.fillColor.r } ${ s.fillColor.g } ${ s.fillColor.b } ${ s.fillColor.a })`);
		}
		L.push(`${ pad }\t)`);
		if (includeUuid) L.push(`${ pad }\t(uuid "${ s.uuid.asString() }")`);
		L.push(`${ pad })`);
	}

	private writeField(f: SchField, L: string[], indent: number): void {
		const pad = '\t'.repeat(indent);
		L.push(`${ pad }(property "${ escapeName(f.getName()) }" "${ f.text.text.replace(/"/g,'\\"') }"`);
		L.push(`${ pad }\t(at ${ fmt(MM(f.pos.x)) } ${ fmt(MM(f.pos.y)) } 0)`);
		L.push(`${ pad }\t(show_name ${ f.getName() ? 'yes' : 'no' })`);
		L.push(`${ pad }\t(effects`);
		L.push(`${ pad }\t\t(font`);
		L.push(`${ pad }\t\t\t(size ${ fmt(MM(f.text.size.x)) } ${ fmt(MM(f.text.size.y)) })`);
		L.push(`${ pad }\t\t)`);
		L.push(`${ pad }\t)`);
		L.push(`${ pad })`);
	}

	private writeScreenItems(screen: SchematicScreen, L: string[]): void {
		for (const item of screen.items) {
			if (item instanceof SchematicSymbol) {
				this.writePlacedSymbol(item, L);
			} else if (item instanceof SchBusEntry) {
				this.writeBusEntry(item, L);
			} else if (item instanceof SchWire) {
				this.writeWire(item, L);
			} else if (item instanceof SchJunction) {
				L.push('\t(junction'); L.push(`\t\t(at ${ fmt(MM(item.pos.x)) } ${ fmt(MM(item.pos.y)) })`); L.push('\t)');
			} else if (item instanceof SchNoConnect) {
				L.push('\t(no_connect'); L.push(`\t\t(at ${ fmt(MM(item.pos.x)) } ${ fmt(MM(item.pos.y)) })`); L.push('\t)');
			} else if (item instanceof SchGlobalLabel) {
				this.writeLabel('global_label', item, L);
			} else if (item instanceof SchLabel) {
				this.writeLabel('label', item, L);
			} else if (item instanceof SchHierLabel) {
				this.writeLabel('hierarchical_label', item, L);
			} else if (item instanceof SchTextBox) {
				this.writeTextBox(item, L);
			} else if (item instanceof SchImage) {
				this.writeImage(item, L);
			} else if (item instanceof SchDirectiveLabel) {
				this.writeNetclassFlag(item, L);
			} else if (item instanceof SchRuleArea) {
				this.writeRuleArea(item, L);
			} else if (item instanceof SchematicSheet) {
				this.writeSheet(item, L);
			} else if (item instanceof SchGroup) {
				this.writeGroup(item, L);
			} else if (item instanceof SchTable) {
				this.writeTable(item, L);
			} else if (item instanceof SchShape) {
				this.writeShape(item, L, 1, true);
			}
			// remaining item kinds (table, group, netclass_references) not
			// yet ported — see PLAN.md.
		}
	}

	private writeNetclassFlag(flag: SchDirectiveLabel, L: string[]): void {
		L.push('\t(netclass_flag ""');
		L.push(`\t\t(length ${ fmt(flag.getPinLength()) })`);
		L.push(`\t\t(shape ${ flag.shape })`);
		L.push(`\t\t(at ${ fmt(MM(flag.pos.x)) } ${ fmt(MM(flag.pos.y)) } ${ flag.rotationDeg || 0 })`);
		L.push('\t\t(effects');
		L.push('\t\t\t(font');
		L.push(`\t\t\t\t(size ${ fmt(MM(flag.text.size.x)) } ${ fmt(MM(flag.text.size.y)) })`);
		L.push('\t\t\t)');
		L.push('\t\t)');
		L.push(`\t\t(uuid "${ flag.uuid.asString() }")`);
		for (const p of flag.properties) this.writeField(p, L, 2);
		L.push('\t)');
	}

	private writeRuleArea(ra: SchRuleArea, L: string[]): void {
		L.push('\t(rule_area');
		L.push(`\t\t(exclude_from_sim ${ ra.excludeFromSim ? 'yes' : 'no' })`);
		L.push(`\t\t(in_bom ${ ra.inBom ? 'yes' : 'no' })`);
		L.push(`\t\t(on_board ${ ra.onBoard ? 'yes' : 'no' })`);
		L.push(`\t\t(dnp ${ ra.dnp ? 'yes' : 'no' })`);
		this.writeShape(ra.polyline, L, 2, true);
		L.push('\t)');
	}

	private writeTable(t: SchTable, L: string[]): void {
		L.push('\t(table');
		L.push(`\t\t(column_count ${ t.columnCount })`);
		L.push('\t\t(border');
		L.push(`\t\t\t(external ${ t.borderExternal ? 'yes' : 'no' })`);
		L.push(`\t\t\t(header ${ t.borderHeader ? 'yes' : 'no' })`);
		L.push('\t\t\t(stroke');
		L.push(`\t\t\t\t(width ${ fmt(MM(t.borderStrokeWidth)) })`);
		L.push(`\t\t\t\t(type ${ t.borderStrokeType })`);
		L.push('\t\t\t)');
		L.push('\t\t)');
		L.push('\t\t(separators');
		L.push(`\t\t\t(rows ${ t.separatorRows ? 'yes' : 'no' })`);
		L.push(`\t\t\t(cols ${ t.separatorCols ? 'yes' : 'no' })`);
		L.push('\t\t\t(stroke');
		L.push(`\t\t\t\t(width ${ fmt(MM(t.separatorStrokeWidth)) })`);
		L.push(`\t\t\t\t(type ${ t.separatorStrokeType })`);
		L.push('\t\t\t)');
		L.push('\t\t)');
		if (t.columnWidths.length) L.push(`\t\t(column_widths ${ t.columnWidths.map(w => fmt(MM(w))).join(' ') })`);
		if (t.rowHeights.length) L.push(`\t\t(row_heights ${ t.rowHeights.map(h => fmt(MM(h))).join(' ') })`);
		L.push('\t\t(cells');
		for (const c of t.cells) this.writeTableCell(c, L);
		L.push('\t\t)');
		L.push('\t)');
	}

	private writeTableCell(c: SchTableCell, L: string[]): void {
		L.push(`\t\t\t(table_cell ${ quote(c.getText()) }`);
		L.push('\t\t\t\t(exclude_from_sim no)');
		L.push(`\t\t\t\t(at ${ fmt(MM(c.pos.x)) } ${ fmt(MM(c.pos.y)) } ${ fmt(c.text.rotation || 0) })`);
		L.push(`\t\t\t\t(size ${ fmt(MM(c.size.x)) } ${ fmt(MM(c.size.y)) })`);
		L.push(`\t\t\t\t(margins ${ c.margins.map(m => fmt(MM(m))).join(' ') })`);
		L.push(`\t\t\t\t(span ${ c.colSpan } ${ c.rowSpan })`);
		L.push('\t\t\t\t(fill');
		L.push(`\t\t\t\t\t(type ${ c.fillType })`);
		if (c.fillColor) {
			L.push(`\t\t\t\t\t(color ${ c.fillColor.r } ${ c.fillColor.g } ${ c.fillColor.b } ${ c.fillColor.a })`);
		}
		L.push('\t\t\t\t)');
		L.push('\t\t\t\t(effects');
		L.push('\t\t\t\t\t(font');
		L.push(`\t\t\t\t\t\t(size ${ fmt(MM(c.text.size.x)) } ${ fmt(MM(c.text.size.y)) })`);
		L.push('\t\t\t\t\t)');
		L.push('\t\t\t\t)');
		L.push(`\t\t\t\t(uuid "${ c.uuid.asString() }")`);
		L.push('\t\t\t)');
	}

	private writeGroup(g: SchGroup, L: string[]): void {
		L.push(`\t(group ${ quote(g.groupName) }`);
		L.push(`\t\t(uuid "${ g.uuid.asString() }")`);
		if (g.locked) L.push('\t\t(locked yes)');
		if (g.memberUuids.length) {
			L.push(`\t\t(members ${ g.memberUuids.map(u => quote(u)).join(' ') })`);
		}
		L.push('\t)');
	}

	private writeSheet(sheet: SchematicSheet, L: string[]): void {
		L.push('\t(sheet');
		L.push(`\t\t(at ${ fmt(MM(sheet.pos.x)) } ${ fmt(MM(sheet.pos.y)) })`);
		L.push(`\t\t(size ${ fmt(MM(sheet.size.x)) } ${ fmt(MM(sheet.size.y)) })`);
		L.push(`\t\t(uuid "${ sheet.uuid.asString() }")`);
		for (const f of sheet.fields) this.writeField(f, L, 2);
		for (const p of sheet.pins) {
			L.push(`\t\t(pin ${ quote(p.getText()) } ${ p.type || 'passive' }`);
			L.push(`\t\t\t(at ${ fmt(MM(p.pos.x)) } ${ fmt(MM(p.pos.y)) } ${ p.rotationDeg || 0 })`);
			L.push(`\t\t\t(uuid "${ p.uuid.asString() }")`);
			L.push('\t\t)');
		}
		L.push('\t)');
	}

	private writeTextBox(tb: SchTextBox, L: string[]): void {
		L.push(`\t(text_box ${ quote(tb.getText()) }`);
		L.push(`\t\t(at ${ fmt(MM(tb.pos.x)) } ${ fmt(MM(tb.pos.y)) } ${ fmt(tb.text.rotation || 0) })`);
		L.push(`\t\t(size ${ fmt(MM(tb.size.x)) } ${ fmt(MM(tb.size.y)) })`);
		L.push('\t\t(stroke');
		L.push(`\t\t\t(width ${ fmt(MM(tb.strokeWidth || 0)) })`);
		L.push(`\t\t\t(type ${ tb.strokeType || 'default' })`);
		if (tb.strokeColor) {
			L.push(`\t\t\t(color ${ tb.strokeColor.r } ${ tb.strokeColor.g } ${ tb.strokeColor.b } ${ tb.strokeColor.a })`);
		}
		L.push('\t\t)');
		L.push('\t\t(fill');
		L.push(`\t\t\t(type ${ tb.fillType })`);
		if (tb.fillColor) {
			L.push(`\t\t\t(color ${ tb.fillColor.r } ${ tb.fillColor.g } ${ tb.fillColor.b } ${ tb.fillColor.a })`);
		}
		L.push('\t\t)');
		L.push('\t\t(effects');
		L.push('\t\t\t(font');
		L.push(`\t\t\t\t(size ${ fmt(MM(tb.text.size.x)) } ${ fmt(MM(tb.text.size.y)) })`);
		if (tb.text.isBold) L.push('\t\t\t\t(bold yes)');
		if (tb.text.isItalic) L.push('\t\t\t\t(italic yes)');
		L.push('\t\t\t)');
		const hJust = tb.text.hJustify === SchTextJustify.GR_TEXT_HJUSTIFY_LEFT ? 'left'
			: tb.text.hJustify === SchTextJustify.GR_TEXT_HJUSTIFY_RIGHT ? 'right' : null;
		const vJust = tb.text.vJustify === SchTextVJustify.GR_TEXT_VJUSTIFY_TOP ? 'top'
			: tb.text.vJustify === SchTextVJustify.GR_TEXT_VJUSTIFY_BOTTOM ? 'bottom' : null;
		if (hJust || vJust) {
			L.push(`\t\t\t(justify${ hJust ? ' ' + hJust : '' }${ vJust ? ' ' + vJust : '' })`);
		}
		L.push('\t\t)');
		L.push(`\t\t(uuid "${ tb.uuid.asString() }")`);
		L.push('\t)');
	}

	private writeImage(img: SchImage, L: string[]): void {
		L.push('\t(image');
		L.push(`\t\t(at ${ fmt(MM(img.pos.x)) } ${ fmt(MM(img.pos.y)) })`);
		if (img.scale !== 1) L.push(`\t\t(scale ${ fmt(img.scale) })`);
		L.push(`\t\t(uuid "${ img.uuid.asString() }")`);
		const base64 = btoa(img.data);
		const lines: string[] = [];
		for (let i = 0; i < base64.length; i += 76) lines.push(base64.slice(i, i + 76));
		if (lines.length === 0) lines.push('');
		if (lines.length === 1) {
			L.push(`\t\t(data "${ lines[0] }")`);
		} else {
			L.push(`\t\t(data "${ lines[0] }"`);
			for (let j = 1; j < lines.length; j++) L.push(`\t\t\t"${ lines[j] }"`);
			L.push('\t\t)');
		}
		L.push('\t)');
	}

	private writePlacedSymbol(s: SchematicSymbol, L: string[]): void {
		L.push('\t(symbol');
		L.push(`\t\t(lib_id "${ escapeName(s.libId) }")`);
		L.push(`\t\t(at ${ fmt(MM(s.pos.x)) } ${ fmt(MM(s.pos.y)) } ${ rotOf(s.transform) })`);
		L.push(`\t\t(unit ${ s.activeUnit || 1 })`);
		if (s.instances.length) {
			L.push('\t\t(instances');
			const proj = s.instances[0]!.projectName || 'Default';
			L.push(`\t\t\t(project ${ quote(proj === '' ? 'Default' : proj) }`);
			for (const inst of s.instances) {
				L.push(`\t\t\t\t(path ${ quote(inst.path) }`);
				L.push(`\t\t\t\t\t(reference ${ quote(inst.reference) })`);
				L.push(`\t\t\t\t\t(unit ${ inst.unit })`);
				L.push(`\t\t\t\t)`);
			}
			L.push('\t\t\t)');
			L.push('\t\t)');
		}
		for (const f of s.fields) {
			this.writeField(f, L, 2);
		}
		L.push('\t)');
	}

	private writeWire(w: SchWire, L: string[]): void {
		L.push(`\t(${ w.isBus ? 'bus' : 'wire' }`);
		L.push('\t\t(pts');
		const pts = w.points.length ? w.points : [w.start, w.end];
		const row: string[] = [];
		for (const p of pts) {
			row.push(`(xy ${ fmt(MM(p.x)) } ${ fmt(MM(p.y)) })`);
		}
		L.push(`\t\t\t${ row.join(' ') }`);
		L.push('\t\t)');
		L.push('\t\t(stroke'); L.push('\t\t\t(width 0)'); L.push('\t\t\t(type default)'); L.push('\t\t)');
		L.push('\t)');
	}

	private writeBusEntry(be: SchBusEntry, L: string[]): void {
		L.push('\t(bus_entry');
		L.push(`\t\t(at ${ fmt(MM(be.start.x)) } ${ fmt(MM(be.start.y)) })`);
		L.push(`\t\t(size ${ fmt(MM(be.end.x - be.start.x)) } ${ fmt(MM(be.end.y - be.start.y)) })`);
		L.push('\t\t(stroke'); L.push(`\t\t\t(width ${ fmt(MM(be.strokeWidth || 0)) })`); L.push('\t\t\t(type default)'); L.push('\t\t)');
		L.push(`\t\t(uuid "${ be.uuid.asString() }")`);
		L.push('\t)');
	}

	private writeLabel(kind: string, label: SchLabel | SchGlobalLabel | SchHierLabel, L: string[]): void {
		L.push(`\t(${ kind } ${ quote(label.getText()) }`);
		const shp = (label as SchGlobalLabel).shape;
		if (kind === 'global_label' && shp && shp !== 'input') L.push(`\t\t(shape ${ shp })`);
		L.push(`\t\t(at ${ fmt(MM(label.pos.x)) } ${ fmt(MM(label.pos.y)) } ${ label.rotationDeg || 0 })`);
		L.push('\t\t(effects'); L.push('\t\t\t(font'); L.push(`\t\t\t\t(size ${ fmt(MM(label.text.size.x)) } ${ fmt(MM(label.text.size.y)) })`); L.push('\t\t\t)'); L.push('\t\t)');
		L.push('\t)');
	}

	/** The lib-relative name for a stored `Library:Name` libId. */
	private relax(libId: string): string {
		const i = libId.indexOf(':');
		return i >= 0 ? libId.slice(i + 1) : libId;
	}
}

function shapeName(s: SchShape): string {
	switch (s.shapeKind) {
		case SchShapeType.RECTANGLE: return 'rectangle';
		case SchShapeType.CIRCLE: return 'circle';
		case SchShapeType.ARC: return 'arc';
		case SchShapeType.BEZIER: return 'bezier';
		default: return 'polyline'; // SEGMENT/POLY — no distinct root-level "line" tag found in real files.
	}
}

function rotOf(t: { a: number; b: number; c: number; d: number }): number {
	if (t.a === 1 && t.b === 0 && t.c === 0 && t.d === 1) return 0;
	const cos = t.a, sin = t.b === 0 && t.c === 0 ? 0 : t.b;
	let deg = Math.round((Math.atan2(sin, cos) * 180) / Math.PI);
	if (deg < 0) deg += 360;
	return deg;
}

function escapeName(s: string): string {
	return s.replace(/"/g, '\\"');
}
