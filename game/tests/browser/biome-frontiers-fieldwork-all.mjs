// Player proof for the complete 1.2.23.2–16 fieldwork route across all fifteen
// frontier biomes. Every stage is opened through the rendered German panel:
// survey, deep survey, four signature steps, five field notes, three steps in
// each of the two orders, and both identity cycles through real annual passes.
// The same route runs at desktop and mobile viewports; every click measures the
// resource grant and every gate is checked once negative and once positive.
//
// Usage: node tests/browser/biome-frontiers-fieldwork-all.mjs
//        FIELDWORK_VIEWPORTS=1440x900 node tests/browser/biome-frontiers-fieldwork-all.mjs
//        FIELDWORK_VIEWPORTS=360x640,390x844 node tests/browser/biome-frontiers-fieldwork-all.mjs
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, extname, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { BIOME_FRONTIER_FIELDWORK } from "../../js/world/biome-frontier-fieldwork.js";
import { browserLaunchOptions, checkBrowser, printBrowserHelp } from "./browser-preflight.mjs";

const gameRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
process.chdir(gameRoot);
const defaultViewports = ["1440x900", "360x640", "390x844", "414x896", "640x360", "844x390", "896x414"];
const requested = (process.env.FIELDWORK_VIEWPORTS || "").split(",").map(value => value.trim()).filter(Boolean);
const viewports = (requested.length ? requested : defaultViewports).map(value => {
    const match = /^(\d{3,4})x(\d{3,4})$/.exec(value);
    if (!match) throw new Error("Invalid FIELDWORK_VIEWPORTS entry: " + value);
    return { width: Number(match[1]), height: Number(match[2]) };
});
const outputDir = resolve(process.env.FIELDWORK_OUT || "artifacts/biome-frontiers-fieldwork-all");
const seed = 20261228;
const families = Object.keys(BIOME_FRONTIER_FIELDWORK);
const mimeTypes = {
    ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8",
    ".css": "text/css; charset=utf-8", ".json": "application/json", ".png": "image/png",
    ".svg": "image/svg+xml", ".woff2": "font/woff2",
};
assert.equal(families.length, 15, "the fieldwork route must cover all fifteen families");

function staticServer() {
    return createServer(async (request, response) => {
        try {
            const url = new URL(request.url || "/", "http://localhost");
            const relative = decodeURIComponent(url.pathname === "/" ? "/index.html" : url.pathname).slice(1);
            const file = resolve(gameRoot, relative);
            if (file !== gameRoot && !file.startsWith(gameRoot + sep)) {
                response.writeHead(403); response.end("Forbidden"); return;
            }
            const body = await readFile(file);
            response.writeHead(200, { "content-type": mimeTypes[extname(file)] || "application/octet-stream", "cache-control": "no-store" });
            response.end(body);
        } catch {
            response.writeHead(404); response.end("Not found");
        }
    });
}

function delta(before, after) {
    return Object.fromEntries(["gold", "food", "wood", "stone"].map(key => [key, Number((Number(after[key]) - Number(before[key])).toFixed(6))]));
}

function rewardDelta(reward = {}) {
    return Object.fromEntries(["gold", "food", "wood", "stone"].map(key => [key, Number(reward[key] || 0)]));
}

function addDelta(...rows) {
    const total = { gold: 0, food: 0, wood: 0, stone: 0 };
    for (const row of rows) for (const key of Object.keys(total)) total[key] += Number(row[key] || 0);
    return Object.fromEntries(Object.entries(total).map(([key, value]) => [key, Number(value.toFixed(6))]));
}

const probe = await checkBrowser();
if (!probe.ok) { printBrowserHelp(probe.error); process.exit(1); }
await mkdir(outputDir, { recursive: true });
const { chromium } = await import("playwright");
const server = staticServer();
await new Promise(done => server.listen(0, "127.0.0.1", done));
const baseUrl = "http://127.0.0.1:" + server.address().port;
const browser = await chromium.launch(browserLaunchOptions());
const report = { seed, baseUrl, families, ok: false, viewports: [] };

