import test from "node:test";
import assert from "node:assert/strict";
import { state, resetState } from "../../js/core/state.js";
import { initWorld } from "../../js/world/world.js";
import { generateWorldData } from "../../js/world/terrain-model.js";
import {
    WATER_EVENT_IDS, WATER_GOOD_IDS, WATER_LIMITS, WATER_REQUIREMENTS, WATER_TYPES,
    WATER_WORK_IDS, buildHydrology, hydrologyIndexAt, hydrologyProfileAt,
    waterIceCoverAt, waterSeasonAt,
} from "../../js/world/water.js";
import {
    WATER_SYSTEM_LIMITS, advanceStormSurges, beginStormSurge, buildWaterWorkAt,
    ensureHydrology, ensureWater, repairWaterEventAt, repairWaterWorkAt, restoreWater,
    serializeWater, setWaterWorkModeAt, stormSurgeRecession, updateWater, updateWaterSeason,
    validateWaterSnapshot, waterAgricultureFactorAt, waterCombatFactorAt, waterCompendium,
    waterEffectsAt, waterEventList, waterFloodAt, waterFloodExtent, waterHealthModifier,
    waterIndustryFactorAt, waterPulse, waterQualityScore, waterRegionList, waterRealmSnapshot,
    waterRiverQualityAt, waterSurgeAt, waterSurveyAt, waterTravelCostAt, upgradeWaterWorkAt,
} from "../../js/systems/water.js";
import { TYPE } from "../../js/core/types.js";
import { updateCoastHazards } from "../../js/world/coast-hazards.js";

function makeCanvas() {
    const context = {
        createImageData(width, height) { return { width, height, data: new Uint8ClampedArray(width * height * 4) }; },
        putImageData() {}, clearRect() {}, fillRect() {}, drawImage() {}, save() {}, restore() {},
    };
    return { width: 1, height: 1, style: {}, getContext() { return context; } };
}
globalThis.document = { createElement: () => makeCanvas() };

const OPTIONS = Object.freeze({
    size: "small", shape: "continent", water: 48, landmass: 52,
    fertility: 55, forests: 52, mountains: 55, ruggedness: 55,
    rivers: 55, lakes: 55, coastline: 50, snow: 50, wetlands: 55,
    aridity: 50, climate: "temperate",
});
const SEED = 20261129;

function setup(seed = SEED, options = OPTIONS) {
    resetState();
    initWorld(seed, options);
    state.hasStarted = true;
    state.year = 1;
    state.dayOfYear = 0;
    state.seasonIndex = 0;
    state.worldEpoch = 1;
    state.resources = { wood: 900, stone: 900, gold: 900, food: 400 };
    state.entities = [];
    state.city = { ...(state.city || {}), enabled: true, constructionVersion: 0 };
    ensureWater();
    return state.water;
}

function findGrid(predicate) {
    const hydrology = state.hydrology;
    if (!hydrology) return null;
    for (let y = 1; y < state.worldH - 1; y++) {
        for (let x = 1; x < state.worldW - 1; x++) {
            const index = y * hydrology.width + x;
            if (predicate(hydrology, index, x, y)) return { x, y, index };
        }
    }
    return null;
}

function surveyAt(x, y) {
    return waterSurveyAt(x, y).sample;
}

function action(sample, id) {
    return sample.actions.works.find(entry => entry.id === id) || null;
}

test("1.5 catalogues declare every promised domain and stay bounded", () => {
    assert.equal(WATER_REQUIREMENTS.length, 12);
    assert.equal(WATER_WORK_IDS.length, 12);
    assert.equal(WATER_EVENT_IDS.length, 9);
    assert.equal(WATER_GOOD_IDS.length, 6);
    assert.ok(Object.keys(WATER_TYPES).length >= 20);
    for (const id of ["ocean", "inland-sea", "river", "major-river", "minor-river", "stream", "brook",
        "lake", "pond", "wetland", "marsh", "swamp", "bog", "fen", "floodplain", "delta", "estuary",
        "spring", "waterfall", "dry-channel", "reservoir", "floodwater"]) {
        assert.ok(WATER_TYPES[id], "missing water type " + id);
    }
    assert.equal(WATER_SYSTEM_LIMITS.requirements, 12);
    assert.equal(WATER_SYSTEM_LIMITS.maxWorksPerTile, 3);
    assert.equal(WATER_SYSTEM_LIMITS.tileLimit, WATER_LIMITS.tileLimit);
});

test("hydrology is built once at world load and is a deterministic reading of the terrain", () => {
    setup();
    const first = state.hydrology;
    assert.ok(first, "hydrology must exist before the first farm or panel read");
    assert.equal(first.width, state.worldW);
    assert.equal(first.height, state.worldH);
    assert.ok(first.counts.rivers > 0);
    assert.ok(first.counts.riverCells > 0);
    assert.ok(first.counts.lakes > 0);
    assert.ok(first.counts.wetlandCells > 0);

    const data = generateWorldData(SEED, OPTIONS);
    const second = buildHydrology({
        seed: SEED, width: data.dims.w, height: data.dims.h, sea: data.sea,
        climate: OPTIONS.climate, heights: data.heights, moistures: data.moistures,
        temperatures: data.temperatures, resolution: data.resolution,
        pixW: data.pixW, pixH: data.pixH, riverPaths: data.rivers,
    });
    assert.deepEqual(second.counts, first.counts);
    assert.deepEqual(second.rivers.map(river => (river.name + ":" + river.cells + ":" + river.maxFlow)),
        first.rivers.map(river => (river.name + ":" + river.cells + ":" + river.maxFlow)));
    assert.deepEqual(second.lakes.map(lake => lake.name + ":" + lake.area), first.lakes.map(lake => lake.name + ":" + lake.area));
    assert.equal(ensureHydrology(), first, "the system must reuse the load-time grid");
});

