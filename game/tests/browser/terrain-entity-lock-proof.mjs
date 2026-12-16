// Player-perspective terrain/entity lock proof.
//
// Starts a fresh realm through the visible start screen, then uses the real
// wheel, drag, edge drag, keyboard pan and zoom preset controls. Fresh frames
// are captured before, during and after each move at city-dense and frontier
// views, on desktop and on the 600x900 CSS DPR 2, 4x CPU-throttled software
// phone profile. Every pair is compared in pixels: the before frame is mapped
// with the exact camera/zoom change, then the best alignment shift is measured
// separately for green terrain features and warm building/roof pixels. A locked
// world gives ~0 px shift for both classes and ~0 relative drift; a frozen
// background or sliding building layer makes the two shifts disagree.
//
// Also rejects dark cut-out ground and flat, textureless floor tiles.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createServer } from "node:http";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { extname, join, resolve, sep } from "node:path";
import { chromium } from "playwright";
import { browserLaunchOptions, checkBrowser, printBrowserHelp } from "./browser-preflight.mjs";

const ROOT = resolve(process.cwd());
const EXPLICIT_BASE = process.env.TERRAIN_LOCK_BASE_URL || process.env.BASE_URL || "";
const OUT = resolve(process.env.TERRAIN_LOCK_OUT
    || join(ROOT, "..", "artifacts", "terrain-entity-lock"));
const EXPECTED_COMMIT = (process.env.EXPECTED_COMMIT || "").trim();
const SEED = Number(process.env.TERRAIN_LOCK_SEED || 20261214);
const PROFILES = (process.env.TERRAIN_LOCK_PROFILES || "desktop,phone").split(",").map(s => s.trim()).filter(Boolean);
const LABEL_PREFIX = process.env.TERRAIN_LOCK_PREFIX || "";
const CPU_THROTTLE = Math.max(0, Number(process.env.TERRAIN_LOCK_CPU_THROTTLE ?? 4));
const FULL_PAGE = process.env.TERRAIN_LOCK_FULL_PAGE === "1";
const DRIFT_MAX_CSS = Number(process.env.TERRAIN_LOCK_DRIFT_MAX || 1.6);
// A preset zoom that crosses an artwork tier redraws buildings with a new
// silhouette, so its red-pixel mask can disagree with terrain by one grid
// step even when both layers follow the same camera. Same-tier moves keep the
// strict 1.6 CSS px drift budget; tier crossings still bound each layer's own
// shift to 3 CSS px and relative drift to 4.5 CSS px.
const CROSS_TIER_DRIFT_MAX_CSS = Number(process.env.TERRAIN_LOCK_CROSS_TIER_DRIFT_MAX || 4.5);
const TERRAIN_SHIFT_MAX_CSS = Number(process.env.TERRAIN_LOCK_SHIFT_MAX || 1.5);
const WRITE_FRAMES = process.env.TERRAIN_LOCK_WRITE_FRAMES !== "0";

const MIME = {
    ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8",
    ".css": "text/css; charset=utf-8", ".json": "application/json", ".png": "image/png",
    ".jpg": "image/jpeg", ".webp": "image/webp", ".svg": "image/svg+xml",
    ".woff2": "font/woff2", ".mp3": "audio/mpeg", ".wav": "audio/wav",
};

const probe = await checkBrowser();
if (!probe.ok) {
    printBrowserHelp(probe.error);
    process.exit(1);
}

let server = null;
let base = EXPLICIT_BASE.replace(/\/+$/, "");
if (!base) {
    server = createServer(async (request, response) => {
        try {
            const pathname = decodeURIComponent(new URL(request.url || "/", "http://127.0.0.1").pathname);
            const file = resolve(ROOT, pathname === "/" ? "index.html" : pathname.slice(1));
            if (file !== ROOT && !file.startsWith(ROOT + sep)) {
                response.writeHead(403).end("forbidden");
                return;
            }
            const body = await readFile(file);
            response.writeHead(200, {
                "content-type": MIME[extname(file)] || "application/octet-stream",
                "cache-control": "no-store",
            });
            response.end(body);
        } catch {
            response.writeHead(404).end("missing");
        }
    });
    await new Promise(done => server.listen(0, "127.0.0.1", done));
    base = "http://127.0.0.1:" + server.address().port;
}
await mkdir(OUT, { recursive: true });

const head = (() => {
    try { return execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim(); } catch { return ""; }
})();
let versionInfo = null;
try {
    const response = await fetch(base + "/version.json?lock=" + Date.now());
    versionInfo = await response.json();
} catch { /* local static server has no version.json */ }
if (EXPECTED_COMMIT && versionInfo?.commit && versionInfo.commit !== EXPECTED_COMMIT) {
    throw new Error(`served commit ${versionInfo.commit} does not match expected ${EXPECTED_COMMIT}`);
}
console.log("SERVED", JSON.stringify({ base, head, versionInfo }));

const browser = await chromium.launch({
    ...browserLaunchOptions(),
    args: [...browserLaunchOptions().args, "--disable-accelerated-2d-canvas", "--disable-gpu-compositing"],
});

const TRACE = process.env.TERRAIN_LOCK_TRACE === "1";
const trace = (...args) => { if (TRACE) console.log("TRACE", ...args); };
const medianOf = values => {
    const sorted = values.filter(Number.isFinite).sort((a, b) => a - b);
    if (!sorted.length) return 0;
    const middle = Math.floor(sorted.length / 2);
    return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
};
const failures = [];
const results = [];
function check(condition, message) {
    if (condition) return;
    failures.push(message);
    console.log("CHECK_FAIL", message);
}

async function closeEvents(page) {
    let closedAny = false;
    for (let attempt = 0; attempt < 14; attempt++) {
        const close = page.locator("#event-notification-close");
        if (await close.isVisible().catch(() => false)) {
            await close.click({ timeout: 4000 }).catch(() => {});
            closedAny = true;
            await page.waitForTimeout(180);
            continue;
        }
        // A closed notice can schedule the next queued card after 240 ms, and
        // the queue enforces a 1.4 s minimum interval. A short 260 ms check
        // missed a queued card on a slow phone; it then appeared mid-drag and
        // covered the moving frame. Once a card was closed, wait past both
        // timers and recheck before treating the queue as drained.
        await page.waitForTimeout(closedAny ? 1700 : 320);
        if (await close.isVisible().catch(() => false)) continue;
        if (closedAny) {
            await page.waitForTimeout(350);
            if (!(await close.isVisible().catch(() => false))) break;
        } else {
            break;
        }
    }
    for (const selector of ["#realm-event-modal .modal-close", "#realm-event-modal [data-close-modal]", "#big-message .modal-close"]) {
        const control = page.locator(selector).first();
        if (await control.isVisible().catch(() => false)) {
            await control.click({ timeout: 3000 }).catch(() => {});
            await page.waitForTimeout(120);
        }
    }
    // Closing a notice can leave the pointer resting at a viewport edge over a
    // HUD control. Edge pan now follows the whole viewport, so park the pointer
    // in the middle between interactions just as a player moves off the edge.
    const viewport = page.viewportSize();
    if (viewport) await page.mouse.move(viewport.width / 2, viewport.height / 2).catch(() => {});
    await page.waitForTimeout(60);
}

async function startRealm(page) {
    await page.goto(base + "/?terrainLock=" + Date.now(), { waitUntil: "domcontentloaded", timeout: 90000 });
    await page.bringToFront();
    await page.locator("#start-screen").waitFor({ state: "visible", timeout: 60000 });
    await page.locator("#world-seed-input").fill(String(SEED));
    await page.locator("#player-name-input").fill("Lock Proof");
    await page.waitForFunction(seed => {
        const button = document.getElementById("start-new-game-btn");
        const status = document.querySelector("#world-preview-status")?.textContent || "";
        return status.includes("SEED " + seed) && button && !button.disabled;
    }, String(SEED), { timeout: 90000 });
    await page.locator("#start-new-game-btn").click({ timeout: 120000 });
    await page.locator("#start-screen").waitFor({ state: "hidden", timeout: 120000 });
    await page.waitForFunction(async () => (await import("./js/core/state.js")).state.hasStarted === true, null, { timeout: 30000 });
    await page.waitForTimeout(700);
    await pauseIfNeeded(page);
    await closeEvents(page);
}

async function pauseIfNeeded(page) {
    const paused = await page.evaluate(async () => (await import("./js/core/state.js")).state.isPaused === true);
    if (!paused) {
        await page.locator("#pause-btn").click({ timeout: 5000 }).catch(() => {});
        await page.waitForTimeout(180);
    }
}

async function stateProbe(page) {
    return page.evaluate(async () => {
        const [{ state }, terrain, chunkStore] = await Promise.all([
            import("./js/core/state.js"),
            import("./js/presentation/rendering/terrain.js"),
            import("./js/world/chunk-store.js"),
        ]);
        const canvas = state.canvas;
        const overlay = terrain.terrainOverlayStateForTest?.() || { ready: true, active: false, building: false };
        const frontierPending = chunkStore.frontierVisibleBakeStats?.().pending || 0;
        const cellPx = 48 * (Number(state.zoom) || 1);
        const viewsFrontier = Boolean(state.frontier?.enabled) && Boolean(canvas) && (
            state.camera.x < 0 || state.camera.y < 0
            || state.camera.x + canvas.width > (Number(state.worldW) || 0) * cellPx
            || state.camera.y + canvas.height > (Number(state.worldH) || 0) * cellPx);
        const surface = state.terrainCanvasEl;
        const rect = canvas?.getBoundingClientRect();
        const style = surface?.style || {};
        const computed = surface ? getComputedStyle(surface) : null;
        return {
            zoom: Number(state.zoom), zoomTarget: Number(state.zoomTarget),
            zoomAnchor: Boolean(state.zoomAnchor),
            zoomLevel: state.zoomLevel, renderScale: Number(state.renderScale),
            cam: { x: Number(state.camera?.x) || 0, y: Number(state.camera?.y) || 0 },
            canvasW: canvas?.width || 0, canvasH: canvas?.height || 0,
            box: rect ? { x: rect.x, y: rect.y, width: rect.width, height: rect.height } : null,
            worldW: Number(state.worldW) || 0, worldH: Number(state.worldH) || 0,
            explored: state.explored, paused: state.isPaused === true,
            mapPanning: state.mapPanning === true,
            fallback: Boolean(state.terrainResizeFallback),
            detail: terrain.terrainDetailStateForTest(),
            settled: terrain.isTerrainDetailSettled(),
            surfaceVisible: Boolean(surface) && style.opacity !== "0" && style.visibility !== "hidden"
                && computed?.opacity !== "0" && computed?.visibility !== "hidden",
            surfaceTransform: style.transform || "",
            surfaceZ: style.zIndex || "",
            canvasZ: state.canvas?.style?.zIndex || "",
            restSharp: state.restSharp === true, restSharpSettled: state.restSharpSettled === true,
            overlayReady: overlay.ready === true,
            overlayBuilding: overlay.building === true,
            frontierPending, viewsFrontier,
        };
    });
}

