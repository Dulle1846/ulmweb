// Regression tests for the seven Prompt 4 audit findings. Each test targets
// the real runtime contract and would fail against the pre-fix implementation.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
    CHUNK_STATE, createChunkStreamer, detectDeviceProfile,
} from "../../js/world/chunk-streamer.js";
import {
    assertChunkTransition, chunkTransitionAllowed,
} from "../../js/world/chunk-lifecycle.js";
import { buildDesiredPlan } from "../../js/world/chunk-planning.js";
import {
    createChunkCache, orderUnloadCandidates,
} from "../../js/world/chunk-cache.js";
import {
    liveFrontierPrefetchPlan, setFrontierPrefetchProvider,
} from "../../js/world/chunk-store.js";
import { state } from "../../js/core/state.js";
import { TYPE } from "../../js/core/types.js";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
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

function settle(streamer, input, clock, { maxFrames = 200, onFrame = null } = {}) {
    for (let i = 0; i < maxFrames; i++) {
        clock.t += 16;
        const result = streamer.update({ ...input, frame: i + 1, time: clock.t });
        if (onFrame) onFrame(result, i);
        const snap = streamer.snapshot();
        if (snap.queue === 0 && !snap.localGenerating && snap.counts.queued === 0 && snap.counts.generating === 0) return result;
    }
    throw new Error("streamer did not settle");
}

test("audit a: activeWanted becomes false when a chunk leaves the active window", () => {
    const clock = { t: 1000 };
    const streamer = createChunkStreamer({
        context: CONTEXT, useWorker: false, now: () => clock.t,
        deviceProfile: profile(), visualResolver: () => true,
        generate: (cx, cy) => makeChunk(cx, cy),
    });
    settle(streamer, frameInput(400, 400), clock);
    const before = streamer.getRecord("12,12");
    assert.ok(before, "west viewport chunk was created");
    assert.equal(before.activeWanted, true, "visible chunk starts active");
    settle(streamer, frameInput(1200, 1200, { jump: true }), clock);
    const after = streamer.getRecord("12,12");
    assert.ok(after, "old record stays addressable inside the metadata budget");
    assert.equal(after.activeWanted, false, "activeWanted must not stay sticky after leaving the active window");
    assert.notEqual(streamer.inspectState("12,12"), CHUNK_STATE.ACTIVE_SIMULATED,
        "an offscreen chunk must not remain active-simulated");
});

