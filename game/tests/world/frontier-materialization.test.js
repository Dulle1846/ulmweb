// Living frontier materialisation — the regional ledger resolves into real
// playable buildings, seats, roads, forest/resources and interactive polities.
import test from "node:test";
import assert from "node:assert/strict";
import { resetState, state } from "../../js/core/state.js";
import { TYPE } from "../../js/core/types.js";
import { createFrontierState, revealFrontierArea } from "../../js/world/frontier.js";
import { createDiplomacyState } from "../../js/systems/diplomacy.js";
import { createMarketState } from "../../js/systems/market.js";
import {
    initializeSettlementOwners, serializeSettlementOwners, restoreSettlementOwners, syncSettlementSeats,
} from "../../js/systems/settlement-owners.js";
import { initializeCityForRealm } from "../../js/systems/logistics.js";
import { spawnEntity } from "../../js/world/entities.js";
import { isOperational } from "../../js/systems/construction.js";
import { chunkBaseline, ensureRegionalChunk, getRegionalChunk, normalizeRegionalSnapshot, restoreRegionalState, serializeRegionalState, validateRegionalSnapshot } from "../../js/systems/regional-simulation.js";
import {
    advanceFrontierMaterialization, FRONTIER_RESIDENT_CAP, frontierMaterializationSnapshot, materializeFrontierChunk,
    queueFrontierMaterialization, resetFrontierMaterializationQueue, syncFrontierChunkToRegional,
} from "../../js/systems/frontier-materialization.js";
import { getStageNeed, placeDirectBuilding, updateConstruction } from "../../js/systems/construction.js";
import { getFrontierResourceNodeAt, getResourceSiteAt } from "../../js/systems/resource-geography.js";
import { getSettlementSeats } from "../../js/systems/settlement-owners.js";
import {
    ensureWorldMap, getWorldMapSnapshot, openFrontierTradeRoute, negotiateFrontierEnvoy, ratifyFrontierEnvoy,
    sendFrontierEnvoy, updateWorldMap, validateWorldMapSnapshot,
} from "../../js/systems/world-map.js";
import { ensureFrontierProvinceForChunk, updateFrontierPolities } from "../../js/systems/frontier-polities.js";
import { chunkId, CHUNK_SIZE } from "../../js/world/coordinates.js";

function setupRealm() {
    resetState();
    resetFrontierMaterializationQueue();
    state.worldSeed = 424242;
    state.worldW = 160;
    state.worldH = 160;
    state.terrainResolution = 4;
    state.terrainPixW = 640;
    state.terrainPixH = 640;
    state.seaLevel = 0.33;
    state.worldOptions = {
        __normalized: true, size: "standard", shape: "continent", climate: "temperate",
        landmass: 50, ruggedness: 55, forests: 52, water: 48, fertility: 55, resources: 50,
        mountains: 55, rivers: 50, lakes: 50, coastline: 50, snow: 50, wetlands: 50, aridity: 50,
    };
    state.heightMap = new Float32Array(640 * 640).fill(0.52);
    state.moistureMap = new Float32Array(640 * 640).fill(0.55);
    state.temperatureMap = new Float32Array(640 * 640).fill(0.6);
    state.explored = Array.from({ length: 160 }, () => Array(160).fill(true));
    state.frontier = createFrontierState({ mode: "endless" });
    state.hasStarted = true;
    state.isPaused = true;
    state.year = 2;
    state.tick = 20;
    state.kingdomName = "Eldria";
    state.entities = [];
    state.buildingCollisionVersion = 0;
    state.diplomacy = createDiplomacyState();
    state.market = createMarketState();
    state.roads = null;
    state.regional = null;
    state.resources = { wood: 9000, stone: 9000, gold: 9000, food: 9000 };
    state.statistics = { totalRoadTilesBuilt: 0 };
    state.worldMap = null;
    state.settlements = null;
    initializeSettlementOwners();
    initializeCityForRealm({ seedWarehouse: true });
}

