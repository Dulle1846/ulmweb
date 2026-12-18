// Player-perspective proof for Prompt 4: dynamic chunk streaming, lifecycle,
// smart unloading, unlimited camera travel, minimap overview and rendering
// without visible loading gaps on the shipped low-end phone profile.
//
// Real controls only: visible keyboard pan/zoom presets, wheel zoom, the
// minimap canvas, REGION/LOCAL toggle, minimap home button and the Home key.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createServer } from "node:http";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { extname, resolve, sep } from "node:path";
import { chromium } from "playwright";
import { browserLaunchOptions, checkBrowser, printBrowserHelp } from "./browser-preflight.mjs";

const ROOT = resolve(process.cwd());
const LIVE_BASE = String(process.env.P4_BASE_URL || "").replace(/\/+$/, "");
const EXPECTED_COMMIT = String(process.env.P4_EXPECT_COMMIT || "").trim().toLowerCase();
const EXPECTED_VERSION = String(process.env.P4_EXPECT_VERSION || "").trim();
const OUT = resolve(ROOT, process.env.P4_OUT || "artifacts/p4-chunk-streaming/proof");
const SEED = Number(process.env.P4_SEED || 204);
const VIEWPORT = { width: 600, height: 900 };
const DPR = 2;
const CPU_RATE = 4;
const BUDGET_P95_MS = 55;
const BUDGET_LONG_TASKS = 50;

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
        "live P4 proof must not use a local origin");
}
const servedInfo = LIVE_BASE
    ? await fetch(`${baseUrl}/version.json?p4=${Date.now()}`, { cache: "no-store" }).then(async response => {
        if (!response.ok) throw new Error(`live /version.json returned HTTP ${response.status}`);
        return response.json();
    })
    : null;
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
const launch = browserLaunchOptions();
const browser = await chromium.launch({
    ...launch,
    args: [...launch.args, "--disable-background-timer-throttling", "--disable-renderer-backgrounding",
        "--disable-backgrounding-occluded-windows", "--disable-gpu", "--disable-accelerated-2d-canvas", "--disable-gpu-compositing"],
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
    proof: "p4-chunk-streaming",
    generatedAt: new Date().toISOString(),
    appCommit: APP_COMMIT, version: VERSION,
    live: Boolean(LIVE_BASE), commitSource: LIVE_BASE ? "/version.json" : "local-source",
    expectedCommit: EXPECTED_COMMIT || null, expectedVersion: EXPECTED_VERSION || null,
    served: servedInfo, servedAfter: null, host: baseUrl,
    viewport: VIEWPORT, dpr: DPR, cpuThrottle: CPU_RATE, softwareCanvas: true,
    budget: { p95Ms: BUDGET_P95_MS, longTasks: BUDGET_LONG_TASKS },
    seed: SEED, settings: null, keep: null,
    zoomFocus: null, legs: [], movingPrefetch: null, workerChecksum: null,
    minimap: null, home: null, lifecycle: null, performance: null,
    finalState: null, screenshots: [], pageErrors, consoleErrors, failures: [], checks: null, ok: false,
};
const failures = record.failures;
const check = (condition, message) => { if (!condition) failures.push(message); };

async function closeEvents() {
    let closed = 0;
    for (let round = 0; round < 8; round++) {
        let clicked = false;
        for (const selector of ["#event-notification-close", "#realm-event-dismiss", "#big-message-close"]) {
            const control = page.locator(selector + ":visible").first();
            if (await control.isVisible().catch(() => false)) {
                await control.click({ timeout: 2500 }).catch(() => {});
                closed += 1;
                clicked = true;
                await page.waitForTimeout(160);
            }
        }
        if (clicked) { await page.waitForTimeout(280); continue; }
        if (closed > 0) {
            await page.waitForTimeout(1300);
            const anyVisible = await page.evaluate(() => ["#event-notification-close", "#realm-event-dismiss", "#big-message-close"]
                .some(selector => {
                    const el = document.querySelector(selector);
                    return el && el.getClientRects().length > 0 && getComputedStyle(el).visibility !== "hidden";
                })).catch(() => false);
            if (anyVisible) continue;
        }
        break;
    }
    await page.mouse.move(VIEWPORT.width / 2, VIEWPORT.height * 0.34).catch(() => {});
}
async function dismissBlockingOverlays() {
    for (let attempt = 0; attempt < 3; attempt++) {
        const open = await page.evaluate(() => [...document.querySelectorAll(".screen-overlay")]
            .filter(el => el.id !== "start-screen" && el.id !== "realm-transition" && !el.classList.contains("hidden")
                && el.getClientRects().length > 0 && getComputedStyle(el).visibility !== "hidden")
            .map(el => el.id)).catch(() => []);
        if (!open.length) return;
        await page.keyboard.press("Escape");
        await page.waitForTimeout(220);
    }
}
async function focusMap() {
    const box = await page.locator("#canvas").boundingBox().catch(() => null);
    if (box) await page.mouse.click(box.x + box.width * 0.5, box.y + box.height * 0.34).catch(() => {});
    await page.waitForTimeout(120);
}
async function readState() {
    return page.evaluate(async () => {
        const { state } = await import("./js/core/state.js");
        const cellPx = 48 * (Number(state.zoom) || 1);
        const cx = (Number(state.camera?.x) + Number(state.canvas?.width || 0) / 2) / cellPx;
        const cy = (Number(state.camera?.y) + Number(state.canvas?.height || 0) / 2) / cellPx;
        return {
            camera: { x: Number(state.camera.x), y: Number(state.camera.y) },
            center: { x: cx, y: cy }, zoom: Number(state.zoom), zoomTarget: Number(state.zoomTarget),
            renderScale: Number(state.renderScale), paused: state.isPaused === true, mapPanning: state.mapPanning === true,
            minimapView: state.minimapView || "local", explored: Number(state.frontier?.exploredCount) || 0,
            frontierChunks: Number(state.frontier?.chunks?.size) || 0,
            settings: { renderScale: state.settings?.renderScale, frameLimit: state.settings?.frameLimit, forestPerformance: state.settings?.forestPerformance },
            canvas: { width: state.canvas?.width, height: state.canvas?.height },
            worldW: Number(state.worldW), worldH: Number(state.worldH),
        };
    });
}
async function readStreaming() {
    return page.evaluate(async () => {
        const { state } = await import("./js/core/state.js");
        const streamer = await import("./js/world/chunk-streamer.js");
        const store = await import("./js/world/chunk-store.js");
        const s = streamer.chunkStreamingSnapshot();
        return {
            total: s.total, counts: s.counts, queue: s.queue, inFlight: s.inFlight, localGenerating: s.localGenerating,
            workers: s.workers, workersDisabled: s.workersDisabled, durable: s.durable,
            limits: { durable: s.durableLimit, records: s.recordLimit },
            metrics: s.metrics, pinned: s.pinned.length, prefetchPlan: s.prefetchPlan,
            velocity: s.velocity, device: s.device,
            transitions: s.transitions.slice(-80), states: s.states,
            visibleBakes: store.frontierVisibleBakeStats(), allBakes: store.frontierChunkStats(),
            minimapView: state.minimapView || "local",
        };
    });
}
const lifecycle = { statesSeen: new Set(), transitionsSeen: new Set() };
function mergeLifecycle(snap) {
    if (!snap) return;
    for (const [name, count] of Object.entries(snap.counts || {})) if (count > 0) lifecycle.statesSeen.add(name);
    for (const step of snap.transitions || []) {
        lifecycle.statesSeen.add(step.from); lifecycle.statesSeen.add(step.to);
        lifecycle.transitionsSeen.add(step.from + ">" + step.to);
    }
    for (const value of Object.values(snap.states || {})) if (value?.state) lifecycle.statesSeen.add(value.state);
}
async function waitZoomPreset() {
    const start = Date.now();
    while (Date.now() - start < 15000) {
        const s = await readState();
        if (s.zoom <= 0.18 * s.renderScale + 0.003 && Math.abs(s.zoom - s.zoomTarget) < 0.002) return s;
        await page.waitForTimeout(100);
    }
    return readState();
}
async function waitZoomSettled() {
    const start = Date.now();
    while (Date.now() - start < 8000) {
        const s = await readState();
        if (Math.abs(s.zoom - s.zoomTarget) < 0.002) return s;
        await page.waitForTimeout(80);
    }
    return readState();
}
async function waitMapIdle(timeout = 8000) {
    const start = Date.now();
    while (Date.now() - start < timeout) {
        if (!(await readState()).mapPanning) return;
        await page.waitForTimeout(90);
    }
}
async function waitStreamingSettled(label, timeout = 45000) {
    const start = Date.now();
    let stable = 0, last = null;
    while (Date.now() - start < timeout) {
        last = await readStreaming();
        mergeLifecycle(last);
        const v = last.visibleBakes;
        // Inside the founding rectangle the visual frontier store owns zero
        // chunks; that is a valid settled state. At the frontier it must have
        // created and finished every visible bake.
        const noVisualWork = v.total === 0 || (v.visible === v.total && v.pending === 0 && v.fogPending === 0);
        const settled = noVisualWork
            && last.queue === 0 && last.inFlight === 0 && !last.localGenerating
            && last.counts["queued"] === 0 && last.counts["generating"] === 0 && last.counts["loading"] === 0;
        stable = settled ? stable + 1 : 0;
        if (stable >= 2) return { ...last, settled: true, settleMs: Date.now() - start };
        await page.waitForTimeout(170);
    }
    return { ...(last || {}), settled: false, settleMs: Date.now() - start, label };
}
async function blankScan() {
    return page.evaluate(() => {
        const canvas = document.getElementById("canvas");
        if (!canvas) return { error: "missing canvas" };
        const n = 16;
        const scratch = document.createElement("canvas");
        scratch.width = n; scratch.height = n;
        const ctx = scratch.getContext("2d", { willReadFrequently: true });
        ctx.drawImage(canvas, 0, 0, n, n);
        const data = ctx.getImageData(0, 0, n, n).data;
        let black = 0, white = 0, transparent = 0, sum = 0;
        for (let i = 0; i < data.length; i += 4) {
            const alpha = data[i + 3];
            // Transparent canvas pixels show the stage's dark green fog
            // backdrop (unexplored land), not a missing render rectangle.
            if (alpha < 16) { transparent += 1; continue; }
            const lum = data[i] + data[i + 1] + data[i + 2];
            sum += lum / 3;
            if (lum <= 12) black += 1;
            if (lum >= 752) white += 1;
        }
        const opaque = n * n - transparent;
        return { cells: n * n, transparent, opaque, black, white, meanLuma: Math.round(sum / Math.max(1, opaque) * 10) / 10 };
    });
}
async function scanMinimap() {
    return page.evaluate(() => {
        const canvas = document.getElementById("minimap");
        const ctx = canvas.getContext("2d");
        const data = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
        let darkUnknown = 0, terrain = 0, markers = 0;
        for (let i = 0; i < data.length; i += 4) {
            const r = data[i], g = data[i + 1], b = data[i + 2];
            const max = Math.max(r, g, b), min = Math.min(r, g, b);
            if (r < 22 && g < 30 && b < 28) darkUnknown += 1;
            else if (max - min > 18 && r + g + b > 90) terrain += 1;
            if (r > 220 && g > 180 && b < 160) markers += 1;
        }
        return { pixels: data.length / 4, darkUnknown, terrain, warmMarkers: markers };
    });
}
async function screenshot(file) {
    await closeEvents();
    await page.evaluate(() => window.scrollTo(0, 0)).catch(() => {});
    await page.waitForTimeout(80);
    await page.screenshot({ path: resolve(OUT, file) });
    record.screenshots.push(file);
}
async function pressKeys(key, count, stepMs = 55) {
    for (let i = 0; i < count; i++) {
        await page.keyboard.press(key);
        if (stepMs > 0) await page.waitForTimeout(stepMs);
    }
}
async function keepCenter() {
    return page.evaluate(async () => {
        const { state } = await import("./js/core/state.js");
        const { TYPE } = await import("./js/core/types.js");
        const keep = state.entities.find(entity => entity && !entity.dead && entity.type === TYPE.KEEP);
        return keep ? { x: Number(keep.x) + 0.5, y: Number(keep.y) + 0.5 } : null;
    });
}
async function probeStart() {
    await page.evaluate(async () => {
        const { state } = await import("./js/core/state.js");
        const p = { active: true, phase: "idle", prevPhase: "idle", last: 0, frames: [], longs: [], phaseStart: performance.now() };
        window.__p4probe = p;
        try {
            new PerformanceObserver(list => {
                for (const entry of list.getEntries()) p.longs.push({ start: entry.startTime, duration: entry.duration, phase: p.phase });
            }).observe({ type: "longtask", buffered: false });
        } catch {}
        const tick = now => {
            if (!p.active) return;
            if (p.last) {
                p.frames.push({
                    dt: now - p.last, phase: p.phase,
                    draw: Number(state.lastWorldDrawMs) || 0,
                    simulation: Number(state.lastSimulationMs) || 0,
                    frontierDraw: Number(state.frontierDrawMs) || 0,
                    bakes: Number(state.frontierBakes) || 0,
                });
            }
            p.prevPhase = p.phase; p.last = now;
            requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
    });
}
async function setPhase(phase) {
    await page.evaluate(next => {
        const p = window.__p4probe;
        if (!p) return;
        p.phase = next;
        if (next === "idle") { p.prevPhase = "idle"; p.last = 0; }
    }, phase);
}
async function finishProbe() {
    return page.evaluate(async () => {
        const p = window.__p4probe;
        if (!p) return null;
        const { state } = await import("./js/core/state.js");
        const store = await import("./js/world/chunk-store.js");
        p.active = false;
        const frames = p.frames;
        const sorted = frames.map(frame => frame.dt).sort((a, b) => a - b);
        const pct = ratio => sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * ratio))] : null;
        const draws = frames.map(frame => frame.draw).sort((a, b) => a - b);
        const lpct = ratio => draws.length ? draws[Math.min(draws.length - 1, Math.floor(draws.length * ratio))] : null;
        return {
            frames: frames.length, frameP50: pct(0.5), frameP95: pct(0.95), frameMax: sorted.at(-1) ?? null,
            drawP95: lpct(0.95), drawMax: draws.at(-1) ?? null,
            longTasks: p.longs.map(entry => ({ start: Math.round(entry.start), duration: Math.round(entry.duration), phase: entry.phase })),
            longTaskCount: p.longs.length,
            slowFrames: frames.filter(frame => frame.dt > 45).slice(0, 12),
            visibleBakes: store.frontierVisibleBakeStats(),
            allBakes: store.frontierChunkStats(),
            observed: {
                explored: Number(state.frontier?.exploredCount) || 0,
                exploredChunks: state.frontier?.chunks?.size || 0,
                residentChunks: store.frontierChunkStats().total,
                camera: { x: state.camera.x, y: state.camera.y }, zoom: state.zoom, renderScale: state.renderScale,
            },
        };
    });
}

