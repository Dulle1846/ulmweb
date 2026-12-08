// Shared validation for the deploy-time and served deployment receipt. Both
// the pre-upload package and the live response must satisfy exactly the same
// identity, count, gate and link checks.
import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";

import { TEST_SUMMARY_FIELDS, validateTestSummary } from "./suite-summary.mjs";

export const DEFAULT_PRODUCTION_URL = "https://kings-and-cards.pages.dev";

function assert(condition, message) {
    if (!condition) throw new Error(`Deployment receipt: ${message}`);
}

const isCount = value => Number.isInteger(value) && value >= 0;

export function normalizeProductionUrl(value = DEFAULT_PRODUCTION_URL) {
    return String(value).replace(/\/+$/, "");
}

export function verifyDeploymentReceipt({
    receipt,
    marker,
    summary,
    expectedCommit,
    expectedVersion,
    expectedServerUrl,
    expectedRepository,
    expectedRunId,
    expectedReleaseManifest = null,
    productionUrl = DEFAULT_PRODUCTION_URL
}) {
    assert(receipt && typeof receipt === "object", "the receipt must be a JSON object.");
    assert(/^[0-9a-f]{40}$/.test(String(expectedCommit || "")), "the expected commit must be a full SHA.");
    assert(receipt.schemaVersion === 2, "schemaVersion must be 2.");
    assert(receipt.result === "success", "the overall result must be success.");
    assert(receipt.commit === expectedCommit, "the receipt commit does not match the deployed commit.");
    assert(marker && typeof marker === "object", "version.json is missing.");
    assert(marker.commit === expectedCommit, "version.json commit does not match the deployed commit.");
    assert(receipt.version === marker.version, "the receipt version does not match version.json.");
    if (expectedVersion) {
        assert(receipt.version === expectedVersion, "the receipt version does not match the expected package version.");
        assert(marker.version === expectedVersion, "version.json does not match the expected package version.");
    }
    assert(typeof receipt.branch === "string" && receipt.branch.length > 0, "the receipt needs a branch.");
    assert(!Number.isNaN(Date.parse(receipt.builtAt)), "the receipt needs a valid builtAt timestamp.");
    assert(!Number.isNaN(Date.parse(receipt.deploymentStartedAt)), "the receipt needs a valid deploymentStartedAt timestamp.");

    const ci = receipt.ci;
    assert(ci && typeof ci === "object", "the receipt needs CI provenance.");
    assert(ci.headSha === expectedCommit, "the receipt CI head SHA does not match the deployment.");
    assert(ci.provider === "github-actions", "the receipt CI provider must be github-actions.");
    assert(typeof ci.serverUrl === "string" && /^https:\/\/[^/]+$/.test(ci.serverUrl), "the receipt needs a CI server URL.");
    assert(/^[^/]+\/[^/]+$/.test(String(ci.repository || "")), "the receipt needs an owner/repository.");
    assert(typeof ci.workflow === "string" && ci.workflow.length > 0, "the receipt needs the CI workflow name.");
    assert(/^\d+$/.test(String(ci.runId || "")), "the receipt needs a numeric CI run id.");
    if (expectedServerUrl) {
        assert(ci.serverUrl === normalizeProductionUrl(expectedServerUrl), "the receipt CI server does not match the expected server.");
    }
    if (expectedRepository) {
        assert(ci.repository === expectedRepository, "the receipt CI repository does not match the expected repository.");
    }
    if (expectedRunId) {
        assert(String(ci.runId) === String(expectedRunId), "the receipt CI run id does not match the expected run.");
    }
    assert(/^\d+$/.test(String(ci.runAttempt || "")), "the receipt needs a numeric CI run attempt.");
    const runUrl = `${ci.serverUrl}/${ci.repository}/actions/runs/${ci.runId}`;
    const checksUrl = `${ci.serverUrl}/${ci.repository}/commit/${expectedCommit}/checks`;
    assert(ci.runUrl === runUrl, "the receipt CI run link does not match its run provenance.");
    assert(ci.checksUrl === checksUrl, "the receipt needs an exact same-SHA checks link.");

    const suite = receipt.fullSuite;
    assert(suite && typeof suite === "object", "the receipt needs a full-suite result.");
    assert(suite.command === "npm test", "the full suite must be npm test.");
    assert(suite.result === "passed", "the full suite must be green.");
    for (const field of TEST_SUMMARY_FIELDS) {
        assert(isCount(suite[field]), `the full suite has no valid ${field} count.`);
    }
    assert(suite.tests > 0, "the full suite needs a positive test count.");
    assert(suite.pass > 0, "the full suite needs a positive pass count.");
    assert(suite.fail === 0, "the full suite has failures.");
    assert(suite.cancelled === 0, "the full suite has cancelled tests.");
    assert(suite.todo === 0, "the full suite has todo tests.");
    const accounted = suite.pass + suite.fail + suite.skipped + suite.cancelled + suite.todo;
    assert(accounted === suite.tests, "the full suite counts do not account for every test.");

    if (summary) {
        validateTestSummary(summary);
        for (const field of TEST_SUMMARY_FIELDS) {
            assert(suite[field] === summary[field],
                `the receipt ${field} count does not match the captured test summary.`);
        }
    }

    assert(receipt.browserE2E && typeof receipt.browserE2E === "object", "the receipt needs the browser E2E result.");
    assert(receipt.browserE2E.result === "passed", "the browser E2E gate is not green.");
    assert(receipt.browserE2E.command === "npm run test:e2e", "the browser E2E command must be npm run test:e2e.");
    assert(typeof receipt.browserE2E.scope === "string" && receipt.browserE2E.scope.length > 0, "the browser E2E scope must be explicit.");
    assert(typeof receipt.browserE2E.job === "string" && receipt.browserE2E.job.length > 0, "the browser E2E job must be named.");
    assert(receipt.fullSuite.runUrl === runUrl, "the full-suite link does not match the deploy run.");

    const matrix = receipt.fullMatrix;
    assert(matrix && typeof matrix === "object", "the receipt needs the full browser matrix result.");
    assert(matrix.command === "Game Browser E2E workflow", "the full matrix command must be the Game Browser E2E workflow.");
    assert(matrix.headSha === expectedCommit, "the full matrix deployment head SHA does not match the deployment.");
    // Older schema-2 receipts proved the deployed head itself. New ones may
    // prove an ancestor and must say so explicitly.
    const runtimeHeadSha = matrix.runtimeHeadSha || matrix.headSha;
    assert(/^[0-9a-f]{40}$/.test(String(runtimeHeadSha || "")), "the full matrix runtime head SHA must be a full SHA.");
    if (matrix.result !== "passed") {
        throw new Error("Deployment receipt: the full browser matrix is not green.");
    }
    assert(typeof matrix.workflow === "string" && matrix.workflow.length > 0, "the passed full matrix needs a workflow name.");
    assert(/^\d+$/.test(String(matrix.runId || "")), "the passed full matrix needs a numeric run id.");
    assert(/^\d+$/.test(String(matrix.runAttempt || "")), "the passed full matrix needs a numeric run attempt.");
    assert(String(matrix.runAttempt) === "1", "the passed full matrix must be a first-attempt run.");
    assert(matrix.runUrl === `${ci.serverUrl}/${ci.repository}/actions/runs/${matrix.runId}`,
        "the full matrix link does not match its run provenance.");
    // New receipts link the standalone browser gate; receipts written before
    // the gate moved out of this workflow linked this deploy run. Accept both
    // authenticated shapes so a queued older receipt still verifies.
    assert(receipt.browserE2E.runUrl === matrix.runUrl || receipt.browserE2E.runUrl === runUrl,
        "the browser E2E link does not match an authenticated browser run.");
    assert(matrix.checksUrl === `${ci.serverUrl}/${ci.repository}/commit/${runtimeHeadSha}/checks`,
        "the full matrix needs the exact runtime-head checks link.");
    assert(String(matrix.runId) !== String(ci.runId), "the full matrix must be a separate workflow run.");

    if (receipt.releaseManifest) {
        const release = receipt.releaseManifest;
        assert(release.schemaVersion === 1 && release.finalized === true,
            "the served release manifest record is not a finalized schema-1 record.");
        assert(release.version === receipt.version, "the release manifest version does not match the receipt.");
        assert(release.commit === runtimeHeadSha, "the release manifest commit does not match the proved runtime.");
        for (const field of TEST_SUMMARY_FIELDS) {
            assert(release.tests && release.tests[field] === suite[field],
                `the release manifest ${field} count does not match the receipt.`);
        }
        assert(String(release.matrix?.runId) === String(matrix.runId),
            "the release manifest matrix run does not match the receipt.");
        assert(String(release.matrix?.runAttempt) === String(matrix.runAttempt),
            "the release manifest matrix attempt does not match the receipt.");
        assert(release.proofs && Object.keys(release.proofs).length === 2,
            "the release manifest record must carry both viewport proofs.");
        for (const proof of Object.values(release.proofs)) {
            assert(proof.frames === 60, "a release proof must record 60 frames.");
            assert(Array.isArray(proof.p95) && proof.p95.length === 3,
                "a release proof must carry three p95 readings.");
            assert(String(proof.path || "").startsWith("/proofs/") && String(proof.sheet || "").startsWith("/proofs/"),
                "a release proof must link served proof artifacts.");
        }
    }
    if (expectedReleaseManifest?.finalized) {
        assert(receipt.releaseManifest, "the finalized release manifest is not represented in the receipt.");
        assert(expectedReleaseManifest.version === receipt.releaseManifest.version,
            "the finalized manifest version does not match the receipt.");
        assert(expectedReleaseManifest.runtime.commit === receipt.releaseManifest.commit,
            "the finalized manifest commit does not match the receipt.");
    }

    const base = normalizeProductionUrl(productionUrl);
    assert(receipt.live && receipt.live.versionUrl === `${base}/version.json`,
        "the live version URL does not name the canonical origin.");
    assert(receipt.live.receiptUrl === `${base}/deployment-receipt.json`,
        "the live receipt URL does not name the canonical origin.");
    return receipt;
}

