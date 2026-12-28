// DOM-free realm snapshot and restore pipeline.
//
// The browser save/load path and the long-run audit both use these functions.
// Keeping the serializers and restore order here means a headless round-trip
// exercises the same schema migration, validation and domain normalizers as a
// real local save instead of a test-only copy.
import { state } from "./state.js";
import { TYPE } from "./types.js";
import { WORLD_W } from "./config.js";
import { serializeFrontierState, restoreFrontierState } from "../world/frontier.js";
import { serializeExplorationState, restoreExplorationState } from "../systems/exploration.js";
import { buildWorldEnvelopeSteps } from "../world/world-envelope.js";
import { getRandomStreamSnapshot, restoreRandomStreams } from "./random.js";
import { compactCraftedItemsForSave, normalizeCraftedItems } from "../systems/item-lexicon.js";
import { normalizeAiChronicleState, serializeAiChronicleState } from "./ai-chronicle-state.js";
import { normalizeEventTimelineState, serializeEventTimelineState } from "./event-timeline.js";
import { normalizeLayout, serializeLayout } from "../presentation/building-layout.js";
import { restoreRoads, serializeRoads } from "../systems/roads.js";
import { isHousingType } from "../systems/city-config.js";
import { restoreSettlementOwners, serializeSettlementOwners } from "../systems/settlement-owners.js";
import { restoreResourceGeography, serializeResourceGeography } from "../systems/resource-geography.js";
import { restoreRegionalState, serializeRegionalState } from "../systems/regional-simulation.js";
import { clearChunkRouteCache } from "../simulation/chunk-navigation.js";
import { clearRoadNetworkCache } from "../systems/road-network.js";
import { restoreForestFauna, serializeForestFauna } from "../systems/forest-fauna.js";
import { restoreGoblinTide, serializeGoblinTide } from "../systems/goblin-tide.js";
import { restoreForestGathering, serializeForestGathering } from "../systems/forest-gathering.js";
import { restoreForestSuccession, serializeForestSuccession } from "../systems/forest-succession.js";
import { restoreTreeVegetation, serializeTreeVegetation } from "../systems/tree-vegetation.js";
import { restoreGeology, serializeGeology } from "../systems/geology.js";
import { restoreWater, serializeWater } from "../systems/water.js";
import { restoreSwampWorks, serializeSwampWorks } from "../world/swamp-works.js";
import { restoreMountainWorks, serializeMountainWorks } from "../world/mountain-works.js";
import { restoreVolcanoWorks, serializeVolcanoWorks } from "../world/volcano-works.js";
import { restoreCoastWorks, serializeCoastWorks } from "../world/coast-works.js";
import { initializeCityForRealm, rebuildLogisticsReservations, restoreCity, serializeCity } from "../systems/logistics.js";
import {
    initializePopulationRegister, normalizePopulationState, serializePopulationState,
    synchronizePopulationRegister
} from "../systems/population-register.js";
import { normalizeHouseholdAssignments } from "../systems/population.js";
import { initializeSettlementForRealm } from "../systems/settlement.js";
import { createFaithState, normalizeFaithState } from "../systems/faith.js";
import { createJusticeState, normalizeJusticeState } from "../systems/justice.js";
import { createCourtState, normalizeCourtState } from "../systems/court.js";
import { createNobilityState, normalizeNobilityState } from "../systems/nobility.js";
import { createDiplomacyState, normalizeDiplomacySnapshot } from "../systems/diplomacy.js";
import { createCrownSupplyState, normalizeCrownSupplyState } from "../systems/crown-supply.js";
import { createMarketState } from "../systems/market.js";
import { createRealmCycleState, normalizeRealmCycleState } from "../systems/realm-cycle.js";
import { normalizeDisasterRecoveryState } from "../systems/disaster-recovery.js";
import { restoreEconomyCycleState } from "../systems/economy-cycle.js";
import { normalizeIdentity } from "../systems/identity.js";
import { normalizeResearchState } from "../systems/research.js";
import { normalizeLegacyState } from "../systems/legacy.js";
import { normalizeEndeavoursState } from "../systems/endeavours.js";
import { normalizeHealthState } from "../systems/health.js";
import { normalizeMilitaryState } from "../systems/military.js";
import { createCampaignState, createContractState, normalizeCampaignState, normalizeContractState } from "../systems/feudal-campaigns.js";
import { createEspionageState, normalizeEspionageState } from "../systems/espionage.js";
import { normalizeAmbitions } from "../systems/ambitions.js";
import { normalizePoliticalState } from "../systems/politics.js";
import { normalizeGovernment } from "../systems/government.js";
import { normalizeCouncilState } from "../systems/council-laws.js";
import { normalizeRoyalState } from "../systems/royal-dynasty.js";
import { restoreWinterState, serializeWinterState } from "../world/winter-economy.js";
import { normalizeEndlessState } from "../systems/endless.js";
import { normalizeScenarioState } from "../systems/scenario.js";
import { normalizeWorldMapSnapshot } from "../systems/world-map.js";
import { restoreSpecialBiomeState, serializeSpecialBiomeState } from "../systems/special-biome-state.js";
import { restoreEnvironmentalHazardState, serializeEnvironmentalHazardState } from "../systems/environmental-hazards.js";
import { restoreBiomeAtlasState, serializeBiomeAtlasState } from "../systems/biome-resource-state.js";
import { restoreForestLegacyState, serializeForestLegacyState } from "../systems/forest-legacy.js";
import { restoreBiomeFrontierState, serializeBiomeFrontierState } from "../systems/biome-frontiers.js";
import { materializeAvailableCards, restoreHand } from "../systems/cards.js";
import { resolveSavedTerrainVersion } from "../world/terrain-model.js";
import { initWorld, skipNextForestSuccessionForRestore } from "../world/world.js";
import { canSpawnEntity, spawnEntity } from "../world/entities.js";
import { ensurePersonProfile, MAX_PERSON_ARCHIVE, normalizePersonMemorial } from "../systems/people.js";
import { normalizeFamilyLinks } from "../systems/families.js";
import { normalizeRoomFurniture } from "../systems/furniture.js";
import { migrateSaveSnapshot } from "./save-migrations.js";
import { SAVE_SCHEMA_VERSION, normalizeSaveSnapshot, validateSaveSnapshot } from "./save-validation.js";
import { finishAnnualMaintenanceForSave } from "../simulation/simulation.js";

