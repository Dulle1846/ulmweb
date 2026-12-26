// ═══════════════════════════════════════════════════════════════
//  CHUNK EXECUTION — worker/local builder, frame update and persistence hand-off
//
//  Planning, lifecycle vocabulary and the bounded cache live in their own
//  modules (chunk-planning.js, chunk-lifecycle.js, chunk-cache.js). This file
//  owns execution: worker pool, time-sliced local builder, frame update and
//  the persistence hand-off. The runtime singleton lives in chunk-streamer.js.
// ═══════════════════════════════════════════════════════════════

import { state } from '../core/state.js';
import { isLowEndPan } from '../presentation/weak-pan.js';
import { CHUNK_SIZE, chunkId, isChunkCoordinate } from './coordinates.js';
import {
    activeFrontierGeneratorVersion, sampleFrontier,
} from './frontier.js';
import { createChunkBuilder, advanceChunkBuilder } from './chunk-generation.js';
import {
    evictFrontierChunk, frontierChunkResident, frontierChunkExplored,
} from './chunk-store.js';
import {
    CHUNK_STATE, CHUNK_STATES, CHUNK_TRANSITIONS,
    assertChunkTransition, createChunkCounters,
} from './chunk-lifecycle.js';
import {
    detectDeviceProfile, playerWorldPosition, collectImportantPlaces,
    collectRetentionAnchors, chunkFullyInLegacy, chunkNeedsLegacyBlend,
    chunkKeyFor, finiteOr, inView, validPoint, buildDesiredPlan,
} from './chunk-planning.js';
import { createChunkCache } from './chunk-cache.js';

export {
    CHUNK_STATE, CHUNK_STATES, CHUNK_TRANSITIONS,
} from './chunk-lifecycle.js';
export {
    detectDeviceProfile, playerWorldPosition, collectImportantPlaces,
    collectRetentionAnchors, chunkFullyInLegacy, chunkNeedsLegacyBlend,
} from './chunk-planning.js';

export function plannerTimeMs() {
    return typeof performance !== 'undefined' && typeof performance.now === 'function' ? performance.now() : Date.now();
}

/**
 * Create an isolated streamer. The default runtime streamer is a singleton
 * created below; tests construct their own with an explicit context,
 * generator and device profile so no global game state is needed.
 */
