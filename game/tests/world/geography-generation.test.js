import test from 'node:test';
import assert from 'node:assert/strict';
import { state } from '../../js/core/state.js';
import { classifyTerrain, normalizeWorldOptions, seaLevelFor } from '../../js/world/terrain-model.js';
import {
    GEOGRAPHY_RARE_CELL, GEOGRAPHY_RARE_CHANCE, LEGACY_WORLD_GENERATOR_VERSION,
    RARE_REGION_TYPES, RARE_SURFACE_TINTS, WORLD_GENERATOR_VERSION,
    describeGround, rareRegionForCell, sampleOpenGeography,
} from '../../js/world/geography.js';
import {
    CHUNK_BIOME_ORDER, CHUNK_DOMAIN_NAMES, CHUNK_GENERATION_VERSION, CHUNK_TILES,
    chunkDomainRoll, generateChunk,
} from '../../js/world/chunk-generation.js';
import {
    FRONTIER_GENERATOR_VERSION, FRONTIER_LEGACY_GENERATOR_VERSION,
    createFrontierState, generateFrontierChunk, restoreFrontierState,
    sampleFrontier, serializeFrontierState,
} from '../../js/world/frontier.js';
import { CHUNK_SIZE } from '../../js/world/coordinates.js';
import { getResourceSiteAt } from '../../js/systems/resource-geography.js';

function options(overrides = {}) {
    return normalizeWorldOptions({
        size: 'standard', shape: 'continent', climate: 'temperate',
        landmass: 50, ruggedness: 55, forests: 52, water: 48, fertility: 55, resources: 50,
        mountains: 55, rivers: 50, lakes: 50, coastline: 50, snow: 50, wetlands: 50, aridity: 50,
        ...overrides,
    });
}

function context(seed = 424242, overrides = {}) {
    const settings = options(overrides);
    return { seed, options: settings, sea: seaLevelFor(settings) };
}

function seedWorld({ seed = 424242, version = FRONTIER_GENERATOR_VERSION, settings = options() } = {}) {
    state.worldSeed = seed;
    state.worldW = 176;
    state.worldH = 176;
    state.terrainResolution = 4;
    state.terrainPixW = 704;
    state.terrainPixH = 704;
    state.worldOptions = settings;
    state.seaLevel = seaLevelFor(settings);
    state.heightMap = new Float32Array(704 * 704).fill(0.52);
    state.moistureMap = new Float32Array(704 * 704).fill(0.55);
    state.temperatureMap = new Float32Array(704 * 704).fill(0.6);
    state.frontier = createFrontierState({ mode: 'endless', generatorVersion: version });
    state.frontierRevision = 0;
}

test("the new generator version is explicit and the legacy version stays loadable", () => {
    assert.equal(WORLD_GENERATOR_VERSION, 2);
    assert.equal(FRONTIER_GENERATOR_VERSION, WORLD_GENERATOR_VERSION);
    assert.equal(LEGACY_WORLD_GENERATOR_VERSION, 1);
    assert.equal(FRONTIER_LEGACY_GENERATOR_VERSION, 1);
    assert.equal(CHUNK_GENERATION_VERSION, 1);
});

test("the global field is reproducible in any order and at large coordinates", () => {
    const ctx = context();
    const points = [
        [-2048.25, -2048.75], [2048.25, -2048.75], [-2048.25, 2048.75], [2048.25, 2048.75],
        [-999999.5, 999999.5], [999999.5, -999999.5], [1000000, 1000000],
    ];
    const forward = points.map(([x, y]) => sampleOpenGeography(x, y, ctx));
    const shuffled = [5, 1, 6, 0, 3, 2, 4].map(index => ({
        index, sample: sampleOpenGeography(points[index][0], points[index][1], ctx),
    }));
    for (const { index, sample } of [...shuffled, ...shuffled.reverse()]) {
        assert.deepEqual(sample, forward[index], "load order changed the field at " + points[index]);
    }
    for (const sample of forward) {
        assert.ok(Number.isFinite(sample.h) && sample.h >= 0 && sample.h <= 1);
        assert.ok(Number.isFinite(sample.m) && sample.m >= 0 && sample.m <= 1);
        assert.ok(Number.isFinite(sample.t) && sample.t >= 0 && sample.t <= 1);
    }
});

