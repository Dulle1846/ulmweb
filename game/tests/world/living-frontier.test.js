import test from "node:test";
import assert from "node:assert/strict";
import { resetState, state } from "../../js/core/state.js";
import { TYPE } from "../../js/core/types.js";
import { createFrontierState, revealFrontierArea, setFrontierExploredAt } from "../../js/world/frontier.js";
import { createDiplomacyState } from "../../js/systems/diplomacy.js";
import { createMarketState } from "../../js/systems/market.js";
import {
    initializeSettlementOwners, restoreSettlementOwners, serializeSettlementOwners, syncSettlementSeats,
} from "../../js/systems/settlement-owners.js";
import { clearRouteCache, hasOverlandRoute, initializeCityForRealm, routeCacheStats } from "../../js/systems/logistics.js";
import { canPlaceBuilding, cancelConstruction, getStageNeed, placeDirectBuilding, updateConstruction } from "../../js/systems/construction.js";
import { spawnEntity } from "../../js/world/entities.js";
import {
    chunkBaseline, ensureRegionalChunk, materializeRegionalChunk, normalizeRegionalSnapshot, restoreRegionalState,
} from "../../js/systems/regional-simulation.js";
import { FRONTIER_RESIDENT_CAP, materializeFrontierChunk } from "../../js/systems/frontier-materialization.js";
import {
    extractStone, generateResourceGeography, getForestStockAt, getFrontierResourceNodeAt,
    getResourceNodeAt, harvestForest, plantForestAt,
} from "../../js/systems/resource-geography.js";
import { forestProductsAt, gatherForestProducts } from "../../js/systems/forest-gathering.js";
import { fellTreeAt, treeFellingAvailability, treeVegetationParcelAt } from "../../js/systems/tree-vegetation.js";
import {
    clearChunkRouteCache, chunkNavStats, describeChunkRoute, findChunkRoute, globalTerrainStep,
} from "../../js/simulation/chunk-navigation.js";
import {
    clearRoadNetworkCache, buildRoadNetwork, describeRoadNetwork, planRoadNetwork, restoreRoadRoutes, roadTilesForRoute,
} from "../../js/systems/road-network.js";
import { isBridgeWater, placeBridge, placeRoad, restoreRoads, roadStructureAt, serializeRoads } from "../../js/systems/roads.js";
import { clearPathCache, findPath, getPathCacheStats, isWalkable, rebuildBlockedBuildingTiles } from "../../js/simulation/villagers.js";
import {
    ensureWorldMap, getWorldMapSnapshot, normalizeWorldMapSnapshot, updateWorldMap, validateWorldMapSnapshot,
} from "../../js/systems/world-map.js";
import {
    discoverFrontierPolities, frontierKingdomsSnapshot, frontierProvincesSnapshot, updateFrontierPolities,
    validateFrontierProvincesSnapshot,
} from "../../js/systems/frontier-polities.js";

// Deterministic landmarks for seed 424242. Sites are resolved after setup()
// because chunk baselines read the active seed and world options.
const BRIDGE_TILE = { x: -210, y: -256 };
const DEEP_SEA_TILE = { x: -202, y: -254 };
const PASS_TILE = { x: 1344, y: 704 };
// Lake shore sample with lake 0.138: bridgeable under the shared crossing rule,
// though the old router threshold (0.3) wrongly treated it as open water.
const LAKE_TILE = { x: 744, y: -356 };
let SITES = null;

function setupFrontier() {
    resetState();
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
    state.resources = { wood: 9000, stone: 9000, gold: 9000, food: 9000 };
    state.statistics = { totalRoadTilesBuilt: 0 };
    state.worldMap = null;
    initializeSettlementOwners();
    clearChunkRouteCache();
    clearRoadNetworkCache();
    SITES = {
        start: chunkBaseline(5, 0).site,
        mid: chunkBaseline(5, 2).site,
        far: chunkBaseline(0, 5).site,
    };
}

function exploreChunk(cx, cy) {
    revealFrontierArea(cx * 32 + 16, cy * 32 + 16, 24);
}

