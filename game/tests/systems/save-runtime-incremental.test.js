import test from "node:test";
import assert from "node:assert/strict";
import { performance } from "node:perf_hooks";
import { runCampaign } from "../campaign/campaign-driver.mjs";
import { resetState, state } from "../../js/core/state.js";
import {
    createSaveSnapshot,
    openSaveSnapshotBake,
    prepareSaveSnapshot,
    restoreSaveSnapshot,
} from "../../js/core/save-runtime.js";
import { createIdentityState } from "../../js/systems/identity.js";
import { createLegacyState } from "../../js/systems/legacy.js";
import { harvestForest } from "../../js/systems/resource-geography.js";
import { TYPE } from "../../js/core/types.js";

// The browser autosave slices the incremental bake into 4-ms slices
// (SAVE_BAKE_SLICE_MS in js/app/main.js) and yields to the event loop between
// slices. Keep the same constant here so a change to the slice budget in the
// autosave loop is visible to this test.
const SAVE_BAKE_SLICE_MS = 4;

function makeCanvas() {
    return {
        width: 0,
        height: 0,
        getContext() {
            return {
                createImageData(width, height) {
                    return { width, height, data: new Uint8ClampedArray(width * height * 4) };
                },
                putImageData() {},
            };
        },
    };
}

function differences(a, b, path = "snapshot", out = []) {
    if (out.length >= 30) return out;
    if (Object.is(a, b)) return out;
    if (typeof a !== typeof b || a === null || b === null || typeof a !== "object") {
        out.push(path + ": " + JSON.stringify(a) + " != " + JSON.stringify(b));
        return out;
    }
    if (Array.isArray(a) || Array.isArray(b)) {
        if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) {
            out.push(path + ": array " + a?.length + " != " + b?.length);
            return out;
        }
        for (let index = 0; index < a.length; index++) differences(a[index], b[index], path + "[" + index + "]", out);
        return out;
    }
    for (const key of new Set([...Object.keys(a), ...Object.keys(b)])) {
        if (!(key in a)) out.push(path + "." + key + ": missing on saved");
        else if (!(key in b)) out.push(path + "." + key + ": missing on restored");
        else differences(a[key], b[key], path + "." + key, out);
        if (out.length >= 30) break;
    }
    return out;
}

function initializeAuditRealm() {
    state.identity = createIdentityState({ kingdomName: "Incremental Realm", dynastyName: "Slice House", foundedYear: 1 });
    state.kingdomName = state.identity.kingdomName;
    state.royal.dynastyName = state.identity.dynastyName;
    state.legacy = createLegacyState({ foundedYear: 1 });
}

// Drains a snapshot generator and counts how many yield points it exposes.
function drainWithYieldCount(generator) {
    let steps = 0;
    let yields = 0;
    for (;;) {
        const step = generator.next();
        steps += 1;
        if (step.done) break;
        yields += 1;
    }
    return { yields, steps };
}

// The same slice loop as runAutoSaveBakeSlice(): advance the generator inside
// openSaveSnapshotBake() until a slice reaches SAVE_BAKE_SLICE_MS, then hand
// the event loop back with setTimeout(0) before the next slice.
async function bakeIncrementallyInSlices(generator, { sliceMs = SAVE_BAKE_SLICE_MS, maxStepsPerSlice = Infinity } = {}) {
    let slices = 0;
    let steps = 0;
    let yields = 0;
    let bakeMs = 0;
    for (;;) {
        slices += 1;
        const sliceStarted = performance.now();
        let sliceSteps = 0;
        for (;;) {
            const step = generator.next();
            steps += 1;
            if (step.done) {
                bakeMs += performance.now() - sliceStarted;
                return { snapshot: step.value, slices, steps, yields, bakeMs };
            }
            yields += 1;
            sliceSteps += 1;
            if (maxStepsPerSlice !== Infinity && sliceSteps >= maxStepsPerSlice) break;
            if (performance.now() - sliceStarted >= sliceMs) break;
        }
        bakeMs += performance.now() - sliceStarted;
        // Yield back to the event loop like window.setTimeout(runAutoSaveBakeSlice, 0).
        await new Promise(resolve => setTimeout(resolve, 0));
    }
}

