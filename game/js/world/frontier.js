// ═══════════════════════════════════════════════════════════════
//  ENDLESS FRONTIER — the world outside the founded realm
//
//  The founded realm keeps its original W×H terrain arrays byte for
//  byte. Beyond that rectangle the world is sampled from a stateless
//  field: the same world seed and the same world coordinates always
//  produce the same height, moisture, temperature and biome, in any
//  order and in any chunk. No second world generation pass runs and
//  no legacy array is extended.
//
//  The first 32 tiles outside the realm blend from the exact edge
//  sample into the open field, so the join has no step in height,
//  colour or water. Exploration beyond the rectangle is a bitset per
//  32-tile chunk, so every visited tile stays visited and the save
//  stays compact.
// ═══════════════════════════════════════════════════════════════

import { NOISE_SCALE } from '../core/config.js';
import { state } from '../core/state.js';
import { normalizeWorldOptions, classifyTerrain } from './terrain-model.js';
import {
    CHUNK_BITS, CHUNK_SIZE, MAX_CHUNK_COORD, WORLD_COORD_LIMIT,
    chunkCellForTile, chunkForTile, chunkId, isChunkBitInWorld, isChunkCoordinate, isWorldTile,
    parseChunkId, tileId,
} from './coordinates.js';
import {
    LEGACY_WORLD_GENERATOR_VERSION, WORLD_GENERATOR_VERSION,
    describeGround, sampleOpenGeography,
} from './geography.js';
import { generateChunk } from './chunk-generation.js';

export const FRONTIER_VERSION = 2;
// Version 1 is the shipped open field and must never change. Version 2 adds
// macro continents, mountain belts, river valleys, rain shadows, geology and
// rare regions. A save carries its own version, so old lands stay untouched.
export const FRONTIER_GENERATOR_VERSION = WORLD_GENERATOR_VERSION;
export const FRONTIER_LEGACY_GENERATOR_VERSION = LEGACY_WORLD_GENERATOR_VERSION;
export const FRONTIER_GENERATOR_VERSIONS = Object.freeze([
    FRONTIER_LEGACY_GENERATOR_VERSION, FRONTIER_GENERATOR_VERSION,
]);

export function isSupportedFrontierGeneratorVersion(value) {
    const version = Number(value);
    return Number.isInteger(version) && FRONTIER_GENERATOR_VERSIONS.includes(version);
}
export const FRONTIER_CHUNK = CHUNK_SIZE;
export const FRONTIER_BLEND = 32;
// A safe-integer guard, not a world border: it keeps camera, path and save
// arithmetic away from unsafe integers while the visible field is endless.
// The old 4,096-tile wall is gone; this is 1,000,000 tiles in every direction.
export const FRONTIER_LIMIT = WORLD_COORD_LIMIT;
// A new save stores one bitset per explored chunk. 8,192 chunks is 8.4 million
// tiles, far beyond the old 60,000-tile cap; oversized legacy rows are rejected.
export const FRONTIER_MAX_EXPLORED_CHUNKS = 8192;
export const FRONTIER_LEGACY_EXPLORED_LIMIT = 60000;
export const FRONTIER_CHUNK_WORDS = 32;
export const FRONTIER_CHUNK_BITS = CHUNK_BITS;
export const FRONTIER_CHUNK_HEX_LENGTH = FRONTIER_CHUNK_WORDS * 8;
export const FRONTIER_MAX_CHUNK_COORD = MAX_CHUNK_COORD;

// The save contract at the exploration cap. The writer refuses to emit a save
// the loader would reject, and names the limit instead of dropping chunks.
export class FrontierSaveLimitError extends Error {
    constructor(chunkCount) {
        super(`Frontier exploration holds ${chunkCount} chunks; a save holds at most ${FRONTIER_MAX_EXPLORED_CHUNKS}.`);
        this.name = 'FrontierSaveLimitError';
        this.code = 'FRONTIER_SAVE_LIMIT';
        this.chunkCount = chunkCount;
        this.maxChunks = FRONTIER_MAX_EXPLORED_CHUNKS;
    }
}

const clamp = (value, min, max) => value < min ? min : value > max ? max : value;
const lerp = (a, b, t) => a + (b - a) * t;

export function frontierSmoothstep(edge0, edge1, value) {
    if (!(edge1 > edge0)) return value >= edge1 ? 1 : 0;
    const t = clamp((value - edge0) / (edge1 - edge0), 0, 1);
    return t * t * (3 - 2 * t);
}

// One integer hash. Every field below is a pure function of the seed and the
// integer lattice cell, so chunk generation order can never change the world.
// The x/y coordinate is split into low and high 16-bit words before mixing;
// no x|0 truncation and no 2^16 period remains. Two 32-bit words are combined
// into a 53-bit value, which is the largest exactly-safe integer in a double.
function mixWord(value) {
    let h = Number(value) >>> 0;
    h = Math.imul(h ^ (h >>> 16), 0x7feb352d);
    h = Math.imul(h ^ (h >>> 15), 0x846ca68b);
    h ^= h >>> 16;
    return h >>> 0;
}

function coordinateWords(value) {
    const n = Math.trunc(Number(value) || 0);
    const low = ((n % 65536) + 65536) % 65536;
    const high = Math.floor(n / 65536);
    return { low, high };
}

function frontierWord(seed, x, y, salt) {
    const a = coordinateWords(x), b = coordinateWords(y);
    let h = Math.imul(a.low + salt, 374761393)
        ^ Math.imul(a.high + salt, 668265263)
        ^ Math.imul(b.low + salt, 1442695041)
        ^ Math.imul(b.high + salt, 2246822519)
        ^ Math.imul((Number(seed) >>> 0) + salt + 0xc2b2ae35, 3266489917);
    return mixWord(h ^ (h >>> 13));
}

