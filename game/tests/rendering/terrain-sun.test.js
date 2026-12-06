import test from "node:test";
import assert from "node:assert/strict";

import { state } from "../../js/core/state.js";
import { buildingShadowFor, seasonalSunStrength, solarVector } from "../../js/presentation/rendering/daylight.js";
import { terrainSunState } from "../../js/presentation/rendering/terrain-webgl.js";
import { fadingContext, fadingContextStatsForTest, forestDetailFade } from "../../js/presentation/rendering/terrain.js";
import { treeLodBlend } from "../../js/presentation/rendering/terrain-detail-grid.js";

test("the forest floor fades in below the restored band and is full by 0.52", () => {
    assert.equal(forestDetailFade(0.4), 0, "far map must keep the floor off");
    assert.equal(forestDetailFade(0.46), 0, "the fade starts below the restored band");
    assert.ok(Math.abs(forestDetailFade(0.49) - 0.5) < 1e-9, "the midpoint is below 0.52");
    assert.equal(forestDetailFade(0.52), 1, "the floor is fully baked at the restored band");
    assert.equal(forestDetailFade(0.55), 1, "0.55 carries the complete floor");
    assert.equal(forestDetailFade(2.4), 1, "close zoom stays fully detailed");
    let previous = -1;
    for (let zoom = 0.46; zoom <= 0.5201; zoom += 0.002) {
        const value = forestDetailFade(zoom);
        assert.ok(value >= 0 && value <= 1, "fade must stay a budget: " + value);
        assert.ok(value >= previous - 1e-9, "fade must be monotonic at " + zoom.toFixed(3));
        assert.equal(value, treeLodBlend(zoom), "the floor and canopy must share one ramp at " + zoom.toFixed(3));
        previous = value;
    }
    for (const zoom of [0.52, 0.55, 0.58, 0.6, 0.95]) {
        assert.equal(forestDetailFade(zoom), 1, "no half-transparent restored wood at " + zoom);
    }
});

test("a fading context scales every authored alpha, not only direct writes", () => {
    let fills = 0;
    const target = { globalAlpha: 0.4, fill() { fills += 1; } };
    const faded = fadingContext(target, 0.5);
    faded.globalAlpha = 0.8;
    assert.equal(target.globalAlpha, 0.4, "the bake context must receive half of the authored alpha");
    faded.fill();
    assert.equal(fills, 1, "methods must reach the real context with its own this");
    assert.equal(fadingContext(target, 1), target, "a settled zoom must not pay for a proxy");
    const statsBefore = fadingContextStatsForTest();
    assert.equal(fadingContext(target, 0.5), faded,
        "a bake must reuse one wrapper per context and alpha, not allocate per tile");
    const statsAfterReuse = fadingContextStatsForTest();
    assert.equal(statsAfterReuse.created, statsBefore.created,
        "reuse must not create another wrapper");
    assert.ok(statsAfterReuse.reused > statsBefore.reused, "reuse must be observable");
    const statsBeforeNew = fadingContextStatsForTest();
    assert.notEqual(fadingContext(target, 0.25), faded,
        "a different fade still gets its own wrapper");
    assert.equal(fadingContextStatsForTest().created, statsBeforeNew.created + 1,
        "a new alpha must create exactly one wrapper");

    // Nested fades compose multiplicatively. A helper that sets alpha inside a
    // faded wrapper must still land on target * outer * inner.
    const nestedTarget = { globalAlpha: 1 };
    const nested = fadingContext(fadingContext(nestedTarget, 0.5), 0.8);
    nested.globalAlpha = 1;
    assert.ok(Math.abs(nestedTarget.globalAlpha - 0.4) < 1e-9,
        "nested fades must compose multiplicatively");

    // Churning past the cap clears the small map instead of growing forever.
    const capTarget = { globalAlpha: 1 };
    const firstCapWrapper = fadingContext(capTarget, 0.123);
    const clearsBefore = fadingContextStatsForTest().clears;
    for (let index = 1; index <= 40; index += 1) {
        fadingContext(capTarget, index / 100 + 0.001);
    }
    assert.equal(fadingContextStatsForTest().clears, clearsBefore + 1,
        "the bounded wrapper cache must clear exactly once for this churn");
    const afterClear = fadingContext(capTarget, 0.123);
    assert.notEqual(afterClear, firstCapWrapper,
        "after a clear the old wrapper must not be reused; it gets a fresh one");
    capTarget.globalAlpha = 1;
    afterClear.globalAlpha = 1;
    assert.ok(Math.abs(capTarget.globalAlpha - 0.123) < 1e-9,
        "the fresh wrapper must still apply the correct alpha");
});

function withState(values, run) {
    const original = {};
    for (const key of Object.keys(values)) original[key] = state[key];
    Object.assign(state, values);
    try {
        return run();
    } finally {
        Object.assign(state, original);
    }
}

