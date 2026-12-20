// Schema-18 save proof for the world envelope and the durable chunk store:
// exact round trip, far frontier changes, a corrupt chunk that never breaks the
// realm, and legacy migration without regenerating existing landscapes.
import test from "node:test";
import assert from "node:assert/strict";
import { runCampaign } from "../campaign/campaign-driver.mjs";
import { resetState, state } from "../../js/core/state.js";
import { createSaveSnapshot, prepareSaveSnapshot, restoreSaveSnapshot } from "../../js/core/save-runtime.js";
import { SAVE_SCHEMA_VERSION, SaveValidationError, validateSaveSnapshot } from "../../js/core/save-validation.js";
import { createIdentityState } from "../../js/systems/identity.js";
import { createLegacyState } from "../../js/systems/legacy.js";
import { initWorld } from "../../js/world/world.js";
import {
    WORLD_ENVELOPE_VERSION, buildWorldEnvelope, deriveWorldIdentity, validateWorldEnvelopeSnapshot,
} from "../../js/world/world-envelope.js";
import {
    createChunkPersistence, createMemoryChunkDriver,
} from "../../js/world/chunk-persistence.js";

function makeCanvas() {
    return {
        width: 0, height: 0,
        getContext() {
            return {
                createImageData(width, height) {
                    return { width, height, data: new Uint8ClampedArray(width * height * 4) };
                },
                putImageData() {}
            };
        }
    };
}

function initializeRealm() {
    state.identity = createIdentityState({ kingdomName: "Infinite Realm", dynastyName: "Royal House", foundedYear: 1 });
    state.kingdomName = state.identity.kingdomName;
    state.royal.dynastyName = state.identity.dynastyName;
    state.legacy = createLegacyState({ foundedYear: 1 });
}

async function withRealm(years, work) {
    const previousDocument = globalThis.document;
    globalThis.document = { createElement: () => makeCanvas() };
    try {
        const campaign = runCampaign({ years, onInitialized: initializeRealm });
        assert.equal(campaign.years, years);
        await work();
    } finally {
        globalThis.document = previousDocument;
    }
}

function loadPrepared(prepared, saved) {
    resetState();
    state.activeProfileId = "save-infinite-test";
    state.playerName = saved.playerName;
    state.hasStarted = true;
    state.isPaused = false;
    restoreSaveSnapshot(prepared);
}

function terrainFingerprint() {
    let hash = 0x811c9dc5;
    for (const key of ["heightMap", "moistureMap", "temperatureMap"]) {
        const array = state[key];
        if (!array) continue;
        const step = Math.max(1, Math.floor(array.length / 4000));
        for (let index = 0; index < array.length; index += step) {
            const value = Math.round(Number(array[index]) * 100000) || 0;
            hash ^= (value + index) & 0xffffffff;
            hash = Math.imul(hash, 0x01000193) >>> 0;
        }
    }
    return hash.toString(16);
}

function withoutWorld(snapshot, schema) {
    const legacy = JSON.parse(JSON.stringify(snapshot));
    delete legacy.world;
    legacy.saveSchemaVersion = schema;
    return legacy;
}

function jsonClone(value) {
    return JSON.parse(JSON.stringify(value));
}

