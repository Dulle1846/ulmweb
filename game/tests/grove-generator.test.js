import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import {
    GROVE_AGE_STAGES,
    GROVE_FORMS,
    GROVE_SEASONS,
    GROVE_SPECIES_OPTIONS,
    generateGroveCompanions,
    generateGroveTree,
    groveAgeStage,
    groveCodeSeed,
    groveCodeSpeciesId,
    groveSeedFromText,
    groveSeedToCode,
} from "../js/presentation/grove/grove-generator.js";
import {
    GROUND_SOURCES,
    GROVE_COMPANION_COUNT,
    GROVE_COMPANION_SLOTS,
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

test("grafts are deterministic, use other owned sheets and vanish in winter", () => {
    const input = { seed: 20261108, speciesId: "oak", season: "summer", age: 420 };
    const first = generateGroveTree(input);
    const second = generateGroveTree(input);
    assert.deepEqual(first.grafts, second.grafts);
    assert.equal(first.grafts.length, 2);
    assert.equal(new Set(first.grafts.map(graft => graft.sourceId)).size, 2, "two grafts must use two different donors");
    assert.deepEqual(first.skeleton, second.skeleton, "the structural scaffold is deterministic");
    assert.equal(first.skeleton.roots.length, 2);
    assert.equal(first.skeleton.limbs.length, 2, "each graft gets its own limb");
    assert.ok(first.skeleton.limbs.every(limb => limb.kind === "graft" && limb.graftIndex >= 0));
    assert.ok(first.skeleton.limbs.every(limb => limb.forks.length === 2), "each limb forks once at its outer third");
    for (const point of [...first.skeleton.roots, ...first.skeleton.limbs, ...first.skeleton.limbs.flatMap(limb => limb.forks)]) {
        for (const key of ["startX", "startY", "controlX", "controlY", "endX", "endY", "width"]) {
            assert.ok(Number.isFinite(point[key]), `${key} must be a finite scaffold coordinate`);
        }
    }
    for (const graft of first.grafts) {
        assert.ok(graft.sourceId.startsWith("heirloom-"));
        assert.notEqual(graft.sourceId, first.source.id);
        assert.ok(graft.scale >= 0.34 && graft.scale <= 0.52);
        assert.ok(graft.x !== 0 && Math.abs(graft.x) < 0.3);
        assert.ok(graft.y < 0 && graft.y > -0.4);
        assert.ok(graft.width > 0 && graft.pivotX > 0 && graft.frames === 8);
    }
    const otherSeed = generateGroveTree({ ...input, seed: 20261109 });
    assert.notDeepEqual(first.grafts, otherSeed.grafts, "another seed must graft another crown");
    assert.equal(generateGroveTree({ ...input, season: "winter" }).grafts.length, 0);
    assert.equal(generateGroveTree({ ...input, age: 6 }).grafts.length, 0);
    assert.equal(generateGroveTree({ ...input, age: 6 }).skeleton.limbs.length, 0, "a young tree keeps its authored branch silhouette");
    assert.equal(generateGroveTree({ ...input, season: "winter" }).skeleton.limbs.length, 0, "winter keeps authored branches, not floating inner limbs");
    const pine = generateGroveTree({ seed: 20261108, speciesId: "pine", season: "winter", age: 90 });
    assert.equal(pine.species.form, "conifer");
    assert.equal(pine.skeleton.limbs.length, 0, "conifers keep their authored tiers, without broadleaf scaffolding");
    assert.equal(pine.skeleton.roots.length, 2);
    // A seasonal sheet stores eight frames in `w`; the scaffold must use the
    // frame-local width, or its short roots become long sticks beside the tree.
    const seasonal = generateGroveTree({ seed: 20261108, speciesId: "oak", age: 6, silhouetteId: "oak_wind" });
    const seasonalSource = GROVE_SOURCES.find(source => source.id === "oak_wind");
    const seasonalEntry = seasonalSource.seasons[seasonal.season];
    const frameW = Number(seasonalEntry.frameW) || seasonalEntry.w;
    const scaffoldPoints = [
        ...seasonal.skeleton.roots,
        ...seasonal.skeleton.limbs,
        ...seasonal.skeleton.limbs.flatMap(limb => limb.forks),
    ];
    for (const point of scaffoldPoints) {
        assert.ok(Math.abs(point.endX - seasonalEntry.pivotX) < frameW * 0.25,
            "seasonal scaffold coordinates must stay in the authored frame");
    }
});

test("the shoulder tree and sapling grow on demand from the same seed", () => {
    const specimen = generateGroveTree({ seed: 20261108, speciesId: "oak", season: "autumn", age: 180 });
    const first = generateGroveCompanions(specimen);
    const second = generateGroveCompanions(specimen);
    assert.deepEqual(first, second);
    assert.equal(first.length, GROVE_COMPANION_COUNT);
    assert.equal(GROVE_COMPANION_SLOTS.length, GROVE_COMPANION_COUNT, "the scene has a placement for every companion");
    assert.ok(GROVE_COMPANION_SLOTS[0].x < GROVE_COMPANION_SLOTS[1].x);
    assert.ok(first[0].age > first[1].age);
    assert.notEqual(first[0].species.id, first[1].species.id, "the shoulder tree and sapling use different species");
    assert.notEqual(first[0].code, first[1].code);
    assert.notEqual(first[0].seed, specimen.seed);
    assert.ok(first.every(tree => tree.season === "autumn"));
    assert.deepEqual(first[0].grafts, [], "companions keep their decode path small");
    assert.deepEqual(generateGroveCompanions(null), []);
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