function dryChunk(cx, cy) {
    const row = chunkBaseline(cx, cy);
    return row.landRatio > 0.3 && row.forest > 0 ? row : null;
}

function findDryChunk() {
    const candidates = [[5, 0], [5, 2], [0, 5], [5, 5], [6, 0], [0, 6], [9, 0], [-1, 0], [0, 9]];
    for (const [cx, cy] of candidates) {
        const row = dryChunk(cx, cy);
        if (row) return { cx, cy, row };
    }
    for (let cy = -12; cy <= 12; cy++) {
        for (let cx = -12; cx <= 12; cx++) {
            if (cx >= 0 && cx <= 4 && cy >= 0 && cy <= 4) continue;
            const row = dryChunk(cx, cy);
            if (row) return { cx, cy, row };
        }
    }
    throw new Error("no dry frontier chunk for the fixture");
}

test("materialising a frontier power centre creates real completed buildings, a seat and persisted roads", () => {
    setupRealm();
    const map = ensureWorldMap();
    const { cx, cy } = findDryChunk();
    revealFrontierArea(cx * CHUNK_SIZE + 16, cy * CHUNK_SIZE + 16, 24);
    const province = ensureFrontierProvinceForChunk(map, cx, cy, state.year);
    const powerX = cx * CHUNK_SIZE + 16, powerY = cy * CHUNK_SIZE + 16;
    province.powerCenter.x = powerX;
    province.powerCenter.y = powerY;
    const result = materializeFrontierChunk(cx, cy);
    assert.ok(result, "the chunk must materialise");
    assert.equal(result.seatId, "fr-" + cx + "-" + cy + "-seat");
    assert.ok(result.buildings.length >= 3, "a power centre gets a court, houses and a store or works");
    assert.ok(result.roads.length >= 2, "the materialised buildings connect by real road tiles");
    const seat = state.entities.find(entity => entity.id === result.seatId);
    assert.ok(seat, "the court exists as an ordinary persisted entity");
    assert.equal(seat.construction, null, "materialised buildings are complete, not player construction sites");
    assert.equal(isOperational(seat), true);
    assert.equal(seat.x, powerX);
    assert.equal(seat.y, powerY);
    assert.ok(state.settlements.seats.some(row => row.buildingId === seat.id), "the court registers a real settlement seat");
    const roadKeys = Object.keys(state.roads?.tiles || {});
    assert.ok(roadKeys.length >= 2, "materialised roads live in the shared road ledger");
    assert.ok(result.roads.every(tile => roadKeys.includes(tile.x + ":" + tile.y)));
    const liveProvince = map.frontierProvinces.find(row => row.id === province.id);
    assert.equal(liveProvince.materializedSeatId, seat.id, "the province records its materialised seat");
    assert.equal(liveProvince.materializedChunk, chunkId(cx, cy));
    const rec = getRegionalChunk(cx, cy);
    assert.equal(rec.materialized.appliedYear, state.year);
    assert.deepEqual(validateRegionalSnapshot(serializeRegionalState()), true);
    const normalized = normalizeRegionalSnapshot(JSON.parse(JSON.stringify(serializeRegionalState())));
    assert.deepEqual(normalized, serializeRegionalState(), "materialisation survives regional snapshot normalisation");
    const counts = { entities: state.entities.length, roads: roadKeys.length, seats: getSettlementSeats().length };
    materializeFrontierChunk(cx, cy, { force: true });
    assert.equal(state.entities.length, counts.entities, "re-materialising never duplicates a building");
    assert.equal(Object.keys(state.roads.tiles).length, counts.roads, "re-materialising never duplicates a road");
    assert.equal(getSettlementSeats().length, counts.seats, "re-materialising never duplicates a settlement seat");
});

