/*
 * SCH_RULE_AREA — port of eeschema/sch_rule_area.h (KiCad 10, multichannel
 * design matching / netclass-by-region annotation). Extends SCH_SHAPE
 * (SHAPE_T::POLY) in real KiCad; the model wraps a plain SchShape polyline
 * (the file's own nested `(polyline ...)` child) rather than subclassing it,
 * since the uuid/stroke/fill/points all live on that nested shape, not on
 * the rule_area wrapper itself (confirmed via kicad-io's KicadElementRuleArea
 * doc comment: "the uuid lives on the nested polyline, not on the rule_area").
 *
 * Copyright The KiCad Developers, see AUTHORS.txt for contributors.
 * GPL-2.0-or-later.
 */
import { SchematicItem } from './SchematicItem';
import { SCH_RULE_AREA_T } from '../core/types';
import { Box2i } from '../core/Box2i';
import { SchShape } from './SchShape';

export class SchRuleArea extends SchematicItem {
	polyline: SchShape;
	dnp = false;
	excludeFromSim = false;
	inBom = true;
	onBoard = true;

	constructor(parent: import('../core/EdaItem').EdaItem | null = null, polyline?: SchShape) {
		super(SCH_RULE_AREA_T, parent, undefined, 0, 0);
		this.polyline = polyline ?? new SchShape(this);
	}

	getPolyline(): SchShape { return this.polyline; }
	getUuid(): string { return this.polyline.getUuid(); }
	getBoundingBox(): Box2i { return this.polyline.getBoundingBox(); }
	/** Setter parity for live editing (property panel's Rule Area attribute
	 *  checkboxes — `KicadRenderSession.mutateElementByPaintId()`, which has
	 *  no gate to widen, just needed these methods to exist). */
	isDnp(): boolean { return this.dnp; }
	setDnp(value: boolean): void { this.dnp = value; }
	isExcludedFromSim(): boolean { return this.excludeFromSim; }
	setExcludedFromSim(value: boolean): void { this.excludeFromSim = value; }
	isInBom(): boolean { return this.inBom; }
	setInBom(value: boolean): void { this.inBom = value; }
	isOnBoard(): boolean { return this.onBoard; }
	setOnBoard(value: boolean): void { this.onBoard = value; }

	clone(): SchRuleArea {
		const c = new SchRuleArea(this.parent, this.polyline.cloneItem());
		c.polyline.parent = c;
		c.dnp = this.dnp;
		c.excludeFromSim = this.excludeFromSim;
		c.inBom = this.inBom;
		c.onBoard = this.onBoard;
		c.layer = this.layer;
		c.unit = this.unit;
		c.bodyStyle = this.bodyStyle;
		return c;
	}
}
