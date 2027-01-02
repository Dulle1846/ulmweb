// Illustrated world sprites
//
// Reuses the locally bundled, licensed Grove Atelier tree artwork in the main
// world renderer. The Canvas2D fallback remains authoritative until each
// image is decoded; successful decodes bump a revision so the terrain raster
// is rebuilt once and never keeps a half-loaded placeholder.
const SEASONS = Object.freeze(["spring", "summer", "autumn", "winter"]);
const TREE_ART = Object.freeze({
    oak: Object.freeze({
        spring: { file: "oak_wind-spring.png", frameW: 329, height: 254, pivotX: 155, pivotY: 164, frames: 8 },
        summer: { file: "oak_wind-summer.png", frameW: 329, height: 254, pivotX: 155, pivotY: 164, frames: 8 },
        autumn: { file: "oak_wind-autumn.png", frameW: 329, height: 254, pivotX: 155, pivotY: 164, frames: 8 },
        winter: { file: "oak_wind-winter.png", frameW: 291, height: 230, pivotX: 135, pivotY: 146, frames: 8 },
    }),
    willow: Object.freeze({
        spring: { file: "willow_wind-spring.png", frameW: 268, height: 228, pivotX: 112, pivotY: 156, frames: 8 },
        summer: { file: "willow_wind-summer.png", frameW: 268, height: 228, pivotX: 112, pivotY: 156, frames: 8 },
        autumn: { file: "willow_wind-autumn.png", frameW: 268, height: 228, pivotX: 112, pivotY: 156, frames: 8 },
        winter: { file: "willow_wind-winter.png", frameW: 244, height: 214, pivotX: 104, pivotY: 148, frames: 8 },
    }),
    pine: Object.freeze({
        spring: { file: "pine-spring.png", frameW: 274, height: 266, pivotX: 110, pivotY: 189, frames: 1 },
        summer: { file: "pine-summer.png", frameW: 274, height: 266, pivotX: 110, pivotY: 189, frames: 1 },
        autumn: { file: "pine-autumn.png", frameW: 274, height: 266, pivotX: 110, pivotY: 189, frames: 1 },
        winter: { file: "pine-winter.png", frameW: 274, height: 266, pivotX: 110, pivotY: 189, frames: 1 },
    }),
    spruce: Object.freeze({
        spring: { file: "spruce-spring.png", frameW: 228, height: 245, pivotX: 73, pivotY: 186, frames: 1 },
        summer: { file: "spruce-summer.png", frameW: 228, height: 245, pivotX: 73, pivotY: 186, frames: 1 },
        autumn: { file: "spruce-autumn.png", frameW: 228, height: 245, pivotX: 73, pivotY: 186, frames: 1 },
        winter: { file: "spruce-winter.png", frameW: 228, height: 245, pivotX: 73, pivotY: 186, frames: 1 },
    }),
});

const GROUND_ART = Object.freeze({
    grass: Object.freeze({
        spring: { file: "grass-spring.png", frameW: 40, height: 36, pivotX: 17, pivotY: 24, frames: 8 },
        summer: { file: "grass-summer.png", frameW: 40, height: 36, pivotX: 17, pivotY: 24, frames: 8 },
        autumn: { file: "grass-autumn.png", frameW: 40, height: 36, pivotX: 17, pivotY: 24, frames: 8 },
        winter: { file: "grass-winter.png", frameW: 40, height: 36, pivotX: 17, pivotY: 24, frames: 8 },
    }),
    daisies: Object.freeze({
        spring: { file: "daisies-spring.png", frameW: 28, height: 24, pivotX: 11, pivotY: 16, frames: 8 },
        summer: { file: "daisies-summer.png", frameW: 28, height: 24, pivotX: 11, pivotY: 16, frames: 8 },
        autumn: { file: "daisies-autumn.png", frameW: 28, height: 24, pivotX: 11, pivotY: 16, frames: 8 },
        winter: { file: "daisies-winter.png", frameW: 28, height: 24, pivotX: 11, pivotY: 16, frames: 8 },
    }),
    lavender: Object.freeze({
        spring: { file: "lavender-spring.png", frameW: 42, height: 38, pivotX: 16, pivotY: 26, frames: 8 },
        summer: { file: "lavender-summer.png", frameW: 42, height: 38, pivotX: 16, pivotY: 26, frames: 8 },
        autumn: { file: "lavender-autumn.png", frameW: 42, height: 38, pivotX: 16, pivotY: 26, frames: 8 },
        winter: { file: "lavender-winter.png", frameW: 42, height: 38, pivotX: 16, pivotY: 26, frames: 8 },
    }),
    clover: Object.freeze({
        spring: { file: "clover-spring.png", frameW: 23, height: 19, pivotX: 10, pivotY: 12, frames: 8 },
        summer: { file: "clover-summer.png", frameW: 23, height: 19, pivotX: 10, pivotY: 12, frames: 8 },
        autumn: { file: "clover-autumn.png", frameW: 23, height: 19, pivotX: 10, pivotY: 12, frames: 8 },
        winter: { file: "clover-winter.png", frameW: 23, height: 19, pivotX: 10, pivotY: 12, frames: 8 },
    }),
});