async function waitSettled(page, timeout = 180000, options = {}) {
    const started = Date.now();
    let stable = 0;
    let last = null;
    let polls = 0;
    while (Date.now() - started < timeout) {
        const p = await stateProbe(page);
        last = p;
        if (TRACE && (++polls % 8 === 1)) trace("waitSettled", JSON.stringify({ ms: Date.now() - started, zoom: p.zoom, zt: p.zoomTarget, rs: p.renderScale, rest: p.restSharp, restSettled: p.restSharpSettled, settled: p.settled, vis: p.surfaceVisible, pan: p.mapPanning, fallback: p.fallback, tr: p.surfaceTransform }));
        const transformIdentity = !p.surfaceTransform || /^translate\(0(?:px)?, 0(?:px)?\) scale\(1\)$/.test(p.surfaceTransform);
        const promotedIdle = p.restSharp !== true || p.restSharpSettled === true;
        const overlayReady = options.overlay !== true || p.overlayReady === true;
        const frontierReady = options.frontier !== true || p.frontierPending === 0;
        const ready = p.settled && p.surfaceVisible && !p.fallback
            && promotedIdle && !p.mapPanning && p.zoomAnchor !== true
            && Math.abs(p.zoom - p.zoomTarget) < 0.0006
            && transformIdentity && overlayReady && frontierReady;
        stable = ready ? stable + 1 : 0;
        if (stable >= 2) {
            await page.waitForTimeout(350);
            return stateProbe(page);
        }
        await page.waitForTimeout(320);
    }
    throw new Error("terrain did not settle: " + JSON.stringify(last));
}

async function snapshotOnce(page, label) {
    trace("snapshot:start", label);
    // Let the last rendered frame land before reading UI masks and taking the
    // shot. Under the 4x CPU throttle a moving drag can still show the previous
    // building pass, which lowers the building alignment score even though the
    // camera and terrain are already in step.
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(resolve, 60)))));
    const data = await page.evaluate(async () => {
        // On a phone the document scrolls. Bring the canvas fully into view
        // before measuring it so the screenshot clip and the mask boxes share
        // one viewport origin. A canvas already in view does not scroll during
        // a drag capture.
        const canvasEl = document.getElementById("canvas");
        const before = canvasEl.getBoundingClientRect();
        if (before.left < 0 || before.top < 0 || before.right > innerWidth || before.bottom > innerHeight) {
            canvasEl.scrollIntoView({ block: "nearest", inline: "nearest" });
        }
        const [{ state }, { CELL }] = await Promise.all([
            import("./js/core/state.js"),
            import("./js/core/config.js"),
        ]);
        const canvas = state.canvas;
        const box = canvas.getBoundingClientRect();
        const buildings = [];
        for (const entity of state.entities) {
            if (entity.dead || typeof entity.isBuilding !== "function" || !entity.isBuilding()) continue;
            const sx = entity.x * CELL * state.zoom - state.camera.x;
            const sy = entity.y * CELL * state.zoom - state.camera.y;
            if (sx < 0 || sy < 0 || sx > canvas.width || sy > canvas.height) continue;
            buildings.push({
                id: entity.id, type: entity.type, x: entity.x, y: entity.y,
                sx: Math.round(sx * 10) / 10, sy: Math.round(sy * 10) / 10,
                explored: Boolean(state.explored?.[Math.floor(entity.x)]?.[Math.floor(entity.y)]),
            });
        }
        const masks = [];
        for (const el of document.querySelectorAll("#canvas-wrapper *")) {
            if (el.tagName === "CANVAS" || el.classList.contains("stage-grain")) continue;
            if (el.getAttribute("aria-hidden") === "true") continue;
            const cs = getComputedStyle(el);
            if (cs.display === "none" || cs.visibility === "hidden" || Number(cs.opacity) === 0) continue;
            const r = el.getBoundingClientRect();
            if (r.width < 3 || r.height < 3) continue;
            if (r.width * r.height > box.width * box.height * 0.45) continue;
            if (r.right < box.x || r.bottom < box.y || r.left > box.right || r.top > box.bottom) continue;
            masks.push([r.x - box.x, r.y - box.y, r.width, r.height]);
        }
        const surface = state.terrainCanvasEl;
        return {
            zoom: Number(state.zoom), zoomTarget: Number(state.zoomTarget),
            camX: Number(state.camera.x), camY: Number(state.camera.y),
            renderScale: Number(state.renderScale),
            canvasW: canvas.width, canvasH: canvas.height,
            box: { x: box.x, y: box.y, width: box.width, height: box.height },
            dpr: devicePixelRatio, worldW: state.worldW, worldH: state.worldH,
            mapPanning: state.mapPanning === true, paused: state.isPaused === true,
            frontierEnabled: state.frontier?.enabled === true,
            terrainZ: surface?.style?.zIndex || "", canvasZ: canvas.style.zIndex || "",
            terrainVisible: surface ? surface.style.opacity !== "0" && surface.style.visibility !== "hidden" : false,
            terrainTransform: surface?.style?.transform || "",
            buildingCountInView: buildings.length,
            buildings: buildings.slice(0, 12),
            masks,
        };
    });
    // Never click UI here: a snapshot can be taken while the pointer is held
    // down for a drag capture, and a synthetic click would move the pointer and
    // pan the map in the middle of the measured frame.
    // The page.screenshot clip is in viewport CSS pixels, the same space as
    // getBoundingClientRect. The canvas is fully in view after the scroll
    // check in the evaluate above, so the clip is never clamped to the top bar.
    const clip = {
        x: data.box.x,
        y: data.box.y,
        width: data.box.width,
        height: data.box.height,
    };
    trace("snapshot:shot", label, JSON.stringify({ box: data.box, clip, pan: data.mapPanning, zoom: data.zoom, rs: data.renderScale }));
    const buffer = await page.screenshot({ type: "png", clip, animations: "disabled" });
    trace("snapshot:done", label);
    const name = LABEL_PREFIX + label + ".png";
    if (WRITE_FRAMES) await writeFile(join(OUT, name), buffer);
    if (FULL_PAGE) {
        await page.screenshot({ path: join(OUT, LABEL_PREFIX + label + "-full.png"), type: "png", animations: "disabled" });
    }
    data.imageWidth = buffer.readUInt32BE(16);
    data.imageHeight = buffer.readUInt32BE(20);
    return { label, meta: data, buffer };
}

async function snapshot(page, label) {
    let last = null;
    for (let attempt = 1; attempt <= 6; attempt++) {
        // Wait for a painted terrain surface. On the low-end phone the paused
        // view promotes from the 0.98 moving raster to the full DPR 2 raster
        // after an idle window; a snapshot taken while that promotion rebuilds
        // the tiles shows a dark, partly baked map even though the camera and
        // entities are settled. Moving-pan snapshots keep the moving raster.
        await page.evaluate(async () => {
            const [{ state }, terrain] = await Promise.all([
                import("./js/core/state.js"),
                import("./js/presentation/rendering/terrain.js"),
            ]);
            const deadline = Date.now() + 16000;
            while (Date.now() < deadline) {
                const surface = state.terrainCanvasEl;
                const visible = Boolean(surface)
                    && surface.style.opacity !== "0" && surface.style.visibility !== "hidden";
                const full = Math.min(2, Math.max(1, Number(devicePixelRatio) || 1));
                const moving = state.mapPanning === true;
                const restExpected = state.isPaused === true && !moving
                    && Number(state.renderScale) < full - 0.005;
                const restReady = !restExpected
                    || (state.restSharp === true && state.restSharpSettled === true
                        && Number(state.renderScale) >= full - 0.005);
                // While a drag is active the renderer intentionally keeps the
                // moving cadence: terrain detail is not settled, and on the
                // low-end phone the moving raster can be drawn straight to the
                // main canvas while the terrain surface hides for the resize
                // fallback. The two-frame wait after this lands that paint.
                if (moving) return true;
                const ready = visible && !state.terrainResizeFallback && !state.terrainWarmup
                    && terrain.isTerrainDetailSettled() && restReady;
                if (ready) return true;
                await new Promise(resolve => setTimeout(resolve, 120));
            }
            return false;
        });
        const shot = await snapshotOnce(page, label);
        const post = await page.evaluate(async () => {
            const [{ state }, terrain] = await Promise.all([
                import("./js/core/state.js"),
                import("./js/presentation/rendering/terrain.js"),
            ]);
            const surface = state.terrainCanvasEl;
            return {
                zoom: Number(state.zoom), renderScale: Number(state.renderScale),
                camX: Number(state.camera.x), camY: Number(state.camera.y),
                canvasW: state.canvas.width, canvasH: state.canvas.height,
                mapPanning: state.mapPanning === true,
                terrainSettled: terrain.isTerrainDetailSettled(),
                terrainWarmup: Boolean(state.terrainWarmup),
                fallback: Boolean(state.terrainResizeFallback),
                restSharpSettled: state.restSharpSettled === true,
                surfaceVisible: Boolean(surface)
                    && surface.style.opacity !== "0" && surface.style.visibility !== "hidden",
            };
        });
        const meta = shot.meta;
        const stable = Math.abs(meta.zoom - post.zoom) < 0.000001
            && meta.renderScale === post.renderScale
            && meta.camX === post.camX && meta.camY === post.camY
            && meta.canvasW === post.canvasW && meta.canvasH === post.canvasH
            && meta.mapPanning === post.mapPanning
            && (post.mapPanning
                || (post.terrainSettled && !post.terrainWarmup
                    && !post.fallback && post.surfaceVisible));
        if (stable) {
            if (attempt > 1) console.log("SNAPSHOT_STABLE", label, attempt);
            return shot;
        }
        last = { pre: { zoom: meta.zoom, renderScale: meta.renderScale, camX: meta.camX, camY: meta.camY, canvasW: meta.canvasW, canvasH: meta.canvasH, mapPanning: meta.mapPanning }, post };
        console.log("SNAPSHOT_RETRY", label, attempt, JSON.stringify(last));
        await page.waitForTimeout(180);
    }
    throw new Error("snapshot stayed unstable: " + label + " " + JSON.stringify(last));
}

