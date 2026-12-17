// Player-perspective phone pan fluidity proof.
//
// Runs against a deployed origin (never localhost): 600x900 CSS, DPR 2, 4x CPU
// throttle, software canvas, shipped low-end settings (render scale 70%). The
// player starts a realm, zooms out with the visible keyboard preset, then pans
// across chunk borders with real map keys. The proof records presented-frame
// timing, long tasks, pan distance, whether the sharp ground layer stayed
// visible while moving, and whether the separated low-end pan shortcuts were
// active at the same time (isLowEndPan true while isWeakPan false).
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { chromium } from "playwright";
import { browserLaunchOptions, checkBrowser, printBrowserHelp } from "./browser-preflight.mjs";

const ROOT = resolve(process.cwd());
const LIVE_BASE = String(process.env.PHONE_PAN_BASE_URL || "https://kings-and-cards.pages.dev").replace(/\/+$/, "");
const EXPECTED_COMMIT = String(process.env.PHONE_PAN_EXPECT_COMMIT || "").trim().toLowerCase();
const EXPECTED_VERSION = String(process.env.PHONE_PAN_EXPECT_VERSION || "").trim();
const OUT = resolve(ROOT, process.env.PHONE_PAN_OUT || "artifacts/phone-pan-fluidity/proof");
const SEED = Number(process.env.PHONE_PAN_SEED || 204);
const LEGACY_ALLOWED = process.env.PHONE_PAN_ALLOW_LEGACY === "1";
const ALLOW_LOCAL = process.env.PHONE_PAN_ALLOW_LOCAL === "1";
const DIAG = process.env.PHONE_PAN_DIAG === "1";
const VIEWPORT = { width: 600, height: 900 };
const DPR = 2;
const CPU_RATE = 4;
const BUDGET_P95_MS = 55;
const BUDGET_LONG_TASKS = 50;
const PAN_LEGS = [
    { name: "east-forest-meadow", key: "d", count: 10 },
    { name: "south-lake-beach", key: "s", count: 7 },
    { name: "east-river-plains", key: "d", count: 8 },
    { name: "north-rock-taiga", key: "w", count: 7 },
];

if (!ALLOW_LOCAL) {
    const hostname = new URL(LIVE_BASE).hostname.toLowerCase();
    assert.ok(hostname !== "localhost" && hostname !== "127.0.0.1" && hostname !== "::1"
        && !hostname.endsWith(".localhost"), "phone pan proof must use a deployed, non-local origin");
}
async function fetchVersion(tag) {
    if (ALLOW_LOCAL) {
        const pkg = JSON.parse(await readFile(resolve(ROOT, "package.json"), "utf8"));
        const commit = execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim();
        return { version: pkg.version, commit, branch: "local-dev", source: "local-dev", tag };
    }
    const response = await fetch(`${LIVE_BASE}/version.json?phonePan=${tag}-${Date.now()}`, { cache: "no-store" });
    if (!response.ok) throw new Error(`live /version.json returned HTTP ${response.status}`);
    return response.json();
}
const servedInfo = await fetchVersion("start");
assert.match(String(servedInfo?.commit || ""), /^[0-9a-f]{40}$/i, "live /version.json must return a full commit");
assert.match(String(servedInfo?.version || ""), /^\d+\.\d+\.\d+$/, "live /version.json must return a semver version");
if (EXPECTED_COMMIT) assert.equal(String(servedInfo.commit).toLowerCase(), EXPECTED_COMMIT,
    `live host serves ${servedInfo.commit}, expected ${EXPECTED_COMMIT}`);
if (EXPECTED_VERSION) assert.equal(String(servedInfo.version), EXPECTED_VERSION,
    `live host serves ${servedInfo.version}, expected ${EXPECTED_VERSION}`);
const APP_COMMIT = String(servedInfo.commit).toLowerCase();
const VERSION = String(servedInfo.version);

