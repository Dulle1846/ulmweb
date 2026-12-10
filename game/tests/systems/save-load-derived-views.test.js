// Focused round-trip proof for the additive save fields and the derived views
// that live outside live state. This uses the same create/prepare/restore path
// as a local load or realm import, but a small deterministic realm instead of
// a simulation campaign.
import test from "node:test";
import assert from "node:assert/strict";
import { state, resetState } from "../../js/core/state.js";
import { TYPE } from "../../js/core/types.js";
import { spawnEntity } from "../../js/world/entities.js";
import { generateResourceGeography } from "../../js/systems/resource-geography.js";
import { createSaveSnapshot, prepareSaveSnapshot, restoreSaveSnapshot } from "../../js/core/save-runtime.js";
import { SAVE_SCHEMA_VERSION } from "../../js/core/save-validation.js";
import { createIdentityState } from "../../js/systems/identity.js";
import { createLegacyState } from "../../js/systems/legacy.js";
import { createMilitaryState } from "../../js/systems/military.js";
import { createNobilityState } from "../../js/systems/nobility.js";
import { createResearchState } from "../../js/systems/research.js";
import { createEndeavoursState } from "../../js/systems/endeavours.js";
import { createCrownSupplyState } from "../../js/systems/crown-supply.js";
import { createEspionageState } from "../../js/systems/espionage.js";
import { createFaithState } from "../../js/systems/faith.js";
import { createJusticeState } from "../../js/systems/justice.js";
import { createCourtState } from "../../js/systems/court.js";
import { createDiplomacyState } from "../../js/systems/diplomacy.js";
import { createMarketState } from "../../js/systems/market.js";
import { createRealmCycleState } from "../../js/systems/realm-cycle.js";
import {
    createCampaignState, createContractState,
    normalizeCampaignState, normalizeContractState
} from "../../js/systems/feudal-campaigns.js";
import { invalidateDerivedViewsForLoadedRealm, derivedViewCacheStats } from "../../js/core/derived-views.js";
import {
    clearForestModelCaches, resetForestModelTelemetry,
    forestModelCacheStats, forestModelTelemetrySnapshot, precomputeForestChunk
} from "../../js/world/forest-model.js";
import { hasOverlandRoute } from "../../js/systems/logistics.js";
import { getForestHabitatAt, getForestMovementFactorAt, getJungleTacticsAt, getMountainTacticsAt, getVolcanoTacticsAt } from "../../js/systems/resource-geography.js";
import { forestReferenceScene } from "../../js/systems/forest-presentation.js";
import { stepTransitionSurvey } from "../../js/presentation/expeditions-panel.js";
import { getHouseholdWellbeing } from "../../js/systems/agency.js";

const SEED = 20261127;
const WORLD_SIZE = 128;