export function frontierHash(seed, x, y) {
    const low = frontierWord(seed, x, y, 0);
    const high = frontierWord(seed ^ 0x9e3779b9, x, y, 0x85ebca6b);
    // 21 high bits from the first word and 32 from the second: 53 exact bits.
    return (low * 0x200000 + (high >>> 11)) / 0x20000000000000;
}

function valueNoise(seed, x, y) {
    const x0 = Math.floor(x), y0 = Math.floor(y);
    const fx = x - x0, fy = y - y0;
    const sx = fx * fx * (3 - 2 * fx);
    const sy = fy * fy * (3 - 2 * fy);
    const a = frontierHash(seed, x0, y0);
    const b = frontierHash(seed, x0 + 1, y0);
    const c = frontierHash(seed, x0, y0 + 1);
    const d = frontierHash(seed, x0 + 1, y0 + 1);
    return lerp(lerp(a, b, sx), lerp(c, d, sx), sy);
}

function frontierFbm(seed, x, y, octaves = 5, gain = 0.5, lacunarity = 2.05) {
    let sum = 0, amplitude = 0.5, total = 0, frequency = 1;
    for (let octave = 0; octave < octaves; octave++) {
        sum += valueNoise(seed + octave * 1013, x * frequency, y * frequency) * amplitude;
        total += amplitude;
        amplitude *= gain;
        frequency *= lacunarity;
    }
    return total > 0 ? sum / total : 0.5;
}

function frontierRidged(seed, x, y, octaves = 4) {
    let sum = 0, amplitude = 0.55, total = 0, frequency = 1;
    for (let octave = 0; octave < octaves; octave++) {
        const value = 1 - Math.abs(valueNoise(seed + octave * 977, x * frequency, y * frequency) * 2 - 1);
        sum += value * value * amplitude;
        total += amplitude;
        amplitude *= 0.52;
        frequency *= 2.1;
    }
    return total > 0 ? sum / total : 0.5;
}

function optionsFor(raw) {
    return raw?.__normalized ? raw : normalizeWorldOptions(raw || state.worldOptions || {});
}

// The save owns the generator identity. A realm restored from version 1 keeps
// the old field even when the shipped generator advances to version 2.
export function activeFrontierGeneratorVersion() {
    const version = Number(state.frontier?.generatorVersion);
    return isSupportedFrontierGeneratorVersion(version)
        ? version
        : FRONTIER_GENERATOR_VERSION;
}

// ── the open field ────────────────────────────────────────────

function openHeight(wx, wy, options, seed) {
    const warpX = (frontierFbm(seed + 17, wx * 0.0062 + 13.7, wy * 0.0062 + 3.1, 3) - 0.5) * 46;
    const warpY = (frontierFbm(seed + 29, wx * 0.0062 - 8.3, wy * 0.0062 + 19.2, 3) - 0.5) * 46;
    const base = frontierFbm(seed, (wx + warpX) * NOISE_SCALE, (wy + warpY) * NOISE_SCALE, 6, 0.52, 2.1);
    const ridge = frontierRidged(seed + 41, (wx + 31) * NOISE_SCALE * 1.55, (wy + 17) * NOISE_SCALE * 1.55, 5);
    const rugged = 0.30 + (options.ruggedness / 100) * 1.55;
    const mountainScale = 0.45 + options.mountains / 100;

    let h = base * 0.84
        + Math.pow(clamp((base - 0.42) / 0.58, 0, 1), 1.5) * ridge * 0.38 * rugged * mountainScale;
    // The legacy continent mask cannot exist outside a rectangle. A light
    // regional bias keeps the chosen style legible without ever closing the
    // world: archipelago is wetter and flatter, inland and valley are higher.
    if (options.shape === 'archipelago') h -= 0.028 + (1 - base) * 0.035;
    else if (options.shape === 'coastal') h -= 0.018;
    else if (options.shape === 'inland' || options.shape === 'valley') h += 0.035;

    h += (options.landmass - 50) * 0.00115 - (options.water - 50) * 0.00095;
    if (options.climate === 'mountain') h += 0.035 + frontierSmoothstep(0.28, 0.78, h) * 0.12;
    if (options.climate === 'volcanic') h += 0.04 + frontierSmoothstep(0.24, 0.70, h) * 0.15;
    if (options.climate === 'coastal') h += 0.012;
    if (options.climate === 'snow') h += 0.035 + frontierSmoothstep(0.25, 0.72, h) * 0.14;
    return clamp(h, 0, 1);
}

function openMoisture(wx, wy, options, seed) {
    const noise = frontierFbm(seed + 503, (wx + 512) * NOISE_SCALE * 1.28, (wy + 512) * NOISE_SCALE * 1.28, 4, 0.55, 2.0);
    const climate = options.climate;
    const offset = climate === 'tropical' ? 0.2
        : climate === 'tundra' ? 0.05
            : climate === 'savanna' ? -0.03
                : climate === 'taiga' ? 0.05
                    : climate === 'swamp' ? 0.12
                        : climate === 'mountain' ? -0.02
                            : climate === 'volcanic' ? -0.05
                                : climate === 'coastal' ? 0.075
                                    : climate === 'snow' ? 0.035 : 0;
    return clamp(noise + offset
        + (options.forests - 50) * 0.0032
        + (options.fertility - 50) * 0.0016
        + (options.wetlands - 50) * 0.0016
        - (options.aridity - 50) * 0.0012, 0, 1);
}

