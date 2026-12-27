// Player-perspective Prompt 4 playtest: far travel in all four directions
// across chunk borders, mouse-wheel zoom focus and LOD transition, minimap
// place/local jumps and home return, plus a forced chunk worker failure with
// visible recovery. Runs with real controls only (visible buttons, keyboard,
// wheel and minimap clicks); failure scenarios intercept the worker script
// over the network without touching game state.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createServer } from "node:http";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { extname, resolve, sep } from "node:path";
import { chromium } from "playwright";
import { browserLaunchOptions, checkBrowser, printBrowserHelp } from "./browser-preflight.mjs";
import { DESKTOP_LOW_END_PROFILE } from "./desktop-low-end-gate-rules.mjs";

const ROOT = resolve(process.cwd());
const LIVE_BASE = String(process.env.P4_BASE_URL || "").replace(/\/+$/, "");
const EXPECTED_COMMIT = String(process.env.P4_EXPECT_COMMIT || "").trim().toLowerCase();
const EXPECTED_VERSION = String(process.env.P4_EXPECT_VERSION || "").trim();
const SCENARIO = String(process.env.P4_SCENARIO || "mobile-low");
const OUT = resolve(ROOT, process.env.P4_OUT || `artifacts/p4-player-playtest/local`);
const SEED = Number(process.env.P4_SEED || 204);
const BUDGET_P95_MS = 55;
const BUDGET_LONG_TASKS = 50;

const PROFILES = {
    desktop: { name: "desktop", viewport: { width: 1440, height: 900 }, dpr: 1, cpuRate: 1, renderScale: "100", narrow: false, tag: "desktop" },
    // Desktop low-end gate profile: desktop context, published default settings
    // (render scale 100 %), 600x900 CSS px, DPR 2, 4x CPU throttle, software canvas.
    "desktop-low": { name: DESKTOP_LOW_END_PROFILE.name, viewport: { ...DESKTOP_LOW_END_PROFILE.viewport }, dpr: DESKTOP_LOW_END_PROFILE.dpr, cpuRate: DESKTOP_LOW_END_PROFILE.cpuThrottle, renderScale: String(DESKTOP_LOW_END_PROFILE.renderScaleSetting), narrow: false, tag: "desktop-low" },
    "mobile-low": { name: "mobile-low", viewport: { width: 600, height: 900 }, dpr: 2, cpuRate: 4, renderScale: "70", narrow: true, tag: "mobile" },
};
const FAILURE_MODES = new Set(["fail-crash", "fail-error", "fail-block"]);
const isFailure = FAILURE_MODES.has(SCENARIO);
if (!isFailure && !Object.hasOwn(PROFILES, SCENARIO)) {
    console.error(`Unknown P4_SCENARIO ${SCENARIO}`);
    process.exit(2);
}
const profile = SCENARIO === "desktop" || SCENARIO === "fail-block" ? PROFILES.desktop : PROFILES[SCENARIO] || PROFILES["mobile-low"];
const VIEWPORT = profile.viewport;
const DPR = profile.dpr;
const CPU_RATE = profile.cpuRate;
const SHOT = profile.tag;
// The desktop low-end gate runs under a 4x CPU throttle on shared CI runners
// where frontier chunk generation can take several seconds per chunk. The
// settle window is proof patience, not a performance budget: frame p95 and the
// long-task count stay judged at 55 ms / 50 tasks.
const LEG_SETTLE_TIMEOUT_MS = profile.name === "desktop-low" ? 120000 : 45000;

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
        "live P4 playtest must not use a local origin");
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
const context = await browser.newContext({ viewport: VIEWPORT, deviceScaleFactor: DPR, reducedMotion: "reduce" });
const page = await context.newPage();
if (profile.name === "desktop-low") {
    // Low-end device class: report at most four hardware threads so the
    // adaptive interaction raster (camera.js adaptiveRenderScaleForSetting) is
    // deterministic on fast workstations too. This emulates the device, not the
    // game: settings, DPR, viewport and game state stay untouched.
    await page.addInitScript(() => {
        try {
            const real = Number(navigator.hardwareConcurrency) || 4;
            Object.defineProperty(navigator, "hardwareConcurrency", { get: () => Math.min(real, 4) });
        } catch { /* hardened browser profiles keep their reported core count */ }
    });
}
const pageErrors = [];
const consoleErrors = [];
const consoleMessages = [];
page.on("pageerror", error => pageErrors.push(error.message));
page.on("console", message => {
    if (message.type() === "error") {
        consoleErrors.push(message.text());
        consoleMessages.push({ type: "error", text: message.text(), location: message.location() });
    }
});
const cdp = await context.newCDPSession(page);
if (CPU_RATE > 1) await cdp.send("Emulation.setCPUThrottlingRate", { rate: CPU_RATE });
const t0 = Date.now();
const say = (...args) => console.log(`[${SCENARIO} ${((Date.now() - t0) / 1000).toFixed(1)}s]`, ...args);

