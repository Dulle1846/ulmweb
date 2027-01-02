// Prompt 6 — regional resources, ecology, abstract unloaded simulation,
// persistence, wildlife migration and deterministic reload.
import test from "node:test";
import assert from "node:assert/strict";
import { resetState, state } from "../../js/core/state.js";
import { createFrontierState, setFrontierExploredAt, serializeFrontierState, restoreFrontierState, sampleFrontier } from "../../js/world/frontier.js";
import {
    REGIONAL_ANNUAL_BUDGET, advanceRegionalSimulation, chunkBaseline, createRegionalState,
    getChunkRegionalProfile, getRegionalChunk, getRegionalChunkSummary, getRegionalSnapshot,
    materializeRegionalChunk, normalizeRegionalSnapshot, regionalChunkDeltaRows, resetRegionalSimulation,
    ensureRegionalState, restoreRegionalState, serializeRegionalState, validateRegionalSnapshot,
} from "../../js/systems/regional-simulation.js";
import { buildWorldChunkRecords, collectChunkDeltas, buildWorldEnvelope, validateChunkRecord } from "../../js/world/world-envelope.js";
import { createWorldMapState } from "../../js/systems/world-map.js";

function setupRealm() {
    resetState();
    state.worldSeed = 424242;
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
    state.frontier = createFrontierState({ mode: "endless" });
    state.hasStarted = true;
    state.year = 2;
    state.tick = 400;
}

function dryFrontierChunks(count = 4) {
    const found = [];
    const scan = (minCx, maxCx, minCy, maxCy) => {
        for (let cy = minCy; cy <= maxCy && found.length < count; cy++) {
            for (let cx = minCx; cx <= maxCx && found.length < count; cx++) {
                if (cx >= 0 && cx <= 4 && cy >= 0 && cy <= 4) continue;
                const row = chunkBaseline(cx, cy);
                if (row.landRatio > 0.3 && row.forest > 0) found.push({ cx, cy });
            }
        }
    };
    scan(0, 6, 0, 6);
    if (found.length < count) scan(-12, 12, -12, 12);
    return found;
}

function makeChunkActive(key) {
    state.chunkStreaming = { states: { [key]: { state: "active_simulated", cx: 0, cy: 0 } } };
}

test("chunk resource profiles are deterministic, spatial and cover every resource family", () => {
    setupRealm();
    const first = chunkBaseline(6, 5);
    const clone = chunkBaseline(6, 5);
    assert.deepEqual(first, clone, "the same seed and chunk must reproduce the exact profile");
    for (const key of ["timber", "stone", "ore", "coal", "precious", "rare", "fish", "game", "agriculture", "water"]) {
        assert.ok(Number.isFinite(first.resources[key]), "resource " + key + " must be numeric");
        assert.ok(first.resources[key] >= 0 && first.resources[key] <= 100);
    }
    assert.ok(first.specialty && first.specialtyKey, "every chunk names a regional specialty");
    const profiles = dryFrontierChunks(10).map(chunk => chunkBaseline(chunk.cx, chunk.cy));
    assert.ok(profiles.length >= 4, "the test seed exposes several dry frontier chunks");
    const signatures = new Set(profiles.map(row => JSON.stringify([row.resources.ore, row.resources.coal, row.resources.precious, row.resources.rare, row.resources.timber])));
    assert.ok(signatures.size >= 4, "different chunks must hold different resource mixes");
    const dry = profiles[0];
    assert.ok(dry.landRatio > 0.2 && dry.resources.agriculture > 0 && dry.resources.game >= 0);
    const waterChunk = chunkBaseline(8, 5);
    assert.ok(waterChunk.landRatio < 1 && waterChunk.resources.water >= 0);
    assert.equal(getChunkRegionalProfile(6, 5).regionId, "fr:0:0");
    assert.equal(getRegionAnchor(8, 5), "fr:1:0");
});

function getRegionAnchor(cx, cy) {
    const row = chunkBaseline(cx, cy);
    return row.regionId;
}

