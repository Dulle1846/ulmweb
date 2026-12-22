// Player-perspective proof that a fresh population-0 frontier chunk can found
// and finish a real site through the visible paid Crown Zug.
//
// A custom inland high-water realm is founded through the start screen so
// chunk `6,1` is a dry, explored frontier chunk with recorded population 0.
// The player pans to that chunk, places a tent through the normal build UI
// (which creates no unit), pauses at SITE PREPARATION, opens WORLD and clicks
// the visible CROWN ZUG button on the province card, then lets playback finish
// construction. The proof asserts the paid cost, the new `paid-zug` resident,
// migration/history rows and that the site reaches stage 3 with that resident
// as its real builder.
//
// Run from game/:
//   node tests/browser/frontier-zug-proof.mjs
// Against a deployed host:
//   ZUG_BASE_URL=https://kings-and-cards.pages.dev ZUG_OUT=frontier-player-proof/live-canonical-xxxxxxxx node tests/browser/frontier-zug-proof.mjs
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { extname, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { browserLaunchOptions, checkBrowser, printBrowserHelp } from "./browser-preflight.mjs";

const ROOT = resolve(fileURLToPath(new URL("../..", import.meta.url)));
const EXTERNAL_SITE = process.env.ZUG_BASE_URL ? String(process.env.ZUG_BASE_URL).replace(/\/+$/, "") : "";
const EXTERNAL_BASE = EXTERNAL_SITE ? new URL(EXTERNAL_SITE).origin : "";
const OUT = resolve(ROOT, "..", "artifacts", process.env.ZUG_OUT || "frontier-zug-proof/local");
const VIEWPORT = { width: 600, height: 900 };
const DPR = 2;
const CPU_THROTTLE = Number(process.env.ZUG_CPU_THROTTLE || 1);
const SOFTWARE_CANVAS = process.env.ZUG_SOFTWARE_CANVAS !== "0";
const SEED = 2;
const TARGET_CX = 6, TARGET_CY = 1, TARGET_X = 194, TARGET_Y = 48;
const MATERIALIZE_X = 208, MATERIALIZE_Y = 48;
// Inland frontier, high water: chunk 6,1 is a natural land-ratio-0 frontier
// chunk with recorded population 0, dry buildable tiles on its western edge
// and a real overland route from the legacy stocked warehouse. It lies east
// of the legacy border and far from legacy villagers.
const WORLD = { shape: "inland", landmass: 50, water: 70, rivers: 50, lakes: 50, coastline: 50 };

const mime = {
    ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8",
    ".json": "application/json", ".png": "image/png", ".jpg": "image/jpeg", ".webp": "image/webp",
    ".svg": "image/svg+xml", ".woff2": "font/woff2", ".mp3": "audio/mpeg", ".wav": "audio/wav"
};
function serveGame() {
    return createServer(async (request, response) => {
        try {
            const pathname = decodeURIComponent(new URL(request.url || "/", "http://127.0.0.1").pathname);
            const relative = pathname === "/" ? "index.html" : pathname.slice(1);
            const file = resolve(ROOT, relative);
            if (file !== ROOT && !file.startsWith(ROOT + sep)) {
                response.writeHead(403).end("Forbidden");
                return;
            }
            const data = await readFile(file);
            response.writeHead(200, { "content-type": mime[extname(file)] || "application/octet-stream", "cache-control": "no-store" });
            response.end(data);
        } catch {
            response.writeHead(404, { "content-type": "text/plain" }).end("Not found");
        }
    });
}

const probe = await checkBrowser();
if (!probe.ok) {
    printBrowserHelp(probe.error);
    process.exit(1);
}
const server = EXTERNAL_SITE ? null : serveGame();
if (server) await new Promise(done => server.listen(0, "127.0.0.1", done));
const baseUrl = EXTERNAL_SITE || "http://127.0.0.1:" + server.address().port;
const hostOrigin = EXTERNAL_BASE || baseUrl;
let COMMIT = process.env.ZUG_COMMIT || "";
let LIVE_VERSION = process.env.ZUG_VERSION || "";
if (!COMMIT || !LIVE_VERSION) {
    try {
        const version = await fetch(baseUrl + "/version.json").then(response => response.json());
        COMMIT = COMMIT || String(version.commit || "");
        LIVE_VERSION = LIVE_VERSION || String(version.version || "");
    } catch { /* local source server has no version.json */ }
}
COMMIT = COMMIT || "local-worktree";
await mkdir(OUT, { recursive: true });

const browser = await chromium.launch({
    ...browserLaunchOptions(),
    args: [
        ...browserLaunchOptions().args,
        "--memory-pressure-off", "--browser-test",
        ...(SOFTWARE_CANVAS ? ["--disable-accelerated-2d-canvas", "--disable-gpu-compositing"] : [])
    ]
});
const context = await browser.newContext({ viewport: VIEWPORT, deviceScaleFactor: DPR, isMobile: true, hasTouch: true, reducedMotion: "reduce" });
const page = await context.newPage();
const cdp = await context.newCDPSession(page);
await cdp.send("Performance.enable");
if (CPU_THROTTLE > 1) await cdp.send("Emulation.setCPUThrottlingRate", { rate: CPU_THROTTLE });
await page.addInitScript(() => {
    try {
        localStorage.setItem("kings-and-cards:settings:v1", JSON.stringify({ renderScale: 0.7, frameLimit: 60, forestPerformance: true, forestMapView: "symbolic" }));
    } catch { /* storage is optional */ }
});
const errors = [], consoleErrors = [];
page.on("pageerror", error => errors.push("pageerror: " + error.message));
page.on("console", message => { if (message.type() === "error") consoleErrors.push(message.text()); });

const wait = ms => page.waitForTimeout(ms);
const click = async (locator, label) => {
    await locator.waitFor({ state: "visible", timeout: 20000 });
    await locator.click({ timeout: 20000 });
    await wait(160);
    if (label) console.log("clicked", label);
};
const dismissModals = async (rounds = 8) => {
    for (let g = 0; g < rounds; g++) {
        let changed = false;
        if (await page.locator("#big-message-close").isVisible().catch(() => false)) {
            await page.locator("#big-message-close").click({ timeout: 4000 }).catch(() => {});
            await wait(100);
            changed = true;
        }
        if (await page.locator("#realm-event-modal").isVisible().catch(() => false)) {
            const choice = page.locator("#realm-event-choices .event-choice:visible").first();
            if (await choice.count()) {
                await choice.click({ timeout: 4000 }).catch(() => {});
                await wait(140);
                changed = true;
            }
            if (await page.locator("#realm-event-modal").isVisible().catch(() => false)) {
                await page.locator("#realm-event-dismiss").click({ timeout: 4000 }).catch(() => {});
                await wait(140);
                changed = true;
            }
        }
        if (!changed) break;
    }
};
const readState = async () => page.evaluate(async () => {
    const [{ state }, { chunkBaseline }] = await Promise.all([
        import("./js/core/state.js"), import("./js/systems/regional-simulation.js")
    ]);
    const key = "6,1";
    const rec = state.regional?.chunks?.[key] || null;
    const materialized = rec?.materialized || null;
    const villagers = state.entities.filter(entity => !entity.dead && entity.type === 20).map(entity => ({
        id: entity.id, x: entity.x, y: entity.y, job: entity.job || null,
        workplace: entity.workplace?.id || (typeof entity.workplace === "string" ? entity.workplace : null),
        materializedRole: entity.materializedRole || null, materializedChunk: entity.materializedChunk || null,
        civicOrigin: entity.civicOrigin || null
    }));
    const provinces = (state.worldMap?.frontierProvinces || []).map(row => ({
        id: row.id, name: row.name, powerCenter: row.powerCenter || null,
        history: (row.history || []).slice(-4), materializedChunk: row.materializedChunk || null
    }));
    const tent = state.entities.find(entity => entity.type === 60) || null;
    return {
        year: state.year, dayOfYear: state.dayOfYear, paused: state.isPaused, speed: state.gameSpeed,
        zoom: state.zoom, camera: { ...state.camera }, gold: state.resources?.gold, food: state.resources?.food,
        worldSeed: state.worldSeed, worldOptions: state.worldOptions,
        startScreenHidden: document.querySelector("#start-screen")?.classList.contains("hidden") || false,
        baseline: chunkBaseline(6, 1),
        chunk: rec ? {
            population: rec.population, migrated: rec.migrated || 0,
            materialized: materialized ? {
                liveResidents: materialized.liveResidents, residentRoster: materialized.residentRoster,
                residentNextIndex: materialized.residentNextIndex, population: materialized.population,
                liveBuildings: materialized.liveBuildings, buildings: (materialized.buildings || []).length,
                appliedYear: materialized.appliedYear
            } : null
        } : null,
        materializedKeys: Object.values(state.regional?.chunks || {}).filter(record => record?.materialized).map(record => record.cx + "," + record.cy),
        migrations: (state.regional?.migrations || []).slice(0, 6),
        history: (state.worldMap?.history || []).slice(0, 8),
        provinces,
        entities: state.entities.filter(entity => !entity.dead).map(entity => ({
            id: entity.id, type: entity.type, x: entity.x, y: entity.y,
            construction: entity.construction ? {
                stage: entity.construction.stage, reason: entity.construction.reason || null,
                progress: entity.construction.progress, delivered: { ...(entity.construction.delivered || {}) },
                completedTick: entity.construction.completedTick || null
            } : null
        })),
        villagers,
        tent: tent ? {
            id: tent.id, x: tent.x, y: tent.y,
            construction: tent.construction ? {
                stage: tent.construction.stage, reason: tent.construction.reason || null,
                progress: tent.construction.progress, delivered: { ...(tent.construction.delivered || {}) },
                completedTick: tent.construction.completedTick || null
            } : null
        } : null
    };
});

async function centerCameraOnTile(tx, ty, tolerance = 1.1, maxRounds = 14) {
    for (let round = 0; round < maxRounds; round++) {
        const info = await page.evaluate(async ({ tx, ty }) => {
            const { state } = await import("./js/core/state.js");
            const canvas = document.querySelector("#canvas");
            const rect = canvas.getBoundingClientRect();
            const cell = 48 * Math.max(0.001, Number(state.zoom) || 1);
            const scale = Number(state.renderScale) || 1;
            const desiredX = (tx + 0.5) * cell - rect.width / 2;
            const desiredY = (ty + 0.5) * cell - rect.height / 2;
            const dx = (Number(state.camera.x) - desiredX) / scale;
            const dy = (Number(state.camera.y) - desiredY) / scale;
            const cx = Math.floor((state.camera.x + rect.width / 2) / cell);
            const cy = Math.floor((state.camera.y + rect.height / 2) / cell);
            let start = null;
            for (let gy = 0.5; gy < 1 && !start; gy += 0.12) for (let gx = 0.5; gx < 1 && !start; gx += 0.12) {
                const px = Math.round(rect.left + rect.width * gx), py = Math.round(rect.top + rect.height * gy);
                if (document.elementFromPoint(px, py)?.id === "canvas") start = { x: px, y: py };
            }
            return { dx, dy, centerX: cx, centerY: cy, start };
        }, { tx, ty });
        if (Math.abs(info.centerX - tx) <= tolerance && Math.abs(info.centerY - ty) <= tolerance) return true;
        if (!info.start) break;
        const stepX = Math.max(-210, Math.min(210, info.dx));
        const stepY = Math.max(-260, Math.min(260, info.dy));
        if (Math.abs(stepX) < 1 && Math.abs(stepY) < 1) return true;
        const endX = Math.max(8, Math.min(VIEWPORT.width - 8, info.start.x + stepX));
        const endY = Math.max(8, Math.min(VIEWPORT.height - 8, info.start.y + stepY));
        await page.mouse.move(info.start.x, info.start.y);
        await page.mouse.down();
        await page.mouse.move(endX, endY, { steps: 10 });
        await page.mouse.up();
        await wait(280);
    }
    return false;
}
async function tileScreen(tx, ty) {
    return page.evaluate(async ({ tx, ty }) => {
        const { state } = await import("./js/core/state.js");
        const rect = document.querySelector("#canvas").getBoundingClientRect();
        const cell = 48 * Math.max(0.001, Number(state.zoom) || 1);
        return {
            sx: Math.round((tx + 0.5) * cell - state.camera.x + rect.left),
            sy: Math.round((ty + 0.5) * cell - state.camera.y + rect.top)
        };
    }, { tx, ty });
}
async function setRange(id, value) {
    await page.locator(id).evaluate((element, next) => {
        element.value = String(next);
        element.dispatchEvent(new Event("input", { bubbles: true }));
        element.dispatchEvent(new Event("change", { bubbles: true }));
    }, value);
}
async function openWorldPanel() {
    await dismissModals(4);
    const hidden = await page.locator("#command-modal").evaluate(element => element.classList.contains("hidden")).catch(() => true);
    if (hidden) await click(page.locator("#command-open-btn"), "open management");
    const tabSelect = page.locator("#command-tab-select");
    if (await tabSelect.isVisible().catch(() => false)) {
        await tabSelect.selectOption("worldmap");
        await wait(160);
    } else {
        await click(page.locator('[data-command-tab="worldmap"]'), "world tab");
    }
    for (let i = 0; i < 24 && !(await page.locator("[data-frontier-province]").count()); i++) await wait(250);
    await page.locator("[data-frontier-province]").first().waitFor({ state: "visible", timeout: 20000 });
    await wait(300);
}
async function closePanel() {
    await dismissModals(2);
    if (!(await page.locator("#command-modal").evaluate(element => element.classList.contains("hidden")).catch(() => true))) {
        await click(page.locator("#command-close"), "close panel");
    }
}

const evidence = {};
try {
    await page.goto(baseUrl + "/", { waitUntil: "domcontentloaded", timeout: 90000 });
    await page.waitForFunction(() => {
        const status = document.querySelector("#world-preview-status")?.textContent || "";
        return Boolean(document.querySelector("#start-custom-game-btn")) && status.length > 0 && /SEED|UNAVAILABLE|MS/.test(status);
    }, null, { timeout: 90000 });
    await wait(500);
    await page.locator("#world-seed-input").fill(String(SEED));
    await page.locator("#player-name-input").fill("Zug Tester");
    await page.locator("#world-shape").selectOption(WORLD.shape);
    await setRange("#world-landmass", WORLD.landmass);
    await setRange("#world-water", WORLD.water);
    await setRange("#world-rivers", WORLD.rivers);
    await setRange("#world-lakes", WORLD.lakes);
    await setRange("#world-coastline", WORLD.coastline);
    await wait(900);
    await click(page.locator("#start-custom-game-btn"), "found custom realm");
    let started = false;
    for (let i = 0; i < 240; i++) {
        const snap = await page.evaluate(async () => {
            const { state } = await import("./js/core/state.js");
            return { started: state.hasStarted, hidden: document.querySelector("#start-screen")?.classList.contains("hidden") || false };
        }).catch(() => ({}));
        if (snap.started || snap.hidden) { started = true; break; }
        await wait(250);
    }
    assert.ok(started, "custom realm did not start");
    await wait(1500);
    await dismissModals(6);
    let state = await readState();
    assert.equal(state.worldSeed, SEED, "start screen seed was not applied");
    assert.equal(state.worldOptions.shape, WORLD.shape, "start screen shape was not applied");
    assert.equal(Number(state.worldOptions.landmass), WORLD.landmass, "start screen landmass slider was not applied");
    assert.equal(Number(state.worldOptions.water), WORLD.water, "start screen water slider was not applied");
    assert.equal(Number(state.worldOptions.rivers), WORLD.rivers, "start screen rivers slider was not applied");
    assert.equal(Number(state.worldOptions.lakes), WORLD.lakes, "start screen lakes slider was not applied");
    assert.equal(Number(state.worldOptions.coastline), WORLD.coastline, "start screen coastline slider was not applied");
    evidence.start = { seed: state.worldSeed, worldOptions: state.worldOptions };

    // Zoom slightly out, then pan like a player at a moderate zoom along the
    // row midway between the two northern frontier chunk-centre rows. The small
    // viewport never shows a populated neighbour's centre, so only the target
    // population-0 chunk materialises and no neighbour lends free builders.
    await dismissModals(4);
    await page.mouse.move(VIEWPORT.width / 2, VIEWPORT.height / 2);
    for (let i = 0; i < 20; i++) {
        const zoom = await page.evaluate(async () => (await import("./js/core/state.js")).state.zoom);
        if (zoom <= 0.86) break;
        await page.mouse.wheel(0, 300);
        await wait(140);
    }
    let zoomed = await page.evaluate(async () => (await import("./js/core/state.js")).state.zoom);
    console.log("zoomForApproach", zoomed);
    assert.ok(zoomed <= 0.9 && zoomed >= 0.6, "map zoom is not in the moderate approach band: " + zoomed);
    const goTo = async (tx, ty, tolerance, label) => {
        let ok = false;
        for (let attempt = 0; attempt < 8 && !ok; attempt++) ok = await centerCameraOnTile(tx, ty, tolerance, 14);
        const now = await page.evaluate(async () => {
            const { state } = await import("./js/core/state.js");
            const canvas = document.querySelector("#canvas");
            const cell = 48 * Math.max(0.001, Number(state.zoom) || 1);
            return { x: Math.floor((state.camera.x + canvas.width / 2) / cell), y: Math.floor((state.camera.y + canvas.height / 2) / cell) };
        });
        console.log("goTo", JSON.stringify({ label, tx, ty, ok, now }));
        return ok;
    };
    assert.ok(await goTo(80, 32, 1, "north inside legacy"), "player pan did not reach the northern legacy row");
    assert.ok(await goTo(200, 32, 1, "east between frontier chunk rows"), "player pan did not reach the far frontier row");
    assert.ok(await goTo(MATERIALIZE_X, MATERIALIZE_Y, 1, "target chunk centre"), "player pan did not reach the far population-0 chunk");
    await wait(2500);
    await dismissModals(4);
    let recordReady = false;
    for (let i = 0; i < 40; i++) {
        state = await readState();
        if (state.chunk?.materialized) { recordReady = true; break; }
        await wait(500);
    }
    assert.ok(recordReady, "far population-0 chunk did not materialise when explored");
    assert.equal(state.baseline.population, 0, "fixture chunk is not a natural population-0 chunk");
    assert.equal(state.baseline.landRatio, 0, "fixture chunk lacks the baseline land ratio that forces zero recorded population");
    assert.equal(state.chunk.population, 0, "population-0 chunk recorded population is not zero");
    assert.equal(state.chunk.materialized.liveResidents, 0, "population-0 chunk must start with no live residents");
    assert.equal(state.chunk.materialized.residentRoster, true, "zero-population roster should be complete");
    assert.equal(state.villagers.filter(row => row.materializedChunk === "6,1").length, 0);
    evidence.materialised = {
        key: "6,1", baselinePopulation: state.baseline.population, baselineLandRatio: state.baseline.landRatio,
        recordedPopulation: state.chunk.population, liveResidents: state.chunk.materialized.liveResidents,
        residentRoster: state.chunk.materialized.residentRoster, buildings: state.chunk.materialized.buildings,
        materializedKeys: state.materializedKeys
    };
    console.log("materialisedKeys", JSON.stringify(state.materializedKeys));

    assert.ok(state.materializedKeys.includes("6,1"), "population-0 chunk 6,1 did not materialise on approach");
    // Pan to a dry build tile on the explored western strip of chunk 6,1.
    assert.ok(await goTo(TARGET_X, TARGET_Y, 1, "build tile"), "player pan did not reach the frontier build tile");
    await wait(400);
    const targetTile = await page.evaluate(async ({ cx, cy, targetX, targetY }) => {
        const [{ state }, { sampleFrontier, frontierExploredAt }, { getWarehouses, hasOverlandRoute }] = await Promise.all([
            import("./js/core/state.js"), import("./js/world/frontier.js"), import("./js/systems/logistics.js")
        ]);
        const roads = new Set(Object.keys(state.roads?.tiles || {}));
        const buildings = state.entities.filter(entity => !entity.dead && entity.isBuilding?.());
        const warehouses = getWarehouses();
        const rows = [];
        const ox = cx * 32, oy = cy * 32;
        for (let y = oy; y < oy + 32; y++) for (let x = ox; x < ox + 32; x++) {
            if (!frontierExploredAt(x + 0.5, y + 0.5)) continue;
            const g = sampleFrontier(x + 0.5, y + 0.5, state.worldOptions, { ground: true });
            if (g.h <= g.sea + 0.035 || g.river > 0.1 || g.lake > 0.1) continue;
            let clear = true;
            for (let oy2 = -2; oy2 <= 2 && clear; oy2++) for (let ox2 = -2; ox2 <= 2; ox2++) {
                if (roads.has((x + ox2) + ":" + (y + oy2))) { clear = false; break; }
                if (buildings.some(entity => Math.abs(entity.x - (x + ox2)) <= 1 && Math.abs(entity.y - (y + oy2)) <= 1)) { clear = false; break; }
            }
            if (!clear) continue;
            // A player can only found here when a stocked warehouse has an
            // overland delivery route on the realm's actual legacy terrain.
            if (!warehouses.some(warehouse => hasOverlandRoute({ x: x + 0.5, y: y + 0.5 }, warehouse))) continue;
            rows.push({ x, y, score: Math.hypot(x - targetX, y - targetY) });
        }
        rows.sort((a, b) => a.score - b.score || a.y - b.y || a.x - b.x);
        return rows[0] || null;
    }, { cx: TARGET_CX, cy: TARGET_CY, targetX: TARGET_X, targetY: TARGET_Y });
    assert.ok(targetTile, "no explored dry build tile in the population-0 chunk");
    await centerCameraOnTile(targetTile.x, targetTile.y, 1.2, 10);
    await wait(500);
    await dismissModals(3);
    let screen = await tileScreen(targetTile.x, targetTile.y);
    const hit = await page.evaluate(({ sx, sy }) => document.elementFromPoint(sx, sy)?.id || "", screen);
    assert.equal(hit, "canvas", "target tile is not clickable on the canvas");
    assert.ok(screen.sx > 30 && screen.sx < VIEWPORT.width - 30 && screen.sy > 60 && screen.sy < VIEWPORT.height - 60, "target tile is off screen");
    // Pause before taking the before-placement villager snapshot and keep the
    // clock stopped while the build menu opens, so the compare window is only
    // the placement click itself.
    if ((await page.locator("#pause-btn").innerText()).trim() === "PAUSE") await click(page.locator("#pause-btn"), "pause before the build snapshot");
    await click(page.locator("#speed-1"), "1x speed before the placement click");
    await wait(150);
    const beforeBuild = await readState();
    const beforeIds = new Set(beforeBuild.entities.map(entity => entity.id));
    const beforeVillagerIds = beforeBuild.villagers.map(entity => entity.id).sort();
    await dismissModals(3);
    await click(page.locator("#build-open-btn"), "open build");
    await click(page.locator('[data-build-category="housing"]'), "housing category");
    const tentOption = page.locator('#build-options [data-build-type="60"]:not([disabled])').first();
    await tentOption.waitFor({ state: "visible", timeout: 10000 });
    await click(tentOption, "tent option");
    if ((await page.locator("#pause-btn").innerText()).trim() === "RESUME") await click(page.locator("#pause-btn"), "resume the realm to place the site");
    screen = await tileScreen(targetTile.x, targetTile.y);
    const hitAfterUi = await page.evaluate(({ sx, sy }) => document.elementFromPoint(sx, sy)?.id || "", screen);
    console.log("tentClick", JSON.stringify({ targetTile, screen, hitAfterUi }));
    await page.mouse.click(screen.sx, screen.sy);
    // Pause at once, like a player stopping the clock on a fresh site before
    // opening WORLD, so no tick assigns any other builder first.
    if ((await page.locator("#pause-btn").innerText()).trim() === "PAUSE") await page.locator("#pause-btn").click({ timeout: 5000 }).catch(() => {});
    await wait(350);
    const placementStatus = await page.locator("#placement-status").innerText().catch(() => "");
    const directBuild = await page.evaluate(async () => {
        const { state } = await import("./js/core/state.js");
        return { directBuildType: state.directBuildType ?? null, hover: state.hoverTile || null, lastPlacement: state.lastPlacement || null };
    });
    console.log("tentPlacement", JSON.stringify({ placementStatus, directBuild }));
    state = await readState();
    const tent = state.tent;
    assert.ok(tent && !beforeIds.has(tent.id), "visible tent placement did not create a real site: " + JSON.stringify({ placementStatus, directBuild, targetTile, screen }));
    assert.equal(Math.floor(tent.x / 32), TARGET_CX);
    assert.equal(Math.floor(tent.y / 32), TARGET_CY);
    const afterBuildVillagerIds = state.villagers.map(entity => entity.id).sort();
    assert.deepEqual(afterBuildVillagerIds, beforeVillagerIds, "placing the site in the population-0 chunk created a free settler");
    assert.equal(state.chunk.materialized.liveResidents, 0, "placing the site changed the zero resident count");
    assert.equal(state.chunk.materialized.population, 0, "placing the site fabricated recorded population");
    evidence.placement = {
        tentId: tent.id, tile: { x: Math.floor(tent.x), y: Math.floor(tent.y) }, chunkKey: "6,1",
        villagersBefore: beforeVillagerIds.length, villagersAfter: afterBuildVillagerIds.length,
        liveResidentsAfter: state.chunk.materialized.liveResidents, recordedPopulationAfter: state.chunk.population
    };
    await page.keyboard.press("Escape");
    await wait(250);
    await dismissModals(3);

    // The site is paused at stage 0 with no builder and no resident in its
    // chunk. A tick may already have posted the opening plank request, so the
    // label is either SITE PREPARATION or WAITING FOR PLANKS; the stage,
    // progress and workforce are the facts that must not advance early.
    assert.equal(state.tent.construction?.stage, 0, "fresh site advanced before any resident existed");
    assert.equal(Number(state.tent.construction?.progress) || 0, 0, "fresh site gained preparation progress before any resident existed");
    assert.ok(!state.villagers.some(row => row.workplace === state.tent.id || row.job === "builder"), "a builder was assigned before any resident existed");
    assert.match(String(state.tent.construction?.reason || "SITE PREPARATION"), /^(SITE PREPARATION|WAITING FOR PLANKS)/, "fresh site reported an unexpected preparation state");
    evidence.beforeZug = {
        tent: state.tent, liveResidents: state.chunk.materialized.liveResidents,
        recordedPopulation: state.chunk.population, nearbyVillagers: state.villagers.filter(row => Math.hypot(row.x - tent.x, row.y - tent.y) <= 40).length,
        dayOfYear: state.dayOfYear, year: state.year
    };

    // Open WORLD and pay for the Crown Zug through the visible button.
    await openWorldPanel();
    const province = (await readState()).provinces.find(row => row.id === "fr:0:0") || null;
    assert.ok(province, "chunk 6,1 province fr:0:0 was not discovered on the world map");
    const zugButton = page.locator('[data-frontier-province="fr:0:0"] [data-command="world-frontier-zug"]').first();
    assert.ok(await zugButton.count(), "world map province card has no Crown Zug button");
    assert.equal(await zugButton.isDisabled(), false, "Crown Zug button is disabled with a stocked treasury");
    const buttonText = ((await zugButton.textContent()) || "").replace(/\s+/g, " ").trim();
    assert.match(buttonText, /CROWN ZUG/);
    assert.match(buttonText, /25 GOLD/);
    assert.match(buttonText, /10 FOOD/);
    const beforeZug = await readState();
    await click(zugButton, "Crown Zug button");
    await wait(900);
    const afterZug = await readState();
    assert.equal(afterZug.gold, beforeZug.gold - 25, "Crown Zug did not deduct 25 gold");
    assert.equal(afterZug.food, beforeZug.food - 10, "Crown Zug did not deduct 10 food");
    const zugResidents = afterZug.villagers.filter(row => row.materializedChunk === "6,1" && row.civicOrigin === "paid-zug");
    assert.equal(zugResidents.length, 1, "Crown Zug did not create exactly one paid resident");
    const resident = zugResidents[0];
    assert.equal(resident.materializedRole, "resident");
    assert.match(resident.id, /^fr-6-1-resident-\d+$/);
    assert.equal(afterZug.chunk.materialized.liveResidents, 1, "chunk live resident count did not update");
    assert.ok(afterZug.chunk.population >= 1, "recorded chunk population did not rise for the paid resident");
    assert.ok(afterZug.migrations.some(row => row.from === "crown-zug" && row.to === "6,1" && row.species === "settlers" && row.count === 1), "regional migration ledger has no Crown Zug row");
    const provinceAfter = afterZug.provinces.find(row => row.id === "fr:0:0");
    assert.ok(provinceAfter?.history.some(row => row.kind === "frontier-zug"), "province history has no frontier-zug entry");
    assert.ok(afterZug.history.some(row => row.kind === "frontier-zug" && String(row.summary).includes("Crown Zug")), "world history has no frontier-zug entry");
    const toastText = (await page.locator("#action-toast").innerText().catch(() => "") || "").trim();
    console.log("zug", JSON.stringify({ toastText, buttonText, resident, gold: [beforeZug.gold, afterZug.gold], food: [beforeZug.food, afterZug.food] }));
    evidence.zug = {
        provinceId: province.id, provinceName: province.name, buttonText, toastText,
        cost: { gold: beforeZug.gold - afterZug.gold, food: beforeZug.food - afterZug.food },
        resident, liveResidents: afterZug.chunk.materialized.liveResidents, recordedPopulation: afterZug.chunk.population,
        migration: afterZug.migrations.find(row => row.from === "crown-zug" && row.to === "6,1") || null,
        provinceHistory: provinceAfter?.history || [], worldHistory: afterZug.history.filter(row => row.kind === "frontier-zug")
    };
    await page.screenshot({ path: resolve(OUT, "frontier-zug.png"), animations: "disabled" }).catch(() => {});
    await closePanel();
    await dismissModals(3);

    // Let normal construction finish with the paid resident as the builder.
    if ((await page.locator("#pause-btn").innerText()).trim() === "RESUME") await click(page.locator("#pause-btn"), "resume for construction");
    await click(page.locator("#speed-4"), "4x speed to finish the site");
    let finished = false;
    for (let i = 0; i < 180; i++) {
        await wait(1500);
        await dismissModals(2);
        if ((await page.locator("#pause-btn").innerText()).trim() === "RESUME") {
            await click(page.locator("#pause-btn"), "resume after dialog");
            await click(page.locator("#speed-4"), "4x speed after dialog");
        }
        state = await readState();
        if (state.tent?.construction?.stage === 3) { finished = true; break; }
        if (i % 10 === 9) console.log("finishProgress", JSON.stringify({ i: i + 1, year: state.year, tent: state.tent?.construction || null }));
    }
    assert.ok(finished, "population-0 site did not finish after the paid Crown Zug arrived");
    const finalResident = state.villagers.find(row => row.id === resident.id);
    assert.ok(finalResident, "paid resident vanished while finishing the site");
    assert.equal(finalResident.workplace, tent.id, "the paid resident is not the site's real builder");
    assert.equal(finalResident.job, "builder", "the paid resident has no builder job");
    assert.equal(state.villagers.length, afterZug.villagers.length, "finishing the site created or lost villagers");
    assert.equal(state.tent.construction.stage, 3);
    assert.ok(Number(state.tent.construction.completedTick) > 0, "finished site has no completion tick");
    evidence.completion = {
        year: state.year, dayOfYear: state.dayOfYear, tent: state.tent,
        builder: finalResident, villagers: state.villagers.length,
        chunkPopulation: state.chunk.population, liveResidents: state.chunk.materialized.liveResidents,
        residentRoster: state.chunk.materialized.residentRoster
    };
    await click(page.locator("#speed-1"), "1x speed after completion");
    await page.screenshot({ path: resolve(OUT, "frontier-zug-complete.png"), animations: "disabled" }).catch(() => {});
    assert.deepEqual(errors, [], "page errors during the Crown Zug proof: " + JSON.stringify(errors));
    assert.deepEqual(consoleErrors, [], "console errors during the Crown Zug proof: " + JSON.stringify(consoleErrors));
    const proof = {
        kind: "frontier-crown-zug-proof",
        generatedAt: new Date().toISOString(),
        version: LIVE_VERSION || "",
        commit: COMMIT,
        host: hostOrigin,
        seed: SEED,
        viewport: VIEWPORT,
        dpr: DPR,
        cpuThrottle: CPU_THROTTLE,
        softwareCanvas: SOFTWARE_CANVAS,
        evidence,
        pageErrors: errors,
        consoleErrors
    };
    await writeFile(resolve(OUT, "frontier-zug-proof.json"), `${JSON.stringify(proof, null, 2)}\n`);
    console.log("frontier-zug-proof", JSON.stringify({ ok: true, host: hostOrigin, commit: COMMIT, tentId: tent.id, residentId: resident.id }));
} finally {
    await browser.close().catch(() => {});
    if (server) await new Promise(done => server.close(done));
}
