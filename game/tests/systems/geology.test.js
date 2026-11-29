import test from "node:test";
import assert from "node:assert/strict";
import { state, resetState } from "../../js/core/state.js";
import { initWorld } from "../../js/world/world.js";
import { TYPE } from "../../js/core/types.js";
import { beginConstruction } from "../../js/systems/construction.js";
import { ensureFields, getFieldSnapshot } from "../../js/systems/fields.js";
import {
    GEOLOGY_SYSTEM_LIMITS, drainGeologyAt, ensureGeology, geologyConstructionAt,
    geologyFieldModifiersAt, geologyFloodSeasonAt, geologyMarkerAt, geologyPulse,
    geologyRecordAt, geologyRegionNeighboursAt, geologySurveyAt, mineGeologyAt,
    prospectGeologyAt, resetGeology, restoreGeology, serializeGeology,
    terraceGeologyAt, updateGeology, validateGeologySnapshot,
} from "../../js/systems/geology.js";

function makeCanvas() {
    const context = {
        createImageData(width, height) { return { width, height, data: new Uint8ClampedArray(width * height * 4) }; },
        putImageData() {}, clearRect() {}, fillRect() {}, drawImage() {}, save() {}, restore() {},
    };
    return { width: 1, height: 1, style: {}, getContext() { return context; } };
}
globalThis.document = { createElement: () => makeCanvas() };

const WORLD_OPTIONS = Object.freeze({
    size: "small", shape: "continent", water: 46, landmass: 58,
    fertility: 55, forests: 70, mountains: 60, ruggedness: 58, climate: "temperate",
});
const SEED = 20261129;

function setup() {
    resetState();
    initWorld(SEED, WORLD_OPTIONS);
    state.hasStarted = true;
    state.year = 1;
    state.dayOfYear = 0;
    state.seasonIndex = 0;
    state.worldEpoch = 1;
    state.resources = { wood: 500, stone: 500, gold: 900, food: 300 };
    state.entities = [];
    state.city = { ...(state.city || {}), enabled: true, constructionVersion: 0 };
    ensureGeology();
    return state.geology;
}

function findTile(predicate, limit = 0) {
    const max = limit || (state.worldW * state.worldH);
    let checked = 0;
    for (let y = 1; y < state.worldH - 1; y++) {
        for (let x = 1; x < state.worldW - 1; x++) {
            if (++checked > max) return null;
            const survey = geologySurveyAt(x, y);
            if (predicate(survey.sample, x, y)) return { x, y, survey };
        }
    }
    return null;
}

test("the 1.4 ledger starts empty and declares its bounds", () => {
    setup();
    const pulse = geologyPulse();
    assert.equal(pulse.prospected, 0);
    assert.equal(pulse.mined, 0);
    assert.equal(pulse.terraced, 0);
    assert.equal(pulse.drained, 0);
    assert.equal(pulse.tiles, 0);
    assert.equal(GEOLOGY_SYSTEM_LIMITS.tileLimit, 512);
    assert.equal(GEOLOGY_SYSTEM_LIMITS.history, 24);
    assert.equal(GEOLOGY_SYSTEM_LIMITS.requirements, 10);
    assert.equal(GEOLOGY_SYSTEM_LIMITS.soilTypes, 8);
    assert.equal(GEOLOGY_SYSTEM_LIMITS.regions, 12);
    assert.equal(geologyMarkerAt(0, 0), null);
});

test("prospecting reveals a finite deposit; mining pays the existing treasury and scars the soil", () => {
    setup();
    const found = findTile(sample => sample.deposit && sample.deposit.resource);
    assert.ok(found, "the test world must carry a mineral deposit");
    const { x, y } = found;
    const beforeGold = state.resources.gold;
    const beforeStone = state.resources.stone;

    const earlyMine = mineGeologyAt(x, y);
    assert.equal(earlyMine.ok, false);
    assert.match(earlyMine.reason, /prospektieren/i);

    const prospect = prospectGeologyAt(x, y);
    assert.equal(prospect.ok, true, JSON.stringify(prospect));
    assert.equal(state.resources.gold, beforeGold - 6);
    assert.ok(prospect.message.includes(prospect.deposit.labelDe));
    const record = geologyRecordAt(x, y);
    assert.equal(record.prospected, true);
    const verified = geologySurveyAt(x, y).sample;
    assert.equal(verified.deposit.verified, true);
    assert.equal(verified.deposit.remaining, verified.deposit.reserve);

    const mine = mineGeologyAt(x, y);
    assert.equal(mine.ok, true, JSON.stringify(mine));
    assert.ok(mine.amount >= 6);
    assert.ok(mine.remaining < verified.deposit.reserve);
    if (mine.resource === "gold") assert.ok(state.resources.gold > beforeGold - 6);
    if (mine.resource === "stone") assert.ok(state.resources.stone > beforeStone);
    const after = geologySurveyAt(x, y).sample;
    assert.equal(after.deposit.mined, mine.amount);
    assert.ok(after.scar > 0, "extraction must leave a visible recovery scar");
    assert.ok(after.actions.mine.remaining < verified.deposit.remaining);
});

