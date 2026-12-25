// Builds artifacts/player-session-final/runtime-equivalence-<short>.json for a
// live release: hashes the shipped runtime from source, fetches every runtime
// file plus /version.json from both public hosts and records whether every
// served byte matches. Usage:
//   node tools/release/build-runtime-equivalence.mjs <commit> <version> <outFile> [sharedCommit ...]
// Every sharedCommit is checked in real git history and recorded in
// gitRuntimeTreeHashes.commits beside the live commit. The generated
// spec-coverage module's volatile audit metadata is normalized out of the
// runtime content hash and the game/js tree fingerprint; see
// game/scripts/runtime-identity.mjs.
import { createHash } from "node:crypto";
import { readdirSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { basename, dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
    RUNTIME_TREE_PATHS,
    computeRuntimeTreeFingerprint,
    normalizeSpecCoverageText,
} from "../../game/scripts/runtime-identity.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(HERE, "../..");
const GAME = join(REPO, "game");
const [commitArg, versionArg, outArg, ...sharedArgs] = process.argv.slice(2);
const commit = String(commitArg || "").toLowerCase();
const version = String(versionArg || "");
const runtimeCodeCommit = String(process.env.KAC_RUNTIME_CODE_COMMIT || commit).toLowerCase();
const servedVersionCommit = String(process.env.KAC_SERVED_VERSION_COMMIT || commit).toLowerCase();
const sharedCommits = [...new Set([commit, ...sharedArgs.map(value => String(value).toLowerCase())])];
if (!/^[0-9a-f]{40}$/.test(commit) || !/^[0-9a-f]{40}$/.test(runtimeCodeCommit)
    || !/^\d+\.\d+\.\d+$/.test(version) || !outArg
    || sharedCommits.some(value => !/^[0-9a-f]{40}$/.test(value))) {
    console.error("usage: build-runtime-equivalence.mjs <40-hex-commit> <version> <outFile> [40-hex-shared-commit ...]");
    process.exit(2);
}
const treeHashesByCommit = {};
const baseTrees = {};
for (const runtimePath of RUNTIME_TREE_PATHS) {
    baseTrees[runtimePath] = computeRuntimeTreeFingerprint(REPO, commit, runtimePath);
}
for (const shared of sharedCommits) {
    const trees = {};
    for (const runtimePath of RUNTIME_TREE_PATHS) {
        trees[runtimePath] = shared === commit
            ? baseTrees[runtimePath]
            : computeRuntimeTreeFingerprint(REPO, shared, runtimePath);
        if (trees[runtimePath] !== baseTrees[runtimePath]) {
            console.error(`runtime tree ${runtimePath} differs between ${commit} and ${shared}; shared claim refused`);
            process.exit(1);
        }
    }
    treeHashesByCommit[shared] = trees;
}
// The runtime code commit is recorded even when it is not claimed as a shared
// commit, so the evidence gate can compare its git runtime tree with the live
// proof commit without widening the shared claim.
if (!treeHashesByCommit[runtimeCodeCommit]) {
    const trees = {};
    for (const runtimePath of RUNTIME_TREE_PATHS) {
        trees[runtimePath] = runtimeCodeCommit === commit
            ? baseTrees[runtimePath]
            : computeRuntimeTreeFingerprint(REPO, runtimeCodeCommit, runtimePath);
        if (trees[runtimePath] !== baseTrees[runtimePath]) {
            console.error(`runtime tree ${runtimePath} differs between ${commit} and runtime code commit ${runtimeCodeCommit}; equivalence refused`);
            process.exit(1);
        }
    }
    treeHashesByCommit[runtimeCodeCommit] = trees;
}
const HOSTS = {
    canonical: "https://kings-and-cards.pages.dev",
    mirror: "https://dulle1846.github.io/ulmweb",
};
const sha256 = data => createHash("sha256").update(data).digest("hex");

function walkFiles(directory) {
    const files = [];
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
        const full = join(directory, entry.name);
        if (entry.isDirectory()) files.push(...walkFiles(full));
        else if (entry.isFile()) files.push(full);
    }
    return files;
}

const hashes = {};
const add = (runtimePath, sourcePath) => {
    let text = readFileSync(sourcePath);
    if (runtimePath === "js/generated/spec-coverage.js") text = normalizeSpecCoverageText(text);
    hashes[runtimePath] = sha256(text);
};
add("index.html", resolve(GAME, "index.html"));
const excluded = /(^|[\\/])(?:node_modules|tests?|docs?|\.git)(?:[\\/]|$)|\.(?:md|map)$/i;
for (const directory of ["css", "js", "assets"]) {
    const root = join(GAME, directory);
    for (const sourcePath of walkFiles(root)) {
        const runtimePath = `${directory}/${relative(root, sourcePath).split("\\").join("/")}`;
        if (!excluded.test(runtimePath)) add(runtimePath, sourcePath);
    }
}
const manifestText = readFileSync(join(GAME, "release-manifest.json"));
add("release-manifest.json", join(GAME, "release-manifest.json"));
const manifest = JSON.parse(manifestText.toString("utf8"));
for (const proof of Object.values(manifest.proofs || {})) {
    for (const key of ["path", "sheet"]) {
        const sourcePath = resolve(GAME, proof[key]);
        add(`proofs/${basename(sourcePath)}`, sourcePath);
    }
}
const names = Object.keys(hashes).sort();
const runtimeHash = sha256(names.map(name => `${name}\0${hashes[name]}\n`).join(""));

