import test from "node:test";
import assert from "node:assert/strict";
import {
    pickWeather, updateWeather, weatherAllowed, weatherDurationDays, weatherOptionsForDay, weatherWeights,
} from "../../js/world/weather.js";
import { seasonalState } from "../../js/world/season.js";
import { state } from "../../js/core/state.js";

test("no snowfall can start in summer or late spring", () => {
    for (let day = 100; day < 200; day++) {
        const kinds = weatherOptionsForDay(day).map(option => option.kind);
        assert.deepEqual(kinds.sort(), ["clear", "rain"], "day " + day + " offered " + kinds.join(", "));
        assert.equal(weatherAllowed("snow", day), false);
    }
    assert.equal(weatherAllowed("snow", 50), false);
    assert.equal(weatherWeights(150).snow, 0);
});

test("fog is a real cool-season weather state a player can encounter", () => {
    for (const day of [50, 250, 350]) {
        const options = weatherOptionsForDay(day);
        const fog = options.find(option => option.kind === "fog");
        assert.ok(fog && fog.weight > 0, "day " + day + " must offer fog");
        assert.equal(weatherAllowed("fog", day), true);
    }
    // Summer fog would contradict the warm-season table and the original
    // clear/rain-only proof, so the state stays in the cool half of the year.
    assert.equal(weatherAllowed("fog", 150), false);
    assert.equal(weatherWeights(150).fog, 0);
    // Fog is selected by the same deterministic roll as every other state, not
    // injected by the renderer. A high spring roll must reach it.
    assert.equal(pickWeather(50, 0.95), "fog");
    assert.equal(pickWeather(50, 0.05), "clear");
    // Coastal air carries more fog than the inland baseline without a second
    // weather system.
    assert.ok(weatherWeights(250, "coastal").fog > weatherWeights(250, "temperate").fog);
});

test("snow is possible only while the ground carries snow cover", () => {
    assert.ok(seasonalState(300).snowCover > 0.5);
    assert.ok(weatherOptionsForDay(300).some(option => option.kind === "snow"));
    assert.equal(weatherAllowed("snow", 350), true);
    assert.equal(weatherAllowed("snow", 0), true);
    assert.equal(weatherAllowed("rain", 150), true);
    assert.equal(weatherAllowed("clear", 150), true);
});

test("weather picks are deterministic and stay inside the seasonal table", () => {
    for (const day of [0, 50, 150, 250, 300, 350]) {
        const first = pickWeather(day, 0.37);
        assert.equal(pickWeather(day, 0.37), first);
        assert.ok(weatherOptionsForDay(day).some(option => option.kind === first));
    }
    assert.equal(pickWeather(150, 0), "clear");
    assert.equal(pickWeather(150, 1), "rain");
});

test("a full simulated year never leaves snow in summer", () => {
    const original = {
        dayOfYear: state.dayOfYear,
        seasonIndex: state.seasonIndex,
        weather: state.weather,
        weatherTimer: state.weatherTimer,
    };
    try {
        state.dayOfYear = 0;
        state.seasonIndex = 0;
        state.weather = "snow";
        // A spell from an old save must be clamped, not carried for years.
        state.weatherTimer = 400;
        for (let day = 0; day < 400; day++) {
            state.dayOfYear = day;
            state.seasonIndex = Math.floor(day / 100) % 4;
            updateWeather();
            assert.ok(state.weatherTimer <= 12, "timer " + state.weatherTimer + " on day " + day);
            if (day >= 100 && day < 200) {
                assert.notEqual(state.weather, "snow", "snow on summer day " + day);
            }
        }
    } finally {
        Object.assign(state, original);
    }
});

test("climate zones gate snow differently", () => {
    assert.equal(weatherAllowed("snow", 150, "northern"), false);
    assert.ok(weatherWeights(350, "arid").snow < weatherWeights(350, "temperate").snow);
    assert.ok(weatherWeights(350, "northern").snow >= weatherWeights(350, "temperate").snow);
    assert.ok(weatherWeights(0, "northern").snow > weatherWeights(0, "temperate").snow);
});

test("weather spells are short enough to change with the season", () => {
    for (const day of [0, 50, 150, 250, 300, 350]) {
        for (const roll of [0, 0.25, 0.5, 0.75, 0.99, 1]) {
            const duration = weatherDurationDays(day, roll);
            assert.ok(duration >= 3 && duration <= 12, "day " + day + " roll " + roll + " produced " + duration);
        }
    }
    assert.equal(weatherDurationDays(150, 1), 8);
    assert.equal(weatherDurationDays(350, 1), 12);
});

test("weather keeps the chronicle to one line per fifteen days", async () => {
    const { state } = await import("../../js/core/state.js");
    const { addLog } = await import("../../js/systems/events.js");
    state.eventLog = [];
    state.tick = 100;
    const run = await import("../../js/world/weather.js");
    // Two transitions on the same day must leave one line, and the next line
    // has to wait until the window has passed.
    state.weather = "rain"; state.weatherTimer = 0; state.dayOfYear = 120;
    run.updateWeather();
    const afterFirst = state.eventLog.length;
    state.weather = "fog"; state.weatherTimer = 0;
    run.updateWeather();
    assert.equal(state.eventLog.length, afterFirst, "a weather line within fifteen days must be dropped");
    state.tick = 100 + 16;
    // Weather picks are seeded, so try several transitions rather than assume
    // which one the roll gives.
    for (let attempt = 0; attempt < 40 && state.eventLog.length === afterFirst; attempt++) {
        state.weatherTimer = 0;
        state.dayOfYear = 100 + attempt;
        run.updateWeather();
    }
    assert.ok(state.eventLog.length > afterFirst, "a weather line after the window must be recorded");
    assert.ok(state.eventLog.some(entry => /RAIN STOPS|BEGINS TO RAIN|FOG|CLEAR|SNOW/.test(entry.text || "")));
    addLog("MARKER", "#ffffff");
    assert.equal(state.eventLog[0].text, "MARKER", "the log still works for every other system");
});
