// Negative fixtures for the release evidence gate. Every case starts from the
// real committed index, breaks one fact and requires a named, non-zero failure.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const SCRIPT = resolve(REPO, "game/scripts/verify-evidence-index.mjs");
const EVIDENCE = resolve(REPO, "artifacts/player-session-final");
const DOCS = resolve(REPO, "game/docs/CAMPAIGN_VERIFICATION.md");
const SUMMARY = JSON.parse(readFileSync(resolve(EVIDENCE, "summary.json"), "utf8"));
const RUNS = SUMMARY.runs.map(run => run.run);
const RUN = RUNS[0];
// Capture directories are derived from the committed summary so the fixtures
// keep working on later releases instead of naming an old release's directory.
const P4_CAPTURE_DIR = String(SUMMARY.p4ChunkStreaming?.canonical?.captures || "").replace(/\/$/, "");
const P4_PLAY_CAPTURE_DIR = String(SUMMARY.p4PlayerPlaytest?.canonical?.captures || "").replace(/\/$/, "");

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
    for (const entry of readdirSync(EVIDENCE, { withFileTypes: true })) {
        if (entry.isFile() && entry.name !== "summary.json") {
            copyFileSync(resolve(EVIDENCE, entry.name), resolve(evidence, entry.name));
        }
    }
    symlinkSync(resolve(REPO, "game"), resolve(root, "game"), "dir");
    return root;
}

function run(root, docs = DOCS, extraEnv = {}) {
    return spawnSync(process.execPath, [SCRIPT], {
        cwd: REPO,
        encoding: "utf8",
        env: { ...process.env, EVIDENCE_ROOT: root, EVIDENCE_DOCS: docs, ...extraEnv }
    });
}

const CLAIM_DOC_SOURCES = [
    ["CHANGELOG.md", resolve(REPO, "game/CHANGELOG.md")],
    ["CAMPAIGN_VERIFICATION.md", resolve(REPO, "game/docs/CAMPAIGN_VERIFICATION.md")],
    ["CHUNK_STREAMING.md", resolve(REPO, "game/docs/CHUNK_STREAMING.md")],
];

function copyClaimDocs(root) {
    const dir = resolve(root, "claim-docs");
    mkdirSync(dir, { recursive: true });
    for (const [name, source] of CLAIM_DOC_SOURCES) copyFileSync(source, resolve(dir, name));
    return dir;
}

function editClaimBlocks(dir, mutate) {
    for (const [name] of CLAIM_DOC_SOURCES) {
        const file = resolve(dir, name);
        const text = readFileSync(file, "utf8");
        const pattern = /<!--\s*evidence-claims:3\.131\.0\s*\n([\s\S]*?)-->/;
        const match = text.match(pattern);
        assert.ok(match, `${name} must carry an evidence-claims block`);
        const block = JSON.parse(match[1]);
        mutate(block);
        writeFileSync(file, text.replace(pattern, `<!-- evidence-claims:3.131.0\n${JSON.stringify(block, null, 2)}\n-->`));
    }
    return CLAIM_DOC_SOURCES.map(([name]) => resolve(dir, name)).join(",");
}

function materialize(root, name = RUN) {
    const target = resolve(root, "artifacts/player-session-final", name);
    rmSync(target, { recursive: true, force: true });
    cpSync(resolve(EVIDENCE, name), target, { recursive: true });
    return target;
}

function materializeArtifact(root, relDir) {
    const parts = relDir.split("/");
    const top = resolve(root, parts[0], parts[1]);
    const target = resolve(root, relDir);
    rmSync(top, { recursive: true, force: true });
    mkdirSync(top, { recursive: true });
    for (const entry of readdirSync(resolve(REPO, parts[0], parts[1]), { withFileTypes: true })) {
        if (entry.name === parts[2]) continue;
        symlinkSync(resolve(REPO, parts[0], parts[1], entry.name), resolve(top, entry.name), entry.isDirectory() ? "dir" : "file");
    }
    cpSync(resolve(REPO, relDir), target, { recursive: true });
    return target;
}

function editJson(path, mutate) {
    const data = JSON.parse(readFileSync(path, "utf8"));
    mutate(data);
    writeFileSync(path, JSON.stringify(data, null, 2));
}

