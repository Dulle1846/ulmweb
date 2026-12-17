// ═══════════════════════════════════════════════════════════════
//  TERRAIN MODEL — pure, reusable world shaping
//  Shared by the live world generator and the start-screen preview,
//  so a forged realm always matches the landscape the player chose.
// ═══════════════════════════════════════════════════════════════

import { BIOME, NOISE_SCALE } from '../core/config.js';
import { transitionTint } from './transition-biomes.js';

// ── deterministic noise ───────────────────────────────────────

const PERM = new Uint8Array(512);
const GRAD = [
    [1, 1], [-1, 1], [1, -1], [-1, -1],
    [1, 0], [-1, 0], [0, 1], [0, -1],
];

export function initNoise(seed) {
    const p = new Uint8Array(256);
    for (let i = 0; i < 256; i++) p[i] = i;
    let s = (Number(seed) || 1) >>> 0;
    for (let i = 255; i > 0; i--) {
        s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
        const j = s % (i + 1);
        const tmp = p[i]; p[i] = p[j]; p[j] = tmp;
    }
    for (let i = 0; i < 512; i++) PERM[i] = p[i & 255];
}

function fade(t) { return t * t * t * (t * (t * 6 - 15) + 10); }
function lerp(a, b, t) { return a + t * (b - a); }

function grad2d(hash, x, y) {
    const g = GRAD[hash & 7];
    return g[0] * x + g[1] * y;
}

export function perlin2(x, y) {
    const xi = Math.floor(x) & 255;
    const yi = Math.floor(y) & 255;
    const xf = x - Math.floor(x);
    const yf = y - Math.floor(y);
    const u = fade(xf);
    const v = fade(yf);
    const aa = PERM[PERM[xi] + yi];
    const ab = PERM[PERM[xi] + yi + 1];
    const ba = PERM[PERM[xi + 1] + yi];
    const bb = PERM[PERM[xi + 1] + yi + 1];
    return lerp(
        lerp(grad2d(aa, xf, yf), grad2d(ba, xf - 1, yf), u),
        lerp(grad2d(ab, xf, yf - 1), grad2d(bb, xf - 1, yf - 1), u),
        v
    );
}

export function fbm(x, y, octaves = 5, persistence = 0.52, lacunarity = 2.1) {
    let value = 0, amplitude = 1, frequency = 1, max = 0;
    for (let i = 0; i < octaves; i++) {
        value += perlin2(x * frequency, y * frequency) * amplitude;
        max += amplitude;
        amplitude *= persistence;
        frequency *= lacunarity;
    }
    return (value / max + 1) * 0.5;
}

// Ridged multifractal turns smooth hills into believable mountain chains.
export function ridged(x, y, octaves = 5) {
    let value = 0, amplitude = 1, frequency = 1, max = 0;
    for (let i = 0; i < octaves; i++) {
        const n = 1 - Math.abs(perlin2(x * frequency, y * frequency));
        value += n * n * amplitude;
        max += amplitude;
        amplitude *= 0.5;
        frequency *= 2.05;
    }
    return value / max;
}

export function clamp(value, min, max) {
    return Math.max(min, Math.min(max, value));
}

export function smoothstep(edge0, edge1, x) {
    const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0 || 1e-6)));
    return t * t * (3 - 2 * t);
}

// ── world configuration ───────────────────────────────────────

export const WORLD_SIZES = {
    compact:  { id: 'compact',  label: 'Compact',  w: 128, h: 128, note: 'One valley, quick to read' },
    standard: { id: 'standard', label: 'Standard', w: 176, h: 176, note: 'A full realm with room to grow' },
    grand:    { id: 'grand',    label: 'Grand',    w: 224, h: 224, note: 'Several regions and long rivers' },
    vast:     { id: 'vast',     label: 'Vast',     w: 288, h: 288, note: 'A sprawling continent' },
    huge:     { id: 'huge',     label: 'Huge',     w: 352, h: 352, note: 'A continent with distant frontiers' },
    gigantic: { id: 'gigantic', label: 'Gigantic', w: 448, h: 448, note: 'A world of many regions' },
    colossal: { id: 'colossal', label: 'Colossal', w: 576, h: 576, note: 'The largest forgeable world' },
};

export const WORLD_SHAPES = [
    { id: 'continent',    label: 'Continent',  note: 'One broad landmass ringed by sea' },
    { id: 'archipelago',  label: 'Archipelago', note: 'Many islands separated by channels' },
    { id: 'coastal',      label: 'Coast',      note: 'Land on one side, open ocean on the other' },
    { id: 'inland',       label: 'Inland',     note: 'A landlocked basin walled by mountains' },
    { id: 'valley',       label: 'Valley',     note: 'A fertile valley inside a mountain ring' },
];

export const CLIMATES = [
    { id: 'temperate',    label: 'Temperate',    note: 'Green meadows, mixed forests, four seasons' },
    { id: 'northern',     label: 'Northern',     note: 'Taiga, tundra and long snowy winters' },
    { id: 'taiga',        label: 'Taiga',        note: 'Spruce, pine, larch and birch under long snow' },
    { id: 'tundra',       label: 'Tundra',       note: 'Permafrost, low shrubs, bogs and a short summer' },
    { id: 'mountain',     label: 'Mountains & Highlands', note: 'High chains, passes, glaciers, mines and terraced valleys' },
    { id: 'volcanic',     label: 'Volcanic Lands', note: 'Lava fields, craters, hot springs, ash and volcanic soil' },
    { id: 'coastal',      label: 'Coastlands',   note: 'Beaches, dunes, cliffs, salt marsh, lagoons and natural harbours' },
    { id: 'snow',         label: 'Snowlands',    note: 'Snow forests, frozen lakes, alpine fields, blizzards and spring thaw' },
    { id: 'savanna',      label: 'Savanna',      note: 'Tall grass, flat-crowned trees and a long dry season' },
    { id: 'swamp',        label: 'Swamps & Bogs', note: 'Shallow water, alder carr, reeds, fens and deep peat' },
    { id: 'mediterranean',label: 'Mediterranean',note: 'Warm dry summers and olive hills' },
    { id: 'arid',         label: 'Arid',         note: 'Steppe, desert plateaus and oases' },
    { id: 'enchanted',    label: 'Enchanted',    note: 'A milder climate with uncanny colours' },
    { id: 'tropical',     label: 'Tropical',     note: 'Hot, humid rainforest, giant trees and heavy rain' },
];

export const DEFAULT_WORLD_OPTIONS = {
    size: 'standard', shape: 'continent', climate: 'temperate',
    landmass: 50, ruggedness: 55, forests: 52, water: 48, fertility: 55, resources: 50,
    mountains: 55, rivers: 50, lakes: 50, coastline: 50, snow: 50, wetlands: 50, aridity: 50,
};

const NUMERIC_KEYS = [
    'landmass', 'ruggedness', 'forests', 'water', 'fertility', 'resources',
    'mountains', 'rivers', 'lakes', 'coastline', 'snow', 'wetlands', 'aridity',
];

const IDS = {
    size: new Set(Object.keys(WORLD_SIZES)),
    shape: new Set(WORLD_SHAPES.map(entry => entry.id)),
    climate: new Set(CLIMATES.map(entry => entry.id)),
};

export function normalizeWorldOptions(options = {}) {
    const normalized = {};
    for (const key of NUMERIC_KEYS) {
        const value = Number(options?.[key]);
        normalized[key] = Number.isFinite(value) ? Math.round(clamp(value, 0, 100)) : DEFAULT_WORLD_OPTIONS[key];
    }
    normalized.size = IDS.size.has(options?.size) ? options.size : DEFAULT_WORLD_OPTIONS.size;
    normalized.shape = IDS.shape.has(options?.shape) ? options.shape : DEFAULT_WORLD_OPTIONS.shape;
    normalized.climate = IDS.climate.has(options?.climate) ? options.climate : DEFAULT_WORLD_OPTIONS.climate;
    // Hot field samplers check this flag on every sample. Keep it out of
    // enumeration, JSON and equality so the option record itself is unchanged.
    Object.defineProperty(normalized, '__normalized', { value: true, enumerable: false });
    return normalized;
}

