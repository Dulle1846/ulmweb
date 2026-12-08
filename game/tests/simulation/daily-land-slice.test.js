// Guards the daily land slice: the presented loop spreads fields, succession,
// fauna and pannage over several frames, while headless callers and saves see
// one deterministic pass. The cursor is not saved, so every resume path must
// still run each system exactly once and land on the same state.
import assert from "node:assert/strict";
import test from "node:test";

import { resetState, state } from "../../js/core/state.js";
import { TYPE } from "../../js/core/types.js";
import { spawnEntity } from "../../js/world/entities.js";
import { ensureFields, fieldPassProgressForTest } from "../../js/systems/fields.js";
import { forestFaunaProgressForTest } from "../../js/systems/forest-fauna.js";
import { generateResourceGeography } from "../../js/systems/resource-geography.js";
import {
    advanceAnnualMaintenance,
    dailyLandProgressForTest,
    finishAnnualMaintenanceForSave,
    hasPendingAnnualMaintenance,
    resetAnnualMaintenance,
    setAnnualMaintenanceSlicing,
    setDailyLandSliceMsForTest,
    updateSimulation,
} from "../../js/simulation/simulation.js";

const DAYS = 24;

function prepare() {
    resetState();
    resetAnnualMaintenance();
    state.hasStarted = true;
    state.isPaused = false;
    state.gameOver = false;
    state.worldSeed = 20261152;
    state.worldW = 48;
    state.worldH = 48;
    state.terrainResolution = 2;
    state.terrainPixW = 96;
    state.terrainPixH = 96;
    state.worldOptions = { landmass: 50, ruggedness: 55, forests: 70, water: 48, climate: "swamp" };
    state.heightMap = new Float32Array(96 * 96).fill(0.7);
    state.moistureMap = new Float32Array(96 * 96).fill(0.85);
    state.temperatureMap = new Float32Array(96 * 96).fill(0.55);
    state.explored = Array.from({ length: 96 }, () => Array(96).fill(true));
    state.resources = { wood: 5000, stone: 5000, gold: 5000, food: 5000 };
    generateResourceGeography(state.worldSeed);
    // One real farm and one stable so the fields and pannage steps actually
    // mutate state; without them those two steps would pass this test as no-ops.
    spawnEntity(20, 20, TYPE.FARM);
    spawnEntity(24, 20, TYPE.STABLE);
    ensureFields();
    for (const entity of state.entities) {
        if (entity.type === TYPE.FARM && entity.field) {
            entity.field.stage = "growing";
            entity.field.crop = "wheat";
            entity.field.growth = 0.1;
        }
    }
}

function digest() {
    const herds = (state.forestFauna?.herds || [])
        .map(herd => [herd.id, herd.x, herd.y, herd.population, herd.capacity])
        .sort((a, b) => String(a[0]).localeCompare(String(b[0])));
    const succession = Object.entries(state.forestSuccession?.tiles || {})
        .map(([key, record]) => [key, record.kind, record.age])
        .sort((a, b) => a[0].localeCompare(b[0]));
    const fields = state.entities
        .filter(entity => !entity.dead && entity.type === TYPE.FARM)
        .map(entity => [entity.x, entity.y, entity.field?.crop, entity.field?.growth, entity.field?.stage])
        .sort((a, b) => (a[0] - b[0]) || (a[1] - b[1]));
    const forestStock = state.resourceGeography?.forestStock
        ? state.resourceGeography.forestStock.reduce((sum, value) => sum + value, 0)
        : null;
    const pannage = state.entities
        .filter(entity => !entity.dead && entity.type === TYPE.STABLE)
        .map(entity => [entity.x, entity.y, entity.pannage?.days, entity.pannage?.fedTotal])
        .sort((a, b) => (a[0] - b[0]) || (a[1] - b[1]));
    return JSON.stringify({
        tick: state.tick,
        day: state.dayOfYear,
        year: state.year,
        resources: state.resources,
        morale: state.morale,
        herds,
        succession,
        fields,
        forestStock,
        pannage,
    });
}

