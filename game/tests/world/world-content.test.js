import test from "node:test";
import assert from "node:assert/strict";
import { resetState, state } from "../../js/core/state.js";
import { sampleFrontier, frontierInLegacy } from "../../js/world/frontier.js";
import {
    LANDSCAPE_VARIETIES, NATURAL_WONDERS, HUMAN_TRACES, SETTLEMENT_TYPES, KNOWLEDGE_TIERS,
    REGION_TILES, LANDSCAPE_TINT_FLAT
} from "../../js/world/world-content-data.js";
import {
    landscapeVarietyAt, landscapeIndexAt, matchesLandscapeVariant, fallbackLandscapeIndex,
    generateWorldRegionContent, clearWorldContentCache, regionKeyForTile, regionKeyForChunk,
    REGION_SITE_SURVEY_THRESHOLD
} from "../../js/world/world-content.js";

function setup(climate = "temperate", shape = "continent", seed = 20261223) {
    resetState();
    state.worldSeed = seed;
    state.worldOptions = { ...state.worldOptions, climate, shape };
    state.seaLevel = 0.33;
    state.worldW = 160;
    state.worldH = 160;
}

test("world content catalogues cover every Prompt 7 family", () => {
    assert.equal(LANDSCAPE_VARIETIES.length, 29);
    assert.equal(NATURAL_WONDERS.length, 16);
    assert.equal(HUMAN_TRACES.length, 20);
    assert.equal(SETTLEMENT_TYPES.length, 11);
    assert.equal(KNOWLEDGE_TIERS.length, 6);
    assert.deepEqual(KNOWLEDGE_TIERS.map(tier => tier.id), ["unknown", "farKnown", "seen", "visible", "observed", "scouted"]);
    for (const [label, list] of [["landscape", LANDSCAPE_VARIETIES], ["wonder", NATURAL_WONDERS], ["trace", HUMAN_TRACES], ["settlement", SETTLEMENT_TYPES]]) {
        const ids = new Set(list.map(entry => entry.id));
        assert.equal(ids.size, list.length, label + " ids are unique");
        for (const entry of list) {
            assert.ok(entry.label, label + " " + entry.id + " has a name");
        }
    }
    for (const entry of LANDSCAPE_VARIETIES) {
        assert.equal(entry.tint.length, 3, entry.id + " tint");
        assert.ok(entry.ecology && entry.trait, entry.id + " ecology and trait");
        assert.ok(entry.biomes.length > 0, entry.id + " biomes");
    }
    assert.equal(LANDSCAPE_TINT_FLAT.length, 29 * 3);
    for (const wonder of NATURAL_WONDERS) {
        assert.ok(wonder.unlock?.id && wonder.reward && Object.keys(wonder.reward).length > 0, wonder.id + " has a reward and unlock");
    }
    for (const trace of HUMAN_TRACES) {
        assert.ok(trace.unlock?.id && trace.reward && Object.keys(trace.reward).length > 0, trace.id + " has a reward and unlock");
        assert.ok(trace.risk >= 0 && trace.risk <= 3, trace.id + " risk");
    }
    for (const settlement of SETTLEMENT_TYPES) {
        for (const field of ["terrain", "water", "resources", "climate", "trade", "access", "dangers", "population", "culture", "economy"]) {
            assert.ok(settlement[field], settlement.id + " needs " + field);
        }
        assert.ok(settlement.population[0] < settlement.population[1]);
    }
});

test("all 29 landscapes appear across the shipped climates and stay coherent", () => {
    const climates = ["temperate", "northern", "taiga", "tundra", "mountain", "volcanic", "coastal", "snow", "savanna", "swamp", "mediterranean", "arid", "enchanted", "tropical"];
    const seen = new Set();
    const perClimate = {};
    for (const climate of climates) {
        clearWorldContentCache();
        setup(climate, climate === "coastal" ? "archipelago" : "continent");
        const local = new Set();
        for (let gy = 0; gy < 28; gy++) {
            for (let gx = 0; gx < 28; gx++) {
                const wx = 190 + gx * 15.7 + 0.5;
                const wy = 190 + gy * 15.3 + 0.5;
                const sample = sampleFrontier(wx, wy);
                if (sample.legacy || sample.biome === "water") continue;
                const variety = landscapeVarietyAt(wx, wy, sample);
                if (variety) { seen.add(variety.id); local.add(variety.id); }
            }
        }
        perClimate[climate] = local.size;
    }
    const missing = LANDSCAPE_VARIETIES.filter(entry => !seen.has(entry.id)).map(entry => entry.id);
    assert.deepEqual(missing, [], "every landscape variant must appear in at least one climate");
    assert.ok(Object.values(perClimate).filter(count => count >= 4).length >= 10, "landscapes are spread across climates: " + JSON.stringify(perClimate));
});

