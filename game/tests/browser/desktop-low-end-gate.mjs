// Desktop low-end player action gate (CI).
//
// Runs the real P4 player playtest in a desktop context at 600x900 CSS pixels,
// DPR 2, 4x CPU throttle and software canvas with the published default
// settings (render scale 100 %, 60 fps limit, full forest detail). The playtest
// drives only visible player controls: start a new realm, wheel and button
// zoom, keyboard travel in all four directions, reverse travel, minimap jumps
// and home return. The action window is judged by the unchanged budget:
// frame p95 <= 55 ms and <= 50 long tasks.
//
// The decision uses desktop-low-end-gate-rules.mjs; its negative controls run
// first so the same run proves that an over-budget window is rejected. The
// gate exits non-zero when the budget is exceeded or the proof fails.
import { spawn } from "node:child_process";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import process from "node:process";
import { checkBrowser, printBrowserHelp } from "./browser-preflight.mjs";
import {
    DESKTOP_LOW_END_BUDGET,
    DESKTOP_LOW_END_GATE_ID,
    DESKTOP_LOW_END_PROFILE,
    DESKTOP_LOW_END_SETTINGS,
    desktopLowEndNegativeControlsPass,
    evaluateDesktopLowEndGate,
    runDesktopLowEndNegativeControls,
} from "./desktop-low-end-gate-rules.mjs";

const gameRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
process.chdir(gameRoot);
const OUT_DIR = resolve(gameRoot, "..", "artifacts", "desktop-low-end-gate");
const GATE_FILE = resolve(gameRoot, "..", "artifacts", "desktop-low-end-gate.json");
const PROOF_FILE = resolve(OUT_DIR, "desktop-low.json");
const PROOF_OUT_ARG = "../artifacts/desktop-low-end-gate";

const negativeControls = runDesktopLowEndNegativeControls();
console.log("DESKTOP_LOW_END_NEGATIVE_CONTROLS " + JSON.stringify({
    atBudgetAccepted: negativeControls.atBudgetAccepted,
    underBudgetAccepted: negativeControls.underBudgetAccepted,
    overP95Rejected: negativeControls.overP95Rejected,
    overLongTasksRejected: negativeControls.overLongTasksRejected,
    tooFewFramesRejected: negativeControls.tooFewFramesRejected,
    missingMetricsRejected: negativeControls.missingMetricsRejected,
    overP95Failures: negativeControls.details.overP95.failures,
    overLongTasksFailures: negativeControls.details.overLongTasks.failures,
}));
if (!desktopLowEndNegativeControlsPass(negativeControls)) {
    console.error("Desktop low-end gate negative controls failed: the gate must reject over-budget measurements.");
    process.exit(2);
}

const probe = await checkBrowser();
if (!probe.ok) {
    printBrowserHelp(probe.error);
    process.exit(1);
}
await mkdir(OUT_DIR, { recursive: true });

console.log("Running the desktop low-end player playtest: 600x900 CSS px, DPR 2, 4x CPU throttle, software canvas, published default settings...");
const childCode = await new Promise((resolveExit, reject) => {
    const child = spawn(process.execPath, [resolve(gameRoot, "tests/browser/p4-player-playtest.mjs")], {
        cwd: gameRoot,
        env: {
            ...process.env,
            P4_SCENARIO: DESKTOP_LOW_END_PROFILE.name,
            P4_OUT: PROOF_OUT_ARG,
            P4_SEED: process.env.P4_SEED || "204",
        },
        stdio: "inherit",
    });
    child.on("error", reject);
    child.on("close", status => resolveExit(status ?? 1));
});

const generatedAt = new Date().toISOString();
let proof = null;
const failures = [];
if (childCode !== 0) failures.push(`the desktop low-end player playtest exited ${childCode}`);
try {
    proof = JSON.parse(await readFile(PROOF_FILE, "utf8"));
} catch (error) {
    failures.push(`the desktop low-end player proof JSON is missing or invalid: ${error.message}`);
}

