// Browser proof for the Grove Atelier.
//
// Starts a real realm, opens FORESTS, verifies the animated heirloom portrait,
// drives the real species/season/age/silhouette controls, plants through the
// shared tree-vegetation register, and saves desktop plus smartphone references.
//
// Standard entry: npm run test:e2e (tests/browser/run-e2e.mjs)
// The Pages deploy workflow runs the same entry before publishing.
// The proof measures both 4x CPU open paths against OPEN_BOUNDS below:
// early (before the 60-card Atlas settles) and after-settle.
// Output: artifacts/grove-atelier/grove-atelier.json
//         artifacts/grove-atelier/desktop-stage.png
//         artifacts/grove-atelier/desktop-panel.png
//         artifacts/grove-atelier/mobile-panel.png

import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, extname, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { browserLaunchOptions, checkBrowser, printBrowserHelp } from "./browser-preflight.mjs";

const gameRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
process.chdir(gameRoot);
const outputDir = resolve(process.env.GROVE_ATELIER_OUT || "artifacts/grove-atelier");
const reportPath = resolve(outputDir, "grove-atelier.json");
const seed = 20261108;
// Four-times CPU throttling is the project's low-end browser reference. Current
// shipped measurements are 0.35-0.75 s for every open path with longest tasks
// under 0.4 s. The bounds keep real headroom but are tight enough that any
// multi-second open or task cannot pass.
const OPEN_BOUNDS = Object.freeze({ elapsedMs: 1200, longestTaskMs: 600 });

const mimeTypes = {
    ".html": "text/html; charset=utf-8",
    ".js": "text/javascript; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".json": "application/json",
    ".png": "image/png",
    ".svg": "image/svg+xml",
    ".woff2": "font/woff2",
};

function createStaticServer() {
    return createServer(async (request, response) => {
        try {
            const url = new URL(request.url || "/", "http://localhost");
            const relative = decodeURIComponent(url.pathname === "/" ? "/index.html" : url.pathname).slice(1);
            const file = resolve(gameRoot, relative);
            if (file !== gameRoot && !file.startsWith(gameRoot + sep)) {
                response.writeHead(403);
                response.end("Forbidden");
                return;
            }
            const body = await readFile(file);
            response.writeHead(200, {
                "content-type": mimeTypes[extname(file)] || "application/octet-stream",
                "cache-control": "no-store",
            });
            response.end(body);
        } catch {
            response.writeHead(404, { "content-type": "text/plain" });
            response.end("Not found");
        }
    });
}

async function canvasSignature(page, selector) {
    return page.locator(selector).evaluate(canvas => {
        const ctx = canvas.getContext("2d");
        const data = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
        let hash = 2166136261 >>> 0;
        const colors = new Set();
        for (let i = 0; i < data.length; i += 4 * 97) {
            hash ^= data[i] + data[i + 1] * 3 + data[i + 2] * 7 + data[i + 3] * 11;
            hash = Math.imul(hash, 16777619) >>> 0;
            colors.add(`${data[i]},${data[i + 1]},${data[i + 2]}`);
        }
        return { hash, colors: colors.size };
    });
}

const probe = await checkBrowser();
if (!probe.ok) {
    printBrowserHelp(probe.error);
    process.exit(1);
}

await mkdir(outputDir, { recursive: true });
const { chromium } = await import("playwright");
const server = createStaticServer();
await new Promise(resolveListen => server.listen(0, "127.0.0.1", resolveListen));
const baseUrl = "http://127.0.0.1:" + server.address().port;
const browser = await chromium.launch(browserLaunchOptions());
const evidence = { seed, ok: false, open: { bounds: OPEN_BOUNDS }, desktop: {}, mobile: {}, errors: [] };

async function reachAtelier(page, mobile = false, throttle = false) {
    await page.goto(baseUrl + "/", { waitUntil: "networkidle" });
    await page.locator("#world-seed-input").fill(String(seed));
    await page.locator("#player-name-input").fill("Grove Atelier");
    await page.locator("#start-new-game-btn").click();
    await page.locator("#start-screen").waitFor({ state: "hidden", timeout: 60000 });
    if (await page.locator("#realm-event-modal").isVisible()) await page.locator("#realm-event-dismiss").click();
    if ((await page.locator("#pause-text").innerText()).trim() !== "RESUME") await page.locator("#pause-btn").click();
    // Throttle before the forest tab opens so the early path is measured while
    // the Atlas is genuinely mounting cards, not on an empty command panel.
    const cdp = throttle ? await page.context().newCDPSession(page) : null;
    if (cdp) await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });
    await page.locator("#command-open-btn").click();
    if (mobile || !(await page.locator('[data-command-tab="forest"]').isVisible())) {
        await page.locator("#command-tab-select").selectOption("forest");
    } else {
        await page.locator('[data-command-tab="forest"]').click();
    }
    await page.locator("grove-atelier").waitFor({ state: "visible", timeout: 20000 });
    await page.locator("grove-atelier").scrollIntoViewIfNeeded();
    assert.equal(await page.locator("[data-grove-main]").count(), 0, "the atlas must not mount the portrait canvases before the player opens the Atelier");
    assert.match(await page.locator("[data-grove-open]").innerText(), /OPEN THE GROVE ATELIER/i);
    return cdp;
}

