// Prompt 8 stress ladder — the infinite world under growing load.
//
// The ladder doubles the number of generated chunks (32 → 64 → 128 → 256)
// across all four cardinal directions and both diagonal quadrants, then
// re-generates every chunk in reverse order and requires the same checksum.
// Beyond that it checks 10,000 scattered chunk IDs, 600 persisted changed
// chunks with a one-chunk incremental rewrite, and repeated hydration of the
// same stored world. Timings are reported as diagnostics, not as budgets.
import test from "node:test";
import assert from "node:assert/strict";
import { performance } from "node:perf_hooks";
import { resetState, state } from "../../js/core/state.js";
import {
    FRONTIER_GENERATOR_VERSION, createFrontierState, generateFrontierChunk,
} from "../../js/world/frontier.js";
import { chunkId, parseChunkId } from "../../js/world/coordinates.js";
import {
    buildWorldEnvelope,
} from "../../js/world/world-envelope.js";
import {
    createChunkPersistence, createMemoryChunkDriver,
} from "../../js/world/chunk-persistence.js";
import { CLIMATES, normalizeWorldOptions, resolveWorldDimensions, seaLevelFor } from "../../js/world/terrain-model.js";

function seedWorld(seed = 424242) {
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
    state.frontier = createFrontierState({ mode: "endless", generatorVersion: FRONTIER_GENERATOR_VERSION });
    state.hasStarted = true;
    state.isPaused = true;
}

// An "expedition" across the world: four cardinal arms out of the start land
// plus two diagonal arms that cross the negative and positive quadrants.
function expeditionChunks(limit = 256) {
    const coords = [];
    const seen = new Set();
    const add = (cx, cy) => {
        if (coords.length >= limit) return;
        const key = cx + "," + cy;
        if (seen.has(key)) return;
        seen.add(key);
        coords.push([cx, cy]);
    };
    for (let i = 0; coords.length < limit; i++) {
        add(i * 31, 2);
        add(-i * 31, 3);
        add(7, i * 31);
        add(8, -i * 31);
        add(500 + i * 23, -500 - i * 29);
        add(-900 - i * 19, 700 + i * 27);
    }
    return coords;
}

test("step-up load: 32 → 64 → 128 → 256 chunks generate in any order and every checksum repeats", (t) => {
    const coords = expeditionChunks(256);
    assert.equal(coords.length, 256);
    seedWorld();
    const checksums = new Map();
    for (const step of [32, 64, 128, 256]) {
        const started = performance.now();
        for (let index = 0; index < step; index++) {
            const [cx, cy] = coords[index];
            const key = cx + "," + cy;
            const chunk = generateFrontierChunk(cx, cy);
            assert.equal(chunk.chunkId, key);
            if (checksums.has(key)) assert.equal(chunk.checksum, checksums.get(key), "chunk " + key + " changed on the next step");
            else checksums.set(key, chunk.checksum);
        }
        const elapsed = performance.now() - started;
        t.diagnostic(`step ${step}: ${elapsed.toFixed(0)} ms for ${step} chunks (${(elapsed / step).toFixed(1)} ms each)`);
        assert.ok(elapsed < 60_000, "the load step must stay well inside the test timeout");
    }
    // Every one of the 256 chunks keeps its checksum when generated again in
    // the opposite order (a fresh seed reset also clears generator caches).
    seedWorld();
    const started = performance.now();
    let mismatches = 0;
    for (let index = coords.length - 1; index >= 0; index--) {
        const [cx, cy] = coords[index];
        const chunk = generateFrontierChunk(cx, cy);
        if (chunk.checksum !== checksums.get(cx + "," + cy)) mismatches += 1;
    }
    const elapsed = performance.now() - started;
    t.diagnostic(`reverse pass: ${elapsed.toFixed(0)} ms for ${coords.length} chunks`);
    assert.equal(mismatches, 0, "a chunk changed when the world was generated in reverse order");
    assert.equal(new Set(checksums.values()).size > 200, true, "256 different places must not collapse onto a few payloads");
});

test("10,000 scattered chunk IDs are unique, canonical and reversible", () => {
    const ids = new Set();
    for (let index = 0; index < 10_000; index++) {
        const cx = ((index * 7919) % 60_001) - 30_000;
        const cy = ((index * 104_729) % 60_001) - 30_000;
        const id = chunkId(cx, cy);
        assert.equal(id, cx + "," + cy);
        assert.ok(!ids.has(id), "duplicate chunk ID " + id);
        ids.add(id);
        if (index % 97 === 0) assert.deepEqual(parseChunkId(id), { cx, cy });
    }
    assert.equal(ids.size, 10_000);
});

test("every climate and seed generates its own deterministic chunk", (t) => {
    const climates = CLIMATES.map(entry => entry.id);
    assert.equal(climates.length, 14);
    const checksums = new Map();
    const biomes = new Set();
    for (const climate of climates) {
        for (const seed of [424242, 31337]) {
            seedWorld(seed);
            state.worldOptions = normalizeWorldOptions({
                size: "standard", shape: "continent", climate,
                landmass: 50, ruggedness: 55, forests: 52, water: 48, fertility: 55, resources: 50,
                mountains: 55, rivers: 50, lakes: 50, coastline: 50, snow: 50, wetlands: 50, aridity: 50,
            });
            state.seaLevel = seaLevelFor(state.worldOptions);
            const chunk = generateFrontierChunk(37, -41);
            checksums.set(climate + ":" + seed, chunk.checksum);
            if (seed === 424242) biomes.add(climate + ":" + chunk.summary.dominantBiome);
        }
    }
    for (const climate of climates) {
        assert.notEqual(checksums.get(climate + ":424242"), checksums.get(climate + ":31337"), climate + " ignored the seed");
    }
    const firstSeed = climates.map(climate => checksums.get(climate + ":424242"));
    const distinct = new Set(firstSeed).size;
    t.diagnostic(`climates: ${climates.length}, distinct chunk checksums: ${distinct}, dominant biomes: ${[...new Set([...biomes].map(row => row.split(":")[1]))].join(", ")}`);
    assert.equal(distinct, climates.length, "each of the 14 climates must shape the sampled chunk differently");
    // A second seed of the same climate repeats its own payload exactly.
    const first = generateFrontierChunk(37, -41).checksum;
    assert.equal(first, checksums.get(climates[climates.length - 1] + ":31337"));
});