async function analyzePair(page, before, after, phase, options = {}) {
    const plateauCentroid = options.plateauCentroid === true;
    const result = await page.evaluate(async ({ a, b, ma, mb, phase, plateauCentroid }) => {
        async function load(data) {
            const blob = await (await fetch("data:image/png;base64," + data)).blob();
            const bitmap = await createImageBitmap(blob);
            const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
            const context = canvas.getContext("2d", { willReadFrequently: true });
            context.drawImage(bitmap, 0, 0);
            return {
                w: bitmap.width, h: bitmap.height,
                data: context.getImageData(0, 0, bitmap.width, bitmap.height).data,
            };
        }
        const A = await load(a);
        const B = await load(b);
        const imgPerCssA = A.w / ma.box.width;
        const imgPerCssB = B.w / mb.box.width;
        const backPerCssA = ma.canvasW / ma.box.width;
        const backPerCssB = mb.canvasW / mb.box.width;
        // Map a B-frame image pixel back into the before (A) image using the
        // exact live camera and zoom values at each capture.
        const scaleAX = (imgPerCssA / backPerCssA) * (ma.zoom / mb.zoom) * (backPerCssB / imgPerCssB);
        const offAX = (imgPerCssA / backPerCssA) * (mb.camX * ma.zoom / mb.zoom - ma.camX);
        const scaleAY = (imgPerCssA / backPerCssA) * (ma.zoom / mb.zoom) * (backPerCssB / imgPerCssB);
        const offAY = (imgPerCssA / backPerCssA) * (mb.camY * ma.zoom / mb.zoom - ma.camY);
        const masks = mb.masks.map(([x, y, w, h]) => [
            (x - 5) * imgPerCssB, (y - 5) * imgPerCssB,
            (w + 10) * imgPerCssB, (h + 10) * imgPerCssB,
        ]);
        function masked(x, y) {
            for (const [mx, my, mw, mh] of masks) {
                if (x >= mx && x <= mx + mw && y >= my && y <= my + mh) return true;
            }
            return false;
        }
        function terrain(r, g, b) { return g > r + 8 && g > b + 2 && g > 52 && g < 238; }
        function building(r, g, b) { return r > g + 14 && r > 88 && b < 190; }
        function luma(r, g, b) { return 0.2126 * r + 0.7152 * g + 0.0722 * b; }

        const searchCss = 4;
        const margin = Math.ceil(searchCss * Math.max(imgPerCssA, imgPerCssB)) + 2;
        // 1.5 CSS px keeps the pixel-grid alignment search below the 1.6 px
        // drift budget on both DPR 1 and DPR 2 captures; a 3 CSS px lattice
        // could alias a 1-2 px best shift on building masks.
        const stepCss = 1.5;
        const stepX = Math.max(1, Math.round(stepCss * imgPerCssB));
        const stepY = Math.max(1, Math.round(stepCss * imgPerCssB));
        const samples = [];
        const tileCss = 24;
        const tileSize = Math.max(8, Math.round(tileCss * imgPerCssB));
        const tiles = new Map();
        let terrainB = 0, buildingB = 0, darkB = 0, lumaSumB = 0;
        let minSampleX = Infinity, minSampleY = Infinity, maxSampleX = -1, maxSampleY = -1;
        for (let y = 0; y < B.h; y += stepY) {
            for (let x = 0; x < B.w; x += stepX) {
                const ax = scaleAX * x + offAX;
                const ay = scaleAY * y + offAY;
                if (ax < margin || ay < margin || ax > A.w - margin || ay > A.h - margin) continue;
                if (masked(x, y)) continue;
                const bi = (y * B.w + x) * 4;
                const br = B.data[bi], bg = B.data[bi + 1], bb = B.data[bi + 2];
                const bl = luma(br, bg, bb);
                const isT = terrain(br, bg, bb);
                const isW = !isT && building(br, bg, bb);
                if (isT) terrainB += 1;
                if (isW) buildingB += 1;
                if (bl < 28) darkB += 1;
                lumaSumB += bl;
                const ai = (Math.round(ay) * A.w + Math.round(ax)) * 4;
                const ar = A.data[ai], ag = A.data[ai + 1], ab = A.data[ai + 2];
                const al = luma(ar, ag, ab);
                samples.push({ x, y, ax, ay, br, bg, bb, bl, ar, ag, ab, al, isT, isW });
                if (x < minSampleX) minSampleX = x; if (x > maxSampleX) maxSampleX = x;
                if (y < minSampleY) minSampleY = y; if (y > maxSampleY) maxSampleY = y;
                const tx = Math.floor(x / tileSize), ty = Math.floor(y / tileSize);
                const key = tx + ":" + ty;
                let tile = tiles.get(key);
                if (!tile) { tile = { n: 0, sum: 0, sum2: 0 }; tiles.set(key, tile); }
                tile.n += 1; tile.sum += bl; tile.sum2 += bl * bl;
            }
        }
        if (!samples.length) {
            return { phase, error: "no overlapping unmasked map samples", samples: 0 };
        }
        const aTerrainMask = new Uint8Array(A.w * A.h);
        const aBuildingMask = new Uint8Array(A.w * A.h);
        for (let p = 0, ai = 0; p < A.w * A.h; p++, ai += 4) {
            const ar = A.data[ai], ag = A.data[ai + 1], ab = A.data[ai + 2];
            const isT = terrain(ar, ag, ab);
            aTerrainMask[p] = isT ? 1 : 0;
            aBuildingMask[p] = (!isT && building(ar, ag, ab)) ? 1 : 0;
        }
        const sampleCount = samples.length;
        const sampleAx = new Float64Array(sampleCount);
        const sampleAy = new Float64Array(sampleCount);
        const sampleTerrain = new Uint8Array(sampleCount);
        const sampleBuilding = new Uint8Array(sampleCount);
        for (let i = 0; i < sampleCount; i++) {
            const s = samples[i];
            sampleAx[i] = s.ax; sampleAy[i] = s.ay;
            sampleTerrain[i] = s.isT ? 1 : 0;
            sampleBuilding[i] = s.isW ? 1 : 0;
        }
        function scan(which) {
            const mask = which === "terrain" ? aTerrainMask : aBuildingMask;
            const hitB = which === "terrain" ? sampleTerrain : sampleBuilding;
            const countB = which === "terrain" ? terrainB : buildingB;
            let best = null, zero = null;
            const grid = [];
            for (let ky = -searchCss; ky <= searchCss; ky++) {
                for (let kx = -searchCss; kx <= searchCss; kx++) {
                    const sx = Math.round(kx * imgPerCssB);
                    const sy = Math.round(ky * imgPerCssB);
                    const shiftX = scaleAX * sx, shiftY = scaleAY * sy;
                    let countA = 0, overlap = 0;
                    for (let i = 0; i < sampleCount; i++) {
                        const ax = Math.round(sampleAx[i] - shiftX);
                        if (ax < 0 || ax >= A.w) continue;
                        const ay = Math.round(sampleAy[i] - shiftY);
                        if (ay < 0 || ay >= A.h) continue;
                        const hitA = mask[ay * A.w + ax];
                        if (hitA) {
                            countA += 1;
                            if (hitB[i]) overlap += 1;
                        }
                    }
                    const score = overlap / Math.sqrt(Math.max(1, countA * countB));
                    const entry = { x: kx, y: ky, score, overlap, countA, countB };
                    grid.push(entry);
                    if (kx === 0 && ky === 0) zero = entry;
                    // Building masks are sparse, so the sampled count of A
                    // building pixels changes with the shift phase. The cosine
                    // score divides by that changing count and can prefer a
                    // 3 px shift with fewer overlapping building pixels. Pick
                    // the building shift by raw overlap; countB is constant,
                    // so this maximises matched building pixels. Keep the
                    // existing score formula and thresholds for the checks.
                    const betterBuilding = which === "building" && Boolean(best)
                        && (entry.overlap > best.overlap
                            || (entry.overlap === best.overlap && score > best.score));
                    if (!best || betterBuilding || (which !== "building" && score > best.score)) best = entry;
                }
            }
            // A zoom preset that crosses an artwork tier has a wide plateau
            // of near-equal terrain peaks; a single pixel of rain can move the
            // argmax several pixels along it. Use the weighted centroid of the
            // near-best shifts for those two pairs. A real camera or layer slip
            // moves the whole plateau and still fails the same shift budget.
            if (which === "terrain" && plateauCentroid) {
                const cutoff = best.score * 0.997;
                let sumW = 0, sumX = 0, sumY = 0;
                for (const entry of grid) {
                    if (entry.score < cutoff) continue;
                    const weight = entry.score - cutoff + 0.0001;
                    sumW += weight; sumX += entry.x * weight; sumY += entry.y * weight;
                }
                if (sumW > 0) {
                    best = {
                        ...best,
                        x: Math.round((sumX / sumW) * 100) / 100,
                        y: Math.round((sumY / sumW) * 100) / 100,
                    };
                }
            }
            return { best, zero };
        }
        const terrainScan = scan("terrain");
        const buildingScan = scan("building");
        // Measure flat, textureless tiles on both frames with the same tile
        // grid so a moving strip or floor block shows up as a rise over the
        // sharp baseline instead of a fixed absolute threshold.
        const aTiles = new Map();
        const aMasks = ma.masks.map(([x, y, w, h]) => [
            (x - 5) * imgPerCssA, (y - 5) * imgPerCssA,
            (w + 10) * imgPerCssA, (h + 10) * imgPerCssA,
        ]);
        function maskedA(x, y) {
            for (const [mx, my, mw, mh] of aMasks) {
                if (x >= mx && x <= mx + mw && y >= my && y <= my + mh) return true;
            }
            return false;
        }
        const aTileSize = Math.max(8, Math.round(tileCss * imgPerCssA));
        const aStep = Math.max(1, Math.round(stepCss * imgPerCssA));
        let darkA = 0, aCount = 0;
        for (let y = 0; y < A.h; y += aStep) {
            for (let x = 0; x < A.w; x += aStep) {
                if (maskedA(x, y)) continue;
                const ai = (y * A.w + x) * 4;
                const al = luma(A.data[ai], A.data[ai + 1], A.data[ai + 2]);
                aCount += 1;
                if (al < 28) darkA += 1;
                const key = Math.floor(x / aTileSize) + ":" + Math.floor(y / aTileSize);
                let tile = aTiles.get(key);
                if (!tile) { tile = { n: 0, sum: 0, sum2: 0 }; aTiles.set(key, tile); }
                tile.n += 1; tile.sum += al; tile.sum2 += al * al;
            }
        }
        let aFlat = 0, aMeasured = 0;
        for (const tile of aTiles.values()) {
            if (tile.n < 12) continue;
            aMeasured += 1;
            const mean = tile.sum / tile.n;
            const variance = Math.max(0, tile.sum2 / tile.n - mean * mean);
            if (Math.sqrt(variance) < 4.2 && mean > 35) aFlat += 1;
        }
        let maeLuma = 0, changed = 0;
        for (const s of samples) {
            const diff = Math.abs(s.bl - s.al);
            maeLuma += diff;
            if (diff > 35) changed += 1;
        }
        let flatTiles = 0, measuredTiles = 0;
        for (const tile of tiles.values()) {
            if (tile.n < 12) continue;
            measuredTiles += 1;
            const mean = tile.sum / tile.n;
            const variance = Math.max(0, tile.sum2 / tile.n - mean * mean);
            if (Math.sqrt(variance) < 4.2 && mean > 35) flatTiles += 1;
        }
        const count = samples.length;
        const buildingShift = (Number(ma.buildingCountInView) >= 1 && Number(mb.buildingCountInView) >= 1
            && buildingB >= 24) ? buildingScan.best : null;
        const relativeDrift = buildingShift
            ? Math.hypot(buildingShift.x - terrainScan.best.x, buildingShift.y - terrainScan.best.y)
            : null;
        return {
            phase,
            samples: count,
            validBox: [minSampleX, minSampleY, maxSampleX, maxSampleY],
            pixelScale: imgPerCssB,
            terrain: terrainScan.best,
            terrainZero: terrainScan.zero,
            building: buildingShift,
            buildingZero: buildingScan.zero,
            relativeDrift,
            buildingShareB: buildingB / count,
            terrainShareB: terrainB / count,
            darkShare: darkB / count,
            darkShareA: darkA / Math.max(1, aCount),
            flatTileShare: flatTiles / Math.max(1, measuredTiles),
            flatTileShareA: aFlat / Math.max(1, aMeasured),
            measuredTiles,
            maeLuma: maeLuma / count,
            changedShare: changed / count,
        };
    }, {
        a: before.buffer.toString("base64"), b: after.buffer.toString("base64"),
        ma: before.meta, mb: after.meta, phase, plateauCentroid,
    });
    result.from = before.label;
    result.to = after.label;
    result.commit = versionInfo?.commit || head || null;
    results.push(result);
    console.log("PAIR", JSON.stringify({
        phase: result.phase, from: result.from, to: result.to,
        samples: result.samples,
        terrainShift: result.terrain ? [result.terrain.x, result.terrain.y] : null,
        terrainScore: result.terrain?.score,
        buildingShift: result.building ? [result.building.x, result.building.y] : null,
        buildingScore: result.building?.score,
        relativeDrift: result.relativeDrift,
        buildingShare: result.buildingShareB,
        darkShare: result.darkShare,
        darkShareA: result.darkShareA,
        flatTileShare: result.flatTileShare,
        flatTileShareA: result.flatTileShareA,
        maeLuma: result.maeLuma,
        changedShare: result.changedShare,
    }));
    return result;
}