export function resolveWorldDimensions(options = {}) {
    const size = WORLD_SIZES[options?.size] || WORLD_SIZES.standard;
    return { w: size.w, h: size.h, id: size.id };
}

// Terrain is sampled on a grid above tile resolution so slopes stay detailed.
// The cap keeps even a colossal realm near 1.3 million terrain pixels.
export function terrainResolutionFor(w, h) {
    const max = Math.max(w, h);
    if (max <= 128) return 5;
    if (max <= 192) return 4;
    if (max <= 352) return 3;
    return 2;
}

export function normalizeWorldSeed(seed) {
    const value = Number(seed);
    return Number.isSafeInteger(value) && value > 0 ? value : 1;
}

export function seaLevelFor(options = {}) {
    const o = normalizeWorldOptions(options);
    const level = BIOME.SHALLOW_WATER
        + (o.water - 50) * 0.00115
        - (o.landmass - 50) * 0.00075;
    return clamp(level, 0.235, 0.395);
}

// ── geographic shaping ────────────────────────────────────────

function shapeField(nx, ny, shape, edgeNoise, coastScale = 1) {
    const dx = nx * 2 - 1;
    const dy = ny * 2 - 1;
    const dist = Math.hypot(dx, dy);

    if (shape === 'archipelago') {
        const isles = fbm(nx * 4.6 + 7.3, ny * 4.6 + 2.1, 4, 0.55, 2.25);
        const cluster = smoothstep(0.46, 0.66, isles - dist * 0.16 * coastScale);
        return clamp(cluster * smoothstep(1.15, 0.3, dist), 0, 1);
    }
    if (shape === 'coastal') {
        // A coastal start is a broad landmass with the sea held to one edge.
        // The old mask made almost the whole region water, so the centre keep
        // was pushed into the last dry corner and its satellite buildings
        // spawned in the sea. Keep the shoreline within view of the centre
        // while the west and centre stay one connected landmass.
        const wobble = (edgeNoise - 0.5) * 0.24 * coastScale;
        return smoothstep(0.60, 0.46, nx + wobble + (ny - 0.5) * 0.18);
    }
    if (shape === 'inland' || shape === 'valley') return 1;
    // Continent: broad centre, ragged coastline.
    return smoothstep(1.16, 0.52, dist + (edgeNoise - 0.5) * 0.20 * coastScale);
}

export function sampleHeight(wx, wy, W, H, rawOptions = {}) {
    const options = rawOptions.__normalized ? rawOptions : normalizeWorldOptions(rawOptions);
    const nx = clamp(wx / W, 0, 1);
    const ny = clamp(wy / H, 0, 1);

    // Domain warp keeps coastlines and ridges from looking machine-made.
    const warpX = (fbm(wx * 0.0062 + 13.7, wy * 0.0062 + 3.1, 3, 0.5, 2.0) - 0.5) * 46;
    const warpY = (fbm(wx * 0.0062 - 8.3, wy * 0.0062 + 19.2, 3, 0.5, 2.0) - 0.5) * 46;
    const base = fbm((wx + warpX) * NOISE_SCALE, (wy + warpY) * NOISE_SCALE, 6, 0.52, 2.1);
    const ridge = ridged((wx + 31) * NOISE_SCALE * 1.55, (wy + 17) * NOISE_SCALE * 1.55, 5);
    const edgeNoise = fbm(nx * 3.4 + 5.2, ny * 3.4 + 8.7, 3, 0.55, 2.0);
    const rugged = 0.30 + (options.ruggedness / 100) * 1.55;
    // Defaults preserve the original landscape: 55 mountains is a 1.0 multiplier.
    const mountainScale = 0.45 + options.mountains / 100;
    const coastScale = 0.55 + options.coastline / 100 * 0.9;

    let h = base * 0.84 + Math.pow(clamp((base - 0.42) / 0.58, 0, 1), 1.5) * ridge * 0.38 * rugged * mountainScale;
    h += (edgeNoise - 0.5) * 0.05;
    h += (options.mountains - 50) * 0.0009 * smoothstep(0.30, 0.80, h);

    if (options.shape === 'inland') {
        const dist = Math.hypot(nx * 2 - 1, ny * 2 - 1);
        h = 0.445 + h * 0.33 + smoothstep(0.52, 1.0, dist) * 0.22 + (edgeNoise - 0.5) * 0.05;
    } else if (options.shape === 'valley') {
        const dist = Math.hypot(nx * 2 - 1, ny * 2 - 1);
        h = 0.465 + h * 0.24 + Math.pow(dist, 2.05) * 0.30 + (edgeNoise - 0.5) * 0.04;
    } else {
        const mask = shapeField(nx, ny, options.shape, edgeNoise, coastScale);
        h = h * (0.44 + 0.56 * mask) + 0.36 * (mask - 0.55) + (base - 0.5) * 0.10;
    }

    h += (options.landmass - 50) * 0.00115 - (options.water - 50) * 0.00095;
    // The dedicated mountain climate lifts ridges and peaks without turning
    // every lowland into a plateau. Foothills and sheltered valleys remain.
    if (options.climate === 'mountain') {
        h += 0.035 + smoothstep(0.28, 0.78, h) * 0.12;
    }
    // Volcanic country builds broad shields and steep cones on the same base
    // terrain. The profile still chooses the formation per tile; this lift
    // only keeps the land above the shoreline and gives the relief room to read.
    if (options.climate === 'volcanic') {
        h += 0.04 + smoothstep(0.24, 0.7, h) * 0.15;
    }
    // Coastlands keep long, low shelves and a ragged tidal edge. The lift is
    // deliberately small: the shore is made by the existing sea level, not by
    // a second terrain type, so rivers, islands and lake carving still work.
    if (options.climate === 'coastal') {
        h += 0.012 + (edgeNoise - 0.5) * 0.026;
    }
    // Snowlands build broad high shoulders above a low, ice-scoured shore.
    // The lift leaves room for frozen lakes and rivers while making alpine
    // snowfields, passes and permanent snow a real part of the same terrain.
    if (options.climate === 'snow') {
        h += 0.035 + smoothstep(0.25, 0.72, h) * 0.14 + (edgeNoise - 0.5) * 0.018;
    }
    return clamp(h, 0, 1);
}

export function sampleMoisture(wx, wy, rawOptions = {}) {
    const options = rawOptions.__normalized ? rawOptions : normalizeWorldOptions(rawOptions);
    const noise = fbm((wx + 512) * NOISE_SCALE * 1.28, (wy + 512) * NOISE_SCALE * 1.28, 4, 0.55, 2.0);
    // The tropical profile is humid even away from a river; the wetlands and
    // fertility sliders still move the local water table inside that envelope.
    const tropical = options.climate === 'tropical' ? 0.2 : 0;
    // Cold, poorly drained ground keeps many small hollows and fens even where
    // the terrain is otherwise open. This is moisture, not a second biome.
    const tundra = options.climate === 'tundra' ? 0.05 : 0;
    // Savanna is drier than the rainforest but not a desert: the wet-season
    // pulse in the ecology profile carries the real seasonal contrast.
    const savanna = options.climate === 'savanna' ? -0.03 : 0;
    // The taiga is damp, poorly drained and full of small hollows; this is the
    // same moisture field that later forms moss floors, bogs and forest ponds.
    const taiga = options.climate === 'taiga' ? 0.05 : 0;
    // The wetland climate keeps a high water table across the low ground, so
    // fens, carr and open pools occur as real formations rather than rare
    // exceptions. The aridity slider still trims the local envelope.
    const swamp = options.climate === 'swamp' ? 0.12 : 0;
    // Mountain country is drier than a wetland but not a desert; springs,
    // snowmelt and shaded north faces still carry real water.
    const mountain = options.climate === 'mountain' ? -0.02 : 0;
    // Volcanic soils are often dry on the surface and wet at the spring line.
    // The local water table is low, but hot springs are added by the profile.
    const volcanic = options.climate === 'volcanic' ? -0.05 : 0;
    // The maritime climate carries damp air and salt-laden fog inland, but the
    // coast's free-draining sand and shingle are still dry at the surface.
    const coastal = options.climate === 'coastal' ? 0.075 : 0;
    // Snowlands keep a low but real water table: frozen hollows, spring melt
    // and sheltered conifer stands still exist under the permanent cold.
    const snow = options.climate === 'snow' ? 0.035 : 0;
    return clamp(
        noise + tropical + tundra + savanna + taiga + swamp + mountain + volcanic + coastal + snow + (options.forests - 50) * 0.0032 + (options.fertility - 50) * 0.0016
        + (options.wetlands - 50) * 0.0016 - (options.aridity - 50) * 0.0012,
        0, 1
    );
}