// One-shot fuel-backfill ownership is transient simulation state, but it must
// survive a reload: otherwise the sick worker's guard and the temporary
// replacement disappear, allowing a second replacement to consume the seat.
// Only the guard on the absent worker and the lease on the replacement are
// authoritative; keeping any more would duplicate derived ownership. Only emit
// keys that are actually set so ordinary entities keep byte-identical
// snapshots and older saves without these fields keep loading unchanged.
const FUEL_BACKFILL_FIELDS = Object.freeze([
    "fuelBackfillGuardUntil",
    "fuelBackfillUntil"
]);

function pickFuelBackfillFields(source) {
    const fields = {};
    for (const key of FUEL_BACKFILL_FIELDS) {
        if (source?.[key] !== undefined) fields[key] = source[key];
    }
    return fields;
}

// Feudal campaigns live inside the existing military and nobility DTOs. The
// nested fields are optional: legacy saves simply receive bounded empty rows,
// and modern saves keep the same bounded campaign/contract records without a
// schema bump. Normalising here also caps hand-edited saves before validation.
function serializeCampaignDto(value) {
    const source = value && typeof value === "object" && !Array.isArray(value) ? value : {};
    return {
        ...JSON.parse(JSON.stringify(source)),
        campaigns: normalizeCampaignState(source.campaigns || createCampaignState())
    };
}

// Item maps on buildings and warehouses are dense: every good key is present,
// even when it holds nothing, and 99 percent of those entries are zero. Dropping
// the zero entries at save time costs no information, because every reader asks
// for a good with optional chaining and a zero fallback.
function stripZeroCounts(value) {
    if (!value || typeof value !== "object" || Array.isArray(value)) return value;
    const out = {};
    for (const [key, entry] of Object.entries(value)) {
        if (entry === 0) continue;
        out[key] = entry && typeof entry === "object" ? stripZeroCounts(entry) : entry;
    }
    return out;
}

// A map that held nothing but zero counts strips to an empty object. Write it as
// null so a warehouse with no stock costs one word instead of two braces, and so
// two saves of the same realm agree on the shape of an idle store.
function compactItemMap(value) {
    if (!value) return null;
    const stripped = stripZeroCounts(value);
    return stripped && Object.keys(stripped).length ? stripped : null;
}

function serializeContractDto(value) {
    const source = value && typeof value === "object" && !Array.isArray(value) ? value : {};
    return {
        ...JSON.parse(JSON.stringify(source)),
        contracts: normalizeContractState(source.contracts || createContractState())
    };
}

function restoreCampaignDto(value) {
    const source = value && typeof value === "object" && !Array.isArray(value) ? value : {};
    const military = normalizeMilitaryState(source);
    military.campaigns = normalizeCampaignState(source.campaigns);
    return military;
}

function restoreContractDto(value) {
    const source = value && typeof value === "object" && !Array.isArray(value) ? value : {};
    const nobility = normalizeNobilityState(source);
    nobility.contracts = normalizeContractState(source.contracts);
    return nobility;
}

function serializeEntity(entity, indexByEntity) {
    return {
        id: entity.id || null,
        personId: entity.personId || null,
        person: entity.person ? JSON.parse(JSON.stringify(entity.person)) : null,
        x: entity.x,
        y: entity.y,
        type: entity.type,
        hp: entity.hp,
        maxHp: entity.maxHp,
        dead: entity.dead,
        age: entity.age,
        rotation: entity.rotation || 0,
        footprintScale: entity.footprintScale || 1,
        ...(entity.materialized ? {
            materialized: true,
            materializedRole: String(entity.materializedRole || "").slice(0, 24),
            materializedChunk: String(entity.materializedChunk || "").slice(0, 24),
            materializedPolity: String(entity.materializedPolity || "").slice(0, 24),
        } : {}),
        interior: entity.interior ? { ...entity.interior } : null,
        roomFurniture: entity.roomFurniture && typeof entity.roomFurniture === "object"
            ? JSON.parse(JSON.stringify(entity.roomFurniture)) : null,
        layout: entity.layout ? serializeLayout(entity.type, entity.layout, 1, 1) : null,
        construction: entity.construction ? JSON.parse(JSON.stringify(entity.construction)) : null,
        inventory: compactItemMap(entity.inventory),
        warehouse: compactItemMap(entity.warehouse),
        field: entity.field ? { ...entity.field } : null,
        pannage: entity.pannage && typeof entity.pannage === "object" ? JSON.parse(JSON.stringify(entity.pannage)) : null,
        // Forest-industry choices belong to the individual works. Keeping them
        // on the entity means an old save gains defaults while a new save keeps
        // each sawmill and workshop exactly as the player left it.
        ...(entity.sawProfile ? { sawProfile: String(entity.sawProfile).slice(0, 24) } : {}),
        ...(entity.forestMode ? { forestMode: String(entity.forestMode).slice(0, 32) } : {}),
        ...(Number(entity.forestBatches) > 0 ? { forestBatches: Math.min(100000000, Math.floor(Number(entity.forestBatches))) } : {}),
        anim: entity.anim,
        facing: entity.facing,
        visualState: entity.visualState,
        anchor: entity.anchor,
        home: entity.home,
        illnessUntilTick: entity.illnessUntilTick,
        illnessStartedTick: entity.illnessStartedTick,
        illnessSeverity: entity.illnessSeverity,
        immunity: entity.immunity,
        isHealer: Boolean(entity.isHealer),
        healthRole: entity.healthRole || null,
        military: entity.military && typeof entity.military === "object" ? JSON.parse(JSON.stringify(entity.military)) : null,
        targetX: entity.targetX,
        targetY: entity.targetY,
        velocityX: entity.velocityX,
        velocityY: entity.velocityY,
        routinePhase: entity.routinePhase,
        routineTimer: entity.routineTimer,
        movePause: entity.movePause,
        job: entity.job,
        jobRefreshTimer: entity.jobRefreshTimer,
        workplaceIndex: entity.workplace ? indexByEntity.get(entity.workplace) ?? null : null,
        isKing: entity.isKing,
        isRoyalFamily: Boolean(entity.isRoyalFamily),
        isRoyalCreature: Boolean(entity.isRoyalCreature),
        isDragon: Boolean(entity.isDragon),
        creature: entity.creature ? JSON.parse(JSON.stringify(entity.creature)) : null,
        moraleMod: entity.moraleMod,
        winterHardiness: entity.winterHardiness,
        winterUpgrade: entity.winterUpgrade,
        winterKit: entity.winterKit,
        winterKitTier: entity.winterKitTier,
        snowDamagedYear: entity.snowDamagedYear,
        floodedYear: entity.floodedYear,
        tint: entity.tint,
        householdId: entity.householdId || null,
        civicOrigin: entity.civicOrigin || null,
        lastAgedYear: entity.lastAgedYear ?? null,
        ...pickFuelBackfillFields(entity)
    };
}

