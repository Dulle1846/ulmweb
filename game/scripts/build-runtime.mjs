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
    commit: process.env.GITHUB_SHA || process.env.CF_PAGES_COMMIT_SHA || process.env.BUILD_COMMIT || gitValue(["rev-parse", "HEAD"]) || "unknown",
    branch: process.env.GITHUB_REF_NAME || process.env.CF_PAGES_BRANCH || process.env.BUILD_BRANCH || gitValue(["rev-parse", "--abbrev-ref", "HEAD"]) || "unknown",
    builtAt: new Date().toISOString(),
    source: process.env.GITHUB_ACTIONS === "true" ? "github-actions" : process.env.CF_PAGES === "1" ? "cloudflare-pages" : "local",
    // The live release SHA. The committed audit JSON names the evidence commit
    // it was generated from instead; /version.json is the release authority.
    releaseCommit: process.env.GITHUB_SHA || process.env.CF_PAGES_COMMIT_SHA || process.env.BUILD_COMMIT || gitValue(["rev-parse", "HEAD"]) || null,
    releaseManifest: releaseManifest ? "/release-manifest.json" : null,
    releaseManifestVersion: releaseManifest?.version || null
};
buildInfo.releaseCommit = buildInfo.commit;

function parseCoverageModule(text, label) {
    const start = text.indexOf("{");
    const end = text.lastIndexOf("}");
    if (start < 0 || end <= start) throw new Error(`${label} has no coverage object`);
    try {
        return JSON.parse(text.slice(start, end + 1));
    } catch (error) {
        throw new Error(`${label} is not valid JSON: ${error.message}`);
    }
}

function assertSharedAuditFields(source, packaged, label) {
    for (const field of ["evidenceCommit", "sourceState", "sourceHash"]) {
        if (source[field] !== packaged[field]) {
            throw new Error(`${label} ${field} ${packaged[field]} does not match source ${source[field]}`);
        }
    }
    if (JSON.stringify(source.totals) !== JSON.stringify(packaged.totals)) {
        throw new Error(`${label} totals do not match the source audit`);
    }
}

// Packaged and committed audits make different, explicit claims. The committed
// JSON says which evidence commit produced it. The packaged module also says
// which release commit is serving it. They must agree on every shared field.
if (!/^[0-9a-f]{40}$/i.test(String(buildInfo.commit))) {
    throw new Error(`Runtime audit needs a full commit SHA, got ${buildInfo.commit}`);
}
const headCommit = gitValue(["rev-parse", "HEAD"]);
if (headCommit !== buildInfo.commit) {
    throw new Error(`Runtime commit ${buildInfo.commit} is not HEAD ${headCommit || "(unknown)"}`);
}
const sourceAudit = JSON.parse(await readFile(join(GAME_ROOT, "docs", "spec-coverage.json"), "utf8"));
if (!/^[0-9a-f]{40}$/i.test(String(sourceAudit.evidenceCommit || ""))) {
    throw new Error("Committed audit has no evidenceCommit SHA");
}
if (sourceAudit.sourceState !== "committed-tree") {
    throw new Error(`Committed audit sourceState is ${sourceAudit.sourceState}, not committed-tree`);
}
const sourceModule = parseCoverageModule(
    await readFile(join(GAME_ROOT, "js", "generated", "spec-coverage.js"), "utf8"),
    "Committed audit module"
);
assertSharedAuditFields(sourceAudit, sourceModule, "Committed audit module");
const auditedPaths = [...new Set((sourceAudit.sections || []).flatMap(section => [
    section.source,
    section.file,
    ...(section.consumers || []).map(consumer => consumer.file),
    ...(section.tests || []).map(testFile => testFile.file)
]).filter(Boolean))];
if (auditedPaths.length) {
    const dirty = gitValue(["status", "--porcelain", "--untracked-files=no", "--", ...auditedPaths]);
    if (dirty) throw new Error(`Audited source paths are dirty:\n${dirty}`);
}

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
        },
    });
}

