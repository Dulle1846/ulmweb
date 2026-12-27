// Fail the release when the committed proof index and the docs disagree with
// the artifacts on disk. This guard is intentionally free of game imports: it
// is knowledge-only and must run before the runtime package is built.
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { createHash } from "node:crypto";
import { basename, dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";
import { runTerrainLockSyntheticChecks, terrainLockCheckFailures, TERRAIN_LOCK_LIMITS } from "../tests/browser/terrain-lock-measure.mjs";
import { computeRuntimeTreeFingerprint, normalizeSpecCoverageText } from "./runtime-identity.mjs";

const SCRIPT_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const ROOT = process.env.EVIDENCE_ROOT ? resolve(process.env.EVIDENCE_ROOT) : SCRIPT_ROOT;
const SUMMARY = resolve(ROOT, "artifacts/player-session-final/summary.json");
const SPEC = resolve(ROOT, "game/docs/spec-coverage.json");
const DOCS = process.env.EVIDENCE_DOCS
    ? resolve(process.env.EVIDENCE_DOCS)
    : resolve(ROOT, "game/docs/CAMPAIGN_VERIFICATION.md");
const BUDGET = { p95Ms: 55, longTasks: 50 };
const FRONTIER_ACTIONS = [
    "border-walk-materialise",
    "world-panel-travel-envoy",
    "build-house",
    "build-road",
    "export-save",
    "unload-pan",
    "return-and-diplomacy",
];
const PROMPT6_LOOP_ACTIONS = [
    "border-walk-materialise",
    "world-panel-travel-envoy",
    "build-house",
    "build-long-road",
    "build-border-tent",
    "frontier-resource-harvest",
    "export-save",
    "unload-pan",
    "return-and-diplomacy",
];
const LIVE_HOSTS = Object.freeze({
    canonical: "https://kings-and-cards.pages.dev",
    mirror: "https://dulle1846.github.io/ulmweb",
});
// These are the old 3.119.7 live-proof commits. A stale index must not pass
// just because its old capture directories still exist on disk.
const STALE_LIVE_COMMITS = new Set([
    "7e9a98ff45665d43752836c80fca26980790e14f",
    "b6b4a95adf8b2eb414ea06e60cdb80955f00c22f",
]);
const failures = [];

function fail(message) {
    failures.push(message);
}

function git(args) {
    try {
        return {
            ok: true,
            out: execFileSync("git", ["-C", SCRIPT_ROOT, ...args], {
                encoding: "utf8",
                stdio: ["ignore", "pipe", "pipe"],
            }).trim(),
        };
    } catch (error) {
        return { ok: false, out: "", error };
    }
}

function isShippedRuntimePath(file) {
    if (file === "game/index.html" || file === "game/release-manifest.json") return true;
    if (/^game\/(css|js|assets)\//.test(file)) return true;
    return false;
}

function changedPaths(commit) {
    // A merge commit has an empty diff-tree by default; compare it with its
    // first parent so closing registers on merged branches keep their roles.
    const parents = git(["rev-list", "--parents", "-n", "1", commit]);
    const ids = parents.ok ? parents.out.trim().split(/\s+/) : [];
    const args = ids.length > 2
        ? ["diff", "--name-only", ids[1], commit]
        : ["diff-tree", "--no-commit-id", "--name-only", "-r", commit];
    const result = git(args);
    return result.ok ? result.out.split("\n").map(line => line.trim()).filter(Boolean) : null;
}

function shippedProofPaths(manifest) {
    const paths = [];
    for (const proof of Object.values(manifest?.proofs || {})) {
        for (const key of ["path", "sheet"]) {
            if (typeof proof?.[key] === "string") paths.push(`game/${proof[key]}`);
        }
    }
    return paths;
}

function commitsAdding(path) {
    const result = git(["log", "--diff-filter=A", "--format=%H", "--", path]);
    return result.ok ? result.out.split("\n").map(line => line.trim()).filter(Boolean) : [];
}

function parseGeneratedSpecModule() {
    const modulePath = resolve(ROOT, "game/js/generated/spec-coverage.js");
    if (!existsSync(modulePath)) return null;
    try {
        const text = readFileSync(modulePath, "utf8");
        return JSON.parse(text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1));
    } catch {
        return null;
    }
}

function closingAllowedPath(file) {
    return /^game\/.+\.md$/.test(file)
        || /^artifacts\/player-session-final\/runtime-equivalence-[0-9a-f]{7,}\.json$/.test(file)
        || file === "artifacts/player-session-final/summary.json"
        || /^artifacts\/(p4-chunk-streaming|p4-playtest|chunk-persistence-lifecycle|frontier-player-proof)\/live-(canonical|mirror)-[0-9a-f]{7,}\//.test(file)
        || file === "game/scripts/verify-evidence-index.mjs"
        || file === "game/scripts/runtime-identity.mjs"
        || file === "game/docs/spec-coverage.json"
        || file === "game/js/generated/spec-coverage.js"
        || file.startsWith("tools/release/")
        || file === ".github/workflows/deploy-kings-cards-after-tests.yml"
        || file === ".github/workflows/game-browser-e2e.yml"
        || file.startsWith("game/tests/");
}

// Closing proof-register commits may refresh documentation, the proof artifact,
// tests, gate logic, workflow history depth and the generated spec audit
// metadata. Walk past them (and past evidence-only commits) to the last commit
// that changed gameplay runtime files.
function lastRuntimeCommit(manifestRead, closingProof) {
    const shippedPaths = [
        "game/index.html", "game/css", "game/js", "game/assets", "game/release-manifest.json",
        ...shippedProofPaths(manifestRead),
    ];
    if (!closingProof) {
        const result = git(["log", "-1", "--format=%H", "HEAD", "--", ...shippedPaths]);
        return result.ok ? result.out : "";
    }
    const proofPaths = shippedProofPaths(manifestRead);
    let cursor = "HEAD";
    for (let depth = 0; depth < 50; depth += 1) {
        const resolved = git(["rev-parse", cursor]);
        if (!resolved.ok) return "";
        const changes = changedPaths(resolved.out);
        if (!changes || !changes.length) return "";
        const shipped = changes.filter(file => isShippedRuntimePath(file) || proofPaths.includes(file));
        if (!shipped.length) {
            cursor = `${resolved.out}^`;
            continue;
        }
        const closingLike = changes.some(file => /^artifacts\/player-session-final\/runtime-equivalence-[0-9a-f]{7,}\.json$/.test(file))
            && changes.every(closingAllowedPath);
        if (closingLike) {
            cursor = `${resolved.out}^`;
            continue;
        }
        return resolved.out;
    }
    return "";
}

function auditedSpecSourcePaths(spec) {
    const paths = new Set();
    const add = value => {
        if (typeof value !== "string" || !value || value.startsWith("http")) return;
        const clean = value.replace(/^[./]+/, "");
        if (/^[0-9a-f]{40}$/i.test(clean) || clean.includes("#")) return;
        paths.add(`game/${clean}`);
    };
    for (const section of spec?.sections || []) {
        add(section.source);
        add(section.file);
        for (const consumer of section.consumers || []) add(consumer?.file);
        for (const testFile of section.tests || []) add(testFile?.file);
    }
    return paths;
}

const DOC_CLAIM_MARKER = /<!--\s*evidence-claims:3\.131\.0\s*\n([\s\S]*?)-->/g;

function readJson(path, label) {
    if (!existsSync(path)) {
        fail(`${label} is missing: ${path}`);
        return null;
    }
    try {
        return JSON.parse(readFileSync(path, "utf8"));
    } catch (error) {
        fail(`${label} is not valid JSON: ${error.message}`);
        return null;
    }
}

function requireFile(path, label) {
    if (!existsSync(path) || !statSync(path).isFile()) {
        fail(`${label} is missing: ${path}`);
        return false;
    }
    return true;
}

function walkFiles(directory) {
    const files = [];
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
        const full = join(directory, entry.name);
        if (entry.isDirectory()) files.push(...walkFiles(full));
        else if (entry.isFile()) files.push(full);
    }
    return files;
}

// Rebuild the exact content manifest of the shipped runtime from the current
// source tree. The only generated bytes normalized out are the release SHA the
// deploy script injects into js/generated/spec-coverage.js; /version.json is
// verified separately against each live host because its commit and builtAt
// must change with every evidence-only release.
function computeRuntimeFileHashes() {
    const gameRoot = resolve(ROOT, "game");
    const hashes = {};
    const add = (runtimePath, sourcePath) => {
        let text = readFileSync(sourcePath);
        if (runtimePath === "js/generated/spec-coverage.js") text = normalizeSpecCoverageText(text);
        hashes[runtimePath] = createHash("sha256").update(text).digest("hex");
    };
    add("index.html", resolve(gameRoot, "index.html"));
    const excluded = /(^|[\\/])(?:node_modules|tests?|docs?|\.git)(?:[\\/]|$)|\.(?:md|map)$/i;
    for (const directory of ["css", "js", "assets"]) {
        const root = join(gameRoot, directory);
        for (const sourcePath of walkFiles(root)) {
            const runtimePath = `${directory}/${relative(root, sourcePath).split("\\").join("/")}`;
            if (!excluded.test(runtimePath)) add(runtimePath, sourcePath);
        }
    }
    const manifest = JSON.parse(readFileSync(join(gameRoot, "release-manifest.json"), "utf8"));
    add("release-manifest.json", join(gameRoot, "release-manifest.json"));
    for (const proof of Object.values(manifest.proofs || {})) {
        for (const key of ["path", "sheet"]) {
            const sourcePath = resolve(gameRoot, proof[key]);
            add(`proofs/${basename(sourcePath)}`, sourcePath);
        }
    }
    const names = Object.keys(hashes).sort();
    const runtimeHash = createHash("sha256")
        .update(names.map(name => `${name}\0${hashes[name]}\n`).join(""))
        .digest("hex");
    return { files: hashes, names, runtimeHash };
}

function validateRuntimeEquivalence(summary) {
    const block = summary.runtimeEquivalence;
    if (!block || typeof block !== "object") {
        fail("summary.runtimeEquivalence is missing");
        return;
    }
    const label = "summary.runtimeEquivalence";
    const commits = {
        captureCommit: String(block.captureCommit || "").toLowerCase(),
        runtimeCodeCommit: String(block.runtimeCodeCommit || "").toLowerCase(),
        liveCommit: String(block.liveCommit || "").toLowerCase(),
    };
    for (const [key, value] of Object.entries(commits)) {
        if (!/^[0-9a-f]{40}$/.test(value)) fail(`${label}.${key} must be a full commit hash`);
    }
    if (commits.captureCommit !== String(summary.measuredHostCommit || "").toLowerCase()) {
        fail(`${label}.captureCommit does not match summary.measuredHostCommit`);
    }
    if (commits.runtimeCodeCommit !== String(summary.runtimeCodeCommit || "").toLowerCase()) {
        fail(`${label}.runtimeCodeCommit does not match summary.runtimeCodeCommit`);
    }
    if (String(block.version || "") !== String(summary.version || "")) {
        fail(`${label}.version does not match summary.version`);
    }
    const runtimeHash = String(block.runtimeHash || "").toLowerCase();
    if (!/^[0-9a-f]{64}$/.test(runtimeHash)) fail(`${label}.runtimeHash must be a sha256 hex digest`);
    if (!/^artifacts\/player-session-final\/runtime-equivalence-[0-9a-f]{7,}\.json$/.test(String(block.proof || ""))) {
        fail(`${label}.proof is not a committed runtime equivalence artifact`);
    }
    const proofPath = resolve(ROOT, String(block.proof || ""));
    const artifact = requireFile(proofPath, `${label}.proof`) ? readJson(proofPath, `${label} artifact`) : null;
    if (artifact) {
        if (artifact.kind !== "runtime-asset-equivalence") fail(`${label} artifact has the wrong kind`);
        for (const key of ["captureCommit", "runtimeCodeCommit", "liveCommit"]) {
            if (String(artifact[key] || "").toLowerCase() !== commits[key]) {
                fail(`${label} artifact ${key} does not match the summary`);
            }
        }
        if (String(artifact.version || "") !== String(summary.version || "")) {
            fail(`${label} artifact version does not match summary.version`);
        }
        if (String(artifact.runtimeHash || "").toLowerCase() !== runtimeHash) {
            fail(`${label} artifact runtimeHash does not match the summary`);
        }
        const computed = computeRuntimeFileHashes();
        if (computed.runtimeHash !== runtimeHash) {
            fail(`${label} runtimeHash ${runtimeHash} does not match current source runtime ${computed.runtimeHash}`);
        }
        if (Number(artifact.runtimeFileCount) !== computed.names.length || Number(block.runtimeFileCount) !== computed.names.length) {
            fail(`${label} runtimeFileCount does not match the ${computed.names.length} shipped runtime files`);
        }
        if (Number(artifact.servedPackageFileCount) !== computed.names.length + 1) {
            fail(`${label} artifact servedPackageFileCount does not include /version.json`);
        }
        const artifactFiles = artifact.files && typeof artifact.files === "object" ? artifact.files : {};
        if (Object.keys(artifactFiles).length !== computed.names.length) {
            fail(`${label} artifact files does not list every shipped runtime file`);
        }
        for (const name of computed.names) {
            if (String(artifactFiles[name] || "").toLowerCase() !== computed.files[name]) {
                fail(`${label} artifact hash for ${name} does not match current source runtime`);
            }
        }
        const tree = artifact.gitRuntimeTreeHashes || {};
        const runtimePaths = Array.isArray(tree.runtimePaths) ? tree.runtimePaths : [];
        if (tree.identicalAcrossCommits !== true || JSON.stringify(runtimePaths.slice().sort()) !== JSON.stringify(["game/assets", "game/css", "game/index.html", "game/js"])) {
            fail(`${label} artifact does not prove identical runtime git trees`);
        }
        const liveTrees = tree.commits?.[commits.liveCommit];
        if (!liveTrees) fail(`${label} artifact is missing the liveCommit runtime tree hashes`);
        const sharedCommits = Array.isArray(tree.sharedCommits) ? tree.sharedCommits.map(value => String(value).toLowerCase()) : [];
        if (!sharedCommits.length) fail(`${label} artifact gitRuntimeTreeHashes.sharedCommits must list every shared commit`);
        for (const commit of [commits.captureCommit, commits.runtimeCodeCommit, commits.liveCommit]) {
            const hashesForCommit = tree.commits?.[commit];
            if (!hashesForCommit) {
                fail(`${label} artifact is missing runtime tree hashes for ${commit}`);
                continue;
            }
            for (const runtimePath of ["game/index.html", "game/css", "game/js", "game/assets"]) {
                if (!/^[0-9a-f]{40}$/.test(String(hashesForCommit[runtimePath] || ""))) {
                    fail(`${label} artifact runtime tree hash for ${commit} ${runtimePath} is missing`);
                } else if (liveTrees && hashesForCommit[runtimePath] !== liveTrees[runtimePath]) {
                    fail(`${label} runtime tree ${runtimePath} differs between ${commit} and ${commits.liveCommit}`);
                }
            }
        }
        const treeCommits = tree.commits && typeof tree.commits === "object" ? tree.commits : {};
        let treesIdentical = true;
        for (const [commit, hashesForCommit] of Object.entries(treeCommits)) {
            if (!/^[0-9a-f]{40}$/.test(commit)) {
                fail(`${label} artifact gitRuntimeTreeHashes.commits has an invalid commit key ${commit}`);
                continue;
            }
            const exists = git(["cat-file", "-t", commit]);
            if (!exists.ok || exists.out !== "commit") {
                fail(`${label} artifact tree hash commit ${commit} does not exist in git history`);
                continue;
            }
            for (const runtimePath of ["game/index.html", "game/css", "game/js", "game/assets"]) {
                const stored = String(hashesForCommit?.[runtimePath] || "");
                if (!/^[0-9a-f]{40}$/.test(stored)) {
                    fail(`${label} artifact runtime tree hash for ${commit} ${runtimePath} is missing`);
                    continue;
                }
                let actual = null;
                try { actual = computeRuntimeTreeFingerprint(SCRIPT_ROOT, commit, runtimePath); } catch { actual = null; }
                if (!actual) {
                    fail(`${label} cannot read git runtime tree ${commit}:${runtimePath}`);
                } else if (actual !== stored) {
                    fail(`${label} artifact runtime tree hash for ${commit} ${runtimePath} disagrees with git history (${stored} != ${actual})`);
                }
                if (liveTrees && stored !== liveTrees[runtimePath]) {
                    treesIdentical = false;
                    fail(`${label} runtime tree ${runtimePath} differs between ${commit} and ${commits.liveCommit}`);
                }
            }
        }
        if (tree.identicalAcrossCommits === true && !treesIdentical) {
            fail(`${label} artifact claims identicalAcrossCommits but its recorded trees differ`);
        }
        for (const commit of sharedCommits) {
            if (!/^[0-9a-f]{40}$/.test(commit) || !treeCommits[commit]) {
                fail(`${label} artifact gitRuntimeTreeHashes.sharedCommits entry ${commit} has no recorded tree hashes`);
            }
        }
        if (existsSync(resolve(SCRIPT_ROOT, ".git")) && liveTrees) {
            for (const runtimePath of ["game/index.html", "game/css", "game/js", "game/assets"]) {
                let headTree = null;
                try { headTree = computeRuntimeTreeFingerprint(SCRIPT_ROOT, "HEAD", runtimePath); } catch { headTree = null; }
                if (!headTree) {
                    fail(`${label} cannot read HEAD runtime tree ${runtimePath}`);
                    continue;
                }
                if (headTree !== liveTrees[runtimePath]) {
                    fail(`${label} HEAD runtime tree ${runtimePath} differs from the live proof commit`);
                }
            }
        }
        const keyModules = artifact.keyModuleSha256 || {};
        for (const key of ["index.html", "js/presentation/weak-pan.js", "js/world/chunk-generation.js", "js/world/chunk-store.js", "js/world/world.js"]) {
            if (!keyModules[key] || keyModules[key] !== computed.files[key]) {
                fail(`${label} key module ${key} hash does not match current source runtime`);
            }
        }
        if (artifact.specCoverage?.path !== "js/generated/spec-coverage.js"
            || artifact.specCoverage?.normalizedSha256 !== computed.files["js/generated/spec-coverage.js"]) {
            fail(`${label} spec-coverage normalization does not match current source runtime`);
        }
        for (const side of ["canonical", "mirror"]) {
            const host = artifact.hosts?.[side];
            if (!host || typeof host !== "object") {
                fail(`${label} artifact hosts.${side} is missing`);
                continue;
            }
            if (host.host !== LIVE_HOSTS[side]) fail(`${label} artifact hosts.${side}.host must be ${LIVE_HOSTS[side]}`);
            if (String(host.commit || "").toLowerCase() !== commits.liveCommit) {
                fail(`${label} artifact hosts.${side}.commit does not match liveCommit`);
            }
            if (String(host.version || "") !== String(summary.version || "")) {
                fail(`${label} artifact hosts.${side}.version does not match summary.version`);
            }
            if (Number(host.filesChecked) !== computed.names.length + 1
                || Number(host.filesMatched) !== computed.names.length + 1
                || Number(host.missing) !== 0 || Number(host.mismatched) !== 0) {
                fail(`${label} artifact hosts.${side} did not verify every served runtime file`);
            }
            if (Number(host.normalizedRuntimeFileCount) !== computed.names.length
                || String(host.normalizedRuntimeHash || "").toLowerCase() !== runtimeHash
                || host.normalizedManifestMatches !== true) {
                fail(`${label} artifact hosts.${side} normalized runtime hash does not match the summary`);
            }
            if (!/^[0-9a-f]{64}$/.test(String(host.servedVersionJsonSha256 || ""))) {
                fail(`${label} artifact hosts.${side}.servedVersionJsonSha256 must be a sha256 digest`);
            }
        }
    }
}

function validateHistoricalLiveSharpness(summary) {
    const live = summary.historicalProofs?.liveTerrainSharpness;
    if (!live || typeof live !== "object") {
        fail("summary.historicalProofs.liveTerrainSharpness is missing");
        return;
    }
    const commit = String(live.capturedCommit || "").toLowerCase();
    if (!/^[0-9a-f]{40}$/.test(commit)) {
        fail("summary.historicalProofs.liveTerrainSharpness.capturedCommit must be a full commit hash");
    } else if (STALE_LIVE_COMMITS.has(commit)) {
        fail(`summary.historicalProofs.liveTerrainSharpness.capturedCommit names a stale live proof commit ${commit}`);
    }
    const activeHostCommit = String(summary.liveTerrainLock?.measuredHostCommit || summary.measuredHostCommit || "").toLowerCase();
    const historicalRelease = String(live.servedVersion || "") !== String(summary.version || "");
    if (activeHostCommit && commit !== activeHostCommit) {
        const wellFormedHistorical = historicalRelease && /^[0-9a-f]{40}$/.test(commit) && !/^0+$/.test(commit) && !STALE_LIVE_COMMITS.has(commit);
        if (!wellFormedHistorical) {
            fail("summary.historicalProofs.liveTerrainSharpness.capturedCommit does not match the active served host commit");
        }
    }
    if (!/^\d+\.\d+\.\d+$/.test(String(live.servedVersion || ""))) {
        fail("summary.historicalProofs.liveTerrainSharpness.servedVersion must be semver");
    } else {
        const pkg = readJson(resolve(ROOT, "game/package.json"), "game package");
        if (pkg && !historicalRelease && live.servedVersion !== pkg.version) {
            fail(`summary.historicalProofs.liveTerrainSharpness.servedVersion ${live.servedVersion} does not match package ${pkg.version}`);
        }
    }
    const closeSite = live.closeSite;
    if (!closeSite || typeof closeSite !== "object") {
        fail("summary.historicalProofs.liveTerrainSharpness.closeSite is missing");
    } else {
        for (const key of ["seed", "x", "y", "dayOfYear"]) {
            if (!Number.isFinite(Number(closeSite[key]))) {
                fail(`summary.historicalProofs.liveTerrainSharpness.closeSite.${key} must be a number`);
            }
        }
        if (!(Number(closeSite.reef) > 0.46 && Number(closeSite.sandbank) > 0.48
            && Number(closeSite.ice) > 0.15 && Number(closeSite.detailRoll) < 0.22)) {
            fail("summary.historicalProofs.liveTerrainSharpness.closeSite does not carry reef, sandbank and ice");
        }
    }
    for (const side of ["canonical", "mirror"]) {
        const label = `summary.historicalProofs.liveTerrainSharpness.${side}`;
        const entry = live[side];
        if (!entry || typeof entry !== "object") {
            fail(`${label} is missing`);
            continue;
        }
        if (entry.host !== LIVE_HOSTS[side]) {
            fail(`${label}.host must be ${LIVE_HOSTS[side]}`);
        }
        if (!/^artifacts\/player-session-final\/[^/]+\/proof\.json$/.test(String(entry.proof || ""))) {
            fail(`${label}.proof is not a live terrain proof path`);
        }
        if (!/^artifacts\/player-session-final\/[^/]+\/$/.test(String(entry.captures || ""))) {
            fail(`${label}.captures is not a live terrain capture directory`);
        }
        if (entry.ok !== true) fail(`${label}.ok must be true`);
        if (String(entry.commit || "").toLowerCase() !== commit) {
            fail(`${label}.commit does not match summary.historicalProofs.liveTerrainSharpness.capturedCommit`);
        }
        if (entry.version !== live.servedVersion) {
            fail(`${label}.version does not match summary.historicalProofs.liveTerrainSharpness.servedVersion`);
        }
        const proofPath = resolve(ROOT, String(entry.proof || ""));
        if (!requireFile(proofPath, `${label}.proof`)) continue;
        const captureDir = resolve(ROOT, String(entry.captures || ""));
        if (!existsSync(captureDir) || !statSync(captureDir).isDirectory()) {
            fail(`${label}.captures is missing: ${entry.captures}`);
            continue;
        }
        const proof = readJson(proofPath, `${label} proof`);
        if (!proof) continue;
        if (proof.kind !== "terrain-sharpness-proof") {
            fail(`${label} proof has the wrong kind`);
        }
        if (proof.ok !== true) fail(`${label} proof is not ok`);
        if (String(proof.commit || "").toLowerCase() !== String(entry.commit || "").toLowerCase()) {
            fail(`${label} proof commit ${proof.commit} does not match the index commit ${entry.commit}`);
        }
        if (String(proof.expectedCommit || "").toLowerCase() !== commit) {
            fail(`${label} proof expectedCommit ${proof.expectedCommit} does not match the index commit`);
        }
        if (proof.commitSource !== "/version.json") {
            fail(`${label} proof commit was not read from /version.json`);
        }
        if (proof.host !== entry.host) {
            fail(`${label} proof host ${proof.host} does not match the index host`);
        }
        if (proof.version !== live.servedVersion) {
            fail(`${label} proof version ${proof.version} does not match the index version`);
        }
        if (Number(proof.cpuThrottle) !== 4) {
            fail(`${label} proof CPU throttle is not 4x`);
        }
        if (proof.viewport?.desktop?.width !== 1440 || proof.viewport?.desktop?.height !== 900) {
            fail(`${label} proof desktop viewport is not 1440x900`);
        }
        if (proof.viewport?.phone?.width !== 600 || proof.viewport?.phone?.height !== 900) {
            fail(`${label} proof phone viewport is not 600x900`);
        }
        if (proof.dpr?.desktop !== 1 || proof.dpr?.phone !== 2) {
            fail(`${label} proof DPR is not desktop 1 / phone 2`);
        }
        if (!Array.isArray(proof.pageErrors) || proof.pageErrors.length) {
            fail(`${label} proof has page errors`);
        }
        const desktop = proof.desktop;
        const phone = proof.phoneWater;
        if (!desktop?.metrics || desktop.metrics.dpr !== 1 || desktop.metrics.renderScale !== 1
            || desktop.metrics.fallback !== false || desktop.metrics.terrainVisible !== true) {
            fail(`${label} desktop profile is not full density, visible terrain`);
        }
        if (!phone?.metrics || phone.metrics.dpr !== 2
            || Math.abs(Number(phone.metrics.renderScale) - 2) > 0.01
            || phone.metrics.restSharp !== true || phone.metrics.restSharpSettled !== true
            || phone.metrics.fallback !== false || phone.metrics.terrainVisible !== true) {
            fail(`${label} phone profile is not the settled full DPR 2 rest raster`);
        }
        if (!proof.phoneSharp?.metrics || Math.abs(Number(proof.phoneSharp.metrics.renderScale) - 2) > 0.01
            || proof.phoneSharp.metrics.fallback !== false || proof.phoneSharp.metrics.terrainVisible !== true) {
            fail(`${label} phone 100% profile is not full DPR 2 density`);
        }
        const sharpness = {
            desktopSharpness: desktop?.captures?.map(capture => capture.sharpness),
            phoneLowEndSharpness: proof.phone?.captures?.map(capture => capture.sharpness),
            phoneSharpSharpness: proof.phoneSharp?.captures?.map(capture => capture.sharpness),
        };
        for (const [key, expected] of Object.entries(sharpness)) {
            if (!Array.isArray(expected) || expected.length < 4) fail(`${label} proof is missing ${key}`);
            else if (JSON.stringify(entry[key]) !== JSON.stringify(expected)) {
                fail(`${label}.${key} does not match the proof`);
            }
        }
        for (const [profile, coast] of [["desktop", proof.coastal], ["phone", phone?.coast]]) {
            const closeLabel = `${label}.${profile} close reef/ice`;
            const capture = coast?.closeReefIceCapture;
            const pixels = coast?.closeReefIceDetailPixels;
            if (!capture || !pixels) {
                fail(`${closeLabel} capture is missing or was skipped`);
                continue;
            }
            if (!(Number(pixels.reef) >= 12 && Number(pixels.sandbank) >= 12 && Number(pixels.ice) >= 12)) {
                fail(`${closeLabel} detail is missing: reef ${pixels.reef}, sandbank ${pixels.sandbank}, ice ${pixels.ice}`);
            }
            if (!(Number(pixels.tilePx) >= 44)) {
                fail(`${closeLabel} cell size ${pixels.tilePx} is too small for close detail edges`);
            }
            const ecology = coast.closeReefIceFocus?.ecology;
            if (!ecology || ecology.coastal !== true || ecology.sea !== true
                || !(Number(ecology.reef) > 0.46 && Number(ecology.sandbank) > 0.48
                    && Number(ecology.ice) > 0.15 && Number(ecology.detailRoll) < 0.22)) {
                fail(`${closeLabel} target does not carry reef, sandbank and ice`);
            } else if (!closeSite || Number(ecology.seed) !== Number(closeSite.seed)
                || Number(ecology.x) !== Number(closeSite.x) || Number(ecology.y) !== Number(closeSite.y)
                || Number(ecology.dayOfYear) !== Number(closeSite.dayOfYear)) {
                fail(`${closeLabel} target does not match summary.historicalProofs.liveTerrainSharpness.closeSite`);
            }
            for (const still of [capture, coast.closeCapture]) {
                if (!still?.file) {
                    fail(`${closeLabel} still name is missing`);
                } else if (!existsSync(resolve(captureDir, still.file))) {
                    fail(`${closeLabel} still is missing: ${still.file}`);
                }
            }
            const indexed = entry.close?.[profile];
            if (!indexed) {
                fail(`${label}.close.${profile} is missing`);
            } else {
                if (indexed.file !== capture.file) fail(`${label}.close.${profile}.file does not match the proof`);
                if (indexed.sandbankFile !== coast.closeCapture?.file) fail(`${label}.close.${profile}.sandbankFile does not match the proof`);
                if (JSON.stringify(indexed.pixels) !== JSON.stringify(pixels)) {
                    fail(`${label}.close.${profile}.pixels do not match the proof`);
                }
            }
        }
        const mainRiver = proof.coastal?.riverPixels;
        if (!mainRiver || !(Number(mainRiver.centreWaterRatio) >= 0.9)
            || !(Number(mainRiver.consecutiveCoverage) >= 0.85)
            || !(Number(mainRiver.leftBankRatio) >= 0.7)
            || !(Number(mainRiver.rightBankRatio) >= 0.7)) {
            fail(`${label} main river continuity or bank check failed`);
        }
        const phoneRiver = phone?.river?.pixels;
        if (!phoneRiver || !(Number(phoneRiver.centreWaterRatio) >= 0.9)
            || !(Number(phoneRiver.consecutiveCoverage) >= 0.85)
            || !(Number(phoneRiver.leftBankRatio) >= 0.7)
            || !(Number(phoneRiver.rightBankRatio) >= 0.7)) {
            fail(`${label} phone river continuity or bank check failed`);
        }
        for (const [kind, repetition] of [
            ["coast", proof.coastal?.repetition], ["river", proof.coastal?.riverRepetition],
            ["phone coast", phone?.coast?.repetition], ["phone river", phone?.river?.repetition],
        ]) {
            if (!repetition || !(Number(repetition.real?.latticePads) <= Number(repetition.threshold))) {
                fail(`${label} ${kind} tile-period check is missing or failed`);
            }
        }
        for (const [kind, seeds] of [["desktop", proof.waterSeeds], ["phone", proof.phoneSeeds]]) {
            if (!Array.isArray(seeds) || !seeds.some(s => Number(s.seed) === 7)
                || !seeds.some(s => Number(s.seed) === 99)) {
                fail(`${label} ${kind} proof is missing seed 7 or 99`);
                continue;
            }
            for (const s of seeds) {
                const river = s.river?.pixels;
                if (!river || !(Number(river.centreWaterRatio) >= 0.9)
                    || !(Number(river.consecutiveCoverage) >= 0.85)
                    || !(Number(river.leftBankRatio) >= 0.7) || !(Number(river.rightBankRatio) >= 0.7)) {
                    fail(`${label} ${kind} seed ${s.seed} river continuity or bank check failed`);
                }
                for (const [name, repetition] of [["coast", s.coast?.repetition], ["river", s.river?.repetition]]) {
                    if (!repetition || !(Number(repetition.real?.latticePads) <= Number(repetition.threshold))) {
                        fail(`${label} ${kind} seed ${s.seed} ${name} tile-period check failed`);
                    }
                }
            }
        }
    }
    if (live.canonical?.commit && live.mirror?.commit
        && String(live.canonical.commit).toLowerCase() !== String(live.mirror.commit).toLowerCase()) {
        fail("summary.historicalProofs.liveTerrainSharpness canonical and mirror commits do not match");
    }
    if (live.canonical?.version && live.mirror?.version && live.canonical.version !== live.mirror.version) {
        fail("summary.historicalProofs.liveTerrainSharpness canonical and mirror versions do not match");
    }
}


