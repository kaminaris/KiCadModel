/*
 * ERC_SETTINGS — direct port of the pin-to-pin conflict data tables from
 * eeschema/erc/erc_settings.cpp/.h and the driving/driven pin-type sets
 * from eeschema/erc/erc.cpp (confirmed against the real source at
 * apps/kicad/eeschema/erc/erc_settings.cpp lines 42-85 and erc.cpp lines
 * 118-140). This is pure data — the default 12x12 pin-type compatibility
 * matrix real KiCad's ERC pin-to-pin check (`ERC_TESTER::TestPinToPin()`)
 * looks up, plus the "which pin types can/must be driven" sets that same
 * check consumes when deciding whether a net has a driver.
 *
 * Not ported: `m_PinMinDrive`/`GetPinMinDrive()` (a NOC/NPI/NOD/DRV/NET_NC
 * drive-state table — real KiCad's OWN doc comment marks it as used by an
 * older net-driving-state algorithm; `TestPinToPin()` itself, the only
 * consumer this session ports, uses `DrivingPinTypes`/`DrivingPowerPinTypes`
 * instead, not `m_PinMinDrive`), per-error-code severities/exclusions
 * (`m_ERCSeverities`/`m_ErcExclusions` — every check this session ports
 * always runs at its default severity), and the pin-type-weight sorting
 * metric (`m_PinTypeWeights`/`GetERCSortingMetric()` — used only by the
 * "nearest pin" dedup this session's `testPinToPin()` doesn't port, see
 * that file's own header).
 *
 * Copyright The KiCad Developers, see AUTHORS.txt for contributors.
 * GPL-2.0-or-later.
 */
import { ElectricalPinType } from '../types';

/** Port of `PIN_ERROR` (erc_settings.h). */
export enum PinError {
	OK = 0,
	WARNING,
	PP_ERROR,
}

const OKv = PinError.OK, ERR = PinError.PP_ERROR, WAR = PinError.WARNING;

/** Port of `ERC_SETTINGS::m_defaultPinMap` (erc_settings.cpp lines 42-57).
 *  Indexed `[refType][testType]`, same row/column order as
 *  `ElectricalPinType`'s own declaration order (confirmed matching). */
const DEFAULT_PIN_MAP: PinError[][] = [
	/* I    */[OKv, OKv, OKv, OKv, OKv, OKv, WAR, OKv, OKv, OKv, OKv, ERR],
	/* O    */[OKv, ERR, OKv, WAR, OKv, OKv, WAR, OKv, ERR, ERR, ERR, ERR],
	/* Bi   */[OKv, OKv, OKv, OKv, OKv, OKv, WAR, OKv, WAR, OKv, WAR, ERR],
	/* 3S   */[OKv, WAR, OKv, OKv, OKv, OKv, WAR, WAR, ERR, WAR, WAR, ERR],
	/* Pas  */[OKv, OKv, OKv, OKv, OKv, OKv, WAR, OKv, OKv, OKv, OKv, ERR],
	/* NIC  */[OKv, OKv, OKv, OKv, OKv, OKv, OKv, OKv, OKv, OKv, OKv, ERR],
	/* UnS  */[WAR, WAR, WAR, WAR, WAR, OKv, WAR, WAR, WAR, WAR, WAR, ERR],
	/* PwrI */[OKv, OKv, OKv, WAR, OKv, OKv, WAR, OKv, OKv, OKv, OKv, ERR],
	/* PwrO */[OKv, ERR, WAR, ERR, OKv, OKv, WAR, OKv, ERR, ERR, ERR, ERR],
	/* OC   */[OKv, ERR, OKv, WAR, OKv, OKv, WAR, OKv, ERR, OKv, OKv, ERR],
	/* OE   */[OKv, ERR, WAR, WAR, OKv, OKv, WAR, OKv, ERR, OKv, OKv, ERR],
	/* NC   */[ERR, ERR, ERR, ERR, ERR, ERR, ERR, ERR, ERR, ERR, ERR, ERR],
];

/** Port of `GetPinMapValue()`. */
export function getPinMapValue(refType: ElectricalPinType, testType: ElectricalPinType): PinError {
	return DEFAULT_PIN_MAP[refType]?.[testType] ?? PinError.OK;
}

/** Port of `DrivingPinTypes` (erc.cpp lines 118-125) — pin types that can
 *  drive an ordinary (non-power) net. */
export const DRIVING_PIN_TYPES = new Set<ElectricalPinType>([
	ElectricalPinType.PT_OUTPUT, ElectricalPinType.PT_POWER_OUT,
	ElectricalPinType.PT_PASSIVE, ElectricalPinType.PT_TRISTATE, ElectricalPinType.PT_BIDI,
]);

/** Port of `DrivingPowerPinTypes` (erc.cpp lines 130-133) — only a power-
 *  output pin can drive a power net. */
export const DRIVING_POWER_PIN_TYPES = new Set<ElectricalPinType>([ElectricalPinType.PT_POWER_OUT]);

/** Port of `DrivenPinTypes` (erc.cpp lines 136-140) — pin types that
 *  require a driver elsewhere on their net. */
export const DRIVEN_PIN_TYPES = new Set<ElectricalPinType>([
	ElectricalPinType.PT_INPUT, ElectricalPinType.PT_POWER_IN,
]);
