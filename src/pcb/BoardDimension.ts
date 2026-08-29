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
	locked = false;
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
	override isLocked(): boolean { return this.locked; }
	override setLocked(locked: boolean): void { this.locked = locked; }
	override setLayer(layer: PcbLayerId | string): void {
		if (typeof layer !== 'string') {
			super.setLayer(layer);
			return;
		}
		const board = this.parent as any;
		const layerDef = [...(board?.designSettings?.layers?.values?.() ?? [])]
			.find((candidate: any) => candidate.name === layer);
		if (layerDef) super.setLayer(layerDef.number);
	}
	getBoundingBox(): Box2i { return Box2i.fromPoints(this.points); }
	move(v: Vec2i): void {
		this.points = [this.points[0].add(v), this.points[1].add(v)];
		this.textPos = this.textPos.add(v);
	}
	flip(_m: Vec2i, _lr: boolean): void { /* not modeled */ }

	// --- painter-compat accessors (mm) — matches buildDimension()'s reads --
	getPoints(): { x: number; y: number }[] { return this.points.map(p => ({ x: MM(p.x), y: MM(p.y) })); }
	setPoints(points: readonly { x: number; y: number }[]): void {
		if (points.length >= 2) this.points = [
			new Vec2i(Math.round(points[0]!.x * pcbIuScale.iuPerMM), Math.round(points[0]!.y * pcbIuScale.iuPerMM)),
			new Vec2i(Math.round(points[1]!.x * pcbIuScale.iuPerMM), Math.round(points[1]!.y * pcbIuScale.iuPerMM))
		];
	}
	getHeight(): number | undefined { return this.height !== undefined ? MM(this.height) : undefined; }
	setHeight(heightMm: number): void { this.height = Math.round(heightMm * pcbIuScale.iuPerMM); }
	getDimensionType(): string { return this.dimType; }
	setDimensionType(type: BoardDimensionType): void { this.dimType = type; }
	getOrientation(): number | undefined { return this.orientation; }
	setOrientation(orientation: number): void { this.orientation = orientation; }
	getLineThickness(): number { return MM(this.style.thickness); }
	getArrowLength(): number { return MM(this.style.arrowLength); }
	getArrowDirection(): 'outward' | 'inward' { return this.style.arrowDirection; }
	getExtensionOffset(): number { return MM(this.style.extensionOffset); }
	getExtensionHeight(): number { return MM(this.style.extensionHeight); }
	private ensureFormat(): BoardDimensionFormat {
		return this.format ??= { prefix: '', suffix: '', unitsMode: 'automatic', unitsFormat: 'bare_suffix', precision: 4, suppressZeroes: false };
	}
	getPrefix(): string { return this.ensureFormat().prefix; }
	setPrefix(value: string): void { this.ensureFormat().prefix = value; }
	getSuffix(): string { return this.ensureFormat().suffix; }
	setSuffix(value: string): void { this.ensureFormat().suffix = value; }
	getUnitsMode(): BoardDimensionUnitsMode { return this.ensureFormat().unitsMode; }
	setUnitsMode(value: BoardDimensionUnitsMode): void { this.ensureFormat().unitsMode = value; }
	getUnitsFormat(): BoardDimensionUnitsFormat { return this.ensureFormat().unitsFormat; }
	setUnitsFormat(value: BoardDimensionUnitsFormat): void { this.ensureFormat().unitsFormat = value; }
	getPrecision(): number { return this.ensureFormat().precision; }
	setPrecision(value: number): void { this.ensureFormat().precision = value; }
	getSuppressZeroes(): boolean { return this.ensureFormat().suppressZeroes; }
	setSuppressZeroes(value: boolean): void { this.ensureFormat().suppressZeroes = value; }
	getOverrideTextEnabled(): boolean { return this.ensureFormat().overrideText !== undefined; }
	setOverrideTextEnabled(enabled: boolean): void {
		const format = this.ensureFormat();
		if (enabled) format.overrideText ??= '';
		else delete format.overrideText;
	}
	getOverrideText(): string { return this.ensureFormat().overrideText ?? '' ; }
	setOverrideText(value: string): void { this.ensureFormat().overrideText = value; }
	setLineThickness(valueMm: number): void { this.style.thickness = Math.round(valueMm * pcbIuScale.iuPerMM); }
	setArrowLength(valueMm: number): void { this.style.arrowLength = Math.round(valueMm * pcbIuScale.iuPerMM); }
	setTextPositionMode(value: BoardDimensionTextPosition): void { this.style.textPositionMode = value; }
	setArrowDirection(value: 'outward' | 'inward'): void { this.style.arrowDirection = value; }
	setExtensionHeight(valueMm: number): void { this.style.extensionHeight = Math.round(valueMm * pcbIuScale.iuPerMM); }
	setExtensionOffset(valueMm: number): void { this.style.extensionOffset = Math.round(valueMm * pcbIuScale.iuPerMM); }
	getKeepTextAligned(): boolean { return this.style.keepTextAligned; }
	setKeepTextAligned(value: boolean): void { this.style.keepTextAligned = value; }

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
		c.locked = this.locked;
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
