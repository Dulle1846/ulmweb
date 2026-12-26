// ═══════════════════════════════════════════════════════════════
//  CHUNK GENERATION — one bounded data record per geographic chunk
//
//  A chunk is generated on demand from a sampler supplied by the world.
//  It stores only its own 32 × 32 tile arrays and compact summary data.
//  No world-sized array and no hidden random stream is created here.
//
//  The sampler is the same global field the renderer uses, so a chunk
//  generated now, later or in another order has exactly the same values.
// ═══════════════════════════════════════════════════════════════

import { BIOME_RESOURCES, BIOME_WILDLIFE } from './biome-resource-data.js';
import { CHUNK_SIZE, chunkId, isChunkCoordinate } from './coordinates.js';
import { isLowEndRenderProfile } from '../presentation/weak-pan.js';

export const CHUNK_GENERATION_VERSION = 1;
export const CHUNK_TILES = CHUNK_SIZE * CHUNK_SIZE;

// Named streams keep one chunk's trees from changing its ores, its animals or
// its rare sites. The owner always hashes chunk identity plus this name; no
// stream advances another stream.
export const CHUNK_DOMAIN_NAMES = Object.freeze([
    'terrain', 'biomes', 'resources', 'vegetation', 'animals',
    'features', 'decoration', 'natural-events',
]);

function domainWord(seed, cx, cy, domain) {
    let hash = 2166136261;
    const text = String(Number(seed) >>> 0) + '|' + domain + '|' + cx + '|' + cy;
    for (let index = 0; index < text.length; index++) {
        hash ^= text.charCodeAt(index);
        hash = Math.imul(hash, 16777619) >>> 0;
    }
    hash ^= hash >>> 16;
    hash = Math.imul(hash, 0x7feb352d) >>> 0;
    hash ^= hash >>> 15;
    return hash >>> 0;
}

export function chunkDomainRoll(seed, cx, cy, domain) {
    return domainWord(seed, cx, cy, domain) / 0x100000000;
}

export function chunkDomains(seed, cx, cy) {
    return Object.fromEntries(CHUNK_DOMAIN_NAMES.map(domain => [domain, {
        word: domainWord(seed, cx, cy, domain),
        roll: chunkDomainRoll(seed, cx, cy, domain),
    }]));
}

// A chunk-local tile roll in a named stream. It is a pure integer mix, so
// sampling a 32 x 32 chunk does not allocate a string per tile or touch the
// simulation's random streams.
function tileUnit(word, x, y, salt = 0) {
    let hash = (word >>> 0)
        ^ Math.imul(x + 1, 0x4f1bbcdc)
        ^ Math.imul(y + 1, 0x297a2d39)
        ^ Math.imul(salt + 1, 0x1b873593);
    hash ^= hash >>> 16;
    hash = Math.imul(hash, 0x7feb352d) >>> 0;
    hash ^= hash >>> 15;
    hash = Math.imul(hash, 0x846ca68b) >>> 0;
    hash ^= hash >>> 16;
    return (hash >>> 0) / 0x100000000;
}

// One tile of the same vegetation and habitat columns the chunk bake writes.
// Field callers that inspect a few tiles (terrain detail, site survey) use
// this instead of generating a whole 32 x 32 chunk for a single reading.
export function chunkTileEcology(seed, cx, cy, localX, localY, reading, domains = chunkDomains(seed, cx, cy)) {
    const biomeId = BIOME_INDEX.has(reading.biome) ? reading.biome : 'meadow';
    const h = Math.min(1, Math.max(0, Number(reading.h) || 0));
    const m = Math.min(1, Math.max(0, Number(reading.m) || 0));
    const t = Math.min(1, Math.max(0, Number(reading.t) || 0));
    const river = Math.min(1, Math.max(0, Number(reading.river) || 0));
    const lake = Math.min(1, Math.max(0, Number(reading.lake) || 0));
    const water = h < (Number(reading.sea) || 0.33);
    const cover = Math.min(1, Math.max(0, (VEGETATION_BY_BIOME[biomeId] || 0)
        * (0.72 + m * 0.48)
        * (0.86 + tileUnit(domains.vegetation.word, localX, localY, 1) * 0.28)));
    const habitat = Math.min(1, Math.max(0, cover * 0.56 + (water ? 0.22 : 0)
        + river * 0.12 + lake * 0.15 + (t > 0.22 ? 0.10 : 0.02)));
    return { vegetation: cover, habitat };
}

const NATURAL_FEATURE_LABELS = Object.freeze({
    waterfall: 'Waterfall',
    cave: 'Cave mouth',
    spring: 'Spring',
    glacier: 'Glacier',
    snowfield: 'Snowfield',
    'salt-flat': 'Salt flat',
    'hot-spring': 'Hot spring',
});