export function sampleTemperature(wx, wy, W, H, height, sea, rawOptions = {}) {
    const options = rawOptions.__normalized ? rawOptions : normalizeWorldOptions(rawOptions);
    const base = { temperate: 0.58, northern: 0.33, taiga: 0.27, tundra: 0.20, snow: 0.12, mountain: 0.34, volcanic: 0.72, coastal: 0.59, savanna: 0.76, swamp: 0.55, mediterranean: 0.69, arid: 0.79, enchanted: 0.52, tropical: 0.84 }[options.climate] ?? 0.58;
    const latitude = 1 - Math.abs(wy / H - 0.5) * 2;   // 1 at the equator, 0 at the poles
    let t = base + (latitude - 0.62) * 0.26 - Math.max(0, height - sea) * 0.30;
    t += (fbm(wx * 0.0085 + 91.3, wy * 0.0085 + 17.9, 3, 0.5, 2.1) - 0.5) * 0.07;
    t += (options.aridity - 50) * 0.0009 - (options.snow - 50) * 0.0012;
    return clamp(t, 0, 1);
}

// ── water features (shared by the preview and the world) ──────

function hashSeed(seed) {
    let s = (Number(seed) >>> 0) || 1;
    return () => {
        s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
        return s / 0x100000000;
    };
}

// Traces rivers downhill from high ground and fills the basin at their end
// as a lake. Operates on any height grid, so the preview and the full realm
// use exactly the same geographic rules.
function sliderValue(options, key) {
    const value = Number(options?.[key]);
    return Number.isFinite(value) ? clamp(value, 0, 100) : DEFAULT_WORLD_OPTIONS[key];
}

function carveWaterFeaturesLegacy(heights, width, height, seed, sea, options = {}) {
    const rand = hashSeed(seed ^ 0x9e3779b9);
    const riverSetting = sliderValue(options, 'rivers');
    const lakeSetting = sliderValue(options, 'lakes');
    const area = width * height;
    const riverBudget = Math.min(220, Math.max(1, Math.round(area / 5200 * (0.35 + riverSetting / 100 * 1.3))));
    const lakeScale = 0.6 + lakeSetting / 100 * 0.8;
    const rivers = [];
    const width2 = width - 2;

    for (let attempt = 0; attempt < riverBudget * 14 && rivers.length < riverBudget; attempt++) {
        const sx = 1 + Math.floor(rand() * width2);
        const sy = 1 + Math.floor(rand() * (height - 2));
        const start = heights[sy * width + sx];
        if (!(start > sea + 0.16)) continue;

        const path = [];
        let cx = sx, cy = sy;
        let reachedSea = false;

        for (let step = 0; step < Math.max(80, width + height); step++) {
            const idx = cy * width + cx;
            path.push(idx);
            if (heights[idx] < sea - 0.005) { reachedSea = true; break; }

            let best = Infinity, bx = cx, by = cy;
            for (let oy = -1; oy <= 1; oy++) {
                for (let ox = -1; ox <= 1; ox++) {
                    if (!ox && !oy) continue;
                    const nx = cx + ox, ny = cy + oy;
                    if (nx < 1 || ny < 1 || nx >= width - 1 || ny >= height - 1) continue;
                    const value = heights[ny * width + nx] + rand() * 0.004;
                    if (value < best) { best = value; bx = nx; by = ny; }
                }
            }
            const here = heights[cy * width + cx];
            if (best >= here - 0.0004) {
                // Local basin: the river ends in a lake.
                const radius = Math.max(1, Math.round((2 + Math.floor(rand() * 3)) * lakeScale));
                for (let oy = -radius; oy <= radius; oy++) {
                    for (let ox = -radius; ox <= radius; ox++) {
                        if (ox * ox + oy * oy > radius * radius) continue;
                        const nx = cx + ox, ny = cy + oy;
                        if (nx < 1 || ny < 1 || nx >= width - 1 || ny >= height - 1) continue;
                        const index = ny * width + nx;
                        heights[index] = Math.min(heights[index], sea - 0.012);
                    }
                }
                break;
            }
            cx = bx; cy = by;
        }

        if (path.length < 10) continue;

        // Carve a narrow channel with soft banks.
        for (const idx of path) {
            const px = idx % width;
            for (let oy = -1; oy <= 0; oy++) {
                for (let ox = -1; ox <= 1; ox++) {
                    const nx = px + ox, ny = ((idx / width) | 0) + oy;
                    if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
                    const ni = ny * width + nx;
                    const depth = ox === 0 && oy === 0 ? 0.020 : 0.008;
                    heights[ni] = Math.min(heights[ni], sea - depth);
                }
            }
        }
        rivers.push(path);
    }

    // The lakes slider also scatters standalone basins in low ground above its
    // neutral 50 setting. At 50 generation is byte-for-byte the legacy model,
    // so old saves keep the exact terrain they were created with.
    const lakeBudget = Math.max(0, Math.min(24, Math.round(area / 60000 * (lakeSetting - 50) / 50)));
    for (let lake = 0; lake < lakeBudget; lake++) {
        let cx = 6 + Math.floor(rand() * (width - 12));
        let cy = 6 + Math.floor(rand() * (height - 12));
        let lowest = Infinity;
        for (let oy = -5; oy <= 5; oy++) {
            for (let ox = -5; ox <= 5; ox++) {
                const nx = cx + ox, ny = cy + oy;
                if (nx < 2 || ny < 2 || nx >= width - 2 || ny >= height - 2) continue;
                const value = heights[ny * width + nx];
                if (value < lowest) { lowest = value; cx = nx; cy = ny; }
            }
        }
        if (!(lowest > sea + 0.012)) continue;
        const radius = Math.max(1, Math.round((2 + Math.floor(rand() * 3)) * lakeScale));
        for (let oy = -radius; oy <= radius; oy++) {
            for (let ox = -radius; ox <= radius; ox++) {
                if (ox * ox + oy * oy > radius * radius) continue;
                const nx = cx + ox, ny = cy + oy;
                if (nx < 1 || ny < 1 || nx >= width - 1 || ny >= height - 1) continue;
                const index = ny * width + nx;
                heights[index] = Math.min(heights[index], sea - 0.012);
            }
        }
    }
    return rivers;
}

// ── water carving, generation versions 2, 3 and 4 ──────────────
//
// Version 1 lowered complete discs to `sea - 0.012`. That made flat plates
// with vertical rims: at four samples per tile a small pond could only be an
// eight-sided star. Version 2 subtracts a smooth, noise-warped depression from
// the real height field instead, so the shoreline is wherever the carved
// terrain crosses sea level and follows the landscape instead of a stamp.
// Version 3 keeps the same water bodies but blends the bank into the untouched
// local slope. A fixed bank slope cut a shelf into steep hillsides and ended in
// a one-sample wall; the blend reaches the original height with zero slope at
// the outer edge instead. Version 4 keeps that bank treatment but carves a
// monotone bed and attaches real tributary reaches to the main channels, so
// the derived hydrology can build one flow-accumulation tree instead of a set
// of independent source-to-sea traces. Saved realms keep their generation
// version: version 3 remains available for old saves, version 2 for older
// saves, and version 1 for pre-v2 saves.
export const TERRAIN_GENERATION_VERSION = 4;

