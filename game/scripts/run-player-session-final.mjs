// Run the official low-end player session six times and write the evidence
// index. Each run starts a new realm for the explore window, then loads the
// mature fixture for the build/trade/war action window.
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

const ROOT = resolve(process.cwd());
const OUT_ROOT = resolve(ROOT, "..", "artifacts", "player-session-final");
const BASE_URL = process.env.SESSION_BASE_URL || "";
const COMMIT = process.env.SESSION_COMMIT || "";
const EVIDENCE_COMMIT = process.env.EVIDENCE_COMMIT || COMMIT;
if (!COMMIT) {
    console.error("SESSION_COMMIT is required so the index names the measured runtime.");
    process.exit(1);
}
// The low-end player proof uses the shipped low detail profile for all six
// runs. Default detail is measured by the mature action window in its own
// gate; the new-world explore window must use the low-end setting.
const RUNS = [
    { run: "final-p3-low-1", detail: "low" },
    { run: "final-p3-low-2", detail: "low" },
    { run: "final-p3-low-3", detail: "low" },
    { run: "final-p3-low-4", detail: "low" },
    { run: "final-p3-low-5", detail: "low" },
    { run: "final-p3-low-6", detail: "low" },
];
const env = {
    ...process.env,
    SESSION_COMMIT: COMMIT,
    SESSION_BASE_URL: BASE_URL,
    SESSION_SEED: process.env.SESSION_SEED || "20261108",
    SESSION_CLIMATE: process.env.SESSION_CLIMATE || "temperate",
    SESSION_YEARS: process.env.SESSION_YEARS || "25",
};
const results = [];
const RESUME = process.env.SESSION_RESUME === "1";
function writeSummary() {
    const summary = {
        schemaVersion: 1,
        generatedAt: new Date().toISOString(),
        runtimeCommit: COMMIT,
        measuredAppCommit: COMMIT,
        evidenceCommit: EVIDENCE_COMMIT,
        sameRuntime: true,
        baseUrl: BASE_URL || "local-source-server",
        viewport: { width: 600, height: 900 },
        dpr: 2,
        cpuThrottle: 4,
        budget: { p95Ms: 55, longTasks: 50 },
        runs: results,
    };
    writeFileSync(resolve(OUT_ROOT, "summary.json"), JSON.stringify(summary, null, 2) + "\n");
}
for (const entry of RUNS) {
    const dir = resolve(OUT_ROOT, entry.run);
    const complete = ["session.json", "action-window.json", "explore-window.json", "purchase.json"]
        .every(name => existsSync(resolve(dir, name)));
    if (RESUME && complete) {
        console.log(`\n=== ${entry.run} (${entry.detail}): resume from disk ===`);
    } else {
        rmSync(dir, { recursive: true, force: true });
        mkdirSync(dir, { recursive: true });
        console.log(`\n=== ${entry.run} (${entry.detail}) ===`);
        const result = spawnSync(process.execPath, ["tests/browser/low-end-player-session.mjs"], {
            cwd: ROOT,
            env: { ...env, SESSION_OUT: "player-session-final/" + entry.run, SESSION_DETAIL: entry.detail },
            stdio: "inherit",
            timeout: 600000,
        });
        if (result.status !== 0) {
            console.error(`${entry.run} failed with ${result.status}`);
            process.exit(result.status || 1);
        }
    }
    const read = name => JSON.parse(readFileSync(resolve(dir, name), "utf8"));
    const session = read("session.json");
    const action = read("action-window.json");
    const explore = read("explore-window.json");
    const purchase = read("purchase.json");
    results.push({
        run: entry.run,
        detailProfile: entry.detail,
        p95Ms: Math.round(Number(action.window.p95Ms) * 10) / 10,
        longTasks: action.window.longTasks,
        maxMs: action.window.maxMs,
        generatedAt: action.generatedAt,
        phaseOrder: (action.window.marks || []).map(mark => mark.name),
        purchase: {
            label: purchase.label,
            beforeGold: purchase.beforeGold,
            storedBefore: purchase.storedBefore,
            storedAfter: purchase.storedAfter,
            unitsMoved: purchase.unitsMoved,
            goldDelta: purchase.goldDelta,
            ledgerGold: purchase.ledgerGold,
        },
        explore: {
            p95Ms: Math.round(Number(explore.window.p95Ms) * 10) / 10,
            longTasks: explore.window.longTasks,
            maxMs: explore.window.maxMs,
            idle: {
                p95Ms: explore.idle.p95Ms,
                maxMs: explore.idle.maxMs,
                longTasks: explore.idle.longTasks,
            },
            pageErrors: explore.pageErrors,
        },
        pageErrors: session.pageErrors,
        consoleErrors: session.consoleErrors,
    });
    console.log(`${entry.run}: action p95 ${action.window.p95Ms} ms, explore p95 ${explore.window.p95Ms} ms, idle long tasks ${explore.idle.longTasks}`);
    writeSummary();
}
writeSummary();
console.log(`\nWrote ${resolve(OUT_ROOT, "summary.json")}`);