const DECORATION_MOTIFS = Object.freeze([
    'mossy-boulders', 'fallen-log', 'wildflower-drift', 'reed-clumps',
    'gravel-scatter', 'shell-line', 'snow-drift', 'scree-fan',
]);

const NATURAL_EVENT_TYPES = Object.freeze([
    'late-frost', 'spring-flood', 'wildfire', 'bloom', 'landslide',
    'summer-drought', 'storm-surge', 'avalanche',
]);

function plausibleNaturalEvents(biome, temperature, moisture) {
    if (biome === 'snow' || biome === 'tundra' || biome === 'taiga' || temperature < 0.30) {
        return ['late-frost', 'avalanche', 'spring-flood'];
    }
    if (biome === 'water' || biome === 'swamp' || moisture > 0.70) {
        return ['spring-flood', 'storm-surge', 'bloom'];
    }
    if (biome === 'desert' || biome === 'steppe' || (temperature > 0.68 && moisture < 0.40)) {
        return ['summer-drought', 'wildfire', 'bloom'];
    }
    if (biome === 'forest' || biome === 'dense-forest') {
        return ['wildfire', 'landslide', 'bloom', 'late-frost'];
    }
    return NATURAL_EVENT_TYPES;
}

export const CHUNK_BIOME_ORDER = Object.freeze([
    'water', 'beach', 'snow', 'rock', 'tundra', 'taiga', 'swamp',
    'desert', 'steppe', 'dense-forest', 'forest', 'meadow',
]);

const BIOME_INDEX = new Map(CHUNK_BIOME_ORDER.map((biome, index) => [biome, index]));
const VEGETATION_BY_BIOME = Object.freeze({
    water: 0, beach: 0.10, snow: 0.02, rock: 0.03, tundra: 0.16,
    taiga: 0.76, swamp: 0.60, desert: 0.03, steppe: 0.24,
    'dense-forest': 1, forest: 0.82, meadow: 0.36,
});

const clamp = (value, min, max) => value < min ? min : value > max ? max : value;
const round = (value, digits = 4) => Math.round(Number(value) * 10 ** digits) / 10 ** digits;

function topCounts(counts, limit = 8) {
    return Object.entries(counts)
        .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
        .slice(0, limit)
        .map(([id, count]) => ({ id, count }));
}

function matchingResources(counts, limit, domain) {
    return BIOME_RESOURCES
        .filter(entry => entry.biomes.some(biome => (counts[biome] || 0) > 0))
        .map(entry => ({
            entry,
            score: entry.rarity * 0.82 + chunkDomainRoll(domain.seed, domain.cx, domain.cy, 'resources:' + entry.id) * 0.36,
        }))
        .sort((a, b) => b.score - a.score || a.entry.id.localeCompare(b.entry.id))
        .slice(0, limit)
        .map(({ entry }) => ({ id: entry.id, label: entry.label, category: entry.category }));
}

function matchingWildlife(counts, limit, domain) {
    return BIOME_WILDLIFE
        .filter(entry => entry.biomes.some(biome => (counts[biome] || 0) > 0))
        .map(entry => ({
            entry,
            score: entry.rarity * 0.82 + chunkDomainRoll(domain.seed, domain.cx, domain.cy, 'animals:' + entry.id) * 0.36,
        }))
        .sort((a, b) => b.score - a.score || a.entry.id.localeCompare(b.entry.id))
        .slice(0, limit)
        .map(({ entry }) => ({ id: entry.id, label: entry.label, role: entry.role }));
}

function checksumOf(arrays) {
    let hash = 2166136261;
    for (const array of arrays) {
        const words = new Uint32Array(array.buffer, array.byteOffset, array.byteLength >>> 2);
        for (let index = 0; index < words.length; index++) {
            hash ^= words[index];
            hash = Math.imul(hash, 16777619) >>> 0;
        }
    }
    return hash >>> 0;
}

function nowMs() {
    return typeof performance !== 'undefined' && typeof performance.now === 'function'
        ? performance.now() : Date.now();
}

/**
 * Create a resumable chunk builder. `advanceChunkBuilder(builder, budgetMs)`
 * pays at most a small slice of work per call and returns the finished chunk
 * record once all 32 × 32 tiles and the 33 × 33 height apron are sampled.
 * The result is byte-identical to the former one-shot `generateChunk`.
 */