test("audit b: eviction is true LRU with priority aging, not a monotonic priority lock", () => {
    const stale = { key: "stale", lastUsedFrame: 1, priority: 1000 };
    const fresh = { key: "fresh", lastUsedFrame: 10, priority: 500 };
    assert.deepEqual(orderUnloadCandidates([fresh, stale]).map(record => record.key), ["stale", "fresh"],
        "older usage must unload before a newer low-priority chunk");

    const clock = { t: 2000 };
    const streamer = createChunkStreamer({
        context: CONTEXT, useWorker: false, now: () => clock.t,
        deviceProfile: profile({ dataCacheLimit: 64, durableLimit: 64, recordLimit: 64 }),
        visualResolver: () => true,
        generate: (cx, cy) => makeChunk(cx, cy),
    });
    streamer.requestChunk(10, 10, { priority: 1000, active: false, render: true, frame: 1, reason: "old-high" });
    streamer.pump(4);
    streamer.requestChunk(11, 11, { priority: 500, active: false, render: true, frame: 10, reason: "new-low" });
    streamer.pump(4);
    assert.equal(streamer.inspectState("10,10"), CHUNK_STATE.PARTIAL_SIMULATED);
    assert.equal(streamer.inspectState("11,11"), CHUNK_STATE.PARTIAL_SIMULATED);
    // Trigger one unload with a cache limit of one. The old code sorted by
    // priority and would evict the fresh low-priority chunk first.
    streamer.update(frameInput(88, 88, {
        frame: 20, time: clock.t,
        profile: profile({ dataCacheLimit: 1, durableLimit: 64, recordLimit: 64 }),
    }));
    assert.equal(streamer.inspectState("10,10"), CHUNK_STATE.DURABLE,
        "old high-priority chunk must unload first");
    assert.equal(streamer.inspectState("11,11"), CHUNK_STATE.PARTIAL_SIMULATED,
        "fresh lower-priority chunk must survive");

    // Priority follows the current role instead of growing monotonically.
    const clock2 = { t: 3000 };
    const aging = createChunkStreamer({
        context: CONTEXT, useWorker: false, now: () => clock2.t,
        deviceProfile: profile({ dataCacheLimit: 64 }), visualResolver: () => true,
        generate: (cx, cy) => makeChunk(cx, cy),
    });
    aging.update(frameInput(400, 400, { frame: 1, time: clock2.t }));
    aging.pump(4);
    const p1 = aging.getRecord("12,12").priority;
    aging.update(frameInput(428, 400, { frame: 2, time: clock2.t + 16 }));
    const p2 = aging.getRecord("12,12").priority;
    assert.ok(p2 < p1, `viewport priority must age down with distance (${p1} -> ${p2})`);

    // A still-wanted ahead chunk refreshes its usage frame every update.
    const clock3 = { t: 4000 };
    const ahead = createChunkStreamer({
        context: CONTEXT, useWorker: false, now: () => clock3.t,
        deviceProfile: profile({ maxAheadChunks: 3, dataCacheLimit: 64 }),
        visualResolver: () => true, generate: (cx, cy) => makeChunk(cx, cy),
    });
    const moving = frameInput(400, 400, {
        halfW: 20, halfH: 80, top: 320, bottom: 480,
        velocityX: 120, velocityY: 0, expectedX: 1, expectedY: 0,
    });
    ahead.update({ ...moving, frame: 1, time: clock3.t });
    ahead.pump(4);
    const aheadEntry = ahead.getPrefetchPlan().find(entry => entry.reason === "ahead");
    assert.ok(aheadEntry, "moving east plans an ahead chunk");
    const aheadRecord = ahead.getRecord(aheadEntry.key);
    assert.ok(aheadRecord);
    ahead.update({ ...moving, frame: 2, time: clock3.t + 16 });
    assert.equal(ahead.getRecord(aheadEntry.key).lastUsedFrame, 2,
        "a chunk that stays in the live plan refreshes its usage frame");
});

