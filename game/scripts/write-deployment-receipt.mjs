// Write the public deployment receipt into the exact runtime package that is
// about to be uploaded. The receipt is generated from the deploy run's commit,
// the captured full-suite counts and the already-green browser-proof job, so
// it can never describe a different commit than version.json in the same
// package. The live files are the authoritative exact-SHA release record.
import { readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";

const runtimeDir = resolve(process.env.RUNTIME_DIR || "artifacts/kings-and-cards-deploy/public");
const summaryPath = resolve(process.env.FULL_TEST_SUMMARY || "");
const productionUrl = String(process.env.PRODUCTION_URL || "https://kings-and-cards.pages.dev").replace(/\/+$/, "");
const commit = String(process.env.GITHUB_SHA || "").trim().toLowerCase();
const repository = String(process.env.GITHUB_REPOSITORY || "").trim();
const serverUrl = String(process.env.GITHUB_SERVER_URL || "https://github.com").replace(/\/+$/, "");
const runId = String(process.env.GITHUB_RUN_ID || "").trim();
const runAttempt = String(process.env.GITHUB_RUN_ATTEMPT || "").trim();
const workflow = String(process.env.GITHUB_WORKFLOW || "").trim();
const browserE2eResult = String(process.env.BROWSER_E2E_RESULT || "").trim().toLowerCase();
const browserE2eJob = String(process.env.BROWSER_E2E_JOB || "Browser gameplay and Grove Atelier proof").trim();

function fail(message) {
    console.error(`Deployment receipt: ${message}`);
    process.exit(1);
}

if (!commit || !/^[0-9a-f]{40}$/.test(commit)) fail("GITHUB_SHA must be the full 40-character commit SHA.");
if (!repository || !repository.includes("/")) fail("GITHUB_REPOSITORY must be owner/repository.");
if (!runId) fail("GITHUB_RUN_ID is required.");
if (!summaryPath || !process.env.FULL_TEST_SUMMARY) fail("FULL_TEST_SUMMARY must point at the captured npm test summary.");
if (browserE2eResult !== "success") fail(`the gating browser E2E job must have succeeded, got '${browserE2eResult || "unset"}'.`);

let marker;
let summary;
try {
    marker = JSON.parse(await readFile(join(runtimeDir, "version.json"), "utf8"));
    summary = JSON.parse(await readFile(summaryPath, "utf8"));
} catch (error) {
    fail(`could not read the version marker or test summary: ${error?.message || error}`);
}

if (String(marker.commit || "").toLowerCase() !== commit) {
    fail(`version.json commit ${marker.commit} does not match the deploy commit ${commit}.`);
}
if (!marker.version || typeof marker.version !== "string") fail("version.json has no version.");
if (!marker.builtAt || Number.isNaN(Date.parse(marker.builtAt))) fail("version.json has no valid builtAt timestamp.");
if (summary.result !== "passed" || !Number.isInteger(summary.pass) || summary.pass < 1) {
    fail("the full-suite summary is not a passed result with a positive test count.");
}
if (summary.fail !== 0) fail(`the full-suite summary records ${summary.fail} failure(s).`);

const runUrl = `${serverUrl}/${repository}/actions/runs/${runId}`;
const checksUrl = `${serverUrl}/${repository}/commit/${commit}/checks`;
const receipt = {
    schemaVersion: 1,
    version: marker.version,
    commit: marker.commit,
    branch: marker.branch || "unknown",
    builtAt: marker.builtAt,
    deploymentStartedAt: new Date().toISOString(),
    result: "success",
    fullSuite: {
        command: summary.command || "npm test",
        result: summary.result,
        tests: summary.tests ?? summary.pass,
        pass: summary.pass,
        fail: summary.fail,
        runUrl,
    },
    browserE2E: {
        command: "npm run test:e2e",
        result: "passed",
        scope: "The gating `npm run test:e2e` job in this deploy run; the separate Game Browser E2E matrix is listed under ci.checksUrl for the same SHA.",
        job: browserE2eJob,
        runUrl,
    },
    ci: {
        provider: "github-actions",
        repository,
        workflow,
        runId,
        runAttempt,
        headSha: commit,
        runUrl,
        checksUrl,
    },
    live: {
        versionUrl: `${productionUrl}/version.json`,
        receiptUrl: `${productionUrl}/deployment-receipt.json`,
    },
    notes: [
        "deploymentStartedAt is the UTC time the receipt was generated after the deploy checks and immediately before the Pages upload; the Cloudflare Pages deployment record is authoritative for upload completion.",
        "fullSuite counts are parsed from this run's captured `npm test` output; browserE2E is the successful gating job in this same run.",
        "The exact commit and version above are authoritative. The live version.json in this package must carry the same values."
    ],
};

await writeFile(join(runtimeDir, "deployment-receipt.json"), `${JSON.stringify(receipt, null, 2)}\n`);
console.log(`Deployment receipt written for ${receipt.version} at ${receipt.commit} (${receipt.fullSuite.pass}/${receipt.fullSuite.pass} tests).`);
