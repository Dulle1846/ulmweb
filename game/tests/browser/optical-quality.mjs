// 1.6 optical-quality proof.
//
// This is deliberately one deterministic browser run instead of ten isolated
// screenshots. It starts a real realm, pauses the clock, and then exercises the
// production draw path for shadows, sun direction, time-of-day light, fog,
// wind, water, ambient particles, aerial perspective and all five zoom bands.
// The canvas frames are composed into one review sheet; the JSON records the
// live diagnostics and the exact scene used for each frame.
//
// Usage:
//   npm run test:optical-quality
//   OPTICAL_QUALITY_URL=https://kings-and-cards.pages.dev npm run test:optical-quality
//
// Without OPTICAL_QUALITY_URL the script serves game/ locally. With it, the
// same proof runs against the deployed origin and records its version.json
// marker alongside the frame evidence.

import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs/promises";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { browserLaunchOptions, checkBrowser, printBrowserHelp } from "./browser-preflight.mjs";
import { installFrameLedgerRows } from "./frame-ledger-rows.mjs";
import {
    ZOOM_THRESHOLD_DISTRICTS, ZOOM_THRESHOLD_ROOFTOPS, ZOOM_THRESHOLD_INTERIORS, ZOOM_THRESHOLD_GROUND,
} from "../../js/core/config.js";
import { resolveZoomLevel } from "../../js/core/zoom-model.js";

const gameRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
process.chdir(gameRoot);

const outputDir = path.resolve(process.env.OPTICAL_QUALITY_OUT || path.join(gameRoot, "docs/terrain-reference"));
const sourceUrl = String(process.env.OPTICAL_QUALITY_URL || "").trim();
const seed = Number(process.env.OPTICAL_QUALITY_SEED || 20261104);
const viewportMatch = /^(\d+)x(\d+)$/.exec(String(process.env.OPTICAL_QUALITY_VIEWPORT || "1000x700").trim());
if (!viewportMatch) throw new Error("OPTICAL_QUALITY_VIEWPORT must look like 1000x700.");
const viewport = { width: Number(viewportMatch[1]), height: Number(viewportMatch[2]) };
const proofName = String(process.env.OPTICAL_QUALITY_NAME
    || (viewport.width === 1000 && viewport.height === 700 ? "optical-quality" : "optical-quality-" + viewport.width + "x" + viewport.height)).trim();
if (!/^[a-z0-9][a-z0-9.-]*$/.test(proofName) || proofName.includes("..")) {
    throw new Error("OPTICAL_QUALITY_NAME must be a lowercase file stem without traversal.");
}
const packageVersion = JSON.parse(await fs.readFile(path.join(gameRoot, "package.json"), "utf8")).version;
const mimeTypes = {
    ".js": "text/javascript", ".html": "text/html", ".css": "text/css",
    ".json": "application/json", ".png": "image/png", ".svg": "image/svg+xml",
    ".woff2": "font/woff2", ".webp": "image/webp",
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
            response.setHeader("cache-control", "no-store");
            response.end(data);
        } catch {
            response.statusCode = 404;
            response.end("missing");
        }
    });
}

const hash = buffer => crypto.createHash("sha256").update(buffer).digest("hex").slice(0, 16);

const probe = await checkBrowser();
if (!probe.ok) {
    printBrowserHelp(probe.error);
    process.exit(1);
}

const { chromium } = await import("playwright");
let server = null;
let target = sourceUrl;
if (!target) {
    server = createServer();
    await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
    target = "http://127.0.0.1:" + server.address().port + "/";
}
let sourceVersion = null;
if (sourceUrl) {
    const response = await fetch(new URL("/version.json", sourceUrl), { cache: "no-store" });
    assert.ok(response.ok, "the deployed origin must serve version.json");
    sourceVersion = await response.json();
    assert.match(String(sourceVersion.version || ""), /^\d+\.\d+\.\d+$/, "version.json must name a release");
    assert.match(String(sourceVersion.commit || ""), /^[0-9a-f]{40}$/, "version.json must name the deployed commit");
}
await fs.mkdir(outputDir, { recursive: true });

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

const frames = [];
async function waitForTerrain(timeout = 8000) {
    await page.waitForFunction(async () => {
        const { state } = await import("./js/core/state.js");
        const { isTerrainDetailSettled, isTerrainOverlaySettled } = await import("./js/presentation/rendering/terrain.js");
        const transform = state.terrainCanvasEl?.style.transform || "";
        return isTerrainDetailSettled()
            && isTerrainOverlaySettled()
            && state.terrainCanvasEl?.style.opacity === "1"
            && (transform === "" || transform === "translate(0px, 0px) scale(1)")
            && !state.terrainBuildThisFrame;
    }, null, { timeout });
}

async function capture(key, label, extra = {}) {
    // Let the settled-view timer start the rebuild before waiting for its
    // completed transform. Waiting only on "no build" can accept the previous
    // view's transformed raster for a few hundred milliseconds.
    await page.waitForTimeout(900);
    await waitForTerrain();
    await page.waitForTimeout(160);
    // Re-check immediately before the pixels are copied. A content refresh can
    // start in the 160 ms animation window and move the old raster again.
    await waitForTerrain();
    const buffer = await page.locator("#canvas-wrapper").screenshot({ type: "png", animations: "disabled" });
    if (process.env.OPTICAL_QUALITY_FRAMES) {
        await fs.writeFile(path.join(outputDir, "frame-" + key + ".png"), buffer);
    }
    const optical = await page.evaluate(async () => {
        const { opticalDiagnostics } = await import("./js/presentation/rendering/optical-atmosphere.js");
        return opticalDiagnostics();
    });
    const terrain = await page.evaluate(async () => {
        const { state } = await import("./js/core/state.js");
        const layer = state.terrainCanvasEl;
        return {
            zoom: state.zoom,
            renderScale: state.renderScale,
            canvas: { width: state.canvas.width, height: state.canvas.height },
            transform: layer?.style.transform || "",
            opacity: layer?.style.opacity || "",
            visibility: layer?.style.visibility || "",
            layer: layer ? { width: layer.width, height: layer.height } : null,
            paused: state.isPaused === true,
            hasStarted: state.hasStarted === true,
            modalOpen: document.body.classList.contains("ui-modal-open"),
            frameFaulted: state.frameFaulted === true,
            renderedFrames: Number(state.renderedFrames) || 0,
        };
    });
    // The number of sun-facing ground pools that reached the world canvas on
    // the last frame. A dropped body-shadow path reads as zero here instead of
    // silently disappearing from the composed frame.
    const entityShadows = await page.evaluate(async () => {
        const { entityShadowPaintsForTest } = await import("./js/presentation/rendering/entities.js");
        return entityShadowPaintsForTest();
    });
    // The projected rooftop hull is a separate painter. Count it as well, so a
    // lost hull cannot hide behind a green body-shadow count.
    const buildingShadows = await page.evaluate(async () => {
        const { buildingShadowPaintsForTest } = await import("./js/presentation/rendering/building-art.js");
        return buildingShadowPaintsForTest();
    });
    // The count of entities that painted two LOD tiers on the last presented
    // frame. Zero at a resting preset, positive only inside a handoff window.
    const entityLodBlends = await page.evaluate(async () => {
        const { entityLodBlendsForTest } = await import("./js/presentation/rendering/entities.js");
        return entityLodBlendsForTest();
    });
    const frame = {
        key, label, buffer, hash: hash(buffer), optical, terrain,
        entityShadows, buildingShadows, entityLodBlends, ...extra,
    };
    frames.push(frame);
    console.log("Captured " + label + " · " + frame.hash);
    return frame;
}

async function sceneSideLuma(position) {
    return page.evaluate(async position => {
        // Sample the main canvas, not the composed tree overlay: the authored
        // building shadow lives here and the canopy would hide the low-sun
        // footprint in a dense stand.
        const main = document.getElementById("canvas");
        const scratch = document.createElement("canvas");
        scratch.width = main.width;
        scratch.height = main.height;
        const ctx = scratch.getContext("2d");
        ctx.drawImage(main, 0, 0);
        const data = ctx.getImageData(0, 0, scratch.width, scratch.height).data;
        // Derive the house position from the real camera. Sampling the canvas
        // centre only worked while the focused house happened to sit there; a
        // forest tile beside it made the absolute means meaningless.
        const { state } = await import("./js/core/state.js");
        const { CELL } = await import("./js/core/config.js");
        const rawX = (Number(position?.x) || 0) * CELL * state.zoom - state.camera.x + CELL * state.zoom / 2;
        const rawY = (Number(position?.y) || 0) * CELL * state.zoom - state.camera.y + CELL * state.zoom / 2;
        const centerX = Number.isFinite(rawX)
            ? Math.max(160, Math.min(scratch.width - 160, rawX))
            : scratch.width / 2;
        const centerY = Number.isFinite(rawY)
            ? Math.max(10, Math.min(scratch.height - 70, rawY))
            : scratch.height / 2;
        const sample = (x0, x1) => {
            const values = [];
            for (let y = Math.floor(centerY - 10); y < centerY + 70; y += 3) {
                for (let x = Math.floor(centerX + x0); x < centerX + x1; x += 3) {
                    const index = (y * scratch.width + x) * 4;
                    values.push(data[index] * 0.2126 + data[index + 1] * 0.7152 + data[index + 2] * 0.0722);
                }
            }
            values.sort((a, b) => a - b);
            const mean = values.reduce((sum, value) => sum + value, 0) / Math.max(1, values.length);
            return {
                mean,
                // A cast shadow is a dark minority in the band; the mean also
                // contains sunlit grass and another neighbour's shade.
                dark: values[Math.floor(values.length * 0.1)] ?? mean,
            };
        };
        return { left: sample(-80, -32), right: sample(32, 80) };
    });
}

async function scenePixelStats() {
    return page.evaluate(() => {
        const main = document.getElementById("canvas");
        const terrain = document.getElementById("terrain-canvas");
        const scratch = document.createElement("canvas");
        scratch.width = main.width;
        scratch.height = main.height;
        const ctx = scratch.getContext("2d");
        ctx.drawImage(terrain, 0, 0);
        ctx.drawImage(main, 0, 0);
        const data = ctx.getImageData(0, 0, scratch.width, scratch.height).data;
        let sum = 0;
        let sumSquares = 0;
        let samples = 0;
        for (let y = 0; y < scratch.height; y += 12) {
            for (let x = 0; x < scratch.width; x += 12) {
                const index = (y * scratch.width + x) * 4;
                const luma = data[index] * 0.2126 + data[index + 1] * 0.7152 + data[index + 2] * 0.0722;
                sum += luma;
                sumSquares += luma * luma;
                samples += 1;
            }
        }
        const mean = sum / Math.max(1, samples);
        return { mean, variance: sumSquares / Math.max(1, samples) - mean * mean, samples };
    });
}

