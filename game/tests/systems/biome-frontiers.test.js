import test from "node:test";
import assert from "node:assert/strict";
import { state, resetState } from "../../js/core/state.js";
import { initWorld } from "../../js/world/world.js";
import {
    BIOME_FRONTIER_FAMILIES, BIOME_FRONTIER_FAMILY_IDS, BIOME_FRONTIER_GROUPS,
    BIOME_FRONTIER_REQUIREMENTS, BIOME_FRONTIER_SITE_LIMIT,
} from "../../js/world/biome-frontiers.js";
import {
    advanceBiomeFrontierOrder, advanceBiomeFrontierSignature, applyBiomeFrontierCatastrophe, biomeFrontierActionAvailability,
    collectBiomeFrontierNote,
    biomeFrontierGuardrails, biomeFrontierPhaseFor, biomeFrontierSite, biomeFrontierSummary,
    conserveBiomeFrontier, createBiomeFrontierSummaryStream, craftBiomeFrontierGood, ensureBiomeFrontiers, harvestBiomeFrontier,
    reconstructBiomeFrontierLandscape, recoverBiomeFrontierSuccession, resetBiomeFrontiers,
    restoreBiomeFrontier, restoreBiomeFrontierState, revertBiomeFrontierForm,
    rewriteBiomeFrontierForm, runBiomeFrontierAction, sellBiomeFrontierGood,
    sellBiomeFrontierIdentityGood, serializeBiomeFrontierState, stabiliseBiomeFrontier,
    surveyBiomeFrontier, updateBiomeFrontiers, validateBiomeFrontierSnapshot, __internals,
} from "../../js/systems/biome-frontiers.js";
import { BIOME_FRONTIER_IDENTITIES } from "../../js/world/biome-frontier-identities.js";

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
const SEED = 20261228;

function setup(seed = SEED) {
    resetState();
    initWorld(seed, WORLD_OPTIONS);
    state.hasStarted = true;
    state.year = 1;
    state.dayOfYear = 0;
    state.seasonIndex = 0;
    state.resources = { wood: 1600, stone: 1600, gold: 1600, food: 500 };
    state.morale = 60;
    ensureBiomeFrontiers();
    return state.biomeFrontiers;
}

function fund() {
    Object.assign(state.resources, { gold: 1600, wood: 1600, stone: 1600 });
}

function siteByFamily(model, family) {
    return model.sites.find(site => site.family === family);
}

test("all fifteen frontier ecosystems and their 1.2.23.2–16 points are complete", () => {
    assert.equal(BIOME_FRONTIER_FAMILIES.length, 15);
    assert.equal(new Set(BIOME_FRONTIER_FAMILY_IDS).size, 15);
    assert.equal(BIOME_FRONTIER_SITE_LIMIT, 15);
    assert.deepEqual(
        BIOME_FRONTIER_REQUIREMENTS.map(entry => entry.id),
        Array.from({ length: 15 }, (_, index) => "1.2.23." + (index + 2)),
    );
    assert.equal(BIOME_FRONTIER_GROUPS.length, 3);
    assert.equal(new Set(BIOME_FRONTIER_GROUPS.flatMap(group => group.ids)).size, 15);
    for (const point of BIOME_FRONTIER_REQUIREMENTS) {
        assert.ok(point.title.length > 5, point.id + " needs a title");
        assert.ok(point.point.length > 5, point.id + " needs the roadmap wording");
        assert.ok(point.detail.length > 200, point.id + " needs a useful, detailed implementation note");
        assert.ok(point.consumer.includes("biomeFrontier") || point.consumer.includes("BIOME_FRONTIER"), point.id + " needs a live consumer");
    }
    for (const family of BIOME_FRONTIER_FAMILIES) {
        assert.ok(family.label && family.labelDe, family.id + " needs both names");
        assert.ok(family.profile.length > 120, family.id + " needs a player-facing profile");
        assert.ok(family.formation.length > 40, family.id + " needs a formation description");
        assert.equal(family.species.length, 30, family.id + " needs thirty species cohorts");
        assert.ok(family.species.some(row => row.kind === "tree" || row.kind === "plant"), family.id + " needs a plant layer");
        assert.ok(family.species.some(row => row.kind === "animal"), family.id + " needs an animal layer");
        assert.equal(family.specialists.length, 15, family.id + " needs fifteen rare species");
        assert.equal(family.hazards.length, 15, family.id + " needs fifteen disturbance regimes");
        assert.equal(family.goods.length, 10, family.id + " needs ten rare goods");
        assert.equal(family.journal.length, 24, family.id + " needs twenty-four field notes");
        assert.equal(new Set(family.journal.map(entry => entry.id)).size, 24, family.id + " field note ids must be unique");
        assert.deepEqual([1, 2, 3, 4, 5, 6].map(tier => family.journal.filter(entry => entry.tier === tier).length), [4, 4, 4, 4, 4, 4], family.id + " needs four notes per tier");
        for (const entry of family.journal) {
            assert.ok(entry.label.length > 3 && entry.detail.length > 40, family.id + " field notes need readable text");
            assert.ok(entry.goalLabel.length > 3, family.id + " field notes need a goal label");
            assert.ok(entry.reward.gold > 0, family.id + " field notes need a real reward");
            assert.ok(entry.tier >= 1 && entry.tier <= 6, family.id + " field notes need a tier");
        }
        const tierGold = [1, 2, 3, 4, 5, 6].map(tier => family.journal.filter(entry => entry.tier === tier).reduce((sum, entry) => sum + entry.reward.gold, 0));
        for (let tier = 1; tier < tierGold.length; tier++) assert.ok(tierGold[tier] > tierGold[tier - 1], family.id + " tier rewards must rise");
        assert.equal(family.cycles.length, 6, family.id + " needs four core cycles and two identity cycles");
        assert.equal(family.cycles.filter(cycle => !cycle.identity).length, 4, family.id + " needs its four core cycles");
        assert.equal(family.cycles.filter(cycle => cycle.identity).length, 2, family.id + " needs two identity cycles");
        for (const cycle of family.cycles) {
            assert.equal(cycle.phaseLabels.length, 4, family.id + " cycles need four phases");
            assert.ok(cycle.period >= 4 && cycle.period <= 24, family.id + " cycles need a bounded period");
            assert.ok(cycle.reward.gold > 0, family.id + " cycles need a renewable reward");
        }
        for (const cycle of family.cycles.filter(cycle => cycle.identity)) {
            assert.ok(cycle.rhythm && cycle.rhythm.length > 8, family.id + " identity cycles need a readable rhythm");
            assert.ok(cycle.detail.length > 90, family.id + " identity cycles need real descriptive text");
            assert.ok(cycle.period === 5 || cycle.period === 13, family.id + " identity cycles need a short or escalating rhythm");
        }
        assert.equal(family.fieldwork.notes.length, 5, family.id + " needs five linked field notes");
        assert.deepEqual(family.fieldwork.notes.map(note => note.stage), [1, 2, 3, 4, 5], family.id + " needs five staged field notes");
        assert.equal(family.fieldwork.orders.length, 2, family.id + " needs two field orders");
        for (const order of family.fieldwork.orders) {
            assert.equal(order.steps.length, 3, family.id + " orders need three steps");
            assert.ok(order.label.length > 5 && order.detail.length > 60, family.id + " orders need readable text");
            assert.ok(order.completion.gold > 0, family.id + " orders need a completion reward");
        }
        assert.ok(family.fieldwork.chainReward.gold > 0, family.id + " needs a field-note chain reward");
        assert.equal(family.palette.length, 3, family.id + " needs a palette");
        assert.ok(family.climateAnalog.length >= 3, family.id + " needs a climate sequence");
        assert.ok(family.referenceSeed > 0, family.id + " needs a reference seed");
        assert.equal(family.relics.length, 15, family.id + " needs fifteen relict layers");
        assert.equal(family.commissions.length, 3, family.id + " needs three rotating commissions");
        assert.equal(new Set(family.commissions.map(entry => entry.id)).size, 3, family.id + " commission ids must be unique");
        for (const commission of family.commissions) {
            assert.ok(commission.label.length > 3 && commission.detail.length > 40, family.id + " commissions need readable text");
            assert.ok(["restored", "harvested", "cycleHarvests", "cycleCompletions"].includes(commission.goal), family.id + " commission goal must be observable");
            assert.ok(commission.at >= 1 && commission.reward.gold > 0, family.id + " commission needs a real target and reward");
        }
    }
            assert.equal(new Set(BIOME_FRONTIER_FAMILIES.map(row => row.referenceSeed)).size, 15);
    const fieldworkIds = new Set();
    const fieldworkLabels = new Set();
    for (const family of BIOME_FRONTIER_FAMILIES) {
        for (const entry of [
            ...family.fieldwork.notes,
            ...family.fieldwork.orders,
            ...family.fieldwork.orders.flatMap(order => order.steps),
            ...family.fieldwork.cycles,
        ]) {
            assert.ok(entry.id && !fieldworkIds.has(entry.id), "duplicate fieldwork id " + entry.id);
            assert.ok(entry.label && !fieldworkLabels.has(entry.label), "duplicate fieldwork label " + entry.label);
            fieldworkIds.add(entry.id);
            fieldworkLabels.add(entry.label);
        }
    }
    assert.equal(fieldworkIds.size, 225);
    assert.equal(fieldworkLabels.size, 225);
    assert.ok(biomeFrontierGuardrails().length >= 5);
    assert.equal(biomeFrontierPhaseFor(0).id, "vanished");
    assert.equal(biomeFrontierPhaseFor(70).id, "resilient");
});