// Latitude is a field, not a position inside a rectangle. Two low-frequency
// bands drift north and south with the same seed; the player can walk for a
// very long time before the climate repeats.
function openLatitude(wx, wy, seed) {
    const drift = frontierFbm(seed + 701, wx * 0.00034 + 7.1, wy * 0.00034 - 3.7, 3);
    const wave = Math.sin(wy * 0.00115 + wx * 0.00021 + (seed % 997) * 0.0063);
    return clamp(0.5 + (drift - 0.5) * 1.35 + wave * 0.17, 0, 1);
}

function openTemperature(wx, wy, height, sea, options, seed) {
    const base = {
        temperate: 0.58, northern: 0.33, taiga: 0.27, tundra: 0.20, snow: 0.12,
        mountain: 0.34, volcanic: 0.72, coastal: 0.59, savanna: 0.76, swamp: 0.55,
        mediterranean: 0.69, arid: 0.79, enchanted: 0.52, tropical: 0.84
    }[options.climate] ?? 0.58;
    let t = base + (openLatitude(wx, wy, seed) - 0.62) * 0.26 - Math.max(0, height - sea) * 0.30;
    t += (frontierFbm(seed + 809, wx * 0.0085 + 91.3, wy * 0.0085 + 17.9, 3) - 0.5) * 0.07;
    t += (options.aridity - 50) * 0.0009 - (options.snow - 50) * 0.0012;
    return clamp(t, 0, 1);
}

// Connected rivers. Each family is one low-frequency curve across the whole
// field, so two neighbouring chunks meet at the same water line. Near the old
// realm the carve fades out; the legacy river network keeps its exact shape.
function riverCarve(wx, wy, height, sea, options, seed) {
    if (options.rivers <= 2) return 0;
    const lowland = height < sea + 0.20;
    if (!lowland) return 0;
    const phase = (seed % 1009) / 1009 * Math.PI * 2;
    const width = 0.55 + (options.rivers / 100) * 0.95;
    let strength = 0;
    for (let family = 0; family < 3; family++) {
        const offset = 62 + family * 71;
        const centerY = offset
            + Math.sin(wx * 0.0145 + phase + family * 2.1) * (14 + family * 3)
            + Math.sin(wx * 0.037 - phase * 0.7 + family) * 5;
        const distance = Math.abs(wy - centerY);
        if (distance < width + 2.4) {
            strength = Math.max(strength, 1 - frontierSmoothstep(width * 0.35, width + 2.4, distance));
        }
    }
    for (let family = 0; family < 2; family++) {
        const offset = 58 + family * 83;
        const centerX = offset
            + Math.sin(wy * 0.0132 - phase * 0.8 + family * 1.7) * (12 + family * 4)
            + Math.sin(wy * 0.034 + phase + family) * 4;
        const distance = Math.abs(wx - centerX);
        if (distance < width + 2.4) {
            strength = Math.max(strength, 1 - frontierSmoothstep(width * 0.35, width + 2.4, distance));
        }
    }
    if (strength <= 0) return 0;
    // A river bed sits just below the sea while its banks rise back into the
    // field. The same rule makes a lake wherever the open terrain is low.
    const bed = Math.min(height, sea - 0.018);
    return (height - bed) * strength * 0.94;
}

// ── blend to the founded realm ────────────────────────────────

const legacyDimensions = { w: 1, h: 1 };
export function frontierLegacyDimensions() {
    const w = Math.max(1, Math.floor(Number(state.worldW) || 1));
    const h = Math.max(1, Math.floor(Number(state.worldH) || 1));
    if (legacyDimensions.w !== w || legacyDimensions.h !== h) {
        legacyDimensions.w = w;
        legacyDimensions.h = h;
    }
    return legacyDimensions;
}

export function frontierInLegacy(tx, ty) {
    const { w, h } = frontierLegacyDimensions();
    return tx >= 0 && ty >= 0 && tx < w && ty < h;
}

export function frontierDistanceToLegacy(tx, ty) {
    const { w, h } = frontierLegacyDimensions();
    if (frontierInLegacy(tx, ty)) return 0;
    const nx = clamp(tx, 0, w - 1);
    const ny = clamp(ty, 0, h - 1);
    return Math.hypot(tx - nx, ty - ny);
}

const edgeScratch = { h: 0.5, m: 0.5, t: 0.55 };
function legacySample(tx, ty, out = edgeScratch) {
    const { w, h } = frontierLegacyDimensions();
    const res = Math.max(1, Number(state.terrainResolution) || 1);
    const pixW = Math.max(1, Number(state.terrainPixW) || Math.ceil(w * res));
    const clampX = Math.floor(clamp(tx, 0, w - 0.001) * res);
    const clampY = Math.floor(clamp(ty, 0, h - 0.001) * res);
    const px = clamp(clampX, 0, pixW - 1);
    const py = clamp(clampY, 0, Math.max(0, (Number(state.terrainPixH) || Math.ceil(h * res)) - 1));
    const index = py * pixW + px;
    out.h = Number(state.heightMap?.[index] ?? 0.5);
    out.m = Number(state.moistureMap?.[index] ?? 0.5);
    out.t = Number(state.temperatureMap?.[index] ?? 0.55);
    return out;
}

/**
 * Sample the whole frontier at one world position.
 * @returns {{h:number,m:number,t:number,biome:string,sea:number,blend:number,legacy:boolean,river:number}}
 */
const baseScratch = {
    h: 0.5, m: 0.5, t: 0.5, river: 0, lake: 0, relief: 0, rare: null,
};
/**
 * Sample the whole frontier at one world position. Pass `out` to fill a
 * reusable record: the chunk survey calls this tens of thousands of times per
 * bake, and one fresh object graph per sample filled old-space fast enough to
 * force a major collection in the middle of a weak-device pan.
 */
