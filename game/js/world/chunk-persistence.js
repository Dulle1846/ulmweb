// ═══════════════════════════════════════════════════════════════
//  CHUNK PERSISTENCE — durable per-chunk storage under the save system
//
//  The existing save snapshot stays the central authority for the realm.
//  This module keeps a subordinate, crash-safe IndexedDB store of compact
//  chunk records keyed by global identity (worldId + "cx,cy"):
//
//    chunks    committed records, key "<worldId>|<cx,cy>"
//    staging   records staged for one write revision (phase 1)
//    journal   one pending write entry per world (phase 1)
//    meta      one commit marker per world (phase 2, atomic with the copy)
//
//  Write protocol: stageWrite(journal + records) -> commitStaged(copy staged
//  records into chunks + write meta + drop journal + delete obsolete chunks)
//  in one IndexedDB transaction. A crash before the commit leaves the previous
//  commit untouched; recoverIncomplete() rolls the staged revision back. A
//  commit is atomic, so there is never a half-written world.
//
//  Requirements served here: batched/transactional writes, a serialised write
//  queue with duplicate-write protection (whole-save index hash and per-chunk
//  checksum reuse), crash recovery, corrupt-record quarantine, stale generator
//  handling, duplicate chunk-id dedupe, safe deletion of superseded worlds and
//  orphan records, and storage monitoring. The memory driver gives the same
//  contract to Node tests; the IndexedDB driver is used in the browser and
//  falls back to memory when IndexedDB is unavailable.
// ═══════════════════════════════════════════════════════════════

import {
    CHUNK_DATA_VERSION, CHUNK_INDEX_LIMIT, CHUNK_RECORD_VERSION,
    buildWorldChunkRecords, hashHex, validateChunkRecord,
} from "./world-envelope.js";
import { CHUNK_SIZE, chunkId, parseChunkId } from "./coordinates.js";

export const CHUNK_DB_NAME = "kings-and-cards-chunks";
export const CHUNK_DB_VERSION = 1;
export const CHUNK_STORES = Object.freeze(["chunks", "meta", "journal", "staging"]);
export const CHUNK_QUARANTINE_LIMIT = 32;
export const STORAGE_WARN_RATIO = 0.8;
export const STORAGE_CRITICAL_RATIO = 0.95;

const chunkStorageKey = (worldId, key) => worldId + "|" + key;
const stagedStorageKey = (worldId, revision, key) => worldId + "|" + revision + "|" + key;
const stagedPrefix = (worldId, revision) => worldId + "|" + revision + "|";
const worldPrefix = worldId => worldId + "|";

function cloneValue(value) {
    if (value === undefined) return undefined;
    return JSON.parse(JSON.stringify(value));
}

function isQuotaError(error) {
    const name = String(error?.name || "");
    const message = String(error?.message || error || "");
    return name === "QuotaExceededError" || error?.code === 22 || /quota/i.test(message);
}

function indexHashOf(envelope) {
    return typeof envelope?.indexHash === "string" && envelope.indexHash
        ? envelope.indexHash
        : hashHex(Array.isArray(envelope?.chunkIndex) ? envelope.chunkIndex : []);
}

// ── memory driver (Node tests, IndexedDB fallback) ─────────────

export function createMemoryChunkDriver({ backing = null } = {}) {
    const ref = backing && typeof backing === "object" ? backing : {};
    if (!(ref.stores instanceof Map)) {
        ref.stores = new Map(CHUNK_STORES.map(name => [name, new Map()]));
    }
    const stores = ref.stores;
    const store = name => stores.get(name);

    function deletePrefix(name, prefix) {
        let removed = 0;
        const map = store(name);
        for (const key of [...map.keys()]) {
            if (String(key).startsWith(prefix)) {
                map.delete(key);
                removed += 1;
            }
        }
        return removed;
    }

    return {
        kind: "memory",
        backing: ref,
        async init() {},
        async close() {},
        async getMeta(worldId) { return cloneValue(store("meta").get(worldId)); },
        async listMetas() { return [...store("meta").values()].map(cloneValue); },
        async getJournal(worldId) { return cloneValue(store("journal").get(worldId)); },
        async listJournals() { return [...store("journal").values()].map(cloneValue); },
        async stageWrite(worldId, revision, journal, records) {
            store("journal").set(worldId, cloneValue(journal));
            for (const record of records || []) {
                store("staging").set(stagedStorageKey(worldId, revision, record.key), cloneValue(record));
            }
        },
        async rollbackStaged(worldId, revision) {
            store("journal").delete(worldId);
            deletePrefix("staging", stagedPrefix(worldId, revision));
        },
        async commitStaged(worldId, revision, meta) {
            const staging = store("staging");
            const chunks = store("chunks");
            for (const [storageKey, record] of [...staging.entries()]) {
                if (!String(storageKey).startsWith(stagedPrefix(worldId, revision))) continue;
                chunks.set(chunkStorageKey(worldId, record.key), cloneValue(record));
            }
            store("meta").set(worldId, cloneValue(meta));
            store("journal").delete(worldId);
            deletePrefix("staging", stagedPrefix(worldId, revision));
            const keep = new Set((meta.chunkKeys || []).map(key => chunkStorageKey(worldId, key)));
            for (const key of [...chunks.keys()]) {
                if (String(key).startsWith(worldPrefix(worldId)) && !keep.has(String(key))) chunks.delete(key);
            }
        },
        async getRecords(worldId, keys) {
            const chunks = store("chunks");
            const result = new Map();
            for (const key of keys || []) {
                const stored = chunks.get(chunkStorageKey(worldId, key));
                if (stored !== undefined) result.set(key, cloneValue(stored));
            }
            return result;
        },
        async getAllChunkKeys(worldId) {
            const keys = [];
            const prefix = worldPrefix(worldId);
            for (const key of store("chunks").keys()) {
                if (String(key).startsWith(prefix)) keys.push(String(key).slice(prefix.length));
            }
            return keys;
        },
        async putMeta(worldId, meta) { store("meta").set(worldId, cloneValue(meta)); },
        async deleteChunks(worldId, keys) {
            for (const key of keys || []) store("chunks").delete(chunkStorageKey(worldId, key));
        },
        async deleteWorld(worldId) {
            store("meta").delete(worldId);
            store("journal").delete(worldId);
            deletePrefix("chunks", worldPrefix(worldId));
            deletePrefix("staging", worldPrefix(worldId));
        },
        async pruneOrphans(worldId) {
            const meta = store("meta").get(worldId);
            const keepChunks = new Set((meta?.chunkKeys || []).map(key => chunkStorageKey(worldId, key)));
            let chunksPruned = 0;
            const prefix = worldPrefix(worldId);
            for (const key of [...store("chunks").keys()]) {
                if (String(key).startsWith(prefix) && !keepChunks.has(String(key))) {
                    store("chunks").delete(key);
                    chunksPruned += 1;
                }
            }
            const journalRevisions = new Set();
            for (const journal of store("journal").values()) {
                if (journal?.worldId === worldId) journalRevisions.add(stagedPrefix(worldId, journal.revision));
            }
            let stagedPruned = 0;
            for (const key of [...store("staging").keys()]) {
                const text = String(key);
                if (!text.startsWith(prefix)) continue;
                let keep = false;
                for (const revisionPrefix of journalRevisions) {
                    if (text.startsWith(revisionPrefix)) { keep = true; break; }
                }
                if (!keep) {
                    store("staging").delete(key);
                    stagedPruned += 1;
                }
            }
            return { chunks: chunksPruned, staged: stagedPruned };
        },
        async estimate() {
            let bytes = 0;
            for (const name of CHUNK_STORES) {
                for (const [key, value] of store(name).entries()) {
                    bytes += String(key).length + JSON.stringify(value).length;
                }
            }
            return { usage: bytes, quota: null };
        },
        async stats() {
            const counts = {};
            for (const name of CHUNK_STORES) counts[name] = store(name).size;
            return counts;
        }
    };
}

