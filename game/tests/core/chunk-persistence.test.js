// Durable chunk storage and save-integrity proofs (Prompt 5 §6).
//
// The memory driver has the same transactional contract as the IndexedDB
// driver: stageWrite(journal + staged records) is atomic, commitStaged copies
// staged records into the committed chunk table, writes the commit marker and
// drops the journal + obsolete chunks in one atomic step. A second driver
// instance over the same backing is a browser restart.
import test from "node:test";
import assert from "node:assert/strict";
import {
    CHUNK_QUARANTINE_LIMIT, CHUNK_UNLOAD_SAVE_DEBOUNCE_MS, STORAGE_CRITICAL_RATIO,
    STORAGE_WARN_RATIO, chunkPersistenceSnapshot, createChunkPersistence,
    createMemoryChunkDriver, dirtyChunkCount, flushChunkPersistence,
    getChunkPersistence, getLastChunkPersist, getLastChunkRestore, notifyChunkUnloaded,
    persistWorldChunks, reconcileWorldChunks, resetChunkPersistenceForTests, restoreWorldChunks, setChunkAutosaveHandler,
} from "../../js/world/chunk-persistence.js";
import {
    CHUNK_INDEX_LIMIT, buildWorldEnvelope, chunkRecordChecksum, createChunkRecord,
    validateWorldEnvelopeSnapshot,
} from "../../js/world/world-envelope.js";
import { resolveWorldDimensions } from "../../js/world/terrain-model.js";

const BITS_A = "0".repeat(255) + "1";
const BITS_B = "0".repeat(255) + "3";

function emptyExplored() {
    const { w, h } = resolveWorldDimensions({ size: "standard" });
    return Array.from({ length: w }, () => Array(h).fill(false));
}

function makeSnapshot({ seed = 515151, tick = 10, exploredChunks = [], entities = [], roads = {}, trees = {}, water = {}, extra = {} } = {}) {
    const snapshot = {
        playerName: "Chunk Keeper",
        worldSeed: seed,
        worldOptions: { size: "standard" },
        terrainVersion: 4,
        tick,
        frontier: {
            version: 2, generatorVersion: 2, enabled: true, mode: "endless",
            exploredChunks, count: exploredChunks.length,
        },
        explored: emptyExplored(),
        entities,
        roads: { version: 1, tiles: roads },
        treeVegetation: { tiles: trees },
        water: { version: 1, tiles: water },
        ...extra,
    };
    snapshot.world = buildWorldEnvelope(snapshot);
    return snapshot;
}

function building(id, x, y, type = 1) {
    return { id, type, x, y, dead: false };
}

// Builds a snapshot with one changed chunk per coordinate, each with its own
// building, road and field so the chunk boundary is visible in the data.
function makeChangedChunks(chunks, tick = 10, seed = 515151) {
    const entities = [], roads = {}, trees = {};
    const exploredChunks = [];
    chunks.forEach(([cx, cy], index) => {
        const x = cx * 32 + 5, y = cy * 32 + 6;
        entities.push(building("b" + index, x, y, 1));
        entities.push({ id: "f" + index, type: 2, x: x + 2, y: y + 1, dead: false, field: { crop: "rye" } });
        roads[x + ":" + (y + 3)] = { type: "dirt" };
        trees[(x + 1) + ":" + (y + 2)] = { felled: [{ species: "oak" }, { species: "oak" }], planted: [{ species: "pine" }] };
        exploredChunks.push({ cx, cy, bits: index % 2 ? BITS_B : BITS_A });
    });
    return makeSnapshot({ tick, seed, exploredChunks, entities, roads, trees });
}

function chunkRecordOf(snapshot, key) {
    return snapshot.world.chunkIndex.find(entry => (entry.cx + "," + entry.cy) === key);
}

test("save and immediate load restores every changed chunk exactly", async () => {
    const snapshot = makeChangedChunks([[0, 0], [-2, 3], [4, -1]]);
    const driver = createMemoryChunkDriver();
    const persistence = createChunkPersistence({ driver, now: () => 10_000 });
    const written = await persistence.persistSnapshot(snapshot, { profileId: "p1", savedAt: 10_000 });
    assert.equal(written.ok, true);
    assert.equal(written.written, snapshot.world.chunkIndex.length);
    assert.equal(written.written, 3, "three changed and explored chunks are stored in one batch");

    const loaded = await persistence.hydrate(snapshot);
    assert.equal(loaded.ok, true);
    assert.equal(loaded.matchedCommit, true);
    assert.equal(loaded.indexChunks, snapshot.world.chunkIndex.length);
    assert.equal(loaded.records.size, snapshot.world.chunkIndex.length);
    assert.deepEqual(loaded.missing, []);
    assert.deepEqual(loaded.corrupt, []);
    assert.deepEqual(loaded.stale, []);
    for (const entry of snapshot.world.chunkIndex) {
        const record = loaded.records.get(entry.cx + "," + entry.cy);
        assert.ok(record, "chunk " + entry.cx + "," + entry.cy + " must be restored");
        assert.equal(record.worldId, snapshot.world.worldId);
        assert.equal(record.cx, entry.cx);
        assert.equal(record.cy, entry.cy);
        assert.equal(record.deltaHash, entry.deltaHash);
        assert.equal(record.checksum, chunkRecordChecksum(record));
        assert.equal(record.discovered, entry.discovered);
        assert.equal(record.generatorVersion, 2);
        assert.equal(record.dataVersion, 1);
    }
    const zero = loaded.records.get("0,0");
    assert.equal(zero.deltas.buildings.length, 2, "the farm is a building with a field beside the house");
    assert.equal(zero.deltas.roads.length, 1);
    assert.equal(zero.deltas.vegetation.length, 1);
    assert.equal(zero.deltas.fields.length, 1);
    assert.equal(zero.simulation.exploredBits, BITS_A);
    assert.equal(zero.generatorStatus.stale, false);
    // The record holds no generated base terrain.
    assert.equal(zero.heights, undefined);
    assert.equal(zero.biomeIds, undefined);
    assert.ok(JSON.stringify(zero).length < 1200, "a changed chunk record stays compact");
    // The environment decodes the stored frontier bitset it was given.
    assert.equal(zero.simulation.exploredBits.length, 256);
});

