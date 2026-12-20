// ═══════════════════════════════════════════════════════════════
//  CHUNK STREAMER — runtime singleton, frame input and public facade
//
//  The implementation is split into testable modules:
//  chunk-planning.js (device budget, places, geometry, plan),
//  chunk-lifecycle.js (states and transitions), chunk-cache.js (bounded
//  records and durable payloads) and chunk-execution.js (worker/local builder,
//  update loop and persistence). This module wires the runtime hooks, computes
//  live frame input and exposes the stable public API used by the game.
// ═══════════════════════════════════════════════════════════════

import { state } from '../core/state.js';
import { CELL } from '../core/config.js';
import { detectDeviceProfile, playerWorldPosition } from './chunk-planning.js';
import {
    setFrontierChunkObserver, setFrontierRetentionProvider, setFrontierPrefetchProvider,
} from './chunk-store.js';
import { createChunkStreamer, plannerTimeMs } from './chunk-execution.js';
import { notifyChunkUnloaded, parseChunkId } from './chunk-persistence.js';
import {
    queueFrontierMaterialization, queueVisibleFrontierMaterialization, advanceFrontierMaterialization,
    syncFrontierChunkToRegional, resetFrontierMaterializationQueue,
} from '../systems/frontier-materialization.js';

export {
    CHUNK_STATE, CHUNK_STATES, CHUNK_TRANSITIONS,
} from './chunk-lifecycle.js';
export {
    detectDeviceProfile, playerWorldPosition, collectImportantPlaces,
    collectRetentionAnchors, chunkFullyInLegacy, chunkNeedsLegacyBlend,
} from './chunk-planning.js';
export { createChunkStreamer } from './chunk-execution.js';

// ── runtime singleton, lifecycle hooks and frame input ─────────
let defaultStreamer = null;
let previousCenter = null;
let previousTime = 0;
let lastRuntimeFrame = 0;
let lastRuntimeSnapshotAt = 0;
let runtimeVelocity = { x: 0, y: 0 };
let runtimeDirection = { x: 0, y: 0 };
let lastPublishAt = 0;
let lastRuntimeCanvasKey = '';
let lastDeviceSignature = '';
let runtimeProfile = null;
let lastRuntimeCenter = { x: 0, y: 0 };
// Frontier materialisation waits until the camera has rested. Newly rendered
// chunks are queued immediately by the streamer observer, but resolving them
// (and the resumable visible-chunk rescan) runs on settled frames so a pan
// across the frontier never spends its frame budget on settlement work.
const FRONTIER_SETTLE_MS = 220;
let lastCameraMoveAt = -Infinity;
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
        created: chunk => {
            defaultStreamer.onRenderCreated(chunk);
            // An explored frontier chunk entering the render window is resolved
            // from the regional ledger in a bounded per-frame queue.
            if (Number.isFinite(Number(chunk?.cx)) && Number.isFinite(Number(chunk?.cy))) {
                queueFrontierMaterialization(chunk.cx, chunk.cy);
            }
        },
        ready: chunk => {
            defaultStreamer.onRenderReady(chunk);
            if (Number.isFinite(Number(chunk?.cx)) && Number.isFinite(Number(chunk?.cy))) {
                queueFrontierMaterialization(chunk.cx, chunk.cy);
            }
        },
        evicted: chunk => {
            defaultStreamer.onRenderEvicted(chunk);
            // Fold player changes back into the regional ledger before the
            // unload path marks the chunk dirty for persistence.
            if (Number.isFinite(Number(chunk?.cx)) && Number.isFinite(Number(chunk?.cy))) {
                syncFrontierChunkToRegional(chunk.cx, chunk.cy);
            }
            // An unloaded chunk is remembered as dirty; the application shell
            // persists changed chunks in one deferred batch (see main.js).
            const point = Number.isFinite(Number(chunk?.cx)) && Number.isFinite(Number(chunk?.cy))
                ? { cx: Number(chunk.cx), cy: Number(chunk.cy) } : parseChunkId(chunk?.key);
            if (point) notifyChunkUnloaded(point.cx, point.cy);
        },
    });
    setFrontierRetentionProvider(() => defaultStreamer.getPinnedKeys());
    setFrontierPrefetchProvider(() => defaultStreamer.getLivePrefetchPlan());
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
    lastRuntimeCanvasKey = '';
    lastRuntimeCenter = { x: 0, y: 0 };
    resetFrontierMaterializationQueue();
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
    const deviceSignature = [
        Number(state.renderScale) || 1,
        state.settings?.renderScale ?? '',
        state.settings?.forestPerformance === true ? 'forest' : 'full',
        Number(globalThis.navigator?.hardwareConcurrency) || 0,
        Number(globalThis.navigator?.deviceMemory) || 0,
    ].join('|');
    if (deviceSignature !== lastDeviceSignature) {
        lastDeviceSignature = deviceSignature;
        runtimeProfile = detectDeviceProfile();
    }
    const moved = Math.hypot(input.centerX - lastRuntimeCenter.x, input.centerY - lastRuntimeCenter.y) > 0.05;
    const viewChanged = canvasKey !== lastRuntimeCanvasKey;
    if (moved || viewChanged) lastCameraMoveAt = time;
    const frontierSettled = time - lastCameraMoveAt >= FRONTIER_SETTLE_MS;
    if (!moved && !viewChanged && time - lastPublishAt < 120) {
        // Still pump worker dispatch / one generation slice while the camera
        // rests so a paused map finishes its visible data and recovery retries.
        streamer.pump(streamer.getProfile().generationSliceMs);
        // When the camera rests, the survey queue finishes revealing the trail;
        // rescan visible chunks so that freshly explored land still resolves.
        // Both calls are budgeted per frame.
        if (frontierSettled) {
            queueVisibleFrontierMaterialization();
            advanceFrontierMaterialization(1.2);
        }
        return null;
    }
    lastRuntimeCanvasKey = canvasKey;
    lastRuntimeCenter = { x: input.centerX, y: input.centerY };
    input.profile = runtimeProfile || detectDeviceProfile();
    const result = streamer.update(input);
    // Resolve frontier chunks only after the camera has settled. While the
    // player pans, observer-created chunks wait in the bounded queue, so the
    // pan frame never pays settlement cost.
    if (frontierSettled) {
        queueVisibleFrontierMaterialization();
        advanceFrontierMaterialization(1.4);
    }
    if (time - lastRuntimeSnapshotAt > 180) {
        state.chunkStreaming = streamer.snapshot();
        lastRuntimeSnapshotAt = time;
    }
    lastPublishAt = time;
    return result;
}

// Camera jump helper: any signed world tile can be the new view centre.
export function rememberStreamingJump() {
    previousCenter = null;
    runtimeVelocity = { x: 0, y: 0 };
    state.chunkStreamingJump = true;
}