test("a deposit is exhausted permanently and no longer offers extraction", () => {
    setup();
    const found = findTile(sample => sample.deposit && sample.deposit.resource);
    assert.ok(found);
    const { x, y } = found;
    assert.equal(prospectGeologyAt(x, y).ok, true);
    let guard = 0;
    let result = null;
    do {
        result = mineGeologyAt(x, y);
        guard++;
    } while (result.ok && result.remaining > 0 && guard < 200);
    assert.ok(guard < 200, "the deposit must deplete in a bounded number of visits");
    const exhausted = mineGeologyAt(x, y);
    assert.equal(exhausted.ok, false);
    assert.match(exhausted.reason, /erschöpft/i);
    const survey = geologySurveyAt(x, y).sample;
    assert.equal(survey.deposit.exhausted, true);
    assert.equal(survey.deposit.remaining, 0);
    assert.equal(survey.actions.mine.ok, false);
    assert.equal(geologyMarkerAt(x, y)?.kind === "cave" || geologyMarkerAt(x, y) === null, true);
});

test("terracing is a real, aging work that lowers erosion and improves the field", () => {
    setup();
    const found = findTile(sample => sample.actions.terrace.ok && sample.actions.terrace.id === "terrace");
    assert.ok(found, "the test world must carry an erodible slope");
    const { x, y } = found;
    const before = found.survey.sample;
    const stone = state.resources.stone;
    const gold = state.resources.gold;
    const result = terraceGeologyAt(x, y);
    assert.equal(result.ok, true, JSON.stringify(result));
    assert.equal(state.resources.stone, stone - 12);
    assert.equal(state.resources.gold, gold - 4);
    const after = geologySurveyAt(x, y).sample;
    assert.equal(after.terrace.active, true);
    assert.equal(after.terrace.condition, 1);
    assert.ok(after.erosion.risk < before.erosion.risk, "terraces must lower the real erosion risk");
    assert.ok(after.agriculture.growthFactor >= before.agriculture.growthFactor);
    assert.equal(geologyRecordAt(x, y).terrace.active, true);

    state.year = 40;
    const annual = updateGeology(25);
    assert.ok(annual.terraces === 1);
    const aged = geologySurveyAt(x, y).sample;
    assert.ok(aged.terrace.condition < 0.75 && aged.terrace.condition > 0);
    const repair = terraceGeologyAt(x, y);
    assert.equal(repair.ok, true);
    assert.equal(geologySurveyAt(x, y).sample.terrace.condition, 1);
});

test("drainage is a real work that lowers flood risk and reaches the field survey", () => {
    setup();
    const found = findTile(sample => sample.actions.drainage.ok && sample.flood.floodplain);
    assert.ok(found, "the test world must carry a flood plain");
    const { x, y } = found;
    const before = found.survey.sample;
    const wood = state.resources.wood;
    const stone = state.resources.stone;
    const result = drainGeologyAt(x, y);
    assert.equal(result.ok, true, JSON.stringify(result));
    assert.equal(state.resources.wood, wood - 8);
    assert.equal(state.resources.stone, stone - 6);
    const after = geologySurveyAt(x, y).sample;
    assert.equal(after.drainage.active, true);
    assert.ok(after.flood.risk < before.flood.risk, "drainage must lower the real flood risk");
    const field = geologyFieldModifiersAt(x, y);
    assert.equal(field.drainage, true);
    assert.ok(field.maxFertility >= 8);
    assert.ok(field.floodplain === true);
});

test("a real farm reads the named soil ceiling, growth and flood state", () => {
    setup();
    const found = findTile(sample => sample.fertility >= 40);
    assert.ok(found);
    const { x, y, survey } = found;
    const farm = {
        id: "farm-geology", type: TYPE.FARM, x, y, dead: false,
        construction: { stage: 3 }, workerCount: 1, inventory: null,
    };
    state.entities = [farm];
    ensureFields();
    assert.equal(farm.field.geologyVersion, 1);
    assert.equal(farm.field.geology.soil, survey.sample.soil.id);
    assert.equal(farm.field.geology.soilLabelDe, survey.sample.soil.labelDe);
    assert.equal(farm.field.maxFertility, survey.sample.fertility);
    assert.ok(farm.field.maxFertility >= 40);
    const snapshot = getFieldSnapshot();
    assert.equal(snapshot.length, 1);
    assert.equal(snapshot[0].geology.soil, survey.sample.soil.id);
    assert.ok(snapshot[0].geology.floodRisk >= 0);
    const modifiers = geologyFieldModifiersAt(x, y);
    assert.equal(modifiers.soilId, survey.sample.soil.id);
    assert.ok(modifiers.growthFactor >= 0.75 && modifiers.growthFactor <= 1.18);
    assert.ok(modifiers.depletionFactor >= 0.72 && modifiers.depletionFactor <= 1.42);
});

