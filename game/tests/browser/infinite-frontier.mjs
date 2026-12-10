// Player-perspective proof for the endless frontier:
// - found a real realm through the start screen;
// - zoom out and pan more than 4,096 tiles with the keyboard;
// - prove the camera, terrain bake and frontier fog follow;
// - export through the visible settings control, reload, and import the file;
// - require the exact same frontier bitsets and fog after the reload.
//
// Run from game/:
//   node tests/browser/infinite-frontier.mjs
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdir, readFile } from "node:fs/promises";
import { extname, resolve, sep } from "node:path";
import { chromium } from "playwright";

const root = process.cwd();
const port = Number(process.env.E2E_PORT) || 4192;
const outDir = resolve(root, process.env.INFINITE_FRONTIER_OUT || "artifacts/infinite-frontier");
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
const server = createServer(async (request, response) => {
    try {
        const pathname = decodeURIComponent(new URL(request.url, "http://127.0.0.1").pathname);
        const relative = pathname === "/" ? "index.html" : pathname.slice(1);
        const file = resolve(root, relative);
        if (file !== root && !file.startsWith(root + sep)) {
            response.writeHead(403).end("Forbidden");
            return;
        }
        const data = await readFile(file);
        response.writeHead(200, {
            "content-type": mime[extname(file)] || "application/octet-stream",
            "cache-control": "no-store",
        });
        response.end(data);
    } catch {
        response.writeHead(404, { "content-type": "text/plain" }).end("Not found");
    }
});
await new Promise(done => server.listen(port, "127.0.0.1", done));
const baseUrl = "http://127.0.0.1:" + port;

const browser = await chromium.launch({
    headless: process.env.E2E_HEADED !== "1",
    args: ["--no-sandbox", "--disable-dev-shm-usage", "--disable-gpu"],
});
const page = await browser.newPage({
    viewport: { width: 600, height: 900 },
    deviceScaleFactor: 2,
    reducedMotion: "reduce",
});
const pageErrors = [];
const consoleErrors = [];
page.on("pageerror", error => pageErrors.push(error.message));
page.on("console", message => {
    if (message.type() === "error") consoleErrors.push(message.text());
});
const cdp = await page.context().newCDPSession(page);
await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });

async function closeOverlays() {
    await page.evaluate(async () => {
        const { state } = await import("./js/core/state.js");
        state.activeEvent = null;
        state.isPaused = true;
        document.body.classList.remove("ui-modal-open");
        document.getElementById("realm-event-modal")?.classList.add("hidden");
        document.querySelectorAll(".screen-overlay").forEach(element => {
            if (element.id !== "settings-modal" && element.id !== "start-screen") element.classList.add("hidden");
        });
        const { renderUI } = await import("./js/presentation/rendering/ui.js");
        renderUI();
    });
    await page.waitForTimeout(250);
}

async function realmState() {
    return page.evaluate(async () => {
        const { state } = await import("./js/core/state.js");
        const { serializeFrontierState } = await import("./js/world/frontier.js");
        return {
            camera: { x: state.camera.x, y: state.camera.y },
            zoom: state.zoom,
            hasStarted: state.hasStarted,
            saveSchemaVersion: state.saveSchemaVersion,
            explored: state.frontier?.exploredCount || 0,
            chunkCount: state.frontier?.chunks?.size || 0,
            frontier: serializeFrontierState(),
            frontierRevision: state.frontier?.revision || 0,
        };
    });
}

async function centerTile() {
    return page.evaluate(async () => {
        const { state } = await import("./js/core/state.js");
        const { frontierExploredAt } = await import("./js/world/frontier.js");
        const cell = 48 * state.zoom;
        const x = (state.camera.x + state.canvas.width / 2) / cell;
        const y = (state.camera.y + state.canvas.height / 2) / cell;
        return {
            x, y,
            explored: frontierExploredAt(Math.floor(x), Math.floor(y)),
            outsideLegacy: x < 0 || y < 0 || x >= state.worldW || y >= state.worldH,
        };
    });
}

async function frameBudget() {
    return page.evaluate(async () => {
        const { state } = await import("./js/core/state.js");
        const samples = [];
        await new Promise(resolve => {
            let last = performance.now();
            const tick = now => {
                if (now - last > 0) samples.push(Number(state.lastWorldDrawMs) || 0);
                last = now;
                if (samples.length >= 120) resolve();
                else requestAnimationFrame(tick);
            };
            requestAnimationFrame(tick);
        });
        const sorted = samples.slice().sort((a, b) => a - b);
        const p95 = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))];
        return { p95, max: sorted.at(-1), samples: samples.length };
    });
}

