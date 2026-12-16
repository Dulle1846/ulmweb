// Real-browser proof for the 1.2.11 wetland release.
//
// It founds a fresh realm in the Swamps & Bogs climate, moves the real map to
// an explored wet tile, screenshots the rendered terrain, asks the same survey
// used by the farm/stable panel for the site summary, and performs the same
// player-triggered meadow gathering used by that panel. The resulting ledger
// must contain a good from SWAMP_GOODS, not a generic temperate product.
//
// Defaults to a local static server. Point it at a hosted build with:
//   SWAMP_PROOF_BASE_URL=https://kings-and-cards.pages.dev npm run test:swamp-live
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { extname, resolve, sep } from "node:path";
import { chromium } from "playwright";
import { browserLaunchOptions, checkBrowser, printBrowserHelp } from "./browser-preflight.mjs";
import { installFrameLedgerRows } from "./frame-ledger-rows.mjs";

const ROOT = resolve(process.cwd());
const BASE = process.env.SWAMP_PROOF_BASE_URL || null;
const SEED = Number(process.env.SWAMP_PROOF_SEED || 20261108);
const VIEWPORT = { width: 1440, height: 1000 };
const OUT = resolve(ROOT, "..", "artifacts");
const FULL_SHOT = resolve(OUT, "swamp-live-proof.png");
const MAP_SHOT = resolve(OUT, "swamp-live-proof-map.png");
const LANDSCAPE_SHOT = resolve(OUT, "swamp-live-proof-landscape.png");
const REPORT = resolve(OUT, "swamp-live-proof.json");
const MIME = {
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
                "content-type": MIME[extname(file)] || "application/octet-stream",
                "cache-control": "no-store"
            });
            response.end(data);
        } catch {
            response.writeHead(404, { "content-type": "text/plain" }).end("Not found");
        }
    });
}

async function settleOverlays(page) {
    for (let guard = 0; guard < 5; guard++) {
        const action = await page.evaluate(() => {
            const visible = element => {
                if (!element) return false;
                const style = getComputedStyle(element);
                return style.display !== "none" && style.visibility !== "hidden" &&
                    element.getClientRects().length > 0;
            };
            const modal = document.getElementById("realm-event-modal");
            if (visible(modal)) {
                const choice = modal.querySelector("#realm-event-choices .event-choice:not([disabled])");
                if (choice) { choice.click(); return "event-choice"; }
                const dismiss = modal.querySelector("#realm-event-dismiss");
                if (dismiss) { dismiss.click(); return "event-dismiss"; }
            }
            if (visible(document.getElementById("big-message-close"))) {
                document.getElementById("big-message-close").click();
                return "big-message";
            }
            for (const button of document.querySelectorAll("#command-close, #settings-close")) {
                if (visible(button)) button.click();
            }
            return "none";
        });
        if (action === "none") return;
        await page.waitForTimeout(120);
    }
}

const probe = await checkBrowser();
if (!probe.ok) {
    printBrowserHelp(probe.error);
    process.exit(1);
}

let server = null;
let base = BASE;
if (!base) {
    server = serveGame();
    await new Promise(resolveListen => server.listen(0, "127.0.0.1", resolveListen));
    base = "http://127.0.0.1:" + server.address().port;
}
base = base.replace(/\/$/, "");

const browser = await chromium.launch(browserLaunchOptions());
const page = await browser.newPage({ viewport: VIEWPORT, deviceScaleFactor: 1, reducedMotion: "reduce" });
const pageErrors = [];
const consoleErrors = [];
const failedRequests = [];
page.on("pageerror", error => pageErrors.push(error.message));
page.on("console", message => {
    if (message.type() === "error") consoleErrors.push(message.text());
});
page.on("requestfailed", request => failedRequests.push(request.url() + " — " + (request.failure()?.errorText || "failed")));

