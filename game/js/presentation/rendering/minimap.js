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
import { frontierEnabled, frontierExploredAt, sampleFrontier } from '../../world/frontier.js';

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

function legacyColor(x, y, sea) {
    const h = state.heightMap
        ? state.heightMap[
            Math.min(state.terrainPixH - 1, Math.floor((y + 0.5) * state.terrainResolution)) * state.terrainPixW
            + Math.min(state.terrainPixW - 1, Math.floor((x + 0.5) * state.terrainResolution))
        ] : 0;
    if (h < sea) return '#0c4a6e';
    if (h < sea + 0.02) return '#c2b280';
    if (h < BIOME.FOREST) return '#365314';
    if (h < BIOME.ROCK) return '#166534';
    return '#6e6e6e';
}

function biomeColor(biome) {
    const key = String(biome || '');
    if (key === 'ocean' || key === 'deep_ocean' || key === 'shallow_water') return '#0c4a6e';
    if (key === 'beach' || key === 'coast') return '#c2b280';
    if (key === 'snow' || key === 'tundra') return '#d7e0dd';
    if (key === 'desert' || key === 'steppe') return '#b59a5e';
    if (key === 'swamp' || key === 'wetland') return '#3f5a3a';
    if (key === 'taiga') return '#2c4a3a';
    if (key === 'mountain' || key === 'rock') return '#76756d';
    if (key === 'forest' || key === 'woodland') return '#28512a';
    return '#4f6b32';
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
            mctx.fillStyle = inside ? legacyColor(x, y, sea) : 'rgb(64, 92, 56)';
            if (!inside) {
                // A single sample is enough for a 1.5 px minimap cell. The
                // full biome palette stays in the world bake, not here.
                const sample = sampleFrontier(x, y);
                if (sample) mctx.fillStyle = biomeColor(sample.biome);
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

    const labels = ['', 'L1', 'L2', 'L3', 'L4'];
    mctx.fillStyle = '#fcd34d';
    mctx.font = 'bold 9px monospace';
    mctx.fillText(labels[state.zoomLevel], 3, 10);
}