test("global router finds signed-coordinate routes across unloaded chunks and caches them", () => {
    setupFrontier();
    const route = findChunkRoute(SITES.start.x + 0.5, SITES.start.y + 0.5, SITES.far.x + 0.5, SITES.far.y + 0.5);
    assert.equal(route.ok, true, "dry frontier sites must connect without loading their chunks");
    assert.ok(route.distance > 150, "the route spans many chunks");
    assert.ok(route.chunks.length >= 8, "the route reports every chunk it crosses");
    assert.ok(route.chunks.some(row => row.key === "5,0"));
    assert.ok(route.chunks.some(row => row.key === "0,5"));
    assert.ok(route.points.length > 2);
    const described = describeChunkRoute(SITES.start.x + 0.5, SITES.start.y + 0.5, SITES.far.x + 0.5, SITES.far.y + 0.5);
    assert.equal(described.ok, true);
    assert.equal(described.chunks, route.chunks.length);
    assert.equal(described.distance, route.distance);
    assert.ok(chunkNavStats().hits >= 1, "repeated route requests use the bounded cache");
    const again = findChunkRoute(SITES.start.x + 0.5, SITES.start.y + 0.5, SITES.far.x + 0.5, SITES.far.y + 0.5);
    assert.deepEqual(again.points, route.points, "cached routes are byte-identical");

    const negativeSite = chunkBaseline(-12, -12).site;
    const negative = findChunkRoute(negativeSite.x + 0.5, negativeSite.y + 0.5, negativeSite.x + 9.5, negativeSite.y + 4.5);
    assert.equal(negative.ok, true, "signed negative coordinates are first-class world tiles");
    assert.ok(negative.points.some(point => point.x < 0 && point.y < 0));
    assert.equal(findChunkRoute(2_000_000, 0, 0, 0).reason, "OUTSIDE_WORLD");
    assert.equal(findChunkRoute(0, 0, 0, 0).ok, true, "an in-tile route is an empty success");
});

test("global terrain steps classify forest paths, passes and bridge-only river crossings", () => {
    setupFrontier();
    const forest = globalTerrainStep(SITES.start.x + 0.5, SITES.start.y + 0.5);
    assert.equal(forest.ok, true);
    assert.equal(forest.forest, true);
    assert.ok(forest.cost > 1, "forest paths cost more than open meadow");
    const crossing = globalTerrainStep(BRIDGE_TILE.x + 0.5, BRIDGE_TILE.y + 0.5);
    assert.equal(crossing.ok, true);
    assert.equal(crossing.bridge, true);
    assert.equal(crossing.water, false);
    const noBridge = globalTerrainStep(BRIDGE_TILE.x + 0.5, BRIDGE_TILE.y + 0.5, { allowBridges: false });
    assert.equal(noBridge.ok, false, "river crossings are only passable when bridges are allowed");
    assert.equal(noBridge.water, true);
    const pass = globalTerrainStep(PASS_TILE.x + 0.5, PASS_TILE.y + 0.5);
    assert.equal(pass.ok, true);
    assert.equal(pass.pass, true, "the seeded frontier exposes mountain terrain");
    assert.ok(pass.cost > forest.cost, "mountain passes cost more than lowland forest");
    assert.equal(describeChunkRoute(PASS_TILE.x + 0.5, PASS_TILE.y + 0.5, PASS_TILE.x + 6.5, PASS_TILE.y + 2.5).ok, true, "routes cross mountain terrain");
    const doublePass = describeChunkRoute(PASS_TILE.x + 0.5, PASS_TILE.y + 0.5, PASS_TILE.x + 80.5, PASS_TILE.y + 0.5);
    assert.equal(doublePass.ok, true);
    assert.equal(doublePass.passes, 2, "each separate mountain pass crossing is counted");
});

test("bridges persist across save/restore and open sea stays closed", () => {
    setupFrontier();
    exploreChunk(Math.floor(BRIDGE_TILE.x / 32), Math.floor(BRIDGE_TILE.y / 32));
    assert.equal(isWalkable(BRIDGE_TILE.x + 0.5, BRIDGE_TILE.y + 0.5), false, "unbridged water blocks walkers");
    const built = placeBridge(BRIDGE_TILE.x, BRIDGE_TILE.y, "gravel");
    assert.equal(built.ok, true);
    assert.equal(built.structure, "bridge");
    assert.equal(roadStructureAt(BRIDGE_TILE.x, BRIDGE_TILE.y), "bridge");
    assert.equal(isWalkable(BRIDGE_TILE.x + 0.5, BRIDGE_TILE.y + 0.5), true, "a built bridge is walkable over water");
    assert.equal(placeBridge(BRIDGE_TILE.x, BRIDGE_TILE.y, "gravel").ok, false);
    const saved = serializeRoads();
    assert.equal(saved.tiles[BRIDGE_TILE.x + ":" + BRIDGE_TILE.y].structure, "bridge");
    state.roads = null;
    restoreRoads(saved);
    assert.equal(roadStructureAt(BRIDGE_TILE.x, BRIDGE_TILE.y), "bridge");
    assert.equal(serializeRoads().tiles[BRIDGE_TILE.x + ":" + BRIDGE_TILE.y].structure, "bridge", "bridge tag survives round-trip");
    exploreChunk(Math.floor(DEEP_SEA_TILE.x / 32), Math.floor(DEEP_SEA_TILE.y / 32));
    const deep = placeBridge(DEEP_SEA_TILE.x, DEEP_SEA_TILE.y, "gravel");
    assert.equal(deep.ok, false);
    assert.match(deep.reason, /sea/i);
    assert.equal(isBridgeWater(0.329, 0.33, 0, 0), false, "shallow open sea without a river or lake is not bridgeable");
    assert.equal(isBridgeWater(0.32, 0.33, 0, 0.2), true, "river and lake shores share one crossing rule");
});

