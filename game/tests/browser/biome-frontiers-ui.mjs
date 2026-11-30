// Player proof for 1.2.23.2–16 on desktop and tablet.
// It opens the biome register, verifies all fifteen ecosystems, their species,
// hazards, rare communities, goods and the fifteen-point field guide, then
// exercises survey, conservation and stabilisation through the real buttons.
//
// Usage: npm run test:biome-frontiers
//        FRONTIER_UI_VIEWPORT=1440x900 node tests/browser/biome-frontiers-ui.mjs
//        FRONTIER_UI_BASE_URL=https://kings-and-cards.pages.dev \
//        FRONTIER_UI_VIEWPORT=820x1180 node tests/browser/biome-frontiers-ui.mjs
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdir, readFile } from "node:fs/promises";
import { dirname, extname, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { browserLaunchOptions, checkBrowser, printBrowserHelp } from "./browser-preflight.mjs";

const gameRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
process.chdir(gameRoot);
const requested = /^(\d{3,4})x(\d{3,4})$/.exec((process.env.FRONTIER_UI_VIEWPORT || "").trim());
const viewport = requested ? { width: Number(requested[1]), height: Number(requested[2]) } : { width: 1440, height: 900 };
const touch = viewport.width <= 1024;
const mobile = viewport.width <= 640;
const artifactBase = `biome-frontiers-${viewport.width}x${viewport.height}`;
const outputDir = resolve(process.env.FRONTIER_UI_OUT || `artifacts/${artifactBase}`);
const reportPath = resolve(outputDir, `${artifactBase}.json`);
const seed = 20261228;
const remoteBase = (process.env.FRONTIER_UI_BASE_URL || "").trim().replace(/\/$/, "");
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

const probe = await checkBrowser();
if (!probe.ok) { printBrowserHelp(probe.error); process.exit(1); }
await mkdir(outputDir, { recursive: true });
const { chromium } = await import("playwright");
const server = remoteBase ? null : staticServer();
if (server) await new Promise(done => server.listen(0, "127.0.0.1", done));
const baseUrl = remoteBase || "http://127.0.0.1:" + server.address().port;
const browser = await chromium.launch(browserLaunchOptions());
const context = await browser.newContext({
    viewport: { width: viewport.width, height: viewport.height },
    isMobile: mobile, hasTouch: touch, deviceScaleFactor: mobile ? 2 : 1,
    reducedMotion: "reduce",
});
const page = await context.newPage();
const errors = [];
const badResponses = [];
const screenshots = [];
const report = { seed, baseUrl, viewport, ok: false, checks: {} };
page.on("pageerror", error => errors.push("pageerror: " + error.message));
page.on("console", message => { if (message.type() === "error") errors.push("console: " + message.text()); });
page.on("response", response => { if (response.status() >= 400) badResponses.push(response.status() + " " + response.url()); });

const activate = async locator => {
    await locator.scrollIntoViewIfNeeded();
    if (touch) await locator.tap();
    else await locator.click();
};
const capture = async (name, locator = null) => {
    if (locator) await locator.scrollIntoViewIfNeeded();
    await page.waitForTimeout(120);
    const path = resolve(outputDir, `${artifactBase}-${name}.png`);
    await page.screenshot({ path, fullPage: false });
    screenshots.push(path);
};
const captureTop = async name => capture(name, page.locator("[data-biome-frontier] > .command-section-title"));
const openCard = async family => {
    await page.evaluate(familyId => {
        const card = document.querySelector(`[data-frontier-family="${familyId}"]`);
        if (card && !card.open) card.querySelector("summary")?.click();
    }, family);
    await page.waitForFunction(familyId => {
        const card = document.querySelector(`[data-frontier-family="${familyId}"]`);
        return Boolean(card?.open);
    }, family, { timeout: 10000 });
};
const openAllCards = async () => page.evaluate(async () => {
    const cards = [...document.querySelectorAll("[data-frontier-site]")];
    for (const card of cards) {
        if (!card.open) card.querySelector("summary")?.click();
        await new Promise(resolve => requestAnimationFrame(() => resolve()));
    }
    return cards.length;
});
const auditLayout = async () => page.evaluate(() => {
    const root = document.querySelector("[data-biome-frontier]");
    const content = document.querySelector("#command-panel-content");
    if (!root || !content) return { missing: true };
    const contentRect = content.getBoundingClientRect();
    const isVisible = element => {
        if (element.closest("details:not([open])")) return false;
        const style = getComputedStyle(element);
        if (style.display === "none" || style.visibility === "hidden") return false;
        const rect = element.getBoundingClientRect();
        return rect.width > 0 && rect.height > 0;
    };
    const selectors = [
        ".biome-frontier__summary", ".biome-frontier__climate", ".biome-frontier__card",
        ".biome-frontier__meters", ".biome-frontier__hazards", ".biome-frontier__species-list",
        ".biome-frontier__specialists",         ".biome-frontier__goods", ".biome-frontier__actions",
        ".biome-frontier__identity", ".biome-frontier__signature", ".biome-frontier__signature-step",
        ".biome-frontier__keystone", ".biome-frontier__identity-specialist", ".biome-frontier__identity-hazard",
        ".biome-frontier__forms", ".biome-frontier__form", ".biome-frontier__successors", ".biome-frontier__successor",
        ".biome-frontier__works", ".biome-frontier__work", ".biome-frontier__chain", ".biome-frontier__chain-row",
        ".biome-frontier__fieldwork", ".biome-frontier__field-note", ".biome-frontier__field-order",
        ".biome-frontier__field-step", ".biome-frontier__field-summary",
        ".biome-frontier__details", ".biome-frontier__guide",
    ];
    const outside = [];
    for (const element of root.querySelectorAll(selectors.join(","))) {
        if (!isVisible(element)) continue;
        const rect = element.getBoundingClientRect();
        if (rect.left < contentRect.left - 1 || rect.right > contentRect.right + 1) {
            outside.push({
                className: String(element.className), left: Math.round(rect.left),
                right: Math.round(rect.right), contentLeft: Math.round(contentRect.left),
                contentRight: Math.round(contentRect.right),
            });
        }
    }
    const buttons = [...root.querySelectorAll(".biome-frontier__actions button, .biome-frontier__good button, .biome-frontier__chain-actions button")];
    const overlaps = [];
    for (let index = 0; index < buttons.length; index += 1) {
        if (!isVisible(buttons[index])) continue;
        const first = buttons[index].getBoundingClientRect();
        for (let other = index + 1; other < buttons.length; other += 1) {
            if (!isVisible(buttons[other])) continue;
            const second = buttons[other].getBoundingClientRect();
            if (first.left < second.right - 1 && second.left < first.right - 1
                && first.top < second.bottom - 1 && second.top < first.bottom - 1) {
                overlaps.push({
                    first: buttons[index].dataset.frontierAction || buttons[index].dataset.command,
                    second: buttons[other].dataset.frontierAction || buttons[other].dataset.command,
                });
            }
        }
    }
    return {
        viewport: [window.innerWidth, window.innerHeight],
        documentOverflow: Math.max(0, document.documentElement.scrollWidth - window.innerWidth),
        contentOverflow: Math.max(0, content.scrollWidth - content.clientWidth),
        rootOverflow: Math.max(0, root.scrollWidth - root.clientWidth),
        outside: outside.slice(0, 12),
        buttonOverlaps: overlaps.slice(0, 12),
    };
});

try {
    await page.goto(baseUrl + "/", { waitUntil: "domcontentloaded" });
    await page.waitForTimeout(1200);
    await page.locator("#world-seed-input").fill(String(seed));
    await page.locator("#player-name-input").fill("Frontier Warden");
    await page.locator("#start-new-game-btn").click();
    await page.locator("#start-screen").waitFor({ state: "hidden", timeout: 45000 });
    await page.waitForTimeout(1000);

    const fixture = await page.evaluate(async () => {
        const { state } = await import("./js/core/state.js");
        state.isPaused = true;
        Object.assign(state.resources, {
            gold: Math.max(1600, Number(state.resources.gold) || 0),
            wood: Math.max(1600, Number(state.resources.wood) || 0),
            stone: Math.max(1600, Number(state.resources.stone) || 0),
            food: Math.max(1600, Number(state.resources.food) || 0),
        });
        return { year: state.year, resources: { ...state.resources }, paused: state.isPaused };
    });
    report.checks.fixture = fixture;

    await activate(page.locator("#command-open-btn"));
    await page.locator("#command-modal").waitFor({ state: "visible", timeout: 10000 });
    const panelSelect = page.locator("#command-tab-select");
    if (await panelSelect.isVisible()) await panelSelect.selectOption("biome");
    else await activate(page.locator('[data-command-tab="biome"]'));
    await page.locator("#command-panel-content [data-biome-frontier]").waitFor({ state: "visible", timeout: 60000 });
    await page.waitForFunction(() => document.querySelectorAll("[data-frontier-site]").length === 15
        && document.querySelectorAll("[data-frontier-point]").length === 15, null, { timeout: 60000 });
    const reopenBiome = async () => {
        if (!(await page.locator("#command-modal").isVisible())) {
            await activate(page.locator("#command-open-btn"));
            await page.locator("#command-modal").waitFor({ state: "visible", timeout: 10000 });
        }
        if (await panelSelect.isVisible()) await panelSelect.selectOption("biome");
        else await activate(page.locator('[data-command-tab="biome"]'));
        await page.waitForFunction(() => document.querySelectorAll("[data-frontier-site]").length === 15, null, { timeout: 60000 });
    };
    const nextFrontierYear = async () => {
        await page.keyboard.press("Escape");
        await page.waitForTimeout(250);
        await page.evaluate(async () => {
            const { state } = await import("./js/core/state.js");
            state.year = Math.max(2, Number(state.year) + 1);
        });
        await reopenBiome();
        await openCard("savanna-dry-woodland");
    };

    const initial = await page.evaluate(() => {
        const root = document.querySelector("[data-biome-frontier]");
        const cards = [...root.querySelectorAll("[data-frontier-site]")];
        return {
            rootSites: Number(root.dataset.frontierSites),
            cards: cards.length,
            families: new Set(cards.map(card => card.dataset.frontierFamily)).size,
            species: cards.reduce((sum, card) => sum + Number(card.dataset.frontierSpeciesCount || 0), 0),
            points: root.querySelectorAll("[data-frontier-point]").length,
            guide: Boolean(root.querySelector('[data-frontier-guide="15"]')),
            labels: cards.map(card => card.querySelector(".biome-frontier__title b")?.textContent?.trim() || ""),
            requirements: [...root.querySelectorAll("[data-frontier-point]")].map(entry => entry.dataset.frontierPoint),
        };
    });
    console.log("FRONTIER INITIAL", JSON.stringify(initial));
    assert.equal(initial.rootSites, 15);
    assert.equal(initial.cards, 15);
    assert.equal(initial.families, 15);
    assert.equal(initial.species, 450, "the fifteen sites must mount thirty living cohorts each");
    assert.equal(initial.points, 15);
    assert.equal(initial.guide, true);
    assert.ok(initial.labels.every(Boolean));
    assert.deepEqual([...initial.requirements].sort(), Array.from({ length: 15 }, (_, index) => "1.2.23." + (index + 2)).sort());
    report.checks.initial = initial;

    await captureTop("top");
    const initialLayout = await auditLayout();
    assert.equal(initialLayout.documentOverflow, 0, "the page must not scroll horizontally");
    assert.equal(initialLayout.contentOverflow, 0, "the command content must not scroll horizontally");
    assert.equal(initialLayout.rootOverflow, 0, "the frontier register must not overflow its own box");
    assert.deepEqual(initialLayout.outside, [], "every frontier block must stay inside the command content");
    assert.deepEqual(initialLayout.buttonOverlaps, [], "frontier buttons must not overlap");
    report.checks.initialLayout = initialLayout;

    const opened = await openAllCards();
    assert.equal(opened, 15);
    const bodies = await page.evaluate(() => {
        const root = document.querySelector("[data-biome-frontier]");
        return {
            specialists: root.querySelectorAll("[data-frontier-specialist]").length,
            hazards: root.querySelectorAll("[data-frontier-hazard]").length,
            goods: root.querySelectorAll("[data-frontier-good-row]").length,
            keystones: root.querySelectorAll("[data-frontier-keystone]").length,
            identitySpecialists: root.querySelectorAll("[data-frontier-identity-specialist]").length,
            identityHazards: root.querySelectorAll("[data-frontier-identity-hazard]").length,
            identityRelics: root.querySelectorAll("[data-frontier-identity-relic]").length,
            forms: root.querySelectorAll("[data-frontier-form]").length,
            successors: root.querySelectorAll("[data-frontier-climate-successor]").length,
            works: root.querySelectorAll("[data-frontier-heritage-work]").length,
            chainRows: root.querySelectorAll(".biome-frontier__chain-row[data-frontier-identity-good]").length,
            signatures: root.querySelectorAll("[data-frontier-signature]").length,
            journal: root.querySelectorAll("[data-frontier-journal]").length,
            journalFound: root.querySelectorAll('[data-frontier-journal-unlocked="1"]').length,
            fieldNotes: root.querySelectorAll("[data-frontier-field-note]").length,
            fieldOrders: root.querySelectorAll("[data-frontier-field-order]").length,
            fieldSteps: root.querySelectorAll("[data-frontier-field-step]").length,
            cycles: root.querySelectorAll("[data-frontier-cycle]").length,
            actions: root.querySelectorAll("[data-frontier-action]").length,
        };
    });
    assert.equal(bodies.specialists, 225, "the fifteen sites must mount fifteen rare species each");
    assert.equal(bodies.hazards, 225, "the fifteen sites must mount fifteen hazards each");
    assert.equal(bodies.goods, 150, "the fifteen sites must mount ten goods each");
    assert.equal(bodies.keystones, 45, "the fifteen sites must mount three identity keystones each");
    assert.equal(bodies.identitySpecialists, 30, "the fifteen sites must mount two identity specialists each");
    assert.equal(bodies.identityHazards, 30, "the fifteen sites must mount two identity disturbances each");
    assert.equal(bodies.identityRelics, 48, "fourteen sites carry three identity relics and the historic site carries six");
    assert.equal(bodies.forms, 30, "the fifteen sites must mount two magical forms each");
    assert.equal(bodies.successors, 30, "the fifteen sites must mount two climate successors each");
    assert.equal(bodies.works, 6, "the historic landscape must mount six reconstruction works");
    assert.equal(bodies.chainRows, 60, "the fifteen sites must mount four processing-chain goods each");
    assert.equal(bodies.signatures, 15, "every site must expose its signature process");
    assert.equal(bodies.journal, 360, "the fifteen sites must mount twenty-four field notes each");
    assert.equal(bodies.journalFound, 0, "field notes start locked");
    assert.equal(bodies.fieldNotes, 75, "the fifteen sites must mount five linked fieldwork notes each");
    assert.equal(bodies.fieldOrders, 30, "the fifteen sites must mount two fieldwork orders each");
    assert.equal(bodies.fieldSteps, 90, "the fifteen sites must mount three visible steps per order");
    assert.equal(bodies.cycles, 90, "the fifteen sites must mount four core and two identity cycles each");
    assert.ok(bodies.actions >= 15, "every site must expose its action set");
    report.checks.bodies = bodies;
    const cards = await page.evaluate(() => [...document.querySelectorAll("[data-frontier-site]")].map(card => ({
        family: card.dataset.frontierFamily,
        phase: card.dataset.frontierPhase,
        condition: Number(card.dataset.frontierCondition),
        species: card.querySelectorAll("[data-frontier-species]").length,
        specialists: card.querySelectorAll("[data-frontier-specialist]").length,
        hazards: card.querySelectorAll("[data-frontier-hazard]").length,
        goods: card.querySelectorAll("[data-frontier-good-row]").length,
        journal: card.querySelectorAll("[data-frontier-journal]").length,
        fieldNotes: card.querySelectorAll("[data-frontier-field-note]").length,
        fieldOrders: card.querySelectorAll("[data-frontier-field-order]").length,
        fieldSteps: card.querySelectorAll("[data-frontier-field-step]").length,
        cycles: card.querySelectorAll("[data-frontier-cycle]").length,
        actions: card.querySelectorAll("[data-frontier-action]").length,
    })));
    for (const card of cards) {
        assert.equal(card.species, 30, card.family + " must show its full species roster");
        assert.equal(card.specialists, 15, card.family + " must show its rare community");
        assert.equal(card.hazards, 15, card.family + " must show its hazard record");
        assert.equal(card.goods, 10, card.family + " must show ten rare goods");
        assert.equal(card.journal, 24, card.family + " must show twenty-four field notes");
        assert.equal(card.fieldNotes, 5, card.family + " must show five linked fieldwork notes");
        assert.equal(card.fieldOrders, 2, card.family + " must show two fieldwork orders");
        assert.equal(card.fieldSteps, 6, card.family + " must show three steps per order");
        assert.equal(card.cycles, 6, card.family + " must show six cycles");
        assert.ok(card.actions >= 1, card.family + " must expose an action");
        assert.ok(card.condition >= 0 && card.condition <= 100);
    }
    report.checks.cards = cards;
    await capture("savanna", page.locator('[data-frontier-family="savanna-dry-woodland"]'));
    await capture("identity", page.locator('[data-frontier-family="savanna-dry-woodland"] .biome-frontier__identity'));

    const guide = page.locator('[data-frontier-guide="15"]');
    await activate(guide.locator("summary"));
    await page.waitForFunction(() => document.querySelector('[data-frontier-guide="15"]')?.open === true);
    assert.equal(await page.locator("[data-frontier-point]").count(), 15);
    await capture("field-guide", guide);
    report.checks.guide = { points: 15, open: true };

    await openCard("savanna-dry-woodland");
    const surveyButton = page.locator('[data-frontier-family="savanna-dry-woodland"] [data-frontier-action="survey"]');
    assert.equal(await surveyButton.isDisabled(), false, "the first site must offer a survey");
    const goldBefore = await page.evaluate(async () => (await import("./js/core/state.js")).state.resources.gold);
    await activate(surveyButton);
    await page.waitForFunction(() => document.querySelector('[data-frontier-family="savanna-dry-woodland"]')?.dataset.frontierSurveyed === "1", null, { timeout: 20000 });
    const afterSurvey = await page.evaluate(async () => {
        const { state } = await import("./js/core/state.js");
        const card = document.querySelector('[data-frontier-family="savanna-dry-woodland"]');
        return {
            gold: state.resources.gold,
            surveyed: card?.dataset.frontierSurveyed,
            deep: card?.dataset.frontierDeepSurveyed,
            phase: card?.dataset.frontierPhase,
            condition: Number(card?.dataset.frontierCondition),
            journal: card?.dataset.frontierJournalCount,
            journalFound: card.querySelectorAll('[data-frontier-journal-unlocked="1"]').length,
            commission: card.querySelector("[data-frontier-commission]")?.dataset.frontierCommission || "",
            actions: [...card.querySelectorAll("[data-frontier-action]")].map(button => ({
                action: button.dataset.frontierAction, disabled: button.disabled, title: button.title,
            })),
        };
    });
    assert.equal(afterSurvey.gold, goldBefore - 8 + 18, "the survey fee and its field-note grant must both settle");
    assert.ok(Number(afterSurvey.journal) >= 1, "the first field note must appear after the survey");
    assert.equal(afterSurvey.journalFound, 1, "the field note must be rendered as found");
    assert.notEqual(afterSurvey.commission, "none", "the first survey must issue a rotating commission");
    assert.equal(afterSurvey.surveyed, "1");
    assert.equal(afterSurvey.deep, "0");
    assert.equal(afterSurvey.actions.every(action => action.disabled), true,
        "one action per site each year must disable the rest, including the deep survey");
    report.checks.survey = { goldBefore, after: afterSurvey };
    await capture("action-survey", page.locator('[data-frontier-family="savanna-dry-woodland"]'));

    await openCard("savanna-dry-woodland");
    const fieldNoteButton = page.locator('[data-frontier-family="savanna-dry-woodland"] [data-frontier-field-note="sav-fn-1"] [data-command="frontier-note"]');
    assert.equal(await fieldNoteButton.count(), 1, "the first field-note stage must be clickable");
    const fieldNoteBox = await fieldNoteButton.boundingBox();
    assert.ok(fieldNoteBox && fieldNoteBox.height >= 44, "the field-note action must be a 44px target on desktop too");
    await activate(fieldNoteButton);
    await page.waitForFunction(() => document.querySelector('[data-frontier-family="savanna-dry-woodland"]')?.dataset.frontierFieldNotes === "1", null, { timeout: 20000 });
    await openCard("savanna-dry-woodland");
    const fieldOrderButton = page.locator('[data-frontier-family="savanna-dry-woodland"] [data-frontier-field-order="sav-fo-1"] [data-command="frontier-order"]');
    assert.equal(await fieldOrderButton.count(), 1, "the first field-order step must be clickable");
    const fieldOrderBox = await fieldOrderButton.boundingBox();
    assert.ok(fieldOrderBox && fieldOrderBox.height >= 44, "the field-order action must be a 44px target on desktop too");
    await activate(fieldOrderButton);
    await page.waitForFunction(() => document.querySelector('[data-frontier-field-order="sav-fo-1"]')?.dataset.frontierFieldOrderStage === "1", null, { timeout: 20000 });
    const fieldworkFirst = await page.evaluate(() => {
        const card = document.querySelector('[data-frontier-family="savanna-dry-woodland"]');
        return {
            notes: card?.dataset.frontierFieldNotes,
            orders: card?.dataset.frontierFieldOrders,
            noteStages: card.querySelectorAll("[data-frontier-field-note]").length,
            orderStages: card.querySelectorAll("[data-frontier-field-order]").length,
            orderSteps: card.querySelectorAll("[data-frontier-field-step]").length,
            orderStage: card.querySelector("[data-frontier-field-order=\"sav-fo-1\"]")?.dataset.frontierFieldOrderStage,
        };
    });
    assert.equal(fieldworkFirst.notes, "1");
    assert.equal(fieldworkFirst.orders, "0", "one order step must not count as a completed order");
    assert.equal(fieldworkFirst.noteStages, 5);
    assert.equal(fieldworkFirst.orderStages, 2);
    assert.equal(fieldworkFirst.orderSteps, 6);
    assert.equal(fieldworkFirst.orderStage, "1");
    report.checks.fieldworkFirst = fieldworkFirst;
    await capture("fieldwork-first", page.locator('[data-frontier-family="savanna-dry-woodland"] .biome-frontier__fieldwork'));

    // Reopening the panel is the ordinary player route to a fresh year's
    // availability; the test advances the year only as a review fixture.
    await page.keyboard.press("Escape");
    await page.waitForTimeout(250);
    await page.evaluate(async () => {
        const { state } = await import("./js/core/state.js");
        state.year = Math.max(2, Number(state.year) + 1);
    });
    if (!(await page.locator("#command-modal").isVisible())) {
        await activate(page.locator("#command-open-btn"));
        await page.locator("#command-modal").waitFor({ state: "visible", timeout: 10000 });
    }
    if (await panelSelect.isVisible()) await panelSelect.selectOption("biome");
    else await activate(page.locator('[data-command-tab="biome"]'));
    await page.waitForFunction(() => document.querySelectorAll("[data-frontier-site]").length === 15, null, { timeout: 60000 });
    await openCard("savanna-dry-woodland");
    const deepButton = page.locator('[data-frontier-family="savanna-dry-woodland"] [data-frontier-action="deepSurvey"]');
    assert.equal(await deepButton.isDisabled(), false, "the next year must unlock the deep survey");
    const deepGoldBefore = await page.evaluate(async () => (await import("./js/core/state.js")).state.resources.gold);
    await activate(deepButton);
    await page.waitForFunction(() => document.querySelector('[data-frontier-family="savanna-dry-woodland"]')?.dataset.frontierDeepSurveyed === "1", null, { timeout: 20000 });
    const afterDeep = await page.evaluate(async () => ({
        gold: (await import("./js/core/state.js")).state.resources.gold,
        deep: document.querySelector('[data-frontier-family="savanna-dry-woodland"]')?.dataset.frontierDeepSurveyed,
        specials: document.querySelectorAll('[data-frontier-family="savanna-dry-woodland"] [data-frontier-specialist]').length,
    }));
    assert.equal(afterDeep.deep, "1");
    assert.equal(afterDeep.gold, deepGoldBefore - 12 + 28, "the deep-survey fee and its field-note grant must both settle");
    assert.equal(afterDeep.specials, 15);
    report.checks.deepSurvey = { before: deepGoldBefore, after: afterDeep };
    await capture("action-deep-survey", page.locator('[data-frontier-family="savanna-dry-woodland"]'));

    await openCard("mangrove");
    const conserveButton = page.locator('[data-frontier-family="mangrove"] [data-frontier-action="conserve"]');
    assert.equal(await conserveButton.isDisabled(), false, "mangrove conservation must be affordable");
    await activate(conserveButton);
    await page.waitForFunction(() => document.querySelector('[data-frontier-family="mangrove"]')?.dataset.frontierProtected === "1", null, { timeout: 20000 });
    const conserved = await page.evaluate(() => {
        const card = document.querySelector('[data-frontier-family="mangrove"]');
        return { protected: card?.dataset.frontierProtected, actions: [...card.querySelectorAll("[data-frontier-action]")].map(button => button.dataset.frontierAction) };
    });
    assert.equal(conserved.protected, "1");
    assert.equal(conserved.actions.includes("conserve"), false, "a conserved site must stop offering conservation");
    report.checks.conserve = conserved;
    await capture("action-conserve", page.locator('[data-frontier-family="mangrove"]'));

    await openCard("magic-primeval");
    const magicBefore = Number(await page.locator('[data-frontier-family="magic-primeval"]').getAttribute("data-frontier-magic"));
    const stabiliseButton = page.locator('[data-frontier-family="magic-primeval"] [data-frontier-action="stabilise"]');
    assert.equal(await stabiliseButton.isDisabled(), false, "the magical wood must offer stabilisation");
    await activate(stabiliseButton);
    await page.waitForFunction(before => Number(document.querySelector('[data-frontier-family="magic-primeval"]')?.dataset.frontierMagic) < before, magicBefore, { timeout: 20000 });
    const magicAfter = Number(await page.locator('[data-frontier-family="magic-primeval"]').getAttribute("data-frontier-magic"));
    assert.ok(magicAfter < magicBefore, "stabilisation must lower wild magic");
    report.checks.stabilise = { before: magicBefore, after: magicAfter };
    await capture("action-stabilise", page.locator('[data-frontier-family="magic-primeval"]'));

    // Tier 1 requires four real actions on one site. The fourth action opens
    // tier 2; the next restoration must unlock exactly one tier-2 note and pay
    // its larger grant once. The save/reload below is the player's own route.
    await nextFrontierYear();
    const conserveSavanna = page.locator('[data-frontier-family="savanna-dry-woodland"] [data-frontier-action="conserve"]');
    assert.equal(await conserveSavanna.isDisabled(), false, "the fourth tier-1 action must be available");
    await activate(conserveSavanna);
    await page.waitForFunction(() => document.querySelector('[data-frontier-family="savanna-dry-woodland"]')?.dataset.frontierProtected === "1", null, { timeout: 20000 });

    await nextFrontierYear();
    const harvestSavanna = page.locator('[data-frontier-family="savanna-dry-woodland"] [data-frontier-action="harvest"]');
    assert.equal(await harvestSavanna.isDisabled(), false, "the fourth tier-1 action must remain playable");
    await activate(harvestSavanna);
    await page.waitForFunction(() => Number(document.querySelector('[data-frontier-family="savanna-dry-woodland"]')?.dataset.frontierJournalCount) >= 4, null, { timeout: 20000 });
    const tierOne = await page.evaluate(() => {
        const card = document.querySelector('[data-frontier-family="savanna-dry-woodland"]');
        return {
            journal: Number(card?.dataset.frontierJournalCount),
            tier: Number(card?.dataset.frontierJournalTier),
            tiers: [...card.querySelectorAll('[data-frontier-journal-tier-block]')].map(row => ({
                tier: Number(row.dataset.frontierJournalTier),
                state: row.dataset.frontierJournalTierState,
                unlocked: Number(row.dataset.frontierJournalTierUnlocked),
                total: Number(row.dataset.frontierJournalTierTotal),
            })),
        };
    });
    assert.equal(tierOne.journal, 4, "tier 1 must complete with four notes");
    assert.equal(tierOne.tier, 2, "tier 2 must open after tier 1");
    assert.deepEqual(tierOne.tiers.map(row => row.unlocked), [4, 0, 0, 0, 0, 0]);
    assert.equal(tierOne.tiers[1].state, "locked");

    await nextFrontierYear();
    const tierTwoGold = await page.evaluate(async () => (await import("./js/core/state.js")).state.resources.gold);
    const restoreSavanna = page.locator('[data-frontier-family="savanna-dry-woodland"] [data-frontier-action="restore"]');
    assert.equal(await restoreSavanna.isDisabled(), false, "the tier-2 restoration must be playable");
    await activate(restoreSavanna);
    await page.waitForFunction(() => document.querySelector('[data-frontier-family="savanna-dry-woodland"]')?.dataset.frontierJournalTier === "2"
        && document.querySelector('[data-frontier-family="savanna-dry-woodland"] [data-frontier-journal-tier-block="2"]')?.dataset.frontierJournalTierUnlocked === "1", null, { timeout: 20000 });
    const tierTwo = await page.evaluate(async () => {
        const card = document.querySelector('[data-frontier-family="savanna-dry-woodland"]');
        return {
            gold: (await import("./js/core/state.js")).state.resources.gold,
            journal: Number(card?.dataset.frontierJournalCount),
            tier: Number(card?.dataset.frontierJournalTier),
            found: card.querySelectorAll('[data-frontier-journal-unlocked="1"]').length,
            tierTwoFound: card.querySelectorAll('[data-frontier-journal-tier-block="2"] [data-frontier-journal-unlocked="1"]').length,
            tierTwoUnlocked: Number(card.querySelector('[data-frontier-journal-tier-block="2"]')?.dataset.frontierJournalTierUnlocked),
            charter: card?.dataset.frontierCharter,
            cycles: [...card.querySelectorAll("[data-frontier-cycle]")].map(row => ({
                id: row.dataset.frontierCycle,
                phase: Number(row.dataset.frontierCyclePhase),
                harvests: Number(row.dataset.frontierCycleHarvests),
                completions: Number(row.dataset.frontierCycleCompletions),
            })),
        };
    });
    assert.equal(tierTwo.gold, tierTwoGold - 12 + 46, "the first tier-2 note pays its larger grant exactly once");
    assert.equal(tierTwo.journal, 5, "only one tier-2 note may open");
    assert.equal(tierTwo.found, 5);
    assert.equal(tierTwo.tierTwoFound, 1);
    assert.equal(tierTwo.tierTwoUnlocked, 1);
    assert.equal(tierTwo.charter, "0", "the tier-3 charter is still locked");
    assert.equal(tierTwo.cycles.length, 6, "all four recurring and two identity cycles must be visible");
    assert.ok(tierTwo.cycles.every(cycle => cycle.completions >= 0 && cycle.harvests >= 0));
    report.checks.tierLadder = { tierOne, tierTwo };
    await capture("tier-two", page.locator('[data-frontier-family="savanna-dry-woodland"]'));
    await page.waitForTimeout(1900);
    await capture("tier-two-journal", page.locator('[data-frontier-family="savanna-dry-woodland"] .biome-frontier__journal-tiers'));

    await page.locator("#command-close").click();
    await page.locator("#save-btn").click();
    await page.waitForFunction(() => (document.querySelector("#save-status")?.textContent || "").includes("SAVED"), null, { timeout: 15000 });
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.locator("#start-screen").waitFor({ state: "visible", timeout: 15000 });
    await page.waitForFunction(() => !document.querySelector("#continue-game-btn")?.disabled, null, { timeout: 10000 });
    await page.locator("#continue-game-btn").click();
    await page.waitForFunction(async () => (await import("./js/core/state.js")).state.hasStarted, null, { timeout: 60000 });
    await page.evaluate(async () => { (await import("./js/core/state.js")).state.isPaused = true; });
    await reopenBiome();
    await openCard("savanna-dry-woodland");
    const restoredTier = await page.evaluate(async () => {
        const card = document.querySelector('[data-frontier-family="savanna-dry-woodland"]');
        return {
            gold: (await import("./js/core/state.js")).state.resources.gold,
            journal: Number(card?.dataset.frontierJournalCount),
            tier: Number(card?.dataset.frontierJournalTier),
            tierTwoFound: card.querySelectorAll('[data-frontier-journal-tier-block="2"] [data-frontier-journal-unlocked="1"]').length,
            cycles: [...card.querySelectorAll("[data-frontier-cycle]")].map(row => row.dataset.frontierCycle),
        };
    });
    assert.equal(restoredTier.gold, tierTwo.gold, "save/reload must not pay the tier-2 reward again");
    assert.equal(restoredTier.journal, 5);
    assert.equal(restoredTier.tier, 2);
    assert.equal(restoredTier.tierTwoFound, 1);
    assert.deepEqual(restoredTier.cycles, ["seasonal", "long", "pulse", "epoch", "sav-fc-1", "sav-fc-2"]);
    report.checks.persistence = restoredTier;
    await capture("tier-two-restored", page.locator('[data-frontier-family="savanna-dry-woodland"]'));

    // New identity actions are exercised through the same player buttons: one
    // signature step, one permanent form rewrite and one processing batch.
    await nextFrontierYear();
    const signatureButton = page.locator('[data-frontier-family="savanna-dry-woodland"] [data-frontier-action="signature"]');
    assert.equal(await signatureButton.isDisabled(), false, "the signature process must be playable");
    await activate(signatureButton);
    await page.waitForFunction(() => document.querySelector('[data-frontier-family="savanna-dry-woodland"]')?.dataset.frontierIdentityStage === "1", null, { timeout: 20000 });
    const signatureState = await page.evaluate(() => {
        const card = document.querySelector('[data-frontier-family="savanna-dry-woodland"]');
        return {
            stage: card?.dataset.frontierIdentityStage,
            total: card?.dataset.frontierIdentityTotal,
            relics: card.querySelectorAll('[data-frontier-identity-relic-unlocked="1"]').length,
            currentSteps: card.querySelectorAll('[data-frontier-signature-step-state="current"]').length,
            doneSteps: card.querySelectorAll('[data-frontier-signature-step-state="done"]').length,
        };
    });
    assert.equal(signatureState.stage, "1");
    assert.equal(signatureState.total, "4");
    assert.equal(signatureState.relics, 1, "the signature step must unlock a visible relic");
    assert.equal(signatureState.doneSteps, 1);
    report.checks.signature = signatureState;
    await capture("action-signature", page.locator('[data-frontier-family="savanna-dry-woodland"] .biome-frontier__identity'));

    await page.keyboard.press("Escape");
    await page.waitForTimeout(250);
    await page.evaluate(async () => {
        const { state } = await import("./js/core/state.js");
        state.year = Math.max(2, Number(state.year) + 1);
        const site = state.biomeFrontiers.sites.find(row => row.family === "savanna-dry-woodland");
        site.magic = 60;
    });
    await reopenBiome();
    await openCard("savanna-dry-woodland");
    const rewriteButton = page.locator('[data-frontier-family="savanna-dry-woodland"] [data-frontier-action="rewrite"]');
    assert.equal(await rewriteButton.isDisabled(), false, "high wild magic must unlock a permanent form rewrite");
    await activate(rewriteButton);
    await page.waitForFunction(() => document.querySelector('[data-frontier-family="savanna-dry-woodland"]')?.dataset.frontierFormStage === "1", null, { timeout: 20000 });
    const formState = await page.evaluate(() => {
        const card = document.querySelector('[data-frontier-family="savanna-dry-woodland"]');
        const active = card.querySelector('[data-frontier-form-active="1"]');
        return {
            stage: card?.dataset.frontierFormStage,
            active: active?.dataset.frontierForm || "",
            label: active?.querySelector("header b")?.textContent?.trim() || "",
            palette: getComputedStyle(card.querySelector(".biome-frontier__glyph")).getPropertyValue("--frontier-accent").trim(),
        };
    });
    assert.equal(formState.stage, "1");
    assert.ok(formState.active, "the rewritten form must be visible on the site");
    assert.ok(formState.label.length > 3);
    report.checks.form = formState;
    await capture("action-form", page.locator('[data-frontier-family="savanna-dry-woodland"] .biome-frontier__forms'));

    await page.keyboard.press("Escape");
    await page.waitForTimeout(250);
    await page.evaluate(async () => {
        const { state } = await import("./js/core/state.js");
        const site = state.biomeFrontiers.sites.find(row => row.family === "savanna-dry-woodland");
        site.identity.goods["sav-g-ember-pod"] = 5;
    });
    await reopenBiome();
    await openCard("savanna-dry-woodland");
    const craftButton = page.locator('[data-frontier-family="savanna-dry-woodland"] [data-command="frontier-craft"][data-frontier-identity-good="sav-g-firecord"]');
    assert.equal(await craftButton.count(), 1, "the processed good must expose a player craft button");
    assert.equal(await craftButton.isDisabled(), false, "raw stock and recipe cost must enable crafting");
    await activate(craftButton);
    await page.waitForFunction(async () => {
        const { state } = await import("./js/core/state.js");
        const site = state.biomeFrontiers.sites.find(row => row.family === "savanna-dry-woodland");
        return site.identity.goods["sav-g-firecord"] === 1;
    }, null, { timeout: 20000 });
    const craftState = await page.evaluate(async () => {
        const { state } = await import("./js/core/state.js");
        const site = state.biomeFrontiers.sites.find(row => row.family === "savanna-dry-woodland");
        return { raw: site.identity.goods["sav-g-ember-pod"], crafted: site.identity.goods["sav-g-firecord"] };
    });
    assert.equal(craftState.raw, 3);
    assert.equal(craftState.crafted, 1);
    report.checks.craft = craftState;
    await capture("action-craft", page.locator('[data-frontier-family="savanna-dry-woodland"] .biome-frontier__chain'));

    // The final fieldwork click closes one full note chain and one order. The
    // fixture puts the site at the last stage so the test exercises the exact
    // completion buttons and their grants instead of only a first step.
    await page.keyboard.press("Escape");
    await page.waitForTimeout(250);
    await page.evaluate(async () => {
        const { state } = await import("./js/core/state.js");
        state.year = Math.max(2, Number(state.year) + 1);
        Object.assign(state.resources, { gold: 1600, wood: 1600, stone: 1600 });
        const site = state.biomeFrontiers.sites.find(row => row.family === "savanna-dry-woodland");
        site.identity.signature = 4;
        site.identity.fieldwork.notes = ["sav-fn-1", "sav-fn-2", "sav-fn-3", "sav-fn-4"];
        site.identity.fieldwork.noteComplete = false;
        site.identity.fieldwork.lastNoteYear = 0;
        site.identity.fieldwork.orders["sav-fo-1"].stage = 2;
        site.identity.fieldwork.lastOrderYear = 0;
    });
    await reopenBiome();
    await openCard("savanna-dry-woodland");
    const finalNoteButton = page.locator('[data-frontier-family="savanna-dry-woodland"] [data-frontier-field-note="sav-fn-5"] [data-command="frontier-note"]');
    assert.equal(await finalNoteButton.count(), 1, "the last field-note stage must be clickable");
    await activate(finalNoteButton);
    await page.waitForFunction(() => document.querySelector('[data-frontier-family="savanna-dry-woodland"]')?.dataset.frontierFieldNotes === "5"
        && document.querySelector('[data-frontier-fieldwork]')?.dataset.frontierFieldNoteComplete === "1", null, { timeout: 20000 });
    const finalOrderButton = page.locator('[data-frontier-family="savanna-dry-woodland"] [data-frontier-field-order="sav-fo-1"] [data-command="frontier-order"]');
    assert.equal(await finalOrderButton.count(), 1, "the last order step must be clickable");
    await openCard("savanna-dry-woodland");
    await activate(finalOrderButton);
    await page.waitForFunction(() => document.querySelector('[data-frontier-family="savanna-dry-woodland"]')?.dataset.frontierFieldOrders === "1"
        && document.querySelector('[data-frontier-field-order="sav-fo-1"]')?.dataset.frontierFieldOrderComplete === "1", null, { timeout: 20000 });
    const fieldworkComplete = await page.evaluate(() => {
        const card = document.querySelector('[data-frontier-family="savanna-dry-woodland"]');
        return {
            notes: card?.dataset.frontierFieldNotes,
            orders: card?.dataset.frontierFieldOrders,
            noteComplete: card.querySelector('[data-frontier-fieldwork]')?.dataset.frontierFieldNoteComplete,
            orderComplete: card.querySelector('[data-frontier-field-order="sav-fo-1"]')?.dataset.frontierFieldOrderComplete,
            noteStages: card.querySelectorAll("[data-frontier-field-note]").length,
            orderStages: card.querySelectorAll("[data-frontier-field-order]").length,
        };
    });
    assert.equal(fieldworkComplete.notes, "5");
    assert.equal(fieldworkComplete.orders, "1");
    assert.equal(fieldworkComplete.noteComplete, "1");
    assert.equal(fieldworkComplete.orderComplete, "1");
    assert.equal(fieldworkComplete.noteStages, 5);
    assert.equal(fieldworkComplete.orderStages, 2);
    report.checks.fieldworkComplete = fieldworkComplete;
    await capture("fieldwork-complete", page.locator('[data-frontier-family="savanna-dry-woodland"] .biome-frontier__fieldwork'));

    await openAllCards();
    const finalLayout = await auditLayout();
    assert.equal(finalLayout.contentOverflow, 0);
    assert.equal(finalLayout.rootOverflow, 0);
    assert.deepEqual(finalLayout.outside, []);
    assert.deepEqual(finalLayout.buttonOverlaps, []);
    report.checks.finalLayout = finalLayout;
    await captureTop("final-top");

    assert.deepEqual(errors, [], "the register must not log console or page errors");
    assert.deepEqual(badResponses, [], "the register must not request a missing asset");
    report.ok = true;
    report.screenshots = screenshots;
    await import("node:fs/promises").then(fs => fs.writeFile(reportPath, JSON.stringify(report, null, 2)));
    console.log("FRONTIER REGISTER PASS", JSON.stringify({
        viewport, sites: initial.cards,         species: initial.species, points: initial.points, journal: initial.journal,
        survey: afterSurvey.surveyed, conserved: conserved.protected, magic: magicAfter,
        documentOverflow: finalLayout.documentOverflow, contentOverflow: finalLayout.contentOverflow,
        screenshots: screenshots.length, errors: errors.length, badResponses: badResponses.length,
    }));
} catch (error) {
    report.error = String(error?.stack || error);
    await import("node:fs/promises").then(fs => fs.writeFile(reportPath, JSON.stringify(report, null, 2))).catch(() => {});
    console.error("FRONTIER REGISTER FAIL", error);
    process.exitCode = 1;
} finally {
    await context.close().catch(() => {});
    await browser.close().catch(() => {});
    if (server) await new Promise(done => server.close(done));
}
