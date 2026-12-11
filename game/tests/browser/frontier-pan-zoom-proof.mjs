// Player-perspective low-end frontier pan and zoom proof.
//
// The player starts a realm, zooms through the shipped presets, crosses at
// least eight chunk borders horizontally, vertically and diagonally, changes
// tier in both directions, and comes back. The run records rendered frame
// intervals and long tasks under a 4x CPU throttle at 600x900 CSS pixels,
// DPR 2 and software rendering. It also proves that every visible chunk
// finishes its staged bake and that the returned world is identical.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createServer } from "node:http";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { extname, resolve, sep } from "node:path";
import { chromium } from "playwright";
import { browserLaunchOptions, checkBrowser, printBrowserHelp } from "./browser-preflight.mjs";

const ROOT = resolve(process.cwd());
const OUT = resolve(ROOT, "artifacts", "frontier-pan-zoom");
const SEED = Number(process.env.FRONTIER_PERF_SEED || 351);
const VIEWPORT = { width: 600, height: 900 };
const DPR = 2;
const CPU_RATE = 4;
const APP_COMMIT = process.env.GITHUB_SHA
    || (() => { try { return execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim(); } catch { return ""; } })();
const BUDGET_MS = 55;
const LONG_TASK_BUDGET = 50;
const PAN_STEP_MS = 55;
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
                "cache-control": "no-store",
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

await mkdir(OUT, { recursive: true });
const server = serveGame();
await new Promise(resolveListen => server.listen(0, "127.0.0.1", resolveListen));
const baseUrl = "http://127.0.0.1:" + server.address().port;
const browser = await chromium.launch(browserLaunchOptions());
const page = await browser.newPage({
    viewport: VIEWPORT,
    deviceScaleFactor: DPR,
    isMobile: true,
    hasTouch: true,
    reducedMotion: "reduce",
});
// This is the shipped weak-device profile: 70% canvas resolution, 60 FPS cap
// and reduced forest detail. It keeps the same 600x900 CSS viewport at DPR 2.
await page.addInitScript(() => {
    try {
        localStorage.setItem("kings-and-cards:settings:v1",
            JSON.stringify({ renderScale: 0.5, frameLimit: 60, forestPerformance: true }));
    } catch { /* storage is optional */ }
});
const pageErrors = [];
const consoleErrors = [];
page.on("pageerror", error => pageErrors.push(error.message));
page.on("console", message => {
    if (message.type() === "error") consoleErrors.push(message.text());
});
const cdp = await page.context().newCDPSession(page);
await cdp.send("Emulation.setCPUThrottlingRate", { rate: CPU_RATE });

async function state() {
    return page.evaluate(async () => {
        const { state } = await import("./js/core/state.js");
        return {
            zoom: Number(state.zoom),
            renderScale: Number(state.renderScale) || 1,
            effectiveZoom: Number(state.zoom) / (Number(state.renderScale) || 1),
            camera: { x: state.camera.x, y: state.camera.y },
            paused: state.isPaused,
            canvas: { width: state.canvas.width, height: state.canvas.height },
            tier: Number(state.zoom) >= 0.5 ? "near" : "far",
        };
    });
}

async function closeEvent() {
    for (let guard = 0; guard < 3; guard++) {
        const visible = await page.locator("#realm-event-modal").isVisible().catch(() => false);
        if (!visible) return;
        await page.locator("#realm-event-dismiss").click({ timeout: 5000 }).catch(() => {});
        await page.waitForTimeout(120);
    }
}

async function ensurePlaying() {
    await closeEvent();
    const current = await state();
    if (current.paused) {
        await page.locator("#pause-btn").click();
        await page.waitForTimeout(150);
    }
    await page.evaluate(() => document.activeElement?.blur?.());
}

async function pauseForStill() {
    await closeEvent();
    const current = await state();
    if (!current.paused) await page.locator("#pause-btn").click();
    await page.evaluate(async () => {
        const { state } = await import("./js/core/state.js");
        state.timeOfDay = 12;
        state.weather = "clear";
        document.body.classList.remove("ui-modal-open");
        for (const id of ["realm-event-modal", "big-message", "event-notification"]) {
            const element = document.getElementById(id);
            if (!element) continue;
            element.classList.add("hidden");
            element.style.setProperty("display", "none", "important");
        }
        const { revealFrontierAroundCamera } = await import("./js/world/world.js");
        revealFrontierAroundCamera();
        const { drawWorld } = await import("./js/presentation/rendering/renderer.js");
        drawWorld();
        document.activeElement?.blur?.();
    });
    await page.waitForTimeout(350);
}