async function runViewport(viewport) {
    const artifactBase = `fieldwork-all-${viewport.width}x${viewport.height}`;
    const touch = viewport.width <= 1024;
    const mobile = viewport.width <= 640;
    const context = await browser.newContext({
        viewport: { width: viewport.width, height: viewport.height },
        isMobile: mobile, hasTouch: touch, deviceScaleFactor: mobile ? 2 : 1,
        reducedMotion: "reduce",
    });
    const page = await context.newPage();
    const errors = [];
    const badResponses = [];
    const screenshots = [];
    const checks = {};
    const perFamily = {};
    const minTarget = { width: Infinity, height: Infinity };
    page.on("pageerror", error => errors.push("pageerror: " + error.message));
    page.on("console", message => { if (message.type() === "error") errors.push("console: " + message.text()); });
    page.on("response", response => { if (response.status() >= 400) badResponses.push(response.status() + " " + response.url()); });

    // Dispatch the same click event the player's pointer fires, without
    // Playwright's actionability waits on the five-hundred-control panel.
    // Every target is still measured and its disabled/tooltip state asserted
    // before this dispatch; no shortcut calls the simulation API directly.
    const activate = async locator => {
        await locator.evaluate(element => element.click());
    };
    const capture = async name => {
        await page.waitForTimeout(140);
        const path = resolve(outputDir, `${artifactBase}-${name}.png`);
        await page.screenshot({ path, fullPage: false });
        screenshots.push(path);
    };
    const openPanel = async () => {
        if (!(await page.locator("#command-modal").isVisible())) {
            await activate(page.locator("#command-open-btn"));
            await page.locator("#command-modal").waitFor({ state: "visible", timeout: 10000 });
        }
        const select = page.locator("#command-tab-select");
        if (await select.isVisible()) await select.selectOption("biome");
        else await activate(page.locator('[data-command-tab="biome"]'));
        await page.locator("#command-panel-content [data-biome-frontier]").waitFor({ state: "visible", timeout: 60000 });
        // Narrow viewports mount the tall register in bounded progressive
        // chunks. Wait for the fifteen summaries, then expand every site so
        // the full fieldwork route is mounted before it is read.
        await page.waitForFunction(() => document.querySelectorAll("[data-frontier-site]").length === 15, null, { timeout: 60000 });
        await openAllCards();
    };
    const redraw = async () => {
        // The game already refreshes the open biome ledger on the season
        // boundary. Reuse that real event instead of a full progressive
        // reopen, which lets the test check the exact player refresh path.
        await page.evaluate(() => window.dispatchEvent(new CustomEvent("kac:season-change")));
        await page.waitForFunction(() => document.querySelectorAll("[data-frontier-site]").length === 15, null, { timeout: 20000 });
    };
    const openAllCards = async () => {
        await page.evaluate(async () => {
            for (const card of [...document.querySelectorAll("[data-frontier-site]")]) {
                if (!card.open) card.querySelector("summary")?.click();
                await new Promise(resolve => requestAnimationFrame(() => resolve()));
            }
        });
        await page.waitForFunction(() => document.querySelectorAll("[data-frontier-field-note]").length === 75
            && document.querySelectorAll("[data-frontier-field-order]").length === 30
            && document.querySelectorAll("[data-frontier-field-step]").length === 90, null, { timeout: 20000 });
    };
    const openCard = async family => {
        const target = page.locator(`[data-frontier-family="${family}"]`);
        if (!(await target.evaluate(element => element.open))) {
            await target.locator("summary").evaluate(element => element.click());
            await page.waitForFunction(id => document.querySelector(`[data-frontier-family="${id}"]`)?.open === true, family, { timeout: 10000 });
        }
        return page.locator(`[data-frontier-family="${family}"]`);
    };
    const stateResources = async () => page.evaluate(async () => {
        const { state } = await import("./js/core/state.js");
        return { ...state.resources };
    });
    const setSite = async (family, ops, resources = null) => page.evaluate(async ({ family: familyId, ops: operations, resources: resourcePatch }) => {
        const { state } = await import("./js/core/state.js");
        if (resourcePatch) Object.assign(state.resources, resourcePatch);
        const site = state.biomeFrontiers.sites.find(row => row.family === familyId);
        const setPath = (root, path, value) => {
            const parts = path.split(".");
            let target = root;
            for (const part of parts.slice(0, -1)) target = target[part];
            target[parts[parts.length - 1]] = value;
        };
        for (const operation of operations) {
            if (operation.op === "set") setPath(site, operation.path, operation.value);
            if (operation.op === "add") {
                const parts = operation.path.split(".");
                let target = site;
                for (const part of parts.slice(0, -1)) target = target[part];
                target[parts[parts.length - 1]] = Number(target[parts[parts.length - 1]] || 0) + Number(operation.value || 0);
            }
            if (operation.op === "succession") {
                const { biomeFrontierSummary } = await import("./js/systems/biome-frontiers.js");
                const summary = biomeFrontierSummary().sites.find(row => row.family === familyId);
                const successor = summary?.identity?.catastrophes?.[0];
                site.identity.succession = successor ? { id: successor.id, year: 1, severity: 0.5 } : null;
            }
        }
        return true;
    }, { family, ops, resources });
    const resetAll = async () => page.evaluate(async () => {
        const { state } = await import("./js/core/state.js");
        state.isPaused = true;
        state.year = 1;
        state.biomeFrontiers.lastUpdateYear = 1;
        Object.assign(state.resources, { gold: 100000, food: 100000, wood: 100000, stone: 100000 });
        for (const site of state.biomeFrontiers.sites) {
            site.surveyed = false;
            site.deepSurveyed = false;
            site.condition = 82;
            site.extent = 55;
            site.lastActionYear = 0;
            site.history = [];
            if (site.identity) {
                site.identity.signature = 0;
                site.identity.form = site.family === "magic-transfigured" ? 1 : 0;
                site.identity.relics = [];
                site.identity.climateStage = 0;
                site.identity.heritage = 0;
                site.identity.succession = null;
                site.identity.fieldwork = {
                    notes: [], noteComplete: false, lastNoteYear: 0, lastOrderYear: 0,
                    orders: Object.fromEntries(Object.keys(site.identity.fieldwork.orders || {}).map(id => [id, { stage: 0, lastYear: 0 }])),
                };
            }
        }
        return true;
    });
    const renderGate = async family => {
        await redraw();
        return openCard(family);
    };
    const readGate = async (family, selector, expectedReason, enabled = false, checkRequirement = true) => {
        const card = page.locator(`[data-frontier-family="${family}"]`);
        const button = card.locator(selector);
        const data = await button.evaluate((element, expected) => {
            const note = element.closest("[data-frontier-field-note]");
            const order = element.closest("[data-frontier-field-order]");
            const box = element.getBoundingClientRect();
            return {
                disabled: element.disabled,
                title: element.title,
                width: Math.round(box.width),
                height: Math.round(box.height),
                requirement: note?.querySelector(".biome-frontier__field-requirement")?.textContent?.trim()
                    || order?.querySelector(".biome-frontier__field-step.is-now em")?.textContent?.trim() || "",
                reward: note?.querySelector(".biome-frontier__field-reward")?.textContent?.trim()
                    || order?.querySelector(".biome-frontier__field-order-footer small")?.textContent?.trim() || "",
                expected,
            };
        }, expectedReason);
        assert.equal(data.disabled, !enabled, `${family} ${selector} must be ${enabled ? "enabled" : "disabled"}`);
        if (!enabled) {
            assert.ok(data.title.includes(expectedReason), `${family} ${selector} reason must contain "${expectedReason}" but was "${data.title}"`);
            if (checkRequirement) assert.ok(data.requirement.includes(expectedReason.split(" oder ")[0]), `${family} ${selector} visible requirement must state "${expectedReason}"`);
        }
        assert.ok(data.reward.length > 0, `${family} ${selector} must show its reward`);
        assert.ok(data.width >= 44 && data.height >= 44, `${family} ${selector} must be at least 44x44`);
        minTarget.width = Math.min(minTarget.width, data.width);
        minTarget.height = Math.min(minTarget.height, data.height);
        return data;
    };
    const clickMeasured = async ({ family, selector, expected, wait }) => {
        const card = await openCard(family);
        const button = card.locator(selector);
        assert.equal(await button.count(), 1, `${family} ${selector} must exist`);
        assert.equal(await button.isDisabled(), false, `${family} ${selector} must be enabled`);
        const box = await button.boundingBox();
        assert.ok(box && box.width >= 44 && box.height >= 44, `${family} ${selector} must be a real 44px target`);
        minTarget.width = Math.min(minTarget.width, Math.round(box.width));
        minTarget.height = Math.min(minTarget.height, Math.round(box.height));
        const title = await button.getAttribute("title");
        const reward = await button.evaluate(element => {
            const note = element.closest("[data-frontier-field-note]");
            const order = element.closest("[data-frontier-field-order]");
            return note?.querySelector(".biome-frontier__field-reward")?.textContent?.trim()
                || order?.querySelector(".biome-frontier__field-order-footer small")?.textContent?.trim() || "";
        });
        const before = await stateResources();
        await activate(button);
        await page.waitForFunction(wait.expression, wait.arg, { timeout: 20000 });
        const after = await stateResources();
        const actual = delta(before, after);
        assert.deepEqual(actual, expected, `${family} ${selector} must pay exactly the declared reward and charge exactly the declared cost`);
        assert.ok(title && title.length > 3, `${family} ${selector} must carry a visible German tooltip`);
        assert.ok(reward.length > 0, `${family} ${selector} must show the reward in the card`);
        return { title, reward, actual, before, after };
    };

    try {
        await page.goto(baseUrl + "/", { waitUntil: "domcontentloaded" });
        await page.waitForTimeout(1100);
        await page.locator("#world-seed-input").fill(String(seed));
        await page.locator("#player-name-input").fill("Fieldwork Warden");
        await page.locator("#start-new-game-btn").click();
        await page.locator("#start-screen").waitFor({ state: "hidden", timeout: 45000 });
        await page.waitForTimeout(800);
        await resetAll();
        await openPanel();
        checks.initial = await page.evaluate(() => ({
            cards: document.querySelectorAll("[data-frontier-site]").length,
            notes: document.querySelectorAll("[data-frontier-field-note]").length,
            orders: document.querySelectorAll("[data-frontier-field-order]").length,
            steps: document.querySelectorAll("[data-frontier-field-step]").length,
            byFamily: [...document.querySelectorAll("[data-frontier-site]")].map(card => ({
                family: card.dataset.frontierFamily,
                phase: card.dataset.frontierPhase,
                identity: Boolean(card.querySelector("[data-frontier-identity]")),
                fieldwork: Boolean(card.querySelector("[data-frontier-fieldwork]")),
                notes: card.querySelectorAll("[data-frontier-field-note]").length,
                orders: card.querySelectorAll("[data-frontier-field-order]").length,
                steps: card.querySelectorAll("[data-frontier-field-step]").length,
                body: card.querySelector(".biome-frontier__body")?.children.length || 0,
            })),
        }));
        console.log("FIELDWORK INITIAL", JSON.stringify({ cards: checks.initial.cards, notes: checks.initial.notes, orders: checks.initial.orders, steps: checks.initial.steps }));
        assert.deepEqual({ cards: checks.initial.cards, notes: checks.initial.notes, orders: checks.initial.orders, steps: checks.initial.steps }, { cards: 15, notes: 75, orders: 30, steps: 90 });

        // Negative and positive gate audit. Fixtures only prepare prerequisite
        // state; every button, tooltip, visible requirement and reward line is
        // read back from the mounted panel. Independent families share one
        // render so the six mobile viewports stay inside a practical runtime.
        console.log("FIELDWORK GATES", viewport.width + "x" + viewport.height, "prepare");
        await setSite("savanna-dry-woodland", [
            { op: "set", path: "surveyed", value: true },
            { op: "set", path: "deepSurveyed", value: false },
            { op: "set", path: "identity.fieldwork.notes", value: ["sav-fn-1"] },
            { op: "set", path: "identity.fieldwork.lastNoteYear", value: 0 },
        ], { gold: 0 });
        await setSite("magic-transfigured", [
            { op: "set", path: "identity.fieldwork.notes", value: ["tra-fn-1", "tra-fn-2", "tra-fn-3"] },
            { op: "set", path: "identity.signature", value: 4 },
            { op: "set", path: "identity.form", value: 0 },
        ]);
        await setSite("historic-landform", [
            { op: "set", path: "identity.fieldwork.notes", value: ["his-fn-1", "his-fn-2", "his-fn-3"] },
            { op: "set", path: "identity.signature", value: 2 },
            { op: "set", path: "identity.heritage", value: 0 },
        ]);
        await setSite("climate-shift", [
            { op: "set", path: "identity.fieldwork.notes", value: ["cli-fn-1", "cli-fn-2", "cli-fn-3"] },
            { op: "set", path: "identity.signature", value: 2 },
            { op: "set", path: "identity.climateStage", value: 0 },
        ]);
        await setSite("catastrophe-belt", [
            { op: "set", path: "identity.fieldwork.notes", value: ["cat-fn-1", "cat-fn-2", "cat-fn-3"] },
            { op: "set", path: "identity.signature", value: 2 },
            { op: "set", path: "identity.succession", value: null },
        ]);
        await setSite("magic-primeval", [
            { op: "set", path: "identity.fieldwork.notes", value: ["mag-fn-1", "mag-fn-2", "mag-fn-3"] },
            { op: "set", path: "identity.signature", value: 2 },
            { op: "set", path: "identity.form", value: 0 },
        ]);
        await renderGate("savanna-dry-woodland");
        for (const family of ["magic-transfigured", "historic-landform", "climate-shift", "catastrophe-belt", "magic-primeval"]) await openCard(family);
        const costGate = await readGate("savanna-dry-woodland", '[data-frontier-field-order="sav-fo-1"] [data-command="frontier-order"]', "Benötigt 6 Gold", false, false);
        const deepGate = await readGate("savanna-dry-woodland", '[data-frontier-field-note="sav-fn-2"] [data-command="frontier-note"]', "Tiefenvermessung");
        const formGate = await readGate("magic-transfigured", '[data-frontier-field-note="tra-fn-4"] [data-command="frontier-note"]', "aktive Form 1");
        const heritageGate = await readGate("historic-landform", '[data-frontier-field-note="his-fn-4"] [data-command="frontier-note"]', "2 Heritage-Werke oder Signaturstufe 3");
        const climateGate = await readGate("climate-shift", '[data-frontier-field-note="cli-fn-4"] [data-command="frontier-note"]', "Klimastufe 1 oder Signaturstufe 3");
        const successionGate = await readGate("catastrophe-belt", '[data-frontier-field-note="cat-fn-4"] [data-command="frontier-note"]', "Nachfolgerzustand oder Signaturstufe 3");
        const anyGate = await readGate("magic-primeval", '[data-frontier-field-note="mag-fn-4"] [data-command="frontier-note"]', "aktive Form 1 oder Signaturstufe 3");

        await setSite("savanna-dry-woodland", [
            { op: "set", path: "identity.fieldwork.notes", value: ["sav-fn-1", "sav-fn-2", "sav-fn-3"] },
            { op: "set", path: "identity.signature", value: 2 },
            { op: "set", path: "identity.relics", value: [] },
        ], { gold: 100000 });
        await renderGate("savanna-dry-woodland");
        const relicLabels = await page.evaluate(() => {
            const card = document.querySelector('[data-frontier-family="savanna-dry-woodland"]');
            return [...card.querySelectorAll("[data-frontier-identity-relic]")].map(row => row.dataset.frontierIdentityRelic);
        });
        const relicLabel = relicLabels[2] || "";
        assert.ok(relicLabel, "the relic prerequisite must name a real relic");
        const relicGate = await readGate("savanna-dry-woodland", '[data-frontier-field-note="sav-fn-4"] [data-command="frontier-note"]', "Relikt „" + relicLabel + "“");

        await setSite("savanna-dry-woodland", [
            { op: "set", path: "identity.fieldwork.notes", value: ["sav-fn-1", "sav-fn-2"] },
            { op: "set", path: "identity.signature", value: 1 },
            { op: "set", path: "identity.relics", value: [] },
        ]);
        await renderGate("savanna-dry-woodland");
        const signatureGate = await readGate("savanna-dry-woodland", '[data-frontier-field-note="sav-fn-3"] [data-command="frontier-note"]', "Signaturstufe 2");

        await setSite("savanna-dry-woodland", [
            { op: "set", path: "identity.fieldwork.notes", value: ["sav-fn-1", "sav-fn-2", "sav-fn-3"] },
            { op: "set", path: "identity.signature", value: 2 },
            { op: "set", path: "identity.relics", value: relicLabels.slice(0, 3) },
        ]);
        await setSite("magic-transfigured", [{ op: "set", path: "identity.form", value: 1 }]);
        await setSite("historic-landform", [{ op: "set", path: "identity.heritage", value: 2 }]);
        await setSite("climate-shift", [{ op: "set", path: "identity.climateStage", value: 1 }]);
        await setSite("catastrophe-belt", [{ op: "succession" }]);
        await setSite("magic-primeval", [{ op: "set", path: "identity.form", value: 1 }]);
        await renderGate("savanna-dry-woodland");
        for (const family of ["magic-transfigured", "historic-landform", "climate-shift", "catastrophe-belt", "magic-primeval"]) await openCard(family);
        await readGate("savanna-dry-woodland", '[data-frontier-field-note="sav-fn-4"] [data-command="frontier-note"]', "", true);
        await readGate("magic-transfigured", '[data-frontier-field-note="tra-fn-4"] [data-command="frontier-note"]', "", true);
        await readGate("historic-landform", '[data-frontier-field-note="his-fn-4"] [data-command="frontier-note"]', "", true);
        await readGate("climate-shift", '[data-frontier-field-note="cli-fn-4"] [data-command="frontier-note"]', "", true);
        await readGate("catastrophe-belt", '[data-frontier-field-note="cat-fn-4"] [data-command="frontier-note"]', "", true);
        await readGate("magic-primeval", '[data-frontier-field-note="mag-fn-4"] [data-command="frontier-note"]', "", true);

        checks.gates = { costGate, deepGate, signatureGate, relicGate, relicLabel, formGate, heritageGate, climateGate, successionGate, anyGate };
        await capture("gates");

        // Start the actual player route from a clean save.
        await resetAll();
        await redraw();
        const actionPlan = [
            { action: "survey", note: "sav" }, { action: "deepSurvey", note: "sav" },
            { action: "signature", note: null }, { action: "signature", note: "sav" },
            { action: "signature", note: "sav" }, { action: "signature", note: "sav" },
        ];
        const orderPlan = ["fo1-s1", "fo2-s1", "fo1-s2", "fo1-s3", "fo2-s2", "fo2-s3"];
        for (let year = 1; year <= 6; year += 1) {
            if (year > 1) {
                await page.evaluate(async nextYear => {
                    const { state } = await import("./js/core/state.js");
                    state.isPaused = true;
                    state.year = nextYear;
                    const { updateBiomeFrontiers } = await import("./js/systems/biome-frontiers.js");
                    updateBiomeFrontiers();
                    window.dispatchEvent(new CustomEvent("kac:season-change"));
                }, year);
            }
            console.log("FIELDWORK YEAR", viewport.width + "x" + viewport.height, year);
            for (const family of families) {
                const data = BIOME_FRONTIER_FIELDWORK[family];
                const siteId = await page.evaluate(async familyId => {
                    const { state } = await import("./js/core/state.js");
                    return state.biomeFrontiers.sites.find(row => row.family === familyId).id;
                }, family);
                const row = perFamily[family] || (perFamily[family] = { notes: [], orders: [], actions: [], gates: [] });

                if (year === 1) {
                    await openCard(family);
                    const checkpoint = await readGate(family, `[data-frontier-field-note="${data.notes[0].id}"] [data-command="frontier-note"]`, "Site vermessen");
                    row.gates.push({ at: "before-survey", note: data.notes[0].id, ...checkpoint });
                }
                if (year === 2) {
                    await openCard(family);
                    const checkpoint = await readGate(family, `[data-frontier-field-note="${data.notes[1].id}"] [data-command="frontier-note"]`, "Tiefenvermessung");
                    row.gates.push({ at: "before-deep", note: data.notes[1].id, ...checkpoint });
                }
                const plan = actionPlan[year - 1];
                if (plan.action) {
                    const card = await openCard(family);
                    const button = card.locator(`[data-frontier-action="${plan.action}"]`);
                    assert.equal(await button.count(), 1, `${family} must offer ${plan.action} in year ${year}`);
                    assert.equal(await button.isDisabled(), false, `${family} ${plan.action} must be playable in year ${year}`);
                    const box = await button.boundingBox();
                    assert.ok(box && box.width >= 44 && box.height >= 44, `${family} ${plan.action} must be a 44px target`);
                    minTarget.width = Math.min(minTarget.width, Math.round(box.width));
                    minTarget.height = Math.min(minTarget.height, Math.round(box.height));
                    const before = await stateResources();
                    await activate(button);
                    await page.waitForFunction(({ familyId, action }) => {
                        const card = document.querySelector(`[data-frontier-family="${familyId}"]`);
                        if (!card) return false;
                        if (action === "survey") return card.dataset.frontierSurveyed === "1";
                        if (action === "deepSurvey") return card.dataset.frontierDeepSurveyed === "1";
                        return Number(card.dataset.frontierIdentityStage || 0) >= 1;
                    }, { familyId: family, action: plan.action }, { timeout: 20000 });
                    const after = await stateResources();
                    row.actions.push({ year, action: plan.action, before, after, delta: delta(before, after) });
                }

                if (year === 3) {
                    await openCard(family);
                    const checkpoint = await readGate(family, `[data-frontier-field-note="${data.notes[2].id}"] [data-command="frontier-note"]`, "Signaturstufe 2");
                    row.gates.push({ at: "after-signature-1", note: data.notes[2].id, ...checkpoint });
                }

                const noteIndex = year === 1 ? 0 : year === 2 ? 1 : year === 4 ? 2 : year === 5 ? 3 : year === 6 ? 4 : null;
                if (noteIndex !== null) {
                    const note = data.notes[noteIndex];
                    const expected = addDelta(rewardDelta(note.reward), noteIndex === data.notes.length - 1 ? rewardDelta(data.chainReward) : {});
                    const measured = await clickMeasured({
                        family, selector: `[data-frontier-field-note="${note.id}"] [data-command="frontier-note"]`, expected,
                        wait: {
                            expression: ({ familyId, stage }) => Number(document.querySelector(`[data-frontier-family="${familyId}"]`)?.dataset.frontierFieldNotes || 0) === stage,
                            arg: { familyId: family, stage: noteIndex + 1 },
                        },
                    });
                    row.notes.push({ year, stage: noteIndex + 1, id: note.id, label: note.label, ...measured });
                    if (noteIndex === data.notes.length - 1) {
                        const completed = await page.evaluate(familyId => {
                            const card = document.querySelector(`[data-frontier-family="${familyId}"]`);
                            return {
                                complete: card.querySelector("[data-frontier-fieldwork]")?.dataset.frontierFieldNoteComplete,
                                summary: card.querySelector(".biome-frontier__field-summary")?.textContent?.replace(/\s+/g, " ").trim(),
                                history: card.querySelector(".biome-frontier__history")?.textContent?.replace(/\s+/g, " ").trim(),
                            };
                        }, family);
                        assert.equal(completed.complete, "1", `${family} chain must visibly complete`);
                        assert.ok(completed.summary.includes("KETTE KOMPLETT"), `${family} must show KETTE KOMPLETT`);
                        assert.ok(completed.history.includes("complete field-note chain paid its final grant"), `${family} history must name the chain grant`);
                        row.noteCompletion = completed;
                    }
                }

                const stepKey = orderPlan[year - 1];
                const orderIndex = stepKey.startsWith("fo1") ? 0 : 1;
                const order = data.orders[orderIndex];
                const stepIndex = Number(stepKey.slice(-1)) - 1;
                const costDelta = Object.fromEntries(Object.entries(rewardDelta(order.steps[stepIndex].cost)).map(([key, value]) => [key, -value]));
                const expected = addDelta(rewardDelta(order.steps[stepIndex].reward), costDelta, stepIndex === order.steps.length - 1 ? rewardDelta(order.completion) : {});
                const measured = await clickMeasured({
                    family, selector: `[data-frontier-field-order="${order.id}"] [data-command="frontier-order"]`, expected,
                    wait: {
                        expression: ({ familyId, orderId, stage }) => Number(document.querySelector(`[data-frontier-family="${familyId}"] [data-frontier-field-order="${orderId}"]`)?.dataset.frontierFieldOrderStage || 0) === stage,
                        arg: { familyId: family, orderId: order.id, stage: stepIndex + 1 },
                    },
                });
                row.orders.push({ year, order: order.id, step: stepIndex + 1, label: order.steps[stepIndex].label, ...measured });
                if (stepIndex === order.steps.length - 1) {
                    const completed = await page.evaluate(({ familyId, orderId }) => {
                        const card = document.querySelector(`[data-frontier-family="${familyId}"]`);
                        const article = card.querySelector(`[data-frontier-field-order="${orderId}"]`);
                        return {
                            complete: article?.dataset.frontierFieldOrderComplete,
                            text: article?.textContent?.replace(/\s+/g, " ").trim(),
                            summary: card.querySelector(".biome-frontier__field-summary")?.textContent?.replace(/\s+/g, " ").trim(),
                        };
                    }, { familyId: family, orderId: order.id });
                    assert.equal(completed.complete, "1", `${family} ${order.id} must visibly complete`);
                    assert.ok(completed.text.includes("ALLE SCHRITTE BEZAHLT"), `${family} ${order.id} must show its completion grant`);
                    row.orders[row.orders.length - 1].completion = completed;
                }
            }
        }

        // Every family must now carry all five notes, both completed orders,
        // four signature steps and all stages' exact resource delta.
        for (const family of families) {
            const data = BIOME_FRONTIER_FIELDWORK[family];
            const row = perFamily[family];
            assert.equal(row.notes.length, 5, `${family} must play all five field-note stages`);
            assert.equal(row.orders.length, 6, `${family} must play all six order steps`);
            assert.equal(row.actions.length, 6, `${family} must play six prerequisite actions`);
            assert.equal(row.noteCompletion.complete, "1");
            assert.equal(row.noteCompletion.summary.includes("NOTIZEN 5 / 5"), true);
            assert.equal(row.orders.filter(order => order.completion).length, 2, `${family} must complete both orders`);
            const final = await page.evaluate(async familyId => {
                const { state } = await import("./js/core/state.js");
                const site = state.biomeFrontiers.sites.find(item => item.family === familyId);
                return {
                    notes: site.identity.fieldwork.notes.length,
                    noteComplete: site.identity.fieldwork.noteComplete,
                    orders: Object.values(site.identity.fieldwork.orders).map(order => order.stage),
                    signature: site.identity.signature,
                    relics: site.identity.relics.length,
                    form: site.identity.form,
                };
            }, family);
            assert.deepEqual(final.notes, 5);
            assert.equal(final.noteComplete, true);
            assert.deepEqual(final.orders, [3, 3]);
            assert.equal(final.signature, 4, `${family} must play all four signature steps`);
            row.final = final;
            await openCard(family);
            const fieldworkText = await page.evaluate(familyId => {
                const card = document.querySelector(`[data-frontier-family="${familyId}"]`);
                return {
                    notes: card.dataset.frontierFieldNotes,
                    orders: card.dataset.frontierFieldOrders,
                    summary: card.querySelector(".biome-frontier__field-summary")?.textContent?.replace(/\s+/g, " ").trim(),
                    cardOpen: card.open,
                };
            }, family);
            assert.equal(fieldworkText.notes, "5");
            assert.equal(fieldworkText.orders, "2");
            assert.ok(fieldworkText.summary.includes("NOTIZEN 5 / 5 · KETTE KOMPLETT"));
            assert.ok(fieldworkText.summary.includes("AUFTRÄGE 2 / 2"));
            row.visible = fieldworkText;
            row.data = { notes: data.notes.map(note => note.id), orders: data.orders.map(order => order.id) };
        }
        checks.completedFamilies = families.length;
        await capture("all-families-complete");

        // Clear history, freeze climate successors and run the real annual
        // settlement so both identity cycles cross harvest and rotation.
        await page.evaluate(async () => {
            const { state } = await import("./js/core/state.js");
            for (const site of state.biomeFrontiers.sites) {
                if (site.history) site.history = [];
                site.condition = Math.max(80, Number(site.condition) || 0);
                if (site.identity) site.identity.climateStage = 2;
            }
        });
        const cycleRuns = [];
        for (let year = 7; year <= 20; year += 1) {
            const result = await page.evaluate(async nextYear => {
                const { state } = await import("./js/core/state.js");
                state.isPaused = true;
                state.year = nextYear;
                const { updateBiomeFrontiers } = await import("./js/systems/biome-frontiers.js");
                return updateBiomeFrontiers();
            }, year);
            cycleRuns.push(result);
        }
        await redraw();
        for (const family of families) {
            const card = await openCard(family);
            const cycleRows = await card.evaluate(element => [...element.querySelectorAll("[data-frontier-cycle]")].map(row => ({
                id: row.dataset.frontierCycle,
                identity: row.dataset.frontierCycleIdentity,
                phase: Number(row.dataset.frontierCyclePhase),
                harvests: Number(row.dataset.frontierCycleHarvests),
                regenerations: Number(row.dataset.frontierCycleRegenerations),
                completions: Number(row.dataset.frontierCycleCompletions),
                text: row.textContent.replace(/\s+/g, " ").trim(),
                history: element.querySelector(".biome-frontier__history")?.textContent?.replace(/\s+/g, " ").trim() || "",
            })));
            const identity = cycleRows.filter(row => row.identity === "1");
            assert.equal(identity.length, 2, `${family} must show both identity cycles`);
            for (const row of identity) {
                assert.ok(row.harvests >= 1, `${family} ${row.id} must complete at least one paid harvest`);
                assert.ok(row.regenerations >= 1, `${family} ${row.id} must complete at least one regeneration`);
                assert.ok(row.completions >= 1, `${family} ${row.id} must complete at least one full rotation`);
                assert.ok(row.text.includes("HARVEST PAYS"), `${family} ${row.id} must show its reward text`);
                assert.ok(row.text.includes("HARVESTS " + row.harvests), `${family} ${row.id} must show the harvest count`);
            }
            const first = identity[0];
            assert.ok(first.history.includes("CYCLE"), `${family} must show an annual cycle entry in its site record`);
            perFamily[family].cycles = identity;
        }
        checks.cycleRuns = cycleRuns.length;
        checks.cycleSettled = cycleRuns.every(run => run.updated !== false);
        assert.equal(checks.cycleSettled, true, "every annual pass must settle");
        await capture("cycles");
        await page.evaluate(() => document.querySelectorAll("[data-frontier-site]").forEach(card => { if (!card.open) card.querySelector("summary")?.click(); }));
        await page.waitForTimeout(250);
        checks.finalLayout = await page.evaluate(() => {
            const root = document.querySelector("[data-biome-frontier]");
            const content = document.querySelector("#command-panel-content");
            const contentRect = content.getBoundingClientRect();
            const outside = [];
            for (const element of root.querySelectorAll(".biome-frontier__fieldwork, .biome-frontier__field-note, .biome-frontier__field-order, .biome-frontier__field-summary, .biome-frontier__cycle")) {
                const rect = element.getBoundingClientRect();
                if (rect.width && rect.height && (rect.left < contentRect.left - 1 || rect.right > contentRect.right + 1)) {
                    outside.push({ className: element.className, left: rect.left, right: rect.right });
                }
            }
            return {
                viewport: [innerWidth, innerHeight],
                documentOverflow: Math.max(0, document.documentElement.scrollWidth - innerWidth),
                contentOverflow: Math.max(0, content.scrollWidth - content.clientWidth),
                rootOverflow: Math.max(0, root.scrollWidth - root.clientWidth),
                outside: outside.slice(0, 10),
            };
        });
        assert.equal(checks.finalLayout.documentOverflow, 0);
        assert.equal(checks.finalLayout.contentOverflow, 0);
        assert.equal(checks.finalLayout.rootOverflow, 0);
        assert.deepEqual(checks.finalLayout.outside, []);
        assert.deepEqual(errors, [], "no console or page errors");
        assert.deepEqual(badResponses, [], "no missing assets");
        assert.ok(minTarget.width >= 44 && minTarget.height >= 44, "every measured target must stay at least 44px");

        const summary = {
            viewport, baseUrl, ok: true, families: families.length,
            checks, perFamily, screenshots, minTarget, errors, badResponses,
            noteClicks: families.length * 5, orderClicks: families.length * 6,
            prerequisiteClicks: families.length * 6,
        };
        console.log("FIELDWORK ALL PASS", JSON.stringify({
            viewport: viewport.width + "x" + viewport.height,
            families: families.length,
            noteClicks: summary.noteClicks,
            orderClicks: summary.orderClicks,
            prerequisiteClicks: summary.prerequisiteClicks,
            minTarget,
            errors: errors.length,
            badResponses: badResponses.length,
            screenshots: screenshots.length,
        }));
        return summary;
    } catch (error) {
        const failed = { viewport, ok: false, error: String(error?.stack || error), checks, perFamily, screenshots, errors, badResponses };
        report.viewports.push(failed);
        await writeFile(resolve(outputDir, `fieldwork-all-${viewport.width}x${viewport.height}.json`), JSON.stringify(failed, null, 2));
        throw error;
    } finally {
        await context.close().catch(() => {});
    }
}

let failed = false;
for (const viewport of viewports) {
    console.log("FIELDWORK VIEWPORT", viewport.width + "x" + viewport.height);
    try {
        const result = await runViewport(viewport);
        report.viewports.push(result);
    } catch (error) {
        failed = true;
        console.error("FIELDWORK VIEWPORT FAIL", viewport.width + "x" + viewport.height, error);
        process.exitCode = 1;
        break;
    }
}
report.ok = !failed && report.viewports.every(viewport => viewport?.ok === true);
await writeFile(resolve(outputDir, "fieldwork-all-report.json"), JSON.stringify(report, null, 2));
await browser.close().catch(() => {});
await new Promise(done => server.close(done));
if (failed) process.exitCode = 1;
