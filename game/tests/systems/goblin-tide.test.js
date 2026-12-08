import test from "node:test";
import assert from "node:assert/strict";
import { resetState, state } from "../../js/core/state.js";
import { TYPE } from "../../js/core/types.js";
import { SAVE_SCHEMA_VERSION } from "../../js/core/save-validation.js";
import { SAVE_SCHEMA_MIGRATIONS } from "../../js/core/save-migrations.js";
import { generateResourceGeography } from "../../js/systems/resource-geography.js";
import { ensureForestFauna } from "../../js/systems/forest-fauna.js";
import {
    barterWithGoblins, createGoblinTideState, driveOffGoblinWave, ensureGoblinTide,
    goblinHabitatScore, goblinRouteScore, goblinTideAudioScene, goblinTideSnapshot, GOBLIN_TIDE_LIMITS,
    guideGoblinWave, offerGoblinTribute, planMigrationRoute, restoreGoblinTide,
    serializeGoblinTide, spawnGoblinWave, updateGoblinTide, updateGoblinTideYear,
    validateGoblinTideSnapshot,
} from "../../js/systems/goblin-tide.js";
import { GOBLIN_ACTION_COSTS } from "../../js/world/goblin-tide-data.js";
import { renderMigrationPanel, renderMigrationPanelParts } from "../../js/presentation/migration-panel.js";
import { getRealmWarningSnapshot } from "../../js/presentation/realm-warning-snapshot.js";

function setup(seed = 20261207) {
    resetState();
    state.worldSeed = seed;
    state.worldW = 48;
    state.worldH = 48;
    state.terrainResolution = 2;
    state.terrainPixW = 96;
    state.terrainPixH = 96;
    state.worldOptions = { landmass: 60, ruggedness: 40, forests: 52, water: 35, climate: "temperate" };
    state.heightMap = new Float32Array(96 * 96).fill(0.68);
    state.moistureMap = new Float32Array(96 * 96).fill(0.7);
    state.temperatureMap = new Float32Array(96 * 96).fill(0.55);
    generateResourceGeography(seed);
    state.hasStarted = true;
    state.year = 8;
    state.dayOfYear = 100;
    state.tick = 1000;
    state.resources.food = 500;
    state.resources.gold = 500;
    state.morale = 70;
    state.explored = Array.from({ length: 48 }, () => Array(48).fill(true));
    ensureForestFauna();
    state.goblinTide = createGoblinTideState(seed);
    return state.goblinTide;
}

test("the goblin tide is a bounded, deterministic route over passable ground", () => {
    setup();
    const route = planMigrationRoute("mossfang", { seed: 77, start: { x: 2, y: 24 } });
    assert.ok(route.length >= 2);
    assert.ok(route.length <= GOBLIN_TIDE_LIMITS.maxWaypoints);
    assert.equal(route[0].kind, "start");
    assert.equal(route.at(-1).kind, "camp");
    for (const node of route) {
        assert.ok(Number.isInteger(node.x) && Number.isInteger(node.y));
        assert.ok(node.x >= 0 && node.x < state.worldW);
        assert.ok(node.y >= 0 && node.y < state.worldH);
        assert.ok(goblinHabitatScore(node.x, node.y, { preference: ["forest"], aversion: ["desert"] }) > -100,
            "every planned waypoint must remain on passable ground");
    }
    const again = planMigrationRoute("mossfang", { seed: 77, start: { x: 2, y: 24 } });
    assert.deepEqual(again, route, "the same seed must produce the same remembered road");
});

test("a tribe remembers its battlefield and routes around it", () => {
    setup();
    state.goblinTide.scars = [{
        x: 20, y: 20, kind: "battle", tribeId: "ashgrin",
        label: "A broken goblin line at the ford.", intensity: 0.7, age: 2, year: 7,
    }];
    const clear = goblinRouteScore(20, 24, { id: "ashgrin", preference: [], aversion: [] });
    const close = goblinRouteScore(20, 20, { id: "ashgrin", preference: [], aversion: [] });
    const other = goblinRouteScore(20, 20, { id: "mossfang", preference: [], aversion: [] });
    assert.ok(close < clear, "the same tribe must read a battlefield as worse ground");
    assert.ok(other > close, "another tribe does not inherit that fear");
});

