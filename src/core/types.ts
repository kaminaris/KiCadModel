/**
 * KICAD_T — item type enum, TS port of include/core/typeinfo.h
 * (ordinals preserved; appended-with-care like KiCad's IPC-stable values).
 */
export const enum KicadT {
	NOT_USED = -1,
	TYPE_NOT_INIT = 0,
	PCB_T = 1,
	SCREEN_T = 2,

	// Items in pcb
	PCB_FOOTPRINT_T = 3,
	PCB_PAD_T = 4,
	PCB_SHAPE_T = 5,
	PCB_REFERENCE_IMAGE_T = 6,
	PCB_FIELD_T = 7,
	PCB_GENERATOR_T = 8,
	PCB_TEXT_T = 9,
	PCB_TEXTBOX_T = 10,
	PCB_TABLE_T = 11,
	PCB_TABLECELL_T = 12,
	PCB_TRACE_T = 13,
	PCB_VIA_T = 14,
	PCB_ARC_T = 15,
	PCB_MARKER_T = 16,
	PCB_DIMENSION_T = 17,
	PCB_BARCODE_T = 18,
	PCB_DIM_ALIGNED_T = 19,
	PCB_DIM_LEADER_T = 20,
	PCB_DIM_CENTER_T = 21,
	PCB_DIM_RADIAL_T = 22,
	PCB_DIM_ORTHOGONAL_T = 23,
	PCB_TARGET_T = 24,
	PCB_ZONE_T = 25,
	PCB_ITEM_LIST_T = 26,
	PCB_NETINFO_T = 27,
	PCB_GROUP_T = 28,
	PCB_BOARD_OUTLINE_T = 29,
	PCB_POINT_T = 30,

	PCB_FIELD_LOCATE_REFERENCE_T = 31,
	PCB_FIELD_LOCATE_VALUE_T = 32,
	PCB_FIELD_LOCATE_FOOTPRINT_T = 33,
	PCB_FIELD_LOCATE_DATASHEET_T = 34,

	PCB_LOCATE_STDVIA_T = 35,
	PCB_LOCATE_UVIA_T = 36,
	PCB_LOCATE_BLINDVIA_T = 37,
	PCB_LOCATE_BURIEDVIA_T = 38,
	PCB_LOCATE_TEXT_T = 39,
	PCB_LOCATE_HOLE_T = 40,
	PCB_LOCATE_PTH_T = 41,
	PCB_LOCATE_NPTH_T = 42,
	PCB_LOCATE_BOARD_EDGE_T = 43,

	PCB_SHAPE_LOCATE_SEGMENT_T = 44,
	PCB_SHAPE_LOCATE_RECT_T = 45,
	PCB_SHAPE_LOCATE_CIRCLE_T = 46,
	PCB_SHAPE_LOCATE_ARC_T = 47,
	PCB_SHAPE_LOCATE_POLY_T = 48,
	PCB_SHAPE_LOCATE_BEZIER_T = 49,

	LIB_SYMBOL_T = 50,
	SCH_SHAPE_T = 51,
	SCH_FIELD_T = 52,
	SCH_TEXT_T = 53,
	SCH_TEXTBOX_T = 54,
	SCH_PIN_T = 55,

	SCH_MARKER_T = 56,
	SCH_JUNCTION_T = 57,
	SCH_NO_CONNECT_T = 58,
	SCH_BUS_WIRE_ENTRY_T = 59,
	SCH_BUS_BUS_ENTRY_T = 60,
	SCH_LINE_T = 61,
	SCH_BITMAP_T = 62,
	SCH_TABLE_T = 63,
	SCH_TABLECELL_T = 64,
	SCH_LABEL_T = 65,
	SCH_GLOBAL_LABEL_T = 66,
	SCH_HIER_LABEL_T = 67,
	SCH_RULE_AREA_T = 68,
	SCH_DIRECTIVE_LABEL_T = 69,
	SCH_SYMBOL_T = 70,
	SCH_GROUP_T = 71,
	SCH_SHEET_PIN_T = 72,
	SCH_SHEET_T = 73,

	SCH_FIELD_LOCATE_REFERENCE_T = 74,
	SCH_FIELD_LOCATE_VALUE_T = 75,
	SCH_FIELD_LOCATE_FOOTPRINT_T = 76,
	SCH_FIELD_LOCATE_DATASHEET_T = 77,

	SCH_ITEM_LOCATE_WIRE_T = 78,
	SCH_ITEM_LOCATE_BUS_T = 79,
	SCH_ITEM_LOCATE_GRAPHIC_LINE_T = 80,

	SCH_LABEL_LOCATE_ANY_T = 81,
	SCH_LABEL_LOCATE_WIRE_T = 82,
	SCH_LABEL_LOCATE_BUS_T = 83,

	SCH_SYMBOL_LOCATE_POWER_T = 84,

	SCH_LOCATE_ANY_T = 85,

	SCH_SCREEN_T = 86,
	SCHEMATIC_T = 87,

	GERBER_LAYOUT_T = 88,
	GERBER_DRAW_ITEM_T = 89,
	GERBER_IMAGE_T = 90,

	WSG_LINE_T = 91,
	WSG_RECT_T = 92,
	WSG_POLY_T = 93,
	WSG_TEXT_T = 94,
	WSG_BITMAP_T = 95,
	WSG_PAGE_T = 96,

	WS_PROXY_UNDO_ITEM_T = 97,
	WS_PROXY_UNDO_ITEM_PLUS_T = 98,

	SYMBOL_LIB_TABLE_T = 99,
	FP_LIB_TABLE_T = 100,
	DESIGN_BLOCK_LIB_TABLE_T = 101,
	SYMBOL_LIBS_T = 102,
	SEARCH_STACK_T = 103,
	S3D_CACHE_T = 104,

	PCB_SHAPE_LOCATE_ELLIPSE_T = 105,
	PCB_SHAPE_LOCATE_ELLIPSE_ARC_T = 106,
	PCB_CONSTRAINT_T = 107,
	PCB_GRIDITEM_T = 108,

	MAX_STRUCT_TYPE_ID = 109,
}

