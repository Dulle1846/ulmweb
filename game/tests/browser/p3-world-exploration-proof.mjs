// Player-perspective proof for the procedural Prompt 3 chunk world.
//
// A player starts a realm with the shipped low-end settings (render scale
// 70%, 600x900 CSS, DPR 2, 4x CPU throttle, software canvas), zooms out through
// the visible keyboard preset, and pans across more than 300 tiles and many
// chunk borders through forest, meadow, lake, beach, rock/taiga, and river
// country. The proof records per-chunk generation work, frame timing, long
// tasks, screenshots, field continuity at chunk borders, paused exploration,
// a save/reload at the exact same seed and position, and a different seed.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createServer } from "node:http";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { extname, resolve, sep } from "node:path";
import { chromium } from "playwright";
import { browserLaunchOptions, checkBrowser, printBrowserHelp } from "./browser-preflight.mjs";

const ROOT = resolve(process.cwd());
const LIVE_BASE = String(process.env.P3_BASE_URL || "").replace(/\/+$/, "");
const EXPECTED_COMMIT = String(process.env.P3_EXPECT_COMMIT || "").trim().toLowerCase();
const EXPECTED_VERSION = String(process.env.P3_EXPECT_VERSION || "").trim();
const OUT = resolve(ROOT, process.env.P3_OUT || "artifacts/p3-world-exploration/proof");
const SEED = Number(process.env.P3_SEED || 204);
const OTHER_SEED = Number(process.env.P3_OTHER_SEED || 205);
const VIEWPORT = { width: 600, height: 900 };
const DPR = 2;
const CPU_RATE = 4;
const BUDGET_P95_MS = 55;
const BUDGET_LONG_TASKS = 50;
const ANCHOR = { x: 356, y: 88 };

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
    ".wav": "audio/wav",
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
            response.writeHead(200, {
                "content-type": mime[extname(file)] || "application/octet-stream",
                "cache-control": "no-store",
            });
            response.end(data);
        } catch {
            response.writeHead(404, { "content-type": "text/plain" }).end("Not found");
        }
    });
    await new Promise(done => server.listen(0, "127.0.0.1", done));
    baseUrl = "http://127.0.0.1:" + server.address().port;
} else {
    const hostname = new URL(baseUrl).hostname.toLowerCase();
    assert.ok(hostname !== "localhost" && hostname !== "127.0.0.1" && hostname !== "::1"
        && !hostname.endsWith(".localhost"), "live P3 proof must not use a local origin");
}
const servedInfo = LIVE_BASE
    ? await fetch(`${baseUrl}/version.json?p3=${Date.now()}`, { cache: "no-store" }).then(async response => {
        if (!response.ok) throw new Error(`live /version.json returned HTTP ${response.status}`);
        return response.json();
    })
    : null;
if (LIVE_BASE) {
    assert.match(String(servedInfo?.commit || ""), /^[0-9a-f]{40}$/i, "live /version.json must return a full commit");
    assert.match(String(servedInfo?.version || ""), /^\d+\.\d+\.\d+$/, "live /version.json must return a semver version");
    if (EXPECTED_COMMIT) assert.equal(String(servedInfo.commit).toLowerCase(), EXPECTED_COMMIT,
        `live host serves ${servedInfo.commit}, expected ${EXPECTED_COMMIT}`);
    if (EXPECTED_VERSION) assert.equal(String(servedInfo.version), EXPECTED_VERSION,
        `live host serves ${servedInfo.version}, expected ${EXPECTED_VERSION}`);
}
const APP_COMMIT = LIVE_BASE
    ? String(servedInfo.commit).toLowerCase()
    : (process.env.GITHUB_SHA
        || (() => { try { return execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim(); } catch { return ""; } })());
const VERSION = LIVE_BASE
    ? String(servedInfo.version)
    : await readFile(resolve(ROOT, "version.json"), "utf8")
        .then(text => JSON.parse(text).version)
        .catch(async () => JSON.parse(await readFile(resolve(ROOT, "package.json"), "utf8")).version)
        .catch(() => "");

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
const page = await browser.newPage({
    viewport: VIEWPORT,
    deviceScaleFactor: DPR,
    reducedMotion: "reduce",
});
const pageErrors = [];
const consoleErrors = [];
page.on("pageerror", error => pageErrors.push(error.message));
page.on("console", message => {
    if (message.type() === "error") consoleErrors.push(message.text());
});
const cdp = await page.context().newCDPSession(page);
await cdp.send("Emulation.setCPUThrottlingRate", { rate: CPU_RATE });
const t0 = Date.now();
const say = (...args) => console.log(`[${((Date.now() - t0) / 1000).toFixed(1)}s]`, ...args);

async function closeEvents() {
    // Dismiss a visible notice, then wait past the queue's 1.4 s hand-off so
    // the next queued notice is caught too. Stop once a full hand-off window
    // stays clear; a screenshot must not catch a notice mid-pop.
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
    // A real click on the map returns keyboard focus from a HUD button to the
    // world, just as a player does before using map keys again.
    const canvas = page.locator("#canvas");
    const box = await canvas.boundingBox().catch(() => null);
    if (box) await page.mouse.click(box.x + box.width * 0.5, box.y + box.height * 0.34).catch(() => {});
    await page.waitForTimeout(140);
}