test("materialised forest, soil, stone and water feed live resource and placement readings", () => {
    setupRealm();
    const { cx, cy, row } = findDryChunk();
    revealFrontierArea(cx * CHUNK_SIZE + 16, cy * CHUNK_SIZE + 16, 24);
    materializeFrontierChunk(cx, cy);
    const rec = getRegionalChunk(cx, cy);
    const site = rec.materialized.site;
    const before = getFrontierResourceNodeAt(site.x, site.y);
    const live = getResourceSiteAt(site.x + 0.5, site.y + 0.5);
    assert.ok(before.forestCapacity > 0, "a forested chunk exposes a real forest capacity");
    assert.ok(live.forest >= 0 && live.fertility >= 0);
    rec.forest = Math.max(1, row.forest * 0.25);
    rec.soil = 18;
    rec.fertility = 18;
    const after = getFrontierResourceNodeAt(site.x, site.y);
    assert.ok(after.forestStock < before.forestStock, "a drought-thinned regional forest reads thinner at the tile");
    assert.ok(after.stockRatio < before.stockRatio);
    assert.ok(after.soil <= 20, "regional soil quality reaches the live tile");
});

test("unloading folds live player buildings into the ledger and re-entry keeps them without duplicates", () => {
    setupRealm();
    const map = ensureWorldMap();
    const { cx, cy } = findDryChunk();
    revealFrontierArea(cx * CHUNK_SIZE + 16, cy * CHUNK_SIZE + 16, 24);
    ensureFrontierProvinceForChunk(map, cx, cy, state.year);
    materializeFrontierChunk(cx, cy);
    const rec = getRegionalChunk(cx, cy);
    const site = rec.materialized.site;
    // A player-built house in the same frontier chunk joins the normal entity list.
    const built = spawnEntity(site.x + 5, site.y + 5, TYPE.HOUSE);
    assert.ok(built);
    built.construction = null;
    state.buildingCollisionVersion += 1;
    const before = state.entities.length;
    syncFrontierChunkToRegional(cx, cy);
    assert.equal(rec.lastYear, state.year);
    assert.ok(rec.materialized.liveBuildings >= rec.materialized.buildings.length + 1, "the live player building is counted");
    // While away, the abstract year advances once; re-entry catches up and
    // remembers the player's building.
    state.year += 1;
    const caught = materializeFrontierChunk(cx, cy);
    assert.equal(caught.appliedYear, state.year);
    assert.equal(state.entities.length, before, "returning never recreates existing buildings");
    assert.ok(state.entities.some(entity => entity && !entity.dead && entity.id === built.id), "the player's own building survives unload and re-entry");
    assert.ok(caught.buildings.every(row => state.entities.some(entity => entity.id === row.id)), "every materialised building still resolves to one entity");
});

test("materialisation queue processes explored visible chunks within a tiny budget", () => {
    setupRealm();
    const { cx, cy } = findDryChunk();
    revealFrontierArea(cx * CHUNK_SIZE + 16, cy * CHUNK_SIZE + 16, 24);
    const map = ensureWorldMap();
    const queuedProvince = ensureFrontierProvinceForChunk(map, cx, cy, state.year);
    queuedProvince.powerCenter.x = cx * CHUNK_SIZE + 16;
    queuedProvince.powerCenter.y = cy * CHUNK_SIZE + 16;
    assert.equal(queueFrontierMaterialization(cx, cy), true);
    assert.equal(queueFrontierMaterialization(cx, cy), false, "the same chunk is queued only once");
    assert.equal(queueFrontierMaterialization(1, 1), false, "a legacy chunk never enters the frontier queue");
    // The queue deliberately splits baseline preparation and settlement
    // resolution across frames. Under heavy parallel test load a 2 ms slice can
    // end after preparation, so allow a bounded number of tiny slices; every
    // slice still has to make progress towards the one resolved chunk.
    let processed = 0;
    let slices = 0;
    while (processed === 0 && slices < 8) {
        processed += advanceFrontierMaterialization(2);
        slices += 1;
    }
    assert.ok(processed >= 1, "the queue resolves the visible chunk within repeated tiny slices");
    assert.ok(slices <= 8, "the queued chunk must not need unbounded frame slices");
    assert.ok(state.regional.chunks[chunkId(cx, cy)]?.materialized, "the queued chunk resolved from the regional ledger");
    const snapshot = frontierMaterializationSnapshot();
    assert.ok(snapshot.materializedChunks >= 1 && snapshot.buildings >= 1 && snapshot.roads >= 0);
    assert.equal(snapshot.errors.length, 0);
});