export function sampleFrontier(wx, wy, rawOptions = state.worldOptions, { ground = false, out = null } = {}) {
    const options = optionsFor(rawOptions);
    const seed = Number(state.worldSeed) || 1;
    const sea = Number(state.seaLevel) || 0.33;
    const tx = Number(wx) || 0;
    const ty = Number(wy) || 0;
    const version = activeFrontierGeneratorVersion();
    const inside = frontierInLegacy(tx, ty);
    const distance = frontierDistanceToLegacy(tx, ty);
    const blend = inside ? 0 : frontierSmoothstep(0, FRONTIER_BLEND, distance);
    // Beyond the blend ring the legacy sample has weight zero. Skipping it
    // keeps the boundary value identical while sparing an array lookup and
    // object write on every open-country sample.
    const edge = inside || blend < 1
        ? (out ? legacySample(tx, ty, edgeScratch) : legacySample(tx, ty))
        : edgeScratch;
    // Suppress new hydrography in the blend ring. The legacy rivers already own
    // that ground; the open network starts where the legacy mesh has ended.
    const riverFade = frontierSmoothstep(FRONTIER_BLEND * 0.35, FRONTIER_BLEND * 1.1, distance);
    let base;
    if (version >= FRONTIER_GENERATOR_VERSION) {
        base = out
            ? sampleOpenGeography(wx, wy, { seed, options, sea, withGround: ground, out: baseScratch })
            : sampleOpenGeography(wx, wy, { seed, options, sea, withGround: ground });
    } else {
        let legacyHeight = openHeight(wx, wy, options, seed);
        const legacyRiver = riverCarve(wx, wy, legacyHeight, sea, options, seed);
        legacyHeight = clamp(legacyHeight - legacyRiver, 0, 1);
        base = out ? baseScratch : {};
        base.h = legacyHeight;
        base.m = openMoisture(wx, wy, options, seed);
        base.t = openTemperature(wx, wy, legacyHeight, sea, options, seed);
        base.river = legacyRiver;
        base.lake = 0;
        base.relief = 0;
        base.rare = null;
    }

    const h = inside ? edge.h : lerp(edge.h, base.h, blend);
    const m = inside ? edge.m : lerp(edge.m, base.m, blend);
    const t = inside ? edge.t : lerp(edge.t, base.t, blend);
    const river = clamp(Number(base.river) || 0, 0, 1) * riverFade;
    const lake = inside ? 0 : clamp(Number(base.lake) || 0, 0, 1) * blend;
    const relief = inside ? 0 : clamp(Number(base.relief) || 0, 0, 1) * blend;
    const rare = !inside && base.rare && blend > 0.04
        ? { ...base.rare, strength: base.rare.strength * blend }
        : null;
    let surface = null;
    if (ground) {
        surface = !inside && blend >= 0.9999 && base.rock
            ? {
                rock: base.rock, soil: base.soil, fertility: base.fertility,
                erosion: base.erosion, sediment: base.sediment, minerals: base.minerals,
                coast: base.coast,
            }
            : describeGround({ height: h, moisture: m, temperature: t, sea, river, lake, relief, rare });
    }
    const biome = classifyTerrain(h, m, t, sea);
    if (out) {
        out.h = h;
        out.m = m;
        out.t = t;
        out.biome = biome;
        out.sea = sea;
        out.blend = blend;
        out.legacy = inside;
        out.river = river;
        out.lake = lake;
        out.relief = relief;
        out.rare = rare;
        out.generatorVersion = version;
        if (surface) Object.assign(out, surface);
        return out;
    }
    return {
        h, m, t,
        biome,
        sea, blend, legacy: inside,
        river, lake, relief, rare, generatorVersion: version,
        ...(surface || {}),
    };
}

export function generateFrontierChunk(cx, cy, rawOptions = state.worldOptions) {
    const options = optionsFor(rawOptions);
    const seed = Number(state.worldSeed) || 1;
    const sea = Number(state.seaLevel) || 0.33;
    const generatorVersion = activeFrontierGeneratorVersion();
    return generateChunk(cx, cy, {
        sample: (x, y) => sampleFrontier(x, y, options, { ground: true }),
        seed, options, sea, generatorVersion,
    });
}

export function frontierHeightAt(wx, wy) {
    if (frontierInLegacy(wx, wy)) {
        const res = Math.max(1, Number(state.terrainResolution) || 1);
        const px = Math.floor(wx * res), py = Math.floor(wy * res);
        if (px >= 0 && py >= 0 && px < state.terrainPixW && py < state.terrainPixH) {
            return Number(state.heightMap?.[py * state.terrainPixW + px] ?? 0.5);
        }
    }
    return sampleFrontier(wx, wy).h;
}

export function frontierMoistureAt(wx, wy) {
    return sampleFrontier(wx, wy).m;
}

export function frontierTemperatureAt(wx, wy) {
    return sampleFrontier(wx, wy).t;
}

export function frontierBiomeAt(wx, wy) {
    return sampleFrontier(wx, wy).biome;
}

export function frontierRiverStrengthAt(wx, wy) {
    return sampleFrontier(wx, wy).river;
}

// A chunk's own river summary. The analytic carve above is authoritative; this
// compact path exists for diagnostics and future worker transport without
// storing the full sample grid.
export function frontierRiverPathsForChunk(cx, cy) {
    const x0 = cx * FRONTIER_CHUNK, y0 = cy * FRONTIER_CHUNK;
    const paths = [];
    for (let localY = 0; localY < FRONTIER_CHUNK; localY += 2) {
        const points = [];
        for (let localX = 0; localX <= FRONTIER_CHUNK; localX += 2) {
            const wx = x0 + localX, wy = y0 + localY;
            if (frontierInLegacy(wx, wy)) continue;
            if (frontierRiverStrengthAt(wx, wy) > 0.55) points.push({ x: wx, y: wy });
        }
        if (points.length > 1) paths.push(points);
    }
    return paths;
}