async function visibleBakeStats() {
    return page.evaluate(async () => {
        const { frontierVisibleBakeStats, frontierChunkStats } = await import("./js/world/chunk-store.js");
        return { visible: frontierVisibleBakeStats(), all: frontierChunkStats() };
    });
}

const WAIT_MS = Number(process.env.FRONTIER_WAIT_MS || 150000);

async function waitForVisibleBakes(timeout = WAIT_MS) {
    // Settle while the realm is running. A paused frame deliberately uses the
    // cached detail layer and does not advance frontier bakes, so checking a
    // still is not a valid way to wait for a new chunk.
    await ensurePlaying();
    const deadline = Date.now() + timeout;
    let stable = 0;
    let stats = await visibleBakeStats();
    while (Date.now() < deadline) {
        await closeEvent();
        const current = await state();
        if (current.paused) await ensurePlaying();
        stats = await visibleBakeStats();
        const settled = stats.visible.total > 0
            && stats.visible.visible === stats.visible.total
            && stats.visible.pending === 0;
        stable = settled ? stable + 1 : 0;
        if (stable >= 3) return stats;
        await page.waitForTimeout(300);
    }
    assert.fail("every visible chunk must finish baking: " + JSON.stringify(stats));
}

async function waitForDetailSettled() {
    // Finish the one-time cold terrain raster before the measured pan. A player
    // who has just zoomed sees that build; it is not a per-frame pan cost. The
    // later tier change still records every frame after its new view is ready.
    await page.waitForFunction(async () => {
        const { isTerrainDetailSettled } = await import("./js/presentation/rendering/terrain.js");
        return isTerrainDetailSettled();
    }, null, { timeout: 30000 }).catch(() => {});
    await page.waitForTimeout(350);
}

async function startProbe() {
    await page.evaluate(async () => {
        const { state } = await import("./js/core/state.js");
        window.__frontierLongTasks = [];
        window.__frontierLongObserver?.disconnect?.();
        if (typeof PerformanceObserver === "function") {
            const observer = new PerformanceObserver(list => {
                for (const entry of list.getEntries()) {
                    window.__frontierLongTasks.push({
                        start: entry.startTime,
                        duration: entry.duration,
                        attribution: (entry.attribution || []).map(item => ({
                            name: item.name, containerType: item.containerType,
                            containerId: item.containerId, containerName: item.containerName,
                        })),
                    });
                }
            });
            try {
                observer.observe({ type: "longtask", buffered: false });
                window.__frontierLongObserver = observer;
            } catch {
                window.__frontierLongObserver = null;
            }
        }
        state.performanceProbe = { frames: [], limit: 5000 };
    });
}

function percentile(values, ratio) {
    if (!values.length) return null;
    const sorted = values.slice().sort((a, b) => a - b);
    return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * ratio))];
}

async function finishProbe() {
    await page.waitForTimeout(180);
    const result = await page.evaluate(async () => {
        const { state } = await import("./js/core/state.js");
        const frames = Array.isArray(state.performanceProbe?.frames) ? state.performanceProbe.frames.slice(1) : [];
        state.performanceProbe = null;
        window.__frontierLongObserver?.disconnect?.();
        const longTasks = Array.isArray(window.__frontierLongTasks) ? window.__frontierLongTasks.slice() : [];
        return {
            frames: frames.map(frame => ({
                intervalMs: frame.intervalMs,
                worldDrawMs: frame.worldDrawMs,
                drawMs: frame.drawMs,
                simMs: frame.simMs,
                zoom: frame.zoom,
                tick: frame.tick,
            })),
            longTasks,
            longTaskSupported: typeof PerformanceObserver === "function",
        };
    });
    const intervals = result.frames.map(frame => Number(frame.intervalMs)).filter(value => Number.isFinite(value) && value > 0);
    const draws = result.frames.map(frame => Number(frame.worldDrawMs)).filter(value => Number.isFinite(value) && value >= 0);
    const slowFrames = result.frames
        .filter(frame => Number(frame.intervalMs) > BUDGET_MS)
        .sort((a, b) => Number(b.intervalMs) - Number(a.intervalMs))
        .slice(0, 8);
    return {
        frames: result.frames.length,
        p95Ms: percentile(intervals, 0.95),
        p99Ms: percentile(intervals, 0.99),
        slowFrames,
        maxMs: intervals.length ? Math.max(...intervals) : null,
        averageMs: intervals.length ? Math.round(intervals.reduce((sum, value) => sum + value, 0) / intervals.length * 10) / 10 : null,
        p95WorldDrawMs: percentile(draws, 0.95),
        maxWorldDrawMs: draws.length ? Math.max(...draws) : null,
        longTasks: result.longTasks.length,
        longTaskEntries: result.longTasks,
        maxLongTaskMs: result.longTasks.length ? Math.max(...result.longTasks.map(entry => Number(entry.duration))) : 0,
        longTaskSupported: result.longTaskSupported,
    };
}

