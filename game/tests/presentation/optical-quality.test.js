import assert from "node:assert/strict";
import test from "node:test";

import { state } from "../../js/core/state.js";
import {
    aerialPerspectiveFor, ambientFade, ambientKind, ambientMotes as ambientSamples,
    beginOpticalFrame, drawAerialPerspective, drawAmbientMotes, drawFogBanks,
    fogBanks, opticalBudgetFor, opticalDiagnostics,
    opticalWindMultiplier, resetFogSpriteCacheForTest, waterRippleSamples,
} from "../../js/presentation/rendering/optical-atmosphere.js";
import { buildingShadowFor, nightLightFactor } from "../../js/presentation/rendering/daylight.js";
import { districtShadowAlpha } from "../../js/presentation/rendering/entities.js";
import { WATER_TYPE_BY_CODE } from "../../js/world/water.js";

function fakeContext() {
    const calls = [];
    const target = {
        globalAlpha: 1, fillStyle: "", strokeStyle: "", lineWidth: 1,
        globalCompositeOperation: "source-over",
    };
    target.createRadialGradient = (...args) => {
        calls.push(["createRadialGradient", ...args]);
        return { addColorStop: (offset, colour) => { calls.push(["gradient.addColorStop", offset, colour]); } };
    };
    const ctx = new Proxy(target, {
        get(object, key) {
            if (key in object) return object[key];
            return (...args) => { calls.push([String(key), ...args]); };
        },
        set(object, key, value) { object[key] = value; return true; },
    });
    return { ctx, calls };
}

test("optical budget is bounded, continuous and reduced by distance and settings", () => {
    const ground = opticalBudgetFor({ zoom: 5.4, renderScale: 1, particleScale: 1 });
    const landscape = opticalBudgetFor({ zoom: 0.09, renderScale: 1, particleScale: 1 });
    assert.ok(landscape.hazeAlpha > ground.hazeAlpha, "the far view needs the stronger aerial wash");
    assert.ok(landscape.distance > ground.distance);
    assert.ok(landscape.moteCount <= 34 && ground.moteCount <= 34);
    assert.ok(landscape.waterCount >= 18 && ground.waterCount <= 180);
    assert.ok(landscape.waterStride >= ground.waterStride);
    assert.ok(landscape.waterScan < ground.waterScan && ground.waterScan <= 6000,
        "the no-water scan cap must shrink with distance and stay bounded");
    assert.equal(opticalBudgetFor({ weather: "clear" }).fogBanks, 0);
    assert.ok(opticalBudgetFor({ weather: "fog" }).fogBanks >= 3);
    assert.equal(opticalBudgetFor({ reducedMotion: true }).moteCount, 0);
    assert.ok(opticalBudgetFor({ renderScale: 0.5 }).moteCount <= opticalBudgetFor({ renderScale: 1 }).moteCount);
    assert.ok(opticalBudgetFor({ forestPerformance: true }).moteCount <= opticalBudgetFor({ forestPerformance: false }).moteCount);
    for (const zoom of [0, -1, 100, Number.NaN]) {
        const budget = opticalBudgetFor({ zoom, renderScale: Number.NaN, particleScale: Number.NaN });
        assert.ok(Number.isFinite(budget.hazeAlpha) && budget.hazeAlpha >= 0 && budget.hazeAlpha <= 1);
        assert.ok(Number.isFinite(budget.moteCount) && budget.moteCount >= 0);
    }
});

test("zoom thresholds do not switch the optical layer abruptly", () => {
    const thresholds = [0.14, 0.55, 1.55, 4.4];
    for (const threshold of thresholds) {
        const before = opticalBudgetFor({ zoom: threshold - 0.0001 });
        const after = opticalBudgetFor({ zoom: threshold + 0.0001 });
        assert.ok(Math.abs(before.hazeAlpha - after.hazeAlpha) < 0.001,
            "haze must not jump at " + threshold);
        assert.ok(Math.abs(before.moteCount - after.moteCount) <= 1,
            "mote count may change by at most one particle at " + threshold);
        assert.ok(Math.abs(before.waterCount - after.waterCount) <= 1,
            "water sample count may change by at most one at " + threshold);
    }
});

test("night windows fade through dusk and are strongest in winter", () => {
    assert.equal(nightLightFactor(12, "summer"), 0);
    const dusk = nightLightFactor(18, "summer");
    const night = nightLightFactor(23, "summer");
    assert.ok(dusk > 0 && night > dusk, `${dusk} -> ${night}`);
    assert.ok(nightLightFactor(23, "winter") >= nightLightFactor(23, "summer"));
    assert.equal(nightLightFactor(0, "winter"), nightLightFactor(0, "winter"));
});

