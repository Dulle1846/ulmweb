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
//  colour or water. Exploration beyond the rectangle is a sparse Map
//  of visited tiles, saved as coordinate pairs.
// ═══════════════════════════════════════════════════════════════

import { NOISE_SCALE } from '../core/config.js';
import { state } from '../core/state.js';
import { normalizeWorldOptions, classifyTerrain } from './terrain-model.js';

export const FRONTIER_VERSION = 1;
export const FRONTIER_CHUNK = 32;
export const FRONTIER_BLEND = 32;
// A hard coordinate guard, not a world border: it keeps camera, path and save
// arithmetic far away from unsafe integers while the visible field is endless.
export const FRONTIER_LIMIT = 4096;
export const FRONTIER_EXPLORED_LIMIT = 60000;

const clamp = (value, min, max) => value < min ? min : value > max ? max : value;
const lerp = (a, b, t) => a + (b - a) * t;

export function frontierSmoothstep(edge0, edge1, value) {
    if (!(edge1 > edge0)) return value >= edge1 ? 1 : 0;
    const t = clamp((value - edge0) / (edge1 - edge0), 0, 1);
    return t * t * (3 - 2 * t);
}

// One integer hash. Every field below is a pure function of the seed and the
// integer lattice cell, so chunk generation order can never change the world.
export function frontierHash(seed, x, y) {
    let h = Math.imul((x | 0) + 0x9e3779b9, 374761393)
        ^ Math.imul((y | 0) + 0x85ebca6b, 668265263)
        ^ Math.imul((seed | 0) + 0xc2b2ae35, 1442695041);
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    h ^= h >>> 16;
    return (h >>> 0) / 4294967296;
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

export function frontierLegacyDimensions() {
    return {
        w: Math.max(1, Math.floor(Number(state.worldW) || 1)),
        h: Math.max(1, Math.floor(Number(state.worldH) || 1)),
    };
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

function legacySample(tx, ty) {
    const { w, h } = frontierLegacyDimensions();
    const res = Math.max(1, Number(state.terrainResolution) || 1);
    const pixW = Math.max(1, Number(state.terrainPixW) || Math.ceil(w * res));
    const clampX = Math.floor(clamp(tx, 0, w - 0.001) * res);
    const clampY = Math.floor(clamp(ty, 0, h - 0.001) * res);
    const px = clamp(clampX, 0, pixW - 1);
    const py = clamp(clampY, 0, Math.max(0, (Number(state.terrainPixH) || Math.ceil(h * res)) - 1));
    const index = py * pixW + px;
    return {
        h: Number(state.heightMap?.[index] ?? 0.5),
        m: Number(state.moistureMap?.[index] ?? 0.5),
        t: Number(state.temperatureMap?.[index] ?? 0.55),
    };
}

/**
 * Sample the whole frontier at one world position.
 * @returns {{h:number,m:number,t:number,biome:string,sea:number,blend:number,legacy:boolean,river:number}}
 */
export function sampleFrontier(wx, wy, rawOptions = state.worldOptions) {
    const options = optionsFor(rawOptions);
    const seed = Number(state.worldSeed) || 1;
    const sea = Number(state.seaLevel) || 0.33;
    const tx = Number(wx) || 0;
    const ty = Number(wy) || 0;
    const inside = frontierInLegacy(tx, ty);
    const distance = frontierDistanceToLegacy(tx, ty);
    const blend = inside ? 0 : frontierSmoothstep(0, FRONTIER_BLEND, distance);
    const edge = inside ? legacySample(tx, ty) : legacySample(tx, ty);

    let baseHeight = openHeight(wx, wy, options, seed);
    const river = riverCarve(wx, wy, baseHeight, sea, options, seed);
    // Suppress the new hydrography in the blend ring. The legacy rivers already
    // own that ground; the open network starts where the legacy mesh has ended.
    const riverFade = frontierSmoothstep(FRONTIER_BLEND * 0.35, FRONTIER_BLEND * 1.1, distance);
    baseHeight = clamp(baseHeight - river * riverFade, 0, 1);
    const baseMoisture = openMoisture(wx, wy, options, seed);
    const baseTemperature = openTemperature(wx, wy, baseHeight, sea, options, seed);

    const h = inside ? edge.h : lerp(edge.h, baseHeight, blend);
    const m = inside ? edge.m : lerp(edge.m, baseMoisture, blend);
    const t = inside ? edge.t : lerp(edge.t, baseTemperature, blend);
    return {
        h, m, t,
        biome: classifyTerrain(h, m, t, sea),
        sea, blend, legacy: inside,
        river: river * riverFade,
    };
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

export function createFrontierState({ enabled = true, mode = 'endless' } = {}) {
    return {
        version: FRONTIER_VERSION,
        enabled: enabled !== false,
        mode: mode === 'island' ? 'island' : 'endless',
        explored: new Map(),
        revision: 0,
        pruned: 0,
    };
}

export function ensureFrontierState(mode = 'endless') {
    if (!state.frontier || typeof state.frontier !== 'object' || state.frontier.version !== FRONTIER_VERSION) {
        state.frontier = createFrontierState({ mode });
    }
    return state.frontier;
}

export function frontierEnabled() {
    return Boolean(state.frontier && state.frontier.enabled !== false);
}

export function frontierExploredKey(tx, ty) {
    return tx + ':' + ty;
}

export function frontierExploredAt(tx, ty) {
    if (!frontierEnabled()) return false;
    const x = Math.floor(tx), y = Math.floor(ty);
    if (frontierInLegacy(x, y)) return Boolean(state.explored?.[x]?.[y]);
    return state.frontier.explored.has(frontierExploredKey(x, y));
}

export function revealFrontierArea(tx, ty, radius) {
    if (!frontierEnabled()) return false;
    const frontier = ensureFrontierState();
    const cx = Math.floor(tx), cy = Math.floor(ty);
    const r = Math.max(0, Math.floor(radius));
    let revealed = false;
    for (let x = cx - r; x <= cx + r; x++) {
        for (let y = cy - r; y <= cy + r; y++) {
            if (frontierInLegacy(x, y)) continue;
            if (Math.hypot(x - cx, y - cy) >= r) continue;
            if (x < -FRONTIER_LIMIT || y < -FRONTIER_LIMIT || x > FRONTIER_LIMIT || y > FRONTIER_LIMIT) continue;
            const key = frontierExploredKey(x, y);
            if (frontier.explored.has(key)) continue;
            frontier.explored.set(key, 1);
            revealed = true;
        }
    }
    if (revealed) {
        frontier.revision = (Number(frontier.revision) || 0) + 1;
        state.frontierRevision = frontier.revision;
        // The set is bounded. Map preserves insertion order, so dropping the
        // oldest rows keeps the newest frontier and cannot grow the save without
        // limit while the player walks for days.
        while (frontier.explored.size > FRONTIER_EXPLORED_LIMIT) {
            const oldest = frontier.explored.keys().next().value;
            frontier.explored.delete(oldest);
            frontier.pruned = (Number(frontier.pruned) || 0) + 1;
        }
    }
    return revealed;
}

export function countFrontierExplored() {
    return Number(state.frontier?.explored?.size) || 0;
}

export function serializeFrontierState() {
    if (!frontierEnabled()) return null;
    const frontier = ensureFrontierState();
    const rows = [];
    for (const key of frontier.explored.keys()) {
        const split = key.indexOf(':');
        if (split <= 0) continue;
        const x = Number(key.slice(0, split));
        const y = Number(key.slice(split + 1));
        if (!Number.isSafeInteger(x) || !Number.isSafeInteger(y)) continue;
        rows.push([x, y]);
    }
    return {
        version: FRONTIER_VERSION,
        enabled: true,
        mode: frontier.mode === 'island' ? 'island' : 'endless',
        explored: rows,
    };
}

export function restoreFrontierState(snapshot, { legacy = false } = {}) {
    const frontier = createFrontierState({ mode: snapshot?.mode === 'island' || legacy ? 'island' : 'endless' });
    const rows = Array.isArray(snapshot?.explored) ? snapshot.explored : [];
    for (const row of rows.slice(0, FRONTIER_EXPLORED_LIMIT)) {
        if (!Array.isArray(row) || row.length !== 2) continue;
        const x = Number(row[0]), y = Number(row[1]);
        if (!Number.isSafeInteger(x) || !Number.isSafeInteger(y)) continue;
        if (Math.abs(x) > FRONTIER_LIMIT || Math.abs(y) > FRONTIER_LIMIT) continue;
        if (frontierInLegacy(x, y)) continue;
        frontier.explored.set(frontierExploredKey(x, y), 1);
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
        pruned: Number(state.frontier?.pruned) || 0,
        revision: Number(state.frontier?.revision) || 0,
        enabled: frontierEnabled(),
        legacyW: frontierLegacyDimensions().w,
        legacyH: frontierLegacyDimensions().h,
    };
}
