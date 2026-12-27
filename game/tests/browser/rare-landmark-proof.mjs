// Player-facing rare-landmark proof. Start a new realm, reveal a seeded rare
// region, and capture the named on-map landmark at 100% and zoomed out, plus an
// ordinary region for contrast. The manifest records the exact region and the
// label the renderer produced.
//
// Every step is bounded and named. The proof prints its stage and frontier-bake
// progress while it waits, and it gives up on its own clock before the run-e2e
// watchdog (12 minutes) can kill it silently, so a slow or stuck host always
// leaves a readable failure in the log.
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { extname, resolve, sep } from "node:path";
import { chromium } from "playwright";
import { browserLaunchOptions, checkBrowser, printBrowserHelp } from "./browser-preflight.mjs";

const ROOT = resolve(process.cwd());
const OUT = resolve(ROOT, "..", "artifacts", "rare-landmark-final");
const SEED = Number(process.env.RARE_SEED || 351);
const VIEWPORT = { width: 600, height: 900 };

// Internal wall-clock budget for the whole proof. The run-e2e child watchdog
// stops a proof after 12 minutes; a healthy CI run finishes this proof in
// ~15-40 s, so 7 minutes leaves several minutes of margin for the failure
// report and teardown even on a heavily contended runner.
const SCRIPT_STARTED_AT = Date.now();
const BUDGET_MS = Math.max(60000, Number(process.env.RARE_LANDMARK_BUDGET_MS) || 420000);
// One page.evaluate must never block the proof silently: the renderer main
// thread can be busy for seconds on a loaded runner, but a call that does not
// return in this window is reported as a stalled page instead of hanging.
const EVAL_TIMEOUT_MS = Math.max(10000, Number(process.env.RARE_LANDMARK_EVAL_TIMEOUT_MS) || 45000);
const elapsed = () => Math.round((Date.now() - SCRIPT_STARTED_AT) / 100) / 10;
const say = (...args) => console.log(`[rare ${elapsed().toFixed(1)}s]`, ...args);
const remainingBudget = () => BUDGET_MS - (Date.now() - SCRIPT_STARTED_AT);
let stage = "startup";
let lastFrontier = null;
let browser = null;
let server = null;

function setStage(name) {
    stage = name;
    say("stage: " + name);
}

// Last-resort guard: if any await outside the bounded helpers still stalls,
// print where the proof was and exit non-zero well before the watchdog.
const watchdog = setTimeout(() => {
    console.error(`rare-landmark proof exceeded its internal ${Math.round(BUDGET_MS / 1000)}s budget in stage "${stage}" (elapsed ${elapsed()}s).`);
    console.error("last frontier stats: " + JSON.stringify(lastFrontier));
    if (browser) browser.close().catch(() => {});
    setTimeout(() => process.exit(1), 3000);
}, Math.max(1000, remainingBudget()));

const mime = {
    ".html": "text/html; charset=utf-8",
    ".js": "text/javascript; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".json": "application/json",
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".webp": "image/webp",
    ".svg": "image/svg+xml",
    ".woff2": "font/woff2",
    ".mp3": "audio/mpeg",
    ".wav": "audio/wav"
};

function serveGame() {
    return createServer(async (request, response) => {
        try {
            const pathname = decodeURIComponent(new URL(request.url || "/", "http://127.0.0.1").pathname);
            const relative = pathname === "/" ? "index.html" : pathname.slice(1);
            const file = resolve(ROOT, relative);
            if (file !== ROOT && !file.startsWith(ROOT + sep)) {
                response.writeHead(403).end("Forbidden");
                return;
            }
            const data = await readFile(file);
            response.writeHead(200, {
                "content-type": mime[extname(file)] || "application/octet-stream",
                "cache-control": "no-store"
            });
            response.end(data);
        } catch {
            response.writeHead(404, { "content-type": "text/plain" }).end("Not found");
        }
    });
}

function withTimeout(promise, label, timeoutMs = EVAL_TIMEOUT_MS) {
    let timer = null;
    // A late rejection after the timeout must not crash the process as an
    // unhandled rejection; the timeout error already names the failure.
    promise.catch(() => {});
    const timeout = new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error(`${label}: no result within ${timeoutMs} ms (stage "${stage}")`)), timeoutMs);
    });
    return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

