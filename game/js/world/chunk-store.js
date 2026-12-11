// ═══════════════════════════════════════════════════════════════
//  FRONTIER CHUNK STORE — baked ground outside the founded realm
//
//  Both tiers bake at two samples per tile and keep only a finished
//  canvas; the near/far split is a cache-residency policy, not a quality
//  drop. Eviction is LRU with a visible set protected, so a long walk
//  cannot grow memory without bound.
// ═══════════════════════════════════════════════════════════════

import { CELL } from '../core/config.js';
import { state } from '../core/state.js';
import { terrainColor, classifyTerrain } from './terrain-model.js';
import { BIOME_MAP_ORDER, BIOME_TINT_COLORS, BIOME_WATER_TINT_COLORS } from './biome-generation.js';
import { BIOME_GROUND_GRAIN, BIOME_IDENTITY } from './biome-generation-data.js';
import { seasonalState } from './season.js';
import { FRONTIER_CHUNK, frontierChunkKey, frontierHash, frontierInLegacy,
    frontierExploredAt, sampleFrontier, frontierStats,
} from './frontier.js';
import { GEOGRAPHY_RARE_CELL, RARE_SURFACE_TINTS, rareRegionForCell } from './geography.js';
import { clampChunkCoordinate, isChunkCoordinate, tileToChunk } from './coordinates.js';

export const FRONTIER_NEAR_SAMPLES = 2;
// Landscape chunks are sampled once per tile. The canvas is still 32 x 32
// ground samples, but half the field evaluations: at the 4x low-end profile a
// two-sample far bake crossed the long-task budget during a pan, while the
// one-sample face keeps the same global field, hillshade and smooth coast.
// Every chunk at district distance and closer uses the full two-sample tier.
export const FRONTIER_FAR_SAMPLES = 1;
export const FRONTIER_NEAR_LIMIT = 48;
export const FRONTIER_FAR_LIMIT = 180;
export const FRONTIER_TOTAL_LIMIT = 210;
export const FRONTIER_NEAR_ZOOM = 0.34;
// A tier change never snaps. The finer bake fades in over the coarser canvas
// for this window, so a wheel crossing the threshold reads as a focus change,
// not as a resolution switch.
const FRONTIER_TIER_FADE_MS = 420;

const BIOME_INDEX = new Map(BIOME_MAP_ORDER.map((biome, index) => [biome, index]));
const rgbTriplet = hex => [
    parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16)
];
// The same identity faces the founded realm's low-resolution wash uses. The
// frontier bake has no world-sized wash canvas, so it applies the face per
// pixel while it already walks the field.
const BIOME_SEASON_RGB = Object.freeze(Object.fromEntries(Object.entries(BIOME_IDENTITY).map(([key, identity]) => [
    key, identity.seasons.map(face => Object.freeze({
        base: rgbTriplet(face.base), accent: rgbTriplet(face.accent)
    }))
])));

function readingDay() {
    return Number.isFinite(Number(state.dayOfYear))
        ? Number(state.dayOfYear)
        : (Number(state.seasonIndex) || 0) * 100;
}

function currentSeasonKey() {
    const climate = state.worldOptions?.climate || 'temperate';
    const day = readingDay();
    // Match the Canvas detail layer's forty-day seasonal bucket. A chunk is
    // cheap enough to re-bake, but a shorter bucket would sweep a 180-chunk
    // far set every few days; the authored face changes too slowly for that.
    return Math.floor(day / 40) + '|' + climate;
}
const chunks = new Map();
let frame = 0;
let bakedThisFrame = 0;
let lastDrawMs = 0;
let peakChunks = 0;

const clamp = (value, min, max) => value < min ? min : value > max ? max : value;

export function frontierChunkTierForZoom(zoom) {
    return Number(zoom) >= FRONTIER_NEAR_ZOOM ? 'near' : 'far';
}

export function frontierTierSamples(tier) {
    return tier === 'near' ? FRONTIER_NEAR_SAMPLES : FRONTIER_FAR_SAMPLES;
}

