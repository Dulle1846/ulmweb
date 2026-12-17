// ═══════════════════════════════════════════════════════════════
//  OPEN GEOGRAPHY — one continuous field for the endless world
//
//  This module owns the macro geography outside the founded realm:
//  continents, ocean basins, mountain belts, plateaus, river valleys,
//  lakes, climate, rain shadows, rock, soil and rare regions. It is a
//  pure function of the world seed, the global coordinates, the global
//  world options and the generator version.
//
//  No chunk owns a private random stream. Every field is sampled at the
//  same global coordinate, so two neighbouring chunks meet on exactly the
//  same value. The boundaries of a chunk therefore cannot appear in the
//  terrain.
// ═══════════════════════════════════════════════════════════════

import { classifyTerrain, normalizeWorldOptions } from './terrain-model.js';

// Version 2 introduces the macro geography below. Version 1 keeps the
// shipped field byte-for-byte so an existing realm never changes its land.
export const WORLD_GENERATOR_VERSION = 2;
export const LEGACY_WORLD_GENERATOR_VERSION = 1;

export const GEOGRAPHY_RARE_CELL = 320;
export const GEOGRAPHY_RARE_CHANCE = 0.18;
export const GEOGRAPHY_RARE_MIN_RADIUS = 42;
export const GEOGRAPHY_RARE_MAX_RADIUS = 112;

const clamp = (value, min, max) => value < min ? min : value > max ? max : value;
const lerp = (a, b, t) => a + (b - a) * t;

function smoothstep(edge0, edge1, value) {
    if (!(edge1 > edge0)) return value >= edge1 ? 1 : 0;
    const t = clamp((value - edge0) / (edge1 - edge0), 0, 1);
    return t * t * (3 - 2 * t);
}

// The coordinate is split before mixing. A direct `x | 0` would repeat every
// 2^32 tiles; the split keeps every safe world coordinate distinct. The split
// is written inline: a chunk bake evaluates hundreds of thousands of noise
// corners and the old two-object return allocated on every one of them.
function hashWord(seed, x, y, salt) {
    const nx = Math.trunc(Number(x) || 0);
    const ny = Math.trunc(Number(y) || 0);
    const aLow = ((nx % 65536) + 65536) % 65536;
    const aHigh = Math.floor(nx / 65536);
    const bLow = ((ny % 65536) + 65536) % 65536;
    const bHigh = Math.floor(ny / 65536);
    let hash = Math.imul(aLow + salt, 374761393)
        ^ Math.imul(aHigh + salt, 668265263)
        ^ Math.imul(bLow + salt, 1442695041)
        ^ Math.imul(bHigh + salt, 2246822519)
        ^ Math.imul((Number(seed) >>> 0) + salt + 0xc2b2ae35, 3266489917);
    hash = Math.imul(hash ^ (hash >>> 16), 0x7feb352d);
    hash = Math.imul(hash ^ (hash >>> 15), 0x846ca68b);
    return (hash ^ (hash >>> 16)) >>> 0;
}

// Two 32-bit words make one exact 53-bit fraction. This is the same stable
// unit hash the frontier uses, so a chunk and a saved tile can never disagree.
export function geographyHash(seed, x, y, salt = 0) {
    const low = hashWord(seed, x, y, salt);
    const high = hashWord(seed ^ 0x9e3779b9, x, y, salt + 0x85ebca6b);
    return (low * 0x200000 + (high >>> 11)) / 0x20000000000000;
}

function valueNoise(seed, x, y, salt) {
    const x0 = Math.floor(x), y0 = Math.floor(y);
    const fx = x - x0, fy = y - y0;
    const sx = fx * fx * (3 - 2 * fx);
    const sy = fy * fy * (3 - 2 * fy);
    // A 32-bit lattice value is enough for a unit noise sample. The coordinates
    // are still split into low/high words, and the exposed geographyHash keeps
    // the full 53-bit form for identity and rare-site decisions.
    const a = hashWord(seed, x0, y0, salt) / 0x100000000;
    const b = hashWord(seed, x0 + 1, y0, salt) / 0x100000000;
    const c = hashWord(seed, x0, y0 + 1, salt) / 0x100000000;
    const d = hashWord(seed, x0 + 1, y0 + 1, salt) / 0x100000000;
    return lerp(lerp(a, b, sx), lerp(c, d, sx), sy);
}

