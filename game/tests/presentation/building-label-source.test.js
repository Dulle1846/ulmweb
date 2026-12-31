import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { BUILD_MENU, BUILDING_LABELS } from "../../js/systems/city-config.js";
import { TYPE } from "../../js/core/types.js";

const source = file => readFileSync(new URL(file, import.meta.url), "utf8");

test("the management deck reads building names from the build bar table", () => {
    const text = source("../../js/presentation/management-ui.js");
    assert.equal(/const\s+BUILDING_LABELS\s*=/.test(text), false,
        "management-ui.js must not carry a second building name table");
    assert.match(text, /import\s*\{[^}]*BUILDING_LABELS[^}]*\}\s*from\s*"\.\.\/systems\/city-config\.js"/);
});

test("every building a player can place has a name in the shared table", () => {
    const missing = [];
    for (const group of BUILD_MENU) {
        for (const type of group.types || []) {
            if (!BUILDING_LABELS[type]) missing.push(group.id + ":" + type);
        }
    }
    assert.deepEqual(missing, []);
});

test("the shared table names every city-builder structure and no unit or animal", () => {
    const structures = [TYPE.KEEP, TYPE.HOUSE, TYPE.FARM, TYPE.LUMBER, TYPE.QUARRY, TYPE.TOWER,
        TYPE.WALL, TYPE.TAVERN, TYPE.TEMPLE, TYPE.BARRACKS, TYPE.MILL, TYPE.STABLE, TYPE.WONDER,
        TYPE.GOLDMINE, TYPE.BARREL];
    for (const type of structures) assert.ok(BUILDING_LABELS[type], "missing label for " + type);
    for (let type = 60; type <= 91; type++) {
        assert.ok(BUILDING_LABELS[type], "missing label for structure " + type);
    }
    for (const type of [TYPE.VILLAGER, TYPE.GUARD, TYPE.DRAGON, TYPE.GOBLIN, TYPE.DEER, TYPE.RUIN]) {
        assert.equal(BUILDING_LABELS[type], undefined, "a non-building type must stay unnamed");
    }
});
