import assert from "node:assert/strict";
import test from "node:test";

import { state } from "../../js/core/state.js";
import {
    aerialDaylightForTest, aerialPerspectiveFor, ambientFade, ambientKind, ambientMotes as ambientSamples,
    beginOpticalFrame, drawAerialPerspective, drawAmbientMotes, drawFogBanks, drawNightLights, drawWaterMotion,
    fogBanks, opticalBudgetFor, opticalDiagnostics,
    opticalWindMultiplier, resetFogSpriteCacheForTest, waterRippleSamples,
} from "../../js/presentation/rendering/optical-atmosphere.js";
import {
    buildingShadowPaintsForTest, resetBuildingShadowPaints,
} from "../../js/presentation/rendering/building-art.js";
import { buildingShadowHeightFor } from "../../js/presentation/rendering/building-shadow-height.js";
import {
    buildingShadowFor, daylightState, entityShadowFor, nightLightFactor,
    resetShadowStyleCacheForTest, shadowFillStyle, shadowStyleCacheSizeForTest,
    shadowWeatherGain, solarVector, treeShadowFor,
} from "../../js/presentation/rendering/daylight.js";
import { ZOOM_PRESETS, resolveZoomLevel } from "../../js/core/zoom-model.js";
import { ENTITY_LOD_BOUNDARIES, entityLodAt } from "../../js/core/entity-lod.js";
import { updateCamera } from "../../js/presentation/camera.js";
import { seasonPhase } from "../../js/world/season.js";
import {
    districtShadowAlpha, drawEntity, entityLodBlendForTest, entityLodBlendsForTest,
    entityLodBoundariesForTest, entityShadowPaintsForTest, paintEntityShadow,
    resetDistrictShadowPoseBuilds, districtShadowPoseBuildsForTest,
    resetEntityLodBlends, resetEntityShadowPaints,
} from "../../js/presentation/rendering/entities.js";
import { terrainDetailContentKeyForTest } from "../../js/presentation/rendering/terrain.js";
import { TYPE } from "../../js/core/types.js";
import { WATER_TYPE_BY_CODE } from "../../js/world/water.js";

// A fake context that also records the fillStyle in force at each fill, so a
// test can prove which tint a painter actually used instead of only that it
// called fill().
function styleRecordingContext() {
    const base = fakeContext();
    const fills = [];
    const ctx = new Proxy(base.ctx, {
        get(target, key) {
            if (key === "fill" || key === "fillRect") {
                return (...args) => {
                    fills.push(String(target.fillStyle));
                    target[key](...args);
                };
            }
            return target[key];
        },
    });
    return { ctx, fills };
}

function fakeContext() {
    const calls = [];
    const target = {
        globalAlpha: 1, fillStyle: "", strokeStyle: "", lineWidth: 1,
        globalCompositeOperation: "source-over",
    };
    const gradient = (...args) => {
        calls.push(["gradient", ...args]);
        return { addColorStop: (offset, colour) => { calls.push(["gradient.addColorStop", offset, colour]); } };
    };
    target.createRadialGradient = (...args) => {
        calls.push(["createRadialGradient", ...args]);
        return gradient(...args);
    };
    target.createLinearGradient = (...args) => {
        calls.push(["createLinearGradient", ...args]);
        return gradient(...args);
    };
    target.measureText = text => ({ width: String(text ?? "").length * 4 });
    const ctx = new Proxy(target, {
        get(object, key) {
            if (key in object) return object[key];
            return (...args) => { calls.push([String(key), ...args]); };
        },
        set(object, key, value) { object[key] = value; return true; },
    });
    return { ctx, calls };
}

test("entity LOD handoffs are continuous across every tier boundary", () => {
    const thresholds = { district: 0.14, rooftops: 0.55, interiors: 1.55, ground: 4.4 };
    const boundaries = entityLodBoundariesForTest();
    assert.deepEqual(boundaries.map(boundary => boundary.zoom), [0.14, 0.55, 1.55]);
    for (const boundary of boundaries) {
        assert.equal(entityLodBlendForTest(boundary.start, 1).active, false,
            "the window edge itself must be the resting tier, not a zero-weight blend");
        assert.equal(entityLodBlendForTest(boundary.end, 1).active, false);
        const midpoint = entityLodBlendForTest(boundary.zoom, 1);
        assert.equal(midpoint.active, true, "the threshold must be inside the handoff window");
        assert.equal(midpoint.lower, boundary.lower);
        assert.equal(midpoint.upper, boundary.upper);
        assert.ok(Math.abs(midpoint.weight - 0.5) < 1e-9, "the threshold must be the half-way frame");
        assert.equal(resolveZoomLevel(boundary.zoom - 1e-6, thresholds), boundary.lower);
        assert.equal(resolveZoomLevel(boundary.zoom, thresholds), boundary.upper);

        let previous = -1;
        for (let step = 0; step <= 40; step++) {
            const zoom = boundary.start + (boundary.end - boundary.start) * (step / 40);
            const blend = entityLodBlendForTest(zoom, 1);
            if (step === 0 || step === 40) {
                assert.equal(blend.active, false, "the window must end at both sides");
                continue;
            }
            assert.equal(blend.active, true, "no frame may fall through the window at " + zoom);
            assert.equal(blend.lower, boundary.lower);
            assert.equal(blend.upper, boundary.upper);
            assert.ok(blend.weight >= 0 && blend.weight <= 1);
            assert.ok(blend.weight >= previous, "the incoming tier must fade monotonically in");
            previous = blend.weight;
        }
        // The blend is driven by continuous effective zoom, not by the integer
        // tier: a downscaled canvas reaches the same boundary at a lower zoom.
        const scaled = entityLodBlendForTest(boundary.zoom * 0.5, 0.5);
        assert.equal(scaled.active, true);
        assert.equal(scaled.lower, boundary.lower);
        assert.equal(scaled.upper, boundary.upper);
    }
    // Every resting preset sits outside every window, so a normal player view
    // never pays a double draw.
    for (const preset of ZOOM_PRESETS) {
        assert.equal(entityLodBlendForTest(preset, 1).active, false,
            "preset " + preset + " must not be inside a handoff window");
    }
    // Ground (4.4) changes the optical/ground treatment, not the entity art.
    assert.equal(entityLodBlendForTest(4.4, 1).active, false);
    assert.equal(entityLodBlendForTest(4.4 * (1 - 0.01), 1).active, false);
});

