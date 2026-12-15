// Fail the release when the committed proof index and the docs disagree with
// the artifacts on disk. This guard is intentionally free of game imports: it
// is knowledge-only and must run before the runtime package is built.
import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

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

function validateLiveTerrainProof(summary) {
    const live = summary.liveTerrainProof;
    if (!live || typeof live !== "object") {
        fail("summary.liveTerrainProof is missing");
        return;
    }
    const commit = String(live.measuredHostCommit || "").toLowerCase();
    if (!/^[0-9a-f]{40}$/.test(commit)) {
        fail("summary.liveTerrainProof.measuredHostCommit must be a full commit hash");
    } else if (STALE_LIVE_COMMITS.has(commit)) {
        fail(`summary.liveTerrainProof.measuredHostCommit names a stale live proof commit ${commit}`);
    }
    const runtimeCommit = String(live.runtimeCommit || "").toLowerCase();
    if (!/^[0-9a-f]{40}$/.test(runtimeCommit)) {
        fail("summary.liveTerrainProof.runtimeCommit must be a full commit hash");
    } else if (STALE_LIVE_COMMITS.has(runtimeCommit)) {
        fail(`summary.liveTerrainProof.runtimeCommit names a stale commit ${runtimeCommit}`);
    } else if (runtimeCommit !== commit) {
        fail("summary.liveTerrainProof.runtimeCommit must match measuredHostCommit");
    }
    // The index names one live host commit. A proof from another commit cannot
    // satisfy an index whose runtimeCommit points somewhere else.
    if (String(summary.runtimeCommit || "").toLowerCase() !== commit) {
        fail("summary.runtimeCommit does not match summary.liveTerrainProof.measuredHostCommit");
    }
    if (!/^\d+\.\d+\.\d+$/.test(String(live.servedVersion || ""))) {
        fail("summary.liveTerrainProof.servedVersion must be semver");
    } else {
        const pkg = readJson(resolve(ROOT, "game/package.json"), "game package");
        if (pkg && live.servedVersion !== pkg.version) {
            fail(`summary.liveTerrainProof.servedVersion ${live.servedVersion} does not match package ${pkg.version}`);
        }
    }
    const closeSite = live.closeSite;
    if (!closeSite || typeof closeSite !== "object") {
        fail("summary.liveTerrainProof.closeSite is missing");
    } else {
        for (const key of ["seed", "x", "y", "dayOfYear"]) {
            if (!Number.isFinite(Number(closeSite[key]))) {
                fail(`summary.liveTerrainProof.closeSite.${key} must be a number`);
            }
        }
        if (!(Number(closeSite.reef) > 0.46 && Number(closeSite.sandbank) > 0.48
            && Number(closeSite.ice) > 0.15 && Number(closeSite.detailRoll) < 0.22)) {
            fail("summary.liveTerrainProof.closeSite does not carry reef, sandbank and ice");
        }
    }
    for (const side of ["canonical", "mirror"]) {
        const label = `summary.liveTerrainProof.${side}`;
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
            fail(`${label}.commit does not match summary.liveTerrainProof.measuredHostCommit`);
        }
        if (entry.version !== live.servedVersion) {
            fail(`${label}.version does not match summary.liveTerrainProof.servedVersion`);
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
                fail(`${closeLabel} target does not match summary.liveTerrainProof.closeSite`);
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
        fail("summary.liveTerrainProof canonical and mirror commits do not match");
    }
    if (live.canonical?.version && live.mirror?.version && live.canonical.version !== live.mirror.version) {
        fail("summary.liveTerrainProof canonical and mirror versions do not match");
    }
}

const summary = readJson(SUMMARY, "evidence summary");
if (summary) {
    for (const key of ["runtimeCommit", "measuredAppCommit", "evidenceCommit"]) {
        if (!/^[0-9a-f]{7,40}$/i.test(String(summary[key] || ""))) fail(`summary.${key} must be a commit hash`);
    }
    if (summary.sameRuntime !== true) fail("summary.sameRuntime must be true");
    if (!Array.isArray(summary.runs) || summary.runs.length === 0) fail("summary.runs must be a non-empty array");

    // The live terrain proof is a first-class index entry. It must exist, name
    // real artifacts for both hosts and match the commit/version the proofs
    // recorded; an old capture directory cannot silently satisfy it.
    validateLiveTerrainProof(summary);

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
