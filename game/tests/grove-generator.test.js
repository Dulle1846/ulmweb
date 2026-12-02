import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import {
    GROVE_AGE_STAGES,
    GROVE_FORMS,
    GROVE_SEASONS,
    GROVE_SPECIES_OPTIONS,
    generateGroveTree,
    groveAgeStage,
    groveCodeSeed,
    groveCodeSpeciesId,
    groveSeedFromText,
    groveSeedToCode,
} from "../js/presentation/grove/grove-generator.js";
import {
    GROUND_SOURCES,
    GROVE_SOURCES,
    HEIRLOOM_SOURCES,
    SEASONAL_SOURCES,
    STATIC_SOURCES,
} from "../js/presentation/grove/grove-art-data.js";

const pngSize = path => readFile(new URL(path, new URL("../", import.meta.url))).then(buffer => {
    assert.equal(buffer.toString("ascii", 1, 4), "PNG", path + " must be a PNG");
    return { width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20) };
});

test("grove generation is deterministic from seed and choices", () => {
    const input = { seed: 20261108, speciesId: "oak", season: "autumn", age: 180, form: "ancient", wind: 0.6 };
    const first = generateGroveTree(input);
    const second = generateGroveTree(input);
    assert.deepEqual(first, second);
    assert.equal(first.code, generateGroveTree(input).code);
    assert.equal(first.source.id, second.source.id);
    assert.equal(first.palette.leaf, second.palette.leaf);
});

test("different seeds grow different lives and keep the seed code reversible", () => {
    const a = generateGroveTree({ seed: 11, speciesId: "oak", season: "summer" });
    const b = generateGroveTree({ seed: 12, speciesId: "oak", season: "summer" });
    assert.notEqual(a.seed, b.seed);
    assert.notEqual(a.code, b.code);
    assert.notEqual(a.name + a.heightM + a.source.id, b.name + b.heightM + b.source.id);
    for (const seed of [1, 2, 42, 20261108, 0xffffffff]) {
        assert.equal(groveCodeSeed(groveSeedToCode(seed)), seed);
        assert.equal(groveCodeSeed(generateGroveTree({ seed, speciesId: "oak" }).code), seed);
    }
});

test("every playable species grows in every season with a real checked-in silhouette", () => {
    assert.ok(GROVE_SPECIES_OPTIONS.length >= 50);
    for (const option of GROVE_SPECIES_OPTIONS) {
        for (const season of GROVE_SEASONS) {
            const tree = generateGroveTree({
                seed: groveSeedFromText(option.id + ":" + season),
                speciesId: option.id, season, age: 120,
            });
            assert.equal(tree.species.id, option.id);
            assert.equal(tree.season, season);
            assert.ok(tree.source.id);
            assert.ok(GROVE_SOURCES.some(source => source.id === tree.source.id));
            assert.match(tree.code, /^[0-9A-Z]{7}-[A-Z]{5}$/);
            assert.ok(tree.heightM > 0 && tree.heightM < 60);
            assert.ok(tree.crownM > 0 && tree.crownM < 32);
            assert.ok(tree.trunkCm >= 4);
            assert.ok(tree.narrative.length > 20);
            if (season === "winter") assert.equal(tree.palette.leaf, null);
            else assert.match(tree.palette.leaf, /^#[0-9a-f]{6}$/i);
            assert.match(tree.palette.bark, /^#[0-9a-f]{6}$/i);
        }
    }
});

test("age stages, form and wind have bounded, visible effects", () => {
    const sapling = generateGroveTree({ seed: 7, speciesId: "oak", age: 8, form: "natural" });
    const ancient = generateGroveTree({ seed: 7, speciesId: "oak", age: 500, form: "natural" });
    assert.equal(groveAgeStage(8).id, "sapling");
    assert.equal(groveAgeStage(500).id, "ancient");
    assert.ok(ancient.heightM > sapling.heightM);
    assert.ok(ancient.trunkCm > sapling.trunkCm);
    for (const form of GROVE_FORMS) {
        const tree = generateGroveTree({ seed: 7, speciesId: "oak", age: 140, form: form.id, wind: 0.9 });
        assert.equal(tree.form, form.id);
        assert.ok(tree.wind === 0.9);
        assert.ok(tree.scale.x > 0 && tree.scale.y > 0);
    }
    const calm = generateGroveTree({ seed: 7, speciesId: "oak", age: 140, wind: 0 });
    assert.equal(calm.wind, 0);
    assert.equal(GROVE_AGE_STAGES.length, 4);
});

test("displayed grove codes accept a pasted specimen code", () => {
    const tree = generateGroveTree({ seed: 20261108, speciesId: "rowan", season: "spring" });
    assert.equal(groveCodeSeed(tree.code), 20261108);
    assert.equal(groveCodeSpeciesId(tree.code), "rowan");
    assert.equal(groveCodeSpeciesId(tree.code.toLowerCase()), "rowan");
    assert.equal(groveCodeSpeciesId("not a code"), "");
    assert.equal(groveCodeSeed(String(tree.seed)), 20261108);
    assert.equal(groveCodeSeed("not a code"), groveSeedFromText("not a code"));
});

test("every heirloom strip has eight frames and a valid pivot", async () => {
    assert.ok(HEIRLOOM_SOURCES.length >= 8);
    for (const source of HEIRLOOM_SOURCES) {
        assert.equal(source.frames, 8);
        assert.ok(source.pivotX > 0 && source.pivotX < source.w);
        assert.ok(source.pivotY > 0 && source.pivotY < source.h);
        for (const key of ["shadow", "trunk", "leaves"]) {
            assert.ok(source[key].startsWith("assets/grove/"));
            const size = await pngSize(source[key]);
            assert.equal(size.width, source.w * source.frames, source.id + " " + key + " frame width");
            assert.equal(size.height, source.h, source.id + " " + key + " height");
        }
    }
});

test("seasonal and static nature strips match their catalog dimensions", async () => {
    for (const source of SEASONAL_SOURCES) {
        for (const season of GROVE_SEASONS) {
            const entry = source.seasons[season];
            assert.ok(entry, source.id + " missing " + season);
            assert.equal(entry.frames, 8);
            assert.equal(entry.frameW * entry.frames, entry.w, source.id + " " + season + " strip width");
            const tree = await pngSize(entry.tree);
            const shadow = await pngSize(entry.shadow);
            assert.deepEqual(tree, { width: entry.w, height: entry.h });
            assert.deepEqual(shadow, { width: entry.w, height: entry.h });
        }
    }
    for (const source of STATIC_SOURCES) {
        for (const season of GROVE_SEASONS) {
            const entry = source.seasons[season];
            assert.ok(entry, source.id + " missing " + season);
            assert.equal(entry.frames, 1);
            const tree = await pngSize(entry.tree);
            const shadow = await pngSize(entry.shadow);
            assert.deepEqual(tree, { width: entry.w, height: entry.h });
            assert.deepEqual(shadow, { width: entry.w, height: entry.h });
        }
    }
});

test("ground-cover wind strips cover all four seasons", async () => {
    assert.ok(GROUND_SOURCES.length >= 4);
    for (const source of GROUND_SOURCES) {
        for (const season of GROVE_SEASONS) {
            const entry = source.seasons[season];
            assert.ok(entry, source.id + " missing " + season);
            assert.equal(entry.frameW * entry.frames, entry.w);
            const size = await pngSize(entry.image);
            assert.deepEqual(size, { width: entry.w, height: entry.h });
        }
    }
});
