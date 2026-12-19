// Regression tests for the Prompt 4 streamer lifecycle. The worker failure
// tests cover a crashed worker abandoning an in-flight main-thread slice, a
// worker-reported error retiring that worker, and a failure in a two-worker
// pool tearing down every worker and retrying both jobs locally. The loading
// tests cover records that stayed in "loading" forever after returning home
// (a data-only record pushed into LOADING by a prefetched visual bake, and a
// loading anchor whose visual bake cannot finish off-screen), a visible
// loading chunk that waits for its in-progress bake and then leaves, and a
// defensive payload-less loading record that is parked instead of matching no
// refresh branch. Three more cases pin the pool init failure (a worker whose
// init throws disables the pool without creating or keeping another worker), a
// worker factory failure on a later worker (the pool stops and terminates the
// workers it already built) and the durable-hit ordering (the generated payload
// is recorded before the record enters loading, so the refresh-loop comment is
// literally true). Every case fails against its pre-fix tree.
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

test("a failure in a two-worker pool tears down every worker and retries both jobs locally", async () => {
    const clock = { t: 90000 };
    const created = [];
    const terminated = [];
    const streamer = createChunkStreamer({
        context: CONTEXT, useWorker: true, now: () => clock.t,
        deviceProfile: profile({ workerCount: 2 }), visualResolver: () => true,
        generate: (cx, cy) => makeChunk(cx, cy),
        workerFactory: () => {
            const worker = readyWorker(() => {});
            worker.terminate = () => { terminated.push(worker); };
            created.push(worker);
            return worker;
        },
    });
    streamer.requestChunk(30, 30, { render: false, active: true, frame: 1, reason: "pool-a" });
    streamer.requestChunk(31, 31, { render: false, active: true, frame: 2, reason: "pool-b" });
    streamer.pump(4);
    await flush();
    streamer.pump(4);
    const busy = streamer.snapshot();
    assert.equal(created.length, 2, "the pool creates both workers");
    assert.equal(busy.workers.length, 2, "both workers are in the pool");
    assert.equal(busy.counts.generating, 2, "both workers hold a job");

    // One worker crashes while its sibling is still busy with the other job.
    created[0].listeners.error?.({ message: "worker crashed" });
    const down = streamer.snapshot();
    assert.equal(down.workersDisabled, true, "the pool is disabled after a worker failure");
    assert.equal(down.workers.length, 0, "no live worker may stay in the pool snapshot");
    assert.equal(terminated.length, 2, "every worker in the pool is terminated");
    assert.ok(terminated.includes(created[0]) && terminated.includes(created[1]), "both workers were terminated");

    clock.t += 200;
    streamer.requestChunk(30, 30, { render: false, active: true, frame: 3, reason: "retry-a" });
    streamer.requestChunk(31, 31, { render: false, active: true, frame: 4, reason: "retry-b" });
    for (let i = 0; i < 10; i++) streamer.pump(4);
    const snap = streamer.snapshot();
    const done = state => state === CHUNK_STATE.ACTIVE_SIMULATED || state === CHUNK_STATE.PARTIAL_SIMULATED;
    assert.ok(done(snap.states["30,30"]?.state), `the first worker's chunk must recover locally, got ${snap.states["30,30"]?.state}`);
    assert.ok(done(snap.states["31,31"]?.state), `the sibling worker's chunk must recover locally, got ${snap.states["31,31"]?.state}`);
    assert.equal(snap.counts.generating, 0, "no chunk may remain stuck in generating");
    assert.equal(snap.counts["failed-recoverable"], 0, "no chunk stays failed after recovery");
    assert.equal(snap.metrics.jobsDispatched, 2, "only the two initial pool jobs were dispatched to workers");
    assert.equal(snap.metrics.generationFailures, 2, "both in-flight pool jobs failed with the pool");
    assert.equal(snap.localGenerating, false, "the local builder finishes both retries");
    assert.equal(snap.states["30,30"].checksum, makeChunk(30, 30).checksum, "the first recovered chunk keeps its deterministic checksum");
    assert.equal(snap.states["31,31"].checksum, makeChunk(31, 31).checksum, "the second recovered chunk keeps its deterministic checksum");
});

