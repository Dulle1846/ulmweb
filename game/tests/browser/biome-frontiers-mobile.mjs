// Smartphone player proof for 1.2.23.2–16.
// Every viewport reads all fifteen field-guide points, opens and closes site
// cards, and executes survey, deep survey, conservation, restoration, revival,
// harvest, stabilisation and sale through the real buttons. It audits touch
// target sizes, horizontal overflow, button overlap, clipped text and the
// visible result after each action.
//
// Usage: npm run test:biome-frontiers-mobile
//        FRONTIER_MOBILE_VIEWPORTS=360x640,640x360 \
//        FRONTIER_MOBILE_BASE_URL=https://kings-and-cards.pages.dev \
//        node tests/browser/biome-frontiers-mobile.mjs
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, extname, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { browserLaunchOptions, checkBrowser, printBrowserHelp } from "./browser-preflight.mjs";

const gameRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
process.chdir(gameRoot);
const defaultViewports = ["360x640", "390x844", "414x896", "640x360", "844x390", "896x414"];
const requested = (process.env.FRONTIER_MOBILE_VIEWPORTS || "")
    .split(",").map(value => value.trim()).filter(Boolean);
const viewports = (requested.length ? requested : defaultViewports).map(value => {
    const match = /^(\d{3,4})x(\d{3,4})$/.exec(value);
    if (!match) throw new Error("Invalid FRONTIER_MOBILE_VIEWPORTS entry: " + value);
    return { width: Number(match[1]), height: Number(match[2]) };
});
const outputDir = resolve(process.env.FRONTIER_MOBILE_OUT || "artifacts/biome-frontiers-mobile");
const seed = 20261228;
const baseChecks = ["initial", "lazyBodies", "guide", "survey", "fieldwork", "conserve", "restore", "stabilise", "revive", "harvest", "sale", "harvest-sale", "deepSurvey", "tierOne", "tierTwo", "tier-two", "signature", "final"];
const baseScreenshots = 12;
const remoteBase = (process.env.FRONTIER_MOBILE_BASE_URL || "").trim().replace(/\/$/, "");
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
const report = { seed, baseUrl, ok: false, viewports: [] };

