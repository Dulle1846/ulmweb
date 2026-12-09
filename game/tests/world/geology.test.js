import test from "node:test";
import assert from "node:assert/strict";
import {
    GEOLOGY_CAVE_KINDS, GEOLOGY_DEEP_FINDS, GEOLOGY_EVENTS, GEOLOGY_FORMATIONS,
    GEOLOGY_FOSSILS, GEOLOGY_GOODS, GEOLOGY_LIMITS, GEOLOGY_MINERALS,
    GEOLOGY_PROCESSING, GEOLOGY_QUESTS, GEOLOGY_REGIONS, GEOLOGY_REQUIREMENTS,
    GEOLOGY_SOIL_TYPES, geologyDeepFindById, geologyEventById, geologyProcessingFor,
    geologyQuestById,
    geologyChemistryFor, geologyCompositionFor, geologyErosionFor, geologyFloodFor,
    geologyMarkerFor, geologyProfileAt, geologyRawFertility, geologyRegionFor,
    geologySoilAreaFor, geologySoilById, geologyStrataFor,
} from "../../js/world/geology.js";

const SEED = 20261129;
const BASE = Object.freeze({
    seed: SEED, climate: "temperate", height: 0.45, sea: 0.30,
    moisture: 0.58, temperature: 0.58, resources: 50,
    slope: 0.18, vegetationCover: 0.55, hedgeProtection: 0,
    terrainFertility: 62,
});

function context(overrides = {}) {
    return { ...BASE, x: 40, y: 40, ...overrides };
}

function profilesForGrid(size = 36, overrides = {}) {
    const rows = [];
    for (let y = 5; y < 5 + size; y++) {
        for (let x = 5; x < 5 + size; x++) {
            const h = 0.38 + ((x * 13 + y * 7) % 23) / 100;
            const m = 0.36 + ((x * 5 + y * 11) % 26) / 100;
            rows.push(geologyProfileAt(x, y, context({ x, y, height: h, moisture: m, ...overrides })));
        }
    }
    return rows;
}

test("1.4 declares all ten points and a deep regional catalogue", () => {
    assert.equal(GEOLOGY_REQUIREMENTS.length, 10);
    assert.deepEqual(GEOLOGY_REQUIREMENTS.map(entry => entry.id), Array.from({ length: 10 }, (_, index) => "1.4." + (index + 1)));
    assert.equal(GEOLOGY_SOIL_TYPES.length, 18);
    assert.ok(GEOLOGY_SOIL_TYPES.every(soil => soil.composition && soil.fertility >= 0 && soil.bearing >= 0 && Number.isFinite(soil.ph)));
    assert.equal(GEOLOGY_REGIONS.length, 18);
    assert.ok(GEOLOGY_REGIONS.every(region => region.soilWeights.length >= 2 && region.deposits.length >= 2 && region.formations.length >= 3 && region.noteDe.length > 10));
    assert.equal(Object.keys(GEOLOGY_MINERALS).length, 38);
    assert.equal(GEOLOGY_FORMATIONS.length, 24);
    assert.equal(GEOLOGY_FOSSILS.length, 16);
    assert.equal(GEOLOGY_CAVE_KINDS.length, 12);
    assert.equal(GEOLOGY_LIMITS.version, 3);
    assert.equal(GEOLOGY_LIMITS.tileLimit, 512);
    assert.equal(Object.keys(GEOLOGY_GOODS).length, 8);
    assert.equal(GEOLOGY_EVENTS.length, 5);
    assert.equal(GEOLOGY_DEEP_FINDS.length, 8);
    assert.equal(GEOLOGY_QUESTS.length, 3);
    assert.equal(GEOLOGY_LIMITS.contractLimit, 4);
    assert.equal(GEOLOGY_LIMITS.maxCaveDepth, 12);
    assert.equal(geologyEventById('earthquake').labelDe, 'Earthquake');
    assert.equal(geologyDeepFindById('drowned-library').knowledge, 4);
    assert.equal(geologyQuestById('archive').target, 2);
    assert.equal(geologyProcessingFor('iron').stage2, 'metal');
    assert.equal(geologyProcessingFor('clay').stage3, 'materials');
    assert.ok(Object.values(GEOLOGY_PROCESSING).every(entry => entry.noteDe.length > 8));
    assert.ok(GEOLOGY_LIMITS.prospectCost.gold > 0);
    assert.ok(GEOLOGY_LIMITS.terraceCost.stone > 0);
});