test("schema 18: the save carries the world envelope and an immediate load round-trips exactly", async () => {
    await withRealm(1, async () => {
        assert.equal(SAVE_SCHEMA_VERSION, 19);
        state.camera = { x: -123456.5, y: 98765.25 };
        state.zoom = 0.62;
        state.zoomTarget = 0.62;
        state.timeOfDay = 19.25;
        const saved = jsonClone(createSaveSnapshot());
        assert.equal(saved.saveSchemaVersion, 19);
        assert.equal(saved.world.version, WORLD_ENVELOPE_VERSION);
        assert.equal(saved.world.worldId, deriveWorldIdentity(saved).worldId);
        assert.deepEqual(saved.world.legacyBounds, { w: 176, h: 176 });
        assert.equal(saved.world.chunkSize, 32);
        assert.equal(saved.world.keyGrammar, "^-?\\d+:-?\\d+$");
        assert.ok(saved.world.chunkIndex.length > 0, "the explored and built realm has indexed chunks");
        assert.equal(saved.world.counts.chunks, saved.world.chunkIndex.length);
        assert.deepEqual(saved.world, buildWorldEnvelope(saved), "the envelope is a pure function of the snapshot");
        validateWorldEnvelopeSnapshot(saved.world);

        const prepared = prepareSaveSnapshot(jsonClone(saved));
        assert.equal(prepared.saveSchemaVersion, 19);
        assert.deepEqual(prepared.world, saved.world, "migration and normalization must not drift the index");

        loadPrepared(prepared, saved);
        assert.equal(state.worldSeed, saved.worldSeed);
        assert.equal(state.terrainVersion, saved.terrainVersion);
        assert.equal(state.entities.length, saved.entities.filter(entity => !entity.dead).length);
        assert.deepEqual(state.camera, saved.camera);
        assert.ok(Math.abs(state.zoom - 0.62) < 1e-9);
        assert.equal(state.timeOfDay, 19.25);
        assert.deepEqual(state.explored, saved.explored);
        assert.deepEqual(Object.keys(state.roads.tiles).sort(), Object.keys(saved.roads.tiles).sort());
        assert.deepEqual(state.worldMap.routes, saved.worldMap.routes);

        const resaved = jsonClone(createSaveSnapshot());
        assert.equal(resaved.world.worldId, saved.world.worldId);
        assert.equal(resaved.world.indexHash, saved.world.indexHash, "a load and immediate re-save keep the exact chunk index");
        for (const entry of saved.world.chunkIndex) {
            const other = resaved.world.chunkIndex.find(row => row.cx === entry.cx && row.cy === entry.cy);
            assert.ok(other, "chunk " + entry.cx + "," + entry.cy + " stays indexed");
            assert.equal(other.deltaHash, entry.deltaHash);
            assert.deepEqual(other.domains, entry.domains);
            assert.equal(other.discovered, entry.discovered);
        }
    });
});

