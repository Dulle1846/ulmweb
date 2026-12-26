// Prompt 8 audit — the infinite world's contracts, checked independently.
//
// These tests re-derive each property from the shipped modules instead of
// trusting an earlier proof: IDs over thousands of coordinates, seed and
// generator-version differences, seam continuity for height, water, rivers,
// lakes and biomes across chunk borders, interleaved and abandoned builders,
// cache bounds, far-region provinces and every real cap at its boundary.
import test from "node:test";
import assert from "node:assert/strict";
import { resetState, state } from "../../js/core/state.js";
import {
    FRONTIER_GENERATOR_VERSION, FRONTIER_LEGACY_GENERATOR_VERSION, FRONTIER_MAX_EXPLORED_CHUNKS,
    FrontierSaveLimitError, createFrontierState, generateFrontierChunk, restoreFrontierState,
    revealFrontierArea, sampleFrontier, serializeFrontierState,
} from "../../js/world/frontier.js";
import {
    CHUNK_BITS, CHUNK_SIZE, MAX_CHUNK_COORD, chunkForTile, chunkId, parseChunkId, parseTileId, tileId,
} from "../../js/world/coordinates.js";
import { advanceChunkBuilder, createChunkBuilder } from "../../js/world/chunk-generation.js";
import { collisionCellKey } from "../../js/world/entities.js";
import { createDiplomacyState } from "../../js/systems/diplomacy.js";
import { createMarketState } from "../../js/systems/market.js";
import { ensureWorldMap } from "../../js/systems/world-map.js";
import {
    FRONTIER_PROVINCE_LIMIT, MAX_FRONTIER_REGION, discoverFrontierPolities, ensureFrontierProvinceForChunk,
    normalizeFrontierProvinces, validateFrontierProvincesSnapshot,
} from "../../js/systems/frontier-polities.js";
import {
    dispatchExpedition, ensureExploration, serializeExplorationState, validateExplorationSnapshot,
} from "../../js/systems/exploration.js";
import { REGION_CHUNKS } from "../../js/systems/regional-simulation.js";

function seedWorld({ seed = 424242, version = FRONTIER_GENERATOR_VERSION } = {}) {
    resetState();
    state.worldSeed = seed;
    state.worldW = 160;
    state.worldH = 160;
    state.terrainResolution = 4;
    state.terrainPixW = 640;
    state.terrainPixH = 640;
    state.seaLevel = 0.33;
    state.worldOptions = {
        __normalized: true, size: "standard", shape: "continent", climate: "temperate",
        landmass: 50, ruggedness: 55, forests: 52, water: 48, fertility: 55, resources: 50,
        mountains: 55, rivers: 50, lakes: 50, coastline: 50, snow: 50, wetlands: 50, aridity: 50,
    };
    state.heightMap = new Float32Array(640 * 640).fill(0.52);
    state.moistureMap = new Float32Array(640 * 640).fill(0.55);
    state.temperatureMap = new Float32Array(640 * 640).fill(0.6);
    state.explored = Array.from({ length: 160 }, () => Array(160).fill(true));
    state.frontier = createFrontierState({ mode: "endless", generatorVersion: version });
    state.hasStarted = true;
    state.isPaused = true;
    state.year = 2;
    state.tick = 20;
    state.kingdomName = "Eldria";
    state.entities = [];
    state.buildingCollisionVersion = 0;
    state.diplomacy = createDiplomacyState();
    state.market = createMarketState();
    state.roads = null;
    state.resources = { wood: 9000, stone: 9000, gold: 1_000_000, food: 1_000_000 };
    state.worldMap = null;
    state.exploration = null;
}

function builderFor(cx, cy) {
    return createChunkBuilder(cx, cy, {
        sample: (x, y) => sampleFrontier(x, y, state.worldOptions, { ground: true }),
        seed: state.worldSeed,
        options: state.worldOptions,
        sea: state.seaLevel,
        generatorVersion: FRONTIER_GENERATOR_VERSION,
    });
}