export function createChunkBuilder(cx, cy, {
    sample,
    seed = 1,
    options = {},
    sea = 0.33,
    generatorVersion = 2,
} = {}) {
    if (!isChunkCoordinate(cx, cy)) {
        throw new Error(`Chunk coordinate ${cx},${cy} is outside the safe world guard.`);
    }
    if (typeof sample !== 'function') throw new TypeError('Chunk generation needs a sampler function.');
    const size = CHUNK_SIZE;
    const originX = cx * size, originY = cy * size;
    const domains = chunkDomains(seed, cx, cy);
    const gridW = size + 1;
    return {
        cx, cy, seed, options, sea, generatorVersion,
        size, originX, originY, gridW, domains,
        sample,
        grid: new Float32Array(gridW * gridW),
        height: new Float32Array(CHUNK_TILES),
        moisture: new Float32Array(CHUNK_TILES),
        temperature: new Float32Array(CHUNK_TILES),
        fertility: new Float32Array(CHUNK_TILES),
        river: new Float32Array(CHUNK_TILES),
        lake: new Float32Array(CHUNK_TILES),
        erosion: new Float32Array(CHUNK_TILES),
        sediment: new Float32Array(CHUNK_TILES),
        biome: new Uint8Array(CHUNK_TILES),
        vegetation: new Float32Array(CHUNK_TILES),
        habitat: new Float32Array(CHUNK_TILES),
        biomeCounts: {},
        rockCounts: {},
        soilCounts: {},
        mineralCounts: {},
        features: new Map(),
        naturalFeatures: new Map(),
        settlements: [],
        stats: {
            landTiles: 0, waterTiles: 0, riverTiles: 0, lakeTiles: 0, coastTiles: 0,
            minHeight: 1, maxHeight: 0, sumHeight: 0, sumMoisture: 0, sumTemperature: 0,
            vegetationSum: 0, habitatSum: 0,
        },
        phase: 'grid',
        gridX: 0, gridY: 0,
        localX: 0, localY: 0,
        done: false,
        result: null,
    };
}