// Named re-exports of the schematic KicadT members so schematic modules can
// import them directly (the const enum namespace `KicadT.SCH_*` is not a
// module-level export under esbuild's bundling).
/** @deprecated prefer `KicadT.SCH_*`; these exist for import convenience. */
export const LIB_SYMBOL_T = KicadT.LIB_SYMBOL_T;
export const SCH_SHAPE_T = KicadT.SCH_SHAPE_T;
export const SCH_FIELD_T = KicadT.SCH_FIELD_T;
export const SCH_TEXT_T = KicadT.SCH_TEXT_T;
export const SCH_TEXTBOX_T = KicadT.SCH_TEXTBOX_T;
export const SCH_PIN_T = KicadT.SCH_PIN_T;
export const SCH_MARKER_T = KicadT.SCH_MARKER_T;
export const SCH_JUNCTION_T = KicadT.SCH_JUNCTION_T;
export const SCH_NO_CONNECT_T = KicadT.SCH_NO_CONNECT_T;
export const SCH_BUS_WIRE_ENTRY_T = KicadT.SCH_BUS_WIRE_ENTRY_T;
export const SCH_BUS_BUS_ENTRY_T = KicadT.SCH_BUS_BUS_ENTRY_T;
export const SCH_LINE_T = KicadT.SCH_LINE_T;
export const SCH_BITMAP_T = KicadT.SCH_BITMAP_T;
export const SCH_TABLE_T = KicadT.SCH_TABLE_T;
export const SCH_TABLECELL_T = KicadT.SCH_TABLECELL_T;
export const SCH_LABEL_T = KicadT.SCH_LABEL_T;
export const SCH_GLOBAL_LABEL_T = KicadT.SCH_GLOBAL_LABEL_T;
export const SCH_HIER_LABEL_T = KicadT.SCH_HIER_LABEL_T;
export const SCH_RULE_AREA_T = KicadT.SCH_RULE_AREA_T;
export const SCH_DIRECTIVE_LABEL_T = KicadT.SCH_DIRECTIVE_LABEL_T;
export const SCH_SYMBOL_T = KicadT.SCH_SYMBOL_T;
export const SCH_GROUP_T = KicadT.SCH_GROUP_T;
export const SCH_SHEET_PIN_T = KicadT.SCH_SHEET_PIN_T;
export const SCH_SHEET_T = KicadT.SCH_SHEET_T;
export const SCH_SCREEN_T = KicadT.SCH_SCREEN_T;
export const SCHEMATIC_T = KicadT.SCHEMATIC_T;

