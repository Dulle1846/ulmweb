// One release record for every consumer. The live proofs, docs blocks, receipt
// and evidence test read this file; none of them may restate a version, commit,
// test count, matrix id or proof path on their own.
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const GAME_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
export const MANIFEST_PATH = resolve(GAME_ROOT, "release-manifest.json");
export const PROOF_IDS = ["desktop", "portrait"];
export const POINT_IDS = ["1.6.1", "1.6.2", "1.6.3", "1.6.4", "1.6.5", "1.6.6", "1.6.7", "1.6.8", "1.6.9", "1.6.10"];
export const RELEASE_FACTS_START = "<!-- release-facts:start -->";
export const RELEASE_FACTS_END = "<!-- release-facts:end -->";

function fail(message) {
    throw new Error(`Release manifest: ${message}`);
}

const isSha = value => /^[0-9a-f]{40}$/.test(String(value || ""));
const isId = value => /^\d+$/.test(String(value || ""));
const isCount = value => Number.isInteger(value) && value >= 0;
const isNumber = value => typeof value === "number" && Number.isFinite(value);

export function loadReleaseManifest(path = MANIFEST_PATH) {
    return JSON.parse(readFileSync(path, "utf8"));
}

export function validateReleaseManifest(manifest, { packageVersion, gameRoot = GAME_ROOT } = {}) {
    if (!manifest || typeof manifest !== "object") fail("the manifest must be an object.");
    if (manifest.schemaVersion !== 1) fail("schemaVersion must be 1.");
    if (manifest.app !== "kings-and-cards") fail("app must be kings-and-cards.");
    if (!/^\d+\.\d+\.\d+$/.test(String(manifest.version || ""))) fail("version must be semver.");
    if (packageVersion && manifest.version !== packageVersion) fail("version does not match package.json.");
    if (typeof manifest.finalized !== "boolean") fail("finalized must be boolean.");
    if (manifest.branch !== "ulmweb-branch") fail("branch must be ulmweb-branch.");
    if (manifest.productionUrl !== "https://kings-and-cards.pages.dev") fail("productionUrl is not canonical.");
    if (!/^[^/]+\/[^/]+$/.test(String(manifest.repository || ""))) fail("repository must be owner/name.");
    if (!/^https:\/\/github\.com$/.test(String(manifest.serverUrl || ""))) fail("serverUrl must be github.com.");

    if (!manifest.proofs || typeof manifest.proofs !== "object") fail("proofs are missing.");
    const proofKeys = Object.keys(manifest.proofs).sort();
    if (JSON.stringify(proofKeys) !== JSON.stringify([...PROOF_IDS].sort())) {
        fail(`proofs must be exactly ${PROOF_IDS.join(" and ")}.`);
    }
    for (const id of PROOF_IDS) {
        const proof = manifest.proofs[id];
        if (!proof || typeof proof !== "object") fail(`${id} proof is missing.`);
        if (!Number.isInteger(proof.viewport?.width) || !Number.isInteger(proof.viewport?.height)) {
            fail(`${id} proof has no viewport.`);
        }
        if (!proof.path?.startsWith("docs/terrain-reference/") || !proof.path.endsWith(".json")) {
            fail(`${id} proof JSON path is not under docs/terrain-reference/.`);
        }
        if (!proof.sheet?.startsWith("docs/terrain-reference/") || !proof.sheet.endsWith(".png")) {
            fail(`${id} proof sheet path is not under docs/terrain-reference/.`);
        }
        if (!proof.livePath?.startsWith("/proofs/") || !proof.livePath.endsWith(".json")) fail(`${id} live JSON path is invalid.`);
        if (!proof.liveSheet?.startsWith("/proofs/") || !proof.liveSheet.endsWith(".png")) fail(`${id} live sheet path is invalid.`);
        if (proof.frames !== 60) fail(`${id} proof must record 60 frames.`);
        if (!Array.isArray(proof.p95) || proof.p95.length !== 3 || !proof.p95.every(value => isNumber(value) && value > 0 && value <= 33)) {
            fail(`${id} proof p95 must contain three values inside the 33 ms budget.`);
        }
        for (const relative of [proof.path, proof.sheet]) {
            try {
                readFileSync(resolve(gameRoot, relative));
            } catch {
                fail(`${id} proof artifact is missing: ${relative}`);
            }
        }
    }

    if (!manifest.points || typeof manifest.points !== "object") fail("points are missing.");
    if (JSON.stringify(Object.keys(manifest.points).sort()) !== JSON.stringify([...POINT_IDS].sort())) {
        fail("points must name exactly 1.6.1 through 1.6.10.");
    }
    for (const id of POINT_IDS) {
        const frames = manifest.points[id];
        if (!Array.isArray(frames) || frames.length === 0) fail(`${id} has no proving frames.`);
        if (!frames.every(frame => typeof frame === "string" && frame.length > 0)) fail(`${id} has an invalid frame key.`);
        if (new Set(frames).size !== frames.length) fail(`${id} repeats a frame.`);
    }

    if (!manifest.finalized) {
        if (manifest.runtime !== null) fail("an unfinalized manifest must not claim runtime facts.");
        return manifest;
    }

    const runtime = manifest.runtime;
    if (!runtime || typeof runtime !== "object") fail("a finalized manifest needs runtime facts.");
    if (!isSha(runtime.commit)) fail("runtime.commit must be a full SHA.");
    if (!isId(runtime.deployRunId) || String(runtime.deployRunAttempt) !== "1") fail("runtime deploy run is invalid.");
    if (!isId(runtime.matrixRunId) || String(runtime.matrixRunAttempt) !== "1") fail("runtime matrix run is invalid.");
    if (!runtime.tests || typeof runtime.tests !== "object") fail("runtime tests are missing.");
    for (const field of ["tests", "pass", "fail", "skipped", "cancelled", "todo"]) {
        if (!isCount(runtime.tests[field])) fail(`runtime.tests.${field} is not a count.`);
    }
    if (runtime.tests.tests <= 0 || runtime.tests.pass !== runtime.tests.tests) fail("runtime tests are not green.");
    if (runtime.tests.fail || runtime.tests.skipped || runtime.tests.cancelled || runtime.tests.todo) {
        fail("runtime tests must have no fail, skipped, cancelled or todo entries.");
    }

    for (const id of PROOF_IDS) {
        const proofPath = resolve(gameRoot, manifest.proofs[id].path);
        const proof = JSON.parse(readFileSync(proofPath, "utf8"));
        if (proof.source?.mode !== "deployed") fail(`${id} proof was not captured from a deployed origin.`);
        if (proof.source?.url !== manifest.productionUrl) fail(`${id} proof origin does not match productionUrl.`);
        if (proof.source?.version?.version !== manifest.version) fail(`${id} proof version does not match the manifest.`);
        if (proof.source?.version?.commit !== runtime.commit) fail(`${id} proof commit does not match the runtime commit.`);
        if (proof.viewport?.width !== manifest.proofs[id].viewport.width
            || proof.viewport?.height !== manifest.proofs[id].viewport.height) {
            fail(`${id} proof viewport does not match the manifest.`);
        }
    }
    return manifest;
}