// Advance a builder by at most `budgetMs` of main-thread work. Small field
// batches keep the first overshoot below a frame; the caller can run this on
// the idle tail of each frame without blocking camera or UI input.
export function advanceChunkBuilder(builder, budgetMs = 1.2) {
    if (!builder || builder.done) return builder?.result || null;
    const size = builder.size;
    const originX = builder.originX, originY = builder.originY;
    const gridW = builder.gridW;
    const {
        grid, height, moisture, temperature, fertility, river, lake,
        erosion, sediment, biome, vegetation, habitat,
        biomeCounts, rockCounts, soilCounts, mineralCounts,
        features, naturalFeatures, settlements, stats, domains,
    } = builder;
    const sample = builder.sample;
    const started = nowMs();
    const budget = Number.isFinite(budgetMs) ? Math.max(0.1, budgetMs) : Infinity;
    // Guarantee forward progress even on a heavily throttled CPU where one
    // four-sample batch can exceed the tiny slice budget. Without a floor a
    // near-legacy chunk could need hundreds of frames and look stuck. The
    // low-end profile runs on a 4x throttled CPU where 32 samples was a long
    // task by itself, so it only guarantees two batches per slice.
    let processed = 0;
    const minSamples = isLowEndRenderProfile() ? 8 : 32;
    const sliceDone = () => processed >= minSamples && nowMs() - started >= budget;

    if (builder.phase === 'grid') {
        while (builder.gridY < gridW) {
            const gy = builder.gridY;
            const startX = builder.gridX;
            const end = Math.min(gridW, startX + 4);
            for (let gx = startX; gx < end; gx++) {
                grid[gy * gridW + gx] = Number(sample(originX + gx, originY + gy).h) || 0;
            }
            processed += end - startX;
            builder.gridX = end;
            if (end >= gridW) {
                builder.gridY += 1;
                builder.gridX = 0;
            }
            if (sliceDone()) return null;
        }
        builder.phase = 'tiles';
    }

    if (builder.phase === 'tiles') {
        while (builder.localY < size) {
            const startX = builder.localX;
            const batchX = Math.min(size, startX + 4);
            processed += batchX - startX;
            for (let localX = startX; localX < batchX; localX++) {
                const localY = builder.localY;
                const index = localY * size + localX;
                const reading = sample(originX + localX + 0.5, originY + localY + 0.5);
                const h = clamp(Number(reading.h) || 0, 0, 1);
                const m = clamp(Number(reading.m) || 0, 0, 1);
                const t = clamp(Number(reading.t) || 0, 0, 1);
                const biomeId = BIOME_INDEX.has(reading.biome) ? reading.biome : 'meadow';
                const coast = clamp(Number(reading.coast) || 0, 0, 1);
                const water = h < builder.sea;
                const slope = Math.hypot(
                    grid[localY * gridW + localX + 1] - grid[localY * gridW + localX],
                    grid[(localY + 1) * gridW + localX] - grid[localY * gridW + localX],
                );
                height[index] = h;
                moisture[index] = m;
                temperature[index] = t;
                fertility[index] = clamp(Number(reading.fertility) || 0, 0, 1);
                river[index] = clamp(Number(reading.river) || 0, 0, 1);
                lake[index] = clamp(Number(reading.lake) || 0, 0, 1);
                erosion[index] = clamp(Number(reading.erosion) || 0, 0, 1);
                sediment[index] = clamp(Number(reading.sediment) || 0, 0, 1);
                biome[index] = BIOME_INDEX.get(biomeId);
                const cover = clamp((VEGETATION_BY_BIOME[biomeId] || 0)
                    * (0.72 + m * 0.48)
                    * (0.86 + tileUnit(domains.vegetation.word, localX, localY, 1) * 0.28), 0, 1);
                const habitatScore = clamp(cover * 0.56 + (water ? 0.22 : 0)
                    + river[index] * 0.12 + lake[index] * 0.15
                    + (t > 0.22 ? 0.10 : 0.02), 0, 1);
                vegetation[index] = cover;
                habitat[index] = habitatScore;
                biomeCounts[biomeId] = (biomeCounts[biomeId] || 0) + 1;
                if (reading.rock) rockCounts[reading.rock] = (rockCounts[reading.rock] || 0) + 1;
                if (reading.soil) soilCounts[reading.soil] = (soilCounts[reading.soil] || 0) + 1;
                for (const mineral of reading.minerals || []) mineralCounts[mineral] = (mineralCounts[mineral] || 0) + 1;
                if (water) stats.waterTiles += 1; else stats.landTiles += 1;
                if (river[index] > 0.35) stats.riverTiles += 1;
                if (lake[index] > 0.5) stats.lakeTiles += 1;
                if (coast > 0.5) stats.coastTiles += 1;
                stats.minHeight = Math.min(stats.minHeight, h);
                stats.maxHeight = Math.max(stats.maxHeight, h);
                stats.sumHeight += h;
                stats.sumMoisture += m;
                stats.sumTemperature += t;
                stats.vegetationSum += cover;
                stats.habitatSum += habitatScore;
                if (reading.rare && reading.rare.strength > 0.04) {
                    const featureKey = reading.rare.cellX + ',' + reading.rare.cellY;
                    features.set(featureKey, {
                        id: reading.rare.id,
                        type: reading.rare.type,
                        label: reading.rare.label,
                        x: round(reading.rare.x, 2),
                        y: round(reading.rare.y, 2),
                        radius: round(reading.rare.radius, 2),
                    });
                }
                if (!water) {
                    const featureRoll = tileUnit(domains.features.word, localX, localY, 3);
                    if (river[index] > 0.68 && slope > 0.055) {
                        naturalFeatures.set('waterfall', { id: 'waterfall', label: NATURAL_FEATURE_LABELS.waterfall, x: originX + localX, y: originY + localY });
                    } else if (reading.rock === 'limestone' && slope > 0.085 && featureRoll > 0.55) {
                        naturalFeatures.set('cave', { id: 'cave', label: NATURAL_FEATURE_LABELS.cave, x: originX + localX, y: originY + localY });
                    }
                    if (m > 0.60 && slope > 0.02 && featureRoll > 0.982) {
                        naturalFeatures.set('spring', { id: 'spring', label: NATURAL_FEATURE_LABELS.spring, x: originX + localX, y: originY + localY });
                    }
                    if (t < 0.17) {
                        naturalFeatures.set(t < 0.12 ? 'glacier' : 'snowfield', {
                            id: t < 0.12 ? 'glacier' : 'snowfield',
                            label: NATURAL_FEATURE_LABELS[t < 0.12 ? 'glacier' : 'snowfield'],
                            x: originX + localX, y: originY + localY,
                        });
                    }
                    if (m < 0.22 && h < builder.sea + 0.04 && coast > 0.25) {
                        naturalFeatures.set('salt-flat', { id: 'salt-flat', label: NATURAL_FEATURE_LABELS['salt-flat'], x: originX + localX, y: originY + localY });
                    }
                    if (reading.rare?.id === 'volcanic-isles' && reading.rare.strength > 0.42) {
                        naturalFeatures.set('hot-spring', { id: 'hot-spring', label: NATURAL_FEATURE_LABELS['hot-spring'], x: originX + localX, y: originY + localY });
                    }
                }
                if (!water && slope < 0.16 && coast < 0.75) {
                    const suitability = clamp(
                        fertility[index] * 0.42
                        + (1 - slope * 4) * 0.20
                        + (river[index] > 0.12 ? 0.18 : 0)
                        + (lake[index] > 0.3 ? 0.08 : 0)
                        + (0.55 - Math.abs(t - 0.55)) * 0.12,
                        0, 1,
                    );
                    if (suitability > 0.42) {
                        settlements.push({ x: originX + localX, y: originY + localY, score: round(suitability) });
                    }
                }
            }
            builder.localX = batchX;
            if (batchX >= size) {
                builder.localY += 1;
                builder.localX = 0;
            }
            if (sliceDone()) return null;
        }
        builder.phase = 'finalize';
    }

    settlements.sort((a, b) => b.score - a.score || b.y - a.y || b.x - b.x);
    const dominantBiomes = topCounts(biomeCounts, 5);
    const rock = topCounts(rockCounts, 5);
    const soil = topCounts(soilCounts, 5);
    const minerals = topCounts(mineralCounts, 8);
    const resourceList = matchingResources(biomeCounts, 8, { seed: builder.seed, cx: builder.cx, cy: builder.cy });
    const wildlife = matchingWildlife(biomeCounts, 8, { seed: builder.seed, cx: builder.cx, cy: builder.cy });
    const decorationIndex = Math.min(DECORATION_MOTIFS.length - 1,
        Math.floor(domains.decoration.roll * DECORATION_MOTIFS.length));
    const decorations = [DECORATION_MOTIFS[decorationIndex],
        DECORATION_MOTIFS[(decorationIndex + 3) % DECORATION_MOTIFS.length]];
    const eventTypes = plausibleNaturalEvents(dominantBiomes[0]?.id || 'meadow',
        stats.sumTemperature / CHUNK_TILES, stats.sumMoisture / CHUNK_TILES);
    const naturalEvent = eventTypes[Math.min(eventTypes.length - 1,
        Math.floor(domains['natural-events'].roll * eventTypes.length))];

    const result = {
        version: CHUNK_GENERATION_VERSION,
        generatorVersion: builder.generatorVersion,
        geographyVersion: builder.generatorVersion,
        seed: Number(builder.seed) || 1,
        cx: builder.cx, cy: builder.cy,
        chunkId: chunkId(builder.cx, builder.cy),
        origin: { x: originX, y: originY },
        size,
        tiles: CHUNK_TILES,
        arrays: {
            height, moisture, temperature, fertility, river, lake, erosion, sediment,
            vegetation, habitat, biome,
        },
        biomeOrder: CHUNK_BIOME_ORDER,
        summary: {
            dominantBiome: dominantBiomes[0]?.id || 'meadow',
            biomes: dominantBiomes,
            biomeCounts,
            landTiles: stats.landTiles,
            waterTiles: stats.waterTiles,
            riverTiles: stats.riverTiles,
            lakeTiles: stats.lakeTiles,
            coastTiles: stats.coastTiles,
            height: { min: round(stats.minHeight), max: round(stats.maxHeight), mean: round(stats.sumHeight / CHUNK_TILES) },
            moisture: round(stats.sumMoisture / CHUNK_TILES),
            temperature: round(stats.sumTemperature / CHUNK_TILES),
            vegetation: round(stats.vegetationSum / CHUNK_TILES),
            habitat: round(stats.habitatSum / CHUNK_TILES),
            domains,
            geology: { rock, soil, minerals },
            resources: resourceList,
            wildlife,
            decorations,
            naturalEvent,
            naturalFeatures: [...naturalFeatures.values()]
                .sort((a, b) => a.id.localeCompare(b.id))
                .slice(0, 8),
            features: [...features.values()].sort((a, b) => a.id.localeCompare(b.id)),
            settlementSites: settlements.slice(0, 3),
        },
        checksum: checksumOf([
            height, moisture, temperature, fertility, river, lake, erosion, sediment,
            vegetation, habitat, biome,
        ]),
    };
    builder.result = result;
    builder.done = true;
    // Release the apron grid once the record is final; arrays stay in the record.
    builder.grid = null;
    return result;
}

/**
 * Build one chunk record synchronously. The caller owns world identity and
 * passes a pure sampler: `(worldX, worldY) => { h, m, t, biome, ... }`.
 * For frame-sliced streaming use `createChunkBuilder` + `advanceChunkBuilder`.
 */
export function generateChunk(cx, cy, options = {}) {
    const builder = createChunkBuilder(cx, cy, options);
    let result = null;
    while (!builder.done) result = advanceChunkBuilder(builder, Infinity);
    return result || builder.result;
}
