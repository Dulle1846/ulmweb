// The living-world mix is a pure reading of a wood, a migration band and a
// settled realm. These assertions do not need an AudioContext: they pin the
// numbers the oscillator builder receives, including the silence of an empty
// road and the monotonic rise as a band or a settlement comes nearer.
import assert from "node:assert/strict";
import { test } from "node:test";
import { ambienceMix } from "../../js/core/forest-ambience.js";

const quietWood = {
    id: "quiet-wood",
    sound: { bed: "bog-wind", density: 0.2, silence: 0.8 },
};
const loudWood = {
    id: "loud-wood",
    sound: { bed: "needle-wind", density: 0.9, silence: 0.1 },
};

test("the ambience mix is silent on an empty open road", () => {
    const mix = ambienceMix(null, { weather: "clear", tide: { intensity: 0 }, realm: { intensity: 0 } });
    assert.deepEqual(mix, { forest: 0, tide: 0, realm: 0 });
});

test("a denser wood and a storm raise the forest layer", () => {
    const quiet = ambienceMix(quietWood, { weather: "clear", tide: { intensity: 0 }, realm: { intensity: 0 } });
    const loud = ambienceMix(loudWood, { weather: "clear", tide: { intensity: 0 }, realm: { intensity: 0 } });
    const storm = ambienceMix(loudWood, { weather: "storm", tide: { intensity: 0 }, realm: { intensity: 0 } });
    assert.ok(quiet.forest > 0 && quiet.forest < 0.4, "an old, silent wood stays quiet: " + quiet.forest);
    assert.ok(loud.forest > quiet.forest, "density and less silence must raise the bed");
    assert.ok(storm.forest > loud.forest, "a storm must be louder than clear weather");
    assert.ok(storm.forest <= 1 && quiet.forest <= 1);
});

test("weather scales the same wood without ever becoming silent", () => {
    const clear = ambienceMix(loudWood, { weather: "clear" });
    const rain = ambienceMix(loudWood, { weather: "rain" });
    const snow = ambienceMix(loudWood, { weather: "snow" });
    assert.ok(rain.forest > clear.forest);
    assert.ok(snow.forest < clear.forest);
    assert.ok(snow.forest > 0);
});

test("the tide and realm layers rise monotonically with their real distance", () => {
    let previousTide = -1;
    let previousRealm = -1;
    for (const intensity of [0, 0.05, 0.25, 0.5, 0.75, 1]) {
        const mix = ambienceMix(loudWood, {
            weather: "clear",
            tide: { intensity },
            realm: { intensity },
        });
        assert.ok(mix.tide >= previousTide, "tide must not fall as the band nears");
        assert.ok(mix.realm >= previousRealm, "realm must not fall as the settlement nears");
        assert.ok(mix.tide >= 0 && mix.tide <= 1);
        assert.ok(mix.realm >= 0 && mix.realm <= 1);
        previousTide = mix.tide;
        previousRealm = mix.realm;
    }
    assert.ok(previousTide > 0.9, "a band at the camera centre owns the tide bus");
    assert.ok(previousRealm > 0.9, "a settlement at the camera centre owns the hearth bus");
});

test("the mix is defensive about missing or unbounded scene data", () => {
    const missing = ambienceMix(loudWood);
    assert.ok(missing.forest > 0);
    assert.equal(missing.tide, 0);
    assert.equal(missing.realm, 0);
    const bounded = ambienceMix(loudWood, {
        weather: "storm",
        tide: { intensity: 99 },
        realm: { intensity: -4 },
    });
    assert.ok(bounded.forest <= 1);
    assert.equal(bounded.tide, 1);
    assert.equal(bounded.realm, 0);
});