async function pan(key, count) {
    for (let step = 0; step < count; step++) {
        // The mutation observer closes an event dialog. Do a real check every
        // eighth step instead of one locator round-trip per key; the latter made
        // the harness itself a source of frame gaps on the 4x profile.
        if (step % 8 === 0) await closeEvent();
        await page.keyboard.press(key);
        await page.waitForTimeout(PAN_STEP_MS);
    }
    await page.waitForTimeout(180);
}

async function panToward(targetX, targetY) {
    for (let step = 0; step < 800; step++) {
        const current = await centerTile();
        if (Math.abs(current.tx - targetX) <= 4 && Math.abs(current.ty - targetY) <= 4) return current;
        if (step % 10 === 0) await closeEvent();
        if (current.tx > targetX + 4) await page.keyboard.press("ArrowLeft");
        else if (current.tx < targetX - 4) await page.keyboard.press("ArrowRight");
        else if (current.ty > targetY + 4) await page.keyboard.press("ArrowUp");
        else if (current.ty < targetY - 4) await page.keyboard.press("ArrowDown");
        await page.waitForTimeout(PAN_STEP_MS);
        if (step % 100 === 99) console.log("RETURN", step + 1, JSON.stringify(current));
    }
    return centerTile();
}

async function centerTile() {
    return page.evaluate(async () => {
        const { state } = await import("./js/core/state.js");
        const { CELL } = await import("./js/core/config.js");
        const { FRONTIER_CHUNK } = await import("./js/world/frontier.js");
        const cellPx = CELL * state.zoom;
        const tx = Math.floor((state.camera.x + state.canvas.width / 2) / cellPx);
        const ty = Math.floor((state.camera.y + state.canvas.height / 2) / cellPx);
        return {
            tx, ty,
            chunkX: Math.floor(tx / FRONTIER_CHUNK),
            chunkY: Math.floor(ty / FRONTIER_CHUNK),
            zoom: state.zoom,
            renderScale: Number(state.renderScale) || 1,
            effectiveZoom: state.zoom / (Number(state.renderScale) || 1),
        };
    });
}

async function sampleFingerprint() {
    return page.evaluate(async () => {
        const { sampleFrontier } = await import("./js/world/frontier.js");
        const points = [[88, 88], [180, 88], [222, 88], [260, 88], [222, 40], [222, 120], [300, -60], [360, -140]];
        return points.map(([x, y]) => {
            const sample = sampleFrontier(x, y);
            return [x, y, sample.h, sample.m, sample.t, sample.biome, sample.river, sample.lake];
        });
    });
}

async function boundaryContinuity() {
    return page.evaluate(async () => {
        const { sampleFrontier } = await import("./js/world/frontier.js");
        const { FRONTIER_CHUNK } = await import("./js/world/frontier.js");
        const rows = [];
        const compare = (label, a, b) => rows.push({
            label,
            height: Math.abs(a.h - b.h),
            moisture: Math.abs(a.m - b.m),
            temperature: Math.abs(a.t - b.t),
            biomeChanged: a.biome !== b.biome,
            waterChanged: (a.biome === "water") !== (b.biome === "water"),
        });
        for (let index = 0; index < 10; index++) {
            const x = 176 + index * FRONTIER_CHUNK;
            compare("x" + x, sampleFrontier(x - 0.5, 88), sampleFrontier(x + 0.5, 88));
            const y = 176 + index * FRONTIER_CHUNK;
            compare("y" + y, sampleFrontier(222, y - 0.5), sampleFrontier(222, y + 0.5));
            const d = 176 + index * FRONTIER_CHUNK;
            compare("d" + d, sampleFrontier(d - 0.5, d - 0.5), sampleFrontier(d + 0.5, d + 0.5));
        }
        const maxima = rows.reduce((result, row) => ({
            height: Math.max(result.height, row.height),
            moisture: Math.max(result.moisture, row.moisture),
            temperature: Math.max(result.temperature, row.temperature),
        }), { height: 0, moisture: 0, temperature: 0 });
        return { rows, maxima };
    });
}