test("building shadows follow the solar azimuth and lengthen with a low sun", () => {
    const dawn = buildingShadowFor(6, "summer", 10, 1);
    const noon = buildingShadowFor(12, "summer", 10, 1);
    const dusk = buildingShadowFor(18, "summer", 10, 1);
    const night = buildingShadowFor(23, "summer", 10, 1);
    assert.ok(dawn.x < 0, "morning shadows fall west");
    assert.ok(dusk.x > 0, "evening shadows fall east");
    assert.ok(noon.y < 0, "noon shadows fall north");
    assert.ok(dawn.reach > noon.reach && dusk.reach > noon.reach,
        "a low sun must throw a longer shadow");
    assert.equal(night.alpha, 0, "no solar footprint survives below the horizon");
    assert.equal(buildingShadowFor(18.1667, "summer", 10, 1).alpha, 0,
        "18:10 is below the horizon and must have no footprint");
    assert.equal(buildingShadowFor(18.3333, "summer", 10, 1).alpha, 0,
        "18:20 is below the horizon and must have no footprint");
    assert.ok(noon.alpha > 0 && noon.alpha <= 0.4);
    assert.equal(districtShadowAlpha({ alpha: 0 }), 0);
    assert.ok(districtShadowAlpha({ alpha: 0.035 }) < 0.08,
        "district contrast must fade with the rooftop shadow instead of adding a constant 0.15");
    assert.ok(districtShadowAlpha({ alpha: noon.alpha }) > noon.alpha,
        "a daytime district still gets its extra contrast");
});

test("aerial colour and fireflies cross their night boundaries without a pop", () => {
    const channels = hex => [1, 3, 5].map(index => parseInt(String(hex).slice(index, index + 2), 16));
    for (const boundary of [5.45, 18.55, 21.0]) {
        const before = aerialPerspectiveFor({ hour: boundary - 0.01 });
        const after = aerialPerspectiveFor({ hour: boundary + 0.01 });
        const a = channels(before.color);
        const b = channels(after.color);
        assert.ok(Math.max(...a.map((value, index) => Math.abs(value - b[index]))) < 8,
            `the aerial wash changed colour abruptly at ${boundary}: ${before.color} -> ${after.color}`);
    }
    assert.equal(ambientFade({ seasonIndex: 1, hour: 20.5 }), 0);
    assert.equal(ambientFade({ seasonIndex: 1, hour: 21.5 }), 1);
    assert.equal(ambientFade({ seasonIndex: 1, hour: 5.5 }), 0);
    assert.equal(ambientFade({ seasonIndex: 1, hour: 4.5 }), 1);
    let previous = ambientFade({ seasonIndex: 1, hour: 19.5 });
    for (let hour = 19.5; hour <= 22; hour += 1 / 60) {
        const value = ambientFade({ seasonIndex: 1, hour });
        assert.ok(Math.abs(value - previous) <= 0.02,
            `firefly count jumped at ${hour}: ${previous} -> ${value}`);
        previous = value;
    }
});

test("seasonal ambient particle kinds respect weather, snow and night", () => {
    assert.equal(ambientKind({ seasonIndex: 0, hour: 12, weather: "clear" }), "pollen");
    assert.equal(ambientKind({ seasonIndex: 1, hour: 12, weather: "clear" }), "dust");
    assert.equal(ambientKind({ seasonIndex: 1, hour: 23, weather: "clear" }), "firefly");
    assert.equal(ambientKind({ seasonIndex: 0, hour: 23, weather: "clear" }), "none");
    assert.equal(ambientKind({ seasonIndex: 2, hour: 12, weather: "clear" }), "leaf");
    assert.equal(ambientKind({ seasonIndex: 3, hour: 12, weather: "clear", snowCover: 0 }), "frost");
    assert.equal(ambientKind({ seasonIndex: 3, hour: 12, weather: "clear", snowCover: 0.5 }), "none");
    for (const weather of ["rain", "snow", "storm", "fog"]) {
        assert.equal(ambientKind({ seasonIndex: 1, hour: 12, weather }), "none");
    }
});