const probe = await checkBrowser();
if (!probe.ok) {
    printBrowserHelp(probe.error);
    process.exit(1);
}
await mkdir(OUT, { recursive: true });
const launch = browserLaunchOptions();
const browser = await chromium.launch({
    ...launch,
    args: [
        ...launch.args,
        "--disable-background-timer-throttling",
        "--disable-renderer-backgrounding",
        "--disable-backgrounding-occluded-windows",
        "--disable-gpu",
        "--disable-accelerated-2d-canvas",
        "--disable-gpu-compositing",
    ],
});
const page = await browser.newPage({ viewport: VIEWPORT, deviceScaleFactor: DPR, reducedMotion: "reduce" });
const pageErrors = [];
const consoleErrors = [];
page.on("pageerror", error => pageErrors.push(error.message));
page.on("console", message => { if (message.type() === "error") consoleErrors.push(message.text()); });
const cdp = await page.context().newCDPSession(page);
await cdp.send("Emulation.setCPUThrottlingRate", { rate: CPU_RATE });
const t0 = Date.now();
const say = (...args) => console.log(`[${((Date.now() - t0) / 1000).toFixed(1)}s]`, ...args);

const record = {
    proof: "phone-pan-fluidity",
    generatedAt: new Date().toISOString(),
    appCommit: APP_COMMIT,
    version: VERSION,
    host: LIVE_BASE,
    commitSource: "/version.json",
    expectedCommit: EXPECTED_COMMIT || null,
    expectedVersion: EXPECTED_VERSION || null,
    served: servedInfo,
    servedAfter: null,
    legacyAllowance: LEGACY_ALLOWED,
    viewport: VIEWPORT,
    dpr: DPR,
    cpuThrottle: CPU_RATE,
    softwareCanvas: true,
    settings: { renderScale: 0.7 },
    budget: { p95Ms: BUDGET_P95_MS, longTasks: BUDGET_LONG_TASKS },
    seed: SEED,
    legs: [],
    performance: null,
    screenshots: [],
    checks: [],
};

async function closeEvents() {
    let closed = 0;
    for (let round = 0; round < 10; round++) {
        let clicked = false;
        for (const selector of ["#event-notification-close", "#realm-event-dismiss", "#big-message-close"]) {
            const control = page.locator(selector + ":visible").first();
            if (await control.isVisible().catch(() => false)) {
                await control.click({ timeout: 2500 }).catch(() => {});
                closed += 1;
                clicked = true;
                await page.waitForTimeout(180);
            }
        }
        if (clicked) {
            await page.waitForTimeout(300);
            continue;
        }
        if (closed > 0) {
            await page.waitForTimeout(1500);
            const anyVisible = await page.evaluate(() => ["#event-notification-close", "#realm-event-dismiss", "#big-message-close"]
                .some(selector => {
                    const el = document.querySelector(selector);
                    return el && el.getClientRects().length > 0 && getComputedStyle(el).visibility !== "hidden";
                })).catch(() => false);
            if (anyVisible) continue;
        }
        break;
    }
    await page.mouse.move(VIEWPORT.width / 2, VIEWPORT.height / 2).catch(() => {});
}

async function focusMap() {
    const canvas = page.locator("#canvas");
    const box = await canvas.boundingBox().catch(() => null);
    if (box) await page.mouse.click(box.x + box.width * 0.5, box.y + box.height * 0.34).catch(() => {});
    await page.waitForTimeout(140);
}

async function readState() {
    return page.evaluate(async () => {
        const { state } = await import("./js/core/state.js");
        const cellPx = 48 * (Number(state.zoom) || 1);
        const cx = (Number(state.camera?.x) + Number(state.canvas?.width || 0) / 2) / cellPx;
        const cy = (Number(state.camera?.y) + Number(state.canvas?.height || 0) / 2) / cellPx;
        const el = state.terrainCanvasEl;
        return {
            camera: { x: Number(state.camera.x), y: Number(state.camera.y) },
            center: { x: cx, y: cy },
            zoom: Number(state.zoom),
            zoomTarget: Number(state.zoomTarget),
            renderScale: Number(state.renderScale),
            paused: state.isPaused === true,
            mapPanning: state.mapPanning === true,
            sharpLayerVisible: Boolean(el && el.isConnected && el.style.visibility !== "hidden" && el.style.opacity !== "0"),
            simulated: Number(state.lastSimulationMs) || 0,
            settings: { renderScale: state.settings?.renderScale, frameLimit: state.settings?.frameLimit, forestPerformance: state.settings?.forestPerformance },
            explored: Number(state.frontier?.exploredCount) || 0,
        };
    });
}

async function waitDetailSettled() {
    const start = Date.now();
    while (Date.now() - start < 90000) {
        const settled = await page.evaluate(async () => {
            const { isTerrainDetailSettled } = await import("./js/presentation/rendering/terrain.js");
            return isTerrainDetailSettled();
        }).catch(() => false);
        if (settled) return true;
        await page.waitForTimeout(300);
    }
    return false;
}