test("audit c: records stay bounded, eviction persists first and durable hits survive metadata pruning", () => {
    const clock = { t: 5000 };
    const calls = new Map();
    const streamer = createChunkStreamer({
        context: CONTEXT, useWorker: false, now: () => clock.t,
        deviceProfile: profile({ dataCacheLimit: 1, durableLimit: 64, recordLimit: 12 }),
        visualResolver: () => true,
        generate: (cx, cy) => {
            const key = `${cx},${cy}`;
            calls.set(key, (calls.get(key) || 0) + 1);
            return makeChunk(cx, cy);
        },
    });
    for (let i = 0; i < 30; i++) {
        const cx = 10 + i;
        clock.t += 16;
        streamer.requestChunk(cx, 10, { priority: 500 + i, active: false, render: true, frame: i + 1, reason: "bound-test" });
        streamer.pump(4);
        streamer.update(frameInput(88, 88, { frame: i + 1, time: clock.t }));
    }
    const snap = streamer.snapshot();
    assert.ok(snap.total <= 12, `metadata records must be bounded by recordLimit, got ${snap.total}`);
    assert.ok(snap.metrics.recordsPruned > 0, "pruning must remove old terminal records");
    assert.ok(snap.metrics.durableWrites >= 29, "every unload persists before metadata pruning");
    assert.ok(snap.durable <= 64);
    // Find a pruned metadata record whose payload is still durable and verify
    // a return reloads it without a generator call.
    let prunedKey = null;
    for (let i = 0; i < 20 && !prunedKey; i++) {
        const key = `${10 + i},10`;
        if (!streamer.getRecord(key) && streamer.getDurable(key)?.chunk) prunedKey = key;
    }
    assert.ok(prunedKey, "an old pruned metadata record keeps its durable payload");
    const beforeCalls = calls.get(prunedKey) || 0;
    const hitsBefore = snap.metrics.durableHits;
    const [cx, cy] = prunedKey.split(",").map(Number);
    streamer.requestChunk(cx, cy, { priority: 900, active: false, render: true, frame: 100, reason: "rehydrate" });
    streamer.pump(4);
    assert.equal(calls.get(prunedKey) || 0, beforeCalls, "pruned metadata rehydrates from durable without regeneration");
    assert.ok(streamer.snapshot().metrics.durableHits > hitsBefore);

    // With a small durable limit, payload eviction stays bounded and the
    // deterministic content is rebuilt identically, never silently lost.
    const clock2 = { t: 6000 };
    let generated = 0;
    const bounded = createChunkStreamer({
        context: CONTEXT, useWorker: false, now: () => clock2.t,
        deviceProfile: profile({ dataCacheLimit: 1, durableLimit: 4, recordLimit: 8 }),
        visualResolver: () => true,
        generate: (cx, cy) => { generated += 1; return makeChunk(cx, cy); },
    });
    for (let i = 0; i < 12; i++) {
        clock2.t += 16;
        bounded.requestChunk(20 + i, 20, { priority: 500, active: false, render: true, frame: i + 1, reason: "durable-bound" });
        bounded.pump(4);
        bounded.update(frameInput(88, 88, { frame: i + 1, time: clock2.t }));
    }
    const boundedSnap = bounded.snapshot();
    assert.ok(boundedSnap.durable <= 4, `durable payloads must respect durableLimit, got ${boundedSnap.durable}`);
    assert.ok(boundedSnap.metrics.durableEvictions > 0, "durable overflow is counted");
    assert.ok(boundedSnap.total <= 8, "records stay bounded with a small durable cache");
    const generatedBefore = generated;
    bounded.requestChunk(20, 20, { priority: 500, active: false, render: true, frame: 50, reason: "return-after-evict" });
    bounded.pump(4);
    const record = bounded.getRecord("20,20");
    assert.ok(record && record.checksum === makeChunk(20, 20).checksum, "evicted durable content is rebuilt deterministically");
    assert.ok(generated > generatedBefore, "an evicted payload regenerates instead of returning empty");
});

test("audit d: prefetch plan is live from the streamer, not a stale store snapshot", () => {
    const clock = { t: 7000 };
    const streamer = createChunkStreamer({
        context: CONTEXT, useWorker: false, now: () => clock.t,
        deviceProfile: profile({ maxAheadChunks: 3, dataCacheLimit: 64 }),
        visualResolver: () => true, generate: (cx, cy) => makeChunk(cx, cy),
    });
    const previousSnapshot = state.chunkStreaming;
    const stalePlan = [{ key: "stale", cx: 1, cy: 1, tier: "near", reason: "ahead", priority: 999 }];
    state.chunkStreaming = { prefetchPlan: stalePlan };
    setFrontierPrefetchProvider(() => streamer.getLivePrefetchPlan());
    try {
        const east = frameInput(400, 400, {
            frame: 1, time: clock.t, halfH: 80, top: 320, bottom: 480,
            velocityX: 160, velocityY: 0, expectedX: 1, expectedY: 0,
            zoom: 1, renderZoomScale: 1,
        });
        streamer.update(east);
        const eastPlan = liveFrontierPrefetchPlan();
        assert.notEqual(eastPlan, stalePlan, "store must not read the stale state snapshot");
        assert.ok(eastPlan.length > 0 && eastPlan.every(entry => entry.key !== "stale"));
        assert.ok(eastPlan.some(entry => entry.reason === "ahead" && entry.cx > 12), "live eastward velocity plans east chunks");
        assert.ok(state.chunkStreaming.prefetchPlan === stalePlan, "test leaves the published snapshot deliberately stale");

        const north = frameInput(400, 400, {
            frame: 2, time: clock.t + 16, halfH: 80, top: 320, bottom: 480,
            velocityX: 0, velocityY: -160, expectedX: 0, expectedY: -1,
            zoom: 1, renderZoomScale: 1,
        });
        streamer.update(north);
        const northPlan = liveFrontierPrefetchPlan();
        assert.ok(northPlan.some(entry => entry.reason === "ahead" && entry.cy < 12), "live turn replans north immediately");
        assert.notDeepEqual(northPlan.map(entry => entry.key), eastPlan.map(entry => entry.key));

        const far = frameInput(1200, 1200, {
            frame: 3, time: clock.t + 32, zoom: 0.25, renderZoomScale: 1,
            velocityX: 0, velocityY: 0, expectedX: 0, expectedY: 0,
        });
        const wide = buildDesiredPlan({
            ...far, velocityX: 160, velocityY: 0, expectedX: 1, expectedY: 0,
        }, profile({ maxAheadChunks: 5 }), CONTEXT);
        const tight = buildDesiredPlan({
            ...far, velocityX: 160, velocityY: 0, expectedX: 1, expectedY: 0,
        }, profile({ maxAheadChunks: 2 }), CONTEXT);
        const wideAhead = wide.ordered.filter(entry => entry.reason === "ahead");
        const tightAhead = tight.ordered.filter(entry => entry.reason === "ahead");
        assert.ok(wideAhead.length > 0 && tightAhead.length <= 2 && wideAhead.length <= 5);
        assert.ok(wideAhead.length >= tightAhead.length, "device budget bounds ahead work");
        assert.equal(wide.tier, "far", "live zoom selects the far tier");
        assert.ok(wide.ordered.every(entry => entry.cx >= 30), "live camera position drives the desired chunks");
    } finally {
        setFrontierPrefetchProvider(null);
        state.chunkStreaming = previousSnapshot;
    }
});

