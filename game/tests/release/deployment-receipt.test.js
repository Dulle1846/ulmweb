import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import test from "node:test";

import { syncDeploymentRecord } from "../../scripts/sync-deployment-record.mjs";
import { browserMatrixRequired, findRuntimeAncestor, matrixRunEligible, runtimeChangeRequired, waitForBrowserMatrix } from "../../scripts/wait-for-browser-matrix.mjs";
import { buildDeploymentReceipt } from "../../scripts/write-deployment-receipt.mjs";
import { verifyDeploymentReceipt } from "../../scripts/verify-deployment-receipt.mjs";

const exec = promisify(execFile);
const summaryScript = fileURLToPath(new URL("../../scripts/full-test-summary.mjs", import.meta.url));
const commit = "a".repeat(40);
const marker = {
    version: "3.113.16",
    commit,
    branch: "ulmweb-branch",
    builtAt: "2026-12-03T17:39:51.617Z",
};
const summary = {
    command: "npm test",
    result: "passed",
    tests: 1937,
    pass: 1937,
    fail: 0,
    skipped: 0,
    cancelled: 0,
    todo: 0,
};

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

const tapSummary = (overrides = {}) => {
    const counts = { tests: 1937, pass: 1937, fail: 0, skipped: 0, cancelled: 0, todo: 0, ...overrides };
    return Object.entries(counts).map(([name, value]) => `# ${name} ${value}`).join("\n");
};

test("the test summary parser accepts exact TAP and spec summaries", async () => {
    const tap = await parseSummary([
        "ok 1 - a test",
        "1..1937",
        tapSummary(),
        "# duration_ms 237495.23",
    ].join("\n"));
    const spec = await parseSummary([
        "✔ a test",
        "ℹ tests 1937",
        "ℹ pass 1937",
        "ℹ fail 0",
        "ℹ skipped 0",
        "ℹ cancelled 0",
        "ℹ todo 0",
    ].join("\n"));
    assert.deepEqual(tap, summary);
    assert.deepEqual(spec, summary);
});

test("the test summary parser rejects incomplete, cancelled, todo and non-exact totals", async () => {
    await assert.rejects(parseSummary("no aggregate counts here\n"), /does not contain aggregate/);
    await assert.rejects(parseSummary("# tests 2\n# pass 2\n# fail 0\n# skipped 0\n"),
        /does not contain aggregate/);
    await assert.rejects(parseSummary(tapSummary({ tests: 2, pass: 1, fail: 1 })),
        /Full suite failed/);
    await assert.rejects(parseSummary(tapSummary({ tests: 2, pass: 1, cancelled: 1 })),
        /cancelled/);
    await assert.rejects(parseSummary(tapSummary({ tests: 2, pass: 1, todo: 1 })),
        /todo/);
    await assert.rejects(parseSummary(tapSummary({ tests: 9999 })),
        /account for 1937 of 9999/);
    await assert.rejects(parseSummary(tapSummary({ tests: 2, pass: 3 })),
        /account for 3 of 2/);
});

function receipt(fullMatrix) {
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
        fullMatrix: fullMatrix || {
            result: "passed",
            runtimeCommit: commit,
            runId: "47200123456",
            runAttempt: "1",
            workflow: "Game Browser E2E",
        },
        packageVersion: "3.113.16",
        productionUrl: "https://kings-and-cards.pages.dev",
        now: new Date("2026-12-03T17:52:56.675Z"),
    });
}

