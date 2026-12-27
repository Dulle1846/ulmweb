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
import { isLowEndPan, isLowEndRenderProfile } from '../presentation/weak-pan.js';
import { clampChunkCoordinate, isChunkCoordinate, tileToChunk } from './coordinates.js';
import { createLandscapeCellGrid, landscapeIndexFromCellGrid, LANDSCAPE_TINT_FLAT, landscapeVarietyAt, regionKeyForTile } from './world-content.js';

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
const frontierGroundProtect = new Set();
let frame = 0;
let bakedThisFrame = 0;
let chunkObserver = null;
let retentionProvider = null;
let prefetchProvider = null;
const FRONTIER_REVEAL_FADE_MS = 220;

// The streaming lifecycle observes the render cache. It never owns a canvas
// and this module never owns lifecycle policy: one callback boundary keeps
// the two clocks and two caches from drifting into duplicate state.
export function setFrontierChunkObserver(observer = null) {
    chunkObserver = observer && typeof observer === 'object' ? observer : null;
}

export function setFrontierRetentionProvider(provider = null) {
    retentionProvider = typeof provider === 'function' ? provider : null;
}

// The execution loop hands the store a live plan getter. Reading the throttled
// state.chunkStreaming snapshot lagged behind fast panning and zoom changes;
// this provider always returns the plan built from the current frame input.
export function setFrontierPrefetchProvider(provider = null) {
    prefetchProvider = typeof provider === 'function' ? provider : null;
}

export function liveFrontierPrefetchPlan() {
    if (prefetchProvider) {
        try {
            const plan = prefetchProvider();
            if (Array.isArray(plan)) return plan;
        } catch {
            // Fall through to the last published snapshot if a provider fails.
        }
    }
    return state.chunkStreaming?.prefetchPlan || [];
}

function notifyFrontierChunk(event, chunk) {
    const callback = chunkObserver?.[event];
    if (typeof callback !== 'function' || !chunk) return;
    try { callback(chunk); } catch { /* observation must never break a frame */ }
}
let lastDrawMs = 0;
let peakChunks = 0;
const recentBakeRecords = [];
const RECENT_BAKE_LIMIT = 64;

const clamp = (value, min, max) => value < min ? min : value > max ? max : value;

export function frontierChunkTierForZoom(zoom) {
    return Number(zoom) >= FRONTIER_NEAR_ZOOM ? 'near' : 'far';
}

export function frontierTierSamples(tier) {
    return tier === 'near' ? FRONTIER_NEAR_SAMPLES : FRONTIER_FAR_SAMPLES;
}

let rangeCache = null;
export function frontierChunkRangeForView(camX, camY, width, height, zoom) {
    if (rangeCache && rangeCache.camX === camX && rangeCache.camY === camY
        && rangeCache.width === width && rangeCache.height === height
        && rangeCache.zoom === zoom) return rangeCache.value;
    const cellPx = CELL * Number(zoom);
    if (!(cellPx > 0)) return { x0: 0, y0: 0, x1: -1, y1: -1 };
    const left = Math.floor(Number(camX) / cellPx);
    const top = Math.floor(Number(camY) / cellPx);
    const right = Math.ceil((Number(camX) + Number(width)) / cellPx);
    const bottom = Math.ceil((Number(camY) + Number(height)) / cellPx);
    rangeCache = {
        camX, camY, width, height, zoom,
        value: {
            x0: clampChunkCoordinate(Math.floor(left / FRONTIER_CHUNK) - 1),
            y0: clampChunkCoordinate(Math.floor(top / FRONTIER_CHUNK) - 1),
            x1: clampChunkCoordinate(Math.floor(right / FRONTIER_CHUNK) + 1),
            y1: clampChunkCoordinate(Math.floor(bottom / FRONTIER_CHUNK) + 1),
        },
    };
    return rangeCache.value;
}

function biomeTint(h, m, t, sea, index) {
    const tint = h < sea
        ? BIOME_WATER_TINT_COLORS[index] || BIOME_WATER_TINT_COLORS[0]
        : BIOME_TINT_COLORS[index] || BIOME_TINT_COLORS[0];
    return tint;
}

// One bounded slice per frame and one chunk at a time. A slice stays well
// below a 60 Hz frame; the field sampler and the publish path do the work
// inside it. A slice resumed on the next frame keeps a pan smooth.
const CHUNK_BAKE_SLICE_MS = 1.0;
const CHUNK_BAKES_PER_FRAME = 1;

// A chunk bake is a small field survey plus a pixel loop. At 4x CPU the near
// tier can take well over a frame, so the work is staged in horizontal rows and
// resumed on later frames. The canvas is visible while it fills; the previous
// tier stays underneath until the new one is complete.
function createChunkBake(cx, cy, tier) {
    const started = performance.now();
    const sampleCount = frontierTierSamples(tier);
    const size = FRONTIER_CHUNK * sampleCount;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) return null;
    // The canvas stays unpainted until the whole chunk is ready. A half-filled
    // canvas was visible as a hard rectangle during a fast pan; the caller now
    // draws only complete chunks (or the previous tier underneath).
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
    const gridW = size + 2;
    return {
        key: frontierChunkKey(cx, cy),
        cx, cy, tier,
        canvas, ctx, image, data,
        size, sampleCount, gridW,
        heights: new Float32Array(gridW * gridW),
        moistures: new Float32Array(gridW * gridW),
        temperatures: new Float32Array(gridW * gridW),
        biomes: new Uint8Array(gridW * gridW),
        // Prompt 7: 0 = no variety (legacy or water), 1..29 = a regional landscape.
        varieties: new Uint8Array(gridW * gridW),
        varietyGrid: null,
        seed, sea, climate, highRelief, season, snow, seasonStrength, seasonKey,
        gridRow: 0, gridX: 0, pixelRow: 0, pixelX: 0, complete: false,
        bakedFrame: -1,
        startedAt: started, workMs: 0,
        fog: null, fogRevision: -1, full: false,
        lastUsed: frame, samples: size,
        placeholderCanvas: null, revealStart: 0, prefetched: false,
        // One reusable survey record per bake. The old call returned a fresh
        // object graph for every one of the 65k grid samples, which put several
        // megabytes of garbage into old-space inside a single weak-device pan.
        sample: { h: 0, m: 0, t: 0, biome: '' },
    };
}

