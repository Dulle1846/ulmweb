// Seasonal terrain colours shared by the WebGL surface and the 2D fallback.
// The climate palettes stay authoritative; seasons only shift their mood.

import { TERRAIN_PALETTES } from '../../world/terrain-model.js';
import { seasonalState } from '../../world/season.js';

const clamp = (value, min, max) => Math.max(min, Math.min(max, value));

function mix(a, b, amount) {
    const t = clamp(amount, 0, 1);
    return [
        a[0] + (b[0] - a[0]) * t,
        a[1] + (b[1] - a[1]) * t,
        a[2] + (b[2] - a[2]) * t,
    ];
}

function toward(color, target, amount) {
    return mix(color, target, amount);
}

function clonePalette(palette) {
    const result = {};
    for (const [key, value] of Object.entries(palette)) {
        result[key] = Array.isArray(value) ? [...value] : value;
    }
    return result;
}

function seasonalPalette(base, season) {
    const p = clonePalette(base);

    if (season === 0) {
        // Spring: fresh young growth, cool green and a light blossom cast.
        p.meadow = toward(p.meadow, [124, 172, 94], 0.24);
        p.lush = toward(p.lush, [66, 128, 60], 0.18);
        p.forest = toward(p.forest, [42, 94, 50], 0.16);
        p.dry = toward(p.dry, [156, 156, 88], 0.06);
        p.sand = toward(p.sand, [206, 194, 148], 0.10);
    } else if (season === 1) {
        // Summer: warm golden grass, deep canopy, parched edges.
        p.meadow = toward(p.meadow, [152, 148, 64], 0.32);
        p.lush = toward(p.lush, [76, 108, 50], 0.20);
        p.forest = toward(p.forest, [32, 70, 34], 0.20);
        p.dry = toward(p.dry, [184, 158, 86], 0.24);
        p.sand = toward(p.sand, [216, 198, 146], 0.14);
        p.waterShallow = toward(p.waterShallow, [62, 126, 122], 0.14);
    } else if (season === 2) {
        // Autumn: ochre grass, copper canopy, muted wetland.
        p.meadow = toward(p.meadow, [172, 132, 60], 0.50);
        p.lush = toward(p.lush, [132, 110, 54], 0.38);
        p.forest = toward(p.forest, [138, 76, 34], 0.58);
        p.dry = toward(p.dry, [190, 146, 70], 0.34);
        p.swamp = toward(p.swamp, [108, 82, 44], 0.40);
        p.rock = toward(p.rock, [132, 116, 94], 0.12);
        p.waterDeep = toward(p.waterDeep, [30, 46, 50], 0.14);
    } else {
        // Winter: bleached grass, bare canopy, pale snow.
        p.meadow = toward(p.meadow, [190, 198, 188], 0.64);
        p.lush = toward(p.lush, [156, 170, 160], 0.58);
        p.forest = toward(p.forest, [96, 112, 102], 0.54);
        p.dry = toward(p.dry, [168, 166, 150], 0.50);
        p.sand = toward(p.sand, [208, 204, 192], 0.32);
        p.snow = toward(p.snow, [242, 248, 252], 0.46);
        p.rock = toward(p.rock, [148, 154, 158], 0.18);
        p.swamp = toward(p.swamp, [108, 122, 116], 0.46);
        p.waterDeep = toward(p.waterDeep, [18, 42, 60], 0.24);
        p.waterShallow = toward(p.waterShallow, [56, 112, 126], 0.24);
    }

    p.earth = mix(p.dry, p.rock, 0.52);
    return p;
}


function savannaPalette(base, season) {
    const p = clonePalette(base);
    // Savanna seasons are a wet/dry pulse, not the temperate snow cycle. The
    // wet months flush green, the dry months pull the grass to gold and the
    // late-year pan is pale straw rather than snow-grey.
    if (season === 0) {
        p.meadow = toward(p.meadow, [120, 142, 66], 0.44);
        p.lush = toward(p.lush, [88, 122, 56], 0.30);
        p.forest = toward(p.forest, [66, 96, 48], 0.20);
        p.dry = toward(p.dry, [172, 142, 84], 0.16);
    } else if (season === 1) {
        p.meadow = toward(p.meadow, [150, 146, 70], 0.36);
        p.lush = toward(p.lush, [104, 128, 58], 0.18);
        p.dry = toward(p.dry, [190, 150, 82], 0.30);
        p.sand = toward(p.sand, [216, 184, 132], 0.18);
    } else if (season === 2) {
        p.meadow = toward(p.meadow, [176, 138, 64], 0.62);
        p.lush = toward(p.lush, [136, 112, 54], 0.52);
        p.forest = toward(p.forest, [120, 92, 46], 0.40);
        p.dry = toward(p.dry, [198, 158, 82], 0.46);
        p.swamp = toward(p.swamp, [112, 100, 58], 0.34);
        p.waterDeep = toward(p.waterDeep, [24, 54, 58], 0.16);
    } else {
        p.meadow = toward(p.meadow, [168, 144, 86], 0.56);
        p.lush = toward(p.lush, [132, 122, 70], 0.48);
        p.forest = toward(p.forest, [106, 94, 56], 0.42);
        p.dry = toward(p.dry, [190, 158, 94], 0.52);
        p.sand = toward(p.sand, [214, 188, 142], 0.26);
        p.swamp = toward(p.swamp, [108, 102, 64], 0.42);
        p.rock = toward(p.rock, [148, 122, 96], 0.16);
        p.waterDeep = toward(p.waterDeep, [24, 58, 64], 0.18);
        p.waterShallow = toward(p.waterShallow, [66, 122, 116], 0.18);
    }
    p.earth = mix(p.dry, p.rock, 0.52);
    return p;
}

