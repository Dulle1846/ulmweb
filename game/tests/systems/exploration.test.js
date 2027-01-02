import test from "node:test";
import assert from "node:assert/strict";
import { resetState, state } from "../../js/core/state.js";
import { createFrontierState, revealFrontierArea, frontierExploredAt, setFrontierExploredAt } from "../../js/world/frontier.js";
import { clearWorldContentCache, generateWorldRegionContent } from "../../js/world/world-content.js";
import {
    createExplorationState, ensureExploration, resetExplorationState, syncExplorationFromFrontier,
    explorationFogTierAt, regionKnowledgeTier, regionStatusLabel, currentViewRegionKeys,
    appointCartographer, appointScout, dispatchChartExpedition, dispatchScoutExpedition, orderRegionWatch,
    dispatchExpedition, expeditionTravelDays, updateExploration, updateExplorationAnnual,
    studyWonder, exploreHumanTrace, contactSettlement, resolveExplorationSite,
    getExplorationSnapshot, normalizeExplorationState, serializeExplorationState,
    restoreExplorationState, validateExplorationSnapshot, isTileExplored,
    EXPLORATION_PROGRESS_TARGET, REGION_TOTAL_TILES, EXPLORED_FULL_THRESHOLD
} from "../../js/systems/exploration.js";

function setupRealm() {
    resetState();
    clearWorldContentCache();
    state.worldSeed = 20261223;
    state.worldOptions = { ...state.worldOptions, climate: "temperate", shape: "continent" };
    state.seaLevel = 0.33;
    state.worldW = 160;
    state.worldH = 160;
    state.hasStarted = true;
    state.year = 3;
    state.tick = 100;
    state.resources = { wood: 300, stone: 200, gold: 500, food: 500 };
    state.pendingPresentationEffects = [];
    state.eventLog = [];
    state.frontier = createFrontierState({ mode: "endless", enabled: true });
}

function regionContents(regionKey) {
    const [rx, ry] = regionKey.split(",").map(Number);
    return generateWorldRegionContent(rx, ry);
}

test("frontier exploration feeds persistent region progress and knowledge tiers", () => {
    setupRealm();
    assert.ok(revealFrontierArea(224, 224, 14));
    const ex = syncExplorationFromFrontier({ budget: 3 });
    const region = ex.regions["3,3"];
    assert.ok(region, "region 3,3 (tiles 192..255) is recorded");
    assert.ok(region.explored > 0);
    assert.equal(region.total, REGION_TOTAL_TILES);
    assert.ok(ex.totals.exploredTiles >= ex.totals.frontierTiles);
    assert.equal(ex.totals.regionsSeen >= 1, true);
    assert.equal(isTileExplored(224, 224), true);
    assert.equal(explorationFogTierAt(224, 224, { visible: false }), "seen");
    assert.equal(explorationFogTierAt(224, 224, { visible: true }), "visible");
    assert.equal(explorationFogTierAt(-400, -400, { visible: false }), "unknown");
    assert.equal(frontierExploredAt(-400, -400), false);
    // The second sync without new ground is stable.
    const before = ex.totals.exploredTiles;
    syncExplorationFromFrontier({ budget: 0 });
    assert.equal(ensureExploration().totals.exploredTiles, before);
    // Site rosters appear once a region passes the survey threshold.
    assert.ok(Object.keys(ex.sites).length > 0, "survey reveals known sites");
    assert.ok(region.explored >= 512);
    assert.equal(region.sitesCharted, true);
    // A region with no explored tiles but a charted neighbour becomes far-known.
    const scout = dispatchScoutExpedition(9, 9);
    assert.equal(scout.ok, true);
    state.tick += scout.days;
    assert.equal(updateExploration().arrived, 1);
    const farNeighbours = ["9,8", "8,9", "10,9", "9,10"].map(key => ensureExploration().regions[key]).filter(Boolean);
    assert.ok(farNeighbours.length >= 3, "scouting reveals neighbouring regions as far-known");
    assert.ok(farNeighbours.every(region => region.farKnown === true));
    const far = farNeighbours.find(region => region.explored === 0) || farNeighbours[0];
    assert.equal(regionKnowledgeTier(far), far.explored === 0 ? "farKnown" : "seen");
    // Any unexplored tile of a far-known region reads farKnown under the fog.
    assert.equal(explorationFogTierAt(far.rx * 64 + 50, far.ry * 64 + 50, { visible: false }) === "farKnown" || isTileExplored(far.rx * 64 + 50, far.ry * 64 + 50), true);
    assert.equal(regionStatusLabel(region), region.explored >= EXPLORED_FULL_THRESHOLD ? "explored" : "partial");
});

