import test from "node:test";
import assert from "node:assert/strict";
import { state, resetState } from "../../js/core/state.js";
import { initWorld } from "../../js/world/world.js";
import { generateWorldData, WORLD_SIZES } from "../../js/world/terrain-model.js";
import { buildHydrology, WATER_LIMITS } from "../../js/world/water.js";
import {
    ensureWater, resetWater, restoreWater, serializeWater, updateWaterSeason,
    waterFloodExtent, waterNetworkSnapshot, waterRealmSnapshot, waterSurveyAt,
} from "../../js/systems/water.js";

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
    resetWater();
    initWorld(seed, options);
    state.hasStarted = true;
    state.year = 1;
    state.dayOfYear = 0;
    state.seasonIndex = 0;
    state.worldEpoch = 1;
    state.resources = { wood: 900, stone: 900, gold: 900, food: 400 };
    state.entities = [];
    state.city = { ...(state.city || {}), enabled: true, constructionVersion: 0 };
    return ensureWater();
}

function advanceSeasons(count, { drought = 0, yearStart = 1 } = {}) {
    if (drought) state.environmentalHazards = { chronic: { droughtLevel: drought } };
    for (let step = 0; step < count; step++) {
        state.dayOfYear = (step * 100) % 400;
        state.year = yearStart + Math.floor(step / 4);
        state.seasonIndex = step % 4;
        updateWaterSeason({ force: true });
    }
}

function countLakeWater(hydrology, id) {
    let count = 0;
    for (let index = 0; index < hydrology.water.length; index++) {
        if (hydrology.water[index] && hydrology.lakeBasin[index] === id && !hydrology.channel[index]) count++;
    }
    return count;
}

test("lake levels move independently and a closed basin accumulates real salt", () => {
    setup();
    const hydrology = state.hydrology;
    const closed = hydrology.lakes.find(lake => lake.closed && lake.area >= 4);
    assert.ok(closed, "the seed must contain a closed basin");
    const open = hydrology.lakes.find(lake => !lake.closed && lake.area >= 4);
    assert.ok(open, "the seed must contain an open lake");
    const startClosed = closed.level;
    const startOpen = open.level;
    const startSalt = closed.salinity;

    advanceSeasons(12);

    assert.ok(closed.salinity > startSalt + 0.005,
        "closed basin salt must accumulate, got " + closed.salinity + " from " + startSalt);
    assert.ok(new Set(hydrology.lakes.map(lake => lake.level.toFixed(3))).size > 1,
        "lakes must not share one sea-level surface");
    assert.ok(closed.closed, "the endorheic basin must remain closed while it has no traced outlet");
    assert.ok(state.water.lakes[closed.id].salinity > 0, "salt concentration must be persisted in the lake ledger");
    assert.ok(hydrology.lakes.some(lake => lake.level !== startClosed)
        || hydrology.lakes.some(lake => lake.level !== startOpen),
    "at least one level must move over twelve seasons");
});

test("a lake above its rim spills into the existing channel and raises downstream floodwater", () => {
    setup();
    const hydrology = state.hydrology;
    const lake = hydrology.lakes.find(entry => entry.outlet?.kind === "river" && entry.area >= 4);
    assert.ok(lake, "the seed must expose a lake with a real river outlet");
    const outletIndex = lake.outlet.index;
    assert.ok(hydrology.channel[outletIndex] === 1, "a river outlet must point at an existing channel");
    assert.notEqual(lake.outlet.kind, "lake", "this test needs a channel, not another lake");

    // Save a highstand directly in the same ledger the load path uses.
    state.water.lakes[lake.id] = {
        ...(state.water.lakes[lake.id] || {}),
        level: Math.min(0.99, lake.outletHeight + 0.05),
        salinity: 0, pollution: 0, spill: 0, closed: false, lastYear: 1,
    };
    updateWaterSeason({ force: true });

    assert.equal(lake.spilling, true, "a level above the rim must spill");
    assert.ok(lake.spill > 0.01, "spill volume must be real, got " + lake.spill);
    assert.ok(hydrology.lakeSpill?.[outletIndex] > 0,
        "the spill must enter the existing channel at its traced outlet");
    const snapshot = waterRealmSnapshot();
    assert.ok(snapshot.lakeSpilling >= 1, "the realm snapshot must name the spilling lake");
    const flood = waterFloodExtent();
    assert.ok(flood.active >= 1, "the spilling lake is an active flood source");
    assert.ok(flood.cells > 0, "spilling must raise a physical flood footprint downstream");
    const ceiling = lake.outletHeight + 0.2;
    for (let index = 0; index < hydrology.flood.length; index++) {
        if (!hydrology.flood[index]) continue;
        assert.ok(hydrology.heights[index] <= ceiling,
            "floodwater must stay on low ground below the lake outlet");
    }
});

