// ═══════════════════════════════════════════════════════════════
//  MINIMAP — terrain, structures, army and viewport
//
//  The founded realm keeps the whole-map view it always had. An
//  endless realm shows a local window around the king instead: the
//  former edge stays visible, and the window moves with the player
//  into generated land instead of pinning a dot to a rectangle.
// ═══════════════════════════════════════════════════════════════

import { WORLD_W, WORLD_H, CELL, BIOME } from '../../core/config.js';
import { TYPE } from '../../core/types.js';
import { state } from '../../core/state.js';
import { getHazardTerrainAt } from '../../systems/hazard-scars.js';
import { terrainColor } from '../../world/terrain-model.js';
import { BIOME_MAP_ORDER, BIOME_TINT_COLORS, BIOME_WATER_TINT_COLORS } from '../../world/biome-generation.js';
import { frontierEnabled, frontierExploredAt, sampleFrontier } from '../../world/frontier.js';

const BIOME_INDEX = new Map(BIOME_MAP_ORDER.map((biome, index) => [biome, index]));

let minimapTerrainCanvas = null;
let minimapTerrainCtx = null;
let minimapTerrainKey = "";
let minimapFrontierBuiltAt = 0;
let minimapFrontierX = NaN;
let minimapFrontierY = NaN;

function ensureSurface() {
    if (!minimapTerrainCanvas) {
        minimapTerrainCanvas = document.createElement('canvas');
        minimapTerrainCanvas.width = 140;
        minimapTerrainCanvas.height = 140;
        minimapTerrainCtx = minimapTerrainCanvas.getContext('2d', { alpha: false });
        minimapTerrainKey = "";
    }
    return minimapTerrainCtx;
}

// The minimap is a miniature of the baked ground, not a second art style. One
// palette recipe serves both the founded rectangle and the frontier, so the
// former edge can never show as a colour or saturation seam.
function paletteColor(h, m, t, x, y, sea, biomeIndex) {
    const climate = state.worldOptions?.climate || 'temperate';
    const color = terrainColor(h, m, t, x, y, climate, sea, 0, Number(state.worldSeed) || 1);
    const tint = h < sea
        ? BIOME_WATER_TINT_COLORS[biomeIndex] || BIOME_WATER_TINT_COLORS[0]
        : BIOME_TINT_COLORS[biomeIndex] || BIOME_TINT_COLORS[0];
    const wash = h < sea ? 0.11 : 0.155;
    let grain = Math.imul(x + 1, 374761393) ^ Math.imul(y + 1, 668265263);
    grain = ((grain ^ (grain >>> 13)) >>> 0) % 7 - 3;
    const channel = value => Math.max(0, Math.min(255, Math.round(value)));
    return 'rgb(' + channel(color[0] * (1 - wash) + tint[0] * wash + grain)
        + ',' + channel(color[1] * (1 - wash) + tint[1] * wash + grain)
        + ',' + channel(color[2] * (1 - wash) + tint[2] * wash + grain) + ')';
}

function legacySample(x, y) {
    const res = state.terrainResolution || 1;
    const pixW = Number(state.terrainPixW) || 1;
    const pixH = Number(state.terrainPixH) || 1;
    const px = Math.max(0, Math.min(pixW - 1, Math.floor((x + 0.5) * res)));
    const py = Math.max(0, Math.min(pixH - 1, Math.floor((y + 0.5) * res)));
    const index = py * pixW + px;
    const h = state.heightMap ? state.heightMap[index] : 0;
    const m = state.moistureMap?.[index] ?? 0.5;
    const t = state.temperatureMap?.[index] ?? 0.55;
    let biomeIndex = 0;
    const map = state.biomeIndexMap;
    if (map?.ids?.length) {
        const stride = Math.max(1, Number(map.stride) || 4);
        const bx = Math.max(0, Math.min(map.width - 1, Math.floor((px / res) / stride)));
        const by = Math.max(0, Math.min(map.height - 1, Math.floor((py / res) / stride)));
        biomeIndex = map.ids[by * map.width + bx] || 0;
    }
    return { h, m, t, biomeIndex };
}