test("unload and reload: the stored chunk shows exactly the last saved state", async () => {
    const driver = createMemoryChunkDriver();
    const persistence = createChunkPersistence({ driver, now: () => 1000 });
    // First save: house present, road absent.
    const before = makeSnapshot({
        tick: 20,
        entities: [building("keep-1", 40, 40, 0)],
        roads: {},
        exploredChunks: [{ cx: 1, cy: 1, bits: BITS_A }],
    });
    assert.equal((await persistence.persistSnapshot(before, { profileId: "p1", savedAt: 1000 })).ok, true);

    // Player destroys the house, builds a road and plants trees; save again.
    const after = makeSnapshot({
        tick: 40,
        entities: [],
        roads: { "40:40": { type: "paved" } },
        trees: { "41:40": { felled: [], planted: [{ species: "oak" }, { species: "oak" }] } },
        exploredChunks: [{ cx: 1, cy: 1, bits: BITS_B }, { cx: 2, cy: 1, bits: BITS_A }],
    });
    const second = await persistence.persistSnapshot(after, { profileId: "p1", savedAt: 2000 });
    assert.equal(second.ok, true);
    assert.equal(second.skipped, false);

    const loaded = await persistence.hydrate(after);
    assert.equal(loaded.matchedCommit, true);
    const chunk = loaded.records.get("1,1");
    assert.equal(chunk.deltas.buildings.length, 0, "the destroyed house must stay gone");
    assert.deepEqual(chunk.deltas.roads[0], [40, 40, "paved"]);
    assert.deepEqual(chunk.deltas.vegetation.find(row => row[0] === "tree"), ["tree", 41, 40, 0, 2, 0]);
    assert.equal(chunk.simulation.exploredBits, BITS_B);
    assert.equal(chunk.deltaHash, chunkRecordOf(after, "1,1").deltaHash);
    assert.equal(loaded.records.has("2,1"), true);

    // Restoring the older save while the store already holds the newer state
    // must not break the load: the save index disagrees, so the stored record
    // is reported stale and the older save's ledgers stay authoritative.
    const olderLoad = await persistence.hydrate(before);
    assert.equal(olderLoad.ok, true);
    assert.equal(olderLoad.staleCommit, true);
    assert.equal(olderLoad.stale.length, 1);
    assert.equal(olderLoad.stale[0].key, "1,1");
    assert.equal(olderLoad.stale[0].code, "INDEX_DELTA_MISMATCH");
    assert.equal(olderLoad.corrupt.length, 0);
    // Saving the older state again repairs the store and matches its index.
    const repaired = await persistence.persistSnapshot(before, { profileId: "p1", savedAt: 3000 });
    assert.equal(repaired.ok, true);
    const reloaded = await persistence.hydrate(before);
    assert.equal(reloaded.matchedCommit, true);
    assert.equal(reloaded.records.get("1,1").deltas.buildings.length, 1);
    assert.equal(reloaded.records.get("1,1").deltas.roads.length, 0);
    assert.equal(reloaded.records.has("2,1"), false);
});

test("browser restart: a fresh store over the same disk backing restores every chunk", async () => {
    const backing = {};
    const first = createChunkPersistence({ driver: createMemoryChunkDriver({ backing }), now: () => 5000 });
    const snapshot = makeChangedChunks([[0, 0], [-1, -1]], 30);
    const written = await first.persistSnapshot(snapshot, { profileId: "p1", savedAt: 5000 });
    assert.equal(written.ok, true);
    await first.flush();
    // "Restart": drop the first instance and driver; new driver on the same backing.
    const driverB = createMemoryChunkDriver({ backing });
    assert.notEqual(driverB, first.driver);
    const second = createChunkPersistence({ driver: driverB, now: () => 6000 });
    const loaded = await second.hydrate(snapshot);
    assert.equal(loaded.ok, true);
    assert.equal(loaded.matchedCommit, true);
    assert.equal(loaded.records.size, snapshot.world.chunkIndex.length);
    assert.equal(loaded.missing.length, 0);
    assert.equal(loaded.corrupt.length, 0);
    assert.equal(loaded.records.get("0,0").deltas.buildings.length, 2);
    assert.equal(loaded.records.get("-1,-1").deltas.roads.length, 1);
    const monitor = await second.monitor();
    assert.equal(monitor.worlds.length, 1);
    assert.equal(monitor.worlds[0].worldId, snapshot.world.worldId);
    assert.equal(monitor.worlds[0].chunks, snapshot.world.chunkIndex.length);
});

test("several parallel-changed chunks keep their own deltas and no cross-chunk leak", async () => {
    const chunks = [[0, 0], [0, 1], [1, 0], [-1, 0], [-3, 5]];
    const snapshot = makeChangedChunks(chunks, 50);
    // Also put a field at the west neighbour of chunk 0,0 to prove the boundary.
    snapshot.entities.push({ id: "edge-west", type: 2, x: -1, y: 3, dead: false, field: { crop: "flax" } });
    snapshot.world = buildWorldEnvelope(snapshot);
    const persistence = createChunkPersistence({ driver: createMemoryChunkDriver(), now: () => 7000 });
    const result = await persistence.persistSnapshot(snapshot, { profileId: "p1", savedAt: 7000 });
    assert.equal(result.ok, true);
    const loaded = await persistence.hydrate(snapshot);
    for (const [cx, cy] of chunks) {
        const key = cx + "," + cy;
        const record = loaded.records.get(key);
        assert.ok(record, "chunk " + key + " must exist");
        const expectedBuildings = cx === -1 && cy === 0 ? 3 : 2;
        assert.equal(record.deltas.buildings.length, expectedBuildings, "chunk " + key + " has its own buildings");
        assert.equal(record.deltas.roads.length, 1);
        assert.equal(record.deltas.fields.length, cx === -1 && cy === 0 ? 2 : 1);
        const buildingX = record.deltas.buildings[0][2];
        assert.equal(Math.floor(buildingX / 32), cx);
        assert.equal(Math.floor(record.deltas.buildings[0][3] / 32), cy);
        assert.equal(record.deltas.water.length, 0);
    }
    const west = loaded.records.get("-1,0");
    assert.ok(west.deltas.fields.some(row => row[0] === "edge-west" && row[1] === -1 && row[2] === 3));
    const zero = loaded.records.get("0,0");
    assert.ok(!zero.deltas.fields.some(row => row[0] === "edge-west"));
});

