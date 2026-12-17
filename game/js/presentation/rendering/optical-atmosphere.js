// 1.6 — the shared optical finish for the realm map.
//
// Every effect here is presentation-only. It reads the same daylight, weather,
// hydrology and entity data the renderer already owns, never mutates the
// simulation, and never creates a second world model. Work is bounded by the
// viewport: a handful of screen-space gradients, at most a few dozen ambient
// motes and a capped sample of live water cells. The module also exposes pure
// samplers so the motion and budget rules can be tested without a browser.
//
// The ten 1.6 points map to the following seams:
//   1.6.1 dynamic shadows      — buildingShadowFor() in daylight.js, used by
//                                 the authored building sprites and districts
//   1.6.2 sun position         — beginOpticalFrame() records solarVector()
//   1.6.3 time-of-day lighting — drawNightLights() plus daylight overlay
//   1.6.4 fog                  — drawFogBanks() for fog weather
//   1.6.5 vegetation in wind   — live understory pass in terrain.js plus the
//                                 wind-driven motes below
//   1.6.6 water animation      — drawWaterMotion() over the live hydrology grid
//   1.6.7 particles            — drawAmbientMotes() for pollen, dust, leaves
//                                 and summer fireflies
//   1.6.8 atmospheric distance — drawAerialPerspective()
//   1.6.9 zoom optimisation    — opticalBudgetFor() shrinks every overlay with
//                                 distance; forest LOD remains forestLodFor()
//   1.6.10 no hard switches    — every effect is a continuous function of
//                                 camera zoom and daylight altitude.

import { state } from '../../core/state.js';
import { isLowEndRenderProfile } from '../weak-pan.js';
import { waterDetailVisibleAt } from './water-detail.js';
import { windMultiplierFor } from './wind.js';
import { forestParticleScale } from '../../systems/forest-presentation.js';
import { seasonPhase, seasonalState } from '../../world/season.js';
import { WATER_TYPE_BY_CODE, waterIceCoverAt } from '../../world/water.js';
import {
    buildingShadowFor, daylightState, nightLightFactor, normalizeTimeOfDay, solarVector,
} from './daylight.js';

const TAU = Math.PI * 2;
const MAX_AMBIENT_MOTES = 34;
const MAX_WATER_RIPPLES = 180;
const MAX_FOG_BANKS = 7;
const MAX_NIGHT_LIGHTS = 120;
const WATER_SCAN_BASE = 900;
const WATER_SCAN_PER_SAMPLE = 22;
const MAX_WATER_SCAN = 6000;

const clamp01 = value => Math.max(0, Math.min(1, Number(value) || 0));
const fract = value => value - Math.floor(value);
const hash = index => fract(Math.sin(index * 127.1 + 311.7) * 43758.5453);

const SEASON_NAMES = Object.freeze(['spring', 'summer', 'autumn', 'winter']);

export function seasonNameFor(seasonIndex) {
    const index = Math.max(0, Math.min(3, Math.floor(Number(seasonIndex) || 0)));
    return SEASON_NAMES[index];
}

// The budget only changes when a scalar input changes. Keep the last result so
// a moving frame reuses one object instead of allocating and freezing a new
// twelve-field record. A changed input still returns a new object, so callers
// that compare two readings remain correct.
let budgetCache = null;
let budgetKey = { zoom: NaN, renderScale: NaN, weather: '', particleScale: NaN, forestPerformance: false, reducedMotion: false };
export function opticalBudgetFor({
    zoom = 1,
    renderScale = 1,
    weather = 'clear',
    particleScale = 1,
    forestPerformance = false,
    reducedMotion = false,
} = {}) {
    const cameraZoom = Math.max(0.055, Math.min(7.4, Number(zoom) || 1));
    // Continuous distance, not a threshold table. One log-scaled value drives
    // every budget, so crossing 0.55x or 1.55x never swaps a whole effect on.
    const closeness = clamp01(Math.log(cameraZoom / 0.09) / Math.log(5.4 / 0.09));
    const distance = 1 - closeness;
    const quality = clamp01(((Number(renderScale) || 1) - 0.5) / 0.5);
    const particles = clamp01(Number(particleScale) || 0);
    const weatherName = String(weather || 'clear').toLowerCase();
    const fog = weatherName === 'fog';
    const wet = weatherName === 'rain' || weatherName === 'storm';
    const load = (0.52 + quality * 0.48) * (0.58 + particles * 0.42)
        * (forestPerformance ? 0.62 : 1) * (reducedMotion ? 0.35 : 1);
    const hazeBoost = fog ? 0.14 : wet ? 0.045 : weatherName === 'overcast' ? 0.025 : 0;
    const waterCount = Math.max(18, Math.round((66 + closeness * 104) * load));
    if (budgetCache && budgetKey.zoom === cameraZoom && budgetKey.renderScale === renderScale
        && budgetKey.weather === weather && budgetKey.particleScale === particleScale
        && budgetKey.forestPerformance === forestPerformance
        && budgetKey.reducedMotion === reducedMotion) return budgetCache;
    budgetKey = { zoom: cameraZoom, renderScale, weather, particleScale, forestPerformance, reducedMotion };
    budgetCache = Object.freeze({
        zoom: cameraZoom,
        closeness,
        distance,
        quality,
        particles,
        reducedMotion: Boolean(reducedMotion),
        fog,
        wet,
        // Landscape edges are hazy; the ground-study view keeps a nearly clear
        // centre. Fog weather is the one condition that deliberately lifts it.
        hazeAlpha: clamp01((0.018 + distance * 0.105 + hazeBoost) * (0.65 + quality * 0.35)),
        moteCount: reducedMotion ? 0 : Math.round((7 + closeness * 25) * load),
        waterCount,
        // The sampler stops at waterCount, but an empty-water viewport could
        // otherwise scan the whole visible lattice. This hard examination cap
        // keeps the no-water case bounded as well.
        waterScan: Math.min(MAX_WATER_SCAN,
            Math.round(WATER_SCAN_BASE + waterCount * WATER_SCAN_PER_SAMPLE)),
        // Keep the scan lattice fixed. The sample cap already makes the
        // distant pass cheap; a stride switch would make water detail pop at
        // one zoom value, which 1.6.10 forbids.
        waterStride: 2,
        // A fractional count lets the last bank fade through a zoom change.
        // The positions themselves are fixed per slot, so raising or lowering
        // the count never rearranges the banks already on screen.
        fogBanks: fog ? 4 + distance * 3 : 0,
        nightLightCount: Math.round((16 + closeness * 96) * (0.7 + quality * 0.3)),
    });
    return budgetCache;
}