// Replaces the shared game symlink with a real directory whose spec-audit
// outputs are private copies, so a fixture can break one metadata field
// without touching the committed repository.
function copyGameForSpec(root) {
    const gameDir = resolve(root, "game");
    unlinkSync(gameDir);
    mkdirSync(gameDir, { recursive: true });
    for (const entry of readdirSync(resolve(REPO, "game"), { withFileTypes: true })) {
        if (entry.name === "docs" || entry.name === "js") continue;
        symlinkSync(resolve(REPO, "game", entry.name), resolve(gameDir, entry.name), entry.isDirectory() ? "dir" : "file");
    }
    for (const [dirName, copied] of [["docs", new Set(["spec-coverage.json", "SPEC_COVERAGE_AUDIT.md"])], ["js", new Set()]]) {
        const sourceDir = resolve(REPO, "game", dirName);
        const targetDir = resolve(gameDir, dirName);
        mkdirSync(targetDir, { recursive: true });
        for (const entry of readdirSync(sourceDir, { withFileTypes: true })) {
            if (entry.name === "generated") continue;
            const source = resolve(sourceDir, entry.name);
            const target = resolve(targetDir, entry.name);
            if (copied.has(entry.name)) copyFileSync(source, target);
            else symlinkSync(source, target, entry.isDirectory() ? "dir" : "file");
        }
    }
    const sourceGenerated = resolve(REPO, "game/js/generated");
    const targetGenerated = resolve(gameDir, "js/generated");
    mkdirSync(targetGenerated, { recursive: true });
    for (const entry of readdirSync(sourceGenerated, { withFileTypes: true })) {
        const source = resolve(sourceGenerated, entry.name);
        const target = resolve(targetGenerated, entry.name);
        if (entry.name === "spec-coverage.js") copyFileSync(source, target);
        else symlinkSync(source, target, entry.isDirectory() ? "dir" : "file");
    }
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
    }, /summary\.auditRecordCommit does not match summary\.evidenceCommit|summary\.evidenceCommit 0+ is not the commit that added/);
});

test("stale spec metadata evidenceCommit fails", () => {
    const root = makeRoot();
    try {
        copyGameForSpec(root);
        const specPath = resolve(root, "game/docs/spec-coverage.json");
        editJson(specPath, data => { data.evidenceCommit = "13d0b67cbc1fc17fdf27ddbe939afed34cbf4561"; });
        const result = run(root);
        assert.notEqual(result.status, 0, "stale spec evidenceCommit must fail");
        assert.match(result.stderr, /spec coverage evidenceCommit [0-9a-f]{40} is stale: expected final evidence commit/);
    } finally {
        rmSync(root, { recursive: true, force: true });
    }
});

test("stale spec metadata generatedAt fails", () => {
    const root = makeRoot();
    try {
        copyGameForSpec(root);
        const specPath = resolve(root, "game/docs/spec-coverage.json");
        editJson(specPath, data => { data.generatedAt = "2020-01-01T00:00:00.000Z"; });
        const result = run(root);
        assert.notEqual(result.status, 0, "stale spec generatedAt must fail");
        assert.match(result.stderr, /spec coverage generatedAt \S+ is stale: older than base commit date/);
    } finally {
        rmSync(root, { recursive: true, force: true });
    }
});

test("stale spec metadata baseCommitDate fails", { skip: SUMMARY.liveCaptureStaging ? "preview runtime staging checks baseCommitDate on the final evidence commit" : false }, () => {
    const root = makeRoot();
    try {
        copyGameForSpec(root);
        const specPath = resolve(root, "game/docs/spec-coverage.json");
        editJson(specPath, data => { data.baseCommitDate = "2020-01-01T00:00:00Z"; });
        const result = run(root);
        assert.notEqual(result.status, 0, "stale spec baseCommitDate must fail");
        assert.match(result.stderr, /spec coverage baseCommitDate \S+ does not match evidence commit date/);
    } finally {
        rmSync(root, { recursive: true, force: true });
    }
});