test("very many stored chunks restore, skip duplicates and rewrite only the changed chunk", async () => {
    const chunks = [];
    for (let cy = -6; cy < 14; cy++) {
        for (let cx = -6; cx < 14; cx++) chunks.push([cx, cy]);
    }
    assert.equal(chunks.length, 400);
    const first = makeChangedChunks(chunks, 100, 808080);
    const driver = createMemoryChunkDriver();
    const persistence = createChunkPersistence({ driver, now: () => 11_000 });
    const started = performance.now();
    const written = await persistence.persistSnapshot(first, { profileId: "big", savedAt: 11_000 });
    const elapsed = performance.now() - started;
    assert.equal(written.ok, true);
    assert.equal(written.written, first.world.chunkIndex.length);
    assert.equal(first.world.chunkIndex.length, 400, "400 changed chunks, all inside the cap");
    assert.ok(written.written < CHUNK_INDEX_LIMIT);
    assert.ok(elapsed < 10_000, "400 chunks persist in a batch well inside a test timeout");

    const loaded = await persistence.hydrate(first);
    assert.equal(loaded.records.size, 400);
    assert.equal(loaded.missing.length, 0);
    assert.equal(loaded.corrupt.length, 0);
    assert.equal(loaded.matchedCommit, true);

    // The same snapshot again is a duplicate write and is skipped completely.
    const duplicate = await persistence.persistSnapshot(first, { profileId: "big", savedAt: 11_100 });
    assert.equal(duplicate.ok, true);
    assert.equal(duplicate.skipped, true);
    assert.equal(duplicate.written, 0);
    assert.equal(duplicate.reused, 400);
    assert.equal(persistence.stats().writesSkipped, 1);

    // One changed chunk on the next save rewrites exactly one record; the
    // other 399 are reused with their earlier timestamps.
    const second = JSON.parse(JSON.stringify(first));
    second.tick = 101;
    second.entities.push(building("extra-house", 32 * 3 + 9, 32 * (-2) + 4, 1));
    second.roads.tiles[(32 * 3 + 11) + ":" + (32 * (-2) + 7)] = { type: "stone" };
    second.world = buildWorldEnvelope(second);
    const incremental = await persistence.persistSnapshot(second, { profileId: "big", savedAt: 12_000 });
    assert.equal(incremental.ok, true);
    assert.equal(incremental.written, 1);
    assert.equal(incremental.reused, 399);
    assert.equal(incremental.total, second.world.chunkIndex.length);
    const after = await persistence.hydrate(second);
    assert.equal(after.matchedCommit, true);
    assert.equal(after.records.get("3,-2").deltas.buildings.length, 3);
    assert.equal(after.records.get("3,-2").savedAt, 12_000);
    assert.equal(after.records.get("0,0").savedAt, 11_000, "unchanged chunks keep their original write time");
    const monitor = await persistence.monitor();
    assert.equal(monitor.stats.recordsReused, 399);
    assert.equal(monitor.stats.recordsWritten, 401);
    assert.ok(monitor.usage > 0 && monitor.usage < 2_000_000, "compact records stay far below raw terrain size");
});

test("corrupt chunk records are quarantined and never break the save", async () => {
    const snapshot = makeChangedChunks([[0, 0], [1, 1], [2, 2]], 60);
    const backing = {};
    const driver = createMemoryChunkDriver({ backing });
    const persistence = createChunkPersistence({ driver, now: () => 20_000 });
    await persistence.persistSnapshot(snapshot, { profileId: "p1", savedAt: 20_000 });
    const chunksStore = backing.stores.get("chunks");
    const worldId = snapshot.world.worldId;

    // Corrupt one record (checksum no longer matches its deltas), break
    // another structurally, and delete a third outright.
    const corrupted = JSON.parse(JSON.stringify(chunksStore.get(worldId + "|0,0")));
    corrupted.deltas.roads[0][2] = "forged";
    chunksStore.set(worldId + "|0,0", corrupted);
    chunksStore.set(worldId + "|1,1", { worldId, key: "1,1", cx: 1, cy: 1, deltas: "garbage" });
    chunksStore.set(worldId + "|2,2", { worldId, key: "2,2", cx: 2, cy: 2, deltas: {}, checksum: "0000000000000000" });

    const loaded = await persistence.hydrate(snapshot);
    assert.equal(loaded.ok, true, "a corrupt chunk must never fail the load");
    assert.equal(loaded.matchedCommit, true);
    const corruptKeys = loaded.corrupt.map(row => row.key).sort();
    assert.deepEqual(corruptKeys, ["0,0", "1,1", "2,2"]);
    assert.equal(loaded.corrupt.find(row => row.key === "0,0").code, "DELTA_HASH_MISMATCH");
    assert.equal(loaded.records.size, 0);
    assert.equal(loaded.missing.length, 0, "corrupt records are quarantined, not silently missing");
    // The bad records were removed from the chunk table.
    assert.equal(chunksStore.has(worldId + "|0,0"), false);
    assert.equal(chunksStore.has(worldId + "|1,1"), false);
    assert.equal(chunksStore.has(worldId + "|2,2"), false);
    const meta = backing.stores.get("meta").get(worldId);
    assert.equal(meta.quarantined.length, 3);
    assert.ok(meta.quarantined.every(row => typeof row.key === "string" && typeof row.code === "string"));
    assert.equal(persistence.stats().corruptQuarantined, 3);

    // A second load reports them as missing (rebuilt from the save ledgers)
    // and does not quarantine them again.
    const again = await persistence.hydrate(snapshot);
    assert.equal(again.ok, true);
    assert.equal(again.corrupt.length, 0);
    assert.deepEqual(again.missing.sort(), ["0,0", "1,1", "2,2"]);
    assert.equal(persistence.stats().corruptQuarantined, 3);
    assert.equal(backing.stores.get("meta").get(worldId).quarantined.length, 3);

    // The next save rewrites the three missing records and the store is whole.
    const repaired = await persistence.persistSnapshot(snapshot, { profileId: "p1", savedAt: 21_000 });
    assert.equal(repaired.ok, true);
    assert.equal(repaired.written, 3);
    const whole = await persistence.hydrate(snapshot);
    assert.equal(whole.records.size, 3);
    assert.equal(whole.corrupt.length, 0);
    assert.equal(whole.missing.length, 0);
    // Quarantine history is bounded.
    assert.ok(CHUNK_QUARANTINE_LIMIT >= 3);
});

