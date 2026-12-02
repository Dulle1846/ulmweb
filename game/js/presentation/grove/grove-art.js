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
const TINTED_LIMIT = 5;
const IMAGE_LIMIT = 24;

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
        const leavesPromise = specimen.season === "winter"
            ? Promise.resolve(null)
            : loadImage(source.leaves);
        const [shadow, trunk, leaves] = await Promise.all([
            loadImage(source.shadow),
            loadImage(source.trunk),
            leavesPromise,
        ]);
        return {
            type: "heirloom", artScale: 1.16,
            shadow, trunk, leaves,
            // Spring and autumn wash the authored green sheets after the first
            // usable paint. Tinting a full eight-frame strip is the slowest
            // part of opening; the player should not wait on it.
            tint: leaves && specimen.season !== "summer"
                ? { source, palette: specimen.palette, strength: specimen.season === "autumn" ? 0.78 : 0.48 }
                : null,
            width: source.w, height: source.h, frames: source.frames,
            frameW: source.w, pivotX: source.pivotX, pivotY: source.pivotY,
        };
    }
    if (source.artKind === "seasonal") {
        const entry = seasonEntry(source, specimen.season);
        if (!entry) return null;
        const [tree, shadow] = await Promise.all([loadImage(entry.tree), loadImage(entry.shadow)]);
        return {
            type: "seasonal", artScale: 1.39,
            tree, shadow,
            width: entry.frameW, height: entry.h, frames: entry.frames || 8,
            frameW: entry.frameW, pivotX: entry.pivotX, pivotY: entry.pivotY,
        };
    }
    const entry = seasonEntry(source, specimen.season);
    if (!entry) return null;
    const [tree, shadow] = await Promise.all([loadImage(entry.tree), loadImage(entry.shadow)]);
    return {
        type: "static", artScale: 1.14,
        tree, shadow,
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
            if (leaves) return { spec: companion, art: { ...art, leaves, tint: null } };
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