// ── IndexedDB driver ───────────────────────────────────────────

export function createIndexedDbChunkDriver({
    factory = globalThis.indexedDB, dbName = CHUNK_DB_NAME,
    navigatorRef = globalThis.navigator,
} = {}) {
    let dbPromise = null;
    let openedDb = null;

    function openDb() {
        if (!factory || typeof factory.open !== "function") {
            return Promise.reject(new Error("IndexedDB is not available."));
        }
        if (!dbPromise) {
            dbPromise = new Promise((resolve, reject) => {
                let request;
                try {
                    request = factory.open(dbName, CHUNK_DB_VERSION);
                } catch (error) {
                    reject(error);
                    return;
                }
                request.onupgradeneeded = () => {
                    const db = request.result;
                    for (const name of CHUNK_STORES) {
                        if (!db.objectStoreNames.contains(name)) db.createObjectStore(name);
                    }
                };
                request.onsuccess = () => {
                    const db = request.result;
                    openedDb = db;
                    db.onversionchange = () => { try { db.close(); } catch { /* already closed */ } };
                    resolve(db);
                };
                request.onerror = () => reject(request.error || new Error("IndexedDB open failed."));
                request.onblocked = () => reject(new Error("IndexedDB open was blocked."));
            });
            dbPromise.catch(() => { dbPromise = null; });
        }
        return dbPromise;
    }

    function run(storeNames, mode, work) {
        return openDb().then(db => new Promise((resolve, reject) => {
            let transaction;
            try {
                transaction = db.transaction(storeNames, mode);
            } catch (error) {
                reject(error);
                return;
            }
            let result;
            transaction.oncomplete = () => resolve(result);
            transaction.onerror = () => reject(transaction.error || new Error("Chunk transaction failed."));
            transaction.onabort = () => reject(transaction.error || new Error("Chunk transaction aborted."));
            try {
                work(transaction, value => { result = value; });
            } catch (error) {
                try { transaction.abort(); } catch { /* already aborted */ }
                reject(error);
            }
        }));
    }

    return {
        kind: "indexeddb",
        async init() { await openDb(); },
        async close() {
            if (!dbPromise) return;
            try { (await dbPromise).close(); } catch { /* already closed */ }
            dbPromise = null;
            openedDb = null;
        },
        // Unload fast path: starts one atomic transaction synchronously on the
        // already-open connection. pagehide cannot survive the several async
        // round trips of the staged write, but a transaction created inside
        // the event is handed to the browser before the document goes away.
        commitAllAtomic(worldId, records, buildMeta) {
            if (!openedDb) return null;
            let transaction;
            try {
                transaction = openedDb.transaction(CHUNK_STORES.slice(), "readwrite");
            } catch {
                return null;
            }
            return new Promise((resolve, reject) => {
                let committedMeta = null;
                transaction.oncomplete = () => resolve(committedMeta);
                transaction.onerror = () => reject(transaction.error || new Error("Chunk unload transaction failed."));
                transaction.onabort = () => reject(transaction.error || new Error("Chunk unload transaction aborted."));
                try {
                    const chunks = transaction.objectStore("chunks");
                    const metas = transaction.objectStore("meta");
                    const journals = transaction.objectStore("journal");
                    const staging = transaction.objectStore("staging");
                    const metaRequest = metas.get(worldId);
                    metaRequest.onsuccess = () => {
                        try {
                            const meta = buildMeta(metaRequest.result || null);
                            committedMeta = meta;
                            for (const record of records) {
                                chunks.put(record, chunkStorageKey(worldId, record.key));
                            }
                            metas.put(meta, worldId);
                            journals.delete(worldId);
                            const worldRange = IDBKeyRange.bound(worldPrefix(worldId), worldPrefix(worldId) + "\uffff");
                            staging.delete(worldRange);
                            const keep = new Set(records.map(record => chunkStorageKey(worldId, record.key)));
                            const keysRequest = chunks.openKeyCursor(worldRange);
                            keysRequest.onsuccess = () => {
                                const cursor = keysRequest.result;
                                if (!cursor) return;
                                if (!keep.has(String(cursor.primaryKey))) chunks.delete(cursor.primaryKey);
                                cursor.continue();
                            };
                        } catch (error) {
                            try { transaction.abort(); } catch { /* already aborted */ }
                            reject(error);
                        }
                    };
                    metaRequest.onerror = () => {
                        try { transaction.abort(); } catch { /* already aborted */ }
                    };
                } catch (error) {
                    try { transaction.abort(); } catch { /* already aborted */ }
                    reject(error);
                }
            });
        },
        getMeta(worldId) {
            return run(["meta"], "readonly", (tx, set) => {
                const request = tx.objectStore("meta").get(worldId);
                request.onsuccess = () => set(request.result);
            });
        },
        listMetas() {
            return run(["meta"], "readonly", (tx, set) => {
                const request = tx.objectStore("meta").getAll();
                request.onsuccess = () => set(request.result || []);
            });
        },
        getJournal(worldId) {
            return run(["journal"], "readonly", (tx, set) => {
                const request = tx.objectStore("journal").get(worldId);
                request.onsuccess = () => set(request.result);
            });
        },
        listJournals() {
            return run(["journal"], "readonly", (tx, set) => {
                const request = tx.objectStore("journal").getAll();
                request.onsuccess = () => set(request.result || []);
            });
        },
        stageWrite(worldId, revision, journal, records) {
            // One transaction: journal and every staged record become durable
            // together, or none of them do.
            return run(["journal", "staging"], "readwrite", tx => {
                tx.objectStore("journal").put(journal, worldId);
                const staging = tx.objectStore("staging");
                for (const record of records || []) {
                    staging.put(record, stagedStorageKey(worldId, revision, record.key));
                }
            });
        },
        rollbackStaged(worldId, revision) {
            return run(["journal", "staging"], "readwrite", tx => {
                tx.objectStore("journal").delete(worldId);
                tx.objectStore("staging").delete(IDBKeyRange.bound(
                    stagedPrefix(worldId, revision), stagedPrefix(worldId, revision) + "\uffff"));
            });
        },
        commitStaged(worldId, revision, meta) {
            // One transaction: copy staged records over the committed chunks,
            // write the commit marker, drop the journal, clear staging and
            // delete chunks no longer referenced by the marker.
            return run(["staging", "chunks", "meta", "journal"], "readwrite", tx => {
                const staging = tx.objectStore("staging");
                const chunks = tx.objectStore("chunks");
                const metas = tx.objectStore("meta");
                const journals = tx.objectStore("journal");
                const range = IDBKeyRange.bound(stagedPrefix(worldId, revision), stagedPrefix(worldId, revision) + "\uffff");
                const cursorRequest = staging.openCursor(range);
                cursorRequest.onsuccess = () => {
                    const cursor = cursorRequest.result;
                    if (cursor) {
                        chunks.put(cursor.value, chunkStorageKey(worldId, cursor.value.key));
                        cursor.continue();
                        return;
                    }
                    metas.put(meta, worldId);
                    journals.delete(worldId);
                    staging.delete(range);
                    const keep = new Set((meta.chunkKeys || []).map(key => chunkStorageKey(worldId, key)));
                    const chunkRange = IDBKeyRange.bound(worldPrefix(worldId), worldPrefix(worldId) + "\uffff");
                    const keysRequest = chunks.openKeyCursor(chunkRange);
                    keysRequest.onsuccess = () => {
                        const keyCursor = keysRequest.result;
                        if (!keyCursor) return;
                        if (!keep.has(String(keyCursor.primaryKey))) chunks.delete(keyCursor.primaryKey);
                        keyCursor.continue();
                    };
                };
            });
        },
        getRecords(worldId, keys) {
            return run(["chunks"], "readonly", (tx, set) => {
                const chunks = tx.objectStore("chunks");
                const result = new Map();
                set(result);
                for (const key of keys || []) {
                    const request = chunks.get(chunkStorageKey(worldId, key));
                    request.onsuccess = () => {
                        if (request.result !== undefined) result.set(key, request.result);
                    };
                }
            });
        },
        getAllChunkKeys(worldId) {
            return run(["chunks"], "readonly", (tx, set) => {
                const prefix = worldPrefix(worldId);
                const result = [];
                set(result);
                const range = IDBKeyRange.bound(prefix, prefix + "\uffff");
                const request = tx.objectStore("chunks").openKeyCursor(range);
                request.onsuccess = () => {
                    const cursor = request.result;
                    if (!cursor) return;
                    result.push(String(cursor.primaryKey).slice(prefix.length));
                    cursor.continue();
                };
            }) ;
        },
        putMeta(worldId, meta) {
            return run(["meta"], "readwrite", tx => { tx.objectStore("meta").put(meta, worldId); });
        },
        deleteChunks(worldId, keys) {
            return run(["chunks"], "readwrite", tx => {
                const chunks = tx.objectStore("chunks");
                for (const key of keys || []) chunks.delete(chunkStorageKey(worldId, key));
            });
        },
        deleteWorld(worldId) {
            return run(CHUNK_STORES.slice(), "readwrite", tx => {
                tx.objectStore("meta").delete(worldId);
                tx.objectStore("journal").delete(worldId);
                const range = IDBKeyRange.bound(worldPrefix(worldId), worldPrefix(worldId) + "\uffff");
                tx.objectStore("chunks").delete(range);
                tx.objectStore("staging").delete(range);
            });
        },
        async pruneOrphans(worldId) {
            const [meta, journals] = await Promise.all([this.getMeta(worldId), this.listJournals()]);
            const keep = new Set((meta?.chunkKeys || []).map(key => chunkStorageKey(worldId, key)));
            const keepRevisions = new Set(journals.filter(entry => entry?.worldId === worldId)
                .map(entry => String(entry.revision)));
            const prefix = worldPrefix(worldId);
            return run(["chunks", "staging"], "readwrite", (tx, set) => {
                let chunksPruned = 0, stagedPruned = 0;
                const result = { chunks: 0, staged: 0 };
                set(result);
                const range = IDBKeyRange.bound(prefix, prefix + "\uffff");
                const chunkRequest = tx.objectStore("chunks").openKeyCursor(range);
                chunkRequest.onsuccess = () => {
                    const cursor = chunkRequest.result;
                    if (!cursor) return;
                    if (!keep.has(String(cursor.primaryKey))) {
                        tx.objectStore("chunks").delete(cursor.primaryKey);
                        chunksPruned += 1;
                    }
                    cursor.continue();
                };
                const stagedRequest = tx.objectStore("staging").openKeyCursor(range);
                stagedRequest.onsuccess = () => {
                    const cursor = stagedRequest.result;
                    if (!cursor) {
                        result.chunks = chunksPruned;
                        result.staged = stagedPruned;
                        return;
                    }
                    const rest = String(cursor.primaryKey).slice(prefix.length);
                    const revision = rest.slice(0, rest.indexOf("|"));
                    if (!keepRevisions.has(revision)) {
                        tx.objectStore("staging").delete(cursor.primaryKey);
                        stagedPruned += 1;
                    }
                    cursor.continue();
                };
            });
        },
        async estimate() {
            try {
                if (navigatorRef?.storage?.estimate) {
                    const estimate = await navigatorRef.storage.estimate();
                    const usage = Number(estimate?.usage);
                    const quota = Number(estimate?.quota);
                    if (Number.isFinite(usage)) {
                        return { usage, quota: Number.isFinite(quota) && quota > 0 ? quota : null };
                    }
                }
            } catch { /* monitoring must never fail a save */ }
            return { usage: null, quota: null };
        },
        async stats() {
            return run(CHUNK_STORES.slice(), "readonly", (tx, set) => {
                const result = {};
                let pending = CHUNK_STORES.length;
                set(result);
                for (const name of CHUNK_STORES) {
                    const request = tx.objectStore(name).count();
                    request.onsuccess = () => {
                        result[name] = request.result;
                        pending -= 1;
                    };
                }
                if (pending === 0) return;
            });
        }
    };
}