/**
 * PCB_LAYER_ID — TS port of include/layer_ids.h. Value is the on-disk layer id.
 */
export const enum PcbLayerId {
	UNDEFINED = -1,
	UNSELECTED = -2,

	F_Cu = 0,
	B_Cu = 2,
	In1_Cu = 4,
	In2_Cu = 6,
	In3_Cu = 8,
	In4_Cu = 10,
	In5_Cu = 12,
	In6_Cu = 14,
	In7_Cu = 16,
	In8_Cu = 18,
	In9_Cu = 20,
	In10_Cu = 22,
	In11_Cu = 24,
	In12_Cu = 26,
	In13_Cu = 28,
	In14_Cu = 30,
	In15_Cu = 32,
	In16_Cu = 34,
	In17_Cu = 36,
	In18_Cu = 38,
	In19_Cu = 40,
	In20_Cu = 42,
	In21_Cu = 44,
	In22_Cu = 46,
	In23_Cu = 48,
	In24_Cu = 50,
	In25_Cu = 52,
	In26_Cu = 54,
	In27_Cu = 56,
	In28_Cu = 58,
	In29_Cu = 60,
	In30_Cu = 62,

	F_Mask = 1,
	B_Mask = 3,
	F_SilkS = 5,
	B_SilkS = 7,
	F_Adhes = 9,
	B_Adhes = 11,
	F_Paste = 13,
	B_Paste = 15,

	Dwgs_User = 17,
	Cmts_User = 19,
	Eco1_User = 21,
	Eco2_User = 23,

	Edge_Cuts = 25,
	Margin = 27,

	B_CrtYd = 29,
	F_CrtYd = 31,
	B_Fab = 33,
	F_Fab = 35,
	Rescue = 37,

	User_1 = 39,
	User_2 = 41,
	User_3 = 43,
	User_4 = 45,
	User_5 = 47,
	User_6 = 49,
	User_7 = 51,
	User_8 = 53,
	User_9 = 55,
	User_10 = 57,
	User_11 = 59,
	User_12 = 61,
	User_13 = 63,
	User_14 = 65,
	User_15 = 67,
	User_16 = 69,
	User_17 = 71,
	User_18 = 73,
	User_19 = 75,
	User_20 = 77,
	User_21 = 79,
	User_22 = 81,
	User_23 = 83,
	User_24 = 85,
	User_25 = 87,
	User_26 = 89,
	User_27 = 91,
	User_28 = 93,
	User_29 = 95,
	User_30 = 97,
	User_31 = 99,
}

/** KupperCount: the number of layers with ids up to and including User_31 (per KiCad). */
export const KUPPER_COUNT = 101;
export const LAYER_ID_COUNT = KUPPER_COUNT;

/** EDA_ITEM_FLAGS — TS port of include/eda_item_flags.h (a bit field). */
export const enum EdaItemFlags {
	// Use bitwise OR / AND as an integer bitmask.
	IS_CHANGED = 1 << 0,
	IS_LINKED = 1 << 1,
	IN_EDIT = 1 << 2,
	IS_MOVING = 1 << 3,
	IS_NEW = 1 << 4,
	IS_BROKEN = 1 << 5,
	IS_DELETED = 1 << 7,
	STARTPOINT = 1 << 9,
	ENDPOINT = 1 << 10,
	SELECTED = 1 << 11,
	SELECTED_BY_DRAG = 1 << 12,
	STRUCT_DELETED = 1 << 13,
	CANDIDATE = 1 << 14,
	SKIP_STRUCT = 1 << 15,
	IS_PASTED = 1 << 17,
	IS_SHOWN_AS_BITMAP = 1 << 18,
	COURTYARD_CONFLICT = 1 << 19,
	MALFORMED_F_COURTYARD = 1 << 20,
	MALFORMED_B_COURTYARD = 1 << 21,
	ROUTER_TRANSIENT = 1 << 22,
	CONNECTIVITY_CANDIDATE = 1 << 23,
	HOLE_PROXY = 1 << 24,
	SHOW_ELEC_TYPE = 1 << 25,
	BRIGHTENED = 1 << 26,
	UR_TRANSIENT = 1 << 28,
	IS_DANGLING = 1 << 29,
	ENTERED = 1 << 30,
	SELECTION_CANDIDATE = 1 << 31,
}
