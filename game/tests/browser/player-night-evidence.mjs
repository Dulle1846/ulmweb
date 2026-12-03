// Reproducible 3.113.3 player-night evidence.
//
// Founds the documented realm seed through the visible start screen, focuses
// the keep, applies the shipped 23:00 state, waits for the real terrain settle
// probes and writes a map-only PNG. This is a review capture, not a simulation
// or rendering gate; it does not edit world state beyond the evidence camera,
// clock and pause, and it never saves the realm.
//
//   npm run test:player-night
//
// The output is docs/terrain-reference/player-evidence/player-night-3.113.3.png.
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdir, readFile } from "node:fs/promises";
import { extname, resolve, sep } from "node:path";
import { chromium } from "playwright";
import { browserLaunchOptions, checkBrowser, printBrowserHelp } from "./browser-preflight.mjs";

const ROOT = resolve(process.cwd());
const OUT = resolve(ROOT, "docs", "terrain-reference", "player-evidence", "player-night-3.113.3.png");
const SEED = 20261152;
const MIME = {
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
            const body = await readFile(file);
            response.writeHead(200, { "content-type": MIME[extname(file)] || "application/octet-stream", "cache-control": "no-store" });
            response.end(body);
        } catch {
            response.writeHead(404).end("Not found");
        }
    });
}

const probe = await checkBrowser();
if (!probe.ok) {
    printBrowserHelp(probe.error);
    process.exit(1);
}
await mkdir(resolve(OUT, ".."), { recursive: true });
const server = serveGame();
await new Promise(listen => server.listen(0, "127.0.0.1", listen));
const base = "http://127.0.0.1:" + server.address().port;
const browser = await chromium.launch(browserLaunchOptions());
const context = await browser.newContext({ viewport: { width: 1000, height: 700 }, deviceScaleFactor: 1, reducedMotion: "reduce" });
const page = await context.newPage();
const pageErrors = [];
page.on("pageerror", error => pageErrors.push(error.message));

try {
    await page.goto(base + "/?player-night-evidence=" + SEED, { waitUntil: "domcontentloaded", timeout: 60000 });
    await page.locator("#world-seed-input").fill(String(SEED));
    await page.locator("#player-name-input").fill("Night Evidence");
    await page.locator("#start-new-game-btn").click();
    await page.locator("#start-screen").waitFor({ state: "hidden", timeout: 120000 });
    await page.waitForFunction(async () => (await import("./js/core/state.js")).state.hasStarted, null, { timeout: 30000 });
    await page.waitForTimeout(2500);

    const scene = await page.evaluate(async () => {
        const { state } = await import("./js/core/state.js");
        const { CELL } = await import("./js/core/config.js");
        const keep = state.entities.find(entity => !entity.dead && entity.isBuilding?.() && Number(entity.type) === 0)
            || state.entities.find(entity => !entity.dead && entity.isBuilding?.());
        if (!keep) throw new Error("The founded realm has no building to focus.");
        // A 1.6x close realm view keeps the keep and its neighbouring
        // buildings readable in one 1000x700 frame.
        const zoom = 1.6;
        state.zoom = zoom;
        state.zoomTarget = zoom;
        state.zoomAnchor = null;
        state.camera.x = (Number(keep.x) + 0.5) * CELL * zoom - state.canvas.width / 2;
        state.camera.y = (Number(keep.y) + 0.5) * CELL * zoom - state.canvas.height / 2;
        state.terrainCacheRevision = (Number(state.terrainCacheRevision) || 0) + 1;
        state.weather = "clear";
        state.dayOfYear = 170;
        state.seasonIndex = 1;
        state.timeOfDay = 12;
        state.isPaused = true;
        return { seed: Number(state.worldSeed), keep: { x: Number(keep.x), y: Number(keep.y) }, zoom };
    });
    // Prime the staged tree/detail raster with a settled daytime frame, then
    // apply the night. A fixed wait alone can keep the low-detail underlay.
    await page.waitForTimeout(2500);
    await page.waitForFunction(async () => {
        const { isTerrainDetailSettled, isTerrainOverlaySettled } = await import("./js/presentation/rendering/terrain.js");
        return isTerrainDetailSettled() && isTerrainOverlaySettled();
    }, null, { timeout: 30000 });
    await page.evaluate(async () => {
        const { state } = await import("./js/core/state.js");
        state.timeOfDay = 23;
        state.terrainCacheRevision = (Number(state.terrainCacheRevision) || 0) + 1;
    });
    await page.waitForTimeout(1500);
    await page.waitForFunction(async () => {
        const { isTerrainDetailSettled, isTerrainOverlaySettled } = await import("./js/presentation/rendering/terrain.js");
        return isTerrainDetailSettled() && isTerrainOverlaySettled();
    }, null, { timeout: 30000 });
    // Review-only map crop: the world stage fills the 1000x700 viewport and
    // the HUD is hidden. The canvas is resized through the shipped resize path
    // so the frame is a full-resolution render, not a stretched thumbnail.
    await page.addStyleTag({ content: `
        body { overflow: hidden !important; }
        #canvas-wrapper { position: fixed !important; inset: 0 !important; width: 100vw !important; height: 100vh !important; z-index: 99999 !important; }
        .stage-topline, .zoom-panel, .minimap-frame, .stage-compass, .hint-box,
        .event-notification, .stage-grain, #placement-status, #performance-hud { display: none !important; }
    `});
    await page.evaluate(async () => {
        const { resize } = await import("./js/presentation/camera.js");
        resize();
    });
    await page.waitForTimeout(1200);
    await page.waitForFunction(async () => {
        const { isTerrainDetailSettled, isTerrainOverlaySettled } = await import("./js/presentation/rendering/terrain.js");
        return isTerrainDetailSettled() && isTerrainOverlaySettled();
    }, null, { timeout: 30000 });
    await page.waitForTimeout(250);
    await page.locator("#canvas-wrapper").screenshot({ path: OUT, type: "png", animations: "disabled" });
    const result = await page.evaluate(async () => {
        const { state } = await import("./js/core/state.js");
        return { hour: state.timeOfDay, zoom: state.zoom, dayOfYear: state.dayOfYear, seasonIndex: state.seasonIndex };
    });
    assert.equal(scene.seed, SEED, "the evidence capture must use the documented seed");
    assert.equal(result.hour, 23, "the evidence capture must be the 23:00 frame");
    assert.deepEqual(pageErrors, [], "the evidence capture must not raise page errors");
    console.log(JSON.stringify({ ok: true, output: "docs/terrain-reference/player-evidence/player-night-3.113.3.png", scene, result }, null, 2));
} finally {
    await browser.close().catch(() => {});
    await new Promise(resolveClose => server.close(resolveClose));
}