test("a built lake bridge is crossable by both local walkers and the global router", () => {
    setupFrontier();
    exploreChunk(Math.floor(LAKE_TILE.x / 32), Math.floor(LAKE_TILE.y / 32));
    const stepBefore = globalTerrainStep(LAKE_TILE.x + 0.5, LAKE_TILE.y + 0.5);
    assert.equal(stepBefore.bridge, true, "the shared crossing rule marks the lake shore as bridgeable");
    assert.equal(isWalkable(LAKE_TILE.x + 0.5, LAKE_TILE.y + 0.5), false, "unbridged lake water still blocks walkers");
    const built = placeBridge(LAKE_TILE.x, LAKE_TILE.y, "gravel");
    assert.equal(built.ok, true, built.reason);
    assert.equal(isWalkable(LAKE_TILE.x + 0.5, LAKE_TILE.y + 0.5), true, "a built lake bridge is walkable");
    const route = planRoadNetwork(LAKE_TILE.x - 1.5, LAKE_TILE.y + 0.5, LAKE_TILE.x + 1.5, LAKE_TILE.y + 0.5, { type: "gravel" });
    assert.equal(route.ok, true, route.reason);
    assert.equal(route.bridges >= 1, true);
});

test("road network builder enforces exploration, connects chunks and restores the same persisted network", () => {
    setupFrontier();
    const sx = SITES.start.x + 0.5, sy = SITES.start.y + 0.5, tx = SITES.far.x + 0.5, ty = SITES.far.y + 0.5;
    const plan = planRoadNetwork(sx, sy, tx, ty, { type: "gravel" });
    assert.equal(plan.ok, true);
    assert.ok(plan.tiles.length > 60);
    assert.ok(plan.chunks.length >= 8, "the planned road crosses many chunks");
    const truncated = buildRoadNetwork(sx, sy, tx, ty, { type: "gravel", maxTiles: 10 });
    assert.equal(truncated.ok, false, "an oversized route is refused, never silently shortened");
    assert.equal(truncated.reason, "ROUTE_TOO_LONG");
    assert.equal(truncated.built, 0);
    assert.equal(truncated.truncated, true);
    assert.equal(Object.keys(serializeRoads().tiles).length, 0, "no partial road is laid before the refusal");
    const tiles = roadTilesForRoute(plan.route);
    assert.equal(tiles.length, plan.tiles.length);
    for (let i = 1; i < tiles.length; i++) {
        assert.ok(Math.max(Math.abs(tiles[i].x - tiles[i - 1].x), Math.abs(tiles[i].y - tiles[i - 1].y)) <= 1, "road tiles stay 8-connected");
    }
    const refused = buildRoadNetwork(sx, sy, tx, ty, { type: "gravel" });
    assert.equal(refused.ok, false);
    assert.equal(refused.built, 0);
    assert.match(refused.reason, /Explore/i, "roads cannot be built into unexplored frontier");
    for (const tile of plan.tiles) setFrontierExploredAt(tile.x, tile.y, true);
    for (const tile of plan.tiles) exploreChunk(Math.floor(tile.x / 32), Math.floor(tile.y / 32));
    const built = buildRoadNetwork(sx, sy, tx, ty, { type: "gravel" });
    assert.equal(built.ok, true, built.reason);
    assert.equal(built.built, plan.tiles.length);
    assert.ok(built.forestPaths > 0, "the route records forest paths");
    const described = describeRoadNetwork();
    assert.equal(described.tiles, plan.tiles.length);
    assert.equal(described.connected, true);
    assert.equal(described.components, 1);
    assert.ok(described.chunks >= 8);
    assert.ok(described.crossChunkEdges >= 6, "road edges cross chunk borders");
    assert.ok(described.farTiles > 0, "road tiles exist outside the original map rectangle");
    assert.equal(described.structures["forest-path"] + described.structures["mountain-pass"] + described.structures.bridge + described.structures.road, described.tiles);
    const saved = serializeRoads();
    state.roads = null;
    restoreRoads(saved);
    const restored = restoreRoadRoutes();
    assert.equal(restored.tiles, described.tiles, "routes are restored from the same road ledger");
    assert.equal(restored.connected, true);
    assert.equal(restored.crossChunkEdges, described.crossChunkEdges);
    assert.equal(restored.revision, described.revision);
});