test("construction records the real foundation and work factor of its site", () => {
    setup();
    const found = findTile(sample => sample.soil.id !== "rock" || sample.soil.id === "rock");
    assert.ok(found);
    const { x, y } = found;
    const construction = geologyConstructionAt(x, y);
    assert.ok(construction.bearing > 0);
    assert.ok(construction.foundationLabelDe.length > 4);
    const entity = {
        id: "site-geology", type: TYPE.HOUSE, x, y, dead: false, hp: 100, maxHp: 100,
        isBuilding: () => true, inventory: null,
    };
    state.entities = [entity];
    const started = beginConstruction(entity, { wood: 20, stone: 20, gold: 10 });
    assert.equal(started.ok, true, JSON.stringify(started));
    assert.ok(entity.construction.foundation);
    assert.equal(entity.construction.foundation.soil, construction.soilId);
    assert.equal(entity.construction.foundation.bearing, construction.bearing);
    assert.equal(entity.construction.foundation.workFactor, construction.workFactor);
    assert.equal(entity.construction.foundation.kind, construction.foundation);
    assert.ok(entity.construction.foundation.noteDe.length > 5);
});

test("flood seasons are deterministic regional events, not a per-frame roll", () => {
    setup();
    const found = findTile(sample => sample.flood.floodplain && sample.flood.risk >= 0.18);
    assert.ok(found);
    const first = geologyFloodSeasonAt(found.x, found.y);
    const second = geologyFloodSeasonAt(found.x, found.y);
    assert.deepEqual(first, second);
    assert.equal(typeof first.flooded, "boolean");
    assert.ok(first.risk > 0);
    let flooded = false;
    for (let year = 1; year <= 40 && !flooded; year++) {
        state.year = year;
        flooded = geologyFloodSeasonAt(found.x, found.y).flooded;
    }
    assert.equal(flooded, true, "a real flood plain must flood at least once in forty years");
});

test("the regional survey names neighbours and the map marker matches the deposit", () => {
    setup();
    const found = findTile(sample => sample.deposit || sample.cave);
    assert.ok(found);
    const { x, y, survey } = found;
    const neighbours = geologyRegionNeighboursAt(x, y);
    assert.ok(Array.isArray(neighbours));
    assert.ok(neighbours.every(entry => entry.id !== survey.sample.region.id));
    const marker = geologyMarkerAt(x, y);
    if (survey.sample.cave) assert.equal(marker?.kind, "cave");
    else assert.ok(marker && ["vein", "quarry", "peat"].includes(marker.kind));
});

test("the geology ledger round-trips through the normal save and rejects malformed data", () => {
    setup();
    const found = findTile(sample => sample.deposit && sample.deposit.resource);
    assert.ok(found);
    assert.equal(prospectGeologyAt(found.x, found.y).ok, true);
    assert.equal(mineGeologyAt(found.x, found.y).ok, true);
    const slope = findTile(sample => sample.actions.terrace.ok);
    if (slope) terraceGeologyAt(slope.x, slope.y);
    const flood = findTile(sample => sample.actions.drainage.ok && sample.flood.floodplain);
    if (flood) drainGeologyAt(flood.x, flood.y);
    updateGeology(1);

    const snapshot = serializeGeology();
    assert.equal(snapshot.version, 1);
    assert.ok(Object.keys(snapshot.tiles).length >= 1);
    assert.ok(snapshot.history.length >= 2);
    const tiles = Object.keys(snapshot.tiles).length;

    resetGeology();
    assert.equal(state.geology, null);
    assert.equal(restoreGeology(snapshot), tiles);
    assert.equal(state.geology.tiles[found.x + ":" + found.y].prospected, true);
    assert.ok(state.geology.tiles[found.x + ":" + found.y].mined > 0);
    assert.equal(geologySurveyAt(found.x, found.y).sample.deposit.verified, true);
    assert.equal(geologySurveyAt(found.x, found.y).sample.actions.mine.remaining,
        geologySurveyAt(found.x, found.y).sample.deposit.remaining);

    assert.equal(validateGeologySnapshot(undefined), true);
    assert.throws(() => validateGeologySnapshot({ version: 99, seed: 1, tiles: {} }), /version/);
    assert.throws(() => validateGeologySnapshot({ version: 1, seed: 1, tiles: { "1:1": { silt: 99 } } }), /silt/);
    assert.throws(() => validateGeologySnapshot({ version: 1, seed: 1, tiles: { "bad": {} } }), /invalid geology tile/);
    assert.equal(restoreGeology(undefined), 0);
});