function* createSaveSnapshotSteps() {
    // A save can arrive during the few frames of annual maintenance. Complete
    // that tick first so the snapshot never contains a half-applied year.
    finishAnnualMaintenanceForSave();
    // The civic register is derived from the authoritative entities only once
    // per year. A soldier recruited after that census would otherwise be saved
    // as a civilian and reclassified on load, breaking an exact round-trip.
    state.population = synchronizePopulationRegister(state.population, { preserveCivicScores: true });
    // Reservations are derived from the active job list and physical stock.
    // Canonicalize them before writing the snapshot so the restore pass, which
    // rebuilds the same derived values, reproduces the exact saved state.
    rebuildLogisticsReservations();
    const indexes = new Map(state.entities.map((entity, index) => [entity, index]));
    const body = {};
    body.playerName = state.playerName;
    yield "playerName";
    body.kingdomName = state.kingdomName;
    yield "kingdomName";
    body.worldSeed = state.worldSeed;
    yield "worldSeed";
    body.worldOptions = { ...state.worldOptions };
    yield "worldOptions";
    body.terrainVersion = state.terrainVersion || 1;
    yield "terrainVersion";
    body.randomStreams = getRandomStreamSnapshot();
    yield "randomStreams";
    body.nextEntityId = state.nextEntityId;
    yield "nextEntityId";
    body.saveSchemaVersion = SAVE_SCHEMA_VERSION;
    yield "saveSchemaVersion";
    body.nextCardDrawTick = state.nextCardDrawTick;
    yield "nextCardDrawTick";
    body.nextIssueAtTick = state.nextIssueAtTick;
    yield "nextIssueAtTick";
    body.issueSequence = state.issueSequence;
    yield "issueSequence";
    body.hiddenRealm = JSON.parse(JSON.stringify(state.hiddenRealm || {}));
    yield "hiddenRealm";
    body.health = JSON.parse(JSON.stringify(state.health || {}));
    yield "health";
    body.military = serializeCampaignDto(state.military || {});
    yield "military";
    // Object literals keep the property keys in the snapshot contract tests
    // read from the compact source ("espionage:JSON.parse", "faith:JSON.parse",
    // "justice:JSON.parse"); the values and their order are the same as before.
    Object.assign(body, {
        espionage: JSON.parse(JSON.stringify(state.espionage || createEspionageState())),
        faith: JSON.parse(JSON.stringify(state.faith || createFaithState())),
        justice: JSON.parse(JSON.stringify(state.justice || createJusticeState()))
    });
    yield "espionage";
    yield "faith";
    yield "justice";
    body.camera = {
        x: state.camera.x / (Number(state.renderScale) || 1),
        y: state.camera.y / (Number(state.renderScale) || 1)
    };
    yield "camera";
    body.zoom = state.zoom / (Number(state.renderScale) || 1);
    yield "zoom";
    body.explored = state.explored.map(column => column.map(Boolean));
    yield "explored";
    body.frontier = serializeFrontierState();
    yield "frontier";
    Object.assign(body, { exploration: serializeExplorationState() });
    yield "exploration";
    body.roads = serializeRoads();
    yield "roads";
    body.resourceGeography = serializeResourceGeography();
    yield "resourceGeography";
    body.forestFauna = serializeForestFauna();
    yield "forestFauna";
    body.goblinTide = serializeGoblinTide();
    yield "goblinTide";
    body.forestGathering = serializeForestGathering();
    yield "forestGathering";
    body.forestSuccession = serializeForestSuccession();
    yield "forestSuccession";
    body.treeVegetation = serializeTreeVegetation();
    yield "treeVegetation";
    body.geology = serializeGeology();
    yield "geology";
    body.water = serializeWater();
    yield "water";
    body.swampWorks = serializeSwampWorks();
    yield "swampWorks";
    body.mountainWorks = serializeMountainWorks();
    yield "mountainWorks";
    body.volcanoWorks = serializeVolcanoWorks();
    yield "volcanoWorks";
    body.coastWorks = serializeCoastWorks();
    yield "coastWorks";
    body.city = serializeCity();
    yield "city";
    body.settlements = serializeSettlementOwners();
    yield "settlements";
    body.tick = state.tick;
    yield "tick";
    body.year = state.year;
    yield "year";
    body.dayOfYear = state.dayOfYear;
    yield "dayOfYear";
    body.timeOfDay = state.timeOfDay;
    yield "timeOfDay";
    body.seasonIndex = state.seasonIndex;
    yield "seasonIndex";
    body.gameSpeed = state.gameSpeed;
    yield "gameSpeed";
    body.morale = state.morale;
    yield "morale";
    body.resources = { ...state.resources };
    yield "resources";
    body.incomeThisTick = { ...state.incomeThisTick };
    yield "incomeThisTick";
    body.kingHp = state.kingHp;
    yield "kingHp";
    body.totalRaidsSurvived = state.totalRaidsSurvived;
    yield "totalRaidsSurvived";
    body.raidActive = state.raidActive;
    yield "raidActive";
    body.gameOver = state.gameOver;
    yield "gameOver";
    body.victory = state.victory;
    yield "victory";
    body.lastRandomEvent = state.lastRandomEvent;
    yield "lastRandomEvent";
    body.weather = state.weather;
    yield "weather";
    body.weatherTimer = state.weatherTimer;
    yield "weatherTimer";
    body.entities = state.entities.map((entity, index) => serializeEntity(entity, indexes));
    yield "entities";
    body.personArchive = (state.personArchive || []).map(entry => JSON.parse(JSON.stringify(entry))).slice(-MAX_PERSON_ARCHIVE);
    yield "personArchive";
    body.creatureArchive = (state.creatureArchive || []).map(entry => JSON.parse(JSON.stringify(entry))).slice(-100);
    yield "creatureArchive";
    // Kept as an object literal: the snapshot contract test reads
    // "craftedItems:compactCraftedItemsForSave(state.craftedItems||[])".
    Object.assign(body, { craftedItems: compactCraftedItemsForSave(state.craftedItems || []) });
    yield "craftedItems";
    body.hand = state.hand.map(card => ({ ...card, cost: { ...card.cost } }));
    yield "hand";
    body.cardRewardQueue = (state.cardRewardQueue || []).map(card => ({ ...card, cost: { ...card.cost } }));
    yield "cardRewardQueue";
    body.selectedCardInstanceId = state.selectedCardInstanceId;
    yield "selectedCardInstanceId";
    // Ids only: the draw pile is always a subset of the frozen CARD_DECK, so
    // the full card catalogue does not need to ride in every save.
    body.availableCards = state.availableCards.map(card => String(card.id));
    yield "availableCards";
    body.activeEvent = state.activeEvent;
    yield "activeEvent";
    body.eventLog = state.eventLog.slice(0, 100);
    yield "eventLog";
    body.eventSequence = state.eventSequence;
    yield "eventSequence";
    body.statistics = statisticsWithMapFloor(state.statistics);
    yield "statistics";
    body.ambitions = JSON.parse(JSON.stringify(state.ambitions || {}));
    yield "ambitions";
    body.economy = JSON.parse(JSON.stringify(state.economy || {}));
    yield "economy";
    body.population = serializePopulationState();
    yield "population";
    body.aiChronicle = serializeAiChronicleState(state.aiChronicle);
    yield "aiChronicle";
    body.eventTimeline = serializeEventTimelineState(state.eventTimeline);
    yield "eventTimeline";
    body.politics = JSON.parse(JSON.stringify(state.politics || {}));
    yield "politics";
    body.government = JSON.parse(JSON.stringify(normalizeGovernment(state.government)));
    yield "government";
    Object.assign(body, { royal: JSON.parse(JSON.stringify(state.royal || {})) });
    yield "royal";
    body.market = JSON.parse(JSON.stringify(state.market));
    yield "market";
    body.winter = serializeWinterState();
    yield "winter";
    body.endless = JSON.parse(JSON.stringify(state.endless || {}));
    yield "endless";
    body.scenario = normalizeScenarioState(state.scenario);
    yield "scenario";
    body.worldMap = normalizeWorldMapSnapshot(state.worldMap);
    yield "worldMap";
    body.regional = serializeRegionalState();
    yield "regional";
    body.specialBiomes = serializeSpecialBiomeState();
    yield "specialBiomes";
    body.environmentalHazards = serializeEnvironmentalHazardState();
    yield "environmentalHazards";
    body.biomeAtlas = serializeBiomeAtlasState();
    yield "biomeAtlas";
    body.forestLegacy = serializeForestLegacyState();
    yield "forestLegacy";
    body.biomeFrontiers = serializeBiomeFrontierState();
    yield "biomeFrontiers";
    body.realmCycle = JSON.parse(JSON.stringify(state.realmCycle || createRealmCycleState()));
    yield "realmCycle";
    body.court = JSON.parse(JSON.stringify(state.court || createCourtState()));
    yield "court";
    body.nobility = serializeContractDto(state.nobility || createNobilityState());
    yield "nobility";
    Object.assign(body, { diplomacy: JSON.parse(JSON.stringify(state.diplomacy || createDiplomacyState())) });
    yield "diplomacy";
    body.disasterRecovery = JSON.parse(JSON.stringify(normalizeDisasterRecoveryState(state.disasterRecovery)));
    yield "disasterRecovery";
    Object.assign(body, {
        identity: JSON.parse(JSON.stringify(state.identity || {})),
        research: JSON.parse(JSON.stringify(state.research || {})),
        legacy: JSON.parse(JSON.stringify(state.legacy || {}))
    });
    yield "identity";
    yield "research";
    yield "legacy";
    body.endeavours = JSON.parse(JSON.stringify(state.endeavours || {}));
    yield "endeavours";
    body.crownSupply = JSON.parse(JSON.stringify(state.crownSupply || createCrownSupplyState()));
    yield "crownSupply";
    body.totalPopulation = state.entities.filter(entity => entity.type === TYPE.VILLAGER && !entity.dead).length;
    yield "totalPopulation";
    // The world envelope is the chunk identity index of this save. It is
    // derived from the snapshot DTO itself (seed, terrain/generator versions,
    // legacy bounds, frontier discovery and the coordinate ledgers) so the
    // index can never drift from the authoritative realm data it describes.
    body.world = yield* buildWorldEnvelopeSteps(body);
    yield "world";
    return body;
}