// Sliced: every updateSimulation() starts a day, then the loop drains the day
// one phase per frame, exactly like game-loop.js.
function runSliced(days) {
    setAnnualMaintenanceSlicing(true);
    // Force one land step per frame so the cursor is exercised every day
    // instead of completing inside its first slice.
    setDailyLandSliceMsForTest(0.0001);
    try {
        for (let day = 0; day < days; day++) {
            const before = state.tick;
            updateSimulation();
            assert.equal(state.tick, before + 1, "the tick advances once per day");
            let frames = 0;
            while (hasPendingAnnualMaintenance()) {
                advanceAnnualMaintenance();
                frames += 1;
                assert.equal(state.tick, before + 1,
                    "no simulation tick may run while the day finishes in slices");
                // Fields and forest fauna are resumable at farm/herd
                // boundaries, so a mature fixture can legitimately need more
                // than one frame per land step. The bound still catches a
                // cursor that never reaches the end of the day.
                assert.ok(frames < 200, "the sliced day must always finish");
            }
            assert.ok(frames >= 6, "the forced slice must spread the day over frames");
        }
    } finally {
        setDailyLandSliceMsForTest(5);
        setAnnualMaintenanceSlicing(false);
    }
}

// Synchronous: the headless campaign path runs the complete tick in one call.
function runSynchronous(days) {
    setAnnualMaintenanceSlicing(false);
    for (let day = 0; day < days; day++) updateSimulation();
}

test("the sliced daily land pass matches the synchronous campaign day for day", () => {
    prepare();
    runSliced(DAYS);
    const sliced = digest();
    const slicedTicks = state.tick;

    prepare();
    runSynchronous(DAYS);
    assert.equal(state.tick, slicedTicks);
    assert.equal(digest(), sliced,
        "slicing may move the frame boundary but must not change the simulation");
    // Prove the fixture is sensitive to all four steps. A no-op farm or stable
    // would let a skipped fields/pannage step pass unnoticed.
    const farm = state.entities.find(entity => !entity.dead && entity.type === TYPE.FARM);
    assert.ok(farm?.field, "the fixture must carry a real field");
    assert.notEqual(farm.field.stage + "|" + farm.field.growth, "growing|0.1",
        "the fields step must advance the farm");
    const stable = state.entities.find(entity => !entity.dead && entity.type === TYPE.STABLE);
    const reserveDays = Number(stable?.pannage?.days ?? 40);
    assert.ok(reserveDays < 40, "the pannage step must consume reserve days");
});

test("the daily land pass regrows forest stock inside its own slice", () => {
    prepare();
    const geo = state.resourceGeography;
    const stock = geo.forestStock;
    const capacity = geo.forestCapacity;
    const count = stock.length;
    // regrowForests() runs with slice = state.tick % 400 during the day, and the
    // tick increments before the land phase, so the coming day owns this band.
    const slice = (state.tick + 1) % 400;
    const start = Math.floor(count * slice / 400);
    const end = Math.floor(count * (slice + 1) / 400);
    let target = -1;
    for (let index = start; index < end; index++) {
        if (capacity[index] > 16) { target = index; break; }
    }
    assert.ok(target >= 0, "the fixture must hold a forested cell inside the day's slice");
    // Start from full stands so the only deficit in the whole world is the
    // target; any increase can only come from the land pass's own regrowth.
    for (let index = 0; index < count; index++) stock[index] = capacity[index];
    stock[target] = capacity[target] - 16;
    const before = stock[target];
    updateSimulation();
    assert.ok(stock[target] > before,
        "the daily land pass must restore the sliced forest stand");
});

