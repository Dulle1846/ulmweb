// Grove artwork loader and heirloom recolouring.
//
// Images are decoded once, then shared by every Atelier view. Heirloom foliage
// keeps its authored light and shade, with a seasonal colour wash laid over the
// same alpha silhouette; winter simply hides the leaves. Both the decoded
// images and the recoloured canvases use small LRUs so a tour through the
// gallery can never keep a pile of large strips alive.

import { GROUND_SOURCES, GROVE_COMPANION_COUNT, GROVE_GRAFT_LIMIT, GROVE_SOURCE_BY_ID } from './grove-art-data.js';

const imageCache = new Map();
const tintedCache = new Map();
const leafPatchCache = new Map();
const barkPatternCache = new Map();
const TINTED_LIMIT = 5;
const IMAGE_LIMIT = 24;

// The hand-drawn canopy is a mosaic of leaf clumps, not one flat shape. Sample
// its alpha once at a third scale, find the occupied crown box, then return the
// dense cells as reusable leaf patches. The generator owns where a cluster sits;
// the authored sheet still owns every pixel that makes it a leaf. Sampling at a
// third scale keeps this one-off read out of the low-end open budget.
// A narrow clip of the authored trunk base, repeated as bark texture. This is
// the one part of the old trunk sheet that survives naturally when the
// silhouette becomes generated: its hand-drawn grain still dresses the wood in
// every season, including the bare winter crown.
function barkPatternFor(key, image, frameW, height, pivotX, pivotY) {
    if (barkPatternCache.has(key)) return barkPatternCache.get(key);
    if (!image || !frameW || !height || typeof document === "undefined") return null;
    const sw = Math.max(6, Math.min(18, Math.round(frameW * 0.045)));
    const sh = Math.max(18, Math.min(64, Math.round(height * 0.24)));
    const sx = Math.max(0, Math.min(frameW - sw, Math.round(pivotX - sw / 2)));
    const sy = Math.max(0, Math.min(height - sh, Math.round(pivotY - sh * 0.86)));
    const canvas = document.createElement("canvas");
    canvas.width = sw;
    canvas.height = sh;
    const ctx = canvas.getContext("2d", { alpha: true });
    if (!ctx) return null;
    try {
        ctx.imageSmoothingEnabled = false;
        ctx.drawImage(image, sx, sy, sw, sh, 0, 0, sw, sh);
    } catch {
        return null;
    }
    const pattern = ctx.createPattern(canvas, "repeat");
    if (!pattern) return null;
    barkPatternCache.set(key, pattern);
    while (barkPatternCache.size > 12) {
        barkPatternCache.delete(barkPatternCache.keys().next().value);
    }
    return pattern;
}