function fbm(seed, x, y, octaves = 4, salt = 0) {
    let sum = 0, amplitude = 0.5, total = 0, frequency = 1;
    for (let octave = 0; octave < octaves; octave++) {
        sum += valueNoise(seed + octave * 1013, x * frequency, y * frequency, salt + octave * 37) * amplitude;
        total += amplitude;
        amplitude *= 0.52;
        frequency *= 2.07;
    }
    return total > 0 ? sum / total : 0.5;
}

function ridged(seed, x, y, octaves = 4, salt = 0) {
    let sum = 0, amplitude = 0.55, total = 0, frequency = 1;
    for (let octave = 0; octave < octaves; octave++) {
        const value = 1 - Math.abs(valueNoise(seed + octave * 977, x * frequency, y * frequency, salt + octave * 19) * 2 - 1);
        sum += value * value * amplitude;
        total += amplitude;
        amplitude *= 0.52;
        frequency *= 2.1;
    }
    return total > 0 ? sum / total : 0.5;
}

const windCache = new Map();
function windVector(seed) {
    const key = Number(seed) >>> 0;
    const cached = windCache.get(key);
    if (cached) return cached;
    const angle = geographyHash(key, 0, 0, 0x51ed) * Math.PI * 2;
    const wind = Object.freeze({ x: Math.cos(angle), y: Math.sin(angle) });
    if (windCache.size >= 16) windCache.clear();
    windCache.set(key, wind);
    return wind;
}

// A mountain belt is a low-frequency mask. Inside it the ridged field builds a
// chain that runs for dozens of chunks; outside it the same noise is only a
// gentle hill province.
function mountainBelt(seed, x, y) {
    const warp = (fbm(seed + 41, x * 0.0008, y * 0.0008, 2, 11) - 0.5) * 96;
    // A broad mask makes a province of highlands, not an isolated peak. The
    // crest exponent below then keeps only the spine at rock altitude.
    return smoothstep(0.50, 0.68, fbm(seed + 43, (x + warp) * 0.00072, (y - warp) * 0.00072, 2, 13));
}

// The rain shadow does not need the warp. Two octaves read the same upwind
// belt at lower cost and keep the lee side smooth across every chunk edge.
function mountainBeltFast(seed, x, y) {
    return smoothstep(0.50, 0.68, fbm(seed + 43, x * 0.00072, y * 0.00072, 2, 13));
}

export const RARE_REGION_TYPES = Object.freeze([
    Object.freeze({ id: 'ancient-forest', label: 'Ancient forest', note: 'Old, closed woodland that survived the surrounding clearances.' }),
    Object.freeze({ id: 'fertile-valley', label: 'Fertile valley', note: 'Deep alluvium and reliable water in a sheltered valley.' }),
    Object.freeze({ id: 'volcanic-isles', label: 'Volcanic isles', note: 'Young cones and ash soils rising from a shallow sea.' }),
    Object.freeze({ id: 'great-falls', label: 'Great falls', note: 'A river crosses a hard rock step in a long fall.' }),
    Object.freeze({ id: 'lake-district', label: 'Lake district', note: 'A basin filled by many connected lakes and wet meadows.' }),
    Object.freeze({ id: 'crystal-cavern', label: 'Crystal cavern', note: 'A limestone hollow lined with clear mineral growth.' }),
    Object.freeze({ id: 'badlands', label: 'Badlands', note: 'Soft, dry rock cut into sharp ridges and gullies.' }),
    Object.freeze({ id: 'sea-pillars', label: 'Sea pillars', note: 'Hard coastal stacks and arches resist the surf.' }),
    Object.freeze({ id: 'great-wonder', label: 'Great wonder', note: 'A rare natural landmark that travellers name from afar.' }),
]);

