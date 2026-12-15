// Negative fixtures for the release evidence gate. Every case starts from the
// real committed index, breaks one fact and requires a named, non-zero failure.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFileSync, cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const SCRIPT = resolve(REPO, "game/scripts/verify-evidence-index.mjs");
const EVIDENCE = resolve(REPO, "artifacts/player-session-final");
const DOCS = resolve(REPO, "game/docs/CAMPAIGN_VERIFICATION.md");
const RUNS = JSON.parse(readFileSync(resolve(EVIDENCE, "summary.json"), "utf8")).runs.map(run => run.run);
const RUN = RUNS[0];

function makeRoot() {
    const root = mkdtempSync(join(tmpdir(), "kac-evidence-"));
    const artifacts = resolve(root, "artifacts");
    const evidence = resolve(artifacts, "player-session-final");
    mkdirSync(evidence, { recursive: true });
    // Docs cite proof outside the six-run index (rare landmarks, geography,
    // earlier player proof). Make every artifact visible; only the current run
    // index stays a real directory so a fixture can break one fact safely.
    for (const entry of readdirSync(resolve(REPO, "artifacts"), { withFileTypes: true })) {
        if (!entry.isDirectory() || entry.name === "player-session-final") continue;
        symlinkSync(resolve(REPO, "artifacts", entry.name), resolve(artifacts, entry.name), "dir");
    }
    copyFileSync(resolve(EVIDENCE, "summary.json"), resolve(evidence, "summary.json"));
    const runDirs = new Set(RUNS);
    for (const entry of readdirSync(EVIDENCE, { withFileTypes: true })) {
        if (entry.isDirectory()) runDirs.add(entry.name);
    }
    for (const name of runDirs) {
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

test("an audit record that names a different evidence commit fails", () => {
    check(root => {
        const file = resolve(root, "artifacts/player-session-final/summary.json");
        editJson(file, data => { data.audit.spec.evidenceCommit = "0".repeat(40); });
    }, /summary.audit.spec.evidenceCommit does not match spec coverage/);
});

test("a summary evidence commit that differs from the audit fails", () => {
    check(root => {
        const file = resolve(root, "artifacts/player-session-final/summary.json");
        editJson(file, data => { data.evidenceCommit = "0".repeat(40); });
    }, /summary.evidenceCommit does not match spec coverage evidenceCommit/);
});

test("an audit record whose totals disagree with the spec audit fails", () => {
    check(root => {
        const file = resolve(root, "artifacts/player-session-final/summary.json");
        editJson(file, data => { data.audit.spec.open = 1; });
    }, /summary.audit.spec.open does not match spec coverage totals/);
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

test("an explore window above 55 ms fails", () => {
    check(root => {
        const dir = materialize(root);
        const summaryPath = resolve(root, "artifacts/player-session-final/summary.json");
        const summary = JSON.parse(readFileSync(summaryPath, "utf8"));
        const commit = summary.measuredAppCommit;
        const explore = {
            commit,
            budget: { p95Ms: 55, longTasks: 50 },
            viewport: { width: 600, height: 900 },
            cpuThrottle: 4,
            pageErrors: [],
            window: {
                p95Ms: 33.3,
                longTasks: 0,
                maxMs: 40,
                marks: ["pan-start", "pan-end", "zoom-in", "zoom-out", "panel-open", "panel-close"]
                    .map(name => ({ name, at: 0 }))
            },
            idle: { p95Ms: 16.7, maxMs: 16.7, longTasks: 0 }
        };
        writeFileSync(resolve(dir, "explore-window.json"), JSON.stringify(explore, null, 2));
        editJson(summaryPath, data => {
            data.runs[0].explore = { p95Ms: 33.3, longTasks: 0, maxMs: 40, idle: { longTasks: 0 } };
        });
        editJson(resolve(dir, "explore-window.json"), data => { data.window.p95Ms = 56; });
    }, /explore p95 56 exceeds 55/);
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
        // Pick a value the measured purchase did not actually pay. The old
        // hard-coded -19 became a no-op when a run legitimately bought at 19 G.
        editJson(resolve(dir, "purchase.json"), data => {
            data.goldDelta = data.goldDelta === -19 ? -18 : -19;
        });
    }, /gold delta -?(18|19)/);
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
        editJson(resolve(dir, "purchase.json"), data => {
            data.ledgerGold = data.ledgerGold === 19 ? 18 : 19;
        });
    }, /ledger (18|19) gold/);
});

