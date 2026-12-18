// ═══════════════════════════════════════════════════════════════
//  CHUNK STREAMER — automatic Chunk streaming, lifecycle and retention
//
//  One owner for the streaming policy around the deterministic frontier
//  chunks. The existing chunk-store still owns canvases and bakes; this
//  module decides which chunks are wanted, generates their data without
//  blocking the main thread, keeps important places resident and unloads
//  the rest into a bounded durable store.
//
//  Lifecycle states are explicit and validated. A chunk key has at most
//  one generation job in flight, so duplicate work and order races cannot
//  occur. Failed jobs become recoverable and retry with a bounded backoff.
// ═══════════════════════════════════════════════════════════════

import { state } from '../core/state.js';
import { TYPE } from '../core/types.js';
import { CELL } from '../core/config.js';
import {
    CHUNK_SIZE, chunkId, isChunkCoordinate, clampChunkCoordinate,
} from './coordinates.js';
import {
    FRONTIER_BLEND, activeFrontierGeneratorVersion, frontierInLegacy,
    sampleFrontier, generateFrontierChunk,
} from './frontier.js';
import { createChunkBuilder, advanceChunkBuilder } from './chunk-generation.js';
import {
    setFrontierChunkObserver, setFrontierRetentionProvider, evictFrontierChunk,
    frontierChunkResident, frontierChunkExplored,
} from './chunk-store.js';

export const CHUNK_STATE = Object.freeze({
    NOT_GENERATED: 'not-generated',
    QUEUED: 'queued',
    GENERATING: 'generating',
    GENERATED: 'generated',
    LOADING: 'loading',
    LOADED: 'loaded',
    ACTIVE_SIMULATED: 'active-simulated',
    PARTIAL_SIMULATED: 'partial-simulated',
    UNLOADING: 'unloading',
    SAVED: 'saved',
    DURABLE: 'durable',
    FAILED_RECOVERABLE: 'failed-recoverable',
});

export const CHUNK_STATES = Object.freeze(Object.values(CHUNK_STATE));

export const CHUNK_TRANSITIONS = Object.freeze({
    [CHUNK_STATE.NOT_GENERATED]: Object.freeze([
        CHUNK_STATE.QUEUED, CHUNK_STATE.LOADING, CHUNK_STATE.FAILED_RECOVERABLE,
    ]),
    [CHUNK_STATE.QUEUED]: Object.freeze([
        CHUNK_STATE.GENERATING, CHUNK_STATE.NOT_GENERATED, CHUNK_STATE.FAILED_RECOVERABLE,
    ]),
    [CHUNK_STATE.GENERATING]: Object.freeze([
        CHUNK_STATE.GENERATED, CHUNK_STATE.FAILED_RECOVERABLE,
    ]),
    [CHUNK_STATE.GENERATED]: Object.freeze([
        CHUNK_STATE.LOADING, CHUNK_STATE.PARTIAL_SIMULATED, CHUNK_STATE.UNLOADING,
        CHUNK_STATE.FAILED_RECOVERABLE,
    ]),
    [CHUNK_STATE.LOADING]: Object.freeze([
        CHUNK_STATE.LOADED, CHUNK_STATE.UNLOADING, CHUNK_STATE.FAILED_RECOVERABLE,
    ]),
    [CHUNK_STATE.LOADED]: Object.freeze([
        CHUNK_STATE.ACTIVE_SIMULATED, CHUNK_STATE.PARTIAL_SIMULATED,
        CHUNK_STATE.LOADING, CHUNK_STATE.UNLOADING, CHUNK_STATE.FAILED_RECOVERABLE,
    ]),
    [CHUNK_STATE.ACTIVE_SIMULATED]: Object.freeze([
        CHUNK_STATE.PARTIAL_SIMULATED, CHUNK_STATE.LOADING, CHUNK_STATE.UNLOADING,
    ]),
    [CHUNK_STATE.PARTIAL_SIMULATED]: Object.freeze([
        CHUNK_STATE.ACTIVE_SIMULATED, CHUNK_STATE.LOADING, CHUNK_STATE.UNLOADING,
    ]),
    [CHUNK_STATE.UNLOADING]: Object.freeze([
        CHUNK_STATE.SAVED, CHUNK_STATE.DURABLE, CHUNK_STATE.NOT_GENERATED,
        CHUNK_STATE.QUEUED, CHUNK_STATE.LOADING,
    ]),
    [CHUNK_STATE.SAVED]: Object.freeze([
        CHUNK_STATE.DURABLE, CHUNK_STATE.LOADING, CHUNK_STATE.QUEUED,
    ]),
    [CHUNK_STATE.DURABLE]: Object.freeze([
        CHUNK_STATE.LOADING, CHUNK_STATE.QUEUED, CHUNK_STATE.UNLOADING,
        CHUNK_STATE.NOT_GENERATED,
    ]),
    [CHUNK_STATE.FAILED_RECOVERABLE]: Object.freeze([
        CHUNK_STATE.QUEUED, CHUNK_STATE.LOADING, CHUNK_STATE.NOT_GENERATED,
    ]),
});