// ── 1.6.2/1.6.3 solar diagnostics ───────────────────────────────────
// The last frame's counts are a read-only probe for the browser reference and
// for the in-game performance panel. They are numbers on one reused object, so
// the render path does not allocate a diagnostics payload every frame.
const diagnostics = {
    budget: null,
    sun: null,
    light: null,
    shadow: null,
    hazeAlpha: 0,
    waterRipples: 0,
    ambientMotes: 0,
    ambientKind: 'none',
    fogBanks: 0,
    nightLights: 0,
};

// beginOpticalFrame() replaces these once per presented frame. Water and night
// windows read them instead of solving a second daylight state.
let frameSeason = null;
let framePhase = null;
let frameLight = null;

export function beginOpticalFrame(overrides = {}) {
    const budget = opticalBudgetFor({
        zoom: overrides.zoom ?? state.zoom,
        renderScale: overrides.renderScale ?? state.renderScale,
        weather: overrides.weather ?? state.weather,
        particleScale: overrides.particleScale ?? forestParticleScale(),
        forestPerformance: overrides.forestPerformance ?? state.settings?.forestPerformance === true,
        reducedMotion: overrides.reducedMotion ?? state.settings?.reduceMotion === true,
    });
    const season = overrides.season ?? seasonNameFor(state.seasonIndex);
    const phase = overrides.seasonPhase ?? seasonPhase(state.dayOfYear, state.seasonIndex);
    const hour = overrides.hour ?? state.timeOfDay;
    diagnostics.budget = budget;
    // One reading per presented frame. The water and night-window passes read
    // this exact solution; they must not call daylightState again.
    frameSeason = season;
    framePhase = phase;
    frameLight = daylightState(hour, season, phase);
    diagnostics.light = frameLight;
    // One continuous seasonal height for the shared sun. The old name-only
    // reading snapped every shadow at a season boundary; the phase keeps the
    // same curve the palette and the ground shader interpolate.
    diagnostics.sun = solarVector(hour, season, phase);
    // The same reading the rooftop painter uses, so the proof can compare a
    // clear noon with a foggy noon without re-deriving the shadow in a test.
    diagnostics.shadow = buildingShadowFor(hour, season, 1, 1,
        overrides.weather ?? state.weather, phase);
    diagnostics.hazeAlpha = 0;
    diagnostics.waterRipples = 0;
    diagnostics.ambientMotes = 0;
    diagnostics.ambientKind = 'none';
    diagnostics.fogBanks = 0;
    diagnostics.nightLights = 0;
    return budget;
}

export function opticalDiagnostics() {
    return {
        ...diagnostics,
        budget: diagnostics.budget ? { ...diagnostics.budget } : null,
        sun: diagnostics.sun ? { ...diagnostics.sun } : null,
        light: diagnostics.light ? { ...diagnostics.light } : null,
        shadow: diagnostics.shadow ? { ...diagnostics.shadow } : null,
    };
}

// ── 1.6.8 atmospheric perspective ──────────────────────────────────
// The aerial wash is the only other consumer of the daylight state. Keep its
// season-phase hand-off in one test-visible function so the ownership cannot
// drift back to a second season-name reading.
export function aerialDaylightForTest({ hour = 12, seasonIndex = 1, seasonPhase = null } = {}) {
    return daylightState(hour, seasonNameFor(seasonIndex), seasonPhase);
}