export function renderReleaseFacts(manifest) {
    if (!manifest.finalized) {
        return "_This build is not a finalized release, so these facts stay provisional. `release-manifest.json` is written by hand, not by a script, and a finalized record also needs its two optical proofs captured from this exact version; until then this page describes the branch head, not a release._";
    }
    const runtime = manifest.runtime;
    const testLine = `${runtime.tests.pass}/${runtime.tests.tests} passed`;
    const commitUrl = `${manifest.serverUrl}/${manifest.repository}/commit/${runtime.commit}`;
    const deployUrl = `${manifest.serverUrl}/${manifest.repository}/actions/runs/${runtime.deployRunId}`;
    const matrixUrl = `${manifest.serverUrl}/${manifest.repository}/actions/runs/${runtime.matrixRunId}`;
    const proofs = PROOF_IDS.map(id => {
        const proof = manifest.proofs[id];
        const label = `${proof.viewport.width}×${proof.viewport.height}`;
        return `| ${id} ${label} | ${proof.frames} frames · p95 ${proof.p95.join(" / ")} ms | [JSON](/${proof.livePath.replace(/^\//, "")}) · [sheet](/${proof.liveSheet.replace(/^\//, "")}) |`;
    }).join("\n");
    return [
        "**Release facts (generated from `release-manifest.json`):**",
        "",
        `**Version:** \`${manifest.version}\` · **runtime commit:** [\`${runtime.commit.slice(0, 7)}\`](${commitUrl}) · **full suite:** ${testLine}`,
        "",
        `**Runtime deploy:** [run ${runtime.deployRunId}](${deployUrl}) attempt ${runtime.deployRunAttempt} · **full browser matrix:** [run ${runtime.matrixRunId}](${matrixUrl}) attempt ${runtime.matrixRunAttempt}`,
        "",
        "| Proof viewport | Coverage | Artifacts |",
        "|---|---|---|",
        proofs,
        "",
        "`/version.json` is authoritative for the live docs/test head; `release-manifest.json` is the single source for version, proven runtime commit, test count, deploy/matrix identities and both proofs. The runtime deploy above is the deployment that first shipped this runtime; a later docs/test-head deployment serves the same runtime and is identified by the live receipt.",
    ].join("\n");
}

export function extractReleaseFacts(markdown) {
    const start = markdown.indexOf(RELEASE_FACTS_START);
    const end = markdown.indexOf(RELEASE_FACTS_END);
    if (start < 0 || end < start) return null;
    return markdown.slice(start + RELEASE_FACTS_START.length, end).trim();
}
