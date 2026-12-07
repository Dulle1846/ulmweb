import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import {
    GAME_ROOT,
    POINT_IDS,
    PROOF_IDS,
    loadReleaseManifest,
} from "../../scripts/release-manifest.mjs";
import { resolve } from "node:path";

const manifest = loadReleaseManifest();
const proofs = Object.fromEntries(PROOF_IDS.map(id => [
    id,
    JSON.parse(readFileSync(resolve(GAME_ROOT, manifest.proofs[id].path), "utf8")),
]));

function framesFor(id) {
    const proof = proofs[id];
    const byKey = new Map(proof.frames.map(frame => [frame.key, frame]));
    return { proof, byKey, frame: key => {
        const frame = byKey.get(key);
        assert.ok(frame, `${id} proof is missing ${key}`);
        return frame;
    } };
}

function assertPoint(id, point, check) {
    const frames = framesFor(id);
    const used = new Set();
    for (const key of manifest.points[point]) {
        assert.ok(frames.byKey.has(key), `${point} names missing frame ${key} in ${id}`);
    }
    check({
        proof: frames.proof,
        frame: key => {
            used.add(key);
            return frames.frame(key);
        },
    });
    assert.deepEqual(
        [...used].sort(),
        [...manifest.points[point]].sort(),
        `${point} measures a different frame set than the manifest names in ${id}`,
    );
}

test("both release proofs are complete 60-frame evidence sets with manifest-bound points", () => {
    for (const id of PROOF_IDS) {
        const expected = manifest.proofs[id];
        const { proof } = framesFor(id);
        assert.deepEqual(proof.viewport, expected.viewport);
        assert.equal(proof.frames.length, expected.frames);
        assert.equal(new Set(proof.frames.map(frame => frame.key)).size, 60);
        assert.equal(proof.points && Object.keys(proof.points).length, 10);
        assert.deepEqual(Object.keys(proof.points), POINT_IDS);
        assert.equal(proof.zoomTrace.length, 113);
        assert.equal(proof.cameraWindows.manual.length, 3);
        assert.equal(proof.cameraWindows.raf.length, 3);
        for (const camera of [proof.cameraWindows.manual, proof.cameraWindows.raf]) {
            assert.ok(camera.every(entry => entry.frames >= 7 && entry.maxStep <= 0.2));
        }
        assert.equal(proof.bakeParity.length, 3);
        assert.ok(proof.bakeParity.every(entry => entry.mismatches === 0
            && entry.hash === entry.afterHash));
        assert.deepEqual(
            proof.frames.filter(frame => /^forest-fade-0-(52|55|58)$/.test(frame.key))
                .map(frame => frame.forest.frameP95),
            expected.p95,
        );
        assert.ok(expected.p95.every(value => value > 0 && value <= 33));
    }
});

test("1.6.1 to 1.6.5 are measured in the frames the manifest names", () => {
    for (const id of PROOF_IDS) {
        assertPoint(id, "1.6.1", ({ frame, proof }) => {
            assert.ok(frame("building-6").optical.shadow.x < 0);
            assert.ok(frame("building-18").optical.shadow.x > 0);
            assert.ok(frame("building-12").optical.shadow.y < 0);
            assert.equal(frame("building-23").optical.shadow.alpha, 0);
            assert.equal(frame("building-23").buildingShadows, 0);
            assert.equal(frame("building-23").entityShadows, 0);
            assert.ok(frame("person-dusk").entityShadows > 0);
            assert.equal(frame("person-night").entityShadows, 0);
            assert.ok(frame("building-shadow-6").buildingShadows > 0);
            assert.ok(frame("building-shadow-6").optical.shadow.x < 0);
            assert.ok(frame("building-shadow-18").buildingShadows > 0);
            assert.ok(frame("building-shadow-18").optical.shadow.x > 0);
            assert.ok(frame("building-shadow-winter").buildingShadows > 0);
            assert.ok(frame("building-shadow-winter").optical.shadow.x < 0);
            assert.ok(proof.shadowLuma["6"].left.dark < proof.shadowLuma["6"].right.dark);
            assert.ok(proof.shadowLuma["18"].right.dark < proof.shadowLuma["18"].left.dark);
            for (const key of ["building-6", "building-12", "building-18"]) {
                assert.ok(frame(key).buildingShadows > 0);
                assert.ok(frame(key).entityShadows > 0);
            }
        });
        assertPoint(id, "1.6.2", ({ frame }) => {
            assert.equal(frame("building-6").optical.sun.elevation, 0.02);
            assert.equal(frame("building-12").optical.sun.elevation, 1.02);
            const azimuths = ["building-6", "building-12", "building-18", "building-23"]
                .map(key => frame(key).optical.sun.azimuth);
            assert.equal(new Set(azimuths).size, 4);
        });
        assertPoint(id, "1.6.3", ({ frame, proof }) => {
            assert.equal(frame("building-12").optical.nightLights, 0);
            assert.ok(frame("building-18").optical.nightLights > 0);
            assert.ok(frame("building-23").optical.nightLights > 0);
            assert.equal(frame("building-noon-fog").optical.nightLights, 0);
            assert.ok(proof.buildingPixels.night.mean < proof.buildingPixels.noon.mean);
            assert.ok(proof.buildingPixels.night.mean < proof.buildingPixels.dusk.mean);
        });
        assertPoint(id, "1.6.4", ({ frame, proof }) => {
            assert.equal(frame("fog-clear").optical.fogBanks, 0);
            assert.ok(frame("fog").optical.fogBanks >= 3);
            assert.ok(proof.fogPixels.fog.mean > proof.fogPixels.clear.mean);
        });
        assertPoint(id, "1.6.5", ({ frame }) => {
            assert.equal(frame("spring-motes").optical.ambientKind, "pollen");
            assert.ok(frame("spring-motes").optical.ambientMotes > 0);
            assert.notEqual(frame("spring-motes").hash, frame("spring-wind").hash);
        });
    }
});

