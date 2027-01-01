// Wait for the complete Game Browser E2E matrix that belongs to the exact
// commit being deployed. The deploy workflow used to emit a receipt that
// explicitly excluded that concurrent matrix, which meant the live release
// record could claim success while the full browser matrix was still red. This
// script closes that gap: for a runtime push it refuses to report success until
// the same-SHA matrix workflow has concluded successfully, and it returns the
// run identity that the deployment receipt links.
//
// Documentation- and receipt-only pushes do not trigger the matrix workflow.
// For those, the same path filter the workflow uses finds the last
// runtime-changing ancestor and requires its first-attempt matrix; a docs
// commit must never certify a runtime that has not passed the full gate.
import { execFileSync } from "node:child_process";
import { appendFileSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

export const MATRIX_WORKFLOW_FILE = "game-browser-e2e.yml";
export const MATRIX_WORKFLOW_NAME = "Game Browser E2E";
export const BROWSER_JOB_NAME = "Chromium gameplay and Grove Atelier proof";
export const PRODUCTION_BRANCH = "ulmweb-branch";

// No GitHub API call may outlive this; the loop polls again instead of hanging.
const REQUEST_TIMEOUT_MS = 20000;

// Two entries here are not in the workflow's own paths filter, and that
// difference is deliberate: game/scripts/verify-evidence-index.mjs and
// game/js/generated/spec-coverage.js still trigger a gameplay browser gate, but
// neither is shipped runtime, so this helper certifies the last runtime ancestor
// instead of claiming a runtime change. The gate may over-run; it must never
// under-run. tests/release/deployment-receipt.test.js pins both halves.
const EXCLUDED_GAME_SCRIPTS = new Set([
    "game/scripts/full-test-summary.mjs",
    "game/scripts/suite-summary.mjs",
    "game/scripts/write-deployment-receipt.mjs",
    "game/scripts/verify-deployment-receipt.mjs",
    "game/scripts/sync-deployment-record.mjs",
    "game/scripts/wait-for-browser-matrix.mjs",
    "game/scripts/release-manifest.mjs",
    "game/scripts/sync-release-facts.mjs",
    "game/scripts/verify-evidence-index.mjs"
]);
const EXCLUDED_METADATA_FILES = new Set([
    "game/release-manifest.json",
    // The generated coverage module records the audit of the runtime; it is
    // not shipped game behaviour. A proof-only commit must not be treated as a
    // new runtime that needs a browser matrix of its own.
    "game/js/generated/spec-coverage.js"
]);

// The release manifest names the commit whose proofs and first-attempt matrix
// were certified. A later test-only commit must not walk underneath it, because
// the declared runtime may itself sit on a test-only commit whose earlier tree
// does not have an accepted matrix. Unknown or unfinalized manifests return null.
function declaredReleaseRuntime() {
    for (const candidate of [resolve(process.cwd(), "game/release-manifest.json"), resolve(process.cwd(), "release-manifest.json")]) {
        try {
            const manifest = JSON.parse(readFileSync(candidate, "utf8"));
            if (manifest?.finalized && /^[0-9a-f]{40}$/.test(String(manifest.runtime?.commit || ""))) {
                return manifest.runtime.commit;
            }
        } catch {
            // Try the other location; a missing manifest is not a runtime guess.
        }
    }
    return null;
}

// Mirror of the `paths` filter in .github/workflows/game-browser-e2e.yml.
// Keeping it in code makes the skip auditable and testable instead of relying
// on an implicit workflow decision.
export function browserMatrixRequired(files) {
    for (const file of files) {
        if (typeof file !== "string" || !file) continue;
        if (file === ".github/workflows/game-browser-e2e.yml"
            || file.startsWith(".github/actions/setup-game-e2e/")) {
            return true;
        }
        // Captures and their index sit at repository root. A proof-only push
        // runs the matrix and is certified at its own commit, so the receipt
        // names the SHA that actually contains the evidence.
        if (file.startsWith("artifacts/")) return true;
        if (!file.startsWith("game/")) continue;
        if (file.endsWith(".md")) continue;
        if (/^game\/(docs|artifacts|reports)\//.test(file)) continue;
        if (EXCLUDED_GAME_SCRIPTS.has(file)) continue;
        if (EXCLUDED_METADATA_FILES.has(file)) continue;
        if (file.startsWith("game/tests/release/")) continue;
        return true;
    }
    return false;
}

// A test file is not part of the shipped browser runtime. A push that only
// changes tests still runs the full matrix (browserMatrixRequired above), but
// it cannot move the runtime identity the receipt certifies. Otherwise a test
// fix on top of a proven runtime could never deploy without inventing a new
// proof for code that did not change.
export function runtimeChangeRequired(files) {
    for (const file of files) {
        if (typeof file !== "string" || !file) continue;
        if (file === ".github/workflows/game-browser-e2e.yml"
            || file.startsWith(".github/actions/setup-game-e2e/")) {
            return true;
        }
        // Captures and their index sit at repository root. A proof-only push
        // runs the matrix and is certified at its own commit, so the receipt
        // names the SHA that actually contains the evidence.
        if (file.startsWith("artifacts/")) return true;
        if (!file.startsWith("game/")) continue;
        if (file.endsWith(".md")) continue;
        if (/^game\/(docs|artifacts|reports)\//.test(file)) continue;
        if (EXCLUDED_GAME_SCRIPTS.has(file)) continue;
        if (EXCLUDED_METADATA_FILES.has(file)) continue;
        if (file.startsWith("game/tests/")) continue;
        return true;
    }
    return false;
}

function changedFiles(base, head, cwd = process.cwd()) {
    if (!base || /^0+$/.test(base) || !head) return null;
    try {
        return execFileSync("git", ["diff", "--name-only", base, head], {
            cwd,
            encoding: "utf8",
            stdio: ["ignore", "pipe", "pipe"]
        }).split("\n").map(line => line.trim()).filter(Boolean);
    } catch (error) {
        // A force-push or a shallow checkout cannot prove the diff. Treat the
        // matrix as required: a missing run is a hard failure, never a pass.
        console.log(`Could not read the pushed file list (${error.message}); requiring the matrix.`);
        return null;
    }
}

function writeOutputs(outputs) {
    const lines = Object.entries(outputs)
        .map(([key, value]) => `${key}=${String(value ?? "").replace(/\r?\n/g, " ")}\n`)
        .join("");
    if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, lines);
    else process.stdout.write(lines);
}

async function listMatrixRuns({ api, repository, commit, token }) {
    const response = await fetch(
        `${api}/repos/${repository}/actions/workflows/${MATRIX_WORKFLOW_FILE}/runs?head_sha=${commit}&per_page=50`,
        {
            headers: {
                Accept: "application/vnd.github+json",
                Authorization: `Bearer ${token}`,
                "X-GitHub-Api-Version": "2022-11-28"
            },
            // A single request that never answers used to hold the whole deploy
            // job open with no deadline, because fetch waits forever by default.
            // The poll loop retries, so a slow answer may be thrown away.
            signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS)
        }
    );
    if (!response.ok) {
        const text = await response.text();
        throw new Error(`GitHub Actions matrix lookup failed: HTTP ${response.status} ${text.slice(0, 300)}`);
    }
    const payload = await response.json();
    return (payload.workflow_runs || [])
        .filter(run => matrixRunEligible(run, commit))
        .sort((a, b) => String(b.run_started_at || b.created_at)
            .localeCompare(String(a.run_started_at || a.created_at)));
}

// Only the push that delivered this commit may prove it. A manual dispatch is
// not the release push, and a rerun is a second attempt at the same gate; the
// deploy must never turn either into a pass.
export function matrixRunEligible(run, commit) {
    return run?.head_sha === commit
        && run.event === "push"
        && run.head_branch === PRODUCTION_BRANCH;
}

const sleep = milliseconds => new Promise(done => setTimeout(done, milliseconds));

// A documentation- or receipt-only push does not trigger the browser matrix.
// Its runtime tree is still the tree of the last commit that did change the
// browser runtime. Walk first parents until that commit and demand its own
// first-attempt matrix; a red runtime cannot be certified by a docs commit on
// top of it. Unknown history fails closed instead of inventing a pass.
function readCommitParents(commit, cwd) {
    try {
        return execFileSync("git", ["rev-list", "--parents", "-n", "1", commit], {
            cwd,
            encoding: "utf8",
            stdio: ["ignore", "pipe", "pipe"]
        }).trim().split(/\s+/).filter(Boolean);
    } catch {
        return null;
    }
}

export function findRuntimeAncestor(commit, {
    cwd = process.cwd(),
    parentsOf = sha => readCommitParents(sha, cwd),
    filesBetween = (parent, child) => changedFiles(parent, child, cwd),
    required = runtimeChangeRequired,
    declaredRuntime = declaredReleaseRuntime(),
    maxDepth = 400
} = {}) {
    // Only the first-parent diff is inspected. A merge that brings runtime
    // changes from another branch therefore counts as runtime at the merge
    // commit itself, which is the conservative choice.
    let current = String(commit || "").trim().toLowerCase();
    if (!/^[0-9a-f]{40}$/.test(current)) return null;
    for (let depth = 0; depth < maxDepth; depth += 1) {
        if (declaredRuntime && current === String(declaredRuntime).toLowerCase()) return current;
        const parents = parentsOf(current);
        if (!Array.isArray(parents) || !parents.length) return null;
        // The root commit is the origin of every runtime path.
        if (parents.length < 2) return current;
        const parent = parents[1];
        const files = filesBetween(parent, current);
        if (!files) return null;
        if (required(files)) return current;
        current = parent;
    }
    return null;
}

async function listMatrixJobs({ api, repository, runId, token }) {
    const response = await fetch(
        `${api}/repos/${repository}/actions/runs/${runId}/jobs?per_page=100`,
        {
            headers: {
                Accept: "application/vnd.github+json",
                Authorization: `Bearer ${token}`,
                "X-GitHub-Api-Version": "2022-11-28"
            },
            signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS)
        }
    );
    if (!response.ok) {
        throw new Error(`GitHub Actions browser-job lookup failed: HTTP ${response.status} ${(await response.text()).slice(0, 300)}`);
    }
    const payload = await response.json();
    return payload.jobs || [];
}

