// Player-perspective proof for durable chunk persistence across real browser
// lifecycles. Every player action uses the visible map, build menu, workshop or
// management deck; page.evaluate only reads state and IndexedDB, except when it
// injects the corrupt / legacy / missing / orphan fixtures this proof must
// recover from.
//
// Flows:
//   playthrough  discover frontier chunks, place + destroy buildings, build
//                roads, plant + cut trees, exhaust a deposit, redirect water,
//                found a settlement
//   (a) save and reload immediately
//   (b) leave the changed chunk far out of view, let the unload autosave land,
//       then reload
//   (c) close the persistent browser context, reopen the same storage and
//       continue the realm
//   (d) modify several chunks at once and reload
//   (e) discover and save many chunks, reload and save again without duplicate
//       or orphan records
//   (f) inject corrupted, legacy, missing-neighbour, orphan and crashed-write
//       records; reload, verify the realm stays usable, then repair by saving
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { createServer } from "node:http";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { extname, join, resolve, sep } from "node:path";
import { chromium } from "playwright";
import { browserLaunchOptions, checkBrowser, printBrowserHelp } from "./browser-preflight.mjs";

const ROOT = resolve(process.cwd());
const LIVE_BASE = String(process.env.CHUNK_PROOF_BASE_URL || "").replace(/\/+$/, "");
const EXPECTED_COMMIT = String(process.env.CHUNK_PROOF_EXPECT_COMMIT || "").trim().toLowerCase();
const EXPECTED_VERSION = String(process.env.CHUNK_PROOF_EXPECT_VERSION || "").trim();
const OUT = resolve(ROOT, process.env.CHUNK_PROOF_OUT || "artifacts/chunk-persistence-lifecycle/proof");
const SEED = Number(process.env.CHUNK_PROOF_SEED || 204);
const VIEWPORT = { width: 1280, height: 900 };
const CHUNK_DB = "kings-and-cards-chunks";
const STORE_NAMES = ["chunks", "meta", "journal", "staging"];
const MASS_CHUNK_TARGET = Math.max(150, Number(process.env.CHUNK_PROOF_MASS_TARGET || 160));

const mime = {
    ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8",
    ".css": "text/css; charset=utf-8", ".json": "application/json", ".png": "image/png",
    ".jpg": "image/jpeg", ".webp": "image/webp", ".svg": "image/svg+xml",
    ".woff2": "font/woff2", ".mp3": "audio/mpeg", ".wav": "audio/wav",
};