// ── persistence service over any driver ────────────────────────

export function createChunkPersistence({
    driver, now = () => Date.now(),
} = {}) {
    if (!driver) throw new Error("createChunkPersistence needs a driver.");
    const stats = {
        writesRequested: 0, writesCommitted: 0, writesSkipped: 0, writesFailed: 0,
        recordsWritten: 0, recordsReused: 0, chunksPruned: 0, corruptQuarantined: 0,
        recoveriesRolledBack: 0, recoveriesCompleted: 0, quotaFailures: 0,
        duplicatesDropped: 0, worldsDeleted: 0,
    };
    let writeChain = Promise.resolve();
    let tokenCounter = 0;
    let saveSequence = 0;
    let urgentFloor = 0;
    let activeWorldId = null;
    let lastPersist = null;
    let lastRestore = null;

    function enqueue(work) {
        const run = writeChain.then(work, work);
        writeChain = run.then(() => undefined, () => undefined);
        return run;
    }

    async function recoverWorldInternal(worldId) {
        const reports = [];
        const journals = worldId
            ? [await driver.getJournal(worldId)].filter(Boolean)
            : await driver.listJournals();
        for (const journal of journals) {
            if (!journal || typeof journal.worldId !== "string") continue;
            const meta = await driver.getMeta(journal.worldId);
            if (meta && meta.commitToken === journal.commitToken) {
                await driver.rollbackStaged(journal.worldId, journal.revision);
                stats.recoveriesCompleted += 1;
                reports.push({ worldId: journal.worldId, action: "completed", revision: journal.revision });
            } else {
                await driver.rollbackStaged(journal.worldId, journal.revision);
                stats.recoveriesRolledBack += 1;
                reports.push({ worldId: journal.worldId, action: "rolled-back", revision: journal.revision });
            }
        }
        return reports;
    }

    async function pruneSupersededInternal(profileId, keepWorldId) {
        if (!profileId) return [];
        const removed = [];
        const metas = await driver.listMetas();
        for (const meta of metas) {
            if (!meta || meta.worldId === keepWorldId || meta.profileId !== profileId) continue;
            await driver.deleteWorld(meta.worldId);
            stats.worldsDeleted += 1;
            removed.push(meta.worldId);
            if (activeWorldId === meta.worldId) activeWorldId = null;
        }
        return removed;
    }

    async function persistNow(snapshot, { profileId = null, savedAt, seq = 0 }) {
        stats.writesRequested += 1;
        let built;
        try {
            built = buildWorldChunkRecords(snapshot, { savedAt });
        } catch (error) {
            stats.writesFailed += 1;
            return {
                ok: false, code: error?.code || "CHUNK_BUILD_FAILED",
                error: String(error?.message || error),
            };
        }
        return persistBuiltNow(built, { profileId, savedAt, seq });
    }

    async function persistBuiltNow(built, { profileId = null, savedAt, seq = 0 }) {
        const envelope = built.envelope;
        const worldId = envelope.worldId;
        const indexHash = indexHashOf(envelope);
        if (seq && seq < urgentFloor) {
            return {
                ok: true, skipped: true, superseded: true, worldId, revision: null,
                written: 0, reused: built.records.length, total: built.records.length,
                duplicates: built.duplicates, indexHash,
            };
        }
        await driver.init?.();
        await recoverWorldInternal(worldId);

        let meta = await driver.getMeta(worldId);
        if (meta && meta.indexHash === indexHash && Number(meta.count) === built.records.length) {
            // Duplicate-write guard: skip only when the committed chunk table
            // really holds every key the marker promises. A lost record makes
            // the next save repair that chunk instead of skipping the write.
            const storedKeys = new Set(await driver.getAllChunkKeys(worldId));
            const complete = storedKeys.size === meta.chunkKeys.length
                && meta.chunkKeys.every(key => storedKeys.has(key));
            if (complete) {
                const owner = profileId || meta.profileId || null;
                if (owner !== (meta.profileId || null)) {
                    meta = { ...meta, profileId: owner };
                    await driver.putMeta(worldId, meta);
                }
                stats.writesSkipped += 1;
                lastPersist = { ok: true, skipped: true, worldId, revision: meta.revision, written: 0, reused: built.records.length, total: built.records.length, duplicates: built.duplicates, at: savedAt };
                return {
                    ok: true, skipped: true, worldId, revision: meta.revision,
                    written: 0, reused: built.records.length, total: built.records.length,
                    duplicates: built.duplicates,
                };
            }
        }

        const priorKeys = built.records.map(record => record.key);
        const previous = meta ? await driver.getRecords(worldId, priorKeys) : new Map();
        const baseRevision = Math.max(0, Math.floor(Number(envelope.revision) || 0));
        const revision = meta ? Math.max(meta.revision + 1, baseRevision) : Math.max(1, baseRevision);
        const staged = [];
        const invalid = [];
        const validKeys = [];
        let reused = 0;
        for (const record of built.records) {
            const check = validateChunkRecord(record, { worldId });
            if (!check.ok) {
                invalid.push({ key: record.key, code: check.code });
                continue;
            }
            validKeys.push(record.key);
            const prior = previous.get(record.key);
            if (prior && prior.recordVersion === record.recordVersion
                && prior.worldId === record.worldId && prior.checksum === record.checksum
                && prior.deltaHash === record.deltaHash) {
                reused += 1;
                continue;
            }
            staged.push({ ...record, savedAt, revision });
        }
        if (built.duplicates) stats.duplicatesDropped += built.duplicates;

        tokenCounter += 1;
        const commitToken = "c" + revision + "-" + tokenCounter + "-" + Math.floor(savedAt).toString(36);
        const quarantined = Array.isArray(meta?.quarantined)
            ? meta.quarantined.slice(-CHUNK_QUARANTINE_LIMIT) : [];
        const nextMeta = {
            worldId,
            envelopeVersion: envelope.version,
            profileId: profileId || meta?.profileId || null,
            commitToken,
            revision,
            savedAt,
            indexHash,
            chunkKeys: validKeys,
            count: validKeys.length,
            generatorVersion: envelope.generatorVersion,
            terrainVersion: envelope.terrainVersion,
            quarantined,
            updatedAt: savedAt,
        };

        const attempt = async () => {
            const journal = {
                worldId, commitToken, revision,
                keys: staged.map(record => record.key),
                startedAt: savedAt, state: "staged",
            };
            await driver.stageWrite(worldId, revision, journal, staged);
            await driver.commitStaged(worldId, revision, nextMeta);
        };
        try {
            await attempt();
        } catch (error) {
            try { await driver.rollbackStaged(worldId, revision); } catch { /* keep the original error */ }
            if (!isQuotaError(error)) {
                stats.writesFailed += 1;
                lastPersist = { ok: false, worldId, code: "CHUNK_WRITE_FAILED", error: String(error?.message || error), at: savedAt };
                return { ok: false, worldId, code: "CHUNK_WRITE_FAILED", error: String(error?.message || error) };
            }
            stats.quotaFailures += 1;
            // Free space: remove superseded worlds of this profile and orphan
            // records, then retry the same revision once.
            await pruneSupersededInternal(nextMeta.profileId, worldId);
            try { await driver.pruneOrphans(worldId); } catch { /* best effort */ }
            try {
                await attempt();
            } catch (retryError) {
                try { await driver.rollbackStaged(worldId, revision); } catch { /* already clean */ }
                stats.writesFailed += 1;
                lastPersist = { ok: false, worldId, code: "QUOTA_EXCEEDED", error: String(retryError?.message || retryError), at: savedAt };
                return { ok: false, worldId, code: "QUOTA_EXCEEDED", error: String(retryError?.message || retryError) };
            }
        }
        stats.writesCommitted += 1;
        stats.recordsWritten += staged.length;
        stats.recordsReused += reused;
        activeWorldId = worldId;
        const removedWorlds = await pruneSupersededInternal(nextMeta.profileId, worldId);
        const result = {
            ok: true, skipped: false, worldId, revision,
            written: staged.length, reused, total: validKeys.length,
            duplicates: built.duplicates, invalid, removedWorlds,
            indexHash, saves: nextMeta.count,
        };
        lastPersist = { ...result, at: savedAt };
        return result;
    }

    async function hydrateNow(envelope) {
        await driver.init?.();
        const worldId = envelope.worldId;
        const reports = await recoverWorldInternal(worldId);
        const meta = await driver.getMeta(worldId);
        const indexHash = indexHashOf(envelope);
        const matchedCommit = Boolean(meta && meta.indexHash === indexHash);
        const staleCommit = Boolean(meta && !matchedCommit);

        const unique = [];
        const seen = new Set();
        const duplicates = [];
        for (const entry of Array.isArray(envelope.chunkIndex) ? envelope.chunkIndex : []) {
            const cx = Math.floor(Number(entry?.cx)), cy = Math.floor(Number(entry?.cy));
            const key = chunkId(cx, cy);
            if (!key) continue;
            if (seen.has(key)) {
                duplicates.push(key);
                continue;
            }
            seen.add(key);
            unique.push({ entry, key, cx, cy });
        }
        const stored = meta
            ? await driver.getRecords(worldId, unique.map(item => item.key))
            : new Map();
        const records = new Map();
        const missing = [];
        const corrupt = [];
        const stale = [];
        const staleGenerator = [];
        const unknownFields = new Set();
        const unknownDomains = new Set();
        const corruptKeys = [];

        for (const { entry, key, cx, cy } of unique) {
            const storedRecord = stored.get(key);
            if (storedRecord === undefined) {
                missing.push(key);
                continue;
            }
            const check = validateChunkRecord(storedRecord, {
                worldId, key, cx, cy, generatorVersion: envelope.generatorVersion,
            });
            if (!check.ok) {
                corrupt.push({ key, code: check.code, reason: check.reason });
                corruptKeys.push(key);
                continue;
            }
            if (check.record.deltaHash !== entry.deltaHash) {
                // The save index is newer or older than the stored record:
                // the save stays authoritative, the stale record is skipped.
                stale.push({ key, code: "INDEX_DELTA_MISMATCH" });
                continue;
            }
            if (check.staleGenerator) staleGenerator.push(key);
            for (const field of check.unknownFields) unknownFields.add(field);
            for (const domain of check.unknownDomains) unknownDomains.add(domain);
            const restored = { ...check.record };
            // Restore metadata is non-enumerable so it never changes the
            // record's content surface or its checksum.
            Object.defineProperties(restored, {
                generatorStatus: {
                    value: { stale: check.staleGenerator, baseGeneratorVersion: check.baseGeneratorVersion },
                    enumerable: false,
                },
                migrated: { value: check.migrated, enumerable: false },
            });
            records.set(key, restored);
        }

        if (corruptKeys.length) {
            await driver.deleteChunks(worldId, corruptKeys);
            if (meta) {
                const quarantined = [
                    ...(Array.isArray(meta.quarantined) ? meta.quarantined : []),
                    ...corrupt.map(row => ({ key: row.key, code: row.code, at: now() })),
                ].slice(-CHUNK_QUARANTINE_LIMIT);
                await driver.putMeta(worldId, { ...meta, quarantined });
            }
            stats.corruptQuarantined += corruptKeys.length;
        }

        const report = {
            ok: true, worldId, driver: driver.kind,
            revision: meta?.revision ?? null,
            matchedCommit, staleCommit,
            records, missing, corrupt, stale, staleGenerator,
            duplicates,
            unknownFields: [...unknownFields],
            unknownDomains: [...unknownDomains],
            quarantined: corruptKeys.length,
            indexChunks: unique.length,
            recovered: reports,
            dataVersion: CHUNK_DATA_VERSION,
            recordVersion: CHUNK_RECORD_VERSION,
            limit: CHUNK_INDEX_LIMIT,
        };
        lastRestore = {
            worldId, chunks: records.size, missing: missing.length,
            corrupt: corrupt.length, stale: stale.length,
            staleGenerator: staleGenerator.length, duplicates: duplicates.length,
            matchedCommit, at: now(),
        };
        return report;
    }

    return {
        driver,
        persistSnapshot(snapshot, options = {}) {
            const savedAt = Number.isFinite(Number(options.savedAt)) ? Number(options.savedAt) : now();
            if (!snapshot || typeof snapshot !== "object" || Array.isArray(snapshot)) {
                return Promise.resolve({ ok: false, code: "INVALID_SNAPSHOT", error: "A snapshot object is required." });
            }
            const seq = ++saveSequence;
            return enqueue(() => persistNow(snapshot, { profileId: options.profileId ?? null, savedAt, seq }));
        },
        // Persist records that were already built synchronously from the save
        // snapshot. The live simulation keeps mutating shared ledger objects
        // after a save is requested, so the bridge captures the built records
        // at call time; the queued IndexedDB work then writes exactly the
        // snapshot the player saved.
        persistBuilt(built, options = {}) {
            const savedAt = Number.isFinite(Number(options.savedAt)) ? Number(options.savedAt) : now();
            if (!built || typeof built !== "object" || !built.envelope || !Array.isArray(built.records)) {
                stats.writesRequested += 1;
                stats.writesFailed += 1;
                return Promise.resolve({ ok: false, code: "CHUNK_BUILD_FAILED", error: "A prepared chunk build is required." });
            }
            const seq = ++saveSequence;
            return enqueue(() => {
                stats.writesRequested += 1;
                return persistBuiltNow(built, { profileId: options.profileId ?? null, savedAt, seq });
            });
        },
        // Unload fast path used by pagehide/visibilitychange: starts one
        // atomic IndexedDB transaction synchronously on the open connection so
        // the final autosave commits before the document is gone. Returns null
        // when the driver cannot start synchronously (the caller then falls
        // back to the normal queued write).
        persistBuiltAtomic(built, options = {}) {
            if (!built || typeof built !== "object" || !built.envelope || !Array.isArray(built.records)) return null;
            if (driver.kind !== "indexeddb" || typeof driver.commitAllAtomic !== "function") return null;
            const savedAt = Number.isFinite(Number(options.savedAt)) ? Number(options.savedAt) : now();
            const envelope = built.envelope;
            const worldId = envelope.worldId;
            const indexHash = indexHashOf(envelope);
            const baseRevision = Math.max(0, Math.floor(Number(envelope.revision) || 0));
            const seq = ++saveSequence;
            let committedRevision = null;
            const started = driver.commitAllAtomic(worldId, built.records, existingMeta => {
                const revision = existingMeta ? Math.max(Number(existingMeta.revision || 0) + 1, baseRevision) : Math.max(1, baseRevision);
                committedRevision = revision;
                tokenCounter += 1;
                return {
                    worldId, envelopeVersion: envelope.version,
                    profileId: options.profileId ?? existingMeta?.profileId ?? null,
                    commitToken: "u" + revision + "-" + seq + "-" + tokenCounter + "-" + Math.floor(savedAt).toString(36),
                    revision, savedAt, indexHash,
                    chunkKeys: built.records.map(record => record.key),
                    count: built.records.length,
                    generatorVersion: envelope.generatorVersion,
                    terrainVersion: envelope.terrainVersion,
                    quarantined: Array.isArray(existingMeta?.quarantined) ? existingMeta.quarantined.slice(-CHUNK_QUARANTINE_LIMIT) : [],
                    updatedAt: savedAt,
                };
            });
            if (!started) return null;
            stats.writesRequested += 1;
            // Earlier queued work must not overwrite this final snapshot if it
            // reaches the database after the unload transaction committed.
            urgentFloor = seq;
            const tracked = started.then(meta => {
                stats.writesCommitted += 1;
                stats.recordsWritten += built.records.length;
                activeWorldId = worldId;
                const result = {
                    ok: true, skipped: false, urgent: true, worldId,
                    revision: meta?.revision ?? committedRevision, indexHash,
                    written: built.records.length, reused: 0, total: built.records.length,
                    duplicates: built.duplicates, invalid: [], removedWorlds: [], saves: meta?.count ?? built.records.length,
                };
                lastPersist = { ...result, at: savedAt };
                return result;
            }, error => {
                stats.writesFailed += 1;
                const result = { ok: false, code: "CHUNK_WRITE_FAILED", error: String(error?.message || error), urgent: true, worldId };
                lastPersist = { ...result, at: savedAt };
                return result;
            });
            writeChain = Promise.resolve(writeChain).then(() => tracked, () => tracked);
            return tracked;
        },
        hydrate(snapshotOrEnvelope, options = {}) {
            let envelope = null;
            if (snapshotOrEnvelope && typeof snapshotOrEnvelope === "object") {
                if (snapshotOrEnvelope.world && typeof snapshotOrEnvelope.world === "object") envelope = snapshotOrEnvelope.world;
                else if (typeof snapshotOrEnvelope.worldId === "string" && Array.isArray(snapshotOrEnvelope.chunkIndex)) envelope = snapshotOrEnvelope;
            }
            if (!envelope) {
                return Promise.resolve({
                    ok: true, worldId: null, driver: driver.kind, skipped: true,
                    records: new Map(), missing: [], corrupt: [], stale: [],
                    staleGenerator: [], duplicates: [], unknownFields: [],
                    unknownDomains: [], quarantined: 0, matchedCommit: false,
                    staleCommit: false, recovered: [],
                });
            }
            if (typeof envelope.worldId !== "string" || !envelope.worldId) {
                return Promise.resolve({ ok: false, code: "INVALID_WORLD_ENVELOPE", error: "World envelope has no world id." });
            }
            if (options.worldId && options.worldId !== envelope.worldId) {
                return Promise.resolve({ ok: false, code: "WORLD_MISMATCH", error: "World envelope belongs to another world." });
            }
            return enqueue(() => hydrateNow(envelope));
        },
        recoverIncomplete(worldId = null) {
            return enqueue(async () => {
                await driver.init?.();
                const journals = await recoverWorldInternal(worldId);
                return { ok: true, journals };
            });
        },
        pruneOrphans(worldId) {
            if (typeof worldId !== "string" || !worldId) {
                return Promise.resolve({ ok: false, code: "INVALID_WORLD_ID" });
            }
            return enqueue(async () => {
                await driver.init?.();
                const result = await driver.pruneOrphans(worldId);
                stats.chunksPruned += Number(result?.chunks) || 0;
                return { ok: true, worldId, ...result };
            });
        },
        discardWorld(worldId) {
            if (typeof worldId !== "string" || !worldId) {
                return Promise.resolve({ ok: false, code: "INVALID_WORLD_ID" });
            }
            return enqueue(async () => {
                await driver.init?.();
                await recoverWorldInternal(worldId);
                await driver.deleteWorld(worldId);
                stats.worldsDeleted += 1;
                if (activeWorldId === worldId) activeWorldId = null;
                return { ok: true, worldId };
            });
        },
        monitor() {
            return enqueue(async () => {
                await driver.init?.();
                const metas = await driver.listMetas();
                let estimate = { usage: null, quota: null };
                try { estimate = (await driver.estimate?.()) || estimate; } catch { /* monitoring is best effort */ }
                const usage = Number.isFinite(Number(estimate.usage)) ? Number(estimate.usage) : null;
                const quota = Number.isFinite(Number(estimate.quota)) && Number(estimate.quota) > 0 ? Number(estimate.quota) : null;
                const ratio = usage !== null && quota ? usage / quota : null;
                const level = ratio === null ? "unknown"
                    : ratio >= STORAGE_CRITICAL_RATIO ? "critical"
                        : ratio >= STORAGE_WARN_RATIO ? "warn" : "ok";
                return {
                    ok: true, driver: driver.kind,
                    worlds: metas.map(meta => ({
                        worldId: meta.worldId, profileId: meta.profileId ?? null,
                        revision: meta.revision, savedAt: meta.savedAt ?? null,
                        chunks: Number(meta.count) || (meta.chunkKeys?.length ?? 0),
                        quarantined: Array.isArray(meta.quarantined) ? meta.quarantined.length : 0,
                    })),
                    usage, quota, ratio, level,
                    stats: { ...stats },
                    activeWorldId,
                    lastPersist,
                    lastRestore,
                };
            });
        },
        flush() { return writeChain; },
        stats() { return { ...stats }; },
        get activeWorldId() { return activeWorldId; },
        get lastPersist() { return lastPersist; },
        get lastRestore() { return lastRestore; },
    };
}

