// Pure proof for the world envelope: global chunk identity, compact delta
// extraction, discovery state, checksums, validation and legacy migration.
import test from "node:test";
import assert from "node:assert/strict";
import {
    CHUNK_DATA_VERSION, CHUNK_DELTA_DOMAINS, CHUNK_INDEX_LIMIT, CHUNK_RECORD_VERSION,
    WORLD_ENVELOPE_VERSION, WorldEnvelopeLimitError,
    buildWorldChunkRecords, buildWorldEnvelope, canonicalJson, chunkRecordChecksum,
    collectChunkDeltas, createChunkRecord, deriveWorldIdentity, hashHex, migrateChunkRecord,
    migrateWorldEnvelope, validateChunkRecord, validateWorldEnvelopeSnapshot,
} from "../../js/world/world-envelope.js";
import { resolveWorldDimensions } from "../../js/world/terrain-model.js";

const BITS_A = "0".repeat(256 - 1) + "1";
const BITS_B = "0".repeat(255) + "3";

function emptyExplored(w = 176, h = 176) {
    return Array.from({ length: w }, () => Array(h).fill(false));
}

function baseSnapshot(overrides = {}) {
    const w = 176, h = 176;
    const frontier = overrides.frontier === undefined
        ? {
            version: 2, generatorVersion: 2, enabled: true, mode: "endless",
            exploredChunks: [
                { cx: 0, cy: 0, bits: BITS_A },
                { cx: -2, cy: 3, bits: BITS_B },
                { cx: 2, cy: -1, bits: BITS_A },
            ],
            count: 3,
        }
        : overrides.frontier;
    return {
        playerName: "Envelope Keeper",
        worldSeed: 424242,
        worldOptions: { size: "standard" },
        terrainVersion: 4,
        tick: 77,
        frontier,
        explored: overrides.explored || emptyExplored(w, h),
    };
}

function changeSnapshot() {
    const snapshot = baseSnapshot();
    const explored = emptyExplored();
    explored[10][12] = true;
    explored[100][100] = true;
    snapshot.explored = explored;
    snapshot.entities = [
        { id: "b1", type: 1, x: 10, y: 12, dead: false },
        { id: "b2", type: 60, x: -33, y: -40, dead: false },
        { id: "b3", type: 2, x: 70, y: 70, dead: false, construction: { stage: 2 } },
        { id: "f1", type: 2, x: 75, y: 72, dead: false, field: { crop: "wheat", stage: "growing", growth: 42.5, fertility: 63, harvests: 1 } },
        { id: "r1", type: 50, x: 35, y: 36, dead: false },
        { id: "b4", type: 1, x: 1, y: 1, dead: true },
    ];
    snapshot.roads = {
        version: 1,
        tiles: {
            "5:5": { type: "dirt", builtAtTick: 3, condition: 90 },
            "-1:-1": { type: "stone", builtAtTick: 4, condition: 80 },
        },
    };
    snapshot.treeVegetation = {
        tiles: {
            "8:9": { felled: [{ species: "oak" }, { species: "oak" }], planted: [{ species: "pine" }], established: [] },
        },
    };
    snapshot.forestSuccession = {
        tiles: { "8:9": {} },
        breaks: { "9:10": 12 },
        drainage: { "10:10": 4 },
    };
    snapshot.resourceGeography = {
        version: 1,
        forest: [[176 * 20 + 15, 7]],
        stone: [[176 * 70 + 70, 3]],
        forestCapacity: [],
        stoneCapacity: [],
    };
    snapshot.geology = {
        tiles: {
            "15:20": { works: { kind: "mine", level: 2 } },
            "20:20": { terrace: { active: true, year: 3 }, mapped: true, prospected: true, mined: 12, exhausted: true },
        },
    };
    snapshot.water = {
        tiles: {
            "15:20": { drained: true, restored: false, works: { levee: { level: 1 }, ditch: { level: 1 } } },
        },
        lakes: { "0": { level: 0.4, closed: false } },
        events: [{ x: 12, y: 13, kind: "flood", label: "Flood" }],
        history: [{ x: 14, y: 15, action: "levee", label: "Levee raised", year: 2 }],
    };
    snapshot.settlements = {
        seats: [{ buildingId: "b1", name: "Home", x: 10, y: 12, foundedYear: 1 }],
    };
    snapshot.forestFauna = {
        herds: [{ species: "deer", x: 70, y: 73, population: 12 }],
        insects: [{ species: "bee", x: 15, y: 20, population: 4 }],
    };
    snapshot.specialBiomes = {
        regions: [{ id: "special-1", family: "crystal", x: 36, y: 37, radius: 3, discovered: true }],
    };
    // The royal survey lives in the single exploration ledger.
    snapshot.exploration = {
        ...(snapshot.exploration && typeof snapshot.exploration === "object" ? snapshot.exploration : {}),
        royal: {
            sites: [{ id: "s1", type: "ruin", x: 36, y: 39, known: true, cleared: true }],
            active: { siteId: "s1", phase: "outbound" },
        },
    };
    snapshot.biomeAtlas = {
        regions: [{
            id: "biome-1", discovered: true, x: 0, y: 0, width: 64, height: 32,
            surveyLevel: 2, protectedArea: true, policy: "balanced", focus: "fauna",
            fauna: [
                { id: "giant-elk", population: 3, capacity: 24, discovered: true },
                { id: "moonmoth", population: 0, capacity: 40, discovered: false },
            ],
        }],
    };
    snapshot.eventLog = [{ text: "A raid", kind: "raid", tick: 4, id: 1 }];
    snapshot.eventTimeline = { events: [{ title: "A raid", tick: 4, year: 1, day: 4 }] };
    return snapshot;
}