async function waitZoomPreset() {
    const start = Date.now();
    while (Date.now() - start < 12000) {
        const s = await readState();
        if (s.zoom <= 0.18 * s.renderScale + 0.003 && Math.abs(s.zoom - s.zoomTarget) < 0.002) return s;
        await page.waitForTimeout(100);
    }
    return readState();
}

async function waitMapIdle(timeout = 8000) {
    const start = Date.now();
    while (Date.now() - start < timeout) {
        if (!(await readState()).mapPanning) return;
        await page.waitForTimeout(100);
    }
}

async function frontierStats() {
    return page.evaluate(async () => {
        const { frontierVisibleBakeStats, frontierChunkStats } = await import("./js/world/chunk-store.js");
        return { visible: frontierVisibleBakeStats(), all: frontierChunkStats() };
    });
}

async function waitChunksSettled(label, timeout = 30000) {
    const start = Date.now();
    let stable = 0;
    let last = null;
    while (Date.now() - start < timeout) {
        last = await frontierStats();
        const v = last.visible;
        const settled = v.visible === v.total && v.pending === 0 && v.fogPending === 0;
        stable = settled ? stable + 1 : 0;
        if (stable >= 2) return { ...last, settleMs: Date.now() - start, settled: true };
        await page.waitForTimeout(180);
    }
    throw new Error(`visible frontier chunks did not settle at ${label}: ${JSON.stringify(last)}`);
}