test("far frontier changes survive chunk persistence, restore and a second save exactly", async () => {
    await withRealm(1, async () => {
        const saved = jsonClone(createSaveSnapshot());
        const template = saved.entities.find(entity => !entity.dead && entity.type === 1 && !entity.construction)
            || saved.entities.find(entity => !entity.dead && entity.type < 20 && !entity.construction);
        assert.ok(template, "the campaign realm has a finished building to place in far chunks");
        const chunks = [];
        for (let index = 0; index < 60; index++) {
            const cx = index < 30 ? -30 + index : -30 + (index - 30);
            const cy = index < 30 ? -8 : 12;
            chunks.push([cx, cy]);
        }
        const beforeCount = saved.entities.length;
        chunks.forEach(([cx, cy], index) => {
            const x = cx * 32 + 5, y = cy * 32 + 6;
            const placed = jsonClone(template);
            placed.id = "far-house-" + index;
            placed.x = x;
            placed.y = y;
            placed.anchor = { x, y };
            placed.home = { x, y };
            placed.dead = false;
            placed.construction = null;
            placed.field = index % 4 === 0 ? { crop: "wheat" } : null;
            saved.entities.push(placed);
            saved.roads.tiles[(x + 2) + ":" + (y + 3)] = { type: "dirt", builtAtTick: 0, condition: 90 };
            saved.explored[((x % 176) + 176) % 176][((y % 176) + 176) % 176] = true;
        });
        assert.equal(saved.entities.length, beforeCount + 60);
        saved.world = buildWorldEnvelope(saved);
        validateSaveSnapshot(saved);
        for (const [cx, cy] of [chunks[0], chunks[29], chunks[30], chunks[59]]) {
            const entry = saved.world.chunkIndex.find(row => row.cx === cx && row.cy === cy);
            assert.ok(entry, "far chunk " + cx + "," + cy + " is indexed");
            assert.equal(entry.discovered, true);
            assert.ok(entry.domains.includes("buildings"));
            assert.ok(entry.domains.includes("roads"));
        }
        const fieldChunk = saved.world.chunkIndex.find(row => row.cx === -30 && row.cy === -8);
        assert.ok(fieldChunk.domains.includes("fields"), "the far farm field is a delta of its chunk");

        const persistence = createChunkPersistence({ driver: createMemoryChunkDriver(), now: () => 12_345 });
        const persisted = await persistence.persistSnapshot(saved, { profileId: "far", savedAt: 12_345 });
        assert.equal(persisted.ok, true);
        assert.equal(persisted.written, saved.world.chunkIndex.length);
        assert.equal(persisted.duplicates, 0);
        const hydrated = await persistence.hydrate(saved);
        assert.equal(hydrated.ok, true);
        assert.equal(hydrated.matchedCommit, true);
        assert.equal(hydrated.records.size, saved.world.chunkIndex.length);
        assert.equal(hydrated.missing.length, 0);
        assert.equal(hydrated.corrupt.length, 0);
        assert.ok(hydrated.records.has("-30,-8"));
        assert.ok(hydrated.records.has("-1,12"));
        assert.ok(hydrated.records.get("-30,-8").deltas.buildings.length >= 1);
        assert.ok(hydrated.records.get("-30,-8").deltas.fields.length >= 1);
        for (const entry of saved.world.chunkIndex) {
            const record = hydrated.records.get(entry.cx + "," + entry.cy);
            assert.equal(record.deltaHash, entry.deltaHash);
        }

        // Load the changed save into the real runtime and verify the far
        // changes exist at their coordinates.
        const prepared = prepareSaveSnapshot(jsonClone(saved));
        loadPrepared(prepared, saved);
        const houses = state.entities.filter(entity => entity.id && entity.id.startsWith("far-house-"));
        assert.equal(houses.length, 60);
        const first = houses.find(entity => entity.id === "far-house-0");
        assert.equal(Math.floor(first.x), -30 * 32 + 5);
        assert.equal(Math.floor(first.y), -8 * 32 + 6);
        assert.equal(state.roads.tiles[(-30 * 32 + 5 + 2) + ":" + (-8 * 32 + 6 + 3)].type, "dirt");

        // Save immediately after load: the identical chunk index and delta
        // hashes prove that an unloaded and reloaded chunk shows the last state.
        const resaved = jsonClone(createSaveSnapshot());
        assert.equal(resaved.world.worldId, saved.world.worldId);
        assert.equal(resaved.world.indexHash, saved.world.indexHash);
        for (const entry of saved.world.chunkIndex) {
            const other = resaved.world.chunkIndex.find(row => row.cx === entry.cx && row.cy === entry.cy);
            assert.equal(other.deltaHash, entry.deltaHash, "chunk " + entry.cx + "," + entry.cy + " must survive unchanged");
        }
        const second = await persistence.persistSnapshot(resaved, { profileId: "far", savedAt: 12_500 });
        assert.equal(second.ok, true);
        assert.equal(second.skipped, true, "the identical re-save is a duplicate write");
    });
});

