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

async function snapshot(page, name, { full = false } = {}) {
    // Other viewport contexts stay open. A background page can serve a stale
    // presented frame even when its state is settled, so the still is taken
    // only after this page owns the foreground.
    await page.bringToFront();
    // A court event can stay open over a paused realm and hide the lower map.
    // Dismiss it immediately before the still so the proof shows terrain.
    await closeEvents(page);
    await page.waitForTimeout(180);
    // Always measure the map itself. A full-page phone still includes the dark
    // navigation chrome and would dilute or inflate a map-luminance reading.
    const map = page.locator("#canvas-wrapper");
    const mapBuffer = await map.screenshot({ type: "png", animations: "disabled" });
    if (full) await page.screenshot({ path: join(OUT, name + ".png"), type: "png", animations: "disabled" });
    else await writeFile(join(OUT, name + ".png"), mapBuffer);
    const stats = await imageStats(page, mapBuffer, name);
    assert.ok(stats.darkShare <= 0.18, `${name}: ${stats.darkShare * 100}% of the map is dark (${JSON.stringify(stats)})`);
    assert.ok(stats.sharpness >= 1.2, `${name}: the centre of the map has no local detail, likely a stretched bitmap (${JSON.stringify(stats)})`);
    return { file: name + ".png", ...stats };
}

async function settle(page) {
    await page.waitForFunction(async () => {
        const [{ state }, terrain] = await Promise.all([
            import("./js/core/state.js"),
            import("./js/presentation/rendering/terrain.js"),
        ]);
        const surface = state.terrainCanvasEl;
        const transform = String(surface?.style?.transform || "");
        const visible = Boolean(surface)
            && surface.style.opacity !== "0"
            && surface.style.visibility !== "hidden"
            && getComputedStyle(surface).opacity !== "0";
        // A finished raster can exist one presentation behind the visible
        // layer. Require the live surface too, or a slow host captures the
        // stretched gap underlay and calls it a blurred river.
        return state.hasStarted === true && !state.terrainResizeFallback
            && terrain.isTerrainDetailSettled() && visible
            && (!transform || transform === "translate(0px, 0px) scale(1)");
    }, null, { timeout: 90000 });
    await page.waitForTimeout(600);
}

async function closeEvents(page) {
    // A paused realm can keep an informational court event over the lower map.
    // Use the same close handler as the red X and also drop the visible class:
    // the next queued event must not slide back in between the click and still.
    await page.evaluate(async () => {
        const [{ clearTimelineNotifications }] = await Promise.all([
            import("./js/presentation/event-notifications.js"),
        ]);
        // Clear the queue, not only the active card: dismissing one card
        // schedules the next after 240 ms, which is exactly when a screenshot
        // used to open over the lower map.
        clearTimelineNotifications();
        const box = document.getElementById("event-notification");
        if (box) {
            box.classList.add("hidden");
            box.classList.remove("is-visible");
        }
    }).catch(() => {});
    await page.waitForTimeout(120);
}

async function startRealm(page, options = {}) {
    const {
        seed = SEED, shape = "inland", climate = "temperate",
        renderScale = 1, frameLimit = 60, sliders = {},
    } = options;
    await page.addInitScript(({ renderScale, frameLimit }) => {
        try {
            localStorage.setItem("kings-and-cards:settings:v1",
                JSON.stringify({ renderScale, frameLimit, forestPerformance: renderScale < 1 }));
        } catch { /* storage is optional */ }
    }, { renderScale, frameLimit });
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
    }, String(seed), { timeout: 60000 });
    // Direct activation avoids Playwright waiting on the first simulation
    // navigation while the 4x CPU throttle is warming a large realm.
    await page.evaluate(() => document.getElementById("start-new-game-btn")?.click());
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
}