test("the camera paces preset jumps through every handoff window", () => {
    const original = {
        zoom: state.zoom, zoomTarget: state.zoomTarget, zoomAnchor: state.zoomAnchor,
        zoomLevel: state.zoomLevel, renderScale: state.renderScale, canvas: state.canvas,
        camera: state.camera, worldW: state.worldW, worldH: state.worldH,
    };
    try {
        state.canvas = { width: 1366, height: 768 };
        state.camera = { x: 0, y: 0 };
        state.worldW = 200;
        state.worldH = 200;
        state.renderScale = 1;
        state.zoomAnchor = null;
        const runs = [];
        for (const from of ZOOM_PRESETS) {
            for (const to of ZOOM_PRESETS) {
                if (from !== to) runs.push([from, to]);
            }
        }
        runs.push([0.09, 5.4], [5.4, 0.09]);
        for (const delta of [1 / 60, 1 / 30]) {
            for (const [from, to] of runs) {
                state.zoom = from;
                state.zoomTarget = to;
                const weights = new Map();
                let frames = 0;
                while (state.zoom !== to && frames < 3000) {
                    updateCamera(delta);
                    frames += 1;
                    const effective = state.zoom / state.renderScale;
                    const blend = entityLodAt(effective, { active: false, lower: 0, upper: 0, weight: 0 });
                    if (blend.active) {
                        const entry = weights.get(blend.lower) || { weights: [], lower: blend.lower, upper: blend.upper };
                        entry.weights.push(blend.weight);
                        weights.set(blend.lower, entry);
                    }
                }
                assert.equal(state.zoom, to, `the camera must settle on ${to} from ${from}`);
                assert.ok(frames < 3000, `the camera must not stall at ${from} -> ${to}`);
                for (const boundary of ENTITY_LOD_BOUNDARIES) {
                    const crossed = from < boundary.zoom && to > boundary.zoom;
                    const reversed = from > boundary.zoom && to < boundary.zoom;
                    if (!crossed && !reversed) continue;
                    const entry = weights.get(boundary.lower);
                    assert.ok(entry, `no ${boundary.lower}->${boundary.upper} samples at ${delta}s from ${from} to ${to}`);
                    assert.equal(entry.lower, boundary.lower);
                    assert.equal(entry.upper, boundary.upper);
                    assert.ok(entry.weights.length >= 6,
                        `only ${entry.weights.length} frames in the ${boundary.lower}->${boundary.upper} window`);
                    let previous = reversed ? 1 : 0;
                    for (const weight of entry.weights) {
                        assert.ok(Math.abs(weight - previous) <= 0.2,
                            `a ${Math.abs(weight - previous).toFixed(3)} weight step popped in the ${boundary.lower}->${boundary.upper} window`);
                        previous = weight;
                    }
                }
            }
        }
    } finally {
        Object.assign(state, original);
    }
});

// A context that records the alpha and accumulated scale of every visible
// mark. The fake context has no real save stack, so this wrapper restores both
// values itself; that makes the recorded values match what a canvas would use.
function alphaScaleRecordingContext() {
    const base = fakeContext();
    const target = base.ctx;
    const events = [];
    const stack = [];
    let scale = 1;
    const ctx = new Proxy(target, {
        get(object, key) {
            if (key === "save") {
                return () => {
                    stack.push({ alpha: object.globalAlpha, scale });
                    object.save();
                };
            }
            if (key === "restore") {
                return () => {
                    const saved = stack.pop();
                    object.restore();
                    if (saved) {
                        object.globalAlpha = saved.alpha;
                        scale = saved.scale;
                    }
                };
            }
            if (key === "scale") {
                return (sx, sy) => {
                    scale *= sx;
                    object.scale(sx, sy);
                };
            }
            if (key === "fillRect" || key === "drawImage") {
                return (...args) => {
                    events.push({ name: key, alpha: object.globalAlpha, scale });
                    object[key](...args);
                };
            }
            return object[key];
        },
        set(object, key, value) { object[key] = value; return true; },
    });
    return { ctx, events };
}

test("the handoff paints complementary alpha and a centre-anchored scale", () => {
    const previousDocument = globalThis.document;
    globalThis.document = {
        createElement() {
            const sprite = fakeContext();
            return { width: 0, height: 0, getContext: () => sprite.ctx };
        },
    };
    const original = {
        zoomLevel: state.zoomLevel, zoom: state.zoom, renderScale: state.renderScale,
        seasonIndex: state.seasonIndex, dayOfYear: state.dayOfYear, timeOfDay: state.timeOfDay,
        weather: state.weather, canvas: state.canvas, settings: state.settings,
        selectedBuildingId: state.selectedBuildingId,
    };
    try {
        state.zoomLevel = 4;
        state.renderScale = 1;
        state.seasonIndex = 1;
        state.dayOfYear = 150;
        state.weather = "clear";
        state.timeOfDay = 12;
        state.canvas = { width: 800, height: 600 };
        state.settings = { ...(state.settings || {}) };
        state.selectedBuildingId = null;
        const building = {
            id: "lod-alpha-building", x: 2, y: 2, type: TYPE.HOUSE, footprintScale: 1,
            hp: 10, maxHp: 10, dead: false,
            isBuilding: () => true, isFriendly: () => true, isEnemy: () => false,
        };
        state.zoom = 1.55;
        resetBuildingShadowPaints();
        const recording = alphaScaleRecordingContext();
        drawEntity(recording.ctx, building, 0, 1.55, { x: 0, y: 0 });
        const roofs = recording.events.filter(event => event.name === "drawImage");
        const interiors = recording.events.filter(event => event.name === "fillRect");
        assert.ok(roofs.some(event => Math.abs(event.alpha - 0.5) < 1e-9),
            "the outgoing roof must paint at half alpha");
        assert.ok(interiors.some(event => Math.abs(event.alpha - 0.5) < 1e-9),
            "the incoming interior must paint at half alpha");
        assert.ok(roofs.some(event => event.scale < 0.999),
            "the outgoing tier must anchor its scale at the centre");
        assert.ok(interiors.some(event => event.scale > 1.001),
            "the incoming tier must anchor its scale at the centre");
        assert.equal(buildingShadowPaintsForTest(), 1,
            "the 3->4 handoff must paint the solar hull once, not once per tier");
    } finally {
        Object.assign(state, original);
        if (previousDocument === undefined) delete globalThis.document;
        else globalThis.document = previousDocument;
    }
});

test("a mixed district solves each caster height once per static frame", () => {
    const original = {
        zoomLevel: state.zoomLevel, zoom: state.zoom, renderScale: state.renderScale,
        seasonIndex: state.seasonIndex, dayOfYear: state.dayOfYear, timeOfDay: state.timeOfDay,
        weather: state.weather, canvas: state.canvas,
    };
    try {
        state.zoomLevel = 2;
        state.zoom = 0.42;
        state.renderScale = 1;
        state.seasonIndex = 1;
        state.dayOfYear = 153;
        state.weather = "clear";
        state.timeOfDay = 9.75;
        state.canvas = { width: 800, height: 600 };
        const types = [TYPE.HOUSE, TYPE.WALL, TYPE.TOWER];
        const buildings = Array.from({ length: 60 }, (_, index) => ({
            id: "district-cache-" + index, x: 2 + (index % 10), y: 2 + Math.floor(index / 10),
            type: types[index % types.length], footprintScale: 1, hp: 10, maxHp: 10,
            dead: false, isBuilding: () => true, isFriendly: () => true, isEnemy: () => false,
        }));
        resetDistrictShadowPoseBuilds();
        const frame = fakeContext();
        for (const building of buildings) drawEntity(frame.ctx, building, 0, 0.42, { x: 0, y: 0 });
        const firstFrame = districtShadowPoseBuildsForTest();
        assert.ok(firstFrame > 0 && firstFrame <= types.length,
            `a mixed district solved ${firstFrame} poses for ${buildings.length} bars`);
        for (const building of buildings) drawEntity(frame.ctx, building, 0, 0.42, { x: 0, y: 0 });
        assert.equal(districtShadowPoseBuildsForTest(), firstFrame,
            "an unchanged frame must reuse every cached height");
    } finally {
        Object.assign(state, original);
    }
});