test("neighbouring chunks meet without a measurable field break", () => {
    const ctx = context();
    let worstHeight = 0, worstMoisture = 0, worstTemperature = 0;
    for (const boundary of [-1000000, -4096, -32, 0, 32, 4096, 1000000]) {
        const left = sampleOpenGeography(boundary - 0.002, 123.5, ctx);
        const right = sampleOpenGeography(boundary + 0.002, 123.5, ctx);
        worstHeight = Math.max(worstHeight, Math.abs(left.h - right.h));
        worstMoisture = Math.max(worstMoisture, Math.abs(left.m - right.m));
        worstTemperature = Math.max(worstTemperature, Math.abs(left.t - right.t));
    }
    assert.ok(worstHeight < 0.01, "height must stay continuous at chunk boundaries; got " + worstHeight);
    assert.ok(worstMoisture < 0.01, "moisture must stay continuous; got " + worstMoisture);
    assert.ok(worstTemperature < 0.01, "temperature must stay continuous; got " + worstTemperature);

    // A real 32-tile chunk border, sampled through the shipped frontier path.
    seedWorld();
    const left = sampleFrontier(-32 - 0.001, 500.5);
    const right = sampleFrontier(-32 + 0.001, 500.5);
    assert.ok(Math.abs(left.h - right.h) < 0.01);
    assert.ok(Math.abs(left.m - right.m) < 0.01);
});

test("continents, mountains, coasts and several biomes exist over a broad region", () => {
    const ctx = context();
    let min = 1, max = 0, minTemperature = 1, maxTemperature = 0;
    let minMoisture = 1, maxMoisture = 0, land = 0, samples = 0;
    let highland = 0, rock = 0, lake = 0;
    const biomes = new Set();
    const steps = [];
    let maxStep = 0;
    for (let y = -2048; y < 2048; y += 16) {
        let previous = sampleOpenGeography(-2048.25, y + 0.75, ctx);
        for (let x = -2048; x < 2048; x += 16) {
            const sample = sampleOpenGeography(x + 0.25, y + 0.75, ctx);
            samples += 1;
            min = Math.min(min, sample.h);
            max = Math.max(max, sample.h);
            minTemperature = Math.min(minTemperature, sample.t);
            maxTemperature = Math.max(maxTemperature, sample.t);
            minMoisture = Math.min(minMoisture, sample.m);
            maxMoisture = Math.max(maxMoisture, sample.m);
            if (sample.h >= ctx.sea) land += 1;
            if (sample.h > 0.60) highland += 1;
            if (sample.lake > 0.10) lake += 1;
            const biome = classifyTerrain(sample.h, sample.m, sample.t, ctx.sea);
            if (biome === 'rock' || biome === 'snow') rock += 1;
            biomes.add(biome);
            if (x !== -2048) {
                const step = Math.abs(sample.h - previous.h);
                maxStep = Math.max(maxStep, step);
                steps.push(step);
            }
            previous = sample;
        }
    }
    assert.ok(min < ctx.sea && max > 0.72, "the macro field needs ocean basins and high mountains; got " + min + ".." + max);
    assert.ok(land / samples > 0.20 && land / samples < 0.80, "land and ocean must both be substantial");
    assert.ok(max - min > 0.55, "the macro relief must not collapse into one plain");
    assert.ok(maxTemperature - minTemperature > 0.10, "the world needs a climate gradient");
    assert.ok(maxMoisture - minMoisture > 0.25, "the world needs wet and dry regions");
    assert.ok(biomes.size >= 8, "the existing biome identities must all remain reachable; got " + [...biomes].join(", "));
    assert.ok(highland / samples > 0.025, "mountain belts must cover real highland area, not one peak; got " + highland / samples);
    assert.ok(rock / samples > 0.001, "highlands must reach rock or snow altitude; got " + rock / samples);
    assert.ok(lake / samples > 0.002 && lake / samples < 0.25, "lakes must be present but not cover the ocean; got " + lake / samples);
    steps.sort((a, b) => a - b);
    const p99Step = steps[Math.min(steps.length - 1, Math.floor(steps.length * 0.99))];
    assert.ok(maxStep < 0.25, "a 16-tile mountain flank must stay below a cliff; got " + maxStep);
    assert.ok(p99Step < 0.12, "99% of 16-tile walks must stay gentle; got " + p99Step);

    // A mountain range is a connected province, not a lucky maximum. Walk a
    // 32-tile lattice and require one component to span many chunks.
    const stride = 32, width = 129;
    const heights = [];
    for (let gy = 0; gy < width; gy++) {
        const row = [];
        for (let gx = 0; gx < width; gx++) {
            row.push(sampleOpenGeography(-2048 + gx * stride + 0.5, -2048 + gy * stride + 0.5, ctx).h);
        }
        heights.push(row);
    }
    const seen = Array.from({ length: width }, () => new Uint8Array(width));
    let largest = 0;
    for (let gy = 0; gy < width; gy++) {
        for (let gx = 0; gx < width; gx++) {
            if (seen[gy][gx] || heights[gy][gx] <= 0.55) continue;
            const stack = [[gx, gy]];
            seen[gy][gx] = 1;
            let size = 0;
            while (stack.length) {
                const [x, y] = stack.pop();
                size += 1;
                for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
                    const nx = x + dx, ny = y + dy;
                    if (nx < 0 || ny < 0 || nx >= width || ny >= width) continue;
                    if (seen[ny][nx] || heights[ny][nx] <= 0.55) continue;
                    seen[ny][nx] = 1;
                    stack.push([nx, ny]);
                }
            }
            largest = Math.max(largest, size);
        }
    }
    assert.ok(largest >= 100, "one connected mountain province must span dozens of chunks; got " + largest + " lattice cells");
});

