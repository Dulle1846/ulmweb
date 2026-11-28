// Real-browser proof for item 30. A live realm has its module-scope derived
// caches populated, is saved, is deliberately changed to show a stale ledger,
// then is restored through the visible LOAD button without a page reload. The
// active management panel must rebuild from the loaded realm and the caches
// must be invalidated once by the load path. No page or console errors.
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, resolve, sep } from "node:path";
import { chromium } from "playwright";
import { browserLaunchOptions } from "./browser-preflight.mjs";

const root = resolve(process.cwd());
const port = Number(process.env.E2E_PORT) || 4390;
const mime = {
    ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8",
    ".css": "text/css; charset=utf-8", ".svg": "image/svg+xml", ".json": "application/json"
};
const server = createServer(async (req, res) => {
    try {
        const pathname = decodeURIComponent(new URL(req.url, "http://127.0.0.1").pathname);
        const file = resolve(root, pathname === "/" ? "index.html" : pathname.slice(1));
        if (file !== root && !file.startsWith(root + sep)) return res.writeHead(403).end("Forbidden");
        const data = await readFile(file);
        res.writeHead(200, { "content-type": mime[extname(file)] || "application/octet-stream", "cache-control": "no-store" });
        res.end(data);
    } catch {
        res.writeHead(404).end("Not found");
    }
});
await new Promise(done => server.listen(port, "127.0.0.1", done));

const browser = await chromium.launch(browserLaunchOptions());
const page = await browser.newPage({ viewport: { width: 1440, height: 960 }, reducedMotion: "reduce" });
const pageErrors = [];
const consoleErrors = [];
page.on("pageerror", error => pageErrors.push(error.message));
page.on("console", message => {
    if (message.type() === "error") consoleErrors.push(message.text());
});

async function openPanel(id) {
    if (await page.locator("#command-modal").evaluate(element => element.classList.contains("hidden"))) {
        await page.locator("#command-open-btn").click();
        await page.locator("#command-modal").waitFor({ state: "visible", timeout: 15000 });
    }
    await page.locator('[data-command-tab="' + id + '"]').click();
    await page.waitForFunction(tab => {
        const button = document.querySelector('[data-command-tab="' + tab + '"]');
        const content = document.querySelector("#command-panel-content");
        return Boolean(button?.classList.contains("is-active") && content?.textContent.trim().length > 40);
    }, id, { timeout: 20000 });
}

const result = {};
try {
    await page.goto("http://127.0.0.1:" + port + "/", { waitUntil: "domcontentloaded", timeout: 60000 });
    await page.locator("#world-seed-input").fill("20261128");
    await page.locator("#player-name-input").fill("Derived Load Proof");
    await page.locator("#start-new-game-btn").click({ noWaitAfter: true, timeout: 120000 });
    await page.locator("#start-screen").waitFor({ state: "hidden", timeout: 120000 });
    await page.locator("#pause-btn").click({ noWaitAfter: true });
    await page.waitForFunction(async () => (await import("./js/core/state.js")).state.isPaused, null, { timeout: 10000 });

    const savedName = await page.evaluate(async () => (await import("./js/core/state.js")).state.identity.kingdomName);
    assert.ok(savedName && savedName !== "STALE REALM", "the fixture must start with a real realm name");
    await openPanel("kingdom");
    await page.waitForFunction(name => document.querySelector("#command-panel-content")?.textContent.includes(name), savedName, { timeout: 20000 });

    result.populated = await page.evaluate(async () => {
        const { state } = await import("./js/core/state.js");
        const forestModel = await import("./js/world/forest-model.js");
        forestModel.clearForestModelCaches();
        forestModel.resetForestModelTelemetry();
        forestModel.precomputeForestChunk({
            chunkX: 0, chunkY: 0, seed: state.worldSeed,
            climate: state.worldOptions?.climate || "temperate", day: state.dayOfYear
        });
        return forestModel.forestModelCacheStats();
    });
    assert.ok(result.populated.chunks > 0, "the fixture must populate the forest-model cache before the load");

    // The management overlay covers the header button; invoke the same real
    // handler directly so the panel stays open across the save.
    await page.evaluate(() => document.getElementById("save-btn")?.click());
    await page.waitForFunction(() => (document.querySelector("#save-status")?.textContent || "").startsWith("LAST SAVED"), null, { timeout: 20000 });

    // Make the live realm visibly stale, then force an ordinary panel rebuild.
    await page.evaluate(async () => {
        const { state } = await import("./js/core/state.js");
        state.identity.kingdomName = "STALE REALM";
        state.kingdomName = "STALE REALM";
    });
    await openPanel("population");
    await openPanel("kingdom");
    await page.waitForFunction(() => document.querySelector("#command-panel-content")?.textContent.includes("STALE REALM"), null, { timeout: 20000 });

    const resetsBeforeLoad = await page.evaluate(async () => (await import("./js/core/derived-views.js")).derivedViewResetCount());
    await page.evaluate(() => document.getElementById("load-btn")?.click());
    await page.waitForFunction(() => (document.querySelector("#status-message")?.textContent || "").includes("Loaded realm"), null, { timeout: 30000 });
    try {
        await page.waitForFunction(name => {
            const text = document.querySelector("#command-panel-content")?.textContent || "";
            return text.includes(name) && !text.includes("STALE REALM");
        }, savedName, { timeout: 30000 });
    } catch (error) {
        const diagnostic = await page.evaluate(async () => {
            const { state } = await import("./js/core/state.js");
            return {
                panel: (document.querySelector("#command-panel-content")?.textContent || "").slice(0, 400),
                status: document.querySelector("#status-message")?.textContent || "",
                activeTab: document.querySelector('[data-command-tab].is-active')?.dataset.commandTab || "",
                name: state.identity?.kingdomName || "",
                modalHidden: document.querySelector("#command-modal")?.classList.contains("hidden")
            };
        });
        console.log(JSON.stringify({ diagnostic, pageErrors, consoleErrors }, null, 2));
        throw error;
    }
    const panelText = await page.locator("#command-panel-content").textContent();
    assert.match(panelText, new RegExp(savedName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")), "the open panel must rebuild from the loaded realm");
    assert.equal(/STALE REALM/.test(panelText), false, "the stale realm must disappear without a manual tab click");

    result.caches = await page.evaluate(async () => {
        const forestModel = await import("./js/world/forest-model.js");
        const { derivedViewCacheStats, derivedViewResetCount } = await import("./js/core/derived-views.js");
        return {
            caches: forestModel.forestModelCacheStats(),
            telemetry: forestModel.forestModelTelemetrySnapshot(),
            derived: derivedViewCacheStats(),
            resets: derivedViewResetCount()
        };
    });
    for (const key of ["distributions", "limits", "speciesPools", "chunks"]) {
        assert.equal(result.caches.caches[key], 0, key + " cache must be empty after the in-place load");
    }
    assert.equal(result.caches.telemetry.chunksBuilt, 0, "forest-model telemetry must be reset by the load");
    assert.equal(result.caches.telemetry.cacheHits, 0, "no stale cache hit may follow the load");
    assert.ok(result.caches.resets > resetsBeforeLoad, "the real load path must invalidate derived views once");
    assert.deepEqual(pageErrors, [], "the proof must not raise page errors");
    assert.deepEqual(consoleErrors, [], "the proof must not raise console errors");
    result.ok = true;
    console.log(JSON.stringify(result, null, 2));
} finally {
    await browser.close();
    await new Promise(done => server.close(done));
}
if (!result.ok) process.exitCode = 1;