test("every band at the cap advances on the same daily pass", () => {
    const model = setup();
    for (let index = 0; index < GOBLIN_TIDE_LIMITS.maxWaves; index++) {
        assert.equal(spawnGoblinWave({ tribeId: index % 2 ? "ashgrin" : "mossfang" }).ok, true);
    }
    assert.equal(model.waves.length, GOBLIN_TIDE_LIMITS.maxWaves);
    const before = model.waves.map(wave => ({ x: wave.x, y: wave.y }));
    state.tick += 1;
    const processed = updateGoblinTide();
    assert.equal(processed, GOBLIN_TIDE_LIMITS.maxWaves, "the daily pass must not starve the last bands");
    model.waves.forEach((wave, index) => {
        assert.ok(wave.x !== before[index].x || wave.y !== before[index].y,
            "band " + index + " must move on the shared pass");
    });
});

test("the first contact enters through explored frontier land, not black fog", () => {
    setup();
    state.explored = Array.from({ length: 48 }, (_, x) => Array.from({ length: 48 }, (_, y) =>
        x >= 12 && x <= 21 && y >= 12 && y <= 21));
    const result = spawnGoblinWave({ tribeId: "mossfang" });
    assert.equal(result.ok, true);
    assert.equal(state.explored[Math.floor(result.wave.x)]?.[Math.floor(result.wave.y)], true,
        "the band must enter through country the player has already seen");
    assert.ok(result.wave.x >= 12 && result.wave.x <= 21);
});

test("waves are aggregate bands with remembered route, trail and history", () => {
    const model = setup();
    const result = spawnGoblinWave({ tribeId: "ashgrin" });
    assert.equal(result.ok, true);
    const wave = result.wave;
    assert.ok(wave.id.startsWith("tide-"));
    assert.ok(wave.population >= 48 && wave.population <= GOBLIN_TIDE_LIMITS.maxPopulation);
    assert.equal(wave.tribeId, "ashgrin");
    assert.ok(wave.route.length >= 2 && wave.route.length <= GOBLIN_TIDE_LIMITS.maxWaypoints);
    assert.ok(wave.trail.length <= GOBLIN_TIDE_LIMITS.maxTrail);
    assert.ok(wave.warriors + wave.foragers + wave.scouts + wave.young + wave.elders <= wave.population + 5);
    assert.equal(model.waves.length, 1);
    assert.equal(model.tribes.find(row => row.id === "ashgrin").met, true);
    assert.ok(model.history[0].text.includes(wave.name));
    const warning = getRealmWarningSnapshot().entries.find(item => item.id === "goblin-tide");
    assert.ok(warning, "a first contact must surface in the HUD warnings");
    assert.equal(warning.panel, "migrations");
    assert.match(warning.detail, /mouths/);
    const snapshot = goblinTideSnapshot();
    assert.equal(snapshot.active, true);
    assert.equal(snapshot.waves[0].id, wave.id);
    assert.equal(snapshot.waves[0].tribeName, "Ashgrin");
    assert.ok(snapshot.waves[0].actions.tribute);
});

