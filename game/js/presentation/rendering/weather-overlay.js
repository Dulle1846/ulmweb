// Screen-space weather for the map layer.
//
// The simulation has four weather states (clear, rain, snow, fog). Fog owns
// its own banks in optical-atmosphere.js and has no particles here. The ground
// palette reacts to them, but without a screen overlay a snowfall read as a
// slightly cooler green rather than as weather. This module draws drifting
// flakes or angled rain streaks over the composed map, using deterministic
// positions so the same instant always produces the same frame.
//
// It is presentation-only and never mutates state.

import { state } from '../../core/state.js';
import { seasonalState } from '../../world/season.js';
import { forestParticleScale } from '../../systems/forest-presentation.js';
import { isLowEndRenderProfile, isWeakPan } from '../weak-pan.js';

const SNOW_COUNT = 170;
const RAIN_COUNT = 160;
// Weather particles are translucent and each used to own a fill/stroke call.
// On the software-Canvas2D low-end profile 160 rain strokes were the largest
// single source of draw calls. Group particles by a fine alpha step and paint
// one path per step: the motion and density stay identical, while 160 calls
// collapse to at most 26. The step is 0.02 alpha, below a visible difference.
const WEATHER_ALPHA_BUCKETS = 26;

function alphaBucket(alpha, min, max) {
    const t = (alpha - min) / (max - min);
    return Math.max(0, Math.min(WEATHER_ALPHA_BUCKETS - 1,
        Math.round(t * (WEATHER_ALPHA_BUCKETS - 1))));
}

function bucketAlpha(index, min, max) {
    return min + (index / (WEATHER_ALPHA_BUCKETS - 1)) * (max - min);
}

const fract = value => value - Math.floor(value);

// Cheap deterministic hash so flakes do not need a stored particle array.
function hash(index) {
    const value = Math.sin(index * 127.1 + 311.7) * 43758.5453;
    return fract(value);
}

// The per-frame draw path used to allocate 160 particle objects, 160 rain
// wrappers and 26 bucket arrays on every frame. At 60 fps that is roughly
// 11k young-generation objects per second and produced visible GC spikes on
// the 4x-throttled cold-start host. Positions and the bucket plan now live in
// fixed typed arrays: an unchanged weather state allocates nothing.
const MAX_WEATHER_PARTICLES = Math.max(SNOW_COUNT, RAIN_COUNT);
const particleX = new Float32Array(MAX_WEATHER_PARTICLES);
const particleY = new Float32Array(MAX_WEATHER_PARTICLES);
const particleSize = new Float32Array(MAX_WEATHER_PARTICLES);
const particleAlpha = new Float32Array(MAX_WEATHER_PARTICLES);
const bucketOf = new Uint8Array(MAX_WEATHER_PARTICLES);
const bucketCounts = new Uint16Array(WEATHER_ALPHA_BUCKETS);
const bucketOffsets = new Uint16Array(WEATHER_ALPHA_BUCKETS + 1);
const bucketOrder = new Uint16Array(MAX_WEATHER_PARTICLES);
const bucketCursor = new Uint16Array(WEATHER_ALPHA_BUCKETS);

function fillWeatherParticles(time, kind, count) {
    const seconds = Number(time) || 0;
    const total = Math.max(1, Math.min(MAX_WEATHER_PARTICLES, Math.floor(count)));
    const rain = kind === "rain";
    for (let index = 0; index < total; index++) {
        const seed = hash(index + (rain ? 4000 : 0));
        const speed = rain ? 0.55 + seed * 0.55 : 0.035 + seed * 0.055;
        const drift = rain ? 0.10 + seed * 0.06 : 0.02 + seed * 0.04;
        const sway = kind === "snow" ? Math.sin(seconds * 0.7 + index) * 0.012 : 0;
        particleX[index] = fract(seed * 5.3 + seconds * (drift * 0.35) + sway);
        particleY[index] = fract(seed * 9.7 + seconds * speed);
        particleSize[index] = 0.6 + seed * (rain ? 1.4 : 2.2);
        particleAlpha[index] = 0.35 + seed * 0.55;
    }
    return total;
}

// Counting sort by alpha step, in place. Every particle lands in exactly one
// bucket, so batching changes draw calls but never density.
function planWeatherBuckets(count, rain) {
    const min = rain ? 0.4 : 0.35;
    const max = rain ? 0.66 : 0.9;
    bucketCounts.fill(0);
    for (let index = 0; index < count; index++) {
        const alpha = rain ? 0.25 + particleAlpha[index] * 0.45 : particleAlpha[index];
        const bucket = alphaBucket(alpha, min, max);
        bucketOf[index] = bucket;
        bucketCounts[bucket] += 1;
    }
    bucketOffsets[0] = 0;
    for (let bucket = 0; bucket < WEATHER_ALPHA_BUCKETS; bucket++) {
        bucketOffsets[bucket + 1] = bucketOffsets[bucket] + bucketCounts[bucket];
        bucketCursor[bucket] = bucketOffsets[bucket];
    }
    for (let index = 0; index < count; index++) {
        bucketOrder[bucketCursor[bucketOf[index]]++] = index;
    }
}

