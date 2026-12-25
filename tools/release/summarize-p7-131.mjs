// Adds the Prompt 7 world-content player-proof block to the 3.131.0 summary.
// Usage: node tools/release/summarize-p7-131.mjs <40-hex-measuredCommit>
// Reads artifacts/p7-world-content/live-{canonical,mirror}-<short>/proof.json.
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(HERE, "../..");
const R = String(process.argv[2] || "").toLowerCase();
if (!/^[0-9a-f]{40}$/.test(R)) {
    console.error("usage: summarize-p7-131.mjs <40-hex-measuredCommit>");
    process.exit(2);
}
const SHORT = R.slice(0, 8);
const VERSION = "3.131.0";
const HOSTS = {
    canonical: "https://kings-and-cards.pages.dev",
    mirror: "https://dulle1846.github.io/ulmweb",
};
const readJson = rel => JSON.parse(readFileSync(resolve(REPO, rel), "utf8"));
const summaryPath = resolve(REPO, "artifacts/player-session-final/summary.json");
const summary = readJson("artifacts/player-session-final/summary.json");
const block = { measuredHostCommit: R, servedVersion: VERSION, canonical: null, mirror: null };
for (const side of ["canonical", "mirror"]) {
    const captures = `artifacts/p7-world-content/live-${side}-${SHORT}/`;
    const proof = readJson(`${captures}proof.json`);
    if (proof.ok !== true || !Array.isArray(proof.failures) || proof.failures.length) throw new Error(`p7 proof ${side} is not ok`);
    if (String(proof.appCommit || "").toLowerCase() !== R) throw new Error(`p7 proof ${side} commit ${proof.appCommit} differs from ${R}`);
    if (proof.version !== VERSION) throw new Error(`p7 proof ${side} version ${proof.version} differs from ${VERSION}`);
    const window = proof.checks?.exploreWindow || {};
    const known = proof.explorationAfterSweep?.knownByKind || {};
    block[side] = {
        host: HOSTS[side],
        captures,
        proof: `${captures}proof.json`,
        ok: true,
        commit: String(proof.appCommit).toLowerCase(),
        version: proof.version,
        generatedAt: proof.generatedAt,
        screenshots: Array.isArray(proof.screenshots) ? proof.screenshots.length : 0,
        exploreWindow: { frames: window.frames, p95Ms: window.frameP95, longTasks: window.longTasks },
        overall: { frames: proof.checks?.overall?.frames, p95Ms: proof.checks?.overall?.frameP95, longTasks: proof.checks?.overall?.longTasks },
        sweep: {
            presses: proof.sweep?.presses, durationMs: proof.sweep?.durationMs, distanceTiles: proof.sweep?.distanceTiles,
            exploredAfter: proof.sweep?.exploredAfter, frontierChunks: proof.sweep?.frontierChunks,
        },
        landscapes: proof.explorationAfterSweep?.landscapes || [],
        landscapeVariety: proof.checks?.landscapeVariety ? {
            cells: proof.checks.landscapeVariety.cells, distinct: proof.checks.landscapeVariety.distinct,
            authored: proof.checks.landscapeVariety.authored, longestRunCells: proof.checks.landscapeVariety.longestRun?.cells,
            adjacentSamePairs: proof.checks.landscapeVariety.adjacentSamePairs, regionDistinct: proof.checks.landscapeVariety.regionDistinct,
        } : null,
        markers: proof.checks?.markers ? {
            overview: {
                band: proof.checks.markers.overview?.band, cellPx: proof.checks.markers.overview?.cellPx,
                painted: proof.checks.markers.overview?.painted, drawn: proof.checks.markers.overview?.drawn,
                covered: proof.checks.markers.overview?.covered, offscreen: proof.checks.markers.overview?.offscreen,
                kinds: proof.checks.markers.overview?.kinds || null,
                labels: proof.checks.markers.overview?.labels?.length || 0, labelNames: proof.checks.markers.overview?.labels || [],
                pixelDiff: proof.checks.markers.overview?.pixel?.meanDiff ?? null,
                eventCardAtCapture: proof.checks.markers.overview?.atCapture?.eventCard ?? null,
            },
            landscape: {
                band: proof.checks.markers.landscape?.band, cellPx: proof.checks.markers.landscape?.cellPx,
                painted: proof.checks.markers.landscape?.painted, drawn: proof.checks.markers.landscape?.drawn,
                covered: proof.checks.markers.landscape?.covered, offscreen: proof.checks.markers.landscape?.offscreen,
                labels: proof.checks.markers.landscape?.labels?.length || 0, labelNames: proof.checks.markers.landscape?.labels || [],
                pixelDiff: proof.checks.markers.landscape?.pixel?.meanDiff ?? null,
            },
            close: (proof.checks.markers.close || []).map(row => ({ file: row.file, band: row.band, drawn: row.drawn, named: row.named, labels: row.labels?.length || 0 })),
            landscapeShotsDrawn: (proof.checks.markers.landscapeShots || []).filter(row => (row.drawn || 0) >= 1).length,
            landscapeShots: (proof.checks.markers.landscapeShots || []).map(row => ({
                file: row.file, landscape: row.landscape, landingGround: row.landingGround || null,
                drawn: row.drawn, labels: row.labels, ground: row.ground || null,
            })),
            groundDistances: proof.checks.markers.groundDistances || [],
            returnedStill: proof.checks.markers.returnedStill ? {
                file: proof.checks.markers.returnedStill.file, name: proof.checks.markers.returnedStill.name,
                band: proof.checks.markers.returnedStill.band, marker: proof.checks.markers.returnedStill.marker,
                pixelDiff: proof.checks.markers.returnedStill.pixel?.meanDiff ?? null,
            } : null,
            reloadedStill: proof.checks.markers.reloadedStill ? {
                file: proof.checks.markers.reloadedStill.file, name: proof.checks.markers.reloadedStill.name,
                band: proof.checks.markers.reloadedStill.band, marker: proof.checks.markers.reloadedStill.marker,
                pixelDiff: proof.checks.markers.reloadedStill.pixel?.meanDiff ?? null,
            } : null,
        } : null,
        resolvedStills: (proof.checks?.resolvedStills || []).map(row => ({
            kind: row.kind, file: row.file, hash: row.hash, inView: row.inView,
            resolved: /STUDIED|EXPLORED|CONTACTED|RESOLVED/i.test(String(row.row || "")),
        })),
        wonderHamlet: proof.checks?.wonderHamlet ? {
            file: proof.checks.wonderHamlet.file, zoom: proof.checks.wonderHamlet.zoom,
            entities: (proof.checks.wonderHamlet.entities || []).length,
        } : null,
        knownByKind: Object.fromEntries(Object.entries(known).map(([kind, list]) => [kind, Array.isArray(list) ? list.length : 0])),
        siteActions: (proof.siteActions || []).map(action => ({
            kind: action.kind, typeId: action.typeId, name: action.name, regionId: action.regionId,
            reward: action.reward, cost: action.cost, goldDelta: action.goldDelta, foodDelta: action.foodDelta,
            newUnlocks: (action.newUnlocks || []).map(entry => entry.label || entry.id || String(entry)),
            newRoutes: action.newRoutes || [], resolved: action.resolved === true, status: action.status,
        })),
        staff: { goldSpent: proof.staff?.goldSpent, foodSpent: proof.staff?.foodSpent },
        expeditions: {
            dispatched: (proof.expeditions?.dispatched || []).map(row => ({
                kind: row.kind, target: row.target, name: row.name, goldDelta: row.goldDelta, foodDelta: row.foodDelta,
            })),
            outcomes: proof.expeditions?.outcomes || null,
        },
        fogTiers: (proof.fogTiers?.points || []).map(point => ({ label: point.label, ledgerTier: point.tierHidden, viewTier: point.tierView })),
        unload: {
            chunkKey: proof.unload?.chunkKey, distanceTiles: proof.unload?.distanceTiles, tileTier: proof.unload?.tierHidden,
            streamState: proof.unload?.streamState, streamCounts: proof.unload?.streamCounts || null,
            returnedTier: proof.unload?.returnedTier?.tierView ?? null, travelledTo: proof.unloadTravel?.name ?? null,
        },
        reload: { importStatus: proof.reload?.importStatus, mismatches: proof.reload?.mismatches || [], panelProgress: proof.reload?.panelProgress },
        totals: proof.totals || null,
        pageErrors: proof.pageErrors, consoleErrors: proof.consoleErrors,
    };
}
summary.p7WorldContent = block;
writeFileSync(summaryPath, `${JSON.stringify(summary, null, 2)}\n`);
console.log("p7 summary written", {
    canonical: block.canonical.exploreWindow, mirror: block.mirror.exploreWindow,
    landscapes: block.canonical.landscapes, siteActions: block.canonical.siteActions.map(a => `${a.kind}:${a.typeId}`),
});