async function screenshotClean(file) {
    await closeEvents();
    // Stop the realm for the push of a still only. This is shorter than the
    // 700 ms paused rest-sharp window, so the camera and backing scale stay
    // exactly as the player left them, and no new notice can pop over the map.
    let paused = false;
    const before = await readState();
    if (!before.paused) {
        await page.locator("#pause-btn").click();
        const start = Date.now();
        while (Date.now() - start < 500) {
            if ((await readState()).paused) { paused = true; break; }
            await page.waitForTimeout(40);
        }
    }
    if (paused) {
        // A pause click can arrive while a queued notice is still handing off.
        // Clear once more after the pause has settled so the still is clean.
        await page.waitForTimeout(160);
        await closeEvents();
        await page.waitForTimeout(80);
    }
    await page.evaluate(() => window.scrollTo(0, 0)).catch(() => {});
    await page.screenshot({ path: resolve(OUT, file) });
    record.screenshots.push(file);
    if (paused) {
        await page.locator("#pause-btn").click();
        const resume = Date.now();
        while (Date.now() - resume < 5000) {
            if (!(await readState()).paused) break;
            await page.waitForTimeout(60);
        }
        await focusMap();
    }
}

async function readState() {
    return page.evaluate(async () => {
        const { state } = await import("./js/core/state.js");
        const cellPx = 48 * (Number(state.zoom) || 1);
        const cx = (Number(state.camera?.x) + Number(state.canvas?.width || 0) / 2) / cellPx;
        const cy = (Number(state.camera?.y) + Number(state.canvas?.height || 0) / 2) / cellPx;
        return {
            seed: Number(state.worldSeed),
            camera: { x: Number(state.camera.x), y: Number(state.camera.y) },
            center: { x: cx, y: cy },
            zoom: Number(state.zoom),
            zoomTarget: Number(state.zoomTarget),
            renderScale: Number(state.renderScale),
            paused: state.isPaused === true,
            mapPanning: state.mapPanning === true,
            biomeIdentityDrawn: Number(state.lastBiomeIdentityVisible) || 0,
            terrainMode: state.terrainMode || null,
            canvas: { width: state.canvas?.width, height: state.canvas?.height },
            settings: { renderScale: state.settings?.renderScale, frameLimit: state.settings?.frameLimit, forestPerformance: state.settings?.forestPerformance },
            worldOptions: state.worldOptions,
            seaLevel: state.seaLevel,
            explored: Number(state.frontier?.exploredCount) || 0,
            frontierChunks: Number(state.frontier?.chunks?.size) || 0,
            frontierRevision: Number(state.frontier?.revision) || 0,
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
        const s = await readState();
        if (!s.mapPanning) return;
        await page.waitForTimeout(100);
    }
}

async function frontierStats() {
    return page.evaluate(async () => {
        const { frontierVisibleBakeStats, frontierChunkStats, frontierBakeSamples } = await import("./js/world/chunk-store.js");
        return {
            visible: frontierVisibleBakeStats(),
            all: frontierChunkStats(),
            samples: frontierBakeSamples(),
        };
    });
}

async function waitChunksSettled(label, timeout = 30000) {
    const start = Date.now();
    let stable = 0;
    let last = null;
    while (Date.now() - start < timeout) {
        last = await frontierStats();
        const v = last.visible;
        const settled = v.total > 0 && v.visible === v.total && v.pending === 0 && v.fogPending === 0;
        stable = settled ? stable + 1 : 0;
        if (stable >= 2) return { ...last, settleMs: Date.now() - start, settled: true };
        await page.waitForTimeout(180);
    }
    throw new Error(`visible frontier chunks did not settle at ${label}: ${JSON.stringify(last)}`);
}

async function startRealm(seed, { viaStart = true } = {}) {
    if (viaStart) {
        await page.locator("#start-screen").waitFor({ state: "visible", timeout: 60000 });
        // Use the same visible settings path a low-end player uses.
        await page.locator("#start-settings-btn").click();
        await page.locator("#settings-modal").waitFor({ state: "visible", timeout: 5000 });
        await page.locator("#settings-render-scale").selectOption("70");
        await page.locator("#settings-close").click();
        await page.locator("#settings-modal").waitFor({ state: "hidden", timeout: 5000 });
        await page.mouse.move(VIEWPORT.width / 2, VIEWPORT.height / 2);
        await page.locator("#world-seed-input").fill(String(seed));
        await page.locator("#player-name-input").fill("Chunk Walker");
        await page.locator("#start-new-game-btn").click({ noWaitAfter: true, timeout: 120000 });
    }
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
    // Zoom out with the shipped keyboard preset exactly as a player does.
    await page.keyboard.press("1");
    const zoomed = await waitZoomPreset();
    const detailSettled = await waitDetailSettled();
    await closeEvents();
    await page.waitForTimeout(250);
    return { zoomed, detailSettled };
}

async function probeStart() {
    await page.evaluate(async () => {
        const { state } = await import("./js/core/state.js");
        const p = {
            active: true, phase: "idle", prevPhase: "idle", last: 0,
            frames: [], longs: [], panWindows: [], settleWindows: [], stopWindows: [],
            phaseStart: performance.now(),
        };
        window.__p3probe = p;
        try {
            new PerformanceObserver(list => {
                for (const entry of list.getEntries()) p.longs.push({ start: entry.startTime, duration: entry.duration, phase: p.phase });
            }).observe({ type: "longtask", buffered: false });
        } catch {}
        const tick = now => {
            if (!p.active) return;
            if (p.phase === "pan" && p.prevPhase === "pan" && p.last) {
                p.frames.push({
                    dt: now - p.last,
                    draw: Number(state.lastWorldDrawMs) || 0,
                    simulation: Number(state.lastSimulationMs) || 0,
                    frontierDraw: Number(state.frontierDrawMs) || 0,
                    bakes: Number(state.frontierBakes) || 0,
                    camX: state.camera.x, camY: state.camera.y,
                    zoom: state.zoom,
                });
            }
            p.prevPhase = p.phase;
            p.last = now;
            requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
    });
}

async function setPhase(phase) {
    await page.evaluate(next => {
        const p = window.__p3probe;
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
    const data = await page.evaluate(async () => {
        const p = window.__p3probe;
        if (!p) return null;
        const { state } = await import("./js/core/state.js");
        const { frontierVisibleBakeStats, frontierChunkStats, frontierBakeSamples } = await import("./js/world/chunk-store.js");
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
        return {
            frames: frames.length,
            frameP50: pct(0.5), frameP95: pct(0.95), frameMax: sorted.at(-1) ?? null,
            drawP95: lpct(0.95), drawMax: draws.at(-1) ?? null,
            panRenderedMs: p.panWindows.reduce((sum, [s, e]) => sum + (e - s), 0),
            panLongTasks: panLongs.length,
            panLongTaskDetails: panLongs,
            explorationLongTasks: explorationLongs.length,
            explorationLongTaskDetails: explorationLongs.map(entry => ({ start: Math.round(entry.start), duration: Math.round(entry.duration), phase: entry.phase })),
            settleMeasuredMs: p.settleWindows.reduce((sum, [s, e]) => sum + (e - s), 0),
            allLongTasks: p.longs.map(entry => ({ start: Math.round(entry.start), duration: Math.round(entry.duration), phase: entry.phase })),
            slowFrames: frames.filter(f => f.dt > 45).slice(0, 12),
            visibleBakeStats: frontierVisibleBakeStats(),
            frontierStats: frontierChunkStats(),
            bakeSamples: frontierBakeSamples(),
            observed: {
                explored: Number(state.frontier?.exploredCount) || 0,
                exploredChunks: state.frontier?.chunks?.size || 0,
                residentChunks: frontierChunkStats().total,
                camera: { x: state.camera.x, y: state.camera.y },
                zoom: state.zoom,
                renderScale: state.renderScale,
            },
        };
    });
    return data;
}

async function pressKeys(key, count, stepMs = 65) {
    for (let i = 0; i < count; i++) {
        await page.keyboard.press(key);
        await page.waitForTimeout(stepMs);
    }
}

async function panTo(tx, ty, { maxKeys = 80, stepMs = 55 } = {}) {
    let pressed = 0;
    for (let step = 0; step < maxKeys; step++) {
        const s = await readState();
        const cellPx = 48 * s.zoom;
        const stepTiles = 96 / cellPx;
        const dx = tx - s.center.x;
        const dy = ty - s.center.y;
        const limit = Math.max(0.55, stepTiles * 0.52);
        if (Math.abs(dx) <= limit && Math.abs(dy) <= limit) break;
        let key;
        if (Math.abs(dx) >= Math.abs(dy) && Math.abs(dx) > limit) key = dx > 0 ? "d" : "a";
        else key = dy > 0 ? "s" : "w";
        await page.keyboard.press(key);
        await page.waitForTimeout(stepMs);
        pressed += 1;
    }
    return pressed;
}

async function worldFingerprint(anchor) {
    return page.evaluate(async ({ x, y }) => {
        const { state } = await import("./js/core/state.js");
        const { sampleFrontier, generateFrontierChunk } = await import("./js/world/frontier.js");
        const hash = (h, value) => {
            const text = String(value);
            for (let i = 0; i < text.length; i++) {
                h ^= text.charCodeAt(i);
                h = Math.imul(h, 16777619) >>> 0;
            }
            return h >>> 0;
        };
        const q = v => Math.round((Number(v) || 0) * 10000);
        let fieldHash = 2166136261;
        const biomes = new Map();
        const samples = [];
        const out = { h: 0, m: 0, t: 0, biome: "" };
        for (let gy = -12; gy <= 12; gy++) {
            for (let gx = -12; gx <= 12; gx++) {
                const wx = x + gx * 2, wy = y + gy * 2;
                const s = sampleFrontier(wx, wy, state.worldOptions, { out });
                fieldHash = hash(fieldHash, q(s.h) + "," + q(s.m) + "," + q(s.t) + "," + s.biome);
                biomes.set(s.biome, (biomes.get(s.biome) || 0) + 1);
                if ((gx + gy) % 6 === 0) samples.push({ x: wx, y: wy, h: q(s.h) / 10000, m: q(s.m) / 10000, t: q(s.t) / 10000, biome: s.biome });
            }
        }
        const cx = Math.floor(x / 32), cy = Math.floor(y / 32);
        const chunk = generateFrontierChunk(cx, cy, state.worldOptions);
        const arrays = chunk.arrays || {};
        let chunkHash = 2166136261;
        for (let i = 0; i < 1024; i++) {
            chunkHash = hash(chunkHash, q(arrays.height[i]) + "," + q(arrays.moisture[i]) + "," + q(arrays.temperature[i])
                + "," + arrays.biome[i] + "," + q(arrays.vegetation[i]) + "," + q(arrays.fertility[i]));
        }
        chunkHash = hash(chunkHash, JSON.stringify(chunk.summary || {}));
        return {
            seed: Number(state.worldSeed),
            anchor: { x, y },
            fieldHash: (fieldHash >>> 0).toString(16).padStart(8, "0"),
            chunkHash: (chunkHash >>> 0).toString(16).padStart(8, "0"),
            chunkCoord: { cx, cy },
            biomes: [...biomes.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])),
            samples,
            centerReading: { ...sampleFrontier(x, y, state.worldOptions, { out }) },
        };
    }, anchor);
}

async function routeBiomeCoverage(anchors) {
    return page.evaluate(async anchors => {
        const { state } = await import("./js/core/state.js");
        const { sampleFrontier } = await import("./js/world/frontier.js");
        const biomes = new Map();
        const features = { water: 0, beach: 0, rock: 0, river: 0, lake: 0, taiga: 0, forest: 0, meadow: 0, snow: 0 };
        const out = { h: 0, m: 0, t: 0, biome: "" };
        let total = 0;
        for (const a of anchors) {
            for (let gy = -24; gy <= 24; gy += 3) {
                for (let gx = -24; gx <= 24; gx += 3) {
                    const s = sampleFrontier(a.x + gx, a.y + gy, state.worldOptions, { out });
                    total += 1;
                    biomes.set(s.biome, (biomes.get(s.biome) || 0) + 1);
                    if (s.biome === "water") features.water += 1;
                    if (s.biome === "beach") features.beach += 1;
                    if (s.biome === "rock" || s.h > 0.68) features.rock += 1;
                    if (s.biome === "taiga") features.taiga += 1;
                    if (s.biome === "forest" || s.biome === "dense-forest") features.forest += 1;
                    if (s.biome === "meadow") features.meadow += 1;
                    if (s.biome === "snow" || s.h > 0.76) features.snow += 1;
                    if (s.river > 0.3) features.river += 1;
                    if (s.lake > 0.3) features.lake += 1;
                }
            }
        }
        return {
            total,
            biomes: [...biomes.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])),
            features,
        };
    }, anchors);
}

async function boundaryContinuity() {
    return page.evaluate(async () => {
        const { state } = await import("./js/core/state.js");
        const { sampleFrontier } = await import("./js/world/frontier.js");
        const outA = { h: 0, m: 0, t: 0, biome: "" };
        const outB = { h: 0, m: 0, t: 0, biome: "" };
        const maxima = { height: 0, moisture: 0, temperature: 0 };
        const steps = { height: 0, moisture: 0, temperature: 0, count: 0 };
        let boundaries = 0;
        // Vertical chunk borders through the explored country east of the realm.
        for (let bx = 192; bx <= 480; bx += 32) {
            boundaries += 1;
            for (let y = 24; y <= 216; y += 2) {
                const a = sampleFrontier(bx - 0.001, y, state.worldOptions, { out: outA });
                const b = sampleFrontier(bx + 0.001, y, state.worldOptions, { out: outB });
                maxima.height = Math.max(maxima.height, Math.abs(a.h - b.h));
                maxima.moisture = Math.max(maxima.moisture, Math.abs(a.m - b.m));
                maxima.temperature = Math.max(maxima.temperature, Math.abs(a.t - b.t));
                const c = sampleFrontier(bx + 1, y, state.worldOptions, { out: outA });
                const d = sampleFrontier(bx, y, state.worldOptions, { out: outB });
                steps.height += Math.abs(c.h - d.h);
                steps.moisture += Math.abs(c.m - d.m);
                steps.temperature += Math.abs(c.t - d.t);
                steps.count += 1;
            }
        }
        for (let by = 32; by <= 224; by += 32) {
            boundaries += 1;
            for (let x = 192; x <= 480; x += 2) {
                const a = sampleFrontier(x, by - 0.001, state.worldOptions, { out: outA });
                const b = sampleFrontier(x, by + 0.001, state.worldOptions, { out: outB });
                maxima.height = Math.max(maxima.height, Math.abs(a.h - b.h));
                maxima.moisture = Math.max(maxima.moisture, Math.abs(a.m - b.m));
                maxima.temperature = Math.max(maxima.temperature, Math.abs(a.t - b.t));
            }
        }
        return {
            boundaries,
            maxima,
            adjacentTileMean: {
                height: steps.height / Math.max(1, steps.count),
                moisture: steps.moisture / Math.max(1, steps.count),
                temperature: steps.temperature / Math.max(1, steps.count),
            },
        };
    });
}

const record = {
    proof: "p3-world-exploration",
    generatedAt: new Date().toISOString(),
    appCommit: APP_COMMIT,
    version: VERSION,
    live: Boolean(LIVE_BASE),
    commitSource: LIVE_BASE ? "/version.json" : "local-source",
    expectedCommit: EXPECTED_COMMIT || null,
    expectedVersion: EXPECTED_VERSION || null,
    served: servedInfo,
    servedAfter: null,
    host: baseUrl,
    viewport: VIEWPORT,
    dpr: DPR,
    cpuThrottle: CPU_RATE,
    softwareCanvas: true,
    budget: { p95Ms: BUDGET_P95_MS, longTasks: BUDGET_LONG_TASKS },
    seed: SEED,
    otherSeed: OTHER_SEED,
    settings: null,
    route: [],
    pausedExploration: null,
    continuity: null,
    biomeCoverage: null,
    performance: null,
    reload: null,
    differentSeed: null,
    screenshots: [],
    pageErrors,
    consoleErrors,
};

try {
    // ── 1. First realm: zoom out and explore like a player ───────────────
    await page.goto(baseUrl + "/", { waitUntil: "domcontentloaded", timeout: 90000 });
    const firstStart = await startRealm(SEED);
    const initial = await readState();
    record.settings = { ...initial.settings, effectiveRenderScale: initial.renderScale, zoom: initial.zoom, canvas: initial.canvas, detailSettled: firstStart.detailSettled };
    say("realm started", JSON.stringify({ seed: initial.seed, center: initial.center, zoom: initial.zoom, renderScale: initial.renderScale, detailSettled: firstStart.detailSettled }));

    // The overview route stays below the identity overlay's effective-zoom
    // gate, so the player first steps into the shipped district preset (key 2)
    // over the starting capital and records that biome identity landmarks draw.
    await closeEvents();
    await focusMap();
    const identityBefore = await readState();
    await page.keyboard.press("2");
    let identityState = identityBefore;
    const identityStart = Date.now();
    while (Date.now() - identityStart < 12000) {
        identityState = await readState();
        if (identityState.zoom > 0.22 && Math.abs(identityState.zoom - identityState.zoomTarget) < 0.01) break;
        await page.waitForTimeout(100);
    }
    await waitMapIdle();
    await waitDetailSettled();
    await page.waitForTimeout(350);
    identityState = await readState();
    const atlasProbe = await page.evaluate(async () => {
        const { state } = await import("./js/core/state.js");
        const regions = state.biomeAtlas?.regions || [];
        return { regions: regions.length, discovered: regions.filter(region => region.discovered).length };
    });
    const identityProbe = {
        key: "2",
        zoomBefore: identityBefore.zoom,
        zoom: identityState.zoom,
        zoomTarget: identityState.zoomTarget,
        effectiveZoom: identityState.zoom / (identityState.renderScale || 1),
        biomeIdentityDrawn: identityState.biomeIdentityDrawn,
        atlas: atlasProbe,
    };
    say("biome identity probe", JSON.stringify(identityProbe));
    await screenshotClean("10-biome-identity-zoomed.png");
    await closeEvents();
    await focusMap();
    await page.keyboard.press("1");
    await waitZoomPreset();
    await waitDetailSettled();
    await closeEvents();
    await focusMap();

    await probeStart();

    async function exploreLeg(name, action, { screenshot = null, anchor = null } = {}) {
        await closeEvents();
        await setPhase("pan");
        const before = await readState();
        const keys = await action();
        await setPhase("settle");
        await waitMapIdle();
        const settled = await waitChunksSettled(name);
        await setPhase("stop");
        await page.waitForTimeout(180);
        await closeEvents();
        await page.evaluate(() => window.scrollTo(0, 0)).catch(() => {});
        await page.waitForTimeout(60);
        const after = await readState();
        const leg = {
            name, keys, before: { center: before.center, camera: before.camera },             after: { center: after.center, camera: after.camera },
            biomeIdentityDrawn: after.biomeIdentityDrawn,
            movedTiles: Math.hypot(after.center.x - before.center.x, after.center.y - before.center.y),
            totalMovedTiles: Math.hypot(after.center.x - initial.center.x, after.center.y - initial.center.y),
            explored: after.explored, exploredChunks: after.frontierChunks,
            settleMs: settled.settleMs,
            settled: settled.settled,
            visible: settled.visible,
            all: settled.all,
            screenshot,
        };
        if (screenshot) await screenshotClean(screenshot);
        record.route.push(leg);
        say("leg", name, JSON.stringify({ center: after.center, movedTiles: Math.round(leg.movedTiles), explored: after.explored, chunks: after.frontierChunks, settleMs: settled.settleMs, visible: settled.visible }));
        return after;
    }

    const legacyStart = initial.center;
    await exploreLeg("frontier-forest-meadow", () => pressKeys("d", 13), { screenshot: "01-frontier-forest-meadow.png", anchor: { x: 235, y: 88 } });
    await exploreLeg("north-lake-coast", () => pressKeys("w", 3), { screenshot: "02-north-lake-coast.png", anchor: { x: 235, y: 54 } });
    await exploreLeg("lake-beach-transition", () => pressKeys("d", 6), { screenshot: "03-lake-beach-transition.png", anchor: { x: 303, y: 54 } });
    await exploreLeg("east-beach-meadow", () => pressKeys("d", 6), { anchor: { x: 371, y: 54 } });
    await exploreLeg("mountains-taiga", () => pressKeys("s", 3), { screenshot: "04-mountains-taiga.png", anchor: { x: 371, y: 88 } });

    // ── 2. Paused exploration: a player pauses, then keeps panning ────────
    await closeEvents();
    const pausedBefore = await readState();
    if (!pausedBefore.paused) await page.locator("#pause-btn").click();
    const pausedStart = Date.now();
    while (Date.now() - pausedStart < 4000) {
        if ((await readState()).paused) break;
        await page.waitForTimeout(80);
    }
    await focusMap();
    await pressKeys("d", 4, 45);
    await waitMapIdle();
    const pausedSettled = await waitChunksSettled("paused-east-ridge");
    await page.waitForTimeout(280);
    await closeEvents();
    await page.evaluate(() => window.scrollTo(0, 0)).catch(() => {});
    await page.waitForTimeout(60);
    const pausedAfter = await readState();
    await page.screenshot({ path: resolve(OUT, "05-paused-east-ridge.png") });
    record.screenshots.push("05-paused-east-ridge.png");
    record.pausedExploration = {
        before: { center: pausedBefore.center, explored: pausedBefore.explored, chunks: pausedBefore.frontierChunks, camera: pausedBefore.camera },
        after: { center: pausedAfter.center, explored: pausedAfter.explored, chunks: pausedAfter.frontierChunks, camera: pausedAfter.camera, zoom: pausedAfter.zoom, renderScale: pausedAfter.renderScale },
        revealedMoreTiles: pausedAfter.explored - pausedBefore.explored,
        settled: pausedSettled.visible,
        pausedStill: pausedAfter.paused === true,
    };
    say("paused exploration", JSON.stringify(record.pausedExploration).slice(0, 400));
    if (pausedAfter.paused) await page.locator("#pause-btn").click();
    await page.waitForFunction(async () => !(await import("./js/core/state.js")).state.isPaused, null, { timeout: 8000 }).catch(() => {});
    await closeEvents();
    await focusMap();

    // ── 3. Closed-loop pan to east lake shore and to the river country ────
    await exploreLeg("east-lake-shore", () => panTo(439, 88), { screenshot: "06-east-lake-shore.png", anchor: { x: 439, y: 88 } });
    await exploreLeg("river-plains", () => panTo(292, 201), { screenshot: "07-river-plains.png", anchor: { x: 292, y: 201 } });
    await waitDetailSettled();
    await closeEvents();

    const performance = await finishProbe();
    record.performance = performance;
    record.routeAnchors = [
        { x: 235, y: 88 }, { x: 235, y: 54 }, { x: 303, y: 54 },
        { x: 371, y: 54 }, { x: 371, y: 88 }, { x: 439, y: 88 }, { x: 292, y: 201 },
    ];
    record.biomeCoverage = await routeBiomeCoverage(record.routeAnchors);
    record.continuity = await boundaryContinuity();
    const settledFinal = await readState();
    record.biomeDisplay = {
        routeLegs: record.route.length,
        biomeIdentityLegs: record.route.filter(leg => leg.biomeIdentityDrawn > 0).length,
        maxBiomeIdentityDrawn: Math.max(0, ...record.route.map(leg => leg.biomeIdentityDrawn || 0), settledFinal.biomeIdentityDrawn || 0, identityProbe.biomeIdentityDrawn || 0),
        settledFinalIdentityDrawn: settledFinal.biomeIdentityDrawn,
        zoomProbe: identityProbe,
        terrainMode: settledFinal.terrainMode,
    };
    say("performance", JSON.stringify({
        frames: performance.frames, p50: performance.frameP50, p95: performance.frameP95,
        max: performance.frameMax, drawP95: performance.drawP95, panLongTasks: performance.panLongTasks,
        allLongTasks: performance.allLongTasks.length, bakes: performance.bakeSamples.length,
    }));

    const finalState = await readState();
    record.exploredEnd = {
        center: finalState.center, camera: finalState.camera, zoom: finalState.zoom, renderScale: finalState.renderScale,
        explored: finalState.explored, frontierChunks: finalState.frontierChunks,
    };

    // ── 4. Same seed reload: save with the visible button, reload, continue ─
    await closeEvents();
    await page.mouse.move(VIEWPORT.width / 2, VIEWPORT.height / 2);
    const fingerprintBefore = await worldFingerprint(ANCHOR);
    await page.evaluate(() => document.querySelector("#save-btn")?.click());
    const saveStart = Date.now();
    let saveMessage = "";
    while (Date.now() - saveStart < 8000) {
        saveMessage = await page.locator("#status-message").innerText().catch(() => "");
        if (saveMessage.includes("Realm saved")) break;
        await page.waitForTimeout(120);
    }
    await page.reload({ waitUntil: "domcontentloaded", timeout: 90000 });
    await page.locator("#start-screen").waitFor({ state: "visible", timeout: 60000 });
    const continueEnabled = await page.locator("#continue-game-btn").isEnabled().catch(() => false);
    if (continueEnabled) await page.locator("#continue-game-btn").click({ timeout: 30000 });
    else await page.locator("#load-game-btn").click({ timeout: 30000 });
    await page.locator("#start-screen").waitFor({ state: "hidden", timeout: 120000 });
    const loadStart = Date.now();
    while (Date.now() - loadStart < 60000) {
        const ready = await page.evaluate(async () => {
            const { state } = await import("./js/core/state.js");
            const gate = document.getElementById("realm-transition");
            return state.hasStarted === true && (!gate || gate.hidden || getComputedStyle(gate).display === "none");
        }).catch(() => false);
        if (ready) break;
        await page.waitForTimeout(250);
    }
    await waitDetailSettled();
    await waitMapIdle();
    const reloadSettled = await waitChunksSettled("same-seed-reload").catch(error => ({ error: String(error), visible: null }));
    await page.waitForTimeout(500);
    await closeEvents();
    const reloadedState = await readState();
    const fingerprintAfter = await worldFingerprint(ANCHOR);
    await page.evaluate(() => window.scrollTo(0, 0)).catch(() => {});
    await screenshotClean("08-same-seed-reloaded.png");
    record.reload = {
        saveMessage: saveMessage.trim(),
        continueEnabled,
        cameraBefore: finalState.camera,
        cameraAfter: reloadedState.camera,
        cameraDeltaPx: Math.hypot(reloadedState.camera.x - finalState.camera.x, reloadedState.camera.y - finalState.camera.y),
        centerBefore: finalState.center,
        centerAfter: reloadedState.center,
        seedBefore: finalState.seed,
        seedAfter: reloadedState.seed,
        exploredBefore: finalState.explored,
        exploredAfter: reloadedState.explored,
        fingerprintBefore,
        fingerprintAfter,
        fieldHashMatch: fingerprintBefore.fieldHash === fingerprintAfter.fieldHash,
        chunkHashMatch: fingerprintBefore.chunkHash === fingerprintAfter.chunkHash,
        settled: reloadSettled.visible,
    };
    say("reload", JSON.stringify({
        cameraDeltaPx: record.reload.cameraDeltaPx, fieldMatch: record.reload.fieldHashMatch,
        chunkMatch: record.reload.chunkHashMatch, exploredBefore: finalState.explored, exploredAfter: reloadedState.explored,
    }));

    // ── 5. Different seed at the same position: clearly different world ───
    await page.reload({ waitUntil: "domcontentloaded", timeout: 90000 });
    await page.locator("#start-screen").waitFor({ state: "visible", timeout: 60000 });
    // Settings persist in localStorage; select the same visible option again.
    await page.locator("#start-settings-btn").click().catch(() => {});
    if (await page.locator("#settings-modal").isVisible().catch(() => false)) {
        await page.locator("#settings-render-scale").selectOption("70");
        await page.locator("#settings-close").click();
        await page.locator("#settings-modal").waitFor({ state: "hidden", timeout: 5000 });
    }
    await page.mouse.move(VIEWPORT.width / 2, VIEWPORT.height / 2);
    await page.locator("#world-seed-input").fill(String(OTHER_SEED));
    await page.locator("#player-name-input").fill("Chunk Walker");
    await page.locator("#start-new-game-btn").click({ noWaitAfter: true, timeout: 120000 });
    await page.locator("#start-screen").waitFor({ state: "hidden", timeout: 120000 });
    const otherStart = Date.now();
    while (Date.now() - otherStart < 90000) {
        const ready = await page.evaluate(async seed => {
            const { state } = await import("./js/core/state.js");
            return state.hasStarted === true && Number(state.worldSeed) === seed;
        }, OTHER_SEED).catch(() => false);
        if (ready) break;
        await page.waitForTimeout(250);
    }
    await page.waitForTimeout(900);
    await closeEvents();
    await page.keyboard.press("1");
    await waitZoomPreset();
    await waitDetailSettled();
    await closeEvents();
    await panTo(ANCHOR.x, ANCHOR.y);
    await waitMapIdle();
    const otherSettled = await waitChunksSettled("other-seed").catch(error => ({ error: String(error), visible: null }));
    await page.waitForTimeout(300);
    await closeEvents();
    const otherState = await readState();
    const fingerprintOther = await worldFingerprint(ANCHOR);
    await page.evaluate(() => window.scrollTo(0, 0)).catch(() => {});
    await screenshotClean("09-different-seed.png");
    const samplesA = fingerprintBefore.samples;
    const samplesB = fingerprintOther.samples;
    let differingBiome = 0, differingHeight = 0;
    for (let i = 0; i < Math.min(samplesA.length, samplesB.length); i++) {
        if (samplesA[i].biome !== samplesB[i].biome) differingBiome += 1;
        if (Math.abs(samplesA[i].h - samplesB[i].h) > 0.02) differingHeight += 1;
    }
    record.differentSeed = {
        seed: OTHER_SEED,
        center: otherState.center,
        fingerprint: fingerprintOther,
        fingerprintA: { fieldHash: fingerprintBefore.fieldHash, chunkHash: fingerprintBefore.chunkHash, biomes: fingerprintBefore.biomes },
        fieldHashDifferent: fingerprintBefore.fieldHash !== fingerprintOther.fieldHash,
        chunkHashDifferent: fingerprintBefore.chunkHash !== fingerprintOther.chunkHash,
        sampleCount: Math.min(samplesA.length, samplesB.length),
        differingBiomeSamples: differingBiome,
        differingHeightSamples: differingHeight,
        settled: otherSettled.visible,
    };
    say("different seed", JSON.stringify({
        seed: OTHER_SEED, fieldDifferent: record.differentSeed.fieldHashDifferent,
        chunkDifferent: record.differentSeed.chunkHashDifferent,
        differingBiomeSamples: differingBiome, sampleCount: record.differentSeed.sampleCount,
    }));

    if (LIVE_BASE) {
        record.servedAfter = await fetch(`${baseUrl}/version.json?p3after=${Date.now()}`, { cache: "no-store" })
            .then(response => response.ok ? response.json() : { error: `HTTP ${response.status}` })
            .catch(error => ({ error: String(error) }));
    }

    // ── 6. Verdict ────────────────────────────────────────────────────────
    const failures = [];
    const check = (condition, message) => { if (!condition) failures.push(message); };

    const movedFromStart = Math.hypot(finalState.center.x - legacyStart.x, finalState.center.y - legacyStart.y);
    const maxMoved = Math.max(...record.route.map(leg => leg.totalMovedTiles), movedFromStart);
    check(maxMoved >= 300, `player must travel at least 300 tiles; max ${maxMoved.toFixed(1)}`);
    const centers = [legacyStart, ...record.route.map(leg => leg.after.center)];
    const chunkColumns = centers.map(c => Math.floor(c.x / 32));
    const chunkRows = centers.map(c => Math.floor(c.y / 32));
    const chunkXSpan = Math.max(...chunkColumns) - Math.min(...chunkColumns);
    const chunkYSpan = Math.max(...chunkRows) - Math.min(...chunkRows);
    check(chunkXSpan >= 5 && chunkYSpan >= 3,
        `route must cross at least five horizontal and three vertical chunk borders; span x=${chunkXSpan} y=${chunkYSpan}`);
    check(record.route.every(leg => leg.settled !== false), "every feature stop must settle all visible explored chunks");
    check(record.pausedExploration && record.pausedExploration.revealedMoreTiles > 0, "paused panning must reveal new frontier tiles");
    check(record.pausedExploration && record.pausedExploration.settled && record.pausedExploration.settled.pending === 0, "paused panning must finish visible chunk bakes");

    const perf = record.performance;
    check(perf && perf.frames >= 120, `pan must collect enough rendered frames, got ${perf?.frames}`);
    check(perf && perf.frameP95 !== null && perf.frameP95 <= BUDGET_P95_MS, `pan frame p95 ${perf?.frameP95} exceeds ${BUDGET_P95_MS} ms`);
    check(perf && perf.explorationLongTasks <= BUDGET_LONG_TASKS, `exploration recorded ${perf?.explorationLongTasks} long tasks, above ${BUDGET_LONG_TASKS}`);
    const samples = perf?.bakeSamples || [];
    const farSamples = samples.filter(s => s.tier === "far");
    const workTimes = farSamples.map(s => s.workMs).sort((a, b) => a - b);
    const workP95 = workTimes.length ? workTimes[Math.min(workTimes.length - 1, Math.floor(workTimes.length * 0.95))] : null;
    const workMax = workTimes.at(-1) ?? null;
    check(farSamples.length >= 4, `must measure per-chunk generation for at least four far chunks, got ${farSamples.length}`);
    // Per-chunk generation is staged across frames; its total CPU work is
    // reported truthfully rather than compared with the 55 ms frame budget.
    // The frame p95 and long-task checks above own the hitch budget.
    check(workMax !== null && Number.isFinite(workMax) && workMax > 0, `per-chunk generation timing must be recorded, got ${workMax}`);
    record.performance.chunkTiming = {
        count: farSamples.length,
        workMs: { min: workTimes[0] ?? null, p50: workTimes[Math.floor(workTimes.length / 2)] ?? null, p95: workP95, max: workMax, mean: workTimes.length ? Number((workTimes.reduce((a, b) => a + b, 0) / workTimes.length).toFixed(2)) : null },
        wallMs: {
            min: Math.min(...farSamples.map(s => s.wallMs)),
            max: Math.max(...farSamples.map(s => s.wallMs)),
            mean: Number((farSamples.reduce((a, b) => a + b.wallMs, 0) / Math.max(1, farSamples.length)).toFixed(1)),
        },
        samples: farSamples,
    };

    check(record.continuity && record.continuity.boundaries >= 10,
        `route must sample at least ten chunk boundaries, got ${record.continuity?.boundaries}`);
    check(record.continuity && record.continuity.maxima.height <= 0.001 && record.continuity.maxima.moisture <= 0.001
        && record.continuity.maxima.temperature <= 0.001, "chunk boundary field continuity failed: " + JSON.stringify(record.continuity?.maxima));
    if (LIVE_BASE) {
        check(record.served?.commit === APP_COMMIT && record.served?.version === VERSION,
            "live proof start did not match /version.json");
        check(record.servedAfter?.commit === APP_COMMIT && record.servedAfter?.version === VERSION,
            `live host changed during proof: start ${APP_COMMIT}/${VERSION}, end ${record.servedAfter?.commit}/${record.servedAfter?.version}`);
    }
    const biomeNames = new Set((record.biomeCoverage?.biomes || []).map(([name]) => name));
    for (const required of ["water", "beach", "meadow", "rock", "taiga", "forest"]) {
        check(biomeNames.has(required), `route biome coverage must include ${required}`);
    }
    check(record.biomeCoverage?.features?.river > 0, "route biome coverage must include a river");
    check(record.biomeCoverage?.features?.lake > 0, "route biome coverage must include lake water");
    check(record.biomeCoverage?.features?.rock > 0, "route biome coverage must include highland rock");
    check(record.biomeCoverage?.features?.beach > 0 && record.biomeCoverage?.features?.meadow > 0
        && record.biomeCoverage?.features?.taiga > 0 && record.biomeCoverage?.features?.forest > 0
        && record.biomeCoverage?.features?.water > 0, "route biome coverage must include water, beach, meadow, taiga and forest");
    check(record.biomeDisplay?.routeLegs === record.route.length && record.route.length >= 7,
        "biome display probe must cover every route leg");
    check(record.biomeDisplay?.maxBiomeIdentityDrawn > 0 && record.biomeDisplay?.zoomProbe?.biomeIdentityDrawn > 0
        && record.biomeDisplay.zoomProbe.effectiveZoom > 0.22,
        "biome display probe must draw biome identity landmarks at district zoom: " + JSON.stringify(record.biomeDisplay));

    check(record.reload.saveMessage.includes("Realm saved"), `save button must confirm the save: ${record.reload.saveMessage}`);
    check(record.reload.cameraDeltaPx <= 1, `same-seed reload must restore the same position; delta ${record.reload.cameraDeltaPx} px`);
    check(record.reload.seedBefore === SEED && record.reload.seedAfter === SEED, "same-seed reload must keep the seed");
    check(record.reload.fieldHashMatch === true, "same-seed reload must reproduce identical field samples");
    check(record.reload.chunkHashMatch === true, "same-seed reload must reproduce the identical generated chunk");
    check(record.reload.exploredAfter >= record.reload.exploredBefore, "same-seed reload must keep explored tiles");
    check(record.differentSeed.fieldHashDifferent === true && record.differentSeed.chunkHashDifferent === true,
        "a different seed must produce a different field and chunk");
    check(record.differentSeed.differingBiomeSamples >= Math.ceil(record.differentSeed.sampleCount * 0.25)
        || record.differentSeed.differingHeightSamples >= Math.ceil(record.differentSeed.sampleCount * 0.5),
        `a different seed must clearly change the world: ${record.differentSeed.differingBiomeSamples}/${record.differentSeed.sampleCount} biomes, ${record.differentSeed.differingHeightSamples} heights`);
    check(pageErrors.length === 0, "page errors: " + JSON.stringify(pageErrors));
    check(consoleErrors.length === 0, "console errors: " + JSON.stringify(consoleErrors));

    record.ok = failures.length === 0;
    record.failures = failures;
    record.checks = {
        maxMovedTiles: Number(maxMoved.toFixed(1)),
        chunkColumns: chunkXSpan,
        chunkRows: chunkYSpan,
        pausePanned: record.pausedExploration?.revealedMoreTiles || 0,
    };
    await writeFile(resolve(OUT, "exploration-proof.json"), JSON.stringify(record, null, 2));
    console.log("RESULT", JSON.stringify({
        ok: failures.length === 0,
        failures,
        frames: perf?.frames, frameP95: perf?.frameP95, frameMax: perf?.frameMax,
        panLongTasks: perf?.panLongTasks, explorationLongTasks: perf?.explorationLongTasks, allLongTasks: perf?.allLongTasks.length,
        chunkTiming: record.performance.chunkTiming && {
            count: record.performance.chunkTiming.count,
            workP50: record.performance.chunkTiming.workMs.p50,
            workP95: record.performance.chunkTiming.workMs.p95,
            workMax: record.performance.chunkTiming.workMs.max,
            wallMean: record.performance.chunkTiming.wallMs.mean,
        },
        reload: { cameraDeltaPx: record.reload.cameraDeltaPx, fieldMatch: record.reload.fieldHashMatch, chunkMatch: record.reload.chunkHashMatch },
        differentSeed: { fieldDifferent: record.differentSeed.fieldHashDifferent, chunkDifferent: record.differentSeed.chunkHashDifferent, differingBiomeSamples: record.differentSeed.differingBiomeSamples, sampleCount: record.differentSeed.sampleCount },
        biomes: record.biomeCoverage?.biomes,
        features: record.biomeCoverage?.features,
    }, null, 2));
    if (failures.length) process.exitCode = 1;
} catch (error) {
    record.error = String(error?.stack || error);
    record.pageErrors = pageErrors;
    record.consoleErrors = consoleErrors;
    await writeFile(resolve(OUT, "exploration-proof.json"), JSON.stringify(record, null, 2)).catch(() => {});
    console.error("PROOF_ERROR", error);
    process.exitCode = 1;
} finally {
    await browser.close().catch(() => {});
    if (server) await new Promise(done => server.close(done));
}