test("the receipt records exact counts, the gating browser job and authenticated CI links", () => {
    const built = receipt();
    assert.equal(built.commit, commit);
    assert.deepEqual(built.fullSuite, {
        command: "npm test",
        result: "passed",
        tests: 1937,
        pass: 1937,
        fail: 0,
        skipped: 0,
        cancelled: 0,
        todo: 0,
        runUrl: "https://github.com/Dulle1846/ulmweb/actions/runs/47166288152",
    });
    assert.equal(built.browserE2E.result, "passed");
    assert.equal(built.browserE2E.command, "npm run test:e2e");
    assert.match(built.browserE2E.scope, /gating/);
    assert.equal(built.browserE2E.runUrl, built.fullMatrix.runUrl,
        "the browser gate must link to the first-attempt browser run");
    assert.notEqual(built.browserE2E.runUrl, built.ci.runUrl,
        "the browser gate is a separate workflow run from the deploy");
    assert.deepEqual(built.fullMatrix, {
        command: "Game Browser E2E workflow",
        workflow: "Game Browser E2E",
        result: "passed",
        headSha: commit,
        runtimeHeadSha: commit,
        runId: "47200123456",
        runAttempt: "1",
        runUrl: "https://github.com/Dulle1846/ulmweb/actions/runs/47200123456",
        checksUrl: `https://github.com/Dulle1846/ulmweb/commit/${commit}/checks`,
    });
    assert.equal(built.ci.checksUrl, `https://github.com/Dulle1846/ulmweb/commit/${commit}/checks`);
    verifyDeploymentReceipt({
        receipt: built,
        marker,
        summary,
        expectedCommit: commit,
        expectedVersion: "3.113.16",
        expectedServerUrl: "https://github.com",
        expectedRepository: "Dulle1846/ulmweb",
        expectedRunId: "47166288152",
        productionUrl: "https://kings-and-cards.pages.dev",
    });
});

test("a documentation-only deployment records the runtime ancestor whose matrix proved it", () => {
    const runtime = "d".repeat(40);
    const built = receipt({
        result: "passed",
        runtimeCommit: runtime,
        runId: "47200123457",
        runAttempt: "1",
        workflow: "Game Browser E2E",
    });
    assert.equal(built.commit, commit);
    assert.equal(built.fullMatrix.headSha, commit);
    assert.equal(built.fullMatrix.runtimeHeadSha, runtime);
    assert.equal(built.fullMatrix.checksUrl,
        `https://github.com/Dulle1846/ulmweb/commit/${runtime}/checks`);
    verifyDeploymentReceipt({
        receipt: built,
        marker,
        summary,
        expectedCommit: commit,
        expectedVersion: "3.113.16",
        expectedServerUrl: "https://github.com",
        expectedRepository: "Dulle1846/ulmweb",
        expectedRunId: "47166288152",
        productionUrl: "https://kings-and-cards.pages.dev",
    });
});