// A newly explored chunk must never show a black or white rectangle while its
// staged bake fills. Sixteen global field samples build a tiny matching
// preview canvas once; the finished bake crossfades over it. The preview uses
// the same field, palette and biome tint as the chunk, so its colour already
// belongs to the landscape around it.
function ensureChunkPlaceholder(chunk) {
    if (chunk.placeholderCanvas) return chunk.placeholderCanvas;
    if (typeof document === 'undefined' || !chunk || chunk.sampleCount == null) return null;
    const n = 4;
    const preview = document.createElement('canvas');
    preview.width = n;
    preview.height = n;
    const pctx = preview.getContext('2d');
    if (!pctx) return null;
    const image = pctx.createImageData(n, n);
    const data = image.data;
    const season = chunk.season;
    const seasonStrength = chunk.seasonStrength;
    const sampleOut = { h: 0, m: 0, t: 0, biome: '' };
    for (let py = 0; py < n; py++) {
        for (let px = 0; px < n; px++) {
            const wx = chunk.cx * FRONTIER_CHUNK + ((px + 0.5) / n) * FRONTIER_CHUNK;
            const wy = chunk.cy * FRONTIER_CHUNK + ((py + 0.5) / n) * FRONTIER_CHUNK;
            const sample = sampleFrontier(wx, wy, state.worldOptions, { out: sampleOut });
            const color = terrainColor(sample.h, sample.m, sample.t, wx, wy,
                chunk.climate, chunk.sea, 0, chunk.seed);
            const biomeName = sample.biome || 'meadow';
            const biomeIndex = BIOME_INDEX.get(biomeName) ?? 0;
            const tint = biomeTint(sample.h, sample.m, sample.t, chunk.sea, biomeIndex);
            const wash = sample.h < chunk.sea ? 0.11 : 0.155;
            let red = color[0] * (1 - wash) + tint[0] * wash;
            let green = color[1] * (1 - wash) + tint[1] * wash;
            let blue = color[2] * (1 - wash) + tint[2] * wash;
            const face = BIOME_SEASON_RGB[biomeName]?.[season.season] || BIOME_SEASON_RGB.meadow?.[season.season];
            if (face) {
                const alpha = Math.min(0.36, seasonStrength);
                const accentMix = 0.16 + Math.max(0, Math.min(1, (sample.h - chunk.sea - 0.03) * 7)) * 0.24 + season.snowCover * 0.2;
                const faceR = face.base[0] * (1 - accentMix) + face.accent[0] * accentMix;
                const faceG = face.base[1] * (1 - accentMix) + face.accent[1] * accentMix;
                const faceB = face.base[2] * (1 - accentMix) + face.accent[2] * accentMix;
                red = red * (1 - alpha) + faceR * alpha;
                green = green * (1 - alpha) + faceG * alpha;
                blue = blue * (1 - alpha) + faceB * alpha;
            }
            if (sample.h >= chunk.sea) {
                const variety = landscapeVarietyAt(wx, wy, sample);
                if (variety) {
                    red = red * 0.56 + variety.tint[0] * 0.44;
                    green = green * 0.56 + variety.tint[1] * 0.44;
                    blue = blue * 0.56 + variety.tint[2] * 0.44;
                }
            }
            const i = (py * n + px) * 4;
            data[i] = red < 0 ? 0 : red > 255 ? 255 : red;
            data[i + 1] = green < 0 ? 0 : green > 255 ? 255 : green;
            data[i + 2] = blue < 0 ? 0 : blue > 255 ? 255 : blue;
            data[i + 3] = 255;
        }
    }
    pctx.putImageData(image, 0, 0);
    chunk.placeholderCanvas = preview;
    return preview;
}

function advanceCachedBake(chunk, allowBake) {
    if (!chunk || chunk.complete || chunk.bakedFrame === frame
        || !allowBake || bakedThisFrame >= CHUNK_BAKES_PER_FRAME) return;
    bakedThisFrame += 1;
    advanceChunkBake(chunk);
}

