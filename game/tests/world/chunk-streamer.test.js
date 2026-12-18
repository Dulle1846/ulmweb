import test from "node:test";
import assert from "node:assert/strict";
import {
    CHUNK_STATE, CHUNK_STATES, CHUNK_TRANSITIONS,
    createChunkStreamer, detectDeviceProfile,
    chunkFullyInLegacy, chunkNeedsLegacyBlend,
} from "../../js/world/chunk-streamer.js";

const CONTEXT = { seed: 424242, worldW: 176, worldH: 176, sea: 0.33, generatorVersion: 2, worldOptions: { __normalized: true } };

function profile(overrides = {}) {
    return {
        tier: "test",
        workerCount: 1,
        nearLimit: 32, farLimit: 110, totalLimit: 140,
        dataCacheLimit: 64, durableLimit: 64,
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

function settle(streamer, input, clock, { maxFrames = 200, onFrame = null } = {}) {
    for (let i = 0; i < maxFrames; i++) {
        clock.t += 16;
        const result = streamer.update({ ...input, frame: i + 1, time: clock.t });
        if (onFrame) onFrame(result, i);
        const snap = streamer.snapshot();
        if (snap.queue === 0 && !snap.localGenerating && snap.counts["queued"] === 0 && snap.counts["generating"] === 0) return result;
    }
    throw new Error("streamer did not settle");
}

test("all twelve lifecycle states and transitions are explicit and validated", () => {
    assert.equal(CHUNK_STATES.length, 12);
    for (const name of [
        "not-generated", "queued", "generating", "generated", "loading", "loaded",
        "active-simulated", "partial-simulated", "unloading", "saved", "durable", "failed-recoverable",
    ]) {
        assert.ok(CHUNK_STATES.includes(name), "missing state " + name);
        assert.ok(Array.isArray(CHUNK_TRANSITIONS[name]) && CHUNK_TRANSITIONS[name].length > 0, "missing transitions " + name);
    }
    for (const [from, targets] of Object.entries(CHUNK_TRANSITIONS)) {
        for (const to of targets) {
            assert.ok(CHUNK_STATES.includes(to), `unknown target ${to} from ${from}`);
            assert.notEqual(to, from, "self transition should be a no-op, not listed");
        }
    }
});

test("streaming loads the viewport once, marks pinned chunks active and never duplicates jobs", () => {
    const clock = { t: 1000 };
    let calls = 0;
    const callCounts = new Map();
    const streamer = createChunkStreamer({
        context: CONTEXT,
        useWorker: false,
        now: () => clock.t,
        deviceProfile: profile(),
        visualResolver: () => true,
        generate: (cx, cy) => {
            calls += 1;
            const key = `${cx},${cy}`;
            callCounts.set(key, (callCounts.get(key) || 0) + 1);
            return makeChunk(cx, cy);
        },
    });
    const input = frameInput(400, 400, {
        anchors: [{ x: 400.5, y: 400.5, kind: "settlement", pinReason: "player-settlement", priority: 1200 }],
    });
    settle(streamer, input, clock, {
        onFrame: (result, index) => {
            // Repeating a request inside the same frame window must not queue a
            // second job for a key.
            if (index < 4) {
                for (const req of result.requested) {
                    streamer.requestChunk(req.cx, req.cy, { render: true, active: true, reason: "repeat" });
                }
            }
        },
    });
    const snap = streamer.snapshot();
    assert.equal(snap.counts["not-generated"], 0);
    assert.equal(snap.counts["queued"], 0);
    assert.equal(snap.counts["generating"], 0);
    assert.equal(snap.counts["loading"], 0);
    assert.ok(snap.counts["active-simulated"] >= 9, "viewport chunks should be active");
    assert.equal(snap.metrics.generationFailures, 0);
    assert.equal(snap.metrics.queueDrops, 0);
    assert.equal(snap.metrics.jobsDispatched, 0);
    assert.equal(calls, snap.metrics.generated, "each generated chunk must have exactly one generator call");
    for (const count of callCounts.values()) assert.equal(count, 1, "no chunk was generated twice");
    assert.ok(snap.pinned.includes("12,12"), "the settlement chunk is pinned");
    assert.ok(snap.pinnedReasons.some(([key, reasons]) => key === "12,12" && reasons.includes("player-settlement")));

    // Every recorded transition is in the explicit state machine.
    for (const key of Object.keys(snap.states)) {
        for (const step of streamer.transitionsFor(key)) {
            assert.ok(CHUNK_TRANSITIONS[step.from]?.includes(step.to), `${key}: ${step.from} -> ${step.to}`);
        }
    }
    // Across the run we observe the generation -> load -> active chain.
    const allTransitions = [];
    for (const key of Object.keys(snap.states)) allTransitions.push(...streamer.transitionsFor(key));
    for (const expected of [
        ["queued", "generating"], ["generating", "generated"], ["generated", "loading"],
        ["loading", "loaded"], ["loaded", "active-simulated"],
    ]) {
        assert.ok(allTransitions.some(step => step.from === expected[0] && step.to === expected[1]),
            `expected transition ${expected[0]} -> ${expected[1]}`);
    }
    assert.ok(streamer.inspectState("77,77") === CHUNK_STATE.NOT_GENERATED, "unseen chunks stay not-generated");
});

test("visual rendering gates generated chunks through loading until the render observer is ready", () => {
    const clock = { t: 5000 };
    const ready = new Set();
    const streamer = createChunkStreamer({
        context: CONTEXT,
        useWorker: false,
        now: () => clock.t,
        deviceProfile: profile(),
        visualResolver: key => ready.has(key),
        generate: (cx, cy) => makeChunk(cx, cy),
    });
    streamer.requestChunk(12, 12, { render: true, active: false, frame: 1, priority: 1000, reason: "viewport" });
    streamer.pump(4);
    assert.equal(streamer.inspectState("12,12"), CHUNK_STATE.LOADING);
    // Observer events for a visible chunk arrive from chunk-store.
    streamer.onRenderCreated({ key: "12,12", cx: 12, cy: 12, tier: "near" });
    assert.equal(streamer.inspectState("12,12"), CHUNK_STATE.LOADING);
    ready.add("12,12");
    streamer.onRenderReady({ key: "12,12", tier: "near" });
    assert.equal(streamer.inspectState("12,12"), CHUNK_STATE.PARTIAL_SIMULATED);
    const history = streamer.transitionsFor("12,12").map(step => step.from + ">" + step.to);
    assert.ok(history.includes("loading>loaded"));
    assert.ok(history.includes("loaded>partial-simulated"));
    streamer.update(frameInput(400, 400, { frame: 2, time: clock.t }));
    const state = streamer.inspectState("12,12");
    assert.ok(state === CHUNK_STATE.ACTIVE_SIMULATED || state === CHUNK_STATE.PARTIAL_SIMULATED);
});

test("prefetch follows velocity and direction, and the device profile bounds ahead work", () => {
    function aheadFor(deviceProfile, velocityX) {
        const clock = { t: 2000 };
        const streamer = createChunkStreamer({
            context: CONTEXT, useWorker: false, now: () => clock.t,
            deviceProfile: deviceProfile,
            visualResolver: () => true,
            generate: (cx, cy) => makeChunk(cx, cy),
        });
        const input = frameInput(400, 400, {
            frame: 1, time: clock.t,
            halfH: 80, top: 320, bottom: 480,
            velocityX, velocityY: 0, expectedX: velocityX ? Math.sign(velocityX) : 0, expectedY: 0,
        });
        const out = streamer.update(input);
        const ahead = streamer.getPrefetchPlan().filter(entry => entry.reason === "ahead");
        return { result: out, ahead };
    }
    const lowEast = aheadFor(profile({ maxAheadChunks: 3 }), 120);
    const highEast = aheadFor(profile({ maxAheadChunks: 8 }), 120);
    const lowWest = aheadFor(profile({ maxAheadChunks: 3 }), -120);
    assert.ok(lowEast.ahead.length > 0, "moving east must plan ahead chunks");
    assert.ok(lowEast.ahead.every(entry => entry.cx >= 13), "eastbound plan stays ahead of the viewport");
    assert.ok(lowWest.ahead.length > 0 && lowWest.ahead.every(entry => entry.cx <= 12), "westbound plan flips direction");
    assert.ok(lowEast.ahead.length <= 3, "low profile caps ahead chunks");
    assert.ok(highEast.ahead.length <= 8 && highEast.ahead.length >= lowEast.ahead.length);
    const still = aheadFor(profile({ maxAheadChunks: 3 }), 0);
    assert.equal(still.ahead.length, 0, "a resting camera does not prefetch in a direction");

    const low = detectDeviceProfile({ navigator: { deviceMemory: 2, hardwareConcurrency: 4 }, settings: {} });
    const high = detectDeviceProfile({ navigator: { deviceMemory: 16, hardwareConcurrency: 16 }, settings: {}, renderScale: 1 });
    assert.equal(low.tier, "low");
    assert.equal(high.tier, "high");
    assert.ok(low.maxQueue < high.maxQueue && low.generationSliceMs < high.generationSliceMs);
    assert.ok(low.dataCacheLimit < high.dataCacheLimit);
});

test("unloading preserves important chunks and reloads evicted chunks from durable storage without regeneration", () => {
    const clock = { t: 10000 };
    const counts = new Map();
    let generatedCalls = 0;
    const streamer = createChunkStreamer({
        context: CONTEXT, useWorker: false, now: () => clock.t,
        deviceProfile: profile({ dataCacheLimit: 3, durableLimit: 32 }),
        visualResolver: () => true,
        generate: (cx, cy) => {
            generatedCalls += 1;
            const key = `${cx},${cy}`;
            counts.set(key, (counts.get(key) || 0) + 1);
            return makeChunk(cx, cy);
        },
    });
    const keepAnchor = { x: 400.5, y: 400.5, kind: "settlement", pinReason: "player-settlement", priority: 1200 };
    const westInput = frameInput(400, 400, { anchors: [keepAnchor] });
    settle(streamer, westInput, clock);
    const before = streamer.snapshot();
    const loadedBefore = before.counts["active-simulated"] + before.counts["partial-simulated"] + before.counts["loaded"];
    assert.ok(loadedBefore >= 9);
    assert.equal(counts.get("12,12"), 1);

    // Jump far east: the old viewport stops being active, but the settlement
    // anchor stays pinned and resident.
    const eastInput = frameInput(1200, 1200, { anchors: [keepAnchor], jump: true });
    settle(streamer, eastInput, clock);
    const after = streamer.snapshot();
    assert.equal(streamer.inspectState("12,12"), CHUNK_STATE.ACTIVE_SIMULATED, "pinned settlement chunk survives unloading");
    assert.ok(after.pinned.includes("12,12"));
    assert.ok(after.metrics.unloaded > 0, "offscreen chunks were unloaded");
    assert.ok(after.metrics.durableWrites > 0, "unloaded chunks were saved");
    assert.ok(after.counts["durable"] > 0, "unloaded chunks are durable");
    let evictedKey = null;
    for (const [key, recordState] of Object.entries(after.states)) {
        if (recordState.state === CHUNK_STATE.DURABLE && streamer.getDurable(key)?.chunk) {
            evictedKey = key;
            break;
        }
    }
    assert.ok(evictedKey, "a durable chunk with payload must exist");
    assert.equal(streamer.getRecord(evictedKey).data, null, "heavy arrays leave the lifecycle record after saving");
    const callsBeforeReturn = counts.get(evictedKey) || 1;

    // Return west: durable hit restores the payload without one generator call.
    const returnInput = frameInput(400, 400, { anchors: [keepAnchor], jump: true });
    settle(streamer, returnInput, clock);
    const back = streamer.snapshot();
    assert.ok(back.metrics.durableHits > 0, "returning to an evicted area uses the durable store");
    assert.equal(counts.get(evictedKey) || 0, callsBeforeReturn, "a durable chunk must not be generated again");
    assert.notEqual(streamer.inspectState(evictedKey), CHUNK_STATE.DURABLE);
    assert.ok(back.counts["active-simulated"] >= 9);
    assert.equal(before.metrics.generationFailures, 0);
    assert.ok(generatedCalls >= back.metrics.generated);
});

test("failed generation becomes recoverable, backs off, then recovers exactly once", () => {
    const clock = { t: 20000 };
    let attempts = 0;
    const streamer = createChunkStreamer({
        context: CONTEXT, useWorker: false, now: () => clock.t,
        deviceProfile: profile(), visualResolver: () => true, maxAttempts: 3,
        generate: (cx, cy) => {
            attempts += 1;
            if (attempts <= 2) throw new Error("simulated generator fault " + attempts);
            return makeChunk(cx, cy);
        },
    });
    streamer.requestChunk(20, 20, { render: false, active: true, frame: 1, reason: "test" });
    streamer.pump(4);
    assert.equal(streamer.inspectState("20,20"), CHUNK_STATE.FAILED_RECOVERABLE);
    assert.equal(attempts, 1);
    assert.match(streamer.getRecord("20,20").error, /simulated generator fault 1/);
    assert.ok(streamer.getRecord("20,20").retryAt > clock.t, "retry must back off");

    // Before the retry window expires a repeated request is ignored.
    streamer.requestChunk(20, 20, { render: false, active: true, frame: 2, reason: "test" });
    streamer.pump(4);
    assert.equal(attempts, 1);
    assert.equal(streamer.inspectState("20,20"), CHUNK_STATE.FAILED_RECOVERABLE);

    clock.t += 400;
    streamer.requestChunk(20, 20, { render: false, active: true, frame: 3, reason: "test" });
    streamer.pump(4);
    assert.equal(attempts, 2);
    assert.equal(streamer.inspectState("20,20"), CHUNK_STATE.FAILED_RECOVERABLE, "second failure stays recoverable");

    clock.t += 2000;
    streamer.requestChunk(20, 20, { render: false, active: true, frame: 4, reason: "test" });
    for (let i = 0; i < 10; i++) streamer.pump(4);
    assert.equal(attempts, 3);
    const finalState = streamer.inspectState("20,20");
    assert.ok([CHUNK_STATE.ACTIVE_SIMULATED, CHUNK_STATE.PARTIAL_SIMULATED].includes(finalState), "recovered chunk loads");
    const snap = streamer.snapshot();
    assert.equal(snap.metrics.generationFailures, 2);
    assert.equal(snap.metrics.generated, 1);
    assert.equal(snap.counts["failed-recoverable"], 0);
});

test("legacy chunk classification keeps blend-ring chunks local and interior chunks out of the queue", () => {
    assert.equal(chunkFullyInLegacy(0, 0, 176, 176), true);
    assert.equal(chunkFullyInLegacy(5, 5, 176, 176), false);
    assert.equal(chunkNeedsLegacyBlend(5, 0, 176, 176), true);
    assert.equal(chunkNeedsLegacyBlend(6, 0, 176, 176), true, "blend ring reaches into the next chunk");
    assert.equal(chunkNeedsLegacyBlend(8, 8, 176, 176), false);
    assert.equal(chunkNeedsLegacyBlend(-1, -1, 176, 176), true);

    const clock = { t: 30000 };
    let calls = 0;
    const streamer = createChunkStreamer({
        context: CONTEXT, useWorker: false, now: () => clock.t,
        deviceProfile: profile(), visualResolver: () => true,
        generate: (cx, cy) => { calls += 1; return makeChunk(cx, cy); },
    });
    // A view inside the founded rectangle produces no frontier jobs.
    streamer.update(frameInput(88, 88, { frame: 1, time: clock.t }));
    streamer.pump(4);
    assert.equal(streamer.snapshot().total, 0);
    assert.equal(calls, 0);
    assert.equal(streamer.requestChunk(2, 2, { render: true }), null);
});

test("worker failure falls back to the time-sliced local builder", async () => {
    const clock = { t: 40000 };
    const deadWorkers = [];
    const streamer = createChunkStreamer({
        context: CONTEXT, useWorker: true, now: () => clock.t,
        deviceProfile: profile(), visualResolver: () => true,
        workerFactory: () => {
            const worker = {
                listeners: {},
                addEventListener(type, fn) { this.listeners[type] = fn; },
                postMessage(message) {
                    if (message.type === "init") {
                        queueMicrotask(() => this.listeners.error?.({ message: "worker crashed" }));
                    }
                },
                terminate() {},
            };
            deadWorkers.push(worker);
            return worker;
        },
        generate: (cx, cy) => makeChunk(cx, cy),
    });
    streamer.requestChunk(30, 30, { render: false, active: true, frame: 1, reason: "test" });
    streamer.pump(4);
    // The failed init disables workers; the fallback local builder completes it.
    await Promise.resolve();
    for (let i = 0; i < 20; i++) {
        streamer.pump(4);
        clock.t += 16;
    }
    const state = streamer.inspectState("30,30");
    assert.ok([CHUNK_STATE.ACTIVE_SIMULATED, CHUNK_STATE.PARTIAL_SIMULATED].includes(state),
        "local fallback should complete the chunk, got " + state);
    assert.ok(deadWorkers.length >= 1);
    assert.equal(streamer.snapshot().workersDisabled, true);
});