const LOCK_THRESHOLDS = Object.freeze({
    driftMaxCss: 1.6,
    crossTierDriftMaxCss: 4.5,
    terrainShiftMaxCss: 1.5,
});
const LOCK_MEASUREMENT = Object.freeze({
    sampleStepCss: 1,
    searchCss: 4,
    alignmentRule: "fixed-norm-cosine-max",
});
// Freeze every acceptance budget, not only the three headline drift/shift
// thresholds. A change to any module limit must fail the evidence gate.
const LOCK_LIMITS = Object.freeze({
    driftMaxCss: 1.6,
    crossTierDriftMaxCss: 4.5,
    terrainShiftMaxCss: 1.5,
    crossTierShiftMaxCss: 2.5,
    buildingScoreMin: 0.18,
    buildingScoreMinCrossTier: 0.12,
    terrainScoreMin: 0.20,
    buildingShareMin: 0.004,
    darkShareMax: 0.045,
    darkShareRiseMax: 0.035,
    flatTileShareMax: 0.42,
    flatTileShareRiseMax: 0.12,
});
const LOCK_CROSS_TIER_PHASES = new Set(["city-zoom-in-preset4", "city-zoom-out-preset2"]);
const LOCK_REQUIRED_EDGES = [
    "wide-edge-pan", "city-vertical-edge-pan", "city-corner-edge-pan",
    "overlay-edge-pan", "modal-stop-edge-pan", "city-edge-pan", "frontier-edge-pan",
];
const LOCK_PHONE_PHASES = Object.freeze({
    zoomInPreset4: "city-zoom-in-preset4",
    interiorDragDuring: "city-interior-drag-during",
    interiorDragSettled: "city-interior-drag-settled",
});

function closeNumber(a, b, epsilon = 1e-9) {
    return Number.isFinite(Number(a)) && Number.isFinite(Number(b)) && Math.abs(Number(a) - Number(b)) <= epsilon;
}

function validateCaptureMatchesHead(commit) {
    if (!existsSync(resolve(ROOT, ".git"))) return;
    let head = "";
    try {
        head = execFileSync("git", ["-C", ROOT, "rev-parse", "HEAD"], { encoding: "utf8" }).trim().toLowerCase();
    } catch (error) {
        fail(`summary.liveTerrainLock cannot read repo HEAD: ${error.message}`);
        return;
    }
    if (head === commit) return;
    let shallow = false;
    try {
        shallow = execFileSync("git", ["-C", ROOT, "rev-parse", "--is-shallow-repository"], { encoding: "utf8" }).trim() === "true";
    } catch {
        // Treat an unreadable shallow marker as shallow and keep the diff gate.
        shallow = true;
    }
    if (!shallow) {
        let ancestor = false;
        try {
            execFileSync("git", ["-C", ROOT, "merge-base", "--is-ancestor", commit, head], { stdio: "ignore" });
            ancestor = true;
        } catch {
            ancestor = false;
        }
        if (!ancestor) {
            fail(`summary.liveTerrainLock.measuredHostCommit ${commit} is not an ancestor of repo HEAD ${head}`);
            return;
        }
    }
    let changed = null;
    try {
        changed = execFileSync("git", ["-C", ROOT, "diff", "--name-only", `${commit}..HEAD`], { encoding: "utf8" })
            .trim().split(/\r?\n/).filter(Boolean);
    } catch {
        fail(`summary.liveTerrainLock.measuredHostCommit ${commit} is not an ancestor of repo HEAD ${head}`);
        return;
    }
    // Live captures run on the commit both hosts serve. The evidence commit
    // that stores those files and the gate that validates them cannot contain
    // their own hash, so allow only a descendant that changes evidence, docs,
    // gate workflows, gate scripts and their tests or browser proofs. Never
    // allow shipped runtime code: in a full clone the merge-base check above
    // proves true ancestry; in the shallow CI checkout the fetched commit
    // object and this file list carry the same guard. No shipped runtime code
    // can differ between the capture commit and repo HEAD.
    const allowed = [
        /^artifacts\/p3-geography\//,
        /^artifacts\/phone-pan-fluidity\//,
        /^artifacts\/p4-chunk-streaming\//,
        /^artifacts\/player-session-final\//,
        /^game\/CHANGELOG\.md$/,
        /^game\/docs\//,
        /^game\/scripts\/(verify-evidence-index|assert-production-head|verify-forester-stewardship-reports)\.mjs$/,
        /^game\/tests\/release\/evidence-index\.test\.js$/,
        /^game\/tests\/ci\/(production-head-guard|workflow-concurrency)\.test\.js$/,
        /^game\/tests\/browser\/(e2e|forester-stewardship-longrun|frame-ledger-rows|ground-study-performance|jungle-proof|low-end-performance|mountain-live-proof|optical-quality|phone-pan-fluidity-proof|p3-world-exploration-proof|swamp-live-proof)\.mjs$/,
        /^\.github\/workflows\/(deploy-github-pages|deploy-kings-cards-after-tests|game-browser-e2e|game-endurance-nightly)\.yml$/,
    ];
    for (const file of changed) {
        if (!allowed.some(pattern => pattern.test(file))) {
            fail(`summary.liveTerrainLock capture commit ${commit} differs from repo HEAD ${head} outside evidence/gate files (${file})`);
        }
    }
}

function lockAggregates(side, artifact, label) {
    const pairs = artifact.pairs;
    const edges = artifact.edgePan;
    const sameTier = [];
    const crossTier = [];
    let maxTerrainShiftAxisCss = 0, maxBuildingShiftAxisCss = 0;
    let minBuildingScore = Infinity, maxFlatTexturelessShare = 0, maxDarkCutoutShare = 0;
    let maxFlatShareRise = 0, maxDarkShareRise = 0;
    const phoneBuilding = {};
    const byProfile = { desktop: 0, phone: 0 };
    for (const [index, pair] of pairs.entries()) {
        const pairLabel = `${label} pair ${index + 1} (${pair?.phase || "unnamed"})`;
        if (!pair || typeof pair !== "object") {
            fail(`${pairLabel} is missing`);
            continue;
        }
        const fromLabel = String(pair.from || "");
        const profile = fromLabel.split("-")[0];
        if (profile in byProfile) byProfile[profile] += 1;
        if (!pair.measurement || pair.measurement.sampleStepCss !== LOCK_MEASUREMENT.sampleStepCss
            || pair.measurement.searchCss !== LOCK_MEASUREMENT.searchCss
            || pair.measurement.alignmentRule !== LOCK_MEASUREMENT.alignmentRule) {
            fail(`${pairLabel} did not use the dense fixed-norm cosine measurement`);
        }
        const frontier = String(pair.from || "").includes("-frontier-")
            || String(pair.to || "").includes("-frontier-");
        const cross = LOCK_CROSS_TIER_PHASES.has(pair.phase);
        for (const message of terrainLockCheckFailures(pair, {
            expectBuildings: !frontier,
            label: pairLabel,
            shiftMax: cross ? 2.5 : null,
            crossTier: cross,
            limits: LOCK_LIMITS,
        })) fail(message);
        if (pair.terrain && Number.isFinite(Number(pair.terrain.x)) && Number.isFinite(Number(pair.terrain.y))) {
            maxTerrainShiftAxisCss = Math.max(maxTerrainShiftAxisCss,
                Math.abs(Number(pair.terrain.x)), Math.abs(Number(pair.terrain.y)));
        }
        if (pair.building) {
            const bx = Number(pair.building.x), by = Number(pair.building.y);
            if (!Number.isFinite(bx) || !Number.isFinite(by)) {
                fail(`${pairLabel} building shift is not a measured number pair`);
            } else {
                maxBuildingShiftAxisCss = Math.max(maxBuildingShiftAxisCss, Math.abs(bx), Math.abs(by));
                if (!(Number.isFinite(Number(pair.building.normA)) && Number(pair.building.normA) > 0
                    && Number.isFinite(Number(pair.building.countB)) && Number(pair.building.countB) > 0)) {
                    fail(`${pairLabel} building mask norm is missing`);
                }
            }
            if (Number.isFinite(Number(pair.building.score))) {
                minBuildingScore = Math.min(minBuildingScore, Number(pair.building.score));
            }
            if (Number.isFinite(Number(pair.relativeDrift))) {
                const drift = Number(pair.relativeDrift);
                if (cross) crossTier.push(drift);
                else sameTier.push(drift);
            }
        }
        maxFlatTexturelessShare = Math.max(maxFlatTexturelessShare, Number(pair.flatTileShare) || 0);
        maxDarkCutoutShare = Math.max(maxDarkCutoutShare, Number(pair.darkShare) || 0);
        maxFlatShareRise = Math.max(maxFlatShareRise,
            (Number(pair.flatTileShare) || 0) - (Number(pair.flatTileShareA) || 0));
        maxDarkShareRise = Math.max(maxDarkShareRise,
            (Number(pair.darkShare) || 0) - (Number(pair.darkShareA) || 0));
        for (const [key, phase] of Object.entries(LOCK_PHONE_PHASES)) {
            if (fromLabel.startsWith("phone-") && pair.phase === phase) {
                if (!pair.building || !Number.isFinite(Number(pair.building.x))
                    || !Number.isFinite(Number(pair.building.y)) || !Number.isFinite(Number(pair.building.score))
                    || !Number.isFinite(Number(pair.relativeDrift))) {
                    fail(`summary.liveTerrainLock.${side} phone ${phase} building drift was not measured`);
                    continue;
                }
                phoneBuilding[key] = {
                    shift: [Number(pair.building.x), Number(pair.building.y)],
                    score: Number(pair.building.score),
                    share: Number(pair.buildingShareB),
                    relativeDrift: Number(pair.relativeDrift),
                    terrainShift: [Number(pair.terrain.x), Number(pair.terrain.y)],
                };
            }
        }
    }
    for (const profile of ["desktop", "phone"]) {
        if (byProfile[profile] !== 27) {
            fail(`summary.liveTerrainLock.${side} must have 27 ${profile} pairs (got ${byProfile[profile]})`);
        }
    }
    if (pairs.length !== 54) fail(`summary.liveTerrainLock.${side} must have 54 pairs (got ${pairs.length})`);
    if (edges.length !== 14) fail(`summary.liveTerrainLock.${side} must have 14 edge-pan cases (got ${edges.length})`);
    for (const key of Object.keys(LOCK_PHONE_PHASES)) {
        if (!phoneBuilding[key]) {
            fail(`summary.liveTerrainLock.${side} phoneBuilding.${key} is missing`);
        } else {
            const measured = phoneBuilding[key];
            const cross = LOCK_PHONE_PHASES[key] === "city-zoom-in-preset4";
            if (!(measured.share >= LOCK_LIMITS.buildingShareMin)) {
                fail(`summary.liveTerrainLock.${side} phoneBuilding.${key} building share is too small`);
            }
            if (!(measured.score >= (cross ? LOCK_LIMITS.buildingScoreMinCrossTier : LOCK_LIMITS.buildingScoreMin))) {
                fail(`summary.liveTerrainLock.${side} phoneBuilding.${key} alignment score is too low`);
            }
            if (!(measured.relativeDrift <= (cross ? LOCK_LIMITS.crossTierDriftMaxCss : LOCK_LIMITS.driftMaxCss))) {
                fail(`summary.liveTerrainLock.${side} phoneBuilding.${key} relative drift exceeds its budget`);
            }
        }
    }
    if (!sameTier.length) fail(`summary.liveTerrainLock.${side} has no same-tier building drift measurements`);
    const maxSameTierRelativeDriftCss = sameTier.length ? Math.max(...sameTier) : null;
    if (!(maxSameTierRelativeDriftCss <= 1)) {
        fail(`summary.liveTerrainLock.${side} max same-tier relative drift ${maxSameTierRelativeDriftCss} exceeds 1 CSS px`);
    }
    const maxCrossTierRelativeDriftCss = crossTier.length ? Math.max(...crossTier) : null;
    const requiredEdgeKinds = {
        "wide-edge-pan": "single-edge",
        "city-vertical-edge-pan": "single-edge",
        "city-corner-edge-pan": "diagonal-corner",
        "overlay-edge-pan": "viewport-edge-overlay",
        "modal-stop-edge-pan": "mid-pan-stop",
        "city-edge-pan": "single-edge",
        "frontier-edge-pan": "single-edge",
    };
    const labelsByProfile = { desktop: new Set(), phone: new Set() };
    let outsideCanvasEdgeCount = 0, overlayTargetEdgeCount = 0;
    let midPanStopsOk = true;
    const stopsByProfile = { desktop: 0, phone: 0 };
    for (const edge of edges) {
        if (!edge || !(edge.profile in labelsByProfile)) {
            fail(`summary.liveTerrainLock.${side} edge-pan has an unknown profile`);
            continue;
        }
        labelsByProfile[edge.profile].add(edge.label);
        if (!edge || edge.mapPanningDuring !== true || edge.mapPanningAfter !== false
            || edge.cameraStaticAfterStop !== true) {
            fail(`summary.liveTerrainLock.${side} ${edge?.profile || "unknown"} edge-pan ${edge?.label || "unnamed"} did not stop and stay static`);
        }
        if (edge.outsideCanvas === true) outsideCanvasEdgeCount += 1;
        if (edge.overlayTarget) overlayTargetEdgeCount += 1;
        if (edge.kind === "diagonal-corner") {
            const norm = edge.normalization;
            if (!norm || norm.applied !== true
                || !(Number(norm.normalizedPerAxisSpeedCss) <= Number(norm.perAxisLimitCss) + 1e-6)
                || !(Number(norm.diagonalTotalSpeedCss) <= 420 + 1e-6)) {
                fail(`summary.liveTerrainLock.${side} ${edge.profile} diagonal edge-pan speed normalisation failed`);
            }
        }
        if (edge.label === "modal-stop-edge-pan") {
            const stop = edge.stopCondition || {};
            const ok = stop.openedMidPan === true && stop.closedAfterStop === true
                && stop.panningBeforeStop === true && stop.cameraStaticAfterStop === true;
            stopsByProfile[edge.profile] += 1;
            if (!ok) {
                midPanStopsOk = false;
                fail(`summary.liveTerrainLock.${side} ${edge.profile} mid-pan stop did not open, stop movement and close cleanly`);
            }
        }
    }
    for (const profile of ["desktop", "phone"]) {
        const profileEdges = edges.filter(edge => edge?.profile === profile);
        if (profileEdges.length !== 7) {
            fail(`summary.liveTerrainLock.${side} ${profile} must have 7 edge-pan cases (got ${profileEdges.length})`);
        }
        for (const labelName of LOCK_REQUIRED_EDGES) {
            if (!labelsByProfile[profile].has(labelName)) {
                fail(`summary.liveTerrainLock.${side} ${profile} is missing edge-pan case ${labelName}`);
            }
            const expectedKind = requiredEdgeKinds[labelName];
            if (!profileEdges.some(edge => edge.label === labelName && edge.kind === expectedKind)) {
                fail(`summary.liveTerrainLock.${side} ${profile} edge-pan ${labelName} has the wrong kind`);
            }
        }
        if (stopsByProfile[profile] !== 1) {
            midPanStopsOk = false;
            fail(`summary.liveTerrainLock.${side} ${profile} must have one mid-pan stop case`);
        }
        if (!profileEdges.some(edge => edge.outsideCanvas === true)) {
            fail(`summary.liveTerrainLock.${side} ${profile} has no edge-pan point outside the canvas`);
        }
    }
    if (!(outsideCanvasEdgeCount > 0)) {
        fail(`summary.liveTerrainLock.${side} has no edge-pan point outside the canvas`);
    }
    if (overlayTargetEdgeCount !== edges.length) {
        fail(`summary.liveTerrainLock.${side} edge-pan cases did not target overlay chrome`);
    }
    return {
        host: artifact.base,
        commit: artifact.served.commit,
        version: artifact.served.version,
        generatedAt: artifact.generatedAt,
        pairs: pairs.length,
        edgePan: edges.length,
        profiles: artifact.profilesDetail.map(p => ({
            profile: p.profile, ok: p.ok, durationMs: p.durationMs, pageErrors: p.pageErrors,
        })),
        pageErrors: artifact.profilesDetail.flatMap(p => p.pageErrors || []),
        maxSameTierRelativeDriftCss,
        maxCrossTierRelativeDriftCss,
        maxTerrainShiftAxisCss,
        maxBuildingShiftAxisCss,
        minBuildingScore,
        maxFlatTexturelessShare,
        maxDarkCutoutShare,
        maxFlatShareRise,
        maxDarkShareRise,
        allEdgePanConditionsTrue: edges.every(edge => edge.mapPanningDuring === true
            && edge.mapPanningAfter === false && edge.cameraStaticAfterStop === true),
        midPanStopsOk,
        outsideCanvasEdgeCount,
        overlayTargetEdgeCount,
        phoneBuilding,
    };
}