test("the same tile always yields the same geology; a different seed does not", () => {
    const first = geologyProfileAt(51, 63, context({ x: 51, y: 63 }));
    const second = geologyProfileAt(51, 63, context({ x: 51, y: 63 }));
    assert.deepEqual(first, second);
    const other = geologyProfileAt(51, 63, context({ x: 51, y: 63, seed: SEED + 1 }));
    assert.notDeepEqual(
        [first.soil.id, first.composition.clay, first.deposit?.id, first.cave?.kind],
        [other.soil.id, other.composition.clay, other.deposit?.id, other.cave?.kind],
    );
});

test("soil areas produce several real soil types with a normalized mixture", () => {
    const rows = profilesForGrid();
    const soils = new Set(rows.map(row => row.soil.id));
    assert.ok(soils.size >= 4, "a temperate region should expose several soils: " + [...soils].join(","));
    assert.ok(soils.has("loam") || soils.has("silt"));
    for (const row of rows.slice(0, 120)) {
        const sum = Object.values(row.composition).reduce((total, value) => total + value, 0);
        assert.ok(Math.abs(sum - 1) <= 0.006, "composition must sum to one: " + sum);
        assert.ok(row.composition.clay >= 0 && row.composition.sand >= 0);
        assert.ok(row.composition.gravel >= 0 && row.composition.rock >= 0);
        assert.ok(row.fertility >= 8 && row.fertility <= 100);
    }
});

test("individual soil areas differ in fertility and named soil changes the ceiling", () => {
    const loam = geologyProfileAt(44, 44, context({ x: 44, y: 44, terrainFertility: 70 }));
    const sand = geologyProfileAt(30, 30, context({ x: 30, y: 30, terrainFertility: 70, climate: "coastal", height: 0.34, moisture: 0.32 }));
    assert.equal(loam.soil.id, "loam");
    assert.equal(sand.soil.id, "sand");
    assert.ok(loam.fertility > sand.fertility, "loam must outyield sand: " + loam.fertility + " vs " + sand.fertility);
    assert.ok(loam.rawFertility > 0 && loam.agriculture.maxFertility === loam.fertility);
    assert.ok(loam.agriculture.growthFactor > 0.75 && loam.agriculture.growthFactor <= 1.18);
    const patches = new Set();
    for (let x = 10; x < 80; x += 2) {
        for (let y = 10; y < 80; y += 2) {
            const profile = geologyProfileAt(x, y, context({ x, y }));
            patches.add(profile.patch.x + ":" + profile.patch.y + ":" + profile.patch.fertilityFactor);
        }
    }
    assert.ok(patches.size >= 4, "soil patches must not all share one fertility factor");
    assert.equal(geologySoilById("loam").labelDe, "Loam");
    assert.equal(geologySoilById("nope"), null);
    assert.ok(geologyRawFertility({ height: 0.5, moisture: 0.6 }) > 0);
});

test("erosion follows slope, cover, hedges, terraces and the soil", () => {
    const soil = geologySoilById("loam");
    const region = geologyRegionFor(context());
    const flat = geologyErosionFor(context({ slope: 0.02 }), soil, region, { organic: 0.05 });
    const steep = geologyErosionFor(context({ slope: 0.82 }), soil, region, { organic: 0.05 });
    assert.ok(steep.risk > flat.risk, "a steep slope must erode faster");
    const covered = geologyErosionFor(context({ slope: 0.82, vegetationCover: 0.95 }), soil, region, { organic: 0.05 });
    const hedged = geologyErosionFor(context({ slope: 0.82, hedgeProtection: 0.8 }), soil, region, { organic: 0.05 });
    const terraced = geologyErosionFor(context({ slope: 0.82, terrace: true }), soil, region, { organic: 0.05 });
    assert.ok(covered.risk < steep.risk, "vegetation must slow erosion");
    assert.ok(hedged.risk < steep.risk, "a hedge must slow erosion");
    assert.ok(terraced.risk < steep.risk, "terraces must slow erosion");
    assert.ok(["stable", "slight", "moderate", "severe"].includes(steep.level));
});

test("flood plains are low, wet ground and drainage lowers the risk", () => {
    const region = geologyRegionFor(context({ height: 0.31, moisture: 0.8, climate: "swamp" }));
    const wet = geologyFloodFor(context({ height: 0.31, sea: 0.30, moisture: 0.82, climate: "swamp" }), region, geologySoilById("silt"));
    const high = geologyFloodFor(context({ height: 0.72, sea: 0.30, moisture: 0.30 }), geologyRegionFor(context({ height: 0.72 })), geologySoilById("loam"));
    const drained = geologyFloodFor(context({ height: 0.31, sea: 0.30, moisture: 0.82, climate: "swamp", drainage: true }), region, geologySoilById("silt"));
    assert.equal(wet.floodplain, true);
    assert.ok(wet.risk > 0.2);
    assert.ok(drained.risk < wet.risk);
    assert.equal(high.floodplain, false);
    assert.ok(wet.returnYears <= 12 && wet.depthCm > 0);
});