// ── exploration ───────────────────────────────────────────────

export function createFrontierState({
    enabled = true, mode = 'endless', generatorVersion = FRONTIER_GENERATOR_VERSION,
} = {}) {
    const version = isSupportedFrontierGeneratorVersion(generatorVersion)
        ? Number(generatorVersion)
        : FRONTIER_GENERATOR_VERSION;
    return {
        version: FRONTIER_VERSION,
        generatorVersion: version,
        enabled: enabled !== false,
        mode: mode === 'island' ? 'island' : 'endless',
        chunks: new Map(),
        exploredCount: 0,
        revision: 0,
        pruned: 0,
    };
}

export function ensureFrontierState(mode = 'endless') {
    if (!state.frontier || typeof state.frontier !== 'object'
        || state.frontier.version !== FRONTIER_VERSION
        || !isSupportedFrontierGeneratorVersion(state.frontier.generatorVersion)) {
        state.frontier = createFrontierState({ mode });
    }
    return state.frontier;
}

export function frontierEnabled() {
    return Boolean(state.frontier && state.frontier.enabled !== false);
}

export function frontierExploredKey(tx, ty) {
    return tileId(tx, ty);
}

// A 32 × 32 chunk is exactly 1,024 bits. Thirty-two uint32 words are a compact
// and deterministic save unit; bit 0 is the north-west tile of the chunk.
// The ID and the negative-safe tile mapping are owned by coordinates.js.
export const frontierChunkKey = chunkId;

// Hot paths call this thousands of times per frame. They need only the numeric
// chunk and bit, never the two ID strings, so they reuse one scratch record.
// The exported helper below keeps its fresh, fully populated return value for
// save/test callers.
const frontierPoint = { x: 0, y: 0, cx: 0, cy: 0, localX: 0, localY: 0, bit: 0 };
function frontierPointForTile(tx, ty) {
    return chunkCellForTile(tx, ty, frontierPoint);
}

// Chunk keys are Map keys, so every lookup used to build a new "cx,cy"
// string. Fog is sampled per visible tile; that was millions of short-lived
// strings per pan and the dominant source of the collection pauses. Cache one
// key per chunk and clear the small cache if an endless walk grows it.
const chunkKeysByX = new Map();
let cachedChunkKeys = 0;
function cachedChunkKey(cx, cy) {
    let row = chunkKeysByX.get(cx);
    if (!row) { row = new Map(); chunkKeysByX.set(cx, row); }
    let key = row.get(cy);
    if (key === undefined) {
        if (cachedChunkKeys >= 4096) {
            chunkKeysByX.clear();
            cachedChunkKeys = 0;
            row = new Map();
            chunkKeysByX.set(cx, row);
        }
        key = chunkId(cx, cy);
        row.set(cy, key);
        cachedChunkKeys += 1;
    }
    return key;
}

export function frontierChunkForTile(tx, ty) {
    return chunkForTile(tx, ty);
}

function frontierBitHas(bits, bit) {
    return Boolean((bits[bit >>> 5] >>> (bit & 31)) & 1);
}

function frontierBitSet(bits, bit) {
    const word = bit >>> 5, mask = 1 << (bit & 31);
    if ((bits[word] & mask) !== 0) return false;
    bits[word] = (bits[word] | mask) >>> 0;
    return true;
}

function frontierBitClear(bits, bit) {
    const word = bit >>> 5, mask = 1 << (bit & 31);
    if ((bits[word] & mask) === 0) return false;
    bits[word] = (bits[word] & ~mask) >>> 0;
    return true;
}

export function frontierBitsPopcount(bits) {
    let count = 0;
    for (let word = 0; word < bits.length; word++) {
        let value = bits[word] >>> 0;
        while (value) { value &= value - 1; count++; }
    }
    return count;
}

// One owner for the persisted chunk shape. The save validator, the writer and
// the loader all call these helpers instead of repeating the hex length or the
// word count.
export function isFrontierChunkCoordinate(cx, cy) {
    return isChunkCoordinate(cx, cy);
}

// The last positive chunk can cross the tile guard. Return a copy with those
// bits cleared so the saved count and the loadable explored area always agree.
// Negative-edge chunks are complete, so only the positive guard needs a mask.
export function frontierChunkBitsWithinWorld(cx, cy, bits) {
    if (!isChunkCoordinate(cx, cy) || !bits) return null;
    if (cx < MAX_CHUNK_COORD && cy < MAX_CHUNK_COORD) return bits;
    const within = new Uint32Array(bits);
    for (let bit = 0; bit < CHUNK_BITS; bit++) {
        if (!isChunkBitInWorld(cx, cy, bit)) within[bit >>> 5] &= ~(1 << (bit & 31));
    }
    return within;
}

export function isFrontierChunkHex(value) {
    return typeof value === 'string'
        && value.length === FRONTIER_CHUNK_HEX_LENGTH
        && /^[0-9a-f]+$/i.test(value);
}

function frontierMarkTile(frontier, x, y) {
    const point = frontierPointForTile(x, y);
    if (!point) return false;
    const key = cachedChunkKey(point.cx, point.cy);
    let bits = frontier.chunks.get(key);
    if (!bits) {
        bits = new Uint32Array(FRONTIER_CHUNK_WORDS);
        frontier.chunks.set(key, bits);
    }
    if (!frontierBitSet(bits, point.bit)) return false;
    frontier.exploredCount = (Number(frontier.exploredCount) || 0) + 1;
    return true;
}

export function frontierExploredAt(tx, ty) {
    if (!frontierEnabled()) return false;
    const x = Math.floor(Number(tx)), y = Math.floor(Number(ty));
    if (!isWorldTile(x, y)) return false;
    if (frontierInLegacy(x, y)) return Boolean(state.explored?.[x]?.[y]);
    const point = frontierPointForTile(x, y);
    if (!point) return false;
    const bits = state.frontier.chunks.get(cachedChunkKey(point.cx, point.cy));
    return bits ? frontierBitHas(bits, point.bit) : false;
}