test("frontier court envoy, pact and trade route interact through the shared world map and diplomacy ledger", () => {
    setupRealm();
    const map = ensureWorldMap();
    const { cx, cy } = findDryChunk();
    revealFrontierArea(cx * CHUNK_SIZE + 16, cy * CHUNK_SIZE + 16, 24);
    const provinceId = ensureFrontierProvinceForChunk(map, cx, cy, state.year).id;
    const row = () => map.frontierProvinces.find(item => item.id === provinceId);
    row().powerCenter.x = cx * CHUNK_SIZE + 16;
    row().powerCenter.y = cy * CHUNK_SIZE + 16;
    materializeFrontierChunk(cx, cy);
    // discover/normalise during materialisation may replace province objects;
    // configure the live row afterwards, as a player would after exploring.
    Object.assign(row(), {
        ownerId: "independent", independent: true, alignedRealmId: state.diplomacy.realms[0].id,
        treaty: "none", relation: 70, loyalty: 80, control: 70, diplomaticMission: null,
    });
    assert.ok(getSettlementSeats().length >= 1, "the materialised court is a real settlement seat");

    const sent = sendFrontierEnvoy(provinceId, "trade");
    assert.equal(sent.ok, true, sent.reason);
    assert.equal(row().diplomaticMission.stage, "sent");
    assert.ok((Number(state.resources.gold) || 0) < 9000, "the envoy costs gold from the treasury");
    assert.equal(negotiateFrontierEnvoy(provinceId).reason, "negotiation-waits-for-next-year");
    state.year += 1;
    const negotiation = negotiateFrontierEnvoy(provinceId);
    assert.equal(negotiation.ok, true, negotiation.reason);
    assert.equal(negotiation.outcome, "accepted", "a warm, loyal court accepts the trade pact");
    assert.equal(row().diplomaticMission.stage, "negotiated");
    const ratified = ratifyFrontierEnvoy(provinceId);
    assert.equal(ratified.ok, true, ratified.reason);
    assert.equal(row().treaty, "trade");
    assert.ok(row().tradeVolume >= 8);
    assert.ok(map.history.some(item => item.kind === "frontier-treaty" && item.summary.includes(row().name)));
    assert.equal(validateWorldMapSnapshot(getWorldMapSnapshot()), true);

    const route = openFrontierTradeRoute(provinceId);
    assert.equal(route.ok, true, route.reason);
    assert.ok(map.routes.some(item => item.realmId === row().alignedRealmId), "the route lives in the shared world-map route list");
    assert.ok(map.history.some(item => item.kind === "frontier-route"));
});