test("the receipt validator rejects weakened counts, stale links and a non-green gate", () => {
    const built = receipt();
    const verify = receipt => verifyDeploymentReceipt({
        receipt,
        marker,
        summary,
        expectedCommit: commit,
        expectedVersion: "3.113.16",
        expectedServerUrl: "https://github.com",
        expectedRepository: "Dulle1846/ulmweb",
        expectedRunId: "47166288152",
        productionUrl: "https://kings-and-cards.pages.dev",
    });
    assert.throws(() => verifyDeploymentReceipt({
        receipt: built,
        marker,
        summary,
        expectedCommit: "b".repeat(40),
        expectedVersion: "3.113.16",
        expectedServerUrl: "https://github.com",
        expectedRepository: "Dulle1846/ulmweb",
        expectedRunId: "47166288152",
        productionUrl: "https://kings-and-cards.pages.dev",
    }), /does not match/);
    assert.throws(() => verify({
        ...built,
        fullSuite: { ...built.fullSuite, pass: 1936 },
    }), /account for every test|pass count/);
    assert.throws(() => verify({
        ...built,
        fullSuite: { ...built.fullSuite, tests: 9999 },
    }), /account for every test/);
    assert.throws(() => verify({
        ...built,
        fullSuite: { ...built.fullSuite, tests: 1938, cancelled: 1 },
    }), /cancelled/);
    assert.throws(() => verify({
        ...built,
        fullSuite: { ...built.fullSuite, runUrl: "https://example.invalid/old" },
    }), /full-suite link/);
    assert.throws(() => verify({
        ...built,
        ci: { ...built.ci, checksUrl: "https://example.invalid/old" },
    }), /same-SHA checks link/);
    assert.throws(() => verify({
        ...built,
        browserE2E: { ...built.browserE2E, result: "not-run" },
    }), /browser E2E gate/);
    assert.doesNotThrow(() => verify({
        ...built,
        browserE2E: { ...built.browserE2E, runUrl: built.ci.runUrl },
    }), "a pre-change receipt that linked the deploy run must still verify");
    assert.throws(() => verify({
        ...built,
        browserE2E: { ...built.browserE2E, runUrl: "https://github.com/Dulle1846/ulmweb/actions/runs/999" },
    }), /browser E2E link/);
    assert.throws(() => verify({
        ...built,
        fullMatrix: { ...built.fullMatrix, result: "failed" },
    }), /full browser matrix is not green/);
    assert.throws(() => verify({
        ...built,
        fullMatrix: { ...built.fullMatrix, runUrl: "https://example.invalid/old" },
    }), /full matrix link/);
    assert.throws(() => verify({
        ...built,
        fullMatrix: { ...built.fullMatrix, headSha: "b".repeat(40) },
    }), /full matrix deployment head SHA/);
    assert.throws(() => verify({
        ...built,
        fullMatrix: { ...built.fullMatrix, runAttempt: "2" },
    }), /first-attempt/);
    assert.throws(() => buildDeploymentReceipt({
        marker,
        summary,
        commit,
        repository: "Dulle1846/ulmweb",
        serverUrl: "https://github.com",
        runId: "47166288152",
        runAttempt: "1",
        workflow: "Deploy Kings & Cards after green tests",
        browserE2eJob: "Browser gameplay and Grove Atelier proof",
        fullMatrix: { result: "passed", runtimeCommit: commit, runId: "47200123456", runAttempt: "2", workflow: "Game Browser E2E" },
        packageVersion: "3.113.16",
        productionUrl: "https://kings-and-cards.pages.dev",
    }), /first-attempt/);
    assert.throws(() => buildDeploymentReceipt({
        marker,
        summary,
        commit,
        repository: "Dulle1846/ulmweb",
        serverUrl: "https://github.com",
        runId: "47166288152",
        runAttempt: "1",
        workflow: "Deploy Kings & Cards after green tests",
        browserE2eJob: "Browser gameplay and Grove Atelier proof",
        fullMatrix: { result: "passed", runId: "47200123456", runAttempt: "1", workflow: "Game Browser E2E" },
        packageVersion: "3.113.16",
        productionUrl: "https://kings-and-cards.pages.dev",
    }), /runtime head SHA/);
    assert.throws(() => verifyDeploymentReceipt({
        receipt: built,
        marker,
        summary,
        expectedCommit: commit,
        expectedVersion: "9.9.9",
        expectedServerUrl: "https://github.com",
        expectedRepository: "Dulle1846/ulmweb",
        expectedRunId: "47166288152",
        productionUrl: "https://kings-and-cards.pages.dev",
    }), /expected package version/);
    const forged = {
        ...built,
        ci: {
            ...built.ci,
            serverUrl: "https://evil.example",
            repository: "evil/repo",
            runUrl: "https://evil.example/evil/repo/actions/runs/1",
            checksUrl: `https://evil.example/evil/repo/commit/${commit}/checks`,
        },
        fullSuite: { ...built.fullSuite, runUrl: "https://evil.example/evil/repo/actions/runs/1" },
        browserE2E: { ...built.browserE2E, runUrl: "https://evil.example/evil/repo/actions/runs/1" },
    };
    assert.throws(() => verify(forged), /CI server/);
});

test("the receipt builder refuses a marker version that differs from the package", () => {
    assert.throws(() => buildDeploymentReceipt({
        marker,
        summary,
        commit,
        repository: "Dulle1846/ulmweb",
        serverUrl: "https://github.com",
        runId: "47166288152",
        runAttempt: "1",
        workflow: "Deploy Kings & Cards after green tests",
        browserE2eJob: "Browser gameplay and Grove Atelier proof",
        fullMatrix: { result: "passed", runId: "47200123456", runAttempt: "1", workflow: "Game Browser E2E" },
        packageVersion: "9.9.9",
        productionUrl: "https://kings-and-cards.pages.dev",
    }), /does not match the package version/);
});