test("a corrupt chunk record in the durable store never breaks the realm save", async () => {
    await withRealm(1, async () => {
        const saved = jsonClone(createSaveSnapshot());
        const backing = {};
        const driver = createMemoryChunkDriver({ backing });
        const persistence = createChunkPersistence({ driver, now: () => 15_000 });
        await persistence.persistSnapshot(saved, { profileId: "corrupt", savedAt: 15_000 });
        const chunksStore = backing.stores.get("chunks");
        const firstKey = saved.world.chunkIndex[0];
        const storageKey = saved.world.worldId + "|" + firstKey.cx + "," + firstKey.cy;
        const record = jsonClone(chunksStore.get(storageKey));
        record.deltas.roads = [[0, 0, "forged"]];
        chunksStore.set(storageKey, record);

        const hydrated = await persistence.hydrate(saved);
        assert.equal(hydrated.ok, true);
        assert.equal(hydrated.corrupt.length, 1);
        assert.equal(hydrated.corrupt[0].key, firstKey.cx + "," + firstKey.cy);
        assert.equal(hydrated.records.has(firstKey.cx + "," + firstKey.cy), false);
        assert.equal(hydrated.records.size, saved.world.chunkIndex.length - 1);

        // The realm snapshot itself still validates and restores completely.
        const prepared = prepareSaveSnapshot(jsonClone(saved));
        loadPrepared(prepared, saved);
        assert.equal(state.worldSeed, saved.worldSeed);
        assert.equal(state.entities.length, saved.entities.filter(entity => !entity.dead).length);
        assert.deepEqual(Object.keys(state.roads.tiles).sort(), Object.keys(saved.roads.tiles).sort());
        const resaved = jsonClone(createSaveSnapshot());
        assert.equal(resaved.world.indexHash, saved.world.indexHash);
        // The next save rewrites the quarantined chunk and the store is whole.
        const repaired = await persistence.persistSnapshot(resaved, { profileId: "corrupt", savedAt: 16_000 });
        assert.equal(repaired.ok, true);
        assert.equal(repaired.written, 1, "only the quarantined chunk is written again");
        assert.equal(repaired.reused, saved.world.chunkIndex.length - 1);
        assert.equal(persistence.stats().corruptQuarantined, 1);
        const whole = await persistence.hydrate(resaved);
        assert.equal(whole.corrupt.length, 0);
        assert.equal(whole.records.size, saved.world.chunkIndex.length);
    });
});

test("schema 17 migration keeps every world field and the exact landscape", async () => {
    await withRealm(1, async () => {
        const original = jsonClone(createSaveSnapshot());
        const legacy = withoutWorld(original, 17);
        assert.equal(legacy.world, undefined);
        const prepared = prepareSaveSnapshot(legacy);
        assert.equal(prepared.saveSchemaVersion, 19);
        assert.equal(prepared.world.worldId, original.world.worldId);
        assert.equal(prepared.world.indexHash, original.world.indexHash);
        assert.deepEqual(prepared.world.legacyBounds, { w: 176, h: 176 });
        assert.deepEqual(prepared.world.chunkIndex, original.world.chunkIndex);
        // Existing exploration, buildings, units, resources/inventories,
        // camera, zoom, roads and trade routes are untouched by the migration.
        for (const field of [
            "worldSeed", "worldOptions", "terrainVersion", "explored", "frontier", "camera", "zoom",
            "entities", "roads", "worldMap", "settlements", "resources", "population", "craftedItems",
            "treeVegetation", "geology", "water", "resourceGeography", "tick", "year", "dayOfYear",
        ]) {
            assert.deepEqual(prepared[field], legacy[field], "schema-17 migration must not rewrite " + field);
        }
        assert.deepEqual(prepared.worldMap.routes, legacy.worldMap.routes);

        loadPrepared(prepared, original);
        const restoredPrint = terrainFingerprint();
        const savedTerrain = { seed: state.worldSeed, options: { ...state.worldOptions }, version: state.terrainVersion };
        assert.equal(state.terrainVersion, legacy.terrainVersion);
        // A direct regeneration with the saved seed/options/terrain version
        // must produce the same landscape: nothing was regenerated to a new
        // generator or a new world shape during migration.
        initWorld(savedTerrain.seed, savedTerrain.options, savedTerrain.version);
        assert.equal(terrainFingerprint(), restoredPrint, "the migrated world keeps the exact legacy terrain");
    });
});

