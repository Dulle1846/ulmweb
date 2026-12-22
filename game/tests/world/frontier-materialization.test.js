// Living frontier materialisation — the regional ledger resolves into real
// playable buildings, seats, roads, forest/resources and interactive polities.
import test from "node:test";
import assert from "node:assert/strict";
import { resetState, state } from "../../js/core/state.js";
import { TYPE } from "../../js/core/types.js";
import { createFrontierState, revealFrontierArea, sampleFrontier } from "../../js/world/frontier.js";
import { createDiplomacyState } from "../../js/systems/diplomacy.js";
import { createMarketState } from "../../js/systems/market.js";
import {
    initializeSettlementOwners, serializeSettlementOwners, restoreSettlementOwners, syncSettlementSeats,
} from "../../js/systems/settlement-owners.js";
import { initializeCityForRealm } from "../../js/systems/logistics.js";
import { canSpawnEntity, spawnEntity } from "../../js/world/entities.js";
import { isOperational } from "../../js/systems/construction.js";
import { chunkBaseline, ensureRegionalChunk, getRegionalChunk, normalizeRegionalSnapshot, restoreRegionalState, serializeRegionalState, validateRegionalSnapshot } from "../../js/systems/regional-simulation.js";
import {
    advanceFrontierMaterialization, FRONTIER_RESIDENT_CAP, FRONTIER_ZUG_COST, frontierMaterializationSnapshot,
    materializeFrontierChunk, queueFrontierMaterialization, resetFrontierMaterializationQueue, sponsorFrontierZug,
    syncFrontierChunkToRegional,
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

function localDryTile(tx, ty) {
    const reading = sampleFrontier(tx + 0.5, ty + 0.5, state.worldOptions, { ground: true });
    const sea = Number(reading.sea) || Number(state.seaLevel) || 0.33;
    return (Number(reading.h) || 0) >= sea + 0.006 && (Number(reading.river) || 0) <= 0.45 && (Number(reading.lake) || 0) <= 0.3;
}

test("a chunk with one free dry resident tile spawns one resident and leaves the roster open for the next arrival", () => {
    setupRealm();
    const map = ensureWorldMap();
    const { cx, cy } = findDryChunk();
    revealFrontierArea(cx * CHUNK_SIZE + 16, cy * CHUNK_SIZE + 16, 24);
    const province = ensureFrontierProvinceForChunk(map, cx, cy, state.year);
    province.powerCenter.x = (cx + 1) * CHUNK_SIZE + 16;
    province.powerCenter.y = cy * CHUNK_SIZE + 16;
    const rec = ensureRegionalChunk(cx, cy, state.year);
    rec.lastYear = state.year;
    rec.population = 2;
    rec.prosperity = 20;
    const baseline = chunkBaseline(cx, cy);
    const originX = Math.floor(baseline.site.x), originY = Math.floor(baseline.site.y);
    assert.ok(localDryTile(originX, originY), "fixture site tile is dry");
    const offsets = [[4, 0], [-4, 0], [0, 4], [0, -4], [4, 4], [-4, 4], [4, -4], [-4, -4], [2, 0], [-2, 0], [0, 2], [0, -2]];
    let second = null;
    for (const [dx, dy] of offsets) {
        const tx = originX + dx, ty = originY + dy;
        if (tx < cx * CHUNK_SIZE || ty < cy * CHUNK_SIZE || tx >= (cx + 1) * CHUNK_SIZE || ty >= (cy + 1) * CHUNK_SIZE) continue;
        if (!localDryTile(tx, ty)) continue;
        second = { x: tx, y: ty };
        break;
    }
    assert.ok(second, "fixture has a second dry candidate tile");
    // Real 1x1 towers block every dry tile except the origin. The second dry
    // candidate stays blocked until the later materialisation frees it.
    const ox = cx * CHUNK_SIZE, oy = cy * CHUNK_SIZE;
    for (let y = oy; y < oy + CHUNK_SIZE; y++) {
        for (let x = ox; x < ox + CHUNK_SIZE; x++) {
            if (x === originX && y === originY) continue;
            if (!localDryTile(x, y)) continue;
            const tower = spawnEntity(x, y, TYPE.TOWER);
            assert.ok(tower, "dry blocker tower spawned at " + x + ":" + y);
            tower.construction = null;
        }
    }
    const materialized = materializeFrontierChunk(cx, cy);
    const residents = () => state.entities.filter(entity => !entity.dead && entity.type === TYPE.VILLAGER &&
        entity.materializedRole === "resident" && entity.materializedChunk === chunkId(cx, cy));
    assert.equal(materialized.buildings.length, 0, "non-court low-population chunk plans no freestanding building");
    assert.equal(residents().length, 1, "only the one free dry tile receives a resident");
    assert.equal(materialized.liveResidents, 1);
    assert.equal(materialized.residentRoster, false, "roster stays open while a recorded resident is still missing");
    assert.equal(materialized.residentNextIndex, 1, "only the successfully spawned index is consumed");
    const first = residents()[0];
    assert.equal(first.id, "fr-" + cx + "-" + cy + "-resident-0");
    assert.equal(Math.floor(first.x), originX);
    assert.equal(Math.floor(first.y), originY);
    const blocker = state.entities.find(entity => entity.type === TYPE.TOWER && !entity.dead &&
        Math.floor(entity.x) === second.x && Math.floor(entity.y) === second.y);
    assert.ok(blocker, "second dry tile has its temporary blocker");
    blocker.dead = true;
    state.buildingCollisionVersion += 1;
    const retried = materializeFrontierChunk(cx, cy);
    const live = residents();
    assert.equal(live.length, 2, "the missing resident arrives on the next materialisation");
    assert.equal(retried.residentRoster, true);
    assert.equal(retried.residentNextIndex, 2);
    assert.equal(retried.buildings.length, 0, "the same-year retry did not replan the settlement");
    assert.equal(new Set(live.map(entity => entity.id)).size, 2, "resident identities stay unique");
    const tiles = live.map(entity => Math.floor(entity.x) + ":" + Math.floor(entity.y));
    assert.equal(new Set(tiles).size, 2, "no two residents share a tile");
    assert.ok(live.some(entity => entity.id === "fr-" + cx + "-" + cy + "-resident-1"));
    for (const tile of tiles) {
        assert.equal(state.entities.filter(entity => !entity.dead && entity.type === TYPE.VILLAGER &&
            Math.floor(entity.x) + ":" + Math.floor(entity.y) === tile).length, 1, "one villager per tile");
    }
});

test("a spawn blocked by the entity cap keeps the roster open and retries when a slot frees", () => {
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
    let spawnedDummies = 0;
    while (canSpawnEntity(TYPE.VILLAGER) && spawnedDummies < 500) {
        const villager = spawnEntity(4 + (spawnedDummies % 8), 4 + Math.floor(spawnedDummies / 8) % 8, TYPE.VILLAGER);
        if (!villager) break;
        spawnedDummies += 1;
    }
    assert.equal(canSpawnEntity(TYPE.VILLAGER), false, "mobile entity cap is full before materialisation");
    const materialized = materializeFrontierChunk(cx, cy);
    const residents = () => state.entities.filter(entity => !entity.dead && entity.type === TYPE.VILLAGER &&
        entity.materializedRole === "resident" && entity.materializedChunk === chunkId(cx, cy));
    assert.ok(materialized.buildings.length >= 3, "court buildings still materialise while the mobile cap is full");
    assert.equal(materialized.liveResidents, 0);
    assert.equal(materialized.residentRoster, false, "blocked spawns never mark the roster complete");
    assert.equal(materialized.residentNextIndex, 0, "blocked spawns consume no resident index");
    const buildingIds = materialized.buildings.map(row => row.id);
    assert.equal(queueFrontierMaterialization(cx, cy), false, "cap-blocked roster waits instead of spinning the visible queue");
    const dummies = state.entities.filter(entity => !entity.dead && entity.type === TYPE.VILLAGER && entity.materializedRole !== "resident").slice(0, 2);
    assert.equal(dummies.length, 2);
    for (const dummy of dummies) dummy.dead = true;
    assert.equal(canSpawnEntity(TYPE.VILLAGER), true);
    assert.equal(queueFrontierMaterialization(cx, cy), true, "an incomplete roster requeues once a slot frees");
    let processed = 0, slices = 0;
    while (processed === 0 && slices < 12) {
        processed += advanceFrontierMaterialization(4);
        slices += 1;
    }
    assert.ok(processed >= 1, "visible queue retries the incomplete roster");
    const live = residents();
    assert.equal(live.length, FRONTIER_RESIDENT_CAP, "both recorded residents arrive after cap slots free");
    assert.equal(materialized.residentRoster, true);
    assert.equal(materialized.residentNextIndex, FRONTIER_RESIDENT_CAP);
    assert.deepEqual(materialized.buildings.map(row => row.id), buildingIds, "retry does not replan or duplicate court buildings");
    assert.equal(new Set(live.map(entity => entity.id)).size, FRONTIER_RESIDENT_CAP);
    assert.equal(new Set(live.map(entity => Math.floor(entity.x) + ":" + Math.floor(entity.y))).size, FRONTIER_RESIDENT_CAP);
    assert.equal(queueFrontierMaterialization(cx, cy), false, "a completed roster leaves the queue quiet");
});

test("a population-0 frontier chunk gains a paid Crown Zug resident, records migration and finishes a site", () => {
    setupRealm();
    state.isPaused = false;
    state.seasonIndex = 0;
    state.resources = { wood: 9000, stone: 9000, gold: 9000, food: 9000 };
    const map = ensureWorldMap();
    const { cx, cy } = findDryChunk();
    revealFrontierArea(cx * CHUNK_SIZE + 16, cy * CHUNK_SIZE + 16, 24);
    const province = ensureFrontierProvinceForChunk(map, cx, cy, state.year);
    province.powerCenter.x = (cx + 1) * CHUNK_SIZE + 16;
    province.powerCenter.y = cy * CHUNK_SIZE + 16;
    const rec = ensureRegionalChunk(cx, cy, state.year);
    rec.lastYear = state.year;
    rec.population = 0;
    rec.prosperity = 20;
    const result = materializeFrontierChunk(cx, cy);
    assert.equal(state.entities.filter(entity => !entity.dead && entity.type === TYPE.VILLAGER).length, 0, "zero recorded population starts with zero units");
    assert.equal(result.liveResidents, 0);
    assert.equal(result.residentRoster, true, "an empty roster is complete only because it has no required residents");
    const site = result.site || { x: cx * CHUNK_SIZE + 16, y: cy * CHUNK_SIZE + 16 };
    const keep = spawnEntity(site.x, site.y, TYPE.KEEP);
    assert.ok(keep, "supplying keep spawned for the tent delivery test");
    initializeCityForRealm({ seedWarehouse: true });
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
    assert.ok(placed, "a frontier tent can be placed on a free dry tile: " + [...reasons].join(", "));
    const tent = placed.entity;
    state.tick = 12;
    for (let step = 0; step < 12; step++) {
        const need = getStageNeed(tent);
        if (need) tent.construction.delivered[need.good] = need.quantity;
        updateConstruction();
    }
    assert.equal(tent.construction.stage, 0, "construction cannot start without residents");
    assert.equal(tent.construction.reason, "WAITING FOR BUILDERS");
    assert.equal(state.entities.filter(entity => !entity.dead && entity.type === TYPE.VILLAGER).length, 0, "placing the site spawned no free settler");
    state.resources.gold = 0;
    const poor = sponsorFrontierZug(province.id);
    assert.equal(poor.ok, false);
    assert.equal(poor.reason, "not-enough-gold");
    state.resources.gold = 9000;
    assert.equal(state.entities.filter(entity => !entity.dead && entity.type === TYPE.VILLAGER).length, 0, "a refused Zug creates no unit");
    assert.equal(rec.migrated, 0);
    const goldBefore = state.resources.gold, foodBefore = state.resources.food, populationBefore = rec.population;
    const zug = sponsorFrontierZug(province.id);
    assert.equal(zug.ok, true, zug.reason);
    assert.equal(zug.chunkId, chunkId(cx, cy));
    assert.equal(state.resources.gold, goldBefore - FRONTIER_ZUG_COST.gold, "the Zug deducts its visible gold cost");
    assert.equal(state.resources.food, foodBefore - FRONTIER_ZUG_COST.food, "the Zug deducts its visible food cost");
    const residents = () => state.entities.filter(entity => !entity.dead && entity.type === TYPE.VILLAGER &&
        entity.materializedRole === "resident" && entity.materializedChunk === chunkId(cx, cy));
    assert.equal(residents().length, 1, "exactly one paid resident arrives");
    const resident = residents()[0];
    assert.equal(resident.id, zug.residentId);
    assert.equal(resident.civicOrigin, "paid-zug");
    assert.equal(resident.materializedRole, "resident");
    assert.equal(resident.materializedChunk, chunkId(cx, cy));
    assert.match(resident.id, /^fr--?\d+--?\d+-resident-\d+$/);
    assert.equal(rec.population, populationBefore + 1, "the paid resident joins the recorded population");
    assert.equal(rec.migrated, 1);
    assert.equal(rec.materialized.liveResidents, 1);
    assert.equal(rec.materialized.residentRoster, true);
    const migrations = state.regional.migrations || [];
    assert.ok(migrations.some(row => row.from === "crown-zug" && row.to === chunkId(cx, cy) && row.species === "settlers" && row.count === 1), "the Zug is recorded in the regional migration ledger");
    assert.ok(province.history.some(row => row.kind === "frontier-zug"), "province history records the Zug");
    assert.ok(map.history.some(row => row.kind === "frontier-zug" && row.summary.includes(chunkId(cx, cy))), "world history records the Zug");
    assert.equal(validateWorldMapSnapshot(getWorldMapSnapshot()), true);
    assert.equal(tent.construction.stage, 0, "the paid resident still has to finish the real stages");
    for (let step = 0; step < 90 && tent.construction.stage < 3; step++) {
        state.tick += 2;
        const need = getStageNeed(tent);
        if (need) tent.construction.delivered[need.good] = need.quantity;
        updateConstruction();
    }
    assert.equal(tent.construction.stage, 3, "the frontier site completes after the paid Zug arrives");
    assert.equal(isOperational(tent), true);
    assert.equal(resident.workplace, tent, "the paid resident is the real builder");
    assert.equal(state.entities.filter(entity => !entity.dead && entity.type === TYPE.VILLAGER).length, 1, "completing the site created no extra settler");
    // Unload folds the live resident into the ledger; save/restore keeps the
    // paid resident, the finished site, migration row and Zug history once.
    syncFrontierChunkToRegional(cx, cy);
    const savedRegional = serializeRegionalState();
    const savedOwners = serializeSettlementOwners();
    const savedEntities = JSON.parse(JSON.stringify(state.entities));
    const savedRoads = JSON.parse(JSON.stringify(state.roads));
    const savedMap = JSON.parse(JSON.stringify(map));
    const savedId = resident.id;
    setupRealm();
    restoreRegionalState(JSON.parse(JSON.stringify(savedRegional)));
    restoreSettlementOwners(JSON.parse(JSON.stringify(savedOwners)));
    state.entities = savedEntities;
    state.buildingCollisionVersion = 0;
    state.roads = savedRoads;
    state.worldMap = savedMap;
    const restoredResidents = state.entities.filter(entity => !entity.dead && entity.type === TYPE.VILLAGER &&
        entity.materializedRole === "resident" && entity.materializedChunk === chunkId(cx, cy));
    assert.deepEqual(restoredResidents.map(entity => entity.id), [savedId], "the paid resident survives reload exactly once");
    assert.equal(restoredResidents[0].civicOrigin, "paid-zug");
    const restoredTent = state.entities.find(entity => entity.id === tent.id);
    assert.ok(restoredTent && restoredTent.construction.stage === 3 && isOperational(restoredTent), "the completed site survives reload");
    const restoredRec = state.regional.chunks[chunkId(cx, cy)];
    assert.equal(restoredRec.materialized.liveResidents, 1);
    assert.ok((state.regional.migrations || []).some(row => row.from === "crown-zug" && row.to === chunkId(cx, cy)), "the Zug migration survives reload");
    assert.equal(validateRegionalSnapshot(JSON.parse(JSON.stringify(savedRegional))), true);
    materializeFrontierChunk(cx, cy);
    assert.equal(state.entities.filter(entity => entity.id === savedId).length, 1, "revisiting the saved chunk does not duplicate the paid resident");
    assert.equal(state.entities.filter(entity => !entity.dead && entity.type === TYPE.VILLAGER).length, 1, "revisiting the saved chunk loses no resident");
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

test("a resident killed during the same year is replaced on re-materialisation without sharing a tile", () => {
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
    const initial = residents();
    assert.equal(initial.length, FRONTIER_RESIDENT_CAP);
    const dead = initial[0];
    dead.dead = true;
    // The stored marker still names the old roster size. Readiness must follow
    // the living residents, so the same-year visit sees the missing resident.
    assert.equal(rec.materialized.liveResidents, FRONTIER_RESIDENT_CAP);
    assert.equal(rec.materialized.residentRoster, true);
    assert.equal(queueFrontierMaterialization(cx, cy), true, "the same-year death leaves the roster incomplete and queues a retry");
    let processed = 0, slices = 0;
    while (processed === 0 && slices < 12) {
        processed += advanceFrontierMaterialization(4);
        slices += 1;
    }
    assert.ok(processed >= 1, "the queued same-year retry runs without waiting for a new year");
    const live = residents();
    assert.equal(live.length, FRONTIER_RESIDENT_CAP, "the missing resident is replaced during the same year");
    assert.ok(live.every(entity => entity.id !== dead.id), "the dead resident identity is never resurrected");
    assert.ok(live.some(entity => entity.id === "fr-" + cx + "-" + cy + "-resident-" + FRONTIER_RESIDENT_CAP), "the replacement uses the next deterministic index");
    assert.equal(new Set(live.map(entity => entity.id)).size, FRONTIER_RESIDENT_CAP);
    const tiles = live.map(entity => Math.floor(entity.x) + ":" + Math.floor(entity.y));
    assert.equal(new Set(tiles).size, FRONTIER_RESIDENT_CAP, "no two residents share a tile");
    for (const tile of tiles) {
        assert.equal(state.entities.filter(entity => !entity.dead && entity.type === TYPE.VILLAGER &&
            Math.floor(entity.x) + ":" + Math.floor(entity.y) === tile).length, 1, "one live villager per tile");
    }
    assert.equal(rec.materialized.liveResidents, FRONTIER_RESIDENT_CAP);
    assert.equal(rec.materialized.residentRoster, true);
    assert.equal(rec.materialized.residentNextIndex, FRONTIER_RESIDENT_CAP + 1);
    assert.equal(queueFrontierMaterialization(cx, cy), false, "the completed roster stops retrying in the same year");
    const revisited = materializeFrontierChunk(cx, cy);
    assert.equal(residents().length, FRONTIER_RESIDENT_CAP, "a second same-year materialisation adds no duplicate");
    assert.equal(revisited.residentRoster, true);
    assert.equal(revisited.appliedYear, state.year);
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

test("an older save that marked a cap-blocked roster complete still retries its missing residents", () => {
    setupRealm();
    const { cx, cy } = findDryChunk();
    revealFrontierArea(cx * CHUNK_SIZE + 16, cy * CHUNK_SIZE + 16, 24);
    const rec = ensureRegionalChunk(cx, cy, state.year);
    rec.lastYear = state.year;
    rec.population = 9;
    materializeFrontierChunk(cx, cy);
    // Simulate a save written by the previous runtime: the roster flag was
    // stored true even when the entity cap blocked both live residents.
    state.entities = state.entities.filter(entity => !(entity.type === TYPE.VILLAGER && entity.materializedChunk === chunkId(cx, cy)));
    rec.materialized.liveResidents = 0;
    rec.materialized.residentRoster = true;
    rec.materialized.residentNextIndex = 0;
    resetFrontierMaterializationQueue();
    assert.equal(queueFrontierMaterialization(cx, cy), true, "a stale completed flag with missing residents is queued for retry");
    let processed = 0, slices = 0;
    while (processed === 0 && slices < 12) {
        processed += advanceFrontierMaterialization(4);
        slices += 1;
    }
    assert.ok(processed >= 1, "the stale completed roster is retried");
    const restored = state.entities.filter(entity => !entity.dead && entity.type === TYPE.VILLAGER && entity.materializedChunk === chunkId(cx, cy));
    assert.equal(restored.length, FRONTIER_RESIDENT_CAP, "the old save receives the missing residents");
    assert.equal(new Set(restored.map(entity => entity.id)).size, FRONTIER_RESIDENT_CAP);
    assert.equal(new Set(restored.map(entity => Math.floor(entity.x) + ":" + Math.floor(entity.y))).size, FRONTIER_RESIDENT_CAP, "recovered residents never share a tile");
    assert.equal(rec.materialized.residentRoster, true);
    assert.equal(queueFrontierMaterialization(cx, cy), false, "the repaired roster stops retrying");
});

test("a Crown Zug blocked by the resident cap does not materialise the chunk or charge", () => {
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
    const goldBefore = state.resources.gold, foodBefore = state.resources.food;
    const blocked = sponsorFrontierZug(province.id);
    assert.equal(blocked.ok, false);
    assert.equal(blocked.reason, "frontier-resident-cap");
    assert.ok(!rec.materialized, "a failed Crown Zug must not materialise the chunk as a side effect");
    assert.equal(rec.population, 9, "a failed Crown Zug leaves the regional population unchanged");
    assert.equal(state.resources.gold, goldBefore, "a failed Crown Zug charges no gold");
    assert.equal(state.resources.food, foodBefore, "a failed Crown Zug charges no food");
    assert.equal(state.entities.filter(entity => !entity.dead && entity.type === TYPE.VILLAGER && entity.materializedChunk === chunkId(cx, cy)).length, 0);
});

test("a single free dry tile stops at one resident while another villager owns the next dry tile", () => {
    setupRealm();
    const map = ensureWorldMap();
    const { cx, cy } = findDryChunk();
    revealFrontierArea(cx * CHUNK_SIZE + 16, cy * CHUNK_SIZE + 16, 24);
    const province = ensureFrontierProvinceForChunk(map, cx, cy, state.year);
    province.powerCenter.x = (cx + 1) * CHUNK_SIZE + 16;
    province.powerCenter.y = cy * CHUNK_SIZE + 16;
    const rec = ensureRegionalChunk(cx, cy, state.year);
    rec.lastYear = state.year;
    rec.population = 2;
    rec.prosperity = 20;
    const baseline = chunkBaseline(cx, cy);
    const originX = Math.floor(baseline.site.x), originY = Math.floor(baseline.site.y);
    assert.ok(localDryTile(originX, originY), "fixture site tile is dry");
    const offsets = [[4, 0], [-4, 0], [0, 4], [0, -4], [4, 4], [-4, 4], [4, -4], [-4, -4], [2, 0], [-2, 0], [0, 2], [0, -2]];
    let second = null;
    for (const [dx, dy] of offsets) {
        const tx = originX + dx, ty = originY + dy;
        if (tx < cx * CHUNK_SIZE || ty < cy * CHUNK_SIZE || tx >= (cx + 1) * CHUNK_SIZE || ty >= (cy + 1) * CHUNK_SIZE) continue;
        if (!localDryTile(tx, ty)) continue;
        second = { x: tx, y: ty };
        break;
    }
    assert.ok(second, "fixture has a second dry candidate tile");
    const ox = cx * CHUNK_SIZE, oy = cy * CHUNK_SIZE;
    for (let y = oy; y < oy + CHUNK_SIZE; y++) {
        for (let x = ox; x < ox + CHUNK_SIZE; x++) {
            if (x === originX && y === originY) continue;
            if (x === second.x && y === second.y) continue;
            if (!localDryTile(x, y)) continue;
            const tower = spawnEntity(x, y, TYPE.TOWER);
            assert.ok(tower, "dry blocker tower spawned at " + x + ":" + y);
            tower.construction = null;
        }
    }
    // A real villager already owns the only other dry tile. Only the origin
    // remains free, so the first pass must stop there and leave the roster open.
    const bystander = spawnEntity(second.x, second.y, TYPE.VILLAGER);
    assert.ok(bystander, "bystander villager spawned on the second dry tile");
    const materialized = materializeFrontierChunk(cx, cy);
    const residents = () => state.entities.filter(entity => !entity.dead && entity.type === TYPE.VILLAGER &&
        entity.materializedRole === "resident" && entity.materializedChunk === chunkId(cx, cy));
    assert.equal(residents().length, 1, "only the one free dry tile receives a resident");
    assert.equal(materialized.liveResidents, 1);
    assert.equal(materialized.residentRoster, false, "the unspawned resident keeps the roster open");
    assert.equal(materialized.residentNextIndex, 1, "only the spawned index is consumed");
    assert.equal(Math.floor(residents()[0].x), originX);
    assert.equal(Math.floor(residents()[0].y), originY);
    const bystanderTile = second.x + ":" + second.y;
    assert.equal(state.entities.filter(entity => !entity.dead && entity.type === TYPE.VILLAGER &&
        Math.floor(entity.x) + ":" + Math.floor(entity.y) === bystanderTile).length, 1, "the bystander is never overwritten");
    bystander.dead = true;
    const retried = materializeFrontierChunk(cx, cy);
    const live = residents();
    assert.equal(live.length, 2, "the deferred resident arrives when the second dry tile frees");
    assert.equal(retried.residentRoster, true);
    assert.equal(retried.residentNextIndex, 2);
    assert.equal(new Set(live.map(entity => entity.id)).size, 2, "resident identities stay unique");
    const tiles = live.map(entity => Math.floor(entity.x) + ":" + Math.floor(entity.y));
    assert.equal(new Set(tiles).size, 2, "no two residents share a dry tile");
    assert.ok(tiles.includes(bystanderTile), "the later arrival uses the freed second dry tile");
    for (const tile of tiles) {
        assert.equal(state.entities.filter(entity => !entity.dead && entity.type === TYPE.VILLAGER &&
            Math.floor(entity.x) + ":" + Math.floor(entity.y) === tile).length, 1, "one villager per tile");
    }
});

test("a partially cap-blocked roster spawns one resident, stays open and fills the remainder on a later retry", () => {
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
    let spawnedDummies = 0;
    while (canSpawnEntity(TYPE.VILLAGER) && spawnedDummies < 600) {
        const villager = spawnEntity(4 + (spawnedDummies % 8), 4 + Math.floor(spawnedDummies / 8) % 8, TYPE.VILLAGER);
        if (!villager) break;
        spawnedDummies += 1;
    }
    const dummies = state.entities.filter(entity => !entity.dead && entity.type === TYPE.VILLAGER && entity.materializedRole !== "resident");
    assert.ok(dummies.length >= 2, "fixture filled the mobile cap with ordinary villagers");
    assert.equal(canSpawnEntity(TYPE.VILLAGER), false, "mobile entity cap is full before materialisation");
    dummies[0].dead = true;
    assert.equal(canSpawnEntity(TYPE.VILLAGER), true, "exactly one mobile slot is free");
    const partial = materializeFrontierChunk(cx, cy);
    const residents = () => state.entities.filter(entity => !entity.dead && entity.type === TYPE.VILLAGER &&
        entity.materializedRole === "resident" && entity.materializedChunk === chunkId(cx, cy));
    assert.ok(partial.buildings.length >= 3, "court buildings still materialise while the mobile cap is nearly full");
    assert.equal(partial.liveResidents, 1, "the one free cap slot spawns one resident");
    assert.equal(partial.residentRoster, false, "a partial cap-blocked roster is never marked complete");
    assert.equal(partial.residentNextIndex, 1, "the unspawned resident consumes no index");
    assert.equal(residents().length, 1);
    assert.equal(canSpawnEntity(TYPE.VILLAGER), false, "the single free slot is now used");
    const saved = normalizeRegionalSnapshot(serializeRegionalState()).chunks[chunkId(cx, cy)].materialized;
    assert.equal(saved.residentRoster, false, "the open roster survives regional snapshot normalisation");
    assert.equal(saved.liveResidents, 1);
    assert.equal(saved.residentNextIndex, 1);
    assert.equal(queueFrontierMaterialization(cx, cy), false, "a full mobile cap keeps the incomplete roster waiting");
    const secondDummy = dummies.find(entity => !entity.dead);
    assert.ok(secondDummy);
    secondDummy.dead = true;
    assert.equal(canSpawnEntity(TYPE.VILLAGER), true, "a second mobile slot frees");
    assert.equal(queueFrontierMaterialization(cx, cy), true, "the open roster requeues when a slot frees");
    let processed = 0, slices = 0;
    while (processed === 0 && slices < 12) {
        processed += advanceFrontierMaterialization(4);
        slices += 1;
    }
    assert.ok(processed >= 1, "the visible queue retries the partially blocked roster");
    const live = residents();
    assert.equal(live.length, FRONTIER_RESIDENT_CAP, "the deferred resident arrives on the later materialisation");
    assert.equal(partial.residentRoster, true);
    assert.equal(partial.residentNextIndex, FRONTIER_RESIDENT_CAP);
    assert.equal(new Set(live.map(entity => entity.id)).size, FRONTIER_RESIDENT_CAP);
    assert.equal(new Set(live.map(entity => Math.floor(entity.x) + ":" + Math.floor(entity.y))).size, FRONTIER_RESIDENT_CAP);
    assert.ok(live.some(entity => entity.id === "fr-" + cx + "-" + cy + "-resident-1"), "the next deterministic index is issued once");
    assert.equal(queueFrontierMaterialization(cx, cy), false, "the repaired roster stops retrying");
});

test("a population-0 frontier chunk far from the heartland gains a paid Crown Zug builder and finishes a site", () => {
    setupRealm();
    state.isPaused = false;
    state.seasonIndex = 0;
    state.resources = { wood: 9000, stone: 9000, gold: 9000, food: 9000 };
    const map = ensureWorldMap();
    let far = null;
    for (let radius = 15; radius >= 8 && !far; radius--) {
        for (let cy = -radius; cy <= radius && !far; cy++) {
            for (let cx = -radius; cx <= radius && !far; cx++) {
                if (Math.max(Math.abs(cx), Math.abs(cy)) !== radius) continue;
                if (cx >= 0 && cx <= 4 && cy >= 0 && cy <= 4) continue;
                const row = dryChunk(cx, cy);
                if (row) far = { cx, cy, row };
            }
        }
    }
    assert.ok(far, "fixture found a dry frontier chunk far from the heartland");
    const { cx, cy } = far;
    assert.ok(Math.max(Math.abs(cx), Math.abs(cy)) >= 8 && !(cx >= 0 && cx <= 4 && cy >= 0 && cy <= 4), "chunk lies outside the legacy start rectangle");
    revealFrontierArea(cx * CHUNK_SIZE + 16, cy * CHUNK_SIZE + 16, 24);
    const province = ensureFrontierProvinceForChunk(map, cx, cy, state.year);
    province.powerCenter.x = (cx + 2) * CHUNK_SIZE + 16;
    province.powerCenter.y = cy * CHUNK_SIZE + 16;
    const rec = ensureRegionalChunk(cx, cy, state.year);
    rec.lastYear = state.year;
    rec.population = 0;
    rec.prosperity = 20;
    const result = materializeFrontierChunk(cx, cy);
    assert.ok(result, "the far population-0 chunk materialises");
    assert.equal(state.entities.filter(entity => !entity.dead && entity.type === TYPE.VILLAGER).length, 0, "zero recorded population starts with zero units");
    assert.equal(result.liveResidents, 0);
    assert.equal(result.residentRoster, true, "an empty roster is complete only because it has no required residents");
    const site = result.site || { x: cx * CHUNK_SIZE + 16, y: cy * CHUNK_SIZE + 16 };
    const keep = spawnEntity(site.x, site.y, TYPE.KEEP);
    assert.ok(keep, "supplying keep spawned in the far chunk for the tent delivery test");
    initializeCityForRealm({ seedWarehouse: true });
    let placed = null;
    const reasons = new Set();
    for (let radius = 0; radius <= 16 && !placed; radius++) {
        for (let oy = -radius; oy <= radius && !placed; oy++) for (let ox = -radius; ox <= radius && !placed; ox++) {
            if (Math.max(Math.abs(ox), Math.abs(oy)) !== radius) continue;
            const tx = site.x + ox, ty = site.y + oy;
            if (tx < cx * CHUNK_SIZE || ty < cy * CHUNK_SIZE || tx >= (cx + 1) * CHUNK_SIZE || ty >= (cy + 1) * CHUNK_SIZE) continue;
            if (!localDryTile(tx, ty)) continue;
            const candidate = placeDirectBuilding(TYPE.TENT, tx, ty);
            if (candidate.ok) placed = candidate;
            else reasons.add(candidate.reason || "unknown");
        }
    }
    assert.ok(placed, "a frontier tent can still be placed in the far chunk: " + [...reasons].join(", "));
    const tent = placed.entity;
    assert.equal(Math.floor(tent.x / CHUNK_SIZE), cx);
    assert.equal(Math.floor(tent.y / CHUNK_SIZE), cy);
    state.tick = 12;
    for (let step = 0; step < 12; step++) {
        const need = getStageNeed(tent);
        if (need) tent.construction.delivered[need.good] = need.quantity;
        updateConstruction();
    }
    assert.equal(tent.construction.stage, 0, "construction cannot start without residents");
    assert.equal(tent.construction.reason, "WAITING FOR BUILDERS");
    assert.equal(state.entities.filter(entity => !entity.dead && entity.type === TYPE.VILLAGER).length, 0, "placing the far site spawned no free settler");
    const goldBefore = state.resources.gold, foodBefore = state.resources.food;
    const zug = sponsorFrontierZug(province.id);
    assert.equal(zug.ok, true, zug.reason);
    assert.equal(zug.chunkId, chunkId(cx, cy), "the paid Zug targets the far chunk holding the waiting site");
    assert.equal(state.resources.gold, goldBefore - FRONTIER_ZUG_COST.gold);
    assert.equal(state.resources.food, foodBefore - FRONTIER_ZUG_COST.food);
    const residents = () => state.entities.filter(entity => !entity.dead && entity.type === TYPE.VILLAGER &&
        entity.materializedRole === "resident" && entity.materializedChunk === chunkId(cx, cy));
    assert.equal(residents().length, 1, "exactly one paid resident arrives in the far chunk");
    const resident = residents()[0];
    assert.equal(resident.id, zug.residentId);
    assert.equal(resident.civicOrigin, "paid-zug");
    assert.ok((state.regional.migrations || []).some(row => row.from === "crown-zug" && row.to === chunkId(cx, cy)), "the far Zug is recorded in the migration ledger");
    for (let step = 0; step < 120 && tent.construction.stage < 3; step++) {
        state.tick += 2;
        const need = getStageNeed(tent);
        if (need) tent.construction.delivered[need.good] = need.quantity;
        updateConstruction();
    }
    assert.equal(tent.construction.stage, 3, "the far frontier site completes after the paid Zug arrives");
    assert.equal(isOperational(tent), true);
    assert.equal(resident.workplace, tent, "the paid resident is the real builder");
    assert.equal(state.entities.filter(entity => !entity.dead && entity.type === TYPE.VILLAGER).length, 1, "completing the far site created no extra settler");
    syncFrontierChunkToRegional(cx, cy);
    materializeFrontierChunk(cx, cy);
    assert.equal(residents().length, 1, "revisiting the far chunk keeps the paid resident once");
    assert.equal(state.entities.filter(entity => entity.id === resident.id).length, 1, "the paid resident is never duplicated");
});