test("every channel flows strictly downhill and every river mouth is lower than its channel", () => {
    setup();
    const hydrology = state.hydrology;
    let checked = 0;
    for (let y = 1; y < hydrology.height - 1; y++) {
        for (let x = 1; x < hydrology.width - 1; x++) {
            const index = hydrologyIndexAt(hydrology, x, y);
            if (!hydrology.channel[index]) continue;
            // Compare the actual downstream neighbour, not flowDirection's
            // 0–7 code (the old assertion indexed the height array by the code
            // and could never see an uphill target).
            const target = hydrology.flowTarget[index];
            if (target === index) continue;
            checked++;
            assert.ok(hydrology.heights[target] <= hydrology.heights[index] + 1e-6,
                "channel at " + x + "," + y + " points uphill");
        }
    }
    assert.ok(checked > 0, "the seed must expose at least one flowing channel cell");
    for (const river of hydrology.rivers) {
        assert.ok(hydrology.water[hydrologyIndexAt(hydrology, river.outlet.x, river.outlet.y)] === 1
            || hydrology.waterDistance[hydrologyIndexAt(hydrology, river.outlet.x, river.outlet.y)] <= 1,
        "river " + river.name + " ends without a sea, lake or basin");
        assert.ok(river.cells > 0 && river.width >= 1 && river.depth > 0);
    }
    for (const lake of hydrology.lakes) {
        const centre = hydrologyIndexAt(hydrology, lake.centre.x, lake.centre.y);
        assert.ok(lake.area >= 4 && lake.maxDepth > 0 && lake.surface > 0);
        assert.equal(hydrology.water[centre], 1, "lake centre must be water");
    }
});

test("springs and waterfalls appear only on plausible ground", () => {
    setup();
    const hydrology = state.hydrology;
    assert.ok(hydrology.springs.length > 0);
    for (const spring of hydrology.springs) {
        const index = hydrologyIndexAt(hydrology, spring.x, spring.y);
        assert.ok(hydrology.heights[index] > hydrology.sea, "spring below the waterline");
        assert.ok(!hydrology.water[index], "a spring source is not an ocean tile");
    }
    for (const fall of hydrology.waterfalls) {
        const index = hydrologyIndexAt(hydrology, fall.x, fall.y);
        assert.ok(fall.drop > 0.02, "waterfall needs a real drop");
        assert.ok(hydrology.channel[index] === 1, "waterfall must sit on a channel");
    }
});

test("every wet land cell carries a wetland class instead of reading as dry land", () => {
    setup();
    const hydrology = state.hydrology;
    const wetlandTypes = new Set(["floodplain", "marsh", "swamp", "bog", "fen", "wetland"]);
    let checked = 0;
    for (let index = 0; index < hydrology.wet.length; index++) {
        if (!hydrology.wet[index] || hydrology.water[index] || hydrology.channel[index]) continue;
        const typeId = Object.keys(WATER_TYPES)[hydrology.type[index]];
        assert.ok(wetlandTypes.has(typeId), "wet land at " + (index % hydrology.width) + ","
            + Math.floor(index / hydrology.width) + " reads as " + typeId);
        checked++;
    }
    assert.ok(checked > 0, "the seed must contain dry wetlands outside the carved channels");
});

test("survey, requirements, quality and every bounded ledger read are coherent", () => {
    setup();
    const riverTile = findGrid((hydrology, index) => hydrology.channel[index] === 1 && !hydrology.water[index]);
    assert.ok(riverTile);
    const sample = surveyAt(riverTile.x, riverTile.y);
    assert.ok(sample.channel);
    assert.ok(sample.requirements.includes("1.5.1"));
    assert.ok(sample.requirements.includes("1.5.2") || sample.typeId !== "stream");
    assert.ok(sample.quality.score >= 4 && sample.quality.score <= 99);
    assert.ok(sample.groundwater.level >= 0 && sample.groundwater.level <= 1);
    assert.ok(sample.floodRisk >= 0 && sample.floodRisk <= 1);
    assert.ok(sample.actions.works.length === WATER_WORK_IDS.length);

    const lake = state.hydrology.lakes[0];
    const lakeSample = surveyAt(lake.centre.x, lake.centre.y);
    assert.ok(lakeSample.lake);
    assert.ok(lakeSample.requirements.includes("1.5.3"));

    const pulse = waterPulse();
    assert.equal(pulse.requirements, 12);
    assert.equal(pulse.works, 0);
    assert.equal(pulse.quality >= 0 && pulse.quality <= 100, true);
    assert.equal(waterCompendium().kinds.length, 8);
    assert.ok(waterRegionList().length >= 1);
});

test("a well is charged, built, real in the effect lattice and serialized", () => {
    setup();
    let target = null;
    for (let y = 1; y < state.worldH - 1 && !target; y += 2) {
        for (let x = 1; x < state.worldW - 1 && !target; x += 2) {
            const sample = surveyAt(x, y);
            if (action(sample, "well")?.ok) target = { x, y, sample };
        }
    }
    assert.ok(target, "a buildable well site must exist");
    const beforeWood = state.resources.wood;
    const built = buildWaterWorkAt(target.x, target.y, "well");
    assert.equal(built.ok, true, built.reason);
    assert.ok(state.resources.wood < beforeWood, "the well must charge the existing treasury");
    const after = surveyAt(target.x, target.y);
    assert.ok(after.works.well);
    assert.equal(after.works.well.level, 1);
    assert.ok(waterEffectsAt(target.x, target.y).supply > 0);
    assert.ok(waterIndustryFactorAt(target.x, target.y) >= 1);
    assert.ok(waterAgricultureFactorAt(target.x, target.y) >= 0.82);

    const snapshot = serializeWater();
    assert.equal(validateWaterSnapshot(snapshot), true);
    assert.ok(snapshot.tiles[target.x + ":" + target.y].works.well);
    const worksCount = Object.keys(snapshot.tiles).length;
    assert.equal(worksCount, 1);

    resetState();
    initWorld(SEED, OPTIONS);
    state.hasStarted = true;
    state.year = 1;
    state.entities = [];
    restoreWater(snapshot);
    assert.ok(state.water.tiles[target.x + ":" + target.y].works.well);
    assert.ok(ensureWater().revision >= 1);
});

