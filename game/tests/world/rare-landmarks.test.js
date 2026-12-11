import test from "node:test";
import assert from "node:assert/strict";
import { CELL } from "../../js/core/config.js";
import { state } from "../../js/core/state.js";
import { rareRegionForCell } from "../../js/world/geography.js";
import { visibleRareLandmarks } from "../../js/world/chunk-store.js";

function findRareRegion(seed) {
    for (let cy = 0; cy < 24; cy++) {
        for (let cx = 0; cx < 24; cx++) {
            const region = rareRegionForCell(cx, cy, { seed });
            if (region) return region;
        }
    }
    return null;
}

function cameraFor(region, zoom = 1) {
    const cellPx = CELL * zoom;
    return {
        x: region.x * cellPx - 210,
        y: region.y * cellPx - 315,
    };
}

test("an explored rare region exposes its player-facing name", () => {
    const seed = 351;
    const region = findRareRegion(seed);
    assert.ok(region, "seed 351 must contain a rare region");
    state.worldSeed = seed;
    state.worldW = 160;
    state.worldH = 160;
    state.frontier = { enabled: true };

    const labels = visibleRareLandmarks(1, cameraFor(region), { width: 420, height: 630 }, {
        explored: () => true,
    });
    const match = labels.find(label => label.id === region.id && label.x === region.x && label.y === region.y);
    assert.ok(match, "the rare region must produce a landmark label");
    assert.equal(match.label, region.label);
    assert.match(match.label, /[A-Za-z]/);
});

test("an unexplored rare region stays hidden", () => {
    const seed = 351;
    const region = findRareRegion(seed);
    assert.ok(region);
    state.worldSeed = seed;
    state.worldW = 160;
    state.worldH = 160;
    state.frontier = { enabled: true };

    const labels = visibleRareLandmarks(1, cameraFor(region), { width: 420, height: 630 }, {
        explored: () => false,
    });
    assert.equal(labels.length, 0);
});

test("the founded realm does not receive frontier landmark labels", () => {
    const seed = 351;
    const region = findRareRegion(seed);
    assert.ok(region);
    state.worldSeed = seed;
    state.worldW = 1000;
    state.worldH = 1000;
    state.frontier = { enabled: true };

    const labels = visibleRareLandmarks(1, cameraFor(region), { width: 420, height: 630 }, {
        explored: () => true,
    });
    assert.equal(labels.length, 0);
});
