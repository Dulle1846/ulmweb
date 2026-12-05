// WebGL ground player reference.
//
// This is the player-view counterpart of the Canvas2D optical proof. It starts
// a normal realm, keeps the shipped HUD, and captures the same open-ground
// building at 06:15, noon, 17:45, night, fog and winter noon twice: once with
// the production Canvas2D ground and once with the optional WebGL2 ground.
// Both passes share the scene, camera, weather and time, so the sheet and the
// numeric table compare the renderer, not a different view.
//
// Usage:
//   npm run test:webgl-ground
//   WEBGL_GROUND_OUT=/tmp/webgl-ground npm run test:webgl-ground
//
// Output: docs/terrain-reference/webgl-ground/webgl-ground-comparison.png
//         docs/terrain-reference/webgl-ground/webgl-ground-hero.png
//         docs/terrain-reference/webgl-ground/webgl-ground.json
//
// The individual full-size frames stay in $TMPDIR; the sheet, the player hero
// and the JSON are the reviewable evidence. The WebGL pass forces Chromium's
// SwiftShader so the reference also runs on a GPU-less CI runner. It is a
// software WebGL visual audit, not a hardware-GPU performance claim.

import http from "node:http";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { browserLaunchOptions, checkBrowser, printBrowserHelp } from "./browser-preflight.mjs";

const gameRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
process.chdir(gameRoot);

const outputDir = path.resolve(process.env.WEBGL_GROUND_OUT || path.join(gameRoot, "docs/terrain-reference/webgl-ground"));
const frameDir = path.resolve(process.env.WEBGL_GROUND_FRAMES || path.join(os.tmpdir(), "kac-webgl-ground-frames"));
const seed = 20261205;
const viewport = { width: 1280, height: 800 };
const zoom = 0.95;

const scenes = Object.freeze([
    { key: "dawn", label: "06:15", hour: 6.25, weather: "clear", day: 150, season: 1 },
    { key: "noon", label: "12:00", hour: 12, weather: "clear", day: 150, season: 1 },
    { key: "dusk", label: "17:45", hour: 17.75, weather: "clear", day: 150, season: 1 },
    { key: "night", label: "23:00", hour: 23, weather: "clear", day: 150, season: 1 },
    { key: "fog", label: "12:00 fog", hour: 12, weather: "fog", day: 150, season: 1 },
    { key: "winter", label: "winter 12:00", hour: 12, weather: "clear", day: 350, season: 3 },
]);

const mimeTypes = {
    ".js": "text/javascript",
    ".html": "text/html",
    ".css": "text/css",
    ".json": "application/json",
    ".png": "image/png",
    ".svg": "image/svg+xml",
    ".woff2": "font/woff2",
};

function createServer() {
    return http.createServer(async (request, response) => {
        const url = new URL(request.url || "/", "http://localhost");
        const file = path.join(gameRoot, decodeURIComponent(url.pathname === "/" ? "/index.html" : url.pathname));
        if (!file.startsWith(gameRoot)) {
            response.statusCode = 403;
            response.end("forbidden");
            return;
        }
        try {
            const data = await fs.readFile(file);
            response.setHeader("content-type", mimeTypes[path.extname(file)] || "application/octet-stream");
            response.end(data);
        } catch {
            response.statusCode = 404;
            response.end("missing");
        }
    });
}

// The WebGL audit needs SwiftShader when the host has no GPU. Do this before
// the launch options are read; the normal E2E suite keeps its own flags.
process.env.E2E_SOFTWARE_GL = "1";

const probe = await checkBrowser();
if (!probe.ok) {
    printBrowserHelp(probe.error);
    process.exit(1);
}

const { chromium } = await import("playwright");
const server = createServer();
await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
const target = "http://127.0.0.1:" + server.address().port + "/";
await fs.mkdir(outputDir, { recursive: true });
await fs.mkdir(frameDir, { recursive: true });

const browser = await chromium.launch(browserLaunchOptions());
const context = await browser.newContext({ viewport, deviceScaleFactor: 1 });
const page = await context.newPage();
const diagnostics = [];
page.on("console", message => {
    if (message.type() === "error" || message.type() === "warning") {
        diagnostics.push(message.type() + ": " + message.text());
    }
});
page.on("pageerror", error => diagnostics.push("pageerror: " + error.message));

const hash = buffer => {
    let value = 0x811c9dc5;
    for (const byte of buffer) {
        value ^= byte;
        value = Math.imul(value, 0x01000193) >>> 0;
    }
    return value.toString(16).padStart(8, "0");
};