test("shadow fill styles reuse one bounded cache without changing the string", () => {
    resetShadowStyleCacheForTest();
    const first = shadowFillStyle(1, 0.5);
    assert.equal(first, "rgba(7,14,19,0.500)");
    assert.equal(shadowStyleCacheSizeForTest(), 1);
    for (let index = 0; index < 200; index++) shadowFillStyle(1, 0.5);
    assert.equal(shadowStyleCacheSizeForTest(), 1, "a steady street must not grow the cache");
    assert.equal(shadowFillStyle(1.0001, 0.5001), first,
        "quantized altitude and alpha must hit the same entry");
    assert.equal(shadowStyleCacheSizeForTest(), 1);
    for (let index = 0; index < 700; index++) {
        shadowFillStyle((index % 20) / 20, ((index * 7) % 100) / 100);
    }
    assert.ok(shadowStyleCacheSizeForTest() <= 512,
        "the style cache must stay bounded: " + shadowStyleCacheSizeForTest());
});

test("drawEntity cross-fades both LOD tiers only inside the window", () => {
    const previousDocument = globalThis.document;
    globalThis.document = {
        createElement() {
            const sprite = fakeContext();
            return { width: 0, height: 0, getContext: () => sprite.ctx };
        },
    };
    const original = {
        zoomLevel: state.zoomLevel, zoom: state.zoom, renderScale: state.renderScale,
        seasonIndex: state.seasonIndex, dayOfYear: state.dayOfYear, timeOfDay: state.timeOfDay,
        weather: state.weather, canvas: state.canvas, settings: state.settings,
        selectedBuildingId: state.selectedBuildingId,
    };
    try {
        state.zoomLevel = 3;
        state.renderScale = 1;
        state.seasonIndex = 1;
        state.dayOfYear = 150;
        state.weather = "clear";
        state.timeOfDay = 12;
        state.canvas = { width: 800, height: 600 };
        state.settings = { ...(state.settings || {}) };
        state.selectedBuildingId = null;
        const building = {
            id: "lod-building-test", x: 2, y: 2, type: TYPE.HOUSE, footprintScale: 1,
            hp: 10, maxHp: 10, dead: false,
            isBuilding: () => true, isFriendly: () => true, isEnemy: () => false,
        };

        // At the threshold, both the district bar and the authored roof paint.
        state.zoom = 0.55;
        state.zoomLevel = 3;
        resetEntityLodBlends();
        const blendFrame = fakeContext();
        drawEntity(blendFrame.ctx, building, 0, 0.55, { x: 0, y: 0 });
        assert.equal(entityLodBlendsForTest(), 1, "one entity must pay exactly one handoff");
        assert.ok(blendFrame.calls.some(([name]) => name === "fillRect"),
            "the outgoing district bar must still paint at the threshold");
        assert.ok(blendFrame.calls.some(([name]) => name === "drawImage"),
            "the incoming authored roof must paint at the threshold");

        // Just outside the window the lower tier is gone: one roof, no bar, no
        // per-entity transition state or double draw.
        state.zoom = 0.55 * (1 + 0.061);
        state.zoomLevel = 3;
        resetEntityLodBlends();
        const roofOnly = fakeContext();
        drawEntity(roofOnly.ctx, building, 0, state.zoom, { x: 0, y: 0 });
        assert.equal(entityLodBlendsForTest(), 0);
        assert.ok(roofOnly.calls.some(([name]) => name === "drawImage"));
        assert.equal(roofOnly.calls.filter(([name, text]) => name === "fillText"
            && String(text || "").includes("RESIDENTIAL")).length, 0,
            "the dormant district bar must not paint outside its window");

        // A person changes badge art at the same boundary. The badge is text,
        // the rooftop body is a cached sprite, so the two signatures differ.
        const person = {
            id: "lod-person-test", x: 2, y: 2, type: TYPE.VILLAGER,
            hp: 10, maxHp: 10, dead: false, anim: 0, velocityX: 0, velocityY: 0,
            person: null,
            isBuilding: () => false, isFriendly: () => true, isEnemy: () => false,
        };
        state.zoom = 0.55;
        state.zoomLevel = 3;
        resetEntityLodBlends();
        const personBlend = fakeContext();
        drawEntity(personBlend.ctx, person, 0, 0.55, { x: 0, y: 0 });
        assert.equal(entityLodBlendsForTest(), 1);
        assert.ok(personBlend.calls.some(([name]) => name === "fillText"),
            "the outgoing district badge must still paint");
        assert.ok(personBlend.calls.some(([name]) => name === "drawImage"),
            "the incoming person icon must paint");

        // Enemies and deer are identical on tiers 2–4; they must not pay a
        // second fill that would only darken the same silhouette.
        const deer = {
            id: "lod-deer-test", x: 2, y: 2, type: TYPE.DEER,
            hp: 10, maxHp: 10, dead: false,
            isBuilding: () => false, isFriendly: () => false, isEnemy: () => false,
        };
        state.zoom = 0.55;
        state.zoomLevel = 3;
        resetEntityLodBlends();
        drawEntity(fakeContext().ctx, deer, 0, 0.55, { x: 0, y: 0 });
        assert.equal(entityLodBlendsForTest(), 0, "unchanged silhouette must not double-paint");
    } finally {
        Object.assign(state, original);
        if (previousDocument === undefined) delete globalThis.document;
        else globalThis.document = previousDocument;
    }
});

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

test("cast shadows soften in bad weather without leaving the ground", () => {
    const clear = buildingShadowFor(12, "summer", 10, 1, "clear");
    const rain = buildingShadowFor(12, "summer", 10, 1, "rain");
    const storm = buildingShadowFor(12, "summer", 10, 1, "storm");
    const fog = buildingShadowFor(12, "summer", 10, 1, "fog");
    assert.ok(fog.alpha > 0 && fog.alpha < clear.alpha * 0.5,
        `fog must diffuse the footprint, not delete it: ${fog.alpha} vs ${clear.alpha}`);
    assert.ok(storm.alpha < rain.alpha && rain.alpha < clear.alpha);
    assert.equal(fog.x, clear.x, "weather must not rotate the shadow");
    assert.equal(fog.reach, clear.reach, "weather must not change the shadow length");
    assert.equal(clear.softness, 0, "a clear noon keeps a hard footprint");
    assert.ok(fog.softness > rain.softness && rain.softness > clear.softness,
        "fog must request the widest penumbra");
    assert.equal(shadowWeatherGain("clear"), 1);
    assert.equal(shadowWeatherGain("fog"), 0.24);
    assert.equal(shadowWeatherGain("unknown-weather"), 0.85,
        "an unknown weather name must still ground a saved realm");
    // The default argument stays the authored clear sky, so every existing
    // caller that does not know about weather keeps its old shadow.
    assert.deepEqual(buildingShadowFor(12, "summer", 10, 1), clear);
});

test("people shadows follow the sun, lengthen low and vanish at night", () => {
    const dawn = entityShadowFor(6.25, "summer", 1, "clear");
    const noon = entityShadowFor(12, "summer", 1, "clear");
    const dusk = entityShadowFor(17.75, "summer", 1, "clear");
    const night = entityShadowFor(23, "summer", 1, "clear");
    assert.ok(dawn.x < 0, "a morning person casts west");
    assert.ok(dusk.x > 0, "an evening person casts east");
    assert.ok(noon.y < 0, "a noon person casts north");
    assert.ok(dawn.reach > noon.reach && dusk.reach > noon.reach,
        "a low sun must throw a longer body shadow");
    assert.equal(night.alpha, 0, "no body shadow survives below the horizon");
    assert.ok(noon.alpha > 0.2 && noon.alpha <= 0.35);
    assert.ok(Number.isFinite(dawn.angle) && Number.isFinite(noon.angle));
    assert.ok(entityShadowFor(12, "summer", 1, "fog").alpha < noon.alpha * 0.5);
    assert.ok(entityShadowFor(12, "summer", 4, "clear").reach > noon.reach * 2,
        "the footprint must scale with the cell size");
    // The direction must agree with the rooftops at the same instant.
    const roof = buildingShadowFor(6.25, "summer", 10, 1, "clear");
    assert.equal(Math.sign(dawn.x), Math.sign(roof.x));
    assert.equal(Math.sign(noon.y), Math.sign(roof.y));
});