function leafPatchesFor(key, image, frameW, height) {
    if (leafPatchCache.has(key)) return leafPatchCache.get(key);
    if (!image || !frameW || !height || typeof document === "undefined") return [];
    const sampleW = Math.max(18, Math.round(frameW / 3));
    const sampleH = Math.max(18, Math.round(height / 3));
    const canvas = document.createElement("canvas");
    canvas.width = sampleW;
    canvas.height = sampleH;
    const ctx = canvas.getContext("2d", { alpha: true, willReadFrequently: true });
    if (!ctx) return [];
    ctx.imageSmoothingEnabled = false;
    try {
        ctx.drawImage(image, 0, 0, frameW, height, 0, 0, sampleW, sampleH);
    } catch {
        return [];
    }
    let pixels;
    try {
        pixels = ctx.getImageData(0, 0, sampleW, sampleH).data;
    } catch {
        return [];
    }
    let minX = sampleW;
    let minY = sampleH;
    let maxX = -1;
    let maxY = -1;
    for (let y = 0; y < sampleH; y++) {
        for (let x = 0; x < sampleW; x++) {
            if (pixels[(y * sampleW + x) * 4 + 3] < 24) continue;
            if (x < minX) minX = x;
            if (x > maxX) maxX = x;
            if (y < minY) minY = y;
            if (y > maxY) maxY = y;
        }
    }
    if (maxX < minX || maxY < minY) return Object.freeze([]);
    const cols = 10;
    const rows = 8;
    const boxW = maxX - minX + 1;
    const boxH = maxY - minY + 1;
    const cellW = boxW / cols;
    const cellH = boxH / rows;
    const patches = [];
    for (let row = 0; row < rows; row++) {
        for (let col = 0; col < cols; col++) {
            const x0 = Math.floor(minX + col * cellW);
            const y0 = Math.floor(minY + row * cellH);
            const x1 = Math.max(x0 + 1, Math.floor(minX + (col + 1) * cellW));
            const y1 = Math.max(y0 + 1, Math.floor(minY + (row + 1) * cellH));
            let occupied = 0;
            let ax0 = x1;
            let ay0 = y1;
            let ax1 = x0;
            let ay1 = y0;
            const total = Math.max(1, (x1 - x0) * (y1 - y0));
            // One pass counts the cell and trims it to its occupied box. A
            // crop that keeps a transparent margin still reads as a rectangle
            // once enlarged; the alpha-trimmed clump does not.
            for (let y = y0; y < y1; y++) {
                for (let x = x0; x < x1; x++) {
                    if (pixels[(y * sampleW + x) * 4 + 3] < 24) continue;
                    occupied++;
                    if (x < ax0) ax0 = x;
                    if (x > ax1) ax1 = x;
                    if (y < ay0) ay0 = y;
                    if (y > ay1) ay1 = y;
                }
            }
            const density = occupied / total;
            if (density < 0.12 || ax1 < ax0 || ay1 < ay0) continue;
            patches.push(Object.freeze({
                sx: Math.round((ax0 / sampleW) * frameW),
                sy: Math.round((ay0 / sampleH) * height),
                sw: Math.max(2, Math.round(((ax1 - ax0 + 1) / sampleW) * frameW)),
                sh: Math.max(2, Math.round(((ay1 - ay0 + 1) / sampleH) * height)),
                density: Math.round(density * 100) / 100,
            }));
        }
    }
    const result = Object.freeze(patches);
    leafPatchCache.set(key, result);
    while (leafPatchCache.size > 14) {
        leafPatchCache.delete(leafPatchCache.keys().next().value);
    }
    return result;
}