const record = {
    proof: "p4-player-playtest",
    generatedAt: new Date().toISOString(),
    scenario: SCENARIO,
    appCommit: APP_COMMIT, version: VERSION,
    live: Boolean(LIVE_BASE), commitSource: LIVE_BASE ? "/version.json" : "local-source",
    expectedCommit: EXPECTED_COMMIT || null, expectedVersion: EXPECTED_VERSION || null,
    served: servedInfo, servedAfter: null, host: baseUrl,
    profile: {
        name: profile.name, viewport: VIEWPORT, dpr: DPR, cpuThrottle: CPU_RATE,
        renderScaleSetting: Number(profile.renderScale), softwareCanvas: true,
    },
    // The 55 ms / 50-task budget is defined for the throttled low-end
    // profiles (4x CPU: mobile-low and the desktop-low CI gate). The 1x
    // desktop profile records the same frame p95 limit and a separate, wider
    // long-task ceiling so a software renderer on a shared machine cannot
    // fail the desktop pass spuriously.
    budget: { p95Ms: BUDGET_P95_MS, longTasks: CPU_RATE > 1 ? BUDGET_LONG_TASKS : 100, throttled: CPU_RATE > 1 },
    seed: SEED, settings: null, keep: null,
    zoomFocus: null, zoomLod: null, legs: [], retrace: null, movingPrefetch: null, workerChecksum: null,
    minimap: null, home: null, failure: null, lifecycle: null, performance: null,
    finalState: null, finalBlank: null, flicker: null,
    screenshots: [], pageErrors, consoleErrors, failures: [], checks: null, ok: false,
};
const failures = record.failures;
const check = (condition, message) => { if (!condition) failures.push(message); };