test("a visible loading chunk stays loading only while its bake is in progress, then leaves", () => {
    const clock = { t: 91000 };
    let bakeReady = false;
    const streamer = createChunkStreamer({
        context: CONTEXT, useWorker: false, now: () => clock.t,
        deviceProfile: profile(), visualResolver: () => bakeReady,
        generate: (cx, cy) => makeChunk(cx, cy),
    });
    // (8,8) is centered in the viewport, so its bake is wanted and visible.
    streamer.requestChunk(8, 8, { render: true, active: true, frame: 1, reason: "viewport" });
    streamer.pump(4);
    assert.equal(streamer.inspectState("8,8"), CHUNK_STATE.LOADING);
    // The bake is still in progress for visible ground: the record is allowed
    // to wait in LOADING across refreshes while the camera stays on it.
    for (let i = 0; i < 3; i++) {
        clock.t += 16;
        streamer.update({ ...frameInput(272, 272), frame: 10 + i, time: clock.t });
        assert.equal(streamer.inspectState("8,8"), CHUNK_STATE.LOADING, "a visible chunk waits for its in-progress bake");
    }
    // Once the bake arrives on the next refresh, the record leaves LOADING.
    bakeReady = true;
    clock.t += 16;
    streamer.update({ ...frameInput(272, 272), frame: 20, time: clock.t });
    const snap = streamer.snapshot();
    const state = snap.states["8,8"]?.state;
    assert.ok(state === CHUNK_STATE.ACTIVE_SIMULATED || state === CHUNK_STATE.PARTIAL_SIMULATED,
        `the visible loading chunk must finish once its bake is resident, got ${state}`);
    assert.equal(snap.counts.loading, 0, "no record may stay in loading after its bake arrived");
});

test("a payload-less loading record is parked instead of staying in loading", () => {
    const clock = { t: 92000 };
    const streamer = createChunkStreamer({
        context: CONTEXT, useWorker: false, now: () => clock.t,
        deviceProfile: profile(), visualResolver: () => false,
        generate: (cx, cy) => makeChunk(cx, cy),
    });
    streamer.requestChunk(8, 8, { render: true, active: true, frame: 1, reason: "viewport" });
    streamer.pump(4);
    const record = streamer.getRecord("8,8");
    assert.equal(record.state, CHUNK_STATE.LOADING);
    // No request path enters LOADING without the generated payload. Simulate
    // that defensive state to pin the refresh guarantee: a payload-less
    // loading record must leave LOADING on the next refresh instead of
    // matching no branch and waiting there forever.
    record.data = null;
    clock.t += 16;
    streamer.update({ ...frameInput(272, 272), frame: 2, time: clock.t });
    assert.notEqual(record.state, CHUNK_STATE.LOADING, "a payload-less loading record must leave loading on refresh");
    assert.equal(record.state, CHUNK_STATE.DURABLE, "a payload-less loading record is parked as durable metadata");
    assert.notEqual(streamer.inspectState("8,8"), CHUNK_STATE.LOADING, "the payload-less record is not loading after the refresh");
    // The next request re-generates the parked record and completes normally.
    streamer.requestChunk(8, 8, { render: false, active: true, frame: 3, reason: "re-request" });
    for (let i = 0; i < 24; i++) streamer.pump(4);
    const recovered = streamer.inspectState("8,8");
    assert.ok(recovered === CHUNK_STATE.ACTIVE_SIMULATED || recovered === CHUNK_STATE.PARTIAL_SIMULATED,
        `the parked record must regenerate on its next request, got ${recovered}`);
    assert.equal(record.checksum, makeChunk(8, 8).checksum, "the regenerated chunk is deterministic");
});

test("a worker init failure disables the pool without creating or keeping another worker", async () => {
    const clock = { t: 93000 };
    const created = [];
    const terminated = [];
    const streamer = createChunkStreamer({
        context: CONTEXT, useWorker: true, now: () => clock.t,
        deviceProfile: profile({ workerCount: 2 }), visualResolver: () => true,
        generate: (cx, cy) => makeChunk(cx, cy),
        workerFactory: (index) => {
            created.push(index);
            if (index === 0) {
                return {
                    addEventListener() {},
                    postMessage(message) {
                        if (message.type === "init") throw new Error("simulated worker init failure");
                    },
                    terminate() { terminated.push(index); },
                };
            }
            const worker = readyWorker((self, message) => {
                if (message.type === "generate") {
                    queueMicrotask(() => self.listeners.message?.({
                        data: { type: "result", id: message.id, epoch: message.epoch, key: message.key, chunk: makeChunk(30, 30) },
                    }));
                }
            });
            const baseTerminate = worker.terminate;
            worker.terminate = () => { terminated.push(index); baseTerminate.call(worker); };
            return worker;
        },
    });
    streamer.requestChunk(30, 30, { render: false, active: true, frame: 1, reason: "init-failure" });
    streamer.pump(4);
    await flush();
    streamer.pump(4);
    const snap = streamer.snapshot();
    assert.equal(snap.workersDisabled, true, "an init failure must disable the worker pool");
    assert.equal(snap.workers.length, 0, "no live worker may stay in the pool snapshot");
    assert.deepEqual(created, [0], "the pool must stop creating workers after an init failure");
    assert.deepEqual(terminated, [0], "the failed worker is terminated exactly once");
    const state = snap.states["30,30"]?.state;
    assert.ok(state === CHUNK_STATE.ACTIVE_SIMULATED || state === CHUNK_STATE.PARTIAL_SIMULATED,
        `the queued chunk must recover on the local builder, got ${state}`);
    assert.equal(snap.metrics.jobsDispatched, 0, "no job is dispatched to a worker after an init failure");
    assert.equal(snap.metrics.generationFailures, 0, "the init failure does not fail a chunk");
    assert.equal(snap.counts.generating + snap.counts.loading + snap.counts["failed-recoverable"], 0,
        "no chunk may stay stuck after the init failure");
});

