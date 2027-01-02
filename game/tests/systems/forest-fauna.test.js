import test from "node:test";
import assert from "node:assert/strict";
import { resetState, state } from "../../js/core/state.js";
import { generateResourceGeography, getForestHabitatAt, harvestForest } from "../../js/systems/resource-geography.js";
import { ensureForestSuccession } from "../../js/systems/forest-succession.js";
import {
    ensureForestFauna, forestFaunaAt, forestFaunaHabitatScore, forestFaunaSignAt, forestFaunaSummaryAt, resetForestFauna,
    restoreForestFauna, serializeForestFauna, updateForestFauna,
    validateForestFaunaSnapshot, FOREST_FAUNA_LIMITS, SIMULATED_FAUNA_IDS,
} from "../../js/systems/forest-fauna.js";

function setup(seed = 20261108) {
    resetState();
    resetForestFauna();
    state.worldSeed = seed;
    state.worldW = 48;
    state.worldH = 48;
    state.terrainResolution = 2;
    state.terrainPixW = 96;
    state.terrainPixH = 96;
    state.worldOptions = { landmass: 50, ruggedness: 55, forests: 52, water: 48, climate: "temperate" };
    state.heightMap = new Float32Array(96 * 96).fill(0.7);
    state.moistureMap = new Float32Array(96 * 96).fill(0.8);
    state.temperatureMap = new Float32Array(96 * 96).fill(0.55);
    generateResourceGeography(seed);
    return ensureForestFauna();
}

test("cached fauna habitat observes harvest and succession immediately", () => {
    const model = setup();
    const herd = model.herds[0];
    const before = getForestHabitatAt(herd.x, herd.y);
    assert.ok(before?.forestCapacity > 0);
    const taken = harvestForest(herd.x, herd.y, 1);
    assert.equal(taken, 1);
    const after = getForestHabitatAt(herd.x, herd.y);
    assert.equal(after.forestStock, before.forestStock - taken, "a harvest must invalidate the cached habitat");
    assert.equal(after.forestCapacity, before.forestCapacity);

    const succession = ensureForestSuccession();
    assert.ok(succession);
    succession.tiles[herd.x + ":" + herd.y] = { kind: "burned", age: 0, containedUntil: 0 };
    const burned = getForestHabitatAt(herd.x, herd.y);
    assert.equal(burned.forestSuccession?.kind, "burned", "a new disturbance must invalidate the cached habitat");
});

test("forest fauna seeds stable herds on real forest tiles", () => {
    const model = setup();
    assert.ok(model, "a generated forest should produce a fauna model");
    assert.ok(model.herds.length > 0);
    assert.ok(model.herds.length <= FOREST_FAUNA_LIMITS.maxHerds);
    for (const herd of model.herds) {
        assert.ok(herd.id);
        assert.ok(herd.population >= 0);
        assert.ok(herd.capacity >= 1);
        assert.ok(herd.x >= 0 && herd.y >= 0 && herd.x < state.worldW && herd.y < state.worldH);
    }
    const firstSnapshot = JSON.stringify(serializeForestFauna());
    const again = setup();
    assert.equal(JSON.stringify(serializeForestFauna()), firstSnapshot);
    assert.ok(again.herds.length > 0);
});

test("herds grow, decline, move and stay within bounded populations", () => {
    const model = setup();
    const before = model.herds.map(herd => [herd.id, herd.x, herd.y, herd.population]);
    updateForestFauna(24);
    assert.equal(model.herds.length <= FOREST_FAUNA_LIMITS.maxHerds, true);
    assert.ok(model.herds.length > 0);
    assert.ok(model.herds.some(herd => herd.population !== before.find(entry => entry[0] === herd.id)?.[3]) || model.stats.births > 0);
    assert.ok(model.herds.every(herd => herd.population <= Math.max(1, herd.capacity) * 1.35 + 0.11));
    assert.ok(model.stats.migrations >= 0 && model.stats.splits >= 0);
    assert.ok(model.history.length <= 32);
});

