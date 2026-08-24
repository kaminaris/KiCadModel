/**
 * BoardDimension — TS port of KiCad's PCB_DIMENSION_BASE + its 5 concrete
 * subtypes (pcbnew/pcb_dimension.h): ALIGNED/ORTHOGONAL/LEADER/CENTER/
 * RADIAL. Not BOARD_CONNECTED_ITEM (dimensions carry no net).
 *
 * `format`/`style` mirror kicad-io's KicadElementDimensionFormat/Style flat
 * fields (ground-truthed against `sch_io_kicad_sexpr_parser.cpp`'s pcb
 * counterpart and real files, not guessed): the file omits the whole
 * `format` block for a `center` dimension, and `leader`/`radial` carry a
 * couple of fields (`text_frame`/`leader_length`) kicad-io itself doesn't
 * give typed accessors for either — kept here as simple optional passthrough
 * fields so round-trip doesn't drop them, same spirit as everywhere else in
 * this migration.
 */
import { BoardItem } from './BoardItem';
import { KicadT, PcbLayerId } from '../core/types';
import { Vec2i } from '../core/Vec2i';
import { Box2i } from '../core/Box2i';
import { EdaItem } from '../core/EdaItem';
import { KicadUuid } from '../core/KicadUuid';
import { iuToMM, pcbIuScale } from '../core/IuScale';

const MM = (iu: number) => iuToMM(pcbIuScale, iu);

export type BoardDimensionType = 'aligned' | 'orthogonal' | 'leader' | 'center' | 'radial';
export type BoardDimensionUnitsMode = 'inch' | 'mils' | 'mm' | 'automatic';
export type BoardDimensionUnitsFormat = 'no_suffix' | 'bare_suffix' | 'paren_suffix';
export type BoardDimensionTextPosition = 'outside' | 'inline' | 'manual';

export interface BoardDimensionFormat {
	prefix: string;
	suffix: string;
	unitsMode: BoardDimensionUnitsMode;
	unitsFormat: BoardDimensionUnitsFormat;
	precision: number;
	overrideText?: string;
	suppressZeroes: boolean;
}

export interface BoardDimensionStyle {
	thickness: number; // IU
	arrowLength: number; // IU
	textPositionMode: BoardDimensionTextPosition;
	arrowDirection: 'outward' | 'inward';
	extensionHeight: number; // IU
	extensionOffset: number; // IU
	keepTextAligned: boolean;
	/** leader-only, kept as a raw pass-through (kicad-io has no typed accessor either). */
	textFrame?: number;
}

export class BoardDimension extends BoardItem {
	dimType: BoardDimensionType = 'orthogonal';
	points: [Vec2i, Vec2i] = [new Vec2i(0, 0), new Vec2i(0, 0)];
	/** aligned/orthogonal only. */
	height?: number; // IU
	/** orthogonal only: 0 = horizontal measurement, 1 = vertical. */
	orientation?: number;
	/** radial only, kept as a raw pass-through. */
	leaderLength?: number; // IU
	/** Omitted entirely for a `center` dimension, matching the real file format. */
	format?: BoardDimensionFormat;
	style: BoardDimensionStyle = {
		thickness: 100000, arrowLength: 1270000, textPositionMode: 'outside', arrowDirection: 'outward',
		extensionHeight: 500000, extensionOffset: 500000, keepTextAligned: true,
	};
	// Embedded gr_text (the displayed value) — absent for `center`.
	textValue?: string;
	textPos = new Vec2i(0, 0);
	textRotationDeg = 0;
	textFontSize = new Vec2i(1000000, 1000000); // IU
	textFontThickness = 150000; // IU

	constructor(parent: EdaItem | null = null, uuid?: KicadUuid) {
		super(KicadT.PCB_DIMENSION_T, parent, PcbLayerId.Dwgs_User, uuid);
	}

	getUuid(): string { return this.uuid.asString(); }
	getBoundingBox(): Box2i { return Box2i.fromPoints(this.points); }
	move(v: Vec2i): void {
		this.points = [this.points[0].add(v), this.points[1].add(v)];
		this.textPos = this.textPos.add(v);
	}
	flip(_m: Vec2i, _lr: boolean): void { /* not modeled */ }

	// --- painter-compat accessors (mm) — matches buildDimension()'s reads --
	getPoints(): { x: number; y: number }[] { return this.points.map(p => ({ x: MM(p.x), y: MM(p.y) })); }
	getHeight(): number | undefined { return this.height !== undefined ? MM(this.height) : undefined; }
	getDimensionType(): string { return this.dimType; }
	getOrientation(): number | undefined { return this.orientation; }
	getLineThickness(): number { return MM(this.style.thickness); }
	getArrowLength(): number { return MM(this.style.arrowLength); }
	getArrowDirection(): 'outward' | 'inward' { return this.style.arrowDirection; }
	getExtensionOffset(): number { return MM(this.style.extensionOffset); }
	getExtensionHeight(): number { return MM(this.style.extensionHeight); }

	/** Painter-compat shim for buildDimension()'s
	 *  `findFirstChildByClass(getGrTextClass())` lookup — returns a
	 *  lightweight object exposing the same duck-typed surface a real
	 *  gr_text AST element does (value/getOrigin/getFont/getAnchorPoint). */
	getTextItem(): { value: string; getOrigin(): { x: number; y: number; rotation: number }; getFont(): { height: number; thickness: number }; getAnchorPoint(): { x: number; y: number } } | null {
		if (this.textValue === undefined) return null;
		const value = this.textValue;
		const pos = this.textPos, rot = this.textRotationDeg, size = this.textFontSize, thickness = this.textFontThickness;
		return {
			value,
			getOrigin: () => ({ x: MM(pos.x), y: MM(pos.y), rotation: rot }),
			getFont: () => ({ height: MM(size.y || size.x) || 1, thickness: MM(thickness) || 0.15 }),
			getAnchorPoint: () => ({ x: 0.5, y: 0.5 }),
		};
	}

	clone(): BoardDimension {
		const c = new BoardDimension(this.parent, this.uuid);
		c.dimType = this.dimType;
		c.points = [this.points[0].clone(), this.points[1].clone()];
		c.height = this.height; c.orientation = this.orientation; c.leaderLength = this.leaderLength;
		c.format = this.format ? { ...this.format } : undefined;
		c.style = { ...this.style };
		c.textValue = this.textValue; c.textPos = this.textPos.clone(); c.textRotationDeg = this.textRotationDeg;
		c.textFontSize = this.textFontSize.clone(); c.textFontThickness = this.textFontThickness;
		c.setLayer(this.getLayerId());
		return c;
	}
}
