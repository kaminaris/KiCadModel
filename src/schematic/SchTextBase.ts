/*
 * SchTextBase — shared text-attribute/positioning base for SCH_TEXT-like
 * items (eeschema/eda_text.h's file-relevant state, ported once here rather
 * than per schematic text subclass). Text attributes (string, font,
 * visibility, orientation, justify) are shared by real text items and
 * fields — see SchText.ts / SchField.ts for the two concrete KiCad classes
 * that extend this.
 *
 * Copyright The KiCad Developers, see AUTHORS.txt for contributors.
 * GPL-2.0-or-later.
 */
import { SchematicItem } from './SchematicItem';
import { KicadT } from '../core/types';
import { Vec2i } from '../core/Vec2i';
import { Box2i } from '../core/Box2i';
import { iuToMM, mmToIU, schIuScale } from '../core/IuScale';

/** Horizontal text justification. */
export enum SchTextJustify {
	GR_TEXT_HJUSTIFY_LEFT = -1,
	GR_TEXT_HJUSTIFY_CENTER = 0,
	GR_TEXT_HJUSTIFY_RIGHT = 1,
}

export enum SchTextVJustify {
	GR_TEXT_VJUSTIFY_TOP = -1,
	GR_TEXT_VJUSTIFY_CENTER = 0,
	GR_TEXT_VJUSTIFY_BOTTOM = 1,
}

/** Common text attributes (mirror EDA_TEXT's file-relevant state). */
export class TextAttrs {
	text = '';
	/** Font size in IU (EDA_TEXT m_Size). */
	size = new Vec2i(1524000, 1524000); // default 1.524mm high
	/** Rotation in 10ths of a degree (EDA_TEXT m_TextThickness/m_Orient). */
	rotation = 0; // degrees
	hJustify = SchTextJustify.GR_TEXT_HJUSTIFY_LEFT;
	vJustify = SchTextVJustify.GR_TEXT_VJUSTIFY_BOTTOM;
	/** Visibility flag (file `hide`). */
	isVisible = true;
	isItalic = false;
	isBold = false;
	/** True for placeholder text that isn't rendered directly (power/derived). */
	isPower = false;
	/** True if the text is mirrored (flip). */
	isMirrored = false;
	/** Soft line wrap width in mm (EDA_TEXT m_LineSpacing). */
	lineSpacing = 1.0;
	/** Explicit stroke thickness in IU, when set via setFont()'s optional
	 *  5th arg — NOT read by getFont() (which always computes a value from
	 *  size/isBold, already-verified behavior this doesn't change), but
	 *  needed for setFont() to have somewhere to persist it. */
	thickness?: number;
	/** Per-item font color override (`(color r g b a)` inside `effects`). */
	fontColor?: import('./SchColor').SchRgba;

	cloneText(): TextAttrs {
		const t = new TextAttrs();
		t.text = this.text;
		t.size = this.size.clone();
		t.rotation = this.rotation;
		t.hJustify = this.hJustify;
		t.vJustify = this.vJustify;
		t.isVisible = this.isVisible;
		t.isItalic = this.isItalic;
		t.isBold = this.isBold;
		t.isPower = this.isPower;
		t.isMirrored = this.isMirrored;
		t.lineSpacing = this.lineSpacing;
		t.thickness = this.thickness;
		t.fontColor = this.fontColor ? { ...this.fontColor } : undefined;
		return t;
	}
}

/** Positioned + attributes base for SCH_TEXT-like items. */
export abstract class SchTextBase extends SchematicItem {
	text: TextAttrs;

	constructor(type: KicadT, parent: import('../core/EdaItem').EdaItem | null = null, layer?: import('./types').SchLayerId, uuid?: import('../core/KicadUuid').KicadUuid) {
		super(type, parent, layer, 0, 0, uuid);
		this.text = new TextAttrs();
	}

	getText(): string { return this.text.text; }
	setText(s: string): void { this.text.text = s; }

