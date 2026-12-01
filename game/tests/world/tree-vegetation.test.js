import test from "node:test";
import assert from "node:assert/strict";
import {
    RARE_UNDERSTORY, TREE_AGE_CLASSES, TREE_SOIL_GRADES, TREE_STUMP_LIFE_YEARS,
    TREE_VEGETATION_REQUIREMENTS, TREE_VEGETATION_VERSION, treeVegetationAt,
} from "../../js/world/tree-vegetation.js";
import { forestStandAt } from "../../js/world/forest-ecology.js";

function stand(overrides = {}) {
    return {
        forest: true,
        species: [
            { id: "oak", label: "Oak", weight: 4 },
            { id: "beech", label: "Beech", weight: 3 },
            { id: "birch", label: "Birch", weight: 2 },
            { id: "pine", label: "Pine", weight: 1 },
        ],
        ageStructure: { young: 0.22, mature: 0.62, ancient: 0.16 },
        ageClass: "mature",
        density: 0.64,
        canopy: 0.72,
        coniferShare: 0.12,
        deciduousShare: 0.88,
        ground: { humus: 0.64, stumps: 0.1, compaction: 0.08, flowers: 0.26, grass: 0.3, moss: 0.42, litter: 0.55 },
        understory: { shrub: 0.32, fern: 0.34, bramble: 0.12, grass: 0.22, herb: 0.24 },
        structure: { sapling: 0.32, medicinalHerbs: 0.46 },
        dynamics: { soil: { mycorrhiza: 0.54, litterQuality: 0.62, humusDepthCm: 14, humusForm: "Mull" } },
        goods: ["wild-garlic", "wood-sorrel", "mushrooms", "herbs"],
        moisture: 0.6, temperature: 0.55, height: 0.52,
        edge: true, clearing: 0.08, deadwood: 0.22, fireRisk: 0.32,
        ...overrides,
    };
}

const context = (overrides = {}) => ({
    stand: stand(), seed: 20261129, climate: "temperate",
    dayOfYear: 150, year: 3, stockRatio: 0.82,
    records: { felled: [], planted: [] },
    ...overrides,
});

test("the 1.3 manifest names all fifteen requested tree and vegetation points", () => {
    assert.equal(TREE_VEGETATION_REQUIREMENTS.length, 15);
    assert.deepEqual(
        TREE_VEGETATION_REQUIREMENTS.map(entry => entry.id),
        Array.from({ length: 15 }, (_, index) => "1.3." + (index + 1)),
    );
    for (const point of TREE_VEGETATION_REQUIREMENTS) {
        assert.ok(point.label.length > 4, point.id + " needs an English label");
        assert.ok(point.labelDe.length > 4, point.id + " needs a German label");
        assert.ok(point.group.length > 2, point.id + " needs a group");
    }
    assert.equal(TREE_VEGETATION_REQUIREMENTS.find(entry => entry.id === "1.3.7").key, "leaf-change");
    assert.equal(TREE_VEGETATION_REQUIREMENTS.find(entry => entry.id === "1.3.11").key, "fire");
    assert.equal(TREE_STUMP_LIFE_YEARS, 25);
});

test("a parcel is deterministic and names species, ages, forms and sizes", () => {
    const first = treeVegetationAt(12, 9, context());
    const second = treeVegetationAt(12, 9, context());
    assert.deepEqual(second, first);
    assert.equal(first.version, TREE_VEGETATION_VERSION);
    assert.equal(first.speciesCount, 4);
    assert.ok(first.individuals.length >= 1 && first.individuals.length <= 7);
    assert.ok(first.canopy.some(entry => entry.conifer === false));
    assert.ok(first.canopy.every(entry => entry.heightM > 0 && entry.percent > 0));
    assert.ok(new Set(first.individuals.map(tree => tree.ageClass)).size >= 1);
    assert.ok(TREE_AGE_CLASSES[first.individuals[0].ageClass]);
    assert.ok(first.heightSpread >= 0);
    assert.ok(first.requirements.includes(1));
    assert.ok(first.requirements.includes(2));
    assert.ok(first.requirements.includes(3));
});