test("world identity is deterministic and changes with every identity input", () => {
    const base = baseSnapshot();
    const first = deriveWorldIdentity(base);
    const second = deriveWorldIdentity(JSON.parse(JSON.stringify(base)));
    assert.deepEqual(first, second);
    assert.equal(first.worldId, "w1-424242-t4-g2-176x176-" + first.worldId.split("-").pop());
    assert.equal(first.mode, "endless");
    assert.deepEqual(first.legacyBounds, { w: 176, h: 176 });
    assert.notEqual(deriveWorldIdentity({ ...base, worldSeed: 424243 }).worldId, first.worldId);
    assert.notEqual(deriveWorldIdentity({ ...base, terrainVersion: 3 }).worldId, first.worldId);
    assert.notEqual(deriveWorldIdentity({ ...base, frontier: { ...base.frontier, generatorVersion: 1 } }).worldId, first.worldId);
    assert.notEqual(deriveWorldIdentity({ ...base, worldOptions: { size: "grand" } }).worldId, first.worldId);
    assert.deepEqual(resolveWorldDimensions({ size: "standard" }), { w: 176, h: 176, id: "standard" });
    const legacy = deriveWorldIdentity({ ...base, frontier: null });
    assert.equal(legacy.mode, "legacy");
    assert.equal(legacy.generatorVersion, 1);
});