test("independent frontier kingdoms trade with neighbours and raise envoys every year", () => {
    setupRealm();
    const map = ensureWorldMap();
    const { cx, cy } = findDryChunk();
    const home = ensureFrontierProvinceForChunk(map, cx, cy, state.year);
    const rx = Math.floor(cx / 8), ry = Math.floor(cy / 8);
    const east = map.frontierProvinces.find(row => row.rx === rx + 1 && row.ry === ry)
        || ensureFrontierProvinceForChunk(map, (rx + 1) * 8 + 1, ry * 8 + 1, state.year);
    assert.ok(home && east);
    for (const row of [home, east]) {
        row.ownerId = "independent";
        row.independent = true;
        row.treaty = "none";
        row.control = 64;
        row.loyalty = 60;
        row.lastYear = 1;
        row.tradeVolume = 0;
    }
    let sawTrade = false, sawExpansion = false;
    for (let year = 3; year <= 24; year++) {
        state.year = year;
        const step = updateFrontierPolities(map, year);
        if (map.history.some(row => row.kind === "frontier-trade")) sawTrade = true;
        if (map.frontierProvinces.some(row => row.expansion > 0)) sawExpansion = true;
        if (sawTrade && sawExpansion) break;
        assert.ok(step.provinces >= 2);
    }
    assert.ok(sawTrade, "independent frontier kingdoms trade with land neighbours in the annual pass");
    assert.ok(sawExpansion, "frontier provinces expand or press borders over time");
    assert.ok(map.frontierProvinces.some(row => row.conflicts > 0) || sawExpansion);
    state.year = 25;
    map.lastFrontierPolityYear = 24;
    const annual = updateWorldMap();
    assert.equal(map.lastFrontierPolityYear, 25);
    assert.ok(annual && typeof annual === "object");
});

test("full ordinary save round-trip keeps the materialised settlement, roads and regional marker", () => {
    setupRealm();
    const map = ensureWorldMap();
    const { cx, cy } = findDryChunk();
    revealFrontierArea(cx * CHUNK_SIZE + 16, cy * CHUNK_SIZE + 16, 24);
    const province = ensureFrontierProvinceForChunk(map, cx, cy, state.year);
    province.powerCenter.x = cx * CHUNK_SIZE + 16;
    province.powerCenter.y = cy * CHUNK_SIZE + 16;
    const result = materializeFrontierChunk(cx, cy);
    const regional = serializeRegionalState();
    const owners = serializeSettlementOwners();
    const entities = JSON.parse(JSON.stringify(state.entities));
    const roads = JSON.parse(JSON.stringify(state.roads));
    const worldMap = JSON.parse(JSON.stringify(map));
    assert.ok(result.buildings.length >= 3);
    // Rebuild a fresh realm from those persisted pieces, as loadSnapshotIntoGame does.
    setupRealm();
    restoreRegionalState(JSON.parse(JSON.stringify(regional)));
    restoreSettlementOwners(JSON.parse(JSON.stringify(owners)));
    state.entities = entities;
    state.buildingCollisionVersion = 0;
    state.roads = roads;
    state.worldMap = worldMap;
    const restored = getRegionalChunk(cx, cy);
    assert.equal(restored.materialized.seatId, result.seatId);
    const seat = state.entities.find(entity => entity.id === result.seatId);
    assert.ok(seat && seat.construction === null, "the completed court survives the save");
    assert.ok(syncSettlementSeats({ grantNewSeats: false }).some(row => row.buildingId === seat.id), "the seat survives the save");
    const countBefore = state.entities.length;
    materializeFrontierChunk(cx, cy);
    assert.equal(state.entities.length, countBefore, "loading and revisiting does not duplicate the saved settlement");
    const savedRoadKeys = Object.keys(roads.tiles);
    assert.ok(savedRoadKeys.every(key => state.roads.tiles[key]), "saved frontier roads are still present");
    assert.equal(validateRegionalSnapshot(JSON.parse(JSON.stringify(regional))), true);
});