async function panMap(page) {
    const box = await page.locator("#canvas").boundingBox();
    await page.mouse.move(box.x + box.width * 0.62, box.y + box.height * 0.52);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width * 0.42, box.y + box.height * 0.44, { steps: 14 });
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
    captures.push(await snapshot(page, `${prefix}-zoomed-out`, { full }));
    await applyPreset(page, 3);
    await panMap(page);
    captures.push(await snapshot(page, `${prefix}-panned`, { full }));
    return captures;
}

async function resizeThenZoom(page) {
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
    await page.evaluate(() => document.querySelector("#zoom-in")?.click());
    await page.waitForTimeout(80);
    const early = await snapshot(page, "resize-dark-early");
    const atEarly = await viewportMetrics(page);
    await page.waitForTimeout(700);
    const middle = await snapshot(page, "resize-dark-middle");
    await settle(page);
    const late = await snapshot(page, "resize-dark-settled");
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
        const [{ state }, { CELL }] = await Promise.all([
            import("./js/core/state.js"),
            import("./js/core/config.js"),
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
        state.explored = Array.from({ length: state.worldW }, () => Array(state.worldH).fill(true));
        state.fogDirty = true;
        state.fogExploredRef = null;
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
    const desktopCaptures = await captureZoomSet(desktop, "desktop");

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
    assert.ok(Math.abs(phoneMetrics.renderScale - 0.98) < 0.01,
        `phone low-end scale must be 0.98 device pixels, got ${phoneMetrics.renderScale}`);
    const phoneCaptures = await captureZoomSet(phone, "phone-dpr2-lowend", true);

    // The default phone path is the sharp one: a full 2x terrain and game
    // backing store at 600x900 DPR 2. Capture it at the same four views so the
    // low-end throttle can be compared with the default without mixing files.
    const sharpContext = await browser.newContext({
        viewport: PHONE, deviceScaleFactor: 2, isMobile: true, hasTouch: true,
        reducedMotion: "reduce",
    });
    const sharp = await sharpContext.newPage();
    sharp.__base = base;
    sharp.on("pageerror", error => pageErrors.push("phone-sharp: " + error.message));
    sharp.on("console", message => {
        if (message.type() === "error") pageErrors.push("phone-sharp console: " + message.text());
    });
    const sharpClient = await sharpContext.newCDPSession(sharp);
    await sharpClient.send("Emulation.setFocusEmulationEnabled", { enabled: true }).catch(() => {});
    if (CPU_THROTTLE > 0) await sharpClient.send("Emulation.setCPUThrottlingRate", { rate: CPU_THROTTLE });
    const sharpScene = await startRealm(sharp, { renderScale: 1, frameLimit: 60 });
    const sharpMetrics = await viewportMetrics(sharp);
    assertBacking(sharpMetrics, "phone sharp");
    assert.equal(sharpMetrics.dpr, 2);
    assert.equal(sharpMetrics.renderScale, 2, `the default phone path must be a 2x backing store, got ${sharpMetrics.renderScale}`);
    const sharpCaptures = await captureZoomSet(sharp, "phone-dpr2", true);

    const desktopResize = await resizeThenZoom(desktop);
    const phoneResize = await resizeThenZoom(phone);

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
        river: { scene: coastScene, focus: riverFocus, visible: riverVisible, capture: riverCapture },
        pageErrors,
    };
    await writeFile(join(OUT, "proof.json"), JSON.stringify(report, null, 2) + "\n");
    console.log("TERRAIN_SHARPNESS_PROOF " + JSON.stringify({
        ok: true, host: base, commit,
        desktopCanvas: desktopMetrics.canvas, phoneCanvas: phoneMetrics.canvas,
        phoneRenderScale: phoneMetrics.renderScale, sharpPhoneRenderScale: sharpMetrics.renderScale,
        desktopCaptures: desktopCaptures.length, phoneCaptures: phoneCaptures.length,
        coastEdges: coastVisible.edges, riverChannels: riverVisible.count,
    }));
} finally {
    await browser.close().catch(() => {});
    if (server) await new Promise(close => server.close(close));
}
export { report };
