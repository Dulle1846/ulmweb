import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import test from "node:test";

import { buildDeploymentReceipt } from "../../scripts/write-deployment-receipt.mjs";
import { verifyDeploymentReceipt } from "../../scripts/verify-deployment-receipt.mjs";

const exec = promisify(execFile);
const summaryScript = fileURLToPath(new URL("../../scripts/full-test-summary.mjs", import.meta.url));
const commit = "a".repeat(40);
const marker = {
    version: "3.113.3",
    commit,
    branch: "ulmweb-branch",
    builtAt: "2026-12-03T17:39:51.617Z",
};
const summary = { command: "npm test", result: "passed", tests: 1933, pass: 1933, fail: 0, skipped: 0 };

async function parseSummary(text) {
    const directory = await mkdtemp(join(tmpdir(), "kac-release-receipt-"));
    try {
        const log = join(directory, "npm-test.log");
        await writeFile(log, text);
        const { stdout } = await exec(process.execPath, [summaryScript, log]);
        return JSON.parse(stdout);
    } finally {
        await rm(directory, { recursive: true, force: true });
    }
}

test("the test summary parser accepts both TAP and spec aggregate formats", async () => {
    const tap = await parseSummary([
        "ok 1 - a test",
        "1..1933",
        "# tests 1933",
        "# pass 1933",
        "# fail 0",
        "# skipped 0",
        "# duration_ms 237495.23",
    ].join("\n"));
    const spec = await parseSummary([
        "✔ a test",
        "ℹ tests 1933",
        "ℹ pass 1933",
        "ℹ fail 0",
        "ℹ skipped 0",
    ].join("\n"));
    assert.deepEqual(tap, spec);
    assert.deepEqual(tap, { command: "npm test", result: "passed", tests: 1933, pass: 1933, fail: 0, skipped: 0 });
});

test("the test summary parser rejects missing, failing and over-counted summaries", async () => {
    await assert.rejects(parseSummary("no aggregate counts here\n"), /does not contain aggregate/);
    await assert.rejects(parseSummary("# tests 2\n# pass 1\n# fail 1\n# skipped 0\n"), /Full suite failed/);
    await assert.rejects(parseSummary("# tests 2\n# pass 3\n# fail 0\n# skipped 0\n"), /exceed the 2 total/);
});

function receipt() {
    return buildDeploymentReceipt({
        marker,
        summary,
        commit,
        repository: "Dulle1846/ulmweb",
        serverUrl: "https://github.com",
        runId: "47166288152",
        runAttempt: "1",
        workflow: "Deploy Kings & Cards after green tests",
        browserE2eJob: "Browser gameplay and Grove Atelier proof",
        productionUrl: "https://kings-and-cards.pages.dev",
        now: new Date("2026-12-03T17:52:56.675Z"),
    });
}

test("the receipt builder records the measured suite, gating browser job and unmeasured matrix honestly", () => {
    const built = receipt();
    assert.equal(built.commit, commit);
    assert.equal(built.fullSuite.pass, 1933);
    assert.equal(built.fullSuite.skipped, 0);
    assert.equal(built.browserE2E.result, "passed");
    assert.equal(built.browserE2E.command, "npm run test:e2e");
    assert.match(built.browserE2E.scope, /gating/);
    assert.equal(built.fullMatrix.result, "not-measured");
    assert.match(built.fullMatrix.reason, /not the deployment gate/);
    verifyDeploymentReceipt({
        receipt: built,
        marker,
        summary,
        expectedCommit: commit,
        productionUrl: "https://kings-and-cards.pages.dev",
    });
});

test("the receipt validator rejects a mismatched commit or a weakened suite record", () => {
    const built = receipt();
    assert.throws(() => verifyDeploymentReceipt({
        receipt: built,
        marker,
        summary,
        expectedCommit: "b".repeat(40),
        productionUrl: "https://kings-and-cards.pages.dev",
    }), /does not match/);
    assert.throws(() => verifyDeploymentReceipt({
        receipt: { ...built, fullSuite: { ...built.fullSuite, pass: 1932 } },
        marker,
        summary,
        expectedCommit: commit,
        productionUrl: "https://kings-and-cards.pages.dev",
    }), /pass count does not match/);
    assert.throws(() => verifyDeploymentReceipt({
        receipt: { ...built, fullMatrix: { ...built.fullMatrix, result: "passed" } },
        marker,
        summary,
        expectedCommit: commit,
        productionUrl: "https://kings-and-cards.pages.dev",
    }), /must not claim/);
});