// The authored canopy is sampled as small cells, but a hard rectangular crop
// still reads as a tile once the stage enlarges it. Build one masked copy of
// the authored strip: every patch gets a soft oval alpha mask repeated on all
// eight authored wind frames. The scene then draws the same strip with no
// per-frame clip and no rectangular cut edge, while the art still animates.
export function maskedLeafStripFor(image, patches, frameW, frames) {
    if (!image || !Array.isArray(patches) || !patches.length || typeof document === "undefined") return null;
    const width = Math.max(1, Number(image.naturalWidth) || Number(image.width) || 0);
    const height = Math.max(1, Number(image.naturalHeight) || Number(image.height) || 0);
    const frameWidth = Math.max(1, Number(frameW) || width);
    const frameCount = Math.max(1, Number(frames) || Math.max(1, Math.round(width / frameWidth)));
    if (!width || !height) return null;

    // A single-frame mask is enough: the authored frames have the same canopy
    // geometry, so repeat the mask across the strip instead of rebuilding the
    // same 8 x 52 gradients.
    const maskFrame = document.createElement("canvas");
    maskFrame.width = frameWidth;
    maskFrame.height = height;
    const frameCtx = maskFrame.getContext("2d", { alpha: true });
    if (!frameCtx) return null;
    for (const patch of patches) {
        const x = Math.max(0, Number(patch.sx) || 0);
        const y = Math.max(0, Number(patch.sy) || 0);
        const w = Math.max(2, Number(patch.sw) || 2);
        const h = Math.max(2, Number(patch.sh) || 2);
        // Build the mask in its own square, then scale that square into the
        // patch rectangle. The radial stop reaches zero at the square edge, so
        // the scaled ellipse reaches zero at both horizontal and vertical patch
        // edges. (Gradient coordinates are easiest to reason about without a
        // non-uniform transform on the shared frame canvas.)
        const maxDim = Math.max(w, h);
        const patchMask = document.createElement("canvas");
        patchMask.width = maxDim;
        patchMask.height = maxDim;
        const patchCtx = patchMask.getContext("2d", { alpha: true });
        if (!patchCtx) continue;
        const gradient = patchCtx.createRadialGradient(maxDim / 2, maxDim / 2, maxDim * 0.18,
            maxDim / 2, maxDim / 2, maxDim * 0.44);
        gradient.addColorStop(0, "rgba(255,255,255,1)");
        gradient.addColorStop(0.72, "rgba(255,255,255,0.98)");
        gradient.addColorStop(1, "rgba(255,255,255,0)");
        patchCtx.fillStyle = gradient;
        patchCtx.fillRect(0, 0, maxDim, maxDim);
        frameCtx.drawImage(patchMask, x, y, w, h);
        // drawImage samples the last destination pixel inside the source
        // square, so make the outer border explicitly transparent. Two source
        // pixels remove the hard crop that remains just inside a feathered
        // gradient; at stage scale it reads as an irregular leaf edge.
        const edge = Math.min(2, Math.floor(Math.min(w, h) / 4));
        frameCtx.globalCompositeOperation = "destination-out";
        frameCtx.fillRect(x, y, w, edge);
        frameCtx.fillRect(x, y + h - edge, w, edge);
        frameCtx.fillRect(x, y, edge, h);
        frameCtx.fillRect(x + w - edge, y, edge, h);
        frameCtx.globalCompositeOperation = "source-over";
    }
    const mask = document.createElement("canvas");
    mask.width = Math.max(1, frameWidth * frameCount);
    mask.height = height;
    const maskCtx = mask.getContext("2d", { alpha: true });
    if (!maskCtx) return null;
    for (let frame = 0; frame < frameCount; frame++) maskCtx.drawImage(maskFrame, frame * frameWidth, 0);

    const masked = document.createElement("canvas");
    masked.width = width;
    masked.height = height;
    const ctx = masked.getContext("2d", { alpha: true });
    if (!ctx) return null;
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(image, 0, 0);
    ctx.globalCompositeOperation = "destination-in";
    ctx.drawImage(mask, 0, 0);
    ctx.globalCompositeOperation = "source-over";
    return masked;
}

function loadImage(src) {
    if (!src) return Promise.resolve(null);
    if (imageCache.has(src)) {
        const cached = imageCache.get(src);
        imageCache.delete(src);
        imageCache.set(src, cached);
        return cached;
    }
    const promise = new Promise(resolve => {
        const image = new Image();
        image.decoding = "async";
        image.onload = () => resolve(image);
        image.onerror = () => {
            imageCache.delete(src);
            resolve(null);
        };
        image.src = src;
    });
    imageCache.set(src, promise);
    while (imageCache.size > IMAGE_LIMIT) {
        const oldest = imageCache.keys().next().value;
        imageCache.delete(oldest);
    }
    return promise;
}