test("the matrix gate accepts only the first push attempt for the commit", async () => {
    const commit = "c".repeat(40);
    assert.equal(matrixRunEligible({ head_sha: commit, event: "push", head_branch: "ulmweb-branch" }, commit), true);
    assert.equal(matrixRunEligible({ head_sha: commit, event: "workflow_dispatch", head_branch: "ulmweb-branch" }, commit), false);
    assert.equal(matrixRunEligible({ head_sha: "b".repeat(40), event: "push", head_branch: "ulmweb-branch" }, commit), false);
    assert.equal(matrixRunEligible({ head_sha: commit, event: "push", head_branch: "feature" }, commit), false,
        "a push run from another branch must never certify production");
    await assert.rejects(waitForBrowserMatrix({
        commit,
        repository: "Dulle1846/ulmweb",
        token: "token",
        files: ["game/js/systems/forest-fauna.js"],
        waitMs: 1,
        pollMs: 1,
        now: () => 0,
        listRuns: async () => ([{
            id: 1,
            head_sha: commit,
            event: "push",
            head_branch: "ulmweb-branch",
            status: "completed",
            conclusion: "success",
            run_attempt: 2,
            html_url: "https://github.com/Dulle1846/ulmweb/actions/runs/1",
        }]),
        sleepImpl: async () => {},
    }), /rerun is not accepted/);
});

test("the browser gate requires the named job itself, not only a green workflow", async () => {
    const commit = "c".repeat(40);
    const run = {
        id: 21,
        head_sha: commit,
        event: "push",
        head_branch: "ulmweb-branch",
        status: "completed",
        conclusion: "success",
        run_attempt: 1,
        html_url: "https://github.com/Dulle1846/ulmweb/actions/runs/21",
    };
    const request = listJobs => waitForBrowserMatrix({
        commit,
        repository: "Dulle1846/ulmweb",
        token: "token",
        files: ["game/js/systems/forest-fauna.js"],
        waitMs: 1,
        pollMs: 1,
        now: () => 0,
        listRuns: async () => [run],
        listJobs,
        sleepImpl: async () => {},
    });
    await assert.rejects(request(async () => ([{ name: "Some other job", conclusion: "success" }])),
        /has no 'Chromium gameplay and Grove Atelier proof' job/);
    await assert.rejects(request(async () => ([{ name: "Chromium gameplay and Grove Atelier proof", conclusion: "skipped" }])),
        /concluded 'skipped'/);
    const passed = await request(async () => ([{ name: "Chromium gameplay and Grove Atelier proof", conclusion: "success" }]));
    assert.equal(passed.result, "passed");
});

