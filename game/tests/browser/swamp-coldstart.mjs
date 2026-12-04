// Cold-start comparison for the shipped low-end profile.
//
// The swamp and savanna scenarios run through the same low-end harness with
// the same seed, viewport, 4x CPU throttle, software Canvas2D, 70% render
// scale, 85% forest cover, measurement durations and no warm-up. Each scenario
// starts a fresh browser process, so neither inherits a browser cache from the
// other. The swamp run is measured after savanna so the baseline is established
// on the same machine and in the same invocation. The contract is that the
// swamp missed-frame share stays within two percentage points of the baseline,
// that its instrumented app-work p95 leaves at least a 3 ms slice of the
// 16.7 ms frame unused, and that neither run produces a long task. The harness
// applies its absolute budget to active app frames. The relative stat is the
// active over-33 share, not p95: p95 jumps from 16.7 to 33.4 as the share
// crosses five percent, so a 0.1 ms allowance turns a half-point difference
// into a full failed run. Raw and active p95 stay in the report.
//
// Run locally:
//   npm run test:coldstart:compare
// Against the deployed build:
//   PERF_BASE_URL=https://kings-and-cards.pages.dev npm run test:coldstart:compare
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { copyFile, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { resolve } from "node:path";

const ROOT = resolve(process.cwd());
const ARTIFACTS = resolve(ROOT, "..", "artifacts");
const REPORT = resolve(ARTIFACTS, "low-end-performance.json");
const BASE_URL = process.env.PERF_BASE_URL ? new URL(process.env.PERF_BASE_URL).origin : "";
const SEED = 20261152;
const FORESTS = 85;
const YEARS = 2;
const RENDER_SCALE = 70;
const QUIET_MS = Number(process.env.PERF_QUIET_MS || 8000);
// The raw p95 jumps a whole vsync tick when the missed-frame share crosses
// five percent, so it cannot carry a sub-millisecond relative comparison.
// Compare the actual missed-frame share; the absolute 15% budget stays.
const OVER33_RELATIVE_TOLERANCE_PCT = 2;
const APP_WORK_TOLERANCE_MS = 3;

const SCENARIOS = [
    { name: "savanna", climate: "savanna" },
    { name: "swamp", climate: "swamp" }
];

await mkdir(ARTIFACTS, { recursive: true });

function runScenario({ name, climate }) {
    const startedAt = Date.now();
    const nonce = randomUUID();
    const env = {
        ...process.env,
        PERF_RUN_NONCE: nonce,
        PERF_CLIMATE: climate,
        PERF_FORESTS: String(FORESTS),
        PERF_SEED: String(SEED),
        PERF_YEARS: String(YEARS),
        PERF_RENDER_SCALE: String(RENDER_SCALE),
        PERF_SOFTWARE_CANVAS: "1",
        // This comparison is the cold-start contract: no warm-up exclusion.
        PERF_WARMUP_MS: "0",
        PERF_QUIET_MS: String(QUIET_MS),
        ...(BASE_URL ? { PERF_BASE_URL: BASE_URL } : {})
    };
    const result = spawnSync(process.execPath, ["tests/browser/low-end-performance.mjs"], {
        cwd: ROOT,
        env,
        encoding: "utf8",
        maxBuffer: 64 * 1024 * 1024
    });
    return {
        name,
        climate,
        nonce,
        startedAt,
        status: result.status,
        signal: result.signal,
        stdout: result.stdout || "",
        stderr: result.stderr || ""
    };
}

async function readReport(run) {
    try {
        const report = JSON.parse(await readFile(REPORT, "utf8"));
        const generatedAt = Date.parse(report.generatedAt);
        // A failed launch can leave the previous scenario's report behind. A
        // comparison against that report would silently compare a climate to
        // itself, so require the nonce this invocation passed to its child.
        if (report.runNonce !== run.nonce) {
            throw new Error("report nonce " + report.runNonce + " does not match this run");
        }
        if (!Number.isFinite(generatedAt) || generatedAt < run.startedAt) {
            throw new Error("stale report from " + report.generatedAt + " (run started " + new Date(run.startedAt).toISOString() + ")");
        }
        if (report.climate !== run.climate) {
            throw new Error("report climate " + report.climate + " does not match " + run.climate);
        }
        await copyFile(REPORT, resolve(ARTIFACTS, "swamp-coldstart-" + run.name + ".json"));
        return report;
    } catch (error) {
        throw new Error("No fresh report for " + run.name + ": " + error.message + "\n" + run.stderr.slice(-4000));
    }
}

function quietPhase(report) {
    const phase = report.phases?.find(entry => entry.name === "quiet-early-realm");
    assert.ok(phase, "quiet-early-realm phase is missing");
    return phase;
}

function activeOver33(phase) {
    return phase.activeOver33Pct ?? phase.over33Pct;
}


const reports = {};
for (const scenario of SCENARIOS) {
    await rm(REPORT, { force: true });
    const run = runScenario(scenario);
    await writeFile(resolve(ARTIFACTS, "swamp-coldstart-" + scenario.name + ".log"), run.stdout + run.stderr);
    reports[scenario.name] = { run, report: await readReport(run) };
}

const savanna = reports.savanna;
const swamp = reports.swamp;
const savannaQuiet = quietPhase(savanna.report);
const swampQuiet = quietPhase(swamp.report);

const swampAppWork = Number(swampQuiet.probe?.appWorkP95Ms);
const savannaAppWork = Number(savannaQuiet.probe?.appWorkP95Ms);
const hasAppWork = Number.isFinite(swampAppWork) && Number.isFinite(savannaAppWork);
const comparison = {
    schema: 1,
    baseUrl: BASE_URL || "local",
    generatedAt: new Date().toISOString(),
    conditions: {
        seed: SEED,
        forests: FORESTS,
        years: YEARS,
        renderScale: RENDER_SCALE,
        cpuThrottle: swamp.report.cpuThrottle,
        softwareCanvas: swamp.report.softwareCanvas,
        viewport: swamp.report.viewport,
        warmupMs: 0,
        quietMs: QUIET_MS
    },
    savanna: {
        exitCode: savanna.run.status,
        phase: savannaQuiet,
        pageErrors: savanna.report.pageErrors || [],
        consoleErrors: savanna.report.consoleErrors || []
    },
    swamp: {
        exitCode: swamp.run.status,
        phase: swampQuiet,
        pageErrors: swamp.report.pageErrors || [],
        consoleErrors: swamp.report.consoleErrors || []
    },
    comparison: {
        p95DeltaMs: Math.round((swampQuiet.p95FrameMs - savannaQuiet.p95FrameMs) * 10) / 10,
        swampOver33Pct: activeOver33(swampQuiet),
        savannaOver33Pct: activeOver33(savannaQuiet),
        over33DeltaPct: Math.round((activeOver33(swampQuiet) - activeOver33(savannaQuiet)) * 1000) / 1000,
        swampAtOrBelowBaseline: activeOver33(swampQuiet) <= activeOver33(savannaQuiet) + OVER33_RELATIVE_TOLERANCE_PCT,
        appWorkDeltaMs: hasAppWork
            ? Math.round((swampAppWork - savannaAppWork) * 10) / 10
            : null,
        swampLongTasks: swampQuiet.longTasks,
        savannaLongTasks: savannaQuiet.longTasks
    }
};
await writeFile(resolve(ARTIFACTS, "swamp-coldstart-report.json"), JSON.stringify(comparison, null, 2) + "\n");

const failures = [];
if (savanna.run.status !== 0) failures.push("savanna harness exited " + savanna.run.status);
if (swamp.run.status !== 0) failures.push("swamp harness exited " + swamp.run.status);
if ((savanna.report.pageErrors || []).length) failures.push("savanna page errors: " + savanna.report.pageErrors.join(" | "));
if ((swamp.report.pageErrors || []).length) failures.push("swamp page errors: " + swamp.report.pageErrors.join(" | "));
if ((savanna.report.consoleErrors || []).length) failures.push("savanna console errors: " + savanna.report.consoleErrors.join(" | "));
if ((swamp.report.consoleErrors || []).length) failures.push("swamp console errors: " + swamp.report.consoleErrors.join(" | "));
if (savannaQuiet.longTasks !== 0) failures.push("savanna baseline has " + savannaQuiet.longTasks + " long tasks");
if (swampQuiet.longTasks !== 0) failures.push("swamp cold start has " + swampQuiet.longTasks + " long tasks");
if (activeOver33(swampQuiet) > activeOver33(savannaQuiet) + OVER33_RELATIVE_TOLERANCE_PCT) {
    failures.push("swamp active over-33 share " + activeOver33(swampQuiet)
        + "% exceeds savanna baseline " + activeOver33(savannaQuiet)
        + "% by more than " + OVER33_RELATIVE_TOLERANCE_PCT + " percentage points");
}
if (!Number.isFinite(savannaAppWork)) {
    failures.push("savanna baseline did not report app-work p95; the relative gate would silently disappear");
}
if (!Number.isFinite(swampAppWork)) {
    failures.push("swamp cold start did not report app-work p95; the relative gate would silently disappear");
}
if (hasAppWork && swampAppWork > savannaAppWork + APP_WORK_TOLERANCE_MS) {
    failures.push("swamp app-work p95 " + swampAppWork + "ms exceeds savanna baseline "
        + savannaAppWork + "ms by more than " + APP_WORK_TOLERANCE_MS + "ms");
}

console.log("SWAMP_COLDSTART " + JSON.stringify({
    ok: failures.length === 0,
    baseUrl: comparison.baseUrl,
    swamp: {
        p95FrameMs: swampQuiet.p95FrameMs,
        p95DrawMs: swampQuiet.canvasDrawP95Ms,
        p95AppWorkMs: Number.isFinite(swampAppWork) ? swampAppWork : null,
        longTasks: swampQuiet.longTasks,
        longTaskMaxMs: swampQuiet.longTaskMaxMs,
        renderScale: swamp.report.renderScale,
        cpuThrottle: swamp.report.cpuThrottle
    },
    savanna: {
        p95FrameMs: savannaQuiet.p95FrameMs,
        p95DrawMs: savannaQuiet.canvasDrawP95Ms,
        p95AppWorkMs: Number.isFinite(savannaAppWork) ? savannaAppWork : null,
        longTasks: savannaQuiet.longTasks,
        longTaskMaxMs: savannaQuiet.longTaskMaxMs,
        renderScale: savanna.report.renderScale,
        cpuThrottle: savanna.report.cpuThrottle
    },
    deltaMs: comparison.comparison.p95DeltaMs,
    failures,
    report: "../artifacts/swamp-coldstart-report.json"
}));

if (failures.length) {
    console.error("COLDSTART COMPARISON FAILED\n" + failures.join("\n"));
    process.exit(1);
}