// A save without a version marker belongs to version 1. Versions 2 and 3 are
// rebuilt with their original generator; an unknown newer version falls back to
// the newest version this build understands rather than silently using v1.
export function resolveSavedTerrainVersion(value, current = TERRAIN_GENERATION_VERSION) {
    const version = Number(value);
    if (!Number.isInteger(version) || version < 2) return 1;
    return Math.min(version, current);
}

// A flat bed with a short, gentle bank. Carving a deep bowl made the shader
// paint the whole slope as bare rock, and the visible water shrank to a dot in
// the middle. The bed follows `sea - bedDepth` for lakes and the local channel
// for rivers. Version 2 rises at a fixed slope; version 3 instead blends toward
// the terrain that was there before the carve, so a steep hillside stays steep
// without forming a terrace or a wall.
function carveBasin(heights, width, height, cx, cy, radius, bed, bankSlope, bankWidth, seedA, seedB, irregular, smoothBank = false, maxBankWidth = bankWidth) {
    if (!(radius > 0) || !(bankSlope > 0) || !(bankWidth > 0)) return;
    const reachWidth = smoothBank ? Math.max(bankWidth, maxBankWidth) : bankWidth;
    const reach = Math.ceil(radius * 1.22 + reachWidth);
    const x0 = Math.max(0, Math.floor(cx - reach));
    const x1 = Math.min(width - 1, Math.ceil(cx + reach));
    const y0 = Math.max(0, Math.floor(cy - reach));
    const y1 = Math.min(height - 1, Math.ceil(cy + reach));
    for (let y = y0; y <= y1; y++) {
        const oy = y - cy;
        const row = y * width;
        for (let x = x0; x <= x1; x++) {
            const ox = x - cx;
            const d = Math.hypot(ox, oy);
            let rim = 1;
            if (irregular) {
                const angle = Math.atan2(oy, ox);
                rim += 0.18 * Math.sin(angle * 3 + seedA)
                    + 0.09 * Math.sin(angle * 5 - seedB)
                    + 0.05 * Math.sin(angle * 8 + seedA * 1.7);
            }
            const flat = radius * rim;
            if (d > flat + reachWidth) continue;
            const grain = 0.985 + 0.03 * hash2(x + ((seedA * 97) | 0), y + ((seedB * 89) | 0));
            const index = row + x;
            const original = heights[index];
            let target;
            if (smoothBank) {
                // A fixed-width bank had to climb a steep hillside too fast and
                // then jumped to the untouched slope. Widen it only as far as
                // this cell's relief needs to stay at the base slope, capped by
                // maxBankWidth. Smoothstep has zero derivative at both ends, so
                // the bank flows into the bed and the hillside without a wall.
                const neededWidth = original > bed ? (original - bed) / bankSlope : bankWidth;
                const width = Math.min(reachWidth, Math.max(bankWidth, neededWidth));
                const t = clamp((d - flat) / width, 0, 1);
                const blend = t * t * (3 - 2 * t);
                target = bed * grain * (1 - blend) + original * blend;
            } else {
                target = (bed + Math.max(0, d - flat) * bankSlope) * grain;
            }
            if (target < original) heights[index] = target > 0 ? target : 0;
        }
    }
}

function carveMonotoneRiverPath(heights, width, height, sea, path, channelWidth,
    smoothBank, bedByIndex, { branch = false } = {}) {
    if (!Array.isArray(path) || path.length < 2) return;
    const limit = branch ? path.length - 1 : path.length;
    if (limit < 1) return;
    const source = path[0];
    const mouth = path[path.length - 1];
    const startBed = heights[source] - 0.028;
    let endBed;
    if (branch) {
        const parentBed = bedByIndex[mouth];
        endBed = Number.isFinite(parentBed)
            ? parentBed + 0.0012
            : heights[mouth] - 0.038;
    } else {
        endBed = heights[mouth] < sea - 0.002 ? sea - 0.018 : heights[mouth] - 0.042;
    }
    let previousBed = startBed;
    for (let position = 0; position < limit; position++) {
        const index = path[position];
        const t = limit <= 1 ? 1 : position / (limit - 1);
        let bed = startBed + (endBed - startBed) * t;
        // Keep the centre line below every current side neighbour. This is the
        // cheap equivalent of a hydraulic carve: the D8 network sees the bed as
        // the lowest route without a second flow calculation in the terrain
        // generator. Heights are mutated in path order, so the downstream cell
        // is lowered again when its own turn arrives.
        let localMin = heights[index];
        const x = index % width, y = (index / width) | 0;
        for (let oy = -1; oy <= 1; oy++) {
            for (let ox = -1; ox <= 1; ox++) {
                if (!ox && !oy) continue;
                const nx = x + ox, ny = y + oy;
                if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
                localMin = Math.min(localMin, heights[ny * width + nx]);
            }
        }
        bed = Math.min(bed, heights[index] - 0.012, localMin - 0.006);
        if (position > 0) bed = Math.min(bed, previousBed - 0.00018);
        // A tributary must stay above the main bed at its junction, otherwise
        // the D8 tree would reverse the branch into its parent.
        if (branch && position === limit - 1) {
            bed = Math.max(bed, endBed);
            if (position > 0) bed = Math.min(bed, previousBed - 0.00018);
        }
        const px = x, py = y;
        const wobble = 0.86 + 0.24 * Math.sin(px * 0.13 + py * 0.09 + (source % 29) * 0.17);
        carveBasin(heights, width, height, px, py,
            channelWidth * wobble * (branch ? 0.58 + 0.42 * t : 1),
            bed, 0.028, 1.6, px * 0.7, py * 0.9, false, smoothBank,
            branch ? 4 : 6);
        bedByIndex[index] = bed;
        previousBed = bed;
    }
}

