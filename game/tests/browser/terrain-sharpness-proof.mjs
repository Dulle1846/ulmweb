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
import { riverDrawnPixelProof } from "./terrain-water-pixels.mjs";
import { paleGlyphLattice } from "./terrain-repetition.mjs";
import { REEF_ICE_DAY, reefIceSiteForSeed } from "./terrain-reef-ice-site.mjs";
import {
    COAST_DETAIL_ICE_MIN,
    COAST_DETAIL_REEF_MIN,
    COAST_DETAIL_ROLL_MAX,
    COAST_DETAIL_SANDBANK_MIN,
} from "../../js/presentation/rendering/coast-render.js";

const ROOT = resolve(process.cwd());
const OUT = resolve(process.env.TERRAIN_SHARPNESS_OUT || join(ROOT, "..", "artifacts/player-session-final/terrain-sharpness"));
const LIVE_BASE = String(process.env.TERRAIN_SHARPNESS_BASE_URL || "").replace(/\/+$/, "");
const EXPECTED_COMMIT = String(process.env.EXPECTED_COMMIT || "");
const CPU_THROTTLE = Math.max(0, Number(process.env.TERRAIN_SHARPNESS_CPU_THROTTLE ?? 4));
const PHONE_CLOSE_ZOOM = Number(process.env.TERRAIN_SHARPNESS_PHONE_CLOSE_ZOOM || 1.8);
const SEED = Number(process.env.TERRAIN_SHARPNESS_SEED || 20261214);
// The reef/ice site map lives in terrain-reef-ice-site.mjs. Seed 20261214 at
// (87, 84) is a real winter Coastlands tile with reef 0.992, sandbank 0.749,
// ice 0.200 and detail roll 0.091. It sits one tile off the shore, so the close
// frame carries the dark bank and land grain that keep the unchanged phone
// sharpness floor meaningful. The tile is eight steps from the starting centre,
// so the player's own exploration reaches it.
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
        // The event queue can schedule a replacement after settle(). Dismiss
        // once more immediately before the pixels are read, or a late card
        // lands over the water in an evidence still.
        await closeEvents(page);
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
    let viewportStats = null;
    if (full) {
        const fullBuffer = await page.screenshot({ path: join(OUT, name + ".png"), type: "png", animations: "disabled" });
        viewportStats = await imageStats(page, fullBuffer, name + "-viewport");
        const size = page.viewportSize();
        const dpr = await page.evaluate(() => devicePixelRatio);
        assert.equal(viewportStats.width, Math.round(size.width * dpr),
            `${name}: the still must include the full viewport width (${size.width} CSS x ${dpr})`);
        assert.equal(viewportStats.height, Math.round(size.height * dpr),
            `${name}: the still must include the full viewport height (${size.height} CSS x ${dpr})`);
    } else {
        await writeFile(join(OUT, name + ".png"), mapBuffer);
    }
    stats = await imageStats(page, mapBuffer, name);
    assert.ok(stats.darkShare <= 0.18, `${name}: ${stats.darkShare * 100}% of the map is dark (${JSON.stringify(stats)})`);
    assert.ok(stats.sharpness >= 1.2, `${name}: the centre of the map has no local detail, likely a stretched bitmap (${JSON.stringify(stats)})`);
    // Compare the terrain raster itself for resolution parity. The map still
    // also contains moving motes and units on the main canvas; those change
    // with frame pacing and are not evidence about the terrain backing store.
    const terrainBuffer = await page.locator("#terrain-canvas").screenshot({ type: "png", animations: "disabled" });
    const terrainStats = await imageStats(page, terrainBuffer, name + "-terrain");
    return {
        file: name + ".png", ...stats, terrainSharpness: terrainStats.sharpness,
        viewportWidth: viewportStats?.width ?? null, viewportHeight: viewportStats?.height ?? null,
    };
}

async function holdSharp(page) {
    // Keep the same stable-backing rule; only give a contended low-end
    // runner enough time to reach and hold the promoted raster.
    const deadline = Date.now() + 60000;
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
    await parkPointer(page);
}

async function parkPointer(page) {
    // Closing a notice or dialog can leave the pointer over a viewport-edge HUD
    // control. Edge pan follows the whole viewport now, so park the pointer in
    // the middle between interactions just as a player moves off the edge.
    const viewport = page.viewportSize();
    if (viewport) await page.mouse.move(viewport.width / 2, viewport.height / 2).catch(() => {});
    await page.waitForTimeout(60);
}

async function setSeason(page, dayOfYear, seasonIndex) {
    await page.evaluate(async ({ dayOfYear, seasonIndex }) => {
        const { state } = await import("./js/core/state.js");
        state.dayOfYear = dayOfYear;
        state.seasonIndex = seasonIndex;
        state.timeOfDay = 12;
        state.weather = "clear";
    }, { dayOfYear, seasonIndex });
    await page.waitForTimeout(250);
    await settle(page);
}

async function focusTile(page, x, y, zoom, feature = "coast") {
    const result = await navigateToFeature(page, { x, y, zoom, feature });
    // navigateToFeature returns the final centering offset in x/y. Keep the
    // requested tile coordinate for the close-detail sampler.
    return { ...result, x, y, tileX: x, tileY: y };
}

async function ecologyAt(page, x, y, dayOfYear) {
    return page.evaluate(async ({ x, y, dayOfYear }) => {
        const [{ state }, { coastProfileAt, isCoastSite }, world] = await Promise.all([
            import("./js/core/state.js"),
            import("./js/world/coast-ecology.js"),
            import("./js/world/world.js"),
        ]);
        const h = world.getHeightAt(x + 0.5, y + 0.5);
        const m = world.getMoistureAt(x + 0.5, y + 0.5);
        const temperature = world.getTemperatureAt(x + 0.5, y + 0.5);
        const context = {
            seed: Number(state.worldSeed) || 1, moisture: m, temperature,
            height: h, climate: state.worldOptions?.climate || "temperate",
            seaLevel: Number(state.seaLevel) || 0.33,
        };
        const profile = coastProfileAt(x + 0.5, y + 0.5, {
            ...context, dayOfYear, year: Number(state.year) || 1,
            hour: Number(state.hour) || 12, weather: state.weather || "clear", wind: 1,
        });
        const tileSeed = ((x * 73856093) ^ (y * 19349663)) >>> 0;
        const s1 = (tileSeed % 1000) / 1000;
        const s2 = ((tileSeed >>> 7) % 1000) / 1000;
        const s3 = ((tileSeed >>> 13) % 1000) / 1000;
        return {
            x, y, dayOfYear, seed: Number(state.worldSeed) || 1,
            coastal: isCoastSite(x + 0.5, y + 0.5, context),
            sea: Boolean(profile?.water?.sea),
            formation: profile?.formation || null,
            reef: Number(profile?.landform?.reef) || 0,
            sandbank: Number(profile?.landform?.sandbank) || 0,
            ice: Number(profile?.climate?.ice) || 0,
            detailRoll: (s1 * 7 + s2 * 11 + s3 * 13) % 1,
            temperature, height: h, seaLevel: Number(state.seaLevel) || 0.33,
            visual: {
                rockHex: profile?.visual?.rockHex || null,
                sandHex: profile?.visual?.sandHex || null,
                iceHex: profile?.visual?.iceHex || null,
            },
        };
    }, { x, y, dayOfYear });
}