export function aerialPerspectiveFor({
    zoom = 1,
    renderScale = 1,
    weather = 'clear',
    particleScale = 1,
    hour = 12,
    seasonIndex = 1,
    seasonPhase: explicitSeasonPhase = null,
    forestPerformance = false,
    reducedMotion = false,
    budget = null,
} = {}) {
    // The frame already built this exact profile in beginOpticalFrame(). Reuse
    // it instead of solving the same continuous budgets a second time.
    const profile = budget || opticalBudgetFor({
        zoom, renderScale, weather, particleScale, forestPerformance, reducedMotion,
    });
    // The renderer passes the same continuous phase it gave beginOpticalFrame().
    // Aerial haze must not solve a second daylight reading from the season name.
    const light = aerialDaylightForTest({ hour, seasonIndex, seasonPhase: explicitSeasonPhase });
    let color = '#cbd8d2';
    if (profile.fog) color = '#d7dedf';
    else {
        // Read the continuous daylight profile, not its phase label. At the
        // night boundary the warm factor reaches zero and the cool factor
        // starts from zero, so the aerial wash cannot jump from amber to blue.
        const warm = clamp01(light.gradientStrength);
        const cool = clamp01((light.night - 0.12) / 0.68);
        color = mixHex('#cbd8d2', '#d7ac7b', warm);
        color = mixHex(color, '#1d2c40', cool);
        if (profile.wet) color = mixHex(color, '#b8c6cc', 0.55);
    }
    const alpha = profile.hazeAlpha * (1 - clamp01(light.night) * 0.22);
    return {
        ...profile,
        color,
        alpha,
        phase: light.phase,
        altitude: light.altitude,
    };
}

function quantizeHex(hex) {
    const raw = String(hex).replace('#', '');
    return '#' + [0, 2, 4].map(index => {
        const value = parseInt(raw.slice(index, index + 2), 16) || 0;
        return Math.round(value / 8).toString(16).padStart(2, '0');
    }).join('');
}

function hazeGradient(ctx, width, height, color) {
    // CanvasGradient belongs to one context. Cache the screen-sized wash by
    // size and a quantised colour; the continuous twilight colour otherwise
    // allocated a new screen gradient on every frame. GlobalAlpha still carries
    // the per-frame opacity, so the quantisation is invisible.
    const cacheColor = quantizeHex(color);
    if (hazeCache.ctx !== ctx || hazeCache.width !== width || hazeCache.height !== height
        || hazeCache.color !== cacheColor) {
        const gradient = ctx.createRadialGradient(
            width * 0.5, height * 0.46, Math.min(width, height) * 0.16,
            width * 0.5, height * 0.46, Math.max(width, height) * 0.78,
        );
        gradient.addColorStop(0, rgba(cacheColor, 0));
        gradient.addColorStop(0.58, rgba(cacheColor, 0.38));
        gradient.addColorStop(0.82, rgba(cacheColor, 0.78));
        gradient.addColorStop(1, rgba(cacheColor, 1));
        hazeCache = { ctx, width, height, color: cacheColor, gradient };
    }
    return hazeCache.gradient;
}

let hazeCache = { ctx: null, width: 0, height: 0, color: '', gradient: null };

export function drawAerialPerspective(ctx, canvas, budget) {
    if (!ctx || !canvas || isLowEndRenderProfile()) return 0;
    const width = Number(canvas.width) || 0;
    const height = Number(canvas.height) || 0;
    if (width < 2 || height < 2) return 0;
    const profile = budget || aerialPerspectiveFor();
    if (profile.alpha <= 0.008) return 0;
    ctx.save();
    ctx.globalAlpha = Math.min(0.28, profile.alpha);
    ctx.fillStyle = hazeGradient(ctx, width, height, profile.color);
    ctx.fillRect(0, 0, width, height);
    ctx.restore();
    diagnostics.hazeAlpha = Math.min(0.28, profile.alpha);
    return diagnostics.hazeAlpha;
}

function mixHex(from, to, amount) {
    const parse = hex => {
        const raw = String(hex).replace('#', '');
        return [
            parseInt(raw.slice(0, 2), 16) || 0,
            parseInt(raw.slice(2, 4), 16) || 0,
            parseInt(raw.slice(4, 6), 16) || 0,
        ];
    };
    const a = parse(from);
    const b = parse(to);
    const t = clamp01(amount);
    return '#' + a.map((value, index) => Math.round(value + (b[index] - value) * t)
        .toString(16).padStart(2, '0')).join('');
}

function rgba(hex, alpha) {
    const raw = String(hex).replace('#', '');
    const r = parseInt(raw.slice(0, 2), 16) || 0;
    const g = parseInt(raw.slice(2, 4), 16) || 0;
    const b = parseInt(raw.slice(4, 6), 16) || 0;
    return `rgba(${r}, ${g}, ${b}, ${Math.max(0, Math.min(1, Number(alpha) || 0))})`;
}

// ── 1.6.4 fog ──────────────────────────────────────────────────────
// Normalised fog banks. Deterministic seeds keep the same weather frame stable
// across two draws while the slow drift lets a bank cross the viewport.
// Two-sided wrap for a slow drift. A plain fract() teleported a bank from the
// right edge to the left in one frame; wrapping around a centre with a span
// wider than the sprite plus half the viewport puts the jump fully offscreen.
// The span is per bank and per axis because the sprite is square and sized
// from the longest canvas axis: on a portrait phone its half-width in
// normalised x is much larger than on the 1000x700 proof, and a fixed 0.7 span
// still showed a third of the bank when it wrapped.
function wrapSigned(value, span) {
    const safe = Math.max(0.0001, Number(span) || 0);
    const period = safe * 2;
    return ((value + safe) % period + period) % period - safe;
}

