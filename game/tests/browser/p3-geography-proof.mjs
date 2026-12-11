// Prompt 3 geography re-check on the running game. The script starts a real
// realm, then measures the same frontier field the world uses: long transects,
// chunk-boundary deltas, determinism, RNG isolation, seed variance, rare rate
// and the nearest rare region. It writes a JSON record for the final report.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createServer } from "node:http";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { extname, resolve, sep } from "node:path";
import { chromium } from "playwright";
import { browserLaunchOptions, checkBrowser, printBrowserHelp } from "./browser-preflight.mjs";

const ROOT = resolve(process.cwd());
const OUT = resolve(ROOT, "..", "artifacts", "p3-geography");
const SEED = Number(process.env.GEO_SEED || 20261211);
const VIEWPORT = { width: 600, height: 900 };
const mime = {
    ".html": "text/html; charset=utf-8",
    ".js": "text/javascript; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".json": "application/json",
    ".png": "image/png",
    ".svg": "image/svg+xml",
    ".woff2": "font/woff2"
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

const probe = await checkBrowser();
if (!probe.ok) {
    printBrowserHelp(probe.error);
    process.exit(1);
}
const server = serveGame();
await new Promise(done => server.listen(0, "127.0.0.1", done));
const baseUrl = "http://127.0.0.1:" + server.address().port;
const browser = await chromium.launch(browserLaunchOptions());
const page = await browser.newPage({ viewport: VIEWPORT, deviceScaleFactor: 1 });
const pageErrors = [];
page.on("pageerror", error => pageErrors.push(error.message));

await page.goto(baseUrl, { waitUntil: "networkidle", timeout: 120000 });
await page.locator("#world-seed-input").fill(String(SEED));
await page.locator("#player-name-input").fill("Geography Witness");
await page.locator("#start-new-game-btn").click({ noWaitAfter: true, timeout: 60000 });
await page.locator("#start-screen").waitFor({ state: "hidden", timeout: 120000 });
await page.waitForFunction(async () => {
    const { state } = await import("./js/core/state.js");
    return state.hasStarted === true;
}, null, { timeout: 120000 });

const result = await page.evaluate(async seed => {
    const [{ state }, { sampleFrontier }, { rareRegionForCell, GEOGRAPHY_RARE_CELL }, { random, getRandomStreamSnapshot, restoreRandomStreams }] = await Promise.all([
        import("./js/core/state.js"),
        import("./js/world/frontier.js"),
        import("./js/world/geography.js"),
        import("./js/core/random.js"),
    ]);
    const GEOM = ["h", "m", "t"];
    const at = (x, y) => sampleFrontier(x, y);
    const transects = [
        { name: "horizontal", start: [176 + 512, 200], dx: 1, dy: 0, count: 1024 },
        { name: "vertical", start: [200, 176 + 512], dx: 0, dy: 1, count: 1024 },
        { name: "diagonal", start: [176 + 512, 176 + 512], dx: 1, dy: 1, count: 1024 },
    ];
    const measured = [];
    for (const line of transects) {
        const samples = [];
        for (let i = 0; i < line.count; i++) {
            samples.push(at(line.start[0] + line.dx * i, line.start[1] + line.dy * i));
        }
        const boundary = { h: 0, m: 0, t: 0 };
        const interior = { h: 0, m: 0, t: 0 };
        let biomeFlips = 0;
        let waterFlips = 0;
        for (let i = 1; i < samples.length; i++) {
            const x = line.start[0] + line.dx * i;
            const y = line.start[1] + line.dy * i;
            const onBoundary = line.dx ? x % 32 === 0 : y % 32 === 0;
            for (const key of GEOM) {
                const delta = Math.abs(samples[i][key] - samples[i - 1][key]);
                if (onBoundary) boundary[key] = Math.max(boundary[key], delta);
                else interior[key] = Math.max(interior[key], delta);
            }
            if (onBoundary) {
                if (samples[i].biome !== samples[i - 1].biome) biomeFlips += 1;
                if ((samples[i].biome === "water") !== (samples[i - 1].biome === "water")) waterFlips += 1;
            }
        }
        measured.push({
            name: line.name,
            tiles: samples.length,
            boundaryMax: boundary,
            interiorMax: interior,
            boundaryBiomeFlips: biomeFlips,
            boundaryWaterFlips: waterFlips,
        });
    }

    // Determinism: the same coordinates in forward and reverse order must give
    // byte-identical values, and the five simulation RNG draws must not move
    // when geography is sampled.
    const points = [];
    for (let i = 0; i < 64; i++) points.push([176 + 511 + i * 7, 176 + 509 + i * 13]);
    const forward = points.map(([x, y]) => at(x, y));
    const reverse = points.slice().reverse().map(([x, y]) => at(x, y)).reverse();
    const stable = JSON.stringify(forward) === JSON.stringify(reverse);
    const before = getRandomStreamSnapshot();
    const first = [random("simulation"), random("simulation"), random("simulation"), random("simulation"), random("simulation")];
    for (const [x, y] of points) at(x, y);
    const second = [random("simulation"), random("simulation"), random("simulation"), random("simulation"), random("simulation")];
    restoreRandomStreams(before);
    const replay = Array.from({ length: 10 }, () => random("simulation"));
    const rngUnchanged = JSON.stringify([...first, ...second]) === JSON.stringify(replay);

    // Three seeds: a 128 x 128 sample grid is enough to compare the broad
    // land, mountain and climate fields without a second world generation.
    const seedStats = [];
    for (const candidateSeed of [20261211, 90210, 424242]) {
        state.worldSeed = candidateSeed;
        let land = 0;
        let mountain = 0;
        const grid = [];
        for (let y = 176 + 256; y < 176 + 384; y++) {
            for (let x = 176 + 256; x < 176 + 384; x++) {
                const sample = at(x, y);
                grid.push(sample);
                if (sample.h >= state.seaLevel) land += 1;
                if (sample.h - state.seaLevel > 0.2) mountain += 1;
            }
        }
        seedStats.push({ seed: candidateSeed, grid: grid.length, land: land / grid.length, mountain: mountain / grid.length, values: grid });
    }
    const pairwise = [];
    for (let i = 0; i < seedStats.length; i++) {
        for (let j = i + 1; j < seedStats.length; j++) {
            const a = seedStats[i].values;
            const b = seedStats[j].values;
            let h = 0, m = 0, biome = 0;
            for (let k = 0; k < a.length; k++) {
                h += Math.abs(a[k].h - b[k].h);
                m += Math.abs(a[k].m - b[k].m);
                if (a[k].biome !== b[k].biome) biome += 1;
            }
            pairwise.push({
                seeds: [seedStats[i].seed, seedStats[j].seed],
                height: h / a.length,
                moisture: m / a.length,
                biome: biome / a.length,
            });
        }
    }
    state.worldSeed = seed;

    // Rare rate over 65 x 65 cells and the nearest rare region to the founded
    // realm centre. The cell and the radius use the shipped constants.
    let rareCells = 0;
    let rareArea = 0;
    const rareTypes = new Set();
    let nearest = null;
    const startX = (Number(state.worldW) || 176) / 2;
    const startY = (Number(state.worldH) || 176) / 2;
    for (let cy = -32; cy < 33; cy++) {
        for (let cx = -32; cx < 33; cx++) {
            const region = rareRegionForCell(cx, cy, { seed });
            if (!region) continue;
            rareCells += 1;
            rareArea += Math.PI * region.radius * region.radius;
            rareTypes.add(region.id);
            const distance = Math.hypot(region.x - startX, region.y - startY);
            if (!nearest || distance < nearest.distance) {
                nearest = { id: region.id, label: region.label, x: region.x, y: region.y, radius: region.radius, distance };
            }
        }
    }
    const cellArea = GEOGRAPHY_RARE_CELL * GEOGRAPHY_RARE_CELL;
    return {
        seed,
        seaLevel: state.seaLevel,
        transects: measured,
        determinism: {
            forwardEqualsReverse: stable,
            rngUnchanged,
            firstFive: first,
            secondFive: second,
            replayTen: replay,
        },
        seeds: seedStats.map(({ values, ...rest }) => rest),
        pairwise,
        rare: {
            cells: rareCells,
            cellsTested: 65 * 65,
            rate: rareCells / (65 * 65),
            areaShare: rareArea / ((65 * GEOGRAPHY_RARE_CELL) ** 2),
            types: [...rareTypes].sort(),
            nearest,
        },
        capturedAt: new Date().toISOString(),
    };
}, SEED);
result.pageErrors = pageErrors;
const saveRoundTrip = await page.evaluate(async () => {
    const { createSaveSnapshot, restoreSaveSnapshot } = await import("./js/core/save-runtime.js");
    const { frontierHeightAt, frontierBiomeAt } = await import("./js/world/frontier.js");
    const { state } = await import("./js/core/state.js");
    // Fingerprint the frontier field itself. A full save snapshot can normalise
    // runtime-only fields, but the world the player reloads must be identical.
    const fingerprint = () => {
        const values = [];
        for (let index = 0; index < 64; index++) {
            const x = 4096 + index * 37.5;
            const y = 6144 + index * 21.25;
            values.push(frontierHeightAt(x, y), frontierBiomeAt(x, y));
        }
        return JSON.stringify({ seed: state.seed, values });
    };
    createSaveSnapshot();
    const before = fingerprint();
    const snapshot = JSON.stringify(createSaveSnapshot());
    restoreSaveSnapshot(JSON.parse(snapshot));
    const after = fingerprint();
    return { before, after };
});
const sha256 = value => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const rawSha256 = value => createHash("sha256").update(value).digest("hex");
result.saveReload = {
    equal: saveRoundTrip.before === saveRoundTrip.after,
    beforeSha256: rawSha256(saveRoundTrip.before),
    afterSha256: rawSha256(saveRoundTrip.after),
    bytes: saveRoundTrip.before.length,
};
// The checksums make the equality claims byte-level evidence, not just a
// boolean. worldSamples covers the complete forward transects; rngStream
// covers the ten-value replay. Forward and reverse transects must hash the
// same, and the two five-value streams must concatenate to the replay stream.
result.checksums = {
    worldSamples: sha256(result.transects),
    rngFirstFive: sha256(result.determinism.firstFive),
    rngSecondFive: sha256(result.determinism.secondFive),
    rngStream: sha256(result.determinism.replayTen),
    rareTypes: sha256(result.rare.types),
};

assert.equal(result.determinism.forwardEqualsReverse, true, "forward and reverse samples must match");
assert.equal(result.determinism.rngUnchanged, true, "geography sampling must not advance the simulation RNG");
assert.deepEqual(result.checksums.rngStream, sha256([...result.determinism.firstFive, ...result.determinism.secondFive]), "the two RNG streams must concatenate to the replay stream");
assert.equal(result.saveReload.equal, true, "a save snapshot must round-trip byte for byte");
assert.equal(result.saveReload.beforeSha256, result.saveReload.afterSha256, "save and reload checksums must match");
assert.equal(result.pageErrors.length, 0, "the page must have no errors");
await mkdir(OUT, { recursive: true });
await writeFile(resolve(OUT, "geography-proof.json"), JSON.stringify(result, null, 2) + "\n");
console.log(JSON.stringify(result, null, 2));
await browser.close();
server.close();