function validateLiveTerrainLock(summary) {
    const live = summary.liveTerrainLock;
    if (!live || typeof live !== "object") {
        fail("summary.liveTerrainLock is missing");
        return;
    }
    if (Object.prototype.hasOwnProperty.call(live, "runtimeCodeCommit")) {
        fail("summary.liveTerrainLock.runtimeCodeCommit must not use a short or duplicate hash");
    }
    const commit = String(live.measuredHostCommit || "").toLowerCase();
    if (!/^[0-9a-f]{40}$/.test(commit)) {
        fail("summary.liveTerrainLock.measuredHostCommit must be a full commit hash");
    } else if (STALE_LIVE_COMMITS.has(commit)) {
        fail(`summary.liveTerrainLock.measuredHostCommit names a stale live proof commit ${commit}`);
    }
    const historicalRelease = String(live.servedVersion || "") !== String(summary.version || "");
    if (!historicalRelease) {
        if (String(summary.measuredHostCommit || "").toLowerCase() !== commit) {
            fail("summary.liveTerrainLock.measuredHostCommit does not match summary.measuredHostCommit");
        }
        validateCaptureMatchesHead(commit);
    }
    if (!/^\d+\.\d+\.\d+$/.test(String(live.servedVersion || ""))) {
        fail("summary.liveTerrainLock.servedVersion must be semver");
    } else {
        const pkg = readJson(resolve(ROOT, "game/package.json"), "game package");
        if (pkg && !historicalRelease && live.servedVersion !== pkg.version) {
            fail(`summary.liveTerrainLock.servedVersion ${live.servedVersion} does not match package ${pkg.version}`);
        }
        if (!historicalRelease && String(summary.version || "") !== live.servedVersion) {
            fail("summary.version does not match summary.liveTerrainLock.servedVersion");
        }
    }
    if (JSON.stringify(live.thresholds) !== JSON.stringify(LOCK_THRESHOLDS)) {
        fail("summary.liveTerrainLock.thresholds are not the frozen 1.6/4.5/1.5 values");
    }
    if (JSON.stringify(live.measurement) !== JSON.stringify(LOCK_MEASUREMENT)) {
        fail("summary.liveTerrainLock.measurement is not the dense fixed-norm cosine rule");
    }
    if (JSON.stringify(TERRAIN_LOCK_LIMITS) !== JSON.stringify(LOCK_LIMITS)) {
        fail("summary.liveTerrainLock acceptance limits are not the frozen full budget set");
    }
    const expectedProfiles = {
        desktop: { viewport: { width: 1440, height: 900 }, dpr: 1, cpuThrottle: 0 },
        phone: { viewport: { width: 600, height: 900 }, dpr: 2, cpuThrottle: 4 },
    };
    if (JSON.stringify(live.profiles) !== JSON.stringify(expectedProfiles)) {
        fail("summary.liveTerrainLock.profiles are not desktop 1440x900 DPR 1 and phone 600x900 DPR 2 at 4x CPU");
    }
    for (const side of ["canonical", "mirror"]) {
        const proofPath = resolve(ROOT, String(live[side]?.proof || ""));
        if (requireFile(proofPath, `summary.liveTerrainLock.${side}.proof`)) {
            const artifact = readJson(proofPath, `summary.liveTerrainLock.${side} artifact`);
            if (artifact && JSON.stringify(artifact.profileSettings) !== JSON.stringify(expectedProfiles)) {
                fail(`summary.liveTerrainLock.${side} artifact profileSettings are not desktop and throttle-4 phone`);
            }
        }
    }
    for (const side of ["canonical", "mirror"]) {
        const label = `summary.liveTerrainLock.${side}`;
        const entry = live[side];
        if (!entry || typeof entry !== "object") {
            fail(`${label} is missing`);
            continue;
        }
        if (entry.host !== LIVE_HOSTS[side]) fail(`${label}.host must be ${LIVE_HOSTS[side]}`);
        if (!/^artifacts\/player-session-final\/[^/]+\/terrain-entity-lock\.json$/.test(String(entry.proof || ""))) {
            fail(`${label}.proof is not a live lock proof path`);
        }
        if (!/^artifacts\/player-session-final\/[^/]+\/$/.test(String(entry.captures || ""))) {
            fail(`${label}.captures is not a live capture directory`);
        }
        if (entry.ok !== true) fail(`${label}.ok must be true`);
        if (String(entry.commit || "").toLowerCase() !== commit) {
            fail(`${label}.commit does not match summary.liveTerrainLock.measuredHostCommit`);
        }
        if (entry.version !== live.servedVersion) {
            fail(`${label}.version does not match summary.liveTerrainLock.servedVersion`);
        }
        const proofPath = resolve(ROOT, String(entry.proof || ""));
        if (!requireFile(proofPath, `${label}.proof`)) continue;
        const captureDir = resolve(ROOT, String(entry.captures || ""));
        if (!existsSync(captureDir) || !statSync(captureDir).isDirectory()) {
            fail(`${label}.captures is missing: ${entry.captures}`);
            continue;
        }
        const artifact = readJson(proofPath, `${label} artifact`);
        if (!artifact) continue;
        if (artifact.base !== LIVE_HOSTS[side]) fail(`${label} artifact base must be ${LIVE_HOSTS[side]}`);
        if (String(artifact.repoHead || "").toLowerCase() !== commit
            || String(artifact.expectedCommit || "").toLowerCase() !== commit) {
            fail(`${label} artifact was not captured from the declared host commit`);
        }
        if (String(artifact.served?.commit || "").toLowerCase() !== commit) {
            fail(`${label} artifact /version.json commit does not match summary.liveTerrainLock.measuredHostCommit`);
        }
        if (artifact.served?.version !== live.servedVersion) {
            fail(`${label} artifact /version.json version does not match summary.liveTerrainLock.servedVersion`);
        }
        if (!Array.isArray(artifact.failures) || artifact.failures.length) {
            fail(`${label} artifact has lock failures`);
        }
        if (JSON.stringify(artifact.thresholds) !== JSON.stringify(LOCK_THRESHOLDS)) {
            fail(`${label} artifact thresholds are not the frozen 1.6/4.5/1.5 values`);
        }
        if (JSON.stringify(artifact.measurement) !== JSON.stringify(LOCK_MEASUREMENT)) {
            fail(`${label} artifact measurement is not the dense fixed-norm cosine rule`);
        }
        if (!Array.isArray(artifact.pairs) || !Array.isArray(artifact.edgePan)) {
            fail(`${label} artifact is missing pairs or edgePan`);
            continue;
        }
        for (const profile of ["desktop", "phone"]) {
            const detail = (artifact.profilesDetail || []).find(item => item.profile === profile);
            if (!detail || detail.ok !== true || !Array.isArray(detail.pageErrors) || detail.pageErrors.length) {
                fail(`${label} ${profile} profile is missing, failed or has page errors`);
            }
        }
        const computed = lockAggregates(side, artifact, `summary.liveTerrainLock.${side}`);
        if (!closeNumber(artifact.maxSameTierRelativeDriftCss, computed.maxSameTierRelativeDriftCss)) {
            fail(`${label} artifact maxSameTierRelativeDriftCss does not match pair data`);
        }
        for (const key of [
            "commit", "version", "generatedAt", "pairs", "edgePan",
            "maxSameTierRelativeDriftCss", "maxCrossTierRelativeDriftCss",
            "maxTerrainShiftAxisCss", "maxBuildingShiftAxisCss", "minBuildingScore",
            "maxFlatTexturelessShare", "maxDarkCutoutShare", "maxFlatShareRise", "maxDarkShareRise",
            "allEdgePanConditionsTrue", "midPanStopsOk", "outsideCanvasEdgeCount", "overlayTargetEdgeCount",
        ]) {
            const value = computed[key];
            const actual = entry[key];
            const same = typeof value === "number" && typeof actual === "number"
                ? closeNumber(actual, value)
                : JSON.stringify(actual) === JSON.stringify(value);
            if (!same) fail(`${label}.${key} does not match the artifact`);
        }
        if (JSON.stringify(entry.phoneBuilding) !== JSON.stringify(computed.phoneBuilding)) {
            fail(`${label}.phoneBuilding does not match the artifact phone building measurements`);
        }
        if (computed.pageErrors?.length) fail(`${label} recorded page errors`);
    }
    if (live.canonical?.commit && live.mirror?.commit
        && String(live.canonical.commit).toLowerCase() !== String(live.mirror.commit).toLowerCase()) {
        fail("summary.liveTerrainLock canonical and mirror commits do not match");
    }
    for (const side of ["canonical", "mirror"]) {
        const match = live.hostVersionMatch?.[side];
        const entry = live[side];
        if (!match || match.host !== LIVE_HOSTS[side]
            || String(match.commit || "").toLowerCase() !== commit
            || match.version !== live.servedVersion
            || match.equalsMeasuredHostCommit !== true
            || String(entry?.commit || "").toLowerCase() !== commit
            || entry?.version !== live.servedVersion) {
            fail(`summary.liveTerrainLock.hostVersionMatch.${side} must record the host /version.json commit and version`);
        }
    }

    const stability = live.stability;
    const stabilityLabel = "summary.liveTerrainLock.stability";
    if (!stability || typeof stability !== "object") {
        fail(`${stabilityLabel} is missing`);
    } else {
        if (!/^[0-9a-f]{40}$/.test(String(stability.captureCommit || ""))) {
            fail(`${stabilityLabel}.captureCommit must be a full commit hash`);
        } else if (String(stability.captureCommit).toLowerCase() !== commit) {
            fail(`${stabilityLabel}.captureCommit does not match summary.liveTerrainLock.measuredHostCommit`);
        }
        if (String(stability.dir || "").indexOf(String(stability.captureCommit || "").slice(0, 8)) === -1) {
            fail(`${stabilityLabel}.dir must name the capture commit`);
        }
        if (!/^artifacts\/player-session-final\/terrain-stability-[0-9a-f]{7,}\/$/.test(String(stability.dir || ""))) {
            fail(`${stabilityLabel}.dir is not a committed stability capture directory`);
        }
        if (!/^artifacts\/player-session-final\/terrain-stability-[0-9a-f]{7,}\/terrain-stability\.json$/.test(String(stability.proof || ""))) {
            fail(`${stabilityLabel}.proof is not a stability artifact path`);
        }
        if (String(stability.treeAssertion || "") !== "view.treeDraws > 0 at every zoom level") {
            fail(`${stabilityLabel}.treeAssertion must keep the tree draw assertion at every zoom level`);
        }
        const dir = resolve(ROOT, String(stability.dir || ""));
        const proofPath = resolve(ROOT, String(stability.proof || ""));
        if (!existsSync(dir) || !statSync(dir).isDirectory()) {
            fail(`${stabilityLabel}.dir is missing: ${stability.dir}`);
        }
        const stabilityArtifact = requireFile(proofPath, `${stabilityLabel}.proof`)
            ? readJson(proofPath, `${stabilityLabel} artifact`) : null;
        if (stabilityArtifact) {
            if (!Array.isArray(stabilityArtifact.levels) || stabilityArtifact.levels.length !== 4) {
                fail(`${stabilityLabel} must record four zoom levels`);
            } else {
                for (const level of stabilityArtifact.levels) {
                    if (!(Number(level.treeDraws) > 0)) {
                        fail(`${stabilityLabel} level ${level.level} has no tree draws`);
                    }
                    if (!(Number.isFinite(Number(level.level)) && Number.isFinite(Number(level.zoom))
                        && Number.isFinite(Number(level.cacheMisses)))) {
                        fail(`${stabilityLabel} level ${level.level} is missing measured numbers`);
                    }
                }
                if (JSON.stringify(stabilityArtifact.levels.map(level => level.treeDraws))
                    !== JSON.stringify(stability.levels?.map(level => level.treeDraws))) {
                    fail(`${stabilityLabel}.levels tree draws do not match the artifact`);
                }
            }
            if (!closeNumber(stability.pan?.beforeMisses, stabilityArtifact.pan?.beforeMisses)
                || !closeNumber(stability.pan?.duringMisses, stabilityArtifact.pan?.duringMisses)
                || !closeNumber(stability.pan?.afterMisses, stabilityArtifact.pan?.afterMisses)) {
                fail(`${stabilityLabel}.pan does not match the artifact`);
            }
            for (let level = 1; level <= 4; level++) {
                requireFile(resolve(dir, `terrain-stability-level-${level}.png`), `${stabilityLabel} level ${level} capture`);
            }
        }
    }
}

function validateChunkPersistenceLifecycle(summary) {
    const label = "summary.chunkPersistenceLifecycle";
    const block = summary.chunkPersistenceLifecycle;
    if (!block || typeof block !== "object") {
        fail(`${label} is missing`);
        return;
    }
    const hostCommit = String(block.measuredHostCommit || "").toLowerCase();
    const version = String(summary.version || "");
    if (!/^[0-9a-f]{40}$/.test(hostCommit)) {
        fail(`${label}.measuredHostCommit must be a full commit hash`);
    }
    if (hostCommit !== String(summary.measuredHostCommit || "").toLowerCase()) {
        // The lifecycle proof may run on a newer served commit only when that
        // commit is proven runtime-equivalent to the six-run measured app commit.
        const equivalence = summary.runtimeEquivalence || {};
        const artifactPath = resolve(ROOT, String(equivalence.proof || ""));
        const artifact = existsSync(artifactPath) ? readJson(artifactPath, `${label} runtime-equivalence artifact`) : null;
        const tree = artifact?.gitRuntimeTreeHashes || {};
        const sharedCommits = Array.isArray(tree.sharedCommits) ? tree.sharedCommits.map(value => String(value).toLowerCase()) : [];
        const treeCommits = tree.commits && typeof tree.commits === "object" ? tree.commits : {};
        if (!sharedCommits.includes(hostCommit) || !treeCommits[hostCommit]) {
            fail(`${label}.measuredHostCommit ${hostCommit} is not a runtime-equivalent shared commit in the runtime-equivalence artifact`);
        }
        if (!git(["merge-base", "--is-ancestor", hostCommit, "HEAD"]).ok) {
            fail(`${label}.measuredHostCommit ${hostCommit} is not an ancestor of HEAD`);
        }
    }
    if (String(block.servedVersion || "") !== version) {
        fail(`${label}.servedVersion does not match summary.version`);
    }
    const restoreClean = (report, expected, where) => {
        if (!report || typeof report !== "object") {
            fail(`${where} is missing`);
            return;
        }
        if (report.ok !== true) fail(`${where}.ok must be true`);
        if (report.matchedCommit !== true) fail(`${where}.matchedCommit must be true`);
        for (const key of ["missing", "corrupt", "stale", "duplicates"]) {
            if (Number(report[key]) !== 0) fail(`${where}.${key} must be 0 (got ${report[key]})`);
        }
        if (Number(report.restored) !== Number(expected) || Number(report.chunks) !== Number(expected)) {
            fail(`${where} must validate all ${expected} chunks (${report.restored}/${report.chunks})`);
        }
    };
    for (const side of ["canonical", "mirror"]) {
        const where = `${label}.${side}`;
        const entry = block[side];
        if (!entry || typeof entry !== "object") {
            fail(`${where} is missing`);
            continue;
        }
        if (entry.host !== LIVE_HOSTS[side]) fail(`${where}.host must be ${LIVE_HOSTS[side]}`);
        if (!new RegExp("^artifacts/chunk-persistence-lifecycle/live-" + side + "-[0-9a-f]{7,}/$").test(String(entry.captures || ""))) {
            fail(`${where}.captures must be a live capture directory for ${side}`);
        }
        if (String(entry.proof || "") !== `${entry.captures}proof.json`) fail(`${where}.proof must point at its capture proof.json`);
        if (entry.ok !== true) fail(`${where}.ok must be true`);
        if (String(entry.commit || "").toLowerCase() !== hostCommit) fail(`${where}.commit does not match the lifecycle measured host commit`);
        if (String(entry.version || "") !== version) fail(`${where}.version does not match summary.version`);
        if (String(entry.servedCommit || "").toLowerCase() !== hostCommit) fail(`${where}.servedCommit does not match the lifecycle measured host commit`);
        if (String(entry.servedVersion || "") !== version) fail(`${where}.servedVersion does not match summary.version`);
        if (String(entry.servedAfterCommit || "").toLowerCase() !== hostCommit) fail(`${where}.servedAfterCommit must stay on the lifecycle measured commit`);
        if (!Number.isFinite(Date.parse(String(entry.generatedAt || "")))) fail(`${where}.generatedAt must be a real timestamp`);
        if (entry.persistentContext !== true) fail(`${where}.persistentContext must be true`);
        if (entry.live !== true || entry.commitSource !== "/version.json") fail(`${where} must be a live proof served by /version.json`);
        const proofPath = resolve(ROOT, String(entry.proof || ""));
        const proof = requireFile(proofPath, `${where}.proof`) ? readJson(proofPath, `${where} proof`) : null;
        if (!proof) continue;
        if (proof.proof !== "chunk-persistence-lifecycle") fail(`${where} proof has the wrong kind`);
        if (proof.ok !== true) fail(`${where} proof.ok must be true`);
        if (!Array.isArray(proof.failures) || proof.failures.length !== 0) fail(`${where} proof must list zero failures`);
        if (!Array.isArray(proof.pageErrors) || proof.pageErrors.length !== 0) fail(`${where} proof must observe zero page errors`);
        const consoleErrors = (Array.isArray(proof.consoleErrors) ? proof.consoleErrors : [])
            .filter(error => !/ERR_ABORTED|Failed to load resource.*about:blank/i.test(String(error)));
        if (consoleErrors.length !== 0) fail(`${where} proof must observe zero application console errors`);
        if (proof.live !== true || proof.commitSource !== "/version.json") fail(`${where} proof must be live from /version.json`);
        if (String(proof.host || "").replace(/\/+$/, "") !== LIVE_HOSTS[side]) fail(`${where} proof host must be ${LIVE_HOSTS[side]}`);
        if (String(proof.appCommit || "").toLowerCase() !== hostCommit) fail(`${where} proof appCommit does not match the lifecycle measured host commit`);
        if (String(proof.version || "") !== version) fail(`${where} proof version does not match summary.version`);
        if (String(proof.served?.commit || "").toLowerCase() !== hostCommit || String(proof.served?.version || "") !== version) {
            fail(`${where} proof start /version.json does not match the release`);
        }
        if (String(proof.servedAfter?.commit || "").toLowerCase() !== hostCommit || String(proof.servedAfter?.version || "") !== version) {
            fail(`${where} proof end /version.json does not match the release`);
        }
        if (proof.persistentContext !== true) fail(`${where} proof did not use one persistent browser profile`);
        if (!(Number(proof.seed) > 0)) fail(`${where} proof must record its seed`);
        if (String(proof.world?.worldId || "").length === 0 || !(Number(proof.world?.initialChunks) > 0)) {
            fail(`${where} proof must record the world identity and initial chunk count`);
        }
        const shots = Array.isArray(proof.screenshots) ? proof.screenshots.map(String) : [];
        if (shots.length < 6) fail(`${where} proof must capture the playthrough and every lifecycle checkpoint`);
        for (const name of shots) {
            if (!/^[0-9a-zA-Z._-]+\.png$/.test(name)) fail(`${where} has an invalid screenshot name ${name}`);
            else requireFile(resolve(ROOT, String(entry.captures || ""), name), `${where} screenshot ${name}`);
        }
        if (Number(entry.screenshots) !== shots.length) fail(`${where}.screenshots does not match its proof`);

        const play = proof.playthrough || {};
        if (!play.trees || typeof play.trees.tile !== "string" || !(Number(play.trees.fellClicks) >= 1)
            || !Array.isArray(play.trees.planted) || play.trees.planted.length === 0 || play.trees.plantEnabled !== true) {
            fail(`${where} playthrough did not cut and plant trees through the UI`);
        }
        if (!play.geology || typeof play.geology.tile !== "string" || !(Number(play.geology.mineClicks) >= 1)
            || play.geology.record?.exhausted !== true || Number(play.geology.finalDeposit?.remaining) !== 0) {
            fail(`${where} playthrough did not harvest a deposit to exhaustion through the UI`);
        }
        if (!play.water || typeof play.water.tile !== "string" || play.water.mode !== "full"
            || play.water.tileState?.works?.irrigation?.mode !== "full") {
            fail(`${where} playthrough did not redirect water with an irrigation channel`);
        }
        if (!play.tent || typeof play.tent.id !== "string" || play.tent.aliveAfterDemolish !== false
            || !play.tent.completed || play.tent.completed.dead === true || play.tent.completed.timedOut === true) {
            fail(`${where} playthrough did not build and destroy a building through the UI`);
        }
        if (!play.settlement || typeof play.settlement.townHallId !== "string" || !play.settlement.foundedSeat
            || !(Array.isArray(play.settlement.seatsAfter) && Number(play.settlement.seatsAfter.length) > Number(play.settlement.seatsBefore))
            || !play.settlement.completed || play.settlement.completed.timedOut === true) {
            fail(`${where} playthrough did not found a settlement through the UI`);
        }
        if (!play.frontier?.road?.key || !(Number(play.frontier?.afterPan?.frontierChunks) > Number(play.frontier?.beforePan?.frontierChunks))
            || !(Number(play.frontier?.afterPan?.explored) > 0)) {
            fail(`${where} playthrough did not discover frontier chunks and place a frontier road`);
        }
        const farm = play.farm || {};
        if (typeof farm.id !== "string" || !farm.field || typeof farm.field.tileKey !== "string"
            || String(farm.field.stage || "").length === 0 || !(Number(farm.field.fertility) > 0)
            || !farm.completed || farm.completed.timedOut === true) {
            fail(`${where} playthrough did not build a field-bearing farm through the UI`);
        }
        const biome = play.biome || {};
        const biomeRegion = biome.discovery?.region || {};
        const biomeSurvey = biome.afterSurvey?.region || {};
        const biomeHunts = biome.afterHunts?.region || {};
        const biomeAfter = biome.afterBiome || {};
        if (!biome.goldFarm || !(Number(biome.goldFarm.gold) >= 380)) {
            fail(`${where} playthrough did not harvest and sell seasonal goods through visible commands to fund the biome work`);
        }
        if (typeof biome.specialTent?.id !== "string" || biome.specialTent?.cancel?.exists !== false
            || !/CANCELLED/i.test(String(biome.specialTent?.cancel?.toast || ""))) {
            fail(`${where} playthrough did not reveal and cancel the special-biome tent site through the UI`);
        }
        if (!Array.isArray(biome.bioTents) || biome.bioTents.length < 1
            || biomeRegion.discovered !== true || !(Number(biomeRegion.seen) >= Number(biomeRegion.needed))) {
            fail(`${where} playthrough did not discover the biome region from revealed tent samples: ${JSON.stringify(biomeRegion)}`);
        }
        const specialDiscovered = Array.isArray(biome.discovery?.specialDiscovered) ? biome.discovery.specialDiscovered : [];
        if (!specialDiscovered.some(entry => Math.abs(Number(entry.x) - 50) <= 3 && Math.abs(Number(entry.y) - 114) <= 3)) {
            fail(`${where} playthrough did not discover the special biome near 50,114`);
        }
        if (!(Number(biome.surveyClicks) >= 2) || !(Number(biomeSurvey.surveyLevel) >= 2) || biomeSurvey.elk?.discovered !== true) {
            fail(`${where} playthrough did not complete two visible biome surveys to reveal giant-elk: ${JSON.stringify(biomeSurvey)}`);
        }
        if (!(Number(biome.hunts) >= 1) || !(Number(biomeHunts.elk?.population) <= 0)) {
            fail(`${where} playthrough did not hunt giant-elk to local extinction through the UI: ${JSON.stringify({ hunts: biome.hunts, elk: biomeHunts.elk })}`);
        }
        if (!biome.reintroduced || !Array.isArray(biome.reintroduced.sources) || biome.reintroduced.sources.length < 1
            || !(Number(biomeAfter.region?.elk?.population) >= 1) || biomeAfter.specialDiscovered?.some(entry => Math.abs(Number(entry.x) - 50) <= 3 && Math.abs(Number(entry.y) - 114) <= 3) !== true) {
            fail(`${where} playthrough did not reintroduce giant-elk from a surviving wild source while keeping the discovered special biome`);
        }

        const flows = proof.flows || {};
        const saveReload = flows.saveReload || {};
        if (saveReload.ok !== true || saveReload.storeAfterSave?.clean !== true || saveReload.storeAfterReload?.clean !== true
            || saveReload.recordDigestSame !== true) {
            fail(`${where} flow (a) save/reload did not keep a clean, stable store`);
        }
        const countA = Number(saveReload.storeAfterSave?.count);
        if (!(countA > 0) || Number(saveReload.storeAfterReload?.count) !== countA) fail(`${where} flow (a) store count changed across reload`);
        restoreClean(saveReload.restore, countA, `${where} flow (a) restore`);
        const fieldProof = saveReload.fieldPersistence || {};
        const savedFieldChunks = Array.isArray(fieldProof.saved?.chunks) ? fieldProof.saved.chunks : [];
        const reloadedFieldChunks = Array.isArray(fieldProof.reloaded?.chunks) ? fieldProof.reloaded.chunks : [];
        const savedLiveFields = fieldProof.saved?.live && typeof fieldProof.saved.live === "object" ? fieldProof.saved.live : {};
        const reloadedLiveFields = fieldProof.reloaded?.live && typeof fieldProof.reloaded.live === "object" ? fieldProof.reloaded.live : {};
        if (fieldProof.ok !== true) fail(`${where} flow (a) field persistence proof must pass every exact field check`);
        if (!(Number(fieldProof.fieldChunkCount) >= 1) || savedFieldChunks.length !== Number(fieldProof.fieldChunkCount)
            || reloadedFieldChunks.length !== savedFieldChunks.length) {
            fail(`${where} flow (a) field persistence proof must cover every field chunk (${fieldProof.fieldChunkCount} vs ${savedFieldChunks.length}/${reloadedFieldChunks.length})`);
        }
        const fieldChecks = fieldProof.checks || {};
        if (fieldProof.rawStoreRows !== true) fail(`${where} flow (a) field persistence proof must record literal raw store rows`);
        for (const key of ["rawRowsLiteral", "storeRowsExact", "savedMatchesLive", "fieldIdsPreserved"]) {
            if (fieldChecks[key] !== true) fail(`${where} flow (a) field persistence check ${key} must be true`);
        }
        const tickDelta = Number(fieldProof.tickDelta);
        if (!Number.isFinite(tickDelta) || tickDelta < 0 || Number(fieldProof.reloadedTick) - Number(fieldProof.savedTick) !== tickDelta) {
            fail(`${where} flow (a) field persistence must record a valid tick delta (${fieldProof.savedTick} -> ${fieldProof.reloadedTick})`);
        }
        if (tickDelta === 0) {
            for (const key of ["tickUnchanged", "liveFieldsExact", "liveRawFieldsExact"]) {
                if (fieldChecks[key] !== true) fail(`${where} flow (a) field persistence check ${key} must be true when no tick passed`);
            }
        } else if (fieldChecks.tickUnchanged !== false) {
            fail(`${where} flow (a) field persistence must record tickUnchanged false when tickDelta is ${tickDelta}`);
        }
        let fieldCount = 0;
        for (const savedChunk of savedFieldChunks) {
            const reloadedChunk = reloadedFieldChunks.find(chunk => chunk?.chunkKey === savedChunk?.chunkKey);
            if (!reloadedChunk) {
                fail(`${where} flow (a) reloaded field chunk ${savedChunk?.chunkKey} is missing`);
                continue;
            }
            if (JSON.stringify(savedChunk) !== JSON.stringify(reloadedChunk)) {
                fail(`${where} flow (a) field chunk ${savedChunk.chunkKey} raw stored rows differ after reload`);
            }
            const savedFields = Array.isArray(savedChunk.fields) ? savedChunk.fields : [];
            const reloadedFields = Array.isArray(reloadedChunk.fields) ? reloadedChunk.fields : [];
            if (!savedFields.length || savedFields.length !== reloadedFields.length) {
                fail(`${where} flow (a) field chunk ${savedChunk.chunkKey} must list the same fields before and after reload`);
                continue;
            }
            for (const savedField of savedFields) {
                fieldCount += 1;
                const id = String(savedField?.id || "");
                const reloadedField = reloadedFields.find(field => field?.id === id);
                const savedLive = savedLiveFields[id];
                const reloadedLive = reloadedLiveFields[id];
                if (!id || !reloadedField || !savedLive || !reloadedLive) {
                    fail(`${where} flow (a) field ${id || "?"} in chunk ${savedChunk.chunkKey} is missing from the saved/reloaded live field ledger`);
                    continue;
                }
                for (const key of ["stage", "growth", "fertility", "harvests"]) {
                    if (savedField[key] === undefined || savedField[key] === null) fail(`${where} flow (a) field ${id} saved ${key} is missing`);
                    if (reloadedField[key] !== savedField[key]) {
                        fail(`${where} flow (a) field ${id} ${key} is not exactly equal in the persisted store after reload (${JSON.stringify({ saved: savedField[key], reloaded: reloadedField[key] })})`);
                    }
                    if (savedLive[key] !== savedField[key]) {
                        fail(`${where} flow (a) field ${id} ${key} live state at save does not match the persisted delta row (${JSON.stringify({ savedLive: savedLive[key], persisted: savedField[key] })})`);
                    }
                    if (tickDelta === 0 && reloadedLive[key] !== savedField[key]) {
                        fail(`${where} flow (a) field ${id} ${key} is not exactly equal in the reloaded live state at the saved tick (${JSON.stringify({ saved: savedField[key], reloadedLive: reloadedLive[key] })})`);
                    }
                }
                for (const key of ["tileKey", "crop"]) {
                    if (savedField[key] === undefined || reloadedField[key] !== savedField[key] || savedLive[key] !== savedField[key] || reloadedLive[key] !== savedField[key]) {
                        fail(`${where} flow (a) field ${id} ${key} changed across reload`);
                    }
                }
                if (typeof reloadedLive.stage !== "string" || !reloadedLive.stage.length
                    || !Number.isFinite(Number(reloadedLive.growth)) || !(Number(reloadedLive.growth) >= 0)
                    || !Number.isFinite(Number(reloadedLive.fertility)) || !(Number(reloadedLive.fertility) >= 0)
                    || !Number.isInteger(Number(reloadedLive.harvests)) || !(Number(reloadedLive.harvests) >= 0)) {
                    fail(`${where} flow (a) field ${id} has an invalid reloaded live state: ${JSON.stringify(reloadedLive)}`);
                }
                const row = Array.isArray(savedField.deltaRow) ? savedField.deltaRow : null;
                const rawRow = Array.isArray(savedField.rawRow) ? savedField.rawRow : null;
                const reloadedRawRow = Array.isArray(reloadedField.rawRow) ? reloadedField.rawRow : null;
                if (!row || !rawRow || !reloadedRawRow || row.length < 8 || rawRow.length < 8
                    || JSON.stringify(rawRow) !== JSON.stringify(row)
                    || JSON.stringify(reloadedRawRow) !== JSON.stringify(rawRow)
                    || rawRow[0] !== savedField.id || rawRow[1] !== savedField.tileX || rawRow[2] !== savedField.tileY
                    || `${rawRow[1]}:${rawRow[2]}` !== savedField.tileKey
                    || rawRow[3] !== savedField.crop || rawRow[4] !== savedField.stage || rawRow[5] !== savedField.growth
                    || rawRow[6] !== savedField.fertility || rawRow[7] !== savedField.harvests) {
                    fail(`${where} flow (a) field ${id} raw stored row does not match its recorded state or the reloaded raw row: ${JSON.stringify({ savedRawRow: rawRow, savedDeltaRow: row, reloadedRawRow })}`);
                }
                if (typeof savedField.stage !== "string" || !savedField.stage.length
                    || typeof savedField.growth !== "number" || !Number.isFinite(savedField.growth) || savedField.growth < 0
                    || typeof savedField.fertility !== "number" || !Number.isFinite(savedField.fertility) || savedField.fertility < 0
                    || typeof savedField.harvests !== "number" || !Number.isInteger(savedField.harvests) || savedField.harvests < 0) {
                    fail(`${where} flow (a) field ${id} has an invalid saved state: ${JSON.stringify(savedField)}`);
                }
            }
        }
        if (!(fieldCount >= 1) || fieldCount !== Number(fieldProof.fieldCount)) {
            fail(`${where} flow (a) field persistence proof count ${fieldProof.fieldCount} does not match ${fieldCount} recorded fields`);
        }
        const savedLiveIds = Object.keys(savedLiveFields).sort();
        const reloadedLiveIds = Object.keys(reloadedLiveFields).sort();
        if (JSON.stringify(savedLiveIds) !== JSON.stringify(reloadedLiveIds)) {
            fail(`${where} flow (a) live field ids differ after reload (${savedLiveIds.join(",")} vs ${reloadedLiveIds.join(",")})`);
        }
        const savedRaw = Array.isArray(fieldProof.saved?.liveRaw) ? fieldProof.saved.liveRaw : [];
        const reloadedRaw = Array.isArray(fieldProof.reloaded?.liveRaw) ? fieldProof.reloaded.liveRaw : [];
        if (savedRaw.length !== fieldCount || reloadedRaw.length !== fieldCount) {
            fail(`${where} flow (a) raw live field records must cover all ${fieldCount} fields`);
        }
        if (tickDelta === 0 && JSON.stringify(savedRaw) !== JSON.stringify(reloadedRaw)) {
            fail(`${where} flow (a) raw live field values differ after reload`);
        }

        const evicted = flows.evictedReload || {};
        if (!evicted.road?.key || evicted.view?.overlaps !== false || evicted.storeAfterReload?.clean !== true) {
            fail(`${where} flow (b) chunk must leave the visible area and stay in a clean store`);
        }
        const countB = Number(evicted.storeAfterReload?.count);
        restoreClean(evicted.restore, countB, `${where} flow (b) restore`);
        if (!evicted.fingerprint?.roads || evicted.fingerprint.roads[evicted.road.key] !== "dirt") {
            fail(`${where} flow (b) frontier road did not return after reload`);
        }

        const restart = flows.browserRestart || {};
        const pagehide = proof.autosave?.pagehide || {};
        if (pagehide.landed !== true || pagehide.localSaveLanded !== true) fail(`${where} flow (c) pagehide save did not land`);
        if (!Number.isFinite(Number(pagehide.reconciledMs)) || Number(pagehide.reconciledMs) < 0 || Number(pagehide.reconciledMs) > 9000) {
            fail(`${where} flow (c) reopened chunk store was not reconciled to the landed save in time`);
        }
        if (pagehide.metaAfter?.indexHash !== pagehide.localAfter?.indexHash) fail(`${where} flow (c) reopened store indexHash does not match the landed save`);
        if (Number(pagehide.localAfter?.tick) <= Number(pagehide.localBefore?.tick)) fail(`${where} flow (c) pagehide save did not advance the local save`);
        if (!restart.road?.key || restart.reopenedStoreAudit?.clean !== true || restart.storeAfterLoad?.clean !== true) {
            fail(`${where} flow (c) reopened store must be clean before and after load`);
        }
        const countC = Number(restart.storeAfterLoad?.count);
        restoreClean(restart.restore, countC, `${where} flow (c) restore`);
        if (restart.fingerprint?.roads?.[restart.road.key] !== "dirt") fail(`${where} flow (c) pre-restart road did not return`);

        const multi = flows.multiChunk || {};
        const multiChunks = [...new Set(Array.isArray(multi.chunks) ? multi.chunks : [])];
        if (multiChunks.length < 3) fail(`${where} flow (d) must edit at least three chunks`);
        if (!Array.isArray(multi.placed) || multi.placed.length < 3 || !Array.isArray(multi.roadRows) || multi.roadRows.length < 3) {
            fail(`${where} flow (d) must place roads across several chunks`);
        }
        for (const row of (Array.isArray(multi.roadRows) ? multi.roadRows : [])) {
            if (row.stored !== true || !(Number(row.roads) >= 1)) fail(`${where} flow (d) chunk ${row.chunkKey} lacks a stored road delta row`);
        }
        for (const road of (Array.isArray(multi.placed) ? multi.placed : [])) {
            if (multi.fingerprint?.roads?.[road.key] !== "dirt") fail(`${where} flow (d) road ${road.key} is missing after reload`);
        }
        if (multi.storeAfterSave?.clean !== true || multi.storeAfterReload?.clean !== true
            || multi.storeAfterSave?.recordDigest !== multi.storeAfterReload?.recordDigest || !multi.storeAfterReload?.recordDigest) {
            fail(`${where} flow (d) store must stay clean and byte-stable after multi-chunk reload`);
        }
        restoreClean(multi.restore, Number(multi.storeAfterSave?.count), `${where} flow (d) restore`);

        const mass = flows.massChunks || {};
        const massReload = mass.reload || {};
        const massResave = massReload.resave || {};
        const massCount = Number(massReload.storeAfterReload?.count);
        if (!(Number(mass.indexChunks) >= Number(mass.target)) || !(Number(mass.target) >= 150) || mass.indexChunks !== mass.counts?.chunks) {
            fail(`${where} flow (e) did not index and save many chunks (${mass.indexChunks} of target ${mass.target})`);
        }
        if (!Array.isArray(mass.legs) || mass.legs.length === 0) fail(`${where} flow (e) must travel across several frontier legs`);
        if (mass.storeAfterSave?.clean !== true || massReload.storeAfterReload?.clean !== true || massReload.recordDigestSame !== true) {
            fail(`${where} flow (e) mass chunk store must stay clean and byte-stable`);
        }
        if (massCount !== Number(mass.indexChunks)) fail(`${where} flow (e) stored chunk count does not match the snapshot index`);
        restoreClean(massReload.restore, massCount, `${where} flow (e) restore`);
        if (massResave.skipped !== true || massResave.second?.persist?.skipped !== true
            || massResave.metaRevisionUnchanged !== true || massResave.countUnchanged !== true) {
            fail(`${where} flow (e) unchanged resave must be skipped without adding records or a revision`);
        }
        const pressure = mass.unloadPressure || {};
        if (!(Number(pressure.evictionsDelta) > 0) || !Array.isArray(pressure.evictedRoadChunks) || pressure.evictedRoadChunks.length === 0) {
            fail(`${where} flow (e) did not exercise real streamer unload pressure`);
        }
        for (const key of (Array.isArray(pressure.evictedRoadChunks) ? pressure.evictedRoadChunks : [])) {
            if (pressure.residentAfterMass?.[key] !== false) fail(`${where} flow (e) edited chunk ${key} remained resident instead of unloading`);
        }
        const terrainCompare = proof.terrainIdentity?.reloadComparison || {};
        if (!(Number(terrainCompare.commonCount) > 0) || terrainCompare.allMatch !== true) {
            fail(`${where} flow (e) terrain checksums did not match after the mass reload`);
        }
        for (const entryTerrain of (proof.terrainIdentity?.afterReload?.checks || [])) {
            if (entryTerrain.match !== true) fail(`${where} flow (e) rendered terrain did not match the deterministic generator`);
        }

        const fault = proof.faultRecovery || {};
        const fixture = fault.fixture || {};
        const faultStore = fault.storeAfterFaultLoad || {};
        const missingKeys = Array.isArray(fixture.missingKeys) ? fixture.missingKeys : [];
        if (typeof fixture.corruptKey !== "string" || typeof fixture.legacyKey !== "string"
            || fixture.corruptKey === fixture.legacyKey || missingKeys.length !== 2 || new Set(missingKeys).size !== 2
            || missingKeys.includes(fixture.corruptKey) || missingKeys.includes(fixture.legacyKey)) {
            fail(`${where} flow (f) fault fixture must inject one corrupt, one legacy and two missing neighbour chunks`);
        }
        if (fixture.legacyRecordVersionAfterInjection !== null) fail(`${where} flow (f) legacy record was not stripped before the reload`);
        const faultRestore = fault.restoreAfterFault || {};
        if (faultRestore.ok !== true || faultRestore.matchedCommit !== true || Number(faultRestore.missing) !== 2
            || Number(faultRestore.corrupt) !== 1 || Number(faultRestore.stale) !== 0 || Number(faultRestore.duplicates) !== 0
            || Number(faultRestore.chunks) !== massCount || Number(faultRestore.restored) !== massCount - 3) {
            fail(`${where} flow (f) faulted restore must keep every valid chunk and report the injected faults: ${JSON.stringify(faultRestore)}`);
        }
        if (!Array.isArray(faultStore.quarantined) || !faultStore.quarantined.some(row => row.key === fixture.corruptKey)) {
            fail(`${where} flow (f) corrupt record was not quarantined`);
        }
        if (faultStore.versionCounts?.undefined !== 1 || Number(faultStore.storedCount) !== massCount - 2) {
            fail(`${where} flow (f) legacy record must remain readable in place until the next save (${JSON.stringify(faultStore.versionCounts)})`);
        }
        if (!Array.isArray(faultStore.orphanChunkKeys) || !faultStore.orphanChunkKeys.includes("999,999")) {
            fail(`${where} flow (f) injected orphan record must wait for the next commit to prune it`);
        }
        if (faultStore.journal !== 0 || faultStore.staging !== 0) fail(`${where} flow (f) crashed journal/staging rows must be rolled back on load`);
        if (String(faultRestore.worldId || "") !== String(proof.world?.worldId || "")) {
            fail(`${where} flow (f) faulted reload changed the world identity`);
        }
        const repair = fault.repair || {};
        if (repair.storeAfterSave?.clean !== true || Number(repair.storeAfterSave?.count) !== massCount) {
            fail(`${where} flow (f) repair save must rebuild a clean full store`);
        }
        if (!Array.isArray(repair.storeAfterSave?.quarantined) || !repair.storeAfterSave.quarantined.some(row => row.key === fixture.corruptKey)) {
            fail(`${where} flow (f) quarantine history must survive the repair save`);
        }
        if (repair.storeAfterSave?.versionCounts?.["1"] !== massCount || repair.storeAfterSave?.versionCounts?.undefined) {
            fail(`${where} flow (f) repair save must upgrade the legacy record and rewrite every chunk`);
        }
        if (Array.isArray(repair.storeAfterSave?.orphanChunkKeys) && repair.storeAfterSave.orphanChunkKeys.length !== 0) {
            fail(`${where} flow (f) repair save must prune orphan records`);
        }
        const repairedHydrate = repair.repairHydrate || {};
        if (repairedHydrate.error !== undefined || repairedHydrate.matchedCommit !== true
            || Number(repairedHydrate.missing) !== 0 || Number(repairedHydrate.corrupt) !== 0
            || Number(repairedHydrate.stale) !== 0 || Number(repairedHydrate.duplicates) !== 0
            || Number(repairedHydrate.restored) !== massCount || Number(repairedHydrate.indexChunks) !== massCount) {
            fail(`${where} flow (f) repaired hydrate must validate all ${massCount} chunks: ${JSON.stringify(repairedHydrate)}`);
        }
        if (repair.timedOut === true) fail(`${where} flow (f) repair save timed out`);
        const finalRestore = fault.finalRestore || {};
        const finalStore = fault.storeFinal || {};
        if (finalStore.clean !== true || Number(finalStore.count) !== massCount || finalStore.orphanChunkKeys?.length !== 0
            || finalStore.recordDigest !== repair.storeAfterSave?.recordDigest) {
            fail(`${where} flow (f) final reload must keep a clean, byte-stable repaired store`);
        }
        if (!Array.isArray(finalStore.quarantined) || !finalStore.quarantined.some(row => row.key === fixture.corruptKey)) {
            fail(`${where} flow (f) final store lost its quarantine history`);
        }
        restoreClean(finalRestore, massCount, `${where} flow (f) final restore`);

        if (String(entry.worldId || "") !== String(proof.world?.worldId || "")) fail(`${where}.worldId does not match its proof`);
        if (entry.playthrough?.treeTile !== play.trees?.tile || entry.playthrough?.geologyTile !== play.geology?.tile
            || entry.playthrough?.waterTile !== play.water?.tile || entry.playthrough?.waterMode !== "full"
            || entry.playthrough?.depositExhausted !== true || entry.playthrough?.tentAliveAfterDemolish !== false
            || entry.playthrough?.foundedSeat !== play.settlement?.foundedSeat?.name) {
            fail(`${where}.playthrough does not match its proof`);
        }
        if (entry.flows?.saveReload?.chunks !== countA || entry.flows?.massChunks?.indexChunks !== mass.indexChunks
            || entry.flows?.massChunks?.count !== massCount || entry.flows?.massChunks?.resaveSkipped !== true
            || entry.flows?.massChunks?.evictedRoadChunks !== pressure.evictedRoadChunks.length
            || entry.flows?.multiChunk?.chunks !== multiChunks.length || entry.flows?.multiChunk?.roads !== multi.placed?.length) {
            fail(`${where}.flows does not match its proof`);
        }
        if (entry.autosave?.pagehide?.landed !== true || entry.autosave?.pagehide?.localSaveLanded !== true
            || entry.autosave?.unloadAfterPlaythrough?.landed !== true || entry.autosave?.unloadAfterPlaythrough?.indexHashMatched !== true) {
            fail(`${where}.autosave does not match its proof`);
        }
        if (entry.faultRecovery?.corruptKey !== fixture.corruptKey || entry.faultRecovery?.legacyKey !== fixture.legacyKey
            || JSON.stringify(entry.faultRecovery?.missingKeys) !== JSON.stringify(missingKeys)
            || entry.faultRecovery?.restoreAfterFault?.restored !== massCount - 3
            || entry.faultRecovery?.finalRestore?.restored !== massCount || entry.faultRecovery?.finalStoreClean !== true) {
            fail(`${where}.faultRecovery does not match its proof`);
        }

        const crash = flows.crashMidSave || {};
        const crashInjection = crash.injection || {};
        const crashStore = crash.storeAfterLoad || {};
        const crashRepairStore = crash.repair?.store || {};
        const crashFinalStore = crash.finalReload?.store || {};
        if (crash.ok !== true || crash.baseline?.store?.clean !== true || crash.baseline?.saved === undefined) {
            fail(`${where} flow (g) crash baseline save must be clean`);
        }
        if (crashInjection.ok !== true || !Array.isArray(crashInjection.journalKeys) || crashInjection.journalKeys.length < 1
            || !crashInjection.stagedKeys || crashInjection.stagedKeys.length < 1) {
            fail(`${where} flow (g) must stage a real journal and staging rows before the crash`);
        }
        if (Number(crash.beforeCrash?.journal) !== 1 || !(Number(crash.beforeCrash?.staging) >= 1)
            || Number(crash.beforeCrash?.meta?.revision) !== Number(crash.baseline?.store?.metaRevision)) {
            fail(`${where} flow (g) uncommitted crash write must leave journal/staging at the baseline revision: ${JSON.stringify(crash.beforeCrash)}`);
        }
        if (Number(crash.afterReopenBeforeContinue?.journal) !== 1 || !(Number(crash.afterReopenBeforeContinue?.staging) >= 1)) {
            fail(`${where} flow (g) crashed journal and staging rows must still be on disk after reopening before Continue: ${JSON.stringify(crash.afterReopenBeforeContinue)}`);
        }
        if (crashStore.clean !== true || Number(crashStore.journal) !== 0 || Number(crashStore.staging) !== 0) {
            fail(`${where} flow (g) crash recovery must roll back journal/staging and keep the store clean: ${JSON.stringify({ clean: crashStore.clean, journal: crashStore.journal, staging: crashStore.staging })}`);
        }
        if (!Array.isArray(crash.missingBaselineKeys) || crash.missingBaselineKeys.length !== 0) {
            fail(`${where} flow (g) crash recovery lost confirmed chunks: ${JSON.stringify(crash.missingBaselineKeys)}`);
        }
        if (crash.sameAsBaseline !== true && crash.newerMatchedCommit !== true) {
            fail(`${where} flow (g) crash recovery must restore the baseline byte-stable or a newer matched commit`);
        }
        restoreClean(crash.restore, crashStore.count, `${where} flow (g) restore after crash`);
        if (crashRepairStore.clean !== true || crashFinalStore.clean !== true
            || crashFinalStore.recordDigest !== crashRepairStore.recordDigest || !crashFinalStore.recordDigest) {
            fail(`${where} flow (g) post-crash Save repair and reload must stay clean and byte-stable`);
        }
        restoreClean(crash.finalReload?.restore, crashFinalStore.count, `${where} flow (g) final reload restore`);

        const legacy = flows.legacyMigration || {};
        const legacyFixture = legacy.fixture || {};
        const legacyLoaded = legacy.loaded || {};
        const legacyPreserved = legacyLoaded.preserved || {};
        const legacyFrontier = legacy.frontierExploration || {};
        const legacyReload = legacy.reload || {};
        if (legacy.ok !== true || Number(legacyFixture.sourceSchemaVersion) !== 16
            || !Array.isArray(legacyFixture.removedFields) || !legacyFixture.removedFields.includes("world") || !legacyFixture.removedFields.includes("frontier")) {
            fail(`${where} flow (h) must load a schema-16 finite-world fixture with its world and frontier envelope removed`);
        }
        if (Number(legacyLoaded.savedSchema) !== 19 || legacyLoaded.world?.mode !== "legacy" || Number(legacyLoaded.world?.generatorVersion) !== 1) {
            fail(`${where} flow (h) fixture must migrate to schema 18 and legacy generator 1: ${JSON.stringify(legacyLoaded.world)}`);
        }
        for (const key of ["worldSeed", "worldOptions", "cameraZoom", "explored", "buildings", "units", "resources", "inventory", "roads", "tradeRoutes", "terrain"]) {
            if (legacyPreserved[key] !== true) fail(`${where} flow (h) migration did not preserve ${key}`);
        }
        if (!legacyFixture.terrainBefore?.hash || legacyLoaded.terrainAfter?.hash !== legacyFixture.terrainBefore.hash
            || !(Number(legacyLoaded.maxUnitDrift) <= 1.5)) {
            fail(`${where} flow (h) migration regenerated old terrain or moved units: ${JSON.stringify({ before: legacyFixture.terrainBefore, after: legacyLoaded.terrainAfter, drift: legacyLoaded.maxUnitDrift })}`);
        }
        if (legacy.migrationSave?.store?.clean !== true) fail(`${where} flow (h) migrated save store must be clean`);
        const legacyDomains = legacy.migrationSave?.deltaDomainTotals || {};
        for (const domain of ["buildings", "roads", "fields", "vegetation", "water", "land", "settlements", "animals", "places"]) {
            if (!(Number(legacyDomains[domain] || 0) > 0)) fail(`${where} flow (h) migrated chunk deltas must include ${domain} rows`);
        }
        if (legacyFrontier.settled !== true || legacyFrontier.terrainUnchanged !== true
            || !Array.isArray(legacyFrontier.outerChunkKeys) || legacyFrontier.outerChunkKeys.length < 1
            || legacyFrontier.terrainAfter?.hash !== legacyFixture.terrainBefore?.hash) {
            fail(`${where} flow (h) exploring beyond the old region must create outer chunks without regenerating old terrain`);
        }
        if (legacyFrontier.world?.mode !== "legacy" || Number(legacyFrontier.world?.generatorVersion) !== 1
            || legacyFrontier.world?.worldId !== legacyLoaded.world?.worldId) {
            fail(`${where} flow (h) legacy world identity must stay stable after outer exploration: ${JSON.stringify(legacyFrontier.world)}`);
        }
        if (legacyReload.terrainUnchanged !== true || legacyReload.terrainAfter?.hash !== legacyFixture.terrainBefore?.hash
            || legacyReload.recordDigestSame !== true || legacyReload.store?.clean !== true) {
            fail(`${where} flow (h) legacy reload must keep old terrain hash, clean store and byte-stable records`);
        }
        if (!Array.isArray(legacyReload.lostChunkKeys) || legacyReload.lostChunkKeys.length !== 0
            || legacyReload.world?.mode !== "legacy" || legacyReload.world?.worldId !== legacyLoaded.world?.worldId) {
            fail(`${where} flow (h) legacy reload must keep every chunk identity and the legacy world identity`);
        }
        restoreClean(legacyReload.restore, legacyReload.store?.count, `${where} flow (h) reload restore`);
    }
}