test("materialised residents come from recorded population and never duplicate or vanish across save and unload", () => {
    setupRealm();
    const map = ensureWorldMap();
    const { cx, cy } = findDryChunk();
    revealFrontierArea(cx * CHUNK_SIZE + 16, cy * CHUNK_SIZE + 16, 24);
    const province = ensureFrontierProvinceForChunk(map, cx, cy, state.year);
    province.powerCenter.x = cx * CHUNK_SIZE + 16;
    province.powerCenter.y = cy * CHUNK_SIZE + 16;
    const rec = ensureRegionalChunk(cx, cy, state.year);
    rec.lastYear = state.year;
    rec.population = Math.max(6, rec.population);
    const result = materializeFrontierChunk(cx, cy);
    const residents = state.entities.filter(entity => !entity.dead && entity.type === TYPE.VILLAGER &&
        entity.materializedRole === "resident" && entity.materializedChunk === chunkId(cx, cy));
    assert.equal(residents.length, FRONTIER_RESIDENT_CAP, "the live roster is capped at the real residents per chunk");
    assert.equal(rec.materialized.liveResidents, FRONTIER_RESIDENT_CAP, "the materialised record counts the live residents");
    assert.ok(residents.every(entity => String(entity.id).startsWith("fr-" + cx + "-" + cy + "-resident-")), "resident ids are deterministic chunk identities");
    assert.equal(new Set(residents.map(entity => entity.id)).size, FRONTIER_RESIDENT_CAP, "resident identities are unique");
    for (const resident of residents) {
        assert.ok(resident.person && resident.personId === resident.id, "each resident keeps a persistent person profile");
        assert.ok(Math.abs(resident.home.x - cx * CHUNK_SIZE) <= CHUNK_SIZE && Math.abs(resident.home.y - cy * CHUNK_SIZE) <= CHUNK_SIZE, "the resident is anchored to a completed building inside the chunk");
        assert.ok(result.buildings.some(row => row.x === resident.home.x && row.y === resident.home.y), "the household anchor is a real materialised building");
    }
    const countBefore = state.entities.length;
    state.year += 1;
    materializeFrontierChunk(cx, cy);
    assert.equal(state.entities.length, countBefore, "a later year re-uses the same residents without adding a second unit");
    // Unload folds the live roster into the regional ledger; re-entry matches
    // every resident by its deterministic id.
    syncFrontierChunkToRegional(cx, cy);
    assert.equal(getRegionalChunk(cx, cy).materialized.liveResidents, FRONTIER_RESIDENT_CAP);
    materializeFrontierChunk(cx, cy, { force: true });
    assert.equal(state.entities.filter(entity => !entity.dead && entity.type === TYPE.VILLAGER &&
        entity.materializedRole === "resident").length, FRONTIER_RESIDENT_CAP, "forced re-materialisation never duplicates a resident");
    // Ordinary save/restore keeps the units and their ids.
    const regional = serializeRegionalState();
    const owners = serializeSettlementOwners();
    const entities = JSON.parse(JSON.stringify(state.entities));
    const roads = JSON.parse(JSON.stringify(state.roads));
    const savedMap = JSON.parse(JSON.stringify(map));
    const savedIds = residents.map(entity => entity.id).sort();
    setupRealm();
    restoreRegionalState(JSON.parse(JSON.stringify(regional)));
    restoreSettlementOwners(JSON.parse(JSON.stringify(owners)));
    state.entities = entities;
    state.buildingCollisionVersion = 0;
    state.roads = roads;
    state.worldMap = savedMap;
    const restoredIds = state.entities.filter(entity => !entity.dead && entity.type === TYPE.VILLAGER &&
        entity.materializedRole === "resident").map(entity => entity.id).sort();
    assert.deepEqual(restoredIds, savedIds, "every saved resident survives reload once");
    materializeFrontierChunk(cx, cy);
    assert.equal(state.entities.length, entities.length, "revisiting the saved chunk adds no resident");
});