export function parseJson(text, name) {
    try {
        return JSON.parse(text);
    } catch {
        throw new Error(`Deployment receipt: ${name} is not valid JSON.`);
    }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    const [receiptPath, markerPath] = process.argv.slice(2);
    if (!receiptPath || !markerPath) {
        console.error("Usage: node scripts/verify-deployment-receipt.mjs <receipt.json> <version.json>");
        process.exit(1);
    }
    try {
        const receipt = parseJson(await readFile(receiptPath, "utf8"), "the receipt");
        const marker = parseJson(await readFile(markerPath, "utf8"), "version.json");
        const summary = process.env.FULL_TEST_SUMMARY
            ? parseJson(await readFile(process.env.FULL_TEST_SUMMARY, "utf8"), "the test summary")
            : undefined;
        const expectedReleaseManifest = process.env.RELEASE_MANIFEST
            ? parseJson(await readFile(process.env.RELEASE_MANIFEST, "utf8"), "the release manifest")
            : null;
        verifyDeploymentReceipt({
            receipt,
            marker,
            summary,
            expectedCommit: String(process.env.GITHUB_SHA || "").trim(),
            expectedVersion: process.env.EXPECTED_VERSION,
            expectedServerUrl: process.env.GITHUB_SERVER_URL,
            expectedRepository: process.env.GITHUB_REPOSITORY,
            expectedRunId: process.env.GITHUB_RUN_ID,
            expectedReleaseManifest,
            productionUrl: process.env.PRODUCTION_URL,
        });
        console.log(`Receipt verified for ${receipt.version} at ${receipt.commit}: ${receipt.fullSuite.pass}/${receipt.fullSuite.tests} tests, browser E2E ${receipt.browserE2E.result}, full matrix ${receipt.fullMatrix.result}`);
    } catch (error) {
        console.error(error?.message || error);
        process.exit(1);
    }
}
