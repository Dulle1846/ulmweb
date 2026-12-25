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

// ── 3.132.0 landscape variety, region headlines and marker bands ─────────────

async function setupInland204() {
    const terrainModel = await import("../../js/world/terrain-model.js");
    resetState();
    state.worldOptions = terrainModel.normalizeWorldOptions({ shape: "inland", climate: "temperate" });
    const dims = terrainModel.resolveWorldDimensions(state.worldOptions);
    state.worldW = dims.w; state.worldH = dims.h; state.worldSizeId = dims.id;
    state.seaLevel = terrainModel.seaLevelFor(state.worldOptions);
    state.worldSeed = 204;
    const data = terrainModel.getWorldData(204, state.worldOptions, terrainModel.TERRAIN_GENERATION_VERSION);
    state.heightMap = data.heights; state.moistureMap = data.moistures; state.temperatureMap = data.temperatures;
    state.terrainResolution = data.resolution; state.terrainPixW = data.pixW; state.terrainPixH = data.pixH;
    clearWorldContentCache();
    return terrainModel;
}

function bandCellLabel(cx, cy) {
    const wx = (cx + 0.5) * 26, wy = (cy + 0.5) * 26;
    let sample = null;
    if (!frontierInLegacy(wx, wy)) {
        const probe = sampleFrontier(wx, wy);
        if (!probe.legacy && probe.biome !== "water") sample = probe;
    }
    const variety = landscapeVarietyAt(wx, wy, sample);
    return variety ? variety.id : null;
}

function bandRuns(grid) {
    const H = grid.length, W = grid[0].length;
    const seen = Array.from({ length: H }, () => new Array(W).fill(false));
    let longest = 0, adjacentPairs = 0;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
        const id = grid[y][x];
        if (!id) continue;
        if (x + 1 < W && grid[y][x + 1] === id) adjacentPairs++;
        if (y + 1 < H && grid[y + 1][x] === id) adjacentPairs++;
        if (seen[y][x]) continue;
        const stack = [[x, y]];
        seen[y][x] = true;
        let size = 0;
        while (stack.length) {
            const [px, py] = stack.pop();
            size++;
            for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
                const nx = px + dx, ny = py + dy;
                if (nx < 0 || ny < 0 || nx >= W || ny >= H || seen[ny][nx] || grid[ny][nx] !== id) continue;
                seen[ny][nx] = true;
                stack.push([nx, ny]);
            }
        }
        if (size > longest) longest = size;
    }
    return { longest, adjacentPairs };
}

test("a temperate inland sweep shows a clear majority of landscapes with no long run", async () => {
    await setupInland204();
    const grid = [];
    const labels = new Map();
    for (let cy = 0; cy <= 12; cy++) {
        const row = [];
        for (let cx = 0; cx <= 13; cx++) {
            const id = bandCellLabel(cx, cy);
            row.push(id);
            if (id) labels.set(id, (labels.get(id) || 0) + 1);
        }
        grid.push(row);
    }
    assert.ok(labels.size >= 15, "the swept band shows a clear majority of the 29 landscapes, got " + labels.size + ": " + [...labels.keys()].join(", "));
    const runs = bandRuns(grid);
    assert.ok(runs.longest <= 2, "no landscape label forms a long contiguous run, longest " + runs.longest);
    assert.ok(runs.adjacentPairs <= 6, "adjacent landscape cells rarely repeat a label, got " + runs.adjacentPairs + " pairs");
    assert.ok((labels.get("lake-district") || 0) >= 1, "a lake pocket wins its cell: " + JSON.stringify(Object.fromEntries(labels)));
    assert.ok((labels.get("moorlands") || 0) >= 1 && (labels.get("salt-marshes") || 0) >= 1, "wet ground shows moorlands and salt marshes: " + [...labels.keys()].join(", "));
    assert.ok((labels.get("steppes") || 0) <= 16 && (labels.get("rolling-hills") || 0) <= 16, "no generalist landscape takes over the band");
});