test("one bounded frame advances at most one farm or one herd", () => {
    prepare();
    setAnnualMaintenanceSlicing(true);
    setDailyLandSliceMsForTest(0.0001);
    try {
        updateSimulation();
        let lastField = null;
        let lastHerd = null;
        let frames = 0;
        const realmPhases = new Set();
        while (hasPendingAnnualMaintenance()) {
            const before = dailyLandProgressForTest();
            if (before.phase) realmPhases.add(before.phase);
            advanceAnnualMaintenance();
            frames += 1;
            const field = fieldPassProgressForTest();
            if (field) {
                assert.ok(field.farmCount > 0,
                    "the fixture must exercise at least one real farm");
                if (lastField) assert.ok(field.farmIndex <= lastField.farmIndex + 1,
                    "one frame must not run ahead of one farm");
                if (lastField) assert.ok(field.foresterIndex <= lastField.foresterIndex + 1,
                    "one frame must not run ahead of one forester");
            }
            lastField = field;
            const herd = forestFaunaProgressForTest();
            if (herd) {
                assert.ok(herd.herdCount > 0,
                    "the fixture must exercise at least one real herd");
                if (lastHerd) assert.ok(herd.herdIndex <= lastHerd.herdIndex + 1,
                    "one frame must not run ahead of one herd");
            }
            lastHerd = herd;
            assert.ok(frames < 200, "the bounded day must still finish");
        }
        assert.ok(frames >= 8, "the forced slices must spread the day over frames");
        // The daily realm no longer settles health, morale, the market and the
        // end-of-day checks in one frame. These three phase observations are
        // the durable guard against that stack returning.
        assert.ok(realmPhases.has(7) && realmPhases.has(8) && realmPhases.has(9),
            "the realm must settle across its pre-health, health and post-health frames");
    } finally {
        setDailyLandSliceMsForTest(5);
        setAnnualMaintenanceSlicing(false);
    }
});

test("a save between realm slices resumes at the correct seam", () => {
    const days = 3;
    prepare();
    runSynchronous(days);
    const expected = digest();

    for (const targetPhase of [7, 8, 9]) {
        prepare();
        setAnnualMaintenanceSlicing(true);
        setDailyLandSliceMsForTest(0.0001);
        try {
            for (let day = 0; day < days - 1; day++) {
                updateSimulation();
                while (hasPendingAnnualMaintenance()) advanceAnnualMaintenance();
            }
            updateSimulation();
            let guard = 0;
            while (dailyLandProgressForTest().phase !== targetPhase) {
                advanceAnnualMaintenance();
                guard += 1;
                assert.ok(guard < 300, "the test must reach realm phase " + targetPhase);
            }
            assert.equal(finishAnnualMaintenanceForSave(), true);
            assert.equal(hasPendingAnnualMaintenance(), false,
                "the save must leave no pending realm slice behind");
            assert.equal(digest(), expected,
                "a save at realm phase " + targetPhase + " must not replay an earlier slice");
        } finally {
            setDailyLandSliceMsForTest(5);
            setAnnualMaintenanceSlicing(false);
        }
    }
});

test("a save in the middle of a sliced day completes the day and the next one", () => {
    // Reference: the synchronous campaign through the saved day, plus one more
    // day. The second day proves the cursor was reset after the save.
    prepare();
    runSynchronous(DAYS);
    const expected = digest();
    runSynchronous(1);
    const expectedNext = digest();

    prepare();
    setAnnualMaintenanceSlicing(true);
    setDailyLandSliceMsForTest(0.0001);
    try {
        for (let day = 0; day < DAYS - 1; day++) {
            updateSimulation();
            while (hasPendingAnnualMaintenance()) advanceAnnualMaintenance();
        }
        // Start the last day and stop with the land pass genuinely half done.
        const tick = state.tick;
        updateSimulation();
        let guard = 0;
        while (!(dailyLandProgressForTest().phase === 5 && dailyLandProgressForTest().step >= 1)) {
            advanceAnnualMaintenance();
            guard += 1;
            assert.ok(guard < 30, "the test must reach the land phase");
        }
        assert.ok(dailyLandProgressForTest().step < 4,
            "the save must land in the middle of the land pass");
        assert.ok(hasPendingAnnualMaintenance(),
            "the test must reach a day that is still in flight");
        assert.equal(finishAnnualMaintenanceForSave(), true);
        assert.equal(hasPendingAnnualMaintenance(), false,
            "the save path must leave no pending maintenance behind");
        assert.equal(state.tick, tick + 1, "the save path finishes the current day only");
        assert.equal(digest(), expected,
            "a save mid-slice must persist the same completed day as the synchronous path");
        // One more day through the presented loop must run every land step
        // again, which beginDailyLand() guarantees at the start of that day.
        updateSimulation();
        while (hasPendingAnnualMaintenance()) advanceAnnualMaintenance();
        assert.equal(digest(), expectedNext,
            "the day after a mid-slice save must match the synchronous campaign");
    } finally {
        setDailyLandSliceMsForTest(5);
        setAnnualMaintenanceSlicing(false);
    }
});