test("every family has its own identity catalogue with forms, successors and a processing chain", () => {
    const ids = Object.keys(BIOME_FRONTIER_IDENTITIES);
    assert.equal(ids.length, 15);
    const allIds = new Set();
    const labels = new Set();
    const addLabel = label => {
        assert.ok(label && !labels.has(label), "duplicate identity label " + label);
        labels.add(label);
    };
    let entries = 0;
    for (const family of BIOME_FRONTIER_FAMILIES) {
        const identity = BIOME_FRONTIER_IDENTITIES[family.id];
        assert.ok(identity, family.id + " needs an identity");
        assert.equal(identity.signature.steps.length, 4, family.id + " needs a four-step signature");
        assert.ok(identity.signature.detail.length > 50 && identity.signature.action.length > 5, family.id + " needs a readable signature");
        assert.equal(identity.keystones.length, 3, family.id + " needs three keystones");
        assert.equal(identity.specialists.length, 2, family.id + " needs two identity specialists");
        assert.equal(identity.disturbances.length, 2, family.id + " needs two signature disturbances");
        assert.equal(identity.goods.length, 4, family.id + " needs four chain goods");
        assert.equal(identity.goods.filter(good => good.crafted).length, 2, family.id + " needs two processed goods");
        assert.equal(identity.relics.length, family.id === "historic-landform" ? 6 : 3, family.id + " needs identity relics");
        assert.equal(identity.forms.length, 2, family.id + " needs two magical forms");
        assert.equal(identity.climate.length, 2, family.id + " needs two climate successors");
        assert.equal(identity.catastrophes.length, 2, family.id + " needs two catastrophe successors");
        assert.equal(identity.works.length, family.id === "historic-landform" ? 6 : 0, family.id + " needs the right reconstruction works");
        for (const form of identity.forms) {
            assert.equal(form.species.length, 3, form.id + " needs three form species");
            assert.ok(form.specialist && form.good && form.detail.length > 40, form.id + " needs a full community");
            form.species.forEach(addLabel);
            addLabel(form.specialist);
            addLabel(form.good);
            entries += form.species.length + 2;
        }
        for (const list of [identity.keystones, identity.specialists, identity.disturbances, identity.goods, identity.forms, identity.climate, identity.catastrophes]) {
            for (const row of list) {
                assert.ok(!allIds.has(row.id), "duplicate identity id " + row.id);
                allIds.add(row.id);
                addLabel(row.label);
                entries += 1;
            }
        }
        identity.relics.forEach(addLabel);
        identity.signature.steps.forEach(row => addLabel(row.label));
        identity.works.forEach(row => addLabel(row.label));
        entries += identity.relics.length + identity.signature.steps.length + identity.works.length;
    }
    assert.equal(entries, 519, "the identity layer must contain 519 distinct named entries, got " + entries);
    assert.equal(labels.size, 519, "every identity entry must have its own name");
});