test("negative and far coordinates map to the right chunk and store compact deltas", () => {
    const snapshot = changeSnapshot();
    const { map, identity } = collectChunkDeltas(snapshot);
    const chunk = key => map.get(key);
    const row = (key, domain, rowIndex = 0) => chunk(key).deltas[domain][rowIndex];

    // Positive chunk 0,0.
    assert.deepEqual(row("0,0", "buildings"), ["b1", 1, 10, 12, 0]);
    assert.deepEqual(row("0,0", "roads"), [5, 5, "dirt"]);
    const vegetationRows = chunk("0,0").deltas.vegetation;
    assert.deepEqual(vegetationRows.find(entry => entry[0] === "tree"), ["tree", 8, 9, 2, 1, 0]);
    assert.ok(chunk("0,0").deltas.vegetation.some(entry => entry[0] === "break" && entry[1] === 9 && entry[2] === 10));
    assert.ok(chunk("0,0").deltas.vegetation.some(entry => entry[0] === "drain" && entry[1] === 10 && entry[2] === 10));
    assert.ok(chunk("0,0").deltas.resources.some(entry => entry[0] === "stock" && entry[1] === "forest" && entry[2] === 15 && entry[3] === 20));
    assert.ok(chunk("0,0").deltas.resources.some(entry => entry[0] === "works" && entry[1] === 15 && entry[2] === 20 && entry[3] === "mine"));
    assert.deepEqual(chunk("0,0").deltas.land.find(entry => entry[0] === "geology" && entry[1] === 20 && entry[2] === 20), ["geology", 20, 20, "terrace", 1, 1, 12, 1]);
    assert.deepEqual(chunk("0,0").deltas.water.find(entry => entry[0] === "water"), ["water", 15, 20, 1, 0, "ditch,levee"]);
    assert.ok(!chunk("0,0").deltas.water.some(entry => entry[0] === "lake"), "lake ledger is keyed by hydrology id, not by tile");
    assert.deepEqual(row("0,0", "settlements"), [10, 12, "b1"]);
    assert.ok(chunk("0,0").deltas.animals.some(entry => entry[0] === "insects" && entry[1] === 15 && entry[2] === 20));
    assert.ok(chunk("0,0").deltas.events.some(entry => entry[0] === "water" && entry[1] === 12 && entry[2] === 13));
    assert.ok(chunk("0,0").deltas.events.some(entry => entry[0] === "water-history" && entry[1] === 14 && entry[2] === 15 && entry[3] === "Levee raised"));
    assert.ok(!chunk("0,0").deltas.events.some(entry => entry[0] === "chronicle" || entry[0] === "timeline"), "real log/timeline entries carry no tile coordinates");
    // Dead entities are absent.
    assert.ok(!chunk("0,0").deltas.buildings.some(entry => entry[0] === "b4"));

    // Negative coordinates: tile -33,-40 is chunk -2,-2; -1,-1 is chunk -1,-1.
    assert.deepEqual(row("-2,-2", "buildings"), ["b2", 60, -33, -40, 0]);
    assert.deepEqual(row("-1,-1", "roads"), [-1, -1, "stone"]);
    assert.equal(chunk("0,0").cx, 0);

    // Chunk 1,1: ruin, biome, expedition site and active expedition.
    assert.ok(chunk("1,1").deltas.places.some(entry => entry[0] === "ruin" && entry[1] === 35 && entry[2] === 36));
    assert.deepEqual(chunk("1,1").deltas.places.find(entry => entry[0] === "biome"), ["biome", 36, 37, "crystal", 1]);
    assert.deepEqual(chunk("1,1").deltas.expeditions.find(entry => entry[0] === "site"), ["site", 36, 39, "ruin", "s1", 1, 1]);
    assert.deepEqual(chunk("1,1").deltas.expeditions.find(entry => entry[0] === "active"), ["active", 36, 39, "s1", "outbound"]);

    // Chunk 1,0: discovered atlas region, its land state and settled wildlife.
    assert.deepEqual(chunk("1,0").deltas.places.find(entry => entry[0] === "atlas-region"), ["atlas-region", 32, 16, "biome-1", 2]);
    assert.deepEqual(chunk("1,0").deltas.land.find(entry => entry[0] === "biome-region"), ["biome-region", 32, 16, "biome-1", 2, 1, "balanced", "fauna"]);
    assert.deepEqual(chunk("1,0").deltas.animals.find(entry => entry[0] === "biome-fauna"), ["biome-fauna", 32, 16, "biome-1", "giant-elk", 3, 1]);
    assert.ok(!chunk("1,0").deltas.animals.some(entry => entry[0] === "biome-fauna" && entry[4] === "moonmoth"), "undiscovered zero-population species are not written");

    // Chunk 2,2: construction site, field, far stone stock, deer herd.
    assert.deepEqual(chunk("2,2").deltas.buildings.find(entry => entry[0] === "b3"), ["b3", 2, 70, 70, 2]);
    assert.deepEqual(chunk("2,2").deltas.fields.find(entry => entry[0] === "f1"), ["f1", 75, 72, "wheat", "growing", 42.5, 63, 1]);
    assert.deepEqual(chunk("2,2").deltas.fields.find(entry => entry[0] === "b3"), ["b3", 70, 70, "", "", 0, 0, 0], "a bare farm still marks its field tile");
    assert.ok(chunk("2,2").deltas.resources.some(entry => entry[0] === "stock" && entry[1] === "stone" && entry[2] === 70 && entry[3] === 70));
    assert.ok(chunk("2,2").deltas.animals.some(entry => entry[0] === "herd" && entry[1] === 70 && entry[2] === 73 && entry[3] === "deer"));

    // Every chunk keeps every delta bucket and nothing deterministic.
    for (const entry of map.values()) {
        assert.deepEqual(Object.keys(entry.deltas).sort(), [...CHUNK_DELTA_DOMAINS].sort());
        const serialized = JSON.stringify(entry.deltas);
        assert.ok(!/heightMap|moistureMap|temperatureMap|hydro/.test(serialized), "base terrain must never be stored");
    }
    assert.equal(identity.worldId, deriveWorldIdentity(snapshot).worldId);
});