test("a purchase whose gold balances do not match its delta fails", () => {
    check(root => {
        const dir = materialize(root);
        editJson(resolve(dir, "purchase.json"), data => { data.beforeGold += 1; });
    }, /gold arithmetic does not reconcile/);
});

test("a purchase whose settled gold does not match the post-click balance fails", () => {
    check(root => {
        const dir = materialize(root);
        editJson(resolve(dir, "purchase.json"), data => { data.afterGold += 1; });
    }, /post-click gold does not equal/);
});

test("a summary phase order that disagrees with the marks fails", () => {
    check(root => {
        const file = resolve(root, "artifacts/player-session-final/summary.json");
        editJson(file, data => { data.runs[0].phaseOrder = data.runs[0].phaseOrder.slice().reverse(); });
    }, /summary phaseOrder does not match/);
});

test("a missing live terrain proof entry fails", () => {
    check(root => {
        const file = resolve(root, "artifacts/player-session-final/summary.json");
        editJson(file, data => { delete data.liveTerrainProof; });
    }, /summary\.liveTerrainProof is missing/);
});

test("a stale live terrain proof commit fails", () => {
    check(root => {
        const file = resolve(root, "artifacts/player-session-final/summary.json");
        editJson(file, data => {
            data.liveTerrainProof.measuredHostCommit = "7e9a98ff45665d43752836c80fca26980790e14f";
            data.liveTerrainProof.runtimeCommit = "7e9a98ff45665d43752836c80fca26980790e14f";
        });
    }, /summary\.liveTerrainProof\.measuredHostCommit names a stale live proof commit/);
});

test("a live terrain proof whose recorded commit differs from the index fails", () => {
    check(root => {
        const file = resolve(root, "artifacts/player-session-final/summary.json");
        const summary = JSON.parse(readFileSync(file, "utf8"));
        const name = summary.liveTerrainProof.canonical.captures
            .replace(/^artifacts\/player-session-final\//, "").replace(/\/$/, "");
        const dir = materialize(root, name);
        editJson(resolve(dir, "proof.json"), proof => { proof.commit = "0".repeat(40); });
    }, /liveTerrainProof\.canonical proof commit 0+ does not match the index commit/);
});

test("a missing live terrain proof artifact fails", () => {
    check(root => {
        const file = resolve(root, "artifacts/player-session-final/summary.json");
        const summary = JSON.parse(readFileSync(file, "utf8"));
        const name = summary.liveTerrainProof.canonical.captures
            .replace(/^artifacts\/player-session-final\//, "").replace(/\/$/, "");
        const dir = materialize(root, name);
        unlinkSync(resolve(dir, "proof.json"));
    }, /liveTerrainProof\.canonical\.proof is missing/);
});

test("a skipped close reef/ice capture fails the live terrain index", () => {
    check(root => {
        const file = resolve(root, "artifacts/player-session-final/summary.json");
        const summary = JSON.parse(readFileSync(file, "utf8"));
        const name = summary.liveTerrainProof.canonical.captures
            .replace(/^artifacts\/player-session-final\//, "").replace(/\/$/, "");
        const dir = materialize(root, name);
        editJson(resolve(dir, "proof.json"), proof => {
            proof.coastal.closeReefIceCapture = null;
            proof.coastal.closeReefIceDetailPixels = null;
        });
    }, /liveTerrainProof\.canonical\.desktop close reef\/ice capture is missing or was skipped/);
});

test("a missing close reef/ice still fails the live terrain index", () => {
    check(root => {
        const file = resolve(root, "artifacts/player-session-final/summary.json");
        const summary = JSON.parse(readFileSync(file, "utf8"));
        const name = summary.liveTerrainProof.mirror.captures
            .replace(/^artifacts\/player-session-final\//, "").replace(/\/$/, "");
        const dir = materialize(root, name);
        unlinkSync(resolve(dir, summary.liveTerrainProof.mirror.close.phone.file));
    }, /liveTerrainProof\.mirror\.phone close reef\/ice still is missing/);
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