test("the ledger starts one linked site per family with species, hazards, goods and a rare community", () => {
    const model = setup();
    assert.equal(model.sites.length, 15);
    assert.equal(new Set(model.sites.map(site => site.family)).size, 15);
    assert.equal(new Set(model.sites.map(site => site.id)).size, 15);
    for (const site of model.sites) {
        assert.ok(site.atlasRegionId, site.family + " must bind to a province of the atlas");
        assert.ok(site.condition > 0 && site.condition <= 100);
        assert.ok(site.extent > 0 && site.extent <= 100);
        assert.equal(site.species.length, 30);
        assert.equal(site.specialists.length, 15);
        assert.equal(site.hazards.length, 15);
        assert.equal(site.goods.length, 10);
        assert.equal(site.journal.length, 0);
        assert.equal(biomeFrontierSite(site.id).journal.length, 24);
        assert.equal(site.cycles.seasonal !== undefined && site.cycles.long !== undefined && site.cycles.pulse !== undefined && site.cycles.epoch !== undefined, true);
        assert.equal(site.commission, null, "a commission waits for the first survey");
        assert.equal(site.goods.every(good => good.stock === 0), true);
        assert.equal(site.phase, biomeFrontierPhaseFor(site.condition).id);
        assert.equal(site.layers.length >= 1, true);
    }
    const summary = biomeFrontierSummary();
    assert.equal(summary.sites.length, 15);
    assert.equal(summary.requirements.length, 15);
    assert.equal(summary.groups.length, 3);
    assert.equal(summary.stats.sites, 15);
    assert.equal(summary.stats.specialists, 225);
    assert.equal(summary.stats.journal, 360);
    assert.equal(summary.regions.length, 15);
    assert.equal(summary.referenceSeeds.length, 15);
    const first = biomeFrontierSite(model.sites[0].id);
    assert.equal(first.id, model.sites[0].id);
    assert.ok(first.actions.length >= 1);
    assert.equal(first.actedThisYear, false);
});

test("the staged frontier summary is the same deterministic snapshot as one call", () => {
    setup();
    const direct = biomeFrontierSummary();
    const stream = createBiomeFrontierSummaryStream();
    assert.equal(stream.count, 15);
    for (let index = 0; index < stream.count; index++) stream.step(index);
    assert.equal(JSON.stringify(stream.result()), JSON.stringify(direct));
});

test("survey, deep survey, conservation, restoration, harvest and sale are real player actions", () => {
    const model = setup();
    const site = siteByFamily(model, "savanna-dry-woodland");
    const goldBefore = state.resources.gold;
    const surveyed = surveyBiomeFrontier(site.id);
    assert.equal(surveyed.ok, true);
    assert.equal(site.surveyed, true);
    // The survey fee is charged, then the first field note pays its fixed grant.
    assert.equal(state.resources.gold, goldBefore - 8 + 18, "survey fee and field-note grant must both settle");
    assert.equal(site.lastActionYear, 1);
    fund();
    assert.equal(conserveBiomeFrontier(site.id).reason, "one-frontier-action-per-year");
    assert.equal(runBiomeFrontierAction(site.id, "meteor").reason, "unknown-frontier-action");

    state.year = 2;
    const deep = surveyBiomeFrontier(site.id);
    assert.equal(deep.ok, true);
    assert.equal(site.deepSurveyed, true);
    assert.equal(site.history.some(row => row.kind === "survey"), true);
    assert.equal(site.specialists.every(row => row.status === "living"), true);
    assert.equal(site.layers.length >= 2, true);

    state.year = 3;
    const conserved = conserveBiomeFrontier(site.id);
    assert.equal(conserved.ok, true);
    assert.equal(site.protected, true);
    assert.equal(conserveBiomeFrontier(site.id).reason, "already-conserved");

    state.year = 4;
    site.condition = 50;
    const before = site.condition;
    const restored = restoreBiomeFrontier(site.id);
    assert.equal(restored.ok, true);
    assert.ok(site.condition > before);

    state.year = 5;
    const harvested = harvestBiomeFrontier(site.id);
    assert.equal(harvested.ok, true);
    assert.ok(harvested.amount >= 1);
    assert.ok(site.goods[0].stock > 0);
    assert.ok(site.condition < restored.condition + 9, "harvest must cost condition");

    const gold = state.resources.gold;
    const sold = sellBiomeFrontierGood(site.id, site.goods[0].id);
    assert.equal(sold.ok, true);
    assert.ok(state.resources.gold > gold);
    assert.equal(site.goods[0].stock, 0);
    assert.equal(sellBiomeFrontierGood(site.id, site.goods[0].id).reason, "no-good-stored");
});

test("stabilisation cuts wild magic and corruption, and transfigured sites begin shifted", () => {
    const model = setup();
    const magic = siteByFamily(model, "magic-primeval");
    magic.magic = 78;
    magic.corruption = 55;
    magic.aspect = "blighted";
    const result = stabiliseBiomeFrontier(magic.id);
    assert.equal(result.ok, true);
    assert.ok(magic.magic < 78);
    assert.ok(magic.corruption < 55);
    assert.equal(magic.aspect, "natural");
    const transfigured = siteByFamily(model, "magic-transfigured");
    assert.equal(transfigured.aspect, "transfigured");
    assert.ok(transfigured.transfiguredYear > 0);
    assert.equal(__internals.transfigureSite(model, magic, 2), true);
    assert.equal(magic.aspect, "transfigured");
    assert.equal(magic.transfiguredYear, 2);
});