test("landscape selection is deterministic, legacy-safe, water-safe and regionally coherent", () => {
    setup("temperate");
    clearWorldContentCache();
    const sample = sampleFrontier(230.5, 230.5);
    const first = landscapeVarietyAt(230.5, 230.5, sample);
    const again = landscapeVarietyAt(230.5, 230.5, sample);
    assert.ok(first);
    assert.equal(first.id, again.id);
    assert.equal(landscapeIndexAt(230.5, 230.5, sample), LANDSCAPE_VARIETIES.indexOf(first));
    // A legacy sample never gets a frontier wash.
    const legacySample = { ...sample, legacy: true };
    assert.equal(landscapeVarietyAt(5, 5, legacySample), null);
    assert.equal(landscapeIndexAt(5, 5, legacySample), -1);
    // Open water never gets a landscape identity.
    assert.equal(landscapeVarietyAt(230.5, 230.5, { ...sample, biome: "water" }), null);
    assert.equal(fallbackLandscapeIndex(legacySample), -1);
    // Neighbouring points inside one jittered cell mostly share the identity:
    // regional character, not per-pixel noise.
    let same = 0, total = 0;
    for (let i = 0; i < 24; i++) {
        const wx = 210 + (i % 6) * 23 + 3.1, wy = 212 + Math.floor(i / 6) * 29 + 4.7;
        const a = sampleFrontier(wx, wy), b = sampleFrontier(wx + 0.75, wy + 0.5);
        const va = landscapeVarietyAt(wx, wy, a), vb = landscapeVarietyAt(wx + 0.75, wy + 0.5, b);
        if (va && vb) { total++; if (va.id === vb.id) same++; }
    }
    assert.ok(total >= 12, "enough land pairs sampled");
    assert.ok(same / total >= 0.8, "adjacent points stay in the same landscape cell (" + same + "/" + total + ")");
    // The environment gates matching variants.
    const entry = LANDSCAPE_VARIETIES.find(item => item.id === "dense-jungle");
    assert.equal(matchesLandscapeVariant(entry, { ...sample, legacy: false, biome: "dense-forest", m: 0.8, t: 0.8, h: 0.45, sea: 0.33 }, "tropical", "continent"), true);
    assert.equal(matchesLandscapeVariant(entry, { ...sample, legacy: false, biome: "dense-forest", m: 0.8, t: 0.8, h: 0.45, sea: 0.33 }, "snow", "continent"), false);
    assert.equal(matchesLandscapeVariant(entry, { ...sample, legacy: true, biome: "dense-forest", m: 0.8, t: 0.8, h: 0.45, sea: 0.33 }, "tropical", "continent"), false);
});

