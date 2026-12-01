// Player proof for 1.5.9 coastal storm surge.
// Founds a coastal realm through the visible start controls, lets the real
// coast-hazard pass start a surge, reads the SURGE banner and depth in WATER,
// paints the WATER layer over the flooded coast, then advances the ledger to
// recession and proves the same tile is dry. Desktop and smartphone references
// are captured.
//
// Usage: node tests/browser/storm-surge-ui.mjs
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, extname, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { browserLaunchOptions, checkBrowser, printBrowserHelp } from "./browser-preflight.mjs";

const gameRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
process.chdir(gameRoot);
const seed = Number(process.env.STORM_UI_SEED || 20261129);
const OUT = resolve(process.env.STORM_UI_OUT || "artifacts/storm-surge");
const remoteBase = (process.env.STORM_UI_BASE_URL || "").trim().replace(/\/$/, "");
const mimeTypes = {
    ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8",
    ".css": "text/css; charset=utf-8", ".json": "application/json", ".png": "image/png",
    ".svg": "image/svg+xml", ".woff2": "font/woff2",
};
function staticServer() {
    return createServer(async (request, response) => {
        try {
            const url = new URL(request.url || "/", "http://localhost");
            const relative = decodeURIComponent(url.pathname === "/" ? "/index.html" : url.pathname).slice(1);
            const file = resolve(gameRoot, relative);
            if (file !== gameRoot && !file.startsWith(gameRoot + sep)) { response.writeHead(403); response.end("Forbidden"); return; }
            const body = await readFile(file);
            response.writeHead(200, { "content-type": mimeTypes[extname(file)] || "application/octet-stream", "cache-control": "no-store" });
            response.end(body);
        } catch { response.writeHead(404); response.end("Not found"); }
    });
}

const probe = await checkBrowser();
if (!probe.ok) { printBrowserHelp(probe.error); process.exit(1); }
await mkdir(OUT, { recursive: true });
const { chromium } = await import("playwright");
const server = remoteBase ? null : staticServer();
if (server) await new Promise(done => server.listen(0, "127.0.0.1", done));
const baseUrl = remoteBase || "http://127.0.0.1:" + server.address().port;
const browser = await chromium.launch(browserLaunchOptions());
const report = { seed, baseUrl, viewports: [], ok: false };