test("fauna signs expose tracks, browse, carcasses and nests per herd", () => {
    const model = setup();
    assert.ok(model.herds.length > 0);
    const herd = model.herds[0];
    const sign = forestFaunaSignAt(herd.x, herd.y);
    assert.ok(sign);
    assert.equal(sign.herdId, herd.id);
    assert.equal(sign.tracks, true);
    assert.equal(sign.carcass, false);
    assert.ok(sign.territory >= 0 && sign.territory <= 1);

    const deer = model.herds.find(entry => entry.species === "deer" || entry.species === "roe-deer");
    assert.ok(deer, "a broadleaf realm should carry a deer herd");
    const browsed = forestFaunaSignAt(deer.x, deer.y, { forest: true, ageClass: "young", ground: { logs: 0 } }, 150);
    assert.ok(browsed && browsed.browse > 0, "deer leave browsed shoots in young growth");

    model.day = 5;
    herd.lastHuntedDay = 3;
    herd.huntingPressure = 0.5;
    const hunted = forestFaunaSignAt(herd.x, herd.y);
    assert.equal(hunted.carcass, true);
    assert.equal(hunted.carcassSpecies, herd.species);

    const bird = model.herds.find(entry => entry.group === "bird");
    if (bird) {
        const nest = forestFaunaSignAt(bird.x, bird.y, { forest: true, ageClass: "ancient", ground: { logs: 0.5 } }, 150);
        assert.ok(nest.nest === "hollow" || nest.nest === "nest");
        assert.equal(nest.territoryKind, "bird");
        assert.ok(nest.territory > 0);
    }
    const fox = model.herds.find(entry => entry.species === "fox");
    if (fox) {
        const marked = forestFaunaSignAt(fox.x, fox.y);
        assert.equal(marked.territoryKind, "predator");
        assert.ok(marked.territory > 0);
    }

    let empty = null;
    for (let y = 0; y < state.worldH && !empty; y++) {
        for (let x = 0; x < state.worldW; x++) {
            if (!forestFaunaSignAt(x, y)) { empty = [x, y]; break; }
        }
    }
    assert.ok(empty, "some tile must have no herd and therefore no signs");
});

test("conifer food web includes real predators, small mammals and forest birds", () => {
    for (const species of ["wolf", "lynx", "crossbill", "capercaillie", "mouse", "songbird"]) {
        assert.ok(SIMULATED_FAUNA_IDS.includes(species), species + " must be a simulated population");
    }
    const model = setup();
    const wolfTile = model.herds[0];
    const deerTile = model.herds.find(herd => Math.abs(herd.x - wolfTile.x) + Math.abs(herd.y - wolfTile.y) <= 4 && herd !== wolfTile);
    assert.ok(wolfTile && deerTile, "the test wood needs two nearby real forest tiles");
    wolfTile.species = "wolf";
    wolfTile.population = 2.2;
    wolfTile.capacity = 3;
    wolfTile.huntingPressure = 0;
    wolfTile.lastHuntedDay = 0;
    wolfTile.lastMoved = 0;
    deerTile.species = "deer";
    deerTile.population = 12;
    deerTile.capacity = 20;
    deerTile.huntingPressure = 0;
    deerTile.lastHuntedDay = 0;
    deerTile.lastMoved = 0;
    model.herds = [wolfTile, deerTile];
    updateForestFauna(1);
    assert.ok(model.herds.some(herd => herd.species === "wolf"), "a wolf herd must survive one daily step");
    assert.ok(model.herds.every(herd => Number.isFinite(herd.population) && herd.population >= 0));
    const wolf = forestFaunaAt(wolfTile.x, wolfTile.y);
    assert.ok(wolf.some(animal => animal.id === "wolf"));
    assert.match(forestFaunaSummaryAt(wolfTile.x, wolfTile.y), /wolf/i);
});

test("forest fauna serializes and restores deterministic herd state", () => {
    const model = setup();
    updateForestFauna(8);
    const snapshot = serializeForestFauna();
    assert.ok(snapshot);
    assert.equal(validateForestFaunaSnapshot(snapshot), true);
    assert.ok(snapshot.herds.length > 0);
    resetForestFauna();
    const restored = restoreForestFauna(snapshot);
    assert.equal(restored, snapshot.herds.length);
    assert.equal(serializeForestFauna().herds.length, snapshot.herds.length);
    const present = forestFaunaAt(snapshot.herds[0].x, snapshot.herds[0].y);
    assert.equal(present.length > 0, true);
    // The renderer keys its animal shape off `id`; the herd's stable id must
    // not overwrite the species name.
    assert.equal(present[0].id, present[0].species);
    assert.equal(present[0].herdId, snapshot.herds[0].id);
    assert.match(forestFaunaSummaryAt(snapshot.herds[0].x, snapshot.herds[0].y), /[A-Za-z]/);
    assert.throws(() => validateForestFaunaSnapshot({ version: 1, day: 0, herds: [{ species: "unknown" }] }), /herd entry/);
    assert.throws(() => validateForestFaunaSnapshot({ version: 99, day: 0, herds: [] }), /forest-fauna state/);
    assert.equal(restoreForestFauna(null), 0);
    assert.equal(state.forestFauna, null);
});