test("every particle kind fades across its dawn and dusk shoulder", () => {
    for (let seasonIndex = 0; seasonIndex < 4; seasonIndex++) {
        assert.equal(ambientFade({ seasonIndex, hour: 5.5 }), 0,
            "season " + seasonIndex + " must not start the day population at full size");
        assert.equal(ambientFade({ seasonIndex, hour: 6.5 }), 1);
        assert.equal(ambientFade({ seasonIndex, hour: 19.5 }), 1);
        assert.equal(ambientFade({ seasonIndex, hour: 20.5 }), 0,
            "season " + seasonIndex + " must fade its day particles out before the kind switches");
        let previous = ambientFade({ seasonIndex, hour: 19.4 });
        for (let step = 1; step <= 120; step++) {
            const hour = 19.4 + step / 60;
            if (hour > 22) break;
            const value = ambientFade({ seasonIndex, hour });
            assert.ok(Math.abs(value - previous) <= 0.02,
                "season " + seasonIndex + " particle opacity jumped at " + hour.toFixed(2));
            previous = value;
        }
    }
});

test("ambient motes are deterministic, bounded and move with wind", () => {
    const first = ambientSamples(12.5, "leaf", 18, 1);
    const second = ambientSamples(12.5, "leaf", 18, 1);
    assert.deepEqual(first, second);
    assert.equal(first.length, 18);
    assert.ok(first.length <= 34);
    for (const mote of first) {
        assert.ok(mote.x >= 0 && mote.x < 1, `x out of frame: ${mote.x}`);
        assert.ok(mote.y >= 0 && mote.y < 1, `y out of frame: ${mote.y}`);
        assert.ok(mote.size > 0 && mote.alpha > 0);
    }
    const later = ambientSamples(13.5, "leaf", 18, 1);
    assert.notDeepEqual(first.map(mote => mote.y), later.map(mote => mote.y));
    assert.notDeepEqual(ambientSamples(12.5, "leaf", 18, 2).map(mote => mote.x),
        first.map(mote => mote.x), "a gust must change the horizontal drift");
    assert.equal(ambientSamples(12.5, "none", 18, 1).length, 18,
        "the sampler is generic; the renderer owns the kind gate");
});

test("ambient motes reach the canvas and stay out of the frame when disabled", () => {
    const first = fakeContext();
    const count = drawAmbientMotes(first.ctx, { width: 800, height: 600 }, 1, "firefly", 10, 1);
    assert.equal(count, 10);
    assert.ok(first.calls.some(([name]) => name === "arc"));
    const none = fakeContext();
    assert.equal(drawAmbientMotes(none.ctx, { width: 800, height: 600 }, 1, "none", 10, 1), 0);
    assert.equal(none.calls.length, 0);
});

test("fog weather reaches the canvas as a veil plus readable banks", () => {
    const previousDocument = globalThis.document;
    // The renderer caches one sprite per process. Force a cold build so this
    // guard measures the actual lobe geometry, not whether a sibling test in
    // the same process happened to draw fog first. The current test order is
    // not part of the contract.
    resetFogSpriteCacheForTest();
    let spriteCalls = [];
    globalThis.document = {
        createElement() {
            const sprite = fakeContext();
            spriteCalls = sprite.calls;
            return {
                width: 0, height: 0,
                getContext: () => sprite.ctx,
            };
        },
    };
    try {
        const recorder = fakeContext();
        const count = drawFogBanks(recorder.ctx, { width: 800, height: 600 }, 12, { fogBanks: 5 });
        assert.equal(count, 5);
        assert.equal(opticalDiagnostics().fogBanks, 5);
        assert.ok(recorder.calls.some(([name]) => name === "createRadialGradient"),
            "fog needs its broad veil, not only isolated sprites");
        assert.ok(recorder.calls.filter(([name]) => name === "drawImage").length === 5,
            "every budgeted fog bank must reach the composited frame");
        // The sprite is built once from four overlapping radial lobes. One
        // smooth radial wash would flatten the weather back into a screen tint.
        const spriteArcs = spriteCalls.filter(([name]) => name === "arc");
        const spriteGradients = spriteCalls.filter(([name]) => name === "createRadialGradient");
        assert.equal(spriteArcs.length, 4,
            "the fog sprite must keep its four irregular lobes");
        assert.equal(new Set(spriteArcs.map(([, x, y, radius]) => `${x}:${y}:${radius}`)).size, 4,
            "the four fog lobes must occupy distinct positions and radii, not stack on one spot");
        for (const [, , , radius] of spriteArcs) {
            assert.ok(radius >= 70 && radius <= 122,
                `a fog lobe radius must stay a local billow, not fill the sprite: ${radius}`);
        }
        assert.equal(spriteCalls.filter(([name]) => name === "beginPath").length, 4,
            "each fog lobe must begin its own path, not one shared wash path");
        assert.equal(spriteCalls.filter(([name]) => name === "fill").length, 4,
            "each fog lobe must be filled separately, not one solid wash fill");
        assert.equal(spriteGradients.length, 4,
            "every fog lobe must carry its own density gradient");
        assert.equal(new Set(spriteGradients.map(([, x0, y0, r0, x1, y1, r1]) => `${x0}:${y0}:${r0}:${x1}:${y1}:${r1}`)).size, 4,
            "the four fog gradients must have distinct centres and radii");
        const spriteStops = spriteCalls.filter(([name]) => name === "gradient.addColorStop");
        assert.equal(spriteStops.length, 12,
            "each fog lobe gradient must carry its full three-stop density ramp");
        for (const offset of [0, 0.48, 1]) {
            assert.equal(spriteStops.filter(([, stop]) => stop === offset).length, 4,
                `all four fog gradients must carry the ${offset} density stop`);
        }
        const clear = fakeContext();
        assert.equal(drawFogBanks(clear.ctx, { width: 800, height: 600 }, 12, { fogBanks: 0 }), 0);
        assert.equal(clear.calls.length, 0, "clear weather must not paint a fog veil");
    } finally {
        if (previousDocument === undefined) delete globalThis.document;
        else globalThis.document = previousDocument;
    }
});