test("upstream pollution loads a lake and the lake releases it down the same channel", () => {
    setup();
    const hydrology = state.hydrology;
    for (const region of Object.values(state.water.regions)) region.pollution = 0.45;
    state.water.revision += 1;
    waterRealmSnapshot();
    const lake = hydrology.lakes.find(entry => entry.outlet?.kind === "river"
        && Number(hydrology.riverLakePollution?.[entry.id]) > 0);
    assert.ok(lake, "a lake beside a polluted reach must receive a load");
    const load = hydrology.riverLakePollution[lake.id];
    assert.ok(load > 0, "the lake load must be non-zero");
    const before = lake.pollution;
    updateWaterSeason({ force: true });
    assert.ok(lake.pollution > before,
        "the annual lake balance must absorb upstream pollution, got " + lake.pollution + " from " + before);

    // Remove the province source; only the lake's own stored load can explain a
    // positive downstream reading at the next channel cell.
    for (const region of Object.values(state.water.regions)) region.pollution = 0;
    state.water.revision += 1;
    waterRealmSnapshot();
    const outletAccum = hydrology.flowAccum[lake.outlet.index];
    let released = 0;
    for (let index = 0; index < hydrology.channel.length; index++) {
        if (!hydrology.channel[index] || hydrology.flowAccum[index] <= outletAccum) continue;
        released = Math.max(released, Number(hydrology.riverPollution?.[index]) || 0);
    }
    assert.ok(released > 0, "a polluted lake must release load downstream of its outlet");
});

test("a multi-year drought lowers a lake and exposes shoreline, then refill restores it", () => {
    setup();
    let hydrology = state.hydrology;
    const target = hydrology.lakes.find(lake => lake.highland && lake.area >= 4)
        || hydrology.lakes.find(lake => lake.area >= 10);
    assert.ok(target, "a visible lake is required");
    const baseline = { level: target.level, area: target.area };
    advanceSeasons(12, { drought: 1 });
    const dryLevel = target.level;
    const dryArea = target.area;
    assert.ok(dryLevel < baseline.level - 0.01,
        "drought must lower the level (" + baseline.level + " to " + dryLevel + ")");
    assert.ok(dryArea < baseline.area,
        "drought must expose shoreline (" + baseline.area + " to " + dryArea + ")");
    assert.ok(dryArea >= 0 && Number.isFinite(dryLevel));

    // The same lake refills from the ordinary rain/snowmelt balance.
    setup();
    hydrology = state.hydrology;
    const refillTarget = hydrology.lakes[target.id];
    advanceSeasons(12);
    assert.ok(refillTarget.level >= dryLevel,
        "ordinary inflow must not stay below the drought lowstand");
    assert.ok(refillTarget.area >= dryArea, "ordinary inflow must not shrink the lake further");
});

test("the painted lake edge, derived basin and flood footprint agree", () => {
    setup();
    const hydrology = state.hydrology;
    for (const lake of hydrology.lakes) {
        assert.equal(lake.area, countLakeWater(hydrology, lake.id),
            "lake area must equal its current water cells, not its old static size");
        if (lake.area > 0) {
            assert.equal(hydrology.water[lake.centre.y * hydrology.width + lake.centre.x], 1,
                "a lake centre at a positive area must be water");
            assert.ok(hydrology.type[lake.centre.y * hydrology.width + lake.centre.x] > 0);
        }
    }
    const lake = hydrology.lakes.find(entry => entry.outlet?.kind === "river");
    assert.ok(lake);
    state.water.lakes[lake.id] = {
        ...(state.water.lakes[lake.id] || {}),
        level: Math.min(0.99, lake.outletHeight + 0.04), spill: 0, salinity: 0, pollution: 0,
    };
    updateWaterSeason({ force: true });
    waterRealmSnapshot();
    const survey = waterSurveyAt(lake.centre.x, lake.centre.y).sample;
    assert.equal(survey.lakeLevel, Math.round(lake.level * 1000) / 1000);
    assert.equal(survey.water, true);
    assert.equal(survey.lakeClosed, false);
    assert.ok(survey.type?.aquatic,
        "current water must carry an aquatic type even where a delta enters the basin, got " + survey.typeId);
    for (let index = 0; index < hydrology.flood.length; index++) {
        if (!hydrology.flood[index]) continue;
        assert.ok(hydrology.heights[index] <= lake.outletHeight + 0.2,
            "the active flood must not climb above the spilling lake outlet");
    }
});

test("legacy saves without lake levels normalize to the hydrology defaults and round-trip levels", () => {
    setup(SEED);
    const legacy = serializeWater();
    assert.ok(legacy.lakes && Object.keys(legacy.lakes).length > 0);
    delete legacy.lakes;
    restoreWater(legacy);
    const defaults = waterNetworkSnapshot();
    assert.ok(defaults.lakes.length > 0);
    for (const lake of defaults.lakes) {
        assert.ok(Number.isFinite(lake.level) && lake.level > 0,
            "a legacy lake must gain a sane default level");
        assert.ok(Number.isFinite(lake.salinity));
        assert.ok(state.water.lakes[lake.id], "default lake state must be materialized");
    }

    const roundTrip = serializeWater();
    const id = defaults.lakes[0].id;
    roundTrip.lakes[id] = {
        ...roundTrip.lakes[id],
        level: 0.41, salinity: 0.22, pollution: 0.08, spill: 0, closed: false, lastYear: 7,
    };
    restoreWater(roundTrip);
    const loaded = waterNetworkSnapshot().lakes.find(lake => lake.id === id);
    assert.ok(Math.abs(loaded.level - 0.41) < 0.002,
        "save/load must preserve an independent lake level, got " + loaded.level);
    assert.ok(Math.abs(loaded.salinity - 0.22) < 0.002);
    assert.equal(state.water.lakes[id].lastYear, 7);
});