test("a catastrophe damages a site, can erase it, and revival restores three founder cohorts", () => {
    const model = setup();
    const site = siteByFamily(model, "catastrophe-belt");
    const before = site.condition;
    const hit = applyBiomeFrontierCatastrophe(site.id, "coastal-collapse", { year: 8, severity: 0.8 });
    assert.equal(hit.ok, true);
    assert.ok(site.condition < before);
    assert.equal(site.hazards[0].memory, 1);
    assert.equal(site.hazards[0].year, 8);
    let guard = 0;
    while (site.phase !== "vanished" && guard++ < 30) {
        applyBiomeFrontierCatastrophe(site.id, "coastal-collapse", { year: 9 + guard, severity: 1 });
    }
    assert.equal(site.phase, "vanished");
    assert.equal(site.specialists.every(row => row.status === "vanished"), true);
    assert.equal(site.goods.every(good => good.stock === 0), true);
    assert.ok(site.vanishedYear > 0);
    fund();
    state.year = 40;
    const revived = restoreBiomeFrontier(site.id);
    assert.equal(revived.ok, true);
    assert.equal(site.condition, 16);
    assert.equal(site.species.filter(row => row.status === "living").length, 3);
    assert.equal(site.phase, "collapse");
    assert.equal(model.stats.revived, 1);
    assert.equal(site.history.some(row => row.kind === "revive"), true);
});

test("signature work, magical forms, processing, reconstruction and succession recovery are real actions", () => {
    const model = setup();
    const savanna = siteByFamily(model, "savanna-dry-woodland");
    state.year = 1;
    assert.equal(surveyBiomeFrontier(savanna.id).ok, true);
    state.year = 2;
    fund();
    const signature = advanceBiomeFrontierSignature(savanna.id);
    assert.equal(signature.ok, true);
    assert.equal(savanna.identity.signature, 1);
    assert.equal(savanna.identity.relics.length, 1, "the first signature step reads a relic");
    assert.ok(biomeFrontierSite(savanna.id).identity.signature.steps[0].complete);

    state.year = 3;
    fund();
    savanna.magic = 60;
    const rewritten = rewriteBiomeFrontierForm(savanna.id);
    assert.equal(rewritten.ok, true);
    assert.equal(savanna.identity.form, 1);
    assert.equal(savanna.aspect, "transfigured");
    assert.equal(biomeFrontierSite(savanna.id).identity.form.active, true);
    const formPalette = biomeFrontierSite(savanna.id).palette;
    assert.notDeepEqual(formPalette, BIOME_FRONTIER_FAMILIES.find(row => row.id === savanna.family).palette);

    state.year = 4;
    fund();
    assert.equal(revertBiomeFrontierForm(savanna.id).ok, true);
    assert.equal(savanna.identity.form, 0);
    assert.equal(biomeFrontierSite(savanna.id).identity.form, null);

    const identity = BIOME_FRONTIER_IDENTITIES[savanna.family];
    const raw = identity.goods.find(good => !good.crafted);
    const crafted = identity.goods.find(good => good.crafted);
    savanna.identity.goods[raw.id] = 4;
    state.year = 5;
    fund();
    const made = craftBiomeFrontierGood(savanna.id, crafted.id);
    assert.equal(made.ok, true);
    assert.equal(savanna.identity.goods[raw.id], 2, "crafting consumes the raw good");
    assert.equal(savanna.identity.goods[crafted.id], 1);
    assert.equal(craftBiomeFrontierGood(savanna.id, crafted.id).reason, "one-craft-per-site-year");
    const beforeSale = state.resources.gold;
    assert.equal(sellBiomeFrontierIdentityGood(savanna.id, crafted.id).ok, true);
    assert.ok(state.resources.gold > beforeSale);
    assert.equal(savanna.identity.goods[crafted.id], 0);

    const historic = siteByFamily(model, "historic-landform");
    state.year = 6;
    assert.equal(surveyBiomeFrontier(historic.id).ok, true);
    state.year = 7;
    fund();
    const reconstructed = reconstructBiomeFrontierLandscape(historic.id);
    assert.equal(reconstructed.ok, true);
    assert.equal(historic.identity.heritage, 1);
    assert.ok(historic.layers.length >= 2, "reconstruction adds a readable historical layer");
    assert.ok(historic.identity.relics.length >= 1);

    const catastrophe = siteByFamily(model, "catastrophe-belt");
    catastrophe.condition = 80;
    state.year = 8;
    const hit = applyBiomeFrontierCatastrophe(catastrophe.id, null, { year: 8, severity: 0.8 });
    assert.equal(hit.ok, true);
    assert.ok(catastrophe.identity.succession, "a catastrophe leaves a visible successor biome");
    assert.ok(biomeFrontierSite(catastrophe.id).identity.succession.label.length > 3);
    state.year = 9;
    fund();
    const recovered = recoverBiomeFrontierSuccession(catastrophe.id);
    assert.equal(recovered.ok, true);
    assert.equal(catastrophe.identity.succession, null);

    const snapshot = serializeBiomeFrontierState();
    assert.equal(validateBiomeFrontierSnapshot(snapshot), true);
    const savedIdentity = JSON.stringify(biomeFrontierSite(savanna.id).identity);
    resetState();
    restoreBiomeFrontierState(JSON.parse(JSON.stringify(snapshot)));
    assert.equal(JSON.stringify(biomeFrontierSite(savanna.id).identity), savedIdentity, "identity state must survive save/load");
});

test("the annual pass shifts climate analogues, keeps sites bounded and is idempotent", () => {
    const model = setup();
    const climate = siteByFamily(model, "climate-shift");
    climate.climatePressure = 90;
    state.year = 2;
    const annual = updateBiomeFrontiers();
    assert.equal(annual.updated, true);
    assert.ok(climate.climateAnalogIndex >= 1);
    assert.ok(model.stats.climateShifts >= 1);
    assert.equal(updateBiomeFrontiers().updated, false);
    for (const site of model.sites) {
        assert.ok(site.condition >= 0 && site.condition <= 100);
        assert.ok(site.extent >= 0 && site.extent <= 100);
        assert.ok(site.magic >= 0 && site.magic <= 100);
        assert.ok(site.corruption >= 0 && site.corruption <= 100);
        assert.ok(site.history.length <= 12);
        assert.ok(site.goods.length <= 10);
        assert.ok(site.species.length <= 30);
        assert.ok(site.specialists.length <= 15);
        assert.ok(site.hazards.length <= 15);
    }
    assert.ok(model.history.length <= 48);
});

