import test from "node:test";
import assert from "node:assert/strict";
import { resetState, state } from "../../js/core/state.js";
import { TYPE } from "../../js/core/types.js";
import { spawnEntity } from "../../js/world/entities.js";
import { ensureWater } from "../../js/systems/water.js";
import { ensureInventory } from "../../js/systems/logistics.js";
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

test("banked research points with no project are a warning that names the next study", () => {
    setup();
    state.research = { ...(state.research || {}), reserve: 60, activeTech: null, completed: {} };
    const snapshot = getRealmWarningSnapshot();
    const idle = find(snapshot.entries, "research-idle");
    assert.ok(idle, "a banked reserve with nothing being studied must warn");
    assert.equal(idle.panel, "research", "the warning must open the research panel");
    assert.match(idle.label, /^RESEARCH IDLE · 60 POINTS$/);
    assert.match(idle.detail, /Crop rotation costs 18|Herb lore costs 18|Woodland forestry costs 22/);

    state.research = { ...state.research, reserve: 60, activeTech: "crop-rotation" };
    assert.equal(find(getRealmWarningSnapshot().entries, "research-idle"), null,
        "an active project is not idle");
    state.research = { ...state.research, reserve: 4, activeTech: null };
    assert.equal(find(getRealmWarningSnapshot().entries, "research-idle"), null,
        "a reserve below the cheapest study is not worth a warning");
});

test("a card waiting in the hand is a warning that names it", () => {
    setup();
    state.hasStarted = true;
    state.hand = [{ name: "Sea Charts", baseName: "Sea Charts", instanceId: "card-1" }];
    const snapshot = getRealmWarningSnapshot();
    const waiting = find(snapshot.entries, "card-waiting");
    assert.ok(waiting, "a drawn card must be named in the HUD");
    assert.equal(waiting.panel, "cards", "the warning must open the Cards panel");
    assert.match(waiting.label, /^CARD WAITING · SEA CHARTS$/);
    assert.match(waiting.detail, /Place it on the map or discard it/);

    state.hand = [{ name: "Sea Charts" }, { name: "Cottage" }];
    assert.match(find(getRealmWarningSnapshot().entries, "card-waiting").detail, /2 cards wait in your hand/);

    state.hand = [];
    assert.equal(find(getRealmWarningSnapshot().entries, "card-waiting"), null, "an empty hand is not a warning");
    state.hasStarted = false;
    state.hand = [{ name: "Sea Charts" }];
    assert.equal(find(getRealmWarningSnapshot().entries, "card-waiting"), null,
        "a realm that has not been founded yet does not warn");
});

test("a nearly full store is a warning, because refused harvests are lost silently", () => {
    setup();
    state.hasStarted = true;
    const store = spawnEntity(20, 20, TYPE.WAREHOUSE);
    ensureInventory(store);
    const room = Number(store.warehouse?.capacity) || 0;
    assert.ok(room > 0, "a warehouse has a capacity");

    store.warehouse.stored.grain = room; // one good alone fills the whole store
    const full = getRealmWarningSnapshot();
    const warning = find(full.entries, "storage-full");
    assert.ok(warning, "a store with no free space must warn");
    assert.equal(warning.panel, "economy", "the warning opens the economy panel");
    assert.match(warning.label, /^STORAGE · 100% FULL$/);
    assert.match(warning.detail, /refused/);

    store.warehouse.stored.grain = Math.round(room * 0.9);
    assert.ok(find(getRealmWarningSnapshot().entries, "storage-full"), "90% full still warns");

    store.warehouse.stored.grain = Math.round(room * 0.4);
    assert.equal(find(getRealmWarningSnapshot().entries, "storage-full"), null,
        "a store with room to spare is not a warning");

    store.warehouse.stored.grain = room;
    state.hasStarted = false;
    assert.equal(find(getRealmWarningSnapshot().entries, "storage-full"), null,
        "a realm that has not been founded yet does not warn");
});

test("a research building with an empty post is a warning, and a scholar clears it", () => {
    // The live realm reached year 14 with 0 of 29 technologies and no scholar,
    // and the HUD never said the post was empty. A fresh realm has no post, so
    // it must stay quiet until a temple or a court stands.
    setup();
    assert.equal(find(getRealmWarningSnapshot().entries, "research-post"), null,
        "a realm with no research building has no post to fill");

    spawnEntity(30, 30, TYPE.TEMPLE);
    const warned = find(getRealmWarningSnapshot().entries, "research-post");
    assert.ok(warned, "a standing temple with no scholar must warn");
    assert.equal(warned.label, "RESEARCH POST EMPTY");
    assert.equal(warned.panel, "research", "the row must open the research panel");
    assert.match(warned.detail, /2 posts stand open/, "the row must name the posts it could fill");

    state.research = { ...(state.research || {}), scholars: [{ personId: "p1", name: "Ada", fit: 60 }] };
    assert.equal(find(getRealmWarningSnapshot().entries, "research-post"), null,
        "an appointed scholar clears the warning");
});

