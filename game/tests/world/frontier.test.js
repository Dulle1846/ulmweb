import test from "node:test";
import assert from "node:assert/strict";
import { state } from "../../js/core/state.js";
import {
    FRONTIER_BLEND, FRONTIER_CHUNK, createFrontierState, frontierDistanceToLegacy,
    frontierExploredAt, frontierHash, frontierInLegacy, restoreFrontierState,
    revealFrontierArea, sampleFrontier, serializeFrontierState,
} from "../../js/world/frontier.js";
import { getRoadCount, placeRoad, restoreRoads, serializeRoads } from "../../js/systems/roads.js";

function seedRealm({ w = 176, h = 176 } = {}) {
    state.worldSeed = 424242;
    state.worldW = w;
    state.worldH = h;
    state.terrainResolution = 4;
    state.terrainPixW = w * 4;
    state.terrainPixH = h * 4;
    state.seaLevel = 0.33;
    state.worldOptions = {
        __normalized: true, size: "standard", shape: "continent", climate: "temperate",
        landmass: 50, ruggedness: 55, forests: 52, water: 48, fertility: 55, resources: 50,
        mountains: 55, rivers: 50, lakes: 50, coastline: 50, snow: 50, wetlands: 50, aridity: 50,
    };
    state.heightMap = new Float32Array(w * h * 16).fill(0.52);
    state.moistureMap = new Float32Array(w * h * 16).fill(0.55);
    state.temperatureMap = new Float32Array(w * h * 16).fill(0.6);
    state.explored = [];
    for (let x = 0; x < w; x++) {
        state.explored[x] = [];
        for (let y = 0; y < h; y++) state.explored[x][y] = false;
    }
    state.frontier = createFrontierState({ mode: "endless" });
    state.frontierRevision = 0;
}

test("frontier coordinates are local, global and negative-safe", () => {
    seedRealm();
    assert.equal(frontierInLegacy(0, 0), true);
    assert.equal(frontierInLegacy(175, 175), true);
    assert.equal(frontierInLegacy(176, 90), false);
    assert.equal(frontierInLegacy(-1, 90), false);
    assert.equal(frontierDistanceToLegacy(176, 90), 1);
    assert.equal(frontierDistanceToLegacy(-32, 90), 32);
    assert.equal(frontierDistanceToLegacy(176 + 20, 176 + 20), Math.hypot(21, 21));
    assert.ok(FRONTIER_CHUNK === 32 && FRONTIER_BLEND === 32);
});

test("frontier hash and field are deterministic for the same seed and negative coordinates", () => {
    seedRealm();
    assert.equal(frontierHash(424242, -17, 900), frontierHash(424242, -17, 900));
    const a = sampleFrontier(-48.5, 91.25);
    const b = sampleFrontier(-48.5, 91.25);
    assert.equal(a.h, b.h);
    assert.equal(a.m, b.m);
    assert.equal(a.t, b.t);
    assert.equal(a.biome, b.biome);
    assert.ok(a.h >= 0 && a.h <= 1);
    assert.ok(a.m >= 0 && a.m <= 1);
    assert.ok(a.t >= 0 && a.t <= 1);
});

test("the first outside tile continues the legacy edge, then opens into the field", () => {
    seedRealm();
    const edge = sampleFrontier(175.5, 90.5);
    const joined = sampleFrontier(176.01, 90.5);
    const open = sampleFrontier(176 + FRONTIER_BLEND + 24, 90.5);
    assert.ok(Math.abs(joined.h - edge.h) < 0.012, "the first outside sample must continue the edge");
    assert.ok(Math.abs(joined.m - edge.m) < 0.02);
    assert.ok(joined.blend < 0.01);
    assert.ok(open.blend > 0.99);
});

test("exploration outside the rectangle is sparse, bounded and serialized", () => {
    seedRealm();
    revealFrontierArea(176, 90, 6);
    assert.equal(frontierExploredAt(176, 90), true);
    assert.equal(frontierExploredAt(170, 90), false);
    assert.equal(frontierExploredAt(176, 70), false);
    const saved = serializeFrontierState();
    assert.equal(saved.version, 1);
    assert.ok(saved.explored.length > 0);
    assert.ok(saved.explored.every(row => row.length === 2));
    state.frontier = createFrontierState({ mode: "endless" });
    restoreFrontierState(saved);
    assert.equal(frontierExploredAt(176, 90), true);
    assert.equal(frontierExploredAt(-8, -8), false);
});

test("negative road keys survive serialization and restore", () => {
    seedRealm();
    state.resources = { wood: 100, stone: 100, gold: 100, food: 100 };
    state.entities = [];
    state.roads = { version: 1, revision: 0, tiles: {} };
    revealFrontierArea(-2, -2, 2);
    const placed = placeRoad(-2, -2, "dirt");
    assert.equal(placed.ok, true, placed.reason);
    const saved = serializeRoads();
    assert.ok(saved.tiles["-2:-2"], "the save DTO must keep the negative key");
    restoreRoads(saved);
    assert.ok(state.roads.tiles["-2:-2"], "the restored road must keep the negative key");
    assert.equal(getRoadCount(), 1);
});

test("legacy saves without a frontier field restore as a bounded island", () => {
    seedRealm();
    const restored = restoreFrontierState(undefined, { legacy: true });
    assert.equal(restored.enabled, true);
    assert.equal(restored.mode, "island");
    assert.equal(restored.explored.size, 0);
    assert.equal(frontierInLegacy(20, 20), true);
    assert.ok(Math.abs(sampleFrontier(176.01, 20.5).h - sampleFrontier(175.5, 20.5).h) < 0.012);
});
