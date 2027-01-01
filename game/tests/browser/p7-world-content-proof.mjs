// Player-perspective proof for Prompt 7: world content, exploration, six fog
// states, expeditions, staff, site actions and visible discoveries on the
// shipped low-end phone profile (600x900 CSS, DPR 2, 4x CPU, software canvas).
//
// Real controls only: the start-screen settings + new game button, keyboard
// pan and zoom presets, the command deck Explore tab buttons (appoint, dispatch,
// study/explore/contact, GO/TRAVEL), the visible speed buttons, and the
// settings export followed by a reload and start-screen save import.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { createServer } from "node:http";
import { mkdir, readFile, writeFile, copyFile } from "node:fs/promises";
import { extname, resolve, sep } from "node:path";
import { chromium } from "playwright";
import { browserLaunchOptions, checkBrowser, printBrowserHelp } from "./browser-preflight.mjs";

const ROOT = resolve(process.cwd());
const LIVE_BASE = String(process.env.P7_BASE_URL || "").replace(/\/+$/, "");
const EXPECTED_COMMIT = String(process.env.P7_EXPECT_COMMIT || "").trim().toLowerCase();
const EXPECTED_VERSION = String(process.env.P7_EXPECT_VERSION || "").trim();
const OUT = resolve(ROOT, process.env.P7_OUT || "artifacts/p7-world-content/proof");
const SEED = Number(process.env.P7_SEED || 204);
const SWEEP_ROWS = Math.max(1, Number(process.env.P7_SWEEP_ROWS || 6));
const SWEEP_ROW_PRESSES = Math.max(4, Number(process.env.P7_SWEEP_ROW_PRESSES || 18));
const SWEEP_DROP_PRESSES = Math.max(1, Number(process.env.P7_SWEEP_DROP_PRESSES || 2));
const VIEWPORT = { width: 600, height: 900 };
const DPR = 2;
const CPU_RATE = 4;
const BUDGET_P95_MS = 55;
const BUDGET_LONG_TASKS = 50;
// Markers that exist only in the fixed build. Both live hosts must serve them.
const REQUIRED_SERVED_MARKERS = [
    ["js/world/world-content.js", "WONDER_LANDSCAPE_AFFINITY"],
    ["js/world/world-content.js", "WONDER_GENERIC_IDS"],
    ["js/systems/exploration.js", "discoverSitesOnGround"],
    ["js/presentation/rendering/world-content-render.js", "drawMarkerGlyph"],
    ["js/presentation/rendering/world-content-render.js", "drawBadgeMarker"],
    ["js/presentation/rendering/world-content-render.js", "worldContentMarkerSummary"],
    ["js/world/world-content.js", "landscapeCellReport"],
    ["js/presentation/exploration-panel.js", "exploration-marker-key"],
    ["js/presentation/exploration-panel.js", "exploration-summary__of"],
];

const mime = {
    ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8",
    ".css": "text/css; charset=utf-8", ".json": "application/json", ".png": "image/png",
    ".jpg": "image/jpeg", ".webp": "image/webp", ".svg": "image/svg+xml",
    ".woff2": "font/woff2", ".mp3": "audio/mpeg", ".wav": "audio/wav",
};
let server = null;
let baseUrl = LIVE_BASE;
if (!baseUrl) {
    server = createServer(async (request, response) => {
        try {
            const pathname = decodeURIComponent(new URL(request.url || "/", "http://127.0.0.1").pathname);
            const relative = pathname === "/" ? "index.html" : pathname.slice(1);
            const file = resolve(ROOT, relative);
            if (file !== ROOT && !file.startsWith(ROOT + sep)) {
                response.writeHead(403).end("Forbidden");
                return;
            }
            const data = await readFile(file);
            response.writeHead(200, { "content-type": mime[extname(file)] || "application/octet-stream", "cache-control": "no-store" });
            response.end(data);
        } catch {
            response.writeHead(404, { "content-type": "text/plain" }).end("Not found");
        }
    });
    await new Promise(done => server.listen(0, "127.0.0.1", done));
    baseUrl = "http://127.0.0.1:" + server.address().port;
} else {
    const hostname = new URL(baseUrl).hostname.toLowerCase();
    assert.ok(hostname !== "localhost" && hostname !== "127.0.0.1" && hostname !== "::1" && !hostname.endsWith(".localhost"),
        "live P7 proof must not use a local origin");
}
const servedInfo = LIVE_BASE
    ? await fetch(`${baseUrl}/version.json?p7=${Date.now()}`, { cache: "no-store" }).then(async response => {
        if (!response.ok) throw new Error(`live /version.json returned HTTP ${response.status}`);
        return response.json();
    })
    : null;
if (LIVE_BASE) {
    assert.match(String(servedInfo?.commit || ""), /^[0-9a-f]{40}$/i, "live /version.json must return a full commit");
    assert.match(String(servedInfo?.version || ""), /^\d+\.\d+\.\d+$/, "live /version.json must return a semver version");
    if (EXPECTED_COMMIT) assert.equal(String(servedInfo.commit).toLowerCase(), EXPECTED_COMMIT, `live host serves ${servedInfo.commit}, expected ${EXPECTED_COMMIT}`);
    if (EXPECTED_VERSION) assert.equal(String(servedInfo.version), EXPECTED_VERSION, `live host serves ${servedInfo.version}, expected ${EXPECTED_VERSION}`);
}
const APP_COMMIT = LIVE_BASE
    ? String(servedInfo.commit).toLowerCase()
    : (process.env.GITHUB_SHA || (() => { try { return execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim(); } catch { return ""; } })());
const VERSION = LIVE_BASE
    ? String(servedInfo.version)
    : await readFile(resolve(ROOT, "version.json"), "utf8").then(text => JSON.parse(text).version)
        .catch(async () => JSON.parse(await readFile(resolve(ROOT, "package.json"), "utf8")).version).catch(() => "");

// Confirm the served code is the fixed build, not only the version stamp.
async function fetchServedMarkers() {
    const results = [];
    for (const [path, marker] of REQUIRED_SERVED_MARKERS) {
        try {
            const response = await fetch(`${baseUrl}/${path}?p7=${Date.now()}`, { cache: "no-store" });
            const text = response.ok ? await response.text() : "";
            results.push({ path, marker, ok: response.ok && text.includes(marker), status: response.status, bytes: text.length });
        } catch (error) {
            results.push({ path, marker, ok: false, status: 0, bytes: 0, error: String(error?.message || error) });
        }
    }
    return results;
}
const servedMarkers = await fetchServedMarkers();
for (const entry of servedMarkers) {
    assert.ok(entry.ok, `served ${entry.path} must contain the fixed-build marker ${entry.marker}`);
}

const probe = await checkBrowser();
if (!probe.ok) { printBrowserHelp(probe.error); process.exit(1); }
await mkdir(OUT, { recursive: true });
const launch = browserLaunchOptions();
const browser = await chromium.launch({
    ...launch,
    args: [...launch.args, "--disable-background-timer-throttling", "--disable-renderer-backgrounding",
        "--disable-backgrounding-occluded-windows", "--disable-gpu", "--disable-accelerated-2d-canvas", "--disable-gpu-compositing"],
});
const context = await browser.newContext({
    viewport: VIEWPORT, deviceScaleFactor: DPR, isMobile: true, hasTouch: true, reducedMotion: "reduce",
});
const page = await context.newPage();
const pageErrors = [];
const consoleErrors = [];
page.on("pageerror", error => pageErrors.push(error.message));
page.on("console", message => { if (message.type() === "error") consoleErrors.push(message.text()); });
const cdp = await context.newCDPSession(page);
await cdp.send("Emulation.setCPUThrottlingRate", { rate: CPU_RATE });
await page.addInitScript(() => {
    try { localStorage.setItem("kings-and-cards:settings:v1", JSON.stringify({ renderScale: 0.7, frameLimit: 60, forestPerformance: true, forestMapView: "symbolic" })); } catch { /* storage may be blocked */ }
});
const t0 = Date.now();
const say = (...args) => console.log(`[${((Date.now() - t0) / 1000).toFixed(1)}s]`, ...args);

const record = {
    proof: "p7-world-content",
    generatedAt: new Date().toISOString(),
    appCommit: APP_COMMIT, version: VERSION, live: Boolean(LIVE_BASE),
    commitSource: LIVE_BASE ? "/version.json" : "local-source",
    expectedCommit: EXPECTED_COMMIT || null, expectedVersion: EXPECTED_VERSION || null,
    served: servedInfo, servedAfter: null, servedMarkersStart: servedMarkers, servedMarkersEnd: null,
    host: baseUrl, viewport: VIEWPORT, dpr: DPR, cpuThrottle: CPU_RATE, softwareCanvas: true,
    budget: { p95Ms: BUDGET_P95_MS, longTasks: BUDGET_LONG_TASKS },
    seed: SEED, settings: null, world: null, sweep: null,
    explorationAfterSweep: null, domPanel: null, siteActions: [], travelShots: [], landscapeShots: [],
    landscapeVariety: null, overviewMarkers: null, landscapeMarkers: null, wonderHamlet: null,
    staff: null, expeditions: null, fogTiers: null, unload: null, reload: null,
    performance: null, finalState: null, screenshots: [],
    pageErrors, consoleErrors, failures: [], checks: null, ok: false,
};
const failures = record.failures;
function check(condition, message) {
    if (condition) return true;
    failures.push(message);
    say("CHECK FAILED:", message);
    return false;
}

// ── frame / long-task probe ────────────────────────────────────────────────
async function startProbe() {
    await page.evaluate(async () => {
        const { state } = await import("./js/core/state.js");
        const p = { active: true, phase: "start", prev: "start", last: 0, frames: [], longs: [], phaseStart: performance.now() };
        window.__p7probe = p;
        try {
            new PerformanceObserver(list => {
                for (const entry of list.getEntries()) p.longs.push({ start: entry.startTime, duration: entry.duration, phase: p.phase });
            }).observe({ type: "longtask", buffered: false });
        } catch { /* longtask diagnostics only */ }
        const tick = now => {
            if (!p.active) return;
            if (p.last) {
                p.frames.push({
                    dt: now - p.last, phase: p.phase,
                    draw: Number(state.lastWorldDrawMs) || 0,
                    simulation: Number(state.lastSimulationMs) || 0,
                    frontierDraw: Number(state.frontierDrawMs) || 0,
                });
            }
            p.prev = p.phase; p.last = now;
            requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
    });
}
async function setPhase(phase) {
    await page.evaluate(next => { const p = window.__p7probe; if (p) { p.phase = next; p.phaseStart = performance.now(); } }, phase);
    say("phase:", phase);
}
async function finishProbe() {
    return page.evaluate(async () => {
        const p = window.__p7probe;
        if (!p) return null;
        const store = await import("./js/world/chunk-store.js");
        const streamer = await import("./js/world/chunk-streamer.js");
        const { state } = await import("./js/core/state.js");
        p.active = false;
        return {
            raw: { frames: p.frames, longs: p.longs },
            visibleBakes: store.frontierVisibleBakeStats(),
            chunkStats: store.frontierChunkStats(),
            streamer: (() => { const snap = streamer.chunkStreamingSnapshot(); return { total: snap.total, durable: snap.durable, queue: snap.queue, inFlight: snap.inFlight, localGenerating: snap.localGenerating, metrics: snap.metrics, counts: snap.counts }; })(),
            camera: { x: state.camera.x, y: state.camera.y }, zoom: state.zoom,
        };
    });
}
// The page reload in step 9 wipes the in-page probe, so the run is measured in
// two halves (before and after reload) and summarised here in Node.
function probeStats(raw) {
    if (!raw || !raw.raw) return null;
    const frames = raw.raw.frames || [];
    const longs = raw.raw.longs || [];
    const summarize = list => {
        const sorted = list.map(frame => frame.dt).sort((a, b) => a - b);
        const pct = ratio => sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * ratio))] : null;
        const draws = list.map(frame => frame.draw).sort((a, b) => a - b);
        const dpct = ratio => draws.length ? draws[Math.min(draws.length - 1, Math.floor(draws.length * ratio))] : null;
        return {
            frames: list.length, frameP50: pct(0.5), frameP95: pct(0.95), frameMax: sorted.at(-1) ?? null,
            drawP95: dpct(0.95), drawMax: draws.at(-1) ?? null,
            over55: list.filter(frame => frame.dt > 55).length,
        };
    };
    const phases = {};
    for (const frame of frames) (phases[frame.phase] ||= []).push(frame);
    const phaseStats = {};
    for (const [name, list] of Object.entries(phases)) {
        const phaseLongs = longs.filter(entry => entry.phase === name);
        phaseStats[name] = {
            ...summarize(list),
            longTasks: phaseLongs.length,
            longTaskMaxMs: phaseLongs.length ? Math.max(...phaseLongs.map(entry => entry.duration)) : 0,
            longTaskMs: phaseLongs.reduce((sum, entry) => sum + entry.duration, 0),
            userMsPerFrameP50: (() => {
                const values = list.map(frame => (frame.draw || 0) + (frame.simulation || 0)).sort((a, b) => a - b);
                return values.length ? values[Math.floor(values.length * 0.5)] : null;
            })(),
        };
    }
    return {
        overall: { ...summarize(frames), longTasks: longs.length, longTaskMaxMs: longs.length ? Math.max(...longs.map(entry => entry.duration)) : 0 },
        phases: phaseStats,
        longTasks: longs.map(entry => ({ start: Math.round(entry.start), duration: Math.round(entry.duration * 10) / 10, phase: entry.phase })),
        visibleBakes: raw.visibleBakes, chunkStats: raw.chunkStats, streamer: raw.streamer, camera: raw.camera, zoom: raw.zoom,
    };
}
function mergeProbes(first, second) {
    if (!first && !second) return null;
    if (!first) return second;
    if (!second) return first;
    return {
        raw: { frames: [...(first.raw?.frames || []), ...(second.raw?.frames || [])], longs: [...(first.raw?.longs || []), ...(second.raw?.longs || [])] },
        visibleBakes: second.visibleBakes, chunkStats: second.chunkStats, streamer: second.streamer, camera: second.camera, zoom: second.zoom,
    };
}

