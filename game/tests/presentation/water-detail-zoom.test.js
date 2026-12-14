import test from "node:test";
import assert from "node:assert/strict";
import { waterDetailVisibleAt } from "../../js/presentation/rendering/terrain.js";

test("pale water marks stay off the far coast and river views", () => {
    // Desktop coast and river captures use CSS zoom 1.21 and 1.46.
    assert.equal(waterDetailVisibleAt(1.21, 1), false);
    assert.equal(waterDetailVisibleAt(1.46, 1), false);
    // The 600x900 DPR 2 phone rest raster has backing zoom near 2.04.
    assert.equal(waterDetailVisibleAt(2.04, 2), false);
    // Close reading still gets the glints and surf arcs.
    assert.equal(waterDetailVisibleAt(1.6, 1), true);
    assert.equal(waterDetailVisibleAt(3.2, 2), true);
    // Bad zoom must not paint marks; a missing render scale falls back to 1.
    assert.equal(waterDetailVisibleAt(Number.NaN, 1), false);
    assert.equal(waterDetailVisibleAt(1.9, Number.NaN), true);
});