export function frontierChunkRangeForView(camX, camY, width, height, zoom) {
    const cellPx = CELL * Number(zoom);
    if (!(cellPx > 0)) return { x0: 0, y0: 0, x1: -1, y1: -1 };
    const left = Math.floor(Number(camX) / cellPx);
    const top = Math.floor(Number(camY) / cellPx);
    const right = Math.ceil((Number(camX) + Number(width)) / cellPx);
    const bottom = Math.ceil((Number(camY) + Number(height)) / cellPx);
    return {
        x0: clampChunkCoordinate(Math.floor(left / FRONTIER_CHUNK) - 1),
        y0: clampChunkCoordinate(Math.floor(top / FRONTIER_CHUNK) - 1),
        x1: clampChunkCoordinate(Math.floor(right / FRONTIER_CHUNK) + 1),
        y1: clampChunkCoordinate(Math.floor(bottom / FRONTIER_CHUNK) + 1),
    };
}

function biomeTint(h, m, t, sea, index) {
    const tint = h < sea
        ? BIOME_WATER_TINT_COLORS[index] || BIOME_WATER_TINT_COLORS[0]
        : BIOME_TINT_COLORS[index] || BIOME_TINT_COLORS[0];
    return tint;
}

function bakeChunk(cx, cy, tier) {
    const started = performance.now();
    const samples = frontierTierSamples(tier);
    const size = FRONTIER_CHUNK * samples;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) return null;
    const image = ctx.createImageData(size, size);
    const data = image.data;
    const seed = Number(state.worldSeed) || 1;
    const sea = Number(state.seaLevel) || 0.33;
    const climate = state.worldOptions?.climate || 'temperate';
    const highRelief = climate === 'mountain' || climate === 'volcanic';
    const season = seasonalState(readingDay(), climate);
    const snow = season.snowCover;
    const turn = season.foliageTurn;
    const seasonStrength = Math.max(0.08,
        Math.min(0.44, snow * 0.32 + turn * 0.50 + (season.season === 3 ? 0.04 : 0)));
    const seasonKey = currentSeasonKey();

    // One sample per grid point, including a one-sample apron on every side.
    // The west and north apron feeds the hillshade; the east and south apron
    // keeps the biome blend and the last pixel equal to the neighbour's first
    // pixel. Sampling outside the chunk is still one global field evaluation,
    // so a chunk edge cannot have its own light or colour rule.
    const gridW = size + 2;
    const heights = new Float32Array(gridW * gridW);
    const moistures = new Float32Array(gridW * gridW);
    const temperatures = new Float32Array(gridW * gridW);
    const biomes = new Uint8Array(gridW * gridW);
    for (let gy = 0; gy < gridW; gy++) {
        for (let gx = 0; gx < gridW; gx++) {
            const wx = cx * FRONTIER_CHUNK + (gx - 1) / samples;
            const wy = cy * FRONTIER_CHUNK + (gy - 1) / samples;
            const sample = sampleFrontier(wx, wy);
            const index = gy * gridW + gx;
            heights[index] = sample.h;
            moistures[index] = sample.m;
            temperatures[index] = sample.t;
            biomes[index] = BIOME_INDEX.get(sample.biome) ?? 0;
        }
    }

    for (let py = 0; py < size; py++) {
        for (let px = 0; px < size; px++) {
            const at = (py + 1) * gridW + (px + 1);
            const h = heights[at];
            const m = moistures[at];
            const t = temperatures[at];
            const wx = cx * FRONTIER_CHUNK + (px + 0.5) / samples;
            const wy = cy * FRONTIER_CHUNK + (py + 0.5) / samples;
            // The apron makes the same two-neighbour hillshade available on
            // every pixel, including the first row and column of a chunk. The
            // far tier has one sample per tile, so its slope is a one-tile
            // difference; a softer multiplier keeps that relief readable
            // without turning grain into noise.
            const farTier = samples <= 1;
            const slope = h - (heights[at - 1] + heights[at - gridW]) * 0.5;
            const hillshade = clamp(
                slope * (highRelief ? (farTier ? 3200 : 5600) : (farTier ? 2200 : 2400)),
                highRelief ? -52 : (farTier ? -38 : -30),
                highRelief ? 58 : (farTier ? 40 : 32),
            );
            const color = terrainColor(h, m, t, wx, wy, climate, sea, hillshade, seed);
            const index = biomes[at];
            // The founded rectangle blends its coarse biome field bilinearly.
            // A flat per-cell tint here would leave a checker of biome squares
            // on the frontier, visible next to the smooth legacy edge. The four
            // grid samples are already in hand, so this costs four lookups and
            // no extra field evaluation.
            const t00 = biomeTint(h, m, t, sea, index);
            const t10 = biomeTint(h, m, t, sea, biomes[at + 1]);
            const t01 = biomeTint(h, m, t, sea, biomes[at + gridW]);
            const t11 = biomeTint(h, m, t, sea, biomes[at + gridW + 1]);
            const tintR = (t00[0] + t10[0] + t01[0] + t11[0]) * 0.25;
            const tintG = (t00[1] + t10[1] + t01[1] + t11[1]) * 0.25;
            const tintB = (t00[2] + t10[2] + t01[2] + t11[2]) * 0.25;
            const wash = h < sea ? 0.11 : 0.155;
            // Per-biome grain is the legacy ground texture: sand, scree, peat
            // and leaf litter each get their own surface amplitude.
            const biomeName = BIOME_MAP_ORDER[index] || 'meadow';
            const grainAmp = h < sea ? 2.04 : (BIOME_GROUND_GRAIN[biomeName] || 0.04) * 170;
            const grain = (frontierHash(seed + 251, px + cx * size, py + cy * size) - 0.5) * grainAmp;
            let red = color[0] * (1 - wash) + tintR * wash + grain;
            let green = color[1] * (1 - wash) + tintG * wash + grain;
            let blue = color[2] * (1 - wash) + tintB * wash + grain;
            // The founded realm draws one low-resolution seasonal wash over its
            // bake. Without the same wash the frontier stayed green under the
            // first snow and read as a summer island at the edge. Apply the
            // identical face formula here, per pixel and per biome.
            const face = BIOME_SEASON_RGB[biomeName]?.[season.season]
                || BIOME_SEASON_RGB.meadow?.[season.season];
            if (face) {
                const altitude = clamp((h - sea - 0.03) * 7, 0, 1);
                const drift = snow > 0.02
                    ? 0.62 + 0.38 * (0.5 + 0.5 * Math.sin(wx * 0.024 + wy * 0.018))
                    : 1;
                const amount = seasonStrength * drift * (snow > 0.02 ? 0.62 + altitude * 0.62 : 1);
                const alpha = Math.min(0.36, amount);
                const accentMix = 0.16 + altitude * 0.24 + snow * 0.2;
                const faceR = face.base[0] * (1 - accentMix) + face.accent[0] * accentMix;
                const faceG = face.base[1] * (1 - accentMix) + face.accent[1] * accentMix;
                const faceB = face.base[2] * (1 - accentMix) + face.accent[2] * accentMix;
                red = red * (1 - alpha) + faceR * alpha;
                green = green * (1 - alpha) + faceG * alpha;
                blue = blue * (1 - alpha) + faceB * alpha;
            }
            // At landscape distance the atlas reads by contours. The legacy
            // plate supplies them inside the founded map; the frontier bake
            // needs the same ink on its rock and snow belts, otherwise a
            // massif is one pale sheet. This uses the apron heights already in
            // hand and runs only on the far tier.
            if (farTier && h > sea + 0.08) {
                const band = Math.floor((h - sea) * 24);
                const bandL = Math.floor((heights[at - 1] - sea) * 24);
                const bandU = Math.floor((heights[at - gridW] - sea) * 24);
                if (band !== bandL || band !== bandU) {
                    red = red * 0.78 + 64 * 0.22;
                    green = green * 0.78 + 58 * 0.22;
                    blue = blue * 0.78 + 44 * 0.22;
                }
            }
            const i = (py * size + px) * 4;
            data[i] = clamp(red, 0, 255);
            data[i + 1] = clamp(green, 0, 255);
            data[i + 2] = clamp(blue, 0, 255);
            data[i + 3] = 255;
        }
    }
    ctx.putImageData(image, 0, 0);
    // Vegetation is not stamped here. The authored decoration pass draws the
    // same stands, understorey, rocks and shore props outside the rectangle,
    // so a baked blob layer would only add a second, different canopy.

    return {
        key: frontierChunkKey(cx, cy),
        cx, cy, tier, seasonKey,
        canvas,
        fog: null,
        fogRevision: -1,
        full: false,
        lastUsed: frame,
        ms: Math.round((performance.now() - started) * 10) / 10,
        samples: size,
    };
}