async function fetchFile(url) {
    const response = await fetch(url, { cache: "no-store" });
    if (!response.ok) return { ok: false, status: response.status };
    return { ok: true, bytes: Buffer.from(await response.arrayBuffer()) };
}

async function checkHost(side, base, rev) {
    const versionResult = await fetchFile(`${base}/version.json?rev=${rev}`);
    if (!versionResult.ok) throw new Error(`${side} /version.json HTTP ${versionResult.status}`);
    const served = JSON.parse(versionResult.bytes.toString("utf8"));
    if (String(served.commit || "").toLowerCase() !== servedVersionCommit) throw new Error(`${side} serves commit ${served.commit}, expected ${servedVersionCommit}`);
    if (String(served.version) !== version) throw new Error(`${side} serves version ${served.version}, expected ${version}`);
    if (String(served.releaseCommit || "").toLowerCase() !== servedVersionCommit) throw new Error(`${side} releaseCommit ${served.releaseCommit}, expected ${servedVersionCommit}`);
    const manifestResult = await fetchFile(`${base}/release-manifest.json?rev=${rev}`);
    const normalizedManifestMatches = manifestResult.ok && sha256(manifestResult.bytes) === sha256(manifestText);
    let filesMatched = 1; // /version.json itself
    let missing = 0;
    let mismatched = 0;
    const queue = names.slice();
    const failures = [];
    const worker = async () => {
        while (queue.length) {
            const name = queue.shift();
            const result = await fetchFile(`${base}/${name}?rev=${rev}`);
            if (!result.ok) {
                missing += 1;
                failures.push(`missing ${name} HTTP ${result.status}`);
                continue;
            }
            let bytes = result.bytes;
            if (name === "js/generated/spec-coverage.js") bytes = normalizeSpecCoverageText(bytes);
            if (sha256(bytes) === hashes[name]) filesMatched += 1;
            else {
                mismatched += 1;
                failures.push(`mismatch ${name}`);
            }
        }
    };
    await Promise.all(Array.from({ length: 10 }, worker));
    return {
        host: base,
        commit,
        servedVersionCommit: String(served.commit).toLowerCase(),
        version: String(served.version),
        filesChecked: names.length + 1,
        filesMatched,
        missing,
        mismatched,
        servedVersionJsonSha256: sha256(versionResult.bytes),
        normalizedRuntimeFileCount: names.length,
        normalizedRuntimeHash: runtimeHash,
        normalizedManifestMatches,
        failures,
    };
}

const rev = commit.slice(0, 8);
const hosts = {};
for (const side of ["canonical", "mirror"]) {
    const result = await checkHost(side, HOSTS[side], rev);
    const { failures, ...clean } = result;
    hosts[side] = clean;
    console.log(side, JSON.stringify(clean), failures.length ? failures.slice(0, 12) : "");
    if (failures.length) process.exitCode = 1;
}
const keyModules = {};
for (const key of ["index.html", "js/app/main.js", "js/presentation/weak-pan.js", "js/world/chunk-generation.js",
    "js/world/chunk-store.js", "js/world/world.js", "js/world/frontier.js", "js/world/geography.js",
    "js/world/world-regions.js", "js/world/biome-generation.js", "js/presentation/rendering/terrain.js"]) {
    keyModules[key] = hashes[key];
}
const artifact = {
    schemaVersion: 1,
    kind: "runtime-asset-equivalence",
    generatedAt: new Date().toISOString(),
    version,
    captureCommit: commit,
    runtimeCodeCommit,
    liveCommit: commit,
    servedVersionCommit,
    runtimeHash,
    runtimeHashAlgorithm: `SHA-256 of sorted '<path>\\0<sha256(file)>\\n' lines for the ${names.length} served runtime files; /version.json is verified separately. The volatile audit metadata lines (releaseCommit, evidenceCommit, generatedAt, baseCommitDate, sourceState, sourceHash) in js/generated/spec-coverage.js are removed before hashing; the generated gameplay module around them must match byte for byte.`,
    runtimeFileCount: names.length,
    servedPackageFileCount: names.length + 1,
    files: hashes,
    gitRuntimeTreeHashes: {
        runtimePaths: RUNTIME_TREE_PATHS,
        sharedCommits,
        commits: treeHashesByCommit,
        identicalAcrossCommits: true,
        normalization: "game/index.html, game/css and game/assets are raw git tree hashes. game/js is a SHA-1 of the tracked entries where js/generated/spec-coverage.js is replaced by the SHA-1 of its audit-metadata-normalized content.",
    },
    hosts,
    keyModuleSha256: keyModules,
    specCoverage: {
        path: "js/generated/spec-coverage.js",
        normalizedSha256: hashes["js/generated/spec-coverage.js"],
        note: "The build injects releaseCommit into js/generated/spec-coverage.js and the closing proof register refreshes its audit metadata; every other byte matches the source runtime.",
    },
};
const outFile = resolve(REPO, outArg);
mkdirSync(dirname(outFile), { recursive: true });
writeFileSync(outFile, `${JSON.stringify(artifact, null, 2)}\n`);
console.log("wrote", relative(REPO, outFile), "runtimeHash", runtimeHash, "files", names.length);
