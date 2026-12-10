// ═══════════════════════════════════════════════════════════════
//  TABLETOP FINISH — the atlas sheet over the shipped terrain bake
//  One cached, bounded plate carries parchment, ink coastlines,
//  contours and watercolour water. The live pass draws one cropped
//  image; the paper tint and grain are a CSS layer. It allocates nothing.
// ═══════════════════════════════════════════════════════════════

import { CELL } from '../../core/config.js';
import { state } from '../../core/state.js';
import { tabletopEnabled } from './tabletop-palette.js';

const PLATE_MAX = 1024;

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

export function invalidateTabletopFinish() {
    plate = null;
    plateSeed = null;
    plateVersion = null;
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
            let r = land ? 232 : 172;
            let g = land ? 216 : 194;
            let b = land ? 181 : 188;
            let a = land ? 156 : 148;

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
                    r = 96; g = 122; b = 121; a = 104;
                }
            } else {
                // Contours every 1/60 of the height field. Comparing the band
                // against west and north gives a continuous one-pixel ink line
                // in the baked sheet, with no per-frame path tracing.
                const band = Math.floor(h * 60);
                const bandL = Math.floor(hL * 60);
                const bandU = Math.floor(hU * 60);
                if (band !== bandL || band !== bandU) {
                    r = 94; g = 78; b = 55; a = 208;
                }
                // Short hatch marks on the steeper faces. They are sparser than
                // the contours so hills read as relief, not as noise.
                const rise = (h - hL) * 0.5 + (h - hU) * 0.5;
                if (rise > 0.0045 && ((x + y * 2) % 5) < 2) {
                    r = 108; g = 88; b = 61; a = 58;
                }
            }

            if (coast) {
                r = land ? 58 : 52;
                g = land ? 48 : 58;
                b = land ? 34 : 55;
                a = 238;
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

export function drawTabletopFinish(ctx, canvas, camera, zoom) {
    if (!tabletopEnabled() || !canvas) return false;
    // The contour plate is the expensive part of the finish. At a reduced
    // render scale the player has already asked for a lighter frame, so the
    // sheet degrades to the CSS paper layer and the live object kit instead of
    // spending the whole budget on one full-screen image blend.
    // Above settlement range the live object kit, terrain detail and paper
    // grain own the sheet; keeping a landscape plate there washed the town into
    // beige. The plate stops before the rooftop handoff.
    const plateAllowed = (Number(state.renderScale) || 1) >= 0.85 && zoom < 0.88;
    const tc = state.terrainCanvas;
    const finish = plateAllowed ? ensurePlate() : null;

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

    const plateAlpha = Math.max(0, Math.min(1, (0.88 - zoom) / 0.33));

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
        ctx.globalAlpha = plateAlpha * 0.82;
        ctx.drawImage(finish, sx, sy, sw, sh, dx, dy, dw, dh);
        ctx.globalAlpha = 1;
        plateDraws += 1;
    }

    // The paper tint and grain are a CSS layer over the map (map-chrome.js),
    // so the canvas path only pays for the contour plate. At a reduced render
    // scale the plate is skipped entirely; the sheet, frame and object kit
    // remain, and the low-end frame budget stays free of a full-screen blend.
    ctx.restore();
    finishDraws += 1;
    return true;
}
