// Live terrain sharpness and resize-recovery proof.
//
// The run drives the real game through the visible start screen and zoom
// controls at two player viewports:
//   - 1440x900 DPR 1, the desktop review size;
//   - 600x900 DPR 2 with 4x CPU throttle, the low-end phone profile.
// It checks that both canvases track the effective render scale (the terrain
// backing store is no longer a 1x CSS bitmap), captures default/zoom/pan stills,
// changes the viewport and zooms before the rebuild settles, and captures live
// coastal and river views.
//
// Set TERRAIN_SHARPNESS_BASE_URL to a deployed origin (for example
// https://kings-and-cards.pages.dev) to prove the live build. Leave it unset to
// serve this checkout locally. EXPECTED_COMMIT makes a live run fail when the
// host serves another commit. Set TERRAIN_SHARPNESS_CPU_THROTTLE=0 to review
// without the 4x low-end throttle.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createServer } from "node:http";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { extname, join, resolve, sep } from "node:path";
import { chromium } from "playwright";
import { browserLaunchOptions, checkBrowser, printBrowserHelp } from "./browser-preflight.mjs";

const ROOT = resolve(process.cwd());
const OUT = resolve(process.env.TERRAIN_SHARPNESS_OUT || join(ROOT, "..", "artifacts/player-session-final/terrain-sharpness"));
const LIVE_BASE = String(process.env.TERRAIN_SHARPNESS_BASE_URL || "").replace(/\/+$/, "");
const EXPECTED_COMMIT = String(process.env.EXPECTED_COMMIT || "");
const CPU_THROTTLE = Math.max(0, Number(process.env.TERRAIN_SHARPNESS_CPU_THROTTLE ?? 4));
const SEED = Number(process.env.TERRAIN_SHARPNESS_SEED || 20261214);
const PHONE = { width: 600, height: 900 };
const DESKTOP = { width: 1440, height: 900 };
const MIME = {
    ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8",
    ".css": "text/css; charset=utf-8", ".json": "application/json", ".png": "image/png",
    ".jpg": "image/jpeg", ".webp": "image/webp", ".svg": "image/svg+xml",
    ".woff2": "font/woff2", ".mp3": "audio/mpeg", ".wav": "audio/wav",
};

function serveGame() {
    return createServer(async (request, response) => {
        try {
            const pathname = decodeURIComponent(new URL(request.url || "/", "http://127.0.0.1").pathname);
            const file = resolve(ROOT, pathname === "/" ? "index.html" : pathname.slice(1));
            if (file !== ROOT && !file.startsWith(ROOT + sep)) return response.writeHead(403).end("Forbidden");
            const body = await readFile(file);
            response.writeHead(200, {
                "content-type": MIME[extname(file)] || "application/octet-stream",
                "cache-control": "no-store",
            });
            response.end(body);
        } catch {
            response.writeHead(404).end("Not found");
        }
    });
}

async function imageStats(page, buffer, label) {
    const result = await page.evaluate(async ({ data, label }) => {
        const image = new Image();
        image.src = "data:image/png;base64," + data;
        await image.decode();
        const canvas = document.createElement("canvas");
        canvas.width = image.naturalWidth;
        canvas.height = image.naturalHeight;
        const context = canvas.getContext("2d", { willReadFrequently: true });
        context.drawImage(image, 0, 0);
        const { data: pixels, width, height } = context.getImageData(0, 0, canvas.width, canvas.height);
        let sum = 0, dark = 0, samples = 0, edgeSum = 0, edgeCount = 0;
        const quadrants = [0, 0, 0, 0], counts = [0, 0, 0, 0];
        for (let y = 0; y < height; y += 2) {
            for (let x = 0; x < width; x += 2) {
                const index = (y * width + x) * 4;
                const luma = 0.2126 * pixels[index] + 0.7152 * pixels[index + 1] + 0.0722 * pixels[index + 2];
                const q = (y < height / 2 ? 0 : 2) + (x < width / 2 ? 0 : 1);
                sum += luma;
                samples += 1;
                counts[q] += 1;
                quadrants[q] += luma;
                if (luma < 28) dark += 1;
                // Mean absolute horizontal neighbour difference is a direct
                // blur gate: a 1x bitmap stretched over a DPR2 canvas, or a raw
                // low-res frontier crop, has few local edges even when bright.
                if (x + 2 < width && x > width * 0.2 && x < width * 0.8 && y > height * 0.2 && y < height * 0.8) {
                    const next = (y * width + x + 2) * 4;
                    const nextLuma = 0.2126 * pixels[next] + 0.7152 * pixels[next + 1] + 0.0722 * pixels[next + 2];
                    edgeSum += Math.abs(luma - nextLuma);
                    edgeCount += 1;
                }
            }
        }
        return {
            label,
            width,
            height,
            meanLuma: Math.round((sum / Math.max(1, samples)) * 10) / 10,
            darkShare: Math.round((dark / Math.max(1, samples)) * 1000) / 1000,
            sharpness: Math.round((edgeSum / Math.max(1, edgeCount)) * 100) / 100,
            quadrantLuma: quadrants.map((value, index) => Math.round((value / Math.max(1, counts[index])) * 10) / 10),
        };
    }, { data: buffer.toString("base64"), label });
    return result;
}

async function surfaceProbe(page) {
    return page.evaluate(async () => {
        const { state } = await import("./js/core/state.js");
        const canvas = state.terrainCanvasEl;
        let pixel = null;
        try {
            pixel = Array.from(canvas.getContext("2d").getImageData(Math.floor(canvas.width / 2), Math.floor(canvas.height / 2), 1, 1).data);
        } catch { /* diagnostic */ }
        const camera = state.camera || {};
        const cell = 48 * (Number(state.zoom) || 1);
        const tx = Math.floor((camera.x + canvas.width / 2) / cell);
        const ty = Math.floor((camera.y + canvas.height / 2) / cell);
        return {
            pixel, dpr: devicePixelRatio, scale: state.renderScale, rest: state.restSharp, settled: state.restSharpSettled,
            fallback: Boolean(state.terrainResizeFallback?.isConnected),
            opacity: canvas.style.opacity, visibility: canvas.style.visibility,
            explored: state.explored?.[tx]?.[ty], tx, ty, build: state.terrainBuildThisFrame,
            day: state.dayOfYear, hour: state.timeOfDay, exploredRev: state.exploredRevision,
            frontierRev: state.frontierRevision, roadsRev: state.roads?.revision,
            buildingsRev: state.buildingCollisionVersion, terrainRev: state.terrainCacheRevision,
        };
    });
}