test("tree pools stretch with a low sun and vanish below the horizon", () => {
    const dawn = treeShadowFor(solarVector(6.25, "summer"), daylightState(6.25, "summer"), 1, 1);
    const noon = treeShadowFor(solarVector(12, "summer"), daylightState(12, "summer"), 1, 1);
    const night = treeShadowFor(solarVector(12, "summer"), daylightState(23, "summer"), 1, 1);
    assert.ok(dawn.reach > noon.reach,
        `a low sun must stretch the tree pool: ${dawn.reach} vs ${noon.reach}`);
    assert.ok(dawn.offsetX < 0, "a morning tree pool points west");
    assert.ok(noon.offsetY < 0, "a noon tree pool points north");
    assert.equal(night.alpha, 0, "no tree pool survives below the horizon");
    assert.ok(noon.alpha > 0 && noon.alpha <= 0.18);
    const shore = treeShadowFor(solarVector(12, "summer"), daylightState(12, "summer"), 1, 1, true);
    assert.ok(shore.radiusX > noon.radiusX && shore.alpha > noon.alpha,
        "a shore tree keeps a broader, stronger contact pool");
    // Weather is deliberately not a canopy input: keying the baked raster on
    // it re-rasterised a whole swamp viewport at every rain or fog transition.
    const reused = { reach: 0, offsetX: 0, offsetY: 0, radiusX: 0, radiusY: 0, alpha: 0 };
    const scratch = treeShadowFor(solarVector(12, "summer"), daylightState(12, "summer"), 1, 1, false, reused);
    assert.equal(scratch, reused, "the bake path must reuse its shadow object");
    assert.equal(scratch.alpha, noon.alpha);
    // A shadow exactly due north is -0, which must not fall back to the
    // default southward offset; that would bias the dawn pool by two pixels.
    const dueNorth = treeShadowFor({ shadowX: 0, shadowY: -0, elevation: 1 }, null, 1, 1);
    assert.ok(Object.is(dueNorth.offsetY, -0), "negative zero is a real direction, not missing data");
    const fallback = treeShadowFor(null, null, 1.6, 0.6);
    assert.ok(Number.isFinite(fallback.reach) && fallback.alpha > 0,
        "a preview without a sun reading still gets a grounded tree");
});

test("entity ground shadows reach the canvas and stop at night", () => {
    const original = {
        timeOfDay: state.timeOfDay, seasonIndex: state.seasonIndex, weather: state.weather,
    };
    try {
        state.seasonIndex = 1;
        state.weather = "clear";
        state.timeOfDay = 6.25;
        resetEntityShadowPaints();
        const dawn = fakeContext();
        assert.equal(paintEntityShadow(dawn.ctx, 100, 100, 1, 6, 1), 1);
        const ellipse = dawn.calls.find(([name]) => name === "ellipse");
        assert.ok(ellipse, "a daylight body must paint one ground ellipse");
        assert.ok(ellipse[1] < 100, `the dawn shadow must sit west of the body: ${ellipse[1]}`);
        assert.ok(ellipse[3] > 0 && ellipse[4] > 0);
        assert.equal(entityShadowPaintsForTest(), 1);
        state.timeOfDay = 23;
        const night = fakeContext();
        assert.equal(paintEntityShadow(night.ctx, 100, 100, 1, 6, 1), 0);
        assert.equal(night.calls.length, 0, "a night frame must not paint a solar pool");
        resetEntityShadowPaints();
        assert.equal(entityShadowPaintsForTest(), 0);
    } finally {
        Object.assign(state, original);
    }
});

test("a rooftop badge bakes no shadow and paints one sun pool", () => {
    const previousDocument = globalThis.document;
    let spriteCalls = [];
    globalThis.document = {
        createElement() {
            const sprite = fakeContext();
            spriteCalls = sprite.calls;
            return { width: 0, height: 0, getContext: () => sprite.ctx };
        },
    };
    const original = {
        zoomLevel: state.zoomLevel, zoom: state.zoom, seasonIndex: state.seasonIndex,
        timeOfDay: state.timeOfDay, weather: state.weather, canvas: state.canvas,
        settings: state.settings, selectedBuildingId: state.selectedBuildingId,
    };
    try {
        state.zoomLevel = 3;
        state.zoom = 2.4;
        state.seasonIndex = 1;
        state.weather = "clear";
        state.timeOfDay = 17.75;
        state.canvas = { width: 800, height: 600 };
        state.settings = { ...(state.settings || {}) };
        state.selectedBuildingId = null;
        const entity = {
            id: "badge-shadow-test", x: 2, y: 2, type: TYPE.VILLAGER, job: "woodcutter",
            hp: 10, maxHp: 10, anim: 0, velocityX: 0, velocityY: 0, person: null,
            isBuilding: () => false, isFriendly: () => true, isEnemy: () => false,
        };
        const dusk = fakeContext();
        drawEntity(dusk.ctx, entity, 0, 2.4, { x: 0, y: 0 });
        const duskEllipses = dusk.calls.filter(([name]) => name === "ellipse");
        assert.equal(duskEllipses.length, 1,
            "the badge must paint exactly one ground pool, not a baked duplicate");
        assert.ok(duskEllipses[0][1] > 230,
            "the dusk pool must sit east of the badge: " + duskEllipses[0][1]);
        const baked = spriteCalls.filter(([name]) => name === "ellipse");
        for (const [, x, y] of baked) {
            assert.ok(y < 0,
                `the cached badge sprite must not bake a ground shadow: ${x}, ${y}`);
        }
        state.timeOfDay = 23;
        const night = fakeContext();
        drawEntity(night.ctx, entity, 0, 2.4, { x: 0, y: 0 });
        assert.equal(night.calls.filter(([name]) => name === "ellipse").length, 0,
            "neither a baked nor a live pool may survive at 23:00");
    } finally {
        Object.assign(state, original);
        if (previousDocument === undefined) delete globalThis.document;
        else globalThis.document = previousDocument;
    }
});

