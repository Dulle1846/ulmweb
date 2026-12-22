// Player-perspective proof of the living frontier at the low-end profile.
//
// Opens the real game at 600x900 CSS / DPR 2 with 4x CPU throttling, software
// canvas and the shipped low-end presentation preset (70% render scale,
// performance mode and the weak-device symbolic forest map view), walks over
// the old border with the shipped keyboard controls, travels
// to a materialised frontier court through the world map, builds a house and a
// road through the normal build UI, exports/reloads/imports the save through
// Settings, unloads the chunk by zooming and panning, lets a year pass through
// the visible 4x speed control, returns via the visible travel button, and
// negotiates/ratifies a frontier treaty and opens a trade route via the world
// map buttons. Frame gaps and long tasks are measured per action window against
// the documented 55 ms p95 / 50 long-task budget.
//
// Run from game/:
//   node tests/browser/frontier-player-proof.mjs
// Against a deployed host:
//   FRONTIER_BASE_URL=https://kings-and-cards.pages.dev FRONTIER_OUT=frontier-live node tests/browser/frontier-player-proof.mjs
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { copyFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { extname, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { browserLaunchOptions, checkBrowser, printBrowserHelp } from "./browser-preflight.mjs";

const ROOT = resolve(fileURLToPath(new URL("../..", import.meta.url)));
const EXTERNAL_SITE = process.env.FRONTIER_BASE_URL ? String(process.env.FRONTIER_BASE_URL).replace(/\/+$/, "") : "";
const EXTERNAL_BASE = EXTERNAL_SITE ? new URL(EXTERNAL_SITE).origin : "";
const SEED = Number(process.env.FRONTIER_SEED || 20261122);
const OUT = resolve(ROOT, "..", "artifacts", process.env.FRONTIER_OUT || "frontier-player");
const VIEWPORT_REQUEST = /^(\d{3,4})x(\d{3,4})$/.exec((process.env.FRONTIER_VIEWPORT || "600x900").trim());
assert.ok(VIEWPORT_REQUEST, "FRONTIER_VIEWPORT must look like 600x900");
const VIEWPORT = { width: Number(VIEWPORT_REQUEST[1]), height: Number(VIEWPORT_REQUEST[2]) };
const DPR = Number(process.env.FRONTIER_DPR || 2);
const CPU_THROTTLE = Number(process.env.FRONTIER_CPU_THROTTLE || 4);
const SOFTWARE_CANVAS = process.env.FRONTIER_SOFTWARE_CANVAS !== "0";
const P95_BUDGET = Number(process.env.FRONTIER_BUDGET_P95_MS || 55);
const LONG_TASK_BUDGET = Number(process.env.FRONTIER_BUDGET_LONG_TASKS || 50);

const mime = {
    ".html": "text/html; charset=utf-8",
    ".js": "text/javascript; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".json": "application/json",
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".webp": "image/webp",
    ".svg": "image/svg+xml",
    ".woff2": "font/woff2",
    ".mp3": "audio/mpeg",
    ".wav": "audio/wav"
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
            response.writeHead(200, {
                "content-type": mime[extname(file)] || "application/octet-stream",
                "cache-control": "no-store"
            });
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
let COMMIT = process.env.FRONTIER_COMMIT || "";
let LIVE_VERSION = process.env.FRONTIER_VERSION || "";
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
        "--memory-pressure-off",
        "--browser-test",
        ...(SOFTWARE_CANVAS ? ["--disable-accelerated-2d-canvas", "--disable-gpu-compositing"] : [])
    ]
});
const context = await browser.newContext({
    viewport: VIEWPORT,
    deviceScaleFactor: DPR,
    isMobile: true,
    hasTouch: true,
    reducedMotion: "reduce"
});
const page = await context.newPage();
const cdp = await context.newCDPSession(page);
await cdp.send("Performance.enable");
await cdp.send("Emulation.setCPUThrottlingRate", { rate: CPU_THROTTLE });
await page.addInitScript(() => {
    try {
        localStorage.setItem("kings-and-cards:settings:v1", JSON.stringify({ renderScale: 0.7, frameLimit: 60, forestPerformance: true, forestMapView: "symbolic" }));
    } catch { /* storage is optional */ }
    const perf = window.__KAC_FRONTIER_PERF = { frames: [], longTasks: [], action: null, marks: [] };
    const sample = timestamp => {
        if (perf.frames.length < 20000) perf.frames.push(timestamp);
        requestAnimationFrame(sample);
    };
    requestAnimationFrame(sample);
    try {
        new PerformanceObserver(list => {
            for (const entry of list.getEntries()) {
                if (perf.longTasks.length < 1000) perf.longTasks.push({ start: entry.startTime, duration: entry.duration });
            }
        }).observe({ entryTypes: ["longtask"] });
    } catch { /* longtask is diagnostic only */ }
});

const errors = [];
const consoleErrors = [];
page.on("pageerror", error => errors.push("pageerror: " + error.message));
page.on("console", message => { if (message.type() === "error") consoleErrors.push(message.text()); });