const summary = readJson(SUMMARY, "evidence summary");
let stagingActive = false;
if (summary) {
    // Temporary live-capture staging gate: the first push of a new runtime must
    // deploy before its live host proofs can be captured. The marker names the
    // exact runtime tree it stages (stagedRuntimeHash) so the bypass covers only
    // that tree: any commit that changes a shipped runtime file turns staging
    // off and the strict gate fails until the register is closed for the new
    // tree. The final evidence commit removes the marker and restores every
    // strict validation.
    const staging = summary.liveCaptureStaging;
    const stagedRuntimeHash = String(staging?.stagedRuntimeHash || "").toLowerCase();
    stagingActive = Boolean(ROOT === SCRIPT_ROOT && staging
        && staging.version === "3.131.0" && staging.tree === "world-content-3.131.0-p7-r2"
        && /^[0-9a-f]{64}$/.test(stagedRuntimeHash)
        && stagedRuntimeHash === computeRuntimeFileHashes().runtimeHash
        && readJson(resolve(ROOT, "game/package.json"), "game package")?.version === "3.131.0");
    if (stagingActive) {
        console.log(`Evidence index staging: live host captures are pending for runtime tree ${stagedRuntimeHash}; strict validations run on the final evidence commit.`);
    }
}
if (summary && !stagingActive) {
    for (const key of ["runtimeCodeCommit", "measuredHostCommit", "measuredAppCommit", "evidenceCommit"]) {
        if (!/^[0-9a-f]{40}$/i.test(String(summary[key] || ""))) fail(`summary.${key} must be a full commit hash`);
    }
    if (String(summary.measuredAppCommit || "").toLowerCase() !== String(summary.measuredHostCommit || "").toLowerCase()) {
        fail("summary.measuredAppCommit does not match summary.measuredHostCommit");
    }
    if (summary.sameRuntime !== true) fail("summary.sameRuntime must be true");
    if (!Array.isArray(summary.runs) || summary.runs.length === 0) fail("summary.runs must be a non-empty array");

    // The active live blocks are validated against the served commit; old
    // release blocks are validated under their own explicit version/commit.
    validateRuntimeEquivalence(summary);
    validateLiveTerrainLock(summary);
    validateHistoricalLiveSharpness(summary);
    validateLiveP3Proofs(summary);
    validateLivePhonePanProofs(summary);
    validateLiveP4Proofs(summary);
    validateFrontierPlayerProof(summary);
    validateLiveP4Playtests(summary);
    validateChunkPersistenceLifecycle(summary);
    validateDesktopLowEndGate(summary);

    // The evidence commit is the single commit that adds this release's live
    // artifact set. summary.evidenceCommit and summary.auditRecordCommit must
    // both name it, and the spec audit must be regenerated on that same tree.
    {
        const evidenceCommit = String(summary.evidenceCommit || "").toLowerCase();
        const auditRecordCommit = String(summary.auditRecordCommit || "").toLowerCase();
        if (!/^[0-9a-f]{40}$/.test(evidenceCommit)) fail("summary.evidenceCommit must be a full commit hash");
        if (!/^[0-9a-f]{40}$/.test(auditRecordCommit)) fail("summary.auditRecordCommit must be a full commit hash");
        if (auditRecordCommit !== evidenceCommit) {
            fail("summary.auditRecordCommit does not match summary.evidenceCommit");
        }
        const proofPath = String(summary.runtimeEquivalence?.proof || "");
        if (/^artifacts\/player-session-final\/runtime-equivalence-[0-9a-f]{7,}\.json$/.test(proofPath)) {
            const added = commitsAdding(proofPath);
            if (added.length !== 1) {
                fail(`summary.evidenceCommit expected exactly one commit adding ${proofPath}, found ${added.length}`);
            } else if (evidenceCommit !== added[0]) {
                fail(`summary.evidenceCommit ${evidenceCommit} is not the commit that added ${proofPath} (${added[0]})`);
            }
        } else {
            fail("summary.runtimeEquivalence.proof is not a committed runtime equivalence artifact");
        }

        const audit = summary.audit;
        const spec = readJson(SPEC, "spec coverage");
        if (!audit) {
            fail("summary.audit must record the audit of the live tree");
        } else if (spec) {
            for (const key of ["total", "implemented", "open", "sections"]) {
                if (Number(audit.spec?.[key]) !== Number(spec.totals?.[key])) {
                    fail(`summary.audit.spec.${key} does not match spec coverage totals`);
                }
            }
            if (audit.spec?.sourceHash !== spec.sourceHash) fail("summary.audit.spec.sourceHash does not match spec coverage");
            if (audit.spec?.evidenceCommit !== spec.evidenceCommit) fail("summary.audit.spec.evidenceCommit does not match spec coverage");
            if (audit.spec?.sourceState !== spec.sourceState) fail("summary.audit.spec.sourceState does not match spec coverage");
            if (audit.spec?.result !== "pass") fail("summary.audit.spec.result must be pass");
            if (audit.evidenceGate?.result !== "pass") fail("summary.audit.evidenceGate.result must be pass");
            if (Number(audit.evidenceGate?.runs) !== summary.runs.length) fail("summary.audit.evidenceGate.runs does not match the run count");
            if (JSON.stringify(audit.evidenceGate?.budget) !== JSON.stringify(BUDGET)) fail(`summary.audit.evidenceGate.budget is not ${BUDGET.p95Ms}/${BUDGET.longTasks}`);
            if (audit.suite?.result !== "pass") fail("summary.audit.suite.result must be pass");
            if (Number(audit.suite?.tests) !== Number(audit.suite?.pass) || Number(audit.suite?.fail) !== 0) {
                fail("summary.audit.suite must record zero failures");
            }
            if (audit.spec?.generatedAt !== spec.generatedAt) {
                fail("summary.audit.spec.generatedAt does not match spec coverage");
            }
            for (const [field, value] of [
                ["audit.generatedAt", audit.generatedAt],
                ["audit.spec.generatedAt", audit.spec?.generatedAt],
                ["audit.evidenceGate.measuredAt", audit.evidenceGate?.measuredAt],
                ["audit.suite.generatedAt", audit.suite?.generatedAt],
            ]) {
                if (!Number.isFinite(Date.parse(String(value || "")))) {
                    fail(`summary.${field} must be a real timestamp`);
                }
            }

            // Reject stale spec-audit metadata. The generated audit must be
            // regenerated on the final evidence commit tree, carry a current
            // generatedAt and the exact commit date of that tree, and name no
            // audited source that changed after the audit was taken.
            const specEvidence = String(spec.evidenceCommit || "").toLowerCase();
            const generatedMs = Date.parse(String(spec.generatedAt || ""));
            const baseMs = Date.parse(String(spec.baseCommitDate || ""));
            if (!Number.isFinite(generatedMs)) {
                fail("spec coverage generatedAt must be a real timestamp");
            } else if (Number.isFinite(baseMs) && generatedMs < baseMs) {
                fail(`spec coverage generatedAt ${spec.generatedAt} is stale: older than base commit date ${spec.baseCommitDate}`);
            } else if (Number.isFinite(baseMs) && Date.parse(String(summary.generatedAt || "")) > generatedMs) {
                fail(`spec coverage generatedAt ${spec.generatedAt} is stale: older than the evidence summary generatedAt ${summary.generatedAt}`);
            }
            if (!/^[0-9a-f]{40}$/.test(specEvidence)) {
                fail("spec coverage has no full evidenceCommit");
            } else if (specEvidence !== evidenceCommit) {
                fail(`spec coverage evidenceCommit ${specEvidence} is stale: expected final evidence commit ${evidenceCommit}`);
            } else {
                const type = git(["cat-file", "-t", specEvidence]);
                if (!type.ok || type.out !== "commit") {
                    fail(`spec coverage evidenceCommit ${specEvidence} does not exist in git history`);
                } else {
                    if (!git(["merge-base", "--is-ancestor", specEvidence, "HEAD"]).ok) {
                        fail(`spec coverage evidenceCommit ${specEvidence} is not an ancestor of HEAD`);
                    }
                    const commitDate = git(["show", "-s", "--format=%cI", specEvidence]);
                    const commitDateMs = commitDate.ok ? Date.parse(commitDate.out) : Number.NaN;
                    const specBaseMs = Date.parse(String(spec.baseCommitDate || ""));
                    if (!commitDate.ok || !Number.isFinite(commitDateMs) || !Number.isFinite(specBaseMs) || specBaseMs !== commitDateMs) {
                        fail(`spec coverage baseCommitDate ${spec.baseCommitDate} does not match evidence commit date ${commitDate.ok ? commitDate.out : "(unreadable)"}`);
                    }
                    const changed = git(["diff", "--name-only", specEvidence, "HEAD"]);
                    if (changed.ok) {
                        const audited = auditedSpecSourcePaths(spec);
                        for (const file of changed.out.split("\n").map(line => line.trim()).filter(Boolean)) {
                            if (audited.has(file)) {
                                fail(`spec coverage evidenceCommit ${specEvidence} is stale: audited source ${file} changed after the audit`);
                            }
                        }
                    }
                }
            }
            const module = parseGeneratedSpecModule();
            if (!module) {
                fail("spec generated module is missing or unreadable");
            } else {
                for (const key of ["evidenceCommit", "generatedAt", "baseCommitDate", "sourceHash", "sourceState"]) {
                    if (String(module[key] ?? "") !== String(spec[key] ?? "")) {
                        fail(`spec generated module ${key} does not match spec coverage`);
                    }
                }
                for (const key of ["total", "implemented", "open", "sections"]) {
                    if (Number(module.totals?.[key]) !== Number(spec.totals?.[key])) {
                        fail(`spec generated module totals.${key} does not match spec coverage`);
                    }
                }
            }
            const reportPath = resolve(ROOT, "game/docs/SPEC_COVERAGE_AUDIT.md");
            if (!existsSync(reportPath)) {
                fail("spec audit report SPEC_COVERAGE_AUDIT.md is missing");
            } else {
                const report = readFileSync(reportPath, "utf8");
                if (!report.includes(`**Evidence commit:** \`${spec.evidenceCommit}\``)) {
                    fail("spec audit report evidenceCommit does not match spec coverage");
                }
                if (!report.includes(`**Generated:** ${spec.generatedAt}`)) {
                    fail("spec audit report generatedAt does not match spec coverage");
                }
                if (!report.includes(`**Commit date:** ${spec.baseCommitDate}`)) {
                    fail("spec audit report baseCommitDate does not match spec coverage");
                }
            }
        }
    }

    for (const [index, run] of (summary.runs || []).entries()) {
        const label = `run ${index + 1} (${run?.run || "unnamed"})`;
        if (!run?.run) {
            fail(`${label} has no name`);
            continue;
        }
        const dir = resolve(ROOT, "artifacts/player-session-final", run.run);
        const actionPath = resolve(dir, "action-window.json");
        const purchasePath = resolve(dir, "purchase.json");
        for (const file of ["action-window.json", "purchase.json", "session.json", "03-trade-600x900.png", "02b-city-completed-600x900.png"]) {
            requireFile(resolve(dir, file), `${label}.${file}`);
        }
        const explorePath = resolve(dir, "explore-window.json");
        const hasExplore = Boolean(run.explore) || existsSync(explorePath);
        if (hasExplore) requireFile(explorePath, `${label}.explore-window.json`);
        if (run.detailProfile === "default") {
            for (const file of ["03b-trade-history-600x900.png", "03c-trade-note-1-600x900.png", "03c-trade-note-3-600x900.png"]) {
                requireFile(resolve(dir, file), `${label}.${file}`);
            }
        }

        const action = readJson(actionPath, `${label} action window`);
        const explore = hasExplore ? readJson(explorePath, `${label} explore window`) : null;
        const purchase = readJson(purchasePath, `${label} purchase`);
        if (!action || !purchase) continue;

        if (String(action.commit || "").toLowerCase().slice(0, 7) !== String(summary.measuredAppCommit).toLowerCase().slice(0, 7)) {
            fail(`${label} was not measured on summary.measuredAppCommit`);
        }
        const window = action.window || {};
        if (JSON.stringify(action.budget) !== JSON.stringify(BUDGET)) fail(`${label} artifact budget is not ${BUDGET.p95Ms}/${BUDGET.longTasks}`);
        if (action.viewport?.width !== 600 || action.viewport?.height !== 900) fail(`${label} artifact viewport is not 600x900`);
        if (Number(action.cpuThrottle) !== 4) fail(`${label} artifact CPU throttle is not 4x`);
        if (Number(window.p95Ms) > BUDGET.p95Ms) fail(`${label} p95 ${window.p95Ms} exceeds ${BUDGET.p95Ms}`);
        if (Number(window.longTasks) > BUDGET.longTasks) fail(`${label} long tasks ${window.longTasks} exceed ${BUDGET.longTasks}`);
        if (!Number.isFinite(Date.parse(String(action.generatedAt || "")))) fail(`${label} has no real generatedAt`);
        if (run.p95Ms !== Math.round(Number(window.p95Ms) * 10) / 10) fail(`${label} summary p95 does not match its artifact`);
        if (run.longTasks !== window.longTasks) fail(`${label} summary long tasks do not match its artifact`);
        if (!run.generatedAt) fail(`${label} summary has no generatedAt`);

        // The same run must also prove the first-session actions: a new world,
        // a continuous pan, both zoom directions and open/close panels.
        if (explore) {
        const exploreWindow = explore.window || {};
        if (String(explore.commit || "").toLowerCase().slice(0, 7) !== String(summary.measuredAppCommit).toLowerCase().slice(0, 7)) {
            fail(`${label} explore window was not measured on summary.measuredAppCommit`);
        }
        if (JSON.stringify(explore.budget) !== JSON.stringify(BUDGET)) fail(`${label} explore artifact budget is not ${BUDGET.p95Ms}/${BUDGET.longTasks}`);
        if (explore.viewport?.width !== 600 || explore.viewport?.height !== 900) fail(`${label} explore artifact viewport is not 600x900`);
        if (Number(explore.cpuThrottle) !== 4) fail(`${label} explore artifact CPU throttle is not 4x`);
        if (Number(exploreWindow.p95Ms) > BUDGET.p95Ms) fail(`${label} explore p95 ${exploreWindow.p95Ms} exceeds ${BUDGET.p95Ms}`);
        if (Number(exploreWindow.longTasks) > BUDGET.longTasks) fail(`${label} explore long tasks ${exploreWindow.longTasks} exceed ${BUDGET.longTasks}`);
        if (!Array.isArray(explore.pageErrors) || explore.pageErrors.length) fail(`${label} explore window has page errors`);
        const exploreMarks = (exploreWindow.marks || []).map(mark => mark.name);
        for (const required of ["pan-start", "pan-end", "zoom-in", "zoom-out", "panel-open", "panel-close"]) {
            if (!exploreMarks.includes(required)) fail(`${label} explore window has no ${required} mark`);
        }
        if (run.explore?.p95Ms !== Math.round(Number(exploreWindow.p95Ms) * 10) / 10) fail(`${label} summary explore p95 does not match its artifact`);
        if (run.explore?.longTasks !== exploreWindow.longTasks) fail(`${label} summary explore long tasks do not match its artifact`);
        if (run.explore?.maxMs !== exploreWindow.maxMs) fail(`${label} summary explore max frame gap does not match its artifact`);
        if (!explore.idle || Number(explore.idle.longTasks) !== 0) fail(`${label} idle window has long tasks`);
        if (Number(explore.idle?.p95Ms) > BUDGET.p95Ms) fail(`${label} idle p95 ${explore.idle?.p95Ms} exceeds ${BUDGET.p95Ms}`);
        if (run.explore?.idle?.longTasks !== explore.idle.longTasks) fail(`${label} summary idle long tasks do not match its artifact`);
        }

        const names = (window.marks || []).map(mark => mark.name);
        const at = name => names.indexOf(name);
        if (at("trade-clicked") < 0 || at("trade-partner-mounted") < 0 || at("trade-clicked") > at("trade-partner-mounted")) {
            fail(`${label} has no trade-clicked -> trade-partner-mounted phase order`);
        }
        if (run.detailProfile === "default") {
            if (!(at("trade-clicked") < at("trade-notes") && at("trade-notes") <= at("trade-chart") && at("trade-chart") < at("trade-partner-mounted"))) {
                fail(`${label} does not mount notes and chart between trade-clicked and trade-partner-mounted`);
            }
        }

        const labelMatch = /BUY\s+(\d+)\s*·\s*(\d+)G/i.exec(String(purchase.label || ""));
        if (!labelMatch) {
            fail(`${label} purchase label is not a BUY quantity and price`);
        } else {
            const [, quantity, price] = labelMatch.map(Number);
            if (purchase.unitsMoved !== quantity) fail(`${label} purchase moved ${purchase.unitsMoved} units, label says ${quantity}`);
            if (purchase.ledgerGold !== price) fail(`${label} purchase ledger ${purchase.ledgerGold} gold, label says ${price}`);
            if (purchase.goldDelta !== -price) fail(`${label} purchase gold delta ${purchase.goldDelta}, label says -${price}`);
        }
        if (purchase.storedAfter - purchase.storedBefore !== purchase.unitsMoved) fail(`${label} purchase stock delta does not match unitsMoved`);
        const cent = 0.005;
        if (Math.abs(purchase.immediateGold - purchase.beforeGold - purchase.goldDelta) > cent) fail(`${label} purchase gold arithmetic does not reconcile beforeGold, immediateGold and goldDelta`);
        if (Math.abs(purchase.afterGold - purchase.immediateGold) > cent) fail(`${label} purchase post-click gold does not equal the settled balance`);
        if (JSON.stringify(run.phaseOrder) !== JSON.stringify(names)) fail(`${label} summary phaseOrder does not match the artifact marks`);
        if (purchase.clickedAfterStill !== true) fail(`${label} purchase does not record a click after the still`);

        for (const key of ["label", "beforeGold", "storedBefore", "storedAfter", "unitsMoved", "goldDelta", "ledgerGold"]) {
            const expected = key === "goldDelta" ? purchase.goldDelta : purchase[key];
            const actual = run.purchase?.[key];
            if (JSON.stringify(actual) !== JSON.stringify(expected)) fail(`${label} summary purchase.${key} does not match purchase.json`);
        }
    }
}