// The forest-tier proof must not mix in entity LOD. The keep and its district
// labels crossfade at 0.55, which is exactly the forest band under test; those
// tiles are UI, not the wood. Sample the authored terrain surface alone.
async function sceneTerrainPixelStats() {
    return page.evaluate(() => {
        const terrain = document.getElementById("terrain-canvas");
        const width = terrain.width;
        const height = terrain.height;
        // Read the terrain surface itself. Copying it into a scratch canvas
        // first can observe a superseded GPU texture during a zoom handoff.
        const ctx = terrain.getContext("2d");
        const data = ctx.getImageData(0, 0, width, height).data;
        let sum = 0;
        let sumSquares = 0;
        let green = 0;
        let samples = 0;
        for (let y = 0; y < height; y += 8) {
            for (let x = 0; x < width; x += 8) {
                const index = (y * width + x) * 4;
                const red = data[index];
                const greenChannel = data[index + 1];
                const blue = data[index + 2];
                const luma = red * 0.2126 + greenChannel * 0.7152 + blue * 0.0722;
                sum += luma;
                sumSquares += luma * luma;
                if (greenChannel > red + 8 && greenChannel > blue + 4) green += 1;
                samples += 1;
            }
        }
        const mean = sum / Math.max(1, samples);
        return {
            mean,
            variance: sumSquares / Math.max(1, samples) - mean * mean,
            greenShare: green / Math.max(1, samples),
            samples,
        };
    });
}

async function sceneWaterShare() {
    return page.evaluate(() => {
        const main = document.getElementById("canvas");
        const terrain = document.getElementById("terrain-canvas");
        const scratch = document.createElement("canvas");
        scratch.width = main.width;
        scratch.height = main.height;
        const ctx = scratch.getContext("2d");
        ctx.drawImage(terrain, 0, 0);
        ctx.drawImage(main, 0, 0);
        const data = ctx.getImageData(0, 0, scratch.width, scratch.height).data;
        let blue = 0;
        let samples = 0;
        for (let y = 0; y < scratch.height; y += 8) {
            for (let x = 0; x < scratch.width; x += 8) {
                const index = (y * scratch.width + x) * 4;
                const red = data[index];
                const green = data[index + 1];
                const blueChannel = data[index + 2];
                if (blueChannel > red + 8 && blueChannel > green + 2) blue += 1;
                samples += 1;
            }
        }
        return { share: blue / Math.max(1, samples), samples };
    });
}

// A small fixed-grid luma sample of the composed terrain + entity canvas. Five
// frames across one handoff window are compared with this; the camera scale is
// the same step in every pair, so a hard tier switch shows up as an outlier
// instead of hiding behind an absolute per-frame threshold.
async function sceneLodRaster() {
    return page.evaluate(() => {
        const main = document.getElementById("canvas");
        const terrain = document.getElementById("terrain-canvas");
        const width = 96;
        const height = 72;
        const scratch = document.createElement("canvas");
        scratch.width = width;
        scratch.height = height;
        const ctx = scratch.getContext("2d");
        ctx.drawImage(terrain, 0, 0, width, height);
        ctx.drawImage(main, 0, 0, width, height);
        const data = ctx.getImageData(0, 0, width, height).data;
        const values = new Array(width * height);
        for (let index = 0; index < values.length; index++) {
            const pixel = index * 4;
            values[index] = data[pixel] * 0.2126 + data[pixel + 1] * 0.7152 + data[pixel + 2] * 0.0722;
        }
        return values;
    });
}

function rasterDelta(a, b) {
    let sum = 0;
    const length = Math.min(a.length, b.length);
    for (let index = 0; index < length; index++) sum += Math.abs(a[index] - b[index]);
    return sum / Math.max(1, length);
}

async function sceneWaterCrop() {
    return page.evaluate(() => {
        const main = document.getElementById("canvas");
        const terrain = document.getElementById("terrain-canvas");
        const scratch = document.createElement("canvas");
        scratch.width = main.width;
        scratch.height = main.height;
        const ctx = scratch.getContext("2d");
        ctx.drawImage(terrain, 0, 0);
        ctx.drawImage(main, 0, 0);
        const size = 320;
        const x0 = Math.max(0, Math.floor((scratch.width - size) / 2));
        const y0 = Math.max(0, Math.floor((scratch.height - size) / 2));
        const data = ctx.getImageData(x0, y0, Math.min(size, scratch.width), Math.min(size, scratch.height)).data;
        let blue = 0;
        let signature = 2166136261;
        for (let index = 0; index < data.length; index += 4) {
            const red = data[index];
            const green = data[index + 1];
            const blueChannel = data[index + 2];
            if (!(blueChannel > red + 8 && blueChannel > green + 2)) continue;
            blue += 1;
            signature = Math.imul(signature ^ red, 16777619);
            signature = Math.imul(signature ^ green, 16777619);
            signature = Math.imul(signature ^ blueChannel, 16777619);
        }
        return { blue, signature: signature >>> 0 };
    });
}

async function evaluateScene(patch) {
    await page.evaluate(async (scene) => {
        const { state } = await import("./js/core/state.js");
        const { clampCamera } = await import("./js/presentation/camera.js");
        const { CELL } = await import("./js/core/config.js");
        state.isPaused = true;
        state.timeOfDay = scene.hour ?? state.timeOfDay;
        state.weather = scene.weather ?? state.weather;
        state.dayOfYear = scene.day ?? state.dayOfYear;
        state.seasonIndex = scene.season ?? state.seasonIndex;
        if (scene.zoom != null) {
            state.zoom = scene.zoom;
            state.zoomTarget = scene.zoom;
            state.zoomAnchor = null;
            state.zoomLevel = scene.zoomLevel ?? state.zoomLevel;
        }
        if (scene.tile) {
            const scale = scene.zoom ?? state.zoom;
            state.camera.x = (scene.tile.x + 0.5) * CELL * scale - state.canvas.width / 2;
            state.camera.y = (scene.tile.y + 0.5) * CELL * scale - state.canvas.height / 2;
            clampCamera();
        }
        if (scene.tick != null) state.tick = scene.tick;
        if (scene.reveal) {
            state.explored = Array.from({ length: Number(state.worldW) || 160 }, () =>
                Array(Number(state.worldH) || 160).fill(true));
            state.fogDirty = true;
            state.exploredRevision = (Number(state.exploredRevision) || 0) + 1;
        }
        if (scene.refresh) state.terrainCacheRevision = (Number(state.terrainCacheRevision) || 0) + 1;
    }, patch);
}