let gate = evaluateDesktopLowEndGate({
    frames: proof?.performance?.frames,
    frameP95: proof?.performance?.frameP95,
    longTaskCount: proof?.performance?.longTaskCount,
});
if (proof) {
    if (proof.proof !== "p4-player-playtest") failures.push("proof kind is not p4-player-playtest");
    if (proof.scenario !== DESKTOP_LOW_END_PROFILE.name) failures.push(`scenario ${proof.scenario} is not ${DESKTOP_LOW_END_PROFILE.name}`);
    if (proof.ok !== true) failures.push("the player playtest recorded failures: " + JSON.stringify(proof.failures || []).slice(0, 2000));
    const profile = proof.profile || {};
    if (profile.name !== DESKTOP_LOW_END_PROFILE.name) failures.push(`profile name ${profile.name} is not ${DESKTOP_LOW_END_PROFILE.name}`);
    if (Number(profile.viewport?.width) !== DESKTOP_LOW_END_PROFILE.viewport.width || Number(profile.viewport?.height) !== DESKTOP_LOW_END_PROFILE.viewport.height) {
        failures.push("profile viewport is not 600x900 CSS pixels: " + JSON.stringify(profile.viewport));
    }
    if (Number(profile.dpr) !== DESKTOP_LOW_END_PROFILE.dpr) failures.push(`profile DPR ${profile.dpr} is not ${DESKTOP_LOW_END_PROFILE.dpr}`);
    if (Number(profile.cpuThrottle) !== DESKTOP_LOW_END_PROFILE.cpuThrottle) failures.push(`profile CPU throttle ${profile.cpuThrottle} is not ${DESKTOP_LOW_END_PROFILE.cpuThrottle}`);
    if (profile.softwareCanvas !== true) failures.push("profile must use the software canvas");
    if (Number(profile.renderScaleSetting) !== DESKTOP_LOW_END_PROFILE.renderScaleSetting) failures.push(`profile render scale setting ${profile.renderScaleSetting} is not ${DESKTOP_LOW_END_PROFILE.renderScaleSetting}`);
    const settings = proof.settings || {};
    if (Number(settings.renderScale) !== DESKTOP_LOW_END_SETTINGS.renderScale) failures.push(`published default render scale must be 1, got ${settings.renderScale}`);
    if (Number(settings.effectiveRenderScale) !== DESKTOP_LOW_END_SETTINGS.effectiveRenderScale) failures.push(`published default 100% setting at DPR 2 on the low-end device class must interact at the adaptive CSS-density raster (1x), got ${settings.effectiveRenderScale}`);
    if (Number(settings.frameLimit) !== DESKTOP_LOW_END_SETTINGS.frameLimit) failures.push(`published default frame limit must be 60, got ${settings.frameLimit}`);
    if (settings.forestPerformance !== DESKTOP_LOW_END_SETTINGS.forestPerformance) failures.push(`published default forest performance must be false, got ${settings.forestPerformance}`);
    const budget = proof.budget || {};
    if (Number(budget.p95Ms) !== DESKTOP_LOW_END_BUDGET.p95Ms) failures.push(`proof p95 budget ${budget.p95Ms} is not ${DESKTOP_LOW_END_BUDGET.p95Ms}`);
    if (Number(budget.longTasks) !== DESKTOP_LOW_END_BUDGET.longTasks) failures.push(`proof long-task budget ${budget.longTasks} is not ${DESKTOP_LOW_END_BUDGET.longTasks}`);
    if (Array.isArray(proof.pageErrors) && proof.pageErrors.length) failures.push("page errors: " + JSON.stringify(proof.pageErrors));
    if (Array.isArray(proof.consoleErrors) && proof.consoleErrors.length) failures.push("console errors: " + JSON.stringify(proof.consoleErrors));
    if (!Array.isArray(proof.legs) || proof.legs.length !== 4) failures.push("the playtest must record four travel legs");
    if (!Array.isArray(proof.screenshots) || proof.screenshots.length < 7) failures.push("the playtest must record its realm, leg, overview and home stills");
}
for (const line of gate.failures) failures.push(line);

