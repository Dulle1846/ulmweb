import test from "node:test";
import assert from "node:assert/strict";
import {
    CLOSE_WATER_CELL_PX, FAR_WATER_DETAIL_CSS_ZOOM,
    waterDetailVisibleAt, waterDetailVisibleForCell,
} from "../../js/presentation/rendering/water-detail.js";

test("pale water marks stay off the far coast and river views", () => {
    // Desktop coast and river captures use CSS zoom 1.21 and 1.46.
    assert.equal(waterDetailVisibleAt(1.21, 1), false);
    assert.equal(waterDetailVisibleAt(1.46, 1), false);
    // The 600x900 DPR 2 phone rest raster has backing zoom near 2.04.
    assert.equal(waterDetailVisibleAt(2.04, 2), false);
    // Close reading still gets the glints, surf arcs and ripples.
    assert.equal(waterDetailVisibleAt(FAR_WATER_DETAIL_CSS_ZOOM, 1), true);
    assert.equal(waterDetailVisibleAt(4.8, 2), true);
    // Bad zoom must not paint marks; a missing render scale falls back to 1.
    assert.equal(waterDetailVisibleAt(Number.NaN, 1), false);
    assert.equal(waterDetailVisibleAt(1.9, Number.NaN), true);
});

test("baked coast marks follow the drawn tile size", () => {
    // Desktop coast 70 px and phone rest 98 px per cell.
    assert.equal(waterDetailVisibleForCell(70), false);
    assert.equal(waterDetailVisibleForCell(98), false);
    // Close reading reaches the shared size threshold and above.
    assert.equal(waterDetailVisibleForCell(CLOSE_WATER_CELL_PX), true);
    assert.equal(waterDetailVisibleForCell(196), true);
    assert.equal(waterDetailVisibleForCell(Number.NaN), false);
});