// A rare region needs one legible face at landscape distance, not only a
// different number in a survey. These muted accents are blended by the local
// rare strength, so the tint has no edge of its own.
export const RARE_SURFACE_TINTS = Object.freeze({
    'ancient-forest': Object.freeze([45, 83, 54]),
    'fertile-valley': Object.freeze([173, 155, 84]),
    'volcanic-isles': Object.freeze([89, 57, 44]),
    'great-falls': Object.freeze([145, 192, 201]),
    'lake-district': Object.freeze([79, 137, 151]),
    'crystal-cavern': Object.freeze([166, 194, 207]),
    'badlands': Object.freeze([164, 91, 58]),
    'sea-pillars': Object.freeze([105, 124, 131]),
    'great-wonder': Object.freeze([126, 99, 154]),
});

/**
 * One rare-region candidate for a cell. A cell either has a candidate or not;
 * the same seed and cell always produce the same centre, type and radius.
 */
// Memoising the candidate is pure: its full identity is the seed and the cell.
// The small cap keeps a very long walk bounded without changing one value.
// The value is deterministic and cheap: four hashes for the visible cells.
// The old 8,192-entry memo kept roughly a megabyte of rare-cell objects alive
// for the whole session and was part of the old-space that the 100 ms
// mark-compact had to walk. Do not retain a cache for pure arithmetic.
// Small linear cache without string keys: every field sample asks about at
// most four cells, and building a string key per ask was measurable inside a
// low-end chunk bake. Values are frozen and pure, so the lookup is exact.
const rareCellCache = [];
const RARE_CELL_CACHE_LIMIT = 128;
function rareCellValue(cellX, cellY, seed) {
    for (let i = 0; i < rareCellCache.length; i++) {
        const entry = rareCellCache[i];
        if (entry.cellX === cellX && entry.cellY === cellY && entry.seed === seed) return entry.value;
    }
    let value = null;
    const roll = geographyHash(seed, cellX, cellY, 0x9a1);
    if (roll < GEOGRAPHY_RARE_CHANCE) {
        const px = geographyHash(seed, cellX, cellY, 0x9a2);
        const py = geographyHash(seed, cellX, cellY, 0x9a3);
        const pr = geographyHash(seed, cellX, cellY, 0x9a4);
        const pt = geographyHash(seed, cellX, cellY, 0x9a5);
        const radius = lerp(GEOGRAPHY_RARE_MIN_RADIUS, GEOGRAPHY_RARE_MAX_RADIUS, pr);
        const type = RARE_REGION_TYPES[Math.min(RARE_REGION_TYPES.length - 1, Math.floor(pt * RARE_REGION_TYPES.length))];
        value = Object.freeze({
            id: type.id,
            type: type.id,
            label: type.label,
            note: type.note,
            cellX,
            cellY,
            x: cellX * GEOGRAPHY_RARE_CELL + GEOGRAPHY_RARE_CELL * (0.16 + px * 0.68),
            y: cellY * GEOGRAPHY_RARE_CELL + GEOGRAPHY_RARE_CELL * (0.16 + py * 0.68),
            radius,
        });
    }
    if (rareCellCache.length >= RARE_CELL_CACHE_LIMIT) rareCellCache.shift();
    rareCellCache.push({ cellX, cellY, seed, value });
    return value;
}

export function rareRegionForCell(cellX, cellY, context) {
    const seed = Number(context.seed) || 1;
    if (!Number.isSafeInteger(cellX) || !Number.isSafeInteger(cellY)) return null;
    const value = rareCellValue(cellX, cellY, seed);
    return value ? { ...value } : null;
}