function volcanicPalette(base, season, phase = season) {
    const seasonal = seasonalState(phase * 100, 'volcanic');
    // Ash and basalt should not green up like a meadow. The seasonal cycle is
    // carried by pioneer growth, steam and light; the ground stays dark and
    // warm-coloured all year.
    return {
        ...base,
        earth: mix(base.dry, base.rock, 0.58),
        season,
        seasonPhase: phase,
        snowBias: 0,
        spring: seasonal.greenUp * 0.35,
        summer: seasonal.warmth * 0.82,
        autumn: seasonal.foliageTurn * 0.46,
        winter: 0.08,
    };
}

function snowPalette(base, season, phase = season) {
    const seasonal = seasonalState(phase * 100, 'snow');
    // Snowlands stay pale all year. The seasonal signal is the changing blue
    // of meltwater, exposed ground and the weak spring light, not a green
    // summer meadow. The shader receives a high snow bias from day one.
    return {
        ...base,
        earth: mix(base.dry, base.rock, 0.48),
        season,
        seasonPhase: phase,
        snowBias: 0.72 + seasonal.snowCover * 0.2,
        spring: seasonal.greenUp * 0.22,
        summer: seasonal.warmth * 0.12,
        autumn: seasonal.foliageTurn * 0.08,
        winter: 0.82 + seasonal.snowCover * 0.16,
    };
}

function tropicalPalette(base, season, phase = season) {
    const seasonal = seasonalState(phase * 100, 'tropical');
    // The rainforest has a wet/dry rhythm, not a temperate autumn/winter
    // ground palette. Keep the tropical base green through all four calendar
    // seasons and leave the seasonal signal to rain, mist and light. `earth`
    // and the four effect scalars are part of the shader contract; omitting
    // them made the WebGL palette path throw before decorations could rebuild.
    return {
        ...base,
        earth: mix(base.dry, base.rock, 0.52),
        season,
        seasonPhase: phase,
        snowBias: 0,
        spring: seasonal.greenUp,
        summer: seasonal.warmth,
        autumn: 0,
        winter: 0,
    };
}

export function terrainPaletteFor(climate, seasonIndex = 0) {
    const season = ((Math.trunc(Number(seasonIndex) || 0) % 4) + 4) % 4;
    const base = TERRAIN_PALETTES[climate] || TERRAIN_PALETTES.temperate;
    if (climate === 'tropical') return tropicalPalette(base, season);
    if (climate === 'volcanic') return volcanicPalette(base, season);
    if (climate === 'snow') return snowPalette(base, season);
    if (climate === 'savanna') {
        return {
            ...savannaPalette(base, season),
            season,
            snowBias: 0,
            autumn: season === 2 ? 1 : 0,
            winter: 0,
        };
    }
    const palette = seasonalPalette(base, season);
    return {
        ...palette,
        season,
        snowBias: 0.28 * seasonalState(season * 100 + 50, climate).snowCover,
        autumn: season === 2 ? 1 : 0,
        winter: season === 3 ? 1 : 0,
    };
}

function unitColor(color) {
    return [color[0] / 255, color[1] / 255, color[2] / 255];
}

// The optional WebGL floor omits the baked Canvas ground's seasonal tint wash
// and painted grass, so its material stack reads darker in summer. One smooth
// exposure, owned with the seasonal palette, holds its mean at the baked floor:
// +28% at midsummer, +12% at the spring/autumn shoulders, -4% at midwinter.
// It scales the final colour only; sun direction, shadow and horizon are
// untouched. Continuous at the 4 -> 0 calendar wrap.
export function groundExposureForPhase(phase) {
    const value = Number(phase);
    // A missing phase must never reach the shader as NaN; the shoulder value
    // is the neutral fallback, while every real caller passes a finite phase.
    const wrapped = Number.isFinite(value) ? ((value % 4) + 4) % 4 : 0;
    return 0.96 + 0.16 * (1 + Math.cos((wrapped - 1) * Math.PI / 2));
}