test("the matrix gate follows the workflow path filter and refuses a missing run", async () => {
    assert.equal(browserMatrixRequired(["game/js/systems/forest-fauna.js"]), true);
    assert.equal(browserMatrixRequired([".github/workflows/game-browser-e2e.yml"]), true);
    assert.equal(browserMatrixRequired(["game/docs/PERFORMANCE.md"]), false);
    assert.equal(browserMatrixRequired(["game/CHANGELOG.md"]), false);
    assert.equal(browserMatrixRequired(["game/scripts/write-deployment-receipt.mjs"]), false);
    assert.equal(browserMatrixRequired(["game/tests/release/deployment-receipt.test.js"]), false);
    assert.equal(browserMatrixRequired(["artifacts/player-session-final/summary.json"]), true);
    assert.equal(runtimeChangeRequired(["game/js/systems/forest-fauna.js"]), true);
    assert.equal(runtimeChangeRequired(["artifacts/player-session-final/summary.json"]), true);
    assert.equal(runtimeChangeRequired(["game/tests/browser/swamp-coldstart.mjs"]), false);
    assert.equal(runtimeChangeRequired(["game/tests/release/deployment-receipt.test.js"]), false);
    assert.equal(runtimeChangeRequired(["game/CHANGELOG.md"]), false);

    const commit = "c".repeat(40);
    let clock = 0;
    await assert.rejects(waitForBrowserMatrix({
        commit,
        repository: "Dulle1846/ulmweb",
        token: "token",
        files: ["game/js/world/swamp-ecology.js"],
        waitMs: 1,
        pollMs: 1,
        now: () => clock,
        listRuns: async () => [],
        sleepImpl: async () => { clock += 2; },
    }), /No Game Browser E2E matrix run/);
    const runtime = "d".repeat(40);
    const ancestor = await waitForBrowserMatrix({
        commit,
        repository: "Dulle1846/ulmweb",
        token: "token",
        files: ["game/CHANGELOG.md"],
        runtimeAncestorFinder: () => runtime,
        listRuns: async ({ commit: head }) => ([{
            id: 9,
            head_sha: head,
            event: "push",
            head_branch: "ulmweb-branch",
            status: "completed",
            conclusion: "success",
            run_attempt: 1,
            html_url: "https://github.com/Dulle1846/ulmweb/actions/runs/9",
        }]),
        listJobs: async () => ([{ name: "Chromium gameplay and Grove Atelier proof", conclusion: "success" }]),
    });
    assert.equal(ancestor.result, "passed");
    assert.equal(ancestor.runId, "9");
    assert.equal(ancestor.runtimeCommit, runtime);
    assert.match(ancestor.reason, /last runtime-changing ancestor/);

    const testMatrix = "e".repeat(40);
    const seen = [];
    const testOnly = await waitForBrowserMatrix({
        commit,
        repository: "Dulle1846/ulmweb",
        token: "token",
        files: ["game/tests/browser/swamp-coldstart.mjs"],
        runtimeAncestorFinder: () => runtime,
        listRuns: async ({ commit: head }) => {
            seen.push(head);
            return [{
                id: head === commit ? 11 : 12,
                head_sha: head,
                event: "push",
                head_branch: "ulmweb-branch",
                status: "completed",
                conclusion: "success",
                run_attempt: 1,
                html_url: "https://github.com/Dulle1846/ulmweb/actions/runs/" + (head === commit ? 11 : 12),
            }];
        },
        listJobs: async () => ([{ name: "Chromium gameplay and Grove Atelier proof", conclusion: "success" }]),
    });
    assert.equal(testOnly.runId, "12");
    assert.equal(testOnly.runtimeCommit, runtime);
    assert.deepEqual(seen.sort(), [commit, runtime].sort());
    assert.match(testOnly.reason, /No browser-runtime path/);

    await assert.rejects(waitForBrowserMatrix({
        commit,
        repository: "Dulle1846/ulmweb",
        token: "token",
        files: ["game/CHANGELOG.md"],
        runtimeAncestorFinder: () => runtime,
        listRuns: async ({ commit: head }) => ([{
            id: 10,
            head_sha: head,
            event: "push",
            head_branch: "ulmweb-branch",
            status: "completed",
            conclusion: "failure",
            run_attempt: 1,
            html_url: "https://github.com/Dulle1846/ulmweb/actions/runs/10",
        }]),
    }), /concluded 'failure'/);

    await assert.rejects(waitForBrowserMatrix({
        commit,
        repository: "Dulle1846/ulmweb",
        token: "token",
        files: ["game/CHANGELOG.md"],
        runtimeAncestorFinder: () => null,
    }), /No runtime-changing ancestor could be certified/);
});

test("the ancestor walker follows first parents across docs commits and fails closed", () => {
    const root = "1".repeat(40);
    const runtime = "2".repeat(40);
    const docs = "3".repeat(40);
    const head = "4".repeat(40);
    const graph = {
        [head]: [head, docs, "5".repeat(40)],
        [docs]: [docs, runtime],
        [runtime]: [runtime, root],
        [root]: [root],
    };
    const filesBetween = (parent, child) => child === runtime
        ? ["game/js/systems/forest-fauna.js"]
        : ["game/CHANGELOG.md"];
    assert.equal(findRuntimeAncestor(head, {
        parentsOf: sha => graph[sha],
        filesBetween,
    }), runtime);
    const testOnlyRuntime = "6".repeat(40);
    const testOnlyHead = "7".repeat(40);
    const testOnlyGraph = {
        [testOnlyHead]: [testOnlyHead, docs],
        [docs]: [docs, testOnlyRuntime],
        [testOnlyRuntime]: [testOnlyRuntime, root],
        [root]: [root],
    };
    assert.equal(findRuntimeAncestor(testOnlyHead, {
        parentsOf: sha => testOnlyGraph[sha],
        filesBetween: (parent, child) => child === testOnlyRuntime
            ? ["game/tests/browser/swamp-coldstart.mjs"]
            : ["game/CHANGELOG.md"],
        declaredRuntime: testOnlyRuntime,
    }), testOnlyRuntime);
    assert.equal(findRuntimeAncestor(root, {
        parentsOf: sha => graph[sha],
        filesBetween,
    }), root);
    assert.equal(findRuntimeAncestor(head, {
        parentsOf: sha => graph[sha],
        filesBetween,
        maxDepth: 1,
    }), null);
    assert.equal(findRuntimeAncestor(head, { parentsOf: () => null }), null);
});

