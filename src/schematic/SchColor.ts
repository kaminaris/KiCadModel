/*
 * Shared fill/stroke color plumbing for schematic items (KicadElementFill /
 * KicadElementStroke / KicadElementColor parity) — used by any item that
 * carries a `(fill (type ...) (color r g b a))` or `(stroke ... (color ...))`
 * child: SchShape, SchTextBox, SchTable/SchTableCell.
 *
 * Copyright The KiCad Developers, see AUTHORS.txt for contributors.
 * GPL-2.0-or-later.
 */

/** `KicadFillType` parity (kicad-io's WithFill). */
export type SchFillType = 'none' | 'outline' | 'background' | 'color';

/** RGBA color as stored in the file; all-zero is KiCad's own COLOR4D
 *  ::UNSPECIFIED sentinel ("no explicit color"), not literal transparent. */
export interface SchRgba { r: number; g: number; b: number; a: number; }

/** Formats a stored color as a CSS `rgba()` string, or undefined when unset
 *  (matches getStrokeColorOverride()/getFillColorOverride()/getFontColorOverride()
 *  convention: null/undefined distinguishes "no color child" from "set"). */
export function rgbaCss(c: SchRgba | undefined): string | undefined {
	if (!c || (c.r === 0 && c.g === 0 && c.b === 0 && c.a === 0)) return undefined;
	return `rgba(${ c.r },${ c.g },${ c.b },${ c.a })`;
}
