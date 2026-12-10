// ═══════════════════════════════════════════════════════════════
//  FRONTIER CHUNK STORE — baked ground outside the founded realm
//
//  Near chunks bake at three samples per tile and keep their canvas;
//  far chunks bake at one sample per tile and never keep a sample
//  array. Eviction is LRU with a visible set protected, so a long
//  walk cannot grow memory without bound.
// ═══════════════════════════════════════════════════════════════

import { CELL } from '../core/config.js';
import { state } from '../core/state.js';
import { terrainColor, classifyTerrain } from './terrain-model.js';
import { BIOME_MAP_ORDER, BIOME_TINT_COLORS, BIOME_WATER_TINT_COLORS } from './biome-generation.js';
import {
    FRONTIER_CHUNK, FRONTIER_LIMIT, frontierHash, frontierInLegacy,
    frontierExploredAt, sampleFrontier, frontierStats,
} from './frontier.js';

export const FRONTIER_NEAR_SAMPLES = 2;
export const FRONTIER_FAR_SAMPLES = 1;
export const FRONTIER_NEAR_LIMIT = 48;
export const FRONTIER_FAR_LIMIT = 180;
export const FRONTIER_TOTAL_LIMIT = 210;
export const FRONTIER_NEAR_ZOOM = 0.34;

const BIOME_INDEX = new Map(BIOME_MAP_ORDER.map((biome, index) => [biome, index]));
const chunks = new Map();
let frame = 0;
let bakedThisFrame = 0;
let lastDrawMs = 0;
let peakChunks = 0;

const clamp = (value, min, max) => value < min ? min : value > max ? max : value;

export function frontierChunkKey(cx, cy) {
    return cx + ',' + cy;
}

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
        x0: Math.max(-FRONTIER_LIMIT, Math.floor(left / FRONTIER_CHUNK) - 1),
        y0: Math.max(-FRONTIER_LIMIT, Math.floor(top / FRONTIER_CHUNK) - 1),
        x1: Math.min(FRONTIER_LIMIT, Math.floor(right / FRONTIER_CHUNK) + 1),
        y1: Math.min(FRONTIER_LIMIT, Math.floor(bottom / FRONTIER_CHUNK) + 1),
    };
}

function biomeTint(h, m, t, sea, index) {
    const tint = h < sea
        ? BIOME_WATER_TINT_COLORS[index] || BIOME_WATER_TINT_COLORS[0]
        : BIOME_TINT_COLORS[index] || BIOME_TINT_COLORS[0];
    return tint;
}

function vegetationColor(t, m) {
    if (t < 0.24) return [74, 96, 92];
    if (t < 0.40) return [58, 88, 62];
    if (t < 0.58) return m > 0.72 ? [50, 92, 66] : m < 0.36 ? [105, 112, 60] : [66, 104, 58];
    if (t < 0.74) return m < 0.38 ? [126, 120, 64] : [80, 114, 58];
    return m > 0.65 ? [48, 100, 60] : [110, 122, 62];
}