function pruneChunks(protect) {
    const near = [];
    const far = [];
    for (const chunk of chunks.values()) {
        if (protect.has(chunk.key)) continue;
        (chunk.tier === 'near' ? near : far).push(chunk);
    }
    near.sort((a, b) => a.lastUsed - b.lastUsed);
    far.sort((a, b) => a.lastUsed - b.lastUsed);
    while (near.length > FRONTIER_NEAR_LIMIT) {
        const chunk = near.shift();
        chunks.delete(chunk.key);
        state.frontierEvictions = (Number(state.frontierEvictions) || 0) + 1;
    }
    while (far.length > FRONTIER_FAR_LIMIT) {
        const chunk = far.shift();
        chunks.delete(chunk.key);
        state.frontierEvictions = (Number(state.frontierEvictions) || 0) + 1;
    }
    if (chunks.size > FRONTIER_TOTAL_LIMIT) {
        const all = [...chunks.values()].filter(chunk => !protect.has(chunk.key))
            .sort((a, b) => a.lastUsed - b.lastUsed);
        while (chunks.size > FRONTIER_TOTAL_LIMIT && all.length) {
            const chunk = all.shift();
            chunks.delete(chunk.key);
            state.frontierEvictions = (Number(state.frontierEvictions) || 0) + 1;
        }
    }
}