// Drains the snapshot steps synchronously. The incremental automatic save
// advances the same generator across frames, so there is one owner of the
// snapshot shape and both paths produce the same DTO.
function drainSnapshotSteps(generator) {
    let step = generator.next();
    while (!step.done) step = generator.next();
    return step.value;
}

function createSaveSnapshotBody() {
    return drainSnapshotSteps(createSaveSnapshotSteps());
}

// Runs the same preflight as a local load. The input may be a legacy schema;
// `migrateSaveSnapshot` mutates a copy supplied by the caller, so callers that
// need to keep the original must clone it first.
export function createSaveSnapshot() {
    const started = performance.now();
    try {
        return createSaveSnapshotBody();
    } finally {
        state.lastSaveBakeMs = Math.round((performance.now() - started) * 10) / 10;
    }
}

// Opens the same snapshot steps for the incremental automatic save. The
// caller advances the generator in bounded slices and supplies the yield back
// to the event loop; draining it synchronously is createSaveSnapshotBody(),
// so both paths produce the same DTO. The caller owns the bake timer.
export function openSaveSnapshotBake() {
    return createSaveSnapshotSteps();
}

export function prepareSaveSnapshot(snapshot) {
    const prepared = normalizeSaveSnapshot(migrateSaveSnapshot(snapshot));
    validateSaveSnapshot(prepared);
    return prepared;
}

