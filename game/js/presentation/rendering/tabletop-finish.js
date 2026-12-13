// ═══════════════════════════════════════════════════════════════
//  TABLETOP FINISH — the atlas sheet over the shipped terrain bake
//  One cached, bounded plate carries parchment, ink coastlines,
//  contours and watercolour water. The Canvas path reuses it as a CSS
//  compositor layer between the cached terrain and the game canvas; the
//  WebGL path draws one cropped image. The paper tint and grain are CSS.
// ═══════════════════════════════════════════════════════════════

import { CELL, WORLD_W, WORLD_H } from '../../core/config.js';
import { state } from '../../core/state.js';
import { TABLETOP, tabletopEnabled } from './tabletop-palette.js';

// One contract for the plate size and its two visible thresholds. The docs and
// the browser proofs read these values, so a tuning change cannot leave the
// Canvas compositor and the WebGL cropped draw on different limits.
export const TABLETOP_PLATE_LIMITS = Object.freeze({
    maxPixels: 1024,
    minRenderScale: 0.85,
    maxZoom: 0.88,
    fadeSpan: 0.33,
    opacity: 0.82,
});
const PLATE_MAX = TABLETOP_PLATE_LIMITS.maxPixels;
const PLATE_MIN_RENDER_SCALE = TABLETOP_PLATE_LIMITS.minRenderScale;
const PLATE_MAX_ZOOM = TABLETOP_PLATE_LIMITS.maxZoom;
const PLATE_FADE_SPAN = TABLETOP_PLATE_LIMITS.fadeSpan;
const PLATE_OPACITY = TABLETOP_PLATE_LIMITS.opacity;

let plate = null;
let plateSeed = null;
let plateVersion = null;
let plateCanvasW = 0;
let plateCanvasH = 0;
let platePixW = 0;
let platePixH = 0;
let plateSea = null;
let finishBuilds = 0;
let finishDraws = 0;
let plateDraws = 0;
let plateLayer = null;
let plateLayerPlate = null;

// The cached plate is a legacy-height-map image. It may only be composited
// while the whole viewport is inside that map; otherwise its parchment and
// contours are stretched over frontier ground.
export function legacyPlateView(camera, canvas, zoom) {
    if (!camera || !canvas || !(zoom > 0)) return false;
    // The camera is measured in backing pixels. Reading clientWidth here forced
    // style and layout on every pan frame after the detail layer wrote its
    // mask; the backing size is the same value without touching the DOM.
    const viewW = canvas.width / zoom;
    const viewH = canvas.height / zoom;
    return camera.x >= 0 && camera.y >= 0
        && camera.x + viewW <= WORLD_W * CELL
        && camera.y + viewH <= WORLD_H * CELL;
}

export function tabletopFinishStatsForTest() {
    return { builds: finishBuilds, draws: finishDraws, plateDraws, width: plate?.width || 0, height: plate?.height || 0 };
}

function hash2(x, y) {
    let h = Math.imul(x + 1, 374761393) ^ Math.imul(y + 1, 668265263);
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    return (h ^ (h >>> 16)) >>> 0;
}