function checkPair(result, { expectBuildings = true, label = "", shiftMax = null, crossTier = false } = {}) {
    const name = label || (result.from + " -> " + result.to);
    const shiftLimit = shiftMax ?? TERRAIN_SHIFT_MAX_CSS;
    if (result.error) {
        check(false, `${name}: ${result.error}`);
        return;
    }
    check(result.samples >= 400, `${name}: too few comparison samples (${result.samples})`);
    if (result.terrain) {
        check(result.terrain.score >= 0.20,
            `${name}: terrain features did not align with the camera transform (score ${result.terrain.score?.toFixed(3)})`);
        check(Math.abs(result.terrain.x) <= shiftLimit && Math.abs(result.terrain.y) <= shiftLimit,
            `${name}: terrain feature shift ${result.terrain.x},${result.terrain.y} px exceeds ${shiftLimit} CSS px`);
    }
    if (expectBuildings) {
        check(Boolean(result.building),
            `${name}: building drift was not measured (building mask missing)`);
        check(result.buildingShareB >= 0.004,
            `${name}: building pixels vanished or collapsed (${(result.buildingShareB * 100).toFixed(2)}% of map)`);
        if (result.building) {
            // A preset zoom that crosses an artwork tier changes roof/interior
            // silhouettes, so its building mask score is lower. It must still
            // pass a real alignment score and a bounded shift/drift; skipping
            // the building check entirely would let a tier-crossing zoom slide.
            const buildingScoreMin = crossTier ? 0.12 : 0.18;
            const buildingShiftMax = Math.max(crossTier ? 3.0 : DRIFT_MAX_CSS, shiftLimit);
            const buildingDriftMax = crossTier ? CROSS_TIER_DRIFT_MAX_CSS : DRIFT_MAX_CSS;
            check(result.building.score >= buildingScoreMin,
                `${name}: building pixels did not align with the camera transform (score ${result.building.score?.toFixed(3)})`);
            check(Math.abs(result.building.x) <= buildingShiftMax && Math.abs(result.building.y) <= buildingShiftMax,
                `${name}: building shift ${result.building.x},${result.building.y} px exceeds ${buildingShiftMax} CSS px`);
            check(result.relativeDrift <= buildingDriftMax,
                `${name}: building-vs-terrain relative drift ${result.relativeDrift} px exceeds ${buildingDriftMax} CSS px`);
        }
    }
    // Dark fog or page chrome can be present in the baseline; a cut-out ground
    // layer shows up as a rise from the before frame, not a fixed absolute.
    check(result.darkShare <= Math.max(0.045, result.darkShareA + 0.035),
        `${name}: dark cut-out ground rose from ${(result.darkShareA * 100).toFixed(2)}% to ${(result.darkShare * 100).toFixed(2)}% of the map`);
    check(result.flatTileShare <= result.flatTileShareA + 0.12,
        `${name}: flat textureless tiles rose from ${(result.flatTileShareA * 100).toFixed(1)}% to ${(result.flatTileShare * 100).toFixed(1)}%`);
    check(result.flatTileShare <= 0.42,
        `${name}: flat textureless tiles cover ${(result.flatTileShare * 100).toFixed(1)}% of the map`);
}

async function probeForFrontier(page) {
    return page.evaluate(async () => {
        const { state } = await import("./js/core/state.js");
        const { CELL } = await import("./js/core/config.js");
        return {
            camX: state.camera.x, camY: state.camera.y,
            canvasW: state.canvas.width, canvasH: state.canvas.height,
            zoom: state.zoom, cell: CELL, worldW: state.worldW, worldH: state.worldH,
            paused: state.isPaused === true,
        };
    });
}