// Restores a prepared snapshot into the live state. The caller is responsible
// for resetting state and for presentation-only work such as canvas binding,
// camera clamping, renderUI and the game loop.
// The lifetime counters start at zero for every realm, so a realm saved before
// they existed reads as one that never built, housed or paved anything. The
// panel, the first-session checklist and the build/road ambitions all read
// these numbers. A restored realm keeps whatever it recorded and is raised to
// what it can still prove on the map.
function statisticsWereNeverRecorded(recorded) {
    if (!recorded || typeof recorded !== "object") return true;
    for (const value of Object.values(recorded)) {
        if (Math.floor(Number(value) || 0) > 0) return false;
    }
    return true;
}

// The counters are raised to the floor the live map proves, so a realm the
// construction path did not count (campaign or scenario placement) records the
// buildings, houses and road tiles that really stand, and the saved record and
// the restored record agree.
function statisticsWithMapFloor(source) {
    const statistics = { ...(source && typeof source === "object" ? source : {}) };
    const count = (value) => Math.max(0, Math.floor(Number(value) || 0));
    let buildings = 0;
    let houses = 0;
    for (const entity of state.entities) {
        if (!entity || entity.dead) continue;
        const type = Number(entity.type);
        const isBuilding = type < 20 || (type >= 60 && type <= 89);
        if (!isBuilding) continue;
        buildings += 1;
        if (isHousingType(type)) houses += 1;
    }
    const roadTiles = state.roads && state.roads.tiles && typeof state.roads.tiles === "object"
        ? Object.keys(state.roads.tiles).length
        : 0;
    statistics.totalBuildingsBuilt = Math.max(count(statistics.totalBuildingsBuilt), buildings);
    statistics.totalHousesBuilt = Math.max(count(statistics.totalHousesBuilt), houses);
    statistics.totalRoadTilesBuilt = Math.max(count(statistics.totalRoadTilesBuilt), roadTiles);
    return statistics;
}

function backfillStatisticsFloor() {
    state.statistics = statisticsWithMapFloor(state.statistics);
}

