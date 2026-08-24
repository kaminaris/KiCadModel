/**
 * kicad-model — public barrel.
 *
 * KiCad-parity typed domain model for KiOnline. This package is intentionally
 * kept separate from kicad-io (the S-expr grammar/AST), which remains the
 * parser front-end consumed by kicad-model's builders (see PLAN.md Phase 2).
 *
 * Phase 0 (core foundation) is in `core/`: the IU scale, integer geometry
 * (Vec2i/Box2i), KIID, KICAD_T/layer/flags enums, and the EdaItem base.
 * Phase 1 (`pcb/`) contains the Board/Footprint/Pad/Track/Via/Zone/NetInfo/
 * DesignSettings model (in progress).
 */

// --- core foundation -----------------------------------------------------
export { IuScale, makeIuScale, mmToIU, iuToMM, milsToIU, iuToMils, iuToNm, nmToIU,
	gerbIuScale, pcbIuScale, drawSheetIuScale, schIuScale, unityScale,
	GERB_IU_PER_MM, PCB_IU_PER_MM, PL_IU_PER_MM, SCH_IU_PER_MM } from './core/IuScale';
export { Vec2i } from './core/Vec2i';
export { Box2i } from './core/Box2i';
export { KicadUuid, nilUuid } from './core/KicadUuid';
export { KicadT, PcbLayerId, EdaItemFlags, KUPPER_COUNT, LAYER_ID_COUNT } from './core/types';
export { EdaItem, InspectResult, RecurseMode } from './core/EdaItem';

// The parser is the only kicad-io dependency kicad-model keeps — builders
// parse from this AST. Re-exported so consumers can parse text without pulling
// kicad-io in directly.
export type { KicadElement } from '@kicad-io/KicadElement';
export { KicadParser } from '@kicad-io/KicadParser';

// --- pcb document model -------------------------------------------------
export { LayerSet, MAX_CU_LAYERS, DEFAULT_COPPER_LAYERS } from './pcb/LayerSet';
export { BoardItem, isCopperLayer } from './pcb/BoardItem';
export { BoardConnectedItem } from './pcb/BoardConnectedItem';
export { NetInfoItem, NetInfoList, NETINFO_UNCONNECTED, NETINFO_DEFAULT } from './pcb/NetInfo';
export { NetClass } from './pcb/NetClass';
export { Padstack, PadLayerInfo, PAD_SHAPE, PAD_ATTRIB, PAD_DRILL_SHAPE, UNCONNECTED_LAYER_MODE, CUSTOM_SHAPE_ZONE_MODE, ZONE_CONNECTION } from './pcb/Padstack';
export { Pad } from './pcb/Pad';
export { Track, Via, ViaType } from './pcb/Track';
export { Zone, ZoneOutline, ZONE_FILL_MODE, ZONE_ISLAND_REMOVAL_MODE, ZONE_CORNER_SMOOTHING_MODE, ZONE_HATCH_STYLE } from './pcb/Zone';
export { Footprint, FpField, FootprintAttribute } from './pcb/Footprint';
export { FpGraphic, fpGraphicBBox } from './pcb/FpGraphic';
export { TransformTrs } from './pcb/TransformTrs';
export { Board, BoardGraphic, BoardPageInfo } from './pcb/Board';
export { BoardShape, BoardShapeType } from './pcb/BoardShape';
export type { BoardFillMode } from './pcb/BoardShape';
export { BoardText } from './pcb/BoardText';
export { BoardTextBox } from './pcb/BoardTextBox';
export { BoardDimension } from './pcb/BoardDimension';
export type {
	BoardDimensionType, BoardDimensionUnitsMode, BoardDimensionUnitsFormat,
	BoardDimensionTextPosition, BoardDimensionFormat, BoardDimensionStyle,
} from './pcb/BoardDimension';
export { BoardBuilder } from './pcb/BoardBuilder';
export { BoardSerializer } from './pcb/BoardSerializer';
export { BOARD_COMMIT, copyState } from './pcb/BoardCommit';
export type { ConnectivitySink, PICKED_ITEM as PickedItem, UNDO_REDO_ITEM as UndoRedoItem } from './pcb/BoardCommit';
export { UNDO_REDO_T as UndoRedoT } from './pcb/BoardCommit';
export { BoardDesignSettings, BoardStackup, LayerDef, LAYER_T, DEFAULT_COPPER_EDGE_CLEARANCE } from './pcb/BoardDesignSettings';
export { parseBoard, type BoardSource } from './pcb/io';


// --- schematic ---
export { SchematicItem } from './schematic/SchematicItem';
export * from './schematic/types';
export { SchText, SchField, TextAttrs, SchTextBase, SchTextJustify, SchTextVJustify } from './schematic/SchText';
export { SchTextBox } from './schematic/SchTextBox';
export { SchImage } from './schematic/SchImage';
export { SchPin, orientationVector, orientationFromRotationDeg, rotationDegOf } from './schematic/SchPin';
export { SchShape, SchLine, SchShapeType } from './schematic/SchShape';
export { SchRuleArea } from './schematic/SchRuleArea';
export { SchGroup } from './schematic/SchGroup';
export { SchTable, SchTableCell } from './schematic/SchTable';
export type { SchFillType, SchRgba } from './schematic/SchColor';
export { LibSymbol } from './schematic/LibSymbol';
export { SchematicSymbol, SymbolTransform } from './schematic/SchematicSymbol';
export type { SymbolInstance } from './schematic/SchematicSymbol';
export { SchematicSheet, SchematicSheetPin } from './schematic/SchematicSheet';
export { SchematicScreen, PageInfo, SchTitleBlock } from './schematic/SchematicScreen';
export type { SheetInstance } from './schematic/SchematicScreen';
export { Schematic } from './schematic/Schematic';
export { SchematicSheetPath } from './schematic/SheetPath';
export type { SheetPathSegment } from './schematic/SheetPath';
export { SCH_COMMIT, cloneItem, copyItemState } from './schematic/SchCommit';
export type { UNDO_REDO_ITEM as SchUndoRedoItem, PICKED_ITEM as SchPickedItem } from './schematic/SchCommit';
export { SheetList } from './schematic/SheetList';
export { SchRtree, buildScreenRtree } from './schematic/SchRtree';
export {
	SchWire, SchBusEntry, SchLabel, SchLabelBase, SchGlobalLabel, SchHierLabel,
	SchDirectiveLabel, SchJunction, SchNoConnect,
} from './schematic/ConnectionItems';
