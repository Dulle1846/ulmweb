// Player-perspective proof for the Goblin Tide.
//
// It founds a real realm through the shipped start screen, advances the tide
// through its own daily pass, opens the MIGRATIONS deck through the real tab,
// inspects the four exchange controls, captures the panel and the painted map
// at desktop and phone widths, and fails on page or console errors.
//
// Run from game/:
//   LD_LIBRARY_PATH=... FONTCONFIG_FILE=... node tests/browser/goblin-tide.mjs

import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { extname, resolve, sep } from "node:path";
import { chromium } from "playwright";

const root = process.cwd();
const port = Number(process.env.E2E_PORT) || 4181;
const outDir = resolve(root, process.env.GOBLIN_TIDE_OUT || "artifacts/goblin-tide");
await mkdir(outDir, { recursive: true });

const mime = {
    ".html": "text/html; charset=utf-8",
    ".js": "text/javascript; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".svg": "image/svg+xml",
    ".json": "application/json",
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".webp": "image/webp",
};
const server = createServer(async (req, res) => {
    try {
        const pathname = decodeURIComponent(new URL(req.url, "http://127.0.0.1").pathname);
        const relative = pathname === "/" ? "index.html" : pathname.slice(1);
        const file = resolve(root, relative);
        if (file !== root && !file.startsWith(root + sep)) {
            res.writeHead(403).end("Forbidden");
            return;
        }
        const data = await readFile(file);
        res.writeHead(200, { "content-type": mime[extname(file)] || "application/octet-stream", "cache-control": "no-store" });
        res.end(data);
    } catch {
        res.writeHead(404, { "content-type": "text/plain" }).end("Not found");
    }
});
await new Promise(done => server.listen(port, "127.0.0.1", done));
const baseUrl = "http://127.0.0.1:" + port;

const browser = await chromium.launch({
    headless: process.env.E2E_HEADED !== "1",
    args: ["--no-sandbox", "--disable-dev-shm-usage"],
});
const errors = [];
const consoleErrors = [];
const results = {};

async function foundRealm(page) {
    await page.goto(baseUrl + "/", { waitUntil: "networkidle" });
    await page.waitForSelector("#start-screen", { state: "visible" });
    await page.locator("#world-seed-input").fill("20261207");
    await page.locator("#player-name-input").fill("Tide-Watcher");
    await page.locator("#start-new-game-btn").click();
    await page.locator("#start-screen").waitFor({ state: "hidden", timeout: 20000 });
    await page.waitForFunction(() => globalThis.state?.hasStarted === true || document.querySelector("#year")?.textContent.includes("YEAR"), null, { timeout: 20000 });
}

async function advanceTide(page) {
    return page.evaluate(async () => {
        const { state } = await import("./js/core/state.js");
        const { updateGoblinTide, goblinTideSnapshot } = await import("./js/systems/goblin-tide.js");
        // Move the calendar into the first licensed spring window and run the
        // real daily pass. No test-only spawn hook is used.
        state.dayOfYear = 88;
        state.tick = Math.max(1, Number(state.tick) || 1) + 1;
        updateGoblinTide();
        let snapshot = goblinTideSnapshot();
        if (!snapshot.active) {
            state.dayOfYear = 100;
            state.tick += 1;
            updateGoblinTide();
            snapshot = goblinTideSnapshot();
        }
        return { snapshot, wave: snapshot.waves[0] || null };
    });
}

