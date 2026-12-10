// Player proof for 1.3 Trees and Vegetation.
// Founds a realm through the visible start controls, opens the Explore deck,
// reads all fifteen points on a real forest parcel, fells three trees through
// the rendered buttons, checks stock/wood/stumps, plants saplings through the
// existing crew, saves the realm once, and captures desktop + smartphone
// references. It also pans the map onto the felled tile at ground zoom so the
// stump overlay is visible in the screenshot.
//
// Usage: node tests/browser/tree-vegetation-ui.mjs
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdir, readFile } from "node:fs/promises";
import { dirname, extname, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { browserLaunchOptions, checkBrowser, printBrowserHelp } from "./browser-preflight.mjs";

const gameRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
process.chdir(gameRoot);
const seed = Number(process.env.TREE_UI_SEED || 20261129);
const OUT = resolve(process.env.TREE_UI_OUT || "artifacts/tree-vegetation");
const remoteBase = (process.env.TREE_UI_BASE_URL || "").trim().replace(/\/$/, "");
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

async function runViewport(viewport, index) {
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
        const path = resolve(OUT, `tree-vegetation-${viewport.width}x${viewport.height}-${name}.png`);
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
        // The Explore deck hydrates progressively and only advances the tree
        // survey when its section is in view. Scroll the deck to the section,
        // then wait for the bounded 15-point grid to finish mounting.
        await page.locator("[data-tree-vegetation-section]").waitFor({ state: "attached", timeout: 30000 });
        await page.evaluate(() => {
            const content = document.querySelector(".command-panel-content");
            const section = document.querySelector("[data-tree-vegetation-section]");
            if (content && section) {
                content.scrollTop = section.offsetTop - 100;
                content.dispatchEvent(new Event("scroll", { bubbles: true }));
            }
        });
        await page.waitForFunction(() => document.querySelectorAll("[data-tree-point]").length === 15, null, { timeout: 30000 });
    };
    const readParcel = async () => {
        // The Explore deck hydrates in bounded slices and only advances the
        // tree survey while its section is in view. A refresh can reset the
        // deck scroll, so put the section back in view before every read.
        await page.evaluate(() => {
            const content = document.querySelector(".command-panel-content");
            const section = document.querySelector("[data-tree-vegetation-section]");
            if (content && section) {
                content.scrollTop = section.offsetTop - 100;
                content.dispatchEvent(new Event("scroll", { bubbles: true }));
            }
        });
        await page.waitForFunction(() => {
            const section = document.querySelector("[data-tree-vegetation-section]");
            return Boolean(section?.querySelector("[data-tree-vegetation]"))
                && section.querySelectorAll("[data-tree-point]").length === 15;
        }, null, { timeout: 30000 });
        return page.evaluate(() => {
        const section = document.querySelector("[data-tree-vegetation-section]");
        const survey = section.querySelector("[data-tree-vegetation]");
        const fell = section.querySelector('[data-tree-vegetation-action="fell"]');
        const plant = section.querySelector('[data-tree-vegetation-action="plant"]');
        const gather = section.querySelector('[data-tree-vegetation-action="gather"]');
        const firebreak = section.querySelector('[data-tree-vegetation-action="firebreak"]');
        const clearStump = section.querySelector('[data-tree-vegetation-action="clearStump"]');
        const hedgeButton = section.querySelector('[data-tree-vegetation-action="hedge"]');
        const medicineButton = section.querySelector('[data-tree-vegetation-action="medicine"]');
        const speciesSelect = section.querySelector('[data-tree-plant-species]');
        const hedge = section.querySelector('[data-tree-hedge]');
        return {
            tile: survey.dataset.treeVegetationTile,
            kind: survey.dataset.treeVegetation,
            leaf: survey.dataset.treeLeaf,
            points: [...section.querySelectorAll("[data-tree-point]")].map(node => node.dataset.treePoint),
            activePoints: section.querySelectorAll("[data-tree-point].is-active").length,
            species: [...section.querySelectorAll("[data-tree-species]")].map(node => node.textContent.trim()),
            individuals: section.querySelectorAll("[data-tree-individual]").length,
            layers: [...section.querySelectorAll("[data-tree-layer]")].map(node => node.dataset.treeLayer),
            rare: [...section.querySelectorAll("[data-tree-rare]")].map(node => node.dataset.treeRare),
            soil: section.querySelector("[data-tree-soil]")?.dataset.treeSoil,
            altitude: section.querySelector("[data-tree-altitude]")?.dataset.treeAltitude,
            fire: section.querySelector("[data-tree-fire]")?.dataset.treeFire,
            fireRisk: Number(section.querySelector("[data-tree-fire]")?.dataset.treeFireRisk || 0),
            phase: section.querySelector("[data-tree-phase]")?.dataset.treePhase,
            stumps: Number(section.querySelector("[data-tree-vegetation] .tree-survey__badge b")?.textContent || 0),
            planted: Number(section.querySelector("[data-tree-planted]")?.dataset.treePlanted || 0),
            established: Number(section.querySelector("[data-tree-established-count]")?.dataset.treeEstablishedCount || 0),
            soilEffect: section.querySelector("[data-tree-soil-effect]")?.dataset.treeSoilEffect || "",
            firebreak: section.querySelector("[data-tree-firebreak]")?.dataset.treeFirebreak || "",
            hedge: hedge?.dataset.treeHedge || null,
            hedgeActive: hedge?.dataset.treeHedgeActive === "1",
            cohorts: section.querySelectorAll("[data-tree-cohort]").length,
            cohortStages: [...section.querySelectorAll("[data-tree-cohort]")].map(node => node.dataset.treeCohortStage),
            traits: section.querySelectorAll("[data-tree-trait]").length,
            regeneration: Number(section.querySelector("[data-tree-regeneration]")?.dataset.treeRegeneration || 0),
            herbs: Number(section.querySelector("[data-tree-herbs]")?.dataset.treeHerbs || 0),
            speciesOptions: speciesSelect ? [...speciesSelect.options].map(option => option.value) : [],
            fellDisabled: !fell || fell.disabled,
            plantDisabled: !plant || plant.disabled,
            gatherDisabled: !gather || gather.disabled,
            firebreakDisabled: !firebreak || firebreak.disabled,
            clearStumpDisabled: !clearStump || clearStump.disabled,
            hedgeDisabled: !hedgeButton || hedgeButton.disabled,
            medicineDisabled: !medicineButton || medicineButton.disabled,
            sectionOverflow: section.scrollWidth - section.clientWidth,
            documentOverflow: document.documentElement.scrollWidth - innerWidth,
            touchTargets: [fell, plant, gather, firebreak, clearStump, hedgeButton, medicineButton].filter(Boolean).map(button => Math.round(button.getBoundingClientRect().height)),
        };
        });
    };
    const stepNext = async () => {
        const before = (await readParcel()).tile;
        await page.locator('[data-transition-survey-step="1"]').click();
        await page.waitForFunction(previous => {
            const section = document.querySelector("[data-tree-vegetation-section]");
            return section?.querySelector("[data-tree-vegetation]")?.dataset.treeVegetationTile !== previous;
        }, before, { timeout: 10000 });
        return (await readParcel()).tile;
    };
    const clickFell = async () => {
        await page.locator('[data-tree-vegetation-action="fell"]').click();
        await page.locator('[data-tree-result]').waitFor({ state: "visible", timeout: 10000 });
        await page.waitForTimeout(120);
    };
    const frameCanvas = async (tile, name) => {
        if (await page.locator("#command-modal").isVisible()) {
            await page.locator("#command-close").click();
            await page.locator("#command-modal").waitFor({ state: "hidden", timeout: 10000 });
        }
        await page.evaluate(async tile => {
            const [{ state }, camera, config, notes] = await Promise.all([
                import("./js/core/state.js"), import("./js/presentation/camera.js"),
                import("./js/core/config.js"), import("./js/presentation/event-notifications.js"),
            ]);
            notes.clearTimelineNotifications();
            document.querySelector("#action-toast")?.classList.add("hidden");
            document.querySelector("#big-message-close")?.click?.();
            const [x, y] = tile.split(":").map(Number);
            state.zoom = 4.2;
            state.zoomTarget = 4.2;
            state.zoomAnchor = null;
            state.camera.x = (x + 0.5) * config.CELL * state.zoom - state.canvas.width / 2;
            state.camera.y = (y + 0.5) * config.CELL * state.zoom - state.canvas.height / 2;
            camera.clampCamera();
            state.needsRender = true;
        }, tile);
        await page.waitForTimeout(750);
        await page.evaluate(async () => {
            const notes = await import("./js/presentation/event-notifications.js");
            notes.clearTimelineNotifications();
            document.querySelector("#action-toast")?.classList.add("hidden");
            document.querySelector("#big-message-close")?.click?.();
        });
        await page.waitForTimeout(250);
        const path = resolve(OUT, `tree-vegetation-${viewport.width}x${viewport.height}-${name}.png`);
        await page.locator("#canvas").screenshot({ path });
        return path;
    };

    try {
        await page.goto(baseUrl + "/", { waitUntil: "domcontentloaded" });
        await page.waitForTimeout(700);
        await page.locator("#world-seed-input").fill(String(seed));
        await page.locator("#player-name-input").fill("Tree Warden");
        await page.locator("#start-new-game-btn").click();
        await page.locator("#start-screen").waitFor({ state: "hidden", timeout: 45000 });
        await page.waitForFunction(async () => (await import("./js/core/state.js")).state.hasStarted, null, { timeout: 30000 });
        await page.evaluate(async () => {
            const { state } = await import("./js/core/state.js");
            state.isPaused = true;
            state.resources.gold = Math.max(500, Number(state.resources.gold) || 0);
            state.resources.food = Math.max(500, Number(state.resources.food) || 0);
            state.resources.wood = Math.max(200, Number(state.resources.wood) || 0);
        });

        await openExplore();
        let parcel = await readParcel();
        for (let attempt = 0; attempt < 8 && (parcel.kind !== "wood" || parcel.fellDisabled); attempt++) {
            await stepNext();
            parcel = await readParcel();
        }
        assert.equal(parcel.points.length, 15, "all fifteen 1.3 points must render");
        assert.deepEqual(parcel.points, Array.from({ length: 15 }, (_, i) => "1.3." + (i + 1)));
        assert.equal(parcel.kind, "wood", "the survey must reach a real wood: " + JSON.stringify(parcel));
        assert.equal(parcel.fellDisabled, false, "a wooded parcel must offer felling");
        assert.ok(parcel.species.length >= 1 && parcel.individuals >= 1, "named canopy and stems");
        assert.ok(parcel.cohorts >= 1, "the parcel must name at least one aging cohort");
        assert.ok(parcel.traits >= 1, "the parcel must expose the species traits that drive yield and growth");
        assert.equal(parcel.hedgeDisabled, false, "a wooded parcel must offer a real hedge investment");
        assert.equal(parcel.layers.length, 6, "shrubs, hedges, flowers, grasses, ferns, herbs");
        assert.ok(parcel.rare.length >= 1, "a rich wood must name at least one rare plant");
        assert.ok(["poor", "thin", "moderate", "rich", "deep"].includes(parcel.soil));
        assert.ok(parcel.altitude.length > 2);
        assert.ok(["low", "moderate", "high", "severe", "extreme"].includes(parcel.fire));
        assert.ok(["leaf", "budding", "turning", "bare", "evergreen"].includes(parcel.phase));
        assert.ok(parcel.speciesOptions.length >= 1, "the parcel must offer a native species choice");
        assert.equal(parcel.gatherDisabled, false, "a wood must offer a real gather action");
        assert.equal(parcel.firebreakDisabled, false, "a wood must offer a firebreak action");
        assert.equal(parcel.soilEffect, "no local effect", "an untouched parcel must name its neutral soil state");
        assert.equal(await page.locator("[data-tree-soil-effect] small").innerText(), "SOIL EFFECT", "the parcel must label its soil effect in English");
        assert.ok(parcel.sectionOverflow <= 1, "the 1.3 section must not scroll horizontally: " + parcel.sectionOverflow);
        assert.equal(parcel.documentOverflow, 0, "the page must not scroll horizontally");
        if (viewport.width < 700) assert.ok(parcel.touchTargets.every(size => size >= 44), "44px touch targets: " + parcel.touchTargets);
        await page.locator("[data-tree-vegetation-section]").scrollIntoViewIfNeeded();
        const initial = await screenshot("parcel");
        const mapBefore = await frameCanvas(parcel.tile, "map-before");
        await openExplore();

        const before = await page.evaluate(async tile => {
            const [{ state }, { getResourceNodeAt }] = await Promise.all([
                import("./js/core/state.js"), import("./js/systems/resource-geography.js"),
            ]);
            const [x, y] = tile.split(":").map(Number);
            const node = getResourceNodeAt(x, y);
            return { stock: node.forestStock, wood: state.resources.wood, stumps: state.treeVegetation ? Object.keys(state.treeVegetation.tiles).length : 0 };
        }, parcel.tile);
        await clickFell();
        await clickFell();
        await clickFell();
        const afterFell = await readParcel();
        const felled = await page.evaluate(async tile => {
            const [{ state }, { getResourceNodeAt }] = await Promise.all([
                import("./js/core/state.js"), import("./js/systems/resource-geography.js"),
            ]);
            const [x, y] = tile.split(":").map(Number);
            const node = getResourceNodeAt(x, y);
            return {
                stock: node.forestStock, wood: state.resources.wood,
                record: state.treeVegetation?.tiles[tile]?.felled.length || 0,
                revision: state.terrainCacheRevision,
                result: document.querySelector("[data-tree-result]")?.textContent.trim() || "",
            };
        }, parcel.tile);
        assert.equal(afterFell.soilEffect, "Humus -0.036 · Compaction +0.084",
            "the felling must report the real English soil intervention");
        assert.equal(afterFell.stumps, 3, "three stumps must be visible in the survey");
        assert.equal(felled.record, 3, "three felled records in the bounded ledger");
        assert.ok(felled.stock < before.stock, "the shared forest stock must fall");
        assert.equal(felled.wood, before.wood + (before.stock - felled.stock), "wood comes from the removed stock");
        assert.ok(felled.result.length > 0, "the player sees a result message");
        const afterFelling = await screenshot("felled");

        // The parcel now exposes the deepened 1.3 actions: a real gather visit,
        // a firebreak in the existing succession model and stump clearing. Each
        // writes through an already shared system and keeps the same tile in view.
        await page.locator('[data-tree-vegetation-action="gather"]').click();
        await page.locator("[data-tree-result]").waitFor({ state: "visible", timeout: 10000 });
        await page.waitForTimeout(120);
        const gathered = await page.evaluate(async () => {
            const { state } = await import("./js/core/state.js");
            return {
                history: state.forestGathering?.history?.length || 0,
                message: document.querySelector("[data-tree-result]")?.textContent.trim() || "",
            };
        });
        assert.ok(gathered.history >= 1, "the gather action must write the existing forest-gathering ledger");
        assert.ok(gathered.message.length > 0, "the gather action must report its real goods");

        // A hedge is a player-built, aging feature. Plant it through the visible
        // control and verify the shared ledger and the fire/soil reading change.
        const fireBeforeHedge = (await readParcel()).fireRisk;
        await page.locator('[data-tree-vegetation-action="hedge"]').click();
        await page.locator("[data-tree-result]").waitFor({ state: "visible", timeout: 10000 });
        await page.waitForTimeout(120);
        const hedged = await readParcel();
        assert.equal(hedged.hedgeActive, true, "the planted hedge must appear as active");
        assert.ok(hedged.hedge, "the hedge species must be named in the survey");
        assert.ok(hedged.fireRisk < fireBeforeHedge, "the hedge must change the parcel fire reading");

        if ((await readParcel()).medicineDisabled) {
            await page.locator('[data-tree-vegetation-action="gather"]').click();
            await page.locator("[data-tree-result]").waitFor({ state: "visible", timeout: 10000 });
            await page.waitForTimeout(120);
        }
        const medicineBefore = await page.evaluate(async () => (await import("./js/core/state.js")).state.health?.medicineStock || 0);
        assert.equal((await readParcel()).medicineDisabled, false, "gathered medicinal plants must enable the medicine action");
        await page.locator('[data-tree-vegetation-action="medicine"]').click();
        await page.locator("[data-tree-result]").waitFor({ state: "visible", timeout: 10000 });
        await page.waitForTimeout(120);
        const medicineAfter = await page.evaluate(async () => (await import("./js/core/state.js")).state.health?.medicineStock || 0);
        assert.ok(medicineAfter > medicineBefore, "the medicine action must move real stock into royal medicine");

        await page.locator('[data-tree-vegetation-action="firebreak"]').click();
        await page.locator("[data-tree-result]").waitFor({ state: "visible", timeout: 10000 });
        await page.waitForTimeout(120);
        const protectedParcel = await readParcel();
        assert.equal(protectedParcel.firebreak, "active", "the firebreak must be visible in the parcel");

        await page.locator('[data-tree-vegetation-action="clearStump"]').click();
        await page.locator("[data-tree-result]").waitFor({ state: "visible", timeout: 10000 });
        await page.waitForTimeout(120);
        assert.equal((await readParcel()).stumps, 2, "clearing one stump must leave two visible stumps");

        let planted = null;
        if ((await readParcel()).plantDisabled) {
            await clickFell();
            await clickFell();
            await clickFell();
        }
        const goldBefore = await page.evaluate(async () => (await import("./js/core/state.js")).state.resources.gold);
        if (!(await readParcel()).plantDisabled) {
            const speciesSelect = page.locator('[data-tree-plant-species]');
            if (await speciesSelect.count()) {
                const options = await speciesSelect.locator('option').evaluateAll(nodes => nodes.map(node => node.value));
                if (options.length > 1) await speciesSelect.selectOption(options[1]);
            }
            await page.locator('[data-tree-vegetation-action="plant"]').click();
            await page.locator('[data-tree-result]').waitFor({ state: "visible", timeout: 10000 });
            await page.waitForTimeout(150);
            const afterPlant = await readParcel();
            const resource = await page.evaluate(async () => {
                const { state } = await import("./js/core/state.js");
                const tiles = Object.values(state.treeVegetation?.tiles || {});
                const saplings = tiles.reduce((sum, record) => sum + (record.planted?.length || 0), 0);
                return {
                    gold: state.resources.gold, food: state.resources.food,
                    planted: state.treeVegetation?.planted || 0, saplings,
                    species: Object.values(state.treeVegetation?.tiles || {}).flatMap(record => record.planted || []).at(-1)?.species || "",
                    survey: Number(document.querySelector("[data-tree-planted]")?.dataset.treePlanted || 0),
                    message: document.querySelector("[data-tree-result]")?.textContent.trim() || "",
                };
            });
            assert.ok(resource.saplings >= 1, "planting must write sapling records");
            assert.equal(resource.gold, goldBefore - 8, "the existing planting crew costs 8 gold");
            assert.ok(resource.planted >= 1, "the planting counter is persisted");
            assert.ok(parcel.speciesOptions.includes(resource.species), "the planted species must be a recommended native species");
            assert.match(resource.message, /seedlings|planted|established/i);
            planted = { ...resource, survey: afterPlant.planted };
        }
        assert.ok(planted, "the forest crew must accept an afforestation order after opening a gap");
        await screenshot("planted");

        // Pan the real map onto the felled parcel at ground zoom so the stump
        // overlay is visible, then leave the deck for a clean player frame.
        const mapShot = await frameCanvas(parcel.tile, "map-stumps");

        const saved = await page.evaluate(async () => {
            const [{ state }, save] = await Promise.all([import("./js/core/state.js"), import("./js/core/save-runtime.js")]);
            const snapshot = save.createSaveSnapshot();
            return { hasSaveModule: Boolean(snapshot), tiles: Object.keys(snapshot.treeVegetation?.tiles || {}).length };
        });
        assert.ok(saved.hasSaveModule, "the save runtime exposes the normal snapshot");
        assert.ok(saved.tiles >= 1, "the felled/planted parcel enters the normal save");

        // Change the season through the realm clock and reopen the survey; the
        // leaf phase and seasonal flora are read from the same changed state.
        const leafBeforeSeason = (await readParcel()).leaf;
        await page.evaluate(async () => {
            const { state } = await import("./js/core/state.js");
            state.dayOfYear = 350;
            state.seasonIndex = 3;
            state.needsRender = true;
        });
        if (!(await page.locator("#command-modal").isVisible())) await openExplore();
        await page.locator("#command-close").click();
        await page.locator("#command-modal").waitFor({ state: "hidden", timeout: 10000 });
        await openExplore();
        const leafAfterSeason = (await readParcel()).leaf;
        assert.notEqual(leafAfterSeason, leafBeforeSeason, "the seasonal pass must reach the parcel view");
        await page.locator("#command-close").click();
        await page.locator("#command-modal").waitFor({ state: "hidden", timeout: 10000 });

        // The normal save button and Continue path is the player's own load
        // path, not a test-only snapshot. Reload the page and verify the hedge,
        // cohorts and planted parcel survive.
        await page.locator("#save-btn").click();
        await page.waitForTimeout(500);
        await page.reload({ waitUntil: "domcontentloaded" });
        await page.locator("#start-screen").waitFor({ state: "visible", timeout: 30000 });
        await page.locator("#continue-game-btn").waitFor({ state: "visible", timeout: 10000 });
        assert.equal(await page.locator("#continue-game-btn").isDisabled(), false, "the local save must be available to continue");
        await page.locator("#continue-game-btn").click();
        await page.waitForFunction(async () => (await import("./js/core/state.js")).state.hasStarted, null, { timeout: 45000 });
        await openExplore();
        const restoredParcel = await page.evaluate(async tile => {
            const [x, y] = tile.split(":").map(Number);
            const [{ treeVegetationParcelAt }, { state }] = await Promise.all([
                import("./js/systems/tree-vegetation.js"), import("./js/core/state.js"),
            ]);
            const parcel = treeVegetationParcelAt(x, y);
            return {
                hedgeActive: Boolean(parcel.hedge?.active), species: parcel.hedge?.species || null,
                cohorts: parcel.cohorts.length, planted: parcel.planted, stumps: parcel.stumps,
                savedTile: Boolean(state.treeVegetation?.tiles[tile]),
            };
        }, parcel.tile);
        assert.equal(restoredParcel.savedTile, true, "the hedge tile must survive the player save path");
        assert.equal(restoredParcel.hedgeActive, true, "the hedge must survive the player save/load path");
        assert.ok(restoredParcel.cohorts >= 1, "the aging cohorts must survive the player save/load path");
        await screenshot("restored");

        await page.waitForTimeout(250);
        assert.deepEqual(errors, [], "the player path must stay free of page/console errors");

        const result = {
            viewport, parcel: { ...parcel, species: parcel.species.length, individuals: parcel.individuals, rare: parcel.rare.length },
            felled: { ...felled, woodGain: felled.wood - before.wood, stockLoss: before.stock - felled.stock },
            planted, saved, screenshots: { initial, afterFelling, mapBefore, mapShot },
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

const requested = (process.env.TREE_UI_VIEWPORTS || "1440x900,390x844").split(",").map(value => {
    const [width, height] = value.trim().split("x").map(Number);
    return { width, height };
});
try {
    for (const [index, viewport] of requested.entries()) report.viewports.push(await runViewport(viewport, index));
    report.ok = true;
    console.log(JSON.stringify(report, null, 2));
} finally {
    await browser.close();
    if (server) await new Promise(done => server.close(done));
}