test("mineral deposits and ore veins are finite, deterministic and regional", () => {
    let deposit = null;
    let vein = null;
    let cave = null;
    for (let y = 0; y < 90 && !(deposit && vein && cave); y++) {
        for (let x = 0; x < 90 && !(deposit && vein && cave); x++) {
            const profile = geologyProfileAt(x, y, context({
                x, y, height: 0.72, moisture: 0.46, climate: "mountain", slope: 0.3,
            }));
            if (profile.deposit && !deposit) deposit = profile.deposit;
            if (profile.deposit?.vein && !vein) vein = profile.deposit;
            if (profile.cave && !cave) cave = profile.cave;
        }
    }
    assert.ok(deposit, "a mountain survey must find a mineral deposit");
    assert.ok(deposit.reserve >= 12 && deposit.remaining === deposit.reserve);
    assert.ok(deposit.depthM > 0);
    assert.ok(vein, "a mountain survey must find an ore vein");
    assert.equal(vein.vein, true);
    assert.ok(Number.isFinite(vein.strikeDeg) && Number.isFinite(vein.dipDeg));
    assert.ok(cave, "a mountain survey must find a cave");
    assert.ok(cave.stability > 0 && cave.stability < 1);
    assert.ok(cave.lengthM > 0 && cave.labelDe.length > 2);
    assert.ok(geologyMarkerFor(context({ x: 51, y: 51 })) === null || geologyMarkerFor(context({ x: 51, y: 51 })).kind.length > 2);
    assert.ok(deposit.noteDe.length > 5, "every mineral carries a use note");
});

test("stratigraphy stacks real formations with ages, aquifers and fossils", () => {
    const rows = profilesForGrid(42, { height: 0.74, moisture: 0.44, climate: "mountain", slope: 0.34 });
    const withFossil = rows.find(row => row.fossils.length > 0);
    const withAquifer = rows.find(row => row.strata.aquifer);
    assert.ok(withFossil, "a mountain grid must preserve at least one fossil");
    assert.ok(withAquifer, "a mountain grid must contain an aquifer horizon");
    for (const row of rows.slice(0, 90)) {
        assert.ok(row.strata.layers.length >= 2 && row.strata.layers.length <= 4);
        assert.ok(row.strata.totalDepthM > row.strata.layers[0].topM);
        assert.ok(row.formation && row.formation.age.length > 2 && row.formation.lithology.length > 2);
        let expectedTop = row.strata.layers[0].topM;
        for (const layer of row.strata.layers) {
            assert.equal(layer.topM, expectedTop);
            assert.ok(layer.bottomM > layer.topM);
            assert.ok(layer.thicknessM >= 1);
            assert.ok(layer.hardness >= 0 && layer.hardness <= 1);
            expectedTop = layer.bottomM;
        }
    }
    const strata = geologyStrataFor(context({ x: 44, y: 44 }), geologyRegionFor(context({ x: 44, y: 44 })));
    assert.ok(strata.layers.length >= 2);
    assert.ok(strata.bedrock.length > 2);
});