test("outdated generator versions keep their deltas and mark the base as stale", async () => {
    const snapshot = makeChangedChunks([[0, 0], [1, 0]], 70);
    const backing = {};
    const driver = createMemoryChunkDriver({ backing });
    const persistence = createChunkPersistence({ driver, now: () => 30_000 });
    await persistence.persistSnapshot(snapshot, { profileId: "p1", savedAt: 30_000 });
    const chunksStore = backing.stores.get("chunks");
    const worldId = snapshot.world.worldId;
    const index = snapshot.world.chunkIndex;
    const zeroEntry = index.find(entry => entry.cx === 0 && entry.cy === 0);
    const oneEntry = index.find(entry => entry.cx === 1 && entry.cy === 0);

    // A valid record stored by the old supported generator (v1) and a record
    // claiming an unknown future generator (99). Both keep the same deltas and
    // delta hash as the save index.
    const zeroOriginal = chunksStore.get(worldId + "|0,0");
    const oldRecord = createChunkRecord({
        worldId, cx: 0, cy: 0, generatorVersion: 1, terrainVersion: 4,
        discovered: zeroEntry.discovered, deltas: zeroOriginal.deltas,
        simulation: zeroOriginal.simulation, deltaHash: zeroEntry.deltaHash,
        savedAt: 30_000, revision: 1,
    });
    chunksStore.set(worldId + "|0,0", oldRecord);
    const oneOriginal = chunksStore.get(worldId + "|1,0");
    const futureRecord = createChunkRecord({
        worldId, cx: 1, cy: 0, generatorVersion: 99, terrainVersion: 4,
        discovered: oneEntry.discovered, deltas: oneOriginal.deltas,
        simulation: oneOriginal.simulation, deltaHash: oneEntry.deltaHash,
        savedAt: 30_000, revision: 1,
    });
    chunksStore.set(worldId + "|1,0", futureRecord);
    assert.equal(futureRecord.checksum, chunkRecordChecksum(futureRecord));

    const loaded = await persistence.hydrate(snapshot);
    assert.equal(loaded.ok, true, "old or unknown generator versions never fail the load");
    assert.equal(loaded.corrupt.length, 0);
    assert.deepEqual(loaded.staleGenerator, ["1,0"], "only the unsupported generator is stale");
    const old = loaded.records.get("0,0");
    assert.equal(old.generatorVersion, 1);
    assert.equal(old.generatorStatus.stale, false);
    assert.equal(old.generatorStatus.baseGeneratorVersion, 1);
    assert.equal(old.deltas.buildings.length, 2, "old generator deltas are kept");
    const future = loaded.records.get("1,0");
    assert.equal(future.generatorVersion, 99);
    assert.equal(future.generatorStatus.stale, true);
    assert.equal(future.generatorStatus.baseGeneratorVersion, 2, "the base is regenerated with the save's generator");
    assert.equal(future.deltas.buildings.length, 2, "the changed data is never dropped");
    // The save's own generator version is authoritative for identity.
    assert.equal(snapshot.world.generatorVersion, 2);
});

test("missing neighbour chunks are reported and regenerate their base from identity", async () => {
    const snapshot = makeChangedChunks([[0, 0], [1, 0], [0, 1], [1, 1]], 80);
    const backing = {};
    const driver = createMemoryChunkDriver({ backing });
    const persistence = createChunkPersistence({ driver, now: () => 40_000 });
    await persistence.persistSnapshot(snapshot, { profileId: "p1", savedAt: 40_000 });
    // Simulate a lost neighbour chunk record (for example a crash before the
    // batch ever reached the disk, or a manual deletion).
    const chunksStore = backing.stores.get("chunks");
    chunksStore.delete(snapshot.world.worldId + "|1,1");

    const loaded = await persistence.hydrate(snapshot);
    assert.equal(loaded.ok, true);
    assert.deepEqual(loaded.missing, ["1,1"]);
    assert.equal(loaded.records.size, 3);
    assert.equal(loaded.corrupt.length, 0);
    // Every missing chunk still has its identity and version in the index, so
    // its deterministic base is regenerated from worldId + generatorVersion +
    // cx,cy and its changes come from the authoritative save ledgers.
    const missingEntry = chunkRecordOf(snapshot, "1,1");
    assert.deepEqual(missingEntry.domains.includes("buildings"), true);
    assert.equal(snapshot.world.worldId.includes("-g2-"), true);
    assert.equal(/^[0-9a-f]{16}$/.test(missingEntry.deltaHash), true);
    // Saving again restores only the missing neighbour.
    const repair = await persistence.persistSnapshot(snapshot, { profileId: "p1", savedAt: 41_000 });
    assert.equal(repair.ok, true);
    assert.equal(repair.written, 1);
    assert.equal(repair.reused, 3);
    const whole = await persistence.hydrate(snapshot);
    assert.equal(whole.missing.length, 0);
    assert.equal(whole.records.size, 4);
});