async function measureOpen(page, label, cdp = null, { settle = false } = {}) {
    if (!cdp) {
        cdp = await page.context().newCDPSession(page);
        await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });
    }
    if (!settle) {
        await page.waitForFunction(() => {
            const cards = document.querySelectorAll("#command-panel-content .forest-atlas__card").length;
            return cards >= 20 && window.__panelTiming?.complete === false;
        }, null, { timeout: 30000 });
    }
    await page.locator("grove-atelier").scrollIntoViewIfNeeded();
    await page.waitForTimeout(75);
    await page.evaluate(() => {
        window.__groveProbe = { start: 0, readyAt: 0, usableAt: 0, long: [], panelComplete: false, cardsAtClick: 0 };
        const isUsable = () => {
            const loading = document.querySelector("[data-grove-loading]");
            const main = document.querySelector("[data-grove-main]");
            const code = document.querySelector("[data-grove-code]")?.textContent || "";
            return Boolean(main && main.clientWidth > 2 && loading?.classList.contains("is-hidden")
                && /^[0-9A-Z]{7}-[A-Z]{5}$/.test(code));
        };
        const watchUsable = () => {
            if (!isUsable()) return;
            if (!window.__groveProbe.readyAt) window.__groveProbe.readyAt = performance.now();
            requestAnimationFrame(() => {
                if (!window.__groveProbe.usableAt) window.__groveProbe.usableAt = performance.now();
            });
        };
        new MutationObserver(watchUsable).observe(document.querySelector("grove-atelier") || document.body, {
            subtree: true, childList: true, attributes: true,
        });
        requestAnimationFrame(watchUsable);
        if (!PerformanceObserver.supportedEntryTypes?.includes("longtask")) {
            throw new Error("Chromium long-task timing is unavailable");
        }
        window.__groveProbeObserver = new PerformanceObserver(list => {
            for (const entry of list.getEntries()) {
                if (window.__groveProbe.start
                    && entry.startTime >= window.__groveProbe.start
                    && (!window.__groveProbe.usableAt || entry.startTime <= window.__groveProbe.usableAt)) {
                    window.__groveProbe.long.push(Math.round(entry.duration));
                }
            }
        });
        window.__groveProbeObserver.observe({ entryTypes: ["longtask"] });
        document.querySelector("[data-grove-open]").addEventListener("click", event => {
            const probe = window.__groveProbe;
            probe.panelComplete = window.__panelTiming?.complete === true;
            probe.cardsAtClick = document.querySelectorAll("#command-panel-content .forest-atlas__card").length;
            probe.start = event.timeStamp || performance.now();
        }, { capture: true, once: true });
    });
    const button = await page.locator("[data-grove-open]").boundingBox();
    assert.ok(button && button.width > 10 && button.height > 10, `${label}: the OPEN button must be hittable`);
    // Real pointer hit testing, focus and event dispatch. The clock starts in
    // the capture click listener at the event's own timestamp.
    await page.mouse.click(button.x + button.width / 2, button.y + button.height / 2);
    await page.waitForFunction(() => window.__groveProbe.start > 0, null, { timeout: 10000 });
    await page.waitForFunction(() => {
        const loading = document.querySelector("[data-grove-loading]");
        const main = document.querySelector("[data-grove-main]");
        const code = document.querySelector("[data-grove-code]")?.textContent || "";
        return Boolean(main && main.clientWidth > 2 && loading?.classList.contains("is-hidden")
            && /^[0-9A-Z]{7}-[A-Z]{5}$/.test(code));
    }, null, { timeout: 30000, polling: 50 });
    const metrics = await page.evaluate(() => {
        const probe = window.__groveProbe;
        window.__groveProbeObserver.disconnect();
        return {
            elapsedMs: Math.round((probe.usableAt || probe.readyAt || performance.now()) - probe.start),
            longestTaskMs: Math.max(0, ...probe.long),
            longTaskCount: probe.long.length,
            panelCompleteAtClick: probe.panelComplete,
            cardsAtClick: probe.cardsAtClick,
        };
    });
    await cdp.send("Emulation.setCPUThrottlingRate", { rate: 1 });
    metrics.label = label;
    metrics.bounds = OPEN_BOUNDS;
    console.log(`${label} 4x open:`, JSON.stringify(metrics));
    assert.ok(metrics.elapsedMs <= OPEN_BOUNDS.elapsedMs,
        `${label}: 4x open took ${metrics.elapsedMs} ms, over the ${OPEN_BOUNDS.elapsedMs} ms bound`);
    assert.ok(metrics.longestTaskMs <= OPEN_BOUNDS.longestTaskMs,
        `${label}: longest task was ${metrics.longestTaskMs} ms, over the ${OPEN_BOUNDS.longestTaskMs} ms bound`);
    return metrics;
}

async function measureAncientFrame(page) {
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });
    const render = await page.evaluate(() => {
        const el = document.querySelector("grove-atelier");
        const probe = { long: [], start: 0, renderMs: 0 };
        window.__groveAncientProbe = probe;
        const observer = new PerformanceObserver(list => {
            for (const entry of list.getEntries()) {
                if (probe.start && entry.startTime >= probe.start) probe.long.push(Math.round(entry.duration));
            }
        });
        observer.observe({ entryTypes: ["longtask"] });
        probe.start = performance.now();
        el._paintMain(true);
        probe.renderMs = Math.round(performance.now() - probe.start);
        window.__groveAncientObserver = observer;
        return probe.renderMs;
    });
    await page.waitForTimeout(260);
    const result = await page.evaluate(() => {
        const probe = window.__groveAncientProbe;
        window.__groveAncientObserver?.disconnect();
        return { renderMs: probe.renderMs, longestTaskMs: Math.max(0, ...probe.long) };
    });
    await cdp.send("Emulation.setCPUThrottlingRate", { rate: 1 });
    assert.ok(render > 0, "the ancient tree frame must have a measurable render cost");
    assert.ok(result.renderMs <= OPEN_BOUNDS.longestTaskMs,
        `the ancient tree frame took ${result.renderMs} ms, over the ${OPEN_BOUNDS.longestTaskMs} ms render bound`);
    assert.ok(result.longestTaskMs <= OPEN_BOUNDS.longestTaskMs,
        `the ancient tree produced a ${result.longestTaskMs} ms task, over the ${OPEN_BOUNDS.longestTaskMs} ms bound`);
    return result;
}