test("an empty regional chunk creates no residents and a placed frontier site creates no free settler", () => {
    setupRealm();
    state.isPaused = false;
    state.seasonIndex = 0;
    state.resources = { wood: 9000, stone: 9000, gold: 9000, food: 9000 };
    const { cx, cy } = findDryChunk();
    revealFrontierArea(cx * CHUNK_SIZE + 16, cy * CHUNK_SIZE + 16, 24);
    const rec = ensureRegionalChunk(cx, cy, state.year);
    rec.lastYear = state.year;
    rec.population = 0;
    const result = materializeFrontierChunk(cx, cy);
    assert.equal(state.entities.filter(entity => entity.type === TYPE.VILLAGER).length, 0, "zero recorded population means zero live residents");
    assert.equal(result.liveResidents, 0);
    const site = result.site || { x: cx * CHUNK_SIZE + 16, y: cy * CHUNK_SIZE + 16 };
    // A stocked keep supplies the opening share so placement is not rejected
    // for a missing delivery route; the site itself creates no villagers.
    const keep = spawnEntity(site.x, site.y, TYPE.KEEP);
    assert.ok(keep, "the supplying keep must spawn on the dry site");
    initializeCityForRealm({ seedWarehouse: true });
    // Pick a dry, unoccupied tile near the materialised centre for the site.
    let placed = null;
    const reasons = new Set();
    for (let radius = 0; radius <= 12 && !placed; radius++) {
        for (let oy = -radius; oy <= radius && !placed; oy++) for (let ox = -radius; ox <= radius && !placed; ox++) {
            if (Math.max(Math.abs(ox), Math.abs(oy)) !== radius) continue;
            const candidate = placeDirectBuilding(TYPE.TENT, site.x + ox, site.y + oy);
            if (candidate.ok) placed = candidate;
            else reasons.add(candidate.reason || "unknown");
        }
    }
    assert.ok(placed, "a frontier tent can still be placed on a free tile: " + [...reasons].join(", "));
    const tent = placed.entity;
    state.tick = 12;
    for (let step = 0; step < 12; step++) {
        const need = getStageNeed(tent);
        if (need) tent.construction.delivered[need.good] = need.quantity;
        updateConstruction();
    }
    assert.equal(tent.construction.stage, 0, "construction does not progress without real population");
    assert.equal(tent.construction.reason, "WAITING FOR BUILDERS");
    assert.equal(state.entities.filter(entity => !entity.dead && entity.type === TYPE.VILLAGER).length, 0, "placing the site spawned no free settler");
    assert.equal(rec.materialized.liveResidents, 0);
});