async function closeEvents() {
    let closed = 0;
    for (let round = 0; round < 18; round++) {
        let clicked = false;
        for (const selector of ["#event-notification-close", "#realm-event-dismiss", "#big-message-close"]) {
            const control = page.locator(selector + ":visible").first();
            if (await control.isVisible().catch(() => false)) {
                await control.click({ timeout: 2500 }).catch(() => {});
                closed += 1;
                clicked = true;
                // A closed event card re-shows the next queued notice after
                // 240 ms plus the low-end pan defer, so wait for that slot
                // before looking again; otherwise the next card pops up right
                // after the loop ends and covers the captured map.
                await page.waitForTimeout(540);
            }
        }
        if (clicked) continue;
        if (closed > 0) {
            await page.waitForTimeout(700);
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
function streamingSettled(snap, requireRecovery = false) {
    const v = snap.visibleBakes || {};
    const noVisualWork = v.total === 0 || (v.visible === v.total && v.pending === 0 && v.fogPending === 0);
    return noVisualWork
        && snap.queue === 0 && snap.inFlight === 0 && !snap.localGenerating
        && snap.counts["queued"] === 0 && snap.counts["generating"] === 0 && snap.counts["loading"] === 0
        && (!requireRecovery || snap.counts["failed-recoverable"] === 0);
}
function streamingSettledWhy(snap) {
    const v = snap?.visibleBakes || {};
    const parts = [];
    if (!(v.total === 0 || (v.visible === v.total && v.pending === 0 && v.fogPending === 0))) {
        parts.push(`visibleBakes ${v.visible}/${v.total} pending=${v.pending} fogPending=${v.fogPending}`);
    }
    if (snap?.queue) parts.push(`queue=${snap.queue}`);
    if (snap?.inFlight) parts.push(`inFlight=${snap.inFlight}`);
    if (snap?.localGenerating) parts.push("localGenerating=true");
    for (const name of ["queued", "generating", "loading"]) if (snap?.counts?.[name]) parts.push(`${name}=${snap.counts[name]}`);
    return parts.join(", ") || "settled";
}
async function waitStreamingSettled(label, timeout = LEG_SETTLE_TIMEOUT_MS) {
    const start = Date.now();
    let stable = 0, last = null, nextReport = 8000;
    while (Date.now() - start < timeout) {
        last = await readStreaming();
        mergeLifecycle(last);
        const settled = streamingSettled(last);
        stable = settled ? stable + 1 : 0;
        if (stable >= 2) return { ...last, settled: true, settleMs: Date.now() - start, why: "settled" };
        const elapsed = Date.now() - start;
        if (elapsed >= nextReport) {
            nextReport += 8000;
            say("settle wait", label, `${elapsed}ms`, streamingSettledWhy(last), JSON.stringify({ counts: last.counts, metrics: last.metrics && { generated: last.metrics.generated, updates: last.metrics.updates, requests: last.metrics.requests, durableHits: last.metrics.durableHits }, bakes: last.visibleBakes, workersDisabled: last.workersDisabled }));
        }
        await page.waitForTimeout(170);
    }
    const why = streamingSettledWhy(last);
    say("settle timeout", label, why, JSON.stringify({ counts: last?.counts, bakes: last?.visibleBakes }));
    return { ...(last || {}), settled: false, settleMs: Date.now() - start, label, why };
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
const blankSamples = [];
function noteBlank(label, blank) {
    blankSamples.push({ label, ...blank });
    return blank;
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
        } catch { /* unsupported */ }
        const tick = now => {
            if (!p.active) return;
            if (p.last) {
                p.frames.push({
                    dt: now - p.last, phase: p.phase,
                    draw: Number(state.lastWorldDrawMs) || 0,
                    simulation: Number(state.lastSimulationMs) || 0,
                    frontierDraw: Number(state.frontierDrawMs) || 0,
                    bakes: Number(state.frontierBakes) || 0,
                    zoom: Number(state.zoom) || 0,
                    centerX: Number(state.camera?.x) || 0,
                    centerY: Number(state.camera?.y) || 0,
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
            // Frame cadence per recorded action phase. Diagnostics only: the
            // budget checks use the whole action window above.
            phaseStats: (() => {
                const byPhase = {};
                for (const frame of frames) (byPhase[frame.phase] || (byPhase[frame.phase] = [])).push(frame.dt);
                const out = {};
                for (const [name, values] of Object.entries(byPhase)) {
                    const s = values.slice().sort((a, b) => a - b);
                    const q = r => Math.round(s[Math.min(s.length - 1, Math.floor(s.length * r))] * 10) / 10;
                    out[name] = { frames: s.length, p50: q(0.5), p90: q(0.9), p95: q(0.95), max: Math.round(s.at(-1) * 10) / 10, over50: s.filter(v => v > 50).length };
                }
                return out;
            })(),
            zoomSeries: frames.filter(frame => frame.phase === "zoom-lod").map(frame => frame.zoom),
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
async function checkCameraResponsiveness(label) {
    const before = await readState();
    for (let i = 0; i < 4; i++) await page.keyboard.press("d");
    await page.waitForTimeout(160);
    const after = await readState();
    return { label, before: before.center, after: after.center, movedTiles: Math.hypot(after.center.x - before.center.x, after.center.y - before.center.y) };
}
async function workerChecksumCheck() {
    return page.evaluate(async () => {
        const { state } = await import("./js/core/state.js");
        const { chunkStreamingSnapshot } = await import("./js/world/chunk-streamer.js");
        const { generateFrontierChunk } = await import("./js/world/frontier.js");
        const snap = chunkStreamingSnapshot();
        const entry = Object.entries(snap.states).find(([key, value]) => value.checksum != null
            && !(value.cx >= 0 && value.cy >= 0 && value.cx * 32 + 32 <= 176 && value.cy * 32 + 32 <= 176)
            && (value.cx >= 9 || value.cy >= 9 || value.cx < 0 || value.cy < 0));
        if (!entry) return { found: false };
        const [, value] = entry;
        const expected = generateFrontierChunk(value.cx, value.cy, state.worldOptions);
        return { found: true, key: value.key, cx: value.cx, cy: value.cy, recordState: value.state, recordChecksum: value.checksum, expectedChecksum: expected.checksum, match: value.checksum === expected.checksum };
    });
}

try {
    if (isFailure) {
        if (SCENARIO === "fail-block") {
            await page.route("**/js/world/chunk-worker.js*", route => route.abort("failed"));
        } else {
            let patched = 0;
            await page.route("**/js/world/chunk-worker.js*", async route => {
                const response = await route.fetch();
                let body = await response.text();
                const marker = SCENARIO === "fail-crash"
                    ? "if (message.type !== 'generate') return;"
                    : "const chunk = generateFrontierChunk(message.cx, message.cy, state.worldOptions);";
                if (!body.includes(marker)) throw new Error(`worker injection marker missing for ${SCENARIO}`);
                const injected = SCENARIO === "fail-crash"
                    ? marker + "\n    if (!self.__kacP4InjectedCrash) { self.__kacP4InjectedCrash = true; setTimeout(function () { throw new Error('kac injected worker crash'); }, 0); return; }"
                    : "if (message && message.type === 'generate') throw new Error('kac injected worker generation error');\n        " + marker;
                body = body.replace(marker, injected);
                patched += 1;
                await route.fulfill({ response, body, headers: { ...response.headers(), "content-type": "text/javascript; charset=utf-8", "cache-control": "no-store" } });
            });
            say("worker route interception armed", SCENARIO, "patched", patched);
        }
    }
    await page.goto(baseUrl + "/", { waitUntil: "domcontentloaded", timeout: 90000 });
    await page.locator("#start-screen").waitFor({ state: "visible", timeout: 60000 });
    await page.locator("#start-settings-btn").click();
    await page.locator("#settings-modal").waitFor({ state: "visible", timeout: 5000 });
    await page.locator("#settings-render-scale").selectOption(profile.renderScale);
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
    say("realm started", JSON.stringify({ center: initial.center, zoom: initial.zoom, renderScale: initial.renderScale, device: initialSettled.device?.tier, settled: initialSettled.settled }));
    check(initialSettled.settled, "streaming must settle after realm start");
    check(Boolean(record.keep), "the realm must contain its Crown Keep");
    if (profile.name === "mobile-low") {
        check(initial.renderScale < 1, `the saved 70% setting must select the low render scale on mobile, got ${initial.renderScale}`);
        check(initialSettled.device?.tier === "low", "low-end saved render scale must select the low device profile: " + JSON.stringify(initialSettled.device));
    }
    if (profile.name === "desktop-low") {
        check(initial.settings.renderScale === 1 && initial.settings.frameLimit === 60 && initial.settings.forestPerformance === false,
            "the desktop low-end gate must run with the published default settings (renderScale 1, frameLimit 60, forestPerformance false): " + JSON.stringify(initial.settings));
        // 100 % at DPR 2 resolves to the full 2x device raster; on the low-end
        // device class the interaction raster is capped at CSS density (1x) and
        // the rest promotion rebuilds the 2x still when the view settles.
        check(initial.renderScale === 1, `the desktop low-end gate must interact at the CSS-density adaptive raster of the 100% setting, got ${initial.renderScale}`);
        check(initialSettled.device?.tier === "low", "the desktop low-end gate must run on the low-end device class: " + JSON.stringify(initialSettled.device));
    }
    await screenshot(`${SCENARIO}-01-realm.png`);
    await probeStart();

    if (!isFailure) {
        // ── 1. Mouse-wheel zoom keeps the world point under the cursor ──────
        await setPhase("zoom");
        const canvasBox = await page.locator("#canvas").boundingBox();
        const focusClientX = canvasBox.x + canvasBox.width * 0.30;
        const focusClientY = canvasBox.y + canvasBox.height * 0.30;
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
        await noteBlank("zoom-in-settled", await blankScan());
        await page.mouse.wheel(0, 240);
        await waitZoomSettled();
        const focusAfterOut = await zoomFocusProbe();
        const driftOut = Math.hypot(focusAfterOut.world.x - focusBefore.world.x, focusAfterOut.world.y - focusBefore.world.y);
        await noteBlank("zoom-out-settled", await blankScan());
        record.zoomFocus = {
            pointerCss: { x: Math.round(focusClientX), y: Math.round(focusClientY) },
            before: focusBefore, afterIn: focusAfterIn, zoomInState: focusInState.zoom, afterOut: focusAfterOut,
            driftInTiles: driftIn, driftOutTiles: driftOut,
        };
        check(focusInState.zoom > focusBefore.zoom + 0.02, "wheel-in must raise the zoom");
        check(driftIn <= 2.0, `zoom-in must keep the cursor world point stable; drift ${driftIn.toFixed(2)} tiles`);
        check(focusAfterOut.zoom < focusAfterIn.zoom - 0.02, "wheel-out must lower the zoom");
        check(driftOut <= 2.0, `zoom-out must keep the cursor world point stable; drift ${driftOut.toFixed(2)} tiles`);
        say("zoom focus", JSON.stringify({ driftIn: +driftIn.toFixed(2), driftOut: +driftOut.toFixed(2), zoomIn: focusInState.zoom }));

        // Smooth multi-step LOD zoom in and back out, with blank scans.
        await setPhase("zoom-lod");
        const lodStart = await readState();
        await page.mouse.move(focusClientX, focusClientY);
        for (let i = 0; i < 3; i++) { await page.mouse.wheel(0, -120); await page.waitForTimeout(90); }
        const lodPeakState = await waitZoomSettled();
        const lodBlankIn = await noteBlank("lod-zoom-in", await blankScan());
        if (profile.narrow) await screenshot(`${SHOT}-02-zoom-lod.png`);
        for (let i = 0; i < 3; i++) { await page.mouse.wheel(0, 120); await page.waitForTimeout(90); }
        await waitZoomSettled();
        const lodBlankOut = await noteBlank("lod-zoom-out", await blankScan());
        await closeEvents();
        await focusMap();
        await page.keyboard.press("1");
        await waitZoomPreset();
        await waitMapIdle();
        await waitStreamingSettled("after-zoom");
        record.zoomLod = { startZoom: lodStart.zoom, peakZoom: lodPeakState.zoom, blankIn: lodBlankIn, blankOut: lodBlankOut, intermediateFrames: null };
        say("zoom lod", JSON.stringify({ start: lodStart.zoom, peak: lodPeakState.zoom, blankIn: lodBlankIn, blankOut: lodBlankOut }));

        // ── 2. Unlimited travel in all four directions with real keys ──────
        async function travelLeg(name, key, count, { screenshotFile = null, midSample = false } = {}) {
            await closeEvents();
            await focusMap();
            await setPhase("pan");
            const before = await readState();
            let movingSnapshot = null;
            const midBlank = [];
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
                if (i === Math.floor(count * 0.25) || i === Math.floor(count * 0.5) || i === Math.floor(count * 0.8) || i === count - 1) {
                    const blank = await noteBlank(`${name}-mid-${i}`, await blankScan());
                    midBlank.push({ press: i + 1, ...blank });
                }
            }
            await waitMapIdle();
            await setPhase("settle");
            const settled = await waitStreamingSettled(name, LEG_SETTLE_TIMEOUT_MS);
            await closeEvents();
            await page.evaluate(() => window.scrollTo(0, 0)).catch(() => {});
            const after = await readState();
            const blank = await noteBlank(`${name}-settled`, await blankScan());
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
                midBlank, blank, screenshot: screenshotFile,
            };
            if (screenshotFile) await screenshot(screenshotFile);
            record.legs.push(leg);
            say("leg", name, JSON.stringify({ center: after.center, moved: Math.round(leg.movedTiles), settled: settled.settled, settleMs: settled.settleMs, durable: settled.durable, blank, midBlank }));
            return { after, settled, leg };
        }
        const east = await travelLeg("east", "d", 26, { screenshotFile: `${SHOT}-03-east-far-frontier.png`, midSample: true });
        await setPhase("pan");
        const north = await travelLeg("north", "w", 20, { screenshotFile: `${SHOT}-04-north-far-frontier.png` });
        const west = await travelLeg("west", "a", 46, { screenshotFile: `${SHOT}-05-west-far-frontier.png` });
        const south = await travelLeg("south", "s", 40, { screenshotFile: `${SHOT}-06-south-far-frontier.png` });
        check(east.after.center.x > initial.center.x + 200, "east travel must move more than 200 tiles east");
        check(north.after.center.y < initial.center.y - 150 && north.after.center.y < 0, "north travel must leave the founding rectangle northward");
        check(west.after.center.x < 0 && west.leg.movedTiles > 300, "west travel must cross zero into negative longitude");
        check(south.after.center.y > 250 && south.leg.movedTiles > 250, "south travel must move far south");
        check(Math.abs(south.after.center.x) < 500000 && Math.abs(south.after.center.y) < 500000, "camera must stay far inside the numeric safe guard, not at an edge");
        for (const leg of record.legs) {
            check(leg.settled, `${leg.name} leg must settle streaming and bakes`);
            check(leg.blank.black === 0 && leg.blank.white === 0, `${leg.name} leg must not show black or white blank canvas cells: ${JSON.stringify(leg.blank)}`);
            for (const sample of leg.midBlank) {
                check(sample.black === 0 && sample.white === 0, `${leg.name} mid-travel scan ${sample.press} must not show black or white cells: ${JSON.stringify(sample)}`);
            }
            check(leg.visibleBakes && leg.visibleBakes.pending === 0, `${leg.name} leg must have no pending visible bakes`);
            check(leg.streaming && leg.streaming.queue === 0 && leg.streaming.inFlight === 0, `${leg.name} leg must finish its work queue`);
            check(leg.streaming && leg.streaming.workersDisabled === false, `${leg.name} leg must keep the chunk worker active`);
        }
        check(record.movingPrefetch && record.movingPrefetch.aheadCount > 0 && record.movingPrefetch.velocity.x > 0
            && record.movingPrefetch.prefetchedVisual > 0,
            "moving east must prefetch ahead chunks in the movement direction: " + JSON.stringify(record.movingPrefetch));

        // Reverse over unloaded ground: no empty frame while chunks reload.
        await setPhase("pan");
        await closeEvents();
        await focusMap();
        const retraceBefore = await readState();
        const retraceStreamingBefore = await readStreaming();
        mergeLifecycle(retraceStreamingBefore);
        const retraceMid = [];
        for (let i = 0; i < 10; i++) {
            await page.keyboard.press("w");
            await page.waitForTimeout(55);
            if (i === 4 || i === 9) retraceMid.push({ press: i + 1, ...await noteBlank(`retrace-mid-${i}`, await blankScan()) });
        }
        await waitMapIdle();
        const retraceSettled = await waitStreamingSettled("retrace");
        const retraceAfter = await readState();
        const retraceBlank = await noteBlank("retrace-settled", await blankScan());
        record.retrace = {
            before: retraceBefore.center, after: retraceAfter.center,
            movedTiles: Math.hypot(retraceAfter.center.x - retraceBefore.center.x, retraceAfter.center.y - retraceBefore.center.y),
            durableHitsBefore: retraceStreamingBefore.metrics.durableHits,
            durableHitsAfter: retraceSettled.metrics?.durableHits ?? null,
            settled: retraceSettled.settled, midBlank: retraceMid, blank: retraceBlank,
        };
        check(record.retrace.movedTiles > 80, "reverse travel must move back over explored ground");
        check(record.retrace.settled, "streaming must settle after the reverse leg");
        check(retraceBlank.black === 0 && retraceBlank.white === 0, "reverse leg must not show black or white blank canvas cells: " + JSON.stringify(retraceBlank));
        for (const sample of retraceMid) {
            check(sample.black === 0 && sample.white === 0, "reverse mid-travel scan must not show black or white cells: " + JSON.stringify(sample));
        }
        say("retrace", JSON.stringify(record.retrace));

        record.workerChecksum = await workerChecksumCheck();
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
        const farCenter = retraceAfter.center;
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
        check(controlsVisible, "minimap canvas and both controls must be visible inside the viewport");
        if (profile.narrow) {
            check(touchTargets, `phone minimap toggle and home controls must be at least 44x44 CSS px: ${JSON.stringify(controlsBox)}`);
            check(canvasTarget, `phone minimap canvas must stay at least 98x98 CSS px: ${JSON.stringify(controlsBox.canvas)}`);
        }
        check(regionState.minimapView === "region" && record.minimap.toggleText === "LOCAL" && record.minimap.ariaPressed === "true",
            "REGION control must switch to the regional overview and update its label");
        check(projection?.mode === "region", "regional overview must drive the minimap projection");
        check(projection?.places > 0 && places.some(place => place.kind === "settlement"), "minimap overview must mark important places");
        check(regionCoversFar === true, "regional overview must cover the far camera and the known settlement together");
        check(minimapPixels.darkUnknown > 500 && minimapPixels.terrain > 100,
            "minimap must show surveyed terrain and hatched unknown regions: " + JSON.stringify(minimapPixels));
        await screenshot(`${SHOT}-07-region-overview.png`);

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
            await noteBlank("after-place-jump", await blankScan());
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
        await noteBlank("after-local-jump", await blankScan());
        if (profile.narrow) await screenshot(`${SHOT}-09-local-minimap.png`);

        // ── 4. Home controls return to the settlement from far away ──────────
        await setPhase("pan");
        await focusMap();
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
        await noteBlank("after-home-button", await blankScan());
        await screenshot(`${SHOT}-08-home-return.png`);

        await focusMap();
        await pressKeys("d", 42);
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
        await noteBlank("after-home-key", await blankScan());

        // ── 5. Final streaming/lifecycle evidence ───────────────────────────
        const finalStreaming = await readStreaming();
        mergeLifecycle(finalStreaming);
        const finalState = await readState();
        const finalBlank = await noteBlank("final", await blankScan());
        await setPhase("idle");
        const performance = await finishProbe();
        record.performance = performance;
        record.zoomLod.intermediateFrames = (performance.zoomSeries || []).filter(z => z > record.zoomLod.startZoom + 0.002 && z < record.zoomLod.peakZoom - 0.002).length;
        check(record.zoomLod.intermediateFrames >= 2, `zoom must pass through smooth intermediate LOD frames, saw ${record.zoomLod.intermediateFrames}`);
        record.finalState = { ...finalState, blank: finalBlank };
        record.lifecycle = {
            statesSeen: [...lifecycle.statesSeen].sort(),
            transitionsSeen: [...lifecycle.transitionsSeen].sort(),
            finalCounts: finalStreaming.counts,
            finalMetrics: finalStreaming.metrics,
            finalTotal: finalStreaming.total, finalDurable: finalStreaming.durable,
            finalWorkers: finalStreaming.workers, finalWorkersDisabled: finalStreaming.workersDisabled,
            pinned: finalStreaming.pinned,
            finalQueue: finalStreaming.queue, finalInFlight: finalStreaming.inFlight, finalLocalGenerating: finalStreaming.localGenerating,
            visibleBakes: finalStreaming.visibleBakes, allBakes: finalStreaming.allBakes,
        };
        const metrics = finalStreaming.metrics;
        check(finalStreaming.workersDisabled === false && finalStreaming.workers.some(worker => worker.ready),
            "the module chunk worker must be ready on the roaming profile");
        check(metrics.jobsDispatched > 0 && metrics.generated > 0, "worker jobs must generate open-field chunks off the main thread");
        check(metrics.generationFailures === 0 && metrics.queueDrops === 0, `streaming must have no failures or dropped queued work: ${JSON.stringify(metrics)}`);
        check(metrics.unloaded > 0 && metrics.durableWrites > 0 && metrics.durableHits > 0,
            `travel must unload old chunks into durable storage and reload without regeneration: ${JSON.stringify(metrics)}`);
        check(finalStreaming.queue === 0 && finalStreaming.inFlight === 0 && !finalStreaming.localGenerating, "streaming must finish with an empty queue and no in-flight work");
        check(finalStreaming.total <= finalStreaming.limits.records, `records ${finalStreaming.total} exceed limit ${finalStreaming.limits.records}`);
        check(finalStreaming.durable <= finalStreaming.limits.durable, `durable ${finalStreaming.durable} exceeds limit ${finalStreaming.limits.durable}`);
        const stickyActive = Object.values(finalStreaming.states || {}).filter(entry => entry.activeWanted && entry.state === "partial-simulated").length;
        check(stickyActive === 0, `no partial-simulated chunk may keep a sticky activeWanted flag; found ${stickyActive}`);
        check(finalStreaming.counts["loading"] === 0 && finalStreaming.counts["queued"] === 0 && finalStreaming.counts["generating"] === 0,
            "no chunk may remain loading, queued or generating after settling: " + JSON.stringify(finalStreaming.counts));
        for (const transition of ["generating>generated", "generated>loading", "loading>loaded", "loaded>active-simulated", "saved>durable"]) {
            check(lifecycle.transitionsSeen.has(transition), `lifecycle must observe transition ${transition}; saw ${[...lifecycle.transitionsSeen].sort().join(", ")}`);
        }
        check(lifecycle.transitionsSeen.has("unloading>saved") || lifecycle.transitionsSeen.has("unloading>durable"),
            "lifecycle must observe unloading into saved/durable storage");
        check(lifecycle.statesSeen.has("active-simulated") && lifecycle.statesSeen.has("partial-simulated") && lifecycle.statesSeen.has("durable"),
            "lifecycle must observe active, partial and durable chunk states: " + [...lifecycle.statesSeen].sort().join(", "));
        check(finalBlank.black === 0 && finalBlank.white === 0, "final canvas must not contain black or white blank cells: " + JSON.stringify(finalBlank));
        check(performance && performance.frames >= 120, `performance probe must measure enough frames, got ${performance?.frames}`);
        check(performance && performance.frameP95 <= BUDGET_P95_MS, `frame p95 must be <= ${BUDGET_P95_MS} ms, got ${performance?.frameP95}`);
        check(performance && performance.longTaskCount <= record.budget.longTasks, `long tasks must be <= ${record.budget.longTasks} on ${profile.name}, got ${performance?.longTaskCount}`);
    } else {
        // ── Forced chunk/worker failure with visible recovery ───────────────
        await setPhase("failure");
        const startStreaming = await readStreaming();
        mergeLifecycle(startStreaming);
        record.failure = {
            mode: SCENARIO.slice(5), start: { workers: startStreaming.workers, workersDisabled: startStreaming.workersDisabled, device: startStreaming.device },
            workerChecksum: null, cameraResponsive: null, settled: false, settleMs: null, trace: [], midBlank: [], blank: null,
            final: null, transitionsSeen: [], statesSeen: [],
        };
        say("failure start", JSON.stringify({ workers: startStreaming.workers, workersDisabled: startStreaming.workersDisabled, tier: startStreaming.device?.tier }));

        await closeEvents();
        await focusMap();
        const before = await readState();
        const midBlank = [];
        for (let i = 0; i < 26; i++) {
            await page.keyboard.press("d");
            await page.waitForTimeout(55);
            if (i % 4 === 3) {
                const snap = await readStreaming();
                mergeLifecycle(snap);
                record.failure.trace.push({
                    press: i + 1, queue: snap.queue, inFlight: snap.inFlight, localGenerating: snap.localGenerating,
                    workersDisabled: snap.workersDisabled, workers: snap.workers.length,
                    failed: snap.counts["failed-recoverable"], generating: snap.counts["generating"], generated: snap.metrics.generated,
                    failures: snap.metrics.generationFailures, recoveries: snap.metrics.recoveries, jobs: snap.metrics.jobsDispatched,
                });
            }
            if (i === 8 || i === 17 || i === 25) {
                midBlank.push({ press: i + 1, ...await noteBlank(`fail-${SCENARIO}-mid-${i}`, await blankScan()) });
            }
        }
        await waitMapIdle();
        const duringSnap = await readStreaming();
        mergeLifecycle(duringSnap);
        await screenshot(`${SCENARIO}-${SHOT}-02-during-recovery.png`);

        const recoveryStart = Date.now();
        let stable = 0, last = null, responsive = null, duringBlank = null;
        while (Date.now() - recoveryStart < 90000) {
            last = await readStreaming();
            mergeLifecycle(last);
            const active = last.queue > 0 || last.inFlight > 0 || last.localGenerating
                || last.counts["queued"] > 0 || last.counts["generating"] > 0 || last.counts["loading"] > 0
                || last.counts["failed-recoverable"] > 0 || (last.visibleBakes.total > 0 && last.visibleBakes.pending > 0);
            if (active && !responsive) {
                responsive = await checkCameraResponsiveness("during-recovery");
                await waitMapIdle();
                duringBlank = await noteBlank(`fail-${SCENARIO}-during-recovery`, await blankScan());
            }
            const settled = streamingSettled(last, true);
            stable = settled ? stable + 1 : 0;
            if (stable >= 2) break;
            await page.waitForTimeout(170);
        }
        const settledSnap = { ...(last || {}), settled: stable >= 2, settleMs: Date.now() - recoveryStart };
        await closeEvents();
        await waitMapIdle();
        const after = await readState();
        const blank = await noteBlank(`fail-${SCENARIO}-settled`, await blankScan());
        await screenshot(`${SCENARIO}-${SHOT}-03-recovered.png`);
        record.failure.workerChecksum = await workerChecksumCheck();
        record.failure.cameraResponsive = responsive;
        record.failure.settled = settledSnap.settled;
        record.failure.settleMs = settledSnap.settleMs;
        record.failure.midBlank = midBlank;
        record.failure.duringBlank = duringBlank;
        record.failure.blank = blank;
        record.failure.final = {
            counts: settledSnap.counts, queue: settledSnap.queue, inFlight: settledSnap.inFlight,
            localGenerating: settledSnap.localGenerating, workers: settledSnap.workers, workersDisabled: settledSnap.workersDisabled,
            metrics: settledSnap.metrics, durable: settledSnap.durable, total: settledSnap.total,
            visibleBakes: settledSnap.visibleBakes, allBakes: settledSnap.allBakes,
            centerBefore: before.center, centerAfter: after.center,
            movedTiles: Math.hypot(after.center.x - before.center.x, after.center.y - before.center.y),
            note: "The 26 key presses travel east; presses after recovery began add to movedTiles.",
        };
        // The simulation keeps running while the probe closes event cards and
        // takes the recovered screenshot, so a late prefetch can legitimately
        // start one more visual load. Settle once more after those steps and
        // validate the final counters on that quiet snapshot.
        const closingSettle = await waitStreamingSettled("after-recovery", 20000);
        record.failure.closingSettle = { settled: closingSettle.settled, settleMs: closingSettle.settleMs };
        const finalStreaming = closingSettle.counts ? closingSettle : await readStreaming();
        mergeLifecycle(finalStreaming);
        const finalState = await readState();
        const finalBlank = await noteBlank("final", await blankScan());
        await setPhase("idle");
        const performance = await finishProbe();
        record.performance = performance;
        record.finalState = { ...finalState, blank: finalBlank };
        record.lifecycle = {
            statesSeen: [...lifecycle.statesSeen].sort(),
            transitionsSeen: [...lifecycle.transitionsSeen].sort(),
            finalCounts: finalStreaming.counts,
            finalMetrics: finalStreaming.metrics,
            finalTotal: finalStreaming.total, finalDurable: finalStreaming.durable,
            finalWorkers: finalStreaming.workers, finalWorkersDisabled: finalStreaming.workersDisabled,
            pinned: finalStreaming.pinned,
            finalQueue: finalStreaming.queue, finalInFlight: finalStreaming.inFlight, finalLocalGenerating: finalStreaming.localGenerating,
            visibleBakes: finalStreaming.visibleBakes, allBakes: finalStreaming.allBakes,
        };
        record.failure.statesSeen = [...lifecycle.statesSeen].sort();
        record.failure.transitionsSeen = [...lifecycle.transitionsSeen].sort();
        const metrics = finalStreaming.metrics;
        const finalCounts = finalStreaming.counts;
        check(settledSnap.settled, `forced ${record.failure.mode} failure must settle with all chunks recovered; counts ${JSON.stringify(finalCounts)}`);
        check(finalStreaming.workersDisabled === true && finalStreaming.workers.length === 0,
            `forced ${record.failure.mode} failure must disable the broken worker path: workers ${JSON.stringify(finalStreaming.workers)} disabled=${finalStreaming.workersDisabled}`);
        check(finalCounts["failed-recoverable"] === 0 && finalCounts["generating"] === 0 && finalCounts["queued"] === 0 && finalCounts["loading"] === 0,
            `no chunk may remain failed, generating, queued or loading after recovery: ${JSON.stringify(finalCounts)}`);
        check(metrics.generated >= 2, `chunks must still generate through recovery, got ${metrics.generated}`);
        // A blocked worker falls back to the time-sliced local builder; during
        // fast travel that slower builder is allowed to drop the lowest-priority
        // queued requests at the bounded queue (queueDrops), and the planner
        // re-requests them. What matters is that the visible work settles with
        // no failed, generating, queued or loading chunk left behind.
        if (record.failure.mode === "block") {
            check(metrics.jobsDispatched === 0, `a blocked worker script must never dispatch a job, got ${metrics.jobsDispatched}`);
            check(metrics.generationFailures === 0, `a blocked worker script must fall back without job failures, got ${metrics.generationFailures}`);
        } else {
            check(metrics.generationFailures >= 1 && metrics.recoveries >= 1,
                `a ${record.failure.mode} worker must record at least one recoverable failure: ${JSON.stringify({ failures: metrics.generationFailures, recoveries: metrics.recoveries })}`);
            check(lifecycle.statesSeen.has("failed-recoverable"), "the failed chunk must enter failed-recoverable before recovery");
            check(lifecycle.transitionsSeen.has("generating>failed-recoverable"), "lifecycle must record generating>failed-recoverable: " + [...lifecycle.transitionsSeen].sort().join(", "));
            check(lifecycle.transitionsSeen.has("failed-recoverable>queued") || lifecycle.transitionsSeen.has("failed-recoverable>loading"),
                "lifecycle must record the failed-recoverable retry transition");
            if (record.failure.mode === "error") {
                check(metrics.jobsDispatched <= Math.max(1, Number(settledSnap.device?.workerCount) || 1),
                    `the corrupted worker must be retired after its first error instead of retrying on it: jobs ${metrics.jobsDispatched}`);
            }
        }
        check(lifecycle.transitionsSeen.has("generating>generated") && lifecycle.transitionsSeen.has("loading>loaded"),
            "recovered chunks must complete generation and load: " + [...lifecycle.transitionsSeen].sort().join(", "));
        check(responsive && responsive.movedTiles > 5, `the camera must stay usable during recovery: ${JSON.stringify(responsive)}`);
        check(record.failure.workerChecksum?.found === true && record.failure.workerChecksum.match === true,
            "locally recovered chunks must match the synchronous deterministic generator: " + JSON.stringify(record.failure.workerChecksum));
        for (const sample of [record.failure.duringBlank, ...record.failure.midBlank, blank, finalBlank].filter(Boolean)) {
            check(sample.black === 0 && sample.white === 0, `failure/recovery canvas scan must not show black or white cells: ${JSON.stringify(sample)}`);
        }
        const opaqueScans = [record.failure.duringBlank, ...record.failure.midBlank, blank, finalBlank].filter(Boolean).map(sample => Number(sample.opaque) || 0);
        check(Math.max(...opaqueScans) > 0, `recovery must leave visible terrain on the canvas: ${JSON.stringify(opaqueScans)}`);
        check(performance && performance.frames >= 60, `performance probe must measure enough frames, got ${performance?.frames}`);
        check(performance && performance.frameP95 <= BUDGET_P95_MS, `frame p95 must be <= ${BUDGET_P95_MS} ms, got ${performance?.frameP95}`);
        check(performance && performance.longTaskCount <= record.budget.longTasks, `long tasks must be <= ${record.budget.longTasks} on ${profile.name}, got ${performance?.longTaskCount}`);
    }

    record.flicker = {
        samples: blankSamples.length,
        blackCells: blankSamples.reduce((sum, sample) => sum + (Number(sample.black) || 0), 0),
        whiteCells: blankSamples.reduce((sum, sample) => sum + (Number(sample.white) || 0), 0),
        minOpaque: Math.min(...blankSamples.map(sample => Number(sample.opaque) || 0)),
        maxOpaque: Math.max(...blankSamples.map(sample => Number(sample.opaque) || 0)),
        labels: blankSamples.map(sample => sample.label),
    };
    check(record.flicker.blackCells === 0, `no canvas sample may contain black cells: ${record.flicker.blackCells}`);
    check(record.flicker.whiteCells === 0, `no canvas sample may contain white cells: ${record.flicker.whiteCells}`);
    check(pageErrors.length === 0, "page errors: " + JSON.stringify(pageErrors));
    check(consoleErrors.length === 0, "console errors: " + JSON.stringify(consoleErrors));
    if (LIVE_BASE) {
        record.servedAfter = await fetch(`${baseUrl}/version.json?after=${Date.now()}`, { cache: "no-store" }).then(response => response.json());
        check(record.servedAfter?.commit === APP_COMMIT && record.servedAfter?.version === VERSION,
            `live host changed during proof: start ${APP_COMMIT}/${VERSION}, end ${record.servedAfter?.commit}/${record.servedAfter?.version}`);
    }
    record.ok = failures.length === 0;
    const metrics = record.lifecycle?.finalMetrics || {};
    record.checks = {
        legs: record.legs.map(leg => ({ name: leg.name, movedTiles: Math.round(leg.movedTiles), center: leg.after.center })),
        workerJobs: metrics.jobsDispatched, generated: metrics.generated, unloaded: metrics.unloaded,
        durableWrites: metrics.durableWrites, durableHits: metrics.durableHits,
        statesSeen: record.lifecycle?.statesSeen,
        frameP95: record.performance?.frameP95, longTasks: record.performance?.longTaskCount,
        failureMode: record.failure?.mode || null, failureSettled: record.failure?.settled ?? null,
    };
    await writeFile(resolve(OUT, `${SCENARIO}.json`), JSON.stringify(record, null, 2));
    console.log("RESULT", JSON.stringify({
        ok: record.ok, scenario: SCENARIO, failures, frames: record.performance?.frames,
        frameP95: record.performance?.frameP95, frameMax: record.performance?.frameMax, longTasks: record.performance?.longTaskCount,
        zoomIn: record.zoomFocus ? +record.zoomFocus.driftInTiles.toFixed(3) : null,
        zoomOut: record.zoomFocus ? +record.zoomFocus.driftOutTiles.toFixed(3) : null,
        zoomLodFrames: record.zoomLod?.intermediateFrames ?? null,
        legs: record.checks.legs,
        flicker: record.flicker ? { samples: record.flicker.samples, black: record.flicker.blackCells, white: record.flicker.whiteCells, minOpaque: record.flicker.minOpaque } : null,
        failure: record.failure ? { mode: record.failure.mode, settled: record.failure.settled, workersDisabled: record.failure.final?.workersDisabled, jobs: record.failure.final?.metrics?.jobsDispatched, failures: record.failure.final?.metrics?.generationFailures, recoveries: record.failure.final?.metrics?.recoveries, generated: record.failure.final?.metrics?.generated, moved: Math.round(record.failure.cameraResponsive?.movedTiles || 0), counts: record.failure.final?.counts } : null,
        metrics: { generated: metrics.generated, unloaded: metrics.unloaded, durableWrites: metrics.durableWrites, durableHits: metrics.durableHits },
        pageErrors, consoleErrors,
    }, null, 2));
    if (failures.length) process.exitCode = 1;
} catch (error) {
    record.error = String(error?.stack || error);
    record.pageErrors = pageErrors;
    record.consoleErrors = consoleErrors;
    record.ok = false;
    await writeFile(resolve(OUT, `${SCENARIO}.json`), JSON.stringify(record, null, 2)).catch(() => {});
    console.error("PLAYTEST_ERROR", error);
    process.exitCode = 1;
} finally {
    await browser.close().catch(() => {});
    if (server) await new Promise(done => server.close(done));
}
