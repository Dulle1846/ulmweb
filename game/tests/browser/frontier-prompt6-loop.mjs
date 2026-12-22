// Player-perspective proof of the full Prompt 6 frontier loop at the low-end
// profile. Extends frontier-player-proof.mjs with a cross-chunk planned road,
// a frontier tent whose footprint spans the x=32 chunk border, a frontier tree
// survey/fell/gather through the Explore panel, and finished-building checks
// after save/reload, chunk unload, a year away and return.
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
const OUT = resolve(ROOT, "..", "artifacts", process.env.FRONTIER_OUT || "frontier-prompt6-loop");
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
            civicOrigin: entity.civicOrigin || null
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

// Real frontier residents recorded in the regional population ledger. The
// cohort is read before and after a site is placed so the proof can show that
// placement never creates a free settler and builders are pre-existing people.
const readFrontierCohort = async key => page.evaluate(async key => {
    const { state } = await import("./js/core/state.js");
    const villagers = state.entities.filter(entity => !entity.dead && entity.type === 20).map(entity => ({
        id: entity.id, x: entity.x, y: entity.y,
        workplace: entity.workplace?.id || null, job: entity.job || null,
        materializedRole: entity.materializedRole || null, materializedChunk: entity.materializedChunk || null,
        civicOrigin: entity.civicOrigin || null
    }));
    const chunk = state.regional?.chunks?.[key] || null;
    return {
        chunkKey: key,
        chunkPopulation: chunk ? Number(chunk.population) : null,
        liveResidents: chunk?.materialized?.liveResidents ?? null,
        villagers,
        villagersByRole: {
            resident: villagers.filter(row => row.materializedRole === "resident").map(row => row.id).sort(),
            court: villagers.filter(row => row.materializedRole === "resident" && row.materializedChunk === key).map(row => row.id).sort()
        }
    };
}, key);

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
// Pan like a player dragging the map until a chosen tile sits at the centre
// of the viewport. The drag itself uses the shipped pointer handler.
async function centerCameraOnTile(tx, ty, tolerance = 1.1) {
    for (let round = 0; round < 14; round++) {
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
            sy: Math.round((ty + 0.5) * cell - state.camera.y + rect.top),
        };
    }, { tx, ty });
}
async function exitBuildMode(label = "exit build mode") {
    const cancel = page.locator("#road-build-cancel");
    if (await cancel.isVisible().catch(() => false)) await click(cancel, label);
}
async function closePanel() {
    await dismissModals(2);
    if (!(await page.locator("#command-modal").evaluate(element => element.classList.contains("hidden")).catch(() => true))) {
        await dismissModals(1);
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
let tent = null;
let preBuildResidentIds = [];
let preBuildVillagerIds = [];
let borderTile = null;
let forest = null;
let routePath = [];
let resourceEvidence = null;
let preSave = null;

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
    const beforeBuildCohort = await readFrontierCohort(courtKey);
    console.log("step2-residents", JSON.stringify({ courtKey, population: beforeBuildCohort.chunkPopulation, liveResidents: beforeBuildCohort.liveResidents, court: beforeBuildCohort.villagersByRole.court, roles: beforeBuildCohort.villagers.map(row => ({ id: row.id, role: row.materializedRole, chunk: row.materializedChunk })) }));
    assert.ok(beforeBuildCohort.villagersByRole.court.length > 0, "materialised court has no persistent residents before any player site is placed");
    assert.ok(beforeBuildCohort.villagersByRole.court.length <= Math.min(2, beforeBuildCohort.chunkPopulation), "live court residents exceed the recorded regional population");
    preBuildResidentIds = beforeBuildCohort.villagersByRole.resident;
    preBuildVillagerIds = beforeBuildCohort.villagers.map(row => row.id).sort();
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
    await markAction("open-build-clicked");
    await click(page.locator('[data-build-category="housing"]'), "housing category");
    await markAction("housing-category-clicked");
    const houseOption = page.locator("#build-options [data-build-type]:not([disabled])").first();
    await houseOption.waitFor({ state: "visible", timeout: 10000 });
    const optionText = (await houseOption.innerText()).replace(/\s+/g, " ");
    await click(houseOption, "housing option " + optionText.slice(0, 40));
    await markAction("tent-option-clicked");
    const beforePlacementState = await readState();
    const beforeIds = new Set(beforePlacementState.entities.map(entity => entity.id));
    const beforePlacementVillagers = beforePlacementState.entities.filter(entity => entity.type === 20);
    await page.mouse.click(tile.sx, tile.sy);
    await wait(700);
    await markAction("house-clicked");
    state = await readState();
    house = state.entities.find(entity => !beforeIds.has(entity.id)) || null;
    const afterHouseCohort = await readFrontierCohort(courtKey);
    const beforeVillagerIdSet = new Set(beforePlacementVillagers.map(row => row.id));
    const addedVillagers = afterHouseCohort.villagers.filter(row => !beforeVillagerIdSet.has(row.id));
    const afterNonResidents = afterHouseCohort.villagers.filter(row => row.materializedRole !== "resident").map(row => row.id).sort();
    const beforeNonResidents = beforePlacementVillagers.filter(row => row.materializedRole !== "resident").map(row => row.id).sort();
    console.log("step3-house", JSON.stringify({ status: await page.locator("#placement-status").innerText().catch(() => ""), directType: await page.evaluate(async () => (await import("./js/core/state.js")).state.directBuildType), house, count: state.entities.length, villagers: afterHouseCohort.villagers.length, addedVillagers: addedVillagers.map(row => ({ id: row.id, role: row.materializedRole, chunk: row.materializedChunk, origin: row.civicOrigin })), residents: afterHouseCohort.villagersByRole.resident }));
    assert.ok(house, "visible build placement did not create a frontier house");
    // A neighbouring chunk may materialise its recorded population when the
    // placement reveals more ground, but every newly seen person must be a
    // deterministic regional resident. A site itself never creates a villager.
    assert.ok(addedVillagers.every(row => row.materializedRole === "resident" && row.civicOrigin === "frontier-resident" && /^fr--?\d+--?\d+-resident-\d+$/.test(row.id)), "placing a frontier house created a free or non-resident settler: " + JSON.stringify(addedVillagers));
    assert.ok(addedVillagers.every(row => row.materializedChunk !== courtKey), "placing a frontier house recreated a court resident");
    assert.deepEqual(afterNonResidents, beforeNonResidents, "placing a frontier house changed non-resident villagers");
    for (const row of beforePlacementVillagers) {
        assert.equal(afterHouseCohort.villagers.filter(unit => unit.id === row.id).length, 1, "an existing villager was lost or duplicated by house placement: " + row.id);
    }
    for (const id of preBuildResidentIds) {
        assert.equal(afterHouseCohort.villagers.filter(unit => unit.id === id).length, 1, "a pre-existing frontier resident was lost or duplicated by house placement: " + id);
    }
    await endAction("build-house");
    await page.screenshot({ path: resolve(OUT, "frontier-house.png"), animations: "disabled" }).catch(() => {});

    // 4. Plan a long road from the court road network across the x=32 chunk
    //    border with the visible "Plan long route" build option.
    await exitBuildMode();
    const roadStart = await page.evaluate(async () => {
        const { state } = await import("./js/core/state.js");
        const tiles = Object.keys(state.roads?.tiles || {}).map(key => key.split(":").map(Number))
            .filter(([x, y]) => y === 203 && x >= 20 && x <= 22).sort((a, b) => a[0] - b[0]);
        return tiles.length ? { x: tiles[0][0], y: tiles[0][1] } : { x: 20, y: 203 };
    });
    const roadDestination = await page.evaluate(async () => {
        const [{ state }, { sampleFrontier, frontierExploredAt }] = await Promise.all([import("./js/core/state.js"), import("./js/world/frontier.js")]);
        const roadKeys = new Set(Object.keys(state.roads?.tiles || {}));
        const occupied = state.entities.filter(entity => !entity.dead && entity.isBuilding?.());
        const candidates = [];
        for (let y = 190; y <= 216; y++) for (let x = 33; x <= 35; x++) {
            if (!frontierExploredAt(x + 0.5, y + 0.5)) continue;
            const g = sampleFrontier(x + 0.5, y + 0.5, state.worldOptions, { ground: true });
            if (g.h <= g.sea + 0.035 || g.river > 0.1 || g.lake > 0.1) continue;
            if (roadKeys.has(x + ":" + y)) continue;
            if (occupied.some(entity => Math.abs(entity.x - x) <= 2 && Math.abs(entity.y - y) <= 2)) continue;
            candidates.push({ x, y, score: Math.abs(y - 205) + Math.abs(x - 34) * 0.2 });
        }
        candidates.sort((a, b) => a.score - b.score || a.y - b.y || a.x - b.x);
        return candidates[0] || null;
    });
    assert.ok(roadDestination, "no explored dry tile across the x=32 chunk border for the long road");
    roadTile = roadDestination;
    await centerCameraOnTile(roadStart.x, roadStart.y);
    await wait(500);
    await beginAction("build-long-road");
    const buildSheetOpen = await page.locator("#build-options").isVisible().catch(() => false);
    if (!buildSheetOpen) await click(page.locator("#build-open-btn"), "open build for long road");
    await markAction("long-road-build-open");
    await click(page.locator('[data-build-category="roads"]'), "roads category");
    await markAction("long-road-roads-category");
    await click(page.locator('#build-options [data-road-route="true"]'), "plan long route");
    await markAction("route-mode");
    let screen = await tileScreen(roadStart.x, roadStart.y);
    console.log("roadStart", JSON.stringify({ roadStart, screen }));
    await page.mouse.click(screen.sx, screen.sy);
    await wait(450);
    await markAction("route-start-clicked");
    const startStatus = (await page.locator("#placement-status").innerText().catch(() => "")).trim();
    console.log("routeStartStatus", startStatus);
    assert.match(startStatus, /ROUTE START/, "clicking the existing court road did not set the route start: " + startStatus);
    await centerCameraOnTile(roadDestination.x, roadDestination.y);
    await wait(450);
    const roadsBeforeRoute = new Set((await readState()).roads);
    screen = await tileScreen(roadDestination.x, roadDestination.y);
    console.log("roadDest", JSON.stringify({ roadDestination, screen }));
    assert.ok(screen.sx > 24 && screen.sx < VIEWPORT.width - 24 && screen.sy > 24 && screen.sy < VIEWPORT.height - 24, "road destination is not on screen after panning: " + JSON.stringify(screen));
    await page.mouse.click(screen.sx, screen.sy);
    await wait(900);
    await markAction("route-destination-clicked");
    const routeStatus = (await page.locator("#placement-status").innerText().catch(() => "")).trim();
    state = await readState();
    const newRoadTiles = state.roads.filter(key => !roadsBeforeRoute.has(key));
    routePath = await page.evaluate(async ({ start, destination }) => {
        const { state } = await import("./js/core/state.js");
        const keys = new Set(Object.keys(state.roads?.tiles || {}));
        const startKey = start.x + ":" + start.y, goal = destination.x + ":" + destination.y;
        if (!keys.has(startKey) || !keys.has(goal)) return null;
        const queue = [startKey], prev = new Map([[startKey, null]]);
        while (queue.length) {
            const key = queue.shift();
            if (key === goal) break;
            const [x, y] = key.split(":").map(Number);
            for (let oy = -1; oy <= 1; oy++) for (let ox = -1; ox <= 1; ox++) {
                if (!ox && !oy) continue;
                const next = (x + ox) + ":" + (y + oy);
                if (!keys.has(next) || prev.has(next)) continue;
                prev.set(next, key);
                queue.push(next);
            }
        }
        if (!prev.has(goal)) return null;
        const path = [];
        for (let cursor = goal; cursor; cursor = prev.get(cursor)) path.push(cursor);
        return path.reverse();
    }, { start: roadStart, destination: roadDestination });
    console.log("step4-long-road", JSON.stringify({ routeStatus, newRoadTiles, routePathLength: routePath?.length || 0, routeStartC: roadStart, routeDestinationC: roadDestination }));
    assert.match(routeStatus, /ROUTE BUILT/, "visible route builder did not report a built route: " + routeStatus);
    assert.ok(newRoadTiles.length > 0, "visible long route did not add any road tiles");
    assert.ok(routePath && routePath.length > 2, "the new road does not connect the existing court road to the cross-border destination");
    const routeXs = (routePath || []).map(key => Number(key.split(":")[0]));
    assert.ok(routeXs.some(x => x < 32) && routeXs.some(x => x >= 32), "the planned road does not cross the x=32 chunk border");
    assert.ok(newRoadTiles.some(key => Number(key.split(":")[0]) >= 32), "no new road tile lies in frontier chunk 1,6");
    await exitBuildMode();
    await endAction("build-long-road");
    await page.screenshot({ path: resolve(OUT, "frontier-long-road.png"), animations: "disabled" }).catch(() => {});

    // 5. Place TENT at x=31 so its footprint spans tiles 30..32 across the
    //    chunk border, and finish it later by normal construction.
    const borderCandidate = await page.evaluate(async () => {
        const [{ state }, { sampleFrontier, frontierExploredAt }] = await Promise.all([import("./js/core/state.js"), import("./js/world/frontier.js")]);
        const roadKeys = new Set(Object.keys(state.roads?.tiles || {}));
        const occupied = state.entities.filter(entity => !entity.dead && entity.isBuilding?.());
        const rows = [];
        for (const x of [31, 30]) for (let y = 190; y <= 216; y++) {
            if (!frontierExploredAt(x + 0.5, y + 0.5) || !frontierExploredAt(x + 1.5, y + 0.5)) continue;
            const g = sampleFrontier(x + 0.5, y + 0.5, state.worldOptions, { ground: true });
            if (g.h <= g.sea + 0.035 || g.river > 0.1 || g.lake > 0.1) continue;
            const g2 = sampleFrontier(x + 1.5, y + 0.5, state.worldOptions, { ground: true });
            if (g2.h <= g2.sea + 0.035 || g2.river > 0.1 || g2.lake > 0.1) continue;
            let clear = true;
            for (let oy = -2; oy <= 2 && clear; oy++) for (let ox = -2; ox <= 2; ox++) {
                if (roadKeys.has((x + ox) + ":" + (y + oy))) { clear = false; break; }
                if (occupied.some(entity => Math.abs(entity.x - (x + ox)) <= 1 && Math.abs(entity.y - (y + oy)) <= 1)) { clear = false; break; }
            }
            if (!clear) continue;
            rows.push({ x, y, score: Math.abs(y - 205) - x });
        }
        rows.sort((a, b) => a.score - b.score || a.y - b.y || b.x - a.x);
        return rows[0] || null;
    });
    assert.ok(borderCandidate, "no free dry border tile at x=31 to span the chunk border");
    borderTile = borderCandidate;
    await centerCameraOnTile(borderTile.x, borderTile.y);
    await wait(500);
    await beginAction("build-border-tent");
    if (!(await page.locator("#build-options").isVisible().catch(() => false))) await click(page.locator("#build-open-btn"), "open build for border tent");
    await click(page.locator('[data-build-category="housing"]'), "housing category for border tent");
    const tentOption = page.locator('#build-options [data-build-type="60"]:not([disabled])').first();
    await tentOption.waitFor({ state: "visible", timeout: 10000 });
    const tentLabel = (await tentOption.innerText()).replace(/\s+/g, " ").slice(0, 40);
    await click(tentOption, "tent option " + tentLabel);
    const beforeTentIds = new Set((await readState()).entities.map(entity => entity.id));
    screen = await tileScreen(borderTile.x, borderTile.y);
    console.log("borderTile", JSON.stringify({ borderTile, screen }));
    assert.ok(screen.sx > 24 && screen.sx < VIEWPORT.width - 24 && screen.sy > 24 && screen.sy < VIEWPORT.height - 24, "border tile is not on screen after panning");
    await page.mouse.click(screen.sx, screen.sy);
    await wait(800);
    await markAction("border-tent-clicked");
    state = await readState();
    tent = state.entities.find(entity => !beforeTentIds.has(entity.id)) || null;
    const tentFootprint = tent ? await page.evaluate(async id => {
        const [{ state }, { BUILDING_SIZE }] = await Promise.all([import("./js/core/state.js"), import("./js/core/config.js")]);
        const entity = state.entities.find(row => row.id === id);
        const base = BUILDING_SIZE[entity.type] || { w: 1, h: 1 };
        const halfW = base.w * (Number(entity.footprintScale) || 1) / 2;
        const xs = [];
        for (let x = Math.floor(entity.x + 0.5 - halfW); x < Math.ceil(entity.x + 0.5 + halfW); x++) xs.push(x);
        const ys = [];
        const halfH = base.h * (Number(entity.footprintScale) || 1) / 2;
        for (let y = Math.floor(entity.y + 0.5 - halfH); y < Math.ceil(entity.y + 0.5 + halfH); y++) ys.push(y);
        return { id, type: entity.type, x: entity.x, y: entity.y, tilesX: xs, tilesY: ys, chunks: [...new Set(xs.map(x => Math.floor(x / 32) + "," + Math.floor(entity.y / 32)))] };
    }, tent.id) : null;
    console.log("step5-border-tent", JSON.stringify({ status: await page.locator("#placement-status").innerText().catch(() => ""), tent, tentFootprint }));
    assert.ok(tent, "visible placement did not create the border tent");
    assert.equal(tent.type, 60, "border placement did not create a TENT");
    assert.ok(tentFootprint.chunks.includes("0,6") && tentFootprint.chunks.includes("1,6"), "border tent footprint does not span chunks 0,6 and 1,6: " + JSON.stringify(tentFootprint));
    await exitBuildMode();
    await endAction("build-border-tent");
    await page.screenshot({ path: resolve(OUT, "frontier-border-tent.png"), animations: "disabled" }).catch(() => {});

    // 6. Survey a frontier forest tile through the visible SURVEY button and
    //    fell/gather real timber and forest goods through the Explore panel.
    const forestCandidate = await page.evaluate(async () => {
        const [{ state }, { frontierExploredAt }, { getResourceNodeAt }, tree] = await Promise.all([
            import("./js/core/state.js"), import("./js/world/frontier.js"), import("./js/systems/resource-geography.js"), import("./js/systems/tree-vegetation.js")
        ]);
        const roadKeys = new Set(Object.keys(state.roads?.tiles || {}));
        const occupied = state.entities.filter(entity => !entity.dead && entity.isBuilding?.());
        const rows = [];
        for (let y = 185; y <= 221; y++) for (let x = 0; x <= 36; x++) {
            if (x >= 0 && y >= 0 && x < state.worldW && y < state.worldH) continue;
            if (!frontierExploredAt(x + 0.5, y + 0.5)) continue;
            if (roadKeys.has(x + ":" + y)) continue;
            if (occupied.some(entity => Math.abs(entity.x - x) <= 2 && Math.abs(entity.y - y) <= 2)) continue;
            const node = getResourceNodeAt(x, y);
            if (!node?.frontier || !node.forestStand?.forest || Number(node.forestCapacity) < 24) continue;
            if (Number(node.forestStock) < Number(node.forestCapacity) * 0.55) continue;
            const parcel = tree.treeVegetationParcelAt(x + 0.5, y + 0.5, { node });
            if (!parcel.forest || !parcel.actions?.fell?.ok || !parcel.actions?.gather?.ok) continue;
            rows.push({ x, y, stock: node.forestStock, capacity: node.forestCapacity, species: parcel.speciesCount, individuals: parcel.individuals?.length || 0, score: Math.hypot(x - 18, y - 203) });
        }
        rows.sort((a, b) => a.score - b.score || a.y - b.y || a.x - b.x);
        return rows[0] || null;
    });
    assert.ok(forestCandidate, "no explored frontier forest tile with felling and gathering available");
    forest = forestCandidate;
    await centerCameraOnTile(forest.x, forest.y);
    await wait(450);
    await dismissModals(2);
    await beginAction("frontier-resource-harvest");
    const surveyBtn = page.locator("#survey-center-btn");
    await surveyBtn.waitFor({ state: "visible", timeout: 10000 });
    await click(surveyBtn, "survey frontier centre tile");
    await markAction("survey-opened");
    await page.waitForFunction(async ({ x, y }) => {
        const section = document.querySelector("[data-tree-vegetation-section]");
        const survey = section?.querySelector("[data-tree-vegetation]");
        return Boolean(survey && survey.dataset.treeVegetationTile === x + ":" + y);
    }, { x: forest.x, y: forest.y }, { timeout: 45000 });
    await markAction("tree-panel-ready");
    const readFrontierResources = async () => page.evaluate(async ({ x, y, courtKey }) => {
        const [{ state }, { treeVegetationParcelAt }, { getResourceNodeAt }] = await Promise.all([
            import("./js/core/state.js"), import("./js/systems/tree-vegetation.js"), import("./js/systems/resource-geography.js")
        ]);
        const rec = state.regional?.chunks?.[courtKey] || null;
        const node = getResourceNodeAt(x, y);
        const parcel = treeVegetationParcelAt(x + 0.5, y + 0.5);
        const tileKey = Object.keys(state.treeVegetation?.tiles || {}).find(key => {
            const parts = key.split(/[:,]/).map(Number);
            return parts[0] === x && parts[1] === y;
        });
        return {
            forest: rec ? Number(rec.forest) : null,
            timber: rec ? Number(rec.resources?.timber) : null,
            nodeStock: Number(node?.forestStock),
            wood: Number(state.resources?.wood) || 0,
            gold: Number(state.resources?.gold) || 0,
            felled: parcel.record?.felled?.length || 0,
            fellingModel: Number(state.treeVegetation?.felled) || 0,
            gatherHistory: state.forestGathering?.history?.length || 0,
            gatherTotal: Object.values(state.forestGathering?.totalGathered || {}).reduce((sum, value) => sum + (Number(value) || 0), 0),
            gatherStock: JSON.stringify(state.forestGathering?.stock || {}),
            tileKey: tileKey || null,
            parcelForest: Boolean(parcel.forest),
            individuals: parcel.individuals?.length || 0
        };
    }, { x: forest.x, y: forest.y, courtKey });
    const resourceBefore = await readFrontierResources();
    const fellBtn = page.locator('[data-tree-vegetation-action="fell"]');
    const gatherBtn = page.locator('[data-tree-vegetation-action="gather"]');
    assert.equal(await fellBtn.isDisabled(), false, "frontier tree panel does not enable felling");
    assert.equal(await gatherBtn.isDisabled(), false, "frontier tree panel does not enable gathering");
    await click(fellBtn, "fell frontier tree");
    await page.waitForFunction(async ({ x, y, before }) => {
        const { state } = await import("./js/core/state.js");
        const tile = Object.keys(state.treeVegetation?.tiles || {}).find(key => { const p = key.split(/[:,]/).map(Number); return p[0] === x && p[1] === y; });
        return Boolean(tile && state.treeVegetation.tiles[tile]?.felled?.length > before && document.querySelector("[data-tree-result]"));
    }, { x: forest.x, y: forest.y, before: resourceBefore.felled }, { timeout: 20000 });
    await wait(250);
    const resourceAfterFell = await readFrontierResources();
    const fellMessage = (await page.locator("[data-tree-result]").innerText().catch(() => "")).trim();
    console.log("resource-fell", JSON.stringify({ forest, before: resourceBefore, after: resourceAfterFell, fellMessage }));
    assert.ok(resourceAfterFell.wood > resourceBefore.wood, "felling a frontier tree did not add timber wood to the realm");
    assert.ok(resourceAfterFell.felled === resourceBefore.felled + 1, "frontier felling was not recorded on the tree tile");
    assert.ok(resourceAfterFell.forest < resourceBefore.forest, "frontier felling did not reduce the regional chunk forest stock");
    assert.ok(resourceAfterFell.timber < resourceBefore.timber, "frontier felling did not reduce the regional timber ledger");
    const gatherLabel = (await gatherBtn.innerText().catch(() => "")).replace(/\s+/g, " ");
    await click(gatherBtn, "gather frontier forest products");
    await page.waitForFunction(async ({ before }) => {
        const { state } = await import("./js/core/state.js");
        return (state.forestGathering?.history?.length || 0) > before && Boolean(document.querySelector("[data-tree-result]"));
    }, { before: resourceBefore.gatherHistory }, { timeout: 20000 });
    await wait(250);
    const resourceAfterGather = await readFrontierResources();
    const gatherMessage = (await page.locator("[data-tree-result]").innerText().catch(() => "")).trim();
    console.log("resource-gather", JSON.stringify({ gatherLabel, after: resourceAfterGather, gatherMessage }));
    assert.ok(resourceAfterGather.gatherHistory > resourceBefore.gatherHistory, "gathering frontier forest goods did not write the forest gathering register");
    assert.ok(resourceAfterGather.gatherTotal > resourceBefore.gatherTotal, "frontier gathering did not add any forest goods");
    assert.ok(resourceAfterGather.forest <= resourceAfterFell.forest, "frontier gathering increased the felled forest stock");
    resourceEvidence = { forest, gatherLabel, fellMessage, gatherMessage, before: resourceBefore, afterFell: resourceAfterFell, afterGather: resourceAfterGather };
    await markAction("fell-and-gather-done");
    await endAction("frontier-resource-harvest");
    await closePanel();
    await page.screenshot({ path: resolve(OUT, "frontier-resource.png"), animations: "disabled" }).catch(() => {});
    await wait(600);
    // Pause through the visible control before saving so the imported realm is
    // compared at the exact saved tick; ongoing production after an unpaused
    // import is real simulation, not loss or duplication.
    if ((await page.locator("#pause-btn").innerText()).trim() === "PAUSE") {
        await click(page.locator("#pause-btn"), "pause before save");
        await wait(300);
    }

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
    const snapshotFrontierState = async () => page.evaluate(async ({ courtKey, houseId, tentId, forestX, forestY }) => {
        const [{ state }, mat] = await Promise.all([import("./js/core/state.js"), import("./js/systems/frontier-materialization.js")]);
        const all = state.entities.filter(entity => !entity.dead);
        const rec = state.regional?.chunks?.[courtKey] || null;
        const tileEntry = Object.entries(state.treeVegetation?.tiles || {}).find(([key]) => {
            const parts = key.split(/[:,]/).map(Number);
            return parts[0] === forestX && parts[1] === forestY;
        });
        return {
            year: state.year, dayOfYear: state.dayOfYear, tick: state.tick,
            resources: { ...(state.resources || {}) },
            court: rec ? {
                forest: Number(rec.forest), timber: Number(rec.resources?.timber), stone: Number(rec.resources?.stone),
                wildlife: { ...(rec.wildlife || {}) }, population: Number(rec.population), prosperity: Number(rec.prosperity),
                appliedYear: Number(rec.lastYear), syncedYear: Number(rec.materialized?.syncedYear),
                materializedBuildings: rec.materialized?.buildings?.length || 0, materializedRoads: rec.materialized?.roads?.length || 0
            } : null,
            roads: Object.keys(state.roads?.tiles || {}).sort(),
            playerBuildings: all.filter(entity => [houseId, tentId].includes(entity.id)).map(entity => ({
                id: entity.id, type: entity.type, x: entity.x, y: entity.y,
                stage: entity.construction ? entity.construction.stage : null,
                delivered: { ...(entity.construction?.delivered || {}) }
            })),
            villagers: all.filter(entity => entity.type === 20).map(entity => ({
                id: entity.id, x: entity.x, y: entity.y, home: entity.home ? { ...entity.home } : null,
                workplace: entity.workplace?.id || null, job: entity.job || null,
                materializedRole: entity.materializedRole || null, materializedChunk: entity.materializedChunk || null,
                civicOrigin: entity.civicOrigin || null
            })),
            treeFelled: tileEntry?.[1]?.felled?.length || 0,
            treeEntryKey: tileEntry?.[0] || null,
            gather: {
                history: state.forestGathering?.history?.length || 0,
                total: Object.values(state.forestGathering?.totalGathered || {}).reduce((sum, value) => sum + (Number(value) || 0), 0),
                stock: JSON.stringify(state.forestGathering?.stock || {})
            },
            matSnap: mat.frontierMaterializationSnapshot()
        };
    }, { courtKey, houseId: house.id, tentId: tent.id, forestX: forest.x, forestY: forest.y });
    preSave = await snapshotFrontierState();
    preSave.resource = await readFrontierResources();
    const beforeReload = await readState({ houseId: house.id });
    console.log("step5-beforeReload", JSON.stringify({ year: beforeReload.year, house: beforeReload.house, tent: beforeReload.entities.find(entity => entity.id === tent.id) || null, courtKey, court: beforeReload.mat.find(record => record.key === courtKey), roads: beforeReload.roads.length, villagers: preSave.villagers.length, treeFelled: preSave.treeFelled, gather: preSave.gather }));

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
    const afterReload = await snapshotFrontierState();
    const afterReloadResource = await readFrontierResources();
    const reloadedTent = state.entities.find(entity => entity.id === tent.id) || null;
    const reloadedHouse = state.entities.find(entity => entity.id === house.id) || null;
    console.log("step5-reload", JSON.stringify({ year: state.year, house: state.house, tent: reloadedTent, roads: state.roads.length, seats: state.seats.length, court: reloadedCourt && { appliedYear: reloadedCourt.appliedYear, forest: reloadedCourt.forest, timber: reloadedCourt.resources?.timber, liveBuildings: reloadedCourt.liveBuildings, liveRoads: reloadedCourt.liveRoads }, courtCount: state.entities.filter(entity => entity.id === courtId).length, villagers: afterReload.villagers.length, treeFelled: afterReload.treeFelled, gather: afterReload.gather, roadCountBefore: preSave.roads.length, roadCountAfter: afterReload.roads.length, resource: afterReloadResource }));
    assert.ok(state.house, "player house lost after reload/import");
    assert.equal(state.house.x, house.x, "player house moved after reload/import");
    assert.equal(state.house.y, house.y, "player house moved after reload/import");
    assert.ok(reloadedHouse && reloadedHouse.construction?.stage === preSave.playerBuildings.find(row => row.id === house.id)?.stage, "player house construction state changed across reload/import");
    assert.ok(reloadedTent, "border tent lost after reload/import");
    assert.equal(reloadedTent.x, tent.x, "border tent moved after reload/import");
    assert.equal(reloadedTent.y, tent.y, "border tent moved after reload/import");
    assert.equal(reloadedTent.construction?.stage, preSave.playerBuildings.find(row => row.id === tent.id)?.stage, "border tent construction stage changed across reload/import");
    assert.deepEqual(afterReload.roads, preSave.roads, "the road network changed across reload/import");
    assert.ok(routePath.every(key => state.roads.includes(key)), "planned cross-chunk road lost after reload/import");
    assert.ok(state.roads.includes(roadTile.x + ":" + roadTile.y), "player road destination lost after reload/import");
    assert.equal(state.entities.filter(entity => entity.id === courtId).length, 1, "materialised court duplicated or lost after reload/import");
    assert.ok(reloadedCourt, "materialised chunk record lost after reload/import");
    assert.equal(reloadedCourt.appliedYear, courtChunk.appliedYear, "materialised record changed year across reload");
    assert.equal(afterReload.court.forest, preSave.court.forest, "regional forest stock changed across reload/import");
    assert.equal(afterReload.court.timber, preSave.court.timber, "regional timber ledger changed across reload/import");
    assert.equal(afterReload.treeFelled, preSave.treeFelled, "frontier felling record lost across reload/import");
    assert.ok(afterReload.treeFelled >= 1, "no frontier felling record survived reload/import");
    assert.equal(afterReload.gather.history, preSave.gather.history, "frontier gathering history changed across reload/import");
    assert.equal(afterReload.gather.total, preSave.gather.total, "frontier gathered goods total changed across reload/import");
    assert.equal(afterReloadResource.felled, preSave.resource.felled, "frontier tree parcel felling state changed across reload/import");
    assert.equal(afterReload.villagers.length, preSave.villagers.length, "villager/unit count changed across reload/import");
    for (const unit of preSave.villagers) {
        assert.equal(state.entities.filter(entity => !entity.dead && entity.id === unit.id).length, 1, "unit lost or duplicated across reload/import: " + unit.id);
    }
    assert.ok(afterReload.resources.wood >= preSave.resources.wood - 1e-6, "wood stock was lost across reload/import");
    assert.ok(afterReload.resources.wood <= preSave.resources.wood + 5, "wood stock jumped unexpectedly across reload/import");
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
        if (probe.state !== "active-simulated" && probe.state !== "loaded" && probe.state !== "partial-simulated" && probe.state !== "loading" && probe.liveBuildings >= courtChunk.buildings.length + 2) evicted = true;
    }
    await wait(900);
    state = await readState({ houseId: house.id });
    const unloadedRec = state.mat.find(record => record.key === courtKey);
    console.log("step6-unloaded", JSON.stringify({ evicted, camera: state.camera, zoom: state.zoom, chunkState: state.chunkStates[courtKey]?.state || null, unloaded: unloadedRec ? { syncedYear: unloadedRec.syncedYear, liveBuildings: unloadedRec.liveBuildings, liveRoads: unloadedRec.liveRoads, livePopulation: unloadedRec.livePopulation } : null, house: state.house, tent: state.entities.find(entity => entity.id === tent.id) || null }));
    assert.ok(evicted, "court chunk did not unload while panning away");
    assert.ok(unloadedRec && unloadedRec.liveBuildings >= courtChunk.buildings.length + 2, "unloaded court chunk did not fold both player buildings into the regional ledger");
    assert.ok(state.entities.find(entity => entity.id === tent.id), "border tent disappeared while its chunk was unloaded");
    const missingOnUnload = preBuildResidentIds.filter(id => state.entities.filter(entity => entity.id === id).length !== 1);
    assert.equal(missingOnUnload.length, 0, "frontier residents lost or duplicated when their chunk unloaded: " + JSON.stringify(missingOnUnload));
    await endAction("unload-pan");
    await page.keyboard.press("3");
    await wait(400);
    const playback = await advanceYearViaPlayback();
    state = await readState({ houseId: house.id });
    const constructionStages = async () => page.evaluate(async ({ ids }) => {
        const { state } = await import("./js/core/state.js");
        return ids.map(id => {
            const entity = state.entities.find(row => row.id === id);
            return entity ? { id, stage: entity.construction?.stage ?? null, completedTick: entity.construction?.completedTick ?? null, reason: entity.construction?.reason || null, delivered: { ...(entity.construction?.delivered || {}) } } : { id, missing: true };
        });
    }, { ids: [house.id, tent.id] });
    let stages = await constructionStages();
    console.log("step6-afterYear-initial", JSON.stringify({ year: state.year, dayOfYear: state.dayOfYear, playback: { before: playback.before, after: playback.after, attempts: playback.attempts }, staged: stages }));
    if (stages.some(row => row.stage !== 3)) {
        // A player can keep playing at 4x until the visible site finishes.
        const paused = await page.evaluate(async () => (await import("./js/core/state.js")).state.isPaused);
        if (paused) await click(page.locator("#pause-btn"), "resume to finish frontier buildings");
        await click(page.locator("#speed-4"), "4x speed to finish frontier buildings");
        for (let i = 0; i < 160; i++) {
            await wait(1500);
            await dismissModals(2);
            const pausedNow = await page.evaluate(async () => (await import("./js/core/state.js")).state.isPaused);
            if (pausedNow) await click(page.locator("#pause-btn"), "resume after paused dialog");
            stages = await constructionStages();
            if (i % 10 === 9) console.log("finish-progress", JSON.stringify({ i: i + 1, stages }));
            if (stages.every(row => row.stage === 3)) break;
        }
        await click(page.locator("#speed-1"), "1x speed after finishing buildings");
    }
    state = await readState({ houseId: house.id });
    const afterYearRec = state.mat.find(record => record.key === courtKey) || null;
    const afterYearFrontier = await snapshotFrontierState();
    console.log("step6-afterYear", JSON.stringify({ year: state.year, dayOfYear: state.dayOfYear, playback: { before: playback.before, after: playback.after, attempts: playback.attempts }, stages, unloaded: afterYearRec ? { appliedYear: afterYearRec.appliedYear, syncedYear: afterYearRec.syncedYear, liveBuildings: afterYearRec.liveBuildings, liveRoads: afterYearRec.liveRoads } : null, house: state.house, tent: state.entities.find(entity => entity.id === tent.id) || null, villagers: afterYearFrontier.villagers.length, court: afterYearFrontier.court }));
    assert.ok(stages.every(row => row.stage === 3), "frontier buildings did not finish through normal construction while the chunk was away: " + JSON.stringify(stages));
    assert.ok(stages.every(row => Number(row.completedTick) > 0), "finished frontier buildings have no completion tick");
    assert.ok(state.house, "player house lost after the year passed away from the chunk");
    assert.ok(state.entities.find(entity => entity.id === tent.id), "border tent lost after the year passed away from the chunk");
    assert.ok(afterYearRec, "materialised regional chunk record lost while away");
    assert.ok(state.year > playback.before.year, "the simulation year did not advance while the chunk was unloaded");
    assert.ok(afterYearFrontier.court && afterYearFrontier.court.forest > 0 && afterYearFrontier.court.timber > 0, "regional resource ledger was lost during the year away");
    assert.ok(afterYearFrontier.court.wildlife && Object.keys(afterYearFrontier.court.wildlife).length > 0, "regional wildlife state was lost during the year away");
    assert.ok(afterYearFrontier.villagers.some(unit => Math.hypot(unit.x - courtChunk.site.x, unit.y - courtChunk.site.y) < 40 || (unit.home && Math.hypot(unit.home.x - courtChunk.site.x, unit.home.y - courtChunk.site.y) < 40)), "no frontier resident survived the year as a visible unit near the court");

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
    const returnedTent = state.entities.find(entity => entity.id === tent.id) || null;
    const afterReturnFrontier = await snapshotFrontierState();
    const afterReturnResource = await readFrontierResources();
    const borderChunkRecord = state.mat.find(record => record.key === "1,6") || null;
    const returnedRoute = await page.evaluate(async ({ start, destination }) => {
        const { state } = await import("./js/core/state.js");
        const keys = new Set(Object.keys(state.roads?.tiles || {}));
        const startKey = start.x + ":" + start.y, goal = destination.x + ":" + destination.y;
        if (!keys.has(startKey) || !keys.has(goal)) return null;
        const queue = [startKey], prev = new Map([[startKey, null]]);
        while (queue.length) {
            const key = queue.shift();
            if (key === goal) break;
            const [x, y] = key.split(":").map(Number);
            for (let oy = -1; oy <= 1; oy++) for (let ox = -1; ox <= 1; ox++) {
                if (!ox && !oy) continue;
                const next = (x + ox) + ":" + (y + oy);
                if (!keys.has(next) || prev.has(next)) continue;
                prev.set(next, key);
                queue.push(next);
            }
        }
        if (!prev.has(goal)) return null;
        const path = [];
        for (let cursor = goal; cursor; cursor = prev.get(cursor)) path.push(cursor);
        return path.reverse();
    }, { start: roadStart, destination: roadTile });
    const frontierResidents = afterYearFrontier.villagers.filter(unit => (unit.home && Math.hypot(unit.home.x - courtChunk.site.x, unit.home.y - courtChunk.site.y) < 40) || Math.hypot(unit.x - courtChunk.site.x, unit.y - courtChunk.site.y) < 40);
    console.log("step7-returned", JSON.stringify({ year: state.year, house: state.house, tent: returnedTent, returned: returnedRec ? { appliedYear: returnedRec.appliedYear, syncedYear: returnedRec.syncedYear, liveBuildings: returnedRec.liveBuildings, buildings: returnedRec.buildings.length, roads: returnedRec.roads.length } : null, courtCount: state.entities.filter(entity => entity.id === courtId).length, borderChunk: borderChunkRecord ? { appliedYear: borderChunkRecord.appliedYear, syncedYear: borderChunkRecord.syncedYear, liveBuildings: borderChunkRecord.liveBuildings, liveRoads: borderChunkRecord.liveRoads } : null, returnedRouteLength: returnedRoute?.length || 0, frontierResidents: frontierResidents.map(unit => ({ id: unit.id, x: unit.x, y: unit.y, job: unit.job, workplace: unit.workplace })), resource: afterReturnResource, court: afterReturnFrontier.court, matSnap: state.matSnap }));
    assert.ok(state.house, "player house lost after unload/year/return");
    assert.equal(state.house.construction?.stage, 3, "player house is not finished after unload/year/return");
    assert.ok(returnedTent, "border tent lost after unload/year/return");
    assert.equal(returnedTent.x, tent.x, "border tent moved after unload/year/return");
    assert.equal(returnedTent.y, tent.y, "border tent moved after unload/year/return");
    assert.equal(returnedTent.construction?.stage, 3, "border tent is not finished after unload/year/return");
    const returnedFootprint = await page.evaluate(async id => {
        const [{ state }, { BUILDING_SIZE }] = await Promise.all([import("./js/core/state.js"), import("./js/core/config.js")]);
        const entity = state.entities.find(row => row.id === id);
        const base = BUILDING_SIZE[entity.type] || { w: 1, h: 1 };
        const halfW = base.w * (Number(entity.footprintScale) || 1) / 2;
        const xs = [];
        for (let x = Math.floor(entity.x + 0.5 - halfW); x < Math.ceil(entity.x + 0.5 + halfW); x++) xs.push(x);
        return { chunks: [...new Set(xs.map(x => Math.floor(x / 32) + "," + Math.floor(entity.y / 32)))] };
    }, tent.id);
    assert.ok(returnedFootprint.chunks.includes("0,6") && returnedFootprint.chunks.includes("1,6"), "returned border tent no longer spans chunks 0,6 and 1,6");
    assert.equal(state.entities.filter(entity => entity.id === courtId).length, 1, "court duplicated or lost on return");
    assert.ok(routePath.every(key => state.roads.includes(key)), "planned cross-chunk road tiles lost after unload/year/return");
    assert.ok(returnedRoute && returnedRoute.length > 2, "planned cross-chunk road is no longer connected after unload/year/return");
    const returnedRouteXs = (returnedRoute || []).map(key => Number(key.split(":")[0]));
    assert.ok(returnedRouteXs.some(x => x < 32) && returnedRouteXs.some(x => x >= 32), "returned road no longer crosses the x=32 chunk border");
    assert.ok(returnedRec && returnedRec.appliedYear >= state.year, "returned chunk did not apply the new year: " + (returnedRec?.appliedYear ?? "none"));
    assert.ok(returnedRec.liveBuildings >= courtChunk.buildings.length + 2, "returned regional ledger does not count both finished player buildings");
    assert.ok(returnedRec.buildings.length >= courtChunk.buildings.length, "returned chunk lost its materialised building rows");
    assert.ok(returnedRec.roads.length >= courtChunk.roads.length, "returned chunk lost its materialised road rows");
    assert.ok(afterReturnFrontier.court && afterReturnFrontier.court.forest > 0 && afterReturnFrontier.court.timber > 0, "regional forest ledger lost after return");
    assert.ok(afterReturnFrontier.court.wildlife && Object.keys(afterReturnFrontier.court.wildlife).length > 0, "regional wildlife lost after return");
    assert.ok(Object.values(afterReturnFrontier.court.wildlife).every(value => Number.isFinite(Number(value)) && Number(value) >= 0), "regional wildlife has invalid negative or missing counts");
    assert.ok(afterReturnFrontier.court.population > 0 && afterReturnFrontier.court.prosperity > 0, "regional population/prosperity lost after return");
    assert.ok(afterReturnFrontier.treeFelled === preSave.treeFelled && afterReturnFrontier.treeFelled >= 1, "frontier felling record lost after unload/year/return");
    assert.ok(afterReturnResource.felled >= 1, "frontier tree parcel lost its stump record after unload/year/return");
    assert.ok(afterReturnResource.gatherHistory >= 1 && afterReturnResource.gatherTotal >= resourceEvidence.afterGather.gatherTotal - 1e-6, "frontier gathering ledger lost after unload/year/return");
    assert.ok(afterReturnResource.forest > 0 && afterReturnResource.timber > 0, "regional resource stock lost after unload/year/return");
    assert.ok(frontierResidents.length > 0, "no frontier resident unit is present after return");
    for (const resident of frontierResidents) {
        assert.equal(state.entities.filter(entity => !entity.dead && entity.id === resident.id).length, 1, "frontier resident unit lost or duplicated after return: " + resident.id);
    }
    for (const id of preBuildResidentIds) {
        assert.ok(afterReturnFrontier.villagers.filter(unit => unit.id === id).length <= 1, "pre-existing frontier resident duplicated across the full loop: " + id);
    }
    const returnedCourtResidents = afterReturnFrontier.villagers.filter(unit => unit.materializedRole === "resident" && unit.materializedChunk === courtKey);
    assert.ok(returnedCourtResidents.every(unit => String(unit.id).includes("-resident-")), "frontier resident lacks its deterministic identity");
    assert.ok(returnedCourtResidents.length > 0 && returnedCourtResidents.length <= Math.min(2, afterReturnFrontier.court.population), "live court resident roster disagrees with the returned regional population");
    assert.equal(new Set(returnedCourtResidents.map(unit => unit.id)).size, returnedCourtResidents.length, "duplicate court resident ids after return");
    const livingIds = state.entities.filter(entity => !entity.dead).map(entity => entity.id);
    assert.equal(new Set(livingIds).size, livingIds.length, "duplicate live entities after return");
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
            house: { id: house.id, x: house.x, y: house.y, stage: stages.find(row => row.id === house.id)?.stage ?? null },
            tent: { id: tent.id, x: tent.x, y: tent.y, type: tent.type, footprintChunks: returnedFootprint.chunks, stage: stages.find(row => row.id === tent.id)?.stage ?? null },
            road: {
                start: roadStart, destination: roadTile,
                path: routePath, pathLength: routePath.length,
                newTiles: newRoadTiles, crossesBorder: true
            },
            resource: resourceEvidence,
            reload: {
                before: { year: preSave.year, court: preSave.court, roads: preSave.roads.length, villagers: preSave.villagers.length, treeFelled: preSave.treeFelled, gather: preSave.gather },
                after: { year: afterReload.year, court: afterReload.court, roads: afterReload.roads.length, villagers: afterReload.villagers.length, treeFelled: afterReload.treeFelled, gather: afterReload.gather }
            },
            unload: {
                evicted, year: state.year,
                regionalAppliedYear: returnedRec?.appliedYear ?? null,
                liveBuildings: returnedRec?.liveBuildings ?? null,
                wildlife: afterReturnFrontier.court?.wildlife || null,
                population: afterReturnFrontier.court?.population ?? null,
                frontierResidents: frontierResidents.map(unit => ({ id: unit.id, x: unit.x, y: unit.y, job: unit.job }))
            },
            residents: {
                preBuild: preBuildResidentIds,
                preBuildVillagers: preBuildVillagerIds,
                afterHouse: afterHouseCohort.villagers.map(row => row.id).sort(),
                afterReturn: afterReturnFrontier.villagers.filter(unit => unit.materializedRole === "resident").map(unit => ({ id: unit.id, chunk: unit.materializedChunk, x: unit.x, y: unit.y, job: unit.job, workplace: unit.workplace }))
            },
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
    await writeFile(resolve(OUT, "frontier-prompt6-loop.json"), JSON.stringify(summary, null, 2) + "\n");
    console.log("PASS frontier-prompt6-loop", JSON.stringify({ out: OUT, actions: actions.map(action => ({ name: action.name, p95Ms: action.p95Ms, longTasks: action.longTasks })), errors: errors.length, consoleErrors: consoleErrors.length }));
} catch (error) {
    console.error("FAIL", error.stack || error.message, "errors", JSON.stringify({ errors, consoleErrors }));
    await writeFile(resolve(OUT, "frontier-prompt6-loop-failure.json"), JSON.stringify({ host: hostOrigin, commit: COMMIT, error: String(error.stack || error.message), actions, errors, consoleErrors }, null, 2) + "\n").catch(() => {});
    process.exitCode = 1;
} finally {
    await browser.close().catch(() => {});
    if (server) server.close();
}