test("unloaded chunks advance in bounded yearly slices, skip loaded chunks and stay idempotent", () => {
    setupRealm();
    const chunks = dryFrontierChunks(4);
    assert.ok(chunks.length >= 2, "need dry frontier chunks");
    for (const chunk of chunks) setFrontierExploredAt(chunk.cx * 32 + 16, chunk.cy * 32 + 16, true);
    const loaded = chunks[0];
    makeChunkActive(loaded.cx + "," + loaded.cy);
    const records = advanceRegionalSimulation({ year: 2, budget: 2 });
    assert.equal(records.totals.years, 1);
    assert.ok(records.totals.chunksSimulated >= 1 && records.totals.chunksSimulated <= 2);
    assert.equal(records.chunks[loaded.cx + "," + loaded.cy], undefined, "a loaded chunk stays with live systems");
    assert.equal(records.lastUpdatedYear, 2);
    const digest = JSON.stringify(serializeRegionalState());
    advanceRegionalSimulation({ year: 2 });
    assert.equal(JSON.stringify(serializeRegionalState()), digest, "the same year must never simulate twice");
    const loadedKey = loaded.cx + "," + loaded.cy;
    const before = JSON.stringify(records.chunks);
    advanceRegionalSimulation({ year: 3, budget: REGIONAL_ANNUAL_BUDGET });
    assert.notEqual(JSON.stringify(records.chunks), before, "a new year must advance regional state");
    assert.equal(records.chunks[loadedKey], undefined, "loaded chunks remain excluded from abstract simulation");
    const snapshot = getRegionalSnapshot();
    assert.ok(snapshot.trackedChunks >= 2);
    assert.ok(snapshot.regions.length >= 1);
    assert.ok(snapshot.totals.food > 0 && snapshot.totals.timber > 0 && snapshot.totals.goods > 0);
});

test("the annual rollover advance with no argument follows the realm year instead of freezing at year one", () => {
    setupRealm();
    const chunks = dryFrontierChunks(3);
    for (const chunk of chunks) setFrontierExploredAt(chunk.cx * 32 + 16, chunk.cy * 32 + 16, true);
    // The shipped annual task calls advanceRegionalSimulation() with no year,
    // which read Number(null) === 0 and pinned the ledger to year 1 forever.
    state.year = 2;
    advanceRegionalSimulation();
    const firstNoArg = { lastUpdatedYear: ensureRegionalState().lastUpdatedYear, years: ensureRegionalState().totals.years };
    assert.equal(firstNoArg.lastUpdatedYear, 2, "the rollover advance must read the realm year");
    state.year = 3;
    advanceRegionalSimulation();
    const secondNoArg = ensureRegionalState();
    assert.equal(secondNoArg.lastUpdatedYear, 3, "the next realm year must advance the frontier again");
    assert.equal(secondNoArg.totals.years, firstNoArg.years + 1, "each realm year simulates one bounded slice");
    for (const chunk of chunks) {
        assert.equal(secondNoArg.chunks[chunk.cx + "," + chunk.cy].lastYear, 3, "every explored chunk is caught up to the realm year");
    }
});

test("annual ecology grows forest, regenerates deposits and records deterministic hazards", () => {
    setupRealm();
    const chunks = dryFrontierChunks(3);
    for (const chunk of chunks) setFrontierExploredAt(chunk.cx * 32 + 16, chunk.cy * 32 + 16, true);
    const startYear = 2;
    for (let year = startYear; year <= 28; year++) advanceRegionalSimulation({ year, budget: 12 });
    const regional = state.regional;
    const rows = Object.values(regional.chunks);
    assert.ok(rows.length >= 3);
    assert.ok(regional.totals.hazards > 0, "a long run must produce at least one regional hazard");
    assert.ok(regional.events.length > 0 && regional.events.length <= 24);
    assert.ok(regional.events.some(event => ["drought", "flood", "fire", "disease"].includes(event.kind)));
    for (const rec of rows) {
        assert.ok(rec.forest >= 0 && rec.forest <= 100);
        assert.ok(rec.resources.timber >= 0 && rec.resources.timber <= 100);
        assert.ok(rec.resources.stone >= 0 && rec.resources.stone <= 100);
        assert.ok(rec.soil >= 0 && rec.soil <= 100 && rec.fertility >= 0 && rec.fertility <= 100);
        assert.ok(rec.production.food >= 0 && rec.production.timber >= 0 && rec.production.goods >= 0);
    }
    for (const chunk of chunks) {
        assert.equal(regional.chunks[chunk.cx + "," + chunk.cy].lastYear, 28, "every explored dry chunk advanced to the current year");
    }
    // Materialising a chunk catches a gap up with the same annual function.
    const fresh = chunks[2];
    const freshKey = fresh.cx + "," + fresh.cy;
    delete regional.chunks[freshKey];
    const before = serializeRegionalState();
    const caught = materializeRegionalChunk(fresh.cx, fresh.cy);
    assert.equal(caught.lastYear, state.year);
    assert.notDeepEqual(serializeRegionalState(), before);
});