test("upgrade, repair, mode and event repair are real ledger actions", () => {
    setup();
    const riverTile = findGrid((hydrology, index) => hydrology.channel[index] === 1 && !hydrology.water[index]);
    assert.ok(riverTile);
    const sample = surveyAt(riverTile.x, riverTile.y);
    const reservoir = action(sample, "reservoir");
    if (reservoir?.ok) {
        assert.equal(buildWaterWorkAt(riverTile.x, riverTile.y, "reservoir").ok, true);
        const tile = state.water.tiles[riverTile.x + ":" + riverTile.y];
        tile.works.reservoir.condition = 0.4;
        assert.equal(setWaterWorkModeAt(riverTile.x, riverTile.y, "reservoir", "release").ok, true);
        assert.equal(tile.works.reservoir.mode, "release");
        assert.equal(repairWaterWorkAt(riverTile.x, riverTile.y, "reservoir").ok, true);
        assert.ok(tile.works.reservoir.condition > 0.4);
        assert.equal(upgradeWaterWorkAt(riverTile.x, riverTile.y, "reservoir").ok, true);
        assert.equal(tile.works.reservoir.level, 2);
    }
    // A flood or ice event is repaired through the same event ledger and
    // charges the same treasury resources.
    state.water.events.push({
        id: "flood:1:10:10", kind: "flood", year: 1, x: 10, y: 10,
        label: "Flood", note: "test", severity: 0.5, active: true,
        resolvedYear: 0, repairCost: { gold: 3, wood: 2, stone: 2 }, effect: "test",
    });
    const gold = state.resources.gold;
    const repaired = repairWaterEventAt("flood:1:10:10");
    assert.equal(repaired.ok, true, repaired.reason);
    assert.ok(state.resources.gold < gold);
    assert.equal(state.water.events.find(entry => entry.id === "flood:1:10:10").active, false);
});

test("annual groundwater, fishery food and water events settle once a year", () => {
    setup();
    const lake = state.hydrology.lakes[0];
    let fishery = null;
    for (let radius = 0; radius < 6 && !fishery; radius++) {
        for (let dy = -radius; dy <= radius && !fishery; dy++) {
            for (let dx = -radius; dx <= radius; dx++) {
                const x = lake.centre.x + dx, y = lake.centre.y + dy;
                if (x < 1 || y < 1 || x >= state.worldW - 1 || y >= state.worldH - 1) continue;
                const sample = surveyAt(x, y);
                if (action(sample, "fishery")?.ok) { fishery = { x, y }; break; }
            }
        }
    }
    assert.ok(fishery, "a lake must expose a fishery site");
    assert.equal(buildWaterWorkAt(fishery.x, fishery.y, "fishery").ok, true);
    const tile = state.water.tiles[fishery.x + ":" + fishery.y];
    tile.works.fishery.stock = 80;
    const foodBefore = state.resources.food;
    const first = updateWater({ force: true });
    assert.ok(first.quality >= 0 && first.quality <= 100);
    assert.equal(first.event === null || typeof first.event === "object", true);
    assert.ok(state.resources.food > foodBefore, "the fishery catch must enter the existing food store");
    const region = state.water.regions[Object.keys(state.water.regions)[0]];
    assert.ok(region.recharge >= 0 && region.extraction >= 0);
    assert.ok(waterQualityScore() >= 0 && waterQualityScore() <= 100);
    const health = waterHealthModifier();
    assert.ok(health.coverage >= 0 && health.coverage <= 1);
    assert.ok(health.risk >= 0 && health.risk <= 1);
});

test("water shapes agriculture, industry, combat and settlement siting", () => {
    setup();
    const channel = findGrid((hydrology, index) => hydrology.channel[index] === 1);
    assert.ok(channel);
    const combat = waterCombatFactorAt(channel.x, channel.y);
    assert.ok(combat >= 0.58 && combat <= 1, "a ford must slow but never freeze movement");
    const dry = findGrid((hydrology, index) => !hydrology.channel[index] && hydrology.waterDistance[index] > 6);
    if (dry) assert.equal(waterCombatFactorAt(dry.x, dry.y), 1);
    for (const [x, y] of [[channel.x, channel.y], [1, 1], [state.worldW / 2, state.worldH / 2]]) {
        const farm = waterAgricultureFactorAt(x, y);
        const industry = waterIndustryFactorAt(x, y);
        assert.ok(farm >= 0.82 && farm <= 1.18);
        assert.ok(industry >= 1 && industry <= 1.12);
    }
});

test("water seasonality, cooldown and frozen-water rules are deterministic", () => {
    const spring = waterSeasonAt(80, "temperate");
    const summer = waterSeasonAt(180, "temperate");
    const winter = waterSeasonAt(350, "temperate");
    assert.ok(spring.flowFactor > summer.flowFactor);
    assert.ok(winter.snowCover > summer.snowCover);
    assert.ok(spring.floodBias >= summer.floodBias);
    assert.ok(winter.iceBias > summer.iceBias);
    const snow = waterSeasonAt(350, "snow");
    assert.ok(snow.snowCover > 0.3 && snow.flowFactor >= 0);
});

test("procedural sweep: seeds keep water on the map, below sea and bounded", () => {
    const seeds = [20261129, 20261201, 20261215];
    for (const seed of seeds) {
        const data = generateWorldData(seed, OPTIONS);
        const started = performance.now();
        const hydrology = buildHydrology({
            seed, width: data.dims.w, height: data.dims.h, sea: data.sea,
            climate: OPTIONS.climate, heights: data.heights, moistures: data.moistures,
            temperatures: data.temperatures, resolution: data.resolution,
            pixW: data.pixW, pixH: data.pixH, riverPaths: data.rivers,
        });
        const elapsed = performance.now() - started;
        assert.ok(elapsed < 1500, "hydrology build took " + Math.round(elapsed) + "ms");
        assert.ok(hydrology.counts.rivers <= WATER_LIMITS.maxRiverNetworks);
        assert.ok(hydrology.counts.lakes <= WATER_LIMITS.lakes);
        assert.ok(hydrology.counts.springs <= WATER_LIMITS.springs);
        assert.ok(hydrology.counts.waterfalls <= WATER_LIMITS.waterfalls);
        let waterCells = 0;
        for (let index = 0; index < hydrology.water.length; index++) {
            if (!hydrology.water[index]) continue;
            waterCells++;
            // Highland tarns legitimately sit above sea level. Any water above
            // the sea line must belong to a real derived lake basin, not be a
            // decorative blob painted on a slope.
            if (hydrology.heights[index] > hydrology.sea + 0.02) {
                assert.ok(hydrology.lakeBasin[index] >= 0,
                    "seed " + seed + " has water above the sea line outside a lake basin");
            }
            assert.ok(Number.isFinite(hydrology.type[index]));
        }
        const coverage = waterCells / hydrology.water.length;
        assert.ok(coverage > 0.005 && coverage < 0.9, "seed " + seed + " water coverage " + coverage);
        for (const river of hydrology.rivers) {
            assert.ok(river.outlet.x >= 0 && river.outlet.x < data.dims.w);
            assert.ok(river.outlet.y >= 0 && river.outlet.y < data.dims.h);
        }
    }
});