// ── default browser singleton with IndexedDB fallback ──────────

let defaultPersistence = null;
let defaultPersistencePromise = null;

export function resetChunkPersistenceForTests() {
    defaultPersistence = null;
    defaultPersistencePromise = null;
    lastRestoreSnapshot = null;
    dirtyChunks.clear();
    chunkAutosaveHandler = null;
    if (chunkAutosaveTimer) {
        clearTimeout(chunkAutosaveTimer);
        chunkAutosaveTimer = null;
    }
}

export async function getChunkPersistence() {
    if (defaultPersistence) return defaultPersistence;
    if (!defaultPersistencePromise) {
        defaultPersistencePromise = (async () => {
            let driver = null;
            if (typeof indexedDB !== "undefined") {
                try {
                    const idb = createIndexedDbChunkDriver({ factory: indexedDB });
                    await idb.init();
                    driver = idb;
                } catch {
                    driver = null;
                }
            }
            if (!driver) driver = createMemoryChunkDriver();
            defaultPersistence = createChunkPersistence({ driver });
            return defaultPersistence;
        })();
    }
    return defaultPersistencePromise;
}

let lastRestoreSnapshot = null;
let lastPersistSnapshot = null;

function summarizeRestore(report) {
    if (!report || !report.ok) return report;
    return {
        ok: true, worldId: report.worldId, driver: report.driver,
        chunks: report.indexChunks, restored: report.records?.size ?? 0,
        missing: report.missing?.length ?? 0, corrupt: report.corrupt?.length ?? 0,
        stale: report.stale?.length ?? 0, staleGenerator: report.staleGenerator?.length ?? 0,
        duplicates: report.duplicates?.length ?? 0, matchedCommit: report.matchedCommit === true,
    };
}