function makeCanvas() {
    return {
        width: 0,
        height: 0,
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

function withCanvasStub(callback) {
    const previousDocument = globalThis.document;
    globalThis.document = { createElement: () => makeCanvas() };
    try {
        return callback();
    } finally {
        globalThis.document = previousDocument;
    }
}

function setupRealm() {
    resetState();
    state.hasStarted = true;
    state.activeProfileId = "derived-views-test";
    state.playerName = "Realm Keeper";
    state.worldSeed = SEED;
    state.worldOptions = {
        size: "compact", shape: "continent", climate: "temperate",
        landmass: 60, ruggedness: 50, forests: 50, water: 30,
        fertility: 55, resources: 50, mountains: 50, rivers: 50,
        lakes: 50, coastline: 50, snow: 50, wetlands: 50, aridity: 50
    };
    state.worldW = WORLD_SIZE;
    state.worldH = WORLD_SIZE;
    state.worldSizeId = "compact";
    state.seaLevel = 0.33;
    state.terrainResolution = 1;
    state.terrainPixW = WORLD_SIZE;
    state.terrainPixH = WORLD_SIZE;
    state.heightMap = new Float32Array(WORLD_SIZE * WORLD_SIZE).fill(0.62);
    state.moistureMap = new Float32Array(WORLD_SIZE * WORLD_SIZE).fill(0.45);
    state.temperatureMap = new Float32Array(WORLD_SIZE * WORLD_SIZE).fill(0.55);
    state.explored = Array.from({ length: WORLD_SIZE }, () => Array(WORLD_SIZE).fill(false));
    state.explored[60][60] = true;
    generateResourceGeography(SEED);
    state.identity = createIdentityState({
        kingdomName: "Derived Realm", dynastyName: "Royal House", foundedYear: 1
    });
    state.kingdomName = state.identity.kingdomName;
    state.royal.dynastyName = state.identity.dynastyName;
    state.legacy = createLegacyState({ foundedYear: 1 });
    state.research = createResearchState();
    state.endeavours = createEndeavoursState();
    state.crownSupply = createCrownSupplyState();
    state.espionage = createEspionageState();
    state.faith = createFaithState();
    state.justice = createJusticeState();
    state.court = createCourtState();
    state.diplomacy = createDiplomacyState();
    state.market = createMarketState();
    state.realmCycle = createRealmCycleState();
    state.military = createMilitaryState();
    state.nobility = createNobilityState();
    const keep = spawnEntity(60, 60, TYPE.KEEP);
    const sawmill = spawnEntity(62, 60, TYPE.SAWMILL);
    const villager = spawnEntity(61, 62, TYPE.VILLAGER);
    return { keep, sawmill, villager };
}

function roundtrip(saved) {
    const prepared = prepareSaveSnapshot(JSON.parse(JSON.stringify(saved)));
    resetState();
    state.activeProfileId = "derived-views-test";
    state.playerName = saved.playerName;
    state.hasStarted = true;
    state.isPaused = false;
    withCanvasStub(() => restoreSaveSnapshot(prepared));
    return prepared;
}

function sampleCampaigns() {
    return normalizeCampaignState({
        active: [{
            id: "campaign-watch-1", aim: "watch", theatre: "north-march",
            theatreName: "Northern March", stage: "committed",
            openedYear: 2, committedYear: 2, progress: 37.5,
            power: 8, supply: 7, risk: 12
        }],
        aimsOpened: 1, commitments: 1
    });
}

function sampleContracts() {
    return normalizeContractState({
        active: [{
            id: "contract-watch-1", campaignId: "campaign-watch-1", aim: "watch",
            theatre: "north-march", stage: "committed", signedYear: 2,
            supply: 7, risk: 12, result: null, summary: "Hold the northern march."
        }],
        signed: 1
    });
}

test("optional forest-industry and ageing entity fields survive the real save pipeline", () => {
    const { sawmill, villager } = setupRealm();
    sawmill.sawProfile = "precision-saw";
    sawmill.forestMode = "coppice-rotation";
    sawmill.forestBatches = 12345;
    sawmill.lastAgedYear = 6;
    villager.lastAgedYear = 5;

    const saved = JSON.parse(JSON.stringify(createSaveSnapshot()));
    const savedSawmill = saved.entities.find(entity => entity.id === sawmill.id);
    const savedVillager = saved.entities.find(entity => entity.id === villager.id);
    assert.equal(savedSawmill.sawProfile, "precision-saw");
    assert.equal(savedSawmill.forestMode, "coppice-rotation");
    assert.equal(savedSawmill.forestBatches, 12345);
    assert.equal(savedSawmill.lastAgedYear, 6);
    assert.equal(savedVillager.lastAgedYear, 5);

    roundtrip(saved);
    const restored = JSON.parse(JSON.stringify(createSaveSnapshot()));
    const restoredSawmill = restored.entities.find(entity => entity.id === sawmill.id);
    const restoredVillager = restored.entities.find(entity => entity.id === villager.id);
    assert.equal(restoredSawmill.sawProfile, savedSawmill.sawProfile);
    assert.equal(restoredSawmill.forestMode, savedSawmill.forestMode);
    assert.equal(restoredSawmill.forestBatches, savedSawmill.forestBatches);
    assert.equal(restoredSawmill.lastAgedYear, savedSawmill.lastAgedYear);
    assert.equal(restoredVillager.lastAgedYear, savedVillager.lastAgedYear);
});

test("household wellbeing survives the real save pipeline", () => {
    setupRealm();
    state.economy.householdWellbeing = {
        score: 73,
        sample: 4,
        needs: { food: 80, rest: 67, safety: 75, belonging: 70, purpose: 73 },
        lowest: { key: "rest", value: 67 },
        worst: { key: "food", value: 14 },
        crisis: 1,
        survivalCrisis: 1,
        survivalWorst: 14,
        year: 3
    };
    const saved = JSON.parse(JSON.stringify(createSaveSnapshot()));
    assert.deepEqual(saved.economy.householdWellbeing, state.economy.householdWellbeing);

    roundtrip(saved);
    const restored = getHouseholdWellbeing();
    assert.equal(restored.score, 73);
    assert.equal(restored.sample, 4);
    assert.equal(restored.crisis, 1);
    assert.equal(restored.survivalCrisis, 1);
    assert.equal(restored.survivalWorst, 14);
    assert.equal(restored.year, 3);
});

test("nested campaign and contract DTOs survive the same real save path", () => {
    setupRealm();
    state.military.campaigns = sampleCampaigns();
    state.nobility.contracts = sampleContracts();

    const saved = JSON.parse(JSON.stringify(createSaveSnapshot()));
    assert.equal(saved.military.campaigns.active.length, 1);
    assert.equal(saved.military.campaigns.active[0].id, "campaign-watch-1");
    assert.equal(saved.military.campaigns.commitments, 1);
    assert.equal(saved.nobility.contracts.active.length, 1);
    assert.equal(saved.nobility.contracts.active[0].campaignId, "campaign-watch-1");
    assert.equal(saved.nobility.contracts.signed, 1);

    roundtrip(saved);
    const restored = JSON.parse(JSON.stringify(createSaveSnapshot()));
    assert.deepEqual(restored.military.campaigns, saved.military.campaigns);
    assert.deepEqual(restored.nobility.contracts, saved.nobility.contracts);
});

test("a synthetic legacy snapshot gains bounded additive defaults without a schema bump", () => {
    assert.equal(SAVE_SCHEMA_VERSION, 17, "schema 17 adds compact frontier chunks to the schema-16 tide");
    const { sawmill } = setupRealm();
    sawmill.sawProfile = "old-saw";
    sawmill.forestMode = "old-mode";
    sawmill.forestBatches = 999;
    sawmill.lastAgedYear = 9;
    state.military.campaigns = sampleCampaigns();
    state.nobility.contracts = sampleContracts();

    const legacy = JSON.parse(JSON.stringify(createSaveSnapshot()));
    legacy.saveSchemaVersion = SAVE_SCHEMA_VERSION - 1;
    for (const entity of legacy.entities) {
        delete entity.sawProfile;
        delete entity.forestMode;
        delete entity.forestBatches;
        delete entity.lastAgedYear;
    }
    delete legacy.military.campaigns;
    delete legacy.nobility.contracts;

    const prepared = prepareSaveSnapshot(legacy);
    assert.equal(prepared.saveSchemaVersion, SAVE_SCHEMA_VERSION);
    roundtrip(legacy);

    const restoredSawmill = state.entities.find(entity => entity.id === sawmill.id);
    assert.equal(restoredSawmill.sawProfile, null);
    assert.equal(restoredSawmill.forestMode, null);
    assert.equal(restoredSawmill.forestBatches, 0);
    assert.equal(restoredSawmill.lastAgedYear, legacy.year);
    assert.deepEqual(state.military.campaigns, createCampaignState());
    assert.deepEqual(state.nobility.contracts, createContractState());

    const restoredSnapshot = JSON.parse(JSON.stringify(createSaveSnapshot()));
    assert.equal(restoredSnapshot.saveSchemaVersion, SAVE_SCHEMA_VERSION);
    const savedSawmill = restoredSnapshot.entities.find(entity => entity.id === sawmill.id);
    assert.equal("sawProfile" in savedSawmill, false);
    assert.equal("forestMode" in savedSawmill, false);
    assert.equal("forestBatches" in savedSawmill, false);
    assert.equal(savedSawmill.lastAgedYear, legacy.year);
    assert.deepEqual(restoredSnapshot.military.campaigns, createCampaignState());
    assert.deepEqual(restoredSnapshot.nobility.contracts, createContractState());
});

test("post-load derived-view invalidation is idempotent and never mutates saved data", () => {
    setupRealm();
    const saved = JSON.parse(JSON.stringify(createSaveSnapshot()));
    const fingerprint = JSON.stringify(saved);
    const terrain = state.heightMap;
    const geography = state.resourceGeography;

    clearForestModelCaches();
    resetForestModelTelemetry();
    precomputeForestChunk({ chunkX: 0, chunkY: 0, seed: 7, climate: "temperate", day: 0 });
    const populated = forestModelTelemetrySnapshot();
    assert.ok(populated.chunksBuilt > 0, "the fixture must build a telemetry sample");
    assert.ok(populated.samples.length > 0, "the fixture must record a telemetry sample");
    assert.ok(forestModelCacheStats().chunks > 0, "the fixture must populate the chunk cache");

    invalidateDerivedViewsForLoadedRealm();
    const once = {
        telemetry: forestModelTelemetrySnapshot(),
        caches: forestModelCacheStats()
    };
    invalidateDerivedViewsForLoadedRealm();
    const twice = {
        telemetry: forestModelTelemetrySnapshot(),
        caches: forestModelCacheStats()
    };

    assert.deepEqual(twice, once, "repeating the reset must not change any stats");
    assert.equal(JSON.stringify(saved), fingerprint, "the reset must not touch persisted data");
    assert.equal(state.heightMap, terrain, "initWorld owns terrain; the reset must not discard it");
    assert.equal(state.resourceGeography, geography, "the reset must not discard restored geography");
    assert.equal(once.telemetry.chunksBuilt, 0);
    assert.equal(once.telemetry.cacheHits, 0);
    assert.equal(once.telemetry.cacheMisses, 0);
    assert.equal(once.telemetry.lastMs, 0);
    assert.equal(once.telemetry.maxMs, 0);
    assert.equal(once.telemetry.typesSeen, 0);
    assert.deepEqual([...once.telemetry.samples], []);
    for (const key of ["distributions", "limits", "speciesPools", "chunks"]) {
        assert.equal(once.caches[key], 0, key + " cache must be empty after a load");
    }
});

function assertEveryCacheEmpty(stats, path = "derived") {
    for (const [key, value] of Object.entries(stats)) {
        if (value && typeof value === "object") assertEveryCacheEmpty(value, path + "." + key);
        else assert.equal(value, 0, path + "." + key + " must be empty after a load");
    }
}

test("the post-load reset drops every bounded derived cache", () => {
    const { keep, sawmill } = setupRealm();
    state.canvas = makeCanvas();
    state.resourceGeography.forestStock[0] = 1;
    state.resourceGeography.forestCapacity[0] = 1;

    hasOverlandRoute(keep, sawmill);
    getForestHabitatAt(62, 60);
    getForestMovementFactorAt(62, 60);
    for (const sample of [getJungleTacticsAt, getMountainTacticsAt, getVolcanoTacticsAt]) {
        try { sample(62, 60); } catch { /* some climates decline a tactics sample */ }
    }
    forestReferenceScene();
    stepTransitionSurvey(1);

    const before = derivedViewCacheStats();
    assert.ok(before.routes.routes > 0, "the fixture must populate an overland route");
    assert.ok(before.forestMovement.habitat > 0, "the fixture must populate a habitat entry");
    assert.ok(before.expeditionSurvey.tiles > 0, "the fixture must populate an Explore survey");

    invalidateDerivedViewsForLoadedRealm();
    invalidateDerivedViewsForLoadedRealm();
    assertEveryCacheEmpty(derivedViewCacheStats());
});