test("the district badge band paints no live sun pool", () => {
    const original = {
        zoomLevel: state.zoomLevel, zoom: state.zoom, seasonIndex: state.seasonIndex,
        timeOfDay: state.timeOfDay, weather: state.weather, canvas: state.canvas,
        settings: state.settings, selectedBuildingId: state.selectedBuildingId,
    };
    try {
        state.zoomLevel = 2;
        state.zoom = 0.7;
        state.seasonIndex = 1;
        state.weather = "clear";
        state.timeOfDay = 17.75;
        state.canvas = { width: 800, height: 600 };
        state.settings = { ...(state.settings || {}) };
        state.selectedBuildingId = null;
        const entity = {
            id: "district-shadow-test", x: 2, y: 2, type: TYPE.VILLAGER, job: "woodcutter",
            hp: 10, maxHp: 10, anim: 0, velocityX: 0, velocityY: 0, person: null,
            isBuilding: () => false, isFriendly: () => true, isEnemy: () => false,
        };
        const district = fakeContext();
        drawEntity(district.ctx, entity, 0, 0.7, { x: 0, y: 0 });
        assert.equal(district.calls.filter(([name]) => name === "ellipse").length, 0,
            "fifty district badges must not spend fifty live ground fills");
        state.zoomLevel = 3;
        state.zoom = 2.4;
        const rooftop = fakeContext();
        drawEntity(rooftop.ctx, entity, 0, 2.4, { x: 0, y: 0 });
        assert.equal(rooftop.calls.filter(([name]) => name === "ellipse").length, 1,
            "the rooftop body keeps its one live sun pool");
    } finally {
        Object.assign(state, original);
    }
});

test("a district building projects one sun bar instead of a duplicated block", () => {
    const original = {
        zoomLevel: state.zoomLevel, zoom: state.zoom, seasonIndex: state.seasonIndex,
        dayOfYear: state.dayOfYear, timeOfDay: state.timeOfDay, weather: state.weather,
        canvas: state.canvas, settings: state.settings, selectedBuildingId: state.selectedBuildingId,
    };
    try {
        state.zoomLevel = 2;
        state.zoom = 0.42;
        state.seasonIndex = 1;
        state.dayOfYear = 150;
        state.weather = "clear";
        state.timeOfDay = 17.75;
        state.canvas = { width: 800, height: 600 };
        state.settings = { ...(state.settings || {}) };
        state.selectedBuildingId = null;
        const building = {
            id: "district-bar-test", x: 2, y: 2, type: TYPE.HOUSE, footprintScale: 1,
            hp: 10, maxHp: 10, dead: false,
            isBuilding: () => true, isFriendly: () => true, isEnemy: () => false,
        };
        const dusk = fakeContext();
        drawEntity(dusk.ctx, building, 0, 0.42, { x: 0, y: 0 });
        const rotate = dusk.calls.find(([name]) => name === "rotate");
        assert.ok(rotate, "a district footprint must be projected, not only translated");
        assert.ok(Math.abs(rotate[1]) < 0.2,
            "a 17:45 footprint points east: " + rotate[1]);
        const shadowFill = dusk.calls.find(([name]) => name === "fillRect");
        assert.ok(shadowFill && shadowFill[3] > 30,
            "the shadow bar must be longer than the house: " + JSON.stringify(shadowFill));

        state.timeOfDay = 12;
        const noon = fakeContext();
        drawEntity(noon.ctx, building, 0, 0.42, { x: 0, y: 0 });
        const noonRotate = noon.calls.find(([name]) => name === "rotate");
        assert.ok(noonRotate && Math.abs(noonRotate[1] + Math.PI / 2) < 0.2,
            "a noon footprint points north: " + (noonRotate ? noonRotate[1] : "missing"));

        state.timeOfDay = 23;
        const night = fakeContext();
        drawEntity(night.ctx, building, 0, 0.42, { x: 0, y: 0 });
        assert.equal(night.calls.find(([name]) => name === "rotate"), undefined,
            "no projected bar may survive after sunset");
    } finally {
        Object.assign(state, original);
    }
});

test("the aerial path uses the frame's continuous season phase, not a second season reading", () => {
    // The renderer solves seasonPhase once and gives it to beginOpticalFrame(),
    // aerialPerspectiveFor() and drawDaylightOverlay(). Aerial haze used to take
    // only seasonIndex and solve its own daylight state from the season name,
    // which drifted at the boundary between named seasons.
    const phase = seasonPhase(150, 1);
    const aerial = aerialDaylightForTest({ hour: 23, seasonIndex: 1, seasonPhase: phase });
    const direct = daylightState(23, "summer", phase);
    assert.equal(aerial.phase, direct.phase);
    assert.equal(aerial.alpha, direct.alpha);
    assert.equal(aerial.color, direct.color);
    assert.equal(aerial.night, direct.night);
    const midwinter = aerialDaylightForTest({ hour: 23, seasonIndex: 1, seasonPhase: phase + 2 });
    assert.ok(midwinter.alpha > aerial.alpha + 0.01,
        `the explicit phase must deepen the night veil: ${aerial.alpha} -> ${midwinter.alpha}`);
    // The public wash still exposes the same phase/altitude pair; the phase is
    // applied inside the shared daylight owner, not solved a second time.
    const wash = aerialPerspectiveFor({ hour: 23, seasonIndex: 1, seasonPhase: phase });
    assert.equal(wash.phase, direct.phase);
    assert.equal(wash.altitude, direct.altitude);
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
        // The drift wraps outside the viewport by more than half a bank, so a
        // bank crossing the edge cannot teleport visibly.
        assert.ok(bank.x >= -0.2 && bank.x <= 1.2, `fog bank x left its wrap range: ${bank.x}`);
        assert.ok(bank.y >= -0.32 && bank.y <= 1.32, `fog bank y left its wrap range: ${bank.y}`);
        // The tuned bank geometry is the player-visible fix; a regression to
        // one broad, faint wash must fail here, not only in a screenshot.
        assert.ok(bank.radius >= 0.085 && bank.radius <= 0.175,
            `fog bank radius left its readable range: ${bank.radius}`);
        assert.ok(bank.alpha >= 0 && bank.alpha <= 0.48,
            `fog bank alpha left its range: ${bank.alpha}`);
        if (bank.coverage >= 0.999) {
            assert.ok(bank.alpha >= 0.30 && bank.alpha <= 0.48,
                `a full fog bank alpha left its readable range: ${bank.alpha}`);
        }
    }
    assert.ok(first.filter(bank => bank.x > 0 && bank.x < 1 && bank.y > 0 && bank.y < 1).length >= 4,
        "most banks must start on screen instead of hiding behind the wrap margin");
    // A visible bank may drift but must never jump. The old fract() moved a
    // bank from the right edge to the left edge in one frame.
    for (let step = 0; step < 1200; step++) {
        const time = step * 0.25;
        const before = fogBanks(time, 6);
        const after = fogBanks(time + 0.25, 6);
        for (let index = 0; index < before.length; index++) {
            const a = before[index];
            const b = after[index];
            const visible = a.x > 0 && a.x < 1 && a.y > 0 && a.y < 1
                && b.x > 0 && b.x < 1 && b.y > 0 && b.y < 1;
            if (!visible) continue;
            assert.ok(Math.abs(a.x - b.x) < 0.02,
                `a visible fog bank jumped in x at ${time}s: ${a.x} -> ${b.x}`);
            assert.ok(Math.abs(a.y - b.y) < 0.02,
                `a visible fog bank jumped in y at ${time}s: ${a.y} -> ${b.y}`);
        }
    }
    assert.notDeepEqual(first.map(bank => bank.x), fogBanks(11, 6).map(bank => bank.x));
    assert.equal(fogBanks(10, 99).length, 7);
    assert.equal(fogBanks(10, 0).length, 0);
    // A zoom change alters the bank count. Surviving banks must keep their
    // identity: the old normalised layout moved all six when a seventh joined.
    let previous = null;
    for (let count = 4; count <= 7.001; count += 0.1) {
        const banks = fogBanks(10, count);
        if (previous) {
            for (let index = 0; index < Math.min(previous.length, banks.length); index++) {
                assert.ok(Math.abs(previous[index].x - banks[index].x) < 1e-9,
                    `a fog bank moved sideways when the budget rose to ${count}`);
                assert.ok(Math.abs(previous[index].y - banks[index].y) < 1e-9,
                    `a fog bank moved vertically when the budget rose to ${count}`);
            }
        }
        previous = banks;
    }
});