test("landscape choices ignore query order and touching regions rarely share a headline", async () => {
    await setupInland204();
    const forward = [];
    for (let cy = 6; cy <= 10; cy++) for (let cx = 12; cx <= 19; cx++) forward.push(cx + "," + cy + "=" + bandCellLabel(cx, cy));
    clearWorldContentCache();
    const reverse = [];
    for (let cy = 10; cy >= 6; cy--) for (let cx = 19; cx >= 12; cx--) reverse.push(cx + "," + cy + "=" + bandCellLabel(cx, cy));
    assert.deepEqual(forward.slice().sort(), reverse.slice().sort(), "cell choices must not depend on the order the map asks for them");
    clearWorldContentCache();
    const headlines = new Map();
    for (let ry = 0; ry <= 5; ry++) for (let rx = 0; rx <= 6; rx++) {
        const content = generateWorldRegionContent(rx, ry);
        if (content.landscape) headlines.set(rx + "," + ry, content.landscape.id);
    }
    // Touching regions resolve through the repeating priority tile, so a region
    // only shares a headline with a touching region when its pool has no free
    // candidate at all (a cramped single-variety pocket keeps its preference).
    let pairs = 0, shared = 0;
    for (const [key, id] of headlines) {
        const [rx, ry] = key.split(",").map(Number);
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
            if (!dx && !dy) continue;
            const other = headlines.get((rx + dx) + "," + (ry + dy));
            if (!other) continue;
            pairs++;
            if (other === id) shared++;
        }
    }
    assert.ok(pairs >= 150, "the block has enough touching land region pairs to judge repeat, got " + pairs);
    assert.ok(shared <= Math.max(2, Math.round(pairs * 0.03)), "touching regions rarely share a headline, got " + shared + " of " + pairs + " pairs");
    assert.ok(new Set(headlines.values()).size >= 12, "the block shows a varied run of region headlines, got " + new Set(headlines.values()).size);
    const swept = ["3,2", "3,1", "4,2", "4,1", "2,2", "2,3", "3,3", "1,3", "4,3", "2,1", "1,2"];
    const labels = swept.map(key => headlines.get(key)).filter(Boolean);
    assert.ok(new Set(labels).size >= 8, "the swept land regions show a varied run of headlines, got " + new Set(labels).size + ": " + labels.join(", "));
});

test("marker summary keeps sites drawn in the overview, landscape and close zoom bands", async () => {
    await setupInland204();
    const { state: live } = await import("../../js/core/state.js");
    const { worldContentMarkerSummary } = await import("../../js/presentation/rendering/world-content-render.js");
    const frontierMod = await import("../../js/world/frontier.js");
    frontierMod.resetFrontierState({ mode: "endless" });
    frontierMod.ensureFrontierState();
    live.exploration = {
        sites: {
            "3,2|wonder:3,2:0": { key: "3,2|wonder:3,2:0", kind: "wonder", typeId: "great-waterfall", name: "Great Waterfall of DawnWatch", x: 200, y: 156, known: true, resolved: true },
            "3,2|trace:3,2:2": { key: "3,2|trace:3,2:2", kind: "trace", typeId: "pilgrimage-site", name: "Pilgrimage Site", x: 204, y: 161, known: true, resolved: false },
            "3,2|settlement:3,2:1": { key: "3,2|settlement:3,2:1", kind: "settlement", typeId: "fishing-village", name: "Gormmere", x: 207, y: 165, known: true, resolved: false }
        },
        regions: { "3,2": { observed: true, explored: 400 } }
    };
    const canvas = { width: 840, height: 1260, clientWidth: 600 };
    const camFor = zoom => ({ x: 190 * 48 * zoom, y: 145 * 48 * zoom });
    live.mapPanning = false;
    for (const [zoom, band, cellPx] of [[0.1764, "overview", 8.47], [0.294, "landscape", 14.11], [0.95, "close", 45.6]]) {
        const summary = worldContentMarkerSummary(zoom, camFor(zoom), canvas);
        assert.equal(summary.band, band, "zoom " + zoom + " lands in the " + band + " band");
        assert.ok(Math.abs(summary.cellPx - cellPx) < 0.1, "cellPx at zoom " + zoom);
        assert.equal(summary.drawn, 3, band + " zoom draws all three known sites: " + JSON.stringify(summary.kinds));
        assert.deepEqual(summary.kinds, { wonder: 1, trace: 1, settlement: 1 });
        assert.equal(summary.resolved, 1);
        assert.equal(summary.labels.length, 3, band + " zoom labels the nearest markers: " + JSON.stringify(summary.labels));
        assert.ok(summary.labels.includes("Great Waterfall of DawnWatch"));
    }
    // While the player pans, markers stay and labels step aside.
    live.mapPanning = true;
    const panning = worldContentMarkerSummary(0.1764, camFor(0.1764), canvas);
    assert.equal(panning.drawn, 3);
    assert.equal(panning.labels.length, 0);
    live.mapPanning = false;
    // A site whose region is still unknown draws nothing.
    live.exploration.sites["9,9|wonder:9,9:0"] = { key: "9,9|wonder:9,9:0", kind: "wonder", typeId: "stone-arch", name: "Hidden Arch", x: 586, y: 590, known: true, resolved: false };
    const gated = worldContentMarkerSummary(0.1764, { x: 560 * 8.47, y: 560 * 8.47 }, canvas);
    assert.equal(gated.drawn, 0, "unknown ground never draws a marker");
});

