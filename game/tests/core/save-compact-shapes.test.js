// Guards the two compact save shapes added on 2026-12-28: the draw pile is
// stored as card ids and the forest region label is stored once per region.
// Both must rebuild exactly what the old, larger shape held.
import test from "node:test";
import assert from "node:assert/strict";
import { state } from "../../js/core/state.js";
import { CARD_DECK, materializeAvailableCards } from "../../js/systems/cards.js";
import { serializeForestSuccession, restoreForestSuccession } from "../../js/systems/forest-succession.js";

function forestSnapshot(tiles, extra = {}) {
    return {
        version: 2, seed: 7, day: 40, events: 1, lastEventDay: 30, daysSinceEvent: 10,
        daysSinceSpread: 4, spreadCursor: 0, spreadings: 1, suppressed: 0, planted: 0,
        stewardshipActions: 0, lastActionDay: 0, tiles, history: [], spreadHistory: [],
        stewardshipHistory: [], breaks: {}, drainage: {}, ...extra,
    };
}

test("the draw pile rebuilds card ids into the catalogue cards", () => {
    const ids = CARD_DECK.slice(0, 40).map(card => card.id);
    const rebuilt = materializeAvailableCards(ids);
    assert.equal(rebuilt.length, ids.length);
    assert.deepEqual(rebuilt.map(card => card.id), ids, "the draw order must survive the round trip");
    assert.deepEqual(rebuilt[0], { ...CARD_DECK[0], cost: { ...CARD_DECK[0].cost } },
        "a rebuilt card must match its catalogue entry");
    rebuilt[0].cost.wood = -1;
    assert.notEqual(CARD_DECK[0].cost.wood, -1, "a rebuilt card must not alias the frozen catalogue cost");
});

test("an older save that still carries whole cards, and unknown ids, both load", () => {
    const legacy = [{ ...CARD_DECK[1], cost: { ...CARD_DECK[1].cost } }];
    const fromLegacy = materializeAvailableCards(legacy);
    assert.equal(fromLegacy.length, 1);
    assert.deepEqual(fromLegacy[0], legacy[0]);
    const mixed = materializeAvailableCards([CARD_DECK[2].id, "no-such-card", CARD_DECK[2].id]);
    assert.deepEqual(mixed.map(card => card.id), [CARD_DECK[2].id, CARD_DECK[2].id],
        "an unknown id is dropped and a duplicate is kept");
    assert.deepEqual(materializeAvailableCards(undefined).length, CARD_DECK.length,
        "a save without a draw pile falls back to the full deck");
});

test("the forest region label is stored once and restored onto every tile", () => {
    const label = "Temperate Broadleaf Forest";
    const tiles = {};
    for (let i = 0; i < 60; i++) {
        tiles["10:" + i] = { kind: "burned", age: 5, containedUntil: 0, typeId: "1.2.23.1.005", typeLabel: label, year: 3, area: 1, restoredDay: 0 };
    }
    const saved = forestSnapshot(tiles);
    restoreForestSuccession(saved);
    const packed = serializeForestSuccession();
    assert.deepEqual(packed.typeLabels, { "1.2.23.1.005": label }, "the label is kept once per region");
    assert.equal(packed.tiles["10:0"].typeLabel, undefined, "a packed tile must not repeat the label");
    assert.equal(packed.tiles["10:0"].typeId, "1.2.23.1.005");
    const perTile = JSON.stringify(Object.entries(tiles)).length;
    const packedTiles = JSON.stringify(Object.entries(packed.tiles)).length;
    assert.ok(perTile - packedTiles >= 60 * 25,
        "packing must drop the repeated label from every tile: " + (perTile - packedTiles) + " chars saved");
    restoreForestSuccession(packed);
    assert.equal(state.forestSuccession.tiles["10:0"].typeLabel, label,
        "restore must put the shared label back on the tile");
    assert.equal(Object.keys(state.forestSuccession.tiles).length, 60);
});

test("a tile with no region id keeps its own label, and a label-less save still loads", () => {
    const withOwnLabel = forestSnapshot({ "4:4": { kind: "burned", age: 1, typeId: null, typeLabel: "Unclassified Wood" } });
    restoreForestSuccession(withOwnLabel);
    const packed = serializeForestSuccession();
    assert.equal(packed.tiles["4:4"].typeLabel, "Unclassified Wood");
    assert.deepEqual(packed.typeLabels, {});
    restoreForestSuccession(packed);
    assert.equal(state.forestSuccession.tiles["4:4"].typeLabel, "Unclassified Wood");

    restoreForestSuccession(forestSnapshot({ "5:5": { kind: "burned", age: 2, typeId: "1.1.1" } }));
    assert.equal(serializeForestSuccession().tiles["5:5"].typeLabel, undefined);
    assert.equal(state.forestSuccession.tiles["5:5"].typeLabel, null);
});