export function revealFrontierArea(tx, ty, radius) {
    if (!frontierEnabled()) return false;
    const frontier = ensureFrontierState();
    const cx = Math.floor(tx), cy = Math.floor(ty);
    const r = Math.max(0, Math.floor(radius));
    if (!(r > 0) || !Number.isSafeInteger(cx) || !Number.isSafeInteger(cy)) return false;
    // Walk each 32-tile chunk that the survey circle touches and set its bits
    // directly. The old per-tile path repeated the tile guard, distance square
    // root and chunk-key lookup 529 times per key press. This keeps the exact
    // same circle (dx^2 + dy^2 < r^2) on whole chunks, so a panning player
    // still reveals a continuous trail without a task spike at 4x CPU.
    const r2 = r * r;
    const minX = Math.max(-FRONTIER_LIMIT, cx - r + 1);
    const maxX = Math.min(FRONTIER_LIMIT, cx + r - 1);
    const minY = Math.max(-FRONTIER_LIMIT, cy - r + 1);
    const maxY = Math.min(FRONTIER_LIMIT, cy + r - 1);
    if (minX > maxX || minY > maxY) return false;
    const { w: legacyW, h: legacyH } = frontierLegacyDimensions();
    const chunkX0 = Math.floor(minX / FRONTIER_CHUNK), chunkX1 = Math.floor(maxX / FRONTIER_CHUNK);
    const chunkY0 = Math.floor(minY / FRONTIER_CHUNK), chunkY1 = Math.floor(maxY / FRONTIER_CHUNK);
    let revealed = false;
    let count = Number(frontier.exploredCount) || 0;
    for (let ccx = chunkX0; ccx <= chunkX1; ccx++) {
        const originX = ccx * FRONTIER_CHUNK;
        const x0 = Math.max(minX, originX), x1 = Math.min(maxX, originX + FRONTIER_CHUNK - 1);
        for (let ccy = chunkY0; ccy <= chunkY1; ccy++) {
            const originY = ccy * FRONTIER_CHUNK;
            const y0 = Math.max(minY, originY), y1 = Math.min(maxY, originY + FRONTIER_CHUNK - 1);
            // A whole chunk inside the founded rectangle carries no frontier bits.
            if (x0 >= 0 && y0 >= 0 && x1 < legacyW && y1 < legacyH) continue;
            let bits = null;
            for (let y = y0; y <= y1; y++) {
                if (y >= 0 && y < legacyH && x0 >= 0 && x1 < legacyW) continue;
                const dy = y - cy, dy2 = dy * dy;
                if (dy2 >= r2) continue;
                const rowBit = (y - originY) * FRONTIER_CHUNK;
                for (let x = x0; x <= x1; x++) {
                    const dx = x - cx;
                    if (dx * dx + dy2 >= r2) continue;
                    if (x >= 0 && x < legacyW && y >= 0 && y < legacyH) continue;
                    if (!bits) {
                        const key = cachedChunkKey(ccx, ccy);
                        bits = frontier.chunks.get(key);
                        if (!bits) {
                            bits = new Uint32Array(FRONTIER_CHUNK_WORDS);
                            frontier.chunks.set(key, bits);
                        }
                    }
                    if (frontierBitSet(bits, rowBit + (x - originX))) {
                        count += 1;
                        revealed = true;
                    }
                }
            }
        }
    }
    if (revealed) {
        frontier.exploredCount = count;
        frontier.revision = (Number(frontier.revision) || 0) + 1;
        state.frontierRevision = frontier.revision;
    }
    return revealed;
}

// Camera survey work is sliced across frames. A player holding a pan key
// moves about eleven tiles per press; one whole radius-11 circle is 377 tile
// checks. Doing that circle in the key frame made the moving task cross the
// 50 ms budget on the 4x profile. The queue keeps the same overlapping circles
// and pays a small, fixed cell budget per frame instead.
const SURVEY_CELL_BUDGET = 128;
let surveyFrontier = null;
let surveyQueue = [];
let surveyHead = null;

function resetSurveyForFrontier(frontier) {
    if (surveyFrontier === frontier) return;
    surveyFrontier = frontier;
    surveyQueue = [];
    surveyHead = null;
}

function newSurveyHead(point, frontier) {
    const r = point.r;
    const side = r * 2 - 1;
    return {
        frontier, cx: point.cx, cy: point.cy, r, r2: r * r,
        side, total: side * side, index: 0, revealed: 0,
    };
}

export function queueFrontierSurvey(tx, ty, radius) {
    if (!frontierEnabled()) return false;
    const cx = Math.floor(Number(tx)), cy = Math.floor(Number(ty));
    const r = Math.max(0, Math.floor(Number(radius) || 0));
    if (!(r > 0) || !Number.isSafeInteger(cx) || !Number.isSafeInteger(cy)) return false;
    const frontier = ensureFrontierState();
    resetSurveyForFrontier(frontier);
    const last = surveyQueue.length ? surveyQueue[surveyQueue.length - 1] : null;
    if (last && last.cx === cx && last.cy === cy && last.r === r) return false;
    surveyQueue.push({ cx, cy, r });
    if (surveyQueue.length > 96) surveyQueue.shift();
    return true;
}

export function frontierSurveyPending() {
    return surveyQueue.length + (surveyHead ? 1 : 0);
}

