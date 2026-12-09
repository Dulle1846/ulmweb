// Fail the release when the committed proof index and the docs disagree with
// the artifacts on disk. This guard is intentionally free of game imports: it
// is knowledge-only and must run before the runtime package is built.
import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const SCRIPT_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const ROOT = process.env.EVIDENCE_ROOT ? resolve(process.env.EVIDENCE_ROOT) : SCRIPT_ROOT;
const SUMMARY = resolve(ROOT, "artifacts/player-session-final/summary.json");
const DOCS = process.env.EVIDENCE_DOCS
    ? resolve(process.env.EVIDENCE_DOCS)
    : resolve(ROOT, "game/docs/CAMPAIGN_VERIFICATION.md");
const BUDGET = { p95Ms: 55, longTasks: 50 };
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

const summary = readJson(SUMMARY, "evidence summary");
if (summary) {
    for (const key of ["runtimeCommit", "measuredAppCommit", "evidenceCommit"]) {
        if (!/^[0-9a-f]{7,40}$/i.test(String(summary[key] || ""))) fail(`summary.${key} must be a commit hash`);
    }
    if (summary.sameRuntime !== true) fail("summary.sameRuntime must be true");
    if (!Array.isArray(summary.runs) || summary.runs.length === 0) fail("summary.runs must be a non-empty array");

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
        if (run.detailProfile === "default") {
            for (const file of ["03b-trade-history-600x900.png", "03c-trade-note-1-600x900.png", "03c-trade-note-3-600x900.png"]) {
                requireFile(resolve(dir, file), `${label}.${file}`);
            }
        }

        const action = readJson(actionPath, `${label} action window`);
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