// The viewport is optional only so the pure sampler can be tested without a
// canvas. Any caller that draws MUST pass the live canvas: the 1:1 default
// preserves the historical test span and cannot guarantee an offscreen wrap on
// a portrait or 16:9 frame.
// Fixed slot geometry. A budget change may add or remove the last slot, but
// every surviving bank keeps its identity and position. The old
// (index + 0.5) / total layout moved all banks whenever the count changed,
// which made a foggy zoom step look like the whole field teleported.
const FOG_SLOT_X = Object.freeze([0.5, 0.18, 0.82, 0.34, 0.66, 0.09, 0.91]);
const FOG_SLOT_Y = Object.freeze([0.34, 0.62, 0.44, 0.72, 0.28, 0.56, 0.46]);

function fillFogBanks(time, count, viewport, banks, reuse) {
    const wanted = Math.max(0, Math.min(MAX_FOG_BANKS, Number(count) || 0));
    // Include the partially covered slot so a fractional budget fades one
    // bank in or out instead of snapping it at a whole-number boundary.
    const total = Math.min(MAX_FOG_BANKS, Math.ceil(wanted - 1e-9));
    const seconds = Number(time) || 0;
    const viewWidth = Math.max(1, Number(viewport?.width) || 1);
    const viewHeight = Math.max(1, Number(viewport?.height) || 1);
    const viewMax = Math.max(viewWidth, viewHeight);
    banks.length = total;
    for (let index = 0; index < total; index++) {
        const seed = hash(index * 3.7 + 19.1);
        const speed = 0.004 + seed * 0.007;
        // Smaller, more distinct billows over the broad veil. The previous
        // 0.22-0.42 radii merged every bank into a uniform wash at 1440px;
        // the 0.10-0.25 set then read as a flat tint because each sprite
        // core was only 0.72 opaque. Tighten the radius and carry the
        // density in the sprite so gaps stay green and the banks read.
        const radius = 0.085 + seed * 0.09;
        // Half the sprite in normalised viewport units, exactly as
        // drawFogBanks() sizes it. The wrap span covers half the viewport plus
        // that half-sprite, with a small pad so no edge pixel survives.
        const halfX = radius * 2.1 * 0.5 * viewMax / viewWidth;
        const halfY = radius * 2.1 * 0.5 * viewMax / viewHeight;
        const spanX = Math.max(0.7, 0.51 + halfX);
        const spanY = Math.max(0.82, 0.51 + halfY);
        // Stratify the banks across the frame. Five independent seeds clumped
        // into one bright corner in play and the rest of the viewport read as a
        // flat tint; a spread base x plus a bounded drift keeps visible gaps
        // between the billows. Y alternates so the bank mass does not sit in
        // one horizontal stripe. The base position is preserved; only the
        // drift wraps, and it wraps while the bank is offscreen.
        const baseX = FOG_SLOT_X[index];
        const driftX = (seed - 0.5) * 0.16
            + seconds * speed + Math.sin(seconds * 0.08 + index) * 0.012;
        const x = 0.5 + wrapSigned(baseX - 0.5 + driftX, spanX);
        const baseY = FOG_SLOT_Y[index];
        const driftY = (seed - 0.5) * 0.14 + seconds * speed * 0.42
            + Math.sin(seconds * 0.05 + index * 2.1) * 0.01;
        const y = 0.5 + wrapSigned(baseY - 0.5 + driftY, spanY);
        const coverage = Math.max(0, Math.min(1, wanted - index));
        const bank = reuse ? (banks[index] || (banks[index] = {})) : {};
        bank.x = x;
        bank.y = y;
        bank.radius = radius;
        bank.coverage = coverage;
        bank.alpha = (0.30 + seed * 0.18) * coverage;
        // Exposed for the wrap proof: the sprite extent and the span that
        // guarantees both wrap endpoints are fully outside the viewport.
        bank.halfX = halfX;
        bank.halfY = halfY;
        bank.spanX = spanX;
        bank.spanY = spanY;
        banks[index] = bank;
    }
    return banks;
}

// Pure sampler for tests and callers that keep the result. The draw path uses
// the pooled variant below so a pan does not allocate one object per bank per
// frame.
export function fogBanks(time, count = 5, viewport = null) {
    return fillFogBanks(time, count, viewport, [], false);
}

const fogBankPool = [];