const runtimeAuditPath = join(OUTPUT_ROOT, "js", "generated", "spec-coverage.js");
let runtimeAuditText = await readFile(runtimeAuditPath, "utf8");
const releaseLine = `  "releaseCommit": "${buildInfo.commit}",`;
if (runtimeAuditText.includes('"releaseCommit"')) {
    runtimeAuditText = runtimeAuditText.replace(/"releaseCommit": "[^"]+"/, `"releaseCommit": "${buildInfo.commit}"`);
} else {
    runtimeAuditText = runtimeAuditText.replace(/(\n\s*"evidenceCommit": "[^"]+",)/, `$1\n${releaseLine}`);
}
await writeFile(runtimeAuditPath, runtimeAuditText);
const packagedAudit = parseCoverageModule(runtimeAuditText, "Packaged audit module");
assertSharedAuditFields(sourceAudit, packagedAudit, "Packaged audit module");
if (packagedAudit.releaseCommit !== buildInfo.commit) {
    throw new Error(`Packaged audit releaseCommit ${packagedAudit.releaseCommit} does not match ${buildInfo.commit}`);
}

const files = await listFiles(OUTPUT_ROOT);
if (!files.includes("index.html")) {
    throw new Error("Runtime package is missing index.html");
}

// A paused still sharpens by changing the backing density only. Read the
// packaged modules, not the source tree, so the deploy gate proves the files
// that are about to be served cannot reopen fog while the view settles.
for (const runtimePath of [
    "js/app/game-loop.js",
    "js/presentation/camera.js",
    "js/presentation/rendering/terrain.js",
    "js/presentation/rendering/coast-render.js",
    "js/presentation/rendering/optical-atmosphere.js",
]) {
    const packaged = await readFile(join(OUTPUT_ROOT, runtimePath), "utf8");
    if (/\brevealArea\s*\(/.test(packaged)) {
        throw new Error(`Runtime ${runtimePath} calls revealArea() on the rest-sharp path`);
    }
    if (runtimePath.endsWith("terrain.js")) {
        // The packaged terrain pass must call the live coast painter and the
        // live wildlife gate. Dead glint/foam helpers are not accepted as a
        // substitute: they no longer exist, and the guard rejects a return.
        if (/\bdrawWaterGlint\b|\bdrawShoreFoam\b|\blandWithinTiles\b/.test(packaged)) {
            throw new Error(`Runtime ${runtimePath} still carries a dead water painter or helper`);
        }
        if (!packaged.includes("drawCoastWater(ctx, px, py, cellPx, coast, s1, s2, s3, tick)")
            || !packaged.includes("coastalShore, waterDetailVisibleForCell(cellPx)")) {
            throw new Error(`Runtime ${runtimePath} does not call the live coast water and wildlife passes`);
        }
        if (packaged.includes("surfShore") || packaged.includes("waterVisible")) {
            throw new Error(`Runtime ${runtimePath} still gates the coast water on a far-water flag`);
        }
        const policyPath = "js/presentation/rendering/water-detail.js";
        const policy = await readFile(join(OUTPUT_ROOT, policyPath), "utf8");
        const thresholdCopies = policy.match(/\bconst\s+cssZoom\b/g)?.length || 0;
        if (thresholdCopies !== 1) {
            throw new Error(`Runtime ${policyPath} has ${thresholdCopies} cssZoom declarations; the policy must own the only threshold`);
        }
    }
    // The moving ripple is the remaining live pale painter. A bundle that
    // loses its gate brings the tile-period lattice back at coast/river zoom.
    if (runtimePath.endsWith("optical-atmosphere.js")
        && !packaged.includes("waterDetailVisibleAt(zoom, state.renderScale)")) {
        throw new Error(`Runtime ${runtimePath} lost the live ripple gate`);
    }
    if (runtimePath.endsWith("coast-render.js")) {
        if (/\bwavePath\b|\bwaterVisible\b/.test(packaged)) {
            throw new Error(`Runtime ${runtimePath} still carries a conditional wave/surf path`);
        }
        if (!packaged.includes("profile.landform.reef")
            || !packaged.includes("profile.landform.sandbank")
            || !packaged.includes("profile.climate.ice")) {
            throw new Error(`Runtime ${runtimePath} lost a restored coast detail mark`);
        }
        if (!packaged.includes("detailRoll") || !packaged.includes("showDetail")) {
            throw new Error(`Runtime ${runtimePath} lost the sparse coast-detail gate`);
        }
        if (!packaged.includes("fauna.length && faunaVisible")) {
            throw new Error(`Runtime ${runtimePath} lost the coastal wildlife gate`);
        }
    }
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