test("floodwater spreads over low ground, is bounded and a levee reduces it", () => {
    setup();
    const origin = findGrid((hydrology, index) => hydrology.channel[index] === 1
        && !hydrology.water[index] && hydrology.riverId[index] >= 0);
    assert.ok(origin, "a land channel is needed to anchor the flood");
    const makeEvent = (revision) => {
        state.water.events = [{
            id: "flood:1:" + origin.x + ":" + origin.y, kind: "flood", year: 1,
            x: origin.x, y: origin.y, label: "River flood", note: "test",
            severity: 0.9, active: true, resolvedYear: 0,
            repairCost: { gold: 5, wood: 4, stone: 2 }, effect: "test",
        }];
        state.water.revision = revision;
    };
    makeEvent(state.water.revision + 1);
    waterEffectsAt(0, 0);
    const open = waterFloodExtent();
    assert.ok(open.cells > 2, "the flood must cover more than its origin, got " + open.cells);
    assert.ok(open.cells <= 1500, "the flood footprint must stay bounded");
    assert.ok(open.maxDepth > 0 && open.maxDepth <= 1);
    assert.ok(waterFloodAt(origin.x, origin.y) > 0, "the origin sits under water");
    const high = findGrid((hydrology, index) => !hydrology.water[index]
        && !hydrology.channel[index] && hydrology.heights[index] > hydrology.heights[origin.index] + 0.15);
    if (high) assert.equal(waterFloodAt(high.x, high.y), 0, "high ground behind the bank stays dry");

    // A full levee ring on the origin protects its neighbourhood and takes
    // cells out of the footprint; the simulation may not ignore it.
    state.water.tiles[origin.x + ":" + origin.y] = {
        works: { levee: { year: 1, condition: 1, level: 3, mode: null, lastYear: 0, output: 0, stock: 0, storage: 0 } },
        drained: false, restored: false, lastYear: 1,
    };
    makeEvent(state.water.revision + 1);
    waterEffectsAt(0, 0);
    const protectedExtent = waterFloodExtent();
    assert.ok(protectedExtent.cells < open.cells,
        "a level-3 levee must shrink the flood (" + protectedExtent.cells + " vs " + open.cells + ")");
});

function findCoastalLand() {
    return findGrid((hydrology, index) => !hydrology.water[index] && !hydrology.channel[index]
        && hydrology.waterDistance[index] <= 2);
}

function addCoastalEntitiesAround(shore) {
    const building = { id: "surge-house", type: TYPE.FARM, x: shore.x, y: shore.y, hp: 100, maxHp: 100, isBuilding: () => true };
    const field = { id: "surge-field", x: shore.x, y: shore.y, field: { fertility: 60 } };
    const villager = { id: "surge-villager", type: TYPE.VILLAGER, x: shore.x, y: shore.y, hp: 80, maxHp: 80 };
    state.entities = [building, field, villager];
    return { building, field, villager };
}

test("a coastal storm surge floods the low shore, costs movement and recedes to dry land", () => {
    setup(SEED, { ...OPTIONS, climate: "coastal" });
    const hydrology = state.hydrology;
    const shore = findCoastalLand();
    assert.ok(shore, "the coastal seed needs a low shore tile");
    const started = beginStormSurge({ x: shore.x, y: shore.y, severity: 0.86, heightM: 3.1 });
    assert.equal(started.ok, true);
    const event = started.event;
    assert.equal(event.kind, "storm-surge");
    assert.equal(event.active, true);
    assert.ok(event.durationDays >= 65 && event.durationDays <= 180);

    const originDepth = waterSurgeAt(event.x, event.y);
    assert.ok(originDepth > 0.12, "the landfall must stand under real surge water, got " + originDepth);
    assert.equal(waterSurgeAt(event.x, event.y), waterFloodAt(event.x, event.y));
    const extent = waterFloodExtent();
    assert.ok(extent.surgeCells > 4, "the surge must cover more than its landfall");
    assert.ok(extent.surgeCells <= 1200, "the surge footprint must stay bounded");
    assert.equal(extent.activeSurges, 1);
    assert.ok(waterSurveyAt(event.x, event.y).sample.surgeDepth === originDepth);
    assert.ok(waterTravelCostAt(event.x, event.y) > 1, "surge water must cost real travel time");
    assert.ok(waterCombatFactorAt(event.x, event.y) < 1, "surge water must reduce defence");

    // High ground behind the low shore stays dry; depth is not painted through
    // an elevation wall merely because it is close to the sea.
    const high = findGrid((h, index) => !h.water[index] && !h.channel[index]
        && h.heights[index] > h.sea + 0.18);
    if (high) assert.equal(waterSurgeAt(high.x, high.y), 0, "high ground must stay dry");

    // The event is deterministic: the same year/day/landfall is idempotent.
    const again = beginStormSurge({ x: shore.x, y: shore.y, severity: 0.86, heightM: 3.1 });
    assert.equal(again.ok, true);
    assert.equal(again.duplicate, true);
    assert.equal(waterEventList({ active: true }).filter(entry => entry.kind === "storm-surge").length, 1);
});