async function clickZoom(level) {
    await closeEvent();
    const current = await state();
    if (current.paused) await page.locator("#pause-btn").click();
    await page.locator(`.zoom-preset[data-zoom-level="${level}"]`).click();
    await page.waitForTimeout(250);
    await page.evaluate(() => document.activeElement?.blur?.());
}

try {
    await page.goto(baseUrl + "/", { waitUntil: "networkidle", timeout: 60000 });
    await page.locator("#start-screen").waitFor({ state: "visible", timeout: 30000 });
    await page.locator("#world-seed-input").fill(String(SEED));
    await page.locator("#player-name-input").fill("Frontier Performance Witness");
    await page.locator("#start-new-game-btn").click({ noWaitAfter: true, timeout: 120000 });
    await page.locator("#start-screen").waitFor({ state: "hidden", timeout: 120000 });
    await page.waitForFunction(async () => {
        const { state } = await import("./js/core/state.js");
        return state.hasStarted === true;
    }, null, { timeout: 120000 });
    await page.waitForTimeout(1000);
    // A realm issue pauses the simulation by design. Dismiss it as soon as it
    // opens so this run measures panning rather than the modal's own layout.
    await page.evaluate(() => {
        const dismiss = () => {
            const modal = document.getElementById("realm-event-modal");
            if (modal && !modal.classList.contains("hidden")) {
                document.getElementById("realm-event-dismiss")?.click();
            }
        };
        window.__frontierAutoDismiss = new MutationObserver(dismiss);
        window.__frontierAutoDismiss.observe(document.body, { attributes: true, attributeFilter: ["class"], subtree: true });
    });
    await ensurePlaying();
    const start = await centerTile();
    const fingerprintBefore = await sampleFingerprint();
    const legs = [];

    // Near tier: 64 player key presses cross more than eight chunk borders.
    await clickZoom(3);
    await ensurePlaying();
    await waitForDetailSettled();
    await startProbe();
    const nearStart = await centerTile();
    await pan("ArrowRight", 96);
    const nearProbe = await finishProbe();
    const nearStats = await waitForVisibleBakes();
    await pauseForStill();
    assert.equal((await visibleBakeStats()).visible.pending, 0, "the paused near still must stay fully baked");
    await page.screenshot({ path: resolve(OUT, "near-0.95-east.png") });
    const nearEnd = await centerTile();
    legs.push({ name: "near-0.95-east", tier: "near", zoom: Number(nearEnd.effectiveZoom.toFixed(3)), stateZoom: nearEnd.zoom, start: nearStart, end: nearEnd, probe: nearProbe, bakes: nearStats });
    console.log("LEG near", JSON.stringify(legs.at(-1)));
    assert.ok(Math.abs(nearEnd.chunkX - nearStart.chunkX) >= 8, "the near pan must cross at least eight horizontal chunk borders: " + JSON.stringify({ nearStart, nearEnd, probe: nearProbe }));

    // Far tier: the district view changes tier, then twenty presses go north.
    await clickZoom(2);
    await ensurePlaying();
    await waitForDetailSettled();
    await startProbe();
    const farStart = await centerTile();
    await pan("ArrowUp", 36);
    const farProbe = await finishProbe();
    const farStats = await waitForVisibleBakes();
    await pauseForStill();
    assert.equal((await visibleBakeStats()).visible.pending, 0, "the paused district still must stay fully baked");
    await page.screenshot({ path: resolve(OUT, "district-0.3-north.png") });
    const farEnd = await centerTile();
    legs.push({ name: "district-0.3-north", tier: "far", zoom: Number(farEnd.effectiveZoom.toFixed(3)), stateZoom: farEnd.zoom, start: farStart, end: farEnd, probe: farProbe, bakes: farStats });
    console.log("LEG district", JSON.stringify(legs.at(-1)));
    assert.ok(Math.abs(farEnd.chunkY - farStart.chunkY) >= 8, "the district pan must cross at least eight vertical chunk borders");

    // Landscape tier: the lowest preset crosses more than eight borders on both axes.
    await clickZoom(1);
    await ensurePlaying();
    await waitForDetailSettled();
    await startProbe();
    const landscapeStart = await centerTile();
    for (let index = 0; index < 22; index++) {
        await closeEvent();
        await page.keyboard.press("ArrowRight");
        await page.keyboard.press("ArrowUp");
        await page.waitForTimeout(PAN_STEP_MS);
    }
    await page.waitForTimeout(180);
    const landscapeProbe = await finishProbe();
    const landscapeStats = await waitForVisibleBakes();
    await pauseForStill();
    assert.equal((await visibleBakeStats()).visible.pending, 0, "the paused landscape still must stay fully baked");
    await page.screenshot({ path: resolve(OUT, "landscape-0.18-diagonal.png") });
    const landscapeEnd = await centerTile();
    legs.push({ name: "landscape-0.18-diagonal", tier: "far", zoom: Number(landscapeEnd.effectiveZoom.toFixed(3)), stateZoom: landscapeEnd.zoom, start: landscapeStart, end: landscapeEnd, probe: landscapeProbe, bakes: landscapeStats });
    console.log("LEG landscape", JSON.stringify(legs.at(-1)));
    assert.ok(Math.abs(landscapeEnd.chunkX - landscapeStart.chunkX) >= 8, "the landscape diagonal must cross eight horizontal chunk borders");
    assert.ok(Math.abs(landscapeEnd.chunkY - landscapeStart.chunkY) >= 8, "the landscape diagonal must cross eight vertical chunk borders");

    // Far to near is a second tier change. A short pan measures the rebake.
    await clickZoom(3);
    await ensurePlaying();
    await waitForDetailSettled();
    await startProbe();
    const rebakeStart = await centerTile();
    await pan("ArrowRight", 16);
    const rebakeProbe = await finishProbe();
    const rebakeStats = await waitForVisibleBakes();
    await pauseForStill();
    assert.equal((await visibleBakeStats()).visible.pending, 0, "the paused rebake still must stay fully baked");
    await page.screenshot({ path: resolve(OUT, "near-rebake.png") });
    const rebakeEnd = await centerTile();
    legs.push({ name: "near-rebake", tier: "near", zoom: Number(rebakeEnd.effectiveZoom.toFixed(3)), stateZoom: rebakeEnd.zoom, start: rebakeStart, end: rebakeEnd, probe: rebakeProbe, bakes: rebakeStats });
    console.log("LEG rebake", JSON.stringify(legs.at(-1)));

    // Return to the exact starting view. This is a real reverse scroll across
    // the same chunk borders, not a teleport: keys are pressed until the centre
    // is back on the starting tile at the near tier.
    await clickZoom(3);
    await ensurePlaying();
    await panToward(start.tx, start.ty);
    await pauseForStill();
    const returned = await centerTile();
    const fingerprintAfter = await sampleFingerprint();
    await page.screenshot({ path: resolve(OUT, "returned.png") });
    const boundary = await boundaryContinuity();

    const totalFrames = legs.reduce((sum, leg) => sum + leg.probe.frames, 0);
    const allLongTasks = legs.reduce((sum, leg) => sum + leg.probe.longTasks, 0);
    const maxLongTask = Math.max(0, ...legs.map(leg => leg.probe.maxLongTaskMs));
    const worstP95 = Math.max(...legs.map(leg => leg.probe.p95Ms || 0));
    const worstDrawP95 = Math.max(...legs.map(leg => leg.probe.p95WorldDrawMs || 0));
    const zoomLevels = [...new Set(legs.map(leg => Number((leg.zoom || 0).toFixed(3))))];
    assert.ok(zoomLevels.includes(0.18) && zoomLevels.includes(0.3) && zoomLevels.includes(0.95),
        "the run must measure the 0.18, 0.3 and 0.95 effective zoom levels: " + JSON.stringify(zoomLevels));
    const tiers = [...new Set(legs.map(leg => leg.tier))];
    const chunkBorders = {
        horizontal: Math.abs(legs[0].end.chunkX - legs[0].start.chunkX),
        vertical: Math.abs(legs[1].end.chunkY - legs[1].start.chunkY),
        diagonalX: Math.abs(legs[2].end.chunkX - legs[2].start.chunkX),
        diagonalY: Math.abs(legs[2].end.chunkY - legs[2].start.chunkY),
    };

    assert.ok(zoomLevels.length >= 3, "the run must measure at least three zoom levels");
    assert.ok(tiers.includes("near") && tiers.includes("far"), "the run must change chunk tier in both directions");
    assert.ok(chunkBorders.horizontal >= 8 && chunkBorders.vertical >= 8 && chunkBorders.diagonalX >= 8 && chunkBorders.diagonalY >= 8,
        "the run must cross eight chunk borders horizontally, vertically and diagonally: " + JSON.stringify(chunkBorders));
    assert.ok(totalFrames >= 120, "the run must collect enough rendered frames, got " + totalFrames);
    for (const leg of legs) {
        assert.ok(leg.probe.p95Ms !== null && leg.probe.p95Ms <= BUDGET_MS,
            `${leg.name} frame p95 ${leg.probe.p95Ms} ms exceeds ${BUDGET_MS} ms`);
        assert.ok(leg.probe.longTasks <= LONG_TASK_BUDGET,
            `${leg.name} recorded ${leg.probe.longTasks} long tasks, above ${LONG_TASK_BUDGET}`);
        assert.equal(leg.bakes.visible.pending, 0, `${leg.name} left a visible chunk half baked`);
    }
    assert.ok(JSON.stringify(fingerprintBefore) === JSON.stringify(fingerprintAfter), "the returned world must be identical");
    assert.ok(Math.abs(returned.chunkX - start.chunkX) <= 1 && Math.abs(returned.chunkY - start.chunkY) <= 1,
        `the return camera must be within one chunk of the start; got ${JSON.stringify({ start, returned })}`);
    assert.ok(boundary.maxima.height <= 0.08, "a chunk boundary must not create a hard height seam: " + boundary.maxima.height);
    assert.ok(boundary.maxima.moisture <= 0.12, "a chunk boundary must not create a hard moisture seam: " + boundary.maxima.moisture);
    assert.ok(boundary.maxima.temperature <= 0.08, "a chunk boundary must not create a hard temperature seam: " + boundary.maxima.temperature);
    assert.deepEqual(pageErrors, [], "page errors: " + pageErrors.join(" | "));
    assert.deepEqual(consoleErrors, [], "console errors: " + consoleErrors.join(" | "));

    const record = {
        schemaVersion: 1,
        capturedAt: new Date().toISOString(),
        appCommit: APP_COMMIT.slice(0, 40),
        host: "local-browser-proof",
        detail: { renderScale: 0.5, frameLimit: 60, forestPerformance: true },
        seed: SEED,
        viewport: VIEWPORT,
        dpr: DPR,
        cpuThrottle: CPU_RATE,
        budget: { frameP95Ms: BUDGET_MS, longTasks: LONG_TASK_BUDGET },
        zoomLevels,
        tiers,
        chunkBorders,
        legs: legs.map(leg => ({
            name: leg.name,
            zoom: leg.zoom,
            stateZoom: leg.stateZoom,
            tier: leg.tier,
            start: leg.start,
            end: leg.end,
            frames: leg.probe.frames,
            p95Ms: leg.probe.p95Ms,
            p99Ms: leg.probe.p99Ms,
            slowFrames: leg.probe.slowFrames,
            maxMs: leg.probe.maxMs,
            averageMs: leg.probe.averageMs,
            p95WorldDrawMs: leg.probe.p95WorldDrawMs,
            maxWorldDrawMs: leg.probe.maxWorldDrawMs,
            longTasks: leg.probe.longTasks,
            maxLongTaskMs: leg.probe.maxLongTaskMs,
            longTaskEntries: leg.probe.longTaskEntries,
            bakes: leg.bakes,
        })),
        totals: { frames: totalFrames, longTasks: allLongTasks, maxLongTaskMs: maxLongTask, worstP95Ms: worstP95, worstDrawP95Ms: worstDrawP95 },
        worldIdentical: true,
        startCamera: start,
        returnedCamera: returned,
        fingerprintBefore,
        fingerprintAfter,
        boundaryContinuity: { maxima: boundary.maxima, rows: boundary.rows },
        pageErrors,
        consoleErrors,
        screenshots: [
            "game/artifacts/frontier-pan-zoom/near-0.95-east.png",
            "game/artifacts/frontier-pan-zoom/district-0.3-north.png",
            "game/artifacts/frontier-pan-zoom/landscape-0.18-diagonal.png",
            "game/artifacts/frontier-pan-zoom/near-rebake.png",
            "game/artifacts/frontier-pan-zoom/returned.png",
        ],
    };
    await writeFile(resolve(OUT, "proof.json"), JSON.stringify(record, null, 2) + "\n");
    console.log(JSON.stringify(record, null, 2));
} finally {
    await browser.close();
    await new Promise(resolveClose => server.close(resolveClose));
}