// ── device resources ────────────────────────────────────────────
// One bounded profile per device class. Weak phones keep one worker, fewer
// ahead chunks and a smaller durable cache; desktops can keep more ahead and
// prepare two worker jobs at once without starving the simulation.
export function detectDeviceProfile(env = {}) {
    const nav = env.navigator ?? globalThis.navigator ?? {};
    const settings = env.settings ?? state.settings ?? {};
    const cores = Math.max(1, Number(nav.hardwareConcurrency) || 4);
    const memory = Math.max(1, Number(nav.deviceMemory) || 4);
    const renderScale = Number(env.renderScale ?? state.renderScale) || 1;
    const lowSetting = Number(settings.renderScale);
    const lowEnd = settings.forestPerformance === true
        || (Number.isFinite(lowSetting) && lowSetting > 0 && lowSetting < 0.85)
        || renderScale < 0.85
        || cores <= 4 || memory <= 2;
    const high = !lowEnd && cores >= 8 && memory >= 8;
    return {
        tier: lowEnd ? 'low' : high ? 'high' : 'medium',
        workerCount: lowEnd ? 1 : high ? 2 : 1,
        nearLimit: lowEnd ? 32 : 48,
        farLimit: lowEnd ? 110 : high ? 180 : 160,
        totalLimit: lowEnd ? 140 : high ? 210 : 200,
        dataCacheLimit: lowEnd ? 36 : high ? 96 : 64,
        durableLimit: lowEnd ? 32 : high ? 96 : 64,
        prefetchLeadChunks: lowEnd ? 2 : high ? 4 : 3,
        prefetchLeadTiles: lowEnd ? 96 : high ? 224 : 160,
        lookaheadSeconds: lowEnd ? 0.55 : high ? 1.1 : 0.8,
        maxAheadChunks: lowEnd ? 3 : high ? 8 : 5,
        maxRequestsPerUpdate: lowEnd ? 4 : high ? 16 : 8,
        maxQueue: lowEnd ? 24 : high ? 64 : 40,
        generationSliceMs: lowEnd ? 0.55 : high ? 1.5 : 1.0,
        memoryBudgetMb: lowEnd ? 48 : high ? 160 : 96,
    };
}

// ── important places and retention anchors ─────────────────────
const MOBILE_TYPES = new Set([
    TYPE.VILLAGER, TYPE.GUARD, TYPE.ARCHER, TYPE.KNIGHT, TYPE.PRIEST,
    TYPE.DRAGON, TYPE.DEER, TYPE.GOBLIN, TYPE.ORC, TYPE.TROLL,
]);

function cleanLabel(value, fallback) {
    const text = String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, 48);
    return text || fallback;
}

function validPoint(x, y) {
    return Number.isFinite(Number(x)) && Number.isFinite(Number(y));
}

// The player reference is the crown keep when one exists, otherwise the
// camera centre stands in for the player's position. Keeping this in one
// helper lets prefetch and retention share the same player anchor.
export function playerWorldPosition(fallback = null) {
    const keep = Array.isArray(state.entities)
        ? state.entities.find(entity => entity && !entity.dead && entity.type === TYPE.KEEP)
        : null;
    if (keep && validPoint(keep.x, keep.y)) return { x: Number(keep.x) + 0.5, y: Number(keep.y) + 0.5, kind: 'keep' };
    if (fallback && validPoint(fallback.x, fallback.y)) return { x: Number(fallback.x), y: Number(fallback.y), kind: 'camera' };
    return { x: (Number(state.worldW) || 176) / 2, y: (Number(state.worldH) || 176) / 2, kind: 'realm-centre' };
}