// ── durable chunk storage at 600 changed chunks ───────────────────────────
const BITS_A = "0".repeat(255) + "1";
const BITS_B = "0".repeat(255) + "3";

function emptyExplored() {
    const { w, h } = resolveWorldDimensions({ size: "standard" });
    return Array.from({ length: w }, () => Array(h).fill(false));
}

function building(id, x, y, type = 1) {
    return { id, type, x, y, dead: false };
}

function makeChangedSnapshot(count, tick = 10, seed = 515151) {
    const entities = [], roads = {}, trees = {}, exploredChunks = [];
    const columns = Math.ceil(Math.sqrt(count));
    for (let index = 0; index < count; index++) {
        const cx = (index % columns) - Math.floor(columns / 2);
        const cy = Math.floor(index / columns) - Math.floor(columns / 2);
        const x = cx * 32 + 5, y = cy * 32 + 6;
        entities.push(building("b" + index, x, y, 1));
        entities.push({ id: "f" + index, type: 2, x: x + 2, y: y + 1, dead: false, field: { crop: "rye" } });
        roads[x + ":" + (y + 3)] = { type: "dirt" };
        trees[(x + 1) + ":" + (y + 2)] = { felled: [{ species: "oak" }, { species: "oak" }], planted: [{ species: "pine" }] };
        exploredChunks.push({ cx, cy, bits: index % 2 ? BITS_B : BITS_A });
    }
    const snapshot = {
        playerName: "Stress Keeper",
        worldSeed: seed,
        worldOptions: { size: "standard" },
        terrainVersion: 4,
        tick,
        frontier: { version: 2, generatorVersion: 2, enabled: true, mode: "endless", exploredChunks, count: exploredChunks.length },
        explored: emptyExplored(),
        entities,
        roads: { version: 1, tiles: roads },
        treeVegetation: { tiles: trees },
        water: { version: 1, tiles: {} },
    };
    snapshot.world = buildWorldEnvelope(snapshot);
    return snapshot;
}

test("600 changed chunks persist, hydrate and rewrite exactly one chunk after a change", async () => {
    const first = makeChangedSnapshot(600, 100, 808080);
    assert.equal(first.world.chunkIndex.length, 600);
    const driver = createMemoryChunkDriver();
    const persistence = createChunkPersistence({ driver, now: () => 11_000 });
    const started = performance.now();
    const written = await persistence.persistSnapshot(first, { profileId: "stress", savedAt: 11_000 });
    const elapsed = performance.now() - started;
    assert.equal(written.ok, true);
    assert.equal(written.written, 600);
    assert.ok(elapsed < 30_000, "600 changed chunks persist inside the test timeout");

    // Repeated load: hydrating the same stored world twice returns the same
    // records with no missing or corrupt rows.
    const loadedA = await persistence.hydrate(first);
    const loadedB = await persistence.hydrate(first);
    assert.equal(loadedA.records.size, 600);
    assert.equal(loadedB.records.size, 600);
    assert.equal(loadedA.missing.length, 0);
    assert.equal(loadedA.corrupt.length, 0);
    assert.equal(loadedA.matchedCommit, true);
    for (const [key, record] of loadedA.records) {
        assert.equal(loadedB.records.get(key).checksum, record.checksum, "second hydrate changed chunk " + key);
    }

    const duplicate = await persistence.persistSnapshot(first, { profileId: "stress", savedAt: 11_100 });
    assert.equal(duplicate.ok, true);
    assert.equal(duplicate.skipped, true);
    assert.equal(duplicate.reused, 600);

    // One changed chunk on the next save rewrites exactly one record.
    const second = JSON.parse(JSON.stringify(first));
    second.tick = 101;
    second.entities.push(building("extra-house", 32 * 3 + 9, 32 * (-2) + 4, 1));
    second.roads.tiles[(32 * 3 + 11) + ":" + (32 * (-2) + 7)] = { type: "stone" };
    second.world = buildWorldEnvelope(second);
    const incremental = await persistence.persistSnapshot(second, { profileId: "stress", savedAt: 12_000 });
    assert.equal(incremental.ok, true);
    assert.equal(incremental.written, 1, "only the changed chunk is rewritten");
    assert.equal(incremental.reused, 599, "the other 599 chunks are reused with their earlier timestamps");
    assert.equal(incremental.total, 600);
    const after = await persistence.hydrate(second);
    assert.equal(after.matchedCommit, true);
    assert.equal(after.records.get("3,-2").deltas.buildings.length, 3);
    assert.equal(after.records.get("3,-2").savedAt, 12_000);
    const counts = await driver.stats();
    assert.equal(counts.chunks, 600, "stored chunk count covers every changed chunk: " + JSON.stringify(counts));
});
