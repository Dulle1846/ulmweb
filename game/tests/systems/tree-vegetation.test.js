import test from "node:test";
import assert from "node:assert/strict";
import { state, resetState } from "../../js/core/state.js";
import { initWorld } from "../../js/world/world.js";
import { getResourceNodeAt } from "../../js/systems/resource-geography.js";
import { TREE_ESTABLISHED_LIMIT, TREE_FELLED_PER_TILE_LIMIT, TREE_STUMP_LIFE_YEARS } from "../../js/world/tree-vegetation.js";
import {
    TREE_PLANT_COST, TREE_STUMP_CLEAR_WOOD,
    TREE_VEGETATION_LIMITS, buildTreeFirebreakAt, clearTreeStumpAt, ensureTreeVegetation,
    fellTreeAt, plantTreesAt, resetTreeVegetation, restoreTreeVegetation,
    serializeTreeVegetation, treeFellingAvailability, treeGatherAt, treePlantingAvailability,
    treeStumpClearAvailability, treeVegetationParcelAt, treeVegetationPulse,
    treeVegetationSaplingsAt, treeVegetationStumpsAt, treeVegetationSurvey,
    updateTreeVegetation, validateTreeVegetationSnapshot,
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

    const legacy = JSON.parse(JSON.stringify(snapshot));
    const legacyKey = Object.keys(legacy.tiles)[0];
    delete legacy.tiles[legacyKey].soil;
    delete legacy.tiles[legacyKey].established;
    assert.equal(validateTreeVegetationSnapshot(legacy), true, "old saves without the new optional fields stay valid");

    const tooMany = JSON.parse(JSON.stringify(snapshot));
    const key = Object.keys(tooMany.tiles)[0];
    tooMany.tiles[key].felled = Array.from({ length: TREE_FELLED_PER_TILE_LIMIT + 1 }, () => tooMany.tiles[key].felled[0]);
    assert.throws(() => validateTreeVegetationSnapshot(tooMany), /parcel list/);
    assert.throws(() => validateTreeVegetationSnapshot({ ...snapshot, version: 99 }), /unsupported/);
    assert.throws(() => validateTreeVegetationSnapshot({ ...snapshot, seed: 0 }), /seed/);
    const badSoil = JSON.parse(JSON.stringify(snapshot));
    badSoil.tiles[legacyKey].soil.compaction = 9;
    assert.throws(() => validateTreeVegetationSnapshot(badSoil), /soil/);
    const badEstablished = JSON.parse(JSON.stringify(snapshot));
    badEstablished.tiles[legacyKey].established = Array.from({ length: 4 }, () => ({
        species: "oak", label: "Oak", count: 1, year: 1,
    }));
    assert.throws(() => validateTreeVegetationSnapshot(badEstablished), /established/);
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

test("species choice and soil pressure are real, bounded parcel state", () => {
    setup();
    const tile = forestTile(100);
    assert.equal(fellTreeAt(tile.x, tile.y).ok, true);
    const fellRecord = state.treeVegetation.tiles[tile.x + ":" + tile.y];
    assert.ok(fellRecord.soil.compaction > 0);
    assert.ok(fellRecord.soil.humus < 0);
    for (let index = 0; index < 5; index++) assert.equal(fellTreeAt(tile.x, tile.y).ok, true);

    const availability = treePlantingAvailability(tile.x, tile.y);
    assert.equal(availability.ok, true, availability.reason);
    const target = availability.target;
    const targetParcel = treeVegetationParcelAt(target.x, target.y, { records: false });
    assert.ok(targetParcel.planting.length >= 1);
    const chosen = targetParcel.planting[0];
    const targetKey = target.x + ":" + target.y;
    const soilBeforePlant = { ...(state.treeVegetation.tiles[targetKey]?.soil || { humus: 0, compaction: 0 }) };
    const planted = plantTreesAt(tile.x, tile.y, { species: chosen.id });
    assert.equal(planted.ok, true, planted.reason);
    assert.equal(planted.species, chosen.id);
    assert.equal(planted.speciesChoice, true);

    const record = state.treeVegetation.tiles[planted.x + ":" + planted.y];
    assert.equal(record.planted.at(-1).species, chosen.id);
    assert.ok(record.soil.humus > soilBeforePlant.humus, "planting must add humus");
    assert.ok(record.soil.compaction < soilBeforePlant.compaction, "planting must loosen the soil");
    assert.ok(Math.abs(record.soil.humus) <= 0.18);
    assert.ok(Math.abs(record.soil.compaction) <= 0.18);
    const parcel = treeVegetationParcelAt(planted.x, planted.y);
    assert.notEqual(parcel.soil.effect.humus, 0);
    assert.match(parcel.soil.effect.labelDe, /Boden/);
});

test("planted cohorts become permanent established trees and survive a save", () => {
    setup();
    const tile = forestTile(100);
    for (let index = 0; index < 6; index++) assert.equal(fellTreeAt(tile.x, tile.y).ok, true);
    const availability = treePlantingAvailability(tile.x, tile.y);
    assert.equal(availability.ok, true, availability.reason);
    const target = availability.target;
    const chosen = treeVegetationParcelAt(target.x, target.y, { records: false }).planting[0];
    const planted = plantTreesAt(tile.x, tile.y, { species: chosen.id });
    assert.equal(planted.ok, true, planted.reason);
    const key = planted.x + ":" + planted.y;
    const record = state.treeVegetation.tiles[key];
    assert.equal(record.planted.length, 1);
    for (let year = 0; year < 4; year++) {
        state.year += 1;
        updateTreeVegetation();
    }
    assert.equal(record.planted.length, 0);
    assert.equal(record.established.length, 1);
    assert.equal(record.established[0].species, chosen.id);
    assert.ok(record.established[0].count >= 1);
    assert.equal(treeVegetationPulse().establishment, record.established[0].count);
    const parcel = treeVegetationParcelAt(planted.x, planted.y);
    assert.equal(parcel.established.length, 1);
    assert.equal(parcel.establishedCount, record.established[0].count);
    assert.ok(parcel.requirements.includes(10));
    assert.ok(TREE_ESTABLISHED_LIMIT >= 1);

    const snapshot = serializeTreeVegetation();
    assert.equal(snapshot.tiles[key].established[0].species, chosen.id);
    resetTreeVegetation();
    restoreTreeVegetation(JSON.parse(JSON.stringify(snapshot)));
    const restored = treeVegetationParcelAt(planted.x, planted.y);
    assert.equal(restored.established[0].species, chosen.id);
    assert.ok(restored.establishedCount > 0);
});

test("gathering, stump clearing and firebreaks reuse the existing forest systems", () => {
    setup();
    const tile = forestTile(100);
    state.resources.wood = 500;
    state.resources.gold = 500;
    state.dayOfYear = 150;
    const fell = fellTreeAt(tile.x, tile.y);
    assert.equal(fell.ok, true, fell.reason);

    const gather = treeGatherAt(tile.x, tile.y);
    assert.equal(gather.ok, true, gather.reason);
    assert.ok(gather.goods.length >= 1);
    assert.ok(gather.goods.every(good => good.amount >= 1));
    assert.ok(gather.message.length > 0);

    const stump = treeStumpClearAvailability(tile.x, tile.y);
    assert.equal(stump.ok, true);
    const woodBefore = state.resources.wood;
    const cleared = clearTreeStumpAt(tile.x, tile.y);
    assert.equal(cleared.ok, true, cleared.reason);
    assert.ok(cleared.wood >= 1 && cleared.wood <= TREE_STUMP_CLEAR_WOOD);
    assert.equal(state.resources.wood, woodBefore + cleared.wood);
    assert.equal(treeVegetationStumpsAt(tile.x, tile.y), 0);

    const firebreak = buildTreeFirebreakAt(tile.x, tile.y);
    assert.equal(firebreak.ok, true, firebreak.reason);
    assert.ok(firebreak.tiles > 0);
    assert.ok(firebreak.days > 0);
    const protectedParcel = treeVegetationParcelAt(firebreak.x, firebreak.y);
    assert.equal(protectedParcel.firebreak.active, true);
    assert.ok(protectedParcel.firebreak.daysLeft > 0);
});