test("lake and coastline world parameters change the field", () => {
    const points = [];
    for (let y = -1024; y <= 1024; y += 64) {
        for (let x = -1024; x <= 1024; x += 64) points.push([x + 0.5, y + 0.5]);
    }
    const lakeSum = overrides => {
        const settings = options(overrides);
        const sea = seaLevelFor(settings);
        return points.reduce((sum, [x, y]) => sum + sampleOpenGeography(x, y, { seed: 424242, options: settings, sea }).lake, 0);
    };
    const dry = lakeSum({ lakes: 0 });
    const wet = lakeSum({ lakes: 100 });
    assert.equal(dry, 0, "lakes: 0 must remove the lake field");
    assert.ok(wet > dry + 1, "lakes: 100 must create inland water; got " + wet);

    const coast = overrides => {
        const settings = options(overrides);
        const sea = seaLevelFor(settings);
        return points.map(([x, y]) => sampleOpenGeography(x, y, { seed: 424242, options: settings, sea }).h);
    };
    const smooth = coast({ coastline: 0 });
    const broken = coast({ coastline: 100 });
    const difference = smooth.reduce((sum, value, index) => sum + Math.abs(value - broken[index]), 0) / points.length;
    assert.ok(difference > 0.005, "coastline must change the coast, not only a label; got " + difference);
});

test("every rare region has a distinct, bounded map face", () => {
    const faces = RARE_REGION_TYPES.map(type => RARE_SURFACE_TINTS[type.id]);
    assert.equal(faces.length, RARE_REGION_TYPES.length);
    for (const face of faces) {
        assert.ok(Array.isArray(face) && face.length === 3, "each rare type needs an RGB face");
        assert.ok(face.every(channel => Number.isInteger(channel) && channel >= 0 && channel <= 255));
    }
    assert.equal(new Set(faces.map(face => face.join(","))).size, faces.length,
        "two rare landscapes must not share one map face");
});