// ── reading the game ───────────────────────────────────────────────────────
async function readState() {
    return page.evaluate(async () => {
        const { state } = await import("./js/core/state.js");
        const cellPx = 48 * (Number(state.zoom) || 1);
        return {
            seed: state.worldSeed, W: state.worldW, H: state.worldH,
            center: { x: (Number(state.camera?.x) + Number(state.canvas?.width || 0) / 2) / cellPx, y: (Number(state.camera?.y) + Number(state.canvas?.height || 0) / 2) / cellPx },
            zoom: state.zoom, zoomTarget: state.zoomTarget, cellPx, renderScale: state.renderScale,
            canvas: { w: state.canvas?.width, h: state.canvas?.height },
            resources: { gold: state.resources?.gold, food: state.resources?.food, wood: state.resources?.wood, stone: state.resources?.stone },
            year: state.year, tick: state.tick, gameSpeed: state.gameSpeed, paused: state.isPaused,
            explored: state.frontier?.exploredCount, frontierChunks: state.frontier?.chunks?.size,
            sites: Object.keys(state.exploration?.sites || {}).length,
            knownSites: Object.values(state.exploration?.sites || {}).filter(site => site.known).length,
            regions: Object.keys(state.exploration?.regions || {}).length,
            panning: state.mapPanning === true,
        };
    });
}
// What the marker pass paints at the live view, plus a pixel probe that copies
// two small crops of the on-screen canvas into a scratch 2D canvas: the centre
// of one on-screen, uncovered marker (the marker named in `expectName` when it
// is visible, else the nearest visible one) and a clean-ground control spot
// chosen clear of every label plate and every other marker. A marker that is
// culled or hidden draws nothing, so the two crops would match.
async function readMarkerView(expectName = "") {
    return page.evaluate(async name => {
        const render = await import("./js/presentation/rendering/world-content-render.js");
        const { state } = await import("./js/core/state.js");
        const canvasEl = document.querySelector("#canvas");
        const base = () => ({ terrainMode: state.terrainMode || null, zoom: state.zoom, panning: state.mapPanning === true });
        const readOnce = () => {
            const summary = render.worldContentMarkerSummary();
            if (!summary) return { summary: null, pixel: null };
            let pixel = null;
            try {
                const listed = summary.markers || [];
                const marker = (name && listed.find(row => row.name === name && row.visible)) || listed.find(row => row.visible) || listed[0];
                if (canvasEl && marker) {
                    const size = 9, half = 4;
                    const crop = (cx, cy) => {
                        const scratch = document.createElement("canvas");
                        scratch.width = size; scratch.height = size;
                        const sctx = scratch.getContext("2d", { willReadFrequently: true });
                        sctx.drawImage(canvasEl, Math.round(cx) - half, Math.round(cy) - half, size, size, 0, 0, size, size);
                        return sctx.getImageData(0, 0, size, size).data;
                    };
                    const scale = (Number(canvasEl.width) || 1) / (Number(canvasEl.clientWidth) || 1);
                    const reach = Math.round(26 * scale);
                    const mx = Number.isFinite(marker.px) ? marker.px : marker.sx;
                    const my = Number.isFinite(marker.py) ? marker.py : marker.sy;
                    const boxes = summary.labelBoxes || [];
                    const others = listed.filter(row => row !== marker && row.visible);
                    const clear = (x, y) => {
                        if (x - 7 < 0 || y - 7 < 0 || x + 7 > canvasEl.width || y + 7 > canvasEl.height) return false;
                        if (boxes.some(box => x + 7 > box.l && x - 7 < box.r && y + 7 > box.t && y - 7 < box.b)) return false;
                        return others.every(row => Math.hypot((Number.isFinite(row.px) ? row.px : row.sx) - x, (Number.isFinite(row.py) ? row.py : row.sy) - y) > (Number(row.radius) || 12) + 11);
                    };
                    const offsets = [[-reach, 0], [0, -reach], [0, reach], [reach, 0], [-reach, -reach], [reach, -reach], [-reach, reach], [reach, reach]];
                    const spot = offsets.find(([dx, dy]) => clear(mx + dx, my + dy)) || [-reach, 0];
                    const cx = mx + spot[0], cy = my + spot[1];
                    const onMarker = crop(mx, my);
                    const control = crop(cx, cy);
                    let sumA = 0, sumB = 0, sumDiff = 0;
                    for (let i = 0; i < onMarker.length; i += 4) {
                        sumA += onMarker[i] + onMarker[i + 1] + onMarker[i + 2];
                        sumB += control[i] + control[i + 1] + control[i + 2];
                        sumDiff += Math.abs(onMarker[i] - control[i]) + Math.abs(onMarker[i + 1] - control[i + 1]) + Math.abs(onMarker[i + 2] - control[i + 2]);
                    }
                    const n = (onMarker.length / 4) * 3;
                    pixel = {
                        marker: { key: marker.key, name: marker.name, sx: Math.round(mx * 10) / 10, sy: Math.round(my * 10) / 10, visible: marker.visible === true, onScreen: marker.onScreen === true, covered: marker.covered === true },
                        control: { sx: Math.round(cx * 10) / 10, sy: Math.round(cy * 10) / 10, offsetX: spot[0], offsetY: spot[1] },
                        meanMarker: Math.round(sumA / n), meanControl: Math.round(sumB / n), meanDiff: Math.round(sumDiff / n)
                    };
                }
            } catch (error) { pixel = { error: String(error?.message || error).slice(0, 140) }; }
            return { summary, pixel };
        };
        // A rest-sharp promotion resizes the canvas between frames, so a probe
        // that lands on that transient sees one blank frame. Wait for the next
        // painted frame and read the summary again with the crop, so the
        // reported view and the probed pixels always come from one frame.
        let out = readOnce();
        for (let attempt = 0; attempt < 10; attempt++) {
            if (!out.pixel || out.pixel.error || (out.pixel.meanMarker || 0) > 0 || (out.pixel.meanControl || 0) > 0) break;
            await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
            await new Promise(resolve => setTimeout(resolve, 140));
            out = readOnce();
        }
        return { summary: out.summary, pixel: out.pixel, ...base() };
    }, String(expectName || ""));
}
// A marker summary is consistent when the counted markers are exactly the
// on-screen rows that no overlay hides and every label plate lies whole inside
// the canvas and clear of every overlay plate.
function auditMarkerSummary(summary) {
    const rows = summary?.markers || [];
    const onScreen = rows.filter(row => row.onScreen === true);
    const covered = onScreen.filter(row => row.covered === true);
    const visible = onScreen.filter(row => row.covered !== true);
    const boxes = summary?.labelBoxes || [];
    const overlays = summary?.overlays || [];
    const w = Number(summary?.viewport?.w) || 0, h = Number(summary?.viewport?.h) || 0;
    const tolerance = 0.25;
    const inside = boxes.filter(box => box.l >= -tolerance && box.t >= -tolerance && box.r <= w + tolerance && box.b <= h + tolerance).length;
    const clear = boxes.filter(box => overlays.every(o => box.r <= o.left + tolerance || box.l >= o.right - tolerance || box.b <= o.top + tolerance || box.t >= o.bottom - tolerance)).length;
    const labels = (summary?.labels || []).length;
    const labelledRows = visible.filter(row => row.label != null).length;
    return {
        painted: rows.length, onScreen: onScreen.length, covered: covered.length, visible: visible.length,
        drawn: summary?.drawn, offscreen: summary?.offscreen, kinds: summary?.kinds, resolved: summary?.resolved,
        labels, labelBoxes: boxes.length, labelledRows, boxesInside: inside, boxesClear: clear, overlays: overlays.length,
        consistent: summary?.drawn === visible.length && summary?.covered === covered.length && summary?.offscreen === rows.length - onScreen.length
            && boxes.length === labels && labelledRows === labels && inside === labels && clear === labels
    };
}
// The visible UI plates that would hide an event card or dialog over the map.
async function readMapOverlayState() {
    return page.evaluate(() => {
        const shown = selector => [...document.querySelectorAll(selector)].some(el => {
            if (el.hidden || el.closest(".hidden")) return false;
            const rect = el.getBoundingClientRect();
            if (rect.width < 2 || rect.height < 2) return false;
            const style = getComputedStyle(el);
            return style.display !== "none" && style.visibility !== "hidden" && Number(style.opacity) >= 0.05;
        });
        return {
            eventCard: shown("#event-notification"),
            realmEvent: shown("#realm-event-modal"),
            bigMessage: shown("#big-message"),
            modal: shown("#command-modal"),
        };
    }).catch(() => ({ eventCard: null, realmEvent: null, bigMessage: null, modal: null }));
}
// Frame a site for a still with real controls only: the Explore deck's GO
// button (which centres the camera on the site) and the visible zoom preset
// button (preset 3 close view by default, preset 1 overview for the sweep
// cluster). Retries when the map has not settled on the site yet.
async function frameSiteOnMap(action, label, attempts = 3, zoomLevel = 3) {
    const overview = zoomLevel === 1;
    const goSelector = `.exploration-region[data-region="${action.regionId}"] .exploration-site[data-site="${action.key.replace(/"/g, "\\\"")}"] [data-command="exploration-travel-site"]`;
    let last = null;
    for (let attempt = 1; attempt <= attempts; attempt++) {
        await openExploreTab();
        let ready = false;
        for (let waitFor = 0; waitFor < 12 && !ready; waitFor++) {
            await scrollPanelTo(`.exploration-region[data-region="${action.regionId}"]`);
            ready = await page.evaluate(sel => Boolean(document.querySelector(sel)), goSelector).catch(() => false);
            if (!ready) await wait(300);
        }
        await closeEvents();
        const clicked = await clickCommand(goSelector, { label: `${label}-go-${attempt}` });
        if (!clicked.ok) { last = { attempt, clicked, ok: false, marks: null, state: null, row: null }; continue; }
        await wait(900);
        // GO centres the camera on the site; confirm the landing before
        // spending the zoom preset and the settle wait on a different view.
        const target = await page.evaluate(async key => {
            const panel = await import("./js/presentation/exploration-panel.js");
            const site = panel.findExplorationSite(key);
            return site ? { x: Number(site.x), y: Number(site.y) } : null;
        }, action.key).catch(() => null);
        const goState = await readState();
        const landed = !target || Math.hypot(goState.center.x - (target.x + 0.5), goState.center.y - (target.y + 0.5)) <= 2.5;
        if (!landed) {
            say("frameSiteOnMap GO did not land on the site", label, JSON.stringify({ attempt, center: goState.center, target }));
            last = { attempt, clicked, settle: null, marks: null, state: goState, row: null, ok: false, landed: false };
            await wait(500);
            continue;
        }
        await focusMap();
        const zoomButton = page.locator(`.zoom-preset[data-zoom-level="${zoomLevel}"]`);
        if (await zoomButton.isVisible().catch(() => false)) await zoomButton.click({ timeout: 8000 }).catch(() => {});
        else await page.keyboard.press(String(zoomLevel));
        await wait(1500);
        const settle = await waitSettled(30000);
        const marks = await readMarkerView(overview ? "" : action.name);
        const st = await readState();
        const row = marks.summary?.markers?.find(entry => entry.name === action.name);
        const ok = overview
            ? Boolean(row && row.onScreen === true && row.covered === false && marks.summary?.band === "overview")
            : Boolean(row && row.visible === true && row.onScreen === true && row.covered === false && row.label && marks.summary?.labels?.includes(action.name));
        last = { attempt, clicked, settle, marks, state: st, row, ok };
        if (last.ok) return last;
        await wait(400);
    }
    return last || { attempt: 0, clicked: null, ok: false, marks: null, state: null, row: null };
}
// Mean ground colour of a clean map band, read from the live canvas through a
// 16x16 scratch downscale. The sampled cells sit in the left-centre band clear
// of the zoom toolbar, the atlas plaque, the legend and the world-map inset,
// so two shots of different landscapes differ by the ground they show.
async function readGroundSignature() {
    return page.evaluate(async () => {
        const canvas = document.querySelector("#canvas");
        if (!canvas || !canvas.width || !canvas.height) return null;
        const n = 16;
        const read = () => {
            const scratch = document.createElement("canvas");
            scratch.width = n; scratch.height = n;
            const sctx = scratch.getContext("2d", { willReadFrequently: true });
            sctx.drawImage(canvas, 0, 0, canvas.width, canvas.height, 0, 0, n, n);
            const data = sctx.getImageData(0, 0, n, n).data;
            let r = 0, g = 0, b = 0, count = 0;
            for (let y = 7; y <= 10; y++) for (let x = 5; x <= 8; x++) {
                const i = (y * n + x) * 4;
                r += data[i]; g += data[i + 1]; b += data[i + 2]; count++;
            }
            return count ? { r: Math.round(r / count), g: Math.round(g / count), b: Math.round(b / count) } : null;
        };
        // A rest-sharp promotion resizes the canvas between frames; a blank
        // frame reads near black, so wait for the next painted frame.
        let out = read();
        for (let attempt = 0; attempt < 10 && (!out || out.r + out.g + out.b < 90); attempt++) {
            await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
            await new Promise(resolve => setTimeout(resolve, 140));
            out = read();
        }
        return out;
    }).catch(() => null);
}
// Landscape variety in real play: every 26-tile cell under explored ground,
// read through the same function the map bake uses, plus region headlines.
async function readLandscapeVariety() {
    return page.evaluate(async () => {
        const { state } = await import("./js/core/state.js");
        const wc = await import("./js/world/world-content.js");
        const exMod = await import("./js/systems/exploration.js");
        const data = await import("./js/world/world-content-data.js");
        const frontier = await import("./js/world/frontier.js");
        const cellTiles = wc.LANDSCAPE_CELL_TILES;
        const regions = Object.values(state.exploration?.regions || {}).filter(region => (Number(region.explored) || 0) > 0);
        if (!regions.length) return null;
        const minRx = Math.min(...regions.map(region => region.rx)), maxRx = Math.max(...regions.map(region => region.rx));
        const minRy = Math.min(...regions.map(region => region.ry)), maxRy = Math.max(...regions.map(region => region.ry));
        const c0x = Math.floor((minRx * 64) / cellTiles), c1x = Math.floor(((maxRx + 1) * 64) / cellTiles);
        const c0y = Math.floor((minRy * 64) / cellTiles), c1y = Math.floor(((maxRy + 1) * 64) / cellTiles);
        const grid = [];
        const counts = new Map();
        let cells = 0;
        for (let cy = c0y; cy <= c1y; cy++) {
            const row = [];
            for (let cx = c0x; cx <= c1x; cx++) {
                // A cell counts as seen when the player has walked any tile of
                // it: the wash of that cell is on explored ground. The label is
                // read at the cell centre, the same anchor the cell wash uses.
                let explored = false;
                const x0 = cx * cellTiles, y0 = cy * cellTiles;
                for (let ty = y0; ty < y0 + cellTiles && !explored; ty++) {
                    for (let tx = x0; tx < x0 + cellTiles; tx++) {
                        if (frontier.frontierInLegacy(tx, ty)) continue;
                        if (exMod.isTileExplored(tx, ty)) { explored = true; break; }
                    }
                }
                let id = null;
                if (explored) {
                    const tx = x0 + 13, ty = y0 + 13;
                    const sample = frontier.sampleFrontier(tx, ty);
                    const variety = wc.landscapeVarietyAt(tx, ty, sample && !sample.legacy && sample.biome !== "water" ? sample : null);
                    if (variety) id = variety.id;
                }
                row.push(id);
                if (id) { counts.set(id, (counts.get(id) || 0) + 1); cells++; }
            }
            grid.push(row);
        }
        const H = grid.length, W = grid[0].length;
        const seen = Array.from({ length: H }, () => new Array(W).fill(false));
        let longest = 0, longestId = null, adjacentPairs = 0;
        for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
            const id = grid[y][x];
            if (!id) continue;
            if (x + 1 < W && grid[y][x + 1] === id) adjacentPairs++;
            if (y + 1 < H && grid[y + 1][x] === id) adjacentPairs++;
            if (seen[y][x]) continue;
            const stack = [[x, y]];
            seen[y][x] = true;
            let size = 0;
            while (stack.length) {
                const [px, py] = stack.pop();
                size++;
                for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
                    const nx = px + dx, ny = py + dy;
                    if (nx < 0 || ny < 0 || nx >= W || ny >= H || seen[ny][nx] || grid[ny][nx] !== id) continue;
                    seen[ny][nx] = true;
                    stack.push([nx, ny]);
                }
            }
            if (size > longest) { longest = size; longestId = id; }
        }
        const all = data.LANDSCAPE_VARIETIES.map(entry => entry.id);
        const regionRows = regions.map(region => ({ id: region.id, landscape: region.landscapeLabel || null, explored: region.explored }));
        const regionLabels = [...new Set(regionRows.map(region => region.landscape).filter(Boolean))];
        return {
            cells, distinct: counts.size, authored: all.length,
            labels: [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([id, count]) => ({ id, label: data.LANDSCAPE_VARIETIES.find(entry => entry.id === id)?.label || id, count })),
            missing: all.filter(id => !counts.has(id)),
            longestRun: { cells: longest, landscape: longestId }, adjacentSamePairs: adjacentPairs,
            regionsExplored: regionRows.length, regionLabels, regionDistinct: regionLabels.length, regions: regionRows,
            rowBand: { x0: c0x, x1: c1x, y0: c0y, y1: c1y }
        };
    });
}
async function fileHash(path) {
    return createHash("sha256").update(await readFile(path)).digest("hex").slice(0, 16);
}
async function readExploration(points = []) {
    return page.evaluate(async ({ points: inputPoints }) => {
        const { state } = await import("./js/core/state.js");
        const ex = await import("./js/systems/exploration.js");
        const wc = await import("./js/world/world-content.js");
        const frontier = await import("./js/world/frontier.js");
        const snap = ex.getExplorationSnapshot();
        // TRAVEL TO REGION lands on the region heart, so the ground at the
        // heart tile is what the player sees first in that region.
        const landingGround = (rx, ry) => {
            try {
                const wx = rx * 64 + 32, wy = ry * 64 + 32;
                const probe = frontier.sampleFrontier(wx, wy);
                if (!probe || probe.legacy || probe.biome === "water") return null;
                const variety = wc.landscapeVarietyAt(wx, wy, probe);
                return variety ? { id: variety.id, label: variety.label, tint: Array.from(variety.tint || []) } : null;
            } catch { return null; }
        };
        const sites = Object.values(state.exploration?.sites || {}).map(site => ({
            key: site.key, id: site.id, regionKey: site.regionKey, kind: site.kind, typeId: site.typeId, label: site.label,
            name: site.name, x: site.x, y: site.y, known: !!site.known, resolved: !!site.resolved, status: site.status,
        }));
        const tierPoints = inputPoints.map(point => ({
            ...point,
            explored: ex.isTileExplored(point.x, point.y),
            regionKey: Math.floor(point.x / 64) + "," + Math.floor(point.y / 64),
            tierHidden: ex.explorationFogTierAt(point.x, point.y, { visible: false }),
            tierView: ex.explorationFogTierAt(point.x, point.y),
        }));
        return {
            totals: { ...snap.totals }, progressPercent: snap.progressPercent, worldContent: snap.worldContent,
            staff: { cartographer: !!snap.staff.cartographer, scout: !!snap.staff.scout },
            regions: snap.regions.map(region => ({
                id: region.id, rx: region.rx, ry: region.ry, name: region.name, explored: region.explored, percent: region.percent,
                status: region.status, tier: region.tier, tierLabel: region.tierLabel,
                charted: !!region.charted, surveyed: !!region.surveyed, scouted: !!region.scouted, observed: !!region.observed,
                farKnown: !!region.farKnown, sitesCharted: !!region.sitesCharted,
                landscapeId: region.landscapeId, landscapeLabel: region.landscapeLabel, ecologyTrait: region.ecologyTrait,
                ground: landingGround(region.rx, region.ry),
                culture: region.culture, kingdom: region.kingdom,
                sites: region.sites.map(site => ({
                    key: site.key, kind: site.kind, typeId: site.typeId, name: site.name, label: site.label,
                    known: !!site.known, resolved: !!site.resolved, canResolve: !!site.canResolve, status: site.status,
                    cost: site.cost || null, reward: site.reward || null, unlock: site.unlock || null,
                })),
            })),
            nearby: snap.nearby.map(target => ({
                key: target.key, rx: target.rx, ry: target.ry, name: target.name, explored: target.explored, status: target.status,
                focus: !!target.focus, activeKinds: target.activeKinds || [], travelDays: target.travelDays,
            })),
            expeditions: snap.expeditions.map(entry => ({ id: entry.id, kind: entry.kind, label: entry.label, regionKey: entry.regionKey, regionName: entry.regionName, remainingDays: entry.remainingDays })),
            routes: {
                known: snap.routes.known.map(route => ({ id: route.id, name: route.name, regionKey: route.regionKey })),
                unknown: snap.routes.unknown.map(route => ({ id: route.id, regionKey: route.regionKey })),
            },
            reports: snap.reports.map(report => ({ kind: report.kind, title: report.title, regionKey: report.regionKey, year: report.year })),
            records: {
                discoveries: snap.records.discoveries.map(row => String(row.name)),
                kingdoms: snap.records.kingdoms.map(row => String(row.name) + " | " + String(row.label)),
                regions: snap.records.regions.map(row => String(row.name) + " | " + String(row.label)),
            },
            unlocks: snap.unlocks.map(unlock => ({ id: unlock.id, label: unlock.label })),
            sites, tierPoints,
            resources: { gold: state.resources.gold, food: state.resources.food, wood: state.resources.wood, stone: state.resources.stone },
            tick: state.tick, year: state.year, exploredCount: state.frontier?.exploredCount, frontierChunks: state.frontier?.chunks?.size,
            log: (state.eventLog || []).slice(0, 80).map(entry => ({ text: String(entry.text || ""), kind: String(entry.kind || ""), tick: entry.tick })),
        };
    }, { points });
}
// Compact digest used for the reload equality check and for settle polling.
function digest(ex) {
    return {
        totals: ex.totals,
        progressPercent: ex.progressPercent,
        staff: ex.staff,
        regions: Object.fromEntries([...ex.regions].sort((a, b) => a.id.localeCompare(b.id)).map(region => [region.id, {
            explored: region.explored, charted: region.charted, surveyed: region.surveyed, scouted: region.scouted, observed: region.observed,
            farKnown: region.farKnown, sitesCharted: region.sitesCharted, landscapeId: region.landscapeId, culture: region.culture, kingdom: region.kingdom,
        }])),
        sites: Object.fromEntries([...ex.sites].sort((a, b) => a.key.localeCompare(b.key)).map(site => [site.key, {
            known: site.known, resolved: site.resolved, status: site.status, typeId: site.typeId, x: site.x, y: site.y,
        }])),
        routesKnown: ex.routes.known.map(route => route.id).sort(),
        reports: ex.reports.map(report => report.kind + ":" + report.title + ":" + (report.regionKey || "")).sort(),
        records: { discoveries: [...ex.records.discoveries].sort(), kingdoms: [...ex.records.kingdoms].sort(), regions: [...ex.records.regions].sort() },
        unlocks: ex.unlocks.map(unlock => unlock.id).sort(),
        tierPoints: ex.tierPoints,
    };
}