test("fog banks drift deterministically and stay bounded", () => {
    const first = fogBanks(10, 6);
    const second = fogBanks(10, 6);
    assert.deepEqual(first, second);
    assert.equal(first.length, 6);
    assert.ok(first.length <= 7);
    for (const bank of first) {
        assert.ok(bank.x >= 0 && bank.x < 1);
        assert.ok(bank.y >= 0 && bank.y < 1);
        // The tuned bank geometry is the player-visible fix; a regression to
        // one broad, faint wash must fail here, not only in a screenshot.
        assert.ok(bank.radius >= 0.085 && bank.radius <= 0.175,
            `fog bank radius left its readable range: ${bank.radius}`);
        assert.ok(bank.alpha >= 0.30 && bank.alpha <= 0.48,
            `fog bank alpha left its readable range: ${bank.alpha}`);
    }
    assert.notDeepEqual(first.map(bank => bank.x), fogBanks(11, 6).map(bank => bank.x));
    assert.equal(fogBanks(10, 99).length, 7);
    assert.equal(fogBanks(10, 0).length, 0);
});

test("water ripples read the live hydrology grid and respect the viewport", () => {
    const originalExplored = state.explored;
    const width = 8;
    const height = 8;
    const riverCode = Object.keys(WATER_TYPE_BY_CODE).find(code => WATER_TYPE_BY_CODE[code] === "river");
    assert.ok(riverCode, "the water catalog must expose a river type");
    state.explored = Array.from({ length: width }, () => Array(height).fill(true));
    const hydrology = {
        width, height,
        type: new Uint8Array(width * height).fill(Number(riverCode)),
        wet: new Uint8Array(width * height),
        channel: new Uint8Array(width * height),
        waterDistance: new Uint8Array(width * height),
    };
    try {
        const samples = waterRippleSamples(4, {
            hydrology, cameraX: 0, cameraY: 0, zoom: 1,
            width: 320, height: 320, maxCount: 24, stride: 1, season: null, light: 1,
        });
        assert.ok(samples.length > 0);
        assert.ok(samples.length <= 24);
        for (const sample of samples) {
            assert.ok(sample.x >= -48 && sample.x <= 320 + 48);
            assert.ok(sample.y >= -48 && sample.y <= 320 + 48);
            assert.ok(sample.alpha > 0 && sample.radius > 0);
        }
        assert.deepEqual(samples, waterRippleSamples(4, {
            hydrology, cameraX: 0, cameraY: 0, zoom: 1,
            width: 320, height: 320, maxCount: 24, stride: 1, season: null, light: 1,
        }));
        const dim = waterRippleSamples(4, {
            hydrology, cameraX: 0, cameraY: 0, zoom: 1,
            width: 320, height: 320, maxCount: 24, stride: 1, season: null, light: 0.1,
        });
        assert.ok(dim[0].alpha < samples[0].alpha);
        const out = waterRippleSamples(4, {
            hydrology, cameraX: 5000, cameraY: 5000, zoom: 1,
            width: 320, height: 320, maxCount: 24, stride: 1, season: null, light: 1,
        });
        assert.equal(out.length, 0);
        const floodplainCode = Object.keys(WATER_TYPE_BY_CODE).find(code => WATER_TYPE_BY_CODE[code] === "floodplain");
        assert.ok(floodplainCode, "the water catalog must expose a floodplain type");
        hydrology.type.fill(Number(floodplainCode));
        assert.equal(waterRippleSamples(4, {
            hydrology, cameraX: 0, cameraY: 0, zoom: 1,
            width: 320, height: 320, maxCount: 24, stride: 1, season: null, light: 1,
        }).length, 0, "damp floodplain ground must not carry open-water ripples");

        // An empty-water viewport must stop at the examination cap, not scan
        // the whole visible lattice. The explicit explored mask also keeps this
        // sampler independent of the module-global state.
        const emptySize = 512;
        const empty = {
            width: emptySize, height: emptySize,
            type: new Uint8Array(emptySize * emptySize),
            wet: new Uint8Array(emptySize * emptySize),
            channel: new Uint8Array(emptySize * emptySize),
            waterDistance: new Uint8Array(emptySize * emptySize),
        };
        const scanStats = {};
        const scanned = waterRippleSamples(0, {
            hydrology: empty, cameraX: 0, cameraY: 0, zoom: 0.09,
            width: 2560, height: 1440, maxCount: 18, maxExamined: 50, stride: 2,
            season: null, light: 1, stats: scanStats,
            explored: Array.from({ length: emptySize }, () => Array(emptySize).fill(true)),
        });
        assert.equal(scanned.length, 0);
        assert.equal(scanStats.examined, 50, "the empty-water scan must stop at the cap");
        assert.equal(scanStats.capped, true, "the cap must be reported as hit");
    } finally {
        state.explored = originalExplored;
    }
});

