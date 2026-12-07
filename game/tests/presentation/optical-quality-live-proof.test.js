import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const proof = JSON.parse(readFileSync(new URL(
    "../../docs/terrain-reference/optical-quality-live-3.113.25.json",
    import.meta.url
), "utf8"));

const frame = key => {
    const entry = proof.frames.find(candidate => candidate.key === key);
    assert.ok(entry, `${key} must exist in the live proof`);
    return entry;
};

const close = (actual, expected, epsilon = 1e-9) => {
    assert.ok(Math.abs(actual - expected) <= epsilon,
        `${actual} must stay within ${epsilon} of ${expected}`);
};

test("the live optical proof names the deployed release and covers every point", () => {
    assert.equal(proof.source.mode, "deployed");
    assert.equal(proof.source.url, "https://kings-and-cards.pages.dev");
    assert.equal(proof.source.version.version, "3.113.25");
    assert.equal(proof.source.version.commit, "6e323d22f34252a03d76e9f911c2c237258e982d");
    assert.equal(proof.frames.length, 60);
    assert.equal(new Set(proof.frames.map(entry => entry.key)).size, 60);
    assert.ok(proof.frames.every(entry => entry.terrain.canvas.width === 586
        && entry.terrain.canvas.height === 481));

    assert.deepEqual(Object.keys(proof.points), [
        "1.6.1", "1.6.2", "1.6.3", "1.6.4", "1.6.5",
        "1.6.6", "1.6.7", "1.6.8", "1.6.9", "1.6.10"
    ]);
    for (const [id, text] of Object.entries(proof.points)) {
        assert.equal(typeof text, "string", `${id} is documented`);
        assert.ok(text.length > 0, `${id} has acceptance text`);
    }
});

test("the live optical proof pins the measured sun, shadow, fog and water evidence", () => {
    const dawn = frame("building-6");
    const noon = frame("building-12");
    const dusk = frame("building-18");
    const night = frame("building-23");
    assert.equal(dawn.optical.sun.elevation, 0.02);
    assert.equal(noon.optical.sun.elevation, 1.02);
    assert.equal(dawn.optical.shadow.x, -56);
    assert.equal(dusk.optical.shadow.x, 56);
    close(noon.optical.shadow.reach, 25.024);
    assert.ok(noon.optical.shadow.y < -18);
    for (const [entry, hulls] of [[dawn, 6], [noon, 6], [dusk, 6]]) {
        assert.equal(entry.buildingShadows, hulls);
        assert.equal(entry.entityShadows, hulls);
    }
    assert.equal(night.optical.shadow.alpha, 0);
    assert.equal(night.buildingShadows, 0);
    assert.equal(night.entityShadows, 0);
    assert.equal(night.optical.nightLights, 2);
    assert.equal(frame("person-night").entityShadows, 0);
    assert.equal(frame("person-dusk").entityShadows, 7);

    const winter = frame("building-shadow-winter");
    const summer = frame("building-shadow-6");
    assert.equal(winter.optical.shadow.reach, summer.optical.shadow.reach);
    assert.ok(winter.optical.shadow.softness > summer.optical.shadow.softness);
    assert.ok(winter.optical.shadow.elevation < summer.optical.shadow.elevation);
    assert.notEqual(winter.hash, summer.hash);

    const fog = frame("fog");
    const clear = frame("fog-clear");
    assert.equal(fog.optical.fogBanks, 6);
    assert.equal(clear.optical.fogBanks, 0);
    assert.ok(fog.optical.hazeAlpha > 0.2);
    assert.ok(proof.fogPixels.fog.mean - proof.fogPixels.clear.mean > 7);

    const waterA = frame("water-a");
    const waterB = frame("water-b");
    assert.equal(waterA.optical.waterRipples, 5);
    assert.equal(waterB.optical.waterRipples, 5);
    for (const crop of [proof.waterCrop.a, proof.waterCrop.b]) {
        assert.ok(crop.blue >= 60000 && crop.blue <= 66000);
    }
    assert.notEqual(proof.waterCrop.a.signature, proof.waterCrop.b.signature);
    assert.ok(proof.waterPixels.share > 0.5);
    assert.notEqual(waterA.hash, waterB.hash);
});