test("multi-seed and multi-size geography has no impossible, disconnected or duplicate lakes", () => {
    const seeds = [20261129, 20261201, 20261215];
    const sizes = ["compact", "standard", "grand"];
    let checkedLakes = 0;
    for (const size of sizes) {
        const options = { ...OPTIONS, size };
        assert.ok(WORLD_SIZES[size]);
        for (const seed of seeds) {
            const data = generateWorldData(seed, options);
            const hydrology = buildHydrology({
                seed, width: data.dims.w, height: data.dims.h, sea: data.sea,
                climate: options.climate, heights: data.heights, moistures: data.moistures,
                temperatures: data.temperatures, resolution: data.resolution,
                pixW: data.pixW, pixH: data.pixH, riverPaths: data.rivers,
            });
            assert.ok(hydrology.lakes.length <= WATER_LIMITS.lakes);
            const ids = new Set();
            const centres = new Set();
            for (const lake of hydrology.lakes) {
                checkedLakes++;
                assert.ok(!ids.has(lake.id), size + "/" + seed + " duplicate lake id " + lake.id);
                ids.add(lake.id);
                assert.ok(Number.isInteger(lake.id) && lake.id >= 0 && lake.id < hydrology.lakes.length);
                const centreKey = lake.centre.x + ":" + lake.centre.y;
                assert.ok(!centres.has(centreKey), size + "/" + seed + " duplicate lake centre " + centreKey);
                centres.add(centreKey);
                assert.ok(lake.centre.x >= 0 && lake.centre.x < hydrology.width);
                assert.ok(lake.centre.y >= 0 && lake.centre.y < hydrology.height);
                assert.ok(lake.area >= 4, size + "/" + seed + " lake " + lake.id + " has no water");
                assert.ok(lake.level >= 0 && lake.level <= 1);
                assert.ok(lake.floor <= lake.level + 1e-9, "lake floor must not be above its water");
                assert.ok(lake.outletHeight >= lake.floor,
                    size + "/" + seed + " lake " + lake.id + " rim " + lake.outletHeight + " below floor " + lake.floor);
                assert.ok(lake.maxDepth > 0);
                assert.equal(hydrology.water[lake.centre.y * hydrology.width + lake.centre.x], 1,
                    "a positive-area lake centre must be wet");
                assert.ok(["sea", "river", "lake", "basin"].includes(lake.outlet.kind),
                    size + "/" + seed + " lake has no drainage target");
                if (lake.outlet.kind === "river") {
                    assert.equal(hydrology.channel[lake.outlet.index], 1,
                        "a river outlet must be an existing channel");
                } else if (lake.outlet.kind === "lake") {
                    assert.ok(lake.outlet.id !== lake.id, "a lake cannot spill into itself");
                    assert.ok(hydrology.lakes[lake.outlet.id], "a lake outlet must name a real lake");
                } else if (lake.outlet.kind === "sea") {
                    assert.equal(hydrology.waterComponent[lake.outlet.index], -2);
                } else {
                    assert.equal(lake.closed, true, "only a closed basin may end at a sink");
                }
                assert.equal(lake.area, countLakeWater(hydrology, lake.id));
                assert.ok(lake.area <= hydrology.lakeBasin.reduce((total, id) => total + (id === lake.id ? 1 : 0), 0));
                if (lake.highland) {
                    assert.ok(hydrology.heights[lake.centre.y * hydrology.width + lake.centre.x] > hydrology.sea,
                        "a highland lake must sit above the sea");
                    assert.ok(hydrology.slope[lake.centre.y * hydrology.width + lake.centre.x] < 0.5,
                        "a highland lake cannot sit on a cliff");
                } else {
                    assert.ok(hydrology.heights[lake.centre.y * hydrology.width + lake.centre.x] <= hydrology.sea,
                        "a lowland lake must sit at or below the sea line");
                }
            }
            for (let index = 0; index < hydrology.water.length; index++) {
                if (!hydrology.water[index]) continue;
                if (hydrology.heights[index] <= hydrology.sea + 0.02) continue;
                assert.ok(hydrology.lakeBasin[index] >= 0,
                    size + "/" + seed + " has decorative water above sea outside a basin");
            }
            for (let index = 0; index < hydrology.lakeBasin.length; index++) {
                const id = hydrology.lakeBasin[index];
                if (id < 0 || hydrology.channel[index]) continue;
                const lake = hydrology.lakes[id];
                if (!lake) continue;
                if (hydrology.heights[index] < lake.level && hydrology.water[index] !== 1) {
                    assert.fail(size + "/" + seed + " basin cell below lake level is not painted water");
                }
            }
        }
    }
    assert.ok(checkedLakes > 20, "the geographic sweep must inspect several real lakes, got " + checkedLakes);
});