test("the annual coast-hazard pass starts a real surge in the shared flood footprint", () => {
    setup(SEED, { ...OPTIONS, climate: "coastal" });
    state.year = 3;
    state.dayOfYear = 150;
    const result = updateCoastHazards({ force: true, focus: "surge" });
    assert.ok(result.surge, "the coastal hazard pass must select a surge");
    assert.ok(result.surge.eventId, "the hazard pass must start a water-ledger surge event");
    assert.ok(result.surge.cells > 0, "the event must paint real surge cells");
    assert.ok(waterFloodExtent().surgeCells > 0);
    assert.ok(waterEventList({ active: true }).some(entry => entry.kind === "storm-surge"));
});

test("a frozen coast mutes the surge instead of pretending it is open water", () => {
    setup(SEED, { ...OPTIONS, climate: "coastal" });
    const shore = findCoastalLand();
    const warm = beginStormSurge({ x: shore.x, y: shore.y, severity: 0.8, heightM: 3.2, frozen: false });
    const warmDepth = waterSurgeAt(warm.event.x, warm.event.y);
    const warmCells = waterFloodExtent().surgeCells;
    setup(SEED, { ...OPTIONS, climate: "coastal" });
    const shore2 = findCoastalLand();
    const frozen = beginStormSurge({ x: shore2.x, y: shore2.y, severity: 0.8, heightM: 3.2, frozen: true });
    assert.equal(frozen.event.frozen, true);
    assert.ok(waterSurgeAt(frozen.event.x, frozen.event.y) < warmDepth,
        "shore ice must reduce the open-water surge depth");
    assert.ok(waterFloodExtent().surgeCells <= warmCells,
        "shore ice must not push the surge farther inland");
    assert.match(frozen.event.effect, /shore ice/i);
});

test("a levee lowers surge depth and the surge recedes on the seasonal cadence", () => {
    setup(SEED, { ...OPTIONS, climate: "coastal" });
    const shore = findCoastalLand();
    const started = beginStormSurge({ x: shore.x, y: shore.y, severity: 0.86, heightM: 3.1 });
    const event = started.event;
    const baselineDepth = waterSurgeAt(event.x, event.y);
    const baselineCells = waterFloodExtent().surgeCells;
    assert.ok(baselineDepth > 0.1);

    const key = event.x + ":" + event.y;
    state.water.tiles[key] = {
        works: { levee: { year: 1, condition: 1, level: 3, mode: null, lastYear: 0, output: 0, stock: 0, storage: 0 } },
        drained: false, restored: false, lastYear: 1,
    };
    state.water.revision += 1;
    const protectedDepth = waterSurgeAt(event.x, event.y);
    assert.ok(protectedDepth < baselineDepth, "a levee must lower the landfall depth (" + protectedDepth + " vs " + baselineDepth + ")");
    assert.ok(waterFloodExtent().surgeCells <= baselineCells, "a levee must not enlarge the surge");

    state.dayOfYear = event.startedDay + Math.floor(event.durationDays * 0.6);
    state.year = event.year;
    updateWaterSeason({ force: true });
    const midDepth = waterSurgeAt(event.x, event.y);
    const midFactor = stormSurgeRecession(state.water.events.find(entry => entry.id === event.id));
    assert.ok(midFactor < 1, "the surge must lose strength before its end");
    assert.ok(midDepth < protectedDepth, "surge depth must fall as it recedes (" + midDepth + " vs " + protectedDepth + ")");

    state.dayOfYear = event.startedDay + event.durationDays + 1;
    state.year = event.year + 1;
    updateWaterSeason({ force: true });
    const retired = state.water.events.find(entry => entry.id === event.id);
    assert.equal(retired.active, false);
    assert.equal(waterSurgeAt(event.x, event.y), 0, "the retired surge must leave dry ground");
    assert.equal(waterFloodExtent().surgeCells, 0);
});

test("surge damage reaches buildings, fields, residents and fresh water and survives a save", () => {
    setup(SEED, { ...OPTIONS, climate: "coastal" });
    const shore = findCoastalLand();
    const targets = addCoastalEntitiesAround(shore);
    const beforeAgriculture = waterAgricultureFactorAt(shore.x, shore.y);
    const qualityBefore = waterQualityScore();
    const started = beginStormSurge({ x: shore.x, y: shore.y, severity: 0.9, heightM: 3.6 });
    const event = started.event;
    assert.equal(started.ok, true);
    assert.ok(started.damage.buildings >= 1, "the surge must damage a structure on the flooded shore");
    assert.ok(started.damage.fields >= 1, "the surge must salt a field on the flooded shore");
    assert.ok(started.damage.residents >= 1, "the surge must injure a resident on the flooded shore");
    assert.ok(targets.building.hp < 100, "the structure must lose hit points");
    assert.ok(targets.field.field.fertility < 60, "the field must lose fertility");
    assert.ok(targets.villager.hp < 80, "the resident must lose health");
    const salted = Object.values(state.water.regions).filter(region => region.salinity > 0);
    assert.ok(salted.length >= 1, "the surge must leave salinity in a province");
    assert.ok(salted.some(region => region.intrusion > 0), "the surge must leave marine intrusion");
    assert.ok(waterSurveyAt(event.x, event.y).sample.groundwater.salinity > 0,
        "the local well/aquifer read must carry the salt load");
    assert.ok(waterSurveyAt(event.x, event.y).sample.groundwater.intrusion > 0,
        "the local groundwater read must carry marine intrusion");
    assert.ok(waterAgricultureFactorAt(shore.x, shore.y) < beforeAgriculture + 0.001,
        "salt and standing water must not improve the field");
    assert.ok(waterQualityScore() <= qualityBefore,
        "surge salt and pollution must not improve the realm's drinking water");

    const snapshot = serializeWater();
    assert.equal(validateWaterSnapshot(snapshot), true);
    const restored = JSON.parse(JSON.stringify(snapshot));
    restoreWater(restored);
    const restoredEvent = state.water.events.find(entry => entry.kind === "storm-surge");
    assert.ok(restoredEvent && restoredEvent.active, "an in-progress surge must survive save/load");
    assert.equal(restoredEvent.damageApplied, true);
    assert.ok(waterSurgeAt(event.x, event.y) > 0 && waterSurgeAt(restoredEvent.x, restoredEvent.y) > 0);
    assert.ok(waterSurgeAt(restoredEvent.x, restoredEvent.y) > 0);
    assert.ok(Object.values(state.water.regions).some(region => region.salinity > 0),
        "the salt load must survive save/load");

    // Relief is a real action on the existing event surface. It funds recovery
    // without deleting the live hazard before the coast drains.
    state.resources.gold = 900;
    state.resources.wood = 900;
    state.resources.stone = 900;
    const relief = repairWaterEventAt(restoredEvent.id);
    assert.equal(relief.ok, true);
    assert.equal(state.water.events.find(entry => entry.id === restoredEvent.id).active, true);
    assert.equal(state.water.events.find(entry => entry.id === restoredEvent.id).recoveryFunded, true);
});