try {
    await page.goto(base + "/?swamp-proof=" + encodeURIComponent(String(SEED)), {
        waitUntil: "domcontentloaded",
        timeout: 60000
    });
    await page.locator("#world-climate").selectOption("swamp");
    await page.locator("#world-seed-input").fill(String(SEED));
    await page.locator("#player-name-input").fill("Swamp Warden");
    await page.locator("#start-new-game-btn").click();
    await page.locator("#start-screen").waitFor({ state: "hidden", timeout: 60000 });
    await page.waitForFunction(async () => {
        const { state } = await import("/js/core/state.js");
        return state.hasStarted === true && state.entities.length > 0;
    }, null, { timeout: 30000 });
    await page.waitForTimeout(600);
    await settleOverlays(page);

    const world = await page.evaluate(async () => {
        const [{ state }, { CELL }, { getHeightAt, getMoistureAt, getTemperatureAt }] = await Promise.all([
            import("/js/core/state.js"),
            import("/js/core/config.js"),
            import("/js/world/world.js")
        ]);
        const { swampProfileAt } = await import("/js/world/swamp-ecology.js");
        state.isPaused = true;

        const cell = CELL * (Number(state.zoom) || 1);
        const centerX = Math.floor((state.camera.x + state.canvas.width / 2) / cell);
        const centerY = Math.floor((state.camera.y + state.canvas.height / 2) / cell);
        const width = Number(state.worldW) || 160;
        const height = Number(state.worldH) || 160;
        const exploredAt = (x, y) => {
            const column = state.explored?.[x];
            return Array.isArray(column) ? column[y] !== false : true;
        };
        const contextAt = (x, y) => ({
            seed: Number(state.worldSeed) || 1,
            climate: state.worldOptions?.climate || "",
            height: getHeightAt(x + 0.5, y + 0.5),
            moisture: getMoistureAt(x + 0.5, y + 0.5),
            temperature: getTemperatureAt(x + 0.5, y + 0.5),
            seaLevel: Number(state.seaLevel) || 0.33,
            dayOfYear: Number(state.dayOfYear) || 1,
            year: Number(state.year) || 1,
            hour: Number(state.timeOfDay) || 12,
            weather: state.weather || "clear",
            wind: 1
        });

        let sight = null;
        let gather = [];
        for (let radius = 12; radius <= 42 && !sight; radius += 6) {
            for (let y = Math.max(1, centerY - radius); y <= Math.min(height - 2, centerY + radius); y++) {
                for (let x = Math.max(1, centerX - radius); x <= Math.min(width - 2, centerX + radius); x++) {
                    if (!exploredAt(x, y)) continue;
                    const profile = swampProfileAt(x + 0.5, y + 0.5, contextAt(x, y));
                    if (!profile?.swamp) continue;
                    const reeds = profile.vegetation?.reeds?.length || 0;
                    const sedges = profile.vegetation?.sedges?.length || 0;
                    const trees = profile.trees?.length || 0;
                    const water = profile.water?.standingWater ? 1 : 0;
                    const distance = Math.hypot(x - centerX, y - centerY);
                    // Prefer a genuine wetland outside the built-up core: the
                    // proof needs open water and carr, not roof cutaways.
                    const score = water * 5 + (Number(profile.water?.depth) || 0) * 3 +
                        reeds * 1.5 + sedges * 0.8 + trees * 1.2 +
                        (Number(profile.vegetation?.plantIslands) || 0) * 2 +
                        Math.min(5, distance * 0.2);
                    if (!sight || score > sight.score) {
                        sight = {
                            x, y, score, distance,
                            formation: profile.formation,
                            label: profile.label,
                            water: {
                                standing: Boolean(profile.water?.standingWater),
                                depth: Number(profile.water?.depth) || 0,
                                turbidity: Number(profile.water?.turbidity) || 0
                            },
                            reeds: reeds,
                            sedges: sedges,
                            trees: trees,
                            plantIslands: Number(profile.vegetation?.plantIslands) || 0,
                            fog: Number(profile.visual?.fog) || 0,
                            mist: Number(profile.visual?.mist) || 0,
                            features: profile.features?.slice(0, 8) || []
                        };
                    }
                    if (gather.length < 40 && (reeds || sedges || trees)) gather.push({ x, y });
                }
            }
        }
        if (!sight) throw new Error("No explored swamp tile was found around the new realm");
        return {
            climate: state.worldOptions?.climate,
            seed: state.worldSeed,
            center: { x: centerX, y: centerY },
            sight,
            gather
        };
    });
    assert.equal(world.climate, "swamp", "the live realm must use the swamp climate");

    await page.evaluate(async ({ tile }) => {
        const [{ state }, { CELL }, { clampCamera }] = await Promise.all([
            import("/js/core/state.js"),
            import("/js/core/config.js"),
            import("/js/presentation/camera.js")
        ]);
        // Just below the interior threshold: enough pixels for reeds, moss,
        // open water and carr crowns, without the roof cutaways of the
        // interior view.
        const zoom = 1.45;
        state.zoom = zoom;
        state.zoomTarget = zoom;
        state.zoomAnchor = null;
        state.camera.x = (tile.x + 0.5) * CELL * zoom - state.canvas.width / 2;
        state.camera.y = (tile.y + 0.5) * CELL * zoom - state.canvas.height / 2;
        clampCamera();
        state.isPaused = true;
        state.weather = "fog";
        state.weatherTimer = 0;
        const { renderUI } = await import("/js/presentation/rendering/ui.js");
        renderUI();
    }, { tile: world.sight });
    await page.waitForTimeout(500);
    await settleOverlays(page);

    const survey = await page.evaluate(async ({ tile }) => {
        const { grasslandSiteSummaryAt } = await import("/js/systems/grassland-use.js");
        return grasslandSiteSummaryAt(tile.x, tile.y);
    }, { tile: world.sight });
    assert.match(survey, /swamp|fen|bog|carr|reed|peat|marsh|moor/i,
        "the live survey must describe the wetland site, got: " + survey);

    const gathered = await page.evaluate(async ({ preferred, candidates }) => {
        const [{ gatherMeadowProducts, forestGatheringSummary, forestDeliveryChannel }, { SWAMP_GOODS }, { state }] =
            await Promise.all([
                import("/js/systems/forest-gathering.js"),
                import("/js/world/swamp-ecology.js"),
                import("/js/core/state.js")
            ]);
        const attempts = [];
        const ordered = [preferred, ...candidates].filter((entry, index, list) =>
            list.findIndex(other => other.x === entry.x && other.y === entry.y) === index);
        for (const tile of ordered.slice(0, 24)) {
            const result = gatherMeadowProducts(tile.x, tile.y);
            attempts.push({
                x: tile.x,
                y: tile.y,
                ok: Boolean(result.ok),
                reason: result.reason || null,
                goods: result.goods?.map(good => good.id) || []
            });
            if (!result.ok) continue;
            const specific = (result.goods || []).filter(good => SWAMP_GOODS[good.id]);
            if (!specific.length) continue;
            const stock = state.forestGathering?.stock || {};
            return {
                ok: true,
                tile: result.tile,
                goods: result.goods,
                specific,
                fauna: result.fauna || [],
                use: result.use || null,
                summary: forestGatheringSummary(8),
                delivery: forestDeliveryChannel(result.goods[0].id),
                ledgerSpecific: specific.map(good => ({
                    id: good.id,
                    label: SWAMP_GOODS[good.id].label,
                    stock: Number(stock[good.id]) || 0
                })),
                attempts
            };
        }
        return { ok: false, attempts, summary: forestGatheringSummary(8) };
    }, { preferred: world.sight, candidates: world.gather });
    assert.equal(gathered.ok, true,
        "a real meadow gathering must return a swamp-specific good: " + JSON.stringify(gathered.attempts));
    assert.ok(gathered.specific.length > 0, "the returned goods must include SWAMP_GOODS");
    assert.ok(gathered.ledgerSpecific.every(entry => entry.stock > 0),
        "the gathered swamp goods must persist in the live ledger");
    assert.ok(gathered.summary.length > 0, "the live gathering ledger summary must not be empty");
    assert.ok(gathered.delivery,
        "the gathered swamp good must have an existing delivery channel: " + JSON.stringify(gathered.delivery));

    // A boardwalk is the least destructive work and makes the player-built
    // layer visible in the same screenshot as the natural wetland. It must
    // spend real wood, persist in state.swampWorks, change the site profile and
    // remain queryable through the same availability gate the UI uses.
    const wetlandWorks = await page.evaluate(async ({ tile }) => {
        const [{ state }, { performSwampWork, swampWorkAvailability }, { swampProfileAt }] = await Promise.all([
            import("/js/core/state.js"),
            import("/js/systems/forest-gathering.js"),
            import("/js/world/swamp-ecology.js")
        ]);
        const before = swampWorkAvailability(tile.x, tile.y);
        const woodBefore = Number(state.resources.wood) || 0;
        const result = performSwampWork(tile.x, tile.y, "boardwalk", { dayOfYear: state.dayOfYear });
        const after = swampWorkAvailability(tile.x, tile.y);
        const record = state.swampWorks?.tiles?.[tile.x + ":" + tile.y] || null;
        return {
            before: before.ok ? { title: before.title, summary: before.summary, audit: before.audit } : before,
            after: after.ok ? { title: after.title, summary: after.summary, audit: after.audit } : after,
            result: result.ok ? { ok: true, kind: result.kind, label: result.label, message: result.message, goods: result.goods } : result,
            record,
            woodSpent: woodBefore - (Number(state.resources.wood) || 0),
            profile: (() => {
                const context = {
                    seed: Number(state.worldSeed) || 1,
                    climate: state.worldOptions?.climate || "",
                    height: 0, moisture: 0, temperature: 0,
                    seaLevel: Number(state.seaLevel) || 0.33,
                    dayOfYear: Number(state.dayOfYear) || 1,
                    year: Number(state.year) || 1,
                    hour: Number(state.timeOfDay) || 12,
                    weather: state.weather || "clear",
                    wind: 1,
                    use: state.swampWorks?.tiles?.[tile.x + ":" + tile.y] || {}
                };
                return swampProfileAt(tile.x + 0.5, tile.y + 0.5, context)?.visual || null;
            })()
        };
    }, { tile: world.sight });
    assert.equal(wetlandWorks.result.ok, true,
        "a wetland farm/stable must be able to build a boardwalk: " + JSON.stringify(wetlandWorks.result));
    assert.equal(wetlandWorks.record?.boardwalk, true);
    assert.ok(wetlandWorks.woodSpent >= 10, "the boardwalk must spend real wood");
    assert.match(wetlandWorks.after.summary, /boardwalk/i,
        "the survey must report the built boardwalk: " + JSON.stringify(wetlandWorks.after));

    await settleOverlays(page);
    await page.evaluate(async () => {
        const { clearTimelineNotifications } = await import("/js/presentation/event-notifications.js");
        clearTimelineNotifications();
    });
    await page.waitForTimeout(300);
    await page.screenshot({ path: FULL_SHOT });
    await page.locator("#canvas-wrapper").screenshot({ path: MAP_SHOT });

    // The release is about the restored 0.55 full-detail band, so the live
    // proof captures that band as well as the close rooftop view. At 0.55 the
    // authored canopy and understory are complete; the production cache must
    // refresh through one completed build before the screenshot is taken.
    const landscapeBefore = await page.evaluate(async () => {
        const { terrainDetailBuildStatsForTest } = await import("/js/presentation/rendering/terrain.js");
        return terrainDetailBuildStatsForTest();
    });
    const landscapeStarted = Date.now();
    await page.evaluate(async ({ tile }) => {
        const [{ state }, { CELL }, { clampCamera }, { revealArea }] = await Promise.all([
            import("/js/core/state.js"),
            import("/js/core/config.js"),
            import("/js/presentation/camera.js"),
            import("/js/world/world.js")
        ]);
        const zoom = 0.55;
        // A 0.55 landscape covers far more ground than the freshly founded
        // realm has explored. Reveal the same area a player would uncover
        // while surveying the wetland, so the evidence shows the band rather
        // than mostly unexplored veil.
        revealArea(tile.x, tile.y, 32);
        state.zoom = zoom;
        state.zoomTarget = zoom;
        state.zoomAnchor = null;
        state.camera.x = (tile.x + 0.5) * CELL * zoom - state.canvas.width / 2;
        state.camera.y = (tile.y + 0.5) * CELL * zoom - state.canvas.height / 2;
        clampCamera();
        state.isPaused = true;
        state.weather = "clear";
        state.weatherTimer = 0;
        const { renderUI } = await import("/js/presentation/rendering/ui.js");
        renderUI();
    }, { tile: world.sight });
    const landscape = await page.evaluate(async ({ before, startedAt }) => {
        const [{ state }, { terrainDetailBuildStatsForTest }] = await Promise.all([
            import("/js/core/state.js"),
            import("/js/presentation/rendering/terrain.js")
        ]);
        // A serial only marks a build start, so wait for the frozen build
        // snapshot that is written when the completed layer paints. A weather
        // change can enqueue a second refresh; require both the serial and the
        // completed snapshot to stay unchanged across two observations.
        let last = null;
        let lastDetail = null;
        let stable = 0;
        for (let attempt = 0; attempt < 60; attempt++) {
            const stats = terrainDetailBuildStatsForTest();
            const detail = state.terrainForestBuildStats || null;
            if (stats.serial > before.serial && detail?.at >= startedAt) {
                if (last && last.serial === stats.serial && lastDetail?.at === detail.at) stable += 1;
                else stable = 0;
                last = stats;
                lastDetail = detail;
                if (stable >= 2) break;
            } else {
                stable = 0;
                last = null;
                lastDetail = null;
            }
            await new Promise(resolve => setTimeout(resolve, 250));
        }
        return {
            zoom: state.zoom,
            build: last || terrainDetailBuildStatsForTest(),
            detail: lastDetail || state.terrainForestBuildStats || null,
            cache: {
                hits: Number(state.terrainCacheHits) || 0,
                misses: Number(state.terrainCacheMisses) || 0
            }
        };
    }, { before: landscapeBefore, startedAt: landscapeStarted });
    assert.equal(landscape.zoom, 0.55, "the landscape capture must sit in the restored 0.55 band");
    assert.ok(landscape.detail?.at >= landscapeStarted,
        "the 0.55 cache refresh must complete after the capture starts: " + JSON.stringify(landscape));
    assert.ok(landscape.detail?.treeDraws > 100,
        "the 0.55 landscape must draw a dense authored layer, not one token tree: "
        + JSON.stringify(landscape.detail));
    await page.locator("#canvas-wrapper").screenshot({ path: LANDSCAPE_SHOT });

    await installFrameLedgerRows(page);
    const performance = await page.evaluate(async () => {
        const { state } = await import("/js/core/state.js");
        const ledger = await import("/js/app/frame-ledger.js");
        // A paused reading map deliberately renders at 30 Hz. Measure the
        // shipped 60 Hz live loop with the simulation effectively frozen so the
        // swamp stays still while every presented frame is sampled.
        const restore = { isPaused: state.isPaused, gameSpeed: state.gameSpeed, frameLimit: state.frameLimit };
        state.isPaused = false;
        state.gameSpeed = 1e-6;
        state.frameLimit = 60;
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        ledger.beginFrameLedger();
        const startFrames = Number(state.renderedFrames) || 0;
        const started = performance.now();
        await new Promise(resolve => setTimeout(resolve, 1800));
        const elapsed = (performance.now() - started) / 1000;
        const frames = globalThis.__KAC_FRAME_LEDGER_ROWS__(ledger.stopFrameLedger());
        state.isPaused = restore.isPaused;
        state.gameSpeed = restore.gameSpeed;
        state.frameLimit = restore.frameLimit;
        const durations = frames.map(frame => frame.drawMs).filter(Number.isFinite);
        const intervals = frames.map(frame => frame.intervalMs).filter(value => Number.isFinite(value) && value > 0);
        const average = values => values.length
            ? values.reduce((sum, value) => sum + value, 0) / values.length : null;
        const percentile = (values, fraction) => {
            if (!values.length) return null;
            const sorted = [...values].sort((a, b) => a - b);
            return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * fraction))];
        };
        return {
            frames: Math.max(0, (Number(state.renderedFrames) || 0) - startFrames),
            sampleCount: frames.length,
            averageDrawMs: average(durations),
            p95DrawMs: percentile(durations, 0.95),
            averageIntervalMs: average(intervals),
            p95IntervalMs: percentile(intervals, 0.95),
            lastDrawMs: Number(state.lastDrawMs) || 0,
            lastWorldDrawMs: Number(state.lastWorldDrawMs) || 0,
            lastUiRenderMs: Number(state.lastUiRenderMs) || 0,
            fps: elapsed > 0 ? Math.max(0, (Number(state.renderedFrames) || 0) - startFrames) / elapsed : 0,
            elapsedSeconds: elapsed
        };
    });
    assert.ok(performance.sampleCount >= 60, "the performance probe must collect at least 60 rendered frames");
    assert.ok(performance.averageDrawMs < 16.7,
        "average swamp frame draw must fit the 60 FPS frame: " + performance.averageDrawMs);
    assert.ok(performance.p95DrawMs < 16.7,
        "p95 swamp frame draw must fit the 60 FPS frame: " + performance.p95DrawMs);
    assert.ok(performance.averageIntervalMs < 24,
        "rendered frames must stay near a smooth cadence: " + performance.averageIntervalMs);
    assert.deepEqual(pageErrors, [], "the proof must have no page errors");
    assert.deepEqual(consoleErrors, [], "the proof must have no console errors");
    assert.deepEqual(failedRequests, [], "the proof must have no failed requests");

    const report = {
        schema: 1,
        ok: true,
        base,
        seed: world.seed,
        climate: world.climate,
        tile: world.sight,
        survey,
        gathering: gathered,
        wetlandWorks,
        landscape,
        performance,
        screenshots: [FULL_SHOT, MAP_SHOT, LANDSCAPE_SHOT],
        pageErrors,
        consoleErrors,
        failedRequests
    };
    await mkdir(OUT, { recursive: true });
    await writeFile(REPORT, JSON.stringify(report, null, 2));
    console.log("SWAMP_LIVE_PROOF " + JSON.stringify({
        ok: true,
        base,
        climate: world.climate,
        tile: {
            x: world.sight.x,
            y: world.sight.y,
            formation: world.sight.formation,
            water: world.sight.water,
            reeds: world.sight.reeds,
            trees: world.sight.trees
        },
        survey,
        goods: gathered.goods.map(good => ({ id: good.id, amount: good.amount, label: good.label })),
        swampSpecific: gathered.ledgerSpecific,
        summary: gathered.summary,
        delivery: gathered.delivery,
        landscape: {
            zoom: landscape.zoom,
            build: landscape.build,
            trees: landscape.detail?.treeDraws ?? 0,
            understory: landscape.detail?.understoryPasses ?? 0,
            screenshot: LANDSCAPE_SHOT
        },
        performance,
        screenshots: report.screenshots,
        errors: { page: pageErrors.length, console: consoleErrors.length, failedRequests: failedRequests.length }
    }));
} finally {
    await browser.close().catch(() => {});
    if (server) await new Promise(resolveClose => server.close(resolveClose));
}