test("discovery and animal reintroduction change the stored chunk deltas", () => {
    const base = changeSnapshot();
    base.biomeAtlas.regions[0].discovered = false;
    base.biomeAtlas.regions[0].fauna[0].discovered = false;
    base.biomeAtlas.regions[0].fauna[0].population = 0;
    base.specialBiomes.regions[0].discovered = false;
    base.exploration.royal.sites[0].known = false;
    base.exploration.royal.sites[0].cleared = false;
    const hidden = collectChunkDeltas(base).map;
    assert.ok(!hidden.get("1,0")?.deltas.places.some(entry => entry[0] === "atlas-region"));
    assert.ok(!hidden.get("1,0")?.deltas.animals.some(entry => entry[0] === "biome-fauna"));
    assert.deepEqual(hidden.get("1,1")?.deltas.places.find(entry => entry[0] === "biome"), ["biome", 36, 37, "crystal", 0]);
    assert.deepEqual(hidden.get("1,1")?.deltas.expeditions.find(entry => entry[0] === "site"), ["site", 36, 39, "ruin", "s1", 0, 0]);

    const explored = JSON.parse(JSON.stringify(base));
    explored.biomeAtlas.regions[0].discovered = true;
    explored.biomeAtlas.regions[0].surveyLevel = 2;
    explored.biomeAtlas.regions[0].fauna[0] = { id: "giant-elk", population: 3, capacity: 24, discovered: true };
    explored.specialBiomes.regions[0].discovered = true;
    explored.exploration.royal.sites[0].known = true;
    const visible = collectChunkDeltas(explored).map;
    assert.deepEqual(visible.get("1,0")?.deltas.animals.find(entry => entry[0] === "biome-fauna"), ["biome-fauna", 32, 16, "biome-1", "giant-elk", 3, 1]);
    assert.notEqual(visible.get("1,0")?.deltas.animals.find(entry => entry[0] === "biome-fauna")?.[5], 0);
    assert.deepEqual(visible.get("1,1")?.deltas.places.find(entry => entry[0] === "biome"), ["biome", 36, 37, "crystal", 1]);
    assert.deepEqual(visible.get("1,1")?.deltas.expeditions.find(entry => entry[0] === "site"), ["site", 36, 39, "ruin", "s1", 1, 0]);
});

test("serialized biome atlas regions without geometry use the region grid layout", () => {
    const snapshot = changeSnapshot();
    snapshot.biomeAtlas = {
        version: 1,
        regions: [{
            id: "biome-10", discovered: true, surveyLevel: 2, protectedArea: false,
            policy: "sustainable", focus: "fauna",
            fauna: [{ id: "giant-elk", population: 3, capacity: 23, discovered: true }],
        }],
    };
    const map = collectChunkDeltas(snapshot).map;
    assert.deepEqual(map.get("4,1")?.deltas.places.find(entry => entry[0] === "atlas-region"),
        ["atlas-region", 131, 43, "biome-10", 2]);
    assert.deepEqual(map.get("4,1")?.deltas.land.find(entry => entry[0] === "biome-region"),
        ["biome-region", 131, 43, "biome-10", 2, 0, "sustainable", "fauna"]);
    assert.deepEqual(map.get("4,1")?.deltas.animals.find(entry => entry[0] === "biome-fauna"),
        ["biome-fauna", 131, 43, "biome-10", "giant-elk", 3, 1]);
});

test("delta order is canonical so equal worlds always produce one envelope hash", () => {
    const snapshot = changeSnapshot();
    const first = buildWorldEnvelope(snapshot);
    const shuffled = changeSnapshot();
    shuffled.entities = [...shuffled.entities].reverse();
    shuffled.roads.tiles = Object.fromEntries(Object.entries(shuffled.roads.tiles).reverse());
    shuffled.treeVegetation = {
        tiles: Object.fromEntries(Object.entries(shuffled.treeVegetation.tiles).reverse()),
    };
    const second = buildWorldEnvelope(shuffled);
    assert.equal(first.indexHash, second.indexHash);
    assert.deepEqual(first.chunkIndex, second.chunkIndex);
    assert.equal(first.counts.chunks, first.chunkIndex.length);
    assert.equal(unifiedHash(first), unifiedHash(second));
    function unifiedHash(envelope) {
        return hashHex(envelope.chunkIndex.map(entry => [entry.cx, entry.cy, entry.domains, entry.deltaHash, entry.discovered]));
    }
});