test("carrion pressure survives a save and reload instead of being re-invented", () => {
    const model = setup();
    updateForestFauna(8);
    const herd = model.herds[0];
    const key = herd.x + ":" + herd.y;
    model.carrion.set(key, 4.5);
    model.carrion.set("7:9", 0.25);
    const snapshot = serializeForestFauna();
    assert.equal(validateForestFaunaSnapshot(snapshot), true);
    const kept = snapshot.carrion.find(entry => entry[0] === key);
    assert.deepEqual(kept, [key, 4.5], "the saved carrion keeps the pressure the realm had");
    resetForestFauna();
    restoreForestFauna(snapshot);
    assert.equal(state.forestFauna.carrion.get(key), 4.5);
    assert.equal(state.forestFauna.carrion.get("7:9"), 0.25);
    assert.equal(state.forestFauna.carrion.size, snapshot.carrion.length);

    // A save written before the field existed still loads, and keeps the older
    // derived guess from hunting pressure so nothing is refused.
    const legacy = JSON.parse(JSON.stringify(snapshot));
    delete legacy.carrion;
    legacy.herds = [{ ...legacy.herds[0], huntingPressure: 1 }];
    resetForestFauna();
    restoreForestFauna(legacy);
    assert.equal(state.forestFauna.carrion.get(key), 0.8);

    assert.throws(() => validateForestFaunaSnapshot({ ...snapshot, carrion: [["bad", 1]] }), /carrion entry/);
    assert.throws(() => validateForestFaunaSnapshot({ ...snapshot, carrion: "none" }), /carrion list/);
});

test("detailed stand structure raises the habitat score that drives herd capacity", () => {
    const poor = {
        density: 0.45, canopy: 0.4, edge: false, clearing: 0.1, ageClass: "young",
        ground: { litter: 0.2, logs: 0.05, mushrooms: 0.05 },
        understory: { fern: 0.1 },
    };
    const structure = {
        deadwoodProfile: { total: 0.65, standing: 0.3, fallen: 0.45, stumps: 0.1, decay: 0.6, habitat: 0.7, cavityTreesPerHa: 9 },
        edgeProfile: { active: true, mantleCover: 0.8, widthM: 18 },
        gapProfile: { fraction: 0.3, regenerationShare: 0.7 },
        understoryProfile: { shrub: 0.8, sapling: 0.6 },
        herbProfile: { cover: 0.7, food: 0.8, medicine: 0.6, flowering: 0.7 },
        litterProfile: { depthCm: 8, cToN: 20 },
        lianaCover: 0.5, epiphyteCover: 0.5,
    };
    const rich = {
        ...poor, density: 0.8, canopy: 0.86, edge: true, clearing: 0.35, ageClass: "ancient",
        ground: { litter: 0.7, logs: 0.4, mushrooms: 0.4 },
        understory: { fern: 0.4 },
        structure,
        dynamics: {
            structure,
            working: { habitat: { score: 0.9 }, forage: { mast: 0.85, game: 0.85 } },
        },
    };
    for (const species of ["deer", "boar", "owl"]) {
        assert.ok(forestFaunaHabitatScore(rich, species, 150)
            > forestFaunaHabitatScore(poor, species, 150),
        species + " must prefer the richer deadwood/edge/understory stand");
    }
    assert.equal(forestFaunaHabitatScore(null, "deer", 150), 0.35);
});

test("the habitat test hook follows a same-day stand mutation instead of the simulation memo", () => {
    const stand = {
        density: 0.3, canopy: 0.2, edge: false, clearing: 0, ageClass: "young",
        ground: { litter: 0.1 }, understory: { fern: 0.1 }, fauna: [], goods: [],
    };
    const before = forestFaunaHabitatScore(stand, "deer", 150);
    stand.density = 0.9;
    stand.canopy = 0.9;
    stand.edge = true;
    stand.ground.litter = 0.8;
    stand.understory.fern = 0.8;
    const after = forestFaunaHabitatScore(stand, "deer", 150);
    assert.ok(after > before, "a mutable stand inspected by the test hook must show its current habitat");
});