export function carveWaterFeatures(heights, width, height, seed, sea, options = {}) {
    const version = Number(options.__terrainVersion) || TERRAIN_GENERATION_VERSION;
    if (version < 2) return carveWaterFeaturesLegacy(heights, width, height, seed, sea, options);
    const smoothBank = version >= 3;
    const monotoneCarve = version >= 4;

    const rand = hashSeed(seed ^ 0x9e3779b9);
    const riverSetting = sliderValue(options, 'rivers');
    const lakeSetting = sliderValue(options, 'lakes');
    const resolution = Math.max(1, Math.min(6, Math.round(Number(options.__resolution) || 1)));
    const tiles = (width / resolution) * (height / resolution);
    // The old budget counted terrain samples. At four samples per tile that
    // put roughly one puddle in every five tiles, which is the leopard pattern.
    // Count tiles instead, so a standard realm gets a handful of real rivers.
    const riverBudget = Math.min(26, Math.max(1, Math.round(tiles / 5200 * (0.15 + riverSetting / 100 * 1.5))));
    const lakeFactor = Math.max(0, (lakeSetting - 10) / 90);
    const lakeBudget = Math.min(40, Math.round((tiles / 5000) * lakeFactor));
    const lakeScale = 0.75 + lakeSetting / 100 * 0.85;
    const channelWidth = 1.05 * resolution;
    const bodies = [];
    const rivers = [];
    const networkBed = monotoneCarve ? new Float32Array(width * height).fill(NaN) : null;
    const width2 = width - 2;

    for (let attempt = 0; attempt < riverBudget * 18 && rivers.length < riverBudget; attempt++) {
        const sx = 1 + Math.floor(rand() * width2);
        const sy = 1 + Math.floor(rand() * (height - 2));
        if (!(heights[sy * width + sx] > sea + 0.16)) continue;

        const path = [];
        let cx = sx, cy = sy;

        for (let step = 0; step < Math.max(120, width + height); step++) {
            const index = cy * width + cx;
            path.push(index);
            if (heights[index] < sea - 0.002) break;

            let best = Infinity, bx = cx, by = cy;
            for (let oy = -1; oy <= 1; oy++) {
                for (let ox = -1; ox <= 1; ox++) {
                    if (!ox && !oy) continue;
                    const nx = cx + ox, ny = cy + oy;
                    if (nx < 1 || ny < 1 || nx >= width - 1 || ny >= height - 1) continue;
                    const value = heights[ny * width + nx] + rand() * 0.004;
                    if (value < best) { best = value; bx = nx; by = ny; }
                }
            }
            const here = heights[index];
            if (best >= here - 0.0004) {
                // A local basin becomes a lake only when it sits close enough
                // to sea level to fill naturally. High shelves stay dry hollows
                // instead of the deep craters version 1 cut into plateaus.
                const need = here - sea;
                if (need > 0.006 && need < 0.16) {
                    const radius = (2.4 + rand() * 2.4) * lakeScale * resolution;
                    carveBasin(heights, width, height, cx, cy, radius, sea - 0.028,
                        0.018 + rand() * 0.008, 11 * resolution,
                        rand() * 6.283, rand() * 6.283, true, smoothBank);
                    bodies.push({ x: cx, y: cy, r: radius });
                }
                break;
            }
            cx = bx; cy = by;
        }

        if (path.length < 12) continue;

        // Carve a valley with a soft cross-section. From version 4 the bed is
        // strictly monotone along the path; the old local-height bed could rise
        // downstream, leaving most channel cells as D8 sinks and preventing any
        // real flow accumulation. High ground stays dry, but the whole reach is
        // now a connected downhill route into its mouth or basin.
        if (!monotoneCarve) {
            for (const index of path) {
                const px = index % width;
                const py = (index / width) | 0;
                const wobble = 0.9 + 0.28 * Math.sin(px * 0.11 + py * 0.07 + (seed % 31) * 0.13);
                const bed = heights[index] - 0.045;
                carveBasin(heights, width, height, px, py, channelWidth * wobble, bed,
                    0.030, 1.7 * resolution, px * 0.7, py * 0.9, false, smoothBank,
                    6 * resolution);
            }
        } else {
            carveMonotoneRiverPath(heights, width, height, sea, path, channelWidth,
                smoothBank, networkBed, { branch: false });
        }
        rivers.push(path);
    }

    // Standalone lakes prefer real low ground. Their rims are noise-warped and
    // their depth is tied to the local relief, so the sea contour is organic.
    for (let lake = 0; lake < lakeBudget; lake++) {
        const margin = Math.max(3, Math.round(3 * resolution));
        let cx = margin + Math.floor(rand() * Math.max(1, width - margin * 2));
        let cy = margin + Math.floor(rand() * Math.max(1, height - margin * 2));
        let lowest = Infinity, lx = cx, ly = cy;
        const search = Math.max(2, Math.round(4 * resolution));
        for (let oy = -search; oy <= search; oy++) {
            for (let ox = -search; ox <= search; ox++) {
                const nx = cx + ox, ny = cy + oy;
                if (nx < 2 || ny < 2 || nx >= width - 2 || ny >= height - 2) continue;
                const value = heights[ny * width + nx];
                if (value < lowest) { lowest = value; lx = nx; ly = ny; }
            }
        }
        const need = lowest - sea;
        if (!(need > 0.006 && need < 0.145)) continue;
        const radius = (2.2 + rand() * 2.8) * lakeScale * resolution;
        if (bodies.some(body => Math.hypot(body.x - lx, body.y - ly) < (body.r + radius) * 0.45)) continue;
        carveBasin(heights, width, height, lx, ly, radius, sea - 0.028,
            0.018 + rand() * 0.008, 11 * resolution,
            rand() * 6.283, rand() * 6.283, true, smoothBank);
        bodies.push({ x: lx, y: ly, r: radius });
    }

    return rivers;
}

// ── classification ────────────────────────────────────────────

export function classifyTerrain(height, moisture, temperature, sea) {
    if (height < sea) return 'water';
    if (height < sea + 0.016) return 'beach';
    if (temperature < 0.17 || height > 0.925) return 'snow';
    if (height > 0.79) return 'rock';
    if (temperature < 0.27) return 'tundra';
    if (temperature < 0.4) return 'taiga';
    if (moisture > 0.74 && height < sea + 0.075) return 'swamp';
    if (temperature > 0.68 && moisture < 0.3) return 'desert';
    if (temperature > 0.56 && moisture < 0.44) return 'steppe';
    if (moisture > 0.66 && temperature > 0.38) return 'dense-forest';
    if (moisture > 0.44) return 'forest';
    return 'meadow';
}

// Gameplay code understands a smaller vocabulary; map the richer biomes onto it.
export function gameplayBiome(biome) {
    if (biome === 'water') return 'water';
    if (biome === 'beach' || biome === 'desert') return 'sand';
    if (biome === 'rock' || biome === 'snow') return 'rock';
    if (biome === 'forest' || biome === 'dense-forest' || biome === 'taiga' || biome === 'swamp') return 'forest';
    return 'grass';
}

// ── colour model ──────────────────────────────────────────────

