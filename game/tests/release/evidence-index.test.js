// Negative fixtures for the release evidence gate. Every case starts from the
// real committed index, breaks one fact and requires a named, non-zero failure.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const SCRIPT = resolve(REPO, "game/scripts/verify-evidence-index.mjs");
const EVIDENCE = resolve(REPO, "artifacts/player-session-final");
const DOCS = resolve(REPO, "game/docs/CAMPAIGN_VERIFICATION.md");
const RUN = "final-aed03-default-1";

function makeRoot() {
    const root = mkdtempSync(join(tmpdir(), "kac-evidence-"));
    const evidence = resolve(root, "artifacts/player-session-final");
    mkdirSync(evidence, { recursive: true });
    copyFileSync(resolve(EVIDENCE, "summary.json"), resolve(evidence, "summary.json"));
    for (const name of ["final-aed03-default-1", "final-aed03-default-2", "final-aed03-default-3", "final-aed03-low-1", "final-aed03-low-2", "final-aed03-low-3"]) {
        symlinkSync(resolve(EVIDENCE, name), resolve(evidence, name), "dir");
    }
    symlinkSync(resolve(REPO, "game"), resolve(root, "game"), "dir");
    return root;
}

function run(root, docs = DOCS) {
    return spawnSync(process.execPath, [SCRIPT], {
        cwd: REPO,
        encoding: "utf8",
        env: { ...process.env, EVIDENCE_ROOT: root, EVIDENCE_DOCS: docs }
    });
}

function materialize(root, name = RUN) {
    const target = resolve(root, "artifacts/player-session-final", name);
    rmSync(target, { recursive: true, force: true });
    cpSync(resolve(EVIDENCE, name), target, { recursive: true });
    return target;
}

function editJson(path, mutate) {
    const data = JSON.parse(readFileSync(path, "utf8"));
    mutate(data);
    writeFileSync(path, JSON.stringify(data, null, 2));
}

function check(mutate, pattern) {
    const root = makeRoot();
    try {
        mutate(root);
        const result = run(root);
        assert.notEqual(result.status, 0, "the broken fixture must fail");
        assert.match(result.stderr, pattern, `expected a named failure matching ${pattern}`);
    } finally {
        rmSync(root, { recursive: true, force: true });
    }
}

test("the real committed index passes", () => {
    const result = run(REPO);
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /Evidence index OK: 6 runs/);
});

test("a summary run with a missing artifact fails", () => {
    check(root => {
        const dir = materialize(root);
        unlinkSync(resolve(dir, "03-trade-600x900.png"));
    }, /03-trade-600x900\.png.*missing|missing.*03-trade-600x900\.png/);
});

test("p95 above 55 ms fails", () => {
    check(root => {
        const dir = materialize(root);
        editJson(resolve(dir, "action-window.json"), data => { data.window.p95Ms = 56; });
    }, /p95 56 exceeds 55/);
});

test("long tasks above 50 fail", () => {
    check(root => {
        const dir = materialize(root);
        editJson(resolve(dir, "action-window.json"), data => { data.window.longTasks = 51; });
    }, /long tasks 51 exceed 50/);
});

test("an artifact with the wrong budget fails", () => {
    check(root => {
        const dir = materialize(root);
        editJson(resolve(dir, "action-window.json"), data => { data.budget.p95Ms = 60; });
    }, /artifact budget is not 55\/50/);
});

test("an artifact with the wrong viewport fails", () => {
    check(root => {
        const dir = materialize(root);
        editJson(resolve(dir, "action-window.json"), data => { data.viewport.width = 601; });
    }, /viewport is not 600x900/);
});

test("an artifact with the wrong CPU throttle fails", () => {
    check(root => {
        const dir = materialize(root);
        editJson(resolve(dir, "action-window.json"), data => { data.cpuThrottle = 1; });
    }, /CPU throttle is not 4x/);
});

test("a purchase with the wrong gold delta fails", () => {
    check(root => {
        const dir = materialize(root);
        editJson(resolve(dir, "purchase.json"), data => { data.goldDelta = -18; });
    }, /gold delta -18/);
});

test("a purchase with the wrong stock delta fails", () => {
    check(root => {
        const dir = materialize(root);
        editJson(resolve(dir, "purchase.json"), data => { data.storedAfter = 48; });
    }, /stock delta does not match unitsMoved/);
});

test("a purchase with the wrong ledger charge fails", () => {
    check(root => {
        const dir = materialize(root);
        editJson(resolve(dir, "purchase.json"), data => { data.ledgerGold = 18; });
    }, /ledger 18 gold/);
});

test("a docs citation to a missing file fails", () => {
    const root = makeRoot();
    try {
        const docs = resolve(root, "bad-citation.md");
        writeFileSync(docs, `${readFileSync(DOCS, "utf8")}\n\`artifacts/player-session-final/missing-proof.png\`\n`);
        const result = run(root, docs);
        assert.notEqual(result.status, 0);
        assert.match(result.stderr, /docs cite a missing file: artifacts\/player-session-final\/missing-proof\.png/);
    } finally {
        rmSync(root, { recursive: true, force: true });
    }
});

test("a dangling relative Markdown link fails", () => {
    const root = makeRoot();
    try {
        const docs = resolve(root, "bad-link.md");
        writeFileSync(docs, `${readFileSync(DOCS, "utf8")}\n[missing proof](missing-proof.md)\n`);
        const result = run(root, docs);
        assert.notEqual(result.status, 0);
        assert.match(result.stderr, /docs Markdown link does not resolve: missing-proof\.md/);
    } finally {
        rmSync(root, { recursive: true, force: true });
    }
});