function rareRegionAt(wx, wy, context) {
    const seed = Number(context.seed) || 1;
    const reach = GEOGRAPHY_RARE_MAX_RADIUS;
    const firstX = Math.floor((wx - reach) / GEOGRAPHY_RARE_CELL);
    const lastX = Math.floor((wx + reach) / GEOGRAPHY_RARE_CELL);
    const firstY = Math.floor((wy - reach) / GEOGRAPHY_RARE_CELL);
    const lastY = Math.floor((wy + reach) / GEOGRAPHY_RARE_CELL);
    let best = null;
    for (let cellY = firstY; cellY <= lastY; cellY++) {
        for (let cellX = firstX; cellX <= lastX; cellX++) {
            const region = rareCellValue(cellX, cellY, seed);
            if (!region) continue;
            const distance = Math.hypot(wx - region.x, wy - region.y);
            if (distance >= region.radius) continue;
            const strength = 1 - smoothstep(region.radius * 0.28, region.radius, distance);
            if (!best || strength > best.strength) best = { ...region, distance, strength };
        }
    }
    return best;
}

// The rare region changes the same continuous fields as the normal land. It
// never adds a separate square patch or a second noise stream.
const rareScratch = { h: 0, river: 0, rare: null };
function applyRareRegion(wx, wy, context, h, river, out = rareScratch) {
    const rare = rareRegionAt(wx, wy, context);
    if (!rare) {
        out.h = h;
        out.river = river;
        out.rare = null;
        return out;
    }
    const s = rare.strength;
    // `core` is one at the centre and reaches zero exactly at the radius. A
    // shape built from it therefore joins the ordinary field without a seam.
    const core = Math.pow(1 - Math.min(1, rare.distance / rare.radius), 1.35);
    // Global-coordinate noise breaks a rare silhouette into shoulders, gullies
    // and small vents. An angular fan would put visible spokes on every ridge.
    const rareNoise = (scale, salt) => valueNoise(
        Number(context.seed) || 1, wx * scale, wy * scale, 0x7a00 + salt) - 0.5;
    switch (rare.id) {
        case 'ancient-forest':
            h -= 0.012 * s;
            break;
        case 'fertile-valley':
            h -= 0.045 * s;
            break;
        case 'volcanic-isles':
            // A young cone, not a uniform bump: the low noise breaks the round
            // silhouette into a small cluster of vents.
            h += (0.18 + rareNoise(0.09, 1) * 0.10) * core;
            break;
        case 'great-falls':
            h -= 0.105 * core;
            river = Math.max(river, 0.84 * s);
            break;
        case 'lake-district':
            h -= 0.098 * core;
            break;
        case 'crystal-cavern':
            // Pale spar outcrops mark the limestone hollow above the cave.
            h += (0.09 + rareNoise(0.11, 3) * 0.09) * core;
            break;
        case 'badlands':
            h += (0.032 + 0.015 * Math.sin(wx * 0.19 + wy * 0.14 + rare.cellX)) * core;
            break;
        case 'sea-pillars':
            h += (0.065 + rareNoise(0.15, 5) * 0.07) * core;
            break;
        case 'great-wonder':
        default:
            // A named massif: one high, uneven summit with a lower shoulder,
            // so it reads as a landmark without looking like a regular star.
            h += (0.26 + rareNoise(0.035, 9) * 0.12
                + rareNoise(0.11, 11) * 0.05) * core;
            break;
    }
    out.h = h;
    out.river = river;
    out.rare = rare;
    return out;
}

/**
 * Pure geography at one world position.
 * @param {number} wx global tile x, fractions allowed
 * @param {number} wy global tile y, fractions allowed
 * @param {{seed:number, options:object, sea:number}} context
 */
