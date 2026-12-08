// Build the runtime-only static package consumed by the Pages deployment.
// The game is intentionally static: no bundler or Worker runtime is involved.
import { execFileSync } from "node:child_process";
import { cp, mkdir, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const GAME_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const OUTPUT_ROOT = join(GAME_ROOT, "artifacts", "kings-and-cards-deploy", "public");
const RUNTIME_DIRS = ["css", "js", "assets"];
const EXCLUDED = /(^|[\\/])(?:node_modules|tests?|docs?|\.git)(?:[\\/]|$)|\.(?:md|map)$/i;

function gitValue(args) {
    try {
        return execFileSync("git", args, {
            cwd: GAME_ROOT,
            encoding: "utf8",
            stdio: ["ignore", "pipe", "ignore"]
        }).trim();
    } catch {
        return "";
    }
}

const packageInfo = JSON.parse(await readFile(join(GAME_ROOT, "package.json"), "utf8"));
let releaseManifest = null;
try {
    releaseManifest = JSON.parse(await readFile(join(GAME_ROOT, "release-manifest.json"), "utf8"));
    if (releaseManifest.version !== packageInfo.version) {
        throw new Error(`release manifest version ${releaseManifest.version} does not match package ${packageInfo.version}`);
    }
} catch (error) {
    if (error?.code !== "ENOENT") throw error;
}
const buildInfo = {
    version: packageInfo.version,
    // commit is always the live docs/test head. releaseCommit is the runtime
    // tree the full matrix and both optical proofs actually measured.
    // BUILD_COMMIT is explicit for workflow_run mirrors, where GITHUB_SHA can
    // name the default branch's newest commit instead of the certified one.
    commit: process.env.BUILD_COMMIT || process.env.GITHUB_SHA || process.env.CF_PAGES_COMMIT_SHA || gitValue(["rev-parse", "HEAD"]) || "unknown",
    branch: process.env.BUILD_BRANCH || process.env.GITHUB_REF_NAME || process.env.CF_PAGES_BRANCH || gitValue(["rev-parse", "--abbrev-ref", "HEAD"]) || "unknown",
    builtAt: new Date().toISOString(),
    source: process.env.GITHUB_ACTIONS === "true" ? "github-actions" : process.env.CF_PAGES === "1" ? "cloudflare-pages" : "local",
    releaseCommit: releaseManifest?.runtime?.commit || null,
    releaseManifest: releaseManifest ? "/release-manifest.json" : null,
    releaseManifestVersion: releaseManifest?.version || null
};

async function listFiles(directory, root = directory) {
    const entries = await readdir(directory, { withFileTypes: true });
    const files = [];
    for (const entry of entries) {
        const fullPath = join(directory, entry.name);
        if (entry.isDirectory()) {
            files.push(...await listFiles(fullPath, root));
        } else if (entry.isFile()) {
            files.push(relative(root, fullPath).split("\\").join("/"));
        }
    }
    return files;
}

await rm(OUTPUT_ROOT, { recursive: true, force: true });
await mkdir(OUTPUT_ROOT, { recursive: true });

await cp(join(GAME_ROOT, "index.html"), join(OUTPUT_ROOT, "index.html"));
await writeFile(join(OUTPUT_ROOT, "version.json"), `${JSON.stringify(buildInfo, null, 2)}\n`);
if (releaseManifest) {
    await cp(join(GAME_ROOT, "release-manifest.json"), join(OUTPUT_ROOT, "release-manifest.json"));
    await mkdir(join(OUTPUT_ROOT, "proofs"), { recursive: true });
    for (const proof of Object.values(releaseManifest.proofs)) {
        await cp(join(GAME_ROOT, proof.path), join(OUTPUT_ROOT, "proofs", proof.path.split("/").at(-1)));
        await cp(join(GAME_ROOT, proof.sheet), join(OUTPUT_ROOT, "proofs", proof.sheet.split("/").at(-1)));
    }
}
for (const directory of RUNTIME_DIRS) {
    await cp(join(GAME_ROOT, directory), join(OUTPUT_ROOT, directory), {
        recursive: true,
        filter(source) {
            const rel = relative(GAME_ROOT, source).split("\\").join("/");
            return !EXCLUDED.test(rel);
        }
    });
}

const files = await listFiles(OUTPUT_ROOT);
if (!files.includes("index.html")) {
    throw new Error("Runtime package is missing index.html");
}

const forbidden = files.filter(file =>
    /(^|\/)(?:node_modules|tests?|docs?)(?:\/|$)|\.(?:md|map)$/i.test(file)
);
if (forbidden.length) {
    throw new Error(`Runtime package contains non-public files:\n${forbidden.join("\n")}`);
}

const bytes = (await Promise.all(files.map(file => stat(join(OUTPUT_ROOT, file)))))
    .reduce((total, entry) => total + entry.size, 0);
console.log(`Built ${files.length} runtime files (${(bytes / 1024 / 1024).toFixed(2)} MiB) in ${relative(GAME_ROOT, OUTPUT_ROOT)}`);
console.log(`Version marker: commit=${buildInfo.commit} branch=${buildInfo.branch} builtAt=${buildInfo.builtAt}`);