async function verifyTint(page) {
    const result = await page.evaluate(async () => {
        const { generateGroveTree } = await import("./js/presentation/grove/grove-generator.js");
        const { loadGroveArt, tintGroveArt } = await import("./js/presentation/grove/grove-art.js");
        const specimen = generateGroveTree({
            seed: 20261108, speciesId: "oak", season: "autumn",
            age: 120, form: "natural", wind: 0.4,
        });
        const art = await loadGroveArt(specimen);
        if (!art?.leaves || !art.tint) return { ok: false, reason: "autumn leaves did not expose a deferred tint" };
        if (!art.leafPatches?.length) return { ok: false, reason: "the authored canopy exposed no leaf patches" };
        if (!art.barkPattern) return { ok: false, reason: "the authored trunk exposed no bark texture" };
        const mean = image => {
            const canvas = document.createElement("canvas");
            canvas.width = 64;
            canvas.height = 64;
            const ctx = canvas.getContext("2d", { alpha: true });
            ctx.clearRect(0, 0, 64, 64);
            ctx.drawImage(image, 0, 0, 64, 64);
            const data = ctx.getImageData(0, 0, 64, 64).data;
            let red = 0, green = 0, blue = 0, pixels = 0;
            for (let index = 0; index < data.length; index += 4) {
                if (data[index + 3] < 24) continue;
                red += data[index];
                green += data[index + 1];
                blue += data[index + 2];
                pixels += 1;
            }
            if (!pixels) return [0, 0, 0];
            return [red / pixels, green / pixels, blue / pixels].map(value => Math.round(value));
        };
        const before = mean(art.leaves);
        const tinted = await tintGroveArt(art.tint);
        const after = mean(tinted);
        const delta = Math.max(...before.map((value, index) => Math.abs(value - after[index])));
        return { ok: Boolean(tinted) && delta >= 8, before, after, delta };
    });
    assert.ok(result.ok, `seasonal tint must visibly change the leaf colour: ${JSON.stringify(result)}`);
    return result;
}

async function verifySeedVariation(page) {
    const result = await page.evaluate(async () => {
        const { generateGroveTree } = await import("./js/presentation/grove/grove-generator.js");
        const { loadGroveArt } = await import("./js/presentation/grove/grove-art.js");
        const { drawGroveScene } = await import("./js/presentation/grove/grove-scene.js");
        const paint = async seed => {
            const specimen = generateGroveTree({
                seed, speciesId: "oak", season: "summer", age: 200,
                form: "natural", wind: 0.3,
            });
            const art = await loadGroveArt(specimen);
            const canvas = document.createElement("canvas");
            canvas.width = 360;
            canvas.height = 240;
            const ctx = canvas.getContext("2d", { alpha: true });
            drawGroveScene(ctx, canvas.width, canvas.height, specimen, art, {
                time: 0, frame: 0, compact: true,
            });
            const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
            let hash = 2166136261 >>> 0;
            for (let index = 0; index < pixels.length; index += 4 * 31) {
                hash ^= pixels[index] + pixels[index + 1] * 3 + pixels[index + 2] * 7 + pixels[index + 3] * 11;
                hash = Math.imul(hash, 16777619) >>> 0;
            }
            return { hash, branches: specimen.topology.segments.length, clusters: specimen.topology.clusters.length };
        };
        const first = await paint(20261108);
        const second = await paint(20261109);
        const firstAgain = await paint(20261108);
        return { first, second, firstAgain };
    });
    assert.notEqual(result.first.hash, result.second.hash, "two seeds of one species must paint visibly different crowns");
    assert.equal(result.first.hash, result.firstAgain.hash, "the same seed must paint the same crown again");
    assert.notDeepEqual(
        [result.first.branches, result.first.clusters],
        [result.second.branches, result.second.clusters],
    );
    return result;
}

async function verifyLeafMask(page) {
    const result = await page.evaluate(async () => {
        const { generateGroveTree } = await import("./js/presentation/grove/grove-generator.js");
        const { loadGroveArt } = await import("./js/presentation/grove/grove-art.js");
        const specimen = generateGroveTree({
            seed: 20261108, speciesId: "oak", season: "summer",
            age: 200, form: "natural", wind: 0.35,
        });
        const art = await loadGroveArt(specimen);
        if (!art?.leafMask || !art.leafPatches?.length) return { ok: false, reason: "no masked hero strip" };
        const ctx = art.leafMask.getContext("2d");
        const patch = art.leafPatches[0];
        const alpha = (x, y) => ctx.getImageData(x, y, 1, 1).data[3];
        const x0 = patch.sx;
        const y0 = patch.sy;
        const x1 = x0 + patch.sw - 1;
        const y1 = y0 + patch.sh - 1;
        const edge = Math.max(
            alpha(x0, y0 + Math.floor(patch.sh / 2)),
            alpha(x1, y0 + Math.floor(patch.sh / 2)),
            alpha(x0 + Math.floor(patch.sw / 2), y0),
            alpha(x0 + Math.floor(patch.sw / 2), y1),
        );
        let center = 0;
        for (let y = y0 + Math.floor(patch.sh * 0.3); y < y0 + Math.ceil(patch.sh * 0.7); y += 2) {
            for (let x = x0 + Math.floor(patch.sw * 0.3); x < x0 + Math.ceil(patch.sw * 0.7); x += 2) {
                center = Math.max(center, alpha(x, y));
            }
        }
        return { ok: true, edge, center, patches: art.leafPatches.length, maskWidth: art.leafMask.width };
    });
    assert.ok(result.ok, JSON.stringify(result));
    assert.ok(result.center > 0, "the masked strip must keep authored leaf pixels in the patch center");
    assert.ok(result.edge <= 2, `the masked strip must be transparent at every patch edge, got ${result.edge}`);
    return result;
}

