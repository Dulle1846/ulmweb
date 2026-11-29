// Player proof for 1.4 Geologie und Boden.
// Founds a realm through the visible start controls, opens the Explore deck,
// reads all ten points and the real soil, steps to a mineral deposit, prospects
// and mines it, then finds and builds a terrace and a drainage work. The realm
// is saved through the normal save button, reloaded through Continue, and the
// ground ledger is read back. Desktop and smartphone references are captured.
//
// Usage: node tests/browser/geology-ui.mjs
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdir, readFile } from "node:fs/promises";
import { dirname, extname, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { browserLaunchOptions, checkBrowser, printBrowserHelp } from "./browser-preflight.mjs";

const gameRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
process.chdir(gameRoot);
const seed = Number(process.env.GEOLOGY_UI_SEED || 20261129);
const OUT = resolve(process.env.GEOLOGY_UI_OUT || "artifacts/geology");
const remoteBase = (process.env.GEOLOGY_UI_BASE_URL || "").trim().replace(/\/$/, "");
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
        const path = resolve(OUT, `geology-${viewport.width}x${viewport.height}-${name}.png`);
        await page.screenshot({ path, fullPage: false });
        return path;
    };
    const openExplore = async () => {
        if (!(await page.locator("#command-modal").isVisible())) {
            await page.locator("#command-open-btn").click();
            await page.locator("#command-modal").waitFor({ state: "visible", timeout: 10000 });
        }
        const select = page.locator("#command-tab-select");
        if (await select.isVisible()) await select.selectOption("explore");
        else await page.locator('[data-command-tab="explore"]').click();
        await page.locator("[data-geology]").waitFor({ state: "visible", timeout: 30000 });
        await page.waitForFunction(() => document.querySelectorAll("[data-geology-point]").length === 10, null, { timeout: 30000 });
    };
    const readGround = () => page.evaluate(() => {
        const section = document.querySelector("[data-geology-section]");
        const survey = section.querySelector("[data-geology]");
        const actions = name => section.querySelector(`[data-geology-action="${name}"]`);
        const fact = name => section.querySelector(`[data-geology-fact="${name}"]`);
        const deposit = section.querySelector("[data-geology-deposit]");
        const cave = section.querySelector("[data-geology-cave]");
        return {
            tile: survey?.dataset.geologyTile || "",
            soil: survey?.dataset.geology || "",
            region: survey?.dataset.geologyRegion || "",
            floodplain: survey?.dataset.geologyFloodplain === "1",
            points: [...section.querySelectorAll("[data-geology-point]")].map(node => node.dataset.geologyPoint),
            activePoints: section.querySelectorAll("[data-geology-point].is-active").length,
            fractions: [...section.querySelectorAll("[data-geology-fraction]")].map(node => node.dataset.geologyFraction),
            fractionTotal: [...section.querySelectorAll("[data-geology-fraction]")].reduce((sum, node) => sum + Number(node.dataset.geologyFractionValue || 0), 0),
            fertility: Number(fact("fertility")?.dataset.geologyFertility || 0),
            erosion: Number(fact("erosion")?.dataset.geologyErosionRisk || 0),
            erosionLevel: fact("erosion")?.dataset.geologyErosion || "",
            floodRisk: Number(fact("flood")?.dataset.geologyFloodRisk || 0),
            floodLevel: fact("flood")?.dataset.geologyFlood || "",
            bearing: Number(fact("bearing")?.dataset.geologyBearing || 0),
            workFactor: Number(fact("construction")?.dataset.geologyWorkFactor || 0),
            terrace: fact("terrace")?.dataset.geologyTerrace === "1",
            drainage: fact("drainage")?.dataset.geologyDrainage === "1",
            silt: Number(fact("silt")?.dataset.geologySilt || 0),
            scar: Number(fact("scar")?.dataset.geologyScar || 0),
            deposit: deposit?.dataset.geologyDeposit || null,
            depositVerified: deposit?.dataset.geologyVerified === "1",
            remaining: Number(deposit?.dataset.geologyRemaining || 0),
            cave: cave?.dataset.geologyCave || null,
            caveStability: Number(cave?.dataset.geologyCaveStability || 0),
            neighbours: [...section.querySelectorAll("[data-geology-neighbour]")].map(node => node.dataset.geologyNeighbour),
            prospectDisabled: !actions("prospect") || actions("prospect").disabled,
            mineDisabled: !actions("mine") || actions("mine").disabled,
            terraceDisabled: !actions("terrace") || actions("terrace").disabled,
            drainDisabled: !actions("drain") || actions("drain").disabled,
            result: section.querySelector("[data-geology-result]")?.textContent.trim() || "",
            tabs: [...section.querySelectorAll("[data-geology-tab]")].map(node => node.dataset.geologyTab),
            activeTab: section.querySelector("[data-geology-tab].is-active")?.dataset.geologyTab || "",
            works: section.querySelector("[data-geology-works]")?.dataset.geologyWorks || null,
            worksLevel: Number(section.querySelector("[data-geology-works]")?.dataset.geologyWorksLevel || 0),
            sectionOverflow: section.scrollWidth - section.clientWidth,
            documentOverflow: document.documentElement.scrollWidth - innerWidth,
            touchTargets: ["prospect", "mine", "terrace", "drain"].map(name => actions(name)).filter(Boolean)
                .map(button => Math.round(button.getBoundingClientRect().height)),
        };
    });
    const stepNext = async () => {
        const before = (await readGround()).tile;
        await page.locator('[data-transition-survey-step="1"]').click();
        await page.waitForFunction(previous => {
            const survey = document.querySelector("[data-geology-section] [data-geology]");
            return survey && survey.dataset.geologyTile !== previous;
        }, before, { timeout: 15000 });
        return (await readGround()).tile;
    };
    const stepUntil = async (predicate, max = 16) => {
        let ground = await readGround();
        for (let attempt = 0; attempt < max && !predicate(ground); attempt++) {
            await stepNext();
            ground = await readGround();
        }
        return ground;
    };
    const clickAction = async name => {
        await page.locator(`[data-geology-action="${name}"]`).click();
        await page.locator("[data-geology-result]").waitFor({ state: "visible", timeout: 10000 });
        await page.waitForTimeout(140);
        return readGround();
    };

    try {
        await page.goto(baseUrl + "/", { waitUntil: "domcontentloaded" });
        await page.waitForTimeout(700);
        await page.locator("#world-seed-input").fill(String(seed));
        await page.locator("#player-name-input").fill("Ground Warden");
        await page.locator("#start-new-game-btn").click();
        await page.locator("#start-screen").waitFor({ state: "hidden", timeout: 45000 });
        await page.waitForFunction(async () => (await import("./js/core/state.js")).state.hasStarted, null, { timeout: 30000 });
        await page.evaluate(async () => {
            const { state } = await import("./js/core/state.js");
            state.isPaused = true;
            state.resources.gold = Math.max(900, Number(state.resources.gold) || 0);
            state.resources.stone = Math.max(400, Number(state.resources.stone) || 0);
            state.resources.wood = Math.max(300, Number(state.resources.wood) || 0);
            state.resources.food = Math.max(400, Number(state.resources.food) || 0);
        });

        await openExplore();
        let ground = await readGround();
        assert.equal(ground.points.length, 10, "all ten 1.4 points must render");
        assert.deepEqual(ground.points, Array.from({ length: 10 }, (_, index) => "1.4." + (index + 1)));
        assert.ok(ground.activePoints >= 6, "the active soil area must carry at least six real 1.4 facts");
        assert.equal(ground.fractions.length, 7, "clay, sand, gravel, rock, silt, humus and chalk");
        assert.ok(Math.abs(ground.fractionTotal - 1) < 0.02, "the soil mixture must be a real normalized composition");
        assert.ok(ground.fertility >= 8 && ground.fertility <= 100);
        assert.ok(ground.erosion >= 0 && ground.erosion <= 1);
        assert.ok(ground.floodRisk >= 0 && ground.floodRisk <= 1);
        assert.ok(ground.bearing > 0 && ground.bearing <= 1);
        assert.ok(ground.workFactor >= 0.78);
        assert.ok(ground.soil.length > 2 && ground.region.length > 2);
        assert.ok(ground.neighbours.length >= 1, "the survey must name a neighbouring geological region");
        assert.ok(ground.sectionOverflow <= 1, "the 1.4 section must not scroll horizontally: " + ground.sectionOverflow);
        assert.equal(ground.documentOverflow, 0, "the page must not scroll horizontally");
        if (viewport.width < 700) assert.ok(ground.touchTargets.every(size => size >= 44), "44px touch targets: " + ground.touchTargets);
        await page.locator("[data-geology-section]").scrollIntoViewIfNeeded();
        const initial = await screenshot("survey");

        // A real deposit: step to the largest reachable geology proof, then
        // prospect it through the visible button and take real material.
        ground = await stepUntil(data => data.deposit && !data.prospectDisabled);
        assert.ok(ground.deposit, "the bounded survey must reach a mineral deposit");
        assert.equal(ground.prospectDisabled, false, "an unverified deposit must offer prospection");
        const depositTile = ground.tile;
        const beforeProspect = await page.evaluate(async () => (await import("./js/core/state.js")).state.resources.gold);
        const prospected = await clickAction("prospect");
        assert.equal(prospected.depositVerified, true, "prospection must verify the deposit");
        assert.match(prospected.result, /PROSPEKTION/);
        assert.equal(prospected.mineDisabled, false, "a verified deposit must offer extraction");
        const beforeMine = await page.evaluate(async () => {
            const { state } = await import("./js/core/state.js");
            return { gold: state.resources.gold, stone: state.resources.stone };
        });
        const mined = await clickAction("mine");
        assert.ok(mined.remaining < prospected.remaining, "extraction must lower the finite reserve");
        assert.ok(mined.scar > 0, "extraction must leave a soil scar that recovers over years");
        assert.match(mined.result, /ABBAU/);
        const afterMine = await page.evaluate(async () => {
            const { state } = await import("./js/core/state.js");
            return { gold: state.resources.gold, stone: state.resources.stone };
        });
        assert.ok(afterMine.gold > beforeMine.gold || afterMine.stone > beforeMine.stone,
            "extraction must pay the existing stone or gold treasury");
        assert.ok(afterMine.gold >= 0 && afterMine.stone >= 0);

        // The permanent works: open it from the works deck and prove that it
        // schedules a real annual output from the same finite deposit.
        assert.deepEqual(ground.tabs, ["overview", "soil", "strata", "works", "caves", "compendium"]);
        await page.locator('[data-geology-tab="works"]').click();
        await page.locator('[data-geology-panel="works"]').waitFor({ state: "visible", timeout: 10000 });
        const worksButton = page.locator('[data-geology-panel="works"] [data-geology-action="openMine"]');
        assert.equal(await worksButton.isDisabled(), false, "a verified deposit must offer a permanent works");
        await worksButton.click();
        await page.locator("[data-geology-works]").waitFor({ state: "visible", timeout: 10000 });
        const works = await page.evaluate(async () => {
            const { state } = await import("./js/core/state.js");
            const { geologySurveyAt } = await import("./js/systems/geology.js");
            return { pulse: Boolean(state.geology?.worksOpened), sample: geologySurveyAt(...document.querySelector("[data-geology]").dataset.geologyTile.split(":").map(Number)).sample.works };
        });
        assert.equal(works.pulse, true, "the works must enter the persistent ledger");
        assert.ok(works.sample && works.sample.level === 1 && works.sample.annualOutput > 0);
        await page.locator('[data-geology-tab="overview"]').click();
        await page.locator('[data-geology-panel="overview"]').waitFor({ state: "visible", timeout: 10000 });

        // Terracing: a real, paid slope work that lowers erosion.
        ground = await stepUntil(data => !data.terraceDisabled);
        assert.equal(ground.terraceDisabled, false, "the survey must reach an erodible slope");
        const terraceTile = ground.tile;
        const beforeTerrace = await page.evaluate(async () => {
            const { state } = await import("./js/core/state.js");
            return { stone: state.resources.stone, gold: state.resources.gold };
        });
        const terraced = await clickAction("terrace");
        assert.equal(terraced.terrace, true, "the terrace must appear as an active work");
        const afterTerrace = await page.evaluate(async () => {
            const { state } = await import("./js/core/state.js");
            return { stone: state.resources.stone, gold: state.resources.gold };
        });
        assert.equal(afterTerrace.stone, beforeTerrace.stone - 12, "terracing costs 12 stone");
        assert.equal(afterTerrace.gold, beforeTerrace.gold - 4, "terracing costs 4 gold");
        assert.ok(terraced.erosion <= ground.erosion, "the terrace must not increase erosion");

        // Drainage: a real flood-plain work that lowers the risk.
        ground = await stepUntil(data => !data.drainDisabled && data.floodplain);
        assert.equal(ground.drainDisabled, false, "the survey must reach a flood plain");
        assert.equal(ground.floodplain, true);
        const drainTile = ground.tile;
        const beforeDrain = await page.evaluate(async () => {
            const { state } = await import("./js/core/state.js");
            return { wood: state.resources.wood, stone: state.resources.stone };
        });
        const drained = await clickAction("drain");
        assert.equal(drained.drainage, true, "the drainage must appear as an active work");
        const afterDrain = await page.evaluate(async () => {
            const { state } = await import("./js/core/state.js");
            return { wood: state.resources.wood, stone: state.resources.stone };
        });
        assert.equal(afterDrain.wood, beforeDrain.wood - 8, "drainage costs 8 wood");
        assert.equal(afterDrain.stone, beforeDrain.stone - 6, "drainage costs 6 stone");
        assert.ok(drained.floodRisk < ground.floodRisk, "drainage must lower the real flood risk");

        // The chemistry deck: eight measured values and five real treatments.
        await page.locator('[data-geology-tab="soil"]').click();
        await page.locator('[data-geology-panel="soil"]').waitFor({ state: "visible", timeout: 10000 });
        const chemCount = await page.locator('[data-geology-panel="soil"] [data-geology-chem]').count();
        const treatmentButtons = page.locator('[data-geology-panel="soil"] [data-geology-treatment]');
        assert.equal(chemCount, 8, "pH, N, P, K, humus, salinity, compaction and index must render");
        assert.equal(await treatmentButtons.count(), 5, "all five soil treatments must be offered");
        const beforeTreatment = await page.evaluate(async () => (await import("./js/core/state.js")).state.geology?.treatments || 0);
        const enabledTreatment = page.locator('[data-geology-panel="soil"] [data-geology-treatment]:not([disabled])').first();
        assert.equal(await enabledTreatment.count(), 1, "at least one treatment must be usable on the worked ground");
        await enabledTreatment.click();
        await page.waitForFunction(async before => ((await import("./js/core/state.js")).state.geology?.treatments || 0) > before, beforeTreatment, { timeout: 10000 });
        const treated = await page.evaluate(async () => {
            const [{ state }, { geologyCompendium }] = await Promise.all([
                import("./js/core/state.js"), import("./js/systems/geology.js"),
            ]);
            return { treatments: state.geology?.treatments || 0, compendium: geologyCompendium().total };
        });
        assert.ok(treated.treatments > beforeTreatment, "a treatment must enter the persistent ledger");
        assert.ok(treated.compendium >= 5, "surveying must fill the compendium");
        await page.locator('[data-geology-tab="overview"]').click();
        await page.locator('[data-geology-panel="overview"]').waitFor({ state: "visible", timeout: 10000 });

        await page.locator("[data-geology-section]").scrollIntoViewIfNeeded();
        const worked = await screenshot("worked");

        const saved = await page.evaluate(async () => {
            const [{ state }, save] = await Promise.all([import("./js/core/state.js"), import("./js/core/save-runtime.js")]);
            const snapshot = save.createSaveSnapshot();
            return {
                hasSave: Boolean(snapshot),
                tiles: Object.keys(snapshot.geology?.tiles || {}).length,
                mined: snapshot.geology?.mined || 0,
                terraced: snapshot.geology?.terraced || 0,
                drained: snapshot.geology?.drained || 0,
                works: snapshot.geology?.worksOpened || 0,
                treatments: snapshot.geology?.treatments || 0,
                compendium: Object.values(snapshot.geology?.compendium || {}).reduce((sum, list) => sum + (Array.isArray(list) ? list.length : 0), 0),
                currentTiles: Object.keys(state.geology?.tiles || {}).length,
            };
        });
        assert.ok(saved.hasSave, "the normal save runtime must expose a snapshot");
        assert.ok(saved.tiles >= 2, "prospect, terrace and drainage must enter the normal save");
        assert.ok(saved.mined >= 1 && saved.terraced >= 1 && saved.drained >= 1);
        assert.ok(saved.works >= 1, "the permanent works must enter the normal save");
        assert.ok(saved.treatments >= 1, "the soil treatment must enter the normal save");
        assert.ok(saved.compendium >= 5, "the compendium must enter the normal save");

        // The player's own save button and Continue path, not a test-only restore.
        if (await page.locator("#command-modal").isVisible()) {
            await page.locator("#command-close").click();
            await page.locator("#command-modal").waitFor({ state: "hidden", timeout: 10000 });
        }
        await page.locator("#save-btn").click();
        await page.waitForTimeout(500);
        await page.reload({ waitUntil: "domcontentloaded" });
        await page.locator("#start-screen").waitFor({ state: "visible", timeout: 30000 });
        await page.locator("#continue-game-btn").waitFor({ state: "visible", timeout: 10000 });
        assert.equal(await page.locator("#continue-game-btn").isDisabled(), false, "the local save must be available to continue");
        await page.locator("#continue-game-btn").click();
        await page.waitForFunction(async () => (await import("./js/core/state.js")).state.hasStarted, null, { timeout: 45000 });
        await page.evaluate(async () => {
            const { state } = await import("./js/core/state.js");
            state.isPaused = true;
        });
        await openExplore();
        const restored = await page.evaluate(async tiles => {
            const [{ state }, { geologySurveyAt }] = await Promise.all([
                import("./js/core/state.js"), import("./js/systems/geology.js"),
            ]);
            const [dx, dy] = tiles.deposit.split(":").map(Number);
            const [tx, ty] = tiles.terrace.split(":").map(Number);
            const [wx, wy] = tiles.drain.split(":").map(Number);
            const deposit = geologySurveyAt(dx, dy).sample;
            const terrace = geologySurveyAt(tx, ty).sample;
            const drainage = geologySurveyAt(wx, wy).sample;
            return {
                tiles: Object.keys(state.geology?.tiles || {}).length,
                mined: state.geology?.mined || 0,
                depositVerified: deposit.deposit?.verified,
                depositRemaining: deposit.deposit?.remaining,
                terraceActive: terrace.terrace?.active,
                drainageActive: drainage.drainage?.active,
                worksActive: Boolean(deposit.works && !deposit.works.sealed),
                compendium: Object.values(state.geology?.compendium || {}).reduce((sum, list) => sum + (Array.isArray(list) ? list.length : 0), 0),
                floodRisk: drainage.flood.risk,
            };
        }, { deposit: depositTile, terrace: terraceTile, drain: drainTile });
        assert.ok(restored.tiles >= 2, "the geology ledger must survive the player save path");
        assert.ok(restored.mined >= 1, "extraction must survive the player save path");
        assert.equal(restored.depositVerified, true, "the verified deposit must survive the player save path");
        assert.ok(restored.depositRemaining < prospected.remaining, "the remaining reserve must survive");
        assert.equal(restored.terraceActive, true, "the terrace must survive the player save path");
        assert.equal(restored.drainageActive, true, "the drainage must survive the player save path");
        assert.equal(restored.worksActive, true, "the permanent works must survive the player save path");
        assert.ok(restored.compendium >= 5, "the compendium must survive the player save path");
        assert.ok(restored.floodRisk < ground.floodRisk, "the restored drainage must still lower flood risk");
        const restoredShot = await screenshot("restored");
        assert.deepEqual(errors, [], "the player path must stay free of page/console errors");

        const result = {
            viewport,
            ground: { ...ground, deposit: ground.deposit, cave: ground.cave, fractions: ground.fractions.length },
            prospected,
            mined,
            terraced,
            drained,
            saved,
            restored,
            screenshots: { initial, worked, restoredShot },
        };
        report.viewports.push(result);
        await context.close();
        return result;
    } catch (error) {
        await screenshot("failure").catch(() => {});
        await context.close();
        throw error;
    }
}

const requested = (process.env.GEOLOGY_UI_VIEWPORTS || "1440x900,390x844").split(",").map(value => {
    const [width, height] = value.trim().split("x").map(Number);
    return { width, height };
});
try {
    for (const viewport of requested) report.viewports.push(await runViewport(viewport));
    report.ok = true;
    console.log(JSON.stringify(report, null, 2));
} finally {
    await browser.close();
    if (server) await new Promise(done => server.close(done));
}