test("a zoom-dependent fog count fades one bank without moving the field", () => {
    let previous = null;
    for (let step = 0; step <= 100; step++) {
        const count = 4 + (3 * step) / 100;
        const banks = fogBanks(10, count);
        assert.ok(banks.length >= 4 && banks.length <= 7);
        if (previous) {
            for (let index = 0; index < Math.min(previous.length, banks.length); index++) {
                assert.ok(Math.abs(previous[index].x - banks[index].x) < 1e-9,
                    "a fog bank moved when the zoom budget changed at step " + step);
                assert.ok(Math.abs(previous[index].y - banks[index].y) < 1e-9,
                    "a fog bank drifted vertically when the zoom budget changed at step " + step);
                assert.ok(Math.abs(previous[index].alpha - banks[index].alpha) <= 0.02,
                    "a fog bank alpha stepped at zoom budget " + count);
            }
        }
        previous = banks;
    }
    const far = opticalBudgetFor({ zoom: 0.09, weather: "fog" });
    const close = opticalBudgetFor({ zoom: 5.4, weather: "fog" });
    assert.ok(far.fogBanks >= 4 && far.fogBanks <= 7);
    assert.ok(close.fogBanks >= 4 && close.fogBanks <= 7);
    assert.ok(far.fogBanks > close.fogBanks, "the far view keeps more fog banks");
});