test("the real git walker finds the runtime parent through a docs commit", async () => {
    const dir = await mkdtemp(join(tmpdir(), "kac-ancestor-"));
    try {
        await exec("git", ["init", "-q"], { cwd: dir });
        await exec("git", ["config", "user.email", "gate@example.invalid"], { cwd: dir });
        await exec("git", ["config", "user.name", "Gate Test"], { cwd: dir });
        await writeFile(join(dir, "runtime.js"), "export const value = 1;\n");
        await exec("git", ["add", "runtime.js"], { cwd: dir });
        await exec("git", ["commit", "-qm", "runtime"], { cwd: dir });
        const runtime = (await exec("git", ["rev-parse", "HEAD"], { cwd: dir })).stdout.trim();
        await writeFile(join(dir, "CHANGELOG.md"), "docs\n");
        await exec("git", ["add", "CHANGELOG.md"], { cwd: dir });
        await exec("git", ["commit", "-qm", "docs"], { cwd: dir });
        const docs = (await exec("git", ["rev-parse", "HEAD"], { cwd: dir })).stdout.trim();
        assert.equal(findRuntimeAncestor(docs, { cwd: dir }), runtime);
        assert.equal(findRuntimeAncestor(runtime, { cwd: dir }), runtime);
        assert.equal(findRuntimeAncestor("f".repeat(40), { cwd: dir }), null);
    } finally {
        await rm(dir, { recursive: true, force: true });
    }
});

function globMatches(file, pattern) {
    const escaped = pattern
        .replace(/[.+^${}()|[\]\\]/g, "\\$&")
        .replace(/\*\*/g, "\u0000")
        .replace(/\*/g, "[^/]*")
        .replace(/\u0000/g, ".*");
    return new RegExp("^" + escaped + "$").test(file);
}

async function workflowPathPatterns() {
    const text = await readFile(new URL("../../../.github/workflows/game-browser-e2e.yml", import.meta.url), "utf8");
    const lines = text.split("\n");
    const start = lines.findIndex(line => /^\s*paths:\s*$/.test(line));
    assert.notEqual(start, -1, "the E2E workflow must declare a paths filter");
    const patterns = [];
    for (let index = start + 1; index < lines.length; index += 1) {
        const line = lines[index];
        if (!line.trim() || line.trim().startsWith("#")) continue;
        const match = line.match(/^\s*-\s*["']([^"']+)["']\s*$/);
        if (!match) break;
        patterns.push(match[1]);
    }
    return patterns;
}

test("the deploy gate path contract mirrors the E2E workflow", async () => {
    const patterns = await workflowPathPatterns();
    const cases = [
        ["game/js/systems/forest-fauna.js", true],
        ["game/tests/browser/swamp-coldstart.mjs", true],
        ["game/scripts/player-tools.mjs", true],
        ["game/scripts/wait-for-browser-matrix.mjs", false],
        ["game/tests/release/deployment-receipt.test.js", false],
        ["game/docs/PERFORMANCE.md", false],
        ["game/CHANGELOG.md", false],
        ["game/artifacts/swamp.json", false],
        ["game/reports/swamp.json", false],
        ["artifacts/player-session-final/summary.json", true],
        [".github/workflows/game-browser-e2e.yml", true],
        [".github/actions/setup-game-e2e/action.yml", true],
        [".github/workflows/deploy-kings-cards-after-tests.yml", false],
        ["README.md", false],
    ];
    for (const [file, expected] of cases) {
        let matches = false;
        for (const pattern of patterns) {
            if (pattern.startsWith("!")) {
                if (globMatches(file, pattern.slice(1))) matches = false;
            } else if (globMatches(file, pattern)) {
                matches = true;
            }
        }
        assert.equal(matches, expected, `the E2E workflow path filter disagrees for ${file}`);
        assert.equal(browserMatrixRequired([file]), expected, `the deploy gate disagrees for ${file}`);
    }
});