export function advanceFrontierSurvey(budgetCells = SURVEY_CELL_BUDGET) {
    if (!frontierEnabled()) return false;
    const frontier = ensureFrontierState();
    resetSurveyForFrontier(frontier);
    let budget = Math.max(1, Math.floor(Number(budgetCells) || SURVEY_CELL_BUDGET));
    let revealed = false;
    while (budget > 0) {
        if (!surveyHead) {
            const next = surveyQueue.shift();
            if (!next) break;
            surveyHead = newSurveyHead(next, frontier);
        }
        const active = surveyHead;
        const { frontier: target, cx, cy, r, r2, side, total } = active;
        const { w: legacyW, h: legacyH } = frontierLegacyDimensions();
        const stop = Math.min(total, active.index + budget);
        let index = active.index;
        for (; index < stop; index++) {
            const dx = index % side - (r - 1);
            const dy = Math.floor(index / side) - (r - 1);
            if (dx * dx + dy * dy >= r2) continue;
            const x = cx + dx, y = cy + dy;
            if (!isWorldTile(x, y)) continue;
            if (x >= 0 && y >= 0 && x < legacyW && y < legacyH) continue;
            const ccx = Math.floor(x / FRONTIER_CHUNK), ccy = Math.floor(y / FRONTIER_CHUNK);
            const key = cachedChunkKey(ccx, ccy);
            let bits = target.chunks.get(key);
            if (!bits) {
                bits = new Uint32Array(FRONTIER_CHUNK_WORDS);
                target.chunks.set(key, bits);
            }
            const bit = (y - ccy * FRONTIER_CHUNK) * FRONTIER_CHUNK + (x - ccx * FRONTIER_CHUNK);
            if (frontierBitSet(bits, bit)) active.revealed += 1;
        }
        budget -= stop - active.index;
        active.index = stop;
        if (index >= total) {
            if (active.revealed > 0) {
                target.exploredCount = (Number(target.exploredCount) || 0) + active.revealed;
                target.revision = (Number(target.revision) || 0) + 1;
                state.frontierRevision = target.revision;
                revealed = true;
            }
            surveyHead = null;
        }
    }
    return revealed;
}

export function setFrontierExploredAt(tx, ty, explored = true) {
    if (!frontierEnabled()) return false;
    const x = Math.floor(Number(tx)), y = Math.floor(Number(ty));
    if (!isWorldTile(x, y) || frontierInLegacy(x, y)) return false;
    if (!explored) return clearFrontierExploredAt(x, y);
    if (!frontierMarkTile(ensureFrontierState(), x, y)) return false;
    state.frontier.revision = (Number(state.frontier.revision) || 0) + 1;
    state.frontierRevision = state.frontier.revision;
    return true;
}

// Used by the save/fog probe and by a future reveal-undo action. It never
// touches the dense founding rectangle, which keeps its own exact array.
export function clearFrontierExploredAt(tx, ty) {
    if (!frontierEnabled()) return false;
    const x = Math.floor(Number(tx)), y = Math.floor(Number(ty));
    if (!isWorldTile(x, y) || frontierInLegacy(x, y)) return false;
    const point = frontierPointForTile(x, y);
    if (!point) return false;
    const key = cachedChunkKey(point.cx, point.cy);
    const bits = state.frontier.chunks.get(key);
    if (!bits || !frontierBitClear(bits, point.bit)) return false;
    // An emptied chunk carries no data and would keep a zero bitset in the save
    // and in the state fingerprint. Drop it so clear/set is an exact round trip.
    if (frontierBitsPopcount(bits) === 0) state.frontier.chunks.delete(key);
    state.frontier.exploredCount = Math.max(0, (Number(state.frontier.exploredCount) || 0) - 1);
    state.frontier.revision = (Number(state.frontier.revision) || 0) + 1;
    state.frontierRevision = state.frontier.revision;
    return true;
}

export function countFrontierExplored() {
    return Number(state.frontier?.exploredCount) || 0;
}

export function encodeFrontierChunkBits(bits) {
    let hex = '';
    for (let word = 0; word < FRONTIER_CHUNK_WORDS; word++) {
        hex += (bits[word] >>> 0).toString(16).padStart(8, '0');
    }
    return hex;
}

export function decodeFrontierChunkBits(hex) {
    if (!isFrontierChunkHex(hex)) return null;
    const bits = new Uint32Array(FRONTIER_CHUNK_WORDS);
    for (let word = 0; word < FRONTIER_CHUNK_WORDS; word++) {
        bits[word] = parseInt(hex.slice(word * 8, word * 8 + 8), 16) >>> 0;
    }
    return bits;
}

export function serializeFrontierState() {
    if (!frontierEnabled()) return null;
    const frontier = ensureFrontierState();
    const exploredChunks = [];
    let count = 0;
    for (const [key, bits] of frontier.chunks) {
        const point = parseChunkId(key);
        if (!point) continue;
        const { cx, cy } = point;
        const within = frontierChunkBitsWithinWorld(cx, cy, bits);
        const bitsInChunk = frontierBitsPopcount(within);
        if (bitsInChunk === 0) continue;
        count += bitsInChunk;
        exploredChunks.push({ cx, cy, bits: encodeFrontierChunkBits(within) });
    }
    if (exploredChunks.length > FRONTIER_MAX_EXPLORED_CHUNKS) {
        throw new FrontierSaveLimitError(exploredChunks.length);
    }
    exploredChunks.sort((a, b) => a.cy - b.cy || a.cx - b.cx);
    // The DTO count is derived from the bits it actually writes, so it can
    // never disagree with the validator's popcount after a counter drift.
    return {
        version: FRONTIER_VERSION,
        generatorVersion: activeFrontierGeneratorVersion(),
        enabled: true,
        mode: frontier.mode === 'island' ? 'island' : 'endless',
        exploredChunks,
        count,
    };
}

