// ═══════════════════════════════════════════════════════════════
//  CHUNK CACHE — bounded lifecycle records and session-durable payloads
//
//  Owns the durable LRU map and the bounded metadata table. Unloading always
//  writes the payload into the durable map before heavy arrays are released;
//  metadata pruning removes only old terminal records whose payload is already
//  durable (or that can be rebuilt deterministically). Active, pinned, queued
//  and in-flight chunks are never pruned.
// ═══════════════════════════════════════════════════════════════

import {
    CHUNK_STATE, RESIDENT_CHUNK_STATES, TERMINAL_CHUNK_STATES,
    createChunkCounters,
} from './chunk-lifecycle.js';

export function createChunkRecord(cx, cy, key, epoch) {
    return {
        key, cx, cy,
        state: CHUNK_STATE.NOT_GENERATED,
        previousState: null,
        epoch,
        priority: 0,
        reason: '',
        attempts: 0,
        error: null,
        retryAt: 0,
        data: null,
        summary: null,
        checksum: null,
        generatedAt: 0,
        loadedAt: 0,
        savedAt: 0,
        visualRequested: false,
        visualReady: false,
        visualTier: null,
        activeWanted: false,
        renderWanted: false,
        pinned: false,
        pinReasons: new Set(),
        lastRequestedFrame: -1,
        lastUsedFrame: -1,
        stateHistory: [],
    };
}

// Oldest usage leaves first. Importance is only a tie-break: a stale chunk
// with an old high priority must still unload before a freshly used chunk.
export function orderUnloadCandidates(records) {
    return records.sort((a, b) => (a.lastUsedFrame - b.lastUsedFrame)
        || (a.priority - b.priority)
        || String(a.key).localeCompare(String(b.key)));
}

export function createChunkCache(options = {}) {
    const records = new Map();
    const durable = new Map();
    let durableLimit = Math.max(1, Number(options.durableLimit) || 64);
    let recordLimit = Math.max(1, Number(options.recordLimit) || 176);
    let durableEvictions = 0;

    function setLimits(next = {}) {
        if (Number.isFinite(Number(next.durableLimit)) && Number(next.durableLimit) > 0) {
            durableLimit = Math.max(1, Number(next.durableLimit));
        }
        if (Number.isFinite(Number(next.recordLimit)) && Number(next.recordLimit) > 0) {
            recordLimit = Math.max(1, Number(next.recordLimit));
        }
    }

    function ensureRecord(cx, cy, key, epoch) {
        let record = records.get(key);
        if (record) return record;
        record = createChunkRecord(cx, cy, key, epoch);
        records.set(key, record);
        return record;
    }

    function saveDurable(key, saved) {
        if (durable.has(key)) durable.delete(key);
        durable.set(key, saved);
        const evicted = [];
        while (durable.size > durableLimit) {
            const oldestKey = durable.keys().next().value;
            durable.delete(oldestKey);
            evicted.push(oldestKey);
            durableEvictions += 1;
        }
        return evicted;
    }

    // Select chunks outside the protected set to unload in LRU order. The
    // caller persists each selected payload before releasing its arrays.
    function unloadCandidates({ protectedKeys, inFlight, localKey, limit = 0 }) {
        const candidates = [];
        for (const record of records.values()) {
            if (!RESIDENT_CHUNK_STATES.includes(record.state)) continue;
            if (protectedKeys.has(record.key) || inFlight.has(record.key) || localKey === record.key) continue;
            candidates.push(record);
        }
        orderUnloadCandidates(candidates);
        return candidates.slice(0, Math.max(0, limit));
    }

    // Bound metadata after unload/save. Only terminal records are removed and
    // never one that is pinned, active, queued, in flight or currently local.
    function pruneMetadata({ protectedKeys = new Set(), inFlight = new Map(), queued = new Set(), localKey = null, queue = [] } = {}) {
        if (records.size <= recordLimit) return 0;
        const queuedKeys = new Set(queue.map(item => item.key));
        const removable = [];
        for (const record of records.values()) {
            if (records.size - removable.length <= recordLimit) break;
            if (protectedKeys.has(record.key) || inFlight.has(record.key) || localKey === record.key
                || queued.has(record.key) || queuedKeys.has(record.key)) continue;
            if (!TERMINAL_CHUNK_STATES.includes(record.state)) continue;
            removable.push(record);
        }
        orderUnloadCandidates(removable);
        const excess = records.size - recordLimit;
        const remove = removable.slice(0, excess);
        for (const record of remove) records.delete(record.key);
        return remove.length;
    }

    function counts() {
        const stateCounts = createChunkCounters();
        for (const record of records.values()) {
            stateCounts[record.state] = (stateCounts[record.state] || 0) + 1;
        }
        return stateCounts;
    }

    return {
        records, durable,
        setLimits,
        ensureRecord,
        saveDurable,
        unloadCandidates,
        pruneMetadata,
        counts,
        get durableLimit() { return durableLimit; },
        get recordLimit() { return recordLimit; },
        get durableEvictions() { return durableEvictions; },
        clear() {
            records.clear();
            durable.clear();
            durableEvictions = 0;
        },
    };
}