async function runViewport(viewport, index) {
    const artifactBase = `frontier-mobile-${viewport.width}x${viewport.height}`;
    const context = await browser.newContext({
        viewport: { width: viewport.width, height: viewport.height },
        isMobile: true, hasTouch: true, deviceScaleFactor: 2,
        reducedMotion: "reduce",
    });
    const page = await context.newPage();
    const errors = [];
    const badResponses = [];
    const screenshots = [];
    const checks = {};
    page.on("pageerror", error => errors.push("pageerror: " + error.message));
    page.on("console", message => { if (message.type() === "error") errors.push("console: " + message.text()); });
    page.on("response", response => { if (response.status() >= 400) badResponses.push(response.status() + " " + response.url()); });

    const capture = async name => {
        await page.waitForTimeout(160);
        const path = resolve(outputDir, `${artifactBase}-${name}.png`);
        await page.screenshot({ path, fullPage: false });
        screenshots.push(path);
    };
    const selectBiome = async () => {
        const select = page.locator("#command-tab-select");
        if (await select.isVisible()) await select.selectOption("biome");
        else await page.locator('[data-command-tab="biome"]').tap();
    };
    const openBiome = async () => {
        if (!(await page.locator("#command-modal").isVisible())) {
            await page.locator("#command-open-btn").tap();
            await page.locator("#command-modal").waitFor({ state: "visible", timeout: 10000 });
        }
        await selectBiome();
        await page.locator("#command-panel-content [data-biome-frontier]").waitFor({ state: "visible", timeout: 60000 });
        await page.waitForFunction(() => document.querySelectorAll("[data-frontier-site]").length === 15, null, { timeout: 60000 });
    };
    // Closed site cards mount their body on first open. Expand every site
    // through its real summary, read the full register, then restore the
    // collapsed state the remaining player path expects.
    const openAllCards = async () => {
        await page.evaluate(async () => {
            const cards = [...document.querySelectorAll("[data-frontier-site]")];
            for (const card of cards) {
                if (!card.open) card.querySelector("summary")?.click();
                await new Promise(resolve => requestAnimationFrame(() => resolve()));
            }
        });
        await page.waitForFunction(() => document.querySelectorAll("[data-frontier-field-note]").length === 75, null, { timeout: 30000 });
    };
    const closeAllCards = async () => {
        await page.evaluate(async () => {
            const cards = [...document.querySelectorAll("[data-frontier-site]")];
            for (const card of cards) {
                if (card.open) card.querySelector("summary")?.click();
                await new Promise(resolve => requestAnimationFrame(() => resolve()));
            }
        });
    };
    const closeModal = async () => {
        await page.locator("#command-close").tap();
        await page.locator("#command-modal").waitFor({ state: "hidden", timeout: 10000 });
    };
    const advanceYear = async () => {
        await closeModal();
        await page.evaluate(async () => {
            const { state } = await import("./js/core/state.js");
            state.year = Math.max(2, Number(state.year) + 1);
        });
        await openBiome();
    };
    const card = family => page.locator(`[data-frontier-family="${family}"]`);
    const openCard = async family => {
        const target = card(family);
        if (!(await target.evaluate(element => element.open))) {
            await target.locator("summary").tap();
            await page.waitForFunction(id => document.querySelector(`[data-frontier-family="${id}"]`)?.open === true, family, { timeout: 10000 });
        }
        await target.scrollIntoViewIfNeeded();
        return card(family);
    };
    const closeCard = async family => {
        const target = card(family);
        if (await target.evaluate(element => element.open)) {
            await target.locator("summary").tap();
            await page.waitForFunction(id => document.querySelector(`[data-frontier-family="${id}"]`)?.open === false, family, { timeout: 10000 });
        }
    };
    const clickAction = async (family, action) => {
        const target = await openCard(family);
        const button = target.locator(`[data-frontier-action="${action}"]`);
        assert.equal(await button.count(), 1, `${family} must expose ${action}`);
        assert.equal(await button.isDisabled(), false, `${family} ${action} must be enabled for the review budget`);
        const box = await button.boundingBox();
        assert.ok(box && box.width >= 44 && box.height >= 44, `${family} ${action} must be a 44px touch target`);
        await button.scrollIntoViewIfNeeded();
        const beforeScroll = await page.evaluate(() => ({
            scrollTop: document.querySelector("#command-panel-content")?.scrollTop || 0,
            seq: window.__panelTiming?.seq || 0,
        }));
        await button.tap();
        // The in-place refresh now reuses the bounded part producer. Wait for
        // that staged run to complete instead of guessing a fixed animation
        // budget, then verify the action stayed inside the same task limit.
        await page.waitForFunction(previous => {
            const timing = window.__panelTiming;
            return Boolean(timing && timing.panel === "biome" && timing.seq > previous.seq && timing.complete === true);
        }, beforeScroll, { timeout: 20000 });
        const refresh = await page.evaluate(seq => {
            const entry = (window.__panelTiming?.history || []).find(item => item.seq > seq && item.panel === "biome") || {};
            return { staged: Boolean(entry.staged), maxTaskMs: Number(entry.maxTaskMs) || 0, parts: Number(entry.parts) || 0 };
        }, beforeScroll.seq);
        assert.equal(refresh.staged, true, `${family} ${action} refresh must stay on the bounded staged path`);
        assert.ok(refresh.maxTaskMs <= 100, `${family} ${action} refresh must stay below 100 ms (${refresh.maxTaskMs} ms)`);
        assert.ok(refresh.parts > 1, `${family} ${action} refresh must mount more than one bounded part`);
        await page.waitForTimeout(80);
        assert.equal(await card(family).evaluate(element => element.open), true, `${family} must stay open after ${action}`);
        const afterScroll = await page.evaluate(({ family: familyId, action: actionId }) => {
            const content = document.querySelector("#command-panel-content");
            const result = document.querySelector(`[data-frontier-family="${familyId}"] .biome-frontier__actions`);
            const contentRect = content.getBoundingClientRect();
            const resultRect = result.getBoundingClientRect();
            return {
                scrollTop: content.scrollTop,
                visible: resultRect.top < contentRect.bottom && resultRect.bottom > contentRect.top,
            };
        }, { family, action });
        assert.ok(Math.abs(afterScroll.scrollTop - beforeScroll.scrollTop) <= 80, `${family} ${action} must keep the scroll position`);
        assert.equal(afterScroll.visible, true, `${family} ${action} result must stay in the visible scrollport`);
        return card(family);
    };
    const readCard = async family => card(family).evaluate(element => ({
        open: element.open,
        phase: element.dataset.frontierPhase,
        condition: Number(element.dataset.frontierCondition),
        extent: Number(element.dataset.frontierExtent),
        magic: Number(element.dataset.frontierMagic),
        corruption: Number(element.dataset.frontierCorruption),
        surveyed: element.dataset.frontierSurveyed,
        deep: element.dataset.frontierDeepSurveyed,
        protected: element.dataset.frontierProtected || "",
        goods: Number(element.dataset.frontierGoods),
        journal: Number(element.dataset.frontierJournalCount),
        journalEntries: element.querySelectorAll("[data-frontier-journal]").length,
        journalTier: Number(element.dataset.frontierJournalTier),
        fieldNotes: Number(element.dataset.frontierFieldNotes || 0),
        fieldOrders: Number(element.dataset.frontierFieldOrders || 0),
        fieldNoteCount: element.querySelectorAll("[data-frontier-field-note]").length,
        fieldOrderCount: element.querySelectorAll("[data-frontier-field-order]").length,
        fieldStepCount: element.querySelectorAll("[data-frontier-field-step]").length,
        fieldNoteComplete: element.querySelector("[data-frontier-fieldwork]")?.dataset.frontierFieldNoteComplete || "0",
        identityStage: Number(element.dataset.frontierIdentityStage || 0),
        identityTotal: Number(element.dataset.frontierIdentityTotal || 0),
        formStage: Number(element.dataset.frontierFormStage || 0),
        heritage: Number(element.dataset.frontierHeritage || 0),
        identityRelics: Number(element.querySelector("[data-frontier-identity]")?.dataset.frontierIdentityRelics || 0),
        identityGoods: Number(element.querySelector("[data-frontier-identity]")?.dataset.frontierIdentityGoods || 0),
        commission: element.querySelector("[data-frontier-commission]")?.dataset.frontierCommission || "",
        commissionPaid: element.querySelector("[data-frontier-commission]")?.dataset.frontierCommissionPaid || "",
        commissions: Number(element.dataset.frontierCommissions || 0),
        charter: element.dataset.frontierCharter || "0",
        tierTwoFound: element.querySelectorAll('[data-frontier-journal-tier-block="2"] [data-frontier-journal-unlocked="1"]').length,
        cycles: [...element.querySelectorAll("[data-frontier-cycle]")].map(row => ({
            id: row.dataset.frontierCycle,
            harvests: Number(row.dataset.frontierCycleHarvests),
            completions: Number(row.dataset.frontierCycleCompletions),
        })),
        species: element.querySelectorAll("[data-frontier-species]").length,
        livingSpecies: element.querySelectorAll('[data-frontier-species-status="living"]').length,
        specialists: element.querySelectorAll('[data-frontier-specialist-status="living"]').length,
        history: element.querySelector(".biome-frontier__history")?.textContent?.replace(/\s+/g, " ").trim() || "",
        lastDecision: element.querySelector(".biome-frontier__last")?.textContent?.replace(/\s+/g, " ").trim() || "",
        actions: [...element.querySelectorAll("[data-frontier-action]")].map(button => ({
            action: button.dataset.frontierAction, disabled: button.disabled, title: button.title,
        })),
    }));
    const auditLayout = async (label, includeGuide = false) => page.evaluate(({ label: auditLabel, includeGuide: withGuide }) => {
        const root = document.querySelector("[data-biome-frontier]");
        const content = document.querySelector("#command-panel-content");
        if (!root || !content) return { label: auditLabel, missing: true };
        const contentRect = content.getBoundingClientRect();
        const isVisible = element => {
            const inSummary = Boolean(element.closest("summary"));
            if (element.closest("details:not([open])") && !inSummary) return false;
            const style = getComputedStyle(element);
            if (style.display === "none" || style.visibility === "hidden" || style.opacity === "0") return false;
            const rect = element.getBoundingClientRect();
            return rect.width > 0 && rect.height > 0;
        };
        const outside = [];
        const selectors = [
            ".biome-frontier__summary", ".biome-frontier__climate", ".biome-frontier__card",
            ".biome-frontier__body", ".biome-frontier__meters", ".biome-frontier__hazards",
            ".biome-frontier__species", ".biome-frontier__specialist", ".biome-frontier__good",
            ".biome-frontier__journal-entry", ".biome-frontier__actions", ".biome-frontier__history", ".biome-frontier__guide article",
            ".biome-frontier__identity", ".biome-frontier__signature", ".biome-frontier__signature-step", ".biome-frontier__keystone",
            ".biome-frontier__identity-specialist", ".biome-frontier__identity-hazard", ".biome-frontier__form",
            ".biome-frontier__successor", ".biome-frontier__work", ".biome-frontier__chain-row",
            ".biome-frontier__fieldwork", ".biome-frontier__field-note", ".biome-frontier__field-order",
            ".biome-frontier__field-step", ".biome-frontier__field-summary",
        ];
        for (const element of root.querySelectorAll(selectors.join(","))) {
            if (!isVisible(element)) continue;
            const rect = element.getBoundingClientRect();
            if (rect.left < contentRect.left - 1 || rect.right > contentRect.right + 1) {
                outside.push({ className: String(element.className), left: Math.round(rect.left), right: Math.round(rect.right) });
            }
        }
        const buttons = [...root.querySelectorAll("button, [data-frontier-site] > summary, [data-frontier-guide] > summary"),
            document.querySelector("#command-close"), document.querySelector("#command-tab-select")]
            .filter(Boolean).filter(isVisible);
        const smallTargets = buttons.map(button => {
            const rect = button.getBoundingClientRect();
            return { label: button.id || button.dataset.frontierAction || button.parentElement?.dataset?.frontierFamily || button.textContent.trim().slice(0, 22), width: Math.round(rect.width), height: Math.round(rect.height) };
        }).filter(target => target.width < 44 || target.height < 44);
        const overlaps = [];
        const actionButtons = [...root.querySelectorAll(".biome-frontier__actions button, .biome-frontier__good button, .biome-frontier__chain-actions button")].filter(isVisible);
        for (let first = 0; first < actionButtons.length; first += 1) {
            const a = actionButtons[first].getBoundingClientRect();
            for (let second = first + 1; second < actionButtons.length; second += 1) {
                const b = actionButtons[second].getBoundingClientRect();
                if (a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1) {
                    overlaps.push({ first: actionButtons[first].dataset.frontierAction, second: actionButtons[second].dataset.frontierAction });
                }
            }
        }
        const fontChecks = [];
        if (withGuide) {
            for (const entry of root.querySelectorAll("[data-frontier-point]")) {
                const detail = entry.querySelector("p");
                const consumer = entry.querySelector("em");
                if (!detail || !consumer) continue;
                const detailSize = parseFloat(getComputedStyle(detail).fontSize);
                const consumerSize = parseFloat(getComputedStyle(consumer).fontSize);
                if (detailSize < 10 || consumerSize < 8.5) {
                    fontChecks.push({ id: entry.dataset.frontierPoint, detailSize, consumerSize });
                }
            }
        }
        const clipped = [];
        for (const element of root.querySelectorAll(".biome-frontier__title b, .biome-frontier__title small, .biome-frontier__species b, .biome-frontier__specialist b, .biome-frontier__journal-entry b, .biome-frontier__journal-entry small, .biome-frontier__good b, .biome-frontier__guide article p, .biome-frontier__guide article em, .biome-frontier__signature-step b, .biome-frontier__signature-step small, .biome-frontier__keystone b, .biome-frontier__identity-specialist b, .biome-frontier__identity-hazard b, .biome-frontier__identity-hazard p, .biome-frontier__form b, .biome-frontier__form p, .biome-frontier__successor b, .biome-frontier__successor p, .biome-frontier__work b, .biome-frontier__work small, .biome-frontier__chain-row b, .biome-frontier__chain-row small")) {
            if (!isVisible(element)) continue;
            if (element.scrollWidth > element.clientWidth + 1) {
                clipped.push({ className: String(element.className), text: element.textContent.trim().slice(0, 40) });
            }
        }
        return {
            label: auditLabel,
            viewport: [window.innerWidth, window.innerHeight],
            documentOverflow: Math.max(0, document.documentElement.scrollWidth - window.innerWidth),
            contentOverflow: Math.max(0, content.scrollWidth - content.clientWidth),
            rootOverflow: Math.max(0, root.scrollWidth - root.clientWidth),
            guideOpen: Boolean(root.querySelector('[data-frontier-guide="15"]')?.open),
            outside: outside.slice(0, 12), smallTargets: smallTargets.slice(0, 16),
            buttonOverlaps: overlaps.slice(0, 12), fontChecks: fontChecks.slice(0, 15), clipped: clipped.slice(0, 12),
        };
    }, { label, includeGuide });
    const assertLayout = async (label, includeGuide = false) => {
        const audit = await auditLayout(label, includeGuide);
        assert.equal(audit.documentOverflow, 0, label + ": page overflow");
        assert.equal(audit.contentOverflow, 0, label + ": command content overflow");
        assert.equal(audit.rootOverflow, 0, label + ": frontier register overflow");
        assert.deepEqual(audit.outside, [], label + ": frontier block outside the content");
        assert.deepEqual(audit.smallTargets, [], label + ": touch target below 44px");
        assert.deepEqual(audit.buttonOverlaps, [], label + ": overlapping buttons");
        assert.deepEqual(audit.clipped, [], label + ": clipped text");
        if (includeGuide) assert.deepEqual(audit.fontChecks, [], label + ": unreadable guide text");
        checks[label] = audit;
        return audit;
    };

    try {
        await page.goto(baseUrl + "/", { waitUntil: "domcontentloaded" });
        await page.waitForTimeout(900);
        await page.locator("#world-seed-input").fill(String(seed));
        await page.locator("#player-name-input").fill("Mobile Warden");
        await page.locator("#start-new-game-btn").tap();
        await page.locator("#start-screen").waitFor({ state: "hidden", timeout: 45000 });
        await page.waitForTimeout(700);

        await page.evaluate(async () => {
            const { state } = await import("./js/core/state.js");
            state.isPaused = true;
            Object.assign(state.resources, {
                gold: Math.max(1600, Number(state.resources.gold) || 0),
                wood: Math.max(1600, Number(state.resources.wood) || 0),
                stone: Math.max(1600, Number(state.resources.stone) || 0),
                food: Math.max(1600, Number(state.resources.food) || 0),
            });
            const ice = state.biomeFrontiers.sites.find(site => site.family === "ice-desert");
            ice.condition = 0;
            ice.extent = 4;
            ice.phase = "vanished";
            ice.vanishedYear = state.year;
            ice.lastActionYear = 0;
            ice.protected = false;
            ice.surveyed = false;
            ice.deepSurveyed = false;
            ice.history = [];
            ice.species.forEach(row => { row.status = "vanished"; row.cover = 0; });
            ice.specialists.forEach(row => { row.status = "vanished"; });
        });

        await openBiome();
        await page.waitForFunction(() => document.querySelectorAll("[data-frontier-point]").length === 15, null, { timeout: 60000 });
        // A freshly rendered register keeps only the open card's body: that
        // is what keeps the fifteen-site ledger inside the phone frame budget.
        const lazyFresh = await page.evaluate(() => {
            const cards = [...document.querySelectorAll("[data-frontier-site]")];
            return {
                cards: cards.length,
                open: cards.filter(card => card.open).length,
                closedWithNotes: cards.filter(card => !card.open && card.querySelector("[data-frontier-field-note]")).length,
                openWithNotes: cards.filter(card => card.open && card.querySelectorAll("[data-frontier-field-note]").length === 5).length,
            };
        });
        assert.deepEqual(lazyFresh, { cards: 15, open: 1, closedWithNotes: 0, openWithNotes: 1 });

        await openAllCards();
        const initial = await page.evaluate(() => ({
            cards: document.querySelectorAll("[data-frontier-site]").length,
            keystones: document.querySelectorAll("[data-frontier-keystone]").length,
            identitySpecialists: document.querySelectorAll("[data-frontier-identity-specialist]").length,
            identityHazards: document.querySelectorAll("[data-frontier-identity-hazard]").length,
            identityRelics: document.querySelectorAll("[data-frontier-identity-relic]").length,
            forms: document.querySelectorAll("[data-frontier-form]").length,
            successors: document.querySelectorAll("[data-frontier-climate-successor]").length,
            works: document.querySelectorAll("[data-frontier-heritage-work]").length,
            chainRows: document.querySelectorAll(".biome-frontier__chain-row[data-frontier-identity-good]").length,
            signatures: document.querySelectorAll("[data-frontier-signature]").length,
            journal: document.querySelectorAll("[data-frontier-journal]").length,
            fieldNotes: document.querySelectorAll("[data-frontier-field-note]").length,
            fieldOrders: document.querySelectorAll("[data-frontier-field-order]").length,
            fieldSteps: document.querySelectorAll("[data-frontier-field-step]").length,
            cycles: document.querySelectorAll("[data-frontier-cycle]").length,
            points: document.querySelectorAll("[data-frontier-point]").length,
            requirements: [...document.querySelectorAll("[data-frontier-point]")].map(entry => entry.dataset.frontierPoint),
        }));
        assert.equal(initial.cards, 15);
        assert.equal(initial.keystones, 45);
        assert.equal(initial.identitySpecialists, 30);
        assert.equal(initial.identityHazards, 30);
        assert.equal(initial.identityRelics, 48);
        assert.equal(initial.forms, 30);
        assert.equal(initial.successors, 30);
        assert.equal(initial.works, 6);
        assert.equal(initial.chainRows, 60);
        assert.equal(initial.signatures, 15);
        assert.equal(initial.journal, 360, "all fifteen field journals must mount twenty-four notes");
        assert.equal(initial.fieldNotes, 75, "all fifteen sites must mount five linked fieldwork notes");
        assert.equal(initial.fieldOrders, 30, "all fifteen sites must mount two fieldwork orders");
        assert.equal(initial.fieldSteps, 90, "all fifteen sites must mount three steps per order");
        assert.equal(initial.cycles, 90, "all fifteen sites must mount six cycles");
        assert.equal(initial.points, 15);
        assert.deepEqual(initial.requirements, Array.from({ length: 15 }, (_, offset) => "1.2.23." + (offset + 2)));
        checks.initial = initial;
        await closeAllCards();
        // Re-render through the real seasonal refresh, then open one closed
        // site: its body mounts from the current snapshot on that tap.
        await page.evaluate(() => window.dispatchEvent(new CustomEvent("kac:season-change")));
        await page.waitForFunction(() => document.querySelectorAll("[data-frontier-site]").length === 15
            && document.querySelectorAll("[data-frontier-field-note]").length === 5, null, { timeout: 20000 });
        await openCard("savanna-dry-woodland");
        const lazyOpened = await page.evaluate(() => {
            const card = document.querySelector('[data-frontier-family="savanna-dry-woodland"]');
            return {
                open: card.open,
                notes: card.querySelectorAll("[data-frontier-field-note]").length,
                orders: card.querySelectorAll("[data-frontier-field-order]").length,
                steps: card.querySelectorAll("[data-frontier-field-step]").length,
            };
        });
        assert.deepEqual(lazyOpened, { open: true, notes: 5, orders: 2, steps: 6 });
        await closeCard("savanna-dry-woodland");
        checks.lazyBodies = { fresh: lazyFresh, opened: lazyOpened };
        await page.locator("[data-biome-frontier] > .command-section-title").scrollIntoViewIfNeeded();
        await capture("initial");
        await assertLayout("initial");

        const guide = page.locator('[data-frontier-guide="15"]');
        if (!(await guide.evaluate(element => element.open))) await guide.locator("summary").tap();
        await page.waitForFunction(() => document.querySelector('[data-frontier-guide="15"]')?.open === true);
        const points = Array.from({ length: 15 }, (_, offset) => "1.2.23." + (offset + 2));
        const pointReads = [];
        for (const [offset, id] of points.entries()) {
            const entry = page.locator(`[data-frontier-point="${id}"]`);
            await entry.scrollIntoViewIfNeeded();
            const read = await entry.evaluate(element => {
                const content = document.querySelector("#command-panel-content").getBoundingClientRect();
                const rect = element.getBoundingClientRect();
                const title = element.querySelector("strong")?.textContent?.trim() || "";
                const detail = element.querySelector("p")?.textContent?.trim() || "";
                const consumer = element.querySelector("em")?.textContent?.trim() || "";
                return {
                    id: element.dataset.frontierPoint, title, detailLength: detail.length, consumer,
                    left: Math.round(rect.left), right: Math.round(rect.right),
                    contentLeft: Math.round(content.left), contentRight: Math.round(content.right),
                    overflow: Math.max(0, element.scrollWidth - element.clientWidth),
                };
            });
            assert.ok(read.title.length > 3, id + " must have a readable title");
            assert.ok(read.detailLength > 40, id + " must have a readable detail paragraph");
            assert.match(read.consumer, /^LIVE:/, id + " must name its live consumer");
            assert.ok(read.left >= read.contentLeft - 1 && read.right <= read.contentRight + 1, id + " must stay inside the content");
            assert.equal(read.overflow, 0, id + " must not clip its text");
            pointReads.push(read);
            if (offset === 0) await capture("guide-first");
            if (offset === 14) await capture("guide-last");
        }
        checks.guide = { points: pointReads.length, reads: pointReads };
        await assertLayout("guide", true);
        await guide.locator("summary").tap();
        await page.waitForFunction(() => document.querySelector('[data-frontier-guide="15"]')?.open === false);

        const goldStart = await page.evaluate(async () => (await import("./js/core/state.js")).state.resources.gold);
        const beforeSurvey = await readCard("savanna-dry-woodland");
        await clickAction("savanna-dry-woodland", "survey");
        const afterSurvey = await readCard("savanna-dry-woodland");
        assert.equal(afterSurvey.surveyed, "1");
        assert.ok(afterSurvey.journal >= 1, "the survey must unlock its first field note");
        assert.equal(afterSurvey.journalEntries, 24, "the field journal must mount all twenty-four notes");
        assert.notEqual(afterSurvey.commission, "none", "the first survey must issue a rotating commission");
        assert.ok(afterSurvey.history.includes("survey"), "the survey result must be readable");
        assert.match(afterSurvey.lastDecision, /LAST DECISION · YEAR 1 · SURVEY Redpass Thornsea surveyed/);
        assert.equal(afterSurvey.actions.every(action => action.disabled), true, "a site must allow one action per year");
        const goldAfterSurvey = await page.evaluate(async () => (await import("./js/core/state.js")).state.resources.gold);
        assert.equal(goldAfterSurvey, goldStart - 8 + 18, "the survey fee and its field-note grant must both settle");
        checks.survey = { before: beforeSurvey, after: afterSurvey, gold: [goldStart, goldAfterSurvey] };
        await capture("survey-result");
        await assertLayout("survey");

        await openCard("savanna-dry-woodland");
        const fieldNoteButton = card("savanna-dry-woodland").locator('[data-frontier-field-note="sav-fn-1"] [data-command="frontier-note"]');
        assert.equal(await fieldNoteButton.count(), 1, "the first field-note stage must expose its button");
        const noteBox = await fieldNoteButton.boundingBox();
        assert.ok(noteBox && noteBox.width >= 44 && noteBox.height >= 44, "the field-note action must be a 44px touch target");
        await fieldNoteButton.scrollIntoViewIfNeeded();
        await fieldNoteButton.tap();
        await page.waitForFunction(() => document.querySelector('[data-frontier-family="savanna-dry-woodland"]')?.dataset.frontierFieldNotes === "1", null, { timeout: 20000 });
        const afterFieldNote = await readCard("savanna-dry-woodland");
        assert.equal(afterFieldNote.fieldNotes, 1, "the field-note button must record a real note");
        assert.equal(afterFieldNote.fieldNoteCount, 5, "all five note stages must stay mounted");
        assert.equal(afterFieldNote.fieldOrderCount, 2, "both orders must stay mounted");
        assert.equal(afterFieldNote.fieldStepCount, 6, "all six order steps must stay mounted");

        await openCard("savanna-dry-woodland");
        const fieldOrderButton = card("savanna-dry-woodland").locator('[data-frontier-field-order="sav-fo-1"] [data-command="frontier-order"]');
        assert.equal(await fieldOrderButton.count(), 1, "the first order step must expose its button");
        const orderBox = await fieldOrderButton.boundingBox();
        assert.ok(orderBox && orderBox.width >= 44 && orderBox.height >= 44, "the field-order action must be a 44px touch target");
        await fieldOrderButton.scrollIntoViewIfNeeded();
        await fieldOrderButton.tap();
        await page.waitForFunction(() => document.querySelector('[data-frontier-field-order="sav-fo-1"]')?.dataset.frontierFieldOrderStage === "1", null, { timeout: 20000 });
        const afterFieldOrder = await readCard("savanna-dry-woodland");
        assert.equal(afterFieldOrder.fieldOrders, 0, "one completed step must not count as a completed order");
        checks.fieldwork = { afterFieldNote, afterFieldOrder };
        await capture("fieldwork-result");
        await assertLayout("fieldwork");
        await closeCard("savanna-dry-woodland");

        await clickAction("mangrove", "conserve");
        const conserved = await readCard("mangrove");
        assert.equal(conserved.protected, "1");
        assert.ok(conserved.history.includes("warden's agreement"));
        checks.conserve = conserved;
        await closeCard("mangrove");

        const restoreBefore = await readCard("alpine-grassland");
        await clickAction("alpine-grassland", "restore");
        const restored = await readCard("alpine-grassland");
        assert.ok(restored.condition >= restoreBefore.condition + 8, "restoration must raise condition");
        assert.ok(restored.history.includes("Restoration work"));
        checks.restore = { before: restoreBefore, after: restored };
        await closeCard("alpine-grassland");

        const magicBefore = await readCard("magic-primeval");
        await clickAction("magic-primeval", "stabilise");
        const stabilised = await readCard("magic-primeval");
        assert.ok(stabilised.magic < magicBefore.magic, "stabilisation must lower wild magic");
        assert.ok(stabilised.history.includes("Stabilisation"));
        checks.stabilise = { before: magicBefore, after: stabilised };
        await closeCard("magic-primeval");

        const vanishedBefore = await readCard("ice-desert");
        assert.equal(vanishedBefore.phase, "vanished");
        await clickAction("ice-desert", "revive");
        const revived = await readCard("ice-desert");
        assert.notEqual(revived.phase, "vanished");
        assert.equal(revived.livingSpecies, 3, "revival must restore three founder cohorts");
        assert.ok(revived.history.includes("revived"));
        checks.revive = { before: vanishedBefore, after: revived };
        await capture("revive-result");
        await assertLayout("revive");
        await closeCard("ice-desert");

        await advanceYear();
        const harvestBefore = await readCard("savanna-dry-woodland");
        await clickAction("savanna-dry-woodland", "harvest");
        const harvested = await readCard("savanna-dry-woodland");
        assert.ok(harvested.goods > 0, "harvest must store a rare good");
        assert.ok(harvested.condition < harvestBefore.condition, "harvest must cost condition");
        assert.ok(harvested.history.includes("taken from"));
        assert.match(harvested.lastDecision, /LAST DECISION · YEAR 2 · HARVEST/);
        checks.harvest = { before: harvestBefore, after: harvested };
        const sell = card("savanna-dry-woodland").locator("[data-command='frontier-sell']");
        assert.equal(await sell.count(), 1, "a stored frontier good must expose its sale");
        const sellBox = await sell.boundingBox();
        assert.ok(sellBox && sellBox.width >= 44 && sellBox.height >= 44, "the sale must be a 44px touch target");
        const goldBeforeSale = await page.evaluate(async () => (await import("./js/core/state.js")).state.resources.gold);
        await sell.scrollIntoViewIfNeeded();
        await sell.tap();
        await page.waitForTimeout(450);
        const sold = await readCard("savanna-dry-woodland");
        assert.equal(sold.goods, 0, "sale must empty the stored good");
        const goldAfterSale = await page.evaluate(async () => (await import("./js/core/state.js")).state.resources.gold);
        assert.ok(goldAfterSale > goldBeforeSale, "sale must pay gold");
        assert.ok(sold.history.includes("sold for"));
        checks.sale = { before: goldBeforeSale, after: goldAfterSale, card: sold };
        await capture("harvest-sale-result");
        await assertLayout("harvest-sale");
        await closeCard("savanna-dry-woodland");

        await advanceYear();
        const beforeDeep = await readCard("savanna-dry-woodland");
        await clickAction("savanna-dry-woodland", "deepSurvey");
        const afterDeep = await readCard("savanna-dry-woodland");
        assert.equal(afterDeep.deep, "1");
        assert.equal(afterDeep.specialists, 15, "deep survey must read the living rare community");
        assert.ok(afterDeep.history.includes("deep survey"));
        checks.deepSurvey = { before: beforeDeep, after: afterDeep };
        await capture("deep-survey-result");
        await closeCard("savanna-dry-woodland");

        await advanceYear();
        await clickAction("savanna-dry-woodland", "conserve");
        const tierOneCard = await readCard("savanna-dry-woodland");
        assert.equal(tierOneCard.journal, 4, "four tier-1 notes must be recorded");
        assert.equal(tierOneCard.journalTier, 2, "tier 2 must open after tier 1");
        checks.tierOne = tierOneCard;

        await advanceYear();
        const tierTwoGoldBefore = await page.evaluate(async () => (await import("./js/core/state.js")).state.resources.gold);
        await clickAction("savanna-dry-woodland", "restore");
        const tierTwoCard = await readCard("savanna-dry-woodland");
        const tierTwoGoldAfter = await page.evaluate(async () => (await import("./js/core/state.js")).state.resources.gold);
        assert.equal(tierTwoGoldAfter, tierTwoGoldBefore - 12 + 46, "the tier-2 reward must pay once");
        assert.equal(tierTwoCard.journal, 5);
        assert.equal(tierTwoCard.tierTwoFound, 1, "exactly one tier-2 note must open");
        assert.equal(tierTwoCard.journalTier, 2);
        assert.equal(tierTwoCard.charter, "0");
        assert.equal(tierTwoCard.cycles.length, 6, "all four recurring and two identity cycles must be readable on mobile");
        checks.tierTwo = tierTwoCard;
        await capture("tier-two");
        await page.waitForTimeout(1900);
        await page.locator('[data-frontier-family="savanna-dry-woodland"] .biome-frontier__journal-tiers').scrollIntoViewIfNeeded();
        await capture("tier-two-journal");
        await assertLayout("tier-two");
        await closeCard("savanna-dry-woodland");

        await advanceYear();
        await clickAction("savanna-dry-woodland", "signature");
        const signatureCard = await readCard("savanna-dry-woodland");
        assert.equal(signatureCard.identityStage, 1, "the mobile signature action must advance one visible step");
        assert.equal(signatureCard.identityTotal, 4);
        assert.equal(signatureCard.identityRelics, 1, "the mobile signature step must unlock a relic");
        checks.signature = signatureCard;
        await capture("signature");
        await assertLayout("signature");
        await closeCard("savanna-dry-woodland");

        if (viewport.width === 640 && viewport.height === 360) {
            await closeModal();
            await page.locator("#save-btn").tap();
            await page.waitForFunction(() => (document.querySelector("#save-status")?.textContent || "").includes("SAVED"), null, { timeout: 15000 });
            await page.reload({ waitUntil: "domcontentloaded" });
            await page.locator("#start-screen").waitFor({ state: "visible", timeout: 15000 });
            await page.waitForFunction(() => !document.querySelector("#continue-game-btn")?.disabled, null, { timeout: 10000 });
            await page.locator("#continue-game-btn").tap();
            await page.waitForFunction(async () => (await import("./js/core/state.js")).state.hasStarted, null, { timeout: 60000 });
            await page.evaluate(async () => { (await import("./js/core/state.js")).state.isPaused = true; });
            await openBiome();
            const restored = await readCard("savanna-dry-woodland");
            assert.equal(restored.journal, 5, "the tier-2 progress must survive save/reload");
            assert.equal(restored.journalTier, 2);
            assert.equal(restored.tierTwoFound, 1);
            assert.equal(restored.cycles.length, 6);
            assert.notEqual(restored.commission, "none", "save/reload must keep the active commission");
            checks.mobilePersistence = restored;
            await capture("tier-two-restored");
        }

        await capture("final");
        await assertLayout("final");
        assert.deepEqual(errors, [], "no console or page errors");
        assert.deepEqual(badResponses, [], "no missing assets");
        const persistenceCheck = viewport.width === 640 && viewport.height === 360;
        const expectedChecks = persistenceCheck ? [...baseChecks, "mobilePersistence"] : [...baseChecks];
        const expectedScreenshots = persistenceCheck ? baseScreenshots + 1 : baseScreenshots;
        assert.deepEqual(Object.keys(checks).sort(), expectedChecks.sort(),
            `${viewport.width}x${viewport.height}: every planned check must execute; 640x360 alone adds the save/reload check`);
        assert.equal(screenshots.length, expectedScreenshots,
            `${viewport.width}x${viewport.height}: expected ${expectedScreenshots} screenshots for ${expectedChecks.length} checks`);

        const summary = {
            viewport, baseUrl, ok: true, screenshots, checks,
            checksExecuted: Object.keys(checks).length, checksExpected: expectedChecks.length,
            screenshotsCaptured: screenshots.length, screenshotsExpected: expectedScreenshots,
            optionalPersistenceCheck: persistenceCheck,
            pointsRead: pointReads.length,
            actions: ["survey", "conserve", "restore", "stabilise", "revive", "harvest", "sale", "deepSurvey"],
            errors, badResponses,
        };
        console.log("MOBILE FRONTIER PASS", JSON.stringify({
            viewport: `${viewport.width}x${viewport.height}`,
            guide: pointReads.length,
            survey: afterSurvey.surveyed,
            journal: afterSurvey.journal,
            conserved: conserved.protected,
            restored: [restoreBefore.condition, restored.condition],
            magic: [magicBefore.magic, stabilised.magic],
            revived: revived.phase,
            harvested: harvested.goods,
            sold: sold.goods,
            deep: afterDeep.deep,
            checks: Object.keys(checks).length, screenshots: screenshots.length,
            expectedChecks: expectedChecks.length, expectedScreenshots,
            optionalPersistenceCheck: persistenceCheck,
            errors: errors.length, badResponses: badResponses.length,
        }));
        return summary;
    } catch (error) {
        const failed = { viewport, ok: false, error: String(error?.stack || error), checks, screenshots, errors, badResponses };
        report.viewports.push(failed);
        await writeFile(resolve(outputDir, `frontier-mobile-${viewport.width}x${viewport.height}.json`), JSON.stringify(failed, null, 2));
        throw error;
    } finally {
        await context.close().catch(() => {});
    }
    return null;
}

let failed = false;
for (const [index, viewport] of viewports.entries()) {
    console.log("MOBILE VIEWPORT", viewport.width + "x" + viewport.height);
    try {
        const result = await runViewport(viewport, index);
        report.viewports.push(result);
    } catch (error) {
        failed = true;
        console.error("MOBILE VIEWPORT FAIL", viewport.width + "x" + viewport.height, error);
        break;
    }
}
report.ok = !failed;
await writeFile(resolve(outputDir, "frontier-mobile-report.json"), JSON.stringify(report, null, 2));
await browser.close().catch(() => {});
if (server) await new Promise(done => server.close(done));
if (failed) process.exitCode = 1;