async function verifyWinterConifer(page) {
    const result = await page.evaluate(async () => {
        const { generateGroveTree } = await import("./js/presentation/grove/grove-generator.js");
        const { loadGroveArt } = await import("./js/presentation/grove/grove-art.js");
        const specimen = generateGroveTree({
            seed: 20261108, speciesId: "pine", season: "winter",
            age: 120, form: "natural", silhouetteId: "heirloom-oak",
        });
        const art = await loadGroveArt(specimen);
        return {
            habit: specimen.topology?.habit || "",
            sourceId: specimen.source?.id || "",
            artKind: specimen.source?.artKind || "",
            leaves: Boolean(art?.leaves || art?.tree),
            patches: art?.leafPatches?.length || 0,
            masked: Boolean(art?.leafMask),
        };
    });
    assert.equal(result.habit, "conifer");
    assert.notEqual(result.artKind, "heirloom",
        `an heirloom-silhouette conifer must use an authored conifer foliage sheet: ${JSON.stringify(result)}`);
    assert.ok(["pine", "spruce"].includes(result.sourceId),
        `a conifer must resolve to a conifer source: ${JSON.stringify(result)}`);
    assert.ok(result.leaves && result.patches >= 1 && result.masked,
        `a conifer must keep authored needles in winter: ${JSON.stringify(result)}`);
    return result;
}

async function waitForGroveAssets(page) {
    await page.waitForFunction(() => {
        const viewport = document.querySelector("[data-grove-viewport]");
        return Boolean(viewport
            && viewport.dataset.groveGrafts === viewport.dataset.groveGraftsExpected
            && viewport.dataset.groveCompanions === viewport.dataset.groveCompanionsExpected);
    }, null, { timeout: 20000 });
}

async function openAtelier(page, { mobile = false, label = "desktop early open", settle = false } = {}) {
    const cdp = await reachAtelier(page, mobile, !settle);
    if (settle) {
        await page.waitForFunction(() => window.__panelTiming?.complete === true, null, { timeout: 90000 });
        // Let the last progressive reveal frames finish; this is the settled
        // path, not a measurement taken in the middle of atlas cleanup.
        await page.waitForTimeout(400);
    }
    const metrics = await measureOpen(page, label, cdp, { settle });
    assert.equal(metrics.panelCompleteAtClick, settle,
        settle ? "the after-settle path must wait for the atlas" : "the early path must click while the atlas is still mounting cards");
    assert.ok(metrics.cardsAtClick > 0, `${label}: the click must exercise a mounted Forest Atlas`);
    await page.waitForFunction(() => {
        const art = document.querySelector("grove-atelier")?._art;
        return Boolean(art && art.leaves && !art.tint);
    }, null, { timeout: 8000 });
    await page.waitForFunction(() => document.querySelectorAll("[data-grove-study-canvas]").length === 3, null, { timeout: 15000 });
    // The widened grove is deliberately deferred behind the first usable
    // paint. Wait for the real graft and companion images, not just the count
    // metadata, before the proof takes its visual reference.
    await waitForGroveAssets(page);
    const composition = await page.evaluate(() => {
        const viewport = document.querySelector("[data-grove-viewport]");
        return {
            grafts: Number(viewport?.dataset.groveGrafts) || 0,
            expectedGrafts: Number(viewport?.dataset.groveGraftsExpected) || 0,
            companions: Number(viewport?.dataset.groveCompanions) || 0,
            expectedCompanions: Number(viewport?.dataset.groveCompanionsExpected) || 0,
            branches: Number(viewport?.dataset.groveBranches) || 0,
            clusters: Number(viewport?.dataset.groveClusters) || 0,
            topologyHash: Number(viewport?.dataset.groveTopologyHash) || 0,
        };
    });
    assert.ok(composition.expectedGrafts >= 1, `${label}: the mature hero must create at least one graft`);
    assert.equal(composition.grafts, composition.expectedGrafts, `${label}: every graft sheet must decode`);
    assert.ok(composition.expectedCompanions >= 1, `${label}: the companion count must be positive`);
    assert.equal(composition.companions, composition.expectedCompanions, `${label}: every companion slot must decode`);
    assert.ok(composition.branches >= 24, `${label}: the hero must expose a grown branch topology`);
    assert.ok(composition.clusters >= 12, `${label}: the hero must expose leaf clusters on that topology`);
    assert.notEqual(composition.topologyHash, 0, `${label}: the grown topology must have a stable hash`);
    await page.waitForTimeout(250);
    // Keep the exposed topology in the proof report as well as the assertion.
    // The test proves it; the JSON artifact lets a release reviewer read it.
    metrics.composition = composition;
    return metrics;
}