test("two script paths run the gate without moving the certified runtime", async () => {
    const patterns = await workflowPathPatterns();
    // The workflow runs the gameplay gate for the evidence index and for the
    // generated coverage module, but neither is shipped runtime, so the deploy
    // helper still certifies the last runtime ancestor. Deliberate: the gate may
    // over-run, it must never under-run.
    for (const file of ["game/scripts/verify-evidence-index.mjs", "game/js/generated/spec-coverage.js"]) {
        const matches = patterns.reduce((matched, pattern) => {
            if (pattern.startsWith("!")) return globMatches(file, pattern.slice(1)) ? false : matched;
            return globMatches(file, pattern) ? true : matched;
        }, false);
        assert.equal(matches, true, `the E2E workflow must run the gate for ${file}`);
        assert.equal(browserMatrixRequired([file]), false, `${file} is not shipped runtime`);
        assert.equal(runtimeChangeRequired([file]), false, `${file} must not move the certified runtime`);
    }
});

async function serveRecord(payload) {
    const server = createServer((request, response) => {
        response.setHeader("content-type", "application/json");
        response.end(JSON.stringify(request.url.startsWith("/version.json")
            ? payload.marker
            : payload.receipt));
    });
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    const base = `http://127.0.0.1:${server.address().port}`;
    return { server, base };
}

test("the mirror copies the canonical pair only when its own summary and links agree", async () => {
    const built = receipt();
    const root = await mkdtemp(join(tmpdir(), "kac-release-mirror-"));
    const serve = await serveRecord({ marker, receipt: built });
    try {
        const canonical = {
            ...built,
            live: {
                versionUrl: `${serve.base}/version.json`,
                receiptUrl: `${serve.base}/deployment-receipt.json`,
            },
        };
        serve.server.removeAllListeners("request");
        serve.server.on("request", (request, response) => {
            response.setHeader("content-type", "application/json");
            response.end(JSON.stringify(request.url.startsWith("/version.json") ? marker : canonical));
        });
        await writeFile(join(root, "version.json"), JSON.stringify(marker));
        const synced = await syncDeploymentRecord({
            expectedCommit: commit,
            summary,
            productionUrl: serve.base,
            root,
            expectedServerUrl: "https://github.com",
            expectedRepository: "Dulle1846/ulmweb",
            attempts: 1,
        });
        assert.equal(synced.receipt.commit, commit);
        assert.deepEqual(JSON.parse(await readFile(join(root, "deployment-receipt.json"), "utf8")), canonical);
        assert.deepEqual(JSON.parse(await readFile(join(root, "version.json"), "utf8")), marker);
    } finally {
        serve.server.closeAllConnections?.();
        serve.server.close();
        await rm(root, { recursive: true, force: true });
    }
});

test("the mirror refuses invented counts and a different summary", async () => {
    const built = receipt();
    const root = await mkdtemp(join(tmpdir(), "kac-release-mirror-bad-"));
    const serve = await serveRecord({ marker, receipt: built });
    try {
        await writeFile(join(root, "version.json"), JSON.stringify(marker));
        await assert.rejects(syncDeploymentRecord({
            expectedCommit: commit,
            summary: { ...summary, tests: 1938, pass: 1938 },
            productionUrl: serve.base,
            root,
            expectedServerUrl: "https://github.com",
            expectedRepository: "Dulle1846/ulmweb",
            attempts: 1,
        }), /account for every test|count does not match/);
        const invented = {
            ...built,
            fullSuite: { ...built.fullSuite, tests: 9999 },
            live: {
                versionUrl: `${serve.base}/version.json`,
                receiptUrl: `${serve.base}/deployment-receipt.json`,
            },
        };
        serve.server.removeAllListeners("request");
        serve.server.on("request", (request, response) => {
            response.setHeader("content-type", "application/json");
            response.end(JSON.stringify(request.url.startsWith("/version.json") ? marker : invented));
        });
        await assert.rejects(syncDeploymentRecord({
            expectedCommit: commit,
            summary,
            productionUrl: serve.base,
            root,
            expectedServerUrl: "https://github.com",
            expectedRepository: "Dulle1846/ulmweb",
            attempts: 1,
        }), /account for every test/);
    } finally {
        serve.server.closeAllConnections?.();
        serve.server.close();
        await rm(root, { recursive: true, force: true });
    }
});