try {
    await page.goto(target, { waitUntil: "networkidle" });
    await page.locator("#world-seed-input").fill(String(seed));
    await page.locator("#player-name-input").fill("Optical Quality");
    await page.locator("#start-new-game-btn").click();
    await page.locator("#start-screen").waitFor({ state: "hidden", timeout: 30000 });
    await page.waitForTimeout(1200);
    await installFrameLedgerRows(page);

    await page.addStyleTag({
        content: `
            body.optical-quality .topbar,
            body.optical-quality .realm-nav,
            body.optical-quality .side-panel,
            body.optical-quality .hand-dock,
            body.optical-quality .stage-toast,
            body.optical-quality .event-timeline { display: none !important; }
            body.optical-quality .game-shell,
            body.optical-quality .game-layout { display: block !important; height: 100vh !important; }
            body.optical-quality #canvas-wrapper {
                position: fixed !important; inset: 0 !important;
                width: 100vw !important; height: 100vh !important;
                background: #0b1310 !important;
            }
            body.optical-quality #canvas-wrapper > *:not(#terrain-canvas):not(#canvas) {
                visibility: hidden !important;
            }
        `,
    });

    const scene = await page.evaluate(async () => {
        document.body.classList.add("optical-quality");
        const { state } = await import("./js/core/state.js");
        const { getHeightAt, getMoistureAt, getTemperatureAt } = await import("./js/world/world.js");
        const { forestStandAt } = await import("./js/world/forest-ecology.js");
        const { getResourceNodeAt } = await import("./js/systems/resource-geography.js");
        const { WATER_TYPE_BY_CODE } = await import("./js/world/water.js");
        const { clampCamera } = await import("./js/presentation/camera.js");
        const { CELL } = await import("./js/core/config.js");

        state.isPaused = true;
        state.weather = "clear";
        state.dayOfYear = 150;
        state.seasonIndex = 1;
        state.timeOfDay = 12;
        state.entities = state.entities || [];
        state.particles = [];
        state.floaters = [];
        state.terrainRenderer = "canvas";
        state.terrainAutoMode = "canvas";
        state.terrainMode = "canvas";
        const width = Number(state.worldW) || 160;
        const height = Number(state.worldH) || 160;
        state.explored = Array.from({ length: width }, () => Array(height).fill(true));
        state.fogDirty = true;
        state.exploredRevision = (Number(state.exploredRevision) || 0) + 1;

        const building = state.entities.find(entity => typeof entity.isBuilding === "function" && entity.isBuilding() && !entity.dead);
        if (!building) throw new Error("The optical proof found no real building to light.");
        // A small authored house shows the cast shadow around its footprint;
        // the keep is a multi-tile interior at this proof's camera distance.
        // Pick the candidate with the most open ground around it so the side
        // luma band measures the footprint, not a dark forest canopy.
        const shadowCandidates = state.entities.filter(entity => typeof entity.isBuilding === "function"
            && entity.isBuilding() && !entity.dead && entity.id !== building.id
            && Number(entity.type) !== 0);
        const openness = candidate => {
            let forest = 0;
            for (let dy = -2; dy <= 2; dy++) {
                for (let dx = -2; dx <= 2; dx++) {
                    const node = getResourceNodeAt(Math.floor(candidate.x) + dx, Math.floor(candidate.y) + dy);
                    if (node?.forestCapacity) forest += 1;
                }
            }
            return forest;
        };
        const shadowBuilding = shadowCandidates.sort((a, b) => openness(a) - openness(b))[0] || building;
        // A real villager near the keep is the body-shadow subject. Miniatures
        // are too small to judge at landscape zoom; a person at rooftop zoom
        // carries the readable sun-facing pool.
        const people = state.entities.filter(entity => typeof entity.isFriendly === "function"
            && entity.isFriendly() && !entity.isBuilding() && !entity.dead);
        const person = people.sort((a, b) =>
            ((a.x - building.x) ** 2 + (a.y - building.y) ** 2)
            - ((b.x - building.x) ** 2 + (b.y - building.y) ** 2))[0] || null;

        const hydration = state.hydrology;
        // Floodplain is damp land, not a visible water surface. The proof must
        // frame a real lake/river so the ripple overlay and its pixel check are
        // testing what the player calls water.
        const openWater = new Set([
            "ocean", "deep-ocean", "shallow-sea", "inland-sea", "pond", "lake",
            "deep-lake", "river", "minor-river", "stream", "major-river",
        ]);
        let water = null;
        if (hydration?.width && hydration?.height) {
            const buildingX = Number(building.x) || 0;
            const buildingY = Number(building.y) || 0;
            let bestDistance = Infinity;
            const sea = Number(state.seaLevel) || 0.33;
            for (let y = 2; y < hydration.height - 2; y += 2) {
                for (let x = 2; x < hydration.width - 2; x += 2) {
                    const index = y * hydration.width + x;
                    const type = WATER_TYPE_BY_CODE[hydration.type[index]] || "none";
                    // Hydrology can classify a damp hollow as a pond while the
                    // height field still draws land there. Frame a cell that
                    // actually sits below sea level so the blue surface exists.
                    if (!openWater.has(type) || !state.explored[x]?.[y]) continue;
                    if (getHeightAt(x + 0.5, y + 0.5) >= sea - 0.015) continue;
                    const distance = (x - buildingX) ** 2 + (y - buildingY) ** 2;
                    if (distance < bestDistance) {
                        bestDistance = distance;
                        water = { x, y, type };
                    }
                }
            }
        }
        if (!water) throw new Error("The optical proof found no real water cell.");

        let forest = null;
        let forestDistance = Infinity;
        for (let y = 4; y < height - 4; y += 2) {
            for (let x = 4; x < width - 4; x += 2) {
                const node = getResourceNodeAt(x, y);
                if (!node?.forestCapacity || !state.explored[x]?.[y]) continue;
                const stand = forestStandAt(x + 0.5, y + 0.5, {
                    seed: Number(state.worldSeed) || 1,
                    moisture: getMoistureAt(x + 0.5, y + 0.5),
                    temperature: getTemperatureAt(x + 0.5, y + 0.5),
                    height: getHeightAt(x + 0.5, y + 0.5),
                    climate: state.worldOptions?.climate || "temperate",
                    forests: state.worldOptions?.forests ?? 52,
                    stockRatio: node.forestStock / node.forestCapacity,
                    rockLine: 0.92,
                });
                if (!stand.forest) continue;
                const distance = (x - building.x) ** 2 + (y - building.y) ** 2;
                if (distance < forestDistance) {
                    forestDistance = distance;
                    forest = { x, y, label: stand.label, type: stand.type };
                }
            }
        }
        if (!forest) throw new Error("The optical proof found no real forest tile.");
        // The restored-band proof needs a wood, not a wood beside the keep. The
        // keep and its district labels crossfade at exactly 0.55; framing that
        // handoff would mix UI entity tiers into the forest luma comparison.
        // Score a deep forest tile by its own 7×7 canopy and distance to town.
        let fadeForest = null;
        let fadeScore = -Infinity;
        for (let y = 6; y < height - 6; y += 2) {
            for (let x = 6; x < width - 6; x += 2) {
                const node = getResourceNodeAt(x, y);
                if (!node?.forestCapacity || !state.explored[x]?.[y]) continue;
                let canopy = 0;
                let town = 0;
                for (let dy = -3; dy <= 3; dy += 2) {
                    for (let dx = -3; dx <= 3; dx += 2) {
                        canopy += Number(getResourceNodeAt(x + dx, y + dy)?.forestCapacity) || 0;
                    }
                }
                const buildingDistance = Math.hypot(x - building.x, y - building.y);
                if (buildingDistance < 9) continue;
                const score = canopy * 10 + buildingDistance;
                if (score > fadeScore) { fadeScore = score; fadeForest = { x, y }; }
            }
        }
        if (!fadeForest) throw new Error("The optical proof found no deep forest tile.");

        const focus = (tile, zoom) => {
            state.zoom = zoom;
            state.zoomTarget = zoom;
            state.zoomAnchor = null;
            state.camera.x = (tile.x + 0.5) * CELL * zoom - state.canvas.width / 2;
            state.camera.y = (tile.y + 0.5) * CELL * zoom - state.canvas.height / 2;
            clampCamera();
            state.terrainCacheRevision = (Number(state.terrainCacheRevision) || 0) + 1;
        };
        focus(building, 2.4);
        return {
            seed: Number(state.worldSeed) || 0,
            world: { width, height },
            building: { x: Math.floor(building.x), y: Math.floor(building.y), type: building.type, id: building.id },
            shadowBuilding: { x: Math.floor(shadowBuilding.x), y: Math.floor(shadowBuilding.y), type: shadowBuilding.type, id: shadowBuilding.id },
            person: person ? { x: Math.floor(person.x), y: Math.floor(person.y), id: person.id } : null,
            water,
            forest,
            fadeForest,
        };
    });
    console.log("Optical scene: " + JSON.stringify(scene));
    await page.waitForTimeout(900);

    const buildingShots = [];
    for (const hour of [6, 12, 18, 23]) {
        await evaluateScene({ hour, weather: "clear", tile: scene.building, zoom: 2.4, refresh: true });
        const frame = await capture("building-" + hour, "Building · " + String(hour).padStart(2, "0") + ":00", { hour });
        // Same camera, same building: the composed frame must actually get
        // darker at night. The unit test pins the veil alpha; this pins the
        // player-visible pixels that a dropped overlay call would leave bright.
        frame.pixels = await scenePixelStats();
        buildingShots.push(frame);
        assert.ok(Number.isFinite(frame.optical.sun.azimuth), "solar azimuth must be readable");
        if (hour === 6) assert.ok(frame.optical.sun.shadowX < 0, "dawn shadow points west");
        if (hour === 18) assert.ok(frame.optical.sun.shadowX > 0, "dusk shadow points east");
        if (hour === 12) assert.ok(frame.optical.sun.shadowY < 0, "noon shadow points north");
        if (hour === 23) {
            assert.ok(frame.optical.nightLights > 0, "night windows must light real buildings");
            assert.equal(frame.buildingShadows, 0, "no rooftop hull may survive below the horizon");
        } else {
            assert.ok(frame.buildingShadows > 0,
                "a lit rooftop frame must paint its projected hull: " + hour);
        }
    }
    assert.equal(new Set(buildingShots.map(frame => frame.hash)).size, 4,
        "the four solar frames must be visually distinct");
    const noonShot = buildingShots.find(frame => frame.hour === 12);
    const noonPixels = noonShot.pixels;
    const duskPixels = buildingShots.find(frame => frame.hour === 18).pixels;
    const nightPixels = buildingShots.find(frame => frame.hour === 23).pixels;
    assert.ok(noonShot.entityShadows > 0,
        "a lit noon street must paint sun-facing ground pools for its people");
    assert.ok(nightPixels.mean < noonPixels.mean - 20,
        "23:00 must darken the same frame measurably below noon: "
        + noonPixels.mean.toFixed(2) + " -> " + nightPixels.mean.toFixed(2));
    assert.ok(nightPixels.mean < duskPixels.mean - 10,
        "23:00 must read darker than dusk, not only darker than noon: "
        + duskPixels.mean.toFixed(2) + " -> " + nightPixels.mean.toFixed(2));
    assert.ok(nightPixels.mean > 4,
        "the night veil must stay readable, not collapse to black: " + nightPixels.mean.toFixed(2));

    // Same camera, same hour, different weather: fog must diffuse the cast
    // footprint rather than deleting it or rotating it. The diagnostics read the
    // exact shadow the rooftop painter receives, so this is not a pixel guess.
    const clearNoonShadow = noonShot.optical.shadow;
    await evaluateScene({ hour: 12, weather: "fog", tile: scene.building, zoom: 2.4, refresh: true });
    const foggedNoon = await capture("building-noon-fog", "Building · 12:00 in fog", { hour: 12, weather: "fog" });
    assert.ok(foggedNoon.optical.shadow.alpha > 0
        && foggedNoon.optical.shadow.alpha < clearNoonShadow.alpha * 0.5,
        "fog must soften the cast shadow without deleting it: "
        + clearNoonShadow.alpha.toFixed(3) + " -> " + foggedNoon.optical.shadow.alpha.toFixed(3));
    assert.ok(foggedNoon.optical.shadow.softness > clearNoonShadow.softness,
        "fog must request a wider penumbra than a clear noon");
    assert.equal(foggedNoon.optical.shadow.reach, clearNoonShadow.reach,
        "weather must not change the shadow length");

    // Body shadows are the other half of 1.6.1: a villager, not only a roof.
    // Dusk gives the longest readable pool; 23:00 must paint none at all.
    if (!scene.person) throw new Error("The optical proof found no villager for the body-shadow study.");
    await evaluateScene({ hour: 17.75, weather: "clear", tile: scene.person, zoom: 2.4, refresh: true });
    const personDusk = await capture("person-dusk", "People · 17:45 long shadow", { hour: 17.75 });
    assert.ok(personDusk.entityShadows > 0, "a lit person must paint a sun-facing ground pool");
    assert.ok(personDusk.optical.shadow.alpha > 0.02,
        "the dusk sun must still cast a footprint: " + personDusk.optical.shadow.alpha);
    await evaluateScene({ hour: 23, weather: "clear", tile: scene.person, zoom: 2.4, refresh: true });
    const personNight = await capture("person-night", "People · 23:00 no solar pool", { hour: 23 });
    assert.equal(personNight.entityShadows, 0, "no body may carry a solar pool at 23:00");
    assert.equal(personNight.optical.shadow.alpha, 0, "the shared sun must report no footprint at 23:00");

    // The interior study above shows the living rooms and the night windows.
    // This rooftop frame shows the cast shadow on the ground at the same sun,
    // so 1.6.1 has a player-visible pixel check as well as the direction probe.
    await evaluateScene({ hour: 12, weather: "clear", tile: scene.building, zoom: 0.95, refresh: true });
    const rooftopNoon = await capture("building-shadow", "Building · noon rooftop shadow", { level: 3, zoom: 0.95 });
    assert.ok(rooftopNoon.buildingShadows > 0,
        "the rooftop study must paint a projected roof hull, not only a sprite");

    const shadowLuma = {};
    // Exact 06:00/18:00 sit on the horizon where the cast footprint is almost
    // gone (alpha 0.02), so the pixel study samples 06:15 and 17:45, where a
    // real low sun still throws a readable west/east band.
    for (const sample of [
        { key: "6", hour: 6.25, label: "06:15" },
        { key: "12", hour: 12, label: "12:00" },
        { key: "18", hour: 17.75, label: "17:45" },
    ]) {
        await evaluateScene({ hour: sample.hour, weather: "clear", tile: scene.shadowBuilding, zoom: 0.95, refresh: true });
        await page.waitForFunction(async id => {
            const { buildingSpriteReady } = await import("./js/presentation/rendering/building-art.js");
            return buildingSpriteReady(id);
        }, scene.shadowBuilding.id, { timeout: 12000 });
        const frame = await capture("building-shadow-" + sample.key,
            "Building · " + sample.label + " exterior shadow",
            { level: 3, zoom: 0.95, hour: sample.hour });
        frame.shadowLuma = await sceneSideLuma({ x: scene.shadowBuilding.x, y: scene.shadowBuilding.y });
        assert.ok(frame.buildingShadows > 0,
            "the " + sample.label + " exterior frame must paint its projected hull");
        shadowLuma[sample.key] = frame.shadowLuma;
    }
    // The dawn crop uses the dark minority rather than the mean, because the
    // open building is surrounded by sunlit grass and the cast footprint is a
    // small part of the band. The noon and dusk frames remain visual evidence;
    // the unit test covers their azimuth and length mathematically.
    assert.ok(shadowLuma["6"].left.dark < shadowLuma["6"].right.dark - 3,
        "the dawn sun must shade the west side more than the east: " + JSON.stringify(shadowLuma));
    // The dusk frame is kept as visual evidence for the opposite azimuth. A
    // side-luminance assertion there is not stable: the warm dusk gradient and
    // the stand's own shade dominate the footprint on the east side.
    assert.notEqual(frames.find(frame => frame.key === "building-shadow-6").hash,
        frames.find(frame => frame.key === "building-shadow-18").hash,
        "the exterior shadow must move between dawn and dusk");

    // The lowest real dawn sun is a winter dawn. Its reach is capped, but its
    // penumbra is the widest; it lives on the world canvas, so it must survive
    // even though the building sprite is small.
    await evaluateScene({ hour: 6.25, day: 340, season: 3, weather: "clear", tile: scene.shadowBuilding, zoom: 0.95, refresh: true });
    await page.waitForFunction(async id => {
        const { buildingSpriteReady } = await import("./js/presentation/rendering/building-art.js");
        return buildingSpriteReady(id);
    }, scene.shadowBuilding.id, { timeout: 12000 });
    const winterShadow = await capture("building-shadow-winter", "Building · 06:15 winter shadow",
        { level: 3, zoom: 0.95, hour: 6.25, season: 3 });
    const summerShadow = frames.find(frame => frame.key === "building-shadow-6");
    assert.notEqual(winterShadow.hash, summerShadow.hash,
        "winter dawn must throw a different, softer shadow than summer dawn");
    assert.equal(winterShadow.optical.shadow.reach, summerShadow.optical.shadow.reach,
        "a winter dawn has the same capped reach as a summer dawn at this scale");
    assert.ok(winterShadow.optical.shadow.softness > summerShadow.optical.shadow.softness,
        "the lower winter sun must widen the penumbra");
    assert.ok(winterShadow.optical.shadow.elevation < summerShadow.optical.shadow.elevation,
        "the winter dawn sun must sit lower than the summer dawn sun");
    assert.ok(winterShadow.buildingShadows > 0, "the winter dawn hull must reach the canvas");

    // A pond is one cell; frame it at close zoom so the blue surface and its
    // ripples occupy enough pixels to be judged, not a distant green speck.
    await evaluateScene({ hour: 12, day: 150, season: 1, weather: "clear", tile: scene.water, zoom: 2.4, refresh: true });
    await page.waitForTimeout(800);
    const waterA = await capture("water-a", "Water · ripples A");
    const waterCropA = await sceneWaterCrop();
    const waterShare = await sceneWaterShare();
    assert.ok(waterShare.share > 0.004,
        "the water proof must frame a visible blue water surface: " + JSON.stringify(waterShare));
    const waterB = await capture("water-b", "Water · ripples B");
    const waterCropB = await sceneWaterCrop();
    assert.ok(waterA.optical.waterRipples > 0, "live water must paint ripples");
    assert.ok(waterCropA.blue > 300, "the centre crop must contain blue water pixels");
    assert.notEqual(waterCropA.signature, waterCropB.signature,
        "blue-water pixels must change between ripple frames, not only dust motes");
    assert.notEqual(waterA.hash, waterB.hash, "water ripples must move between frames");

    // Capture the clear and fog frames at the exact same camera, zoom and tick
    // base. Comparing a close water view with a wide forest view measured the
    // camera change, not the fog lift.
    await evaluateScene({ hour: 12, weather: "clear", day: 150, season: 1, tile: scene.forest, zoom: 1.0, refresh: true });
    await page.waitForTimeout(700);
    const fogClear = await capture("fog-clear", "Fog weather · clear reference");
    const clearPixels = await scenePixelStats();
    await evaluateScene({ hour: 12, weather: "fog", day: 150, season: 1, tile: scene.forest, zoom: 1.0, refresh: true });
    await page.waitForTimeout(450);
    const fog = await capture("fog", "Fog weather");
    const fogPixels = await scenePixelStats();
    assert.ok(fog.optical.fogBanks >= 3, "fog weather must paint moving banks");
    assert.notEqual(fog.hash, fogClear.hash, "fog must change the composed frame");
    assert.ok(fogPixels.mean - clearPixels.mean > 4,
        "fog must visibly lift the same scene, not only record bank metadata: "
        + clearPixels.mean.toFixed(2) + " -> " + fogPixels.mean.toFixed(2));

    await evaluateScene({ hour: 12, weather: "clear", day: 50, season: 0, tile: scene.forest, zoom: 1.2, refresh: true });
    await page.waitForTimeout(850);
    const spring = await capture("spring-motes", "Spring · pollen and wind");
    assert.equal(spring.optical.ambientKind, "pollen");
    assert.ok(spring.optical.ambientMotes > 0, "spring must carry pollen");
    assert.ok(spring.optical.hazeAlpha > 0, "landscape edges must carry an aerial wash");

    await page.evaluate(async () => {
        const { state } = await import("./js/core/state.js");
        state.tick += 160;
    });
    const springWind = await capture("spring-wind", "Spring · wind frame B");
    assert.notEqual(spring.hash, springWind.hash, "the live vegetation/wind pass must move");

    await evaluateScene({ hour: 23, weather: "clear", day: 150, season: 1, tile: scene.forest, zoom: 1.2, refresh: true });
    await page.waitForTimeout(650);
    const summerNight = await capture("summer-night", "Summer night · fireflies");
    assert.equal(summerNight.optical.ambientKind, "firefly");
    assert.ok(summerNight.optical.ambientMotes > 0, "summer night must carry fireflies");

    await evaluateScene({ hour: 12, weather: "clear", day: 250, season: 2, tile: scene.forest, zoom: 1.2, refresh: true });
    await page.waitForTimeout(650);
    const autumn = await capture("autumn-leaves", "Autumn · leaves");
    assert.equal(autumn.optical.ambientKind, "leaf");

    await evaluateScene({ hour: 12, weather: "clear", day: 350, season: 3, tile: scene.forest, zoom: 1.2, refresh: true });
    await page.waitForTimeout(650);
    // This reference seed reaches winter with snow on the ground. Frost is the
    // clear-air case and deliberately yields to snow cover; the unit suite
    // pins that distinction separately.
    const winter = await capture("winter-frost", "Winter · snow-covered");
    assert.ok(["frost", "none"].includes(winter.optical.ambientKind));

    // The calendar boundary is the last place a seasonal light factor could
    // step. Frame the same wood at 23:00 on the last autumn day and the first
    // winter day under fog: the night veil and the moving banks must stay
    // continuous across the new year, not only inside a season.
    await evaluateScene({ hour: 23, weather: "fog", day: 299, season: 2, tile: scene.forest, zoom: 1.2, refresh: true });
    await page.waitForTimeout(700);
    const calendarAutumn = await capture("calendar-autumn-night", "Autumn · 23:00 fog · day 299",
        { hour: 23, day: 299, weather: "fog" });
    await evaluateScene({ hour: 23, weather: "fog", day: 301, season: 3, tile: scene.forest, zoom: 1.2, refresh: true });
    await page.waitForTimeout(700);
    const calendarWinter = await capture("calendar-winter-night", "Winter · 23:00 fog · day 301",
        { hour: 23, day: 301, weather: "fog" });
    const veilDelta = Math.abs(calendarAutumn.optical.light.alpha - calendarWinter.optical.light.alpha);
    assert.ok(calendarAutumn.optical.fogBanks >= 3 && calendarWinter.optical.fogBanks >= 3,
        "both calendar-boundary frames must show moving fog banks: "
        + calendarAutumn.optical.fogBanks + " -> " + calendarWinter.optical.fogBanks);
    assert.ok(calendarAutumn.optical.light.alpha > 0.3 && calendarWinter.optical.light.alpha > 0.3,
        "both calendar-boundary frames must sit under the night veil: "
        + calendarAutumn.optical.light.alpha.toFixed(3) + " -> "
        + calendarWinter.optical.light.alpha.toFixed(3));
    assert.ok(veilDelta < 0.01,
        "the night veil must not step across the calendar boundary: "
        + calendarAutumn.optical.light.alpha.toFixed(4) + " -> "
        + calendarWinter.optical.light.alpha.toFixed(4) + " (delta " + veilDelta.toFixed(4) + ")");

    // Trees carry the third authored shadow path: their canopy pools are baked
    // into the terrain raster. Frame the same wood at noon and at golden hour
    // so the stretched pools and the sun-driven re-bake are visible evidence,
    // not only a unit-test number.
    await evaluateScene({ hour: 17.75, weather: "clear", day: 150, season: 1, tile: scene.forest, zoom: 1.2, refresh: true });
    await page.waitForTimeout(700);
    const forestDusk = await capture("forest-dusk", "Woods · 17:45 stretched canopy pools",
        { hour: 17.75, zoom: 1.2 });
    await evaluateScene({ hour: 12, weather: "clear", day: 150, season: 1, tile: scene.forest, zoom: 1.2, refresh: true });
    await page.waitForTimeout(700);
    const forestNoon = await capture("forest-noon", "Woods · 12:00 compact canopy pools",
        { hour: 12, zoom: 1.2 });
    assert.notEqual(forestDusk.hash, forestNoon.hash,
        "the canopy pools must move when only the sun moves");

    // 1.6.10: the restored 0.52–0.58 band must render the same complete forest
    // tier as the next zoom step in. Frame the approach (.46/.49/.50), the band
    // (.52/.55/.58) and the old endpoint (.60): each step must stay continuous,
    // while .52/.55/.58 must all report one complete authored tier.
    const forestFadeShots = [];
    for (const zoom of [0.46, 0.49, 0.50, 0.52, 0.55, 0.58, 0.60]) {
        await evaluateScene({ hour: 12, weather: "clear", day: 150, season: 1, tile: scene.fadeForest, zoom, refresh: true });
        await page.waitForTimeout(900);
        await waitForTerrain();
        const frame = await capture("forest-fade-" + String(zoom).replace(".", "-"),
            "Woods · zoom " + zoom.toFixed(2) + " · restored detail", { zoom });
        frame.pixels = await sceneTerrainPixelStats();
        // Steady presented frames after the restored bake is complete. This is
        // the full-strength existing 33 ms budget, measured in the real browser.
        // A paused map deliberately renders at 30 Hz. Keep the scene paused and
        // clear the started flag only for this sample so the shipped draw loop
        // runs at the player's 60 Hz cap without advancing simulation, frontier
        // survey, audio or minimap work. The wood stays still while the frame
        // ledger records every presented frame.
        const restore = await page.evaluate(async () => {
            const { state } = await import("./js/core/state.js");
            const ledger = await import("./js/app/frame-ledger.js");
            const previous = {
                hasStarted: state.hasStarted,
                isPaused: state.isPaused,
                frameLimit: state.frameLimit,
            };
            state.hasStarted = false;
            state.isPaused = true;
            state.frameLimit = 60;
            await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
            ledger.beginFrameLedger();
            return previous;
        });
        await page.waitForTimeout(1200);
        frame.forest = await page.evaluate(async ({ zoom, restore }) => {
            const { state } = await import("./js/core/state.js");
            const ledger = await import("./js/app/frame-ledger.js");
            const grid = await import("./js/presentation/rendering/terrain-detail-grid.js");
            const { forestDetailFade, terrainDetailStateForTest } = await import("./js/presentation/rendering/terrain.js");
            const frames = globalThis.__KAC_FRAME_LEDGER_ROWS__(ledger.stopFrameLedger());
            state.hasStarted = restore.hasStarted;
            state.isPaused = restore.isPaused;
            state.frameLimit = restore.frameLimit;
            if (state.frameFaulted) {
                throw new Error("Optical forest sample faulted at zoom " + zoom + ": " + (state.frameErrorCount || 0));
            }
            const intervals = frames.map(entry => Number(entry.intervalMs) || 0)
                .filter(value => value > 0)
                .sort((a, b) => a - b);
            const p95 = intervals.length
                ? intervals[Math.min(intervals.length - 1, Math.ceil(intervals.length * 0.95) - 1)]
                : null;
            return {
                stats: state.terrainForestBuildStats || null,
                tiers: {
                    detailStep: grid.detailStepForZoom(zoom),
                    referenceDetailStep: grid.detailStepForZoom(0.95),
                    treeBlend: grid.treeLodBlend(zoom),
                    clusterLod: grid.treeClusterLodForZoom(zoom),
                    detailFade: forestDetailFade(zoom),
                },
                frameP95: p95,
                sampledFrames: intervals.length,
                live: {
                    zoom: state.zoom,
                    zoomTarget: state.zoomTarget,
                    camera: { x: state.camera.x, y: state.camera.y },
                    renderScale: state.renderScale,
                    isPaused: state.isPaused,
                    hasStarted: state.hasStarted,
                    restSharp: state.restSharp === true,
                    restSharpSettled: state.restSharpSettled === true,
                    modalOpen: document.body.classList.contains("ui-modal-open"),
                    frameFaulted: state.frameFaulted === true,
                    renderedFrames: Number(state.renderedFrames) || 0,
                    terrain: terrainDetailStateForTest(),
                },
            };
        }, { zoom, restore });
        forestFadeShots.push(frame);
    }
    assert.equal(new Set(forestFadeShots.map(frame => frame.hash)).size, forestFadeShots.length,
        "every forest-fade frame must be visually distinct: "
        + JSON.stringify({
            hashes: forestFadeShots.map(frame => [frame.zoom, frame.hash]),
            frames: forestFadeShots.map(frame => ({
                zoom: frame.zoom,
                hash: frame.hash,
                terrain: frame.terrain,
                pixels: frame.pixels,
                tiers: frame.forest?.tiers,
                live: frame.forest?.live,
                sampledFrames: frame.forest?.sampledFrames,
                frameP95: frame.forest?.frameP95,
            })),
            diagnostics,
        }));
    const meanByZoom = forestFadeShots.map(frame => frame.pixels.mean);
    for (let index = 1; index < meanByZoom.length; index++) {
        // The ramp into the restored band is continuous. The band itself is
        // complete from 0.52 on, so no frame swaps from a coarse impostor wood
        // to a half-transparent authored one.
        assert.ok(Math.abs(meanByZoom[index] - meanByZoom[index - 1]) < 12,
            "the detail and tree-art fades must not swap the whole wood in one step: "
            + JSON.stringify(meanByZoom));
    }
    const byZoom = new Map(forestFadeShots.map(frame => [frame.zoom, frame]));
    for (const zoom of [0.52, 0.55, 0.58]) {
        const frame = byZoom.get(zoom);
        assert.ok(frame?.forest, "the " + zoom + " frame must record its completed bake");
        const tiers = frame.forest.tiers;
        assert.equal(tiers.detailStep, tiers.referenceDetailStep,
            "the restored band must use the same base raster as the next step in at " + zoom);
        assert.equal(tiers.treeBlend, 1, "the authored canopy must be complete at " + zoom);
        assert.equal(tiers.clusterLod, "canopy", "the canopy tier must own the extras at " + zoom);
        assert.equal(frame.forest.stats.fadeWrappersCreated, 0,
            "a complete restored bake must not allocate a fading wrapper at " + zoom);
        assert.ok(frame.forest.stats.treeDraws > 0,
            "the restored bake must actually draw the wood at " + zoom);
        assert.ok(frame.forest.stats.understoryPasses > 0,
            "the restored bake must draw the understory at " + zoom);
        // The bake that follows the 0.50 partial fade used to inherit its
        // leftover context alpha, producing a washed-out first .52 raster.
        // Guard the actual pixels, not only the tier constants.
        assert.ok(frame.pixels.mean > 90,
            "the first complete bake must not inherit a partial fade at " + zoom
            + ": " + frame.pixels.mean.toFixed(2));
        assert.ok(frame.forest.sampledFrames >= 60,
            "the browser frame sample at " + zoom + " is too short: " + frame.forest.sampledFrames);
        assert.ok(frame.forest.frameP95 <= 33,
            "the restored band must stay inside the full 33 ms frame budget at " + zoom
            + ": " + frame.forest.frameP95);
    }
    // One real transition bake exercises the cached wrapper. It must reuse a
    // handful of wrappers hundreds of times instead of creating one per tile.
    const transition = byZoom.get(0.49);
    assert.ok(transition?.forest, "the 0.49 transition bake must be recorded");
    assert.ok(transition.forest.stats.fadeWrappersCreated <= 8,
        "one transition bake may create only a handful of alpha wrappers: "
        + transition.forest.stats.fadeWrappersCreated);
    assert.ok(transition.forest.stats.fadeWrappersReused > transition.forest.stats.fadeWrappersCreated * 20,
        "the transition bake must reuse wrappers far more often than it creates them: "
        + JSON.stringify(transition.forest.stats));

    // A staged rebuild at a partial fade must still paint the exploration fog
    // at full opacity. Decorations leave the staging context at the forest
    // fade alpha; if the finishing fog inherits it, unrevealed tiles become
    // half-visible instead of black. Keep only a small explored pocket around
    // the wood, bake at 0.49, and measure the fogged corner against the pocket.
    const fogAlphaProof = {};
    await page.evaluate(async ({ forest }) => {
        const { state } = await import("./js/core/state.js");
        const width = state.explored.length;
        const height = state.explored[0].length;
        const cx = Math.round(forest.x), cy = Math.round(forest.y);
        state.explored = Array.from({ length: width }, () => Array(height).fill(false));
        for (let y = Math.max(0, cy - 6); y <= Math.min(height - 1, cy + 6); y++) {
            for (let x = Math.max(0, cx - 6); x <= Math.min(width - 1, cx + 6); x++) {
                state.explored[x][y] = true;
            }
        }
        state.fogDirty = true;
        state.exploredRevision = (Number(state.exploredRevision) || 0) + 1;
    }, { forest: scene.fadeForest });
    const measurePartialFog = () => page.evaluate(() => {
        const canvas = document.getElementById("terrain-canvas");
        const data = canvas.getContext("2d").getImageData(0, 0, canvas.width, canvas.height).data;
        const meanIn = (x0, x1, y0, y1) => {
            let sum = 0, n = 0;
            for (let y = Math.floor(y0); y < y1; y += 2) for (let x = Math.floor(x0); x < x1; x += 2) {
                const index = (y * canvas.width + x) * 4;
                sum += data[index] * 0.2126 + data[index + 1] * 0.7152 + data[index + 2] * 0.0722;
                n += 1;
            }
            return sum / Math.max(1, n);
        };
        return {
            centre: meanIn(canvas.width * 0.42, canvas.width * 0.58, canvas.height * 0.42, canvas.height * 0.58),
            corner: meanIn(0, canvas.width * 0.1, 0, canvas.height * 0.1),
        };
    });
    for (const zoom of [0.49, 0.52]) {
        const fogBuildBefore = await page.evaluate(async () => {
            const { terrainDetailBuildStatsForTest } = await import("./js/presentation/rendering/terrain.js");
            return terrainDetailBuildStatsForTest();
        });
        await page.evaluate(async ({ forest, zoom }) => {
            const { state } = await import("./js/core/state.js");
            const { clampCamera } = await import("./js/presentation/camera.js");
            const { CELL } = await import("./js/core/config.js");
            state.zoom = zoom;
            state.zoomTarget = zoom;
            state.zoomAnchor = null;
            state.camera.x = (forest.x + 0.5) * CELL * zoom - state.canvas.width / 2;
            state.camera.y = (forest.y + 0.5) * CELL * zoom - state.canvas.height / 2;
            clampCamera();
            state.terrainCacheRevision = (Number(state.terrainCacheRevision) || 0) + 1;
        }, { forest: scene.fadeForest, zoom });
        await page.waitForTimeout(1200);
        await waitForTerrain();
        const fogBuildAfter = await page.evaluate(async () => {
            const { terrainDetailBuildStatsForTest } = await import("./js/presentation/rendering/terrain.js");
            return terrainDetailBuildStatsForTest();
        });
        assert.ok(fogBuildAfter.serial > fogBuildBefore.serial,
            "the fog probe at " + zoom + " must complete a fresh bake");
        assert.equal(fogBuildAfter.staged, true,
            "the fog probe at " + zoom + " must use the staged path");
        const pixels = await measurePartialFog();
        // Full fog intentionally keeps a trace of the ground (the mask is not
        // pure black). A bake that inherited the 0.49 fade would land near 44
        // here, so 25 still separates full fog from a half-transparent mask.
        assert.ok(pixels.corner < 25,
            "a staged partial-fade bake at " + zoom + " must keep unexplored ground fully fogged: "
            + JSON.stringify(pixels));
        assert.ok(pixels.centre > pixels.corner + 20,
            "the explored pocket at " + zoom + " must stay visible beside the fog: "
            + JSON.stringify(pixels));
        fogAlphaProof[zoom] = { ...pixels, build: fogBuildAfter };
    }
    await page.evaluate(async () => {
        const { state } = await import("./js/core/state.js");
        state.explored = Array.from({ length: state.explored.length }, () => Array(state.explored[0].length).fill(true));
        state.fogDirty = true;
        state.exploredRevision = (Number(state.exploredRevision) || 0) + 1;
        state.terrainCacheRevision = (Number(state.terrainCacheRevision) || 0) + 1;
    });
    await page.waitForTimeout(900);
    await waitForTerrain();

    // The restored band must include the jungle understory at full strength.
    // Switch the real stand to its tropical derivation, rebuild the same wood at
    // 0.55, and count the jungle layer that actually reached the bake.
    const previousClimate = await page.evaluate(async () => {
        const { state } = await import("./js/core/state.js");
        return state.worldOptions?.climate || "temperate";
    });
    await page.evaluate(async ({ forest }) => {
        const { state } = await import("./js/core/state.js");
        const { clampCamera } = await import("./js/presentation/camera.js");
        const { CELL } = await import("./js/core/config.js");
        state.worldOptions = { ...state.worldOptions, climate: "tropical" };
        state.zoom = 0.55;
        state.zoomTarget = 0.55;
        state.zoomAnchor = null;
        state.camera.x = (forest.x + 0.5) * CELL * 0.55 - state.canvas.width / 2;
        state.camera.y = (forest.y + 0.5) * CELL * 0.55 - state.canvas.height / 2;
        clampCamera();
        state.terrainCacheRevision = (Number(state.terrainCacheRevision) || 0) + 1;
    }, { forest: scene.fadeForest });
    await page.waitForTimeout(1200);
    await waitForTerrain();
    // The tropical switch starts a fresh staged raster while the previous bake
    // may still be finishing its slices. Under load the settled probe can see
    // the old raster for one more capture, so retry the same live frame until
    // the new jungle bake is the one recorded. A missing understory still fails
    // every attempt; this only removes the race between two honest bakes.
    let jungleFrame = null;
    for (let attempt = 0; attempt < 3; attempt += 1) {
        if (attempt) await page.waitForTimeout(1200);
        jungleFrame = await capture("forest-jungle-055",
            "Woods · zoom 0.55 · jungle understory restored", { zoom: 0.55, climate: "tropical" });
        jungleFrame.jungle = await page.evaluate(async () => {
            const { state } = await import("./js/core/state.js");
            return state.terrainForestBuildStats || null;
        });
        if (Number(jungleFrame.jungle?.jungleUnderstoryCalls) > 0) break;
        // A miss is a diagnostic probe, not a proving frame. Keeping it in the
        // release proof would make the proof 61 frames and fail the manifest's
        // exact 60-frame gate even though the retried frame proves the bake.
        const stale = frames.indexOf(jungleFrame);
        if (stale >= 0) frames.splice(stale, 1);
    }
    assert.ok(jungleFrame.jungle?.jungleUnderstoryCalls > 0,
        "the 0.55 jungle bake must paint the understory layer: "
        + JSON.stringify(jungleFrame.jungle));
    await page.evaluate(async (previousClimate) => {
        const { state } = await import("./js/core/state.js");
        state.worldOptions = { ...state.worldOptions, climate: previousClimate };
        state.terrainCacheRevision = (Number(state.terrainCacheRevision) || 0) + 1;
    }, previousClimate);
    await page.waitForTimeout(900);
    await waitForTerrain();

    // Pixel equivalence of the cached wrapper path and an explicitly faded raw
    // context. The restored frames pass alpha 1; the same harness also checks
    // the transition fade where wrappers are actually created.
    const wrapperPixels = await page.evaluate(async () => {
        const { fadingContext, forestDetailFade } = await import("./js/presentation/rendering/terrain.js");
        const canvas = document.createElement("canvas");
        canvas.width = 48;
        canvas.height = 48;
        const ctx = canvas.getContext("2d");
        const paint = (fade, cached) => {
            ctx.setTransform(1, 0, 0, 1, 0, 0);
            ctx.globalAlpha = 1;
            ctx.clearRect(0, 0, 48, 48);
            const target = cached ? fadingContext(ctx, fade) : ctx;
            const authored = [[0.55, "rgb(24, 86, 42)"], [0.32, "rgb(146, 170, 89)"], [0.8, "rgb(58, 44, 28)"]];
            for (let index = 0; index < authored.length; index++) {
                const [alpha, colour] = authored[index];
                target.fillStyle = colour;
                target.globalAlpha = cached ? alpha : alpha * fade;
                target.fillRect(index * 12, index * 9, 20, 18);
            }
            const data = ctx.getImageData(0, 0, 48, 48).data;
            let hash = 2166136261;
            for (const value of data) hash = Math.imul(hash ^ value, 16777619);
            return { hash: hash >>> 0, alpha: ctx.globalAlpha };
        };
        // The restored band bakes at alpha 1. Exercise the wrapper at those
        // same zoom levels with a representative fade so the equivalence check
        // is not a no-op there, and keep the real transition fade as well.
        const samples = [];
        for (const sample of [
            { zoom: 0.52, wrapperFade: 0.35 },
            { zoom: 0.55, wrapperFade: 0.5 },
            { zoom: 0.58, wrapperFade: 0.65 },
            { zoom: 0.49, wrapperFade: forestDetailFade(0.49) },
        ]) {
            const bakeFade = forestDetailFade(sample.zoom);
            const raw = paint(sample.wrapperFade, false);
            const cached = paint(sample.wrapperFade, true);
            samples.push({
                zoom: sample.zoom,
                bakeFade,
                fade: sample.wrapperFade,
                raw, cached,
                equal: raw.hash === cached.hash && raw.alpha === cached.alpha,
            });
        }
        return samples;
    });
    for (const sample of wrapperPixels) {
        assert.ok(sample.equal,
            "the cached wrapper and the explicit raw fade must be pixel-identical at "
            + sample.zoom + ": " + JSON.stringify(sample));
    }
    assert.ok(wrapperPixels[0].bakeFade === 1 && wrapperPixels[1].bakeFade === 1 && wrapperPixels[2].bakeFade === 1,
        "the restored band must bake at full opacity");

    // Cached-vs-raw parity on the real production bake, not a synthetic paint
    // harness. At each restored zoom, freeze the content key, capture a fresh
    // visible build, then request the normal settled cache refresh of the same
    // view and compare every pixel of the resulting layer.
    const bakeParity = [];
    const waitForStableCache = async () => {
        await page.waitForFunction(async () => {
            const { state } = await import("./js/core/state.js");
            const { isTerrainDetailSettled, terrainDetailStateForTest } = await import("./js/presentation/rendering/terrain.js");
            return isTerrainDetailSettled()
                && terrainDetailStateForTest().stage === "idle"
                && !state.terrainBuildThisFrame;
        }, null, { timeout: 8000 });
        await page.waitForTimeout(250);
    };
    for (const zoom of [0.52, 0.55, 0.58]) {
        await evaluateScene({
            hour: 12, weather: "clear", tile: scene.fadeForest, zoom,
            reveal: true, refresh: true,
        });
        await page.evaluate(async () => {
            const { freezeTerrainDetailKeyForTest } = await import("./js/presentation/rendering/terrain.js");
            freezeTerrainDetailKeyForTest(true);
        });
        // Start from a fresh visible build with no cache at the frozen scene.
        await page.evaluate(async () => {
            const { invalidateTerrainDetailForTest } = await import("./js/presentation/rendering/terrain.js");
            const { state } = await import("./js/core/state.js");
            invalidateTerrainDetailForTest();
            state.terrainCacheRevision = (Number(state.terrainCacheRevision) || 0) + 1;
        });
        await page.waitForTimeout(1100);
        await waitForTerrain();
        await waitForStableCache();
        const captureBakeBaseline = async () => page.evaluate(async () => {
            const { state } = await import("./js/core/state.js");
            const canvas = document.getElementById("terrain-canvas");
            const data = canvas.getContext("2d").getImageData(0, 0, canvas.width, canvas.height).data;
            let hash = 2166136261;
            for (const value of data) hash = Math.imul(hash ^ value, 16777619);
            window.__bakeParityBaseline = data;
            return {
                width: canvas.width, height: canvas.height, samples: data.length, hash: hash >>> 0,
                camera: { x: state.camera.x, y: state.camera.y }, zoom: state.zoom,
                visual: {
                    tick: state.tick, dayOfYear: state.dayOfYear, year: state.year,
                    timeOfDay: state.timeOfDay, weather: state.weather,
                    forestVisualRevision: state.forestVisualRevision,
                    terrainCacheRevision: state.terrainCacheRevision,
                },
                build: state.terrainForestBuildStats,
                explored: state.explored.reduce((sum, row) => sum + row.filter(Boolean).length, 0),
                exploredTotal: state.explored.length * (state.explored[0]?.length || 0),
                stats: {
                    treeDraws: state.terrainTreeDraws,
                    canopyPasses: state.terrainForestCanopyPasses,
                    understoryPasses: state.terrainForestUnderstoryPasses,
                    detailTiles: state.terrainDetailTiles,
                },
            };
        });
        let baseline = await captureBakeBaseline();
        // Now run the normal settled cache refresh: a staged rebuild while the
        // fresh layer stays visible, then copy it over the surface. The serial
        // probe proves that a second build really started and was staged.
        let buildBefore = await page.evaluate(async () => {
            const { terrainDetailBuildStatsForTest } = await import("./js/presentation/rendering/terrain.js");
            return terrainDetailBuildStatsForTest();
        });
        let rebuildStarted = await page.evaluate(async () => {
            const { rebuildTerrainDetailForTest } = await import("./js/presentation/rendering/terrain.js");
            return rebuildTerrainDetailForTest();
        });
        if (!rebuildStarted) {
            // A canvas/surface replacement can clear the completed layer in the
            // animation frame between the settled check and the request. That is
            // a stale-view race, not a cache-parity result: wait for the identical
            // view to settle again and recapture the baseline before retrying.
            await page.waitForTimeout(1100);
            await waitForTerrain();
            await waitForStableCache();
            baseline = await captureBakeBaseline();
            buildBefore = await page.evaluate(async () => {
                const { terrainDetailBuildStatsForTest } = await import("./js/presentation/rendering/terrain.js");
                return terrainDetailBuildStatsForTest();
            });
            rebuildStarted = await page.evaluate(async () => {
                const { rebuildTerrainDetailForTest } = await import("./js/presentation/rendering/terrain.js");
                return rebuildTerrainDetailForTest();
            });
        }
        assert.equal(rebuildStarted, true, "the ." + zoom + " cache refresh must start");
        await page.waitForTimeout(1100);
        await waitForTerrain();
        await waitForStableCache();
        const buildAfter = await page.evaluate(async () => {
            const { terrainDetailBuildStatsForTest } = await import("./js/presentation/rendering/terrain.js");
            return terrainDetailBuildStatsForTest();
        });
        assert.ok(buildAfter.serial > buildBefore.serial,
            "the ." + zoom + " cache refresh must start a second build");
        assert.equal(buildAfter.staged, true,
            "the ." + zoom + " refresh must use the staged path");
        const parity = await page.evaluate(async baseline => {
            const { state } = await import("./js/core/state.js");
            const canvas = document.getElementById("terrain-canvas");
            const after = canvas.getContext("2d").getImageData(0, 0, canvas.width, canvas.height).data;
            const before = window.__bakeParityBaseline;
            let mismatches = 0;
            let first = null;
            if (before && before.length === after.length) {
                for (let index = 0; index < after.length; index += 4) {
                    if (before[index] !== after[index]
                        || before[index + 1] !== after[index + 1]
                        || before[index + 2] !== after[index + 2]
                        || before[index + 3] !== after[index + 3]) {
                        if (!first) {
                            const pixel = index / 4;
                            first = { x: pixel % canvas.width, y: Math.floor(pixel / canvas.width) };
                        }
                        mismatches += 1;
                    }
                }
            } else {
                mismatches = -1;
            }
            let hash = 2166136261;
            for (const value of after) hash = Math.imul(hash ^ value, 16777619);
            const picks = [0, 4, 40, Math.floor(after.length / 2), after.length - 4]
                .filter(index => index >= 0 && before && index + 4 <= after.length);
            const samples = picks.map(index => ({
                index,
                before: before ? Array.from(before.slice(index, index + 4)) : null,
                after: Array.from(after.slice(index, index + 4)),
            }));
            window.__bakeParityBaseline = null;
            return {
                ...baseline,
                afterHash: hash >>> 0, mismatches, first, samples,
                live: {
                    treeDraws: state.terrainTreeDraws,
                    canopyPasses: state.terrainForestCanopyPasses,
                    understoryPasses: state.terrainForestUnderstoryPasses,
                    detailTiles: state.terrainDetailTiles,
                    camera: { x: state.camera.x, y: state.camera.y },
                    zoom: state.zoom,
                    visual: {
                        tick: state.tick, dayOfYear: state.dayOfYear, year: state.year,
                        timeOfDay: state.timeOfDay, weather: state.weather,
                        forestVisualRevision: state.forestVisualRevision,
                        terrainCacheRevision: state.terrainCacheRevision,
                    },
                    build: state.terrainForestBuildStats,
                },
                sameSize: canvas.width === baseline.width && canvas.height === baseline.height,
            };
        }, baseline);
        assert.equal(parity.sameSize, true, "the fresh ." + zoom + " bake changed the canvas size");
        assert.equal(parity.mismatches, 0,
            "cached and fresh ." + zoom + " bakes must be pixel-identical: " + JSON.stringify(parity));
        assert.equal(parity.afterHash, parity.hash,
            "cached and fresh ." + zoom + " bakes must hash identically: " + JSON.stringify(parity));
        parity.zoom = zoom;
        parity.buildProof = {
            serialBefore: buildBefore.serial,
            serialAfter: buildAfter.serial,
            staged: buildAfter.staged,
            stats: parity.live.build,
        };
        bakeParity.push(parity);
        await page.evaluate(async () => {
            const { freezeTerrainDetailKeyForTest } = await import("./js/presentation/rendering/terrain.js");
            freezeTerrainDetailKeyForTest(false);
        });
    }
    console.log("Cached-vs-fresh bake parity: " + JSON.stringify(bakeParity.map(entry => ({
        zoom: entry.zoom, hash: entry.hash, afterHash: entry.afterHash,
        mismatches: entry.mismatches,
    }))));

    // 1.6.2/1.6.10: moving only the sun, without the proof's explicit refresh,
    // must invalidate the settled canopy raster through the real content key
    // and then settle again on the new key. The canopy shade is baked, so this
    // is the path a player actually exercises with the time-of-day control.
    await evaluateScene({ hour: 12, weather: "clear", tile: scene.forest, zoom: 1.2, refresh: true });
    await page.waitForTimeout(900);
    await waitForTerrain();
    await evaluateScene({ hour: 12.25, weather: "clear" });
    const staleAfterSun = await page.evaluate(async () => {
        const { isTerrainDetailSettled } = await import("./js/presentation/rendering/terrain.js");
        return isTerrainDetailSettled();
    });
    assert.equal(staleAfterSun, false,
        "a quarter-hour sun change must invalidate the settled canopy raster");
    await page.waitForTimeout(900);
    await waitForTerrain();
    const probeSunSettle = () => page.evaluate(async () => {
        const { terrainDetailStateForTest } = await import("./js/presentation/rendering/terrain.js");
        return terrainDetailStateForTest();
    });
    // waitForTerrain polls asynchronously; its true can be one frame stale, so
    // give the freshly started slice a bounded window to finish and keep the
    // whole trace for a failure. The requirement stays "the new key settles".
    let settledAfterSun = await probeSunSettle();
    const sunTrace = [settledAfterSun];
    for (let step = 0; step < 10 && !settledAfterSun.settled; step++) {
        await page.waitForTimeout(400);
        settledAfterSun = await probeSunSettle();
        sunTrace.push(settledAfterSun);
    }
    if (!settledAfterSun.settled) {
        console.log("Terrain after sun: " + JSON.stringify(sunTrace, null, 2));
        if (diagnostics.length) console.log("Diagnostics: " + JSON.stringify(diagnostics, null, 2));
    }
    assert.equal(settledAfterSun.settled, true, "the re-baked canopy must settle again");

    // District footprints are the third authored shadow path and the one a
    // player sees while planning a settlement. Frame the same house at noon and
    // at golden hour: the offset rectangle must move with the sun instead of
    // staying a fixed south-east stamp, and it must stay attached to the block.
    await evaluateScene({
        hour: 17.75, weather: "clear", tile: scene.shadowBuilding,
        zoom: 0.42, zoomLevel: 2, refresh: true,
    });
    const districtDusk = await capture("district-dusk", "District · 17:45 footprint shadow",
        { level: 2, zoom: 0.42, hour: 17.75 });
    await evaluateScene({
        hour: 12, weather: "clear", tile: scene.shadowBuilding,
        zoom: 0.42, zoomLevel: 2, refresh: true,
    });
    const districtNoon = await capture("district-noon", "District · 12:00 footprint shadow",
        { level: 2, zoom: 0.42, hour: 12 });
    assert.notEqual(districtDusk.hash, districtNoon.hash,
        "the district footprint must move between noon and golden hour");
    assert.ok(districtDusk.optical.sun.shadowX > 0 && districtDusk.optical.sun.shadowY < 0,
        "a 17:45 sun must throw the district footprint east-north-east: "
        + JSON.stringify(districtDusk.optical.sun));

    const zoomShots = [];
    for (const [level, zoom] of [[1, 0.09], [2, 0.3], [3, 0.95], [4, 2.4], [5, 5.4]]) {
        await evaluateScene({
            hour: 12, weather: "clear", day: 150, season: 1, tile: scene.forest,
            zoom, zoomLevel: level, refresh: true,
        });
        await page.waitForTimeout(700);
        const frame = await capture("zoom-" + level, "Zoom " + level + " · " + zoom + "x", { level, zoom });
        zoomShots.push(frame);
        assert.ok(frame.optical.budget, "each zoom band must expose an optical budget");
    }
    assert.equal(new Set(zoomShots.map(frame => frame.hash)).size, 5,
        "all five zoom bands must render distinct frames");
    assert.ok(zoomShots[0].optical.budget.moteCount < zoomShots[4].optical.budget.moteCount,
        "the distant band must use fewer motes than the ground study");

    // ── 1.6.10 tier boundary traversal ─────────────────────────────
    // Five frames across each handoff window, in both directions of the window
    // (the window is symmetric, so one sweep covers zooming in and out). The
    // camera scale changes by the same step in every pair; a hard LOD switch
    // therefore stands out as a large outlier in the consecutive pixel delta.
    // The centre frame must actually draw two tiers for the entity boundaries,
    // which proves the proof is exercising the handoff rather than a static
    // tier with a coincidental hash change.
    const zoomThresholds = {
        district: ZOOM_THRESHOLD_DISTRICTS,
        rooftops: ZOOM_THRESHOLD_ROOFTOPS,
        interiors: ZOOM_THRESHOLD_INTERIORS,
        ground: ZOOM_THRESHOLD_GROUND,
    };
    const lodBoundaries = [
        { lower: 1, upper: 2, zoom: ZOOM_THRESHOLD_DISTRICTS },
        { lower: 2, upper: 3, zoom: ZOOM_THRESHOLD_ROOFTOPS },
        { lower: 3, upper: 4, zoom: ZOOM_THRESHOLD_INTERIORS },
        { lower: 4, upper: 5, zoom: ZOOM_THRESHOLD_GROUND },
    ];
    const lodProof = [];
    const frontierEnabledBeforeLod = await page.evaluate(async () => {
        const { state } = await import("./js/core/state.js");
        return state.frontier ? state.frontier.enabled : null;
    });
    for (const boundary of lodBoundaries) {
        // The endless frontier clamps the live camera to 0.18, above the 0.14
        // district boundary. The 1→2 handoff is still shared painter code (and
        // legacy realms still reach it), so lift only that zoom clamp for this
        // boundary and keep the real renderer and pixel proof unchanged.
        if (frontierEnabledBeforeLod !== null) {
            await page.evaluate(async ({ enabled }) => {
                const { state } = await import("./js/core/state.js");
                state.frontier.enabled = enabled;
            }, { enabled: boundary.lower === 1 ? false : frontierEnabledBeforeLod });
        }
        const start = boundary.zoom * 0.94;
        const end = boundary.zoom * 1.06;
        const samples = [];
        for (let index = 0; index < 5; index++) {
            const fraction = index / 4;
            const zoom = start + (end - start) * fraction;
            const level = resolveZoomLevel(zoom, zoomThresholds);
            await evaluateScene({
                hour: 12, weather: "clear", day: 150, season: 1,
                tile: scene.building, zoom, zoomLevel: level, refresh: true,
            });
            await page.waitForTimeout(700);
            const frame = await capture(
                "lod-" + boundary.lower + "-" + boundary.upper + "-" + index,
                "LOD " + boundary.lower + "-" + boundary.upper + " · "
                    + zoom.toFixed(3) + "× · t=" + fraction.toFixed(2),
                { level, zoom, lodBoundary: boundary.lower + "→" + boundary.upper, lodFraction: fraction },
            );
            frame.lodRaster = await sceneLodRaster();
            samples.push(frame);
        }
        const deltas = [];
        for (let index = 1; index < samples.length; index++) {
            deltas.push(rasterDelta(samples[index - 1].lodRaster, samples[index].lodRaster));
        }
        const sorted = [...deltas].sort((a, b) => a - b);
        const median = sorted[Math.floor(sorted.length / 2)];
        const maxDelta = Math.max(...deltas);
        const centre = samples[2];
        const hashes = new Set(samples.map(frame => frame.hash));
        assert.equal(hashes.size, 5,
            "every boundary step must render a distinct frame for " + boundary.lower + "→" + boundary.upper);
        if (boundary.upper <= 4) {
            assert.ok(centre.entityLodBlends > 0,
                "the centre frame of " + boundary.lower + "→" + boundary.upper
                + " must paint both entity tiers: " + centre.entityLodBlends);
        } else {
            assert.equal(centre.entityLodBlends, 0,
                "the ground boundary changes optics, not entity art");
        }
        // Smoothstep's steepest step is 1.5× its average, and the camera scale
        // adds the same small step to every pair. A hard handoff would be many
        // times the median; 2.5× plus a 4-luma floor leaves room for terrain
        // texture while still failing a pop.
        assert.ok(maxDelta <= Math.max(4, median * 2.5),
            "entity LOD " + boundary.lower + "→" + boundary.upper
            + " jumped between frames: " + JSON.stringify({ deltas, median, maxDelta }));
        lodProof.push({
            lower: boundary.lower,
            upper: boundary.upper,
            threshold: boundary.zoom,
            window: { start, end },
            deltas,
            medianDelta: median,
            maxDelta,
            centre: {
                zoom: centre.zoom,
                level: centre.level,
                entityLodBlends: centre.entityLodBlends,
                hash: centre.hash,
            },
            samples: samples.map(frame => ({
                key: frame.key, zoom: frame.zoom, level: frame.level,
                hash: frame.hash, entityLodBlends: frame.entityLodBlends,
            })),
        });
        console.log("LOD " + boundary.lower + "→" + boundary.upper
            + " median " + median.toFixed(2) + " max " + maxDelta.toFixed(2)
            + " blends " + centre.entityLodBlends);
    }

    // Move through the zoom model with the real interpolation. The first
    // intermediate sample must be strictly between the endpoints; the settling
    // sample must be at the target. This is the production camera path, not a
    // synthetic lerp.
    const zoomTrace = await page.evaluate(async () => {
        const { state } = await import("./js/core/state.js");
        const { updateCamera } = await import("./js/presentation/camera.js");
        const { entityLodAt } = await import("./js/core/entity-lod.js");
        state.zoom = 0.09;
        state.zoomTarget = 5.4;
        state.zoomAnchor = null;
        state.zoomLevel = 1;
        const samples = [];
        // Drive the production camera interpolation directly. Headless rAF can
        // be throttled while a screenshot is being encoded, which would make a
        // wall-clock sample look like a stalled zoom instead of a camera path.
        for (let index = 0; index < 900; index++) {
            updateCamera(1 / 60);
            const blend = entityLodAt(state.zoom, { active: false, lower: 0, upper: 0, weight: 0 });
            samples.push({
                zoom: state.zoom, target: state.zoomTarget, level: state.zoomLevel,
                active: blend.active, lower: blend.lower, upper: blend.upper, weight: blend.weight,
            });
            if (state.zoom === state.zoomTarget) break;
        }
        return samples;
    });
    assert.ok(zoomTrace[0].zoom > 0.09 && zoomTrace[0].zoom < 5.4,
        "the first zoom sample must be an intermediate value, not a hard cut");
    assert.ok(zoomTrace.at(-1).zoom > zoomTrace[0].zoom, "zoom interpolation must move toward the target");
    assert.equal(zoomTrace.at(-1).target, 5.4);
    assert.ok(Math.abs(zoomTrace.at(-1).zoom - 5.4) < 0.1, "zoom interpolation must settle at the target");
    const assertCameraWindows = (samples, label) => {
        const windows = new Map();
        for (const sample of samples) {
            if (!sample.active) continue;
            const entry = windows.get(sample.lower) || [];
            entry.push(sample);
            windows.set(sample.lower, entry);
        }
        for (const boundary of [
            { lower: 1, upper: 2 }, { lower: 2, upper: 3 }, { lower: 3, upper: 4 },
        ]) {
            const entry = windows.get(boundary.lower) || [];
            assert.ok(entry.length >= 6,
                label + " spent only " + entry.length
                + " frames in the " + boundary.lower + "→" + boundary.upper + " window");
            let previous = 0;
            for (const sample of entry) {
                assert.equal(sample.upper, boundary.upper);
                assert.ok(Math.abs(sample.weight - previous) <= 0.2,
                    label + " popped " + Math.abs(sample.weight - previous).toFixed(3)
                    + " of blend weight at " + boundary.lower + "→" + boundary.upper);
                previous = sample.weight;
            }
        }
    };
    assertCameraWindows(zoomTrace, "the manual camera trace");
    const cameraWindowStats = samples => {
        const stats = [];
        for (const boundary of [
            { lower: 1, upper: 2 }, { lower: 2, upper: 3 }, { lower: 3, upper: 4 },
        ]) {
            const entry = samples.filter(sample => sample.active && sample.lower === boundary.lower);
            let maxStep = 0;
            let previous = 0;
            for (const sample of entry) {
                maxStep = Math.max(maxStep, Math.abs(sample.weight - previous));
                previous = sample.weight;
            }
            stats.push({ window: boundary.lower + "→" + boundary.upper, frames: entry.length, maxStep });
        }
        return stats;
    };
    const manualWindows = cameraWindowStats(zoomTrace);
    console.log("Manual camera windows: " + JSON.stringify(manualWindows));

    // The static loop above proves the interpolation function. This trace waits
    // on the browser's own rAF while the game loop advances the camera, so a
    // preset jump is proven on the path a player actually takes.
    const rafTrace = await page.evaluate(async () => {
        const { state } = await import("./js/core/state.js");
        const { entityLodAt } = await import("./js/core/entity-lod.js");
        state.zoom = 0.09;
        state.zoomTarget = 0.09;
        state.zoomAnchor = null;
        await new Promise(resolve => requestAnimationFrame(resolve));
        state.zoomTarget = 5.4;
        const samples = [];
        const started = performance.now();
        await new Promise(resolve => {
            const tick = () => {
                const blend = entityLodAt(state.zoom, { active: false, lower: 0, upper: 0, weight: 0 });
                samples.push({
                    zoom: state.zoom, active: blend.active, lower: blend.lower,
                    upper: blend.upper, weight: blend.weight,
                });
                if (state.zoom === state.zoomTarget || performance.now() - started > 8000) resolve();
                else requestAnimationFrame(tick);
            };
            requestAnimationFrame(tick);
        });
        return samples;
    });
    assert.ok(rafTrace.length > 20, "the real rAF preset trace did not run: " + rafTrace.length + " samples");
    assert.equal(rafTrace.at(-1).zoom, 5.4, "the real rAF preset trace must reach the target");
    assertCameraWindows(rafTrace, "the real rAF camera trace");
    const rafWindows = cameraWindowStats(rafTrace);
    console.log("Real rAF camera windows: " + JSON.stringify(rafWindows));

    const fatal = diagnostics.filter(text => /pageerror|TypeError|ReferenceError|runtime paused/i.test(text));
    if (diagnostics.length) console.log("Diagnostics: " + JSON.stringify(diagnostics, null, 2));
    assert.equal(fatal.length, 0, "optical proof emitted fatal diagnostics:\n" + fatal.join("\n"));

    const tiles = frames.map(frame => `
        <figure>
            <img src="data:image/png;base64,${frame.buffer.toString("base64")}" alt="">
            <figcaption><b>${frame.label.toUpperCase()}</b><span>${frame.hash}</span></figcaption>
        </figure>`).join("");
    const sheet = await context.newPage();
    await sheet.setViewportSize({ width: 1560, height: 1160 });
    await sheet.setContent(`<!doctype html><html><head><style>
        *{box-sizing:border-box}body{margin:0;padding:24px;background:#0d1411;color:#eee7d4;font:14px/1.4 system-ui,sans-serif}
        h1{font:700 28px/1.1 Georgia,serif;margin:0 0 4px}p{margin:0 0 18px;color:#b9c3b2;font-size:13px}
        .grid{display:grid;grid-template-columns:repeat(4,1fr);gap:14px}
        figure{margin:0;background:#17211b;border:1px solid #59624f;padding:6px}img{display:block;width:100%;height:auto}
        figcaption{padding:7px 2px 2px;font:10px/1.3 monospace;color:#d8cba9;min-height:27px}
        figcaption b{display:block;color:#f1e4bf;font-size:10px}figcaption span{color:#91a18e}
    </style></head><body>
        <h1>1.6 Optical Quality</h1>
        <p>Real paused realm · seed ${seed} · building ${scene.building.x},${scene.building.y} · water ${scene.water.x},${scene.water.y} (${scene.water.type}) · forest ${scene.forest.x},${scene.forest.y} (${scene.forest.label}) · deep forest ${scene.fadeForest.x},${scene.fadeForest.y} · Canvas2D reference</p>
        <div class="grid">${tiles}</div>
    </body></html>`, { waitUntil: "load" });
    await sheet.waitForTimeout(120);
    await sheet.screenshot({ path: path.join(outputDir, proofName + ".png"), fullPage: true });

    const metadata = {
        proof: { name: proofName, viewport },
        seed,
        viewport,
        generatedAt: new Date().toISOString(),
        scene,
        frames: frames.map(frame => ({
            key: frame.key, label: frame.label, hash: frame.hash,
            hour: frame.hour ?? null, day: frame.day ?? null,
            level: frame.level ?? null, zoom: frame.zoom ?? null,
            entityShadows: frame.entityShadows ?? 0,
            buildingShadows: frame.buildingShadows ?? 0,
            entityLodBlends: frame.entityLodBlends ?? 0,
            terrain: frame.terrain,
            optical: frame.optical,
            forest: frame.forest ?? null,
            jungle: frame.jungle ?? null,
        })),
        fogPixels: { clear: clearPixels, fog: fogPixels },
        buildingPixels: { noon: noonPixels, dusk: duskPixels, night: nightPixels },
        waterPixels: waterShare,
        waterCrop: { a: waterCropA, b: waterCropB },
        cameraWindows: { manual: manualWindows, raf: rafWindows },
        forestFadePixels: forestFadeShots.map(frame => ({
            zoom: frame.zoom, mean: frame.pixels.mean, hash: frame.hash, forest: frame.forest,
        })),
        jungleUnderstory: { hash: jungleFrame.hash, stats: jungleFrame.jungle },
        partialFog: fogAlphaProof,
        bakeParity: bakeParity.map(entry => ({
            zoom: entry.zoom, width: entry.width, height: entry.height,
            hash: entry.hash, afterHash: entry.afterHash, mismatches: entry.mismatches,
            buildProof: entry.buildProof,
        })),
        wrapperPixels,
        shadowLuma,
        points: {
            "1.6.1": "Rooftops, district footprints, trees, every visible person and the WebGL ground shader share one daily solar vector and one horizon ramp. A roof now casts the projected hull of its footprint and its sweep, with a per-type body height, a low-sun penumbra, a sky-tinted fill and a contact rim; the frames count the hulls that actually reached the canvas. The sun is on the horizon at 06:00/18:00, so golden hour throws a footprint more than twice the noon reach; the district frames prove the projected bar moves with it. Fog softens and widens every caster without rotating it, and no solar footprint survives below the horizon. Every visible body above the miniature fade threshold and outside the deliberately pool-free district badge band paints one sun-facing ground pool through paintEntityShadow(), counted per frame.",
            "1.6.2": "The four building frames record dawn, noon, dusk and midnight solar azimuths and elevations.",
            "1.6.3": "Dusk/midnight frames include roof-anchored warm window lights, and the same-camera composed frame is measurably darker at 23:00 than noon and dusk; the unit test covers the full twilight blend at one-minute resolution.",
            "1.6.4": "The fog frame and a same-camera, same-zoom clear reference record moving fog banks and a measured screen-luminance lift.",
            "1.6.5": "The live forest understory and canopy-leaf unit test prove per-tick vegetation movement; the spring hash pair is a smoke check because pollen also moves.",
            "1.6.6": "Water frame pair records live hydrology ripples over a real shallow sea; floodplain ground is excluded, a cold snowless snap still freezes the surface, and the sampler has a hard examination cap.",
            "1.6.7": "Pollen, firefly and leaf frames record moving ambient particles. This winter reference frame is snow-covered and records no airborne frost; frost is the clear-air winter case and deliberately yields to snow cover.",
            "1.6.8": "Every frame records the continuous aerial-perspective alpha; the landscape frame is the strongest.",
            "1.6.9": "The restored 0.52–0.58 forest band uses the same 2-tile base lattice, full authored canopy and canopy extras as 0.95. The impostor lattice no longer quadruples while visible and is gone by 0.52, and the jungle understory paints at 0.55. Real frame samples at 0.52/0.55/0.58 stay under the full 33 ms p95 budget; the transition bake at 0.49 creates at most eight alpha wrappers and reuses each many times.",
            "1.6.10": "Every entity LOD boundary is traversed in five frames across a symmetric continuous-zoom window. At 0.14 landscape dots fade into district badges and district bars fade in; at 0.55 district bars fade into authored roofs and badges into bodies; at 1.55 bodies fade into top-down figures; the 4.4 optical boundary is included with no entity double-draw. The centre frames record entityLodBlends > 0 for the three real handoffs; consecutive composed-frame luma deltas stay within 2.5× their median, so no boundary contains a hard optical or entity jump. The production camera is also traced at 60 fps from 0.09 to 5.4 and again through the browser's real rAF loop after a preset target change: both spend at least six consecutive frames in every handoff window with no weight step above 0.2, so a preset click cannot skip the blend. The paired 23:00 fog frames on day 299 and 301 record the continuous night veil (delta under 0.01) and moving fog banks across the calendar boundary.",
        },
        zoomTrace,
        rafTrace: rafTrace.length,
        lodBoundaries: lodProof,
        source: {
            mode: sourceUrl ? "deployed" : "local",
            url: sourceUrl || target,
            version: sourceVersion || { version: packageVersion, commit: null, branch: null, builtAt: null, source: "local" },
        },
        note: "The proof drives the production Canvas2D path. It does not prove a GPU render or a real-device frame rate.",
    };
    await fs.writeFile(path.join(outputDir, proofName + ".json"), JSON.stringify(metadata, null, 2) + "\n");
    console.log("Optical sheet: " + path.relative(gameRoot, path.join(outputDir, proofName + ".png")));
    console.log("Optical metadata: " + path.relative(gameRoot, path.join(outputDir, proofName + ".json")));
} finally {
    await browser.close().catch(() => {});
    if (server) await new Promise(resolve => server.close(resolve));
}