test("duplicate chunk ids are dropped on save and during load, never applied twice", async () => {
    // (a) The writer dedupes a doubled chunk index and records the duplicate.
    const snapshot = makeChangedChunks([[0, 0], [1, 0]], 90);
    const doubled = JSON.parse(JSON.stringify(snapshot));
    doubled.world.chunkIndex.push({ ...doubled.world.chunkIndex[0] });
    doubled.world.counts.chunks += 1;
    const driver = createMemoryChunkDriver();
    const persistence = createChunkPersistence({ driver, now: () => 50_000 });
    const saved = await persistence.persistSnapshot(doubled, { profileId: "p1", savedAt: 50_000 });
    assert.equal(saved.ok, true);
    assert.equal(saved.duplicates, 1);
    assert.equal(saved.total, 2);
    const meta = await driver.getMeta(snapshot.world.worldId);
    assert.equal(meta.count, 2);
    assert.equal(meta.chunkKeys.length, 2);
    assert.equal(persistence.stats().duplicatesDropped, 1);

    // (b) A hand-built envelope with duplicate ids hydrates once and reports it.
    const loaded = await persistence.hydrate({ ...snapshot.world, chunkIndex: [...snapshot.world.chunkIndex, { ...snapshot.world.chunkIndex[0] }] });
    assert.equal(loaded.ok, true);
    assert.deepEqual(loaded.duplicates, ["0,0"]);
    assert.equal(loaded.records.size, 2);

    // (c) A save whose envelope has duplicate chunk ids is rejected before
    // restore; the named error is the save validation boundary.
    const bad = JSON.parse(JSON.stringify(snapshot.world));
    bad.chunkIndex.push({ ...bad.chunkIndex[0] });
    bad.counts.chunks += 1;
    assert.throws(() => validateWorldEnvelopeSnapshot(bad), error => error.code === "DUPLICATE_WORLD_CHUNK");
});

test("parallel save requests are serialised, the last revision wins and identical writes are skipped", async () => {
    const driver = createMemoryChunkDriver();
    const persistence = createChunkPersistence({ driver, now: () => 60_000 });
    // Five different snapshots fired at once. Each adds one building in its
    // own chunk and advances the tick.
    const snapshots = [];
    for (let index = 0; index < 5; index++) {
        snapshots.push(makeChangedChunks([[index, 0], [0, index]], 100 + index));
    }
    const results = await Promise.all(snapshots.map((snapshot, index) => persistence.persistSnapshot(snapshot, { profileId: "p1", savedAt: 60_100 + index })));
    for (const result of results) assert.equal(result.ok, true);
    const revisions = results.map(result => result.revision);
    for (let index = 1; index < revisions.length; index++) {
        assert.ok(revisions[index] > revisions[index - 1], "revisions must advance in request order");
    }
    const last = snapshots[4];
    const loaded = await persistence.hydrate(last);
    assert.equal(loaded.ok, true);
    assert.equal(loaded.matchedCommit, true);
    const meta = await driver.getMeta(last.world.worldId);
    assert.equal(meta.revision, revisions[4]);
    assert.equal(meta.chunkKeys.length, last.world.chunkIndex.length);
    assert.equal(meta.count, last.world.chunkIndex.length);
    assert.equal(loaded.records.size, last.world.chunkIndex.length);
    const stats = persistence.stats();
    assert.equal(stats.writesCommitted, 5);
    assert.equal(stats.writesFailed, 0);
    assert.equal(await driver.getJournal(last.world.worldId), undefined, "no journal entry survives a finished queue");
    assert.equal((await driver.stats()).staging, 0, "no staged records survive a finished queue");

    // Five identical save requests at once commit once and skip four.
    const identical = makeChangedChunks([[2, 2]], 300);
    const skipped = await Promise.all(Array.from({ length: 5 }, (_, index) => persistence.persistSnapshot(identical, { profileId: "p1", savedAt: 61_000 + index })));
    assert.ok(skipped.every(result => result.ok));
    assert.equal(skipped.filter(result => result.skipped).length, 4);
    assert.equal(skipped.filter(result => !result.skipped).length, 1);
    const after = await persistence.hydrate(identical);
    assert.equal(after.records.size, identical.world.chunkIndex.length);
    assert.equal(after.matchedCommit, true);
});

test("crash recovery rolls back an interrupted write and keeps the previous commit", async () => {
    const backing = {};
    const baseDriver = createMemoryChunkDriver({ backing });
    const first = makeChangedChunks([[0, 0], [1, 0]], 110);
    const second = makeChangedChunks([[0, 0], [1, 0], [2, 0]], 120);
    const writerA = createChunkPersistence({ driver: baseDriver, now: () => 70_000 });
    assert.equal((await writerA.persistSnapshot(first, { profileId: "p1", savedAt: 70_000 })).ok, true);

    // Crash between stageWrite and commitStaged: the staged revision lands on
    // disk with its journal, then the commit throws.
    let failCommit = true;
    const crashingDriver = {
        ...baseDriver,
        async commitStaged(worldId, revision, meta) {
            if (failCommit) {
                failCommit = false;
                throw new Error("simulated crash before commit");
            }
            return baseDriver.commitStaged(worldId, revision, meta);
        },
        async rollbackStaged() {
            // The browser process is gone: even the cleanup rollback never runs.
            throw new Error("process died");
        },
    };
    const writerB = createChunkPersistence({ driver: crashingDriver, now: () => 71_000 });
    const crashed = await writerB.persistSnapshot(second, { profileId: "p1", savedAt: 71_000 });
    assert.equal(crashed.ok, false);
    assert.equal(crashed.code, "CHUNK_WRITE_FAILED");
    const worldId = first.world.worldId;
    // The journal and staged records are still on disk after the crash.
    assert.ok(backing.stores.get("journal").has(worldId));
    assert.ok(backing.stores.get("staging").size > 0);
    // The committed state is still the first save: meta and chunks untouched.
    const restartDriver = createMemoryChunkDriver({ backing });
    const restarted = createChunkPersistence({ driver: restartDriver, now: () => 72_000 });
    const loadedFirst = await restarted.hydrate(first);
    assert.equal(loadedFirst.ok, true);
    assert.equal(loadedFirst.matchedCommit, true);
    assert.equal(loadedFirst.records.size, first.world.chunkIndex.length);
    assert.equal(loadedFirst.recovered.length, 1);
    assert.equal(loadedFirst.recovered[0].action, "rolled-back");
    assert.equal(restarted.stats().recoveriesRolledBack, 1);
    assert.equal(backing.stores.get("journal").has(worldId), false, "rollback clears the journal");
    assert.equal(backing.stores.get("staging").size, 0, "rollback clears staged records");
    // The second save is written cleanly after recovery.
    const retried = await restarted.persistSnapshot(second, { profileId: "p1", savedAt: 73_000 });
    assert.equal(retried.ok, true);
    const loadedSecond = await restarted.hydrate(second);
    assert.equal(loadedSecond.matchedCommit, true);
    assert.equal(loadedSecond.records.size, second.world.chunkIndex.length);

    // A journal whose commit token already matches the meta marker is rolled
    // forward (cleanup) instead of rolled back.
    const meta = await restartDriver.getMeta(worldId);
    backing.stores.get("journal").set(worldId, {
        worldId, commitToken: meta.commitToken, revision: meta.revision,
        keys: [], startedAt: 74_000, state: "staged",
    });
    const cleanup = await restarted.recoverIncomplete(worldId);
    assert.equal(cleanup.ok, true);
    assert.equal(cleanup.journals[0].action, "completed");
    assert.equal(backing.stores.get("journal").has(worldId), false);
    const afterCleanup = await restarted.hydrate(second);
    assert.equal(afterCleanup.records.size, second.world.chunkIndex.length);
});

