// Regression tests for the Prompt 4 streamer lifecycle. The first two cover
// worker failure recovery: a worker crash abandoned an in-flight main-thread
// slice (leaving its chunk stuck in "generating"), and a worker that reported
// a failed chunk kept its job loop on the same broken worker until the retry
// budget was spent, never falling back to the local builder. The last two
// cover records that stayed in "loading" forever after returning home: a
// data-only record pushed into LOADING by a prefetched visual bake, and a
// loading anchor whose visual bake cannot finish off-screen. Every case fails
// against the pre-fix tree.
import test from "node:test";
import assert from "node:assert/strict";
import { createChunkStreamer, CHUNK_STATE } from "../../js/world/chunk-streamer.js";

const CONTEXT = { seed: 424242, worldW: 176, worldH: 176, sea: 0.33, generatorVersion: 2, worldOptions: { __normalized: true } };

function profile(overrides = {}) {
    return {
        tier: "test",
        workerCount: 1,
        nearLimit: 32, farLimit: 110, totalLimit: 140,
        dataCacheLimit: 64, durableLimit: 64, recordLimit: 160,
        prefetchLeadChunks: 2, prefetchLeadTiles: 96,
        lookaheadSeconds: 0.55, maxAheadChunks: 3,
        maxRequestsPerUpdate: 64, maxQueue: 64,
        generationSliceMs: 4, memoryBudgetMb: 48,
        ...overrides,
    };
}

function makeChunk(cx, cy) {
    return {
        cx, cy,
        arrays: { height: new Float32Array([0.4, 0.5, 0.6, 0.7]), biome: new Uint8Array([1, 1, 2, 2]) },
        summary: { cx, cy, biome: "meadow", land: 4 },
        checksum: (cx * 73856093) ^ (cy * 19349663),
    };
}

function frameInput(centerX, centerY, extra = {}) {
    return {
        centerX, centerY,
        left: centerX - 20, right: centerX + 20,
        top: centerY - 20, bottom: centerY + 20,
        halfW: 20, halfH: 20,
        zoom: 1,
        velocityX: 0, velocityY: 0,
        expectedX: 0, expectedY: 0,
        player: { x: centerX, y: centerY },
        anchors: [], places: [],
        ...extra,
    };
}

function readyWorker(post) {
    return {
        listeners: {},
        addEventListener(type, fn) { this.listeners[type] = fn; },
        postMessage(message) {
            if (message.type === "init") {
                queueMicrotask(() => this.listeners.message?.({ data: { type: "ready", epoch: message.epoch } }));
                return;
            }
            post(this, message);
        },
        terminate() {},
    };
}

const flush = () => new Promise(done => setTimeout(done, 0));

test("worker crash keeps the main-thread blend chunk running instead of stranding it in generating", async () => {
    const clock = { t: 50000 };
    const streamer = createChunkStreamer({
        context: CONTEXT, useWorker: true, now: () => clock.t,
        deviceProfile: profile(), visualResolver: () => true,
        workerFactory: () => readyWorker((worker, message) => {
            if (message.type === "generate") {
                queueMicrotask(() => worker.listeners.error?.({ message: "worker crashed" }));
            }
        }),
    });
    // (5,5) touches the legacy blend ring, so it runs on the time-sliced local
    // builder. (8,8) is open field and is dispatched to the worker.
    streamer.requestChunk(5, 5, { render: false, active: true, frame: 1, reason: "legacy-local" });
    streamer.requestChunk(8, 8, { render: false, active: true, frame: 2, reason: "open-worker" });
    streamer.pump(0.02);
    await flush();
    streamer.pump(0.02);
    await flush();
    assert.equal(streamer.inspectState("8,8"), CHUNK_STATE.FAILED_RECOVERABLE, "the worker job fails into the recoverable state");
    assert.equal(streamer.snapshot().workersDisabled, true, "the crashed worker is disabled");
    assert.equal(streamer.inspectState("5,5"), CHUNK_STATE.GENERATING, "the local slice was in flight when the worker crashed");

    clock.t += 200;
    streamer.requestChunk(8, 8, { render: false, active: true, frame: 3, reason: "retry" });
    for (let i = 0; i < 400; i++) {
        streamer.pump(4);
        const snap = streamer.snapshot();
        const local = snap.states["5,5"]?.state;
        const worker = snap.states["8,8"]?.state;
        const localDone = local === CHUNK_STATE.ACTIVE_SIMULATED || local === CHUNK_STATE.PARTIAL_SIMULATED;
        const workerDone = worker === CHUNK_STATE.ACTIVE_SIMULATED || worker === CHUNK_STATE.PARTIAL_SIMULATED;
        if (localDone && workerDone) break;
    }
    const snap = streamer.snapshot();
    const done = state => state === CHUNK_STATE.ACTIVE_SIMULATED || state === CHUNK_STATE.PARTIAL_SIMULATED;
    assert.ok(done(snap.states["5,5"]?.state), `the local blend chunk must finish after the worker crash, got ${snap.states["5,5"]?.state}`);
    assert.ok(done(snap.states["8,8"]?.state), `the crashed worker chunk must recover on the local builder, got ${snap.states["8,8"]?.state}`);
    assert.equal(snap.counts.generating, 0, "no chunk may remain stuck in generating");
    assert.equal(snap.localGenerating, false, "the local builder must finish its job");
    assert.equal(snap.metrics.generationFailures, 1, "only the worker job failed");
    assert.ok(snap.metrics.generated >= 2, "both chunks were generated exactly through the recovery path");
});