test("a court drifting with no envoy and no treaty is a warning, and an envoy clears it", () => {
    // The live year-33 realm held all four relations between 31 and 39, no envoy
    // and no treaty, and the HUD said nothing about diplomacy at all, while a
    // border incident only needs the relation under about 21.
    setup();
    assert.equal(find(getRealmWarningSnapshot().entries, "diplomacy-drift"), null,
        "a realm without a diplomacy ledger has no court to report");

    state.diplomacy = {
        realms: [
            { id: "northmere", relation: 34, treaty: "none", envoyId: null },
            { id: "redpass", relation: 31, treaty: "none", envoyId: null },
        ],
    };
    const warned = find(getRealmWarningSnapshot().entries, "diplomacy-drift");
    assert.ok(warned, "a court under 35 relation with no envoy must warn");
    assert.equal(warned.label, "COURT DRIFTING · REDPASS COMPANIES",
        "the row must name the worst court, not the first one in the ledger");
    assert.equal(warned.panel, "diplomacy", "the row must open the diplomacy panel");
    assert.match(warned.detail, /Relation 31/);
    assert.match(warned.detail, /1 more court/);
    assert.match(warned.detail, /send a gift or appoint an envoy/,
        "the row must name the lever the player still has");

    state.diplomacy.realms[1].envoyId = "p1";
    state.diplomacy.realms[1].envoyName = "Bryn";
    const next = find(getRealmWarningSnapshot().entries, "diplomacy-drift");
    assert.equal(next.label, "COURT DRIFTING · NORTHMERE GUILD",
        "the court the player already sent an envoy to drops out of the row");

    state.diplomacy.realms[0].relation = 45;
    assert.equal(find(getRealmWarningSnapshot().entries, "diplomacy-drift"), null,
        "a court back above 35 relation stops warning");
});

test("a sovereign past 45 with no heir and no royal child is a warning, and a child clears it", () => {
    // The live year-35 realm had a 57 year old sovereign, no consort, no royal
    // child and no designated heir, so the succession pass returns
    // no-living-heir and the crown passes to no one, while the HUD showed
    // ROAD WEAR and nothing about the line.
    setup();
    state.hasStarted = true;
    const king = spawnEntity(24, 24, TYPE.VILLAGER);
    king.isKing = true;
    king.name = "Wren Thornfield";
    king.age = 57;
    state.royal = { heirId: null };

    const warned = find(getRealmWarningSnapshot().entries, "no-heir");
    assert.ok(warned, "a 57 year old sovereign with no heir must warn");
    assert.equal(warned.label, "NO HEIR · WREN THORNFIELD");
    assert.equal(warned.panel, "dynasty", "the row must open the dynasty panel");
    assert.match(warned.detail, /The sovereign is 57/);
    assert.match(warned.detail, /royal child under DECISIONS/,
        "the row must name the path the dynasty panel names");

    const child = spawnEntity(26, 26, TYPE.VILLAGER);
    child.isRoyalFamily = true;
    assert.equal(find(getRealmWarningSnapshot().entries, "no-heir"), null,
        "a living royal child clears the warning");

    child.dead = true;
    state.royal = { heirId: "someone" };
    assert.equal(find(getRealmWarningSnapshot().entries, "no-heir"), null,
        "a designated heir clears it even without a child");
});

test("a young sovereign without children is not warned", () => {
    setup();
    state.hasStarted = true;
    const king = spawnEntity(24, 24, TYPE.VILLAGER);
    king.isKing = true;
    king.name = "Young King";
    king.age = 31;
    state.royal = { heirId: null };
    assert.equal(find(getRealmWarningSnapshot().entries, "no-heir"), null,
        "a realm that has just founded keeps its first decades quiet");
});