test("chunk and tile IDs stay unique and reversible over 14,641 chunk coordinates and the guard edges", () => {
    const ids = new Set();
    let count = 0;
    for (let cx = -60; cx <= 60; cx++) {
        for (let cy = -60; cy <= 60; cy++) {
            const id = chunkId(cx, cy);
            assert.equal(id, cx + "," + cy, "chunk ID is the canonical pair");
            assert.ok(!ids.has(id), "duplicate chunk ID " + id);
            ids.add(id);
            count += 1;
        }
    }
    assert.equal(count, 121 * 121);
    assert.equal(ids.size, count);
    for (const cx of [-MAX_CHUNK_COORD, MAX_CHUNK_COORD]) {
        for (const cy of [-MAX_CHUNK_COORD, 0, MAX_CHUNK_COORD]) {
            const id = chunkId(cx, cy);
            assert.ok(!ids.has(id), "guard-edge chunk ID collided: " + id);
            assert.deepEqual(parseChunkId(id), { cx, cy });
            ids.add(id);
        }
    }
    assert.equal(chunkId(MAX_CHUNK_COORD + 1, 0), null);
    assert.equal(chunkId(-MAX_CHUNK_COORD - 1, 0), null);

    const tileIds = new Set();
    for (let x = -70; x <= 70; x++) {
        for (let y = -70; y <= 70; y++) {
            const id = tileId(x, y);
            assert.ok(!tileIds.has(id));
            tileIds.add(id);
            assert.deepEqual(parseTileId(id), { x, y });
        }
    }
    assert.equal(tileIds.size, 141 * 141);

    // Every tile maps into exactly one (chunk, bit) frame and the frame
    // reconstructs the tile, including west and north of the origin.
    const frames = new Set();
    for (let x = -40; x <= 40; x++) {
        for (let y = -40; y <= 40; y++) {
            const cell = chunkForTile(x, y);
            assert.ok(cell, "tile " + x + ":" + y + " must have a chunk frame");
            assert.equal(cell.tileId, x + ":" + y);
            assert.equal(cell.chunkId, cell.cx + "," + cell.cy);
            assert.ok(cell.cx * CHUNK_SIZE + cell.localX === x, "chunk origin + local x must return the tile");
            assert.ok(cell.cy * CHUNK_SIZE + cell.localY === y, "chunk origin + local y must return the tile");
            assert.ok(cell.localX >= 0 && cell.localX < CHUNK_SIZE && cell.localY >= 0 && cell.localY < CHUNK_SIZE);
            assert.equal(cell.bit, cell.localY * CHUNK_SIZE + cell.localX);
            assert.ok(cell.bit >= 0 && cell.bit < CHUNK_BITS);
            const frame = cell.chunkId + "|" + cell.bit;
            assert.ok(!frames.has(frame), "two tiles share chunk bit " + frame);
            frames.add(frame);
        }
    }
    assert.equal(frames.size, 81 * 81);
});

test("full chunk payloads change with the seed and with the generator version", () => {
    const coords = [[7, -3], [-11, 4], [126, -125]];
    seedWorld({ seed: 424242 });
    const first = coords.map(([cx, cy]) => generateFrontierChunk(cx, cy));
    seedWorld({ seed: 424242 });
    const again = coords.map(([cx, cy]) => generateFrontierChunk(cx, cy));
    first.forEach((chunk, index) => {
        assert.equal(again[index].checksum, chunk.checksum, "same seed must repeat the checksum at " + coords[index]);
        assert.deepEqual(again[index].arrays.height, chunk.arrays.height);
        assert.deepEqual(again[index].arrays.biome, chunk.arrays.biome);
        assert.deepEqual(again[index].summary.resources, chunk.summary.resources);
        assert.deepEqual(again[index].summary.settlementSites, chunk.summary.settlementSites);
    });
    const others = new Map();
    for (const seed of [31337, 999983]) {
        seedWorld({ seed });
        const chunks = coords.map(([cx, cy]) => generateFrontierChunk(cx, cy));
        chunks.forEach((chunk, index) => {
            assert.notEqual(chunk.checksum, first[index].checksum, "seed " + seed + " matched seed 424242 at " + coords[index]);
        });
        others.set(seed, chunks.map(chunk => chunk.checksum));
    }
    assert.notDeepEqual(others.get(31337), others.get(999983), "two different seeds must differ at every sampled chunk");

    seedWorld({ seed: 424242, version: FRONTIER_LEGACY_GENERATOR_VERSION });
    const legacy = coords.map(([cx, cy]) => generateFrontierChunk(cx, cy));
    legacy.forEach((chunk, index) => {
        assert.equal(chunk.generatorVersion, FRONTIER_LEGACY_GENERATOR_VERSION);
        assert.notEqual(chunk.checksum, first[index].checksum, "generator version 1 and 2 must not share a payload");
    });
    assert.equal(first[0].generatorVersion, FRONTIER_GENERATOR_VERSION);
});