async function snapshot(page, name, { full = false } = {}) {
    // Other viewport contexts stay open. A background page can serve a stale
    // presented frame even when its state is settled, so the still is taken
    // only after this page owns the foreground.
    await page.bringToFront();
    // A court event can stay open over a paused realm and hide the lower map.
    // Dismiss it immediately before the still so the proof shows terrain.
    await closeEvents(page);
    // A late layout resize or frontier survey can start one more staged bake
    // just after a settle. Capture only a visible, settled surface; retry a
    // raced frame instead of writing a blank still into the evidence set.
    let mapBuffer = null;
    let stats = null;
    let surface = null;
    const map = page.locator("#canvas-wrapper");
    for (let attempt = 1; attempt <= 5; attempt++) {
        await settle(page);
        await waitQuiet(page);
        await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
        // Always measure the map itself. A full-page phone still includes the
        // dark navigation chrome and would dilute a map-luminance reading.
        mapBuffer = await map.screenshot({ type: "png", animations: "disabled" });
        surface = await surfaceProbe(page);
        const needsRest = surface.rest === true
            || Number(surface.scale) < Math.min(2, Number(surface.dpr) || 1) - 0.005;
        const blankSurface = !surface.pixel
            || surface.pixel[0] + surface.pixel[1] + surface.pixel[2] < 70
            || surface.visibility === "hidden" || surface.opacity === "0"
            || surface.fallback || (needsRest && !surface.settled);
        console.log("SNAP " + name + " attempt " + attempt + " " + JSON.stringify(surface));
        if (!blankSurface) break;
        if (attempt === 5) {
            assert.fail(`${name}: the terrain surface stayed blank: ${JSON.stringify(surface)}`);
        }
        await page.waitForTimeout(600);
    }
    if (full) await page.screenshot({ path: join(OUT, name + ".png"), type: "png", animations: "disabled" });
    else await writeFile(join(OUT, name + ".png"), mapBuffer);
    stats = await imageStats(page, mapBuffer, name);
    assert.ok(stats.darkShare <= 0.18, `${name}: ${stats.darkShare * 100}% of the map is dark (${JSON.stringify(stats)})`);
    assert.ok(stats.sharpness >= 1.2, `${name}: the centre of the map has no local detail, likely a stretched bitmap (${JSON.stringify(stats)})`);
    // Compare the terrain raster itself for resolution parity. The map still
    // also contains moving motes and units on the main canvas; those change
    // with frame pacing and are not evidence about the terrain backing store.
    const terrainBuffer = await page.locator("#terrain-canvas").screenshot({ type: "png", animations: "disabled" });
    const terrainStats = await imageStats(page, terrainBuffer, name + "-terrain");
    return { file: name + ".png", ...stats, terrainSharpness: terrainStats.sharpness };
}

async function holdSharp(page) {
    const deadline = Date.now() + 45000;
    let signature = null;
    let stableSince = 0;
    let last = null;
    while (Date.now() < deadline) {
        const status = await page.evaluate(async () => {
            const [{ state }, terrain] = await Promise.all([
                import("./js/core/state.js"),
                import("./js/presentation/rendering/terrain.js"),
            ]);
            const surface = state.terrainCanvasEl;
            const visible = Boolean(surface)
                && surface.style.opacity !== "0" && surface.style.visibility !== "hidden";
            const full = Math.min(2, devicePixelRatio);
            const detail = terrain.terrainDetailStateForTest();
            return {
                signature: `${state.canvas?.width}x${state.canvas?.height}:${Math.round(Number(state.zoom) * 10000)}:${Math.round(Number(state.camera?.x) || 0)}:${Math.round(Number(state.camera?.y) || 0)}:${detail.key}`,
                needsSharp: Number(state.renderScale) < full - 0.005 || state.restSharp === true,
                ready: state.restSharp === true && state.restSharpSettled === true
                    && Number(state.renderScale) >= full - 0.005
                    && detail.settled && !detail.stale && visible
                    && !state.terrainResizeFallback
                    && Math.abs(Number(state.zoom) - Number(state.zoomTarget)) < 0.0001,
                scale: state.renderScale, rest: state.restSharp,
                restSettled: state.restSharpSettled, detail, visible,
                fallback: Boolean(state.terrainResizeFallback),
            };
        });
        last = status;
        if (!status.needsSharp) return status;
        const now = Date.now();
        if (!status.ready) {
            signature = null;
            stableSince = 0;
        } else if (status.signature !== signature) {
            signature = status.signature;
            stableSince = now;
        } else if (now - stableSince >= 1200) {
            return status;
        }
        await page.waitForTimeout(150);
    }
    assert.fail("the promoted low-end raster did not hold a stable backing: " + JSON.stringify(last));
}

