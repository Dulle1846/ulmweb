// Write the public deployment receipt into the exact runtime package that is
// about to be uploaded. The receipt is generated from the deploy run's commit,
// the captured full-suite counts and the already-green first-attempt browser
// run, so it can never describe a different commit than version.json in the
// same package. The live files are the authoritative exact-SHA release record.
import { readFile, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { validateTestSummary } from "./suite-summary.mjs";
import { validateReleaseManifest } from "./release-manifest.mjs";
import {
    DEFAULT_PRODUCTION_URL,
    verifyDeploymentReceipt,
} from "./verify-deployment-receipt.mjs";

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
    browserE2eRunId = null,
    fullMatrix,
    packageVersion,
    releaseManifest = null,
    productionUrl,
    now = new Date()
}) {
    if (!/^[0-9a-f]{40}$/.test(String(commit || ""))) throw new Error("commit must be the full 40-character SHA.");
    if (!marker || typeof marker !== "object") throw new Error("version.json is missing.");
    if (marker.commit !== commit) throw new Error("version.json commit does not match the deploy commit.");
    if (!marker.version) throw new Error("version.json has no version.");
    if (!packageVersion) throw new Error("package.json has no version.");
    if (marker.version !== packageVersion) {
        throw new Error("version.json version does not match the package version.");
    }
    try {
        validateTestSummary(summary);
    } catch (error) {
        throw new Error(`the full-suite summary is not green: ${error.message}`);
    }
    if (!/^[^/]+\/[^/]+$/.test(String(repository || ""))) throw new Error("repository must be owner/repository.");
    if (!/^\d+$/.test(String(runId || ""))) throw new Error("runId must be numeric.");
    if (!/^\d+$/.test(String(runAttempt || ""))) throw new Error("runAttempt must be numeric.");

    if (!fullMatrix || typeof fullMatrix !== "object") {
        throw new Error("the receipt needs the full browser matrix result.");
    }
    const matrixResult = String(fullMatrix.result || "").trim().toLowerCase();
    if (matrixResult !== "passed") {
        throw new Error(`the full browser matrix must have passed, got '${matrixResult || "unset"}'.`);
    }
    const runtimeHeadSha = String(fullMatrix.runtimeCommit || "").trim().toLowerCase();
    if (!/^[0-9a-f]{40}$/.test(runtimeHeadSha)) {
        throw new Error("the passed browser matrix needs the full runtime head SHA it proved.");
    }
    if (!/^\d+$/.test(String(fullMatrix.runId || ""))) throw new Error("the passed browser matrix needs a numeric run id.");
    if (!/^\d+$/.test(String(fullMatrix.runAttempt || ""))) throw new Error("the passed browser matrix needs a numeric run attempt.");
    if (String(fullMatrix.runAttempt) !== "1") {
        throw new Error("the passed browser matrix must be a first-attempt run; a rerun cannot prove the gate.");
    }
    if (typeof fullMatrix.workflow !== "string" || !fullMatrix.workflow.trim()) {
        throw new Error("the passed browser matrix needs a workflow name.");
    }

    let releaseRecord = null;
    if (releaseManifest?.finalized) {
        try {
            validateReleaseManifest(releaseManifest, { packageVersion });
        } catch (error) {
            throw new Error(`the finalized release manifest is invalid: ${error.message}`);
        }
        const runtime = releaseManifest.runtime;
        if (releaseManifest.version !== marker.version) {
            throw new Error("the release manifest version does not match version.json.");
        }
        if (runtime.commit !== runtimeHeadSha) {
            throw new Error("the release manifest runtime commit does not match the proved matrix head.");
        }
        if (String(runtime.matrixRunId) !== String(fullMatrix.runId)
            || String(runtime.matrixRunAttempt) !== String(fullMatrix.runAttempt)) {
            throw new Error("the release manifest matrix identity does not match the passed matrix.");
        }
        for (const field of ["tests", "pass", "fail", "skipped", "cancelled", "todo"]) {
            if (runtime.tests[field] !== summary[field]) {
                throw new Error(`the release manifest ${field} count does not match the full suite.`);
            }
        }
        releaseRecord = {
            schemaVersion: releaseManifest.schemaVersion,
            version: releaseManifest.version,
            commit: runtime.commit,
            finalized: true,
            tests: { ...runtime.tests },
            matrix: {
                runId: String(runtime.matrixRunId),
                runAttempt: String(runtime.matrixRunAttempt),
                runtimeCommit: runtime.commit,
            },
            proofs: Object.fromEntries(Object.entries(releaseManifest.proofs).map(([id, proof]) => [id, {
                viewport: { ...proof.viewport },
                frames: proof.frames,
                p95: [...proof.p95],
                path: proof.livePath,
                sheet: proof.liveSheet,
            }])),
        };
    }

    const base = String(productionUrl || DEFAULT_PRODUCTION_URL).replace(/\/+$/, "");
    const server = String(serverUrl || "https://github.com").replace(/\/+$/, "");
    const runUrl = `${server}/${repository}/actions/runs/${runId}`;
    const browserRunId = String(browserE2eRunId || "").trim() || String(fullMatrix.runId || runId).trim();
    if (!/^\d+$/.test(browserRunId)) throw new Error("the browser E2E gate needs a numeric run id.");
    const browserRunUrl = `${server}/${repository}/actions/runs/${browserRunId}`;
    const checksUrl = `${server}/${repository}/commit/${commit}/checks`;
    const fullMatrixRecord = {
        command: "Game Browser E2E workflow",
        workflow: fullMatrix.workflow.trim(),
        result: "passed",
        // headSha keeps its schema-2 meaning: the commit whose package was
        // deployed. runtimeHeadSha is the commit the matrix actually proved,
        // which is an ancestor for a documentation/CI-only deploy.
        headSha: commit,
        runtimeHeadSha,
        runId: String(fullMatrix.runId),
        runAttempt: String(fullMatrix.runAttempt),
        runUrl: `${server}/${repository}/actions/runs/${fullMatrix.runId}`,
        checksUrl: `${server}/${repository}/commit/${runtimeHeadSha}/checks`,
    };
    return {
        schemaVersion: 2,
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
            cancelled: summary.cancelled,
            todo: summary.todo,
            runUrl,
        },
        browserE2E: {
            command: "npm run test:e2e",
            result: "passed",
            scope: "The gating `npm run test:e2e` browser job in the first-attempt Game Browser E2E run.",
            job: browserE2eJob,
            runUrl: browserRunUrl,
        },
        fullMatrix: fullMatrixRecord,
        ...(releaseRecord ? { releaseManifest: releaseRecord } : {}),
        ci: {
            provider: "github-actions",
            serverUrl: server,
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
            "fullSuite counts are parsed from this run's captured `npm test` output and account for every test. browserE2E is the gating `npm run test:e2e` job in the first-attempt Game Browser E2E run linked here. fullMatrix is that same workflow run at the proven runtime head SHA: the current commit for a runtime push, or the last runtime-changing ancestor for a documentation/CI-only push. It must have concluded successfully before this package was uploaded. The deep visual and endurance proofs run nightly and on manual dispatch; the push gate always includes the complete gameplay E2E suite. fullMatrix.headSha remains the deployed commit; fullMatrix.runtimeHeadSha names the commit whose tree the browser run actually proved.",
            "The exact commit and version above are authoritative. The live version.json in this package must carry the same values."
        ],
    };
}