test("the envelope indexes discovered chunks from frontier bitsets and the legacy grid", () => {
    const snapshot = changeSnapshot();
    const envelope = buildWorldEnvelope(snapshot);
    const entry = (cx, cy) => envelope.chunkIndex.find(row => row.cx === cx && row.cy === cy);
    // Frontier chunks with no deltas are discovered-only entries.
    assert.equal(entry(-2, 3).discovered, true);
    assert.deepEqual(entry(-2, 3).domains, []);
    assert.equal(entry(2, -1).discovered, true);
    // Legacy explored grid discovers its chunk (100,100 -> 3,3).
    assert.equal(entry(3, 3).discovered, true);
    assert.deepEqual(entry(3, 3).domains, []);
    // Changed chunk 0,0 is discovered and lists its changed domains.
    assert.equal(entry(0, 0).discovered, true);
    assert.ok(entry(0, 0).domains.includes("buildings"));
    assert.ok(entry(0, 0).domains.includes("roads"));
    assert.ok(entry(0, 0).domains.includes("water"));
    assert.equal(envelope.mode, "endless");
    assert.equal(envelope.version, WORLD_ENVELOPE_VERSION);
    assert.equal(envelope.keyGrammar, "^-?\\d+:-?\\d+$");
    assert.equal(envelope.seed, 424242);
    assert.equal(envelope.terrainVersion, 4);
    assert.equal(envelope.generatorVersion, 2);
    assert.deepEqual(envelope.legacyBounds, { w: 176, h: 176 });
    assert.deepEqual(envelope.limits, { maxChunks: CHUNK_INDEX_LIMIT, maxExploredChunks: 8192 });
    assert.equal(envelope.revision, 77);
    assert.equal(envelope.counts.discovered, envelope.chunkIndex.filter(row => row.discovered).length);
    assert.equal(envelope.counts.withDeltas, envelope.chunkIndex.filter(row => row.domains.length).length);
    assert.equal(envelope.indexHash, hashHex(envelope.chunkIndex.map(row => [row.cx, row.cy, row.domains, row.deltaHash, row.discovered ? 1 : 0])));
    assert.equal(canonicalJson({ b: 1, a: 2 }), '{"a":2,"b":1}');
});