let fogSprite = null;
// Test-only seam: the sprite cache is intentionally process-wide so a real
// session builds it once. Evidence tests need a cold build even when an
// earlier test in the same process already warmed it. Nothing in the render
// path calls this.
export function resetFogSpriteCacheForTest() {
    fogSprite = null;
}
function fogSpriteFor() {
    if (fogSprite) return fogSprite;
    if (typeof document === 'undefined') return null;
    const sprite = document.createElement('canvas');
    sprite.width = 256;
    sprite.height = 256;
    const ctx = sprite.getContext('2d');
    if (!ctx) return null;
    // Four overlapping lobes make an irregular bank instead of one smooth
    // radial blur. The sprite is built once; the per-frame cost stays one
    // drawImage per bank. Dense cores are what let a low bank alpha read as
    // fog while the transparent outer lobes leave visible green gaps.
    const lobes = [
        [128, 122, 118, 0.56],
        [78, 108, 82, 0.36],
        [180, 112, 76, 0.32],
        [124, 172, 88, 0.28],
    ];
    for (const [x, y, radius, alpha] of lobes) {
        const gradient = ctx.createRadialGradient(x, y, 6, x, y, radius);
        gradient.addColorStop(0, `rgba(235,242,241,${alpha})`);
        gradient.addColorStop(0.48, `rgba(226,235,235,${alpha * 0.62})`);
        gradient.addColorStop(1, 'rgba(218,229,231,0)');
        ctx.fillStyle = gradient;
        ctx.beginPath();
        ctx.arc(x, y, radius, 0, Math.PI * 2);
        ctx.fill();
    }
    fogSprite = sprite;
    return sprite;
}

let fogVeilCache = { ctx: null, width: 0, height: 0, gradient: null };
function fogVeilFor(ctx, width, height) {
    if (fogVeilCache.ctx !== ctx || fogVeilCache.width !== width || fogVeilCache.height !== height) {
        const gradient = ctx.createRadialGradient(
            width * 0.5, height * 0.5, Math.min(width, height) * 0.08,
            width * 0.5, height * 0.5, Math.max(width, height) * 0.72,
        );
        gradient.addColorStop(0, 'rgba(220,232,231,0.008)');
        gradient.addColorStop(0.55, 'rgba(220,232,231,0.035)');
        gradient.addColorStop(1, 'rgba(220,232,231,0.11)');
        fogVeilCache = { ctx, width, height, gradient };
    }
    return fogVeilCache.gradient;
}

export function drawFogBanks(ctx, canvas, time, budget) {
    if (!ctx || !canvas || !budget?.fogBanks) return 0;
    const sprite = fogSpriteFor();
    if (!sprite) return 0;
    const width = Number(canvas.width) || 0;
    const height = Number(canvas.height) || 0;
    if (width < 2 || height < 2) return 0;
    // Reuse the five bank records every frame. The object count is bounded by
    // MAX_FOG_BANKS and the values are overwritten before use.
    const banks = fillFogBanks(time, budget.fogBanks, { width, height }, fogBankPool, true);
    ctx.save();
    // A low-contrast veil ties the local banks into one readable weather state.
    // Without it five radial sprites over bright forest read as clear weather.
    ctx.fillStyle = fogVeilFor(ctx, width, height);
    ctx.fillRect(0, 0, width, height);
    for (const bank of banks) {
        const radius = bank.radius * Math.max(width, height);
        const size = radius * 2.1;
        const x = bank.x * width;
        const y = bank.y * height;
        ctx.globalAlpha = bank.alpha;
        ctx.drawImage(sprite, x - size * 0.5, y - size * 0.5, size, size);
    }
    ctx.restore();
    diagnostics.fogBanks = banks.length;
    return banks.length;
}

// ── 1.6.7 ambient particles ────────────────────────────────────────
export function ambientKind({ seasonIndex = 1, hour = 12, weather = 'clear', snowCover = 0 } = {}) {
    const weatherName = String(weather || 'clear').toLowerCase();
    if (weatherName === 'rain' || weatherName === 'snow' || weatherName === 'storm' || weatherName === 'fog') return 'none';
    const normalizedHour = normalizeTimeOfDay(hour);
    const night = normalizedHour < 5.5 || normalizedHour >= 20.5;
    if (night) return seasonIndex === 1 ? 'firefly' : 'none';
    if (seasonIndex === 2) return 'leaf';
    if (seasonIndex === 3) return Number(snowCover) > 0.2 ? 'none' : 'frost';
    return seasonIndex === 0 ? 'pollen' : 'dust';
}

// Normalised, deterministic motes. The returned positions are stable for a
// given time and move smoothly as the clock advances.
// Every kind fades through a one-hour dawn/dusk shoulder. The kind can switch
// at 20:30/05:30 while the visible count is already zero, so pollen, dust,
// leaves and frost cannot appear or vanish as a full-strength screen of motes.
export function ambientFade({ seasonIndex = 1, hour = 12 } = {}) {
    const normalizedHour = normalizeTimeOfDay(hour);
    if (seasonIndex === 1) {
        if (normalizedHour >= 20.5 && normalizedHour < 21.5) {
            return clamp01(normalizedHour - 20.5);
        }
        if (normalizedHour >= 4.5 && normalizedHour < 5.5) {
            return clamp01(5.5 - normalizedHour);
        }
        if (normalizedHour >= 21.5 || normalizedHour < 4.5) return 1;
    }
    // Daylight particles share the same shoulders in every season. At 05:30
    // the kind flips from none to pollen/dust/frost while this count is still
    // zero, then it grows in over the next hour.
    if (normalizedHour >= 19.5 && normalizedHour <= 20.5) {
        return clamp01(20.5 - normalizedHour);
    }
    if (normalizedHour >= 5.5 && normalizedHour <= 6.5) {
        return clamp01(normalizedHour - 5.5);
    }
    // Outside the daylight window the kind is none for non-firefly seasons.
    // Report zero rather than one so a caller that forgets the kind gate still
    // cannot pop a full pollen screen on at dusk.
    if (normalizedHour > 20.5 || normalizedHour < 5.5) return 0;
    return 1;
}