async function settle(page) {
    await page.waitForFunction(async () => {
        const [{ state }, terrain, camera] = await Promise.all([
            import("./js/core/state.js"),
            import("./js/presentation/rendering/terrain.js"),
            import("./js/presentation/camera.js"),
        ]);
        const surface = state.terrainCanvasEl;
        const transform = String(surface?.style?.transform || "");
        const visible = Boolean(surface)
            && surface.style.opacity !== "0"
            && surface.style.visibility !== "hidden"
            && getComputedStyle(surface).opacity !== "0";
        const diag = camera.renderScaleDiagnostics();
        const full = Math.min(diag.max, Math.max(1, diag.devicePixelRatio));
        // The weak preset is an interaction raster. Once the view has been
        // still for its settle window the runtime promotes it to the device
        // density and rebuilds the terrain across frames. A still taken before
        // that promotion is the blurred two-thirds frame this proof exists to
        // catch, so wait for the promoted, settled raster instead.
        // Compare the live backing with the device density, not the saved
        // fraction: settings load asynchronously, and a settle that sampled the
        // default path early returned a 0.98 raster for the low-end profile.
        const wantsSharp = Number(diag.effective) < full - 0.005;
        const sharpReady = !wantsSharp
            || (state.restSharp === true && state.restSharpSettled === true
                && Number(state.renderScale) >= full - 0.005);
        // A finished raster can exist one presentation behind the visible
        // layer. Require the live surface too, or a slow host captures the
        // stretched gap underlay and calls it a blurred river.
        return state.hasStarted === true && !state.terrainResizeFallback
            && terrain.isTerrainDetailSettled() && visible && sharpReady
            && (!transform || transform === "translate(0px, 0px) scale(1)");
    }, null, { timeout: 240000 });
    // One promotion can coincide with a late layout resize and demote itself.
    // Require the promoted surface to stay up for a full second before the
    // caller measures or captures it.
    await page.waitForTimeout(1000);
    await page.waitForFunction(async () => {
        const [{ state }, camera] = await Promise.all([
            import("./js/core/state.js"), import("./js/presentation/camera.js"),
        ]);
        const diag = camera.renderScaleDiagnostics();
        const full = Math.min(diag.max, Math.max(1, diag.devicePixelRatio));
        const wantsSharp = Number(diag.effective) < full - 0.005;
        return !wantsSharp || (state.restSharp === true && state.restSharpSettled === true
            && Number(state.renderScale) >= full - 0.005);
    }, null, { timeout: 240000 });
    // A late mobile layout resize can demote the first promotion. Hold the
    // promoted backing at one canvas size before any caller measures it.
    await holdSharp(page);
}

async function waitQuiet(page) {
    const startedAt = Date.now();
    let quietSince = 0;
    let last = null;
    let lastSignature = null;
    while (Date.now() - startedAt < 20000) {
        const status = await page.evaluate(async () => {
            const [{ state }, terrain] = await Promise.all([
                import("./js/core/state.js"),
                import("./js/presentation/rendering/terrain.js"),
            ]);
            const surface = state.terrainCanvasEl;
            const visible = Boolean(surface)
                && surface.style.opacity !== "0"
                && surface.style.visibility !== "hidden";
            const capped = Math.min(2, devicePixelRatio);
            const needsRest = Number(state.renderScale) < capped - 0.005;
            const detail = terrain.terrainDetailStateForTest();
            return {
                ready: Boolean(state.hasStarted) && !state.terrainResizeFallback
                    && detail.settled && !detail.stale && visible
                    && (!needsRest || state.restSharp === true)
                    && Math.abs(Number(state.zoom) - Number(state.zoomTarget)) < 0.0001,
                signature: `${Math.round(Number(state.zoom) * 10000)}:${Math.round(Number(state.camera?.x) || 0)}:${Math.round(Number(state.camera?.y) || 0)}:${detail.key}`,
                scale: state.renderScale, rest: state.restSharp, restSettled: state.restSharpSettled,
                visible, fallback: Boolean(state.terrainResizeFallback), detail,
                build: state.terrainBuildThisFrame, zoom: state.zoom,
            };
        });
        last = status;
        if (!status.ready || status.signature !== lastSignature) {
            quietSince = 0;
            lastSignature = status.signature;
        } else if (!quietSince) {
            quietSince = Date.now();
        } else if (Date.now() - quietSince >= 500) {
            return;
        }
        await page.waitForTimeout(120);
    }
    assert.fail("the terrain layer never stayed quiet for a still: " + JSON.stringify(last));
}

async function closeEvents(page) {
    // A paused realm can keep informational court events over the lower map.
    // Close them with the visible X, and wait for the next queued card. The
    // queue schedules a replacement after 240 ms, which is exactly when an
    // older proof let a card slide over the screenshot.
    for (let attempt = 0; attempt < 6; attempt++) {
        const close = page.locator("#event-notification-close");
        if (!(await close.isVisible().catch(() => false))) {
            await page.waitForTimeout(260);
            if (!(await close.isVisible().catch(() => false))) break;
        }
        await close.click({ timeout: 5000 }).catch(() => {});
        await page.waitForTimeout(260);
    }
}

async function startRealm(page, options = {}) {
    const {
        seed = SEED, shape = "inland", climate = "temperate",
        renderScale = 1, frameLimit = 60, sliders = {},
        forestPerformance = renderScale < 1,
    } = options;
    await page.addInitScript(({ renderScale, frameLimit, forestPerformance }) => {
        try {
            localStorage.setItem("kings-and-cards:settings:v1",
                JSON.stringify({ renderScale, frameLimit, forestPerformance }));
        } catch { /* storage is optional */ }
    }, { renderScale, frameLimit, forestPerformance });
    await page.goto(`${page.__base}/?terrain-sharpness=${Date.now()}-${seed}`, {
        waitUntil: "domcontentloaded", timeout: 90000,
    });
    await page.bringToFront();
    await page.locator("#start-screen").waitFor({ state: "visible", timeout: 60000 });
    await page.locator("#world-seed-input").fill(String(seed));
    await page.locator("#player-name-input").fill("Terrain Proof");
    await page.locator("#world-shape").selectOption(shape);
    await page.locator("#world-climate").selectOption(climate);
    for (const [id, value] of Object.entries(sliders)) {
        await page.locator("#" + id).evaluate((element, next) => {
            element.value = String(next);
            element.dispatchEvent(new Event("input", { bubbles: true }));
            element.dispatchEvent(new Event("change", { bubbles: true }));
        }, value);
    }
    // Wait for the real forge state before activating. A slow host can still
    // be computing the preview when the controls are filled, and a click on a
    // busy screen is ignored.
    await page.waitForFunction(seedValue => {
        const status = document.querySelector("#world-preview-status")?.textContent || "";
        const button = document.getElementById("start-new-game-btn");
        return status.includes("SEED " + seedValue) && button instanceof HTMLButtonElement
            && !button.disabled && document.getElementById("start-screen")?.getAttribute("aria-busy") !== "true";
    }, String(seed), { timeout: 90000 });
    // Start with the same visible control a player uses, not an evaluated
    // click. Playwright waits for actionability, then dispatches real input.
    await page.locator("#start-new-game-btn").click({ timeout: 120000 });
    await page.locator("#start-screen").waitFor({ state: "hidden", timeout: 120000 });
    await page.waitForFunction(async () => (await import("./js/core/state.js")).state.hasStarted === true,
        null, { timeout: 30000 });
    await page.waitForTimeout(1200);
    if (!(await page.evaluate(async () => (await import("./js/core/state.js")).state.isPaused))) {
        await page.locator("#pause-btn").click().catch(() => {});
    }
    await page.evaluate(async () => {
        const { state } = await import("./js/core/state.js");
        state.isPaused = true;
        state.weather = "clear";
        state.dayOfYear = 170;
        state.seasonIndex = 1;
        state.timeOfDay = 12;
    });
    // Settings load asynchronously after the realm starts. A settle taken
    // before the saved quality reaches the camera treats the 70% low-end path
    // as the default and returns at the wrong raster.
    await page.waitForFunction(async expected => {
        const camera = await import("./js/presentation/camera.js");
        return Math.abs(Number(camera.renderScaleDiagnostics().requested) - expected) < 0.001;
    }, renderScale, { timeout: 30000 });
    await closeEvents(page);
    await settle(page);
    return page.evaluate(async () => {
        const { state } = await import("./js/core/state.js");
        return {
            seed: Number(state.worldSeed), shape: state.worldOptions?.shape,
            climate: state.worldOptions?.climate, zoom: state.zoom,
            renderScale: state.renderScale, zoomLevel: state.zoomLevel,
        };
    });
}