const imageCache = new Map();
let assetRevision = 0;
let imageLoadCount = 0;
let imageFailureCount = 0;

export function illustratedSeasonForDay(dayOfYear) {
    const day = ((Math.floor(Number(dayOfYear) || 0) % 400) + 400) % 400;
    return SEASONS[Math.floor(day / 100)];
}

export function illustratedTreeAssetSpec(species, dayOfYear) {
    const key = String(species || "").toLowerCase();
    const artKey = key === "fir" || key === "cedar" ? "spruce" : key;
    const seasons = TREE_ART[artKey];
    if (!seasons) return null;
    const season = illustratedSeasonForDay(dayOfYear);
    return { ...seasons[season], file: "assets/grove/nature/" + seasons[season].file, season, artKey };
}

function imageFor(source) {
    let entry = imageCache.get(source);
    if (entry) return entry.image?.complete && entry.image.naturalWidth > 0 ? entry.image : null;
    if (typeof Image !== "function") return null;
    const image = new Image();
    entry = { image, failed: false };
    imageCache.set(source, entry);
    image.decoding = "async";
    image.onload = () => {
        if (image.naturalWidth > 0) {
            assetRevision += 1;
            imageLoadCount += 1;
        } else {
            entry.failed = true;
            imageFailureCount += 1;
        }
    };
    image.onerror = () => {
        entry.failed = true;
        imageFailureCount += 1;
    };
    image.src = new URL("../../../" + source, import.meta.url).href;
    return image.complete && image.naturalWidth > 0 ? image : null;
}

export function drawIllustratedTreeSprite(ctx, {
    species, px, py, size = 1, ageScale = 1, dayOfYear = 150, seed = 0,
}) {
    const spec = illustratedTreeAssetSpec(species, dayOfYear);
    if (!spec || !ctx || typeof ctx.drawImage !== "function") return false;
    const image = imageFor(spec.file);
    if (!image) return false;

    const frames = Math.max(1, Number(spec.frames) || 1);
    const seedValue = Math.abs(Math.floor((Number(seed) || 0) * 100003));
    const frame = seedValue % frames;
    const scale = Math.max(0.055, Math.min(1.05,
        (Number(size) || 1) * (Number(ageScale) || 1) * 0.14));
    const width = spec.frameW * scale;
    const height = spec.height * scale;
    const anchorX = Number(px) || 0;
    const anchorY = Number(py) || 0;

    ctx.save();
    try {
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = "high";
        ctx.drawImage(
            image,
            frame * spec.frameW, 0, spec.frameW, spec.height,
            anchorX - spec.pivotX * scale,
            anchorY - spec.pivotY * scale,
            width, height,
        );
    } catch {
        return false;
    } finally {
        ctx.restore();
    }
    return true;
}

export function illustratedGroundAssetSpec(kind, dayOfYear) {
    const seasons = GROUND_ART[String(kind || "").toLowerCase()];
    if (!seasons) return null;
    const season = illustratedSeasonForDay(dayOfYear);
    return { ...seasons[season], file: "assets/grove/ground/" + seasons[season].file, season };
}

export function drawIllustratedGroundSprite(ctx, {
    kind, px, py, size = 1, dayOfYear = 150, seed = 0, alpha = 0.9,
}) {
    const spec = illustratedGroundAssetSpec(kind, dayOfYear);
    if (!spec || !ctx || typeof ctx.drawImage !== "function") return false;
    const image = imageFor(spec.file);
    if (!image) return false;
    const frames = Math.max(1, Number(spec.frames) || 1);
    const seedValue = Math.abs(Math.floor((Number(seed) || 0) * 100003));
    const frame = seedValue % frames;
    const scale = Math.max(0.04, Math.min(1.2, Number(size) || 1));
    const anchorX = Number(px) || 0;
    const anchorY = Number(py) || 0;
    ctx.save();
    try {
        ctx.globalAlpha *= Math.max(0, Math.min(1, Number(alpha) || 0));
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = "high";
        ctx.drawImage(
            image,
            frame * spec.frameW, 0, spec.frameW, spec.height,
            anchorX - spec.pivotX * scale,
            anchorY - spec.pivotY * scale,
            spec.frameW * scale, spec.height * scale,
        );
    } catch {
        return false;
    } finally {
        ctx.restore();
    }
    return true;
}

export function illustratedTreeAssetRevision() {
    return assetRevision;
}

export function illustratedTreeAssetStatsForTest() {
    return { revision: assetRevision, loaded: imageLoadCount, failed: imageFailureCount, requested: imageCache.size };
}

export function clearIllustratedTreeAssetCacheForTest() {
    imageCache.clear();
    assetRevision = 0;
    imageLoadCount = 0;
    imageFailureCount = 0;
}