test("the ground shader reads the same daily sun as every authored caster", () => {
    withState({ timeOfDay: 12, weather: "clear", zoom: 0.95 }, () => {
        const noon = terrainSunState(1.5);
        state.timeOfDay = 6.25;
        const dawn = terrainSunState(1.5);
        state.timeOfDay = 23;
        const night = terrainSunState(1.5);

        assert.ok(dawn.slope < noon.slope,
            `a dawn sun needs a lower slope than noon: ${dawn.slope} vs ${noon.slope}`);
        assert.ok(dawn.step > noon.step,
            `a dawn sun needs a longer march step than noon: ${dawn.step} vs ${noon.step}`);
        assert.ok(dawn.strength > 0 && dawn.strength < noon.strength,
            `the dawn ground shadow must be present but weaker: ${dawn.strength} vs ${noon.strength}`);
        assert.equal(night.strength, 0,
            "no cast shadow may survive on the ground after sunset");
        assert.ok(night.direction[2] > 0.3,
            "the night ground keeps a moonlit shading floor instead of going black");

        const sun = solarVector(6.25, "summer", 1.5);
        assert.equal(dawn.shadowX, sun.shadowX,
            "the shader must use the shared shadow direction, not its own");
        assert.equal(dawn.shadowY, sun.shadowY);
        assert.equal(dawn.step, sun.step);

        // The old equality above held even with a disconnected seasonal height:
        // the normalized direction ignores elevation and both dawn steps clamp
        // to 3. Compare a non-capped hour, where the height really changes the
        // slope, and assert the shader reads the continuous shoulder value.
        state.timeOfDay = 8;
        const shoulder = solarVector(8, "summer", 1);
        const named = solarVector(8, "summer");
        const shaderShoulder = terrainSunState(1);
        assert.ok(Math.abs(named.elevation - shoulder.elevation) > 0.01,
            `the name-only fallback must differ from the continuous shoulder height: ${named.elevation} vs ${shoulder.elevation}`);
        assert.ok(Math.abs(shaderShoulder.slope - Math.max(0.25, Math.tan(Math.max(0.05, shoulder.elevation)))) < 1e-9,
            `the shader must read the continuous seasonal height: ${shaderShoulder.slope}`);
        assert.ok(Math.abs(shaderShoulder.strength - seasonalSunStrength(1)) < 1e-9,
            `the shader must read the continuous seasonal strength: ${shaderShoulder.strength}`);

        state.timeOfDay = 12;
        const roof = buildingShadowFor(12, "summer", 10, 1, "clear");
        assert.equal(Math.sign(noon.shadowX), Math.sign(roof.x));
        assert.equal(Math.sign(noon.shadowY), Math.sign(roof.y));
    });
});

test("winter lowers the ground sun and fog diffuses it without rotating it", () => {
    withState({ timeOfDay: 12, weather: "clear", zoom: 0.95 }, () => {
        const summer = terrainSunState(1);
        const winter = terrainSunState(3);
        assert.ok(winter.slope < summer.slope,
            `a winter noon must throw a longer ground shadow: ${winter.slope} vs ${summer.slope}`);

        state.weather = "fog";
        const fog = terrainSunState(1);
        state.weather = "clear";
        const clear = terrainSunState(1);
        assert.ok(fog.strength > 0 && fog.strength < clear.strength * 0.5,
            `fog must diffuse the hill shadow, not delete or keep it: ${fog.strength} vs ${clear.strength}`);
        assert.equal(fog.slope, clear.slope, "weather must not change the shadow length");
        assert.equal(fog.shadowX, clear.shadowX, "weather must not rotate the shadow");
    });
});

test("the ground sun does not jump at a season boundary", () => {
    withState({ timeOfDay: 12, weather: "clear", zoom: 0.95 }, () => {
        for (const boundary of [0, 1, 2, 3, 4]) {
            const before = terrainSunState(boundary - 0.001);
            const after = terrainSunState(boundary + 0.001);
            assert.ok(Math.abs(before.slope - after.slope) < 0.01,
                `the shader slope jumped at the season boundary ${boundary}: ${before.slope} -> ${after.slope}`);
            assert.ok(Math.abs(before.strength - after.strength) < 0.01,
                `the shader strength jumped at the season boundary ${boundary}: ${before.strength} -> ${after.strength}`);
        }
        const midsummer = terrainSunState(1.5);
        const shoulder = terrainSunState(0.999);
        assert.ok(midsummer.slope > shoulder.slope + 0.2,
            `the midsummer sun must climb above the shoulder: ${shoulder.slope} -> ${midsummer.slope}`);
    });
});

test("the ground shadow fade matches the authored horizon ramp", () => {
    withState({ timeOfDay: 17.75, weather: "clear", zoom: 0.95 }, () => {
        const golden = terrainSunState(1);
        state.timeOfDay = 18.1667;
        const afterSunset = terrainSunState(1);
        assert.ok(golden.strength > 0.2, "17:45 still throws a readable ground shadow");
        assert.equal(afterSunset.strength, 0,
            "18:10 is below the horizon and must match the roof cutoff");
    });
});
