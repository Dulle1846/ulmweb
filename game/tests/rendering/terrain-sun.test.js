import test from "node:test";
import assert from "node:assert/strict";

import { state } from "../../js/core/state.js";
import { buildingShadowFor, solarVector } from "../../js/presentation/rendering/daylight.js";
import { terrainSunState } from "../../js/presentation/rendering/terrain-webgl.js";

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
        const noon = terrainSunState(1);
        state.timeOfDay = 6.25;
        const dawn = terrainSunState(1);
        state.timeOfDay = 23;
        const night = terrainSunState(1);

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

        const sun = solarVector(6.25, "summer");
        assert.equal(dawn.shadowX, sun.shadowX,
            "the shader must use the shared shadow direction, not its own");
        assert.equal(dawn.shadowY, sun.shadowY);
        assert.equal(dawn.step, sun.step);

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
