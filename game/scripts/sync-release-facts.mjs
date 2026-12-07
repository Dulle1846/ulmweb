import { readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";

import {
    GAME_ROOT,
    RELEASE_FACTS_END,
    RELEASE_FACTS_START,
    loadReleaseManifest,
    renderReleaseFacts,
    validateReleaseManifest,
} from "./release-manifest.mjs";

const files = [
    resolve(GAME_ROOT, "docs/OPTICAL_QUALITY.md"),
    resolve(GAME_ROOT, "CHANGELOG.md")
];

const manifest = loadReleaseManifest();
validateReleaseManifest(manifest, {
    packageVersion: JSON.parse(await readFile(resolve(GAME_ROOT, "package.json"), "utf8")).version,
});

const block = `${RELEASE_FACTS_START}\n${renderReleaseFacts(manifest)}\n${RELEASE_FACTS_END}`;
for (const file of files) {
    const text = await readFile(file, "utf8");
    const start = text.indexOf(RELEASE_FACTS_START);
    const end = text.indexOf(RELEASE_FACTS_END);
    if (start < 0 || end < start) {
        throw new Error(`${file} has no ${RELEASE_FACTS_START} / ${RELEASE_FACTS_END} block.`);
    }
    const updated = text.slice(0, start) + block + text.slice(end + RELEASE_FACTS_END.length);
    await writeFile(file, updated);
    console.log(`Synced release facts into ${file}`);
}