function legacyColor(x, y, sea) {
    const sample = legacySample(x, y);
    return paletteColor(sample.h, sample.m, sample.t, x, y, sea, sample.biomeIndex);
}

function legacyTerrain(W, H, scaleX, scaleY, sea, step) {
    const mctx = ensureSurface();
    const key = [
        'legacy', W, H, step, sea,
        Number(state.terrainVersion) || 0,
        Number(state.exploredRevision) || 0,
        Number(state.worldSeed) || 0,
        Number(state.terrainResolution) || 0,
        Number(state.environmentalHazards?.scars?.revision) || 0,
    ].join("|");
    if (key === minimapTerrainKey) return minimapTerrainCanvas;
    minimapTerrainKey = key;
    mctx.fillStyle = '#052e16';
    mctx.fillRect(0, 0, 140, 140);
    for (let x = 0; x < W; x += step) {
        for (let y = 0; y < H; y += step) {
            if (!state.explored[x]?.[y]) continue;
            mctx.fillStyle = legacyColor(x, y, sea);
            const hazard = getHazardTerrainAt(x, y);
            if (hazard) {
                mctx.fillStyle = hazard.kind === 'lava' ? '#5b211b'
                    : hazard.kind === 'burnt' ? '#5a3e27'
                        : hazard.kind === 'flooded' ? '#3f6e7a'
                            : hazard.kind === 'lost' ? '#332f29' : '#5b3d67';
            }
            mctx.fillRect(
                Math.floor(x * scaleX),
                Math.floor(y * scaleY),
                Math.ceil(step * scaleX) + 1,
                Math.ceil(step * scaleY) + 1
            );
        }
    }
    return minimapTerrainCanvas;
}

// Windowed terrain for the endless frontier. The cache key includes the window
// origin, so a 1 Hz minimap tick that follows the king is still one small
// sample build, not a full-world pass.
function frontierTerrain(x0, y0, span, sea) {
    const mctx = ensureSurface();
    const key = [
        'frontier', x0, y0, span, sea,
        Number(state.worldSeed) || 0,
        Number(state.frontier?.revision) || 0,
        Number(state.terrainVersion) || 0,
    ].join("|");
    if (key === minimapTerrainKey) return minimapTerrainCanvas;
    // Exploration changes every survey tick. Rebuilding 4,900 field samples at
    // that cadence would put the minimap on the frame budget; a stationary
    // window refreshes at most every 700 ms, and a moving window only after it
    // has travelled ten tiles.
    const now = performance.now();
    const moved = !Number.isFinite(minimapFrontierX)
        || Math.abs(x0 - minimapFrontierX) >= 10 || Math.abs(y0 - minimapFrontierY) >= 10;
    if (!moved && now - minimapFrontierBuiltAt < 700) return minimapTerrainCanvas;
    minimapFrontierBuiltAt = now;
    minimapFrontierX = x0;
    minimapFrontierY = y0;
    minimapTerrainKey = key;
    const mw = 140, mh = 140;
    mctx.fillStyle = '#07100c';
    mctx.fillRect(0, 0, mw, mh);
    const step = Math.max(1, Math.floor(span / 90));
    const W = Number(state.worldW) || WORLD_W;
    const H = Number(state.worldH) || WORLD_H;
    for (let py = 0; py < mh; py += 2) {
        for (let px = 0; px < mw; px += 2) {
            const x = Math.floor(x0 + (px / mw) * span);
            const y = Math.floor(y0 + (py / mh) * span);
            const inside = x >= 0 && y >= 0 && x < W && y < H;
            const known = inside ? Boolean(state.explored[x]?.[y]) : frontierExploredAt(x, y);
            if (!known) continue;
            if (inside) {
                mctx.fillStyle = legacyColor(x, y, sea);
            } else {
                const sample = sampleFrontier(x + 0.5, y + 0.5);
                const biomeIndex = BIOME_INDEX.get(sample.biome) ?? 0;
                mctx.fillStyle = paletteColor(sample.h, sample.m, sample.t, x, y, sea, biomeIndex);
            }
            mctx.fillRect(px, py, 2, 2);
        }
    }
    // The former rectangle stays legible as the start region, not as a border.
    const edgeX = (0 - x0) / span * mw;
    const edgeY = (0 - y0) / span * mh;
    const edgeW = W / span * mw;
    const edgeH = H / span * mh;
    mctx.strokeStyle = 'rgba(228, 189, 114, 0.42)';
    mctx.lineWidth = 1;
    mctx.strokeRect(edgeX, edgeY, edgeW, edgeH);
    mctx.fillStyle = 'rgba(228, 189, 114, 0.75)';
    mctx.font = 'bold 7px monospace';
    mctx.fillText('START', Math.max(1, edgeX + 2), Math.max(8, edgeY + 8));
    return minimapTerrainCanvas;
}