test("the reload recount settles after one pass and keeps every total", () => {
    setupRealm();
    revealFrontierArea(224, 224, 14);
    const ex = syncExplorationFromFrontier({ budget: 0 });
    const settled = JSON.parse(JSON.stringify(serializeExplorationState()));
    const revision = Number(settled.revision);
    const totals = { ...ex.totals };
    // The restore path drops its sync marks so the chunk bitsets are recounted
    // once, and it drops the day memo of already checked ground, so one pass
    // may legitimately reveal a site. What it must never do is keep bumping, or
    // move a total the realm already counted.
    restoreExplorationState(normalizeExplorationState(JSON.parse(JSON.stringify(settled))));
    const recounted = syncExplorationFromFrontier({ budget: 0 });
    assert.ok(Number(recounted.revision) <= revision + 1, "one recount is not a second discovery");
    assert.equal(recounted.totals.exploredTiles, totals.exploredTiles);
    assert.equal(recounted.totals.frontierTiles, totals.frontierTiles);
    const afterRecount = Number(recounted.revision);
    syncExplorationFromFrontier({ budget: 0 });
    assert.equal(Number(ensureExploration().revision), afterRecount, "a second pass must not bump again");
    // Real new ground still moves it.
    revealFrontierArea(-140, -140, 10);
    syncExplorationFromFrontier({ budget: 0 });
    assert.ok(Number(ensureExploration().revision) > revision, "discovered ground still raises the revision");
});

test("legacy heartland tiles count toward totals and regions while survey progress follows the frontier", () => {
    setupRealm();
    state.explored = [];
    for (let x = 0; x < state.worldW; x++) {
        state.explored[x] = [];
        for (let y = 0; y < state.worldH; y++) state.explored[x][y] = x < 20 && y < 20;
    }
    state.exploredRevision = 5;
    const ex = syncExplorationFromFrontier({ budget: 0 });
    assert.equal(ex.totals.legacyTiles, 400);
    assert.equal(ex.totals.frontierTiles, 0);
    assert.equal(ex.totals.exploredTiles, 400);
    assert.equal(ex.regions["0,0"].explored, 400);
    assert.equal(getExplorationSnapshot().progressPercent, 0, "the home island alone must not fill the survey bar");
    assert.equal(isTileExplored(3, 3), true);
    assert.equal(isTileExplored(150, 150), false);
    state.explored[30][30] = true;
    state.exploredRevision = 6;
    syncExplorationFromFrontier({ budget: 0 });
    assert.equal(ensureExploration().totals.legacyTiles, 401);
    assert.equal(ensureExploration().regions["0,0"].explored, 401);
    revealFrontierArea(224, 224, 14);
    syncExplorationFromFrontier({ budget: 0 });
    assert.ok(getExplorationSnapshot().progressPercent > 0, "frontier ground moves the survey bar");
    const snap = getExplorationSnapshot();
    assert.equal(snap.surveyLandmarks, 0, "a few frontier tiles complete no survey landmark");
    assert.equal(snap.tilesToNextLandmark, snap.progressTarget - snap.totals.frontierTiles,
        "the panel can always name the next survey landmark, however far the sweep has gone");
});