const PALETTES = {
    temperate: {
        waterDeep: [22, 56, 82], waterShallow: [54, 122, 142], foam: [206, 226, 226],
        dry: [156, 148, 98], meadow: [104, 142, 78], lush: [62, 110, 60], forest: [40, 82, 46],
        cold: [120, 132, 118], hot: [168, 152, 92], sand: [206, 190, 146], swamp: [80, 92, 60],
        rock: [116, 112, 102], snow: [226, 231, 234],
    },
    northern: {
        waterDeep: [18, 46, 66], waterShallow: [44, 100, 120], foam: [214, 228, 232],
        dry: [132, 136, 112], meadow: [88, 120, 84], lush: [52, 92, 60], forest: [34, 68, 48],
        cold: [138, 146, 140], hot: [150, 146, 104], sand: [176, 172, 146], swamp: [72, 84, 70],
        rock: [108, 110, 108], snow: [232, 238, 242],
    },
    tundra: {
        waterDeep: [16, 42, 60], waterShallow: [42, 92, 108], foam: [214, 228, 230],
        dry: [132, 134, 108], meadow: [104, 124, 94], lush: [72, 104, 80], forest: [54, 82, 66],
        cold: [142, 150, 146], hot: [150, 148, 116], sand: [174, 170, 150], swamp: [76, 92, 80],
        rock: [112, 116, 114], snow: [236, 241, 245],
    },
    taiga: {
        waterDeep: [18, 48, 66], waterShallow: [46, 102, 118], foam: [214, 228, 230],
        dry: [130, 128, 102], meadow: [94, 118, 84], lush: [58, 94, 66], forest: [30, 66, 48],
        cold: [138, 150, 146], hot: [154, 148, 110], sand: [178, 172, 146], swamp: [74, 86, 70],
        rock: [104, 108, 106], snow: [236, 242, 246],
    },
    savanna: {
        waterDeep: [24, 64, 72], waterShallow: [66, 126, 122], foam: [218, 224, 202],
        dry: [174, 137, 84], meadow: [140, 142, 74], lush: [100, 126, 58], forest: [74, 96, 50],
        cold: [150, 140, 108], hot: [192, 142, 76], sand: [208, 176, 124], swamp: [96, 102, 62],
        rock: [136, 110, 88], snow: [232, 231, 220],
    },
    swamp: {
        waterDeep: [18, 40, 38], waterShallow: [54, 82, 66], foam: [196, 208, 184],
        dry: [128, 120, 84], meadow: [104, 124, 78], lush: [70, 102, 62], forest: [46, 76, 48],
        cold: [120, 128, 112], hot: [154, 142, 96], sand: [174, 162, 126], swamp: [72, 78, 54],
        rock: [108, 110, 98], snow: [226, 234, 236],
    },
    mediterranean: {
        waterDeep: [24, 68, 96], waterShallow: [62, 140, 158], foam: [218, 232, 228],
        dry: [176, 158, 104], meadow: [128, 148, 82], lush: [84, 118, 58], forest: [56, 88, 48],
        cold: [140, 140, 110], hot: [186, 154, 88], sand: [214, 194, 146], swamp: [92, 96, 62],
        rock: [126, 116, 98], snow: [228, 230, 232],
    },
    arid: {
        waterDeep: [26, 72, 96], waterShallow: [66, 144, 154], foam: [222, 232, 224],
        dry: [188, 160, 104], meadow: [150, 146, 90], lush: [104, 118, 64], forest: [78, 94, 54],
        cold: [160, 148, 118], hot: [200, 158, 92], sand: [220, 194, 142], swamp: [98, 100, 66],
        rock: [136, 116, 92], snow: [230, 231, 228],
    },
    enchanted: {
        waterDeep: [30, 48, 92], waterShallow: [62, 118, 160], foam: [214, 226, 236],
        dry: [142, 128, 118], meadow: [96, 140, 102], lush: [58, 108, 84], forest: [44, 76, 74],
        cold: [126, 128, 140], hot: [160, 136, 116], sand: [196, 182, 158], swamp: [74, 84, 74],
        rock: [112, 106, 118], snow: [228, 232, 240],
    },
    tropical: {
        waterDeep: [14, 54, 66], waterShallow: [34, 112, 118], foam: [206, 230, 218],
        dry: [142, 134, 82], meadow: [74, 128, 66], lush: [42, 104, 50], forest: [24, 74, 42],
        cold: [116, 128, 112], hot: [160, 142, 82], sand: [204, 184, 136], swamp: [54, 78, 52],
        rock: [106, 108, 96], snow: [224, 232, 230],
    },
    mountain: {
        waterDeep: [24, 50, 68], waterShallow: [58, 112, 128], foam: [208, 226, 228],
        dry: [150, 144, 110], meadow: [112, 136, 92], lush: [76, 112, 68], forest: [38, 70, 50],
        cold: [132, 142, 144], hot: [172, 154, 108], sand: [184, 176, 148], swamp: [72, 88, 72],
        rock: [124, 124, 120], snow: [238, 243, 247],
    },
    volcanic: {
        waterDeep: [25, 50, 58], waterShallow: [58, 106, 106], foam: [214, 224, 216],
        dry: [78, 72, 65], meadow: [101, 98, 72], lush: [72, 94, 55], forest: [42, 65, 41],
        cold: [113, 109, 104], hot: [134, 83, 52], sand: [96, 88, 78], swamp: [62, 66, 54],
        rock: [62, 60, 58], snow: [220, 216, 207],
    },
    coastal: {
        waterDeep: [20, 68, 91], waterShallow: [55, 132, 139], foam: [218, 235, 229],
        dry: [188, 176, 130], meadow: [124, 145, 87], lush: [73, 116, 65], forest: [43, 85, 53],
        cold: [137, 148, 137], hot: [190, 164, 98], sand: [214, 198, 154], swamp: [83, 108, 72],
        rock: [129, 125, 111], snow: [228, 237, 239],
    },
    snow: {
        waterDeep: [26, 58, 76], waterShallow: [105, 154, 166], foam: [208, 231, 236],
        dry: [139, 138, 119], meadow: [105, 117, 99], lush: [76, 99, 84], forest: [48, 74, 61],
        cold: [178, 193, 197], hot: [151, 148, 125], sand: [174, 174, 158], swamp: [87, 102, 90],
        rock: [103, 110, 110], snow: [235, 243, 247],
    },
};

function hash2(px, py) {
    let value = Math.imul(px + 1, 0x9e3779b1) ^ Math.imul(py + 1, 0x85ebca77);
    value = Math.imul(value ^ (value >>> 15), 0x2c1b3c6d);
    return ((value ^ (value >>> 12)) >>> 0) / 0x100000000;
}

// The bake evaluates six trigonometric micro-relief terms for every terrain
// pixel. Their arguments split into an x part and a y part, so a small table
// of sin/cos pairs at integer coordinates replaces the per-pixel trig calls
// with the exact angle-sum identities. Coordinates outside the table (very
// large or negative live-chunk coordinates) keep the direct calls.
const RELIEF_TRIG_LIMIT = 768;
const RELIEF_TRIG = (() => {
    const axes = [
        [0.031, 0, 0.017, 0],       // sin(px*.031 + py*.017)
        [0.013, 0, -0.041, 1.7],    // sin(px*.013 - py*.041 + 1.7)
        [0.09, 0, 0.023, 0],        // sin(px*.09 + py*.023)
        [-0.019, 0, 0.12, 0],       // cos(py*.12 - px*.019)
        [0.37, 0, -0.29, 0],        // sin(px*.37 - py*.29)
        [0.21, 0, 0.43, 0]          // cos(px*.21 + py*.43)
    ];
    return axes.map(([cx, ox, cy, oy]) => {
        const x = new Float64Array(RELIEF_TRIG_LIMIT * 2);
        const y = new Float64Array(RELIEF_TRIG_LIMIT * 2);
        for (let i = 0; i < RELIEF_TRIG_LIMIT; i++) {
            const ax = i * cx + ox, ay = i * cy + oy;
            x[i * 2] = Math.sin(ax); x[i * 2 + 1] = Math.cos(ax);
            y[i * 2] = Math.sin(ay); y[i * 2 + 1] = Math.cos(ay);
        }
        return [x, y];
    });
})();

const RELIEF_TRIG_SCRATCH = new Float64Array(6);
function sampleReliefTrig(px, py) {
    if (px < 0 || py < 0 || px >= RELIEF_TRIG_LIMIT || py >= RELIEF_TRIG_LIMIT
        || (px | 0) !== px || (py | 0) !== py) return false;
    const ix = px * 2, iy = py * 2;
    const x1 = RELIEF_TRIG[0][0], y1 = RELIEF_TRIG[0][1];
    const x2 = RELIEF_TRIG[1][0], y2 = RELIEF_TRIG[1][1];
    const x3 = RELIEF_TRIG[2][0], y3 = RELIEF_TRIG[2][1];
    const x4 = RELIEF_TRIG[3][0], y4 = RELIEF_TRIG[3][1];
    const x5 = RELIEF_TRIG[4][0], y5 = RELIEF_TRIG[4][1];
    const x6 = RELIEF_TRIG[5][0], y6 = RELIEF_TRIG[5][1];
    RELIEF_TRIG_SCRATCH[0] = x1[ix] * y1[iy + 1] + x1[ix + 1] * y1[iy];
    RELIEF_TRIG_SCRATCH[1] = x2[ix] * y2[iy + 1] + x2[ix + 1] * y2[iy];
    RELIEF_TRIG_SCRATCH[2] = x3[ix] * y3[iy + 1] + x3[ix + 1] * y3[iy];
    RELIEF_TRIG_SCRATCH[3] = y4[iy + 1] * x4[ix + 1] - y4[iy] * x4[ix];
    RELIEF_TRIG_SCRATCH[4] = x5[ix] * y5[iy + 1] + x5[ix + 1] * y5[iy];
    RELIEF_TRIG_SCRATCH[5] = x6[ix + 1] * y6[iy + 1] - x6[ix] * y6[iy];
    return true;
}