test("the 4-ms incremental autosave snapshot equals the synchronous snapshot and reloads to the same realm", async () => {
    const previousDocument = globalThis.document;
    globalThis.document = { createElement: () => makeCanvas() };
    try {
        const campaign = runCampaign({ years: 25, onInitialized: initializeAuditRealm });
        assert.equal(campaign.ok, true, "the fixture campaign must remain healthy");
        // Make the realm carry non-default, save-relevant state: a frontier
        // marker, a chosen time of day, a non-default save schema and a real
        // far-forest harvest delta.
        const frontierEntity = state.entities.find(entity =>
            !entity.dead && typeof entity.isBuilding === "function" && entity.isBuilding());
        assert.ok(frontierEntity, "the fixture realm must have a completed building to mark");
        Object.assign(frontierEntity, {
            materialized: true, materializedRole: "house",
            materializedChunk: "12,7", materializedPolity: "frontier-12-7",
        });
        state.timeOfDay = 19.25;
        state.camera = { x: -123456.5, y: 78901.25 };
        state.zoom = 0.62;
        state.zoomTarget = 0.62;
        const highIndex = state.resourceGeography.forestCapacity.findIndex((capacity, index) =>
            index >= 160 * 160 && capacity > 0);
        assert.ok(highIndex >= 160 * 160, "the fixture must contain a forest tile beyond a stale 160x160 world");
        harvestForest(highIndex % state.worldW, Math.floor(highIndex / state.worldW), 1);
        const tickAtSave = state.tick;
        const yearAtSave = state.year;

        // 1. Incremental bake of the live realm across 4-ms slices.
        const generator = openSaveSnapshotBake();
        assert.equal(typeof generator?.next, "function", "openSaveSnapshotBake must return the snapshot generator");
        const incrementalRun = await bakeIncrementallyInSlices(generator);
        assert.ok(incrementalRun.slices >= 2,
            `the 4-ms incremental bake must span multiple slices, got ${incrementalRun.slices} in ${incrementalRun.bakeMs.toFixed(1)} ms`);
        assert.ok(incrementalRun.yields >= 1, "the snapshot generator must yield between sections");

        // 2. Synchronous snapshot of the same realm (manual save / pagehide path).
        const synchronousRun = drainWithYieldCount(openSaveSnapshotBake());
        const synchronousSnapshot = createSaveSnapshot();
        const incrementalStored = JSON.stringify(incrementalRun.snapshot);
        const synchronousStored = JSON.stringify(synchronousSnapshot);

        // 3. The incremental DTO is content-identical to the synchronous DTO,
        //    and it came from the same generator (same yield points).
        assert.equal(incrementalRun.yields, synchronousRun.yields, "both paths must advance the same snapshot generator steps");
        assert.equal(incrementalRun.steps, synchronousRun.steps, "both paths must call the generator the same number of times");
        const incrementalSnapshot = JSON.parse(incrementalStored);
        const syncSnapshot = JSON.parse(synchronousStored);
        assert.deepEqual(differences(syncSnapshot, incrementalSnapshot), [],
            "the 4-ms incremental autosave snapshot must equal the synchronous snapshot");
        assert.deepStrictEqual(incrementalSnapshot, syncSnapshot);
        assert.equal(incrementalStored, synchronousStored, "the stored save payload must be identical byte for byte");
        assert.equal(JSON.stringify(incrementalRun.snapshot, Object.keys(incrementalRun.snapshot).sort()),
            JSON.stringify(synchronousSnapshot, Object.keys(synchronousSnapshot).sort()),
            "top-level key order must be identical");
        assert.equal(incrementalSnapshot.tick, tickAtSave, "the incremental snapshot captures the saved tick");
        assert.equal(incrementalSnapshot.year, yearAtSave, "the incremental snapshot captures the saved year");

        // 4. Reload: store the incremental payload (JSON), prepare/validate it,
        //    reset the live state and restore it, then snapshot the restored
        //    realm and compare it with the original synchronous snapshot.
        resetState();
        assert.equal(state.hasStarted, false, "resetState must clear the live realm before the reload");
        state.activeProfileId = "save-runtime-incremental-test";
        state.playerName = incrementalSnapshot.playerName;
        state.hasStarted = true;
        state.isPaused = false;
        const prepared = prepareSaveSnapshot(JSON.parse(incrementalStored));
        assert.equal(prepared.saveSchemaVersion, 20, "the load path must migrate the incremental snapshot to the current schema");
        restoreSaveSnapshot(prepared);
        const restoredSnapshot = JSON.parse(JSON.stringify(createSaveSnapshot()));
        assert.deepEqual(differences(syncSnapshot, restoredSnapshot), [],
            "a reload of the incremental autosave snapshot must reconstruct the same realm snapshot");
        assert.deepEqual(differences(incrementalSnapshot, restoredSnapshot), [],
            "the reloaded realm must still equal the incremental autosave snapshot");
        assert.deepStrictEqual(restoredSnapshot, syncSnapshot);
        // The live state after reload must expose the same gameplay values.
        assert.equal(state.tick, incrementalSnapshot.tick);
        assert.equal(state.year, incrementalSnapshot.year);
        assert.equal(state.timeOfDay, 19.25, "the chosen quarter-hour must survive the reload");
        assert.equal(state.worldSeed, incrementalSnapshot.worldSeed);
        assert.deepEqual(state.worldOptions, incrementalSnapshot.worldOptions);
        assert.equal(state.terrainVersion, incrementalSnapshot.terrainVersion);
        assert.deepEqual(state.resources, incrementalSnapshot.resources);
        assert.deepEqual(state.population, incrementalSnapshot.population);
        assert.deepEqual(state.camera, { x: -123456.5, y: 78901.25 });
        assert.equal(state.zoom, 0.62);
        assert.equal(state.zoomTarget, 0.62);
        assert.equal(state.entities.length, incrementalSnapshot.entities.length);
        assert.deepEqual(state.entities.map(entity => [entity.id, entity.x, entity.y]),
            incrementalSnapshot.entities.map(entity => [entity.id, entity.x, entity.y]),
            "every live entity must sit at its saved position after the reload");
        const restoredFrontierEntity = state.entities.find(entity => entity.id === frontierEntity.id);
        assert.equal(restoredFrontierEntity?.materialized, true, "the materialised frontier marker must survive the reload");
        assert.equal(restoredFrontierEntity?.materializedChunk, "12,7");
        assert.equal(restoredFrontierEntity?.materializedPolity, "frontier-12-7");
        assert.equal(restoredSnapshot.worldMap.frontiers.length, 4, "all four frontiers must survive the reload");
        assert.equal(restoredSnapshot.worldMap.regions.length, 10, "all ten provinces must survive the reload");
        assert.ok(incrementalSnapshot.resourceGeography.forest.some(([index]) => Number(index) === highIndex),
            "the far-forest harvest delta must be part of the incremental snapshot");

        // 5. A second incremental bake of the restored realm also equals the
        //    synchronous snapshot: the restored live state is fully bakeable.
        const restoredGenerator = openSaveSnapshotBake();
        const restoredIncrementalRun = await bakeIncrementallyInSlices(restoredGenerator);
        assert.deepEqual(differences(syncSnapshot, JSON.parse(JSON.stringify(restoredIncrementalRun.snapshot))), [],
            "an incremental bake after the reload must reproduce the same snapshot again");

        // 6. A one-step-per-slice pace (the worst case of a slow 4-ms slice on a
        //    low-end device) must not change the DTO either.
        const pacedGenerator = openSaveSnapshotBake();
        const pacedRun = await bakeIncrementallyInSlices(pacedGenerator, { maxStepsPerSlice: 1 });
        assert.ok(pacedRun.slices >= 50, `one-step pacing must span the generator's yield points, got ${pacedRun.slices} slices`);
        assert.deepEqual(differences(syncSnapshot, JSON.parse(JSON.stringify(pacedRun.snapshot))), [],
            "advancing one generator step per slice must produce the same snapshot");
    } finally {
        globalThis.document = previousDocument;
    }
});
