// Regression proof for floor/entity lock while the view moves.
//
// 1. Wheel zoom-out and a real drag pan transform the sharp DOM terrain
//    layer; the main canvas centre must stay transparent so a stale
//    full-screen ground copy cannot cover it while buildings move.
// 2. When a resize/density change preserves the old raster in the fallback
//    layer, the fallback must follow the live camera while it stays below the
//    game canvas that draws live buildings.
import assert from "node:assert/strict";
import { createServer } from "node:http";

import { mkdir, readFile, writeFile } from "node:fs/promises";
import { extname, join, resolve, sep } from "node:path";
import { chromium } from "playwright";
import { browserLaunchOptions, checkBrowser, printBrowserHelp } from "./browser-preflight.mjs";

const ROOT = resolve(process.cwd());
const OUT = process.env.TERRAIN_FLOOR_LOCK_OUT ? resolve(process.env.TERRAIN_FLOOR_LOCK_OUT) : "";
const MIME = {
    ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8",
    ".css": "text/css; charset=utf-8", ".json": "application/json", ".png": "image/png",
    ".svg": "image/svg+xml", ".woff2": "font/woff2", ".mp3": "audio/mpeg", ".wav": "audio/wav",
};

const probe = await checkBrowser();
if (!probe.ok) {
    printBrowserHelp(probe.error);
    process.exit(1);
}
const server = createServer(async (request, response) => {
    try {
        const pathname = decodeURIComponent(new URL(request.url || "/", "http://localhost").pathname);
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
const base = "http://127.0.0.1:" + server.address().port;
const browser = await chromium.launch({
    ...browserLaunchOptions(),
    args: [...browserLaunchOptions().args,
        "--disable-accelerated-2d-canvas", "--disable-gpu-compositing"],
});
const context = await browser.newContext({ viewport: { width: 1000, height: 700 }, deviceScaleFactor: 1 });
const page = await context.newPage();
const pageErrors = [];
page.on("pageerror", error => pageErrors.push(error.message));

async function probeState() {
    return page.evaluate(async () => {
        const { state } = await import("./js/core/state.js");
        const surface = state.terrainCanvasEl;
        const canvas = state.canvas;
        let centre = null;
        let sample = [];
        try {
            const context = canvas.getContext("2d");
            centre = Array.from(context.getImageData(
                Math.floor(canvas.width / 2), Math.floor(canvas.height / 2), 1, 1).data);
            const row = Math.floor(canvas.height / 2);
            for (const fraction of [0.3, 0.4, 0.5, 0.6, 0.7]) {
                sample.push(...context.getImageData(Math.floor(canvas.width * fraction), row, 1, 1).data);
            }
        } catch { /* diagnostic */ }
        const fallback = state.terrainResizeFallback;
        return {
            zoom: state.zoom,
            zoomTarget: state.zoomTarget,
            renderScale: state.renderScale,
            camera: { x: state.camera.x, y: state.camera.y },
            centre,
            sample,
            surfaceZ: surface?.style.zIndex || "",
            surfaceTransform: surface?.style.transform || "",
            surfaceOpacity: surface?.style.opacity || "",
            surfaceVisible: surface ? surface.style.visibility !== "hidden" : false,
            fallback: Boolean(fallback?.isConnected),
            fallbackTransform: fallback?.style.transform || "",
            fallbackZ: fallback?.style.zIndex || "",
            cacheMisses: Number(state.terrainCacheMisses) || 0,
        };
    });
}

try {
    await page.goto(base + "/", { waitUntil: "networkidle" });
    await page.locator("#world-seed-input").fill("20261214");
    await page.locator("#player-name-input").fill("Floor Lock Proof");
    await page.locator("#start-new-game-btn").click();
    await page.locator("#start-screen").waitFor({ state: "hidden", timeout: 60000 });
    await page.waitForTimeout(500);
    await page.evaluate(async () => {
        const { state } = await import("./js/core/state.js");
        state.isPaused = true;
        state.weather = "clear";
        state.terrainRenderer = "canvas";
        state.terrainAutoMode = "canvas";
        state.terrainMode = "canvas";
        const width = Number(state.worldW) || 160;
        const height = Number(state.worldH) || 160;
        state.explored = Array.from({ length: width }, () => Array(height).fill(true));
        state.fogDirty = true;
        state.entities = [];
        state.terrainCacheRevision = (Number(state.terrainCacheRevision) || 0) + 1;
    });
    // Wait for the settled sharp layer to be visible at identity.
    for (let i = 0; i < 120; i++) {
        const p = await probeState();
        if (p.surfaceOpacity !== "0" && p.surfaceVisible
            && /scale\(1\)/.test(p.surfaceTransform) && p.cacheMisses > 0) break;
        await page.waitForTimeout(100);
    }
    const box = await page.locator("#canvas-wrapper").boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    const beforeZoom = await probeState();
    await page.mouse.wheel(0, 180);
    let duringZoom = null;
    for (let i = 0; i < 40; i++) {
        const p = await probeState();
        if (p.surfaceTransform && !/scale\(1\)/.test(p.surfaceTransform)
            && Math.abs(p.zoom - beforeZoom.zoom) > 0.001) {
            duringZoom = p;
            break;
        }
        await page.waitForTimeout(16);
    }
    assert.ok(duringZoom, "wheel zoom-out did not transform the terrain layer");
    assert.equal(duringZoom.surfaceVisible, true, "the sharp terrain layer was hidden during zoom-out");
    assert.notEqual(duringZoom.surfaceOpacity, "0", "the sharp terrain layer was transparent during zoom-out");
    assert.ok(Number.isFinite(duringZoom.centre?.[3]), "could not read the main canvas centre pixel");
    assert.ok(duringZoom.centre[3] <= 160,
        "the main canvas painted over the moving floor: centre alpha " + duringZoom.centre[3]);
    console.log("zoom-out: transform " + duringZoom.surfaceTransform
        + " · centre alpha " + duringZoom.centre[3] + " · zoom " + beforeZoom.zoom.toFixed(3)
        + " -> " + duringZoom.zoom.toFixed(3));

    // Reset to a settled layer before checking a real drag pan.
    await page.evaluate(async () => {
        const { state } = await import("./js/core/state.js");
        state.zoom = state.zoomTarget;
        state.zoomAnchor = null;
    });
    for (let i = 0; i < 120; i++) {
        const p = await probeState();
        if (p.surfaceOpacity !== "0" && p.surfaceVisible && /scale\(1\)/.test(p.surfaceTransform)) break;
        await page.waitForTimeout(100);
    }
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2 - 120, box.y + box.height / 2 + 30, { steps: 12 });
    await page.waitForTimeout(60);
    const duringPan = await probeState();
    await page.mouse.move(box.x + box.width / 2 - 180, box.y + box.height / 2 + 45, { steps: 6 });
    await page.waitForTimeout(60);
    const duringPanMoved = await probeState();
    await page.mouse.up();
    assert.match(duringPan.surfaceTransform, /translate\(/, "the terrain layer did not follow the drag pan");
    assert.notEqual(duringPanMoved.surfaceTransform, duringPan.surfaceTransform,
        "the terrain layer transform did not advance with the second drag step");
    assert.equal(duringPan.surfaceZ, "",
        "the sharp terrain layer was raised over the moving entities");
    assert.ok(Number.isFinite(duringPan.centre?.[3]), "could not read the main canvas centre pixel during pan");
    assert.ok(duringPan.centre[3] <= 160,
        "the main canvas painted an opaque floor over the moving terrain layer: centre alpha " + duringPan.centre[3]);
    assert.notEqual(duringPanMoved.sample.join(","), duringPan.sample.join(","),
        "the main canvas overlays stayed frozen while the camera moved");
    // The moving interior must stay transparent so the sharp DOM terrain layer
    // below it (and the buildings drawn on this canvas above it) move as one
    // locked view. Exposed strips are painted live and are never dark cut-outs.
    const panAlphas = [];
    for (let i = 3; i < duringPan.sample.length; i += 4) panAlphas.push(duringPan.sample[i]);
    assert.ok(panAlphas.length >= 5, "the pan probe did not sample the floor row");
    assert.ok(panAlphas.every(alpha => alpha <= 200),
        "the moving floor sampled an opaque block across the row: " + panAlphas.join(","));
    console.log("pan: transform " + duringPan.surfaceTransform
        + " -> " + duringPanMoved.surfaceTransform
        + " · centre alpha " + duringPan.centre[3] + " · live floor changed");
    for (let i = 0; i < 120; i++) {
        const p = await probeState();
        if (p.surfaceOpacity !== "0" && p.surfaceVisible && /scale\(1\)/.test(p.surfaceTransform)) break;
        await page.waitForTimeout(100);
    }
    const promoted = await page.evaluate(async () => {
        const { state } = await import("./js/core/state.js");
        const { setRestSharpRenderScale } = await import("./js/presentation/camera.js");
        setRestSharpRenderScale(2);
        state.mapPanning = true;
        return { scale: state.renderScale, cameraX: state.camera.x };
    });
    await page.waitForTimeout(60);
    const fallbackFirst = await probeState();
    assert.equal(fallbackFirst.fallback, true, "density change did not preserve the old ground in the fallback layer");
    const deltaBacking = 120;
    await page.evaluate(async ({ delta }) => {
        const { state } = await import("./js/core/state.js");
        state.camera.x += delta;
    }, { delta: deltaBacking });
    await page.waitForTimeout(60);
    const fallbackSecond = await probeState();
    assert.equal(fallbackSecond.fallback, true, "the preserved fallback disappeared before the rebuild finished");
    const parseTranslateX = value => {
        const match = /translate\(([-+0-9.eE]+)px/.exec(value || "");
        return match ? Number(match[1]) : NaN;
    };
    const firstX = parseTranslateX(fallbackFirst.fallbackTransform);
    const secondX = parseTranslateX(fallbackSecond.fallbackTransform);
    assert.ok(Number.isFinite(firstX) && Number.isFinite(secondX),
        "the preserved fallback has no live camera transform: " + fallbackSecond.fallbackTransform);
    const expected = -deltaBacking / promoted.scale;
    assert.ok(Math.abs((secondX - firstX) - expected) < 2,
        "the preserved fallback did not follow the camera: dx " + (secondX - firstX)
        + " expected " + expected);
    // Live buildings are drawn on the game canvas above the ground. The
    // preserved ground must stay below that canvas so the two layers stay
    // locked while the fallback follows the pan.
    assert.equal(fallbackFirst.fallbackZ, "", "the preserved fallback was raised over the game canvas");
    console.log("fallback: translateX " + firstX.toFixed(1) + " -> " + secondX.toFixed(1)
        + " · expected dx " + expected.toFixed(1));

    assert.equal(pageErrors.length, 0, "page errors: " + pageErrors.join(" | "));
    const report = {
        viewport: { width: 1000, height: 700 },
        generatedAt: new Date().toISOString(),
        zoomOut: {
            beforeZoom: beforeZoom.zoom,
            duringZoom: duringZoom.zoom,
            transform: duringZoom.surfaceTransform,
            centreAlpha: duringZoom.centre[3],
        },
        pan: {
            transform: duringPan.surfaceTransform,
            movedTransform: duringPanMoved.surfaceTransform,
            centreAlpha: duringPan.centre[3],
            surfaceZ: duringPan.surfaceZ,
            liveFloorChanged: duringPanMoved.sample.join(",") !== duringPan.sample.join(","),
        },
        fallback: {
            scale: promoted.scale,
            deltaBacking,
            translateBefore: firstX,
            translateAfter: secondX,
            expectedDelta: expected,
        },
        pageErrors,
    };
    if (OUT) {
        await mkdir(OUT, { recursive: true });
        await writeFile(join(OUT, "terrain-floor-lock.json"), JSON.stringify(report, null, 2) + "\n");
    }
    console.log("Terrain floor lock OK");
} finally {
    await browser.close().catch(() => {});
    await new Promise(resolve => server.close(resolve));
}