export function ambientMotes(time, kind, count, wind = 1) {
    const total = Math.max(0, Math.min(MAX_AMBIENT_MOTES, Math.floor(Number(count) || 0)));
    const seconds = Math.max(0, Number(time) || 0);
    const gust = Math.max(0.2, Math.min(2.6, Number(wind) || 1));
    const motes = [];
    for (let index = 0; index < total; index++) {
        const seed = hash(index * 4.3 + 7.7);
        const seed2 = hash(index * 8.9 + 3.1);
        const float = kind === 'firefly' ? 0.018 + seed * 0.018 : kind === 'leaf' ? 0.026 + seed * 0.04 : 0.008 + seed * 0.016;
        const fall = kind === 'leaf' ? 0.018 + seed2 * 0.025 : kind === 'frost' ? 0.006 : 0.002 + seed2 * 0.006;
        const sway = Math.sin(seconds * (0.5 + seed2 * 0.7) + index * 3.1) * (kind === 'firefly' ? 0.012 : 0.02);
        motes.push({
            x: fract(seed * 5.3 + sway + seconds * (0.006 + gust * 0.018) * (kind === 'pollen' ? 1.3 : 1)),
            y: fract(seed2 * 9.7 + seconds * fall + Math.cos(seconds * 0.4 + index) * 0.006),
            size: 0.6 + seed * (kind === 'firefly' ? 1.5 : kind === 'leaf' ? 1.8 : 1.1),
            alpha: 0.32 + seed2 * 0.5,
            phase: seed * TAU,
            spin: (seed2 - 0.5) * 1.5,
            kind,
        });
    }
    return motes;
}

export function drawAmbientMotes(ctx, canvas, time, kind, count, wind = 1) {
    if (!ctx || !canvas || kind === 'none') return 0;
    const width = Number(canvas.width) || 0;
    const height = Number(canvas.height) || 0;
    if (width < 2 || height < 2) return 0;
    const motes = ambientMotes(time, kind, count, wind);
    if (!motes.length) return 0;
    const unit = Math.max(0.75, Math.min(2.2, width / 960));
    ctx.save();
    if (kind === 'firefly') ctx.globalCompositeOperation = 'lighter';
    for (const mote of motes) {
        const x = mote.x * width;
        const y = mote.y * height;
        if (kind === 'pollen') {
            ctx.fillStyle = '#f0dc9e';
            ctx.globalAlpha = mote.alpha * (0.6 + 0.4 * Math.sin(time * 0.9 + mote.phase));
            ctx.beginPath();
            ctx.arc(x, y, mote.size * unit * 0.8, 0, TAU);
            ctx.fill();
        } else if (kind === 'dust') {
            ctx.fillStyle = '#d9c493';
            ctx.globalAlpha = mote.alpha * 0.38;
            ctx.fillRect(x, y, mote.size * unit * 0.9, mote.size * unit * 0.42);
        } else if (kind === 'leaf') {
            ctx.fillStyle = mote.phase % 2 > 1 ? '#9b6038' : '#b8843e';
            ctx.globalAlpha = mote.alpha * 0.8;
            ctx.beginPath();
            ctx.ellipse(x, y, mote.size * unit * 0.9, mote.size * unit * 0.38,
                mote.phase + time * mote.spin * 0.35, 0, TAU);
            ctx.fill();
        } else if (kind === 'firefly') {
            const pulse = 0.45 + 0.55 * Math.sin(time * 1.8 + mote.phase);
            ctx.fillStyle = '#d8e58a';
            ctx.globalAlpha = mote.alpha * pulse * 0.75;
            ctx.beginPath();
            ctx.arc(x, y, mote.size * unit * 1.5, 0, TAU);
            ctx.fill();
            ctx.fillStyle = '#fff3b4';
            ctx.globalAlpha = mote.alpha * pulse;
            ctx.beginPath();
            ctx.arc(x, y, mote.size * unit * 0.55, 0, TAU);
            ctx.fill();
        } else {
            ctx.fillStyle = '#e3eef2';
            ctx.globalAlpha = mote.alpha * 0.55;
            ctx.fillRect(x, y, mote.size * unit * 0.7, mote.size * unit * 0.7);
        }
    }
    ctx.restore();
    diagnostics.ambientMotes = motes.length;
    diagnostics.ambientKind = kind;
    return motes.length;
}