test("leaf phase follows spring, summer, autumn and winter on a deciduous wood", () => {
    const spring = treeVegetationAt(4, 4, context({ dayOfYear: 40 }));
    const summer = treeVegetationAt(4, 4, context({ dayOfYear: 150 }));
    const autumn = treeVegetationAt(4, 4, context({ dayOfYear: 238 }));
    const winter = treeVegetationAt(4, 4, context({ dayOfYear: 350 }));
    assert.equal(spring.leafPhase, "leaf");
    assert.equal(summer.leafPhase, "leaf");
    assert.equal(autumn.leafPhase, "turning");
    assert.equal(winter.leafPhase, "bare");
    assert.notEqual(spring.leafPhase, winter.leafPhase);
    assert.ok(summer.requirements.includes(7));
    const tropical = treeVegetationAt(4, 4, context({
        dayOfYear: 350, climate: "tropical",
        stand: stand({ deciduousShare: 0, coniferShare: 0 }),
    }));
    assert.equal(tropical.leafPhase, "evergreen");
});

test("felling records add visible stumps and planted records add saplings", () => {
    const plain = treeVegetationAt(7, 8, context({ records: null }));
    assert.equal(plain.stumps, 0);
    assert.ok(!plain.requirements.includes(9));
    const felled = treeVegetationAt(7, 8, context({
        records: { felled: [{ year: 3, species: "oak" }, { year: 3, species: "beech" }], planted: [] },
    }));
    assert.equal(felled.stumps, 2);
    assert.ok(felled.requirements.includes(9));
    assert.equal(felled.felled, 2);
    const planted = treeVegetationAt(7, 8, context({
        records: { felled: [], planted: [{ year: 3, species: "oak", count: 3, growth: 0 }] },
    }));
    assert.equal(planted.planted, 1);
    assert.ok(planted.requirements.includes(10));
});

test("soil quality changes the grade, the favoured species and the rare plants", () => {
    const rich = treeVegetationAt(3, 3, context({
        stand: stand({ ground: { ...stand().ground, humus: 0.88, compaction: 0 }, dynamics: { soil: { mycorrhiza: 0.78, litterQuality: 0.8, humusDepthCm: 28, humusForm: "Mull" } } }),
    }));
    const poor = treeVegetationAt(3, 3, context({
        stand: stand({ ground: { ...stand().ground, humus: 0.12, compaction: 0.4 }, dynamics: { soil: { mycorrhiza: 0.18, litterQuality: 0.2, humusDepthCm: 2, humusForm: "Rohhumus" } } }),
    }));
    assert.equal(rich.soil.id, "deep");
    assert.equal(poor.soil.id, "poor");
    assert.ok(rich.soil.score > poor.soil.score);
    assert.notDeepEqual(rich.soil.bias, poor.soil.bias);
    assert.ok(rich.understory.rareCount >= poor.understory.rareCount);
    assert.ok(rich.requirements.includes(15));
});

test("understory names shrubs, hedges, flowers, grasses, ferns and herbs", () => {
    const parcel = treeVegetationAt(5, 5, context());
    const ids = parcel.understory.layers.map(layer => layer.id);
    assert.deepEqual(ids, ["shrubs", "hedges", "flowers", "grasses", "ferns", "herbs"]);
    assert.ok(parcel.understory.layers.some(layer => layer.active));
    assert.ok(parcel.understory.rarePlants.length > 0);
    for (const plant of parcel.understory.rarePlants) {
        assert.ok(plant.labelDe.length > 2);
        assert.ok(plant.note.length > 8);
        assert.ok(["common", "uncommon", "rare"].includes(plant.rarity));
    }
    assert.ok(parcel.requirements.includes(12));
    assert.ok(parcel.requirements.includes(13));
    assert.ok(parcel.requirements.includes(14));
});

test("the understory follows the season and names what is ready to gather", () => {
    const summer = treeVegetationAt(9, 3, context({
        dayOfYear: 150, stand: stand({ productivity: 0.82 }),
    }));
    const winter = treeVegetationAt(9, 3, context({
        dayOfYear: 350, stand: stand({ productivity: 0.82 }),
    }));
    const layer = (parcel, id) => parcel.understory.layers.find(entry => entry.id === id).cover;
    assert.ok(layer(summer, "flowers") > layer(winter, "flowers"));
    assert.ok(layer(summer, "herbs") > layer(winter, "herbs"));
    assert.ok(layer(summer, "ferns") > layer(winter, "ferns"));
    assert.ok(summer.understory.rarePlants.some(plant => plant.available));
    assert.ok(winter.understory.rarePlants.some(plant => plant.available === false));
    for (const plant of winter.understory.rarePlants) {
        assert.match(plant.seasonLabel, /Saison|sammelbar/);
    }
    assert.ok(summer.seasonalGoods.length >= 1);
});