test("chunk borders keep height, water, rivers, lakes and biomes continuous", () => {
    seedWorld();
    const sea = state.seaLevel;
    // Borders on plain land, on the coast near tile x=960 / y=-1000, inside the
    // old rectangle seam and on far frontier ground.
    const pairs = [
        [28, -32, "x"], [29, -31, "x"], [28, -25, "x"], [30, -20, "y"],
        [-25, -50, "x"], [-18, -49, "y"], [-22, 12, "y"], [-25, 15, "y"], [-20, 14, "x"],
        [12, 17, "y"], [15, 25, "x"], [0, -1, "y"], [5, 0, "x"],
    ];
    const fields = ["height", "moisture", "temperature", "river", "lake"];
    let borderWaterFlips = 0, interiorWaterFlips = 0, borderBiomeFlips = 0, interiorBiomeFlips = 0;
    for (const [cx, cy, axis] of pairs) {
        const a = generateFrontierChunk(cx, cy).arrays;
        const b = generateFrontierChunk(axis === "x" ? cx + 1 : cx, axis === "x" ? cy : cy + 1).arrays;
        const at = (arr, row, col) => axis === "x" ? arr[row * CHUNK_SIZE + col] : arr[col * CHUNK_SIZE + row];
        for (const field of fields) {
            let borderMax = 0, interiorMax = 0;
            for (let row = 0; row < CHUNK_SIZE; row++) {
                borderMax = Math.max(borderMax, Math.abs(at(a[field], row, 31) - at(b[field], row, 0)));
                for (let col = 0; col < 31; col++) {
                    interiorMax = Math.max(interiorMax,
                        Math.abs(at(a[field], row, col) - at(a[field], row, col + 1)),
                        Math.abs(at(b[field], row, col) - at(b[field], row, col + 1)));
                }
            }
            assert.ok(borderMax <= interiorMax + 0.005,
                `${field} jumps ${borderMax.toFixed(4)} across border ${cx},${cy} ${axis} vs ${interiorMax.toFixed(4)} inside the chunks`);
        }
        for (let row = 0; row < CHUNK_SIZE; row++) {
            const edgeA = at(a.height, row, 31), edgeB = at(b.height, row, 0);
            const waterA = edgeA < sea, waterB = edgeB < sea;
            if (waterA !== waterB) {
                borderWaterFlips += 1;
                assert.ok(Math.min(Math.abs(edgeA - sea), Math.abs(edgeB - sea)) < 0.01,
                    "a water line may only cross a border at the coast height, not as a seam");
            }
            if ((at(a.height, row, 15) < sea) !== (at(a.height, row, 16) < sea)) interiorWaterFlips += 1;
            if (at(a.biome, row, 31) !== at(b.biome, row, 0)) borderBiomeFlips += 1;
            if (at(a.biome, row, 15) !== at(a.biome, row, 16)) interiorBiomeFlips += 1;
        }
    }
    assert.ok(borderWaterFlips > 0, "the border list must include at least one real coastline crossing");
    assert.ok(borderWaterFlips <= interiorWaterFlips + 2, `water changes ${borderWaterFlips} at borders vs ${interiorWaterFlips} inside`);
    assert.ok(borderBiomeFlips <= interiorBiomeFlips + 2, `biome changes ${borderBiomeFlips} at borders vs ${interiorBiomeFlips} inside`);
});