test("road builder raises real bridges over a frontier river and restores their structure", () => {
    setupFrontier();
    const west = { x: -509, y: -1181 }, east = { x: -484, y: -1181 };
    const plan = planRoadNetwork(west.x + 0.5, west.y + 0.5, east.x + 0.5, east.y + 0.5, { type: "gravel" });
    assert.equal(plan.ok, true, plan.reason);
    assert.ok(plan.bridges >= 1, "the planned crossing includes river bridges");
    for (const tile of plan.tiles) revealFrontierArea(tile.x, tile.y, 2);
    const built = buildRoadNetwork(west.x + 0.5, west.y + 0.5, east.x + 0.5, east.y + 0.5, { type: "gravel" });
    assert.equal(built.ok, true, built.reason);
    assert.ok(built.bridges >= 1, "the built road records its bridges");
    const bridgeTiles = plan.tiles.filter(tile => tile.structure === "bridge");
    assert.ok(bridgeTiles.length >= 1);
    for (const tile of bridgeTiles) {
        assert.equal(roadStructureAt(tile.x, tile.y), "bridge");
        assert.equal(isWalkable(tile.x + 0.5, tile.y + 0.5), true, "a built river bridge is walkable");
    }
    const described = describeRoadNetwork();
    assert.equal(described.connected, true);
    assert.equal(described.structures.bridge, bridgeTiles.length, "the bridge count matches the persisted tiles");
    const saved = serializeRoads();
    state.roads = null;
    restoreRoads(saved);
    assert.equal(describeRoadNetwork().structures.bridge, bridgeTiles.length, "bridges survive save and restore");
    for (const tile of bridgeTiles) assert.equal(serializeRoads().tiles[tile.x + ":" + tile.y].structure, "bridge");
});

test("villagers path across chunk borders, respect far buildings and walk built bridges", () => {
    setupFrontier();
    clearPathCache();
    const sx = SITES.start.x + 0.5, sy = SITES.start.y + 0.5, tx = SITES.far.x + 0.5, ty = SITES.far.y + 0.5;
    const directBefore = getPathCacheStats().chunkDirect;
    const path = findPath(sx, sy, tx, ty, 1800);
    assert.ok(Array.isArray(path) && path.length > 10, "a far frontier destination gets a global route");
    assert.ok(getPathCacheStats().chunkDirect > directBefore, "a long frontier route must use the global chunk router directly instead of dense per-tile BFS");
    const last = path[path.length - 1];
    assert.ok(Math.abs(last.x - tx) < 1.5 && Math.abs(last.y - ty) < 1.5, "the route ends at the requested target");
    assert.ok(path.some(point => Math.floor(point.x / 32) !== Math.floor(sx / 32)), "the path leaves the starting chunk");

    const bx = SITES.mid.x, by = SITES.mid.y;
    state.entities.push({ id: "far-keep", x: bx, y: by, type: TYPE.KEEP, dead: false, isBuilding: () => true });
    state.buildingCollisionVersion += 1;
    rebuildBlockedBuildingTiles();
    assert.equal(isWalkable(bx + 0.5, by + 0.5), false, "a frontier building blocks its own far tile");
    assert.equal(isWalkable(bx + 2.5, by + 0.5), true, "the tile next to it stays walkable");
    state.entities = state.entities.filter(entity => entity.id !== "far-keep");
    state.buildingCollisionVersion += 1;
    rebuildBlockedBuildingTiles();
    assert.equal(isWalkable(bx + 0.5, by + 0.5), true, "removing the far building clears its blocking tile");

    exploreChunk(Math.floor(BRIDGE_TILE.x / 32), Math.floor(BRIDGE_TILE.y / 32));
    assert.equal(isWalkable(BRIDGE_TILE.x + 0.5, BRIDGE_TILE.y + 0.5), false);
    assert.equal(placeBridge(BRIDGE_TILE.x, BRIDGE_TILE.y, "dirt").ok, true);
    assert.equal(isWalkable(BRIDGE_TILE.x + 0.5, BRIDGE_TILE.y + 0.5), true);
    // A far road placed through the ordinary API uses the same persisted ledger.
    exploreChunk(Math.floor(SITES.mid.x / 32), Math.floor(SITES.mid.y / 32));
    assert.equal(placeRoad(SITES.mid.x + 1, SITES.mid.y, "dirt").ok, true);
    assert.ok(state.roads.tiles[(SITES.mid.x + 1) + ":" + SITES.mid.y]);
});