function ensureChunk(cx, cy, tier, { allowBake = true } = {}) {
    if (!isChunkCoordinate(cx, cy)) return null;
    const key = frontierChunkKey(cx, cy);
    const existing = chunks.get(key);
    const seasonKey = currentSeasonKey();
    if (existing && existing.tier === tier && existing.seasonKey === seasonKey) {
        existing.lastUsed = frame;
        return existing;
    }
    // Zooming out keeps the finer canvas that is already resident instead of
    // throwing it away for a coarser bake. Zooming in bakes the finer tier and
    // crossfades it over the old canvas below. A stale seasonal face is the
    // one exception: the visible canvas must follow the calendar.
    if (existing && tier === 'far' && existing.seasonKey === seasonKey) {
        existing.lastUsed = frame;
        return existing;
    }
    if (!allowBake || bakedThisFrame >= 1) return existing || null;
    bakedThisFrame += 1;
    const bakeTier = existing && tier === 'far' ? existing.tier : tier;
    const next = bakeChunk(cx, cy, bakeTier);
    if (!next) return existing || null;
    if (existing?.canvas) {
        next.previousCanvas = existing.canvas;
        next.fadeStart = performance.now();
    }
    chunks.set(key, next);
    peakChunks = Math.max(peakChunks, chunks.size);
    state.frontierBakes = (Number(state.frontierBakes) || 0) + 1;
    state.frontierLastBakeMs = next.ms;
    state.frontierBakeMsTotal = (Number(state.frontierBakeMsTotal) || 0) + next.ms;
    pruneChunks(new Set());
    return next;
}

function chunkFullyInLegacy(cx, cy) {
    const W = Math.max(1, Number(state.worldW) || 1);
    const H = Math.max(1, Number(state.worldH) || 1);
    return cx >= 0 && cy >= 0
        && (cx + 1) * FRONTIER_CHUNK <= W
        && (cy + 1) * FRONTIER_CHUNK <= H;
}

export function prefetchFrontierChunks(tx, ty, zoom, radius = 1) {
    if (!state.frontier?.enabled) return 0;
    const tier = frontierChunkTierForZoom(zoom);
    const cx = tileToChunk(tx) ?? 0;
    const cy = tileToChunk(ty) ?? 0;
    for (let dy = -radius; dy <= radius; dy++) {
        for (let dx = -radius; dx <= radius; dx++) {
            if (chunkFullyInLegacy(cx + dx, cy + dy)) continue;
            if (ensureChunk(cx + dx, cy + dy, tier)) continue;
            return 0;
        }
    }
    return 1;
}

