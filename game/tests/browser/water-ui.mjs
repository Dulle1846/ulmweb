// Player proof for 1.5 Water and Aquatic Systems.
// Founds a realm through the visible start controls, opens the WATER deck,
// reads the twelve-point manifest, jumps through water tiles, builds a real
// work through the visible button, opens the works and codex decks, and turns
// on the water map layer. Desktop and smartphone references are captured.
//
// Usage: node tests/browser/water-ui.mjs
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdir, readFile } from "node:fs/promises";
import { dirname, extname, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { browserLaunchOptions, checkBrowser, printBrowserHelp } from "./browser-preflight.mjs";

const gameRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
process.chdir(gameRoot);
const seed = Number(process.env.WATER_UI_SEED || 20261129);
const OUT = resolve(process.env.WATER_UI_OUT || "artifacts/water");
const remoteBase = (process.env.WATER_UI_BASE_URL || "").trim().replace(/\/$/, "");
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
        await page.waitForTimeout(180);
        const path = resolve(OUT, `water-${viewport.width}x${viewport.height}-${name}.png`);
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
    const readWater = () => page.evaluate(() => {
        const section = document.querySelector("[data-water-section]");
        const survey = section.querySelector("[data-water-survey]");
        const fact = name => section.querySelector(`[data-water-fact="${name}"]`);
        const buttons = [...section.querySelectorAll("[data-water-panel=\"overview\"] [data-water-action=\"build\"]")];
        return {
            tile: survey?.dataset.waterX + ":" + survey?.dataset.waterY,
            type: survey?.dataset.waterSurvey || "",
            points: [...section.querySelectorAll("[data-water-point]")].map(node => node.dataset.waterPoint),
            activePoints: section.querySelectorAll("[data-water-point].is-active").length,
            tabs: [...section.querySelectorAll("[data-water-tab]")].map(node => node.dataset.waterTab),
            activeTab: section.querySelector("[data-water-tab].is-active")?.dataset.waterTab || "",
            quality: Number(fact("quality")?.dataset.waterQuality || 0),
            groundwater: Number(fact("groundwater")?.dataset.waterGroundwater || 0),
            flood: Number(fact("flood")?.dataset.waterFlood || 0),
            flow: Number(fact("flow")?.dataset.waterFlow || 0),
            works: Number(fact("works")?.dataset.waterWorks || 0),
            buildButtons: buttons.length,
            enabledBuilds: buttons.filter(button => !button.disabled).length,
            enabledWork: buttons.find(button => !button.disabled)?.dataset.waterWork || "",
            result: section.querySelector("[data-water-result]")?.textContent.trim() || "",
            lakeRows: [...section.querySelectorAll("[data-water-lake-entry]")].map(node => ({
                id: node.dataset.waterLakeEntry,
                level: Number(node.dataset.waterLakeLevel || 0),
                status: node.dataset.waterLakeStatus || "",
                closed: node.dataset.waterLakeClosed || "",
                spill: Number(node.dataset.waterLakeSpill || 0),
                salinity: Number(node.dataset.waterLakeSalinity || 0),
                area: Number(node.dataset.waterLakeArea || 0),
            })),
            sectionOverflow: section.scrollWidth - section.clientWidth,
            documentOverflow: document.documentElement.scrollWidth - innerWidth,
            touchTargets: [...section.querySelectorAll("[data-water-tab], [data-water-action], [data-water-jump]")]
                .filter(button => button.offsetParent !== null)
                .map(button => Math.round(button.getBoundingClientRect().height)).filter(height => height > 0),
        };
    });
    const clickJump = async kind => {
        const before = (await readWater()).tile;
        await page.locator(`[data-water-jump="${kind}"]`).first().click();
        await page.waitForFunction(previous => {
            const survey = document.querySelector("[data-water-section] [data-water-survey]");
            const tile = survey?.dataset.waterX + ":" + survey?.dataset.waterY;
            return tile && tile !== previous;
        }, before, { timeout: 15000 });
        return readWater();
    };

    try {
        await page.goto(baseUrl + "/", { waitUntil: "domcontentloaded" });
        await page.waitForTimeout(700);
        await page.locator("#world-seed-input").fill(String(seed));
        await page.locator("#player-name-input").fill("Water Warden");
        await page.locator("#start-new-game-btn").click();
        await page.locator("#start-screen").waitFor({ state: "hidden", timeout: 45000 });
        await page.waitForFunction(async () => (await import("./js/core/state.js")).state.hasStarted, null, { timeout: 30000 });
        await page.evaluate(async () => {
            const { state } = await import("./js/core/state.js");
            state.isPaused = true;
            state.resources.gold = Math.max(900, Number(state.resources.gold) || 0);
            state.resources.stone = Math.max(500, Number(state.resources.stone) || 0);
            state.resources.wood = Math.max(500, Number(state.resources.wood) || 0);
            state.resources.food = Math.max(400, Number(state.resources.food) || 0);
        });

        await openWater();
        let water = await readWater();
        assert.equal(water.points.length, 12, "all twelve 1.5 points must render");
        assert.deepEqual(water.points, Array.from({ length: 12 }, (_, index) => "1.5." + (index + 1)));
        assert.deepEqual(water.tabs, ["overview", "rivers", "lakes", "groundwater", "wetlands", "works", "trade", "compendium"]);
        assert.equal(water.activeTab, "overview");
        assert.ok(water.type && water.type !== "none", "the opening survey must land on a real water tile");
        assert.ok(water.activePoints >= 3, "a real water tile must carry at least three 1.5 facts");
        assert.ok(water.quality >= 4 && water.quality <= 99);
        assert.ok(water.groundwater >= 0 && water.groundwater <= 1);
        assert.ok(water.flood >= 0 && water.flood <= 1);
        assert.ok(water.buildButtons === 12, "every water work must be offered on the survey");
        assert.ok(water.enabledBuilds >= 1, "at least one work must be buildable on the opening tile");
        assert.equal(water.sectionOverflow <= 1, true, "the water deck must not scroll horizontally: " + water.sectionOverflow);
        assert.equal(water.documentOverflow, 0, "the page must not scroll horizontally");
        if (viewport.width < 700) assert.ok(water.touchTargets.every(size => size >= 36), "mobile controls must stay tappable: " + water.touchTargets);
        await page.locator("[data-water-section]").scrollIntoViewIfNeeded();
        const overviewShot = await screenshot("overview");

        const wetland = await clickJump("wetland");
        assert.ok(wetland.type !== "none", "the wetland jump must land on a real wetland tile");
        assert.notEqual(wetland.tile, water.tile, "the wetland jump must move the survey");
        const river = await clickJump("river");
        assert.ok(river.type !== "none", "the river jump must land on a named river or channel");
        assert.notEqual(river.tile, wetland.tile, "the river jump must move the survey again");
        const lake = await clickJump("lake");
        assert.ok(lake.type !== "none", "the lake jump must land on a real lake or shore tile");
        await page.locator('[data-water-tab="lakes"]').click();
        await page.locator('[data-water-panel="lakes"]').waitFor({ state: "visible", timeout: 10000 });
        const lakeDeck = await readWater();
        assert.ok(lakeDeck.lakeRows.length >= 1, "the lakes deck must list a real lake");
        for (const row of lakeDeck.lakeRows) {
            assert.ok(row.level > 0 && row.level <= 1, "the lake panel must show its independent level: " + row.level);
            assert.ok(row.area >= 1 || row.status === "DRY", "the lake panel must show real current area or a dry basin");
            assert.match(row.status, /DRY|SPILLING|CLOSED BASIN|OPEN/, "the lake panel must name its status");
            assert.ok(row.closed === "true" || row.closed === "false");
            assert.ok(row.salinity >= 0 && row.salinity <= 1);
        }
        assert.equal(lakeDeck.sectionOverflow <= 1, true, "the lakes deck must not scroll horizontally: " + lakeDeck.sectionOverflow);
        const lakeShot = await screenshot("lakes");
        await page.locator('[data-water-tab="overview"]').click();
        await page.locator('[data-water-panel="overview"]').waitFor({ state: "visible", timeout: 10000 });
        await page.locator("[data-water-panel=\"overview\"] [data-water-action=\"build\"]:not([disabled])").first().click();
        await page.locator("[data-water-result]").waitFor({ state: "visible", timeout: 10000 });
        await page.waitForTimeout(160);
        const built = await readWater();
        assert.match(built.result, /./, "a real build must report its result in the deck");
        assert.ok(built.works >= 1, "the built work must appear in the same survey");

        await page.locator('[data-water-tab="works"]').click();
        await page.locator('[data-water-panel="works"]').waitFor({ state: "visible", timeout: 10000 });
        const workRows = await page.locator("[data-water-panel=\"works\"] [data-water-works]").count();
        assert.ok(workRows >= 1, "the works deck must list the standing work");

        await page.locator('[data-water-tab="compendium"]').click();
        await page.locator('[data-water-panel="compendium"]').waitFor({ state: "visible", timeout: 10000 });
        assert.equal(await page.locator('[data-water-panel="compendium"] [data-water-point]').count(), 12);
        const codexShot = await screenshot("codex");

        // A real annual pass writes quality, groundwater and potentially an
        // event into the same ledger the panel reads.
        await page.evaluate(async () => {
            const { state } = await import("./js/core/state.js");
            const { updateWater } = await import("./js/systems/water.js");
            state.year = Math.max(1, Number(state.year) || 1) + 1;
            updateWater({ force: true });
        });
        await page.waitForTimeout(200);
        const ledger = await page.evaluate(async () => {
            const { state } = await import("./js/core/state.js");
            return {
                year: state.water?.year || 0,
                tiles: Object.keys(state.water?.tiles || {}).length,
                regions: Object.keys(state.water?.regions || {}).length,
                quality: state.water?.stats?.quality || 0,
            };
        });
        assert.ok(ledger.tiles >= 1 && ledger.regions >= 1, "the annual pass must preserve the bounded ledger");
        assert.ok(ledger.quality >= 0 && ledger.quality <= 100);

        // The HUD water layer is a real selectable overlay with its own legend.
        // Jump back to a real river and use the visible district zoom so the
        // reference capture shows the reach network, not only one rooftop tile.
        await page.locator('[data-water-tab="overview"]').click();
        await page.locator('[data-water-panel="overview"]').waitFor({ state: "visible", timeout: 10000 });
        await clickJump("river");
        await page.locator("#command-close").click();
        await page.locator("#command-modal").waitFor({ state: "hidden", timeout: 10000 });
        await page.locator("#map-layer-select").selectOption("water");
        await page.locator("#map-layer-legend").waitFor({ state: "visible", timeout: 10000 });
        await page.locator('[data-zoom-level="2"]').click();
        await page.waitForTimeout(450);
        const legend = await page.locator("#map-layer-legend").innerText();
        assert.match(legend, /WATER AND FLOOD/);
        assert.match(legend, /SEASONAL FLOOD-RISK BAND/i);
        assert.match(legend, /ACTIVE FLOODWATER/i);
        const legendBox = await page.locator("#map-layer-legend").boundingBox();
        assert.ok(legendBox, "the WATER legend must have a visible box");
        assert.ok(legendBox.x >= -1 && legendBox.x + legendBox.width <= viewport.width + 1,
            "the WATER legend must not clip horizontally at " + viewport.width + "px");
        assert.ok(legendBox.y >= -1 && legendBox.y + legendBox.height <= viewport.height + 1,
            "the WATER legend must stay inside the viewport at " + viewport.height + "px");
        const layerShot = await screenshot("map-layer");

        assert.deepEqual(errors, [], "the water deck must not raise page errors");
        report.viewports.push({
            viewport, overviewShot, codexShot, lakeShot, layerShot, water, riverType: river.type,
            wetlandType: wetland.type, lakeType: lake.type, lakeRows: lakeDeck.lakeRows, built, ledger, legend,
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
    await (await import("node:fs/promises")).writeFile(resolve(OUT, "water-ui-report.json"), JSON.stringify(report, null, 2));
}
console.log(JSON.stringify(report, null, 2));
