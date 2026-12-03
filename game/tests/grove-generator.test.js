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

test("the branch topology is seed-grown, deterministic and different for every seed", () => {
    const input = { seed: 20261108, speciesId: "oak", season: "summer", age: 180, form: "natural" };
    const first = generateGroveTree(input);
    const second = generateGroveTree(input);
    assert.deepEqual(first.topology, second.topology, "the grown topology must round-trip from the seed");
    assert.ok(first.topology.segments.length > 20, "a mature hero must grow a real branch skeleton");
    assert.ok(first.topology.clusters.length > 20, "a mature hero must place leaf sites on that skeleton");
    assert.notEqual(first.topology.hash, 0);
    const other = generateGroveTree({ ...input, seed: 20261109 });
    assert.notEqual(first.topology.hash, other.topology.hash, "two seeds of one species must grow different skeletons");
    assert.notDeepEqual(first.topology.segments, other.topology.segments);
    assert.notDeepEqual(first.topology.clusters, other.topology.clusters);
    const otherSpecies = generateGroveTree({ ...input, speciesId: "birch" });
    assert.notDeepEqual(first.topology.segments, otherSpecies.topology.segments);
});

test("grown topology is finite, connected, tapered and bounded by its budget", () => {
    for (const speciesId of ["oak", "pine", "willow", "palm", "bamboo"]) {
        for (const season of GROVE_SEASONS) {
            const tree = generateGroveTree({ seed: 424242, speciesId, season, age: 240 });
            const topology = tree.topology;
            assert.ok(topology.segments.length >= 8, `${speciesId}/${season} must grow a trunk and limbs`);
            assert.ok(topology.segments.length <= topology.limits.segments);
            assert.ok(topology.clusters.length <= topology.limits.clusters);
            assert.ok(topology.height > 0 && topology.crownWidth > 0);
            for (const [index, segment] of topology.segments.entries()) {
                assert.ok(segment.id === index, "segments expose their draw index");
                assert.ok(segment.parent < index, "every segment is attached to an earlier segment");
                for (const key of ["x1", "y1", "cx", "cy", "x2", "y2", "w1", "w2", "flex"]) {
                    assert.ok(Number.isFinite(segment[key]), `${speciesId}/${season} ${key} must be finite`);
                }
                assert.ok(segment.w1 > 0 && segment.w2 > 0, "branch taper stays positive");
                if (segment.parent >= 0) {
                    const parent = topology.segments[segment.parent];
                    assert.ok(Math.abs(segment.x1 - parent.x2) < 0.02 && Math.abs(segment.y1 - parent.y2) < 0.02,
                        `${speciesId}/${season} child limbs must start on their parent, not float`);
                }
            }
            for (const cluster of topology.clusters) {
                assert.ok(Number.isInteger(cluster.branch) && topology.segments[cluster.branch],
                    "every leaf cluster hangs from a grown branch");
                assert.ok(cluster.size > 0 && cluster.size < 3);
                for (const key of ["x", "y", "angle", "phase", "variant"]) {
                    assert.ok(Number.isFinite(cluster[key]), `${speciesId}/${season} ${key} must be finite`);
                }
            }
            if (season === "winter" && topology.habit !== "conifer") {
                assert.equal(topology.clusters.length, 0, "winter broadleaves keep bare generated limbs");
            }
        }
    }
});

test("a specimen gains branch structure and leaf sites as it ages", () => {
    const ages = [8, 40, 120, 300];
    const trees = ages.map(age => generateGroveTree({ seed: 9182, speciesId: "oak", season: "summer", age }));
    for (let index = 1; index < trees.length; index++) {
        assert.ok(trees[index].topology.segments.length > trees[index - 1].topology.segments.length,
            `${ages[index]} years must grow more branches than ${ages[index - 1]} years`);
        assert.ok(trees[index].topology.clusters.length > trees[index - 1].topology.clusters.length,
            `${ages[index]} years must carry more leaf sites than ${ages[index - 1]} years`);
        assert.ok(trees[index].topology.height > trees[index - 1].topology.height,
            `${ages[index]} years must grow taller`);
        assert.ok(trees[index].topology.crownWidth > trees[index - 1].topology.crownWidth,
            `${ages[index]} years must broaden its crown`);
    }
});

