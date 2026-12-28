// A realm saved before the lifetime counters existed must not read as one that
// never built a house or paved a road: the restore raises the floors to what
// the map can still prove.
import test from "node:test";
import assert from "node:assert/strict";
import { resetState, state } from "../../js/core/state.js";
import { createSaveSnapshot, prepareSaveSnapshot, restoreSaveSnapshot } from "../../js/core/save-runtime.js";
import { createIdentityState } from "../../js/systems/identity.js";
import { createLegacyState } from "../../js/systems/legacy.js";
import { initWorld } from "../../js/world/world.js";
import { createResearchState } from "../../js/systems/research.js";
import { TYPE, Entity } from "../../js/core/types.js";

function makeCanvas() {
    return {
        width: 0, height: 0,
        getContext() {
            return {
                createImageData(width, height) {
                    return { width, height, data: new Uint8ClampedArray(width * height * 4) };
                },
                putImageData() {}
            };
        }
    };
}

function foundedRealm() {
    resetState();
    state.identity = createIdentityState({ kingdomName: "Floor Realm", dynastyName: "Royal House", foundedYear: 1 });
    state.kingdomName = state.identity.kingdomName;
    state.royal.dynastyName = state.identity.dynastyName;
    state.legacy = createLegacyState({ foundedYear: 1 });
    state.research = createResearchState({});
    initWorld();
}

function place(type, x, y) {
    const entity = new Entity(x, y, type);
    state.entities.push(entity);
    return entity;
}

test("a restored realm raises the build, housing and road counters to what the map proves", () => {
    const previousDocument = globalThis.document;
    try {
        globalThis.document = { createElement: () => makeCanvas() };
        foundedRealm();
        place(TYPE.HOUSE, 10, 10);
        place(TYPE.HOUSE, 12, 10);
        place(TYPE.MARKET, 14, 10);
        place(TYPE.FARM, 16, 10);
        state.roads = { version: 1, revision: 1, tiles: {
            "10:11": { type: "dirt", builtAtTick: 1, condition: 100 },
            "11:11": { type: "dirt", builtAtTick: 1, condition: 100 },
            "12:11": { type: "paved", builtAtTick: 1, condition: 100 }
        }, lastWearYear: 0, lastWear: null, lastRepairYear: 0, lastRepair: null };
        const snapshot = prepareSaveSnapshot(createSaveSnapshot());
        restoreSaveSnapshot(snapshot);
        const saved = state.statistics;
        assert.ok(Math.abs(saved.totalBuildingsBuilt - 4) < 0.5, "buildings floor " + saved.totalBuildingsBuilt);
        assert.ok(Math.abs(saved.totalHousesBuilt - 2) < 0.5, "houses floor " + saved.totalHousesBuilt);
        assert.ok(Math.abs(saved.totalRoadTilesBuilt - 3) < 0.5, "road floor " + saved.totalRoadTilesBuilt);
    } finally {
        globalThis.document = previousDocument;
    }
});

test("a legacy save with zeroed counters is repaired without inventing trades or cards", () => {
    const previousDocument = globalThis.document;
    try {
        globalThis.document = { createElement: () => makeCanvas() };
        foundedRealm();
        place(TYPE.HOUSE, 10, 10);
        place(TYPE.TOWN_HALL, 12, 10);
        const snapshot = prepareSaveSnapshot(createSaveSnapshot());
        snapshot.statistics = {
            totalTrades: 0, totalBuildingsBuilt: 0, totalUnitsRecruited: 0, totalEventsResolved: 0,
            totalRoadTilesBuilt: 0, totalHousesBuilt: 0, totalCardsDrawn: 0
        };
        restoreSaveSnapshot(snapshot);
        const restored = state.statistics;
        assert.equal(restored.totalBuildingsBuilt, 2);
        assert.equal(restored.totalHousesBuilt, 1);
        assert.equal(restored.totalTrades, 0);
        assert.equal(restored.totalCardsDrawn, 0);
    } finally {
        globalThis.document = previousDocument;
    }
});

test("a recorded total above the map floor is kept, not reduced", () => {
    const previousDocument = globalThis.document;
    try {
        globalThis.document = { createElement: () => makeCanvas() };
        foundedRealm();
        place(TYPE.HOUSE, 10, 10);
        const snapshot = prepareSaveSnapshot(createSaveSnapshot());
        snapshot.statistics = {
            totalTrades: 12, totalBuildingsBuilt: 40, totalUnitsRecruited: 5, totalEventsResolved: 9,
            totalRoadTilesBuilt: 210, totalHousesBuilt: 18, totalCardsDrawn: 77
        };
        restoreSaveSnapshot(snapshot);
        const restored = state.statistics;
        assert.equal(restored.totalBuildingsBuilt, 40);
        assert.equal(restored.totalHousesBuilt, 18);
        assert.equal(restored.totalRoadTilesBuilt, 210);
        assert.equal(restored.totalTrades, 12);
        assert.equal(restored.totalCardsDrawn, 77);
    } finally {
        globalThis.document = previousDocument;
    }
});


test("a save records the buildings that stand even when the construction path never counted them", () => {
    const previousDocument = globalThis.document;
    try {
        globalThis.document = { createElement: () => makeCanvas() };
        foundedRealm();
        place(TYPE.HOUSE, 10, 10);
        place(TYPE.HOUSE, 12, 10);
        place(TYPE.MARKET, 14, 10);
        // A campaign or scenario raises these directly, so the counter is still
        // at the two houses the construction path happened to count.
        state.statistics.totalBuildingsBuilt = 2;
        state.statistics.totalHousesBuilt = 2;
        const snapshot = prepareSaveSnapshot(createSaveSnapshot());
        assert.equal(snapshot.statistics.totalBuildingsBuilt, 3, "saved buildings floor");
        assert.equal(snapshot.statistics.totalHousesBuilt, 2, "saved houses floor");
        restoreSaveSnapshot(snapshot);
        assert.equal(state.statistics.totalBuildingsBuilt, 3, "restored buildings floor");
    } finally {
        globalThis.document = previousDocument;
    }
});
