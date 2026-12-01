// Deep player-loop test: found a realm, then complete the five first-session
// goals through the real UI (build a house, lay a road, draw a card), play a card
// onto the map, and scan the whole document for NaN/undefined/Infinity text and
// horizontal overflow at desktop and phone viewports.
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFile, mkdir, writeFile } from "node:fs/promises";
import { extname, resolve, sep } from "node:path";
import { chromium } from "playwright";

const root = process.cwd();
const port = Number(process.env.E2E_PORT) || 4302;
const outDir = resolve(root, "artifacts/player-loop");
await mkdir(outDir, { recursive: true });
const mime = {
    ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8",
    ".css": "text/css; charset=utf-8", ".svg": "image/svg+xml", ".json": "application/json",
    ".png": "image/png", ".jpg": "image/jpeg", ".webp": "image/webp"
};
const server = createServer(async (req, res) => {
    try {
        const pathname = decodeURIComponent(new URL(req.url, "http://127.0.0.1").pathname);
        const relative = pathname === "/" ? "index.html" : pathname.slice(1);
        const file = resolve(root, relative);
        if (file !== root && !file.startsWith(root + sep)) { res.writeHead(403).end("Forbidden"); return; }
        const data = await readFile(file);
        res.writeHead(200, { "content-type": mime[extname(file)] || "application/octet-stream", "cache-control": "no-store" });
        res.end(data);
    } catch { res.writeHead(404, { "content-type": "text/plain" }).end("Not found"); }
});
await new Promise(r => server.listen(port, "127.0.0.1", r));
const browser = await chromium.launch({
    headless: true,
    executablePath: process.env.E2E_CHROMIUM_EXECUTABLE || undefined,
    args: ["--no-sandbox", "--disable-dev-shm-usage"]
});
const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, reducedMotion: "reduce" });
const pageErrors = [];
const consoleErrors = [];
page.on("pageerror", e => pageErrors.push(e.message));
page.on("console", m => { if (m.type() === "error") consoleErrors.push(m.text()); });

const report = { steps: [], issues: [] };
const step = (name, detail) => report.steps.push({ name, detail });

async function scanText(label) {
    const found = await page.evaluate(() => {
        const bad = [];
        const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
        let n;
        while ((n = walk.nextNode())) {
            const t = n.nodeValue;
            if (!t) continue;
            if (/\b(NaN|undefined|Infinity)\b/.test(t)) {
                const el = n.parentElement;
                if (el && el.offsetParent !== null) bad.push({ text: t.trim().slice(0, 60), cls: el.className?.toString().slice(0,40) });
            }
        }
        return bad.slice(0, 20);
    });
    if (found.length) report.issues.push({ label, kind: "bad-text", found });
    return found.length;
}

async function scanOverflow(label) {
    const overflow = await page.evaluate(() => ({
        docW: document.documentElement.scrollWidth,
        winW: window.innerWidth,
        offenders: [...document.querySelectorAll("body *")].filter(el => {
            const r = el.getBoundingClientRect();
            return r.width > 0 && r.right > window.innerWidth + 2 && getComputedStyle(el).position !== "fixed";
        }).slice(0, 8).map(el => ({ tag: el.tagName, cls: String(el.className).slice(0,40), right: Math.round(el.getBoundingClientRect().right) }))
    }));
    if (overflow.docW > overflow.winW + 2) report.issues.push({ label, kind: "overflow", overflow });
    return overflow;
}

