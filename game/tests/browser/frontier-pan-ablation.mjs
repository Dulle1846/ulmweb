// Same-tree ablation for the weak-pan harness.
//
// One command runs the near pan twice through the same proof harness: once with
// the in-window CDP snapshots (the normal arm) and once with those snapshots
// skipped. Both arms use the same shipped settings, key cadence, viewport,
// throttle and tree. The artifact keeps the harness phase names unchanged.
import { execFileSync } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import { resolve } from "node:path";

const ROOT = process.cwd();
const OUT = resolve(ROOT, "artifacts/frontier-pan-zoom");
const HARNESS = resolve(ROOT, "tests/browser/frontier-pan-zoom-proof.mjs");

function legFromOutput(stdout) {
    const line = String(stdout).split("\n").reverse().find(item => item.startsWith("LEG near "));
    if (!line) throw new Error("ablation run produced no LEG near record");
    return JSON.parse(line.slice(line.indexOf("{"))).probe;
}

function runArm(name, noCdp) {
    const out = resolve(OUT, "ablation-" + name);
    const stdout = execFileSync(process.execPath, [HARNESS], {
        cwd: ROOT,
        encoding: "utf8",
        maxBuffer: 256 * 1024 * 1024,
        env: {
            ...process.env,
            FRONTIER_ONLY_NEAR: "1",
            FRONTIER_CONTINUE_ON_FAIL: "1",
            FRONTIER_OUT: out,
            ...(noCdp ? { FRONTIER_NO_CDP: "1" } : {}),
        },
    });
    return legFromOutput(stdout);
}

await mkdir(OUT, { recursive: true });
console.log("ABLATION arm=with-cdp");
const withCdp = runArm("with-cdp", false);
console.log("ABLATION arm=without-cdp");
const withoutCdp = runArm("without-cdp", true);

const compact = leg => ({
    name: leg.name,
    frames: leg.frames,
    p95Ms: leg.p95Ms,
    p95WorkMs: leg.p95WorkMs,
    maxMs: leg.maxMs,
    schedulerOver50: leg.schedulerOver50,
    schedulerMaxMs: leg.schedulerMaxMs,
    loafSupported: leg.loafSupported,
    longTaskSupported: leg.longTaskSupported,
    loafFrames: leg.loafFrames.length,
    longTasks: leg.longTasks,
    longTaskEntries: leg.longTaskEntries,
    attribution: leg.attribution,
    schedulerAttribution: leg.schedulerAttribution,
    harness: leg.harness,
});

const record = {
    schemaVersion: 1,
    capturedAt: new Date().toISOString(),
    appCommit: process.env.GITHUB_SHA || null,
    source: "tests/browser/frontier-pan-zoom-proof.mjs via tests/browser/frontier-pan-ablation.mjs",
    method: "same near leg, same warmup and key cadence; the normal arm drives keys from an external evaluate and takes snapshots outside the ledger, the ablation arm drives keys inside the setup evaluate and takes no snapshots on the measured window",
    withCdp: compact(withCdp),
    withoutCdp: compact(withoutCdp),
    delta: {
        p95Ms: Math.round((withCdp.p95Ms - withoutCdp.p95Ms) * 10) / 10,
        maxMs: Math.round((withCdp.maxMs - withoutCdp.maxMs) * 10) / 10,
        longTasks: withCdp.longTasks - withoutCdp.longTasks,
    },
};
await writeFile(resolve(OUT, "harness-ablation.json"), JSON.stringify(record, null, 2) + "\n");
console.log("ABLATION", JSON.stringify(record.delta), "->", resolve(OUT, "harness-ablation.json"));