// ── player controls ────────────────────────────────────────────────────────
const wait = ms => page.waitForTimeout(ms);
async function closeEvents() {
    const selectors = ["#event-notification-close", "#realm-event-dismiss", "#big-message-close"];
    const anyVisible = () => page.evaluate(list => list.some(selector => {
        const el = document.querySelector(selector);
        return el && el.getClientRects().length > 0 && getComputedStyle(el).visibility !== "hidden" && !el.closest(".hidden");
    }), selectors).catch(() => false);
    for (let round = 0; round < 14; round++) {
        let clicked = false;
        for (const selector of selectors) {
            const control = page.locator(selector + ":visible").first();
            if (await control.isVisible().catch(() => false)) {
                await control.click({ timeout: 2500 }).catch(() => {});
                clicked = true;
                await wait(140);
            }
        }
        if (!clicked) {
            await wait(150);
            if (!(await anyVisible())) break;
        }
    }
    await page.mouse.move(VIEWPORT.width / 2, 60).catch(() => {});
}
// The centre notice queue shows the next card ~240 ms after a dismissal, so a
// single close pass can let the next queued card slide in over the capture.
// Keep dismissing until the stage really reports no notice or dialog card.
async function dismissNotices(rounds = 10) {
    let overlay = await readMapOverlayState();
    for (let round = 0; round < rounds && (overlay.eventCard || overlay.realmEvent || overlay.bigMessage); round++) {
        await closeEvents();
        await wait(420);
        overlay = await readMapOverlayState();
    }
    return overlay;
}
async function screenshot(file) {
    // A player pauses the clock before taking in the map; pausing for the still
    // also keeps a new realm event from sliding over the captured view.
    const wasPaused = await setPaused(true);
    // Pausing shows the action toast ("SIMULATION PAUSED") for under two
    // seconds over the bottom of the map. Let it fade so no still captures it.
    await page.waitForFunction(() => !document.getElementById("action-toast")?.classList.contains("is-visible"), { timeout: 2600 }).catch(() => {});
    await closeEvents();
    await page.evaluate(() => window.scrollTo(0, 0)).catch(() => {});
    await wait(160);
    // Record what sits over the map at the moment of capture, so the proof can
    // assert that no event card or dialog covered a still.
    record.captureOverlays ||= {};
    record.captureOverlays[file] = await dismissNotices();
    // The low-end profile runs the canvas on software raster at 4x CPU
    // throttle; a 90 s ceiling keeps one slow frame from failing a still.
    await page.screenshot({ path: resolve(OUT, file), timeout: 90000 });
    record.screenshots.push(file);
    say("screenshot", file);
    if (!wasPaused) await setPaused(false);
}
async function focusMap() {
    // Use a plain rect read: the canvas can repaint heavily right after a
    // camera jump, and an actionability wait on the element would queue behind
    // those frames at the throttled low-end profile.
    const box = await page.evaluate(() => {
        const canvas = document.querySelector("#canvas");
        if (!canvas) return null;
        const rect = canvas.getBoundingClientRect();
        return { x: rect.x, y: rect.y, width: rect.width, height: rect.height };
    }).catch(() => null);
    if (box && box.width > 0) {
        await page.mouse.click(box.x + box.width * 0.5, box.y + box.height * 0.42).catch(() => {});
    }
    await wait(120);
    await page.evaluate(() => document.activeElement?.blur?.()).catch(() => {});
}
async function pressKeys(key, count, stepMs = 55) {
    for (let i = 0; i < count; i++) {
        await page.keyboard.press(key);
        if (stepMs > 0) await wait(stepMs);
        // The event log keeps only the newest 100 lines, so poll the discovery
        // lines while the player walks instead of only at the end.
        if (i % 5 === 4) await collectDiscoveries();
    }
}
async function setSpeed(speed) {
    const button = page.locator(`#speed-${String(speed).replace(".", "-")}`);
    if (await button.isVisible().catch(() => false)) await button.click({ timeout: 5000 }).catch(() => {});
    await wait(120);
}
async function setPaused(paused) {
    const isPressed = () => page.evaluate(() => document.querySelector("#pause-btn")?.getAttribute("aria-pressed") === "true").catch(() => false);
    if ((await isPressed()) === paused) return true;
    const covered = await page.evaluate(() => {
        const modal = document.querySelector("#command-modal");
        return Boolean(modal && !modal.classList.contains("hidden"));
    }).catch(() => false);
    if (covered) await page.keyboard.press("p");
    else await page.locator("#pause-btn").click({ timeout: 4000 }).catch(() => {});
    await wait(220);
    return (await isPressed()) === paused;
}
// Ground discoveries announce themselves on the event log, which keeps only
// the newest 100 lines. Poll it while the game runs so none are lost.
async function collectDiscoveries() {
    return page.evaluate(async () => {
        const { state } = await import("./js/core/state.js");
        window.__p7discoveries ||= [];
        for (const entry of state.eventLog || []) {
            const text = String(entry.text || "");
            if (text.startsWith("DISCOVERED") && !window.__p7discoveries.includes(text)) window.__p7discoveries.push(text);
        }
        return window.__p7discoveries.slice();
    }).catch(() => []);
}
async function waitSettled(timeout = 45000) {
    const started = Date.now();
    let stable = 0;
    while (Date.now() - started < timeout) {
        await collectDiscoveries();
        const settled = await page.evaluate(async () => {
            const store = await import("./js/world/chunk-store.js");
            const frontier = await import("./js/world/frontier.js");
            const streamer = await import("./js/world/chunk-streamer.js");
            const { state } = await import("./js/core/state.js");
            const stats = store.frontierVisibleBakeStats();
            const snap = streamer.chunkStreamingSnapshot();
            const viewClear = stats.total === 0 || (stats.visible === stats.total && stats.pending === 0);
            return !state.mapPanning && !frontier.frontierSurveyPending() && viewClear && snap.queue === 0 && snap.inFlight === 0 && !snap.localGenerating;
        }).catch(() => false);
        stable = settled ? stable + 1 : 0;
        if (stable >= 2) return { settled: true, ms: Date.now() - started };
        await wait(180);
    }
    return { settled: false, ms: Date.now() - started };
}
async function openExploreTab() {
    await closeEvents();
    const hidden = await page.locator("#command-modal").evaluate(el => el.classList.contains("hidden")).catch(() => true);
    if (hidden) {
        await page.locator("#command-open-btn").click({ timeout: 30000 });
        await wait(280);
    }
    const select = page.locator("#command-tab-select");
    if (await select.isVisible().catch(() => false)) await select.selectOption("explore");
    else await page.locator('[data-command-tab="explore"]').click();
    await page.locator("#command-panel-content .exploration-legend").waitFor({ state: "visible", timeout: 60000 });
    // The charted region cards and site rows hydrate in later parts.
    await page.waitForFunction(() => document.querySelectorAll("#command-panel-content .exploration-site").length > 0, null, { timeout: 60000 }).catch(() => {});
    await wait(350);
}
async function scrollPanelTo(selector) {
    await page.evaluate(sel => {
        const content = document.querySelector("#command-panel-content");
        if (!content) return;
        if (!sel) { content.scrollTop = 0; return; }
        const target = document.querySelector(sel);
        if (!target) return;
        // scrollIntoView forces content-visibility:auto children to lay out so
        // the panel really scrolls to the requested card.
        target.scrollIntoView({ block: "center", inline: "nearest" });
        const cRect = content.getBoundingClientRect();
        const tRect = target.getBoundingClientRect();
        if (tRect.top < cRect.top + 8 || tRect.top > cRect.bottom - 120) content.scrollTop += (tRect.top - cRect.top) - 16;
    }, selector);
    await wait(500);
}
async function closePanel() {
    const modal = page.locator("#command-modal");
    if (!(await modal.evaluate(el => el.classList.contains("hidden")).catch(() => true))) {
        const close = page.locator("#command-close");
        if (await close.isVisible().catch(() => false)) await close.click({ timeout: 5000 }).catch(() => {});
        else await page.keyboard.press("Escape");
        await wait(300);
    }
}
// Click a visible command button only when it is the element at its own centre.
// The Explore deck renders in stages and the toast can slide over the lower
// cards, so a click sent too early would land on the panel and be lost.
async function clickCommand(selector, { label = selector, attempts = 32 } = {}) {
    const locator = page.locator(selector).first();
    try {
        // Deep deck rows live inside content-visibility:auto blocks, so scroll
        // them into view before waiting for a visible box.
        await locator.waitFor({ state: "attached", timeout: 30000 });
        await locator.scrollIntoViewIfNeeded({ timeout: 15000 }).catch(() => {});
        await locator.waitFor({ state: "visible", timeout: 8000 }).catch(() => {});
        for (let attempt = 0; attempt < attempts; attempt++) {
            const state = await page.evaluate(sel => {
                const el = document.querySelector(sel);
                if (!el) return { ready: false, reason: "missing" };
                if (el.disabled) return { ready: false, reason: "disabled" };
                const rect = el.getBoundingClientRect();
                if (!rect.width || !rect.height) return { ready: false, reason: "no-box" };
                const hit = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2);
                return { ready: hit === el || el.contains(hit), reason: hit ? (hit.id || String(hit.className || hit.tagName)).slice(0, 60) : "none", text: String(el.textContent || "").trim().slice(0, 40) };
            }, selector).catch(error => ({ ready: false, reason: String(error).slice(0, 80) }));
            if (state.ready) {
                await locator.click({ timeout: 15000 });
                return { ok: true, text: state.text || "" };
            }
            await wait(250);
        }
        say("clickCommand not clickable", label, selector);
        return { ok: false, reason: "not-clickable" };
    } catch (error) {
        say("clickCommand failed", label, String(error?.message || error).slice(0, 160));
        return { ok: false, reason: String(error?.message || error).slice(0, 160) };
    }
}
async function ensureResources(minGold, minFood, label) {
    await setPaused(false);
    let state = await readState();
    if (state.resources.gold >= minGold && state.resources.food >= minFood) return { waitedMs: 0, ...state.resources };
    say(`waiting at 4x for resources (${label}): have ${state.resources.gold}g/${state.resources.food}f, need ${minGold}g/${minFood}f`);
    await setSpeed(4);
    const started = Date.now();
    while (Date.now() - started < 120000) {
        await wait(600);
        state = await readState();
        if (state.resources.gold >= minGold && state.resources.food >= minFood) break;
    }
    await setSpeed(1);
    await closeEvents();
    return { waitedMs: Date.now() - started, ...state.resources };
}
// Let the daily exploration sync finish charting and ground checks: the panel
// snapshot then stays identical across polls while days pass at 4x speed.
async function settleExploration(label, timeout = 90000) {
    await ensureResources(0, 0, label);
    await setSpeed(4);
    const started = Date.now();
    let last = null, stable = 0;
    while (Date.now() - started < timeout) {
        await wait(400);
        await collectDiscoveries();
        const ex = await readExploration();
        const current = JSON.stringify({
            explored: ex.totals.exploredTiles, frontier: ex.totals.frontierTiles, known: ex.totals.wondersKnown + "/" + ex.totals.tracesKnown + "/" + ex.totals.settlementsKnown,
            sites: ex.sites.map(site => site.key + (site.known ? "1" : "0") + (site.resolved ? "1" : "0")).join(","),
            regions: ex.regions.map(region => region.id + ":" + region.explored + ":" + region.sitesCharted + ":" + region.charted + ":" + region.scouted + ":" + region.observed).join(","),
            reports: ex.reports.length, routes: ex.routes.known.length, unlocks: ex.unlocks.length, expeditions: ex.expeditions.length,
        });
        if (current === last && ex.expeditions.length === 0) stable += 1; else stable = 0;
        last = current;
        if (stable >= 5) break;
    }
    await setSpeed(1);
    await closeEvents();
    say(`settled exploration (${label}) in ${Date.now() - started} ms`);
    await waitSettled(20000);
}

// ── start the realm through the visible start screen ───────────────────────
async function startRealm() {
    await page.locator("#start-screen").waitFor({ state: "visible", timeout: 90000 });
    await page.locator("#start-settings-btn").click();
    await page.locator("#settings-modal").waitFor({ state: "visible", timeout: 8000 });
    await page.locator("#settings-render-scale").selectOption("70");
    await page.locator("#settings-close").click();
    await page.locator("#settings-modal").waitFor({ state: "hidden", timeout: 8000 });
    await page.mouse.move(VIEWPORT.width / 2, VIEWPORT.height / 2);
    await page.locator("#world-seed-input").fill(String(SEED));
    await page.locator("#player-name-input").fill("Pathfinder");
    await page.locator("#start-new-game-btn").click({ noWaitAfter: true, timeout: 120000 });
    await page.locator("#start-screen").waitFor({ state: "hidden", timeout: 120000 });
    const boot = Date.now();
    while (Date.now() - boot < 120000) {
        const started = await page.evaluate(() => document.querySelector("#start-screen")?.classList.contains("hidden") === true
            && typeof window !== "undefined").catch(() => false);
        const ready = await page.evaluate(async () => { const { state } = await import("./js/core/state.js"); return state.hasStarted === true; }).catch(() => false);
        if (started && ready) break;
        await wait(250);
    }
    await wait(1500);
    await waitSettled(30000);
    await closeEvents();
}