test("save/restore keeps region knowledge, sites, staff, routes and remembers the ground", () => {
    setupRealm();
    revealFrontierArea(224, 224, 14);
    syncExplorationFromFrontier({ budget: 3 });
    assert.ok(appointCartographer().ok);
    assert.ok(dispatchChartExpedition(6, 6).ok);
    state.tick += 10;
    updateExploration();
    const snapshot = serializeExplorationState();
    validateExplorationSnapshot(JSON.parse(JSON.stringify(snapshot)));
    const exploredBefore = ensureExploration().totals.exploredTiles;
    const regionsBefore = Object.keys(ensureExploration().regions).length;
    const sitesBefore = Object.keys(ensureExploration().sites).length;
    // Simulate a fresh session that restores the same frontier chunks and the
    // saved exploration ledger. Render chunks were never part of this state.
    const frontier = state.frontier;
    resetExplorationState();
    state.frontier = frontier;
    restoreExplorationState(JSON.parse(JSON.stringify(snapshot)));
    assert.equal(ensureExploration().syncedFrontierRevision, -1, "restore forces one recount");
    const ex = syncExplorationFromFrontier({ budget: 3 });
    assert.equal(ex.totals.exploredTiles, exploredBefore, "explored tile total survives restore");
    assert.equal(Object.keys(ex.regions).length, regionsBefore, "regions survive restore");
    assert.equal(Object.keys(ex.sites).length, sitesBefore, "sites survive restore");
    assert.equal(ex.staff.cartographer, true);
    assert.equal(ex.expeditions.length, 0);
    assert.equal(explorationFogTierAt(224, 224, { visible: false }), "seen", "once seen stays clear");
    assert.equal(explorationFogTierAt(6 * 32 + 16, 6 * 32 + 16, { visible: false }) === "unknown", false, "charted region never returns to unknown");
    // An older save without the field starts empty and recounts safely.
    restoreExplorationState(undefined);
    assert.equal(ensureExploration().totals.exploredTiles, 0);
    syncExplorationFromFrontier({ budget: 1 });
    assert.equal(ensureExploration().totals.exploredTiles, exploredBefore);
});

test("malformed and oversized exploration saves are rejected before restore", () => {
    setupRealm();
    const clean = serializeExplorationState();
    assert.equal(validateExplorationSnapshot(clean), true);
    assert.throws(() => validateExplorationSnapshot({ ...clean, regions: { bad: { explored: 1 } } }), /invalid exploration region/);
    assert.throws(() => validateExplorationSnapshot({ ...clean, regions: { "1,1": { explored: 99999 } } }), /invalid exploration region/);
    assert.throws(() => validateExplorationSnapshot({ ...clean, sites: { x: { kind: "wonder", typeId: "great-waterfall", x: "nan", y: 1 } } }), /invalid exploration site/);
    assert.throws(() => validateExplorationSnapshot({ ...clean, expeditions: [{ kind: "sail", rx: 0, ry: 0, arriveTick: 1 }] }), /invalid exploration expedition/);
    assert.throws(() => validateExplorationSnapshot({ ...clean, staff: { cartographer: "yes", scout: false } }), /invalid exploration staff/);
    assert.throws(() => validateExplorationSnapshot({ ...clean, routes: { known: "x", unknown: [] } }), /invalid exploration route list/);
    assert.throws(() => validateExplorationSnapshot({ ...clean, records: { discoveries: new Array(49).fill({}) } }), /invalid exploration record list/);
    assert.throws(() => validateExplorationSnapshot([]), /not an object/);
    // Normalisation caps what a tampered snapshot can inject.
    const many = {};
    for (let i = 0; i < 600; i++) many[i + ",0"] = { explored: 10 };
    const normalized = normalizeExplorationState({ ...clean, regions: many });
    assert.ok(Object.keys(normalized.regions).length <= 512);
    assert.equal(normalized.syncedFrontierRevision, -1);
    assert.equal(normalizeExplorationState(null), null);
});

test("staff appointments cost gold and sharpen charting and scouting", () => {
    setupRealm();
    const before = { ...state.resources };
    const baseChart = expeditionTravelDays("chart", 7, 7);
    const baseScout = expeditionTravelDays("scout", 7, 7);
    assert.equal(appointCartographer().ok, true);
    assert.equal(state.resources.gold, before.gold - 20);
    assert.equal(appointCartographer().ok, false, "only one cartographer");
    assert.ok(expeditionTravelDays("chart", 7, 7) < baseChart, "cartographer shortens charting travel");
    assert.equal(appointScout().ok, true);
    assert.equal(state.resources.gold, before.gold - 32);
    assert.equal(state.resources.food, before.food - 8);
    assert.equal(appointScout().ok, false, "only one scout");
    assert.ok(expeditionTravelDays("scout", 7, 7) <= baseScout);
    state.resources.gold = 0;
    resetExplorationState();
    assert.deepEqual(appointCartographer(), { ok: false, reason: "not-enough-gold" });
    assert.deepEqual(appointScout(), { ok: false, reason: "not-enough-gold" });
});