test("foraging consumes a real herd and a real field, and a hungry band raids real stores", () => {
    const model = setup();
    const result = spawnGoblinWave({ tribeId: "reedcackle" });
    const wave = result.wave;
    wave.x = 20;
    wave.y = 20;
    wave.hunger = 95;
    wave.tributeDays = 0;
    state.forestFauna.herds = [{
        id: "test-herd", x: 20, y: 20, population: 10, capacity: 12,
        huntingPressure: 0, health: 1, age: 0, migrations: 0, splits: 0,
    }];
    const field = {
        id: "field-1", type: TYPE.FARM, x: 20, y: 20, hp: 20,
        field: { growth: 80, stage: 3, pendingHarvest: 0 },
    };
    state.entities = [field];
    const foodBefore = state.resources.food;
    updateGoblinTide();
    assert.ok(state.forestFauna.herds[0].population < 10, "the band must eat from the saved herd");
    assert.ok(field.field.growth < 80, "the band must trample real field growth");
    assert.ok(state.resources.food < foodBefore, "a hungry band near a settlement must take real stores");
    assert.ok(wave.lootFood > 0);
    assert.ok(model.scars.some(scar => scar.kind === "raid" || scar.kind === "field"));
});

test("tribute, guidance and barter are real exchanges that change regard and the route", () => {
    const model = setup();
    const result = spawnGoblinWave({ tribeId: "mossfang" });
    const wave = result.wave;
    const tribe = model.tribes.find(row => row.id === "mossfang");
    const food = state.resources.food;
    const gold = state.resources.gold;
    const tribute = offerGoblinTribute(wave.id);
    assert.equal(tribute.ok, true);
    assert.equal(state.resources.food, food - GOBLIN_ACTION_COSTS.tribute.food);
    assert.equal(state.resources.gold, gold - GOBLIN_ACTION_COSTS.tribute.gold);
    assert.ok(wave.tributeDays > 0);
    assert.ok(tribe.regard > 0);

    const oldRoute = JSON.stringify(wave.route);
    const guide = guideGoblinWave(wave.id);
    assert.equal(guide.ok, true);
    assert.notEqual(JSON.stringify(wave.route), oldRoute, "guidance must actually reroute the band");
    assert.equal(wave.guided, true);

    tribe.regard = 30;
    const goldBeforeBarter = state.resources.gold;
    const barter = barterWithGoblins(wave.id);
    assert.equal(barter.ok, true);
    assert.ok(state.resources.gold > goldBeforeBarter);
    assert.ok(tribe.regard > 30);

    const poor = setup();
    const broke = spawnGoblinWave({ tribeId: "mossfang" }).wave;
    state.resources.food = 0;
    state.resources.gold = 0;
    assert.equal(offerGoblinTribute(broke.id).ok, false);
    assert.equal(guideGoblinWave(broke.id).ok, false);
    assert.equal(driveOffGoblinWave(broke.id).ok, false);
    assert.equal(poor.waves.length, 1);
});

test("the garrison can break a band and the result is a real loss", () => {
    const model = setup();
    const wave = spawnGoblinWave({ tribeId: "ashgrin" }).wave;
    wave.population = 60;
    wave.warriors = 60;
    wave.fear = 10;
    state.military = { strengthPower: 400, strengthSoldiers: 300 };
    const before = wave.population;
    const result = driveOffGoblinWave(wave.id);
    assert.equal(result.ok, true);
    assert.ok(wave.population < before);
    assert.ok(model.stats.driven >= 1);
    assert.ok(model.history.some(entry => entry.type === "drive"));
    assert.equal(wave.stage, "broken", "a successful drive must end the migration");
    state.tick += 1;
    updateGoblinTide();
    assert.equal(model.waves.length, 0, "the band leaves after its grace day");
});

test("the tide snapshot and save round-trip preserve bands, tribes, scars and actions", () => {
    const model = setup();
    const wave = spawnGoblinWave({ tribeId: "reedcackle" }).wave;
    wave.hunger = 66;
    offerGoblinTribute(wave.id);
    updateGoblinTideYear();
    const saved = serializeGoblinTide();
    assert.equal(validateGoblinTideSnapshot(saved), true);
    const original = JSON.stringify(saved);
    state.goblinTide = null;
    restoreGoblinTide(saved);
    assert.equal(JSON.stringify(serializeGoblinTide()), original, "a save round-trip must be byte-stable");
    assert.equal(state.goblinTide.waves.length, 1);
    assert.equal(state.goblinTide.tribes.find(row => row.id === "reedcackle").met, true);
    assert.equal(state.goblinTide.scars.length <= GOBLIN_TIDE_LIMITS.maxScars, true);
});

