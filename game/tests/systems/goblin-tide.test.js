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
    livingWorldAudioScene,
    guideGoblinWave, offerGoblinTribute, planMigrationRoute, restoreGoblinTide,
    serializeGoblinTide, spawnGoblinWave, updateGoblinTide, updateGoblinTideYear,
    validateGoblinTideSnapshot,
} from "../../js/systems/goblin-tide.js";
import { GOBLIN_ACTION_COSTS } from "../../js/world/goblin-tide-data.js";
import { renderMigrationPanel, renderMigrationPanelParts } from "../../js/presentation/migration-panel.js";
import { getMilitarySnapshot, normalizeMilitaryState } from "../../js/systems/military.js";
import { initStartingKingdom } from "../../js/world/entities.js";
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

function advanceDay() {
    state.dayOfYear += 1;
    if (state.dayOfYear >= 400) {
        state.dayOfYear = 0;
        state.year += 1;
    }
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

test("old camp ground feeds the next band and a battlefield yields less", () => {
    const hungerAt = scars => {
        setup();
        const wave = spawnGoblinWave({ tribeId: "mossfang" }).wave;
        wave.x = 20;
        wave.y = 20;
        wave.hunger = 100;
        wave.stage = "camped";
        wave.pauseDays = 3;
        wave.tributeDays = 0;
        state.entities = [];
        state.forestFauna.herds = [];
        state.goblinTide.scars = scars;
        state.tick += 1;
        updateGoblinTide();
        return wave.hunger;
    };
    const wild = hungerAt([]);
    const oldCamp = hungerAt([{ x: 20, y: 20, kind: "settle", tribeId: "mossfang", label: "old gardens", intensity: 0.6, age: 8, year: 1 }]);
    const battle = hungerAt([{ x: 20, y: 20, kind: "battle", tribeId: "ashgrin", label: "broken line", intensity: 0.7, age: 2, year: 7 }]);
    assert.ok(oldCamp < wild, "a saved camp scar must add real forage");
    assert.ok(battle > wild, "a remembered battlefield must yield less than open ground");
});

test("guidance avoids the capital and keeps the whole new road clear of it", () => {
    setup();
    state.entities = [{
        id: "royal-keep", type: TYPE.HOUSE, x: 20, y: 20, hp: 100,
        isBuilding: () => true, isKing: true,
    }];
    const wave = spawnGoblinWave({ tribeId: "mossfang" }).wave;
    wave.x = 2;
    wave.y = 20;
    wave.actionDay = 0;
    const result = guideGoblinWave(wave.id);
    assert.equal(result.ok, true);
    for (let index = 1; index < wave.route.length; index++) {
        const from = wave.route[index - 1];
        const to = wave.route[index];
        const steps = Math.max(1, Math.ceil(Math.hypot(to.x - from.x, to.y - from.y) * 2));
        for (let step = 0; step <= steps; step++) {
            const t = step / steps;
            const x = from.x + (to.x - from.x) * t;
            const y = from.y + (to.y - from.y) * t;
            assert.ok(Math.hypot(x - 20, y - 20) >= 7, "guidance crossed the capital at " + x + ":" + y);
        }
    }
});

test("a failed drive really raids a nearby store and a settling band does not", () => {
    setup();
    const wave = spawnGoblinWave({ tribeId: "mossfang" }).wave;
    wave.x = 20;
    wave.y = 20;
    wave.warriors = 100;
    wave.hunger = 60;
    wave.tributeDays = 0;
    const field = { id: "drive-field", type: TYPE.FARM, x: 20, y: 20, hp: 20, field: { growth: 80, stage: 3, pendingHarvest: 0 } };
    state.entities = [field];
    state.military = { strengthPower: 1, strengthSoldiers: 1 };
    const foodBefore = state.resources.food;
    const result = driveOffGoblinWave(wave.id);
    assert.equal(result.ok, false);
    assert.ok(result.taken > 0, "a repelled drive must take a real store");
    assert.ok(state.resources.food < foodBefore - GOBLIN_ACTION_COSTS.drive.food, "the failed drive must cost more than its order");
    assert.equal(wave.raids, 1);
    assert.ok(field.hp < 20);
    assert.ok(state.goblinTide.scars.some(scar => scar.kind === "raid"));

    state.goblinTide.waves = [];
    const settling = spawnGoblinWave({ tribeId: "ashgrin" }).wave;
    settling.x = 20;
    settling.y = 20;
    settling.hunger = 95;
    settling.stage = "settling";
    settling.endDays = 3;
    settling.tributeDays = 0;
    const foodAtSettling = state.resources.food;
    const growthAtSettling = field.field.growth;
    state.tick += 1;
    updateGoblinTide();
    assert.equal(settling.raids, 0, "a settling camp must not raid its own ground");
    assert.equal(state.resources.food, foodAtSettling);
    assert.equal(field.field.growth, growthAtSettling, "a settling camp must not strip the field either");
});

test("regard keeps a well-fed tribe out of a nearby field", () => {
    const raidAt = regard => {
        setup();
        const wave = spawnGoblinWave({ tribeId: "mossfang" }).wave;
        wave.x = 20;
        wave.y = 20;
        wave.hunger = 95;
        wave.stage = "camped";
        wave.pauseDays = 3;
        wave.tributeDays = 0;
        state.entities = [{
            id: "field-regard", type: TYPE.FARM, x: 20, y: 20, hp: 20,
            field: { growth: 80, stage: 3, pendingHarvest: 0 },
        }];
        state.forestFauna.herds = [];
        state.military = { strengthPower: 0, strengthSoldiers: 0 };
        state.goblinTide.tribes.find(row => row.id === "mossfang").regard = regard;
        state.tick += 1;
        updateGoblinTide();
        return { raids: wave.raids, food: state.resources.food };
    };
    const hostile = raidAt(0);
    const friendly = raidAt(100);
    assert.ok(hostile.raids > 0, "a hungry stranger must still raid");
    assert.equal(friendly.raids, 0, "a tribe with real regard must hold back");
    assert.ok(friendly.food > hostile.food, "the friendly band must not take the same stores");
});

test("a band is approached once a day and a settling camp cannot be bought back into motion", () => {
    setup();
    const wave = spawnGoblinWave({ tribeId: "mossfang" }).wave;
    assert.equal(offerGoblinTribute(wave.id).ok, true);
    assert.equal(guideGoblinWave(wave.id).ok, false, "the same day must not allow a second action");
    assert.equal(wave.stage, "camped");
    advanceDay();
    wave.stage = "settling";
    const before = JSON.stringify(wave);
    assert.equal(offerGoblinTribute(wave.id).ok, false, "a settling band is no longer a parley");
    assert.equal(JSON.stringify(wave), before, "a rejected action must not mutate the band");
    const snapshot = goblinTideSnapshot();
    assert.equal(snapshot.waves[0].actions.locked, true);
    assert.match(snapshot.waves[0].actions.lockReason, /settling/i);
    assert.match(renderMigrationPanel(), /settling/i);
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

    assert.equal(guideGoblinWave(wave.id).ok, false, "one band can only be approached once per day");
    advanceDay();
    const oldRoute = JSON.stringify(wave.route);
    const guide = guideGoblinWave(wave.id);
    assert.equal(guide.ok, true);
    assert.notEqual(JSON.stringify(wave.route), oldRoute, "guidance must actually reroute the band");
    assert.equal(wave.guided, true);

    tribe.regard = 30;
    advanceDay();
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

test("nested tide records are rejected instead of crashing restore or the deck", () => {
    setup();
    spawnGoblinWave({ tribeId: "mossfang" });
    const original = serializeGoblinTide();
    const mutations = [
        snapshot => { snapshot.waves[0].trail = [null]; },
        snapshot => { snapshot.waves[0].route = [null, { x: 1, y: 1 }]; },
        snapshot => { snapshot.waves[0].memory = [null]; },
        snapshot => { snapshot.scars = [null]; },
        snapshot => { snapshot.history = [null]; },
        snapshot => { snapshot.tribes[0].memory = [null]; },
    ];
    for (const mutate of mutations) {
        const snapshot = structuredClone(original);
        mutate(snapshot);
        assert.throws(() => validateGoblinTideSnapshot(snapshot), /goblin-tide/);
    }
    assert.equal(validateGoblinTideSnapshot(original), true);
});

test("every leg of a migration route stays on dry land and a ford touches real water", () => {
    setup();
    for (let seed = 1; seed <= 12; seed++) {
        const route = planMigrationRoute("mossfang", { seed, start: { x: 2, y: 20 }, end: { x: 46, y: 20 } });
        assert.ok(route.length >= 2);
        for (let index = 1; index < route.length; index++) {
            const from = route[index - 1];
            const to = route[index];
            const steps = Math.max(1, Math.ceil(Math.hypot(to.x - from.x, to.y - from.y) * 2));
            for (let step = 0; step <= steps; step++) {
                const t = step / steps;
                const x = Math.round(from.x + (to.x - from.x) * t);
                const y = Math.round(from.y + (to.y - from.y) * t);
                assert.ok(goblinHabitatScore(x, y, { preference: ["forest"], aversion: ["desert"] }) > -100,
                    "leg " + index + " crossed water at " + x + ":" + y);
            }
        }
        for (const node of route.filter(entry => entry.kind === "ford")) {
            const wet = [[1, 0], [-1, 0], [0, 1], [0, -1]]
                .filter(([dx, dy]) => goblinHabitatScore(node.x + dx, node.y + dy, { preference: [], aversion: [] }) <= -100).length;
            assert.ok(wet >= 1, "a ford must actually stand beside water");
        }
    }

    // Carve a real lake and force a crossing. The route must walk around it,
    // never chord over it because every waypoint happened to be dry.
    for (let x = 20; x <= 28; x++) {
        for (let y = 12; y <= 34; y++) {
            for (let px = 0; px < 2; px++) {
                for (let py = 0; py < 2; py++) {
                    state.heightMap[(y * 2 + py) * state.terrainPixW + x * 2 + px] = 0.16;
                }
            }
        }
    }
    const lakeRoute = planMigrationRoute("mossfang", { seed: 9, start: { x: 2, y: 20 }, end: { x: 46, y: 20 } });
    assert.ok(lakeRoute.length >= 2);
    for (let index = 1; index < lakeRoute.length; index++) {
        const from = lakeRoute[index - 1];
        const to = lakeRoute[index];
        const steps = Math.max(1, Math.ceil(Math.hypot(to.x - from.x, to.y - from.y) * 2));
        for (let step = 0; step <= steps; step++) {
            const t = step / steps;
            const x = Math.round(from.x + (to.x - from.x) * t);
            const y = Math.round(from.y + (to.y - from.y) * t);
            assert.ok(goblinHabitatScore(x, y, { preference: [], aversion: [] }) > -100, "the lake was crossed at " + x + ":" + y);
        }
    }
});

test("invalid tide snapshots are rejected before they can reach the realm", () => {
    assert.equal(validateGoblinTideSnapshot(undefined), true);
    assert.equal(validateGoblinTideSnapshot(null), true);
    assert.throws(() => validateGoblinTideSnapshot({ version: 999, waves: [] }), /invalid goblin-tide state/);
    assert.throws(() => validateGoblinTideSnapshot({ version: 1, waves: [{}], tribes: [] }), /invalid goblin-tide wave/);
    assert.throws(() => validateGoblinTideSnapshot({ version: 1, waves: [], tribes: [] }), /invalid goblin-tide snapshot|invalid goblin-tide/);
});

test("the schema-16 tide migration still runs before schema 17", () => {
    assert.equal(SAVE_SCHEMA_VERSION, 20);
    const snapshot = { saveSchemaVersion: 15 };
    SAVE_SCHEMA_MIGRATIONS[15](snapshot);
    assert.equal(snapshot.goblinTide, null);
});

test("the realm layer follows a real settled building and fades in open country", () => {
    setup();
    state.canvas = { width: 800, height: 600 };
    state.zoom = 1;
    state.camera = { x: 20 * 48 - 400, y: 20 * 48 - 300 };
    state.entities = [];
    const empty = livingWorldAudioScene();
    assert.equal(empty.realm.intensity, 0);
    assert.equal(empty.realm.settled, false);
    assert.equal(empty.realm.nearestDistance, null);

    state.entities = [{
        id: "hearth-house", type: TYPE.HOUSE, x: 20, y: 20, hp: 100,
        isBuilding: () => true, isKing: false,
    }];
    const near = livingWorldAudioScene();
    assert.equal(near.realm.settled, true);
    assert.equal(near.realm.type, TYPE.HOUSE);
    assert.ok(near.realm.intensity > 0.95, "a house at the camera centre must own the hearth layer");
    assert.ok(near.realm.nearestDistance < 2);

    state.camera = { x: 44 * 48 - 400, y: 44 * 48 - 300 };
    const far = livingWorldAudioScene();
    assert.equal(far.realm.intensity, 0, "open country must fade the realm layer out completely");
    assert.ok(far.realm.nearestDistance > 26);

    state.entities = [{
        id: "frontier-hamlet", type: TYPE.HOUSE, x: 44, y: 44, hp: 100,
        materialized: true, isBuilding: () => true, isKing: false,
    }];
    const frontierNear = livingWorldAudioScene();
    assert.equal(frontierNear.realm.intensity, 0, "an independent materialised frontier hamlet must not own the player's realm layer");
    assert.equal(frontierNear.realm.settled, false);
    assert.equal(frontierNear.realm.nearestDistance, null);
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
    assert.equal(joined, markup, "opening and refresh must use one panel renderer");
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

test("a fresh realm's migration deck quotes the muster power, not a stale zero", () => {
    // The live defect: a new realm has guards from the first tick, but no annual
    // muster yet, so military.strengthPower is still 0 and the deck read that raw
    // field - "GARRISON POWER 0" beside a staffed barracks and a 40-threat band.
    resetState();
    state.worldSeed = 7719;
    state.tick = 20;
    state.year = 1;
    state.dayOfYear = 20;
    state.seasonIndex = 0;
    state.resources = { wood: 400, stone: 300, gold: 400, food: 400 };
    initStartingKingdom();
    state.military = { ...normalizeMilitaryState(state.military), strengthYear: 0, strengthPower: 0, strengthSoldiers: 0 };
    state.military.strengthPower = 0;
    state.military.strengthSoldiers = 0;
    assert.equal(state.military.strengthPower, 0, "no muster has run yet");
    // Draw the deck first: whatever it prints now is what a player sees on day 1.
    const shown = renderMigrationPanel().match(/<strong>([^<]*)<\/strong><span>GARRISON POWER<\/span>/);
    assert.ok(shown, "the deck must print a garrison power figure");
    const snapshot = getMilitarySnapshot();
    assert.ok(snapshot.strengthPower > 0, "the opening garrison has real power");
    assert.equal(Number(shown[1].replace(/,/g, "")), Math.round(snapshot.strengthPower),
        "the deck must quote the muster instead of a stale zero");
});