// Every place the player must be able to find again, and the reason its
// chunk is retained. This is a presentation/streaming index, never a second
// owner for the places themselves.
export function collectImportantPlaces({ view = null, includeUnits = false } = {}) {
    const places = [];
    const seen = new Set();
    const add = place => {
        if (!place || !validPoint(place.x, place.y)) return;
        const id = String(place.id || `${place.kind}:${Math.floor(place.x)}:${Math.floor(place.y)}`);
        if (seen.has(id)) return;
        seen.add(id);
        places.push({
            id,
            kind: place.kind || 'place',
            label: cleanLabel(place.label, 'Place'),
            x: Number(place.x),
            y: Number(place.y),
            priority: Number(place.priority) || 500,
            pinReason: place.pinReason || 'important-place',
            icon: place.icon || '\u25c6',
            color: place.color || '#f2c744',
            chunkKey: chunkId(Math.floor(Number(place.x) / CHUNK_SIZE), Math.floor(Number(place.y) / CHUNK_SIZE)),
        });
    };
    const entities = Array.isArray(state.entities) ? state.entities : [];
    const viewBounds = view && validPoint(view.left, view.top) && validPoint(view.right, view.bottom)
        ? view : null;
    for (const entity of entities) {
        if (!entity || entity.dead) continue;
        if (entity.type === TYPE.KEEP) {
            add({
                id: 'place:keep:' + entity.id, kind: 'settlement', label: 'Crown Keep',
                x: entity.x + 0.5, y: entity.y + 0.5, priority: 1200,
                pinReason: 'player-settlement', icon: '\u2302', color: '#f2c744',
            });
            continue;
        }
        if (entity.type === TYPE.TOWN_HALL) {
            add({
                id: 'place:townhall:' + entity.id, kind: 'settlement', label: 'Town Hall',
                x: entity.x + 0.5, y: entity.y + 0.5, priority: 1050,
                pinReason: 'settlement', icon: '\u2302', color: '#f2c744',
            });
        }
        const construction = entity.construction;
        if (construction && !construction.complete && !construction.done
            && Number(construction.stage ?? 0) < 3) {
            add({
                id: 'place:site:' + entity.id, kind: 'construction', label: 'Building site',
                x: entity.x + 0.5, y: entity.y + 0.5, priority: 900,
                pinReason: 'construction-site', icon: '\u2692', color: '#eab308',
            });
        }
        if (entity.isEnemy?.()) {
            add({
                id: 'place:battle:' + entity.id, kind: 'battle', label: 'Battle',
                x: entity.x + 0.5, y: entity.y + 0.5, priority: 1100,
                pinReason: 'active-battle', icon: '\u2694', color: '#e11d48',
            });
        }
        if ((includeUnits || viewBounds) && !entity.isBuilding?.() && MOBILE_TYPES.has(entity.type)) {
            const inView = viewBounds
                && entity.x >= viewBounds.left - 4 && entity.x <= viewBounds.right + 4
                && entity.y >= viewBounds.top - 4 && entity.y <= viewBounds.bottom + 4;
            if (inView && entity.type !== TYPE.VILLAGER && entity.type !== TYPE.DEER) {
                add({
                    id: 'place:unit:' + entity.id, kind: 'unit', label: 'Visible unit',
                    x: entity.x + 0.5, y: entity.y + 0.5, priority: 700,
                    pinReason: 'visible-unit', icon: '\u2022', color: '#f8fafc',
                });
            }
        }
    }
    const seats = Array.isArray(state.settlements?.seats) ? state.settlements.seats : [];
    const routeSeats = new Set();
    if (Array.isArray(state.worldMap?.routes)) {
        for (const route of state.worldMap.routes) {
            if (route && route.seatId) routeSeats.add(String(route.seatId));
        }
    }
    if (routeSeats.size) {
        for (const seat of seats) {
            if (!seat || !routeSeats.has(String(seat.id))) continue;
            add({
                id: 'place:trade:' + seat.id, kind: 'trade', label: cleanLabel(seat.name, 'Trade depot'),
                x: Number(seat.x) + 0.5, y: Number(seat.y) + 0.5, priority: 850,
                pinReason: 'trade-route', icon: '\u21c4', color: '#38bdf8',
            });
        }
    }
    const expeditionSites = Array.isArray(state.expeditions?.sites) ? state.expeditions.sites : [];
    for (const site of expeditionSites) {
        if (!site || !validPoint(site.x, site.y)) continue;
        if (!site.known && !site.cleared && site.id !== state.expeditions?.active?.siteId) continue;
        add({
            id: 'place:expedition:' + (site.id || site.x + ':' + site.y),
            kind: 'expedition', label: cleanLabel(site.name || site.title, 'Expedition site'),
            x: Number(site.x) + 0.5, y: Number(site.y) + 0.5, priority: 800,
            pinReason: 'expedition', icon: '\u2726', color: '#a78bfa',
        });
    }
    // Important events can carry an explicit coordinate. They are optional
    // presentation markers; a non-spatial event never pins a chunk.
    const eventCandidates = [];
    if (state.activeEvent && typeof state.activeEvent === 'object') eventCandidates.push(state.activeEvent);
    if (Array.isArray(state.eventMarkers)) eventCandidates.push(...state.eventMarkers);
    for (const event of eventCandidates) {
        if (!event || !validPoint(event.x, event.y)) continue;
        add({
            id: 'place:event:' + (event.id || event.title || event.x + ':' + event.y),
            kind: 'event', label: cleanLabel(event.title || event.name, 'Important event'),
            x: Number(event.x), y: Number(event.y), priority: 950,
            pinReason: 'important-event', icon: '\u2691', color: '#fb923c',
        });
    }
    places.sort((a, b) => b.priority - a.priority || a.label.localeCompare(b.label));
    return places.slice(0, 96);
}

