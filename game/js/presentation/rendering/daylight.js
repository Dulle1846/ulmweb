import { isLowEndRenderProfile } from '../weak-pan.js';

// Screen-space time-of-day light for the map.
//
// The realm already has a seasonal sun in the WebGL ground shader. This module
// adds the missing daily phase: dawn warmth, neutral noon, dusk warmth and a
// cool night veil. It is presentation-only and deliberately does not rebuild
// the terrain cache when the clock moves.

const HOURS_PER_DAY = 24;
const TWO_PI = Math.PI * 2;

const clamp01 = value => Math.max(0, Math.min(1, value));

export function normalizeTimeOfDay(value) {
    const number = Number(value);
    if (!Number.isFinite(number)) return 12;
    return ((number % HOURS_PER_DAY) + HOURS_PER_DAY) % HOURS_PER_DAY;
}

export function formatTimeOfDay(value) {
    const hour = normalizeTimeOfDay(value);
    const whole = Math.floor(hour);
    const minutes = Math.floor((hour - whole) * 60);
    return String(whole).padStart(2, "0") + ":" + String(minutes).padStart(2, "0");
}

// A smooth solar altitude: 0 at 06:00/18:00, +1 at noon, -1 at midnight.
export function daylightState(value, season = "summer", seasonPhase = null) {
    const hour = normalizeTimeOfDay(value);
    const altitude = Math.sin(((hour - 6) / HOURS_PER_DAY) * TWO_PI);
    const daylight = clamp01(altitude * 1.25);
    const night = clamp01((-altitude - 0.08) / 0.72);
    const seasonFactor = seasonalNightFactor(seasonPhase, season);
    // Keep the warm window open through the whole twilight blend. Starting
    // dawn at exactly 04:00 or ending dusk at 21:00 would make the blend
    // parameter jump while the solar altitude is still below the horizon.
    const dawn = hour >= 3.5 && hour < 12;
    const dusk = hour >= 12 && hour < 22;
    const warmColor = dawn ? "#c77b42" : "#b75f35";
    const warmAtHorizon = dawn ? 0.23 : 0.25;
    let phase = "day";
    let color = "#13233d";
    let alpha = 0;
    // 1 is the directional dawn/dusk gradient, 0 is a flat veil. Consumers
    // read this continuous value so the phase label never switches the shape.
    let gradientStrength = 0;

    if (altitude < -0.15) {
        phase = "night";
        // The phase label can switch at -0.15, but the veil must not. Blend
        // from the warm horizon colour into the night veil between solar
        // altitude -0.15 (the phase boundary) and -0.65. A direct branch
        // switch here dropped alpha from 0.25 to 0.03 in one time step and
        // read as a lamp being extinguished at dusk.
        const blend = dawn || dusk ? clamp01((-altitude - 0.15) / 0.5) : 1;
        const smooth = blend * blend * (3 - 2 * blend);
        // A summer noon map is deliberately bright. The old 0.34 veil left
        // the player's founded realm reading as late dusk at 23:00, so the
        // night now cools to a clearly moonlit blue while the warm windows
        // carry the readable detail. The night factor still ramps smoothly
        // from the -0.15 phase boundary, so there is no lamp-switch step.
        const nightAlpha = night * 0.44 * seasonFactor;
        alpha = warmAtHorizon * (1 - smooth) + nightAlpha * smooth;
        color = mixColor(warmColor, "#0f1d30", smooth);
        gradientStrength = (dawn || dusk) ? 1 - smooth : 0;
    } else if (dawn && altitude < 0.5) {
        // Fade the warm veil to exactly zero at the shoulder. A hard switch
        // at altitude 0.35 made the dawn wash drop from 0.10 to 0 in one
        // minute, which read as a lamp being switched off.
        phase = "dawn";
        color = "#c77b42";
        const warm = clamp01(1 - altitude / 0.5);
        alpha = (0.10 + 0.13 * warm) * warm;
        gradientStrength = warm;
    } else if (dusk && altitude < 0.5) {
        phase = "dusk";
        color = "#b75f35";
        const warm = clamp01(1 - altitude / 0.5);
        alpha = (0.10 + 0.15 * warm) * warm;
        gradientStrength = warm;
    }

    return {
        hour,
        phase,
        altitude,
        daylight,
        night,
        alpha: clamp01(alpha),
        gradientStrength: clamp01(gradientStrength),
        color,
        season,
    };
}