test("field notes unlock from real site work, pay once and stay in the save", () => {
    const model = setup();
    const site = siteByFamily(model, "savanna-dry-woodland");
    const beforeGold = state.resources.gold;
    assert.equal(site.journal.length, 0);
    assert.equal(biomeFrontierSite(site.id).journal.length, 24);
    assert.equal(biomeFrontierSite(site.id).journal.filter(entry => entry.unlocked).length, 0);

    const surveyed = surveyBiomeFrontier(site.id);
    assert.equal(surveyed.ok, true);
    assert.ok(site.journal.includes("fire-calendar"));
    assert.ok(state.resources.gold > beforeGold - 8, "the field note must pay its reward");
    const afterFirst = site.journal.length;
    state.year = 2;
    updateBiomeFrontiers();
    assert.equal(site.journal.length, afterFirst, "a field note must never unlock twice");
    assert.equal(biomeFrontierSummary().stats.discoveries >= 1, true);

    state.year = 3;
    assert.equal(surveyBiomeFrontier(site.id).ok, true);
    assert.ok(site.journal.includes("elephant-corridor"), "the deep survey must unlock its field note");
    const snapshot = serializeBiomeFrontierState();
    assert.equal(validateBiomeFrontierSnapshot(snapshot), true);
    resetState();
    restoreBiomeFrontierState(JSON.parse(JSON.stringify(snapshot)));
    const restored = siteByFamily(state.biomeFrontiers, "savanna-dry-woodland");
    assert.deepEqual(restored.journal, site.journal);
    const invalid = JSON.parse(JSON.stringify(snapshot));
    invalid.sites[0].journal = ["not-a-note"];
    assert.throws(() => validateBiomeFrontierSnapshot(invalid), /field journal/i);
});

test("the field-note ladder opens tier 2 only after tier 1, pays once and survives save/load", () => {
    const model = setup();
    const site = siteByFamily(model, "savanna-dry-woodland");
    assert.deepEqual(biomeFrontierSite(site.id).journalTiers.map(row => row.unlocked), [0, 0, 0, 0, 0, 0]);

    state.year = 1;
    assert.equal(surveyBiomeFrontier(site.id).ok, true);
    state.year = 2;
    assert.equal(surveyBiomeFrontier(site.id).ok, true);
    state.year = 3;
    assert.equal(conserveBiomeFrontier(site.id).ok, true);
    state.year = 4;
    assert.equal(harvestBiomeFrontier(site.id).ok, true);
    let view = biomeFrontierSite(site.id);
    assert.deepEqual(view.journalTiers.map(row => row.unlocked), [4, 0, 0, 0, 0, 0]);
    assert.equal(view.journalTier, 2, "four tier-1 notes open tier 2");
    assert.equal(view.journalTier, 2);
    assert.equal(view.journalTiers[2].unlocked, 0, "tier 3 stays closed while tier 2 is incomplete");

    state.year = 5;
    const goldBefore = state.resources.gold;
    assert.equal(restoreBiomeFrontier(site.id).ok, true);
    assert.equal(state.resources.gold, goldBefore - 12 + 46, "the first tier-2 note pays exactly once");
    view = biomeFrontierSite(site.id);
    assert.equal(view.journalTiers[1].unlocked, 1, "one tier-2 note opens, not a cascade");
    assert.equal(view.journalTiers[2].unlocked, 0);
    const saved = serializeBiomeFrontierState();
    assert.equal(validateBiomeFrontierSnapshot(saved), true);
    resetState();
    restoreBiomeFrontierState(JSON.parse(JSON.stringify(saved)));
    const restored = siteByFamily(state.biomeFrontiers, "savanna-dry-woodland");
    assert.ok(restored.journal.includes("restoration-line"));
    assert.equal(restored.journal.filter(id => id === "restoration-line").length, 1);
    assert.equal(biomeFrontierSite(restored.id).journalTier, 2);
    state.year = 6;
    updateBiomeFrontiers();
    assert.equal(restored.journal.filter(id => id === "restoration-line").length, 1, "save/load must not pay a field note twice");
});

test("rotating commissions open after survey, pay exactly once and rotate each six-year period", () => {
    const model = setup();
    const site = siteByFamily(model, "savanna-dry-woodland");
    assert.equal(site.commission, null);
    state.year = 1;
    assert.equal(surveyBiomeFrontier(site.id).ok, true);
    assert.ok(site.commission, "the first survey must issue a field commission");
    const active = site.commission;
    assert.equal(active.period, 0);
    assert.equal(active.paid, false);
    if (active.goal === "cycleHarvests") {
        site.cycles.seasonal.harvests += active.at;
    } else if (active.goal === "cycleCompletions") {
        site.cycles.long.completions += active.at;
    } else {
        site[active.goal] += active.at;
    }
    state.year = 2;
    updateBiomeFrontiers();
    assert.equal(site.commission.paid, true, "completed commission work must pay");
    assert.equal(site.commissions, 1);
    assert.equal(model.stats.commissions, 1);
    const once = JSON.stringify(site.commission);
    updateBiomeFrontiers();
    assert.equal(JSON.stringify(site.commission), once, "a commission pays once per period");
    const snapshot = serializeBiomeFrontierState();
    assert.equal(validateBiomeFrontierSnapshot(snapshot), true);
    const savedCommission = JSON.parse(JSON.stringify(snapshot));
    resetState();
    restoreBiomeFrontierState(savedCommission);
    const restored = siteByFamily(state.biomeFrontiers, "savanna-dry-woodland");
    assert.equal(restored.commissions, 1);
    assert.equal(restored.commission.paid, true);
    const invalid = JSON.parse(JSON.stringify(snapshot));
    invalid.sites[0].commission.id = "not-a-commission";
    assert.throws(() => validateBiomeFrontierSnapshot(invalid), /unknown frontier commission/i);
    state.year = 7;
    restored.condition = 80;
    updateBiomeFrontiers();
    assert.equal(restored.commission.period, 1, "a new period must issue a new order");
    assert.equal(restored.commission.paid, false);
    assert.equal(restored.commissions, 1, "rotation must not pay the old commission twice");
});