test("a worker-reported generation error retires that worker and retries on the local builder", async () => {
    const clock = { t: 60000 };
    const streamer = createChunkStreamer({
        context: CONTEXT, useWorker: true, now: () => clock.t,
        deviceProfile: profile(), visualResolver: () => true,
        generate: (cx, cy) => makeChunk(cx, cy),
        workerFactory: () => readyWorker((worker, message) => {
            if (message.type === "generate") {
                queueMicrotask(() => worker.listeners.message?.({
                    data: { type: "error", id: message.id, epoch: message.epoch, key: message.key, message: "simulated worker generation error" },
                }));
            }
        }),
    });
    streamer.requestChunk(30, 30, { render: false, active: true, frame: 1, reason: "worker-error" });
    streamer.pump(4);
    await flush();
    streamer.pump(4);
    await flush();
    assert.equal(streamer.inspectState("30,30"), CHUNK_STATE.FAILED_RECOVERABLE, "the first worker error is recoverable");
    assert.equal(streamer.getRecord("30,30").attempts, 1);
    assert.equal(streamer.snapshot().metrics.generationFailures, 1);

    clock.t += 200;
    streamer.requestChunk(30, 30, { render: false, active: true, frame: 2, reason: "retry" });
    streamer.pump(4);
    await flush();
    streamer.pump(4);
    const snap = streamer.snapshot();
    const recovered = [CHUNK_STATE.ACTIVE_SIMULATED, CHUNK_STATE.PARTIAL_SIMULATED].includes(snap.states["30,30"]?.state);
    assert.ok(recovered, `the retry must succeed on the local builder, got ${snap.states["30,30"]?.state}`);
    assert.equal(snap.workersDisabled, true, "the worker that reported a failed chunk is retired");
    assert.equal(snap.workers.length, 0, "no broken worker stays in the pool");
    assert.equal(snap.metrics.jobsDispatched, 1, "the failed chunk is not sent to the same broken worker again");
    assert.equal(snap.metrics.generationFailures, 1, "the local fallback succeeds on the first retry");
    assert.equal(snap.counts["failed-recoverable"], 0, "no chunk stays failed after recovery");
    assert.ok(snap.states["30,30"].checksum === makeChunk(30, 30).checksum, "the recovered chunk keeps the deterministic checksum");
});

test("a prefetched visual bake never strands a data-only chunk in loading", () => {
    const clock = { t: 70000 };
    const streamer = createChunkStreamer({
        context: CONTEXT, useWorker: false, now: () => clock.t,
        deviceProfile: profile(), visualResolver: () => true,
        generate: (cx, cy) => makeChunk(cx, cy),
    });
    // A data-only chunk finishes in a loaded state.
    streamer.requestChunk(8, 8, { render: false, active: false, frame: 1, reason: "ahead" });
    streamer.pump(4);
    assert.equal(streamer.inspectState("8,8"), CHUNK_STATE.PARTIAL_SIMULATED);

    // The visual store may prefetch a bake for any explored chunk. The record
    // is not waiting for it, so creating the bake must not move it to LOADING.
    streamer.onRenderCreated({ key: "8,8", cx: 8, cy: 8, tier: "far" });
    assert.equal(streamer.inspectState("8,8"), CHUNK_STATE.PARTIAL_SIMULATED,
        "a prefetched bake must not push a data-only record into loading");
    streamer.onRenderReady({ key: "8,8", cx: 8, cy: 8, tier: "far" });
    assert.equal(streamer.inspectState("8,8"), CHUNK_STATE.PARTIAL_SIMULATED);
    assert.equal(streamer.getRecord("8,8").visualReady, true, "the prefetched bake is still recorded as ready");
});

test("a loading anchor whose bake cannot finish off-screen completes its load", () => {
    const clock = { t: 80000 };
    const streamer = createChunkStreamer({
        context: CONTEXT, useWorker: false, now: () => clock.t,
        deviceProfile: profile(), visualResolver: () => false,
        generate: (cx, cy) => makeChunk(cx, cy),
    });
    // (8,8) is generated for a render request but its visual bake never becomes
    // resident, so the record waits in LOADING for the render.
    streamer.requestChunk(8, 8, { render: true, active: true, frame: 1, reason: "viewport" });
    streamer.pump(4);
    assert.equal(streamer.inspectState("8,8"), CHUNK_STATE.LOADING);

    // The camera jumps home into the legacy rectangle, so no viewport chunk
    // is requested; the old chunk stays an important place (anchor), so it
    // remains in the active set but is no longer in the viewport.
    const anchor = { id: "place:far", kind: "settlement", label: "Far Place", x: 8 * 32 + 16, y: 8 * 32 + 16, priority: 1200, chunkKey: "8,8" };
    for (let i = 0; i < 6; i++) {
        clock.t += 16;
        const result = streamer.update({
            ...frameInput(88, 88, { anchors: [anchor], places: [anchor], jump: i === 0 }),
            frame: 10 + i, time: clock.t,
        });
        assert.equal(result.planned, 1, "only the anchor chunk is planned at home");
    }
    const snap = streamer.snapshot();
    const state = streamer.inspectState("8,8");
    assert.ok(state === CHUNK_STATE.ACTIVE_SIMULATED || state === CHUNK_STATE.PARTIAL_SIMULATED,
        `the off-screen loading anchor must finish loading, got ${state}`);
    assert.equal(snap.counts.loading, 0, "no record may stay in loading after the camera left");
    assert.equal(streamer.getRecord("8,8").activeWanted, true, "the anchor chunk stays marked active");
});
