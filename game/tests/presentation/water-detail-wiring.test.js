import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const source = readFileSync(
    new URL("../../js/presentation/rendering/terrain.js", import.meta.url),
    "utf8",
);
const optical = readFileSync(
    new URL("../../js/presentation/rendering/optical-atmosphere.js", import.meta.url),
    "utf8",
);
const coast = readFileSync(
    new URL("../../js/presentation/rendering/coast-render.js", import.meta.url),
    "utf8",
);

test("both pale far-water marks go through the named zoom gate", () => {
    const glintStart = source.indexOf("function drawWaterGlint");
    const foamStart = source.indexOf("function drawShoreFoam");
    assert.ok(glintStart >= 0 && foamStart > glintStart, "both water detail painters exist");
    const glint = source.slice(glintStart, foamStart);
    const foam = source.slice(foamStart, foamStart + 1600);
    for (const [name, body] of [["glint", glint], ["foam", foam]]) {
        assert.match(body, /waterDetailVisibleAt\(zoom, state\.renderScale\)/, `${name} must consult the CSS zoom gate`);
        assert.doesNotMatch(body, /\bconst cssZoom\b/, `${name} must not carry a second, divergent threshold`);
    }
    assert.match(optical, /waterDetailVisibleAt\(zoom, state\.renderScale\)/,
        "the live ripple pass must use the same CSS zoom gate");
    assert.doesNotMatch(coast, /wavePath/, "the coast pass must not stamp wave strokes on shallow tiles");
    assert.match(coast, /fauna\.length && faunaVisible/, "coast wildlife must obey the detail flag");
    assert.match(coast, /waterVisible\) return;/, "coast surf and wave strokes must obey the detail flag");
    assert.match(source, /tick, surfShore, waterVisible\)/, "the coast water pass must receive the decision");
    assert.match(source, /coastalShore, waterDetailVisibleForCell\(cellPx\)/,
        "the coast pass must receive the shared far-water decision");
});