export function restoreSaveSnapshot(snapshot) {
    state.worldSeed = snapshot.worldSeed;
    state.worldOptions = snapshot.worldOptions || { landmass: 50, ruggedness: 55, forests: 52, water: 48 };
    // Terrain is rebuilt from the seed, so a save without a version marker was
    // created by the version-1 generator and must keep that exact landscape.
    state.terrainVersion = resolveSavedTerrainVersion(snapshot.terrainVersion);
    if (snapshot.forestSuccession !== undefined && snapshot.forestSuccession !== null) skipNextForestSuccessionForRestore();
    initWorld(state.worldSeed, state.worldOptions, state.terrainVersion);
    clearChunkRouteCache();
    clearRoadNetworkCache();
    restoreRegionalState(snapshot.regional);
    restoreRoads(snapshot.roads);
    restoreResourceGeography(snapshot.resourceGeography);
    restoreForestFauna(snapshot.forestFauna);
    restoreGoblinTide(snapshot.goblinTide);
    restoreForestGathering(snapshot.forestGathering);
    restoreForestSuccession(snapshot.forestSuccession);
    restoreTreeVegetation(snapshot.treeVegetation);
    restoreGeology(snapshot.geology);
    restoreWater(snapshot.water);
    restoreSwampWorks(snapshot.swampWorks);
    restoreMountainWorks(snapshot.mountainWorks);
    restoreVolcanoWorks(snapshot.volcanoWorks);
    restoreCoastWorks(snapshot.coastWorks);
    state.entities = [];
    // Household normalization below may move a resident to a different house.
    // The saved home/anchor is authoritative (for example a worker posted to a
    // site away from home), so remember it and put it back after normalization.
    const savedEntityLocations = new Map();
    for (const dto of snapshot.entities || []) {
        if (!dto || typeof dto.id !== "string") continue;
        const savedPoint = value => value && Number.isFinite(Number(value.x)) && Number.isFinite(Number(value.y))
            ? { x: Number(value.x), y: Number(value.y) }
            : null;
        savedEntityLocations.set(dto.id, { home: savedPoint(dto.home), anchor: savedPoint(dto.anchor) });
    }
    const restored = [];
    for (const dto of snapshot.entities || []) {
        // Dead entities have already been archived where relevant and should
        // not consume live world capacity during restoration.
        if (dto.dead) { restored.push(null); continue; }
        if (!canSpawnEntity(dto.type)) throw new Error("Save exceeds the supported world entity capacity.");
        const entity = spawnEntity(dto.x, dto.y, dto.type);
        if (!entity) throw new Error("An entity could not be restored; the current realm will be recovered.");
        Object.assign(entity, {
            id: typeof dto.id === "string" ? dto.id : null,
            personId: typeof dto.personId === "string" ? dto.personId : null,
            person: dto.person && typeof dto.person === "object" ? dto.person : null,
            hp: dto.hp,
            maxHp: dto.maxHp,
            dead: dto.dead,
            age: dto.age,
            anim: dto.anim,
            facing: dto.facing,
            rotation: Number.isFinite(dto.rotation) ? dto.rotation : 0,
            footprintScale: Number.isFinite(dto.footprintScale) ? dto.footprintScale : 1,
            materialized: dto.materialized === true,
            materializedRole: dto.materialized === true ? String(dto.materializedRole || "").slice(0, 24) : null,
            materializedChunk: dto.materialized === true ? String(dto.materializedChunk || "").slice(0, 24) : null,
            materializedPolity: dto.materialized === true ? String(dto.materializedPolity || "").slice(0, 24) : null,
            interior: dto.interior && typeof dto.interior === "object" ? { ...dto.interior } : null,
            roomFurniture: dto.roomFurniture && typeof dto.roomFurniture === "object" && !Array.isArray(dto.roomFurniture)
                ? normalizeRoomFurniture(dto.roomFurniture) : null,
            layout: dto.layout && typeof dto.layout === "object" ? normalizeLayout(dto.type, dto.layout, 1, 1) : null,
            construction: dto.construction && typeof dto.construction === "object" ? JSON.parse(JSON.stringify(dto.construction)) : null,
            inventory: dto.inventory && typeof dto.inventory === "object" ? JSON.parse(JSON.stringify(dto.inventory)) : null,
            warehouse: dto.warehouse && typeof dto.warehouse === "object" ? JSON.parse(JSON.stringify(dto.warehouse)) : null,
            field: dto.field && typeof dto.field === "object" ? { ...dto.field } : null,
            pannage: dto.pannage && typeof dto.pannage === "object" ? JSON.parse(JSON.stringify(dto.pannage)) : null,
            sawProfile: dto.sawProfile ? String(dto.sawProfile).slice(0, 24) : null,
            forestMode: dto.forestMode ? String(dto.forestMode).slice(0, 32) : null,
            forestBatches: Math.max(0, Math.min(100000000, Math.floor(Number(dto.forestBatches) || 0))),
            civicOrigin: dto.civicOrigin || null,
            visualState: dto.visualState,
            anchor: dto.anchor || { x: dto.x, y: dto.y },
            home: dto.home || { x: dto.x, y: dto.y },
            illnessUntilTick: dto.illnessUntilTick,
            illnessStartedTick: dto.illnessStartedTick,
            illnessSeverity: dto.illnessSeverity,
            immunity: dto.immunity === undefined ? undefined : (Number.isFinite(Number(dto.immunity)) ? Math.max(0, Math.min(100, Number(dto.immunity))) : 0),
            isHealer: Boolean(dto.isHealer),
            healthRole: dto.healthRole ? String(dto.healthRole).slice(0, 24) : null,
            military: dto.military && typeof dto.military === "object" && !Array.isArray(dto.military) ? JSON.parse(JSON.stringify(dto.military)) : null,
            targetX: dto.targetX ?? dto.x,
            targetY: dto.targetY ?? dto.y,
            velocityX: dto.velocityX || 0,
            velocityY: dto.velocityY || 0,
            routinePhase: dto.routinePhase ?? 4,
            routineTimer: dto.routineTimer ?? 30,
            movePause: dto.movePause || 0,
            job: dto.job,
            jobRefreshTimer: dto.jobRefreshTimer ?? 30,
            isKing: Boolean(dto.isKing),
            isRoyalFamily: Boolean(dto.isRoyalFamily),
            isRoyalCreature: Boolean(dto.isRoyalCreature),
            isDragon: Boolean(dto.isDragon),
            creature: dto.creature && typeof dto.creature === "object" ? dto.creature : null,
            moraleMod: dto.moraleMod || 0,
            winterHardiness: dto.winterHardiness === undefined ? undefined : Math.max(0, Math.min(1, Number(dto.winterHardiness) || 0)),
            winterUpgrade: dto.winterUpgrade === undefined ? undefined : Math.max(0, Math.min(1, Number(dto.winterUpgrade) || 0)),
            winterKit: dto.winterKit === undefined ? undefined : Math.max(0, Math.min(1, Number(dto.winterKit) || 0)),
            winterKitTier: dto.winterKitTier === undefined ? undefined : Math.max(0, Math.min(3, Math.floor(Number(dto.winterKitTier) || 0))),
            snowDamagedYear: dto.snowDamagedYear,
            floodedYear: dto.floodedYear,
            tint: dto.tint || 0,
            householdId: dto.householdId || null,
            lastAgedYear: dto.lastAgedYear === null ? null : (Number.isFinite(dto.lastAgedYear) ? dto.lastAgedYear : Math.max(1, Math.floor(Number(snapshot.year) || 1))),
            ...pickFuelBackfillFields(dto)
        });
        restored.push(entity);
    }
    (snapshot.entities || []).forEach((dto, index) => {
        if (Number.isInteger(dto.workplaceIndex) && restored[dto.workplaceIndex] && restored[index]) {
            restored[index].workplace = restored[dto.workplaceIndex];
        }
    });
    restoreCity(snapshot.city);
    restoreWinterState(snapshot.winter);
    // A modern save already contains the complete logistics/needs state. Only
    // a legacy save without a city block needs a fresh derived settlement.
    if (!snapshot.city) initializeCityForRealm({ seedWarehouse: true });
    state.tick = snapshot.tick || 0;
    state.year = snapshot.year || 1;
    state.dayOfYear = snapshot.dayOfYear || 0;
    const savedHour = Number(snapshot.timeOfDay);
    // Keep the quarter-hour setting across a save/load. Older integer saves
    // still load unchanged, and the renderer already accepts fractions.
    if (Number.isFinite(savedHour)) state.timeOfDay = Math.max(0, Math.min(23.75, Math.round(savedHour * 4) / 4));
    const savedSpeed = Number(snapshot.gameSpeed);
    state.gameSpeed = [0.5, 1, 2, 4].includes(savedSpeed) ? savedSpeed : 1;
    state.creatureArchive = Array.isArray(snapshot.creatureArchive) ? snapshot.creatureArchive.filter(entry => entry && typeof entry === "object").slice(-100) : [];
    state.craftedItems = normalizeCraftedItems(snapshot.craftedItems);
    state.personArchive = Array.isArray(snapshot.personArchive)
        ? snapshot.personArchive.map(normalizePersonMemorial).filter(Boolean).slice(-MAX_PERSON_ARCHIVE)
        : [];
    restoreRandomStreams(snapshot.randomStreams);
    state.nextEntityId = Math.max(1, Number.isSafeInteger(snapshot.nextEntityId) ? snapshot.nextEntityId : restored.length + 1);
    for (let index = 0; index < restored.length; index++) {
        const entity = restored[index];
        if (!entity) continue;
        if (typeof entity.id !== "string") entity.id = "e" + (Number(state.worldSeed) || 1).toString(36) + "-" + (index + 1).toString(36);
        if (entity.type === TYPE.VILLAGER && !entity.personId) entity.personId = entity.id;
        if (entity.type === TYPE.VILLAGER || entity.isKing) ensurePersonProfile(entity, { role: entity.isKing ? "king" : "resident" });
    }
    normalizeFamilyLinks();
    state.nextEntityId = Math.max(state.nextEntityId, restored.length + 1);
    state.seasonIndex = snapshot.seasonIndex || 0;
    state.morale = snapshot.morale ?? 72;
    state.resources = { wood: 0, stone: 0, gold: 0, food: 0, ...snapshot.resources };
    state.incomeThisTick = { wood: 0, stone: 0, gold: 0, food: 0, ...snapshot.incomeThisTick };
    state.kingHp = snapshot.kingHp || 240;
    state.totalRaidsSurvived = snapshot.totalRaidsSurvived || 0;
    state.raidActive = Boolean(snapshot.raidActive);
    state.endless = normalizeEndlessState(snapshot.endless, state.year);
    // Schema 14 stores the authored start conditions and the objective's
    // progress. Older saves without the field become a free realm; no existing
    // realm is silently given a deadline it never had.
    state.scenario = normalizeScenarioState(snapshot.scenario);
    // Schema 15: routes, watch levels and frontier incident history survive a
    // reload. Legacy saves restore an empty world map and keep playing.
    state.worldMap = normalizeWorldMapSnapshot(snapshot.worldMap);
    state.gameOver = Boolean(snapshot.gameOver);
    // A realm saved at a terminal moment is resumed as a recoverable endless
    // realm. The next tick restores morale and the chronicle continues.
    if (state.endless.enabled) state.gameOver = false;
    state.victory = Boolean(snapshot.victory);
    state.lastRandomEvent = snapshot.lastRandomEvent || 0;
    state.weather = snapshot.weather || "clear";
    state.weatherTimer = Math.min(12, Math.max(0, Number(snapshot.weatherTimer) || 0));
    state.kingdomName = snapshot.kingdomName || "ELDRIA";
    state.eventLog = Array.isArray(snapshot.eventLog) ? snapshot.eventLog : [];
    state.identity = normalizeIdentity(snapshot.identity || {});
    state.research = normalizeResearchState(snapshot.research || {});
    state.legacy = normalizeLegacyState(snapshot.legacy || {});
    state.endeavours = normalizeEndeavoursState(snapshot.endeavours || {});
    state.crownSupply = normalizeCrownSupplyState(snapshot.crownSupply || {});
    state.eventSequence = snapshot.eventSequence || state.eventLog.reduce((max, event) => Math.max(max, event.id || 0), 0);
    state.activeEvent = snapshot.activeEvent || null;
    state.issueSequence = snapshot.issueSequence || 0;
    state.nextIssueAtTick = snapshot.nextIssueAtTick || 0;
    state.hiddenRealm = {
        tension: 0, prosperity: 0, mystery: 0, memories: [], activeThreads: [], completedThreads: [],
        ...(snapshot.hiddenRealm || {})
    };
    state.health = normalizeHealthState(snapshot.health || {});
    state.military = restoreCampaignDto(snapshot.military);
    state.espionage = normalizeEspionageState(snapshot.espionage || {});
    state.faith = normalizeFaithState(snapshot.faith || {});
    state.justice = normalizeJusticeState(snapshot.justice || {});
    state.hiddenRealm.memories = Array.isArray(state.hiddenRealm.memories) ? state.hiddenRealm.memories : [];
    state.hiddenRealm.activeThreads = Array.isArray(state.hiddenRealm.activeThreads) ? state.hiddenRealm.activeThreads : [];
    state.hiddenRealm.completedThreads = Array.isArray(state.hiddenRealm.completedThreads) ? state.hiddenRealm.completedThreads : [];
    state.ambitions = normalizeAmbitions(snapshot.ambitions);
    state.availableCards = Array.isArray(snapshot.availableCards)
        ? materializeAvailableCards(snapshot.availableCards)
        : [];
    state.statistics = {
        totalTrades: 0, totalBuildingsBuilt: 0, totalUnitsRecruited: 0, totalEventsResolved: 0,
        totalRoadTilesBuilt: 0, totalHousesBuilt: 0, totalCardsDrawn: 0, ...snapshot.statistics
    };
    // Only a save that never recorded anything is repaired. A save with a real
    // record keeps it exactly, so the round trip stays exact.
    if (statisticsWereNeverRecorded(snapshot.statistics)) backfillStatisticsFloor();
    restoreEconomyCycleState(snapshot);
    normalizePoliticalState(snapshot.politics);
    normalizeGovernment(snapshot.government);
    // The hot-path government normalizer preserves the optional council DTO by
    // reference; import normalization happens once at the save boundary.
    state.government.council = normalizeCouncilState(snapshot.government?.council);
    normalizeRoyalState(snapshot.royal);
    state.royal.dynastyName = state.identity.dynastyName;
    normalizeHouseholdAssignments();
    // The settlement pass applies its daily morale delta. A restored realm must
    // keep the morale value that was persisted. Modern saves also persist the
    // complete services/needs block; recomputing it would advance lastTick and
    // mutate the history, breaking an exact round-trip. Only legacy saves need
    // the derived values rebuilt.
    const restoredMorale = state.morale;
    if (!snapshot.city?.services || !snapshot.city?.needs) initializeSettlementForRealm();
    state.morale = restoredMorale;
    // Older saves have no register: derive one from the restored households
    // and person profiles. New saves keep their origins, wealth and histories.
    state.population = normalizePopulationState(snapshot.population);
    initializePopulationRegister({ preserveCivicScores: true });
    state.aiChronicle = normalizeAiChronicleState(snapshot.aiChronicle);
    state.aiBusy = false;
    state.eventTimeline = normalizeEventTimelineState(snapshot.eventTimeline);
    // Reapply the persisted anchors after every household/population rebuild.
    for (const entity of state.entities) {
        const saved = savedEntityLocations.get(entity.id);
        if (!saved) continue;
        if (saved.home) entity.home = { ...saved.home };
        if (saved.anchor) entity.anchor = { ...saved.anchor };
    }
    state.market = snapshot.market || createMarketState();
    state.realmCycle = normalizeRealmCycleState(snapshot.realmCycle);
    state.court = normalizeCourtState(snapshot.court);
    state.nobility = restoreContractDto(snapshot.nobility);
    state.diplomacy = normalizeDiplomacySnapshot(snapshot.diplomacy);
    // Legacy saves kept the royal survey in a top-level expeditions block.
    // When such a snapshot reaches restore without the schema migration, fold
    // it into the single exploration ledger before the ledger is restored.
    if (snapshot.expeditions && typeof snapshot.expeditions === "object" && !Array.isArray(snapshot.expeditions)) {
        const explorationSnapshot = snapshot.exploration && typeof snapshot.exploration === "object" && !Array.isArray(snapshot.exploration) ? snapshot.exploration : {};
        if (!explorationSnapshot.royal) explorationSnapshot.royal = snapshot.expeditions;
        snapshot.exploration = explorationSnapshot;
    }
    state.disasterRecovery = normalizeDisasterRecoveryState(snapshot.disasterRecovery);
    // initWorld has already generated the atlas for this seed. A save may carry
    // the player's discoveries, rare goods and blight pressure; restore those
    // over the generated baseline so older saves still get a complete atlas.
    restoreSpecialBiomeState(snapshot.specialBiomes);
    // The hazard layer is normalised on load. Saves written before 1.2.20 have
    // no field and start with a clean, quiet state instead of a failed load.
    restoreEnvironmentalHazardState(snapshot.environmentalHazards);
    // initWorld has generated this seed's atlas. The save overlays the player's
    // discoveries, stocks, populations, policies and trade record. Old saves
    // without the field keep the deterministic generated baseline.
    restoreBiomeAtlasState(snapshot.biomeAtlas);
    // The forest legacy ledger is additive and optional. A save written before
    // 3.89.0 simply starts with a fresh deterministic ledger on the next tick.
    restoreForestLegacyState(snapshot.forestLegacy);
    // The frontier-biome ledger is additive and optional. A save written
    // before this release starts a deterministic catalogue on the next tick.
    restoreBiomeFrontierState(snapshot.biomeFrontiers);
    // Seats are reconciled against the restored buildings. A legacy save gets
    // its existing keep as a zero-balance seat without moving any resources.
    restoreSettlementOwners(snapshot.settlements);
    if (Array.isArray(snapshot.explored) && snapshot.explored.length === (Number(state.worldW) || WORLD_W)) {
        state.explored = snapshot.explored;
    }
    // An old save has no frontier field. It still opens as a bounded island
    // with a soft 32-tile edge: the legacy arrays are exact and the field
    // beyond them is generated on demand. A new save restores its visited
    // outside tiles instead of re-fogging them.
    restoreFrontierState(snapshot.frontier, { legacy: snapshot.frontier === undefined || snapshot.frontier === null });
    // Exploration reads the restored frontier chunks as its ground truth. An
    // older save has no field and starts with an empty ledger that recounts on
    // the next survey pass without touching explored ground.
    restoreExplorationState(snapshot.exploration);
    const hasSavedCamera = snapshot.camera && Number.isFinite(snapshot.camera.x) && Number.isFinite(snapshot.camera.y);
    const savedScale = Number(state.renderScale) || 1;
    if (hasSavedCamera) state.camera = { x: snapshot.camera.x * savedScale, y: snapshot.camera.y * savedScale };
    if (Number.isFinite(snapshot.zoom)) {
        state.zoom = snapshot.zoom * savedScale;
        state.zoomTarget = snapshot.zoom * savedScale;
        state.zoomLevel = 3;
    }
    restoreHand(snapshot.hand, snapshot.selectedCardInstanceId, snapshot.availableCards, snapshot.nextCardDrawTick, snapshot.cardRewardQueue);
    return { hasSavedCamera: Boolean(hasSavedCamera) };
}