test("field notes and field orders are bounded player actions with real gates and a save-safe completion", () => {
    const model = setup();
    const site = siteByFamily(model, "savanna-dry-woodland");
    assert.equal(Object.keys(site.cycles).length, 6);
    assert.equal(site.identity.fieldwork.notes.length, 0);
    assert.equal(site.identity.fieldwork.orders["sav-fo-1"].stage, 0);

    state.year = 1;
    assert.equal(collectBiomeFrontierNote(site.id, "sav-fn-1").ok, false, "a field note needs its survey gate");
    assert.equal(surveyBiomeFrontier(site.id).ok, true);
    const goldBefore = state.resources.gold;
    const first = collectBiomeFrontierNote(site.id, "sav-fn-1");
    assert.equal(first.ok, true);
    assert.ok(state.resources.gold > goldBefore, "a field note pays its own reward");
    site.deepSurveyed = true;
    assert.equal(collectBiomeFrontierNote(site.id, "sav-fn-2").reason, "One field note per site and year.");
    site.deepSurveyed = false;

    state.year = 2;
    fund();
    assert.equal(surveyBiomeFrontier(site.id).ok, true, "the second survey opens the deep layer");
    assert.equal(collectBiomeFrontierNote(site.id, "sav-fn-2").ok, true);
    state.year = 3;
    fund();
    assert.equal(advanceBiomeFrontierSignature(site.id).ok, true);
    assert.match(collectBiomeFrontierNote(site.id, "sav-fn-3").reason, /Signature level 2/);
    state.year = 4;
    fund();
    assert.equal(advanceBiomeFrontierSignature(site.id).ok, true);
    assert.equal(collectBiomeFrontierNote(site.id, "sav-fn-3").ok, true);
    assert.match(collectBiomeFrontierNote(site.id, "sav-fn-4").reason, /Relic/);
    state.year = 5;
    fund();
    assert.equal(advanceBiomeFrontierSignature(site.id).ok, true);
    assert.equal(collectBiomeFrontierNote(site.id, "sav-fn-4").ok, true);
    assert.match(collectBiomeFrontierNote(site.id, "sav-fn-5").reason, /Signature level 4/);
    state.year = 6;
    fund();
    assert.equal(advanceBiomeFrontierSignature(site.id).ok, true);
    const finalNote = collectBiomeFrontierNote(site.id, "sav-fn-5");
    assert.equal(finalNote.ok, true);
    assert.equal(finalNote.complete, true);
    assert.equal(site.identity.fieldwork.noteComplete, true);

    state.year = 7;
    fund();
    assert.equal(advanceBiomeFrontierOrder(site.id, "sav-fo-1").ok, true);
    assert.equal(advanceBiomeFrontierOrder(site.id, "sav-fo-1").reason, "One order step per site and year.");
    state.year = 8;
    fund();
    assert.equal(advanceBiomeFrontierOrder(site.id, "sav-fo-1").ok, true);
    state.year = 9;
    fund();
    const orderOne = advanceBiomeFrontierOrder(site.id, "sav-fo-1");
    assert.equal(orderOne.ok, true);
    assert.equal(orderOne.complete, true);
    state.year = 10;
    fund();
    assert.equal(advanceBiomeFrontierOrder(site.id, "sav-fo-2").ok, true);
    state.year = 11;
    fund();
    assert.equal(advanceBiomeFrontierOrder(site.id, "sav-fo-2").ok, true);
    state.year = 12;
    fund();
    const orderTwo = advanceBiomeFrontierOrder(site.id, "sav-fo-2");
    assert.equal(orderTwo.ok, true);
    assert.equal(orderTwo.complete, true);

    const view = biomeFrontierSite(site.id);
    assert.equal(view.fieldwork.notesCollected, 5);
    assert.equal(view.fieldwork.ordersComplete, 2);
    assert.equal(view.fieldwork.orderStepsComplete, 6);
    assert.equal(model.stats.fieldNotes, 5);
    assert.equal(model.stats.noteChains, 1);
    assert.equal(model.stats.fieldOrders, 2);
    assert.equal(model.stats.orderSteps, 6);
    assert.equal(biomeFrontierSummary().stats.fieldNoteChains, 1);

    const snapshot = serializeBiomeFrontierState();
    assert.equal(validateBiomeFrontierSnapshot(snapshot), true);
    const savedFieldwork = JSON.stringify(site.identity.fieldwork);
    resetState();
    restoreBiomeFrontierState(JSON.parse(JSON.stringify(snapshot)));
    const restored = siteByFamily(state.biomeFrontiers, "savanna-dry-woodland");
    assert.equal(JSON.stringify(restored.identity.fieldwork), savedFieldwork);
    assert.equal(restored.identity.fieldwork.noteComplete, true);

    const invalidNote = JSON.parse(JSON.stringify(snapshot));
    invalidNote.sites[0].identity.fieldwork.notes = ["sav-fn-1", "sav-fn-1"];
    assert.throws(() => validateBiomeFrontierSnapshot(invalidNote), /field-note chain/i);
    const invalidStage = JSON.parse(JSON.stringify(snapshot));
    invalidStage.sites[0].identity.fieldwork.orders["sav-fo-1"].stage = 99;
    assert.throws(() => validateBiomeFrontierSnapshot(invalidStage), /field-order step/i);
});