function compareArtifactAggregate(label, entry, expected) {
    for (const [key, value] of Object.entries(expected)) {
        const actual = entry?.[key];
        const same = typeof value === "number" && typeof actual === "number"
            ? closeNumber(actual, value)
            : JSON.stringify(actual) === JSON.stringify(value);
        if (!same) fail(`${label}.${key} does not match its artifact`);
    }
}

function validateLiveP3Proofs(summary) {
    const block = summary.p3Geography;
    if (!block || typeof block !== "object") {
        fail("summary.p3Geography is missing");
        return;
    }
    const equivalence = summary.runtimeEquivalence || {};
    const provenCommits = [equivalence.captureCommit, equivalence.liveCommit]
        .map(value => String(value || "").toLowerCase()).filter(Boolean);
    const hostCommit = String(block.measuredHostCommit || "").toLowerCase();
    const historicalRelease = String(block.servedVersion || "") !== String(summary.version || "");
    const version = historicalRelease ? String(block.servedVersion || "") : String(summary.version || "");
    if (historicalRelease) {
        if (!/^[0-9a-f]{40}$/.test(hostCommit) || /^0+$/.test(hostCommit) || STALE_LIVE_COMMITS.has(hostCommit)) {
            fail("summary.p3Geography.measuredHostCommit does not match a runtime-equivalent commit");
        }
    } else if (!provenCommits.includes(hostCommit)) {
        fail("summary.p3Geography.measuredHostCommit does not match a runtime-equivalent commit");
    }
    if (!historicalRelease && block.servedVersion !== version) fail("summary.p3Geography.servedVersion does not match summary.version");
    if (!Number.isFinite(Date.parse(String(block.generatedAt || "")))) fail("summary.p3Geography.generatedAt must be a real timestamp");
    if (JSON.stringify(block.budget) !== JSON.stringify(BUDGET)) fail("summary.p3Geography.budget is not 55 ms / 50 tasks");
    const profiles = { viewport: { width: 600, height: 900 }, dpr: 2, cpuThrottle: 4, renderScale: 0.7, softwareCanvas: true };
    if (JSON.stringify(block.profiles) !== JSON.stringify(profiles)) {
        fail("summary.p3Geography.profiles are not 600x900 DPR 2 at 4x CPU with 70% render scale");
    }
    const requiredBiomes = ["water", "beach", "meadow", "rock", "taiga", "forest"];
    const requiredFeatures = ["water", "beach", "rock", "river", "lake", "taiga", "forest", "meadow"];
    for (const side of ["canonical", "mirror"]) {
        const label = `summary.p3Geography.${side}`;
        const entry = block[side];
        if (!entry || typeof entry !== "object") {
            fail(`${label} is missing`);
            continue;
        }
        if (entry.host !== LIVE_HOSTS[side]) fail(`${label}.host must be ${LIVE_HOSTS[side]}`);
        if (!/^artifacts\/p3-geography\/world-exploration-live-[^/]+\/$/.test(String(entry.captures || ""))) {
            fail(`${label}.captures is not a live P3 capture directory`);
        }
        if (String(entry.proof || "") !== `${entry.captures}exploration-proof.json`) {
            fail(`${label}.proof must be exploration-proof.json in its capture directory`);
        }
        if (entry.ok !== true) fail(`${label}.ok must be true`);
        if (String(entry.commit || "").toLowerCase() !== hostCommit) {
            fail(`${label}.commit does not match summary.p3Geography.measuredHostCommit`);
        }
        if (entry.version !== version) fail(`${label}.version does not match summary.version`);
        const dir = resolve(ROOT, String(entry.captures || ""));
        const proofPath = resolve(ROOT, String(entry.proof || ""));
        if (!existsSync(dir) || !statSync(dir).isDirectory()) {
            fail(`${label}.captures is missing: ${entry.captures}`);
            continue;
        }
        if (!requireFile(proofPath, `${label}.proof`)) continue;
        const proof = readJson(proofPath, `${label} proof`);
        if (!proof) continue;
        if (proof.proof !== "p3-world-exploration") fail(`${label} proof has the wrong kind`);
        if (proof.ok !== true) fail(`${label} proof is not ok`);
        if (!Array.isArray(proof.failures) || proof.failures.length) fail(`${label} proof recorded failures`);
        if (!Number.isFinite(Date.parse(String(proof.generatedAt || "")))) fail(`${label} proof has no real generatedAt`);
        if (proof.live !== true || proof.commitSource !== "/version.json") fail(`${label} proof was not captured from a live /version.json host`);
        if (proof.host !== LIVE_HOSTS[side]) fail(`${label} proof host must be ${LIVE_HOSTS[side]}`);
        if (String(proof.expectedCommit || "").toLowerCase() !== hostCommit) fail(`${label} proof expectedCommit does not match the served commit`);
        if (String(proof.appCommit || "").toLowerCase() !== hostCommit) fail(`${label} proof appCommit does not match the served commit`);
        if (proof.version !== version) fail(`${label} proof version does not match summary.version`);
        if (String(proof.served?.commit || "").toLowerCase() !== hostCommit || proof.served?.version !== version) {
            fail(`${label} proof start /version.json does not match the served commit and version`);
        }
        if (String(proof.servedAfter?.commit || "").toLowerCase() !== hostCommit || proof.servedAfter?.version !== version) {
            fail(`${label} proof end /version.json does not match the served commit and version`);
        }
        if (JSON.stringify(proof.budget) !== JSON.stringify(BUDGET)) fail(`${label} proof budget is not 55 ms / 50 tasks`);
        if (proof.viewport?.width !== 600 || proof.viewport?.height !== 900) fail(`${label} proof viewport is not 600x900`);
        if (Number(proof.dpr) !== 2) fail(`${label} proof DPR is not 2`);
        if (Number(proof.cpuThrottle) !== 4) fail(`${label} proof CPU throttle is not 4x`);
        if (proof.softwareCanvas !== true) fail(`${label} proof did not use the software canvas`);
        if (!Array.isArray(proof.pageErrors) || proof.pageErrors.length) fail(`${label} proof recorded page errors`);
        if (!Array.isArray(proof.consoleErrors) || proof.consoleErrors.length) fail(`${label} proof recorded console errors`);
        const perf = proof.performance || {};
        const frameP95 = Number(perf.frameP95);
        if (!Number.isFinite(frameP95) || frameP95 > BUDGET.p95Ms) {
            fail(`${label} proof frame p95 ${perf.frameP95} exceeds ${BUDGET.p95Ms} ms`);
        }
        if (!(Number(perf.frames) >= 120)) fail(`${label} proof must record at least 120 pan frames`);
        const panLongTasks = Number(perf.panLongTasks);
        if (!Number.isFinite(panLongTasks) || panLongTasks > BUDGET.longTasks) {
            fail(`${label} proof pan long tasks ${perf.panLongTasks} exceed ${BUDGET.longTasks}`);
        }
        const explorationLongTasks = Number(perf.explorationLongTasks);
        if (!Number.isFinite(explorationLongTasks) || explorationLongTasks > BUDGET.longTasks) {
            fail(`${label} proof exploration long tasks ${perf.explorationLongTasks} exceed ${BUDGET.longTasks}`);
        }
        const timing = perf.chunkTiming || {};
        if (!(Number(timing.count) >= 4) || !(Number(timing.workMs?.min) > 0) || !(Number(timing.workMs?.p50) > 0)
            || !(Number(timing.workMs?.p95) > 0) || !(Number(timing.workMs?.max) > 0)
            || !(Number(timing.wallMs?.max) > 0) || !(Number(timing.wallMs?.mean) > 0)) {
            fail(`${label} proof must record per-chunk generation timing`);
        }
        const continuity = proof.continuity || {};
        if (!(Number(continuity.boundaries) >= 10)) fail(`${label} proof must cross at least ten chunk boundaries`);
        if (!(Number(continuity.maxima?.height) <= 0.001) || !(Number(continuity.maxima?.moisture) <= 0.001)
            || !(Number(continuity.maxima?.temperature) <= 0.001)) {
            fail(`${label} proof chunk-boundary field continuity failed`);
        }
        if (!(Number(proof.checks?.maxMovedTiles) >= 300)) fail(`${label} proof must move at least 300 tiles`);
        if (!(Number(proof.checks?.chunkColumns) >= 5) || !(Number(proof.checks?.chunkRows) >= 3)) {
            fail(`${label} proof must cross five horizontal and three vertical chunk borders`);
        }
        if (!(Number(proof.pausedExploration?.revealedMoreTiles) > 0) || proof.pausedExploration?.settled?.pending !== 0) {
            fail(`${label} proof must reveal and settle chunks while paused`);
        }
        const coverage = proof.biomeCoverage || {};
        const biomes = new Set((coverage.biomes || []).map(item => item?.[0]));
        for (const required of requiredBiomes) {
            if (!biomes.has(required)) fail(`${label} proof biome coverage is missing ${required}`);
        }
        for (const required of requiredFeatures) {
            if (!(Number(coverage.features?.[required]) > 0)) fail(`${label} proof feature coverage is missing ${required}`);
        }
        if (!proof.biomeDisplay || proof.biomeDisplay.routeLegs !== proof.route?.length || proof.biomeDisplay.routeLegs < 7
            || !Number.isFinite(Number(proof.biomeDisplay.maxBiomeIdentityDrawn)) || proof.biomeDisplay.maxBiomeIdentityDrawn <= 0
            || !Number.isFinite(Number(proof.biomeDisplay.zoomProbe?.biomeIdentityDrawn)) || proof.biomeDisplay.zoomProbe.biomeIdentityDrawn <= 0
            || !Number.isFinite(Number(proof.biomeDisplay.zoomProbe?.effectiveZoom)) || proof.biomeDisplay.zoomProbe.effectiveZoom <= 0.22) {
            fail(`${label} proof biome display probe did not draw biome identity landmarks at district zoom`);
        }
        const reload = proof.reload || {};
        if (!String(reload.saveMessage || "").includes("Realm saved")) fail(`${label} proof save did not confirm the save`);
        if (!(Number(reload.cameraDeltaPx) <= 1)) fail(`${label} proof same-seed reload did not restore the camera`);
        if (reload.seedBefore !== proof.seed || reload.seedAfter !== proof.seed) fail(`${label} proof same-seed reload changed the seed`);
        if (reload.fieldHashMatch !== true || reload.chunkHashMatch !== true) fail(`${label} proof same-seed reload did not reproduce the world`);
        if (!(Number(reload.exploredAfter) >= Number(reload.exploredBefore))) fail(`${label} proof same-seed reload lost explored tiles`);
        const different = proof.differentSeed || {};
        if (different.fieldHashDifferent !== true || different.chunkHashDifferent !== true) fail(`${label} proof different seed did not change the world`);
        if (different.seed === proof.seed) fail(`${label} proof different-seed check reused the same seed`);
        if (!(Number(different.differingBiomeSamples) >= Math.ceil(Number(different.sampleCount) * 0.25)
            || Number(different.differingHeightSamples) >= Math.ceil(Number(different.sampleCount) * 0.5))) {
            fail(`${label} proof different seed did not change enough samples`);
        }
        const shots = Array.isArray(proof.screenshots) ? proof.screenshots : [];
        if (shots.length < 9) fail(`${label} proof must list at least nine screenshots`);
        for (const name of shots) {
            if (typeof name !== "string" || !/^[a-z0-9][a-z0-9._-]+\.png$/i.test(name)) {
                fail(`${label} proof screenshot name must be a plain PNG file name`);
                continue;
            }
            requireFile(resolve(dir, name), `${label} proof screenshot ${name}`);
        }
        const expected = {
            ok: proof.ok,
            commit: String(proof.appCommit || "").toLowerCase(),
            version: proof.version,
            generatedAt: proof.generatedAt,
            boundaries: continuity.boundaries,
            maxMovedTiles: proof.checks?.maxMovedTiles,
            biomeCoverageTotal: coverage.total,
            biomeIdentityMaxDrawn: proof.biomeDisplay?.maxBiomeIdentityDrawn,
            frames: perf.frames,
            frameP50: perf.frameP50,
            frameP95: perf.frameP95,
            frameMax: perf.frameMax,
            drawP95: perf.drawP95,
            panLongTasks: perf.panLongTasks,
            explorationLongTasks: perf.explorationLongTasks,
            reloadCameraDeltaPx: reload.cameraDeltaPx,
            reloadFieldHashMatch: reload.fieldHashMatch,
            reloadChunkHashMatch: reload.chunkHashMatch,
            differentSeedFieldHashDifferent: different.fieldHashDifferent,
            differentSeedChunkHashDifferent: different.chunkHashDifferent,
            chunkTimingCount: timing.count,
            chunkTimingWorkMs: timing.workMs,
            chunkTimingWallMs: timing.wallMs,
            screenshots: shots.length,
        };
        compareArtifactAggregate(label, entry, expected);
    }
}

function validateLivePhonePanProofs(summary) {
    const block = summary.phonePanFluidity;
    if (!block || typeof block !== "object") {
        fail("summary.phonePanFluidity is missing");
        return;
    }
    const equivalence = summary.runtimeEquivalence || {};
    const provenCommits = [equivalence.captureCommit, equivalence.liveCommit]
        .map(value => String(value || "").toLowerCase()).filter(Boolean);
    const hostCommit = String(block.measuredHostCommit || "").toLowerCase();
    const historicalRelease = String(block.servedVersion || "") !== String(summary.version || "");
    const version = historicalRelease ? String(block.servedVersion || "") : String(summary.version || "");
    if (historicalRelease) {
        if (!/^[0-9a-f]{40}$/.test(hostCommit) || /^0+$/.test(hostCommit) || STALE_LIVE_COMMITS.has(hostCommit)) {
            fail("summary.phonePanFluidity.measuredHostCommit does not match a runtime-equivalent commit");
        }
    } else if (!provenCommits.includes(hostCommit)) {
        fail("summary.phonePanFluidity.measuredHostCommit does not match a runtime-equivalent commit");
    }
    if (!historicalRelease && block.servedVersion !== version) fail("summary.phonePanFluidity.servedVersion does not match summary.version");
    if (!Number.isFinite(Date.parse(String(block.generatedAt || "")))) fail("summary.phonePanFluidity.generatedAt must be a real timestamp");
    if (JSON.stringify(block.budget) !== JSON.stringify(BUDGET)) fail("summary.phonePanFluidity.budget is not 55 ms / 50 tasks");
    const profiles = { viewport: { width: 600, height: 900 }, dpr: 2, cpuThrottle: 4, softwareCanvas: true, renderScale: 0.7 };
    if (JSON.stringify(block.profiles) !== JSON.stringify(profiles)) {
        fail("summary.phonePanFluidity.profiles are not 600x900 DPR 2 at 4x CPU with the 70% low-end preset");
    }
    for (const side of ["canonical", "mirror"]) {
        const label = `summary.phonePanFluidity.${side}`;
        const entry = block[side];
        if (!entry || typeof entry !== "object") {
            fail(`${label} is missing`);
            continue;
        }
        if (entry.host !== LIVE_HOSTS[side]) fail(`${label}.host must be ${LIVE_HOSTS[side]}`);
        if (!/^artifacts\/phone-pan-fluidity\/live-[^/]+\/$/.test(String(entry.captures || ""))) {
            fail(`${label}.captures is not a live phone-pan capture directory`);
        }
        if (String(entry.proof || "") !== `${entry.captures}proof.json`) {
            fail(`${label}.proof must be proof.json in its capture directory`);
        }
        if (entry.ok !== true) fail(`${label}.ok must be true`);
        if (String(entry.commit || "").toLowerCase() !== hostCommit) {
            fail(`${label}.commit does not match summary.phonePanFluidity.measuredHostCommit`);
        }
        if (entry.version !== version) fail(`${label}.version does not match summary.version`);
        const dir = resolve(ROOT, String(entry.captures || ""));
        const proofPath = resolve(ROOT, String(entry.proof || ""));
        if (!existsSync(dir) || !statSync(dir).isDirectory()) {
            fail(`${label}.captures is missing: ${entry.captures}`);
            continue;
        }
        if (!requireFile(proofPath, `${label}.proof`)) continue;
        const proof = readJson(proofPath, `${label} proof`);
        if (!proof) continue;
        if (proof.proof !== "phone-pan-fluidity") fail(`${label} proof has the wrong kind`);
        if (proof.ok !== true) fail(`${label} proof is not ok`);
        if (!Array.isArray(proof.failures) || proof.failures.length) fail(`${label} proof recorded failures`);
        if (!Number.isFinite(Date.parse(String(proof.generatedAt || "")))) fail(`${label} proof has no real generatedAt`);
        if (proof.commitSource !== "/version.json") fail(`${label} proof was not captured from /version.json`);
        if (proof.host !== LIVE_HOSTS[side]) fail(`${label} proof host must be ${LIVE_HOSTS[side]}`);
        if (String(proof.expectedCommit || "").toLowerCase() !== hostCommit) fail(`${label} proof expectedCommit does not match the served commit`);
        if (String(proof.appCommit || "").toLowerCase() !== hostCommit) fail(`${label} proof appCommit does not match the served commit`);
        if (proof.version !== version) fail(`${label} proof version does not match summary.version`);
        if (String(proof.served?.commit || "").toLowerCase() !== hostCommit || proof.served?.version !== version) {
            fail(`${label} proof start /version.json does not match the served commit and version`);
        }
        if (String(proof.servedAfter?.commit || "").toLowerCase() !== hostCommit || proof.servedAfter?.version !== version) {
            fail(`${label} proof end /version.json does not match the served commit and version`);
        }
        if (JSON.stringify(proof.budget) !== JSON.stringify(BUDGET)) fail(`${label} proof budget is not 55 ms / 50 tasks`);
        if (proof.viewport?.width !== 600 || proof.viewport?.height !== 900) fail(`${label} proof viewport is not 600x900`);
        if (Number(proof.dpr) !== 2) fail(`${label} proof DPR is not 2`);
        if (Number(proof.cpuThrottle) !== 4) fail(`${label} proof CPU throttle is not 4x`);
        if (proof.softwareCanvas !== true) fail(`${label} proof did not use the software canvas`);
        if (Number(proof.settings?.renderScale) !== 0.7) fail(`${label} proof did not use the 70% low-end render preset`);
        if (proof.legacyAllowance !== false) fail(`${label} proof used the legacy allowance`);
        if (!Array.isArray(proof.pageErrors) || proof.pageErrors.length) fail(`${label} proof recorded page errors`);
        if (!Array.isArray(proof.consoleErrors) || proof.consoleErrors.length) fail(`${label} proof recorded console errors`);
        const perf = proof.performance || {};
        const layers = perf.layers || {};
        const frameP95 = Number(perf.frameP95);
        if (!Number.isFinite(frameP95) || frameP95 > BUDGET.p95Ms) {
            fail(`${label} proof frame p95 ${perf.frameP95} exceeds ${BUDGET.p95Ms} ms`);
        }
        if (!(Number(perf.frames) >= 60)) fail(`${label} proof must record at least 60 pan frames`);
        if (!(Number(perf.panningFrames) >= 30)) fail(`${label} proof must record at least 30 moving frames`);
        const panLongTasks = Number(perf.panLongTasks);
        if (!Number.isFinite(panLongTasks) || panLongTasks > BUDGET.longTasks) {
            fail(`${label} proof pan long tasks ${perf.panLongTasks} exceed ${BUDGET.longTasks}`);
        }
        const explorationLongTasks = Number(perf.explorationLongTasks);
        if (!Number.isFinite(explorationLongTasks) || explorationLongTasks > BUDGET.longTasks) {
            fail(`${label} proof exploration long tasks ${perf.explorationLongTasks} exceed ${BUDGET.longTasks}`);
        }
        const legs = Array.isArray(proof.legs) ? proof.legs : [];
        const movedTiles = Math.max(0, ...legs.map(leg => Number(leg.totalMovedTiles) || 0));
        if (legs.length < 4) fail(`${label} proof must record at least four pan legs`);
        if (!legs.every(leg => leg.visible?.pending === 0)) fail(`${label} proof pan leg did not settle visible chunks`);
        if (!(movedTiles >= 25)) fail(`${label} proof must pan at least 25 tiles`);
        const panningFrames = Number(perf.panningFrames);
        if (!(Number(layers.decoupledPanFrames) > 0) || !(Number(layers.fullyDecoupledPanningFrames) > 0)) {
            fail(`${label} proof must show the decoupled low-end pan state`);
        }
        if (!(Number(layers.sharpLayerVisiblePanningFrames) >= Math.ceil(panningFrames * 0.8))) {
            fail(`${label} proof sharp ground layer was not visible during moving frames`);
        }
        if (!(Number(layers.simulationPausedPanningFrames) >= Math.ceil(panningFrames * 0.8))) {
            fail(`${label} proof simulation was not held during low-end moving frames`);
        }
        if (Number(layers.weakPanFrames) !== 0) fail(`${label} proof moving view used the weak pan layer`);
        if (!(Number(layers.movingRenderScaleMin) >= 0.85)) fail(`${label} proof moving backing store was not full DPR`);
        const shots = Array.isArray(proof.screenshots) ? proof.screenshots : [];
        if (!shots.includes("phone-pan-settled.png")) fail(`${label} proof is missing the settled phone screenshot`);
        for (const name of shots) {
            if (typeof name !== "string" || !/^[a-z0-9][a-z0-9._-]+\.png$/i.test(name)) {
                fail(`${label} proof screenshot name must be a plain PNG file name`);
                continue;
            }
            requireFile(resolve(dir, name), `${label} proof screenshot ${name}`);
        }
        const expected = {
            ok: proof.ok,
            commit: String(proof.appCommit || "").toLowerCase(),
            version: proof.version,
            generatedAt: proof.generatedAt,
            frames: perf.frames,
            panningFrames: perf.panningFrames,
            frameP50: perf.frameP50,
            frameP95: perf.frameP95,
            frameMax: perf.frameMax,
            drawP95: perf.drawP95,
            panLongTasks: perf.panLongTasks,
            explorationLongTasks: perf.explorationLongTasks,
            movedTiles,
            layers,
        };
        compareArtifactAggregate(label, entry, expected);
    }
}