async function requireGreenBrowserJob({ api, repository, runId, token, listJobs }) {
    const jobs = await listJobs({ api, repository, runId, token });
    const job = jobs.find(candidate => candidate?.name === BROWSER_JOB_NAME);
    if (!job) {
        throw new Error(`The Game Browser E2E run has no '${BROWSER_JOB_NAME}' job; refusing to certify a workflow without the named browser gate.`);
    }
    if (job.conclusion !== "success") {
        throw new Error(`The '${BROWSER_JOB_NAME}' job concluded '${job.conclusion || "unset"}'; refusing to certify it.`);
    }
    return job;
}

async function waitForCommitMatrix({
    targetCommit, repository, token, api, waitMs, pollMs, now, listRuns, listJobs, sleepImpl
}) {
    const deadline = now() + waitMs;
    let latest = null;
    while (now() <= deadline) {
        const runs = await listRuns({ api, repository, commit: targetCommit, token });
        latest = runs[0] || null;
        if (latest) {
            if (latest.status === "completed") {
                if (latest.conclusion === "success") {
                    const attempt = Number(latest.run_attempt || 1);
                    if (attempt !== 1) {
                        throw new Error(`The Game Browser E2E matrix at ${targetCommit} passed only on attempt ${attempt}; a rerun is not accepted as the first-attempt gate: ${latest.html_url}`);
                    }
                    await requireGreenBrowserJob({
                        api, repository, token, runId: String(latest.id), listJobs
                    });
                    return {
                        result: "passed",
                        runId: String(latest.id),
                        runAttempt: String(attempt),
                        workflow: latest.name || MATRIX_WORKFLOW_NAME,
                        runUrl: latest.html_url
                    };
                }
                throw new Error(`The Game Browser E2E matrix at ${targetCommit} concluded '${latest.conclusion}': ${latest.html_url}`);
            }
            console.log(`Waiting for Game Browser E2E run ${latest.id} (${latest.status}) at ${targetCommit}.`);
        } else {
            console.log(`No Game Browser E2E run for ${targetCommit} yet; waiting.`);
        }
        await sleepImpl(pollMs);
    }
    if (latest) {
        throw new Error(`The Game Browser E2E matrix at ${targetCommit} did not finish before the deploy deadline: ${latest.html_url}`);
    }
    throw new Error(`No Game Browser E2E matrix run was found for ${targetCommit}.`);
}