try {
    await page.goto(baseUrl + "/", { waitUntil: "networkidle", timeout: 60000 });
    await page.locator("#start-screen").waitFor({ state: "visible", timeout: 30000 });
    await page.locator("#world-seed-input").fill("20261210");
    await page.locator("#player-name-input").fill("Far Walker");
    await page.locator("#start-new-game-btn").click({ noWaitAfter: true, timeout: 120000 });
    await page.locator("#start-screen").waitFor({ state: "hidden", timeout: 120000 });
    await page.waitForFunction(() => {
        const year = document.querySelector("#year")?.textContent || "";
        return year.includes("YEAR");
    }, null, { timeout: 120000 });
    await page.waitForTimeout(1200);
    await closeOverlays();

    // A player zooms to the far tier and holds D. Each key is the shipped
    // KEYBOARD_PAN_STEP, not a test-only camera assignment.
    await page.keyboard.press("1");
    await page.waitForFunction(async () => {
        const { state } = await import("./js/core/state.js");
        return Number(state.zoom) <= 0.181;
    }, null, { timeout: 10000 });
    for (let press = 0; press < 520; press++) await page.keyboard.press("d");
    await page.waitForTimeout(1200);
    await closeOverlays();

    const before = await realmState();
    const beforeCenter = await centerTile();
    assert.ok(before.hasStarted, "the realm must be running");
    assert.ok(beforeCenter.outsideLegacy, "the camera centre must be outside the old rectangle");
    assert.ok(beforeCenter.x > 4096, "the player must pan beyond the retired 4,096-tile wall; got x=" + beforeCenter.x);
    assert.ok(beforeCenter.explored, "looking at the frontier must reveal the centre tile");
    assert.ok(before.explored > 0 && before.chunkCount > 0, "the frontier must carry durable chunk bits");
    assert.ok(before.frontier?.exploredChunks?.length > 0, "the exported frontier must have chunk bitsets");
    await page.screenshot({ path: resolve(outDir, "far-view.png"), fullPage: false });

    // Export through the real settings control, reload the page, then import the
    // downloaded file from the visible start-screen settings dialog.
    await page.locator("#settings-btn").click();
    await page.locator("#settings-modal").waitFor({ state: "visible", timeout: 5000 });
    const downloadPromise = page.waitForEvent("download", { timeout: 15000 });
    await page.locator("#export-save-btn").click();
    const download = await downloadPromise;
    const savePath = await download.path();
    assert.ok(savePath, "the export must produce a readable save");
    const payload = JSON.parse(await readFile(savePath, "utf8"));
    assert.equal(payload.saveSchemaVersion, 17, "the exported realm must use schema 17");
    assert.equal(payload.frontier?.version, 2, "the exported frontier must use the chunk DTO");
    assert.equal(payload.frontier?.explored, undefined, "the old 60k row list must not be exported");
    assert.ok(payload.frontier.exploredChunks.length > 0);
    assert.ok(payload.frontier.exploredChunks.every(chunk => chunk.bits.length === 256));
    await page.locator("#settings-close").click();
    await page.reload({ waitUntil: "networkidle", timeout: 60000 });
    await page.locator("#start-screen").waitFor({ state: "visible", timeout: 30000 });
    await page.locator("#start-settings-btn").click();
    await page.locator("#settings-modal").waitFor({ state: "visible", timeout: 5000 });
    await page.locator("#import-save-input").setInputFiles(savePath);
    await page.waitForFunction(() => {
        const message = document.querySelector("#status-message")?.textContent || "";
        return message.includes("Realm imported") || message.includes("Import failed");
    }, null, { timeout: 30000 });
    const importStatus = (await page.locator("#status-message").textContent() || "").trim();
    assert.match(importStatus, /Realm imported/i, "the exported far realm must import; got: " + importStatus);
    await page.locator("#start-screen").waitFor({ state: "hidden", timeout: 30000 });
    await page.locator("#settings-modal").waitFor({ state: "hidden", timeout: 5000 });
    await page.waitForTimeout(1500);
    await closeOverlays();

    const after = await realmState();
    const afterCenter = await centerTile();
    assert.deepEqual(after.frontier, before.frontier, "the complete frontier must round-trip byte for byte");
    assert.equal(after.explored, before.explored, "the explored tile count must survive");
    assert.equal(after.chunkCount, before.chunkCount, "the explored chunk count must survive");
    assert.deepEqual(after.camera, before.camera, "the far camera position must survive");
    assert.deepEqual(afterCenter, beforeCenter, "the same far tile and its fog must be visible after reload");
    await page.screenshot({ path: resolve(outDir, "reloaded-view.png"), fullPage: false });

    const budget = await frameBudget();
    assert.ok(budget.p95 <= 55, "p95 world draw must stay within 55 ms at 4× CPU; got " + budget.p95);
    assert.ok(pageErrors.length === 0, "page errors: " + pageErrors.join(" | "));
    assert.ok(consoleErrors.length === 0, "console errors: " + consoleErrors.join(" | "));

    console.log(JSON.stringify({
        ok: true,
        before: { camera: before.camera, center: beforeCenter, explored: before.explored, chunks: before.chunkCount, revision: before.frontierRevision },
        after: { camera: after.camera, center: afterCenter, explored: after.explored, chunks: after.chunkCount, revision: after.frontierRevision },
        budget,
        save: { bytes: Buffer.byteLength(JSON.stringify(payload)), chunks: payload.frontier.exploredChunks.length },
        pageErrors,
        consoleErrors,
        screenshots: [resolve(outDir, "far-view.png"), resolve(outDir, "reloaded-view.png")],
    }, null, 2));
} finally {
    await browser.close();
    await new Promise(resolveClose => server.close(resolveClose));
}