try {
    await page.goto(baseUrl + "/", { waitUntil: "domcontentloaded", timeout: 90000 });
    await page.locator("#start-screen").waitFor({ state: "visible", timeout: 60000 });
    await page.locator("#start-settings-btn").click();
    await page.locator("#settings-modal").waitFor({ state: "visible", timeout: 5000 });
    await page.locator("#settings-render-scale").selectOption("70");
    await page.locator("#settings-close").click();
    await page.locator("#settings-modal").waitFor({ state: "hidden", timeout: 5000 });
    await page.mouse.move(VIEWPORT.width / 2, VIEWPORT.height / 2);
    await page.locator("#world-seed-input").fill(String(SEED));
    await page.locator("#player-name-input").fill("Stream Walker");
    await page.locator("#start-new-game-btn").click({ noWaitAfter: true, timeout: 120000 });
    await page.locator("#start-screen").waitFor({ state: "hidden", timeout: 120000 });
    const bootStart = Date.now();
    while (Date.now() - bootStart < 90000) {
        const started = await page.evaluate(async () => (await import("./js/core/state.js")).state.hasStarted === true).catch(() => false);
        if (started) break;
        await page.waitForTimeout(250);
    }
    await page.waitForTimeout(900);
    await closeEvents();
    await focusMap();
    await page.keyboard.press("1");
    const zoomed = await waitZoomPreset();
    await closeEvents();
    await focusMap();
    await waitMapIdle();
    const initialSettled = await waitStreamingSettled("initial");
    const initial = await readState();
    record.settings = { ...initial.settings, effectiveRenderScale: initial.renderScale, zoom: initial.zoom, canvas: initial.canvas };
    record.keep = await keepCenter();
    say("realm started", JSON.stringify({ center: initial.center, zoom: initial.zoom, renderScale: initial.renderScale, keep: record.keep, settled: initialSettled.settled }));
    check(initialSettled.settled, "streaming must settle after realm start");
    check(Boolean(record.keep), "the realm must contain its Crown Keep");

    await probeStart();
    await setPhase("zoom");

    // ── 1. Mouse-wheel zoom keeps the world point under the cursor ───────
    const canvasBox = await page.locator("#canvas").boundingBox();
    const focusClientX = canvasBox.x + canvasBox.width * 0.30;
    const focusClientY = canvasBox.y + canvasBox.height * 0.30;
    async function worldUnderPointer() {
        return page.evaluate(({ cx, cy }) => {
            const canvas = document.getElementById("canvas");
            const rect = canvas.getBoundingClientRect();
            const zoom = Number(window.__p4zoomProbe || 0);
            return { rect: { left: rect.left, top: rect.top, width: rect.width, height: rect.height }, x: cx - rect.left, y: cy - rect.top };
        }, { cx: focusClientX, cy: focusClientY });
    }
    async function zoomFocusProbe() {
        return page.evaluate(async ({ cx, cy }) => {
            const { state } = await import("./js/core/state.js");
            const { screenToWorld } = await import("./js/presentation/camera.js");
            const rect = document.getElementById("canvas").getBoundingClientRect();
            const world = screenToWorld(cx - rect.left, cy - rect.top);
            return { world: { x: world.x, y: world.y }, zoom: state.zoom, renderScale: state.renderScale };
        }, { cx: focusClientX, cy: focusClientY });
    }
    await page.mouse.move(focusClientX, focusClientY);
    const focusBefore = await zoomFocusProbe();
    await page.mouse.wheel(0, -240);
    const focusInState = await waitZoomSettled();
    const focusAfterIn = await zoomFocusProbe();
    const driftIn = Math.hypot(focusAfterIn.world.x - focusBefore.world.x, focusAfterIn.world.y - focusBefore.world.y);
    await page.mouse.wheel(0, 240);
    await waitZoomSettled();
    const focusAfterOut = await zoomFocusProbe();
    const driftOut = Math.hypot(focusAfterOut.world.x - focusBefore.world.x, focusAfterOut.world.y - focusBefore.world.y);
    record.zoomFocus = {
        pointerCss: { x: Math.round(focusClientX), y: Math.round(focusClientY) },
        before: focusBefore, afterIn: focusAfterIn, zoomInState: focusInState.zoom, afterOut: focusAfterOut,
        driftInTiles: driftIn, driftOutTiles: driftOut,
    };
    check(focusInState.zoom > focusBefore.zoom + 0.02, "wheel-in must raise the zoom");
    check(driftIn <= 2.0, `zoom-in must keep the cursor world point stable; drift ${driftIn.toFixed(2)} tiles`);
    check(focusAfterOut.zoom < focusAfterIn.zoom - 0.02, "wheel-out must lower the zoom");
    check(driftOut <= 2.0, `zoom-out must keep the cursor world point stable; drift ${driftOut.toFixed(2)} tiles`);
    await closeEvents();
    await focusMap();
    await page.keyboard.press("1");
    await waitZoomPreset();
    await waitMapIdle();
    say("zoom focus", JSON.stringify({ driftIn: +driftIn.toFixed(2), driftOut: +driftOut.toFixed(2), zoomIn: focusInState.zoom }));

    // ── 2. Unlimited travel in all four directions with real keys ────────
    async function travelLeg(name, key, count, { screenshotFile = null, midSample = false } = {}) {
        await closeEvents();
        await focusMap();
        await setPhase("pan");
        const before = await readState();
        let movingSnapshot = null;
        for (let i = 0; i < count; i++) {
            await page.keyboard.press(key);
            await page.waitForTimeout(55);
            if (midSample && i === 7) {
                movingSnapshot = await readStreaming();
                mergeLifecycle(movingSnapshot);
                record.movingPrefetch = {
                    leg: name, velocity: movingSnapshot.velocity, plan: movingSnapshot.prefetchPlan.map(entry => ({ key: entry.key, reason: entry.reason, cx: entry.cx, cy: entry.cy })),
                    aheadCount: movingSnapshot.prefetchPlan.filter(entry => entry.reason === "ahead").length,
                    prefetchedVisual: movingSnapshot.metrics.prefetchedVisual,
                };
            }
        }
        await waitMapIdle();
        await setPhase("settle");
        const settled = await waitStreamingSettled(name);
        await closeEvents();
        await page.evaluate(() => window.scrollTo(0, 0)).catch(() => {});
        const after = await readState();
        const blank = await blankScan();
        const leg = {
            name, key, presses: count,
            before: { center: before.center, camera: before.camera, zoom: before.zoom },
            after: { center: after.center, camera: after.camera, zoom: after.zoom },
            movedTiles: Math.hypot(after.center.x - before.center.x, after.center.y - before.center.y),
            totalFromStartTiles: Math.hypot(after.center.x - initial.center.x, after.center.y - initial.center.y),
            explored: after.explored, exploredChunks: after.frontierChunks,
            settled: settled.settled, settleMs: settled.settleMs,
            visibleBakes: settled.visibleBakes, allBakes: settled.allBakes,
            streaming: settled.settled ? {
                counts: settled.counts, queue: settled.queue, inFlight: settled.inFlight, durable: settled.durable,
                workers: settled.workers, workersDisabled: settled.workersDisabled, metrics: settled.metrics,
            } : null,
            blank, screenshot: screenshotFile,
        };
        if (screenshotFile) await screenshot(screenshotFile);
        record.legs.push(leg);
        say("leg", name, JSON.stringify({ center: after.center, moved: Math.round(leg.movedTiles), settled: settled.settled, settleMs: settled.settleMs, durable: settled.durable, blank }));
        return { after, settled, leg };
    }
    const east = await travelLeg("east", "d", 26, { screenshotFile: "01-east-far-frontier.png", midSample: true });
    await setPhase("pan");
    const north = await travelLeg("north", "w", 20, { screenshotFile: "02-north-far-frontier.png" });
    const west = await travelLeg("west", "a", 46, { screenshotFile: "03-west-far-frontier.png" });
    const south = await travelLeg("south", "s", 40, { screenshotFile: "04-south-far-frontier.png" });
    check(east.after.center.x > initial.center.x + 200, "east travel must move more than 200 tiles east");
    check(north.after.center.y < initial.center.y - 150 && north.after.center.y < 0, "north travel must leave the founding rectangle northward");
    check(west.after.center.x < 0 && west.leg.movedTiles > 300, "west travel must cross zero into negative longitude");
    check(south.after.center.y > 250 && south.leg.movedTiles > 250, "south travel must move far south");
    check(Math.abs(south.after.center.x) < 500000 && Math.abs(south.after.center.y) < 500000, "camera must stay far inside the numeric safe guard, not at an edge");
    for (const leg of record.legs) {
        check(leg.settled, `${leg.name} leg must settle streaming and bakes`);
        check(leg.blank.black === 0 && leg.blank.white === 0, `${leg.name} leg must not show black or white blank canvas cells: ${JSON.stringify(leg.blank)}`);
        check(leg.visibleBakes && leg.visibleBakes.pending === 0, `${leg.name} leg must have no pending visible bakes`);
        check(leg.streaming && leg.streaming.queue === 0 && leg.streaming.inFlight === 0, `${leg.name} leg must finish its work queue`);
        check(leg.streaming && leg.streaming.workersDisabled === false, `${leg.name} leg must keep the chunk worker active`);
    }
    check(record.movingPrefetch && record.movingPrefetch.aheadCount > 0 && record.movingPrefetch.velocity.x > 0
        && record.movingPrefetch.prefetchedVisual > 0,
        "moving east must prefetch ahead chunks in the movement direction: " + JSON.stringify(record.movingPrefetch));

    const travelSnapshot = await readStreaming();
    mergeLifecycle(travelSnapshot);
    record.workerChecksum = await page.evaluate(async () => {
        const { state } = await import("./js/core/state.js");
        const { chunkStreamingSnapshot } = await import("./js/world/chunk-streamer.js");
        const { generateFrontierChunk } = await import("./js/world/frontier.js");
        const snap = chunkStreamingSnapshot();
        const entry = Object.entries(snap.states).find(([key, value]) => value.checksum != null
            && !(value.cx >= 0 && value.cy >= 0 && value.cx * 32 + 32 <= 176 && value.cy * 32 + 32 <= 176)
            && (value.cx >= 9 || value.cy >= 9 || value.cx < 0 || value.cy < 0));
        if (!entry) return { found: false };
        const [key, value] = entry;
        const expected = generateFrontierChunk(value.cx, value.cy, state.worldOptions);
        return { found: true, key, cx: value.cx, cy: value.cy, recordState: value.state, recordChecksum: value.checksum, expectedChecksum: expected.checksum, match: value.checksum === expected.checksum };
    });
    check(record.workerChecksum?.found === true && record.workerChecksum.match === true,
        "streamed frontier chunk checksum must match synchronous deterministic generation: " + JSON.stringify(record.workerChecksum));

    // ── 3. Minimap regional overview, known-place jump and local jump ────
    await setPhase("minimap");
    await closeEvents();
    const toggle = page.locator("#minimap-view-toggle");
    const homeButton = page.locator("#minimap-home");
    const minimapCanvas = page.locator("#minimap");
    const controlsBox = {
        toggle: await toggle.boundingBox(), home: await homeButton.boundingBox(), canvas: await minimapCanvas.boundingBox(),
    };
    const controlsVisible = [controlsBox.toggle, controlsBox.home, controlsBox.canvas].every(box => box
        && box.width > 0 && box.height > 0 && box.x >= 0 && box.y >= 0
        && box.x + box.width <= VIEWPORT.width + 0.5 && box.y + box.height <= VIEWPORT.height + 0.5);
    const controlsText = await toggle.innerText();
    await dismissBlockingOverlays();
    await toggle.click();
    await page.waitForTimeout(450);
    const regionState = await readState();
    const projection = await page.evaluate(async () => (await import("./js/presentation/rendering/minimap.js")).minimapProjectionSnapshot());
    const minimapPixels = await scanMinimap();
    const farCenter = south.after.center;
    const places = projection?.placesList || [];
    const keepMarker = places.find(place => place.kind === "settlement" && /crown|keep/i.test(place.label))
        || places.filter(place => place.kind === "settlement").at(-1);
    const regionCoversFar = projection && projection.x0 <= Math.min(record.keep.x, farCenter.x)
        && projection.y0 <= Math.min(record.keep.y, farCenter.y)
        && projection.x0 + projection.spanX >= Math.max(record.keep.x, farCenter.x)
        && projection.y0 + projection.spanY >= Math.max(record.keep.y, farCenter.y);
    record.minimap = {
        controls: { visible: controlsVisible, boxes: controlsBox, toggleTextBefore: controlsText },
        regionMode: regionState.minimapView, toggleText: await toggle.innerText(),
        ariaPressed: await toggle.getAttribute("aria-pressed"),
        projection: projection ? {
            mode: projection.mode, x0: projection.x0, y0: projection.y0, spanX: projection.spanX, spanY: projection.spanY,
            places: projection.places, placeKinds: [...new Set(places.map(place => place.kind))],
            camera: projection.camera, keepMarker, regionCoversFar,
        } : null,
        pixels: minimapPixels,
    };
    const touchTargets = [controlsBox.toggle, controlsBox.home].every(box => box && box.width >= 44 && box.height >= 44);
    const canvasTarget = controlsBox.canvas && controlsBox.canvas.width >= 98 && controlsBox.canvas.height >= 98;
    record.minimap.controls.touchTargets = touchTargets;
    record.minimap.controls.canvasTarget = canvasTarget;
    check(controlsVisible, "minimap canvas and both controls must be visible inside the 600x900 viewport");
    check(touchTargets, `phone minimap toggle and home controls must be at least 44x44 CSS px: ${JSON.stringify(controlsBox)}`);
    check(canvasTarget, `phone minimap canvas must stay at least 98x98 CSS px: ${JSON.stringify(controlsBox.canvas)}`);
    check(regionState.minimapView === "region" && record.minimap.toggleText === "LOCAL" && record.minimap.ariaPressed === "true",
        "REGION control must switch to the regional overview and update its label");
    check(projection?.mode === "region", "regional overview must drive the minimap projection");
    check(projection?.places > 0 && places.some(place => place.kind === "settlement"), "minimap overview must mark important places: " + JSON.stringify(places.slice(0, 6)));
    check(regionCoversFar === true, "regional overview must cover the far camera and the known settlement together");
    check(minimapPixels.darkUnknown > 500 && minimapPixels.terrain > 100,
        "minimap must show surveyed terrain and hatched unknown regions: " + JSON.stringify(minimapPixels));
    await screenshot("05-region-overview.png");

    let placeJump = { attempted: false };
    if (keepMarker) {
        await dismissBlockingOverlays();
        const minBox = await minimapCanvas.boundingBox();
        const markerX = minBox.x + (keepMarker.px / 140) * minBox.width;
        const markerY = minBox.y + (keepMarker.py / 140) * minBox.height;
        await page.mouse.click(markerX, markerY);
        await page.waitForTimeout(420);
        const stateAfterPlace = await readState();
        const keepDistance = Math.hypot(stateAfterPlace.center.x - record.keep.x, stateAfterPlace.center.y - record.keep.y);
        placeJump = {
            attempted: true, marker: keepMarker, clicked: { x: markerX, y: markerY },
            centerAfter: stateAfterPlace.center, keepDistanceTiles: keepDistance,
        };
        const placeSettled = await waitStreamingSettled("after-place-jump");
        mergeLifecycle(placeSettled);
        placeJump.settled = placeSettled.settled;
        check(keepDistance <= 5, `clicking the far-away Crown Keep marker must jump home; distance ${keepDistance.toFixed(2)}`);
        check(placeSettled.settled, "streaming must settle after a known-place jump");
    } else {
        check(false, "regional overview must provide a clickable Crown Keep marker");
    }
    record.minimap.placeJump = placeJump;

    await toggle.click();
    await page.waitForTimeout(350);
    const localState = await readState();
    record.minimap.localToggle = { mode: localState.minimapView, text: await toggle.innerText(), ariaPressed: await toggle.getAttribute("aria-pressed") };
    check(localState.minimapView === "local" && record.minimap.localToggle.text === "REGION", "LOCAL toggle must return to the local minimap view");

    await dismissBlockingOverlays();
    const localTarget = await page.evaluate(async () => (await import("./js/presentation/rendering/minimap.js")).minimapTileAtFraction(0.25, 0.25));
    const localBox = await minimapCanvas.boundingBox();
    await page.mouse.click(localBox.x + localBox.width * 0.25, localBox.y + localBox.height * 0.25);
    await page.waitForTimeout(260);
    const localStateAfter = await readState();
    const localJumpDistance = Math.hypot(localStateAfter.center.x - localTarget.x, localStateAfter.center.y - localTarget.y);
    const beforeResponsive = localStateAfter.center;
    await pressKeys("d", 3, 0);
    await page.waitForTimeout(120);
    const responsiveAfter = (await readState()).center;
    const responsiveMoved = Math.hypot(responsiveAfter.x - beforeResponsive.x, responsiveAfter.y - beforeResponsive.y);
    const localSettled = await waitStreamingSettled("after-local-jump");
    mergeLifecycle(localSettled);
    record.minimap.localJump = {
        target: localTarget, centerAfter: localStateAfter.center, distanceTiles: localJumpDistance,
        cameraMovedDuringGeneration: responsiveMoved, settled: localSettled.settled,
        history: { from: localState.center, to: localStateAfter.center },
    };
    check(localJumpDistance <= 5, `clicking local minimap ground must move the camera there; distance ${localJumpDistance.toFixed(2)}`);
    check(responsiveMoved > 5, `camera keys must stay responsive while new chunks stream; moved ${responsiveMoved.toFixed(2)} tiles`);
    check(localSettled.settled, "streaming must settle after a local minimap jump");
    await closeEvents();
    await screenshot("06-local-minimap-jump.png");

    // ── 4. Home controls return to the settlement from far away ──────────
    await setPhase("pan");
    await focusMap();
    // The local jump landed south-west of the keep; continue west and south so
    // the home-button check starts well away from the settlement.
    await pressKeys("a", 24);
    await pressKeys("s", 16);
    await waitMapIdle();
    const farHomeBefore = await readState();
    await closeEvents();
    await dismissBlockingOverlays();
    await homeButton.click();
    await page.waitForTimeout(420);
    const homeAfterButton = await readState();
    const homeDistanceButton = Math.hypot(homeAfterButton.center.x - record.keep.x, homeAfterButton.center.y - record.keep.y);
    const homeSettled = await waitStreamingSettled("after-home-button");
    mergeLifecycle(homeSettled);
    record.home = {
        beforeButton: farHomeBefore.center, afterButton: homeAfterButton.center, keep: record.keep,
        distanceButtonTiles: homeDistanceButton, settledAfterButton: homeSettled.settled,
    };
    check(Math.hypot(farHomeBefore.center.x - record.keep.x, farHomeBefore.center.y - record.keep.y) > 200, "home button test must start far from the settlement");
    check(homeDistanceButton <= 5, `minimap home button must return to the Crown Keep; distance ${homeDistanceButton.toFixed(2)}`);
    check(homeSettled.settled, "streaming must settle after returning home by button");

    await focusMap();
    await pressKeys("d", 36);
    await waitMapIdle();
    const beforeHomeKey = await readState();
    await closeEvents();
    await focusMap();
    await page.keyboard.press("Home");
    await page.waitForTimeout(420);
    const afterHomeKey = await readState();
    const homeDistanceKey = Math.hypot(afterHomeKey.center.x - record.keep.x, afterHomeKey.center.y - record.keep.y);
    const homeKeySettled = await waitStreamingSettled("after-home-key");
    mergeLifecycle(homeKeySettled);
    record.home.keyBefore = beforeHomeKey.center;
    record.home.keyAfter = afterHomeKey.center;
    record.home.distanceKeyTiles = homeDistanceKey;
    record.home.settledAfterKey = homeKeySettled.settled;
    check(Math.hypot(beforeHomeKey.center.x - record.keep.x, beforeHomeKey.center.y - record.keep.y) > 200, "Home key test must start far from the settlement");
    check(homeDistanceKey <= 5, `Home key must return to the Crown Keep; distance ${homeDistanceKey.toFixed(2)}`);
    check(homeKeySettled.settled, "streaming must settle after returning home by key");

    // ── 5. Final streaming/lifecycle evidence ───────────────────────────
    const finalStreaming = await readStreaming();
    mergeLifecycle(finalStreaming);
    const finalState = await readState();
    const finalBlank = await blankScan();
    await setPhase("idle");
    const performance = await finishProbe();
    record.performance = performance;
    record.finalState = { ...finalState, blank: finalBlank };
    record.lifecycle = {
        statesSeen: [...lifecycle.statesSeen].sort(),
        requiredStates: ["not-generated", "queued", "generating", "generated", "loading", "loaded", "active-simulated", "partial-simulated", "unloading", "saved", "durable", "failed-recoverable"],
        transitionsSeen: [...lifecycle.transitionsSeen].sort(),
        finalCounts: finalStreaming.counts,
        finalMetrics: finalStreaming.metrics,
        finalTotal: finalStreaming.total, finalDurable: finalStreaming.durable,
        finalWorkers: finalStreaming.workers, finalWorkersDisabled: finalStreaming.workersDisabled,
        pinned: finalStreaming.pinned, pinnedReasonsSample: (finalStreaming.pinned || 0) > 0 ? true : false,
        finalQueue: finalStreaming.queue, finalInFlight: finalStreaming.inFlight, finalLocalGenerating: finalStreaming.localGenerating,
        visibleBakes: finalStreaming.visibleBakes, allBakes: finalStreaming.allBakes,
    };

    const metrics = finalStreaming.metrics;
    check(finalStreaming.workersDisabled === false && finalStreaming.workers.some(worker => worker.ready),
        "the module chunk worker must be ready on the low-end profile");
    check(metrics.jobsDispatched > 0 && metrics.generated > 0, "worker jobs must generate open-field chunks off the main thread");
    check(metrics.generationFailures === 0 && metrics.queueDrops === 0, `streaming must have no failures or dropped queued work: ${JSON.stringify(metrics)}`);
    check(metrics.unloaded > 0 && metrics.durableWrites > 0 && metrics.durableHits > 0,
        `travel must unload old chunks into durable storage and reload without regeneration: ${JSON.stringify(metrics)}`);
    check(finalStreaming.queue === 0 && finalStreaming.inFlight === 0 && !finalStreaming.localGenerating,
        "streaming must finish with an empty queue and no in-flight work");
    check(finalStreaming.total <= finalStreaming.limits.records,
        `chunk metadata records must stay bounded by the device record limit: ${finalStreaming.total}/${finalStreaming.limits.records}`);
    check(finalStreaming.durable <= finalStreaming.limits.durable,
        `durable payloads must stay bounded by the device durable limit: ${finalStreaming.durable}/${finalStreaming.limits.durable}`);
    const stickyActive = Object.values(finalStreaming.states || {}).filter(record => record.activeWanted && record.state === "partial-simulated").length;
    check(stickyActive === 0, `no partial-simulated chunk may keep a sticky activeWanted flag; found ${stickyActive}`);
    check(finalStreaming.counts["loading"] === 0 && finalStreaming.counts["queued"] === 0 && finalStreaming.counts["generating"] === 0,
        "no chunk may remain loading, queued or generating after settling: " + JSON.stringify(finalStreaming.counts));
    for (const transition of [
        "generating>generated", "generated>loading", "loading>loaded",
        "loaded>active-simulated", "saved>durable",
    ]) {
        check(lifecycle.transitionsSeen.has(transition), `lifecycle must observe transition ${transition}; saw ${[...lifecycle.transitionsSeen].sort().join(", ")}`);
    }
    check(lifecycle.transitionsSeen.has("unloading>saved") || lifecycle.transitionsSeen.has("unloading>durable"),
        "lifecycle must observe unloading into saved/durable storage");
    check(lifecycle.statesSeen.has("active-simulated") && lifecycle.statesSeen.has("partial-simulated") && lifecycle.statesSeen.has("durable"),
        "lifecycle must observe active, partial and durable chunk states: " + [...lifecycle.statesSeen].sort().join(", "));
    check(finalBlank.black === 0 && finalBlank.white === 0, "final canvas must not contain black or white blank cells: " + JSON.stringify(finalBlank));
    check(performance && performance.frames >= 120, `performance probe must measure enough frames, got ${performance?.frames}`);
    check(performance && performance.frameP95 <= BUDGET_P95_MS, `low-end frame p95 must be <= ${BUDGET_P95_MS} ms, got ${performance?.frameP95}`);
    check(performance && performance.longTaskCount <= BUDGET_LONG_TASKS, `low-end long tasks must be <= ${BUDGET_LONG_TASKS}, got ${performance?.longTaskCount}`);
    check(finalStreaming.device?.tier === "low", "low-end saved render scale must select the low device profile: " + JSON.stringify(finalStreaming.device));
    check(pageErrors.length === 0, "page errors: " + JSON.stringify(pageErrors));
    check(consoleErrors.length === 0, "console errors: " + JSON.stringify(consoleErrors));

    if (LIVE_BASE) {
        record.servedAfter = await fetch(`${baseUrl}/version.json?after=${Date.now()}`, { cache: "no-store" }).then(response => response.json());
        check(record.servedAfter?.commit === APP_COMMIT && record.servedAfter?.version === VERSION,
            `live host changed during proof: start ${APP_COMMIT}/${VERSION}, end ${record.servedAfter?.commit}/${record.servedAfter?.version}`);
    }

    record.ok = failures.length === 0;
    record.checks = {
        statesSeen: [...lifecycle.statesSeen].sort(),
        transitionsSeen: [...lifecycle.transitionsSeen].sort(),
        legs: record.legs.map(leg => ({ name: leg.name, movedTiles: Math.round(leg.movedTiles), center: leg.after.center })),
        workerJobs: metrics.jobsDispatched, generated: metrics.generated, unloaded: metrics.unloaded,
        durableWrites: metrics.durableWrites, durableHits: metrics.durableHits,
        frameP95: performance?.frameP95, longTasks: performance?.longTaskCount,
    };
    await writeFile(resolve(OUT, "proof.json"), JSON.stringify(record, null, 2));
    console.log("RESULT", JSON.stringify({
        ok: record.ok, failures, frames: performance?.frames, frameP95: performance?.frameP95, frameMax: performance?.frameMax,
        drawP95: performance?.drawP95, longTasks: performance?.longTaskCount,
        legs: record.checks.legs, statesSeen: record.checks.statesSeen,
        workerJobs: metrics.jobsDispatched, generated: metrics.generated, unloaded: metrics.unloaded,
        durableWrites: metrics.durableWrites, durableHits: metrics.durableHits,
        minimap: { region: record.minimap?.regionMode, places: record.minimap?.projection?.places, pixels: record.minimap?.pixels },
    }, null, 2));
    if (failures.length) process.exitCode = 1;
} catch (error) {
    record.error = String(error?.stack || error);
    record.pageErrors = pageErrors;
    record.consoleErrors = consoleErrors;
    record.ok = false;
    await writeFile(resolve(OUT, "proof.json"), JSON.stringify(record, null, 2)).catch(() => {});
    console.error("PROOF_ERROR", error);
    process.exitCode = 1;
} finally {
    await browser.close().catch(() => {});
    if (server) await new Promise(done => server.close(done));
}