test("identity cycles keep their own short and escalating rhythm without inflating core cycle targets", () => {
    const model = setup();
    const site = siteByFamily(model, "savanna-dry-woodland");
    assert.equal(Object.keys(site.cycles).length, 6);
    assert.ok(site.cycles["sav-fc-1"] && site.cycles["sav-fc-2"]);
    const view = biomeFrontierSite(site.id);
    assert.equal(view.cycles.filter(cycle => cycle.identity).length, 2);
    assert.ok(view.cycles.find(cycle => cycle.id === "sav-fc-1").rhythm.includes("SHORT RHYTHM"));
    assert.ok(view.cycles.find(cycle => cycle.id === "sav-fc-2").rhythm.includes("ESCALATION"));
    site.cycles["sav-fc-1"].harvests = 50;
    site.cycles["sav-fc-2"].completions = 50;
    assert.equal(__internals.cycleTotals(site).harvests, 0, "identity cycles must not accelerate core commission targets");
    assert.equal(__internals.cycleTotals(site).completions, 0);
    site.cycles.seasonal.harvests = 2;
    assert.equal(__internals.cycleTotals(site).harvests, 2);
});

test("recurring frontier cycles pay renewable harvests, regenerate the site and touch other systems", () => {
    const model = setup();
    state.morale = 55;
    state.entities.push({ id: "frontier-test-soldier", dead: false, military: { morale: 40 } });
    // A cycle is only legible to the crown after its first survey. Survey all
    // fifteen sites so the annual windows can actually pay and report.
    for (const site of model.sites) {
        state.year = 1;
        assert.equal(surveyBiomeFrontier(site.id).ok, true, site.family + " must be surveyable");
    }
    const beforeGold = state.resources.gold;
    for (let year = 2; year <= 25; year += 1) {
        state.year = year;
        updateBiomeFrontiers();
    }
    const summary = biomeFrontierSummary();
    assert.ok(summary.stats.cycleHarvests > 0, "short cycles must open real harvest windows");
    assert.ok(summary.stats.cycleRegenerations > 0, "cycles must have a regeneration window");
    assert.ok(summary.stats.cycleCompletions > 0, "a full rotation must complete");
    assert.ok(state.resources.gold > beforeGold || state.resources.food > 500, "cycle harvests must pay real resources");
    assert.ok(state.politics.settlements > 0, "long cycles must touch legitimacy and faction politics");
    assert.notEqual(state.morale, 55, "cycle harvests must affect morale");
    assert.ok(state.entities.find(entity => entity.id === "frontier-test-soldier").military.morale > 40, "a long cycle must reach the garrison");
    assert.ok(biomeFrontierSummary().sites.some(site => site.cycleHarvests > 0), "cycle counters must reach the site summary");
});

test("conservation feeds the linked atlas region instead of a parallel map", () => {
    const model = setup();
    const site = model.sites.find(entry => entry.atlasRegionId);
    assert.ok(site);
    const biome = state.biomeAtlas.regions.find(region => region.id === site.atlasRegionId);
    assert.ok(biome);
    const before = biome.vegetation;
    const result = conserveBiomeFrontier(site.id);
    assert.equal(result.ok, true);
    assert.ok(biome.vegetation > before, "a warden's agreement must raise linked vegetation");
});

test("the same seed and actions produce the same 25-year frontier ledger", () => {
    const run = () => {
        setup();
        for (let year = 2; year <= 25; year++) {
            state.year = year;
            updateBiomeFrontiers();
            updateBiomeFrontiers();
        }
        return JSON.stringify(serializeBiomeFrontierState());
    };
    const first = run();
    const second = run();
    assert.equal(first, second);
    assert.equal(state.biomeFrontiers.lastUpdateYear, 25);
});

test("a stored frontier ledger round-trips through JSON with the same sites and stats", () => {
    const model = setup();
    state.year = 2;
    updateBiomeFrontiers();
    const site = model.sites[0];
    fund();
    surveyBiomeFrontier(site.id);
    const snapshot = serializeBiomeFrontierState();
    assert.equal(validateBiomeFrontierSnapshot(snapshot), true);
    const before = JSON.stringify(biomeFrontierSummary().stats);
    resetState();
    restoreBiomeFrontierState(JSON.parse(JSON.stringify(snapshot)));
    const restored = state.biomeFrontiers;
    assert.equal(restored.sites.length, 15);
    assert.equal(JSON.stringify(biomeFrontierSummary().stats), before);
    assert.equal(Object.values(restored).some(value => typeof value === "function"), false);
    assert.throws(() => validateBiomeFrontierSnapshot({ version: 999, seed: 1, sites: [] }), /version/i);
    assert.throws(() => validateBiomeFrontierSnapshot({
        version: 1, seed: 1, sites: [{ family: "savanna-dry-woodland", condition: 101 }],
    }), /condition/i);
    const duplicate = JSON.parse(JSON.stringify(snapshot));
    duplicate.sites[1].family = duplicate.sites[0].family;
    assert.throws(() => validateBiomeFrontierSnapshot(duplicate), /duplicate/i);
});

