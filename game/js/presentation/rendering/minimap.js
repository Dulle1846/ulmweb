// ═══════════════════════════════════════════════════════════════
//  MINIMAP — local window, regional overview, known places, viewport
//
//  The founded realm keeps the whole-map view it always had. An
//  endless realm has two live views: a local window around the camera
//  and a regional overview that pulls in every known place, explored
//  ground and the current camera position. Unknown land is marked
//  with dark hatching instead of pretending to be terrain.
// ═══════════════════════════════════════════════════════════════

import { WORLD_W, WORLD_H, CELL, BIOME } from '../../core/config.js';
import { TYPE } from '../../core/types.js';
import { state } from '../../core/state.js';
import { getHazardTerrainAt } from '../../systems/hazard-scars.js';
import { terrainColor } from '../../world/terrain-model.js';
import { BIOME_MAP_ORDER, BIOME_TINT_COLORS, BIOME_WATER_TINT_COLORS } from '../../world/biome-generation.js';
import { frontierEnabled, frontierExploredAt, sampleFrontier } from '../../world/frontier.js';
import { collectImportantPlaces } from '../../world/chunk-streamer.js';

const BIOME_INDEX = new Map(BIOME_MAP_ORDER.map((biome, index) => [biome, index]));
const MAP_SIZE = 140;

let minimapTerrainCanvas = null;
let minimapTerrainCtx = null;
let minimapTerrainKey = "";
let minimapFrontierBuiltAt = 0;
let minimapFrontierX = NaN;
let minimapFrontierY = NaN;
let minimapFrontierSpan = NaN;
let lastProjection = null;
let lastMarkers = [];