test("different seeds create clearly different worlds", () => {
    const points = [];
    for (let y = -512; y <= 512; y += 128) {
        for (let x = -512; x <= 512; x += 128) points.push([x + 0.3, y + 0.7]);
    }
    const first = context(424242);
    const second = context(90210);
    let changed = 0;
    points.forEach(([x, y]) => {
        if (Math.abs(sampleOpenGeography(x, y, first).h - sampleOpenGeography(x, y, second).h) > 0.02) changed += 1;
    });
    assert.ok(changed >= points.length * 0.85, "most points must differ between seeds; got " + changed + "/" + points.length);
});

test("rare regions are deterministic, varied and controlled", () => {
    const ctx = context();
    const first = [];
    const types = new Set();
    for (let cellY = -16; cellY < 16; cellY++) {
        for (let cellX = -16; cellX < 16; cellX++) {
            const region = rareRegionForCell(cellX, cellY, ctx);
            if (!region) continue;
            first.push(region);
            types.add(region.type);
            assert.ok(region.radius >= 42 && region.radius <= 112);
            assert.ok(region.x > cellX * GEOGRAPHY_RARE_CELL && region.x < (cellX + 1) * GEOGRAPHY_RARE_CELL);
            assert.ok(region.y > cellY * GEOGRAPHY_RARE_CELL && region.y < (cellY + 1) * GEOGRAPHY_RARE_CELL);
        }
    }
    const rate = first.length / (32 * 32);
    assert.ok(rate > GEOGRAPHY_RARE_CHANCE * 0.65 && rate < GEOGRAPHY_RARE_CHANCE * 1.35,
        "rare regions must follow the controlled cell chance; got " + rate);
    assert.ok(first.length > 80, "exploration must be able to find rare regions");
    assert.ok(types.size >= 6, "rare regions need several distinct kinds; got " + [...types].join(", "));
    assert.deepEqual(first.slice(0, 12), [...Array(32 * 32).keys()]
        .map(index => rareRegionForCell(index % 32 - 16, Math.floor(index / 32) - 16, ctx))
        .filter(Boolean).slice(0, 12));

    const used = first[0];
    const reading = sampleOpenGeography(used.x, used.y, ctx);
    assert.ok(reading.rare, "the centre of a rare region must report its identity");
    assert.ok(reading.rare.strength > 0.9);
    assert.ok(RARE_REGION_TYPES.some(type => type.id === reading.rare.id));
});