export function sampleOpenGeography(wx, wy, context = {}) {
    const seed = Number(context.seed) || 1;
    const options = context.options?.__normalized
        ? context.options
        : normalizeWorldOptions(context.options || {});
    const sea = Number.isFinite(Number(context.sea)) ? Number(context.sea) : 0.33;
    const wind = windVector(seed);

    const warpX = (fbm(seed + 11, wx * 0.00055 + 13.7, wy * 0.00055 + 3.1, 2, 1) - 0.5) * 420;
    const warpY = (fbm(seed + 17, wx * 0.00055 - 8.3, wy * 0.00055 + 19.2, 2, 3) - 0.5) * 420;
    const continent = fbm(seed + 21, (wx + warpX) * 0.00042, (wy + warpY) * 0.00042, 3, 5);
    const shelf = fbm(seed + 23, (wx + warpX * 0.35) * 0.0011, (wy + warpY * 0.35) * 0.0011, 2, 7);
    const detail = fbm(seed + 27, wx * 0.0068, wy * 0.0068, 2, 9);
    const belt = mountainBelt(seed, wx, wy);
    const ridge = ridged(seed + 31, (wx + warpX * 0.08) * 0.0062, (wy + warpY * 0.08) * 0.0062, 3, 15);
    // Plateaus and basins are derived from the same continental field instead
    // of running two more full octave sets for every pixel.
    const plateau = smoothstep(0.58, 0.71, continent);
    const basin = smoothstep(0.55, 0.70, valueNoise(seed + 37, wx * 0.00155 - 7.1, wy * 0.00155 + 4.4, 19));

    const coastRoughness = 0.055 + (options.coastline / 100) * 0.11;
    let h = 0.335 + (continent - 0.5) * 0.56 + (shelf - 0.5) * coastRoughness + (detail - 0.5) * 0.055;
    h += plateau * 0.085 - basin * 0.052;
    // Broad foothill uplift connects the belt across many chunks; the steep
    // crest exponent raises its spine to rock and snow without turning every
    // hillside into a cliff.
    h += belt * 0.14;
    h += belt * Math.pow(ridge, 2.4) * 0.38
        * (0.55 + options.mountains / 100)
        * (0.62 + options.ruggedness / 100);
    if (belt > 0.01) {
        // A mountain province needs gullies and shoulders, not one smooth
        // uplift. This global-coordinate texture is continuous across chunks
        // and only runs where the belt exists.
        const texture = valueNoise(seed + 91, wx * 0.013, wy * 0.013, 35) - 0.5;
        const crag = valueNoise(seed + 93, wx * 0.038, wy * 0.038, 37) - 0.5;
        h += belt * (texture * 0.035 + crag * 0.035 - (1 - ridge) * 0.030);
    }
    h += (options.landmass - 50) * 0.00115 - (options.water - 50) * 0.00095;
    if (options.shape === 'archipelago') h -= 0.038;
    else if (options.shape === 'coastal') h -= 0.022;
    else if (options.shape === 'inland' || options.shape === 'valley') h += 0.030;
    if (options.climate === 'mountain') h += 0.035;
    if (options.climate === 'volcanic') h += 0.032;
    if (options.climate === 'snow') h += 0.025;

    // River courses are level sets of a warped low-frequency field. The set is
    // continuous across every chunk edge, and the second octave adds tributaries
    // without changing the major valley.
    const majorNoise = fbm(seed + 51, wx * 0.0019 + warpX * 0.0002, wy * 0.0022, 2, 21);
    const minorNoise = fbm(seed + 53, wx * 0.0071, wy * 0.0074, 1, 23);
    let river = 1 - smoothstep(0.010, 0.033, Math.abs(majorNoise - 0.5));
    river = Math.max(river, (1 - smoothstep(0.007, 0.022, Math.abs(minorNoise - 0.5))) * 0.55);
    river *= 1 - smoothstep(sea + 0.12, sea + 0.30, h);
    river *= clamp(options.rivers / 55, 0, 1.4) * (1 - basin * 0.18);
    river = clamp(river, 0, 1);

    // A lake is a low basin on land that the basin field fills above the sea
    // floor. Open ocean is never a lake: `wasLand` is sampled before the rare
    // or lake depression, so a deep sea tile cannot become an inland water
    // body. The global lake setting scales the depression and the reading.
    const wasLand = h >= sea;
    let lakeSignal = smoothstep(0.54, 0.69, fbm(seed + 61, wx * 0.0012 - 3.3, wy * 0.0014 + 6.6, 1, 25));
    lakeSignal *= 1 - smoothstep(sea + 0.10, sea + 0.20, h);
    lakeSignal *= clamp(options.lakes / 50, 0, 1.5);

    const rareApplied = applyRareRegion(wx, wy, context, h, river);
    h = rareApplied.h;
    river = rareApplied.river;
    h -= lakeSignal * 0.075;
    h = clamp(h, 0, 1);

    const lake = wasLand && h < sea
        ? clamp(Math.max(lakeSignal, rareApplied.rare?.id === 'lake-district' ? rareApplied.rare.strength * 0.55 : 0), 0, 1)
        : 0;
    if (river > 0.12) h -= river * (0.036 + river * 0.028);
    // A soft ceiling keeps the highest massifs from becoming one flat white
    // plateau at the numeric clamp. The crest still reaches snow, but the
    // shoulders stay rock and retain their relief.
    // A smooth ceiling, not a linear squash: tanh keeps the last few metres
    // of a peak distinct instead of turning every high sample into one flat
    // plateau at the clamp.
    if (h > 0.86) h = 0.86 + 0.14 * Math.tanh((h - 0.86) / 0.14);
    h = clamp(h, 0, 1);

    const latitude = fbm(seed + 71, wx * 0.00050 + 9.1, wy * 0.00055 - 4.2, 1, 27);
    const climateBase = {
        temperate: 0.58, northern: 0.33, taiga: 0.27, tundra: 0.20, snow: 0.12,
        mountain: 0.34, volcanic: 0.72, coastal: 0.59, savanna: 0.76, swamp: 0.55,
        mediterranean: 0.69, arid: 0.79, enchanted: 0.52, tropical: 0.84,
    }[options.climate] ?? 0.58;
    let temperature = climateBase
        + (latitude - 0.5) * 0.32
        - Math.max(0, h - sea) * 0.38;
    temperature += (options.aridity - 50) * 0.0007 - (options.snow - 50) * 0.0012;

    const upwindBelt = mountainBeltFast(seed, wx - wind.x * 55, wy - wind.y * 55);
    const rainShadow = Math.max(0, upwindBelt - belt) * 0.26;
    let moisture = 0.45
        + (fbm(seed + 81, wx * 0.00125 + 6.2, wy * 0.00110 - 2.4, 2, 31) - 0.5) * 0.50
        + (shelf - 0.5) * 0.18
        + (options.forests - 50) * 0.0024
        + (options.fertility - 50) * 0.0010
        + (options.wetlands - 50) * 0.0016
        - (options.aridity - 50) * 0.0017
        + river * 0.22
        + lake * 0.12
        - rainShadow;
    if (options.climate === 'tropical') moisture += 0.16;
    else if (options.climate === 'swamp') moisture += 0.10;
    else if (options.climate === 'savanna' || options.climate === 'arid') moisture -= 0.08;
    else if (options.climate === 'snow' || options.climate === 'tundra') moisture += 0.015;

    const rare = rareApplied.rare;
    if (rare) {
        if (rare.id === 'ancient-forest') moisture += 0.17 * rare.strength;
        else if (rare.id === 'fertile-valley') moisture += 0.12 * rare.strength;
        else if (rare.id === 'badlands') moisture -= 0.17 * rare.strength;
        else if (rare.id === 'volcanic-isles') temperature += 0.045 * rare.strength;
        else if (rare.id === 'lake-district') moisture += 0.06 * rare.strength;
    }

    const height = clamp(h, 0, 1);
    const wetness = clamp(moisture, 0, 1);
    const warmth = clamp(temperature, 0, 1);
    const relief = clamp(belt * ridge, 0, 1);
    // Rendering needs only h/m/t/river. Chunk generation asks for the ground
    // description; this option keeps the per-pixel bake free of Set and string
    // allocations while the chunk record still gets full geology.
    const ground = context.withGround === false ? null : describeGround({
        height, moisture: wetness, temperature: warmth, sea, river, lake, relief, rare,
    });
    if (context.out) {
        const out = context.out;
        out.h = height;
        out.m = wetness;
        out.t = warmth;
        out.biome = classifyTerrain(height, wetness, warmth, sea);
        out.sea = sea;
        out.river = river;
        out.lake = lake;
        out.relief = relief;
        out.belt = belt;
        out.rare = rare;
        if (ground) Object.assign(out, ground);
        return out;
    }
    return {
        h: height,
        m: wetness,
        t: warmth,
        biome: classifyTerrain(height, wetness, warmth, sea),
        sea,
        river,
        lake,
        relief,
        belt,
        rare,
        ...(ground || {}),
    };
}