test("soil chemistry derives pH, nutrients, salinity and real treatment response", () => {
    const soil = geologySoilById("loam");
    const region = geologyRegionFor(context());
    const flood = geologyFloodFor(context({ moisture: 0.35, height: 0.6 }), region, soil);
    const erosion = geologyErosionFor(context({ slope: 0.05 }), soil, region, { organic: 0.04 });
    const base = geologyChemistryFor(context({ year: 10 }), soil, region, flood, erosion, { clay: 0.22, sand: 0.34, silt: 0.30, chalk: 0, organic: 0.04 }, null);
    assert.ok(base.ph >= 6 && base.ph <= 7 && base.fertilityIndex > 30);
    assert.ok(base.nitrogen > 20 && base.phosphorus > 20 && base.potassium > 20);
    assert.ok(base.humusPct > 0.5 && base.salinity >= 0 && base.compaction > 0);
    const limed = geologyChemistryFor(context({ year: 11 }), soil, region, flood, erosion, { clay: 0.22, sand: 0.34, silt: 0.30, chalk: 0, organic: 0.04 }, { lime: { year: 10, applications: 1 } });
    assert.ok(limed.ph > base.ph, "lime must raise the pH");
    const old = geologyChemistryFor(context({ year: 30 }), soil, region, flood, erosion, { clay: 0.22, sand: 0.34, silt: 0.30, chalk: 0, organic: 0.04 }, { lime: { year: 10, applications: 1 } });
    assert.ok(old.ph < limed.ph, "a ten-year-old lime application must have faded");
    const composted = geologyChemistryFor(context({ year: 11 }), soil, region, flood, erosion, { clay: 0.22, sand: 0.34, silt: 0.30, chalk: 0, organic: 0.04 }, { compost: { year: 10, applications: 2 } });
    assert.ok(composted.nitrogen > base.nitrogen && composted.humusPct > base.humusPct);
    const saline = geologyChemistryFor(context({ year: 10 }), geologySoilById("saline"), geologyRegionFor(context({ climate: "arid", moisture: 0.2 })), flood, erosion, { clay: 0.2, sand: 0.28, silt: 0.17, chalk: 0.1, organic: 0.02 }, null);
    assert.ok(saline.salinity > 30 && saline.limiting === "Salt");
    const gypseous = geologyChemistryFor(context({ year: 11 }), geologySoilById("saline"), geologyRegionFor(context({ climate: "arid", moisture: 0.2 })), flood, erosion, { clay: 0.2, sand: 0.28, silt: 0.17, chalk: 0.1, organic: 0.02 }, { gypsum: { year: 10, applications: 1 } });
    assert.ok(gypseous.salinity < saline.salinity, "gypsum must lower salinity");
});

test("regions differ in soil, deposits, caves and note", () => {
    const samples = [
        ["river-plain", { height: 0.31, moisture: 0.78, climate: "temperate" }],
        ["limestone-karst", { height: 0.78, moisture: 0.42, climate: "mountain", x: 21, y: 21 }],
        ["volcanic-belt", { height: 0.62, moisture: 0.38, climate: "volcanic", x: 61, y: 61 }],
        ["coastal-dunes", { height: 0.31, moisture: 0.34, climate: "coastal", x: 81, y: 81 }],
        ["arid-badlands", { height: 0.4, moisture: 0.18, climate: "arid", x: 101, y: 101 }],
    ];
    const found = new Set();
    for (const [expected, overrides] of samples) {
        const region = geologyRegionFor(context(overrides));
        found.add(region.id);
        if (region.id === expected) assert.ok(region.noteDe.length > 10);
    }
    assert.ok(found.size >= 4, "different climates and heights must produce different provinces: " + [...found].join(","));
    const karst = geologyProfileAt(21, 21, context({ x: 21, y: 21, height: 0.78, moisture: 0.42, climate: "mountain" }));
    const volcanic = geologyProfileAt(61, 61, context({ x: 61, y: 61, height: 0.62, moisture: 0.38, climate: "volcanic" }));
    assert.notEqual(karst.region.id, volcanic.region.id);
    assert.ok(karst.region.noteDe !== volcanic.region.noteDe);
});

test("agriculture and construction read the same profile as the survey", () => {
    const profile = geologyProfileAt(44, 44, context({ x: 44, y: 44, slope: 0.4 }));
    assert.ok(profile.agriculture.maxFertility === profile.fertility);
    assert.ok(profile.agriculture.growthFactor > 0.7);
    assert.ok(profile.agriculture.depletionFactor > 0.7);
    assert.ok(profile.construction.bearing > 0 && profile.construction.bearing <= 1);
    assert.ok(profile.construction.workFactor >= 0.78);
    assert.ok(["shallow-footing", "broad-footing", "deep-piles"].includes(profile.construction.foundation));
    assert.ok(profile.construction.noteDe.length > 10);
    assert.ok(profile.chemistry.fertilityIndex >= 0 && profile.chemistry.fertilityIndex <= 100);
    assert.ok(profile.agriculture.chemistryIndex === profile.chemistry.fertilityIndex);
    assert.ok(profile.requirements.includes(1));
    assert.ok(profile.requirements.includes(2));
    assert.ok(profile.requirements.includes(3));
    assert.ok(profile.requirements.includes(4));
    assert.ok(profile.requirements.includes(9));
    assert.ok(profile.requirements.includes(10));
    assert.ok(profile.activeCount === profile.requirements.length);
    assert.ok(profile.activeCount >= 6 && profile.activeCount <= 10);
    const loam = geologySoilAreaFor(context({ x: 12, y: 12 }));
    assert.ok(loam.soil && loam.patchFertility > 0.8);
    assert.ok(geologyCompositionFor(geologySoilById("peat"), context({ x: 12, y: 12 })).organic > 0.45);
});