async function probeStart() {
    await page.evaluate(async diag => {
        const { state } = await import("./js/core/state.js");
        if (diag) {
            state.performanceProbe = { breakdown: true, slow: [], max: {} };
            window.__phonePanConsole = [];
            console.log = (...args) => { window.__phonePanConsole.push(args.map(String).join(" ")); };
        }
        const weakPan = await import("./js/presentation/weak-pan.js");
        const p = {
            active: true, phase: "idle", prevPhase: "idle", last: 0,
            frames: [], longs: [], panWindows: [], settleWindows: [],
            phaseStart: performance.now(),
        };
        window.__phonePanProbe = p;
        try {
            new PerformanceObserver(list => {
                for (const entry of list.getEntries()) p.longs.push({ start: entry.startTime, duration: entry.duration, phase: p.phase });
            }).observe({ type: "longtask", buffered: false });
        } catch {}
        const tick = now => {
            if (!p.active) return;
            if (p.phase === "pan" && p.prevPhase === "pan" && p.last
                && (state.mapPanning === true || p.lastPanning === true)) {
                const el = state.terrainCanvasEl;
                const isWeak = typeof weakPan.isWeakPan === "function" ? weakPan.isWeakPan() : false;
                // Before the decoupling release the deployed module has no
                // isLowEndPan export; its low-end pan switch was isWeakPan.
                const isLow = typeof weakPan.isLowEndPan === "function" ? weakPan.isLowEndPan() : isWeak;
                p.frames.push({
                    dt: now - p.last,
                    draw: Number(state.lastWorldDrawMs) || 0,
                    simulation: Number(state.lastSimulationMs) || 0,
                    panning: state.mapPanning === true,
                    renderScale: Number(state.renderScale) || 1,
                    weakPan: Boolean(isWeak),
                    lowEndPan: Boolean(isLow),
                    sharpLayerVisible: Boolean(el && el.isConnected && el.style.visibility !== "hidden" && el.style.opacity !== "0"),
                    camX: Number(state.camera.x) || 0,
                    camY: Number(state.camera.y) || 0,
                    phases: state.lastWorldDrawPhases ? { ...state.lastWorldDrawPhases } : null,
                    terrainPhases: state.lastTerrainPhases ? { ...state.lastTerrainPhases } : null,
                    gapPhases: state.lastGapPhases ? { ...state.lastGapPhases } : null,
                });
            }
            p.prevPhase = p.phase;
            p.lastPanning = state.mapPanning === true;
            p.last = now;
            requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
    }, DIAG);
}

async function setPhase(phase) {
    await page.evaluate(next => {
        const p = window.__phonePanProbe;
        if (!p) return;
        const now = performance.now();
        if (p.phase === "pan") p.panWindows.push([p.phaseStart, now]);
        if (p.phase === "settle") p.settleWindows.push([p.phaseStart, now]);
        p.phase = next;
        p.prevPhase = next === "pan" ? "idle" : next;
        p.last = 0;
        p.phaseStart = now;
    }, phase);
}

async function finishProbe() {
    return page.evaluate(async () => {
        const p = window.__phonePanProbe;
        if (!p) return null;
        const { state } = await import("./js/core/state.js");
        const { frontierVisibleBakeStats, frontierChunkStats } = await import("./js/world/chunk-store.js");
        const now = performance.now();
        if (p.phase === "pan") p.panWindows.push([p.phaseStart, now]);
        if (p.phase === "settle") p.settleWindows.push([p.phaseStart, now]);
        p.active = false;
        const frames = p.frames;
        const sorted = frames.map(f => f.dt).sort((a, b) => a - b);
        const pct = ratio => sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * ratio))] : null;
        const draws = frames.map(f => f.draw).sort((a, b) => a - b);
        const lpct = ratio => draws.length ? draws[Math.min(draws.length - 1, Math.floor(draws.length * ratio))] : null;
        const panLongs = p.longs.filter(entry => p.panWindows.some(([s, e]) => entry.start >= s && entry.start <= e));
        const activeWindows = [...p.panWindows, ...p.settleWindows];
        const explorationLongs = p.longs.filter(entry => activeWindows.some(([s, e]) => entry.start >= s && entry.start <= e));
        const panning = frames.filter(f => f.panning);
        const sharpWhileMoving = panning.filter(f => f.sharpLayerVisible);
        const weakPanFrames = panning.filter(f => f.weakPan);
        const lowEndPanFrames = panning.filter(f => f.lowEndPan);
        const decoupledPanFrames = panning.filter(f => f.lowEndPan && !f.weakPan);
        const fullDecoupled = panning.filter(f => f.lowEndPan && !f.weakPan && f.sharpLayerVisible);
        const simulationPausedWhileMoving = panning.filter(f => f.simulation === 0);
        return {
            frames: frames.length,
            panningFrames: panning.length,
            frameP50: pct(0.5), frameP95: pct(0.95), frameMax: sorted.at(-1) ?? null,
            drawP95: lpct(0.95), drawMax: draws.at(-1) ?? null,
            panRenderedMs: p.panWindows.reduce((sum, [s, e]) => sum + (e - s), 0),
            panLongTasks: panLongs.length,
            panLongTaskDetails: panLongs.map(entry => ({ start: Math.round(entry.start), duration: Math.round(entry.duration), phase: entry.phase })),
            explorationLongTasks: explorationLongs.length,
            explorationLongTaskDetails: explorationLongs.map(entry => ({ start: Math.round(entry.start), duration: Math.round(entry.duration), phase: entry.phase })),
            settleMeasuredMs: p.settleWindows.reduce((sum, [s, e]) => sum + (e - s), 0),
            allLongTasks: p.longs.map(entry => ({ start: Math.round(entry.start), duration: Math.round(entry.duration), phase: entry.phase })),
            slowFrames: frames.filter(f => f.dt > 45).slice(0, 12),
            frameHistogram: frames.reduce((bins, f) => {
                const key = f.dt <= 20 ? "le20" : f.dt <= 35 ? "le35" : f.dt <= 51 ? "le51" : f.dt <= 56 ? "le56" : f.dt <= 68 ? "le68" : f.dt <= 85 ? "le85" : f.dt <= 105 ? "le105" : "gt105";
                bins[key] = (bins[key] || 0) + 1;
                return bins;
            }, {}),
            framesOver45: frames.filter(f => f.dt > 45).length,
            framesOver55: frames.filter(f => f.dt > 55).length,
            layers: {
                sharpLayerVisiblePanningFrames: sharpWhileMoving.length,
                weakPanFrames: weakPanFrames.length,
                lowEndPanFrames: lowEndPanFrames.length,
                decoupledPanFrames: decoupledPanFrames.length,
                fullyDecoupledPanningFrames: fullDecoupled.length,
                simulationPausedPanningFrames: simulationPausedWhileMoving.length,
                movingRenderScaleMin: panning.length ? Math.min(...panning.map(f => f.renderScale)) : null,
                movingRenderScaleMax: panning.length ? Math.max(...panning.map(f => f.renderScale)) : null,
            },
            slowPhaseBreakdowns: Array.isArray(state.performanceProbe?.slow) ? state.performanceProbe.slow.slice(0, 16) : [],
            phaseMax: state.performanceProbe?.max || null,
            consoleLogs: Array.isArray(window.__phonePanConsole) ? window.__phonePanConsole.slice(0, 40) : [],
            visibleBakeStats: frontierVisibleBakeStats(),
            frontierStats: frontierChunkStats(),
            observed: {
                explored: Number(state.frontier?.exploredCount) || 0,
                camera: { x: state.camera.x, y: state.camera.y },
                zoom: state.zoom,
                renderScale: state.renderScale,
            },
        };
    });
}