export function collectRetentionAnchors({ view = null } = {}) {
    return collectImportantPlaces({ view, includeUnits: true });
}

function chunkRectDistanceToLegacy(cx, cy, worldW, worldH) {
    const x0 = cx * CHUNK_SIZE, y0 = cy * CHUNK_SIZE;
    const x1 = x0 + CHUNK_SIZE, y1 = y0 + CHUNK_SIZE;
    const dx = x1 <= 0 ? -x1 : x0 >= worldW ? x0 - worldW : 0;
    const dy = y1 <= 0 ? -y1 : y0 >= worldH ? y0 - worldH : 0;
    return Math.hypot(dx, dy);
}

export function chunkFullyInLegacy(cx, cy, worldW = Number(state.worldW) || 1, worldH = Number(state.worldH) || 1) {
    return cx >= 0 && cy >= 0
        && (cx + 1) * CHUNK_SIZE <= worldW
        && (cy + 1) * CHUNK_SIZE <= worldH;
}

export function chunkNeedsLegacyBlend(cx, cy, worldW = Number(state.worldW) || 1, worldH = Number(state.worldH) || 1) {
    if (chunkFullyInLegacy(cx, cy, worldW, worldH)) return true;
    return chunkRectDistanceToLegacy(cx, cy, worldW, worldH) <= FRONTIER_BLEND + 2;
}

function chunkKeyFor(cx, cy) {
    const c = clampChunkCoordinate(cx);
    const r = clampChunkCoordinate(cy);
    if (c === null || r === null) return null;
    return chunkId(c, r);
}

function finiteOr(value, fallback = 0) {
    const number = Number(value);
    return Number.isFinite(number) ? number : fallback;
}

