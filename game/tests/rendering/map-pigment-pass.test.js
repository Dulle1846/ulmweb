import test from "node:test";
import assert from "node:assert/strict";
import { BIOME_IDENTITY_IDS, SPECIAL_BIOME_LOOKS } from "../../js/world/biome-generation-data.js";
import {
    drawMapPigment,
    mapPigmentMaterial,
    mapPigmentPaletteNames,
    drawSpecialBiomePigment,
    specialBiomePaletteNames,
} from "../../js/presentation/rendering/map-pigment-pass.js";

test("terrain pigment material selection follows water, climate and landform", () => {
    assert.equal(mapPigmentMaterial(0.20, 0.50, 0.60, 0.33), "water");
    assert.equal(mapPigmentMaterial(0.60, 0.50, 0.10, 0.33), "snow");
    assert.equal(mapPigmentMaterial(0.91, 0.50, 0.60, 0.33), "rock");
    assert.equal(mapPigmentMaterial(0.38, 0.90, 0.60, 0.33), "swamp");
    assert.equal(mapPigmentMaterial(0.55, 0.12, 0.80, 0.33), "desert");
    assert.equal(mapPigmentMaterial(0.55, 0.72, 0.60, 0.33), "forest");
    assert.equal(mapPigmentMaterial(0.55, 0.42, 0.60, 0.33), "meadow");
    assert.equal(mapPigmentMaterial(NaN, 0.4, 0.4, 0.33), "meadow");
});

function makeContext() {
    const calls = [];
    const ctx = {
        globalAlpha: 1,
        save() { calls.push(["save"]); },
        restore() { calls.push(["restore"]); },
        beginPath() { calls.push(["begin"]); },
        moveTo(...args) { calls.push(["move", ...args]); },
        lineTo(...args) { calls.push(["line", ...args]); },
        quadraticCurveTo(...args) { calls.push(["quad", ...args]); },
        closePath() { calls.push(["close"]); },
        fill() { calls.push(["fill"]); },
        stroke() { calls.push(["stroke"]); },
        ellipse(...args) { calls.push(["ellipse", ...args]); },
        arc(...args) { calls.push(["arc", ...args]); },
    };
    return { ctx, calls };
}

test("pigment drawing is deterministic and produces irregular inked washes", () => {
    const first = makeContext();
    const second = makeContext();
    assert.equal(drawMapPigment(first.ctx, 12, 24, 48, 91234, "forest", 1), true);
    assert.equal(drawMapPigment(second.ctx, 12, 24, 48, 91234, "forest", 1), true);
    assert.deepEqual(first.calls, second.calls);
    assert.ok(first.calls.some(call => call[0] === "quad"));
    assert.ok(first.calls.some(call => call[0] === "stroke"));
    assert.equal(first.calls[0][0], "save");
    assert.equal(first.calls.at(-1)[0], "restore");
});

test("pigment pass is zoom-gated and has a distinct water treatment", () => {
    const low = makeContext();
    assert.equal(drawMapPigment(low.ctx, 0, 0, 48, 1, "grass", 0.5), false);
    assert.equal(low.calls.length, 0);

    const water = makeContext();
    assert.equal(drawMapPigment(water.ctx, 0, 0, 48, 7, "water", 1), true);
    assert.equal(water.calls.filter(call => call[0] === "stroke").length, 5);
    assert.equal(water.calls.filter(call => call[0] === "fill").length, 1);
    assert.deepEqual(mapPigmentPaletteNames().sort(), [
        "beach", "dense-forest", "desert", "forest", "meadow", "rock", "snow", "steppe", "swamp", "taiga", "tundra", "water",
    ]);
});

test("every registered biome has a distinct illustrated ground treatment", () => {
    assert.deepEqual(mapPigmentPaletteNames().sort(), BIOME_IDENTITY_IDS.slice().sort());
    const expected = ["water", "beach", "snow", "rock", "tundra", "taiga", "swamp", "desert", "steppe", "meadow", "forest", "dense-forest"];
    assert.deepEqual(mapPigmentPaletteNames().sort(), expected.slice().sort());
    for (const biome of expected) {
        const { ctx, calls } = makeContext();
        assert.equal(drawMapPigment(ctx, 0, 0, 56, 77123, biome, 1, 2), true, biome);
        assert.ok(calls.some(call => call[0] === "stroke" || call[0] === "fill"), biome);
        assert.equal(calls[0][0], "save", biome);
        assert.equal(calls.at(-1)[0], "restore", biome);
    }
});

test("every rare biome family receives its own painted ground layer", () => {
    assert.deepEqual(specialBiomePaletteNames().sort(), Object.keys(SPECIAL_BIOME_LOOKS).sort());
    const expected = [
        "enchanted-wood", "crystal-land", "fungal-wilds", "blighted-land",
        "glass-desert", "mist-moor", "ash-shadow", "hollow-depths", "magic-mountains",
    ];
    assert.deepEqual(specialBiomePaletteNames().sort(), expected.slice().sort());
    for (const family of expected) {
        const { ctx, calls } = makeContext();
        assert.equal(drawSpecialBiomePigment(ctx, 120, 90, 72, family, 81234, 1), true, family);
        assert.ok(calls.some(call => call[0] === "stroke" || call[0] === "fill"), family);
        assert.equal(calls[0][0], "save", family);
        assert.equal(calls.at(-1)[0], "restore", family);
    }
});