// The plate covers the same ground as the baked terrain canvas. It is capped
// at 1024 px on the long edge: a standard realm is 1:1, while a colossal one
// gets a coarser sheet instead of a second full-resolution canvas. The plate
// is built once per seed/terrain and reused by every frame and zoom.
function buildPlate() {
    const tc = state.terrainCanvas;
    if (!tc || !state.heightMap) return null;
    const scale = Math.min(1, PLATE_MAX / Math.max(tc.width, tc.height));
    const width = Math.max(96, Math.round(tc.width * scale));
    const height = Math.max(96, Math.round(tc.height * scale));
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) return null;

    const image = ctx.createImageData(width, height);
    const data = image.data;
    const heights = state.heightMap;
    const hw = Math.max(1, Number(state.terrainPixW) || width);
    const hh = Math.max(1, Number(state.terrainPixH) || height);
    const sea = Number.isFinite(Number(state.seaLevel)) ? Number(state.seaLevel) : 0.33;
    const xStep = tc.width / width;
    const yStep = tc.height / height;
    const {
        land: landTone, sea: seaTone, contour: contourTone, hatch: hatchTone,
        coastLand: coastLandTone, coastSea: coastSeaTone, wave: waveTone,
        landAlpha, seaAlpha, contourAlpha, hatchAlpha, coastAlpha, waveAlpha
    } = TABLETOP.plate;

    for (let y = 0; y < height; y++) {
        const ty = Math.min(hh - 1, Math.floor((y + 0.5) * yStep));
        const row = ty * hw;
        const rowUp = Math.max(0, ty - 1) * hw;
        const rowDown = Math.min(hh - 1, ty + 1) * hw;
        for (let x = 0; x < width; x++) {
            const tx = Math.min(hw - 1, Math.floor((x + 0.5) * xStep));
            const h = heights[row + tx];
            if (!Number.isFinite(h)) continue;

            const hL = heights[row + Math.max(0, tx - 1)];
            const hR = heights[row + Math.min(hw - 1, tx + 1)];
            const hU = heights[rowUp + tx];
            const hD = heights[rowDown + tx];
            const land = h >= sea;
            const landL = hL >= sea;
            const landR = hR >= sea;
            const landU = hU >= sea;
            const landD = hD >= sea;
            const coast = land !== landL || land !== landR || land !== landU || land !== landD;

            // Parchment sheet and watercolour basin. The plate is translucent
            // and drawn source-over, so the original biome colour still supplies
            // the local hue while the paper supplies the warm atlas cast.
            let r = land ? landTone[0] : seaTone[0];
            let g = land ? landTone[1] : seaTone[1];
            let b = land ? landTone[2] : seaTone[2];
            let a = land ? landAlpha : seaAlpha;

            const grain = (hash2(x, y) % 17) - 8;
            r += grain;
            g += grain;
            b += grain * 0.55;

            const stain = Math.sin(x * 0.047 + y * 0.073) * 4
                + Math.sin(x * 0.013 - y * 0.019) * 3;
            r += stain;
            g += stain * 0.8;
            b += stain * 0.4;

            if (!land) {
                // Broken wave dashes: horizontal ink strokes with a slow phase
                // drift, a standard mark on painted sea charts.
                const wave = (y + Math.round(Math.sin(x * 0.09) * 3)) % 11;
                if (wave === 0 && x % 7 < 4) {
                    r = waveTone[0]; g = waveTone[1]; b = waveTone[2]; a = waveAlpha;
                }
            } else {
                // Contours every 1/60 of the height field. Comparing the band
                // against west and north gives a continuous one-pixel ink line
                // in the baked sheet, with no per-frame path tracing.
                const band = Math.floor(h * 60);
                const bandL = Math.floor(hL * 60);
                const bandU = Math.floor(hU * 60);
                if (band !== bandL || band !== bandU) {
                    r = contourTone[0]; g = contourTone[1]; b = contourTone[2]; a = contourAlpha;
                }
                // Short hatch marks on the steeper faces. They are sparser than
                // the contours so hills read as relief, not as noise.
                const rise = (h - hL) * 0.5 + (h - hU) * 0.5;
                if (rise > 0.0045 && ((x + y * 2) % 5) < 2) {
                    r = hatchTone[0]; g = hatchTone[1]; b = hatchTone[2]; a = hatchAlpha;
                }
            }

            if (coast) {
                const coastTone = land ? coastLandTone : coastSeaTone;
                r = coastTone[0]; g = coastTone[1]; b = coastTone[2]; a = coastAlpha;
            }

            const i = (y * width + x) * 4;
            data[i] = r < 0 ? 0 : r > 255 ? 255 : r;
            data[i + 1] = g < 0 ? 0 : g > 255 ? 255 : g;
            data[i + 2] = b < 0 ? 0 : b > 255 ? 255 : b;
            data[i + 3] = a;
        }
    }
    ctx.putImageData(image, 0, 0);
    finishBuilds += 1;
    return canvas;
}