test("charting, scouting and observation expeditions cost, travel, arrive and reveal ground once", () => {
    setupRealm();
    const goldBefore = state.resources.gold, foodBefore = state.resources.food;
    const chart = dispatchChartExpedition(6, 6);
    assert.equal(chart.ok, true);
    assert.equal(state.resources.gold, goldBefore - 18);
    assert.equal(state.resources.food, foodBefore - 10);
    assert.equal(ensureExploration().expeditions.length, 1);
    assert.equal(dispatchChartExpedition(6, 6).reason, "expedition-already-bound");
    // Not due yet: no ground is revealed while the party is travelling.
    const departTick = 100;
    state.tick = departTick + chart.days - 1;
    assert.equal(frontierExploredAt(6 * 64 + 32, 6 * 64 + 32), false);
    assert.equal(updateExploration().arrived, 0);
    state.tick = departTick + chart.days;
    assert.equal(updateExploration().arrived, 1);
    assert.equal(ensureExploration().expeditions.length, 0);
    assert.ok(isTileExplored(6 * 64 + 32, 6 * 64 + 32), "charting reveals the target region");
    const region = ensureExploration().regions["6,6"];
    assert.equal(region.charted, true);
    assert.equal(region.sitesCharted, true);
    const known = Object.values(ensureExploration().sites).filter(site => site.regionKey === "6,6" && site.known);
    assert.ok(known.length >= 2, "charting charts sites in the target region");
    assert.ok(ensureExploration().reports.some(report => report.kind === "expedition" && /returned/i.test(report.title)));
    assert.ok(ensureExploration().records.discoveries.length >= 0);

    // Scout patrol: reveals all sites and routes, sets the scouted tier.
    const scout = dispatchScoutExpedition(8, 7);
    assert.equal(scout.ok, true);
    state.tick += scout.days;
    assert.equal(updateExploration().arrived, 1);
    const scouted = ensureExploration().regions["8,7"];
    assert.equal(scouted.scouted, true);
    assert.equal(explorationFogTierAt(8 * 64 + 2, 7 * 64 + 2, { visible: false }), "scouted");
    assert.equal(regionKnowledgeTier(scouted), "scouted");
    const scoutContent = regionContents("8,7");
    const scoutedSites = Object.values(ensureExploration().sites).filter(site => site.regionKey === "8,7");
    assert.equal(scoutedSites.length, scoutContent.sites.length, "every site in a scouted region is known");
    assert.ok(scoutedSites.every(site => site.known));
    assert.equal(dispatchScoutExpedition(8, 7).reason === "region-already-scouted" || dispatchScoutExpedition(8, 7).reason === "expedition-already-bound", true);
    assert.ok(ensureExploration().routes.known.some(route => route.regionKey === "8,7"), "scouting charts a route");
    assert.ok(ensureExploration().records.kingdoms.length >= 1, "meeting a settlement records its kingdom/culture");

    // Observation watch: sets the observed tier on a fresh region.
    const observe = orderRegionWatch(7, 8);
    assert.equal(observe.ok, true);
    assert.ok(observe.days >= 1);
    state.tick += observe.days;
    assert.equal(updateExploration().arrived, 1);
    const observed = ensureExploration().regions["7,8"];
    assert.equal(observed.observed, true);
    assert.equal(regionKnowledgeTier(observed), "observed");
    assert.equal(explorationFogTierAt(7 * 64 + 1, 8 * 64 + 1, { visible: false }), "observed");
});

test("active expeditions are capped and dispatch refuses missing resources or unknown regions", () => {
    setupRealm();
    assert.equal(dispatchExpedition("sail", 6, 6).reason, "unknown-expedition-kind");
    assert.equal(dispatchExpedition("chart", NaN, 6).reason, "unknown-region");
    assert.equal(dispatchChartExpedition(6, 6).ok, true);
    assert.equal(dispatchChartExpedition(6, 7).ok, true);
    assert.equal(dispatchChartExpedition(6, 8).ok, true);
    assert.equal(dispatchChartExpedition(6, 9).ok, true);
    assert.equal(dispatchChartExpedition(6, 10).reason, "too-many-expeditions");
    state.resources.gold = 0;
    resetExplorationState();
    assert.equal(dispatchChartExpedition(6, 6).reason, "not-enough-gold");
    state.resources.gold = 50; state.resources.food = 0;
    assert.equal(dispatchScoutExpedition(6, 6).reason, "not-enough-food");
});