function plannerTimeMs() {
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
    let durableLimit = Number(profile.durableLimit) || 64;
    const records = new Map();
    const durable = new Map();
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
    const counters = Object.fromEntries(CHUNK_STATES.map(s => [s, 0]));
    const transitions = [];
    const metrics = {
        updates: 0, requests: 0, generated: 0, generationFailures: 0,
        recoveries: 0, unloaded: 0, durableWrites: 0, durableHits: 0,
        prefetchedVisual: 0, jobsDispatched: 0, queueDrops: 0,
        transitions: 0, anchorPins: 0, evictions: 0,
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
        records.clear();
        durable.clear();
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
        counters[CHUNK_STATE.NOT_GENERATED] = 0;
        for (const key of CHUNK_STATES) counters[key] = 0;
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
        let record = records.get(key);
        if (record) return record;
        record = {
            key, cx, cy,
            state: CHUNK_STATE.NOT_GENERATED,
            previousState: null,
            epoch: generationEpoch,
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
        records.set(key, record);
        return record;
    }

    function transition(record, next, reason = '') {
        if (!record || record.state === next) return record;
        const allowed = CHUNK_TRANSITIONS[record.state] || [];
        if (!allowed.includes(next)) {
            throw new Error(`Invalid chunk transition ${record.state} -> ${next} for ${record.key} (${reason || 'no reason'})`);
        }
        const from = record.state;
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
        // Keep the durable envelope bounded. The oldest record is dropped only
        // when the durable cache itself overflows; the deterministic field can
        // always rebuild it later.
        if (durable.has(record.key)) durable.delete(record.key);
        durable.set(record.key, saved);
        while (durable.size > durableLimit) {
            const oldestKey = durable.keys().next().value;
            durable.delete(oldestKey);
        }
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
        record.priority = Math.max(Number(priority) || 0, record.priority || 0);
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
            let worker;
            try {
                if (typeof options.workerFactory === 'function') {
                    worker = options.workerFactory(i);
                } else {
                    worker = new Worker(new URL('./chunk-worker.js', import.meta.url), { type: 'module' });
                }
            } catch (error) {
                workersDisabled = true;
                return;
            }
            if (!worker) { workersDisabled = true; return; }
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
        if (workers.length) workersDisabled = false;
    }

    function handleWorkerFailure(entry, message) {
        if (entry.job) {
            const record = records.get(entry.job.key);
            localJob = null;
            if (record && inFlight.get(record.key)?.id === entry.job.id) {
                failGeneration(record, message);
            }
        }
        entry.busy = false;
        entry.job = null;
        // A dead worker falls back to the time-sliced local builder rather than
        // leaving progress markers stuck or blocking the camera.
        workersDisabled = true;
        try { entry.worker.terminate?.(); } catch { /* ignore */ }
        const index = workers.indexOf(entry);
        if (index >= 0) workers.splice(index, 1);
        for (const [key, job] of [...inFlight.entries()]) {
            if (workers.every(worker => worker.job?.id !== job.id)) {
                const record = records.get(key);
                inFlight.delete(key);
                if (record && record.state === CHUNK_STATE.GENERATING) failGeneration(record, message);
            }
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
        record.priority = Math.max(Number(opts.priority) || 0, record.priority || 0);
        record.activeWanted = opts.active === true;
        if (opts.render === false) record.renderWanted = false;
        else if (opts.render === true) {
            // The visual store only bakes surveyed ground; waiting for a fogged
            // chunk's render would leave the lifecycle stuck in "loading".
            const canBake = typeof options.visualResolver === 'function'
                || Boolean(frontierChunkResident(key)) || frontierChunkExplored(x, y);
            if (canBake) record.renderWanted = true;
        }
        if (opts.reason) record.reason = opts.reason;
        metrics.requests += 1;

        if (record.state === CHUNK_STATE.DURABLE && durable.has(key)) {
            const saved = durable.get(key);
            if (saved?.chunk) {
                // A durable chunk is loaded directly without a duplicate
                // generation request; deterministic data was never lost.
                metrics.durableHits += 1;
                transition(record, CHUNK_STATE.LOADING, 'durable-hit');
                recordChunkSummary(record, saved.chunk);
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
            transition(record, CHUNK_STATE.QUEUED, 'durable-metadata-only');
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
        if (record.state === CHUNK_STATE.GENERATED || record.state === CHUNK_STATE.LOADED
            || record.state === CHUNK_STATE.ACTIVE_SIMULATED || record.state === CHUNK_STATE.PARTIAL_SIMULATED
            || record.state === CHUNK_STATE.DURABLE) {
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
        if (Array.isArray(input.anchors)) {
            places = input.anchors;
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

    function inView(x, y, view) {
        if (!view) return false;
        return x >= view.left && x <= view.right && y >= view.top && y <= view.bottom;
    }

    function buildDesired(input, profileNow) {
        const centerX = Number.isFinite(input.centerX) ? input.centerX : (Number(input.center?.x) || 0);
        const centerY = Number.isFinite(input.centerY) ? input.centerY : (Number(input.center?.y) || 0);
        const left = Number.isFinite(input.left) ? input.left : centerX - (Number(input.halfW) || 64);
        const top = Number.isFinite(input.top) ? input.top : centerY - (Number(input.halfH) || 64);
        const right = Number.isFinite(input.right) ? input.right : centerX + (Number(input.halfW) || 64);
        const bottom = Number.isFinite(input.bottom) ? input.bottom : centerY + (Number(input.halfH) || 64);
        const zoom = finiteOr(input.zoom, 1);
        const tier = Number(input.renderZoomScale) > 0 && zoom / Number(input.renderZoomScale) < 0.34 ? 'far' : 'near';
        const desired = new Map();
        const add = (cx, cy, priority, active, render, reason) => {
            if (!isChunkCoordinate(cx, cy)) return;
            if (chunkFullyInLegacy(cx, cy, context.worldW, context.worldH)) return;
            const key = chunkId(cx, cy);
            const existing = desired.get(key);
            if (existing) {
                if (priority > existing.priority) {
                    existing.priority = priority;
                    existing.reason = reason;
                }
                if (active) existing.active = true;
                if (render) existing.render = true;
                return;
            }
            desired.set(key, { cx, cy, key, priority, active, render, reason, tier });
        };
        const pad = Number(input.chunkPad) || 0;
        const cx0 = clampChunkCoordinate(Math.floor(left / CHUNK_SIZE) - pad);
        const cx1 = clampChunkCoordinate(Math.ceil(right / CHUNK_SIZE) + pad);
        const cy0 = clampChunkCoordinate(Math.floor(top / CHUNK_SIZE) - pad);
        const cy1 = clampChunkCoordinate(Math.ceil(bottom / CHUNK_SIZE) + pad);
        for (let cy = cy0; cy <= cy1; cy++) {
            for (let cx = cx0; cx <= cx1; cx++) {
                const dx = (cx + 0.5) * CHUNK_SIZE - centerX;
                const dy = (cy + 0.5) * CHUNK_SIZE - centerY;
                const distance = Math.hypot(dx, dy);
                add(cx, cy, 1000 - distance * 0.05, true, true, 'viewport');
            }
        }
        // Velocity and expected direction drive the ahead-of-camera window.
        let dirX = finiteOr(input.expectedX, 0);
        let dirY = finiteOr(input.expectedY, 0);
        let speed = Math.hypot(finiteOr(input.velocityX, 0), finiteOr(input.velocityY, 0));
        if (speed > 0.05 && (Math.abs(dirX) + Math.abs(dirY) < 0.01)) {
            dirX = finiteOr(input.velocityX, 0) / speed;
            dirY = finiteOr(input.velocityY, 0) / speed;
        }
        const dirLength = Math.hypot(dirX, dirY);
        if (dirLength > 0.05) { dirX /= dirLength; dirY /= dirLength; }
        const moving = dirLength > 0.05 || speed > 0.5;
        if (moving) {
            const lead = Math.max(profileNow.prefetchLeadChunks * CHUNK_SIZE,
                Math.min(profileNow.prefetchLeadTiles * 1.8,
                    Math.max(profileNow.prefetchLeadTiles, speed * profileNow.lookaheadSeconds)));
            const aheadX = centerX + dirX * lead;
            const aheadY = centerY + dirY * lead;
            const reachX = Math.max(32, (right - left) * 0.5 + 32);
            const reachY = Math.max(32, (bottom - top) * 0.5 + 32);
            const ax0 = clampChunkCoordinate(Math.floor((aheadX - reachX) / CHUNK_SIZE));
            const ax1 = clampChunkCoordinate(Math.ceil((aheadX + reachX) / CHUNK_SIZE));
            const ay0 = clampChunkCoordinate(Math.floor((aheadY - reachY) / CHUNK_SIZE));
            const ay1 = clampChunkCoordinate(Math.ceil((aheadY + reachY) / CHUNK_SIZE));
            const candidates = [];
            for (let cy = ay0; cy <= ay1; cy++) {
                for (let cx = ax0; cx <= ax1; cx++) {
                    // The viewport already owns these chunks; spending the
                    // ahead budget on them would prefetch nothing new.
                    if (desired.has(chunkId(cx, cy))) continue;
                    const wx = (cx + 0.5) * CHUNK_SIZE;
                    const wy = (cy + 0.5) * CHUNK_SIZE;
                    const toX = wx - centerX, toY = wy - centerY;
                    const along = toX * dirX + toY * dirY;
                    if (along <= 8) continue;
                    const lateral = Math.abs(-toX * dirY + toY * dirX);
                    if (lateral > Math.max(reachX, reachY) * 1.35) continue;
                    const alignment = Math.max(0, 1 - lateral / Math.max(96, lead));
                    const priority = 500 + alignment * 320 + Math.max(0, 1 - along / Math.max(lead, 160)) * 120;
                    const legacy = chunkNeedsLegacyBlend(cx, cy, context.worldW, context.worldH);
                    candidates.push({ cx, cy, priority: priority - (legacy ? 180 : 0) });
                }
            }
            candidates.sort((a, b) => b.priority - a.priority);
            for (const candidate of candidates.slice(0, profileNow.maxAheadChunks)) {
                add(candidate.cx, candidate.cy, candidate.priority, false, false, 'ahead');
            }
        }
        // Pinned places are prepared ahead of raw movement even when the
        // player jumps across the world to one of them.
        const placeList = Array.isArray(input.places) && input.places.length
            ? input.places
            : Array.isArray(input.anchors) && input.anchors.length
                ? input.anchors : anchorsCache;
        for (const place of placeList) {
            if (!place || !validPoint(place.x, place.y)) continue;
            const cx = Math.floor(Number(place.x) / CHUNK_SIZE);
            const cy = Math.floor(Number(place.y) / CHUNK_SIZE);
            add(cx, cy, 760 + Math.min(240, Number(place.priority) || 0) * 0.1, true, inView(place.x, place.y, { left, top, right, bottom }), place.kind || 'anchor');
        }
        const player = input.player && validPoint(input.player.x, input.player.y)
            ? input.player : playerWorldPosition();
        if (player) {
            const px = Math.floor(player.x / CHUNK_SIZE);
            const py = Math.floor(player.y / CHUNK_SIZE);
            add(px, py, 900, true, false, 'player-position');
            for (let dy = -1; dy <= 1; dy++) {
                for (let dx = -1; dx <= 1; dx++) {
                    if (!dx && !dy) continue;
                    add(px + dx, py + dy, 620, false, false, 'player-neighbour');
                }
            }
        }
        const ordered = [...desired.values()].sort((a, b) => b.priority - a.priority);
        return { ordered, bounds: { left, top, right, bottom }, tier, centerX, centerY };
    }

    function unloadForBudget(frame) {
        const stateKeys = [CHUNK_STATE.LOADED, CHUNK_STATE.ACTIVE_SIMULATED, CHUNK_STATE.PARTIAL_SIMULATED];
        const loaded = [];
        for (const record of records.values()) {
            if (record.state === CHUNK_STATE.GENERATED) loaded.push(record);
            else if (stateKeys.includes(record.state)) loaded.push(record);
        }
        if (loaded.length <= profile.dataCacheLimit) return 0;
        const candidates = loaded
            .filter(record => !pinnedKeys.has(record.key) && !desiredActiveKeys.has(record.key)
                && !inFlight.has(record.key) && localJob?.record?.key !== record.key)
            .sort((a, b) => (a.priority - b.priority) || (a.lastUsedFrame - b.lastUsedFrame));
        let unloaded = 0;
        const excess = loaded.length - profile.dataCacheLimit;
        for (const record of candidates) {
            if (unloaded >= excess) break;
            saveToDurable(record, 'budget');
            // The renderer is told to drop the canvas and fog surfaces too. The
            // retention provider protects every pinned/visible key, and the
            // candidate list already excluded pinned keys.
            evictFrontierChunk(record.key);
            metrics.evictions += 1;
            unloaded += 1;
        }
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
            velocity = { x: (centerX - lastCenter.x) / elapsed, y: (centerY - lastCenter.y) / elapsed };
        }
        if (lastCenter) {
            // Exponential smoothing keeps pointer noise from flickering the
            // ahead window while keeping turns responsive.
            velocity.x = velocity.x * 0.65 + (Number.isFinite(input.velocityX) ? finiteOr(input.velocityX, 0) : velocity.x) * 0.35;
            velocity.y = velocity.y * 0.65 + (Number.isFinite(input.velocityY) ? finiteOr(input.velocityY, 0) : velocity.y) * 0.35;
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
        const desiredInfo = buildDesired({
            ...input,
            centerX, centerY,
            expectedX, expectedY,
            velocityX: velocity.x, velocityY: velocity.y,
        }, profile);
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
        const requested = [];
        let count = 0;
        for (const entry of ordered) {
            const existing = records.get(entry.key);
            if (existing) {
                if (entry.active) existing.activeWanted = true;
                if (entry.priority > existing.priority) {
                    existing.priority = entry.priority;
                    for (const item of queue) if (item.key === entry.key) item.priority = entry.priority;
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
            if (record.state === CHUNK_STATE.LOADING && record.renderWanted && !record.visualReady) {
                if (visualResidentReady(record.key)) {
                    record.visualReady = true;
                    completeLoad(record, 'render-resident-ready');
                } else if ((!visibleKeys.has(record.key) && !desiredActiveKeys.has(record.key))
                    || (typeof options.visualResolver !== 'function' && !frontierChunkExplored(record.cx, record.cy))) {
                    // The camera left before the visual bake finished, or the
                    // chunk was never surveyed in the first place. Keep the
                    // generated data loaded but stop waiting for a visual bake
                    // that cannot happen, otherwise the record would stay
                    // "loading" forever. The next visible request resumes it.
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
            durable: durable.size,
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
        getRecord: key => records.get(key) || null,
        getDurable: key => durable.get(key) || null,
        inspectState: key => records.get(key)?.state ?? CHUNK_STATE.NOT_GENERATED,
        transitionsFor: key => (records.get(key)?.stateHistory || []).slice(),
        getContext: () => context,
        getProfile: () => profile,
        pump: (budgetMs) => pump(budgetMs),
        _internals: {
            records, durable, queue, inFlight,
            saveToDurable, transition,
            setProfile: next => { profile = next; durableLimit = Number(next.durableLimit) || durableLimit; },
        },
    };
}

// ── runtime singleton, lifecycle hooks and frame input ─────────
let defaultStreamer = null;
let previousCenter = null;
let previousTime = 0;
let lastRuntimeFrame = 0;
let lastRuntimeSnapshotAt = 0;
let runtimeVelocity = { x: 0, y: 0 };
let runtimeDirection = { x: 0, y: 0 };
let lastPublishAt = 0;
let hooksAttached = false;

function createDefaultStreamer() {
    const streamer = createChunkStreamer({ useWorker: true });
    if (typeof window !== 'undefined') {
        const publish = () => {
            state.chunkStreaming = streamer.snapshot();
        };
        const timer = typeof setInterval === 'function' ? setInterval(() => {
            if (state.hasStarted || state.chunkStreaming?.total) publish();
        }, 420) : null;
        if (timer && typeof timer.unref === 'function') timer.unref();
    }
    return streamer;
}

function attachRuntimeHooks() {
    if (!defaultStreamer) return;
    setFrontierChunkObserver({
        created: chunk => defaultStreamer.onRenderCreated(chunk),
        ready: chunk => defaultStreamer.onRenderReady(chunk),
        evicted: chunk => defaultStreamer.onRenderEvicted(chunk),
    });
    setFrontierRetentionProvider(() => defaultStreamer.getPinnedKeys());
    hooksAttached = true;
}

function getDefaultStreamer() {
    if (!defaultStreamer) defaultStreamer = createDefaultStreamer();
    if (!hooksAttached) attachRuntimeHooks();
    return defaultStreamer;
}

export function resetChunkStreaming() {
    if (!defaultStreamer) {
        defaultStreamer = createDefaultStreamer();
    }
    defaultStreamer.reset();
    attachRuntimeHooks();
    previousCenter = null;
    previousTime = 0;
    runtimeVelocity = { x: 0, y: 0 };
    runtimeDirection = { x: 0, y: 0 };
    lastRuntimeSnapshotAt = 0;
    state.chunkStreaming = defaultStreamer.snapshot();
    return state.chunkStreaming;
}

export function getChunkStreamer() {
    return getDefaultStreamer();
}

export function chunkStreamingSnapshot() {
    return getDefaultStreamer().snapshot();
}

function runtimeInput(deltaSeconds = 1 / 60) {
    const canvas = state.canvas;
    const width = Math.max(1, Number(canvas?.width) || 600);
    const height = Math.max(1, Number(canvas?.height) || 900);
    const zoom = Math.max(0.001, Number(state.zoom) || 1);
    const cellPx = CELL * zoom;
    const camX = Number(state.camera?.x) || 0;
    const camY = Number(state.camera?.y) || 0;
    const left = camX / cellPx, top = camY / cellPx;
    const right = (camX + width) / cellPx;
    const bottom = (camY + height) / cellPx;
    const centerX = (left + right) * 0.5;
    const centerY = (top + bottom) * 0.5;
    const time = plannerTimeMs();
    const dt = Math.max(0.001, Math.min(0.25, Number(deltaSeconds) || 1 / 60));
    const jump = state.chunkStreamingJump === true;
    if (jump) state.chunkStreamingJump = false;
    if (!jump && previousCenter) {
        const elapsed = Math.max(0.001, Math.min(0.5, (time - previousTime) / 1000));
        const rawVx = (centerX - previousCenter.x) / elapsed;
        const rawVy = (centerY - previousCenter.y) / elapsed;
        const speed = Math.hypot(rawVx, rawVy);
        runtimeVelocity = {
            x: runtimeVelocity.x * 0.55 + rawVx * 0.45,
            y: runtimeVelocity.y * 0.55 + rawVy * 0.45,
        };
        if (speed > 2) {
            runtimeDirection = { x: rawVx / speed, y: rawVy / speed };
        } else {
            const decay = Math.exp(-dt * 0.8);
            runtimeDirection = { x: runtimeDirection.x * decay, y: runtimeDirection.y * decay };
        }
    } else if (jump) {
        runtimeVelocity = { x: 0, y: 0 };
    }
    previousCenter = { x: centerX, y: centerY };
    previousTime = time;
    const view = { left, top, right, bottom };
    return {
        frame: ++lastRuntimeFrame,
        time,
        dt,
        centerX, centerY,
        left, top, right, bottom,
        view,
        zoom,
        renderZoomScale: Number(state.renderScale) || 1,
        velocityX: runtimeVelocity.x,
        velocityY: runtimeVelocity.y,
        expectedX: runtimeDirection.x,
        expectedY: runtimeDirection.y,
        expectedDirection: runtimeDirection,
        player: playerWorldPosition({ x: centerX, y: centerY }),
        jump,
    };
}

// Called once per rendered frame from the game loop. Planning and retention
// updates are throttled to a cheap cadence; worker dispatch and the bounded
// main-thread generation slice run every frame so streaming never pauses
// during a pan.
export function updateChunkStreaming(deltaSeconds = 1 / 60) {
    if (!state.hasStarted || !state.frontier?.enabled) return null;
    const streamer = getDefaultStreamer();
    const time = plannerTimeMs();
    const input = runtimeInput(deltaSeconds);
    const canvasKey = `${state.canvas?.width || 0}x${state.canvas?.height || 0}:${Math.round((Number(state.zoom) || 1) * 1000)}`;
    const moved = !previousCenter || Math.hypot(input.centerX - (lastRuntimeCenter.x || 0), input.centerY - (lastRuntimeCenter.y || 0)) > 0.35;
    if (!moved && streamer['_lastCanvasKey'] === canvasKey && time - lastPublishAt < 120) {
        // Still pump worker dispatch / one generation slice while the camera
        // rests so a paused map finishes its visible data and recovery retries.
        streamer.pump(streamer.getProfile().generationSliceMs);
        return null;
    }
    streamer['_lastCanvasKey'] = canvasKey;
    lastRuntimeCenter = { x: input.centerX, y: input.centerY };
    const result = streamer.update(input);
    if (time - lastRuntimeSnapshotAt > 180) {
        state.chunkStreaming = streamer.snapshot();
        lastRuntimeSnapshotAt = time;
    }
    lastPublishAt = time;
    return result;
}

let lastRuntimeCenter = { x: 0, y: 0 };

// Camera jump helper: any signed world tile can be the new view centre.
export function rememberStreamingJump() {
    previousCenter = null;
    runtimeVelocity = { x: 0, y: 0 };
    state.chunkStreamingJump = true;
}