test("a documentation evidenceCommit that differs from the summary fails", () => {
    const root = makeRoot();
    try {
        const dir = copyClaimDocs(root);
        const claims = editClaimBlocks(dir, block => { block.evidenceCommit = block.runtimeCommit; });
        const result = run(root, DOCS, { EVIDENCE_CLAIM_DOCS: claims });
        assert.notEqual(result.status, 0, "a docs/summary evidence-commit divergence must fail");
        assert.match(result.stderr, /documentation claims evidenceCommit [0-9a-f]{40} does not match summary\.evidenceCommit/);
    } finally {
        rmSync(root, { recursive: true, force: true });
    }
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

test("a missing historical live sharpness entry fails", () => {
    check(root => {
        const file = resolve(root, "artifacts/player-session-final/summary.json");
        editJson(file, data => { delete data.historicalProofs.liveTerrainSharpness; });
    }, /summary\.historicalProofs\.liveTerrainSharpness is missing/);
});

test("a stale historical live sharpness commit fails", () => {
    check(root => {
        const file = resolve(root, "artifacts/player-session-final/summary.json");
        editJson(file, data => {
            data.historicalProofs.liveTerrainSharpness.capturedCommit = "7e9a98ff45665d43752836c80fca26980790e14f";
        });
    }, /summary\.historicalProofs\.liveTerrainSharpness\.capturedCommit names a stale live proof commit/);
});

test("a historical sharpness proof whose recorded commit differs from the index fails", () => {
    check(root => {
        const file = resolve(root, "artifacts/player-session-final/summary.json");
        const summary = JSON.parse(readFileSync(file, "utf8"));
        const name = summary.historicalProofs.liveTerrainSharpness.canonical.captures
            .replace(/^artifacts\/player-session-final\//, "").replace(/\/$/, "");
        const dir = materialize(root, name);
        editJson(resolve(dir, "proof.json"), proof => { proof.commit = "0".repeat(40); });
    }, /historicalProofs\.liveTerrainSharpness\.canonical proof commit 0+ does not match the index commit/);
});

test("a missing historical sharpness proof artifact fails", () => {
    check(root => {
        const file = resolve(root, "artifacts/player-session-final/summary.json");
        const summary = JSON.parse(readFileSync(file, "utf8"));
        const name = summary.historicalProofs.liveTerrainSharpness.canonical.captures
            .replace(/^artifacts\/player-session-final\//, "").replace(/\/$/, "");
        const dir = materialize(root, name);
        unlinkSync(resolve(dir, "proof.json"));
    }, /historicalProofs\.liveTerrainSharpness\.canonical\.proof is missing/);
});

test("a skipped close reef/ice capture fails the historical sharpness index", () => {
    check(root => {
        const file = resolve(root, "artifacts/player-session-final/summary.json");
        const summary = JSON.parse(readFileSync(file, "utf8"));
        const name = summary.historicalProofs.liveTerrainSharpness.canonical.captures
            .replace(/^artifacts\/player-session-final\//, "").replace(/\/$/, "");
        const dir = materialize(root, name);
        editJson(resolve(dir, "proof.json"), proof => {
            proof.coastal.closeReefIceCapture = null;
            proof.coastal.closeReefIceDetailPixels = null;
        });
    }, /historicalProofs\.liveTerrainSharpness\.canonical\.desktop close reef\/ice capture is missing or was skipped/);
});

test("a missing close reef/ice still fails the historical sharpness index", () => {
    check(root => {
        const file = resolve(root, "artifacts/player-session-final/summary.json");
        const summary = JSON.parse(readFileSync(file, "utf8"));
        const name = summary.historicalProofs.liveTerrainSharpness.mirror.captures
            .replace(/^artifacts\/player-session-final\//, "").replace(/\/$/, "");
        const dir = materialize(root, name);
        unlinkSync(resolve(dir, summary.historicalProofs.liveTerrainSharpness.mirror.close.phone.file));
    }, /historicalProofs\.liveTerrainSharpness\.mirror\.phone close reef\/ice still is missing/);
});

function lockCaptureName(root, side = "canonical") {
    const summary = JSON.parse(readFileSync(resolve(root, "artifacts/player-session-final/summary.json"), "utf8"));
    return summary.liveTerrainLock[side].captures.replace(/^artifacts\/player-session-final\//, "").replace(/\/$/, "");
}

test("a missing liveTerrainLock block fails", () => {
    check(root => {
        const file = resolve(root, "artifacts/player-session-final/summary.json");
        editJson(file, data => { delete data.liveTerrainLock; });
    }, /summary\.liveTerrainLock is missing/);
});

test("a short or duplicate liveTerrainLock runtimeCodeCommit fails", () => {
    check(root => {
        const file = resolve(root, "artifacts/player-session-final/summary.json");
        editJson(file, data => { data.liveTerrainLock.runtimeCodeCommit = "d165b3e4"; });
    }, /liveTerrainLock\.runtimeCodeCommit must not use a short or duplicate hash/);
});

test("changed liveTerrainLock thresholds fail", () => {
    check(root => {
        const file = resolve(root, "artifacts/player-session-final/summary.json");
        editJson(file, data => { data.liveTerrainLock.thresholds.driftMaxCss = 1.7; });
    }, /liveTerrainLock\.thresholds are not the frozen 1\.6\/4\.5\/1\.5 values/);
});

test("a stale liveTerrainLock host commit fails", () => {
    check(root => {
        const file = resolve(root, "artifacts/player-session-final/summary.json");
        editJson(file, data => {
            data.measuredHostCommit = "7e9a98ff45665d43752836c80fca26980790e14f";
            data.liveTerrainLock.measuredHostCommit = "7e9a98ff45665d43752836c80fca26980790e14f";
        });
    }, /liveTerrainLock\.measuredHostCommit names a stale live proof commit/);
});

test("a liveTerrainLock canonical commit that disagrees with the artifact fails", () => {
    check(root => {
        const file = resolve(root, "artifacts/player-session-final/summary.json");
        editJson(file, data => { data.liveTerrainLock.canonical.commit = "0".repeat(40); });
    }, /liveTerrainLock\.canonical\.commit does not match summary\.liveTerrainLock\.measuredHostCommit/);
});

test("a liveTerrainLock artifact with fewer pairs fails", () => {
    check(root => {
        const dir = materialize(root, lockCaptureName(root));
        editJson(resolve(dir, "terrain-entity-lock.json"), data => { data.pairs.pop(); });
    }, /must have 54 pairs/);
});

test("a liveTerrainLock artifact with fewer edge-pan cases fails", () => {
    check(root => {
        const dir = materialize(root, lockCaptureName(root));
        editJson(resolve(dir, "terrain-entity-lock.json"), data => { data.edgePan.pop(); });
    }, /must have 14 edge-pan cases/);
});

test("a liveTerrainLock artifact missing a phone mid-pan stop fails", () => {
    check(root => {
        const dir = materialize(root, lockCaptureName(root));
        editJson(resolve(dir, "terrain-entity-lock.json"), data => {
            const edge = data.edgePan.find(item => item.profile === "phone" && item.label === "modal-stop-edge-pan");
            assert.ok(edge, "phone mid-pan stop case must exist");
            edge.label = "overlay-edge-pan";
        });
    }, /phone is missing edge-pan case modal-stop-edge-pan/);
});

test("a skipped phone zoom-in building shift fails", () => {
    check(root => {
        const dir = materialize(root, lockCaptureName(root));
        editJson(resolve(dir, "terrain-entity-lock.json"), data => {
            const pair = data.pairs.find(item => item.from.startsWith("phone-") && item.phase === "city-zoom-in-preset4");
            assert.ok(pair, "phone zoom-in pair must exist");
            pair.building = null;
            pair.buildingZero = null;
            pair.relativeDrift = null;
            pair.buildingShareB = 0;
        });
    }, /phone city-zoom-in-preset4 building drift was not measured/);
});

test("a synthetic 3 px building-layer slip in the stored artifact fails", () => {
    check(root => {
        const dir = materialize(root, lockCaptureName(root));
        editJson(resolve(dir, "terrain-entity-lock.json"), data => {
            const pair = data.pairs.find(item => item.from.startsWith("phone-") && item.phase === "city-interior-drag-during");
            assert.ok(pair && pair.building, "phone interior drag pair must carry a measured building shift");
            pair.building.x = 3;
            pair.building.y = 0;
            pair.relativeDrift = 3;
        });
    }, /(building shift 3,0 px exceeds 1\.6 CSS px|relative drift 3 px exceeds 1\.6 CSS px)/);
});

test("a missing stability capture file fails", () => {
    check(root => {
        const file = resolve(root, "artifacts/player-session-final/summary.json");
        const summary = JSON.parse(readFileSync(file, "utf8"));
        const name = summary.liveTerrainLock.stability.dir.replace(/^artifacts\/player-session-final\//, "").replace(/\/$/, "");
        const dir = materialize(root, name);
        unlinkSync(resolve(dir, "terrain-stability-level-2.png"));
    }, /stability level 2 capture is missing/);
});

test("a missing p3Geography block fails", () => {
    check(root => {
        const file = resolve(root, "artifacts/player-session-final/summary.json");
        editJson(file, data => { delete data.p3Geography; });
    }, /summary\.p3Geography is missing/);
});

test("a p3Geography proof above the 55 ms frame budget fails", () => {
    check(root => {
        const file = resolve(root, "artifacts/player-session-final/summary.json");
        const summary = JSON.parse(readFileSync(file, "utf8"));
        const dir = materializeArtifact(root, summary.p3Geography.canonical.captures.replace(/\/$/, ""));
        editJson(resolve(dir, "exploration-proof.json"), proof => { proof.performance.frameP95 = 56; });
    }, /summary\.p3Geography\.canonical proof frame p95 56 exceeds 55 ms/);
});

test("a p3Geography proof that was not captured live fails", () => {
    check(root => {
        const file = resolve(root, "artifacts/player-session-final/summary.json");
        const summary = JSON.parse(readFileSync(file, "utf8"));
        const dir = materializeArtifact(root, summary.p3Geography.mirror.captures.replace(/\/$/, ""));
        editJson(resolve(dir, "exploration-proof.json"), proof => { proof.live = false; });
    }, /summary\.p3Geography\.mirror proof was not captured from a live \/version\.json host/);
});

test("a p3Geography summary aggregate that disagrees with its proof fails", () => {
    check(root => {
        const file = resolve(root, "artifacts/player-session-final/summary.json");
        editJson(file, data => { data.p3Geography.canonical.frameP95 += 1; });
    }, /summary\.p3Geography\.canonical\.frameP95 does not match its artifact/);
});

test("a missing phonePanFluidity block fails", () => {
    check(root => {
        const file = resolve(root, "artifacts/player-session-final/summary.json");
        editJson(file, data => { delete data.phonePanFluidity; });
    }, /summary\.phonePanFluidity is missing/);
});

test("a phonePanFluidity proof that used the weak pan layer fails", () => {
    check(root => {
        const file = resolve(root, "artifacts/player-session-final/summary.json");
        const summary = JSON.parse(readFileSync(file, "utf8"));
        const dir = materializeArtifact(root, summary.phonePanFluidity.canonical.captures.replace(/\/$/, ""));
        editJson(resolve(dir, "proof.json"), proof => { proof.performance.layers.weakPanFrames = 1; });
    }, /summary\.phonePanFluidity\.canonical proof moving view used the weak pan layer/);
});

test("a phonePanFluidity summary aggregate that disagrees with its proof fails", () => {
    check(root => {
        const file = resolve(root, "artifacts/player-session-final/summary.json");
        editJson(file, data => { data.phonePanFluidity.mirror.movedTiles += 1; });
    }, /summary\.phonePanFluidity\.mirror\.movedTiles does not match its artifact/);
});

test("a stability capture commit that differs from the served host commit fails", () => {
    check(root => {
        const file = resolve(root, "artifacts/player-session-final/summary.json");
        editJson(file, data => { data.liveTerrainLock.stability.captureCommit = "0".repeat(40); });
    }, /stability\.captureCommit does not match summary\.liveTerrainLock\.measuredHostCommit/);
});

test("a measuredAppCommit that differs from the measured host commit fails", () => {
    check(root => {
        const file = resolve(root, "artifacts/player-session-final/summary.json");
        editJson(file, data => { data.measuredAppCommit = "0".repeat(40); });
    }, /summary\.measuredAppCommit does not match summary\.measuredHostCommit/);
});

test("a historical sharpness commit that differs from the active host commit fails", () => {
    check(root => {
        const file = resolve(root, "artifacts/player-session-final/summary.json");
        editJson(file, data => { data.historicalProofs.liveTerrainSharpness.capturedCommit = "0".repeat(40); });
    }, /historicalProofs\.liveTerrainSharpness\.capturedCommit does not match the active served host commit/);
});

test("a runtimeEquivalence whose live proof artifact is missing fails", () => {
    check(root => {
        const file = resolve(root, "artifacts/player-session-final/summary.json");
        editJson(file, data => { data.runtimeEquivalence.proof = "artifacts/player-session-final/runtime-equivalence-0000000.json"; });
    }, /runtimeEquivalence\.proof is missing/);
});

test("a runtimeEquivalence runtime hash that disagrees with the source runtime fails", () => {
    check(root => {
        const file = resolve(root, "artifacts/player-session-final/summary.json");
        editJson(file, data => { data.runtimeEquivalence.runtimeHash = "0".repeat(64); });
    }, /runtimeEquivalence runtimeHash 0{64} does not match current source runtime/);
});

test("a live runtime proof artifact hash that disagrees with the source runtime fails", () => {
    check(root => {
        const summary = JSON.parse(readFileSync(resolve(root, "artifacts/player-session-final/summary.json"), "utf8"));
        const file = resolve(root, summary.runtimeEquivalence.proof);
        editJson(file, data => { data.files["js/presentation/weak-pan.js"] = "0".repeat(64); });
    }, /runtimeEquivalence artifact hash for js\/presentation\/weak-pan\.js does not match current source runtime/);
});

test("a p4ChunkStreaming p95 that disagrees with its live proof fails", () => {
    check(root => {
        const file = resolve(root, "artifacts/player-session-final/summary.json");
        editJson(file, data => { data.p4ChunkStreaming.canonical.p95Ms = 999; });
    }, /summary\.p4ChunkStreaming\.canonical\.p95Ms does not match its proof/);
});

test("a p4 proof that drops the phone minimap touch targets fails", () => {
    check(root => {
        const dir = materializeArtifact(root, P4_CAPTURE_DIR);
        editJson(resolve(dir, "proof.json"), data => { data.minimap.controls.touchTargets = false; });
    }, /summary\.p4ChunkStreaming\.canonical proof phone minimap touch targets must be at least 44x44 CSS px/);
});

test("a p4 proof whose bounded record count exceeds the low-end limit fails", () => {
    check(root => {
        const dir = materializeArtifact(root, P4_CAPTURE_DIR);
        editJson(resolve(dir, "proof.json"), data => { data.lifecycle.finalTotal = 161; });
    }, /summary\.p4ChunkStreaming\.canonical proof final record count must stay inside the low-end 160 record limit/);
});

test("a p4 player playtest p95 that disagrees with its live proof fails", () => {
    check(root => {
        const file = resolve(root, "artifacts/player-session-final/summary.json");
        editJson(file, data => { data.p4PlayerPlaytest.canonical.scenarios["mobile-low"].p95Ms = 999; });
    }, /summary\.p4PlayerPlaytest\.canonical\.mobile-low\.p95Ms does not match its proof/);
});

test("a p4 player playtest proof that exceeds the low-end long-task budget fails", () => {
    check(root => {
        const dir = materializeArtifact(root, P4_PLAY_CAPTURE_DIR);
        editJson(resolve(dir, "mobile-low.json"), data => {
            data.performance.longTasks = Array.from({ length: 51 }, (_, index) => ({ start: index * 1000, duration: 60, phase: "pan" }));
            data.performance.longTaskCount = 51;
        });
    }, /summary\.p4PlayerPlaytest\.canonical\.mobile-low proof long tasks 51 exceed 50/);
});

test("a p4 player playtest failure scenario that never settled fails", () => {
    check(root => {
        const dir = materializeArtifact(root, P4_PLAY_CAPTURE_DIR);
        editJson(resolve(dir, "fail-crash.json"), data => { data.failure.settled = false; });
    }, /summary\.p4PlayerPlaytest\.canonical\.fail-crash proof forced failure did not settle/);
});

test("a p4 player playtest leg with a black scan cell fails", () => {
    check(root => {
        const dir = materializeArtifact(root, P4_PLAY_CAPTURE_DIR);
        editJson(resolve(dir, "mobile-low.json"), data => { data.legs[2].blank.black = 3; });
    }, /summary\.p4PlayerPlaytest\.canonical\.mobile-low proof leg west found a black or white scan cell/);
});

test("a p4 player playtest whose worker checksum disagrees fails", () => {
    check(root => {
        const dir = materializeArtifact(root, P4_PLAY_CAPTURE_DIR);
        editJson(resolve(dir, "desktop.json"), data => { data.workerChecksum.match = false; });
    }, /summary\.p4PlayerPlaytest\.canonical\.desktop proof worker checksum did not match the synchronous builder/);
});

test("a p4 player playtest that drops a scenario proof fails", () => {
    check(root => {
        const dir = materializeArtifact(root, P4_PLAY_CAPTURE_DIR);
        unlinkSync(resolve(dir, "fail-error.json"));
    }, /summary\.p4PlayerPlaytest\.canonical\.fail-error proof is missing/);
});

test("a p4 player playtest with too few screenshots fails", () => {
    check(root => {
        const dir = materializeArtifact(root, P4_PLAY_CAPTURE_DIR);
        editJson(resolve(dir, "mobile-low.json"), data => { data.screenshots = data.screenshots.slice(0, 5); });
    }, /summary\.p4PlayerPlaytest\.canonical\.mobile-low proof must list at least 9 screenshots/);
});

test("a p4 player playtest summary entry with a stale frame count fails", () => {
    check(root => {
        const file = resolve(root, "artifacts/player-session-final/summary.json");
        editJson(file, data => { data.p4PlayerPlaytest.canonical.scenarios.desktop.frames = 1; });
    }, /summary\.p4PlayerPlaytest\.canonical\.desktop\.frames does not match its proof/);
});

test("a p4 player playtest captures directory from the other host side fails", () => {
    check(root => {
        const file = resolve(root, "artifacts/player-session-final/summary.json");
        editJson(file, data => { data.p4PlayerPlaytest.canonical.captures = data.p4PlayerPlaytest.mirror.captures; });
    }, /summary\.p4PlayerPlaytest\.canonical\.captures is not a live playtest capture directory/);
});

test("a p4 player playtest failure proof without its recovered scan fails", () => {
    check(root => {
        const dir = materializeArtifact(root, P4_PLAY_CAPTURE_DIR);
        editJson(resolve(dir, "fail-crash.json"), data => { delete data.failure.blank; });
    }, /summary\.p4PlayerPlaytest\.canonical\.fail-crash proof failure scan is missing: recovered/);
});

test("a p4 player playtest desktop proof above the desktop long-task ceiling fails", () => {
    check(root => {
        const dir = materializeArtifact(root, P4_PLAY_CAPTURE_DIR);
        editJson(resolve(dir, "desktop.json"), data => {
            data.performance.longTasks = Array.from({ length: 101 }, (_, index) => ({ start: index * 1000, duration: 60 }));
            data.performance.longTaskCount = 101;
        });
    }, /summary\.p4PlayerPlaytest\.canonical\.desktop proof long tasks 101 exceed 100/);
});

test("a p4 player playtest realm still without its scenario prefix fails", () => {
    check(root => {
        const dir = materializeArtifact(root, P4_PLAY_CAPTURE_DIR);
        editJson(resolve(dir, "mobile-low.json"), data => {
            data.screenshots = data.screenshots.map(name => name === "mobile-low-01-realm.png" ? "mobile-01-realm.png" : name);
        });
    }, /summary\.p4PlayerPlaytest\.canonical\.mobile-low proof must name its realm screenshot mobile-low-01-realm\.png/);
});

test("a p4 player playtest screenshot shared by two scenarios fails", () => {
    check(root => {
        const dir = materializeArtifact(root, P4_PLAY_CAPTURE_DIR);
        editJson(resolve(dir, "fail-crash.json"), data => {
            data.screenshots = data.screenshots.map(name => name === "fail-crash-mobile-02-during-recovery.png" ? "fail-error-mobile-02-during-recovery.png" : name);
        });
    }, /summary\.p4PlayerPlaytest\.canonical\.fail-error proof screenshot fail-error-mobile-02-during-recovery\.png is also claimed by fail-crash/);
});

test("a p3Geography capture commit that differs from the live proof commit fails", () => {
    check(root => {
        const file = resolve(root, "artifacts/player-session-final/summary.json");
        editJson(file, data => { data.p3Geography.measuredHostCommit = "0".repeat(40); });
    }, /summary\.p3Geography\.measuredHostCommit does not match a runtime-equivalent commit/);
});

test("a 0.02 raw field drift below the old rounding threshold fails the reload proof", () => {
    const root = makeRoot();
    try {
        const summary = JSON.parse(readFileSync(resolve(root, "artifacts/player-session-final/summary.json"), "utf8"));
        const dir = materializeArtifact(root, summary.chunkPersistenceLifecycle.canonical.captures.replace(/\/$/, ""));
        editJson(resolve(dir, "proof.json"), data => {
            const field = data.flows.saveReload.fieldPersistence.reloaded.chunks[0].fields[0];
            // 0.02 in growth (0 -> 0.02) was hidden by the old round-to-1-decimal
            // projection. The raw persisted row, rawRow and value must all drift.
            field.growth = Number(field.growth) + 0.02;
            if (Array.isArray(field.deltaRow)) field.deltaRow[5] = field.growth;
            if (Array.isArray(field.rawRow)) field.rawRow[5] = field.growth;
        });
        const result = run(root);
        assert.notEqual(result.status, 0, "the broken field proof must fail");
        assert.match(result.stderr, /flow \(a\) field \S+ growth is not exactly equal in the persisted store after reload|flow \(a\) field chunk \S+ raw stored rows differ after reload|flow \(a\) field \S+ raw stored row does not match/);
    } finally {
        rmSync(root, { recursive: true, force: true });
    }
});

test("a missing frontier player proof block fails", () => {
    check(root => {
        const file = resolve(root, "artifacts/player-session-final/summary.json");
        editJson(file, data => { delete data.frontierPlayerProof; });
    }, /summary\.frontierPlayerProof is missing/);
});

test("a frontier player proof action above the low-end p95 budget fails", () => {
    check(root => {
        const dir = materializeArtifact(root, SUMMARY.frontierPlayerProof.canonical.capture.replace(/\/frontier-player-proof\.json$/, ""));
        editJson(resolve(dir, "frontier-player-proof.json"), data => { data.actions[0].p95Ms = 60; });
    }, /frontier proof canonical action border-walk-materialise window p95 60ms exceeds the 55ms low-end budget/);
});

test("a frontier player proof action above the low-end long-task budget fails", () => {
    check(root => {
        const dir = materializeArtifact(root, SUMMARY.frontierPlayerProof.canonical.capture.replace(/\/frontier-player-proof\.json$/, ""));
        editJson(resolve(dir, "frontier-player-proof.json"), data => { data.actions[1].longTasks = 51; });
    }, /frontier proof canonical action world-panel-travel-envoy window has 51 long tasks \(budget 50\)/);
});

test("a frontier proof capture from the other host side fails", () => {
    check(root => {
        const file = resolve(root, "artifacts/player-session-final/summary.json");
        editJson(file, data => { data.frontierPlayerProof.canonical.capture = data.frontierPlayerProof.mirror.capture; });
    }, /summary\.frontierPlayerProof\.canonical\.capture directory must belong to the canonical host side/);
});

test("a frontier proof that counts the full realm import as a gameplay window fails", () => {
    check(root => {
        const dir = materializeArtifact(root, SUMMARY.frontierPlayerProof.canonical.capture.replace(/\/frontier-player-proof\.json$/, ""));
        editJson(resolve(dir, "frontier-player-proof.json"), data => { data.actions[4].name = "import-save"; });
    }, /frontier proof canonical action 5 must be export-save, found import-save/);
});

test("a frontier proof without its separately timed import load fails", () => {
    check(root => {
        const dir = materializeArtifact(root, SUMMARY.frontierPlayerProof.canonical.capture.replace(/\/frontier-player-proof\.json$/, ""));
        editJson(resolve(dir, "frontier-player-proof.json"), data => { delete data.importLoad; });
    }, /frontier proof canonical importLoad\.durationMs is missing/);
});

test("canonical and mirror frontier proofs that disagree on player evidence fail", () => {
    check(root => {
        const dir = materializeArtifact(root, SUMMARY.frontierPlayerProof.canonical.capture.replace(/\/frontier-player-proof\.json$/, ""));
        editJson(resolve(dir, "frontier-player-proof.json"), data => { data.evidence.house.x = 999; });
    }, /summary\.frontierPlayerProof canonical and mirror frontier proofs disagree on evidence\.house/);
});

test("a frontier player proof without its Prompt 6 loop capture fails", () => {
    check(root => {
        const file = resolve(root, "artifacts/player-session-final/summary.json");
        editJson(file, data => { delete data.frontierPlayerProof.canonical.prompt6Loop; });
    }, /summary\.frontierPlayerProof\.canonical\.prompt6Loop is missing/);
});

const HAS_COMMITTED_PROMPT6_CAPTURE = Boolean(SUMMARY.frontierPlayerProof?.canonical?.prompt6Loop
    && existsSync(resolve(EVIDENCE, String(SUMMARY.frontierPlayerProof.canonical.capture || "").replace(/\/frontier-player-proof\.json$/, ""), "prompt6-loop/frontier-prompt6-loop.json")));

test("a Prompt 6 loop tent that does not span a chunk border fails", { skip: HAS_COMMITTED_PROMPT6_CAPTURE ? false : "preview runtime staging has no live Prompt 6 capture yet" }, () => {
    check(root => {
        const dir = materializeArtifact(root, SUMMARY.frontierPlayerProof.canonical.capture.replace(/\/frontier-player-proof\.json$/, ""));
        editJson(resolve(dir, "prompt6-loop/frontier-prompt6-loop.json"), data => { data.evidence.tent.footprintChunks = ["0,6"]; });
    }, /prompt6 loop canonical tent footprint must span a chunk border/);
});

test("a Prompt 6 loop whose returned chunk did not apply the new year fails", { skip: HAS_COMMITTED_PROMPT6_CAPTURE ? false : "preview runtime staging has no live Prompt 6 capture yet" }, () => {
    check(root => {
        const dir = materializeArtifact(root, SUMMARY.frontierPlayerProof.canonical.capture.replace(/\/frontier-player-proof\.json$/, ""));
        editJson(resolve(dir, "prompt6-loop/frontier-prompt6-loop.json"), data => { data.evidence.unload.regionalAppliedYear = 1; });
    }, /prompt6 loop canonical returned chunk did not apply the new year/);
});

test("a documentation shared-tree claim that is missing from the runtime-equivalence artifact fails", () => {
    const root = makeRoot();
    try {
        const summary = JSON.parse(readFileSync(resolve(root, "artifacts/player-session-final/summary.json"), "utf8"));
        const claimMatch = /<!--\s*evidence-claims:3\.131\.0\s*\n([\s\S]*?)-->/.exec(readFileSync(resolve(REPO, "game/CHANGELOG.md"), "utf8"));
        const sourceFix = claimMatch ? JSON.parse(claimMatch[1]).sourceFixCommit : null;
        assert.ok(sourceFix, "the changelog evidence block must name the source-fix commit");
        const docs = copyClaimDocs(root);
        const claims = editClaimBlocks(docs ? resolve(root, "claim-docs") : root, block => {
            if (!block.sharedRuntimeCommits.includes(sourceFix)) block.sharedRuntimeCommits.push(sourceFix);
        });
        const result = run(root, DOCS, { EVIDENCE_CLAIM_DOCS: claims });
        assert.notEqual(result.status, 0, "a shared claim without artifact tree hashes must fail");
        assert.match(result.stderr, /runtime-equivalence artifact gitRuntimeTreeHashes\.sharedCommits is missing shared commit|shared commit .* runtime tree|sourceFixCommit/);
        assert.ok(summary.runtimeEquivalence);
        const cleanDocs = copyClaimDocs(root);
        const claimText = readFileSync(resolve(cleanDocs, "CHANGELOG.md"), "utf8");
        const blockMatch = /<!--\s*evidence-claims:3\.131\.0\s*\n([\s\S]*?)-->/.exec(claimText);
        assert.ok(blockMatch);
        const block = JSON.parse(blockMatch[1]);
        for (const name of ["CHANGELOG.md", "CAMPAIGN_VERIFICATION.md", "CHUNK_STREAMING.md"]) {
            const file = resolve(cleanDocs, name);
            const original = readFileSync(CLAIM_DOC_SOURCES.find(([sourceName]) => sourceName === name)[1], "utf8");
            const swapped = original.replace(`source-fix commit is \`${block.sourceFixCommit}\``, `source-fix commit is \`${block.runtimeCommit}\``);
            assert.notEqual(swapped, original, "the prose role sentence must exist");
            writeFileSync(file, swapped);
        }
        const proseClaims = ["CHANGELOG.md", "CAMPAIGN_VERIFICATION.md", "CHUNK_STREAMING.md"].map(name => resolve(cleanDocs, name)).join(",");
        const proseResult = run(root, DOCS, { EVIDENCE_CLAIM_DOCS: proseClaims });
        assert.notEqual(proseResult.status, 0, "misattributed prose roles must fail even with a valid metadata block");
        assert.match(proseResult.stderr, /prose attributes sourceFixCommit to [0-9a-f]{40} instead of [0-9a-f]{40}/);
    } finally {
        rmSync(root, { recursive: true, force: true });
    }
});

test("a runtime-equivalence tree hash that disagrees with git history fails", () => {
    const root = makeRoot();
    try {
        const summary = JSON.parse(readFileSync(resolve(root, "artifacts/player-session-final/summary.json"), "utf8"));
        const file = resolve(root, summary.runtimeEquivalence.proof);
        editJson(file, data => {
            const commit = data.gitRuntimeTreeHashes.sharedCommits.find(sha => sha !== data.liveCommit) || data.liveCommit;
            data.gitRuntimeTreeHashes.commits[commit]["game/js"] = "0".repeat(40);
        });
        const result = run(root);
        assert.notEqual(result.status, 0, "a forged tree hash must fail");
        assert.match(result.stderr, /disagrees with git history|does not prove identical runtime git trees/);
    } finally {
        rmSync(root, { recursive: true, force: true });
    }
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