// ── 1.6.6 water ────────────────────────────────────────────────────
// Live ripples over the existing derived hydrology grid. The base water wash
// remains the cached/simulation-owned layer; this pass only adds a bounded set
// of moving highlights. Ice and unexplored cells are skipped.
export function waterRippleSamples(time, {
    hydrology = null,
    cameraX = 0,
    cameraY = 0,
    zoom = 1,
    width = 0,
    height = 0,
    maxCount = 120,
    maxExamined = MAX_WATER_SCAN,
    stride = 2,
    season = null,
    light = 1,
    explored = null,
    stats = null,
} = {}) {
    if (!hydrology?.width || !hydrology?.height || width < 2 || height < 2) return [];
    const cellPx = 48 * Math.max(0.01, Number(zoom) || 1);
    const minX = Math.max(0, Math.floor(cameraX / cellPx) - 1);
    const minY = Math.max(0, Math.floor(cameraY / cellPx) - 1);
    const maxX = Math.min(hydrology.width - 1, Math.ceil((cameraX + width) / cellPx) + 1);
    const maxY = Math.min(hydrology.height - 1, Math.ceil((cameraY + height) / cellPx) + 1);
    const step = Math.max(1, Math.floor(Number(stride) || 1));
    const cap = Math.max(0, Math.min(MAX_WATER_RIPPLES, Math.floor(Number(maxCount) || 0)));
    const scanCap = Math.max(0, Math.floor(Number(maxExamined) || 0));
    const exploredMask = explored || state.explored;
    const seconds = Math.max(0, Number(time) || 0);
    const daylight = clamp01(Number(light) || 0);
    const result = [];
    let examined = 0;
    let capped = false;
    outer:
    for (let y = Math.max(0, Math.floor(minY / step) * step); y <= maxY && result.length < cap; y += step) {
        for (let x = Math.max(0, Math.floor(minX / step) * step); x <= maxX && result.length < cap; x += step) {
            if (examined >= scanCap) { capped = true; break outer; }
            examined += 1;
            if (!exploredMask?.[x]?.[y]) continue;
            const index = y * hydrology.width + x;
            const typeId = WATER_TYPE_BY_CODE[hydrology.type[index]] || 'none';
            // A floodplain is damp ground, not an open surface. Painting moving
            // arcs on it put water animation over grass in the player's view.
            if (typeId === 'none' || typeId === 'dry-channel' || typeId === 'floodplain') continue;
            // Ice does not switch the ripples off at one cover value. The
            // overlay fades out as the sheet closes (0.55 -> 0.75) so a cold
            // snap reads as water stiffening, not as a whole lake blinking.
            // Do not gate this on snow cover alone: a clear, snowless frost can
            // freeze a shallow river from water temperature before the first
            // snow settles. The cheap temperature check keeps the per-cell ice
            // model off warm water while still covering that cold-snap case.
            const waterTemperature = Number(hydrology.temperature?.[index]);
            const canCarryIce = season && (Number(season.snowCover) > 0.5
                || (Number.isFinite(waterTemperature) && waterTemperature < 0.34));
            const ice = canCarryIce ? waterIceCoverAt(hydrology, index, season) : 0;
            if (ice >= 0.75) continue;
            const iceFade = clamp01((0.75 - ice) / 0.2);
            const seed = hash(x * 734.3 + y * 911.7);
            if (seed < 0.3) continue;
            const px = x * cellPx - cameraX + cellPx * (0.25 + seed * 0.5);
            const py = y * cellPx - cameraY + cellPx * (0.25 + hash(seed * 41.3) * 0.5);
            if (px < -cellPx || py < -cellPx || px > width + cellPx || py > height + cellPx) continue;
            const pulse = 0.5 + 0.5 * Math.sin(seconds * 1.35 + seed * TAU + x * 0.23 + y * 0.17);
            result.push({
                x: px,
                y: py,
                radius: cellPx * (0.13 + pulse * 0.11 + seed * 0.06),
                alpha: (0.07 + pulse * 0.12) * (0.32 + daylight * 0.68) * iceFade,
                sweep: (seed > 0.5 ? 1 : -1) * (0.45 + pulse * 0.35),
                // The arc turns with the clock instead of breathing in place.
                // The phase is a pure function of the cell, so two samples at
                // the same time stay byte-identical and the proof can hash it.
                phase: seed * TAU + x * 0.11 + y * 0.07,
            });
        }
    }
    if (stats) {
        stats.examined = examined;
        stats.capped = capped;
    }
    return result;
}

export function drawWaterMotion(ctx, canvas, camera, zoom, time, budget) {
    if (!ctx || !canvas || !state.hydrology) return 0;
    // A ripple arc is close-reading detail. At coast and river zoom the same
    // pale arc lands on a regular hydrology sample grid and reads as a glyph
    // lattice, so keep the far water surface open.
    if (!waterDetailVisibleAt(zoom, state.renderScale)) return 0;
    const season = seasonalState(state.dayOfYear, state.worldOptions?.climate || 'temperate');
    const light = frameLight
        ? frameLight.daylight
        : daylightState(state.timeOfDay, seasonNameFor(state.seasonIndex)).daylight;
    const samples = waterRippleSamples(time, {
        hydrology: state.hydrology,
        cameraX: Number(camera?.x) || 0,
        cameraY: Number(camera?.y) || 0,
        zoom,
        width: Number(canvas.width) || 0,
        height: Number(canvas.height) || 0,
        maxCount: budget?.waterCount ?? 120,
        maxExamined: budget?.waterScan ?? MAX_WATER_SCAN,
        stride: budget?.waterStride ?? 2,
        season,
        light,
        explored: state.explored,
    });
    if (!samples.length) return 0;
    ctx.save();
    ctx.lineCap = 'round';
    for (const sample of samples) {
        ctx.globalAlpha = Math.max(0.025, Math.min(0.24, sample.alpha));
        ctx.strokeStyle = 'rgba(211,239,241,0.95)';
        ctx.lineWidth = Math.max(0.7, Math.min(2.2, (budget?.zoom || zoom) * 0.45));
        ctx.beginPath();
        // A slow rotation makes the highlight read as moving water rather than
        // a field of static ticks. The arc keeps its authored span and only its
        // start angle advances.
        const start = (Number(time) || 0) * 0.35 + (sample.phase || 0);
        // A negative sweep reverses the playhead; pass anticlockwise so the
        // highlight keeps its short authored span instead of drawing the long
        // way round the circle.
        ctx.arc(sample.x, sample.y, sample.radius, start,
            start + Math.PI * 0.78 * sample.sweep, sample.sweep < 0);
        ctx.stroke();
    }
    ctx.restore();
    diagnostics.waterRipples = samples.length;
    return samples.length;
}

