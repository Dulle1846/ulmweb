import test from "node:test";
import assert from "node:assert/strict";
import { state } from "../../js/core/state.js";
import {
    FRONTIER_BLEND, FRONTIER_CHUNK, FRONTIER_CHUNK_BITS, FRONTIER_CHUNK_HEX_LENGTH,
    FRONTIER_CHUNK_WORDS, FRONTIER_MAX_CHUNK_COORD, FRONTIER_MAX_EXPLORED_CHUNKS,
    FrontierSaveLimitError, createFrontierState, countFrontierExplored,
    decodeFrontierChunkBits, encodeFrontierChunkBits, frontierBitsPopcount,
    frontierChunkKey, frontierDistanceToLegacy, frontierExploredAt, frontierHash,
    frontierInLegacy, isFrontierChunkCoordinate, restoreFrontierState,
    revealFrontierArea, sampleFrontier, serializeFrontierState,
    setFrontierExploredAt, clearFrontierExploredAt,
} from "../../js/world/frontier.js";
import { migrateSaveSnapshot } from "../../js/core/save-migrations.js";
import { isWaterAt } from "../../js/world/world.js";
import { addHazardScar, createHazardScars, isHazardTileBlocked, normalizeHazardScars } from "../../js/systems/hazard-scars.js";
import { normalizePopulationState, validatePopulationState } from "../../js/systems/population-register.js";
import { ensureSettlementOwnerState } from "../../js/systems/settlement-owners.js";
import { SAVE_SCHEMA_VERSION, validateSaveSnapshot } from "../../js/core/save-validation.js";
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