test("buildings and settlement seats work in newly generated frontier regions", () => {
    setupFrontier();
    state.seasonIndex = 0;
    state.isPaused = false;
    state.resources = { wood: 9000, stone: 9000, gold: 9000, food: 9000 };
    initializeCityForRealm({ seedWarehouse: true });
    initializeSettlementOwners();
    const site = SITES.start;
    const beforeReveal = canPlaceBuilding(TYPE.WAREHOUSE, site.x, site.y);
    assert.equal(beforeReveal.ok, false);
    assert.equal(beforeReveal.reason, "UNEXPLORED FRONTIER", "unexplored frontier cannot be built on");
    revealFrontierArea(site.x, site.y, 12);
    assert.equal(canPlaceBuilding(TYPE.WAREHOUSE, site.x, site.y).ok, true, "explored dry frontier accepts a real building");
    const first = placeDirectBuilding(TYPE.WAREHOUSE, site.x, site.y);
    assert.equal(first.ok, true, first.reason);
    assert.equal(first.entity.x, site.x);
    assert.equal(first.entity.y, site.y);
    assert.equal(first.entity.construction.stage, 0, "the site starts as a real construction project");
    rebuildBlockedBuildingTiles();
    assert.equal(isWalkable(site.x + 0.5, site.y + 0.5), false, "the frontier site blocks its footprint");
    assert.equal(placeDirectBuilding(TYPE.WAREHOUSE, site.x, site.y).ok, false, "the same frontier tile is never double-built");
    const second = placeDirectBuilding(TYPE.SAWMILL, site.x, site.y + 4);
    assert.equal(second.ok, true, second.reason);
    assert.notEqual(second.entity.id, first.entity.id);
    assert.equal(cancelConstruction(second.entity).ok, true, "a frontier project can be cancelled before completion");
    assert.equal(canPlaceBuilding(TYPE.SAWMILL, site.x, site.y + 4).ok, true, "a cancelled frontier site becomes buildable again");

    const far = SITES.far;
    exploreChunk(Math.floor(far.x / 32), Math.floor(far.y / 32));
    const keep = spawnEntity(far.x, far.y, TYPE.KEEP);
    assert.ok(keep, "a far keep can exist as a real entity");
    assert.equal(keep.isBuilding(), true);
    const seats = syncSettlementSeats({ grantNewSeats: true });
    const seat = seats.find(row => row.buildingId === String(keep.id));
    assert.ok(seat, "a completed seat building founds a settlement in the new region");
    assert.equal(seat.x, far.x);
    assert.equal(seat.y, far.y);
    assert.equal(seat.foundedYear, state.year);
    assert.ok(seat.treasury.gold > 0, "the new settlement receives the same founding grant");
    const savedOwners = serializeSettlementOwners();
    state.settlements = null;
    restoreSettlementOwners(JSON.parse(JSON.stringify(savedOwners)));
    const restoredSeat = syncSettlementSeats({ grantNewSeats: false }).find(row => row.buildingId === String(keep.id));
    assert.ok(restoredSeat, "the far settlement seat survives save and restore");
    assert.equal(restoredSeat.x, far.x);
    assert.equal(restoredSeat.y, far.y);
});

test("frontier construction waits without real residents and uses materialised population as builders", () => {
    setupFrontier();
    state.seasonIndex = 0;
    state.isPaused = false;
    state.resources = { wood: 9000, stone: 9000, gold: 9000, food: 9000 };
    // The first walkable ring around a keep can be a sealed courtyard between
    // neighbouring keeps. The router must try other entrances instead of
    // reporting the stocked capital unreachable.
    const keep = spawnEntity(80, 80, TYPE.KEEP);
    spawnEntity(76, 78, TYPE.KEEP);
    spawnEntity(78, 76, TYPE.KEEP);
    spawnEntity(80, 78, TYPE.KEEP);
    initializeCityForRealm({ seedWarehouse: true });
    const site = SITES.mid;
    assert.ok(keep, "the test keep must spawn");
    revealFrontierArea(site.x, site.y, 14);
    const placed = placeDirectBuilding(TYPE.TENT, site.x, site.y);
    assert.equal(placed.ok, true, placed.reason || "frontier tent should be placeable");
    const tent = placed.entity;
    assert.equal(state.entities.filter(entity => !entity.dead && entity.type === TYPE.VILLAGER).length, 0, "the legacy realm starts without villagers in this fixture");
    assert.equal(hasOverlandRoute(tent, keep), true, "the frontier site reaches a stocked legacy keep around a sealed courtyard");
    state.tick = 12;
    updateConstruction();
    assert.ok(state.city.logistics.jobs.some(job => job.kind === "construction" && job.to?.id === tent.id && job.good === "planks"), "construction requests a real plank delivery");
    // A placed site alone never creates a free settler: with nobody in working
    // range, even fully delivered material leaves it waiting for builders.
    for (let step = 0; step < 8; step++) {
        const need = getStageNeed(tent);
        if (need) tent.construction.delivered[need.good] = need.quantity;
        updateConstruction();
    }
    assert.equal(tent.construction.stage, 0, "frontier construction must wait without real residents");
    assert.equal(tent.construction.reason, "WAITING FOR BUILDERS");
    assert.equal(state.entities.filter(entity => !entity.dead && entity.type === TYPE.VILLAGER).length, 0, "placing a frontier site never spawns a free villager");
    // Materialising the chunk turns its recorded regional population into
    // persistent live residents; one of those existing people becomes builder.
    const rec = ensureRegionalChunk(5, 2, state.year);
    rec.lastYear = state.year;
    const regionalPopulation = rec.population;
    materializeFrontierChunk(5, 2);
    const residents = state.entities.filter(entity => !entity.dead && entity.type === TYPE.VILLAGER &&
        String(entity.id).startsWith("fr-5-2-resident-"));
    if (regionalPopulation > 0) {
        assert.ok(residents.length > 0, "materialised population lives as real units");
    }
    assert.equal(residents.length, Math.min(FRONTIER_RESIDENT_CAP, regionalPopulation), "live residents are bounded by the recorded regional population");
    assert.equal(residents.every(entity => entity.materialized === true && entity.civicOrigin === "frontier-resident"), true);
    const villagerCount = state.entities.filter(entity => !entity.dead && entity.type === TYPE.VILLAGER).length;
    let sawBuilder = false;
    for (let step = 0; step < 120 && tent.construction.stage < 3; step++) {
        const need = getStageNeed(tent);
        if (need) tent.construction.delivered[need.good] = need.quantity;
        updateConstruction();
        if (state.entities.some(entity => !entity.dead && entity.type === TYPE.VILLAGER && entity.workplace === tent)) sawBuilder = true;
    }
    assert.equal(sawBuilder, true, "an existing frontier resident becomes the site builder");
    assert.equal(tent.construction.stage, 3, "the frontier tent finishes all construction stages");
    assert.ok(Number(tent.construction.completedTick) > 0, "completion tick is recorded");
    const builders = state.entities.filter(entity => !entity.dead && entity.type === TYPE.VILLAGER && entity.workplace === tent);
    assert.equal(builders.length, 1, "exactly one existing resident builds the site");
    assert.ok(String(builders[0].id).startsWith("fr-5-2-resident-"), "the builder is a materialised resident, not a free site spawn");
    assert.equal(state.entities.filter(entity => !entity.dead && entity.type === TYPE.VILLAGER).length, villagerCount, "construction creates or loses no villagers");
    assert.ok(materializeRegionalChunk(5, 2), "the regional chunk remains readable");
});