test("studying wonders, exploring traces and contacting settlements pay out once and unlock consequences", () => {
    setupRealm();
    state.tick = 100;
    // Pick a seeded region that holds all three site families.
    let targetKey = null;
    for (let ry = 6; ry <= 10 && !targetKey; ry++) {
        for (let rx = 6; rx <= 10 && !targetKey; rx++) {
            const content = generateWorldRegionContent(rx, ry);
            const kinds = new Set(content.sites.map(site => site.kind));
            if (kinds.has("wonder") && kinds.has("trace") && kinds.has("settlement")) targetKey = content.id;
        }
    }
    assert.ok(targetKey, "seed has a region with all three site families");
    const [trx, tryy] = targetKey.split(",").map(Number);
    const scout = dispatchScoutExpedition(trx, tryy);
    assert.equal(scout.ok, true);
    state.tick += scout.days;
    updateExploration();
    const ex = ensureExploration();
    const regionSites = Object.values(ex.sites).filter(site => site.regionKey === targetKey && site.known);
    const wonder = regionSites.find(site => site.kind === "wonder");
    const trace = regionSites.find(site => site.kind === "trace");
    const settlement = regionSites.find(site => site.kind === "settlement");
    assert.ok(wonder && trace && settlement, "scouted region exposes one site of each family");
    const content = regionContents(targetKey);
    const wonderEntry = content.sites.find(site => site.id === wonder.id);
    const traceEntry = content.sites.find(site => site.id === trace.id);
    const settlementEntry = content.sites.find(site => site.id === settlement.id);

    // Wonder
    const before = { ...state.resources };
    const studied = studyWonder(wonder.key);
    assert.equal(studied.ok, true);
    assert.equal(state.resources.gold, before.gold - 12 + (wonderEntry.reward.gold || 0));
    assert.equal(state.resources.food, before.food + (wonderEntry.reward.food || 0));
    assert.equal(state.resources.stone, before.stone + (wonderEntry.reward.stone || 0));
    assert.equal(state.resources.wood, before.wood + (wonderEntry.reward.wood || 0));
    assert.ok(ex.unlocks.some(unlock => unlock.id === wonderEntry.unlock.id), "wonder unlock is permanent");
    assert.equal(studyWonder(wonder.key).reason, "already-resolved", "a wonder resolves only once");
    assert.equal(studyWonder(trace.key).reason, "not-a-wonder");
    assert.ok(ex.reports.some(report => /Wonder Studied/.test(report.title)));
    assert.ok(ex.records.discoveries.some(record => record.name === wonder.name));

    // Trace
    const beforeTrace = { ...state.resources };
    const explored = exploreHumanTrace(trace.key);
    assert.equal(explored.ok, true);
    assert.equal(state.resources.gold, beforeTrace.gold - 6 + (traceEntry.reward.gold || 0));
    assert.equal(state.resources.food, beforeTrace.food - 8 + (traceEntry.reward.food || 0));
    assert.ok(ex.unlocks.some(unlock => unlock.id === traceEntry.unlock.id));
    assert.equal(exploreHumanTrace(trace.key).reason, "already-resolved");

    // Settlement
    const beforeSettlement = { ...state.resources };
    const contact = contactSettlement(settlement.key);
    assert.equal(contact.ok, true);
    assert.equal(state.resources.gold, beforeSettlement.gold - 10 + (settlementEntry.reward.gold || 0));
    assert.ok(ex.routes.known.some(route => route.regionKey === targetKey), "contact opens a known trade route");
    assert.ok(ex.records.kingdoms.some(record => /contacted/.test(record.label)), "contact records the culture and kingdom");
    assert.ok(ex.unlocks.some(unlock => unlock.id === "alliance-" + settlementEntry.typeId));
    assert.equal(contactSettlement(settlement.key).reason, "already-resolved");

    // Undiscovered or unknown sites cannot be resolved.
    assert.equal(resolveExplorationSite("nope").reason, "unknown-site");
    const hidden = Object.values(ex.sites).find(site => !site.known);
    if (hidden) assert.equal(resolveExplorationSite(hidden.key).reason, "site-not-yet-discovered");
    state.resources.gold = 0;
    resetExplorationState();
    assert.equal(studyWonder(wonder.key).reason, "unknown-site");
});