// Triangular basis over the four seasons. At a season boundary the two
// neighbours share the weight; mid-season one weight is exactly one.
export function seasonWeights(phase) {
    const wrapped = ((Number(phase) % 4) + 4) % 4;
    const weights = [0, 0, 0, 0];
    for (let index = 0; index < 4; index++) {
        let distance = Math.abs(wrapped - index);
        distance = Math.min(distance, 4 - distance);
        weights[index] = Math.max(0, 1 - distance);
    }
    const total = weights.reduce((sum, value) => sum + value, 0) || 1;
    return weights.map(value => value / total);
}

function mixPalette(from, to, amount) {
    const result = {};
    for (const key of Object.keys(from)) {
        if (Array.isArray(from[key]) && Array.isArray(to[key]) && from[key].length === to[key].length) {
            result[key] = mix(from[key], to[key], amount);
        } else if (typeof from[key] === "number" && typeof to[key] === "number") {
            result[key] = from[key] + (to[key] - from[key]) * amount;
        } else {
            result[key] = from[key];
        }
    }
    return result;
}

// Palette for a fractional season phase. Season colours are anchored at the
// middle of their season, not at its first day, and the blend eases in and out.
// Day 0 is therefore half winter and half spring, day 50 is full spring and day
// 100 is half spring and half summer: the ground green up through spring and
// brown off through autumn instead of changing its mood on one morning.
export function terrainPaletteForPhase(climate, phase) {
    const wrapped = ((Number(phase) % 4) + 4) % 4;
    const anchored = ((wrapped - 0.5) % 4 + 4) % 4;
    const lower = Math.floor(anchored) % 4;
    const raw = anchored - Math.floor(anchored);
    const fraction = raw * raw * (3 - 2 * raw);
    const base = TERRAIN_PALETTES[climate] || TERRAIN_PALETTES.temperate;
    if (climate === 'tropical') return tropicalPalette(base, lower, wrapped);
    if (climate === 'volcanic') return volcanicPalette(base, lower, wrapped);
    if (climate === 'snow') return snowPalette(base, lower, wrapped);
    const seasonalFrom = climate === 'savanna' ? savannaPalette : seasonalPalette;
    const from = seasonalFrom(base, lower);
    const to = seasonalFrom(base, (lower + 1) % 4);
    const palette = fraction < 1e-4 ? from : mixPalette(from, to, fraction);
    // Effects follow their own asymmetric curves: snow starts in late autumn and
    // melts in early spring, leaves turn before the first frost and are gone by
    // midwinter. They are not tied to the palette anchors.
    const seasonal = seasonalState(wrapped * 100, climate);
    return {
        ...palette,
        season: lower,
        seasonPhase: wrapped,
        snowBias: climate === 'savanna' ? 0 : 0.28 * seasonal.snowCover,
        spring: seasonal.greenUp,
        summer: seasonal.warmth,
        autumn: seasonal.foliageTurn,
        winter: climate === 'savanna' ? 0 : seasonal.snowCover,
    };
}

const SHADER_COLOR_KEYS = Object.freeze({
    grass: "meadow", lush: "lush", dry: "dry", earth: "earth", forest: "forest",
    rock: "rock", sand: "sand", snow: "snow", swamp: "swamp",
    waterDeep: "waterDeep", waterShallow: "waterShallow", foam: "foam",
});

export function terrainShaderPaletteForPhase(climate, phase) {
    const p = terrainPaletteForPhase(climate, phase);
    const result = {};
    for (const [uniform, key] of Object.entries(SHADER_COLOR_KEYS)) {
        result[uniform] = unitColor(p[key]);
    }
    result.snowBias = p.snowBias;
    result.spring = p.spring;
    result.summer = p.summer;
    result.autumn = p.autumn;
    result.winter = p.winter;
    return result;
}

export function terrainShaderPalette(climate, seasonIndex = 0) {
    const p = terrainPaletteFor(climate, seasonIndex);
    return {
        grass: unitColor(p.meadow),
        lush: unitColor(p.lush),
        dry: unitColor(p.dry),
        earth: unitColor(p.earth),
        forest: unitColor(p.forest),
        rock: unitColor(p.rock),
        sand: unitColor(p.sand),
        snow: unitColor(p.snow),
        swamp: unitColor(p.swamp),
        waterDeep: unitColor(p.waterDeep),
        waterShallow: unitColor(p.waterShallow),
        foam: unitColor(p.foam),
        snowBias: p.snowBias,
        autumn: p.autumn,
        winter: p.winter,
    };
}