test("frontier provinces join the existing world map and diplomacy ledger", () => {
    setupFrontier();
    for (const [cx, cy] of [[5, 0], [9, 0], [-1, 0], [0, 9], [13, 0], [-9, 0]]) exploreChunk(cx, cy);
    const worldMap = ensureWorldMap();
    const discovered = discoverFrontierPolities(worldMap, 2);
    assert.ok(discovered >= 4, "each explored frontier region becomes a province");
    assert.equal(worldMap.frontierProvinces.length, discovered);
    assert.equal(validateFrontierProvincesSnapshot(worldMap.frontierProvinces), true);
    const overlapping = worldMap.frontierProvinces.find(row => row.id === "fr:0:0");
    assert.ok(overlapping);
    assert.ok(overlapping.powerCenter.x >= 160 || overlapping.powerCenter.y >= 160, "an overlapping frontier province anchors its power centre outside the old map");
    const independents = worldMap.frontierProvinces.filter(row => row.ownerId === "independent");
    assert.ok(independents.length >= 1, "some frontier provinces are independent kingdoms");
    for (const province of worldMap.frontierProvinces) {
        assert.ok(province.ownerId === "crown" || province.ownerId === "independent" || state.diplomacy.realms.some(realm => realm.id === province.ownerId));
        assert.ok(province.powerCenter.x !== null && province.powerCenter.y !== null);
    }

    const realm = state.diplomacy.realms[0];
    realm.relation = 62;
    realm.treaty = "none";
    const target = independents[0];
    target.ownerId = realm.id;
    target.alignedRealmId = realm.id;
    target.treaty = "none";
    target.lastYear = 1;
    target.control = 60;
    target.loyalty = 55;
    worldMap.routes = [{ realmId: realm.id, delivered: 12, lastSettledYear: 3 }];
    state.diplomacy.missions = [{
        id: "mission-frontier", realmId: realm.id, goalTreaty: "trade", stage: "sent",
        sentYear: 1, negotiatedYear: 0, reportYear: 0, outcome: "pending",
    }];
    const result = updateFrontierPolities(worldMap, 3);
    assert.ok(result.updated >= 4);
    assert.ok(result.missionsHandled >= 1);
    assert.equal(target.diplomaticMission.realmId, realm.id);
    assert.equal(target.diplomaticMission.goal, "trade");
    assert.ok(target.missions >= 1);
    assert.ok(target.tradeVolume >= 12, "regional trade reads the existing world-map caravan ledger");
    assert.ok(target.relation > 50);

    const free = worldMap.frontierProvinces.find(row => row.ownerId === "independent");
    assert.ok(free, "an independent province remains after the ledger update");
    free.alignedRealmId = realm.id;
    free.treaty = "none";
    worldMap.routes = [];
    state.diplomacy.missions = [{
        id: "mission-alliance", realmId: realm.id, goalTreaty: "alliance", stage: "negotiated",
        sentYear: 2, negotiatedYear: 3, reportYear: 0, outcome: "pending",
    }];
    updateFrontierPolities(worldMap, 4);
    assert.equal(free.treaty, "alliance", "a negotiated diplomatic mission upgrades the frontier court");
    assert.ok(free.loyalty <= 100 && free.control <= 100);

    worldMap.frontierProvinces.forEach(row => { row.lastYear = 0; });
    worldMap.routes = [];
    state.diplomacy.missions = [];
    realm.treaty = "war";
    let sawConflict = false;
    for (let year = 5; year <= 34 && !sawConflict; year++) {
        const step = updateFrontierPolities(worldMap, year);
        if (step.conflicts > 0) sawConflict = true;
    }
    assert.ok(sawConflict, "neighbouring frontier provinces can come into conflict");
    assert.ok(worldMap.frontierProvinces.some(row => row.conflicts > 0));
    assert.ok(worldMap.history.some(entry => entry.kind === "frontier-conflict"));

    const snapshot = getWorldMapSnapshot();
    assert.equal(snapshot.frontierProvinces.length, worldMap.frontierProvinces.length);
    assert.ok(snapshot.frontierKingdoms.length >= 1);
    assert.equal(snapshot.totals.frontierProvinces, worldMap.frontierProvinces.length);
    const provinceRows = frontierProvincesSnapshot(worldMap);
    assert.ok(provinceRows.every(row => row.ownerName && row.status && row.powerCenterLabel));
    assert.ok(frontierKingdomsSnapshot(worldMap).every(row => row.isFrontier && row.regionCount >= 1));
    const normalized = normalizeWorldMapSnapshot(snapshot);
    assert.equal(normalized.frontierProvinces.length, worldMap.frontierProvinces.length);
    assert.equal(validateWorldMapSnapshot(snapshot), true);
    assert.throws(() => validateFrontierProvincesSnapshot([worldMap.frontierProvinces[0], worldMap.frontierProvinces[0]]), /duplicate/);
    assert.throws(() => validateFrontierProvincesSnapshot([{ ...worldMap.frontierProvinces[0], ownerId: "unknown" }]), /owner/);

    state.year = 6;
    worldMap.lastFrontierPolityYear = 5;
    const annual = updateWorldMap();
    assert.equal(worldMap.lastFrontierPolityYear, 6, "the annual world-map tick advances frontier polities");
    assert.ok(annual.totals.frontierProvinces >= snapshot.frontierProvinces.length);
});


