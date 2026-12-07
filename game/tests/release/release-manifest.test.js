import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import test from "node:test";

import {
    GAME_ROOT,
    POINT_IDS,
    PROOF_IDS,
    extractReleaseFacts,
    loadReleaseManifest,
    renderReleaseFacts,
    validateReleaseManifest,
} from "../../scripts/release-manifest.mjs";

const packageVersion = JSON.parse(readFileSync(resolve(GAME_ROOT, "package.json"), "utf8")).version;
const manifest = loadReleaseManifest();

test("the release manifest is the single, validated source for version and proof artifacts", () => {
    validateReleaseManifest(manifest, { packageVersion });
    assert.equal(manifest.version, packageVersion);
    assert.deepEqual(Object.keys(manifest.points), POINT_IDS);
    assert.deepEqual(Object.keys(manifest.proofs).sort(), [...PROOF_IDS].sort());
    for (const id of PROOF_IDS) {
        const proof = JSON.parse(readFileSync(resolve(GAME_ROOT, manifest.proofs[id].path), "utf8"));
        assert.deepEqual(proof.viewport, manifest.proofs[id].viewport);
        assert.equal(proof.frames.length, manifest.proofs[id].frames);
        assert.deepEqual(
            proof.frames.filter(frame => /^forest-fade-0-(52|55|58)$/.test(frame.key))
                .map(frame => frame.forest.frameP95),
            manifest.proofs[id].p95,
        );
    }
});

test("a finalized release renders both proofs and the exact deploy identity", () => {
    if (!manifest.finalized) return;
    assert.match(manifest.runtime.commit, /^[0-9a-f]{40}$/);
    const text = renderReleaseFacts(manifest);
    assert.match(text, new RegExp(manifest.version.replaceAll(".", "\\.")));
    assert.match(text, new RegExp(manifest.runtime.commit.slice(0, 7)));
    assert.match(text, new RegExp(`${manifest.runtime.tests.pass}/${manifest.runtime.tests.tests}`));
    for (const id of PROOF_IDS) {
        assert.match(text, new RegExp(`${manifest.proofs[id].viewport.width}×${manifest.proofs[id].viewport.height}`));
        assert.match(text, new RegExp(manifest.proofs[id].livePath.split("/").at(-1).replaceAll(".", "\\.")));
    }
});

test("the optical doc and changelog consume the generated manifest block without drift", () => {
    if (!manifest.finalized) return;
    const expected = renderReleaseFacts(manifest);
    for (const file of ["docs/OPTICAL_QUALITY.md", "CHANGELOG.md"]) {
        const text = readFileSync(resolve(GAME_ROOT, file), "utf8");
        assert.equal(extractReleaseFacts(text), expected, `${file} release facts drifted from the manifest`);
    }
});
