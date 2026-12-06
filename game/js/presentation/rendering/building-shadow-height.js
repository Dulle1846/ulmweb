// One owner for "how tall is this structure" in the shadow model.
//
// Rooftop hulls and district bars are two detail levels of the same building,
// so they must agree about the body height that feeds buildingShadowFor(). The
// former split (a table in the roof painter, a hardcoded 0.9 for district bars)
// made the same tower cast two different lengths while zooming. Both callers
// now read this table; 1 is the authored mid-height default for every type that
// is not listed.

import { TYPE } from '../../core/types.js';

const SHADOW_BODY_HEIGHT = Object.freeze({
    [TYPE.WALL]: 0.45, [TYPE.WELL]: 0.5, [TYPE.FARM]: 0.7, [TYPE.BARREL]: 0.6,
    [TYPE.TENT]: 0.8, [TYPE.HOUSE]: 0.95, [TYPE.STABLE]: 0.9,
    [TYPE.LUMBER]: 0.8, [TYPE.QUARRY]: 0.7, [TYPE.GOLDMINE]: 0.8,
    [TYPE.MARKET]: 0.85, [TYPE.TAVERN]: 1.0, [TYPE.BARRACKS]: 1.1,
    [TYPE.STONE_HOUSE]: 1.2, [TYPE.SMITHY]: 1.15, [TYPE.WAREHOUSE]: 1.25,
    [TYPE.TEMPLE]: 1.35, [TYPE.TOWN_HALL]: 1.35, [TYPE.MILL]: 1.35,
    [TYPE.KEEP]: 1.6, [TYPE.WONDER]: 1.7, [TYPE.TOWER]: 1.9,
});

export function buildingShadowHeightFor(type) {
    const value = SHADOW_BODY_HEIGHT[type];
    return Number.isFinite(value) ? value : 1;
}