// Decode a composed screenshot in the page and measure it. The pixels include
// the real ground, rooftops, canopy and the shared aerial overlay, so a mean
// comparison catches a ground shader that stopped matching the Canvas2D floor.
async function imageStats(buffer) {
    return page.evaluate(async base64 => {
        const image = new Image();
        image.src = "data:image/png;base64," + base64;
        await image.decode();
        const canvas = document.createElement("canvas");
        canvas.width = image.width;
        canvas.height = image.height;
        const ctx = canvas.getContext("2d", { willReadFrequently: true });
        ctx.drawImage(image, 0, 0);
        const { data } = ctx.getImageData(0, 0, canvas.width, canvas.height);
        let r = 0;
        let g = 0;
        let b = 0;
        let left = 0;
        let leftCount = 0;
        let right = 0;
        let rightCount = 0;
        let top = 0;
        let topCount = 0;
        const bandTop = Math.floor(canvas.height * 0.28);
        const bandBottom = Math.floor(canvas.height * 0.68);
        for (let y = 0; y < canvas.height; y++) {
            const row = y * canvas.width * 4;
            for (let x = 0; x < canvas.width; x++) {
                const index = row + x * 4;
                const luma = data[index] * 0.2126 + data[index + 1] * 0.7152 + data[index + 2] * 0.0722;
                r += data[index];
                g += data[index + 1];
                b += data[index + 2];
                if (y >= bandTop && y <= bandBottom) {
                    if (x < canvas.width * 0.42) {
                        left += luma;
                        leftCount += 1;
                    } else if (x > canvas.width * 0.58) {
                        right += luma;
                        rightCount += 1;
                    }
                }
                if (y < canvas.height * 0.18) {
                    top += luma;
                    topCount += 1;
                }
            }
        }
        const count = canvas.width * canvas.height;
        return {
            width: canvas.width,
            height: canvas.height,
            mean: (r + g + b) / (count * 3),
            r: r / count,
            g: g / count,
            b: b / count,
            left: leftCount ? left / leftCount : 0,
            right: rightCount ? right / rightCount : 0,
            sideDelta: (rightCount ? right / rightCount : 0) - (leftCount ? left / leftCount : 0),
            top: topCount ? top / topCount : 0,
        };
    }, buffer.toString("base64"));
}

async function scene() {
    return page.evaluate(async zoomValue => {
        document.getElementById("realm-event-dismiss")?.click();
        const { state } = await import("./js/core/state.js");
        const { getResourceNodeAt } = await import("./js/systems/resource-geography.js");
        const { clampCamera } = await import("./js/presentation/camera.js");
        state.isPaused = true;
        state.weather = "clear";
        state.dayOfYear = 150;
        state.seasonIndex = 1;
        state.timeOfDay = 12;
        state.zoom = zoomValue;
        state.zoomTarget = zoomValue;
        state.zoomAnchor = null;
        state.zoomLevel = 3;

        const buildings = state.entities?.filter(entity => typeof entity.isBuilding === "function"
            && entity.isBuilding() && !entity.dead && Number(entity.type) !== 0) || [];
        const openness = candidate => {
            let forest = 0;
            for (let dy = -2; dy <= 2; dy++) {
                for (let dx = -2; dx <= 2; dx++) {
                    if (getResourceNodeAt(Math.floor(candidate.x) + dx, Math.floor(candidate.y) + dy)?.forestCapacity) {
                        forest += 1;
                    }
                }
            }
            return forest;
        };
        const building = buildings.sort((a, b) => openness(a) - openness(b))[0];
        if (!building) throw new Error("The WebGL ground reference found no open authored building.");
        const width = Number(state.worldW) || 160;
        const height = Number(state.worldH) || 160;
        for (let dy = -10; dy <= 10; dy++) {
            for (let dx = -10; dx <= 10; dx++) {
                const x = Math.floor(building.x) + dx;
                const y = Math.floor(building.y) + dy;
                if (x >= 0 && y >= 0 && x < width && y < height) state.explored[x][y] = true;
            }
        }
        state.fogDirty = true;
        state.exploredRevision = (Number(state.exploredRevision) || 0) + 1;
        state.camera.x = (building.x + 0.5) * 48 * zoomValue - state.canvas.width / 2;
        state.camera.y = (building.y + 0.5) * 48 * zoomValue - state.canvas.height / 2;
        clampCamera();
        state.terrainCacheRevision = (Number(state.terrainCacheRevision) || 0) + 1;
        return {
            building: { x: Math.floor(building.x), y: Math.floor(building.y), id: building.id, type: building.type },
            seed: Number(state.worldSeed) || 0,
        };
    }, zoom);
}