function chunkFog(chunk) {
    const revision = Number(state.frontier?.revision) || 0;
    if (chunk.fogRevision === revision) return chunk.fog;
    chunk.fogRevision = revision;
    const size = 32;
    let anyHidden = false;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    const image = ctx.createImageData(size, size);
    for (let y = 0; y < size; y++) {
        for (let x = 0; x < size; x++) {
            const tx = chunk.cx * FRONTIER_CHUNK + x;
            const ty = chunk.cy * FRONTIER_CHUNK + y;
            if (frontierExploredAt(tx, ty)) continue;
            const i = (y * size + x) * 4;
            image.data[i] = 8;
            image.data[i + 1] = 10;
            image.data[i + 2] = 8;
            image.data[i + 3] = 235;
            anyHidden = true;
        }
    }
    ctx.putImageData(image, 0, 0);
    chunk.fog = anyHidden ? canvas : null;
    chunk.full = !anyHidden;
    return chunk.fog;
}

function drawChunkFog(ctx, chunk, dx, dy, cellPx) {
    if (chunk.full) return;
    const fog = chunkFog(chunk);
    if (!fog) return;
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(fog, dx, dy, FRONTIER_CHUNK * cellPx, FRONTIER_CHUNK * cellPx);
}

/**
 * Re-assert the frontier exploration mask above the authored canopy. The
 * ground pass already paints fog under the trees; without this second pass a
 * crown rooted on an explored edge tile would overhang the neighbouring
 * unexplored tile. That is exactly how legacy fog sits above its trees.
 */
export function drawFrontierFog(ctx, zoom, cam, canvas) {
    if (!state.frontier?.enabled) return false;
    const cellPx = CELL * Number(zoom);
    if (!(cellPx > 0)) return false;
    const viewportW = Number(canvas.width) || 1;
    const viewportH = Number(canvas.height) || 1;
    const W = Number(state.worldW) || 1;
    const H = Number(state.worldH) || 1;
    const legacyScreenX = -Number(cam.x) || 0;
    const legacyScreenY = -Number(cam.y) || 0;
    if (legacyScreenX <= 0 && legacyScreenY <= 0
        && legacyScreenX + W * cellPx >= viewportW
        && legacyScreenY + H * cellPx >= viewportH) {
        return false;
    }
    const range = frontierChunkRangeForView(cam.x, cam.y, viewportW, viewportH, zoom);
    // At a far coordinate the legacy rectangle is millions of pixels offscreen.
    // Building an even-odd clip with those huge values is unnecessary and can
    // lose precision; only clip when the exact founding rectangle is visible.
    const clipLegacy = legacyScreenX < viewportW && legacyScreenX + W * cellPx > 0
        && legacyScreenY < viewportH && legacyScreenY + H * cellPx > 0;
    let drawn = false;
    if (clipLegacy) {
        ctx.save();
        ctx.beginPath();
        ctx.rect(0, 0, viewportW, viewportH);
        ctx.rect(legacyScreenX, legacyScreenY, W * cellPx, H * cellPx);
        ctx.clip('evenodd');
    }
    for (let cy = range.y0; cy <= range.y1; cy++) {
        for (let cx = range.x0; cx <= range.x1; cx++) {
            if (chunkFullyInLegacy(cx, cy)) continue;
            const chunk = chunks.get(frontierChunkKey(cx, cy));
            if (!chunk || chunk.full) continue;
            const dx = cx * FRONTIER_CHUNK * cellPx - cam.x;
            const dy = cy * FRONTIER_CHUNK * cellPx - cam.y;
            drawChunkFog(ctx, chunk, dx, dy, cellPx);
            drawn = true;
        }
    }
    if (clipLegacy) ctx.restore();
    return drawn;
}

/**
 * Draw the outside ground on top of the legacy bake and clip the legacy
 * rectangle out. The founded realm therefore keeps its exact pixels, and the
 * new chunks own only the land beyond it.
 */