// Runtime bridge: persist the chunk records that belong to a saved snapshot.
// Never throws; a chunk-store failure must not break the realm save.
export async function persistWorldChunks(snapshot, { profileId = null, savedAt, urgent = false } = {}) {
    try {
        // Capture the compact chunk records synchronously, before the first
        // await. Autosave and pagehide saves run while the simulation keeps
        // advancing, and the live ledgers share nested objects with the save
        // snapshot; building later in the async queue would mix a newer realm
        // state with the envelope stamped on the save the player stored.
        const stamp = Number.isFinite(Number(savedAt)) ? Number(savedAt) : Date.now();
        const built = buildWorldChunkRecords(snapshot, { savedAt: stamp });
        if (urgent && defaultPersistence) {
            const atomic = defaultPersistence.persistBuiltAtomic(built, { profileId, savedAt: stamp });
            if (atomic) {
                const result = await atomic;
                lastPersistSnapshot = result;
                return result;
            }
        }
        const persistence = await getChunkPersistence();
        const result = await persistence.persistBuilt(built, { profileId, savedAt: stamp });
        lastPersistSnapshot = result;
        return result;
    } catch (error) {
        const result = { ok: false, code: "CHUNK_PERSISTENCE_FAILED", error: String(error?.message || error) };
        lastPersistSnapshot = result;
        return result;
    }
}

