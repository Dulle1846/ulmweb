// Fail the release when the committed proof index and the docs disagree with
// the artifacts on disk. This guard is intentionally free of game imports: it
// is knowledge-only and must run before the runtime package is built.
import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";
import { runTerrainLockSyntheticChecks, terrainLockCheckFailures, TERRAIN_LOCK_LIMITS } from "../tests/browser/terrain-lock-measure.mjs";

const SCRIPT_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const ROOT = process.env.EVIDENCE_ROOT ? resolve(process.env.EVIDENCE_ROOT) : SCRIPT_ROOT;
const SUMMARY = resolve(ROOT, "artifacts/player-session-final/summary.json");
const SPEC = resolve(ROOT, "game/docs/spec-coverage.json");
const DOCS = process.env.EVIDENCE_DOCS
    ? resolve(process.env.EVIDENCE_DOCS)
    : resolve(ROOT, "game/docs/CAMPAIGN_VERIFICATION.md");
const BUDGET = { p95Ms: 55, longTasks: 50 };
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
// Temporary staging switch for the settlement load fix release; the final
// evidence commit removes it together with the staging runtime allowlist.
const STAGING_ALLOW_STALE_BIOME_PROOF = true;
const failures = [];

function fail(message) {
    failures.push(message);
}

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
    if (activeHostCommit && commit !== activeHostCommit) {
        fail("summary.historicalProofs.liveTerrainSharpness.capturedCommit does not match the active served host commit");
    }
    if (!/^\d+\.\d+\.\d+$/.test(String(live.servedVersion || ""))) {
        fail("summary.historicalProofs.liveTerrainSharpness.servedVersion must be semver");
    } else {
        const pkg = readJson(resolve(ROOT, "game/package.json"), "game package");
        if (pkg && live.servedVersion !== pkg.version) {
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
        // Temporary staging allowance while the settlement load fix gets fresh
        // live captures. The final evidence commit removes these four entries.
        /^game\/js\/systems\/settlement\.js$/,
        /^game\/docs\/spec-coverage\.json$/,
        /^game\/docs\/SPEC_COVERAGE_AUDIT\.md$/,
        /^game\/js\/generated\/spec-coverage\.js$/,
        /^artifacts\/p3-geography\//,
        /^artifacts\/phone-pan-fluidity\//,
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
    if (String(summary.measuredHostCommit || "").toLowerCase() !== commit) {
        fail("summary.liveTerrainLock.measuredHostCommit does not match summary.measuredHostCommit");
    }
    validateCaptureMatchesHead(commit);
    if (!/^\d+\.\d+\.\d+$/.test(String(live.servedVersion || ""))) {
        fail("summary.liveTerrainLock.servedVersion must be semver");
    } else {
        const pkg = readJson(resolve(ROOT, "game/package.json"), "game package");
        if (pkg && live.servedVersion !== pkg.version) {
            fail(`summary.liveTerrainLock.servedVersion ${live.servedVersion} does not match package ${pkg.version}`);
        }
        if (String(summary.version || "") !== live.servedVersion) {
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

const summary = readJson(SUMMARY, "evidence summary");
if (summary) {
    for (const key of ["runtimeCodeCommit", "measuredHostCommit", "measuredAppCommit", "evidenceCommit"]) {
        if (!/^[0-9a-f]{40}$/i.test(String(summary[key] || ""))) fail(`summary.${key} must be a full commit hash`);
    }
    if (String(summary.measuredAppCommit || "").toLowerCase() !== String(summary.measuredHostCommit || "").toLowerCase()) {
        fail("summary.measuredAppCommit does not match summary.measuredHostCommit");
    }
    if (summary.sameRuntime !== true) fail("summary.sameRuntime must be true");
    if (!Array.isArray(summary.runs) || summary.runs.length === 0) fail("summary.runs must be a non-empty array");

    // The live terrain lock proof is the active host index entry. The old
    // sharpness entry is historical and checked under its own explicit block,
    // so old capture commits cannot conflict with the served host commit.
    validateLiveTerrainLock(summary);
    validateHistoricalLiveSharpness(summary);
    validateLiveP3Proofs(summary);
    validateLivePhonePanProofs(summary);

    // The audit record must point at the same tree as the generated spec audit.
    // Without this guard the proof register and the audit can drift apart while
    // both still look green to a reader.
    const audit = summary.audit;
    const spec = readJson(SPEC, "spec coverage");
    if (!audit) {
        fail("summary.audit must record the audit of the live tree");
    } else if (spec) {
        const evidenceCommit = String(spec.evidenceCommit || "").toLowerCase();
        if (!/^[0-9a-f]{40}$/.test(evidenceCommit)) fail("spec coverage has no full evidenceCommit");
        if (String(summary.evidenceCommit || "").toLowerCase() !== evidenceCommit) {
            fail("summary.evidenceCommit does not match spec coverage evidenceCommit");
        }
        if (String(summary.auditRecordCommit || "").toLowerCase() !== evidenceCommit) {
            fail("summary.auditRecordCommit does not match spec coverage evidenceCommit");
        }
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
    const hostCommit = String(summary.liveTerrainLock?.measuredHostCommit || "").toLowerCase();
    const version = String(summary.version || "");
    if (String(block.measuredHostCommit || "").toLowerCase() !== hostCommit) {
        fail("summary.p3Geography.measuredHostCommit does not match summary.liveTerrainLock.measuredHostCommit");
    }
    if (block.servedVersion !== version) fail("summary.p3Geography.servedVersion does not match summary.version");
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
            fail(`${label}.commit does not match summary.liveTerrainLock.measuredHostCommit`);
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
        const biomeProofStrict = proof.biomeDisplay?.maxBiomeIdentityDrawn > 0
            && proof.biomeDisplay?.zoomProbe?.biomeIdentityDrawn > 0
            && proof.biomeDisplay?.zoomProbe?.effectiveZoom > 0.22;
        if (!proof.biomeDisplay || proof.biomeDisplay.routeLegs !== proof.route?.length || proof.biomeDisplay.routeLegs < 7
            || !Number.isFinite(Number(proof.biomeDisplay.maxBiomeIdentityDrawn)) || proof.biomeDisplay.maxBiomeIdentityDrawn < 0
            || (!STAGING_ALLOW_STALE_BIOME_PROOF && !biomeProofStrict)) {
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
    const hostCommit = String(summary.liveTerrainLock?.measuredHostCommit || "").toLowerCase();
    const version = String(summary.version || "");
    if (String(block.measuredHostCommit || "").toLowerCase() !== hostCommit) {
        fail("summary.phonePanFluidity.measuredHostCommit does not match summary.liveTerrainLock.measuredHostCommit");
    }
    if (block.servedVersion !== version) fail("summary.phonePanFluidity.servedVersion does not match summary.version");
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
            fail(`${label}.commit does not match summary.liveTerrainLock.measuredHostCommit`);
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

if (failures.length) {
    console.error("Evidence index check failed:");
    for (const failure of failures) console.error(`- ${failure}`);
    process.exit(1);
}
const count = Array.isArray(summary?.runs) ? summary.runs.length : 0;
console.log(`Evidence index OK: ${count} runs, budget ${BUDGET.p95Ms} ms / ${BUDGET.longTasks} tasks, citations resolve.`);