function tintedStrip(source, palette, strength = 0.5) {
    const key = `${source.id}|${palette.leaf || "none"}|${Math.round(strength * 100)}`;
    if (tintedCache.has(key)) {
        const value = tintedCache.get(key);
        tintedCache.delete(key);
        tintedCache.set(key, value);
        return Promise.resolve(value);
    }
    return loadImage(source.leaves).then(image => {
        if (!image) return null;
        const frames = Math.max(1, Number(source.frames) || 1);
        const width = Math.max(1, Number(source.w) || image.naturalWidth);
        const height = Math.max(1, Number(source.h) || image.naturalHeight);
        const canvas = document.createElement("canvas");
        canvas.width = width * frames;
        canvas.height = height;
        const ctx = canvas.getContext("2d", { alpha: true });
        if (!ctx) return null;
        ctx.imageSmoothingEnabled = false;
        ctx.drawImage(image, 0, 0);
        // Keep the authored leaves and their light/shade, then wash a seasonal
        // colour over the same alpha silhouette. Reading the original strip
        // keeps the canopy lush instead of flattening it to a pale tint.
        ctx.globalCompositeOperation = "source-atop";
        ctx.globalAlpha = Math.max(0, Math.min(1, strength));
        ctx.fillStyle = palette.leaf || "#4c8b42";
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.globalAlpha = 1;
        ctx.globalCompositeOperation = "source-over";
        tintedCache.set(key, canvas);
        while (tintedCache.size > TINTED_LIMIT) {
            const oldest = tintedCache.keys().next().value;
            tintedCache.delete(oldest);
        }
        return canvas;
    });
}

function seasonEntry(source, season) {
    if (!source?.seasons) return null;
    return source.seasons[season] || source.seasons.summer || source.seasons.spring || Object.values(source.seasons)[0] || null;
}

/**
 * Load the exact strips a specimen needs. The result is intentionally small:
 * two images for a seasonal tree, three for an heirloom, plus ground cover.
 */
export async function loadGroveArt(specimen) {
    // The generated specimen carries a compact source reference, not a second
    // copy of the catalog. Resolve it here so the paths stay in one place.
    const source = GROVE_SOURCE_BY_ID[specimen?.source?.id] || specimen?.source;
    if (!source) return null;
    if (source.artKind === "heirloom") {
        // Broadleaf heirlooms are bare in winter. A conifer habit is evergreen
        // even when the player selects an heirloom silhouette, so keep its
        // authored leaf cells available instead of silently rendering a bare
        // skeleton in the snow.
        const evergreen = specimen.topology?.habit === "conifer";
        const keepLeaves = specimen.season !== "winter" || evergreen;
        const leavesPromise = keepLeaves
            ? loadImage(source.leaves)
            : Promise.resolve(null);
        const [shadow, trunk, leaves] = await Promise.all([
            loadImage(source.shadow),
            loadImage(source.trunk),
            leavesPromise,
        ]);
        const patches = leaves ? leafPatchesFor(`${source.id}|leaves`, leaves, source.w, source.h) : Object.freeze([]);
        const tint = leaves && (specimen.season === "autumn" || specimen.season === "spring")
            ? { source, palette: specimen.palette, strength: specimen.season === "autumn" ? 0.78 : 0.48 }
            : null;
        return {
            type: "heirloom", artScale: 1.16,
            shadow, trunk, leaves,
            leafPatches: patches,
            // A tinted strip is prepared after the opening paint. Until then
            // the scene uses the clipped source patches; once the tint lands
            // the caller rebuilds this mask from the tinted strip.
            leafMask: tint ? null : maskedLeafStripFor(leaves, patches, source.w, source.frames),
            barkPattern: barkPatternFor(`${source.id}|bark|${specimen.season}`, trunk, source.w, source.h, source.pivotX, source.pivotY),
            // Spring and autumn wash the authored green sheets after the first
            // usable paint. Tinting a full eight-frame strip is the slowest
            // part of opening; the player should not wait on it.
            tint,
            width: source.w, height: source.h, frames: source.frames,
            frameW: source.w, pivotX: source.pivotX, pivotY: source.pivotY,
        };
    }
    if (source.artKind === "seasonal") {
        const entry = seasonEntry(source, specimen.season);
        if (!entry) return null;
        const [tree, shadow] = await Promise.all([loadImage(entry.tree), loadImage(entry.shadow)]);
        const patches = tree ? leafPatchesFor(`${source.id}|${specimen.season}|${entry.frameW}`, tree, entry.frameW, entry.h) : Object.freeze([]);
        return {
            type: "seasonal", artScale: 1.39,
            tree, shadow,
            leafPatches: patches,
            leafMask: maskedLeafStripFor(tree, patches, entry.frameW, entry.frames || 8),
            barkPattern: barkPatternFor(`${source.id}|bark|${specimen.season}|${entry.frameW}`, tree, entry.frameW, entry.h, entry.pivotX, entry.pivotY),
            width: entry.frameW, height: entry.h, frames: entry.frames || 8,
            frameW: entry.frameW, pivotX: entry.pivotX, pivotY: entry.pivotY,
        };
    }
    const entry = seasonEntry(source, specimen.season);
    if (!entry) return null;
    const [tree, shadow] = await Promise.all([loadImage(entry.tree), loadImage(entry.shadow)]);
    const patches = tree ? leafPatchesFor(`${source.id}|${specimen.season}|${entry.w}`, tree, entry.w, entry.h) : Object.freeze([]);
    return {
        type: "static", artScale: 1.14,
        tree, shadow,
        leafPatches: patches,
        leafMask: maskedLeafStripFor(tree, patches, entry.w, 1),
        barkPattern: barkPatternFor(`${source.id}|bark|${specimen.season}`, tree, entry.w, entry.h, entry.pivotX, entry.pivotY),
        width: entry.w, height: entry.h, frames: 1,
        frameW: entry.w, pivotX: entry.pivotX, pivotY: entry.pivotY,
    };
}