// ── 1.6.3 night windows ────────────────────────────────────────────
let nightGlowSprite = null;
function nightGlowSpriteFor() {
    if (nightGlowSprite) return nightGlowSprite;
    if (typeof document === 'undefined') return null;
    const sprite = document.createElement('canvas');
    sprite.width = 64;
    sprite.height = 64;
    const ctx = sprite.getContext('2d');
    if (!ctx) return null;
    const gradient = ctx.createRadialGradient(32, 32, 1, 32, 32, 31);
    gradient.addColorStop(0, 'rgba(255,227,142,0.95)');
    gradient.addColorStop(0.3, 'rgba(255,203,99,0.42)');
    gradient.addColorStop(1, 'rgba(255,178,52,0)');
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, 64, 64);
    nightGlowSprite = sprite;
    return sprite;
}

export function drawNightLights(ctx, canvas, camera, zoom, budget, entities = null) {
    if (!ctx || !canvas) return 0;
    const season = frameSeason ?? seasonNameFor(state.seasonIndex);
    const phase = framePhase ?? seasonPhase(state.dayOfYear, state.seasonIndex);
    const factor = nightLightFactor(state.timeOfDay, season, phase, frameLight);
    if (factor <= 0.02) return 0;
    const sprite = nightGlowSpriteFor();
    if (!sprite) return 0;
    const width = Number(canvas.width) || 0;
    const height = Number(canvas.height) || 0;
    const cellPx = 48 * Math.max(0.01, Number(zoom) || 1);
    const camX = Number(camera?.x) || 0;
    const camY = Number(camera?.y) || 0;
    const cap = Math.max(0, Math.min(MAX_NIGHT_LIGHTS, Math.floor(Number(budget?.nightLightCount) || 0)));
    const glowRadius = cellPx * (0.34 + (budget?.closeness || 0) * 0.26);
    let drawn = 0;
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    for (const entity of entities || state.entities || []) {
        if (drawn >= cap) break;
        if (entity?.dead || typeof entity.isBuilding !== 'function' || !entity.isBuilding()) continue;
        const x = Number(entity.x), y = Number(entity.y);
        if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
        const tx = Math.floor(x), ty = Math.floor(y);
        if (!state.explored?.[tx]?.[ty]) continue;
        const px = x * cellPx - camX + cellPx / 2;
        const py = y * cellPx - camY + cellPx / 2;
        if (px < -cellPx || py < -cellPx || px > width + cellPx || py > height + cellPx) continue;
        const seed = Number(entity.id) || tx * 17 + ty;
        const size = glowRadius * (1.7 + (seed % 7) * 0.08);
        ctx.globalAlpha = 0.18 * factor;
        ctx.drawImage(sprite, px - size * 0.5, py - size * 0.5, size, size);
        // Two warm panes, not a second building: the authored sprite stays
        // intact and the window glow sits over its roof. The panes fade in
        // continuously instead of appearing at one zoom threshold.
        const paneFade = clamp01((cellPx - 8) / 20);
        if (paneFade > 0.01) {
            // Anchor the panes on the roof rather than the building centre: at
            // interior zoom the centre is the floor, which made the light read
            // as two lamps lying on the boards instead of windows.
            const paneY = py - cellPx * 0.2;
            ctx.globalAlpha = 0.7 * factor * paneFade;
            ctx.fillStyle = '#ffd27a';
            const w = Math.max(1.2, cellPx * 0.055);
            const h = Math.max(1.2, cellPx * 0.07);
            ctx.fillRect(px - cellPx * 0.14, paneY, w, h);
            ctx.fillRect(px + cellPx * 0.07, paneY, w, h);
            if (seed % 3 === 0) {
                ctx.globalAlpha = 0.55 * factor * paneFade;
                ctx.fillRect(px + cellPx * 0.02, paneY - cellPx * 0.14, w * 1.2, h);
            }
        }
        drawn += 1;
    }
    ctx.restore();
    diagnostics.nightLights = drawn;
    return drawn;
}

// ── 1.6.5 wind direction for motes and undergrowth ─────────────────
export function opticalWindMultiplier(weather = 'clear') {
    return windMultiplierFor(weather);
}