test("a crash before staging leaves the previous save readable and writable", async () => {
    const backing = {};
    const baseDriver = createMemoryChunkDriver({ backing });
    const first = makeChangedChunks([[0, 0]], 130);
    const second = makeChangedChunks([[0, 0], [1, 0]], 140);
    const writer = createChunkPersistence({ driver: baseDriver, now: () => 75_000 });
    await writer.persistSnapshot(first, { profileId: "p1", savedAt: 75_000 });
    let failStage = true;
    const crashing = {
        ...baseDriver,
        async stageWrite(...args) {
            if (failStage) { failStage = false; throw new Error("simulated crash during stage"); }
            return baseDriver.stageWrite(...args);
        },
    };
    const writerB = createChunkPersistence({ driver: crashing, now: () => 76_000 });
    const crashed = await writerB.persistSnapshot(second, { profileId: "p1", savedAt: 76_000 });
    assert.equal(crashed.ok, false);
    const restarted = createChunkPersistence({ driver: createMemoryChunkDriver({ backing }), now: () => 77_000 });
    const loaded = await restarted.hydrate(first);
    assert.equal(loaded.matchedCommit, true);
    assert.equal(loaded.records.size, 1);
    const retried = await restarted.persistSnapshot(second, { profileId: "p1", savedAt: 78_000 });
    assert.equal(retried.ok, true);
    assert.equal((await restarted.hydrate(second)).records.size, 2);
});

test("quota pressure frees superseded worlds, retries once and never breaks the save", async () => {
    const backing = {};
    const baseDriver = createMemoryChunkDriver({ backing });
    // Old realm of the same profile: it must be deleted to make room.
    const oldWorld = makeChangedChunks([[0, 0]], 150, 111111);
    const writer = createChunkPersistence({ driver: baseDriver, now: () => 80_000 });
    assert.equal((await writer.persistSnapshot(oldWorld, { profileId: "keeper", savedAt: 80_000 })).ok, true);
    assert.ok(backing.stores.get("meta").has(oldWorld.world.worldId));

    // New realm, first stage attempt throws QuotaExceededError.
    const newWorld = makeChangedChunks([[0, 0], [1, 0]], 160, 222222);
    let quotaHits = 0;
    const pressureDriver = {
        ...baseDriver,
        async stageWrite(worldId, revision, journal, records) {
            if (quotaHits === 0) {
                quotaHits += 1;
                const error = new Error("quota exceeded");
                error.name = "QuotaExceededError";
                throw error;
            }
            return baseDriver.stageWrite(worldId, revision, journal, records);
        },
    };
    const pressured = createChunkPersistence({ driver: pressureDriver, now: () => 81_000 });
    const saved = await pressured.persistSnapshot(newWorld, { profileId: "keeper", savedAt: 81_000 });
    assert.equal(saved.ok, true, "the retry after freeing space must succeed");
    assert.equal(pressured.stats().quotaFailures, 1);
    assert.equal(backing.stores.get("meta").has(oldWorld.world.worldId), false, "the superseded world of the profile was removed");
    assert.equal(backing.stores.get("chunks").has(oldWorld.world.worldId + "|0,0"), false);
    const loaded = await pressured.hydrate(newWorld);
    assert.equal(loaded.matchedCommit, true);
    assert.equal(loaded.records.size, newWorld.world.chunkIndex.length);
    const monitor = await pressured.monitor();
    assert.deepEqual(monitor.worlds.map(world => world.worldId), [newWorld.world.worldId]);
    assert.equal(monitor.stats.worldsDeleted, 1);

    // A persistent quota failure is reported as a result, never thrown, and
    // leaves the committed state intact.
    const alwaysFull = {
        ...createMemoryChunkDriver({ backing }),
        async stageWrite() {
            const error = new Error("quota exceeded");
            error.name = "QuotaExceededError";
            throw error;
        },
    };
    const blocked = createChunkPersistence({ driver: alwaysFull, now: () => 82_000 });
    const third = makeChangedChunks([[0, 0], [2, 0]], 170, 222222);
    const failed = await blocked.persistSnapshot(third, { profileId: "keeper", savedAt: 82_000 });
    assert.equal(failed.ok, false);
    assert.equal(failed.code, "QUOTA_EXCEEDED");
    assert.equal(blocked.stats().quotaFailures, 1);
    const stillThere = await blocked.hydrate(newWorld);
    assert.equal(stillThere.matchedCommit, true);
    assert.equal(stillThere.records.size, newWorld.world.chunkIndex.length);
});

