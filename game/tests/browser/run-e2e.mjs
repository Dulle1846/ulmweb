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
    { name: "Rare landmark visible-bake guard", script: "tests/browser/rare-landmark-proof.mjs" },
    { name: "Frontier pan/zoom low-end guard", script: "tests/browser/frontier-pan-zoom-proof.mjs" },
    { name: "Chunk persistence real-browser lifecycle proof", script: "tests/browser/chunk-persistence-lifecycle.mjs" },
    { name: "Tabletop Atlas WebGL finish proof", script: "tests/browser/tabletop-webgl.mjs" },
    { name: "Selected-card reveal desktop + mobile proof", script: "tests/browser/card-reveal-ui.mjs" },
    { name: "Living-world ambience real-gesture proof", script: "tests/browser/ambience-audio.mjs" },
    { name: "Grove Atelier desktop + 390px mobile proof", script: "tests/browser/grove-atelier.mjs" },
];

console.log("Browser preflight passed. Running browser E2E...");
const failures = [];
for (const test of tests) {
    console.log(`\n=== ${test.name} ===`);
    const code = await new Promise((resolveExit, reject) => {
        const child = spawn(process.execPath, [resolve(gameRoot, test.script)], {
            cwd: gameRoot,
            env: process.env,
            stdio: "inherit",
        });
        child.on("error", reject);
        child.on("close", (status, signal) => {
            if (signal) {
                console.error(`${test.name} ended on signal ${signal}`);
                resolveExit(1);
                return;
            }
            resolveExit(status ?? 1);
        });
    });
    if (code !== 0) failures.push(`${test.name} (exit ${code})`);
}

if (failures.length) {
    console.error("\nBrowser E2E failed:");
    for (const failure of failures) console.error(`- ${failure}`);
    process.exitCode = 1;
} else {
    console.log("\nBrowser E2E passed: gameplay smoke, rare-landmark visible-bake guard, frontier pan/zoom low-end guard and the visual proofs.");
}