test("continental river networks keep hierarchy, downhill flow and discharge width", () => {
    const seeds = [20261129, 20261201, 20261215, 20261220];
    const climates = ["temperate", "arid", "snow"];
    for (const climate of climates) {
        for (const seed of seeds) {
            const options = {
                ...OPTIONS, size: "standard", climate,
                aridity: climate === "arid" ? 72 : OPTIONS.aridity,
            };
            const data = generateWorldData(seed, options);
            const hydrology = buildHydrology({
                seed, width: data.dims.w, height: data.dims.h, sea: data.sea, climate,
                heights: data.heights, moistures: data.moistures, temperatures: data.temperatures,
                resolution: data.resolution, pixW: data.pixW, pixH: data.pixH, riverPaths: data.rivers,
            });
            const label = climate + " " + seed;
            assert.ok(hydrology.maxStreamOrder >= 3,
                label + " must have at least three Strahler orders, got " + hydrology.maxStreamOrder);
            assert.ok(hydrology.confluenceCount > 0, label + " must contain a real confluence");
            let channelCells = 0;
            for (let index = 0; index < hydrology.channel.length; index++) {
                if (!hydrology.channel[index]) continue;
                channelCells += 1;
                const target = hydrology.flowTarget[index];
                assert.ok(target >= 0 && target < hydrology.channel.length, label + " channel target out of range");
                if (target !== index) {
                    assert.ok(hydrology.heights[target] <= hydrology.heights[index] + 1e-6,
                        label + " uphill channel at " + index);
                }
                if (target !== index && hydrology.channel[target]) {
                    assert.ok(hydrology.flowAccum[target] >= hydrology.flowAccum[index] - 1e-3,
                        label + " discharge falls downstream at " + index);
                    assert.ok(hydrology.channelWidth[target] >= hydrology.channelWidth[index] - 1e-6,
                        label + " width falls downstream at " + index);
                    assert.ok(hydrology.channelWidth[target] - hydrology.channelWidth[index] <= 0.56,
                        label + " width jumps more than a river should at " + index);
                }
                // Every carved or derived reach must reach the sea, a lake or
                // a real closed sink. A chain that wanders into dry land is a
                // disconnected channel, not a river.
                let cursor = index, steps = 0, reachesWater = false;
                while (steps++ < 512) {
                    if (hydrology.water[cursor] || hydrology.lakeBasin[cursor] >= 0) {
                        reachesWater = true;
                        break;
                    }
                    const next = hydrology.flowTarget[cursor];
                    if (next === cursor) { reachesWater = true; break; }
                    if (next < 0) break;
                    cursor = next;
                }
                assert.ok(reachesWater, label + " disconnected channel at " + index);
            }
            assert.ok(channelCells > 50, label + " network is too sparse");
            for (const river of hydrology.rivers) {
                const outlet = hydrology.width * river.outlet.y + river.outlet.x;
                assert.ok(hydrology.water[outlet] || hydrology.waterDistance[outlet] <= 1
                    || river.mouthType === "basin", label + " river ends away from a coast or sink");
                assert.ok(river.width > 0 && river.order > 0, label + " river has no reach geometry");
            }
        }
    }
});

test("the same seed regenerates the same river hierarchy and discharge", () => {
    const options = { ...OPTIONS, size: "standard", climate: "temperate" };
    const build = () => {
        const data = generateWorldData(SEED, options);
        return buildHydrology({
            seed: SEED, width: data.dims.w, height: data.dims.h, sea: data.sea,
            climate: options.climate, heights: data.heights, moistures: data.moistures,
            temperatures: data.temperatures, resolution: data.resolution, pixW: data.pixW,
            pixH: data.pixH, riverPaths: data.rivers,
        });
    };
    const first = build(), second = build();
    assert.deepEqual(Array.from(first.channel), Array.from(second.channel));
    assert.deepEqual(Array.from(first.streamOrder), Array.from(second.streamOrder));
    assert.deepEqual(Array.from(first.flowAccum), Array.from(second.flowAccum));
    assert.deepEqual(Array.from(first.channelWidth), Array.from(second.channelWidth));
    assert.deepEqual(Array.from(first.orderCounts), Array.from(second.orderCounts));
    assert.equal(first.maxStreamOrder, second.maxStreamOrder);
});

test("pollution travels downstream with the drainage and filters cut the load", () => {
    setup();
    for (const region of Object.values(state.water.regions)) region.pollution = 0.45;
    state.water.revision += 1;
    waterEffectsAt(0, 0);
    const hydrology = state.hydrology;
    const groups = new Map();
    for (let index = 0; index < hydrology.channel.length; index++) {
        if (!hydrology.channel[index] || hydrology.riverId[index] < 0) continue;
        const id = hydrology.riverId[index];
        if (!groups.has(id)) groups.set(id, []);
        groups.get(id).push(index);
    }
    const cells = [...groups.values()].sort((a, b) => b.length - a.length)[0];
    assert.ok(cells && cells.length >= 4, "a river with several channel cells is required");
    cells.sort((a, b) => hydrology.flowAccum[a] - hydrology.flowAccum[b] || a - b);
    const head = cells[0], mouth = cells[cells.length - 1];
    const headX = head % hydrology.width, headY = (head / hydrology.width) | 0;
    const mouthX = mouth % hydrology.width, mouthY = (mouth / hydrology.width) | 0;
    const upstream = waterRiverQualityAt(headX, headY);
    const downstream = waterRiverQualityAt(mouthX, mouthY);
    assert.ok(downstream > upstream,
        "downstream load " + downstream + " must exceed headwater load " + upstream);
    assert.ok(waterSurveyAt(mouthX, mouthY).sample.upstreamPollution > 0,
        "the survey must expose the upstream load it priced");

    // A filter bed on an upper reach removes part of what the mouth sees. It
    // has to stand below some accumulated load, not on the first headwater
    // cell where the load is still zero.
    const filterCell = cells[Math.max(1, Math.floor(cells.length / 3))];
    const filterX = filterCell % hydrology.width, filterY = (filterCell / hydrology.width) | 0;
    state.water.tiles[filterX + ":" + filterY] = {
        works: { filter: { year: 1, condition: 1, level: 2, mode: null, lastYear: 0, output: 0, stock: 0, storage: 0 } },
        drained: false, restored: false, lastYear: 1,
    };
    state.water.revision += 1;
    waterEffectsAt(0, 0);
    assert.ok(waterRiverQualityAt(mouthX, mouthY) < downstream,
        "an upstream filter must lower the downstream load");
});