export function tintGroveArt(tint) {
    if (!tint?.source) return Promise.resolve(null);
    return tintedStrip(tint.source, tint.palette, tint.strength);
}

/**
 * Load the borrowed side crowns for a generated specimen. Grafts are kept out
 * of the initial open path: the player gets the trunk and central crown first,
 * then the wider grove silhouette arrives while the portrait is already
 * readable. Each graft carries its own donor dimensions and pivot so the scene
 * can place a complete hand-drawn canopy, not a stretched copy of the hero.
 */
export async function loadGroveGrafts(specimen) {
    if (!Array.isArray(specimen?.grafts) || !specimen.grafts.length) return [];
    const palette = specimen.palette || {};
    const rows = await Promise.all(specimen.grafts.slice(0, GROVE_GRAFT_LIMIT).map(async (graft, graftIndex) => {
        const source = GROVE_SOURCE_BY_ID[graft?.sourceId];
        if (!source?.leaves) return null;
        const raw = await loadImage(source.leaves);
        if (!raw) return null;
        let leaves = raw;
        if (graft.tintStrength > 0) {
            leaves = await tintedStrip(source, palette, graft.tintStrength) || raw;
        }
        return { ...graft, graftIndex, leaves };
    }));
    return rows.filter(Boolean);
}

/**
 * The two companions are complete generated trees, not extra graft canopies.
 * They load after the hero and are drawn at the shoulder and the clearing; the
 * caller owns their bounds and animation cadence.
 */
export async function loadGroveCompanions(specimen) {
    const list = Array.isArray(specimen) ? specimen : specimen?.companions;
    if (!Array.isArray(list) || !list.length) return [];
    const rows = await Promise.all(list.slice(0, GROVE_COMPANION_COUNT).map(async companion => {
        const art = await loadGroveArt(companion);
        if (!art) return null;
        if (art.tint) {
            const leaves = await tintGroveArt(art.tint);
            if (leaves) return {
                spec: companion,
                art: { ...art, leaves, leafMask: maskedLeafStripFor(leaves, art.leafPatches, art.frameW, art.frames), tint: null },
            };
        }
        return { spec: companion, art };
    }));
    return rows.filter(Boolean);
}

export async function loadGroundArt(season) {
    const rows = await Promise.all(GROUND_SOURCES.map(async source => {
        const entry = seasonEntry(source, season);
        if (!entry) return null;
        const image = await loadImage(entry.image);
        // Spread the catalog entry first: its `image` key is the path, and the
        // decoded element must win so the scene never hands a string to drawImage.
        return image ? { ...entry, id: source.id, image } : null;
    }));
    return rows.filter(Boolean);
}