const performance = proof?.performance || {};
const phases = performance.phaseStats || {};
const summary = {
    schemaVersion: 1,
    proof: DESKTOP_LOW_END_GATE_ID,
    generatedAt,
    commit: String(proof?.appCommit || process.env.GITHUB_SHA || "").toLowerCase() || null,
    version: proof?.version || null,
    host: proof?.host || null,
    commitSource: proof?.commitSource || null,
    profile: {
        ...DESKTOP_LOW_END_PROFILE,
        observedSettings: {
            renderScale: proof?.settings?.renderScale ?? null,
            effectiveRenderScale: proof?.settings?.effectiveRenderScale ?? null,
            frameLimit: proof?.settings?.frameLimit ?? null,
            forestPerformance: proof?.settings?.forestPerformance ?? null,
        },
    },
    budget: { p95Ms: DESKTOP_LOW_END_BUDGET.p95Ms, longTasks: DESKTOP_LOW_END_BUDGET.longTasks },
    negativeControls: {
        atBudgetAccepted: negativeControls.atBudgetAccepted,
        underBudgetAccepted: negativeControls.underBudgetAccepted,
        overP95Rejected: negativeControls.overP95Rejected,
        overLongTasksRejected: negativeControls.overLongTasksRejected,
        tooFewFramesRejected: negativeControls.tooFewFramesRejected,
        missingMetricsRejected: negativeControls.missingMetricsRejected,
        overP95Failures: negativeControls.details.overP95.failures,
        overLongTasksFailures: negativeControls.details.overLongTasks.failures,
    },
    measurement: {
        frames: gate.measurement.frames,
        frameP50Ms: performance.frameP50 ?? null,
        frameP95Ms: gate.measurement.p95Ms,
        frameMaxMs: performance.frameMax ?? null,
        drawP95Ms: performance.drawP95 ?? null,
        drawMaxMs: performance.drawMax ?? null,
        longTasks: gate.measurement.longTasks,
        longTaskMaxMs: Array.isArray(performance.longTasks) && performance.longTasks.length
            ? Math.max(...performance.longTasks.map(entry => Number(entry.duration) || 0))
            : 0,
        longTaskEntries: Array.isArray(performance.longTasks) ? performance.longTasks : [],
        phaseStats: phases,
        marks: proof?.legs?.map(leg => ({ name: leg.name, movedTiles: Math.round(Number(leg.movedTiles) || 0) })) || [],
        settings: proof?.settings || null,
        streaming: proof?.checks ? { generated: proof.checks.generated, unloaded: proof.checks.unloaded, durableWrites: proof.checks.durableWrites, durableHits: proof.checks.durableHits } : null,
    },
    proofFile: "artifacts/desktop-low-end-gate/desktop-low.json",
    screenshots: Array.isArray(proof?.screenshots) ? proof.screenshots.map(name => `artifacts/desktop-low-end-gate/${name}`) : [],
    gate,
    failures,
    ok: failures.length === 0 && gate.ok === true,
};
await writeFile(GATE_FILE, JSON.stringify(summary, null, 2) + "\n");
console.log("DESKTOP_LOW_END_GATE_RESULT " + JSON.stringify({
    ok: summary.ok,
    commit: summary.commit,
    frames: summary.measurement.frames,
    frameP95Ms: summary.measurement.frameP95Ms,
    longTasks: summary.measurement.longTasks,
    budget: summary.budget,
    settings: summary.profile.observedSettings,
    negativeControls: { overP95Rejected: summary.negativeControls.overP95Rejected, overLongTasksRejected: summary.negativeControls.overLongTasksRejected },
    failures,
}));
console.log(`Desktop low-end gate ${summary.ok ? "PASS" : "FAIL"}: ${summary.measurement.frames} frames, p95 ${summary.measurement.frameP95Ms} ms, ${summary.measurement.longTasks} long tasks (budget ${summary.budget.p95Ms} ms / ${summary.budget.longTasks}); ${GATE_FILE}`);
if (!summary.ok) process.exitCode = 1;
