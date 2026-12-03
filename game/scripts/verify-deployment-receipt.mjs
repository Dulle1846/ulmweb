// Shared validation for the deploy-time and served deployment receipt. Both
// the pre-upload package and the live response must satisfy exactly the same
// identity, count, gate and link checks.
import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";

const DEFAULT_PRODUCTION_URL = "https://kings-and-cards.pages.dev";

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
    productionUrl = DEFAULT_PRODUCTION_URL
}) {
    assert(receipt && typeof receipt === "object", "the receipt must be a JSON object.");
    assert(/^[0-9a-f]{40}$/.test(String(expectedCommit || "")), "the expected commit must be a full SHA.");
    assert(receipt.schemaVersion === 1, "schemaVersion must be 1.");
    assert(receipt.result === "success", "the overall result must be success.");
    assert(receipt.commit === expectedCommit, "the receipt commit does not match the deployed commit.");
    assert(marker && typeof marker === "object", "version.json is missing.");
    assert(marker.commit === expectedCommit, "version.json commit does not match the deployed commit.");
    assert(receipt.version === marker.version, "the receipt version does not match version.json.");
    assert(typeof receipt.branch === "string" && receipt.branch.length > 0, "the receipt needs a branch.");
    assert(!Number.isNaN(Date.parse(receipt.builtAt)), "the receipt needs a valid builtAt timestamp.");
    assert(!Number.isNaN(Date.parse(receipt.deploymentStartedAt)), "the receipt needs a valid deploymentStartedAt timestamp.");

    assert(receipt.ci && typeof receipt.ci === "object", "the receipt needs CI provenance.");
    assert(receipt.ci.headSha === expectedCommit, "the receipt CI head SHA does not match the deployment.");
    assert(typeof receipt.ci.runUrl === "string" && receipt.ci.runUrl.startsWith("https://"), "the receipt needs a CI run link.");
    assert(typeof receipt.ci.checksUrl === "string" && receipt.ci.checksUrl.includes(expectedCommit), "the receipt needs a same-SHA checks link.");

    const suite = receipt.fullSuite;
    assert(suite && typeof suite === "object", "the receipt needs a full-suite result.");
    assert(suite.command === "npm test", "the full suite must be npm test.");
    assert(suite.result === "passed", "the full suite must be green.");
    assert(isCount(suite.tests) && suite.tests > 0, "the full suite needs a positive test count.");
    assert(isCount(suite.pass) && suite.pass > 0, "the full suite needs a positive pass count.");
    assert(suite.fail === 0, "the full suite has failures.");
    assert(isCount(suite.skipped), "the full suite needs a skipped count.");
    assert(suite.pass + suite.skipped <= suite.tests, "passing and skipped tests exceed the total.");

    if (summary) {
        assert(summary.result === "passed" && summary.fail === 0, "the captured test summary is not green.");
        assert(suite.tests === summary.tests, "the receipt total does not match the captured test summary.");
        assert(suite.pass === summary.pass, "the receipt pass count does not match the captured test summary.");
        assert(suite.fail === summary.fail, "the receipt fail count does not match the captured test summary.");
        assert(suite.skipped === summary.skipped, "the receipt skipped count does not match the captured test summary.");
    }

    assert(receipt.browserE2E && typeof receipt.browserE2E === "object", "the receipt needs the browser E2E result.");
    assert(receipt.browserE2E.result === "passed", "the browser E2E gate is not green.");
    assert(receipt.browserE2E.command === "npm run test:e2e", "the browser E2E command must be npm run test:e2e.");
    assert(typeof receipt.browserE2E.scope === "string" && receipt.browserE2E.scope.length > 0, "the browser E2E scope must be explicit.");
    assert(receipt.fullMatrix && receipt.fullMatrix.result === "not-measured",
        "the receipt must not claim the separate concurrent browser matrix.");

    const base = normalizeProductionUrl(productionUrl);
    assert(receipt.live && receipt.live.versionUrl === `${base}/version.json`,
        "the live version URL does not name the canonical origin.");
    assert(receipt.live.receiptUrl === `${base}/deployment-receipt.json`,
        "the live receipt URL does not name the canonical origin.");
    assert(typeof receipt.fullSuite.runUrl === "string" && receipt.fullSuite.runUrl.startsWith("https://"),
        "the full-suite result needs a CI link.");
    assert(typeof receipt.browserE2E.runUrl === "string" && receipt.browserE2E.runUrl.startsWith("https://"),
        "the browser E2E result needs a CI link.");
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
        verifyDeploymentReceipt({
            receipt,
            marker,
            summary,
            expectedCommit: String(process.env.GITHUB_SHA || "").trim(),
            productionUrl: process.env.PRODUCTION_URL,
        });
        console.log(`Receipt verified for ${receipt.version} at ${receipt.commit}: ${receipt.fullSuite.pass}/${receipt.fullSuite.tests} tests, browser E2E ${receipt.browserE2E.result}`);
    } catch (error) {
        console.error(error?.message || error);
        process.exit(1);
    }
}