try {
    await page.goto("http://127.0.0.1:" + port + "/", { waitUntil: "domcontentloaded", timeout: 60000 });
    await page.locator("#player-name-input").fill("Loop Tester");
    await page.locator("#world-seed-input").fill("20261108");
    await page.locator("#start-new-game-btn").click();
    await page.locator("#start-screen").waitFor({ state: "hidden", timeout: 40000 });
    await page.waitForFunction(async () => (await import("./js/core/state.js")).state.hasStarted, null, { timeout: 20000 });
    await page.waitForTimeout(800);

    // Keep the realm running so map placement works (desktop ignores map clicks
    // while paused by design). Slow it to 0.5x for calmer interaction.
    await page.evaluate(async () => {
        const { state } = await import("./js/core/state.js");
        state.isPaused = false;
        state.gameSpeed = 0.5;
    });

    const fs0 = await page.evaluate(async () => {
        const { getFirstSessionSnapshot } = await import("./js/presentation/first-session.js");
        const s = getFirstSessionSnapshot();
        return { completed: s.completed, total: s.total, currentId: s.currentId, items: s.items.map(i => ({ id: i.id, done: i.done })) };
    });
    step("first-session-start", fs0);

    // --- Build a house: open build deck, category "homes", pick cottage, click map.
    await page.locator("#build-open-btn").click();
    await page.waitForTimeout(300);
    // find the homes category button
    const catSel = await page.evaluate(() => {
        const cats = [...document.querySelectorAll("[data-build-category]")].map(c => c.dataset.buildCategory);
        return cats;
    });
    step("build-categories", catSel);
    const homeCat = catSel.find(c => /hom|hous|residen|cottage/i.test(c)) || catSel[0];
    await page.locator('[data-build-category="' + homeCat + '"]').click();
    await page.waitForTimeout(300);
    const buildTypes = await page.evaluate(() => [...document.querySelectorAll("[data-build-type]")].map(b => ({ type: b.dataset.buildType, dis: b.getAttribute("aria-disabled") })));
    step("home-build-types", buildTypes);
    const buildable = buildTypes.find(b => b.dis !== "true");
    assert.ok(buildable, "at least one home type must be affordable at start");
    await page.locator('[data-build-type="' + buildable.type + '"]').click();
    await page.waitForTimeout(300);
    // Now click on the map canvas center to place.
    const canvas = page.locator("#canvas");
    const box = await canvas.boundingBox();
    // Try a few points near center until a building site is created.
    let placed = false;
    for (const [dx, dy] of [[200,100],[260,60],[-220,120],[320,160],[0,220],[220,-120],[-280,-80],[400,0],[0,-260]]) {
        await page.mouse.click(box.x + box.width/2 + dx, box.y + box.height/2 + dy);
        await page.waitForTimeout(250);
        placed = await page.evaluate(async () => {
            const { state } = await import("./js/core/state.js");
            return (state.statistics?.totalHousesBuilt || 0) > 0 || (state.city?.buildings?.length || 0) > 0;
        });
        if (placed) break;
    }
    step("house-placed", { placed });
    if (!placed) report.issues.push({ kind: "house-not-placed" });
    await page.keyboard.press("Escape");
    await page.waitForTimeout(200);

    // --- Lay a road: build deck -> roads category -> first road type -> click map.
    await page.locator("#build-open-btn").click();
    await page.waitForTimeout(300);
    const roadCat = await page.evaluate(() => [...document.querySelectorAll("[data-build-category]")].map(c => c.dataset.buildCategory).find(c => /road/i.test(c)));
    if (roadCat) {
        await page.locator('[data-build-category="' + roadCat + '"]').click();
        await page.waitForTimeout(300);
        const roadType = await page.evaluate(() => document.querySelector("[data-road-type]")?.dataset.roadType);
        if (roadType) {
            await page.locator('[data-road-type="' + roadType + '"]').click();
            await page.waitForTimeout(200);
            for (const [dx, dy] of [[200,100],[260,120],[-220,140],[320,60],[120,220]]) {
                await page.mouse.click(box.x + box.width/2 + dx, box.y + box.height/2 + dy);
                await page.waitForTimeout(200);
                const laid = await page.evaluate(async () => (await import("./js/core/state.js")).state.statistics?.totalRoadTilesBuilt || 0);
                if (laid > 0) break;
            }
            await page.keyboard.press("Escape");
        }
    }
    const roadLaid = await page.evaluate(async () => (await import("./js/core/state.js")).state.statistics?.totalRoadTilesBuilt || 0);
    step("road-laid", { roadLaid });

    // --- Draw a card via management deck.
    await page.locator("#command-open-btn").click();
    await page.waitForTimeout(300);
    await page.locator('[data-command-tab="cards"]').click();
    await page.waitForTimeout(400);
    const drawBtn = page.locator('[data-command="draw-card"]:not([disabled])');
    if (await drawBtn.count()) {
        await drawBtn.click();
        await page.waitForTimeout(400);
    }
    const cardDrawn = await page.evaluate(async () => {
        const { state } = await import("./js/core/state.js");
        return { drawn: state.statistics?.totalCardsDrawn || 0, hand: state.hand?.length || 0, current: state.currentCard?.name || state.currentCard?.title || null };
    });
    step("card-drawn", cardDrawn);
    // select the first card in hand if present
    const cardSel = await page.evaluate(() => {
        const b = document.querySelector('#command-panel-content [data-command="select-card"]');
        return b ? b.dataset.value : null;
    });
    if (cardSel) {
        await page.locator('#command-panel-content [data-command="select-card"][data-value="' + cardSel + '"]').first().click();
        await page.waitForTimeout(300);
    }
    await page.keyboard.press("Escape");
    await page.waitForTimeout(200);

    // --- Play selected card onto map by dragging from the Selected Card panel.
    const hasCard = await page.evaluate(async () => {
        const { state } = await import("./js/core/state.js");
        return Boolean(state.currentCard);
    });
    if (hasCard) {
        const cardBox = await page.locator("#card-container").boundingBox();
        for (const [dx, dy] of [[240, 120], [300, 80], [-260, 140], [360, 180]]) {
            await page.mouse.move(cardBox.x + cardBox.width / 2, cardBox.y + cardBox.height / 2);
            await page.mouse.down();
            await page.mouse.move(box.x + box.width / 2 + dx, box.y + box.height / 2 + dy, { steps: 8 });
            await page.mouse.up();
            await page.waitForTimeout(300);
            const still = await page.evaluate(async () => Boolean((await import("./js/core/state.js")).state.currentCard));
            if (!still) break;
        }
    }
    step("card-played", { hadCard: hasCard });

    // Final first-session state.
    const fs1 = await page.evaluate(async () => {
        const { getFirstSessionSnapshot } = await import("./js/presentation/first-session.js");
        const s = getFirstSessionSnapshot();
        return { completed: s.completed, total: s.total, items: s.items.map(i => ({ id: i.id, done: i.done })) };
    });
    step("first-session-end", fs1);
    if (fs1.completed <= fs0.completed) report.issues.push({ kind: "first-session-did-not-advance", before: fs0.completed, after: fs1.completed });

    await scanText("desktop");
    await scanOverflow("desktop-1440");
    await page.screenshot({ path: resolve(outDir, "desktop-final.png") });

    // Phone viewport overflow + text scan.
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(500);
    await scanText("phone");
    await scanOverflow("phone-390");
    await page.screenshot({ path: resolve(outDir, "phone-final.png") });

    assert.deepEqual(pageErrors, [], "no page errors expected");
    assert.deepEqual(consoleErrors, [], "no console errors expected");
    report.ok = report.issues.length === 0;
} catch (error) {
    report.ok = false;
    report.fatal = error.message + "\n" + error.stack;
    await page.screenshot({ path: resolve(outDir, "99-failure.png") }).catch(() => {});
} finally {
    report.pageErrors = pageErrors;
    report.consoleErrors = consoleErrors;
    await writeFile(resolve(outDir, "report.json"), JSON.stringify(report, null, 2));
    console.log(JSON.stringify(report, null, 2));
    await browser.close();
    await new Promise(r => server.close(r));
}