test("a legacy finite saving becomes the original world region with new land outside it", async () => {
    await withRealm(1, async () => {
        const original = jsonClone(createSaveSnapshot());
        const legacy = withoutWorld(original, 16);
        delete legacy.frontier;
        legacy.terrainVersion = 2;
        const exploredTiles = legacy.explored.flat().filter(Boolean).length;
        assert.ok(exploredTiles > 100, "the fixture has legacy explored tiles");

        const prepared = prepareSaveSnapshot(legacy);
        assert.equal(prepared.saveSchemaVersion, 19);
        assert.equal(prepared.terrainVersion, 2, "the old terrain version is kept");
        const world = prepared.world;
        assert.equal(world.mode, "legacy");
        assert.equal(world.generatorVersion, 1);
        assert.equal(world.terrainVersion, 2);
        assert.deepEqual(world.legacyBounds, { w: 176, h: 176 });
        assert.equal(world.worldId, deriveWorldIdentity(prepared).worldId);
        // Existing exploration becomes discovered chunks inside the original region.
        const discovered = world.chunkIndex.filter(entry => entry.discovered);
        assert.ok(discovered.length > 0);
        assert.ok(discovered.some(entry => entry.cx >= 0 && entry.cy >= 0));
        assert.ok(world.chunkIndex.every(entry => !entry.discovered || entry.domains.every(domain => typeof domain === "string")));
        validateWorldEnvelopeSnapshot(world);

        loadPrepared(prepared, original);
        assert.equal(state.terrainVersion, 2, "the loaded realm uses its saved old terrain generator");
        assert.equal(state.worldW, 176);
        assert.equal(state.worldH, 176);
        assert.deepEqual(state.explored, legacy.explored, "existing exploration stays intact");
        assert.deepEqual(state.camera, legacy.camera);
        assert.ok(Math.abs(state.zoom - legacy.zoom) < 1e-9);
        assert.equal(state.entities.length, legacy.entities.filter(entity => !entity.dead).length, "units and buildings stay intact");
        assert.deepEqual(Object.keys(state.roads.tiles).sort(), Object.keys(legacy.roads.tiles).sort());
        assert.deepEqual(state.worldMap.routes, legacy.worldMap.routes);
        const restoredPrint = terrainFingerprint();
        // The finite world is rebuilt by its own old generator, not regenerated
        // with the current terrain version.
        initWorld(legacy.worldSeed, { ...legacy.worldOptions }, 2);
        assert.equal(terrainFingerprint(), restoredPrint, "old finite landscapes are never regenerated");
        assert.notEqual(terrainFingerprint(), (() => {
            initWorld(legacy.worldSeed, { ...legacy.worldOptions }, 4);
            return terrainFingerprint();
        })(), "terrain version 4 is a different landscape than the saved version 2");
        // The envelope stays a legacy region after a load/re-save round trip.
        resetState();
        state.activeProfileId = "save-infinite-test";
        state.playerName = legacy.playerName;
        state.hasStarted = true;
        state.isPaused = false;
        restoreSaveSnapshot(prepared);
        const resaved = jsonClone(createSaveSnapshot());
        assert.equal(resaved.world.mode, "legacy");
        assert.deepEqual(resaved.world.legacyBounds, { w: 176, h: 176 });
        assert.equal(resaved.world.worldId, world.worldId);
    });
});

test("every supported old terrain version keeps its identity and generator", async () => {
    await withRealm(1, async () => {
        const base = jsonClone(createSaveSnapshot());
        for (const terrainVersion of [1, 2, 3]) {
            const legacy = withoutWorld(base, 17);
            legacy.terrainVersion = terrainVersion;
            const prepared = prepareSaveSnapshot(legacy);
            assert.equal(prepared.terrainVersion, terrainVersion);
            assert.equal(prepared.world.terrainVersion, terrainVersion);
            assert.equal(prepared.world.worldId, deriveWorldIdentity(prepared).worldId);
            assert.ok(prepared.world.worldId.includes("-t" + terrainVersion + "-"));
            loadPrepared(prepared, base);
            const restoredPrint = terrainFingerprint();
            assert.equal(state.terrainVersion, terrainVersion);
            initWorld(base.worldSeed, { ...base.worldOptions }, terrainVersion);
            assert.equal(terrainFingerprint(), restoredPrint, "terrain version " + terrainVersion + " stays reproducible");
        }
    });
});

