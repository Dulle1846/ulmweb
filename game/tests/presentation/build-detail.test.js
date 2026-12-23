// The BUILD card is the only sentence a player reads before placing a
// building. The Town Hall card used to name its service and nothing else, so
// the one building that opens the ordinance system gave no reason to place it.
// These assertions pin the card text and the plain service line beside it.
import assert from "node:assert/strict";
import { test } from "node:test";
import { buildingDetail } from "../../js/presentation/build-ui.js";
import { BUILDING_LABELS } from "../../js/systems/city-config.js";

test("the town hall card says what it adds beside its service line", () => {
    const townHall = Object.entries(BUILDING_LABELS).find(([, label]) => label === "Town Hall");
    assert.ok(townHall, "the catalogue still holds a Town Hall");
    const detail = buildingDetail(Number(townHall[0]));
    assert.match(detail, /adds two ordinance slots/);
    assert.match(detail, /needs staff and supplies/);
});

test("an ordinary service building keeps its short service line", () => {
    const service = Object.entries(BUILDING_LABELS)
        .filter(([type]) => Number(type) !== 0)
        .map(([type]) => buildingDetail(Number(type)))
        .find(text => text.startsWith("Service: ") && !text.includes("ordinance"));
    assert.ok(service, "some other service building still reads as a plain service line");
    assert.doesNotMatch(service, /adds two ordinance slots/);
});
