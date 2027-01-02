// Refresh the narrowly-scoped live-capture staging marker for the exact
// runtime tree currently checked out. This is the documented first-deploy
// stage: it does not claim that the live hosts already serve these bytes.
// After the staged runtime deploys, fresh live captures close the strict gate.
import { createHash } from "node:crypto";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";
import { normalizeSpecCoverageText } from "./runtime-identity.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const GAME = resolve(HERE, "..");
const REPO = resolve(GAME, "..");
const SUMMARY_PATH = resolve(REPO, "artifacts/player-session-final/summary.json");
const sha256 = value => createHash("sha256").update(value).digest("hex");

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
  let bytes = readFileSync(sourcePath);
  if (runtimePath === "js/generated/spec-coverage.js") {
    bytes = Buffer.from(normalizeSpecCoverageText(bytes.toString("utf8")));
  }
  hashes[runtimePath] = sha256(bytes);
};
add("index.html", resolve(GAME, "index.html"));
const excluded = /(^|[\\/])(?:node_modules|tests?|docs?|\.git)(?:[\\/]|$)|\.(?:md|map)$/i;
for (const directory of ["css", "js", "assets"]) {
  const root = resolve(GAME, directory);
  for (const sourcePath of walkFiles(root)) {
    const runtimePath = directory + "/" + relative(root, sourcePath).split("\\").join("/");
    if (!excluded.test(runtimePath)) add(runtimePath, sourcePath);
  }
}
const manifestPath = resolve(GAME, "release-manifest.json");
const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
add("release-manifest.json", manifestPath);
for (const proof of Object.values(manifest.proofs || {})) {
  for (const key of ["path", "sheet"]) {
    const sourcePath = resolve(GAME, proof[key]);
    add("proofs/" + basename(sourcePath), sourcePath);
  }
}
const names = Object.keys(hashes).sort();
const runtimeHash = sha256(names.map(name => name + "\0" + hashes[name] + "\n").join(""));
const packageData = JSON.parse(readFileSync(resolve(GAME, "package.json"), "utf8"));
const summary = JSON.parse(readFileSync(SUMMARY_PATH, "utf8"));
const staging = summary.liveCaptureStaging;
if (!staging || staging.version !== packageData.version || !staging.tree) {
  throw new Error("The existing liveCaptureStaging marker is missing or does not match package.json; refusing to invent a staging release.");
}
staging.stagedRuntimeHash = runtimeHash;
staging.stagedCommit = execFileSync("git", ["rev-parse", "HEAD"], { cwd: REPO, encoding: "utf8" }).trim();
staging.stagedCommitDate = execFileSync("git", ["show", "-s", "--format=%cI", "HEAD"], { cwd: REPO, encoding: "utf8" }).trim();
staging.startedAt = new Date().toISOString();
writeFileSync(SUMMARY_PATH, JSON.stringify(summary, null, 2) + "\n");
console.log(JSON.stringify({ version: staging.version, tree: staging.tree, stagedCommit: staging.stagedCommit, runtimeHash, runtimeFileCount: names.length }, null, 2));