test("one marker layout feeds the painter and the summary, counts only on-screen uncovered markers and keeps labels inside the canvas and clear of overlay plates", async () => {
    await setupInland204();
    const { state: live } = await import("../../js/core/state.js");
    const { worldContentMarkerLayout } = await import("../../js/presentation/rendering/world-content-render.js");
    const frontierMod = await import("../../js/world/frontier.js");
    frontierMod.resetFrontierState({ mode: "endless" });
    frontierMod.ensureFrontierState();
    live.exploration = {
        sites: {
            "3,2|wonder:3,2:0": { key: "3,2|wonder:3,2:0", kind: "wonder", typeId: "great-waterfall", name: "Great Waterfall of DawnWatch", x: 200, y: 156, known: true, resolved: true },
            "3,2|trace:3,2:2": { key: "3,2|trace:3,2:2", kind: "trace", typeId: "pilgrimage-site", name: "Pilgrimage Site", x: 204, y: 161, known: true, resolved: false },
            "3,2|settlement:3,2:1": { key: "3,2|settlement:3,2:1", kind: "settlement", typeId: "fishing-village", name: "Gormmere", x: 207, y: 165, known: true, resolved: false },
            "3,2|trace:3,2:5": { key: "3,2|trace:3,2:5", kind: "trace", typeId: "old-monastery", name: "Old Monastery", x: 208, y: 146, known: true, resolved: false }
        },
        regions: { "3,2": { observed: true, explored: 400 }, "4,2": { observed: true, explored: 400 } }
    };
    const canvas = { width: 840, height: 1260, clientWidth: 600 };
    const zoom = 0.1764;
    const cellPx = 48 * zoom;
    const cam = { x: 190 * cellPx, y: 145 * cellPx };
    const measure = text => text.length * 6;
    const at = (x, y) => ({ x: (x + 0.5) * cellPx - cam.x, y: (y + 0.5) * cellPx - cam.y });
    const inside = (box, w, h) => box.l >= 0 && box.t >= 0 && box.r <= w && box.b <= h;
    const clearOf = (box, rect) => box.r <= rect.l || box.l >= rect.r || box.b <= rect.t || box.t >= rect.b;

    const plain = worldContentMarkerLayout(zoom, cam, canvas, { overlays: [], measure, panning: false });
    assert.equal(plain.rows.length, 4, "all four known sites in view are collected");
    assert.equal(plain.rows.filter(row => row.visible).length, 4, "all four markers are on screen and uncovered without overlays");
    assert.equal(plain.labels.length, 4, "four labels fit the overview limit");
    for (const entry of plain.labels) assert.ok(inside(entry.box, canvas.width, canvas.height), "label plate inside the canvas: " + JSON.stringify(entry.box));

    // An overlay plate over the nearest marker hides it from the count, and
    // its label steps aside for the other markers.
    const near = at(200, 156);
    const overlay = { l: near.x - 14, t: near.y - 14, r: near.x + 64, b: near.y + 16 };
    const covered = worldContentMarkerLayout(zoom, cam, canvas, { overlays: [overlay], measure, panning: false });
    const hidden = covered.rows.find(row => row.key === "3,2|wonder:3,2:0");
    assert.equal(hidden.onScreen, true);
    assert.equal(hidden.covered, true);
    assert.equal(hidden.visible, false, "a marker under an overlay plate is not counted as visible");
    assert.equal(hidden.label, null);
    assert.equal(covered.rows.filter(row => row.visible).length, 3);
    assert.equal(covered.labels.length, 3);
    assert.ok(!covered.labels.some(entry => entry.key === hidden.key), "a covered marker is not labelled");
    assert.ok(covered.labels.some(entry => entry.key === "3,2|trace:3,2:5"), "the remaining markers keep their labels");
    for (const entry of covered.labels) {
        assert.ok(inside(entry.box, canvas.width, canvas.height), "every label plate lies whole inside the canvas: " + JSON.stringify(entry.box));
        assert.ok(clearOf(entry.box, overlay), "every label plate stays clear of the overlay: " + JSON.stringify(entry.box));
    }

    // A label beside a marker near the right edge flips to the left and stays
    // inside the canvas instead of being clamped over its own marker or clipped.
    const baseSites = live.exploration.sites;
    live.exploration.sites = { "4,2|settlement:4,2:7": { key: "4,2|settlement:4,2:7", kind: "settlement", typeId: "harbor-city", name: "Abandoned Harbor", x: 284, y: 146, known: true, resolved: false } };
    const edge = worldContentMarkerLayout(zoom, cam, canvas, { overlays: [], measure, panning: false });
    const edgeRow = edge.rows.find(row => row.key === "4,2|settlement:4,2:7");
    assert.equal(edgeRow.onScreen, true);
    assert.ok(edgeRow.label, "the edge marker keeps a label");
    const edgePlate = edge.labels.find(entry => entry.key === edgeRow.key);
    assert.ok(inside(edgePlate.box, canvas.width, canvas.height), "the edge label stays inside the canvas: " + JSON.stringify(edgePlate.box));
    assert.ok(edgePlate.box.r <= edgeRow.px - edgeRow.radius + 1, "the edge label sits left of its marker, not over it: " + JSON.stringify({ box: edgePlate.box, px: edgeRow.px, r: edgeRow.radius }));

    // A site just above the canvas edge is collected by the two-tile margin
    // but is not on screen, so it is never counted or labelled.
    live.exploration.sites = { ...baseSites, "3,2|trace:3,2:9": { key: "3,2|trace:3,2:9", kind: "trace", typeId: "monastery", name: "Edge Monastery", x: 200, y: 143, known: true, resolved: false } };
    const off = worldContentMarkerLayout(zoom, cam, canvas, { overlays: [], measure, panning: false });
    const offRow = off.rows.find(row => row.key === "3,2|trace:3,2:9");
    assert.ok(offRow, "off-screen site collected: " + JSON.stringify(off.rows.map(row => [row.key, row.sx, row.sy, row.tier, row.onScreen])) + " canvas " + JSON.stringify({ w: canvas.width, h: canvas.height, zoom }));
    assert.equal(offRow.onScreen, false, "a marker outside the canvas is off screen");
    assert.equal(offRow.visible, false);
    assert.equal(offRow.label, null);
    assert.ok(!off.labels.some(entry => entry.key === offRow.key), "an off-screen marker is not labelled");

    // While panning, markers stay and labels step aside.
    const panning = worldContentMarkerLayout(zoom, cam, canvas, { overlays: [], measure, panning: true });
    assert.equal(panning.rows.length, off.rows.length);
    assert.equal(panning.labels.length, 0);
});