test("the chunk record owns only its 32×32 data and stays reproducible", () => {
    seedWorld();
    const chunk = generateFrontierChunk(101, -57);
    assert.equal(chunk.size, CHUNK_SIZE);
    assert.equal(chunk.size, 32);
    assert.equal(chunk.tiles, CHUNK_TILES);
    assert.equal(chunk.chunkId, "101,-57");
    assert.equal(chunk.origin.x, 101 * 32);
    assert.equal(chunk.origin.y, -57 * 32);
    for (const key of ["height", "moisture", "temperature", "fertility", "river", "lake", "erosion", "sediment", "vegetation", "habitat"]) {
        assert.ok(chunk.arrays[key] instanceof Float32Array);
        assert.equal(chunk.arrays[key].length, CHUNK_TILES, key + " must stay chunk-local");
    }
    for (const key of ["vegetation", "habitat"]) {
        assert.ok(chunk.arrays[key].every(value => value >= 0 && value <= 1), key + " must be a bounded cover");
    }
    assert.ok(chunk.arrays.biome instanceof Uint8Array);
    assert.equal(chunk.arrays.biome.length, CHUNK_TILES);
    const counted = Object.values(chunk.summary.biomeCounts).reduce((sum, value) => sum + value, 0);
    assert.equal(counted, CHUNK_TILES, "every tile gets exactly one biome");
    assert.ok(chunk.summary.biomes.length > 0);
    assert.ok(CHUNK_BIOME_ORDER.includes(chunk.summary.dominantBiome));
    assert.ok(chunk.summary.resources.length > 0, "the chunk must expose the resources of its biomes");
    assert.ok(chunk.summary.wildlife.length > 0, "the chunk must expose its possible habitats");
    assert.ok(chunk.summary.settlementSites.length <= 3);
    assert.ok(chunk.summary.settlementSites.every(site => site.score > 0 && site.score <= 1));
    assert.ok(chunk.summary.habitat >= 0 && chunk.summary.habitat <= 1, "the chunk needs a habitat potential");
    assert.ok(chunk.summary.decorations.length > 0, "decoration has its own deterministic stream");
    assert.ok(chunk.summary.naturalEvent, "natural events have their own deterministic stream");
    assert.ok(Array.isArray(chunk.summary.naturalFeatures));
    assert.equal(Object.keys(chunk.summary.domains).length, CHUNK_DOMAIN_NAMES.length);
    const rolls = CHUNK_DOMAIN_NAMES.map(domain => chunkDomainRoll(424242, 101, -57, domain));
    assert.equal(new Set(rolls.map(value => value.toFixed(9))).size, CHUNK_DOMAIN_NAMES.length,
        "terrain, biomes, resources, vegetation, animals, features, decoration and events need separate streams");
    assert.ok(rolls.every(value => value >= 0 && value < 1));
    assert.equal(chunkDomainRoll(424242, 101, -57, "resources"), chunkDomainRoll(424242, 101, -57, "resources"));
    assert.notEqual(chunkDomainRoll(424242, 101, -57, "resources"), chunkDomainRoll(424242, 102, -57, "resources"));

    const again = generateFrontierChunk(101, -57);
    for (const key of ["height", "moisture", "temperature", "fertility", "river", "lake", "erosion", "sediment", "vegetation", "habitat", "biome"]) {
        assert.deepEqual(again.arrays[key], chunk.arrays[key], key + " must be deterministic");
    }
    assert.deepEqual(again.summary.naturalFeatures, chunk.summary.naturalFeatures);
    assert.deepEqual(again.summary.decorations, chunk.summary.decorations);
    assert.equal(again.summary.naturalEvent, chunk.summary.naturalEvent);
    assert.equal(again.checksum, chunk.checksum);
    assert.notEqual(generateFrontierChunk(102, -57).checksum, chunk.checksum);
});

test("chunk load order cannot change a single generated value", () => {
    seedWorld();
    const coordinates = [[0, 0], [1, 0], [0, 1], [1, 1], [-1, -1], [100, -100]];
    const forward = coordinates.map(([cx, cy]) => generateFrontierChunk(cx, cy));
    const reverse = [...coordinates].reverse().map(([cx, cy]) => generateFrontierChunk(cx, cy)).reverse();
    forward.forEach((chunk, index) => {
        assert.equal(chunk.checksum, reverse[index].checksum, "chunk " + coordinates[index] + " changed after another order");
        assert.deepEqual(chunk.arrays.height, reverse[index].arrays.height);
        assert.deepEqual(chunk.arrays.moisture, reverse[index].arrays.moisture);
    });
});

test("geology follows height, water and erosion; a rare site reaches the chunk summary", () => {
    const ctx = context();
    let high = null, river = null;
    for (let y = -2048; y < 2048 && (!high || !river); y += 32) {
        for (let x = -2048; x < 2048 && (!high || !river); x += 32) {
            const sample = sampleOpenGeography(x + 0.5, y + 0.5, ctx);
            if (!high && sample.h > 0.68) high = { x: x + 0.5, y: y + 0.5, sample };
            if (!river && sample.river > 0.65) river = { x: x + 0.5, y: y + 0.5, sample };
        }
    }
    assert.ok(high, "a highland sample must exist");
    assert.ok(river, "a river sample must exist");
    const highGround = describeGround({ ...high.sample, sea: ctx.sea, height: high.sample.h, moisture: high.sample.m, temperature: high.sample.t });
    const riverGround = describeGround({ ...river.sample, sea: ctx.sea, height: river.sample.h, moisture: river.sample.m, temperature: river.sample.t });
    assert.ok(highGround.rock !== "alluvium" && highGround.rock !== "marine-sandstone");
    assert.ok(riverGround.sediment > highGround.sediment, "river ground must carry more sediment than a highland");
    assert.ok(riverGround.fertility >= highGround.fertility, "river alluvium must stay fertile");

    let region = null;
    for (let cellY = -20; cellY < 20 && !region; cellY++) {
        for (let cellX = -20; cellX < 20 && !region; cellX++) {
            region = rareRegionForCell(cellX, cellY, ctx);
        }
    }
    assert.ok(region);
    seedWorld();
    const cx = Math.floor(region.x / CHUNK_SIZE), cy = Math.floor(region.y / CHUNK_SIZE);
    const chunk = generateFrontierChunk(cx, cy);
    assert.ok(chunk.summary.features.some(feature => feature.id === region.id),
        "the chunk containing a rare region must name it");
});