test("1.6.6 to 1.6.10 are measured in the frames the manifest names", () => {
    for (const id of PROOF_IDS) {
        assertPoint(id, "1.6.6", ({ frame, proof }) => {
            assert.ok(frame("water-a").optical.waterRipples > 0);
            assert.ok(frame("water-b").optical.waterRipples > 0);
            assert.ok(proof.waterPixels.share > 0);
            assert.notEqual(proof.waterCrop.a.signature, proof.waterCrop.b.signature);
            assert.notEqual(frame("water-a").hash, frame("water-b").hash);
        });
        assertPoint(id, "1.6.7", ({ frame }) => {
            assert.equal(frame("spring-motes").optical.ambientKind, "pollen");
            assert.equal(frame("summer-night").optical.ambientKind, "firefly");
            assert.equal(frame("autumn-leaves").optical.ambientKind, "leaf");
            assert.equal(frame("winter-frost").optical.ambientKind, "none");
            for (const key of ["spring-motes", "summer-night", "autumn-leaves"]) {
                assert.ok(frame(key).optical.ambientMotes > 0);
            }
        });
        assertPoint(id, "1.6.8", ({ frame }) => {
            const near = frame("zoom-1").optical.hazeAlpha;
            const mid = frame("zoom-4").optical.hazeAlpha;
            const far = frame("zoom-5").optical.hazeAlpha;
            assert.ok(near > mid && mid > far);
            assert.ok(frame("fog").optical.hazeAlpha > near);
        });
        assertPoint(id, "1.6.9", ({ frame }) => {
            for (const key of ["forest-fade-0-52", "forest-fade-0-55", "forest-fade-0-58"]) {
                const entry = frame(key);
                assert.equal(entry.forest.tiers.treeBlend, 1);
                assert.equal(entry.forest.stats.fadeWrappersCreated, 0);
                assert.ok(entry.forest.stats.treeDraws > 0);
                assert.ok(entry.forest.stats.understoryPasses > 0);
                assert.ok(entry.forest.frameP95 > 0 && entry.forest.frameP95 <= 33);
            }
            assert.ok(frame("forest-fade-0-49").forest.stats.fadeWrappersCreated <= 8);
        });
        assertPoint(id, "1.6.10", ({ frame, proof }) => {
            for (const key of manifest.points["1.6.10"]) {
                assert.ok(Number.isFinite(frame(key).entityLodBlends));
            }
            const centres = proof.lodBoundaries.slice(0, 3).map(entry => entry.centre.entityLodBlends);
            assert.ok(centres.every(value => value > 0));
            assert.equal(proof.lodBoundaries[3].centre.entityLodBlends, 0);
            for (const boundary of proof.lodBoundaries) {
                assert.equal(boundary.samples.length, 5);
                assert.ok(boundary.maxDelta <= boundary.medianDelta * 2.5);
            }
            for (let index = 0; index < 3; index++) {
                const boundary = proof.lodBoundaries[index];
                const rows = proof.zoomTrace.filter(entry => entry.lower === boundary.lower
                    && entry.upper === boundary.upper);
                assert.ok(rows.length >= 7);
                let maxStep = 0;
                for (let row = 1; row < rows.length; row++) {
                    maxStep = Math.max(maxStep, Math.abs(rows[row].weight - rows[row - 1].weight));
                }
                assert.ok(maxStep <= 0.2);
            }
            assert.equal(frame("lod-4-5-2").entityLodBlends, 0);
        });
    }
});