async function main() {
    const runtimeDir = resolve(process.env.RUNTIME_DIR || "artifacts/kings-and-cards-deploy/public");
    const summaryPath = resolve(process.env.FULL_TEST_SUMMARY || "");
    const browserE2eResult = String(process.env.BROWSER_E2E_RESULT || "").trim().toLowerCase();
    if (!["success", "passed"].includes(browserE2eResult)) fail(`the gating browser E2E job must have succeeded, got '${browserE2eResult || "unset"}'.`);
    const fullMatrixResult = String(process.env.FULL_MATRIX_RESULT || "").trim().toLowerCase();
    if (!fullMatrixResult) fail("FULL_MATRIX_RESULT must name the Game Browser E2E result.");
    if (!process.env.FULL_TEST_SUMMARY) fail("FULL_TEST_SUMMARY must point at the captured npm test summary.");

    let marker;
    let summary;
    let packageVersion;
    try {
        marker = JSON.parse(await readFile(join(runtimeDir, "version.json"), "utf8"));
        summary = JSON.parse(await readFile(summaryPath, "utf8"));
        packageVersion = JSON.parse(await readFile(
            resolve(dirname(fileURLToPath(import.meta.url)), "..", "package.json"),
            "utf8"
        )).version;
    } catch (error) {
        fail(`could not read the version marker, package version or test summary: ${error?.message || error}`);
    }

    try {
        let releaseManifest = null;
        try {
            releaseManifest = JSON.parse(await readFile(
                resolve(dirname(fileURLToPath(import.meta.url)), "..", "release-manifest.json"),
                "utf8"
            ));
        } catch (error) {
            if (error?.code !== "ENOENT") fail(`could not read release-manifest.json: ${error?.message || error}`);
        }
        const receipt = buildDeploymentReceipt({
            marker,
            summary,
            releaseManifest,
            commit: String(process.env.GITHUB_SHA || "").trim().toLowerCase(),
            repository: String(process.env.GITHUB_REPOSITORY || "").trim(),
            serverUrl: process.env.GITHUB_SERVER_URL,
            runId: String(process.env.GITHUB_RUN_ID || "").trim(),
            runAttempt: String(process.env.GITHUB_RUN_ATTEMPT || "").trim(),
            workflow: String(process.env.GITHUB_WORKFLOW || "").trim(),
            browserE2eJob: String(process.env.BROWSER_E2E_JOB || "Chromium gameplay and Grove Atelier proof").trim(),
            browserE2eRunId: String(process.env.BROWSER_E2E_RUN_ID || process.env.GITHUB_RUN_ID || "").trim(),
            fullMatrix: {
                result: fullMatrixResult,
                runId: String(process.env.FULL_MATRIX_RUN_ID || "").trim(),
                runAttempt: String(process.env.FULL_MATRIX_RUN_ATTEMPT || "").trim(),
                workflow: String(process.env.FULL_MATRIX_WORKFLOW || "Game Browser E2E").trim(),
                runtimeCommit: String(process.env.FULL_MATRIX_RUNTIME_COMMIT || "").trim(),
            },
            packageVersion,
            productionUrl: process.env.PRODUCTION_URL,
        });
        verifyDeploymentReceipt({
            receipt,
            marker,
            summary,
            expectedCommit: String(process.env.GITHUB_SHA || "").trim(),
            expectedVersion: packageVersion,
            expectedServerUrl: process.env.GITHUB_SERVER_URL,
            expectedRepository: process.env.GITHUB_REPOSITORY,
            expectedRunId: process.env.GITHUB_RUN_ID,
            productionUrl: process.env.PRODUCTION_URL,
        });
        await writeFile(join(runtimeDir, "deployment-receipt.json"), `${JSON.stringify(receipt, null, 2)}\n`);
        console.log(`Deployment receipt written for ${receipt.version} at ${receipt.commit} (${receipt.fullSuite.pass}/${receipt.fullSuite.tests} tests, ${receipt.fullSuite.skipped} skipped, full browser matrix ${receipt.fullMatrix.result}).`);
    } catch (error) {
        fail(error?.message || error);
    }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    await main();
}