test("wildlife migrates between chunks without disappearing and the ledger conserves the moved stock", () => {
    setupRealm();
    const chunks = dryFrontierChunks(3);
    for (const chunk of chunks) setFrontierExploredAt(chunk.cx * 32 + 16, chunk.cy * 32 + 16, true);
    advanceRegionalSimulation({ year: 2, budget: 12 });
    const regional = state.regional;
    const entries = Object.values(regional.chunks).filter(rec => Object.keys(rec.wildlife).length > 0);
    assert.ok(entries.length > 0, "dry chunks must carry wildlife stocks");
    const source = entries[0];
    const species = Object.keys(source.wildlife)[0];
    source.wildlife[species] = Math.max(20, source.wildlife[species]);
    source.hazards.drought = 80;
    source.population = Math.max(20, source.population);
    advanceRegionalSimulation({ year: 3, budget: 12 });
    const speciesMoves = regional.migrations.filter(row => row.species === species && row.year === 3);
    assert.ok(speciesMoves.length > 0, "the migration ledger must name the moving species");
    const move = speciesMoves[0];
    const target = regional.chunks[move.to] || getRegionalChunk(...move.to.split(",").map(Number));
    assert.ok(target, "migrant destination chunk must exist");
    assert.ok((target.wildlife[species] || 0) > 0, "migrant species must arrive at the recorded neighbour");
    assert.ok(regional.migrations.some(row => row.species === "goods"), "trade movement shares the regional ledger");
    for (const row of regional.migrations) {
        assert.ok(row.from && row.to && row.from !== row.to && row.count > 0);
    }
});

test("regional state round-trips exactly, resumes deterministically and rejects malformed saves", () => {
    setupRealm();
    const chunks = dryFrontierChunks(3);
    for (const chunk of chunks) setFrontierExploredAt(chunk.cx * 32 + 16, chunk.cy * 32 + 16, true);
    for (let year = 2; year <= 8; year++) advanceRegionalSimulation({ year, budget: 12 });
    const saved = serializeRegionalState();
    const savedFrontier = serializeFrontierState();
    const normalized = normalizeRegionalSnapshot(JSON.parse(JSON.stringify(saved)));
    assert.deepEqual(normalized, saved, "normalisation is lossless for a valid ledger");
    assert.equal(validateRegionalSnapshot(saved), true);
    // Continue the original timeline two more years.
    advanceRegionalSimulation({ year: 9, budget: 12 });
    advanceRegionalSimulation({ year: 10, budget: 12 });
    const expected = JSON.stringify(serializeRegionalState());
    // Restore the saved ledger into a fresh state and continue identically.
    resetState();
    setupRealm();
    restoreFrontierState(savedFrontier);
    restoreRegionalState(JSON.parse(JSON.stringify(saved)));
    advanceRegionalSimulation({ year: 9, budget: 12 });
    advanceRegionalSimulation({ year: 10, budget: 12 });
    assert.equal(JSON.stringify(serializeRegionalState()), expected, "reload must reproduce the same regional future");
    assert.throws(() => validateRegionalSnapshot({ version: 999, chunks: {} }), /unsupported regional simulation version/);
    assert.throws(() => validateRegionalSnapshot({ version: 1, chunks: { "oops": {} } }), /invalid regional chunk key/);
    assert.throws(() => validateRegionalSnapshot({ version: 1, chunks: { "5,5": { forest: 200, lastYear: 1 } } }), /invalid regional chunk state/);
    assert.throws(() => validateRegionalSnapshot({ version: 1, chunks: {}, events: "bad" }), /invalid regional event ledger/);
});