async function viewportMetrics(page) {
    return page.evaluate(async () => {
        const { state } = await import("./js/core/state.js");
        const main = state.canvas?.getBoundingClientRect();
        const terrain = state.terrainCanvasEl?.getBoundingClientRect();
        return {
            dpr: devicePixelRatio,
            renderScale: Number(state.renderScale) || 1,
            zoom: Number(state.zoom) || 1,
            canvas: { backing: [state.canvas?.width || 0, state.canvas?.height || 0], css: [main?.width || 0, main?.height || 0] },
            terrain: { backing: [state.terrainCanvasEl?.width || 0, state.terrainCanvasEl?.height || 0], css: [terrain?.width || 0, terrain?.height || 0] },
            fallback: Boolean(state.terrainResizeFallback?.isConnected),
            terrainVisible: state.terrainCanvasEl?.style?.opacity === "1",
            restSharp: state.restSharp === true,
            restSharpSettled: state.restSharpSettled === true,
        };
    });
}

function assertBacking(metrics, label) {
    for (const key of ["canvas", "terrain"]) {
        const device = metrics[key];
        const expectedW = Math.round(device.css[0] * metrics.renderScale);
        const expectedH = Math.round(device.css[1] * metrics.renderScale);
        // The renderer floors the parent stage width while the canvas rect can
        // report a fractional CSS width after scrollbar layout. One CSS pixel
        // of rounding is not a blur defect at either scale.
        const toleranceW = Math.max(3, device.css[0] * 0.01);
        const toleranceH = Math.max(3, device.css[1] * 0.01);
        assert.ok(Math.abs(device.backing[0] - expectedW) <= toleranceW,
            `${label}: ${key} backing width ${device.backing[0]} is not CSS ${device.css[0]} x scale ${metrics.renderScale}`);
        assert.ok(Math.abs(device.backing[1] - expectedH) <= toleranceH,
            `${label}: ${key} backing height ${device.backing[1]} is not CSS ${device.css[1]} x scale ${metrics.renderScale}`);
    }
}

async function applyPreset(page, level) {
    await page.locator(`.zoom-preset[data-zoom-level="${level}"]`).click();
    await page.waitForTimeout(150);
    await settle(page);
    // A preset alone anchors on the live pointer/view centre, which differs
    // when the low-end promotion has moved the camera. Use the shipped home
    // control so both the low-end and sharp contexts frame the same realm for
    // the sharpness comparison.
    await page.locator("#center-realm").click();
    await page.waitForTimeout(120);
    await settle(page);
}

async function panMap(page) {
    // A court card over the lower map would swallow the pointer-down and the
    // drag would become a button click, moving each context to a different
    // view. Close it and drag through the open upper map instead.
    await closeEvents(page);
    const box = await page.locator("#canvas").boundingBox();
    await page.mouse.move(box.x + box.width * 0.55, box.y + box.height * 0.30);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width * 0.45, box.y + box.height * 0.62, { steps: 14 });
    await page.mouse.up();
    await settle(page);
}

async function captureZoomSet(page, prefix, full = false) {
    await applyPreset(page, 3);
    const captures = [];
    captures.push(await snapshot(page, `${prefix}-default`, { full }));
    await applyPreset(page, 4);
    captures.push(await snapshot(page, `${prefix}-zoomed-in`, { full }));
    await applyPreset(page, 2);
    // A wide view anchored at the map centre can sit entirely on unexplored
    // frontier, which is fog rather than a terrain defect. Use the shipped
    // home control to return the same zoom to the founded, explored realm.
    await page.locator("#center-realm").click();
    await page.waitForTimeout(180);
    await settle(page);
    captures.push(await snapshot(page, `${prefix}-zoomed-out`, { full }));
    await applyPreset(page, 3);
    await panMap(page);
    captures.push(await snapshot(page, `${prefix}-panned`, { full }));
    return captures;
}