async function pressKeys(key, count, stepMs = 55) {
    for (let i = 0; i < count; i++) {
        await page.keyboard.press(key);
        await page.waitForTimeout(stepMs);
    }
}

const initial = await (async () => {
    await page.goto(LIVE_BASE + "/?phone-pan-proof=1", { waitUntil: "domcontentloaded", timeout: 90000 });
    await page.locator("#start-screen").waitFor({ state: "visible", timeout: 60000 });
    await page.locator("#start-settings-btn").click();
    await page.locator("#settings-modal").waitFor({ state: "visible", timeout: 5000 });
    await page.locator("#settings-render-scale").selectOption("70");
    await page.locator("#settings-close").click();
    await page.locator("#settings-modal").waitFor({ state: "hidden", timeout: 5000 });
    await page.mouse.move(VIEWPORT.width / 2, VIEWPORT.height / 2);
    await page.locator("#world-seed-input").fill(String(SEED));
    await page.locator("#player-name-input").fill("Phone Panner");
    await page.locator("#start-new-game-btn").click({ noWaitAfter: true, timeout: 120000 });
    await page.locator("#start-screen").waitFor({ state: "hidden", timeout: 120000 });
    const start = Date.now();
    while (Date.now() - start < 90000) {
        const started = await page.evaluate(async () => {
            const { state } = await import("./js/core/state.js");
            return state.hasStarted === true;
        }).catch(() => false);
        if (started) break;
        await page.waitForTimeout(250);
    }
    await page.waitForTimeout(900);
    await closeEvents();
    await page.keyboard.press("1");
    const zoomed = await waitZoomPreset();
    const detailSettled = await waitDetailSettled();
    await closeEvents();
    await focusMap();
    // Wait for the opening camera move to come to rest so the measured pan
    // starts from the same still view a player sees before touching the map.
    let previous = await readState();
    await page.waitForTimeout(500);
    for (let stable = 0, start = Date.now(); Date.now() - start < 8000;) {
        await page.waitForTimeout(220);
        const current = await readState();
        if (!current.mapPanning
            && Math.hypot(current.center.x - previous.center.x, current.center.y - previous.center.y) < 0.01
            && Math.abs(current.zoom - previous.zoom) < 0.0001) {
            stable += 1;
            if (stable >= 2) break;
        } else {
            stable = 0;
        }
        previous = current;
    }
    await page.waitForTimeout(200);
    return { zoomed, detailSettled, state: await readState() };
})();
record.settings = initial.state.settings;
record.initial = { center: initial.state.center, camera: initial.state.camera, zoom: initial.state.zoom, renderScale: initial.state.renderScale, detailSettled: initial.detailSettled };
say("ready", JSON.stringify(record.initial));

await probeStart();
for (const leg of PAN_LEGS) {
    await closeEvents();
    await setPhase("pan");
    const before = await readState();
    await pressKeys(leg.key, leg.count, 55);
    await waitMapIdle();
    await setPhase("settle");
    const settled = await waitChunksSettled(leg.name);
    await setPhase("stop");
    await page.waitForTimeout(180);
    await closeEvents();
    const after = await readState();
    const entry = {
        name: leg.name, key: leg.key, presses: leg.count,
        before: { center: before.center, camera: before.camera },
        after: { center: after.center, camera: after.camera },
        movedTiles: Math.hypot(after.center.x - before.center.x, after.center.y - before.center.y),
        totalMovedTiles: Math.hypot(after.center.x - initial.state.center.x, after.center.y - initial.state.center.y),
        sharpLayerVisibleAfter: after.sharpLayerVisible,
        settleMs: settled.settleMs,
        visible: settled.visible,
        all: settled.all,
    };
    record.legs.push(entry);
    say("leg", leg.name, JSON.stringify({ movedTiles: Number(entry.movedTiles.toFixed(1)), settleMs: entry.settleMs, sharpAfter: entry.sharpLayerVisibleAfter }));
}
const performance = await finishProbe();
record.performance = performance;
await closeEvents();
await page.evaluate(() => window.scrollTo(0, 0)).catch(() => {});
await page.screenshot({ path: resolve(OUT, "phone-pan-settled.png") });
record.screenshots.push("phone-pan-settled.png");
record.servedAfter = await fetchVersion("end");
record.pageErrors = pageErrors;
record.consoleErrors = consoleErrors;