test("a snow chunk cannot roll a wildfire or a drought", () => {
    const snow = (x, y) => ({
        h: 0.52, m: 0.55, t: 0.10, biome: 'snow', river: 0, lake: 0,
        fertility: 0.2, erosion: 0.2, sediment: 0.1, coast: 0,
        rock: 'gneiss', soil: 'podzol', minerals: ['iron'], rare: null,
    });
    const chunk = generateChunk(0, 0, {
        sample: snow, seed: 424242, options: options(), sea: 0.33,
        generatorVersion: WORLD_GENERATOR_VERSION,
    });
    assert.ok(['late-frost', 'avalanche', 'spring-flood'].includes(chunk.summary.naturalEvent),
        "a snow chunk must choose a cold-climate event; got " + chunk.summary.naturalEvent);
    assert.ok(chunk.summary.naturalFeatures.some(feature => feature.id === 'glacier' || feature.id === 'snowfield'));
});

test("frontier resource placement reads the generated chunk record", () => {
    seedWorld();
    const first = getResourceSiteAt(-1000, -1000);
    const second = getResourceSiteAt(-1000, -1000);
    assert.ok(first && first.frontier, "an explored frontier tile must return a resource node");
    assert.deepEqual(second, first, "the chunk-backed node must be deterministic");
    assert.ok(first.habitat >= 0 && first.habitat <= 100, "the node must expose the chunk habitat potential");
    assert.ok(first.forest >= 0 && first.forest <= 70);
    assert.ok(first.fertility >= 0 && first.fertility <= 100);
});

test("a saved version-1 realm keeps the old field and a version-2 realm uses the new one", () => {
    seedWorld({ version: FRONTIER_LEGACY_GENERATOR_VERSION });
    const oldPoint = [900.25, -700.75];
    const oldField = sampleFrontier(...oldPoint);
    assert.equal(oldField.generatorVersion, LEGACY_WORLD_GENERATOR_VERSION);
    assert.equal(oldField.rare, null);
    assert.equal(oldField.h, sampleFrontier(...oldPoint).h, "the legacy field must stay deterministic");
    const saved = serializeFrontierState();
    assert.equal(saved.generatorVersion, LEGACY_WORLD_GENERATOR_VERSION);
    seedWorld({ version: WORLD_GENERATOR_VERSION });
    restoreFrontierState(saved);
    assert.equal(state.frontier.generatorVersion, LEGACY_WORLD_GENERATOR_VERSION);
    assert.deepEqual(sampleFrontier(...oldPoint), oldField, "loading an old realm must restore its exact field");

    seedWorld({ version: WORLD_GENERATOR_VERSION });
    const newField = sampleFrontier(...oldPoint);
    assert.equal(newField.generatorVersion, WORLD_GENERATOR_VERSION);
    assert.notEqual(newField.h, oldField.h, "a new realm must receive the new macro geography");
    assert.equal(newField.h, sampleFrontier(...oldPoint).h);
});

test("a chunk generated by the low-level module matches the frontier wrapper", () => {
    seedWorld();
    const ctx = context();
    const lowLevel = generateChunk(12, -8, {
        sample: (x, y) => sampleOpenGeography(x, y, ctx),
        seed: ctx.seed, options: ctx.options, sea: ctx.sea,
        generatorVersion: WORLD_GENERATOR_VERSION,
    });
    const shipped = generateFrontierChunk(12, -8);
    assert.equal(lowLevel.checksum, shipped.checksum);
    assert.equal(lowLevel.summary.dominantBiome, shipped.summary.dominantBiome);
});