try {
    const context = await browser.newContext({ viewport: { width: 1600, height: 1200 }, reducedMotion: "no-preference" });
    const page = await context.newPage();
    const pageErrors = [];
    const consoleErrors = [];
    page.on("pageerror", error => pageErrors.push(error.message));
    page.on("console", message => { if (message.type() === "error") consoleErrors.push(message.text()); });
    const desktopOpen = await openAtelier(page, { label: "desktop early open" });
    evidence.open.desktopEarly = desktopOpen;

    const desktop = await page.evaluate(() => {
        const el = document.querySelector("grove-atelier");
        const canvas = el.querySelector("[data-grove-main]");
        const study = el.querySelector('[data-grove-study-canvas="0"]');
        return {
            code: el.querySelector("[data-grove-code]")?.textContent || "",
            name: el.querySelector("[data-grove-name]")?.textContent || "",
            facts: [...el.querySelectorAll(".grove-facts dd")].map(node => node.textContent),
            studies: [...el.querySelectorAll(".grove-study-body strong")].map(node => node.textContent),
            silhouette: el.querySelector("[data-grove-silhouette]")?.textContent || "",
            topology: {
                branches: Number(el.querySelector("[data-grove-viewport]")?.dataset.groveBranches) || 0,
                clusters: Number(el.querySelector("[data-grove-viewport]")?.dataset.groveClusters) || 0,
                hash: Number(el.querySelector("[data-grove-viewport]")?.dataset.groveTopologyHash) || 0,
            },
            canvas: canvas ? { width: canvas.width, height: canvas.height, cssWidth: canvas.clientWidth, cssHeight: canvas.clientHeight } : null,
            study: study ? { width: study.width, height: study.height } : null,
            scrollWidth: el.scrollWidth,
            clientWidth: el.clientWidth,
            documentScrollWidth: document.documentElement.scrollWidth,
            viewportWidth: innerWidth,
        };
    });
    assert.match(desktop.code, /^[0-9A-Z]{7}-[A-Z]{5}$/, "a grove code must be visible");
    assert.ok(desktop.name.length > 3, "the specimen must have a generated name");
    assert.equal(desktop.facts.length, 6, "six specimen facts must be present");
    assert.equal(desktop.facts[0], "Mature");
    assert.equal(desktop.studies.length, 3, "three realm studies must be present");
    assert.ok(desktop.studies.every(name => name && name !== "—"), "every study must have a name");
    assert.ok(desktop.canvas && desktop.canvas.width > 600 && desktop.canvas.height > 300);
    assert.ok(Math.abs(desktop.canvas.cssHeight / desktop.canvas.cssWidth - 0.5625) < 0.03, "the stage must keep its 16:9 shape");
    assert.ok(desktop.topology.branches >= 24, "the initial hero must expose grown branches");
    assert.ok(desktop.topology.clusters >= 12, "the initial hero must expose leaf sites");
    assert.notEqual(desktop.topology.hash, 0, "the initial hero must carry its stable topology hash");
    assert.ok(desktop.study && desktop.study.width > 250 && desktop.study.height > 100);
    assert.ok(desktop.scrollWidth <= desktop.clientWidth + 1, "the atelier must not overflow horizontally");
    assert.ok(desktop.documentScrollWidth <= desktop.viewportWidth + 1, "the page must not scroll horizontally");
    assert.equal(await page.evaluate(() => document.activeElement?.id), "grove-atelier-title", "opening the Atelier must move focus to its heading");

    const firstFrame = await canvasSignature(page, "[data-grove-main]");
    assert.ok(firstFrame.colors > 12, "the stage must render a real scene, not a blank canvas");
    await page.waitForTimeout(420);
    const secondFrame = await canvasSignature(page, "[data-grove-main]");
    assert.notEqual(firstFrame.hash, secondFrame.hash, "the grove must animate while visible");

    await page.locator(".grove-stage").screenshot({ path: resolve(outputDir, "desktop-stage.png") });
    await page.screenshot({ path: resolve(outputDir, "desktop-panel.png"), fullPage: false });

    const originalCode = await page.locator("[data-grove-code]").innerText();
    await page.locator("[data-grove-species]").selectOption("birch");
    await page.waitForTimeout(250);
    assert.ok((await page.locator("[data-grove-latin]").innerText()).startsWith("Birch"), "species selection must update the specimen");
    const speciesCode = await page.locator("[data-grove-code]").innerText();
    assert.notEqual(speciesCode, originalCode, "changing the species must change the grove code");
    await page.locator('[data-grove-season="autumn"]').click();
    await page.waitForTimeout(250);
    assert.equal((await page.locator("[data-grove-season-caption]").innerText()).trim(), "AUTUMN");
    await page.locator("[data-grove-age-range]").fill("420");
    await page.locator("[data-grove-age-range]").dispatchEvent("input");
    await page.waitForTimeout(250);
    assert.equal(await page.locator("[data-grove-age]").innerText(), "420 years");
    assert.equal(await page.locator("[data-grove-stage]").innerText(), "Ancient");
    await page.locator("[data-grove-silhouette-select]").selectOption("heirloom-oak");
    await page.waitForTimeout(600);
    assert.equal(await page.locator("[data-grove-silhouette]").innerText(), "Grand Oak");
    assert.equal(await page.locator("[data-grove-code]").innerText(), speciesCode, "a silhouette does not change the lineage code");
    await waitForGroveAssets(page);
    await page.waitForTimeout(1200);
    await page.locator(".grove-stage").screenshot({ path: resolve(outputDir, "desktop-autumn.png") });
    await page.locator('[data-grove-season="winter"]').click();
    await page.waitForTimeout(1600);
    assert.equal((await page.locator("[data-grove-season-caption]").innerText()).trim(), "WINTER");
    await waitForGroveAssets(page);
    await page.locator(".grove-stage").screenshot({ path: resolve(outputDir, "desktop-winter.png") });
    await page.locator('[data-grove-season="summer"]').click();
    await page.waitForTimeout(700);
    await waitForGroveAssets(page);
    await page.waitForTimeout(900);
    await page.locator(".grove-stage").screenshot({ path: resolve(outputDir, "desktop-summer.png") });
    const summerTopology = await page.evaluate(() => {
        const viewport = document.querySelector("[data-grove-viewport]");
        return {
            season: document.querySelector("[data-grove-season-caption]")?.textContent?.trim() || "",
            branches: Number(viewport?.dataset.groveBranches) || 0,
            clusters: Number(viewport?.dataset.groveClusters) || 0,
            hash: Number(viewport?.dataset.groveTopologyHash) || 0,
        };
    });
    assert.ok(summerTopology.branches >= 140, "the ancient summer crown must reach the full segment budget");
    assert.ok(summerTopology.clusters >= 160, "the ancient summer crown must reach the full cluster budget");
    const ancientRender = await measureAncientFrame(page);
    await page.locator('[data-grove-season="spring"]').click();
    await page.waitForTimeout(500);
    await waitForGroveAssets(page);
    await page.waitForFunction(() => !document.querySelector("grove-atelier")?._art?.tint, null, { timeout: 12000 });
    await page.waitForTimeout(900);
    await page.locator(".grove-stage").screenshot({ path: resolve(outputDir, "desktop-spring.png") });
    const screenshotTopology = await page.evaluate(() => {
        const viewport = document.querySelector("[data-grove-viewport]");
        return {
            season: document.querySelector("[data-grove-season-caption]")?.textContent?.trim() || "",
            branches: Number(viewport?.dataset.groveBranches) || 0,
            clusters: Number(viewport?.dataset.groveClusters) || 0,
            hash: Number(viewport?.dataset.groveTopologyHash) || 0,
        };
    });
    assert.ok(screenshotTopology.branches > desktop.topology.branches,
        "the ancient screenshot hero must expose more branches than the mature opening");
    assert.ok(screenshotTopology.clusters > desktop.topology.clusters,
        "the ancient screenshot hero must expose more leaf sites than the mature opening");
    assert.notEqual(screenshotTopology.hash, 0);
    const beforePlant = await page.evaluate(async () => {
        const { state } = await import("./js/core/state.js");
        return {
            planted: Number(state.treeVegetation?.planted) || 0,
            gold: Number(state.resources?.gold) || 0,
            food: Number(state.resources?.food) || 0,
            history: Number(state.treeVegetation?.history?.length) || 0,
        };
    });
    await page.locator("[data-grove-plant]").click();
    await page.waitForTimeout(500);
    const plantStatus = await page.locator("[data-grove-status]").innerText();
    assert.match(plantStatus, /saplings planted at \d+, \d+/, "the cuttings action must report a real planting site");
    const afterPlant = await page.evaluate(async () => {
        const { state } = await import("./js/core/state.js");
        return {
            planted: Number(state.treeVegetation?.planted) || 0,
            gold: Number(state.resources?.gold) || 0,
            food: Number(state.resources?.food) || 0,
            history: Number(state.treeVegetation?.history?.length) || 0,
            last: state.treeVegetation?.history?.at(-1) || null,
        };
    });
    assert.ok(afterPlant.planted > beforePlant.planted, "planting must add real saplings to the shared register");
    assert.ok(afterPlant.gold < beforePlant.gold && afterPlant.food < beforePlant.food, "planting must spend the shared tree-planting cost");
    assert.ok(afterPlant.history > beforePlant.history);
    assert.equal(afterPlant.last?.action, "plant");
    assert.ok(afterPlant.last?.x >= 0 && afterPlant.last?.y >= 0);

    if (afterPlant.last?.label && afterPlant.last.label !== "Birch") {
        assert.match(plantStatus, /The wood chose native/, "a native substitution must be reported to the player");
    }
    const ledgerRows = await page.locator("[data-grove-specimen]").evaluateAll(rows => rows.map(row => row.innerText));
    assert.ok(ledgerRows.length >= 1, "planting must leave a named row in the living grove ledger");
    assert.equal(await page.locator("[data-grove-ledger-unit]").innerText(), "CUTTING", "one cutting uses the singular ledger label");
    assert.ok(ledgerRows.some(row => /years/.test(row) && /Maple|Oak|Birch|Rowan|Linden|Elm|Willow/.test(row)),
        "the grove ledger must show a real species and age");
    // The visible ledger follows the realm's year without a panel rebuild. This
    // is a state-derived age, not a string captured at planting time.
    const ledgerAgeBefore = await page.locator("[data-grove-specimen] small").first().innerText();
    await page.evaluate(async () => {
        const { state } = await import("./js/core/state.js");
        state.year = Math.max(1, Math.floor(Number(state.year) || 1)) + 1;
    });
    await page.waitForFunction(before => document.querySelector("[data-grove-specimen] small")?.textContent !== before, ledgerAgeBefore, { timeout: 8000 });
    const ledgerAgeAfter = await page.locator("[data-grove-specimen] small").first().innerText();
    assert.match(ledgerAgeAfter, /7 years/, "a visible ledger must age when the realm year advances");
    evidence.ledgerAge = { before: ledgerAgeBefore, after: ledgerAgeAfter };
    const plantedName = ledgerRows[0].match(/\n([^\n]+)\n/)?.[1];
    await page.locator('[data-grove-specimen="0"]').click();
    await page.waitForTimeout(600);
    assert.equal(await page.locator("[data-grove-name]").innerText(), plantedName, "STUDY must restore the named cutting");
    assert.match(await page.locator("[data-grove-age]").innerText(), /^[6-9] years$/, "STUDY must restore the cutting at its realm age");
    await page.locator("[data-grove-seed]").fill(originalCode);
    await page.locator("[data-grove-seed]").press("Enter");
    await page.waitForTimeout(500);
    assert.equal(await page.locator("[data-grove-code]").innerText(), originalCode, "pasting a full code must restore its seed");
    assert.ok((await page.locator("[data-grove-latin]").innerText()).startsWith("Oak"), "pasting a full code must restore its species suffix");

    // Switching management tabs destroys the panel. A fresh element must restore
    // the specimen and reopen the portrait without a second teaser click.
    const rememberedCode = await page.locator("[data-grove-code]").innerText();
    await page.evaluate(() => {
        const old = document.querySelector("grove-atelier");
        const parent = old?.parentNode;
        old?.remove();
        parent?.appendChild(document.createElement("grove-atelier"));
    });
    try {
        // A rebuilt element only paints once it is connected and on screen, and a
        // cold CI runner can take much longer than a warm desktop to get there.
        await page.locator("grove-atelier").waitFor({ state: "visible", timeout: 20000 });
        await page.locator("grove-atelier").scrollIntoViewIfNeeded().catch(() => {});
        await page.waitForFunction(code => document.querySelector("[data-grove-code]")?.textContent === code, rememberedCode, { timeout: 45000 });
    } catch (error) {
        const current = await page.locator("grove-atelier").innerText().catch(() => "<missing>");
        const shape = await page.evaluate(() => {
            const el = document.querySelector("grove-atelier");
            return { connected: !!el?.isConnected, children: el?.childElementCount ?? -1, code: el?.querySelector("[data-grove-code]")?.textContent ?? null };
        }).catch(() => null);
        console.error("GROVE REBUILD MISMATCH", JSON.stringify({ rememberedCode, shape, current: current.slice(0, 500) }));
        throw error;
    }
    assert.ok((await page.locator("[data-grove-specimen]").count()) >= 1, "the grove ledger must survive a panel rebuild");
    assert.equal(await page.locator("[data-grove-seed]").inputValue(), String(await page.evaluate(async () => {
        const { groveCodeSeed } = await import("./js/presentation/grove/grove-generator.js");
        return groveCodeSeed(document.querySelector("[data-grove-code]").textContent);
    })), "a fresh Atelier must restore the remembered seed");
    await page.waitForFunction(() => document.querySelectorAll("[data-grove-study-canvas]").length === 3, null, { timeout: 15000 });

    const studyCode = await page.locator("[data-grove-code]").innerText();
    await page.locator('[data-grove-study="1"]').click();
    await page.waitForTimeout(300);
    assert.notEqual(await page.locator("[data-grove-code]").innerText(), studyCode, "choosing a study must adopt that specimen");
    await page.waitForTimeout(300);
    await page.screenshot({ path: resolve(outputDir, "desktop-study.png"), fullPage: false });

    // The named cutting is part of the player's woodland, not only the Atelier.
    // Explore reads the same tree-vegetation model and must name the tree too.
    await page.locator('[data-command-tab="explore"]').click();
    await page.locator("[data-tree-vegetation-section]").waitFor({ timeout: 45000 });
    // Explore mounts its long ledger in bounded parts. Scroll to the tree
    // section after it exists so the player's view and the proof agree.
    await page.locator("#command-panel-content").evaluate(node => { node.scrollTop = node.scrollHeight; });
    await page.waitForFunction(() => document.querySelector("[data-tree-named-grove]")?.textContent?.includes("The Hollow Canopy"), null, { timeout: 45000 });
    const exploreGrove = await page.locator("[data-tree-named-grove]").textContent();
    assert.match(exploreGrove, /The Hollow Canopy/);
    assert.match(exploreGrove, /7 J\./);
    evidence.exploreGrove = exploreGrove;
    evidence.exploreVisible = await page.locator("[data-tree-named-grove]").isVisible();
    await page.screenshot({ path: resolve(outputDir, "desktop-explore.png"), fullPage: false });
    // A named row is actionable: selecting it moves the shared survey to the
    // exact parcel, so Explore is a bridge back into the woodland register.
    // The parcel is state-derived, not a fixture: read the row's own chosen
    // coordinates and require both registers to land on exactly that tile.
    const groveTarget = await page.locator("[data-explore-grove]").first().evaluate(row => ({
        x: String(row.dataset.exploreGroveX), y: String(row.dataset.exploreGroveY),
    }));
    assert.match(groveTarget.x, /^\d+$/);
    assert.match(groveTarget.y, /^\d+$/);
    // The row must point at the parcel the player actually planted, not at
    // whatever tile the UI happens to print. This catches a stale ledger row.
    assert.equal(groveTarget.x, String(afterPlant.last?.x),
        "the named grove row must name the planted parcel's x");
    assert.equal(groveTarget.y, String(afterPlant.last?.y),
        "the named grove row must name the planted parcel's y");
    await page.locator("[data-explore-grove]").first().click();
    await page.waitForFunction(({ x, y }) => document.querySelector(`[data-tree-vegetation-section] [data-tree-vegetation-tile="${x}:${y}"]`), groveTarget, { timeout: 10000 });
    evidence.exploreFocus = await page.locator("[data-tree-vegetation-section] [data-tree-vegetation-tile]").first().getAttribute("data-tree-vegetation-tile");
    assert.equal(evidence.exploreFocus, groveTarget.x + ":" + groveTarget.y);
    // The deliberate parcel focus must survive the staged geology scan; both
    // the tree register and the ecotone card must agree on the same tile.
    await page.waitForFunction(({ x, y }) => document.querySelector(`[data-transition-x="${x}"][data-transition-y="${y}"]`), groveTarget, { timeout: 10000 });
    evidence.exploreTransitionFocus = await page.locator("[data-transition-x]").first().evaluate(node => ({ x: node.dataset.transitionX, y: node.dataset.transitionY }));
    assert.deepEqual(evidence.exploreTransitionFocus, groveTarget);
    // And the same row can reopen that exact specimen in the Atelier, closing
    // the Explore -> study loop instead of leaving the name display-only.
    const exploreStudyCode = await page.locator("[data-explore-grove-study]").first().getAttribute("data-grove-code");
    await page.locator("[data-explore-grove-study]").first().click();
    await page.waitForFunction(code => document.querySelector("grove-atelier [data-grove-code]")?.textContent === code, exploreStudyCode, { timeout: 45000 });
    evidence.exploreStudy = await page.locator("[data-grove-name]").innerText();
    assert.match(evidence.exploreStudy, /The Hollow Canopy/);

    assert.deepEqual(pageErrors, [], "desktop page errors");
    assert.deepEqual(consoleErrors, [], "desktop console errors");
    evidence.tint = await verifyTint(page);
    evidence.leafMask = await verifyLeafMask(page);
    evidence.winterConifer = await verifyWinterConifer(page);
    evidence.seedVariation = await verifySeedVariation(page);
    evidence.desktop = {
        ...desktop,
        screenshotTopology,
        summerTopology,
        ancientRender,
        firstFrame,
        secondFrame,
        plantStatus,
        beforePlant,
        afterPlant,
        pageErrors,
        consoleErrors,
    };
    await context.close();

    // The second half of the 4x contract: let the sixty-card atlas finish,
    // then open the portrait from a settled panel on a fresh realm.
    const settledContext = await browser.newContext({ viewport: { width: 1600, height: 1200 }, reducedMotion: "no-preference" });
    const settledPage = await settledContext.newPage();
    evidence.open.desktopAfterSettle = await openAtelier(settledPage, { label: "desktop after-settle open", settle: true });
    await settledContext.close();

    const mobileContext = await browser.newContext({ viewport: { width: 390, height: 844 }, reducedMotion: "no-preference" });
    const mobilePage = await mobileContext.newPage();
    const mobileErrors = [];
    mobilePage.on("pageerror", error => mobileErrors.push(error.message));
    mobilePage.on("console", message => { if (message.type() === "error") mobileErrors.push(message.text()); });
    evidence.open.mobileEarly = await openAtelier(mobilePage, { mobile: true, label: "mobile 390 early open" });
    const mobile = await mobilePage.evaluate(() => {
        const el = document.querySelector("grove-atelier");
        const canvas = el.querySelector("[data-grove-main]");
        const controls = el.querySelector(".grove-control-deck");
        return {
            canvas: canvas ? { width: canvas.width, height: canvas.height, cssWidth: canvas.clientWidth, cssHeight: canvas.clientHeight } : null,
            scrollWidth: el.scrollWidth,
            clientWidth: el.clientWidth,
            documentScrollWidth: document.documentElement.scrollWidth,
            viewportWidth: innerWidth,
            controlsWidth: controls?.clientWidth,
            controlsScrollWidth: controls?.scrollWidth,
            studies: getComputedStyle(el.querySelector(".grove-gallery")).gridTemplateColumns,
        };
    });
    assert.ok(mobile.canvas && mobile.canvas.width > 280 && mobile.canvas.height > 150);
    assert.ok(Math.abs(mobile.canvas.cssHeight / mobile.canvas.cssWidth - 0.5625) < 0.04, "mobile stage must stay 16:9");
    assert.ok(mobile.scrollWidth <= mobile.clientWidth + 1, "mobile atelier must not overflow");
    assert.ok(mobile.documentScrollWidth <= mobile.viewportWidth + 1, "mobile page must not scroll horizontally");
    assert.ok(mobile.controlsScrollWidth <= mobile.controlsWidth + 1, "mobile controls must wrap, not scroll sideways");
    assert.equal(mobile.studies.split(" ").length, 1, "mobile studies must be one column");
    await mobilePage.locator(".grove-stage").screenshot({ path: resolve(outputDir, "mobile-stage.png") });
    await mobilePage.screenshot({ path: resolve(outputDir, "mobile-panel.png"), fullPage: false });
    assert.deepEqual(mobileErrors, [], "mobile page or console errors");
    evidence.mobile = { ...mobile, errors: mobileErrors };
    await mobileContext.close();

    const mobileSettledContext = await browser.newContext({ viewport: { width: 390, height: 844 }, reducedMotion: "no-preference" });
    const mobileSettledPage = await mobileSettledContext.newPage();
    evidence.open.mobileAfterSettle = await openAtelier(mobileSettledPage, {
        mobile: true,
        label: "mobile 390 after-settle open",
        settle: true,
    });
    await mobileSettledContext.close();

    evidence.ok = true;
    await writeFile(reportPath, JSON.stringify(evidence, null, 2));
    console.log("Grove Atelier passed:", JSON.stringify({
        code: evidence.desktop.code,
        silhouette: evidence.desktop.silhouette,
        plantStatus: evidence.desktop.plantStatus,
        open: evidence.open,
        desktop: evidence.desktop.canvas,
        mobile: evidence.mobile.canvas,
    }, null, 2));
} catch (error) {
    evidence.errors.push(String(error?.stack || error));
    await writeFile(reportPath, JSON.stringify(evidence, null, 2));
    throw error;
} finally {
    await browser.close();
    server.closeAllConnections?.();
    await new Promise(resolveClose => server.close(resolveClose));
}
