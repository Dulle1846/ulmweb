// Negative witness for the frontier visible-bake guard.
//
// The proof server serves chunk-store.js with advanceCachedBake neutralised,
// which is the old behaviour that left visible chunks half-filled. The normal
// guard must then fail with a pending visible bake. A green run here means the
// regression protection stopped working.
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import { resolve } from "node:path";

const ROOT = resolve(process.cwd());
const OUT = resolve(ROOT, "artifacts/frontier-pan-zoom-legacy");
await mkdir(OUT, { recursive: true });
const commit = (() => {
    try { return execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim(); }
    catch { return ""; }
})();

const child = spawn(process.execPath, ["tests/browser/frontier-pan-zoom-proof.mjs"], {
    cwd: ROOT,
    env: {
        ...process.env,
        FRONTIER_LEGACY_BAKE: "1",
        FRONTIER_OUT: "artifacts/frontier-pan-zoom-legacy",
        FRONTIER_WAIT_MS: process.env.FRONTIER_WAIT_MS || "45000",
        GITHUB_SHA: commit,
    },
    stdio: ["ignore", "pipe", "pipe"],
});
let output = "";
child.stdout.on("data", chunk => { output += chunk; });
child.stderr.on("data", chunk => { output += chunk; });
const code = await new Promise(resolveExit => child.on("close", resolveExit));

const guardLine = output.split("\n").find(line => line.includes("every visible chunk must finish baking")) || "";
const pending = /"pending":([1-9][0-9]*)/.exec(guardLine);
const ok = code !== 0 && pending !== null;
const record = {
    ok,
    expected: "guard red with a pending visible bake when advanceCachedBake is neutralised",
    exitCode: code,
    appCommit: commit,
    guardMessage: guardLine,
    pendingVisibleBake: pending ? Number(pending[1]) : null,
    outputTail: output.split("\n").filter(Boolean).slice(-12),
};
await writeFile(resolve(OUT, "negative-proof.json"), JSON.stringify(record, null, 2) + "\n");
assert.ok(ok, "the legacy bake simulation must make the visible-bake guard fail with pending work: " + guardLine);
console.log(JSON.stringify({ ok, exitCode: code, appCommit: commit, guardMessage: guardLine.slice(0, 220) }, null, 2));
