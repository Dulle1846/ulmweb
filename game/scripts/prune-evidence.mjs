// Evidence captures are regenerated per release, and every set is committed
// twice - once canonical, once mirrored. Nothing prunes them, so the repository
// keeps a full copy of every visual proof it has ever made. This script reports
// what is old enough to drop and, with --apply, removes it.
//
// It never touches the set the evidence index names: summary.json points at one
// capture directory, and that one is always kept.
import { readdir, readFile, rm, stat } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("../../artifacts/player-session-final", import.meta.url));
const KEEP_PER_KIND = Number(process.env.KEEP_PER_KIND || 2);
const APPLY = process.argv.includes("--apply");

function kindOf(name) {
    if (!name.startsWith("terrain-sharpness")) return null;
    return name.includes("mirror") ? "mirror" : "canonical";
}

async function main() {
    let summary = {};
    try {
        summary = JSON.parse(await readFile(join(ROOT, "summary.json"), "utf8"));
    } catch {
        summary = {};
    }
    // summary.json names the capture directories it needs, under
    // liveTerrainProof and its canonical/mirror halves. Pin every one of them,
    // whatever field it hides in, so pruning can never break the evidence gate.
    const pinned = new Set();
    for (const match of JSON.stringify(summary).matchAll(/terrain-sharpness[a-z-]*(?:-[0-9a-f]{8})?/g)) {
        if (match[0] !== "terrain-sharpness") pinned.add(match[0]);
    }

    const entries = await readdir(ROOT).catch(() => []);
    const sets = [];
    for (const name of entries) {
        const kind = kindOf(name);
        if (!kind) continue;
        const path = join(ROOT, name);
        const info = await stat(path).catch(() => null);
        if (!info || !info.isDirectory()) continue;
        sets.push({ name, kind, path, mtime: info.mtimeMs });
    }

    const byKind = { canonical: [], mirror: [] };
    for (const set of sets) byKind[set.kind].push(set);
    const doomed = [];
    for (const kind of Object.keys(byKind)) {
        byKind[kind].sort((a, b) => b.mtime - a.mtime);
        for (const set of byKind[kind].slice(KEEP_PER_KIND)) {
            if (pinned.has(set.name)) continue;
            doomed.push(set);
        }
    }

    if (!doomed.length) {
        console.log(`Nothing to prune: ${sets.length} capture sets, ${KEEP_PER_KIND} kept per kind.`);
        return;
    }
    for (const set of doomed) {
        console.log(`${APPLY ? "removing" : "would remove"} ${set.path}`);
        if (APPLY) await rm(set.path, { recursive: true, force: true });
    }
    console.log(`${doomed.length} set(s) ${APPLY ? "removed" : "listed"}. Run with --apply to delete.`);
}

await main();