// ── main ───────────────────────────────────────────────────────────────────
try {
    await page.goto(baseUrl + "/", { waitUntil: "domcontentloaded", timeout: 90000 });
    await startRealm();
    record.settings = await page.evaluate(async () => {
        const { state } = await import("./js/core/state.js");
        return { renderScale: state.renderScale, frameLimit: state.frameLimit, forestPerformance: state.forestPerformance, forestMapView: state.forestMapView, zoom: state.zoom };
    });
    let state = await readState();
    record.world = { seed: state.seed, w: state.W, h: state.H };
    say("realm started", JSON.stringify({ world: record.world, settings: record.settings, resources: state.resources, center: state.center }));
    check(state.seed === SEED, `realm seed is ${state.seed}, expected ${SEED}`);
    check(record.settings.renderScale <= 1.05, "low-end render scale setting was not applied: " + record.settings.renderScale);

    await startProbe();
    await setPhase("start-idle");
    await wait(1200);
    // Dismiss any opening realm event card before the sweep: the overview still
    // must show the map, not an event card over it.
    await closeEvents();

    // 1. Zoom out to the survey overview and sweep a wide frontier area with
    //    the visible keyboard pan keys so the trail expands a real region map.
    await focusMap();
    await page.keyboard.press("1");
    await wait(1400);
    await waitSettled(30000);
    const sweepStart = await readState();
    await setPhase("sweep");
    const sweepStarted = Date.now();
    let pressed = 0;
    for (let row = 0; row < SWEEP_ROWS; row++) {
        await focusMap();
        await pressKeys("d", SWEEP_ROW_PRESSES, 70);
        pressed += SWEEP_ROW_PRESSES;
        if (row < SWEEP_ROWS - 1) {
            await pressKeys("s", SWEEP_DROP_PRESSES, 70);
            pressed += SWEEP_DROP_PRESSES;
            await pressKeys("a", SWEEP_ROW_PRESSES, 70);
            pressed += SWEEP_ROW_PRESSES;
            await focusMap();
        }
        await wait(260);
    }
    const sweepEnd = await readState();
    const settledAfterSweep = await waitSettled(45000);
    record.sweep = {
        rows: SWEEP_ROWS, rowPresses: SWEEP_ROW_PRESSES, dropPresses: SWEEP_DROP_PRESSES, presses: pressed,
        durationMs: Date.now() - sweepStarted, settled: settledAfterSweep,
        startCenter: sweepStart.center, endCenter: sweepEnd.center, zoom: sweepEnd.zoom, cellPx: sweepEnd.cellPx,
        distanceTiles: Math.round(Math.hypot(sweepEnd.center.x - sweepStart.center.x, sweepEnd.center.y - sweepStart.center.y)),
        exploredAfter: sweepEnd.explored, frontierChunks: sweepEnd.frontierChunks,
    };
    say("sweep done", JSON.stringify(record.sweep));

    // Let the survey pass chart every walked region and run the ground checks.
    await settleExploration("after-sweep");
    await closeEvents();

    // Overview and landscape marker evidence at the real zoom presets the
    // player uses (key 1 = 0.1764, key 2 = 0.294). Below 24 px per tile the
    // old pass drew nothing; every band must now draw the known sites in view.
    await setPhase("overview-markers");
    await focusMap();
    await page.keyboard.press("1");
    await wait(1400);
    await waitSettled(30000);
    record.landscapeVariety = await readLandscapeVariety();
    const variety = record.landscapeVariety;
    say("landscape variety", JSON.stringify({ cells: variety?.cells, distinct: variety?.distinct, longestRun: variety?.longestRun, adjacentSamePairs: variety?.adjacentSamePairs, regionDistinct: variety?.regionDistinct, regionLabels: variety?.regionLabels, labels: variety?.labels.map(entry => entry.id + ":" + entry.count) }));
    check(Boolean(variety) && variety.cells >= 30, "the sweep must expose enough explored landscape cells, got " + variety?.cells);
    check(Boolean(variety) && variety.distinct >= 15, "explored ground must show a clear majority of the " + variety?.authored + " authored landscapes, got " + variety?.distinct + ": " + JSON.stringify(variety?.labels.map(entry => entry.id)));
    check(Boolean(variety) && variety.longestRun.cells <= 2, "no landscape label may form a long contiguous run, longest " + JSON.stringify(variety?.longestRun));
    check(Boolean(variety) && variety.adjacentSamePairs <= Math.max(3, Math.round(variety.cells * 0.08)), "adjacent landscape cells rarely repeat a label, got " + variety?.adjacentSamePairs + " pairs among " + variety?.cells + " cells");
    check(Boolean(variety) && variety.regionDistinct >= 8, "the swept regions must show a varied run of headlines, got " + variety?.regionDistinct + ": " + JSON.stringify(variety?.regionLabels));
    record.overviewMarkers = await readMarkerView();
    let overviewSummary = record.overviewMarkers.summary;
    let overviewAudit = auditMarkerSummary(overviewSummary);
    let overviewOverlay = await dismissNotices();
    record.overviewMarkers.overlay = overviewOverlay;
    // The sweep's end camera sits wherever the last pan key left it, and the
    // known sites around it grow with the days that pass. Step the map with
    // the real pan keys until the busiest cluster of known sites sits in the
    // middle of the view, so still 01 always centres a real cluster of
    // wonders, traces and settlements instead of an empty corner.
    const overviewShowsAllKinds = summary => {
        const kinds = summary?.kinds || {};
        return (kinds.wonder || 0) >= 1 && (kinds.trace || 0) >= 1 && (kinds.settlement || 0) >= 1 && (summary?.drawn || 0) >= 3;
    };
    record.overviewFrame = null;
    if (!overviewShowsAllKinds(overviewSummary)) {
        const knownSites = await page.evaluate(async () => {
            const { state } = await import("./js/core/state.js");
            return Object.values(state.exploration?.sites || {}).filter(site => site.known)
                .map(site => ({ key: site.key, name: site.name, kind: site.kind, regionKey: site.regionKey, x: site.x, y: site.y }));
        }).catch(() => []);
        const candidates = knownSites.map(centre => {
            const near = knownSites.filter(site => Math.abs(site.x - centre.x) <= 10 && Math.abs(site.y - centre.y) <= 7);
            const kinds = new Set(near.map(site => site.kind));
            return { centre, kinds: kinds.size, near: near.length, score: kinds.size * 100 + near.length };
        }).sort((a, b) => (b.score - a.score) || String(a.centre.key).localeCompare(String(b.centre.key)));
        record.overviewFrame = {
            known: knownSites.length,
            candidates: candidates.slice(0, 4).map(item => ({ name: item.centre.name, kind: item.centre.kind, kinds: item.kinds, near: item.near })),
            attempts: []
        };
        for (const candidate of candidates.slice(0, 3)) {
            if (candidate.kinds < 2) break;
            // A pan press moves the camera 96 pixels; readState.cellPx is the
            // tile size in camera pixels at the current zoom. Round to whole
            // presses and re-read the camera for up to three rounds.
            for (let round = 0; round < 3; round++) {
                const st = await readState();
                const px = Math.round(((candidate.centre.x + 0.5) - st.center.x) * st.cellPx / 96);
                const py = Math.round(((candidate.centre.y + 0.5) - st.center.y) * st.cellPx / 96);
                if (px === 0 && py === 0) break;
                await focusMap();
                if (px !== 0) await pressKeys(px > 0 ? "d" : "a", Math.min(14, Math.abs(px)), 80);
                if (py !== 0) await pressKeys(py > 0 ? "s" : "w", Math.min(14, Math.abs(py)), 80);
                await wait(700);
                await closeEvents();
                await waitSettled(30000);
            }
            // Crossing new tiles charts sites and raises discovery notices that
            // slide an event card over the map; dismiss it before reading.
            await closeEvents();
            await wait(250);
            record.overviewMarkers = await readMarkerView();
            const framedOverlay = await dismissNotices();
            record.overviewMarkers.overlay = framedOverlay;
            overviewSummary = record.overviewMarkers.summary;
            overviewAudit = auditMarkerSummary(overviewSummary);
            overviewOverlay = record.overviewMarkers.overlay;
            const centred = await readState();
            record.overviewFrame.attempts.push({
                name: candidate.centre.name, kind: candidate.centre.kind, clusterKinds: candidate.kinds, clusterNear: candidate.near,
                band: overviewSummary?.band || null, drawn: overviewSummary?.drawn ?? null, kinds: overviewSummary?.kinds || null,
                centre: centred.center,
                views: (overviewSummary?.markers || []).slice(0, 10).map(row => ({ name: row.name, kind: row.kind, px: row.px, py: row.py, onScreen: row.onScreen, covered: row.covered }))
            });
            if (overviewShowsAllKinds(overviewSummary) && overviewSummary?.band === "overview") break;
        }
    }
    say("overview markers", JSON.stringify({ band: overviewSummary?.band, cellPx: overviewSummary?.cellPx, drawn: overviewSummary?.drawn, painted: overviewSummary?.painted, offscreen: overviewSummary?.offscreen, covered: overviewSummary?.covered, kinds: overviewSummary?.kinds, resolved: overviewSummary?.resolved, labels: overviewSummary?.labels, frame: record.overviewFrame, rows: (overviewSummary?.markers || []).map(row => ({ name: row.name, kind: row.kind, px: row.px, py: row.py, onScreen: row.onScreen, covered: row.covered, label: row.label })), audit: overviewAudit, overlay: overviewOverlay, pixel: record.overviewMarkers.pixel, terrainMode: record.overviewMarkers.terrainMode }));
    check(overviewSummary?.band === "overview", "the sweep must end on the overview zoom band, got " + JSON.stringify(overviewSummary?.band));
    check(overviewOverlay.eventCard === false && overviewOverlay.realmEvent === false && overviewOverlay.bigMessage === false && overviewOverlay.modal === false, "the overview sweep still 01 must show the map with no event card or dialog covering it: " + JSON.stringify(overviewOverlay));
    check(overviewAudit.consistent, "the overview marker summary must count only markers whole inside the visible viewport and clear of overlay plates, with every label plate inside the canvas and clear of overlays: " + JSON.stringify(overviewAudit));
    check((overviewSummary?.drawn || 0) >= 3, "overview zoom must show at least three known sites on screen and uncovered, got " + overviewSummary?.drawn);
    check((overviewSummary?.kinds?.wonder || 0) >= 1 && (overviewSummary?.kinds?.trace || 0) >= 1 && (overviewSummary?.kinds?.settlement || 0) >= 1, "overview zoom must show all three marker kinds on screen and uncovered, got " + JSON.stringify(overviewSummary?.kinds));
    check((overviewSummary?.labels?.length || 0) >= 1 && overviewAudit.boxesInside === overviewAudit.labels && overviewAudit.boxesClear === overviewAudit.labels, "overview zoom must name the nearest sites with plates that are unclipped and unobstructed, got " + JSON.stringify(overviewSummary?.labels));
    if (record.overviewMarkers.terrainMode === "canvas") {
        check((record.overviewMarkers.pixel?.meanDiff || 0) >= 12 && record.overviewMarkers.pixel?.marker?.visible === true, "the overview marker pixel probe must differ from the control pixel on an on-screen marker: " + JSON.stringify(record.overviewMarkers.pixel));
    }
    await screenshot("01-sweep-overview.png");
    const overviewAtCapture = record.captureOverlays?.["01-sweep-overview.png"] || null;
    check(overviewAtCapture?.eventCard === false && overviewAtCapture?.realmEvent === false && overviewAtCapture?.bigMessage === false && overviewAtCapture?.modal === false, "still 01 must be captured with the map showing and no event card or dialog over it: " + JSON.stringify(overviewAtCapture));
    await focusMap();
    await page.keyboard.press("2");
    await wait(1600);
    await waitSettled(30000);
    record.landscapeMarkers = await readMarkerView();
    const landscapeSummary = record.landscapeMarkers.summary;
    const landscapeAudit = auditMarkerSummary(landscapeSummary);
    record.landscapeMarkers.overlay = await dismissNotices();
    say("landscape markers", JSON.stringify({ band: landscapeSummary?.band, cellPx: landscapeSummary?.cellPx, drawn: landscapeSummary?.drawn, painted: landscapeSummary?.painted, offscreen: landscapeSummary?.offscreen, covered: landscapeSummary?.covered, kinds: landscapeSummary?.kinds, labels: landscapeSummary?.labels, audit: landscapeAudit, pixel: record.landscapeMarkers.pixel }));
    check(landscapeSummary?.band === "landscape", "key 2 must land on the landscape zoom band, got " + JSON.stringify(landscapeSummary?.band));
    check(landscapeAudit.consistent, "the landscape marker summary must count only markers whole inside the visible viewport and clear of overlay plates, with every label plate inside the canvas and clear of overlays: " + JSON.stringify(landscapeAudit));
    check((landscapeSummary?.drawn || 0) >= 2, "landscape zoom must show more than one known site on screen and uncovered, got " + landscapeSummary?.drawn);
    check((landscapeSummary?.labels?.length || 0) >= 2 && landscapeAudit.boxesInside === landscapeAudit.labels && landscapeAudit.boxesClear === landscapeAudit.labels, "landscape zoom must name at least two on-screen sites with plates that are unclipped and unobstructed, got " + JSON.stringify(landscapeSummary?.labels));
    if (record.landscapeMarkers.terrainMode === "canvas") {
        check((record.landscapeMarkers.pixel?.meanDiff || 0) >= 12 && record.landscapeMarkers.pixel?.marker?.visible === true, "the landscape marker pixel probe must differ from the control pixel on an on-screen marker: " + JSON.stringify(record.landscapeMarkers.pixel));
    }
    await screenshot("01b-sweep-landscape-markers.png");
    await focusMap();
    await page.keyboard.press("1");
    await wait(1200);
    await setPhase("explore-panel");
    const openedStarted = Date.now();
    await openExploreTab();
    record.domPanel = { openMs: Date.now() - openedStarted };
    await scrollPanelTo(null);
    await screenshot("02-explore-panel-top.png");
    // Off-screen panel chunks use content-visibility:auto, so innerText leaves
    // them out. Keep the visible text at the front and append the DOM text so
    // the deck below the fold (CHARTED REGIONS) can be asserted before scrolling.
    const panelTop = await page.evaluate(() => {
        const content = document.querySelector("#command-panel-content");
        return content ? content.innerText + "\n" + content.textContent : "";
    }).catch(() => "");
    record.domPanel.topText = panelTop.slice(0, 2600);
    check(/WORLD SURVEY & EXPLORATION/.test(panelTop), "the Explore tab must open on the WORLD SURVEY & EXPLORATION section");
    check(/KNOWLEDGE & FOG TIERS/.test(panelTop), "the six-tier fog legend must be visible near the top of the Explore tab");
    check(/CHARTED REGIONS/.test(panelTop) || /WORLD SURVEY & EXPLORATION/.test(panelTop.slice(0, 400)), "the Explore tab must title the Prompt 7 survey at the top");
    const panelDom = await page.evaluate(() => {
        const content = document.querySelector("#command-panel-content");
        const intro = content?.querySelector(".command-panel-intro h3");
        return {
            firstIntro: intro ? intro.innerText : null,
            legends: [...document.querySelectorAll(".exploration-legend__row")].map(row => row.dataset.tier + ":" + row.querySelector("b")?.innerText),
            summary: content?.querySelector(".exploration-summary")?.innerText || "",
            markerKey: content?.querySelector(".exploration-marker-key")?.innerText || "",
            targets: [...document.querySelectorAll(".exploration-target")].map(row => row.dataset.region),
        };
    });
    record.domPanel.firstIntro = panelDom.firstIntro;
    record.domPanel.legends = panelDom.legends;
    record.domPanel.summary = panelDom.summary;
    record.domPanel.markerKey = panelDom.markerKey;
    check(panelDom.firstIntro === "Royal expeditions", "Explore tab keeps the landmark intro first, got " + JSON.stringify(panelDom.firstIntro));
    check(panelDom.legends.length === 6, "the Explore deck must list six knowledge tiers: " + JSON.stringify(panelDom.legends));
    check(/EXPLORED TILES/.test(panelDom.summary) && /SURVEY PROGRESS/.test(panelDom.summary), "the survey summary must show explored tiles and progress");

    let ex = await readExploration();
    record.explorationAfterSweep = {
        totals: ex.totals, progressPercent: ex.progressPercent,
        regions: ex.regions.map(region => ({ id: region.id, name: region.name, explored: region.explored, percent: region.percent, status: region.status, tier: region.tier, landscape: region.landscapeLabel, culture: region.culture, kingdom: region.kingdom, sites: region.sites.length })),
        sitesKnown: ex.sites.filter(site => site.known).length, sitesTotal: ex.sites.length,
        knownByKind: {
            wonder: [...new Set(ex.sites.filter(site => site.known && site.kind === "wonder").map(site => site.typeId))],
            trace: [...new Set(ex.sites.filter(site => site.known && site.kind === "trace").map(site => site.typeId))],
            settlement: [...new Set(ex.sites.filter(site => site.known && site.kind === "settlement").map(site => site.typeId))],
        },
        landscapes: [...new Set(ex.regions.filter(region => region.explored > 0 && region.landscapeLabel).map(region => region.landscapeLabel))],
        cultures: [...new Set(ex.regions.filter(region => region.culture).map(region => region.culture))],
        reports: ex.reports.slice(0, 8), logDiscoveries: (await collectDiscoveries()).slice(0, 8),
        routes: { known: ex.routes.known.length, unknown: ex.routes.unknown.length },
    };
    say("exploration after sweep", JSON.stringify({ totals: ex.totals, progress: ex.progressPercent, regions: ex.regions.length, known: record.explorationAfterSweep.sitesKnown, of: ex.sites.length, knownByKind: record.explorationAfterSweep.knownByKind, landscapes: record.explorationAfterSweep.landscapes }));
    check(ex.progressPercent >= 10, `the sweep must move the royal survey bar, got ${ex.progressPercent}%`);
    check(ex.regions.filter(region => region.explored > 0).length >= 6, "the sweep must enter at least 6 regions, got " + ex.regions.filter(region => region.explored > 0).length);
    check(record.explorationAfterSweep.landscapes.length >= 8, "the sweep must cross at least 8 different regional landscape headlines: " + JSON.stringify(record.explorationAfterSweep.landscapes));
    check(record.explorationAfterSweep.cultures.length >= 2, "the swept regions must show different cultures: " + JSON.stringify(record.explorationAfterSweep.cultures));
    const knownTypes = record.explorationAfterSweep.knownByKind;
    check(knownTypes.wonder.length >= 2, "ground discovery must reveal at least 2 different wonder types: " + JSON.stringify(knownTypes.wonder));
    check(knownTypes.trace.length >= 3, "ground discovery must reveal at least 3 different trace types: " + JSON.stringify(knownTypes.trace));
    check(knownTypes.settlement.length >= 2, "ground discovery must reveal at least 2 different settlement types: " + JSON.stringify(knownTypes.settlement));
    check(record.explorationAfterSweep.logDiscoveries.length >= 3, "walking onto sites must write DISCOVERED lines to the event log: " + JSON.stringify(record.explorationAfterSweep.logDiscoveries));
    check(ex.reports.length >= 3, "discoveries must write reports, got " + ex.reports.length);

    // 2. Read the charted region cards the player sees, then resolve one site
    //    of each kind with the visible STUDY / EXPLORE / CONTACT buttons.
    await scrollPanelTo(".exploration-regions");
    await screenshot("03-explore-charted-regions.png");
    const cardsDom = await page.evaluate(() => [...document.querySelectorAll(".exploration-region")].map(card => ({
        region: card.dataset.region, tier: card.dataset.tier,
        header: card.querySelector(".exploration-region__head")?.innerText.replace(/\n/g, " | "),
        meta: card.querySelector(".exploration-region__meta")?.innerText,
        pct: card.querySelector(".exploration-region__pct")?.innerText,
        sites: [...card.querySelectorAll(".exploration-site")].map(row => ({
            site: row.dataset.site, kind: row.dataset.kind,
            text: row.querySelector(".exploration-site__main")?.innerText.replace(/\n/g, " | "),
            actionCommand: row.querySelector(".exploration-btn[data-command^=\"exploration-\"]")?.dataset.command || null,
            actionDisabled: row.querySelector(".exploration-btn[data-command^=\"exploration-\"]")?.disabled ?? null,
        })),
    })));
    record.domPanel.cards = cardsDom;
    say("region cards", cardsDom.length, JSON.stringify(cardsDom.slice(0, 3)).slice(0, 900));

    const kindCommands = { wonder: "exploration-study", trace: "exploration-explore", settlement: "exploration-contact" };
    const kindCosts = { wonder: { gold: 12, food: 0 }, trace: { gold: 6, food: 8 }, settlement: { gold: 10, food: 0 } };
    const resolvedKeys = new Set();
    for (const kind of ["wonder", "trace", "settlement"]) {
        await setPhase("site-" + kind);
        const command = kindCommands[kind];
        const exNow = await readExploration();
        // Only the first twelve region cards are rendered in the Explore deck.
        const candidates = exNow.regions.slice(0, 12).flatMap(region => region.sites.filter(site => site.kind === kind && site.known && !site.resolved && !resolvedKeys.has(site.key)).map(site => ({ ...site, regionId: region.id })));
        if (!candidates.length) {
            check(false, `no known unresolved ${kind} is offered in the Explore deck`);
            continue;
        }
        const target = candidates[0];
        const selector = `.exploration-region[data-region="${target.regionId}"] .exploration-site[data-site="${target.key.replace(/"/g, "\\\"")}"] [data-command="${command}"]:not([disabled])`;
        const needs = kindCosts[kind];
        const ensured = await ensureResources(needs.gold + 1, needs.food + 1, kind);
        if (ensured.waitedMs) await openExploreTab();
        // Pause the clock so the reward minus cost lands on an exact resource delta.
        await setPaused(true);
        const before = await readExploration();
        const goldBefore = before.resources.gold, foodBefore = before.resources.food;
        const unlocksBefore = before.unlocks.length, routesBefore = before.routes.known.length, reportsBefore = before.reports.length;
        const recordBefore = before.records.discoveries.includes(target.name) || before.records.kingdoms.some(row => row.startsWith((target.name || "").split(" of ")[0]));
        const button = page.locator(selector).first();
        const buttonCount = await button.count();
        if (!buttonCount) {
            // The region card may sit beyond the two hydrated slices; travel is not needed for the action, scroll to the region first.
            await scrollPanelTo(`.exploration-region[data-region="${target.regionId}"]`);
        }
        await button.scrollIntoViewIfNeeded({ timeout: 15000 }).catch(() => {});
        await wait(200);
        await closeEvents();
        await button.click({ timeout: 15000 });
        const waitedStarted = Date.now();
        let after = null, clicked = false;
        while (Date.now() - waitedStarted < 45000) {
            await wait(350);
            after = await readExploration();
            const site = after.sites.find(entry => entry.key === target.key);
            if (site?.resolved) { clicked = true; break; }
        }
        const toast = (await page.locator("#action-toast").innerText().catch(() => "")).trim();
        check(clicked, `${kind} action did not resolve ${target.name} (${target.key})`);
        if (!clicked) continue;
        resolvedKeys.add(target.key);
        const afterSite = after.sites.find(entry => entry.key === target.key);
        const reward = target.reward || {};
        const goldDelta = after.resources.gold - goldBefore;
        const foodDelta = after.resources.food - foodBefore;
        const action = {
            kind, key: target.key, typeId: target.typeId, name: target.name, regionKey: target.regionKey, regionId: target.regionId,
            toast, command,
            resourcesBefore: { gold: goldBefore, food: foodBefore }, resourcesAfter: { ...after.resources },
            reward, cost: target.cost, goldDelta, foodDelta,
            unlocksBefore, unlocksAfter: after.unlocks.length, newUnlocks: after.unlocks.filter(unlock => !before.unlocks.some(old => old.id === unlock.id)),
            routesBefore, routesAfter: after.routes.known.length, newRoutes: after.routes.known.filter(route => !before.routes.known.some(old => old.id === route.id)),
            reportsBefore, reportsAfter: after.reports.length, newReports: after.reports.slice(0, 3),
            discoveries: after.records.discoveries.slice(0, 4), kingdoms: after.records.kingdoms.slice(0, 3),
            resolved: afterSite.resolved, status: afterSite.status,
            knownAfter: after.totals.wondersStudied + "/" + after.totals.tracesExplored + "/" + after.totals.settlementsContacted,
            recordBefore,
        };
        // The reward is paid with the same click; the net change must equal reward minus the shown cost.
        const expectGold = (reward.gold || 0) - (target.cost?.gold ?? kindCosts[kind].gold);
        const expectFood = (reward.food || 0) - (target.cost?.food ?? kindCosts[kind].food);
        if (after.tick === before.tick) {
            check(goldDelta === expectGold, `${kind} gold delta ${goldDelta} does not match reward-cost ${expectGold} for ${target.name}`);
            check(foodDelta === expectFood, `${kind} food delta ${foodDelta} does not match reward-cost ${expectFood} for ${target.name}`);
        }
        const freshReport = after.reports.find(report => !before.reports.some(old => old.title === report.title && old.kind === report.kind && old.regionKey === report.regionKey));
        action.report = freshReport || after.reports[0] || null;
        check(action.newUnlocks.length >= 1, `${kind} ${target.name} must grant a permanent unlock`);
        check(Boolean(action.report) && String(action.report.title).includes(target.name), `${kind} ${target.name} must write its own report, newest: ` + JSON.stringify(after.reports[0]));
        check(toast.length > 0, `${kind} action must show a visible toast`);
        if (kind === "settlement") {
            check(after.routes.known.length > routesBefore, "contacting a settlement must open a known trade route");
            check(after.records.kingdoms.length >= 1, "contacting a settlement must record a kingdom/culture");
        }
        await setPaused(false);
        record.siteActions.push(action);
        say("site action", JSON.stringify({ kind, typeId: target.typeId, name: target.name, toast, goldDelta, foodDelta, newUnlocks: action.newUnlocks.map(unlock => unlock.label), routes: action.newRoutes.length, report: action.report?.title }));
        // Visible resolved state in the deck: scroll the site ROW itself to the
        // middle of the panel (scrolling to the region card alone left the row
        // below the fold, so the settlement still duplicated the trace frame)
        // and prove the row sits inside the visible panel on screen.
        await setPhase("explore-panel");
        await openExploreTab();
        const rowSelector = `.exploration-region[data-region="${target.regionId}"] .exploration-site[data-site="${target.key.replace(/"/g, "\\\"")}"]`;
        await scrollPanelTo(`.exploration-region[data-region="${target.regionId}"]`);
        for (let attempt = 0; attempt < 24; attempt++) {
            if (await page.evaluate(sel => Boolean(document.querySelector(sel)), rowSelector).catch(() => false)) break;
            await wait(300);
        }
        await scrollPanelTo(rowSelector);
        const rowDom = await page.evaluate(({ row, region }) => {
            const content = document.querySelector("#command-panel-content");
            const el = document.querySelector(row);
            if (!content || !el) return { text: "", inView: false, selector: row };
            const cRect = content.getBoundingClientRect(), rRect = el.getBoundingClientRect();
            const head = content.querySelector(`.exploration-region[data-region="${region}"] .exploration-region__head`);
            return {
                text: (el.innerText || "").replace(/\n+/g, " | ").slice(0, 320),
                inView: rRect.height > 0 && rRect.top >= cRect.top - 1 && rRect.bottom <= cRect.bottom + 1 && rRect.bottom > 0 && rRect.top < window.innerHeight,
                rowTop: Math.round(rRect.top), rowBottom: Math.round(rRect.bottom), panelTop: Math.round(cRect.top), panelBottom: Math.round(cRect.bottom),
                regionHeader: head ? (head.innerText || "").replace(/\n+/g, " | ").slice(0, 160) : ""
            };
        }, { row: rowSelector, region: target.regionId });
        action.domCard = rowDom.text;
        action.rowView = rowDom;
        const shotFile = `04-resolved-${kind}-${target.typeId}.png`;
        await screenshot(shotFile);
        action.shot = { file: shotFile, hash: await fileHash(resolve(OUT, shotFile)) };
        check(rowDom.inView === true, `${kind} resolution still ${shotFile} must show the resolved site row inside the panel: ` + JSON.stringify(rowDom));
        check(/STUDIED|EXPLORED|CONTACTED|RESOLVED/i.test(rowDom.text), `${kind} card must show its resolved state, got: ${rowDom.text}`);
        say("resolved still", JSON.stringify({ file: shotFile, hash: action.shot.hash, inView: rowDom.inView, text: rowDom.text.slice(0, 140) }));
    }

    // The three resolution stills must be three different frames: the trace,
    // wonder and settlement rows sit in different cards with different text.
    const traceShot = record.siteActions.find(action => action.kind === "trace")?.shot || null;
    for (const action of record.siteActions) {
        if (action.kind === "trace" || !traceShot || !action.shot) continue;
        check(action.shot.hash !== traceShot.hash, `${action.kind} resolution still ${action.shot.file} must not duplicate the trace frame (${traceShot.file})`);
    }

    // 3. Travel to discoveries with the visible GO button and capture what the
    //    player sees at close zoom: distinct glyphs, labels and resolved rings.
    await setPhase("travel-shots");
    const siteShots = [];
    for (const action of record.siteActions) {
        await openExploreTab();
        await scrollPanelTo(`.exploration-region[data-region="${action.regionId}"]`);
        const goSelector = `.exploration-region[data-region="${action.regionId}"] .exploration-site[data-site="${action.key.replace(/"/g, "\\\"")}"] [data-command="exploration-travel-site"]`;
        const go = page.locator(goSelector).first();
        if (!(await go.count())) { check(false, "no GO button for resolved site " + action.key); continue; }
        await go.scrollIntoViewIfNeeded({ timeout: 15000 }).catch(() => {});
        await closeEvents();
        await go.click({ timeout: 15000 });
        await wait(1000);
        const modalHidden = await page.locator("#command-modal").evaluate(el => el.classList.contains("hidden")).catch(() => false);
        check(modalHidden, "GO must return the player to the map");
        await waitSettled(30000);
        await focusMap();
        await page.keyboard.press("3");
        await wait(1500);
        const view = await waitSettled(30000);
        const st = await readState();
        const marks = await readMarkerView(action.name);
        const file = `05-map-${action.kind}-${action.typeId}.png`;
        const namedRow = marks.summary?.markers?.find(entry => entry.name === action.name) || null;
        const namedVisible = marks.summary?.markers?.filter(entry => entry.name === action.name && entry.visible === true) || [];
        await screenshot(file);
        siteShots.push({
            kind: action.kind, typeId: action.typeId, name: action.name, file, center: st.center, zoom: st.zoom, cellPx: st.cellPx, settled: view.settled,
            markers: marks.summary ? { band: marks.summary.band, drawn: marks.summary.drawn, painted: marks.summary.painted, covered: marks.summary.covered, offscreen: marks.summary.offscreen, kinds: marks.summary.kinds, resolved: marks.summary.resolved, labels: marks.summary.labels, named: namedVisible.length, row: namedRow } : null,
            audit: auditMarkerSummary(marks.summary), pixel: marks.pixel, terrainMode: marks.terrainMode
        });
        if (action.kind === "wonder" && action.typeId === "great-waterfall") {
            // The tan rectangle east of the waterfall marker is not terrain: it
            // is the store of the materialised frontier hamlet in the chunk
            // that holds the site. Step out to the landscape zoom so the still
            // shows the whole hamlet and record its live entities.
            const site = await page.evaluate(async key => {
                const { state } = await import("./js/core/state.js");
                const found = Object.values(state.exploration?.sites || {}).find(entry => entry.key === key);
                return found ? { key: found.key, name: found.name, x: found.x, y: found.y } : null;
            }, action.key);
            await focusMap();
            await page.keyboard.press("2");
            await wait(1700);
            await waitSettled(30000);
            const hamletView = await readState();
            const hamlet = site ? await page.evaluate(async ({ x, y }) => {
                const { state } = await import("./js/core/state.js");
                const near = [];
                for (const entity of state.entities || []) {
                    if (!entity || entity.dead || !String(entity.id || "").startsWith("fr-")) continue;
                    const distance = Math.hypot(Number(entity.x) - x, Number(entity.y) - y);
                    if (distance > 16) continue;
                    near.push({ id: entity.id, type: entity.type, role: entity.materializedRole || "", x: Math.round(Number(entity.x) * 10) / 10, y: Math.round(Number(entity.y) * 10) / 10, distance: Math.round(distance * 10) / 10 });
                }
                near.sort((a, b) => a.distance - b.distance);
                return near;
            }, site) : [];
            const hamletFile = "05-map-wonder-great-waterfall-hamlet.png";
            await screenshot(hamletFile);
            record.wonderHamlet = { file: hamletFile, site, center: hamletView.center, zoom: hamletView.zoom, cellPx: hamletView.cellPx, entities: hamlet };
            say("wonder hamlet", JSON.stringify({ file: hamletFile, zoom: hamletView.zoom, entities: hamlet.map(entry => entry.id + "@" + entry.distance) }));
            check(hamlet.length >= 3, "the materialised frontier hamlet beside the Great Waterfall must have live entities: " + JSON.stringify(hamlet));
            check(hamlet.some(entry => /-store$/.test(entry.id)), "the tan shape east of the Great Waterfall must be the hamlet store entity: " + JSON.stringify(hamlet.map(entry => entry.id)));
        }
        await wait(150);
    }
    record.travelShots = siteShots;
    check(siteShots.length === record.siteActions.length && siteShots.length >= 3, "every resolved site must be reachable with GO and shown on the map");
    for (const shot of siteShots) {
        check(shot.cellPx >= 24, `site screenshot ${shot.file} must be at marker zoom, got cellPx ${shot.cellPx}`);
        check(shot.markers?.band === "close", `site screenshot ${shot.file} must be in the close marker band, got ` + JSON.stringify(shot.markers?.band));
        check((shot.markers?.drawn || 0) >= 1 && (shot.markers?.named || 0) >= 1, `site screenshot ${shot.file} must draw the visited site marker: ` + JSON.stringify(shot.markers));
        check(shot.markers?.row?.onScreen === true && Boolean(shot.markers?.row?.label), `site screenshot ${shot.file} must show the visited site's marker whole inside the map canvas with its label: ` + JSON.stringify(shot.markers?.row || null));
        check((shot.markers?.labels?.length || 0) >= 1, `site screenshot ${shot.file} must label the visited site: ` + JSON.stringify(shot.markers?.labels));
        check(shot.audit?.consistent === true, `site screenshot ${shot.file} marker summary must count only on-screen uncovered markers with plates clear of overlays: ` + JSON.stringify(shot.audit));
        check(shot.pixel?.marker?.name === shot.name, `site screenshot ${shot.file} pixel probe must target the visited site's marker: ` + JSON.stringify(shot.pixel?.marker || null));
        if (shot.terrainMode === "canvas") {
            check((shot.pixel?.meanDiff || 0) >= 12, `site screenshot ${shot.file} marker pixel probe must differ from its control: ` + JSON.stringify(shot.pixel));
        }
    }

    // 4. Four regions with different landscapes: TRAVEL from the region cards
    //    and capture the close view so the regional wash can be compared.
    const exForLandscapes = await readExploration();
    // TRAVEL TO REGION lands on the region heart. Choose up to four regions
    // whose card headlines differ, whose landing ground differs, and whose
    // ground tints sit far apart, so the four stills compare visibly different
    // ground (pale mixed woodland, blue-grey coast, tan plateau, teal river
    // valley) instead of four yellow-green fields. Falls back to a looser tint
    // spread when the explored world cannot offer four far-apart grounds.
    const tintDistance = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
    let landscapePicks = [];
    for (const minTint of [45, 30, 0]) {
        const picks = [], usedLabels = new Set(), usedGrounds = new Set(), usedTints = [];
        for (const region of exForLandscapes.regions) {
            if (!region.landscapeLabel || region.explored < 200 || usedLabels.has(region.landscapeLabel)) continue;
            const ground = region.ground;
            if (!ground?.id || usedGrounds.has(ground.id) || !Array.isArray(ground.tint)) continue;
            if (usedTints.some(tint => tintDistance(tint, ground.tint) < minTint)) continue;
            usedLabels.add(region.landscapeLabel);
            usedGrounds.add(ground.id);
            usedTints.push(ground.tint);
            picks.push(region);
            if (picks.length >= 4) break;
        }
        if (picks.length >= 3) { landscapePicks = picks; break; }
        landscapePicks = picks;
    }
    for (const region of landscapePicks) {
        await openExploreTab();
        await scrollPanelTo(`.exploration-region[data-region="${region.id}"]`);
        const travel = page.locator(`.exploration-region[data-region="${region.id}"] [data-command="exploration-travel-region"]`).first();
        if (!(await travel.count())) continue;
        await travel.scrollIntoViewIfNeeded({ timeout: 15000 }).catch(() => {});
        await closeEvents();
        await travel.click({ timeout: 15000 });
        await wait(900);
        const regionModalHidden = await page.locator("#command-modal").evaluate(el => el.classList.contains("hidden")).catch(() => false);
        if (!regionModalHidden) await closePanel();
        await waitSettled(30000);
        await focusMap();
        await page.keyboard.press("2");
        await wait(1400);
        await waitSettled(30000);
        const st = await readState();
        const marks = await readMarkerView();
        const ground = await readGroundSignature();
        const file = `06-landscape-${region.landscapeId || "region"}-${region.rx}-${region.ry}.png`;
        await screenshot(file);
        record.landscapeShots.push({
            region: region.id, name: region.name, landscapeId: region.landscapeId, landscapeLabel: region.landscapeLabel, culture: region.culture, file,
            groundId: region.ground?.id || null, groundLabel: region.ground?.label || null, groundTint: region.ground?.tint || null,
            center: st.center, zoom: st.zoom, cellPx: st.cellPx, ground,
            markers: marks.summary ? { band: marks.summary.band, drawn: marks.summary.drawn, painted: marks.summary.painted, covered: marks.summary.covered, offscreen: marks.summary.offscreen, kinds: marks.summary.kinds, labels: marks.summary.labels } : null,
            audit: auditMarkerSummary(marks.summary)
        });
    }
    say("landscape shots", JSON.stringify(record.landscapeShots.map(item => ({ region: item.region, landscape: item.landscapeLabel, landingGround: item.groundLabel, file: item.file, markers: item.markers?.drawn }))));
    check(record.landscapeShots.length >= 3, "at least 3 different landscapes must be visitable for comparison, got " + record.landscapeShots.length);
    const shotFiles = new Set(record.landscapeShots.map(item => item.file));
    check(shotFiles.size === record.landscapeShots.length, "every landscape shot must come from a different landscape");
    const shotGrounds = new Set(record.landscapeShots.map(item => item.groundId).filter(Boolean));
    check(shotGrounds.size === record.landscapeShots.length, "every landscape still must land on a different ground landscape: " + JSON.stringify(record.landscapeShots.map(item => [item.landscapeLabel, item.groundLabel])));
    check(record.landscapeShots.every(shot => shot.markers?.band === "landscape"), "every landscape shot must sit in the landscape marker band: " + JSON.stringify(record.landscapeShots.map(shot => shot.markers?.band)));
    check(record.landscapeShots.filter(shot => (shot.markers?.drawn || 0) >= 1).length >= 2, "landscape zoom must show site markers around region hearts: " + JSON.stringify(record.landscapeShots.map(shot => shot.markers?.drawn)));
    for (const shot of record.landscapeShots) {
        check(shot.audit?.consistent === true, `landscape still ${shot.file} marker summary must count only on-screen uncovered markers with plates clear of overlays: ` + JSON.stringify(shot.audit));
    }
    // The landscape stills must differ by the ground they show, not only by
    // their filenames: compare the clean-ground colour signature of each still.
    const groundSigs = record.landscapeShots.map(item => item.ground).filter(Boolean);
    const groundDistances = [];
    for (let i = 0; i < groundSigs.length; i++) for (let j = i + 1; j < groundSigs.length; j++) {
        const a = groundSigs[i], b = groundSigs[j];
        groundDistances.push({ pair: record.landscapeShots[i].landscapeLabel + " (" + record.landscapeShots[i].groundLabel + ") / " + record.landscapeShots[j].landscapeLabel + " (" + record.landscapeShots[j].groundLabel + ")", distance: Math.round(Math.hypot(a.r - b.r, a.g - b.g, a.b - b.b)) });
    }
    record.groundSignatures = record.landscapeShots.map(item => ({ landscape: item.landscapeLabel, landingGround: item.groundLabel, tint: item.groundTint, file: item.file, ground: item.ground }));
    record.groundDistances = groundDistances;
    say("landscape ground", JSON.stringify({ signatures: record.groundSignatures, distances: groundDistances }));
    check(groundSigs.length === record.landscapeShots.length, "every landscape still must yield a ground colour signature: " + JSON.stringify(record.groundSignatures));
    check(groundDistances.every(entry => entry.distance >= 15), "the landscape stills must show visibly different ground, not one shared green field: " + JSON.stringify(groundDistances));

    // 5. Appoint staff and dispatch all three expedition kinds through the
    //    Explore tab buttons, then let the days pass at the visible 4x speed.
    await setPhase("staff-expeditions");
    await ensureResources(20 + 12 + 18 + 10 + 8, 8 + 10 + 14 + 6, "staff");
    await openExploreTab();
    await scrollPanelTo(".exploration-staff");
    // Pause the realm so the recorded cost is exactly the appointment fee and
    // not mixed with daily treasury income.
    await setPaused(true);
    const staffBefore = await readExploration();
    const appointSelectors = {
        cartographer: '[data-command="exploration-appoint-cartographer"]:not([disabled])',
        scout: '[data-command="exploration-appoint-scout"]:not([disabled])',
    };
    const staffResult = { before: { ...staffBefore.resources }, clicks: [] };
    for (const [role, selector] of Object.entries(appointSelectors)) {
        await closeEvents();
        const clicked = await clickCommand(selector, { label: "appoint-" + role });
        if (!clicked.ok) { check(false, `appoint button for ${role} could not be clicked: ${clicked.reason}`); continue; }
        const appointedAt = Date.now();
        while (Date.now() - appointedAt < 20000) {
            await wait(300);
            const snap = await readExploration();
            if (snap.staff[role]) break;
        }
        // The deck re-renders after each click: wait for the hydration again.
        await openExploreTab();
        await scrollPanelTo(".exploration-staff");
        const exNow = await readExploration();
        staffResult.clicks.push({ role, staff: exNow.staff, resources: { ...exNow.resources } });
    }
    const staffAfter = await readExploration();
    await setPaused(false);
    staffResult.after = { staff: staffAfter.staff, resources: { ...staffAfter.resources } };
    staffResult.goldSpent = Math.round((staffBefore.resources.gold - staffAfter.resources.gold) * 100) / 100;
    staffResult.foodSpent = Math.round((staffBefore.resources.food - staffAfter.resources.food) * 100) / 100;
    staffResult.dom = await page.evaluate(() => [...document.querySelectorAll(".exploration-staff-card")].map(card => card.innerText.replace(/\n+/g, " | ")));
    record.staff = staffResult;
    check(staffAfter.staff.cartographer && staffAfter.staff.scout, "both staff appointments must take effect: " + JSON.stringify(staffAfter.staff));
    check(staffResult.goldSpent === 32 && staffResult.foodSpent === 8, `appointments must cost 32 gold and 8 food, spent ${staffResult.goldSpent} gold and ${staffResult.foodSpent} food`);
    check(staffResult.dom.every(text => /APPOINTED/.test(text)), "appointed staff cards must show APPOINTED: " + JSON.stringify(staffResult.dom));
    await screenshot("07-staff-appointed.png");

    // Pick three nearby target cards: scout on a rim region with an unwalked
    // neighbour (so far-known fog appears), a watch on another, and a chart.
    const exBeforeDispatch = await readExploration();
    const exploredKeys = new Set(exBeforeDispatch.regions.filter(region => region.explored > 0 || region.scouted || region.observed).map(region => region.id));
    const targets = exBeforeDispatch.nearby.filter(target => target.status !== "scouted" && target.status !== "observed");
    const rimScore = target => [[1, 0], [-1, 0], [0, 1], [0, -1]].filter(([dx, dy]) => !exploredKeys.has((target.rx + dx) + "," + (target.ry + dy))).length;
    const sortedTargets = [...targets].sort((a, b) => rimScore(b) - rimScore(a));
    // Prefer untouched regions so each party reveals ground and sites the
    // player has not seen yet.
    const freshTargets = sortedTargets.filter(target => (Number(target.explored) || 0) === 0);
    const pickTarget = (exclude) => freshTargets.find(target => !exclude.includes(target)) || sortedTargets.find(target => !exclude.includes(target));
    const scoutTarget = pickTarget([]) || sortedTargets[0];
    const watchTarget = pickTarget([scoutTarget]) || targets[1];
    const chartTarget = pickTarget([scoutTarget, watchTarget]) || targets[2];
    check(Boolean(scoutTarget && watchTarget && chartTarget), "the Explore deck must offer at least three target regions: " + targets.length);
    const dispatchPlan = [["scout", scoutTarget, "exploration-scout"], ["observe", watchTarget, "exploration-observe"], ["chart", chartTarget, "exploration-chart"]];
    const dispatchResults = [];
    // Hold the clock from the first dispatch until the active rows are read, so
    // the parties stay in the field while the Explore deck hydrates.
    await openExploreTab();
    await setPaused(true);
    for (const [kind, target, command] of dispatchPlan) {
        const selector = `.exploration-target[data-region="${target.key}"] [data-command="${command}"]`;
        await scrollPanelTo(`.exploration-target[data-region="${target.key}"]`).catch(() => {});
        await closeEvents();
        const before = await readExploration();
        const clicked = await clickCommand(selector, { label: `${command}@${target.key}` });
        if (!clicked.ok) { check(false, `the ${command} button for target ${target.key} could not be clicked: ${clicked.reason}`); continue; }
        const dispatchedAt = Date.now();
        let activeNow = false;
        while (Date.now() - dispatchedAt < 20000) {
            await wait(300);
            const snap = await readExploration();
            if (snap.expeditions.some(item => item.kind === kind && item.regionKey === target.key)) { activeNow = true; break; }
        }
        const after = await readExploration();
        const entry = {
            kind, target: target.key, rx: target.rx, ry: target.ry, name: target.name, command, travelDays: target.travelDays,
            goldDelta: after.resources.gold - before.resources.gold, foodDelta: after.resources.food - before.resources.food,
            expeditions: after.expeditions.map(item => item.kind + ":" + item.regionKey + ":" + item.remainingDays),
            toast: (await page.locator("#action-toast").innerText().catch(() => "")).trim(),
        };
        dispatchResults.push(entry);
        say("dispatched", JSON.stringify(entry));
        const expectedGold = kind === "chart" ? 18 : kind === "scout" ? 10 : 8;
        const expectedFood = kind === "chart" ? 10 : kind === "scout" ? 14 : 6;
        if (after.tick === before.tick) {
            check(entry.goldDelta === -expectedGold, `${kind} dispatch gold delta ${entry.goldDelta}, expected ${-expectedGold}`);
            check(entry.foodDelta === -expectedFood, `${kind} dispatch food delta ${entry.foodDelta}, expected ${-expectedFood}`);
        }
        check(activeNow && after.expeditions.some(item => item.kind === kind && item.regionKey === target.key), `${kind} expedition to ${target.key} must appear as active`);
    }
    record.expeditions = { plan: dispatchPlan.map(([kind, target]) => ({ kind, target: target.key, name: target.name })), dispatched: dispatchResults, targetsOffered: targets.map(target => target.key) };
    await openExploreTab();
    let activeDom = "";
    let activeShown = false;
    let activeDebug = null;
    for (let attempt = 0; attempt < 48 && !activeShown; attempt++) {
        await scrollPanelTo(".exploration-active");
        activeDebug = await page.evaluate(() => {
            const panel = document.querySelector("#command-panel-content");
            const el = panel?.querySelector(".exploration-active");
            const empty = panel?.querySelector(".exploration-empty");
            const rows = panel ? panel.querySelectorAll(".exploration-active-row").length : 0;
            const rect = el ? el.getBoundingClientRect() : null;
            const panelRect = panel ? panel.getBoundingClientRect() : null;
            return {
                hasActive: Boolean(el), rows,
                text: el ? (el.textContent || "").replace(/\s+/g, " ").trim().slice(0, 240) : "",
                inner: el ? (el.innerText || "").replace(/\s+/g, " ").trim().slice(0, 240) : "",
                emptyText: !el && empty ? (empty.textContent || "").replace(/\s+/g, " ").trim().slice(0, 120) : "",
                regions: panel ? panel.querySelectorAll(".exploration-region").length : 0,
                targets: panel ? panel.querySelectorAll(".exploration-target").length : 0,
                scrollTop: panel ? Math.round(panel.scrollTop) : null, scrollHeight: panel ? panel.scrollHeight : null,
                inView: Boolean(rect && panelRect && rect.height > 0 && rect.top < panelRect.bottom && rect.bottom > panelRect.top),
                vis: panel ? panel.style.visibility : null,
                timing: window.__progressiveTiming ? { parts: window.__progressiveTiming.parts, stages: window.__progressiveTiming.stages, totalMs: window.__progressiveTiming.totalMs || null } : null,
            };
        }).catch(error => ({ error: String(error).slice(0, 140) }));
        activeDom = activeDebug.text || activeDebug.inner || "";
        activeShown = activeDebug.hasActive === true && activeDebug.inView === true && /ARRIVES/i.test(activeDom);
        if (!activeShown) await wait(450);
    }
    record.expeditions.activeDom = activeDom;
    record.expeditions.activeDebug = activeDebug;
    say("active rows", JSON.stringify(activeDebug));
    check(activeShown, "active expedition rows must be visible in the Explore deck: " + JSON.stringify(activeDebug));
    check(/ARRIVES/i.test(activeDom), "active expedition rows must show the countdown: " + activeDom);
    await closeEvents();
    await page.evaluate(() => window.scrollTo(0, 0)).catch(() => {});
    await wait(140);
    await page.screenshot({ path: resolve(OUT, "08-expeditions-active.png"), timeout: 90000 });
    record.screenshots.push("08-expeditions-active.png");
    say("screenshot", "08-expeditions-active.png");
    await setPaused(false);

    // Let the days pass at the visible 4x speed until every party reports.
    await closePanel();
    await setPhase("expedition-travel");
    await setSpeed(4);
    const travelStarted = Date.now();
    let arrived = false;
    while (Date.now() - travelStarted < 180000) {
        await wait(700);
        const exNow = await readExploration();
        if (exNow.expeditions.length === 0) { arrived = true; break; }
        await closeEvents();
    }
    await closeEvents();
    const arrivalTicks = (await readState()).tick;
    record.expeditions.travel = { arrived, waitedMs: Date.now() - travelStarted, tickAtArrival: arrivalTicks };
    check(arrived, "every dispatched expedition must arrive and report");
    await settleExploration("after-expeditions");
    await setSpeed(1);

    // 6. Fog states and expedition outcomes, read from the same functions the
    //    map and the Explore deck use.
    await setPhase("fog-expeditions");
    ex = await readExploration();
    // The snapshot lists only the twelve most-explored regions, so read the
    // three party targets and any far-known neighbour straight from the ledger.
    const ledger = await page.evaluate(async ({ keys }) => {
        const { state } = await import("./js/core/state.js");
        const exMod = await import("./js/systems/exploration.js");
        const store = state.exploration;
        const sitesOf = regionId => Object.values(store?.sites || {}).filter(site => site.regionKey === regionId)
            .map(site => ({ key: site.key, known: !!site.known, resolved: !!site.resolved }));
        const pick = key => {
            const region = store?.regions?.[key];
            if (!region) return null;
            const tier = exMod.regionKnowledgeTier(region, { visible: false });
            return {
                id: region.id, name: region.name, explored: region.explored, scouted: !!region.scouted, observed: !!region.observed,
                charted: !!region.charted, sitesCharted: !!region.sitesCharted, farKnown: !!region.farKnown, tier, tierLabel: tier,
                sites: sitesOf(region.id),
            };
        };
        const far = Object.values(store?.regions || {}).filter(region => region.farKnown && !(Number(region.explored) > 0) && !region.scouted && !region.observed)
            .map(region => ({ id: region.id, rx: region.rx, ry: region.ry }))[0] || null;
        const seen = Object.values(store?.sites || {}).find(site => site.known
            && !keys.includes(site.regionKey)
            && exMod.explorationFogTierAt(site.x, site.y, { visible: false }) === "seen") || null;
        const exploredRegions = Object.values(store?.regions || {}).filter(region => Number(region.explored) > 0)
            .map(region => ({ id: region.id, rx: region.rx, ry: region.ry, explored: region.explored }));
        return {
            scout: pick(keys[0]), observe: pick(keys[1]), chart: pick(keys[2]), far,
            seen: seen ? { key: seen.key, name: seen.name, x: seen.x, y: seen.y, regionKey: seen.regionKey } : null,
            exploredRegions,
        };
    }, { keys: [scoutTarget.key, watchTarget.key, chartTarget.key] });
    const scoutedRegion = ledger.scout;
    const observedRegion = ledger.observe;
    const chartedRegion = ledger.chart;
    record.expeditions.outcomes = {
        scout: scoutedRegion ? { id: scoutedRegion.id, scouted: scoutedRegion.scouted, tier: scoutedRegion.tier, tierLabel: scoutedRegion.tierLabel, sites: scoutedRegion.sites.length, known: scoutedRegion.sites.filter(site => site.known).length, explored: scoutedRegion.explored } : null,
        observe: observedRegion ? { id: observedRegion.id, observed: observedRegion.observed, tier: observedRegion.tier, tierLabel: observedRegion.tierLabel, sites: observedRegion.sites.length, known: observedRegion.sites.filter(site => site.known).length, explored: observedRegion.explored } : null,
        chart: chartedRegion ? { id: chartedRegion.id, charted: chartedRegion.charted, sitesCharted: chartedRegion.sitesCharted, explored: chartedRegion.explored, sites: chartedRegion.sites.length } : null,
        reports: ex.reports.slice(0, 5).map(report => report.kind + ": " + report.title),
        routesKnown: ex.routes.known.length,
    };
    say("expedition outcomes", JSON.stringify(record.expeditions.outcomes));
    check(scoutedRegion?.scouted, "the scout patrol must mark its region scouted");
    check(observedRegion?.observed, "the observation watch must mark its region observed");
    check(chartedRegion?.charted && chartedRegion.sitesCharted, "the charting expedition must chart its region");
    check(scoutedRegion && scoutedRegion.sites.length > 0 && scoutedRegion.sites.every(site => site.known), "a scouted region must reveal every site");
    check(ex.routes.known.length >= 1, "scouting or contacting must open at least one known trade route: " + ex.routes.known.length);
    check(ex.reports.some(report => report.kind === "expedition"), "returning expeditions must write expedition reports");

    // Fog tier probe. Build six tiles from what the sweep and expeditions left.
    const scoutPoint = { x: scoutTarget.rx * 64 + 32, y: scoutTarget.ry * 64 + 32, label: "scouted-region-centre" };
    const watchPoint = { x: watchTarget.rx * 64 + 32, y: watchTarget.ry * 64 + 32, label: "observed-region-centre" };
    const farEntry = ledger.far;
    const farPoint = farEntry ? { x: farEntry.rx * 64 + 32, y: farEntry.ry * 64 + 32, label: "far-known-neighbour" } : null;
    const unknownPoint = { x: 30 * 64 + 32, y: 30 * 64 + 32, label: "unknown-region" };
    // A once-seen tile: explored ground outside the viewport in a region that
    // is neither watched nor scouted.
    const seenSite = ledger.seen;
    const seenPoint = seenSite ? { x: seenSite.x, y: seenSite.y, label: "once-seen-site" } : null;
    const points = [scoutPoint, watchPoint, unknownPoint, ...(farPoint ? [farPoint] : []), ...(seenPoint ? [seenPoint] : [])];
    ex = await readExploration(points);
    const awayState = await readState();
    record.fogTiers = { points: ex.tierPoints, awayCenter: awayState.center, farRegion: farEntry ? farEntry.id : null };
    const point = label => ex.tierPoints.find(entry => entry.label === label);
    const scoutedP = point("scouted-region-centre");
    const observedP = point("observed-region-centre");
    const unknownP = point("unknown-region");
    const farP = point("far-known-neighbour");
    const seenP = point("once-seen-site");
    say("tiers", JSON.stringify(ex.tierPoints.map(entry => ({ label: entry.label, hidden: entry.tierHidden, view: entry.tierView, explored: entry.explored }))));
    check(scoutedP?.tierHidden === "scouted", "a tile in a scouted region must read the scouted tier, got " + JSON.stringify(scoutedP));
    check(observedP?.tierHidden === "observed", "a tile in a watched region must read the observed tier, got " + JSON.stringify(observedP));
    check(unknownP?.tierHidden === "unknown", "an unwalked far region must read the unknown tier, got " + JSON.stringify(unknownP));
    check(Boolean(farP) && farP.tierHidden === "farKnown", "a neighbour region of a scouted one must read the far-known tier, got " + JSON.stringify(farP));
    check(Boolean(seenP) && (seenP.tierHidden === "seen" || seenP.tierHidden === "scouted" || seenP.tierHidden === "observed"), "a discovered site tile must keep a remembered tier away from the camera, got " + JSON.stringify(seenP));
    check(seenP?.tierHidden === "seen", "a walked tile in a plain remembered region must read the once-seen tier away from the camera, got " + JSON.stringify(seenP));

    // 7. Chunk unload: the first resolved site was left behind several regions
    //    ago; prove its render chunk unloaded and its memory survived. First
    //    travel with the visible region TRAVEL button to the explored region
    //    card farthest from that site so its chunk leaves the view and the
    //    bounded render cache, as it does for a player who walked on.
    const firstAction = record.siteActions[0];
    const firstSite = ex.sites.find(site => site.key === firstAction.key) || { x: 0, y: 0 };
    await openExploreTab();
    // The deck renders the twelve region cards in two staged batches.
    await page.waitForFunction(() => document.querySelectorAll(".exploration-region[data-region]").length >= 12, null, { timeout: 9000 }).catch(() => {});
    await wait(300);
    // Only the region cards the deck actually renders can be travelled to.
    const renderedRegions = await page.evaluate(() => [...document.querySelectorAll(".exploration-region[data-region]")].map(card => card.dataset.region));
    const cardRegions = ex.regions.filter(region => region.explored > 0 && region.id !== firstAction.regionId && renderedRegions.includes(region.id))
        .map(region => ({ ...region, distance: Math.round(Math.hypot(region.rx * 64 + 32 - firstSite.x, region.ry * 64 + 32 - firstSite.y)) }))
        .sort((a, b) => b.distance - a.distance);
    const farCard = cardRegions[0] || null;
    record.unloadTravel = farCard ? { region: farCard.id, name: farCard.name, distance: farCard.distance, renderedRegions } : null;
    if (farCard) {
        await scrollPanelTo(`.exploration-region[data-region="${farCard.id}"]`);
        await closeEvents();
        const travelled = await clickCommand(`.exploration-region[data-region="${farCard.id}"] [data-command="exploration-travel-region"]`, { label: "far-travel" });
        check(travelled.ok, "the far region TRAVEL button must be clickable: " + travelled.reason);
        await wait(900);
        await waitSettled(30000);
        await focusMap();
        await wait(300);
        await waitSettled(20000);
    }
    const unloadProbe = await page.evaluate(async ({ siteKey }) => {
        const { state } = await import("./js/core/state.js");
        const store = await import("./js/world/chunk-store.js");
        const streamer = await import("./js/world/chunk-streamer.js");
        const frontier = await import("./js/world/frontier.js");
        const exMod = await import("./js/systems/exploration.js");
        const site = Object.values(state.exploration?.sites || {}).find(entry => entry.key === siteKey);
        const cx = Math.floor(site.x / 32), cy = Math.floor(site.y / 32);
        const chunkKey = frontier.frontierChunkKey(cx, cy);
        const snapshot = streamer.chunkStreamingSnapshot();
        const visible = store.frontierVisibleBakeStats();
        const streamState = snapshot.states?.[chunkKey]?.state || null;
        const cellPx = 48 * (state.zoom || 1);
        const center = { x: (state.camera.x + state.canvas.width / 2) / cellPx, y: (state.camera.y + state.canvas.height / 2) / cellPx };
        return {
            chunkKey, chunkCoord: { cx, cy }, residentInRenderCache: Boolean(store.frontierChunkResident(chunkKey)), streamState,
            streamCounts: snapshot.counts, metrics: { unloaded: snapshot.metrics.unloaded, durableWrites: snapshot.metrics.durableWrites, durableHits: snapshot.metrics.durableHits, generated: snapshot.metrics.generated },
            visibleBakes: visible, renderCacheSize: store.frontierChunkStats().total,
            camera: center, distanceTiles: Math.round(Math.hypot(site.x - center.x, site.y - center.y)),
            site: { key: site.key, name: site.name, x: site.x, y: site.y, known: site.known, resolved: site.resolved },
            tierHidden: exMod.explorationFogTierAt(site.x, site.y, { visible: false }),
            explored: exMod.isTileExplored(site.x, site.y),
            siteChunkExplored: store.frontierChunkExplored(cx, cy),
        };
    }, { siteKey: firstAction.key });
    record.unload = unloadProbe;
    say("unload probe", JSON.stringify(unloadProbe));
    check(unloadProbe.explored === true, "the walked site tile stays explored in the frontier bitsets");
    check(unloadProbe.tierHidden === "seen" || unloadProbe.tierHidden === "scouted" || unloadProbe.tierHidden === "observed", "the site tile keeps a remembered fog tier after its chunk leaves the view: " + unloadProbe.tierHidden);
    check(unloadProbe.distanceTiles >= 96, "the camera must have travelled far from the first site before the unload check, got " + unloadProbe.distanceTiles + " tiles");
    // The streamer leaves "active-simulated" for "partial-simulated" once the
    // chunk is out of view. The baked canvas cache is a separate bounded LRU
    // (48 near + 180 far = 210 chunks), so a walked chunk may stay baked for a
    // fast return; it only has to leave the active streamer set and fit the LRU
    // budget.
    const inactiveStreamStates = ["partial-simulated", "saved", "durable", "not-generated"];
    check(inactiveStreamStates.includes(unloadProbe.streamState), "the first site's chunk must leave the active streamer set after travelling " + unloadProbe.distanceTiles + " tiles, got " + unloadProbe.streamState);
    check(unloadProbe.renderCacheSize <= 210, "the baked chunk cache must stay inside its 210 chunk LRU budget, got " + unloadProbe.renderCacheSize);
    check(unloadProbe.metrics.unloaded > 0, "the chunk streamer must report unloaded chunks during the sweep: " + JSON.stringify(unloadProbe.metrics));

    // 8. Travel back with GO and show the once-seen tile becoming visible:
    //    the ledger tier flips from once seen to visible.
    await setPhase("return-and-reload");
    await openExploreTab();
    const goBackSelector = `.exploration-region[data-region="${firstAction.regionId}"] .exploration-site[data-site="${firstAction.key.replace(/"/g, "\\\"")}"] [data-command="exploration-travel-site"]`;
    let goBackReady = false;
    for (let attempt = 0; attempt < 40 && !goBackReady; attempt++) {
        await scrollPanelTo(`.exploration-region[data-region="${firstAction.regionId}"]`);
        goBackReady = await page.evaluate(sel => Boolean(document.querySelector(sel)), goBackSelector).catch(() => false);
        if (!goBackReady) await wait(400);
    }
    if (goBackReady) {
        await closeEvents();
        const back = await clickCommand(goBackSelector, { label: "return-go" });
        check(back.ok, "the GO button for the first resolved site must be clickable: " + back.reason);
        await wait(900);
        await focusMap();
        await page.keyboard.press("3");
        await wait(1500);
        await waitSettled(30000);
        const backTiers = await readExploration([{ x: unloadProbe.site.x, y: unloadProbe.site.y, label: "returned-site" }]);
        record.unload.returnedTier = backTiers.tierPoints[0];
        // Frame the returned site for still 09. GO already centres the camera
        // on it; when the marker is not whole inside the canvas with its label
        // the driver presses the real GO button and zoom preset again.
        let returnView = await readMarkerView(firstAction.name);
        let returnRow = returnView.summary?.markers?.find(entry => entry.name === firstAction.name) || null;
        let returnFramed = 0;
        if (!(returnRow && returnRow.visible === true && returnRow.onScreen === true && returnRow.label)) {
            const framed = await frameSiteOnMap(firstAction, "return-frame", 2);
            if (framed.marks) { returnView = framed.marks; returnRow = framed.row; returnFramed = framed.attempt || 0; }
        }
        const backState = await readState();
        record.unload.returnedCenter = backState.center;
        const returnAudit = auditMarkerSummary(returnView.summary);
        record.unload.returnView = {
            name: firstAction.name, zoom: backState.zoom, cellPx: backState.cellPx, center: backState.center, reframedAttempts: returnFramed,
            band: returnView.summary?.band || null, drawn: returnView.summary?.drawn ?? null, painted: returnView.summary?.painted ?? null,
            covered: returnView.summary?.covered ?? null, offscreen: returnView.summary?.offscreen ?? null,
            marker: returnRow ? { key: returnRow.key, sx: returnRow.sx, sy: returnRow.sy, px: returnRow.px, py: returnRow.py, onScreen: returnRow.onScreen, covered: returnRow.covered, visible: returnRow.visible, label: returnRow.label, resolved: returnRow.resolved, tier: returnRow.tier } : null,
            labels: returnView.summary?.labels || [], audit: returnAudit, pixel: returnView.pixel
        };
        say("return site view", JSON.stringify({ name: firstAction.name, reframed: returnFramed, band: returnView.summary?.band, drawn: returnView.summary?.drawn, covered: returnView.summary?.covered, offscreen: returnView.summary?.offscreen, row: returnRow, labels: returnView.summary?.labels, audit: returnAudit, pixel: returnView.pixel?.meanDiff }));
        check(backTiers.tierPoints[0].tierView === "visible", "traveling back must put the site's region in view: " + JSON.stringify(backTiers.tierPoints[0]));
        check(returnRow?.onScreen === true && returnRow?.visible === true && returnRow?.covered === false, "still 09 must show the returned site's marker whole inside the map canvas, not off screen or under an overlay: " + JSON.stringify(returnRow) + " band " + returnView.summary?.band);
        check(Boolean(returnRow?.label) && (returnView.summary?.labels || []).includes(firstAction.name), "still 09 must label the returned site: " + JSON.stringify(returnView.summary?.labels));
        check(returnRow?.resolved === true, "the returned site marker must keep its resolved ring state: " + JSON.stringify(returnRow || null));
        check(returnView.summary?.band === "close", "still 09 must sit in the close marker band, got " + JSON.stringify(returnView.summary?.band));
        check(returnAudit.consistent === true, "still 09 marker summary must count only on-screen uncovered markers with plates inside the canvas and clear of overlays: " + JSON.stringify(returnAudit));
        check(returnView.pixel?.marker?.name === firstAction.name && (returnView.pixel?.meanDiff || 0) >= 12, "still 09 canvas pixel probe must show the returned site's marker against a clean control pixel: " + JSON.stringify(returnView.pixel));
        await screenshot("09-return-resolved-site.png");
        const returnAfter = await readMarkerView(firstAction.name);
        const returnRowAfter = returnAfter.summary?.markers?.find(entry => entry.name === firstAction.name) || null;
        record.unload.returnAfterCapture = { visible: returnRowAfter?.visible === true, label: returnRowAfter?.label || null, drawn: returnAfter.summary?.drawn ?? null, labels: returnAfter.summary?.labels || [] };
        check(returnRowAfter?.visible === true && Boolean(returnRowAfter?.label), "still 09 must still show the site marker and label after the capture: " + JSON.stringify(returnRowAfter || null));
    } else {
        check(false, "GO button for the first resolved site was not found for the return trip");
    }

    // 9. Export the save through Settings, reload the page and import the save
    //    through the start-screen Settings dialog like a returning player.
    await settleExploration("before-save");
    ex = await readExploration();
    const beforeSave = digest(ex);
    record.reload = { before: { totals: ex.totals, progressPercent: ex.progressPercent, resources: ex.resources, tick: ex.tick, year: ex.year } };
    await setPhase("export-save");
    await closeEvents();
    await page.locator("#settings-btn").click({ timeout: 25000 });
    await page.locator("#settings-modal").waitFor({ state: "visible", timeout: 25000 });
    const downloadPromise = page.waitForEvent("download", { timeout: 30000 });
    await page.locator("#export-save-btn").click();
    const download = await downloadPromise;
    const savePath = await download.path();
    const saveOut = resolve(OUT, "p7-save.json");
    await copyFile(savePath, saveOut).catch(() => {});
    const savedRaw = JSON.parse(await readFile(savePath, "utf8").catch(() => "{}"));
    record.reload.exported = { bytes: (await readFile(savePath)).length, hasExploration: Boolean(savedRaw?.snapshot?.exploration), savedSites: Object.keys(savedRaw?.snapshot?.exploration?.sites || {}).length, savedRegions: Object.keys(savedRaw?.snapshot?.exploration?.regions || {}).length, keys: Object.keys(savedRaw).slice(0, 8) };
    await page.locator("#settings-close").click({ timeout: 5000 }).catch(() => {});
    await wait(600);

    await setPhase("reload-import");
    const probeBefore = await finishProbe();
    await page.reload({ waitUntil: "domcontentloaded", timeout: 90000 });
    await page.locator("#start-screen").waitFor({ state: "visible", timeout: 60000 });
    await wait(700);
    await cdp.send("Emulation.setCPUThrottlingRate", { rate: CPU_RATE }).catch(() => {});
    await page.locator("#start-settings-btn").click({ timeout: 25000 });
    await page.locator("#settings-modal").waitFor({ state: "visible", timeout: 25000 });
    await page.locator("#import-save-input").setInputFiles(savePath);
    await page.waitForFunction(() => {
        const message = document.querySelector("#status-message")?.textContent || "";
        return message.includes("Realm imported") || message.includes("Import failed");
    }, null, { timeout: 180000 });
    const importStatus = (await page.locator("#status-message").textContent() || "").trim();
    await page.locator("#start-screen").waitFor({ state: "hidden", timeout: 180000 });
    await wait(2500);
    await waitSettled(45000);
    await closeEvents();
    // The reload wiped the in-page probe: install a fresh one for the
    // post-import window and merge both halves in the final summary.
    await startProbe();
    await setPhase("reloaded-view");
    const afterReloadState = await readState();
    const afterReload = await readExploration([{ x: unloadProbe.site.x, y: unloadProbe.site.y, label: "reloaded-site" }]);
    const afterSave = digest(afterReload);
    record.reload.importStatus = importStatus;
    record.reload.after = { totals: afterReload.totals, progressPercent: afterReload.progressPercent, resources: afterReload.resources, tick: afterReload.tick, year: afterReload.year, center: afterReloadState.center, zoom: afterReloadState.zoom, settings: record.settings };
    const mismatches = [];
    for (const key of Object.keys(beforeSave)) {
        if (key === "tierPoints") continue;
        if (JSON.stringify(beforeSave[key]) !== JSON.stringify(afterSave[key])) mismatches.push(key);
    }
    record.reload.mismatches = mismatches;
    record.reload.tierBefore = beforeSave.tierPoints;
    record.reload.tierAfter = afterSave.tierPoints;
    check(importStatus.includes("Realm imported"), "save import failed: " + importStatus);
    check(mismatches.length === 0 && beforeSave.totals.exploredTiles > 0, "exploration state must survive export, reload and import unchanged; mismatched: " + JSON.stringify(mismatches.map(key => ({ key, before: beforeSave[key], after: afterSave[key] })).slice(0, 2)));
    const reloadedSeen = afterSave.tierPoints.find(entry => entry.label === "reloaded-site");
    check(reloadedSeen && reloadedSeen.explored === true && reloadedSeen.tierHidden !== "unknown", "the resolved site tile must stay explored and remembered after reload: " + JSON.stringify(reloadedSeen));
    check(afterReload.sites.find(site => site.key === firstAction.key)?.resolved === true, "the resolved site must stay resolved after reload");
    check(afterReload.staff.cartographer && afterReload.staff.scout, "appointed staff must survive reload");
    check(afterReload.unlocks.length === ex.unlocks.length && afterReload.unlocks.length >= 3, "unlocks must survive reload: " + afterReload.unlocks.length);
    // After reload the map opens at the saved camera. When the resolved site
    // is already whole inside the canvas with its label (the saved framing),
    // keep that view; otherwise frame it with the real GO button and zoom
    // preset 3. Either way the still must pass the same on-screen assertions.
    let reloadMarks = await readMarkerView(firstAction.name);
    let reloadRow = reloadMarks.summary?.markers?.find(entry => entry.name === firstAction.name) || null;
    let reloadState = await readState();
    const savedFraming = Boolean(reloadRow && reloadRow.visible === true && reloadRow.onScreen === true && reloadRow.covered === false && reloadRow.label
        && reloadMarks.summary?.band === "close" && (reloadMarks.summary?.labels || []).includes(firstAction.name));
    let reloadFramed = { attempt: 0 };
    if (!savedFraming) {
        reloadFramed = await frameSiteOnMap(firstAction, "reloaded-frame", 3);
        reloadMarks = reloadFramed.marks;
        reloadRow = reloadFramed.row || null;
        reloadState = reloadFramed.state || reloadState;
    }
    const reloadAudit = auditMarkerSummary(reloadMarks?.summary);
    record.reload.siteView = {
        file: "10-reloaded-site.png", name: firstAction.name, attempts: reloadFramed.attempt || 0, ok: savedFraming || reloadFramed.ok === true, keptSavedFraming: savedFraming,
        zoom: reloadState?.zoom, cellPx: reloadState?.cellPx, center: reloadState?.center, band: reloadMarks?.summary?.band || null,
        drawn: reloadMarks?.summary?.drawn ?? null, painted: reloadMarks?.summary?.painted ?? null, covered: reloadMarks?.summary?.covered ?? null, offscreen: reloadMarks?.summary?.offscreen ?? null,
        marker: reloadRow ? { key: reloadRow.key, sx: reloadRow.sx, sy: reloadRow.sy, px: reloadRow.px, py: reloadRow.py, onScreen: reloadRow.onScreen, covered: reloadRow.covered, visible: reloadRow.visible, label: reloadRow.label, resolved: reloadRow.resolved, tier: reloadRow.tier } : null,
        labels: reloadMarks?.summary?.labels || [], audit: reloadAudit, pixel: reloadMarks?.pixel || null
    };
    say("reloaded site view", JSON.stringify({ name: firstAction.name, keptSavedFraming: savedFraming, attempts: reloadFramed.attempt, band: reloadMarks?.summary?.band, drawn: reloadMarks?.summary?.drawn, covered: reloadMarks?.summary?.covered, offscreen: reloadMarks?.summary?.offscreen, row: reloadRow, labels: reloadMarks?.summary?.labels, audit: reloadAudit, pixel: reloadMarks?.pixel?.meanDiff }));
    check(reloadRow?.onScreen === true && reloadRow?.visible === true && reloadRow?.covered === false, "still 10 must show the resolved site's marker whole inside the map canvas after reload, not off screen or under an overlay: " + JSON.stringify(reloadRow) + " band " + reloadMarks?.summary?.band);
    check(Boolean(reloadRow?.label) && (reloadMarks?.summary?.labels || []).includes(firstAction.name), "still 10 must label the reloaded resolved site: " + JSON.stringify(reloadMarks?.summary?.labels));
    check(reloadRow?.resolved === true, "the reloaded site marker must keep its resolved ring state: " + JSON.stringify(reloadRow || null));
    check(reloadMarks?.summary?.band === "close", "still 10 must sit in the close marker band, got " + JSON.stringify(reloadMarks?.summary?.band));
    check(reloadAudit.consistent === true, "still 10 marker summary must count only on-screen uncovered markers with plates inside the canvas and clear of overlays: " + JSON.stringify(reloadAudit));
    check(reloadMarks?.pixel?.marker?.name === firstAction.name && (reloadMarks?.pixel?.meanDiff || 0) >= 12, "still 10 canvas pixel probe must show the reloaded site's marker against a clean control pixel: " + JSON.stringify(reloadMarks?.pixel));
    await screenshot("10-reloaded-site.png");
    const reloadAfter = await readMarkerView(firstAction.name);
    const reloadRowAfter = reloadAfter.summary?.markers?.find(entry => entry.name === firstAction.name) || null;
    record.reload.siteViewAfterCapture = { visible: reloadRowAfter?.visible === true, label: reloadRowAfter?.label || null, drawn: reloadAfter.summary?.drawn ?? null, labels: reloadAfter.summary?.labels || [] };
    check(reloadRowAfter?.visible === true && Boolean(reloadRowAfter?.label), "still 10 must still show the site marker and label after the capture: " + JSON.stringify(reloadRowAfter || null));
    // The Explore deck after reload shows the same progress. The modal may open on the last tab; select Explore again.
    await setPhase("explore-panel");
    await page.locator("#command-open-btn").click({ timeout: 20000 }).catch(() => {});
    await wait(300);
    const select = page.locator("#command-tab-select");
    if (await select.isVisible().catch(() => false)) await select.selectOption("explore");
    else await page.locator('[data-command-tab="explore"]').click();
    await page.locator("#command-panel-content .exploration-legend").waitFor({ state: "visible", timeout: 60000 });
    await page.waitForFunction(() => document.querySelectorAll("#command-panel-content .exploration-site").length > 0, null, { timeout: 60000 }).catch(() => {});
    await wait(400);
    await scrollPanelTo(null);
    await screenshot("11-reloaded-explore-panel.png");
    const reloadedPanelText = await page.locator("#command-panel-content").innerText().catch(() => "");
    record.reload.panelProgress = (reloadedPanelText.match(/SURVEY PROGRESS\s*\n?\s*(\d+%)/) || [])[1] || null;
    check(reloadedPanelText.includes(afterReload.progressPercent + "%"), "the reloaded Explore deck must show the saved survey progress " + afterReload.progressPercent + "%");

    // 10. Close the books.
    const finalState = await readState();
    record.totals = {
        explored: afterReload.totals.exploredTiles, frontier: afterReload.totals.frontierTiles, progress: afterReload.progressPercent,
        regionsSeen: afterReload.totals.regionsSeen, regionsCharted: afterReload.totals.regionsExplored,
        wonders: afterReload.totals.wondersStudied + "/" + afterReload.totals.wondersKnown,
        traces: afterReload.totals.tracesExplored + "/" + afterReload.totals.tracesKnown,
        settlements: afterReload.totals.settlementsContacted + "/" + afterReload.totals.settlementsKnown,
        routes: afterReload.totals.routesKnown, kingdoms: afterReload.totals.kingdomsKnown, unlocks: afterReload.totals.unlocks,
        reports: afterReload.reports.length, sitesKnown: afterReload.sites.filter(site => site.known).length, sitesTotal: afterReload.sites.length,
    };
    record.finalState = { ...finalState };
    record.performance = probeStats(mergeProbes(probeBefore, await finishProbe()));
    const perf = record.performance;
    say("performance", JSON.stringify({ overall: perf.overall, phases: Object.fromEntries(Object.entries(perf.phases).map(([name, stats]) => [name, { frames: stats.frames, p95: stats.frameP95, longTasks: stats.longTasks, drawP95: stats.drawP95, userP50: stats.userMsPerFrameP50 }])) }));
    // The low-end budget is the live exploration window, as in the release
    // low-end player sessions: the unpaused sweep across the frontier with the
    // real keyboard. Paused reading rasters, camera jumps and capture steps are
    // reported in performance.phases as diagnostics.
    const sweepStats = perf.phases.sweep || { frames: 0, frameP95: null, longTasks: null };
    check(perf.overall.frames >= 800, "the performance probe must measure enough frames, got " + perf.overall.frames);
    check(sweepStats.frames >= 600, "the live exploration window must measure enough frames, got " + sweepStats.frames);
    check(sweepStats.frameP95 <= BUDGET_P95_MS, `low-end explore window frame p95 must be <= ${BUDGET_P95_MS} ms, got ${sweepStats.frameP95}`);
    check(sweepStats.longTasks <= BUDGET_LONG_TASKS, `low-end explore window long tasks must be <= ${BUDGET_LONG_TASKS}, got ${sweepStats.longTasks}`);
    check(pageErrors.length === 0, "page errors: " + JSON.stringify(pageErrors.slice(0, 5)));
    check(consoleErrors.length === 0, "console errors: " + JSON.stringify(consoleErrors.slice(0, 5)));

    record.servedMarkersEnd = await fetchServedMarkers();
    check(record.servedMarkersEnd.every(entry => entry.ok), "the served fixed-build markers must still be present at the end of the run");
    if (LIVE_BASE) {
        record.servedAfter = await fetch(`${baseUrl}/version.json?after=${Date.now()}`, { cache: "no-store" }).then(response => response.json());
        check(record.servedAfter?.commit === APP_COMMIT && record.servedAfter?.version === VERSION,
            `live host changed during proof: start ${APP_COMMIT}/${VERSION}, end ${record.servedAfter?.commit}/${record.servedAfter?.version}`);
    }

    record.ok = failures.length === 0;
    record.checks = {
        totals: record.totals, sweep: record.sweep,
        landscapeVariety: record.landscapeVariety ? { cells: record.landscapeVariety.cells, distinct: record.landscapeVariety.distinct, authored: record.landscapeVariety.authored, longestRun: record.landscapeVariety.longestRun, adjacentSamePairs: record.landscapeVariety.adjacentSamePairs, regionDistinct: record.landscapeVariety.regionDistinct, regionLabels: record.landscapeVariety.regionLabels, labels: record.landscapeVariety.labels, missing: record.landscapeVariety.missing } : null,
        markers: {
            overview: record.overviewMarkers ? {
                band: record.overviewMarkers.summary?.band, cellPx: record.overviewMarkers.summary?.cellPx,
                drawn: record.overviewMarkers.summary?.drawn, painted: record.overviewMarkers.summary?.painted,
                covered: record.overviewMarkers.summary?.covered, offscreen: record.overviewMarkers.summary?.offscreen,
                kinds: record.overviewMarkers.summary?.kinds, resolved: record.overviewMarkers.summary?.resolved,
                labels: record.overviewMarkers.summary?.labels, labelBoxes: record.overviewMarkers.summary?.labelBoxes,
                overlays: record.overviewMarkers.summary?.overlays, audit: auditMarkerSummary(record.overviewMarkers.summary),
                overlay: record.overviewMarkers.overlay || null, atCapture: record.captureOverlays?.["01-sweep-overview.png"] || null,
                frame: record.overviewFrame || null,
                rows: (record.overviewMarkers.summary?.markers || []).map(row => ({ name: row.name, kind: row.kind, px: row.px, py: row.py, onScreen: row.onScreen, covered: row.covered, visible: row.visible, label: row.label })),
                pixel: record.overviewMarkers.pixel
            } : null,
            landscape: record.landscapeMarkers ? {
                band: record.landscapeMarkers.summary?.band, cellPx: record.landscapeMarkers.summary?.cellPx,
                drawn: record.landscapeMarkers.summary?.drawn, painted: record.landscapeMarkers.summary?.painted,
                covered: record.landscapeMarkers.summary?.covered, offscreen: record.landscapeMarkers.summary?.offscreen,
                kinds: record.landscapeMarkers.summary?.kinds, labels: record.landscapeMarkers.summary?.labels,
                labelBoxes: record.landscapeMarkers.summary?.labelBoxes, overlays: record.landscapeMarkers.summary?.overlays,
                audit: auditMarkerSummary(record.landscapeMarkers.summary), overlay: record.landscapeMarkers.overlay || null,
                pixel: record.landscapeMarkers.pixel
            } : null,
            close: record.travelShots.map(shot => ({ file: shot.file, name: shot.name, band: shot.markers?.band, drawn: shot.markers?.drawn, named: shot.markers?.named, covered: shot.markers?.covered, offscreen: shot.markers?.offscreen, row: shot.markers?.row || null, labels: shot.markers?.labels, audit: shot.audit || null, pixel: shot.pixel })),
            landscapeShots: record.landscapeShots.map(shot => ({ file: shot.file, landscape: shot.landscapeLabel, landingGround: shot.groundLabel || null, landingTint: shot.groundTint || null, drawn: shot.markers?.drawn, labels: shot.markers?.labels, ground: shot.ground || null, audit: shot.audit || null })),
            groundSignatures: record.groundSignatures || [], groundDistances: record.groundDistances || []
        },
        returnedStill: record.unload.returnView ? { file: "09-return-resolved-site.png", name: record.unload.returnView.name, band: record.unload.returnView.band, drawn: record.unload.returnView.drawn, marker: record.unload.returnView.marker, labels: record.unload.returnView.labels, audit: record.unload.returnView.audit, pixel: record.unload.returnView.pixel, afterCapture: record.unload.returnAfterCapture || null, reframedAttempts: record.unload.returnView.reframedAttempts || 0 } : null,
        reloadedStill: record.reload.siteView ? { file: "10-reloaded-site.png", name: record.reload.siteView.name, band: record.reload.siteView.band, drawn: record.reload.siteView.drawn, marker: record.reload.siteView.marker, labels: record.reload.siteView.labels, audit: record.reload.siteView.audit, pixel: record.reload.siteView.pixel, afterCapture: record.reload.siteViewAfterCapture || null, attempts: record.reload.siteView.attempts || 0 } : null,
        resolvedStills: record.siteActions.map(action => ({ kind: action.kind, file: action.shot?.file || null, hash: action.shot?.hash || null, inView: action.rowView?.inView === true, row: action.domCard })),
        wonderHamlet: record.wonderHamlet ? { file: record.wonderHamlet.file, zoom: record.wonderHamlet.zoom, entities: record.wonderHamlet.entities.map(entry => entry.id + "@" + entry.distance) } : null, siteActions: record.siteActions.map(action => ({ kind: action.kind, typeId: action.typeId, name: action.name, toast: action.toast, newUnlocks: action.newUnlocks.map(unlock => unlock.label), routes: action.newRoutes.length })),
        travelShots: record.travelShots.map(shot => shot.file), landscapeShots: record.landscapeShots.map(shot => ({ region: shot.region, landscape: shot.landscapeLabel, file: shot.file })),
        expeditions: record.expeditions.outcomes, tiers: record.fogTiers.points.map(entry => ({ label: entry.label, hidden: entry.tierHidden, view: entry.tierView })),
        unload: { chunkKey: unloadProbe.chunkKey, resident: unloadProbe.residentInRenderCache, inactive: inactiveStreamStates.includes(unloadProbe.streamState), streamState: unloadProbe.streamState, renderCacheSize: unloadProbe.renderCacheSize, distanceTiles: unloadProbe.distanceTiles, unloadedTotal: unloadProbe.metrics.unloaded, returnedTier: record.unload.returnedTier },
        reloadMismatches: mismatches, exploreWindow: { frames: sweepStats.frames, frameP95: sweepStats.frameP95, longTasks: sweepStats.longTasks }, overall: { frames: perf.overall.frames, frameP95: perf.overall.frameP95, longTasks: perf.overall.longTasks },
    };
    await writeFile(resolve(OUT, "proof.json"), JSON.stringify(record, null, 2));
    console.log("RESULT", JSON.stringify({
        ok: record.ok, failures, totals: record.totals,
        sweep: { presses: record.sweep.presses, durationMs: record.sweep.durationMs, distanceTiles: record.sweep.distanceTiles, exploredAfter: record.sweep.exploredAfter },
        performance: { frames: perf.overall.frames, p50: perf.overall.frameP50, p95: perf.overall.frameP95, max: perf.overall.frameMax, longTasks: perf.overall.longTasks, phases: Object.fromEntries(Object.entries(perf.phases).map(([name, stats]) => [name, { frames: stats.frames, p95: stats.frameP95, lt: stats.longTasks }])) },
        screenshots: record.screenshots, out: OUT,
    }, null, 2));
    if (failures.length) process.exitCode = 1;
} catch (error) {
    record.error = String(error?.stack || error);
    record.pageErrors = pageErrors;
    record.consoleErrors = consoleErrors;
    record.ok = false;
    await writeFile(resolve(OUT, "proof.json"), JSON.stringify(record, null, 2)).catch(() => {});
    console.error("PROOF_ERROR", error);
    process.exitCode = 1;
} finally {
    await browser.close().catch(() => {});
    if (server) await new Promise(done => server.close(done));
}
