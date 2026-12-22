// Shared runtime identity helpers for the evidence gate and the versioned
// release tooling. The packaged spec-coverage module records the audit of the
// runtime; its volatile audit metadata (generatedAt, evidenceCommit,
// baseCommitDate, sourceState, sourceHash and the build-injected releaseCommit)
// is normalized out of the runtime content hash and the game/js runtime-tree
// fingerprint. sourceHash changes when a proof-register test file changes even
// though no gameplay byte moves. Every other byte of every shipped runtime file
// stays part of the identity.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";

export const RUNTIME_TREE_PATHS = Object.freeze([
    "game/index.html",
    "game/css",
    "game/js",
    "game/assets",
]);

const SPEC_COVERAGE_MODULE = "js/generated/spec-coverage.js";
const VOLATILE_SPEC_FIELDS = /^[ \t]*"(?:releaseCommit|evidenceCommit|generatedAt|baseCommitDate|sourceState|sourceHash)": "[^"]*",?\r?\n/gm;

export function normalizeSpecCoverageText(text) {
    return Buffer.from(String(text).replace(VOLATILE_SPEC_FIELDS, ""));
}

function git(repo, args) {
    return execFileSync("git", ["-C", repo, ...args], {
        encoding: "utf8",
        stdio: ["ignore", "pipe", "pipe"],
        maxBuffer: 64 * 1024 * 1024,
    });
}

// Returns the git tree hash for index.html, css and assets. For game/js it
// returns a stable SHA-1 over the tracked game/js entries where the generated
// spec-coverage module is replaced by the hash of its normalized content. This
// keeps gameplay runtime trees comparable across proof-register and spec-audit
// commits without weakening the byte check on every other runtime file.
export function computeRuntimeTreeFingerprint(repo, commit, runtimePath) {
    if (!RUNTIME_TREE_PATHS.includes(runtimePath)) {
        throw new Error(`unknown runtime tree path ${runtimePath}`);
    }
    if (runtimePath !== "game/js") {
        return git(repo, ["rev-parse", `${commit}:${runtimePath}`]).trim();
    }
    const listing = git(repo, ["ls-tree", "-r", commit, "--", "game/js"]).trim();
    if (!listing) throw new Error(`commit ${commit} has no game/js tree`);
    const entries = listing.split("\n").map(line => {
        const tab = line.indexOf("\t");
        const meta = line.slice(0, tab);
        const path = line.slice(tab + 1);
        if (path !== `game/${SPEC_COVERAGE_MODULE}`) return line;
        const blob = git(repo, ["show", `${commit}:${path}`]).trimEnd();
        const normalizedSha = createHash("sha1").update(normalizeSpecCoverageText(blob)).digest("hex");
        const fields = meta.split(/\s+/);
        return `${fields[0]} ${fields[1]} ${normalizedSha}\t${path}`;
    });
    return createHash("sha1").update(entries.join("\n")).digest("hex");
}