setStage("browser preflight");
const probe = await withTimeout(checkBrowser(), "browser preflight", 60000);
if (!probe.ok) {
    printBrowserHelp(probe.error);
    process.exit(1);
}

setStage("load realm");
server = serveGame();
await new Promise(resolveListen => server.listen(0, "127.0.0.1", resolveListen));
const baseUrl = "http://127.0.0.1:" + server.address().port;
let commit = process.env.SESSION_COMMIT || "";
if (!commit) {
    try {
        const version = await fetch(new URL("/version.json", baseUrl)).then(response => response.json());
        commit = String(version.commit || "");
    } catch { /* local source server has no version.json */ }
}
commit = commit || "local-worktree";

browser = await chromium.launch({ ...browserLaunchOptions(), timeout: 60000 });
const page = await browser.newPage({
    viewport: VIEWPORT,
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
    reducedMotion: "reduce"
});
const pageErrors = [];
const consoleErrors = [];
page.on("pageerror", error => pageErrors.push(error.message));
page.on("console", message => {
    if (message.type() === "error") consoleErrors.push(message.text());
});

// Every page.evaluate goes through here: named in errors and bounded in time.
function evaluateBounded(label, fn, arg, timeoutMs = EVAL_TIMEOUT_MS) {
    const limit = Math.min(timeoutMs, Math.max(5000, remainingBudget()));
    return withTimeout(page.evaluate(fn, arg), `page.evaluate "${label}"`, limit);
}

async function hideTransientLayers(stageName) {
    await evaluateBounded(stageName + " hide transient layers", async () => {
        const { state } = await import("./js/core/state.js");
        state.isPaused = true;
        state.timeOfDay = 12;
        state.weather = "clear";
        // Hiding the dialog must also release the renderer's occlusion gate,
        // or the paused loop stops drawing and no bake gets another slice.
        document.body.classList.remove("ui-modal-open");
        for (const id of ["realm-event-modal", "big-message", "event-notification"]) {
            const element = document.getElementById(id);
            if (!element) continue;
            element.classList.add("hidden");
            element.style.setProperty("display", "none", "important");
        }
        const toast = document.getElementById("action-toast");
        if (toast) toast.style.display = "none";
    });
    await page.waitForTimeout(250);
}

