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

function chunkDomains(seed, cx, cy) {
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

/**
 * Build one chunk record. The caller owns world identity and passes a pure
 * sampler: `(worldX, worldY) => { h, m, t, biome, river, lake, ... }`.
 */
export function generateChunk(cx, cy, {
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
    const grid = new Float32Array(gridW * gridW);
    const height = new Float32Array(CHUNK_TILES);
    const moisture = new Float32Array(CHUNK_TILES);
    const temperature = new Float32Array(CHUNK_TILES);
    const fertility = new Float32Array(CHUNK_TILES);
    const river = new Float32Array(CHUNK_TILES);
    const lake = new Float32Array(CHUNK_TILES);
    const erosion = new Float32Array(CHUNK_TILES);
    const sediment = new Float32Array(CHUNK_TILES);
    const biome = new Uint8Array(CHUNK_TILES);
    const vegetation = new Float32Array(CHUNK_TILES);
    const habitat = new Float32Array(CHUNK_TILES);
    const biomeCounts = {};
    const rockCounts = {};
    const soilCounts = {};
    const mineralCounts = {};
    const features = new Map();
    const naturalFeatures = new Map();
    const settlements = [];
    let landTiles = 0, waterTiles = 0, riverTiles = 0, lakeTiles = 0, coastTiles = 0;
    let minHeight = 1, maxHeight = 0, sumHeight = 0, sumMoisture = 0, sumTemperature = 0;
    let vegetationSum = 0, habitatSum = 0;

    for (let gy = 0; gy < gridW; gy++) {
        for (let gx = 0; gx < gridW; gx++) {
            grid[gy * gridW + gx] = Number(sample(originX + gx, originY + gy).h) || 0;
        }
    }

    for (let localY = 0; localY < size; localY++) {
        for (let localX = 0; localX < size; localX++) {
            const index = localY * size + localX;
            const reading = sample(originX + localX + 0.5, originY + localY + 0.5);
            const h = clamp(Number(reading.h) || 0, 0, 1);
            const m = clamp(Number(reading.m) || 0, 0, 1);
            const t = clamp(Number(reading.t) || 0, 0, 1);
            const biomeId = BIOME_INDEX.has(reading.biome) ? reading.biome : 'meadow';
            const coast = clamp(Number(reading.coast) || 0, 0, 1);
            const water = h < sea;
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
            if (water) waterTiles += 1; else landTiles += 1;
            if (river[index] > 0.35) riverTiles += 1;
            if (lake[index] > 0.5) lakeTiles += 1;
            if (coast > 0.5) coastTiles += 1;
            minHeight = Math.min(minHeight, h);
            maxHeight = Math.max(maxHeight, h);
            sumHeight += h;
            sumMoisture += m;
            sumTemperature += t;
            vegetationSum += cover;
            habitatSum += habitatScore;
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
                if (m < 0.22 && h < sea + 0.04 && coast > 0.25) {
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
    }

    settlements.sort((a, b) => b.score - a.score || a.y - b.y || a.x - b.x);
    const dominantBiomes = topCounts(biomeCounts, 5);
    const rock = topCounts(rockCounts, 5);
    const soil = topCounts(soilCounts, 5);
    const minerals = topCounts(mineralCounts, 8);
    const resourceList = matchingResources(biomeCounts, 8, { seed, cx, cy });
    const wildlife = matchingWildlife(biomeCounts, 8, { seed, cx, cy });
    const decorationIndex = Math.min(DECORATION_MOTIFS.length - 1,
        Math.floor(domains.decoration.roll * DECORATION_MOTIFS.length));
    const decorations = [DECORATION_MOTIFS[decorationIndex],
        DECORATION_MOTIFS[(decorationIndex + 3) % DECORATION_MOTIFS.length]];
    const eventTypes = plausibleNaturalEvents(dominantBiomes[0]?.id || 'meadow',
        sumTemperature / CHUNK_TILES, sumMoisture / CHUNK_TILES);
    const naturalEvent = eventTypes[Math.min(eventTypes.length - 1,
        Math.floor(domains['natural-events'].roll * eventTypes.length))];

    return {
        version: CHUNK_GENERATION_VERSION,
        generatorVersion,
        geographyVersion: generatorVersion,
        seed: Number(seed) || 1,
        cx, cy,
        chunkId: chunkId(cx, cy),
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
            landTiles,
            waterTiles,
            riverTiles,
            lakeTiles,
            coastTiles,
            height: { min: round(minHeight), max: round(maxHeight), mean: round(sumHeight / CHUNK_TILES) },
            moisture: round(sumMoisture / CHUNK_TILES),
            temperature: round(sumTemperature / CHUNK_TILES),
            vegetation: round(vegetationSum / CHUNK_TILES),
            habitat: round(habitatSum / CHUNK_TILES),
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
}