test("the live optical proof pins the forest band, LOD handoffs, fog lift and seasonal particles", () => {
    const fade = [0.52, 0.55, 0.58].map(zoom => frame(`forest-fade-${String(zoom).replace(".", "-")}`));
    for (const entry of fade) {
        assert.equal(entry.forest.tiers.detailStep, 2);
        assert.equal(entry.forest.tiers.referenceDetailStep, 2);
        assert.equal(entry.forest.tiers.treeBlend, 1);
        assert.equal(entry.forest.tiers.clusterLod, "canopy");
        assert.equal(entry.forest.stats.fadeWrappersCreated, 0);
        assert.equal(entry.forest.stats.understoryPasses, 62);
        assert.ok(entry.forest.frameP95 >= 15 && entry.forest.frameP95 <= 20);
        assert.ok(entry.forest.frameP95 <= 33);
    }
    assert.equal(fade[0].forest.stats.treeDraws, 853);
    assert.equal(fade[1].forest.stats.treeDraws, 757);
    assert.equal(fade[2].forest.stats.treeDraws, 757);

    const transition = frame("forest-fade-0-49");
    assert.equal(transition.forest.stats.fadeWrappersCreated, 2);
    assert.ok(transition.forest.stats.fadeWrappersReused > 500);
    close(transition.forest.tiers.treeBlend, 0.5);

    assert.deepEqual(proof.bakeParity.map(entry => entry.zoom), [0.52, 0.55, 0.58]);
    for (const entry of proof.bakeParity) {
        assert.equal(entry.mismatches, 0);
        assert.equal(entry.hash, entry.afterHash);
        assert.equal(entry.buildProof.staged, true);
        assert.equal(entry.buildProof.stats.fadeWrappersCreated, 0);
    }

    const thresholds = [0.14, 0.55, 1.55, 4.4];
    assert.deepEqual(proof.lodBoundaries.map(entry => entry.threshold), thresholds);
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
    assert.deepEqual(proof.lodBoundaries.map(entry => entry.centre.entityLodBlends), [26, 50, 19, 0]);

    const zooms = ["zoom-1", "zoom-2", "zoom-3", "zoom-4", "zoom-5"].map(frame);
    assert.deepEqual(zooms.map(entry => entry.optical.budget.moteCount), [7, 14, 21, 27, 32]);
    assert.deepEqual(zooms.map(entry => entry.optical.budget.waterCount), [66, 97, 126, 149, 170]);
    assert.deepEqual(zooms.map(entry => entry.optical.budget.nightLightCount), [16, 44, 71, 93, 112]);
    assert.ok(zooms[0].optical.hazeAlpha > zooms[3].optical.hazeAlpha);
    assert.ok(zooms[3].optical.hazeAlpha > zooms[4].optical.hazeAlpha);
    assert.ok(frame("fog").optical.hazeAlpha > zooms[0].optical.hazeAlpha);
    assert.equal(proof.zoomTrace.length, 113);

    assert.equal(frame("spring-motes").optical.ambientKind, "pollen");
    assert.notEqual(frame("spring-motes").hash, frame("spring-wind").hash);
    assert.equal(frame("summer-night").optical.ambientKind, "firefly");
    assert.equal(frame("autumn-leaves").optical.ambientKind, "leaf");
    for (const key of ["spring-motes", "summer-night", "autumn-leaves"]) {
        assert.equal(frame(key).optical.ambientMotes, 23);
    }
    assert.equal(frame("winter-frost").label, "Winter · snow-covered");
    assert.equal(frame("winter-frost").optical.ambientKind, "none");
    assert.equal(frame("winter-frost").optical.ambientMotes, 0);

    assert.equal(proof.buildingPixels.noon.mean > 114, true);
    assert.equal(proof.buildingPixels.dusk.mean > proof.buildingPixels.noon.mean, true);
    assert.equal(proof.buildingPixels.night.mean < 82, true);
});