async function waitForFrontier(stageName) {
    // Keep the realm paused while the visible frontier bakes settle: a live
    // calendar can roll the forty-day season bucket and queue every chunk
    // again before a slow host finishes the set. The paused draw loop still
    // advances the bake queue at normal cadence while chunks are pending.
    const paused = await evaluateBounded(stageName + " pause check", async () => {
        const { state } = await import("./js/core/state.js");
        return state.isPaused === true;
    });
    if (!paused) {
        await page.locator("#pause-btn").click({ timeout: 30000 });
        await page.waitForTimeout(200);
    }
    // A shared CI runner can spend several seconds per frontier bake. The
    // assertion still requires every visible chunk to settle; the CI workflow
    // gives it a longer window. A fixed window is the wrong shape here: on a
    // contended runner one chunk can take nine seconds to bake, and a run with
    // thirty bakes behind it will never settle inside any single number we
    // pick. Wait while the queue keeps making progress and fail only when it
    // stops, so a slow host still proves the same thing and a stuck one still
    // fails. Both caps are clamped to the proof's own budget so the failure is
    // always printed here, never by the external watchdog.
    const startedAt = Date.now();
    const budgetEnd = SCRIPT_STARTED_AT + BUDGET_MS - 20000;
    const hardCap = Math.min(startedAt + Math.max(300000, Number(process.env.RARE_LANDMARK_HARD_CAP_MS) || 600000), budgetEnd);
    const settleWindow = Math.max(90000, Number(process.env.RARE_LANDMARK_SETTLE_MS) || 0);
    let deadline = Math.min(startedAt + settleWindow, hardCap);
    let stable = 0;
    let stats = null;
    let progress = null;
    let lastBakes = -1;
    let lastPending = Number.POSITIVE_INFINITY;
    let lastLogAt = 0;
    while (Date.now() < deadline) {
        await evaluateBounded(stageName + " blur active element", async () => document.activeElement?.blur?.());
        stats = await evaluateBounded(stageName + " frontier bake stats", async () => {
            const { frontierVisibleBakeStats, frontierChunkStats } = await import("./js/world/chunk-store.js");
            return { visible: frontierVisibleBakeStats(), all: frontierChunkStats() };
        });
        lastFrontier = stats;
        const settled = stats.visible.total > 0
            && stats.visible.visible === stats.visible.total
            && stats.visible.pending === 0;
        stable = settled ? stable + 1 : 0;
        if (stable >= 3) {
            say(`${stageName}: frontier settled after ${Math.round((Date.now() - startedAt) / 100) / 10}s: ${JSON.stringify(stats.all)}`);
            return stats;
        }
        const bakes = Number(stats.all?.bakes) || 0;
        const pending = Number(stats.visible.pending) || 0;
        if (bakes > lastBakes || pending < lastPending) {
            lastBakes = bakes;
            lastPending = pending;
            progress = { at: elapsed(), bakes, pending };
            deadline = Math.min(hardCap, Date.now() + 120000);
        }
        if (Date.now() - lastLogAt >= 5000) {
            lastLogAt = Date.now();
            say(`${stageName}: waiting for visible bakes`, JSON.stringify({
                elapsedS: Math.round((Date.now() - startedAt) / 100) / 10,
                visible: stats.visible.visible, total: stats.visible.total, pending,
                bakes, evictions: Number(stats.all?.evictions) || 0, lastBakeMs: stats.all?.lastBakeMs ?? null,
                deadlineInS: Math.round(Math.max(0, deadline - Date.now()) / 100) / 10,
                lastProgress: progress
            }));
        }
        await page.waitForTimeout(300);
    }
    const detail = JSON.stringify({ visible: stats?.visible ?? null, all: stats?.all ?? null, lastProgress: progress });
    console.error(`${stageName}: visible frontier chunks did not settle within ${Math.round((Date.now() - startedAt) / 100) / 10}s: ${detail}`);
    assert.fail("every visible frontier chunk must finish baking: " + detail);
}

async function waitForDetail(stageName) {
    await page.waitForFunction(async () => {
        const { isTerrainDetailSettled } = await import("./js/presentation/rendering/terrain.js");
        return isTerrainDetailSettled();
    }, null, { timeout: 30000 }).catch(() => {});
    await page.waitForTimeout(500);
}

async function paintStill(stageName, file) {
    // A paused realm can stop painting, so page.screenshot may replay the last
    // surface before the camera jump. Draw one fresh world frame now; the still
    // is evidence, so this is outside any measured window.
    await evaluateBounded(stageName + " draw frame", async () => {
        const { drawWorld } = await import("./js/presentation/rendering/renderer.js");
        drawWorld();
    });
    await page.waitForTimeout(350);
    await page.screenshot({ path: resolve(OUT, file), timeout: 30000 });
    say(`${stageName}: wrote ${file}`);
}

