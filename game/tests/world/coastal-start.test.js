import test from "node:test";
import assert from "node:assert/strict";
import { resetState, state } from "../../js/core/state.js";
import { generateWorldData, TERRAIN_GENERATION_VERSION } from "../../js/world/terrain-model.js";
import { initStartingKingdom } from "../../js/world/entities.js";
import { TYPE } from "../../js/core/types.js";

const SEED = 20261214;
const OPTIONS = {
    size: "standard", shape: "coastal", climate: "temperate", landmass: 50,
    ruggedness: 55, forests: 52, water: 48, fertility: 55, resources: 50,
    coastline: 65,
};
const world = generateWorldData(SEED, OPTIONS, TERRAIN_GENERATION_VERSION);

function heightAt(x, y) {
    const px = Math.min(world.pixW - 1, Math.max(0, Math.floor((x + 0.5) * world.resolution)));
    const py = Math.min(world.pixH - 1, Math.max(0, Math.floor((y + 0.5) * world.resolution)));
    return world.heights[py * world.pixW + px];
}

test("a coastal start keeps the realm centre on land instead of in the sea", () => {
    // The old coastal mask put land only at the far west edge, so the centre
    // keep had to be pushed into the last dry corner and most of the map was
    // open water. The centre of the founded realm must now be dry.
    const centreX = Math.floor(world.dims.w / 2);
    const centreY = Math.floor(world.dims.h / 2);
    assert.ok(heightAt(centreX, centreY) >= world.sea + 0.012);
});

test("every opening building stands on dry ground", () => {
    resetState();
    state.worldSeed = SEED;
    state.worldOptions = OPTIONS;
    state.worldW = world.dims.w;
    state.worldH = world.dims.h;
    state.terrainVersion = TERRAIN_GENERATION_VERSION;
    state.heightMap = world.heights;
    state.terrainResolution = world.resolution;
    state.terrainPixW = world.pixW;
    state.terrainPixH = world.pixH;
    state.seaLevel = world.sea;
    state.entities = [];
    state.nextEntityId = 1;

    initStartingKingdom();

    const buildings = state.entities.filter(entity => !entity.dead && entity.isBuilding());
    assert.ok(buildings.length >= 20, "the opening layout must keep its full building set");
    const wet = buildings.filter(entity => {
        const h = heightAt(entity.x, entity.y);
        return Number.isFinite(h) && h < world.sea + 0.012;
    });
    assert.deepEqual(wet.map(entity => `${entity.type}@${entity.x},${entity.y}`), []);
    const keep = buildings.find(entity => entity.type === TYPE.KEEP);
    assert.ok(keep, "the opening realm needs a keep");
    assert.ok(Math.hypot(keep.x - world.dims.w / 2, keep.y - world.dims.h / 2) <= 12,
        "the keep must stay near the centre of the founded realm");
});