export function drawFrontierGround(ctx, zoom, cam, canvas, quality = 'high', options = {}) {
    if (!state.frontier?.enabled) return false;
    const started = performance.now();
    const cellPx = CELL * Number(zoom);
    if (!(cellPx > 0)) return false;
    const W = Number(state.worldW) || 1;
    const H = Number(state.worldH) || 1;
    const legacyScreenX = -Number(cam.x) || 0;
    const legacyScreenY = -Number(cam.y) || 0;
    const legacyScreenW = W * cellPx;
    const legacyScreenH = H * cellPx;
    const viewportW = Number(canvas.width) || 1;
    const viewportH = Number(canvas.height) || 1;
    if (legacyScreenX <= 0 && legacyScreenY <= 0
        && legacyScreenX + legacyScreenW >= viewportW
        && legacyScreenY + legacyScreenH >= viewportH) {
        return false;
    }

    const tier = frontierChunkTierForZoom(zoom);
    const range = frontierChunkRangeForView(cam.x, cam.y, viewportW, viewportH, zoom);
    // Pick one missing chunk near the camera and bake it before the visible
    // loop. One bake per frame keeps a long pan below the long-task budget.
    const centreX = (Number(cam.x) || 0) + viewportW / 2;
    const centreY = (Number(cam.y) || 0) + viewportH / 2;
    const centreTileX = centreX / cellPx;
    const centreTileY = centreY / cellPx;
    prefetchFrontierChunks(centreTileX, centreTileY, zoom, 0);

    const protect = new Set();
    const clipLegacy = legacyScreenX < viewportW && legacyScreenX + legacyScreenW > 0
        && legacyScreenY < viewportH && legacyScreenY + legacyScreenH > 0;
    if (clipLegacy) {
        ctx.save();
        ctx.beginPath();
        ctx.rect(0, 0, viewportW, viewportH);
        ctx.rect(legacyScreenX, legacyScreenY, legacyScreenW, legacyScreenH);
        ctx.clip('evenodd');
    }
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = quality;
    for (let cy = range.y0; cy <= range.y1; cy++) {
        for (let cx = range.x0; cx <= range.x1; cx++) {
            if (chunkFullyInLegacy(cx, cy)) continue;
            const key = frontierChunkKey(cx, cy);
            const drawn = chunks.get(key);
            if (drawn) protect.add(key);
            const chunk = ensureChunk(cx, cy, tier);
            if (!chunk) continue;
            protect.add(key);
            chunk.lastUsed = frame;
            const dx = cx * FRONTIER_CHUNK * cellPx - cam.x;
            const dy = cy * FRONTIER_CHUNK * cellPx - cam.y;
            const age = performance.now() - (Number(chunk.fadeStart) || 0);
            if (chunk.previousCanvas && age >= FRONTIER_TIER_FADE_MS) {
                chunk.previousCanvas = null;
                chunk.fadeStart = 0;
            }
            const fade = chunk.previousCanvas
                ? Math.max(0, Math.min(1, age / FRONTIER_TIER_FADE_MS))
                : 1;
            if (fade < 1) {
                ctx.drawImage(chunk.previousCanvas, dx, dy, FRONTIER_CHUNK * cellPx, FRONTIER_CHUNK * cellPx);
            }
            if (fade > 0) {
                ctx.globalAlpha = fade;
                ctx.drawImage(chunk.canvas, dx, dy, FRONTIER_CHUNK * cellPx, FRONTIER_CHUNK * cellPx);
                ctx.globalAlpha = 1;
            }
            // The terrain pass draws the exploration mask once after the
            // authored canopy; a caller that owns that ordering can skip this
            // under-layer copy. Double fog darkened the frontier boundary.
            if (options.fog !== false) drawChunkFog(ctx, chunk, dx, dy, cellPx);
        }
    }
    if (clipLegacy) ctx.restore();
    pruneChunks(protect);
    frame += 1;
    bakedThisFrame = 0;
    lastDrawMs = performance.now() - started;
    state.frontierDrawMs = Math.round(lastDrawMs * 10) / 10;
    state.frontierStats = frontierChunkStats();
    return true;
}

/**
 * A rare region's face, drawn above the authored canopy but below the fog. The
 * radial accent follows the same strength plateau as the terrain field, so it
 * has no boundary of its own. Keeping it out of the chunk bake lets it cover
 * trees and shore props consistently and lets it change without a re-bake.
 */
