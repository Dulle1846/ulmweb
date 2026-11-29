import test from "node:test";
import assert from "node:assert/strict";
import { state, resetState } from "../../js/core/state.js";
import { initWorld } from "../../js/world/world.js";
import { getResourceNodeAt } from "../../js/systems/resource-geography.js";
import { TREE_FELLED_PER_TILE_LIMIT, TREE_STUMP_LIFE_YEARS } from "../../js/world/tree-vegetation.js";
import {
    TREE_PLANT_COST,
    TREE_VEGETATION_LIMITS, ensureTreeVegetation, fellTreeAt, plantTreesAt,
    resetTreeVegetation, restoreTreeVegetation, serializeTreeVegetation,
    treeFellingAvailability, treePlantingAvailability, treeVegetationParcelAt,
    treeVegetationPulse, treeVegetationSaplingsAt, treeVegetationStumpsAt,
    treeVegetationSurvey, updateTreeVegetation, validateTreeVegetationSnapshot,
} from "../../js/systems/tree-vegetation.js";

function makeCanvas() {
    const context = {
        createImageData(width, height) { return { width, height, data: new Uint8ClampedArray(width * height * 4) }; },
        putImageData() {}, clearRect() {}, fillRect() {}, drawImage() {},
    };
    return { width: 1, height: 1, style: {}, getContext() { return context; } };
}
globalThis.document = { createElement: () => makeCanvas() };

const WORLD_OPTIONS = Object.freeze({
    size: "small", shape: "continent", water: 46, landmass: 58,
    fertility: 55, forests: 78, mountains: 55, ruggedness: 58, climate: "temperate",
});
const SEED = 20261129;
const STUMP_TILE_LIMIT = 512;

function setup() {
    resetState();
    initWorld(SEED, WORLD_OPTIONS);
    state.hasStarted = true;
    state.year = 1;
    state.dayOfYear = 0;
    state.seasonIndex = 0;
    state.resources = { wood: 50, stone: 50, gold: 900, food: 300 };
    ensureTreeVegetation();
    return state.treeVegetation;
}

function forestTile(minCapacity = 60) {
    for (let y = 0; y < state.worldH; y++) {
        for (let x = 0; x < state.worldW; x++) {
            const node = getResourceNodeAt(x, y);
            if (node?.forestCapacity >= minCapacity && node.forestStock > node.forestCapacity * 0.9) {
                return { x, y, node };
            }
        }
    }
    throw new Error("the test world has no mature forest");
}

test("the 1.3 runtime starts empty and declares its bounded ledger", () => {
    setup();
    const pulse = treeVegetationPulse();
    assert.equal(pulse.felled, 0);
    assert.equal(pulse.planted, 0);
    assert.equal(pulse.stumps, 0);
    assert.equal(TREE_VEGETATION_LIMITS.tileLimit, STUMP_TILE_LIMIT);
    assert.equal(TREE_VEGETATION_LIMITS.fellPerTile, TREE_FELLED_PER_TILE_LIMIT);
    assert.equal(TREE_VEGETATION_LIMITS.stumpLifeYears, TREE_STUMP_LIFE_YEARS);
    assert.equal(TREE_PLANT_COST.gold, 8);
    assert.equal(TREE_PLANT_COST.food, 5);
    assert.equal(treeVegetationStumpsAt(0, 0), 0);
    assert.equal(treeVegetationSaplingsAt(0, 0), 0);
});

test("felling takes real timber, lowers the shared stock and leaves a stump", () => {
    setup();
    const tile = forestTile();
    const before = { stock: tile.node.forestStock, wood: state.resources.wood };
    const availability = treeFellingAvailability(tile.x, tile.y, tile.node);
    assert.equal(availability.ok, true);
    const result = fellTreeAt(tile.x, tile.y);
    assert.equal(result.ok, true);
    assert.ok(result.taken >= 2 && result.taken <= 16);
    assert.equal(result.x, tile.x);
    assert.equal(result.y, tile.y);
    assert.equal(result.tree.label.length > 1, true);
    assert.equal(result.stumpYear, 1);
    const after = getResourceNodeAt(tile.x, tile.y);
    assert.equal(after.forestStock, before.stock - result.taken);
    assert.equal(state.resources.wood, before.wood + result.taken);
    assert.equal(treeVegetationStumpsAt(tile.x, tile.y), 1);
    assert.equal(treeVegetationPulse().felled, 1);
    const record = state.treeVegetation.tiles[tile.x + ":" + tile.y];
    assert.equal(record.felled.length, 1);
    assert.equal(record.felled[0].species, result.tree.species);
    const survey = treeVegetationSurvey(tile.x, tile.y);
    assert.equal(survey.implementedCount, 15);
    assert.ok(survey.sample.requirements.includes(9));
    assert.equal(survey.sample.stumps, 1);
    assert.equal(treeVegetationParcelAt(tile.x, tile.y).actions.fell.ok, true);
});

