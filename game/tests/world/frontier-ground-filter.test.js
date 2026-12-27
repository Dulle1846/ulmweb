// The frontier ground draw must survive a moving view.
//
// A commit rewrote the image filter of drawFrontierGround into a moving-view
// rule and removed the line that defined the flag it reads. Nothing in the
// suite ever called the draw, so `node --check` stayed green while the first
// panned frame threw a ReferenceError. This test calls the draw the way the
// renderer calls it and only asks that it returns instead of throwing.
import test from "node:test";
import assert from "node:assert/strict";
import { state } from "../../js/core/state.js";
import { drawFrontierGround } from "../../js/world/chunk-store.js";

function stubContext() {
    const calls = [];
    const noop = name => (...args) => { calls.push(name); return undefined; };
    return {
        calls,
        imageSmoothingEnabled: false,
        imageSmoothingQuality: "low",
        globalAlpha: 1,
        fillStyle: "#000",
        save: noop("save"),
        restore: noop("restore"),
        beginPath: noop("beginPath"),
        rect: noop("rect"),
        clip: noop("clip"),
        drawImage: noop("drawImage"),
        fillRect: noop("fillRect"),
        translate: noop("translate"),
        scale: noop("scale")
    };
}

function stubCanvas(width, height) {
    return {
        width,
        height,
        getContext() { return stubContext(); }
    };
}

function primeState() {
    state.frontier = { enabled: true };
    state.worldW = 64;
    state.worldH = 64;
    state.terrainResolution = 1;
    state.terrainPixW = 64;
    state.terrainPixH = 64;
    state.moistureMap = new Float32Array(64 * 64).fill(0.5);
    state.temperatureMap = new Float32Array(64 * 64).fill(0.5);
    state.heightMap = new Float32Array(64 * 64).fill(0.5);
    state.renderScale = 1;
    state.mapPanning = false;
}

test("the frontier ground draw does not throw on a moving view", () => {
    primeState();
    const ctx = stubContext();
    const canvas = stubCanvas(390, 844);
    // The camera sits far outside the founded rectangle, so the draw takes the
    // same path a far pan does instead of returning early.
    const cam = { x: -20000, y: -20000 };
    for (const panning of [false, true]) {
        state.mapPanning = panning;
        assert.doesNotThrow(() => drawFrontierGround(ctx, 1, cam, canvas, "high", {}),
            "drawFrontierGround must not throw when mapPanning is " + panning);
        assert.ok(ctx.imageSmoothingQuality === "low" || ctx.imageSmoothingQuality === "high",
            "the draw must set an image smoothing quality");
        if (panning) {
            assert.equal(ctx.imageSmoothingQuality, "low",
                "a moving view draws the frontier ground with the cheap filter");
        }
    }
});

test("a settled desktop frame keeps the authored filter", () => {
    primeState();
    const ctx = stubContext();
    const canvas = stubCanvas(1440, 900);
    const cam = { x: -20000, y: -20000 };
    state.mapPanning = false;
    assert.doesNotThrow(() => drawFrontierGround(ctx, 1, cam, canvas, "high", {}));
    assert.equal(ctx.imageSmoothingQuality, "high",
        "a settled frame at a full backing keeps the authored quality");
});