test("aerial haze is a screen wash and stays below the fog cap", () => {
    const recorder = fakeContext();
    const profile = {
        alpha: 0.12, color: "#cbd8d2",
    };
    const alpha = drawAerialPerspective(recorder.ctx, { width: 800, height: 600 }, profile);
    assert.equal(alpha, 0.12);
    assert.ok(recorder.calls.some(([name, ...args]) => name === "fillRect" && args[2] === 800 && args[3] === 600));
    assert.ok(recorder.calls.some(([name]) => name === "createRadialGradient"));
    // 1.6.8 is about distance, not just a flat tint: the centre stop must be
    // transparent and the outer stop must carry the full aerial alpha.
    const stops = recorder.calls.filter(([name]) => name === "gradient.addColorStop");
    assert.ok(stops.length >= 3, "the aerial wash must keep its radial falloff");
    assert.match(String(stops[0][2]), /rgba\([^)]*, 0\)$/);
    assert.doesNotMatch(String(stops[0][2]), /rgba\([^)]*, 1\)$/);
    assert.match(String(stops.at(-1)[2]), /rgba\([^)]*, 1\)$/,
        "the frame edge must receive the full haze wash");
    const clear = fakeContext();
    assert.equal(drawAerialPerspective(clear.ctx, { width: 10, height: 10 }, { alpha: 0, color: "#fff" }), 0);
    assert.equal(clear.calls.length, 0);
});

test("beginOpticalFrame records the shared sun and resets per-frame counts", () => {
    const original = {
        zoom: state.zoom, seasonIndex: state.seasonIndex, timeOfDay: state.timeOfDay,
        weather: state.weather, settings: state.settings,
    };
    try {
        state.zoom = 0.3;
        state.seasonIndex = 2;
        state.timeOfDay = 7;
        state.weather = "fog";
        state.settings = { ...(state.settings || {}), reduceMotion: false, forestPerformance: false };
        const budget = beginOpticalFrame();
        const readout = opticalDiagnostics();
        assert.equal(budget.fog, true);
        assert.ok(readout.sun.shadowX < 0, "a 07:00 sun has a morning shadow direction");
        assert.equal(readout.waterRipples, 0);
        assert.equal(readout.ambientMotes, 0);
        assert.equal(readout.fogBanks, 0);
        assert.equal(opticalWindMultiplier("storm"), 2.35);
        assert.equal(opticalWindMultiplier("clear"), 1);
    } finally {
        Object.assign(state, original);
    }
});
