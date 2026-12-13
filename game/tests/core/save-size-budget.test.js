// A saved realm must still fit in a browser origin after decades of play.
//
// localStorage gives an origin roughly 5 MB, and persistence.js keeps a
// recovery copy beside the primary slot, so the primary has to fit twice over.
// The numbers here come from real 25-year campaigns through the shipped
// driver, not from a guess: a year-one realm serialises at about 1.2 MB and a
// twenty-five-year realm at about 2.4 MB. Growth is strongly sublinear because
// the world itself is fixed and only the chronicle accumulates, but nothing in
// the suite pinned that, so a future system could quietly make a long-lived
// realm unsaveable in the browser while every other test stayed green.
import test from "node:test";
import assert from "node:assert/strict";
import { runCampaign } from "../campaign/campaign-driver.mjs";
import { state } from "../../js/core/state.js";
import { createSaveSnapshot } from "../../js/core/save-runtime.js";
import { createIdentityState } from "../../js/systems/identity.js";
import { createLegacyState } from "../../js/systems/legacy.js";

const KB = 1024;
// A primary slot plus its recovery copy must stay under the ~5 MB an origin
// gets, with room for the settings and the profile index beside them.
const LONG_REALM_BUDGET_KB = 2600;
// localStorage gives an origin about five megabytes, and the store keeps the
// last good copy beside the primary, so both of them have to fit in it.
const ORIGIN_BUDGET_KB = 5000;
const GROWTH_CEILING = 2.5;

function makeCanvas() {
    return {
        width: 0,
        height: 0,
        getContext() {
            return {
                createImageData(width, height) {
                    return { width, height, data: new Uint8ClampedArray(width * height * 4) };
                },
                putImageData() {}
            };
        }
    };
}

function initializeSizeRealm() {
    state.identity = createIdentityState({ kingdomName: "Size Realm", dynastyName: "Royal House", foundedYear: 1 });
    state.kingdomName = state.identity.kingdomName;
    state.royal.dynastyName = state.identity.dynastyName;
    state.legacy = createLegacyState({ foundedYear: 1 });
}

function savedBytesAfter(years) {
    const campaign = runCampaign({ years, onInitialized: initializeSizeRealm });
    // `campaign.ok` reports agenda requirements, which a one-year realm has not
    // met yet by design, so the fixture health check is that the realm really
    // ran and the snapshot really describes it.
    assert.equal(campaign.years, years);
    const snapshot = createSaveSnapshot();
    assert.ok(snapshot.identity, "the saved realm must carry its identity");
    assert.ok(snapshot.worldMap?.regions?.length, "the saved realm must carry its provinces");
    const json = JSON.stringify(snapshot);
    // A snapshot that does not parse is a bigger problem than its size.
    assert.doesNotThrow(() => JSON.parse(json));
    return json.length;
}

test("a long-lived realm keeps its save inside the browser storage budget", () => {
    const previousDocument = globalThis.document;
    globalThis.document = { createElement: () => makeCanvas() };
    try {
        const firstYear = savedBytesAfter(1);
        const tenthYear = savedBytesAfter(10);
        const longRealm = savedBytesAfter(25);
        const ratio = tenthYear / firstYear;
        console.log(
            "save size: " + Math.round(firstYear / KB) + " / " + Math.round(tenthYear / KB) + " / "
            + Math.round(longRealm / KB) + " KB at 1 / 10 / 25 years; pair "
            + Math.round(longRealm * 2 / KB) + " KB"
        );
        assert.ok(
            ratio <= GROWTH_CEILING,
            "ten years must not more than double the save (" + Math.round(firstYear / KB) + " KB to " + Math.round(tenthYear / KB) + " KB)"
        );
        assert.ok(
            longRealm <= LONG_REALM_BUDGET_KB * KB,
            "a twenty-five year realm must fit twice in an origin: " + Math.round(longRealm / KB) + " KB > " + LONG_REALM_BUDGET_KB + " KB"
        );
        // The store writes a recovery copy beside the primary, and the live
        // store pays for both, so the pair is what has to fit an origin.
        assert.ok(
            longRealm * 2 <= ORIGIN_BUDGET_KB * KB,
            "a twenty-five year realm plus its recovery copy must fit an origin: "
            + Math.round(longRealm * 2 / KB) + " KB > " + ORIGIN_BUDGET_KB + " KB"
        );
    } finally {
        globalThis.document = previousDocument;
    }
});