// Runtime bridge: validate stored chunks for a freshly loaded snapshot. The
// snapshot was already validated before restore; bad chunk records are
// quarantined and never reject the realm.
export async function restoreWorldChunks(snapshot) {
    try {
        const persistence = await getChunkPersistence();
        const report = await persistence.hydrate(snapshot);
        lastRestoreSnapshot = report?.ok ? report : null;
        return report;
    } catch (error) {
        return {
            ok: false, code: "CHUNK_RESTORE_FAILED", error: String(error?.message || error),
            records: new Map(), missing: [], corrupt: [], stale: [],
            staleGenerator: [], duplicates: [], unknownFields: [], unknownDomains: [],
            quarantined: 0, matchedCommit: false, staleCommit: false, recovered: [],
        };
    }
}

// Boot reconciliation: the synchronous localStorage save is the authority. If
// a page was closed so quickly that the chunk mirror stayed behind (for
// example a pagehide save whose IndexedDB transaction was cut off by the
// browser), the next boot brings the chunk store up to that exact snapshot.
// The commit marker is compared first so a store that already matches is not
// read or rewritten, and a matched store with corrupt or missing records is
// left for the normal restore report and the next save, so faults stay
// observable instead of being silently rewritten before the player loads.
export async function reconcileWorldChunks(snapshot, { profileId = null } = {}) {
    try {
        const envelope = snapshot && snapshot.world;
        if (!envelope || typeof envelope.worldId !== "string" || typeof envelope.indexHash !== "string") return null;
        const persistence = await getChunkPersistence();
        await persistence.flush();
        const meta = await persistence.driver.getMeta(envelope.worldId);
        if (meta && meta.indexHash === envelope.indexHash) {
            return { ok: true, matchedCommit: true, reconciled: false, worldId: envelope.worldId };
        }
        const repaired = await persistWorldChunks(snapshot, { profileId });
        return { ok: repaired?.ok === true, matchedCommit: false, reconciled: repaired, worldId: envelope.worldId };
    } catch {
        return null;
    }
}