test("ill residents who cannot work become one SICK HANDS warning", () => {
    // getWorkforceSnapshot() skips anyone with illnessUntilTick ahead of the
    // tick, so a fever, a wound or a dose of poison takes real labour away. The
    // HUD only warned about a spreading OUTBREAK, and the live year-46 realm ran
    // with four of 54 ill and a badge that never mentioned them.
    setup();
    state.hasStarted = true;
    state.tick = 5000;
    const crew = [];
    for (let i = 0; i < 12; i += 1) {
        const villager = spawnEntity(20 + i, 24, TYPE.VILLAGER);
        villager.person = { name: "Resident " + i, immunity: 60 };
        crew.push(villager);
    }
    assert.equal(find(getRealmWarningSnapshot().entries, "sick-hands"), null,
        "a healthy realm stays quiet");

    crew[0].illnessUntilTick = state.tick + 68;
    assert.equal(find(getRealmWarningSnapshot().entries, "sick-hands"), null,
        "one ill resident in twelve is not worth a badge");

    crew[1].illnessUntilTick = state.tick + 68;
    const warned = find(getRealmWarningSnapshot().entries, "sick-hands");
    assert.ok(warned, "two ill residents warn");
    assert.equal(warned.label, "SICK HANDS · 2");
    assert.equal(warned.panel, "health", "the row must open the health panel");
    assert.match(warned.detail, /2 of 12 residents cannot work/);
    assert.match(warned.detail, /healers, medicine or herbs/);

    crew[1].illnessUntilTick = state.tick;
    assert.equal(find(getRealmWarningSnapshot().entries, "sick-hands"), null,
        "a resident whose illness has run out clears the row");
});

test("one ill pair of hands still warns in a small realm", () => {
    setup();
    state.hasStarted = true;
    state.tick = 500;
    for (let i = 0; i < 5; i += 1) {
        const villager = spawnEntity(20 + i, 24, TYPE.VILLAGER);
        villager.person = { name: "Resident " + i, immunity: 60 };
        if (i === 0) villager.illnessUntilTick = state.tick + 40;
    }
    const warned = find(getRealmWarningSnapshot().entries, "sick-hands");
    assert.ok(warned, "one of five is a fifth of the labour");
    assert.equal(warned.label, "SICK HANDS · 1");
});

test("a spreading outbreak keeps its own row instead of duplicating it", () => {
    setup();
    state.hasStarted = true;
    state.tick = 900;
    state.health.outbreakActive = true;
    state.health.disease = "red-fever";
    for (let i = 0; i < 6; i += 1) {
        const villager = spawnEntity(20 + i, 24, TYPE.VILLAGER);
        villager.illnessUntilTick = state.tick + 60;
    }
    const snapshot = getRealmWarningSnapshot();
    assert.ok(find(snapshot.entries, "outbreak"), "the outbreak row stays");
    assert.equal(find(snapshot.entries, "sick-hands"), null,
        "the outbreak row already names the illness");
});

test("a worked field under its own soil ceiling raises one tired-soil row", () => {
    setup();
    state.hasStarted = true;
    const tired = spawnEntity(20, 20, TYPE.FARM);
    tired.field = { stage: "growing", growth: 40, fertility: 30, maxFertility: 80, resting: false };
    const healthy = spawnEntity(22, 20, TYPE.FARM);
    healthy.field = { stage: "growing", growth: 40, fertility: 70, maxFertility: 80, resting: false };
    const warned = find(getRealmWarningSnapshot().entries, "tired-soil");
    assert.ok(warned, "the low field must be named");
    assert.equal(warned.label, "TIRED SOIL · 1", "the badge counts fields, not points of soil");
    assert.ok(/38%/.test(warned.detail), "the detail names the worst field as a share of its ceiling");
    assert.equal(warned.panel, "build");
    assert.equal(warned.buildCategory, "production", "the row opens the production build tab where farms live");
});

test("a resting or fallow field is not a warning, and a low one on a low ceiling is", () => {
    setup();
    state.hasStarted = true;
    const resting = spawnEntity(20, 20, TYPE.FARM);
    resting.field = { stage: "growing", fertility: 10, maxFertility: 90, resting: true };
    const fallow = spawnEntity(22, 20, TYPE.FARM);
    fallow.field = { stage: "fallow", fertility: 10, maxFertility: 90, resting: false };
    assert.equal(find(getRealmWarningSnapshot().entries, "tired-soil"), null,
        "recovery the player already chose is not a warning");
    const worked = spawnEntity(24, 20, TYPE.FARM);
    worked.field = { stage: "ripe", fertility: 9, maxFertility: 20, resting: false };
    const warned = find(getRealmWarningSnapshot().entries, "tired-soil");
    assert.ok(warned, "a field under 60% of its own ceiling is the warning, not an absolute number");
    assert.equal(warned.label, "TIRED SOIL · 1");
});