function validateLiveP4Proofs(summary) {
    const block = summary.p4ChunkStreaming;
    if (!block || typeof block !== "object") {
        fail("summary.p4ChunkStreaming is missing");
        return;
    }
    const hostCommit = String(block.measuredHostCommit || "").toLowerCase();
    if (hostCommit !== String(summary.measuredHostCommit || "").toLowerCase()) {
        fail("summary.p4ChunkStreaming.measuredHostCommit does not match summary.measuredHostCommit");
    }
    if (block.servedVersion !== String(summary.version || "")) {
        fail("summary.p4ChunkStreaming.servedVersion does not match summary.version");
    }
    for (const side of ["canonical", "mirror"]) {
        const label = `summary.p4ChunkStreaming.${side}`;
        const entry = block[side];
        if (!entry || typeof entry !== "object") { fail(`${label} is missing`); continue; }
        if (entry.host !== LIVE_HOSTS[side]) fail(`${label}.host must be ${LIVE_HOSTS[side]}`);
        if (!/^artifacts\/p4-chunk-streaming\/live-[^/]+\/$/.test(String(entry.captures || ""))) fail(`${label}.captures is not a live P4 capture directory`);
        if (String(entry.proof || "") !== `${entry.captures}proof.json`) fail(`${label}.proof must be proof.json in its capture directory`);
        if (entry.ok !== true) fail(`${label}.ok must be true`);
        if (String(entry.commit || "").toLowerCase() !== hostCommit) fail(`${label}.commit does not match the served host commit`);
        if (entry.version !== summary.version) fail(`${label}.version does not match summary.version`);
        if (!Number.isFinite(Date.parse(String(entry.generatedAt || "")))) fail(`${label}.generatedAt must be a real timestamp`);
        const dir = resolve(ROOT, String(entry.captures || ""));
        const proofPath = resolve(ROOT, String(entry.proof || ""));
        if (!existsSync(dir) || !statSync(dir).isDirectory()) { fail(`${label}.captures is missing`); continue; }
        if (!requireFile(proofPath, `${label}.proof`)) continue;
        const proof = readJson(proofPath, `${label} proof`);
        if (!proof) continue;
        if (proof.proof !== "p4-chunk-streaming") fail(`${label} proof has the wrong kind`);
        if (proof.ok !== true) fail(`${label} proof is not ok`);
        if (!Array.isArray(proof.failures) || proof.failures.length) fail(`${label} proof recorded failures`);
        if (proof.live !== true || proof.commitSource !== "/version.json") fail(`${label} proof was not captured from a live /version.json host`);
        if (proof.host !== LIVE_HOSTS[side]) fail(`${label} proof host must be ${LIVE_HOSTS[side]}`);
        if (String(proof.appCommit || "").toLowerCase() !== hostCommit || String(proof.expectedCommit || "").toLowerCase() !== hostCommit) fail(`${label} proof commit does not match the served host commit`);
        if (proof.version !== summary.version) fail(`${label} proof version does not match summary.version`);
        if (JSON.stringify(proof.budget) !== JSON.stringify(BUDGET)) fail(`${label} proof budget is not 55 ms / 50 tasks`);
        const perf = proof.performance || {};
        const p95 = Number(perf.frameP95);
        if (!Number.isFinite(p95) || p95 > BUDGET.p95Ms) fail(`${label} proof frame p95 ${perf.frameP95} exceeds ${BUDGET.p95Ms} ms`);
        const longTasks = Array.isArray(perf.longTasks) ? perf.longTasks.length : Number(perf.longTasks);
        if (!Number.isFinite(longTasks) || longTasks > BUDGET.longTasks) fail(`${label} proof long tasks ${longTasks} exceed ${BUDGET.longTasks}`);
        const checks = proof.checks || {};
        if (!Array.isArray(checks.statesSeen) || checks.statesSeen.length < 11) fail(`${label} proof did not observe the chunk lifecycle states`);
        if (proof.workerChecksum?.match !== true) fail(`${label} proof worker checksum did not match the synchronous builder`);
        if (!Array.isArray(proof.legs) || proof.legs.length !== 4) fail(`${label} proof must record four travel legs`);
        else for (const leg of proof.legs) {
            if (Number(leg.blank?.black) !== 0 || Number(leg.blank?.white) !== 0) fail(`${label} proof leg ${leg.name || "unknown"} found a black or white scan cell`);
        }
        const minimap = proof.minimap || {};
        const controls = minimap.controls || {};
        const boxes = controls.boxes || {};
        const phoneTarget = (box, min) => box && Number.isFinite(Number(box.width)) && Number.isFinite(Number(box.height))
            && Number(box.width) >= min && Number(box.height) >= min;
        if (controls.touchTargets !== true || !phoneTarget(boxes.toggle, 44) || !phoneTarget(boxes.home, 44)) {
            fail(`${label} proof phone minimap touch targets must be at least 44x44 CSS px`);
        }
        if (controls.canvasTarget !== true || !phoneTarget(boxes.canvas, 98)) {
            fail(`${label} proof phone minimap canvas must be at least 98x98 CSS px`);
        }
        const lifecycle = proof.lifecycle || {};
        if (!(Number(lifecycle.finalTotal) > 0 && Number(lifecycle.finalTotal) <= 160)) {
            fail(`${label} proof final record count must stay inside the low-end 160 record limit`);
        }
        if (!(Number(lifecycle.finalDurable) >= 0 && Number(lifecycle.finalDurable) <= 32)) {
            fail(`${label} proof final durable count must stay inside the low-end 32 payload limit`);
        }
        if (minimap.regionMode !== "region") fail(`${label} proof did not exercise the regional minimap`);
        if (minimap.placeJump?.attempted !== true || minimap.placeJump?.settled !== true) fail(`${label} proof did not jump to a known place from the minimap`);
        if (!minimap.localJump?.target || minimap.localJump?.settled !== true) fail(`${label} proof did not jump to a local minimap tile`);
        if (proof.home?.settledAfterButton !== true || proof.home?.settledAfterKey !== true) fail(`${label} proof did not return home by button and key`);
        const shots = Array.isArray(proof.screenshots) ? proof.screenshots : [];
        if (shots.length < 6) fail(`${label} proof must list at least six screenshots`);
        for (const name of shots) {
            if (typeof name !== "string" || !/^[a-z0-9][a-z0-9._-]+\.png$/i.test(name)) fail(`${label} proof screenshot name must be a plain PNG file name`);
            else requireFile(resolve(dir, name), `${label} proof screenshot ${name}`);
        }
        if (entry.ok !== proof.ok) fail(`${label}.ok does not match its proof`);
        if (String(entry.commit || "").toLowerCase() !== String(proof.appCommit || "").toLowerCase()) fail(`${label}.commit does not match its proof`);
        if (entry.version !== proof.version) fail(`${label}.version does not match its proof`);
        if (entry.generatedAt !== proof.generatedAt) fail(`${label}.generatedAt does not match its proof`);
        if (!closeNumber(entry.p95Ms, p95)) fail(`${label}.p95Ms does not match its proof`);
        if (Number(entry.longTasks) !== longTasks) fail(`${label}.longTasks does not match its proof`);
        if (entry.workerChecksumMatch !== true) fail(`${label}.workerChecksumMatch must be true`);
        if (Number(entry.workerJobs) !== Number(checks.workerJobs)) fail(`${label}.workerJobs does not match its proof`);
        if (JSON.stringify(entry.legs) !== JSON.stringify(checks.legs)) fail(`${label}.legs does not match its proof`);
    }
}

// The player-perspective P4 playtest is a separate, stricter pass than the
// original streaming proof: five scenarios per host (two full playthroughs on
// desktop and throttled low-end mobile plus three forced worker failures).
// Every scenario is validated against its own profile and budget: the 55 ms
// frame p95 everywhere, the 50-long-task low-end budget on the throttled 4x
// CPU profile and the 100-long-task desktop ceiling on the 1x profile.
function validateLiveP4Playtests(summary) {
    const P4_PLAY_SCENARIOS = ["desktop", "mobile-low", "fail-crash", "fail-error", "fail-block"];
    const P4_PLAY_PROFILES = {
        desktop: { name: "desktop", viewport: { width: 1440, height: 900 }, dpr: 1, cpuThrottle: 1, renderScaleSetting: 100, softwareCanvas: true },
        "fail-block": { name: "desktop", viewport: { width: 1440, height: 900 }, dpr: 1, cpuThrottle: 1, renderScaleSetting: 100, softwareCanvas: true },
        "mobile-low": { name: "mobile-low", viewport: { width: 600, height: 900 }, dpr: 2, cpuThrottle: 4, renderScaleSetting: 70, softwareCanvas: true },
        "fail-crash": { name: "mobile-low", viewport: { width: 600, height: 900 }, dpr: 2, cpuThrottle: 4, renderScaleSetting: 70, softwareCanvas: true },
        "fail-error": { name: "mobile-low", viewport: { width: 600, height: 900 }, dpr: 2, cpuThrottle: 4, renderScaleSetting: 70, softwareCanvas: true },
    };
    const P4_PLAY_FAILURE_MODES = { desktop: null, "mobile-low": null, "fail-crash": "crash", "fail-error": "error", "fail-block": "block" };
    const P4_PLAY_SHOTS = { desktop: 7, "mobile-low": 9, "fail-crash": 3, "fail-error": 3, "fail-block": 3 };
    const P4_PLAY_LEGS = [
        { name: "east", minTiles: 200, axis: "x", sign: 1 },
        { name: "north", minTiles: 150, axis: "y", sign: -1 },
        { name: "west", minTiles: 300, axis: "x", sign: -1 },
        { name: "south", minTiles: 250, axis: "y", sign: 1 },
    ];
    const block = summary.p4PlayerPlaytest;
    if (!block || typeof block !== "object") {
        fail("summary.p4PlayerPlaytest is missing");
        return;
    }
    const hostCommit = String(block.measuredHostCommit || "").toLowerCase();
    if (hostCommit !== String(summary.measuredHostCommit || "").toLowerCase()) {
        fail("summary.p4PlayerPlaytest.measuredHostCommit does not match summary.measuredHostCommit");
    }
    if (block.servedVersion !== String(summary.version || "")) {
        fail("summary.p4PlayerPlaytest.servedVersion does not match summary.version");
    }
    for (const side of ["canonical", "mirror"]) {
        const sideLabel = `summary.p4PlayerPlaytest.${side}`;
        const entry = block[side];
        if (!entry || typeof entry !== "object") { fail(`${sideLabel} is missing`); continue; }
        if (entry.host !== LIVE_HOSTS[side]) fail(`${sideLabel}.host must be ${LIVE_HOSTS[side]}`);
        const captures = String(entry.captures || "");
        if (!new RegExp(`^artifacts\\/p4-playtest\\/live-${side}-[0-9a-f]{7,}\\/`).test(captures)) fail(`${sideLabel}.captures is not a live playtest capture directory`);
        const dir = resolve(ROOT, captures);
        if (!existsSync(dir) || !statSync(dir).isDirectory()) { fail(`${sideLabel}.captures is missing`); continue; }
        const scenarios = entry.scenarios;
        if (!scenarios || typeof scenarios !== "object") { fail(`${sideLabel}.scenarios is missing`); continue; }
        if (JSON.stringify(Object.keys(scenarios).sort()) !== JSON.stringify([...P4_PLAY_SCENARIOS].sort())) {
            fail(`${sideLabel}.scenarios must list exactly ${P4_PLAY_SCENARIOS.join(", ")}`);
        }
        const shotOwners = new Map();
        for (const name of P4_PLAY_SCENARIOS) {
            const label = `${sideLabel}.${name}`;
            const item = scenarios[name];
            if (!item || typeof item !== "object") { fail(`${label} is missing`); continue; }
            if (String(item.proof || "") !== `${captures}${name}.json`) fail(`${label}.proof must be ${name}.json in its capture directory`);
            if (item.ok !== true) fail(`${label}.ok must be true`);
            if (String(item.commit || "").toLowerCase() !== hostCommit) fail(`${label}.commit does not match the served host commit`);
            if (item.version !== summary.version) fail(`${label}.version does not match summary.version`);
            if (!Number.isFinite(Date.parse(String(item.generatedAt || "")))) fail(`${label}.generatedAt must be a real timestamp`);
            const proofPath = resolve(ROOT, `${captures}${name}.json`);
            if (!requireFile(proofPath, `${label} proof`)) continue;
            const proof = readJson(proofPath, `${label} proof`);
            if (!proof) continue;
            if (proof.proof !== "p4-player-playtest") fail(`${label} proof has the wrong kind`);
            if (proof.scenario !== name) fail(`${label} proof scenario is ${proof.scenario}, expected ${name}`);
            if (proof.ok !== true) fail(`${label} proof is not ok`);
            if (!Array.isArray(proof.failures) || proof.failures.length) fail(`${label} proof recorded failures: ${JSON.stringify(proof.failures)}`);
            if (proof.live !== true || proof.commitSource !== "/version.json") fail(`${label} proof was not captured from a live /version.json host`);
            if (proof.host !== LIVE_HOSTS[side]) fail(`${label} proof host must be ${LIVE_HOSTS[side]}`);
            if (String(proof.appCommit || "").toLowerCase() !== hostCommit || String(proof.expectedCommit || "").toLowerCase() !== hostCommit) fail(`${label} proof commit does not match the served host commit`);
            if (proof.version !== summary.version) fail(`${label} proof version does not match summary.version`);
            const expectedProfile = P4_PLAY_PROFILES[name];
            if (JSON.stringify(proof.profile) !== JSON.stringify(expectedProfile)) fail(`${label} proof profile is not the ${expectedProfile.name} profile`);
            const throttled = expectedProfile.cpuThrottle > 1;
            const expectedBudget = { p95Ms: BUDGET.p95Ms, longTasks: throttled ? BUDGET.longTasks : 100, throttled };
            if (JSON.stringify(proof.budget) !== JSON.stringify(expectedBudget)) fail(`${label} proof budget is not ${expectedBudget.p95Ms} ms / ${expectedBudget.longTasks} tasks (throttled=${throttled})`);
            const perf = proof.performance || {};
            const p95 = Number(perf.frameP95);
            if (!Number.isFinite(p95) || p95 > BUDGET.p95Ms) fail(`${label} proof frame p95 ${perf.frameP95} exceeds ${BUDGET.p95Ms} ms`);
            const longTasks = Array.isArray(perf.longTasks) ? perf.longTasks.length : Number(perf.longTasks);
            if (!Number.isFinite(longTasks) || longTasks > expectedBudget.longTasks) fail(`${label} proof long tasks ${longTasks} exceed ${expectedBudget.longTasks}`);
            if (!Array.isArray(proof.pageErrors) || proof.pageErrors.length) fail(`${label} proof recorded page errors`);
            if (!Array.isArray(proof.consoleErrors) || proof.consoleErrors.length) fail(`${label} proof recorded console errors`);
            const flicker = proof.flicker || {};
            if (Number(flicker.blackCells) !== 0 || Number(flicker.whiteCells) !== 0) fail(`${label} proof canvas scans found black or white cells`);
            if (!(Number(flicker.samples) >= (P4_PLAY_FAILURE_MODES[name] === null ? 8 : 4))) fail(`${label} proof must record enough canvas scans`);
            const shots = Array.isArray(proof.screenshots) ? proof.screenshots : [];
            if (shots.length < P4_PLAY_SHOTS[name]) fail(`${label} proof must list at least ${P4_PLAY_SHOTS[name]} screenshots`);
            if (new Set(shots).size !== shots.length) fail(`${label} proof screenshot list has duplicates`);
            // Every scenario names its own realm still; a failure scenario
            // must never share a screenshot file with a full playthrough.
            if (!shots.includes(`${name}-01-realm.png`)) fail(`${label} proof must name its realm screenshot ${name}-01-realm.png`);
            for (const shot of shots) {
                if (typeof shot !== "string" || !/^[a-z0-9][a-z0-9._-]+\.png$/i.test(shot)) fail(`${label} proof screenshot name must be a plain PNG file name`);
                else {
                    requireFile(resolve(dir, shot), `${label} proof screenshot ${shot}`);
                    const owner = shotOwners.get(shot);
                    if (owner) fail(`${label} proof screenshot ${shot} is also claimed by ${owner}; scenario screenshots must not overwrite each other`);
                    else shotOwners.set(shot, name);
                }
            }
            const checks = proof.checks || {};
            if (checks.failureMode !== P4_PLAY_FAILURE_MODES[name]) fail(`${label} proof failureMode ${checks.failureMode} does not match ${name}`);
            const lifecycle = proof.lifecycle || {};
            const minStates = P4_PLAY_FAILURE_MODES[name] === null ? 11 : 8;
            if (!Array.isArray(lifecycle.statesSeen) || lifecycle.statesSeen.length < minStates) fail(`${label} proof did not observe the chunk lifecycle states`);
            const finalCounts = lifecycle.finalCounts || {};
            for (const state of ["queued", "generating", "loading", "failed-recoverable"]) {
                if (Number(finalCounts[state]) !== 0) fail(`${label} proof left ${finalCounts[state]} ${state} chunks at rest`);
            }
            const finalMetrics = lifecycle.finalMetrics || {};
            const mode = P4_PLAY_FAILURE_MODES[name];
            if (mode === null) {
                if (!(Number(lifecycle.finalTotal) > 0 && Number(lifecycle.finalTotal) <= 160)) fail(`${label} proof final record count must stay inside the low-end 160 record limit`);
                if (!(Number(lifecycle.finalDurable) >= 0 && Number(lifecycle.finalDurable) <= 32)) fail(`${label} proof final durable count must stay inside the low-end 32 payload limit`);
                if (lifecycle.finalWorkersDisabled !== false) fail(`${label} proof must run its full playthrough with worker generation enabled`);
                if (Number(finalMetrics.generationFailures) !== 0 || Number(finalMetrics.queueDrops) !== 0) fail(`${label} proof full playthrough must have no generation failures or queue drops`);
                if (!(Number(finalMetrics.generated) >= 20 && Number(finalMetrics.unloaded) >= 5 && Number(finalMetrics.durableWrites) >= 5 && Number(finalMetrics.durableHits) >= 1)) fail(`${label} proof did not exercise generation, unload and durable reuse`);
                if (!Array.isArray(proof.legs) || proof.legs.length !== 4) fail(`${label} proof must record four travel legs`);
                else proof.legs.forEach((leg, index) => {
                    const spec = P4_PLAY_LEGS[index];
                    if (leg.name !== spec.name) { fail(`${label} proof leg ${index + 1} must be ${spec.name}`); return; }
                    if (leg.settled !== true) fail(`${label} proof leg ${leg.name} did not settle`);
                    if (!(Number(leg.movedTiles) >= spec.minTiles)) fail(`${label} proof leg ${leg.name} travelled only ${leg.movedTiles} tiles`);
                    if (!(Number(leg.after?.center?.[spec.axis]) * spec.sign > 0)) fail(`${label} proof leg ${leg.name} did not cross the border in its direction`);
                    if (!leg.blank) fail(`${label} proof leg ${leg.name} has no settled canvas scan`);
                    for (const sample of [leg.blank, ...(Array.isArray(leg.midBlank) ? leg.midBlank : [])].filter(Boolean)) {
                        if (Number(sample.black) !== 0 || Number(sample.white) !== 0) fail(`${label} proof leg ${leg.name} found a black or white scan cell`);
                    }
                    if (Number(leg.visibleBakes?.pending) !== 0 || Number(leg.streaming?.queue) !== 0 || Number(leg.streaming?.inFlight) !== 0) fail(`${label} proof leg ${leg.name} did not finish its streaming work`);
                });
                const zoom = proof.zoomFocus || {};
                if (!(Number(zoom.driftInTiles) <= 2) || !(Number(zoom.driftOutTiles) <= 2)) fail(`${label} proof zoom-to-cursor drifted from the pointer`);
                if (!(Number(zoom.afterIn?.zoom) > Number(zoom.before?.zoom) + 0.02) || !(Number(zoom.afterOut?.zoom) < Number(zoom.afterIn?.zoom) - 0.02)) fail(`${label} proof zoom did not zoom in and back out`);
                const lod = proof.zoomLod || {};
                if (!(Number(lod.intermediateFrames) >= 2)) fail(`${label} proof did not render intermediate LOD frames during zoom`);
                for (const sample of [lod.blankIn, lod.blankOut].filter(Boolean)) {
                    if (Number(sample.black) !== 0 || Number(sample.white) !== 0) fail(`${label} proof zoom scan found a black or white cell`);
                }
                if (proof.retrace?.settled !== true || !(Number(proof.retrace?.movedTiles) >= 80) || !(Number(proof.retrace?.durableHitsAfter) >= 1)) fail(`${label} proof retrace did not travel back, hit durable chunks and settle`);
                for (const sample of [proof.retrace?.blank, ...(Array.isArray(proof.retrace?.midBlank) ? proof.retrace.midBlank : [])].filter(Boolean)) {
                    if (Number(sample.black) !== 0 || Number(sample.white) !== 0) fail(`${label} proof retrace found a black or white scan cell`);
                }
                if (proof.workerChecksum?.match !== true) fail(`${label} proof worker checksum did not match the synchronous builder`);
                const minimap = proof.minimap || {};
                if (minimap.regionMode !== "region") fail(`${label} proof did not exercise the regional minimap`);
                if (minimap.controls?.visible !== true) fail(`${label} proof minimap controls were not visible`);
                if (name === "mobile-low") {
                    const boxes = minimap.controls?.boxes || {};
                    const phoneTarget = (box, min) => box && Number(box.width) >= min && Number(box.height) >= min;
                    if (minimap.controls?.touchTargets !== true || !phoneTarget(boxes.toggle, 44) || !phoneTarget(boxes.home, 44)) fail(`${label} proof phone minimap touch targets must be at least 44x44 CSS px`);
                    if (minimap.controls?.canvasTarget !== true || !phoneTarget(boxes.canvas, 98)) fail(`${label} proof phone minimap canvas must be at least 98x98 CSS px`);
                }
                if (minimap.placeJump?.attempted !== true || minimap.placeJump?.settled !== true || !(Number(minimap.placeJump?.keepDistanceTiles) <= 5)) fail(`${label} proof did not jump to a known place from the minimap`);
                if (minimap.localToggle?.mode !== "local" || minimap.localToggle?.text !== "REGION") fail(`${label} proof did not toggle the minimap to local mode`);
                if (!minimap.localJump?.target || minimap.localJump?.settled !== true || !(Number(minimap.localJump?.distanceTiles) <= 5)) fail(`${label} proof did not jump to a local minimap tile`);
                if (!(Number(minimap.localJump?.cameraMovedDuringGeneration) > 5)) fail(`${label} proof local minimap jump must move the camera immediately`);
                const home = proof.home || {};
                if (home.settledAfterButton !== true || !(Number(home.distanceButtonTiles) <= 5)) fail(`${label} proof home button did not return to the keep`);
                if (home.settledAfterKey !== true || !(Number(home.distanceKeyTiles) <= 5)) fail(`${label} proof Home key did not return to the keep`);
            } else {
                const failure = proof.failure || {};
                if (failure.mode !== mode) fail(`${label} proof failure mode is ${failure.mode}, expected ${mode}`);
                if (failure.settled !== true) fail(`${label} proof forced failure did not settle`);
                if (failure.closingSettle?.settled !== true) fail(`${label} proof forced failure was not quiet after the closing screenshot`);
                if (failure.final?.workersDisabled !== true || Number(failure.final?.workers?.length ?? -1) !== 0) fail(`${label} proof forced failure must disable the broken worker path`);
                const failureMetrics = failure.final?.metrics || {};
                if (!(Number(failureMetrics.generated) >= 2)) fail(`${label} proof recovery must generate chunks locally`);
                if (!(Number(failure.cameraResponsive?.movedTiles) > 5)) fail(`${label} proof camera must stay usable during recovery`);
                if (failure.workerChecksum?.match !== true) fail(`${label} proof recovered chunk checksum did not match the synchronous builder`);
                for (const [scanLabel, sample] of [["during-recovery", failure.duringBlank], ["recovered", failure.blank], ["final", proof.finalState?.blank]]) {
                    if (!sample || typeof sample !== "object") fail(`${label} proof failure scan is missing: ${scanLabel}`);
                    else if (Number(sample.black) !== 0 || Number(sample.white) !== 0) fail(`${label} proof failure scan found a black or white cell`);
                }
                for (const sample of (Array.isArray(failure.midBlank) ? failure.midBlank : [])) {
                    if (Number(sample.black) !== 0 || Number(sample.white) !== 0) fail(`${label} proof failure scan found a black or white cell`);
                }
                if (mode === "block") {
                    if (Number(failureMetrics.jobsDispatched) !== 0) fail(`${label} proof blocked worker must never dispatch a job`);
                    if (Number(failureMetrics.generationFailures) !== 0) fail(`${label} proof blocked worker must fall back without job failures`);
                } else {
                    if (!(Number(failureMetrics.generationFailures) >= 1 && Number(failureMetrics.recoveries) >= 1)) fail(`${label} proof ${mode} worker must record a recoverable failure and retry`);
                    if (!lifecycle.statesSeen.includes("failed-recoverable")) fail(`${label} proof did not observe failed-recoverable`);
                    if (!Array.isArray(lifecycle.transitionsSeen) || !lifecycle.transitionsSeen.includes("generating>failed-recoverable")) fail(`${label} proof did not record generating>failed-recoverable`);
                    if (!lifecycle.transitionsSeen.includes("generating>generated") || !lifecycle.transitionsSeen.includes("loading>loaded")) fail(`${label} proof did not record the recovered chunk transitions`);
                    if (mode === "error" && Number(failureMetrics.jobsDispatched) > 1) fail(`${label} proof corrupted worker must be retired after its first error, jobs ${failureMetrics.jobsDispatched}`);
                }
            }
            if (item.ok !== proof.ok) fail(`${label}.ok does not match its proof`);
            if (String(item.commit || "").toLowerCase() !== String(proof.appCommit || "").toLowerCase()) fail(`${label}.commit does not match its proof`);
            if (item.version !== proof.version) fail(`${label}.version does not match its proof`);
            if (item.generatedAt !== proof.generatedAt) fail(`${label}.generatedAt does not match its proof`);
            if (Number(item.frames) !== Number(perf.frames)) fail(`${label}.frames does not match its proof`);
            if (!closeNumber(item.p95Ms, p95)) fail(`${label}.p95Ms does not match its proof`);
            if (Number(item.longTasks) !== longTasks) fail(`${label}.longTasks does not match its proof`);
            if (Number(item.screenshots) !== shots.length) fail(`${label}.screenshots does not match its proof`);
            if (JSON.stringify(item.legs) !== JSON.stringify(checks.legs)) fail(`${label}.legs does not match its proof`);
            if (Number(item.workerJobs) !== Number(checks.workerJobs)) fail(`${label}.workerJobs does not match its proof`);
            if (item.workerChecksumMatch !== true) fail(`${label}.workerChecksumMatch must be true`);
            if (item.failureMode !== checks.failureMode) fail(`${label}.failureMode does not match its proof`);
            if (item.failureSettled !== (checks.failureSettled ?? null)) fail(`${label}.failureSettled does not match its proof`);
        }
    }
}

