import test from "node:test";
import assert from "node:assert/strict";
import { resetState, state } from "../../js/core/state.js";
import { TYPE } from "../../js/core/types.js";
import { spawnEntity } from "../../js/world/entities.js";
import { ensureWater } from "../../js/systems/water.js";
import { getRealmWarningSnapshot } from "../../js/presentation/realm-warning-snapshot.js";

function setup() {
    resetState();
    state.resources = { wood: 100, stone: 100, gold: 100, food: 100 };
    state.eventLog = [];
}

function find(entries, id) {
    return entries.find(item => item.id === id) || null;
}

test("a quiet realm has no warnings", () => {
    setup();
    const snapshot = getRealmWarningSnapshot();
    assert.equal(snapshot.count, 0);
    assert.deepEqual(snapshot.entries, []);
    assert.equal(snapshot.primary, null);
    assert.equal(snapshot.summary, "");
});

test("damaged structures are one warning source even when several buildings hurt", () => {
    setup();
    const wall = spawnEntity(20, 20, TYPE.WALL);
    wall.hp = Math.round(wall.maxHp * 0.25);
    const house = spawnEntity(22, 20, TYPE.HOUSE);
    house.hp = Math.round(house.maxHp * 0.75);
    const site = spawnEntity(24, 20, TYPE.HOUSE);
    site.construction = { stage: 1 };
    site.hp = 10;

    const snapshot = getRealmWarningSnapshot();
    assert.equal(snapshot.count, 1, "the badge counts warning sources, not damaged buildings");
    assert.equal(snapshot.primary.id, "structure-damage");
    assert.equal(snapshot.primary.label, "STRUCTURE DAMAGE · 2");
    assert.equal(snapshot.primary.panel, "buildings");
    assert.match(snapshot.primary.detail, /HP missing/);
    assert.match(snapshot.summary, /STRUCTURE DAMAGE · 2/);
});

test("a deferred issue stays visible and keeps the highest navigation priority", () => {
    setup();
    state.activeEvent = { id: "issue-1", title: "The border tax is disputed", dismissed: true };
    const wall = spawnEntity(20, 20, TYPE.WALL);
    wall.hp = Math.round(wall.maxHp / 2);

    const snapshot = getRealmWarningSnapshot();
    assert.equal(snapshot.count, 2);
    assert.equal(snapshot.primary.id, "issue-deferred");
    assert.equal(snapshot.primary.label, "REALM ISSUE DEFERRED");
    assert.match(snapshot.primary.detail, /border tax/i);
    assert.equal(snapshot.primary.panel, "chronicle", "OPEN ISSUE lives in the Chronicle, not the royal-house Decisions tab");
    assert.equal(find(snapshot.entries, "structure-damage")?.panel, "buildings");
});

test("worn roads become a bounded build warning with a stable revision cache", () => {
    setup();
    state.roads = {
        version: 1, revision: 3,
        tiles: { "10:10": { type: "dirt", builtAtTick: 0, condition: 45 } },
        lastWearYear: 1,
        lastWear: { year: 1, tiles: 1, changed: 1, worn: 1, average: 45, loss: 55 },
        lastRepairYear: 0, lastRepair: null
    };
    const first = getRealmWarningSnapshot();
    const road = find(first.entries, "road-wear");
    assert.ok(road, "a worn road must be visible in the HUD model");
    assert.equal(road.label, "ROAD WEAR · 1");
    assert.equal(road.panel, "build");
    assert.equal(road.buildCategory, "roads");
    assert.match(road.detail, /Worst 45%/);

    state.roads.tiles["10:10"].condition = 100;
    state.roads.revision = 4;
    const repaired = getRealmWarningSnapshot();
    assert.equal(find(repaired.entries, "road-wear"), null, "a repaired road must clear the warning");
});

test("active hazards and economic distress appear as separate HUD sources", () => {
    setup();
    state.environmentalHazards = {
        active: [{ label: "HEATWAVE · ASHWOOD", severity: 0.8 }],
        warnings: ["HEATWAVE · ASHWOOD · 80%"]
    };
    state.economy.foodCrisis.severity = 0.6;

    const snapshot = getRealmWarningSnapshot();
    assert.equal(snapshot.count, 2);
    const hazards = find(snapshot.entries, "hazards");
    assert.equal(hazards.label, "HAZARDS ACTIVE · 1");
    assert.equal(hazards.panel, "hazards");
    assert.match(hazards.detail, /HEATWAVE/);
    const economy = find(snapshot.entries, "economy");
    assert.equal(economy.label, "ECONOMY");
    assert.equal(economy.panel, "economy");
    assert.match(economy.detail, /food crisis 60%/);
});

