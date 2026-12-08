// Player-seat proof for the selected-card inspector.
//
// Select a card from the empty inspector at desktop and phone widths and
// assert the card is actually inside its panel/viewport. The reveal is a
// bounded settle loop, so also prove that a player's own scroll cancels it
// instead of being dragged back to the card.
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, resolve, sep } from "node:path";
import { chromium } from "playwright";
import { browserLaunchOptions } from "./browser-preflight.mjs";

const root = resolve(process.cwd());
const port = Number(process.env.E2E_PORT) || 4197;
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
await new Promise(done => server.listen(port, "127.0.0.1", done));

const browser = await chromium.launch(browserLaunchOptions());
const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, reducedMotion: "reduce" });
const pageErrors = [];
const consoleErrors = [];
page.on("pageerror", error => pageErrors.push(error.message));
page.on("console", message => { if (message.type() === "error") consoleErrors.push(message.text()); });

async function started() {
    return page.evaluate(async () => (await import("./js/core/state.js")).state.hasStarted);
}
async function openCards() {
    await page.locator('[data-kac-panel="cards"]').click();
    await page.waitForTimeout(300);
}
async function selectFreshCard(waitAfter = 1000) {
    if (await page.locator("#skip-card-btn").isVisible().catch(() => false)) {
        await page.locator("#skip-card-btn").click();
        await page.waitForTimeout(250);
    }
    await page.evaluate(() => { const panel = document.querySelector(".side-panel"); if (panel) panel.scrollTop = 0; });
    await openCards();
    if (!(await page.locator('[data-command="draw-card"]').count())) throw new Error("Cards panel did not offer a draw");
    await page.locator('[data-command="draw-card"]').click();
    await page.waitForTimeout(250);
    await page.locator('[data-command="select-card"]').first().click();
    await page.waitForTimeout(waitAfter);
}
async function geometry() {
    return page.evaluate(async () => {
        const { state } = await import("./js/core/state.js");
        const panel = document.querySelector(".side-panel");
        const section = document.querySelector(".card-section");
        const panelRect = panel?.getBoundingClientRect();
        const cardRect = section?.getBoundingClientRect();
        return {
            selected: state.currentCard?.instanceId || null,
            panel: panelRect && { top: panelRect.top, bottom: panelRect.bottom },
            card: cardRect && { top: cardRect.top, bottom: cardRect.bottom },
            panelScroll: panel?.scrollTop ?? null,
            pageScroll: window.scrollY,
            viewport: window.innerHeight
        };
    });
}

try {
    await page.goto("http://127.0.0.1:" + port + "/", { waitUntil: "domcontentloaded", timeout: 60000 });
    await page.locator("#world-seed-input").fill("20261208");
    await page.locator("#player-name-input").fill("Card Steward");
    await page.locator("#start-new-game-btn").click();
    for (let attempt = 0; attempt < 40 && !(await started()); attempt++) await page.waitForTimeout(250);
    assert.equal(await started(), true, "the founding button must start a realm");
    await page.waitForTimeout(500);

    await selectFreshCard();
    const desktop = await geometry();
    assert.ok(desktop.selected, "the card must be selected");
    assert.ok(desktop.card.top >= desktop.panel.top - 1 && desktop.card.bottom <= desktop.panel.bottom + 1,
        "a selected card must be fully visible in the desktop side panel");
    await page.screenshot({ path: "artifacts/card-reveal-desktop.png" });

    // A player wheel immediately after selecting must win, including while the
    // reveal's own programmatic scroll is still settling. Wait past the final
    // 1.2 s settle beat to prove no later pass pulls the rail back down.
    const panelBox = await page.locator(".side-panel").boundingBox();
    assert.ok(panelBox, "the desktop side panel must be measurable");
    await selectFreshCard(0);
    await page.mouse.move(panelBox.x + panelBox.width / 2, panelBox.y + Math.min(120, panelBox.height / 2));
    await page.mouse.wheel(0, -480);
    await page.waitForTimeout(1600);
    const immediateScroll = await geometry();
    assert.ok(immediateScroll.selected, "the immediate scroll must keep its selected card");
    assert.ok(immediateScroll.panelScroll <= 2,
        "an immediate player wheel must cancel every pending reveal pass");

    // The same rule applies once the card has been revealed: dragging the rail
    // back to the top must stay at the top.
    await selectFreshCard(250);
    await page.waitForFunction(() => (document.querySelector(".side-panel")?.scrollTop ?? 0) > 2, null, { timeout: 3000 });
    const beforeScroll = await geometry();
    await page.mouse.move(panelBox.x + panelBox.width / 2, panelBox.y + Math.min(120, panelBox.height / 2));
    await page.mouse.wheel(0, -480);
    await page.waitForTimeout(1600);
    const scrolled = await geometry();
    assert.ok(scrolled.panelScroll <= 2, "the reveal retries must stop when the player scrolls the rail");
    assert.equal(scrolled.selected, beforeScroll.selected, "the scroll check must not change the selected card");

    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(600);
    await page.evaluate(() => window.scrollTo(0, 0));
    await selectFreshCard();
    const mobile = await geometry();
    assert.ok(mobile.selected, "the phone must select a card");
    assert.ok(mobile.pageScroll <= 2, "selecting a card must leave the phone map in place for the placing tap");
    assert.match(await page.locator("#action-toast").innerText(), /TAP THE MAP TO PLACE IT/,
        "the phone must tell the player how to place the selected card");
    await page.screenshot({ path: "artifacts/card-reveal-mobile.png" });
    // The inspector is still reachable for inspection when the player asks for it.
    await page.evaluate(() => document.querySelector(".card-section").scrollIntoView({ block: "center" }));
    await page.waitForTimeout(300);
    const inspected = await geometry();
    assert.ok(inspected.card.top >= 0 && inspected.card.bottom <= inspected.viewport + 1,
        "the phone card inspector must be fully visible once the player scrolls to it");

    assert.deepEqual(pageErrors, []);
    assert.deepEqual(consoleErrors, []);
    console.log(JSON.stringify({ ok: true, desktop, scrolled, mobile }));
} finally {
    await browser.close();
    await new Promise(done => server.close(done));
}