	// --- painter-compat accessors (mm) --------------------------------------
	// Schematic IU is 1e4/mm (SCH_IU_PER_MM), not the PCB scale (1e6) these
	// hardcoded — every SchText/SchField (symbol Reference/Value/custom
	// fields, plain root-level text) rendered 100x too close to the origin
	// on the model path. Found via a Phase 0 shadow-render diff (real pin/
	// wire endpoints failing to coincide, producing spurious dangling flags)
	// while chasing down the SAME bug in SchematicSymbol.getOrigin()/
	// SchPin.getOrigin() — this base class had it too.
	get value(): string { return this.text.text; }
	/** Setter parity for live editing — `renameLabel()` falls back to plain
	 *  `el.value = newText` assignment for any element without its own
	 *  `setName()` (root-level SchText/SchField; SchLabelBase overrides
	 *  setName() instead, see SchLabel.ts). */
	set value(v: string) { this.setText(v); }
	getOrigin(): { x: number; y: number; rotation: number } {
		return { x: iuToMM(schIuScale, this.pos.x), y: iuToMM(schIuScale, this.pos.y), rotation: this.text.rotation ?? 0 };
	}
	/** Setter parity for live editing (translateElementGeometry's generic
	 *  getOrigin/setOrigin drag path, and moveSymbolByRef's per-field
	 *  `prop.setOrigin()` reposition-on-symbol-rotate step) — same
	 *  only-touch-rotation-when-passed contract as kicad-io's
	 *  `WithOrigin.setOrigin()`. */
	setOrigin(x: number, y: number, rotation?: number): void {
		this.pos = new Vec2i(mmToIU(schIuScale, x), mmToIU(schIuScale, y));
		if (rotation !== undefined) this.text.rotation = rotation;
	}
	getUuid(): string { return this.uuid.asString(); }
	getFont(): { height: number; thickness: number; bold: boolean; italic: boolean } {
		const size = iuToMM(schIuScale, Math.max(this.text.size.x, this.text.size.y));
		return {
			height: size || 1.27,
			thickness: this.text.isBold ? size / 8 : 0.15,
			bold: this.text.isBold,
			italic: this.text.isItalic,
		};
	}
	/** Setter parity for live editing (property panel's Font section).
	 *  Matches kicad-io's `WithEffects.setFont(width,height,italic?,bold?,thickness?)`
	 *  exactly: italic/bold/thickness only touched when passed. */
	setFont(width: number, height: number, italic?: boolean, bold?: boolean, thickness?: number): void {
		this.text.size = new Vec2i(mmToIU(schIuScale, width), mmToIU(schIuScale, height));
		if (italic !== undefined) this.text.isItalic = italic;
		if (bold !== undefined) this.text.isBold = bold;
		if (thickness !== undefined) this.text.thickness = mmToIU(schIuScale, thickness);
	}
	/** Setter parity — matches kicad-io's `WithEffects.getFontColorOverride()`
	 *  (null, not undefined, distinguishes "no color set" — same
	 *  all-zero-is-unspecified convention as getStrokeColorOverride()). */
	getFontColorOverride(): string | null {
		const c = this.text.fontColor;
		if (!c || (c.r === 0 && c.g === 0 && c.b === 0 && c.a === 0)) return null;
		return `rgba(${ c.r }, ${ c.g }, ${ c.b }, ${ c.a })`;
	}
	/** Setter parity — matches kicad-io's `WithEffects.setFontColor(r,g,b,a)`. */
	setFontColor(r: number, g: number, b: number, a: number): void { this.text.fontColor = { r, g, b, a }; }
	getAnchorPoint(): { x: number; y: number } {
		return {
			x: this.text.hJustify === -1 ? 0 : this.text.hJustify === 1 ? 1 : 0.5,
			y: this.text.vJustify === -1 ? 0 : this.text.vJustify === 1 ? 1 : 0.5,
		};
	}

	getBoundingBox(): Box2i {
		// Approximate text extents from font size (KiCad uses glyph metrics).
		const w = Math.round(this.text.size.x * 0.6 * Math.max(1, this.text.text.length));
		return new Box2i(this.pos.x, this.pos.y - this.text.size.y, w, this.text.size.y);
	}
}
