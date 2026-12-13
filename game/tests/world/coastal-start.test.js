import test from "node:test";
import assert from "node:assert/strict";
import { resetState, state } from "../../js/core/state.js";
import { generateWorldData, TERRAIN_GENERATION_VERSION } from "../../js/world/terrain-model.js";
import { initStartingKingdom } from "../../js/world/entities.js";
import { BUILDING_SIZE } from "../../js/core/config.js";
import { TYPE } from "../../js/core/types.js";

const SEED = 20261214;
const OPTIONS = {
    size: "standard", shape: "coastal", climate: "temperate", landmass: 50,
    ruggedness: 55, forests: 52, water: 48, fertility: 55, resources: 50,
    coastline: 65,
};

function heightAt(world, x, y) {
    const px = Math.min(world.pixW - 1, Math.max(0, Math.floor((x + 0.5) * world.resolution)));
    const py = Math.min(world.pixH - 1, Math.max(0, Math.floor((y + 0.5) * world.resolution)));
    return world.heights[py * world.pixW + px];
}

// The same footprint contract the renderer and collision code use: the anchor
// is centred at x+0.5/y+0.5, so even sizes extend east and south.
function footprintOffsets(type) {
    const size = BUILDING_SIZE[type] || { w: 1, h: 1 };
    return {
        minX: -Math.floor((Math.max(1, Number(size.w) || 1) - 1) / 2),
        maxX: Math.floor(Math.max(1, Number(size.w) || 1) / 2),
        minY: -Math.floor((Math.max(1, Number(size.h) || 1) - 1) / 2),
        maxY: Math.floor(Math.max(1, Number(size.h) || 1) / 2),
    };
}

function wetFootprintTiles(world, entity) {
    const offsets = footprintOffsets(entity.type);
    const wet = [];
    for (let oy = offsets.minY; oy <= offsets.maxY; oy++) {
        for (let ox = offsets.minX; ox <= offsets.maxX; ox++) {
            const h = heightAt(world, entity.x + ox, entity.y + oy);
            if (Number.isFinite(h) && h < world.sea + 0.012) wet.push(`${entity.x + ox},${entity.y + oy}`);
        }
    }
    return wet;
}

function openRealm(seed, options) {
    const world = generateWorldData(seed, options, TERRAIN_GENERATION_VERSION);
    resetState();
    state.worldSeed = seed;
    state.worldOptions = { ...options };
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
    return world;
}

test("a coastal start keeps the realm centre on land instead of in the sea", () => {
    // The old coastal mask put land only at the far west edge, so the centre
    // keep had to be pushed into the last dry corner and most of the map was
    // open water. The centre of the founded realm must now be dry.
    const world = generateWorldData(SEED, OPTIONS, TERRAIN_GENERATION_VERSION);
    const centreX = Math.floor(world.dims.w / 2);
    const centreY = Math.floor(world.dims.h / 2);
    assert.ok(heightAt(world, centreX, centreY) >= world.sea + 0.012);
});

test("every tile of every opening building footprint is dry across coastal seeds and slider extremes", () => {
    const cases = [];
    for (let index = 0; index < 20; index++) {
        cases.push({ seed: SEED + index * 17, options: OPTIONS });
    }
    // The coastline slider is the hardest case for a broad land start. Probe
    // low-land/high-water and high-land/low-water as well as the default.
    cases.push(
        { seed: SEED, options: { ...OPTIONS, landmass: 28, water: 72, coastline: 84 } },
        { seed: SEED, options: { ...OPTIONS, landmass: 72, water: 28, coastline: 28 } }
    );

    for (const { seed, options } of cases) {
        const label = `seed ${seed}, land ${options.landmass}, water ${options.water}, coast ${options.coastline}`;
        const world = openRealm(seed, options);
        const buildings = state.entities.filter(entity => !entity.dead && entity.isBuilding());
        assert.ok(buildings.length >= 20, `${label}: the opening layout lost buildings (${buildings.length})`);
        const wet = buildings
            .map(entity => ({ entity, tiles: wetFootprintTiles(world, entity) }))
            .filter(row => row.tiles.length);
        assert.deepEqual(
            wet.map(row => `${row.entity.type}@${row.entity.x},${row.entity.y}:${row.tiles.join("|")}`),
            [],
            `${label}: opening buildings cross the shoreline`
        );
        const keep = buildings.find(entity => entity.type === TYPE.KEEP);
        assert.ok(keep, `${label}: the opening realm needs a keep`);
        assert.ok(
            Math.hypot(keep.x - world.dims.w / 2, keep.y - world.dims.h / 2) <= 12,
            `${label}: the keep must stay near the centre of the founded realm`
        );
    }
});