test("fog banks wrap with the whole sprite offscreen on every canvas aspect", () => {
    // The sprite is square and sized from the longest axis, so the fixed 0.7
    // x span that was enough for the 1000x700 proof still showed a third of a
    // bank on a 390x844 phone when it wrapped. The span must cover the sprite
    // half-extent plus half the viewport in each normalised axis.
    const viewports = [
        { width: 390, height: 844 },
        { width: 1000, height: 700 },
        { width: 1600, height: 900 },
    ];
    const offscreen = (bank, axis) => {
        const position = bank[axis];
        const half = axis === "x" ? bank.halfX : bank.halfY;
        return position - half >= 1 - 1e-9 || position + half <= 1e-9;
    };
    for (const viewport of viewports) {
        const label = viewport.width + "x" + viewport.height;
        for (const bank of fogBanks(10, 6, viewport)) {
            assert.ok(bank.x >= 0.5 - bank.spanX && bank.x <= 0.5 + bank.spanX,
                `${label}: fog bank x left its span: ${bank.x}`);
            assert.ok(bank.y >= 0.5 - bank.spanY && bank.y <= 0.5 + bank.spanY,
                `${label}: fog bank y left its span: ${bank.y}`);
            assert.ok(0.5 + bank.spanX - bank.halfX > 1,
                `${label}: the right x wrap still shows part of the sprite`);
            assert.ok(0.5 - bank.spanX + bank.halfX < 0,
                `${label}: the left x wrap still shows part of the sprite`);
            assert.ok(0.5 + bank.spanY - bank.halfY > 1,
                `${label}: the bottom y wrap still shows part of the sprite`);
            assert.ok(0.5 - bank.spanY + bank.halfY < 0,
                `${label}: the top y wrap still shows part of the sprite`);
        }
        // Walk the drift and check the actual jump frames, not only the bounds:
        // both the last frame before a wrap and the first after it must be
        // completely outside the viewport.
        for (let step = 0; step < 2000; step++) {
            const before = fogBanks(step * 0.25, 6, viewport);
            const after = fogBanks(step * 0.25 + 0.25, 6, viewport);
            for (let index = 0; index < before.length; index++) {
                const a = before[index];
                const b = after[index];
                if (Math.abs(a.x - b.x) > 0.4) {
                    assert.ok(offscreen(a, "x") && offscreen(b, "x"),
                        `${label}: x wrap became visible at ${step * 0.25}s: ${a.x} -> ${b.x}`);
                }
                if (Math.abs(a.y - b.y) > 0.4) {
                    assert.ok(offscreen(a, "y") && offscreen(b, "y"),
                        `${label}: y wrap became visible at ${step * 0.25}s: ${a.y} -> ${b.y}`);
                }
            }
        }
    }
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

        // Ice used to switch every highlight off at 0.55 cover. The sampler
        // now fades them; the same hydrology at three temperatures must lose
        // alpha gradually and reach zero only at the hard 0.75 cutoff.
        const iceSize = 8;
        const iceHydrology = {
            width: iceSize, height: iceSize,
            type: new Uint8Array(iceSize * iceSize).fill(Number(riverCode)),
            water: new Uint8Array(iceSize * iceSize),
            channel: new Uint8Array(iceSize * iceSize),
            flowAccum: new Float32Array(iceSize * iceSize),
            temperature: new Float32Array(iceSize * iceSize),
            waterDistance: new Uint8Array(iceSize * iceSize),
            waterComponent: new Int16Array(iceSize * iceSize).fill(-1),
            sea: 0.33,
            lakes: [],
        };
        const winter = { snowCover: 0.51, flowFactor: 1 };
        const iceSample = (temperature, season = winter) => {
            iceHydrology.temperature.fill(temperature);
            return waterRippleSamples(4, {
                hydrology: iceHydrology, cameraX: 0, cameraY: 0, zoom: 1,
                width: 320, height: 320, maxCount: 24, stride: 1,
                season, light: 1,
                explored: Array.from({ length: iceSize }, () => Array(iceSize).fill(true)),
            });
        };
        const open = iceSample(0.34);
        const closing = iceSample(0.25);
        const shut = iceSample(0.15);
        assert.ok(open.length > 0 && closing.length > 0,
            "partial ice must still carry a fading highlight");
        assert.ok(closing[0].alpha < open[0].alpha,
            "more ice must lower the highlight alpha, not keep it constant");
        assert.equal(shut.length, 0, "collapsed ice must stop the highlights");
        // A cold, snowless frost can freeze the same river before snow cover
        // crosses the old 0.5 gate. The water temperature must trigger the ice
        // model so the player does not see open-water arcs over a frozen sheet.
        const coldSnap = { snowCover: 0.2, flowFactor: 1 };
        assert.ok(iceSample(0.34, coldSnap).length > 0,
            "warm water in a light-snow winter must keep its highlights");
        assert.equal(iceSample(0, coldSnap).length, 0,
            "cold water must freeze even when snow cover is below the old gate");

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

test("night windows consume the frame's single daylight reading", () => {
    const original = {
        zoom: state.zoom, seasonIndex: state.seasonIndex, timeOfDay: state.timeOfDay,
        dayOfYear: state.dayOfYear, weather: state.weather, settings: state.settings,
    };
    try {
        state.zoom = 1;
        state.seasonIndex = 1;
        state.dayOfYear = 172;
        state.timeOfDay = 12;
        state.weather = "clear";
        state.settings = { ...(state.settings || {}), reduceMotion: false, forestPerformance: false };
        const budget = beginOpticalFrame();
        const frameLight = opticalDiagnostics().light;
        assert.equal(frameLight.phase, "day");
        state.timeOfDay = 23;
        assert.equal(drawNightLights(fakeContext().ctx, { width: 400, height: 300 }, { x: 0, y: 0 }, 1, budget, []), 0,
            "a noon frame must not light windows after the clock jumps mid-frame");
        assert.equal(nightLightFactor(23, "summer", seasonPhase(172, 1), frameLight), 0);
        assert.ok(nightLightFactor(23, "summer", seasonPhase(172, 1)) > 0,
            "the night window still lights when no frame reading is supplied");
    } finally {
        Object.assign(state, original);
        beginOpticalFrame();
    }
});

test("the canopy content key ignores weather but follows the quarter-hour sun", () => {
    const before = {
        weather: state.weather,
        timeOfDay: state.timeOfDay,
        dayOfYear: state.dayOfYear,
        seasonIndex: state.seasonIndex,
        terrainCacheRevision: state.terrainCacheRevision,
    };
    try {
        state.timeOfDay = 12;
        state.dayOfYear = 150;
        state.seasonIndex = 1;
        state.terrainCacheRevision = 7;
        state.weather = "clear";
        const clear = terrainDetailContentKeyForTest();
        for (const weather of ["fog", "storm", "rain", "snow", "overcast"]) {
            state.weather = weather;
            assert.equal(terrainDetailContentKeyForTest(), clear,
                weather + " must not re-key the baked canopy");
        }
        state.timeOfDay = 12.25;
        assert.notEqual(terrainDetailContentKeyForTest(), clear,
            "a quarter-hour sun move must still re-key the canopy");
    } finally {
        state.weather = before.weather;
        state.timeOfDay = before.timeOfDay;
        state.dayOfYear = before.dayOfYear;
        state.seasonIndex = before.seasonIndex;
        state.terrainCacheRevision = before.terrainCacheRevision;
    }
});

test("a body pool fades continuously to zero instead of switching at a zoom tier", () => {
    const original = {
        timeOfDay: state.timeOfDay, seasonIndex: state.seasonIndex, weather: state.weather,
    };
    try {
        state.seasonIndex = 1;
        state.weather = "clear";
        state.timeOfDay = 17.75;
        const off = fakeContext();
        assert.equal(paintEntityShadow(off.ctx, 100, 100, 1, 6, 0), 0,
            "a zero fade must not paint a full-strength pool");
        assert.equal(off.calls.length, 0);
        const faint = fakeContext();
        assert.equal(paintEntityShadow(faint.ctx, 100, 100, 1, 6, 0.05), 1);
        assert.ok(faint.calls.some(([name]) => name === "ellipse"),
            "a partial fade must still reach the canvas, just lighter");
    } finally {
        Object.assign(state, original);
    }
});

test("a rooftop building paints one projected hull, not a translated duplicate", () => {
    const previousDocument = globalThis.document;
    globalThis.document = {
        createElement() {
            const sprite = fakeContext();
            return { width: 0, height: 0, getContext: () => sprite.ctx };
        },
    };
    const original = {
        zoomLevel: state.zoomLevel, zoom: state.zoom, seasonIndex: state.seasonIndex,
        dayOfYear: state.dayOfYear, timeOfDay: state.timeOfDay, weather: state.weather,
        canvas: state.canvas, settings: state.settings, selectedBuildingId: state.selectedBuildingId,
        terrainVersion: state.terrainVersion,
    };
    try {
        state.zoomLevel = 3;
        state.zoom = 2.4;
        state.seasonIndex = 1;
        state.dayOfYear = 150;
        state.weather = "clear";
        state.timeOfDay = 12;
        state.canvas = { width: 800, height: 600 };
        state.settings = { ...(state.settings || {}) };
        state.selectedBuildingId = null;
        const building = {
            id: "hull-shadow-test", x: 2, y: 2, type: TYPE.HOUSE, footprintScale: 1,
            hp: 10, maxHp: 10, dead: false,
            isBuilding: () => true, isFriendly: () => true, isEnemy: () => false,
        };
        resetBuildingShadowPaints();
        const noon = fakeContext();
        drawEntity(noon.ctx, building, 0, 2.4, { x: 0, y: 0 });
        assert.equal(buildingShadowPaintsForTest(), 1,
            "a daylight rooftop must paint exactly one projected hull");
        const noonSegments = noon.calls.filter(([name]) => name === "lineTo").length;
        assert.ok(noonSegments >= 3,
            "the shadow must be a polygon hull, not one offset rectangle: " + noonSegments);
        assert.ok(noon.calls.some(([name]) => name === "closePath"));
        // A taller type must request a longer footprint than a low wall.
        assert.ok(buildingShadowHeightFor(TYPE.TOWER) > buildingShadowHeightFor(TYPE.HOUSE));
        assert.ok(buildingShadowHeightFor(TYPE.HOUSE) > buildingShadowHeightFor(TYPE.WALL));
        // A low sun throws a longer hull than noon at the same camera.
        state.timeOfDay = 17.75;
        resetBuildingShadowPaints();
        const dusk = fakeContext();
        drawEntity(dusk.ctx, building, 0, 2.4, { x: 0, y: 0 });
        assert.equal(buildingShadowPaintsForTest(), 1);
        const duskX = Math.max(...dusk.calls.filter(([name]) => name === "lineTo").map(call => call[1]));
        const noonX = Math.max(...noon.calls.filter(([name]) => name === "lineTo").map(call => call[1]));
        assert.ok(duskX > noonX + 4,
            `the dusk hull must reach east of the noon hull: ${noonX} -> ${duskX}`);
        state.timeOfDay = 23;
        resetBuildingShadowPaints();
        const night = fakeContext();
        drawEntity(night.ctx, building, 0, 2.4, { x: 0, y: 0 });
        assert.equal(buildingShadowPaintsForTest(), 0, "no hull may survive below the horizon");
    } finally {
        Object.assign(state, original);
        if (previousDocument === undefined) delete globalThis.document;
        else globalThis.document = previousDocument;
    }
});

test("water highlights rotate with the clock instead of ticking in place", () => {
    const originalHydrology = state.hydrology;
    const originalExplored = state.explored;
    const originalSeason = {
        dayOfYear: state.dayOfYear, seasonIndex: state.seasonIndex, timeOfDay: state.timeOfDay,
        weather: state.weather, settings: state.settings,
    };
    state.dayOfYear = 150;
    state.seasonIndex = 1;
    state.timeOfDay = 12;
    state.weather = "clear";
    state.settings = { ...(state.settings || {}), reduceMotion: false, forestPerformance: false };
    const width = 6;
    const height = 6;
    const riverCode = Object.keys(WATER_TYPE_BY_CODE).find(code => WATER_TYPE_BY_CODE[code] === "river");
    assert.ok(riverCode);
    state.explored = Array.from({ length: width }, () => Array(height).fill(true));
    state.hydrology = {
        width, height,
        type: new Uint8Array(width * height).fill(Number(riverCode)),
        wet: new Uint8Array(width * height),
        channel: new Uint8Array(width * height),
        waterDistance: new Uint8Array(width * height),
    };
    try {
        beginOpticalFrame();
        // Close-reading zoom; the far-water policy hides these arcs below 1.6
        // CSS zoom, and that rule has its own test.
        const budget = { waterCount: 20, waterScan: 200, waterStride: 1, zoom: 2 };
        const first = fakeContext();
        const count = drawWaterMotion(first.ctx, { width: 240, height: 240 }, { x: 0, y: 0 }, 2, 4, budget);
        assert.ok(count > 0);
        const second = fakeContext();
        drawWaterMotion(second.ctx, { width: 240, height: 240 }, { x: 0, y: 0 }, 2, 5, budget);
        const arcs = call => call.calls.filter(([name]) => name === "arc");
        const a = arcs(first);
        const b = arcs(second);
        assert.ok(a.length > 0 && a.length === b.length);
        assert.notEqual(a[0][4], b[0][4],
            "the arc start angle must advance with the clock, not breathe in place");
        // A negative sweep must be drawn anticlockwise. Without the flag the
        // canvas walks the long way round (about 1.22 PI instead of 0.78 PI),
        // turning half the highlights into near-full circles.
        for (const call of [...a, ...b]) {
            const start = call[4];
            const end = call[5];
            assert.equal(call[6], end < start,
                "a negative water sweep must set anticlockwise");
            assert.ok(Math.abs(end - start) <= Math.PI * 0.78 + 1e-9,
                "a water highlight must keep its short authored span");
        }
        assert.ok([...a, ...b].some(call => call[5] < call[4]),
            "the scene must include a negative sweep so the flag is exercised");
        // The water pass must paint the noon frame it began with, not solve a
        // second reading after the clock jumps mid-frame.
        state.timeOfDay = 23;
        const afterJump = fakeContext();
        drawWaterMotion(afterJump.ctx, { width: 240, height: 240 }, { x: 0, y: 0 }, 2, 5, budget);
        assert.deepEqual(arcs(afterJump), b,
            "water highlights must consume the frame's daylight reading");
    } finally {
        state.hydrology = originalHydrology;
        state.explored = originalExplored;
        state.dayOfYear = originalSeason.dayOfYear;
        state.seasonIndex = originalSeason.seasonIndex;
        state.timeOfDay = originalSeason.timeOfDay;
        state.weather = originalSeason.weather;
        state.settings = originalSeason.settings;
        beginOpticalFrame();
    }
});

test("roof, body and district shadows share one sky tint", () => {
    const original = {
        timeOfDay: state.timeOfDay, seasonIndex: state.seasonIndex, weather: state.weather,
        dayOfYear: state.dayOfYear, zoom: state.zoom, zoomLevel: state.zoomLevel,
        canvas: state.canvas, settings: state.settings, selectedBuildingId: state.selectedBuildingId,
    };
    const previousDocument = globalThis.document;
    globalThis.document = {
        createElement() {
            const sprite = fakeContext();
            return { width: 0, height: 0, getContext: () => sprite.ctx };
        },
    };
    try {
        state.seasonIndex = 1;
        state.dayOfYear = 150;
        state.weather = "clear";
        state.timeOfDay = 12;
        state.zoom = 2.4;
        state.zoomLevel = 3;
        state.canvas = { width: 800, height: 600 };
        state.settings = { ...(state.settings || {}) };
        state.selectedBuildingId = null;
        const noonRoof = buildingShadowFor(12, "summer", 1, 1);
        const noonBody = entityShadowFor(12, "summer", 1);
        assert.ok(Number.isFinite(noonRoof.altitude) && Number.isFinite(noonBody.altitude));
        const channels = style => {
            const match = /rgba\((\d+),(\d+),(\d+),([\d.]+)\)/.exec(String(style));
            assert.ok(match, "the shadow fill must stay a complete rgba string: " + style);
            return match.slice(1, 4).map(Number);
        };
        // A body pool is one ellipse and one fill: read the fillStyle it used.
        const noon = fakeContext();
        assert.equal(paintEntityShadow(noon.ctx, 100, 100, 1, 6, 1), 1);
        const noonChannels = channels(noon.ctx.fillStyle);
        state.timeOfDay = 17.75;
        const dusk = fakeContext();
        assert.equal(paintEntityShadow(dusk.ctx, 100, 100, 1, 6, 1), 1);
        const duskChannels = channels(dusk.ctx.fillStyle);
        assert.ok(duskChannels[2] >= noonChannels[2] + 8,
            `a dusk body pool must pick up the sky blue: ${noon.ctx.fillStyle} -> ${dusk.ctx.fillStyle}`);
        assert.ok(duskChannels[0] >= noonChannels[0]);

        const building = {
            id: "tint-shadow-test", x: 2, y: 2, type: TYPE.HOUSE, footprintScale: 1,
            hp: 10, maxHp: 10, dead: false,
            isBuilding: () => true, isFriendly: () => true, isEnemy: () => false,
        };
        // Paint a real rooftop through a style-recording context. The contact
        // and penumbra passes are plain rgba fills; the shadow tint must move
        // blue with the low sun, so a hardcoded black roof fails here. Only
        // fills in the shadow-tint channel range are considered, ignoring the
        // authored roof palette.
        const shadowChannelFills = fills => fills
            .map(style => /rgba\((\d+),(\d+),(\d+),([\d.]+)\)/.exec(String(style)))
            .filter(Boolean)
            .map(match => match.slice(1, 4).map(Number))
            .filter(rgb => rgb[0] <= 12 && rgb[1] <= 16 && rgb[2] <= 34);
        state.timeOfDay = 12;
        const roofNoonCtx = styleRecordingContext();
        drawEntity(roofNoonCtx.ctx, building, 0, 2.4, { x: 0, y: 0 });
        const roofNoon = shadowChannelFills(roofNoonCtx.fills);
        assert.ok(roofNoon.length >= 1, "a noon roof must paint a sky-tinted shadow fill");
        state.timeOfDay = 17.75;
        const roofDuskCtx = styleRecordingContext();
        drawEntity(roofDuskCtx.ctx, building, 0, 2.4, { x: 0, y: 0 });
        const roofDusk = shadowChannelFills(roofDuskCtx.fills);
        assert.ok(roofDusk.length >= 1, "a dusk roof must paint a sky-tinted shadow fill");
        assert.ok(Math.max(...roofDusk.map(rgb => rgb[2])) >= Math.max(...roofNoon.map(rgb => rgb[2])) + 8,
            "a dusk roof hull must share the sky blue");

        // The district bar is a single projected rect. Compare the fill it
        // actually set against the style the shared tint owner produces for the
        // same cached pose and hour, so a hardcoded black bar cannot pass.
        state.zoomLevel = 2;
        const districtStyle = hour => {
            const pose = buildingShadowFor(hour, "summer", 2.4, 0.9, "clear", seasonPhase(150, 1));
            return shadowFillStyle(pose.altitude, districtShadowAlpha(pose));
        };
        state.timeOfDay = 12;
        const districtNoon = styleRecordingContext();
        drawEntity(districtNoon.ctx, building, 0, 2.4, { x: 0, y: 0 });
        const noonDistrictStyle = districtStyle(12);
        assert.ok(districtNoon.fills.includes(noonDistrictStyle),
            "the district bar must use the shared noon tint: " + noonDistrictStyle);
        state.timeOfDay = 17.75;
        const districtDusk = styleRecordingContext();
        drawEntity(districtDusk.ctx, building, 0, 2.4, { x: 0, y: 0 });
        const duskDistrictStyle = districtStyle(17.75);
        assert.ok(districtDusk.fills.includes(duskDistrictStyle),
            "the district bar must use the shared dusk tint: " + duskDistrictStyle);
        assert.ok(channels(duskDistrictStyle)[2] >= channels(noonDistrictStyle)[2] + 8,
            "the district bar tints toward the sky at dusk");
    } finally {
        Object.assign(state, original);
        if (previousDocument === undefined) delete globalThis.document;
        else globalThis.document = previousDocument;
    }
});