test("safe deletion removes superseded worlds, orphan chunks and stray staged records", async () => {
    const backing = {};
    const driver = createMemoryChunkDriver({ backing });
    const persistence = createChunkPersistence({ driver, now: () => 90_000 });
    const worldA = makeChangedChunks([[0, 0]], 180, 333333);
    const worldB = makeChangedChunks([[1, 1]], 190, 444444);
    await persistence.persistSnapshot(worldA, { profileId: "p1", savedAt: 90_000 });
    await persistence.persistSnapshot(worldB, { profileId: "p1", savedAt: 91_000 });
    assert.equal(backing.stores.get("meta").has(worldA.world.worldId), false);
    assert.equal(backing.stores.get("chunks").has(worldA.world.worldId + "|0,0"), false);
    // Another profile's world is never touched by the first profile's saves.
    const otherProfile = makeChangedChunks([[2, 2]], 200, 555555);
    await persistence.persistSnapshot(otherProfile, { profileId: "p2", savedAt: 92_000 });
    assert.equal(backing.stores.get("meta").has(worldB.world.worldId), true);

    // Shrinking the index deletes chunks that are no longer referenced.
    const shrunk = JSON.parse(JSON.stringify(worldB));
    shrunk.tick = 191;
    shrunk.entities = [];
    shrunk.roads.tiles = {};
    shrunk.treeVegetation.tiles = {};
    shrunk.frontier.exploredChunks = [];
    shrunk.world = buildWorldEnvelope(shrunk);
    assert.equal(shrunk.world.chunkIndex.length, 0);
    const pruned = await persistence.persistSnapshot(shrunk, { profileId: "p1", savedAt: 93_000 });
    assert.equal(pruned.ok, true);
    assert.equal(backing.stores.get("chunks").has(worldB.world.worldId + "|1,1"), false, "unreferenced chunk records are deleted with the commit");

    // Orphan and stray staged records are pruned explicitly.
    const chunksStore = backing.stores.get("chunks");
    const stagingStore = backing.stores.get("staging");
    chunksStore.set(shrunk.world.worldId + "|9,9", { orphan: true });
    stagingStore.set(shrunk.world.worldId + "|999|8,8", { orphan: true });
    const orphans = await persistence.pruneOrphans(shrunk.world.worldId);
    assert.equal(orphans.ok, true);
    assert.equal(orphans.chunks, 1);
    assert.equal(orphans.staged, 1);
    assert.equal(chunksStore.has(shrunk.world.worldId + "|9,9"), false);
    assert.equal(stagingStore.has(shrunk.world.worldId + "|999|8,8"), false);
    // The other profile's committed world is still whole.
    const otherLoaded = await persistence.hydrate(otherProfile);
    assert.equal(otherLoaded.matchedCommit, true);
    assert.equal(otherLoaded.records.size, otherProfile.world.chunkIndex.length);
    // Explicit discard removes the whole world.
    const discarded = await persistence.discardWorld(otherProfile.world.worldId);
    assert.equal(discarded.ok, true);
    assert.equal(backing.stores.get("meta").has(otherProfile.world.worldId), false);
    assert.equal([...chunksStore.keys()].filter(key => String(key).startsWith(otherProfile.world.worldId + "|")).length, 0);
});

test("storage monitoring reports usage, quota ratio and levels without failing saves", async () => {
    const snapshot = makeChangedChunks([[0, 0], [1, 0]], 210);
    const backing = {};
    const driver = createMemoryChunkDriver({ backing });
    const persistence = createChunkPersistence({ driver, now: () => 100_000 });
    await persistence.persistSnapshot(snapshot, { profileId: "p1", savedAt: 100_000 });
    const base = await persistence.monitor();
    assert.equal(base.ok, true);
    assert.equal(base.driver, "memory");
    assert.equal(base.level, "unknown", "a driver without a quota cannot report a ratio");
    assert.equal(base.quota, null);
    assert.ok(base.usage > 0);
    assert.equal(base.worlds.length, 1);
    assert.equal(base.worlds[0].chunks, snapshot.world.chunkIndex.length);
    assert.equal(base.stats.writesCommitted, 1);

    const estimateDriver = estimate => ({
        ...createMemoryChunkDriver({ backing }),
        async estimate() { return estimate; },
    });
    const ok = await createChunkPersistence({ driver: estimateDriver({ usage: 50, quota: 100 }) }).monitor();
    assert.equal(ok.ratio, 0.5);
    assert.equal(ok.level, "ok");
    const warn = await createChunkPersistence({ driver: estimateDriver({ usage: 85, quota: 100 }) }).monitor();
    assert.ok(Math.abs(warn.ratio - (STORAGE_WARN_RATIO + 0.05)) < 1e-9);
    assert.equal(warn.level, "warn");
    const critical = await createChunkPersistence({ driver: estimateDriver({ usage: 99, quota: 100 }) }).monitor();
    assert.ok(critical.ratio > STORAGE_CRITICAL_RATIO);
    assert.equal(critical.level, "critical");
    // A throwing estimate is swallowed by monitoring.
    const failing = await createChunkPersistence({
        driver: { ...createMemoryChunkDriver({ backing }), async estimate() { throw new Error("no estimate"); } },
    }).monitor();
    assert.equal(failing.ok, true);
    assert.equal(failing.level, "unknown");
});

test("an unloaded chunk schedules one deferred batch save and dirty keys are drained once", async () => {
    resetChunkPersistenceForTests();
    const originalSetTimeout = globalThis.setTimeout;
    const originalClearTimeout = globalThis.clearTimeout;
    const timers = [];
    globalThis.setTimeout = (callback, delay) => {
        const timer = { callback, delay, unref() {} };
        timers.push(timer);
        return timer;
    };
    globalThis.clearTimeout = timer => {
        const index = timers.indexOf(timer);
        if (index >= 0) timers.splice(index, 1);
    };
    try {
        // Without a handler the chunk is only remembered as dirty, no timer.
        assert.equal(notifyChunkUnloaded(3, 4), false);
        assert.equal(notifyChunkUnloaded(3.9, 4.1), false, "coordinates floor into the chunk");
        assert.equal(dirtyChunkCount(), 1, "the same chunk is not counted twice");
        assert.equal(timers.length, 0);

        const calls = [];
        setChunkAutosaveHandler(payload => calls.push(payload));
        assert.equal(notifyChunkUnloaded(-1, -1), true);
        assert.equal(dirtyChunkCount(), 2);
        assert.equal(timers.length, 1, "one deferred timer covers the whole batch");
        assert.equal(timers[0].delay, CHUNK_UNLOAD_SAVE_DEBOUNCE_MS);
        // Further unloads in the same window join the pending batch.
        assert.equal(notifyChunkUnloaded(5, 5), false);
        assert.equal(timers.length, 1);
        assert.equal(dirtyChunkCount(), 3);
        // The deferred callback drains the dirty set once and reports the keys.
        timers[0].callback();
        assert.equal(calls.length, 1);
        assert.equal(calls[0].reason, "chunk-unload");
        assert.deepEqual(calls[0].dirtyKeys.sort(), ["-1,-1", "3,4", "5,5"]);
        assert.equal(dirtyChunkCount(), 0);
        // A later unload schedules a fresh save.
        timers.length = 0;
        assert.equal(notifyChunkUnloaded(2, 2), true);
        assert.equal(timers.length, 1);
        assert.equal(timers[0].delay, CHUNK_UNLOAD_SAVE_DEBOUNCE_MS);
    } finally {
        globalThis.setTimeout = originalSetTimeout;
        globalThis.clearTimeout = originalClearTimeout;
        resetChunkPersistenceForTests();
    }
});