test("interleaved builders and an abandoned builder all reproduce the synchronous chunk", () => {
    seedWorld();
    const coords = [[2, 3], [-9, -4], [127, -128], [0, 0]];
    const expected = coords.map(([cx, cy]) => generateFrontierChunk(cx, cy).checksum);
    const builders = coords.map(([cx, cy]) => builderFor(cx, cy));
    const abandoned = builderFor(63, 63);
    advanceChunkBuilder(abandoned, 0.2);
    assert.equal(abandoned.done, false, "one tiny slice must not finish the abandoned chunk");
    let rounds = 0;
    while (builders.some(builder => !builder.done) && rounds < 5000) {
        for (const builder of builders) {
            if (!builder.done) advanceChunkBuilder(builder, 0.2);
        }
        rounds += 1;
    }
    assert.ok(rounds > 1, "tiny budgets must yield across many frames");
    builders.forEach((builder, index) => {
        assert.ok(builder.done, "builder " + coords[index] + " must finish");
        assert.equal(builder.result.checksum, expected[index], "interleaved builder changed the payload at " + coords[index]);
    });
    // The abandoned builder left no shared state behind: a fresh run is exact.
    const retry = builderFor(63, 63);
    let slices = 0;
    while (!retry.done && slices < 5000) { advanceChunkBuilder(retry, 0.2); slices += 1; }
    assert.ok(retry.done);
    assert.equal(retry.result.checksum, generateFrontierChunk(63, 63).checksum, "an abandoned build must not poison the next one");
});

test("the chunk ID cache stays canonical past its 4,096-entry bound", () => {
    const first = [];
    for (let index = 0; index < 5000; index++) {
        const cx = index - 2500, cy = (index % 7) - 3;
        const id = chunkId(cx, cy);
        assert.equal(id, cx + "," + cy);
        first.push(id);
    }
    // The bounded cache cleared part-way through; every earlier key still
    // rebuilds the exact same canonical string and parses back.
    for (let index = 0; index < 5000; index += 13) {
        const cx = index - 2500, cy = (index % 7) - 3;
        assert.equal(chunkId(cx, cy), first[index]);
        assert.deepEqual(parseChunkId(chunkId(cx, cy)), { cx, cy });
    }
    assert.equal(chunkId(1.5, 0), null);
    assert.equal(chunkId(0, MAX_CHUNK_COORD + 5), null);
});

test("a frontier province in a far region persists through normalise, validate and reload", () => {
    seedWorld();
    const map = ensureWorldMap();
    // Region rx=200 spans chunks 1600..1607 (tile 51,200), far beyond the
    // former ±128-region guard at tile 33,024.
    state.frontier.exploredChunks = [{ cx: 1600, cy: 4, chunks: 1 }];
    assert.equal(discoverFrontierPolities(map, 2), 1);
    assert.equal(map.frontierProvinces.length, 1, "a far discovered region keeps its province");
    assert.equal(map.frontierProvinces[0].id, "fr:200:0");
    const direct = ensureFrontierProvinceForChunk(map, 1610, 4, 2);
    assert.ok(direct && direct.id === "fr:201:0");
    assert.ok(map.frontierProvinces.some(row => row.id === direct.id), "a directly requested far court is saved, never returned unsaved");
    assert.equal(validateFrontierProvincesSnapshot(map.frontierProvinces), true);
    const roundTrip = normalizeFrontierProvinces(JSON.parse(JSON.stringify(map.frontierProvinces)), 3);
    assert.deepEqual(roundTrip.map(row => row.id), map.frontierProvinces.map(row => row.id));
    assert.equal(MAX_FRONTIER_REGION, Math.ceil(MAX_CHUNK_COORD / REGION_CHUNKS));
    // Every legal chunk coordinate maps into a region the normaliser keeps.
    for (const cx of [-MAX_CHUNK_COORD, -1, 0, 1032, 1600, MAX_CHUNK_COORD]) {
        assert.ok(Math.abs(Math.floor(cx / REGION_CHUNKS)) <= MAX_FRONTIER_REGION, "chunk " + cx + " must have a storable region");
    }
    // A province outside the chunk guard is still refused.
    const outside = normalizeFrontierProvinces([{ ...map.frontierProvinces[0], id: "fr:99999:0" }], 3);
    assert.equal(outside.length, 0);
});

test("the 48-province cap stops new frontier kingdoms at the limit and keeps the first 48", () => {
    seedWorld();
    const map = ensureWorldMap();
    state.frontier.exploredChunks = Array.from({ length: 60 }, (_, rx) => ({ cx: rx * 8 + 2, cy: 2, chunks: 1 }));
    const added = discoverFrontierPolities(map, 2);
    assert.equal(FRONTIER_PROVINCE_LIMIT, 48);
    assert.equal(added, 48);
    assert.equal(map.frontierProvinces.length, 48);
    assert.equal(discoverFrontierPolities(map, 2), 0, "discovering again adds nothing");
    state.frontier.exploredChunks.push({ cx: 61 * 8 + 2, cy: 2, chunks: 1 });
    assert.equal(discoverFrontierPolities(map, 2), 0, "the 49th kingdom is refused by the cap");
    assert.equal(validateFrontierProvincesSnapshot(map.frontierProvinces), true);
    assert.equal(normalizeFrontierProvinces(map.frontierProvinces, 2).length, 48);
    assert.equal(ensureFrontierProvinceForChunk(map, 61 * 8 + 3, 3, 2), null, "a direct 49th court request is refused, not returned unsaved");
    assert.equal(map.frontierProvinces.length, 48);
});

