import test from "node:test";
import assert from "node:assert/strict";
import { resetState, state } from "../../js/core/state.js";
import { TYPE } from "../../js/core/types.js";
import { spawnEntity } from "../../js/world/entities.js";
import { initializeCityForRealm, serializeCity, restoreCity, validateCitySnapshot } from "../../js/systems/logistics.js";
import { canPlaceBuilding, placeDirectBuilding, constructionSnapshot, cancelConstruction } from "../../js/systems/construction.js";
import { updateFields } from "../../js/systems/fields.js";
import { updateBuildingIncome } from "../../js/simulation/buildings.js";
import { initializeSettlementForRealm, getSettlementSnapshot } from "../../js/systems/settlement.js";

function foundedFixture() {
    resetState();
    state.hasStarted = true;
    state.tick = 24;
    state.year = 1;
    state.seasonIndex = 0;
    state.resources = { wood: 200, stone: 200, gold: 100, food: 100 };
    state.worldW = 160; state.worldH = 160; state.seaLevel = 0.33; state.terrainResolution = 1;
    state.terrainPixW = 160; state.terrainPixH = 160;
    state.heightMap = new Float32Array(160 * 160).fill(0.6);
    state.explored = Array.from({length:160},()=>Array(160).fill(false));
    initializeCityForRealm({ seedWarehouse: false });
}

function seedResourceGeography() {
    const size = 160 * 160;
    const geography = {
        version: 1,
        forestStock: new Uint16Array(size), forestCapacity: new Uint16Array(size),
        forestKind: new Uint8Array(size), forestAge: new Uint8Array(size),
        stoneStock: new Uint16Array(size), stoneCapacity: new Uint16Array(size),
        fertility: new Uint8Array(size), waterAccess: new Uint8Array(size)
    };
    const forestIndex = 20 * 160 + 20;
    geography.forestStock[forestIndex] = 200;
    geography.forestCapacity[forestIndex] = 200;
    geography.forestKind[forestIndex] = 1;
    geography.forestAge[forestIndex] = 2;
    const stoneIndex = 30 * 160 + 30;
    geography.stoneStock[stoneIndex] = 200;
    geography.stoneCapacity[stoneIndex] = 200;
    state.resourceGeography = geography;
}

test("staffed lumber and quarry add royal construction materials", () => {
    foundedFixture();
    seedResourceGeography();
    const lumber = spawnEntity(20, 20, TYPE.LUMBER);
    const quarry = spawnEntity(30, 30, TYPE.QUARRY);
    for (let index = 0; index < 2; index++) {
        const worker = spawnEntity(20 + index, 22, TYPE.VILLAGER);
        worker.workplace = lumber;
        worker.jobRefreshTimer = 1_000_000;
    }
    for (let index = 0; index < 2; index++) {
        const worker = spawnEntity(30 + index, 32, TYPE.VILLAGER);
        worker.workplace = quarry;
        worker.jobRefreshTimer = 1_000_000;
    }
    const wood = state.resources.wood;
    const stone = state.resources.stone;
    state.tick = 6;
    updateBuildingIncome();
    assert.ok(state.resources.wood > wood, "staffed lumber must replenish royal timber");
    assert.ok(state.resources.stone > stone, "staffed quarry must replenish royal stone");
});

test("1.2.20 protection works enter the same construction pipeline as city buildings", () => {
    foundedFixture();
    // The founded fixture disables the seeded warehouse. Give the realm a real
    // store first so the protection sites have a delivery route to test.
    assert.equal(placeDirectBuilding(TYPE.WAREHOUSE, 30, 60).ok, true);
    const forType = [TYPE.DAM, TYPE.AVALANCHE_BARRIER, TYPE.DRAINAGE, TYPE.FIREBREAK,
        TYPE.WEATHER_HOUSE, TYPE.QUARANTINE, TYPE.GRANARY, TYPE.WARD];
    let y = 60;
    for (const type of forType) {
        const result = placeDirectBuilding(type, 60, y);
        assert.equal(result.ok, true, "protection building " + type + " must be placeable: " + result.reason);
        assert.equal(result.entity.type, type);
        assert.equal(result.entity.construction.stage, 0);
        y += 4;
    }
});

test("direct construction opens a site, charges only the opening share and remains non-operational", () => {
    foundedFixture();
    const result = placeDirectBuilding(TYPE.WAREHOUSE, 20, 20);
    assert.equal(result.ok, true);
    assert.equal(result.entity.construction.stage, 0);
    assert.ok(state.resources.wood < 200);
    assert.ok(state.resources.stone < 200);
    assert.equal(state.incomeThisTick.wood, state.resources.wood - 200, "opening share must reach the wood tick ledger");
    assert.equal(state.incomeThisTick.stone, state.resources.stone - 200, "opening share must reach the stone tick ledger");
    const snapshot = constructionSnapshot(result.entity);
    assert.equal(snapshot.percent, 0);
    assert.equal(snapshot.status, "SITE PREPARATION");
    assert.equal(result.entity.inventory.input.wood||0, 0);
});