test("planting recommendations are native, soil-aware and established-aware", () => {
    const rich = treeVegetationAt(10, 8, context({
        stand: stand({ ground: { humus: 0.82, compaction: 0.04, flowers: 0.3 }, dynamics: { soil: { mycorrhiza: 0.7, litterQuality: 0.75, humusDepthCm: 20 } } }),
    }));
    const poor = treeVegetationAt(10, 8, context({
        stand: stand({ ground: { humus: 0.24, compaction: 0.32, flowers: 0.1 }, dynamics: { soil: { mycorrhiza: 0.2, litterQuality: 0.25, humusDepthCm: 5 } } }),
    }));
    assert.equal(rich.planting.length, 3);
    assert.equal(poor.planting.length, 3);
    assert.equal(new Set(rich.planting.map(entry => entry.id)).size, 3);
    assert.ok(rich.planting[0].fit >= rich.planting[1].fit);
    assert.ok(rich.planting[0].fit >= rich.planting[2].fit);
    assert.ok([...rich.planting, ...poor.planting].every(entry => entry.label.length > 2 && entry.note.length > 3));

    const established = treeVegetationAt(10, 8, context({
        records: { felled: [], planted: [], established: [{ species: "oak", label: "Oak", count: 5, year: 2 }], soil: { humus: 0.05, compaction: -0.02 } },
    }));
    assert.equal(established.establishedCount, 5);
    assert.equal(established.established[0].species, "oak");
    assert.ok(established.planting.some(entry => entry.id === "oak" && entry.note === "Bereits gepflanzt"));
    assert.ok(established.requirements.includes(10));
    assert.equal(established.soil.effect.humus, 0.05);
});

test("felling pressure reduces named stems and leaves the stumps visible", () => {
    const full = treeVegetationAt(7, 7, context({ stockRatio: 1 }));
    const cut = treeVegetationAt(7, 7, context({
        stockRatio: 0.32,
        records: {
            felled: Array.from({ length: 4 }, (_, index) => ({ species: "oak", year: 1 + index, amount: 3 })),
            planted: [],
        },
    }));
    assert.ok(cut.individuals.length < full.individuals.length);
    assert.equal(cut.stumps, 4);
    assert.ok(cut.requirements.includes(9));
    assert.ok(cut.stockRatio < full.stockRatio);
});

test("biome, altitude and climate reach the parcel and the fire reading", () => {
    const lowland = treeVegetationAt(6, 6, context({ stand: stand({ height: 0.3, regionalLabel: "Kiefern-Birkenwald", regionalTypeId: "1.2.23.1.011" }) }));
    const alpine = treeVegetationAt(6, 6, context({
        climate: "taiga",
        stand: stand({ height: 0.88, fireRisk: 0.7, coniferShare: 0.8, deciduousShare: 0.1, species: [{ id: "spruce", label: "Spruce", weight: 5 }, { id: "pine", label: "Pine", weight: 2 }] }),
    }));
    assert.equal(lowland.altitude.id, "lowland");
    assert.equal(alpine.altitude.id, "subalpine");
    assert.equal(alpine.climate, "taiga");
    assert.equal(typeof alpine.biome, "string");
    assert.ok(alpine.biome.length > 2);
    assert.notEqual(alpine.soil.id, undefined);
    assert.equal(alpine.fire.level, "severe");
    assert.ok(alpine.requirements.includes(6));
    assert.ok(lowland.requirements.includes(5));
});

test("a real shared stand can be read without a second ecology model", () => {
    const real = forestStandAt(21.5, 17.5, {
        seed: 20261129, moisture: 0.62, temperature: 0.55, height: 0.5,
        climate: "temperate", forests: 70, stockRatio: 0.9, rockLine: 0.92,
    });
    const parcel = treeVegetationAt(21, 17, {
        stand: real, seed: 20261129, climate: "temperate", dayOfYear: 160, stockRatio: 0.9,
        records: { felled: [], planted: [] },
    });
    assert.equal(parcel.forest, real.forest);
    assert.ok(parcel.speciesCount >= 1);
    assert.ok(parcel.canopy.length >= 1);
    assert.ok(parcel.canopy.every(entry => entry.percent >= 0));
    assert.ok(parcel.requirements.length > 0);
    for (const plant of RARE_UNDERSTORY) {
        assert.match(plant.labelDe, /[A-Za-zÄÖÜäöüß]/);
    }
});