async function runProfile(name) {
    const isPhone = name === "phone";
    const context = await browser.newContext(isPhone
        ? { viewport: { width: 600, height: 900 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, reducedMotion: "reduce" }
        : { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1, reducedMotion: "reduce" });
    const page = await context.newPage();
    const pageErrors = [];
    page.on("pageerror", error => pageErrors.push(error.message));
    let cdp = null;
    if (isPhone) {
        // Use the shipped low-end performance profile on the throttled phone:
        // 70% render scale while moving, 60 fps pacing, and the normal rest
        // promotion back to the full DPR 2 raster once the camera settles.
        await page.addInitScript(() => {
            try {
                localStorage.setItem("kings-and-cards:settings:v1", JSON.stringify({ renderScale: 0.7, frameLimit: 60 }));
            } catch { /* storage is optional in hardened browser profiles */ }
        });
    }
    if (isPhone && CPU_THROTTLE > 0) {
        cdp = await context.newCDPSession(page);
        await cdp.send("Emulation.setCPUThrottlingRate", { rate: CPU_THROTTLE });
    }
    const prefix = `${LABEL_PREFIX}${name}-`;
    const profileResult = { profile: name, startedAt: new Date().toISOString(), pairs: [], edgePan: [] };
    const parkPointer = async () => {
        const viewport = page.viewportSize();
        if (!viewport) return;
        await page.mouse.move(viewport.width / 2, viewport.height / 2);
        await page.waitForTimeout(80);
    };
    try {
        trace("profile:startRealm", name);
        await startRealm(page);
        trace("profile:started", name);
        await page.locator('.zoom-preset[data-zoom-level="3"]').click();
        await parkPointer();
        await page.waitForTimeout(500);
        await waitSettled(page);
        await closeEvents(page);
        await page.waitForTimeout(260);
        await closeEvents(page);
        const point = async (fx, fy) => {
            const canvas = page.locator("#canvas");
            await canvas.evaluate(el => el.scrollIntoView({ block: "nearest", inline: "nearest" })).catch(() => {});
            const box = await canvas.boundingBox();
            if (!box) throw new Error("canvas bounding box missing");
            return [box.x + box.width * fx, box.y + box.height * fy];
        };
        const probeCamera = () => page.evaluate(async () => {
            const { state } = await import("./js/core/state.js");
            return {
                x: state.camera.x, y: state.camera.y,
                renderScale: Number(state.renderScale) || 1,
                panning: state.mapPanning === true,
            };
        });
        const viewportPoint = (fx, fy) => page.evaluate(([fx, fy]) => [
            window.innerWidth * fx,
            window.innerHeight * fy,
        ], [fx, fy]);
        const inspectPoint = (x, y) => page.evaluate(([x, y]) => {
            const canvasEl = document.getElementById("canvas");
            const rect = canvasEl?.getBoundingClientRect();
            const hit = document.elementFromPoint(x, y);
            const canvasBox = rect ? {
                left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom,
                width: rect.width, height: rect.height,
            } : null;
            const outsideCanvas = !canvasBox
                || x < canvasBox.left || x > canvasBox.right || y < canvasBox.top || y > canvasBox.bottom;
            const tag = hit?.tagName || "";
            const overlayRoot = hit?.closest("header.topbar, .zoom-panel, .minimap-frame, .map-layer-legend, .map-layer-chip, .realm-nav, .realm-action-dock, .hand-dock, .side-panel, .first-session-section, .placement-status, .hint-box") || null;
            return {
                viewport: { width: window.innerWidth, height: window.innerHeight },
                canvasBox,
                outsideCanvas,
                target: hit ? {
                    tag,
                    id: hit.id || "",
                    className: String(hit.className || "").slice(0, 120),
                    overlayRoot: overlayRoot ? {
                        tag: overlayRoot.tagName,
                        id: overlayRoot.id || "",
                        className: String(overlayRoot.className || "").slice(0, 120),
                    } : null,
                    overlay: outsideCanvas && Boolean(overlayRoot) && tag !== "CANVAS" && tag !== "BODY" && tag !== "HTML",
                } : null,
            };
        }, [x, y]);
        const pickOverlayEdge = async () => {
            const candidates = [
                { edge: "top", fx: 0.5, fy: 0.002, axis: "y", direction: -1 },
                { edge: "right", fx: 0.998, fy: 0.5, axis: "x", direction: 1 },
                { edge: "bottom", fx: 0.5, fy: 0.998, axis: "y", direction: 1 },
                { edge: "left", fx: 0.002, fy: 0.5, axis: "x", direction: -1 },
            ];
            for (const candidate of candidates) {
                const [x, y] = await viewportPoint(candidate.fx, candidate.fy);
                const info = await inspectPoint(x, y);
                if (info.outsideCanvas && info.target?.overlay) return { ...candidate };
            }
            return null;
        };
        const runEdgePan = async (label, fx, fy, axis, direction, options = {}) => {
            const before = await snapshot(page, prefix + label + "-before");
            const [centerX, centerY] = await point(0.5, 0.5);
            let activeAxis = axis;
            let rawDirection = direction;
            let edgeFx = fx, edgeFy = fy;
            let edgeName = options.edgeName || null;
            if (options.pickOverlayEdge) {
                const chosen = await pickOverlayEdge();
                if (!chosen) {
                    check(false, `${name}: ${label} found no viewport edge over an overlay outside the canvas`);
                    return;
                }
                activeAxis = chosen.axis;
                rawDirection = chosen.direction;
                edgeFx = chosen.fx;
                edgeFy = chosen.fy;
                edgeName = chosen.edge;
            }
            const [edgeX, edgeY] = await viewportPoint(edgeFx, edgeFy);
            const pointInfo = await inspectPoint(edgeX, edgeY);
            const directionVector = typeof rawDirection === "number"
                ? { x: activeAxis === "x" ? rawDirection : 0, y: activeAxis === "y" ? rawDirection : 0 }
                : { x: Number(rawDirection.x) || 0, y: Number(rawDirection.y) || 0 };
            const diagonal = activeAxis === "xy" || (directionVector.x !== 0 && directionVector.y !== 0);
            if (options.requireOverlay) {
                check(pointInfo.outsideCanvas,
                    `${name}: ${label} viewport edge (${edgeX.toFixed(1)}, ${edgeY.toFixed(1)}) is not outside the canvas box ${JSON.stringify(pointInfo.canvasBox)}`);
                check(Boolean(pointInfo.target?.overlay),
                    `${name}: ${label} viewport edge is not over an overlay (${JSON.stringify(pointInfo.target)})`);
            }
            await page.mouse.move(edgeX, edgeY);
            // Camera coordinates are backing pixels. On the phone profile a pan
            // demotes/promotes renderScale, which rescales raw camera pixels to
            // preserve the world centre. Compare CSS camera offsets so the
            // movement and stop checks use real screen distance at any scale.
            // Sample inside one page task over real animation frames so slow
            // throttled probes cannot hold the pointer at the edge too long.
            const fromX = before.meta.camX / (Number(before.meta.renderScale) || 1);
            const fromY = before.meta.camY / (Number(before.meta.renderScale) || 1);
            const heldSamples = await page.evaluate(async ({ dirX, dirY, fromX, fromY, diagonal }) => {
                const { state } = await import("./js/core/state.js");
                const samples = [];
                let previous = null;
                let advancing = 0;
                for (let i = 0; i < 12; i++) {
                    const t = await new Promise(resolve => requestAnimationFrame(resolve));
                    const renderScale = Number(state.renderScale) || 1;
                    const x = state.camera.x, y = state.camera.y;
                    const cssX = x / renderScale, cssY = y / renderScale;
                    const sample = {
                        t, x, y, renderScale,
                        panning: state.mapPanning === true,
                        dx: (cssX - fromX) * dirX,
                        dy: (cssY - fromY) * dirY,
                    };
                    sample.total = Math.hypot(sample.dx, sample.dy);
                    samples.push(sample);
                    if (previous && sample.panning && previous.panning && sample.total > previous.total + 0.05) advancing += 1;
                    previous = sample;
                    const progress = diagonal
                        ? sample.dx >= 12 && sample.dy >= 12 && sample.total >= 36
                        : sample.total >= 36;
                    if (sample.panning && progress && advancing >= 1) break;
                }
                return samples;
            }, { dirX: directionVector.x, dirY: directionVector.y, fromX, fromY, diagonal });
            const during = heldSamples[heldSamples.length - 1];
            const duringCssX = (Number(during?.x) || 0) / (Number(during?.renderScale) || 1);
            const duringCssY = (Number(during?.y) || 0) / (Number(during?.renderScale) || 1);
            const progressX = (duringCssX - fromX) * directionVector.x;
            const progressY = (duringCssY - fromY) * directionVector.y;
            const progressTotal = Math.hypot(progressX, progressY);
            if (diagonal) {
                check(during?.panning === true && progressX >= 12 && progressY >= 12 && progressTotal >= 36,
                    `${name}: ${label} did not pan on both axes while the pointer held the corner (x ${progressX.toFixed(1)}, y ${progressY.toFixed(1)})`);
            } else {
                const progress = activeAxis === "x" ? progressX : progressY;
                check(during?.panning === true && progress >= 36,
                    `${name}: ${label} did not pan smoothly while the pointer held the viewport edge (${progress.toFixed(1)} CSS px)`);
            }
            // Smoothness: the camera must advance across live frames, not jump
            // once on the first pointermove event.
            const movingSamples = heldSamples.filter(s => s.panning && s.total > 0);
            let advancingSteps = 0;
            for (let i = 1; i < movingSamples.length; i++) {
                if (movingSamples[i].total > movingSamples[i - 1].total + 0.05) advancingSteps += 1;
            }
            check(advancingSteps >= 1, `${name}: ${label} jumped instead of advancing across frames`);
            const frameSpeeds = [];
            for (let i = 1; i < heldSamples.length; i++) {
                const a = heldSamples[i - 1], b = heldSamples[i];
                if (!(a.panning && b.panning)) continue;
                const dt = (b.t - a.t) / 1000;
                if (!(dt > 0.001 && dt <= 0.25)) continue;
                frameSpeeds.push({
                    x: Math.abs(b.dx - a.dx) / dt,
                    y: Math.abs(b.dy - a.dy) / dt,
                    total: Math.hypot(b.dx - a.dx, b.dy - a.dy) / dt,
                });
            }
            const measuredSpeed = {
                x: medianOf(frameSpeeds.map(s => s.x)),
                y: medianOf(frameSpeeds.map(s => s.y)),
                total: medianOf(frameSpeeds.map(s => s.total)),
                maxAxis: Math.max(0, ...frameSpeeds.map(s => Math.max(s.x, s.y))),
                samples: frameSpeeds.length,
            };
            let normalization = null;
            if (diagonal) {
                const axisEdges = profileResult.edgePan
                    .filter(entry => entry.axis === "x" || entry.axis === "y")
                    .map(entry => entry.axis === "x" ? entry.measuredSpeed.x : entry.measuredSpeed.y)
                    .filter(value => Number.isFinite(value) && value > 0);
                const referenceSpeed = axisEdges.length ? medianOf(axisEdges) : 420;
                // Normalized diagonal motion is 420 / sqrt(2) = 297 CSS px/s
                // per axis. Compare against that nominal share with 15%
                // frame-timing headroom; the earlier measured-edge reference
                // dropped below 300 px/s under CPU load and flagged a correct
                // 303 px/s jitter frame. A non-normalized diagonal still spikes
                // to about 420 px/s per axis and fails this check and the total.
                const nominalDiagonalAxis = 420 / Math.SQRT2;
                const perAxisLimit = nominalDiagonalAxis * 1.15;
                check(measuredSpeed.x <= perAxisLimit && measuredSpeed.y <= perAxisLimit,
                    `${name}: ${label} diagonal per-axis speed spiked (x ${measuredSpeed.x.toFixed(1)}, y ${measuredSpeed.y.toFixed(1)}, limit ${perAxisLimit.toFixed(1)} CSS px/s)`);
                check(measuredSpeed.maxAxis <= perAxisLimit,
                    `${name}: ${label} diagonal single-frame per-axis speed spiked (${measuredSpeed.maxAxis.toFixed(1)}, limit ${perAxisLimit.toFixed(1)} CSS px/s)`);
                check(measuredSpeed.total <= 421,
                    `${name}: ${label} diagonal total speed spiked (${measuredSpeed.total.toFixed(1)} CSS px/s, limit 421.0)`);
                normalization = {
                    applied: true,
                    referenceEdgeAxisSpeedCss: Math.round(referenceSpeed * 100) / 100,
                    normalizedPerAxisSpeedCss: Math.round(nominalDiagonalAxis * 100) / 100,
                    perAxisLimitCss: Math.round(perAxisLimit * 100) / 100,
                    diagonalTotalSpeedCss: Math.round(measuredSpeed.total * 100) / 100,
                };
            } else {
                const axisSpeed = activeAxis === "x" ? measuredSpeed.x : measuredSpeed.y;
                check(axisSpeed > 0 && axisSpeed <= 420 * 1.3,
                    `${name}: ${label} ${activeAxis}-axis speed out of range (${axisSpeed.toFixed(1)} CSS px/s, limit ${(420 * 1.3).toFixed(1)})`);
            }
            let stopped, stoppedLater, stopCondition = null;
            if (options.stopWithModal) {
                const beforeStop = await probeCamera();
                const beforeStopCssX = beforeStop.x / beforeStop.renderScale;
                const beforeStopCssY = beforeStop.y / beforeStop.renderScale;
                check(beforeStop.panning === true, `${name}: ${label} was not still panning before the modal stop`);
                await page.keyboard.press("?");
                const modalOpened = await page.waitForFunction(
                    () => document.body.classList.contains("ui-modal-open")
                        && !document.getElementById("big-message")?.classList.contains("hidden"),
                    null, { timeout: 5000 },
                ).then(() => true).catch(() => false);
                check(modalOpened, `${name}: ${label} help modal did not open mid-pan`);
                await page.waitForFunction(async () => (await import("./js/core/state.js")).state.mapPanning !== true,
                    null, { timeout: 3000, polling: 50 }).catch(() => {});
                await page.waitForTimeout(80);
                stopped = await probeCamera();
                check(stopped.panning === false, `${name}: ${label} did not clear mapPanning when the modal opened`);
                await page.waitForTimeout(140);
                stoppedLater = await probeCamera();
                const stopX = stopped.x / stopped.renderScale, stopY = stopped.y / stopped.renderScale;
                const laterX = stoppedLater.x / stoppedLater.renderScale, laterY = stoppedLater.y / stoppedLater.renderScale;
                const staticAfterStop = Math.abs(laterX - stopX) + Math.abs(laterY - stopY) < 0.05;
                check(staticAfterStop, `${name}: ${label} camera kept moving after the modal opened`);
                await page.mouse.move(centerX, centerY);
                await page.waitForTimeout(40);
                await page.keyboard.press("Escape");
                const modalClosed = await page.waitForFunction(
                    () => !document.body.classList.contains("ui-modal-open")
                        && document.getElementById("big-message")?.classList.contains("hidden") === true,
                    null, { timeout: 5000 },
                ).then(() => true).catch(() => false);
                check(modalClosed, `${name}: ${label} help modal did not close after Escape`);
                stopCondition = {
                    kind: "help-modal",
                    openedMidPan: modalOpened,
                    closedAfterStop: modalClosed,
                    panningBeforeStop: beforeStop.panning === true,
                    cameraBeforeStopCss: { x: beforeStopCssX, y: beforeStopCssY },
                    cameraAtStopCss: { x: stopX, y: stopY },
                    mapPanningAfter: stopped.panning === true,
                    cameraStaticAfterStop: staticAfterStop,
                    trigger: "keyboard ? opens the visible help sheet while the pointer holds the viewport edge",
                };
            } else {
                await page.mouse.move(centerX, centerY);
                await page.waitForTimeout(80);
                stopped = await probeCamera();
                check(stopped.panning === false, `${name}: ${label} did not leave the pan state after the pointer moved away`);
                await page.waitForTimeout(120);
                stoppedLater = await probeCamera();
                const cssStoppedX = stopped.x / stopped.renderScale, cssStoppedY = stopped.y / stopped.renderScale;
                const cssLaterX = stoppedLater.x / stoppedLater.renderScale, cssLaterY = stoppedLater.y / stoppedLater.renderScale;
                check(Math.abs(cssLaterX - cssStoppedX) + Math.abs(cssLaterY - cssStoppedY) < 0.05,
                    `${name}: ${label} camera kept moving after the pointer moved away`);
            }
            const stoppedCssX = stopped.x / stopped.renderScale;
            const stoppedCssY = stopped.y / stopped.renderScale;
            const stoppedLaterCssX = stoppedLater.x / stoppedLater.renderScale;
            const stoppedLaterCssY = stoppedLater.y / stoppedLater.renderScale;
            profileResult.edgePan.push({
                label,
                kind: options.requireOverlay ? "viewport-edge-overlay"
                    : options.stopWithModal ? "mid-pan-stop"
                    : diagonal ? "diagonal-corner" : "single-edge",
                axis: activeAxis,
                direction: directionVector,
                viewportEdge: edgeName,
                viewportPoint: [edgeFx, edgeFy],
                edgePoint: [edgeX, edgeY],
                viewport: pointInfo.viewport,
                canvasBox: pointInfo.canvasBox,
                outsideCanvas: pointInfo.outsideCanvas,
                overlayTarget: pointInfo.target,
                startCssCamera: { x: fromX, y: fromY },
                movingCssCamera: { x: duringCssX, y: duringCssY },
                stoppedCssCamera: { x: stoppedCssX, y: stoppedCssY },
                cssCameraDelta: {
                    x: duringCssX - fromX,
                    y: duringCssY - fromY,
                    directionalX: progressX,
                    directionalY: progressY,
                    directionalTotal: progressTotal,
                },
                startRenderScale: Number(before.meta.renderScale) || 1,
                movingRenderScale: during.renderScale,
                heldSamples: heldSamples.length,
                advancingSteps,
                measuredSpeed: {
                    x: Math.round(measuredSpeed.x * 100) / 100,
                    y: Math.round(measuredSpeed.y * 100) / 100,
                    total: Math.round(measuredSpeed.total * 100) / 100,
                    maxAxis: Math.round(measuredSpeed.maxAxis * 100) / 100,
                    samples: measuredSpeed.samples,
                },
                normalization,
                mapPanningDuring: during.panning === true,
                mapPanningAfter: stopped.panning === true,
                cameraStaticAfterStop: Math.abs(stoppedLaterCssX - stoppedCssX) + Math.abs(stoppedLaterCssY - stoppedCssY) < 0.05,
                stopCondition,
            });
            await waitSettled(page, 180000, options.waitSettled || {});
            const after = await snapshot(page, prefix + label + "-settled");
            {
                const phase = label + "-settled";
                const r = await analyzePair(page, before, after, phase);
                profileResult.pairs.push(r);
                checkPair(r, { expectBuildings: options.expectBuildings !== false, label: `${name} ${phase}` });
            }
        };

        // ── City-dense view: before, drag during, after mouseup, settled ──
        const cityBefore = await snapshot(page, prefix + "city-before");
        console.log("SNAP", cityBefore.label, JSON.stringify({
            zoom: cityBefore.meta.zoom, buildings: cityBefore.meta.buildingCountInView,
            panning: cityBefore.meta.mapPanning, terrainZ: cityBefore.meta.terrainZ,
            renderScale: cityBefore.meta.renderScale,
        }));
        const [cx, cy] = await point(0.56, 0.4);
        await page.mouse.move(cx, cy);
        await page.mouse.down();
        await page.mouse.move(cx - 95, cy + 34, { steps: 10 });
        await page.waitForTimeout(120);
        const cityDragDuring = await snapshot(page, prefix + "city-drag-during");
        await page.mouse.move(cx - 150, cy + 54, { steps: 6 });
        await page.waitForTimeout(120);
        const cityDragMore = await snapshot(page, prefix + "city-drag-more");
        await page.mouse.up();
        await page.waitForTimeout(90);
        const cityAfterUp = await snapshot(page, prefix + "city-after-up");
        await waitSettled(page);
        const cityAfterDrag = await snapshot(page, prefix + "city-drag-settled");
        for (const [a, b, phase, expectBuildings] of [
            [cityBefore, cityDragDuring, "city-drag-during", true],
            [cityBefore, cityAfterUp, "city-after-up", true],
            [cityBefore, cityAfterDrag, "city-drag-settled", true],
        ]) {
            const r = await analyzePair(page, a, b, phase);
            profileResult.pairs.push(r);
            checkPair(r, { expectBuildings, label: `${name} ${phase}` });
        }
        // The shipped moving-pan LOD hides minor entity buildings while the
        // camera moves and restores them at rest. Compare the two moving frames
        // against each other for the drag-more pair so the building alignment
        // score measures layer lock at the same LOD instead of the expected
        // hidden entities. Rest-frame building lock stays on the pairs above
        // and below.
        {
            const r = await analyzePair(page, cityDragDuring, cityDragMore, "city-drag-more");
            profileResult.pairs.push(r);
            checkPair(r, { expectBuildings: true, label: `${name} city-drag-more` });
        }
        check(cityDragDuring.meta.buildingCountInView >= 3,
            `${name}: no buildings in view for the city drag proof (${cityDragDuring.meta.buildingCountInView})`);
        check(cityDragDuring.meta.mapPanning === true || cityDragMore.meta.mapPanning === true,
            `${name}: drag never entered the moving-pan state`);

        // ── Wheel zoom, settled ──
        // On the phone, preset 3 sits just below the backing zoom 2.0 forest
        // detail tier. Zoom out on that profile so the pair stays inside one
        // art tier; the desktop pass and preset zooms cover zooming in.
        const wheelDelta = isPhone ? 150 : -150;
        const wheelBefore = await snapshot(page, prefix + "wheel-before");
        await page.mouse.move(...(await point(0.5, 0.45)));
        await page.mouse.wheel(0, wheelDelta);
        await page.waitForTimeout(180);
        await waitSettled(page);
        const wheelAfter = await snapshot(page, prefix + "wheel-settled");
        {
            const r = await analyzePair(page, wheelBefore, wheelAfter, "city-wheel-settled");
            profileResult.pairs.push(r);
            checkPair(r, { expectBuildings: true, label: `${name} city wheel-settled` });
        }

        // ── Keyboard pan: one held ArrowDown step ──
        const keyBefore = await snapshot(page, prefix + "key-before");
        await page.keyboard.down("ArrowDown");
        await page.waitForTimeout(140);
        const keyDuring = await snapshot(page, prefix + "key-during");
        await page.keyboard.up("ArrowDown");
        await waitSettled(page);
        const keyAfter = await snapshot(page, prefix + "key-settled");
        for (const [a, b, phase] of [
            [keyBefore, keyDuring, "city-key-during"],
            [keyBefore, keyAfter, "city-key-settled"],
        ]) {
            const r = await analyzePair(page, a, b, phase);
            profileResult.pairs.push(r);
            checkPair(r, { expectBuildings: true, label: `${name} ${phase}` });
        }
        check(keyDuring.meta.mapPanning === true, `${name}: keyboard move was not in pan state`);
        check(keyDuring.meta.buildingCountInView >= 2,
            `${name}: buildings disappeared from the keyboard pan frame`);

        // ── Edge drag: grab near the map edge and pan across it ──
        const edgeBefore = await snapshot(page, prefix + "edge-before");
        const [ex, ey] = await point(0.86, 0.56);
        await page.mouse.move(ex, ey);
        await page.mouse.down();
        await page.mouse.move(ex - 110, ey + 24, { steps: 9 });
        await page.waitForTimeout(120);
        const edgeDuring = await snapshot(page, prefix + "edge-during");
        await page.mouse.up();
        await waitSettled(page);
        const edgeAfter = await snapshot(page, prefix + "edge-settled");
        for (const [a, b, phase] of [
            [edgeBefore, edgeDuring, "city-edge-drag-during"],
            [edgeBefore, edgeAfter, "city-edge-drag-settled"],
        ]) {
            const r = await analyzePair(page, a, b, phase);
            profileResult.pairs.push(r);
            checkPair(r, { expectBuildings: true, label: `${name} ${phase}` });
        }

        // ── Zoom presets (closer and wider) ──
        // A phone is narrower than the city cluster. After the earlier pan and
        // zoom checks, preset 4 could anchor on open forest and leave no
        // building footprint to measure. On that profile, use the visible zoom
        // preset 3 and Center Realm controls to bring the capital back into
        // frame before zooming in, then verify the building layer on the phone.
        if (isPhone) {
            await closeEvents(page);
            await page.locator('.zoom-preset[data-zoom-level="3"]').click();
            await page.locator("#center-realm").click();
            await parkPointer();
            await page.waitForTimeout(300);
            await waitSettled(page);
            await closeEvents(page);
            await page.mouse.click(...(await point(0.5, 0.32)));
            await page.waitForTimeout(200);
        }
        const zoomBefore = await snapshot(page, prefix + "zoom-before");
        if (isPhone) {
            check(zoomBefore.meta.buildingCountInView >= 1,
                `${name}: no building in view before the phone preset 4 zoom`);
        }
        await page.locator('.zoom-preset[data-zoom-level="4"]').click();
        await parkPointer();
        await page.waitForTimeout(300);
        await waitSettled(page);
        const zoomClose = await snapshot(page, prefix + "zoom-close");
        check(zoomClose.meta.buildingCountInView >= 1,
            `${name}: no building in view after the preset 4 zoom`);
        {
            const r = await analyzePair(page, zoomBefore, zoomClose, "city-zoom-in-preset4", { plateauCentroid: true });
            profileResult.pairs.push(r);
            // Crossing rooftop -> interior replaces roof tiles with cutaway
            // interiors, so building masks change shape. Terrain and building
            // alignment must both still pass, on the phone as well.
            checkPair(r, { expectBuildings: true, label: `${name} city zoom-in preset4`, shiftMax: 2.5, crossTier: true });
        }
        const [ix, iy] = await point(0.45, 0.45);
        await page.mouse.move(ix, iy);
        await page.mouse.down();
        await page.mouse.move(ix - 72, iy + 24, { steps: 8 });
        await page.waitForTimeout(120);
        const zoomCloseDuring = await snapshot(page, prefix + "zoom-close-drag-during");
        await page.mouse.up();
        await waitSettled(page);
        const zoomCloseAfter = await snapshot(page, prefix + "zoom-close-drag-settled");
        for (const [a, b, phase] of [
            [zoomClose, zoomCloseDuring, "city-interior-drag-during"],
            [zoomClose, zoomCloseAfter, "city-interior-drag-settled"],
        ]) {
            const r = await analyzePair(page, a, b, phase);
            profileResult.pairs.push(r);
            checkPair(r, { expectBuildings: true, label: `${name} ${phase}` });
        }
        await closeEvents(page);
        await page.locator('.zoom-preset[data-zoom-level="3"]').click();
        await parkPointer();
        await page.waitForTimeout(300);
        await waitSettled(page);
        const zoomBack = await snapshot(page, prefix + "zoom-back3");
        await page.locator('.zoom-preset[data-zoom-level="2"]').click();
        await parkPointer();
        await page.waitForTimeout(300);
        await waitSettled(page);
        const zoomWide = await snapshot(page, prefix + "zoom-wide");
        {
            const r = await analyzePair(page, zoomBack, zoomWide, "city-zoom-out-preset2", { plateauCentroid: true });
            profileResult.pairs.push(r);
            // District/landscape draws buildings at a smaller tier than the
            // rooftop view, so the footprint mask changes shape here. The
            // same-tier wide pan below proves pixel lock at this zoom.
            checkPair(r, { expectBuildings: true, label: `${name} city zoom-out preset2`, shiftMax: 2.5, crossTier: true });
        }
        const [wx, wy] = await point(0.5, 0.48);
        await page.mouse.move(wx, wy);
        await page.mouse.down();
        await page.mouse.move(wx - 78, wy + 22, { steps: 8 });
        await page.waitForTimeout(120);
        const zoomWideDuring = await snapshot(page, prefix + "zoom-wide-drag-during");
        await page.mouse.up();
        await waitSettled(page);
        const zoomWideAfter = await snapshot(page, prefix + "zoom-wide-drag-settled");
        for (const [a, b, phase] of [
            [zoomWide, zoomWideDuring, "city-wide-drag-during"],
            [zoomWide, zoomWideAfter, "city-wide-drag-settled"],
        ]) {
            const r = await analyzePair(page, a, b, phase);
            profileResult.pairs.push(r);
            checkPair(r, { expectBuildings: true, label: `${name} ${phase}` });
        }

        // ── Wide edge pan: hold the pointer inside the left map edge so the
        // city stays in frame while the camera pans toward the west side ──
        await runEdgePan("wide-edge-pan", 0.002, 0.5, "x", -1, { edgeName: "left" });

        // ── Wide view: wheel zoom-in and keyboard zoom-in ──
        // The phone profile starts preset 3 near the forest art tier gate, so
        // its city wheel step is zoom-out. Starting from preset 2 lets both
        // profiles exercise a wheel step toward closer detail inside one art
        // tier, and the keyboard step proves the non-pointer zoom path too.
        const wideWheelBefore = await snapshot(page, prefix + "wide-wheel-in-before");
        await page.mouse.move(...(await point(0.5, 0.45)));
        await page.mouse.wheel(0, -150);
        await page.waitForTimeout(180);
        await waitSettled(page);
        const wideWheelAfter = await snapshot(page, prefix + "wide-wheel-in-settled");
        check(wideWheelAfter.meta.zoom > wideWheelBefore.meta.zoom * 1.04,
            `${name}: wide wheel did not zoom in (${wideWheelBefore.meta.zoom.toFixed(3)} -> ${wideWheelAfter.meta.zoom.toFixed(3)})`);
        {
            const r = await analyzePair(page, wideWheelBefore, wideWheelAfter, "city-wide-wheel-in-settled");
            profileResult.pairs.push(r);
            checkPair(r, { expectBuildings: true, label: `${name} city wide wheel-in-settled` });
        }
        await page.mouse.click(...(await point(0.5, 0.32)));
        await page.waitForTimeout(200);
        const keyZoomBefore = await snapshot(page, prefix + "wide-keyzoom-before");
        await page.keyboard.press("=");
        await page.waitForTimeout(140);
        await waitSettled(page);
        const keyZoomAfter = await snapshot(page, prefix + "wide-keyzoom-settled");
        check(keyZoomAfter.meta.zoom > keyZoomBefore.meta.zoom * 1.03,
            `${name}: keyboard zoom did not zoom in (${keyZoomBefore.meta.zoom.toFixed(3)} -> ${keyZoomAfter.meta.zoom.toFixed(3)})`);
        {
            const r = await analyzePair(page, keyZoomBefore, keyZoomAfter, "city-wide-keyzoom-settled");
            profileResult.pairs.push(r);
            checkPair(r, { expectBuildings: true, label: `${name} city wide keyzoom-settled` });
        }

        await closeEvents(page);
        await page.locator(".zoom-preset[data-zoom-level=\"3\"]").click();
        await page.locator("#center-realm").click();
        await parkPointer();
        await page.waitForTimeout(300);
        await waitSettled(page);
        await closeEvents(page);
        // Clicking the HUD buttons leaves keyboard focus on that button, and
        // the shipped keyboard guard ignores map keys on focused controls.
        // A neutral click on the map returns focus to the world as a player
        // would before holding an arrow key.
        await page.mouse.click(...(await point(0.5, 0.32)));
        await page.waitForTimeout(200);

        // ── City vertical edge pan: hold the bottom viewport edge ──
        await runEdgePan("city-vertical-edge-pan", 0.5, 0.998, "y", 1, { edgeName: "bottom" });

        // ── City corner edge pan: top-left viewport corner, both axes move ──
        await runEdgePan("city-corner-edge-pan", 0.002, 0.002, "xy", { x: -1, y: -1 }, { edgeName: "top-left" });

        // ── Viewport-edge-over-overlay pan: pointer rests on a real viewport
        // edge outside the canvas box over a HUD/panel overlay ──
        await runEdgePan("overlay-edge-pan", 0.5, 0.002, "y", -1, {
            pickOverlayEdge: true,
            requireOverlay: true,
        });

        // ── Mid-pan stop condition: open the help modal while the camera is
        // edge-panning and prove mapPanning clears and the camera goes static ──
        await runEdgePan("modal-stop-edge-pan", 0.002, 0.5, "x", -1, {
            edgeName: "left",
            stopWithModal: true,
        });

        // Return to the centered city through the visible controls before the
        // original right-edge pan. Keeping that pan and the frontier approach
        // on their established path makes the frontier sample comparable with
        // earlier rounds instead of depending on where the corner checks left
        // the camera.
        await page.locator(".zoom-preset[data-zoom-level=\"3\"]").click();
        await page.locator("#center-realm").click();
        await parkPointer();
        await page.waitForTimeout(300);
        await waitSettled(page);
        await closeEvents(page);
        await page.mouse.click(...(await point(0.5, 0.32)));
        await page.waitForTimeout(200);

        // ── City edge pan on the centered city view: hold the right viewport edge ──
        await runEdgePan("city-edge-pan", 0.998, 0.5, "x", 1, { edgeName: "right" });

        // ── Frontier view at the right world edge using real keyboard pan ──
        let frontierReached = false;
        let frontierTarget = 0;
        for (let attempt = 0; attempt < 90; attempt++) {
            const p = await probeForFrontier(page);
            const edge = p.worldW * p.cell * p.zoom;
            // Stop a little further into the frontier forest so the baseline
            // always frames enough forest texture and the natural flat-tile
            // share stays below the absolute 42% floor budget.
            frontierTarget = edge - p.canvasW * 0.52;
            if (p.camX >= frontierTarget) { frontierReached = true; break; }
            await page.keyboard.press("ArrowRight");
            await page.waitForTimeout(45);
        }
        check(frontierReached, `${name}: keyboard pan did not reach the frontier edge (target ${frontierTarget})`);
        await page.waitForTimeout(500);
        // Reveal frontier tiles through the normal unpaused survey loop. Its
        // first look only records the camera position (loaded realms must not
        // gain fog-free land), so move the live camera two steps left and back
        // before pausing, then let the visited chunks bake and the decoration
        // overlay finish its sliced build.
        if (await page.evaluate(async () => (await import("./js/core/state.js")).state.isPaused === true)) {
            await page.locator("#pause-btn").click();
            await parkPointer();
        }
        await page.waitForTimeout(350);
        await page.mouse.click(...(await point(0.5, 0.32)));
        await page.waitForTimeout(120);
        for (let i = 0; i < 2; i++) { await page.keyboard.press("ArrowLeft"); await page.waitForTimeout(90); }
        await page.waitForTimeout(350);
        for (let i = 0; i < 2; i++) { await page.keyboard.press("ArrowRight"); await page.waitForTimeout(90); }
        await page.waitForTimeout(1800);
        await pauseIfNeeded(page);
        await closeEvents(page);
        await waitSettled(page, 180000, { overlay: true, frontier: true });
        const frontierBefore = await snapshot(page, prefix + "frontier-before");
        console.log("SNAP", frontierBefore.label, JSON.stringify({
            zoom: frontierBefore.meta.zoom, cam: [Math.round(frontierBefore.meta.camX), Math.round(frontierBefore.meta.camY)],
            buildings: frontierBefore.meta.buildingCountInView, worldW: frontierBefore.meta.worldW,
        }));
        // The endless frontier lies outside the founded realm grid where
        // player buildings live. The frontier pass still proves terrain
        // transform, dark-ground and flat-floor integrity; building screens
        // above cover the founded areas where buildings exist.
        const frontierHasBuildings = frontierBefore.meta.buildingCountInView >= 2;
        const [fx, fy] = await point(0.5, 0.5);
        await page.mouse.move(fx, fy);
        await page.mouse.down();
        await page.mouse.move(fx - 85, fy + 26, { steps: 9 });
        await page.waitForTimeout(120);
        const frontierDuring = await snapshot(page, prefix + "frontier-drag-during");
        await page.mouse.up();
        await waitSettled(page, 180000, { overlay: true, frontier: true });
        const frontierAfter = await snapshot(page, prefix + "frontier-drag-settled");
        for (const [a, b, phase] of [
            [frontierBefore, frontierDuring, "frontier-drag-during"],
            [frontierBefore, frontierAfter, "frontier-drag-settled"],
        ]) {
            const r = await analyzePair(page, a, b, phase);
            profileResult.pairs.push(r);
            checkPair(r, { expectBuildings: frontierHasBuildings, label: `${name} ${phase}` });
        }
        // The frontier view sits at the right world edge with endless
        // frontier forest beyond it, so hold the right map edge to pan out
        // into fresh frontier terrain (the same direction as the drag test).
        await runEdgePan("frontier-edge-pan", 0.998, 0.5, "x", 1, {
            edgeName: "right",
            expectBuildings: frontierHasBuildings,
            waitSettled: { overlay: true, frontier: true },
        });
        const frontierWheelBefore = await snapshot(page, prefix + "frontier-wheel-before");
        await page.mouse.move(...(await point(0.5, 0.5)));
        await page.mouse.wheel(0, isPhone ? 120 : -120);
        await page.waitForTimeout(180);
        await waitSettled(page, 180000, { overlay: true, frontier: true });
        const frontierWheelAfter = await snapshot(page, prefix + "frontier-wheel-settled");
        {
            const r = await analyzePair(page, frontierWheelBefore, frontierWheelAfter, "frontier-wheel-settled");
            profileResult.pairs.push(r);
            checkPair(r, { expectBuildings: frontierHasBuildings, label: `${name} frontier wheel-settled` });
        }
        check(pageErrors.length === 0, `${name}: page errors: ${pageErrors.join(" | ")}`);
        profileResult.pageErrors = pageErrors;
        profileResult.ok = true;
    } catch (error) {
        profileResult.error = error?.stack || String(error);
        failures.push(`${name}: ${error?.message || error}`);
        console.log("PROFILE_ERROR", name, error?.stack || String(error));
    } finally {
        await context.close().catch(() => {});
    }
    return profileResult;
}

const profiles = [];
try {
    for (const name of PROFILES) {
        console.log("PROFILE_START", name, "base", base);
        const started = Date.now();
        const result = await runProfile(name);
        result.durationMs = Date.now() - started;
        profiles.push(result);
        console.log("PROFILE_END", name, JSON.stringify({ ok: result.ok, durationMs: result.durationMs, pairs: result.pairs.length, error: result.error || null }));
    }
} finally {
    await browser.close().catch(() => {});
    if (server) await new Promise(resolve => server.close(resolve));
}

const report = {
    generatedAt: new Date().toISOString(),
    base,
    repoHead: head,
    served: versionInfo,
    expectedCommit: EXPECTED_COMMIT || null,
    seed: SEED,
    profiles: PROFILES,
    thresholds: { driftMaxCss: DRIFT_MAX_CSS, crossTierDriftMaxCss: CROSS_TIER_DRIFT_MAX_CSS, terrainShiftMaxCss: TERRAIN_SHIFT_MAX_CSS },
    pairs: results,
    profilesDetail: profiles.map(p => ({
        profile: p.profile, ok: p.ok, durationMs: p.durationMs,
        error: p.error || null, pageErrors: p.pageErrors || [],
    })),
    edgePan: profiles.flatMap(p => (p.edgePan || []).map(e => ({ profile: p.profile, ...e }))),
    failures,
};
await writeFile(join(OUT, LABEL_PREFIX + "terrain-entity-lock.json"), JSON.stringify(report, null, 2) + "\n");
console.log("RESULT", JSON.stringify({ failures, pairs: results.length, out: OUT }));
if (failures.length) {
    console.error("FAILURES:\n" + failures.join("\n"));
    process.exit(1);
}