test("region content is deterministic, grounded on dry frontier land and includes all site families", () => {
    setup("temperate");
    clearWorldContentCache();
    const a = generateWorldRegionContent(7, 7);
    const b = generateWorldRegionContent(7, 7);
    assert.equal(a, b, "cached content is stable");
    const fresh = generateWorldRegionContent(9, 8);
    clearWorldContentCache();
    const regenerated = generateWorldRegionContent(9, 8);
    assert.deepEqual(regenerated, fresh, "content is deterministic from seed and region");
    const counts = { wonder: 0, trace: 0, settlement: 0 };
    const wonderTypes = new Set(), settlementTypes = new Set();
    let regionsWithSettlements = 0, regions = 0;
    for (let ry = 6; ry <= 11; ry++) {
        for (let rx = 6; rx <= 11; rx++) {
            const content = generateWorldRegionContent(rx, ry);
            regions++;
            assert.equal(content.id, rx + "," + ry);
            assert.ok(content.name && content.culture && content.kingdom, "region has a name, culture and kingdom");
            assert.ok(content.routes.length >= 1, "region has at least one route hint");
            assert.equal(content.sites.length <= 7, true);
            const seenTypes = new Set();
            let hasSettlement = false;
            for (const site of content.sites) {
                counts[site.kind]++;
                if (site.kind === "wonder") wonderTypes.add(site.typeId);
                if (site.kind === "settlement") settlementTypes.add(site.typeId);
                const key = site.kind + ":" + site.typeId;
                assert.equal(seenTypes.has(key), false, "no duplicate site type in one region");
                seenTypes.add(key);
                assert.equal(site.x >= rx * REGION_TILES && site.x < (rx + 1) * REGION_TILES, true, "site x inside region");
                assert.equal(site.y >= ry * REGION_TILES && site.y < (ry + 1) * REGION_TILES, true, "site y inside region");
                assert.equal(frontierInLegacy(site.x, site.y), false, "site avoids the legacy heartland");
                const sample = sampleFrontier(site.x + 0.5, site.y + 0.5);
                assert.equal(sample.biome === "water", false, "site is on dry land");
                assert.ok(sample.h >= state.seaLevel + 0.015, "site sits above the tideline");
                assert.ok(site.name && site.lore, "site has a name and story");
                if (site.kind === "settlement") {
                    hasSettlement = true;
                    for (const field of ["population", "culture", "kingdom", "groundwork"]) assert.ok(site[field], "settlement needs " + field);
                    assert.ok(site.groundwork.terrain && site.groundwork.water && site.groundwork.resources && site.groundwork.economy);
                } else {
                    assert.ok(site.reward && Object.keys(site.reward).length > 0 && site.unlock?.id, "site gives a reward and unlock");
                }
            }
            if (hasSettlement) regionsWithSettlements++;
        }
    }
    assert.ok(counts.wonder >= 24, "wonder placement across 36 regions: " + counts.wonder);
    assert.ok(counts.trace >= 48, "trace placement across 36 regions: " + counts.trace);
    assert.ok(counts.settlement >= 24, "settlement placement across 36 regions: " + counts.settlement);
    assert.ok(regionsWithSettlements >= 18, "most regions hold a settlement");
    assert.ok(wonderTypes.size >= 6, "wonder variety: " + wonderTypes.size);
    assert.ok(settlementTypes.size >= 4, "settlement variety: " + settlementTypes.size);
    assert.equal(regions, 36);
});

test("every natural wonder is reachable and no single wonder dominates the world", () => {
    const climates = ["temperate", "northern", "taiga", "tundra", "mountain", "volcanic", "coastal", "snow", "savanna", "swamp", "mediterranean", "arid", "enchanted", "tropical"];
    const counts = new Map();
    let total = 0;
    for (const climate of climates) {
        clearWorldContentCache();
        setup(climate, climate === "coastal" ? "archipelago" : "continent");
        for (let ry = 0; ry < 20; ry++) {
            for (let rx = 0; rx < 20; rx++) {
                const content = generateWorldRegionContent(rx, ry);
                for (const site of content.sites) {
                    if (site.kind !== "wonder") continue;
                    counts.set(site.typeId, (counts.get(site.typeId) || 0) + 1);
                    total++;
                }
            }
        }
    }
    const missing = NATURAL_WONDERS.filter(entry => !counts.get(entry.id)).map(entry => entry.id);
    assert.deepEqual(missing, [], "every natural wonder must appear in at least one climate");
    assert.ok(total >= 2000, "wonder sample size across 5600 regions: " + total);
    const top = Math.max(...counts.values());
    assert.ok(top / total <= 0.22, "no single wonder takes more than a fifth of all wonders: " + JSON.stringify(Object.fromEntries(counts)));
    assert.ok((counts.get("monumental-massif") || 0) >= 40, "high-ground massifs appear on mountains, snow and tundra");
    assert.ok((counts.get("wildlife-habitat") || 0) / total <= 0.12, "the common wildlife habitat stays a minor share: " + counts.get("wildlife-habitat") + " of " + total);
});

test("region keys align with 2x2-chunk regions and the survey threshold is bounded", () => {
    assert.equal(REGION_TILES, 64);
    assert.equal(regionKeyForTile(0, 0), "0,0");
    assert.equal(regionKeyForTile(63, 63), "0,0");
    assert.equal(regionKeyForTile(64, 0), "1,0");
    assert.equal(regionKeyForTile(-1, -1), "-1,-1");
    assert.equal(regionKeyForTile(-65, 5), "-2,0");
    assert.equal(regionKeyForChunk(10, 10), "5,5");
    assert.equal(regionKeyForChunk(11, 11), "5,5");
    assert.equal(regionKeyForChunk(12, 10), "6,5");
    assert.equal(regionKeyForChunk(14, 14), "7,7");
    assert.equal(REGION_SITE_SURVEY_THRESHOLD, 512);
});