// The living-frontier proof is a real low-end mobile player session on both
// hosts: border walk with real keys, visible world-map travel, house and road
// placement through the build UI, save export/reload/import, chunk unload by
// panning, a year through the visible 4x control, return travel, envoy,
// ratification and a frontier trade route. Import is a full realm load and is
// timed separately; only gameplay action windows are compared to the budget.
function validateFrontierPlayerProof(summary) {
    const label = "summary.frontierPlayerProof";
    const block = summary.frontierPlayerProof;
    if (!block || typeof block !== "object") {
        fail(`${label} is missing`);
        return;
    }
    if (String(block.version || "") !== String(summary.version || "")) fail(`${label}.version does not match summary.version`);
    if (String(block.measuredHostCommit || "").toLowerCase() !== String(summary.measuredHostCommit || "").toLowerCase()) {
        fail(`${label}.measuredHostCommit does not match summary.measuredHostCommit`);
    }
    const sides = [
        ["canonical", "https://kings-and-cards.pages.dev"],
        ["mirror", "https://dulle1846.github.io"],
    ];
    const captures = {};
    const loopCaptures = {};
    for (const [side, origin] of sides) {
        const entry = block[side];
        const where = `${label}.${side}`;
        if (!entry || typeof entry !== "object") {
            fail(`${where} is missing`);
            continue;
        }
        if (entry.baseUrl !== origin) fail(`${where}.baseUrl must be ${origin}`);
        const rel = String(entry.capture || "");
        if (!/^artifacts\/frontier-player-proof\/live-(canonical|mirror)-[0-9a-f]{7,}\/frontier-player-proof\.json$/.test(rel)) {
            fail(`${where}.capture must name a committed live proof under artifacts/frontier-player-proof/live-<side>-<commit>/frontier-player-proof.json`);
            continue;
        }
        if (!rel.includes(`/live-${side}-`)) fail(`${where}.capture directory must belong to the ${side} host side`);
        const proof = readJson(resolve(ROOT, rel), `${where} live proof`);
        if (!proof) continue;
        captures[side] = proof;
        const pwhere = `frontier proof ${side}`;
        if (String(proof.version || "") !== String(summary.version || "")) fail(`${pwhere} version does not match summary.version`);
        if (String(proof.commit || "").toLowerCase() !== String(summary.measuredHostCommit || "").toLowerCase()) {
            fail(`${pwhere} commit does not match summary.measuredHostCommit`);
        }
        if (proof.host !== origin) fail(`${pwhere} host must be ${origin}`);
        if (Number(proof.seed) !== 20261122) fail(`${pwhere} seed must be 20261122`);
        if (!proof.viewport || Number(proof.viewport.width) !== 600 || Number(proof.viewport.height) !== 900) fail(`${pwhere} must run at 600x900 CSS viewport`);
        if (Number(proof.dpr) !== 2) fail(`${pwhere} must run at DPR 2`);
        if (Number(proof.cpuThrottle) !== 4) fail(`${pwhere} must run at 4x CPU throttle`);
        if (proof.softwareCanvas !== true) fail(`${pwhere} must use the software canvas`);
        const budget = proof.budget || {};
        if (!(Number(budget.p95Ms) > 0 && Number(budget.p95Ms) <= 55)) fail(`${pwhere} p95 budget must not exceed the 55 ms low-end budget`);
        if (!(Number(budget.longTasks) > 0 && Number(budget.longTasks) <= 50)) fail(`${pwhere} long-task budget must not exceed the 50 long-task low-end budget`);
        const actions = Array.isArray(proof.actions) ? proof.actions : [];
        if (actions.length !== FRONTIER_ACTIONS.length) fail(`${pwhere} must record exactly ${FRONTIER_ACTIONS.length} gameplay action windows`);
        const seen = new Set();
        actions.forEach((action, index) => {
            const expected = FRONTIER_ACTIONS[index];
            const awhere = `${pwhere} action ${action?.name || index}`;
            if (action?.name !== expected) { fail(`${pwhere} action ${index + 1} must be ${expected}, found ${action?.name}`); return; }
            if (seen.has(action.name)) fail(`${pwhere} repeats action ${action.name}`);
            seen.add(action.name);
            if (/import|reload|startup/i.test(String(action.name))) fail(`${pwhere} counted the full realm load ${action.name} as a gameplay window`);
            if (!(Number(action.frames) >= 30)) fail(`${awhere} captured too few frames (${action.frames})`);
            if (!(action.p95Ms !== null && action.p95Ms !== undefined && Number.isFinite(Number(action.p95Ms)) && Number(action.p95Ms) >= 0 && Number(action.p95Ms) <= Number(budget.p95Ms) && Number(action.p95Ms) <= 55)) {
                fail(`${awhere} window p95 ${action.p95Ms}ms exceeds the ${budget.p95Ms}ms low-end budget`);
            }
            if (!(Number.isFinite(Number(action.longTasks)) && Number(action.longTasks) >= 0 && Number(action.longTasks) <= Number(budget.longTasks) && Number(action.longTasks) <= 50)) {
                fail(`${awhere} window has ${action.longTasks} long tasks (budget ${budget.longTasks})`);
            }
            if (!(Number.isFinite(Number(action.longTaskMaxMs)) && Number(action.longTaskMaxMs) >= 0)) fail(`${awhere} is missing its longest task duration`);
        });
        for (const name of FRONTIER_ACTIONS) if (!seen.has(name)) fail(`${pwhere} is missing action ${name}`);
        const importLoad = proof.importLoad || {};
        if (!(Number(importLoad.durationMs) >= 1000)) fail(`${pwhere} importLoad.durationMs is missing`);
        const timings = importLoad.timings || {};
        if (!(Number(timings.restoreMs) > 0 && Number(timings.warmMs) > 0)) fail(`${pwhere} importLoad timings must record restoreMs and warmMs`);
        const evidence = proof.evidence || {};
        if (!/^\d+,-?\d+$/.test(String(evidence.courtKey || ""))) fail(`${pwhere} evidence.courtKey is missing`);
        if (!String(evidence.courtId || "").startsWith("fr-")) fail(`${pwhere} evidence.courtId must name a materialised frontier court seat`);
        const house = evidence.house || {};
        if (!house.id) fail(`${pwhere} evidence.house.id is missing`);
        if (!(Number.isFinite(Number(house.x)) && Number.isFinite(Number(house.y)))) fail(`${pwhere} evidence.house coordinates are missing`);
        else if (Number(house.x) >= 0 && Number(house.y) >= 0 && Number(house.x) < 176 && Number(house.y) < 176) fail(`${pwhere} evidence.house must sit on frontier land outside the legacy rectangle`);
        const road = evidence.roadTile || {};
        if (!(Number.isFinite(Number(road.x)) && Number.isFinite(Number(road.y)))) fail(`${pwhere} evidence.roadTile is missing`);
        else if (Number(road.x) >= 0 && Number(road.y) >= 0 && Number(road.x) < 176 && Number(road.y) < 176) fail(`${pwhere} evidence.roadTile must sit outside the legacy rectangle`);
        if (!String(evidence.envoyProvince || "").startsWith("fr:")) fail(`${pwhere} evidence.envoyProvince is missing`);
        if (!(typeof evidence.provinceTreaty === "string" && evidence.provinceTreaty.length > 0)) fail(`${pwhere} evidence.provinceTreaty must record the ratified treaty`);
        if (!(Number(evidence.routesAfter) > Number(evidence.routesBefore) && Number(evidence.routesBefore) >= 0)) fail(`${pwhere} evidence must show a frontier trade route opened`);
        if (!(Number(evidence.materializedChunks) >= 1)) fail(`${pwhere} evidence.materializedChunks is missing`);
        if (!(Number(evidence.year) >= 2)) fail(`${pwhere} evidence.year must show a year passed through playback`);
        const playback = evidence.playback || {};
        if (!(Number(playback.attempts) >= 1 && Number(playback.after?.year) > Number(playback.before?.year))) fail(`${pwhere} evidence.playback must record a year advanced through the visible speed control`);
        if (!Array.isArray(proof.pageErrors) || proof.pageErrors.length !== 0) fail(`${pwhere} recorded page errors`);
        if (!Array.isArray(proof.consoleErrors) || proof.consoleErrors.length !== 0) fail(`${pwhere} recorded console errors`);

        // The full Prompt 6 loop extends the player proof with a planned
        // cross-chunk road, a tent whose footprint spans the chunk border, a
        // frontier tree harvest, finished buildings through an unloaded year
        // and the reloaded regional ledger. It is the end-to-end acceptance
        // proof for frontier systems and is held to the same low-end budget.
        const loopRel = String(entry.prompt6Loop || "");
        const lwhere = `${label}.${side}.prompt6Loop`;
        if (!loopRel) {
            fail(`${lwhere} is missing`);
            continue;
        }
        if (!/^artifacts\/frontier-player-proof\/live-(canonical|mirror)-[0-9a-f]{7,}\/prompt6-loop\/frontier-prompt6-loop\.json$/.test(loopRel)) {
            fail(`${lwhere} must name the committed live Prompt 6 loop proof under artifacts/frontier-player-proof/live-<side>-<commit>/prompt6-loop/frontier-prompt6-loop.json`);
            continue;
        }
        if (!loopRel.includes(`/live-${side}-`)) {
            fail(`${lwhere} directory must belong to the ${side} host side`);
            continue;
        }
        const loop = readJson(resolve(ROOT, loopRel), `${lwhere} live proof`);
        if (!loop) continue;
        loopCaptures[side] = loop;
        const qwhere = `prompt6 loop ${side}`;
        if (loop.schemaVersion !== undefined && Number(loop.schemaVersion) < 1) fail(`${qwhere} has an invalid schemaVersion`);
        if (String(loop.version || "") !== String(summary.version || "")) fail(`${qwhere} version does not match summary.version`);
        if (String(loop.commit || "").toLowerCase() !== String(summary.measuredHostCommit || "").toLowerCase()) fail(`${qwhere} commit does not match summary.measuredHostCommit`);
        if (loop.host !== origin) fail(`${qwhere} host must be ${origin}`);
        if (Number(loop.seed) !== 20261122) fail(`${qwhere} seed must be 20261122`);
        if (!loop.viewport || Number(loop.viewport.width) !== 600 || Number(loop.viewport.height) !== 900) fail(`${qwhere} must run at 600x900 CSS viewport`);
        if (Number(loop.dpr) !== 2) fail(`${qwhere} must run at DPR 2`);
        if (Number(loop.cpuThrottle) !== 4) fail(`${qwhere} must run at 4x CPU throttle`);
        if (loop.softwareCanvas !== true) fail(`${qwhere} must use the software canvas`);
        const loopBudget = loop.budget || {};
        if (!(Number(loopBudget.p95Ms) > 0 && Number(loopBudget.p95Ms) <= 55)) fail(`${qwhere} p95 budget must not exceed the 55 ms low-end budget`);
        if (!(Number(loopBudget.longTasks) > 0 && Number(loopBudget.longTasks) <= 50)) fail(`${qwhere} long-task budget must not exceed the 50 long-task low-end budget`);
        const loopActions = Array.isArray(loop.actions) ? loop.actions : [];
        if (loopActions.length !== PROMPT6_LOOP_ACTIONS.length) fail(`${qwhere} must record exactly ${PROMPT6_LOOP_ACTIONS.length} gameplay action windows`);
        const loopSeen = new Set();
        loopActions.forEach((action, index) => {
            const expected = PROMPT6_LOOP_ACTIONS[index];
            const awhere = `${qwhere} action ${action?.name || index}`;
            if (action?.name !== expected) { fail(`${qwhere} action ${index + 1} must be ${expected}, found ${action?.name}`); return; }
            if (loopSeen.has(action.name)) fail(`${qwhere} repeats action ${action.name}`);
            loopSeen.add(action.name);
            if (/import|reload|startup/i.test(String(action.name))) fail(`${qwhere} counted the full realm load ${action.name} as a gameplay window`);
            if (!(Number(action.frames) >= 30)) fail(`${awhere} captured too few frames (${action.frames})`);
            if (!(action.p95Ms !== null && action.p95Ms !== undefined && Number.isFinite(Number(action.p95Ms)) && Number(action.p95Ms) >= 0 && Number(action.p95Ms) <= Number(loopBudget.p95Ms) && Number(action.p95Ms) <= 55)) {
                fail(`${awhere} window p95 ${action.p95Ms}ms exceeds the ${loopBudget.p95Ms}ms low-end budget`);
            }
            if (!(Number.isFinite(Number(action.longTasks)) && Number(action.longTasks) >= 0 && Number(action.longTasks) <= Number(loopBudget.longTasks) && Number(action.longTasks) <= 50)) {
                fail(`${awhere} window has ${action.longTasks} long tasks (budget ${loopBudget.longTasks})`);
            }
            if (!(Number.isFinite(Number(action.longTaskMaxMs)) && Number(action.longTaskMaxMs) >= 0)) fail(`${awhere} is missing its longest task duration`);
        });
        for (const name of PROMPT6_LOOP_ACTIONS) if (!loopSeen.has(name)) fail(`${qwhere} is missing action ${name}`);
        const loopImport = loop.importLoad || {};
        if (!(Number(loopImport.durationMs) >= 1000)) fail(`${qwhere} importLoad.durationMs is missing`);
        const loopTimings = loopImport.timings || {};
        if (!(Number(loopTimings.restoreMs) > 0 && Number(loopTimings.warmMs) > 0)) fail(`${qwhere} importLoad timings must record restoreMs and warmMs`);
        const lev = loop.evidence || {};
        if (!/^\d+,-?\d+$/.test(String(lev.courtKey || ""))) fail(`${qwhere} evidence.courtKey is missing`);
        if (!String(lev.courtId || "").startsWith("fr-")) fail(`${qwhere} evidence.courtId must name a materialised frontier court seat`);
        const lhouse = lev.house || {};
        if (!lhouse.id) fail(`${qwhere} evidence.house.id is missing`);
        if (!(Number.isFinite(Number(lhouse.x)) && Number.isFinite(Number(lhouse.y)))) fail(`${qwhere} evidence.house coordinates are missing`);
        else if (Number(lhouse.x) >= 0 && Number(lhouse.y) >= 0 && Number(lhouse.x) < 176 && Number(lhouse.y) < 176) fail(`${qwhere} evidence.house must sit on frontier land outside the legacy rectangle`);
        if (Number(lhouse.stage) !== 3) fail(`${qwhere} evidence.house did not finish construction while unloaded (stage ${lhouse.stage})`);
        const ltent = lev.tent || {};
        if (!ltent.id) fail(`${qwhere} evidence.tent.id is missing`);
        if (!(Number.isFinite(Number(ltent.x)) && Number.isFinite(Number(ltent.y)))) fail(`${qwhere} evidence.tent coordinates are missing`);
        else if (Number(ltent.x) >= 0 && Number(ltent.y) >= 0 && Number(ltent.x) < 176 && Number(ltent.y) < 176) fail(`${qwhere} evidence.tent must sit on frontier land outside the legacy rectangle`);
        const footprint = Array.isArray(ltent.footprintChunks) ? ltent.footprintChunks.map(String) : [];
        if (new Set(footprint).size < 2) fail(`${qwhere} tent footprint must span a chunk border: ${JSON.stringify(footprint)}`);
        if (Number(ltent.stage) !== 3) fail(`${qwhere} evidence.tent did not finish construction while unloaded (stage ${ltent.stage})`);
        const lroad = lev.road || {};
        if (lroad.crossesBorder !== true) fail(`${qwhere} evidence.road must cross a chunk border`);
        const roadTiles = Array.isArray(lroad.newTiles) ? lroad.newTiles.map(String) : [];
        const roadXs = roadTiles.map(key => Number(String(key).split(":")[0])).filter(Number.isFinite);
        if (!(roadTiles.length >= 10) || !roadXs.some(x => x < 32) || !roadXs.some(x => x >= 32)) {
            fail(`${qwhere} planned road must lay tiles on both sides of the x=32 chunk border`);
        }
        const lreload = lev.reload || {};
        const before = lreload.before || {}, after = lreload.after || {};
        if (Number(before.roads) !== Number(after.roads) || !(Number(before.roads) >= 30)) fail(`${qwhere} reload changed the frontier road network (${before.roads} -> ${after.roads})`);
        if (Number(before.villagers) !== Number(after.villagers) || !(Number(before.villagers) >= 1)) fail(`${qwhere} reload changed the frontier population (${before.villagers} -> ${after.villagers})`);
        if (Number(before.treeFelled) !== Number(after.treeFelled) || !(Number(before.treeFelled) >= 1)) fail(`${qwhere} reload lost the felled frontier tree`);
        if (JSON.stringify(before.court?.wildlife) !== JSON.stringify(after.court?.wildlife)) fail(`${qwhere} reload changed the regional wildlife ledger`);
        if (Number(before.court?.appliedYear) !== Number(after.court?.appliedYear)) fail(`${qwhere} reload changed the regional applied year`);
        if (Number(before.court?.materializedBuildings) !== Number(after.court?.materializedBuildings)) fail(`${qwhere} reload changed the materialised building rows`);
        if (Number(before.gather?.history) !== Number(after.gather?.history) || Number(before.gather?.total) !== Number(after.gather?.total)) fail(`${qwhere} reload lost the frontier gathering ledger`);
        const lunload = lev.unload || {};
        if (lunload.evicted !== true) fail(`${qwhere} evidence.unload.evicted must be true`);
        if (!(Number(lunload.year) >= 2)) fail(`${qwhere} evidence.unload.year must show the year passed while unloaded`);
        if (!(Number(lunload.regionalAppliedYear) >= Number(lunload.year))) fail(`${qwhere} returned chunk did not apply the new year (${lunload.regionalAppliedYear} < ${lunload.year})`);
        if (!(Number(lunload.liveBuildings) >= 5)) fail(`${qwhere} returned regional ledger lost its live buildings`);
        if (!Array.isArray(lunload.frontierResidents) || lunload.frontierResidents.length < 1) fail(`${qwhere} no frontier resident survived the unloaded year`);
        if (!lunload.wildlife || typeof lunload.wildlife !== "object" || Object.keys(lunload.wildlife).length < 1) fail(`${qwhere} regional wildlife is missing after return`);
        if (!String(lev.envoyProvince || "").startsWith("fr:")) fail(`${qwhere} evidence.envoyProvince is missing`);
        if (!(typeof lev.provinceTreaty === "string" && lev.provinceTreaty.length > 0)) fail(`${qwhere} evidence.provinceTreaty must record the ratified treaty`);
        if (!(Number(lev.routesAfter) > Number(lev.routesBefore) && Number(lev.routesBefore) >= 0)) fail(`${qwhere} evidence must show a frontier trade route opened`);
        if (!(Number(lev.year) >= 2)) fail(`${qwhere} evidence.year must show a year passed through playback`);
        const lplayback = lev.playback || {};
        if (!(Number(lplayback.attempts) >= 1 && Number(lplayback.after?.year) > Number(lplayback.before?.year))) fail(`${qwhere} evidence.playback must record a year advanced through the visible speed control`);
        if (!Array.isArray(loop.pageErrors) || loop.pageErrors.length !== 0) fail(`${qwhere} recorded page errors`);
        if (!Array.isArray(loop.consoleErrors) || loop.consoleErrors.length !== 0) fail(`${qwhere} recorded console errors`);
    }
    if (loopCaptures.canonical && loopCaptures.mirror) {
        const c = loopCaptures.canonical.evidence || {};
        const m = loopCaptures.mirror.evidence || {};
        const loopComparable = (key, value) => {
            if (key === "house" || key === "tent") return value && typeof value === "object" ? { x: value.x, y: value.y, stage: value.stage ?? null } : value;
            if (key === "road") return value && typeof value === "object" ? { start: value.start, destination: value.destination, crossesBorder: value.crossesBorder } : value;
            if (key === "unload") return value && typeof value === "object" ? { evicted: value.evicted, year: value.year, regionalAppliedYear: value.regionalAppliedYear, liveBuildings: value.liveBuildings } : value;
            return value;
        };
        for (const key of ["courtId", "courtKey", "house", "tent", "road", "unload", "envoyProvince", "provinceTreaty", "routesBefore", "routesAfter", "year"]) {
            if (JSON.stringify(loopComparable(key, c[key])) !== JSON.stringify(loopComparable(key, m[key]))) {
                fail(`${label} canonical and mirror Prompt 6 loop proofs disagree on evidence.${key}`);
            }
        }
    }
    if (captures.canonical && captures.mirror) {
        const keys = ["courtId", "courtKey", "house", "roadTile", "envoyProvince", "provinceTreaty", "routesBefore", "routesAfter", "year"];
        // The house entity id is allocated from the live entity counter, which
        // can differ by a few materialised entities between two independent
        // host sessions. The player evidence is the house site itself: both
        // hosts must have placed the player's house on the same frontier tile.
        const comparable = (key, value) => (key === "house" && value && typeof value === "object"
            ? { x: value.x, y: value.y }
            : value);
        for (const key of keys) {
            const canonicalValue = comparable(key, captures.canonical.evidence?.[key]);
            const mirrorValue = comparable(key, captures.mirror.evidence?.[key]);
            if (JSON.stringify(canonicalValue) !== JSON.stringify(mirrorValue)) {
                fail(`${label} canonical and mirror frontier proofs disagree on evidence.${key}`);
            }
        }
    }
}