function drawVegetation(ctx, cx, cy, samples, tier) {
    const options = state.worldOptions || {};
    const seed = Number(state.worldSeed) || 1;
    const cellPx = samples;
    const forest = clamp(0.24 + (Number(options.forests) || 50) / 100 * 0.55, 0.18, 0.82);
    const step = tier === 'near' ? 1 : 1;
    for (let ty = 0; ty < FRONTIER_CHUNK; ty += step) {
        for (let tx = 0; tx < FRONTIER_CHUNK; tx += step) {
            const wx = cx * FRONTIER_CHUNK + tx + 0.5;
            const wy = cy * FRONTIER_CHUNK + ty + 0.5;
            if (frontierInLegacy(wx, wy)) continue;
            const sample = sampleFrontier(wx, wy);
            if (sample.h < sample.sea + 0.012) continue;
            if (sample.h > 0.80) continue;
            const moistureChance = clamp((sample.m - 0.33) * 1.65, 0, 1) * forest;
            if (frontierHash(seed + 131, Math.floor(wx * 2), Math.floor(wy * 2)) > moistureChance) continue;
            const color = vegetationColor(sample.t, sample.m);
            const px = (tx + 0.5) * cellPx;
            const py = (ty + 0.5) * cellPx;
            const radius = cellPx * (0.34 + (frontierHash(seed + 197, wx | 0, wy | 0) * 0.22));
            ctx.fillStyle = 'rgba(18, 28, 16, 0.32)';
            ctx.beginPath();
            ctx.ellipse(px + radius * 0.24, py + radius * 0.34, radius * 0.92, radius * 0.55, 0, 0, Math.PI * 2);
            ctx.fill();
            ctx.fillStyle = 'rgb(' + color[0] + ',' + color[1] + ',' + color[2] + ')';
            ctx.beginPath();
            ctx.arc(px - radius * 0.18, py - radius * 0.12, radius * 0.82, 0, Math.PI * 2);
            ctx.arc(px + radius * 0.30, py + radius * 0.02, radius * 0.62, 0, Math.PI * 2);
            ctx.fill();
            if (tier === 'near') {
                ctx.fillStyle = 'rgba(214, 230, 168, 0.12)';
                ctx.beginPath();
                ctx.arc(px - radius * 0.30, py - radius * 0.28, radius * 0.34, 0, Math.PI * 2);
                ctx.fill();
            }
        }
    }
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

    // One sample per grid point, including the west and north apron used for
    // hillshade. Sampling the same point three times per pixel made a near
    // chunk a long task; this keeps the bake at one field evaluation per point.
    const gridW = size + 1;
    const heights = new Float32Array(gridW * gridW);
    const moistures = new Float32Array(gridW * gridW);
    const temperatures = new Float32Array(gridW * gridW);
    const biomes = new Uint8Array(gridW * gridW);
    for (let gy = 0; gy < gridW; gy++) {
        for (let gx = 0; gx < gridW; gx++) {
            const wx = cx * FRONTIER_CHUNK + gx / samples;
            const wy = cy * FRONTIER_CHUNK + gy / samples;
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
            const at = py * gridW + px;
            const h = heights[at];
            const m = moistures[at];
            const t = temperatures[at];
            const wx = cx * FRONTIER_CHUNK + (px + 0.5) / samples;
            const wy = cy * FRONTIER_CHUNK + (py + 0.5) / samples;
            let hillshade = 0;
            if (samples > 1 && px > 0 && py > 0) {
                const slope = h - (heights[at - 1] + heights[at - gridW]) * 0.5;
                hillshade = clamp(slope * (highRelief ? 5600 : 2400), highRelief ? -52 : -30, highRelief ? 58 : 32);
            }
            const color = terrainColor(h, m, t, wx, wy, climate, sea, hillshade, seed);
            const index = biomes[at];
            const tint = biomeTint(h, m, t, sea, index);
            const wash = h < sea ? 0.11 : 0.155;
            const grain = (frontierHash(seed + 251, px + cx * size, py + cy * size) - 0.5) * (h < sea ? 1.4 : 4.6);
            const i = (py * size + px) * 4;
            data[i] = clamp(color[0] * (1 - wash) + tint[0] * wash + grain, 0, 255);
            data[i + 1] = clamp(color[1] * (1 - wash) + tint[1] * wash + grain, 0, 255);
            data[i + 2] = clamp(color[2] * (1 - wash) + tint[2] * wash + grain, 0, 255);
            data[i + 3] = 255;
        }
    }
    ctx.putImageData(image, 0, 0);
    // A light tabletop grain keeps the outside ground from reading as a flat
    // fill next to the authored realm. It is baked, not drawn per frame.
    ctx.globalAlpha = 0.10;
    ctx.fillStyle = '#d8c89a';
    for (let ty = 0; ty < FRONTIER_CHUNK; ty += 5) {
        for (let tx = 0; tx < FRONTIER_CHUNK; tx += 5) {
            const px = (tx + 0.5) * samples;
            const py = (ty + 0.5) * samples;
            ctx.fillRect(px, py, 1, 1);
        }
    }
    ctx.globalAlpha = 1;
    drawVegetation(ctx, cx, cy, samples, tier);

    return {
        key: frontierChunkKey(cx, cy),
        cx, cy, tier,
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
    if (cx < -FRONTIER_LIMIT || cy < -FRONTIER_LIMIT || cx > FRONTIER_LIMIT || cy > FRONTIER_LIMIT) return null;
    const key = frontierChunkKey(cx, cy);
    const existing = chunks.get(key);
    if (existing && (existing.tier === 'near' || tier === 'far')) {
        existing.lastUsed = frame;
        return existing;
    }
    if (!allowBake || bakedThisFrame >= 1) return existing || null;
    bakedThisFrame += 1;
    const next = bakeChunk(cx, cy, tier);
    if (!next) return existing || null;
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
    const cx = Math.floor((Number(tx) || 0) / FRONTIER_CHUNK);
    const cy = Math.floor((Number(ty) || 0) / FRONTIER_CHUNK);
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
 * Draw the outside ground on top of the legacy bake and clip the legacy
 * rectangle out. The founded realm therefore keeps its exact pixels, and the
 * new chunks own only the land beyond it.
 */
export function drawFrontierGround(ctx, zoom, cam, canvas, quality = 'high') {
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
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, viewportW, viewportH);
    ctx.rect(legacyScreenX, legacyScreenY, legacyScreenW, legacyScreenH);
    ctx.clip('evenodd');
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
            ctx.drawImage(chunk.canvas, dx, dy, FRONTIER_CHUNK * cellPx, FRONTIER_CHUNK * cellPx);
            drawChunkFog(ctx, chunk, dx, dy, cellPx);
        }
    }
    ctx.restore();
    pruneChunks(protect);
    frame += 1;
    bakedThisFrame = 0;
    lastDrawMs = performance.now() - started;
    state.frontierDrawMs = Math.round(lastDrawMs * 10) / 10;
    state.frontierStats = frontierChunkStats();
    return true;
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