test("walking onto a hidden site's tile reveals it after the region roster is charted", () => {
    setupRealm();
    revealFrontierArea(224, 224, 14);
    const ex = syncExplorationFromFrontier({ budget: 3 });
    const region = ex.regions["3,3"];
    assert.equal(region.sitesCharted, true, "the survey charts the region once");
    const content = regionContents("3,3");
    assert.ok(content.sites.length >= 2, "region has a site roster");
    // On-ground sites are revealed together with the chart; a site off the
    // walked ground stays hidden until a player or party reaches its tile.
    const hidden = content.sites.find(site => !isTileExplored(site.x, site.y));
    assert.ok(hidden, "the region roster holds sites beyond the walked ground");
    const recordBefore = ex.sites["3,3|" + hidden.id] || null;
    assert.equal(recordBefore?.known ?? false, false, "an unwalked site stays hidden after charting");
    const knownCount = () => Object.values(ensureExploration().sites).filter(site => site.known).length;
    const knownBefore = knownCount();
    // A sync with no new ground must not reveal the hidden site.
    syncExplorationFromFrontier({ budget: 3 });
    assert.equal(knownCount(), knownBefore, "nothing new is revealed without new ground");
    assert.equal(ensureExploration().sites["3,3|" + hidden.id]?.known ?? false, false);
    // Walking onto the hidden site's tile reveals it on the next sync.
    revealFrontierArea(hidden.x, hidden.y, 2);
    const after = syncExplorationFromFrontier({ budget: 3 });
    const record = after.sites["3,3|" + hidden.id];
    assert.ok(record, "the site record exists once its ground is walked");
    assert.equal(record.known, true, "stepping on the hidden site reveals it");
    assert.equal(after.regions["3,3"].sitesCharted, true, "the region was already charted before the walk");
    assert.ok(after.reports.some(report => report.title === hidden.name), "the discovery writes a report");
    assert.match(JSON.stringify(state.eventLog), /DISCOVERED/, "the discovery is announced in the event log");
    assert.ok(knownCount() > knownBefore, "the known site count grows");
    if (hidden.kind === "settlement") {
        assert.ok(after.records.kingdoms.some(entry => entry.name === (content.kingdom || hidden.name)), "a ground-found settlement records its kingdom");
    }
    // Walking the same ground again never duplicates the report.
    const reportsAfter = after.reports.length;
    revealFrontierArea(hidden.x + 40, hidden.y + 40, 1);
    syncExplorationFromFrontier({ budget: 3 });
    const discoveryReports = ensureExploration().reports.filter(report => report.title === hidden.name);
    assert.equal(discoveryReports.length, 1, "a site is reported once");
    assert.ok(ensureExploration().reports.length >= reportsAfter);
    // A restored realm discovers a hidden site on already walked ground again.
    const snapshot = JSON.parse(JSON.stringify(serializeExplorationState()));
    snapshot.sites["3,3|" + hidden.id].known = false;
    snapshot.reports = snapshot.reports.filter(report => !(report.title === hidden.name && report.regionKey === "3,3"));
    const frontier = state.frontier;
    resetExplorationState();
    state.frontier = frontier;
    restoreExplorationState(snapshot);
    const restored = syncExplorationFromFrontier({ budget: 3 });
    assert.equal(restored.sites["3,3|" + hidden.id].known, true, "a restored ledger re-checks walked ground");
});