export function drawFrontierRareAccents(ctx, zoom, cam, canvas) {
    if (!state.frontier?.enabled) return false;
    const cellPx = CELL * Number(zoom);
    if (!(cellPx > 0)) return false;
    const viewportW = Number(canvas.width) || 1;
    const viewportH = Number(canvas.height) || 1;
    const seed = Number(state.worldSeed) || 1;
    const margin = 112;
    const firstX = Math.floor((Number(cam.x) / cellPx - margin) / GEOGRAPHY_RARE_CELL);
    const lastX = Math.floor(((Number(cam.x) + viewportW) / cellPx + margin) / GEOGRAPHY_RARE_CELL);
    const firstY = Math.floor((Number(cam.y) / cellPx - margin) / GEOGRAPHY_RARE_CELL);
    const lastY = Math.floor(((Number(cam.y) + viewportH) / cellPx + margin) / GEOGRAPHY_RARE_CELL);
    const legacyScreenX = -Number(cam.x) || 0;
    const legacyScreenY = -Number(cam.y) || 0;
    const legacyScreenW = (Number(state.worldW) || 1) * cellPx;
    const legacyScreenH = (Number(state.worldH) || 1) * cellPx;
    const clipLegacy = legacyScreenX < viewportW && legacyScreenX + legacyScreenW > 0
        && legacyScreenY < viewportH && legacyScreenY + legacyScreenH > 0;
    let drawn = false;
    ctx.save();
    // A previous overlay may leave a blend mode or filter behind. `color`
    // recolours the finished ground while keeping its hillshade, so a wonder
    // remains a lit landform rather than a flat disc. Older canvases fall back
    // to ordinary pigment.
    ctx.globalCompositeOperation = 'color';
    const colourBlend = ctx.globalCompositeOperation === 'color';
    if (!colourBlend) ctx.globalCompositeOperation = 'source-over';
    ctx.filter = 'none';
    ctx.globalAlpha = 1;
    const accentAlpha = colourBlend ? 0.78 : 0.42;
    if (clipLegacy) {
        ctx.beginPath();
        ctx.rect(0, 0, viewportW, viewportH);
        ctx.rect(legacyScreenX, legacyScreenY, legacyScreenW, legacyScreenH);
        ctx.clip('evenodd');
    }
    for (let cy = firstY; cy <= lastY; cy++) {
        for (let cx = firstX; cx <= lastX; cx++) {
            const region = rareRegionForCell(cx, cy, { seed });
            if (!region) continue;
            const tint = RARE_SURFACE_TINTS[region.id];
            if (!tint) continue;
            const x = region.x * cellPx - Number(cam.x);
            const y = region.y * cellPx - Number(cam.y);
            const radius = region.radius * cellPx;
            if (x + radius < 0 || y + radius < 0 || x - radius > viewportW || y - radius > viewportH) continue;
            const gradient = ctx.createRadialGradient(x, y, 0, x, y, radius);
            gradient.addColorStop(0, `rgba(${tint[0]},${tint[1]},${tint[2]},${accentAlpha})`);
            gradient.addColorStop(0.28, `rgba(${tint[0]},${tint[1]},${tint[2]},${accentAlpha})`);
            gradient.addColorStop(0.72, `rgba(${tint[0]},${tint[1]},${tint[2]},${accentAlpha * 0.34})`);
            gradient.addColorStop(1, `rgba(${tint[0]},${tint[1]},${tint[2]},0)`);
            ctx.fillStyle = gradient;
            ctx.fillRect(x - radius, y - radius, radius * 2, radius * 2);
            drawn = true;
        }
    }
    ctx.restore();
    return drawn;
}

export function frontierChunkStats() {
    let near = 0, far = 0;
    for (const chunk of chunks.values()) {
        if (chunk.tier === 'near') near++;
        else far++;
    }
    return {
        near, far, total: chunks.size, peak: peakChunks,
        bakes: Number(state.frontierBakes) || 0,
        evictions: Number(state.frontierEvictions) || 0,
        lastBakeMs: Number(state.frontierLastBakeMs) || 0,
        averageBakeMs: state.frontierBakes
            ? Math.round((Number(state.frontierBakeMsTotal) || 0) / state.frontierBakes * 10) / 10 : 0,
        lastDrawMs: Math.round(lastDrawMs * 10) / 10,
    };
}

export function resetFrontierChunks() {
    chunks.clear();
    frame = 0;
    bakedThisFrame = 0;
    peakChunks = 0;
    lastDrawMs = 0;
    state.frontierBakes = 0;
    state.frontierBakeMsTotal = 0;
    state.frontierLastBakeMs = 0;
    state.frontierEvictions = 0;
    state.frontierDrawMs = 0;
    state.frontierStats = frontierChunkStats();
}

// Pure diagnostics for the browser proof and the save reader.
export function frontierWorldSnapshot() {
    return { ...frontierStats(), chunks: frontierChunkStats() };
}
