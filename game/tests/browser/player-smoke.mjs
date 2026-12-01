// Player-style smoke test: found a realm through the real start screen, then
// exercise the opening loop the way a new player would. Captures screenshots and
// reports any page/console errors, missing panels, or broken interactions.
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFile, mkdir, writeFile } from "node:fs/promises";
import { extname, resolve, sep } from "node:path";
import { chromium } from "playwright";

const root = process.cwd();
const port = Number(process.env.E2E_PORT) || 4301;
const outDir = resolve(root, "artifacts/player-smoke");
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
function step(name, detail) { report.steps.push({ name, detail }); }

try {
    await page.goto("http://127.0.0.1:" + port + "/", { waitUntil: "domcontentloaded", timeout: 60000 });
    await page.screenshot({ path: resolve(outDir, "01-start-screen.png") });

    // Found a realm like a new player: name + seed + found.
    await page.locator("#player-name-input").fill("Test Ruler");
    await page.locator("#world-seed-input").fill("20261108");
    await page.locator("#realm-name-input").fill("Testaria");
    await page.locator("#start-new-game-btn").click();
    await page.locator("#start-screen").waitFor({ state: "hidden", timeout: 40000 });
    await page.waitForFunction(async () => (await import("./js/core/state.js")).state.hasStarted, null, { timeout: 20000 });
    step("found-realm", "realm founded and started");

    await page.waitForTimeout(1500);
    await page.screenshot({ path: resolve(outDir, "02-first-view.png") });

    // Pause to inspect calmly.
    await page.locator("#pause-btn").click();
    await page.waitForFunction(async () => (await import("./js/core/state.js")).state.isPaused, null, { timeout: 5000 });

    // Read the opening state.
    const opening = await page.evaluate(async () => {
        const { state } = await import("./js/core/state.js");
        return {
            year: state.year, season: state.seasonIndex, day: state.dayOfYear,
            resources: { ...state.resources }, morale: state.morale,
            population: state.population?.total ?? null,
            kingdom: state.kingdomName, player: state.playerName,
            hasCard: Boolean(state.currentCard), handSize: state.hand?.length ?? 0,
            buildings: state.city?.buildings?.length ?? null,
            firstSession: document.querySelectorAll("#first-session-list li").length,
            ambitionTitle: document.getElementById("ambition-title")?.textContent,
            tick: state.tick
        };
    });
    step("opening-state", opening);
    if (!opening.kingdom || opening.kingdom === "New Realm") report.issues.push("kingdom name did not apply: " + opening.kingdom);
    if (opening.resources.wood <= 0) report.issues.push("wood is zero at start");

    // Visit every management panel via the nav deck and capture the active one.
    const panels = ["kingdom","government","people","dynasty","chronicle","politics","diplomacy","economy","resources","buildings","city","cards","creatures","build"];
    for (const panel of panels) {
        const navBtn = page.locator('.realm-nav-button[data-kac-panel="' + panel + '"]');
        if (await navBtn.count() === 0) { report.issues.push("missing nav button for panel: " + panel); continue; }
        await navBtn.click();
        await page.waitForTimeout(400);
        const open = await page.evaluate(() => {
            const modal = document.querySelector(".ui-window:not(.hidden), .management-window:not(.hidden), [data-kac-panel-window]:not(.hidden)");
            return Boolean(modal);
        });
        if (!open) report.issues.push("panel did not open: " + panel);
        await page.screenshot({ path: resolve(outDir, "panel-" + panel + ".png") });
        // close with Escape
        await page.keyboard.press("Escape");
        await page.waitForTimeout(150);
    }
    step("panels-visited", panels.length);

    // Open the build deck and try to place a building via the first affordable card.
    await page.locator("#build-open-btn").click();
    await page.waitForTimeout(500);
    await page.screenshot({ path: resolve(outDir, "03-build-deck.png") });
    const buildInfo = await page.evaluate(() => {
        const cards = [...document.querySelectorAll("[data-build-type], .build-card, .build-option")];
        return { count: cards.length, sample: cards.slice(0,3).map(c => c.textContent.trim().slice(0,40)) };
    });
    step("build-deck", buildInfo);
    await page.keyboard.press("Escape");
    await page.waitForTimeout(200);

    // Let the simulation run a bit at 4x to see a season change / events.
    await page.locator("#speed-4").click();
    await page.locator("#pause-btn").click(); // unpause
    await page.waitForTimeout(4000);
    await page.locator("#pause-btn").click(); // pause again
    const afterRun = await page.evaluate(async () => {
        const { state } = await import("./js/core/state.js");
        return { year: state.year, day: state.dayOfYear, tick: state.tick, eventLog: state.eventLog?.length ?? 0,
            resources: { ...state.resources }, morale: state.morale, gameOver: state.gameOver };
    });
    step("after-run", afterRun);
    await page.screenshot({ path: resolve(outDir, "04-after-run.png") });

    // Save + reload + continue roundtrip.
    await page.locator("#save-btn").click();
    await page.waitForFunction(() => (document.querySelector("#save-status")?.textContent || "").startsWith("LAST SAVED"), null, { timeout: 15000 });
    await page.reload({ waitUntil: "networkidle", timeout: 60000 });
    await page.locator("#start-screen").waitFor({ state: "visible", timeout: 30000 });
    await page.waitForFunction(() => {
        const b = document.querySelector("#continue-game-btn");
        return b && !b.disabled && (b.textContent || "").includes("CONTINUE");
    }, null, { timeout: 15000 });
    await page.locator("#continue-game-btn").click();
    await page.waitForFunction(() => {
        const m = document.querySelector("#status-message")?.textContent || "";
        return m.includes("Loaded realm") || m.includes("Load failed");
    }, null, { timeout: 20000 });
    const loadStatus = (await page.locator("#status-message").innerText()).trim();
    step("save-load", loadStatus);
    if (!loadStatus.includes("Loaded realm")) report.issues.push("save/load failed: " + loadStatus);

    assert.deepEqual(pageErrors, [], "no page errors expected");
    assert.deepEqual(consoleErrors, [], "no console errors expected");
    report.ok = true;
} catch (error) {
    report.ok = false;
    report.fatal = error.message;
    await page.screenshot({ path: resolve(outDir, "99-failure.png") }).catch(() => {});
} finally {
    report.pageErrors = pageErrors;
    report.consoleErrors = consoleErrors;
    await writeFile(resolve(outDir, "report.json"), JSON.stringify(report, null, 2));
    console.log(JSON.stringify(report, null, 2));
    await browser.close();
    await new Promise(r => server.close(r));
}