test("every family completes its full fieldwork chain and both orders through real actions", () => {
    const model = setup();
    const sites = model.sites;
    const dataFor = family => BIOME_FRONTIER_FAMILIES.find(row => row.id === family).fieldwork;
    const noteId = (site, index) => dataFor(site.family).notes[index].id;
    const orderId = (site, index) => dataFor(site.family).orders[index].id;
    const fundAll = () => { Object.assign(state.resources, { gold: 100000, wood: 100000, stone: 100000, food: 100000 }); };
    for (const site of sites) {
        state.year = 1;
        fundAll();
        assert.equal(surveyBiomeFrontier(site.id).ok, true, site.family + " must be surveyable");
        assert.equal(collectBiomeFrontierNote(site.id, noteId(site, 0)).ok, true, site.family + " note 1");
    }
    for (const site of sites) {
        state.year = 2;
        fundAll();
        assert.equal(surveyBiomeFrontier(site.id).ok, true, site.family + " must allow a deep survey");
        assert.equal(collectBiomeFrontierNote(site.id, noteId(site, 1)).ok, true, site.family + " note 2");
    }
    for (const site of sites) {
        state.year = 3;
        fundAll();
        assert.equal(advanceBiomeFrontierSignature(site.id).ok, true, site.family + " signature 1");
    }
    for (const site of sites) {
        state.year = 4;
        fundAll();
        assert.equal(advanceBiomeFrontierSignature(site.id).ok, true, site.family + " signature 2");
        assert.equal(collectBiomeFrontierNote(site.id, noteId(site, 2)).ok, true, site.family + " note 3");
    }
    for (const site of sites) {
        state.year = 5;
        fundAll();
        assert.equal(advanceBiomeFrontierSignature(site.id).ok, true, site.family + " signature 3");
        assert.equal(collectBiomeFrontierNote(site.id, noteId(site, 3)).ok, true, site.family + " note 4");
    }
    for (const site of sites) {
        state.year = 6;
        fundAll();
        assert.equal(advanceBiomeFrontierSignature(site.id).ok, true, site.family + " signature 4");
        assert.equal(collectBiomeFrontierNote(site.id, noteId(site, 4)).ok, true, site.family + " note 5");
        assert.equal(site.identity.fieldwork.noteComplete, true, site.family + " chain complete");
    }
    for (const site of sites) {
        state.year = 7;
        fundAll();
        assert.equal(advanceBiomeFrontierOrder(site.id, orderId(site, 0)).ok, true, site.family + " order 1 step 1");
    }
    for (const site of sites) {
        state.year = 8;
        fundAll();
        assert.equal(advanceBiomeFrontierOrder(site.id, orderId(site, 0)).ok, true, site.family + " order 1 step 2");
    }
    for (const site of sites) {
        state.year = 9;
        fundAll();
        assert.equal(advanceBiomeFrontierOrder(site.id, orderId(site, 0)).ok, true, site.family + " order 1 step 3");
    }
    for (const site of sites) {
        state.year = 10;
        fundAll();
        assert.equal(advanceBiomeFrontierOrder(site.id, orderId(site, 1)).ok, true, site.family + " order 2 step 1");
    }
    for (const site of sites) {
        state.year = 11;
        fundAll();
        assert.equal(advanceBiomeFrontierOrder(site.id, orderId(site, 1)).ok, true, site.family + " order 2 step 2");
    }
    for (const site of sites) {
        state.year = 12;
        fundAll();
        assert.equal(advanceBiomeFrontierOrder(site.id, orderId(site, 1)).ok, true, site.family + " order 2 step 3");
        assert.equal(site.identity.fieldwork.orders[orderId(site, 1)].stage, 3, site.family + " order 2 complete");
    }
    assert.equal(model.stats.fieldNotes, 75);
    assert.equal(model.stats.noteChains, 15);
    assert.equal(model.stats.fieldOrders, 30);
    assert.equal(model.stats.orderSteps, 90);
});

test("an old frontier save receives fieldwork and identity cycles through normalization", () => {
    const model = setup();
    const site = siteByFamily(model, "savanna-dry-woodland");
    state.year = 2;
    updateBiomeFrontiers();
    const snapshot = serializeBiomeFrontierState();
    delete snapshot.sites[0].identity.fieldwork;
    delete snapshot.sites[0].cycles["sav-fc-1"];
    delete snapshot.sites[0].cycles["sav-fc-2"];
    delete snapshot.stats.fieldNotes;
    delete snapshot.stats.noteChains;
    delete snapshot.stats.fieldOrders;
    delete snapshot.stats.orderSteps;
    assert.equal(validateBiomeFrontierSnapshot(snapshot), true);
    resetState();
    restoreBiomeFrontierState(JSON.parse(JSON.stringify(snapshot)));
    const restored = siteByFamily(state.biomeFrontiers, "savanna-dry-woodland");
    assert.deepEqual(restored.identity.fieldwork.notes, []);
    assert.equal(Object.keys(restored.identity.fieldwork.orders).length, 2);
    assert.equal(Object.keys(restored.cycles).length, 6);
    assert.ok(restored.cycles["sav-fc-1"] && restored.cycles["sav-fc-2"]);
    assert.equal(state.biomeFrontiers.stats.fieldNotes, 0);
    assert.equal(state.biomeFrontiers.stats.orderSteps, 0);
});

test("a 300-year soak keeps every frontier archive bounded", { timeout: 120000 }, () => {
    const model = setup();
    for (let year = 2; year <= 300; year++) {
        state.year = year;
        const result = updateBiomeFrontiers();
        assert.equal(result.updated, true);
        assert.equal(model.sites.length, 15);
        for (const site of model.sites) {
            assert.ok(site.condition >= 0 && site.condition <= 100);
            assert.ok(site.extent >= 0 && site.extent <= 100);
            assert.ok(site.magic >= 0 && site.magic <= 100);
            assert.ok(site.corruption >= 0 && site.corruption <= 100);
            assert.ok(site.species.length <= 30);
            assert.ok(site.specialists.length <= 15);
            assert.ok(site.hazards.length <= 15);
            assert.ok(site.goods.length <= 10);
            assert.ok(site.goods.every(good => good.stock <= 999));
            assert.ok(site.history.length <= 12);
            assert.ok(site.journal.length <= 24);
            assert.ok(site.climateAnalogIndex >= 0);
            const family = BIOME_FRONTIER_FAMILIES.find(row => row.id === site.family);
            assert.ok(site.climateAnalogIndex < family.climateAnalog.length);
            assert.ok(site.layers.length <= family.relics.length);
        }
        assert.ok(model.history.length <= 48);
    }
    assert.ok(model.stats.catastrophes + model.stats.magicEvents > 0, "300 years must produce real events");
    assert.ok(model.sites.some(site => site.phase !== "vanished"), "the catalogue must not end wholly erased");
});

test("action availability explains every lock instead of hiding it", () => {
    const model = setup();
    const site = model.sites[0];
    const actions = biomeFrontierActionAvailability(site, model);
    assert.equal(actions.length >= 1, true);
    for (const action of actions) {
        assert.ok(action.label);
        assert.ok(action.cost);
        if (!action.enabled) assert.ok(action.reason.length > 8, action.id + " needs a reason");
    }
    state.resources.gold = 0;
    const poor = biomeFrontierActionAvailability(site, model);
    assert.equal(poor.find(action => action.id === "survey").enabled, false);
    assert.match(poor.find(action => action.id === "survey").reason, /gold/i);
});
