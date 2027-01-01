import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { spawn } from "node:child_process";
import process from "node:process";
import { checkBrowser, printBrowserHelp } from "./browser-preflight.mjs";

const gameRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
process.chdir(gameRoot);

const probe = await checkBrowser();
if (!probe.ok) {
    printBrowserHelp(probe.error);
    process.exit(1);
}

// Keep the proofs as separate, clearly named child tests. A failure names the
// proof that broke, and the Grove Atelier still runs after a gameplay failure so
// one broken gate does not hide the other.
const tests = [
    { name: "Browser gameplay smoke", script: "tests/browser/e2e.mjs" },
    // The rare-landmark proof keeps its own 7-minute clock (RARE_LANDMARK_BUDGET_MS)
    // and prints a stage + frontier-bake progress report before it fails.
    { name: "Rare landmark visible-bake guard", script: "tests/browser/rare-landmark-proof.mjs" },
    { name: "Frontier pan/zoom low-end guard", script: "tests/browser/frontier-pan-zoom-proof.mjs" },
    // Desktop low-end player action gate: the P4 player playthrough in a
    // desktop context at 600x900 CSS px, DPR 2, 4x CPU, software canvas and
    // the published default settings, gated at p95 <= 55 ms / <= 50 long tasks.
    { name: "Desktop low-end player action gate", script: "tests/browser/desktop-low-end-gate.mjs", timeoutMs: 15 * 60 * 1000 },
    // The lifecycle proof drives eleven full browser lifecycles on real game
    // state. CI measured 688-702 s, so the shared 12-minute limit left only
    // 18-32 s of margin; 18 minutes keeps the same proof depth with room for a
    // slow runner instead of killing a healthy run.
    { name: "Chunk persistence real-browser lifecycle proof", script: "tests/browser/chunk-persistence-lifecycle.mjs", timeoutMs: 18 * 60 * 1000 },
    { name: "Tabletop Atlas WebGL finish proof", script: "tests/browser/tabletop-webgl.mjs" },
    { name: "Selected-card reveal desktop + mobile proof", script: "tests/browser/card-reveal-ui.mjs" },
    { name: "Living-world ambience real-gesture proof", script: "tests/browser/ambience-audio.mjs" },
    { name: "Grove Atelier desktop + 390px mobile proof", script: "tests/browser/grove-atelier.mjs" },
];

// A proof that never exits must not hold the gate: GitHub kills the whole step
// after 50 minutes and a green run is recorded as a failure, which blocks the
// deploy. Every proof gets its own wall clock, and a proof that runs past it is
// killed and named so the report says which one stalled. E2E_TEST_TIMEOUT_MS
// overrides every per-proof budget and the default.
const TEST_TIMEOUT_MS = Math.max(60_000, Number(process.env.E2E_TEST_TIMEOUT_MS) || 12 * 60 * 1000);

console.log("Browser preflight passed. Running browser E2E...");
const failures = [];
// Each proof prints its own wall clock so the run report says where the gate's
// time goes: reading nine separate scripts out of one log cannot tell 20 s from
// ten minutes, and the deploy waits on this job.
const timings = [];
const runStarted = Date.now();
for (const test of tests) {
    console.log(`\n=== ${test.name} ===`);
    const proofStarted = Date.now();
    const code = await new Promise((resolveExit, reject) => {
        const child = spawn(process.execPath, [resolve(gameRoot, test.script)], {
            cwd: gameRoot,
            env: process.env,
            stdio: "inherit",
        });
        const budgetMs = Math.max(60_000, Number(process.env.E2E_TEST_TIMEOUT_MS) || Number(test.timeoutMs) || TEST_TIMEOUT_MS);
        let timedOut = false;
        const timer = setTimeout(() => {
            timedOut = true;
            console.error(`${test.name} ran past its ${Math.round(budgetMs / 1000)}s limit and was stopped.`);
            child.kill("SIGKILL");
        }, budgetMs);
        child.on("error", error => { clearTimeout(timer); reject(error); });
        child.on("close", (status, signal) => {
            clearTimeout(timer);
            if (timedOut) {
                resolveExit(1);
                return;
            }
            if (signal) {
                console.error(`${test.name} ended on signal ${signal}`);
                resolveExit(1);
                return;
            }
            resolveExit(status ?? 1);
        });
    });
    const seconds = Math.round((Date.now() - proofStarted) / 100) / 10;
    timings.push({ name: test.name, seconds, code });
    console.log(`=== ${test.name} took ${seconds}s (exit ${code}) ===`);
    if (code !== 0) failures.push(`${test.name} (exit ${code})`);
}

const slowest = [...timings].sort((a, b) => b.seconds - a.seconds);
console.log(`\nBrowser E2E proof times, slowest first (total ${Math.round((Date.now() - runStarted) / 1000)}s):`);
for (const timing of slowest) console.log(`- ${timing.name}: ${timing.seconds}s`);

if (failures.length) {
    console.error("\nBrowser E2E failed:");
    for (const failure of failures) console.error(`- ${failure}`);
    process.exitCode = 1;
} else {
    console.log("\nBrowser E2E passed: gameplay smoke, rare-landmark visible-bake guard, frontier pan/zoom low-end guard and the visual proofs.");
}