export async function flushChunkPersistence() {
    try {
        const persistence = await getChunkPersistence();
        await persistence.flush();
        return true;
    } catch {
        return false;
    }
}

export function getLastChunkRestore() {
    return lastRestoreSnapshot ? summarizeRestore(lastRestoreSnapshot) : null;
}

export function getLastChunkPersist() {
    return lastPersistSnapshot ? { ...lastPersistSnapshot } : null;
}

export function chunkPersistenceSnapshot() {
    return {
        driver: defaultPersistence?.driver?.kind ?? null,
        restored: lastRestoreSnapshot ? summarizeRestore(lastRestoreSnapshot) : null,
        persisted: lastPersistSnapshot ? { ...lastPersistSnapshot } : null,
        dirtyChunks: dirtyChunks.size,
    };
}

// ── unload notification and deferred batch save ────────────────

export const CHUNK_UNLOAD_SAVE_DEBOUNCE_MS = 3500;
let chunkAutosaveHandler = null;
let chunkAutosaveTimer = null;
let chunkUnloadTracking = true;
const dirtyChunks = new Set();

// A realm load replaces the streamer's chunks; those evictions are not changed
// chunks of the realm that is loading. The shell suspends tracking while it
// resets, restores and warms the new realm, then resumes it for real play.
export function suspendChunkUnloadTracking() {
    chunkUnloadTracking = false;
    dirtyChunks.clear();
    if (chunkAutosaveTimer) {
        clearTimeout(chunkAutosaveTimer);
        chunkAutosaveTimer = null;
    }
}