let server = null;
let baseUrl = LIVE_BASE;
if (!baseUrl) {
    server = createServer(async (request, response) => {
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
    await new Promise(done => server.listen(0, "127.0.0.1", done));
    baseUrl = "http://127.0.0.1:" + server.address().port;
} else {
    const hostname = new URL(baseUrl).hostname.toLowerCase();
    assert.ok(hostname !== "localhost" && hostname !== "127.0.0.1" && hostname !== "::1" && !hostname.endsWith(".localhost"),
        "live chunk persistence proof must not use a local origin");
}

async function fetchVersion() {
    const response = await fetch(`${baseUrl}/version.json?chunkProof=${Date.now()}`, { cache: "no-store" });
    if (!response.ok) throw new Error(`live /version.json returned HTTP ${response.status}`);
    return response.json();
}
const servedInfo = LIVE_BASE ? await fetchVersion() : null;
if (LIVE_BASE) {
    assert.match(String(servedInfo?.commit || ""), /^[0-9a-f]{40}$/i, "live /version.json must return a full commit");
    assert.match(String(servedInfo?.version || ""), /^\d+\.\d+\.\d+$/, "live /version.json must return a semver version");
    if (EXPECTED_COMMIT) assert.equal(String(servedInfo.commit).toLowerCase(), EXPECTED_COMMIT, `live host serves ${servedInfo.commit}, expected ${EXPECTED_COMMIT}`);
    if (EXPECTED_VERSION) assert.equal(String(servedInfo.version), EXPECTED_VERSION, `live host serves ${servedInfo.version}, expected ${EXPECTED_VERSION}`);
}
const APP_COMMIT = LIVE_BASE
    ? String(servedInfo.commit).toLowerCase()
    : (process.env.GITHUB_SHA || (() => { try { return execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim(); } catch { return ""; } })());
const VERSION = LIVE_BASE
    ? String(servedInfo.version)
    : await readFile(resolve(ROOT, "version.json"), "utf8").then(text => JSON.parse(text).version)
        .catch(async () => JSON.parse(await readFile(resolve(ROOT, "package.json"), "utf8")).version).catch(() => "");

const probe = await checkBrowser();
if (!probe.ok) { printBrowserHelp(probe.error); process.exit(1); }
await mkdir(OUT, { recursive: true });
const userDataDir = await mkdtemp(join(tmpdir(), "kac-chunk-proof-"));
const launch = browserLaunchOptions();
const contextOptions = {
    ...launch,
    viewport: VIEWPORT,
    reducedMotion: "reduce",
    args: [...launch.args, "--disable-gpu", "--disable-accelerated-2d-canvas", "--disable-gpu-compositing"],
};

const t0 = Date.now();
const say = (...args) => console.log(`[${((Date.now() - t0) / 1000).toFixed(1)}s]`, ...args);
const round = (value, digits = 2) => Math.round(Number(value) * 10 ** digits) / 10 ** digits;
const sha256 = text => createHash("sha256").update(String(text)).digest("hex");
const shortHash = text => sha256(text).slice(0, 16);

const record = {
    proof: "chunk-persistence-lifecycle",
    generatedAt: new Date().toISOString(),
    appCommit: APP_COMMIT, version: VERSION,
    live: Boolean(LIVE_BASE), commitSource: LIVE_BASE ? "/version.json" : "local-source",
    expectedCommit: EXPECTED_COMMIT || null, expectedVersion: EXPECTED_VERSION || null,
    served: servedInfo, servedAfter: null, host: baseUrl,
    seed: SEED, viewport: VIEWPORT, persistentContext: true,
    ok: false, failures: [], pageErrors: [], consoleErrors: [],
    screenshots: [],
    world: null, playthrough: null,
    autosave: { unloadAfterPlaythrough: null, unloadAfterReload: null, pagehide: null },
    flows: { saveReload: null, evictedReload: null, browserRestart: null, multiChunk: null, massChunks: null },
    faultRecovery: null,
    terrainIdentity: null, finalState: null,
    timings: { phases: [] },
};
const failures = record.failures;
const check = (condition, message) => { if (!condition) failures.push(message); return Boolean(condition); };
// Polls an async page predicate from Node. page.waitForFunction treats an
// async predicate's returned Promise as truthy, so module-state checks must
// be awaited here instead.
async function waitUntil(fn, arg = null, timeout = 5000) {
    const started = Date.now();
    let polls = 0;
    while (Date.now() - started < timeout) {
        let value = false;
        try { value = await page.evaluate(fn, arg); } catch { value = false; }
        if (value) return true;
        // A realm event dialog can open at any tick and pause the realm while
        // an action is waiting; dismiss it through its visible control.
        if (++polls % 8 === 0) await clearEvents();
        await page.waitForTimeout(70);
    }
    return false;
}
const phase = (name, startedAt, detail = null) => {
    const ms = Date.now() - startedAt;
    record.timings.phases.push({ name, ms, ...(detail || {}) });
    say(name, `${(ms / 1000).toFixed(1)}s`, detail ? JSON.stringify(detail) : "");
};

let context = null;
let page = null;

function attachPageListeners(target) {
    target.on("pageerror", error => record.pageErrors.push(String(error?.message || error)));
    target.on("console", message => { if (message.type() === "error") record.consoleErrors.push(message.text()); });
}
async function launchPersistent() {
    context = await chromium.launchPersistentContext(userDataDir, contextOptions);
    page = context.pages()[0] || await context.newPage();
    attachPageListeners(page);
    return page;
}

// ── real visible-control helpers ────────────────────────────────

async function clearEvents() {
    // Only dismiss blocking modal dialogs here. The chronicle bulletin is a
    // non-modal toast that auto-hides and sits above the action dock; clicking
    // it during its slide/fade can hang on animation, so it is left alone.
    for (let roundIndex = 0; roundIndex < 4; roundIndex++) {
        let clicked = false;
        for (const selector of ["#realm-event-dismiss", "#big-message-close"]) {
            const control = page.locator(selector + ":visible").first();
            if (await control.isVisible().catch(() => false)) {
                const landed = await control.click({ timeout: 1500 }).then(() => true).catch(() => false);
                if (!landed) {
                    const focused = await control.focus({ timeout: 500 }).then(() => true).catch(() => false);
                    const active = focused && await page.evaluate(sel => {
                        const element = document.querySelector(sel);
                        return Boolean(element && (document.activeElement === element || element.contains(document.activeElement)));
                    }, selector).catch(() => false);
                    if (active) await page.keyboard.press("Enter").catch(() => {});
                }
                clicked = true;
                await page.waitForTimeout(140);
            }
        }
        if (!clicked) break;
        await page.waitForTimeout(160);
    }
}

async function focusMap() {
    const box = await page.locator("#canvas").boundingBox();
    if (!box) return;
    await page.mouse.click(box.x + box.width * 0.5, box.y + box.height * 0.34).catch(() => {});
    await page.waitForTimeout(110);
}

async function startRealm() {
    await page.goto(baseUrl + "/", { waitUntil: "domcontentloaded", timeout: 90000 });
    await page.locator("#start-screen").waitFor({ state: "visible", timeout: 60000 });
    await page.locator("#world-seed-input").fill(String(SEED));
    await page.locator("#player-name-input").fill("Chunk Lifecycle Keeper");
    await page.locator("#start-new-game-btn").click({ noWaitAfter: true, timeout: 120000 });
    await page.locator("#start-screen").waitFor({ state: "hidden", timeout: 120000 });
    await waitStarted();
    await page.waitForTimeout(900);
    await clearEvents();
}

async function waitStarted() {
    await waitUntil(async () => (await import("./js/core/state.js")).state.hasStarted === true, null, 90000);
}

async function continueRealm() {
    await page.locator("#start-screen").waitFor({ state: "visible", timeout: 60000 });
    const continueButton = page.locator("#continue-game-btn");
    await page.waitForFunction(() => {
        const button = document.querySelector("#continue-game-btn");
        return button && !button.disabled;
    }, null, { timeout: 15000 });
    const label = (await continueButton.innerText()).trim();
    await continueButton.click();
    await page.locator("#start-screen").waitFor({ state: "hidden", timeout: 60000 });
    await waitStarted();
    await page.waitForTimeout(250);
    return { label };
}

async function pauseRealm() {
    // Realm event dialogs can open while a reloaded realm settles; dismiss
    // them through their visible close control before touching the pause bar.
    await clearEvents();
    const paused = await page.evaluate(async () => (await import("./js/core/state.js")).state.isPaused === true);
    if (!paused) {
        const pauseControl = page.locator("#pause-btn");
        await pauseControl.click({ timeout: 8000 });
        await waitUntil(async () => (await import("./js/core/state.js")).state.isPaused === true, null, 5000);
    }
    await page.waitForTimeout(180);
}
async function resumeRealm() {
    await clearEvents();
    const paused = await page.evaluate(async () => (await import("./js/core/state.js")).state.isPaused === true);
    if (paused) {
        await page.locator("#pause-btn").click({ timeout: 8000 });
        await waitUntil(async () => (await import("./js/core/state.js")).state.isPaused === false, null, 5000);
    }
    await page.waitForTimeout(160);
}

async function setSpeed4() {
    await clearEvents();
    const button = page.locator("#speed-4, .speed-button[data-speed=\"4\"]").first();
    await button.waitFor({ state: "visible", timeout: 5000 });
    await button.click();
    await waitUntil(async () => Number((await import("./js/core/state.js")).state.gameSpeed) === 4, null, 5000);
}

async function screenshot(file) {
    await clearEvents();
    await page.evaluate(() => window.scrollTo(0, 0)).catch(() => {});
    await page.waitForTimeout(120);
    await page.screenshot({ path: resolve(OUT, file) });
    record.screenshots.push(file);
}

// ── state, streamer, save and IndexedDB readers ─────────────────

async function liveState(extra = {}) {
    return page.evaluate(async () => {
        const { state } = await import("./js/core/state.js");
        const rect = document.querySelector("#canvas").getBoundingClientRect();
        const cellPx = 48 * (Number(state.zoom) || 1);
        return {
            tick: Number(state.tick) || 0, year: Number(state.year) || 0, isPaused: state.isPaused === true,
            gameSpeed: Number(state.gameSpeed) || 1, zoom: Number(state.zoom), zoomTarget: Number(state.zoomTarget),
            renderScale: Number(state.renderScale), mapPanning: state.mapPanning === true,
            center: { x: (Number(state.camera.x) + rect.width / 2) / cellPx, y: (Number(state.camera.y) + rect.height / 2) / cellPx },
            frontierChunks: Number(state.frontier?.chunks?.size) || 0,
            explored: Number(state.frontier?.exploredCount) || 0,
            selectedBuildingId: state.selectedBuildingId || null,
        };
    });
}

async function readStreamer() {
    return page.evaluate(async () => {
        const { state } = await import("./js/core/state.js");
        const streamer = await import("./js/world/chunk-streamer.js");
        const store = await import("./js/world/chunk-store.js");
        const snap = streamer.chunkStreamingSnapshot();
        const rect = document.querySelector("#canvas").getBoundingClientRect();
        const cellPx = 48 * (Number(state.zoom) || 1);
        return {
            center: { x: (Number(state.camera.x) + rect.width / 2) / cellPx, y: (Number(state.camera.y) + rect.height / 2) / cellPx },
            zoom: Number(state.zoom), zoomTarget: Number(state.zoomTarget), mapPanning: state.mapPanning === true,
            frontierChunks: Number(state.frontier?.chunks?.size) || 0,
            explored: Number(state.frontier?.exploredCount) || 0,
            queue: Number(snap.queue) || 0, inFlight: Number(snap.inFlight) || 0,
            localGenerating: Boolean(snap.localGenerating), counts: snap.counts || {},
            durable: Number(snap.durable) || 0, workersDisabled: Boolean(snap.workersDisabled),
            metrics: snap.metrics || {},
            visibleBakes: store.frontierVisibleBakeStats(),
            chunkStats: store.frontierChunkStats(),
        };
    });
}

async function chunkResident(key) {
    return page.evaluate(async key => {
        const store = await import("./js/world/chunk-store.js");
        return Boolean(store.frontierChunkResident(key));
    }, key);
}

async function chunkVisibility(chunkKey) {
    return page.evaluate(async key => {
        const [{ state }, store] = await Promise.all([import("./js/core/state.js"), import("./js/world/chunk-store.js")]);
        const rect = document.querySelector("#canvas").getBoundingClientRect();
        const cellPx = 48 * (Number(state.zoom) || 1);
        const left = state.camera.x / cellPx, top = state.camera.y / cellPx;
        const right = (state.camera.x + rect.width) / cellPx, bottom = (state.camera.y + rect.height) / cellPx;
        const [cx, cy] = String(key).split(",").map(Number);
        const x0 = cx * 32, y0 = cy * 32, x1 = x0 + 32, y1 = y0 + 32;
        const center = { x: (x0 + x1) / 2, y: (y0 + y1) / 2 };
        const camera = { x: (left + right) / 2, y: (top + bottom) / 2 };
        return {
            key, cx, cy,
            overlaps: x1 > left && x0 < right && y1 > top && y0 < bottom,
            resident: Boolean(store.frontierChunkResident(key)),
            cameraCenter: { x: Math.round(camera.x), y: Math.round(camera.y) },
            chunkCenter: { x: center.x, y: center.y },
            distanceTiles: Math.round(Math.hypot(center.x - camera.x, center.y - camera.y) * 10) / 10,
            viewportTiles: { left: Math.floor(left), top: Math.floor(top), right: Math.ceil(right), bottom: Math.ceil(bottom) },
        };
    }, chunkKey);
}

async function waitZoomSettled(timeout = 9000) {
    const started = Date.now();
    while (Date.now() - started < timeout) {
        await clearEvents();
        const info = await liveState();
        if (Math.abs(info.zoom - info.zoomTarget) < 0.003) return info;
        await page.waitForTimeout(90);
    }
    return liveState();
}

async function waitMapIdle(timeout = 8000) {
    const started = Date.now();
    while (Date.now() - started < timeout) {
        const info = await liveState();
        if (!info.mapPanning) return info;
        await page.waitForTimeout(80);
    }
    return liveState();
}

async function waitStreamingSettled(timeout = 60000) {
    const started = Date.now();
    let last = null;
    let stable = 0;
    while (Date.now() - started < timeout) {
        await clearEvents();
        last = await readStreamer();
        const v = last.visibleBakes || {};
        const noVisibleWork = v.total === 0 || (v.visible === v.total && v.pending === 0 && v.fogPending === 0);
        const counts = last.counts || {};
        const settled = noVisibleWork && last.queue === 0 && last.inFlight === 0 && !last.localGenerating
            && (counts.queued || 0) === 0 && (counts.generating || 0) === 0 && (counts.loading || 0) === 0
            && !last.mapPanning;
        stable = settled ? stable + 1 : 0;
        if (stable >= 2) return { ...last, settled: true, settleMs: Date.now() - started };
        await page.waitForTimeout(180);
    }
    return { ...(last || {}), settled: false, settleMs: Date.now() - started };
}

async function pressKeys(key, count, stepMs = 45) {
    for (let index = 0; index < count; index++) {
        await page.keyboard.press(key);
        if (stepMs > 0) await page.waitForTimeout(stepMs);
    }
}

async function createSnapshotHeader() {
    return page.evaluate(async () => {
        const { createSaveSnapshot } = await import("./js/core/save-runtime.js");
        const snapshot = createSaveSnapshot();
        const world = snapshot.world || {};
        return {
            tick: Number(snapshot.tick) || 0,
            worldId: world.worldId || null,
            revision: world.revision ?? null,
            indexHash: world.indexHash || null,
            counts: world.counts || null,
            limits: world.limits || null,
            chunkKeys: (world.chunkIndex || []).map(entry => entry.cx + "," + entry.cy),
        };
    });
}

async function readLocalSave(watchTiles = {}) {
    return page.evaluate(async watch => {
        const keys = Object.keys(localStorage).filter(key => key.startsWith("kings-and-cards:save:v2:"));
        if (!keys.length) return null;
        const active = localStorage.getItem("kings-and-cards:active-profile:v1");
        let raw = null, profileId = null;
        for (const key of keys) {
            const parsed = JSON.parse(localStorage.getItem(key));
            if (!raw || (active && parsed.profileId === active) || key.endsWith(":" + active)) { raw = parsed; profileId = parsed.profileId; }
        }
        if (!raw?.snapshot) return null;
        const snapshot = raw.snapshot;
        const roads = snapshot.roads?.tiles || {};
        const roadStates = {};
        for (const key of watch.roads || []) roadStates[key] = roads[key]?.type || null;
        const treeState = watch.treeKey ? snapshot.treeVegetation?.tiles?.[watch.treeKey] || null : null;
        const geologyState = watch.geologyKey ? snapshot.geology?.tiles?.[watch.geologyKey] || null : null;
        const waterState = watch.waterKey ? snapshot.water?.tiles?.[watch.waterKey] || null : null;
        return {
            profileId, savedAt: raw.savedAt, tick: Number(snapshot.tick) || 0,
            worldId: snapshot.world?.worldId || null,
            indexHash: snapshot.world?.indexHash || null,
            worldChunks: snapshot.world?.counts?.chunks ?? null,
            seats: (snapshot.settlements?.seats || []).map(seat => ({ name: seat.name, x: seat.x, y: seat.y, buildingId: seat.buildingId, foundedYear: seat.foundedYear })),
            roadCount: Object.keys(roads).length, roadStates,
            treeState: treeState ? {
                felled: (treeState.felled || []).map(entry => ({ species: entry.species, amount: entry.amount, label: entry.label })),
                planted: (treeState.planted || []).map(entry => ({ species: entry.species, count: entry.count, label: entry.label })),
                established: (treeState.established || []).map(entry => ({ species: entry.species, count: entry.count })),
            } : null,
            geologyState: geologyState ? { prospected: Boolean(geologyState.prospected), mined: Number(geologyState.mined) || 0, exhausted: Boolean(geologyState.exhausted) } : null,
            waterState: waterState ? { works: Object.keys(waterState.works || {}), irrigationMode: waterState.works?.irrigation?.mode || null } : null,
            buildIds: (snapshot.entities || []).filter(entity => entity && !entity.dead && entity.isBuilding !== false && entity.type >= 0 && entity.type <= 120).map(entity => entity.id),
        };
    }, { roads: watchTiles.roads || [], treeKey: watchTiles.treeKey || null, geologyKey: watchTiles.geologyKey || null, waterKey: watchTiles.waterKey || null });
}

async function readFingerprint() {
    return page.evaluate(async () => {
        const { state } = await import("./js/core/state.js");
        const { createSaveSnapshot } = await import("./js/core/save-runtime.js");
        const snapshot = createSaveSnapshot();
        const world = snapshot.world || {};
        const serializeTree = tile => ({
            felled: (tile.felled || []).map(entry => ({ species: entry.species, label: entry.label, amount: Number(entry.amount) || 0, year: Number(entry.year) || 0 })),
            planted: (tile.planted || []).map(entry => ({ species: entry.species, label: entry.label, count: Number(entry.count) || 0, year: Number(entry.year) || 0 })),
            established: (tile.established || []).map(entry => ({ species: entry.species, label: entry.label, count: Number(entry.count) || 0, year: Number(entry.year) || 0 })),
        });
        const treeTiles = {};
        for (const [key, tile] of Object.entries(state.treeVegetation?.tiles || {})) treeTiles[key] = serializeTree(tile);
        const geologyTiles = {};
        for (const [key, tile] of Object.entries(state.geology?.tiles || {})) {
            geologyTiles[key] = {
                mapped: Boolean(tile.mapped), prospected: Boolean(tile.prospected), mined: Number(tile.mined) || 0,
                exhausted: Boolean(tile.exhausted), works: Boolean(tile.works), terrace: Boolean(tile.terrace?.active),
                drainage: Boolean(tile.drainage?.active), scar: Number(tile.scar) || 0,
            };
        }
        const waterTiles = {};
        for (const [key, tile] of Object.entries(state.water?.tiles || {})) {
            waterTiles[key] = {
                drained: Boolean(tile.drained), restored: Boolean(tile.restored),
                works: Object.fromEntries(Object.entries(tile.works || {}).map(([id, work]) => [id, {
                    level: Number(work.level) || 1, mode: work.mode || null, condition: round3(work.condition),
                }])),
            };
        }
        function round3(value) { return Math.round((Number(value) || 0) * 1000) / 1000; }
        const roads = {};
        for (const [key, tile] of Object.entries(state.roads?.tiles || {})) roads[key] = tile.type;
        const buildings = state.entities.filter(entity => entity && !entity.dead && entity.isBuilding?.()).map(entity => ({
            id: entity.id, type: entity.type, x: Math.floor(entity.x), y: Math.floor(entity.y),
            stage: entity.construction ? Number(entity.construction.stage) : 3,
        }));
        return {
            tick: Number(state.tick) || 0, year: Number(state.year) || 0, isPaused: state.isPaused === true,
            worldSeed: state.worldSeed, worldOptions: state.worldOptions,
            terrainVersion: state.terrainVersion, generatorVersion: world.generatorVersion ?? null,
            worldW: Number(state.worldW), worldH: Number(state.worldH),
            worldId: world.worldId || null, worldCounts: world.counts || null,
            frontierChunks: Number(state.frontier?.chunks?.size) || 0,
            frontierExplored: Number(state.frontier?.exploredCount) || 0,
            seats: (state.settlements?.seats || []).map(seat => ({
                buildingId: seat.buildingId, name: seat.name, x: seat.x, y: seat.y, foundedYear: seat.foundedYear,
            })),
            buildings, roads, treeTiles, geologyTiles, waterTiles,
            resources: { ...state.resources },
            statistics: { totalBuildingsBuilt: Number(state.statistics?.totalBuildingsBuilt) || 0 },
        };
    });
}

async function readMetaAndStore(worldId) {
    return page.evaluate(async ({ dbName, worldId, stores }) => {
        const db = await new Promise((resolveDb, reject) => {
            const request = indexedDB.open(dbName, 1);
            request.onsuccess = () => resolveDb(request.result);
            request.onerror = () => reject(request.error || new Error("IndexedDB open failed"));
        });
        const readAll = store => new Promise((resolveRead, reject) => {
            const tx = db.transaction([store], "readonly");
            const out = [];
            const cursor = tx.objectStore(store).openCursor();
            cursor.onsuccess = () => {
                const entry = cursor.result;
                if (entry) { out.push([String(entry.key), entry.value]); entry.continue(); }
            };
            cursor.onerror = () => reject(cursor.error);
            tx.oncomplete = () => resolveRead(out);
            tx.onerror = () => reject(tx.error);
            tx.onabort = () => reject(tx.error);
        });
        const [chunks, metas, journals, staging] = await Promise.all([
            readAll("chunks"), readAll("meta"), readAll("journal"), readAll("staging"),
        ]);
        db.close();
        const prefix = worldId + "|";
        return {
            allChunkKeys: chunks.map(([key]) => key),
            metas: metas.map(([key, value]) => ({ key, value })),
            journals: journals.map(([key]) => key),
            staging: staging.map(([key]) => key),
            chunkEntries: chunks.filter(([key]) => key.startsWith(prefix)).map(([storageKey, value]) => ({
                storageKey,
                record: {
                    worldId: value?.worldId, key: value?.key, cx: value?.cx, cy: value?.cy,
                    recordVersion: value?.recordVersion, dataVersion: value?.dataVersion,
                    checksum: value?.checksum, deltaHash: value?.deltaHash,
                    terrainVersion: value?.terrainVersion, generatorVersion: value?.generatorVersion,
                    discovered: value?.discovered === true, revision: value?.revision, savedAt: value?.savedAt,
                    deltaRows: Object.fromEntries(Object.entries(value?.deltas || {}).map(([domain, rows]) => [domain, Array.isArray(rows) ? rows.length : -1])),
                },
            })),
        };
    }, { dbName: CHUNK_DB, worldId, stores: STORE_NAMES });
}

function auditFromRaw(worldId, raw, label = "") {
    const metaEntry = raw.metas.find(entry => entry.value?.worldId === worldId);
    const meta = metaEntry?.value || null;
    const prefix = worldId + "|";
    const chunkKeys = (meta?.chunkKeys || []).map(String);
    const keySet = new Set(chunkKeys);
    const records = new Map();
    // Locate stored rows by their real storage key so a legacy row that lost
    // its inner key field is still found and reported by coordinate.
    for (const entry of raw.chunkEntries) {
        const key = entry.storageKey.startsWith(prefix) ? entry.storageKey.slice(prefix.length) : String(entry.record.key ?? "");
        records.set(key, entry.record);
    }
    const storedKeys = [...records.keys()];
    const foreignChunkKeys = raw.allChunkKeys.filter(key => !key.startsWith(prefix));
    const orphanChunkKeys = storedKeys.filter(key => !keySet.has(key));
    const missingChunkKeys = chunkKeys.filter(key => !records.has(key));
    const duplicateChunkKeys = chunkKeys.filter((key, index) => chunkKeys.indexOf(key) !== index);
    const recordDigest = shortHash([...records.entries()]
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([key, entry]) => [key, entry.checksum, entry.deltaHash, entry.terrainVersion, entry.generatorVersion, entry.recordVersion].join(":")).join("|"));
    const indexDigest = shortHash([...records.values()].map(entry => `${entry.cx},${entry.cy}`).sort().join("|"));
    const deltaDomainTotals = {};
    const versionCounts = {};
    for (const entry of records.values()) {
        versionCounts[String(entry.recordVersion)] = (versionCounts[String(entry.recordVersion)] || 0) + 1;
        for (const [domain, count] of Object.entries(entry.deltaRows || {})) deltaDomainTotals[domain] = (deltaDomainTotals[domain] || 0) + Number(count || 0);
    }
    const issues = [];
    if (!meta) issues.push("missing meta");
    if (meta) {
        if (Number(meta.count) !== chunkKeys.length) issues.push(`meta.count ${meta.count} != chunkKeys ${chunkKeys.length}`);
        if (Number(meta.count) !== storedKeys.length) issues.push(`meta.count ${meta.count} != stored chunks ${storedKeys.length}`);
    }
    if (orphanChunkKeys.length) issues.push(`orphan chunks: ${orphanChunkKeys.join(",")}`);
    if (missingChunkKeys.length) issues.push(`missing chunks: ${missingChunkKeys.join(",")}`);
    if (duplicateChunkKeys.length) issues.push(`duplicate meta chunk keys: ${duplicateChunkKeys.join(",")}`);
    const badRecordKeys = [...records.values()].filter(entry => entry.worldId !== worldId || `${entry.cx},${entry.cy}` !== entry.key).map(entry => entry.key);
    if (badRecordKeys.length) issues.push(`records with bad identity: ${badRecordKeys.join(",")}`);
    if (foreignChunkKeys.length) issues.push(`chunks from another world: ${foreignChunkKeys.slice(0, 4).join(",")}`);
    if (raw.journals.length) issues.push(`journal rows: ${raw.journals.length}`);
    if (raw.staging.length) issues.push(`staging rows: ${raw.staging.length}`);
    const audit = {
        label, worldId, metaRevision: meta?.revision ?? null, savedAt: meta?.savedAt ?? null,
        indexHash: meta?.indexHash || null, count: Number(meta?.count) || 0, chunkKeys: chunkKeys.length,
        uniqueChunkKeys: keySet.size, storedCount: storedKeys.length,
        journal: raw.journals.length, staging: raw.staging.length,
        orphanChunkKeys, missingChunkKeys, duplicateChunkKeys, foreignChunkKeys: foreignChunkKeys.length,
        quarantined: Array.isArray(meta?.quarantined) ? meta.quarantined.map(row => ({ key: row.key, code: row.code })) : [],
        recordDigest, indexDigest, deltaDomainTotals, versionCounts,
        issues,
    };
    audit.clean = issues.length === 0;
    audit.records = records;
    audit.meta = meta;
    return audit;
}

function summarizeAudit(audit) {
    if (!audit) return null;
    const { records, meta, ...rest } = audit;
    return rest;
}

async function auditStore(worldId, label = "") {
    const raw = await readMetaAndStore(worldId);
    return auditFromRaw(worldId, raw, label);
}

async function quickMeta(worldId) {
    return page.evaluate(async ({ dbName, worldId }) => {
        const db = await new Promise((resolveDb, reject) => {
            const request = indexedDB.open(dbName, 1);
            request.onsuccess = () => resolveDb(request.result);
            request.onerror = () => reject(request.error);
        });
        const counts = await new Promise(resolveCounts => {
            const tx = db.transaction(["chunks", "meta", "journal", "staging"], "readonly");
            const metaReq = tx.objectStore("meta").get(worldId);
            const result = { meta: null, chunks: 0, journal: 0, staging: 0 };
            metaReq.onsuccess = () => { result.meta = metaReq.result || null; };
            tx.objectStore("chunks").count().onsuccess = event => { result.chunks = event.target.result; };
            tx.objectStore("journal").count().onsuccess = event => { result.journal = event.target.result; };
            tx.objectStore("staging").count().onsuccess = event => { result.staging = event.target.result; };
            tx.oncomplete = () => resolveCounts(result);
            tx.onerror = () => resolveCounts(result);
        });
        db.close();
        return counts;
    }, { dbName: CHUNK_DB, worldId });
}

async function waitPersistedFor({ worldId, indexHash = null, timeout = 30000, minRevision = null, minSavedAt = null }) {
    const started = Date.now();
    let last = null;
    while (Date.now() - started < timeout) {
        await clearEvents();
        last = await quickMeta(worldId);
        const meta = last.meta;
        if (meta && last.journal === 0 && last.staging === 0 && last.chunks === Number(meta.count) && Number(meta.count) === (meta.chunkKeys?.length || 0)) {
            const hashOk = !indexHash || meta.indexHash === indexHash;
            const revOk = minRevision == null || Number(meta.revision) > Number(minRevision);
            const savedOk = minSavedAt == null || Number(meta.savedAt) > Number(minSavedAt);
            if (hashOk && revOk && savedOk) return { waitedMs: Date.now() - started, quick: last };
        }
        await page.waitForTimeout(180);
    }
    return { waitedMs: Date.now() - started, quick: last, timedOut: true };
}

async function waitRestoreReport(worldId, timeout = 45000) {
    const started = Date.now();
    let last = null;
    while (Date.now() - started < timeout) {
        await clearEvents();
        last = await page.evaluate(async () => {
            const bridge = await import("./js/world/chunk-persistence.js");
            const full = await import("./js/core/save-runtime.js");
            const snapshot = full.createSaveSnapshot();
            return {
                report: bridge.getLastChunkRestore(),
                persist: bridge.getLastChunkPersist(),
                snapshotWorldId: snapshot.world?.worldId || null,
                snapshotIndexChunks: (snapshot.world?.chunkIndex || []).length,
            };
        });
        if (last.report?.worldId === worldId) return { ...last, waitedMs: Date.now() - started };
        await page.waitForTimeout(200);
    }
    return { ...(last || {}), timedOut: true, waitedMs: Date.now() - started };
}

async function persistFlush() {
    return page.evaluate(async () => {
        const bridge = await import("./js/world/chunk-persistence.js");
        await bridge.flushChunkPersistence();
        return { persist: bridge.getLastChunkPersist(), snapshot: bridge.chunkPersistenceSnapshot() };
    });
}

function recordMetaSummary(audit) {
    return summarizeAudit(audit);
}

// ── player-change expectations ─────────────────────────────────

const expected = {
    worldId: null, worldSeed: SEED, terrainVersion: null, generatorVersion: null, worldOptions: null,
    seats: [], townHallId: null, tentId: null, deadBuildingIds: [],
    roads: {},
    treeKey: null, treeFelledSpecies: null, treeFelledCount: 0, treePlantedSpecies: null, treePlantedCount: 0,
    geologyKey: null, geologyMined: 0, geologyReserve: 0,
    waterKey: null, waterWorks: "irrigation", waterMode: "full",
    minFrontierChunks: 0,
};

function verifyPlayerChanges(label, fingerprint, { allowTreeGrowth = false } = {}) {
    check(Boolean(fingerprint), `${label}: fingerprint is missing`);
    if (!fingerprint) return;
    check(fingerprint.worldSeed === expected.worldSeed, `${label}: world seed changed (${fingerprint.worldSeed} != ${expected.worldSeed})`);
    check(JSON.stringify(fingerprint.worldOptions) === JSON.stringify(expected.worldOptions), `${label}: world options changed`);
    check(fingerprint.terrainVersion === expected.terrainVersion, `${label}: terrain version changed (${fingerprint.terrainVersion} != ${expected.terrainVersion})`);
    check(fingerprint.generatorVersion === expected.generatorVersion, `${label}: generator version changed (${fingerprint.generatorVersion} != ${expected.generatorVersion})`);
    check(fingerprint.worldId === expected.worldId, `${label}: world identity changed (${fingerprint.worldId} != ${expected.worldId})`);
    const seatNames = (fingerprint.seats || []).map(seat => `${seat.name}@${seat.x},${seat.y}`);
    for (const seat of expected.seats) {
        const found = (fingerprint.seats || []).find(entry => entry.buildingId === seat.buildingId);
        check(Boolean(found), `${label}: founded settlement seat ${seat.name} (${seat.buildingId}) is missing`);
        if (found) {
            check(found.name === seat.name && found.x === seat.x && found.y === seat.y && found.foundedYear === seat.foundedYear,
                `${label}: settlement seat ${seat.name} changed: ${JSON.stringify(found)}`);
        }
    }
    check((fingerprint.seats || []).length >= 2, `${label}: expected the original seat plus the newly founded settlement (` + seatNames.join(" | ") + `)`);
    const buildings = new Map((fingerprint.buildings || []).map(entry => [entry.id, entry]));
    if (expected.townHallId) {
        const townHall = buildings.get(expected.townHallId);
        check(Boolean(townHall), `${label}: completed Town Hall ${expected.townHallId} is missing`);
        if (townHall) {
            check(townHall.type === 73 && townHall.stage >= 3, `${label}: Town Hall is not a completed type 73 building: ${JSON.stringify(townHall)}`);
            const seat = expected.seats.find(entry => entry.buildingId === expected.townHallId);
            if (seat) {
                check(townHall.x === seat.x && townHall.y === seat.y, `${label}: Town Hall moved from ${seat.x},${seat.y} to ${townHall.x},${townHall.y}`);
            }
        }
    }
    check(!buildings.has(expected.tentId), `${label}: demolished tent ${expected.tentId} came back`);
    for (const deadId of expected.deadBuildingIds) check(!buildings.has(deadId), `${label}: demolished building ${deadId} came back`);
    for (const [key, type] of Object.entries(expected.roads)) {
        check(fingerprint.roads?.[key] === type, `${label}: road ${key} expected ${type}, found ${fingerprint.roads?.[key] ?? "none"}`);
    }
    if (expected.treeKey) {
        const tile = fingerprint.treeTiles?.[expected.treeKey];
        check(Boolean(tile), `${label}: tree ledger tile ${expected.treeKey} is missing`);
        if (tile) {
            const felledMatch = (tile.felled || []).find(entry => entry.species === expected.treeFelledSpecies);
            check(Boolean(felledMatch), `${label}: felled ${expected.treeFelledSpecies} on ${expected.treeKey} is missing: ${JSON.stringify(tile.felled)}`);
            const plantedMatch = (tile.planted || []).find(entry => entry.species === expected.treePlantedSpecies)
                || (allowTreeGrowth && (tile.established || []).find(entry => entry.species === expected.treePlantedSpecies));
            check(Boolean(plantedMatch), `${label}: planted ${expected.treePlantedSpecies} on ${expected.treeKey} is missing: ${JSON.stringify(tile.planted)} ${JSON.stringify(tile.established)}`);
            if (!allowTreeGrowth && plantedMatch) {
                check(Number(plantedMatch.count) === Number(expected.treePlantedCount), `${label}: planted cohort count changed (${plantedMatch.count} != ${expected.treePlantedCount})`);
            }
        }
    }
    if (expected.geologyKey) {
        const tile = fingerprint.geologyTiles?.[expected.geologyKey];
        check(Boolean(tile), `${label}: geology ledger tile ${expected.geologyKey} is missing`);
        if (tile) {
            check(tile.prospected === true && tile.exhausted === true, `${label}: exhausted deposit on ${expected.geologyKey} did not stay exhausted: ${JSON.stringify(tile)}`);
            check(Number(tile.mined) >= Number(expected.geologyReserve), `${label}: mined ${tile.mined} is below the exhausted reserve ${expected.geologyReserve}`);
        }
    }
    if (expected.waterKey) {
        const tile = fingerprint.waterTiles?.[expected.waterKey];
        const work = tile?.works?.[expected.waterWorks];
        check(Boolean(work), `${label}: water work ${expected.waterWorks} on ${expected.waterKey} is missing`);
        if (work) check(work.mode === expected.waterMode, `${label}: water work mode changed (${work.mode} != ${expected.waterMode})`);
    }
    if (expected.minFrontierChunks > 0) {
        check(Number(fingerprint.frontierChunks) >= expected.minFrontierChunks, `${label}: discovered frontier chunks dropped to ${fingerprint.frontierChunks} (expected at least ${expected.minFrontierChunks})`);
    }
}

async function terrainIdentitySnapshot() {
    return page.evaluate(async () => {
        const [{ state }, streamer, frontier, saveRuntime] = await Promise.all([
            import("./js/core/state.js"), import("./js/world/chunk-streamer.js"), import("./js/world/frontier.js"), import("./js/core/save-runtime.js"),
        ]);
        const snap = streamer.chunkStreamingSnapshot();
        const rect = document.querySelector("#canvas").getBoundingClientRect();
        const cellPx = 48 * (Number(state.zoom) || 1);
        const view = {
            left: state.camera.x / cellPx, top: state.camera.y / cellPx,
            right: (state.camera.x + rect.width) / cellPx, bottom: (state.camera.y + rect.height) / cellPx,
        };
        const checks = [];
        const visibleKeys = [];
        for (const [key, value] of Object.entries(snap.states || {})) {
            const [cx, cy] = String(key).split(",").map(Number);
            if (!Number.isFinite(cx) || !Number.isFinite(cy)) continue;
            const x0 = cx * 32, y0 = cy * 32, x1 = x0 + 32, y1 = y0 + 32;
            if (!(x1 > view.left && x0 < view.right && y1 > view.top && y0 < view.bottom)) continue;
            if (cx >= 0 && cy >= 0 && x1 <= Number(state.worldW) && y1 <= Number(state.worldH)) continue;
            if (value?.checksum == null) continue;
            visibleKeys.push(key);
            if (checks.length >= 3) continue;
            const expectedChunk = frontier.generateFrontierChunk(cx, cy, state.worldOptions);
            checks.push({
                key, cx, cy, streamedChecksum: value.checksum, expectedChecksum: expectedChunk.checksum,
                match: value.checksum === expectedChunk.checksum,
            });
        }
        const snapshot = saveRuntime.createSaveSnapshot();
        return {
            worldId: snapshot.world?.worldId || null,
            seed: state.worldSeed, terrainVersion: state.terrainVersion,
            generatorVersion: state.frontier?.generatorVersion ?? null,
            worldOptions: state.worldOptions,
            view: { centerX: Math.round((view.left + view.right) / 2), centerY: Math.round((view.top + view.bottom) / 2) },
            visibleKeys: visibleKeys.slice(0, 12),
            checks,
        };
    });
}

function compareTerrainSnapshots(before, after) {
    const common = [];
    for (const first of before?.checks || []) {
        const second = (after?.checks || []).find(entry => entry.key === first.key);
        if (!second) continue;
        common.push({
            key: first.key,
            before: first.streamedChecksum, after: second.streamedChecksum,
            expectedBefore: first.expectedChecksum, expectedAfter: second.expectedChecksum,
            sameExpected: first.expectedChecksum === second.expectedChecksum,
            sameStreamed: first.streamedChecksum === second.streamedChecksum,
            generatorMatch: second.match === true && first.match === true,
        });
    }
    return { commonCount: common.length, entries: common, allMatch: common.length > 0 && common.every(entry => entry.sameExpected && entry.sameStreamed && entry.generatorMatch) };
}

// ── management panel helpers ───────────────────────────────────

async function openCommandTab(tab) {
    await clearEvents();
    if (!(await page.locator("#command-modal").isVisible().catch(() => false))) {
        await page.locator("#command-open-btn").click();
        await page.locator("#command-modal").waitFor({ state: "visible", timeout: 8000 });
    }
    await page.locator(`#command-modal [data-command-tab="${tab}"]`).click();
    await page.waitForTimeout(250);
}

async function readExploreSurvey() {
    return page.evaluate(() => {
        const survey = document.querySelector(".tree-survey");
        const geo = document.querySelector("[data-geology]");
        const button = action => {
            const node = document.querySelector(`.tree-survey [data-tree-vegetation-action="${action}"]`);
            return node ? { present: true, disabled: node.disabled, title: node.title || "", text: node.textContent.trim() } : { present: false, disabled: true, title: "", text: "" };
        };
        const geoButton = action => {
            const nodes = [...document.querySelectorAll("[data-geology-action]")];
            const node = nodes.find(item => item.dataset.geologyAction === action);
            return node ? { present: true, disabled: node.disabled, title: node.title || "", text: node.textContent.trim() } : { present: false, disabled: true, title: "", text: "" };
        };
        const deposit = document.querySelector("[data-geology-deposit]");
        return {
            treeTile: survey?.dataset.treeVegetationTile || null,
            treeWood: survey?.dataset.treeVegetation || null,
            fell: button("fell"), plant: button("plant"),
            plantSpecies: document.querySelector(".tree-survey [data-tree-plant-species]")?.value || null,
            treeResult: document.querySelector("[data-tree-result]")?.textContent?.trim() || "",
            geologyTile: geo?.dataset.geologyTile || null,
            deposit: deposit ? {
                resource: deposit.dataset.geologyDeposit || null,
                verified: deposit.dataset.geologyVerified === "1",
                remaining: Number(deposit.dataset.geologyRemaining || 0),
            } : null,
            prospect: geoButton("prospect"), mine: geoButton("mine"),
            geologyResult: document.querySelector("[data-geology-result]")?.textContent?.trim() || "",
        };
    });
}

async function stepSurvey(direction = 1) {
    await clearEvents();
    const before = await page.evaluate(() => document.querySelector(".tree-survey")?.dataset.treeVegetationTile || "");
    await page.locator(`[data-transition-survey-step="${direction}"]`).first().click({ timeout: 10000 });
    await page.waitForFunction(previous => {
        const tile = document.querySelector(".tree-survey")?.dataset.treeVegetationTile || "";
        return tile && tile !== previous;
    }, before, { timeout: 20000 }).catch(() => {});
    await page.waitForTimeout(520);
    return readExploreSurvey();
}

// ── building helpers ───────────────────────────────────────────

async function findBuildSpot(type) {
    return page.evaluate(async type => {
        const [{ state }, { canPlaceBuilding }] = await Promise.all([
            import("./js/core/state.js"), import("./js/systems/construction.js"),
        ]);
        const rect = document.querySelector("#canvas").getBoundingClientRect();
        const centerX = rect.left + rect.width * 0.5;
        const centerY = rect.top + rect.height * 0.48;
        let best = null;
        for (let x = 0; x < Number(state.worldW); x++) {
            for (let y = 0; y < Number(state.worldH); y++) {
                if (!state.explored?.[x]?.[y]) continue;
                if (!canPlaceBuilding(type, x, y).ok) continue;
                const screenX = (x + 0.5) * 48 * state.zoom - state.camera.x + rect.left;
                const screenY = (y + 0.5) * 48 * state.zoom - state.camera.y + rect.top;
                if (screenX < rect.left + 40 || screenX > rect.right - 40 || screenY < rect.top + 60 || screenY > rect.bottom - 100) continue;
                const distance = Math.hypot(screenX - centerX, screenY - centerY);
                if (!best || distance < best.distance) best = { x, y, screenX, screenY, distance };
            }
        }
        return best;
    }, type);
}

async function placeBuilding(type, category) {
    await clearEvents();
    await page.locator("#build-open-btn").click({ timeout: 10000 });
    await page.locator("#build-modal").waitFor({ state: "visible", timeout: 5000 });
    await page.locator(`[data-build-category="${category}"]`).click();
    const option = page.locator(`[data-build-type="${type}"]`);
    await option.waitFor({ state: "visible", timeout: 5000 });
    await option.click();
    await waitUntil(async type => Number((await import("./js/core/state.js")).state.directBuildType) === type, type, 5000);
    const spot = await findBuildSpot(type);
    if (!spot) throw new Error("No visible legal site for building " + type);
    await page.mouse.click(spot.screenX, spot.screenY);
    await waitUntil(async type => {
        const { state } = await import("./js/core/state.js");
        return state.entities.some(entity => !entity.dead && entity.type === type && entity.construction);
    }, type, 6000);
    await page.keyboard.press("Escape");
    await page.waitForTimeout(200);
    const site = await page.evaluate(async type => {
        const { state } = await import("./js/core/state.js");
        const entity = state.entities.filter(item => !item.dead && item.type === type && item.construction).at(-1);
        return entity ? { id: entity.id, x: entity.x, y: entity.y, stage: Number(entity.construction.stage) } : null;
    }, type);
    return { spot, site };
}

async function waitConstructionComplete(id, timeout = 90000) {
    const started = Date.now();
    let last = null;
    while (Date.now() - started < timeout) {
        // Realm events pause the simulation; close any open dialog so builders
        // and carriers keep working while the site is awaited.
        await clearEvents();
        last = await page.evaluate(async id => {
            const { state } = await import("./js/core/state.js");
            const entity = state.entities.find(item => item.id === id);
            if (!entity) return { missing: true };
            return {
                id, dead: Boolean(entity.dead), x: entity.x, y: entity.y,
                stage: entity.construction ? Number(entity.construction.stage) : 3,
                reason: entity.construction?.reason || "COMPLETE",
                percent: entity.construction ? Number(entity.construction.progress) || 0 : 100,
                tick: Number(state.tick) || 0,
            };
        }, id);
        if (last.missing || last.dead || last.stage >= 3) return { ...last, waitedMs: Date.now() - started };
        await page.waitForTimeout(1500);
    }
    return { ...(last || {}), timedOut: true, waitedMs: Date.now() - started };
}

async function demolishBuildingByClick(id, tile) {
    await clearEvents();
    if (!(await page.locator("#workshop-panel").isVisible().catch(() => false))) {
        await clearEvents();
        await page.locator("#workshop-open-btn").click({ timeout: 10000 });
        await page.locator("#workshop-panel").waitFor({ state: "visible", timeout: 5000 });
    }
    const screen = await page.evaluate(async ({ x, y }) => {
        const { state } = await import("./js/core/state.js");
        const rect = document.querySelector("#canvas").getBoundingClientRect();
        return {
            screenX: (x + 0.5) * 48 * state.zoom - state.camera.x + rect.left,
            screenY: (y + 0.5) * 48 * state.zoom - state.camera.y + rect.top,
        };
    }, tile);
    await page.mouse.click(screen.screenX, screen.screenY);
    await waitUntil(async id => (await import("./js/core/state.js")).state.selectedBuildingId === id, id, 5000);
    const demolish = page.locator('[data-build-action="demolish"]');
    await demolish.waitFor({ state: "visible", timeout: 5000 });
    check(await demolish.isEnabled(), "Demolish button must be enabled for the selected completed building " + id);
    await demolish.click();
    await waitUntil(async id => {
        const { state } = await import("./js/core/state.js");
        return Boolean(state.entities.find(entity => entity.id === id)?.dead);
    }, id, 6000);
    const toast = await page.locator("#action-toast").innerText().catch(() => "");
    await page.locator("#workshop-close").click();
    await page.locator("#workshop-panel").waitFor({ state: "hidden", timeout: 5000 });
    return { toast };
}

// ── road helpers ───────────────────────────────────────────────

async function findFrontierRoadTarget() {
    return page.evaluate(async () => {
        const [{ state }, { isExploredAt, isWaterAt }, { getRoadAt }] = await Promise.all([
            import("./js/core/state.js"), import("./js/world/world.js"), import("./js/systems/roads.js"),
        ]);
        const rect = document.querySelector("#canvas").getBoundingClientRect();
        const cellPx = 48 * (Number(state.zoom) || 1);
        const cx = (state.camera.x + rect.width / 2) / cellPx;
        const cy = (state.camera.y + rect.height / 2) / cellPx;
        const centerX = rect.left + rect.width * 0.5;
        const centerY = rect.top + rect.height * 0.46;
        const W = Number(state.worldW), H = Number(state.worldH);
        let best = null;
        for (let radius = 0; radius < 90 && !best; radius++) {
            for (let x = Math.floor(cx) - radius; x <= Math.floor(cx) + radius; x++) {
                for (let y = Math.floor(cy) - radius; y <= Math.floor(cy) + radius; y++) {
                    if (radius > 0 && Math.abs(x - Math.floor(cx)) !== radius && Math.abs(y - Math.floor(cy)) !== radius) continue;
                    if (x >= 0 && y >= 0 && x < W && y < H) continue;
                    if (!isExploredAt(x, y) || isWaterAt(x + 0.5, y + 0.5) || getRoadAt(x, y)) continue;
                    const screenX = (x + 0.5) * cellPx - state.camera.x + rect.left;
                    const screenY = (y + 0.5) * cellPx - state.camera.y + rect.top;
                    if (screenX < rect.left + 40 || screenX > rect.right - 40 || screenY < rect.top + 70 || screenY > rect.bottom - 110) continue;
                    const distance = Math.hypot(screenX - centerX, screenY - centerY);
                    if (!best || distance < best.distance) {
                        best = { x, y, screenX, screenY, cx: Math.floor(x / 32), cy: Math.floor(y / 32), key: Math.floor(x / 32) + "," + Math.floor(y / 32), distance };
                    }
                }
            }
        }
        return best;
    });
}

async function placeDirtRoads(targets) {
    await clearEvents();
    await page.locator("#build-open-btn").click({ timeout: 10000 });
    await page.locator("#build-modal").waitFor({ state: "visible", timeout: 5000 });
    await page.locator('[data-build-category="roads"]').click();
    await page.locator('[data-road-type="dirt"]').click();
    await page.locator("#build-modal").waitFor({ state: "hidden", timeout: 5000 });
    await page.locator("#road-build-cancel").waitFor({ state: "visible", timeout: 5000 });
    const placed = [];
    for (const target of targets) {
        await page.mouse.click(target.screenX, target.screenY);
        await waitUntil(async ({ x, y }) => {
            const { getRoadAt } = await import("./js/systems/roads.js");
            return getRoadAt(x, y)?.type === "dirt";
        }, { x: target.x, y: target.y }, 5000);
        const type = await page.evaluate(async ({ x, y }) => {
            const { getRoadAt } = await import("./js/systems/roads.js");
            return getRoadAt(x, y)?.type || null;
        }, { x: target.x, y: target.y });
        check(type === "dirt", `road placement click at ${target.x},${target.y} did not create a dirt road (found ${type})`);
        if (type === "dirt") placed.push({ x: target.x, y: target.y, key: `${target.x}:${target.y}`, chunkKey: `${Math.floor(target.x / 32)},${Math.floor(target.y / 32)}`, type });
        await page.waitForTimeout(160);
    }
    await page.keyboard.press("Escape");
    await page.locator("#road-build-cancel").waitFor({ state: "hidden", timeout: 5000 });
    return placed;
}

async function findMultiChunkRoadTargets(minChunks = 3) {
    return page.evaluate(async () => {
        const [{ state }, { isExploredAt, isWaterAt }, { getRoadAt }] = await Promise.all([
            import("./js/core/state.js"), import("./js/world/world.js"), import("./js/systems/roads.js"),
        ]);
        const { BUILDING_SIZE } = await import("./js/core/config.js");
        const rect = document.querySelector("#canvas").getBoundingClientRect();
        const cellPx = 48 * (Number(state.zoom) || 1);
        const left = state.camera.x / cellPx, top = state.camera.y / cellPx;
        const right = (state.camera.x + rect.width) / cellPx, bottom = (state.camera.y + rect.height) / cellPx;
        const centerX = rect.left + rect.width * 0.5;
        const centerY = rect.top + rect.height * 0.46;
        const safeLeft = rect.left + rect.width * 0.18, safeRight = rect.right - rect.width * 0.18;
        const safeTop = rect.top + rect.height * 0.24, safeBottom = rect.bottom - rect.height * 0.16;
        const occupied = (x, y) => state.entities.some(entity => {
            if (entity.dead || !entity.isBuilding?.()) return false;
            const size = BUILDING_SIZE[entity.type] || { w: 1, h: 1 };
            const scale = Math.max(0.25, Math.min(6, Number(entity.footprintScale) || 1));
            return Math.abs(x + 0.5 - (entity.x + 0.5)) < size.w * scale / 2 && Math.abs(y + 0.5 - (entity.y + 0.5)) < size.h * scale / 2;
        });
        const W = Number(state.worldW), H = Number(state.worldH);
        const frontier = [], legacy = [];
        for (let x = Math.floor(left) - 1; x <= Math.ceil(right) + 1; x++) {
            for (let y = Math.floor(top) - 1; y <= Math.ceil(bottom) + 1; y++) {
                if (!isExploredAt(x, y) || isWaterAt(x + 0.5, y + 0.5) || getRoadAt(x, y) || occupied(x, y)) continue;
                const screenX = (x + 0.5) * cellPx - state.camera.x + rect.left;
                const screenY = (y + 0.5) * cellPx - state.camera.y + rect.top;
                if (screenX < safeLeft || screenX > safeRight || screenY < safeTop || screenY > safeBottom) continue;
                const entry = { x, y, screenX, screenY, cx: Math.floor(x / 32), cy: Math.floor(y / 32), key: Math.floor(x / 32) + "," + Math.floor(y / 32), distance: Math.hypot(screenX - centerX, screenY - centerY) };
                if (x >= 0 && y >= 0 && x < W && y < H) legacy.push(entry); else frontier.push(entry);
            }
        }
        const pick = (list, chosen, limit) => {
            for (const entry of list.sort((a, b) => a.distance - b.distance)) {
                if (chosen.length >= limit) break;
                if (chosen.some(item => item.key === entry.key)) continue;
                chosen.push(entry);
            }
        };
        const chosen = [];
        pick(frontier, chosen, 4);
        if (chosen.length < 3) pick(legacy, chosen, 4);
        return chosen;
    });
}

async function placeFrontierRoadAndCheck() {
    const target = await findFrontierRoadTarget();
    check(Boolean(target), "could not find an explored dry frontier tile for the road");
    if (!target) return null;
    const placed = await placeDirtRoads([target]);
    const road = placed[0] || null;
    if (road) {
        const snapshot = await createSnapshotHeader();
        const indexed = snapshot.chunkKeys.includes(road.chunkKey);
        check(indexed, `road chunk ${road.chunkKey} is not in the saved chunk index`);
        return { ...road, indexed, screenX: target.screenX, screenY: target.screenY };
    }
    return null;
}

// ── main ───────────────────────────────────────────────────────

try {
    await launchPersistent();
    await startRealm();
    await setSpeed4();
    const worldHeader = await createSnapshotHeader();
    const initialWorldId = worldHeader.worldId;
    record.world = {
        worldId: initialWorldId, initialChunks: worldHeader.counts?.chunks ?? null,
        initialIndexHash: worldHeader.indexHash, limits: worldHeader.limits,
    };
    say("realm founded", JSON.stringify({ worldId: initialWorldId, chunks: worldHeader.counts?.chunks, limits: worldHeader.limits }));

    // ── 1. Playthrough: trees, deposit, water, buildings, settlement ──
    const playthroughStarted = Date.now();
    await openCommandTab("explore");
    await page.locator(".tree-survey [data-tree-vegetation-action]").first().waitFor({ state: "attached", timeout: 40000 });
    await page.locator("[data-geology-action]").first().waitFor({ state: "attached", timeout: 40000 });

    // 1.1 Cut and plant trees on a real surveyed forest parcel.
    let survey = await readExploreSurvey();
    for (let attempt = 0; attempt < 16 && (survey.fell.disabled || !survey.treeTile); attempt++) survey = await stepSurvey(1);
    check(Boolean(survey.treeTile) && !survey.fell.disabled, `expected a surveyed forest parcel with an enabled FELL action, got ${JSON.stringify(survey.fell)} at ${survey.treeTile}`);
    const treeKey = survey.treeTile;
    const treeTileKey = treeKey.replace(":", ":");
    let fellClicks = 0;
    let lastFellResult = null;
    for (let attempt = 0; attempt < 5; attempt++) {
        survey = await readExploreSurvey();
        if (!survey.plant.disabled) break;
        if (survey.fell.disabled) break;
        const beforeCount = await page.evaluate(async () => {
            const { state } = await import("./js/core/state.js");
            return Number(state.treeVegetation?.felled) || 0;
        });
        await clearEvents();
        await page.locator('.tree-survey [data-tree-vegetation-action="fell"]').first().click({ timeout: 10000 });
        await waitUntil(async before => {
            const { state } = await import("./js/core/state.js");
            return (Number(state.treeVegetation?.felled) || 0) > before;
        }, beforeCount, 5000);
        fellClicks += 1;
        await page.waitForTimeout(650);
        lastFellResult = await page.evaluate(async key => {
            const { state } = await import("./js/core/state.js");
            const record = state.treeVegetation?.tiles?.[key];
            return {
                lastResult: state.treeVegetation?.lastResult || null,
                felled: (record?.felled || []).map(entry => ({ species: entry.species, amount: entry.amount, label: entry.label })),
            };
        }, treeKey);
    }
    survey = await readExploreSurvey();
    check(fellClicks >= 1 && fellClicks <= 4, `tree felling must take one to four real clicks before a clearing opens (took ${fellClicks})`);
    check(Boolean(lastFellResult?.lastResult?.ok), `last felling must report success: ${JSON.stringify(lastFellResult?.lastResult)}`);
    check(!survey.plant.disabled, `PLANT must be enabled once the felled parcel falls below the restorable fill: ${survey.plant.title}`);
    let plantedResult = null;
    if (!survey.plant.disabled) {
        if (survey.plantSpecies !== null) {
            await page.locator(".tree-survey [data-tree-plant-species]").first().selectOption({ index: 0 }).catch(() => {});
        }
        const plantedBefore = await page.evaluate(async () => Number((await import("./js/core/state.js")).state.treeVegetation?.planted) || 0);
        await clearEvents();
        await page.locator('.tree-survey [data-tree-vegetation-action="plant"]').first().click({ timeout: 10000 });
        await waitUntil(async before => {
            const { state } = await import("./js/core/state.js");
            return (Number(state.treeVegetation?.planted) || 0) > before;
        }, plantedBefore, 6000);
        await page.waitForTimeout(650);
        plantedResult = await page.evaluate(async () => {
            const { state } = await import("./js/core/state.js");
            return state.treeVegetation?.lastResult || null;
        });
        check(Boolean(plantedResult?.ok) && plantedResult.action === "plant", `PLANT must succeed through the visible action: ${JSON.stringify(plantedResult)}`);
        const afterPlant = await readExploreSurvey();
        check(/planted|seedlings|stock/i.test(afterPlant.treeResult || plantedResult?.message || ""), "tree result must describe the planting");
    }
    const treeRecord = await page.evaluate(async key => {
        const { state } = await import("./js/core/state.js");
        const record = state.treeVegetation?.tiles?.[key];
        return record ? {
            felled: (record.felled || []).map(entry => ({ species: entry.species, label: entry.label, amount: entry.amount })),
            planted: (record.planted || []).map(entry => ({ species: entry.species, label: entry.label, count: entry.count })),
        } : null;
    }, treeKey);
    const fellSpecies = treeRecord?.felled?.[0]?.species || lastFellResult?.lastResult?.tree?.species || null;
    const plantTargetKey = plantedResult ? `${plantedResult.x}:${plantedResult.y}` : null;
    const plantRecords = await page.evaluate(async key => {
        if (!key) return [];
        const { state } = await import("./js/core/state.js");
        const record = state.treeVegetation?.tiles?.[key];
        return (record?.planted || []).map(entry => ({ species: entry.species, label: entry.label, count: entry.count }));
    }, plantTargetKey);
    const plantedSpecies = plantRecords.at(-1)?.species || plantedResult?.species || null;
    const plantedCount = Number(plantRecords.at(-1)?.count) || 0;
    check(Boolean(fellSpecies), "the tree ledger must record the felled species");
    check(Boolean(plantedSpecies) && plantedCount > 0, "the tree ledger must record the planted cohort");
    record.playthrough = record.playthrough || {};
    record.playthrough.trees = {
        tile: treeKey, fellClicks, fellSpecies,
        felled: treeRecord?.felled || [], plantEnabled: !survey.plant.disabled,
        planted: plantRecords, plantedResult,
    };

    // 1.2 Harvest a real deposit to exhaustion through PROSPECT + MINE.
    survey = await readExploreSurvey();
    for (let attempt = 0; attempt < 18; attempt++) {
        if (survey.deposit && !survey.deposit.verified && !survey.prospect.disabled && survey.deposit.remaining > 0 && survey.deposit.remaining <= 90) break;
        survey = await stepSurvey(1);
    }
    check(Boolean(survey.deposit) && !survey.prospect.disabled, `expected a reachable unprospected deposit with a modest reserve, got ${JSON.stringify(survey.deposit)} at ${survey.geologyTile}`);
    const geologyKey = survey.geologyTile;
    const geologyReserve = survey.deposit?.remaining || 0;
    let prospectClicked = false;
    if (geologyKey && survey.deposit && !survey.prospect.disabled) {
        await clearEvents();
        await page.locator('[data-geology-action="prospect"]').first().click({ timeout: 10000 });
        await page.waitForFunction(() => document.querySelector("[data-geology-deposit]")?.dataset.geologyVerified === "1", null, { timeout: 6000 });
        prospectClicked = true;
    }
    let mineClicks = 0;
    let geologyResult = null;
    survey = await readExploreSurvey();
    while (mineClicks < 30 && survey.mine.present && !survey.mine.disabled && survey.deposit?.remaining > 0) {
        const beforeRemaining = survey.deposit.remaining;
        await clearEvents();
        await page.locator('[data-geology-action="mine"]').first().click({ timeout: 10000 });
        await page.waitForFunction(previous => {
            const node = document.querySelector("[data-geology-deposit]");
            return node && Number(node.dataset.geologyRemaining || 0) < previous;
        }, beforeRemaining, { timeout: 6000 }).catch(() => {});
        mineClicks += 1;
        await page.waitForTimeout(220);
        survey = await readExploreSurvey();
    }
    geologyResult = await page.evaluate(async key => {
        const { state } = await import("./js/core/state.js");
        const record = state.geology?.tiles?.[key];
        return {
            lastResult: state.geology?.lastResult || null,
            record: record ? {
                mapped: Boolean(record.mapped), prospected: Boolean(record.prospected), mined: Number(record.mined) || 0,
                exhausted: Boolean(record.exhausted), works: Boolean(record.works), scar: Number(record.scar) || 0,
            } : null,
            totalMined: Number(state.geology?.mined) || 0,
        };
    }, geologyKey);
    check(prospectClicked, "prospection must be possible through the visible PROSPECT button");
    check(mineClicks >= 1 && mineClicks < 30, `deposit exhaustion must finish through visible MINE clicks (took ${mineClicks})`);
    check(survey.deposit?.remaining === 0 && survey.mine.disabled, `deposit must finish exhausted and disable MINE: ${JSON.stringify({ deposit: survey.deposit, mine: survey.mine })}`);
    check(geologyResult?.record?.exhausted === true && Number(geologyResult.record.mined) >= geologyReserve,
        `geology ledger must record the exhausted deposit: ${JSON.stringify(geologyResult?.record)}`);
    record.playthrough.geology = {
        tile: geologyKey, resource: survey.deposit?.resource || null, reserve: geologyReserve,
        prospectClicked, mineClicks, finalDeposit: survey.deposit, finalMine: survey.mine,
        result: geologyResult?.lastResult, record: geologyResult?.record, totalMined: geologyResult?.totalMined,
    };

    // 1.3 Redirect water with a real irrigation channel, then set its full mode.
    await clearEvents();
    await page.locator('#command-modal [data-command-tab="water"]').click({ timeout: 10000 });
    await page.locator("[data-water-section]").waitFor({ state: "visible", timeout: 30000 });
    await page.locator("[data-water-survey]").waitFor({ state: "visible", timeout: 30000 });
    await page.waitForFunction(() => document.querySelectorAll('[data-water-panel="overview"] [data-water-action="build"]').length === 12, null, { timeout: 30000 });
    const waterBefore = await page.evaluate(() => {
        const survey = document.querySelector("[data-water-section] [data-water-survey]");
        const button = document.querySelector('[data-water-panel="overview"] [data-water-action="build"][data-water-work="irrigation"]');
        return {
            x: Number(survey?.dataset.waterX), y: Number(survey?.dataset.waterY), type: survey?.dataset.waterSurvey || null,
            irrigationDisabled: button ? button.disabled : true, irrigationTitle: button?.title || "",
        };
    });
    check(!waterBefore.irrigationDisabled, `the opening water survey must allow an irrigation channel: ${waterBefore.irrigationTitle}`);
    const waterKey = `${waterBefore.x}:${waterBefore.y}`;
    let waterBuildResult = "";
    if (!waterBefore.irrigationDisabled) {
        await clearEvents();
        await page.locator('[data-water-panel="overview"] [data-water-action="build"][data-water-work="irrigation"]').click({ timeout: 10000 });
        await waitUntil(async key => Boolean((await import("./js/core/state.js")).state.water?.tiles?.[key]?.works?.irrigation), waterKey, 8000);
        await page.waitForTimeout(450);
        const waterBuildInfo = await page.evaluate(async () => {
            const { state } = await import("./js/core/state.js");
            return { lastResult: state.water?.lastResult || null, domText: document.querySelector("[data-water-result]")?.textContent?.trim() || "" };
        });
        waterBuildResult = waterBuildInfo.lastResult?.message || waterBuildInfo.domText;
        check(/irrigation channel raised/i.test(waterBuildResult), `water build result must confirm the irrigation channel: ${waterBuildResult}`);
    }
    await clearEvents();
    await page.locator('#command-modal [data-water-tab="works"]').click({ timeout: 10000 });
    await page.locator('[data-water-section] [data-water-panel="works"]').waitFor({ state: "visible", timeout: 15000 });
    const modeButton = page.locator('[data-water-action="mode"][data-water-work="irrigation"][data-water-mode="full"]').first();
    let modeClicked = false;
    if (await modeButton.count()) {
        const active = await modeButton.evaluate(el => el.classList.contains("is-active"));
        if (!active) {
            const disabled = await modeButton.isDisabled();
            if (!disabled) {
                await clearEvents();
                await modeButton.click({ timeout: 10000 });
                await waitUntil(async key => {
                    const { state } = await import("./js/core/state.js");
                    return state.water?.tiles?.[key]?.works?.irrigation?.mode === "full";
                }, waterKey, 6000);
                modeClicked = true;
            }
        }
    }
    const waterAfter = await page.evaluate(async key => {
        const { state } = await import("./js/core/state.js");
        const tile = state.water?.tiles?.[key];
        return {
            lastResult: state.water?.lastResult || null,
            tile: tile ? {
                drained: Boolean(tile.drained), restored: Boolean(tile.restored),
                works: Object.fromEntries(Object.entries(tile.works || {}).map(([id, work]) => [id, { level: work.level, mode: work.mode, condition: work.condition }])),
            } : null,
            history: (state.water?.history || []).slice(-4).map(entry => ({ action: entry.action, x: entry.x, y: entry.y, label: entry.label, note: entry.note })),
        };
    }, waterKey);
    check(Boolean(waterAfter.tile?.works?.irrigation), `water ledger must record the irrigation channel at ${waterKey}: ${JSON.stringify(waterAfter.tile)}`);
    check(waterAfter.tile?.works?.irrigation?.mode === "full", `irrigation channel full mode must be recorded (mode=${waterAfter.tile?.works?.irrigation?.mode})`);
    record.playthrough.water = {
        tile: waterKey, type: waterBefore.type, buildResult: waterBuildResult, modeClicked,
        mode: waterAfter.tile?.works?.irrigation?.mode || null, lastResult: waterAfter.lastResult, tileState: waterAfter.tile, history: waterAfter.history,
    };
    await clearEvents();
    await page.locator("#command-close").click({ timeout: 10000 });
    await page.locator("#command-modal").waitFor({ state: "hidden", timeout: 5000 }).catch(() => {});
    await clearEvents();

    // 1.4 Place a tent, let it finish, then destroy it through the workshop.
    await setSpeed4();
    const tentPlaced = await placeBuilding(60, "housing");
    check(Boolean(tentPlaced.site?.id), "tent placement must open a real construction site");
    const tentFinished = await waitConstructionComplete(tentPlaced.site.id, 60000);
    check(tentFinished.stage >= 3 && !tentFinished.dead && !tentFinished.timedOut,
        `tent must complete through normal delivery and builders: ${JSON.stringify(tentFinished)}`);
    const tentDemolished = await demolishBuildingByClick(tentPlaced.site.id, { x: tentPlaced.site.x, y: tentPlaced.site.y });
    const tentAlive = await page.evaluate(async id => {
        const { state } = await import("./js/core/state.js");
        return state.entities.some(entity => entity.id === id && !entity.dead);
    }, tentPlaced.site.id);
    check(tentAlive === false, "the demolished tent must be gone from the realm");
    record.playthrough.tent = {
        id: tentPlaced.site.id, spot: tentPlaced.spot, site: tentPlaced.site,
        completed: tentFinished, demolished: tentDemolished, aliveAfterDemolish: tentAlive,
    };

    // 1.5 Found a new settlement by completing a Town Hall.
    const seatsBefore = await page.evaluate(async () => (await import("./js/core/state.js")).state.settlements?.seats?.length || 0);
    const townHallPlaced = await placeBuilding(73, "civic");
    check(Boolean(townHallPlaced.site?.id), "Town Hall placement must open a real construction site");
    const townHallFinished = await waitConstructionComplete(townHallPlaced.site.id, 90000);
    check(townHallFinished.stage >= 3 && !townHallFinished.dead && !townHallFinished.timedOut,
        `Town Hall must complete through normal carriers and builders: ${JSON.stringify(townHallFinished)}`);
    const seatAfter = await page.evaluate(async () => {
        const { state } = await import("./js/core/state.js");
        return (state.settlements?.seats || []).map(seat => ({
            buildingId: seat.buildingId, name: seat.name, x: seat.x, y: seat.y, foundedYear: seat.foundedYear,
        }));
    });
    const newSeat = seatAfter.find(seat => seat.buildingId === "seat:" + townHallPlaced.site.id) || seatAfter.find(seat => seat.name !== "Crown Keep") || null;
    check(seatAfter.length > seatsBefore, `completing the Town Hall must found a new settlement seat (${seatsBefore} -> ${seatAfter.length})`);
    check(Boolean(newSeat), `the new Town Hall must be registered as a chartered seat: ${JSON.stringify(seatAfter)}`);
    record.playthrough.settlement = {
        seatsBefore, townHallId: townHallPlaced.site.id, spot: townHallPlaced.spot, site: townHallPlaced.site,
        completed: townHallFinished, seatsAfter: seatAfter, foundedSeat: newSeat,
    };
    await clearEvents();
    await screenshot("04-settlement.png");

    // Update expectations from the real playthrough.
    const afterPlaythrough = await readFingerprint();
    expected.worldId = initialWorldId;
    expected.terrainVersion = afterPlaythrough.terrainVersion;
    expected.generatorVersion = afterPlaythrough.generatorVersion;
    expected.worldOptions = afterPlaythrough.worldOptions;
    expected.seats = afterPlaythrough.seats.slice();
    expected.townHallId = townHallPlaced.site.id;
    expected.tentId = tentPlaced.site.id;
    expected.deadBuildingIds = [tentPlaced.site.id];
    expected.roads = {};
    expected.treeKey = plantTargetKey || treeKey;
    expected.treeFelledSpecies = fellSpecies;
    expected.treeFelledCount = fellClicks;
    expected.treePlantedSpecies = plantedSpecies;
    expected.treePlantedCount = plantedCount;
    expected.geologyKey = geologyKey;
    expected.geologyMined = Number(geologyResult?.record?.mined) || 0;
    expected.geologyReserve = geologyReserve;
    expected.waterKey = waterKey;
    expected.waterWorks = "irrigation";
    expected.waterMode = "full";
    record.playthrough.fingerprint = {
        tick: afterPlaythrough.tick, year: afterPlaythrough.year,
        seats: afterPlaythrough.seats, roads: afterPlaythrough.roads,
        treeTiles: afterPlaythrough.treeTiles, geologyTiles: afterPlaythrough.geologyTiles, waterTiles: afterPlaythrough.waterTiles,
        frontierChunks: afterPlaythrough.frontierChunks,
    };
    verifyPlayerChanges("after playthrough", afterPlaythrough);
    phase("playthrough", playthroughStarted, {
        treeTile: treeKey, treeFellClicks: fellClicks, plantTarget: plantTargetKey, geologyTile: geologyKey, mineClicks,
        waterTile: waterKey, tentId: tentPlaced.site.id, townHallId: townHallPlaced.site.id, newSeat: newSeat?.name || null,
    });

    // ── 2. Discover the frontier and build a road there ────────────
    const frontierStarted = Date.now();
    await clearEvents();
    await focusMap();
    await page.keyboard.press("1");
    await waitZoomSettled();
    await waitMapIdle();
    await waitStreamingSettled();
    const beforePan = await readStreamer();
    await pressKeys("d", 26, 55);
    await waitMapIdle();
    const frontierSettled = await waitStreamingSettled(60000);
    check(frontierSettled.settled, `frontier pan must settle streaming: ${JSON.stringify({ queue: frontierSettled.queue, inFlight: frontierSettled.inFlight })}`);
    const frontierRoad = await placeFrontierRoadAndCheck();
    check(Boolean(frontierRoad), "the playthrough must place a road in a discovered frontier chunk");
    if (frontierRoad) expected.roads[frontierRoad.key] = "dirt";
    expected.minFrontierChunks = Math.max(expected.minFrontierChunks, frontierSettled.frontierChunks || 0);
    let terrainBefore = null;
    try { terrainBefore = await terrainIdentitySnapshot(); } catch (error) { record.terrainIdentityError = String(error?.message || error); }
    await screenshot("05-frontier-road.png");
    record.playthrough.frontier = {
        beforePan: { center: beforePan.center, frontierChunks: beforePan.frontierChunks, explored: beforePan.explored },
        afterPan: {
            center: frontierSettled.center, frontierChunks: frontierSettled.frontierChunks, explored: frontierSettled.explored,
            settled: frontierSettled.settled, settleMs: frontierSettled.settleMs, queue: frontierSettled.queue, inFlight: frontierSettled.inFlight,
            durable: frontierSettled.durable,
        },
        road: frontierRoad,
    };
    phase("frontier discovery + road", frontierStarted, {
        frontierChunks: frontierSettled.frontierChunks, explored: frontierSettled.explored, road: frontierRoad && frontierRoad.key,
    });
    check(frontierSettled.frontierChunks > beforePan.frontierChunks, `frontier pan must discover new chunks (${beforePan.frontierChunks} -> ${frontierSettled.frontierChunks})`);
    check(frontierSettled.explored > 0, "frontier pan must explore tiles");

    // ── 3. Leave changed chunks far out of view and prove unload autosave lands ──
    const unloadStarted = Date.now();
    const metaBeforeUnload = await quickMeta(initialWorldId);
    const localBeforeUnload = await readLocalSave({ roads: Object.keys(expected.roads), treeKey: expected.treeKey, geologyKey: expected.geologyKey, waterKey: expected.waterKey });
    const chunkStatsBeforeHome = frontierSettled.chunkStats || {};
    await focusMap();
    await page.keyboard.press("Home");
    await waitMapIdle();
    await waitZoomSettled();
    await waitStreamingSettled(60000);
    const frontierChunkKey = frontierRoad?.chunkKey || null;
    const frontierView = frontierChunkKey ? await chunkVisibility(frontierChunkKey) : null;
    const afterHome = await readStreamer();
    check(Boolean(frontierView) && frontierView.overlaps === false, `frontier chunk ${frontierChunkKey} must be far outside the visible area after Home: ${JSON.stringify(frontierView)}`);
    let unloadAutosave = null;
    {
        const started = Date.now();
        let lastQuick = null, lastLocal = null;
        while (Date.now() - started < 50000) {
            await clearEvents();
            lastQuick = await quickMeta(initialWorldId);
            lastLocal = await readLocalSave({ roads: Object.keys(expected.roads), treeKey: expected.treeKey, geologyKey: expected.geologyKey, waterKey: expected.waterKey });
            const meta = lastQuick.meta;
            const advanced = meta && (Number(meta.revision) > Number(metaBeforeUnload.meta?.revision || 0)
                || Number(meta.savedAt) > Number(metaBeforeUnload.meta?.savedAt || 0));
            const localAdvanced = lastLocal && Number(lastLocal.tick) > Number(localBeforeUnload?.tick || 0);
            const roadPresent = frontierRoad ? lastLocal?.roadStates?.[frontierRoad.key] === "dirt" : true;
            if (advanced && localAdvanced && roadPresent && lastQuick.journal === 0 && lastQuick.staging === 0
                && lastQuick.chunks === Number(meta.count) && Number(meta.count) === (meta.chunkKeys?.length || 0)) {
                unloadAutosave = {
                    landed: true, waitedMs: Date.now() - started,
                    metaBefore: metaBeforeUnload.meta, metaAfter: meta,
                    localBefore: localBeforeUnload, localAfter: lastLocal,
                    chunkStats: afterHome.chunkStats, frontierView,
                    indexHashMatched: meta.indexHash === lastLocal?.indexHash,
                    persist: await persistFlush(),
                };
                break;
            }
            await page.waitForTimeout(500);
        }
        if (!unloadAutosave) {
            unloadAutosave = {
                landed: false, waitedMs: Date.now() - started, metaBefore: metaBeforeUnload.meta, metaAfter: lastQuick?.meta || null,
                localBefore: localBeforeUnload, localAfter: lastLocal, chunkStats: afterHome.chunkStats, frontierView,
            };
            failures.push("unload autosave did not land after leaving the frontier chunk out of view");
        }
    }
    check(unloadAutosave?.landed === true && unloadAutosave?.localAfter?.roadStates?.[frontierRoad?.key] === "dirt",
        "unload autosave must land in both localStorage and IndexedDB with the frontier road");
    check(unloadAutosave?.indexHashMatched === true, `unload autosave chunk commit must match the stored snapshot indexHash (${unloadAutosave?.metaAfter?.indexHash} vs ${unloadAutosave?.localAfter?.indexHash})`);
    record.autosave.unloadAfterPlaythrough = unloadAutosave;
    phase("unload autosave after leaving chunk", unloadStarted, {
        landed: unloadAutosave?.landed, waitedMs: unloadAutosave?.waitedMs, outsideView: frontierView?.overlaps === false,
        indexHashMatched: unloadAutosave?.indexHashMatched === true,
        revision: [unloadAutosave?.metaBefore?.revision ?? null, unloadAutosave?.metaAfter?.revision ?? null],
    });

    // ── 4. Flow (a): save and reload immediately ───────────────────
    const flowAStarted = Date.now();
    const failuresBeforeA = failures.length;
    await clearEvents();
    await pauseRealm();
    const preSaveSnapshot = await createSnapshotHeader();
    const preSaveFingerprint = await readFingerprint();
    expected.minFrontierChunks = Math.max(expected.minFrontierChunks, preSaveFingerprint.frontierChunks);
    const auditBeforeSave = await auditStore(initialWorldId, "before-flow-a-save");
    const saveButton = page.locator("#save-btn:visible").first();
    const saveControl = (await saveButton.count()) ? saveButton : page.locator('[data-kac-dock-action="save"]:visible').first();
    await saveControl.click();
    await page.waitForFunction(() => /LAST SAVED/.test(document.querySelector("#save-status")?.textContent || ""), null, { timeout: 8000 }).catch(() => {});
    const saved = await waitPersistedFor({ worldId: initialWorldId, indexHash: preSaveSnapshot.indexHash, timeout: 30000 });
    check(!saved.timedOut, `manual save must commit the snapshot index hash to IndexedDB: ${JSON.stringify(saved.quick?.meta)}`);
    const auditAfterSave = await auditStore(initialWorldId, "after-flow-a-save");
    check(auditAfterSave.clean, `chunk store must be clean after save: ${auditAfterSave.issues.join("; ")}`);
    check(auditAfterSave.indexHash === preSaveSnapshot.indexHash, "committed chunk meta indexHash must match the saved snapshot");
    check(auditAfterSave.count === Number(auditBeforeSave.count), `ordinary save must not change the chunk count (${auditBeforeSave.count} -> ${auditAfterSave.count})`);
    const savePersistResult = await persistFlush();
    await screenshot("06-before-reload.png");

    await page.reload({ waitUntil: "domcontentloaded", timeout: 90000 });
    const continueA = await continueRealm();
    const restoreA = await waitRestoreReport(initialWorldId, 30000);
    await pauseRealm();
    const fpA = await readFingerprint();
    verifyPlayerChanges("flow (a) immediate save/reload", fpA);
    const auditReloadA = await auditStore(initialWorldId, "after-flow-a-reload");
    const recordDigestSameA = auditReloadA.recordDigest === auditAfterSave.recordDigest;
    check(recordDigestSameA, "flow (a): stored chunk record checksums must be identical after reload");
    check(auditReloadA.clean, `flow (a): chunk store must stay clean after reload: ${auditReloadA.issues.join("; ")}`);
    if (restoreA.report) {
        check(restoreA.report.ok === true && restoreA.report.matchedCommit === true, `flow (a): restore must match the committed store: ${JSON.stringify(restoreA.report)}`);
        check(Number(restoreA.report.missing) === 0 && Number(restoreA.report.corrupt) === 0 && Number(restoreA.report.stale) === 0 && Number(restoreA.report.duplicates) === 0,
            `flow (a): restore must be clean: ${JSON.stringify(restoreA.report)}`);
        check(Number(restoreA.report.restored) === Number(auditAfterSave.count) && Number(restoreA.report.chunks) === Number(auditAfterSave.count),
            `flow (a): restore must validate every stored chunk (${restoreA.report.restored}/${restoreA.report.chunks} of ${auditAfterSave.count})`);
    } else {
        failures.push("flow (a): no chunk restore report was produced after reload");
    }
    check(continueA.label.length > 0, "flow (a): the visible Continue button must be available after reload");
    record.flows.saveReload = {
        ok: failures.length === failuresBeforeA,
        saved: { indexHash: preSaveSnapshot.indexHash, revision: preSaveSnapshot.revision, counts: preSaveSnapshot.counts, waitedMs: saved.waitedMs, meta: saved.quick?.meta, persist: savePersistResult?.persist },
        storeBefore: summarizeAudit(auditBeforeSave), storeAfterSave: summarizeAudit(auditAfterSave), storeAfterReload: summarizeAudit(auditReloadA),
        recordDigestSame: recordDigestSameA, continueLabel: continueA.label, restore: restoreA.report, restoreWaitedMs: restoreA.waitedMs,
        fingerprint: { tick: fpA.tick, frontierChunks: fpA.frontierChunks, seats: fpA.seats, roads: fpA.roads, treeTiles: fpA.treeTiles, geologyTiles: fpA.geologyTiles, waterTiles: fpA.waterTiles },
    };
    phase("flow (a) save + immediate reload", flowAStarted, {
        chunks: auditAfterSave.count, restored: restoreA.report?.restored ?? null, digestSame: recordDigestSameA,
    });

    // ── 5. Flow (b): leave the changed chunk far out of view, reload on unload autosave ──
    const flowBStarted = Date.now();
    await resumeRealm();
    await clearEvents();
    await focusMap();
    await page.keyboard.press("1");
    await waitZoomSettled();
    await waitMapIdle();
    await waitStreamingSettled();
    await pressKeys("d", 26, 55);
    await waitMapIdle();
    await waitStreamingSettled(60000);
    const roadB = await placeFrontierRoadAndCheck();
    check(Boolean(roadB), "flow (b): could not place a fresh road in the frontier chunk");
    if (roadB) expected.roads[roadB.key] = "dirt";
    const localBeforeB = await readLocalSave({ roads: Object.keys(expected.roads), treeKey: expected.treeKey, geologyKey: expected.geologyKey, waterKey: expected.waterKey });
    // Let the simulation advance beyond the unsaved-tick threshold before leaving.
    await waitUntil(async previousTick => {
        const { state } = await import("./js/core/state.js");
        return (Number(state.tick) || 0) >= Number(previousTick) + 8;
    }, localBeforeB?.tick || 0, 15000);
    const metaBeforeB = await quickMeta(initialWorldId);
    await focusMap();
    await page.keyboard.press("Home");
    await waitMapIdle();
    await waitZoomSettled();
    await waitStreamingSettled(60000);
    const roadBView = roadB ? await chunkVisibility(roadB.chunkKey) : null;
    check(Boolean(roadBView) && roadBView.overlaps === false, `flow (b): road chunk ${roadB?.chunkKey} must be far outside the visible area before reload: ${JSON.stringify(roadBView)}`);
    let unloadB = null;
    {
        const started = Date.now();
        let lastQuick = null, lastLocal = null;
        while (Date.now() - started < 55000) {
            await clearEvents();
            lastQuick = await quickMeta(initialWorldId);
            lastLocal = await readLocalSave({ roads: Object.keys(expected.roads), treeKey: expected.treeKey, geologyKey: expected.geologyKey, waterKey: expected.waterKey });
            const meta = lastQuick.meta;
            const advanced = meta && (Number(meta.revision) > Number(metaBeforeB.meta?.revision || 0)
                || Number(meta.savedAt) > Number(metaBeforeB.meta?.savedAt || 0));
            const roadPresent = roadB ? lastLocal?.roadStates?.[roadB.key] === "dirt" : true;
            if (advanced && roadPresent && lastQuick.journal === 0 && lastQuick.staging === 0
                && lastQuick.chunks === Number(meta.count) && Number(meta.count) === (meta.chunkKeys?.length || 0)) {
                unloadB = {
                    landed: true, waitedMs: Date.now() - started, metaBefore: metaBeforeB.meta, metaAfter: meta, localAfter: lastLocal, roadB, view: roadBView,
                    indexHashMatched: meta.indexHash === lastLocal?.indexHash,
                };
                break;
            }
            await page.waitForTimeout(500);
        }
        if (!unloadB) {
            unloadB = { landed: false, waitedMs: Date.now() - started, metaBefore: metaBeforeB.meta, metaAfter: lastQuick?.meta || null, localAfter: lastLocal, roadB, view: roadBView };
            failures.push("flow (b): unload autosave did not land after leaving the changed frontier chunk out of view");
        }
    }
    check(unloadB?.landed === true, "flow (b): unload autosave must land before the reload");
    check(unloadB?.indexHashMatched === true, `flow (b): unload autosave chunk commit must match the stored snapshot indexHash (${unloadB?.metaAfter?.indexHash} vs ${unloadB?.localAfter?.indexHash})`);
    const auditBeforeReloadB = await auditStore(initialWorldId, "before-flow-b-reload");
    check(auditBeforeReloadB.clean, `flow (b): chunk store must be clean after unload autosave: ${auditBeforeReloadB.issues.join("; ")}`);
    const unloadDigestB = auditBeforeReloadB.recordDigest;
    record.autosave.unloadAfterReload = { ...unloadB, storeAudit: summarizeAudit(auditBeforeReloadB) };

    await page.reload({ waitUntil: "domcontentloaded", timeout: 90000 });
    await continueRealm();
    const restoreB = await waitRestoreReport(initialWorldId, 35000);
    await pauseRealm();
    const fpB = await readFingerprint();
    verifyPlayerChanges("flow (b) leave chunk out of view + unload autosave + reload", fpB, { allowTreeGrowth: true });
    check(Boolean(roadB) && fpB.roads?.[roadB.key] === "dirt", "flow (b): the new frontier road must survive the unload autosave and reload");
    const auditAfterReloadB = await auditStore(initialWorldId, "after-flow-b-reload");
    check(auditAfterReloadB.clean, `flow (b): chunk store must stay clean after reload: ${auditAfterReloadB.issues.join("; ")}`);
    // Reloading a running realm fires pagehide, which may commit a newer
    // matched snapshot before the page closes. Identical records are fine;
    // so is a strictly newer clean revision whose restore matched the commit.
    const stableOrNewerB = auditAfterReloadB.recordDigest === unloadDigestB
        || (Number(auditAfterReloadB.metaRevision) > Number(auditBeforeReloadB.metaRevision)
            && Boolean(restoreB.report?.matchedCommit === true)
            && Number(restoreB.report?.restored) === Number(auditAfterReloadB.count));
    check(stableOrNewerB, `flow (b): stored chunk records must stay identical or advance through a matched page-exit save after reload (${auditBeforeReloadB.metaRevision}->${auditAfterReloadB.metaRevision}, digest ${unloadDigestB} vs ${auditAfterReloadB.recordDigest})`);
    if (restoreB.report) {
        check(restoreB.report.matchedCommit === true && Number(restoreB.report.missing) === 0 && Number(restoreB.report.corrupt) === 0 && Number(restoreB.report.stale) === 0,
            `flow (b): restore must be clean: ${JSON.stringify(restoreB.report)}`);
        check(Number(restoreB.report.restored) === Number(auditBeforeReloadB.count), `flow (b): restore must validate all chunks (${restoreB.report.restored}/${auditBeforeReloadB.count})`);
    } else failures.push("flow (b): no chunk restore report was produced after reload");
    record.flows.evictedReload = {
        road: roadB, view: roadBView,
        restore: restoreB.report, restoreWaitedMs: restoreB.waitedMs,
        storeAfterReload: summarizeAudit(auditAfterReloadB),
        fingerprint: { tick: fpB.tick, frontierChunks: fpB.frontierChunks, seats: fpB.seats, roads: fpB.roads, treeTiles: fpB.treeTiles, geologyTiles: fpB.geologyTiles, waterTiles: fpB.waterTiles },
    };
    phase("flow (b) chunk out of view + unload save + reload", flowBStarted, {
        landed: unloadB?.landed, waitedMs: unloadB?.waitedMs, outsideView: roadBView?.overlaps === false, indexHashMatched: unloadB?.indexHashMatched === true, restored: restoreB.report?.restored ?? null,
    });

    // ── 6. Flow (c): close the browser context entirely and reopen same storage ──
    const flowCStarted = Date.now();
    await resumeRealm();
    await clearEvents();
    await focusMap();
    await page.keyboard.press("1");
    await waitZoomSettled();
    await waitMapIdle();
    await waitStreamingSettled();
    const roadCTarget = await findMultiChunkRoadTargets();
    check(roadCTarget.length >= 1, "flow (c): could not find a visible explored tile for the pre-restart road");
    const roadCPlaced = roadCTarget.length ? (await placeDirtRoads([roadCTarget[0]]))[0] : null;
    check(Boolean(roadCPlaced), "flow (c): pre-restart road placement must succeed");
    if (roadCPlaced) expected.roads[roadCPlaced.key] = "dirt";
    const localBeforeC = await readLocalSave({ roads: Object.keys(expected.roads), treeKey: expected.treeKey, geologyKey: expected.geologyKey, waterKey: expected.waterKey });
    const ticksAdvancedC = await waitUntil(async previousTick => {
        const { state } = await import("./js/core/state.js");
        return (Number(state.tick) || 0) >= Number(previousTick) + 8;
    }, localBeforeC?.tick || 0, 15000);
    check(ticksAdvancedC, "flow (c): the realm must advance past the unsaved-tick threshold before leaving the page");
    const metaBeforeC = await quickMeta(initialWorldId);
    // Real navigation triggers beforeunload (accepted like a player) and pagehide.
    const dialogHandler = async dialog => { await dialog.accept().catch(() => {}); };
    page.on("dialog", dialogHandler);
    await page.goto("about:blank", { waitUntil: "domcontentloaded", timeout: 30000 }).catch(error => {
        failures.push("flow (c): navigation away for pagehide failed: " + String(error?.message || error));
    });
    page.off("dialog", dialogHandler);
    await page.waitForTimeout(900);
    await context.close();
    context = null; page = null;
    await launchPersistent();
    await page.goto(baseUrl + "/", { waitUntil: "domcontentloaded", timeout: 90000 });
    await page.locator("#start-screen").waitFor({ state: "visible", timeout: 60000 });
    // Before continuing, inspect the persisted save + store from the reopened profile.
    const localAfterC = await readLocalSave({ roads: Object.keys(expected.roads), treeKey: expected.treeKey, geologyKey: expected.geologyKey, waterKey: expected.waterKey });
    let metaAfterC = await quickMeta(initialWorldId);
    let reconciledMs = null;
    {
        const started = Date.now();
        while (Date.now() - started < 9000) {
            metaAfterC = await quickMeta(initialWorldId);
            const meta = metaAfterC.meta;
            if (meta && localAfterC && meta.indexHash === localAfterC.indexHash
                && Number(meta.count) === Number(localAfterC.worldChunks)
                && metaAfterC.journal === 0 && metaAfterC.staging === 0
                && metaAfterC.chunks === Number(meta.count) && Number(meta.count) === (meta.chunkKeys?.length || 0)) {
                reconciledMs = Date.now() - started;
                break;
            }
            await page.waitForTimeout(180);
        }
    }
    const localSaveLanded = Boolean(localAfterC
        && Number(localAfterC.tick) > Number(localBeforeC?.tick || 0)
        && roadCPlaced && localAfterC.roadStates?.[roadCPlaced.key] === "dirt");
    const auditAfterCReopen = await auditStore(initialWorldId, "after-flow-c-reopen");
    const pagehideLanded = Boolean(localSaveLanded && metaAfterC.meta
        && (Number(metaAfterC.meta.revision) > Number(metaBeforeC.meta?.revision || 0) || Number(metaAfterC.meta.savedAt) > Number(metaBeforeC.meta?.savedAt || 0))
        && metaAfterC.meta.indexHash === localAfterC.indexHash
        && metaAfterC.journal === 0 && metaAfterC.staging === 0
        && metaAfterC.chunks === Number(metaAfterC.meta.count) && Number(metaAfterC.meta.count) === (metaAfterC.meta.chunkKeys?.length || 0));
    check(localSaveLanded, `flow (c): pagehide save must land in localStorage before the context closes: ${JSON.stringify({ localBeforeTick: localBeforeC?.tick, localAfterTick: localAfterC?.tick, roads: localAfterC?.roadStates, roadCPlaced })}`);
    check(pagehideLanded, `flow (c): the reopened chunk store must match the unload save: ${JSON.stringify({ localTick: localAfterC?.tick, meta: metaAfterC.meta && { revision: metaAfterC.meta.revision, savedAt: metaAfterC.meta.savedAt, indexHash: metaAfterC.meta.indexHash }, localIndexHash: localAfterC?.indexHash, localRoad: localAfterC?.roadStates, metaBefore: metaBeforeC.meta && { revision: metaBeforeC.meta.revision, savedAt: metaBeforeC.meta.savedAt }, roadCPlaced, chunks: metaAfterC.chunks, journal: metaAfterC.journal, staging: metaAfterC.staging, reconciledMs })}`);
    check(auditAfterCReopen.clean, `flow (c): reopened chunk store must be clean: ${auditAfterCReopen.issues.join("; ")}`);
    const continueC = await continueRealm();
    const restoreC = await waitRestoreReport(initialWorldId, 35000);
    await pauseRealm();
    const fpC = await readFingerprint();
    verifyPlayerChanges("flow (c) close context + reopen storage", fpC, { allowTreeGrowth: true });
    check(Boolean(roadCPlaced) && fpC.roads?.[roadCPlaced.key] === "dirt", "flow (c): the pre-restart road must return after reopening the browser profile");
    const auditAfterCLoad = await auditStore(initialWorldId, "after-flow-c-load");
    check(auditAfterCLoad.clean, `flow (c): chunk store must stay clean after reopening: ${auditAfterCLoad.issues.join("; ")}`);
    if (restoreC.report) {
        check(restoreC.report.matchedCommit === true && Number(restoreC.report.missing) === 0 && Number(restoreC.report.corrupt) === 0 && Number(restoreC.report.stale) === 0,
            `flow (c): restore must be clean after browser restart: ${JSON.stringify(restoreC.report)}`);
        check(Number(restoreC.report.restored) === Number(auditAfterCReopen.count), `flow (c): restore must validate all chunks (${restoreC.report.restored}/${auditAfterCReopen.count})`);
    } else failures.push("flow (c): no chunk restore report was produced after browser restart");
    record.autosave.pagehide = {
        landed: pagehideLanded, localSaveLanded, reconciledMs,
        localBefore: localBeforeC, localAfter: localAfterC,
        metaBefore: metaBeforeC.meta, metaAfter: metaAfterC.meta, road: roadCPlaced, storeAudit: summarizeAudit(auditAfterCReopen),
    };
    record.flows.browserRestart = {
        road: roadCPlaced, reopenedStoreAudit: summarizeAudit(auditAfterCReopen), continueLabel: continueC.label,
        restore: restoreC.report, restoreWaitedMs: restoreC.waitedMs, storeAfterLoad: summarizeAudit(auditAfterCLoad),
        fingerprint: { tick: fpC.tick, frontierChunks: fpC.frontierChunks, seats: fpC.seats, roads: fpC.roads, treeTiles: fpC.treeTiles, geologyTiles: fpC.geologyTiles, waterTiles: fpC.waterTiles },
    };
    phase("flow (c) full browser context close + reopen", flowCStarted, {
        localSaveLanded, pagehideLanded, reconciledMs, road: roadCPlaced?.key || null, restored: restoreC.report?.restored ?? null,
    });

    // ── 7. Flow (d): modify several chunks at once and reload ──────
    const flowDStarted = Date.now();
    await resumeRealm();
    await clearEvents();
    await focusMap();
    await page.keyboard.press("1");
    await waitZoomSettled();
    await waitMapIdle();
    await waitStreamingSettled();
    await pressKeys("d", 26, 55);
    await waitMapIdle();
    await waitStreamingSettled(60000);
    let multiTargets = await findMultiChunkRoadTargets();
    for (let attempt = 0; attempt < 3 && new Set(multiTargets.map(entry => entry.key)).size < 3; attempt++) {
        await focusMap();
        await pressKeys("d", 6, 55);
        await waitMapIdle();
        await waitStreamingSettled(45000);
        multiTargets = await findMultiChunkRoadTargets();
    }
    const distinctChunks = [...new Set(multiTargets.map(entry => entry.key))];
    check(distinctChunks.length >= 3, `flow (d): need visible explored road tiles in at least three chunks, found ${JSON.stringify(multiTargets.map(entry => entry.key))}`);
    const multiPlaced = await placeDirtRoads(multiTargets.slice(0, 4));
    for (const road of multiPlaced) expected.roads[road.key] = "dirt";
    const multiChunkKeys = [...new Set(multiPlaced.map(road => road.chunkKey))];
    check(multiChunkKeys.length >= 3, `flow (d): roads must land in at least three distinct chunks (${multiChunkKeys.join(",")})`);
    await pauseRealm();
    const multiSnapshot = await createSnapshotHeader();
    const multiFingerprint = await readFingerprint();
    verifyPlayerChanges("flow (d) multi-chunk edits before save", multiFingerprint, { allowTreeGrowth: true });
    const auditBeforeMultiSave = await auditStore(initialWorldId, "before-flow-d-save");
    await page.locator("#save-btn").click();
    await page.waitForFunction(() => /LAST SAVED/.test(document.querySelector("#save-status")?.textContent || ""), null, { timeout: 8000 }).catch(() => {});
    const multiSaved = await waitPersistedFor({ worldId: initialWorldId, indexHash: multiSnapshot.indexHash, timeout: 30000 });
    check(!multiSaved.timedOut, "flow (d): multi-chunk save must commit to IndexedDB");
    const auditAfterMultiSave = await auditStore(initialWorldId, "after-flow-d-save");
    check(auditAfterMultiSave.clean, `flow (d): chunk store must be clean after multi-chunk save: ${auditAfterMultiSave.issues.join("; ")}`);
    const multiRoadRows = multiChunkKeys.map(chunkKey => ({
        chunkKey,
        roads: Number(auditAfterMultiSave.records.get(chunkKey)?.deltaRows?.roads || 0),
        stored: auditAfterMultiSave.records.has(chunkKey),
    }));
    check(multiRoadRows.every(row => row.stored && row.roads >= 1), `flow (d): every edited chunk record must carry road delta rows: ${JSON.stringify(multiRoadRows)}`);
    await screenshot("07-multi-chunk-edits.png");
    await page.reload({ waitUntil: "domcontentloaded", timeout: 90000 });
    await continueRealm();
    const restoreD = await waitRestoreReport(initialWorldId, 35000);
    await pauseRealm();
    const fpD = await readFingerprint();
    verifyPlayerChanges("flow (d) multi-chunk edits after reload", fpD, { allowTreeGrowth: true });
    for (const road of multiPlaced) check(fpD.roads?.[road.key] === "dirt", `flow (d): road ${road.key} in chunk ${road.chunkKey} is missing after reload`);
    const auditAfterMultiReload = await auditStore(initialWorldId, "after-flow-d-reload");
    check(auditAfterMultiReload.clean, `flow (d): chunk store must stay clean after reload: ${auditAfterMultiReload.issues.join("; ")}`);
    check(auditAfterMultiReload.recordDigest === auditAfterMultiSave.recordDigest, "flow (d): stored chunk records must be unchanged after reload");
    if (restoreD.report) {
        check(restoreD.report.matchedCommit === true && Number(restoreD.report.missing) === 0 && Number(restoreD.report.corrupt) === 0 && Number(restoreD.report.stale) === 0,
            `flow (d): restore must be clean: ${JSON.stringify(restoreD.report)}`);
        check(Number(restoreD.report.restored) === Number(auditAfterMultiSave.count), `flow (d): restore must validate every chunk (${restoreD.report.restored}/${auditAfterMultiSave.count})`);
    } else failures.push("flow (d): no chunk restore report was produced after reload");
    record.flows.multiChunk = {
        targets: multiTargets.map(entry => ({ x: entry.x, y: entry.y, key: entry.key, chunkKey: entry.key })),
        placed: multiPlaced, chunks: multiChunkKeys, roadRows: multiRoadRows,
        saved: { indexHash: multiSnapshot.indexHash, waitedMs: multiSaved.waitedMs, persist: (await persistFlush())?.persist },
        storeAfterSave: summarizeAudit(auditAfterMultiSave), storeAfterReload: summarizeAudit(auditAfterMultiReload),
        restore: restoreD.report, restoreWaitedMs: restoreD.waitedMs,
        fingerprint: { tick: fpD.tick, frontierChunks: fpD.frontierChunks, roads: fpD.roads },
    };
    phase("flow (d) multi-chunk edits + reload", flowDStarted, {
        chunks: multiChunkKeys, roads: multiPlaced.length, restored: restoreD.report?.restored ?? null,
    });

    // ── 8. Flow (e): save many chunks and reload ───────────────────
    const flowEStarted = Date.now();
    await resumeRealm();
    await clearEvents();
    await focusMap();
    await page.keyboard.press("Home");
    await waitMapIdle();
    await page.keyboard.press("1");
    await waitZoomSettled();
    await waitMapIdle();
    await waitStreamingSettled(60000);
    const massStartStreamer = await readStreamer();
    const massStartDirty = await page.evaluate(async () => (await import("./js/world/chunk-persistence.js")).chunkPersistenceSnapshot().dirtyChunks);
    const visitedRoadChunks = [...new Set(Object.keys(expected.roads).map(key => {
        const [x, y] = key.split(":").map(Number);
        return `${Math.floor(x / 32)},${Math.floor(y / 32)}`;
    }))];
    const massLegs = [];
    const legPlan = [["d", 32], ["s", 42], ["a", 68], ["w", 56], ["d", 64], ["s", 46], ["a", 64], ["w", 46], ["d", 40], ["s", 40]];
    let massHeader = await createSnapshotHeader();
    let massChunkTotal = Number(massHeader.counts?.chunks) || 0;
    for (let legIndex = 0; legIndex < legPlan.length && massChunkTotal < MASS_CHUNK_TARGET; legIndex++) {
        const [key, count] = legPlan[legIndex];
        await focusMap();
        await pressKeys(key, count, 45);
        await waitMapIdle();
        const settled = await waitStreamingSettled(75000);
        massHeader = await createSnapshotHeader();
        massChunkTotal = Number(massHeader.counts?.chunks) || 0;
        massLegs.push({
            key, presses: count, center: settled.center, frontierChunks: settled.frontierChunks,
            worldChunks: massChunkTotal, explored: settled.explored, settled: settled.settled,
            queue: settled.queue, inFlight: settled.inFlight, durable: settled.durable, settleMs: settled.settleMs,
        });
        say(`mass leg ${legIndex + 1}`, JSON.stringify({ key, count, center: { x: Math.round(settled.center.x), y: Math.round(settled.center.y) }, frontierChunks: settled.frontierChunks, worldChunks: massChunkTotal, settled: settled.settled }));
        check(settled.settled, `flow (e): mass discovery leg ${legIndex + 1} (${key} x${count}) must settle streaming`);
    }
    check(massChunkTotal >= MASS_CHUNK_TARGET, `flow (e): mass discovery must save many chunks; reached ${massChunkTotal} of ${MASS_CHUNK_TARGET}`);
    const massEndStreamer = await readStreamer();
    const massEndDirty = await page.evaluate(async () => (await import("./js/world/chunk-persistence.js")).chunkPersistenceSnapshot().dirtyChunks);
    const residentAfterMass = {};
    for (const key of visitedRoadChunks) residentAfterMass[key] = await chunkResident(key);
    const evictedRoadChunks = visitedRoadChunks.filter(key => residentAfterMass[key] === false);
    const evictionsDelta = Number(massEndStreamer.chunkStats?.evictions || 0) - Number(massStartStreamer.chunkStats?.evictions || 0);
    check(evictionsDelta > 0, `flow (e): crossing many chunks must trigger real streamer evictions (delta ${evictionsDelta})`);
    check(evictedRoadChunks.length > 0, `flow (e): at least one previously edited frontier chunk must leave the render cache during mass travel (${JSON.stringify(residentAfterMass)})`);
    const unloadPressure = {
        evictionsBefore: massStartStreamer.chunkStats?.evictions ?? null, evictionsAfter: massEndStreamer.chunkStats?.evictions ?? null,
        evictionsDelta, durableBefore: massStartStreamer.durable, durableAfter: massEndStreamer.durable,
        dirtyBefore: massStartDirty, dirtyAfter: massEndDirty,
        visitedRoadChunks, residentAfterMass, evictedRoadChunks,
    };
    const terrainAfterMass = await terrainIdentitySnapshot();
    const terrainDeterminism = {
        before: (terrainBefore?.checks || []).map(entry => ({ key: entry.key, match: entry.match })),
        afterMass: (terrainAfterMass?.checks || []).map(entry => ({ key: entry.key, match: entry.match })),
    };
    check((terrainBefore?.checks || []).length > 0 && (terrainBefore?.checks || []).every(entry => entry.match === true), "frontier terrain checksum before save must match the deterministic generator");
    check((terrainAfterMass?.checks || []).length > 0 && (terrainAfterMass?.checks || []).every(entry => entry.match === true), "flow (e): visible frontier chunk checksums after mass discovery must match the deterministic generator");
    await screenshot("08-mass-chunks.png");
    await pauseRealm();
    const massSnapshot = await createSnapshotHeader();
    const massFingerprint = await readFingerprint();
    expected.minFrontierChunks = Math.max(expected.minFrontierChunks, massFingerprint.frontierChunks);
    verifyPlayerChanges("flow (e) mass chunks before save", massFingerprint, { allowTreeGrowth: true });
    const indexKeysBeforeSave = massSnapshot.chunkKeys;
    check(indexKeysBeforeSave.length >= MASS_CHUNK_TARGET, `flow (e): snapshot chunk index must contain many chunks (${indexKeysBeforeSave.length})`);
    await page.locator("#save-btn").click();
    await page.waitForFunction(() => /LAST SAVED/.test(document.querySelector("#save-status")?.textContent || ""), null, { timeout: 8000 }).catch(() => {});
    const massSaved = await waitPersistedFor({ worldId: initialWorldId, indexHash: massSnapshot.indexHash, timeout: 60000 });
    check(!massSaved.timedOut, `flow (e): mass save must commit all chunks to IndexedDB: ${JSON.stringify(massSaved.quick?.meta && { count: massSaved.quick.meta.count, chunks: massSaved.quick.chunks, journal: massSaved.quick.journal, staging: massSaved.quick.staging })}`);
    const auditAfterMassSave = await auditStore(initialWorldId, "after-flow-e-save");
    check(auditAfterMassSave.clean, `flow (e): chunk store must be clean after mass save: ${auditAfterMassSave.issues.join("; ")}`);
    check(auditAfterMassSave.count === indexKeysBeforeSave.length && auditAfterMassSave.count === massSnapshot.counts?.chunks,
        `flow (e): stored chunk count must equal the snapshot index (${auditAfterMassSave.count} vs ${indexKeysBeforeSave.length}/${massSnapshot.counts?.chunks})`);
    check(auditAfterMassSave.uniqueChunkKeys === auditAfterMassSave.chunkKeys, "flow (e): meta chunk keys must not contain duplicates");
    check(auditAfterMassSave.orphanChunkKeys.length === 0 && auditAfterMassSave.foreignChunkKeys === 0, "flow (e): no orphan or foreign chunk records may exist after mass save");
    const massPersistResult = await persistFlush();
    record.flows.massChunks = {
        legs: massLegs,
        target: MASS_CHUNK_TARGET, worldChunks: massChunkTotal, indexChunks: indexKeysBeforeSave.length,
        counts: massSnapshot.counts, limits: massSnapshot.limits,
        saved: { indexHash: massSnapshot.indexHash, waitedMs: massSaved.waitedMs, persist: massPersistResult?.persist },
        terrain: { before: terrainBefore, afterMass: terrainAfterMass, determinism: terrainDeterminism },
        unloadPressure,
        storeAfterSave: summarizeAudit(auditAfterMassSave), indexDigest: auditAfterMassSave.indexDigest, recordDigest: auditAfterMassSave.recordDigest,
        deltaDomainTotals: auditAfterMassSave.deltaDomainTotals,
    };
    await page.reload({ waitUntil: "domcontentloaded", timeout: 90000 });
    await continueRealm();
    const restoreE = await waitRestoreReport(initialWorldId, 60000);
    await waitStreamingSettled(60000).catch(() => null);
    await pauseRealm();
    const fpE = await readFingerprint();
    verifyPlayerChanges("flow (e) mass chunks after reload", fpE, { allowTreeGrowth: true });
    const auditAfterMassReload = await auditStore(initialWorldId, "after-flow-e-reload");
    check(auditAfterMassReload.clean, `flow (e): chunk store must stay clean after mass reload: ${auditAfterMassReload.issues.join("; ")}`);
    check(auditAfterMassReload.count === auditAfterMassSave.count, `flow (e): reload must not change the stored chunk count (${auditAfterMassSave.count} -> ${auditAfterMassReload.count})`);
    check(auditAfterMassReload.recordDigest === auditAfterMassSave.recordDigest, "flow (e): stored chunk records must be identical after the mass reload");
    check(auditAfterMassReload.uniqueChunkKeys === auditAfterMassReload.chunkKeys, "flow (e): chunk keys must stay unique after reload");
    if (restoreE.report) {
        check(restoreE.report.matchedCommit === true, `flow (e): mass restore must match the committed store: ${JSON.stringify(restoreE.report)}`);
        check(Number(restoreE.report.missing) === 0 && Number(restoreE.report.corrupt) === 0 && Number(restoreE.report.stale) === 0 && Number(restoreE.report.duplicates) === 0,
            `flow (e): mass restore must be clean: ${JSON.stringify(restoreE.report)}`);
        check(Number(restoreE.report.restored) === Number(auditAfterMassSave.count) && Number(restoreE.report.chunks) === Number(auditAfterMassSave.count),
            `flow (e): mass restore must validate every chunk (${restoreE.report.restored}/${restoreE.report.chunks} of ${auditAfterMassSave.count})`);
    } else failures.push("flow (e): no chunk restore report was produced after the mass reload");
    // Save once while paused, then save the identical snapshot again: the
    // duplicate-write guard must keep the store exact without duplicating or
    // orphaning a single record.
    await page.locator("#save-btn").click();
    await page.waitForFunction(() => /LAST SAVED/.test(document.querySelector("#save-status")?.textContent || ""), null, { timeout: 8000 }).catch(() => {});
    const resaveFirstWait = await waitPersistedFor({ worldId: initialWorldId, timeout: 45000 });
    const resaveFirstPersist = await persistFlush();
    const auditAfterResaveFirst = await auditStore(initialWorldId, "after-flow-e-resave-first");
    check(auditAfterResaveFirst.clean, `flow (e): first resave after reload must keep the store clean: ${auditAfterResaveFirst.issues.join("; ")}`);
    const revisionAfterResaveFirst = auditAfterResaveFirst.metaRevision;
    await page.locator("#save-btn").click();
    await page.waitForFunction(() => /LAST SAVED/.test(document.querySelector("#save-status")?.textContent || ""), null, { timeout: 8000 }).catch(() => {});
    await page.waitForTimeout(350);
    const resaveSecondPersist = await persistFlush();
    const auditAfterReloadSave = await auditStore(initialWorldId, "after-flow-e-resave-second");
    check(resaveSecondPersist?.persist?.skipped === true, `flow (e): an unchanged save after reload must be skipped, not committed twice: ${JSON.stringify(resaveSecondPersist?.persist)}`);
    check(auditAfterReloadSave.clean, `flow (e): second resave after reload must keep the store clean: ${auditAfterReloadSave.issues.join("; ")}`);
    check(auditAfterReloadSave.count === auditAfterMassSave.count, `flow (e): resave after reload must not add chunk records (${auditAfterMassSave.count} -> ${auditAfterReloadSave.count})`);
    check(auditAfterReloadSave.uniqueChunkKeys === auditAfterReloadSave.chunkKeys, "flow (e): resave must not duplicate meta chunk keys");
    check(auditAfterReloadSave.orphanChunkKeys.length === 0 && auditAfterReloadSave.foreignChunkKeys === 0, "flow (e): resave must not leave orphan records");
    check(Number(auditAfterReloadSave.metaRevision) === Number(revisionAfterResaveFirst), "flow (e): an unchanged save after reload must keep the committed revision unchanged");
    const terrainAfterReload = await terrainIdentitySnapshot();
    const terrainReloadMatch = compareTerrainSnapshots(terrainAfterMass, terrainAfterReload);
    check(terrainReloadMatch.commonCount > 0, "flow (e): mass reload must render at least one of the same visible frontier chunks for terrain comparison");
    check(terrainReloadMatch.allMatch, `flow (e): terrain checksums must be identical before and after the mass reload: ${JSON.stringify(terrainReloadMatch)}`);
    check((terrainAfterReload?.checks || []).every(entry => entry.match === true), "flow (e): visible terrain after mass reload must still match the deterministic generator");
    record.terrainIdentity = {
        before: terrainBefore, afterMass: terrainAfterMass, afterReload: terrainAfterReload,
        determinism: terrainDeterminism, reloadComparison: terrainReloadMatch,
        worldIdentity: { worldId: fpE.worldId, seed: fpE.worldSeed, terrainVersion: fpE.terrainVersion, generatorVersion: fpE.generatorVersion, worldOptions: fpE.worldOptions },
    };
    record.flows.massChunks.reload = {
        restore: restoreE.report, restoreWaitedMs: restoreE.waitedMs,
        storeAfterReload: summarizeAudit(auditAfterMassReload), recordDigestSame: auditAfterMassReload.recordDigest === auditAfterMassSave.recordDigest,
        resave: {
            first: { waited: resaveFirstWait?.waitedMs ?? null, persist: resaveFirstPersist?.persist, storeAfter: summarizeAudit(auditAfterResaveFirst) },
            second: { persist: resaveSecondPersist?.persist, storeAfter: summarizeAudit(auditAfterReloadSave) },
            skipped: resaveSecondPersist?.persist?.skipped === true,
            metaRevisionUnchanged: Number(auditAfterReloadSave.metaRevision) === Number(revisionAfterResaveFirst),
            countUnchanged: auditAfterReloadSave.count === auditAfterMassSave.count,
        },
        unloadPressure,
        fingerprint: { tick: fpE.tick, frontierChunks: fpE.frontierChunks, seats: fpE.seats, roads: fpE.roads, treeTiles: fpE.treeTiles, geologyTiles: fpE.geologyTiles, waterTiles: fpE.waterTiles },
    };
    phase("flow (e) many chunks + reload + resave", flowEStarted, {
        indexChunks: indexKeysBeforeSave.length, frontierChunks: fpE.frontierChunks, restored: restoreE.report?.restored ?? null,
        evictions: unloadPressure.evictionsDelta, evictedRoadChunks: unloadPressure.evictedRoadChunks.length,
        resaveSkipped: resaveSecondPersist?.persist?.skipped === true, revision: auditAfterReloadSave.metaRevision,
    });

    // ── 9. Flow (f): corrupt / legacy / missing neighbours / orphan recovery ──
    const flowFStarted = Date.now();
    await pauseRealm();
    const faultBaselineSnapshot = await createSnapshotHeader();
    // Ensure the store reflects the current paused snapshot before injecting faults.
    const baselineAudit = await auditStore(initialWorldId, "before-fault-injection");
    const metaKeys = [...baselineAudit.records.keys()];
    check(metaKeys.length >= 6, "flow (f): need several chunks to inject corrupt, legacy and missing records");
    const coordOf = key => key.split(",").map(Number);
    const withDelta = metaKeys.filter(key => Object.values(baselineAudit.records.get(key)?.deltaRows || {}).reduce((sum, value) => sum + Number(value || 0), 0) > 0);
    const corruptKey = withDelta[0] || metaKeys[0];
    const legacyKey = metaKeys.find(key => key !== corruptKey && Object.values(baselineAudit.records.get(key)?.deltaRows || {}).reduce((sum, value) => sum + Number(value || 0), 0) === 0)
        || metaKeys.find(key => key !== corruptKey) || metaKeys[1];
    const neighbourCandidates = metaKeys.filter(key => {
        if (key === corruptKey || key === legacyKey) return false;
        const [cx, cy] = coordOf(key);
        return metaKeys.some(other => {
            if (other === key || other === corruptKey || other === legacyKey) return false;
            const [ox, oy] = coordOf(other);
            return Math.abs(ox - cx) + Math.abs(oy - cy) === 1;
        });
    });
    const missingKeys = [];
    // Prefer neighbours of the edited/corrupt chunk, then neighbours of each other.
    const corruptCoord = coordOf(corruptKey);
    const nearCorrupt = metaKeys.filter(key => key !== corruptKey && key !== legacyKey && (() => {
        const [cx, cy] = coordOf(key);
        return Math.abs(cx - corruptCoord[0]) + Math.abs(cy - corruptCoord[1]) === 1;
    })());
    for (const key of [...nearCorrupt, ...neighbourCandidates, ...metaKeys]) {
        if (missingKeys.length >= 2) break;
        if (key === corruptKey || key === legacyKey || missingKeys.includes(key)) continue;
        missingKeys.push(key);
    }
    check(missingKeys.length === 2, "flow (f): need two missing neighbour chunk records");
    const orphanKey = `${initialWorldId}|999,999`;
    const orphanStorageKey = orphanKey;
    const staleStagingKey = `${initialWorldId}|999999|0,0`;
    const staleJournal = { worldId: initialWorldId, commitToken: "stale-crash-token", revision: 999999, keys: [corruptKey], startedAt: Date.now() - 5000, state: "staged" };
    const faultFixture = {
        worldId: initialWorldId, corruptKey, legacyKey, missingKeys,
        corruptStorageKey: `${initialWorldId}|${corruptKey}`,
        legacyStorageKey: `${initialWorldId}|${legacyKey}`,
        missingStorageKeys: missingKeys.map(key => `${initialWorldId}|${key}`),
        orphanStorageKey, staleStagingKey, staleJournal,
    };
    const injected = await page.evaluate(async fixture => {
        const db = await new Promise((resolveDb, reject) => {
            const request = indexedDB.open("kings-and-cards-chunks", 1);
            request.onsuccess = () => resolveDb(request.result);
            request.onerror = () => reject(request.error);
        });
        const tx = db.transaction(["chunks", "meta", "journal", "staging"], "readwrite");
        const chunks = tx.objectStore("chunks");
        const getValue = key => new Promise(resolveGet => {
            const request = chunks.get(key);
            request.onsuccess = () => resolveGet(request.result);
        });
        const corruptRecord = await getValue(fixture.corruptStorageKey);
        const legacyRecord = await getValue(fixture.legacyStorageKey);
        if (!corruptRecord || !legacyRecord) { tx.abort(); db.close(); return { ok: false, reason: "fault keys not found" }; }
        chunks.put({ ...corruptRecord, checksum: "f".repeat(64) }, fixture.corruptStorageKey);
        const legacy = { ...legacyRecord };
        delete legacy.recordVersion;
        delete legacy.dataVersion;
        delete legacy.key;
        delete legacy.checksum;
        chunks.put(legacy, fixture.legacyStorageKey);
        for (const key of fixture.missingStorageKeys) chunks.delete(key);
        chunks.put({
            recordVersion: 1, dataVersion: 1, worldId: fixture.worldId, key: "999,999", cx: 999, cy: 999,
            generatorVersion: 2, terrainVersion: 4, discovered: false, deltas: {}, simulation: {},
            deltaHash: "0".repeat(16), checksum: "0".repeat(64), savedAt: Date.now(), revision: 1, orphan: true,
        }, fixture.orphanStorageKey);
        tx.objectStore("staging").put({ stale: true, revision: 999999, key: fixture.corruptKey }, fixture.staleStagingKey);
        tx.objectStore("journal").put(fixture.staleJournal, fixture.worldId);
        await new Promise((resolveTx, reject) => {
            tx.oncomplete = () => resolveTx();
            tx.onerror = () => reject(tx.error);
            tx.onabort = () => reject(tx.error || new Error("fault injection aborted"));
        });
        db.close();
        return {
            ok: true,
            legacyRecordVersion: legacy.recordVersion ?? null,
            corruptChecksum: "f".repeat(64),
            keys: { corruptKey: fixture.corruptKey, legacyKey: fixture.legacyKey, missingKeys: fixture.missingKeys, orphanStorageKey: fixture.orphanStorageKey },
        };
    }, faultFixture);
    check(injected?.ok === true, `flow (f): fault injection failed: ${JSON.stringify(injected)}`);

    await page.reload({ waitUntil: "domcontentloaded", timeout: 90000 });
    await continueRealm();
    const restoreFault = await waitRestoreReport(initialWorldId, 45000);
    await pauseRealm();
    const fpFault = await readFingerprint();
    verifyPlayerChanges("flow (f) after corrupted/legacy/missing-neighbour reload", fpFault, { allowTreeGrowth: true });
    check(fpFault.worldId === expected.worldId, "flow (f): the realm must still load with the same world identity after corrupted records");
    const auditFaultAfterLoad = await auditStore(initialWorldId, "after-fault-reload");
    if (restoreFault.report) {
        check(restoreFault.report.ok === true, `flow (f): restore must still load with corrupt and missing records: ${JSON.stringify(restoreFault.report)}`);
        check(restoreFault.report.matchedCommit === true, `flow (f): faulted restore must keep the commit matched: ${JSON.stringify(restoreFault.report)}`);
        check(Number(restoreFault.report.missing) === 2, `flow (f): restore must report the two missing neighbours (got ${restoreFault.report.missing})`);
        check(Number(restoreFault.report.corrupt) === 1, `flow (f): restore must report the corrupt record (got ${restoreFault.report.corrupt})`);
        check(Number(restoreFault.report.restored) === Number(auditAfterMassSave.count) - 3,
            `flow (f): restore must keep every valid chunk and the legacy record (${restoreFault.report.restored}/${auditAfterMassSave.count})`);
    } else failures.push("flow (f): no chunk restore report was produced after the corrupted reload");
    check(auditFaultAfterLoad.quarantined.some(entry => entry.key === corruptKey), `flow (f): corrupt chunk ${corruptKey} must be quarantined`);
    check(!auditFaultAfterLoad.records.has(corruptKey), `flow (f): quarantined chunk ${corruptKey} must be removed from the chunks store`);
    for (const key of missingKeys) check(!auditFaultAfterLoad.records.has(key), `flow (f): missing chunk ${key} must stay reported until the next save`);
    const legacyAfterLoad = auditFaultAfterLoad.records.get(legacyKey);
    check(Boolean(legacyAfterLoad) && legacyAfterLoad.recordVersion === undefined, `flow (f): legacy record must still be present as a legacy record before repair: ${JSON.stringify(legacyAfterLoad)}`);
    check(auditFaultAfterLoad.journal === 0 && auditFaultAfterLoad.staging === 0, "flow (f): crashed journal/staging rows must be rolled back on load");
    check(auditFaultAfterLoad.orphanChunkKeys.includes("999,999"), `flow (f): the injected orphan chunk is expected to remain until the next commit prunes it (${JSON.stringify(auditFaultAfterLoad.orphanChunkKeys)})`);

    // Repair by saving through the visible Save button.
    await page.locator("#save-btn").click();
    await page.waitForFunction(() => /LAST SAVED/.test(document.querySelector("#save-status")?.textContent || ""), null, { timeout: 8000 }).catch(() => {});
    const faultRepairWait = await waitPersistedFor({ worldId: initialWorldId, timeout: 45000 });
    const auditFaultAfterSave = await auditStore(initialWorldId, "after-fault-repair-save");
    check(auditFaultAfterSave.clean, `flow (f): the repair save must rebuild a clean store: ${auditFaultAfterSave.issues.join("; ")}`);
    check(auditFaultAfterSave.count === Number(auditAfterMassSave.count), `flow (f): repaired store must restore the full chunk count (${auditFaultAfterSave.count}/${auditAfterMassSave.count})`);
    check(auditFaultAfterSave.quarantined.some(entry => entry.key === corruptKey), "flow (f): quarantine history must survive the repair save");
    check(auditFaultAfterSave.records.get(legacyKey)?.recordVersion === 1, `flow (f): repair save must upgrade the legacy record (recordVersion=${auditFaultAfterSave.records.get(legacyKey)?.recordVersion})`);
    check(auditFaultAfterSave.records.get(corruptKey)?.recordVersion === 1, "flow (f): repair save must rewrite the quarantined chunk");
    for (const key of missingKeys) check(auditFaultAfterSave.records.has(key), `flow (f): repair save must rebuild the missing chunk ${key}`);
    check(!auditFaultAfterSave.records.has("999,999"), "flow (f): repair save must prune the orphan chunk record");
    const repairHydrate = await page.evaluate(async () => {
        const bridge = await import("./js/world/chunk-persistence.js");
        const { createSaveSnapshot } = await import("./js/core/save-runtime.js");
        await bridge.flushChunkPersistence();
        const persistence = await bridge.getChunkPersistence();
        const snapshot = createSaveSnapshot();
        const report = await persistence.hydrate(snapshot);
        const legacy = report.records.get(report.missing?.[0] || "") || null;
        return {
            missing: report.missing.length, corrupt: report.corrupt.length, stale: report.stale.length,
            duplicates: report.duplicates.length, restored: report.records.size,
            indexChunks: report.indexChunks, matchedCommit: report.matchedCommit,
            quarantined: report.quarantined, staleGenerator: report.staleGenerator.length,
        };
    }).catch(error => ({ error: String(error?.message || error) }));
    check(repairHydrate?.error === undefined && repairHydrate?.missing === 0 && repairHydrate?.corrupt === 0 && repairHydrate?.stale === 0 && repairHydrate?.matchedCommit === true,
        `flow (f): hydrated repaired store must validate every chunk: ${JSON.stringify(repairHydrate)}`);
    check(Number(repairHydrate?.restored) === Number(auditAfterMassSave.count), `flow (f): hydrated repaired store must restore all chunks: ${JSON.stringify(repairHydrate)}`);
    const repairPersist = await persistFlush();

    await page.reload({ waitUntil: "domcontentloaded", timeout: 90000 });
    await continueRealm();
    const restoreFinal = await waitRestoreReport(initialWorldId, 45000);
    await pauseRealm();
    const fpFinal = await readFingerprint();
    verifyPlayerChanges("flow (f) final reload after repair", fpFinal, { allowTreeGrowth: true });
    const auditFinal = await auditStore(initialWorldId, "after-fault-final-reload");
    check(auditFinal.clean, `flow (f): final store must be clean: ${auditFinal.issues.join("; ")}`);
    check(auditFinal.count === auditFaultAfterSave.count, "flow (f): final reload must keep the repaired chunk count");
    check(auditFinal.recordDigest === auditFaultAfterSave.recordDigest, "flow (f): final reload must keep the repaired records byte-stable");
    if (restoreFinal.report) {
        check(restoreFinal.report.matchedCommit === true && Number(restoreFinal.report.missing) === 0 && Number(restoreFinal.report.corrupt) === 0 && Number(restoreFinal.report.stale) === 0,
            `flow (f): final restore must be clean: ${JSON.stringify(restoreFinal.report)}`);
        check(Number(restoreFinal.report.restored) === Number(auditFaultAfterSave.count), `flow (f): final restore must validate every chunk (${restoreFinal.report.restored}/${auditFaultAfterSave.count})`);
    } else failures.push("flow (f): no chunk restore report was produced after the final reload");
    await screenshot("09-fault-recovered.png");
    record.faultRecovery = {
        fixture: {
            corruptKey, legacyKey, missingKeys, orphanStorageKey, staleStagingKey,
            neighbourOf: corruptKey, legacyRecordVersionAfterInjection: injected?.legacyRecordVersion ?? null,
        },
        restoreAfterFault: restoreFault.report, restoreWaitedMs: restoreFault.waitedMs,
        storeAfterFaultLoad: summarizeAudit(auditFaultAfterLoad),
        fingerprintAfterFault: { tick: fpFault.tick, frontierChunks: fpFault.frontierChunks, seats: fpFault.seats, roads: fpFault.roads, treeTiles: fpFault.treeTiles, geologyTiles: fpFault.geologyTiles, waterTiles: fpFault.waterTiles },
        repair: {
            waitedMs: faultRepairWait.waitedMs, timedOut: Boolean(faultRepairWait.timedOut),
            storeAfterSave: summarizeAudit(auditFaultAfterSave), repairHydrate, persist: repairPersist?.persist,
        },
        finalRestore: restoreFinal.report, finalRestoreWaitedMs: restoreFinal.waitedMs,
        storeFinal: summarizeAudit(auditFinal),
        fingerprintFinal: { tick: fpFinal.tick, frontierChunks: fpFinal.frontierChunks, seats: fpFinal.seats, roads: fpFinal.roads, treeTiles: fpFinal.treeTiles, geologyTiles: fpFinal.geologyTiles, waterTiles: fpFinal.waterTiles },
    };
    phase("flow (f) corrupt/legacy/missing recovery + repair", flowFStarted, {
        corruptKey, legacyKey, missingKeys, restoredAfterFault: restoreFault.report?.restored ?? null,
        restoredAfterRepair: repairHydrate?.restored ?? null, finalClean: auditFinal.clean,
    });

    // ── 10. Final state and host unchanged check ───────────────────
    const finalState = await readFingerprint();
    record.finalState = {
        worldId: finalState.worldId, worldSeed: finalState.worldSeed, terrainVersion: finalState.terrainVersion,
        generatorVersion: finalState.generatorVersion, frontierChunks: finalState.frontierChunks,
        worldCounts: finalState.worldCounts, seats: finalState.seats, roads: finalState.roads,
        buildingCount: finalState.buildings.length, tick: finalState.tick, year: finalState.year,
        storeSummary: summarizeAudit(auditFinal),
    };
    if (LIVE_BASE) {
        record.servedAfter = await fetchVersion();
        check(String(record.servedAfter?.commit || "").toLowerCase() === String(servedInfo.commit).toLowerCase(), "live host commit changed during the proof");
        check(String(record.servedAfter?.version || "") === String(servedInfo.version), "live host version changed during the proof");
    }
    // Expected failures may include benign browser disconnects during the
    // deliberate context close; report them without hiding app errors.
    say("page errors", JSON.stringify(record.pageErrors));
    say("console errors", JSON.stringify(record.consoleErrors));
    for (const error of record.pageErrors) failures.push("pageerror: " + error);
    for (const error of record.consoleErrors) {
        // A navigation away can log a benign net::ERR_ABORTED fetch for a pending request.
        if (/ERR_ABORTED|Failed to load resource.*about:blank/i.test(error)) continue;
        failures.push("console error: " + error);
    }
    record.ok = failures.length === 0;
    say("RESULT", record.ok ? "PASS" : "FAIL", JSON.stringify({ failures: failures.length, phases: record.timings.phases.length }));
} catch (error) {
    failures.push("fatal: " + String(error?.stack || error?.message || error));
    record.ok = false;
    try { say("FATAL", String(error?.stack || error)); } catch { /* ignore */ }
} finally {
    try { await context?.close(); } catch { /* already closed */ }
    if (server) await new Promise(done => server.close(done));
    try {
        if (process.env.CHUNK_PROOF_KEEP_PROFILE !== "1") await rm(userDataDir, { recursive: true, force: true });
        else record.userDataDir = userDataDir;
    } catch { /* best effort */ }
    record.generatedAt = new Date().toISOString();
    const proofPath = resolve(OUT, "proof.json");
    await writeFile(proofPath, JSON.stringify(record, null, 2) + "\n").catch(error => { console.error("Could not write proof.json", error); });
    if (!record.ok) {
        console.error("Chunk persistence lifecycle proof FAILED:");
        for (const failure of failures) console.error(" - " + failure);
        process.exitCode = 1;
    } else {
        console.log("Chunk persistence lifecycle proof PASSED:", JSON.stringify({
            version: record.version, commit: record.appCommit, live: record.live,
            chunks: record.finalState?.storeSummary?.count ?? null,
            screenshots: record.screenshots.length,
            proof: proofPath,
        }));
    }
}