async function setScene(shot) {
    const missesBefore = await page.evaluate(async () => {
        const { state } = await import("./js/core/state.js");
        return Number(state.terrainCacheMisses) || 0;
    });
    await page.evaluate(async ({ hour, weather, day, season, building }) => {
        const { state } = await import("./js/core/state.js");
        const { clampCamera } = await import("./js/presentation/camera.js");
        state.isPaused = true;
        state.timeOfDay = hour;
        state.weather = weather;
        state.dayOfYear = day;
        state.seasonIndex = season;
        state.camera.x = (building.x + 0.5) * 48 * state.zoom - state.canvas.width / 2;
        state.camera.y = (building.y + 0.5) * 48 * state.zoom - state.canvas.height / 2;
        clampCamera();
        state.terrainCacheRevision = (Number(state.terrainCacheRevision) || 0) + 1;
    }, shot);
    await page.waitForTimeout(900);
    // The Canvas2D detail raster is sliced. Let it finish for this camera and
    // sun; WebGL draws its ground every frame but shares the tree overlay.
    // A completed detail/decoration raster increments the shared cache-miss
    // counter. Wait for that completion instead of only "settled": a content
    // change (hour or day) rebuilds the decoration overlay, and a screenshot
    // taken mid-build would lose every tree. This is the same counter the
    // shipped HUD reads, not a new probe.
    await page.waitForFunction(async misses => {
        const { state } = await import("./js/core/state.js");
        return (Number(state.terrainCacheMisses) || 0) > misses;
    }, missesBefore, { timeout: 8000 }).catch(() => {});
    // The world loop is paused for a fixed hour, so drive the production
    // renderer directly. Each call advances the staged decoration build by one
    // slice; without this a paused page can capture before the tree layer has
    // caught up with the new hour.
    await page.evaluate(async () => {
        const { drawWorld } = await import("./js/presentation/rendering/renderer.js");
        for (let frame = 0; frame < 40; frame++) {
            drawWorld();
            await new Promise(resolve => requestAnimationFrame(resolve));
        }
    });
    await page.waitForTimeout(350);
}

async function capture(shot, renderer) {
    const buffer = await page.locator("#canvas-wrapper").screenshot({ type: "png", animations: "disabled" });
    const file = path.join(frameDir, renderer + "-" + shot.key + ".png");
    await fs.writeFile(file, buffer);
    const stats = await imageStats(buffer);
    const optical = await page.evaluate(async () => {
        const { opticalDiagnostics } = await import("./js/presentation/rendering/optical-atmosphere.js");
        return opticalDiagnostics();
    });
    const mode = await page.evaluate(async () => {
        const { state } = await import("./js/core/state.js");
        return state.terrainMode;
    });
    console.log("Captured " + renderer + " " + shot.key + " · mode " + mode
        + " · luma " + stats.mean.toFixed(2) + " · delta " + stats.sideDelta.toFixed(2));
    return { shot, renderer, mode, buffer, file, stats, optical, hash: hash(buffer) };
}

async function useWebGL() {
    return page.evaluate(async () => {
        const { state } = await import("./js/core/state.js");
        const { resetTerrainWebGL, terrainRendererInfo } = await import("./js/presentation/rendering/terrain-webgl.js");
        resetTerrainWebGL();
        const previous = document.getElementById("terrain-canvas");
        const canvas = previous.cloneNode(false);
        canvas.width = state.canvas.width;
        canvas.height = state.canvas.height;
        canvas.style.opacity = "";
        canvas.style.transform = "";
        previous.replaceWith(canvas);
        state.terrainCanvasEl = canvas;
        state.terrainRenderer = "webgl";
        state.terrainAutoMode = "webgl";
        state.terrainMode = "webgl";
        state.terrainFallback = false;
        state.terrainCacheRevision = (Number(state.terrainCacheRevision) || 0) + 1;
        const gl = canvas.getContext("webgl2");
        return {
            hasSurface: Boolean(gl),
            name: gl ? terrainRendererInfo(canvas).name : "",
            version: gl ? gl.getParameter(gl.VERSION) : "",
        };
    });
}