test("chunk records carry identity, discovery, deltas and exploration bits without base data", () => {
    const snapshot = changeSnapshot();
    const envelope = buildWorldEnvelope(snapshot);
    snapshot.world = envelope;
    const { envelope: built, records, duplicates } = buildWorldChunkRecords(snapshot, { savedAt: 5000 });
    assert.equal(duplicates, 0);
    assert.equal(records.length, envelope.chunkIndex.length);
    const zero = records.find(record => record.key === "0,0");
    assert.equal(zero.worldId, envelope.worldId);
    assert.equal(zero.recordVersion, CHUNK_RECORD_VERSION);
    assert.equal(zero.dataVersion, CHUNK_DATA_VERSION);
    assert.equal(zero.generatorVersion, 2);
    assert.equal(zero.terrainVersion, 4);
    assert.equal(zero.discovered, true);
    assert.equal(zero.savedAt, 5000);
    assert.equal(zero.revision, 77);
    assert.equal(zero.simulation.exploredBits, BITS_A);
    assert.ok(zero.simulation.exploredTiles >= 1, "legacy exploration is counted in simulation data");
    assert.ok(zero.deltas.buildings.length >= 1);
    const text = JSON.stringify(zero);
    assert.ok(!/heights|biomes|hydro|terrain"/.test(text));
    const discoveredOnly = records.find(record => record.cx === -2 && record.cy === 3);
    assert.equal(discoveredOnly.discovered, true);
    assert.deepEqual(discoveredOnly.deltas, Object.fromEntries(CHUNK_DELTA_DOMAINS.map(domain => [domain, []])));
    assert.equal(discoveredOnly.simulation.exploredBits, BITS_B);
    for (const record of records) {
        const check = validateChunkRecord(record, { worldId: envelope.worldId, generatorVersion: envelope.generatorVersion });
        assert.equal(check.ok, true, record.key + " must validate: " + (check.reason || ""));
        const indexEntry = envelope.chunkIndex.find(row => row.cx === record.cx && row.cy === record.cy);
        assert.equal(record.deltaHash, indexEntry.deltaHash);
    }
});

test("record checksum covers content and excludes save metadata so unchanged chunks are reused", () => {
    const snapshot = changeSnapshot();
    const envelope = buildWorldEnvelope(snapshot);
    const record = createChunkRecord({
        worldId: envelope.worldId, cx: 0, cy: 0,
        generatorVersion: 2, terrainVersion: 4, discovered: true,
        deltas: collectChunkDeltas(snapshot).map.get("0,0").deltas,
        simulation: { exploredTiles: 2 }, savedAt: 100, revision: 5,
    });
    const earlier = createChunkRecord({
        worldId: envelope.worldId, cx: 0, cy: 0,
        generatorVersion: 2, terrainVersion: 4, discovered: true,
        deltas: collectChunkDeltas(snapshot).map.get("0,0").deltas,
        simulation: { exploredTiles: 2 }, savedAt: 50, revision: 2,
    });
    assert.equal(record.checksum, earlier.checksum, "timestamps and revisions are metadata, not content");
    assert.notEqual(record.savedAt, earlier.savedAt);
    const changed = JSON.parse(JSON.stringify(record));
    changed.deltas.roads[0][2] = "paved";
    const verdict = validateChunkRecord(changed);
    assert.equal(verdict.ok, false);
    assert.equal(verdict.code, "DELTA_HASH_MISMATCH");
    changed.deltaHash = hashHex(changed.deltas);
    const checksumVerdict = validateChunkRecord(changed);
    assert.equal(checksumVerdict.ok, false);
    assert.equal(checksumVerdict.code, "CHECKSUM_MISMATCH");
});

test("record validation rejects bad data, keeps unknown fields and flags stale generators", () => {
    const snapshot = changeSnapshot();
    const valid = buildWorldChunkRecords({ ...snapshot, world: buildWorldEnvelope(snapshot) }).records.find(r => r.key === "0,0");
    assert.equal(validateChunkRecord(valid).ok, true);

    assert.equal(validateChunkRecord(null).code, "INVALID_CHUNK_RECORD");
    assert.equal(validateChunkRecord({ ...valid, worldId: "another-world" }, { worldId: valid.worldId }).code, "WORLD_MISMATCH");
    assert.equal(validateChunkRecord({ ...valid, key: "9,9" }).code, "INVALID_CHUNK_KEY");
    assert.equal(validateChunkRecord({ ...valid }, { key: "1,1" }).code, "MISMATCHED_CHUNK_KEY");
    assert.equal(validateChunkRecord({ ...valid, recordVersion: 99 }).code, "NEWER_CHUNK_RECORD");
    assert.equal(validateChunkRecord({ ...valid, dataVersion: 99 }).code, "NEWER_CHUNK_DATA");
    assert.equal(validateChunkRecord({ ...valid, discovered: "yes" }).code, "INVALID_CHUNK_DISCOVERY");
    assert.equal(validateChunkRecord({ ...valid, generatorVersion: "new" }).code, "INVALID_CHUNK_GENERATOR_VERSION");
    const brokenDeltas = JSON.parse(JSON.stringify(valid));
    brokenDeltas.deltas.roads = "not-an-array";
    assert.equal(validateChunkRecord(brokenDeltas).code, "INVALID_CHUNK_DELTAS");
    const badRow = JSON.parse(JSON.stringify(valid));
    badRow.deltas.roads.push([{ nested: true }]);
    assert.equal(validateChunkRecord(badRow).code, "INVALID_CHUNK_DELTA_ROW");
    const badBits = JSON.parse(JSON.stringify(valid));
    badBits.simulation.exploredBits = "abc";
    assert.equal(validateChunkRecord(badBits).code, "INVALID_CHUNK_EXPLORED_BITS");

    // Unknown fields and domains are kept and reported, never applied or fatal.
    const future = JSON.parse(JSON.stringify(valid));
    future.futureField = { hello: "world" };
    future.deltas.futureDomain = [[1, 2, 3]];
    const futureHash = hashHex(future.deltas);
    future.deltaHash = futureHash;
    // Recompute checksum over the whole content including unknown fields.
    future.checksum = chunkRecordChecksum(future);
    const futureVerdict = validateChunkRecord(future);
    assert.equal(futureVerdict.ok, true, futureVerdict.reason);
    assert.deepEqual(futureVerdict.unknownFields, ["futureField"]);
    assert.deepEqual(futureVerdict.unknownDomains, ["futureDomain"]);
    assert.deepEqual(futureVerdict.record.futureField, { hello: "world" });

    // Older supported generator keeps its deltas; unknown newer generator is stale, not fatal.
    const older = JSON.parse(JSON.stringify(valid));
    older.generatorVersion = 1;
    older.checksum = chunkRecordChecksum(older);
    const olderVerdict = validateChunkRecord(older, { generatorVersion: 2 });
    assert.equal(olderVerdict.ok, true);
    assert.equal(olderVerdict.staleGenerator, false);
    assert.equal(olderVerdict.baseGeneratorVersion, 1);
    const outdated = JSON.parse(JSON.stringify(valid));
    outdated.generatorVersion = 99;
    outdated.checksum = chunkRecordChecksum(outdated);
    const outdatedVerdict = validateChunkRecord(outdated, { generatorVersion: 2 });
    assert.equal(outdatedVerdict.ok, true);
    assert.equal(outdatedVerdict.staleGenerator, true);
    assert.equal(outdatedVerdict.baseGeneratorVersion, 2);
    assert.equal(outdatedVerdict.record.generatorVersion, 99);
});

test("legacy version-0 chunk records migrate in memory before validation", () => {
    const snapshot = changeSnapshot();
    const valid = buildWorldChunkRecords({ ...snapshot, world: buildWorldEnvelope(snapshot) }).records.find(r => r.key === "0,0");
    const legacy = JSON.parse(JSON.stringify(valid));
    delete legacy.recordVersion;
    delete legacy.dataVersion;
    delete legacy.checksum;
    delete legacy.deltaHash;
    delete legacy.simulation;
    delete legacy.discovered;
    const migrated = migrateChunkRecord(legacy);
    assert.equal(migrated.recordVersion, CHUNK_RECORD_VERSION);
    assert.equal(migrated.dataVersion, CHUNK_DATA_VERSION);
    assert.equal(migrated.key, "0,0");
    assert.equal(migrated.discovered, false);
    assert.equal(migrated.deltaHash, hashHex(migrated.deltas));
    assert.equal(migrated.checksum, chunkRecordChecksum(migrated));
    const verdict = validateChunkRecord(legacy);
    assert.equal(verdict.ok, true, verdict.reason);
    assert.equal(verdict.migrated, true);
    assert.equal(verdict.record.deltaHash, valid.deltaHash);
});

test("envelope validation rejects duplicate chunk ids, bad coordinates and mismatched counts", () => {
    const snapshot = changeSnapshot();
    snapshot.world = buildWorldEnvelope(snapshot);
    assert.equal(validateWorldEnvelopeSnapshot(snapshot.world), true);

    const duplicate = JSON.parse(JSON.stringify(snapshot.world));
    duplicate.chunkIndex.push({ ...duplicate.chunkIndex[0] });
    duplicate.counts.chunks += 1;
    assert.throws(() => validateWorldEnvelopeSnapshot(duplicate), error => error.code === "DUPLICATE_WORLD_CHUNK");

    const badCoord = JSON.parse(JSON.stringify(snapshot.world));
    badCoord.chunkIndex[0].cx = 1.5;
    assert.throws(() => validateWorldEnvelopeSnapshot(badCoord), error => error.code === "INVALID_WORLD_CHUNK_COORDINATE");

    const badDomain = JSON.parse(JSON.stringify(snapshot.world));
    badDomain.chunkIndex[0].domains = ["weather"];
    assert.throws(() => validateWorldEnvelopeSnapshot(badDomain), error => error.code === "INVALID_WORLD_CHUNK_DOMAIN");

    const badHash = JSON.parse(JSON.stringify(snapshot.world));
    badHash.chunkIndex[0].deltaHash = "zz";
    assert.throws(() => validateWorldEnvelopeSnapshot(badHash), error => error.code === "INVALID_WORLD_CHUNK_HASH");

    const badCounts = JSON.parse(JSON.stringify(snapshot.world));
    badCounts.counts.discovered += 1;
    assert.throws(() => validateWorldEnvelopeSnapshot(badCounts), error => error.code === "INVALID_WORLD_COUNTS");

    const badVersion = JSON.parse(JSON.stringify(snapshot.world));
    badVersion.version = 2;
    assert.throws(() => validateWorldEnvelopeSnapshot(badVersion), error => error.code === "INVALID_WORLD_VERSION");

    const badMode = JSON.parse(JSON.stringify(snapshot.world));
    badMode.mode = "island";
    assert.throws(() => validateWorldEnvelopeSnapshot(badMode), error => error.code === "INVALID_WORLD_MODE");

    const badGenerator = JSON.parse(JSON.stringify(snapshot.world));
    badGenerator.generatorVersion = 99;
    assert.throws(() => validateWorldEnvelopeSnapshot(badGenerator), error => error.code === "INVALID_WORLD_GENERATOR");

    const oversized = JSON.parse(JSON.stringify(snapshot.world));
    oversized.limits.maxChunks = 1;
    assert.throws(() => validateWorldEnvelopeSnapshot(oversized), error => error.code === "OVERSIZED_WORLD_CHUNK_INDEX");

    assert.throws(() => validateWorldEnvelopeSnapshot(null), error => error.code === "INVALID_WORLD_ENVELOPE");
});

test("the writer refuses more than the supported chunk index limit by name", () => {
    const snapshot = baseSnapshot();
    const exploredChunks = [];
    for (let index = 0; index < CHUNK_INDEX_LIMIT + 1; index++) {
        exploredChunks.push({ cx: index, cy: 0, bits: BITS_A });
    }
    snapshot.frontier = { version: 2, generatorVersion: 2, enabled: true, mode: "endless", exploredChunks, count: exploredChunks.length };
    assert.throws(() => buildWorldEnvelope(snapshot), error => error instanceof WorldEnvelopeLimitError
        && error.code === "WORLD_ENVELOPE_LIMIT" && error.limit === CHUNK_INDEX_LIMIT);
});

test("schema-17 migrations derive the envelope and keep the original region untouched", () => {
    const snapshot = changeSnapshot();
    assert.equal(snapshot.world, undefined);
    const envelope = migrateWorldEnvelope(snapshot);
    assert.equal(validateWorldEnvelopeSnapshot(envelope), true);
    assert.equal(envelope.worldId, deriveWorldIdentity(snapshot).worldId);
    assert.deepEqual(envelope.legacyBounds, { w: 176, h: 176 });
    assert.equal(snapshot.world, undefined, "migration returns the envelope without mutating the input");
    // An existing valid envelope passes through unchanged.
    const existing = buildWorldEnvelope(snapshot);
    assert.equal(migrateWorldEnvelope({ ...snapshot, world: existing }), existing);
    // Invalid existing envelopes are rejected by name, not silently replaced.
    assert.throws(() => migrateWorldEnvelope({ ...snapshot, world: { version: 99 } }), error => error.code === "INVALID_WORLD_VERSION");
    // A pre-frontier finite realm becomes the original legacy region.
    const legacyRealm = { ...snapshot, frontier: null };
    const legacyEnvelope = migrateWorldEnvelope(legacyRealm);
    assert.equal(legacyEnvelope.mode, "legacy");
    assert.equal(legacyEnvelope.generatorVersion, 1);
    assert.equal(legacyEnvelope.worldId, deriveWorldIdentity(legacyRealm).worldId);
    assert.equal(legacyEnvelope.chunkIndex.find(row => row.cx === 3 && row.cy === 3).discovered, true);
});

test("record building dedupes duplicate chunk index entries", () => {
    const snapshot = changeSnapshot();
    const envelope = buildWorldEnvelope(snapshot);
    const doubled = { ...envelope, chunkIndex: [...envelope.chunkIndex, { ...envelope.chunkIndex[0] }] };
    const { records, duplicates } = buildWorldChunkRecords({ ...snapshot, world: doubled });
    assert.equal(duplicates, 1);
    assert.equal(records.length, envelope.chunkIndex.length);
});