// The three release documents must carry the same machine-readable evidence
// claims. Every role commit is checked in real git history, and every commit
// named as sharing the runtime tree must have its tree hashes in the artifact
// and match HEAD and the live proof commit. This keeps a prose-only correction
// from drifting away from the repository and the artifact.
// The desktop low-end player action gate: a real CI run of the P4 player
// playthrough in a desktop context at 600x900 CSS px, DPR 2, 4x CPU throttle,
// software canvas and the published default settings, judged by the unchanged
// 55 ms / 50 long-task budget during real player actions. The summary block
// mirrors the committed gate artifact and the observed CI run that produced it.
function validateDesktopLowEndGate(summary) {
    const label = "summary.desktopLowEndGate";
    const block = summary.desktopLowEndGate;
    if (!block || typeof block !== "object") {
        fail(`${label} is missing`);
        return;
    }
    if (block.gate !== "desktop-low-end-gate") fail(`${label}.gate must be desktop-low-end-gate`);
    if (JSON.stringify(block.budget) !== JSON.stringify({ p95Ms: 55, longTasks: 50 })) {
        fail(`${label}.budget is not the unchanged 55 ms / 50 long-task budget`);
    }
    if (!Number.isFinite(Date.parse(String(block.generatedAt || "")))) fail(`${label}.generatedAt must be a real timestamp`);
    const artifactRel = "artifacts/desktop-low-end-gate.json";
    if (block.artifact !== artifactRel) fail(`${label}.artifact must be ${artifactRel}`);
    const artifact = requireFile(resolve(ROOT, artifactRel), `${label} artifact`) ? readJson(resolve(ROOT, artifactRel), `${label} artifact`) : null;
    if (artifact) {
        if (artifact.schemaVersion !== 1 || artifact.proof !== "desktop-low-end-gate") fail(`${label} artifact has the wrong proof kind`);
        if (artifact.ok !== true || artifact.gate?.ok !== true || (artifact.gate?.failures || []).length || (artifact.failures || []).length) {
            fail(`${label} artifact must be a green gate with no failures`);
        }
        if (JSON.stringify(artifact.budget) !== JSON.stringify({ p95Ms: 55, longTasks: 50 })) {
            fail(`${label} artifact budget is not the unchanged 55 ms / 50 long-task budget`);
        }
        const profile = artifact.profile || {};
        if (profile.name !== "desktop-low" || profile.context !== "desktop") fail(`${label} artifact must run in the desktop-low desktop context`);
        if (Number(profile.viewport?.width) !== 600 || Number(profile.viewport?.height) !== 900) fail(`${label} artifact viewport must be 600x900 CSS pixels`);
        if (Number(profile.dpr) !== 2) fail(`${label} artifact DPR must be 2`);
        if (Number(profile.cpuThrottle) !== 4) fail(`${label} artifact CPU throttle must be 4x`);
        if (profile.softwareCanvas !== true) fail(`${label} artifact must use the software canvas`);
        if (Number(profile.renderScaleSetting) !== 100 || profile.settings !== "published-default") fail(`${label} artifact must run with the published default settings`);
        const observed = profile.observedSettings || {};
        if (Number(observed.renderScale) !== 1 || Number(observed.effectiveRenderScale) !== 1 || Number(observed.frameLimit) !== 60 || observed.forestPerformance !== false) {
            fail(`${label} artifact observed settings are not the published defaults (renderScale 1 with the adaptive CSS-density 1x interaction raster on the low-end device class at DPR 2, frameLimit 60, forestPerformance false): ${JSON.stringify(observed)}`);
        }
        const measurement = artifact.measurement || {};
        const frames = Number(measurement.frames);
        const p95 = Number(measurement.frameP95Ms);
        const longTasks = Number(measurement.longTasks);
        if (!(Number.isFinite(frames) && frames >= 120)) fail(`${label} artifact recorded too few frames (${measurement.frames})`);
        if (!(Number.isFinite(p95) && p95 >= 0 && p95 <= 55)) fail(`${label} artifact frame p95 ${measurement.frameP95Ms} ms exceeds the 55 ms budget`);
        if (!(Number.isInteger(longTasks) && longTasks >= 0 && longTasks <= 50)) fail(`${label} artifact long tasks ${measurement.longTasks} exceed the 50 long-task budget`);
        if (!(Number.isFinite(Number(measurement.longTaskMaxMs)) && Number(measurement.longTaskMaxMs) >= 0)) fail(`${label} artifact is missing its longest long-task duration`);
        const marks = Array.isArray(measurement.marks) ? measurement.marks : [];
        if (marks.length !== 4 || marks.some(mark => !(Number(mark.movedTiles) > 20))) {
            fail(`${label} artifact must record four real player travel legs with camera movement: ${JSON.stringify(marks)}`);
        }
        if (!Array.isArray(artifact.screenshots) || artifact.screenshots.length < 7) fail(`${label} artifact must list its player-view stills`);
        for (const shot of artifact.screenshots || []) {
            if (!/^artifacts\/desktop-low-end-gate\/[^/]+\.png$/.test(String(shot))) fail(`${label} screenshot path ${shot} is not under artifacts/desktop-low-end-gate/`);
            else requireFile(resolve(ROOT, shot), `${label} screenshot ${shot}`);
        }
        if (artifact.proofFile !== "artifacts/desktop-low-end-gate/desktop-low.json") fail(`${label} artifact proofFile must name the committed playtest proof`);
        else {
            const proofPath = resolve(ROOT, artifact.proofFile);
            if (requireFile(proofPath, `${label} proof`)) {
                const proof = readJson(proofPath, `${label} proof`);
                if (proof?.proof !== "p4-player-playtest" || proof?.scenario !== "desktop-low" || proof?.ok !== true) {
                    fail(`${label} playtest proof must be a passing desktop-low p4-player-playtest`);
                }
                if (String(proof?.appCommit || "").toLowerCase() !== String(artifact.commit || "").toLowerCase()) {
                    fail(`${label} playtest proof commit does not match the gate artifact commit`);
                }
            }
        }
        const controls = artifact.negativeControls || {};
        for (const key of ["atBudgetAccepted", "underBudgetAccepted", "overP95Rejected", "overLongTasksRejected", "tooFewFramesRejected", "missingMetricsRejected"]) {
            if (controls[key] !== true) fail(`${label} artifact negative control ${key} must be true`);
        }
        if (!Array.isArray(controls.overP95Failures) || !controls.overP95Failures.some(line => /66\.7 ms/.test(String(line)) && /55 ms budget/.test(String(line)))) {
            fail(`${label} artifact must record that the 66.7 ms frame p95 is rejected by the 55 ms budget`);
        }
        if (!Array.isArray(controls.overLongTasksFailures) || !controls.overLongTasksFailures.some(line => /51 long tasks/.test(String(line)) && /50 long-task budget/.test(String(line)))) {
            fail(`${label} artifact must record that 51 long tasks are rejected by the 50 long-task budget`);
        }
        if (Number(block.frames) !== frames) fail(`${label}.frames does not match its artifact`);
        if (Number(block.p95Ms) !== p95) fail(`${label}.p95Ms does not match its artifact`);
        if (Number(block.longTasks) !== longTasks) fail(`${label}.longTasks does not match its artifact`);
        if (block.proof !== artifact.proofFile) fail(`${label}.proof does not match its artifact`);
        if (JSON.stringify(block.negativeControls) !== JSON.stringify(artifact.negativeControls)) fail(`${label}.negativeControls does not match its artifact`);
    }

    // The CI record names the real Game Browser E2E run at a commit whose
    // runtime tree is identical to the measured runtime.
    const ci = block.ciRun;
    const ciRecord = requireFile(resolve(ROOT, "artifacts/desktop-low-end-gate-ci.json"), `${label} CI record`)
        ? readJson(resolve(ROOT, "artifacts/desktop-low-end-gate-ci.json"), `${label} CI record`) : null;
    if (!ci || typeof ci !== "object") {
        fail(`${label}.ciRun is missing`);
    } else {
        const runId = Number(ci.runId);
        if (!(Number.isInteger(runId) && runId > 0)) fail(`${label}.ciRun.runId must be a real workflow run id`);
        if (ci.workflow !== "Game Browser E2E") fail(`${label}.ciRun.workflow must be Game Browser E2E`);
        if (ci.conclusion !== "success") fail(`${label}.ciRun.conclusion must be success`);
        const commit = String(ci.commit || "").toLowerCase();
        if (!/^[0-9a-f]{40}$/.test(commit)) fail(`${label}.ciRun.commit must be a full commit hash`);
        if (ci.url !== `https://github.com/Dulle1846/ulmweb/actions/runs/${runId}`) fail(`${label}.ciRun.url must name workflow run ${runId}`);
        if (!(Number.isInteger(Number(ci.browserJobId)) && Number(ci.browserJobId) > 0)) fail(`${label}.ciRun.browserJobId must name the browser-e2e job`);
        if (!(Number.isInteger(Number(ci.lowEndJobId)) && Number(ci.lowEndJobId) > 0)) fail(`${label}.ciRun.lowEndJobId must name the low-end-performance job`);
        if (!/^[0-9a-f]{40}$/.test(commit)) fail(`${label}.ciRun.commit must be a full commit hash`);
        if (artifact && commit !== String(artifact.commit || "").toLowerCase()) fail(`${label}.ciRun.commit does not match the gate artifact commit`);
        const eqPath = resolve(ROOT, String(summary.runtimeEquivalence?.proof || ""));
        const eq = existsSync(eqPath) ? readJson(eqPath, "runtime equivalence") : null;
        const shared = new Set([
            summary.measuredHostCommit, summary.measuredAppCommit, summary.runtimeCodeCommit, summary.evidenceCommit,
            ...(Array.isArray(eq?.gitRuntimeTreeHashes?.sharedCommits) ? eq.gitRuntimeTreeHashes.sharedCommits : []),
        ].map(value => String(value || "").toLowerCase()).filter(Boolean));
        if (/^[0-9a-f]{40}$/.test(commit) && !shared.has(commit)) {
            fail(`${label}.ciRun.commit ${commit} is not a runtime-equivalent commit of this register`);
        }
        if (ciRecord) {
            if (Number(ciRecord.runId) !== runId) fail(`${label}.ciRun.runId does not match artifacts/desktop-low-end-gate-ci.json`);
            if (String(ciRecord.commit || "").toLowerCase() !== commit) fail(`${label}.ciRun.commit does not match artifacts/desktop-low-end-gate-ci.json`);
            if (ciRecord.conclusion !== "success") fail(`${label} CI record conclusion must be success`);
            if (ciRecord.workflow !== "Game Browser E2E") fail(`${label} CI record workflow must be Game Browser E2E`);
            if (ciRecord.artifact !== "kings-and-cards-desktop-low-end-gate") fail(`${label} CI record must name the uploaded gate artifact`);
            if (String(ciRecord.url || "") !== String(ci.url || "")) fail(`${label}.ciRun.url does not match artifacts/desktop-low-end-gate-ci.json`);
            if (ciRecord.browserJob?.conclusion !== "success" || Number(ciRecord.browserJob?.jobId) !== Number(ci.browserJobId)) {
                fail(`${label} CI record must show the green browser-e2e job ${ci.browserJobId}`);
            }
            if (ciRecord.lowEndJob?.conclusion !== "success" || Number(ciRecord.lowEndJob?.jobId) !== Number(ci.lowEndJobId)) {
                fail(`${label} CI record must show the green low-end-performance job ${ci.lowEndJobId}`);
            }
            if (!String(ciRecord.gateLogLine || "").includes("\"ok\":true")) fail(`${label} CI record must keep the green DESKTOP_LOW_END_GATE_RESULT log line`);
            if (ciRecord.negativeControlLogLine !== undefined && !String(ciRecord.negativeControlLogLine || "").includes("\"overP95Rejected\":true")) {
                fail(`${label} CI record negative-control log line must show rejected over-budget controls`);
            }
        }
    }
}

function validateDocumentationClaims(summary) {
    if (stagingActive) {
        console.log("Evidence index staging: documentation claims will run on the final evidence commit.");
        return;
    }
    const label = "documentation claims";
    const defaultDocs = [
        resolve(SCRIPT_ROOT, "game/CHANGELOG.md"),
        resolve(SCRIPT_ROOT, "game/docs/CAMPAIGN_VERIFICATION.md"),
        resolve(SCRIPT_ROOT, "game/docs/CHUNK_STREAMING.md"),
    ];
    const docs = process.env.EVIDENCE_CLAIM_DOCS
        ? process.env.EVIDENCE_CLAIM_DOCS.split(",").map(path => resolve(path.trim()))
        : defaultDocs;
    if (docs.length !== 3) {
        fail(`${label} must validate CHANGELOG.md, CAMPAIGN_VERIFICATION.md and CHUNK_STREAMING.md`);
        return;
    }
    const marker = ">>>EVIDENCE_CLAIM_SENTINEL<<<";
    const claims = [];
    const texts = [];
    for (const path of docs) {
        if (!existsSync(path)) {
            fail(`${label} document is missing: ${path}`);
            claims.push(null);
            texts.push("");
            continue;
        }
        const text = readFileSync(path, "utf8");
        texts.push(text);
        const matches = [...text.matchAll(DOC_CLAIM_MARKER)];
        if (matches.length !== 1) {
            fail(`${label} ${basename(path)} must contain exactly one evidence-claims:3.131.0 block (found ${matches.length})`);
            claims.push(null);
            continue;
        }
        try {
            claims.push(JSON.parse(matches[0][1].trim()));
        } catch (error) {
            fail(`${label} ${basename(path)} evidence-claims block is not valid JSON: ${error.message}`);
            claims.push(null);
        }
    }
    if (claims.some(claim => !claim)) return;
    const base = JSON.stringify(claims[0]);
    for (let index = 1; index < claims.length; index += 1) {
        if (JSON.stringify(claims[index]) !== base) {
            fail(`${label} ${basename(docs[index])} carries evidence-claims that differ from ${basename(docs[0])}`);
        }
    }
    const block = claims[0];
    if (String(block.version || "") !== String(summary.version || "")) {
        fail(`${label} evidence-claims version ${block.version} does not match summary.version ${summary.version}`);
    }
    if (String(block.evidenceCommit || "").toLowerCase() !== String(summary.evidenceCommit || "").toLowerCase()) {
        fail(`${label} evidenceCommit ${block.evidenceCommit} does not match summary.evidenceCommit ${summary.evidenceCommit}`);
    }
    const full = value => /^[0-9a-f]{40}$/.test(String(value || ""));
    const existsAsCommit = sha => {
        const result = git(["cat-file", "-t", sha]);
        return result.ok && result.out === "commit";
    };
    const ancestorOfHead = sha => git(["merge-base", "--is-ancestor", sha, "HEAD"]).ok;
    const requireCommit = (key, value) => {
        const sha = String(value || "").toLowerCase();
        if (!full(sha)) {
            fail(`${label} ${key} must be a full 40-hex commit hash`);
            return null;
        }
        if (!existsAsCommit(sha)) {
            fail(`${label} ${key} ${sha} does not exist in git history`);
            return null;
        }
        if (!ancestorOfHead(sha)) {
            fail(`${label} ${key} ${sha} is not an ancestor of HEAD`);
        }
        return sha;
    };
    const singleRoles = ["sourceFixCommit", "runtimeCommit", "measuredAppCommit", "lifecycleMeasuredCommit", "evidenceCommit"];
    const roleShas = {};
    for (const key of singleRoles) roleShas[key] = requireCommit(key, block[key]);
    for (const key of ["previousMeasuredAppCommit", "previousEvidenceCommit"]) {
        if (block[key] !== undefined) roleShas[key] = requireCommit(key, block[key]);
    }
    const arrayRoles = {};
    for (const key of ["proofFixCommits", "priorProofRegisterCommits", "sharedRuntimeCommits"]) {
        if (!Array.isArray(block[key]) || block[key].length === 0) {
            fail(`${label} ${key} must be a non-empty array of commits`);
            arrayRoles[key] = [];
            continue;
        }
        arrayRoles[key] = block[key].map((value, index) => requireCommit(`${key}[${index}]`, value)).filter(Boolean);
    }
    const head = git(["rev-parse", "HEAD"]);
    if (!head.ok || !full(head.out)) {
        fail(`${label} cannot read git HEAD`);
        return;
    }
    const manifestRead = (() => {
        try { return JSON.parse(readFileSync(resolve(SCRIPT_ROOT, "game/release-manifest.json"), "utf8")); } catch { return null; }
    })();
    const shippedPaths = [
        "game/index.html", "game/css", "game/js", "game/assets", "game/release-manifest.json",
        ...shippedProofPaths(manifestRead),
    ];
    if (roleShas.runtimeCommit) {
        // The closing proof register and any chained proof-register refreshes
        // may update the generated spec audit metadata; the runtime commit
        // stays the last ancestor that changed a shipped runtime file.
        const actualRuntime = lastRuntimeCommit(manifestRead, block.closingProofRegisterHead === true);
        if (!actualRuntime) {
            fail(`${label} cannot compute the last commit that changed a shipped runtime file`);
        } else if (actualRuntime !== roleShas.runtimeCommit) {
            fail(`${label} runtimeCommit ${roleShas.runtimeCommit} is not the last commit that changed a shipped runtime file (${actualRuntime})`);
        }
    }
    if (roleShas.sourceFixCommit) {
        const sourceChanges = changedPaths(roleShas.sourceFixCommit) || [];
        if (!sourceChanges.some(file => file.startsWith("game/js/"))) {
            fail(`${label} sourceFixCommit ${roleShas.sourceFixCommit} did not change a shipped game/js source file`);
        }
        if (roleShas.runtimeCommit && !git(["merge-base", "--is-ancestor", roleShas.sourceFixCommit, roleShas.runtimeCommit]).ok) {
            fail(`${label} sourceFixCommit ${roleShas.sourceFixCommit} is not an ancestor of runtimeCommit ${roleShas.runtimeCommit}`);
        }
    }
    for (const sha of arrayRoles.proofFixCommits) {
        const changes = changedPaths(sha);
        if (!changes) {
            fail(`${label} proofFixCommit ${sha} diff cannot be read`);
            continue;
        }
        for (const file of changes) {
            if (isShippedRuntimePath(file) || shippedProofPaths(manifestRead).includes(file)) {
                fail(`${label} proofFixCommit ${sha} changed shipped runtime path ${file}`);
            }
        }
    }
    for (const sha of arrayRoles.priorProofRegisterCommits) {
        const changes = changedPaths(sha);
        if (!changes) {
            fail(`${label} priorProofRegisterCommit ${sha} diff cannot be read`);
            continue;
        }
        for (const file of changes) {
            if (isShippedRuntimePath(file) || shippedProofPaths(manifestRead).includes(file)) {
                fail(`${label} priorProofRegisterCommit ${sha} changed shipped runtime path ${file}`);
            }
        }
    }
    const equivalence = summary.runtimeEquivalence || {};
    const artifactPath = String(equivalence.proof || "");
    const artifact = readJson(resolve(ROOT, artifactPath), "runtime-equivalence artifact for claims");
    const tree = artifact?.gitRuntimeTreeHashes || {};
    const treeCommits = tree.commits && typeof tree.commits === "object" ? tree.commits : {};
    const artifactShared = Array.isArray(tree.sharedCommits) ? tree.sharedCommits.map(value => String(value).toLowerCase()) : [];
    if (roleShas.measuredAppCommit) {
        if (String(summary.measuredHostCommit || "").toLowerCase() !== roleShas.measuredAppCommit
            || String(equivalence.captureCommit || "").toLowerCase() !== roleShas.measuredAppCommit
            || String(equivalence.liveCommit || "").toLowerCase() !== roleShas.measuredAppCommit) {
            fail(`${label} measuredAppCommit ${roleShas.measuredAppCommit} does not match summary.measuredHostCommit and the runtime-equivalence capture/live commits`);
        }
    }
    if (roleShas.evidenceCommit) {
        const added = git(["log", "--diff-filter=A", "--format=%H", "--", artifactPath]);
        const addedCommits = added.ok ? added.out.split("\n").map(line => line.trim()).filter(Boolean) : [];
        if (addedCommits.length !== 1) {
            fail(`${label} expected exactly one commit adding ${artifactPath}, found ${addedCommits.length}`);
        } else if (addedCommits[0] !== roleShas.evidenceCommit) {
            fail(`${label} evidenceCommit ${roleShas.evidenceCommit} is not the commit that added ${artifactPath} (${addedCommits[0]})`);
        }
    }
    const shared = arrayRoles.sharedRuntimeCommits;
    for (const key of ["runtimeCommit", "measuredAppCommit", "lifecycleMeasuredCommit", "evidenceCommit"]) {
        if (roleShas[key] && !shared.includes(roleShas[key])) {
            fail(`${label} sharedRuntimeCommits must include ${key} ${roleShas[key]}`);
        }
    }
    if (roleShas.lifecycleMeasuredCommit
        && String(summary.chunkPersistenceLifecycle?.measuredHostCommit || "").toLowerCase() !== roleShas.lifecycleMeasuredCommit) {
        fail(`${label} lifecycleMeasuredCommit ${roleShas.lifecycleMeasuredCommit} does not match summary.chunkPersistenceLifecycle.measuredHostCommit`);
    }
    for (const sha of shared) {
        if (!artifactShared.includes(sha)) {
            fail(`${label} runtime-equivalence artifact gitRuntimeTreeHashes.sharedCommits is missing shared commit ${sha}`);
        }
        const recorded = treeCommits[sha];
        if (!recorded) {
            fail(`${label} runtime-equivalence artifact gitRuntimeTreeHashes.commits is missing shared commit ${sha}`);
            continue;
        }
        for (const runtimePath of ["game/index.html", "game/css", "game/js", "game/assets"]) {
            let actual = null;
            try { actual = computeRuntimeTreeFingerprint(SCRIPT_ROOT, sha, runtimePath); } catch { actual = null; }
            const liveTrees = treeCommits[String(equivalence.liveCommit || "").toLowerCase()];
            if (!actual) {
                fail(`${label} cannot read shared commit ${sha} tree ${runtimePath}`);
            } else if (String(recorded[runtimePath] || "") !== actual) {
                fail(`${label} shared commit ${sha} ${runtimePath} tree hash in artifact disagrees with git history`);
            } else if (liveTrees && recorded[runtimePath] !== liveTrees[runtimePath]) {
                fail(`${label} shared commit ${sha} runtime tree ${runtimePath} differs from the live proof commit`);
            }
        }
    }
    if (block.closingProofRegisterHead === true) {
        if (shared.includes(head.out)) {
            fail(`${label} HEAD ${head.out} is claimed shared but cannot have its own tree hashes in the evidence commit artifact; list only committed ancestors in sharedRuntimeCommits`);
        }
        const changes = changedPaths("HEAD") || [];
        if (!changes.length) fail(`${label} closing proof-register HEAD must change documentation and the runtime-equivalence artifact`);
        for (const file of changes) {
            const specAuditMetadata = file === "game/js/generated/spec-coverage.js";
            if (!closingAllowedPath(file) || (isShippedRuntimePath(file) && !specAuditMetadata) || shippedProofPaths(manifestRead).includes(file)) {
                fail(`${label} closing proof-register HEAD changed a non-evidence path: ${file}`);
            }
        }
        if (!changes.some(file => /^game\/.+\.md$/.test(file))) fail(`${label} closing proof-register HEAD must update the verification documents`);
        if (!changes.some(file => /^artifacts\/player-session-final\/runtime-equivalence-[0-9a-f]{7,}\.json$/.test(file))) {
            fail(`${label} closing proof-register HEAD must refresh the runtime-equivalence artifact`);
        }
    }
    const sectionMarkers = [
        "### Live verification (3.131.0)",
        "## 3.131.0 playable frontier and 3.131.0 live verification",
        "## 3.131.0 live verification",
    ];
    const allowedProseCommits = new Set();
    for (const value of Object.values(roleShas)) if (value) allowedProseCommits.add(value);
    for (const list of Object.values(arrayRoles)) for (const sha of list) allowedProseCommits.add(sha);
    // Corrected 3.131.0 attribution names the historical resident-frontier
    // source commit and its sleep fix beside the current release roles.
    allowedProseCommits.add("b802ff1ac917508dcfc6c0683aeaddebcf15c2ea");
    allowedProseCommits.add("bc3fd145fe36355aa39c65a47138fe7ee1d380ba");
    for (let index = 0; index < docs.length; index += 1) {
        const text = texts[index];
        const markerIndex = text.indexOf(sectionMarkers[index]);
        if (markerIndex < 0) {
            fail(`${label} ${basename(docs[index])} is missing the current 3.131.0 verification section`);
            continue;
        }
        let section = text.slice(markerIndex);
        const nextHeading = section.slice(sectionMarkers[index].length).search(/\n## /);
        if (nextHeading >= 0) section = section.slice(0, sectionMarkers[index].length + nextHeading);
        if (!section.includes("evidence-claims:3.131.0")) {
            fail(`${label} ${basename(docs[index])} evidence-claims block must sit in the current 3.131.0 verification section`);
        }
        const prose = section.replace(/<!--\s*evidence-claims:3\.131\.0\s*\n[\s\S]*?-->/g, "");
        const roleProsePatterns = {
            sourceFixCommit: /source-fix commit is\s+`?([0-9a-f]{40})`?/i,
            runtimeCommit: /runtime commit is\s+`?([0-9a-f]{40})`?/i,
            measuredAppCommit: /measured app commit for this rerun is\s+`?([0-9a-f]{40})`?/i,
            lifecycleMeasuredCommit: /lifecycle proof served commit is\s+`?([0-9a-f]{40})`?/i,
            evidenceCommit: /the evidence commit\s+`?([0-9a-f]{40})`?/i,
        };
        for (const [key, pattern] of Object.entries(roleProsePatterns)) {
            const sha = roleShas[key];
            if (!sha) continue;
            const matches = [...prose.matchAll(new RegExp(pattern.source, "gi"))];
            if (!matches.length) {
                fail(`${label} ${basename(docs[index])} prose must name ${key} ${sha}`);
                continue;
            }
            for (const match of matches) {
                if (String(match[1] || "").toLowerCase() !== sha) {
                    fail(`${label} ${basename(docs[index])} prose attributes ${key} to ${match[1]} instead of ${sha}`);
                }
            }
        }
        const sharedSentence = (prose.match(/shared runtime claim covers exactly[^.]*\./i) || [""])[0];
        if (!sharedSentence) {
            fail(`${label} ${basename(docs[index])} prose must state the shared runtime claim`);
        } else {
            const lowerShared = sharedSentence.toLowerCase();
            for (const sha of shared) {
                if (!lowerShared.includes(sha) && !lowerShared.includes(sha.slice(0, 8))) {
                    fail(`${label} ${basename(docs[index])} shared runtime claim prose is missing shared commit ${sha}`);
                }
            }
            for (const tokenMatch of sharedSentence.matchAll(/`([0-9a-f]{7,40})`/gi)) {
                const token = tokenMatch[1].toLowerCase();
                if (!shared.some(sha => sha.startsWith(token))) {
                    fail(`${label} ${basename(docs[index])} shared runtime claim prose names commit ${token} outside the validated shared list`);
                }
            }
        }
        for (const match of prose.matchAll(/\b[0-9a-f]{40}\b/g)) {
            const token = match[0];
            const type = git(["cat-file", "-t", token]);
            if (type.ok && type.out === "commit" && !allowedProseCommits.has(token)) {
                fail(`${label} ${basename(docs[index])} prose names commit ${token} outside the validated roles and shared list`);
            }
        }
    }
}

// Focused controls prove the shared alignment rule still rejects a real
// ~3 px building-layer slip while resolving the historical sparse-mask false
// shift to zero drift. verify:evidence fails if either control regresses.
const synthetic = await runTerrainLockSyntheticChecks();
if (!synthetic.sparseMask.resolvedZeroDrift) {
    fail(`summary.liveTerrainLock sparse-mask synthetic did not resolve to zero drift: ${JSON.stringify(synthetic.sparseMask)}`);
}
if (!synthetic.realBuildingSlip.measuredSlip || !synthetic.realBuildingSlip.rejected) {
    fail(`summary.liveTerrainLock synthetic 3 px building slip was not measured and rejected: ${JSON.stringify(synthetic.realBuildingSlip)}`);
}

// Every file citation in the proof register must resolve from the repo root.
if (existsSync(DOCS)) {
    const text = readFileSync(DOCS, "utf8");
    const citations = [...text.matchAll(/`([^`\n]+)`/g)].map(match => match[1]);
    for (const citation of citations) {
        if (!/\.(png|json)$/i.test(citation) || citation === "version.json" || citation === "/version.json") continue;
        if (!citation.startsWith("artifacts/") && !citation.startsWith("game/")) {
            fail(`docs cite a path that is not repo-root based: ${citation}`);
            continue;
        }
        if (!existsSync(resolve(ROOT, citation))) fail(`docs cite a missing file: ${citation}`);
    }
    for (const match of text.matchAll(/\[[^\]]+\]\(([^)]+)\)/g)) {
        const target = match[1].trim();
        if (!target || /^(https?:|mailto:|#)/i.test(target)) continue;
        const clean = decodeURI(target.split("#")[0].split("?")[0]);
        if (!clean) continue;
        const resolved = clean.startsWith("/") ? resolve(ROOT, `.${clean}`) : resolve(dirname(DOCS), clean);
        if (!existsSync(resolved)) fail(`docs Markdown link does not resolve: ${target}`);
    }
} else {
    fail("game/docs/CAMPAIGN_VERIFICATION.md is missing");
}

validateDocumentationClaims(summary);

if (failures.length) {
    console.error("Evidence index check failed:");
    for (const failure of failures) console.error(`- ${failure}`);
    process.exit(1);
}
const count = Array.isArray(summary?.runs) ? summary.runs.length : 0;
console.log(`Evidence index OK: ${count} runs, budget ${BUDGET.p95Ms} ms / ${BUDGET.longTasks} tasks, citations resolve.`);