test("audit e: phone minimap touch targets are at least 44 CSS pixels", () => {
    const css = readFileSync(resolve(ROOT, "css/hud-v3.css"), "utf8");
    function mediaBlock(selector) {
        const start = css.indexOf(selector);
        assert.ok(start >= 0, `missing ${selector}`);
        const open = css.indexOf("{", start);
        let depth = 0;
        for (let i = open; i < css.length; i++) {
            if (css[i] === "{") depth += 1;
            else if (css[i] === "}") {
                depth -= 1;
                if (depth === 0) return css.slice(open + 1, i);
            }
        }
        throw new Error(`unterminated ${selector}`);
    }
    for (const selector of ["@media(max-width:900px)", "@media(max-width:560px)"]) {
        const block = mediaBlock(selector);
        const tool = block.match(/\.minimap-tool\{([^}]*)\}/);
        const home = block.match(/\.minimap-home\{([^}]*)\}/);
        const canvas = block.match(/#minimap\{([^}]*)\}/);
        assert.ok(tool && /min-height\s*:\s*44px/.test(tool[1]) && /min-width\s*:\s*44px/.test(tool[1]),
            `${selector} .minimap-tool must be at least 44x44 CSS px`);
        assert.ok(tool && /font-size\s*:\s*(\d+(?:\.\d+)?)px/.test(tool[1]) && Number(tool[1].match(/font-size\s*:\s*(\d+(?:\.\d+)?)px/)[1]) >= 10,
            `${selector} .minimap-tool text must be readable`);
        assert.ok(home && /flex\s*:\s*0\s+0\s+44px/.test(home[1]),
            `${selector} .minimap-home must be 44 px wide`);
        assert.ok(canvas && Number(canvas[1].match(/width\s*:\s*(\d+(?:\.\d+)?)px/)?.[1]) >= 98,
            `${selector} minimap canvas must stay large enough to tap`);
    }
});