test("snowmelt belongs to snowy climates and the wet-season flush to wet ones", () => {
    const tropical = waterSeasonAt(0, "tropical");
    assert.equal(tropical.melt, 0, "tropical rivers do not receive snowmelt");
    assert.ok(tropical.wetFlush > 0.5, "the tropical wet season still raises flow");
    const taiga = waterSeasonAt(70, "taiga");
    assert.ok(taiga.melt > 0.5, "the taiga spring is driven by the snow pack");
    assert.ok(taiga.wetFlush < 0.2);
    const temperate = waterSeasonAt(80, "temperate");
    assert.ok(temperate.floodBias >= waterSeasonAt(180, "temperate").floodBias);
});

test("the survey, the map helper and combat share one ice model", () => {
    setup();
    const hydrology = state.hydrology;
    const season = waterSeasonAt(350, OPTIONS.climate);
    let aquatic = 0, frozen = 0;
    for (let index = 0; index < hydrology.type.length; index += 3) {
        const typeId = Object.keys(WATER_TYPES)[hydrology.type[index]];
        const definition = WATER_TYPES[typeId];
        if (!definition?.aquatic) continue;
        aquatic++;
        const profile = hydrologyProfileAt(hydrology, index % hydrology.width, (index / hydrology.width) | 0, {
            dayOfYear: 350, climate: OPTIONS.climate, seaLevel: state.seaLevel, seed: SEED,
        });
        const expected = waterIceCoverAt(hydrology, index, season);
        assert.equal(profile.iceCover, expected, "ice cover disagrees at " + index);
        if (profile.frozen) frozen++;
    }
    assert.ok(aquatic > 0);
    assert.ok(frozen > 0, "a late-autumn temperate map must expose some frozen water");
});

test("a legacy water snapshot gains the new region fields safely", () => {
    setup();
    const snapshot = serializeWater();
    snapshot.version = 1;
    for (const region of Object.values(snapshot.regions)) {
        delete region.shortage;
        delete region.shock;
        delete region.salinity;
        delete region.intrusion;
    }
    restoreWater(snapshot);
    assert.equal(validateWaterSnapshot(snapshot), true, "a v1 water ledger must still validate");
    for (const region of Object.values(state.water.regions)) {
        assert.equal(region.shortage, 0);
        assert.equal(region.shock, 0);
        assert.equal(region.salinity, 0);
        assert.equal(region.intrusion, 0);
    }
});

test("land movement pays for real water crossings and a bridge removes the ford penalty", () => {
    setup();
    const dry = findGrid((hydrology, index) => !hydrology.water[index]
        && !hydrology.channel[index] && hydrology.wet[index] === 0 && hydrology.waterDistance[index] > 6);
    assert.ok(dry, "the seed needs dry inland ground for the baseline step");
    assert.equal(waterTravelCostAt(dry.x, dry.y), 1, "ordinary dry ground must stay at unit cost");

    const channel = findGrid((hydrology, index) => hydrology.channel[index] === 1
        && !hydrology.water[index] && hydrology.riverId[index] >= 0);
    assert.ok(channel, "the movement test needs a real ford");
    const fordCost = waterTravelCostAt(channel.x, channel.y);
    assert.ok(fordCost > 1.4, "a ford must cost real travel time, got " + fordCost);
    assert.ok(waterSurveyAt(channel.x, channel.y).sample.travelCost === fordCost,
        "the survey must expose the same movement cost the simulation pays");

    const key = channel.x + ":" + channel.y;
    state.water.tiles[key] = {
        works: { bridge: { year: 1, condition: 1, level: 1, mode: null, lastYear: 0, output: 0, stock: 0, storage: 0 } },
        drained: false, restored: false, lastYear: 1,
    };
    state.water.revision += 1;
    const bridgeCost = waterTravelCostAt(channel.x, channel.y);
    assert.equal(bridgeCost, 1, "a maintained bridge must remove the ford penalty");
    assert.ok(bridgeCost < fordCost);
    assert.equal(waterSurveyAt(channel.x, channel.y).sample.crossingMode, "bridge");
    assert.equal(waterSurveyAt(channel.x, channel.y).sample.travelCost, 1);
});

test("hydrology invariants hold across seeds and climates, not only the reference realm", () => {
    for (const [seed, climate] of [[101, "tropical"], [202, "temperate"], [303, "coastal"], [424242, "coastal"]]) {
        const data = generateWorldData(seed, { ...OPTIONS, climate });
        const hydrology = buildHydrology({
            seed, width: data.dims.w, height: data.dims.h, sea: data.sea, climate,
            heights: data.heights, moistures: data.moistures, temperatures: data.temperatures,
            resolution: data.resolution, pixW: data.pixW, pixH: data.pixH, riverPaths: data.rivers,
        });
        assert.ok(hydrology.counts.rivers > 0 && hydrology.counts.lakes > 0, "seed " + seed + " needs real water");
        assert.ok(hydrology.lakeInflowEdges, "seed " + seed + " must cache its lake inflow edges");
        for (const [id, index] of hydrology.lakeInflowEdges) {
            assert.ok(id >= 0 && hydrology.lakeBasin[index] === id && hydrology.channel[index] === 1,
                "seed " + seed + " has a bogus lake inflow edge");
        }
        for (const river of hydrology.rivers) {
            const outlet = hydrologyIndexAt(hydrology, river.outlet.x, river.outlet.y);
            assert.ok(hydrology.water[outlet] === 1 || hydrology.waterDistance[outlet] <= 1,
                "seed " + seed + " has a river without a real mouth");
        }
        for (let index = 0; index < hydrology.channel.length; index++) {
            if (!hydrology.channel[index]) continue;
            const target = hydrology.flowTarget[index];
            assert.ok(target === index || hydrology.heights[target] <= hydrology.heights[index] + 1e-6,
                "seed " + seed + " has an uphill channel at " + index);
        }
    }
});