// One continuous colour field instead of hard biome bands: every transition
// is a smooth blend, which is what makes the landscape read as natural.
export function terrainColor(height, moisture, temperature, px, py, climate, sea, shade = 0, seed = 1, out = null) {
    const P = PALETTES[climate] || PALETTES.temperate;
    const jitter = hash2(px, py) - 0.5;
    // The bake calls this once per terrain pixel. Keep the colour in scalar
    // registers with the exact mix/shift arithmetic; the old array-returning
    // helpers allocated several short-lived arrays for every pixel.
    let r, g, b, t;

    if (height < sea) {
        const depth = clamp((sea - height) / Math.max(0.02, sea), 0, 1);
        t = Math.pow(depth, 0.55);
        r = P.waterShallow[0] + (P.waterDeep[0] - P.waterShallow[0]) * t;
        g = P.waterShallow[1] + (P.waterDeep[1] - P.waterShallow[1]) * t;
        b = P.waterShallow[2] + (P.waterDeep[2] - P.waterShallow[2]) * t;
        const ripple = Math.sin(px * 0.43 + py * 0.61) * 0.5 + Math.sin(px * 0.12 - py * 0.33) * 0.5;
        const waterShift = ripple * 3.4 - depth * 7 + jitter * 2;
        r += waterShift; g += waterShift; b += waterShift;
        const shore = 1 - smoothstep(0, 0.035, sea - height);
        t = shore * 0.45;
        r = r + (P.foam[0] - r) * t;
        g = g + (P.foam[1] - g) * t;
        b = b + (P.foam[2] - b) * t;
        if (out) { out[0] = r; out[1] = g; out[2] = b; return out; }
        return [r, g, b];
    }

    const e = clamp((height - sea) / Math.max(0.001, 1 - sea), 0, 1);

    t = smoothstep(0.16, 0.48, moisture);
    r = P.dry[0] + (P.meadow[0] - P.dry[0]) * t;
    g = P.dry[1] + (P.meadow[1] - P.dry[1]) * t;
    b = P.dry[2] + (P.meadow[2] - P.dry[2]) * t;
    t = smoothstep(0.52, 0.78, moisture);
    r = r + (P.lush[0] - r) * t;
    g = g + (P.lush[1] - g) * t;
    b = b + (P.lush[2] - b) * t;
    t = smoothstep(0.52, 0.2, temperature) * 0.55;
    r = r + (P.cold[0] - r) * t;
    g = g + (P.cold[1] - g) * t;
    b = b + (P.cold[2] - b) * t;
    t = smoothstep(0.62, 0.92, temperature) * 0.38;
    r = r + (P.hot[0] - r) * t;
    g = g + (P.hot[1] - g) * t;
    b = b + (P.hot[2] - b) * t;

    const arid = smoothstep(0.6, 0.88, temperature) * (1 - smoothstep(0.2, 0.42, moisture));
    t = arid * 0.86;
    r = r + (P.sand[0] - r) * t;
    g = g + (P.sand[1] - g) * t;
    b = b + (P.sand[2] - b) * t;

    const wetland = smoothstep(0.66, 0.86, moisture) * smoothstep(0.16, 0.02, e);
    t = wetland * 0.82;
    r = r + (P.swamp[0] - r) * t;
    g = g + (P.swamp[1] - g) * t;
    b = b + (P.swamp[2] - b) * t;

    const forest = smoothstep(0.4, 0.66, moisture) * (1 - arid) * smoothstep(0.012, 0.12, e);
    // A mountain is mostly rock above the valley floor, not a green hill with
    // a grey cap. Gate the forest belt to the lower slopes before the rock
    // wash so the nival and scree belts read at a glance.
    const forestGate = climate === 'mountain' || climate === 'volcanic'
        ? 1 - smoothstep(0.28, 0.58, e) : 1;
    t = forest * 0.9 * forestGate;
    r = r + (P.forest[0] - r) * t;
    g = g + (P.forest[1] - g) * t;
    b = b + (P.forest[2] - b) * t;

    // Rock breaks through on steep, high ground; snow caps the peaks.
    const rock = climate === 'mountain'
        ? smoothstep(0.24, 0.64, e)
        : climate === 'volcanic'
            ? smoothstep(0.16, 0.54, e)
            : smoothstep(0.55, 0.82, e);
    t = rock * (climate === 'mountain' || climate === 'volcanic' ? 0.98 : 0.94);
    r = r + (P.rock[0] - r) * t;
    g = g + (P.rock[1] - g) * t;
    b = b + (P.rock[2] - b) * t;
    const snow = climate === 'tropical'
        ? smoothstep(0.88, 0.98, e)
        : climate === 'snow'
            // Snowlands are a snow landscape at every elevation. The baked
            // surface carries the broad cover; the snow detail layer paints
            // powder, ice, drifts, exposed ground and spring melt.
            ? clamp((0.74 + e * 0.22 + (1 - temperature) * 0.16) * 0.94, 0, 0.96)
        : climate === 'volcanic'
            // Volcanic peaks are dark rock and ash, not a temperate snow cap.
            // Snow can still fall in the seasonal detail layer; the baked
            // surface keeps the lava and crater colours readable.
            ? smoothstep(0.94, 1, e) * 0.32
        : climate === 'mountain'
            // Permanent snow belongs to the nival belt; lower slopes keep their
            // seasonal cover from the detail renderer. The line sits lower than
            // a generic alpine cap so highland realms read as highland from the
            // first tile, with the detail layer adding drift and aspect.
            ? smoothstep(0.66, 0.9, e)
        : climate === 'tundra'
            // Tundra soil is not permanently white. Snow belongs to the season
            // and to the high snowfields; the low ground still reads as moss,
            // lichen and shallow pools in summer.
            ? Math.max(smoothstep(0.72, 0.91, e), smoothstep(0.12, 0.03, temperature))
            : climate === 'taiga'
                // The taiga floor stays dark conifer forest in summer. Only
                // high exposed ground is painted as permanent snow.
                ? Math.max(smoothstep(0.82, 0.94, e), smoothstep(0.17, 0.08, temperature))
                // Temperate highlands keep a rock shoulder below a narrow
                // nival cap. A low snow line turned a whole massif into one
                // white sheet and erased its ridges.
                : Math.max(smoothstep(0.88, 0.97, e), smoothstep(0.22, 0.10, temperature));
    r = r + (P.snow[0] - r) * snow;
    g = g + (P.snow[1] - g) * snow;
    b = b + (P.snow[2] - b) * snow;

    // Sand ribbon with a ragged edge and pebble flecks where land meets water.
    const beachEdge = 0.028 + hash2(px >> 1, py >> 1) * 0.024;
    const beach = 1 - smoothstep(0.004, beachEdge, height - sea);
    t = beach * 0.92;
    r = r + (P.sand[0] - r) * t;
    g = g + (P.sand[1] - g) * t;
    b = b + (P.sand[2] - b) * t;
    if (beach > 0.55 && jitter > 0.18) { r -= 14; g -= 14; b -= 14; }

    // Ecotone wash: a wide, warped edge between habitats, packed into one
    // integer by the pure transition helper. It sits under the micro-relief so
    // the gradient still carries grain and never reads as an airbrushed stripe.
    const ecotone = transitionTint(height, moisture, temperature, px, py, climate, sea, seed);
    if (ecotone) {
        t = ((ecotone >>> 24) / 255) * 0.34;
        const tr = (ecotone >>> 16) & 255, tg = (ecotone >>> 8) & 255, tb = ecotone & 255;
        r = r + (tr - r) * t;
        g = g + (tg - g) * t;
        b = b + (tb - b) * t;
    }

    // Layered micro-relief: broad pasture patches, fine mottling and grain.
    let pasture, mottle, grain;
    if (sampleReliefTrig(px, py)) {
        pasture = RELIEF_TRIG_SCRATCH[0] * 0.5 + RELIEF_TRIG_SCRATCH[1] * 0.5;
        mottle = RELIEF_TRIG_SCRATCH[2] * 3.1 + RELIEF_TRIG_SCRATCH[3] * 2.5;
        grain = RELIEF_TRIG_SCRATCH[4] * 1.3 + RELIEF_TRIG_SCRATCH[5] * 1.1;
    } else {
        pasture = Math.sin(px * 0.031 + py * 0.017) * 0.5 + Math.sin(px * 0.013 - py * 0.041 + 1.7) * 0.5;
        mottle = Math.sin(px * 0.09 + py * 0.023) * 3.1 + Math.cos(py * 0.12 - px * 0.019) * 2.5;
        grain = Math.sin(px * 0.37 - py * 0.29) * 1.3 + Math.cos(px * 0.21 + py * 0.43) * 1.1;
    }
    t = Math.max(0, pasture) * 0.12;
    r = r + (P.meadow[0] - r) * t;
    g = g + (P.meadow[1] - g) * t;
    b = b + (P.meadow[2] - b) * t;
    t = Math.max(0, -pasture) * 0.1;
    r = r + (P.lush[0] - r) * t;
    g = g + (P.lush[1] - g) * t;
    b = b + (P.lush[2] - b) * t;
    const relief = pasture * 5.4 + mottle + grain + jitter * 5.2 + shade;
    if (out) { out[0] = r + relief; out[1] = g + relief; out[2] = b + relief; return out; }
    return [r + relief, g + relief, b + relief];
}