try {
    await page.goto(target, { waitUntil: "networkidle" });
    await page.locator("#world-seed-input").fill(String(seed));
    await page.locator("#player-name-input").fill("WebGL Ground Reference");
    await page.locator("#start-new-game-btn").click();
    await page.locator("#start-screen").waitFor({ state: "hidden", timeout: 30000 });
    await page.waitForTimeout(1400);
    // Keep the shipped HUD, but a transient realm issue dialog is not part of
    // the ground and would cover the same corner differently in each pass.
    await page.addStyleTag({
        content: "#realm-event-modal, #event-notification { display: none !important; }",
    });

    const found = await scene();
    console.log("Scene: " + JSON.stringify(found));
    await page.waitForFunction(async id => {
        const { buildingSpriteReady } = await import("./js/presentation/rendering/building-art.js");
        return buildingSpriteReady(id);
    }, found.building.id, { timeout: 12000 }).catch(() => {});
    await page.waitForTimeout(300);

    const canvasFrames = [];
    for (const shot of scenes) {
        await setScene({ ...shot, building: found.building });
        canvasFrames.push(await capture(shot, "canvas"));
    }

    console.log("Diagnostics so far: " + JSON.stringify(diagnostics));

    if (process.env.WEBGL_GROUND_DEBUG === "1") {
        await setScene({ ...scenes[1], building: found.building });
        const hide = await page.addStyleTag({ content: "#canvas { visibility: hidden !important; }" });
        await page.waitForTimeout(300);
        const canvasOnly = await page.locator("#canvas-wrapper").screenshot({ type: "png", animations: "disabled" });
        await fs.writeFile(path.join(frameDir, "debug-canvas-terrain.png"), canvasOnly);
        console.log("Canvas terrain-only stats: " + JSON.stringify(await imageStats(canvasOnly)));
        await hide.evaluate(element => element.remove());
        await page.waitForTimeout(200);
    }

    const surface = await useWebGL();
    if (!surface.hasSurface) throw new Error("The WebGL ground reference could not create a WebGL2 surface.");
    await page.waitForFunction(async () => {
        const { state } = await import("./js/core/state.js");
        return state.terrainMode === "webgl";
    }, null, { timeout: 12000 });
    // The decoration raster is staged after the camera settles; give the first
    // WebGL frames the same completed tree layer the Canvas pass already had.
    // A summer-noon warm-up also replaces the last Canvas frame's winter cover
    // before the measured dawn/noon frames, so a slow slice cannot make noon
    // look like a clearing while the ground is already summer.
    await page.waitForTimeout(2200);
    await setScene({ ...scenes[1], building: found.building });
    await page.waitForTimeout(3000);
    console.log("WebGL surface: " + JSON.stringify(surface));

    const webglFrames = [];
    for (const shot of scenes) {
        await setScene({ ...shot, building: found.building });
        webglFrames.push(await capture(shot, "webgl"));
    }
    console.log("Diagnostics after WebGL frames: " + JSON.stringify(diagnostics));

    if (process.env.WEBGL_GROUND_DEBUG === "1") {
        await setScene({ ...scenes[1], building: found.building });
        const hide = await page.addStyleTag({
            content: "#canvas { visibility: hidden !important; } #terrain-canvas { opacity: 1 !important; }",
        });
        await page.waitForTimeout(400);
        const glOnly = await page.locator("#canvas-wrapper").screenshot({ type: "png", animations: "disabled" });
        await fs.writeFile(path.join(frameDir, "debug-gl-only.png"), glOnly);
        console.log("GL-only stats: " + JSON.stringify(await imageStats(glOnly)));
        await hide.evaluate(element => element.remove());
        await page.waitForTimeout(300);
        const debug = await page.evaluate(async () => {
            const { state } = await import("./js/core/state.js");
            const { terrainSunState } = await import("./js/presentation/rendering/terrain-webgl.js");
            const { terrainShaderPaletteForPhase } = await import("./js/presentation/rendering/terrain-palette.js");
            const { seasonPhase } = await import("./js/world/season.js");
            const phase = seasonPhase(state.dayOfYear, state.seasonIndex);
            const gl = state.terrainCanvasEl.getContext("webgl2");
            return {
                opacity: state.terrainCanvasEl.style.opacity,
                transform: state.terrainCanvasEl.style.transform,
                mode: state.terrainMode,
                phase,
                sun: terrainSunState(phase),
                palette: terrainShaderPaletteForPhase("temperate", phase),
                canvas: { width: state.terrainCanvasEl.width, height: state.terrainCanvasEl.height },
                colorSpace: gl?.drawingBufferColorSpace,
            };
        });
        console.log("WebGL debug: " + JSON.stringify(debug, null, 2));
        await page.locator("#terrain-canvas").screenshot({
            path: path.join(frameDir, "debug-terrain-canvas.png"), type: "png", animations: "disabled",
        });
        await page.locator("#canvas").screenshot({
            path: path.join(frameDir, "debug-main-canvas.png"), type: "png", animations: "disabled",
        });
    }

    // Keep the player's real HUD for the hero frame. The map-only pairs are the
    // measured comparison; the hero proves the ground runs inside the game.
    await setScene({ ...scenes[1], building: found.building });
    await page.evaluate(() => document.getElementById("realm-event-dismiss")?.click());
    await page.waitForTimeout(700);
    const heroFile = path.join(outputDir, "webgl-ground-hero.png");
    await page.screenshot({ path: heroFile, type: "png", animations: "disabled" });

    const pairs = scenes.map((shot, index) => {
        const canvas = canvasFrames[index];
        const webgl = webglFrames[index];
        const lumaDelta = Math.abs(canvas.stats.mean - webgl.stats.mean);
        return {
            key: shot.key,
            label: shot.label,
            hour: shot.hour,
            weather: shot.weather,
            day: shot.day,
            season: shot.season,
            canvas: { mode: canvas.mode, hash: canvas.hash, buffer: canvas.buffer, stats: canvas.stats, optical: canvas.optical },
            webgl: { mode: webgl.mode, hash: webgl.hash, buffer: webgl.buffer, stats: webgl.stats, optical: webgl.optical },
            lumaDelta,
        };
    });

    for (const pair of pairs) {
        if (pair.canvas.mode !== "canvas" || pair.webgl.mode !== "webgl") {
            throw new Error("The comparison did not run on both renderers: " + pair.key);
        }
        assertClose(pair.lumaDelta, 20, "the WebGL ground must match the Canvas2D floor at " + pair.key);
        const sunDelta = Math.abs(Number(pair.canvas.optical.sun.elevation) - Number(pair.webgl.optical.sun.elevation));
        if (!(sunDelta < 1e-9)) throw new Error("The renderers disagree on the sun at " + pair.key);
        const shadowDelta = Math.abs(Number(pair.canvas.optical.shadow.alpha) - Number(pair.webgl.optical.shadow.alpha));
        if (!(shadowDelta < 1e-9)) throw new Error("The renderers disagree on the roof shadow at " + pair.key);
    }
    const dawn = pairs.find(pair => pair.key === "dawn");
    const dusk = pairs.find(pair => pair.key === "dusk");
    if (dawn.canvas.hash === dusk.canvas.hash || dawn.webgl.hash === dusk.webgl.hash) {
        throw new Error("Dawn and dusk must render distinct frames on both grounds.");
    }
    const noon = pairs.find(pair => pair.key === "noon");
    const night = pairs.find(pair => pair.key === "night");
    const fog = pairs.find(pair => pair.key === "fog");
    for (const pair of [noon, night, fog]) {
        if (pair.canvas.stats.mean < 1 || pair.webgl.stats.mean < 1) {
            throw new Error("A comparison frame collapsed to black at " + pair.key);
        }
    }
    if (!(night.webgl.stats.mean < noon.webgl.stats.mean - 15)) {
        throw new Error("The WebGL night frame is not measurably darker than noon: "
            + noon.webgl.stats.mean.toFixed(2) + " -> " + night.webgl.stats.mean.toFixed(2));
    }

    const fatal = diagnostics.filter(text => /pageerror|TypeError|ReferenceError|WebGL.*(error|fail)/i.test(text));
    if (fatal.length) throw new Error("The WebGL ground reference emitted fatal diagnostics:\n" + fatal.join("\n"));
    if (diagnostics.length) console.log("Diagnostics: " + JSON.stringify(diagnostics, null, 2));

    const tiles = pairs.map(pair => `
        <figure>
            <img src="data:image/png;base64,${pair.canvas.buffer.toString("base64")}" alt="">
            <figcaption><b>CANVAS2D · ${pair.label.toUpperCase()}</b><span>luma ${pair.canvas.stats.mean.toFixed(2)} · side ${pair.canvas.stats.sideDelta.toFixed(2)}</span></figcaption>
        </figure>
        <figure>
            <img src="data:image/png;base64,${pair.webgl.buffer.toString("base64")}" alt="">
            <figcaption><b>WEBGL2 · ${pair.label.toUpperCase()}</b><span>luma ${pair.webgl.stats.mean.toFixed(2)} · side ${pair.webgl.stats.sideDelta.toFixed(2)}</span></figcaption>
        </figure>`).join("");
    const table = pairs.map(pair => `<tr><td>${pair.label}</td><td>${pair.canvas.stats.mean.toFixed(2)}</td><td>${pair.webgl.stats.mean.toFixed(2)}</td><td>${pair.lumaDelta.toFixed(2)}</td><td>${pair.canvas.optical.sun.elevation.toFixed(3)}</td><td>${pair.canvas.optical.shadow.alpha.toFixed(3)}</td></tr>`).join("");

    const sheet = await context.newPage();
    await sheet.setViewportSize({ width: 1680, height: 1400 });
    await sheet.setContent(`<!doctype html><html><head><style>
        *{box-sizing:border-box}body{margin:0;padding:22px;background:#0d1411;color:#eee7d4;font:13px/1.4 system-ui,sans-serif}
        h1{font:700 27px/1.1 Georgia,serif;margin:0 0 3px}p{margin:0 0 12px;color:#b9c3b2;font-size:12px}
        .grid{display:grid;grid-template-columns:repeat(4,1fr);gap:10px}
        figure{margin:0;background:#17211b;border:1px solid #59624f;padding:5px}img{display:block;width:100%;height:auto}
        figcaption{padding:5px 2px 1px;font:10px/1.3 monospace;color:#d8cba9}figcaption b{display:block;color:#f1e4bf;font-size:10px}figcaption span{color:#91a18e}
        table{border-collapse:collapse;width:100%;margin-top:14px;font:11px monospace}td,th{border:1px solid #3c4a3f;padding:3px 6px;text-align:right}th{color:#d8cba9}td:first-child,th:first-child{text-align:left}
    </style></head><body>
        <h1>WebGL ground · player comparison</h1>
        <p>Real realm · seed ${found.seed} · building ${found.building.x},${found.building.y} · 0.95× · same camera, weather and hour · SwiftShader WebGL2 · ${surface.name}</p>
        <div class="grid">${tiles}</div>
        <table><tr><th>Frame</th><th>Canvas luma</th><th>WebGL luma</th><th>|Δ|</th><th>Sun elevation</th><th>Roof shadow α</th></tr>${table}</table>
    </body></html>`, { waitUntil: "load" });
    await sheet.waitForTimeout(150);
    const sheetFile = path.join(outputDir, "webgl-ground-comparison.png");
    await sheet.screenshot({ path: sheetFile, fullPage: true, animations: "disabled" });

    const metadata = {
        seed: found.seed,
        viewport,
        building: found.building,
        zoom,
        generatedAt: new Date().toISOString(),
        renderer: { canvas: "Canvas2D", webgl: "WebGL2", surface },
        pairs: pairs.map(pair => ({
            key: pair.key,
            label: pair.label,
            hour: pair.hour,
            weather: pair.weather,
            day: pair.day,
            season: pair.season,
            canvas: { hash: pair.canvas.hash, stats: pair.canvas.stats,
                sun: pair.canvas.optical.sun, shadow: pair.canvas.optical.shadow,
                light: pair.canvas.optical.light, hazeAlpha: pair.canvas.optical.hazeAlpha,
                fogBanks: pair.canvas.optical.fogBanks },
            webgl: { hash: pair.webgl.hash, stats: pair.webgl.stats,
                sun: pair.webgl.optical.sun, shadow: pair.webgl.optical.shadow,
                light: pair.webgl.optical.light, hazeAlpha: pair.webgl.optical.hazeAlpha,
                fogBanks: pair.webgl.optical.fogBanks },
            lumaDelta: pair.lumaDelta,
        })),
        note: "Both passes use the shipped player view at 0.95x and the same fixed realm. The WebGL pass forces the optional WebGL2 ground and SwiftShader; it is a visual correctness audit, not a hardware-GPU frame-time claim.",
    };
    await fs.writeFile(path.join(outputDir, "webgl-ground.json"), JSON.stringify(metadata, null, 2) + "\n");
    console.log("WebGL comparison sheet: " + path.relative(gameRoot, sheetFile));
    console.log("WebGL player hero: " + path.relative(gameRoot, heroFile));
} finally {
    await browser.close().catch(() => {});
    await new Promise(resolve => server.close(resolve));
}

function assertClose(value, limit, message) {
    if (!(value <= limit)) throw new Error(message + " (delta " + Number(value).toFixed(2) + " > " + limit + ")");
}