async function resizeThenZoom(page, prefix) {
    await applyPreset(page, 3);
    await page.evaluate(() => {
        window.__resizeProbe = [];
        const start = performance.now();
        const tick = async () => {
            try {
                const { state } = await import("./js/core/state.js");
                const plate = document.querySelector(".tabletop-plate-layer");
                window.__resizeProbe.push({
                    at: Math.round(performance.now() - start),
                    fallback: Boolean(state.terrainResizeFallback?.isConnected),
                    visible: state.terrainCanvasEl?.style?.visibility,
                    opacity: state.terrainCanvasEl?.style?.opacity,
                    plate: plate ? getComputedStyle(plate).display : null,
                });
            } catch { /* page reloading */ }
            if (performance.now() - start < 3000) requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
    });
    const before = await viewportMetrics(page);
    const client = await page.context().newCDPSession(page);
    const next = before.dpr === 1
        ? { width: 1180, height: 820, deviceScaleFactor: 1, mobile: false }
        : { width: 390, height: 844, deviceScaleFactor: 2, mobile: true };
    await client.send("Emulation.setDeviceMetricsOverride", {
        ...next, screenWidth: next.width, screenHeight: next.height,
    });
    await page.setViewportSize({ width: next.width, height: next.height });
    await page.locator("#zoom-in").click({ timeout: 30000 });
    await page.waitForTimeout(80);
    const early = await snapshot(page, `${prefix}-resize-dark-early`);
    const atEarly = await viewportMetrics(page);
    await page.waitForTimeout(700);
    const middle = await snapshot(page, `${prefix}-resize-dark-middle`);
    await settle(page);
    const late = await snapshot(page, `${prefix}-resize-dark-settled`);
    const atLate = await viewportMetrics(page);
    const frames = await page.evaluate(() => window.__resizeProbe || []);
    const fallbackFrames = frames.filter(frame => frame.fallback);
    assert.ok(fallbackFrames.length > 0, "a resize must preserve the old ground while the new raster rebuilds");
    assert.ok(fallbackFrames.every(frame => frame.visible === "hidden" && frame.opacity === "0"),
        "the preserved ground must not sit under a blank visible terrain canvas");
    assert.equal(fallbackFrames.filter(frame => frame.plate === "block").length, 0,
        "the tabletop plate must stay off the preserved ground");
    assert.equal(atLate.fallback, false, "the rebuild must settle and release the preserved ground");
    assert.equal(atLate.terrainVisible, true, "the settled terrain layer must be visible");
    for (const [label, stats] of [["early", early], ["middle", middle], ["settled", late]]) {
        assert.ok(stats.darkShare <= 0.18, `resize ${label} shows a dark map: ${JSON.stringify(stats)}`);
    }
    return {
        before, atEarly, atLate, frames: frames.length, fallbackFrames: fallbackFrames.length,
        captures: { early, middle, late },
    };
}

async function focusFeature(page, feature) {
    await page.bringToFront();
    return page.evaluate(async ({ feature }) => {
        const [{ state }, { CELL }, { revealArea }] = await Promise.all([
            import("./js/core/state.js"),
            import("./js/core/config.js"),
            import("./js/world/world.js"),
        ]);
        const hydrology = state.hydrology;
        if (!hydrology) throw new Error("the realm has no hydrology grid");
        const W = hydrology.width, H = hydrology.height;
        const cx = W / 2, cy = H / 2;
        let best = null;
        for (let y = 2; y < H - 2; y++) {
            for (let x = 2; x < W - 2; x++) {
                const index = y * W + x;
                if (feature === "river") {
                    if (!hydrology.channel[index]) continue;
                } else {
                    if (!hydrology.water[index] || hydrology.channel[index]) continue;
                    const neighbours = [index - 1, index + 1, index - W, index + W];
                    if (!neighbours.some(near => !hydrology.water[near] && !hydrology.channel[near])) continue;
                }
                const distance = Math.hypot(x - cx, y - cy);
                const width = feature === "river" ? Number(hydrology.channelWidth?.[index]) || 1 : 0;
                const around = [index - 1, index + 1, index - W, index + W];
                const waterNeighbours = feature === "river"
                    ? around.filter(near => hydrology.water[near]).length
                    : 0;
                const channelNeighbours = feature === "river"
                    ? around.filter(near => hydrology.channel[near]).length
                    : 0;
                // A headwater channel is one pixel wide under a closed canopy.
                // Prefer a wide reach at a river mouth so the live view shows
                // authored water, not only the hydrology count under trees.
                // A river mouth becomes open water on screen; prefer an inland
                // reach inside the settled district, with land on both banks.
                const widthPenalty = Math.max(0, width - 1.5) * 4;
                const score = feature === "river"
                    ? distance + widthPenalty + waterNeighbours * 12 + channelNeighbours * 4 + (distance > 24 ? 1000 : 0)
                    : distance;
                if (!best || score < best.score) best = { x, y, distance, width, waterNeighbours, channelNeighbours, score };
            }
        }
        if (!best) throw new Error(`the realm has no ${feature} tile`);
        const zoom = feature === "river" ? 1.6 : 1.35;
        // Survey the feature through the production reveal rule. The old proof
        // set the whole explored grid to true, which removed the fog mask by
        // hand and could hide a real fog or bank defect at the chosen view.
        revealArea(best.x, best.y, 12);
        state.zoom = zoom;
        state.zoomTarget = zoom;
        state.zoomAnchor = null;
        state.isPaused = true;
        state.camera.x = (best.x + 0.5) * CELL * zoom - state.canvas.width / 2;
        state.camera.y = (best.y + 0.5) * CELL * zoom - state.canvas.height / 2;
        state.terrainCacheRevision = (Number(state.terrainCacheRevision) || 0) + 1;
        return {
            x: best.x, y: best.y, zoom, channelWidth: best.width || 0,
            waterNeighbours: best.waterNeighbours || 0, channelNeighbours: best.channelNeighbours || 0,
        };
    }, { feature });
}

async function riverPixelProof(page, buffer) {
    const points = await page.evaluate(async () => {
        const [{ state }, { CELL }] = await Promise.all([
            import("./js/core/state.js"),
            import("./js/core/config.js"),
        ]);
        const hydrology = state.hydrology;
        const W = hydrology.width, H = hydrology.height;
        const zoom = Number(state.zoom) || 1;
        const cell = CELL * zoom;
        const minX = Math.max(0, Math.floor(state.camera.x / cell));
        const maxX = Math.min(W - 1, Math.ceil((state.camera.x + state.canvas.width) / cell));
        const minY = Math.max(0, Math.floor(state.camera.y / cell));
        const maxY = Math.min(H - 1, Math.ceil((state.camera.y + state.canvas.height) / cell));
        const inside = (x, y) => x >= minX && x <= maxX && y >= minY && y <= maxY;
        const channel = (x, y) => inside(x, y) && Boolean(hydrology.channel[y * W + x]);
        const seen = new Set();
        let best = [];
        for (let y = minY; y <= maxY; y++) {
            for (let x = minX; x <= maxX; x++) {
                const key = y * W + x;
                if (!channel(x, y) || seen.has(key)) continue;
                const queue = [[x, y]];
                const component = [];
                seen.add(key);
                while (queue.length) {
                    const [cx, cy] = queue.pop();
                    component.push([cx, cy]);
                    for (const [nx, ny] of [[cx - 1, cy], [cx + 1, cy], [cx, cy - 1], [cx, cy + 1]]) {
                        const nkey = ny * W + nx;
                        if (!channel(nx, ny) || seen.has(nkey)) continue;
                        seen.add(nkey);
                        queue.push([nx, ny]);
                    }
                }
                if (component.length > best.length) best = component;
            }
        }
        if (best.length < 2) return { componentSize: best.length, samples: [] };
        const xs = best.map(cell => cell[0]), ys = best.map(cell => cell[1]);
        const alongX = Math.max(...xs) - Math.min(...xs) >= Math.max(...ys) - Math.min(...ys);
        best.sort((a, b) => alongX ? (a[0] - b[0] || a[1] - b[1]) : (a[1] - b[1] || a[0] - b[0]));
        // Sample the connected reach evenly. Consecutive samples must stay
        // within a short world distance, or a scattered set of blue pixels
        // could pass as a river.
        const chosen = [];
        const stride = Math.max(1, Math.floor(best.length / 24));
        for (let index = 0; index < best.length; index += stride) chosen.push(best[index]);
        if (chosen[chosen.length - 1] !== best[best.length - 1]) chosen.push(best[best.length - 1]);
        const main = state.canvas.getBoundingClientRect();
        const wrap = document.querySelector("#canvas-wrapper").getBoundingClientRect();
        const scale = Number(state.renderScale) || 1;
        const samples = [];
        for (let index = 0; index < chosen.length; index++) {
            const [x, y] = chosen[index];
            const before = chosen[Math.max(0, index - 1)], after = chosen[Math.min(chosen.length - 1, index + 1)];
            let dx = (after[0] - before[0]) * cell, dy = (after[1] - before[1]) * cell;
            const length = Math.hypot(dx, dy) || 1;
            dx /= length; dy /= length;
            const viewX = (x + 0.5) * cell - state.camera.x;
            const viewY = (y + 0.5) * cell - state.camera.y;
            const centerX = viewX / scale + (main.left - wrap.left);
            const centerY = viewY / scale + (main.top - wrap.top);
            const offset = cell / scale * 1.15;
            samples.push({
                index, x, y,
                center: [centerX, centerY],
                left: [centerX - dy * offset, centerY + dx * offset],
                right: [centerX + dy * offset, centerY - dx * offset],
                gap: index ? Math.hypot(x - chosen[index - 1][0], y - chosen[index - 1][1]) : 0,
            });
        }
        return { componentSize: best.length, samples, width: wrap.width, height: wrap.height };
    });
    if (!points.samples.length) return { ...points, centerWaterRatio: 0, leftBankLandRatio: 0, rightBankLandRatio: 0 };
    const pixels = await page.evaluate(async ({ data, width, height, samples }) => {
        const image = new Image();
        image.src = "data:image/png;base64," + data;
        await image.decode();
        const canvas = document.createElement("canvas");
        canvas.width = image.naturalWidth;
        canvas.height = image.naturalHeight;
        const context = canvas.getContext("2d", { willReadFrequently: true });
        context.drawImage(image, 0, 0);
        const bitmap = context.getImageData(0, 0, canvas.width, canvas.height).data;
        const sx = canvas.width / width, sy = canvas.height / height;
        const sample = ([x, y]) => {
            const px = Math.max(1, Math.min(canvas.width - 2, Math.round(x * sx)));
            const py = Math.max(1, Math.min(canvas.height - 2, Math.round(y * sy)));
            let r = 0, g = 0, b = 0, count = 0;
            for (let oy = -1; oy <= 1; oy++) {
                for (let ox = -1; ox <= 1; ox++) {
                    const i = ((py + oy) * canvas.width + px + ox) * 4;
                    r += bitmap[i]; g += bitmap[i + 1]; b += bitmap[i + 2]; count++;
                }
            }
            return [r / count, g / count, b / count];
        };
        // Water is the only cool, blue-dominant material on this map. Forest,
        // sand and roads keep red at or above blue, so this does not confuse
        // a shaded canopy with a channel.
        // The terrain rivers paint a semi-transparent teal over green, so the
        // blue channel is muted by the ground beneath it. Require a clear blue
        // lead over red and reject green-dominant foliage; the old `b>=g-6`
        // rule missed the blended water entirely.
        const isWater = ([r, g, b]) => b > r + 10 && b > g - 38;
        // Land is simply the complement of the water predicate. The old
        // `g > r + 2` alternative also classified blue-green water as land, so
        // a river with water on both sides could satisfy the bank check.
        const isLand = colour => !isWater(colour);
        let centerWater = 0, leftLand = 0, rightLand = 0, bankPairs = 0, maxGap = 0;
        for (const point of samples) {
            if (isWater(sample(point.center))) centerWater += 1;
            const left = sample(point.left), right = sample(point.right);
            if (isLand(left) || isLand(right)) {
                bankPairs += 1;
                if (isLand(left)) leftLand += 1;
                if (isLand(right)) rightLand += 1;
            }
            maxGap = Math.max(maxGap, point.gap || 0);
        }
        return {
            sampled: samples.length,
            centerWaterRatio: Math.round(centerWater / samples.length * 1000) / 1000,
            leftBankLandRatio: Math.round(leftLand / Math.max(1, bankPairs) * 1000) / 1000,
            rightBankLandRatio: Math.round(rightLand / Math.max(1, bankPairs) * 1000) / 1000,
            bankPairs,
            maxGapCells: Math.round(maxGap * 10) / 10,
        };
    }, { data: buffer.toString("base64"), width: points.width, height: points.height, samples: points.samples });
    return { componentSize: points.componentSize, ...pixels };
}

async function visibleFeatureCount(page, feature) {
    return page.evaluate(async ({ feature }) => {
        const [{ state }, { CELL }] = await Promise.all([
            import("./js/core/state.js"),
            import("./js/core/config.js"),
        ]);
        const hydrology = state.hydrology;
        const zoom = Number(state.zoom) || 1;
        const cell = CELL * zoom;
        const minX = Math.max(0, Math.floor(state.camera.x / cell));
        const maxX = Math.min(hydrology.width - 1, Math.ceil((state.camera.x + state.canvas.width) / cell));
        const minY = Math.max(0, Math.floor(state.camera.y / cell));
        const maxY = Math.min(hydrology.height - 1, Math.ceil((state.camera.y + state.canvas.height) / cell));
        let count = 0, edges = 0;
        for (let y = minY; y <= maxY; y++) {
            for (let x = minX; x <= maxX; x++) {
                const index = y * hydrology.width + x;
                if (feature === "river") {
                    if (hydrology.channel[index]) count += 1;
                } else if (hydrology.water[index] && !hydrology.channel[index]) {
                    count += 1;
                    if ([index - 1, index + 1, index - hydrology.width, index + hydrology.width]
                        .some(near => !hydrology.water[near] && !hydrology.channel[near])) edges += 1;
                }
            }
        }
        return { count, edges, tiles: { minX, maxX, minY, maxY } };
    }, { feature });
}

const probe = await checkBrowser();
if (!probe.ok) {
    printBrowserHelp(probe.error);
    process.exit(1);
}
await mkdir(OUT, { recursive: true });

let server = null;
let base = LIVE_BASE;
if (!base) {
    server = serveGame();
    await new Promise(listen => server.listen(0, "127.0.0.1", listen));
    base = "http://127.0.0.1:" + server.address().port;
}
const version = await fetch(`${base}/version.json?terrain=${Date.now()}`, { cache: "no-store" })
    .then(response => response.ok ? response.json() : null).catch(() => null);
const localCommit = (() => {
    try { return execFileSync("git", ["rev-parse", "HEAD"], { cwd: ROOT, encoding: "utf8" }).trim(); }
    catch { return "local"; }
})();
const commit = String(version?.commit || localCommit);
if (EXPECTED_COMMIT) {
    assert.equal(commit, EXPECTED_COMMIT, `the host serves ${commit}, expected ${EXPECTED_COMMIT}`);
}
if (LIVE_BASE) {
    // pages.dev is a production host; match only a real local hostname instead
    // of any URL that happens to contain the letters"dev".
    const host = new URL(base).hostname.toLowerCase();
    assert.ok(host !== "localhost" && host !== "127.0.0.1" && host !== "::1"
        && !host.endsWith(".localhost"), "live evidence must not use a local origin");
}

const browser = await chromium.launch(browserLaunchOptions());
const pageErrors = [];
let report = null;
try {
    const desktopContext = await browser.newContext({
        viewport: DESKTOP, deviceScaleFactor: 1, reducedMotion: "reduce",
    });
    const desktop = await desktopContext.newPage();
    desktop.__base = base;
    desktop.on("pageerror", error => pageErrors.push("desktop: " + error.message));
    desktop.on("console", message => {
        if (message.type() === "error") pageErrors.push("desktop console: " + message.text());
    });
    const desktopScene = await startRealm(desktop, { shape: "inland", renderScale: 1 });
    const desktopMetrics = await viewportMetrics(desktop);
    assertBacking(desktopMetrics, "desktop default");
    assert.equal(desktopMetrics.dpr, 1);
    assert.equal(desktopMetrics.renderScale, 1);
    const desktopCaptures = await captureZoomSet(desktop, "desktop", true);
    // Finish the desktop resize proof before the DPR 2 pages exist. Keeping
    // three full software canvases alive through a 4x matrix starved the
    // compositor and made a later settle look like a rendering failure.
    const desktopResize = await resizeThenZoom(desktop, "desktop");
    await desktopContext.close();

    const phoneContext = await browser.newContext({
        viewport: PHONE, deviceScaleFactor: 2, isMobile: true, hasTouch: true,
        reducedMotion: "reduce",
    });
    const phone = await phoneContext.newPage();
    phone.__base = base;
    phone.on("pageerror", error => pageErrors.push("phone: " + error.message));
    phone.on("console", message => {
        if (message.type() === "error") pageErrors.push("phone console: " + message.text());
    });
    const phoneClient = await phoneContext.newCDPSession(phone);
    await phoneClient.send("Emulation.setFocusEmulationEnabled", { enabled: true }).catch(() => {});
    if (CPU_THROTTLE > 0) await phoneClient.send("Emulation.setCPUThrottlingRate", { rate: CPU_THROTTLE });
    const phoneScene = await startRealm(phone, { renderScale: 0.7, frameLimit: 60 });
    const phoneMetrics = await viewportMetrics(phone);
    assertBacking(phoneMetrics, "phone low-end");
    assert.equal(phoneMetrics.dpr, 2);
    assert.ok(Math.abs(phoneMetrics.renderScale - 2) < 0.01,
        `the settled low-end phone must be a full 2x raster, got ${phoneMetrics.renderScale}`);
    assert.equal(phoneMetrics.restSharp, true,
        "the low-end phone must mark the promoted rest raster");
    assert.ok(phoneMetrics.terrain.backing[0] >= phoneMetrics.terrain.css[0] * 1.9,
        `the low-end terrain must track DPR 2 at rest: ${JSON.stringify(phoneMetrics)}`);
    const phoneCaptures = await captureZoomSet(phone, "phone-dpr2-lowend", true);

    // Compare the two backings on the SAME page and scene. The shipped
    // Settings control switches the saved render scale to100% without a
    // reload; replaying the same four views removes realm, camera and forest
    // detail from the comparison, so the only variable is the backing store.
    await phone.locator("#settings-btn").click();
    await phone.locator("#settings-modal").waitFor({ state: "visible", timeout: 30000 });
    await phone.locator("#settings-render-scale").selectOption("100");
    await phone.locator("#settings-close").click();
    await phone.waitForFunction(async () => {
        const { state } = await import("./js/core/state.js");
        const camera = await import("./js/presentation/camera.js");
        return Math.abs(Number(camera.renderScaleDiagnostics().requested) - 1) < 0.001
            && Number(state.renderScale) >= 1.99;
    }, null, { timeout: 30000 });
    const sharpScene = phoneScene;
    const sharpMetrics = await viewportMetrics(phone);
    assertBacking(sharpMetrics, "phone sharp");
    assert.equal(sharpMetrics.dpr, 2);
    assert.equal(sharpMetrics.renderScale, 2, `the default phone path must be a 2x backing store, got ${sharpMetrics.renderScale}`);
    const sharpCaptures = await captureZoomSet(phone, "phone-dpr2-sharp", true);
    // The promoted low-end raster must match the sharp path, not sit at
    // two-thirds of it. Compare every view, because one soft preset would
    // otherwise slip through a single-frame check.
    for (let index = 0; index < sharpCaptures.length; index++) {
        const low = phoneCaptures[index], high = sharpCaptures[index];
        assert.ok(low.terrainSharpness >= high.terrainSharpness * 0.9,
            `low-end ${low.file} terrain sharpness ${low.terrainSharpness} is below 90% of the sharp path ${high.terrainSharpness}`);
    }

    const phoneResize = await resizeThenZoom(phone, "phone-dpr2-lowend");

    const coastContext = await browser.newContext({
        viewport: DESKTOP, deviceScaleFactor: 1, reducedMotion: "reduce",
    });
    const coast = await coastContext.newPage();
    coast.__base = base;
    coast.on("pageerror", error => pageErrors.push("coast: " + error.message));
    const coastScene = await startRealm(coast, {
        shape: "coastal", climate: "coastal", renderScale: 1,
        sliders: { "world-water": 64, "world-coastline": 84, "world-rivers": 92 },
    });
    const coastFocus = await focusFeature(coast, "coast");
    await settle(coast);
    const coastVisible = await visibleFeatureCount(coast, "coast");
    assert.ok(coastVisible.edges >= 2, `coastal view shows no land/sea edge: ${JSON.stringify(coastVisible)}`);
    const coastCapture = await snapshot(coast, "live-coastal");

    // The coast realm has the same live hydrology grid. Keep the river view
    // inside the settled coastal region: the nearest channel there is also a
    // district the player can pan to, instead of a raw far-frontier crop.
    const riverFocus = await focusFeature(coast, "river");
    await settle(coast);
    const riverVisible = await visibleFeatureCount(coast, "river");
    assert.ok(riverVisible.count >= 1, `river view shows no channel: ${JSON.stringify(riverVisible)}`);
    const riverCapture = await snapshot(coast, "live-river");
    assert.ok(riverCapture.sharpness >= 2.5,
        `river view must show crisp banks, not a stretched frontier crop: ${JSON.stringify(riverCapture)}`);
    const riverBuffer = await coast.locator("#canvas-wrapper").screenshot({ type: "png", animations: "disabled" });
    const riverPixels = await riverPixelProof(coast, riverBuffer);
    // Prove the drawn river, not only the hydrology array: the connected reach
    // must stay visibly wet across its whole visible length, and the sampled
    // land on both sides must stay dry. A blue channel count alone could pass
    // over a tiled canopy or a broken bank.
    assert.ok(riverPixels.componentSize >= 5,
        `river view must contain one contiguous channel reach: ${JSON.stringify(riverPixels)}`);
    assert.ok(riverPixels.sampled >= 5 && riverPixels.maxGapCells <= 4.5,
        `river samples must follow the flow without gaps: ${JSON.stringify(riverPixels)}`);
    assert.ok(riverPixels.centerWaterRatio >= 0.7,
        `the river centreline must read as water: ${JSON.stringify(riverPixels)}`);
    assert.ok(riverPixels.bankPairs >= 4,
        `the river view must expose both banks: ${JSON.stringify(riverPixels)}`);
    assert.ok(riverPixels.leftBankLandRatio >= 0.6 && riverPixels.rightBankLandRatio >= 0.6,
        `both river banks must read as land: ${JSON.stringify(riverPixels)}`);

    assert.deepEqual(pageErrors, [], "the proof must not raise page errors");
    report = {
        schemaVersion: 1,
        kind: "terrain-sharpness-proof",
        generatedAt: new Date().toISOString(),
        host: base,
        commit,
        expectedCommit: EXPECTED_COMMIT || null,
        commitSource: version?.commit ? "/version.json" : "git",
        viewport: { desktop: DESKTOP, phone: PHONE },
        dpr: { desktop: 1, phone: 2 },
        cpuThrottle: CPU_THROTTLE,
        lowEndRenderScale: 0.7,
        desktop: { scene: desktopScene, metrics: desktopMetrics, captures: desktopCaptures, resize: desktopResize },
        phone: { scene: phoneScene, metrics: phoneMetrics, captures: phoneCaptures, resize: phoneResize },
        phoneSharp: { scene: sharpScene, metrics: sharpMetrics, captures: sharpCaptures },
        coastal: { scene: coastScene, focus: coastFocus, visible: coastVisible, capture: coastCapture },
        river: { scene: coastScene, focus: riverFocus, visible: riverVisible, capture: riverCapture, pixels: riverPixels },
        pageErrors,
    };
    await writeFile(join(OUT, "proof.json"), JSON.stringify(report, null, 2) + "\n");
    console.log("TERRAIN_SHARPNESS_PROOF " + JSON.stringify({
        ok: true, host: base, commit,
        desktopCanvas: desktopMetrics.canvas, phoneCanvas: phoneMetrics.canvas,
        phoneRenderScale: phoneMetrics.renderScale, sharpPhoneRenderScale: sharpMetrics.renderScale,
        desktopCaptures: desktopCaptures.length, phoneCaptures: phoneCaptures.length,
        coastEdges: coastVisible.edges, riverChannels: riverVisible.count,
        riverPixels,
    }));
} finally {
    await browser.close().catch(() => {});
    if (server) await new Promise(close => server.close(close));
}
export { report };