test("snapshot exposes bounded regions, targets, routes, reports, records and progress", () => {
    setupRealm();
    revealFrontierArea(224, 224, 14);
    syncExplorationFromFrontier({ budget: 3 });
    const chart = dispatchChartExpedition(6, 6);
    state.tick += chart.days + 2;
    updateExploration();
    const snapshot = getExplorationSnapshot();
    assert.equal(snapshot.worldContent.landscapes, 29);
    assert.equal(snapshot.worldContent.wonders, 16);
    assert.equal(snapshot.worldContent.traces, 20);
    assert.equal(snapshot.worldContent.settlements, 11);
    assert.equal(snapshot.legend.length, 6);
    assert.ok(snapshot.progressPercent >= 0 && snapshot.progressPercent <= 100);
    assert.equal(snapshot.progressTarget, EXPLORATION_PROGRESS_TARGET);
    assert.ok(snapshot.totals.exploredTiles >= 1);
    assert.ok(snapshot.regions.length >= 1 && snapshot.regions.length <= 16);
    for (const region of snapshot.regions) {
        assert.ok(region.id && region.name && typeof region.percent === "number");
        assert.ok(region.tier && region.tierLabel);
        assert.ok(region.sites.length <= 8);
        assert.ok(region.center.x > 0 && region.center.y > 0);
    }
    assert.ok(snapshot.nearby.length >= 1 && snapshot.nearby.length <= 6);
    for (const target of snapshot.nearby) {
        assert.ok(Number.isFinite(target.travelDays.chart) && target.travelDays.chart >= 1);
        assert.ok(Array.isArray(target.activeKinds));
    }
    assert.ok(snapshot.reports.length <= 8);
    assert.ok(snapshot.routes.known.length <= 8 && snapshot.routes.unknown.length <= 6);
    assert.ok(snapshot.records.discoveries.length <= 8 && snapshot.records.kingdoms.length <= 6);
    assert.ok(snapshot.unlocks.length <= 10);
    // The snapshot is seeded from the real world state and never throws.
    const empty = (() => { resetState(); return getExplorationSnapshot(); })();
    assert.equal(empty.regions.length, 0);
    assert.equal(empty.expeditions.length, 0);
    assert.equal(empty.progressPercent, 0);
    assert.ok(empty.nearby.length >= 1, "unexplored realms still get nearby targets");
});

test("annual exploration pass pays bounded fees and trade and charts pending regions", () => {
    setupRealm();
    // Mark a large explored region so the survey would chart it on the next pass.
    for (let x = 7 * 64 + 4; x < 7 * 64 + 30; x++) {
        for (let y = 7 * 64 + 4; y < 7 * 64 + 30; y++) setFrontierExploredAt(x, y, true);
    }
    const synced = syncExplorationFromFrontier({ budget: 0 });
    assert.equal(synced.regions["7,7"].sitesCharted, false, "budget 0 charts no region");
    assert.equal(syncExplorationFromFrontier({ budget: 1 }).regions["7,7"].sitesCharted, true, "budget 1 charts one region");
    // Scouting opens a route; studying a wonder adds a scholar fee; both pay annually.
    const scout = dispatchScoutExpedition(7, 7);
    state.tick += scout.days;
    updateExploration();
    const ex = ensureExploration();
    const regionSites = Object.values(ex.sites).filter(site => site.regionKey === "7,7" && site.known);
    const wonder = regionSites.find(site => site.kind === "wonder");
    if (wonder) studyWonder(wonder.key);
    const goldBefore = state.resources.gold, foodBefore = state.resources.food;
    const annual = updateExplorationAnnual();
    assert.equal(annual.ok, true);
    assert.equal(annual.gold, Math.min(12, ex.totals.wondersStudied));
    assert.equal(annual.food, Math.min(10, ex.totals.routesKnown));
    assert.equal(state.resources.gold, goldBefore + annual.gold);
    assert.equal(state.resources.food, foodBefore + annual.food);
    assert.ok(annual.gold <= 12 && annual.food <= 10, "annual rewards are bounded");
    // No start, no work.
    state.hasStarted = false;
    assert.deepEqual(updateExploration(), { ok: false, arrived: 0 });
    assert.deepEqual(updateExplorationAnnual(), { ok: false, gold: 0, food: 0 });
});

test("exploration detects the live viewport region and tier helpers are total", () => {
    setupRealm();
    state.canvas = { width: 600, height: 900 };
    state.zoom = 1;
    state.camera = { x: 224 * 48 - 300, y: 224 * 48 - 450 };
    const keys = currentViewRegionKeys();
    assert.equal(keys.has("3,3"), true);
    assert.equal(currentViewRegionKeys().has("-300,-300"), false);
    assert.equal(regionKnowledgeTier(null), "unknown");
    assert.equal(regionStatusLabel(null), "unknown");
    assert.equal(explorationFogTierAt(9999, 9999, { visible: false }), "unknown");
    state.canvas = null;
    assert.equal(currentViewRegionKeys().size, 0);
    assert.equal(createExplorationState().version, 1);
});
