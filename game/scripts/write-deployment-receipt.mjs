// Write the public deployment receipt into the exact runtime package that is
// about to be uploaded. The receipt is generated from the deploy run's commit,
// the captured full-suite counts and the already-green browser-proof job, so
// it can never describe a different commit than version.json in the same
// package. The live files are the authoritative exact-SHA release record.
import { readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { verifyDeploymentReceipt } from "./verify-deployment-receipt.mjs";

const DEFAULT_PRODUCTION_URL = "https://kings-and-cards.pages.dev";

function fail(message) {
    console.error(`Deployment receipt: ${message}`);
    process.exit(1);
}

export function buildDeploymentReceipt({
    marker,
    summary,
    commit,
    repository,
    serverUrl,
    runId,
    runAttempt,
    workflow,
    browserE2eJob,
    productionUrl,
    now = new Date()
}) {
    if (!/^[0-9a-f]{40}$/.test(String(commit || ""))) throw new Error("commit must be the full 40-character SHA.");
    if (!marker || typeof marker !== "object") throw new Error("version.json is missing.");
    if (marker.commit !== commit) throw new Error("version.json commit does not match the deploy commit.");
    if (!marker.version) throw new Error("version.json has no version.");
    if (!summary || summary.result !== "passed" || summary.fail !== 0) throw new Error("the full-suite summary is not green.");
    for (const key of ["tests", "pass", "fail", "skipped"]) {
        if (!Number.isInteger(summary[key]) || summary[key] < 0) throw new Error(`the full-suite summary has no valid ${key} count.`);
    }
    if (summary.tests < 1 || summary.pass < 1) throw new Error("the full suite needs positive test and pass counts.");
    if (summary.pass + summary.skipped > summary.tests) throw new Error("passing and skipped tests exceed the total.");
    if (!repository || !repository.includes("/")) throw new Error("repository must be owner/repository.");
    if (!runId) throw new Error("runId is required.");

    const base = String(productionUrl || DEFAULT_PRODUCTION_URL).replace(/\/+$/, "");
    const runUrl = `${String(serverUrl || "https://github.com").replace(/\/+$/, "")}/${repository}/actions/runs/${runId}`;
    const checksUrl = `${String(serverUrl || "https://github.com").replace(/\/+$/, "")}/${repository}/commit/${commit}/checks`;
    return {
        schemaVersion: 1,
        version: marker.version,
        commit: marker.commit,
        branch: marker.branch || "unknown",
        builtAt: marker.builtAt,
        deploymentStartedAt: now.toISOString(),
        result: "success",
        fullSuite: {
            command: "npm test",
            result: summary.result,
            tests: summary.tests,
            pass: summary.pass,
            fail: summary.fail,
            skipped: summary.skipped,
            runUrl,
        },
        browserE2E: {
            command: "npm run test:e2e",
            result: "passed",
            scope: "The gating `npm run test:e2e` browser job in this deploy run.",
            job: browserE2eJob,
            runUrl,
        },
        fullMatrix: {
            workflow: "Game Browser E2E",
            result: "not-measured",
            reason: "The separate browser matrix runs concurrently and is path-filtered; it is not the deployment gate and is not measured by this receipt.",
            checksUrl,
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
            versionUrl: `${base}/version.json`,
            receiptUrl: `${base}/deployment-receipt.json`,
        },
        notes: [
            "deploymentStartedAt is the UTC time the receipt was generated after the deploy checks and immediately before the Pages upload; the Cloudflare Pages deployment record is authoritative for upload completion.",
            "fullSuite counts are parsed from this run's captured `npm test` output; browserE2E is the successful gating job in this same run and does not claim the separate matrix.",
            "The exact commit and version above are authoritative. The live version.json in this package must carry the same values."
        ],
    };
}

async function main() {
    const runtimeDir = resolve(process.env.RUNTIME_DIR || "artifacts/kings-and-cards-deploy/public");
    const summaryPath = resolve(process.env.FULL_TEST_SUMMARY || "");
    const browserE2eResult = String(process.env.BROWSER_E2E_RESULT || "").trim().toLowerCase();
    if (browserE2eResult !== "success") fail(`the gating browser E2E job must have succeeded, got '${browserE2eResult || "unset"}'.`);
    if (!process.env.FULL_TEST_SUMMARY) fail("FULL_TEST_SUMMARY must point at the captured npm test summary.");

    let marker;
    let summary;
    try {
        marker = JSON.parse(await readFile(join(runtimeDir, "version.json"), "utf8"));
        summary = JSON.parse(await readFile(summaryPath, "utf8"));
    } catch (error) {
        fail(`could not read the version marker or test summary: ${error?.message || error}`);
    }

    try {
        const receipt = buildDeploymentReceipt({
            marker,
            summary,
            commit: String(process.env.GITHUB_SHA || "").trim().toLowerCase(),
            repository: String(process.env.GITHUB_REPOSITORY || "").trim(),
            serverUrl: process.env.GITHUB_SERVER_URL,
            runId: String(process.env.GITHUB_RUN_ID || "").trim(),
            runAttempt: String(process.env.GITHUB_RUN_ATTEMPT || "").trim(),
            workflow: String(process.env.GITHUB_WORKFLOW || "").trim(),
            browserE2eJob: String(process.env.BROWSER_E2E_JOB || "Browser gameplay and Grove Atelier proof").trim(),
            productionUrl: process.env.PRODUCTION_URL,
        });
        verifyDeploymentReceipt({
            receipt,
            marker,
            summary,
            expectedCommit: String(process.env.GITHUB_SHA || "").trim(),
            productionUrl: process.env.PRODUCTION_URL,
        });
        await writeFile(join(runtimeDir, "deployment-receipt.json"), `${JSON.stringify(receipt, null, 2)}\n`);
        console.log(`Deployment receipt written for ${receipt.version} at ${receipt.commit} (${receipt.fullSuite.pass}/${receipt.fullSuite.tests} tests, ${receipt.fullSuite.skipped} skipped).`);
    } catch (error) {
        fail(error?.message || error);
    }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    await main();
}