async function closeDetailPixels(page, buffer, focus, ecology) {
    return page.evaluate(async ({ data, focus, ecology }) => {
        const image = new Image();
        image.src = "data:image/png;base64," + data;
        await image.decode();
        const canvas = document.createElement("canvas");
        canvas.width = image.naturalWidth;
        canvas.height = image.naturalHeight;
        const context = canvas.getContext("2d", { willReadFrequently: true });
        context.drawImage(image, 0, 0);
        const bitmap = context.getImageData(0, 0, canvas.width, canvas.height).data;
        const [{ state }, { CELL }] = await Promise.all([
            import("./js/core/state.js"), import("./js/core/config.js"),
        ]);
        const cell = CELL * state.zoom;
        // The painter anchors a tile's detail at 0.25..0.75 of the cell, not
        // at its centre. Use the same s2/s3 rolls so the sampler lands on the
        // reef lobe, sandbank stroke and ice strokes rather than the water
        // between them.
        const tileSeed = ((focus.x * 73856093) ^ (focus.y * 19349663)) >>> 0;
        const s2 = ((tileSeed >>> 7) % 1000) / 1000;
        const s3 = ((tileSeed >>> 13) % 1000) / 1000;
        const cx = focus.x * cell - state.camera.x + cell * (0.25 + s2 * 0.5);
        const cy = focus.y * cell - state.camera.y + cell * (0.3 + s3 * 0.45);
        const half = cell * 0.34;
        const x0 = Math.max(0, Math.floor(cx - half));
        const x1 = Math.min(canvas.width - 1, Math.ceil(cx + half));
        const y0 = Math.max(0, Math.floor(cy - half));
        const y1 = Math.min(canvas.height - 1, Math.ceil(cy + half));
        const pixels = [];
        for (let y = y0; y <= y1; y++) {
            for (let x = x0; x <= x1; x++) {
                const index = (y * canvas.width + x) * 4;
                pixels.push([bitmap[index], bitmap[index + 1], bitmap[index + 2]]);
            }
        }
        const median = channel => {
            const values = pixels.map(pixel => pixel[channel]).sort((a, b) => a - b);
            return values[Math.floor(values.length / 2)] || 0;
        };
        const water = [median(0), median(1), median(2)];
        const parse = hex => {
            if (typeof hex !== "string" || !/^#[0-9a-f]{6}$/i.test(hex)) return null;
            return [parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16)];
        };
        const mix = (base, ink, alpha) => base.map((value, index) => value * (1 - alpha) + ink[index] * alpha);
        const distance = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
        const reefInk = parse(ecology.visual.rockHex)
            ? parse(ecology.visual.rockHex).map(channel => channel * (1 - 0.42)) : null;
        const expected = {
            reef: reefInk ? mix(water, reefInk, 0.52) : null,
            sandbank: parse(ecology.visual.sandHex) ? mix(water, parse(ecology.visual.sandHex), 0.32) : null,
            ice: parse(ecology.visual.iceHex) ? mix(water, parse(ecology.visual.iceHex), 0.38) : null,
        };
        const counts = { reef: 0, sandbank: 0, ice: 0 };
        for (const pixel of pixels) {
            if (distance(pixel, water) < 14) continue;
            for (const key of Object.keys(expected)) {
                if (expected[key] && distance(pixel, expected[key]) < 26) counts[key] += 1;
            }
        }
        return {
            tilePx: Math.round(cell), sampledPx: pixels.length, water,
            expected: Object.fromEntries(Object.entries(expected).map(([key, value]) =>
                [key, value ? value.map(channel => Math.round(channel)) : null])),
            ...counts,
        };
    }, { data: buffer.toString("base64"), focus, ecology });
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

async function knowledgeSnapshot(page) {
    return page.evaluate(async () => {
        const { state } = await import("./js/core/state.js");
        const columns = state.explored?.length || 0;
        let exploredTiles = 0;
        for (let x = 0; x < columns; x++) {
            const column = state.explored[x] || [];
            for (let y = 0; y < column.length; y++) if (column[y]) exploredTiles += 1;
        }
        return {
            exploredRevision: Number(state.exploredRevision) || 0,
            exploredTiles,
            frontierExplored: Number(state.frontier?.exploredCount) || 0,
        };
    });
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

async function navigateToFeature(page, target) {
    // Frame by the same wheel and drag a player uses. Exploration state is
    // left exactly as the player produced it: becoming sharp changes
    // resolution only, never world knowledge. The old proof wrote the camera
    // and called revealArea() here; both are gone.
    await page.bringToFront();
    await closeEvents(page);
    const box = await page.locator("#canvas").boundingBox();
    assert.ok(box && box.width > 80 && box.height > 80, "the map canvas is not visible for navigation");
    const wheelX = box.x + box.width * 0.55;
    const wheelY = box.y + box.height * 0.45;
    await page.mouse.move(wheelX, wheelY);
    // A wheel step lands on a multiplicative zoom, not every decimal in
    // between. Compare against the backing-store zoom (`renderScale` times the
    // CSS zoom), and stop on the nearest wheel step instead of reversing
    // forever between two values around an unreachable midpoint.
    // `state.zoom` is the CSS zoom. renderScale is the separate backing
    // density and must not be folded in, or a DPR 2 phone asks for twice the
    // zoom the player selected and cannot reach the close target at all.
    const desiredZoom = target.zoom;
    const wheelTolerance = 0.03;
    let reachedZoom = null;
    for (let attempt = 0; attempt < 24; attempt++) {
        const targetZoom = await page.evaluate(async () => {
            const { state } = await import("./js/core/state.js");
            return Number(state.zoomTarget) || 1;
        });
        if (Math.abs(targetZoom - desiredZoom) <= wheelTolerance) { reachedZoom = targetZoom; break; }
        // A wheel is multiplicative, so not every decimal is a reachable step.
        // Accept the nearest step when it is within 18% of the requested CSS
        // zoom; the measured view is still the player's real wheel state.
        if (Math.abs(targetZoom - desiredZoom) <= 0.18) { reachedZoom = targetZoom; break; }
        await page.mouse.wheel(0, targetZoom < desiredZoom ? -140 : 140);
        await page.waitForTimeout(150);
        if (attempt === 23) assert.fail(`the player wheel could not reach ${target.zoom}: ${targetZoom}`);
    }
    if (reachedZoom === null) {
        reachedZoom = await page.evaluate(async () => Number((await import("./js/core/state.js")).state.zoomTarget) || 1);
    }
    await page.waitForFunction(desired => {
        return import("./js/core/state.js").then(({ state }) =>
            Math.abs((Number(state.zoom) || 1) - desired) < 0.06
            && Math.abs((Number(state.zoomTarget) || 1) - desired) < 0.06);
    }, reachedZoom, { timeout: 30000 });
    for (let attempt = 0; attempt < 60; attempt++) {
        const view = await page.evaluate(async ({ x, y }) => {
            const [{ state }, { CELL }] = await Promise.all([
                import("./js/core/state.js"), import("./js/core/config.js"),
            ]);
            const canvas = state.canvas;
            const rect = canvas.getBoundingClientRect();
            const cell = CELL * state.zoom;
            return {
                // CSS position of the target inside the canvas. renderScale is
                // the backing/CSS ratio the camera is measured in.
                x: ((x + 0.5) * cell - state.camera.x) / (Number(state.renderScale) || 1),
                y: ((y + 0.5) * cell - state.camera.y) / (Number(state.renderScale) || 1),
                width: rect.width, height: rect.height, zoom: state.zoom,
            };
        }, target);
        const dx = view.width / 2 - view.x;
        const dy = view.height / 2 - view.y;
        if (Math.abs(dx) < 8 && Math.abs(dy) < 8) break;
        const startX = box.x + box.width * 0.55;
        const startY = box.y + box.height * 0.45;
        const maxX = box.width * 0.32, maxY = box.height * 0.32;
        const endX = Math.max(box.x + 20, Math.min(box.x + box.width - 20, startX + Math.max(-maxX, Math.min(maxX, dx))));
        const endY = Math.max(box.y + 20, Math.min(box.y + box.height - 20, startY + Math.max(-maxY, Math.min(maxY, dy))));
        await page.mouse.move(startX, startY);
        await page.mouse.down();
        await page.mouse.move(endX, endY, { steps: 12 });
        await page.mouse.up();
        await page.waitForTimeout(260);
        if (attempt === 59) assert.fail(`the player drag could not centre the ${target.feature}: ${JSON.stringify(view)}`);
    }
    await settle(page);
    const final = await page.evaluate(async ({ x, y }) => {
        const [{ state }, { CELL }] = await Promise.all([
            import("./js/core/state.js"), import("./js/core/config.js"),
        ]);
        const cell = CELL * state.zoom;
        const rect = state.canvas.getBoundingClientRect();
        return {
            zoom: state.zoom,
            x: ((x + 0.5) * cell - state.camera.x) / (Number(state.renderScale) || 1) - rect.width / 2,
            y: ((y + 0.5) * cell - state.camera.y) / (Number(state.renderScale) || 1) - rect.height / 2,
            explored: Boolean(state.explored?.[x]?.[y]),
        };
    }, target);
    assert.ok(final.explored, "the framed feature was not explored by the player");
    const centred = Math.abs(final.x) < 40 && Math.abs(final.y) < 40;
    assert.ok(centred, `the player controls could not centre the ${target.feature}: ${JSON.stringify(final)}`);
    return { ...target, ...final, centred };
}

async function focusFeature(page, feature, zoomOverride = null) {
    const gates = {
        reef: COAST_DETAIL_REEF_MIN, sandbank: COAST_DETAIL_SANDBANK_MIN,
        ice: COAST_DETAIL_ICE_MIN, roll: COAST_DETAIL_ROLL_MAX,
    };
    const target = await page.evaluate(async ({ feature, zoomOverride, gates }) => {
        const [{ state }, { CELL }, { getRoadAt }, { coastProfileAt, isCoastSite }, world] = await Promise.all([
            import("./js/core/state.js"), import("./js/core/config.js"),
            import("./js/systems/roads.js"), import("./js/world/coast-ecology.js"),
            import("./js/world/world.js"),
        ]);
        const hydrology = state.hydrology;
        if (!hydrology) throw new Error("the realm has no hydrology grid");
        const explored = (x, y) => Boolean(state.explored?.[x]?.[y]);
        const W = hydrology.width, H = hydrology.height;
        const cx = W / 2, cy = H / 2;
        // A short tributary can leave fewer than eight drawn centres in a
        // 1440 px view even when its ribbon is perfect. Prefer the longer flow
        // component near the centre so the measured reach is not one stub.
        const componentSize = new Uint16Array(W * H);
        const componentSeen = new Uint8Array(W * H);
        for (let y = 0; y < H; y++) {
            for (let x = 0; x < W; x++) {
                const start = y * W + x;
                if (componentSeen[start] || !hydrology.channel[start] || !explored(x, y)) continue;
                const queue = [start];
                const cells = [];
                componentSeen[start] = 1;
                while (queue.length) {
                    const index = queue.pop();
                    cells.push(index);
                    const nx = index % W, ny = (index / W) | 0;
                    for (const [ox, oy] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) {
                        const px = nx + ox, py = ny + oy;
                        if (px < 0 || py < 0 || px >= W || py >= H) continue;
                        const next = py * W + px;
                        if (componentSeen[next] || !hydrology.channel[next] || !explored(px, py)) continue;
                        componentSeen[next] = 1;
                        queue.push(next);
                    }
                }
                const size = Math.min(65535, cells.length);
                for (const index of cells) componentSize[index] = size;
            }
        }
        let best = null;
        let bestEcology = null;
        for (let y = 2; y < H - 2; y++) {
            for (let x = 2; x < W - 2; x++) {
                const index = y * W + x;
                if (!explored(x, y)) continue;
                if (feature === "river") {
                    if (!hydrology.channel[index]) continue;
                } else {
                    if (!hydrology.water[index] || hydrology.channel[index]) continue;
                    const neighbours = [index - 1, index + 1, index - W, index + W];
                    if (!neighbours.some(near => !hydrology.water[near] && !hydrology.channel[near])) continue;
                    if (![-1, 1, -W, W].some((offset, direction) => {
                        const near = index + offset;
                        if (hydrology.water[near] || hydrology.channel[near]) return false;
                        const nx = x + (direction === 0 ? -1 : direction === 1 ? 1 : 0);
                        const ny = y + (direction === 2 ? -1 : direction === 3 ? 1 : 0);
                        return explored(nx, ny);
                    })) continue;
                }
                const distance = Math.hypot(x - cx, y - cy);
                const width = feature === "river" ? Number(hydrology.channelWidth?.[index]) || 1 : 0;
                const around = [index - 1, index + 1, index - W, index + W];
                const waterNeighbours = feature === "river" ? around.filter(near => hydrology.water[near]).length : 0;
                const channelNeighbours = feature === "river" ? around.filter(near => hydrology.channel[near]).length : 0;
                const widthPenalty = Math.max(0, width - 1.5) * 4;
                // A clean reach shows the watercourse, not a confluence or a
                // road/building deck. Prefer a degree-2 stretch with no road or
                // completed building in the 3x3 neighbourhood; the drawn-pixel
                // proof then measures the river, not an occluder at a junction.
                let roadNear = false;
                for (let oy = -1; oy <= 1 && !roadNear; oy++) {
                    for (let ox = -1; ox <= 1; ox++) {
                        if (getRoadAt(x + ox, y + oy)) { roadNear = true; break; }
                    }
                }
                const buildingNear = (state.entities || []).some(entity => {
                    if (!entity || entity.dead || typeof entity.isBuilding !== "function" || !entity.isBuilding()) return false;
                    return Math.hypot((Number(entity.x) || 0) - x, (Number(entity.y) || 0) - y) <= 6;
                });
                const cleanPenalty = (channelNeighbours === 2 ? 0 : 300)
                    + (roadNear ? 700 : 0) + (buildingNear ? 900 : 0);
                // The close-reading still must land on the restored ecology,
                // not a bare shelf beside the starting keep. Prefer an explored
                // water tile whose live profile carries reef, sandbank or ice,
                // with the same detail roll the painter uses so the cluster is
                // actually drawn, and enough water around it to stay clear of
                // the surf wash.
                let ecologyPenalty = 0;
                let ecologyDetail = null;
                let openWater = 0;
                if (feature !== "river") {
                    // Use the renderer's own samplers, not the coarser
                    // hydrology grid. The coast painter rejects depth over
                    // 0.075, and a raw grid height can make a tile look
                    // shallow here while the draw pass sees deep water.
                    const h = world.getHeightAt(x + 0.5, y + 0.5);
                    const m = world.getMoistureAt(x + 0.5, y + 0.5);
                    const temperature = world.getTemperatureAt(x + 0.5, y + 0.5);
                    const coastContext = {
                        seed: Number(state.worldSeed) || 1, moisture: m, temperature,
                        height: h, climate: state.worldOptions?.climate || "temperate",
                        seaLevel: Number(state.seaLevel) || 0.33,
                    };
                    // Deep water has no coastal profile and the painter skips
                    // it. Require the same shallow test the renderer uses, or
                    // the close still frames open sea with no reef mark.
                    if (!isCoastSite(x + 0.5, y + 0.5, coastContext)) continue;
                    const profile = coastProfileAt(x + 0.5, y + 0.5, {
                        ...coastContext,
                        dayOfYear: Number(state.dayOfYear) || 150,
                        year: Number(state.year) || 1, hour: Number(state.hour) || 12,
                        weather: state.weather || "clear", wind: 1,
                    });
                    // Use the painter's own gates, including the 0.15 ice
                    // threshold the renderer uses, so the selector cannot pick
                    // a tile the close coast pass would leave unmarked.
                    const ecology = profile?.landform?.reef > gates.reef
                        || profile?.landform?.sandbank > gates.sandbank
                        || profile?.climate?.ice > gates.ice;
                    const tileSeed = ((x * 73856093) ^ (y * 19349663)) >>> 0;
                    const s1 = (tileSeed % 1000) / 1000;
                    const s2 = ((tileSeed >>> 7) % 1000) / 1000;
                    const s3 = ((tileSeed >>> 13) % 1000) / 1000;
                    const detailRoll = (s1 * 7 + s2 * 11 + s3 * 13) % 1;
                    openWater = [index - 1, index + 1, index - W, index + W]
                        .filter(near => hydrology.water[near]).length;
                    ecologyPenalty = ecology ? (detailRoll < gates.roll ? 0 : 400) : 4000;
                    ecologyDetail = {
                        reef: Number(profile?.landform?.reef) || 0,
                        sandbank: Number(profile?.landform?.sandbank) || 0,
                        ice: Number(profile?.climate?.ice) || 0,
                        detailRoll, openWater,
                    };
                }
                const score = feature === "river"
                    ? distance * 0.15 + widthPenalty + waterNeighbours * 12 + channelNeighbours * 4 + cleanPenalty
                        - Math.min(64, componentSize[index]) * 2 + (distance > 64 ? 2000 : 0)
                    : distance + ecologyPenalty + (buildingNear ? 3000 : 0) - openWater * 2;
                if (!best || score < best.score) {
                    best = { x, y, distance, width, waterNeighbours, channelNeighbours, score, ecology: ecologyDetail };
                    bestEcology = ecologyDetail;
                }
            }
        }
        if (!best) throw new Error(`the realm has no explored ${feature} tile`);
        const cssWidth = state.canvas.width / (Number(state.renderScale) || 1);
        return {
            x: best.x, y: best.y, feature,
            // Both values sit on a wheel step from the default 1.0 zoom. A
            // decimal between two steps makes a real wheel oscillate around an
            // unreachable target. A 600 px phone needs a wider river reach to
            // show eight drawn centres; the backing still promotes to 2x.
            zoom: zoomOverride ?? (feature === "river" ? (cssWidth < 800 ? 1.0 : 1.45) : 1.2),
            channelWidth: best.width || 0,
            ecology: best.ecology || bestEcology,
            waterNeighbours: best.waterNeighbours || 0, channelNeighbours: best.channelNeighbours || 0,
        };
    }, { feature, zoomOverride, gates });
    return navigateToFeature(page, target);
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

async function captureReefIceClose(page, prefix, site, closeZoom = null) {
    await setSeason(page, REEF_ICE_DAY, 3);
    // The reef/ice tile is a small cluster on open water. At 2.4 the phone's
    // centre 60% is mostly smooth water and falls under the unchanged 1.2
    // sharpness floor; 1.8 keeps the shore bank and land grain in the measured
    // centre. Desktop uses 2.4 so the lobe and strokes fill the frame.
    const zoom = closeZoom ?? ((page.viewportSize()?.width || 0) < 800 ? 1.8 : 2.4);

    let focus = await focusTile(page, site.x, site.y, zoom);
    const ecology = await ecologyAt(page, site.x, site.y, REEF_ICE_DAY);
    assert.ok(ecology.coastal && ecology.sea,
        `the reef/ice close tile must be shallow coastal water: ${JSON.stringify(ecology)}`);
    assert.ok(ecology.reef > COAST_DETAIL_REEF_MIN && ecology.sandbank > COAST_DETAIL_SANDBANK_MIN
        && ecology.ice > COAST_DETAIL_ICE_MIN && ecology.detailRoll < COAST_DETAIL_ROLL_MAX,
    `the reef/ice close tile must carry all three painted marks: ${JSON.stringify(ecology)}`);
    focus = { ...focus, ecology };
    await settle(page);
    const capture = await snapshot(page, `${prefix}-coastal-close-reef-ice`, { full: true });
    const terrainBuffer = await page.locator("#terrain-canvas").screenshot({ type: "png", animations: "disabled" });
    const detailPixels = await closeDetailPixels(page, terrainBuffer, focus, ecology);
    assert.ok(detailPixels.reef >= 12,
        `the close reef lobe is not drawn: ${JSON.stringify(detailPixels)}`);
    assert.ok(detailPixels.sandbank >= 12,
        `the close sandbank stroke is not drawn: ${JSON.stringify(detailPixels)}`);
    assert.ok(detailPixels.ice >= 12,
        `the close ice strokes are not drawn: ${JSON.stringify(detailPixels)}`);
    return { capture, focus, detailPixels };
}

async function captureWaterViews(page, prefix, { full = true, minRiverSharpness = 2.5, close = true } = {}) {
    const coastFocus = await focusFeature(page, "coast");
    await settle(page);
    const coastVisible = await visibleFeatureCount(page, "coast");
    assert.ok(coastVisible.edges >= 2, `${prefix}: coastal view shows no land/sea edge: ${JSON.stringify(coastVisible)}`);
    const coastCapture = await snapshot(page, `${prefix}-coastal`, { full });
    const coastTerrain = await page.locator("#terrain-canvas").screenshot({ type: "png", animations: "disabled" });
    const coastRepetition = await paleGlyphLattice(page, coastTerrain);
    assert.ok(coastRepetition.real.latticePads <= coastRepetition.threshold,
        `${prefix}: coastal terrain repeats pale glyphs on one tile phase: ${JSON.stringify(coastRepetition)}`);
    assert.ok(coastRepetition.negative.latticePads >= coastRepetition.negative.tileCount * 0.4
        && coastRepetition.real.latticePads < coastRepetition.negative.latticePads * 0.2,
        `${prefix}: the tile-period checker must flag the old pale-pad lattice: ${JSON.stringify(coastRepetition)}`);
    // Return to the realm centre with the shipped preset before framing the
    // river. The ecological coast target can sit far from the centre, and a
    // long single drag across unexplored frontier can be clamped by the pan
    // limit before it reaches the flow.
    await applyPreset(page, 2);
    await settle(page);
    const riverFocus = await focusFeature(page, "river");
    await settle(page);
    const riverVisible = await visibleFeatureCount(page, "river");
    assert.ok(riverVisible.count >= 1, `${prefix}: river view shows no channel: ${JSON.stringify(riverVisible)}`);
    const riverCapture = await snapshot(page, `${prefix}-river`, { full });
    assert.ok(riverCapture.sharpness >= minRiverSharpness,
        `${prefix}: river view must show crisp banks, not a stretched frontier crop: ${JSON.stringify(riverCapture)}`);
    let riverTerrain = await page.locator("#terrain-canvas").screenshot({ type: "png", animations: "disabled" });
    let riverPixels = await riverDrawnPixelProof(page, null, riverTerrain);
    // The bank run sits on a 4-sample floor on the phone seed 7 view. A
    // capture caught in the middle of a late terrain repaint can read one
    // sample short; settle and retake the same view instead of accepting a
    // raced frame. The required run length stays at 4 on both banks.
    for (let attempt = 1; attempt <= 2 && (riverPixels.leftBankLongestRun < 4 || riverPixels.rightBankLongestRun < 4); attempt++) {
        console.log("RIVER_RECAPTURE " + prefix + " attempt " + attempt + " " + JSON.stringify({ left: riverPixels.leftBankLongestRun, right: riverPixels.rightBankLongestRun }));
        await page.waitForTimeout(180);
        await settle(page);
        await waitQuiet(page);
        await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
        await closeEvents(page);
        riverTerrain = await page.locator("#terrain-canvas").screenshot({ type: "png", animations: "disabled" });
        riverPixels = await riverDrawnPixelProof(page, null, riverTerrain);
    }
    assert.ok(riverPixels.chainSize >= 8 && riverPixels.samples >= 8,
        `${prefix}: the drawn river reach is too short to judge: ${JSON.stringify(riverPixels)}`);
    assert.ok(riverPixels.centreWaterRatio >= 0.9,
        `${prefix}: the drawn centreline is not continuous water: ${JSON.stringify(riverPixels)}`);
    assert.ok(riverPixels.consecutivePairs >= 6 && riverPixels.consecutiveCoverage >= 0.85,
        `${prefix}: consecutive drawn centreline samples are not covered: ${JSON.stringify(riverPixels)}`);
    assert.ok(riverPixels.leftBankRatio >= 0.7 && riverPixels.rightBankRatio >= 0.7,
        `${prefix}: both drawn banks are not present: ${JSON.stringify(riverPixels)}`);
    assert.ok(riverPixels.leftBankLongestRun >= 4 && riverPixels.rightBankLongestRun >= 4,
        `${prefix}: neither drawn bank forms a continuous shore run: ${JSON.stringify(riverPixels)}`);
    assert.ok(riverPixels.medianLeftBankPx >= 1 && riverPixels.medianLeftBankPx <= 6
        && riverPixels.medianRightBankPx >= 1 && riverPixels.medianRightBankPx <= 6,
        `${prefix}: the bank sample does not land on the bank stroke: ${JSON.stringify(riverPixels)}`);
    const riverRepetition = await paleGlyphLattice(page, riverTerrain);
    assert.ok(riverRepetition.real.latticePads <= riverRepetition.threshold,
        `${prefix}: river terrain repeats pale glyphs on one tile phase: ${JSON.stringify(riverRepetition)}`);
    assert.ok(riverRepetition.negative.latticePads >= riverRepetition.negative.tileCount * 0.4
        && riverRepetition.real.latticePads < riverRepetition.negative.latticePads * 0.2,
        `${prefix}: the tile-period checker must flag the old pale-pad lattice: ${JSON.stringify(riverRepetition)}`);

    // A close reading of the same coast must show the restored reef, sandbank
    // and ice ecology. Take it after the river so the close preset cannot
    // narrow the river framing and shorten the drawn bank runs on a phone.
    let coastCloseCapture = null;
    let coastCloseFocus = null;
    if (full && close) {
        // Recentre first, then frame the close reading with the same
        // wheel-and-drag player path as the wide views. A preset alone anchors
        // on the live pointer, which can land outside explored terrain.
        await applyPreset(page, 2);
        await settle(page);
        const closeZoom = (page.viewportSize()?.width || 0) < 800 ? PHONE_CLOSE_ZOOM : 2.4;
        coastCloseFocus = await focusFeature(page, "coast", closeZoom);
        const mark = coastCloseFocus.ecology;
        assert.ok(mark && (mark.reef > COAST_DETAIL_REEF_MIN || mark.sandbank > COAST_DETAIL_SANDBANK_MIN
            || mark.ice > COAST_DETAIL_ICE_MIN)
            && mark.detailRoll < COAST_DETAIL_ROLL_MAX,
        `the close coast must centre a painted reef, sandbank or ice tile: ${JSON.stringify(mark)}`);
        await settle(page);
        coastCloseCapture = await snapshot(page, `${prefix}-coastal-close`, { full: true });
    }

    // The summer close above lands on a sandbank. Coastlands sea temperature
    // bottoms out near 0.365, so ice only exists in winter; capture the known
    // reef + sandbank + ice tile in winter as a second close reading. The tile
    // is real terrain, not a painted fixture: seed 20261214 at 87,84 carries
    // reef 0.992, sandbank 0.749, ice 0.200 and detail roll 0.091. A changed
    // seed with no recorded site fails here instead of silently skipping the
    // required capture.
    let coastReefIceCloseCapture = null;
    let coastReefIceCloseFocus = null;
    let coastReefIceDetailPixels = null;
    if (full && close) {
        const worldSeed = await page.evaluate(async () =>
            Number((await import("./js/core/state.js")).state.worldSeed));
        const site = reefIceSiteForSeed(worldSeed);
        const result = await captureReefIceClose(page, prefix, site);
        coastReefIceCloseCapture = result.capture;
        coastReefIceCloseFocus = result.focus;
        coastReefIceDetailPixels = result.detailPixels;
    }

    return {
        coastFocus, coastVisible, coastCapture, coastRepetition, coastCloseCapture, coastCloseFocus,
        coastReefIceCloseCapture, coastReefIceCloseFocus, coastReefIceDetailPixels,
        riverFocus, riverVisible, riverCapture, riverPixels, riverRepetition,
    };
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
    const knowledgeAtRest = await knowledgeSnapshot(phone);
    const phoneCaptures = await captureZoomSet(phone, "phone-dpr2-lowend", true);
    const knowledgeAfterViews = await knowledgeSnapshot(phone);
    assert.deepEqual(knowledgeAfterViews, knowledgeAtRest,
        "moving and zooming a paused view must not change world knowledge");

    // Compare the two backings on the SAME page and scene. The shipped
    // Settings control switches the saved render scale to100% without a
    // reload; replaying the same four views removes realm, camera and forest
    // detail from the comparison, so the only variable is the backing store.
    await phone.locator("#settings-btn").click();
    await phone.locator("#settings-modal").waitFor({ state: "visible", timeout: 30000 });
    await phone.locator("#settings-render-scale").selectOption("100");
    await phone.locator("#settings-close").click();
    await parkPointer(phone);
    // A saved 100% setting on the weak DPR 2 phone reaches the device raster
    // through the rest promotion: the view stays at the adaptive interaction
    // raster until it has been still for the settle window. Poll from this
    // side with a synchronous evaluate; a waitForFunction whose predicate is
    // async resolves at once because the returned Promise is truthy, so it
    // would read the interaction raster before the promotion happened.
    const sharpDeadline = Date.now() + 45000;
    let sharpBacking = null;
    while (Date.now() < sharpDeadline) {
        sharpBacking = await phone.evaluate(async () => {
            const { state } = await import("./js/core/state.js");
            const camera = await import("./js/presentation/camera.js");
            return {
                requested: Number(camera.renderScaleDiagnostics().requested),
                renderScale: Number(state.renderScale) || 1,
                restSharp: state.restSharp === true,
            };
        });
        if (Math.abs(sharpBacking.requested - 1) < 0.001 && sharpBacking.renderScale >= 1.99) break;
        await phone.waitForTimeout(150);
    }
    assert.ok(sharpBacking && Math.abs(sharpBacking.requested - 1) < 0.001 && sharpBacking.renderScale >= 1.99,
        `the 100% setting must reach the device-density raster on the phone: ${JSON.stringify(sharpBacking)}`);
    const sharpScene = phoneScene;
    const sharpMetrics = await viewportMetrics(phone);
    assertBacking(sharpMetrics, "phone sharp");
    assert.equal(sharpMetrics.dpr, 2);
    assert.equal(sharpMetrics.renderScale, 2, `the default phone path must be a 2x backing store, got ${sharpMetrics.renderScale}`);
    const sharpCaptures = await captureZoomSet(phone, "phone-dpr2-sharp", true);
    const knowledgeOnSharp = await knowledgeSnapshot(phone);
    assert.deepEqual(knowledgeOnSharp, knowledgeAtRest,
        "switching to the sharp raster must not change world knowledge");

    // The sharpening event itself is the leak risk: return to the saved 70%
    // setting through the visible control, sample before promotion, then wait
    // for the device-density still and sample again. Fog and exploration must
    // be identical on both sides of that event.
    await phone.locator("#settings-btn").click();
    await phone.locator("#settings-modal").waitFor({ state: "visible", timeout: 30000 });
    await phone.locator("#settings-render-scale").selectOption("70");
    await phone.locator("#settings-close").click();
    await parkPointer(phone);
    await phone.waitForFunction(async () => {
        const { state } = await import("./js/core/state.js");
        const camera = await import("./js/presentation/camera.js");
        return Math.abs(Number(camera.renderScaleDiagnostics().requested) - 0.7) < 0.001
            && Number(state.renderScale) < 1.5 && state.restSharp !== true;
    }, null, { timeout: 30000 });
    const knowledgeBeforePromotion = await knowledgeSnapshot(phone);
    // holdSharp requires the promoted surface, settled detail, no fallback and
    // one unchanged view for 1.2 s. A single true flag can be a transient frame
    // in the middle of the backing rebuild.
    await holdSharp(phone);
    const knowledgeAfterPromotion = await knowledgeSnapshot(phone);
    assert.deepEqual(knowledgeAfterPromotion, knowledgeBeforePromotion,
        "becoming sharp must change resolution only, not world knowledge");
    const promotedMetrics = await viewportMetrics(phone);
    assertBacking(promotedMetrics, "phone promoted after sharpening");
    assert.ok(Number(promotedMetrics.renderScale) >= 1.99,
        `the saved low-end view must return to full device density: ${JSON.stringify(promotedMetrics)}`);

    // The promoted low-end raster must match the sharp path, not sit at
    // two-thirds of it. Compare every view, because one soft preset would
    // otherwise slip through a single-frame check.
    for (let index = 0; index < sharpCaptures.length; index++) {
        const low = phoneCaptures[index], high = sharpCaptures[index];
        assert.ok(low.terrainSharpness >= high.terrainSharpness * 0.9,
            `low-end ${low.file} terrain sharpness ${low.terrainSharpness} is below 90% of the sharp path ${high.terrainSharpness}`);
    }

    const knowledge = {
        atRest: knowledgeAtRest,
        afterViews: knowledgeAfterViews,
        onSharp: knowledgeOnSharp,
        beforePromotion: knowledgeBeforePromotion,
        afterPromotion: knowledgeAfterPromotion,
        promotedMetrics,
    };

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
    // Full desktop 1440x900 player viewport, not a map crop, with the drawn
    // water proof over the real flow chain and the tile-period glyph check.
    const coastal = await captureWaterViews(coast, "live", { full: true });
    await coastContext.close();

    // Repeat the drawn-pixel and glyph checks on other seeds. One centre tile
    // or one realm cannot show a tile-phase repetition defect is gone.
    const waterSeeds = [7, 99];
    const seedProofs = [];
    for (const seed of waterSeeds) {
        const seedContext = await browser.newContext({
            viewport: DESKTOP, deviceScaleFactor: 1, reducedMotion: "reduce",
        });
        const seedPage = await seedContext.newPage();
        seedPage.__base = base;
        seedPage.on("pageerror", error => pageErrors.push(`seed-${seed}: ` + error.message));
        seedPage.on("console", message => {
            if (message.type() === "error") pageErrors.push(`seed-${seed} console: ` + message.text());
        });
        const scene = await startRealm(seedPage, {
            seed, shape: "coastal", climate: "coastal", renderScale: 1,
            sliders: { "world-water": 64, "world-coastline": 84, "world-rivers": 92 },
        });
        const proof = await captureWaterViews(seedPage, `water-seed-${seed}`, { full: false });
        seedProofs.push({ seed, scene, ...proof });
        await seedContext.close();
    }

    // The 600x900 CSS DPR 2 profile under the same 4x CPU throttle: the whole
    // phone viewport must show the coast and river with no event card over the
    // water, and the promoted rest raster is what gets measured.
    const phoneWaterContext = await browser.newContext({
        viewport: PHONE, deviceScaleFactor: 2, isMobile: true, hasTouch: true,
        reducedMotion: "reduce",
    });
    const phoneWater = await phoneWaterContext.newPage();
    phoneWater.__base = base;
    phoneWater.on("pageerror", error => pageErrors.push("phone water: " + error.message));
    phoneWater.on("console", message => {
        if (message.type() === "error") pageErrors.push("phone water console: " + message.text());
    });
    const phoneWaterClient = await phoneWaterContext.newCDPSession(phoneWater);
    if (CPU_THROTTLE > 0) await phoneWaterClient.send("Emulation.setCPUThrottlingRate", { rate: CPU_THROTTLE });
    const phoneWaterScene = await startRealm(phoneWater, {
        shape: "coastal", climate: "coastal", renderScale: 0.7,
        sliders: { "world-water": 64, "world-coastline": 84, "world-rivers": 92 },
    });
    const phoneWaterMetrics = await viewportMetrics(phoneWater);
    assert.equal(phoneWaterMetrics.dpr, 2);
    assert.ok(Math.abs(phoneWaterMetrics.renderScale - 2) < 0.01,
        `the phone water still must be a full DPR 2 rest raster: ${JSON.stringify(phoneWaterMetrics)}`);
    // The clean rural reach has fewer high-contrast edges than the settlement
    // view, so its whole-frame local-contrast score is lower even when the
    // 1200x1116 backing and bank strokes are exact. The same-page low-vs-sharp
    // zoom set above carries the density claim; this floor only rejects a
    // stretched or downsampled phone crop.
    const phoneWaterProof = await captureWaterViews(phoneWater, "phone-dpr2-lowend-live", { full: true, minRiverSharpness: 2.0 });
    await phoneWaterContext.close();

    // Repeat the drawn-pixel and glyph checks on the phone profile too. The
    // desktop seed matrix above cannot stand in for a 4x-throttled DPR 2 bake.
    const phoneSeedProofs = [];
    for (const seed of waterSeeds) {
        const seedContext = await browser.newContext({
            viewport: PHONE, deviceScaleFactor: 2, isMobile: true, hasTouch: true,
            reducedMotion: "reduce",
        });
        const seedPage = await seedContext.newPage();
        seedPage.__base = base;
        seedPage.on("pageerror", error => pageErrors.push(`phone-seed-${seed}: ` + error.message));
        seedPage.on("console", message => {
            if (message.type() === "error") pageErrors.push(`phone-seed-${seed} console: ` + message.text());
        });
        const seedClient = await seedContext.newCDPSession(seedPage);
        if (CPU_THROTTLE > 0) await seedClient.send("Emulation.setCPUThrottlingRate", { rate: CPU_THROTTLE });
        const scene = await startRealm(seedPage, {
            seed, shape: "coastal", climate: "coastal", renderScale: 0.7,
            sliders: { "world-water": 64, "world-coastline": 84, "world-rivers": 92 },
        });
        const metrics = await viewportMetrics(seedPage);
        assert.equal(metrics.dpr, 2);
        assert.ok(Math.abs(metrics.renderScale - 2) < 0.01,
            `phone seed ${seed}: the paused still must be a full DPR 2 rest raster: ${JSON.stringify(metrics)}`);
        // Extra phone seeds still prove coast, river and drawn pixels. The
        // required close-reading still runs once on the main phone scene;
        // a seed whose close crop is almost all smooth water would fail the
        // unchanged sharpness floor without testing a rendering defect.
        const proof = await captureWaterViews(seedPage, `phone-water-seed-${seed}`, { full: true, minRiverSharpness: 2.0, close: false });
        phoneSeedProofs.push({ seed, scene, metrics, ...proof });
        await seedContext.close();
    }

    assert.deepEqual(pageErrors, [], "the proof must not raise page errors");
    report = {
        schemaVersion: 1,
        kind: "terrain-sharpness-proof",
        ok: true,
        generatedAt: new Date().toISOString(),
        host: base,
        commit,
        version: version?.version || null,
        expectedCommit: EXPECTED_COMMIT || null,
        commitSource: version?.commit ? "/version.json" : "git",
        seed: SEED,
        viewport: { desktop: DESKTOP, phone: PHONE },
        dpr: { desktop: 1, phone: 2 },
        cpuThrottle: CPU_THROTTLE,
        lowEndRenderScale: 0.7,
        desktop: { scene: desktopScene, metrics: desktopMetrics, captures: desktopCaptures, resize: desktopResize },
        phone: { scene: phoneScene, metrics: phoneMetrics, captures: phoneCaptures, resize: phoneResize },
        phoneSharp: { scene: sharpScene, metrics: sharpMetrics, captures: sharpCaptures, knowledge },
        coastal: {
            scene: coastScene, focus: coastal.coastFocus, visible: coastal.coastVisible,
            capture: coastal.coastCapture, closeCapture: coastal.coastCloseCapture,
            closeFocus: coastal.coastCloseFocus, repetition: coastal.coastRepetition,
            closeReefIceCapture: coastal.coastReefIceCloseCapture,
            closeReefIceFocus: coastal.coastReefIceCloseFocus,
            closeReefIceDetailPixels: coastal.coastReefIceDetailPixels,
            riverFocus: coastal.riverFocus, riverVisible: coastal.riverVisible,
            riverTerrainCapture: coastal.riverTerrainCapture,
            riverCapture: coastal.riverCapture, riverPixels: coastal.riverPixels,
            riverRepetition: coastal.riverRepetition,
        },
        waterSeeds: seedProofs.map(proof => ({
            seed: proof.seed, scene: proof.scene,
            coast: { focus: proof.coastFocus, visible: proof.coastVisible, capture: proof.coastCapture, closeCapture: proof.coastCloseCapture, closeFocus: proof.coastCloseFocus, closeReefIceCapture: proof.coastReefIceCloseCapture, closeReefIceFocus: proof.coastReefIceCloseFocus, closeReefIceDetailPixels: proof.coastReefIceDetailPixels, repetition: proof.coastRepetition },
            river: { focus: proof.riverFocus, visible: proof.riverVisible, capture: proof.riverCapture, pixels: proof.riverPixels, repetition: proof.riverRepetition },
        })),
        phoneWater: {
            scene: phoneWaterScene, metrics: phoneWaterMetrics,
            coast: { focus: phoneWaterProof.coastFocus, visible: phoneWaterProof.coastVisible, capture: phoneWaterProof.coastCapture, closeCapture: phoneWaterProof.coastCloseCapture, closeFocus: phoneWaterProof.coastCloseFocus, closeReefIceCapture: phoneWaterProof.coastReefIceCloseCapture, closeReefIceFocus: phoneWaterProof.coastReefIceCloseFocus, closeReefIceDetailPixels: phoneWaterProof.coastReefIceDetailPixels, repetition: phoneWaterProof.coastRepetition },
            river: { focus: phoneWaterProof.riverFocus, visible: phoneWaterProof.riverVisible, capture: phoneWaterProof.riverCapture, pixels: phoneWaterProof.riverPixels, repetition: phoneWaterProof.riverRepetition },
        },
        phoneSeeds: phoneSeedProofs.map(proof => ({
            seed: proof.seed, scene: proof.scene, metrics: proof.metrics,
            coast: { focus: proof.coastFocus, visible: proof.coastVisible, capture: proof.coastCapture, closeCapture: proof.coastCloseCapture, closeFocus: proof.coastCloseFocus, closeReefIceCapture: proof.coastReefIceCloseCapture, closeReefIceFocus: proof.coastReefIceCloseFocus, closeReefIceDetailPixels: proof.coastReefIceDetailPixels, repetition: proof.coastRepetition },
            river: { focus: proof.riverFocus, visible: proof.riverVisible, capture: proof.riverCapture, pixels: proof.riverPixels, repetition: proof.riverRepetition },
        })),
        pageErrors,
    };
    await writeFile(join(OUT, "proof.json"), JSON.stringify(report, null, 2) + "\n");
    console.log("TERRAIN_SHARPNESS_PROOF " + JSON.stringify({
        ok: true, host: base, commit, version: version?.version || null,
        desktopCanvas: desktopMetrics.canvas, phoneCanvas: phoneMetrics.canvas,
        phoneRenderScale: phoneMetrics.renderScale, sharpPhoneRenderScale: sharpMetrics.renderScale,
        desktopCaptures: desktopCaptures.length, phoneCaptures: phoneCaptures.length,
        coastEdges: coastal.coastVisible.edges, riverChannels: coastal.riverVisible.count,
        riverPixels: coastal.riverPixels,
        closeReefIce: { focus: coastal.coastReefIceCloseFocus, pixels: coastal.coastReefIceDetailPixels },
        extraSeeds: seedProofs.map(proof => ({ seed: proof.seed, riverPixels: proof.riverPixels, coastRepeat: proof.coastRepetition.real.latticePads, riverRepeat: proof.riverRepetition.real.latticePads })),
        phoneWater: { renderScale: phoneWaterMetrics.renderScale, pixels: phoneWaterProof.riverPixels },
        phoneSeeds: phoneSeedProofs.map(proof => ({ seed: proof.seed, riverPixels: proof.riverPixels, coastRepeat: proof.coastRepetition.real.latticePads, riverRepeat: proof.riverRepetition.real.latticePads })),
    }));
} finally {
    await browser.close().catch(() => {});
    if (server) await new Promise(close => server.close(close));
}
export { report };