test("a worker factory failure disables the pool and terminates every worker created before it", async () => {
    const clock = { t: 95000 };
    const created = [];
    const terminated = [];
    const streamer = createChunkStreamer({
        context: CONTEXT, useWorker: true, now: () => clock.t,
        deviceProfile: profile({ workerCount: 3 }), visualResolver: () => true,
        generate: (cx, cy) => makeChunk(cx, cy),
        workerFactory: (index) => {
            created.push(index);
            if (index === 1) throw new Error("simulated worker construction failure");
            return {
                addEventListener() {},
                postMessage() {},
                terminate() { terminated.push(index); },
            };
        },
    });
    streamer.requestChunk(30, 30, { render: false, active: true, frame: 1, reason: "factory-failure" });
    streamer.pump(4);
    await flush();
    streamer.pump(4);
    const snap = streamer.snapshot();
    assert.equal(snap.workersDisabled, true, "a factory failure must disable the worker pool");
    assert.equal(snap.workers.length, 0, "no live worker may stay in the pool snapshot");
    assert.deepEqual(created, [0, 1], "the pool stops creating workers after the failing one");
    assert.deepEqual(terminated, [0], "the worker created before the failure is terminated");
    const state = snap.states["30,30"]?.state;
    assert.ok(state === CHUNK_STATE.ACTIVE_SIMULATED || state === CHUNK_STATE.PARTIAL_SIMULATED,
        `the queued chunk must recover on the local builder, got ${state}`);
    assert.equal(snap.metrics.jobsDispatched, 0, "no job is dispatched to a worker after a factory failure");
    assert.equal(snap.counts.generating + snap.counts.loading + snap.counts["failed-recoverable"], 0,
        "no chunk may stay stuck after the factory failure");
});

test("a durable hit records its payload before the record enters loading", () => {
    const clock = { t: 94000 };
    const streamer = createChunkStreamer({
        context: CONTEXT, useWorker: false, now: () => clock.t,
        deviceProfile: profile(), visualResolver: () => false,
        generate: (cx, cy) => makeChunk(cx, cy),
    });
    // Generate (30,30) as data-only, then evict its render so the streamer
    // saves it as a durable payload and releases the arrays.
    streamer.requestChunk(30, 30, { render: false, active: true, frame: 1, reason: "durable-source" });
    streamer.pump(4);
    streamer.onRenderEvicted({ key: "30,30", cx: 30, cy: 30, tier: "far" });
    assert.equal(streamer.inspectState("30,30"), CHUNK_STATE.DURABLE, "the chunk is parked in durable storage");
    const record = streamer.getRecord("30,30");
    assert.equal(record.data, null, "the durable record released its heavy payload");

    // Observe the record exactly when each transition is recorded. Entering
    // LOADING must already find the generated payload in place, so the
    // refresh-loop comment (every request path records the payload before a
    // record enters LOADING) holds in the code order, not only in effect.
    const observed = [];
    const history = record.stateHistory;
    const push = history.push.bind(history);
    history.push = entry => {
        if (entry.to === CHUNK_STATE.LOADING) {
            observed.push({ data: record.data, summary: record.summary, checksum: record.checksum });
        }
        return push(entry);
    };
    streamer.requestChunk(30, 30, { render: true, active: true, frame: 2, reason: "durable-hit" });
    history.push = push;

    const expected = makeChunk(30, 30);
    assert.equal(observed.length, 1, "the durable hit enters loading exactly once");
    assert.notEqual(observed[0].data, null, "the generated payload must be recorded before the record enters loading");
    assert.equal(observed[0].checksum, expected.checksum, "the payload in loading carries the generated checksum");
    assert.notEqual(observed[0].summary, null, "the payload in loading carries the chunk summary");
    const snap = streamer.snapshot();
    assert.equal(snap.metrics.durableHits, 1, "the request was served from the durable cache");
    assert.equal(snap.counts.loading, 0, "the durable hit leaves loading for its render wait");
    const state = streamer.inspectState("30,30");
    assert.ok(state === CHUNK_STATE.ACTIVE_SIMULATED || state === CHUNK_STATE.PARTIAL_SIMULATED,
        `the durable hit must finish loaded with its payload, got ${state}`);
    assert.equal(snap.states["30,30"].checksum, expected.checksum, "the rehydrated chunk keeps its deterministic checksum");
});