export function createChunkStreamer(options = {}) {
    const now = typeof options.now === 'function' ? options.now : plannerTimeMs;
    const useWorker = options.useWorker !== false
        && (typeof options.workerFactory === 'function' || typeof Worker !== 'undefined');
    const maxAttempts = Math.max(1, Number(options.maxAttempts) || 3);
    let generationEpoch = 0;
    let context = null;
    let contextSignature = '';
    let profile = options.deviceProfile || detectDeviceProfile(options.env || {});
    const cache = createChunkCache({
        durableLimit: Number(profile.durableLimit) || 64,
        recordLimit: Number(profile.recordLimit) || 176,
    });
    const records = cache.records;
    const durable = cache.durable;
    const queue = [];
    const queued = new Set();
    const inFlight = new Map();
    const workers = [];
    let workersDisabled = !useWorker;
    let localJob = null;
    let pinnedKeys = new Set();
    let pinnedReasons = new Map();
    let prefetchPlan = [];
    let desiredActiveKeys = new Set();
    let sequence = 0;
    let lastUpdateFrame = -1;
    let lastPlanAt = -Infinity;
    let lastAnchorsAt = -Infinity;
    let anchorsCache = [];
    let velocity = { x: 0, y: 0 };
    let lastCenter = null;
    let lastCenterAt = 0;
    let jumps = 0;
    const counters = createChunkCounters();
    const transitions = [];
    const metrics = {
        updates: 0, requests: 0, generated: 0, generationFailures: 0,
        recoveries: 0, unloaded: 0, durableWrites: 0, durableHits: 0,
        prefetchedVisual: 0, jobsDispatched: 0, queueDrops: 0,
        transitions: 0, anchorPins: 0, evictions: 0,
        durableEvictions: 0, recordsPruned: 0,
    };

    function resolveRuntimeContext() {
        return {
            seed: Number(state.worldSeed) || 1,
            worldOptions: state.worldOptions || {},
            sea: Number(state.seaLevel) || 0.33,
            worldW: Number(state.worldW) || 176,
            worldH: Number(state.worldH) || 176,
            generatorVersion: activeFrontierGeneratorVersion(),
        };
    }

    function signatureOf(next) {
        const o = next.worldOptions || {};
        return [
            next.seed, next.sea, next.worldW, next.worldH, next.generatorVersion,
            o.climate, o.shape, o.landmass, o.ruggedness, o.forests, o.water,
            o.fertility, o.resources, o.mountains, o.rivers, o.lakes,
            o.coastline, o.snow, o.wetlands, o.aridity,
        ].join('|');
    }

    function terminateWorkers() {
        while (workers.length) {
            const entry = workers.pop();
            try { entry.worker.terminate?.(); } catch { /* already gone */ }
        }
    }

    function reset(nextContext = null) {
        terminateWorkers();
        localJob = null;
        cache.clear();
        queue.length = 0;
        queued.clear();
        inFlight.clear();
        pinnedKeys = new Set();
        pinnedReasons = new Map();
        prefetchPlan = [];
        desiredActiveKeys = new Set();
        lastCenter = null;
        lastCenterAt = 0;
        velocity = { x: 0, y: 0 };
        generationEpoch += 1;
        for (const key of CHUNK_STATES) counters[key] = 0;
        cache.setLimits({ durableLimit: Number(profile.durableLimit) || 64, recordLimit: Number(profile.recordLimit) || 176 });
        transitions.length = 0;
        context = nextContext || resolveRuntimeContext();
        contextSignature = signatureOf(context);
        workersDisabled = !useWorker;
        if (Array.isArray(options.anchors)) anchorsCache = options.anchors.slice();
    }

    function ensureContext() {
        const next = options.context || resolveRuntimeContext();
        const signature = signatureOf(next);
        if (!context || signature !== contextSignature) {
            reset(next);
        }
        return context;
    }

    function ensureRecord(cx, cy, key) {
        return cache.ensureRecord(cx, cy, key, generationEpoch);
    }

    function transition(record, next, reason = '') {
        if (!record || record.state === next) return record;
        const from = record.state;
        assertChunkTransition(from, next, record.key, reason);
        record.previousState = from;
        record.state = next;
        record.reason = reason;
        counters[next] = (counters[next] || 0) + 1;
        metrics.transitions += 1;
        record.stateHistory.push({ from, to: next, reason, at: now() });
        if (record.stateHistory.length > 24) record.stateHistory.shift();
        transitions.push({ key: record.key, from, to: next, reason, at: now() });
        if (transitions.length > 512) transitions.splice(0, transitions.length - 512);
        return record;
    }

    function recordChunkSummary(record, chunk) {
        record.data = chunk;
        record.summary = chunk?.summary ? JSON.parse(JSON.stringify(chunk.summary)) : null;
        record.checksum = chunk?.checksum ?? null;
        record.generatedAt = now();
    }

    function saveToDurable(record, reason) {
        if (!record) return;
        if (record.state !== CHUNK_STATE.UNLOADING) {
            if ((CHUNK_TRANSITIONS[record.state] || []).includes(CHUNK_STATE.UNLOADING)) {
                transition(record, CHUNK_STATE.UNLOADING, reason);
            }
        }
        const saved = {
            chunk: record.data || null,
            summary: record.summary || record.data?.summary || null,
            checksum: record.checksum ?? record.data?.checksum ?? null,
            savedAt: now(),
            lastUsedFrame: record.lastUsedFrame,
            epoch: record.epoch,
        };
        // Persist first, then release the heavy arrays. The cache keeps the
        // durable envelope bounded by LRU; dropped payloads stay deterministic
        // and can be regenerated if the player returns after a very long trip.
        const evictedPayloads = cache.saveDurable(record.key, saved);
        if (evictedPayloads.length) metrics.durableEvictions += evictedPayloads.length;
        record.savedAt = saved.savedAt;
        if (record.state === CHUNK_STATE.UNLOADING) transition(record, CHUNK_STATE.SAVED, reason);
        if (record.state === CHUNK_STATE.SAVED) transition(record, CHUNK_STATE.DURABLE, reason);
        // The durable map now owns the heavy generated arrays; the lifecycle
        // record keeps only the compact metadata until the chunk is needed again.
        record.data = null;
        metrics.durableWrites += 1;
        metrics.unloaded += 1;
    }

    function dropFromQueue(key) {
        if (!queued.has(key)) return;
        queued.delete(key);
        for (let i = queue.length - 1; i >= 0; i--) {
            if (queue[i].key === key) queue.splice(i, 1);
        }
    }

    function completeLoad(record, reason) {
        if (!record) return;
        if (record.state === CHUNK_STATE.GENERATED) transition(record, CHUNK_STATE.LOADING, reason);
        else if ((record.state === CHUNK_STATE.LOADED
            || record.state === CHUNK_STATE.ACTIVE_SIMULATED
            || record.state === CHUNK_STATE.PARTIAL_SIMULATED)
            && record.state !== CHUNK_STATE.LOADING) {
            // Already loaded: only the active/partial simulation mode changes.
            const active = desiredActiveKeys.has(record.key) || record.activeWanted === true;
            const target = active ? CHUNK_STATE.ACTIVE_SIMULATED : CHUNK_STATE.PARTIAL_SIMULATED;
            if (record.state !== target) transition(record, target, reason);
            return;
        }
        if (record.state === CHUNK_STATE.LOADING) {
            transition(record, CHUNK_STATE.LOADED, reason);
            record.loadedAt = now();
            const active = desiredActiveKeys.has(record.key) || record.activeWanted === true;
            transition(record, active ? CHUNK_STATE.ACTIVE_SIMULATED : CHUNK_STATE.PARTIAL_SIMULATED, reason);
        }
    }

    function visualResidentReady(key) {
        if (typeof options.visualResolver === 'function') return Boolean(options.visualResolver(key));
        return frontierChunkResident(key)?.complete === true;
    }

    function finishGeneration(record, chunk) {
        if (!record || record.epoch !== generationEpoch) return;
        inFlight.delete(record.key);
        queued.delete(record.key);
        if (record.state !== CHUNK_STATE.GENERATING) return;
        recordChunkSummary(record, chunk);
        record.attempts = 0;
        record.error = null;
        metrics.generated += 1;
        transition(record, CHUNK_STATE.GENERATED, 'generated');
        if (!record.visualReady && record.renderWanted && visualResidentReady(record.key)) {
            record.visualReady = true;
        }
        if (record.visualReady || !record.renderWanted) {
            completeLoad(record, record.visualReady ? 'data-and-render-ready' : 'data-ready');
        } else {
            transition(record, CHUNK_STATE.LOADING, 'render-requested');
        }
    }

    function failGeneration(record, error) {
        if (!record || record.epoch !== generationEpoch) return;
        inFlight.delete(record.key);
        queued.delete(record.key);
        record.attempts += 1;
        record.error = String(error?.message || error || 'chunk generation failed');
        record.retryAt = now() + Math.min(4000, 120 * 2 ** (record.attempts - 1));
        metrics.generationFailures += 1;
        if ((CHUNK_TRANSITIONS[record.state] || []).includes(CHUNK_STATE.FAILED_RECOVERABLE)) {
            transition(record, CHUNK_STATE.FAILED_RECOVERABLE, record.error);
        }
        if (record.attempts < maxAttempts) {
            // Stay recoverable; update() requeues after retryAt.
            if (record.state === CHUNK_STATE.FAILED_RECOVERABLE) metrics.recoveries += 1;
        }
    }

    function enqueue(record, priority, reason) {
        if (!record) return;
        record.priority = Number(priority) || 0;
        record.reason = reason || record.reason;
        if (record.state === CHUNK_STATE.FAILED_RECOVERABLE) {
            if (now() < record.retryAt || record.attempts >= maxAttempts) return;
            transition(record, CHUNK_STATE.QUEUED, 'retry');
        } else if (record.state === CHUNK_STATE.NOT_GENERATED || record.state === CHUNK_STATE.SAVED) {
            transition(record, CHUNK_STATE.QUEUED, reason);
        } else if (record.state === CHUNK_STATE.DURABLE && !durable.has(record.key)) {
            transition(record, CHUNK_STATE.QUEUED, reason);
        } else if (record.state !== CHUNK_STATE.QUEUED) {
            return;
        }
        if (queued.has(record.key) || inFlight.has(record.key) || localJob?.record?.key === record.key) return;
        // Backpressure: a full queue defers this request to a later update
        // instead of dropping already queued work. The record returns to
        // NOT_GENERATED so the next planner pass requests it again. No queued
        // job is discarded at this cap; queueDrops stays 0.
        if (queue.length >= (Number(profile.maxQueue) || 24)) {
            if (record.state === CHUNK_STATE.QUEUED) {
                transition(record, CHUNK_STATE.NOT_GENERATED, 'queue-backpressure');
            }
            return;
        }
        queued.add(record.key);
        queue.push({ key: record.key, priority: record.priority, seq: sequence++ });
        while (queue.length > profile.maxQueue) {
            // Drop the lowest-priority queued request, never the active job.
            let dropIndex = -1, dropPriority = Infinity, dropSeq = Infinity;
            for (let i = 0; i < queue.length; i++) {
                const item = queue[i];
                if (inFlight.has(item.key)) continue;
                if (item.priority < dropPriority || (item.priority === dropPriority && item.seq < dropSeq)) {
                    dropPriority = item.priority; dropSeq = item.seq; dropIndex = i;
                }
            }
            if (dropIndex < 0) break;
            const [dropped] = queue.splice(dropIndex, 1);
            queued.delete(dropped.key);
            const droppedRecord = records.get(dropped.key);
            if (droppedRecord && droppedRecord.state === CHUNK_STATE.QUEUED) {
                transition(droppedRecord, CHUNK_STATE.NOT_GENERATED, 'queue-full');
            }
            metrics.queueDrops += 1;
        }
    }

    function nextQueuedJob(requiresLegacy = null) {
        let bestIndex = -1, bestPriority = -Infinity, bestSeq = Infinity;
        for (let i = 0; i < queue.length; i++) {
            const item = queue[i];
            const record = records.get(item.key);
            if (!record || record.state !== CHUNK_STATE.QUEUED) continue;
            if (inFlight.has(item.key) || localJob?.record?.key === item.key) continue;
            if (requiresLegacy !== null) {
                const legacy = chunkNeedsLegacyBlend(record.cx, record.cy, context.worldW, context.worldH);
                if (legacy !== requiresLegacy) continue;
            }
            if (item.priority > bestPriority || (item.priority === bestPriority && item.seq < bestSeq)) {
                bestIndex = i; bestPriority = item.priority; bestSeq = item.seq;
            }
        }
        if (bestIndex < 0) return null;
        return queue[bestIndex];
    }

    function removeQueuedItem(key) {
        queued.delete(key);
        const index = queue.findIndex(item => item.key === key);
        if (index >= 0) queue.splice(index, 1);
    }

    function createWorkerPool() {
        if (workers.length || workersDisabled) return;
        let count = Math.max(1, Number(profile.workerCount) || 1);
        for (let i = 0; i < count; i++) {
            // A failed init disables the pool; never add another worker after it.
            if (workersDisabled) break;
            let worker;
            try {
                if (typeof options.workerFactory === 'function') {
                    worker = options.workerFactory(i);
                } else {
                    worker = new Worker(new URL('./chunk-worker.js', import.meta.url), { type: 'module' });
                }
            } catch (error) {
                // A failed construction disables the pool and leaves the loop;
                // the trailing terminateWorkers() retires every worker built
                // before the failure so no live worker stays behind.
                workersDisabled = true;
                break;
            }
            if (!worker) { workersDisabled = true; break; }
            const entry = { worker, ready: false, busy: false, job: null };
            entry.onMessage = event => handleWorkerMessage(entry, event.data || {});
            entry.onError = event => handleWorkerFailure(entry, event?.message || 'chunk worker failed');
            if (typeof worker.addEventListener === 'function') {
                worker.addEventListener('message', entry.onMessage);
                worker.addEventListener('error', entry.onError);
            } else {
                worker.onmessage = entry.onMessage;
                worker.onerror = entry.onError;
            }
            workers.push(entry);
            if (!options.workerCreatedAt) options.workerCreatedAt = now();
            try {
                worker.postMessage({
                    type: 'init', epoch: generationEpoch,
                    seed: context.seed, worldOptions: context.worldOptions,
                    sea: context.sea, worldW: context.worldW, worldH: context.worldH,
                    generatorVersion: context.generatorVersion,
                });
            } catch {
                handleWorkerFailure(entry, 'chunk worker init failed');
            }
        }
        // A failure during init disables the pool and retires every worker
        // created so far; keep the disabled flag so no live worker stays behind.
        if (workersDisabled) terminateWorkers();
    }

    function handleWorkerFailure(entry, message) {
        entry.busy = false;
        entry.job = null;
        // A dead worker falls back to the time-sliced local builder rather than
        // leaving progress markers stuck or blocking the camera. The whole
        // pool is torn down: a sibling worker would keep its thread busy while
        // workersDisabled is true, and its in-flight job could never finish.
        workersDisabled = true;
        terminateWorkers();
        // Every job still in flight belonged to a terminated worker, so all of
        // them fail into the recoverable state and retry on the local builder.
        // A reporting worker has already failed and removed its own job; on the
        // crash and init paths that job is still in the map.
        for (const [key, job] of [...inFlight.entries()]) {
            const record = records.get(key);
            inFlight.delete(key);
            if (record && record.state === CHUNK_STATE.GENERATING) failGeneration(record, message);
        }
    }

    function handleWorkerMessage(entry, message) {
        if (message.type === 'ready') {
            if (message.epoch === generationEpoch) entry.ready = true;
            return;
        }
        if (message.type !== 'result' && message.type !== 'error') return;
        const job = entry.job;
        entry.busy = false;
        entry.job = null;
        if (!job || job.id !== message.id) return;
        const record = records.get(job.key);
        if (!record || message.epoch !== generationEpoch || inFlight.get(job.key)?.id !== message.id) return;
        if (message.type === 'error') {
            failGeneration(record, message.message);
            // A worker that reports a failed chunk is retired through the same
            // failover path as a crash. Otherwise the retry budget keeps
            // cycling through the same broken worker and the chunk stays
            // failed forever instead of recovering on the local builder.
            handleWorkerFailure(entry, message.message);
            return;
        }
        finishGeneration(record, message.chunk);
    }

    function dispatchWorkers() {
        if (workersDisabled) return 0;
        if (!workers.length) createWorkerPool();
        if (workersDisabled || !workers.length) return 0;
        let dispatched = 0;
        for (const entry of workers) {
            if (!entry.ready || entry.busy) continue;
            const item = nextQueuedJob(false);
            if (!item) break;
            const record = records.get(item.key);
            if (!record || record.state !== CHUNK_STATE.QUEUED) continue;
            removeQueuedItem(item.key);
            transition(record, CHUNK_STATE.GENERATING, record.reason || 'worker');
            const job = { id: `${generationEpoch}:${item.key}:${sequence++}`, key: item.key, epoch: generationEpoch };
            inFlight.set(item.key, job);
            entry.busy = true;
            entry.job = job;
            metrics.jobsDispatched += 1;
            dispatched += 1;
            try {
                entry.worker.postMessage({
                    type: 'generate', id: job.id, epoch: job.epoch,
                    key: item.key, cx: record.cx, cy: record.cy,
                });
            } catch (error) {
                handleWorkerFailure(entry, error?.message || 'chunk worker post failed');
                break;
            }
        }
        return dispatched;
    }

    function finishLocalJob(record, chunk) {
        localJob = null;
        if (!record || record.epoch !== generationEpoch) return;
        if (record.state === CHUNK_STATE.UNLOADING || record.state === CHUNK_STATE.DURABLE) {
            // The camera left while the slice was running. Finish deterministically
            // into durable storage instead of leaving a half state.
            recordChunkSummary(record, chunk);
            saveToDurable(record, 'left-during-generation');
            return;
        }
        finishGeneration(record, chunk);
    }

    function pumpLocal(budgetMs, requiresLegacy = false) {
        const started = now();
        let sliceBudget = Number(budgetMs);
        if (!localJob) {
            const item = nextQueuedJob(requiresLegacy ? true : null);
            if (!item) return 0;
            const record = records.get(item.key);
            if (!record || record.state !== CHUNK_STATE.QUEUED) return 0;
            removeQueuedItem(item.key);
            transition(record, CHUNK_STATE.GENERATING, record.reason || 'local');
            if (typeof options.generate === 'function') {
                try {
                    const result = options.generate(record.cx, record.cy, context);
                    finishLocalJob(record, result);
                    return now() - started;
                } catch (error) {
                    failGeneration(record, error);
                    return now() - started;
                }
            }
            try {
                const builder = createChunkBuilder(record.cx, record.cy, {
                    sample: (x, y) => sampleFrontier(x, y, context.worldOptions, { ground: true }),
                    seed: context.seed,
                    options: context.worldOptions,
                    sea: context.sea,
                    generatorVersion: context.generatorVersion,
                });
                localJob = { record, builder };
            } catch (error) {
                failGeneration(record, error);
                return now() - started;
            }
        }
        if (localJob && localJob.record.epoch === generationEpoch) {
            try {
                const result = advanceChunkBuilder(localJob.builder, sliceBudget);
                if (result) finishLocalJob(localJob.record, result);
            } catch (error) {
                const record = localJob.record;
                localJob = null;
                failGeneration(record, error);
            }
        } else {
            localJob = null;
        }
        return now() - started;
    }

    function pump(budgetMs = profile.generationSliceMs) {
        let spent = 0;
        if (workers.length && !workers.some(worker => worker.ready)
            && options.workerCreatedAt && now() - options.workerCreatedAt > 2500) {
            // A blocked or incompatible worker must not hold the queue. Switch
            // to the bounded time-sliced builder just as if Worker were absent.
            workersDisabled = true;
            terminateWorkers();
        }
        spent += dispatchWorkers();
        // A low-end pan is a navigation raster. Worker dispatch and result
        // handling keep running in the background, but the main-thread local
        // generation slices (legacy-blend chunks, 32 field samples per call)
        // pause while the camera moves and resume on the first settled frame.
        if (isLowEndPan() && workers.length && !workersDisabled) return spent;
        if (!workers.length || workersDisabled) {
            spent += pumpLocal(budgetMs, false);
        } else if (localJob) {
            spent += pumpLocal(Math.max(0.1, budgetMs - spent), true);
        } else {
            // Open-field work belongs to the worker. Near-legacy chunks still
            // get a small local slice when the worker is busy or idle.
            const item = nextQueuedJob(true);
            if (item) spent += pumpLocal(Math.max(0.1, budgetMs - spent), true);
        }
        return spent;
    }

    function requestChunk(cx, cy, opts = {}) {
        ensureContext();
        const x = Number(cx), y = Number(cy);
        if (!isChunkCoordinate(x, y)) return null;
        if (chunkFullyInLegacy(x, y, context.worldW, context.worldH)) return null;
        const key = chunkId(x, y);
        const record = ensureRecord(x, y, key);
        const frame = Number.isFinite(opts.frame) ? opts.frame : metrics.updates;
        record.lastRequestedFrame = frame;
        record.lastUsedFrame = frame;
        record.priority = Number(opts.priority) || 0;
        record.activeWanted = opts.active === true;
        if (opts.render === false) {
            record.renderWanted = false;
            // Cancelling the visual wait must finish a loading record as soon
            // as its generated data is present; otherwise it would be skipped
            // by the loading refresh and stay "loading" forever.
            if (record.state === CHUNK_STATE.LOADING && record.data) completeLoad(record, 'render-cancelled');
        } else if (opts.render === true) {
            // The visual store only bakes surveyed ground; waiting for a fogged
            // chunk's render would leave the lifecycle stuck in "loading".
            const canBake = typeof options.visualResolver === 'function'
                || Boolean(frontierChunkResident(key)) || frontierChunkExplored(x, y);
            if (canBake) record.renderWanted = true;
        }
        if (opts.reason) record.reason = opts.reason;
        metrics.requests += 1;

        if ((record.state === CHUNK_STATE.DURABLE || record.state === CHUNK_STATE.NOT_GENERATED) && durable.has(key)) {
            const saved = durable.get(key);
            if (saved?.chunk) {
                // A durable chunk is loaded directly without a duplicate
                // generation request; deterministic data was never lost. This
                // also rehydrates a record whose metadata was pruned earlier.
                metrics.durableHits += 1;
                // Record the payload before the record enters LOADING so the
                // refresh loop always sees a loading record with its data.
                recordChunkSummary(record, saved.chunk);
                transition(record, CHUNK_STATE.LOADING, 'durable-hit');
                durable.delete(key);
                if (record.visualReady || !record.renderWanted) {
                    completeLoad(record, 'durable-hit');
                } else {
                    transition(record, CHUNK_STATE.LOADED, 'durable-data-loaded');
                    record.loadedAt = now();
                    transition(record, desiredActiveKeys.has(key) || record.activeWanted
                        ? CHUNK_STATE.ACTIVE_SIMULATED : CHUNK_STATE.PARTIAL_SIMULATED, 'durable-hit');
                }
                return record;
            }
            if (record.state === CHUNK_STATE.DURABLE) transition(record, CHUNK_STATE.QUEUED, 'durable-metadata-only');
        }
        if (record.state === CHUNK_STATE.FAILED_RECOVERABLE) {
            if (now() < record.retryAt || record.attempts >= maxAttempts) return record;
            transition(record, CHUNK_STATE.QUEUED, 'retry-requested');
        }
        if (record.state === CHUNK_STATE.NOT_GENERATED || record.state === CHUNK_STATE.SAVED) {
            transition(record, CHUNK_STATE.QUEUED, opts.reason || 'requested');
        } else if (record.state === CHUNK_STATE.QUEUED) {
            // Already queued: update priority, never add a second job.
        } else if (record.state === CHUNK_STATE.DURABLE) {
            transition(record, CHUNK_STATE.QUEUED, opts.reason || 'requested');
        } else {
            return record;
        }
        enqueue(record, record.priority, opts.reason || 'requested');
        return record;
    }

    function markLoadedState(record, active, reason) {
        if (!record) return;
        if (record.state === CHUNK_STATE.LOADED || record.state === CHUNK_STATE.ACTIVE_SIMULATED
            || record.state === CHUNK_STATE.PARTIAL_SIMULATED) {
            const target = active ? CHUNK_STATE.ACTIVE_SIMULATED : CHUNK_STATE.PARTIAL_SIMULATED;
            if (record.state !== target && (CHUNK_TRANSITIONS[record.state] || []).includes(target)) {
                transition(record, target, reason);
            }
        }
    }

    function onRenderCreated(chunk) {
        if (!chunk?.key) return;
        ensureContext();
        const key = chunk.key;
        let record = records.get(key);
        if (!record) {
            const cx = Number(chunk.cx), cy = Number(chunk.cy);
            if (!isChunkCoordinate(cx, cy)) return;
            record = ensureRecord(cx, cy, key);
        }
        record.visualRequested = true;
        record.visualReady = false;
        record.visualTier = chunk.tier;
        // Only a record that actually waits for a visual bake may enter
        // LOADING. The visual store also prefetches bakes for data-only chunks
        // (ahead/neighbour/anchor records with renderWanted=false); forcing
        // those into LOADING left them there forever because the loading
        // refresh only resolves records with a render wait.
        if (record.renderWanted === true && (record.state === CHUNK_STATE.GENERATED || record.state === CHUNK_STATE.LOADED
            || record.state === CHUNK_STATE.ACTIVE_SIMULATED || record.state === CHUNK_STATE.PARTIAL_SIMULATED
            || record.state === CHUNK_STATE.DURABLE)) {
            if (record.state === CHUNK_STATE.DURABLE) {
                if (!record.data) {
                    const saved = durable.get(key);
                    if (saved?.chunk) recordChunkSummary(record, saved.chunk);
                }
                // Durables whose payload was evicted by the durable bound must
                // go through requestChunk again; promoting them to LOADING here
                // would leave a loading record with no data.
                if (!record.data) return;
            }
            if ((CHUNK_TRANSITIONS[record.state] || []).includes(CHUNK_STATE.LOADING)) {
                transition(record, CHUNK_STATE.LOADING, 'render-loading');
            }
        }
    }

    function onRenderReady(chunk) {
        if (!chunk?.key) return;
        const record = records.get(chunk.key);
        if (!record) return;
        record.visualReady = true;
        record.visualTier = chunk.tier;
        if (record.state === CHUNK_STATE.LOADING) {
            completeLoad(record, 'render-ready');
        } else if (record.state === CHUNK_STATE.GENERATED) {
            completeLoad(record, 'render-ready');
        } else if (record.state === CHUNK_STATE.LOADED || record.state === CHUNK_STATE.ACTIVE_SIMULATED
            || record.state === CHUNK_STATE.PARTIAL_SIMULATED) {
            markLoadedState(record, desiredActiveKeys.has(record.key) || record.activeWanted === true, 'render-ready');
        }
    }

    function onRenderEvicted(chunk) {
        if (!chunk?.key) return;
        const record = records.get(chunk.key);
        if (!record) return;
        record.visualRequested = false;
        record.visualReady = false;
        record.visualTier = null;
        if ([CHUNK_STATE.LOADED, CHUNK_STATE.ACTIVE_SIMULATED, CHUNK_STATE.PARTIAL_SIMULATED,
            CHUNK_STATE.LOADING].includes(record.state) && record.epoch === generationEpoch) {
            if (record.state === CHUNK_STATE.LOADING && !record.data) {
                // A render-only loading record with no generated payload can
                // return to queued if it is still wanted; otherwise it simply
                // stops using resources.
                if (!desiredActiveKeys.has(record.key) && record.lastRequestedFrame !== metrics.updates) {
                    transition(record, CHUNK_STATE.UNLOADING, 'render-evicted');
                    saveToDurable(record, 'render-evicted');
                }
                return;
            }
            if (record.epoch === generationEpoch) {
                saveToDurable(record, 'render-evicted');
            }
        } else if (record.state === CHUNK_STATE.QUEUED || record.state === CHUNK_STATE.NOT_GENERATED) {
            record.renderWanted = false;
        }
    }

    function updateAnchors(input) {
        const frame = Number.isFinite(input.frame) ? input.frame : metrics.updates;
        const time = Number.isFinite(input.time) ? input.time : now();
        let places;
        if (Array.isArray(input.anchors) && input.anchors.length) {
            places = input.anchors;
        } else if (Array.isArray(input.places) && input.places.length) {
            places = input.places;
        } else if (options.context || options.anchors) {
            places = Array.isArray(options.anchors) ? options.anchors : anchorsCache;
        } else if (time - lastAnchorsAt > 220 || lastAnchorsAt === -Infinity) {
            anchorsCache = collectRetentionAnchors({ view: input.view || null });
            lastAnchorsAt = time;
            places = anchorsCache;
        } else {
            places = anchorsCache;
        }
        // Retention is rebuilt from the current frame's anchors, not carried
        // forward. A chunk that stops being important must become evictable.
        const nextPins = new Set();
        const reasons = new Map();
        const active = new Set();
        for (const place of places || []) {
            if (!place || !validPoint(place.x, place.y)) continue;
            const key = place.chunkKey || chunkKeyFor(Math.floor(Number(place.x) / CHUNK_SIZE), Math.floor(Number(place.y) / CHUNK_SIZE));
            if (!key) continue;
            nextPins.add(key);
            const set = reasons.get(key) || new Set();
            set.add(place.pinReason || place.kind || 'important-place');
            reasons.set(key, set);
            if (place.priority >= 900 || (input.view && inView(place.x, place.y, input.view))) active.add(key);
        }
        // Player position and visible viewport are always retained and active.
        const player = input.player && validPoint(input.player.x, input.player.y)
            ? input.player : playerWorldPosition();
        if (player) {
            const key = chunkKeyFor(Math.floor(player.x / CHUNK_SIZE), Math.floor(player.y / CHUNK_SIZE));
            if (key) {
                nextPins.add(key);
                const set = reasons.get(key) || new Set();
                set.add(player.kind === 'keep' ? 'player-settlement' : 'player-position');
                reasons.set(key, set);
                active.add(key);
            }
        }
        for (const key of desiredActiveKeys) nextPins.add(key);
        for (const key of nextPins) {
            const record = records.get(key);
            if (!record) continue;
            record.pinned = true;
            record.pinReasons = reasons.get(key) || record.pinReasons || new Set();
            record.lastUsedFrame = frame;
        }
        for (const record of records.values()) {
            if (!nextPins.has(record.key)) {
                record.pinned = false;
                record.pinReasons = new Set();
            }
        }
        pinnedKeys = nextPins;
        pinnedReasons = reasons;
        metrics.anchorPins = pinnedKeys.size;
    }

    function unloadForBudget(frame) {
        const loadedCount = [...records.values()].filter(record =>
            record.state === CHUNK_STATE.GENERATED
            || record.state === CHUNK_STATE.LOADED
            || record.state === CHUNK_STATE.ACTIVE_SIMULATED
            || record.state === CHUNK_STATE.PARTIAL_SIMULATED).length;
        let unloaded = 0;
        if (loadedCount > profile.dataCacheLimit) {
            const protectedKeys = new Set([...pinnedKeys, ...desiredActiveKeys]);
            const excess = loadedCount - profile.dataCacheLimit;
            const candidates = cache.unloadCandidates({
                protectedKeys,
                inFlight,
                localKey: localJob?.record?.key || null,
                limit: excess,
            });
            for (const record of candidates) {
                // Persist before releasing arrays, then tell the renderer to drop
                // its canvas for the same key.
                saveToDurable(record, 'budget');
                evictFrontierChunk(record.key);
                metrics.evictions += 1;
                unloaded += 1;
            }
        }
        // Bound metadata after unload/save, even when resident data is below the
        // cache limit. Only terminal records whose data is already durable are
        // pruned; a future return rehydrates the payload from the durable map.
        const pruned = cache.pruneMetadata({
            protectedKeys: new Set([...pinnedKeys, ...desiredActiveKeys]),
            inFlight,
            queued,
            localKey: localJob?.record?.key || null,
            queue,
        });
        metrics.recordsPruned += pruned;
        return unloaded;
    }

    function update(input = {}) {
        ensureContext();
        const frame = Number.isFinite(input.frame) ? input.frame : metrics.updates;
        metrics.updates += 1;
        lastUpdateFrame = frame;
        const time = Number.isFinite(input.time) ? input.time : now();
        if (input.profile && typeof input.profile === 'object') {
            profile = input.profile;
        }
        if (Number.isFinite(input.generationSliceMs)) {
            // Per-call override for tests and the runtime wrapper.
            profile = { ...profile, generationSliceMs: input.generationSliceMs };
        }
        cache.setLimits({
            durableLimit: Number(profile.durableLimit) || cache.durableLimit,
            recordLimit: Number(profile.recordLimit) || cache.recordLimit,
        });
        const view = input.view || null;
        // Track camera velocity across updates without requiring the caller to
        // know the frame clock. A jump clears the velocity immediately.
        if (input.jump === true) {
            velocity = { x: 0, y: 0 };
            lastCenter = null;
            jumps += 1;
        }
        const centerX = Number.isFinite(input.centerX) ? input.centerX : (Number(input.center?.x) || 0);
        const centerY = Number.isFinite(input.centerY) ? input.centerY : (Number(input.center?.y) || 0);
        const dt = Math.max(0.001, Math.min(0.25, finiteOr(input.dt, 1 / 60)));
        if (Number.isFinite(input.velocityX) || Number.isFinite(input.velocityY)) {
            velocity = { x: finiteOr(input.velocityX, 0), y: finiteOr(input.velocityY, 0) };
        } else if (lastCenter) {
            const elapsed = Math.max(0.001, Math.min(0.5, (time - lastCenterAt) / 1000));
            const rawX = (centerX - lastCenter.x) / elapsed;
            const rawY = (centerY - lastCenter.y) / elapsed;
            // Exponential smoothing keeps pointer noise from flickering the
            // ahead window while keeping turns responsive.
            velocity = {
                x: velocity.x * 0.65 + rawX * 0.35,
                y: velocity.y * 0.65 + rawY * 0.35,
            };
        }
        lastCenter = { x: centerX, y: centerY };
        lastCenterAt = time;
        let expectedX = finiteOr(input.expectedX, 0);
        let expectedY = finiteOr(input.expectedY, 0);
        if (input.expectedX === undefined && input.expectedY === undefined
            && Math.hypot(velocity.x, velocity.y) < 0.5) {
            // Retain the last nonzero expected direction while panning settles;
            // a stopped camera should still preload its next likely step.
            const decay = Math.exp(-dt * 0.8);
            expectedX = finiteOr(input.expectedDirection?.x, 0) * decay;
            expectedY = finiteOr(input.expectedDirection?.y, 0) * decay;
        }
        const desiredInfo = buildDesiredPlan({
            ...input,
            centerX, centerY,
            expectedX, expectedY,
            velocityX: velocity.x, velocityY: velocity.y,
        }, profile, context, { anchors: anchorsCache });
        const ordered = desiredInfo.ordered;
        const visibleKeys = new Set(ordered.filter(entry => entry.reason === 'viewport').map(entry => entry.key));
        desiredActiveKeys = new Set(ordered.filter(entry => entry.active).map(entry => entry.key));
        if (Array.isArray(input.pinnedKeys)) for (const key of input.pinnedKeys) desiredActiveKeys.add(key);
        updateAnchors({
            ...input,
            frame, time,
            view: input.view || desiredInfo.bounds,
            player: input.player,
            places: input.places,
        });
        // Visible keys are pinned even when the viewport straddles a chunk
        // edge; this is what protects active ground from cache pressure.
        for (const key of visibleKeys) pinnedKeys.add(key);
        for (const key of desiredActiveKeys) pinnedKeys.add(key);
        // activeWanted is a live set, not a sticky flag: a chunk that leaves the
        // active viewport, its anchors and the player corridor becomes inactive.
        for (const record of records.values()) {
            record.activeWanted = desiredActiveKeys.has(record.key);
        }
        const requested = [];
        let count = 0;
        for (const entry of ordered) {
            const existing = records.get(entry.key);
            if (existing) {
                // Priority follows the current role and usage ages every frame
                // the chunk remains wanted, so old high-priority viewport
                // chunks cannot outlive fresh ahead-of-camera work.
                existing.priority = entry.priority;
                existing.lastUsedFrame = frame;
                for (const item of queue) {
                    if (item.key === entry.key && item.priority !== entry.priority) item.priority = entry.priority;
                }
                if (entry.render) {
                    const canBake = typeof options.visualResolver === 'function'
                        || Boolean(frontierChunkResident(entry.key)) || frontierChunkExplored(entry.cx, entry.cy);
                    if (canBake) {
                        if (!existing.renderWanted) existing.renderWanted = true;
                        if (!existing.visualReady && visualResidentReady(entry.key)) existing.visualReady = true;
                    }
                }
                const stateNow = existing.state;
                const needsRequest = stateNow === CHUNK_STATE.NOT_GENERATED || stateNow === CHUNK_STATE.SAVED
                    || stateNow === CHUNK_STATE.DURABLE
                    || (stateNow === CHUNK_STATE.FAILED_RECOVERABLE && now() >= existing.retryAt && existing.attempts < maxAttempts);
                // Loaded, queued, generating and loading records already own
                // their work. Updating their intent above avoids a request loop
                // every frame and keeps the per-frame request budget meaningful.
                if (!needsRequest) continue;
            }
            if (count >= profile.maxRequestsPerUpdate) continue;
            const record = requestChunk(entry.cx, entry.cy, {
                priority: entry.priority,
                active: entry.active,
                render: entry.render,
                reason: entry.reason,
                frame,
            });
            if (!record) continue;
            if (entry.active) record.activeWanted = true;
            if (entry.reason === 'ahead' || entry.reason === 'player-neighbour') metrics.prefetchedVisual += 1;
            requested.push({ cx: entry.cx, cy: entry.cy, key: entry.key, priority: Math.round(entry.priority), reason: entry.reason, tier: entry.tier });
            count += 1;
        }
        // Ahead/neighbour chunks lead the visual prefetch plan because visible
        // chunks already own the chunk-store's bake budget. Remaining slots
        // keep render requests for pinned places and other wanted ground.
        const planCandidates = ordered.filter(entry => entry.render
            || entry.reason === 'ahead' || entry.reason === 'player-neighbour');
        const aheadEntries = planCandidates.filter(entry => entry.reason === 'ahead' || entry.reason === 'player-neighbour');
        const otherEntries = planCandidates.filter(entry => entry.reason !== 'ahead' && entry.reason !== 'player-neighbour');
        prefetchPlan = aheadEntries.concat(otherEntries)
            .slice(0, 24)
            .map(entry => ({ cx: entry.cx, cy: entry.cy, key: entry.key, priority: Math.round(entry.priority), reason: entry.reason, tier: entry.tier }));
        // Refresh active / partial simulation state for loaded chunks.
        for (const record of records.values()) {
            if (record.state === CHUNK_STATE.LOADING) {
                // Every request path records the generated payload before a
                // record enters LOADING. On this refresh a loading record
                // leaves LOADING as soon as its visual wait is satisfied or
                // cancelled: a ready or resident bake completes the load, a
                // cancelled render wait completes with its data, and a record
                // off-screen or never surveyed stops waiting for a bake that
                // cannot finish. Only a visible chunk whose bake is still in
                // progress stays in LOADING; it completes on onRenderReady or
                // when the camera leaves. No other case exists: a payload-less
                // record is parked as durable metadata below.
                if (!record.data) {
                    record.renderWanted = false;
                    record.activeWanted = false;
                    transition(record, CHUNK_STATE.UNLOADING, 'loading-without-data');
                    saveToDurable(record, 'loading-without-data');
                } else if (record.visualReady || !record.renderWanted) {
                    completeLoad(record, record.visualReady ? 'render-ready' : 'data-ready');
                } else if (visualResidentReady(record.key)) {
                    record.visualReady = true;
                    completeLoad(record, 'render-resident-ready');
                } else if (!visibleKeys.has(record.key)
                    || (typeof options.visualResolver !== 'function' && !frontierChunkExplored(record.cx, record.cy))) {
                    // The camera left before the visual bake finished, or the
                    // chunk was never surveyed in the first place. Keep the
                    // generated data loaded but stop waiting for a visual bake
                    // that cannot happen off-screen, otherwise the record would
                    // stay "loading" forever. The next visible request resumes it.
                    record.renderWanted = false;
                    record.activeWanted = false;
                    completeLoad(record, 'render-obsolete-offscreen');
                }
            }
            if (record.state === CHUNK_STATE.LOADED || record.state === CHUNK_STATE.ACTIVE_SIMULATED
                || record.state === CHUNK_STATE.PARTIAL_SIMULATED) {
                const active = desiredActiveKeys.has(record.key) || visibleKeys.has(record.key);
                markLoadedState(record, active, active ? 'active-window' : 'retained-offscreen');
            }
            if (record.state === CHUNK_STATE.FAILED_RECOVERABLE && record.attempts < maxAttempts
                && now() >= record.retryAt && (desiredActiveKeys.has(record.key) || record.renderWanted)) {
                transition(record, CHUNK_STATE.QUEUED, 'retry-window');
                enqueue(record, record.priority, 'retry-window');
            }
            if (record.state === CHUNK_STATE.UNLOADING) {
                saveToDurable(record, 'unloading');
            }
        }
        unloadForBudget(frame);
        pump(profile.generationSliceMs);
        metrics.lastRequested = requested.length;
        metrics.lastPlanned = ordered.length;
        return {
            planned: ordered.length,
            requested,
            prefetchPlan: prefetchPlan.slice(),
            device: profile,
            pinned: [...pinnedKeys],
        };
    }

    function snapshot() {
        const counts = Object.fromEntries(CHUNK_STATES.map(s => [s, 0]));
        for (const record of records.values()) {
            counts[record.state] = (counts[record.state] || 0) + 1;
        }
        const states = {};
        for (const record of records.values()) {
            states[record.key] = {
                state: record.state,
                cx: record.cx, cy: record.cy,
                priority: Math.round(record.priority),
                pinned: record.pinned,
                pinReasons: [...(record.pinReasons || [])],
                attempts: record.attempts,
                error: record.error,
                visualReady: record.visualReady,
                visualRequested: record.visualRequested,
                visualTier: record.visualTier,
                checksum: record.checksum,
                activeWanted: record.activeWanted,
            };
        }
        return {
            context: context ? {
                seed: context.seed, worldW: context.worldW, worldH: context.worldH,
                generatorVersion: context.generatorVersion,
            } : null,
            device: profile,
            counts,
            total: records.size,
durable: durable.size, durableLimit: cache.durableLimit, recordLimit: cache.recordLimit,
            queue: queue.length,
            inFlight: inFlight.size,
            localGenerating: Boolean(localJob),
            workers: workers.map(worker => ({ ready: worker.ready, busy: worker.busy })),
            workersDisabled,
            pinned: [...pinnedKeys],
            pinnedReasons: [...pinnedReasons.entries()].map(([key, reasons]) => [key, [...reasons]]),
            prefetchPlan: prefetchPlan.slice(),
            velocity,
            jumps,
            transitions: transitions.slice(-80),
            metrics: { ...metrics },
            states,
        };
    }

    reset(options.context || null);

    return {
        reset,
        update,
        requestChunk,
        snapshot,
        onRenderCreated,
        onRenderReady,
        onRenderEvicted,
        getPinnedKeys: () => pinnedKeys,
        getPrefetchPlan: () => prefetchPlan.slice(),
        getLivePrefetchPlan: () => prefetchPlan,
        getRecord: key => records.get(key) || null,
        getDurable: key => durable.get(key) || null,
        inspectState: key => records.get(key)?.state ?? CHUNK_STATE.NOT_GENERATED,
        transitionsFor: key => (records.get(key)?.stateHistory || []).slice(),
        getContext: () => context,
        getProfile: () => profile,
        pump: (budgetMs) => pump(budgetMs),
    };
}