const wait = ms => page.waitForTimeout(ms);
const click = async (locator, label) => {
    await locator.waitFor({ state: "visible", timeout: 20000 });
    await locator.click({ timeout: 20000 });
    await wait(140);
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

const actions = [];
async function beginAction(name) {
    await page.evaluate(name => {
        const perf = window.__KAC_FRONTIER_PERF;
        perf.frames.length = 0;
        perf.longTasks.length = 0;
        perf.marks = [];
        perf.action = { name, startedAt: performance.now() };
    }, name);
}
async function markAction(label) {
    await page.evaluate(label => {
        const perf = window.__KAC_FRONTIER_PERF;
        const started = Number(perf.action?.startedAt) || 0;
        perf.marks.push({ name: label, at: Math.round(performance.now() - started) });
    }, label).catch(() => {});
}
async function endAction(name, { assertBudget = true } = {}) {
    const result = await page.evaluate(name => {
        const perf = window.__KAC_FRONTIER_PERF;
        const started = Number(perf.action?.startedAt) || 0;
        const frames = perf.frames.slice();
        const gaps = frames.slice(1).map((value, index) => value - frames[index]).sort((a, b) => a - b);
        const at = q => gaps.length ? gaps[Math.min(gaps.length - 1, Math.floor(gaps.length * q))] : null;
        const measured = perf.longTasks.filter(entry => entry.start >= started);
        return {
            name,
            startedAt: started,
            durationMs: Math.round(performance.now() - started),
            frames: frames.length,
            p50Ms: at(0.5),
            p95Ms: at(0.95),
            maxMs: gaps.length ? gaps[gaps.length - 1] : null,
            longTasks: measured.length,
            longTaskMaxMs: measured.reduce((max, entry) => Math.max(max, entry.duration), 0),
            longTaskEntries: measured.map(entry => ({ start: Math.round(entry.start - started), duration: Math.round(entry.duration) })),
            marks: (perf.marks || []).slice()
        };
    }, name);
    actions.push(result);
    console.log("action", JSON.stringify({ name, durationMs: result.durationMs, frames: result.frames, p50Ms: result.p50Ms, p95Ms: result.p95Ms, maxMs: result.maxMs, longTasks: result.longTasks, longTaskMaxMs: result.longTaskMaxMs }));
    if (assertBudget) {
        assert.ok(result.frames >= 3, name + " window captured too few frames: " + result.frames);
        assert.ok(result.p95Ms !== null && result.p95Ms <= P95_BUDGET,
            name + " window p95 " + result.p95Ms + "ms exceeds " + P95_BUDGET + "ms");
        assert.ok(result.longTasks <= LONG_TASK_BUDGET,
            name + " window has " + result.longTasks + " long tasks (budget " + LONG_TASK_BUDGET + ")");
    }
    return result;
}

const readState = async extra => page.evaluate(async extra => {
    const [{ state }, mat] = await Promise.all([import("./js/core/state.js"), import("./js/systems/frontier-materialization.js")]);
    const result = {
        year: state.year, dayOfYear: state.dayOfYear, paused: state.isPaused, speed: state.gameSpeed,
        gold: state.resources?.gold, camera: { ...state.camera }, zoom: state.zoom,
        frontierChunks: state.frontier?.chunks?.size || 0,
        entities: state.entities.filter(entity => !entity.dead).map(entity => ({
            id: entity.id, type: entity.type, x: entity.x, y: entity.y,
            construction: entity.construction ? { stage: entity.construction.stage, progress: entity.construction.progress } : null,
            polity: entity.materializedPolity || null,
            materializedRole: entity.materializedRole || null,
            materializedChunk: entity.materializedChunk || null,
            civicOrigin: entity.civicOrigin || null,
            job: entity.job || null, workplace: entity.workplace?.id || null,
            home: entity.home ? { x: entity.home.x, y: entity.home.y } : null
        })),
        roads: Object.keys(state.roads?.tiles || {}).sort(),
        seats: (state.settlements?.seats || []).map(seat => ({ buildingId: seat.buildingId, x: seat.x, y: seat.y, owner: seat.ownerId, name: seat.name })),
        mat: Object.values(state.regional?.chunks || {}).filter(record => record?.materialized).map(record => ({
            key: record.cx + "," + record.cy, region: record.regionId, ...record.materialized
        })),
        matSnap: mat.frontierMaterializationSnapshot(),
        chunkStates: state.chunkStreaming?.states || {},
        provinces: (state.worldMap?.frontierProvinces || []).map(province => ({
            id: province.id, name: province.name, ownerId: province.ownerId, relation: province.relation,
            treaty: province.treaty, tradeVolume: province.tradeVolume, mission: province.diplomaticMission || null,
            seat: province.materializedSeatId || null, alignedRealmId: province.alignedRealmId,
            powerCenter: province.powerCenter, history: province.history || []
        })),
        worldHistory: (state.worldMap?.history || []).slice(0, 8),
        routes: state.worldMap?.routes || [],
        startScreenHidden: document.querySelector("#start-screen")?.classList.contains("hidden") || false
    };
    if (extra?.houseId) result.house = result.entities.find(entity => entity.id === extra.houseId) || null;
    return result;
}, extra || {});

async function openWorldPanel() {
    await dismissModals(4);
    const hidden = await page.locator("#command-modal").evaluate(element => element.classList.contains("hidden")).catch(() => true);
    if (hidden) {
        await click(page.locator("#command-open-btn"), "open management");
    }
    const tabSelect = page.locator("#command-tab-select");
    if (await tabSelect.isVisible().catch(() => false)) {
        await tabSelect.selectOption("worldmap");
        await wait(160);
        console.log("clicked world tab (mobile select)");
    } else {
        await click(page.locator('[data-command-tab="worldmap"]'), "world tab");
    }
    for (let i = 0; i < 24 && !(await page.locator("[data-frontier-province]").count()); i++) {
        await wait(250);
    }
    await page.locator("[data-frontier-province]").first().waitFor({ state: "visible", timeout: 20000 });
    await wait(300);
}
// Click an empty map tile so keyboard panning goes to the canvas and not to a
// focused button left over from a panel or dialog. This is what a player does
// before using the keyboard on the map.
async function focusMap() {
    const point = await page.evaluate(async () => {
        const { state } = await import("./js/core/state.js");
        const rect = document.querySelector("#canvas").getBoundingClientRect();
        const cell = 48 * state.zoom;
        const cxTile = (state.camera.x + rect.width / 2) / cell;
        const cyTile = (state.camera.y + rect.height / 2) / cell;
        const occupied = state.entities.filter(entity => !entity.dead && entity.isBuilding?.());
        const roads = new Set(Object.keys(state.roads?.tiles || {}));
        for (let ring = 1; ring < 18; ring++) {
            for (let oy = -ring; oy <= ring; oy++) for (let ox = -ring; ox <= ring; ox++) {
                if (Math.max(Math.abs(ox), Math.abs(oy)) !== ring) continue;
                const x = Math.floor(cxTile + ox), y = Math.floor(cyTile + oy);
                if (roads.has(x + ":" + y)) continue;
                if (occupied.some(entity => Math.abs(entity.x - x) <= 1 && Math.abs(entity.y - y) <= 1)) continue;
                const sx = (x + 0.5) * cell - state.camera.x + rect.left;
                const sy = (y + 0.5) * cell - state.camera.y + rect.top;
                if (sx < rect.left + 24 || sx > rect.right - 24 || sy < rect.top + 24 || sy > rect.bottom - 24) continue;
                if (document.elementFromPoint(Math.round(sx), Math.round(sy))?.id !== "canvas") continue;
                return { sx: Math.round(sx), sy: Math.round(sy), x, y };
            }
        }
        return null;
    });
    if (point) {
        await page.locator("#canvas").click({ position: { x: point.sx, y: point.sy }, timeout: 10000 }).catch(() => {});
        await wait(180);
    } else {
        await page.locator("#canvas").click({ position: { x: 60, y: 60 }, timeout: 10000 }).catch(() => {});
        await wait(180);
    }
    await page.evaluate(() => document.activeElement?.blur?.()).catch(() => {});
    return point;
}
async function closePanel() {
    if (!(await page.locator("#command-modal").evaluate(element => element.classList.contains("hidden")).catch(() => true))) {
        await click(page.locator("#command-close"), "close panel");
    }
}

async function advanceYearViaPlayback() {
    await closePanel();
    await dismissModals(5);
    const before = await page.evaluate(async () => {
        const { state } = await import("./js/core/state.js");
        return { year: state.year, dayOfYear: state.dayOfYear, paused: state.isPaused, speed: state.gameSpeed };
    });
    if (before.paused) await click(page.locator("#pause-btn"), "resume for year passage");
    await click(page.locator("#speed-4"), "4x speed");
    const speedAfterClick = await page.evaluate(async () => (await import("./js/core/state.js")).state.gameSpeed);
    console.log("speedAfterClick", speedAfterClick);
    assert.equal(speedAfterClick, 4, "the visible 4x speed control did not set game speed 4");
    let after = before;
    let attempts = 0;
    for (let i = 0; i < 180; i++) {
        attempts = i + 1;
        await wait(1500);
        await dismissModals(2);
        after = await page.evaluate(async () => {
            const { state } = await import("./js/core/state.js");
            return { year: state.year, paused: state.isPaused, speed: state.gameSpeed, dayOfYear: state.dayOfYear };
        });
        if (after.year > before.year) break;
        if (i % 10 === 9) console.log("yearPlayback-progress", JSON.stringify({ i: i + 1, after }));
        if (after.paused) await click(page.locator("#pause-btn"), "resume after paused dialog");
    }
    // A year-end event can open a dialog just after the rollover is observed;
    // dismiss it and retry the visible speed control like a player would.
    let speedOneClicked = false;
    let lastClickError = null;
    for (let attempt = 0; attempt < 6 && !speedOneClicked; attempt++) {
        await dismissModals(6);
        await wait(250);
        if (after.paused) await click(page.locator("#pause-btn"), "resume after year passage");
        try {
            await page.locator("#speed-1").click({ timeout: 5000 });
            speedOneClicked = true;
        } catch (error) { lastClickError = error; }
    }
    assert.ok(speedOneClicked, "visible 1x speed control did not accept a click after year passage: " + (lastClickError?.message || "unknown"));
    await wait(140);
    console.log("clicked 1x speed");
    after = await page.evaluate(async () => {
        const { state } = await import("./js/core/state.js");
        return { year: state.year, paused: state.isPaused, speed: state.gameSpeed, dayOfYear: state.dayOfYear };
    });
    console.log("yearPlayback", JSON.stringify({ before, after, attempts }));
    assert.ok(after.year > before.year, "visible 4x playback did not advance the year");
    return { before, after, attempts };
}

let savePath = "";
let importLoad = null;
let envoyProvince = null;
let courtId = "";
let courtKey = "";
let courtProvince = "";
let house = null;
let roadTile = null;
let courtChunk = null;
let residentEvidence = null;

try {
    await page.goto(baseUrl + "/", { waitUntil: "domcontentloaded", timeout: 90000 });
    await page.waitForFunction(() => {
        const status = document.querySelector("#world-preview-status")?.textContent || "";
        const button = document.querySelector("#start-new-game-btn");
        return Boolean(button) && status.length > 0 && /SEED|UNAVAILABLE|MS/.test(status);
    }, null, { timeout: 90000 });
    await wait(500);
    await page.locator("#world-seed-input").fill(String(SEED));
    await page.locator("#player-name-input").fill("Frontier Tester");
    await click(page.locator("#start-new-game-btn"), "start new game");
    let started = false;
    const startStartedAt = Date.now();
    for (let i = 0; i < 240; i++) {
        const snapshot = await page.evaluate(async () => {
            const { state } = await import("./js/core/state.js");
            return { started: state.hasStarted, startHidden: document.querySelector("#start-screen")?.classList.contains("hidden") || false, status: document.querySelector("#status-message")?.textContent || "" };
        }).catch(() => ({}));
        if (snapshot.started || snapshot.startHidden) { started = true; break; }
        await wait(250);
    }
    console.log("startup", JSON.stringify({ started, ms: Date.now() - startStartedAt }));
    assert.ok(started, "new game did not start at the low-end profile");
    await wait(1200);
    await dismissModals(6);
    const detailStart = Date.now();
    await page.waitForFunction(async () => {
        const { isTerrainDetailSettled } = await import("./js/presentation/rendering/terrain.js");
        return isTerrainDetailSettled();
    }, null, { timeout: 90000 }).catch(() => {});
    console.log("detailSettledMs", Date.now() - detailStart);
    await wait(600);
    await dismissModals(4);
    let state = await readState();
    assert.ok(state.startScreenHidden, "start screen did not close after starting a new game");
    assert.ok(!state.paused, "the realm should be playing live after start");
    await wait(1600);
    await dismissModals(4);

    // 1. Approach the old east border with the shipped keyboard pan, then
    //    measure the crossing itself while the realm is live and let the newly
    //    visible chunks materialise. Approach movement runs before the measured
    //    window so legacy-world panning work does not blur the frontier
    //    crossing budget; the crossing uses the same visible key.
    await focusMap();
    const borderProbe = () => page.evaluate(async () => {
        const { state } = await import("./js/core/state.js");
        const canvas = document.querySelector("#canvas");
        const rightTile = (state.camera.x + canvas.width) / (48 * state.zoom);
        const materialised = Object.values(state.regional?.chunks || {}).filter(record => record?.materialized).length;
        return { rightTile, materialised };
    });
    for (let i = 0; i < 240; i++) {
        await page.keyboard.press("d");
        await wait(25);
        if (i % 4 === 3) {
            const approach = await borderProbe();
            if (approach.rightTile > 156 || approach.materialised > 0) break;
        }
    }
    await wait(1200);
    const approachState = await borderProbe();
    console.log("borderApproach", JSON.stringify(approachState));
    assert.equal(approachState.materialised, 0, "frontier materialised before the measured border crossing");
    assert.ok(approachState.rightTile > 150 && approachState.rightTile <= 160, "keyboard approach did not stop just before the east border");
    await beginAction("border-walk-materialise");
    let materialisedAtPress = -1;
    for (let i = 0; i < 240; i++) {
        await page.keyboard.press("d");
        await wait(25);
        if (i % 4 === 3) {
            const probeBorder = await borderProbe();
            if (probeBorder.materialised > 0 && probeBorder.rightTile > 160) { materialisedAtPress = i + 1; break; }
        }
    }
    await markAction("border-reached:" + materialisedAtPress);
    assert.ok(materialisedAtPress > 0, "keyboard crossing did not reach and materialise the frontier");
    // Keep watching the new court while it settles: the player stops at the
    // border to look at the materialised settlement before moving on.
    await wait(4500);
    await endAction("border-walk-materialise");
    state = await readState();
    console.log("step1-border", JSON.stringify({ camera: state.camera, frontierChunks: state.frontierChunks, materialized: state.mat.length, matSnap: state.matSnap, frontierEntities: state.entities.filter(entity => String(entity.id).startsWith("fr-")).length }));
    assert.ok(state.mat.length > 0, "no frontier chunk materialised while walking over the border");
    const firstMat = state.mat[0];
    console.log("firstMat", JSON.stringify({ key: firstMat.key, population: firstMat.population, forest: firstMat.forest, fertility: firstMat.fertility, resources: firstMat.resources, wildlife: firstMat.wildlife, buildings: firstMat.buildings.length, roads: firstMat.roads.length, biome: firstMat.biome, specialty: firstMat.specialty }));
    assert.ok(firstMat.population > 0, "materialised frontier record has no population");
    assert.ok(firstMat.resources && typeof firstMat.resources.timber === "number" && typeof firstMat.resources.agriculture === "number" && typeof firstMat.resources.water === "number", "materialised frontier record has no resource readings");
    assert.ok(firstMat.wildlife && typeof firstMat.wildlife === "object" && Object.keys(firstMat.wildlife).length > 0, "materialised frontier record has no wildlife readings");
    assert.ok(firstMat.forest >= 0 && firstMat.fertility > 0, "materialised frontier record has no forest/soil readings");
    assert.ok(firstMat.buildings.length + firstMat.roads.length > 0, "first materialised frontier chunk has no visible places");

    // 2. Open WORLD, travel to the frontier court through the visible button,
    //    then send an envoy to an independent frontier province.
    await beginAction("world-panel-travel-envoy");
    await openWorldPanel();
    await markAction("world-panel-open");
    const travel = page.locator('[data-command="world-frontier-travel"]:not([disabled])').first();
    assert.ok(await travel.count(), "no visible TRAVEL TO COURT action in the world panel");
    const travelProvince = await travel.getAttribute("data-value");
    await click(travel, "travel to frontier court");
    await markAction("travel-clicked");
    let modalHidden = false;
    let probeState = null;
    for (let i = 0; i < 60; i++) {
        modalHidden = await page.locator("#command-modal").evaluate(element => element.classList.contains("hidden")).catch(() => false);
        probeState = await readState();
        if (i % 12 === 11) console.log("travel-probe", JSON.stringify({ i, travelProvince, modalHidden, camera: probeState.camera, zoom: probeState.zoom, seats: probeState.seats.length, frontierSeats: probeState.seats.filter(seat => String(seat.buildingId).startsWith("fr-")), mat: probeState.mat.map(row => row.key + ":" + row.seatId), matSnap: probeState.matSnap, chunkStates: probeState.chunkStates, provinces: probeState.provinces.map(row => ({ id: row.id, pc: row.powerCenter, seat: row.seat })) }));
        if (modalHidden && probeState.seats.some(seat => String(seat.buildingId).startsWith("fr-"))) break;
        await wait(250);
    }
    await wait(1200);
    state = await readState();
    const courtSeat = state.seats.find(seat => String(seat.buildingId).startsWith("fr-"));
    if (!courtSeat) console.log("travel-miss", JSON.stringify({ travelProvince, modalHidden, seats: state.seats, mat: state.mat.map(row => ({ key: row.key, seatId: row.seatId, seatName: row.seatName, buildings: row.buildings })), provinces: state.provinces, chunkStates: state.chunkStates, camera: state.camera }));
    assert.ok(courtSeat, "no materialised frontier court seat after travel");
    courtId = courtSeat.buildingId;
    courtChunk = state.mat.find(record => record.seatId === courtId) || state.mat.find(record => record.buildings.some(row => row.id === courtId));
    assert.ok(courtChunk, "court chunk has no materialised record");
    courtKey = courtChunk.key;
    courtProvince = travelProvince;
    assert.equal(courtChunk.polityId || courtChunk.region, courtProvince, "travel button province does not own the reached court chunk");
    console.log("step2-travel", JSON.stringify({ camera: state.camera, seat: courtSeat, courtId, courtKey, matSnap: state.matSnap, roads: state.roads.length }));
    const residentsBeforeBuild = state.entities.filter(entity => entity.type === 20 && entity.materializedRole === "resident" && entity.materializedChunk === courtKey);
    console.log("step2-residents", JSON.stringify({ courtKey, population: courtChunk.population, liveResidents: courtChunk.liveResidents, residents: residentsBeforeBuild.map(entity => ({ id: entity.id, x: entity.x, y: entity.y, home: entity.home })) }));
    assert.ok(residentsBeforeBuild.length > 0, "materialised court has no persistent residents before any player site is placed");
    assert.ok(residentsBeforeBuild.length <= Math.min(2, Number(courtChunk.population)), "live court residents exceed the recorded regional population");
    residentEvidence = {
        courtKey,
        population: courtChunk.population,
        liveResidents: courtChunk.liveResidents ?? null,
        beforeBuild: residentsBeforeBuild.map(entity => entity.id).sort(),
        villagersBeforeBuild: state.entities.filter(entity => !entity.dead && entity.type === 20).map(entity => entity.id).sort()
    };
    await openWorldPanel();
    let envoyBtn = page.locator('[data-command="world-frontier-envoy"]:not([disabled])').first();
    if (!(await envoyBtn.count())) {
        console.log("envoyDisabledCards", JSON.stringify(await page.locator("[data-frontier-province]").evaluateAll(nodes => nodes.map(node => ({
            id: node.dataset.frontierProvince,
            buttons: [...node.querySelectorAll("button")].map(button => ({ command: button.dataset.command, disabled: button.disabled, text: button.innerText.trim() }))
        })))));
        throw new Error("no enabled frontier envoy button");
    }
    envoyProvince = await envoyBtn.getAttribute("data-value");
    const goldBefore = state.gold;
    await click(envoyBtn, "send frontier envoy");
    await wait(500);
    state = await readState();
    let province = state.provinces.find(row => row.id === envoyProvince);
    console.log("step2-envoy", JSON.stringify({ province: province && { id: province.id, name: province.name, relation: province.relation, mission: province.mission, owner: province.ownerId }, goldBefore, goldAfter: state.gold }));
    assert.ok(province?.mission && province.mission.stage === "sent", "frontier envoy mission was not recorded");
    await closePanel();
    await endAction("world-panel-travel-envoy");
    await dismissModals(3);
    await page.screenshot({ path: resolve(OUT, "frontier-court.png"), animations: "disabled" }).catch(() => {});

    // 3. Build a player house on a visible dry frontier tile with the normal UI.
    const findBuildTile = async () => page.evaluate(async () => {
        const [{ state }, { sampleFrontier, frontierExploredAt }] = await Promise.all([import("./js/core/state.js"), import("./js/world/frontier.js")]);
        const rect = document.querySelector("#canvas").getBoundingClientRect();
        const cell = 48 * state.zoom;
        const cxTile = (state.camera.x + rect.width / 2) / cell;
        const cyTile = (state.camera.y + rect.height / 2) / cell;
        const roadKeys = new Set(Object.keys(state.roads?.tiles || {}));
        const occupied = state.entities.filter(entity => !entity.dead && entity.isBuilding?.());
        for (let radius = 2; radius < 18; radius++) {
            for (let dy = -radius; dy <= radius; dy++) for (let dx = -radius; dx <= radius; dx++) {
                if (Math.max(Math.abs(dx), Math.abs(dy)) !== radius) continue;
                const x = Math.floor(cxTile + dx), y = Math.floor(cyTile + dy);
                if (x >= 0 && y >= 0 && x < state.worldW && y < state.worldH) continue;
                if (!frontierExploredAt(x + 0.5, y + 0.5)) continue;
                const g = sampleFrontier(x + 0.5, y + 0.5, state.worldOptions, { ground: true });
                if (g.h <= g.sea + 0.035 || g.river > 0.1 || g.lake > 0.1) continue;
                let blocked = false;
                for (let oy = -2; oy <= 2 && !blocked; oy++) for (let ox = -2; ox <= 2; ox++) {
                    if (roadKeys.has((x + ox) + ":" + (y + oy))) { blocked = true; break; }
                    if (occupied.some(entity => Math.abs(entity.x - (x + ox)) <= 1 && Math.abs(entity.y - (y + oy)) <= 1)) { blocked = true; break; }
                }
                if (blocked) continue;
                const sx = (x + 0.5) * cell - state.camera.x + rect.left;
                const sy = (y + 0.5) * cell - state.camera.y + rect.top;
                if (sx < rect.left + 24 || sx > rect.right - 24 || sy < rect.top + 24 || sy > rect.bottom - 24) continue;
                if (document.elementFromPoint(Math.round(sx), Math.round(sy))?.id !== "canvas") continue;
                return { x, y, sx, sy };
            }
        }
        return null;
    });
    // Locating a free dry tile is read-only reconnaissance on the test side;
    // it runs before the measured action window so its sampling is not counted
    // as player input latency. The placement itself uses the real build UI.
    if ((await page.locator("#pause-btn").innerText()).trim() === "RESUME") await click(page.locator("#pause-btn"), "resume for placement");
    await dismissModals(3);
    const tile = await findBuildTile();
    console.log("houseTile", JSON.stringify(tile));
    assert.ok(tile, "no visible dry frontier tile to build on");
    await wait(300);
    await beginAction("build-house");
    await click(page.locator("#build-open-btn"), "open build");
    await click(page.locator('[data-build-category="housing"]'), "housing category");
    const houseOption = page.locator("#build-options [data-build-type]:not([disabled])").first();
    await houseOption.waitFor({ state: "visible", timeout: 10000 });
    const optionText = (await houseOption.innerText()).replace(/\s+/g, " ");
    await click(houseOption, "housing option " + optionText.slice(0, 40));
    const beforePlacementState = await readState();
    const beforeIds = new Set(beforePlacementState.entities.map(entity => entity.id));
    await page.mouse.click(tile.sx, tile.sy);
    await wait(700);
    await markAction("house-clicked");
    state = await readState();
    house = state.entities.find(entity => !beforeIds.has(entity.id)) || null;
    const beforeBuildVillagerRows = beforePlacementState.entities.filter(entity => entity.type === 20);
    const beforeBuildVillagerIds = new Set(beforeBuildVillagerRows.map(entity => entity.id));
    const villagersAfterBuild = state.entities.filter(entity => entity.type === 20);
    const addedVillagers = villagersAfterBuild.filter(entity => !beforeBuildVillagerIds.has(entity.id));
    const residentsAfterBuild = state.entities.filter(entity => entity.type === 20 && entity.materializedRole === "resident" && entity.materializedChunk === courtKey).map(entity => entity.id).sort();
    const nonResidentsBefore = beforeBuildVillagerRows.filter(entity => entity.materializedRole !== "resident").map(entity => entity.id).sort();
    const nonResidentsAfter = villagersAfterBuild.filter(entity => entity.materializedRole !== "resident").map(entity => entity.id).sort();
    console.log("step3-house", JSON.stringify({ status: await page.locator("#placement-status").innerText().catch(() => ""), directType: await page.evaluate(async () => (await import("./js/core/state.js")).state.directBuildType), house, count: state.entities.length, villagers: villagersAfterBuild.length, addedVillagers: addedVillagers.map(entity => ({ id: entity.id, role: entity.materializedRole, chunk: entity.materializedChunk, origin: entity.civicOrigin })), residents: residentsAfterBuild }));
    assert.ok(house, "visible build placement did not create a frontier house");
    // Revealing ground can materialise a neighbouring chunk's recorded
    // residents; a placed site itself creates no villager and no free builder.
    assert.ok(addedVillagers.every(entity => entity.materializedRole === "resident" && entity.civicOrigin === "frontier-resident" && /^fr--?\d+--?\d+-resident-\d+$/.test(entity.id)), "placing a frontier house created a free or non-resident settler: " + JSON.stringify(addedVillagers));
    assert.ok(addedVillagers.every(entity => entity.materializedChunk !== courtKey), "placing a frontier house recreated a court resident");
    assert.deepEqual(nonResidentsAfter, nonResidentsBefore, "placing a frontier house changed non-resident villagers");
    for (const row of beforeBuildVillagerRows) {
        assert.equal(villagersAfterBuild.filter(entity => entity.id === row.id).length, 1, "an existing villager was lost or duplicated by house placement: " + row.id);
    }
    assert.deepEqual(residentsAfterBuild, residentEvidence.beforeBuild, "placing a frontier house changed the persistent court resident cohort");
    residentEvidence.afterBuild = residentsAfterBuild;
    residentEvidence.villagersAfterBuild = villagersAfterBuild.map(entity => entity.id).sort();
    residentEvidence.addedOnPlacement = addedVillagers.map(entity => ({ id: entity.id, role: entity.materializedRole, chunk: entity.materializedChunk, origin: entity.civicOrigin }));
    await endAction("build-house");
    await page.screenshot({ path: resolve(OUT, "frontier-house.png"), animations: "disabled" }).catch(() => {});

    // 4. Build a dirt road tile on another visible dry frontier tile.
    const findRoadTile = async () => page.evaluate(async () => {
        const [{ state }, { sampleFrontier, frontierExploredAt }] = await Promise.all([import("./js/core/state.js"), import("./js/world/frontier.js")]);
        const rect = document.querySelector("#canvas").getBoundingClientRect();
        const cell = 48 * state.zoom;
        const roadKeys = new Set(Object.keys(state.roads?.tiles || {}));
        const occupied = state.entities.filter(entity => !entity.dead && entity.isBuilding?.());
        for (let y = Math.floor(state.camera.y / cell); y < (state.camera.y + rect.height) / cell; y++) {
            for (let x = Math.floor(state.camera.x / cell); x < (state.camera.x + rect.width) / cell; x++) {
                if (x >= 0 && y >= 0 && x < state.worldW && y < state.worldH) continue;
                if (!frontierExploredAt(x + 0.5, y + 0.5)) continue;
                const g = sampleFrontier(x + 0.5, y + 0.5, state.worldOptions, { ground: true });
                if (g.h <= g.sea + 0.035 || g.river > 0.1 || g.lake > 0.1) continue;
                if (roadKeys.has(x + ":" + y)) continue;
                if (occupied.some(entity => Math.abs(entity.x - x) <= 1 && Math.abs(entity.y - y) <= 1)) continue;
                const sx = (x + 0.5) * cell - state.camera.x + rect.left;
                const sy = (y + 0.5) * cell - state.camera.y + rect.top;
                if (sx < rect.left + 24 || sx > rect.right - 24 || sy < rect.top + 24 || sy > rect.bottom - 24) continue;
                if (document.elementFromPoint(Math.round(sx), Math.round(sy))?.id !== "canvas") continue;
                return { x, y, sx, sy };
            }
        }
        return null;
    });
    roadTile = await findRoadTile();
    console.log("roadTile", JSON.stringify(roadTile));
    assert.ok(roadTile, "no visible frontier tile for a road");
    await wait(300);
    await beginAction("build-road");
    await click(page.locator("#build-open-btn"), "open build for road");
    await click(page.locator('[data-build-category="roads"]'), "roads category");
    await click(page.locator('#build-options [data-road-type="dirt"]'), "dirt road");
    const roadsBefore = new Set((await readState()).roads);
    await page.mouse.click(roadTile.sx, roadTile.sy);
    await wait(600);
    await markAction("road-clicked");
    state = await readState();
    const newRoads = state.roads.filter(key => !roadsBefore.has(key));
    console.log("step4-road", JSON.stringify({ status: await page.locator("#placement-status").innerText().catch(() => ""), newRoads }));
    assert.ok(newRoads.length > 0, "visible road placement did not add a frontier road tile");
    const cancelRoad = page.locator("#road-build-cancel");
    if (await cancelRoad.isVisible().catch(() => false)) await click(cancelRoad, "exit build mode");
    await endAction("build-road");
    await page.screenshot({ path: resolve(OUT, "frontier-house-road.png"), animations: "disabled" }).catch(() => {});

    // 5. Export through the visible Settings control, reload, and import the
    //    save through the shipped start-screen Settings dialog.
    await beginAction("export-save");
    await dismissModals(3);
    await click(page.locator("#settings-btn"), "settings");
    await page.locator("#settings-modal").waitFor({ state: "visible", timeout: 10000 });
    const downloadPromise = page.waitForEvent("download", { timeout: 30000 });
    await click(page.locator("#export-save-btn"), "export save");
    const download = await downloadPromise;
    savePath = await download.path();
    await copyFile(savePath, resolve(OUT, "frontier-save.json")).catch(() => {});
    await click(page.locator("#settings-close"), "close settings");
    await wait(300);
    await endAction("export-save");
    const beforeReload = await readState({ houseId: house.id });
    console.log("step5-beforeReload", JSON.stringify({ year: beforeReload.year, house: beforeReload.house, courtKey, court: beforeReload.mat.find(record => record.key === courtKey), roads: beforeReload.roads.length }));

    const reloadStarted = Date.now();
    await page.reload({ waitUntil: "domcontentloaded", timeout: 90000 });
    await page.locator("#start-screen").waitFor({ state: "visible", timeout: 40000 });
    await wait(700);
    console.log("reloadMs", Date.now() - reloadStarted);
    await cdp.send("Emulation.setCPUThrottlingRate", { rate: CPU_THROTTLE }).catch(() => {});
    await click(page.locator("#start-settings-btn"), "start settings");
    await page.locator("#settings-modal").waitFor({ state: "visible", timeout: 10000 });
    // Importing a save is a full realm load behind the loading gate, like
    // founding a new realm at startup. Time it separately from gameplay
    // action windows and keep the phase breakdown as measured evidence.
    await page.evaluate(() => { globalThis.__KAC_LOAD_TIMES = {}; });
    const importStartedAt = Date.now();
    await page.locator("#import-save-input").setInputFiles(savePath);
    await page.waitForFunction(() => {
        const message = document.querySelector("#status-message")?.textContent || "";
        return message.includes("Realm imported") || message.includes("Import failed");
    }, null, { timeout: 120000 });
    const importStatus = (await page.locator("#status-message").textContent() || "").trim();
    console.log("importStatus", importStatus);
    assert.ok(importStatus.includes("Realm imported"), "save import failed: " + importStatus);
    await page.locator("#start-screen").waitFor({ state: "hidden", timeout: 120000 });
    await wait(2200);
    await dismissModals(5);
    const importLoad = {
        durationMs: Date.now() - importStartedAt,
        timings: await page.evaluate(() => globalThis.__KAC_LOAD_TIMES || null)
    };
    console.log("importLoad", JSON.stringify(importLoad));
    state = await readState({ houseId: house.id });
    const reloadedCourt = state.mat.find(record => record.key === courtKey);
    console.log("step5-reload", JSON.stringify({ year: state.year, house: state.house, roads: state.roads.length, seats: state.seats.length, court: reloadedCourt, courtCount: state.entities.filter(entity => entity.id === courtId).length }));
    assert.ok(state.house, "player house lost after reload/import");
    assert.equal(state.house.x, house.x, "player house moved after reload/import");
    assert.equal(state.house.y, house.y, "player house moved after reload/import");
    assert.ok(state.roads.includes(roadTile.x + ":" + roadTile.y), "player road lost after reload/import");
    assert.equal(state.entities.filter(entity => entity.id === courtId).length, 1, "materialised court duplicated or lost after reload/import");
    assert.ok(reloadedCourt, "materialised chunk record lost after reload/import");
    assert.equal(reloadedCourt.appliedYear, courtChunk.appliedYear, "materialised record changed year across reload");
    province = state.provinces.find(row => row.id === envoyProvince);
    assert.ok(province?.mission && province.mission.stage === "sent", "envoy mission lost across reload/import");
    await page.screenshot({ path: resolve(OUT, "frontier-reloaded.png"), animations: "disabled" }).catch(() => {});

    // 6. Zoom to the far tier and pan across several screens so the court chunk
    //    leaves the cache, folds live counts into the regional ledger, and
    //    advance a year through the visible 4x speed control while it is away.
    await beginAction("unload-pan");
    await dismissModals(6);
    await focusMap();
    await page.keyboard.press("1");
    await wait(600);
    let evicted = false;
    let probe = null;
    for (let stage = 0; stage < 32 && !evicted; stage++) {
        for (let i = 0; i < 18; i++) { await page.keyboard.press("a"); await wait(25); }
        await wait(900);
        probe = await page.evaluate(async ({ key }) => {
            const [{ state }, mat] = await Promise.all([import("./js/core/state.js"), import("./js/systems/frontier-materialization.js")]);
            const chunkState = state.chunkStreaming?.states?.[key]?.state || null;
            const record = state.regional?.chunks?.[key] || null;
            return { state: chunkState, liveBuildings: record?.materialized?.liveBuildings ?? null, syncedYear: record?.materialized?.syncedYear ?? null, camera: state.camera, zoom: state.zoom, snap: mat.frontierMaterializationSnapshot() };
        }, { key: courtKey });
        if (stage % 3 === 0 || probe.state !== "active-simulated") console.log("unload-probe", stage, JSON.stringify(probe));
        if (probe.state !== "active-simulated" && probe.state !== "loaded" && probe.state !== "partial-simulated" && probe.state !== "loading" && probe.liveBuildings >= courtChunk.buildings.length + 1) evicted = true;
    }
    await wait(900);
    state = await readState({ houseId: house.id });
    const unloadedRec = state.mat.find(record => record.key === courtKey);
    console.log("step6-unloaded", JSON.stringify({ evicted, camera: state.camera, zoom: state.zoom, chunkState: state.chunkStates[courtKey]?.state || null, unloaded: unloadedRec ? { syncedYear: unloadedRec.syncedYear, liveBuildings: unloadedRec.liveBuildings, liveRoads: unloadedRec.liveRoads, livePopulation: unloadedRec.livePopulation } : null, house: state.house }));
    assert.ok(evicted, "court chunk did not unload while panning away");
    assert.ok(unloadedRec && unloadedRec.liveBuildings >= courtChunk.buildings.length + 1, "unloaded court chunk did not fold the player house into the regional ledger");
    await endAction("unload-pan");
    await page.keyboard.press("3");
    await wait(400);
    const playback = await advanceYearViaPlayback();
    state = await readState({ houseId: house.id });
    console.log("step6-afterYear", JSON.stringify({ year: state.year, playback, unloaded: state.mat.find(record => record.key === courtKey)?.syncedYear, house: state.house }));
    assert.ok(state.house, "player house lost after the year passed away from the chunk");

    // 7. Return via the visible world map travel button, negotiate and ratify
    //    the envoy mission, and open a frontier trade route through the UI.
    await beginAction("return-and-diplomacy");
    await openWorldPanel();
    await markAction("world-panel-return");
    const returnTravel = page.locator(`[data-command="world-frontier-travel"][data-value="${courtProvince}"]:not([disabled])`).first();
    assert.ok(await returnTravel.count(), "no visible TRAVEL TO COURT button for the player's court province " + courtProvince);
    await click(returnTravel, "travel back to court");
    await markAction("return-clicked");
    for (let i = 0; i < 60; i++) {
        const modalHidden = await page.locator("#command-modal").evaluate(element => element.classList.contains("hidden")).catch(() => false);
        const probeState = await readState({ houseId: house.id });
        if (modalHidden && probeState.house && probeState.mat.find(record => record.key === courtKey)?.appliedYear >= state.year) break;
        await wait(250);
    }
    await wait(1200);
    state = await readState({ houseId: house.id });
    const returnedRec = state.mat.find(record => record.key === courtKey);
    console.log("step7-returned", JSON.stringify({ year: state.year, house: state.house, returned: returnedRec ? { appliedYear: returnedRec.appliedYear, syncedYear: returnedRec.syncedYear, liveBuildings: returnedRec.liveBuildings, buildings: returnedRec.buildings.length, roads: returnedRec.roads.length } : null, courtCount: state.entities.filter(entity => entity.id === courtId).length, matSnap: state.matSnap }));
    assert.ok(state.house, "player house lost after unload/year/return");
    assert.equal(state.entities.filter(entity => entity.id === courtId).length, 1, "court duplicated or lost on return");
    assert.ok(state.roads.includes(roadTile.x + ":" + roadTile.y), "player road lost after unload/year/return");
    assert.ok(returnedRec && returnedRec.appliedYear >= state.year, "returned chunk did not apply the new year: " + (returnedRec?.appliedYear ?? "none"));
    const houseRows = state.entities.filter(entity => String(entity.id).startsWith("fr-"));
    assert.equal(new Set(houseRows.map(entity => entity.id)).size, houseRows.length, "duplicate materialised frontier entities after return");
    await page.screenshot({ path: resolve(OUT, "frontier-returned.png"), animations: "disabled" }).catch(() => {});

    await openWorldPanel();
    await markAction("world-panel-diplomacy");
    const negBtn = page.locator(`[data-command="world-frontier-negotiate"][data-value="${envoyProvince}"]`);
    await negBtn.waitFor({ state: "visible", timeout: 20000 });
    if (await negBtn.isDisabled()) {
        console.log("diplomacyCards", JSON.stringify(await page.locator("[data-frontier-province]").evaluateAll(nodes => nodes.map(node => ({ id: node.dataset.frontierProvince, text: node.innerText.replace(/\s+/g, " ").slice(0, 400), buttons: [...node.querySelectorAll("button")].map(button => ({ command: button.dataset.command, disabled: button.disabled, text: button.innerText.trim() })) })))));
        throw new Error("frontier negotiate button is still disabled after a year away");
    }
    await click(negBtn, "negotiate envoy");
    await wait(700);
    state = await readState();
    province = state.provinces.find(row => row.id === envoyProvince);
    console.log("step7-negotiated", JSON.stringify({ province: province && { id: province.id, name: province.name, mission: province.mission, treaty: province.treaty } }));
    assert.ok(province?.mission && ["negotiated", "ratified", "completed"].includes(province.mission.stage), "envoy negotiation did not advance the mission");
    await openWorldPanel();
    const ratifyBtn = page.locator(`[data-command="world-frontier-ratify"][data-value="${envoyProvince}"]`);
    await ratifyBtn.waitFor({ state: "visible", timeout: 20000 });
    assert.ok(!(await ratifyBtn.isDisabled()), "frontier ratify button is disabled after a successful negotiation");
    await click(ratifyBtn, "ratify envoy");
    await wait(700);
    state = await readState();
    province = state.provinces.find(row => row.id === envoyProvince);
    console.log("step7-ratified", JSON.stringify({ province: province && { id: province.id, treaty: province.treaty, mission: province.mission, tradeVolume: province.tradeVolume, alignedRealmId: province.alignedRealmId, history: province.history } }));
    assert.equal(province?.treaty, "trade", "frontier treaty was not ratified");
    await openWorldPanel();
    const routeBtn = page.locator(`[data-command="world-frontier-route"][data-value="${envoyProvince}"]:not([disabled])`).first();
    assert.ok(await routeBtn.count(), "no enabled frontier trade route button after ratification");
    const routesBefore = (await readState()).routes.length;
    await click(routeBtn, "open frontier route");
    await wait(700);
    state = await readState();
    province = state.provinces.find(row => row.id === envoyProvince);
    console.log("step7-route", JSON.stringify({ routes: state.routes.length, routesBefore, province: province && { tradeVolume: province.tradeVolume, history: province.history.slice(-3) }, worldHistory: state.worldHistory.slice(0, 4) }));
    assert.ok(state.routes.length > routesBefore, "frontier trade route was not opened");
    assert.ok(province?.tradeVolume > 0 || state.worldHistory.some(row => JSON.stringify(row).includes("frontier-treaty")), "no frontier treaty/trade history was recorded");
    await closePanel();
    await endAction("return-and-diplomacy");
    await page.screenshot({ path: resolve(OUT, "frontier-diplomacy.png"), animations: "disabled" }).catch(() => {});

    assert.equal(errors.length, 0, "browser page errors: " + errors.join(" | "));
    assert.equal(consoleErrors.length, 0, "browser console errors: " + consoleErrors.join(" | "));
    const summary = {
        schemaVersion: 1,
        capturedAt: new Date().toISOString(),
        host: hostOrigin,
        commit: COMMIT,
        version: LIVE_VERSION || null,
        viewport: VIEWPORT,
        dpr: DPR,
        cpuThrottle: CPU_THROTTLE,
        softwareCanvas: SOFTWARE_CANVAS,
        settings: { renderScale: 0.7, frameLimit: 60, forestPerformance: true, forestMapView: "symbolic" },
        budget: { p95Ms: P95_BUDGET, longTasks: LONG_TASK_BUDGET },
        seed: SEED,
        actions,
        importLoad,
        evidence: {
            courtId,
            courtKey,
            house: { id: house.id, x: house.x, y: house.y },
            residents: residentEvidence,
            roadTile: { x: roadTile.x, y: roadTile.y },
            envoyProvince,
            provinceTreaty: province?.treaty || null,
            provinceTradeVolume: province?.tradeVolume ?? null,
            routesBefore,
            routesAfter: state.routes.length,
            routes: state.routes.length,
            materializedChunks: state.mat.length,
            year: state.year,
            playback
        },
        pageErrors: errors,
        consoleErrors
    };
    await writeFile(resolve(OUT, "frontier-player-proof.json"), JSON.stringify(summary, null, 2) + "\n");
    console.log("PASS frontier-player-proof", JSON.stringify({ out: OUT, actions: actions.map(action => ({ name: action.name, p95Ms: action.p95Ms, longTasks: action.longTasks })), errors: errors.length, consoleErrors: consoleErrors.length }));
} catch (error) {
    console.error("FAIL", error.stack || error.message, "errors", JSON.stringify({ errors, consoleErrors }));
    await writeFile(resolve(OUT, "frontier-player-proof-failure.json"), JSON.stringify({ host: hostOrigin, commit: COMMIT, error: String(error.stack || error.message), actions, errors, consoleErrors }, null, 2) + "\n").catch(() => {});
    process.exitCode = 1;
} finally {
    await browser.close().catch(() => {});
    if (server) server.close();
}