export function weatherKind(weather) {
    const value = String(weather || '').toLowerCase();
    if (value === 'snow') return 'snow';
    if (value === 'rain') return 'rain';
    return 'clear';
}

// Normalised particle positions in 0..1, animated by the given time in
// seconds. Exported so the motion can be unit tested without a canvas.
export function weatherParticles(time, kind, count) {
    const total = fillWeatherParticles(time, kind, count);
    const result = new Array(total);
    for (let index = 0; index < total; index++) {
        result[index] = {
            x: particleX[index],
            y: particleY[index],
            size: particleSize[index],
            alpha: particleAlpha[index],
        };
    }
    return result;
}

export function drawWeatherOverlay(ctx, canvas, time = performance.now() / 1000) {
    const kind = weatherKind(state.weather);
    if (!ctx || !canvas || kind === 'clear') return false;
    // A saved game from the old timer could still carry a snowfall into summer;
    // the ground curve is authoritative, so never draw flakes without snow cover.
    if (kind === 'snow' && seasonalState(state.dayOfYear, state.worldOptions?.climate).snowCover <= 0.02) return false;
    const width = Number(canvas.width) || 0;
    const height = Number(canvas.height) || 0;
    if (width < 2 || height < 2) return false;

    const unit = Math.max(0.75, Math.min(2.4, width / 960));
    // The reduced-particle setting is shared with the forest pass, so weather
    // and leaf motes never disagree about how heavy the screen should be.
    const particleScale = forestParticleScale();
    // The weak profile still leaves 96 rain streaks at 0.6 scale. Batched into
    // 26 alpha strokes, that is a large software rasterisation job on the
    // 2x-DPR canvas; it cost a 38-41 ms map draw on autumn-rain pan legs. The
    // pan path halves the streak count, which keeps the weather legible and
    // keeps the moving frame inside the weak-device budget.
    // 48 streaks still produced 100 ms software-raster stalls on rainy pan
    // legs while the draw ledger read under 3 ms: the raster lands in the
    // compositor, after the script. Sixteen streaks keep the weather readable
    // and stay inside the weak-device frame budget.
    const weakProfile = isWeakPan() || isLowEndRenderProfile();
    const panCap = weakProfile ? 16 : Infinity;
    const snowCount = Math.min(panCap, Math.max(28, Math.round(SNOW_COUNT * particleScale)));
    const rainCount = Math.min(panCap, Math.max(24, Math.round(RAIN_COUNT * particleScale)));
    ctx.save();
    if (kind === 'snow') {
        // A faint cold veil makes the whole layout read as a snowy day. The
        // low-end profile keeps the flakes and skips the full-screen veil so
        // the gameplay canvas does not turn into a second full-screen blend.
        if (!weakProfile) {
            ctx.fillStyle = 'rgba(214, 233, 248, 0.10)';
            ctx.fillRect(0, 0, width, height);
        }
        ctx.fillStyle = '#eef7ff';
        const flakeCount = fillWeatherParticles(time, 'snow', snowCount);
        planWeatherBuckets(flakeCount, false);
        for (let index = 0; index < WEATHER_ALPHA_BUCKETS; index += 1) {
            const start = bucketOffsets[index];
            const end = bucketOffsets[index + 1];
            if (start === end) continue;
            ctx.globalAlpha = bucketAlpha(index, 0.35, 0.9);
            ctx.beginPath();
            for (let at = start; at < end; at++) {
                const flake = bucketOrder[at];
                const x = particleX[flake] * width;
                const y = particleY[flake] * height;
                const radius = particleSize[flake] * unit * 1.05;
                // Start a new subpath for every flake. Without this, each arc
                // joins the previous flake with a straight edge and the shared
                // path fills into screen-spanning white wedges.
                ctx.moveTo(x + radius, y);
                ctx.arc(x, y, radius, 0, Math.PI * 2);
            }
            ctx.fill();
        }
    } else {
        if (!weakProfile) {
            ctx.fillStyle = 'rgba(36, 58, 72, 0.10)';
            ctx.fillRect(0, 0, width, height);
        }
        ctx.strokeStyle = 'rgba(184, 214, 232, 0.55)';
        ctx.lineWidth = Math.max(1, unit * 0.7);
        const dropCount = fillWeatherParticles(time, 'rain', rainCount);
        planWeatherBuckets(dropCount, true);
        for (let index = 0; index < WEATHER_ALPHA_BUCKETS; index += 1) {
            const start = bucketOffsets[index];
            const end = bucketOffsets[index + 1];
            if (start === end) continue;
            ctx.globalAlpha = bucketAlpha(index, 0.4, 0.66);
            ctx.beginPath();
            for (let at = start; at < end; at++) {
                const drop = bucketOrder[at];
                const x = particleX[drop] * width;
                const y = particleY[drop] * height;
                const length = (12 + particleSize[drop] * 10) * unit;
                ctx.moveTo(x, y);
                ctx.lineTo(x - length * 0.22, y + length);
            }
            ctx.stroke();
        }
    }
    ctx.globalAlpha = 1;
    ctx.restore();
    return true;
}