export function restoreFrontierState(snapshot, { legacy = false } = {}) {
    // Saves written before the version field existed used the original open
    // field. They must keep it instead of silently receiving the new geography.
    const generatorVersion = snapshot?.generatorVersion === undefined
        ? FRONTIER_LEGACY_GENERATOR_VERSION
        : Number(snapshot.generatorVersion);
    if (!isSupportedFrontierGeneratorVersion(generatorVersion)) {
        throw new Error("Save data uses unsupported frontier generator version " + snapshot.generatorVersion + ".");
    }
    const frontier = createFrontierState({
        mode: snapshot?.mode === 'island' || legacy ? 'island' : 'endless',
        generatorVersion,
    });
    const chunks = Array.isArray(snapshot?.exploredChunks) ? snapshot.exploredChunks : [];
    if (chunks.length > FRONTIER_MAX_EXPLORED_CHUNKS) throw new FrontierSaveLimitError(chunks.length);
    for (const entry of chunks) {
        const cx = Number(entry?.cx), cy = Number(entry?.cy);
        if (!entry || !isFrontierChunkCoordinate(cx, cy)) continue;
        const bits = decodeFrontierChunkBits(entry.bits);
        if (!bits) continue;
        const within = frontierChunkBitsWithinWorld(cx, cy, bits);
        const count = frontierBitsPopcount(within);
        if (!count) continue;
        frontier.chunks.set(frontierChunkKey(cx, cy), within);
        frontier.exploredCount += count;
    }
    // Schema-16 snapshots are normally converted by migrateSaveSnapshot before
    // this point. Accept the old rows directly as a defensive fallback; the
    // validator names malformed or oversized rows instead of dropping them.
    if (!chunks.length && Array.isArray(snapshot?.explored)) {
        if (snapshot.explored.length > FRONTIER_LEGACY_EXPLORED_LIMIT) {
            throw new Error("Save data contains an oversized frontier exploration record (schema 16 allows at most " + FRONTIER_LEGACY_EXPLORED_LIMIT + " tiles).");
        }
        for (const row of snapshot.explored) {
            if (!Array.isArray(row) || row.length !== 2) continue;
            const x = Number(row[0]), y = Number(row[1]);
            if (!isWorldTile(x, y) || frontierInLegacy(x, y)) continue;
            const point = frontierPointForTile(x, y);
            if (!point) continue;
            const key = cachedChunkKey(point.cx, point.cy);
            let bits = frontier.chunks.get(key);
            if (!bits) { bits = new Uint32Array(FRONTIER_CHUNK_WORDS); frontier.chunks.set(key, bits); }
            if (frontierBitSet(bits, point.bit)) frontier.exploredCount += 1;
        }
    }
    frontier.revision = (Number(frontier.revision) || 0) + 1;
    state.frontier = frontier;
    state.frontierRevision = frontier.revision;
    return frontier;
}

export function resetFrontierState({ mode = 'endless' } = {}) {
    state.frontier = createFrontierState({ mode });
    state.frontierRevision = 0;
    return state.frontier;
}

export function frontierStats() {
    return {
        explored: countFrontierExplored(),
        chunks: Number(state.frontier?.chunks?.size) || 0,
        pruned: 0,
        revision: Number(state.frontier?.revision) || 0,
        generatorVersion: activeFrontierGeneratorVersion(),
        enabled: frontierEnabled(),
        legacyW: frontierLegacyDimensions().w,
        legacyH: frontierLegacyDimensions().h,
    };
}

export function migrateFrontierExploration(snapshot) {
    if (!snapshot || typeof snapshot !== 'object' || Array.isArray(snapshot)) return snapshot;
    if (Array.isArray(snapshot.exploredChunks) || Number(snapshot.version) >= FRONTIER_VERSION) return snapshot;
    const rows = Array.isArray(snapshot.explored) ? snapshot.explored : [];
    if (rows.length > FRONTIER_LEGACY_EXPLORED_LIMIT) {
        throw new Error("Save data contains an oversized frontier exploration record (schema 16 allows at most " + FRONTIER_LEGACY_EXPLORED_LIMIT + " tiles).");
    }
    const chunks = new Map();
    let count = 0;
    for (const [index, row] of rows.entries()) {
        if (!Array.isArray(row) || row.length !== 2) {
            throw new Error("Save data contains an invalid frontier tile at explored[" + index + "].");
        }
        const x = Number(row[0]), y = Number(row[1]);
        if (!Number.isSafeInteger(x) || !Number.isSafeInteger(y)) {
            throw new Error("Save data contains an invalid frontier tile at explored[" + index + "].");
        }
        if (!isWorldTile(x, y)) {
            throw new Error("Save data contains an out-of-range frontier tile at explored[" + index + "].");
        }
        if (frontierInLegacy(x, y)) continue;
        const point = frontierPointForTile(x, y);
        if (!point) continue;
        const key = cachedChunkKey(point.cx, point.cy);
        let bits = chunks.get(key);
        if (!bits) { bits = new Uint32Array(FRONTIER_CHUNK_WORDS); chunks.set(key, bits); }
        if (frontierBitSet(bits, point.bit)) count += 1;
    }
    const exploredChunks = [];
    for (const [key, bits] of [...chunks.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
        const point = parseChunkId(key);
        if (!point) continue;
        exploredChunks.push({
            cx: point.cx,
            cy: point.cy,
            bits: encodeFrontierChunkBits(bits),
        });
    }
    return {
        ...snapshot,
        version: FRONTIER_VERSION,
        generatorVersion: isSupportedFrontierGeneratorVersion(snapshot.generatorVersion)
            ? Number(snapshot.generatorVersion)
            : FRONTIER_LEGACY_GENERATOR_VERSION,
        enabled: snapshot.enabled !== false,
        exploredChunks,
        count,
        explored: undefined,
    };
}