async function runViewport(viewport) {
    const context = await browser.newContext({
        viewport, isMobile: viewport.width < 700, hasTouch: viewport.width < 700,
        deviceScaleFactor: viewport.width < 700 ? 2 : 1, reducedMotion: "reduce",
    });
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", error => errors.push("pageerror: " + error.message));
    page.on("console", message => { if (message.type() === "error") errors.push("console: " + message.text()); });
    const screenshot = async name => {
        await page.waitForTimeout(200);
        const path = resolve(OUT, `storm-surge-${viewport.width}x${viewport.height}-${name}.png`);
        await page.screenshot({ path, fullPage: false });
        return path;
    };
    const openWater = async () => {
        if (!(await page.locator("#command-modal").isVisible())) {
            await page.locator("#command-open-btn").click();
            await page.locator("#command-modal").waitFor({ state: "visible", timeout: 10000 });
        }
        const select = page.locator("#command-tab-select");
        if (await select.isVisible()) await select.selectOption("water");
        else await page.locator('[data-command-tab="water"]').click();
        await page.locator("[data-water-section]").waitFor({ state: "visible", timeout: 30000 });
        await page.waitForFunction(() => document.querySelectorAll("[data-water-point]").length === 12, null, { timeout: 30000 });
    };
    const readSurge = () => page.evaluate(() => {
        const section = document.querySelector("[data-water-section]");
        const banner = section?.querySelector("[data-water-surge-banner]");
        const fact = section?.querySelector('[data-water-fact="surge"]');
        return {
            banner: banner?.dataset.waterSurgeBanner || "",
            event: banner?.dataset.waterSurgeEvent || "",
            phase: Number(banner?.dataset.waterSurgePhase || 0),
            peak: Number(banner?.dataset.waterSurgePeak || 0),
            bannerText: banner?.textContent.trim() || "",
            depth: Number(fact?.dataset.waterSurgeDepth || 0),
            active: Number(fact?.dataset.waterSurgeActive || 0),
            factText: fact?.textContent.trim() || "",
            sectionOverflow: section ? section.scrollWidth - section.clientWidth : 0,
            documentOverflow: document.documentElement.scrollWidth - innerWidth,
        };
    });
    const focusEvent = async event => page.evaluate(async ({ x, y }) => {
        const { focusWaterAt, refreshWater } = await import("./js/presentation/water-panel.js");
        const panel = document.querySelector("#command-panel-content");
        if (!focusWaterAt(x, y)) return false;
        refreshWater(panel);
        return true;
    }, { x: event.x, y: event.y });

    try {
        await page.goto(baseUrl + "/", { waitUntil: "domcontentloaded" });
        await page.waitForTimeout(700);
        await page.locator("#world-seed-input").fill(String(seed));
        await page.locator("#player-name-input").fill("Surge Warden");
        await page.locator("#world-size").selectOption("compact");
        await page.locator("#world-climate").selectOption("coastal");
        await page.evaluate(() => {
            const coast = document.querySelector("#world-coastline");
            coast.value = "70";
            coast.dispatchEvent(new Event("input", { bubbles: true }));
            coast.dispatchEvent(new Event("change", { bubbles: true }));
        });
        await page.locator("#start-new-game-btn").click();
        await page.locator("#start-screen").waitFor({ state: "hidden", timeout: 45000 });
        await page.waitForFunction(async () => (await import("./js/core/state.js")).state.hasStarted, null, { timeout: 30000 });
        await page.evaluate(async () => {
            const { state } = await import("./js/core/state.js");
            state.isPaused = true;
            state.year = 3;
            state.dayOfYear = 150;
            state.weather = "storm";
            state.resources.gold = Math.max(900, Number(state.resources.gold) || 0);
            state.resources.stone = Math.max(500, Number(state.resources.stone) || 0);
            state.resources.wood = Math.max(500, Number(state.resources.wood) || 0);
            state.resources.food = Math.max(400, Number(state.resources.food) || 0);
        });

        // The real annual coastal-hazard pass, not a test-only water call.
        const live = await page.evaluate(async () => {
            const { state } = await import("./js/core/state.js");
            const water = await import("./js/systems/water.js");
            const coast = await import("./js/world/coast-hazards.js");
            water.ensureWater();
            const result = coast.updateCoastHazards({ force: true, focus: "surge" });
            const event = state.water?.events?.find(entry => entry.id === result.surge?.eventId) || null;
            const extent = water.waterFloodExtent();
            const sampled = event ? water.waterSurveyAt(event.x, event.y).sample : null;
            return {
                resultSurge: result.surge,
                event,
                extent,
                originDepth: event ? water.waterSurgeAt(event.x, event.y) : 0,
                sampleSurgeDepth: sampled?.surgeDepth || 0,
                sampleSalinity: sampled?.groundwater?.salinity || 0,
                world: { w: state.worldW, h: state.worldH },
            };
        });
        assert.ok(live.resultSurge, "the coast-hazard pass must select a surge");
        assert.ok(live.resultSurge.eventId, "the coast-hazard pass must start a water-ledger surge");
        assert.ok(live.event, "the started surge must be in the live water ledger");
        assert.ok(live.event.durationDays >= 65, "the surge must have a real multi-month duration");
        assert.ok(live.extent.surgeCells > 0, "the surge must flood real map cells");
        assert.ok(live.extent.surgeMaxDepth > 0, "the surge must carry real depth");
        assert.ok(live.originDepth > 0.01, "the landfall tile must read surge water");
        assert.ok(live.sampleSalinity > 0, "the surge must salt the local groundwater");

        await openWater();
        assert.equal(await focusEvent(live.event), true);
        await page.waitForTimeout(250);
        const floodPanel = await readSurge();
        assert.equal(floodPanel.banner, "active", "the WATER deck must show the active surge warning");
        assert.equal(floodPanel.event, live.event.id);
        assert.ok(floodPanel.phase > 0 && floodPanel.phase <= 1, "the banner must show the live recession phase");
        assert.ok(floodPanel.peak >= 0.4, "the banner must show the storm peak height");
        assert.ok(floodPanel.depth > 0.01, "the survey fact must show surge water at the focused coast");
        assert.match(floodPanel.bannerText, /STORM SURGE/);
        assert.equal(floodPanel.sectionOverflow <= 1, true, "the surge deck must not scroll horizontally");
        assert.equal(floodPanel.documentOverflow, 0);
        const panelShot = await screenshot("panel-flood");

        await page.locator("#command-close").click();
        await page.locator("#command-modal").waitFor({ state: "hidden", timeout: 10000 });
        await page.locator("#map-layer-select").selectOption("water");
        await page.locator("#map-layer-legend").waitFor({ state: "visible", timeout: 10000 });
        const legend = await page.locator("#map-layer-legend").innerText();
        assert.match(legend, /COASTAL STORM SURGE/i);
        await page.evaluate(async ({ x, y }) => {
            const { state } = await import("./js/core/state.js");
            const { CELL } = await import("./js/core/config.js");
            const { clampCamera } = await import("./js/presentation/camera.js");
            const { revealArea } = await import("./js/world/world.js");
            // The player can only see explored ground; reveal the coast around
            // the landfall through the same bounded explorer the game uses.
            revealArea(x, y, 18);
            state.zoom = 1;
            state.zoomTarget = state.zoom;
            state.zoomLevel = 3;
            state.camera.x = x * CELL * state.zoom - state.canvas.width / 2;
            state.camera.y = y * CELL * state.zoom - state.canvas.height / 2;
            clampCamera();
        }, { x: live.event.x, y: live.event.y });
        const mapFloodShot = await screenshot("map-flood");

        // Advance the same ledger beyond the event duration. The footprint must
        // clear and the original event must be retired, not merely hidden by UI.
        const receded = await page.evaluate(async () => {
            const { state } = await import("./js/core/state.js");
            const water = await import("./js/systems/water.js");
            const event = state.water.events.find(entry => entry.kind === "storm-surge");
            state.year = event.year + 1;
            state.dayOfYear = Math.min(359, event.startedDay + event.durationDays + 15);
            water.updateWaterSeason({ force: true });
            const after = state.water.events.find(entry => entry.id === event.id);
            return {
                extent: water.waterFloodExtent(),
                depth: water.waterSurgeAt(event.x, event.y),
                active: Boolean(after?.active),
                phase: after?.phase ?? 0,
                legacysurgeMax: Number(state.hydrology?.surgeMax) || 0,
            };
        });
        assert.equal(receded.active, false, "the surge event must retire after its duration");
        assert.equal(receded.depth, 0, "the landfall tile must be dry after recession");
        assert.equal(receded.extent.surgeCells, 0, "the surge footprint must clear after recession");
        const mapDryShot = await screenshot("map-dry");

        await openWater();
        await focusEvent(live.event);
        await page.waitForTimeout(200);
        const dryPanel = await readSurge();
        assert.equal(dryPanel.banner, "", "the retired surge banner must disappear");
        assert.equal(dryPanel.depth, 0, "the survey must read dry ground after recession");
        assert.equal(dryPanel.sectionOverflow <= 1, true);
        assert.equal(dryPanel.documentOverflow, 0);
        const panelDryShot = await screenshot("panel-dry");

        assert.deepEqual(errors, [], "the storm-surge player flow must not raise page errors");
        report.viewports.push({
            viewport, panelShot, mapFloodShot, mapDryShot, panelDryShot,
            live: {
                event: live.event, resultSurge: live.resultSurge, extent: live.extent,
                originDepth: live.originDepth, sampleSalinity: live.sampleSalinity, world: live.world,
            },
            floodPanel, dryPanel, receded, legend,
        });
        await context.close();
    } catch (error) {
        report.viewports.push({ viewport, ok: false, error: String(error.stack || error), errors });
        throw error;
    }
}

try {
    await runViewport({ width: 1440, height: 900 });
    await runViewport({ width: 390, height: 844 });
    report.ok = true;
} finally {
    await browser.close().catch(() => {});
    if (server) await new Promise(done => server.close(done));
    await writeFile(resolve(OUT, "storm-surge-ui-report.json"), JSON.stringify(report, null, 2));
}
console.log(JSON.stringify(report, null, 2));
