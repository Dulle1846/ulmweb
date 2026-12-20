// Guards the sliced day-64 goblin tide first contact: the presented loop
// advances the route plan in 3.5 ms slices across frames, while headless
// callers and saves finish the whole day in one call. Slicing may move the
// frame boundary; it must not change the model, the band or the outcome.
import assert from "node:assert/strict";
import test from "node:test";

import { resetState, state } from "../../js/core/state.js";
import { TYPE } from "../../js/core/types.js";
import { spawnEntity } from "../../js/world/entities.js";
import { ensureFields } from "../../js/systems/fields.js";
import { generateResourceGeography } from "../../js/systems/resource-geography.js";
import { createGoblinTideState } from "../../js/systems/goblin-tide.js";
import {
    advanceAnnualMaintenance,
    hasPendingAnnualMaintenance,
    resetAnnualMaintenance,
    setAnnualMaintenanceSlicing,
    updateSimulation,
} from "../../js/simulation/simulation.js";

const SEED = 20261207;

function prepare() {
    resetState();
    resetAnnualMaintenance();
    state.hasStarted = true;
    state.isPaused = false;
    state.gameOver = false;
    state.worldSeed = SEED;
    state.worldW = 48;
    state.worldH = 48;
    state.terrainResolution = 2;
    state.terrainPixW = 96;
    state.terrainPixH = 96;
    state.worldOptions = { landmass: 60, ruggedness: 40, forests: 52, water: 35, climate: "temperate" };
    state.heightMap = new Float32Array(96 * 96).fill(0.68);
    state.moistureMap = new Float32Array(96 * 96).fill(0.7);
    state.temperatureMap = new Float32Array(96 * 96).fill(0.55);
    state.explored = Array.from({ length: 96 }, () => Array(96).fill(true));
    state.resources = { wood: 5000, stone: 5000, gold: 5000, food: 5000 };
    state.morale = 70;
    state.year = 1;
    state.dayOfYear = 63;
    state.tick = 63;
    generateResourceGeography(SEED);
    spawnEntity(20, 20, TYPE.FARM);
    spawnEntity(24, 20, TYPE.STABLE);
    ensureFields();
    state.goblinTide = createGoblinTideState(SEED);
}

function digest() {
    const model = state.goblinTide;
    return JSON.stringify({
        tick: state.tick,
        day: state.dayOfYear,
        year: state.year,
        modelTick: model.tick,
        modelDay: model.day,
        seeded: model.seeded,
        waves: (model.waves || []).map(wave => ({
            id: wave.id, tribe: wave.tribeId, stage: wave.stage,
            route: (wave.route || []).map(node => [node.x, node.y]),
        })),
        morale: state.morale,
    });
}

function runSliced(days) {
    setAnnualMaintenanceSlicing(true);
    const dayFrames = [];
    try {
        for (let day = 0; day < days; day++) {
            const before = state.tick;
            updateSimulation();
            assert.equal(state.tick, before + 1, "the tick advances once per day");
            let frames = 0;
            while (hasPendingAnnualMaintenance()) {
                advanceAnnualMaintenance();
                frames += 1;
                assert.equal(state.tick, before + 1, "no tick may run while the day finishes in slices");
                assert.ok(frames < 400, "the sliced day must always finish");
            }
            dayFrames.push(frames);
        }
    } finally {
        setAnnualMaintenanceSlicing(false);
    }
    return dayFrames;
}

function runSynchronous(days) {
    setAnnualMaintenanceSlicing(false);
    for (let day = 0; day < days; day++) updateSimulation();
}

test("the sliced day-64 goblin tide matches the synchronous day", () => {
    prepare();
    const dayFrames = runSliced(3);
    const sliced = digest();
    const wavesSliced = (state.goblinTide.waves || []).length;
    // Day 64 carries the tide route plan and must take more maintenance frames
    // than the plain day after it, or the fixture never exercised the slice.
    assert.ok(dayFrames[0] > dayFrames[1],
        "the day-64 tide slice must spread over extra frames (" + dayFrames.join(", ") + ")");

    prepare();
    runSynchronous(3);
    assert.equal(digest(), sliced,
        "the 3.5 ms tide slice may move the frame boundary but must not change the outcome");
    assert.ok(state.goblinTide.seeded, "the fixture must reach the day-64 seed");
    assert.ok(wavesSliced >= 1, "the day-64 seed must install at least one band");
});

test("a save during the sliced day still finishes the tick in one call", () => {
    prepare();
    setAnnualMaintenanceSlicing(true);
    try {
        updateSimulation();
        // One maintenance frame only: the day is now mid-flight.
        assert.ok(hasPendingAnnualMaintenance(), "the day must be pending after one frame");
        assert.equal(state.tick, 64);
    } finally {
        setAnnualMaintenanceSlicing(false);
    }
    prepare();
    runSynchronous(1);
    const sync = digest();
    prepare();
    setAnnualMaintenanceSlicing(true);
    try {
        updateSimulation();
        while (hasPendingAnnualMaintenance()) advanceAnnualMaintenance();
    } finally {
        setAnnualMaintenanceSlicing(false);
    }
    assert.equal(digest(), sync, "a complete sliced day must land on the synchronous state");
});