test("season changes foliage and colour without redrawing the skeleton", () => {
    const input = { seed: 771234, speciesId: "oak", age: 160, form: "natural" };
    const spring = generateGroveTree({ ...input, season: "spring" });
    const summer = generateGroveTree({ ...input, season: "summer" });
    const autumn = generateGroveTree({ ...input, season: "autumn" });
    const winter = generateGroveTree({ ...input, season: "winter" });
    assert.deepEqual(spring.topology.segments, summer.topology.segments, "spring must not move the branches");
    assert.deepEqual(winter.topology.segments, summer.topology.segments, "winter must expose the same branches");
    assert.ok(spring.topology.clusters.length < summer.topology.clusters.length, "spring carries fewer visible leaf sites");
    assert.ok(autumn.topology.clusters.length > 0);
    assert.equal(winter.topology.clusters.length, 0, "oak winter is bare");
    const springSize = spring.topology.clusters.reduce((sum, cluster) => sum + cluster.size, 0) / spring.topology.clusters.length;
    const summerSize = summer.topology.clusters.reduce((sum, cluster) => sum + cluster.size, 0) / summer.topology.clusters.length;
    assert.ok(springSize < summerSize, "spring buds are smaller than summer mass");
    assert.notEqual(spring.palette.leaf, summer.palette.leaf);
    assert.notEqual(autumn.palette.leaf, summer.palette.leaf);
    assert.equal(winter.palette.leaf, null);
    const conifer = generateGroveTree({ ...input, speciesId: "pine", season: "winter" });
    assert.equal(conifer.topology.habit, "conifer");
    assert.ok(conifer.topology.clusters.length > 0, "evergreen conifers keep their needles through winter");
});

test("a conifer never wears a broadleaf heirloom crown", () => {
    const pine = generateGroveTree({ seed: 771234, speciesId: "pine", season: "winter", age: 160, silhouetteId: "heirloom-oak" });
    const spruce = generateGroveTree({ seed: 771234, speciesId: "spruce", season: "winter", age: 160, silhouetteId: "heirloom-rowan" });
    for (const specimen of [pine, spruce]) {
        assert.notEqual(specimen.source.artKind, "heirloom");
        assert.ok(["pine", "spruce"].includes(specimen.source.id));
    }
    const oak = generateGroveTree({ seed: 771234, speciesId: "oak", season: "summer", age: 160, silhouetteId: "heirloom-oak" });
    assert.equal(oak.source.id, "heirloom-oak");
    assert.equal(oak.source.artKind, "heirloom");
});

test("species habits shape branching instead of one generic crown", () => {
    const conifer = generateGroveTree({ seed: 31337, speciesId: "pine", season: "summer", age: 200 });
    const palm = generateGroveTree({ seed: 31337, speciesId: "palm", season: "summer", age: 200 });
    const willow = generateGroveTree({ seed: 31337, speciesId: "willow", season: "summer", age: 200 });
    assert.equal(conifer.topology.habit, "conifer");
    assert.equal(palm.topology.habit, "palm");
    assert.equal(willow.topology.habit, "airy");
    assert.ok(palm.topology.segments.length < conifer.topology.segments.length,
        "a palm grows a crown of fronds, not a broadleaf fork tree");
    assert.notDeepEqual(
        conifer.topology.segments.map(segment => [segment.x2, segment.y2]),
        willow.topology.segments.map(segment => [segment.x2, segment.y2]),
        "habit must change the silhouette, not only the colour",
    );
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
    assert.equal(generateGroveTree({ ...input, age: 6 }).skeleton.limbs.length, 0, "a young tree has no graft carrier yet");
    assert.equal(generateGroveTree({ ...input, season: "winter" }).skeleton.limbs.length, 0, "winter has no graft canopy, so it adds no carrier limbs");
    const pine = generateGroveTree({ seed: 20261108, speciesId: "pine", season: "winter", age: 90 });
    assert.equal(pine.species.form, "conifer");
    assert.equal(pine.skeleton.limbs.length, 0, "a conifer graft plan has no broadleaf carrier limbs");
    assert.equal(pine.skeleton.roots.length, 2);
    // A seasonal sheet stores eight frames in `w`; the root scaffold must use
    // the frame-local width, or its short roots become long sticks beside the
    // generated trunk.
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
    assert.ok(first.every(tree => tree.topology.limits.segments < specimen.topology.limits.segments),
        "companions carry a smaller per-frame topology budget than the hero");
    assert.ok(first.every(tree => tree.topology.clusters.length <= tree.topology.limits.clusters));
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