function ensurePlate() {
    const tc = state.terrainCanvas;
    if (!tc || !state.heightMap) return null;
    // Scalar comparisons, not a joined key: this runs every frame and must not
    // allocate a string or an array on the hot path.
    if (plate
        && plateSeed === state.worldSeed
        && plateVersion === state.terrainVersion
        && plateCanvasW === tc.width
        && plateCanvasH === tc.height
        && platePixW === state.terrainPixW
        && platePixH === state.terrainPixH
        && plateSea === state.seaLevel) {
        return plate;
    }
    plate = buildPlate();
    plateSeed = state.worldSeed;
    plateVersion = state.terrainVersion;
    plateCanvasW = tc.width;
    plateCanvasH = tc.height;
    platePixW = state.terrainPixW;
    platePixH = state.terrainPixH;
    plateSea = state.seaLevel;
    return plate;
}

function ensurePlateLayer(finish) {
    const canvas = state.canvas;
    const parent = canvas?.parentElement;
    if (!canvas || !parent) return null;
    if (!plateLayer) {
        plateLayer = document.createElement("div");
        plateLayer.className = "tabletop-plate-layer";
        plateLayer.setAttribute("aria-hidden", "true");
    }
    if (plateLayer.parentElement !== parent || plateLayer.nextElementSibling !== canvas) {
        parent.insertBefore(plateLayer, canvas);
    }
    if (plateLayerPlate !== finish) {
        plateLayer.style.backgroundImage = `url("${finish.toDataURL("image/png")}")`;
        plateLayerPlate = finish;
    }
    return plateLayer;
}

function hidePlateLayer() {
    if (!plateLayer) return;
    plateLayer.style.display = "none";
    // Reset the last shown opacity too. Otherwise the hidden layer keeps a
    // stale alpha, and a later show starts from the value of the previous one.
    plateLayer.style.opacity = "0";
}