export function resumeChunkUnloadTracking() {
    chunkUnloadTracking = true;
}

export function setChunkAutosaveHandler(handler) {
    chunkAutosaveHandler = typeof handler === "function" ? handler : null;
    if (!chunkAutosaveHandler && chunkAutosaveTimer) {
        clearTimeout(chunkAutosaveTimer);
        chunkAutosaveTimer = null;
    }
}

function queueChunkSave(cx, cy, reason) {
    if (!chunkUnloadTracking) return false;
    const key = chunkId(Math.floor(Number(cx)), Math.floor(Number(cy)));
    if (!key) return false;
    if (dirtyChunks.size < 512) dirtyChunks.add(key);
    if (!chunkAutosaveHandler || chunkAutosaveTimer) return false;
    chunkAutosaveTimer = setTimeout(() => {
        chunkAutosaveTimer = null;
        const handler = chunkAutosaveHandler;
        if (!handler) return;
        const keys = takeDirtyChunkKeys();
        if (!keys.length) return;
        try { handler({ dirtyKeys: keys, reason }); }
        catch { /* autosave must never break the frame loop */ }
    }, CHUNK_UNLOAD_SAVE_DEBOUNCE_MS);
    if (chunkAutosaveTimer && typeof chunkAutosaveTimer.unref === "function") chunkAutosaveTimer.unref();
    return true;
}

// Called when the streamer unloads a chunk into its session-durable map. The
// chunk is remembered as dirty; one deferred autosave (registered by the
// application shell) persists the changed chunk set in a batch.
export function notifyChunkUnloaded(cx, cy) {
    return queueChunkSave(cx, cy, "chunk-unload");
}

// Called when a player edit changes persisted data inside a chunk that is
// still resident (for example a road built on the frontier). Eviction is not
// guaranteed: a chunk that never leaves the data cache had no unload batch
// save and the edit waited for the realm autosave or the page-exit save. The
// same debounced batch save now persists the change while the chunk is still
// resident.
export function notifyChunkChanged(cx, cy) {
    return queueChunkSave(cx, cy, "chunk-change");
}

// Tile-level convenience for map edits that work in world tile coordinates.
export function notifyTileChanged(tx, ty) {
    const x = Math.floor(Number(tx)), y = Math.floor(Number(ty));
    if (!Number.isFinite(x) || !Number.isFinite(y)) return false;
    return notifyChunkChanged(Math.floor(x / CHUNK_SIZE), Math.floor(y / CHUNK_SIZE));
}

export function takeDirtyChunkKeys() {
    const keys = [...dirtyChunks];
    dirtyChunks.clear();
    return keys;
}

export function dirtyChunkCount() {
    return dirtyChunks.size;
}

export { parseChunkId };