try {
    setStage("open game");
    await page.goto(baseUrl + "/", { waitUntil: "networkidle", timeout: 120000 });
    await page.locator("#world-seed-input").fill(String(SEED), { timeout: 30000 });
    await page.locator("#player-name-input").fill("Landmark Witness", { timeout: 30000 });
    await page.locator("#start-new-game-btn").click({ noWaitAfter: true, timeout: 60000 });
    await page.locator("#start-screen").waitFor({ state: "hidden", timeout: 120000 });
    await page.waitForFunction(async () => {
        const { state } = await import("./js/core/state.js");
        return state.hasStarted === true;
    }, null, { timeout: 120000 });
    say("realm started");
    setStage("reveal rare region");
    await hideTransientLayers("reveal");

    const region = await evaluateBounded("reveal rare region", async seed => {
        const [{ rareRegionForCell }, { revealFrontierArea, sampleFrontier }, { state }, { CELL }] = await Promise.all([
            import("./js/world/geography.js"),
            import("./js/world/frontier.js"),
            import("./js/core/state.js"),
            import("./js/core/config.js")
        ]);
        const isLand = candidate => sampleFrontier(candidate.x, candidate.y).biome !== "water";
        let found = null;
        // Prefer a great-wonder on land: the still must show the named place and
        // the authored canopy, not a flat sea face.
        for (let cy = 0; cy < 32 && !found; cy++) {
            for (let cx = 0; cx < 32; cx++) {
                const candidate = rareRegionForCell(cx, cy, { seed });
                if (candidate && candidate.id === "great-wonder" && isLand(candidate)) { found = candidate; break; }
            }
        }
        if (!found) {
            for (let cy = 0; cy < 32 && !found; cy++) {
                for (let cx = 0; cx < 32; cx++) {
                    const candidate = rareRegionForCell(cx, cy, { seed });
                    if (candidate && isLand(candidate)) { found = candidate; break; }
                }
            }
        }
        if (!found) {
            for (let cy = 0; cy < 32 && !found; cy++) {
                for (let cx = 0; cx < 32; cx++) {
                    const candidate = rareRegionForCell(cx, cy, { seed });
                    if (candidate) { found = candidate; break; }
                }
            }
        }
        if (!found) throw new Error("seed " + seed + " has no rare region in the first 32x32 cells");
        revealFrontierArea(found.x, found.y, Math.ceil(found.radius + 24));
        state.camera.x = found.x * CELL * state.zoom - state.canvas.width / 2;
        state.camera.y = found.y * CELL * state.zoom - state.canvas.height / 2;
        state.zoom = 1;
        state.zoomTarget = 1;
        state.zoomLevel = 3;
        return found;
    }, SEED);
    say("rare region: " + JSON.stringify({ id: region.id, label: region.label, x: region.x, y: region.y, radius: region.radius }));
    await waitForDetail("reveal");
    // Let the frontier chunk store finish the camera jump before the still.
    await waitForFrontier("reveal");
    await hideTransientLayers("label 100");

    const labelAt100 = await evaluateBounded("rare label at 100%", async () => {
        const [{ visibleRareLandmarks }, { state }] = await Promise.all([
            import("./js/world/chunk-store.js"),
            import("./js/core/state.js")
        ]);
        return visibleRareLandmarks(state.zoom, state.camera, state.canvas);
    });
    assert.ok(labelAt100.some(label => label.id === region.id && label.label === region.label),
        "the rare region must expose its name at 100%");
    await paintStill("at 100%", "rare-landmark-100.png");

    // Zoom out through the shipped control, not a test-only camera jump.
    setStage("zoom out");
    for (let step = 0; step < 14; step++) {
        const zoomOut = page.locator("#zoom-out");
        if (await zoomOut.isVisible().catch(() => false)) {
            // The click resolves only after the page handled the zoom step. On a
            // slow software-rendered host that step can repaint the whole
            // landscape view; the old script used Playwright's 30 s default, so
            // keep a generous bound and report a slow step instead of failing
            // the proof on the first host hiccup.
            const stepStartedAt = Date.now();
            await zoomOut.click({ timeout: 60000 });
            const stepMs = Date.now() - stepStartedAt;
            if (stepMs >= 2000) say(`zoom out step ${step + 1} took ${stepMs} ms`);
            await page.waitForTimeout(350);
        }
    }
    // The frontier chunk store fills its staged bakes over several frames. Let
    // the landscape view finish before the still so a half-filled chunk cannot be
    // mistaken for a seam.
    await waitForFrontier("zoomed out");
    await waitForDetail("zoomed out");
    await hideTransientLayers("zoomed out label");
    const zoomedOut = await evaluateBounded("rare label zoomed out", async () => {
        const [{ visibleRareLandmarks }, { state }] = await Promise.all([
            import("./js/world/chunk-store.js"),
            import("./js/core/state.js")
        ]);
        const renderScale = Number(state.renderScale) || 1;
        return {
            zoom: state.zoom,
            renderScale,
            // state.zoom is in backing pixels. The player sees the effective zoom,
            // so compare that with the landscape threshold instead of the backing
            // value, which is twice as large on this DPR 2 phone context.
            effectiveZoom: state.zoom / renderScale,
            labels: visibleRareLandmarks(state.zoom, state.camera, state.canvas)
        };
    });
    assert.ok(zoomedOut.effectiveZoom <= 0.25, "the zoom-out control must reach the landscape view, got " + zoomedOut.effectiveZoom);
    assert.ok(zoomedOut.labels.some(label => label.id === region.id && label.label === region.label),
        "the rare region must keep its name when zoomed out");
    await paintStill("zoomed out", "rare-landmark-zoomed-out.png");

    // Ordinary contrast: the founded realm centre, where the frontier label layer
    // deliberately does not draw. It shows the same map without a rare plaque.
    setStage("ordinary contrast");
    await evaluateBounded("ordinary contrast camera", async () => {
        const [{ state }, { CELL }] = await Promise.all([
            import("./js/core/state.js"),
            import("./js/core/config.js")
        ]);
        state.zoom = 1;
        state.zoomTarget = 1;
        state.zoomLevel = 3;
        state.camera.x = state.worldW * CELL / 2 - state.canvas.width / 2;
        state.camera.y = state.worldH * CELL / 2 - state.canvas.height / 2;
    });
    await waitForDetail("ordinary contrast");
    await hideTransientLayers("ordinary contrast");
    const ordinary = await evaluateBounded("ordinary label", async () => {
        const [{ visibleRareLandmarks }, { state }] = await Promise.all([
            import("./js/world/chunk-store.js"),
            import("./js/core/state.js")
        ]);
        return visibleRareLandmarks(state.zoom, state.camera, state.canvas);
    });
    assert.equal(ordinary.length, 0, "the founded realm contrast view must not show a frontier landmark");
    await paintStill("ordinary contrast", "ordinary-region-100.png");

    assert.deepEqual(pageErrors, [], "page errors: " + pageErrors.join(" | "));
    assert.deepEqual(consoleErrors, [], "console errors: " + consoleErrors.join(" | "));
    await mkdir(OUT, { recursive: true });
    const manifest = {
        schemaVersion: 1,
        capturedAt: new Date().toISOString(),
        commit,
        seed: SEED,
        viewport: VIEWPORT,
        dpr: 2,
        region: {
            id: region.id,
            label: region.label,
            note: region.note,
            x: region.x,
            y: region.y,
            radius: region.radius
        },
        labels: {
            at100: labelAt100.map(label => ({ id: label.id, label: label.label, x: label.x, y: label.y })),
            zoomedOut: zoomedOut.labels.map(label => ({ id: label.id, label: label.label, x: label.x, y: label.y })),
            zoomedOutZoom: zoomedOut.zoom,
            ordinary: ordinary.length
        },
        screenshots: {
            at100: "artifacts/rare-landmark-final/rare-landmark-100.png",
            zoomedOut: "artifacts/rare-landmark-final/rare-landmark-zoomed-out.png",
            ordinary: "artifacts/rare-landmark-final/ordinary-region-100.png"
        },
        pageErrors,
        consoleErrors
    };
    await writeFile(resolve(OUT, "manifest.json"), JSON.stringify(manifest, null, 2) + "\n");
    console.log(JSON.stringify(manifest, null, 2));
    say("proof passed");
} catch (error) {
    console.error(`rare-landmark proof failed in stage "${stage}" after ${elapsed()}s: ${error?.stack || error}`);
    console.error("last frontier stats: " + JSON.stringify(lastFrontier));
    process.exitCode = 1;
} finally {
    clearTimeout(watchdog);
    // Never let a stuck browser teardown hide the result that was already printed.
    await Promise.race([browser.close().catch(() => {}), new Promise(done => setTimeout(done, 10000))]);
    server.close();
    // Let stdout drain naturally; exit hard only if a stray handle keeps the
    // process alive after the teardown window above.
    setTimeout(() => process.exit(process.exitCode || 0), 1500).unref();
}