/**
 * Soil, rock, erosion and sediment for one surface reading. It reads the same
 * height, water and rare-region data the renderer uses, so a resource cannot
 * appear on a surface its own ground rules forbid.
 */
export function describeGround({ height, moisture, temperature, sea, river = 0, lake = 0, relief = 0, rare = null }) {
    const h = clamp(Number(height) || 0, 0, 1);
    const m = clamp(Number(moisture) || 0, 0, 1);
    const t = clamp(Number(temperature) || 0, 0, 1);
    const coast = 1 - smoothstep(0, 0.028, Math.abs(h - sea));
    const volcanic = rare?.id === 'volcanic-isles';
    const cavern = rare?.id === 'crystal-cavern';

    let rock;
    if (h < sea) rock = 'marine-sandstone';
    else if (volcanic) rock = 'basalt';
    else if (cavern) rock = 'limestone';
    else if (relief > 0.62 && h > 0.58) rock = 'granite';
    else if (h > 0.78) rock = 'gneiss';
    else if (river > 0.42 || lake > 0.45 || coast > 0.55) rock = 'alluvium';
    else if (m < 0.32) rock = 'sandstone';
    else if (h > 0.62) rock = 'limestone';
    else if (t < 0.3) rock = 'shale';
    else rock = 'shale';

    let soil;
    if (h < sea) soil = 'silt';
    else if (coast > 0.65) soil = 'sand';
    else if (river > 0.26 || lake > 0.30) soil = 'alluvium';
    else if (m > 0.76 && h < sea + 0.08) soil = 'peat';
    else if (t < 0.25) soil = 'podzol';
    else if (h > 0.72) soil = 'rock';
    else if (relief > 0.58) soil = 'rendzina';
    else if (m < 0.30) soil = 'sand';
    else if (m > 0.66) soil = 'silty-clay';
    else if (m > 0.48) soil = 'loam';
    else soil = 'sandy-loam';

    const sediment = clamp(river * 0.70 + lake * 0.45 + coast * 0.40
        + (h < sea ? 0.70 : 0.10) + (1 - h) * 0.15, 0, 1);
    const erosion = clamp(0.14 + relief * 0.46 + river * 0.24
        + (1 - m) * 0.15 - (h < sea ? 0.10 : 0), 0, 1);
    const fertility = clamp(0.28 + m * 0.42 + sediment * 0.18
        - Math.max(0, h - sea) * 0.30
        + (rare?.id === 'fertile-valley' ? 0.15 * rare.strength : 0)
        - (rare?.id === 'badlands' ? 0.18 * rare.strength : 0), 0, 1);

    const minerals = new Set();
    const add = (...ids) => ids.forEach(id => minerals.add(id));
    if (rock === 'granite') add('granite', 'quartz', 'tin', 'copper');
    else if (rock === 'gneiss') add('gneiss', 'iron', 'slate');
    else if (rock === 'basalt') add('basalt', 'sulfur', 'obsidian');
    else if (rock === 'limestone') add('limestone', 'marble', 'flint');
    else if (rock === 'sandstone') add('sandstone', 'glass-sand');
    else if (rock === 'shale') add('shale', 'coal', 'clay');
    else if (rock === 'marine-sandstone') add('sand', 'salt', 'gravel');
    else if (rock === 'alluvium') add('sand', 'gravel', 'clay');
    if (river > 0.3) add('freshwater');
    if (cavern) add('crystals', 'gems', 'quartz');
    if (rare?.id === 'great-falls') add('freshwater');

    return {
        rock,
        soil,
        coast,
        fertility,
        erosion,
        sediment,
        minerals: [...minerals].sort(),
    };
}