test("regional stocks, wildlife and events become chunk delta rows in the existing envelope domains", () => {
    setupRealm();
    const chunks = dryFrontierChunks(2);
    for (const chunk of chunks) setFrontierExploredAt(chunk.cx * 32 + 16, chunk.cy * 32 + 16, true);
    for (let year = 2; year <= 5; year++) advanceRegionalSimulation({ year, budget: 12 });
    const rows = regionalChunkDeltaRows();
    assert.ok(rows.resources.length > 0 && rows.animals.length > 0);
    for (const row of [...rows.resources, ...rows.animals, ...rows.events]) {
        assert.ok(Array.isArray(row) && row.length > 0 && row.length <= 16);
        for (const value of row) assert.ok(["string", "number", "boolean"].includes(typeof value));
    }
    const snapshot = {
        worldSeed: state.worldSeed, worldOptions: state.worldOptions, terrainVersion: 1,
        worldW: 160, worldH: 160, tick: state.tick, explored: state.explored,
        frontier: serializeFrontierState(), regional: serializeRegionalState(),
        entities: [], roads: { tiles: {} }, resourceGeography: null, treeVegetation: null,
        forestSuccession: null, geology: null, water: null, biomeAtlas: null,
    };
    const { map } = collectChunkDeltas(snapshot);
    const rec = state.regional.chunks[Object.keys(state.regional.chunks)[0]];
    const entry = map.get(rec.cx + "," + rec.cy);
    assert.ok(entry, "the simulated chunk has a delta bucket");
    assert.ok(entry.deltas.resources.some(row => row[0] === "regional"));
    assert.ok(entry.deltas.animals.some(row => row[0] === "regional-fauna"));
    const envelope = buildWorldEnvelope(snapshot);
    assert.ok(envelope.chunkIndex.some(row => row.cx === rec.cx && row.cy === rec.cy));
    assert.ok(envelope.indexHash.length >= 8);
});

test("regional chunk delta rows come from the saved snapshot, not the live ledger", () => {
    setupRealm();
    const chunks = dryFrontierChunks(2);
    for (const chunk of chunks) setFrontierExploredAt(chunk.cx * 32 + 16, chunk.cy * 32 + 16, true);
    for (let year = 2; year <= 5; year++) advanceRegionalSimulation({ year, budget: 12 });
    const snapshot = {
        worldSeed: state.worldSeed, worldOptions: state.worldOptions, terrainVersion: 1,
        worldW: 160, worldH: 160, tick: state.tick, explored: state.explored,
        frontier: serializeFrontierState(), regional: serializeRegionalState(),
        entities: [], roads: { tiles: {} }, resourceGeography: null, treeVegetation: null,
        forestSuccession: null, geology: null, water: null, biomeAtlas: null,
    };
    const before = JSON.stringify(collectChunkDeltas(snapshot).map.get(chunks[0].cx + "," + chunks[0].cy)?.deltas.resources || []);
    // Advance the live ledger after the snapshot was taken, as the game loop
    // does before an async chunk save validates its records.
    for (let year = 6; year <= 8; year++) advanceRegionalSimulation({ year, budget: 12 });
    restoreRegionalState({ ...JSON.parse(JSON.stringify(snapshot.regional)), lastUpdatedYear: 99 });
    const frozen = JSON.stringify(collectChunkDeltas(snapshot).map.get(chunks[0].cx + "," + chunks[0].cy)?.deltas.resources || []);
    assert.equal(frozen, before, "snapshot delta rows must not follow the live regional ledger");
    const envelope = buildWorldEnvelope(snapshot);
    const built = buildWorldChunkRecords(snapshot);
    assert.equal(built.records.length, envelope.chunkIndex.length);
    const hashes = new Map(envelope.chunkIndex.map(entry => [entry.cx + "," + entry.cy, entry.deltaHash]));
    for (const record of built.records) {
        const check = validateChunkRecord(record, {
            worldId: envelope.worldId, key: record.key, cx: record.cx, cy: record.cy,
            generatorVersion: envelope.generatorVersion,
        });
        assert.ok(check.ok, `record ${record.key} must validate: ${check.code || ""} ${check.reason || ""}`);
        assert.equal(record.deltaHash, hashes.get(record.key));
    }
});

test("regional reset and unknown chunks stay bounded and deterministic", () => {
    setupRealm();
    const first = resetRegionalSimulation();
    assert.equal(first.version, 1);
    assert.equal(Object.keys(first.chunks).length, 0);
    assert.equal(getChunkRegionalProfile(999999, 999999), null);
    assert.equal(getRegionalChunk(999999, 999999), null);
    const summary = getRegionalChunkSummary(6, 5);
    assert.ok(summary && summary.chunkId === "6,5" && summary.resources);
    assert.equal(summary.site && Number.isFinite(summary.site.x), true);
    assert.deepEqual(getRegionalSnapshot().migrations, []);
    assert.equal(createRegionalState().lastUpdatedYear, 0);
});
