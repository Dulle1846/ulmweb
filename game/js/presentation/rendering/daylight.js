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
export function daylightState(value, season = "summer") {
    const hour = normalizeTimeOfDay(value);
    const altitude = Math.sin(((hour - 6) / HOURS_PER_DAY) * TWO_PI);
    const daylight = clamp01(altitude * 1.25);
    const night = clamp01((-altitude - 0.08) / 0.72);
    const winter = season === "winter" ? 1.18 : season === "summer" ? 0.9 : 1;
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
        const nightAlpha = night * 0.44 * winter;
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

// A single solar vector drives the canopy shafts, tree shadows and the WebGL
// shadow march. The sun rises in the east at 06:00, crosses south at noon and
// sets west at 18:00; its seasonal height still comes from the calendar.
export function solarVector(value, season = "summer") {
    const hour = normalizeTimeOfDay(value);
    const dayAltitude = Math.sin(((hour - 6) / HOURS_PER_DAY) * TWO_PI);
    const seasonal = season === "winter" ? 0.5 : season === "summer" ? 0.82 : 0.65;
    const elevation = Math.max(0.12, Math.min(1.18, seasonal + dayAltitude * 0.38));
    const azimuth = ((hour - 6) / 12) * Math.PI;
    const x = Math.cos(azimuth) * Math.cos(elevation);
    const y = Math.sin(azimuth) * Math.cos(elevation);
    const z = Math.sin(elevation);
    const length = Math.hypot(x, y) || 1;
    const tan = Math.tan(elevation);
    return {
        hour, elevation, azimuth,
        direction: [x, y, z],
        shadowX: -x / length,
        shadowY: -y / length,
        step: Math.max(0.55, Math.min(3, 1.05 / Math.max(0.25, tan))),
    };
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

// A building shadow is the same solar direction as the tree and shader
// shadows, but its length follows the sun's height. At noon it points north
// (the light side of the roof), at dawn west and at dusk east; the same
// helper is used by rooftop buildings and district footprints so a zoom step
// cannot silently switch back to a fixed south-east stamp. Weather only scales
// the contrast; direction, length and the below-horizon cutoff stay physical.
export function buildingShadowFor(value, season = "summer", scale = 1, height = 1, weather = "clear") {
    const sun = solarVector(value, season);
    const light = daylightState(value, season);
    const lift = Math.max(0.35, Math.min(6, Number(scale) || 1));
    const body = Math.max(0.4, Math.min(4, Number(height) || 1));
    // The reach is in screen pixels at the current cell scale. The previous
    // value moved a large roof by only a few pixels, so the shadow existed in
    // the data but was invisible to the player. One cell is 48 px at scale 1.
    // The cap bounds the shadow to a readable length at every zoom. The shadow
    // is painted on the world canvas, so this is not a sprite-padding limit.
    const reach = Math.min(56 * lift,
        (0.55 + (1.18 - Math.min(1.18, sun.elevation)) * 1.45)
            * lift * (0.72 + body * 0.28) * 32);
    // No solar shadow survives below the horizon. The old 0.035 floor left a
    // visible black footprint at 23:00; the horizon ramp fades it out before
    // sunset instead of pretending the moon casts the same shadow.
    // Start the ramp at the horizon shoulder. Below -0.03 no footprint is
    // allowed; a faint sunset shadow at 18:00 is still readable and is gone by
    // 18:10, when the solar altitude is already negative.
    const horizon = clamp01((light.altitude + 0.03) / 0.2);
    const gain = shadowWeatherGain(weather);
    return {
        x: sun.shadowX * reach,
        y: sun.shadowY * reach * 0.72,
        reach,
        alpha: Math.max(0, (0.18 + light.daylight * 0.09) * (1 - light.night * 0.62) * horizon * gain),
        // 0 is a hard clear-sky footprint, 1 is a fully diffused one. The
        // painter widens its penumbra with this instead of guessing from the
        // alpha, so a low sun in fog still reads as a shadow. 0.65 is the
        // widest penumbra a heavy weather state may request.
        softness: clamp01((1 - gain) * 0.65),
        elevation: sun.elevation,
        azimuth: sun.azimuth,
    };
}

// People, deer and other small moving bodies need the same sun, but their
// footprint is short: a few pixels of offset at noon, a stretched pool at a low
// sun. The elevation curve matches buildingShadowFor() so a villager, a roof
// and a tree always agree about where the light comes from. Returns a rotated
// ground ellipse: (x, y) is the offset from the feet, `angle` follows the
// shadow, and `alpha` already includes weather, daylight and the horizon.
export function entityShadowFor(value, season = "summer", scale = 1, weather = "clear") {
    const sun = solarVector(value, season);
    const light = daylightState(value, season);
    const s = Math.max(0.2, Math.min(8, Number(scale) || 1));
    const gain = shadowWeatherGain(weather);
    const horizon = clamp01((light.altitude + 0.03) / 0.2);
    const low = Math.max(0, 1.18 - Math.min(1.18, sun.elevation));
    // A small body is roughly a fifth of a roof, so the same normalized curve
    // is scaled down instead of copied with another magic constant.
    const reach = Math.min(22 * s, (0.55 + low * 1.45) * 4.6 * s);
    const offsetY = sun.shadowY * reach * 0.72;
    return {
        x: sun.shadowX * reach,
        y: offsetY,
        reach,
        angle: Math.atan2(offsetY, sun.shadowX * reach || 1e-6),
        alpha: Math.max(0, (0.22 + light.daylight * 0.13) * gain
            * (1 - light.night * 0.82) * horizon),
        elevation: sun.elevation,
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
    const numeric = finiteOr;
    const s = Math.max(0.2, Math.min(8, numeric(scale, 1)));
    const age = Math.max(0.4, Math.min(3, numeric(ageScale, 1)));
    const elevation = Math.max(0.12, Math.min(1.18, numeric(sun?.elevation, 0.8)));
    const low = Math.max(0, 1.18 - elevation);
    const horizon = light ? clamp01((numeric(light.altitude, 1) + 0.03) / 0.2) : 1;
    const reach = (4.5 + age * 2.2) * s * (0.72 + low * 1.45);
    const result = out || { reach: 0, offsetX: 0, offsetY: 0, radiusX: 0, radiusY: 0, alpha: 0 };
    result.reach = reach;
    result.offsetX = numeric(sun?.shadowX, 0.35) * reach;
    result.offsetY = numeric(sun?.shadowY, -0.2) * reach * 0.55;
    result.radiusX = (shore ? 9.5 : 7.4) * s * age;
    result.radiusY = (shore ? 2.9 : 2.5) * s * (0.7 + age * 0.3);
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
export function nightLightFactor(value, season = "summer") {
    const light = daylightState(value, season);
    const dusk = clamp01((0.24 - light.altitude) / 0.72);
    return clamp01(Math.max(light.night, dusk) * (season === "winter" ? 1.12 : 1));
}

// Morning ground mist is a weather/soil state, not a constant decoration. It
// peaks shortly after dawn over damp stands and fades before noon; rain and fog
// extend it, while a dry summer wood has almost none.
export function forestMistFactor(value, moisture = 0.55, season = "summer", weather = "clear") {
    const hour = normalizeTimeOfDay(value);
    const morning = clamp01(1 - Math.abs(hour - 7.2) / 4.2);
    if (morning <= 0) return 0;
    const wet = clamp01((Number(moisture) - 0.34) / 0.46);
    const weatherName = String(weather || "clear").toLowerCase();
    const weatherBoost = weatherName === "fog" ? 0.48 : weatherName === "rain" || weatherName === "storm" ? 0.3 : weatherName === "overcast" ? 0.16 : 0;
    const seasonal = season === "winter" ? 0.7 : season === "autumn" ? 1.12 : season === "spring" ? 1.06 : 0.82;
    return clamp01((morning * 0.72 + weatherBoost) * (0.22 + wet * 0.88) * seasonal);
}

export function drawDaylightOverlay(ctx, canvas, value, season = "summer") {
    if (!ctx || !canvas) return false;
    const light = daylightState(value, season);
    if (light.alpha <= 0.004) return false;
    const width = Number(canvas.width) || 0;
    const height = Number(canvas.height) || 0;
    if (width < 2 || height < 2) return false;

    ctx.save();
    // Warm the side the sun is on, not the whole view evenly. The continuous
    // gradientStrength is 1 at the warm shoulder and 0 deep at night; all
    // three stops converge to the flat veil at 0, so the phase label cannot
    // switch the overlay from a gradient to a flat fill in one frame.
    const sun = solarVector(value, season);
    const fromLeft = sun.shadowX > 0;
    const strength = clamp01(light.gradientStrength);
    if (strength <= 0.001) {
        // At deep night every gradient stop is identical; a flat fill is the
        // same pixels without allocating a screen-sized gradient each frame.
        ctx.fillStyle = rgba(light.color, light.alpha);
    } else {
        const gradient = ctx.createLinearGradient(fromLeft ? 0 : width, 0, fromLeft ? width : 0, height * 0.55);
        const stop = factor => rgba(light.color, light.alpha * (1 - strength + factor * strength));
        gradient.addColorStop(0, stop(1));
        gradient.addColorStop(0.55, stop(0.55));
        gradient.addColorStop(1, stop(0.18));
        ctx.fillStyle = gradient;
    }
    ctx.fillRect(0, 0, width, height);
    ctx.restore();
    return true;
}