export async function waitForBrowserMatrix({
    commit,
    repository,
    token,
    api = process.env.GITHUB_API_URL || "https://api.github.com",
    base = process.env.GITHUB_EVENT_BEFORE || "",
    waitMs = Number(process.env.MATRIX_WAIT_MS || 40 * 60 * 1000),
    pollMs = Number(process.env.MATRIX_POLL_MS || 15000),
    files = changedFiles(base, commit),
    now = () => Date.now(),
    listRuns = options => listMatrixRuns(options),
    listJobs = options => listMatrixJobs(options),
    sleepImpl = sleep,
    runtimeAncestorFinder = findRuntimeAncestor
}) {
    if (!/^[0-9a-f]{40}$/i.test(String(commit || ""))) throw new Error("The matrix commit must be a full SHA.");
    if (!/^[^/]+\/[^/]+$/.test(String(repository || ""))) throw new Error("The matrix repository must be owner/repository.");
    let targetCommit = String(commit).toLowerCase();
    let reason = "";
    if (files && !runtimeChangeRequired(files)) {
        const ancestor = runtimeAncestorFinder(commit);
        if (!/^[0-9a-f]{40}$/i.test(String(ancestor || "")) || ancestor === commit) {
            throw new Error("No runtime-changing ancestor could be certified for this documentation/CI-only push; refusing to deploy without a browser matrix.");
        }
        targetCommit = String(ancestor).toLowerCase();
        // A test-only push still triggers its own matrix. Require that run as
        // well, then certify the proven runtime ancestor in the receipt.
        if (browserMatrixRequired(files)) {
            await waitForCommitMatrix({
                targetCommit: String(commit).toLowerCase(), repository, token, api, waitMs, pollMs, now, listRuns, listJobs, sleepImpl
            });
        }
        reason = "No browser-runtime path was changed by this push; certified the last runtime-changing ancestor " + targetCommit + " instead.";
    }
    const matrix = await waitForCommitMatrix({
        targetCommit, repository, token, api, waitMs, pollMs, now, listRuns, listJobs, sleepImpl
    });
    return {
        ...matrix,
        runtimeCommit: targetCommit,
        reason
    };
}

async function main() {
    const commit = String(process.env.GITHUB_SHA || "").trim().toLowerCase();
    const repository = String(process.env.GITHUB_REPOSITORY || "").trim();
    const token = String(process.env.GH_TOKEN || process.env.GITHUB_TOKEN || "").trim();
    if (!token) throw new Error("GH_TOKEN or GITHUB_TOKEN is required to read the same-SHA matrix run.");
    const matrix = await waitForBrowserMatrix({ commit, repository, token });
    writeOutputs({
        result: matrix.result,
        run_id: matrix.runId || "",
        run_attempt: matrix.runAttempt || "",
        workflow: matrix.workflow || MATRIX_WORKFLOW_NAME,
        run_url: matrix.runUrl || "",
        head_sha: matrix.runtimeCommit || commit
    });
    if (matrix.reason) console.log(matrix.reason);
    console.log(`Full browser matrix: ${matrix.result}${matrix.runUrl ? " " + matrix.runUrl : ""} (runtime ${matrix.runtimeCommit || commit}).`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    main().catch(error => {
        console.error(error?.message || error);
        process.exit(1);
    });
}