export function drawTabletopFinish(ctx, canvas, camera, zoom) {
    if (!tabletopEnabled() || !canvas) {
        hidePlateLayer();
        return false;
    }
    // The contour plate is the expensive part of the finish. At a reduced
    // render scale the player has already asked for a lighter frame, so the
    // sheet degrades to the CSS paper layer and the live object kit instead of
    // spending the whole budget on one full-screen image blend.
    // Above settlement range the live object kit, terrain detail and paper
    // grain own the sheet; keeping a landscape plate there washed the town into
    // beige. The plate stops before the rooftop handoff.
    // While a zoom or pan is still serving the previous raster, the plate is
    // stretched over a stale layer and turns the whole map into a pale sheet.
    // The one exception is a hidden terrain layer while a resized surface is
    // rebuilt: the plate is the complete fallback then, so the player never
    // sees the dark cold-build fill through the gap.
    const terrainHidden = state.terrainCanvasEl?.style?.opacity === "0";
    // A resize keeps a copy of the last real ground over the stage. It is a
    // ground fallback, not an atlas fallback, so do not stack the plate on it.
    const resizeFallback = Boolean(state.terrainResizeFallback?.isConnected);
    const terrainTransform = String(state.terrainCanvasEl?.style?.transform || "").trim();
    const terrainSettled = state.mapPanning !== true
        && (terrainHidden || !terrainTransform || terrainTransform === "translate(0px, 0px) scale(1)");
    const plateAllowed = terrainSettled && !resizeFallback
        && (Number(state.renderScale) || 1) >= PLATE_MIN_RENDER_SCALE
        && (terrainHidden || zoom < PLATE_MAX_ZOOM);
    const tc = state.terrainCanvas;
    const finish = plateAllowed ? ensurePlate() : null;
    const plateAlpha = terrainHidden
        ? 1
        : Math.max(0, Math.min(1, (PLATE_MAX_ZOOM - zoom) / PLATE_FADE_SPAN));

    // In the Canvas path the baked terrain is already a cached DOM layer
    // below the game canvas. Put the plate on its own compositor layer
    // between them: the plate stays above the terrain detail and below every
    // road, field and entity, but the per-frame full-screen alpha blend is
    // gone. The WebGL path still draws the cropped plate on the game canvas.
    // The cached plate is built from the legacy height map. It is only valid
    // while the whole viewport sits inside that map; stretching it over the
    // endless frontier painted a giant parchment contour blob over real
    // mountains. Frontier keeps the CSS paper tint and the live object kit.
    const legacyView = legacyPlateView(camera, canvas, zoom);
    if (finish && plateAlpha > 0.01 && legacyView && state.terrainMode === "canvas"
        && state.terrainCanvasEl) {
        const layer = ensurePlateLayer(finish);
        if (layer) {
            const terrain = state.terrainCanvasEl;
            layer.style.display = "block";
            layer.style.opacity = String(terrainHidden ? 1 : plateAlpha * PLATE_OPACITY);
            layer.style.transform = terrainHidden ? "none" : (terrain.style.transform || "none");
            layer.style.transformOrigin = terrainHidden ? "0 0" : (terrain.style.transformOrigin || "0 0");
            plateDraws += 1;
            finishDraws += 1;
            return true;
        }
    }
    hidePlateLayer();

    const res = Number(state.terrainResolution) || 1;
    const pxPerWorld = CELL * zoom;
    const srcPerScreen = tc && finish
        ? (res / pxPerWorld) * (finish.width / tc.width)
        : 0;

    let sx = 0, sy = 0, sw = 0, sh = 0, dx = 0, dy = 0, dw = 0, dh = 0;
    if (tc && finish && srcPerScreen > 0) {
        const srcX = camera.x * srcPerScreen;
        const srcY = camera.y * srcPerScreen;
        sx = Math.max(0, Math.floor(srcX));
        sy = Math.max(0, Math.floor(srcY));
        if (sx < finish.width && sy < finish.height) {
            sw = Math.min(finish.width - sx, Math.ceil(canvas.width * srcPerScreen) + 2);
            sh = Math.min(finish.height - sy, Math.ceil(canvas.height * srcPerScreen) + 2);
            dx = (sx - srcX) / srcPerScreen;
            dy = (sy - srcY) / srcPerScreen;
            dw = sw / srcPerScreen;
            dh = sh / srcPerScreen;
        }
    }

    ctx.save();
    ctx.imageSmoothingEnabled = true;
    // The baked plate covers the legacy core. Frontier ground is an endless
    // procedural field, so it keeps the CSS paper layer and object kit now and
    // will receive its own ink plate when the chunk engine lands; the player
    // never sees a hard change of sheet at the old edge.
    if (plateAlpha > 0.01 && plateAllowed && sw > 0 && sh > 0) {
        // The plate is a landscape-scale drawing. At rooftop range its 4-tile
        // pixels would blur the whole town into beige, so it fades to zero by
        // 0.88 and the live object kit, terrain detail and paper grain carry
        // the sheet.
        // Source-over, not multiply: a full-screen multiply blend on a software
        // canvas is the single most expensive part of the finish. The plate is
        // already translucent, so the terrain still reads through it.
        ctx.globalCompositeOperation = "source-over";
        ctx.globalAlpha = terrainHidden ? 1 : plateAlpha * PLATE_OPACITY;
        ctx.drawImage(finish, sx, sy, sw, sh, dx, dy, dw, dh);
        ctx.globalAlpha = 1;
        plateDraws += 1;
    }

    // The paper tint and grain are a CSS layer over the map (map-chrome.js).
    // In Canvas mode the plate is a cached compositor layer; in WebGL mode
    // this path draws one cropped image. At a reduced render scale the plate
    // is skipped entirely; the sheet, frame and object kit remain.
    ctx.restore();
    finishDraws += 1;
    return true;
}