test("schema 18 validation rejects duplicate chunk ids and tampered world identity by name", async () => {
    await withRealm(1, async () => {
        const saved = jsonClone(createSaveSnapshot());
        validateSaveSnapshot(saved);

        const duplicate = jsonClone(saved);
        duplicate.world.chunkIndex.push({ ...duplicate.world.chunkIndex[0] });
        duplicate.world.counts.chunks += 1;
        assert.throws(() => prepareSaveSnapshot(duplicate), error => error instanceof SaveValidationError
            && error.code === "DUPLICATE_WORLD_CHUNK" && /world envelope/.test(error.message));

        const tampered = jsonClone(saved);
        tampered.world.worldId = "w1-1-t1-g1-176x176-deadbeef";
        assert.throws(() => prepareSaveSnapshot(tampered), error => error instanceof SaveValidationError
            && error.code === "INVALID_WORLD_ID");

        const badDomain = jsonClone(saved);
        badDomain.world.chunkIndex[0].domains = ["weather"];
        assert.throws(() => prepareSaveSnapshot(badDomain), error => error instanceof SaveValidationError
            && error.code === "INVALID_WORLD_CHUNK_DOMAIN");

        const badBounds = jsonClone(saved);
        badBounds.world.legacyBounds = { w: 0, h: 176 };
        assert.throws(() => prepareSaveSnapshot(badBounds), error => error instanceof SaveValidationError
            && ["INVALID_WORLD_BOUNDS", "INVALID_WORLD_ID"].includes(error.code));
    });
});

test("the world envelope limit refuses an oversized world before a save is written", async () => {
    await withRealm(1, async () => {
        const saved = jsonClone(createSaveSnapshot());
        const { CHUNK_INDEX_LIMIT, migrateWorldEnvelope, validateWorldEnvelopeSnapshot } = await import("../../js/world/world-envelope.js");
        const bits = "0".repeat(255) + "1";
        // A legal maximum realm: the full 8,192 frontier explored chunks plus
        // the legacy finite region (its explored grid and founded deltas).
        const fullFrontier = [];
        for (let index = 0; index < 8192; index++) fullFrontier.push({ cx: index, cy: 0, bits });
        saved.frontier = { version: 2, generatorVersion: 2, enabled: true, mode: "endless", exploredChunks: fullFrontier, count: fullFrontier.length };
        delete saved.world;
        const legal = buildWorldEnvelope(saved);
        assert.ok(legal.chunkIndex.length >= 8192, "the whole frontier is indexed");
        assert.ok(legal.chunkIndex.length > 8192, "the legacy region adds chunks beyond the frontier cap");
        assert.ok(legal.chunkIndex.length <= CHUNK_INDEX_LIMIT);
        validateWorldEnvelopeSnapshot(legal);
        assert.equal(migrateWorldEnvelope(saved).indexHash, legal.indexHash);
        saved.world = legal;
        const prepared = prepareSaveSnapshot(saved);
        assert.equal(prepared.world.indexHash, legal.indexHash);

        const exploredChunks = [];
        for (let index = 0; index < CHUNK_INDEX_LIMIT + 1; index++) exploredChunks.push({ cx: index, cy: 0, bits });
        saved.frontier = { version: 2, generatorVersion: 2, enabled: true, mode: "endless", exploredChunks, count: exploredChunks.length };
        delete saved.world;
        assert.throws(() => buildWorldEnvelope(saved), error => error.code === "WORLD_ENVELOPE_LIMIT");
        const persistence = createChunkPersistence({ driver: createMemoryChunkDriver(), now: () => 1 });
        const result = await persistence.persistSnapshot(saved, { profileId: "limit", savedAt: 1 });
        assert.equal(result.ok, false);
        assert.equal(result.code, "WORLD_ENVELOPE_LIMIT");
        assert.equal(persistence.stats().writesCommitted, 0);
    });
});