test("frontier forest and stone nodes support deterministic survey, felling, gathering, planting and persistence", () => {
    setupFrontier();
    generateResourceGeography(424242);
    const forest = { x: 176, y: 80 };
    let forestNode = null;
    search: for (let y = 64; y < 96; y += 1) {
        for (let x = 160; x < 192; x += 1) {
            const node = getFrontierResourceNodeAt(x, y);
            if (node?.forestCapacity >= 24 && node.forestStock >= node.forestCapacity * 0.65) {
                forest.x = x; forest.y = y; forestNode = node;
                break search;
            }
        }
    }
    assert.ok(forestNode, "the frontier scan finds a real wooded chunk tile");
    assert.equal(forestNode.frontier, true);
    assert.equal(getResourceNodeAt(forest.x, forest.y)?.frontier, true, "player queries reach frontier nodes");
    assert.deepEqual(getForestStockAt(forest.x, forest.y), {
        x: forest.x, y: forest.y, forestStock: forestNode.forestStock,
        forestCapacity: forestNode.forestCapacity, frontier: true,
    });

    const full = getResourceNodeAt(forest.x, forest.y);
    assert.equal(full.forestCapacity, forestNode.forestCapacity);
    assert.equal(full.forestStock, forestNode.forestStock);
    assert.equal(full.forestStand?.forest, true, "frontier node carries the shared living stand");
    assert.ok(Array.isArray(full.forestSpecies) && full.forestSpecies.length >= 2);
    assert.ok(full.forestGoods.includes("timber"));
    assert.ok(full.forestFauna.length >= 1);
    assert.ok(full.forestWorkFactor > 0 && full.forestWorkFactor <= 1);
    assert.equal(full.stoneStock, forestNode.stoneStock);
    assert.equal(full.stoneCapacity, forestNode.stoneCapacity);

    const products = forestProductsAt(forest.x, forest.y, 150);
    assert.ok(products?.goods?.length, "frontier gathering reads the shared stand without legacy pixel maps");
    assert.ok(products.goods.some(good => good.category === "wood"), "a wooded frontier tile offers wood");

    const chunk = ensureRegionalChunk(Math.floor(forest.x / 32), Math.floor(forest.y / 32));
    const densityBefore = chunk.forest;
    const timberBefore = chunk.resources.timber;
    const harvested = harvestForest(forest.x, forest.y, 6);
    assert.equal(harvested, 6, "harvest removes the requested timber on frontier tiles");
    assert.ok(chunk.forest < densityBefore, "regional forest stock records the local harvest");
    assert.ok(chunk.resources.timber < timberBefore, "regional timber stock follows the harvest");
    const afterHarvest = getResourceNodeAt(forest.x, forest.y);
    assert.equal(afterHarvest.forestStock, forestNode.forestStock - 6, "next query sees exactly the reduced stock");

    const save = normalizeRegionalSnapshot(state.regional);
    const savedForest = save.chunks[chunk.cx + "," + chunk.cy].forest;
    const savedTimber = save.chunks[chunk.cx + "," + chunk.cy].resources.timber;
    restoreRegionalState(JSON.parse(JSON.stringify(save)));
    assert.equal(getResourceNodeAt(forest.x, forest.y).forestStock, afterHarvest.forestStock, "harvest survives a regional save round-trip");
    assert.equal(state.regional.chunks[chunk.cx + "," + chunk.cy].forest, savedForest);
    assert.equal(state.regional.chunks[chunk.cx + "," + chunk.cy].resources.timber, savedTimber);

    assert.equal(treeFellingAvailability(forest.x, forest.y).ok, true, "the survey offers felling on a wooded frontier parcel");
    const parcel = treeVegetationParcelAt(forest.x, forest.y);
    assert.ok(parcel.individuals.length >= 2, "the parcel names the frontier stand's trees");
    assert.equal(parcel.actions.fell.ok, true, "the survey fell action is usable");
    assert.equal(parcel.actions.gather.ok, true, "the survey gather action is usable");
    const fell = fellTreeAt(forest.x, forest.y);
    assert.equal(fell.ok, true, fell.reason || "frontier tree felling succeeds");
    assert.ok(fell.taken >= 2, "felling yields timber from the regional stand");
    assert.ok(state.resources.wood > 9000, "felled timber reaches the royal stock");
    assert.equal(state.treeVegetation.tiles[forest.x + ":" + forest.y].felled.length, 1, "the stump is recorded on the frontier tile");

    const gathered = gatherForestProducts(forest.x, forest.y, { dayOfYear: 150, year: 2 });
    assert.equal(gathered.ok, true, gathered.reason || "frontier foraging succeeds");
    assert.ok(gathered.goods.length >= 1 && gathered.goods.some(good => good.amount > 0));
    const secondGather = gatherForestProducts(forest.x, forest.y, { dayOfYear: 150, year: 2 });
    assert.equal(secondGather.ok, false, "the daily gather cooldown applies on frontier tiles too");
    assert.match(secondGather.reason, /already gathered/i);

    const stockAfterFell = getResourceNodeAt(forest.x, forest.y).forestStock;
    const planted = plantForestAt(forest.x, forest.y, 4);
    assert.equal(planted, 4, "planting restores the local frontier stand");
    assert.equal(getResourceNodeAt(forest.x, forest.y).forestStock, stockAfterFell + 4);
    assert.ok(chunk.forest > densityBefore - 12 && chunk.forest <= chunk.forestCapacity, "the chunk density stays bounded");

    // Deterministic high-ground frontier quarry tile for seed 424242.
    const stone = getFrontierResourceNodeAt(200, -2040);
    assert.ok(stone && stone.stoneCapacity >= 8 && stone.stoneStock >= 4, "the frontier exposes stone-bearing high ground");
    const stoneChunk = ensureRegionalChunk(Math.floor(stone.x / 32), Math.floor(stone.y / 32));
    const stoneDensityBefore = stoneChunk.resources.stone;
    const stoneTaken = extractStone(stone.x, stone.y, 3);
    assert.equal(stoneTaken, 3, "stone extraction works on frontier tiles");
    assert.ok(stoneChunk.resources.stone < stoneDensityBefore, "regional stone stock records the extraction");
    assert.equal(getFrontierResourceNodeAt(stone.x, stone.y).stoneStock, stone.stoneStock - 3);
});

test("frontier building placement checks the nearest stocking warehouse first", () => {
    setupFrontier();
    state.isPaused = false;
    state.resources = { wood: 9000, stone: 9000, gold: 9000, food: 9000 };
    spawnEntity(80, 80, TYPE.KEEP);
    initializeCityForRealm({ seedWarehouse: true });
    // Put an unreachable materialised keep in deep sea before the legacy keep.
    // An unsorted placement check would try this far store first; the nearest
    // reachable store must be checked first so placement stays cheap.
    state.entities.unshift({
        id: "fr-sea-keep", type: TYPE.KEEP, x: DEEP_SEA_TILE.x, y: DEEP_SEA_TILE.y,
        hp: 100, construction: null, materialized: true, isBuilding: () => true, isKing: false,
    });
    const site = SITES.mid;
    revealFrontierArea(site.x, site.y, 14);
    clearRouteCache();
    const placed = placeDirectBuilding(TYPE.TENT, site.x, site.y);
    assert.equal(placed.ok, true, placed.reason || "frontier tent should be placeable");
    assert.equal(routeCacheStats().routes, 1, "placement must stop after the nearest reachable warehouse route");
});