test("the felling ledger is a real save round-trip and rejects malformed data", () => {
    setup();
    const tile = forestTile();
    assert.equal(fellTreeAt(tile.x, tile.y).ok, true);
    const snapshot = serializeTreeVegetation();
    assert.equal(snapshot.version, 1);
    assert.equal(Object.keys(snapshot.tiles).length, 1);
    assert.equal(validateTreeVegetationSnapshot(snapshot), true);
    resetTreeVegetation();
    assert.equal(treeVegetationStumpsAt(tile.x, tile.y), 0);
    const restored = restoreTreeVegetation(JSON.parse(JSON.stringify(snapshot)));
    assert.equal(restored, 1);
    assert.equal(treeVegetationStumpsAt(tile.x, tile.y), 1);
    assert.equal(treeVegetationPulse().felled, 1);

    const tooMany = JSON.parse(JSON.stringify(snapshot));
    const key = Object.keys(tooMany.tiles)[0];
    tooMany.tiles[key].felled = Array.from({ length: TREE_FELLED_PER_TILE_LIMIT + 1 }, () => tooMany.tiles[key].felled[0]);
    assert.throws(() => validateTreeVegetationSnapshot(tooMany), /parcel list/);
    assert.throws(() => validateTreeVegetationSnapshot({ ...snapshot, version: 99 }), /unsupported/);
    assert.throws(() => validateTreeVegetationSnapshot({ ...snapshot, seed: 0 }), /seed/);
});

test("repeated felling is bounded per tile and a depleted tile can be replanted", () => {
    setup();
    const tile = forestTile(80);
    for (let index = 0; index < TREE_FELLED_PER_TILE_LIMIT; index++) {
        const result = fellTreeAt(tile.x, tile.y);
        assert.equal(result.ok, true, result.reason);
    }
    const refused = fellTreeAt(tile.x, tile.y);
    assert.equal(refused.ok, false);
    assert.match(refused.reason, /Stümpfe|abgeholzt/);
    const goldBefore = state.resources.gold;
    const foodBefore = state.resources.food;
    const plantAvailability = treePlantingAvailability(tile.x, tile.y);
    assert.equal(plantAvailability.ok, true, plantAvailability.reason);
    const targetBefore = getResourceNodeAt(plantAvailability.target.x, plantAvailability.target.y).forestStock;
    const planted = plantTreesAt(tile.x, tile.y);
    assert.equal(planted.ok, true, planted.reason);
    assert.ok(planted.planted > 0);
    assert.equal(state.resources.gold, goldBefore - TREE_PLANT_COST.gold);
    assert.equal(state.resources.food, foodBefore - TREE_PLANT_COST.food);
    const stockAfter = getResourceNodeAt(planted.x, planted.y).forestStock;
    assert.ok(stockAfter > targetBefore);
    assert.ok(treeVegetationSaplingsAt(planted.x, planted.y) >= 1);
    assert.equal(treeVegetationPulse().planted >= 1, true);
});

test("stumps persist for their full life and saplings grow out over the years", () => {
    setup();
    const tile = forestTile(80);
    for (let index = 0; index < 3; index++) assert.equal(fellTreeAt(tile.x, tile.y).ok, true);
    assert.equal(treeVegetationStumpsAt(tile.x, tile.y), 3);
    for (let index = 0; index < 5; index++) {
        state.year += 1;
        const result = updateTreeVegetation();
        assert.equal(result.pruned, 0);
    }
    assert.equal(treeVegetationStumpsAt(tile.x, tile.y), 3);
    state.year = 2 + TREE_STUMP_LIFE_YEARS;
    const weathered = updateTreeVegetation();
    assert.equal(weathered.pruned, 3);
    assert.equal(treeVegetationStumpsAt(tile.x, tile.y), 0);
    assert.equal(treeVegetationPulse().prunedStumps, 3);
});

test("the annual pass only walks the bounded ledger", () => {
    setup();
    const tile = forestTile();
    const untouched = getResourceNodeAt(tile.x + 1, tile.y);
    const before = untouched.forestStock;
    const empty = updateTreeVegetation();
    assert.equal(empty.grown, 0);
    assert.equal(empty.pruned, 0);
    assert.equal(getResourceNodeAt(tile.x + 1, tile.y).forestStock, before);
    assert.equal(fellTreeAt(tile.x, tile.y).ok, true);
    state.year = 2;
    const withLedger = updateTreeVegetation();
    assert.equal(withLedger.stumps, 1);
    assert.equal(getResourceNodeAt(tile.x + 1, tile.y).forestStock, before);
});

test("a normal felling writes exactly one ledger entry through the shared stock path", () => {
    setup();
    const tile = forestTile();
    const result = fellTreeAt(tile.x, tile.y);
    assert.equal(result.ok, true);
    assert.ok(result.stockAfter < result.stockBefore);
    assert.equal(serializeTreeVegetation().tiles[tile.x + ":" + tile.y].felled.length, 1);
});