test("a reservoir only shields floods in its own province", () => {
    setup();
    const origin = findGrid((hydrology, index) => hydrology.channel[index] === 1
        && !hydrology.water[index] && hydrology.riverId[index] >= 0);
    assert.ok(origin);
    const originRegion = surveyAt(origin.x, origin.y).region.id;
    const makeEvent = revision => {
        state.water.events = [{
            id: "flood:1:" + origin.x + ":" + origin.y, kind: "flood", year: 1,
            x: origin.x, y: origin.y, label: "River flood", note: "test",
            severity: 0.9, active: true, resolvedYear: 0,
            repairCost: { gold: 5, wood: 4, stone: 2 }, effect: "test",
        }];
        state.water.revision = revision;
    };
    const reservoir = () => ({ year: 1, condition: 1, level: 3, mode: null, lastYear: 0, output: 0, stock: 0, storage: 0 });
    const sameRegion = [];
    const otherRegion = [];
    for (let y = 1; y < state.worldH - 1 && (sameRegion.length < 6 || otherRegion.length < 6); y++) {
        for (let x = 1; x < state.worldW - 1; x++) {
            if (state.hydrology.water[y * state.worldW + x]) continue;
            const id = surveyAt(x, y).region.id;
            if (id === originRegion && sameRegion.length < 6) sameRegion.push(x + ":" + y);
            else if (id !== originRegion && otherRegion.length < 6) otherRegion.push(x + ":" + y);
            if (sameRegion.length >= 6 && otherRegion.length >= 6) break;
        }
    }
    assert.equal(sameRegion.length, 6);
    assert.equal(otherRegion.length, 6);
    makeEvent(state.water.revision + 1);
    waterEffectsAt(0, 0);
    const open = waterFloodExtent();
    const openDepth = waterFloodAt(origin.x, origin.y);

    state.water.tiles = {};
    for (const key of otherRegion) state.water.tiles[key] = {
        works: { reservoir: reservoir() }, drained: false, restored: false, lastYear: 1,
    };
    makeEvent(state.water.revision + 1);
    waterEffectsAt(0, 0);
    const foreign = waterFloodExtent();
    assert.equal(foreign.cells, open.cells, "a reservoir in another province must not change this flood");
    assert.equal(waterFloodAt(origin.x, origin.y), openDepth);

    state.water.tiles = {};
    for (const key of sameRegion) state.water.tiles[key] = {
        works: { reservoir: reservoir() }, drained: false, restored: false, lastYear: 1,
    };
    makeEvent(state.water.revision + 1);
    waterEffectsAt(0, 0);
    const local = waterFloodExtent();
    assert.ok(local.cells <= open.cells, "local storage must not enlarge the flood");
    assert.ok(waterFloodAt(origin.x, origin.y) <= openDepth, "local storage must not deepen the flood");
    assert.ok(local.cells < open.cells || waterFloodAt(origin.x, origin.y) < openDepth,
        "six reservoirs in the flooded province must reduce its flood");
});

test("a surge wears the levees that stand in it, so flood defences can fail", () => {
    setup(SEED, { ...OPTIONS, climate: "coastal" });
    const shore = findCoastalLand();
    const first = beginStormSurge({ x: shore.x, y: shore.y, severity: 0.9, heightM: 3.6 });
    assert.equal(first.ok, true);
    const key = first.event.x + ":" + first.event.y;
    state.water.tiles[key] = {
        // A weakened levee no longer overtops this surge. A full one would keep
        // its own crest dry and correctly take no wave damage.
        works: { levee: { year: 1, condition: 0.5, level: 1, mode: null, lastYear: 0, output: 0, stock: 0, storage: 0 } },
        drained: false, restored: false, lastYear: 1,
    };
    state.water.revision += 1;
    state.dayOfYear += 7;
    const second = beginStormSurge({ x: shore.x, y: shore.y, severity: 0.9, heightM: 3.6 });
    assert.equal(second.ok, true);
    assert.ok(second.damage.works >= 1, "the surge must hit the levee standing in its footprint");
    const levee = state.water.tiles[key].works.levee;
    assert.ok(levee.condition < 0.5, "the levee must lose condition when overtopped");
    assert.equal(levee.lastWaterDamage, "storm-surge");
    assert.match(second.event.effect, /water work/i);
});

test("a 25-year run keeps the ledger bounded and validates its save", () => {
    setup();
    for (let year = 1; year <= 25; year++) {
        state.year = year;
        state.dayOfYear = (year - 1) * 4 % 360;
        state.seasonIndex = year % 4;
        updateWater({ force: true });
        assert.ok(Object.keys(state.water.tiles).length <= WATER_LIMITS.tileLimit);
        assert.ok(state.water.events.length <= WATER_LIMITS.events);
        assert.ok(state.water.history.length <= WATER_LIMITS.history);
    }
    const snapshot = serializeWater();
    assert.equal(validateWaterSnapshot(snapshot), true);
    assert.ok(state.water.events.length >= 0);
    assert.ok(waterEventList().length <= WATER_LIMITS.events);
    const stats = waterRealmSnapshot();
    assert.ok(stats.quality >= 4 && stats.quality <= 98);
    assert.ok(Number.isFinite(stats.navigation));
    assert.ok(stats.shortage >= 0 && stats.shortage <= 1);
    assert.ok(stats.flood.cells <= 1500);
});