test("a dead resident is never resurrected and later population fills the roster with fresh deterministic ids", () => {
    setupRealm();
    const map = ensureWorldMap();
    const { cx, cy } = findDryChunk();
    revealFrontierArea(cx * CHUNK_SIZE + 16, cy * CHUNK_SIZE + 16, 24);
    const province = ensureFrontierProvinceForChunk(map, cx, cy, state.year);
    province.powerCenter.x = cx * CHUNK_SIZE + 16;
    province.powerCenter.y = cy * CHUNK_SIZE + 16;
    const rec = ensureRegionalChunk(cx, cy, state.year);
    rec.lastYear = state.year;
    rec.population = 9;
    materializeFrontierChunk(cx, cy);
    const residents = () => state.entities.filter(entity => !entity.dead && entity.type === TYPE.VILLAGER &&
        entity.materializedRole === "resident" && entity.materializedChunk === chunkId(cx, cy));
    const initial = residents().map(entity => entity.id).sort();
    assert.equal(initial.length, FRONTIER_RESIDENT_CAP);
    assert.equal(rec.materialized.residentNextIndex, FRONTIER_RESIDENT_CAP, "the issued resident indexes are recorded");
    const deadId = initial[0];
    state.entities.find(entity => entity.id === deadId).dead = true;
    // In-session death: the next year refills the roster with a fresh index
    // instead of resurrecting the dead identity.
    state.year += 1;
    materializeFrontierChunk(cx, cy);
    let live = residents();
    assert.equal(live.length, FRONTIER_RESIDENT_CAP, "recorded population still supplies a full live roster");
    assert.ok(live.every(entity => entity.id !== deadId), "a dead resident identity is never reused in-session");
    assert.equal(new Set(live.map(entity => entity.id)).size, FRONTIER_RESIDENT_CAP);
    assert.ok(live.some(entity => entity.id === "fr-" + cx + "-" + cy + "-resident-" + FRONTIER_RESIDENT_CAP), "the replacement uses the next deterministic index");
    assert.equal(rec.materialized.residentNextIndex, FRONTIER_RESIDENT_CAP + 1);
    // A save drops dead entities; the persisted next index keeps the dead
    // identity from coming back after reload and the next year.
    const snapshot = normalizeRegionalSnapshot(serializeRegionalState());
    const saved = snapshot.chunks[chunkId(cx, cy)].materialized;
    assert.equal(saved.residentNextIndex, FRONTIER_RESIDENT_CAP + 1, "the resident index survives the regional snapshot");
    assert.equal(saved.liveResidents, FRONTIER_RESIDENT_CAP);
    state.entities = state.entities.filter(entity => !entity.dead);
    state.year += 1;
    materializeFrontierChunk(cx, cy);
    const afterReload = residents().map(entity => entity.id).sort();
    assert.deepEqual(afterReload, live.map(entity => entity.id).sort(), "a reload does not resurrect or duplicate a resident");
    assert.ok(!afterReload.includes(deadId));
    // If every resident dies, the next year fills both slots with unused ids
    // and the ledger still carries the real population.
    for (const resident of residents()) resident.dead = true;
    state.entities = state.entities.filter(entity => !entity.dead);
    state.year += 1;
    materializeFrontierChunk(cx, cy);
    const replaced = residents().map(entity => entity.id).sort();
    assert.equal(replaced.length, FRONTIER_RESIDENT_CAP);
    assert.equal(new Set(replaced).size, FRONTIER_RESIDENT_CAP);
    assert.ok(replaced.every(id => !initial.includes(id) && !afterReload.includes(id)), "replacement residents never reuse any earlier identity");
    assert.ok(rec.population >= FRONTIER_RESIDENT_CAP, "the regional population never drops below its live residents");
    assert.equal(rec.materialized.liveResidents, FRONTIER_RESIDENT_CAP);
    assert.equal(rec.materialized.residentNextIndex, FRONTIER_RESIDENT_CAP * 2 + 1);
});

test("an older materialised chunk without residents backfills its recorded population once", () => {
    setupRealm();
    const { cx, cy } = findDryChunk();
    revealFrontierArea(cx * CHUNK_SIZE + 16, cy * CHUNK_SIZE + 16, 24);
    const rec = ensureRegionalChunk(cx, cy, state.year);
    rec.lastYear = state.year;
    rec.population = 9;
    materializeFrontierChunk(cx, cy);
    const before = state.entities.filter(entity => entity.type === TYPE.VILLAGER && entity.materializedChunk === chunkId(cx, cy)).length;
    assert.equal(before, FRONTIER_RESIDENT_CAP);
    // Simulate a save written before residents were materialised: the marker
    // stays, but its live units are gone.
    state.entities = state.entities.filter(entity => !(entity.type === TYPE.VILLAGER && entity.materializedChunk === chunkId(cx, cy)));
    rec.materialized.liveResidents = 0;
    rec.materialized.residentRoster = false;
    resetFrontierMaterializationQueue();
    assert.equal(queueFrontierMaterialization(cx, cy), true, "a resident-less materialised old save is queued for backfill");
    materializeFrontierChunk(cx, cy);
    const restored = state.entities.filter(entity => !entity.dead && entity.type === TYPE.VILLAGER && entity.materializedChunk === chunkId(cx, cy));
    assert.equal(restored.length, FRONTIER_RESIDENT_CAP, "the old save receives its recorded residents once");
    assert.equal(new Set(restored.map(entity => entity.id)).size, FRONTIER_RESIDENT_CAP);
    resetFrontierMaterializationQueue();
    assert.equal(queueFrontierMaterialization(cx, cy), false, "a ready resident roster is not materialised twice");
});
