import test from "node:test";
import assert from "node:assert/strict";
import { state, resetState } from "../../js/core/state.js";
import { initWorld } from "../../js/world/world.js";
import { TYPE } from "../../js/core/types.js";
import { getBuildingCost } from "../../js/systems/construction.js";
import {
    GEOLOGY_SYSTEM_LIMITS, buildSmelterGeologyAt, buildWorkshopGeologyAt,
    deepenCaveGeologyAt, ensureGeology, geologyFieldModifiersAt,
    geologyIndustryEffects, geologyPulse, geologyQuestProgress,
    geologyRecordAt, geologySurveyAt, geologyTradeOffersAt,
    openMineGeologyAt, prospectGeologyAt, repairGeologyHazardAt,
    restoreGeology, restoreWorksGeologyAt, secureGeologyAt,
    serializeGeology, setWorksModeGeologyAt, signGeologyTradeAt,
    updateGeology, exploreCaveGeologyAt, validateGeologySnapshot,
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
    state.resources = { wood: 900, stone: 900, gold: 1800, food: 500 };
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

test("a finite works feeds a real refinery chain instead of a parallel economy", () => {
    setup();
    const found = findTile(sample => sample.deposit && sample.deposit.resource && sample.deposit.kind !== "water");
    assert.ok(found, "the test world must carry a processable deposit");
    const { x, y } = found;
    const depositId = found.survey.sample.deposit.id;
    assert.equal(prospectGeologyAt(x, y).ok, true);
    assert.equal(openMineGeologyAt(x, y).ok, true);

    const beforeSell = state.resources.gold + state.resources.stone;
    updateGeology(1);
    const afterSell = state.resources.gold + state.resources.stone;
    assert.ok(afterSell > beforeSell, "the default mode must keep paying the existing treasury");
    assert.equal(geologySurveyAt(x, y).sample.works.mode, "sell");

    state.year = 2;
    assert.equal(buildSmelterGeologyAt(x, y).ok, true);
    let works = geologySurveyAt(x, y).sample.works;
    assert.equal(works.chain, 2);
    assert.equal(works.mode, "refine");
    state.year = 3;
    updateGeology(1);
    const industry = state.geology.industry;
    assert.ok(industry.processed > 0, "refining must consume the finite annual output");
    assert.ok(industry.ore[depositId] > 0, "refining stores the raw output in the geology ledger");
    const intermediate = industry.metal + industry.materials + industry.fuel;
    assert.ok(intermediate > 0, "stage two must produce a real intermediate");

    state.year = 4;
    assert.equal(buildWorkshopGeologyAt(x, y).ok, true);
    state.year = 5;
    updateGeology(1);
    works = geologySurveyAt(x, y).sample.works;
    assert.equal(works.chain, 3);
    assert.ok(works.refined > 0, "the workshop must record finished goods");
    assert.ok(state.geology.industry.refined > 0);

    assert.equal(setWorksModeGeologyAt(x, y, "sell").ok, true);
    const soldGold = state.resources.gold + state.resources.stone;
    state.year = 6;
    updateGeology(1);
    assert.ok(state.resources.gold + state.resources.stone > soldGold, "switching back to sell must restore treasury income");

    // The same stock visibly changes construction, farm growth and the pulse.
    state.geology.industry.materials = 500;
    state.geology.industry.tools = 240;
    const discounted = getBuildingCost(TYPE.HOUSE, x, y);
    state.geology.industry.materials = 0;
    state.geology.industry.revision = 0;
    const full = getBuildingCost(TYPE.HOUSE, x, y);
    const discountKeys = Object.keys(full).filter(key => Number(full[key]) > 0);
    assert.ok(discountKeys.some(key => discounted[key] < full[key]), "building materials must lower a real building price");
    state.geology.industry.tools = 240;
    const field = geologyFieldModifiersAt(x, y);
    assert.ok(field.industryGrowth > 1, "tools must reach the existing field growth reading");
    assert.ok(geologyIndustryEffects().buildSpeed > 1);
    assert.ok(geologyPulse().chainWorks >= 1);
    assert.ok(GEOLOGY_SYSTEM_LIMITS.contracts === 4);
});

test("regional trade creates recurring import cost, export income and a bounded contract ledger", () => {
    setup();
    const found = findTile(() => true);
    assert.ok(found);
    const { x, y } = found;
    const trade = geologyTradeOffersAt(x, y);
    assert.ok(trade.offers.length > 0, "a neighbour region must offer at least one mineral");
    const offer = trade.offers[0];

    const goldBefore = state.resources.gold;
    const signed = signGeologyTradeAt(x, y, offer.regionId, offer.mineralId, "import", 5);
    assert.equal(signed.ok, true, JSON.stringify(signed));
    assert.ok(state.resources.gold < goldBefore, "the broker fee is paid");
    state.year = 2;
    const imported = updateGeology(1);
    assert.ok(imported.delivered > 0, "an import must actually deliver every year");
    assert.ok((state.geology.industry.ore[offer.mineralId] || 0) >= 5);
    assert.equal(state.geology.trade.contracts.length, 1);
    assert.equal(state.geology.trade.contracts[0].status, "active");

    // Export the imported stock at the offer's export price.
    state.year = 3;
    assert.equal(signGeologyTradeAt(x, y, offer.regionId, offer.mineralId, "export", 5).ok, true);
    state.year = 4;
    updateGeology(1);
    const exportContract = state.geology.trade.contracts.find(entry => entry.direction === "export");
    assert.ok(exportContract.goldEarned > 0, "an export must pay into the existing treasury");
    assert.ok(state.geology.trade.history.length >= 1);
    assert.ok(geologyPulse().contracts >= 1);

    const serialized = serializeGeology();
    assert.equal(serialized.version, 3);
    assert.equal(serialized.trade.contracts.length, 2);
    assert.doesNotThrow(() => validateGeologySnapshot(serialized));
});

test("geological events have active consequences and are repaired and secured in the shared ledger", () => {
    setup();
    const found = findTile(sample => sample.deposit && sample.deposit.resource);
    assert.ok(found);
    const { x, y } = found;
    prospectGeologyAt(x, y);
    openMineGeologyAt(x, y);
    assert.equal(secureGeologyAt(x, y).ok, true);
    const record = geologyRecordAt(x, y);
    assert.ok(record.security > 0, "prevention must be stored on the existing tile record");

    state.geology.hazards.push({
        id: "test-quake", kind: "earthquake", year: 2, x, y,
        label: "Earthquake", note: "Test quake", severity: 0.8, active: true,
        repairedYear: 0, repairCost: { stone: 2, wood: 2, gold: 2 },
        preventionDe: "Shoring helps.", effectDe: "Damage.",
    });
    const repaired = repairGeologyHazardAt(x, y);
    assert.equal(repaired.ok, true, JSON.stringify(repaired));
    assert.equal(state.geology.hazards.at(-1).active, false);
    assert.ok(state.geology.hazards.at(-1).repairedYear >= 1);
    assert.ok(geologyPulse().activeHazards === 0);

    // Long-run recurrence: a worked district must see at least one real event
    // within forty deterministic years without a scripted roll.
    state.year = 5;
    const beforeRecurrence = state.geology.hazards.length;
    for (let index = 0; index < 40; index++) {
        state.year += 1;
        updateGeology(1);
    }
    assert.ok(state.geology.hazards.length > beforeRecurrence, "geological events must recur over decades");
    assert.ok(state.geology.hazards.some(entry => entry.active), "a recurring event must remain active until repaired");
});

test("deep cave research yields persistent discoveries, stock and an actionable quest", () => {
    setup();
    const found = findTile(sample => sample.cave);
    assert.ok(found, "the test world must carry a cave");
    const { x, y } = found;
    assert.equal(prospectGeologyAt(x, y).ok, true);
    const cave = geologySurveyAt(x, y).sample.cave;
    for (let index = 0; index < cave.chamberCount; index++) {
        state.year = 1 + index;
        exploreCaveGeologyAt(x, y);
    }
    assert.equal(geologySurveyAt(x, y).sample.cave.mapped, cave.chamberCount);
    for (let depth = 0; depth < 4; depth++) {
        state.year = 10 + depth;
        deepenCaveGeologyAt(x, y);
    }
    const discoveries = state.geology.discoveries;
    assert.ok(discoveries.length >= 1, "deep research must produce at least one find");
    assert.ok(state.geology.industry.knowledge > 0, "a find must feed the knowledge stock");
    assert.ok(geologySurveyAt(x, y).sample.cave.depth >= 4);
    const quests = geologyQuestProgress();
    assert.ok(quests.length >= 1);
    assert.ok(quests.some(entry => entry.progress > 0));
    const compendium = state.geology.compendium.discoveries;
    assert.ok(compendium.length >= 1, "the discovery must be recorded in the compendium");

    const saved = serializeGeology();
    restoreGeology(saved);
    assert.equal(state.geology.version, 3);
    assert.equal(state.geology.discoveries.length, discoveries.length);
    assert.ok(state.geology.industry.knowledge > 0);
});

test("a version 2 save migrates into version 3 without losing works, caves or compendium", () => {
    setup();
    const found = findTile(sample => sample.deposit && sample.deposit.resource);
    assert.ok(found);
    prospectGeologyAt(found.x, found.y);
    openMineGeologyAt(found.x, found.y);
    const saved = serializeGeology();
    const v2 = JSON.parse(JSON.stringify(saved));
    v2.version = 2;
    delete v2.industry;
    delete v2.trade;
    delete v2.discoveries;
    delete v2.quests;
    for (const record of Object.values(v2.tiles)) {
        if (record.works) {
            delete record.works.chain;
            delete record.works.mode;
            delete record.works.refined;
        }
        delete record.caveDepth;
        delete record.security;
    }
    assert.doesNotThrow(() => validateGeologySnapshot(v2));
    restoreGeology(v2);
    assert.equal(state.geology.version, 3);
    assert.ok(state.geology.tiles[found.x + ":" + found.y].works);
    assert.equal(state.geology.tiles[found.x + ":" + found.y].works.chain, 1);
    assert.equal(state.geology.tiles[found.x + ":" + found.y].works.mode, "sell");
    assert.ok(state.geology.industry);
    assert.ok(Array.isArray(state.geology.discoveries));
    assert.ok(Array.isArray(state.geology.quests));
});