function ensureSurface() {
    if (!minimapTerrainCanvas) {
        minimapTerrainCanvas = document.createElement('canvas');
        minimapTerrainCanvas.width = MAP_SIZE;
        minimapTerrainCanvas.height = MAP_SIZE;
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
    mctx.fillRect(0, 0, MAP_SIZE, MAP_SIZE);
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

function drawUnknownFog(mctx, regional) {
    mctx.fillStyle = regional ? '#081310' : '#07100c';
    mctx.fillRect(0, 0, MAP_SIZE, MAP_SIZE);
    // Hatching is the "not charted yet" marker. It is deliberately quiet so
    // discovered ground still reads as the map's picture.
    mctx.strokeStyle = regional ? 'rgba(148, 163, 184, 0.09)' : 'rgba(148, 163, 184, 0.065)';
    mctx.lineWidth = 1;
    mctx.beginPath();
    const stride = regional ? 10 : 12;
    for (let offset = -MAP_SIZE; offset < MAP_SIZE; offset += stride) {
        mctx.moveTo(offset, MAP_SIZE);
        mctx.lineTo(offset + MAP_SIZE, 0);
    }
    mctx.stroke();
    // Small dots break up the pattern without adding per-frame fill work.
    mctx.fillStyle = regional ? 'rgba(148, 163, 184, 0.11)' : 'rgba(148, 163, 184, 0.08)';
    for (let y = 5; y < MAP_SIZE; y += 14) {
        for (let x = 5 + ((y / 14) % 2) * 7; x < MAP_SIZE; x += 14) {
            mctx.fillRect(x, y, 1, 1);
        }
    }
}

// Windowed terrain for the endless frontier. The cache key includes the window
// origin and span, and a stationary window refreshes on a slow cadence so new
// explored ground appears without rebuilding on every survey tick.
function frontierTerrain(x0, y0, spanX, spanY, sea, regional) {
    const mctx = ensureSurface();
    const key = [
        'frontier', regional ? 'region' : 'local',
        x0.toFixed(1), y0.toFixed(1), spanX.toFixed(1), spanY.toFixed(1), sea,
        Number(state.worldSeed) || 0,
        Number(state.terrainVersion) || 0,
        regional ? 0 : Number(state.frontier?.revision) || 0,
    ].join("|");
    const now = performance.now();
    const refreshMs = regional ? 1800 : 700;
    const moved = !Number.isFinite(minimapFrontierX)
        || Math.abs(x0 - minimapFrontierX) >= (regional ? spanX * 0.04 : 10)
        || Math.abs(y0 - minimapFrontierY) >= (regional ? spanY * 0.04 : 10)
        || Math.abs(spanX - minimapFrontierSpan) > 0.5;
    const sameKey = key === minimapTerrainKey;
    if (sameKey && !moved && now - minimapFrontierBuiltAt < refreshMs) return minimapTerrainCanvas;
    if (!sameKey && !moved && now - minimapFrontierBuiltAt < 250) return minimapTerrainCanvas;
    minimapFrontierBuiltAt = now;
    minimapFrontierX = x0;
    minimapFrontierY = y0;
    minimapFrontierSpan = spanX;
    minimapTerrainKey = key;
    drawUnknownFog(mctx, regional);
    const W = Number(state.worldW) || WORLD_W;
    const H = Number(state.worldH) || WORLD_H;
    const sx = MAP_SIZE / spanX;
    const sy = MAP_SIZE / spanY;
    // Two-pixel sampling keeps the overview bounded (~4,900 samples) on the
    // low-end profile. Regional pixels touch a wider ground sample, matching
    // the summarised nature of the overview.
    for (let py = 0; py < MAP_SIZE; py += 2) {
        for (let px = 0; px < MAP_SIZE; px += 2) {
            const x = Math.floor(x0 + ((px + 1) / sx));
            const y = Math.floor(y0 + ((py + 1) / sy));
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
    const edgeX = (0 - x0) * sx;
    const edgeY = (0 - y0) * sy;
    const edgeW = W * sx;
    const edgeH = H * sy;
    if (edgeX + edgeW > 0 && edgeY + edgeH > 0 && edgeX < MAP_SIZE && edgeY < MAP_SIZE) {
        mctx.strokeStyle = 'rgba(228, 189, 114, 0.35)';
        mctx.lineWidth = 1;
        mctx.strokeRect(edgeX, edgeY, edgeW, edgeH);
        if (edgeW > 26 && edgeH > 14) {
            mctx.fillStyle = 'rgba(228, 189, 114, 0.7)';
            mctx.font = 'bold 7px monospace';
            mctx.fillText('START', Math.max(1, edgeX + 2), Math.max(8, edgeY + 8));
        }
    }
    return minimapTerrainCanvas;
}

function placeColor(place) {
    if (place.kind === 'battle') return '#fb7185';
    if (place.kind === 'construction') return '#facc15';
    if (place.kind === 'trade') return '#38bdf8';
    if (place.kind === 'expedition') return '#c4b5fd';
    if (place.kind === 'event') return '#f0abfc';
    if (place.kind === 'settlement') return '#ffd76a';
    return place.color || '#f2c744';
}

function drawPlaceMarker(mctx, place, px, py, regional) {
    const color = placeColor(place);
    const r = place.kind === 'settlement' ? 3.2 : 2.4;
    mctx.save();
    mctx.translate(Math.round(px), Math.round(py));
    mctx.fillStyle = 'rgba(0,0,0,0.55)';
    mctx.beginPath();
    mctx.arc(0, 0, r + 2.2, 0, Math.PI * 2);
    mctx.fill();
    mctx.fillStyle = color;
    mctx.strokeStyle = '#07100c';
    mctx.lineWidth = 0.8;
    if (place.kind === 'battle') {
        mctx.beginPath();
        mctx.arc(0, 0, r, 0, Math.PI * 2);
        mctx.fill();
    } else if (place.kind === 'construction') {
        mctx.fillRect(-r, -r, r * 2, r * 2);
    } else if (place.kind === 'expedition') {
        mctx.beginPath();
        mctx.moveTo(0, -r - 1); mctx.lineTo(r + 0.6, r); mctx.lineTo(-r - 0.6, r);
        mctx.closePath(); mctx.fill();
    } else if (place.kind === 'trade') {
        mctx.beginPath();
        mctx.moveTo(0, -r - 1); mctx.lineTo(r + 0.6, 0); mctx.lineTo(0, r + 1); mctx.lineTo(-r - 0.6, 0);
        mctx.closePath(); mctx.fill();
    } else {
        // Settlements, keeps and event points use a bright diamond with a
        // dark centre so they stay legible on snow, water and forest alike.
        mctx.beginPath();
        mctx.moveTo(0, -r - 1.4); mctx.lineTo(r + 1, 0); mctx.lineTo(0, r + 1.4); mctx.lineTo(-r - 1, 0);
        mctx.closePath(); mctx.fill();
        if (place.kind === 'settlement') {
            mctx.fillStyle = '#2b1d0b';
            mctx.fillRect(-1, -1, 2, 2);
        }
    }
    mctx.restore();
    if (regional && place.kind === 'settlement' && place.priority >= 1000) {
        mctx.fillStyle = 'rgba(255, 235, 179, 0.9)';
        mctx.font = 'bold 6px monospace';
        mctx.textAlign = 'left';
        const label = String(place.label || 'Keep').slice(0, 11).toUpperCase();
        const lx = Math.min(MAP_SIZE - 41, Math.max(2, Math.round(px) + 6));
        const ly = Math.min(MAP_SIZE - 2, Math.max(7, Math.round(py) - 4));
        mctx.fillStyle = 'rgba(5, 10, 9, 0.62)';
        mctx.fillRect(lx - 1, ly - 6, mctx.measureText(label).width + 4, 8);
        mctx.fillStyle = '#ffeab3';
        mctx.fillText(label, lx + 1, ly);
        mctx.textAlign = 'left';
    }
}

export function minimapViewMode() {
    return state.minimapView === 'region' ? 'region' : 'local';
}

export function setMinimapViewMode(mode, { refresh = true } = {}) {
    state.minimapView = mode === 'region' ? 'region' : 'local';
    syncMinimapControlLabels();
    if (refresh) {
        minimapTerrainKey = '';
        updateMinimap();
    }
    return state.minimapView;
}

export function toggleMinimapViewMode() {
    return setMinimapViewMode(minimapViewMode() === 'region' ? 'local' : 'region');
}

export function syncMinimapControlLabels() {
    if (typeof document === 'undefined') return;
    const toggle = document.getElementById('minimap-view-toggle');
    const region = minimapViewMode() === 'region';
    if (toggle) {
        toggle.textContent = region ? 'LOCAL' : 'REGION';
        toggle.setAttribute('aria-pressed', String(region));
        toggle.title = region ? 'Switch to the local map window' : 'Open the regional overview';
        toggle.setAttribute('aria-label', region ? 'Show local minimap view' : 'Show regional overview');
    }
}

// Pixel-to-tile lookup for real pointer input on the minimap canvas.
export function minimapPlaceAtFraction(fx, fy) {
    if (!lastProjection) return null;
    const px = fx * MAP_SIZE, py = fy * MAP_SIZE;
    let best = null, bestDistance = Infinity;
    for (const marker of lastMarkers) {
        const dx = marker.px - px, dy = marker.py - py;
        const distance = Math.hypot(dx, dy);
        const reach = marker.radius + 3.5;
        if (distance <= reach && (distance < bestDistance || (distance === bestDistance && marker.place.priority > (best?.place.priority || 0)))) {
            bestDistance = distance;
            best = marker;
        }
    }
    return best ? best.place : null;
}

export function minimapTileAtFraction(fx, fy) {
    if (!lastProjection) return null;
    const p = lastProjection;
    const x = p.x0 + Math.max(0, Math.min(1, fx)) * p.spanX;
    const y = p.y0 + Math.max(0, Math.min(1, fy)) * p.spanY;
    return { x, y, tx: Math.floor(x), ty: Math.floor(y) };
}

export function minimapProjectionSnapshot() {
    if (!lastProjection) return null;
    return {
        mode: lastProjection.mode,
        x0: lastProjection.x0, y0: lastProjection.y0,
        spanX: lastProjection.spanX, spanY: lastProjection.spanY,
        places: lastMarkers.length,
        placesList: lastMarkers.map(marker => ({
            id: marker.place.id, kind: marker.place.kind, label: marker.place.label,
            x: marker.place.x, y: marker.place.y, px: marker.px, py: marker.py,
        })),
        camera: lastProjection.camera,
    };
}

export function updateMinimap() {
    const mctx = state.minimapCtx;
    if (!mctx) return;

    const mw = MAP_SIZE;
    const mh = MAP_SIZE;
    const W = Number(state.worldW) || WORLD_W;
    const H = Number(state.worldH) || WORLD_H;
    const sea = Number(state.seaLevel) || BIOME.SHALLOW_WATER;
    const endless = frontierEnabled();
    const cameraTileX = state.canvas ? (state.camera.x + state.canvas.width / 2) / (CELL * state.zoom) : W / 2;
    const cameraTileY = state.canvas ? (state.camera.y + state.canvas.height / 2) / (CELL * state.zoom) : H / 2;
    const places = collectImportantPlaces();
    let mode = minimapViewMode();

    let x0 = 0, y0 = 0, spanX = W, spanY = H;
    if (endless) {
        if (mode === 'region') {
            // Regional overview: include the realm, all known places and the
            // current camera. Bounds snap to a coarse grid so a slow pan does
            // not rebuild the whole overview on every tick.
            let minX = 0, minY = 0, maxX = W, maxY = H;
            const include = (x, y) => {
                if (!Number.isFinite(x) || !Number.isFinite(y)) return;
                minX = Math.min(minX, x); maxX = Math.max(maxX, x);
                minY = Math.min(minY, y); maxY = Math.max(maxY, y);
            };
            include(cameraTileX, cameraTileY);
            for (const place of places) include(place.x, place.y);
            const reach = Math.max(maxX - minX, maxY - minY) + 240;
            let span = Math.max(900, reach * 1.14);
            const step = Math.pow(2, Math.max(5, Math.floor(Math.log2(span / 10))));
            span = Math.ceil(span / step) * step;
            const centreX = Math.round(((minX + maxX) / 2) / step) * step;
            const centreY = Math.round(((minY + maxY) / 2) / step) * step;
            x0 = centreX - span / 2;
            y0 = centreY - span / 2;
            spanX = span;
            spanY = span;
            mctx.drawImage(frontierTerrain(x0, y0, spanX, spanY, sea, true), 0, 0, mw, mh);
        } else {
            const centreX = cameraTileX;
            const centreY = cameraTileY;
            const span = Math.max(240, Math.min(620, Math.max(W, H) * 1.8));
            x0 = centreX - span / 2;
            y0 = centreY - span / 2;
            spanX = span;
            spanY = span;
            mctx.drawImage(frontierTerrain(x0, y0, spanX, spanY, sea, false), 0, 0, mw, mh);
        }
    } else {
        mode = 'realm';
        mctx.drawImage(legacyTerrain(W, H, mw / W, mh / H, sea, Math.max(2, Math.floor(Math.max(W, H) / 64))), 0, 0);
    }

    const scaleX = mw / spanX;
    const scaleY = mh / spanY;
    const left = state.canvas ? state.camera.x / (CELL * state.zoom) : 0;
    const top = state.canvas ? state.camera.y / (CELL * state.zoom) : 0;
    const right = state.canvas ? (state.camera.x + state.canvas.width) / (CELL * state.zoom) : W;
    const bottom = state.canvas ? (state.camera.y + state.canvas.height) / (CELL * state.zoom) : H;
    if (endless) {
        lastProjection = {
            mode, x0, y0, spanX, spanY,
            camera: { left, top, right, bottom, tileX: cameraTileX, tileY: cameraTileY },
        };
    } else {
        lastProjection = { mode, x0, y0, spanX, spanY, camera: { left, top, right, bottom, tileX: cameraTileX, tileY: cameraTileY } };
    }

    // Ordinary entities stay as small dots. Important places are drawn on top
    // with their own shapes so a settlement, battle or expedition is readable.
    state.entities.forEach(e => {
        if (e.dead) return;
        if (endless && !(e.x >= 0 && e.y >= 0 && e.x < W && e.y < H && state.explored[Math.floor(e.x)]?.[Math.floor(e.y)])
            && !frontierExploredAt(e.x, e.y)) return;
        let color = '#eab308';
        if (typeof e.isEnemy === 'function' && e.isEnemy()) color = '#e11d48';
        if (e.type === TYPE.KEEP) color = '#f2c744';
        if (typeof e.isBuilding === 'function' && e.isBuilding() && e.type !== TYPE.KEEP) color = '#b8a37a';
        const px = (e.x - x0) * scaleX;
        const py = (e.y - y0) * scaleY;
        if (px < 0 || py < 0 || px > mw || py > mh) return;
        mctx.fillStyle = color;
        mctx.globalAlpha = 0.8;
        mctx.fillRect(Math.floor(px) - 1, Math.floor(py) - 1, 2, 2);
        mctx.globalAlpha = 1;
    });

    lastMarkers = [];
    const sortedPlaces = places.slice().sort((a, b) => a.priority - b.priority);
    for (const place of sortedPlaces) {
        const px = (place.x - x0) * scaleX;
        const py = (place.y - y0) * scaleY;
        if (px < -6 || py < -6 || px > mw + 6 || py > mh + 6) continue;
        drawPlaceMarker(mctx, place, px, py, mode === 'region');
        lastMarkers.push({
            place, px, py,
            radius: place.kind === 'settlement' ? 5 : 4,
        });
        if (lastMarkers.length >= 64) break;
    }

    // Current camera view. In the regional overview the rectangle can be tiny;
    // a minimum 2 px marker plus a halo keeps the camera visible anyway.
    const viewX = (left - x0) * scaleX;
    const viewY = (top - y0) * scaleY;
    const viewW = Math.max(1, (right - left) * scaleX);
    const viewH = Math.max(1, (bottom - top) * scaleY);
    mctx.strokeStyle = '#fcd34d';
    mctx.fillStyle = 'rgba(252, 211, 77, 0.14)';
    mctx.lineWidth = 1.5;
    if (viewW < 3 || viewH < 3) {
        const cx = Math.max(2, Math.min(mw - 2, viewX + viewW / 2));
        const cy = Math.max(2, Math.min(mh - 2, viewY + viewH / 2));
        mctx.beginPath();
        mctx.arc(cx, cy, 4, 0, Math.PI * 2);
        mctx.strokeStyle = 'rgba(252, 211, 77, 0.55)';
        mctx.stroke();
        mctx.fillStyle = '#fcd34d';
        mctx.fillRect(Math.round(cx) - 1, Math.round(cy) - 1, 3, 3);
    } else {
        mctx.fillRect(viewX, viewY, viewW, viewH);
        mctx.strokeRect(viewX, viewY, viewW, viewH);
    }

    // Mode, level and compass. Unknown ground is already hatched; the label
    // makes the two views self-explanatory at a glance.
    const level = Math.max(0, Math.min(9, Number(state.zoomLevel) || 0));
    mctx.font = 'bold 7px monospace';
    const tag = (mode === 'region' ? 'REGION' : mode === 'realm' ? 'REALM' : 'LOCAL') + (level ? ' · L' + level : '');
    mctx.fillStyle = 'rgba(5, 10, 9, 0.66)';
    mctx.fillRect(2, mh - 11, mctx.measureText(tag).width + 5, 9);
    mctx.fillStyle = '#fcd34d';
    mctx.fillText(tag, 4, mh - 4);
    mctx.fillStyle = 'rgba(5, 10, 9, 0.66)';
    mctx.fillRect(mw - 13, 2, 11, 11);
    mctx.fillStyle = '#f8fafc';
    mctx.fillText('N', mw - 10, 10);
    if (mode === 'region') {
        mctx.strokeStyle = 'rgba(148, 163, 184, 0.55)';
        mctx.lineWidth = 1;
        mctx.strokeRect(0.5, 0.5, mw - 1, mh - 1);
    }
}