function advanceChunkBake(chunk, budgetMs = CHUNK_BAKE_SLICE_MS) {
    if (!chunk || chunk.complete || chunk.bakedFrame === frame) return chunk;
    // The centre prefetch and the visible loop can reach the same chunk in one
    // frame. Give it one slice, not two, so every frame serves the same queue.
    chunk.bakedFrame = frame;
    const started = performance.now();
    const {
        size, gridW, heights, moistures, temperatures, biomes, varieties, data,
        seed, sea, climate, highRelief, season, snow, seasonStrength,
    } = chunk;
    // Precompute the few landscape cells around the chunk once so the grid
    // sampling below is plain arithmetic instead of thousands of cell lookups.
    const varietyGrid = chunk.varietyGrid
        || (chunk.varietyGrid = createLandscapeCellGrid(chunk.cx * FRONTIER_CHUNK, chunk.cy * FRONTIER_CHUNK, size, size, { seed, sea, climate }));
    // Low-end profiles run on a throttled CPU and software canvas. Smaller
    // batches keep the slice deadline meaningful: a whole batch of eight
    // pixels or four field samples was a 25-35 ms task at 4x CPU when one
    // batch alone ran past the 1 ms budget. The cursor still resumes at the
    // exact pixel or sample it stopped on.
    const fineBatch = isLowEndRenderProfile();
    const pixelBatch = fineBatch ? 4 : 8;
    const sampleBatch = fineBatch ? 2 : 4;
    for (;;) {
        // Sample only the grid rows the next pixel row needs. The south tint
        // lookup needs one row beyond the current pixel row. Work in small
        // batches: checking the clock on every single sample/pixel was
        // thousands of timer calls per chunk and dominated the low-end bake.
        if (chunk.gridRow < gridW && chunk.gridRow < chunk.pixelRow + 3) {
            const gy = chunk.gridRow;
            const gridEnd = Math.min(gridW, chunk.gridX + sampleBatch);
            for (let gx = chunk.gridX; gx < gridEnd; gx++) {
                const wx = chunk.cx * FRONTIER_CHUNK + (gx - 1) / chunk.sampleCount;
                const wy = chunk.cy * FRONTIER_CHUNK + (gy - 1) / chunk.sampleCount;
                const sample = sampleFrontier(wx, wy, state.worldOptions, { out: chunk.sample });
                const index = gy * gridW + gx;
                heights[index] = sample.h;
                moistures[index] = sample.m;
                temperatures[index] = sample.t;
                biomes[index] = BIOME_INDEX.get(sample.biome) ?? 0;
                // Legacy samples and open water keep 0 so the heartland bake
                // and every sea lane stay pixel-identical to earlier builds.
                varieties[index] = landscapeIndexFromCellGrid(varietyGrid, wx, wy, sample) + 1;
            }
            chunk.gridX = gridEnd;
            if (gridEnd >= gridW) {
                chunk.gridRow += 1;
                chunk.gridX = 0;
            }
            if (performance.now() - started >= budgetMs) break;
            continue;
        }
        if (chunk.pixelRow < size) {
            const py = chunk.pixelRow;
            const pixelEnd = Math.min(size, chunk.pixelX + pixelBatch);
            for (let px = chunk.pixelX; px < pixelEnd; px++) {
                const at = (py + 1) * gridW + (px + 1);
                const h = heights[at];
                const m = moistures[at];
                const t = temperatures[at];
                const wx = chunk.cx * FRONTIER_CHUNK + (px + 0.5) / chunk.sampleCount;
                const wy = chunk.cy * FRONTIER_CHUNK + (py + 0.5) / chunk.sampleCount;
                const farTier = chunk.sampleCount <= 1;
                const slope = h - (heights[at - 1] + heights[at - gridW]) * 0.5;
                const hillshade = clamp(
                    slope * (highRelief ? (farTier ? 3200 : 5600) : (farTier ? 2200 : 2400)),
                    highRelief ? -52 : (farTier ? -38 : -30),
                    highRelief ? 58 : (farTier ? 40 : 32),
                );
                const color = terrainColor(h, m, t, wx, wy, climate, sea, hillshade, seed);
                const index = biomes[at];
                const t00 = biomeTint(h, m, t, sea, index);
                const t10 = biomeTint(h, m, t, sea, biomes[at + 1]);
                const t01 = biomeTint(h, m, t, sea, biomes[at + gridW]);
                const t11 = biomeTint(h, m, t, sea, biomes[at + gridW + 1]);
                const tintR = (t00[0] + t10[0] + t01[0] + t11[0]) * 0.25;
                const tintG = (t00[1] + t10[1] + t01[1] + t11[1]) * 0.25;
                const tintB = (t00[2] + t10[2] + t01[2] + t11[2]) * 0.25;
                const wash = h < sea ? 0.11 : 0.155;
                const biomeName = BIOME_MAP_ORDER[index] || 'meadow';
                const grainAmp = h < sea ? 2.04 : (BIOME_GROUND_GRAIN[biomeName] || 0.04) * 170;
                const grain = (frontierHash(seed + 251, px + chunk.cx * size, py + chunk.cy * size) - 0.5) * grainAmp;
                let red = color[0] * (1 - wash) + tintR * wash + grain;
                let green = color[1] * (1 - wash) + tintG * wash + grain;
                let blue = color[2] * (1 - wash) + tintB * wash + grain;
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
                // Prompt 7 regional wash: a smoothed mix of the four nearest
                // grid samples' landscape tints, frontier land only.
                if (h >= sea) {
                    let vr = 0, vg = 0, vb = 0, vn = 0;
                    const v00 = varieties[at], v10 = varieties[at + 1];
                    const v01 = varieties[at + gridW], v11 = varieties[at + gridW + 1];
                    if (v00) { const vi = (v00 - 1) * 3; vr += LANDSCAPE_TINT_FLAT[vi]; vg += LANDSCAPE_TINT_FLAT[vi + 1]; vb += LANDSCAPE_TINT_FLAT[vi + 2]; vn++; }
                    if (v10) { const vi = (v10 - 1) * 3; vr += LANDSCAPE_TINT_FLAT[vi]; vg += LANDSCAPE_TINT_FLAT[vi + 1]; vb += LANDSCAPE_TINT_FLAT[vi + 2]; vn++; }
                    if (v01) { const vi = (v01 - 1) * 3; vr += LANDSCAPE_TINT_FLAT[vi]; vg += LANDSCAPE_TINT_FLAT[vi + 1]; vb += LANDSCAPE_TINT_FLAT[vi + 2]; vn++; }
                    if (v11) { const vi = (v11 - 1) * 3; vr += LANDSCAPE_TINT_FLAT[vi]; vg += LANDSCAPE_TINT_FLAT[vi + 1]; vb += LANDSCAPE_TINT_FLAT[vi + 2]; vn++; }
                    if (vn) {
                        // Regional identity has to be visible at a glance:
                        // a 44% wash of the palette tint separates moor,
                        // steppe, ice, volcanic, valley, coast, dune and
                        // forest landscapes clearly at region zoom.
                        const varietyWash = 0.44;
                        red = red * (1 - varietyWash) + (vr / vn) * varietyWash;
                        green = green * (1 - varietyWash) + (vg / vn) * varietyWash;
                        blue = blue * (1 - varietyWash) + (vb / vn) * varietyWash;
                    }
                }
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
            chunk.pixelX = pixelEnd;
            if (pixelEnd >= size) {
                chunk.pixelRow += 1;
                chunk.pixelX = 0;
            }
            if (performance.now() - started >= budgetMs) break;
            continue;
        }
        // One publish per chunk instead of one software-canvas upload per row.
        chunk.ctx.putImageData(chunk.image, 0, 0);
        chunk.complete = true;
        if (chunk.previousCanvas) chunk.fadeStart = performance.now();
        else if (chunk.placeholderCanvas) chunk.revealStart = performance.now();
        // The survey arrays and the ImageData exist only while the bake fills.
        // Keeping them on every resident chunk held roughly eight megabytes of
        // old-space for a far set and made the next mark-compact walk it all.
        chunk.heights = null;
        chunk.moistures = null;
        chunk.temperatures = null;
        chunk.biomes = null;
        chunk.varieties = null;
        chunk.varietyGrid = null;
        chunk.data = null;
        chunk.image = null;
        chunk.sample = null;
        chunk.workMs = Math.round((chunk.workMs + performance.now() - started) * 10) / 10;
        const wallMs = Math.round((performance.now() - chunk.startedAt) * 10) / 10;
        chunk.ms = chunk.workMs;
        chunk.wallMs = wallMs;
        state.frontierLastBakeMs = chunk.ms;
        state.frontierBakeMsTotal = (Number(state.frontierBakeMsTotal) || 0) + chunk.ms;
        if (recentBakeRecords.length >= RECENT_BAKE_LIMIT) recentBakeRecords.shift();
        recentBakeRecords.push({
            cx: chunk.cx, cy: chunk.cy, tier: chunk.tier,
            samples: chunk.sampleCount, pixels: chunk.size,
            workMs: chunk.workMs, wallMs,
        });
        notifyFrontierChunk('ready', chunk);
        return chunk;
    }
    chunk.workMs += performance.now() - started;
    return chunk;
}
const pruneNear = [];
const pruneFar = [];
let lastPruneFrame = -1;
function pruneChunks(protect) {
    const pruneStarted = performance.now();
    // Eviction is a cache bound, not a per-frame gesture. Scanning and sorting
    // every chunk allocated two arrays per frame during a pan; three sweeps a
    // second keep the same bound without feeding the collector.
    if (protect && lastPruneFrame >= 0 && frame - lastPruneFrame < 20 && chunks.size <= FRONTIER_TOTAL_LIMIT) {
        state.lastChunkPruneMs = Math.round((performance.now() - pruneStarted) * 10) / 10;
        return;
    }
    lastPruneFrame = frame;
    const retained = retentionProvider ? retentionProvider() : null;
    const held = key => protect.has(key) || Boolean(retained?.has?.(key));
    const near = pruneNear;
    const far = pruneFar;
    near.length = 0;
    far.length = 0;
    for (const chunk of chunks.values()) {
        if (held(chunk.key)) continue;
        (chunk.tier === 'near' ? near : far).push(chunk);
    }
    near.sort((a, b) => a.lastUsed - b.lastUsed);
    far.sort((a, b) => a.lastUsed - b.lastUsed);
    while (near.length > FRONTIER_NEAR_LIMIT) {
        const chunk = near.shift();
        chunks.delete(chunk.key);
        notifyFrontierChunk('evicted', chunk);
        state.frontierEvictions = (Number(state.frontierEvictions) || 0) + 1;
    }
    while (far.length > FRONTIER_FAR_LIMIT) {
        const chunk = far.shift();
        // Reused arrays keep the order; shift is bounded by the cache limit.
        chunks.delete(chunk.key);
        notifyFrontierChunk('evicted', chunk);
        state.frontierEvictions = (Number(state.frontierEvictions) || 0) + 1;
    }
    if (chunks.size > FRONTIER_TOTAL_LIMIT) {
        const all = [...chunks.values()].filter(chunk => !held(chunk.key))
            .sort((a, b) => a.lastUsed - b.lastUsed);
        while (chunks.size > FRONTIER_TOTAL_LIMIT && all.length) {
            const chunk = all.shift();
            chunks.delete(chunk.key);
            notifyFrontierChunk('evicted', chunk);
            state.frontierEvictions = (Number(state.frontierEvictions) || 0) + 1;
        }
    }
    state.lastChunkPruneMs = Math.round((performance.now() - pruneStarted) * 10) / 10;
}

function ensureChunk(cx, cy, tier, { allowBake = true, deferBake = false } = {}) {
    if (!isChunkCoordinate(cx, cy)) return null;
    const key = frontierChunkKey(cx, cy);
    const existing = chunks.get(key);
    const seasonKey = currentSeasonKey();
    if (existing && existing.tier === tier && existing.seasonKey === seasonKey) {
        existing.lastUsed = frame;
        // A staged bake survives between frames. The early return above used
        // to skip its next slice, so a chunk stayed half-filled forever once
        // it entered the cache. Continue the bake here before returning it.
        advanceCachedBake(existing, allowBake);
        return existing;
    }
    // Zooming out keeps the finer canvas that is already resident instead of
    // throwing it away for a coarser bake. Zooming in bakes the finer tier and
    // crossfades it over the old canvas below. A stale seasonal face is the
    // one exception: the visible canvas must follow the calendar.
    if (existing && tier === 'far' && existing.seasonKey === seasonKey) {
        existing.lastUsed = frame;
        advanceCachedBake(existing, allowBake);
        return existing;
    }
    // A staged bake keeps the old canvas visible and spends only a small slice
    // of this frame. Finish it before starting another chunk.
    if (existing && !existing.complete) {
        advanceCachedBake(existing, allowBake);
        existing.lastUsed = frame;
        return existing;
    }
    // A deferred bake still creates the chunk record so the view can draw its
    // placeholder, but it spends no bake slice or bake slot this frame.
    if ((!allowBake && !deferBake) || bakedThisFrame >= CHUNK_BAKES_PER_FRAME) return existing || null;
    if (!deferBake) bakedThisFrame += 1;
    const bakeTier = existing && tier === 'far' ? existing.tier : tier;
    const next = createChunkBake(cx, cy, bakeTier);
    if (!next) return existing || null;
    if (existing?.canvas) {
        next.previousCanvas = existing.canvas;
        next.fadeStart = performance.now();
    }
    next.prefetched = existing?.prefetched === true;
    chunks.set(key, next);
    peakChunks = Math.max(peakChunks, chunks.size);
    state.frontierBakes = (Number(state.frontierBakes) || 0) + 1;
    notifyFrontierChunk('created', next);
    // A deferred chunk is created for its placeholder preview only. The
    // low-end moving view does not spend bake slices; the slices resume on the
    // settled frame from the stored cursor.
    if (!deferBake) advanceChunkBake(next);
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

function frontierViewTier(zoom) {
    // The near/far split follows the visual map distance. Backing density
    // (rest sharp) must not switch a landscape view from far to near: that
    // re-baked every visible chunk on a paused frontier promotion and could
    // leave one pending while the promotion and demotion alternated.
    return frontierChunkTierForZoom(Number(zoom) / Math.max(0.25, Number(state.renderScale) || 1));
}

// A frontier chunk with no explored tile is under an opaque fog mask. Baking
// its ground can never be seen; a fast pan crosses dozens of such chunks, so
// waiting for exploration is what keeps the visible ground quick to fill.
function frontierChunkHasExplored(cx, cy) {
    if (chunkFullyInLegacy(cx, cy)) return false;
    return Boolean(state.frontier?.chunks?.get(frontierChunkKey(cx, cy)));
}

export function prefetchFrontierChunks(tx, ty, zoom, radius = 1) {
    if (!state.frontier?.enabled) return 0;
    const tier = frontierViewTier(zoom);
    const cx = tileToChunk(tx) ?? 0;
    const cy = tileToChunk(ty) ?? 0;
    for (let dy = -radius; dy <= radius; dy++) {
        for (let dx = -radius; dx <= radius; dx++) {
            if (chunkFullyInLegacy(cx + dx, cy + dy)) continue;
            if (!frontierChunkHasExplored(cx + dx, cy + dy)) continue;
            if (ensureChunk(cx + dx, cy + dy, tier)) continue;
            return 0;
        }
    }
    return 1;
}

// Unexplored land is one flat, opaque colour shared by the stage stylesheet
// (.world-stage) and every frontier fog mask. A translucent dark wash over a
// chunk's baked ground was a few RGB steps brighter than the bare stage behind
// the next chunk and drew the chunk square around the explored trail. Opaque
// equal colours plus the stage's own vignette leave no readable chunk edge.
const UNKNOWN_WORLD_COLOR = '#0a120a';
const FOG_REFRESH_MS = 160;
const FOG_BUILDS_PER_WINDOW = 1;
let fogBuildWindowStart = 0;
let fogBuildsInWindow = 0;
let pendingFogCanvas = null;
let fogImage = null;
function sharedFogImage() {
    if (fogImage) return fogImage;
    const scratch = document.createElement('canvas');
    scratch.width = 32;
    scratch.height = 32;
    fogImage = scratch.getContext('2d').createImageData(32, 32);
    return fogImage;
}

function fogBuildBudget(now) {
    if (now - fogBuildWindowStart > 16) {
        fogBuildWindowStart = now;
        fogBuildsInWindow = 0;
    }
    if (fogBuildsInWindow >= FOG_BUILDS_PER_WINDOW) return false;
    fogBuildsInWindow += 1;
    return true;
}

// A deferred chunk must never show bare terrain. This flat mask is replaced by
// the real, mostly transparent mask within a few frames.
function pendingFog() {
    if (pendingFogCanvas) return pendingFogCanvas;
    pendingFogCanvas = document.createElement('canvas');
    pendingFogCanvas.width = 32;
    pendingFogCanvas.height = 32;
    const ctx = pendingFogCanvas.getContext('2d');
    ctx.fillStyle = UNKNOWN_WORLD_COLOR;
    ctx.fillRect(0, 0, 32, 32);
    return pendingFogCanvas;
}

// Persistent knowledge fog colours. Unknown is the opaque dark sheet; the
// other tiers are veils over ground that is already known to exist from the
// far view, an observation watch or a scout report.
const FOG_TIER_RGBA = {
    unknown: [10, 18, 10, 255],
    farKnown: [10, 18, 10, 168],
    observed: [26, 34, 22, 40],
    scouted: [26, 34, 22, 12]
};

// A chunk lies inside one region, so every unexplored tile in it carries the
// same region veil. Resolve that veil once: the fog mask only changes when the
// frontier explored bits or this chunk's region knowledge tier change, not on
// unrelated exploration reports and records.
function chunkFogVeil(chunk) {
    const regions = state.exploration?.regions;
    const region = regions
        ? regions[regionKeyForTile(chunk.cx * FRONTIER_CHUNK, chunk.cy * FRONTIER_CHUNK)] || null
        : null;
    return region?.scouted ? FOG_TIER_RGBA.scouted
        : region?.observed ? FOG_TIER_RGBA.observed
        : (region && (region.farKnown || region.explored > 0)) ? FOG_TIER_RGBA.farKnown
        : FOG_TIER_RGBA.unknown;
}

function fogRevisionTag(chunk) {
    const veil = chunkFogVeil(chunk);
    return (Number(state.frontier?.revision) || 0) + ':' + veil[3] + ':' + veil[0];
}

function chunkFog(chunk) {
    const revision = fogRevisionTag(chunk);
    if (chunk.fogRevision === revision) return chunk.fog;
    // Exploration writes a new revision several times per second while the
    // player pans. Rebuilding every chunk's 32x32 mask on the same frame made
    // the landscape fog pass a 30 ms terrain spike at 4x CPU. Keep the last
    // mask for a short window; it clears a moment later, never leaves a hole.
    const now = performance.now();
    // Fog is a mask above ground that is already visible. Never rebuild it
    // while the camera moves: a revision change can otherwise schedule a
    // 32x32 canvas allocation and an image-data write between two pan frames,
    // where it is invisible to the draw-work metric but delays the presented
    // frame. The old mask stays until the settled frame catches up.
    if (state.mapPanning === true) return chunk.fog || pendingFog();
    // A paused map is a still the player is reading. Build every visible mask
    // in that paused draw so a long pan's landing view never shows a flat dark
    // pending square; the moving and live frames keep the one-per-window budget.
    const paused = state.isPaused === true;
    if (!paused && chunk.fog && now - (Number(chunk.fogBuiltAt) || 0) < FOG_REFRESH_MS) return chunk.fog;
    // Several new chunks enter the view on one pan frame. Building all masks
    // together was a 70 ms fog spike; spread them over the next frames and
    // cover the deferred ground with a flat mask instead of a hole. A moving
    // camera keeps the previous mask; the settled frames catch up.
    if (!chunk.fog && (state.mapPanning === true || (!paused && !fogBuildBudget(now)))) return pendingFog();
    chunk.fogRevision = revision;
    chunk.fogBuiltAt = now;
    const size = 32;
    let anyHidden = false;
    // One persistent mask canvas per chunk, updated in place. Creating a new
    // canvas and ImageData for every chunk on every exploration revision put
    // dozens of software-canvas allocations into each settled pan.
    let canvas = chunk.fogCanvas;
    let ctx = chunk.fogCtx;
    if (!canvas) {
        canvas = document.createElement('canvas');
        canvas.width = size;
        canvas.height = size;
        ctx = canvas.getContext('2d');
        chunk.fogCanvas = canvas;
        chunk.fogCtx = ctx;
    }
    const image = sharedFogImage();
    const rgba = chunkFogVeil(chunk);
    const hidden = rgba[3] > 0;
    const veil = ((rgba[3] << 24) | (rgba[2] << 16) | (rgba[1] << 8) | rgba[0]) >>> 0;
    const words = new Uint32Array(image.data.buffer, image.data.byteOffset, size * size);
    // Explored ground stays clear forever: the chunk bitsets, not the render
    // cache, decide what was seen. A chunk with no explored tile is one fast
    // word fill; only partly explored chunks walk their 1024 tiles.
    if (!frontierChunkHasExplored(chunk.cx, chunk.cy)) {
        words.fill(veil);
        anyHidden = hidden;
    } else {
        for (let y = 0; y < size; y++) {
            const ty = chunk.cy * FRONTIER_CHUNK + y;
            for (let x = 0; x < size; x++) {
                const tx = chunk.cx * FRONTIER_CHUNK + x;
                if (frontierExploredAt(tx, ty)) {
                    words[y * size + x] = 0;
                } else {
                    words[y * size + x] = veil;
                    if (hidden) anyHidden = true;
                }
            }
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
            if (state.mapPanning === true && (dx >= viewportW || dy >= viewportH
                || dx + FRONTIER_CHUNK * cellPx <= 0 || dy + FRONTIER_CHUNK * cellPx <= 0)) continue;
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

    const tier = frontierViewTier(zoom);
    const range = frontierChunkRangeForView(cam.x, cam.y, viewportW, viewportH, zoom);
    // A low-end moving view is a navigation raster: no chunk bake slices and
    // no prefetch planning while the camera moves. Chunks that first enter the
    // view are created for their colour-matched placeholder only, so the trail
    // stays filled; the staged bake resumes on the first settled frame.
    const lowEndPan = isLowEndPan();
    // Pick one missing chunk near the camera and bake it before the visible
    // loop. One bake per frame keeps a long pan below the long-task budget.
    const centreX = (Number(cam.x) || 0) + viewportW / 2;
    const centreY = (Number(cam.y) || 0) + viewportH / 2;
    const centreTileX = centreX / cellPx;
    const centreTileY = centreY / cellPx;
    if (!lowEndPan) prefetchFrontierChunks(centreTileX, centreTileY, zoom, 0);

    // Reused across frames: one small set per pan frame was still one object
    // allocation per draw. Clear it instead of building a new one.
    const protect = frontierGroundProtect;
    protect.clear();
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
    // A capped low-end interaction raster gains nothing from high-quality
    // filtering on every chunk edge; on the software canvas the authored high
    // filter made each frontier frame several times more expensive. The same
    // filter made a desktop pan across the far frontier miss the vsync on an
    // older CPU: at a low zoom every visible chunk is downscaled, and the high
    // filter resamples each output pixel many times per frame while the view
    // is moving. Use the cheaper filter for a reduced backing, the low-end
    // interaction raster (including the adaptive CSS-density raster at a
    // full-quality setting) and a moving map, and keep the authored quality on
    // a settled or desktop full raster.
    const lowRasterFilter = (Number(state.renderScale) || 1) < 1
        || (isLowEndRenderProfile() && state.restSharp !== true)
        || state.mapPanning === true;
    ctx.imageSmoothingQuality = lowRasterFilter ? "low" : quality;
    for (let cy = range.y0; cy <= range.y1; cy++) {
        for (let cx = range.x0; cx <= range.x1; cx++) {
            if (chunkFullyInLegacy(cx, cy)) continue;
            const chunkX = cx * FRONTIER_CHUNK * cellPx - cam.x;
            const chunkY = cy * FRONTIER_CHUNK * cellPx - cam.y;
            const chunkSize = FRONTIER_CHUNK * cellPx;
            // The range carries a one-chunk margin so overhanging props still
            // draw. Do not bake a chunk that cannot touch the viewport; that
            // kept twelve off-screen bakes competing with four visible ones.
            // An already-baked margin chunk still draws, so canopy rooted just
            // outside the viewport keeps its overhang.
            const offscreen = chunkX >= viewportW || chunkY >= viewportH
                || chunkX + chunkSize <= 0 || chunkY + chunkSize <= 0;
            const key = frontierChunkKey(cx, cy);
            const drawn = chunks.get(key);
            if (!drawn && !frontierChunkHasExplored(cx, cy)) continue;
            if (drawn) protect.add(key);
            // While the camera moves, skip cached margin chunks that only
            // overhang the viewport. Their extra blits were part of the
            // 22 ms district draw; the settled frame restores the canopy.
            if (offscreen && (state.mapPanning === true || !drawn)) continue;
            // A cached margin chunk may overhang the viewport, but it must not
            // spend a bake slice that a viewport chunk needs. It keeps its old
            // canvas until it enters the viewport, then resumes the staged bake.
            const chunk = offscreen ? drawn : ensureChunk(cx, cy, tier, { allowBake: !lowEndPan, deferBake: lowEndPan });
            if (!chunk) continue;
            protect.add(key);
            chunk.lastUsed = frame;
            const dx = cx * FRONTIER_CHUNK * cellPx - cam.x;
            const dy = cy * FRONTIER_CHUNK * cellPx - cam.y;
            if (!chunk.complete) {
                // Never show a half-filled new chunk: it reads as a dark
                // rectangle with a hard edge in the middle of the landscape.
                // A previous tier or the matching low-res placeholder stays
                // underneath until the staged bake is ready.
                const under = chunk.previousCanvas || ensureChunkPlaceholder(chunk);
                if (under) {
                    ctx.drawImage(under, dx, dy, FRONTIER_CHUNK * cellPx, FRONTIER_CHUNK * cellPx);
                }
            } else {
                const age = performance.now() - (Number(chunk.fadeStart || chunk.revealStart) || 0);
                const fadeWindow = chunk.previousCanvas ? FRONTIER_TIER_FADE_MS : FRONTIER_REVEAL_FADE_MS;
                if (chunk.previousCanvas && age >= FRONTIER_TIER_FADE_MS) {
                    chunk.previousCanvas = null;
                    chunk.fadeStart = 0;
                }
                if (chunk.placeholderCanvas && !chunk.previousCanvas && age >= FRONTIER_REVEAL_FADE_MS) {
                    chunk.placeholderCanvas = null;
                    chunk.revealStart = 0;
                }
                const fade = chunk.previousCanvas || chunk.placeholderCanvas
                    ? Math.max(0, Math.min(1, age / fadeWindow))
                    : 1;
                const under = chunk.previousCanvas || chunk.placeholderCanvas;
                if (fade < 1 && under) {
                    ctx.drawImage(under, dx, dy, FRONTIER_CHUNK * cellPx, FRONTIER_CHUNK * cellPx);
                }
                if (fade > 0) {
                    ctx.globalAlpha = fade;
                    ctx.drawImage(chunk.canvas, dx, dy, FRONTIER_CHUNK * cellPx, FRONTIER_CHUNK * cellPx);
                    ctx.globalAlpha = 1;
                }
            }
            // The terrain pass draws the exploration mask once after the
            // authored canopy; a caller that owns that ordering can skip this
            // under-layer copy. Double fog darkened the frontier boundary.
            if (options.fog !== false) drawChunkFog(ctx, chunk, dx, dy, cellPx);
        }
    }
    // A frame that did not have to bake a visible chunk spends its spare slice
    // on the streaming plan's next ahead-of-camera chunk. Fully unexplored
    // chunks stay unbaked here; their data is already generated off-thread by
    // the streamer and their fog hides the ground until it is surveyed.
    if (!lowEndPan && bakedThisFrame < CHUNK_BAKES_PER_FRAME) prefetchPlannedFrontierChunk(tier);
    if (clipLegacy) ctx.restore();
    pruneChunks(protect);
    frame += 1;
    bakedThisFrame = 0;
    lastDrawMs = performance.now() - started;
    state.frontierDrawMs = Math.round(lastDrawMs * 10) / 10;
    // Counts only change when a chunk is created, finished or evicted. Sweeping
    // the map every frame allocated a stats record and walked the cache during
    // the pan; four reads a second keep the readout current.
    if ((frame & 15) === 0) state.frontierStats = frontierChunkStats();
    return true;
}

/**
 * A rare region's face, drawn above the authored canopy but below the fog. The
 * radial accent follows the same strength plateau as the terrain field, so it
 * has no boundary of its own. Keeping it out of the chunk bake lets it cover
 * trees and shore props consistently and lets it change without a re-bake.
 */
export function visibleRareLandmarks(zoom, cam, canvas, options = {}) {
    if (!state.frontier?.enabled) return [];
    const cellPx = CELL * Number(zoom);
    if (!(cellPx > 0)) return [];
    const viewportW = Number(canvas.width) || 1;
    const viewportH = Number(canvas.height) || 1;
    const seed = Number(state.worldSeed) || 1;
    const explored = typeof options.explored === 'function' ? options.explored : frontierExploredAt;
    const margin = 96;
    const firstX = Math.floor((Number(cam.x) / cellPx - margin) / GEOGRAPHY_RARE_CELL);
    const lastX = Math.floor(((Number(cam.x) + viewportW) / cellPx + margin) / GEOGRAPHY_RARE_CELL);
    const firstY = Math.floor((Number(cam.y) / cellPx - margin) / GEOGRAPHY_RARE_CELL);
    const lastY = Math.floor(((Number(cam.y) + viewportH) / cellPx + margin) / GEOGRAPHY_RARE_CELL);
    // The label layer runs on every pan frame and only three rows survive. A
    // reused result array and record pool keep the hot path from allocating
    // three fresh objects plus an array per frame.
    const labels = labelPool;
    labels.length = 0;
    for (let cy = firstY; cy <= lastY; cy++) {
        for (let cx = firstX; cx <= lastX; cx++) {
            const region = rareRegionForCell(cx, cy, { seed });
            if (!region) continue;
            // A rare face is a frontier landmark. The founded realm keeps its
            // authored map and never receives a second label layer.
            if (frontierInLegacy(region.x, region.y)) continue;
            if (!explored(region.x, region.y)) continue;
            const x = region.x * cellPx - Number(cam.x);
            const y = region.y * cellPx - Number(cam.y);
            if (x < -margin || y < -margin || x > viewportW + margin || y > viewportH + margin) continue;
            if (!labelRecordPool[labels.length]) {
                labelRecordPool.push({ id: '', label: '', note: '', x: 0, y: 0, radius: 0, screenX: 0, screenY: 0, distanceToCentre: 0 });
            }
            const record = labelRecordPool[labels.length];
            record.id = region.id;
            record.label = region.label;
            record.note = region.note;
            record.x = region.x;
            record.y = region.y;
            record.radius = region.radius;
            record.screenX = x;
            record.screenY = y;
            record.distanceToCentre = Math.hypot(x - viewportW / 2, y - viewportH / 2);
            labels.push(record);
        }
    }
    // A landscape can hold several rare cells. Keep the nearest three so the
    // map stays readable and the player still sees the place they approached.
    labels.sort((a, b) => a.distanceToCentre - b.distanceToCentre);
    labels.length = Math.min(3, labels.length);
    return labels;
}

const labelPool = [];
const labelRecordPool = [];

/**
 * The named landmark layer. The rare tint alone is a colour field; this pin and
 * plaque make the place readable as a destination at every zoom. It is drawn
 * above the map and below weather, and only for explored frontier ground.
 */
export function drawFrontierRareLabels(ctx, zoom, cam, canvas) {
    const labels = visibleRareLandmarks(zoom, cam, canvas);
    if (!labels.length) return false;
    const scale = Math.max(0.75, Math.min(1.35, Number(zoom) || 1));
    const fontSize = Math.max(10, Math.min(14, 11 * scale));
    ctx.save();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = `700 ${fontSize}px Georgia, "Times New Roman", serif`;
    for (const landmark of labels) {
        const text = `\u25c6 ${String(landmark.label || '').toUpperCase()}`;
        const textWidth = ctx.measureText(text).width;
        const plaqueW = Math.min(canvas.width - 16, textWidth + fontSize * 1.5);
        const plaqueH = fontSize + 9;
        const pinX = landmark.screenX;
        const pinY = landmark.screenY - 13;
        const plaqueX = Math.max(8, Math.min(canvas.width - plaqueW - 8, pinX - plaqueW / 2));
        const plaqueY = Math.max(8, pinY - plaqueH - 8);
        // A short stem ties the plaque to the exact rare centre.
        ctx.strokeStyle = 'rgba(228, 189, 114, 0.9)';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(pinX, pinY);
        ctx.lineTo(landmark.screenX, landmark.screenY);
        ctx.stroke();
        ctx.fillStyle = 'rgba(228, 189, 114, 0.95)';
        ctx.beginPath();
        ctx.arc(landmark.screenX, landmark.screenY, 3.2, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = 'rgba(18, 24, 18, 0.9)';
        ctx.strokeStyle = 'rgba(228, 189, 114, 0.92)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        if (typeof ctx.roundRect === 'function') ctx.roundRect(plaqueX, plaqueY, plaqueW, plaqueH, 4);
        else ctx.rect(plaqueX, plaqueY, plaqueW, plaqueH);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = '#f2e7c9';
        ctx.fillText(text, plaqueX + plaqueW / 2, plaqueY + plaqueH / 2 + 0.5, plaqueW - 10);
    }
    ctx.restore();
    return true;
}

// One soft tint sprite per rare type. A radial gradient plus four colour
// strings per visible cell was 295 kB of short-lived objects in one near leg;
// the sprite is built once and drawn at the current world radius.
const rareTintSprites = new Map();
const RARE_TINT_SPRITE_LIMIT = 2;
function rareTintSprite(id, tint, alpha) {
    const key = id + '|' + Math.round(alpha * 100);
    const cached = rareTintSprites.get(key);
    if (cached) return cached;
    const canvas = document.createElement('canvas');
    canvas.width = 256;
    canvas.height = 256;
    const sprite = canvas.getContext('2d');
    if (!sprite) return null;
    const gradient = sprite.createRadialGradient(128, 128, 0, 128, 128, 126);
    gradient.addColorStop(0, `rgba(${tint[0]},${tint[1]},${tint[2]},${alpha})`);
    gradient.addColorStop(0.28, `rgba(${tint[0]},${tint[1]},${tint[2]},${alpha})`);
    gradient.addColorStop(0.72, `rgba(${tint[0]},${tint[1]},${tint[2]},${alpha * 0.34})`);
    gradient.addColorStop(1, `rgba(${tint[0]},${tint[1]},${tint[2]},0)`);
    sprite.fillStyle = gradient;
    sprite.fillRect(0, 0, 256, 256);
    if (rareTintSprites.size >= RARE_TINT_SPRITE_LIMIT) {
        rareTintSprites.delete(rareTintSprites.keys().next().value);
    }
    rareTintSprites.set(key, canvas);
    return canvas;
}

export function drawFrontierRareAccents(ctx, zoom, cam, canvas) {
    if (!state.frontier?.enabled) return false;
    // The named pin and plaque stay visible through the pan (they are the
    // landmark identity). The broad tint washes over a world radius that can
    // exceed the viewport; scaling its sprite on the software rasteriser cost
    // 275 ms on the first moving frame. The tint returns when the camera rests.
    if (isLowEndPan()) return false;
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
    // Keep the authored hillshade and canopy readable under the rare face. The
    // name plaque carries the landmark identity; the tint only sets the place
    // apart from its ordinary neighbours.
    const accentAlpha = colourBlend ? 0.62 : 0.38;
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
            const sprite = rareTintSprite(region.id, tint, accentAlpha);
            if (!sprite) continue;
            ctx.drawImage(sprite, x - radius, y - radius, radius * 2, radius * 2);
            drawn = true;
        }
    }
    ctx.restore();
    return drawn;
}

function prefetchPlannedFrontierChunk(tier) {
    const plan = liveFrontierPrefetchPlan();
    if (!Array.isArray(plan) || !plan.length || bakedThisFrame >= CHUNK_BAKES_PER_FRAME) return false;
    const seasonKey = currentSeasonKey();
    for (let i = 0; i < plan.length && i < 24; i++) {
        const target = plan[i];
        if (!target || !Number.isFinite(target.cx) || !Number.isFinite(target.cy)) continue;
        if (target.tier && target.tier !== tier) continue;
        if (chunkFullyInLegacy(target.cx, target.cy)) continue;
        if (!frontierChunkHasExplored(target.cx, target.cy)) continue;
        const key = frontierChunkKey(target.cx, target.cy);
        const existing = chunks.get(key);
        if (existing && existing.complete && existing.seasonKey === seasonKey && existing.tier === tier) continue;
        if (existing && !existing.complete && existing.bakedFrame === frame) continue;
        const before = chunks.get(key);
        const chunk = ensureChunk(target.cx, target.cy, tier, { allowBake: true });
        if (chunk && chunk !== before) {
            chunk.prefetched = true;
            chunk.lastUsed = frame;
            return true;
        }
    }
    return false;
}

/** Controlled eviction for the streaming lifecycle. Visible chunks are
 * pinned by the streamer provider; this removes only a key the caller has
 * already chosen to unload and returns the released bake entry. */
export function evictFrontierChunk(key) {
    const chunk = chunks.get(key);
    if (!chunk) return false;
    chunks.delete(key);
    notifyFrontierChunk('evicted', chunk);
    state.frontierEvictions = (Number(state.frontierEvictions) || 0) + 1;
    return chunk;
}

export function frontierChunkResident(key) {
    return chunks.get(key) || null;
}

// True when the chunk owns at least one surveyed tile and can therefore be
// baked by the visual store. Unexplored chunks stay fogged and must not be
// awaited as visual work by the data streamer.
export function frontierChunkExplored(cx, cy) {
    return frontierChunkHasExplored(cx, cy);
}

export function frontierResidentKeys() {
    return new Set(chunks.keys());
}

export function frontierPendingBakes() {
    let pending = 0;
    for (const chunk of chunks.values()) if (!chunk.complete) pending += 1;
    return pending;
}

/**
 * Bake state for the chunks the player can actually see. Off-screen margin
 * chunks keep their staged work, but they must not hold a proof open or make a
 * frontier look unfinished. `total` counts the viewport chunks whose ground
 * can be seen (explored or already resident), `visible` counts the ones already
 * created, and `pending` counts created visible chunks that still need a slice.
 * A fully fogged, never-explored chunk is intentionally not baked yet.
 */
export function frontierVisibleBakeStats(zoom = Number(state.zoom) || 1, cam = state.camera, canvas = state.canvas) {
    const result = { visible: 0, total: 0, pending: 0, fogPending: 0 };
    if (!state.frontier?.enabled || !cam || !canvas) return result;
    const cellPx = CELL * Number(zoom);
    if (!(cellPx > 0)) return result;
    const viewportW = Number(canvas.width) || 1;
    const viewportH = Number(canvas.height) || 1;
    const left = Number(cam.x) / cellPx;
    const top = Number(cam.y) / cellPx;
    const right = (Number(cam.x) + viewportW) / cellPx;
    const bottom = (Number(cam.y) + viewportH) / cellPx;
    const cx0 = Math.floor(left / FRONTIER_CHUNK);
    const cx1 = Math.ceil(right / FRONTIER_CHUNK) - 1;
    const cy0 = Math.floor(top / FRONTIER_CHUNK);
    const cy1 = Math.ceil(bottom / FRONTIER_CHUNK) - 1;
    for (let cy = cy0; cy <= cy1; cy++) {
        for (let cx = cx0; cx <= cx1; cx++) {
            if (chunkFullyInLegacy(cx, cy)) continue;
            const key = frontierChunkKey(cx, cy);
            const chunk = chunks.get(key);
            if (!chunk && !frontierChunkHasExplored(cx, cy)) continue;
            result.total += 1;
            if (!chunk) continue;
            result.visible += 1;
            if (!chunk.complete) result.pending += 1;
            else if (!chunk.full && chunk.fogRevision !== fogRevisionTag(chunk)) result.fogPending += 1;
        }
    }
    return result;
}

// Per-chunk generation cost of the most recent finished bakes. The wall time
// includes the staged frame gaps, so workMs is the real main-thread cost of the
// chunk; callers use it to judge both smoothness and fill latency.
export function frontierBakeSamples() {
    return recentBakeRecords.map(record => ({ ...record }));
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
    for (const chunk of chunks.values()) notifyFrontierChunk('evicted', chunk);
    chunks.clear();
    recentBakeRecords.length = 0;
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