// ── shared world generation ───────────────────────────────────

// The preview and the live realm both read this one cached world. Starting a
// realm with the options currently shown in the forge therefore reuses the
// exact height, moisture, temperature and river arrays the player saw.
export function generateWorldData(seed, rawOptions = {}, terrainVersion = TERRAIN_GENERATION_VERSION) {
    const options = normalizeWorldOptions(rawOptions);
    const sampling = { ...options, __normalized: true };
    const worldSeed = normalizeWorldSeed(seed);
    const dims = resolveWorldDimensions(options);
    const sea = seaLevelFor(options);
    const resolution = terrainResolutionFor(dims.w, dims.h);
    const pixW = dims.w * resolution;
    const pixH = dims.h * resolution;
    const heights = new Float32Array(pixW * pixH);
    const moistures = new Float32Array(pixW * pixH);
    const temperatures = new Float32Array(pixW * pixH);

    initNoise(worldSeed);

    for (let py = 0; py < pixH; py++) {
        for (let px = 0; px < pixW; px++) {
            const wx = (px + 0.5) / resolution;
            const wy = (py + 0.5) / resolution;
            const index = py * pixW + px;
            const h = sampleHeight(wx, wy, dims.w, dims.h, sampling);
            heights[index] = h;
            moistures[index] = sampleMoisture(wx, wy, sampling);
            temperatures[index] = sampleTemperature(wx, wy, dims.w, dims.h, h, sea, sampling);
        }
    }

    // Rivers and their terminal lakes are carved into the very same grid the
    // realm uses. The preview never runs a separate, smaller simulation.
    const rivers = carveWaterFeatures(heights, pixW, pixH, worldSeed, sea,
        { ...sampling, __resolution: resolution, __terrainVersion: terrainVersion })
        .map(path => path.map(index => ({ x: index % pixW, y: Math.floor(index / pixW) })));

    // A little moisture bleeds into the banks so river valleys turn green.
    // The band is measured in tiles and falls off smoothly; the old four-pixel
    // ring read as a painted collar around every puddle.
    const bleedRadius = Math.max(2, Math.round(3.2 * resolution));
    for (const path of rivers) {
        for (let p = 0; p < path.length; p += 2) {
            const point = path[p];
            for (let oy = -bleedRadius; oy <= bleedRadius; oy++) {
                for (let ox = -bleedRadius; ox <= bleedRadius; ox++) {
                    const nx = point.x + ox, ny = point.y + oy;
                    if (nx < 0 || ny < 0 || nx >= pixW || ny >= pixH) continue;
                    const d = Math.hypot(ox, oy) / bleedRadius;
                    if (d >= 1) continue;
                    const index = ny * pixW + nx;
                    const boost = (1 - d) * (1 - d) * 0.16;
                    moistures[index] = Math.min(1, moistures[index] + boost);
                }
            }
        }
    }

    return {
        seed: worldSeed, options, dims, sea, resolution, pixW, pixH, terrainVersion,
        heights, moistures, temperatures, rivers,
    };
}

let cachedWorldKey = '';
let cachedWorldData = null;

export function worldDataKey(seed, rawOptions = {}, terrainVersion = TERRAIN_GENERATION_VERSION) {
    return normalizeWorldSeed(seed) + '|' + terrainVersion + '|' + JSON.stringify(normalizeWorldOptions(rawOptions));
}

export function getWorldData(seed, rawOptions = {}, terrainVersion = TERRAIN_GENERATION_VERSION) {
    const key = worldDataKey(seed, rawOptions, terrainVersion);
    if (key !== cachedWorldKey || !cachedWorldData) {
        cachedWorldData = generateWorldData(seed, rawOptions, terrainVersion);
        cachedWorldKey = key;
    }
    return cachedWorldData;
}

export function clearWorldDataCache() {
    cachedWorldKey = '';
    cachedWorldData = null;
}

// ── preview ───────────────────────────────────────────────────

// Draws the cached world data itself, pixel for pixel, fitted into the preview
// canvas. There is no second sampling pass and no preview-only river carving,
// so the shape the player approves is the shape the realm receives.
export function renderWorldPreview(ctx, width, height, rawOptions = {}, seed = 1) {
    const world = getWorldData(seed, rawOptions);
    const { pixW, pixH, heights, moistures, temperatures, sea, options, dims } = world;

    const image = ctx.createImageData(pixW, pixH);
    const data = image.data;
    for (let py = 0; py < pixH; py++) {
        for (let px = 0; px < pixW; px++) {
            const index = py * pixW + px;
            const h = heights[index];
            const west = heights[py * pixW + Math.max(0, px - 1)];
            const north = heights[Math.max(0, py - 1) * pixW + px];
            const northWest = heights[Math.max(0, py - 1) * pixW + Math.max(0, px - 1)];
            const shade = clamp((h - (west + north + northWest) / 3) * 2400, -30, 32);
            const color = terrainColor(h, moistures[index], temperatures[index], px, py, options.climate, sea, shade, seed);
            const offset = index * 4;
            data[offset] = clamp(Math.round(color[0]), 0, 255);
            data[offset + 1] = clamp(Math.round(color[1]), 0, 255);
            data[offset + 2] = clamp(Math.round(color[2]), 0, 255);
            data[offset + 3] = 255;
        }
    }

    const hasCanvas = typeof OffscreenCanvas !== 'undefined' || typeof document !== 'undefined';
    if (!hasCanvas) {
        // Headless fallback keeps the pure data path testable without a DOM.
        ctx.putImageData(image, 0, 0);
        return world;
    }

    const source = typeof OffscreenCanvas !== 'undefined'
        ? new OffscreenCanvas(pixW, pixH)
        : document.createElement('canvas');
    source.width = pixW;
    source.height = pixH;
    const sourceCtx = source.getContext('2d');
    if (!sourceCtx) return world;
    sourceCtx.putImageData(image, 0, 0);

    const canvasW = Math.max(1, Math.floor(width));
    const canvasH = Math.max(1, Math.floor(height));
    const fit = Math.min(canvasW, canvasH);
    const scale = fit / dims.w;
    const drawW = Math.max(1, Math.round(dims.w * scale));
    const drawH = Math.max(1, Math.round(dims.h * scale));
    const offsetX = (canvasW - drawW) / 2;
    const offsetY = (canvasH - drawH) / 2;

    ctx.save();
    ctx.fillStyle = '#101a14';
    ctx.fillRect(0, 0, canvasW, canvasH);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(source, offsetX, offsetY, drawW, drawH);
    ctx.restore();
    return world;
}

export { BIOME, PALETTES as TERRAIN_PALETTES };