function mixColor(from, to, amount) {
    const parse = hex => {
        const raw = String(hex).replace("#", "");
        return [
            parseInt(raw.slice(0, 2), 16) || 0,
            parseInt(raw.slice(2, 4), 16) || 0,
            parseInt(raw.slice(4, 6), 16) || 0,
        ];
    };
    const a = parse(from);
    const b = parse(to);
    const t = clamp01(Number(amount) || 0);
    return "#" + a.map((value, index) => Math.round(value + (b[index] - value) * t)
        .toString(16).padStart(2, "0")).join("");
}

function rgba(hex, alpha) {
    const raw = String(hex).replace("#", "");
    const r = parseInt(raw.slice(0, 2), 16) || 0;
    const g = parseInt(raw.slice(2, 4), 16) || 0;
    const b = parseInt(raw.slice(4, 6), 16) || 0;
    return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

// Noon height of the daily solar arc, in radians, anchored at mid-season like
// the terrain palette: spring 0.78 (45°), summer 1.02 (58°), autumn 0.72
// (41°), winter 0.5 (29°). The whole daily arc scales with this height. The
// previous model kept a seasonal base and added a small daily term, so sunrise
// was already 25-49 degrees above the horizon and a golden-hour roof shadow
// looked almost identical to its noon shadow. The daily arc now reaches the
// horizon at 06:00 and 18:00 in every season.
const SEASONAL_SUN_HEIGHT = Object.freeze([0.78, 1.02, 0.72, 0.5]);
const SEASONAL_SUN_STRENGTH = Object.freeze([0.62, 0.80, 0.60, 0.55]);

function seasonalBlend(phase, values) {
    const raw = Number(phase);
    if (!Number.isFinite(raw)) return null;
    const wrapped = ((raw % 4) + 4) % 4;
    // Anchor the authored value at mid-season, matching the terrain palette:
    // midsummer is the highest sun, not the first day of summer. Smoothstep
    // leaves both sides of every boundary with zero slope, so a season change
    // moves the shadows over days instead of snapping them in one frame.
    const anchored = ((wrapped - 0.5) % 4 + 4) % 4;
    const lower = Math.floor(anchored) % 4;
    const t = anchored - Math.floor(anchored);
    const smooth = t * t * (3 - 2 * t);
    return values[lower] + (values[(lower + 1) % 4] - values[lower]) * smooth;
}

// Continuous seasonal curves shared by the authored shadows and the ground
// shader. A caller with only a season name keeps the old mid-season table.
export function seasonalSunHeight(phase) {
    return seasonalBlend(phase, SEASONAL_SUN_HEIGHT) ?? SEASONAL_SUN_HEIGHT[1];
}

export function seasonalSunStrength(phase) {
    return seasonalBlend(phase, SEASONAL_SUN_STRENGTH) ?? SEASONAL_SUN_STRENGTH[1];
}

const SEASON_NAMES = Object.freeze(["spring", "summer", "autumn", "winter"]);

export function sunHeightForSeason(season) {
    const index = SEASON_NAMES.indexOf(season);
    return SEASONAL_SUN_HEIGHT[index >= 0 ? index : 1];
}

// Triangular weight for one season, anchored mid-season like the palette: at
// midsummer (phase 1.5) summer is pure, and a calendar boundary is a 50/50
// blend of the two neighbours. The non-geometric seasonal factors use this so
// they cannot snap while the palette and the sun are already blending.
function seasonalWeight(phase, index) {
    const raw = Number(phase);
    if (!Number.isFinite(raw)) return 0;
    const wrapped = ((raw % 4) + 4) % 4;
    const anchored = ((wrapped - 0.5) % 4 + 4) % 4;
    let distance = Math.abs(anchored - index);
    distance = Math.min(distance, 4 - distance);
    return Math.max(0, 1 - distance);
}

function seasonalNightFactor(phase, season) {
    // Number(null) is 0, so an absent phase must be rejected before coercion.
    if (phase === null || phase === undefined || !Number.isFinite(Number(phase))) {
        return season === "winter" ? 1.18 : season === "summer" ? 0.9 : 1;
    }
    return 1 - 0.10 * seasonalWeight(phase, 1) + 0.18 * seasonalWeight(phase, 3);
}

// One horizon owner for the cast-shadow fade. The value is continuous from
// below the horizon to the first ten minutes of daylight, so a sunrise shadow
// grows in instead of popping on at 06:00; by 06:15 it is already at 47–85%
// depending on the season and reaches full strength a few minutes later, and a
// sunset shadow is gone before 18:10. The signed solar altitude comes from
// daylightState(), so every caster and the ground shader agree.
export function solarHorizonFactor(altitude) {
    const value = Number(altitude);
    if (!Number.isFinite(value)) return 1;
    return clamp01((value + 0.01) / 0.09);
}

// A single solar vector drives the canopy shafts, tree shadows, the authored
// roofs and the WebGL shadow march. The sun rises in the east at 06:00, crosses
// south at noon and sets west at 18:00. Its elevation follows the same daily
// sine as daylightState(), scaled by the season's noon height, so a low sun
// really is low: a midsummer dusk reach is more than double the noon reach, and
// the ground shader fades its cast shadows out at the same instant the roofs do.
// The same solar reading is requested by the shader, the roofs and every
// entity in one frame. Reuse the last result while the three inputs stay the
// same; a different reading still gets a separate object for its caller.
const solarCache = { hour: NaN, season: '', seasonPhase: NaN, value: null };
export function solarVector(value, season = "summer", seasonPhase = null) {
    const hour = normalizeTimeOfDay(value);
    const altitude = Math.sin(((hour - 6) / HOURS_PER_DAY) * TWO_PI);
    const continuous = Number(seasonPhase);
    const seasonal = seasonPhase !== null && seasonPhase !== undefined
        && Number.isFinite(continuous)
        ? seasonalSunHeight(continuous)
        : sunHeightForSeason(season);
    // Geometry needs a sun above the ground: at the horizon the shadow is
    // faded out by solarHorizonFactor() anyway, and a zero tangent would turn
    // the shader march into a divide by zero.
    const elevation = Math.max(0.02, seasonal * altitude);
    const azimuth = ((hour - 6) / 12) * Math.PI;
    const x = Math.cos(azimuth) * Math.cos(elevation);
    const y = Math.sin(azimuth) * Math.cos(elevation);
    const z = Math.sin(elevation);
    const length = Math.hypot(x, y) || 1;
    const tan = Math.tan(elevation);
    if (solarCache.value && solarCache.hour === hour && solarCache.season === season
        && solarCache.seasonPhase === seasonPhase) return solarCache.value;
    solarCache.hour = hour;
    solarCache.season = season;
    solarCache.seasonPhase = seasonPhase;
    solarCache.value = {
        hour, elevation, altitude, azimuth,
        direction: [x, y, z],
        shadowX: -x / length,
        shadowY: -y / length,
        // A low sun needs a longer ground march. The shader still walks three
        // fixed samples, so the step grows instead of the sample count.
        step: Math.max(0.55, Math.min(3, 1.05 / Math.max(0.25, tan))),
        horizon: solarHorizonFactor(altitude),
    };
    return solarCache.value;
}

// Weather diffuses the sun, so a cast shadow loses contrast without vanishing.
// Clear is the authored baseline; fog is the strongest diffuser and still keeps
// a faint ground contact instead of switching shadows off with the weather.
// Unknown or legacy weather strings fall back to a mild dim so a saved game
// never loses its grounding when a new weather name reaches the renderer.
const SHADOW_WEATHER_GAIN = Object.freeze({
    clear: 1,
    overcast: 0.52,
    rain: 0.42,
    storm: 0.30,
    fog: 0.24,
    snow: 0.58,
});

export function shadowWeatherGain(weather = "clear") {
    const name = String(weather || "clear").toLowerCase();
    return SHADOW_WEATHER_GAIN[name] ?? 0.85;
}

// A cast shadow is lit by the sky, not painted with soot. The tint follows the
// sun's height: a high sun leaves a neutral cool shadow, a low golden-hour sun
// a deeper blue one. The footprint stays in the same dark register on grass,
// snow and stone, but the hue keeps dusk shadows from reading as black paint.
// Packed RGB keeps the hot style-cache key free of the temporary array that
// shadowTintFor() must return for its callers. The three channels are rounded
// exactly as before, so both paths agree byte for byte.
function shadowTintPacked(altitude) {
    const value = Number(altitude);
    // 0 at a high sun, 1 at the horizon. A missing reading keeps the neutral
    // noon tint instead of jumping to the blue end on a saved frame.
    const low = Number.isFinite(value) ? clamp01((0.7 - value) / 0.7) : 0;
    const red = Math.round(7 + low * 3);
    const green = Math.round(14 - low * 2);
    const blue = Math.round(19 + low * 12);
    return (red << 16) | (green << 8) | blue;
}

export function shadowTintFor(altitude) {
    const packed = shadowTintPacked(altitude);
    return [(packed >> 16) & 255, (packed >> 8) & 255, packed & 255];
}

// A dense district asks for the same handful of shadow styles every frame:
// the altitude moves slowly and the alpha comes from one of a few tiers. The
// old function built a tint array and a fresh rgba string for every roof and
// every district bar, which showed up as steady-state string churn on a
// throttled CPU. Cache on the packed tint plus the quantized alpha, exactly the
// precision the fill string keeps, and clear once when the bounded cache is
// full. Steady state is a Map lookup and a string reference, not an allocation.
const SHADOW_STYLE_CACHE_LIMIT = 512;
const shadowStyleCache = new Map();

export function shadowFillStyle(altitude, alpha) {
    // Quantize to the same 0.001 precision as toFixed(3), so two calls that
    // would have produced the same string share one entry.
    const value = Math.max(0, Math.min(1, Number(alpha) || 0));
    const alphaKey = Math.round(value * 1000);
    const packed = shadowTintPacked(altitude);
    const key = packed * 1001 + alphaKey;
    const cached = shadowStyleCache.get(key);
    if (cached !== undefined) return cached;
    const red = (packed >> 16) & 255;
    const green = (packed >> 8) & 255;
    const blue = packed & 255;
    const style = `rgba(${red},${green},${blue},${value.toFixed(3)})`;
    if (shadowStyleCache.size >= SHADOW_STYLE_CACHE_LIMIT) shadowStyleCache.clear();
    shadowStyleCache.set(key, style);
    return style;
}

// Read-only diagnostics for the bounded-cache test and the browser proof.
export function shadowStyleCacheSizeForTest() {
    return shadowStyleCache.size;
}

export function resetShadowStyleCacheForTest() {
    shadowStyleCache.clear();
}

// A low sun is not only longer, it is softer: the light travels through more
// atmosphere and the solar disc reads wider against the ground. This adds a
// continuous solar penumbra to the authored weather diffusion, so a clear
// golden-hour roof keeps an edge without looking like a noon stencil.
export function solarShadowSoftness(elevation) {
    const value = Number(elevation);
    if (!Number.isFinite(value)) return 0;
    return clamp01((0.55 - value) / 0.55) * 0.42;
}

// ── Projected building footprint ───────────────────────────────────
// A cast shadow is the convex hull of the footprint and the same footprint
// swept along the solar vector. The old painter translated an identical
// rectangle, which read as a second roof at golden hour; the hull instead
// keeps the near edge attached and tapers the silhouette with the light. The
// function writes [x0,y0,x1,y1,…] into a caller-owned Float64Array and returns
// the vertex count, so the per-frame painter allocates nothing.
const HULL_POINTS = new Float64Array(16);
const HULL_SORT = new Uint8Array(8);
const HULL_LOWER = new Uint8Array(9);
const HULL_UPPER = new Uint8Array(9);

function hullCross(a, b, c) {
    return (HULL_POINTS[b * 2] - HULL_POINTS[a * 2]) * (HULL_POINTS[c * 2 + 1] - HULL_POINTS[a * 2 + 1])
        - (HULL_POINTS[b * 2 + 1] - HULL_POINTS[a * 2 + 1]) * (HULL_POINTS[c * 2] - HULL_POINTS[a * 2]);
}

export function shadowHullInto(out, width, height, offsetX, offsetY) {
    if (!out || out.length < 16) return 0;
    const w = Math.max(0, Number(width) || 0);
    const h = Math.max(0, Number(height) || 0);
    const dx = Number(offsetX) || 0;
    const dy = Number(offsetY) || 0;
    if (w <= 0 || h <= 0) return 0;
    // An axis-aligned offset is the common case at noon and at the exact
    // golden-hour azimuth; the footprint alone is already the hull.
    if (Math.abs(dx) < 1e-6 && Math.abs(dy) < 1e-6) {
        out[0] = 0; out[1] = 0;
        out[2] = w; out[3] = 0;
        out[4] = w; out[5] = h;
        out[6] = 0; out[7] = h;
        return 4;
    }
    // Four footprint corners, then the same four corners swept by the light.
    // Written straight into the module scratch: a visible street rebuilds this
    // hull every frame, so even an eight-number literal would be garbage.
    HULL_POINTS[0] = 0; HULL_POINTS[1] = 0;
    HULL_POINTS[2] = w; HULL_POINTS[3] = 0;
    HULL_POINTS[4] = w; HULL_POINTS[5] = h;
    HULL_POINTS[6] = 0; HULL_POINTS[7] = h;
    HULL_POINTS[8] = dx; HULL_POINTS[9] = dy;
    HULL_POINTS[10] = w + dx; HULL_POINTS[11] = dy;
    HULL_POINTS[12] = w + dx; HULL_POINTS[13] = h + dy;
    HULL_POINTS[14] = dx; HULL_POINTS[15] = h + dy;
    for (let i = 0; i < 8; i++) HULL_SORT[i] = i;
    // Eight points: insertion sort by x, then y. A stable order keeps the
    // emitted path deterministic, so the browser proof can hash a frame.
    for (let i = 1; i < 8; i++) {
        const value = HULL_SORT[i];
        let j = i - 1;
        while (j >= 0) {
            const other = HULL_SORT[j];
            const ax = HULL_POINTS[other * 2];
            const bx = HULL_POINTS[value * 2];
            if (ax < bx || (ax === bx && HULL_POINTS[other * 2 + 1] <= HULL_POINTS[value * 2 + 1])) break;
            HULL_SORT[j + 1] = other;
            j -= 1;
        }
        HULL_SORT[j + 1] = value;
    }
    let lower = 0;
    for (let i = 0; i < 8; i++) {
        const point = HULL_SORT[i];
        while (lower >= 2 && hullCross(HULL_LOWER[lower - 2], HULL_LOWER[lower - 1], point) <= 0) lower -= 1;
        HULL_LOWER[lower++] = point;
    }
    let upper = 0;
    for (let i = 7; i >= 0; i--) {
        const point = HULL_SORT[i];
        while (upper >= 2 && hullCross(HULL_UPPER[upper - 2], HULL_UPPER[upper - 1], point) <= 0) upper -= 1;
        HULL_UPPER[upper++] = point;
    }
    // The last point of each half is the first point of the other half.
    lower -= 1;
    upper -= 1;
    const count = lower + upper;
    for (let i = 0; i < lower; i++) {
        const point = HULL_LOWER[i] * 2;
        out[i * 2] = HULL_POINTS[point];
        out[i * 2 + 1] = HULL_POINTS[point + 1];
    }
    for (let i = 0; i < upper; i++) {
        const point = HULL_UPPER[i] * 2;
        const target = (lower + i) * 2;
        out[target] = HULL_POINTS[point];
        out[target + 1] = HULL_POINTS[point + 1];
    }
    return count;
}

// Array form for tests and previews. The render path uses shadowHullInto().
export function shadowHullFor(width, height, offsetX, offsetY) {
    const scratch = new Float64Array(16);
    const count = shadowHullInto(scratch, width, height, offsetX, offsetY);
    const result = [];
    for (let i = 0; i < count; i++) result.push([scratch[i * 2], scratch[i * 2 + 1]]);
    return result;
}

// A penumbra is the hull grown outward from its own centre. Radial growth keeps
// a clear noon footprint crisp and lets a foggy or low-sun one bleed into the
// grass without a blur filter or a second offscreen canvas.
export function expandShadowHullInto(out, hull, count, grow) {
    if (!out || !hull || out.length < count * 2) return 0;
    const amount = Math.max(0, Number(grow) || 0);
    if (count < 3 || amount <= 0) return 0;
    let cx = 0;
    let cy = 0;
    for (let i = 0; i < count; i++) { cx += hull[i * 2]; cy += hull[i * 2 + 1]; }
    cx /= count;
    cy /= count;
    for (let i = 0; i < count; i++) {
        const dx = hull[i * 2] - cx;
        const dy = hull[i * 2 + 1] - cy;
        const length = Math.hypot(dx, dy) || 1;
        out[i * 2] = hull[i * 2] + dx / length * amount;
        out[i * 2 + 1] = hull[i * 2 + 1] + dy / length * amount;
    }
    return count;
}

// A building shadow is the same solar direction as the tree and shader
// shadows, but its length follows the sun's height. At noon it points north
// (the light side of the roof), at dawn west and at dusk east; the same
// helper is used by rooftop buildings and district footprints so a zoom step
// cannot silently switch back to a fixed south-east stamp. Weather only scales
// the contrast; direction, length and the below-horizon cutoff stay physical.
// One shadow record per (time, season, size, height, weather) per frame. A
// settlement asked for the same handful of roof heights dozens of times and
// each call built a fresh daylight record plus solar vector; that short-lived
// graph was part of the garbage that triggered the weak-pan collection.
const buildingShadowMemo = [];
const entityShadowMemo = [];
const SHADOW_MEMO_LIMIT = 48;

function memoShadow(list, build, value, season, scale, height, weather, seasonPhase) {
    // A day is 1.0, so 0.001 is about 1.4 minutes. The shadow moves by a small
    // fraction of a pixel across that bucket, but the memo now holds across
    // frames instead of allocating one full shadow record per entity per frame.
    const keyValue = Number.isFinite(Number(value)) ? Math.round(Number(value) * 1000) / 1000 : value;
    for (const entry of list) {
        if (entry.value === keyValue && entry.season === season && entry.scale === scale
            && entry.height === height && entry.weather === weather
            && entry.phase === seasonPhase) return entry.shadow;
    }
    const shadow = build(value, season, scale, height, weather, seasonPhase);
    list.push({ value: keyValue, season, scale, height, weather, phase: seasonPhase, shadow });
    if (list.length > SHADOW_MEMO_LIMIT) list.shift();
    return shadow;
}

export function buildingShadowFor(value, season = "summer", scale = 1, height = 1, weather = "clear", seasonPhase = null) {
    return memoShadow(buildingShadowMemo, buildingShadowUncached,
        value, season, scale, height, weather, seasonPhase);
}

function buildingShadowUncached(value, season, scale, height, weather, seasonPhase) {
    const sun = solarVector(value, season, seasonPhase);
    const light = daylightState(value, season, seasonPhase);
    const lift = Math.max(0.35, Math.min(6, Number(scale) || 1));
    const body = Math.max(0.4, Math.min(4, Number(height) || 1));
    // The reach is in screen pixels at the current cell scale. The previous
    // value moved a large roof by only a few pixels, so the shadow existed in
    // the data but was invisible to the player. One cell is 48 px at scale 1.
    // The cap bounds the shadow to a readable length at every zoom. The shadow
    // is painted on the world canvas, so this is not a sprite-padding limit.
    // A taller body casts a longer footprint. The cap grows with the body too:
    // otherwise every structure hit the same ceiling at golden hour and a watch
    // tower threw exactly the shadow of a cottage.
    const reach = Math.min(56 * lift * (0.7 + body * 0.3),
        (0.55 + (1.18 - Math.min(1.18, sun.elevation)) * 1.45)
            * lift * (0.72 + body * 0.28) * 32);
    // No solar shadow survives below the horizon. The old 0.035 floor left a
    // visible black footprint at 23:00; the horizon ramp fades it out before
    // sunset instead of pretending the moon casts the same shadow.
    // The shared horizon ramp is already at 47–85% at 06:15/17:45 and full a
    // few minutes later, so golden hour really throws a long readable shadow,
    // and it reaches zero just after sunset instead of leaving a footprint
    // below the horizon.
    const horizon = solarHorizonFactor(light.altitude);
    const gain = shadowWeatherGain(weather);
    return {
        x: sun.shadowX * reach,
        y: sun.shadowY * reach * 0.72,
        reach,
        alpha: Math.max(0, (0.18 + light.daylight * 0.09) * (1 - light.night * 0.62) * horizon * gain),
        // 0 is a hard clear-sky footprint, 1 is a fully diffused one. The
        // painter widens its penumbra with this instead of guessing from the
        // alpha, so a low sun in fog still reads as a shadow. The solar term is
        // the low-sun softening and the weather term the diffusion; both stay
        // continuous, and 0.65 is the widest penumbra a heavy sky may request.
        softness: clamp01((1 - gain) * 0.65 + solarShadowSoftness(sun.elevation)),
        elevation: sun.elevation,
        altitude: light.altitude,
        azimuth: sun.azimuth,
    };
}

// People, deer and other small moving bodies need the same sun, but their
// footprint is short: a few pixels of offset at noon, a stretched pool at a low
// sun. The elevation curve matches buildingShadowFor() so a villager, a roof
// and a tree always agree about where the light comes from. Returns a rotated
// ground ellipse: (x, y) is the offset from the feet, `angle` follows the
// shadow, and `alpha` already includes weather, daylight and the horizon.
export function entityShadowFor(value, season = "summer", scale = 1, weather = "clear", seasonPhase = null) {
    return memoShadow(entityShadowMemo, entityShadowUncached,
        value, season, scale, 1, weather, seasonPhase);
}

// memoShadow() keeps one shared key shape that includes the building height.
// An entity has no height, but the warm slot must stay in place; otherwise the
// weather argument shifts into it and every fog shadow is built as clear sky.
function entityShadowUncached(value, season, scale, height, weather, seasonPhase) {
    const sun = solarVector(value, season, seasonPhase);
    const light = daylightState(value, season, seasonPhase);
    const s = Math.max(0.2, Math.min(8, Number(scale) || 1));
    const gain = shadowWeatherGain(weather);
    const horizon = solarHorizonFactor(light.altitude);
    const low = Math.max(0, 1.18 - Math.min(1.18, sun.elevation));
    // A small body is roughly a fifth of a roof, so the same normalized curve
    // is scaled down instead of copied with another magic constant. The 8.2
    // factor is what makes a 17:45 villager read as a cast shadow on the grass
    // rather than a dark smudge under the boots; the noon cap keeps the pool
    // short and grounded.
    const reach = Math.min(26 * s, (0.55 + low * 1.45) * 8.2 * s);
    const offsetY = sun.shadowY * reach * 0.72;
    return {
        x: sun.shadowX * reach,
        y: offsetY,
        reach,
        angle: Math.atan2(offsetY, sun.shadowX * reach || 1e-6),
        alpha: Math.max(0, (0.22 + light.daylight * 0.13) * gain
            * (1 - light.night * 0.82) * horizon),
        elevation: sun.elevation,
        altitude: light.altitude,
    };
}

// The baked canopy pool under a tree. Trees are rasterised into the terrain
// cache, so the same helper is used by the renderer instead of living only in
// drawTree(): a low sun stretches the pool, a set sun removes it, and a shore
// tree keeps its slightly stronger contact. All values are screen pixels at the
// current cell scale, like the tree that casts them.
// The renderer passes one reusable object per draw pass; a dense swamp bakes
// thousands of trees per re-raster and one short-lived object per tree was
// enough garbage to show up as scavenge spikes on a throttled CPU. Callers that
// keep the result (tests, previews) simply omit the last argument.
// Module scope on purpose: a dense swamp calls this once per tree per bake, and
// a per-call closure was another short-lived object on that path.
function finiteOr(value, fallback) {
    return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

export function treeShadowFor(sun, light, scale = 1, ageScale = 1, shore = false, out = null) {
    const s = Math.max(0.2, Math.min(8, finiteOr(scale, 1)));
    const age = Math.max(0.4, Math.min(3, finiteOr(ageScale, 1)));
    const elevation = Math.max(0.12, Math.min(1.18, finiteOr(sun?.elevation, 0.8)));
    const low = Math.max(0, 1.18 - elevation);
    const horizon = light ? solarHorizonFactor(finiteOr(light.altitude, 1)) : 1;
    const reach = (4.5 + age * 2.2) * s * (0.72 + low * 1.45);
    const result = out || { reach: 0, offsetX: 0, offsetY: 0, radiusX: 0, radiusY: 0, angle: 0, alpha: 0 };
    result.reach = reach;
    // Keep the near edge under the trunk: the old full-length offset detached
    // the pool from the tree at a low sun. A third of the reach is enough to
    // show the direction while the stretched radius carries the length.
    result.offsetX = finiteOr(sun?.shadowX, 0.35) * reach * 0.34;
    result.offsetY = finiteOr(sun?.shadowY, -0.2) * reach * 0.34;
    // A canopy pool is a ground projection, not a circle. A low sun stretches
    // it along the wide axis of the crown; a noon pool stays a compact ellipse.
    result.radiusX = (shore ? 9.5 : 7.4) * s * age * (1 + low * 0.9);
    result.radiusY = (shore ? 2.9 : 2.5) * s * (0.7 + age * 0.3) * (0.9 + low * 0.18);
    // The stretched crown projects along the light, so the ellipse's wide axis
    // has to point away from the sun. The old fixed 0.15 rad made every tree
    // pool lie east-west at every hour and disagree with the roof and body
    // directions at noon. atan2 keeps the transition through north exact.
    result.angle = Math.atan2(result.offsetY, result.offsetX);
    // Canopy pools are baked into the terrain raster. Weather must not key that
    // raster: a swamp rain/fog transition would re-rasterise the whole viewport
    // and cost more than the pool is worth. The sun and season already move it;
    // roofs and bodies carry the weather diffusion.
    result.alpha = (shore ? 0.18 : 0.16) * horizon;
    return result;
}

// Warm windows fade in through dusk and stay on through the night. A hard
// midnight switch would make the lighting pass look like a toggle instead of
// a sunset.
export function nightLightFactor(value, season = "summer", seasonPhase = null, light = null) {
    const reading = light || daylightState(value, season, seasonPhase);
    const dusk = clamp01((0.24 - reading.altitude) / 0.72);
    const continuous = seasonPhase !== null && seasonPhase !== undefined && Number.isFinite(Number(seasonPhase));
    // The winter window boost follows the same mid-season weight as the veil,
    // so late autumn does not jump 12% brighter at the calendar boundary.
    const winter = continuous
        ? 1 + 0.12 * seasonalWeight(seasonPhase, 3)
        : season === "winter" ? 1.12 : 1;
    return clamp01(Math.max(reading.night, dusk) * winter);
}

// Morning ground mist is a weather/soil state, not a constant decoration. It
// peaks shortly after dawn over damp stands and fades before noon; rain and fog
// extend it, while a dry summer wood has almost none.
export function forestMistFactor(value, moisture = 0.55, season = "summer", weather = "clear", seasonPhase = null) {
    const hour = normalizeTimeOfDay(value);
    const morning = clamp01(1 - Math.abs(hour - 7.2) / 4.2);
    if (morning <= 0) return 0;
    const wet = clamp01((Number(moisture) - 0.34) / 0.46);
    const weatherName = String(weather || "clear").toLowerCase();
    const weatherBoost = weatherName === "fog" ? 0.48 : weatherName === "rain" || weatherName === "storm" ? 0.3 : weatherName === "overcast" ? 0.16 : 0;
    const continuous = seasonPhase !== null && seasonPhase !== undefined && Number.isFinite(Number(seasonPhase));
    // Morning mist weights the four seasons continuously. The old branch table
    // dropped 37% at the winter boundary in a single frame, at exactly the hour
    // the mist is most visible.
    const seasonal = continuous
        ? 1.06 * seasonalWeight(seasonPhase, 0)
            + 0.82 * seasonalWeight(seasonPhase, 1)
            + 1.12 * seasonalWeight(seasonPhase, 2)
            + 0.7 * seasonalWeight(seasonPhase, 3)
        : season === "winter" ? 0.7 : season === "autumn" ? 1.12 : season === "spring" ? 1.06 : 0.82;
    return clamp01((morning * 0.72 + weatherBoost) * (0.22 + wet * 0.88) * seasonal);
}

let daylightGradientCache = {
    ctx: null, width: 0, height: 0, fromLeft: false, color: "",
    alpha: -1, strength: -1, gradient: null,
};

export function drawDaylightOverlay(ctx, canvas, value, season = "summer", seasonPhase = null) {
    // The low-end profile keeps the solar state (shadows, lit windows and
    // entity shading read it) but skips the full-screen veil, which would turn
    // the transparent gameplay canvas into a second full-screen blend.
    if (!ctx || !canvas || isLowEndRenderProfile()) return false;
    const light = daylightState(value, season, seasonPhase);
    if (light.alpha <= 0.004) return false;
    const width = Number(canvas.width) || 0;
    const height = Number(canvas.height) || 0;
    if (width < 2 || height < 2) return false;

    ctx.save();
    // Warm the side the sun is on, not the whole view evenly. The continuous
    // gradientStrength is 1 at the warm shoulder and 0 deep at night; all
    // three stops converge to the flat veil at 0, so the phase label cannot
    // switch the overlay from a gradient to a flat fill in one frame.
    const sun = solarVector(value, season, seasonPhase);
    const fromLeft = sun.shadowX > 0;
    const strength = clamp01(light.gradientStrength);
    if (strength <= 0.001) {
        // At deep night every gradient stop is identical; a flat fill is the
        // same pixels without allocating a screen-sized gradient each frame.
        ctx.fillStyle = rgba(light.color, light.alpha);
    } else {
        // The dawn/dusk wash changes by a tiny amount per frame. A screen-sized
        // gradient with three fresh rgba strings was one of the steady
        // allocation sources. Quantise the opacity and strength to steps that
        // are below one 8-bit pixel value and reuse the last gradient.
        const alphaBucket = Math.round(light.alpha * 200);
        const strengthBucket = Math.round(strength * 20);
        if (daylightGradientCache.ctx !== ctx || daylightGradientCache.width !== width
            || daylightGradientCache.height !== height || daylightGradientCache.fromLeft !== fromLeft
            || daylightGradientCache.color !== light.color
            || daylightGradientCache.alpha !== alphaBucket
            || daylightGradientCache.strength !== strengthBucket) {
            const gradient = ctx.createLinearGradient(fromLeft ? 0 : width, 0, fromLeft ? width : 0, height * 0.55);
            const alpha = alphaBucket / 200;
            const blended = strengthBucket / 20;
            const stop = factor => rgba(light.color, alpha * (1 - blended + factor * blended));
            gradient.addColorStop(0, stop(1));
            gradient.addColorStop(0.55, stop(0.55));
            gradient.addColorStop(1, stop(0.18));
            daylightGradientCache = {
                ctx, width, height, fromLeft, color: light.color,
                alpha: alphaBucket, strength: strengthBucket, gradient,
            };
        }
        ctx.fillStyle = daylightGradientCache.gradient;
    }
    ctx.fillRect(0, 0, width, height);
    ctx.restore();
    return true;
}
