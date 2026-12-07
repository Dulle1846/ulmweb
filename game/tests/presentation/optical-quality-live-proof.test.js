import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const proof = JSON.parse(readFileSync(new URL(
    "../../docs/terrain-reference/optical-quality-live-3.113.25.json",
    import.meta.url
), "utf8"));

const POINTS = [
    ["1.6.1", /shadow|solar/i],
    ["1.6.2", /azimuth|elevation/i],
    ["1.6.3", /window|twilight/i],
    ["1.6.4", /fog/i],
    ["1.6.5", /understory|canopy/i],
    ["1.6.6", /ripple|hydrology/i],
    ["1.6.7", /pollen|particle/i],
    ["1.6.8", /aerial-perspective|alpha/i],
    ["1.6.9", /0\.52|impostor|33 ms/i],
    ["1.6.10", /handoff|boundary|blend/i]
];

test("the live optical proof is a deployed 60-frame ten-point acceptance", () => {
    assert.equal(proof.source.mode, "deployed");
    assert.equal(proof.source.url, "https://kings-and-cards.pages.dev");
    assert.equal(proof.source.version.version, "3.113.25");
    assert.match(proof.source.version.commit, /^[0-9a-f]{40}$/);
    assert.equal(proof.frames.length, 60);
    assert.equal(new Set(proof.frames.map(frame => frame.key)).size, 60);
    assert.ok(proof.frames.every(frame => frame.terrain.canvas.width === 586
        && frame.terrain.canvas.height === 481));

    for (const [id, pattern] of POINTS) {
        assert.equal(typeof proof.points[id], "string", `${id} is documented`);
        assert.ok(proof.points[id].length > 80, `${id} has detailed evidence`);
        assert.match(proof.points[id], pattern, `${id} names its mechanism`);
    }
});

test("the live optical proof records the rendered winter, water, fog and LOD cases", () => {
    const frame = key => proof.frames.find(entry => entry.key === key);
    assert.equal(frame("winter-frost").label, "Winter · snow-covered");
    assert.equal(frame("fog").label, "Fog weather");
    assert.equal(frame("forest-fade-0-52").label, "Woods · zoom 0.52 · restored detail");
    assert.equal(frame("lod-4-5-4").label, "LOD 4-5 · 4.664× · t=1.00");
    assert.ok(frame("water-a") && frame("water-b"));
    assert.notEqual(frame("water-a").hash, frame("water-b").hash);
    assert.equal(frame("person-night").label, "People · 23:00 no solar pool");

    assert.deepEqual(proof.bakeParity.map(entry => entry.zoom), [0.52, 0.55, 0.58]);
    assert.ok(proof.bakeParity.every(entry => entry.mismatches === 0
        && entry.hash === entry.afterHash));
    assert.ok(proof.zoomTrace.length >= 100);
});
