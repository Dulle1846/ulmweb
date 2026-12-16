// Shipped frame ledger. The game loop records one presented frame per rendered
// tick into a fixed Float64Array. The same array is available to the in-game
// performance panel and to browser proofs; no object is created per frame and
// the recorder is part of the product, not a test branch in the render loop.
//
// The scheduler ledger records every requestAnimationFrame callback, including
// callbacks that decide not to render. A missed vsync therefore stays visible
// even when no frame follows it before the gesture ends.

const CAPACITY = 2400;
export const FRAME_STRIDE = 18;
const frames = new Float64Array(CAPACITY * FRAME_STRIDE);
const rafTicks = new Float64Array(CAPACITY);
let frameCount = 0;
let rafCount = 0;
let active = false;
let lastPresentedAt = 0;
let lastRenderedAt = 0;

export function beginFrameLedger() {
    frameCount = 0;
    rafCount = 0;
    lastPresentedAt = 0;
    lastRenderedAt = 0;
    active = true;
}

export function stopFrameLedger() {
    active = false;
    return { count: frameCount, stride: FRAME_STRIDE, samples: frames, rafCount, rafTicks };
}

export function isFrameLedgerActive() {
    return active;
}

// Called at the top of every animation callback. One array write, no object.
export function recordSchedulerTick(timestamp) {
    if (!active || rafCount >= CAPACITY) return;
    rafTicks[rafCount++] = timestamp;
}

// Called after the world draw. The arguments are primitives so the hot path
// allocates nothing. `metric` is the state object only to read plain numbers.
export function recordFrame(timestamp, metric) {
    if (!active || frameCount >= CAPACITY) return;
    const presentedAt = performance.now();
    const renderedGap = lastPresentedAt ? Math.max(0, presentedAt - lastPresentedAt) : 0;
    const rafGap = lastRenderedAt ? Math.max(0, timestamp - lastRenderedAt) : 0;
    lastPresentedAt = presentedAt;
    lastRenderedAt = timestamp;
    const offset = frameCount * FRAME_STRIDE;
    frames[offset] = timestamp;
    frames[offset + 1] = Math.round(presentedAt * 1000) / 1000;
    frames[offset + 2] = Math.round(renderedGap * 1000) / 1000;
    frames[offset + 3] = Math.round(rafGap * 1000) / 1000;
    frames[offset + 4] = Math.round((Number(metric.lastDrawMs) || 0) * 1000) / 1000;
    frames[offset + 5] = Math.round((Number(metric.lastWorldDrawMs) || 0) * 1000) / 1000;
    frames[offset + 6] = Math.round((Number(metric.lastSimulationMs) || 0) * 1000) / 1000;
    frames[offset + 7] = Math.round((Number(metric.lastUiRenderMs) || 0) * 1000) / 1000;
    frames[offset + 8] = Math.round((Number(metric.terrainBuildThisFrame) || 0) * 1000) / 1000;
    frames[offset + 9] = Number(metric.tick) || 0;
    frames[offset + 10] = Number(metric.dayOfYear) || 0;
    frames[offset + 11] = Number(metric.seasonIndex) || 0;
    frames[offset + 12] = Math.round((Number(metric.zoom) || 0) * 1000) / 1000;
    frames[offset + 13] = document.body.classList.contains("ui-modal-open") ? 1 : 0;
    frames[offset + 14] = metric.isPaused === true ? 1 : 0;
    frames[offset + 15] = metric.mapPanning === true ? 1 : 0;
    frames[offset + 16] = Math.round((Number(metric.lastChunkPruneMs) || 0) * 1000) / 1000;
    frames[offset + 17] = Math.round((Number(metric.lastSaveBakeMs) || 0) * 1000) / 1000;
    // A phase belongs to the frame that paid it. Clearing here stops a long
    // prune or save from being attributed to every later frame.
    metric.lastChunkPruneMs = 0;
    metric.lastSaveBakeMs = 0;
    frameCount += 1;
}