export function updateMinimap() {
    const mctx = state.minimapCtx;
    if (!mctx) return;

    const mw = 140;
    const mh = 140;
    const W = Number(state.worldW) || WORLD_W;
    const H = Number(state.worldH) || WORLD_H;
    const sea = Number(state.seaLevel) || BIOME.SHALLOW_WATER;
    const endless = frontierEnabled();

    let x0 = 0, y0 = 0, spanX = W, spanY = H;
    if (endless) {
        const cameraX = (state.camera.x + state.canvas.width / 2) / (CELL * state.zoom);
        const cameraY = (state.camera.y + state.canvas.height / 2) / (CELL * state.zoom);
        // The minimap follows what the player is looking at, not the old keep:
        // the whole point of the endless window is to navigate the frontier.
        const centreX = cameraX;
        const centreY = cameraY;
        const span = Math.max(240, Math.min(620, Math.max(spanX, spanY) * 1.8));
        x0 = centreX - span / 2;
        y0 = centreY - span / 2;
        spanX = span;
        spanY = span;
        mctx.drawImage(frontierTerrain(x0, y0, span, sea), 0, 0);
    } else {
        mctx.drawImage(legacyTerrain(W, H, mw / W, mh / H, sea, Math.max(2, Math.floor(Math.max(W, H) / 64))), 0, 0);
    }

    const scaleX = mw / spanX;
    const scaleY = mh / spanY;
    state.entities.forEach(e => {
        if (e.dead) return;
        if (endless && !frontierExploredAt(e.x, e.y) && !(e.x >= 0 && e.y >= 0 && e.x < W && e.y < H && state.explored[Math.floor(e.x)]?.[Math.floor(e.y)])) return;
        let color = '#eab308';
        if (typeof e.isEnemy === 'function' && e.isEnemy()) color = '#e11d48';
        if (e.type === TYPE.KEEP) color = '#f2c744';
        if (typeof e.isBuilding === 'function' && e.isBuilding() && e.type !== TYPE.KEEP) color = '#b8a37a';
        const px = (e.x - x0) * scaleX;
        const py = (e.y - y0) * scaleY;
        if (px < 0 || py < 0 || px > mw || py > mh) return;
        mctx.fillStyle = color;
        mctx.fillRect(Math.floor(px) - 1, Math.floor(py) - 1, 3, 3);
    });

    const zoom = state.zoom;
    const left = state.camera.x / (CELL * zoom);
    const top = state.camera.y / (CELL * zoom);
    const right = (state.camera.x + state.canvas.width) / (CELL * zoom);
    const bottom = (state.camera.y + state.canvas.height) / (CELL * zoom);
    mctx.strokeStyle = '#fcd34d';
    mctx.lineWidth = 1.5;
    mctx.strokeRect(
        (left - x0) * scaleX,
        (top - y0) * scaleY,
        Math.max(1, (right - left) * scaleX),
        Math.max(1, (bottom - top) * scaleY)
    );

    // The zoom ladder can report a deeper level than the original four-label
    // table. Never print "undefined" on the map at the closest ground view.
    const level = Math.max(0, Math.min(9, Number(state.zoomLevel) || 0));
    mctx.fillStyle = '#fcd34d';
    mctx.font = 'bold 9px monospace';
    mctx.fillText(level ? 'L' + level : '', 3, 10);
}
