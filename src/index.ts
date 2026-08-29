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
export { makeIuScale, mmToIU, iuToMM, milsToIU, iuToMils, iuToNm, nmToIU,
	gerbIuScale, pcbIuScale, drawSheetIuScale, schIuScale, unityScale,
	GERB_IU_PER_MM, PCB_IU_PER_MM, PL_IU_PER_MM, SCH_IU_PER_MM } from './core/IuScale';
export type { IuScale } from './core/IuScale';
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
export { Track, TrackArc, Via, ViaType } from './pcb/Track';
export { Zone, ZONE_FILL_MODE, ZONE_ISLAND_REMOVAL_MODE, ZONE_CORNER_SMOOTHING_MODE, ZONE_HATCH_STYLE } from './pcb/Zone';
export type { ZoneOutline } from './pcb/Zone';
export { Footprint, FootprintAttribute } from './pcb/Footprint';
export type { FpField } from './pcb/Footprint';
export { fpGraphicBBox } from './pcb/FpGraphic';
export type { FpGraphic } from './pcb/FpGraphic';
export { TransformTrs } from './pcb/TransformTrs';
export { Board } from './pcb/Board';
export type { BoardGraphic, BoardPageInfo } from './pcb/Board';
export { BoardGroup } from './pcb/BoardGroup';
export { BoardShape, BoardShapeType } from './pcb/BoardShape';
export type { BoardFillMode } from './pcb/BoardShape';
export { BoardText } from './pcb/BoardText';
export { BoardTextBox } from './pcb/BoardTextBox';
export { BoardTable } from './pcb/BoardTable';
export { BoardTableCell } from './pcb/BoardTableCell';
export { BoardDimension } from './pcb/BoardDimension';
export { BoardReferenceImage } from './pcb/BoardReferenceImage';
export { BoardBarcode } from './pcb/BoardBarcode';
export type { BoardBarcodeType, BoardBarcodeEcc } from './pcb/BoardBarcode';
export type {
	BoardDimensionType, BoardDimensionUnitsMode, BoardDimensionUnitsFormat,
	BoardDimensionTextPosition, BoardDimensionFormat, BoardDimensionStyle,
} from './pcb/BoardDimension';
export { BoardBuilder } from './pcb/BoardBuilder';
export { parseFootprintText } from './pcb/FootprintIo';
export {
	MinOptMax, DrcConstraintType, DrcDisallow, DrcImplicitSource, DrcConstraintOption,
	DrcConstraint, DrcRule, isComponentClassSelector, DRC_DISALLOW_VIAS, DRC_DISALLOW_BB_VIAS,
} from './pcb/drc/DrcRule';
export { DrcEngine } from './pcb/drc/DrcEngine';
export { BoardSerializer } from './pcb/BoardSerializer';
export { BOARD_COMMIT, copyState } from './pcb/BoardCommit';
export type { ConnectivitySink, PICKED_ITEM as PickedItem, UNDO_REDO_ITEM as UndoRedoItem } from './pcb/BoardCommit';
export { UNDO_REDO_T as UndoRedoT } from './pcb/BoardCommit';
export { BoardDesignSettings, LAYER_T, DEFAULT_COPPER_EDGE_CLEARANCE } from './pcb/BoardDesignSettings';
export type { LayerDef } from './pcb/BoardDesignSettings';
export { BoardStackup } from './pcb/BoardStackup';
export { parseBoard, type BoardSource } from './pcb/io';


// --- schematic ---
export { SchematicItem } from './schematic/SchematicItem';
export * from './schematic/types';
export { TextAttrs, SchTextBase, SchTextJustify, SchTextVJustify } from './schematic/SchTextBase';
export { SchText } from './schematic/SchText';
export { SchField } from './schematic/SchField';
export { SchTextBox } from './schematic/SchTextBox';
export { SchImage } from './schematic/SchImage';
export { SchPin, orientationVector, orientationFromRotationDeg, rotationDegOf } from './schematic/SchPin';
export { SchShape, SchLine, SchShapeType } from './schematic/SchShape';
export { SchRuleArea } from './schematic/SchRuleArea';
export { SchGroup } from './schematic/SchGroup';
export { SchTable } from './schematic/SchTable';
export { SchTableCell } from './schematic/SchTableCell';
export type { SchFillType, SchRgba } from './schematic/SchColor';
export { LibSymbol } from './schematic/LibSymbol';
export { SchematicSymbol, SymbolTransform } from './schematic/SchematicSymbol';
export type { SymbolInstance } from './schematic/SchematicSymbol';
export { SchematicSheet } from './schematic/SchematicSheet';
export { SchematicSheetPin } from './schematic/SchematicSheetPin';
export { SchematicScreen, PageInfo, SchTitleBlock } from './schematic/SchematicScreen';
export type { SheetInstance } from './schematic/SchematicScreen';
export { Schematic } from './schematic/Schematic';
export { SchematicSheetPath } from './schematic/SheetPath';
export type { SheetPathSegment } from './schematic/SheetPath';
export { SCH_COMMIT, cloneItem, copyItemState } from './schematic/SchCommit';
export type { UNDO_REDO_ITEM as SchUndoRedoItem, PICKED_ITEM as SchPickedItem } from './schematic/SchCommit';
export { SheetList } from './schematic/SheetList';
export { SchRtree, buildScreenRtree } from './schematic/SchRtree';
export { SchWire } from './schematic/SchWire';
export { SchBusEntry } from './schematic/SchBusEntry';
export { SchLabel, SchLabelBase, SchGlobalLabel, SchHierLabel, SchDirectiveLabel } from './schematic/SchLabel';
export {
	SchConnection, ConnectionType, parseBusVector, parseBusGroup, escapeNetName, unescapeNetName
} from './schematic/SchConnection';
export type { BusAliasResolver, ConnectionOwner } from './schematic/SchConnection';
export {
	ConnectionSubgraph, DriverPriority, getDriverPriority, compareDrivers, getDefaultPinNetName
} from './schematic/ConnectionSubgraph';
export { buildAdjacency, buildItemSubGraphs } from './schematic/ConnectionGraphBuilder';
export type { GraphItem } from './schematic/ConnectionGraphBuilder';
export { buildSheetConnectionGraph } from './schematic/ConnectionGraph';
export type { SheetNetResult } from './schematic/ConnectionGraph';
export { propagateToNeighbors, propagateHierarchy } from './schematic/HierarchicalPropagation';
export type { SheetSubgraphMap } from './schematic/HierarchicalPropagation';
export { buildHierarchicalConnectionGraph, busAliasResolverFor } from './schematic/HierarchicalConnectionGraph';
export type { HierarchicalNetResult } from './schematic/HierarchicalConnectionGraph';
export { getPinMapValue, PinError, DRIVING_PIN_TYPES, DRIVING_POWER_PIN_TYPES, DRIVEN_PIN_TYPES } from './schematic/erc/ErcSettings';
export { testPinToPin, formatErcPinToPinViolation } from './schematic/erc/ErcTestPinToPin';
export type { ErcPinToPinResult, ErcPinToPinViolation, ErcUndrivenNetViolation, ErcSeverity } from './schematic/erc/ErcTestPinToPin';
export { testNoConnectPins, formatErcNoConnectViolation } from './schematic/erc/ErcTestNoConnectPins';
export type { ErcNoConnectViolation } from './schematic/erc/ErcTestNoConnectPins';
export { SchJunction } from './schematic/SchJunction';
export { SchNoConnect } from './schematic/SchNoConnect';