test("an autosave captures chunk records synchronously before the live snapshot mutates", async () => {
    resetChunkPersistenceForTests();
    const snapshot = makeChangedChunks([[0, 0]], 230);
    const savedCopy = JSON.parse(JSON.stringify(snapshot));
    // Autosave and pagehide saves run while the simulation keeps advancing and
    // mutating the same nested ledger objects that the snapshot references.
    const pending = persistWorldChunks(snapshot, { profileId: "mutating", savedAt: 120_000 });
    snapshot.roads.tiles["1:1"] = { type: "paved" };
    snapshot.entities.push(building("late-arrival", 3, 3, 1));
    snapshot.treeVegetation.tiles["2:2"] = { felled: [{ species: "oak" }] };
    const persisted = await pending;
    assert.equal(persisted.ok, true);
    assert.equal(persisted.skipped, false);
    const restored = await restoreWorldChunks(savedCopy);
    assert.equal(restored.ok, true);
    assert.equal(restored.matchedCommit, true, "the committed chunk index must match the save snapshot that was stored");
    assert.equal(restored.stale.length, 0, "later simulation mutations must not make saved chunks stale");
    assert.equal(restored.missing.length, 0);
    assert.equal(restored.records.size, savedCopy.world.chunkIndex.length);
    const record = restored.records.get("0,0");
    assert.equal(record.deltas.roads.length, 1);
    assert.equal(JSON.stringify(record.deltas.roads).includes("paved"), false, "a road built after the save request is not in the saved chunk");
    assert.equal(record.deltas.buildings.length, 2, "a building placed after the save request is not in the saved chunk");
    resetChunkPersistenceForTests();
});

test("boot reconciliation brings a behind chunk mirror up to the latest saved snapshot", async () => {
    resetChunkPersistenceForTests();
    const older = makeChangedChunks([[0, 0]], 240);
    assert.equal((await persistWorldChunks(older, { profileId: "boot", savedAt: 130_000 })).ok, true);
    // A later save reaches localStorage but the mirror still holds the older
    // commit (for example a pagehide transaction cut off by the browser).
    const newer = JSON.parse(JSON.stringify(older));
    newer.tick = 250;
    newer.roads.tiles["7:7"] = { type: "paved" };
    newer.treeVegetation.tiles["8:8"] = { felled: [{ species: "oak" }] };
    newer.world = buildWorldEnvelope(newer);
    const before = await restoreWorldChunks(newer);
    assert.equal(before.matchedCommit, false);
    assert.ok(before.stale.length > 0, "the newer snapshot is ahead of the stored records");
    const reconciled = await reconcileWorldChunks(newer, { profileId: "boot" });
    assert.equal(reconciled.ok, true);
    assert.equal(reconciled.matchedCommit, false);
    assert.equal(reconciled.reconciled.ok, true);
    assert.equal(reconciled.reconciled.skipped, false);
    const after = await restoreWorldChunks(newer);
    assert.equal(after.matchedCommit, true);
    assert.equal(after.stale.length, 0);
    assert.equal(after.missing.length, 0);
    assert.equal(after.records.size, newer.world.chunkIndex.length);
    assert.ok(after.records.get("0,0").deltas.roads.some(row => Array.isArray(row) && row[2] === "paved"));
    // A store that already matches is not rewritten again on the next boot.
    const again = await reconcileWorldChunks(newer, { profileId: "boot" });
    assert.equal(again.ok, true);
    assert.equal(again.matchedCommit, true);
    assert.equal(again.reconciled, false, "a matching store needs no boot rewrite");
    resetChunkPersistenceForTests();
});

test("the runtime bridge persists and restores chunks with a safe memory fallback in Node", async () => {
    resetChunkPersistenceForTests();
    const snapshot = makeChangedChunks([[0, 0], [-2, -2]], 220);
    const persisted = await persistWorldChunks(snapshot, { profileId: "bridge", savedAt: 110_000 });
    assert.equal(persisted.ok, true);
    assert.equal(persisted.written, snapshot.world.chunkIndex.length);
    const lastPersist = getLastChunkPersist();
    assert.equal(lastPersist.worldId, snapshot.world.worldId);
    const restored = await restoreWorldChunks(snapshot);
    assert.equal(restored.ok, true);
    assert.equal(restored.driver, "memory", "Node has no IndexedDB; the bridge falls back to memory");
    assert.equal(restored.records.size, snapshot.world.chunkIndex.length);
    assert.equal(restored.corrupt.length, 0);
    const lastRestore = getLastChunkRestore();
    assert.equal(lastRestore.chunks, snapshot.world.chunkIndex.length);
    assert.equal(lastRestore.restored, snapshot.world.chunkIndex.length);
    const status = chunkPersistenceSnapshot();
    assert.equal(status.driver, "memory");
    assert.equal(status.restored.worldId, snapshot.world.worldId);
    const persistence = await getChunkPersistence();
    assert.equal(persistence.driver.kind, "memory");
    assert.equal(await flushChunkPersistence(), true);
    // A broken snapshot never throws through the bridge.
    assert.equal((await persistWorldChunks(null)).ok, false);
    assert.equal((await restoreWorldChunks(null)).ok, true);
    resetChunkPersistenceForTests();
});