test("audit f: returnToSettlement identifies the keep through TYPE.KEEP, not the literal 0", async () => {
    const camera = await import("../../js/presentation/camera.js");
    const oldCanvas = state.canvas;
    const oldEntities = state.entities;
    const oldWorldW = state.worldW;
    const oldWorldH = state.worldH;
    const oldZoom = state.zoom;
    const oldZoomTarget = state.zoomTarget;
    const oldCamera = { ...state.camera };
    const oldZoomAnchor = state.zoomAnchor;
    const oldKeepType = TYPE.KEEP;
    try {
        // Give the keep type a populated sentinel: only a symbolic TYPE.KEEP
        // comparison follows the constant instead of the hard-coded literal 0.
        TYPE.KEEP = 999;
        state.canvas = { width: 600, height: 900 };
        state.worldW = 176; state.worldH = 176;
        state.zoom = 1; state.zoomTarget = 1; state.zoomAnchor = null;
        state.camera = { x: 0, y: 0 };
        state.entities = [{ id: "keep-audit", type: TYPE.KEEP, x: 50, y: 60, dead: false }];
        const returned = camera.returnToSettlement({ source: "audit-test" });
        assert.equal(returned, true, "returnToSettlement must find the entity carrying TYPE.KEEP");
        const centerX = (state.camera.x + state.canvas.width / 2) / (48 * state.zoom);
        const centerY = (state.camera.y + state.canvas.height / 2) / (48 * state.zoom);
        assert.ok(Math.hypot(centerX - 50, centerY - 60) < 2, `camera should land on the keep, got ${centerX},${centerY}`);
    } finally {
        TYPE.KEEP = oldKeepType;
        state.canvas = oldCanvas;
        state.entities = oldEntities;
        state.worldW = oldWorldW; state.worldH = oldWorldH;
        state.zoom = oldZoom; state.zoomTarget = oldZoomTarget;
        state.camera = oldCamera;
        state.zoomAnchor = oldZoomAnchor;
    }
});

test("audit g: streamer is split into planning, lifecycle, cache and execution modules", async () => {
    for (const name of ["chunk-planning.js", "chunk-lifecycle.js", "chunk-cache.js", "chunk-execution.js", "chunk-streamer.js"]) {
        assert.ok(existsSync(resolve(ROOT, "js/world", name)), `missing split module ${name}`);
    }
    const lifecycle = await import("../../js/world/chunk-lifecycle.js");
    const planning = await import("../../js/world/chunk-planning.js");
    const cacheModule = await import("../../js/world/chunk-cache.js");
    assert.equal(typeof lifecycle.assertChunkTransition, "function");
    assert.equal(typeof planning.buildDesiredPlan, "function");
    assert.equal(typeof planning.detectDeviceProfile, "function");
    assert.equal(typeof cacheModule.createChunkCache, "function");
    assert.equal(typeof cacheModule.orderUnloadCandidates, "function");
    assert.equal(chunkTransitionAllowed(CHUNK_STATE.QUEUED, CHUNK_STATE.GENERATING), true);
    assert.equal(chunkTransitionAllowed(CHUNK_STATE.QUEUED, CHUNK_STATE.LOADED), false);
    assert.throws(() => assertChunkTransition(CHUNK_STATE.QUEUED, CHUNK_STATE.LOADED, "x", "audit"),
        /Invalid chunk transition/);
    const streamerSource = readFileSync(resolve(ROOT, "js/world/chunk-execution.js"), "utf8");
    assert.match(streamerSource, /from '\.\/chunk-planning\.js'/);
    assert.match(streamerSource, /from '\.\/chunk-lifecycle\.js'/);
    assert.match(streamerSource, /from '\.\/chunk-cache\.js'/);
    assert.ok(streamerSource.split("\n").length < 1150, "execution module must stay a focused orchestrator");
    assert.ok(readFileSync(resolve(ROOT, "js/world/chunk-streamer.js"), "utf8").split("\n").length < 300, "facade stays a thin runtime wrapper");
    assert.ok(!/devicProfile|buildDesired\s*\(/.test(streamerSource));
    // The default profile includes bounded metadata and durable limits.
    const low = detectDeviceProfile({ navigator: { deviceMemory: 2, hardwareConcurrency: 4 }, settings: {} });
    assert.ok(Number(low.recordLimit) >= low.durableLimit, "low profile bounds metadata and durable payloads");
    const cache = createChunkCache({ durableLimit: 2, recordLimit: 16 });
    assert.equal(cache.recordLimit, 16);
    assert.equal(cache.durableLimit, 2);
});