test("outbreak and raid warnings keep their existing top-bar meaning", () => {
    setup();
    state.health.outbreakActive = true;
    state.health.disease = "red-fever";
    state.raidActive = true;
    const snapshot = getRealmWarningSnapshot();
    assert.equal(snapshot.count, 2);
    assert.equal(snapshot.primary.id, "outbreak");
    assert.equal(snapshot.primary.panel, "health");
    assert.equal(find(snapshot.entries, "raid").panel, "military");
});

test("contaminated source water becomes one actionable water warning", () => {
    setup();
    const model = ensureWater();
    for (const region of Object.values(model.regions)) region.quality = 24;
    model.revision += 1;

    const snapshot = getRealmWarningSnapshot();
    const warning = find(snapshot.entries, "water-quality");
    assert.ok(warning, "a contaminated water ledger must raise the HUD warning");
    assert.equal(warning.label, "WATER QUALITY · 24");
    assert.equal(warning.panel, "water", "the warning must open the water works panel");
    assert.equal(warning.waterDeck, "rivers", "quality is read on the river deck");
    assert.match(warning.detail, /filters and clean water restore it/);

    for (const region of Object.values(model.regions)) region.quality = 90;
    model.revision += 1;
    assert.equal(find(getRealmWarningSnapshot().entries, "water-quality"), null,
        "a restored source must clear the warning on the next revision");
});

test("too few wells raise a drinking-water warning that a real well clears", () => {
    setup();
    const model = ensureWater();
    for (const region of Object.values(model.regions)) region.quality = 90;
    for (let index = 0; index < 8; index += 1) {
        assert.ok(spawnEntity(10 + index, 12, TYPE.VILLAGER), "the fixture needs living residents");
    }
    model.revision += 1;

    const warning = find(getRealmWarningSnapshot().entries, "water-supply");
    assert.ok(warning, "eight residents without a well cannot cover their drinking water");
    assert.match(warning.label, /^WATER SUPPLY · 0%$/);
    assert.equal(warning.panel, "water");
    assert.equal(warning.waterDeck, "works", "supply is fixed on the works deck");
    assert.match(warning.detail, /build wells or cisterns/);

    assert.ok(spawnEntity(10, 20, TYPE.WELL), "the fixture needs one completed well");
    assert.equal(find(getRealmWarningSnapshot().entries, "water-supply"), null,
        "one well must lift the same residents over the health threshold");
});

test("an active water event outranks the chronic water readings", () => {
    setup();
    const model = ensureWater();
    for (const region of Object.values(model.regions)) region.quality = 24;
    model.events.push({
        id: "surge-proof", kind: "storm-surge", label: "Storm surge",
        effect: "Salt water is in the lower ward", active: true
    });
    model.revision += 1;

    const snapshot = getRealmWarningSnapshot();
    const warning = find(snapshot.entries, "water-event");
    assert.ok(warning, "an active surge must be the water warning the player sees");
    assert.equal(warning.label, "WATER EVENT · STORM SURGE");
    assert.equal(warning.panel, "water");
    assert.equal(warning.waterDeck, "overview", "an active event is read on the overview deck");
    assert.match(warning.detail, /Salt water is in the lower ward/);
    assert.equal(find(snapshot.entries, "water-quality"), null,
        "one water source must not fill the inbox with duplicate rows");

    model.events[model.events.length - 1].effect = "The surge is draining through the lower gates";
    const receded = find(getRealmWarningSnapshot().entries, "water-event");
    assert.match(receded.detail, /draining through the lower gates/,
        "a recession that rewrites the effect must refresh the tooltip without a new event");
});

test("aquifer depletion raises one water-stress warning that a recovered aquifer clears", () => {
    setup();
    const model = ensureWater();
    for (const region of Object.values(model.regions)) {
        region.quality = 90;
        region.extraction = 8;
    }
    model.revision += 1;

    const warning = find(getRealmWarningSnapshot().entries, "water-stress");
    assert.ok(warning, "a fully drawn aquifer must reach the HUD");
    assert.equal(warning.label, "WATER STRESS · 100%");
    assert.equal(warning.panel, "water");
    assert.equal(warning.waterDeck, "groundwater", "stress is read on the ground deck");
    assert.match(warning.detail, /irrigation and filters reduce the draw/);

    for (const region of Object.values(model.regions)) region.extraction = 0;
    model.revision += 1;
    assert.equal(find(getRealmWarningSnapshot().entries, "water-stress"), null,
        "a recovered aquifer must clear the warning on the next revision");
});
