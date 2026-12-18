import test from "node:test";
import assert from "node:assert/strict";
import { state } from "../../js/core/state.js";
import { normalizeWorldOptions, seaLevelFor } from "../../js/world/terrain-model.js";
import { FRONTIER_GENERATOR_VERSION, createFrontierState, generateFrontierChunk, sampleFrontier } from "../../js/world/frontier.js";
import { advanceChunkBuilder, createChunkBuilder, generateChunk } from "../../js/world/chunk-generation.js";

function seed(seedValue = 424242) {
    const options = normalizeWorldOptions({ size: "standard", shape: "continent", climate: "temperate" });
    state.worldSeed = seedValue;
    state.worldW = 176;
    state.worldH = 176;
    state.worldOptions = options;
    state.seaLevel = seaLevelFor(options);
    state.frontier = createFrontierState({ mode: "endless", generatorVersion: FRONTIER_GENERATOR_VERSION });
}

test("a time-sliced frontier builder is byte-identical to the synchronous generator", () => {
    seed();
    const coords = [[12, 12], [-4, 7], [5, 2], [-1, -1]];
    for (const [cx, cy] of coords) {
        const sync = generateFrontierChunk(cx, cy, state.worldOptions);
        const builder = createChunkBuilder(cx, cy, {
            sample: (x, y) => sampleFrontier(x, y, state.worldOptions, { ground: true }),
            seed: state.worldSeed,
            options: state.worldOptions,
            sea: state.seaLevel,
            generatorVersion: FRONTIER_GENERATOR_VERSION,
        });
        let slices = 0;
        let result = null;
        while (!builder.done && slices < 400) {
            result = advanceChunkBuilder(builder, 0.1);
            slices += 1;
        }
        assert.ok(builder.done, "builder must finish for " + cx + "," + cy);
        assert.ok(slices > 1, "tiny budgets must yield across multiple slices");
        assert.equal(result.checksum, sync.checksum);
        assert.deepEqual(result.arrays, sync.arrays);
        assert.deepEqual(result.summary, sync.summary);
    }
});

test("the legacy synchronous chunk generator still returns a complete payload", () => {
    seed();
    const args = {
        sample: (x, y) => sampleFrontier(x, y, state.worldOptions, { ground: true }),
        seed: state.worldSeed,
        options: state.worldOptions,
        sea: state.seaLevel,
        generatorVersion: FRONTIER_GENERATOR_VERSION,
    };
    const sync = generateChunk(3, 2, args);
    assert.ok(sync && sync.arrays);
    assert.equal(sync.cx, 3);
    assert.equal(sync.cy, 2);
    assert.ok(Number.isInteger(sync.checksum));
    assert.deepEqual(generateChunk(3, 2, args), sync, "legacy generation must stay deterministic");
});

test("frontier builder coordinates stay stable at huge signed positions", () => {
    seed();
    for (const [cx, cy] of [[-24000, 25000], [25000, -24000]]) {
        const builder = createChunkBuilder(cx, cy, {
            sample: (x, y) => sampleFrontier(x, y, state.worldOptions, { ground: true }),
            seed: state.worldSeed,
            options: state.worldOptions,
            sea: state.seaLevel,
            generatorVersion: FRONTIER_GENERATOR_VERSION,
        });
        let result = null;
        while (!builder.done) result = advanceChunkBuilder(builder, 0.1);
        assert.equal(result.cx, cx);
        assert.equal(result.cy, cy);
        assert.equal(result.checksum, generateFrontierChunk(cx, cy, state.worldOptions).checksum);
    }
});