try {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: "reduce" });
    const page = await context.newPage();
    page.on("pageerror", error => errors.push(error.message));
    page.on("console", message => { if (message.type() === "error") consoleErrors.push(message.text()); });
    await foundRealm(page);
    const spawned = await advanceTide(page);
    assert.equal(spawned.snapshot.active, true, "a spring tide must spawn on a real realm");
    assert.ok(spawned.wave?.name, "the band must have a remembered name");
    results.spawned = {
        name: spawned.wave.name,
        tribe: spawned.wave.tribeName,
        population: spawned.wave.population,
        stage: spawned.wave.stage,
        horizon: spawned.wave.distance,
        pressure: spawned.snapshot.pressure,
    };

    // Open the deck through the player-visible top-bar command and tab, not by
    // calling a renderer.
    await page.locator("#command-open-btn").click();
    await page.locator("#command-modal").waitFor({ state: "visible" });
    const tab = page.locator('[data-command-tab="migrations"]');
    assert.equal(await tab.count(), 1, "the MIGRATIONS tab must exist");
    await tab.click();
    await page.waitForFunction(() => (document.querySelector("#command-panel-content")?.textContent || "").includes("THE GOBLIN TIDE"), null, { timeout: 20000 });
    await page.waitForFunction(name => (document.querySelector("#command-panel-content")?.textContent || "").includes(name), spawned.wave.name, { timeout: 20000 });
    // The shared hydrator mounts one bounded section per frame. Wait for the
    // final tribe section and the four exchange buttons before reading.
    await page.waitForFunction(() => {
        const panel = document.querySelector("#command-panel-content");
        const text = panel?.textContent || "";
        return text.includes("THE THREE PEOPLE") && text.includes("MARKS ON THE LAND")
            && text.includes("THE ROAD REMEMBERS") && panel.querySelectorAll('[data-command^="tide-"]').length >= 4;
    }, null, { timeout: 20000 });
    const panelText = await page.locator("#command-panel-content").innerText();
    for (const label of ["TIDE PRESSURE", "THE THREE PEOPLE", "MARKS ON THE LAND", "TRIBUTE", "GUIDE", "DRIVE OFF", "BARTER"]) {
        assert.ok(panelText.includes(label), "the deck must expose " + label);
    }
    assert.equal(await page.locator('[data-command="tide-tribute"]').count() >= 1, true);
    assert.equal(await page.locator('[data-command="tide-guide"]').count() >= 1, true);
    assert.equal(await page.locator('[data-command="tide-drive"]').count() >= 1, true);
    assert.equal(await page.locator('[data-command="tide-barter"]').count() >= 1, true);
    results.panel = { tabs: await page.locator("[data-command-tab]").count(), textLength: panelText.length };
    await page.screenshot({ path: resolve(outDir, "migrations-desktop.png"), fullPage: false });

    // Tribute is a real exchange: press it and verify the model and stores.
    const beforeTribute = await page.evaluate(async () => {
        const { state } = await import("./js/core/state.js");
        return { food: state.resources.food, gold: state.resources.gold };
    });
    await page.locator('[data-command="tide-tribute"]').first().click();
    await page.waitForTimeout(250);
    const afterTribute = await page.evaluate(async () => {
        const { state } = await import("./js/core/state.js");
        const { goblinTideSnapshot } = await import("./js/systems/goblin-tide.js");
        const snapshot = goblinTideSnapshot();
        return { food: state.resources.food, gold: state.resources.gold, truce: snapshot.waves[0]?.tributeDays || 0 };
    });
    assert.ok(afterTribute.food < beforeTribute.food, "tribute must spend real food");
    assert.ok(afterTribute.gold < beforeTribute.gold, "tribute must spend real gold");
    assert.ok(afterTribute.truce > 0, "accepted tribute must create a real truce");
    results.tribute = { before: beforeTribute, after: afterTribute };

    // Let the action toast clear so the phone reference shows the deck itself,
    // then resize the still-open dialog: no second open path is involved.
    await page.waitForTimeout(2000);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(400);
    const overflow = await page.evaluate(() => {
        const panel = document.querySelector("#command-panel-content");
        return panel ? panel.scrollWidth - panel.clientWidth : 999;
    });
    assert.ok(overflow <= 2, "the tide deck must not overflow a 390px viewport: " + overflow);
    await page.screenshot({ path: resolve(outDir, "migrations-mobile.png") });
    results.mobile = { overflow, width: 390 };

    // Close the dialog, dismiss any opening realm issue, return to desktop and
    // paint the band on the explored map. The event overlay suspends world
    // drawing, so it must be gone before the visual check.
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.keyboard.press("Escape");
    const dismiss = page.locator("#realm-event-dismiss");
    if (await dismiss.isVisible().catch(() => false)) await dismiss.click();
    const notice = page.locator("#event-notification-close");
    if (await notice.isVisible().catch(() => false)) await notice.click();
    // The proof runs at local midnight unless the realm is moved to midday;
    // the terrain is correctly dark then, which makes the painted layer hard
    // to review. Pause the calendar and show the same scene in daylight.
    await page.evaluate(async () => {
        const { state } = await import("./js/core/state.js");
        state.isPaused = true;
        state.timeOfDay = 12;
    });
    if (await notice.isVisible().catch(() => false)) await notice.click();
    await page.waitForTimeout(250);
    // The command deck and a phone-width pass can leave the world canvas at a
    // stale size. A player resizes the window or the deck closes and the app
    // receives resize; reproduce that single event before measuring.
    await page.evaluate(() => window.dispatchEvent(new Event("resize")));
    await page.waitForFunction(() => (document.querySelector("canvas#canvas")?.width || 0) > 100, null, { timeout: 10000 }).catch(() => {});
    await page.waitForTimeout(600);
    results.beforeMap = await page.evaluate(async () => {
        const { state } = await import("./js/core/state.js");
        const wave = (await import("./js/systems/goblin-tide.js")).goblinTideSnapshot().waves[0];
        return {
            bodyClass: document.body.className,
            modalHidden: document.querySelector("#command-modal")?.classList.contains("hidden"),
            eventHidden: document.querySelector("#realm-event-modal")?.classList.contains("hidden"),
            noticeHidden: document.querySelector("#event-notification")?.classList.contains("hidden"),
            explored: state.explored?.[Math.floor(wave.x)]?.[Math.floor(wave.y)],
            camera: { x: state.camera.x, y: state.camera.y },
            canvas: { width: state.canvas.width, height: state.canvas.height },
        };
    });
    const mapView = await page.evaluate(async () => {
        const { state } = await import("./js/core/state.js");
        const { CELL } = await import("./js/core/config.js");
        const { goblinHabitatScore, goblinTideSnapshot, spawnGoblinWave, updateGoblinTide } = await import("./js/systems/goblin-tide.js");
        const keep = state.entities.find(entity => entity && !entity.dead && entity.isKing);
        // The natural first band enters at the explored frontier. For the map
        // reference, add a second real band inside the known heartland so the
        // painted layer can be reviewed against open, explored land rather
        // than fog. It is spawned by the shipped function, not painted by hand.
        let best = null;
        let bestScore = -Infinity;
        for (let dy = -10; dy <= 10; dy += 2) {
            for (let dx = -10; dx <= 10; dx += 2) {
                if (Math.hypot(dx, dy) < 5) continue;
                const x = Math.max(0, Math.min(state.worldW - 1, Math.round(Number(keep?.x || state.worldW / 2) + dx)));
                const y = Math.max(0, Math.min(state.worldH - 1, Math.round(Number(keep?.y || state.worldH / 2) + dy)));
                if (state.explored?.[x]?.[y] !== true) continue;
                const occupied = state.entities.some(entity => {
                    if (!entity || entity.dead || typeof entity.isBuilding !== "function" || !entity.isBuilding()) return false;
                    return Math.floor(Number(entity.x) || 0) === x && Math.floor(Number(entity.y) || 0) === y;
                });
                if (occupied) continue;
                const score = goblinHabitatScore(x, y, { id: "fixture", preference: ["forest", "grass", "meadow"], aversion: ["rock"] });
                if (score > bestScore) { bestScore = score; best = { x, y }; }
            }
        }
        if (best) spawnGoblinWave({ tribeId: "ashgrin", start: best });
        // Let the shipped daily pass lay a real breadcrumb trail, so the map
        // reference proves the saved trail is painted rather than only stored.
        for (let step = 0; step < 4; step++) {
            state.dayOfYear = Math.min(399, Number(state.dayOfYear) + 6);
            state.tick += 1;
            updateGoblinTide();
        }
        const wave = goblinTideSnapshot().waves.sort((a, b) => a.distance - b.distance)[0];
        const focusX = wave.x;
        const focusY = wave.y;
        state.zoom = 1;
        state.camera.x = focusX * CELL * state.zoom - state.canvas.width / 2;
        state.camera.y = focusY * CELL * state.zoom - state.canvas.height / 2;
        // One explicit frame after the camera jump makes the proof independent
        // of a paused render loop; it is the same drawWorld the game calls.
        const renderer = await import("./js/presentation/rendering/renderer.js");
        await renderer.drawWorld();
        const counts = (await import("./js/presentation/rendering/goblin-tide-render.js")).goblinTideDrawCountForTest();
        return {
            x: focusX, y: focusY, waveX: wave.x, waveY: wave.y, zoom: state.zoom, hour: state.timeOfDay,
            canvas: { width: state.canvas.width, height: state.canvas.height }, counts,
            screen: { x: wave.x * CELL * state.zoom - state.camera.x + CELL * state.zoom * 0.5, y: wave.y * CELL * state.zoom - state.camera.y + CELL * state.zoom * 0.5 },
            waves: goblinTideSnapshot().waves.map(entry => ({ id: entry.id, x: entry.x, y: entry.y, stage: entry.stage, pop: entry.population })),
        };
    });
    await page.waitForTimeout(1200);
    const canvasBox = await page.locator("#canvas").boundingBox();
    if (canvasBox) {
        await page.screenshot({
            path: resolve(outDir, "tide-band-desktop.png"),
            clip: {
                x: Math.max(0, canvasBox.x + mapView.screen.x - 110),
                y: Math.max(0, canvasBox.y + mapView.screen.y - 85),
                width: 220, height: 170,
            },
        });
    }
    results.afterMap = await page.evaluate(async () => {
        const { state } = await import("./js/core/state.js");
        return { hour: state.timeOfDay, paused: state.isPaused };
    });
    await page.screenshot({ path: resolve(outDir, "tide-map-desktop.png") });
    results.map = mapView;

    await writeFile(resolve(outDir, "goblin-tide.json"), JSON.stringify({
        ok: true,
        source: { url: baseUrl, version: (await page.evaluate(() => document.querySelector(".settings-meta b")?.textContent || "")) },
        results,
        errors,
        consoleErrors,
    }, null, 2));
    assert.deepEqual(errors, [], "no page errors");
    assert.deepEqual(consoleErrors, [], "no console errors");
    console.log("Goblin Tide browser proof passed:", JSON.stringify(results, null, 2));
} catch (error) {
    await writeFile(resolve(outDir, "goblin-tide.json"), JSON.stringify({ ok: false, error: error.message, results, errors, consoleErrors }, null, 2));
    throw error;
} finally {
    await browser.close();
    await new Promise(done => server.close(done));
}
