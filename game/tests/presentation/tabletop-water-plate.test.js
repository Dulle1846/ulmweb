import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const source = readFileSync(
    new URL("../../js/presentation/rendering/tabletop-finish.js", import.meta.url),
    "utf8",
);

test("the baked water plate carries no periodic wave glyphs", () => {
    // The old pass stamped a dash on a fixed 11-row and 7-column rhythm. The
    // detector saw pads, not thin dashes, so this source guard keeps the grid
    // from coming back through the plate bake.
    assert.doesNotMatch(source, /wave\s*=\s*\(y[^)]*\)\s*%\s*11/, "the 11-row wave rhythm");
    assert.doesNotMatch(source, /x\s*%\s*7\s*<\s*4/, "the 7-column dash rhythm");
    assert.doesNotMatch(source, /\bwaveTone\b/, "the removed wave ink tone");
    assert.match(source, /No baked glyph marks belong\s*\n\s*\/\/ on the water plate/);
});