test("the frontier hash stays deterministic and collision-free at large coordinates", () => {
    seedRealm();
    const coordinates = [
        [-4500, -4500], [-4500, 4500], [4500, -4500], [4500, 4500],
        [1000000, 1000000], [-1000000, 999999], [176, 90], [175, 90],
    ];
    const seen = new Map();
    for (const [x, y] of coordinates) {
        const hash = frontierHash(424242, x, y);
        assert.equal(hash, frontierHash(424242, x, y), "the same coordinate always hashes the same");
        assert.ok(Number.isFinite(hash) && hash >= 0 && hash < 1, "the 53-bit hash stays a unit fraction");
        assert.ok(!seen.has(hash), "distinct far coordinates must not collide: " + x + "," + y);
        seen.set(hash, [x, y]);
    }
    assert.equal(frontierHash(424242, -17, 900), frontierHash(424242, -17, 900));
    const near = sampleFrontier(-48.5, 91.25);
    const far = sampleFrontier(-4500.5, 4500.25);
    assert.notEqual(near.h, far.h, "far terrain must not repeat the start field");
    assert.equal(far.h, sampleFrontier(-4500.5, 4500.25).h);
    assert.equal(far.m, sampleFrontier(-4500.5, 4500.25).m);
    assert.equal(far.t, sampleFrontier(-4500.5, 4500.25).t);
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

test("seventy thousand frontier tiles survive a save exactly, with no 60k prune", () => {
    seedRealm();
    revealFrontierArea(5000, 5000, 150);
    assert.ok(countFrontierExplored() > 60000,
        "more than the retired 60,000-tile cap must stay revealed; got " + countFrontierExplored());
    assert.equal(frontierExploredAt(5000, 5000), true);
    assert.equal(frontierExploredAt(5000 + 150, 5000), false, "outside the reveal radius stays fogged");
    const saved = serializeFrontierState();
    assert.equal(saved.version, 2);
    assert.ok(saved.exploredChunks.length > 1);
    assert.ok(saved.exploredChunks.length <= FRONTIER_MAX_EXPLORED_CHUNKS);
    assert.ok(saved.exploredChunks.every(chunk => chunk.bits.length === 256));
    assert.equal(saved.count, countFrontierExplored());

    state.frontier = createFrontierState({ mode: "endless" });
    restoreFrontierState(saved);
    assert.equal(countFrontierExplored(), saved.count, "the exact explored count must return");
    assert.equal(frontierExploredAt(5000, 5000), true);
    assert.deepEqual(serializeFrontierState(), saved, "the restored chunk bitsets must be byte-for-byte identical");
});

test("the chunk codec, popcount and coordinate guard have one owner", () => {
    const bits = new Uint32Array(FRONTIER_CHUNK_WORDS).fill(0xffffffff);
    const hex = encodeFrontierChunkBits(bits);
    assert.equal(hex.length, FRONTIER_CHUNK_HEX_LENGTH);
    const decoded = decodeFrontierChunkBits(hex);
    assert.deepEqual(Array.from(decoded), Array.from(bits), "the owner codec must round-trip every word");
    assert.equal(frontierBitsPopcount(decoded), FRONTIER_CHUNK_BITS);
    assert.equal(decodeFrontierChunkBits(hex.slice(1)), null, "a short hex string is not a chunk");
    assert.equal(decodeFrontierChunkBits("z".repeat(FRONTIER_CHUNK_HEX_LENGTH)), null, "non-hex text is not a chunk");
    assert.equal(isFrontierChunkCoordinate(0, 0), true);
    assert.equal(isFrontierChunkCoordinate(-FRONTIER_MAX_CHUNK_COORD, FRONTIER_MAX_CHUNK_COORD), true);
    assert.equal(isFrontierChunkCoordinate(FRONTIER_MAX_CHUNK_COORD + 1, 0), false);
    assert.equal(isFrontierChunkCoordinate(0.5, 0), false);
});

test("a save at the chunk limit round-trips every explored bit, and one more chunk is refused by name", () => {
    seedRealm();
    const oneBit = new Uint32Array(FRONTIER_CHUNK_WORDS);
    oneBit[0] = 1;
    for (let index = 0; index < FRONTIER_MAX_EXPLORED_CHUNKS; index++) {
        const cx = (index % 128) - 64;
        const cy = Math.floor(index / 128) - 32;
        state.frontier.chunks.set(frontierChunkKey(cx, cy), oneBit.slice());
    }
    state.frontier.exploredCount = FRONTIER_MAX_EXPLORED_CHUNKS;
    const saved = serializeFrontierState();
    assert.equal(saved.exploredChunks.length, FRONTIER_MAX_EXPLORED_CHUNKS);
    assert.equal(saved.count, FRONTIER_MAX_EXPLORED_CHUNKS);
    const snapshot = {
        saveSchemaVersion: SAVE_SCHEMA_VERSION,
        worldSeed: 424242,
        entities: [],
        resources: { wood: 1, stone: 1, gold: 1, food: 1 },
        frontier: saved,
    };
    assert.doesNotThrow(() => validateSaveSnapshot(snapshot), "a save the writer emits at the limit must validate");
    state.frontier = createFrontierState({ mode: "endless" });
    restoreFrontierState(saved);
    assert.equal(countFrontierExplored(), saved.count, "every explored tile must return");
    assert.equal(state.frontier.chunks.size, FRONTIER_MAX_EXPLORED_CHUNKS);
    assert.deepEqual(serializeFrontierState(), saved, "every chunk bit must survive at the limit");

    // Above the limit the writer refuses with a named error instead of emitting
    // a save that its own validator rejects.
    state.frontier.chunks.set(frontierChunkKey(500, 500), oneBit.slice());
    state.frontier.exploredCount += 1;
    assert.throws(() => serializeFrontierState(), error =>
        error instanceof FrontierSaveLimitError &&
        error.code === "FRONTIER_SAVE_LIMIT" &&
        error.maxChunks === FRONTIER_MAX_EXPLORED_CHUNKS &&
        error.chunkCount === FRONTIER_MAX_EXPLORED_CHUNKS + 1 &&
        error.message.includes("at most " + FRONTIER_MAX_EXPLORED_CHUNKS),
        "the writer must name the chunk limit, never truncate or write an unloadable save");
    const oversized = { ...snapshot, frontier: { ...saved, exploredChunks: [...saved.exploredChunks, saved.exploredChunks[0]] } };
    assert.throws(() => validateSaveSnapshot(oversized), /oversized frontier exploration record/i);
});

test("schema 16 frontier rows migrate to schema 17 chunks and reject broken data by name", () => {
    seedRealm();
    const legacy = migrateSaveSnapshot({
        saveSchemaVersion: 16,
        frontier: {
            version: 1,
            enabled: true,
            mode: "endless",
            explored: [[176, 90], [5000, 5000], [-4500, 4500]],
        },
    });
    assert.equal(SAVE_SCHEMA_VERSION, 17);
    assert.equal(legacy.saveSchemaVersion, 17);
    assert.equal(legacy.frontier.version, 2);
    assert.equal(legacy.frontier.explored, undefined);
    assert.equal(legacy.frontier.exploredChunks.length, 3);
    assert.ok(legacy.frontier.exploredChunks.every(chunk => chunk.bits.length === 256));
    restoreFrontierState(legacy.frontier);
    assert.equal(frontierExploredAt(176, 90), true);
    assert.equal(frontierExploredAt(5000, 5000), true);
    assert.equal(frontierExploredAt(-4500, 4500), true);
    assert.equal(countFrontierExplored(), 3);

    const oversized = Array.from({ length: 60001 }, () => [5000, 5000]);
    assert.throws(() => migrateSaveSnapshot({
        saveSchemaVersion: 16,
        frontier: { version: 1, explored: oversized },
    }), /oversized frontier/i, "oversized legacy rows must be named, not silently dropped");
    assert.throws(() => migrateSaveSnapshot({
        saveSchemaVersion: 16,
        frontier: { version: 1, explored: [["not-a-coordinate", 2]] },
    }), /invalid frontier tile/i, "broken legacy rows must be named, not silently dropped");

    const chunk = { cx: 0, cy: 0, bits: "0".repeat(256) };
    const duplicateSnapshot = {
        saveSchemaVersion: SAVE_SCHEMA_VERSION,
        worldSeed: 20261210,
        entities: [],
        resources: { wood: 1, stone: 1, gold: 1, food: 1 },
        frontier: { version: 2, enabled: true, mode: "endless", exploredChunks: [chunk, { ...chunk }] },
    };
    assert.throws(() => validateSaveSnapshot(duplicateSnapshot), /duplicate frontier chunk/i);
    const badChunkSnapshot = JSON.parse(JSON.stringify(duplicateSnapshot));
    badChunkSnapshot.frontier.exploredChunks = [{ cx: 0, cy: 0, bits: "0".repeat(255) }];
    assert.throws(() => validateSaveSnapshot(badChunkSnapshot), /invalid frontier chunk/i);
});

test("a road placed far outside the old rectangle saves and restores without a wrong index", () => {
    seedRealm();
    state.resources = { wood: 100, stone: 100, gold: 100, food: 100 };
    state.entities = [];
    state.roads = { version: 1, revision: 0, tiles: {} };
    let roadX = -4500, roadY = -4500;
    for (let attempt = 0; attempt < 4096 && isWaterAt(roadX + 0.5, roadY + 0.5); attempt++) {
        roadX = -4500 + (attempt % 64);
        roadY = -4500 + Math.floor(attempt / 64);
    }
    assert.equal(isWaterAt(roadX + 0.5, roadY + 0.5), false, "the probe must find far dry land");
    revealFrontierArea(roadX, roadY, 4);
    const placed = placeRoad(roadX, roadY, "dirt");
    assert.equal(placed.ok, true, placed.reason);
    const key = roadX + ":" + roadY;
    const saved = serializeRoads();
    assert.ok(saved.tiles[key], "the save DTO must keep a far negative key");
    restoreRoads(saved);
    assert.ok(state.roads.tiles[key], "the restored road must keep its far negative key");
    assert.equal(getRoadCount(), 1);
});

test("a far hazard scar cannot collide with a legacy linear index", () => {
    seedRealm();
    state.environmentalHazards = { scars: createHazardScars() };
    assert.ok(addHazardScar(state.environmentalHazards, "lava", 5000, 0, 1));
    assert.equal(isHazardTileBlocked(5000, 0), true);
    // The retired index math folded (5000, 0) onto this legacy tile.
    assert.equal(isHazardTileBlocked(72, 28), false,
        "a far hazard must not paint an unrelated start-region tile");
    state.environmentalHazards = null;
});

test("far negative homes, seats and hazard scars keep their signed coordinates", () => {
    seedRealm();
    // A house west of the origin must not be clamped onto the island and must
    // not make its own save unloadable.
    const population = normalizePopulationState({
        households: { "house:-5000:-4200": { id: "house:-5000:-4200", x: -5000, y: -4200, wealth: 12 } },
    });
    assert.equal(population.households["house:-5000:-4200"].x, -5000);
    assert.equal(population.households["house:-5000:-4200"].y, -4200);
    assert.doesNotThrow(() => validatePopulationState(population));

    // The same applies to a seat's stored position.
    state.settlements = {
        version: 1, revision: 0, seeded: true, nextNameIndex: 1,
        seats: [{ buildingId: "far-hall", name: "Far Hall", x: -5000, y: -4200, stores: {}, treasury: {} }],
    };
    const owners = ensureSettlementOwnerState();
    assert.equal(owners.seats[0].x, -5000);
    assert.equal(owners.seats[0].y, -4200);

    // A hazard mark keeps its negative coordinate through a save round-trip.
    state.environmentalHazards = { scars: createHazardScars() };
    assert.ok(addHazardScar(state.environmentalHazards, "lava", -5000, -4200, 1));
    assert.equal(isHazardTileBlocked(-5000, -4200), true);
    const restored = normalizeHazardScars(state.environmentalHazards.scars);
    assert.equal(restored.lava[0].x, -5000);
    assert.equal(restored.lava[0].y, -4200);
    state.environmentalHazards = null;
    state.settlements = null;
});

test("clearing the last explored tile drops its empty chunk", () => {
    seedRealm();
    assert.equal(setFrontierExploredAt(-4000, -4000, true), true);
    assert.equal(state.frontier.chunks.size, 1);
    const revision = state.frontier.revision;
    assert.equal(clearFrontierExploredAt(-4000, -4000), true);
    assert.equal(state.frontier.chunks.size, 0, "an emptied chunk must not stay in the save");
    assert.equal(countFrontierExplored(), 0);
    assert.equal(state.frontier.revision, revision + 1);
    assert.equal(serializeFrontierState().exploredChunks.length, 0);
});

test("legacy saves without a frontier field restore as a bounded island", () => {
    seedRealm();
    const restored = restoreFrontierState(undefined, { legacy: true });
    assert.equal(restored.enabled, true);
    assert.equal(restored.mode, "island");
    assert.equal(countFrontierExplored(), 0);
    assert.equal(restored.chunks.size, 0);
    assert.equal(frontierInLegacy(20, 20), true);
    assert.ok(Math.abs(sampleFrontier(176.01, 20.5).h - sampleFrontier(175.5, 20.5).h) < 0.012);
});