test("a tampered scar or counter cannot escape its bounds on restore", () => {
    const model = setup();
    const wave = spawnGoblinWave({ tribeId: "ashgrin" }).wave;
    const snapshot = serializeGoblinTide();
    snapshot.scars = [{ x: 9999, y: -5, kind: "battle", label: "far mark", intensity: 8, age: 0, year: 1 }];
    snapshot.stats.waves = 999999999;
    state.goblinTide = null;
    restoreGoblinTide(snapshot);
    const scar = state.goblinTide.scars[0];
    assert.ok(scar.x >= 0 && scar.x < state.worldW && scar.y >= 0 && scar.y < state.worldH);
    assert.ok(scar.intensity <= 1);
    assert.ok(state.goblinTide.stats.waves <= 1000000);
    assert.equal(wave.id, state.goblinTide.waves[0].id);
    assert.equal(model.version, state.goblinTide.version);
});

test("invalid tide snapshots are rejected before they can reach the realm", () => {
    assert.equal(validateGoblinTideSnapshot(undefined), true);
    assert.equal(validateGoblinTideSnapshot(null), true);
    assert.throws(() => validateGoblinTideSnapshot({ version: 999, waves: [] }), /invalid goblin-tide state/);
    assert.throws(() => validateGoblinTideSnapshot({ version: 1, waves: [{}], tribes: [] }), /invalid goblin-tide wave/);
    assert.throws(() => validateGoblinTideSnapshot({ version: 1, waves: [], tribes: [] }), /invalid goblin-tide snapshot|invalid goblin-tide/);
});

test("schema 16 adds a quiet tide to legacy saves", () => {
    assert.equal(SAVE_SCHEMA_VERSION, 16);
    const snapshot = { saveSchemaVersion: 15 };
    SAVE_SCHEMA_MIGRATIONS[15](snapshot);
    assert.equal(snapshot.goblinTide, null);
});

test("the migration deck draws every band, tribe and action from the saved model", () => {
    const model = setup();
    const wave = spawnGoblinWave({ tribeId: "ashgrin" }).wave;
    const markup = renderMigrationPanel();
    assert.ok(markup.includes("THE GOBLIN TIDE"));
    assert.ok(markup.includes(wave.name));
    assert.ok(markup.includes("Mossfang") && markup.includes("Ashgrin") && markup.includes("Reedcackle"));
    assert.ok(markup.includes("tide-tribute") && markup.includes("tide-guide"));
    assert.ok(markup.includes("tide-drive") && markup.includes("tide-barter"));
    assert.ok(!/NaN|undefined/.test(markup), "the ledger must never print a missing number");
    const parts = renderMigrationPanelParts();
    const joined = parts.map(part => part()).join("");
    assert.ok(joined.includes("THE GOBLIN TIDE"));
    assert.ok(joined.includes("BANDS"));
    assert.equal(model.waves.length, 1);
});

test("audio follows the nearest band and stays silent on an empty road", () => {
    const model = setup();
    assert.equal(goblinTideAudioScene().intensity, 0);
    const wave = spawnGoblinWave({ tribeId: "mossfang" }).wave;
    state.canvas = { width: 800, height: 600 };
    state.zoom = 1;
    state.camera = { x: (wave.x - 2) * 32, y: (wave.y - 2) * 32 };
    const scene = goblinTideAudioScene();
    assert.equal(scene.waveName, wave.name);
    assert.ok(scene.intensity > 0);
    assert.equal(scene.drums, true);
    assert.ok(model.audio === undefined, "the scene is a reading, not state stored on the model");
});
