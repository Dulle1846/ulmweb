// Copy the canonical production release record into the GitHub Pages artifact
// after the canonical deploy has published it. The mirror validates the live
// pair against its own captured test summary before writing either file, so a
// stale or invented count can never be served as this commit's record.
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

import { validateTestSummary } from "./suite-summary.mjs";
import {
    normalizeProductionUrl,
    parseJson,
    verifyDeploymentReceipt,
} from "./verify-deployment-receipt.mjs";

const DEFAULT_PRODUCTION_URL = "https://kings-and-cards.pages.dev";
const DEFAULT_ROOT = "artifacts/kings-and-cards-deploy/public";
const sleep = milliseconds => new Promise(done => setTimeout(done, milliseconds));

export async function syncDeploymentRecord({
    expectedCommit,
    summary,
    productionUrl = DEFAULT_PRODUCTION_URL,
    root = DEFAULT_ROOT,
    attempts = 60,
    delayMs = 10000,
    fetchImpl = fetch,
}) {
    if (!/^[0-9a-f]{40}$/.test(String(expectedCommit || ""))) {
        throw new Error("The expected commit must be a full 40-character SHA.");
    }
    if (!summary || typeof summary !== "object") {
        throw new Error("The mirror needs its captured full-suite summary.");
    }
    validateTestSummary(summary);
    const base = normalizeProductionUrl(productionUrl);
    let lastError;
    for (let attempt = 1; attempt <= attempts; attempt += 1) {
        try {
            const [versionResponse, receiptResponse] = await Promise.all([
                fetchImpl(`${base}/version.json?commit=${expectedCommit}&t=${Date.now()}`, { cache: "no-store" }),
                fetchImpl(`${base}/deployment-receipt.json?commit=${expectedCommit}&t=${Date.now()}`, { cache: "no-store" }),
            ]);
            if (!versionResponse.ok || !receiptResponse.ok) {
                throw new Error(`HTTP ${versionResponse.status}/${receiptResponse.status}`);
            }
            const [versionText, receiptText] = await Promise.all([
                versionResponse.text(),
                receiptResponse.text(),
            ]);
            if (!versionText.trimStart().startsWith("{") || !receiptText.trimStart().startsWith("{")) {
                throw new Error("the canonical site served HTML instead of JSON");
            }
            const marker = parseJson(versionText, "the canonical version.json");
            const receipt = parseJson(receiptText, "the canonical deployment receipt");
            verifyDeploymentReceipt({
                receipt,
                marker,
                summary,
                expectedCommit,
                productionUrl: base,
            });
            await mkdir(root, { recursive: true });
            await writeFile(
                resolve(root, "version.json"),
                `${JSON.stringify(marker, null, 2)}\n`
            );
            await writeFile(
                resolve(root, "deployment-receipt.json"),
                `${JSON.stringify(receipt, null, 2)}\n`
            );
            return { version: marker, receipt, attempts: attempt };
        } catch (error) {
            lastError = error;
            if (attempt < attempts) {
                console.log(`Canonical release record not ready (attempt ${attempt}/${attempts}): ${error.message}`);
                await sleep(delayMs);
            }
        }
    }
    throw new Error(`The canonical release record did not validate: ${lastError?.message || lastError}`);
}

async function main() {
    const summaryPath = resolve(process.env.FULL_TEST_SUMMARY || "");
    if (!process.env.FULL_TEST_SUMMARY) {
        throw new Error("FULL_TEST_SUMMARY must point at this mirror run's captured summary.");
    }
    const summary = parseJson(
        await readFile(summaryPath, "utf8"),
        "the mirror test summary"
    );
    const result = await syncDeploymentRecord({
        expectedCommit: String(process.env.GITHUB_SHA || "").trim().toLowerCase(),
        summary,
        productionUrl: process.env.PRODUCTION_URL,
        root: resolve(process.env.RUNTIME_DIR || DEFAULT_ROOT),
        attempts: Number(process.env.SYNC_ATTEMPTS || 60),
        delayMs: Number(process.env.SYNC_DELAY_MS || 10000),
    });
    console.log(
        `Mirror will serve the canonical release record for ${result.receipt.version} at ${result.receipt.commit} (${result.receipt.fullSuite.pass}/${result.receipt.fullSuite.tests} tests, ${result.attempts} attempt(s)).`
    );
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    main().catch(error => {
        console.error(error?.message || error);
        process.exit(1);
    });
}
