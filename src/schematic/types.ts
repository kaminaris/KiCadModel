/*
 * Schematic enums and constants — port of eeschema/common layer constants,
 * common/pin_type.h and template_fieldnames.h.
 *
 * Copyright The KiCad Developers, see AUTHORS.txt for contributors.
 * GPL-2.0-or-later.
 */

/** ELECTRICAL_PINTYPE from common/pin_type.h. */
export enum ElectricalPinType {
	PT_INPUT = 0,
	PT_OUTPUT,
	PT_BIDI,
	PT_TRISTATE,
	PT_PASSIVE,
	PT_NIC,
	PT_UNSPECIFIED,
	PT_POWER_IN,
	PT_POWER_OUT,
	PT_OPENCOLLECTOR,
	PT_OPENEMITTER,
	PT_NC,
	PT_LAST_OPTION = PT_NC,
	PT_INHERIT,
}

export const ELECTRICAL_PINTYPES_TOTAL = Math.floor(ElectricalPinType.PT_LAST_OPTION) + 1;

/** Canonical, non-translated name for the electrical pin type (file format). */
const ELECTRICAL_TYPE_NAMES: string[] = [
	'input', 'output', 'bidirectional', 'tri_state', 'passive', 'free',
	'unspecified', 'power_in', 'power_out', 'open_collector', 'open_emitter', 'no_connect',
];

export function getCanonicalElectricalTypeName(t: ElectricalPinType): string {
	return ELECTRICAL_TYPE_NAMES[t] ?? 'unspecified';
}

export function electricalTypeFromName(name: string): ElectricalPinType {
	const idx = ELECTRICAL_TYPE_NAMES.indexOf(name);
	return idx >= 0 ? idx : ElectricalPinType.PT_UNSPECIFIED;
}

/** GRAPHIC_PINSHAPE from common/pin_type.h. */
export enum GraphicPinShape {
	LINE = 0,
	INVERTED,
	CLOCK,
	INVERTED_CLOCK,
	INPUT_LOW,
	CLOCK_LOW,
	OUTPUT_LOW,
	FALLING_EDGE_CLOCK,
	NONLOGIC,
	LAST_OPTION = NONLOGIC,
	INHERIT,
}

const GRAPHIC_SHAPE_NAMES: string[] = [
	'line', 'inverted', 'clock', 'inverted_clock', 'input_low', 'clock_low',
	'output_low', 'edge_clock_high', 'nonlogic',
];

export function graphicShapeToName(s: GraphicPinShape): string {
	return GRAPHIC_SHAPE_NAMES[s] ?? 'line';
}

export function graphicShapeFromName(name: string): GraphicPinShape {
	const idx = GRAPHIC_SHAPE_NAMES.indexOf(name);
	return idx >= 0 ? idx : GraphicPinShape.LINE;
}

/** PIN_ORIENTATION from common/pin_type.h. */
export enum PinOrientation {
	PIN_RIGHT = 0,
	PIN_LEFT,
	PIN_UP,
	PIN_DOWN,
	INHERIT,
}

/** FIELD_T from template_fieldnames.h. */
export enum FieldT {
	REFERENCE = 0,
	VALUE,
	FOOTPRINT,
	DATASHEET,
	SHEETNAME,
	SHEETFILENAME,
	SHEETNAME_FALLBACK,
	USER,
	// Synthetic scan helpers used by IsType()
	LOCATE_REFERENCE,
	LOCATE_VALUE,
	LOCATE_FOOTPRINT,
	LOCATE_DATASHEET,
}

/** Canonical default field names (template_fieldnames.h). */
export const FIELD_NAMES: string[] = [
	'Reference', 'Value', 'Footprint', 'Datasheet', 'Sheetname', 'Sheetfilename', '', '',
];

export function getDefaultFieldName(id: FieldT): string {
	return id >= 0 && id < FIELD_NAMES.length ? FIELD_NAMES[id]! : '';
}

/** SCH_LAYER_ID — schematic layers (layers/layer_ids.h SCH_LAYER_ID block). */
export enum SchLayerId {
	LAYER_WIRE = 0,
	LAYER_BUS,
	LAYER_JUNCTION,
	LAYER_LOCLABEL,
	LAYER_GLOBLABEL,
	LAYER_HIERLABEL,
	LAYER_PINNUM,
	LAYER_PINNAM,
	LAYER_REFERENCEPART,
	LAYER_VALUEPART,
	LAYER_FIELDS,
	LAYER_INTERSHEET_REFS,
	LAYER_NETCLASS_REFS,
	LAYER_RULE_AREAS,
	LAYER_DEVICE,
	LAYER_NOTES,
	LAYER_PRIVATE_NOTES,
	LAYER_PIN,
	LAYER_SHEET,
	LAYER_SHEETNAME,
	LAYER_SHEETFILENAME,
	LAYER_SHEETFIELDS,
	LAYER_SHEETLABEL,
	LAYER_NOCONNECT,
	LAYER_DANGLING,
	LAYER_BUS_JUNCTION,
	LAYER_SCHEMATIC_AUX_ITEMS,
	LAYER_SCHEMATIC_ANCHOR,
	LAYER_OP_VOLTAGES,
	LAYER_OP_CURRENTS,
	LAYER_GROUP,
	LAYER_COUNT,
}

/** The opaque S-expr `layer` attribute maps to the specific layer bit. */
export function schLayerFromString(s: string | undefined): SchLayerId {
	switch (s) {
		case 'Wire': return SchLayerId.LAYER_WIRE;
		case 'Bus': return SchLayerId.LAYER_BUS;
		case 'Junction': return SchLayerId.LAYER_JUNCTION;
		case 'Notes': return SchLayerId.LAYER_NOTES;
		case 'Graphic': return SchLayerId.LAYER_NOTES;
		case 'Sheet': return SchLayerId.LAYER_SHEET;
		case 'Symbols': return SchLayerId.LAYER_DEVICE;
		default: return SchLayerId.LAYER_NOTES;
	}
}