test("a site with no walkable approach is rejected before any materials are charged", () => {
    foundedFixture();
    for (let x = 19; x <= 21; x++) {
        for (let y = 19; y <= 21; y++) {
            if (x !== 20 || y !== 20) state.heightMap[y * 160 + x] = 0;
        }
    }
    const result = canPlaceBuilding(TYPE.TOWER, 20, 20);
    assert.equal(result.ok, false);
    assert.equal(result.reason, "NO WALKABLE APPROACH");
    assert.equal(state.resources.wood, 200, "a rejected site must not consume an opening share");
});

test("an accessible island with no carrier route is rejected and fully refunded", () => {
    foundedFixture();
    for (let x = 19; x <= 21; x++) {
        for (let y = 19; y <= 21; y++) {
            if ((x === 20 && y === 20) || (x === 20 && y === 19)) continue;
            state.heightMap[y * 160 + x] = 0;
        }
    }
    const result = placeDirectBuilding(TYPE.TOWER, 20, 20);
    assert.equal(result.ok, false);
    assert.equal(result.reason, "NO DELIVERY ROUTE");
    assert.equal(state.resources.wood, 200, "a site that cannot be supplied must return its opening share");
    assert.equal(state.resources.stone, 200);
    assert.equal(state.resources.gold, 100);
});

test("cancelling a site removes it and refunds part of the paid materials", () => {
    foundedFixture();
    const result = placeDirectBuilding(TYPE.WAREHOUSE, 20, 20);
    const paidWood = result.entity.construction.paid.wood;
    const before = state.resources.wood;
    const cancelled = cancelConstruction(result.entity);
    assert.equal(cancelled.ok, true);
    assert.equal(result.entity.dead, true);
    assert.ok(state.resources.wood > before);
    assert.ok(state.resources.wood <= before + paidWood);
    assert.equal(state.incomeThisTick.wood, state.resources.wood - 200, "refund must reach the wood tick ledger");
});

test("city-builder save state validates and round-trips", () => {
    foundedFixture();
    placeDirectBuilding(TYPE.SAWMILL, 20, 20);
    const snapshot = serializeCity();
    assert.equal(validateCitySnapshot(snapshot), true);
    resetState();
    restoreCity(snapshot);
    const restored = serializeCity();
    assert.equal(restored.enabled, true);
    assert.equal(restored.logistics.jobs.length, snapshot.logistics.jobs.length);
    assert.equal(restored.logistics.nextJobId, snapshot.logistics.nextJobId);
});

test("staffed farms pass through a real seasonal field state", () => {
    foundedFixture();
    const farm = spawnEntity(20, 20, TYPE.FARM);
    for (let index = 0; index < 4; index++) spawnEntity(18 + index, 20, TYPE.VILLAGER).workplace = farm;
    updateFields();
    assert.equal(farm.field.stage, "sown");
    state.seasonIndex = 1;
    for (let index = 0; index < 3; index++) updateFields();
    assert.ok(["growing", "ripe"].includes(farm.field.stage));
    assert.ok(farm.field.growth > 0);
});

test("settlement initialization exposes service and household need data", () => {
    foundedFixture();
    initializeSettlementForRealm();
    const summary = getSettlementSnapshot();
    assert.ok(summary.services);
    assert.ok(summary.needs);
    assert.ok(Number.isFinite(summary.needs.water));
    assert.ok(Number.isFinite(summary.needs.satisfaction));
});

test("a refused opening share names the good that is short, not just the share", () => {
    foundedFixture();
    state.resources.wood = 0;
    state.resources.stone = 0;
    const refused = placeDirectBuilding(TYPE.WAREHOUSE, 20, 20);
    assert.equal(refused.ok, false);
    assert.match(refused.reason, /^NEED .* WOOD.* FOR OPENING SHARE$/,
        "the refusal must name the wood the opening share needs, got: " + refused.reason);
    assert.match(refused.reason, /STONE/, "stone is short too and must be named");
    assert.equal(state.resources.wood, 0, "a refused site charges nothing");

    state.resources.wood = 200;
    state.resources.stone = 0;
    const onlyStone = placeDirectBuilding(TYPE.WAREHOUSE, 20, 20);
    assert.equal(onlyStone.ok, false);
    assert.match(onlyStone.reason, /^NEED \d+ STONE FOR OPENING SHARE$/,
        "only the short good is named once the wood is there, got: " + onlyStone.reason);

    state.resources.stone = 200;
    assert.equal(placeDirectBuilding(TYPE.WAREHOUSE, 20, 20).ok, true, "a funded realm still builds");
});