test("the explored-chunk cap refuses the 8,193rd live reveal by name", () => {
    seedWorld();
    const oneBit = new Uint32Array(32);
    oneBit[0] = 1;
    for (let index = 0; index < FRONTIER_MAX_EXPLORED_CHUNKS; index++) {
        const cx = 3000 + (index % 128);
        const cy = 3000 + Math.floor(index / 128);
        state.frontier.chunks.set(cx + "," + cy, oneBit.slice());
    }
    assert.equal(FRONTIER_MAX_EXPLORED_CHUNKS, 8192);
    const saved = serializeFrontierState();
    assert.equal(saved.exploredChunks.length, 8192);
    // A player keeps walking: the live reveal adds a chunk past the save cap.
    assert.equal(revealFrontierArea(3000 * 32 + 5, 3000 * 32 + 5, 12), true);
    assert.throws(() => serializeFrontierState(), error =>
        error instanceof FrontierSaveLimitError
        && error.code === "FRONTIER_SAVE_LIMIT"
        && error.chunkCount > FRONTIER_MAX_EXPLORED_CHUNKS
        && error.maxChunks === FRONTIER_MAX_EXPLORED_CHUNKS
        && error.message.includes("at most " + FRONTIER_MAX_EXPLORED_CHUNKS),
    "the save must name the explored-chunk limit after a live reveal");
    const oversized = { ...saved, exploredChunks: [...saved.exploredChunks, saved.exploredChunks[0]] };
    assert.throws(() => restoreFrontierState(oversized), FrontierSaveLimitError);
    state.frontier = createFrontierState({ mode: "endless" });
    restoreFrontierState(saved);
    assert.equal(state.frontier.chunks.size, 8192, "a save at the limit restores every explored chunk");
});

test("the exploration atlas takes 512 regions and then refuses new charters by name", () => {
    seedWorld();
    const ex = ensureExploration();
    let accepted = 0;
    let refusal = null;
    for (let rx = 0; rx < 520; rx++) {
        ex.expeditions.length = 0;
        const result = dispatchExpedition("chart", rx, 40);
        if (result.ok) accepted += 1;
        else { refusal = result; break; }
    }
    assert.equal(accepted, 512, "the atlas holds 512 regions");
    assert.deepEqual(refusal, { ok: false, reason: "atlas-full" });
    assert.equal(Object.keys(ex.regions).length, 512);
    ex.expeditions.length = 0;
    assert.deepEqual(dispatchExpedition("chart", 600, 40), { ok: false, reason: "atlas-full" });
    const snapshot = serializeExplorationState();
    assert.ok(Object.keys(snapshot.regions).length <= 512);
    assert.equal(validateExplorationSnapshot(snapshot), true);
});

test("collision buckets stay unique across the whole coordinate guard", () => {
    const seen = new Set();
    for (const gx of [-250_007, -250_000, -8193, -8192, -2048, -1, 0, 1, 2048, 8192, 249_999, 250_000, 250_007]) {
        for (const gy of [-250_007, -250_000, -8193, -1, 0, 1, 4096, 8192, 250_000, 250_007]) {
            const key = collisionCellKey(gx, gy);
            assert.ok(Number.isSafeInteger(key) && Math.abs(key) < 1e12, "bucket keys stay exact numbers");
            assert.ok(!seen.has(key), `cells ${gx},${gy} collided with an earlier cell`);
            seen.add(key);
        }
    }
    // A dense far block near the 1,000,000-tile guard, where the old
    // ±2048-cell formula folded every cell into a handful of buckets.
    const block = new Set();
    for (let gx = 249_900; gx <= 250_007; gx++) {
        for (let gy = 249_900; gy <= 250_007; gy++) block.add(collisionCellKey(gx, gy));
    }
    assert.equal(block.size, 108 * 108);
});