const checks = [];
function check(ok, message) {
    checks.push({ ok: Boolean(ok), message });
    if (!ok) console.error("PHONE_PAN_CHECK_FAILED", message);
}
const moved = Math.max(0, ...record.legs.map(leg => leg.totalMovedTiles));
const layers = performance?.layers || {};
check(performance && performance.frames >= 30, `pan must collect enough rendered frames, got ${performance?.frames}`);
check(performance && performance.panningFrames >= 20, `pan must collect enough moving frames, got ${performance?.panningFrames}`);
check(moved >= 25, `phone pan must move across the map, moved ${moved.toFixed(1)} tiles`);
check(record.legs.length >= 4 && record.legs.every(leg => leg.visible?.pending === 0), "every pan leg must settle visible chunks");
check(performance && performance.frameP95 !== null && performance.frameP95 <= BUDGET_P95_MS,
    `phone pan frame p95 ${performance?.frameP95} exceeds ${BUDGET_P95_MS} ms`);
check(performance && performance.panLongTasks <= BUDGET_LONG_TASKS,
    `phone pan recorded ${performance?.panLongTasks} pan long tasks, above ${BUDGET_LONG_TASKS}`);
check(performance && performance.explorationLongTasks <= BUDGET_LONG_TASKS,
    `phone pan recorded ${performance?.explorationLongTasks} exploration long tasks, above ${BUDGET_LONG_TASKS}`);
if (!LEGACY_ALLOWED) {
    check((layers.decoupledPanFrames || 0) > 0,
        `decoupled low-end pan shortcut must be active while the sharp layer stays visible, got ${layers.decoupledPanFrames}`);
    check((layers.sharpLayerVisiblePanningFrames || 0) >= Math.max(1, Math.ceil((performance?.panningFrames || 0) * 0.8)),
        `sharp ground layer must stay visible while moving, visible ${layers.sharpLayerVisiblePanningFrames}/${performance?.panningFrames}`);
    check((layers.fullyDecoupledPanningFrames || 0) > 0,
        `moving frames must combine sharp layer + low-end thrift, got ${layers.fullyDecoupledPanningFrames}`);
    check((layers.simulationPausedPanningFrames || 0) >= Math.max(1, Math.ceil((performance?.panningFrames || 0) * 0.8)),
        `low-end pan must hold simulation while moving, paused ${layers.simulationPausedPanningFrames}/${performance?.panningFrames}`);
}
check(record.served?.commit === APP_COMMIT && record.served?.version === VERSION, "proof start did not match /version.json");
check(record.servedAfter?.commit === APP_COMMIT && record.servedAfter?.version === VERSION,
    `live host changed during proof: start ${APP_COMMIT}/${VERSION}, end ${record.servedAfter?.commit}/${record.servedAfter?.version}`);
check(pageErrors.length === 0, "page errors: " + JSON.stringify(pageErrors));
check(consoleErrors.length === 0, "console errors: " + JSON.stringify(consoleErrors));
const failed = checks.filter(entry => !entry.ok);
record.checks = checks;
record.ok = failed.length === 0;
record.verdict = record.ok ? "pass" : "fail";
record.failures = failed.map(entry => entry.message);
record.completedAt = new Date().toISOString();
await writeFile(resolve(OUT, "proof.json"), JSON.stringify(record, null, 2));
say("verdict", JSON.stringify({
    ok: record.ok, frames: performance?.frames, panningFrames: performance?.panningFrames,
    p50: performance?.frameP50, p95: performance?.frameP95, max: performance?.frameMax,
    drawP95: performance?.drawP95, panLongTasks: performance?.panLongTasks,
    explorationLongTasks: performance?.explorationLongTasks, movedTiles: Number(moved.toFixed(1)),
    layers, failures: record.failures,
}));
await browser.close().catch(() => {});
if (!record.ok) process.exitCode = 1;
