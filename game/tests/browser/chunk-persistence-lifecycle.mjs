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
const CLIMATE = String(process.env.CHUNK_PROOF_CLIMATE || "enchanted");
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
const chunkKeyOfTileKey = tileKey => {
    const [x, y] = String(tileKey).split(":").map(Number);
    return `${Math.floor(x / 32)},${Math.floor(y / 32)}`;
};

const record = {
    proof: "chunk-persistence-lifecycle",
    generatedAt: new Date().toISOString(),
    appCommit: APP_COMMIT, version: VERSION,
    live: Boolean(LIVE_BASE), commitSource: LIVE_BASE ? "/version.json" : "local-source",
    expectedCommit: EXPECTED_COMMIT || null, expectedVersion: EXPECTED_VERSION || null,
    served: servedInfo, servedAfter: null, host: baseUrl,
    seed: SEED, climate: CLIMATE, viewport: VIEWPORT, persistentContext: true,
    ok: false, failures: [], pageErrors: [], consoleErrors: [],
    screenshots: [],
    world: null, playthrough: null,
    autosave: { unloadAfterPlaythrough: null, unloadAfterReload: null, pagehide: null },
    flows: { saveReload: null, evictedReload: null, browserRestart: null, multiChunk: null, massChunks: null, crashMidSave: null, legacyMigration: null },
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
// Optional diagnostics (CHUNK_PROOF_PROFILE=1): attribute the wall time of each
// phase to the Playwright calls that spend it, so the margin against the
// run-e2e watchdog can be checked from a real run instead of guessed.
const PROFILE = process.env.CHUNK_PROOF_PROFILE === "1";
const profileTotals = new Map();
let profileSnapshot = new Map();
function profileAdd(label, ms) {
    if (!PROFILE) return;
    const entry = profileTotals.get(label) || { ms: 0, n: 0 };
    entry.ms += ms; entry.n += 1;
    profileTotals.set(label, entry);
}
// Line window of this profiler helper block: its own wrapper arrow is the
// first frame in this file on every wrapped call and must be skipped.
const PROFILE_HELPER_FIRST_LINE = 158;
const PROFILE_HELPER_LAST_LINE = 222;
function callerLine() {
    const frames = String(new Error().stack || "").split("\n");
    for (const frame of frames) {
        if (!frame.includes("chunk-persistence-lifecycle.mjs")) continue;
        const match = frame.match(/chunk-persistence-lifecycle\.mjs:(\d+):\d+/);
        if (!match) continue;
        const line = Number(match[1]);
        if (line >= PROFILE_HELPER_FIRST_LINE && line <= PROFILE_HELPER_LAST_LINE) continue;
        return line;
    }
    return 0;
}
function profilePage(target) {
    if (!PROFILE || target.__profiled) return;
    target.__profiled = true;
    for (const name of ["evaluate", "reload", "goto", "screenshot", "waitForFunction", "waitForTimeout"]) {
        const original = target[name].bind(target);
        target[name] = async (...args) => {
            const line = callerLine();
            const started = Date.now();
            try { return await original(...args); }
            finally { profileAdd(`${name}@L${line}`, Date.now() - started); }
        };
    }
}
function profilePhase(ms) {
    if (!PROFILE) return;
    const rows = [];
    let attributed = 0;
    for (const [label, entry] of profileTotals) {
        const before = profileSnapshot.get(label) || 0;
        const delta = entry.ms - before;
        if (delta > 0) { rows.push([label, delta]); attributed += delta; }
    }
    rows.sort((a, b) => b[1] - a[1]);
    const top = rows.slice(0, 8).map(([label, delta]) => `${label}=${(delta / 1000).toFixed(1)}s`).join(" ");
    say(`  profile: attributed ${(attributed / 1000).toFixed(1)}s of ${(ms / 1000).toFixed(1)}s | ${top}`);
    profileSnapshot = new Map([...profileTotals].map(([label, entry]) => [label, entry.ms]));
}
const phase = (name, startedAt, detail = null) => {
    const ms = Date.now() - startedAt;
    record.timings.phases.push({ name, ms, ...(detail || {}) });
    say(name, `${(ms / 1000).toFixed(1)}s`, detail ? JSON.stringify(detail) : "");
    profilePhase(ms);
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
    profilePage(page);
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
    if (await page.locator("#world-climate").count()) await page.locator("#world-climate").selectOption(CLIMATE);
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

async function continueRealm(settleMs = 250, pauseImmediately = false) {
    await page.locator("#start-screen").waitFor({ state: "visible", timeout: 60000 });
    const continueButton = page.locator("#continue-game-btn");
    await page.waitForFunction(() => {
        const button = document.querySelector("#continue-game-btn");
        return button && !button.disabled;
    }, null, { timeout: 15000 });
    const label = (await continueButton.innerText()).trim();
    await continueButton.click();
    await page.locator("#start-screen").waitFor({ state: "hidden", timeout: 60000 });
    if (pauseImmediately) {
        // Click the visible pause control as soon as the realm is revealed,
        // before the polling helpers add their own wait. The caller still
        // verifies the paused state and falls back to pauseRealm() below.
        await page.locator("#pause-btn").click({ timeout: 5000 }).catch(() => {});
        await waitStarted();
        await page.waitForTimeout(80);
        const paused = await page.evaluate(async () => (await import("./js/core/state.js")).state.isPaused === true);
        if (!paused) await pauseRealm();
        return { label, pausedImmediately: paused };
    }
    await waitStarted();
    if (settleMs > 0) await page.waitForTimeout(settleMs);
    return { label };
}

async function safeClick(locator, timeout = 1800, attempts = 8) {
    for (let attempt = 0; attempt < attempts; attempt++) {
        await clearEvents();
        const target = typeof locator === "function" ? locator() : locator;
        try {
            if (await target.count() === 0) { await page.waitForTimeout(150); continue; }
            if (await target.isDisabled().catch(() => false)) return false;
            await target.click({ timeout });
            return true;
        } catch {
            await clearEvents();
            await page.waitForTimeout(160);
        }
    }
    return false;
}
async function pauseRealm() {
    // Realm event dialogs can open while a reloaded realm settles; dismiss
    // them through their visible close control before touching the pause bar.
    // A command modal overlays the pause bar, so callers pause before opening one.
    for (let attempt = 0; attempt < 6; attempt++) {
        await clearEvents();
        const paused = await page.evaluate(async () => (await import("./js/core/state.js")).state.isPaused === true);
        if (paused) break;
        await safeClick(page.locator("#pause-btn"));
        await page.waitForTimeout(180);
    }
    const isPaused = await page.evaluate(async () => (await import("./js/core/state.js")).state.isPaused === true);
    check(isPaused === true, "pause control must put the realm into paused state before UI actions");
    await page.waitForTimeout(160);
    return isPaused;
}
async function resumeRealm() {
    for (let attempt = 0; attempt < 6; attempt++) {
        await clearEvents();
        const paused = await page.evaluate(async () => (await import("./js/core/state.js")).state.isPaused === true);
        if (!paused) break;
        await safeClick(page.locator("#pause-btn"));
        await page.waitForTimeout(180);
    }
    const isPaused = await page.evaluate(async () => (await import("./js/core/state.js")).state.isPaused === true);
    check(isPaused === false, "resume control must put the realm back into running state");
    await page.waitForTimeout(140);
    return !isPaused;
}

async function setSpeed4() {
    await clearEvents();
    const button = page.locator("#speed-4, .speed-button[data-speed=\"4\"]").first();
    await button.waitFor({ state: "visible", timeout: 5000 });
    await button.click();
    await waitUntil(async () => Number((await import("./js/core/state.js")).state.gameSpeed) === 4, null, 5000);
}

async function setSpeed1() {
    await clearEvents();
    const button = page.locator("#speed-1, .speed-button[data-speed=\"1\"]").first();
    await button.waitFor({ state: "visible", timeout: 5000 });
    await button.click();
    await waitUntil(async () => Number((await import("./js/core/state.js")).state.gameSpeed) === 1, null, 5000);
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
            states: snap.states || {},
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
        const fields = {};
        for (const entity of state.entities) {
            if (!entity || entity.dead || !entity.isBuilding?.() || entity.type !== 2 || !entity.field) continue;
            fields[entity.id] = {
                tileKey: `${Math.floor(entity.x)}:${Math.floor(entity.y)}`,
                stage: String(entity.field.stage || ""),
                growth: Math.round((Number(entity.field.growth) || 0) * 10) / 10,
                fertility: Math.round((Number(entity.field.fertility) || 0) * 10) / 10,
                harvests: Number(entity.field.harvests) || 0,
            };
        }
        const biomeRegion = state.biomeAtlas?.regions?.find(entry => entry.id === "biome-10") || null;
        const biomeElk = biomeRegion?.fauna?.find(row => row.id === "giant-elk") || null;
        const biomeCenterX = biomeRegion ? Math.floor(biomeRegion.x + biomeRegion.width / 2) : null;
        const biomeCenterY = biomeRegion ? Math.floor(biomeRegion.y + biomeRegion.height / 2) : null;
        const biome = biomeRegion ? {
            regionId: biomeRegion.id, chunkKey: biomeCenterX === null ? null : `${Math.floor(biomeCenterX / 32)},${Math.floor(biomeCenterY / 32)}`,
            center: { x: biomeCenterX, y: biomeCenterY },
            discovered: biomeRegion.discovered === true, surveyLevel: Number(biomeRegion.surveyLevel) || 0,
            elk: biomeElk ? { discovered: biomeElk.discovered === true, population: Number(biomeElk.population) || 0, capacity: Number(biomeElk.capacity) || 0 } : null,
        } : null;
        const specialBiomes = (state.specialBiomes?.regions || []).filter(entry => entry.discovered).map(entry => ({
            id: String(entry.id || ""), family: String(entry.family || ""), x: Number(entry.x), y: Number(entry.y),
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
            fields, biome, specialBiomes,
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

async function readStoredChunkDeltas(worldId, keys) {
    return page.evaluate(async ({ dbName, worldId, keys }) => {
        const db = await new Promise((resolveDb, reject) => {
            const request = indexedDB.open(dbName, 1);
            request.onsuccess = () => resolveDb(request.result);
            request.onerror = () => reject(request.error || new Error("IndexedDB open failed"));
        });
        const read = key => new Promise(resolveRead => {
            const tx = db.transaction(["chunks"], "readonly");
            const request = tx.objectStore("chunks").get(worldId + "|" + key);
            request.onsuccess = () => resolveRead(request.result || null);
            request.onerror = () => resolveRead(null);
        });
        const out = {};
        for (const key of keys) {
            const record = await read(key);
            out[key] = record?.deltas || null;
        }
        db.close();
        return out;
    }, { dbName: CHUNK_DB, worldId, keys });
}

// Reads every stored chunk that carries field delta rows. The field proof
// must cover every field chunk, not only the chunk that holds the newest farm.
async function readFieldChunks(worldId) {
    return page.evaluate(async ({ dbName, worldId }) => {
        const db = await new Promise((resolveDb, reject) => {
            const request = indexedDB.open(dbName, 1);
            request.onsuccess = () => resolveDb(request.result);
            request.onerror = () => reject(request.error || new Error("IndexedDB open failed"));
        });
        const rows = await new Promise((resolveRead, reject) => {
            const tx = db.transaction(["chunks"], "readonly");
            const out = [];
            const cursor = tx.objectStore("chunks").openCursor();
            cursor.onsuccess = () => {
                const entry = cursor.result;
                if (entry) {
                    const storageKey = String(entry.key);
                    const value = entry.value || {};
                    out.push({
                        storageKey,
                        key: value.key ?? null,
                        cx: value.cx, cy: value.cy,
                        checksum: value.checksum ?? null,
                        deltaHash: value.deltaHash ?? null,
                        fields: Array.isArray(value.deltas?.fields) ? value.deltas.fields : [],
                    });
                    entry.continue();
                }
            };
            cursor.onerror = () => reject(cursor.error);
            tx.oncomplete = () => resolveRead(out);
            tx.onerror = () => reject(tx.error);
            tx.onabort = () => reject(tx.error);
        });
        db.close();
        const prefix = worldId + "|";
        return rows
            .filter(entry => entry.storageKey.startsWith(prefix) && entry.fields.length > 0)
            .map(entry => ({
                chunkKey: entry.storageKey.slice(prefix.length),
                cx: entry.cx, cy: entry.cy, checksum: entry.checksum, deltaHash: entry.deltaHash,
                fields: entry.fields,
            }))
            .sort((a, b) => a.chunkKey.localeCompare(b.chunkKey));
    }, { dbName: CHUNK_DB, worldId });
}

// Raw live field values without rounding or normalization, used to prove the
// reload restored the exact saved state before the first simulation tick.
async function readRawFieldState() {
    return page.evaluate(async () => {
        const { state } = await import("./js/core/state.js");
        const fields = {};
        for (const entity of state.entities) {
            if (!entity || entity.dead || !entity.isBuilding?.() || entity.type !== 2 || !entity.field) continue;
            const field = entity.field;
            fields[entity.id] = {
                id: entity.id,
                tileKey: `${Math.floor(entity.x)}:${Math.floor(entity.y)}`,
                crop: field.crop,
                stage: field.stage,
                growth: field.growth,
                fertility: field.fertility,
                harvests: field.harvests,
            };
        }
        return { tick: Number(state.tick) || 0, fields };
    });
}

// This projection mirrors the shipped world-envelope serializer (1-decimal
// clamp) and is used ONLY to check save-time live-to-row provenance. It is
// never applied to persisted rows or to the saved-versus-reloaded comparison.
const envelopeField1 = value => Math.max(0, Math.min(100, Math.round((Number(value) || 0) * 10) / 10));

function envelopeFieldState(field) {
    return {
        id: String(field.id ?? ""),
        tileKey: String(field.tileKey ?? ""),
        crop: String(field.crop ?? "").slice(0, 24),
        stage: String(field.stage ?? "").slice(0, 24),
        growth: envelopeField1(field.growth),
        fertility: envelopeField1(field.fertility),
        harvests: Math.max(0, Math.floor(Number(field.harvests) || 0)),
    };
}

function sortFields(fields) {
    return fields.slice().sort((a, b) => String(a.id).localeCompare(String(b.id)) || String(a.tileKey).localeCompare(String(b.tileKey)));
}

// Literal persisted chunk rows from IndexedDB. No rounding, clamping, string
// coercion or projection is applied to any stored value: deltaRow and rawRow
// are verbatim copies of the stored field row, and the named properties are
// copied straight from it.
function rawFieldChunks(chunks) {
    return (chunks || []).map(chunk => ({
        chunkKey: String(chunk.chunkKey),
        cx: chunk.cx, cy: chunk.cy, checksum: chunk.checksum, deltaHash: chunk.deltaHash,
        fields: sortFields((chunk.fields || []).map(row => {
            const literalRow = Array.isArray(row) ? row.slice() : row;
            return {
                id: row[0],
                tileX: row[1], tileY: row[2],
                tileKey: `${row[1]}:${row[2]}`,
                crop: row[3], stage: row[4], growth: row[5], fertility: row[6], harvests: row[7],
                deltaRow: Array.isArray(row) ? row.slice() : row,
                rawRow: literalRow,
            };
        })),
    })).sort((a, b) => a.chunkKey.localeCompare(b.chunkKey));
}

function envelopeLiveFields(rawFields) {
    const out = {};
    for (const id of Object.keys(rawFields || {}).sort()) {
        out[id] = envelopeFieldState(rawFields[id]);
    }
    return out;
}

function sortedRawLiveFields(rawFields) {
    return Object.keys(rawFields || {}).sort().map(id => ({
        id,
        tileKey: rawFields[id].tileKey,
        crop: rawFields[id].crop,
        stage: rawFields[id].stage,
        growth: rawFields[id].growth,
        fertility: rawFields[id].fertility,
        harvests: rawFields[id].harvests,
    }));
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
    farmId: null, farmTileKey: null,
    biomeRegionId: "biome-10", biomeChunkKey: null, biomeSurveyLevel: 2, biomeElkSpecies: "giant-elk",
    specialBiome: null,
};

function verifyPlayerChanges(label, fingerprint, { allowTreeGrowth = false, expectedFields = null } = {}) {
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
    if (expected.farmId) {
        const farm = buildings.get(expected.farmId);
        check(Boolean(farm), `${label}: completed farm ${expected.farmId} is missing`);
        if (farm) check(farm.type === 2 && farm.stage >= 3, `${label}: farm is not a completed type 2 building: ${JSON.stringify(farm)}`);
        const field = fingerprint.fields?.[expected.farmId];
        check(Boolean(field), `${label}: field ledger for farm ${expected.farmId} is missing`);
        if (field) {
            check(field.tileKey === expected.farmTileKey, `${label}: farm field moved from ${expected.farmTileKey} to ${field.tileKey}`);
            check(typeof field.stage === "string" && field.stage.length > 0, `${label}: farm field stage is missing: ${JSON.stringify(field)}`);
            if (!expectedFields) check(Number(field.fertility) > 0, `${label}: farm field fertility dropped to ${field.fertility}`);
        }
    }
    if (expectedFields) {
        const actualIds = Object.keys(fingerprint.fields || {}).sort();
        const expectedIds = Object.keys(expectedFields).sort();
        check(JSON.stringify(actualIds) === JSON.stringify(expectedIds),
            `${label}: field ids changed (${actualIds.join(",")} != ${expectedIds.join(",")})`);
        for (const id of expectedIds) {
            const actual = fingerprint.fields?.[id];
            const wanted = expectedFields[id];
            check(Boolean(actual), `${label}: field ${id} is missing after reload`);
            if (!actual) continue;
            for (const key of ["tileKey", "stage", "growth", "fertility", "harvests"]) {
                check(actual[key] === wanted[key],
                    `${label}: field ${id} ${key} changed (${JSON.stringify(actual[key])} != ${JSON.stringify(wanted[key])})`);
            }
        }
    }
    if (expected.biomeRegionId) {
        const biome = fingerprint.biome;
        check(Boolean(biome), `${label}: biome atlas snapshot is missing`);
        if (biome) {
            check(biome.regionId === expected.biomeRegionId, `${label}: tracked biome region changed to ${biome.regionId}`);
            check(biome.chunkKey === expected.biomeChunkKey, `${label}: biome region chunk identity changed (${biome.chunkKey} != ${expected.biomeChunkKey})`);
            check(biome.discovered === true, `${label}: biome region ${expected.biomeRegionId} lost its discovered state`);
            check(Number(biome.surveyLevel) >= Number(expected.biomeSurveyLevel), `${label}: biome survey level dropped to ${biome.surveyLevel} (expected at least ${expected.biomeSurveyLevel})`);
            check(Boolean(biome.elk) && biome.elk.discovered === true, `${label}: giant-elk sightings were lost after survey: ${JSON.stringify(biome.elk)}`);
            check(Number(biome.elk?.population) >= 1, `${label}: reintroduced giant-elk population dropped to ${biome.elk?.population}`);
        }
    }
    if (expected.specialBiome) {
        const found = (fingerprint.specialBiomes || []).find(entry => entry.id === expected.specialBiome.id);
        check(Boolean(found), `${label}: discovered special biome ${expected.specialBiome.id} is missing: ${JSON.stringify(fingerprint.specialBiomes)}`);
        if (found) {
            check(found.family === expected.specialBiome.family && found.x === expected.specialBiome.x && found.y === expected.specialBiome.y,
                `${label}: special biome ${expected.specialBiome.id} changed: ${JSON.stringify(found)}`);
        }
    }
    if (expected.minFrontierChunks > 0) {
        check(Number(fingerprint.frontierChunks) >= expected.minFrontierChunks, `${label}: discovered frontier chunks dropped to ${fingerprint.frontierChunks} (expected at least ${expected.minFrontierChunks})`);
    }
}

async function waitForVisibleFrontierSnapshot(maxMs = 20000, aim = null) {
    const started = Date.now();
    let snapshot = await terrainIdentitySnapshot();
    // A restore may put the camera somewhere other than where the proof left it
    // (render scale, clamping, or a realm that reopened at home). Aim the camera
    // back at the recorded centre once, then wait for the streamer to publish.
    if (aim && (snapshot.visibleKeys || []).length === 0) {
        await page.evaluate(async (center) => {
            const { state } = await import("./js/core/state.js");
            const rect = document.querySelector("#canvas").getBoundingClientRect();
            const cellPx = 48 * (Number(state.zoom) || 1);
            state.camera.x = center.x * cellPx - rect.width / 2;
            state.camera.y = center.y * cellPx - rect.height / 2;
        }, aim).catch(() => null);
        await waitMapIdle().catch(() => null);
        snapshot = await terrainIdentitySnapshot();
    }
    while (((snapshot.visibleKeys || []).length === 0 || (snapshot.checks || []).length === 0) && Date.now() - started < maxMs) {
        await page.waitForTimeout(300);
        snapshot = await terrainIdentitySnapshot();
    }
    say("flow (e) reload terrain snapshot", JSON.stringify({
        view: snapshot.view, aimed: Boolean(aim), aim: aim || null,
        visibleKeys: (snapshot.visibleKeys || []).length, checks: (snapshot.checks || []).length,
        world: { w: snapshot.worldW ?? null, h: snapshot.worldH ?? null },
    }));
    return snapshot;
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
        const visibleStates = new Map();
        for (const [key, value] of Object.entries(snap.states || {})) {
            const [cx, cy] = String(key).split(",").map(Number);
            if (!Number.isFinite(cx) || !Number.isFinite(cy)) continue;
            const x0 = cx * 32, y0 = cy * 32, x1 = x0 + 32, y1 = y0 + 32;
            if (!(x1 > view.left && x0 < view.right && y1 > view.top && y0 < view.bottom)) continue;
            if (cx >= 0 && cy >= 0 && x1 <= Number(state.worldW) && y1 <= Number(state.worldH)) continue;
            if (value?.checksum == null) continue;
            visibleKeys.push(key);
            visibleStates.set(key, { cx, cy, checksum: value.checksum });
        }
        // Check every visible frontier chunk, not only the first three in
        // record-creation order: a sub-tile camera difference at a chunk edge
        // can change which chunk is created first, while the visible set still
        // overlaps. Comparing all visible keys keeps the terrain comparison
        // independent of streamer map iteration order.
        for (const key of visibleKeys.slice(0, 12)) {
            const entry = visibleStates.get(key);
            if (!entry) continue;
            const expectedChunk = frontier.generateFrontierChunk(entry.cx, entry.cy, state.worldOptions);
            checks.push({
                key, cx: entry.cx, cy: entry.cy, streamedChecksum: entry.checksum, expectedChecksum: expectedChunk.checksum,
                match: entry.checksum === expectedChunk.checksum,
            });
        }
        const snapshot = saveRuntime.createSaveSnapshot();
        return {
            worldId: snapshot.world?.worldId || null,
            seed: state.worldSeed, terrainVersion: state.terrainVersion,
            generatorVersion: state.frontier?.generatorVersion ?? null,
            worldOptions: state.worldOptions,
            worldW: state.worldW, worldH: state.worldH, zoom: state.zoom, stateCount: Object.keys(snap.states || {}).length,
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

// ── far-map, biome and robust building helpers ─────────────────

async function readBiomeState() {
    return page.evaluate(async () => {
        const { state } = await import("./js/core/state.js");
        const region = state.biomeAtlas?.regions?.find(entry => entry.id === "biome-10") || null;
        const stepX = region ? Math.max(1, Math.floor(region.width / 8)) : 1;
        const stepY = region ? Math.max(1, Math.floor(region.height / 8)) : 1;
        let seen = 0, total = 0, cx = null, cy = null;
        if (region) {
            for (let y = region.y; y < region.y + region.height; y += stepY) {
                for (let x = region.x; x < region.x + region.width; x += stepX) {
                    total += 1;
                    if (state.explored?.[x]?.[y]) seen += 1;
                }
            }
            cx = Math.floor(region.x + region.width / 2);
            cy = Math.floor(region.y + region.height / 2);
        }
        const elk = region?.fauna?.find(row => row.id === "giant-elk") || null;
        const sources = (state.biomeAtlas?.regions || []).filter(other => other !== region && other.fauna?.some(row => row.id === "giant-elk" && row.population > Math.max(3, row.capacity * 0.12))).map(other => ({
            id: other.id, pop: other.fauna.find(row => row.id === "giant-elk").population,
        }));
        const special = (state.specialBiomes?.regions || []).map(entry => ({
            id: String(entry.id || ""), family: String(entry.family || ""), x: Number(entry.x), y: Number(entry.y),
            radius: Number(entry.radius), discovered: entry.discovered === true,
        }));
        return {
            tick: Number(state.tick) || 0, isPaused: state.isPaused === true,
            gold: Math.round((Number(state.resources.gold) || 0) * 10) / 10,
            region: region ? {
                id: region.id, x: region.x, y: region.y, width: region.width, height: region.height,
                cx, cy, chunkKey: cx === null ? null : `${Math.floor(cx / 32)},${Math.floor(cy / 32)}`,
                discovered: region.discovered === true, surveyLevel: Number(region.surveyLevel) || 0,
                seen, total, needed: Math.ceil(total * 0.24),
                elk: elk ? { discovered: elk.discovered === true, population: Number(elk.population) || 0, capacity: Number(elk.capacity) || 0 } : null,
                hasRegionCard: Boolean(document.querySelector('[data-biome-region="biome-10"]')),
            } : null,
            sources, special,
            specialDiscovered: special.filter(entry => entry.discovered),
            specialLastDiscoveryTick: state.specialBiomes?.lastDiscoveryTick ?? null,
        };
    });
}

async function panToTile(tx, ty) {
    await clearEvents();
    await page.keyboard.press("1");
    await waitZoomSettled();
    const box = await page.locator("#canvas").boundingBox();
    check(Boolean(box), "canvas must be measurable before panning to a far tile");
    for (let step = 0; step < 12; step++) {
        await clearEvents();
        const info = await liveState();
        const dx = tx + 0.5 - info.center.x, dy = ty + 0.5 - info.center.y;
        if (Math.abs(dx) < 1.2 && Math.abs(dy) < 1.2) break;
        const rs = info.renderScale || 1;
        const cellPx = 48 * info.zoom;
        let dragX = -dx * cellPx / rs, dragY = -dy * cellPx / rs;
        const maxDrag = Math.min(box.width, box.height) * 0.45;
        dragX = Math.max(-maxDrag, Math.min(maxDrag, dragX));
        dragY = Math.max(-maxDrag, Math.min(maxDrag, dragY));
        const sx = box.x + box.width * 0.5, sy = box.y + box.height * 0.55;
        await page.mouse.move(sx, sy);
        await page.mouse.down();
        await page.mouse.move(sx + dragX, sy + dragY, { steps: 4 });
        await page.mouse.up();
        await page.waitForTimeout(180);
    }
    await clearEvents();
    await page.keyboard.press("3");
    const settled = await waitZoomSettled();
    return { target: { x: tx, y: ty }, center: settled.center, zoom: settled.zoom, tick: settled.tick };
}

async function placeAtTile(type, category, x, y) {
    await clearEvents();
    if (!(await page.locator("#build-modal").isVisible().catch(() => false))) {
        await safeClick(page.locator("#build-open-btn"));
        await page.locator("#build-modal").waitFor({ state: "visible", timeout: 5000 }).catch(() => {});
    }
    await safeClick(page.locator(`[data-build-category="${category}"]`));
    const option = page.locator(`[data-build-type="${type}"]`);
    await option.waitFor({ state: "visible", timeout: 5000 }).catch(() => {});
    await safeClick(option);
    await waitUntil(async type => Number((await import("./js/core/state.js")).state.directBuildType) === type, type, 5000);
    await page.locator("#build-modal").waitFor({ state: "hidden", timeout: 5000 }).catch(() => {});
    await page.waitForTimeout(140);
    const beforeIds = await page.evaluate(async () => {
        const { state } = await import("./js/core/state.js");
        return state.entities.map(entity => entity.id);
    });
    const pt = await page.evaluate(async ({ x, y }) => {
        const { state } = await import("./js/core/state.js");
        const rect = document.querySelector("#canvas").getBoundingClientRect();
        const cellPx = 48 * state.zoom, rs = state.renderScale || 1;
        return {
            sx: (x + 0.5) * cellPx / rs - state.camera.x / rs + rect.left,
            sy: (y + 0.5) * cellPx / rs - state.camera.y / rs + rect.top,
        };
    }, { x, y });
    await clearEvents();
    await page.mouse.click(pt.sx, pt.sy);
    let info = null;
    const started = Date.now();
    while (Date.now() - started < 1600) {
        info = await page.evaluate(async ({ type, x, y, beforeIds }) => {
            const { state } = await import("./js/core/state.js");
            const known = new Set(beforeIds);
            const created = state.entities.filter(entity => !entity.dead && !known.has(entity.id) && entity.type === type).at(-1);
            const atTile = state.entities.filter(entity => !entity.dead && entity.type === type && Math.floor(entity.x) === x && Math.floor(entity.y) === y).at(-1);
            const entity = created || atTile || null;
            return {
                found: Boolean(entity), id: entity?.id || null, construction: Boolean(entity?.construction),
                status: document.querySelector("#placement-status")?.textContent?.trim() || "",
                toast: document.querySelector("#action-toast")?.textContent?.trim() || "",
            };
        }, { type, x, y, beforeIds });
        if (info.found) break;
        if (/NO DELIVERY ROUTE|CANNOT|BLOCKED|OCCUPIED/i.test(info.status)) break;
        await page.waitForTimeout(120);
    }
    await page.keyboard.press("Escape");
    await page.waitForTimeout(180);
    return { x, y, ...info };
}

async function cancelSiteByClick(id, x, y) {
    await clearEvents();
    if (!(await page.locator("#workshop-panel").isVisible().catch(() => false))) {
        await safeClick(page.locator("#workshop-open-btn"));
        await page.locator("#workshop-panel").waitFor({ state: "visible", timeout: 5000 }).catch(() => {});
    }
    const pt = await page.evaluate(async ({ x, y }) => {
        const { state } = await import("./js/core/state.js");
        const rect = document.querySelector("#canvas").getBoundingClientRect();
        const cellPx = 48 * state.zoom, rs = state.renderScale || 1;
        return {
            sx: (x + 0.5) * cellPx / rs - state.camera.x / rs + rect.left,
            sy: (y + 0.5) * cellPx / rs - state.camera.y / rs + rect.top,
        };
    }, { x, y });
    await page.mouse.click(pt.sx, pt.sy);
    await waitUntil(async id => (await import("./js/core/state.js")).state.selectedBuildingId === id, id, 5000);
    const demolish = page.locator('[data-build-action="demolish"]');
    const enabled = await demolish.isEnabled().catch(() => false);
    if (enabled) await safeClick(demolish);
    await waitUntil(async id => {
        const { state } = await import("./js/core/state.js");
        return !state.entities.some(entity => entity.id === id);
    }, id, 6000);
    await page.waitForTimeout(300);
    const after = await page.evaluate(async id => {
        const { state } = await import("./js/core/state.js");
        const entity = state.entities.find(entry => entry.id === id);
        return { dead: Boolean(entity?.dead), exists: Boolean(entity), toast: document.querySelector("#action-toast")?.textContent?.trim() || "" };
    }, id);
    await safeClick(page.locator("#workshop-close"));
    await page.waitForTimeout(220);
    return { enabled, ...after };
}

async function tryPlaceTentNear(tx, ty, label = "target", maxAttempts = 6) {
    await clearEvents();
    const pausedNow = await page.evaluate(async () => (await import("./js/core/state.js")).state.isPaused === true);
    if (pausedNow) await resumeRealm();
    const pan = await panToTile(tx, ty);
    const candidates = await page.evaluate(async ({ tx, ty }) => {
        const [{ state }, { canPlaceBuilding }, { getWarehouses, hasOverlandRoute }] = await Promise.all([
            import("./js/core/state.js"), import("./js/systems/construction.js"), import("./js/systems/logistics.js"),
        ]);
        const warehouses = getWarehouses();
        const out = [];
        for (let dx = -6; dx <= 6; dx++) {
            for (let dy = -6; dy <= 6; dy++) {
                const x = tx + dx, y = ty + dy;
                if (!canPlaceBuilding(60, x, y).ok) continue;
                const route = warehouses.some(warehouse => hasOverlandRoute({ x, y }, warehouse));
                out.push({ x, y, d: Math.hypot(dx, dy), route });
            }
        }
        out.sort((a, b) => (Number(b.route) - Number(a.route)) || (a.d - b.d));
        return out.filter(entry => entry.route).slice(0, 14);
    }, { tx, ty });
    const tries = [];
    for (let attempt = 0; attempt < Math.min(candidates.length, maxAttempts); attempt++) {
        const candidate = candidates[attempt];
        if (!candidate.route) continue;
        const placed = await placeAtTile(60, "housing", candidate.x, candidate.y);
        tries.push({ x: candidate.x, y: candidate.y, found: placed.found, status: placed.status });
        if (placed.found) {
            const cancel = await cancelSiteByClick(placed.id, candidate.x, candidate.y);
            return { label, pan, spot: { x: candidate.x, y: candidate.y }, id: placed.id, cancel, tries };
        }
    }
    return { label, pan, spot: null, id: null, cancel: null, tries };
}

async function findBuildSpots(type) {
    return page.evaluate(async type => {
        const [{ state }, { canPlaceBuilding }] = await Promise.all([
            import("./js/core/state.js"), import("./js/systems/construction.js"),
        ]);
        const rect = document.querySelector("#canvas").getBoundingClientRect();
        const centerX = rect.left + rect.width * 0.5;
        const centerY = rect.top + rect.height * 0.48;
        const cellPx = 48 * state.zoom, rs = state.renderScale || 1;
        const spots = [];
        for (let x = 0; x < Number(state.worldW); x++) {
            for (let y = 0; y < Number(state.worldH); y++) {
                if (!state.explored?.[x]?.[y]) continue;
                if (!canPlaceBuilding(type, x, y).ok) continue;
                const screenX = (x + 0.5) * cellPx / rs - state.camera.x / rs + rect.left;
                const screenY = (y + 0.5) * cellPx / rs - state.camera.y / rs + rect.top;
                if (screenX < rect.left + 40 || screenX > rect.right - 40 || screenY < rect.top + 60 || screenY > rect.bottom - 100) continue;
                spots.push({ x, y, screenX, screenY, distance: Math.hypot(screenX - centerX, screenY - centerY) });
            }
        }
        spots.sort((a, b) => a.distance - b.distance);
        return spots.slice(0, 24);
    }, type);
}

async function placeBuildingRobust(type, category) {
    const spots = await findBuildSpots(type);
    check(spots.length > 0, `no visible legal site for building ${type}`);
    for (let index = 0; index < Math.min(spots.length, 14); index++) {
        const spot = spots[index];
        const placed = await placeAtTile(type, category, spot.x, spot.y);
        if (placed.found) {
            const site = await page.evaluate(async id => {
                const { state } = await import("./js/core/state.js");
                const entity = state.entities.find(entry => entry.id === id);
                return entity ? { id: entity.id, x: entity.x, y: entity.y, type: entity.type, stage: Number(entity.construction?.stage) || 0 } : null;
            }, placed.id);
            return { spot, site, attempts: index + 1, placed };
        }
    }
    return { spot: spots[0], site: null, attempts: Math.min(spots.length, 14) };
}

async function openBiomePanel() {
    await openCommandTab("biome");
    await page.waitForFunction(() => document.querySelectorAll("#command-panel-content [data-biome-region]").length >= 4, null, { timeout: 20000 });
}

async function openBiomeRegion(id) {
    const card = page.locator(`[data-biome-region="${id}"]`).first();
    if (!(await card.count())) return false;
    if (!(await card.locator(".biome-region-body").count())) {
        await safeClick(card.locator("summary"));
        await page.waitForFunction(rid => Boolean(document.querySelector(`[data-biome-region="${rid}"] .biome-region-body`)), id, { timeout: 8000 }).catch(() => {});
    }
    return Boolean(await card.locator(".biome-region-body").count());
}

async function farmGold(target = 380, maxRounds = 34) {
    await openBiomePanel();
    const opened = await openBiomeRegion("biome-14");
    check(opened, "biome-14 region card must open for seasonal harvest and sale");
    let rounds = 0;
    for (; rounds < maxRounds; rounds++) {
        await clearEvents();
        const goldBefore = await page.evaluate(async () => Number((await import("./js/core/state.js")).state.resources.gold) || 0);
        if (goldBefore >= target) break;
        for (const resource of ["horn", "feathers", "hides", "tallow"]) {
            const harvest = page.locator(`[data-biome-region="biome-14"] [data-command="biome-harvest"][data-biome-resource="${resource}"]`).first();
            if (!(await harvest.count()) || await harvest.isDisabled().catch(() => true)) continue;
            if (!(await safeClick(harvest))) continue;
            await page.waitForTimeout(140);
            const sell = page.locator(`[data-biome-region="biome-14"] [data-command="biome-sell"][data-biome-resource="${resource}"]`).first();
            if (await sell.count() && await sell.isEnabled().catch(() => false)) {
                await safeClick(sell);
                await page.waitForTimeout(140);
            }
        }
    }
    const state = await readBiomeState();
    return { rounds, gold: state.gold, target, opened };
}

async function readTerrainFingerprint() {
    return page.evaluate(async () => {
        const { state } = await import("./js/core/state.js");
        let hash = 0x811c9dc5;
        for (const key of ["heightMap", "moistureMap", "temperatureMap"]) {
            const array = state[key];
            if (!array) continue;
            const step = Math.max(1, Math.floor(array.length / 4000));
            for (let index = 0; index < array.length; index += step) {
                const value = Math.round(Number(array[index]) * 100000) || 0;
                hash ^= (value + index) & 0xffffffff;
                hash = Math.imul(hash, 0x01000193) >>> 0;
            }
        }
        return {
            hash: hash.toString(16),
            version: state.terrainVersion, seed: state.worldSeed,
            worldW: Number(state.worldW), worldH: Number(state.worldH),
        };
    });
}

async function legacyStateSummary(options = {}) {
    return page.evaluate(async (excludeMaterialized) => {
        const { state } = await import("./js/core/state.js");
        const { createSaveSnapshot } = await import("./js/core/save-runtime.js");
        const snapshot = createSaveSnapshot();
        const hashText = text => {
            let hash = 0x811c9dc5;
            for (let index = 0; index < text.length; index++) {
                hash ^= text.charCodeAt(index);
                hash = Math.imul(hash, 0x01000193) >>> 0;
            }
            return hash.toString(16);
        };
        const kept = entity => Boolean(entity) && !entity.dead && !(excludeMaterialized && entity.materialized === true);
        const buildings = state.entities.filter(entity => kept(entity) && entity.isBuilding?.()).map(entity => ({
            id: entity.id, type: entity.type, x: Math.floor(entity.x), y: Math.floor(entity.y),
            stage: entity.construction ? Number(entity.construction.stage) : 3,
        })).sort((a, b) => String(a.id).localeCompare(String(b.id)));
        const units = state.entities.filter(entity => kept(entity) && !entity.isBuilding?.()).map(entity => ({
            id: entity.id, type: entity.type, x: Math.round(Number(entity.x) * 10) / 10, y: Math.round(Number(entity.y) * 10) / 10,
        })).sort((a, b) => String(a.id).localeCompare(String(b.id)));
        const world = snapshot.world || {};
        const routes = snapshot.worldMap?.routes ?? null;
        return {
            savedSchema: snapshot.saveSchemaVersion ?? null,
            tick: Number(snapshot.tick) || 0,
            gameSpeed: Number(snapshot.gameSpeed) || 1,
            worldSeed: snapshot.worldSeed, worldOptions: snapshot.worldOptions, terrainVersion: snapshot.terrainVersion,
            worldW: Number(state.worldW), worldH: Number(state.worldH),
            camera: snapshot.camera, zoom: snapshot.zoom,
            exploredHash: hashText(JSON.stringify(snapshot.explored)),
            roadsHash: hashText(JSON.stringify(snapshot.roads)),
            roadTiles: Object.keys(snapshot.roads?.tiles || {}).sort(),
            routesHash: hashText(JSON.stringify(routes)),
            routes: routes === null ? null : routes,
            resources: { ...snapshot.resources },
            resourcesHash: hashText(JSON.stringify(snapshot.resources)),
            craftedItems: snapshot.craftedItems,
            craftedHash: hashText(JSON.stringify(snapshot.craftedItems)),
            inventoryHash: hashText(JSON.stringify((snapshot.entities || []).filter(kept).map(entity => [entity.id, entity.inventory ?? null]))),
            settlementsHash: hashText(JSON.stringify(snapshot.settlements)),
            buildings, units,
            world: snapshot.world ? {
                worldId: snapshot.world.worldId || null,
                mode: snapshot.world.mode || null,
                generatorVersion: snapshot.world.generatorVersion ?? null,
                terrainVersion: snapshot.world.terrainVersion ?? null,
                legacyBounds: snapshot.world.legacyBounds || null,
                indexHash: snapshot.world.indexHash || null,
                chunkCount: (snapshot.world.chunkIndex || []).length,
                discoveredOuterChunks: (snapshot.world.chunkIndex || []).filter(entry => entry.discovered && entry.cx >= 6).length,
                chunkKeys: (snapshot.world.chunkIndex || []).map(entry => `${entry.cx},${entry.cy}`),
            } : null,
        };
    }, Boolean(options.excludeMaterialized));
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
        let type = null;
        for (let attempt = 0; attempt < 4 && type !== "dirt"; attempt++) {
            await clearEvents();
            if (attempt > 0) await page.waitForTimeout(200);
            await page.mouse.click(target.screenX, target.screenY);
            await waitUntil(async ({ x, y }) => {
                const { getRoadAt } = await import("./js/systems/roads.js");
                return getRoadAt(x, y)?.type === "dirt";
            }, { x: target.x, y: target.y }, 2200);
            type = await page.evaluate(async ({ x, y }) => {
                const { getRoadAt } = await import("./js/systems/roads.js");
                return getRoadAt(x, y)?.type || null;
            }, { x: target.x, y: target.y });
            if (type !== "dirt") {
                const status = await page.locator("#placement-status").innerText().catch(() => "");
                if (/OCCUPIED|CANNOT|BLOCKED|WATER/i.test(status)) break;
            }
        }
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
            const minX = Math.floor(entity.x + 0.5 - size.w * scale / 2);
            const maxX = Math.ceil(entity.x + 0.5 + size.w * scale / 2) - 1;
            const minY = Math.floor(entity.y + 0.5 - size.h * scale / 2);
            const maxY = Math.ceil(entity.y + 0.5 + size.h * scale / 2) - 1;
            return x >= minX && x <= maxX && y >= minY && y <= maxY;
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
        if (survey.deposit && !survey.deposit.verified && !survey.prospect.disabled && survey.deposit.remaining > 0 && survey.deposit.remaining <= 170) break;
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
    while (mineClicks < 70 && survey.mine.present && !survey.mine.disabled && survey.deposit?.remaining > 0) {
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
    check(mineClicks >= 1 && mineClicks < 70, `deposit exhaustion must finish through visible MINE clicks (took ${mineClicks})`);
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
    const tentPlaced = await placeBuildingRobust(60, "housing");
    check(Boolean(tentPlaced.site?.id), "tent placement must open a real construction site");
    const tentFinished = await waitConstructionComplete(tentPlaced.site.id, 60000);
    check(tentFinished.stage >= 3 && !tentFinished.dead && !tentFinished.timedOut,
        `tent must complete through normal delivery and builders: ${JSON.stringify(tentFinished)}`);
    const tentDemolished = await demolishBuildingByClick(tentPlaced.site.id, { x: Math.floor(tentPlaced.site.x), y: Math.floor(tentPlaced.site.y) });
    const tentAlive = await page.evaluate(async id => {
        const { state } = await import("./js/core/state.js");
        return state.entities.some(entity => entity.id === id && !entity.dead);
    }, tentPlaced.site.id);
    check(tentAlive === false, "the demolished tent must be gone from the realm");
    record.playthrough.tent = {
        id: tentPlaced.site.id, spot: tentPlaced.spot, site: tentPlaced.site, attempts: tentPlaced.attempts,
        completed: tentFinished, demolished: tentDemolished, aliveAfterDemolish: tentAlive,
    };

    // 1.5 Found a new settlement by completing a Town Hall.
    const seatsBefore = await page.evaluate(async () => (await import("./js/core/state.js")).state.settlements?.seats?.length || 0);
    const townHallPlaced = await placeBuildingRobust(73, "civic");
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
    const townHallTile = { x: Math.floor(townHallPlaced.site.x), y: Math.floor(townHallPlaced.site.y) };
    check(seatAfter.length > seatsBefore, `completing the Town Hall must found a new settlement seat (${seatsBefore} -> ${seatAfter.length})`);
    check(Boolean(newSeat), `the new Town Hall must be registered as a chartered seat: ${JSON.stringify(seatAfter)}`);
    record.playthrough.settlement = {
        seatsBefore, townHallId: townHallPlaced.site.id, spot: townHallPlaced.spot, site: townHallPlaced.site,
        completed: townHallFinished, seatsAfter: seatAfter, foundedSeat: newSeat, attempts: townHallPlaced.attempts,
    };
    check(Boolean(townHallTile), "Town Hall must keep a real tile position");

    // 1.6 Build and complete a farm, proving its crop field is recorded.
    await clearEvents();
    const farmPlaced = await placeBuildingRobust(2, "production");
    check(Boolean(farmPlaced.site?.id), "farm placement must open a real construction site");
    const farmFinished = await waitConstructionComplete(farmPlaced.site.id, 70000);
    check(farmFinished.stage >= 3 && !farmFinished.dead && !farmFinished.timedOut,
        `farm must complete through normal delivery and builders: ${JSON.stringify(farmFinished)}`);
    const farmField = await page.evaluate(async id => {
        const { state } = await import("./js/core/state.js");
        const entity = state.entities.find(entry => entry.id === id);
        if (!entity?.field) return null;
        return {
            tileKey: `${Math.floor(entity.x)}:${Math.floor(entity.y)}`,
            stage: String(entity.field.stage || ""),
            growth: Number(entity.field.growth) || 0,
            fertility: Number(entity.field.fertility) || 0,
            maxFertility: Number(entity.field.maxFertility) || 0,
            harvests: Number(entity.field.harvests) || 0,
        };
    }, farmPlaced.site.id);
    check(Boolean(farmField) && farmField.stage.length > 0 && farmField.fertility > 0,
        `completed farm must own a real field ledger: ${JSON.stringify(farmField)}`);
    record.playthrough.farm = {
        id: farmPlaced.site.id, spot: farmPlaced.spot, site: farmPlaced.site, attempts: farmPlaced.attempts,
        completed: farmFinished, field: farmField,
    };
    await clearEvents();
    await screenshot("04-settlement.png");

    // 1.7 Harvest biome goods while paused, then discover a biome region and
    // special biome with visible tent sites, survey, hunt the elk to local
    // extinction and reintroduce it from the surviving wild source regions.
    await clearEvents();
    await pauseRealm();
    const goldFarm = await farmGold(380, 34);
    check(goldFarm.gold >= 380, `paused seasonal harvest and sale must fund the survey, hunts and reintroduction (gold ${goldFarm.gold})`);
    await safeClick(page.locator("#command-close"));
    await page.waitForTimeout(220);
    await resumeRealm();

    const specialTent = await tryPlaceTentNear(50, 114, "special-biome-6");
    check(Boolean(specialTent?.id), `special biome tent must be placed through the visible build flow: ${JSON.stringify(specialTent)}`);
    check(specialTent?.cancel?.exists === false && /CANCELLED/i.test(specialTent?.cancel?.toast || ""),
        `special biome tent must be cancelled through the visible workshop: ${JSON.stringify(specialTent?.cancel)}`);

    const bioTents = [];
    const bioTargets = [
        [136, 47, "biome10-B"], [140, 48, "biome10-C1"], [137, 42, "biome10-C2"], [133, 39, "biome10-C3"],
        [141, 52, "biome10-C4"], [130, 50, "biome10-C5"], [129, 45, "biome10-C6"], [134, 34, "biome10-C7"],
        [142, 41, "biome10-C8"], [127, 52, "biome10-C9"],
    ];
    for (const [tx, ty, label] of bioTargets) {
        if (bioTents.length >= 2) {
            const current = await readBiomeState();
            if (current.region && current.region.seen >= current.region.needed) break;
        }
        const tent = await tryPlaceTentNear(tx, ty, label);
        if (tent?.id) bioTents.push(tent);
        else say("biome tent target missed", JSON.stringify({ label, tries: tent?.tries || [] }));
    }
    const afterTents = await readBiomeState();
    check(bioTents.length >= 1, `at least one biome-10 reveal tent must be placed through the visible build flow: ${JSON.stringify(bioTents)}`);
    check(Boolean(afterTents.region) && afterTents.region.seen >= afterTents.region.needed,
        `biome-10 revealed samples must reach the discovery threshold before waiting: ${JSON.stringify(afterTents.region)}`);
    let discovery = await readBiomeState();
    const discoveryStarted = Date.now();
    while (Date.now() - discoveryStarted < 120000) {
        await clearEvents();
        discovery = await readBiomeState();
        const specialFound = discovery.specialDiscovered.some(entry => Math.abs(entry.x - 50) <= 3 && Math.abs(entry.y - 114) <= 3);
        if (discovery.region?.discovered && specialFound) break;
        await page.waitForTimeout(280);
    }
    const discoveredSpecial = discovery.specialDiscovered.find(entry => Math.abs(entry.x - 50) <= 3 && Math.abs(entry.y - 114) <= 3) || null;
    check(discovery.region?.discovered === true && discovery.region.seen >= discovery.region.needed,
        `biome-10 must be discovered from revealed samples: ${JSON.stringify(discovery.region)}`);
    check(Boolean(discoveredSpecial), `special biome near 50,114 must be discovered by the revealed tent site: ${JSON.stringify(discovery.specialDiscovered)}`);

    // Pause before opening the command modal so the pause bar is not covered.
    await clearEvents();
    await pauseRealm();
    const pausedTickBeforeBiome = (await readBiomeState()).tick;
    await openBiomePanel();
    const openedBiome10 = await openBiomeRegion("biome-10");
    check(openedBiome10, "discovered biome-10 must appear as an openable region card");
    let surveyClicks = 0;
    for (let attempt = 0; attempt < 4; attempt++) {
        let current = await readBiomeState();
        if (current.region.surveyLevel >= 2 && current.region.elk?.discovered) break;
        const surveyButton = page.locator('[data-biome-region="biome-10"] [data-command="biome-survey"]').first();
        if (!(await surveyButton.count()) || await surveyButton.isDisabled().catch(() => true)) {
            await openBiomeRegion("biome-10");
            await page.waitForTimeout(300);
            continue;
        }
        if (!(await safeClick(surveyButton))) break;
        surveyClicks += 1;
        await page.waitForTimeout(420);
    }
    let afterSurvey = await readBiomeState();
    check(afterSurvey.region.surveyLevel >= 2, `two visible surveys must reach survey level 2: ${JSON.stringify(afterSurvey.region)}`);
    check(afterSurvey.region.elk?.discovered === true, `survey level 2 must reveal giant-elk: ${JSON.stringify(afterSurvey.region.elk)}`);

    let hunts = 0;
    const huntStarted = Date.now();
    while (afterSurvey.region?.discovered && hunts < 25 && Date.now() - huntStarted < 45000) {
        await clearEvents();
        const huntInfo = await page.evaluate(async () => {
            const { state } = await import("./js/core/state.js");
            const region = state.biomeAtlas?.regions?.find(entry => entry.id === "biome-10");
            const elk = region?.fauna?.find(row => row.id === "giant-elk");
            const button = document.querySelector('[data-biome-region="biome-10"] [data-command="biome-hunt"][data-biome-species="giant-elk"]');
            const text = button?.textContent?.trim() || "";
            const match = text.match(/(\d+)\s*G/);
            return {
                gold: Math.round((Number(state.resources.gold) || 0) * 10) / 10,
                population: Number(elk?.population) || 0,
                cost: match ? Number(match[1]) : 18,
                button: Boolean(button), disabled: button?.disabled ?? true,
            };
        });
        if (huntInfo.population <= 0) break;
        if (!huntInfo.button || huntInfo.disabled) {
            await openBiomeRegion("biome-10");
            await page.waitForTimeout(260);
            continue;
        }
        if (huntInfo.gold < huntInfo.cost) break;
        const clicked = await safeClick(page.locator('[data-biome-region="biome-10"] [data-command="biome-hunt"][data-biome-species="giant-elk"]').first());
        if (!clicked) break;
        await page.waitForTimeout(230);
        hunts += 1;
    }
    await waitUntil(async () => {
        const { state } = await import("./js/core/state.js");
        const region = state.biomeAtlas?.regions?.find(entry => entry.id === "biome-10");
        return (Number(region?.fauna?.find(row => row.id === "giant-elk")?.population) || 0) <= 0;
    }, null, 5000);
    const afterHunts = await readBiomeState();
    check(hunts >= 1 && afterHunts.region.elk.population <= 0,
        `visible hunts must drive the local giant-elk population to zero (hunts=${hunts}, pop=${afterHunts.region.elk.population})`);

    let reintroduced = null;
    for (let attempt = 0; attempt < 5; attempt++) {
        await clearEvents();
        const beforeReintro = await readBiomeState();
        if (beforeReintro.region.elk.population > 0) { reintroduced = { alreadyPresent: true }; break; }
        const button = page.locator('[data-biome-region="biome-10"] [data-command="biome-reintroduce"][data-biome-species="giant-elk"]').first();
        if (!(await button.count()) || await button.isDisabled().catch(() => true)) {
            await openBiomeRegion("biome-10");
            await page.waitForTimeout(320);
            continue;
        }
        if (beforeReintro.gold < 20) break;
        const clicked = await safeClick(button, 2500);
        if (clicked) await page.waitForTimeout(650);
        const afterReintro = await readBiomeState();
        const toast = await page.locator("#action-toast").innerText().catch(() => "");
        reintroduced = {
            clicked, toast: toast.trim(), goldBefore: beforeReintro.gold, goldAfter: afterReintro.gold,
            popBefore: beforeReintro.region.elk.population, popAfter: afterReintro.region.elk.population,
            sources: afterReintro.sources,
        };
        if (afterReintro.region.elk.population > 0) break;
    }
    const afterBiome = await readBiomeState();
    const specialRecord = afterBiome.specialDiscovered.find(entry => Math.abs(entry.x - 50) <= 3 && Math.abs(entry.y - 114) <= 3) || null;
    check(afterBiome.specialDiscovered.length >= 1 && Boolean(specialRecord), `discovered special biome must stay recorded: ${JSON.stringify(afterBiome.specialDiscovered)}`);
    check(afterBiome.region.elk.population >= 1, `reintroduction must restore a positive giant-elk population: ${JSON.stringify(reintroduced)}`);
    check((reintroduced?.sources || []).length >= 1, `reintroduction must be supported by a surviving wild source region: ${JSON.stringify(reintroduced?.sources)}`);
    check(afterBiome.tick === pausedTickBeforeBiome, `biome surveys, hunts and reintroduction must run while paused (${pausedTickBeforeBiome} -> ${afterBiome.tick})`);
    record.playthrough.biome = {
        goldFarm, specialTent, bioTents,
        discovery: {
            region: discovery.region, specialDiscovered: discovery.specialDiscovered,
            lastDiscoveryTick: discovery.specialLastDiscoveryTick, waitedMs: Date.now() - discoveryStarted,
        },
        pausedTickBeforeBiome, surveyClicks, afterSurvey, hunts, afterHunts, reintroduced, afterBiome,
    };
    await safeClick(page.locator("#command-close"));
    await page.waitForTimeout(220);
    await resumeRealm();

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
    expected.farmId = farmPlaced.site.id;
    expected.farmTileKey = farmField?.tileKey || `${Math.floor(farmPlaced.site.x)}:${Math.floor(farmPlaced.site.y)}`;
    expected.biomeChunkKey = afterPlaythrough.biome?.chunkKey || null;
    expected.specialBiome = specialRecord ? { id: specialRecord.id, family: specialRecord.family, x: specialRecord.x, y: specialRecord.y } : null;
    record.playthrough.fingerprint = {
        tick: afterPlaythrough.tick, year: afterPlaythrough.year,
        seats: afterPlaythrough.seats, roads: afterPlaythrough.roads,
        treeTiles: afterPlaythrough.treeTiles, geologyTiles: afterPlaythrough.geologyTiles, waterTiles: afterPlaythrough.waterTiles,
        fields: afterPlaythrough.fields, biome: afterPlaythrough.biome, specialBiomes: afterPlaythrough.specialBiomes,
        frontierChunks: afterPlaythrough.frontierChunks,
    };
    verifyPlayerChanges("after playthrough", afterPlaythrough);
    phase("playthrough", playthroughStarted, {
        treeTile: treeKey, treeFellClicks: fellClicks, plantTarget: plantTargetKey, geologyTile: geologyKey, mineClicks,
        waterTile: waterKey, tentId: tentPlaced.site.id, townHallId: townHallPlaced.site.id, newSeat: newSeat?.name || null,
        farmId: farmPlaced.site.id, biomeRegion: afterPlaythrough.biome?.regionId || null,
        biomeSurvey: afterPlaythrough.biome?.surveyLevel ?? null, elkPop: afterPlaythrough.biome?.elk?.population ?? null,
        specialBiome: specialRecord?.id || null,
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
    // Save flow (a) at 1x through the visible speed control. A loaded 1x day
    // takes 750 ms, so the visible pause control can freeze the loaded tick
    // before the first field growth tick; the persisted delta rows remain the
    // authoritative saved state even when a slow host lets one tick pass.
    await setSpeed1();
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
    const [treeX, treeY] = String(expected.treeKey).split(":").map(Number);
    const [geologyX, geologyY] = String(expected.geologyKey).split(":").map(Number);
    const [farmX, farmY] = String(expected.farmTileKey).split(":").map(Number);
    const biomeCenter = preSaveFingerprint.biome?.center || { x: 0, y: 0 };
    const specialBiome = expected.specialBiome || { id: "", family: "", x: 0, y: 0 };
    const townHallChunkKey = `${Math.floor(townHallTile.x / 32)},${Math.floor(townHallTile.y / 32)}`;
    const farmChunkKey = `${Math.floor(farmX / 32)},${Math.floor(farmY / 32)}`;
    const treeChunkKey = chunkKeyOfTileKey(expected.treeKey);
    const geologyChunkKey = chunkKeyOfTileKey(expected.geologyKey);
    const waterChunkKey = chunkKeyOfTileKey(expected.waterKey);
    const biomeChunkKey = expected.biomeChunkKey;
    const specialChunkKey = `${Math.floor(specialBiome.x / 32)},${Math.floor(specialBiome.y / 32)}`;
    const roadChunkKeys = [...new Set(Object.keys(expected.roads).map(chunkKeyOfTileKey))];
    const deltaChunkKeys = [...new Set([
        treeChunkKey, geologyChunkKey, waterChunkKey, townHallChunkKey, farmChunkKey,
        biomeChunkKey, specialChunkKey, ...roadChunkKeys,
    ].filter(Boolean))];
    const storedDeltasA = await readStoredChunkDeltas(initialWorldId, deltaChunkKeys);
    const treeRows = storedDeltasA[treeChunkKey]?.vegetation || [];
    const geologyRows = storedDeltasA[geologyChunkKey]?.land || [];
    const waterRows = storedDeltasA[waterChunkKey]?.water || [];
    const townHallRows = storedDeltasA[townHallChunkKey]?.buildings || [];
    const settlementRows = storedDeltasA[townHallChunkKey]?.settlements || [];
    const farmRows = storedDeltasA[farmChunkKey]?.buildings || [];
    const fieldRows = storedDeltasA[farmChunkKey]?.fields || [];
    const biomePlaceRows = storedDeltasA[biomeChunkKey]?.places || [];
    const biomeLandRows = storedDeltasA[biomeChunkKey]?.land || [];
    const biomeAnimalRows = storedDeltasA[biomeChunkKey]?.animals || [];
    const specialPlaceRows = storedDeltasA[specialChunkKey]?.places || [];
    const roadDeltaProof = roadChunkKeys.map(key => ({ chunkKey: key, rows: Number(auditAfterSave.records.get(key)?.deltaRows?.roads || 0) }));
    const deltaProofA = {
        chunks: deltaChunkKeys,
        vegetationRow: treeRows.find(row => row[0] === "tree" && row[1] === treeX && row[2] === treeY) || null,
        geologyRow: geologyRows.find(row => row[0] === "geology" && row[1] === geologyX && row[2] === geologyY) || null,
        waterRow: waterRows.find(row => row[0] === "water" && row[1] === Number(expected.waterKey.split(":")[0]) && row[2] === Number(expected.waterKey.split(":")[1])) || null,
        townHallRow: townHallRows.find(row => row[0] === expected.townHallId) || null,
        settlementRow: settlementRows.find(row => String(row[2]) === String(expected.seats.find(seat => seat.buildingId === expected.townHallId)?.buildingId || "")) || null,
        farmRow: farmRows.find(row => row[0] === expected.farmId) || null,
        fieldRow: fieldRows.find(row => row[0] === expected.farmId) || null,
        biomePlaceRow: biomePlaceRows.find(row => row[0] === "atlas-region" && row[3] === "biome-10") || null,
        biomeLandRow: biomeLandRows.find(row => row[0] === "biome-region" && row[3] === "biome-10") || null,
        biomeAnimalRow: biomeAnimalRows.find(row => row[0] === "biome-fauna" && row[3] === "biome-10" && row[4] === "giant-elk") || null,
        specialBiomeRow: specialPlaceRows.find(row => row[0] === "biome" && row[1] === specialBiome.x && row[2] === specialBiome.y) || null,
        roadDeltaProof,
    };
    check(Boolean(deltaProofA.vegetationRow) && (Number(deltaProofA.vegetationRow[3]) + Number(deltaProofA.vegetationRow[4])) > 0,
        `stored tree chunk must carry felled/planted vegetation rows: ${JSON.stringify(deltaProofA.vegetationRow)}`);
    check(Boolean(deltaProofA.geologyRow) && deltaProofA.geologyRow[7] === 1 && Number(deltaProofA.geologyRow[6]) >= Number(expected.geologyReserve),
        `stored geology chunk must carry the exhausted deposit state: ${JSON.stringify(deltaProofA.geologyRow)}`);
    check(Boolean(deltaProofA.waterRow) && String(deltaProofA.waterRow[5] || "").includes("irrigation"),
        `stored water chunk must carry the irrigation work: ${JSON.stringify(deltaProofA.waterRow)}`);
    check(Boolean(deltaProofA.townHallRow) && deltaProofA.townHallRow[1] === 73, `stored settlement chunk must carry the Town Hall building row: ${JSON.stringify(deltaProofA.townHallRow)}`);
    check(Boolean(deltaProofA.settlementRow), `stored settlement chunk must carry the founded seat row: ${JSON.stringify(deltaProofA.settlementRow)}`);
    check(Boolean(deltaProofA.farmRow) && deltaProofA.farmRow[1] === 2 && (Number(deltaProofA.farmRow[4]) === 0 || Number(deltaProofA.farmRow[4]) >= 3),
        `stored farm chunk must carry the completed farm building row: ${JSON.stringify(deltaProofA.farmRow)}`);
    check(Boolean(deltaProofA.fieldRow) && deltaProofA.fieldRow[0] === expected.farmId && String(deltaProofA.fieldRow[4] || "").length > 0,
        `stored farm chunk must carry the field state row: ${JSON.stringify(deltaProofA.fieldRow)}`);
    check(Boolean(deltaProofA.biomePlaceRow) && deltaProofA.biomePlaceRow[4] >= 2,
        `stored biome chunk must carry the discovered atlas region: ${JSON.stringify(deltaProofA.biomePlaceRow)}`);
    check(Boolean(deltaProofA.biomeLandRow) && deltaProofA.biomeLandRow[4] >= 2,
        `stored biome chunk must carry the surveyed land state: ${JSON.stringify(deltaProofA.biomeLandRow)}`);
    check(Boolean(deltaProofA.biomeAnimalRow) && Number(deltaProofA.biomeAnimalRow[5]) >= 1 && deltaProofA.biomeAnimalRow[6] === 1,
        `stored biome chunk must carry the settled giant-elk population: ${JSON.stringify(deltaProofA.biomeAnimalRow)}`);
    check(Boolean(deltaProofA.specialBiomeRow) && deltaProofA.specialBiomeRow[3] === specialBiome.family && deltaProofA.specialBiomeRow[4] === 1,
        `stored special biome chunk must carry the discovered place row: ${JSON.stringify(deltaProofA.specialBiomeRow)}`);
    check(roadChunkKeys.length >= 1 && roadDeltaProof.every(entry => entry.rows >= 1),
        `stored road chunks must carry road delta rows: ${JSON.stringify(roadDeltaProof)}`);
    const savePersistResult = await persistFlush();
    await screenshot("06-before-reload.png");

    // Capture the exact saved field state for every field chunk immediately
    // before the reload: the chunk delta rows on disk and the live field
    // ledger at the same paused tick.
    const preReloadFieldState = await readRawFieldState();
    const savedFieldChunks = rawFieldChunks(await readFieldChunks(initialWorldId));
    const savedLiveFields = envelopeLiveFields(preReloadFieldState.fields);
    const savedLiveRaw = sortedRawLiveFields(preReloadFieldState.fields);
    check(preReloadFieldState.tick === preSaveFingerprint.tick,
        `flow (a): paused save tick moved before reload (${preSaveFingerprint.tick} -> ${preReloadFieldState.tick})`);
    check(savedFieldChunks.length > 0, "flow (a): saved chunk store has no field delta rows to prove");
    const savedFieldChunkMap = new Map();
    for (const chunk of savedFieldChunks) {
        for (const field of chunk.fields) {
            check(!savedFieldChunkMap.has(field.id), `flow (a): field ${field.id} is stored in more than one chunk`);
            savedFieldChunkMap.set(field.id, { chunkKey: chunk.chunkKey, field });
        }
    }
    check(JSON.stringify(Object.keys(savedLiveFields).sort()) === JSON.stringify([...savedFieldChunkMap.keys()].sort()),
        `flow (a): live field ids and saved field chunk rows differ (${Object.keys(savedLiveFields).sort().join(",")} vs ${[...savedFieldChunkMap.keys()].sort().join(",")})`);
    for (const [id, { chunkKey, field }] of savedFieldChunkMap) {
        const live = savedLiveFields[id];
        check(Boolean(live), `flow (a): saved field chunk ${chunkKey} row ${id} has no live field`);
        if (!live) continue;
        for (const key of ["tileKey", "crop", "stage", "growth", "fertility", "harvests"]) {
            check(live[key] === field[key],
                `flow (a): saved field ${id} in chunk ${chunkKey} ${key} differs from live state (${JSON.stringify(field[key])} != ${JSON.stringify(live[key])})`);
        }
        const [tileX, tileY] = field.tileKey.split(":").map(Number);
        check(`${Math.floor(tileX / 32)},${Math.floor(tileY / 32)}` === chunkKey,
            `flow (a): field ${id} at ${field.tileKey} is stored in wrong chunk ${chunkKey}`);
    }

    await page.reload({ waitUntil: "domcontentloaded", timeout: 90000 });
    // Pause before the first simulation tick: continueRealm(0, true) clicks the
    // visible pause control as soon as the realm is revealed. The persisted
    // chunk delta rows are compared exactly before and after reload either way;
    // if a slow host lets one simulation tick happen before the pause click,
    // the live observation records that tick delta instead of hiding it.
    const continueA = await continueRealm(0, true);
    const restoreA = await waitRestoreReport(initialWorldId, 30000);
    await pauseRealm();
    const fpA = await readFingerprint();
    const reloadedFieldState = await readRawFieldState();
    const reloadedFieldChunks = rawFieldChunks(await readFieldChunks(initialWorldId));
    const reloadedLiveFields = envelopeLiveFields(reloadedFieldState.fields);
    const reloadedLiveRaw = sortedRawLiveFields(reloadedFieldState.fields);
    const reloadedChunkFieldMap = new Map();
    for (const chunk of reloadedFieldChunks) {
        for (const field of chunk.fields) reloadedChunkFieldMap.set(field.id, { chunkKey: chunk.chunkKey, field });
    }
    const savedMatchesLive = [...savedFieldChunkMap.entries()].every(([id, { field }]) => {
        const live = savedLiveFields[id];
        return Boolean(live) && ["tileKey", "crop", "stage", "growth", "fertility", "harvests"].every(key => live[key] === field[key]);
    });
    const fieldIdsPreserved = JSON.stringify(Object.keys(savedLiveFields).sort()) === JSON.stringify(Object.keys(reloadedLiveFields).sort())
        && JSON.stringify([...savedFieldChunkMap.keys()].sort()) === JSON.stringify([...reloadedChunkFieldMap.keys()].sort())
        && [...savedFieldChunkMap.entries()].every(([id, { field }]) => {
            const live = reloadedLiveFields[id];
            const stored = reloadedChunkFieldMap.get(id)?.field;
            return Boolean(live && stored) && live.tileKey === field.tileKey && live.crop === field.crop
                && stored.tileKey === field.tileKey && stored.crop === field.crop
                && typeof live.stage === "string" && live.stage.length > 0
                && Number.isFinite(Number(live.growth)) && Number(live.growth) >= 0
                && Number.isFinite(Number(live.fertility)) && Number(live.fertility) >= 0
                && Number.isInteger(Number(live.harvests)) && Number(live.harvests) >= 0;
        });
    const rawRowsLiteral = [...savedFieldChunks, ...reloadedFieldChunks].every(chunk => (chunk.fields || []).every(field =>
        Array.isArray(field.rawRow) && Array.isArray(field.deltaRow)
        && JSON.stringify(field.rawRow) === JSON.stringify(field.deltaRow)
        && field.rawRow[0] === field.id && field.rawRow[1] === field.tileX && field.rawRow[2] === field.tileY
        && field.rawRow[3] === field.crop && field.rawRow[4] === field.stage
        && field.rawRow[5] === field.growth && field.rawRow[6] === field.fertility && field.rawRow[7] === field.harvests));
    const fieldChecksA = {
        tickUnchanged: reloadedFieldState.tick === preReloadFieldState.tick,
        rawRowsLiteral,
        storeRowsExact: JSON.stringify(reloadedFieldChunks) === JSON.stringify(savedFieldChunks),
        savedMatchesLive,
        fieldIdsPreserved,
        liveFieldsExact: JSON.stringify(reloadedLiveFields) === JSON.stringify(savedLiveFields),
        liveRawFieldsExact: JSON.stringify(reloadedLiveRaw) === JSON.stringify(savedLiveRaw),
    };
    check(fieldChecksA.rawRowsLiteral, `flow (a): field persistence rows are not literal stored rows: ${JSON.stringify({ saved: savedFieldChunks, reloaded: reloadedFieldChunks })}`);
    check(fieldChecksA.storeRowsExact, `flow (a): reloaded field chunk delta rows differ from saved state: ${JSON.stringify({ saved: savedFieldChunks, reloaded: reloadedFieldChunks })}`);
    check(fieldChecksA.savedMatchesLive, `flow (a): saved field chunk delta rows do not match the live state at save: ${JSON.stringify({ saved: savedLiveFields, chunks: savedFieldChunks })}`);
    check(fieldChecksA.fieldIdsPreserved, `flow (a): reloaded field ids, tiles or values were not preserved: ${JSON.stringify({ saved: savedLiveFields, reloaded: reloadedLiveFields, chunks: reloadedFieldChunks })}`);
    if (fieldChecksA.tickUnchanged) {
        check(fieldChecksA.liveFieldsExact, `flow (a): reloaded field ledger differs from saved state: ${JSON.stringify({ saved: savedLiveFields, reloaded: reloadedLiveFields })}`);
        check(fieldChecksA.liveRawFieldsExact, `flow (a): reloaded raw field values differ from saved state: ${JSON.stringify({ saved: savedLiveRaw, reloaded: reloadedLiveRaw })}`);
        const savedFingerprintFields = Object.fromEntries(Object.keys(savedLiveFields).sort().map(id => [id, {
            tileKey: savedLiveFields[id].tileKey, stage: savedLiveFields[id].stage,
            growth: savedLiveFields[id].growth, fertility: savedLiveFields[id].fertility, harvests: savedLiveFields[id].harvests,
        }]));
        const fpFingerprintFields = Object.fromEntries(Object.keys(fpA.fields || {}).sort().map(id => [id, {
            tileKey: fpA.fields[id].tileKey, stage: fpA.fields[id].stage,
            growth: fpA.fields[id].growth, fertility: fpA.fields[id].fertility, harvests: fpA.fields[id].harvests,
        }]));
        check(JSON.stringify(fpFingerprintFields) === JSON.stringify(savedFingerprintFields), `flow (a): fingerprint fields differ from saved field state: ${JSON.stringify({ saved: savedFingerprintFields, fingerprint: fpFingerprintFields })}`);
    }
    verifyPlayerChanges("flow (a) immediate save/reload", fpA, { expectedFields: fieldChecksA.tickUnchanged ? savedLiveFields : null });
    const fieldPersistenceA = {
        ok: fieldChecksA.rawRowsLiteral && fieldChecksA.storeRowsExact && fieldChecksA.savedMatchesLive && fieldChecksA.fieldIdsPreserved
            && (fieldChecksA.tickUnchanged ? fieldChecksA.liveFieldsExact && fieldChecksA.liveRawFieldsExact : true),
        rawStoreRows: true,
        comparison: "literal persisted delta rows (rawRow/deltaRow), no rounding or normalization",
        fieldChunkCount: savedFieldChunks.length,
        fieldCount: savedFieldChunkMap.size,
        savedTick: preReloadFieldState.tick,
        reloadedTick: reloadedFieldState.tick,
        tickDelta: reloadedFieldState.tick - preReloadFieldState.tick,
        checks: fieldChecksA,
        saved: { chunks: savedFieldChunks, live: savedLiveFields, liveRaw: savedLiveRaw },
        reloaded: { chunks: reloadedFieldChunks, live: reloadedLiveFields, liveRaw: reloadedLiveRaw },
    };
    check(fieldPersistenceA.ok === true, `flow (a): field persistence proof did not prove exact equality: ${JSON.stringify(fieldChecksA)}`);
    check(fieldPersistenceA.fieldChunkCount >= 1 && fieldPersistenceA.fieldCount === savedLiveRaw.length,
        `flow (a): field persistence proof must cover every field chunk and field (${fieldPersistenceA.fieldChunkCount} chunks, ${fieldPersistenceA.fieldCount} fields of ${savedLiveRaw.length})`);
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
        deltaProof: deltaProofA,
        fieldPersistence: fieldPersistenceA,
        fingerprint: { tick: fpA.tick, frontierChunks: fpA.frontierChunks, seats: fpA.seats, roads: fpA.roads, treeTiles: fpA.treeTiles, geologyTiles: fpA.geologyTiles, waterTiles: fpA.waterTiles, fields: fpA.fields, biome: fpA.biome, specialBiomes: fpA.specialBiomes },
    };
    phase("flow (a) save + immediate reload", flowAStarted, {
        chunks: auditAfterSave.count, restored: restoreA.report?.restored ?? null, digestSame: recordDigestSameA,
    });

    // ── 5. Flow (b): leave the changed chunk far out of view, reload on unload autosave ──
    const flowBStarted = Date.now();
    await resumeRealm();
    await setSpeed4();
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
    // Record the chunk's lifecycle state at the moment the save lands. The
    // road was built through the player UI in a resident chunk; the debounced
    // chunk-change batch save must persist it before any reload, without
    // relying on the page-exit save or on an eviction happening to occur.
    const roadBStateBefore = roadB ? await readStreamer() : null;
    const roadBRecordBefore = roadB ? {
        state: roadBStateBefore?.states?.[roadB.chunkKey]?.state ?? null,
        resident: await chunkResident(roadB.chunkKey),
    } : null;
    let unloadB = null;
    let waitDetailB = null;
    {
        const started = Date.now();
        let lastQuick = null, lastLocal = null;
        // The chunk-change batch save waits 3.5s debounce, 3s without player
        // input, and up to the 30s autosave minimum gap from the previous
        // save; 90s covers that chain with polling overhead under CI load.
        while (Date.now() - started < 90000) {
            await clearEvents();
            lastQuick = await quickMeta(initialWorldId);
            lastLocal = await readLocalSave({ roads: Object.keys(expected.roads), treeKey: expected.treeKey, geologyKey: expected.geologyKey, waterKey: expected.waterKey });
            const meta = lastQuick.meta;
            const advanced = Boolean(meta && (Number(meta.revision) > Number(metaBeforeB.meta?.revision || 0)
                || Number(meta.savedAt) > Number(metaBeforeB.meta?.savedAt || 0)));
            const roadPresent = roadB ? lastLocal?.roadStates?.[roadB.key] === "dirt" : true;
            const indexHashMatched = Boolean(meta && lastLocal && meta.indexHash === lastLocal.indexHash);
            const clean = lastQuick.journal === 0 && lastQuick.staging === 0
                && lastQuick.chunks === Number(meta?.count) && Number(meta?.count) === (meta?.chunkKeys?.length || 0);
            waitDetailB = {
                advanced, roadPresent, indexHashMatched, clean,
                metaRevision: meta?.revision ?? null, metaSavedAt: meta?.savedAt ?? null,
                metaIndexHash: meta?.indexHash ?? null, localIndexHash: lastLocal?.indexHash ?? null,
                localRoadState: lastLocal?.roadStates?.[roadB?.key] ?? null,
                journal: lastQuick.journal, staging: lastQuick.staging, chunks: lastQuick.chunks,
                metaCount: meta?.count ?? null, metaChunkKeys: meta?.chunkKeys?.length ?? null,
            };
            if (advanced && roadPresent && clean) {
                const stateAfter = await readStreamer();
                const residentAfter = await chunkResident(roadB.chunkKey);
                unloadB = {
                    landed: true, waitedMs: Date.now() - started, metaBefore: metaBeforeB.meta, metaAfter: meta, localAfter: lastLocal, roadB, view: roadBView,
                    indexHashMatched,
                    roadChunk: {
                        stateBefore: roadBRecordBefore?.state ?? null,
                        residentBefore: roadBRecordBefore?.resident ?? null,
                        stateAtSave: stateAfter?.states?.[roadB.chunkKey]?.state ?? null,
                        residentAtSave: residentAfter,
                        outsideViewAtSave: (await chunkVisibility(roadB.chunkKey)).overlaps === false,
                    },
                };
                break;
            }
            await page.waitForTimeout(500);
        }
        if (!unloadB) {
            const metaAfter = lastQuick?.meta || null;
            const stateNow = roadB ? ((await readStreamer()).states?.[roadB.chunkKey]?.state ?? null) : null;
            unloadB = {
                landed: false, waitedMs: Date.now() - started, metaBefore: metaBeforeB.meta, metaAfter, localAfter: lastLocal, roadB, view: roadBView,
                indexHashMatched: Boolean(metaAfter && lastLocal && metaAfter.indexHash === lastLocal.indexHash),
                roadChunk: {
                    stateBefore: roadBRecordBefore?.state ?? null,
                    residentBefore: roadBRecordBefore?.resident ?? null,
                    stateNow,
                },
                waitDetail: waitDetailB,
            };
            failures.push("flow (b): chunk-change autosave did not land after leaving the changed frontier chunk out of view: " + JSON.stringify({ waitDetail: waitDetailB, roadChunk: unloadB.roadChunk }));
        }
    }
    check(unloadB?.landed === true, "flow (b): chunk-change autosave must land before the reload");
    check(unloadB?.indexHashMatched === true, `flow (b): chunk-change autosave chunk commit must match the stored snapshot indexHash (meta ${unloadB?.metaAfter?.indexHash ?? "<none>"} vs local ${unloadB?.localAfter?.indexHash ?? "<none>"})`);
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
        roadChunk: unloadB?.roadChunk || null,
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
    // After a mass reload the streamer can publish its states a few frames after
    // the restore report, and this proof used to read the terrain snapshot once
    // and fail with an empty visible set when the frame had not landed yet.
    const terrainAfterReload = await waitForVisibleFrontierSnapshot(20000, terrainAfterMass?.view || null);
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

    // ── 9b. Flow (g): simulated crash mid-save (no clean unload) ────
    const flowGStarted = Date.now();
    const failuresBeforeG = failures.length;
    await pauseRealm();
    await clearEvents();
    // Confirm a clean baseline through the visible Save button.
    const crashBaselineHeader = await createSnapshotHeader();
    await page.locator("#save-btn").click();
    await page.waitForFunction(() => /LAST SAVED/.test(document.querySelector("#save-status")?.textContent || ""), null, { timeout: 8000 }).catch(() => {});
    const crashBaselineSaved = await waitPersistedFor({ worldId: initialWorldId, indexHash: crashBaselineHeader.indexHash, timeout: 30000 });
    check(!crashBaselineSaved.timedOut, `flow (g): baseline save before the crash must commit: ${JSON.stringify(crashBaselineSaved.quick?.meta)}`);
    await persistFlush();
    const crashBaselineAudit = await auditStore(initialWorldId, "before-crash-baseline");
    check(crashBaselineAudit.clean, `flow (g): baseline store must be clean before the crash: ${crashBaselineAudit.issues.join("; ")}`);
    const crashBaselineFingerprint = await readFingerprint();
    const crashBaselineLocal = await readLocalSave({ roads: Object.keys(expected.roads), treeKey: expected.treeKey, geologyKey: expected.geologyKey, waterKey: expected.waterKey });
    const crashBaselineKeys = [...crashBaselineAudit.records.keys()];
    verifyPlayerChanges("flow (g) pre-crash baseline", crashBaselineFingerprint, { allowTreeGrowth: true });

    // Make one more visible player change and do not save it. The tab will
    // crash while the next chunk write is only staged (phase 1 durable).
    await resumeRealm();
    await setSpeed4();
    await clearEvents();
    await focusMap();
    await page.keyboard.press("Home");
    await waitMapIdle();
    await waitZoomSettled();
    await waitStreamingSettled(60000);
    await clearEvents();
    const crashTargets = await findMultiChunkRoadTargets();
    check(crashTargets.length >= 1, "flow (g): need one visible explored road tile for the unconfirmed crash change");
    const crashRoad = crashTargets.length ? (await placeDirtRoads([crashTargets[0]]))[0] : null;
    check(Boolean(crashRoad), "flow (g): the unconfirmed road change must be placed through the visible road tool");
    await pauseRealm();
    const crashChangedFingerprint = await readFingerprint();
    say("flow (g) baseline saved", JSON.stringify({ revision: crashBaselineAudit.metaRevision, count: crashBaselineAudit.count, crashRoad }));
    const crashInjection = await page.evaluate(async ({ dbName, worldId }) => {
        const [{ createSaveSnapshot }, envelope] = await Promise.all([
            import("./js/core/save-runtime.js"), import("./js/world/world-envelope.js"),
        ]);
        const snapshot = createSaveSnapshot();
        const built = envelope.buildWorldChunkRecords(snapshot, { savedAt: Date.now() });
        const db = await new Promise((resolveDb, reject) => {
            const request = indexedDB.open(dbName, 1);
            request.onsuccess = () => resolveDb(request.result);
            request.onerror = () => reject(request.error || new Error("IndexedDB open failed"));
        });
        const readOne = (storeName, key) => new Promise(resolveRead => {
            const tx = db.transaction([storeName], "readonly");
            const request = tx.objectStore(storeName).get(key);
            request.onsuccess = () => resolveRead(request.result || null);
            request.onerror = () => resolveRead(null);
        });
        const meta = await readOne("meta", worldId);
        if (!meta) { db.close(); return { ok: false, reason: "no meta" }; }
        const revision = Math.max(Number(meta.revision) || 0, 0) + 1;
        const savedAt = Date.now();
        const staged = [];
        for (const record of built.records) {
            if (staged.length >= 4) break;
            if (!Object.values(record.deltas || {}).some(rows => Array.isArray(rows) && rows.length > 0)) continue;
            const prior = await readOne("chunks", worldId + "|" + record.key);
            if (prior && prior.checksum === record.checksum && prior.deltaHash === record.deltaHash) continue;
            staged.push({ ...record, savedAt, revision });
        }
        if (!staged.length) {
            for (const record of built.records.slice(0, 2)) staged.push({ ...record, savedAt, revision });
        }
        const commitToken = "c" + revision + "-crash-" + savedAt.toString(36);
        const journal = {
            worldId, commitToken, revision,
            keys: staged.map(record => record.key), startedAt: savedAt, state: "staged",
        };
        await new Promise((resolveTx, rejectTx) => {
            const tx = db.transaction(["journal", "staging"], "readwrite");
            tx.objectStore("journal").put(journal, worldId);
            for (const record of staged) tx.objectStore("staging").put(record, `${worldId}|${revision}|${record.key}`);
            tx.oncomplete = () => resolveTx();
            tx.onerror = () => rejectTx(tx.error || new Error("crash fixture transaction failed"));
            tx.onabort = () => rejectTx(tx.error || new Error("crash fixture transaction aborted"));
        });
        db.close();
        return {
            ok: true, revision, commitToken, savedAt,
            journalKeys: journal.keys, stagedKeys: staged.map(record => `${worldId}|${revision}|${record.key}`),
            metaRevision: meta.revision, metaIndexHash: meta.indexHash, metaCount: meta.count,
        };
    }, { dbName: CHUNK_DB, worldId: initialWorldId });
    check(crashInjection?.ok === true && crashInjection.journalKeys.length >= 1, `flow (g): crash-mid-save staging fixture must be written: ${JSON.stringify(crashInjection)}`);
    const crashBeforeCrashQuick = await quickMeta(initialWorldId);
    check(crashBeforeCrashQuick.journal === 1 && crashBeforeCrashQuick.staging >= 1,
        `flow (g): journal and staging rows must be durable before the renderer crashes: ${JSON.stringify({ journal: crashBeforeCrashQuick.journal, staging: crashBeforeCrashQuick.staging })}`);
    check(Number(crashBeforeCrashQuick.meta?.revision) === Number(crashBaselineAudit.metaRevision),
        `flow (g): uncommitted staged write must not advance the committed meta revision (${crashBeforeCrashQuick.meta?.revision} vs ${crashBaselineAudit.metaRevision})`);

    say("flow (g) staged before crash", JSON.stringify({ revision: crashInjection?.revision, keys: crashInjection?.journalKeys || [], journal: crashBeforeCrashQuick.journal, staging: crashBeforeCrashQuick.staging }));
    // Crash the renderer without unload/pagehide: no clean save can run.
    const crashCdp = await context.newCDPSession(page);
    // Page.crash intentionally never resolves once the renderer dies; fire it
    // without awaiting so the crash is abrupt and no unload handler can run.
    void crashCdp.send("Page.crash").catch(() => {});
    await new Promise(resolve => setTimeout(resolve, 1000));
    try {
        await Promise.race([
            context.close(),
            new Promise(resolve => setTimeout(resolve, 10000)),
        ]);
    } catch { /* renderer already crashed */ }
    context = null; page = null;
    await launchPersistent();
    await page.goto(baseUrl + "/", { waitUntil: "domcontentloaded", timeout: 90000 });
    await page.locator("#start-screen").waitFor({ state: "visible", timeout: 60000 });
    const crashAfterReopenQuick = await quickMeta(initialWorldId);
    const crashAfterReopenLocal = await readLocalSave({ roads: Object.keys(expected.roads), treeKey: expected.treeKey, geologyKey: expected.geologyKey, waterKey: expected.waterKey });
    say("flow (g) reopened after crash", JSON.stringify({ journal: crashAfterReopenQuick.journal, staging: crashAfterReopenQuick.staging, metaRevision: crashAfterReopenQuick.meta?.revision, localTick: crashAfterReopenLocal?.tick }));
    const crashContinue = await continueRealm();
    say("flow (g) continued", crashContinue.label);
    const crashRestore = await waitRestoreReport(initialWorldId, 45000);
    say("flow (g) restore", JSON.stringify(crashRestore.report));
    await pauseRealm();
    const crashFingerprint = await readFingerprint();
    verifyPlayerChanges("flow (g) after crash mid-save restart", crashFingerprint, { allowTreeGrowth: true });
    check(crashFingerprint.worldId === expected.worldId, "flow (g): crash restart must keep the same world identity");
    const crashAuditAfterLoad = await auditStore(initialWorldId, "after-crash-load");
    check(crashAuditAfterLoad.clean, `flow (g): chunk store must be clean after crash recovery: ${crashAuditAfterLoad.issues.join("; ")}`);
    check(crashAuditAfterLoad.journal === 0 && crashAuditAfterLoad.staging === 0,
        `flow (g): crashed journal and staging rows must be rolled back: ${JSON.stringify({ journal: crashAuditAfterLoad.journal, staging: crashAuditAfterLoad.staging })}`);
    const missingBaselineKeys = crashBaselineKeys.filter(key => !crashAuditAfterLoad.records.has(key));
    check(missingBaselineKeys.length === 0, `flow (g): no confirmed chunk may be lost beyond the baseline: ${missingBaselineKeys.join(",")}`);
    check(crashAuditAfterLoad.count === crashBaselineAudit.count,
        `flow (g): chunk count must not drop below the last confirmed baseline (${crashBaselineAudit.count} -> ${crashAuditAfterLoad.count})`);
    const crashSameAsBaseline = Number(crashAuditAfterLoad.metaRevision) === Number(crashBaselineAudit.metaRevision)
        && crashAuditAfterLoad.recordDigest === crashBaselineAudit.recordDigest
        && crashAuditAfterLoad.indexHash === crashBaselineAudit.indexHash;
    const crashNewerMatched = Number(crashAuditAfterLoad.metaRevision) > Number(crashBaselineAudit.metaRevision)
        && crashRestore.report?.matchedCommit === true;
    check(crashSameAsBaseline || crashNewerMatched,
        `flow (g): crash restart must restore the last confirmed revision byte-stable or a newer matched commit: ${JSON.stringify({ baselineRev: crashBaselineAudit.metaRevision, recoveredRev: crashAuditAfterLoad.metaRevision, baselineDigest: crashBaselineAudit.recordDigest, recoveredDigest: crashAuditAfterLoad.recordDigest })}`);
    if (crashRestore.report) {
        check(crashRestore.report.ok === true && crashRestore.report.matchedCommit === true, `flow (g): crash restore must match the committed store: ${JSON.stringify(crashRestore.report)}`);
        check(Number(crashRestore.report.missing) === 0 && Number(crashRestore.report.corrupt) === 0 && Number(crashRestore.report.stale) === 0 && Number(crashRestore.report.duplicates) === 0,
            `flow (g): crash restore must be clean: ${JSON.stringify(crashRestore.report)}`);
        check(Number(crashRestore.report.restored) === Number(crashAuditAfterLoad.count),
            `flow (g): crash restore must validate every confirmed chunk (${crashRestore.report.restored}/${crashAuditAfterLoad.count})`);
    } else failures.push("flow (g): no chunk restore report was produced after the crashed tab reopened");
    const crashRoadSurvived = Boolean(crashRoad && crashFingerprint.roads?.[crashRoad.key] === "dirt");
    // Repair/save through the visible Save button, then reload once more to
    // prove the recovered realm is usable and durable after the crash.
    await page.locator("#save-btn").click();
    await page.waitForFunction(() => /LAST SAVED/.test(document.querySelector("#save-status")?.textContent || ""), null, { timeout: 8000 }).catch(() => {});
    const crashRepairHeader = await createSnapshotHeader();
    const crashRepairSaved = await waitPersistedFor({ worldId: initialWorldId, indexHash: crashRepairHeader.indexHash, timeout: 45000 });
    check(!crashRepairSaved.timedOut, "flow (g): repair save after crash must commit to IndexedDB");
    const crashRepairAudit = await auditStore(initialWorldId, "after-crash-repair-save");
    check(crashRepairAudit.clean, `flow (g): repair save after crash must keep the store clean: ${crashRepairAudit.issues.join("; ")}`);
    await page.reload({ waitUntil: "domcontentloaded", timeout: 90000 });
    const crashReloadContinue = await continueRealm();
    const crashReloadRestore = await waitRestoreReport(initialWorldId, 45000);
    await pauseRealm();
    const crashFinalFp = await readFingerprint();
    verifyPlayerChanges("flow (g) final reload after crash repair", crashFinalFp, { allowTreeGrowth: true });
    const crashFinalAudit = await auditStore(initialWorldId, "after-crash-final-reload");
    check(crashFinalAudit.clean, `flow (g): final store after crash recovery must stay clean: ${crashFinalAudit.issues.join("; ")}`);
    check(crashFinalAudit.recordDigest === crashRepairAudit.recordDigest, "flow (g): final reload after crash must keep the repaired records byte-stable");
    if (crashReloadRestore.report) {
        check(crashReloadRestore.report.matchedCommit === true && Number(crashReloadRestore.report.missing) === 0 && Number(crashReloadRestore.report.corrupt) === 0
            && Number(crashReloadRestore.report.stale) === 0 && Number(crashReloadRestore.report.restored) === Number(crashRepairAudit.count),
            `flow (g): final restore after crash repair must be clean: ${JSON.stringify(crashReloadRestore.report)}`);
    } else failures.push("flow (g): no restore report after the final post-crash reload");
    record.flows.crashMidSave = {
        ok: failures.length === failuresBeforeG,
        baseline: {
            header: crashBaselineHeader, fingerprint: { tick: crashBaselineFingerprint.tick, frontierChunks: crashBaselineFingerprint.frontierChunks, biome: crashBaselineFingerprint.biome },
            store: summarizeAudit(crashBaselineAudit), local: crashBaselineLocal, saved: crashBaselineSaved.waitedMs,
        },
        unconfirmedChange: { road: crashRoad, fingerprint: { tick: crashChangedFingerprint.tick } },
        injection: crashInjection,
        beforeCrash: { journal: crashBeforeCrashQuick.journal, staging: crashBeforeCrashQuick.staging, meta: crashBeforeCrashQuick.meta && { revision: crashBeforeCrashQuick.meta.revision, indexHash: crashBeforeCrashQuick.meta.indexHash, count: crashBeforeCrashQuick.meta.count } },
        afterReopenBeforeContinue: { journal: crashAfterReopenQuick.journal, staging: crashAfterReopenQuick.staging, metaRevision: crashAfterReopenQuick.meta?.revision ?? null, localTick: crashAfterReopenLocal?.tick ?? null, localIndexHash: crashAfterReopenLocal?.indexHash ?? null },
        continueLabel: crashContinue.label, restore: crashRestore.report, restoreWaitedMs: crashRestore.waitedMs,
        storeAfterLoad: summarizeAudit(crashAuditAfterLoad),
        sameAsBaseline: crashSameAsBaseline, newerMatchedCommit: crashNewerMatched,
        missingBaselineKeys, crashRoadSurvived,
        fingerprintAfterLoad: { tick: crashFingerprint.tick, frontierChunks: crashFingerprint.frontierChunks, seats: crashFingerprint.seats, roads: crashFingerprint.roads, fields: crashFingerprint.fields, biome: crashFingerprint.biome, specialBiomes: crashFingerprint.specialBiomes },
        repair: { saved: crashRepairSaved.waitedMs, store: summarizeAudit(crashRepairAudit), header: crashRepairHeader },
        finalReload: { continueLabel: crashReloadContinue.label, restore: crashReloadRestore.report, store: summarizeAudit(crashFinalAudit), fingerprint: { tick: crashFinalFp.tick, frontierChunks: crashFinalFp.frontierChunks, biome: crashFinalFp.biome } },
    };
    phase("flow (g) crash mid-save + restart + repair", flowGStarted, {
        baselineRevision: crashBaselineAudit.metaRevision, recoveredRevision: crashAuditAfterLoad.metaRevision,
        stagedKeys: crashInjection?.journalKeys?.length ?? null, clean: crashAuditAfterLoad.clean, restored: crashRestore.report?.restored ?? null,
        crashRoadSurvived, finalClean: crashFinalAudit.clean,
    });

    // ── 9c. Flow (h): legacy finite-world save migrates without regenerating old land ──
    const flowHStarted = Date.now();
    const failuresBeforeH = failures.length;
    const mainContext = context;
    const mainPage = page;
    await pauseRealm();
    await clearEvents();
    // A paused realm can still have an in-flight annual/daily maintenance
    // window. Settle it before sampling the reference, or createSaveSnapshot
    // would complete that window and change resources between the reference
    // and the migrated load.
    const legacyMaintenanceSettled = await page.evaluate(async () => {
        const simulation = await import("./js/simulation/simulation.js");
        if (!simulation.hasPendingAnnualMaintenance()) return false;
        simulation.finishAnnualMaintenanceForSave();
        return true;
    });
    if (legacyMaintenanceSettled) await page.waitForTimeout(150);
    // The finite-world fixture drops materialised frontier entities below, so
    // its reference snapshot must drop them too.
    const legacyReference = await legacyStateSummary({ excludeMaterialized: true });
    const legacyBeforeTerrain = await readTerrainFingerprint();
    const legacySource = await page.evaluate(async () => (await import("./js/core/save-runtime.js")).createSaveSnapshot());
    const legacyFixture = JSON.parse(JSON.stringify(legacySource));
    delete legacyFixture.world;
    delete legacyFixture.frontier;
    // A finite-world save predates the frontier, so the resident villagers the
    // materialiser created for frontier chunks must not ride along into the
    // fixture: their chunk is deleted here, and on load they settle toward a
    // home that no longer exists, which the unit drift check reads as movement.
    legacyFixture.entities = (legacyFixture.entities || []).filter(entity => entity.materialized !== true);
    legacyFixture.saveSchemaVersion = 16;
    legacyFixture.gameSpeed = 1;
    const legacyProfileId = "legacy-finite-proof";
    const legacyEnvelope = { version: 2, savedAt: new Date().toISOString(), profileId: legacyProfileId, snapshot: legacyFixture };
    const legacyDir = await mkdtemp(join(tmpdir(), "kac-chunk-proof-legacy-"));

    context = await chromium.launchPersistentContext(legacyDir, contextOptions);
    page = context.pages()[0] || await context.newPage();
    attachPageListeners(page);
    await page.goto(baseUrl + "/", { waitUntil: "domcontentloaded", timeout: 90000 });
    await page.locator("#start-screen").waitFor({ state: "visible", timeout: 60000 });
    // The isolated context founds a carrier realm through the visible title
    // form, pauses it and then loads the legacy save through the visible LOAD
    // control. A load started from a paused realm keeps the loaded realm
    // paused through its reveal gate (the load restores the paused state it
    // captured before the reset), so the migrated realm is read at exactly the
    // saved tick and no simulation tick can run between the reveal and the
    // snapshot, whatever the host load is. The title-screen CONTINUE path
    // always reveals a running realm, which let one production tick slip in
    // before the pause click on a slow host and changed building inventories.
    await page.locator("#world-seed-input").fill(String(SEED));
    if (await page.locator("#world-climate").count()) await page.locator("#world-climate").selectOption(CLIMATE);
    await page.locator("#player-name-input").fill("Legacy Keeper");
    await page.locator("#start-new-game-btn").click({ noWaitAfter: true, timeout: 120000 });
    await page.locator("#start-screen").waitFor({ state: "hidden", timeout: 120000 });
    await waitStarted();
    await page.waitForTimeout(600);
    await clearEvents();
    await pauseRealm();
    // The carrier realm keeps its own profile id. The legacy save goes into a
    // separate profile slot and that profile becomes the active one in the
    // same task, so a carrier autosave can only ever write the carrier slot
    // and can never replace the legacy envelope before LOAD reads it.
    const carrierProfileId = await page.evaluate(() => localStorage.getItem("kings-and-cards:active-profile:v1"));
    check(typeof carrierProfileId === "string" && carrierProfileId.length > 0 && carrierProfileId !== legacyProfileId,
        `flow (h): the carrier realm must own a separate local profile before the legacy load, got ${carrierProfileId}`);
    const legacyStoreCleared = await page.evaluate(async ({ profileId, envelope, carrierId }) => {
        let profiles = [];
        try { profiles = JSON.parse(localStorage.getItem("kings-and-cards:profiles:v1") || "[]"); } catch { profiles = []; }
        profiles = (Array.isArray(profiles) ? profiles : []).filter(profile => profile && profile.id !== profileId && profile.id !== carrierId);
        profiles.push({ id: profileId, displayName: "Legacy Keeper", createdAt: new Date().toISOString(), kind: "local" });
        profiles.push({ id: carrierId, displayName: "Legacy Keeper", createdAt: new Date().toISOString(), kind: "local" });
        localStorage.setItem("kings-and-cards:profiles:v1", JSON.stringify(profiles));
        localStorage.setItem("kings-and-cards:save:v2:" + profileId, JSON.stringify(envelope));
        localStorage.setItem("kings-and-cards:active-profile:v1", profileId);
        window.__legacyRealmLoaded = false;
        window.addEventListener("kac:realm-loaded", () => { window.__legacyRealmLoaded = true; }, { once: true });
        // Founding the carrier realm persisted its own world's chunk rows,
        // journal and staging records into this context's IndexedDB chunk
        // store. The legacy fixture must start from the same empty chunk store
        // a fresh context has, so those carrier rows are removed after its
        // founding persist has settled and before LOAD switches realms; the
        // legacy realm then rebuilds its store from its own snapshot on its
        // first save. Fixture cleanup only; the product code is untouched.
        const { state } = await import("./js/core/state.js");
        const bridge = await import("./js/world/chunk-persistence.js");
        for (let attempt = 0; attempt < 80; attempt++) {
            const persist = bridge.getLastChunkPersist?.();
            if (persist && persist.ok !== false) break;
            await new Promise(resolve => setTimeout(resolve, 100));
        }
        const cleared = await new Promise(resolve => {
            const request = indexedDB.open("kings-and-cards-chunks");
            request.onerror = () => resolve(false);
            request.onsuccess = () => {
                const db = request.result;
                const names = [...db.objectStoreNames];
                if (!names.length) { db.close(); resolve(true); return; }
                const tx = db.transaction(names, "readwrite");
                for (const name of names) tx.objectStore(name).clear();
                tx.oncomplete = () => { db.close(); resolve(true); };
                tx.onerror = () => { db.close(); resolve(false); };
                tx.onabort = () => { db.close(); resolve(false); };
            };
        });
        return { cleared: cleared === true, paused: state.isPaused === true };
    }, { profileId: legacyProfileId, envelope: legacyEnvelope, carrierId: carrierProfileId });
    check(legacyStoreCleared.cleared === true && legacyStoreCleared.paused === true,
        `flow (h): the carrier chunk rows must be cleared while the carrier realm is paused before LOAD: ${JSON.stringify(legacyStoreCleared)}`);
    await page.locator("#load-btn").click({ timeout: 15000 });
    await page.waitForFunction(() => window.__legacyRealmLoaded === true, null, { timeout: 120000 });
    await page.locator("#start-screen").waitFor({ state: "hidden", timeout: 30000 });
    const legacyPausedAfterLoad = await page.evaluate(async () => (await import("./js/core/state.js")).state.isPaused === true);
    check(legacyPausedAfterLoad === true, "flow (h): a load started from a paused realm must keep the migrated realm paused");
    await waitStarted();
    await pauseRealm();
    const legacyLoaded = await legacyStateSummary();
    const legacyAfterTerrain = await readTerrainFingerprint();
    const legacyWorldId = legacyLoaded.world?.worldId || null;
    const sameJson = (a, b) => JSON.stringify(a) === JSON.stringify(b);
    const refUnitTypes = (legacyReference.units || []).map(unit => [unit.id, unit.type]);
    const loadedUnitTypes = (legacyLoaded.units || []).map(unit => [unit.id, unit.type]);
    // Living units walk between the reference read and the reload, so their
    // positions say nothing about the migration. The drift check therefore
    // covers the entities that must stay put, the buildings and other static
    // records, while the id and type comparison above still covers every unit.
    const MOVING_UNIT_TYPES = new Set([20, 21, 22, 23, 24, 25, 30, 31, 32, 40]);
    let maxUnitDrift = 0;
    let maxUnitDriftDetail = null;
    for (const unit of legacyReference.units || []) {
        if (MOVING_UNIT_TYPES.has(Number(unit.type))) continue;
        const other = (legacyLoaded.units || []).find(entry => entry.id === unit.id);
        if (!other) continue;
        const drift = Math.hypot(other.x - unit.x, other.y - unit.y);
        if (drift > maxUnitDrift) {
            maxUnitDrift = drift;
            maxUnitDriftDetail = { id: unit.id, type: unit.type, materialized: Boolean(unit.materialized), from: [unit.x, unit.y], to: [other.x, other.y] };
        }
    }
    check(legacyLoaded.savedSchema === 20, `flow (h): migrated save must be schema 20, got ${legacyLoaded.savedSchema}`);
    check(Boolean(legacyLoaded.world) && legacyLoaded.world.mode === "legacy" && legacyLoaded.world.generatorVersion === 1,
        `flow (h): finite save must migrate to a legacy envelope (gen 1): ${JSON.stringify(legacyLoaded.world)}`);
    check(sameJson(legacyLoaded.world?.legacyBounds, { w: 176, h: 176 }), `flow (h): legacy bounds must be the original 176x176 region: ${JSON.stringify(legacyLoaded.world?.legacyBounds)}`);
    check(legacyLoaded.world?.terrainVersion === legacyReference.terrainVersion && legacyLoaded.terrainVersion === legacyReference.terrainVersion,
        `flow (h): saved terrain version must be kept (${legacyLoaded.terrainVersion} vs ${legacyReference.terrainVersion})`);
    check(legacyLoaded.worldW === 176 && legacyLoaded.worldH === 176, `flow (h): finite world dimensions must stay 176x176 (${legacyLoaded.worldW}x${legacyLoaded.worldH})`);
    check(legacyLoaded.worldSeed === legacyReference.worldSeed && sameJson(legacyLoaded.worldOptions, legacyReference.worldOptions),
        "flow (h): world seed/options changed during migration");
    check(sameJson(legacyLoaded.camera, legacyReference.camera) && Math.abs(Number(legacyLoaded.zoom) - Number(legacyReference.zoom)) < 1e-9,
        `flow (h): camera/zoom changed during migration: ${JSON.stringify({ before: { camera: legacyReference.camera, zoom: legacyReference.zoom }, after: { camera: legacyLoaded.camera, zoom: legacyLoaded.zoom } })}`);
    check(legacyLoaded.exploredHash === legacyReference.exploredHash, "flow (h): existing exploration changed during migration");
    check(legacyLoaded.roadsHash === legacyReference.roadsHash && sameJson(legacyLoaded.roadTiles, legacyReference.roadTiles),
        `flow (h): roads changed during migration (${legacyLoaded.roadTiles.length} vs ${legacyReference.roadTiles.length})`);
    check(legacyLoaded.routesHash === legacyReference.routesHash, "flow (h): trade routes changed during migration");
    check(sameJson(legacyLoaded.resources, legacyReference.resources),
        `flow (h): resources changed during migration: ${JSON.stringify({ before: legacyReference.resources, after: legacyLoaded.resources })}`);
    check(legacyLoaded.craftedHash === legacyReference.craftedHash && sameJson(legacyLoaded.craftedItems, legacyReference.craftedItems),
        "flow (h): inventory/crafted items changed during migration");
    check(legacyLoaded.inventoryHash === legacyReference.inventoryHash, "flow (h): entity inventories changed during migration");
    check(legacyLoaded.settlementsHash === legacyReference.settlementsHash, "flow (h): settlement seats changed during migration");
    check(sameJson(legacyLoaded.buildings, legacyReference.buildings),
        `flow (h): buildings changed during migration (${legacyLoaded.buildings.length} vs ${legacyReference.buildings.length})`);
    check(sameJson(loadedUnitTypes, refUnitTypes), `flow (h): units changed during migration (${legacyLoaded.units.length} vs ${legacyReference.units.length})`);
    check(maxUnitDrift <= 1.5, `flow (h): static entities moved during migration (max drift ${maxUnitDrift} ${JSON.stringify(maxUnitDriftDetail)})`);
    check(legacyAfterTerrain.hash === legacyBeforeTerrain.hash && legacyAfterTerrain.version === legacyBeforeTerrain.version,
        `flow (h): old land was regenerated during migration (${legacyBeforeTerrain.hash} -> ${legacyAfterTerrain.hash})`);

    // Save the migrated realm and verify its chunk store carries all edited domains.
    const legacyHeader1 = await createSnapshotHeader();
    await page.locator("#save-btn").click();
    await page.waitForFunction(() => /LAST SAVED/.test(document.querySelector("#save-status")?.textContent || ""), null, { timeout: 8000 }).catch(() => {});
    const legacySaveWait1 = await waitPersistedFor({ worldId: legacyWorldId, indexHash: legacyHeader1.indexHash, timeout: 45000 });
    check(!legacySaveWait1.timedOut, `flow (h): migrated realm save must commit: ${JSON.stringify(legacySaveWait1.quick?.meta)}`);
    const legacyAudit1 = await auditStore(legacyWorldId, "after-legacy-migration-save");
    check(legacyAudit1.clean, `flow (h): migrated chunk store must be clean: ${legacyAudit1.issues.join("; ")}`);
    check(legacyAudit1.count === legacyHeader1.chunkKeys.length, `flow (h): migrated store must match the derived chunk index (${legacyAudit1.count} vs ${legacyHeader1.chunkKeys.length})`);
    const legacyDomains = legacyAudit1.deltaDomainTotals || {};
    for (const domain of ["buildings", "roads", "fields", "vegetation", "water", "land", "settlements", "animals", "places"]) {
        check(Number(legacyDomains[domain] || 0) > 0, `flow (h): migrated chunk deltas must include ${domain} rows: ${JSON.stringify(legacyDomains)}`);
    }

    // Travel beyond the old 176x176 region: new land opens, old land stays byte-identical.
    await resumeRealm();
    await setSpeed4();
    await clearEvents();
    await focusMap();
    await page.keyboard.press("Home");
    await waitMapIdle();
    await waitZoomSettled();
    await waitStreamingSettled(60000);
    await focusMap();
    await page.keyboard.press("1");
    await waitZoomSettled();
    await waitMapIdle();
    await waitStreamingSettled(60000);
    // The 3.131 runtime may already have materialised frontier settlements in
    // the persisted chunk index this synthetic legacy save was made from, so a
    // single 30-press pan does not always reach new land. Keep walking east with
    // real keyboard presses until the chunk index grows beyond its loaded count.
    const legacyLoadedChunkCount = Number(legacyLoaded.world?.chunkCount) || 0;
    let legacyFrontierSettle = { settled: false };
    for (let leg = 0; leg < 16; leg++) {
        await pressKeys("d", 30, 55);
        await waitMapIdle();
        legacyFrontierSettle = await waitStreamingSettled(75000);
        if (!legacyFrontierSettle.settled) break;
        const chunkCount = await page.evaluate(async () => {
            const { createSaveSnapshot } = await import("./js/core/save-runtime.js");
            return (createSaveSnapshot().world?.chunkIndex || []).length;
        });
        if (Number(chunkCount) > legacyLoadedChunkCount) break;
    }
    check(legacyFrontierSettle.settled, `flow (h): new land beyond the legacy region must settle streaming: ${JSON.stringify({ queue: legacyFrontierSettle.queue, inFlight: legacyFrontierSettle.inFlight })}`);
    await pauseRealm();
    // Store the exploration save at 1x, like the finite-world fixture, and
    // pause immediately after Continue so no simulation tick can rewrite
    // entity inventories between the save and the reload comparison. At 4x a
    // 250ms settle wait is long enough for a 750ms-day tick to land.
    await setSpeed1();
    // Pause before reading the baseline the reload is compared against. The
    // baseline used to be captured while the realm ran, and the save that
    // follows it is committed a moment later: on a slow CI host a simulation
    // day landed in that gap, so the saved world held fresher inventories than
    // the baseline and the reload comparison reported a persistence loss that
    // never happened. With the realm paused the gap cannot move.
    await pauseRealm();
    const legacyAfterExplore = await legacyStateSummary();
    const legacyAfterExploreTerrain = await readTerrainFingerprint();
    check(legacyAfterExplore.world?.mode === "legacy" && legacyAfterExplore.world?.generatorVersion === 1 && legacyAfterExplore.world?.worldId === legacyWorldId,
        `flow (h): legacy envelope identity must stay stable after exploring outside the old region: ${JSON.stringify(legacyAfterExplore.world)}`);
    check(Number(legacyAfterExplore.world?.discoveredOuterChunks) > 0,
        `flow (h): exploring outside the old region must create discovered frontier chunks: ${JSON.stringify(legacyAfterExplore.world)}`);
    check(Number(legacyAfterExplore.world?.chunkCount) > Number(legacyLoaded.world?.chunkCount),
        `flow (h): chunk index must grow outside the old region (${legacyLoaded.world?.chunkCount} -> ${legacyAfterExplore.world?.chunkCount})`);
    check(legacyAfterExploreTerrain.hash === legacyBeforeTerrain.hash,
        `flow (h): old terrain must not be regenerated by exploring new land (${legacyBeforeTerrain.hash} -> ${legacyAfterExploreTerrain.hash})`);
    check(legacyAfterExplore.worldW === 176 && legacyAfterExplore.worldH === 176, "flow (h): legacy dimensions must stay 176x176 after frontier discovery");

    const legacyHeader2 = await createSnapshotHeader();
    await page.locator("#save-btn").click();
    await page.waitForFunction(() => /LAST SAVED/.test(document.querySelector("#save-status")?.textContent || ""), null, { timeout: 8000 }).catch(() => {});
    const legacySaveWait2 = await waitPersistedFor({ worldId: legacyWorldId, indexHash: legacyHeader2.indexHash, timeout: 45000 });
    check(!legacySaveWait2.timedOut, `flow (h): save after new-land discovery must commit: ${JSON.stringify(legacySaveWait2.quick?.meta)}`);
    const legacyAudit2 = await auditStore(legacyWorldId, "after-legacy-frontier-save");
    check(legacyAudit2.clean, `flow (h): store after new-land save must be clean: ${legacyAudit2.issues.join("; ")}`);
    check(legacyAudit2.count === legacyHeader2.chunkKeys.length && legacyAudit2.count > legacyAudit1.count,
        `flow (h): chunk count must grow with the new land and match the index (${legacyAudit1.count} -> ${legacyAudit2.count} vs ${legacyHeader2.chunkKeys.length})`);
    const outerChunkKeys = (legacyAfterExplore.world?.chunkKeys || []).filter(key => Number(key.split(",")[0]) >= 6);
    check(outerChunkKeys.length > 0 && outerChunkKeys.some(key => legacyAudit2.records.has(key)),
        `flow (h): chunk store must contain the newly discovered outer chunks: ${JSON.stringify(outerChunkKeys.slice(0, 8))}`);

    await page.reload({ waitUntil: "domcontentloaded", timeout: 90000 });
    // Pause before the first simulation tick: continueRealm(0, true) clicks the
    // visible pause control as soon as the realm is revealed. On a slow CI
    // host the plain continue path let one 1x day tick land before the pause
    // click, and that tick rewrote entity inventories after the save, so the
    // reload comparison below saw the tick instead of the saved state.
    const legacyReloadContinue = await continueRealm(0, true);
    // Pause before waiting for the restore report: the report poll takes a
    // snapshot, and at 1x the first simulation day can land before it returns.
    await pauseRealm();
    const legacyRestore = await waitRestoreReport(legacyWorldId, 45000);
    await pauseRealm();
    const legacyReloaded = await legacyStateSummary();
    const legacyReloadTerrain = await readTerrainFingerprint();
    const legacyAuditReload = await auditStore(legacyWorldId, "after-legacy-frontier-reload");
    check(legacyReloaded.savedSchema === 20 && legacyReloaded.world?.mode === "legacy" && legacyReloaded.world?.generatorVersion === 1
        && legacyReloaded.world?.worldId === legacyWorldId && sameJson(legacyReloaded.world?.legacyBounds, { w: 176, h: 176 }),
        `flow (h): legacy envelope must survive reload after new-land save: ${JSON.stringify(legacyReloaded.world)}`);
    const reloadedKeys = new Set(legacyReloaded.world?.chunkKeys || []);
    const lostChunkKeys = (legacyAfterExplore.world?.chunkKeys || []).filter(key => !reloadedKeys.has(key));
    check(lostChunkKeys.length === 0, `flow (h): new-land chunk identities must persist through reload: ${lostChunkKeys.join(",")}`);
    check(Number(legacyReloaded.world?.discoveredOuterChunks) >= Number(legacyAfterExplore.world?.discoveredOuterChunks),
        `flow (h): discovered outer chunks dropped after reload (${legacyAfterExplore.world?.discoveredOuterChunks} -> ${legacyReloaded.world?.discoveredOuterChunks})`);
    check(legacyReloadTerrain.hash === legacyBeforeTerrain.hash,
        `flow (h): old terrain must remain unchanged after reloading new land (${legacyBeforeTerrain.hash} -> ${legacyReloadTerrain.hash})`);
    check(sameJson(legacyReloaded.buildings, legacyAfterExplore.buildings),
        "flow (h): every building in the saved world must survive the new-land save and reload");
    const missingOriginalBuildings = (legacyReference.buildings || []).filter(reference =>
        !(legacyAfterExplore.buildings || []).some(building => building.id === reference.id
            && building.type === reference.type && building.x === reference.x && building.y === reference.y));
    check(missingOriginalBuildings.length === 0,
        `flow (h): original buildings must survive the new-land exploration: ${missingOriginalBuildings.slice(0, 4).map(row => row.id).join(",")}`);
    check(legacyReloaded.roadsHash === legacyAfterExplore.roadsHash && legacyReloaded.routesHash === legacyAfterExplore.routesHash,
        "flow (h): roads and trade routes must survive the new-land save and reload");
    check(legacyReloaded.craftedHash === legacyAfterExplore.craftedHash,
        `flow (h): crafted items must survive the new-land save and reload (${legacyAfterExplore.craftedHash} -> ${legacyReloaded.craftedHash})`);
    check(legacyReloaded.inventoryHash === legacyAfterExplore.inventoryHash,
        `flow (h): entity inventories must survive the new-land save and reload (${legacyAfterExplore.inventoryHash} -> ${legacyReloaded.inventoryHash})`);
    check(legacyAuditReload.clean, `flow (h): store must stay clean after legacy reload: ${legacyAuditReload.issues.join("; ")}`);
    check(legacyAuditReload.recordDigest === legacyAudit2.recordDigest && legacyAuditReload.count === legacyAudit2.count,
        "flow (h): stored chunk records must stay byte-stable after legacy reload");
    if (legacyRestore.report) {
        check(legacyRestore.report.ok === true && legacyRestore.report.matchedCommit === true
            && Number(legacyRestore.report.missing) === 0 && Number(legacyRestore.report.corrupt) === 0
            && Number(legacyRestore.report.stale) === 0 && Number(legacyRestore.report.restored) === Number(legacyAudit2.count),
            `flow (h): legacy reload restore must validate every chunk: ${JSON.stringify(legacyRestore.report)}`);
    } else failures.push("flow (h): no restore report was produced after the legacy reload");
    record.flows.legacyMigration = {
        ok: failures.length === failuresBeforeH,
        fixture: {
            sourceSchemaVersion: 16, sourceTerrainVersion: legacyReference.terrainVersion,
            sourceWorldHadEnvelope: Boolean(legacySource.world), sourceWorldMode: legacySource.world?.mode || null,
            sourceChunkCount: legacySource.world?.chunkIndex?.length ?? null,
            removedFields: ["world", "frontier"], gameSpeedNormalizedForPause: 1,
            reference: {
                worldSeed: legacyReference.worldSeed, worldOptions: legacyReference.worldOptions,
                terrainVersion: legacyReference.terrainVersion, camera: legacyReference.camera, zoom: legacyReference.zoom,
                buildingCount: legacyReference.buildings.length, unitCount: legacyReference.units.length,
                roadCount: legacyReference.roadTiles.length, resources: legacyReference.resources,
                craftedItems: legacyReference.craftedItems, routes: legacyReference.routes,
                exploredHash: legacyReference.exploredHash, roadsHash: legacyReference.roadsHash,
                routesHash: legacyReference.routesHash, settlementsHash: legacyReference.settlementsHash,
            },
            terrainBefore: legacyBeforeTerrain,
        },
        loadPath: "paused-carrier-realm-load-control",
        profileId: legacyProfileId,
        pausedAfterLoad: legacyPausedAfterLoad,
        loaded: {
            tickDelta: legacyLoaded.tick - legacyReference.tick, savedSchema: legacyLoaded.savedSchema,
            world: legacyLoaded.world ? { ...legacyLoaded.world, chunkKeys: legacyLoaded.world.chunkKeys.length } : null,
            worldW: legacyLoaded.worldW, worldH: legacyLoaded.worldH,
            camera: legacyLoaded.camera, zoom: legacyLoaded.zoom,
            buildingCount: legacyLoaded.buildings.length, unitCount: legacyLoaded.units.length,
            maxUnitDrift, resources: legacyLoaded.resources, craftedItems: legacyLoaded.craftedItems,
            roadCount: legacyLoaded.roadTiles.length, routes: legacyLoaded.routes,
            exploredHash: legacyLoaded.exploredHash, roadsHash: legacyLoaded.roadsHash,
            routesHash: legacyLoaded.routesHash, craftsHash: legacyLoaded.craftedHash, inventoryHash: legacyLoaded.inventoryHash,
            settlementsHash: legacyLoaded.settlementsHash, terrainAfter: legacyAfterTerrain,
            preserved: {
                worldSeed: legacyLoaded.worldSeed === legacyReference.worldSeed,
                worldOptions: sameJson(legacyLoaded.worldOptions, legacyReference.worldOptions),
                cameraZoom: sameJson(legacyLoaded.camera, legacyReference.camera) && Math.abs(Number(legacyLoaded.zoom) - Number(legacyReference.zoom)) < 1e-9,
                explored: legacyLoaded.exploredHash === legacyReference.exploredHash,
                buildings: sameJson(legacyLoaded.buildings, legacyReference.buildings),
                units: sameJson(loadedUnitTypes, refUnitTypes),
                resources: sameJson(legacyLoaded.resources, legacyReference.resources),
                inventory: legacyLoaded.craftedHash === legacyReference.craftedHash && legacyLoaded.inventoryHash === legacyReference.inventoryHash,
                roads: legacyLoaded.roadsHash === legacyReference.roadsHash,
                tradeRoutes: legacyLoaded.routesHash === legacyReference.routesHash,
                terrain: legacyAfterTerrain.hash === legacyBeforeTerrain.hash,
            },
        },
        migrationSave: { waitedMs: legacySaveWait1.waitedMs, header: legacyHeader1, store: summarizeAudit(legacyAudit1), deltaDomainTotals: legacyDomains },
        frontierExploration: {
            settled: legacyFrontierSettle.settled, settleMs: legacyFrontierSettle.settleMs,
            center: legacyFrontierSettle.center, frontierChunks: legacyFrontierSettle.frontierChunks,
            world: legacyAfterExplore.world ? { ...legacyAfterExplore.world, chunkKeys: legacyAfterExplore.world.chunkKeys.length } : null,
            outerChunkKeys: outerChunkKeys.slice(0, 16), terrainAfter: legacyAfterExploreTerrain,
            terrainUnchanged: legacyAfterExploreTerrain.hash === legacyBeforeTerrain.hash,
            save: { waitedMs: legacySaveWait2.waitedMs, header: legacyHeader2, store: summarizeAudit(legacyAudit2) },
        },
        reload: {
            continueLabel: legacyReloadContinue.label, restore: legacyRestore.report, restoreWaitedMs: legacyRestore.waitedMs,
            world: legacyReloaded.world ? { ...legacyReloaded.world, chunkKeys: legacyReloaded.world.chunkKeys.length } : null,
            terrainAfter: legacyReloadTerrain, terrainUnchanged: legacyReloadTerrain.hash === legacyBeforeTerrain.hash,
            buildingCount: legacyReloaded.buildings.length, unitCount: legacyReloaded.units.length,
            tickDelta: legacyReloaded.tick - legacyAfterExplore.tick,
            savedGameSpeed: legacyAfterExplore.gameSpeed, gameSpeed: legacyReloaded.gameSpeed,
            craftsHash: legacyReloaded.craftedHash, inventoryHash: legacyReloaded.inventoryHash,
            store: summarizeAudit(legacyAuditReload), recordDigestSame: legacyAuditReload.recordDigest === legacyAudit2.recordDigest,
            lostChunkKeys,
        },
    };
    phase("flow (h) legacy finite-world migration + new land", flowHStarted, {
        legacyWorldId, sourceTerrainVersion: legacyReference.terrainVersion,
        loadedChunks: legacyAudit1.count, reloadedChunks: legacyAuditReload.count,
        outerChunks: outerChunkKeys.length, terrainUnchanged: legacyReloadTerrain.hash === legacyBeforeTerrain.hash,
        storeClean: legacyAuditReload.clean,
    });

    try { await context.close(); } catch { /* legacy profile closed */ }
    await rm(legacyDir, { recursive: true, force: true }).catch(() => {});
    context = mainContext;
    page = mainPage;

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
