// ═══════════════════════════════════════════════════════════════
//  TERRAIN RENDERING — baked ground, living detail
// ═══════════════════════════════════════════════════════════════
const NOOP_PHASE = () => {};

import { WORLD_W, WORLD_H, CELL } from '../../core/config.js';
import { state } from '../../core/state.js';
import { waterDetailVisibleForCell } from './water-detail.js';
import { isLowEndPan, isLowEndRenderProfile, isWeakPan } from '../weak-pan.js';
import { drawTabletopStripFinish } from './tabletop-finish.js';
import { drawIllustratedGroundSprite, drawIllustratedTreeSprite, illustratedTreeAssetRevision } from './illustrated-tree-sprites.js';
import { drawSpecialBiomeOverlay } from './special-biome-render.js';
import { windMultiplierFor } from './wind.js';
import { getHeightAt, getMoistureAt, getTemperatureAt, isExploredAt, worldWidth, worldHeight } from '../../world/world.js';
import { drawTerrainGL } from './terrain-webgl.js';
import { flowerBloom, foliageState } from './seasonal-foliage.js';
import { seasonPhase, seasonalState } from '../../world/season.js';
import {
    FOREST_SPECIES, forestCanopyShade, forestFaunaFor, forestLineOfSightBlocked, forestGoodsFor, forestMicrofaunaAt,
    forestClearingAt, forestPotentialAt, forestSightProfile, forestStandAt, forestTreeCopies, forestTreeForm,
    pickAgeClass, pickSpecies,
} from '../../world/forest-ecology.js';
import { grasslandProfileAt } from '../../world/grassland-ecology.js';
import { transitionAt, transitionForestStand, transitionGrassProfile } from '../../world/transition-biomes.js';
import { isSteppeSite, steppeProfileAt } from '../../world/steppe-ecology.js';
import { drawSteppe } from './steppe-render.js';
import { isDesertSite, desertProfileAt } from '../../world/desert-ecology.js';
import { drawDesert, drawDesertTree } from './desert-render.js';
import { isTundraSite, tundraProfileAt } from '../../world/tundra-ecology.js';
import { isTaigaSite, taigaOpenAt, taigaProfileAt } from '../../world/taiga-ecology.js';
import { drawTundra, drawTundraTree } from './tundra-render.js';
import { drawTaiga, drawTaigaIce, drawTaigaTree } from './taiga-render.js';
import { isSavannaSite, savannaProfileAt } from '../../world/savanna-ecology.js';
import { drawSavanna, drawSavannaTree } from './savanna-render.js';
import { isSwampSite, swampProfileAt, swampWindTuftAt } from '../../world/swamp-ecology.js';
import { drawSwamp, drawSwampTree } from './swamp-render.js';
import { isMountainSite, mountainProfileAt } from '../../world/mountain-ecology.js';
import { mountainWorkUseAt } from '../../world/mountain-works.js';
import { drawMountainDetails, drawMountainGround, drawMountainTree } from './mountain-render.js';
import { isVolcanoSite, volcanoProfileAt } from '../../world/volcano-ecology.js';
import { volcanoWorkUseAt } from '../../world/volcano-works.js';
import { drawVolcanoDetails, drawVolcanoGround, drawVolcanoTree } from './volcano-render.js';
import { isCoastSite, coastProfileAt } from '../../world/coast-ecology.js';
import { coastWorkUseAt } from '../../world/coast-works.js';
import { drawCoastDetails, drawCoastGround, drawCoastTree, drawCoastWater } from './coast-render.js';
import { snowProfileAt } from '../../world/snow-ecology.js';
import { drawSnowDetails, drawSnowGround, drawSnowTree, drawSnowWater } from './snow-render.js';
import { grasslandUseAt } from '../../systems/grassland-use.js';
import {
    DETAIL_SETTLE_MS, FOREST_TIER_FULL, alignToWorldGrid, detailLayerTransform,
    detailStepForZoom, transformedLayerRect, treeClusterCount, treeClusterLayout,
    treeClusterLodForZoom, treeClusterRoll, treeClusterSeed, treeClusterStepForZoom,
    treeLodBlend, treeScatterChance, treeStepForZoom, visibleTileBounds,
} from './terrain-detail-grid.js';
import { getResourceNodeAt, getFrontierResourceNodeAt } from '../../systems/resource-geography.js';
import { treeVegetationHedgeAt, treeVegetationSaplingsAt, treeVegetationStumpsAt } from '../../systems/tree-vegetation.js';
import { geologyMarkerAt } from '../../systems/geology.js';
import { forestFaunaAt, forestFaunaSignAt, forestInsectAt } from '../../systems/forest-fauna.js';
import { daylightState, forestMistFactor, solarVector, treeShadowFor } from './daylight.js';
import {
    forestBareShare, forestCanopyContrast, forestColorblind, forestMotionScale, forestParticleScale,
    forestPhenologyAt, forestPresentationProfileForStand, forestRenderTuning, forestSnowRetention,
    forestSwayAmplitude, forestSwayFrequency, forestSymbolicMap,
} from '../../systems/forest-presentation.js';
import { FOREST_DANGER_ICONS, FOREST_USE_ICONS } from '../../world/forest-presentation.js';

// The forest floor used to appear at one zoom value (0.55). Raster detail is
// baked, so the fade has to live in the bake: the soil/litter wash and the
// canopy shade are multiplied by this factor, which is 0 at 0.46 and 1 at
// 0.52. The restored band starts fully detailed; only the approach to it is
// crossfaded, so 0.55 no longer carries a half-strength forest.
export function zoomFade(value, start, end) {
    const zoom = Number(value);
    if (!Number.isFinite(zoom) || zoom <= start) return 0;
    if (zoom >= end) return 1;
    return (zoom - start) / (end - start);
}

export function forestDetailFade(zoom) {
    // One owner for the authored-band ramp: the canopy crossfade and the baked
    // floor/understorey fade must never drift apart at a band edit.
    return treeLodBlend(zoom);
}

// A fading proxy makes the whole authored forest detail obey one bake-time
// alpha, including helper functions that assign their own absolute
// ctx.globalAlpha. Passing the factor through every draw primitive was
// incomplete (soil wash, regional texture, wetness and understorey each reset
// it), which is exactly how the old 0.55 pop survived. Only used during the
// 0.50–0.60 ramp, so normal zooms keep the raw context. Method wrappers are
// cached per context and alpha. A bake visits hundreds of forest tiles and
// used to allocate a fresh Proxy plus method Map for every tile, even though
// every tile in one bake uses the same few fade values. The cache is weak so a
// replaced canvas cannot retain an old context.
const fadingContextCache = new WeakMap();
// A bounded set of wrappers is enough for every fade in one bake. The cap is
// deliberately small: if a caller churns through 32 different alphas, keeping
// them would leak more than the allocation saved, so the small map is dropped.
const FADING_CONTEXT_CAP = 32;
const fadingContextStats = { created: 0, reused: 0, clears: 0 };

export function fadingContextStatsForTest() {
    return { ...fadingContextStats };
}

export function fadingContext(ctx, fade) {
    const alpha = Math.max(0, Math.min(1, Number(fade)));
    if (alpha >= 0.999) return ctx;
    let byAlpha = fadingContextCache.get(ctx);
    if (!byAlpha) {
        byAlpha = new Map();
        fadingContextCache.set(ctx, byAlpha);
    }
    const cached = byAlpha.get(alpha);
    if (cached) {
        fadingContextStats.reused += 1;
        return cached;
    }
    if (byAlpha.size >= FADING_CONTEXT_CAP) {
        byAlpha.clear();
        fadingContextStats.clears += 1;
    }
    const methods = new Map();
    const proxy = new Proxy(ctx, {
        get(target, property) {
            const value = target[property];
            if (typeof value !== 'function') return value;
            let bound = methods.get(property);
            if (!bound) {
                bound = value.bind(target);
                methods.set(property, bound);
            }
            return bound;
        },
        set(target, property, value) {
            if (property === 'globalAlpha') {
                target.globalAlpha = Math.max(0, Math.min(1, Number(value) * alpha));
                return true;
            }
            target[property] = value;
            return true;
        },
    });
    byAlpha.set(alpha, proxy);
    fadingContextStats.created += 1;
    return proxy;
}
import { drawTropicalBamboo, drawTropicalFloor, drawTropicalPalm, drawTropicalTree, drawTropicalUnderstory } from './tropical-render.js';
import { drawJungleUnderstory } from './jungle-render.js';
import { vegetationDensityAt, vegetationForestStand, vegetationGrassProfile } from '../../world/vegetation-density.js';
import { BIOME_GROUND_GRAIN, BIOME_IDENTITY } from '../../world/biome-generation-data.js';
import { BIOME_MAP_ORDER } from '../../world/biome-generation.js';
import { drawBiomeIdentityOverlay } from './biome-identity-render.js';
import { drawFrontierFog, drawFrontierGround, drawFrontierRareAccents } from '../../world/chunk-store.js';
import { drawWorldContentMarkers } from './world-content-render.js';
import { frontierEnabled } from '../../world/frontier.js';

const colorTriplet = hex => [
    parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16)
];
const BIOME_SEASON_RGB = Object.freeze(Object.fromEntries(Object.entries(BIOME_IDENTITY).map(([key, identity]) => [
    key, identity.seasons.map(face => Object.freeze({
        base: colorTriplet(face.base), accent: colorTriplet(face.accent)
    }))
])));

const worldW = () => Number(state.worldW) || WORLD_W;
const worldH = () => Number(state.worldH) || WORLD_H;

// Wind is a weather state, not a permanent sine wave. Storms visibly bend the
// canopy; calm weather leaves only the tree's own slow breathing motion. The
// table is shared with the optical motes so both layers respond together.
const windMultiplier = () => windMultiplierFor(state.weather);

// Camera-dependent canopy depth. The phase is bounded to one tile, so the
// offset can never detach a crown from its wood; it only shifts each regional
// canopy layer by a few pixels as the camera settles.
// The regional understorey is a bias on the stand's own mix, not a second
// vegetation model. Ferns, grass and shrubs keep their share of the floor but
// a spruce wood leans mossy and a savanna leans grassy.
function forestUnderstoryBias(profile, id) {
    const mix = profile?.understory;
    if (!mix) return 1;
    const share = id === "fern" || id === "bramble" ? mix.fern
        : id === "grass" || id === "heather" ? mix.grass
            : id === "shrub" || id === "berry" ? mix.shrub
                : id === "lichen" ? mix.grass * 0.7 : null;
    return share == null ? 1 : 0.45 + share * 1.15;
}

// 1.2.23.1.241: the three authored depths are rendered, not only printed in
// the atlas. Understorey, trunks and the crown roof each use their own factor
// from the same profile, with no array allocation on the cached draw path.
function forestLayerOffset(camX, camY, cellPx, profile, layerId, strength) {
    if (!profile || !(cellPx > 0)) return { x: 0, y: 0 };
    const index = layerId === 'floor' ? 0 : layerId === 'trunk' ? 1 : 2;
    const factor = Number(profile.canopyLayers?.[index]?.parallax)
        || Number(profile.parallax) || 0;
    const phaseX = ((Number(camX) || 0) * factor) / cellPx * Math.PI * 2;
    const phaseY = ((Number(camY) || 0) * factor) / cellPx * Math.PI * 2;
    return {
        x: Math.sin(phaseX) * cellPx * strength,
        y: Math.cos(phaseY) * cellPx * strength * 0.55,
    };
}

// ═══════════════════════════════════════════════════════════════
//  GROUND
// ═══════════════════════════════════════════════════════════════

// True once a complete detail raster exists for the current view. Startup uses
// this to finish the one-time cold build while the start screen still covers the
// realm, so the first playable frames already have a settled layer.
export function isTerrainDetailSettled() {
    if (detailBuild || !detailState || !detailCanvas) return false;
    // A completed raster for the previous camera is not a settled view. Browser
    // proofs used to accept it and captured the stale rectangle while the real
    // target was still being staged. Keep this probe tied to the live viewport.
    // A resize can leave an old-size raster whose key and camera still match;
    // include the backing size and render scale so a preserved fallback is not
    // reported as settled before its surface has been rebuilt.
    const camera = state.camera || {};
    return detailState.width === detailCanvas.width
        && detailState.height === detailCanvas.height
        && detailState.renderScale === (Number(state.renderScale) || 1)
        && detailState.key === detailContentKey()
        && Math.abs(detailState.zoom - state.zoom) < 0.0001
        && Math.abs(detailState.camX - (Number(camera.x) || 0)) < 0.05
        && Math.abs(detailState.camY - (Number(camera.y) || 0)) < 0.05;
}

// The WebGL path paints trees and understory on a second, independently sliced
// overlay. Tests that compose a screenshot must wait for both layers, otherwise
// a frame can contain the new ground and the previous view's (or no) trees.
export function isTerrainOverlaySettled() {
    const canvas = state.canvas;
    const camera = state.camera || {};
    // Canvas mode paints the settled legacy rectangle into the terrain layer and
    // uses the overlay only outside it. A legacy-only view never builds one, so
    // it must count as settled instead of blocking the rest-sharp gate forever.
    if (state.terrainMode === "canvas" && frontierEnabled() && canvas) {
        const cellPx = CELL * (Number(state.zoom) || 1);
        const viewsFrontier = (Number(camera.x) || 0) < 0 || (Number(camera.y) || 0) < 0
            || (Number(camera.x) || 0) + canvas.width > worldW() * cellPx
            || (Number(camera.y) || 0) + canvas.height > worldH() * cellPx;
        if (!viewsFrontier) return true;
    }
    if (overlayBuild || !overlayState) return false;
    const frontierOnly = state.terrainMode === "canvas";
    const key = detailContentKey() + "|" + (frontierOnly ? "frontier" : "all");
    return overlayState.key === key
        && Math.abs(overlayState.zoom - state.zoom) < 0.0001
        && Math.abs(overlayState.camX - camera.x) < 0.05
        && Math.abs(overlayState.camY - camera.y) < 0.05
        && (!canvas || (overlayState.width === canvas.width && overlayState.height === canvas.height));
}

// The canopy raster is a sun-and-season surface. Weather repaints roofs and
// bodies (see daylight.js) but a fog or storm change used to re-rasterise the
// whole swamp viewport; this probe keeps that regression out for good.
export function terrainDetailContentKeyForTest() {
    return detailContentKey();
}

// A read-only probe for browser proofs: settled, the live content key and the
// stage of the current slice. A failure says whether the raster is stale, still
// baking or waiting for the content-settle window, without exposing the build
// cursor or duplicating the content-key getter.
export function terrainDetailStateForTest() {
    const build = detailBuild;
    return {
        settled: isTerrainDetailSettled(),
        stale: !detailState || detailState.key !== detailContentKey(),
        key: detailContentKey(),
        stage: !build ? "idle"
            : !build.baseDone ? "base"
                : !build.toothDone ? "tooth"
                    : !build.inkDone ? "ink"
                        : !build.grainDone ? "grain" : "decor",
    };
}

export function terrainOverlayStateForTest() {
    const canvas = state.canvas;
    const renderScale = Number(state.renderScale) || 1;
    const ready = Boolean(overlayState) && !overlayBuild && Boolean(canvas)
        && overlayState.width === canvas.width && overlayState.height === canvas.height
        && overlayState.renderScale === renderScale
        && Math.abs(overlayState.zoom - state.zoom) <= 0.00005
        && Math.abs(overlayState.camX - state.camera.x) <= 0.02
        && Math.abs(overlayState.camY - state.camera.y) <= 0.02;
    return { active: Boolean(overlayState), building: Boolean(overlayBuild), ready };
}


// Browser proofs freeze the content key after choosing one exact scene. Real
// revisions can tick over while a bake is sliced; freezing keeps both the
// cached and the fresh-rebuild half of a pixel comparison on the same inputs.
let frozenDetailKey = null;
let detailBuildSerial = 0;
let lastDetailBuildStaged = false;
export function terrainDetailBuildStatsForTest() {
    return { serial: detailBuildSerial, staged: lastDetailBuildStaged };
}
export function freezeTerrainDetailKeyForTest(freeze = true) {
    frozenDetailKey = freeze ? detailContentKey() : null;
    return frozenDetailKey;
}

export function invalidateTerrainDetailForTest() {
    // Drop the cached layer so the next draw runs the production visible-build
    // path. Browser proofs use this to compare a completed cached bake with a
    // fresh bake of the exact same view, not a synthetic paint harness.
    detailBuild = null;
    detailState = null;
    observedView = "";
    lastContentKey = "";
    lastDetailBuildStartedAt = 0;
}

// The camera view that authored the raster currently on the terrain canvas.
// A resize copies those pixels into the fallback layer before this view is
// replaced; the fallback uses it to keep the old ground aligned to the live
// camera while the new layer builds. It returns null when the visible surface
// has no single authoring view (cold start or a partial banded copy), so the
// caller never labels mixed pixels with the wrong camera.
let resizeFallbackView = null;
export function terrainRasterViewForFallback() {
    // The visible front always holds one complete authored raster: staged
    // rebuilds live on a hidden back buffer and swap atomically.
    resizeFallbackView = detailState ? {
        zoom: detailState.zoom,
        camX: detailState.camX,
        camY: detailState.camY,
        renderScale: detailState.renderScale,
    } : null;
    return resizeFallbackView;
}

export function rebuildTerrainDetailForTest() {
    // Start one staged rebuild while keeping the completed layer visible. This
    // is the normal settled cache-refresh path, invoked on demand by a browser
    // proof that has frozen the content key.
    if (!detailState) return false;
    beginDetailBuild(state.zoom, state.camera, state.canvas, detailContentKey(), detailWorldKey(), null);
    return true;
}

// Paint only the part of the live ground/fog that a transformed layer does
// not cover. The centre stays transparent so the sharp layer remains visible.
function paintGapStrips(ctx, zoom, cam, canvas, rect, renderScale) {
    const seam = Math.max(2, Math.round(12 * renderScale));
    const innerX = Math.max(0, rect.x + seam);
    const innerY = Math.max(0, rect.y + seam);
    const innerRight = Math.min(canvas.width, rect.x + rect.width - seam);
    const innerBottom = Math.min(canvas.height, rect.y + rect.height - seam);
    const hasInner = innerRight > innerX && innerBottom > innerY;
    ctx.save();
    if (hasInner) {
        ctx.beginPath();
        ctx.rect(0, 0, canvas.width, canvas.height);
        ctx.rect(innerX, innerY, innerRight - innerX, innerBottom - innerY);
        ctx.clip("evenodd");
    }
    const gapProbe = state.performanceProbe?.breakdown ? {} : null;
    if (gapProbe) state.lastGapPhases = gapProbe;
    let gapMark = gapProbe ? performance.now() : 0;
    const gapPhase = name => {
        if (!gapProbe) return;
        const now = performance.now();
        gapProbe[name] = Math.round((now - gapMark) * 10) / 10;
        gapMark = now;
    };
    gapPhase("setup");
    drawBakedGround(ctx, zoom, cam, canvas, "low");
    gapPhase("baked");
    drawPaperTooth(ctx);
    gapPhase("paper");
    drawFogOfWar(ctx, zoom, cam, canvas, "low");
    gapPhase("fog");
    // A bare baked-colour strip read as a flat pale floor block beside the
    // sharp canopy layer. Dress every exposed strip with the same world-anchored
    // closed-wood preview, clipped to the strips and built from one viewport
    // bounds pass. Painting the four strips separately repeated the padded
    // bounds and drew overlapping groves at each corner; at 4x the grain pen
    // and repeated groves pushed a moving strip past the long-task line.
    const strips = hasInner ? [
        [0, 0, canvas.width, innerY],
        [0, innerBottom, canvas.width, canvas.height],
        [0, innerY, innerX, innerBottom],
        [innerRight, innerY, canvas.width, innerBottom],
    ] : [[0, 0, canvas.width, canvas.height]];
    const cellPx = CELL * zoom;
    const W = worldW(), H = worldH();
    if (cellPx > 0) {
        const view = visibleTileBounds({
            cellPx, cameraX: cam.x, cameraY: cam.y,
            width: canvas.width, height: canvas.height, worldWidth: W, worldHeight: H,
        });
        // A closed-wood mass anchor sits on its coarse grid and its crown can
        // fall up to one cluster step to the right/bottom. Pad only the leading
        // edges so each visible crown has one anchor without visiting a second
        // row/column of off-screen anchors.
        const pad = 6;
        const padded = {
            startX: Math.max(0, view.startX - pad),
            startY: Math.max(0, view.startY - pad),
            endX: Math.min(W, view.endX),
            endY: Math.min(H, view.endY),
        };
        // Exposed pan strips are a transient preview. Use only a light
        // closed-wood mass LOD so a strip never runs the per-tile ecosystem and
        // tree stack or the grain pen on the low-end 4x profile; the settled
        // sliced rebuild restores the authored lattice, grain and contour ink.
        drawTerrainDecorations(ctx, zoom, cam, canvas, null, Infinity, {
            bounds: padded, gapPreview: true, clipRects: strips,
        });
    }
    gapPhase("decor");
    // The atlas sheet is a DOM layer below this canvas. Cover the opaque
    // exposed strip with the same world-aligned plate crop, or the strip
    // reads as a dark cut-out beside the parchment atlas.
    if (state.mapPanning === true) {
        for (const [x0, y0, x1, y1] of strips) {
            const left = Math.max(0, x0), top = Math.max(0, y0);
            const width = Math.min(x1, canvas.width) - left;
            const height = Math.min(y1, canvas.height) - top;
            if (!(width > 0 && height > 0)) continue;
            ctx.save();
            ctx.beginPath();
            ctx.rect(left, top, width, height);
            ctx.clip();
            drawTabletopStripFinish(ctx, zoom, cam, canvas, { x: left, y: top, width, height });
            ctx.restore();
        }
    }
    gapPhase("finish");
    ctx.restore();
}

const resizeGapTransform = { zoom: 1, camX: 0, camY: 0, renderScale: 1 };
let resizeGapCache = null;
let resizeGapKey = "";
function paintResizeGapStrips(ctx, zoom, cam, canvas, rect, renderScale) {
    const key = [canvas.width, canvas.height, renderScale, zoom, cam.x, cam.y,
        rect.x, rect.y, rect.width, rect.height,
        resizeFallbackView?.zoom, resizeFallbackView?.camX, resizeFallbackView?.camY,
        resizeFallbackView?.renderScale,
        state.worldEpoch || 0, state.dayOfYear || 0, state.timeOfDay || 0].join("|");
    if (!resizeGapCache) {
        resizeGapCache = document.createElement("canvas");
    }
    if (resizeGapCache.width !== canvas.width || resizeGapCache.height !== canvas.height) {
        resizeGapCache.width = Math.max(1, canvas.width);
        resizeGapCache.height = Math.max(1, canvas.height);
        resizeGapKey = "";
    }
    if (key !== resizeGapKey) {
        const gapCtx = resizeGapCache.getContext("2d");
        if (gapCtx) {
            gapCtx.setTransform(1, 0, 0, 1, 0, 0);
            gapCtx.globalAlpha = 1;
            gapCtx.globalCompositeOperation = "source-over";
            gapCtx.clearRect(0, 0, resizeGapCache.width, resizeGapCache.height);
            paintGapStrips(gapCtx, zoom, cam, canvas, rect, renderScale);
        }
        resizeGapKey = key;
    }
    ctx.drawImage(resizeGapCache, 0, 0);
}
function drawResizeFallbackLayer(ctx, zoom, cam, canvas) {
    const fallback = state.terrainResizeFallback;
    if (!fallback?.isConnected) return false;
    const view = resizeFallbackView;
    if (view) {
        const renderScale = Number(state.renderScale) || 1;
        resizeGapTransform.zoom = view.zoom;
        resizeGapTransform.camX = view.camX;
        resizeGapTransform.camY = view.camY;
        resizeGapTransform.renderScale = view.renderScale;
        const transform = detailTransformFor(resizeGapTransform, zoom, cam, renderScale);
        // Fixed decimals keep tiny floating-point residue out of the CSS
        // transform, so probes and the compositor see a stable plain number.
        const fixed = (value, places) => {
            const rounded = Math.round(value * 10 ** places) / 10 ** places;
            return String(Object.is(rounded, -0) ? 0 : rounded);
        };
        const transformValue = `translate(${fixed(transform.x, 3)}px, ${fixed(transform.y, 3)}px) scale(${fixed(transform.scale, 6)})`;
        if (fallback.style.transformOrigin !== "0 0") fallback.style.transformOrigin = "0 0";
        if (fallback.style.transform !== transformValue) fallback.style.transform = transformValue;
        const rect = transformedLayerRect(transform, canvas.width, canvas.height, renderScale);
        const covers = rect.x <= 1 && rect.y <= 1
            && rect.x + rect.width >= canvas.width - 1 && rect.y + rect.height >= canvas.height - 1;
        setDetailEdgeMask(fallback, !covers);
        if (!covers) paintResizeGapStrips(ctx, zoom, cam, canvas, rect, renderScale);
    }
    // The preserved ground stays below the game canvas so live buildings drawn
    // on the main canvas remain above it during a pan. Raising this copy above
    // the canvas (the old low-end pan rule) hid every building until settle.
    if (fallback.style.zIndex) fallback.style.zIndex = "";
    if (state.canvas?.style?.zIndex) state.canvas.style.zIndex = "";
    return true;
}

export function drawTerrain(ctx) {
    // A pan raises the terrain layer to show the sharp map. Every settled
    // frame owns the reset, whichever renderer draws next.
    if (state.mapPanning !== true) {
        if (state.terrainCanvasEl?.style?.zIndex) state.terrainCanvasEl.style.zIndex = "";
        if (state.canvas?.style?.zIndex) state.canvas.style.zIndex = "";
    }
    const zoom = state.zoom;
    const cam = state.camera;
    const canvas = state.canvas;
    drawResizeFallbackLayer(ctx, zoom, cam, canvas);
    const lowEndPan = isLowEndPan();
    // Named pass timing is off by default. The proof turns it on through the
    // shipped performance probe; a pass over 40 ms is logged with its owner so
    // a slow draw is never left as an unexplained total.
    const previousPhases = state.lastTerrainPhases;
    if (previousPhases) {
        const total = Object.values(previousPhases).reduce((sum, value) => sum + (Number(value) || 0), 0);
        if (total > 40) console.log("TERRAIN_SLOW", Math.round(total), JSON.stringify(previousPhases));
    }
    const terrainProbe = state.performanceProbe?.breakdown ? {} : null;
    state.lastTerrainPhases = terrainProbe;
    let terrainMark = terrainProbe ? performance.now() : 0;
    const terrainPhase = name => {
        if (!terrainProbe) return;
        const now = performance.now();
        const ms = now - terrainMark;
        terrainProbe[name] = Math.round(ms * 10) / 10;
        terrainMark = now;
        if (ms > 40) console.log("TERRAIN_PHASE", name, Math.round(ms));
    };
    const mode = state.terrainRenderer === "canvas"
        ? "canvas"
        : state.terrainRenderer === "webgl"
            ? "webgl"
            : state.terrainAutoMode === "canvas" ? "canvas" : "webgl";

    let glActive = false;
    if (mode === "webgl") glActive = drawTerrainGL();
    if (mode === "webgl" && !glActive) {
        // If the automatic choice guessed wrong, keep the run alive on the
        // Canvas2D path and remember the fallback for the options readout.
        state.terrainAutoMode = "canvas";
        if (state.terrainRenderer === "auto") state.terrainFallback = true;
    }
    state.terrainMode = glActive ? "webgl" : "canvas";

    if (glActive) {
        // The seamless frontier belongs under the fog and over the legacy
        // terrain quad. It never paints inside the founded rectangle.
        drawFrontierGround(ctx, zoom, cam, canvas, "high", { fog: false });
        terrainPhase("frontier");
        drawFogOfWar(ctx, zoom, cam, canvas);
        // Trees exist at every zoom level. The overlay is cached and keeps its
        // old raster transformed while the camera moves, then re-rasterises at
        // the settled view instead of blinking out of existence.
        drawOverlayDecorations(ctx, zoom, cam, canvas);
        drawFrontierFog(ctx, zoom, cam, canvas);
        if (!lowEndPan) {
            drawGrasslandWindOverlay(ctx, zoom, cam, canvas);
            drawSpecialBiomeOverlay(ctx, zoom, cam, canvas);
        }
        // Identity and rare faces stay on screen while the map moves. Their
        // anchors, haze sprite and chunk keys are cached; hiding them here made
        // the player see landmarks pop out at the first key and back at rest.
        state.lastBiomeIdentityVisible = drawBiomeIdentityOverlay(ctx, zoom, cam, canvas);
        if (drawFrontierRareAccents(ctx, zoom, cam, canvas)) {
            drawFrontierFog(ctx, zoom, cam, canvas);
        }
        // Prompt 7: known discoveries sit above fog and below the HUD. The
        // marker layout was 336 ms of main-thread work in the 4x low-end pan
        // profile; like the hazard marks and water motion it returns on the
        // settled frame.
        if (!lowEndPan) drawWorldContentMarkers(ctx, zoom, cam, canvas);
        return;
    }

    // The cached surface contains baked ground, fog and every decoration. It
    // stays on the compositor as its own layer, so panning only moves it; the
    // layer is rebuilt once after the view settles.
    // The cached decoration layer owns the founded rectangle and sits below
    // the game canvas. The frontier is composited onto the game canvas above
    // it, so the layer no longer has to be hidden at the former edge: hiding
    // it also erased every legacy tree the moment the view touched the
    // frontier and created the exact seam this pass removes.
    const viewsFrontier = frontierEnabled() && (
        cam.x < 0 || cam.y < 0
        || cam.x + canvas.width > worldW() * CELL * zoom
        || cam.y + canvas.height > worldH() * CELL * zoom
    );
    if (drawCachedDecorations(ctx, zoom, cam, canvas)) {
        terrainPhase("cachedDecorations");
        drawFrontierGround(ctx, zoom, cam, canvas, "high", { fog: false });
        terrainPhase("frontier");
        if (viewsFrontier) {
            // The same tree, understorey, rock and shore pass that authored the
            // start region is rasterised for explored frontier tiles. In Canvas
            // mode it keeps a small legacy margin so canopies rooted just
            // inside the edge still overhang the new ground, and skips the rest
            // of the rectangle the DOM layer already owns.
            drawOverlayDecorations(ctx, zoom, cam, canvas);
            terrainPhase("overlay");
            // Frontier fog goes above the canopy, exactly like legacy fog.
            drawFrontierFog(ctx, zoom, cam, canvas);
            terrainPhase("frontierFog");
        }
        // The cached decorations path is the one a moving canvas view takes.
        // It must obey the same weak-pan suspension as the WebGL path above:
        // these passes allocate anchors, haze sprites and rare-accent data per
        // call, and they were still running in the measured pan. The settled
        // frame restores every one of them.
        if (!lowEndPan) {
            drawGrasslandWindOverlay(ctx, zoom, cam, canvas);
            drawSpecialBiomeOverlay(ctx, zoom, cam, canvas);
        }
        state.lastBiomeIdentityVisible = drawBiomeIdentityOverlay(ctx, zoom, cam, canvas);
        if (drawFrontierRareAccents(ctx, zoom, cam, canvas)) {
            drawFrontierFog(ctx, zoom, cam, canvas);
        }
        if (!lowEndPan) drawWorldContentMarkers(ctx, zoom, cam, canvas);
        return;
    }
    setTerrainLayerVisible(state.terrainCanvasEl, false);
    if (state.terrainResizeFallback?.isConnected) {
        // The preserved ground sits below this canvas. Painting the cheap baked
        // underlay here would cover it with a flat fill and hide the real old
        // map until the rebuild finishes.
        terrainPhase("resizeFallback");
        return;
    }
    drawBakedGround(ctx, zoom, cam, canvas);
    terrainPhase("bakedGround");
    drawFrontierGround(ctx, zoom, cam, canvas, "high", { fog: false });
    terrainPhase("frontier");
    if (viewsFrontier) {
        drawOverlayDecorations(ctx, zoom, cam, canvas);
    }
    drawFogOfWar(ctx, zoom, cam, canvas);
    if (viewsFrontier) drawFrontierFog(ctx, zoom, cam, canvas);
    if (!lowEndPan) drawSpecialBiomeOverlay(ctx, zoom, cam, canvas);
    state.lastBiomeIdentityVisible = drawBiomeIdentityOverlay(ctx, zoom, cam, canvas);
    if (viewsFrontier && drawFrontierRareAccents(ctx, zoom, cam, canvas)) {
        drawFrontierFog(ctx, zoom, cam, canvas);
    }
    if (viewsFrontier && !lowEndPan) drawWorldContentMarkers(ctx, zoom, cam, canvas);
}

// Seasonal land tint over the baked colour field. The base raster is authored
// once; a tiny low-resolution wash keeps the terrain colours in step with the
// calendar without touching the height field, save data or simulation. It is
// drawn over the visible crop instead of baking a second full-size canvas, so
// the software path never pays for a 500k-pixel copy on a season boundary.
let seasonalOverlay = null;
let seasonalOverlayBase = null;
let seasonalOverlayKey = "";
function seasonalTintOverlay() {
    const base = state.terrainCanvas;
    if (!base) return null;
    const day = Number.isFinite(Number(state.dayOfYear))
        ? Number(state.dayOfYear)
        : (Number(state.seasonIndex) || 0) * 100;
    const climateKey = state.worldOptions?.climate || "temperate";
    const season = seasonalState(day, climateKey);
    const dayBucket = Math.floor(day / 40);
    const map = state.biomeIndexMap;
    const key = [state.worldEpoch, state.worldSeed, state.terrainVersion, base.width, base.height,
        map?.ids?.length || 0, dayBucket, climateKey, season.season].join("|");
    if (base !== seasonalOverlayBase) {
        seasonalOverlayBase = base;
        seasonalOverlayKey = "";
    }
    if (seasonalOverlayKey === key) return seasonalOverlay;
    seasonalOverlayKey = key;
    seasonalOverlay = null;

    const heights = state.heightMap;
    const sea = state.seaLevel ?? 0.33;
    const pixW = Number(state.terrainPixW) || base.width;
    const snow = season.snowCover;
    const turn = season.foliageTurn;
    // The biome identity is always visible; the seasonal state strengthens or
    // shifts it instead of replacing it with one global green/brown sheet.
    // Snow and foliage are independent: a cold autumn with early snow still
    // needs its leaf colour, and a mild wetland winter still needs its dormant
    // grey. The previous max() chain threw the foliage signal away as soon as
    // the first snowflake appeared.
    const strength = Math.max(0.08,
        Math.min(0.44, snow * 0.32 + turn * 0.50 + (season.season === 3 ? 0.04 : 0)));
    if (!heights) return null;

    const scale = 4;
    const ow = Math.max(1, Math.ceil(base.width / scale));
    const oh = Math.max(1, Math.ceil(base.height / scale));
    if (!seasonalOverlay || seasonalOverlay.width !== ow || seasonalOverlay.height !== oh) {
        seasonalOverlay = document.createElement("canvas");
        seasonalOverlay.width = ow;
        seasonalOverlay.height = oh;
    }
    const octx = seasonalOverlay.getContext("2d");
    const image = octx.createImageData(ow, oh);
    const pixels = image.data;
    for (let ty = 0; ty < oh; ty++) {
        const py = Math.min(base.height - 1, Math.floor((ty + 0.5) * base.height / oh));
        for (let tx = 0; tx < ow; tx++) {
            const px = Math.min(base.width - 1, Math.floor((tx + 0.5) * base.width / ow));
            const h = heights[py * pixW + px];
            if (h === undefined || h < sea) continue;
            // Each coarse cell takes the seasonal face of its own biome. The
            // browser smooths the low-resolution canvas when it is drawn, so
            // neighbouring faces meet in a soft ecotone instead of a hard tile
            // edge. This is one bounded image build per season bucket.
            let biome = "meadow";
            if (map?.ids?.length) {
                const stride = Math.max(1, Number(map.stride) || 4);
                const bx = Math.max(0, Math.min(map.width - 1, Math.floor((px / (state.terrainResolution || 1)) / stride)));
                const by = Math.max(0, Math.min(map.height - 1, Math.floor((py / (state.terrainResolution || 1)) / stride)));
                biome = BIOME_MAP_ORDER[map.ids[by * map.width + bx]] || biome;
            }
            const face = BIOME_SEASON_RGB[biome]?.[season.season] || BIOME_SEASON_RGB.meadow[season.season];
            // Frost settles first on high, exposed ground; the low meadow keeps
            // a little green under the wash so winter is not a flat white disc.
            const altitude = Math.max(0, Math.min(1, (h - sea - 0.03) * 7));
            const drift = snow > 0.02
                ? 0.62 + 0.38 * (0.5 + 0.5 * Math.sin(px * 0.024 + py * 0.018))
                : 1;
            const amount = strength * drift * (snow > 0.02 ? 0.62 + altitude * 0.62 : 1);
            const alpha = Math.min(0.36, amount);
            const accentMix = 0.16 + altitude * 0.24 + snow * 0.2;
            let grain = Math.imul(px + 1, 374761393) ^ Math.imul(py + 1, 668265263);
            grain = ((grain ^ (grain >>> 13)) >>> 0) % 19 - 9;
            const texture = grain * (BIOME_GROUND_GRAIN[biome] || 0.04) * 0.7;
            const i = (ty * ow + tx) * 4;
            pixels[i] = Math.max(0, Math.min(255, face.base[0] * (1 - accentMix) + face.accent[0] * accentMix + texture));
            pixels[i + 1] = Math.max(0, Math.min(255, face.base[1] * (1 - accentMix) + face.accent[1] * accentMix + texture));
            pixels[i + 2] = Math.max(0, Math.min(255, face.base[2] * (1 - accentMix) + face.accent[2] * accentMix + texture));
            pixels[i + 3] = Math.round(alpha * 255);
        }
    }
    octx.putImageData(image, 0, 0);
    return seasonalOverlay;
}

function drawBakedGround(ctx, zoom, cam, canvas, quality = "high") {
    // The Canvas field is the production ground. Smoothing stays on even at
    // the closest zoom; a hard nearest-neighbour switch was the main source of
    // the visible block pattern. The transient jump underlay can use low
    // quality because it is replaced by the full detail layer shortly after.
    const tc = state.terrainCanvas;
    ctx.save();
    ctx.fillStyle = "#0a120a";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    if (!tc) {
        ctx.restore();
        return;
    }

    const res = state.terrainResolution || 1;
    const pxPerWorld = CELL * zoom;

    const srcX = Math.max(0, (cam.x / pxPerWorld) * res);
    const srcY = Math.max(0, (cam.y / pxPerWorld) * res);
    const srcW = (canvas.width / pxPerWorld) * res;
    const srcH = (canvas.height / pxPerWorld) * res;

    const sx = Math.max(0, Math.floor(srcX));
    const sy = Math.max(0, Math.floor(srcY));
    const sw = Math.min(tc.width - sx, Math.ceil(srcW) + 2);
    const sh = Math.min(tc.height - sy, Math.ceil(srcH) + 2);

    if (sw <= 0 || sh <= 0) {
        ctx.restore();
        return;
    }

    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = quality;
    const destX = Math.floor((sx / res) * pxPerWorld - cam.x);
    const destY = Math.floor((sy / res) * pxPerWorld - cam.y);
    const destW = Math.ceil((sw / res) * pxPerWorld);
    const destH = Math.ceil((sh / res) * pxPerWorld);
    ctx.drawImage(tc, sx, sy, sw, sh, destX, destY, destW, destH);
    const tint = seasonalTintOverlay();
    if (tint) {
        const ox = sx * tint.width / tc.width;
        const oy = sy * tint.height / tc.height;
        const ow = sw * tint.width / tc.width;
        const oh = sh * tint.height / tc.height;
        ctx.drawImage(tint, ox, oy, ow, oh, destX, destY, destW, destH);
    }
    ctx.restore();
}

// ═══════════════════════════════════════════════════════════════
//  FOG OF WAR
// ═══════════════════════════════════════════════════════════════

function getFogCanvas() {
    let fog = state.fogCanvas;
    const W = worldW(), H = worldH();
    if (!fog || fog.width !== W || fog.height !== H) {
        fog = document.createElement('canvas');
        fog.width = W;
        fog.height = H;
        state.fogCanvas = fog;
        state.fogDirty = true;
        state.fogExploredRef = null;
    }
    if (state.fogDirty || state.fogExploredRef !== state.explored) {
        const fctx = fog.getContext('2d');
        const image = fctx.createImageData(W, H);
        const pixels = image.data;
        for (let y = 0; y < H; y++) {
            for (let x = 0; x < W; x++) {
                if (state.explored[x]?.[y]) continue;
                const i = (y * W + x) * 4;
                pixels[i] = 8; pixels[i + 1] = 10; pixels[i + 2] = 8; pixels[i + 3] = 235;
            }
        }
        fctx.putImageData(image, 0, 0);
        state.fogDirty = false;
        state.fogExploredRef = state.explored;
    }
    return fog;
}

function fogNeeded(cam, zoom, canvas) {
    const cellPx = CELL * zoom;
    if (!(cellPx > 0) || !state.explored) return true;
    const x0 = Math.max(0, Math.floor(cam.x / cellPx));
    const y0 = Math.max(0, Math.floor(cam.y / cellPx));
    const x1 = Math.min(worldW() - 1, Math.floor((cam.x + canvas.width) / cellPx));
    const y1 = Math.min(worldH() - 1, Math.floor((cam.y + canvas.height) / cellPx));
    for (let y = y0; y <= y1; y++) {
        for (let x = x0; x <= x1; x++) {
            if (!state.explored[x]?.[y]) return true;
        }
    }
    return false;
}

function drawFogOfWar(ctx, zoom, cam, canvas, quality = "high") {
    const cellPx = CELL * zoom;
    if (!(cellPx > 0)) return;
    // The fog texture is transparent over explored tiles. The normal view is
    // fully explored, so testing the visible tiles is cheaper than sampling a
    // full-screen transparent texture on every fallback frame.
    if (!fogNeeded(cam, zoom, canvas)) return;
    const fog = getFogCanvas();
    // The fog canvas is one pixel per world tile. Drawing all 176 x 176
    // pixels to a world-sized destination made the browser sample a texture
    // larger than the viewport on every fallback frame. Crop the source to the
    // visible tiles (plus one tile of margin for smoothing) so the cost is
    // bounded by the screen, not by the size of the realm.
    const sx = Math.max(0, Math.floor(cam.x / cellPx) - 1);
    const sy = Math.max(0, Math.floor(cam.y / cellPx) - 1);
    const sw = Math.min(fog.width - sx, Math.ceil(canvas.width / cellPx) + 3);
    const sh = Math.min(fog.height - sy, Math.ceil(canvas.height / cellPx) + 3);
    if (sw <= 0 || sh <= 0) return;
    ctx.save();
    // The exploration mask is one cell per tile. Bilinear display would soften
    // the old hard cell edges; the fog itself is still authoritative.
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = quality;
    ctx.drawImage(
        fog, sx, sy, sw, sh,
        sx * cellPx - cam.x, sy * cellPx - cam.y,
        sw * cellPx, sh * cellPx
    );
    ctx.restore();
}

// ═══════════════════════════════════════════════════════════════
//  CACHED DETAIL LAYER
// ═══════════════════════════════════════════════════════════════

// Trees, understory, rocks, ground grain and shore detail are static for a
// given view. Rasterising them every frame costs hundreds of milliseconds on
// software rendering, so they live on an offscreen canvas and are copied in.
// While the camera or zoom is moving the existing layer is merely shifted;
// once the view settles, it is rebuilt once at the new position.
let detailCanvas = null;
let detailCtx = null;
let detailState = null;
// A detail rebuild is staged offscreen and resumed across frames. The visible
// layer keeps serving the compositor until the replacement is complete, so a
// cold start or a season transition never freezes the frame for the cost of
// the whole decoration raster.
let detailBuild = null;
// Reuse one staging surface. Creating a full canvas for every seasonal rebuild
// produced avoidable graphics/GC churn on the low-end profile. The visible
// detail surface is still separate and remains untouched until the swap.
let detailStageCanvas = null;
let detailStageCtx = null;

// Reuse one hidden DOM canvas for staged rebuilds. Building runs on this back
// buffer while the visible front keeps the complete previous raster, and the
// two layers swap in one step. The old banded copy cleared the visible canvas
// and exposed dark bands under the buildings for several frames.
function ensureDetailStageSurface(width, height, frontSurface) {
    if (!detailStageCanvas || detailStageCanvas === frontSurface) {
        detailStageCanvas = document.createElement("canvas");
        detailStageCanvas.className = "terrain-detail-stage";
        detailStageCanvas.setAttribute("aria-hidden", "true");
        detailStageCanvas.style.position = "absolute";
        detailStageCanvas.style.inset = "0";
        detailStageCanvas.style.display = "block";
        detailStageCanvas.style.width = "100%";
        detailStageCanvas.style.height = "100%";
        detailStageCanvas.style.pointerEvents = "none";
        detailStageCanvas.style.zIndex = "0";
        detailStageCanvas.style.opacity = "0";
        detailStageCanvas.style.visibility = "hidden";
        detailStageCanvas.style.transformOrigin = "0 0";
        detailStageCtx = null;
    }
    const parent = frontSurface?.parentElement;
    if (parent && typeof parent.insertBefore === "function"
        && (detailStageCanvas.parentElement !== parent || frontSurface.nextSibling !== detailStageCanvas)) {
        // Keep the back buffer directly above the front layer in paint order.
        // A hidden move here is free, and at the swap the new raster covers
        // the old one while the old one still protects the first painted frame.
        parent.insertBefore(detailStageCanvas, frontSurface.nextSibling);
    }
    if (detailStageCanvas.width !== width || detailStageCanvas.height !== height) {
        detailStageCanvas.width = width;
        detailStageCanvas.height = height;
    }
    if (!detailStageCtx) {
        try {
            detailStageCtx = detailStageCanvas.getContext("2d", { alpha: false });
        } catch { detailStageCtx = null; }
    }
    // A previous front may still be lingering under the current front for its
    // one protected paint. Never reuse it as a visible back buffer.
    if (detailStageCanvas.style.visibility !== "hidden" || detailStageCanvas.style.opacity !== "0") {
        hideDetachedDetailSurface(detailStageCanvas);
    }
    return detailStageCtx ? detailStageCanvas : null;
}
// A camera jump leaves no useful previous raster. The fallback ground/fog is
// static while the staged build runs, so rasterise it once and blit the cached
// underlay instead of re-sampling the full-screen fog every frame.
let gapCanvas = null;
let gapCtx = null;
let gapKey = "";
// During a moving pan the game canvas carries a small cached copy of the
// previous detail raster, drawn in its live camera-transformed rectangle, and
// live ground/fog strips outside it. The copy moves with the camera instead of
// freezing the floor in place.
let panDetailCopyCanvas = null;
let panDetailCopyCtx = null;
let panDetailCopyState = null;
function ensurePanDetailCopy() {
    if (!detailCanvas || !detailCanvas.width || !detailCanvas.height) return null;
    const width = Math.max(1, Math.round(detailCanvas.width / 4));
    const height = Math.max(1, Math.round(detailCanvas.height / 4));
    if (!panDetailCopyCanvas) {
        panDetailCopyCanvas = document.createElement("canvas");
        panDetailCopyCtx = panDetailCopyCanvas.getContext("2d");
    }
    if (panDetailCopyCanvas.width !== width || panDetailCopyCanvas.height !== height) {
        panDetailCopyCanvas.width = width;
        panDetailCopyCanvas.height = height;
        panDetailCopyState = null;
    }
    if (panDetailCopyCtx && panDetailCopyState !== detailState) {
        panDetailCopyCtx.imageSmoothingEnabled = true;
        panDetailCopyCtx.imageSmoothingQuality = "low";
        panDetailCopyCtx.drawImage(detailCanvas, 0, 0, width, height);
        panDetailCopyState = detailState;
    }
    return panDetailCopyCanvas;
}
const DETAIL_BUILD_SLICE_MS = 3;
// One slice per frame made a rebuild take many wall-clock frames. That kept
// the old layer visible longer and left staging work running into the next
// seasonal window. Spend the remaining frame headroom on another slice while
// keeping a hard per-frame build budget.
const DETAIL_BUILD_FRAME_MS = 3;
// Low-end profiles are CPU-throttled and rasterise on software canvas: a
// single decorated tile can already cost several milliseconds, so the overlay
// slice starts fewer tiles per frame. The rebuild still resumable at the exact
// tile cursor; it only spreads over more settled frames.
const DETAIL_BUILD_FRAME_MS_LOW = 1.4;
// The baked ground and the generated grain were the only unsliced setup work
// in a detail rebuild. Paint the ground in narrow horizontal bands so a
// software canvas never has to scale a whole viewport in one task.
const DETAIL_SETUP_BAND_PX = 16;
// The staged-to-visible copy is also banded. A full 1200x1800 drawImage was
// the last 66 ms settle frame on the 4x software profile.
const DETAIL_COPY_BAND_PX = 64;
// Terrain content changes (exploration, forest growth, roads, seasons) can
// arrive many times per second. Aborting an in-progress multi-frame build on
// every content-key change starves the cache forever: the detail layer never
// finishes and every frame pays for the expensive baked-ground fallback. A
// running build is therefore only abandoned when its viewport or world
// changes. Once a layer is available, content-only refreshes wait for a quiet
// moment, with a bounded maximum age so a changing realm still catches up.
const DETAIL_CONTENT_SETTLE_MS = 500;
const DETAIL_CONTENT_REFRESH_MS = 12000;
let observedView = "";
let observedWidth = 0, observedHeight = 0, observedX = NaN, observedY = NaN, observedZoom = NaN;
let lastViewChangeAt = 0;
let lastContentKey = null;
let lastContentChangeAt = 0;
let lastDetailBuildStartedAt = 0;
let overlayCanvas = null;
let overlayCtx = null;
let overlayState = null;
let overlayView = "";
let overlayLastChangeAt = 0;
let canopyShadeSprite = null;
let canopyShadeSpriteColor = "";
let forestVisibilityCache = { key: "", profile: null };
let forestVisibilitySprite = null;
let forestVisibilitySpriteKey = "";
export function clearForestVisibilityCache() {
    forestVisibilityCache = { key: "", profile: null };
    forestVisibilitySprite = null;
    forestVisibilitySpriteKey = "";
}
export function forestVisibilityCacheStats() {
    return {
        key: forestVisibilityCache.key ? 1 : 0,
        sprite: forestVisibilitySprite ? 1 : 0,
        spriteKey: forestVisibilitySpriteKey ? 1 : 0
    };
}
let forestOcclusionField = null;
let forestOcclusionFieldW = 0;
let forestOcclusionFieldH = 0;
let forestOcclusionFieldSeed = -1;
let forestOcclusionFieldTerrain = -1;
let forestOcclusionFieldVisual = -1;
let forestOcclusionFieldEpoch = -1;
let forestOcclusionFieldClimate = "";
let forestOcclusionFieldForests = -1;
let forestSightOriginActive = false;
let forestSightOriginX = 0;
let forestSightOriginY = 0;
let forestSightTileVisibility = null;
let forestSightTileGenerations = null;
let forestSightTileGeneration = 1;
let forestSightTileW = 0;
let forestSightTileH = 0;
let forestSightTileX = NaN;
let forestSightTileY = NaN;
let forestSightTileSeed = -1;
let forestSightTileTerrain = -1;
let forestSightTileVisual = -1;
let forestSightTileEpoch = -1;
let forestSightTileClimate = "";
let forestSightTileForests = -1;
const FOREST_SIGHT_MIN_DISTANCE = 2.1;

// Cache-build diagnostics. These are written only while a decoration raster is
// being built, never on a presented frame, and keep the close pass honest about
// how many visible tiles it actually visited.
function snapshotForestRenderStats(revision = Number(state.terrainCacheRevision) || 0, fadeCreated = 0, fadeReused = 0) {
    // One frozen record per completed raster. Browser proofs can read the work
    // of a finished build instead of sampling a half-reset live counter. The
    // revision is captured when the build starts, so an old detailed raster
    // finishing after a settings change cannot masquerade as the new one.
    state.terrainForestBuildStats = Object.freeze({
        revision: Number(revision) || 0,
        at: Date.now(),
        detailTiles: Number(state.terrainDetailTiles) || 0,
        detailPasses: Number(state.terrainForestDetailPasses) || 0,
        canopyPasses: Number(state.terrainForestCanopyPasses) || 0,
        understoryPasses: Number(state.terrainForestUnderstoryPasses) || 0,
        mistPasses: Number(state.terrainForestMistPasses) || 0,
        blossomPasses: Number(state.terrainForestBlossomPasses) || 0,
        mastPasses: Number(state.terrainForestMastPasses) || 0,
        insectPasses: Number(state.terrainForestInsectPasses) || 0,
        birdPasses: Number(state.terrainForestBirdPasses) || 0,
        faunaPasses: Number(state.terrainForestFaunaPasses) || 0,
        closeDetailTiles: Number(state.terrainCloseDetailTiles) || 0,
        closeInsectTiles: Number(state.terrainCloseInsectTiles) || 0,
        closeFaunaTiles: Number(state.terrainCloseFaunaTiles) || 0,
        treeDraws: Number(state.terrainTreeDraws) || 0,
        jungleUnderstoryCalls: Number(state.terrainJungleUnderstoryCalls) || 0,
        // Real per-bake wrapper work, not a cumulative process counter. At the
        // restored band both fades are complete, so a bake legitimately creates
        // zero wrappers; a transition bake must reuse one per alpha hundreds of
        // times instead of allocating once per forest tile.
        fadeWrappersCreated: Math.max(0, Number(fadeCreated) || 0),
        fadeWrappersReused: Math.max(0, Number(fadeReused) || 0),
    });
}

function resetTerrainDetailStats() {
    state.terrainDetailTiles = 0;
    state.terrainCloseDetailTiles = 0;
    state.terrainCloseGoodsTiles = 0;
    state.terrainCloseInsectTiles = 0;
    state.terrainCloseFaunaTiles = 0;
    state.terrainFaunaDrawnTiles = 0;
    // 1.2.23.1.268: counters are reset per raster build. They are the real
    // number of decorative forest passes scheduled, not a copy of the flags.
    state.terrainForestCanopyPasses = 0;
    state.terrainForestUnderstoryPasses = 0;
    state.terrainForestMistPasses = 0;
    state.terrainForestBlossomPasses = 0;
    state.terrainForestMastPasses = 0;
    state.terrainForestInsectPasses = 0;
    state.terrainForestBirdPasses = 0;
    state.terrainForestDetailPasses = 0;
    state.terrainForestFaunaPasses = 0;
    state.terrainJungleUnderstoryCalls = 0;
}

// The terrain world key is read several times per draw. Build the string only
// when one of its inputs changes, not once per pan frame.
let worldKeyCache = { seed: null, w: null, h: null, version: null, sea: null, climate: null, forests: null, mode: null, key: "" };
function detailWorldKey() {
    const seed = Number(state.worldSeed) || 0;
    const w = worldW();
    const h = worldH();
    const version = Number(state.terrainVersion) || 0;
    const sea = Number(state.seaLevel) || 0;
    const climate = state.worldOptions?.climate || "temperate";
    const forests = Number(state.worldOptions?.forests) || 0;
    const mode = state.terrainMode;
    if (seed !== worldKeyCache.seed || w !== worldKeyCache.w || h !== worldKeyCache.h
        || version !== worldKeyCache.version || sea !== worldKeyCache.sea
        || climate !== worldKeyCache.climate || forests !== worldKeyCache.forests
        || mode !== worldKeyCache.mode) {
        worldKeyCache = { seed, w, h, version, sea, climate, forests, mode, key: [seed, w, h, version, sea, climate, forests, mode].join("|") };
    }
    return worldKeyCache.key;
}

const contentKeyCache = {
    world: '', day: NaN, hour: NaN, explored: NaN, frontier: NaN, terrain: NaN,
    roads: NaN, buildings: NaN, year: NaN, spriteRevision: NaN, value: '',
};
function detailContentKey() {
    if (frozenDetailKey !== null) return frozenDetailKey;
    // A paused, promoted rest raster is a still the player is reading. Keep its
    // slow sun/season bucket fixed for the life of that still: the atmosphere
    // overlay still moves, but a quarter-hour clock tick must not start another
    // full-surface rebuild under the reader. Roads, buildings, exploration and
    // terrain revisions stay in the key, so real world changes still refresh.
    const readingStill = state.restSharp === true && state.isPaused === true;
    const dayRaw = Number.isFinite(Number(state.dayOfYear))
        ? Number(state.dayOfYear)
        : (Number(state.seasonIndex) || 0) * 100;
    const day = readingStill && Number.isFinite(Number(state.restSharpDay))
        ? Number(state.restSharpDay) : dayRaw;
    // Snow and foliage turn slowly. A multi-day bucket avoids a complete
    // re-rasterisation at every day boundary while still following seasons.
    // Forest growth and seasonal tint are slow visual inputs. A coarse day
    // bucket keeps the raster from being rebuilt every few seconds while a
    // building/road revision still refreshes immediately once the view settles.
    const dayBucket = state.terrainMode === "canvas" ? 40 : 8;
    const hourRaw = Number.isFinite(Number(state.timeOfDay)) ? Number(state.timeOfDay) : 12;
    const hour = readingStill && Number.isFinite(Number(state.restSharpHour))
        ? Number(state.restSharpHour) : hourRaw;
    const world = detailWorldKey();
    const dayKey = Math.floor(day / dayBucket);
    const hourKey = Math.round(hour * 4) / 4;
    const explored = Number(state.exploredRevision) || 0;
    const frontier = Number(state.frontierRevision) || 0;
    const terrain = Number(state.terrainCacheRevision) || 0;
    const roads = Number(state.roads?.revision) || 0;
    const buildings = Number(state.buildingCollisionVersion) || 0;
    const year = Math.max(1, Math.floor(Number(state.year) || 1));
    const spriteRevision = illustratedTreeAssetRevision();
    const cache = contentKeyCache;
    if (cache.world === world && cache.day === dayKey && cache.hour === hourKey
        && cache.explored === explored && cache.frontier === frontier
        && cache.terrain === terrain && cache.roads === roads
        && cache.buildings === buildings && cache.year === year
        && cache.spriteRevision === spriteRevision) return cache.value;
    cache.world = world; cache.day = dayKey; cache.hour = hourKey;
    cache.explored = explored; cache.frontier = frontier; cache.terrain = terrain;
    cache.roads = roads; cache.buildings = buildings; cache.year = year;
    cache.spriteRevision = spriteRevision;
    cache.value = [
        world,
        dayKey,
        // The time-of-day control is manual, not a running clock, and it moves
        // in quarter-hour steps. Quantise to that same step so moving the sun
        // immediately re-bakes the canopy shade instead of leaving the woods
        // in the previous two-hour bucket while the rooftops already moved.
        // The rebuild is still settled-only and sliced across frames, so a
        // drag cannot turn into one long task.
        hourKey,
        explored,
        // Frontier survey writes the sparse Map, not the legacy arrays.
        frontier,
        terrain,
        // Raw forestVisualRevision changes almost every simulation step while
        // trees grow. The day bucket above already carries that slow visual
        // change; including the raw revision here defeated every cache policy
        // and rebuilt the whole viewport on the maximum-age timer.
        roads,
        buildings,
        // Entity count is not a terrain input. Living units, particles and
        // caravans change constantly; keying the decoration cache on the raw
        // array length rebuilt the whole raster many times per second on a
        // low-end device. Buildings and roads already bump their own revisions.
        year,
        // Local illustrated sprites load asynchronously. Their revision is a
        // raster input, so the first successful decode replaces the procedural
        // fallback in the next staged detail bake without a manual refresh.
        spriteRevision,
    ].join("|");
    return cache.value;
}

function beginDetailBuild(zoom, cam, canvas, key, worldKey, surfaceCtx = null) {
    const width = Math.max(1, canvas.width);
    const height = Math.max(1, canvas.height);
    // A cold start has no old raster to preserve, so build directly on the
    // visible surface. Every completed slice is immediately on screen: baked
    // ground first, then grain and decorations. The main canvas never has to
    // repaint the expensive full-viewport fallback while this runs. After a
    // viewport resize, a copy of the old raster covers the stage; build into
    // the offscreen stage and swap it in whole instead of showing dark bands.
    const visible = !detailState && Boolean(surfaceCtx) && !state.terrainResizeFallback;
    let staging = null;
    let stagingCtx = null;
    if (visible) {
        staging = state.terrainCanvasEl;
        stagingCtx = surfaceCtx;
    } else {
        staging = ensureDetailStageSurface(width, height, state.terrainCanvasEl || document.getElementById("terrain-canvas"));
        if (!staging) return null;
        stagingCtx = detailStageCtx;
    }
    if (!stagingCtx) return null;
    resetCanvasDrawState(stagingCtx);
    const setupStart = performance.now();
    // Fill the same base colour drawBakedGround uses, so the bands that have
    // not been painted yet read as dark ground rather than as a transparent
    // canvas. Each band paints its own clipped fog with its ground; a full-
    // viewport fog pass here would put the same unsliced scaling work back.
    stagingCtx.fillStyle = "#0a120a";
    stagingCtx.fillRect(0, 0, staging.width, staging.height);
    if (visible) {
        state.terrainCanvasEl.style.transformOrigin = "0 0";
        state.terrainCanvasEl.style.transform = "translate(0px, 0px) scale(1)";
        setTerrainLayerVisible(state.terrainCanvasEl, true);
    }
    state.terrainTreeDraws = 0;
    resetTerrainDetailStats();
    const fadeAtStart = fadingContextStatsForTest();
    const setupMs = performance.now() - setupStart;
    const build = {
        staging, stagingCtx, zoom,
        camX: cam.x, camY: cam.y,
        key, worldKey,
        revision: Number(state.terrainCacheRevision) || 0,
        renderScale: Number(state.renderScale) || 1,
        width: canvas.width, height: canvas.height,
        cursor: { x: null, y: null },
        grainCursor: { x: null, y: null },
        grainDone: false,
        inkCursor: { x: null, y: null },
        inkDone: false,
        copyY: null,
        visible,
        // The visible cold start used to scale the whole viewport in one
        // task, which is a >50 ms long task on the matrix profile. Paint its
        // base in the same bounded bands as a staged rebuild; the fog is
        // clipped to each band so unexplored ground is never exposed while
        // the layer fills in.
        baseDone: false,
        baseY: 0,
        // Fog is painted with each base band, even for a staged rebuild. The
        // old finish path painted the whole 2 MP mask in one task, which was a
        // 100 ms frame when a pan-settled build completed.
        fogDuringBase: true,
        toothDone: false,
        fadeAtStart,
        startedAt: setupStart,
        workMs: setupMs,
        steps: 0,
    };
    detailBuild = build;
    detailBuildSerial += 1;
    lastDetailBuildStaged = !visible;
    if (visible) advanceDetailBuild(surfaceCtx, canvas);
    state.terrainDecorationBuildMs = Math.round(build.workMs);
    if (!visible) {
        state.terrainBuildThisFrame = setupMs;
        setTerrainLayerVisible(state.terrainCanvasEl, true);
    }
    return build;
}

// One horizontal band of the cached ground. Clipping keeps every band
// pixel-identical to the old single full-view draw, including the soft-light
// grain and seasonal tint, while bounding the scaling work inside a rebuild.
function drawBakedGroundBand(ctx, zoom, cam, canvas, top, bottom, quality = "low") {
    if (!(bottom > top)) return;
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, top, canvas.width, bottom - top);
    ctx.clip();
    drawBakedGround(ctx, zoom, cam, canvas, quality);
    ctx.restore();
}

// A bake paints through helpers that set globalAlpha and sometimes leave it
// behind (the fading proxy deliberately scales absolute alpha). Both staging
// and visible surfaces are reused across bakes, so a partial-fade bake used to
// hand the next full-detail bake a context at e.g. 2/3 alpha: a .50 -> .52
// zoom step produced a washed-out forest raster for one bake. Reset the draw
// state before every bake and before compositing a finished stage.
function setTerrainLayerVisible(surface, visible) {
    if (!surface) return;
    // A resized canvas starts opaque black. A preserved ground copy sits below
    // it until the full offscreen rebuild is swapped in. Never reveal the
    // half-built surface over that copy, even from a settle-path show call.
    const shown = visible && !state.terrainResizeFallback?.isConnected;
    surface.style.opacity = shown ? "1" : "0";
    // Opacity zero still leaves the 2 MP texture in the software compositor.
    // During a weak-device pan the main canvas already draws the cached detail
    // crop, so take the hidden layer out of the layer tree completely. This
    // removes occasional 90 ms raster/commit stalls that had no script at all.
    surface.style.visibility = shown ? "visible" : "hidden";
}

function resetCanvasDrawState(ctx) {
    if (!ctx) return;
    if (typeof ctx.reset === "function") ctx.reset();
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = "source-over";
    if ("filter" in ctx) ctx.filter = "none";
}

function finishDetailBuild(surfaceCtx) {
    const build = detailBuild;
    if (!build) return false;
    const finishStart = performance.now();
    const previousFront = state.terrainCanvasEl;
    if (!build.visible) {
        // Decorations may leave the staging context at the forest fade alpha.
        // Fog is an exploration mask, not authored detail: compose it at full
        // opacity without clearing the staging bitmap.
        if (!build.fogDuringBase) {
            build.stagingCtx.save();
            build.stagingCtx.globalAlpha = 1;
            drawFogOfWar(build.stagingCtx, build.zoom, { x: build.camX, y: build.camY }, {
                width: build.width, height: build.height,
            });
            build.stagingCtx.restore();
        }
        // The completed back buffer already has the whole new raster. Swap
        // the DOM layers in one step instead of clearing the visible surface
        // and copying bands over it: the old banded copy exposed empty ground
        // and mismatched building positions for several frames.
        const next = build.staging;
        const parent = previousFront?.parentElement;
        if (next && previousFront && next !== previousFront && parent
            && next.parentElement === parent && typeof previousFront.removeAttribute === "function") {
            // Give the outgoing layer explicit geometry before it loses the
            // #terrain-canvas id, then keep it visible under the new layer for
            // a painted frame. Hiding it in the same task as the reveal lets the
            // compositor present one frame before the new canvas texture exists,
            // which flashes the bare stage background and building overlays.
            if (previousFront.nextSibling !== next) {
                parent.insertBefore(next, previousFront.nextSibling);
            }
            previousFront.style.position = "absolute";
            previousFront.style.inset = "0";
            previousFront.style.display = "block";
            previousFront.style.width = "100%";
            previousFront.style.height = "100%";
            previousFront.style.pointerEvents = "none";
            previousFront.style.zIndex = "0";
            previousFront.removeAttribute("id");
            next.id = "terrain-canvas";
            next.style.zIndex = "";
            next.style.transformOrigin = "0 0";
            next.style.transform = "translate(0px, 0px) scale(1)";
            next.style.clipPath = "";
            setDetailEdgeMask(next, false);
            next.style.opacity = "1";
            next.style.visibility = "visible";
            state.terrainCanvasEl = next;
            detailCanvas = next;
            detailCtx = build.stagingCtx;
            detailStageCanvas = previousFront;
            detailStageCtx = surfaceCtx || previousFront.getContext("2d", { alpha: false });
            releaseDetailFrontAfterPaint(previousFront);
        } else if (surfaceCtx && next) {
            // Headless test surfaces have no DOM parent to swap; present the
            // complete raster in one blit here.
            resetCanvasDrawState(surfaceCtx);
            surfaceCtx.clearRect(0, 0, detailCanvas.width, detailCanvas.height);
            surfaceCtx.drawImage(next, 0, 0);
            detailStageCanvas = next;
            detailStageCtx = build.stagingCtx;
        }
    }
    const finishMs = performance.now() - finishStart;
    build.workMs += finishMs;
    detailState = {
        key: build.key, worldKey: build.worldKey, zoom: build.zoom,
        camX: build.camX, camY: build.camY, renderScale: build.renderScale,
        width: build.width, height: build.height,
    };
    state.terrainDecorationBuildMs = Math.round(build.workMs);
    state.terrainBuildThisFrame = finishMs;
    state.terrainCacheMisses = (Number(state.terrainCacheMisses) || 0) + 1;
    state.terrainCanvasEl.style.transformOrigin = "0 0";
    state.terrainCanvasEl.style.transform = "translate(0px, 0px) scale(1)";
    // A reset can drop the state reference while its DOM node is still over the
    // stage. Remove by class as well as by handle so no stale map can survive.
    // Drop the preserved ground first so the completed raster is the only layer.
    resizeFallbackView = null;
    if (typeof document.querySelectorAll === "function") {
        document.querySelectorAll(".terrain-resize-fallback").forEach(node => node.remove());
    }
    state.terrainResizeFallback = null;
    if (state.canvas?.style?.zIndex) state.canvas.style.zIndex = "";
    setTerrainLayerVisible(state.terrainCanvasEl, true);
    setDetailEdgeMask(state.terrainCanvasEl, false);
    const fadeAtFinish = fadingContextStatsForTest();
    snapshotForestRenderStats(build.revision,
        fadeAtFinish.created - build.fadeAtStart.created,
        fadeAtFinish.reused - build.fadeAtStart.reused);
    detailBuild = null;
    return true;
}

function advanceDetailBuild(surfaceCtx, canvas) {
    const build = detailBuild;
    if (!build) return false;
    const stepStart = performance.now();
    // A paused realm draws at 30 FPS. The normal 3 ms budget then needs more
    // than ten seconds for a full raster, so a paused inspection kept a stale
    // or quarter-size map on screen. Spend a larger slice while paused: the
    // player is reading the map, and the rebuild must finish in a few frames.
    // Founding is the one time a longer task is hidden behind the loading
    // gate; finish the first sharp raster there instead of revealing a
    // half-painted map to the player.
    const frameBudget = state.terrainWarmup ? 16 : state.isPaused ? 12
        : isLowEndRenderProfile() ? 3 : 6;
    const sliceBudget = state.terrainWarmup ? 8 : DETAIL_BUILD_SLICE_MS;
    let done = false;
    // Process at most one hard frame budget. Each slice still stops at a tile
    // boundary, so a single expensive tile can never split its canvas state.
    while (!done && performance.now() - stepStart < frameBudget) {
        const sliceStart = performance.now();
        const sliceDeadline = Math.min(
            sliceStart + sliceBudget,
            stepStart + frameBudget
        );
        if (!build.baseDone) {
            const nextY = Math.min(build.height, build.baseY + DETAIL_SETUP_BAND_PX);
            drawBakedGroundBand(build.stagingCtx, build.zoom, { x: build.camX, y: build.camY },
                canvas, build.baseY, nextY);
            if (build.fogDuringBase) {
                build.stagingCtx.save();
                build.stagingCtx.beginPath();
                build.stagingCtx.rect(0, build.baseY, build.width, nextY - build.baseY);
                build.stagingCtx.clip();
                drawFogOfWar(build.stagingCtx, build.zoom, { x: build.camX, y: build.camY }, canvas);
                build.stagingCtx.restore();
            }
            build.baseY = nextY;
            build.baseDone = nextY >= build.height;
            build.steps += 1;
            build.workMs += performance.now() - sliceStart;
            continue;
        }
        if (!build.toothDone) {
            build.toothDone = advancePaperTooth(build.width, build.height, sliceDeadline);
            if (build.toothDone) drawPaperTooth(build.stagingCtx);
            build.steps += 1;
            build.workMs += performance.now() - sliceStart;
            continue;
        }
        if (!build.inkDone) {
            build.inkDone = drawGroundInk(
                build.stagingCtx,
                build.zoom,
                { x: build.camX, y: build.camY },
                canvas,
                build.inkCursor,
                sliceDeadline
            );
            build.steps += 1;
            build.workMs += performance.now() - sliceStart;
            continue;
        }
        if (!build.grainDone) {
            build.grainDone = drawGroundGrain(
                build.stagingCtx,
                build.zoom,
                { x: build.camX, y: build.camY },
                canvas,
                build.grainCursor,
                sliceDeadline
            );
            build.steps += 1;
            build.workMs += performance.now() - sliceStart;
            continue;
        }
        done = drawTerrainDecorations(
            build.stagingCtx,
            build.zoom,
            { x: build.camX, y: build.camY },
            canvas,
            build.cursor,
            sliceDeadline
        );
        build.steps += 1;
        build.workMs += performance.now() - sliceStart;
    }
    const stepMs = performance.now() - stepStart;
    if (done) return finishDetailBuild(surfaceCtx);
    state.terrainDecorationBuildMs = Math.round(build.workMs);
    state.terrainBuildThisFrame = stepMs;
    // A visible cold-start layer is already serving the compositor. Do not
    // hide it or repaint the full fallback while later slices are pending.
    if (!build.visible && !build.hideOld) setTerrainLayerVisible(state.terrainCanvasEl, true);
    return build.visible;
}


function ensureTerrainSurface(canvas) {
    let surface = state.terrainCanvasEl || document.getElementById("terrain-canvas");
    if (!surface) return null;
    if (surface.width !== canvas.width || surface.height !== canvas.height) {
        surface.width = Math.max(1, canvas.width);
        surface.height = Math.max(1, canvas.height);
        surface.style.transformOrigin = "0 0";
        surface.style.transform = "";
        detailState = null;
        detailBuild = null;
        observedView = "";
    }
    let context = null;
    try {
        context = surface.getContext("2d", { alpha: false });
    } catch { /* a WebGL canvas cannot become a 2D surface */ }
    if (!context) {
        // Switching renderer at runtime needs a fresh DOM canvas because a
        // canvas keeps its first context type for its whole lifetime.
        const replacement = surface.cloneNode(false);
        replacement.width = surface.width;
        replacement.height = surface.height;
        replacement.style.opacity = "";
        replacement.style.transform = "";
        surface.replaceWith(replacement);
        surface = replacement;
        state.terrainCanvasEl = surface;
        context = surface.getContext("2d", { alpha: false });
    }
    if (!context) return null;
    if (detailCanvas !== surface) {
        detailCanvas = surface;
        detailCtx = context;
        detailState = null;
        detailBuild = null;
        observedView = "";
    }
    return detailCtx;
}

// WebGL paints the ground itself, but the authored trees, understory, rocks
// and shore props are still Canvas artwork. Keep that transparent overlay in
// its own cache so switching to WebGL does not lose a single decoration.
// A settled rebuild is staged and sliced across frames. The previous raster
// stays on screen until the new one is complete, so a dense close view cannot
// turn a camera stop into a multi-hundred-millisecond long task.
let overlayBuild = null;
let overlayStageCanvas = null;
let overlayStageCtx = null;

function overlayStageSurface(canvas) {
    if (!overlayStageCanvas || overlayStageCanvas.width !== canvas.width || overlayStageCanvas.height !== canvas.height) {
        overlayStageCanvas = document.createElement("canvas");
        overlayStageCanvas.width = Math.max(1, canvas.width);
        overlayStageCanvas.height = Math.max(1, canvas.height);
        overlayStageCtx = overlayStageCanvas.getContext("2d");
    }
    return overlayStageCtx;
}

function startOverlayBuild(zoom, cam, canvas, key, worldKey, renderScale, signature, frontierOnly = false) {
    const stage = overlayStageSurface(canvas);
    if (!stage) return false;
    resetCanvasDrawState(stage);
    stage.clearRect(0, 0, overlayStageCanvas.width, overlayStageCanvas.height);
    state.terrainTreeDraws = 0;
    resetTerrainDetailStats();
    const fadeAtStart = fadingContextStatsForTest();
    overlayBuild = {
        stage, zoom, camX: cam.x, camY: cam.y, key, worldKey, renderScale, frontierOnly,
        revision: Number(state.terrainCacheRevision) || 0,
        width: canvas.width, height: canvas.height, signature, fadeAtStart,
        cursor: { x: null, y: null }, startedAt: performance.now(), workMs: 0,
    };
    state.terrainDecorationBuildMs = 0;
    state.terrainBuildThisFrame = 0;
    return true;
}

function advanceOverlayBuild(canvas) {
    const build = overlayBuild;
    if (!build) return false;
    const stepStart = performance.now();
    const deadline = stepStart + (isLowEndRenderProfile() ? DETAIL_BUILD_FRAME_MS_LOW : DETAIL_BUILD_FRAME_MS);
    const done = drawTerrainDecorations(
        build.stage, build.zoom, { x: build.camX, y: build.camY }, canvas,
        build.cursor, deadline,
        { endless: true, frontierOnly: Boolean(build.frontierOnly) }
    );
    const stepMs = performance.now() - stepStart;
    build.workMs += stepMs;
    state.terrainDecorationBuildMs = Math.round(build.workMs);
    state.terrainBuildThisFrame = stepMs;
    if (!done) return false;
    // The backing size can change while the old overlay is still serving the
    // view. Swap in a surface of the new size only now that the replacement is
    // complete; the old raster stays drawable (and world-aligned) until here.
    if (!overlayCanvas || overlayCanvas.width !== build.width
        || overlayCanvas.height !== build.height || !overlayCtx) {
        overlayCanvas = document.createElement("canvas");
        overlayCanvas.width = Math.max(1, build.width);
        overlayCanvas.height = Math.max(1, build.height);
        overlayCtx = overlayCanvas.getContext("2d");
    }
    resetCanvasDrawState(overlayCtx);
    overlayCtx.clearRect(0, 0, overlayCanvas.width, overlayCanvas.height);
    overlayCtx.drawImage(overlayStageCanvas, 0, 0);
    overlayState = {
        key: build.key, worldKey: build.worldKey, zoom: build.zoom,
        camX: build.camX, camY: build.camY, renderScale: build.renderScale,
        width: build.width, height: build.height,
        frontierOnly: Boolean(build.frontierOnly),
    };
    state.terrainCacheMisses = (Number(state.terrainCacheMisses) || 0) + 1;
    const fadeAtFinish = fadingContextStatsForTest();
    snapshotForestRenderStats(build.revision,
        fadeAtFinish.created - build.fadeAtStart.created,
        fadeAtFinish.reused - build.fadeAtStart.reused);
    overlayBuild = null;
    return true;
}

const detailTransformRequest = {
    previousZoom: 1, previousCameraX: 0, previousCameraY: 0, previousRenderScale: 1,
    zoom: 1, cameraX: 0, cameraY: 0, renderScale: 1,
};
function detailTransformFor(previous, zoom, cam, renderScale) {
    const request = detailTransformRequest;
    request.previousZoom = previous.zoom;
    request.previousCameraX = previous.camX;
    request.previousCameraY = previous.camY;
    request.previousRenderScale = previous.renderScale;
    request.zoom = zoom;
    request.cameraX = cam.x;
    request.cameraY = cam.y;
    request.renderScale = renderScale;
    return detailLayerTransform(request);
}

let overlayPanCanvas = null;
let overlayPanCtx = null;
let overlayPanSource = null;
let overlayPanWidth = 0;
let overlayPanHeight = 0;
function overlayPanCopy(width, height) {
    // A rest-sharp overlay is authored at device density. Blitting that large
    // canvas down to the interaction backing on every pan frame was a 15-25 ms
    // software cost at 4x. Keep one small copy for the moving frames.
    if (!overlayPanCanvas || overlayPanCanvas.width !== width || overlayPanCanvas.height !== height) {
        overlayPanCanvas = document.createElement("canvas");
        overlayPanCanvas.width = Math.max(1, width);
        overlayPanCanvas.height = Math.max(1, height);
        overlayPanCtx = overlayPanCanvas.getContext("2d");
        overlayPanSource = null;
    }
    if (overlayPanCtx && (overlayPanSource !== overlayState || overlayPanWidth !== width || overlayPanHeight !== height)) {
        overlayPanCtx.setTransform(1, 0, 0, 1, 0, 0);
        overlayPanCtx.globalAlpha = 1;
        overlayPanCtx.globalCompositeOperation = "source-over";
        overlayPanCtx.clearRect(0, 0, width, height);
        overlayPanCtx.imageSmoothingEnabled = true;
        overlayPanCtx.imageSmoothingQuality = "low";
        overlayPanCtx.drawImage(overlayCanvas, 0, 0, width, height);
        overlayPanSource = overlayState;
        overlayPanWidth = width;
        overlayPanHeight = height;
    }
    return overlayPanCanvas;
}

function drawCachedOverlay(ctx, zoom, cam, canvas, renderScale) {
    if (!overlayState) return;
    const transform = detailTransformFor(overlayState, zoom, cam, renderScale);
    const destWidth = overlayState.width * transform.backingScale;
    const destHeight = overlayState.height * transform.backingScale;
    let source = overlayCanvas;
    if (state.mapPanning === true && canvas
        && (overlayCanvas.width > canvas.width + 1 || overlayCanvas.height > canvas.height + 1)) {
        const copy = overlayPanCopy(canvas.width, canvas.height);
        if (copy) source = copy;
    }
    ctx.drawImage(
        source,
        transform.backingX, transform.backingY,
        destWidth, destHeight
    );
    state.terrainCacheHits = (Number(state.terrainCacheHits) || 0) + 1;
}

function drawOverlayDecorations(ctx, zoom, cam, canvas) {
    // A moving camera keeps the old canopy raster transformed with the live
    // camera. Starting or finishing a build during a pan puts a full-canvas
    // composite inside the measured frame, so no rebuild runs here. Returning
    // early instead of blitting the cache made every frontier tree disappear
    // on the first pan frame and exposed the bare baked ground as a flat block.
    if (state.mapPanning === true) {
        if (!overlayState || !overlayCanvas) return;
        const renderScale = Number(state.renderScale) || 1;
        // The transform also maps an overlay authored at another backing size
        // or render scale. Keeping it visible across a rest-sharp demotion is
        // what stops frontier trees from vanishing over bare baked ground.
        drawCachedOverlay(ctx, zoom, cam, canvas, renderScale);
        return;
    }
    if (!overlayCanvas || !overlayCtx) {
        overlayCanvas = document.createElement("canvas");
        overlayCanvas.width = Math.max(1, canvas.width);
        overlayCanvas.height = Math.max(1, canvas.height);
        overlayCtx = overlayCanvas.getContext("2d");
        overlayState = null;
        overlayView = "";
        overlayBuild = null;
    }
    if (!overlayCtx) return;

    const now = performance.now();
    // Use sub-pixel precision here. Rounding the zoom to three decimals made a
    // slow final interpolation step look "settled" for several frames while
    // the view was still creeping, which rebuilt the cache repeatedly.
    const signature = [
        canvas.width, canvas.height,
        Math.round(cam.x * 10), Math.round(cam.y * 10),
        Math.round(zoom * 100000),
    ].join(":");
    if (signature !== overlayView) {
        overlayView = signature;
        overlayLastChangeAt = now;
    }
    const settled = now - overlayLastChangeAt >= DETAIL_SETTLE_MS;
    const renderScale = Number(state.renderScale) || 1;
    // Canvas mode already has the founded rectangle authored into the DOM
    // terrain layer. Its opaque layer covers anything painted below, so the
    // overlay only needs the frontier. WebGL has no such layer and keeps the
    // whole visible field.
    const frontierOnly = state.terrainMode === "canvas";
    const key = detailContentKey() + "|" + (frontierOnly ? "frontier" : "all");
    const worldKey = detailWorldKey();
    const surfaceMatches = Boolean(overlayState
        && overlayState.width === canvas.width
        && overlayState.height === canvas.height
        && overlayState.renderScale === renderScale
        && overlayState.frontierOnly === frontierOnly);
    const sameWorld = surfaceMatches && overlayState.worldKey === worldKey;

    // A build belongs to one exact view and world. Panning, zooming or a world
    // swap abandons it instead of letting stale work finish into the cache.
    if (overlayBuild && (overlayBuild.signature !== signature
        || overlayBuild.worldKey !== worldKey
        || overlayBuild.frontierOnly !== frontierOnly
        || overlayBuild.width !== canvas.width
        || overlayBuild.height !== canvas.height
        || overlayBuild.renderScale !== renderScale)) {
        overlayBuild = null;
    }

    if (!sameWorld) {
        // A new realm or canvas cannot be reused. Wait for the view to settle
        // before staging a decoration raster for a moving camera; a cold start
        // has no old raster to protect, so it starts immediately.
        if (overlayState && !settled) {
            drawCachedOverlay(ctx, zoom, cam, canvas, renderScale);
            return;
        }
        if (!overlayBuild) startOverlayBuild(zoom, cam, canvas, key, worldKey, renderScale, signature, frontierOnly);
        if (overlayBuild) advanceOverlayBuild(canvas);
        drawCachedOverlay(ctx, zoom, cam, canvas, renderScale);
        return;
    }

    const contentStale = overlayState.key !== key;
    const viewMoved = Math.abs(overlayState.zoom - zoom) > 0.00005
        || Math.abs(overlayState.camX - cam.x) > 0.02
        || Math.abs(overlayState.camY - cam.y) > 0.02;
    if (settled && (contentStale || viewMoved)) {
        if (!overlayBuild) startOverlayBuild(zoom, cam, canvas, key, worldKey, renderScale, signature, frontierOnly);
        if (overlayBuild) advanceOverlayBuild(canvas);
        drawCachedOverlay(ctx, zoom, cam, canvas, renderScale);
        return;
    }

    // Keep the old raster on screen while panning, zooming or staging a new
    // one. Its world-space positions are preserved by the transform, so trees
    // do not vanish during the settle/build window.
    drawCachedOverlay(ctx, zoom, cam, canvas, renderScale);
}

// One screen-space fog/occlusion wall for a closed conifer stand. The profile
// is sampled once per centre tile and day bucket, never per pixel or per tile.
function forestVisibilityProfile(canvas, camera, zoom) {
    if (!state.heightMap) return null;
    const cellPx = CELL * zoom;
    if (!(cellPx > 0)) return null;
    const tx = Math.max(0, Math.min(worldW() - 1, Math.floor((camera.x + canvas.width * 0.5) / cellPx)));
    const ty = Math.max(0, Math.min(worldH() - 1, Math.floor((camera.y + canvas.height * 0.5) / cellPx)));
    const day = Number.isFinite(Number(state.dayOfYear))
        ? Number(state.dayOfYear)
        : (Number(state.seasonIndex) || 0) * 100;
    const dayBucket = Math.floor(day / 4);
    const climate = state.worldOptions?.climate || "temperate";
    const forestsOption = state.worldOptions?.forests ?? 52;
    const weather = state.weather || "clear";
    const hourBucket = Math.floor((Number(state.timeOfDay) || 12) * 2);
    const zoomBucket = Math.round(zoom * 100);
    // Compare scalars and build the cache key only on a real change. A moving
    // pan changes tx/ty, so the key is rebuilt when it should be; a stationary
    // or sub-pixel move no longer allocates a 12-field string every frame.
    const cache = forestVisibilityCache;
    if (cache.seed === state.worldSeed && cache.version === state.terrainVersion
        && cache.tx === tx && cache.ty === ty && cache.day === dayBucket
        && cache.climate === climate && cache.forests === forestsOption
        && cache.weather === weather && cache.hour === hourBucket
        && cache.zoom === zoomBucket && cache.width === canvas.width && cache.height === canvas.height) {
        return cache.profile;
    }
    const key = [
        state.worldSeed, state.terrainVersion, tx, ty, dayBucket,
        climate, forestsOption, weather, hourBucket, zoomBucket,
        canvas.width, canvas.height,
    ].join("|");

    const wx = tx + 0.5, wy = ty + 0.5;
    const h = getHeightAt(wx, wy);
    const m = getMoistureAt(wx, wy);
    const temp = getTemperatureAt(wx, wy);
    let profile = null;
    if (forestPotentialAt({ moisture: m, temperature: temp, height: h, forests: forestsOption, rockLine: 0.92 })) {
        let stockRatio = 1;
        let succession = null;
        let drainage = 0;
        try {
            const node = getResourceNodeAt(tx, ty) || getFrontierResourceNodeAt(tx, ty);
            if (node?.forestCapacity > 0) stockRatio = node.forestStock / node.forestCapacity;
            succession = node?.forestSuccession || null;
            drainage = Number(node?.forestDrainage) || 0;
        } catch { /* a preview can render before resource geography exists */ }
        const stand = forestStandAt(wx, wy, {
            seed: Number(state.worldSeed) || 1, moisture: m, temperature: temp,
            height: h, climate, forests: forestsOption, stockRatio, rockLine: 0.92, succession, drainage,
        });
        profile = forestSightProfile(stand, { tileSize: cellPx, viewportWidth: canvas.width, viewportHeight: canvas.height });
    }
    forestVisibilityCache = {
        seed: state.worldSeed, version: state.terrainVersion, tx, ty, day: dayBucket,
        climate, forests: forestsOption, weather, hour: hourBucket, zoom: zoomBucket,
        width: canvas.width, height: canvas.height, key, profile,
    };
    return profile;
}

// A compact Uint8Array is the only allocation in this pass. 0 is unknown, 1 is
// open, and 2..255 stores the quantised sight block. It is rebuilt only when
// the world or the forest stock changes, never per frame or per entity.
function prepareForestOcclusionField() {
    const W = worldW();
    const H = worldH();
    if (!(W > 0 && H > 0)) return false;
    const seed = Number(state.worldSeed) || 0;
    const terrain = Number(state.terrainVersion) || 0;
    const visual = Number(state.forestVisualRevision) || 0;
    const epoch = Number(state.worldEpoch) || 0;
    const climate = String(state.worldOptions?.climate || "temperate");
    const forests = Number(state.worldOptions?.forests ?? 52);
    if (!forestOcclusionField || W !== forestOcclusionFieldW || H !== forestOcclusionFieldH
        || seed !== forestOcclusionFieldSeed || terrain !== forestOcclusionFieldTerrain
        || visual !== forestOcclusionFieldVisual || epoch !== forestOcclusionFieldEpoch
        || climate !== forestOcclusionFieldClimate || forests !== forestOcclusionFieldForests) {
        forestOcclusionField = new Uint8Array(W * H);
        if (!forestSightTileVisibility || W !== forestSightTileW || H !== forestSightTileH) {
            forestSightTileVisibility = new Uint8Array(W * H);
            forestSightTileGenerations = new Uint32Array(W * H);
            forestSightTileGeneration = 1;
            forestSightTileW = W;
            forestSightTileH = H;
        }
        forestOcclusionFieldW = W;
        forestOcclusionFieldH = H;
        forestOcclusionFieldSeed = seed;
        forestOcclusionFieldTerrain = terrain;
        forestOcclusionFieldVisual = visual;
        forestOcclusionFieldEpoch = epoch;
        forestOcclusionFieldClimate = climate;
        forestOcclusionFieldForests = forests;
    }
    return Boolean(state.resourceGeography);
}

function forestOcclusionAt(tx, ty) {
    const W = worldW();
    const H = worldH();
    if (!Number.isInteger(tx) || !Number.isInteger(ty) || tx < 0 || ty < 0 || tx >= W || ty >= H) return 0;
    if (!prepareForestOcclusionField()) return 0;
    const index = ty * W + tx;
    const cached = forestOcclusionField[index];
    if (cached) return cached === 1 ? 0 : (cached - 1) / 254;
    let strength = 0;
    const geo = state.resourceGeography;
    if (geo?.forestCapacity && geo.forestCapacity[index] > 0) {
        try {
            const node = getResourceNodeAt(tx, ty) || getFrontierResourceNodeAt(tx, ty);
            strength = Number(node?.forestSightStrength) || 0;
        } catch { strength = 0; }
    }
    if (strength <= 0.01) forestOcclusionField[index] = 1;
    else forestOcclusionField[index] = Math.min(255, 2 + Math.round(Math.min(1, strength) * 252));
    return strength;
}

// The camera centre is the sight anchor because this game has no separate
// avatar entity. The origin is mutable and updated once per rendered frame, so
// the per-entity DDA below allocates nothing.
export function updateForestSightOrigin(canvas, camera, zoom) {
    const cellPx = CELL * zoom;
    if (!canvas || !camera || !(cellPx > 0) || !state.heightMap || !prepareForestOcclusionField()) {
        forestSightOriginActive = false;
        return false;
    }
    const x = (camera.x + canvas.width * 0.5) / cellPx;
    const y = (camera.y + canvas.height * 0.5) / cellPx;
    if (!Number.isFinite(x) || !Number.isFinite(y)) {
        forestSightOriginActive = false;
        return false;
    }
    forestSightOriginX = Math.max(0, Math.min(worldW(), x));
    forestSightOriginY = Math.max(0, Math.min(worldH(), y));
    forestSightOriginActive = true;

    // Cache line-of-sight per target tile. The generation changes when the
    // camera looks from another tile or the forest changes; a query inside one
    // generation never repeats the DDA. This is the shared cache for entities,
    // markers, effects and cached terrain fauna.
    const tileX = Math.floor(forestSightOriginX);
    const tileY = Math.floor(forestSightOriginY);
    const seed = Number(state.worldSeed) || 0;
    const terrain = Number(state.terrainVersion) || 0;
    const visual = Number(state.forestVisualRevision) || 0;
    const epoch = Number(state.worldEpoch) || 0;
    const climate = String(state.worldOptions?.climate || "temperate");
    const forests = Number(state.worldOptions?.forests ?? 52);
    if (tileX !== forestSightTileX || tileY !== forestSightTileY
        || seed !== forestSightTileSeed || terrain !== forestSightTileTerrain
        || visual !== forestSightTileVisual || epoch !== forestSightTileEpoch
        || climate !== forestSightTileClimate || forests !== forestSightTileForests) {
        forestSightTileX = tileX;
        forestSightTileY = tileY;
        forestSightTileSeed = seed;
        forestSightTileTerrain = terrain;
        forestSightTileVisual = visual;
        forestSightTileEpoch = epoch;
        forestSightTileClimate = climate;
        forestSightTileForests = forests;
        forestSightTileGeneration = (forestSightTileGeneration + 1) >>> 0;
        if (forestSightTileGeneration === 0) {
            forestSightTileGeneration = 1;
            forestSightTileGenerations?.fill(0);
        }
    }
    return true;
}

// True when the target is visible from the camera anchor. Dense conifer tiles
// between the two points block it; the same distance through open ground does
// not. The renderer caches the resulting entity list for 100 ms, so this scan
// never runs once per frame for a moving crowd.
export function isForestSightVisible(x, y) {
    if (!forestSightOriginActive) return true;
    // A weak camera move is a navigation view, not a ground study. The forest
    // wall still covers the view, but per-entity occlusion is suspended: each
    // check walks a DDA through forest stands and allocates a full stand record
    // per tile. At 480 pan frames that was several megabytes of short-lived
    // objects and the trigger for a 55-92 ms collection. The settled frame
    // restores exact sight before the player reads the map.
    if (isLowEndPan()) return true;
    const tx = Math.floor(Number(x));
    const ty = Math.floor(Number(y));
    const W = worldW();
    const H = worldH();
    if (!Number.isInteger(tx) || !Number.isInteger(ty) || tx < 0 || ty < 0 || tx >= W || ty >= H) return true;
    // Toxic fog swallows the middle distance. It is a real sight limit, not a
    // tint: the same rule hides entities and forest cover beyond the radius.
    const fog = Number(state.environmentalHazards?.magic?.fog) || 0;
    if (fog > 0.25) {
        const radius = Math.max(4, 12 - fog * 7);
        if (Math.hypot(Number(x) - forestSightOriginX, Number(y) - forestSightOriginY) > radius) return false;
    }
    if (!forestSightTileVisibility || forestSightTileW !== W || forestSightTileH !== H) {
        return !forestLineOfSightBlocked(
            forestSightOriginX, forestSightOriginY, Number(x), Number(y),
            forestOcclusionAt, FOREST_SIGHT_MIN_DISTANCE
        );
    }
    const index = ty * W + tx;
    if (forestSightTileGenerations[index] !== forestSightTileGeneration) {
        const visible = !forestLineOfSightBlocked(
            forestSightOriginX, forestSightOriginY, Number(x), Number(y),
            forestOcclusionAt, FOREST_SIGHT_MIN_DISTANCE
        );
        forestSightTileVisibility[index] = visible ? 1 : 0;
        forestSightTileGenerations[index] = forestSightTileGeneration;
    }
    return forestSightTileVisibility[index] === 1;
}

function forestVisibilitySpriteFor(color, strength) {
    const key = color + "|" + strength.toFixed(3);
    if (forestVisibilitySprite && forestVisibilitySpriteKey === key) return forestVisibilitySprite;
    const sprite = document.createElement("canvas");
    sprite.width = 256;
    sprite.height = 256;
    const sctx = sprite.getContext("2d");
    if (!sctx) return sprite;
    const gradient = sctx.createRadialGradient(128, 128, 4, 128, 128, 126);
    gradient.addColorStop(0, `rgba(${color},0)`);
    gradient.addColorStop(0.52, `rgba(${color},0)`);
    gradient.addColorStop(0.78, `rgba(${color},${strength * 0.4})`);
    gradient.addColorStop(1, `rgba(${color},${strength})`);
    sctx.fillStyle = gradient;
    sctx.fillRect(0, 0, 256, 256);
    forestVisibilitySprite = sprite;
    forestVisibilitySpriteKey = key;
    return sprite;
}

// Draw after entities so the atmospheric wall sits over the world, while the
// real per-entity occlusion happens before drawing. It is a single cached
// radial sprite plus four solid edge rectangles: cheap on a low-end GPU and
// independent of how many trees are in the stand. Open stands return
// `limited: false` and cost only the profile lookup.
let lastForestWallProfile = null;
let lastForestWallKey = "";
export function drawForestVisibility(ctx, canvas, camera, zoom) {
    if (!ctx || !canvas || !camera) return;
    // The wall belongs to the settled view. During a weak pan the detail layer
    // already shows the moving fallback, and reusing the previous stand profile
    // painted a dark wall over open ground the camera had just entered. Skip
    // the wall for the short move; the exact profile returns on the next rest.
    if (isLowEndPan() || isLowEndRenderProfile()) return;
    const key = `${Math.round(Number(camera.x) || 0)}:${Math.round(Number(camera.y) || 0)}`
        + `:${Number(zoom) || 0}:${canvas.width}x${canvas.height}`
        + `:${state.season || ""}:${Math.floor(Number(state.day) || 0)}`;
    let profile;
    if (lastForestWallProfile && lastForestWallKey === key) {
        profile = lastForestWallProfile;
    } else {
        profile = forestVisibilityProfile(canvas, camera, zoom);
        // Cache an open result too. Only caching a limited wall reran the whole
        // stand and dynamics query on every open-ground frame; that query was
        // the largest remaining allocation in the profile.
        lastForestWallProfile = profile;
        lastForestWallKey = key;
    }
    if (!profile?.limited || profile.strength <= 0.01) return;
    const width = canvas.width;
    const height = canvas.height;
    const cx = width * 0.5;
    const cy = height * 0.5;
    const radius = Math.max(1, profile.radiusPx);
    const left = cx - radius;
    const top = cy - radius;
    const size = radius * 2;
    const right = left + size;
    const bottom = top + size;
    ctx.save();
    ctx.fillStyle = `rgba(${profile.color},${profile.strength})`;
    // Fill only outside the sprite. Filling the whole screen and drawing a
    // transparent centre over it would not clear the haze again.
    if (left > 0) ctx.fillRect(0, 0, left, height);
    if (right < width) ctx.fillRect(right, 0, width - right, height);
    const bandLeft = Math.max(0, left);
    const bandWidth = Math.max(0, Math.min(width, right) - bandLeft);
    if (top > 0 && bandWidth > 0) ctx.fillRect(bandLeft, 0, bandWidth, top);
    if (bottom < height && bandWidth > 0) ctx.fillRect(bandLeft, bottom, bandWidth, height - bottom);
    ctx.drawImage(forestVisibilitySpriteFor(profile.color, profile.strength), left, top, size, size);
    ctx.restore();
}

const DETAIL_EDGE_FEATHER_PX = 48;
const DETAIL_EDGE_MASK = `linear-gradient(to right, transparent 0, black ${DETAIL_EDGE_FEATHER_PX}px, black calc(100% - ${DETAIL_EDGE_FEATHER_PX}px), transparent 100%), linear-gradient(to bottom, transparent 0, black ${DETAIL_EDGE_FEATHER_PX}px, black calc(100% - ${DETAIL_EDGE_FEATHER_PX}px), transparent 100%)`;
function setDetailEdgeMask(surface, active) {
    if (!surface) return;
    if (active) {
        const composite = surface.style.maskComposite || surface.style.webkitMaskComposite;
        if (surface.style.maskImage === DETAIL_EDGE_MASK && composite) return;
        surface.style.maskImage = DETAIL_EDGE_MASK;
        surface.style.webkitMaskImage = DETAIL_EDGE_MASK;
        surface.style.webkitMaskComposite = "source-in";
        surface.style.maskComposite = "intersect";
    } else if (surface.style.maskImage || surface.style.webkitMaskImage
        || surface.style.maskComposite || surface.style.webkitMaskComposite) {
        // Setting maskImage back to "" used to leave the old mask-composite
        // token inline forever. Clear the composite properties explicitly so a
        // reused front canvas carries no stale mask state.
        surface.style.maskImage = "";
        surface.style.webkitMaskImage = "";
        surface.style.maskComposite = "";
        surface.style.webkitMaskComposite = "";
    }
}

function hideDetachedDetailSurface(surface) {
    if (!surface) return;
    surface.style.opacity = "0";
    surface.style.visibility = "hidden";
    surface.style.zIndex = "0";
    surface.style.transformOrigin = "0 0";
    surface.style.transform = "translate(0px, 0px) scale(1)";
    surface.style.clipPath = "";
    setDetailEdgeMask(surface, false);
}

function releaseDetailFrontAfterPaint(previousFront) {
    if (!previousFront) return;
    let frames = 0;
    const wait = () => {
        if (previousFront === state.terrainCanvasEl || !previousFront.isConnected) return;
        frames += 1;
        if (frames < 2) {
            if (typeof requestAnimationFrame === "function") requestAnimationFrame(wait);
            else setTimeout(wait, 16);
            return;
        }
        hideDetachedDetailSurface(previousFront);
    };
    if (typeof requestAnimationFrame === "function") requestAnimationFrame(wait);
    else setTimeout(wait, 16);
}

function drawPreviousDetailLayer(ctx, zoom, cam, canvas) {
    if (!detailState) return false;
    const renderScale = Number(state.renderScale) || 1;
    // Keep the existing raster visible while the camera or zoom is moving.
    // Trees and ground detail are world objects, so the whole layer can be
    // translated and scaled without losing any of them. Newly exposed strips
    // are filled with the cheap baked surface until the settled rebuild.
    const transform = detailTransformFor(detailState, zoom, cam, renderScale);
    // A stationary camera produces the same transform every frame. Reassigning
    // it anyway marks the large terrain layer dirty and forces a compositor
    // commit on software renderers. Only write when the composited value
    // actually changes; a moving camera still updates immediately.
    const surface = state.terrainCanvasEl;
    const weakPan = isWeakPan();
    if (surface) {
        if (surface.style.zIndex) surface.style.zIndex = "";
        if (state.canvas?.style?.zIndex) state.canvas.style.zIndex = "";
        if (weakPan) {
            // Updating a 600x900 compositor layer every drag frame blocked the
            // software rasteriser for up to 300 ms on the 4x profile. The weak
            // move uses the main canvas as the single moving surface instead:
            // live strips plus the cached detail copy, with buildings drawn on
            // top of that same canvas in live camera coordinates.
            setTerrainLayerVisible(surface, false);
        } else {
            if (surface.style.transformOrigin !== "0 0") surface.style.transformOrigin = "0 0";
            // Follow the camera with the sharp layer instead of copying it.
            // The layer stays below the game canvas; the canvas keeps its
            // interior transparent so the sharp floor shows through, and
            // buildings drawn on the canvas move in the same live transform.
            const transformValue = `translate(${transform.x}px, ${transform.y}px) scale(${transform.scale})`;
            if (surface.style.transform !== transformValue) surface.style.transform = transformValue;
            setTerrainLayerVisible(surface, true);
            setDetailEdgeMask(surface, state.mapPanning !== true && (
                Math.abs(transform.x) > 1e-6 || Math.abs(transform.y) > 1e-6
                || Math.abs(transform.scale - 1) > 1e-6));
        }
    }
    if (state.mapPanning === true) {
        // The moving floor covers the exposed strips with live baked ground and
        // fog. On full-resolution moves the sharp DOM layer stays below the
        // canvas, so the interior stays transparent and buildings are drawn on
        // the canvas above it. On the weak move the DOM layer is hidden and the
        // cached detail copy fills the interior on this same canvas.
        const floorRect = transformedLayerRect(transform, canvas.width, canvas.height, renderScale);
        // A transformed layer that still covers the viewport leaves no exposed
        // strip to paint. The old seam margin painted a full-height border of
        // detailed trees on every pan frame, which was a 300 ms long task on
        // the 4x profile for a view that needed no strip at all.
        const covers = floorRect.x <= 1 && floorRect.y <= 1
            && floorRect.x + floorRect.width >= canvas.width - 1
            && floorRect.y + floorRect.height >= canvas.height - 1;
        // With a preserved resize surface, drawResizeFallbackLayer owns the
        // exposed strips (cached per view). Painting them a second time here
        // doubled the software-canvas cost of every low-end pan frame.
        if (!covers && !state.terrainResizeFallback?.isConnected) {
            paintGapStrips(ctx, zoom, cam, canvas, floorRect, renderScale);
        }
        if (weakPan && !state.terrainResizeFallback?.isConnected) {
            const detailCopy = ensurePanDetailCopy();
            if (detailCopy && floorRect.width > 0 && floorRect.height > 0) {
                ctx.save();
                ctx.imageSmoothingEnabled = true;
                ctx.imageSmoothingQuality = "low";
                ctx.drawImage(detailCopy, 0, 0, detailCopy.width, detailCopy.height,
                    floorRect.x, floorRect.y, floorRect.width, floorRect.height);
                ctx.restore();
            }
        }
        state.terrainCacheHits = (Number(state.terrainCacheHits) || 0) + 1;
        return true;
    }
    drawDetailLayerGaps(ctx, zoom, cam, canvas, transform);
    state.terrainCacheHits = (Number(state.terrainCacheHits) || 0) + 1;
    return true;
}

function drawCachedDecorations(ctx, zoom, cam, canvas) {
    // The moving-pan guard hides the DOM terrain layer from the compositor.
    // Restore it on the first settled frame, whichever detail path follows.
    if (state.mapPanning !== true && state.terrainCanvasEl) {
        if (state.terrainCanvasEl.style.opacity === "0") {
            setTerrainLayerVisible(state.terrainCanvasEl, true);
        }
        if (state.terrainCanvasEl.style.zIndex) state.terrainCanvasEl.style.zIndex = "";
    }
    const surfaceCtx = ensureTerrainSurface(canvas);
    if (!surfaceCtx) return false;

    const now = performance.now();
    // Compare scalars. The colon-joined signature allocated a string on every
    // pan frame just to answer "did the view move?".
    const viewX = Math.round(cam.x * 10), viewY = Math.round(cam.y * 10);
    const viewZoom = Math.round(zoom * 100000);
    if (observedWidth !== canvas.width || observedHeight !== canvas.height
        || observedX !== viewX || observedY !== viewY || observedZoom !== viewZoom) {
        observedWidth = canvas.width; observedHeight = canvas.height;
        observedX = viewX; observedY = viewY; observedZoom = viewZoom;
        observedView = "";
        lastViewChangeAt = now;
    }
    const settled = now - lastViewChangeAt >= DETAIL_SETTLE_MS;
    const key = detailContentKey();
    if (key !== lastContentKey) {
        lastContentKey = key;
        lastContentChangeAt = now;
    }
    const contentSettled = now - lastContentChangeAt >= DETAIL_CONTENT_SETTLE_MS;
    const worldKey = detailWorldKey();
    const renderScale = Number(state.renderScale) || 1;

    // A paused player is inspecting the map, so the paused view must become
    // exact. The old shortcut kept a stale raster (or its quarter-size copy)
    // on screen until the realm resumed, which made the map look soft and
    // misplaced after a zoom. The rebuild is sliced, so it stays inside the
    // frame budget while the realm is paused.
    // Keyboard and pointer pans share the same moving-camera window. Do not
    // start a sliced rebuild while the view is moving: a long frame can look
    // "settled" to a time-only test, and the finish composite then lands in the
    // middle of a pan as a 100 ms task. The old raster still covers the view.
    if (state.mapPanning === true) {
        // Staged builds use a hidden back buffer, so dropping one never leaves
        // a half-written visible raster. Keep the completed old front under the
        // move and start a fresh rebuild once the camera settles.
        if (detailBuild && !detailBuild.visible) detailBuild = null;
        return detailState ? drawPreviousDetailLayer(ctx, zoom, cam, canvas) : false;
    }

    // Resume or abandon the staged layer before deciding whether a new one is
    // needed. A changed camera, content key or surface can never be mixed into
    // the raster that is currently being built.
    if (detailBuild) {
        const build = detailBuild;
        // The staged raster belongs to its viewport. A changed content key is
        // not a reason to discard that work: the completed layer stays visible
        // and a later refresh picks up newer content. Only a different
        // surface, world, zoom or camera invalidates the staged pixels.
        const matches = build.width === canvas.width
            && build.height === canvas.height
            && build.renderScale === renderScale
            && build.worldKey === worldKey
            && Math.abs(build.zoom - zoom) <= 0.00005
            && Math.abs(build.camX - cam.x) <= 0.02
            && Math.abs(build.camY - cam.y) <= 0.02;
        if (!matches) {
            detailBuild = null;
        } else {
            const finished = advanceDetailBuild(surfaceCtx, canvas);
            if (finished) return true;
            // A visible cold-start build is already on screen; a staged rebuild
            // keeps the previous layer. Neither needs the full fallback pass.
            if (build.visible) return true;
            if (build.hideOld && state.terrainCanvasEl) {
                // The old raster is almost entirely outside the viewport after
                // a camera jump. Keep it hidden until the new raster is ready;
                // the fallback ground is cheaper than compositing two
                // full-screen canvases.
                setTerrainLayerVisible(state.terrainCanvasEl, false);
            }
            return detailState ? drawPreviousDetailLayer(ctx, zoom, cam, canvas) : false;
        }
    }

    if (!detailState) {
        // The first layer is started immediately; later rebuilds wait for the
        // camera to settle so a moving view does not create throwaway rasters.
        lastDetailBuildStartedAt = now;
        const first = beginDetailBuild(zoom, cam, canvas, key, worldKey, surfaceCtx);
        return Boolean(first?.visible);
    }

    const surfaceMatches = detailState.width === canvas.width
        && detailState.height === canvas.height
        && detailState.renderScale === renderScale;
    const worldMatches = detailState.worldKey === worldKey;
    if (!surfaceMatches) {
        // A different canvas size or render scale cannot reuse the old raster.
        state.terrainCanvasEl.style.transformOrigin = "0 0";
        setTerrainLayerVisible(state.terrainCanvasEl, false);
        detailState = null;
        if (!settled) return false;
        beginDetailBuild(zoom, cam, canvas, key, worldKey);
        return false;
    }
    if (!worldMatches) {
        // A world/terrain revision invalidates the decoration content, not the
        // composited layer. Keep the old raster serving the viewport and stage
        // the replacement offscreen; clearing it made a founded realm flash
        // back to bare ground whenever late startup data bumped the world key.
        if (!settled) return drawPreviousDetailLayer(ctx, zoom, cam, canvas);
        beginDetailBuild(zoom, cam, canvas, key, worldKey, surfaceCtx);
        return drawPreviousDetailLayer(ctx, zoom, cam, canvas);
    }

    const contentStale = detailState.key !== key;
    const viewMoved = Math.abs(detailState.zoom - zoom) > 0.00005
        || Math.abs(detailState.camX - cam.x) > 0.02
        || Math.abs(detailState.camY - cam.y) > 0.02;
    // Never replace a usable layer just because content is still changing.
    // The old raster keeps the world visible and cheap while a refresh waits
    // for a quiet window (or for the bounded maximum age).
    const contentRefreshDue = settled && contentStale
        && (contentSettled || now - lastDetailBuildStartedAt >= DETAIL_CONTENT_REFRESH_MS);
    if (contentRefreshDue || (settled && viewMoved)) {
        lastDetailBuildStartedAt = now;
        beginDetailBuild(zoom, cam, canvas, key, worldKey, surfaceCtx);
        return drawPreviousDetailLayer(ctx, zoom, cam, canvas);
    }

    return drawPreviousDetailLayer(ctx, zoom, cam, canvas);
}

function drawDetailLayerGaps(ctx, zoom, cam, canvas, transform) {
    const rect = transformedLayerRect(transform, canvas.width, canvas.height, Number(state.renderScale) || 1);
    const coveredWidth = Math.max(0, Math.min(canvas.width, rect.x + rect.width) - Math.max(0, rect.x));
    const coveredHeight = Math.max(0, Math.min(canvas.height, rect.y + rect.height) - Math.max(0, rect.y));
    const coverage = (coveredWidth * coveredHeight) / Math.max(1, canvas.width * canvas.height);
    if (detailBuild) {
        // A camera jump can leave the previous raster almost entirely off-screen.
        // In that case hide its DOM layer so the browser does not composite a
        // full-screen canvas that contributes almost no visible pixels. A normal
        // pan or a preset zoom still keeps the old layer, which keeps the terrain
        // detail continuous while the new raster is staged.
        if (coverage < 0.25) {
            detailBuild.hideOld = true;
            setTerrainLayerVisible(state.terrainCanvasEl, false);
        } else if (detailBuild.hideOld) {
            detailBuild.hideOld = false;
            setTerrainLayerVisible(state.terrainCanvasEl, true);
        }
    }
    // When most of the previous raster is off-screen we hide its DOM layer and
    // replace the whole viewport with the cheap baked ground. The old clip
    // below must not be applied in that case: its interior was exactly the
    // rectangle left transparent by the hidden layer (a dark band after every
    // zoom or camera jump). Paint the underlay edge-to-edge instead.
    // A moving camera can leave most of the old raster off-screen. Do not
    // re-bake the full viewport on every pan frame to fill that area: at 4x
    // CPU that was the remaining 49 ms draw spike. Keep the cached quarter-size
    // copy of the old raster on screen until the sliced rebuild swaps in the
    // exact view. Only a cold start without any raster needs the ground bake.
    // A completed old raster always covers the transition. Blit its quarter-
    // size copy before the rectangle checks so a camera jump cannot expose an
    // empty canvas even when the old layer is completely off-screen.
    // A camera jump leaves too little of the old raster to cover the view.
    // The old quarter-size copy filled the gap with a blurred full-screen
    // texture. Hide that stale layer and paint the sharp baked ground and fog
    // edge-to-edge until the sliced rebuild becomes visible. This path is the
    // only owner of a low-coverage frame; do not put the quarter copy back.
    const lowCoverage = Boolean(detailBuild)
        && (coverage < 0.25 || rect.width <= 0 || rect.height <= 0);
    if (lowCoverage) {
        setTerrainLayerVisible(state.terrainCanvasEl, false);
        const signature = [
            canvas.width, canvas.height,
            Math.round(zoom * 100000),
            Math.round(cam.x * 10), Math.round(cam.y * 10),
            Number(state.renderScale) || 1,
            detailContentKey(),
            Number(state.exploredRevision) || 0,
            state.fogDirty ? 1 : 0,
        ].join("|");
        if (!gapCtx || gapCanvas.width !== canvas.width || gapCanvas.height !== canvas.height) {
            gapCanvas = document.createElement("canvas");
            gapCanvas.width = Math.max(1, canvas.width);
            gapCanvas.height = Math.max(1, canvas.height);
            gapCtx = gapCanvas.getContext("2d", { alpha: false });
            gapKey = "";
        }
        if (gapKey !== signature) {
            if (gapCtx) {
                // This underlay exists only while the staged detail layer is
                // rebuilding. Low-quality upscaling keeps the first fog raster
                // out of the long-task budget; the settled layer uses high.
                drawBakedGround(gapCtx, zoom, cam, canvas, "low");
                drawFogOfWar(gapCtx, zoom, cam, canvas, "low");
            }
            gapKey = signature;
        }
        if (gapCtx) ctx.drawImage(gapCanvas, 0, 0);
        return;
    }
    if (rect.width <= 0 || rect.height <= 0) return;
    // A settled layer covers the whole viewport. There is no uncovered strip
    // to fill; the clipped ground/fog blit would otherwise reprocess a
    // full-screen texture every frame on a low-end software rasteriser.
    if (rect.x <= 1 && rect.y <= 1 && rect.x + rect.width >= canvas.width - 1 && rect.y + rect.height >= canvas.height - 1) return;
    // Paint only the strips outside the transformed detail layer. The old
    // full-viewport copy drew on the game canvas above the DOM terrain layer
    // and hid the moving floor, so buildings slid over a frozen background.
    // Bake the real ground into the strips at the live camera so they line up
    // with the sharp layer and the entities; the centre stays transparent so
    // the transformed DOM layer shows through.
    paintGapStrips(ctx, zoom, cam, canvas, rect, Number(state.renderScale) || 1);
}

// At rooftop distance the full bark, lobe and twig artwork is smaller than a
// few pixels. This impostor keeps the tree's position, species colour and
// silhouette, but avoids thousands of invisible path operations. It is still
// a tree at that tile: it never fades out because the camera moved.
// Landscape/district LOD for a closed wood. These are canopy silhouettes, not
// another tree renderer: the same stand species and seasonal palette drive
// them, and the close LOD takes over at the rooftops threshold.
function drawMassCanopy(ctx, px, py, radius, stand, climate, seed, lightSeed, sizeScale = 1, preview = false) {
    const definition = FOREST_SPECIES[stand?.forest ? pickSpecies(stand, seed) : "oak"] || FOREST_SPECIES.oak;
    const r = Math.max(1.1, Number(radius) || 1);
    if (preview) {
        // A gap-preview strip lives for a few moving frames at 4x CPU. Two flat
        // colour fills carry the seasonal crown mass without per-crown palette
        // mixing, outlines, snow or species silhouettes; the settled rebuild
        // restores the full canopy art.
        const turn = climate?.foliageTurn || 0;
        const crown = turn > 0.5 ? definition.autumn[0] : definition.summer[0];
        const light = turn > 0.5 ? definition.autumn[1] : definition.summer[1];
        ctx.save();
        ctx.globalAlpha = 0.88;
        if (definition.conifer) {
            ctx.fillStyle = crown;
            ctx.beginPath();
            ctx.moveTo(px, py - r * 1.05);
            ctx.lineTo(px - r * 0.82, py + r * 0.48);
            ctx.lineTo(px + r * 0.82, py + r * 0.48);
            ctx.closePath();
            ctx.fill();
            ctx.globalAlpha = 0.5;
            ctx.fillStyle = light;
            ctx.beginPath();
            ctx.moveTo(px, py - r * 1.05);
            ctx.lineTo(px - r * 0.18, py + r * 0.1);
            ctx.lineTo(px + r * 0.28, py + r * 0.1);
            ctx.closePath();
            ctx.fill();
        } else {
            ctx.fillStyle = crown;
            ctx.beginPath();
            ctx.ellipse(px, py, r * 0.98, r * 0.72, 0, 0, Math.PI * 2);
            ctx.fill();
            ctx.globalAlpha = 0.5;
            ctx.fillStyle = light;
            ctx.beginPath();
            ctx.ellipse(px - r * 0.2, py - r * 0.2, r * 0.46, r * 0.3, -0.3, 0, Math.PI * 2);
            ctx.fill();
        }
        ctx.restore();
        return;
    }
    const presentation = stand?.forest ? forestPresentationProfileForStand(stand) : null;
    const turn = Math.max(0, Math.min(1, climate.foliageTurn + (presentation ? presentation.leaves.turnShift / 120 : 0)));
    let crown = mixHex(definition.summer[0], definition.autumn[0], turn);
    let light = mixHex(definition.summer[1], definition.autumn[1], turn);
    if (presentation) {
        const regional = turn > 0.5 ? presentation.leaves.autumn : presentation.leaves.summer;
        crown = mixHex(crown, regional, 0.2);
        light = mixHex(light, presentation.leaves.summerLight, 0.16);
    }
    const family = presentation?.family || (definition.conifer ? 'conifer' : 'broadleaf');
    const aspect = presentation ? presentation.crown.aspect : (definition.conifer ? 0.72 : 0.9);
    ctx.save();
    ctx.globalAlpha = 0.9;
    if (family === 'conifer') {
        const tiers = presentation ? Math.max(3, Math.min(7, presentation.crown.tiers)) : (definition.crownShape === 'crown' ? 3 : 4);
        for (let tier = 0; tier < tiers; tier++) {
            const base = py + r * (0.38 - tier * 0.16);
            const half = r * (1 - tier * 0.14) * (definition.crown || 1) * (0.6 + aspect * 0.5);
            ctx.fillStyle = tier % 2 ? light : crown;
            ctx.beginPath();
            ctx.moveTo(px + (lightSeed - 0.5) * r * 0.12, base - r * (0.9 + aspect * 0.3));
            ctx.lineTo(px - half, base);
            ctx.lineTo(px + half, base);
            ctx.closePath();
            ctx.fill();
        }
    } else if (family === 'umbrella' || family === 'baobab' || family === 'thorn') {
        // Flat-topped acacia, baobab and thorn crowns are wider than they are
        // tall. A trunk mass and a low canopy slab read at landscape distance.
        const canopyY = py - r * (family === 'baobab' ? 0.5 : 0.26);
        const trunkW = family === 'baobab' ? r * 0.42 : r * 0.16;
        ctx.fillStyle = presentation?.leaves.summer || definition.bark;
        ctx.fillRect(px - trunkW * 0.5, py - r * 0.2, trunkW, r * 0.6);
        ctx.fillStyle = crown;
        ctx.beginPath();
        ctx.ellipse(px, canopyY, r * (family === 'thorn' ? 0.72 : 1.12),
            r * (family === 'baobab' ? 0.34 : 0.3), 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.globalAlpha = 0.55;
        ctx.fillStyle = light;
        ctx.beginPath();
        ctx.ellipse(px - r * 0.2, canopyY - r * 0.08, r * 0.42, r * 0.14, -0.1, 0, Math.PI * 2);
        ctx.fill();
    } else if (family === 'columnar') {
        const points = crownSilhouette(seed, Math.floor(lightSeed * 7), definition.lobes || 3,
            r * 0.56, r * 1.22, 0.8);
        ctx.fillStyle = crown;
        traceCrown(ctx, px, py - r * 0.24, points);
        ctx.fill();
        ctx.globalAlpha = 0.5;
        ctx.fillStyle = light;
        traceCrown(ctx, px - r * 0.12, py - r * 0.34, crownSilhouette(seed + 0.2, 2,
            definition.lobes || 3, r * 0.3, r * 0.74, 0.9));
        ctx.fill();
    } else if (family === 'mangrove') {
        // Stilt roots under a low crown are the mangrove's map signature.
        ctx.strokeStyle = presentation?.leaves.summer || definition.bark;
        ctx.lineWidth = Math.max(0.7, r * 0.07);
        for (const side of [-1, -0.4, 0.4, 1]) {
            ctx.beginPath();
            ctx.moveTo(px + side * r * 0.42, py + r * 0.52);
            ctx.lineTo(px + side * r * 0.12, py - r * 0.12);
            ctx.stroke();
        }
        ctx.fillStyle = crown;
        traceCrown(ctx, px, py - r * 0.24, crownSilhouette(seed, Math.floor(lightSeed * 7),
            definition.lobes || 3, r * 0.94, r * 0.56, 1));
        ctx.fill();
    } else {
        const irregularity = (definition.form === 'airy' ? 1.2 : 0.86) * (1 + (presentation?.crown.asymmetry || 0) * 0.7);
        const points = crownSilhouette(seed, Math.floor(lightSeed * 7), definition.lobes || 4,
            r * (1 + (presentation?.crown.asymmetry || 0) * 0.12), r * aspect, irregularity);
        // A dark under-print keeps the small silhouette readable on a dark
        // forest floor; it is not a second renderer or a per-frame effect.
        ctx.fillStyle = "rgba(16, 31, 20, 0.28)";
        ctx.beginPath();
        ctx.ellipse(px, py + r * 0.18, r * 0.98, r * 0.58, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = crown;
        traceCrown(ctx, px, py, points);
        ctx.fill();
        ctx.globalAlpha = 0.62;
        ctx.fillStyle = light;
        ctx.beginPath();
        ctx.ellipse(px - r * 0.2, py - r * 0.2, r * 0.5, r * 0.34, -0.3, 0, Math.PI * 2);
        ctx.fill();
        if (forestCanopyContrast()) {
            ctx.globalAlpha = 0.55;
            strokeCrownContour(ctx, px, py, points, '#101a12', Math.max(0.6, r * 0.08), seed, 0.18);
        }
    }
    if (forestCanopyContrast()) {
        // A dark cartographic edge keeps a closed crown from merging with the
        // shade behind it. The contour follows the family silhouette: a spire,
        // a flat acacia slab, a stilt crown or a round broadleaf mass.
        const outlineY = family === 'umbrella' || family === 'baobab' || family === 'thorn'
            ? py - r * (family === 'baobab' ? 0.5 : 0.26)
            : family === 'conifer' ? py - r * 0.26 : py - r * 0.18;
        ctx.globalAlpha = 0.52;
        ctx.strokeStyle = "#0f1810";
        ctx.lineWidth = Math.max(0.65, r * 0.075);
        ctx.beginPath();
        if (family === 'conifer') {
            ctx.moveTo(px, py - r * (1.08 + aspect * 0.3));
            ctx.lineTo(px - r * (0.8 + aspect * 0.28), py + r * 0.3);
            ctx.lineTo(px + r * (0.8 + aspect * 0.28), py + r * 0.3);
            ctx.closePath();
        } else if (family === 'umbrella' || family === 'baobab' || family === 'thorn') {
            ctx.ellipse(px, outlineY, r * (family === 'thorn' ? 0.72 : 1.12), r * 0.3, 0, 0, Math.PI * 2);
        } else if (family === 'columnar') {
            ctx.ellipse(px, py - r * 0.24, r * 0.56, r * 1.22, 0, 0, Math.PI * 2);
        } else {
            ctx.ellipse(px, outlineY, r * Math.min(1.22, 0.82 + aspect * 0.3), r * 0.6, 0, 0, Math.PI * 2);
        }
        ctx.stroke();
    }
    if (climate.snowCover > 0.24) {
        const snowLoad = Math.min(1, climate.snowCover * 0.72 * (forestSnowRetention(stand) || 1));
        ctx.globalAlpha = Math.min(0.9, snowLoad);
        ctx.fillStyle = "#eef6fb";
        ctx.beginPath();
        ctx.ellipse(px, py - r * 0.5, r * 0.55, r * 0.16, 0, 0, Math.PI * 2);
        ctx.fill();
    }
    ctx.restore();
}

function drawDistantTree(ctx, px, py, cellPx, tick, s2, s3, stand, climate, dayOfYear, sun = null, sizeScale = 1) {
    const s = Math.max(0.35, cellPx / 48) * Math.max(0.6, Math.min(1.6, Number(sizeScale) || 1));
    const definition = FOREST_SPECIES[stand?.forest ? pickSpecies(stand, s3) : 'oak'] || FOREST_SPECIES.oak;
    const treeForm = stand?.forest ? forestTreeForm(stand, s2) : null;
    const ageScale = treeForm?.ageScale ?? (stand?.forest ? Math.max(0.55, Number(stand.ageScale) || 1) : 1);
    const heightScale = (treeForm?.heightScale || 1)
        * Math.max(0.9, Math.min(1.1, Number(stand?.vegetationHeight) || 1));
    const crownScale = treeForm?.crownScale || 1;
    const trunkScale = treeForm?.trunkScale || 1;
    const presentation = stand?.forest ? forestPresentationProfileForStand(stand) : null;
    const swayAmplitude = stand?.forest ? forestSwayAmplitude(stand, definition.id) : 1.2;
    const swayFrequency = stand?.forest ? forestSwayFrequency(stand) : 0.045;
    const sway = Math.sin(tick * swayFrequency + s2 * 13) * Math.min(swayAmplitude, s * 0.9) * windMultiplier()
        + (treeForm?.lean || 0) * s * 0.6;
    const trunkH = (10 + definition.height * 3) * s * ageScale * heightScale;
    const baseY = py + 5.5 * s;
    const crownY = baseY - trunkH * 0.78;
    const radius = Math.max(0.9, (8.4 + s2 * 2.5) * s * definition.crown * ageScale * crownScale
        * (presentation ? 0.82 + presentation.crown.aspect * 0.22 : 1));
    const bare = !definition.conifer && climate.snowCover > (0.55 + (presentation ? presentation.snow.bareShare * 0.08 : 0))
        && !['oak', 'beech', 'linden'].includes(definition.id);
    const turn = Math.max(0, Math.min(1, climate.foliageTurn + (definition.id === 'birch' ? 0.12 : 0)
        + (presentation ? presentation.leaves.turnShift / 120 : 0)));

    ctx.save();
    ctx.lineCap = 'round';
    if (definition.conifer) {
        // At impostor distance the full seasonal sampler is unnecessary; the
        // climate state already carries the same turn and snow values. Larch is
        // the only conifer that drops its silhouette in winter.
        const foliage = {
            turn: climate.foliageTurn,
            leaf: definition.deciduousNeedles ? Math.max(0, 1 - climate.foliageTurn * 1.15) : 1,
            snow: Math.min(1, climate.snowCover * (definition.snowRetention || 1)
                * (presentation ? presentation.snow.retention : 1)),
            bare: Boolean(definition.deciduousNeedles && climate.snowCover > 0.45),
        };
        const height = (11 + definition.height * 16) * s * ageScale * heightScale * (stand?.treeline ? 0.62 : 1);
        const trunkW = Math.max(0.65, definition.trunk * 1.7 * s * trunkScale);
        ctx.fillStyle = definition.bark;
        ctx.fillRect(px - trunkW * 0.5, py + 2 * s, trunkW, height * 0.9);
        if (foliage.bare) {
            ctx.strokeStyle = definition.barkLight;
            ctx.lineWidth = Math.max(0.55, s * 0.8);
            for (let tier = 0; tier < 4; tier++) {
                const y = py + 2 * s - height * (0.18 + tier * 0.19);
                const reach = (8 - tier * 1.1) * s * ageScale;
                ctx.beginPath();
                ctx.moveTo(px, y);
                ctx.lineTo(px - reach, y + reach * 0.34);
                ctx.moveTo(px, y);
                ctx.lineTo(px + reach, y + reach * 0.34);
                ctx.stroke();
            }
        } else {
            const needle = mixHex(definition.summer[0], definition.autumn[0], foliage.turn);
            const light = mixHex(definition.summer[1], definition.autumn[1], foliage.turn);
            const tiers = definition.crownShape === 'crown' ? 3 : 5;
            for (let tier = 0; tier < tiers; tier++) {
                const base = py + 2 * s - height * (0.12 + tier * 0.19);
                const top = base - height * 0.36;
                const width = (8.4 - tier * 1.18) * s * definition.crown * ageScale * crownScale;
                ctx.fillStyle = tier % 2 ? light : needle;
                ctx.beginPath();
                ctx.moveTo(px + sway, top);
                ctx.lineTo(px - width, base);
                ctx.lineTo(px + width, base);
                ctx.closePath();
                ctx.fill();
            }
            if (foliage.snow > 0.22) {
                ctx.globalAlpha = Math.min(0.85, foliage.snow);
                ctx.fillStyle = '#eef6fb';
                ctx.beginPath();
                ctx.ellipse(px + sway, py + 2 * s - height * 0.76, 3.4 * s * definition.crown, 1.2 * s, 0, 0, Math.PI * 2);
                ctx.fill();
            }
        }
        ctx.restore();
        return;
    }
    if (bare) {
        ctx.strokeStyle = definition.bark;
        ctx.lineWidth = Math.max(0.65, s * (definition.trunk + 0.4));
        ctx.beginPath();
        ctx.moveTo(px, baseY);
        ctx.lineTo(px + sway, crownY + radius * 0.25);
        ctx.moveTo(px + sway * 0.5, crownY + radius * 0.55);
        ctx.lineTo(px - radius * 0.65, crownY - radius * 0.1);
        ctx.moveTo(px + sway * 0.5, crownY + radius * 0.35);
        ctx.lineTo(px + radius * 0.7, crownY - radius * 0.2);
        ctx.stroke();
        if (definition.id === 'oak' || definition.id === 'beech') {
            ctx.globalAlpha = 0.55;
            ctx.fillStyle = '#85562e';
            ctx.beginPath();
            ctx.ellipse(px + sway, crownY - radius * 0.1, radius * 0.8, radius * 0.5, 0, 0, Math.PI * 2);
            ctx.fill();
        }
    } else {
        let crown = mixHex(definition.summer[0], definition.autumn[0], turn);
        let light = mixHex(definition.summer[1], definition.autumn[1], turn);
        if (presentation) {
            crown = mixHex(crown, turn > 0.5 ? presentation.leaves.autumn : presentation.leaves.summer, 0.2);
            light = mixHex(light, presentation.leaves.summerLight, 0.14);
        }
        ctx.fillStyle = definition.bark;
        ctx.fillRect(px - Math.max(0.5, s * 0.75), baseY - trunkH * 0.72, Math.max(0.9, s * 1.5), trunkH * 0.78);
        ctx.fillStyle = crown;
        ctx.beginPath();
        ctx.ellipse(px + sway, crownY, radius, radius * 0.82, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = light;
        ctx.globalAlpha = 0.72;
        ctx.beginPath();
        ctx.ellipse(px - radius * 0.24 + sway, crownY - radius * 0.22, radius * 0.52, radius * 0.4, -0.2, 0, Math.PI * 2);
        ctx.fill();
        if (climate.snowCover > 0.18) {
            ctx.globalAlpha = Math.min(0.92, climate.snowCover * 0.9
                * (presentation ? presentation.snow.retention : 1));
            ctx.fillStyle = '#eef6fb';
            ctx.beginPath();
            ctx.ellipse(px + sway, crownY - radius * 0.48, radius * 0.62, radius * 0.2, 0, 0, Math.PI * 2);
            ctx.fill();
        }
    }
    ctx.restore();
}

// One grove at one world-anchored cell. The crowns are deliberately not all
// the same size or centred on a tile: a mature tree, smaller neighbours and a
// gap belong to the same deterministic scatter. At landscape and district
// distance the same grove collapses to a few species-coloured impostors; at
// rooftop and interior distance the authored crowns carry the bark, ink and
// seasonal foliage.
function drawForestGrove({
    ctx, stand, clusterSeed, clusterStep, cellPx, zoom, clusterLod,
    centerX, centerY, count, spread, temp, moisture, dayOfYear, climateKey, climate, sun, shoreDir,
    camX = 0, camY = 0, light = null, clipRects = null, preview = false,
}) {
    const points = treeClusterLayout({
        centerX, centerY, stepPx: cellPx * clusterStep, seed: clusterSeed,
        count, spread,
    });
    const mass = clusterLod === "mass";
    // The canopy layer shifts against the trunk layer by the regional parallax
    // factor. The offset is phase-wrapped to one cell, never cumulative. A mass
    // crown uses the roof depth; the authored close tree uses the trunk depth,
    // so the floor and understorey can slide underneath it.
    const profile = stand?.forest ? forestPresentationProfileForStand(stand) : null;
    const depth = forestLayerOffset(camX, camY, cellPx, profile, mass ? 'roof' : 'trunk',
        mass ? 0.11 : 0.035);
    for (const point of points) {
        const px = point.x + depth.x;
        const py = point.y + depth.y;
        if (clipRects && clipRects.length) {
            // A gap-preview strip only needs the crowns that touch the exposed
            // edge. The clipped canvas already discards the rest; skipping them
            // before path setup keeps the 4x strip inside the frame budget.
            const radius = cellPx * (1.35 * point.size + 0.32) + 2;
            let touches = false;
            for (const [x0, y0, x1, y1] of clipRects) {
                if (px + radius > x0 && px - radius < x1
                    && py + radius > y0 && py - radius < y1) {
                    touches = true;
                    break;
                }
            }
            if (!touches) continue;
        }
        state.terrainTreeDraws = (Number(state.terrainTreeDraws) || 0) + 1;
        if (mass) {
            // A landscape wood is a canopy mass, not a field of tiny lollipop
            // trunks. Keep the same deterministic grove points as the close
            // LOD, but collapse each crown to a species-shaped silhouette.
            // District distance still needs actual canopy overlap. At 0.30x
            // a crown half a tile wide left isolated dots between grove
            // centres; a mass crown is deliberately wider than one tile so
            // neighbouring groves close into woodland.
            drawMassCanopy(ctx, px, py, cellPx * 1.35 * point.size,
                stand, climate, point.r3, point.r2, point.size, preview);
        } else {
            drawTree(ctx, px, py, cellPx, state.tick, point.r1, point.r2, point.r3,
                zoom, temp, moisture, dayOfYear, climateKey, shoreDir, stand, sun, point.size * 1.05, light);
        }
    }
}

// Far canopy mottle. Between the district and rooftop tiers a detailed tree is
// smaller than a few dozen pixels and its layered crown collapses into a pale
// oval. This pass keeps the same stand palette and deterministic grove point,
// but stamps several small, irregular and overlapping crowns over a 2x2-tile
// cell. The result is continuous woodland texture with no one-glyph lattice.
function drawFarCanopyMottle({ ctx, stand, climate, cellPx, seed, centerX, centerY, stepTiles }) {
    const canopy = Math.max(0, Math.min(1, Number(stand?.canopy) || 0.5));
    // A dozen crowns packed near one group anchor still read as a single
    // repeated mottle tile. Fill the whole 2x2 group instead: enough small
    // crowns to overlap their neighbours, spread over almost the full group
    // width, so the eye sees one continuous wood and never one stamp per cell.
    const count = 18 + Math.round(canopy * 8);
    const points = treeClusterLayout({
        centerX, centerY, stepPx: cellPx * Math.max(1, stepTiles || 2),
        seed, count, spread: 0.95,
    });
    // This district/rooftop mottle is the tree layer for zoom 0.52-2.0. Count
    // its crowns with the other tree passes so the terrain-stability check
    // measures real drawn trees instead of reporting none at level 3.
    state.terrainTreeDraws = (Number(state.terrainTreeDraws) || 0) + points.length;
    for (const point of points) {
        drawMassCanopy(ctx, point.x, point.y - cellPx * 0.06,
            cellPx * (0.19 + point.size * 0.055), stand, climate,
            point.r1, point.r2, point.size);
    }
}

// A canopy wood is sampled on a half-tile world lattice. Four candidate
// positions per tile are independently accepted, jittered and sized; the tile
// centre is never a tree anchor, and some tiles show two or three crowns while
// their neighbour shows none. At roof/interior distance this is the layer that
// replaces the old "one tree per tile" stamp without opening holes in the wood.
function drawCanopyScatter({
    ctx, cam, x, y, cellPx, stand, zoom, temp, moisture, dayOfYear, climateKey, climate, sun, shoreDir,
    light = null,
}) {
    const worldSeed = Number(state.worldSeed) || 1;
    // Roof view samples a little less aggressively than the interior; both are
    // deterministic subsets of the stand, never every stem. The off-centre
    // candidate lattice is sparse enough at an ecotone that a very low roof
    // fraction read as a lawn with isolated stamps, so stage 3 stays generous
    // while stage 4 samples a denser subset of the same stand.
    const chance = treeScatterChance({
        zoom, treeChance: stand.treeChance, clearing: stand.clearing,
        disturbance: stand.disturbance,
    });
    const profile = stand?.forest ? forestPresentationProfileForStand(stand) : null;
    const depth = forestLayerOffset(cam.x, cam.y, cellPx, profile, 'trunk', 0.03);
    for (let sy = 0; sy < 2; sy++) {
        for (let sx = 0; sx < 2; sx++) {
            const seed = treeClusterSeed(x * 2 + sx, y * 2 + sy, worldSeed);
            if (treeClusterRoll(seed, 0) >= chance) continue;
            const fx = 0.15 + treeClusterRoll(seed, 1) * 0.70;
            const fy = 0.15 + treeClusterRoll(seed, 2) * 0.70;
            const px = (x + (sx + fx) * 0.5) * cellPx - cam.x + depth.x;
            const py = (y + (sy + fy) * 0.5) * cellPx - cam.y + depth.y;
            const size = 0.80 + treeClusterRoll(seed, 3) * 0.36;
            state.terrainTreeDraws = (Number(state.terrainTreeDraws) || 0) + 1;
            drawTree(ctx, px, py, cellPx, state.tick,
                treeClusterRoll(seed, 4), treeClusterRoll(seed, 5), treeClusterRoll(seed, 6),
                zoom, temp, moisture, dayOfYear, climateKey, shoreDir, stand, sun, size, light);
        }
    }
}

function drawTerrainDecorations(ctx, zoom, cam, canvas, cursor = null, deadline = Infinity, options = {}) {
    if (!state.heightMap) return;
    const endless = Boolean(options.endless);
    const frontierOnly = Boolean(options.frontierOnly);
    const legacyWidth = worldW();
    const legacyHeight = worldH();
    // Coordinates use backing pixels; art detail tiers use CSS zoom so the
    // same visual zoom keeps the same trees and ground lattice at 2x rest, at
    // the 0.98 low-end interaction raster and on desktop. Without this split,
    // a rest-sharp demotion changed tree art mid-pan and exposed a hard seam.
    const cellPx = CELL * zoom;
    const visualZoom = zoom / Math.max(0.25, Number(state.renderScale) || 1);
    zoom = visualZoom;
    if (Number.isFinite(Number(options.lodZoom))) zoom = Math.min(zoom, Number(options.lodZoom));
    const tick = state.tick;
    const sea = state.seaLevel ?? 0.33;
    const dayOfYear = Number.isFinite(Number(state.dayOfYear))
        ? Number(state.dayOfYear)
        : (Number(state.seasonIndex) || 0) * 100;
    const climateKey = state.worldOptions?.climate || "temperate";
    const climate = seasonalState(dayOfYear, climateKey);
    const seasonName = ["spring", "summer", "autumn", "winter"][climate.season] || "summer";
    const hour = Number(state.timeOfDay);
    const forestFade = forestDetailFade(zoom);
    const forestCtx = forestFade < 0.999 ? fadingContext(ctx, forestFade) : ctx;
    // One continuous seasonal height, the same curve the palette and the
    // ground shader use. A name-only sun snapped every canopy pool at a season
    // boundary even while the ground colours were blending.
    const phase = seasonPhase(dayOfYear, state.seasonIndex);
    const sun = solarVector(Number.isFinite(hour) ? hour : 12, seasonName, phase);
    const treeLight = daylightState(Number.isFinite(hour) ? hour : 12, seasonName, phase);
    const forests = state.worldOptions?.forests ?? 52;
    const bounds = options.bounds ? { ...options.bounds } : visibleTileBounds({
        cellPx, cameraX: cam.x, cameraY: cam.y, width: canvas.width, height: canvas.height,
        worldWidth: legacyWidth, worldHeight: legacyHeight, endless,
    });
    // The ground-detail lattice is anchored to the world. Its phase therefore
    // cannot change when the camera moves; the old implementation restarted
    // the grid at the viewport edge and made trees jump between frames.
    const step = detailStepForZoom(zoom);
    const gridX = alignToWorldGrid(bounds.startX, step);
    const gridY = alignToWorldGrid(bounds.startY, step);
    // Trees use their own world-anchored lattice. At landscape distance a
    // 2×2-tile sample is enough to read as woodland; at district distance and
    // closer every tree is present. The lattice is independent of the camera,
    // so panning can never add or remove a tree from the sampled set.
    const treeStep = treeStepForZoom(zoom);
    const treeGridX = alignToWorldGrid(bounds.startX, treeStep);
    const treeGridY = alignToWorldGrid(bounds.startY, treeStep);
    // A wood is a scatter of groves, not a tree on every tile. The grove grid
    // is world-anchored and aligned to the detail lattice, so a sliced rebuild
    // visits each grove exactly once and panning cannot shift a crown.
    const clusterLod = treeClusterLodForZoom(zoom);
    // The impostor grove keeps the coarse lattice for as long as it is visible.
    // Its dense step is only allowed once the mass layer has faded out, so the
    // old 0.55 density jump cannot land on a half-opaque canopy.
    const massStep = treeClusterStepForZoom(zoom);
    const massGridX = alignToWorldGrid(bounds.startX, massStep);
    const massGridY = alignToWorldGrid(bounds.startY, massStep);
    const treeBlend = treeLodBlend(zoom);
    // Near gap previews accumulate small crowns into one fill per palette
    // pass. Filling path segments per anchor cost more than the whole rest of
    // the strip on software canvas under 4x CPU throttling.
    const gapCrowns = options.gapPreview === true && visualZoom >= FOREST_TIER_FULL && visualZoom < 2
        ? new Map() : null;

    let x = Number.isInteger(cursor?.x) ? cursor.x : bounds.startX;
    let y = Number.isInteger(cursor?.y) ? cursor.y : bounds.startY;
    for (; x < bounds.endX; x++) {
        const detailColumn = x >= gridX && (x - gridX) % step === 0;
        const treeColumn = x >= treeGridX && (x - treeGridX) % treeStep === 0;
        const massColumn = x >= massGridX && (x - massGridX) % massStep === 0;
        for (; y < bounds.endY; y++) {
            // Resume at a tile boundary. The expensive work for one tile stays
            // inside this frame; the next chunk starts exactly here.
            if (deadline !== Infinity && performance.now() >= deadline) {
                if (cursor) { cursor.x = x; cursor.y = y; }
                return false;
            }
            // Keep a four-tile legacy margin. A crown anchored just inside
            // the former edge can overhang the frontier, and the frontier
            // chunks are painted above the DOM layer, so skipping the whole
            // rectangle would slice those canopies off at the boundary.
            if (frontierOnly && x >= 4 && y >= 4 && x < legacyWidth - 4 && y < legacyHeight - 4) continue;
            if (!isExploredAt(x, y)) continue;
            state.terrainDetailTiles = (Number(state.terrainDetailTiles) || 0) + 1;
            const detail = detailColumn && y >= gridY && (y - gridY) % step === 0;
            const treeSample = treeColumn && y >= treeGridY && (y - treeGridY) % treeStep === 0;
            const massAnchor = massColumn && y >= massGridY
                && (y - massGridY) % massStep === 0;
            // A gap preview paints only the coarse closed-wood masses. Skipping
            // every other tile avoids the per-tile ecosystem stack that made a
            // single exposed strip a long task on the low-end profile.
            if (options.gapPreview === true && !massAnchor) continue;
            // The transient strip preview samples every third grove anchor on
            // each axis. Its canopy blobs span the wider gap, so the wood still
            // reads as one mass while the dense low-end forest costs a ninth of
            // the noise samples and fills.
            if (options.gapPreview === true) {
                const gi = (x - massGridX) / massStep;
                const gj = (y - massGridY) / massStep;
                if (gi % 3 !== 0 || gj % 3 !== 0) continue;
            }
            if (options.gapPreview === true && options.clipRects?.length) {
                // A grove's crowns stay within two cluster steps of its anchor.
                // Skip anchors far from every exposed strip before sampling.
                const ax = x * cellPx - cam.x, ay = y * cellPx - cam.y;
                const reach = options.gapPreview === true
                    ? massStep * 3 * cellPx * 1.20
                    : massStep * cellPx * 2;
                let touches = false;
                for (const [x0, y0, x1, y1] of options.clipRects) {
                    if (ax + reach > x0 && ax - reach < x1
                        && ay + reach > y0 && ay - reach < y1) {
                        touches = true;
                        break;
                    }
                }
                if (!touches) continue;
            }
            // Most tiles are neither on the coarse ground lattice nor on the
            // tree lattice. Do not pay for three world samples, four hashes and
            // an ecosystem query only to discard the tile afterwards.
            if (!detail && !treeSample) continue;

            const wx = x + 0.5, wy = y + 0.5;
            const h = getHeightAt(wx, wy);
            const m = getMoistureAt(wx, wy);
            const temp = getTemperatureAt(wx, wy);
            const seed = ((x * 73856093) ^ (y * 19349663)) >>> 0;
            const s1 = (seed % 1000) / 1000;
            // Keep the derived rolls unsigned. A signed right shift made s3
            // negative on roughly half the tiles, so `s3 < coniferChance` was
            // true even when the chance was zero and every broadleaf forest
            // filled with conifer silhouettes.
            const s2 = ((seed >>> 7) % 1000) / 1000;
            const s3 = ((seed >>> 13) % 1000) / 1000;

            const px = x * cellPx - cam.x + cellPx * (0.25 + s2 * 0.5);
            const py = y * cellPx - cam.y + cellPx * (0.3 + s3 * 0.45);
            const above = h - sea;

            // A gap preview paints closed-wood canopy masses only. The full
            // per-tile ecosystem stack (resource nodes, grass, transition and
            // vegetation density) is deliberately skipped: an exposed strip is
            // a transient pan preview, and the settled sliced rebuild restores
            // the exact authored layers.
            if (options.gapPreview === true) {
                if (above < 0 || h > 0.84) continue;
                if (!forestPotentialAt({ moisture: m, height: h, forests, rockLine: 0.84 })) continue;
                const massSeed = treeClusterSeed(x, y, Number(state.worldSeed) || 1);
                const nearPreview = visualZoom >= FOREST_TIER_FULL && visualZoom < 2;
                if (nearPreview) {
                    // Near views fill their interior with a dense far-canopy
                    // mottle at this coarse anchor; the strip preview uses the
                    // same world anchors, crown reach and seasonal palette, but
                    // selects a biome palette directly instead of paying for a
                    // full stand query at every anchor. Small ellipses gather
                    // into one fill per palette pass, so the strip reads as the
                    // same wood without giant mass blobs or slow frames.
                    const definition = FOREST_SPECIES[
                        temp < 0.38 ? "spruce"
                            : temp < 0.47 || (h > 0.6 && s2 > 0.4) ? "pine"
                                : m > 0.72 ? (s2 > 0.5 ? "alder" : "willow")
                                    : s2 > 0.78 ? "birch"
                                        : s2 > 0.52 ? "beech"
                                            : s2 > 0.35 ? "oak" : "maple"
                    ] || FOREST_SPECIES.oak;
                    const turn = climate.foliageTurn || 0;
                    const crown = turn > 0.5 ? definition.autumn[0] : definition.summer[0];
                    const light = turn > 0.5 ? definition.autumn[1] : definition.summer[1];
                    const points = treeClusterLayout({
                        centerX: (x + massStep * (0.15 + treeClusterRoll(massSeed, 0) * 0.70)) * cellPx - cam.x,
                        centerY: (y + massStep * (0.15 + treeClusterRoll(massSeed, 1) * 0.70)) * cellPx - cam.y,
                        stepPx: cellPx * massStep, seed: massSeed, count: 10, spread: 0.95,
                    });
                    const key = crown + "|" + light;
                    let bucket = gapCrowns?.get(key);
                    if (!bucket) {
                        bucket = { crown, light, crowns: [], lights: [] };
                        gapCrowns?.set(key, bucket);
                    }
                    const rects = options.clipRects || null;
                    for (const point of points) {
                        const radius = cellPx * (0.235 + point.size * 0.075);
                        const px = point.x, py = point.y - cellPx * 0.06;
                        if (rects) {
                            let touches = false;
                            for (const [x0, y0, x1, y1] of rects) {
                                if (px + radius > x0 && px - radius < x1
                                    && py + radius > y0 && py - radius < y1) {
                                    touches = true;
                                    break;
                                }
                            }
                            if (!touches) continue;
                        }
                        const list = point.r1 > 0.7 ? bucket.lights : bucket.crowns;
                        list.push(px, py, radius * 1.12, radius * 0.96);
                    }
                    continue;
                }
                // Paint a coarse canopy mass straight from the sampled biome
                // palette. The full stand/ecosystem query per anchor was the
                // largest remaining pan slow frame on the 4x profile; the
                // settled sliced rebuild restores the authored canopy.
                const gapStep = massStep * 3;
                const definition = FOREST_SPECIES[
                    temp < 0.38 ? "spruce"
                        : temp < 0.47 || (h > 0.6 && s2 > 0.4) ? "pine"
                            : m > 0.72 ? (s2 > 0.5 ? "alder" : "willow")
                                : s2 > 0.78 ? "birch"
                                    : s2 > 0.52 ? "beech"
                                        : s2 > 0.35 ? "oak" : "maple"
                ] || FOREST_SPECIES.oak;
                const turn = climate.foliageTurn || 0;
                const crown = turn > 0.5 ? definition.autumn[0] : definition.summer[0];
                const light = turn > 0.5 ? definition.autumn[1] : definition.summer[1];
                const centerX = (x + gapStep * 0.5) * cellPx - cam.x;
                const centerY = (y + gapStep * 0.5) * cellPx - cam.y;
                const radius = cellPx * gapStep * 0.62 * (0.86 + treeClusterRoll(massSeed, 2) * 0.28);
                state.terrainTreeDraws = (Number(state.terrainTreeDraws) || 0) + 1;
                ctx.save();
                ctx.globalAlpha = 0.86;
                ctx.fillStyle = crown;
                ctx.beginPath();
                if (definition.conifer) {
                    ctx.moveTo(centerX, centerY - radius * 1.05);
                    ctx.lineTo(centerX - radius * 0.82, centerY + radius * 0.48);
                    ctx.lineTo(centerX + radius * 0.82, centerY + radius * 0.48);
                } else {
                    ctx.ellipse(centerX, centerY, radius * 0.98, radius * 0.72, 0, 0, Math.PI * 2);
                }
                ctx.closePath();
                ctx.fill();
                ctx.globalAlpha = 0.45;
                ctx.fillStyle = light;
                ctx.beginPath();
                ctx.ellipse(centerX - radius * 0.18, centerY - radius * 0.16,
                    radius * 0.46, radius * 0.3, -0.3, 0, Math.PI * 2);
                ctx.fill();
                ctx.restore();
                continue;
            }

            // Only the sampled ground grid needs animated water and shoreline
            // dressing; tree placement is independent of that grid.
            if (above < 0) {
                if (detail && climateKey === "snow") {
                    const ice = snowProfileAt(x + 0.5, y + 0.5, {
                        seed: Number(state.worldSeed) || 1, moisture: m, temperature: temp,
                        height: h, climate: climateKey, seaLevel: sea,
                        dayOfYear, year: Number(state.year) || 1,
                        hour, weather: state.weather || "clear", wind: windMultiplier(),
                    });
                    if (ice && zoom >= 0.34) drawSnowWater(ctx, px, py, cellPx, ice, s1, s2, s3);
                    continue;
                }
                const coastalWater = detail && climateKey === "coastal" && isCoastSite(x + 0.5, y + 0.5, {
                    seed: Number(state.worldSeed) || 1, height: h, climate: climateKey, seaLevel: sea,
                });
                if (coastalWater) {
                    const coast = coastProfileAt(x + 0.5, y + 0.5, {
                        seed: Number(state.worldSeed) || 1, moisture: m, temperature: temp,
                        height: h, climate: climateKey, seaLevel: sea,
                        dayOfYear, year: Number(state.year) || 1,
                        hour, weather: state.weather || "clear", wind: windMultiplier(),
                        use: coastWorkUseAt(x, y),
                    });
                    if (coast && zoom >= 0.34) drawCoastWater(ctx, px, py, cellPx, coast, s1, s2, s3, tick);
                }
                const taigaIce = detail && climateKey === "taiga" && climate.snowCover > 0.55 && above < 0;
                if (taigaIce) drawTaigaIce(ctx, x * cellPx - cam.x, y * cellPx - cam.y, cellPx, s1, s2);
                // No per-tile glint or shore foam. The two marks repeated on
                // the hydrology sample grid, and a DPR 2 bake at a larger cell
                // turned them into the pale V lattice across open water. The
                // water wash, depth contour and dark bank ink carry the read.
                continue;
            }

            // Snowlands own the whole land surface. The dedicated profile is
            // one pass over powder, ice, drifts, tracks, buried flora, fauna
            // and melt; do not run the generic forest or meadow stacks on it.
            if (climateKey === "snow") {
                if (!detail && !treeSample) continue;
                const snow = snowProfileAt(x + 0.5, y + 0.5, {
                    seed: Number(state.worldSeed) || 1, moisture: m, temperature: temp,
                    height: h, climate: climateKey, seaLevel: sea,
                    dayOfYear, year: Number(state.year) || 1,
                    hour, weather: state.weather || "clear", wind: windMultiplier(),
                    use: { ...grasslandUseAt(x, y), road: Boolean(state.roads?.tiles?.[x + ":" + y]) },
                });
                if (detail && zoom >= 0.34) drawSnowGround(ctx, px, py, cellPx, snow, s1, s2, s3);
                if (treeSample && s1 < (Number(snow.treeChance) || 0)) {
                    for (const tree of snow.trees || []) drawSnowTree(ctx, px, py, cellPx, tree, snow, s2);
                }
                if (detail && zoom >= 0.34) drawSnowDetails(ctx, px, py, cellPx, snow, s1, s2, s3, tick, zoom);
                continue;
            }

            const shoreDir = detail && above > -0.01 && above < 0.09 ? shoreDirection(x, y, sea) : null;
            // Low savanna is grass and pan, not a reed bank. Keep the coastal
            // dressing for other climates so a riverine savanna tile can still
            // reach its own detailed ground and tree layer.
            const lowSavanna = climateKey === "savanna" && above > 0.002;
            // Coastlands own the low shore. The generic reed, stone and driftwood
            // dressing would hide the more specific beach, dune, marsh and tidal
            // profiles, so it is skipped and the coast layer draws those features
            // from the shared coastal profile below.
            if (above < 0.055 && m > 0.3 && !lowSavanna && climateKey !== "coastal") {
                if (detail) {
                    if (shoreDir && above < 0.016) drawWetEdge(ctx, px, py, cellPx, shoreDir, s1);
                    if (s1 > 0.42) drawReeds(ctx, px, py, cellPx, s1, s2, temp, shoreDir, climate.foliageTurn, climate.snowCover);
                    else if (s1 > 0.30) drawShoreStones(ctx, px, py, cellPx, s1, s2);
                    else if (s1 > 0.27) drawDriftwood(ctx, px, py, cellPx, s1, shoreDir);
                }
                continue;
            }

            // A stand can reach above the summer snow line. Test the forest
            // potential before the snow/rock exits below: otherwise the early
            // `continue` erased mountain-conifer, mixed-conifer and snowbreak
            // crowns from the high-altitude formations entirely.
            // Tundra is open by definition: no tall canopy, no forestry. The
            // cheap cold-site gate also replaces the forest gate, so no stand
            // species or tree wave is built on a tundra tile.
            const tundraSite = isTundraSite(x + 0.5, y + 0.5, {
                seed: Number(state.worldSeed) || 1, moisture: m, temperature: temp,
                height: h, climate: climateKey, seaLevel: sea,
            });
            const savannaSite = isSavannaSite(x + 0.5, y + 0.5, {
                seed: Number(state.worldSeed) || 1, moisture: m, temperature: temp,
                height: h, climate: climateKey, seaLevel: sea,
            });
            const swampSite = isSwampSite(x + 0.5, y + 0.5, {
                seed: Number(state.worldSeed) || 1, moisture: m, temperature: temp,
                height: h, climate: climateKey, seaLevel: sea,
            });
            const mountainSite = isMountainSite(x + 0.5, y + 0.5, {
                seed: Number(state.worldSeed) || 1, moisture: m, temperature: temp,
                height: h, climate: climateKey, seaLevel: sea,
            });
            // Mountain ground is drawn from its own altitude profile even above
            // the old snow/rock exits. It owns the nival belt, so the generic
            // early "snow and rock" branches must not erase it.
            const mountain = mountainSite ? mountainProfileAt(x + 0.5, y + 0.5, {
                seed: Number(state.worldSeed) || 1, moisture: m, temperature: temp,
                height: h, climate: climateKey, seaLevel: sea,
                dayOfYear, year: Number(state.year) || 1,
                hour: Number(state.timeOfDay) || 12, weather: state.weather || "clear",
                wind: windMultiplier(), use: mountainWorkUseAt(x, y),
            }) : null;
            // Rock, snow and forest mountain tiles used to fall into generic
            // snow/rock branches before the mountain profile could draw its
            // landform. Paint the mountain ground and formation silhouette here,
            // once for every mountain tile, so a plateau still reads as a mesa
            // and a gorge as a slot even when no pasture reaches drawMountain.
            if (mountain && detail && zoom >= 0.34) {
                drawMountainGround(ctx, px, py, cellPx, mountain, s1, s2, s3);
            }
            const volcanoSite = isVolcanoSite(x + 0.5, y + 0.5, {
                seed: Number(state.worldSeed) || 1, moisture: m, temperature: temp,
                height: h, climate: climateKey, seaLevel: sea,
            });
            const volcano = volcanoSite ? volcanoProfileAt(x + 0.5, y + 0.5, {
                seed: Number(state.worldSeed) || 1, moisture: m, temperature: temp,
                height: h, climate: climateKey, seaLevel: sea,
                dayOfYear, year: Number(state.year) || 1,
                hour: Number(state.timeOfDay) || 12, weather: state.weather || "clear",
                wind: windMultiplier(), use: volcanoWorkUseAt(x, y),
            }) : null;
            // Volcanic ground owns its dark lava, crater rims and drained ash
            // even where the generic snow/rock branches would otherwise win.
            if (volcano && detail && zoom >= 0.34) {
                drawVolcanoGround(ctx, px, py, cellPx, volcano, s1, s2, s3);
            }
            const coastalSite = isCoastSite(x + 0.5, y + 0.5, {
                seed: Number(state.worldSeed) || 1, moisture: m, temperature: temp,
                height: h, climate: climateKey, seaLevel: sea,
            });
            const coast = coastalSite ? coastProfileAt(x + 0.5, y + 0.5, {
                seed: Number(state.worldSeed) || 1, moisture: m, temperature: temp,
                height: h, climate: climateKey, seaLevel: sea,
                dayOfYear, year: Number(state.year) || 1,
                hour, weather: state.weather || "clear", wind: windMultiplier(),
                use: coastWorkUseAt(x, y),
            }) : null;
            const coastalShore = coastalSite && coastalShoreBandAt(x, y, 3);
            if (coast && detail && zoom >= 0.34) drawCoastGround(ctx, px, py, cellPx, coast, s1, s2, s3, coastalShore);
            const taigaSite = isTaigaSite(x + 0.5, y + 0.5, {
                seed: Number(state.worldSeed) || 1, moisture: m, temperature: temp,
                height: h, climate: climateKey, seaLevel: sea,
            });
            // Taiga lakes, bogs, ecotones and clearings are open ground; the
            // remaining taiga is the shared conifer stand model.
            const taigaOpen = taigaSite && taigaOpenAt(x + 0.5, y + 0.5, {
                seed: Number(state.worldSeed) || 1, moisture: m, temperature: temp,
                height: h, climate: climateKey, seaLevel: sea,
            });
            // Savanna keeps its trees scattered, so the closed-canopy forest
            // gate stays off even where a generic moisture test would pass.
            // The alpine tree line is a hard visual boundary, not a second
            // climate. Above it the ground is rock, scree or snow even when
            // the moisture field would otherwise grow a wood.
            const alpineBarren = h > 0.84;
            const potentialForest = !alpineBarren && !swampSite && !tundraSite && !savannaSite && !taigaOpen && !mountainSite && !volcanoSite && !coastalSite
                && forestPotentialAt({ moisture: m, height: h, forests, rockLine: 0.84 });
            // Neither the detail lattice nor the tree lattice needs this tile.
            // Do this before forestStandAt(), whose species wave is much more
            // expensive than the profile or the cheap forest gate.
            if (!detail && !treeSample) continue;

            // Snowfields get sparse rocks and drifts, not grass. The alpine
            // line rises in summer and sinks in winter, so peaks do not stay
            // painted white through July while the lowlands are green.
            if (!mountainSite && !volcanoSite && !coastalSite && (temp < (climateKey === "tundra" ? 0.11 : 0.22) || h > 0.92 - climate.snowCover * 0.05)) {
                if (!potentialForest) {
                    if (detail) {
                        if (s1 > 0.72) drawSnowTuft(ctx, px, py, cellPx, s1);
                        else if (s1 > 0.62) drawRock(ctx, px, py, cellPx, zoom, true);
                    }
                    continue;
                }
            }

            // Mountain rock and scree sit above the woodland belt.
            if (!mountainSite && !volcanoSite && !coastalSite && h > 0.84 && s1 > 0.4 && !potentialForest) {
                if (detail) drawRock(ctx, px, py, cellPx, zoom, false);
                continue;
            }

            // Most of the landscape is bare ground. Skip the ecosystem work
            // entirely unless this tile is on either the ground-detail or the
            // tree lattice. This keeps a full-world landscape rebuild cheap.
            // A forest clearance is meadow too: the same profile and the same
            // wind overlay must be reachable inside a wooded landscape, not
            // only in worlds where the forest slider is at zero. The forest
            // gate is kept cheap and exact via forestClearingAt().
            let stand = null;
            if (potentialForest) {
                let stockRatio = 1;
                let succession = null;
                let drainage = 0;
                try {
                    const node = getResourceNodeAt(x, y) || getFrontierResourceNodeAt(x, y);
                    if (node?.forestCapacity > 0) stockRatio = node.forestStock / node.forestCapacity;
                    succession = node?.forestSuccession || null;
                    drainage = Number(node?.forestDrainage) || 0;
                } catch { /* a preview can render before resource geography exists */ }
                stand = forestStandAt(x + 0.5, y + 0.5, {
                    seed: Number(state.worldSeed) || 1, moisture: m, temperature: temp,
                    height: h, climate: climateKey, forests, stockRatio, rockLine: 0.84,
                    succession,drainage,
                });
                // A tree line is a thinning belt, not a wall. Fade the stand
                // out between 0.74 and 0.84 so the forest edge follows the
                // slope instead of ending on one contour.
                if (stand && h > 0.74) {
                    const t = Math.min(1, Math.max(0, (h - 0.74) / 0.10));
                    const treeLine = 1 - t * t * (3 - 2 * t);
                    // forestStandAt() hands this tile its own fresh record, so the
                    // thinning belt can fade the tree chance in place. Spreading
                    // the whole stand here copied every field of it again on each
                    // belt tile, which is pure garbage in a landscape rebuild.
                    stand.treeChance = (Number(stand.treeChance) || 0) * treeLine;
                }
            }
            const clearingMeadow = Boolean(stand?.forest && stand.clearing > 0.22);
            const grassContext = (!potentialForest || clearingMeadow) && h >= sea && h < (tundraSite || taigaSite ? 0.88 : 0.84)
                ? {
                    seed: Number(state.worldSeed) || 1, moisture: m, temperature: temp, height: h,
                    climate: climateKey, aridity: state.worldOptions?.aridity ?? 50, forests, seaLevel: sea, dayOfYear, year: Number(state.year) || 1,
                    hour, weather: state.weather || "clear", wind: windMultiplier(),
                    use: grasslandUseAt(x, y),
                }
                : null;
            // Tundra, savanna, desert and steppe are open landscapes, not
            // meadows recoloured. They keep the same terrain lattice but own
            // their landforms, flora, fauna, hazards and seasonal colour. Cold
            // ground wins first; forest clearings stay meadow.
            const tundra = grassContext && !potentialForest && tundraSite
                ? tundraProfileAt(x + 0.5, y + 0.5, grassContext)
                : null;
            const swamp = grassContext && !potentialForest && swampSite
                ? swampProfileAt(x + 0.5, y + 0.5, grassContext)
                : null;
            const taiga = grassContext && !potentialForest && !swamp && taigaSite
                ? taigaProfileAt(x + 0.5, y + 0.5, grassContext)
                : null;
            const savanna = grassContext && !potentialForest && !tundra && !taiga && savannaSite
                ? savannaProfileAt(x + 0.5, y + 0.5, grassContext)
                : null;
            const desert = grassContext && !potentialForest && !tundra && !taiga && !savanna && isDesertSite(x + 0.5, y + 0.5, grassContext)
                ? desertProfileAt(x + 0.5, y + 0.5, grassContext)
                : null;
            const steppe = grassContext && !potentialForest && !tundra && !taiga && !savanna && !desert && isSteppeSite(x + 0.5, y + 0.5, grassContext)
                ? steppeProfileAt(x + 0.5, y + 0.5, grassContext)
                : null;
            let grass = coast || volcano || mountain || (grassContext ? (swamp || tundra || taiga || savanna || desert || steppe || grasslandProfileAt(x + 0.5, y + 0.5, grassContext)) : null);
            // The ecotone is a vegetation layer, not a painted border. It only
            // runs on the detail/tree lattice that was already sampled above and
            // reuses the stored forest succession and grassland-use state.
            const transition = transitionAt(x + 0.5, y + 0.5, {
                height: h, moisture: m, temperature: temp, climate: climateKey, seaLevel: sea,
                seed: Number(state.worldSeed) || 1, year: Number(state.year) || 1,
                use: grassContext?.use || null
            });
            if (stand) stand = transitionForestStand(stand, transition);
            grass = transitionGrassProfile(grass, transition);
            // 1.2.18: a second, purely local layer shapes density inside the
            // habitat. It reads the same stand/sward/land-use objects the
            // renderer already has, so this adds no extra ecosystem query and
            // no per-tile state. The profile feeds both the drawn layers and
            // the survey/gameplay helpers below.
            if (stand || grass) {
                const density = vegetationDensityAt(x + 0.5, y + 0.5, {
                    seed: Number(state.worldSeed) || 1, year: Number(state.year) || 1,
                    dayOfYear, climate: climateKey, seaLevel: sea,
                    height: h, moisture: m, temperature: temp, zoom,
                    stand, grass, use: grassContext?.use || null,
                });
                if (stand) stand = vegetationForestStand(stand, density);
                if (grass) grass = vegetationGrassProfile(grass, density);
            }
            const meadowTree = Boolean(treeSample && grass && grass.treeChance > 0 && s1 < grass.treeChance);
            if (!potentialForest && !meadowTree && !detail) continue;

            // A forest is an ecosystem, not a tree sprinkle: floor, understorey,
            // gaps, deadwood and fauna are drawn from the same stand definition.
            if (stand?.forest) {
                // 1.2.23.1.270: the symbolic cartographic view replaces the
                // whole detailed wood with one flat regional patch. It skips
                // crowns, understorey, fauna, mist and shafts, so a weak device
                // keeps the map readable without changing the simulation.
                if (forestSymbolicMap()) {
                    if (detail) drawSymbolicForestTile(ctx, px, py, cellPx, stand, climate, s1);
                    continue;
                }
                const tuning = forestRenderTuning(stand);
                if (detail && forestFade > 0.002) {
                    drawForestGround(forestCtx, px, py, cellPx, stand, s1, s2, s3, dayOfYear, climateKey);
                    drawForestFloor(forestCtx, px, py, cellPx, stand, s1, s2, s3, dayOfYear, climateKey, tick, zoom);
                    state.terrainForestDetailPasses = (Number(state.terrainForestDetailPasses) || 0) + 2;
                    const closeFade = zoomFade(zoom, 2.75, 2.85);
                    if (closeFade > 0.002 && !tuning.performance) {
                        drawCloseForestFloor(fadingContext(forestCtx, closeFade), px, py, cellPx, stand, s1, s2, s3, dayOfYear, climateKey, zoom);
                        state.terrainCloseDetailTiles = (Number(state.terrainCloseDetailTiles) || 0) + 1;
                        state.terrainForestDetailPasses = (Number(state.terrainForestDetailPasses) || 0) + 1;
                    }
                    // The canopy shade belongs on the floor, below trunks and
                    // understorey. One cached soft sprite per tile is far cheaper
                    // than a per-pixel screen pass and follows the same world
                    // lattice as the floor it darkens.
                    // The baked canopy shade is one soft sprite per sampled
                    // tile. Above the rooftop tier that repeated stamp was the
                    // dark square lattice the player saw around every wood, so
                    // the far canopy owns its own dense mottle instead.
                    if (zoom >= 2) {
                        drawCanopyShade(forestCtx, px, py, cellPx, stand, sun, climate.snowCover,
                            zoom >= 3 ? 0.46 : 1);
                    }
                    const mastFade = zoomFade(zoom, 0.78, 0.84);
                    if (mastFade > 0.002) {
                        drawMast(fadingContext(forestCtx, mastFade), px, py, cellPx, stand, dayOfYear, climateKey);
                        state.terrainForestDetailPasses = (Number(state.terrainForestDetailPasses) || 0) + 1;
                    }
                    const blossomFade = zoomFade(zoom, 0.60, 0.66);
                    if (blossomFade > 0.002) {
                        drawBlossoms(fadingContext(forestCtx, blossomFade), px, py, cellPx, stand, s2, dayOfYear, climateKey);
                        state.terrainForestDetailPasses = (Number(state.terrainForestDetailPasses) || 0) + 1;
                    }
                    const mist = forestMistFactor(Number.isFinite(hour) ? hour : 12, m, seasonName, state.weather, seasonPhase)
                        * (Number(stand.regionalRender?.mist) || 1);
                    // 1.2.23.1.268: performance mode suppresses the far mist
                    // pass completely; a close study still keeps the weather
                    // that gives the wood its identity.
                    const mistFade = zoomFade(zoom, 0.82, 0.88);
                    if (mistFade > 0.002 && mist > 0.04 && (!tuning.performance || zoom >= 2.8)) {
                        drawForestMist(fadingContext(forestCtx, mistFade), px, py, cellPx, stand, s2, tick,
                            mist * (zoom >= 3 ? 0.45 : 1));
                        state.terrainForestDetailPasses = (Number(state.terrainForestDetailPasses) || 0) + 1;
                    }
                }
                // Close LOD samples a half-tile crown lattice; far LOD draws
                // one canopy grove per world-anchored 2x2 (or coarser) cell.
                // Neither path stamps one tree at the centre of every tile. The
                // same stand, species mix and season feed both, so a conifer
                // cell stays a conifer wood and a rainforest cell stays wet,
                // broad-leaved and multi-storey.
                // Both tree-art layers overlap across 0.46–0.52 instead of
                // swapping at 0.55. The close canopy is sampled on every tile;
                // the impostor grove keeps its own coarse anchors, so the two
                // lattices stay independent and each fades complementarily.
                // By 0.52 the authored layer is complete and the restored band
                // draws it alone.
                if (treeBlend > 0.002 && zoom >= 2) {
                    drawCanopyScatter({
                        ctx: fadingContext(ctx, treeBlend), cam, x, y, cellPx, stand, zoom, temp, moisture: m,
                        dayOfYear, climateKey, climate, sun, shoreDir, light: treeLight,
                    });
                }
                // Coast and river views sit between the district and rooftop
                // tiers. Individual crowns at that size averaged into one pale
                // oval and repeated on the tree lattice. A denser, darker
                // mottle of smaller irregular crowns reads as one wood and
                // still follows the same stand, season and seed.
                if (zoom >= FOREST_TIER_FULL && zoom < 2 && massAnchor) {
                    const mottleSeed = treeClusterSeed(x, y, Number(state.worldSeed) || 1);
                    drawFarCanopyMottle({
                        ctx, stand, climate, cellPx, seed: mottleSeed,
                        centerX: (x + massStep * (0.15 + treeClusterRoll(mottleSeed, 0) * 0.70)) * cellPx - cam.x,
                        centerY: (y + massStep * (0.15 + treeClusterRoll(mottleSeed, 1) * 0.70)) * cellPx - cam.y,
                        stepTiles: massStep,
                    });
                }
                if (clusterLod === "canopy") {
                    // The understory is authored detail like the floor and
                    // canopy. Fade it with the same bake alpha instead of
                    // switching it on at 0.50, where the tropical band could
                    // gain a whole fern storey in one zoom step.
                    if (stand.jungle && forestFade > 0.002 && s1 > 0.42) {
                        const jungleProbe = state.performanceProbe?.jungle;
                        const jungleStarted = jungleProbe ? performance.now() : 0;
                        drawJungleUnderstory(forestCtx, px - cellPx * 0.12, py - cellPx * 0.12,
                            cellPx * 1.2, stand, s1, s2, s3);
                        state.terrainJungleUnderstoryCalls = (Number(state.terrainJungleUnderstoryCalls) || 0) + 1;
                        if (jungleStarted) {
                            const elapsed = performance.now() - jungleStarted;
                            jungleProbe.understoryCalls += 1;
                            jungleProbe.understoryDirectCalls += 1;
                            jungleProbe.understoryMs += elapsed;
                            if (elapsed > jungleProbe.understoryMaxMs) jungleProbe.understoryMaxMs = elapsed;
                        }
                    }
                    if (zoom >= 0.9 && s3 > 0.7 && !tuning.skipFarFauna) {
                        drawForestFaunaScene(ctx, px + cellPx * 0.5, py + cellPx * 0.5, cellPx, stand,
                            dayOfYear, climateKey, s2, zoom, x, y, tick);
                    }
                    if (zoom >= 0.8 && s2 > 0.62) {
                        drawCanopyLight(ctx, px + cellPx * 0.5, py + cellPx * 0.5, cellPx, stand, s1, tick, sun);
                    }
                }
                if (treeBlend < 0.998 && massAnchor) {
                    const massSeed = treeClusterSeed(x, y, Number(state.worldSeed) || 1);
                    const count = treeClusterCount({
                        zoom,
                        copies: forestTreeCopies(stand),
                        canopy: stand.canopy,
                        clearing: stand.clearing,
                        disturbance: stand.disturbance || null,
                        roll: treeClusterRoll(massSeed, 3),
                        cellTiles: massStep,
                        lod: "mass",
                    });
                    const massCenterX = (x + massStep * (0.15 + treeClusterRoll(massSeed, 0) * 0.70)) * cellPx - cam.x;
                    const massCenterY = (y + massStep * (0.15 + treeClusterRoll(massSeed, 1) * 0.70)) * cellPx - cam.y;
                    if (count > 0) drawForestGrove({
                        ctx: fadingContext(ctx, 1 - treeBlend),
                        stand, clusterSeed: massSeed, clusterStep: massStep, cellPx, zoom, clusterLod: "mass",
                        centerX: massCenterX, centerY: massCenterY,
                        count,
                        spread: stand.tropical ? 0.68 : stand.conifer ? 0.48 : 0.62,
                        temp, moisture: m, dayOfYear, climateKey, climate, sun, shoreDir,
                        camX: cam.x, camY: cam.y, light: treeLight,
                    });
                }
                if (treeBlend < 0.998 && massAnchor && detail) {
                    // Map glyphs sit above the impostor groves. They fade with
                    // the same source layer instead of vanishing at 0.55, which
                    // was a second discrete change on that boundary.
                    drawForestMapIcons(fadingContext(ctx, 1 - treeBlend), px, py, cellPx, stand, s1);
                }
                if (!detail) continue;
                if (stand.clearing > 0.28) {
                    if (zoom >= 0.34) drawForestClearing(ctx, px, py, cellPx, stand, s1, s2, dayOfYear, climateKey);
                    if (zoom >= 0.8 && s2 > 0.55) drawCanopyLight(ctx, px, py, cellPx, stand, s1, tick, sun);
                } else if (forestFade > 0.002 && s1 > 0.42 && !stand.jungle) {
                    // Sampled crowns do not occupy every tile. The stand's own
                    // fern/shrub/berry layer fills the spaces between them
                    // without planting another tree on every tile.
                    drawUnderstory(forestCtx, px, py, cellPx, stand, s1, s2, s3, dayOfYear, climateKey,
                        stand.type === "regenerating" || stand.type === "cutover");
                }
                if (clearingMeadow && grass && zoom >= 0.34) {
                    drawGrassland(ctx, px, py, cellPx, grass, s1, s2, s3, tick, zoom, sun, dayOfYear, climateKey);
                }
                if (zoom >= 2.8) {
                    drawForestGoods(ctx, px, py, cellPx, stand, dayOfYear, climateKey, s1, s2, s3, zoom);
                    state.terrainCloseGoodsTiles = (Number(state.terrainCloseGoodsTiles) || 0) + 1;
                }
                if (zoom >= 3.0 && s1 > 0.18 && !tuning.skipCloseInsects) {
                    drawCloseInsects(ctx, px, py, cellPx, stand, dayOfYear, climateKey, s2, zoom, x, y);
                    state.terrainCloseInsectTiles = (Number(state.terrainCloseInsectTiles) || 0) + 1;
                    state.terrainForestDetailPasses = (Number(state.terrainForestDetailPasses) || 0) + 1;
                }
                if (zoom >= 0.75 && s1 > 0.95 && (!tuning.performance || zoom >= 2.8)) {
                    drawForestFaunaScene(ctx, px, py, cellPx, stand, dayOfYear, climateKey, s3, zoom, x, y, tick);
                    state.terrainCloseFaunaTiles = (Number(state.terrainCloseFaunaTiles) || 0) + 1;
                }
                if (zoom >= 0.9 && s1 > 0.972) drawFallenLog(ctx, px, py, cellPx, stand, s2, s3, dayOfYear, climateKey);
                if (zoom >= 0.8 && s3 > 0.945) drawStandingDeadwood(ctx, px, py, cellPx / 48, s2,
                    stand.disturbance === 'burned');
                // Player-made stumps and saplings are a foreground trace: draw
                // them after the canopy, understorey and goods so a felled stem
                // cannot disappear behind the remaining crowns.
                if (zoom >= 0.6) {
                    drawParcelTraces(ctx, px, py, cellPx, x, y, dayOfYear, climateKey);
                    state.terrainForestDetailPasses = (Number(state.terrainForestDetailPasses) || 0) + 1;
                }
                continue;
            }

            if (meadowTree && grass.trees.length) {
                state.terrainTreeDraws = (Number(state.terrainTreeDraws) || 0) + grass.trees.length;
                for (const tree of grass.trees) {
                    if (grass.coastal) {
                        drawCoastTree(ctx, px, py, cellPx, tree, grass, (s1 + s2 * 0.5) % 1);
                    } else if (grass.volcanic) {
                        drawVolcanoTree(ctx, px, py, cellPx, tree, grass, (s1 + s2 * 0.5) % 1);
                    } else if (grass.mountain) {
                        drawMountainTree(ctx, px, py, cellPx, tree, grass, (s1 + s2 * 0.5) % 1);
                    } else if (grass.desert) {
                        drawDesertTree(ctx, px + (Number(tree.offsetX) || 0) * cellPx,
                            py + (Number(tree.offsetY) || 0) * cellPx + 4 * (cellPx / 48),
                            cellPx, tree, grass, (s1 + s2 * 0.5) % 1);
                    } else if (grass.tundra) {
                        drawTundraTree(ctx, px, py, cellPx, tree, grass, (s1 + s2 * 0.5) % 1);
                    } else if (grass.taiga) {
                        drawTaigaTree(ctx, px, py, cellPx, tree, grass, (s1 + s2 * 0.5) % 1);
                    } else if (grass.savanna) {
                        drawSavannaTree(ctx, px, py, cellPx, tree, grass, (s1 + s2 * 0.5) % 1);
                    } else if (grass.swamp) {
                        drawSwampTree(ctx, px, py, cellPx, tree, grass, (s1 + s2 * 0.5) % 1);
                    } else {
                        drawGrasslandTree(ctx, px, py, cellPx, tree, grass, tick);
                    }
                }
                continue;
            }
            if (!detail) continue;

            // Open grass, meadow, steppe and hill pasture are one ecological
            // surface. The profile decides whether this tile is short turf,
            // tall hay, wet meadow, dry chalk, orchard or mountain pasture.
            if (grass && zoom >= 0.34) {
                if (grass.coastal) drawCoastDetails(ctx, px, py, cellPx, grass, s1, s2, s3, tick, zoom, coastalShore, waterDetailVisibleForCell(cellPx));
                else if (grass.volcanic) drawVolcanoDetails(ctx, px, py, cellPx, grass, s1, s2, s3, tick, zoom);
                else if (grass.mountain) drawMountainDetails(ctx, px, py, cellPx, grass, s1, s2, s3, tick, zoom);
                else if (grass.swamp) drawSwamp(ctx, px, py, cellPx, grass, s1, s2, s3, tick, zoom, sun, dayOfYear, climateKey);
                else if (grass.tundra) drawTundra(ctx, px, py, cellPx, grass, s1, s2, s3, tick, zoom, sun, dayOfYear, climateKey);
                else if (grass.taiga) drawTaiga(ctx, px, py, cellPx, grass, s1, s2, s3, tick, zoom, sun, dayOfYear, climateKey);
                else if (grass.savanna) drawSavanna(ctx, px, py, cellPx, grass, s1, s2, s3, tick, zoom, sun, dayOfYear, climateKey);
                else if (grass.desert) drawDesert(ctx, px, py, cellPx, grass, s1, s2, s3, tick, zoom, sun, dayOfYear, climateKey);
                else if (grass.steppe) drawSteppe(ctx, px, py, cellPx, grass, s1, s2, s3, tick, zoom, sun, dayOfYear, climateKey);
                else if (temp > 0.68 && m < 0.3 && s1 > 0.86) drawCactus(ctx, px, py, cellPx, s1);
                else drawGrassland(ctx, px, py, cellPx, grass, s1, s2, s3, tick, zoom, sun, dayOfYear, climateKey);
            }
        }
        y = bounds.startY;
    }
    if (gapCrowns && gapCrowns.size) {
        for (const bucket of gapCrowns.values()) {
            for (const [color, alpha, list] of [[bucket.crown, 0.86, bucket.crowns], [bucket.light, 0.62, bucket.lights]]) {
                if (!list.length) continue;
                ctx.save();
                ctx.globalAlpha = alpha;
                ctx.fillStyle = color;
                ctx.beginPath();
                for (let i = 0; i < list.length; i += 4) {
                    ctx.moveTo(list[i] + list[i + 2], list[i + 1]);
                    ctx.ellipse(list[i], list[i + 1], list[i + 2], list[i + 3], 0, 0, Math.PI * 2);
                }
                ctx.fill();
                ctx.restore();
            }
        }
    }
    if (cursor) { cursor.x = x; cursor.y = y; }
    return true;
}

// A paper tooth sits under every painted layer. The baked ground is smooth
// after upscaling; without this grain the Canvas2D path reads as a flat
// gradient even though the authored colours are sound. The tile is generated
// once and reused, so there is no per-frame noise work.
// The tooth is generated once at viewport size instead of tiled. A repeating
// 160px pattern left a visible straight seam every tile boundary when it was
// composited with soft-light; a full-view image cannot seam at all and is
// cached until the backing canvas changes size.
let paperToothCanvas = null;
let paperToothW = 0;
let paperToothH = 0;
let paperToothRow = 0;
let paperToothSeed = 0x9e3779b9;
let paperToothReady = false;
function ensurePaperToothSurface(width, height) {
    if (!paperToothCanvas || paperToothW !== width || paperToothH !== height) {
        paperToothCanvas = document.createElement("canvas");
        paperToothCanvas.width = width;
        paperToothCanvas.height = height;
        paperToothW = width;
        paperToothH = height;
        paperToothRow = 0;
        paperToothSeed = 0x9e3779b9;
        paperToothReady = false;
    }
    return paperToothCanvas.getContext("2d");
}
// Generate the grain in bounded horizontal bands. The per-pixel loop over a
// full viewport used to run synchronously at the start of every decoration
// rebuild and produced a 50-80 ms main-thread task on the 4x-CPU low-end
// profile. The LCG continues down the image exactly as it did in one pass, so
// the finished grain is pixel-identical; only the schedule changed.
function advancePaperTooth(width, height, deadline) {
    if (paperToothReady) return true;
    const pctx = ensurePaperToothSurface(width, height);
    if (!pctx) return false;
    while (paperToothRow < height) {
        const rows = Math.min(24, height - paperToothRow);
        const image = pctx.createImageData(width, rows);
        let seed = paperToothSeed;
        for (let i = 0; i < image.data.length; i += 4) {
            seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
            const shade = 58 + (seed >>> 24) * 0.55;
            image.data[i] = shade;
            image.data[i + 1] = shade;
            image.data[i + 2] = shade;
            image.data[i + 3] = 40;
        }
        paperToothSeed = seed;
        pctx.putImageData(image, 0, paperToothRow);
        paperToothRow += rows;
        if (performance.now() >= deadline) break;
    }
    paperToothReady = paperToothRow >= height;
    return paperToothReady;
}
function drawPaperTooth(ctx) {
    if (!paperToothReady || !paperToothCanvas) return;
    ctx.save();
    ctx.globalCompositeOperation = "soft-light";
    ctx.drawImage(paperToothCanvas, 0, 0);
    ctx.restore();
}

// A single coast cell as a marching-squares segment. Drawing tile-edge steps
// made the shoreline read as pixel art; interpolating the sea crossing on each
// tile edge gives a continuous pen line at map scale. The pale stroke under
// the ink is the beach rim and surf wash.
function drawCoastCell(ctx, x, y, stride, cellPx, cam, sea) {
    const xs = [x, x + stride, x + stride, x];
    const ys = [y, y, y + stride, y + stride];
    const hs = [
        getHeightAt(x + 0.5, y + 0.5),
        getHeightAt(x + stride + 0.5, y + 0.5),
        getHeightAt(x + stride + 0.5, y + stride + 0.5),
        getHeightAt(x + 0.5, y + stride + 0.5),
    ];
    const land = hs.map(h => h >= sea);
    const count = land.reduce((sum, value) => sum + (value ? 1 : 0), 0);
    if (count === 0 || count === 4) return;
    const px = x * cellPx - cam.x;
    const py = y * cellPx - cam.y;
    const points = [];
    const edge = (a, b) => {
        if (land[a] === land[b]) return;
        const t = Math.max(0, Math.min(1, (sea - hs[a]) / (hs[b] - hs[a])));
        points.push({
            x: (xs[a] + (xs[b] - xs[a]) * t) * cellPx - cam.x,
            y: (ys[a] + (ys[b] - ys[a]) * t) * cellPx - cam.y,
        });
    };
    edge(0, 1); edge(1, 2); edge(2, 3); edge(3, 0);
    if (points.length < 2) return;
    ctx.beginPath();
    ctx.moveTo(points[0].x, points[0].y);
    ctx.lineTo(points[1].x, points[1].y);
    if (points.length === 4) {
        ctx.moveTo(points[2].x, points[2].y);
        ctx.lineTo(points[3].x, points[3].y);
    }
    ctx.strokeStyle = "rgba(226,214,174,0.18)";
    ctx.lineWidth = Math.max(1.8, cellPx * 0.10);
    ctx.stroke();
    ctx.strokeStyle = "rgba(26,40,27,0.66)";
    ctx.lineWidth = Math.max(1.05, cellPx * 0.065);
    ctx.stroke();
}

// A contour-cell segment at one exact height level. Neighbouring cells share
// their corner heights, so the endpoints meet and the cached layer carries a
// continuous ink line instead of a field of disconnected dashes.
function drawContourCell(ctx, x, y, stride, cellPx, cam, level, major, corners) {
    const xs = [x, x + stride, x + stride, x];
    const ys = [y, y, y + stride, y + stride];
    const hs = corners || [
        getHeightAt(x + 0.5, y + 0.5),
        getHeightAt(x + stride + 0.5, y + 0.5),
        getHeightAt(x + stride + 0.5, y + stride + 0.5),
        getHeightAt(x + 0.5, y + stride + 0.5),
    ];
    const above = hs.map(h => h >= level);
    const count = above.reduce((sum, value) => sum + (value ? 1 : 0), 0);
    if (count === 0 || count === 4) return;
    const points = [];
    const edge = (a, b) => {
        if (above[a] === above[b]) return;
        const t = Math.max(0, Math.min(1, (level - hs[a]) / (hs[b] - hs[a])));
        points.push({
            x: (xs[a] + (xs[b] - xs[a]) * t) * cellPx - cam.x,
            y: (ys[a] + (ys[b] - ys[a]) * t) * cellPx - cam.y,
        });
    };
    edge(0, 1); edge(1, 2); edge(2, 3); edge(3, 0);
    if (points.length < 2) return;
    ctx.beginPath();
    ctx.moveTo(points[0].x, points[0].y);
    ctx.lineTo(points[1].x, points[1].y);
    if (points.length === 4) {
        ctx.moveTo(points[2].x, points[2].y);
        ctx.lineTo(points[3].x, points[3].y);
    }
    ctx.strokeStyle = major ? "rgba(37,36,26,0.32)" : "rgba(40,44,28,0.15)";
    ctx.lineWidth = major ? 1.45 : 0.9;
    ctx.stroke();
}

// Map-scale ink: a dark coastal edge with a pale beach rim, plus contour
// segments wherever the height crosses an exact topographic level. Both are
// drawn into the cached detail layer, so the cost is paid once per settled
// view and never per frame. The loop is resumable and bounded by the screen.
function drawGroundInk(ctx, zoom, cam, canvas, cursor = null, deadline = Infinity, bounds = null) {
    if (!state.heightMap) return true;
    const cellPx = CELL * zoom;
    if (!(cellPx > 0)) return true;
    const lodZoom = zoom / Math.max(0.25, Number(state.renderScale) || 1);
    // Neither the topographic ink nor the coastal rim is a hard switch. The
    // contour layer fades out between 0.52 and 0.58, the coast ink between 0.76
    // and 0.84, so a wheel zoom never turns a whole map annotation off in one
    // frame. Far values are exact 0/1 and keep the old early-out cost.
    const contourFade = Math.max(0, Math.min(1, (0.58 - lodZoom) / 0.06));
    const coastFade = Math.max(0, Math.min(1, (0.84 - lodZoom) / 0.08));
    const showContours = contourFade > 0.002;
    const showCoast = coastFade > 0.002;
    if (!showContours && !showCoast) return true;
    const W = worldW(), H = worldH();
    const sea = state.seaLevel ?? 0.33;
    // One tile per sample is what keeps the interpolated coast smooth at the
    // whole-kingdom view. Skipping every other tile made the far shoreline
    // visibly stepped; inland cells are cheap to reject below without paying
    // for four corner samples.
    const stride = 1;
    const startX = bounds ? Math.max(0, bounds.startX) : Math.max(0, Math.floor(cam.x / cellPx) - 2);
    const startY = bounds ? Math.max(0, bounds.startY) : Math.max(0, Math.floor(cam.y / cellPx) - 2);
    const endX = bounds ? Math.min(W, bounds.endX) : Math.min(W, Math.ceil((cam.x + canvas.width) / cellPx) + 2);
    const endY = bounds ? Math.min(H, bounds.endY) : Math.min(H, Math.ceil((cam.y + canvas.height) / cellPx) + 2);
    let x = Number.isInteger(cursor?.x) ? cursor.x : startX;
    let y = Number.isInteger(cursor?.y) ? cursor.y : startY;
    ctx.save();
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    for (; x < endX; x += stride) {
        for (; y < endY; y += stride) {
            if (deadline !== Infinity && performance.now() >= deadline) {
                if (cursor) { cursor.x = x; cursor.y = y; }
                ctx.restore();
                return false;
            }
            if (!isExploredAt(x, y)) continue;
            const h = getHeightAt(x + 0.5, y + 0.5);
            const right = getHeightAt(x + stride + 0.5, y + 0.5);
            const down = getHeightAt(x + 0.5, y + stride + 0.5);
            const downRight = getHeightAt(x + stride + 0.5, y + stride + 0.5);
            const nearSea = Math.abs(h - sea) < 0.08
                || ((h >= sea) !== (right >= sea))
                || ((h >= sea) !== (down >= sea));

            if (showCoast && nearSea) {
                const baseAlpha = ctx.globalAlpha;
                ctx.globalAlpha = baseAlpha * coastFade;
                drawCoastCell(ctx, x, y, stride, cellPx, cam, sea);
                ctx.globalAlpha = baseAlpha;
            }

            // Bathymetry is already painted into the baked sea. Drawing land
            // contours over water turned the whole ocean into a scribbled
            // topographic sheet; keep the paper sea clean.
            if (h < sea) continue;

            if (showContours) {
                const bands = 22;
                const minH = Math.min(h, right, down, downRight);
                const maxH = Math.max(h, right, down, downRight);
                const first = Math.max(0, Math.floor((minH - sea) * bands) + 1);
                const last = Math.min(bands - 1, Math.floor((maxH - sea) * bands));
                const corners = [h, right, downRight, down];
                const baseAlpha = ctx.globalAlpha;
                ctx.globalAlpha = baseAlpha * contourFade;
                for (let band = first; band <= last && band - first < 3; band++) {
                    drawContourCell(ctx, x, y, stride, cellPx, cam, sea + band / bands, band % 5 === 0, corners);
                }
                ctx.globalAlpha = baseAlpha;
            }
        }
        if (cursor) cursor.x = x + stride;
        y = startY;
    }
    ctx.restore();
    return true;
}

// Close-up pen work on the meadow. Three short curved blades per sampled tile
// give the green wash an authored hand-drawn texture; occasional flowers and
// stones break up the lattice. Everything is deterministic and only drawn in
// the cached detail raster.
function drawGroundPen(ctx, px, py, cellPx, a, b, moisture, temperature, season = null) {
    const snowCover = Number(season?.snowCover) || 0;
    const snow = snowCover > 0.2 || temperature < 0.3;
    const dormant = season?.season === 3 && (season.foliageTurn > 0.22 || temperature < 0.48);
    const autumn = !dormant && season?.season === 2 && season.foliageTurn > 0.16;
    const cold = snow || dormant;
    const dry = moisture < 0.28;
    const lush = moisture > 0.58;
    // The close ground pen is what makes a season readable underfoot. Without
    // this, a green blade on every tile painted over the seasonal wash and a
    // mild wetland winter looked exactly like summer. Snow keeps its blue-white
    // stubble; dormant ground turns grey-straw; autumn keeps ochre litter.
    const ink = cold ? "74,86,82"
        : autumn ? "98,76,42"
            : dry ? "104,84,42" : lush ? "18,42,19" : "34,58,26";
    const light = cold ? "214,224,220"
        : autumn ? "204,166,94"
            : dry ? "206,190,132" : "142,176,96";
    const clusters = cellPx >= 30 ? 3 : 1;
    ctx.save();
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    for (let cluster = 0; cluster < clusters; cluster++) {
        const cs = ((a * 131 + b * 67 + cluster * 43) % 1 + 1) % 1;
        const bx = px + cellPx * (0.16 + cs * 0.66);
        const by = py + cellPx * (0.40 + ((cs * 7) % 1) * 0.38);
        ctx.fillStyle = `rgba(${ink},0.10)`;
        ctx.beginPath();
        ctx.ellipse(bx, by + cellPx * 0.035, cellPx * 0.11, cellPx * 0.035, 0, 0, Math.PI * 2);
        ctx.fill();
        for (let i = 0; i < 4; i++) {
            const s = ((a * 97 + b * 57 + cluster * 19 + i * 31) % 1 + 1) % 1;
            const rx = bx + (s - 0.5) * cellPx * 0.10;
            const ry = by + (s - 0.5) * cellPx * 0.04;
            const height = cellPx * (0.07 + ((s * 13) % 1) * 0.09);
            const lean = (s - 0.5) * cellPx * 0.22;
            ctx.strokeStyle = i === 0
                ? `rgba(${ink},0.62)`
                : i === 1 ? `rgba(${ink},0.46)`
                    : i === 2 ? `rgba(${ink},0.28)` : `rgba(${light},0.40)`;
            ctx.lineWidth = Math.max(1.05, cellPx * 0.030);
            ctx.beginPath();
            ctx.moveTo(rx, ry);
            ctx.quadraticCurveTo(rx + lean * 0.35, ry - height * 0.58, rx + lean, ry - height);
            ctx.stroke();
        }
        // A settled drift of snow lies across the winter stubble. Two pale
        // strokes per cluster keep the cold ground from flattening into a
        // single mint wash while still reading as pen, not texture noise.
        if (snow && cellPx >= 22) {
            const sx = px + cellPx * (0.14 + ((cs * 11) % 1) * 0.62);
            const sy = py + cellPx * (0.55 + ((cs * 17) % 1) * 0.25);
            ctx.strokeStyle = "rgba(232,242,246,0.34)";
            ctx.lineWidth = Math.max(0.9, cellPx * 0.018);
            ctx.beginPath();
            ctx.moveTo(sx, sy);
            ctx.quadraticCurveTo(sx + cellPx * 0.10, sy - cellPx * 0.02, sx + cellPx * 0.22, sy + cellPx * 0.01);
            ctx.stroke();
        }
    }
    if (a > 0.80 && !cold) {
        const fx = px + cellPx * (0.25 + b * 0.5);
        const fy = py + cellPx * (0.25 + a * 0.45);
        ctx.fillStyle = "rgba(245,238,202,0.48)";
        ctx.beginPath(); ctx.arc(fx, fy, Math.max(0.9, cellPx * 0.035), 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = autumn ? "rgba(178,94,38,0.58)" : "rgba(216,172,62,0.52)";
        ctx.beginPath(); ctx.arc(fx, fy, Math.max(0.35, cellPx * 0.013), 0, Math.PI * 2); ctx.fill();
    }
    if (b > 0.90) {
        ctx.fillStyle = "rgba(126,126,112,0.32)";
        ctx.beginPath();
        ctx.ellipse(px + cellPx * (0.2 + a * 0.6), py + cellPx * (0.3 + b * 0.4),
            cellPx * 0.055, cellPx * 0.035, a * 3, 0, Math.PI * 2);
        ctx.fill();
    }
    ctx.restore();
}

// High-frequency ground grain: the baked texture carries the broad colour
// field, this adds tile-scale variation so close inspection never reads as
// one blurred gradient.
function drawGroundGrain(ctx, zoom, cam, canvas, cursor = null, deadline = Infinity, bounds = null) {
    if (!state.heightMap) return true;
    const cellPx = CELL * zoom;
    const lodZoom = zoom / Math.max(0.25, Number(state.renderScale) || 1);
    // The pen is a close-range layer. At district zoom the grass and object
    // passes already carry the detail; skipping this loop keeps the dense
    // mature-realm slice inside the long-task budget.
    if (lodZoom < 0.85) return true;
    if (cellPx < 14) return true;
    const W = worldW(), H = worldH();
    const sea = state.seaLevel ?? 0.33;
    const season = seasonalState(
        Number.isFinite(Number(state.dayOfYear)) ? Number(state.dayOfYear) : 40,
        state.worldOptions?.climate || "temperate",
    );
    const startX = bounds ? Math.max(0, bounds.startX) : Math.max(0, Math.floor(cam.x / cellPx) - 1);
    const startY = bounds ? Math.max(0, bounds.startY) : Math.max(0, Math.floor(cam.y / cellPx) - 1);
    const endX = bounds ? Math.min(W, bounds.endX) : Math.min(W, Math.ceil((cam.x + canvas.width) / cellPx) + 1);
    const endY = bounds ? Math.min(H, bounds.endY) : Math.min(H, Math.ceil((cam.y + canvas.height) / cellPx) + 1);

    let x = Number.isInteger(cursor?.x) ? cursor.x : startX;
    let y = Number.isInteger(cursor?.y) ? cursor.y : startY;
    ctx.save();
    for (; x < endX; x++) {
        for (; y < endY; y++) {
            if (deadline !== Infinity && performance.now() >= deadline) {
                if (cursor) { cursor.x = x; cursor.y = y; }
                ctx.restore();
                return false;
            }
            if (!isExploredAt(x, y)) continue;
            const h = getHeightAt(x + 0.5, y + 0.5);
            if (h < sea) continue;
            const m = getMoistureAt(x + 0.5, y + 0.5);
            const temp = getTemperatureAt(x + 0.5, y + 0.5);
            const seed = ((x * 2654435761) ^ (y * 40503)) >>> 0;
            const a = (seed % 1000) / 1000;
            const b = ((seed >> 8) % 1000) / 1000;
            const px = x * cellPx - cam.x;
            const py = y * cellPx - cam.y;

            if (lodZoom >= 0.85) drawGroundPen(ctx, px, py, cellPx, a, b, m, temp, season);
        }
        if (cursor) cursor.x = x + 1;
        y = startY;
    }
    ctx.restore();
    return true;
}

// Coastal landforms are a shore band, not a climate-wide surface. A tile is
// coastal detail only when the derived hydrology places it near water. During
// the forge preview there is no hydrology yet, so the preview keeps its coast.
function coastalShoreBandAt(x, y, maxDistance = 3) {
    const hydrology = state.hydrology;
    if (!hydrology?.waterDistance) return true;
    const distance = hydrology.waterDistance[y * hydrology.width + x];
    return !Number.isFinite(distance) || distance <= maxDistance;
}

const COLOR_CACHE = new Map();

function rgbTriplet(color) {
    const key = String(color);
    let value = COLOR_CACHE.get(key);
    if (value) return value;
    const text = key.trim();
    // mixHex feeds its own rgb(...) output back in for tint layering. Parsing
    // that as hex turned the red channel into NaN, and Canvas kept whatever
    // fillStyle happened to be active before the crown — the source of the
    // large pale/dark ghost crowns around every tree.
    const functional = /^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)/i.exec(text);
    if (functional) {
        value = [Number(functional[1]), Number(functional[2]), Number(functional[3])];
    } else {
        const raw = text.replace("#", "");
        value = raw.length === 3
            ? [...raw].map(channel => parseInt(channel + channel, 16))
            : [
                parseInt(raw.slice(0, 2), 16),
                parseInt(raw.slice(2, 4), 16),
                parseInt(raw.slice(4, 6), 16),
            ];
    }
    if (!value.every(Number.isFinite)) value = [0, 0, 0];
    COLOR_CACHE.set(key, value);
    return value;
}

function mixHex(from, to, amount) {
    const t = Math.max(0, Math.min(1, amount));
    const a = rgbTriplet(from);
    const b = rgbTriplet(to);
    return `rgb(${Math.round(a[0] + (b[0] - a[0]) * t)},${Math.round(a[1] + (b[1] - a[1]) * t)},${Math.round(a[2] + (b[2] - a[2]) * t)})`;
}

// Snow settles on the upper crown first; the alpha follows the snow-cover
// curve so a dusting in late autumn is visibly thinner than deep winter.
function drawSnowCaps(ctx, px, py, s, sway, seed, snow, topY, spread) {
    if (snow <= 0.12) return;
    ctx.save();
    ctx.globalAlpha = Math.min(0.9, snow * 0.95);
    ctx.strokeStyle = "#eef6fb";
    ctx.lineCap = "round";
    ctx.lineWidth = Math.max(0.55, 0.72 * s);
    const caps = 2 + Math.floor(seed * 3);
    for (let i = 0; i < caps; i++) {
        const ox = (i - (caps - 1) / 2) * spread * 0.34 * s + sway;
        const ridge = topY + (i % 2) * 1.15 * s;
        const span = (2.1 + ((i * 7) % 3) * 0.35) * s;
        ctx.beginPath();
        ctx.moveTo(px + ox - span, ridge + 0.25 * s);
        ctx.quadraticCurveTo(px + ox - span * 0.2, ridge - 0.85 * s,
            px + ox + span * 0.18, ridge - 0.25 * s);
        ctx.quadraticCurveTo(px + ox + span * 0.52, ridge + 0.15 * s,
            px + ox + span, ridge - 0.1 * s);
        ctx.stroke();
    }
    ctx.restore();
}

// A leafless crown is a real silhouette, not a grey ball: a tapered trunk,
// primary limbs and fine twigs. Birch keeps an upright broom, oak spreads wide
// and gnarled, and marcescent species keep a few leaves at the branch tips.
function drawBareCrown(ctx, px, py, s, sway, seed, foliage, ink = "#6b5138", scale = 1) {
    // Young trees keep a compact winter silhouette and ancient trees cast a
    // genuinely larger one. Scaling here keeps the branch geometry coherent.
    s *= Math.max(0.5, Number(scale) || 1);
    const species = foliage.species || "broadleaf";
    const slender = species === "birch" || species === "alder";
    const wide = species === "oak" || species === "chestnut";
    const tall = species === "elm" || species === "linden";
    // A bare crown is mostly negative space. At gameplay distance a 20px
    // branch star collapses into a brown dot on snow, so winter gets a larger
    // ink envelope and denser second-order twigs. It is still the same cached
    // crown pass, just drawn for the distance a player actually sees.
    const lowZoom = s < 1.35;
    const winterScale = lowZoom ? 1.2 : 1;
    const crownY = py - (slender ? 13 : tall ? 14 : 11) * s * winterScale;
    const spread = (wide ? 12.5 : slender ? 8 : tall ? 10.8 : 9.5 + seed * 3) * s * winterScale;
    const topY = crownY - (slender ? 7 : tall ? 6.4 : 5) * s * winterScale;
    const lean = sway * (slender ? 0.6 : 0.45);
    const tips = [];

    ctx.save();
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.strokeStyle = ink;

    // The trunk tapers into the fork instead of ending in a straight stick.
    ctx.lineWidth = Math.max(1.2, (wide ? 2 : 1.55) * s);
    ctx.beginPath();
    ctx.moveTo(px, py + 8 * s);
    ctx.quadraticCurveTo(px + lean * 0.35, py + 1 * s, px + lean, topY);
    ctx.stroke();

    const branches = wide ? 7 : slender ? 5 : 6;
    for (let i = 0; i < branches; i++) {
        const pair = Math.floor(i / 2);
        const side = i % 2 === 0 ? -1 : 1;
        const baseY = crownY + (1.8 - pair * 2.3) * s;
        const reach = spread * (slender ? 0.78 : wide ? 1.06 : 0.95)
            * (0.66 + ((i * 37) % 10) / 28);
        const angle = -Math.PI / 2 + side * (slender ? 0.55 : wide ? 0.95 : 0.74)
            * (0.72 + ((i * 53) % 7) / 22);
        const baseX = px + lean * 0.6;
        const endX = baseX + Math.cos(angle) * reach;
        const endY = baseY + Math.sin(angle) * reach;
        const controlX = baseX + Math.cos(angle) * reach * 0.42 + side * 1.6 * s;
        const controlY = baseY + Math.sin(angle) * reach * 0.42 - 1.8 * s;

        ctx.lineWidth = Math.max(1.1, (wide ? 1.8 : 1.4) * s * (lowZoom ? 1.15 : 1));
        ctx.beginPath();
        ctx.moveTo(baseX, baseY);
        ctx.quadraticCurveTo(controlX, controlY, endX, endY);
        ctx.stroke();

        // Two short twigs per limb break up the silhouette without turning it
        // into a solid fan; the upper twig leans out, the lower one lifts.
        for (const at of [0.56, 0.82]) {
            const inv = 1 - at;
            const twigX = inv * inv * baseX + 2 * inv * at * controlX + at * at * endX;
            const twigY = inv * inv * baseY + 2 * inv * at * controlY + at * at * endY;
            const twigAngle = angle + side * (at < 0.7 ? -0.5 : 0.45);
            const twigLength = (wide ? 4.2 : slender ? 2.8 : 3.6) * s * (1.05 - at * 0.3);
            ctx.lineWidth = Math.max(0.7, 0.9 * s);
            ctx.beginPath();
            ctx.moveTo(twigX, twigY);
            ctx.lineTo(twigX + Math.cos(twigAngle) * twigLength, twigY + Math.sin(twigAngle) * twigLength);
            ctx.stroke();
        }
        tips.push({ x: endX, y: endY, angle, index: i });
    }

    if (lowZoom) {
        // Second-order twigs extend past the main limbs and turn the winter
        // silhouette from a star into a readable, irregular crown against the
        // snow. Two short strokes per limb keep the pass bounded.
        ctx.globalAlpha = 0.62;
        for (const tip of tips) {
            for (const side of [-1, 1]) {
                const twigAngle = tip.angle + side * 0.62;
                const twigLength = (slender ? 2.4 : wide ? 3.4 : 2.9) * s * winterScale;
                ctx.lineWidth = Math.max(0.55, 0.68 * s);
                ctx.beginPath();
                ctx.moveTo(tip.x, tip.y);
                ctx.lineTo(tip.x + Math.cos(twigAngle) * twigLength,
                    tip.y + Math.sin(twigAngle) * twigLength);
                ctx.stroke();
            }
        }
        ctx.globalAlpha = 1;
    }

    // A short leader above the fork keeps the crown from looking cut off.
    ctx.lineWidth = Math.max(0.9, 1.05 * s);
    ctx.beginPath();
    ctx.moveTo(px + lean, topY);
    ctx.lineTo(px + lean + sway * 0.25, topY - (slender ? 3.2 : 2.2) * s);
    ctx.stroke();
    ctx.restore();

    // Snow rests on the upper twigs before it covers the whole crown.
    if (foliage.snow > 0.18) {
        // Snow lies on the upper side of a twig as a thin broken line. Round
        // caps here read as cotton buds and hid the winter branch silhouette.
        ctx.save();
        ctx.globalAlpha = Math.min(0.8, foliage.snow * 0.82);
        ctx.strokeStyle = "#edf6fb";
        ctx.lineWidth = Math.max(0.55, 0.72 * s);
        ctx.lineCap = "round";
        for (let i = 0; i < tips.length; i++) {
            const tip = tips[i];
            const span = (1.3 + (i % 3) * 0.35) * s;
            ctx.beginPath();
            ctx.moveTo(tip.x - span, tip.y - 0.2 * s);
            ctx.quadraticCurveTo(tip.x, tip.y - 0.8 * s, tip.x + span, tip.y - 0.15 * s);
            ctx.stroke();
        }
        ctx.restore();
    }

    // Marcescent oaks and beeches hold their leaves at the branch tips rather
    // than floating a brown cloud around the trunk.
    if (foliage.holding) {
        ctx.save();
        ctx.globalAlpha = 0.68;
        ctx.fillStyle = "#8a5c30";
        for (let i = 0; i < tips.length; i++) {
            const tip = tips[i];
            for (let j = 0; j < 2; j++) {
                const ox = ((i * 13 + j * 7) % 7 - 3) * 0.55 * s;
                const oy = ((i * 17 + j * 5) % 5 - 2) * 0.45 * s;
                ctx.beginPath();
                ctx.ellipse(tip.x + ox, tip.y + oy, 1.45 * s, 0.9 * s, 0.35 + j * 0.3, 0, Math.PI * 2);
                ctx.fill();
            }
        }
        ctx.restore();
    }
}

// One scratch result for every tree in a bake. Nothing reads it after the
// ellipse is filled, so reusing it avoids one allocation per canopy pool.
const treeShadowScratch = { reach: 0, offsetX: 0, offsetY: 0, radiusX: 0, radiusY: 0, angle: 0, alpha: 0 };

function drawTree(ctx, px, py, cellPx, tick, s1, s2, s3, zoom, temp, moisture, dayOfYear, climateKey = "temperate", shore = null, stand = null, sun = null, sizeScale = 1, light = null) {
    const s = cellPx / 48 * Math.max(0.6, Math.min(1.6, Number(sizeScale) || 1));
    const treeForm = stand?.forest ? forestTreeForm(stand, s2) : null;
    const species = stand?.forest ? pickSpecies(stand, s3 ?? s2) : "oak";
    // Species stiffness and regional gust are part of the same wind profile: a
    // spruce answers a gust slowly and little, a birch quickly and far.
    const swayAmplitude = stand?.forest ? forestSwayAmplitude(stand, species) : 1.6;
    const swayFrequency = stand?.forest ? forestSwayFrequency(stand) : 0.045;
    const sway = Math.sin(tick * swayFrequency + s1 * 10 + s2 * 7) * swayAmplitude * s * windMultiplier()
        + (treeForm?.lean || 0) * s * 0.35;
    const ageScale = treeForm?.ageScale ?? (stand?.forest ? Math.max(0.52, Number(stand.ageScale) || 1) : 1);
    const speciesDefinition = FOREST_SPECIES[species] || FOREST_SPECIES.oak;

    // A soft grounded shadow is enough to lift trees off the surface without
    // baking hard directional shadows into the seasonal ground. Ancient trees
    // cast a broader, softer pool than saplings; its offset follows the same
    // solar vector as the WebGL ground shadow, so morning and evening agree.
    // A low sun stretches that pool and a set sun removes it, exactly like the
    // rooftop footprint, so trees and houses cannot disagree about the hour.
    const treeShadow = treeShadowFor(sun, light, s, ageScale, Boolean(shore), treeShadowScratch);
    ctx.fillStyle = `rgba(7, 15, 8, ${treeShadow.alpha.toFixed(3)})`;
    ctx.beginPath();
    ctx.ellipse(
        px + 2.2 * s + (shore ? shore.x * 4 * s : 0) + treeShadow.offsetX,
        py + 5.8 * s + (shore ? shore.y * 4 * s : 0) + treeShadow.offsetY,
        treeShadow.radiusX,
        treeShadow.radiusY,
        treeShadow.angle, 0, Math.PI * 2
    );
    ctx.fill();

    // Tropical crowns are not temperate oaks with a different palette. Each
    // species carries buttresses, emergent height, leaf size, lianas and
    // epiphytes into a dedicated silhouette.
    if (speciesDefinition.tropical) {
        if (speciesDefinition.palm) {
            drawTropicalPalm(ctx, px, py, s, sway, s2, ageScale, speciesDefinition);
        } else if (speciesDefinition.grass) {
            drawTropicalBamboo(ctx, px, py, s, sway, s2, ageScale);
        } else {
            drawTropicalTree(ctx, px, py, s, sway, s2, ageScale, speciesDefinition, stand, treeForm);
        }
        return;
    }
    // A conifer inside a defined conifer formation is the stand's real
    // dominant tree, not a decorative substitute. Its species controls the
    // silhouette, needle colour, autumn behaviour and timber identity.
    if (speciesDefinition.conifer) {
        if (zoom >= 0.72 && drawIllustratedTreeSprite(ctx, {
            species, px, py, size: s, ageScale, dayOfYear, seed: s2,
        })) return;
        drawConifer(ctx, px, py, s, sway, s2, dayOfYear, climateKey, ageScale, species, stand, treeForm);
        return;
    }
    // Outside closed woodland, a cold or rocky edge may still carry a stray
    // spruce or pine. This remains a landscape accent, never an intrusion into
    // a mapped oakwood or beechwood.
    const coniferChance = stand?.forest ? 0 : (temp < 0.4 ? 0.85 : temp < 0.54 ? 0.24 : 0);
    if (s3 < coniferChance) {
        if (zoom >= 0.72 && drawIllustratedTreeSprite(ctx, {
            species: "spruce", px, py, size: s, ageScale, dayOfYear, seed: s2,
        })) return;
        drawConifer(ctx, px, py, s, sway, s2, dayOfYear, climateKey, ageScale, "spruce", null, treeForm);
        return;
    }
    if (!stand?.forest && temp > 0.68 && moisture < 0.45) { drawPalm(ctx, px, py, s, sway, s2); return; }
    if (stand?.disturbance === 'burned' && s3 < 0.3) { drawSnag(ctx, px, py, s, sway, s2, true); return; }
    if (!stand?.forest && moisture > 0.76 && temp > 0.5 && s1 > 0.9) { drawDeadTree(ctx, px, py, s, sway); return; }
    if (stand?.disturbance === 'diseased' && s3 > 0.78) { drawSnag(ctx, px, py, s, sway, s2, false); return; }

    if ((species === 'oak' || species === 'willow') && zoom >= 0.72
        && drawIllustratedTreeSprite(ctx, {
            species, px, py, size: s, ageScale, dayOfYear, seed: s2,
        })) return;
    if (species === 'birch') {
        drawBirch(ctx, px, py, s, sway, s2, dayOfYear, climateKey, ageScale, treeForm, stand);
        drawTemperateStructure(ctx, px, py, s, s2, stand, zoom);
        return;
    }
    drawBroadleaf(ctx, px, py, s, sway, tick, s2, dayOfYear, Math.floor(s3 * 4) % 4, species, climateKey, ageScale, stand, treeForm);
    drawTemperateStructure(ctx, px, py, s, s2, stand, zoom);
}

// Lianas and epiphytes are structure, not a separate ground texture. At close
// range a few rooted climbers and trunk patches make a moist old wood read
// differently from a dry oakwood. Landscape LOD skips the pass entirely, so
// the extra strokes never enter the expensive far view.
function drawTemperateStructure(ctx, px, py, s, seed, stand, zoom) {
    if (!stand?.forest || zoom < 0.72) return;
    const structure = stand.dynamics?.structure;
    if (!structure) return;
    const liana = Math.max(0, Math.min(1, Number(structure.lianaCover) || 0));
    const epiphyte = Math.max(0, Math.min(1, Number(structure.epiphyteCover) || 0));
    if (liana > 0.24) {
        ctx.save();
        ctx.strokeStyle = "rgba(76, 96, 55, 0.62)";
        ctx.lineWidth = Math.max(0.55, 0.52 * s);
        ctx.lineCap = "round";
        const vines = 1 + Math.min(2, Math.floor(liana * 3));
        for (let i = 0; i < vines; i++) {
            const side = (i % 2 === 0 ? -1 : 1);
            const x0 = px + side * (1.6 + i * 0.7) * s;
            const y0 = py + 4.2 * s;
            ctx.beginPath();
            ctx.moveTo(x0, y0);
            ctx.quadraticCurveTo(px + side * (3.2 + seed * 1.8) * s, py - 2.6 * s,
                px + side * (1.2 + seed * 1.1) * s, py - (7.2 + i * 1.4) * s);
            ctx.stroke();
            if (i === 0) {
                ctx.beginPath();
                ctx.ellipse(px + side * 2.1 * s, py - 3.3 * s, 1.15 * s, 0.45 * s, side * 0.35, 0, Math.PI * 2);
                ctx.fillStyle = "rgba(96, 118, 62, 0.68)";
                ctx.fill();
            }
        }
        ctx.restore();
    }
    if (epiphyte > 0.22) {
        ctx.save();
        ctx.globalAlpha = 0.38 + epiphyte * 0.38;
        const patches = 2 + Math.min(2, Math.floor(epiphyte * 3));
        for (let i = 0; i < patches; i++) {
            const side = i % 2 === 0 ? -1 : 1;
            const ox = side * (0.8 + (seed + i * 0.31) % 1.5) * s;
            const oy = -(2.8 + i * 1.55 + seed * 0.9) * s;
            ctx.fillStyle = i % 2 === 0 ? "#8b9d62" : "#b6b37d";
            ctx.beginPath();
            ctx.ellipse(px + ox, py + oy, (1.15 + i * 0.18) * s, 0.55 * s, 0.25, 0, Math.PI * 2);
            ctx.fill();
        }
        ctx.restore();
    }
}

// An irregular, closed crown outline. The old code stacked perfect ellipses,
// which read as a lollipop at rooftop zoom. These points carry a low-frequency
// scallop from the species' lobe count plus a fine grain, and are smoothed into
// one silhouette rather than stamped as a circle.
function crownSilhouette(seed, variant, lobes, rx, ry, irregularity = 1) {
    const count = 19 + (variant % 2);
    const phase = seed * Math.PI * 2 + variant * 0.83;
    const points = [];
    for (let i = 0; i < count; i++) {
        const angle = -Math.PI / 2 + (i / count) * Math.PI * 2;
        const scallop = Math.sin(angle * (2.4 + lobes * 0.7) + phase * 1.35) * 0.13 * irregularity;
        const grain = Math.cos(angle * 5.1 - phase * 0.9 + i * 0.11) * 0.07 * irregularity;
        const radial = 0.92 + scallop + grain;
        points.push({
            x: Math.cos(angle) * rx * radial,
            y: Math.sin(angle) * ry * radial,
        });
    }
    return points;
}

function traceCrown(ctx, cx, cy, points) {
    if (!points.length) return;
    const count = points.length;
    const first = points[0];
    const last = points[count - 1];
    ctx.beginPath();
    ctx.moveTo(cx + (last.x + first.x) * 0.5, cy + (last.y + first.y) * 0.5);
    for (let i = 0; i < count; i++) {
        const point = points[i];
        const next = points[(i + 1) % count];
        ctx.quadraticCurveTo(cx + point.x, cy + point.y,
            cx + (point.x + next.x) * 0.5, cy + (point.y + next.y) * 0.5);
    }
    ctx.closePath();
}

// A few gaps keep the rim from becoming a clean vector outline. These are pen
// breaks, not erased pixels, so they work on the shared cached surface.
function strokeCrownContour(ctx, cx, cy, points, ink, width, seed, gapRate = 0.3) {
    const count = points.length;
    const offset = Math.floor(seed * 17) % 7;
    ctx.strokeStyle = ink;
    ctx.lineWidth = width;
    ctx.lineCap = "round";
    for (let i = 0; i < count; i++) {
        if (((i * 7 + offset) % 13) / 13 < gapRate) continue;
        const point = points[i];
        const next = points[(i + 1) % count];
        ctx.beginPath();
        ctx.moveTo(cx + point.x * 0.992, cy + point.y * 0.992);
        ctx.quadraticCurveTo(cx + point.x * 1.014, cy + point.y * 1.014,
            cx + next.x * 0.992, cy + next.y * 0.992);
        ctx.stroke();
    }
}

function drawBroadleaf(ctx, px, py, s, sway, tick, seed, dayOfYear, variant = 0, species = "oak", climateKey = "temperate", ageScale = 1, stand = null, treeForm = null) {
    const definition = FOREST_SPECIES[species] || FOREST_SPECIES.oak;
    const presentation = stand?.forest ? forestPresentationProfileForStand(stand) : null;
    const heightScale = (treeForm?.heightScale || 1)
        * (stand?.forest ? Math.max(0.86, Math.min(1.14, Number(stand.vegetationHeight) || 1)) : 1);
    const trunkScale = treeForm?.trunkScale || 1;
    const crownScale = treeForm?.crownScale || 1;
    // The regional turn shift is a second, smaller stagger on top of the
    // species timing, so neighbouring regional woods do not colour together.
    const foliage = foliageState(dayOfYear + (presentation ? presentation.leaves.turnShift : 0),
        { seed, species, climate: climateKey });
    if (presentation) foliage.snow = Math.min(1, foliage.snow * presentation.snow.retention);
    const bareCrown = foliage.bare || foliage.leaf < 0.22 + (presentation ? presentation.snow.bareShare * 0.1 : 0);
    const seasonal = seasonalState(dayOfYear, climateKey);
    // Give the whole stand a gentle autumn pull even where an individual
    // marcescent tree is late. The per-tree timing still wins, but the canopy
    // no longer looks like isolated green trees floating in a brown wood.
    const turn = Math.min(1, foliage.turn + seasonal.foliageTurn * 0.12);
    const trunkH = (10 + definition.height * 3) * s * ageScale * heightScale;
    const trunkW = Math.max(1.3, 4.0 * definition.trunk * s * (0.72 + ageScale * 0.28) * trunkScale);
    const baseY = py + 8 * s;
    // Raise the crown enough to expose the fork and a working trunk. The old
    // crown sat almost on the ground, so every mature tree read as a mushroom.
    const crownY = py - (9 + definition.height * 5.2) * s * ageScale * heightScale;
    const trunkTopY = crownY + 5 * s;
    const lean = sway * 0.35;
    const barkInk = mixHex(definition.bark, "#2d2117", 0.4);
    const barkBase = mixHex(definition.bark, "#33271d", 0.18);
    const bend = (seed - 0.5) * trunkW * 1.1;
    const study = s >= 3;

    // Exposed roots anchor old trees to the humus instead of leaving a stick on
    // top of the ground.
    if (ageScale > 0.82) {
        ctx.strokeStyle = mixHex(barkInk, "#241a12", 0.3);
        ctx.globalAlpha = 0.82;
        ctx.lineWidth = Math.max(0.9, 1.18 * s);
        ctx.lineCap = "round";
        for (let i = 0; i < (ageScale > 1.1 ? 4 : 2); i++) {
            const side = i % 2 === 0 ? -1 : 1;
            ctx.beginPath();
            ctx.moveTo(px, baseY - 1.5 * s);
            ctx.quadraticCurveTo(px + side * (3 + i) * s, baseY + 1.5 * s, px + side * (5 + i * 1.8) * s, baseY + 4.5 * s);
            ctx.stroke();
        }
        ctx.lineCap = "butt";
        ctx.globalAlpha = 1;
    }

    // Trunk with a tapered lit edge and a darker heart. The old rectangular
    // highlight read as a white stake at the base of pale-barked trees; this
    // follows the trunk taper and fades into the crown.
    ctx.fillStyle = barkBase;
    ctx.beginPath();
    ctx.moveTo(px - trunkW * 0.5, baseY);
    ctx.quadraticCurveTo(px - trunkW * 0.42 + lean + bend, py + 2 * s, px - trunkW * 0.26 + lean, trunkTopY);
    ctx.lineTo(px + trunkW * 0.26 + lean, trunkTopY);
    ctx.quadraticCurveTo(px + trunkW * 0.48 + lean + bend, py + 2 * s, px + trunkW * 0.5, baseY);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = "rgba(28,20,13,0.26)";
    ctx.lineWidth = Math.max(0.45, 0.48 * s);
    ctx.stroke();

    ctx.save();
    ctx.globalAlpha = 0.42;
    ctx.fillStyle = mixHex(barkBase, "#1f150e", 0.42);
    ctx.beginPath();
    ctx.moveTo(px + trunkW * 0.06, baseY);
    ctx.quadraticCurveTo(px + trunkW * 0.16 + lean + bend, py + 2 * s, px + trunkW * 0.16 + lean, trunkTopY);
    ctx.lineTo(px + trunkW * 0.26 + lean, trunkTopY);
    ctx.quadraticCurveTo(px + trunkW * 0.44 + lean + bend, py + 2 * s, px + trunkW * 0.5, baseY);
    ctx.closePath();
    ctx.fill();
    ctx.restore();

    ctx.save();
    ctx.globalAlpha = 0.28;
    ctx.fillStyle = definition.barkLight;
    ctx.beginPath();
    ctx.moveTo(px - trunkW * 0.46, baseY);
    ctx.quadraticCurveTo(px - trunkW * 0.34 + lean + bend, py + 2 * s, px - trunkW * 0.2 + lean, trunkTopY);
    ctx.lineTo(px - trunkW * 0.13 + lean, trunkTopY);
    ctx.quadraticCurveTo(px - trunkW * 0.22 + lean + bend, py + 2 * s, px - trunkW * 0.28, baseY);
    ctx.closePath();
    ctx.fill();
    ctx.restore();

    // Bark ridges and a couple of knots keep the cylinder from reading as a
    // clean flat shape. They are cheap strokes in the cached detail raster.
    ctx.save();
    ctx.globalAlpha = 0.34;
    ctx.strokeStyle = mixHex(barkBase, "#1c120c", 0.4);
    ctx.lineWidth = Math.max(0.6, 0.66 * s);
    ctx.lineCap = "round";
    for (let i = 0; i < 3; i++) {
        const x = px + (i - 1) * trunkW * 0.2;
        ctx.beginPath();
        ctx.moveTo(x, baseY - 1.5 * s);
        ctx.quadraticCurveTo(x + trunkW * 0.08 + lean * 0.5 + bend * 0.6, py - trunkH * 0.28, x + lean * 0.7, trunkTopY + 2 * s);
        ctx.stroke();
    }
    if (ageScale > 0.75) {
        ctx.globalAlpha = 0.28;
        ctx.fillStyle = mixHex(definition.bark, "#120c08", 0.5);
        ctx.beginPath();
        ctx.ellipse(px + trunkW * 0.08 + lean * 0.45, py - trunkH * 0.38,
            Math.max(0.7, 0.75 * s), Math.max(0.5, 0.55 * s), 0.2, 0, Math.PI * 2);
        ctx.fill();
    }
    // Close study of the bole: short fissures, a pale wound and lichen spots.
    if (study) {
        ctx.globalAlpha = 0.3;
        ctx.strokeStyle = mixHex(barkInk, "#120c08", 0.3);
        ctx.lineWidth = Math.max(0.4, 0.24 * s);
        for (let i = 0; i < 6; i++) {
            const fx = px + trunkW * (-0.32 + i * 0.13) + lean * 0.6;
            const fy = py - trunkH * (0.08 + (i % 3) * 0.08);
            ctx.beginPath();
            ctx.moveTo(fx, fy);
            ctx.quadraticCurveTo(fx + trunkW * 0.04, fy - trunkH * 0.1, fx + trunkW * 0.02, fy - trunkH * 0.2);
            ctx.stroke();
        }
        ctx.globalAlpha = 0.22;
        ctx.fillStyle = mixHex(definition.barkLight, "#dfe7cf", 0.3);
        for (let i = 0; i < 3; i++) {
            ctx.beginPath();
            ctx.ellipse(px - trunkW * (0.2 - i * 0.18) + lean * 0.4,
                py - trunkH * (0.2 + i * 0.06), Math.max(0.5, 0.3 * s), Math.max(0.3, 0.18 * s),
                i * 0.7, 0, Math.PI * 2);
            ctx.fill();
        }
    }
    ctx.restore();

    // Ancient trees carry hollows and broken limbs; these also become nesting
    // sites in the fauna layer. Keep the hollow on the clear lower trunk: any
    // higher and the summer crown hides it completely.
    if (ageScale > 1.05) {
        const hollowY = py - trunkH * 0.24;
        ctx.fillStyle = "rgba(26, 18, 11, 0.84)";
        ctx.beginPath();
        ctx.ellipse(px + trunkW * 0.18 + lean, hollowY, Math.max(1, s * 1.05), s * 1.9, 0.12, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = mixHex(definition.bark, "#2f2115", 0.4);
        ctx.lineWidth = Math.max(1, 1.2 * s);
        ctx.beginPath();
        ctx.ellipse(px + trunkW * 0.18 + lean, hollowY, Math.max(1.2, s * 1.35), s * 2.2, 0.12, Math.PI * 0.12, Math.PI * 1.45);
        ctx.stroke();
        ctx.strokeStyle = definition.bark;
        ctx.lineWidth = Math.max(1, 1.4 * s);
        ctx.beginPath();
        ctx.moveTo(px + lean, crownY + 10 * s);
        ctx.lineTo(px + lean - 5 * s, crownY + 4 * s);
        ctx.moveTo(px + lean, crownY + 8 * s);
        ctx.lineTo(px + lean + 6 * s, crownY + 1 * s);
        ctx.stroke();
    }

    if (bareCrown) {
        drawBareCrown(ctx, px, py, s, sway, seed, foliage, definition.bark, ageScale);
        if (ageScale > 1.05 && seed > 0.58) drawNest(ctx, px + lean + 5 * s, crownY + 9 * s, s, seed);
        return;
    }

    let crown = mixHex(definition.summer[0], definition.autumn[0], turn);
    let light = mixHex(definition.summer[1], definition.autumn[1], turn);
    // The darkest summer greens read as holes at rooftop zoom once several
    // transparent lobes overlap. Pulling a little of the sunlit tone into the
    // base keeps oak and beech crowns legible without bleaching the canopy.
    crown = mixHex(crown, light, 0.24);
    if (foliage.holding && turn > 0.68) {
        crown = mixHex(crown, "#82552d", 0.38);
        light = mixHex(light, "#a7763d", 0.32);
    }
    if (foliage.fresh > 0) {
        crown = mixHex(crown, "#73b352", foliage.fresh * 0.22);
        light = mixHex(light, "#9ed070", foliage.fresh * 0.18);
    }
    if (presentation) {
        // Regional leaf colour is a tint, not a replacement: the species and the
        // season still decide the base, while the wood keeps its own cast.
        crown = mixHex(crown, turn > 0.5 ? presentation.leaves.autumn : presentation.leaves.summer, 0.17);
        light = mixHex(light, presentation.leaves.summerLight, 0.12);
    }

    const cover = Math.max(0.18, foliage.leaf) * (stand?.disturbance === 'diseased' ? 0.78 : 1);
    // At the default gameplay zoom a crown is only about 30 pixels across. It
    // cannot carry the same fine stippling as a 2.4x inspection capture, so the
    // silhouette and ink get a deliberate low-zoom weight instead of shrinking
    // into a flat green stamp.
    const lowZoom = s < 1.35;
    const radius = (11 + seed * 4) * s * definition.crown * ageScale * crownScale * (0.62 + 0.38 * cover)
        * (lowZoom ? 1.14 : 1) * (0.9 + seed * 0.22);
    // Crown aspect is species-readable at a glance: oak and chestnut spread,
    // elm and linden rise, birch is airy, and maple fills a rounded dome.
    const aspect = (definition.form === 'spreading' ? 0.76 : definition.form === 'vase' ? 1.18
        : definition.form === 'oval' ? 1.1 : definition.form === 'airy' ? 1.04 : 0.9)
        * (0.92 + seed * 0.16)
        * (presentation ? 0.78 + presentation.crown.aspect * 0.48 : 1);
    // Limbs fan out of the fork and reach past the crown edge. They make an old
    // tree read as a tree rather than a green circle, especially against the
    // pale autumn sky.
    const forkY = crownY + 9 * s;
    ctx.save();
    ctx.strokeStyle = barkInk;
    ctx.globalAlpha = 0.68;
    ctx.lineWidth = Math.max(0.8, 0.95 * s);
    ctx.lineCap = "round";
    for (let i = 0; i < 5; i++) {
        const side = i % 2 === 0 ? -1 : 1;
        const tier = Math.floor(i / 2);
        const reach = radius * (0.66 + tier * 0.07 + (i % 3) * 0.035);
        const startY = forkY + (2.4 - tier * 2.4) * s;
        const endY = crownY - radius * aspect * (0.06 + tier * 0.2) + (i % 2) * radius * 0.06;
        ctx.beginPath();
        ctx.moveTo(px + lean * 0.8, startY);
        ctx.quadraticCurveTo(px + side * radius * 0.3, startY - radius * 0.22,
            px + side * reach + sway, endY);
        ctx.stroke();
        if (i < 4) {
            ctx.lineWidth = Math.max(0.55, 0.62 * s);
            ctx.beginPath();
            ctx.moveTo(px + side * radius * 0.48 + sway * 0.7, crownY + radius * aspect * 0.02);
            ctx.lineTo(px + side * radius * 0.74 + sway, crownY - radius * aspect * (0.2 + tier * 0.08));
            ctx.stroke();
            ctx.lineWidth = Math.max(0.8, 0.95 * s);
        }
    }
    ctx.restore();

    const crownPoints = crownSilhouette(seed, variant, definition.lobes || 3,
        radius, radius * aspect, (definition.form === 'airy' ? 1.35 : 1)
            * (presentation ? 1 + presentation.crown.asymmetry * 0.55 : 1));
    const darkCrown = mixHex(crown, "#17231a", 0.58);
    const deepCrown = mixHex(crown, "#101a12", 0.72);
    const crownX = px + sway;

    // A dark under-print along the lower-right edge gives the wash a drawn
    // boundary before the fill is laid down. At gameplay distance this is the
    // difference between a soft green disc and a crown with weight.
    if (lowZoom) {
        ctx.save();
        ctx.globalAlpha = 0.26;
        ctx.fillStyle = deepCrown;
        ctx.translate(1.7 * s, 2.2 * s);
        traceCrown(ctx, crownX, crownY, crownSilhouette(seed + 0.09, variant + 1,
            definition.lobes || 3, radius * 0.98, radius * aspect * 0.98, 1.18));
        ctx.fill();
        ctx.restore();
    }

    ctx.save();
    ctx.globalAlpha = 0.9 + 0.08 * cover;
    ctx.fillStyle = crown;
    traceCrown(ctx, crownX, crownY, crownPoints);
    ctx.fill();

    // A cool under-wash and a sunlit upper-left wash give the crown volume
    // without the single bright oval that used to read as a plastic shine.
    ctx.globalAlpha = 0.34 + 0.16 * cover;
    ctx.fillStyle = darkCrown;
    ctx.save();
    ctx.translate(radius * 0.12, radius * aspect * 0.18);
    traceCrown(ctx, crownX, crownY, crownSilhouette(seed + 0.17, variant + 1,
        definition.lobes || 3, radius * 0.92, radius * aspect * 0.9, 1.25));
    ctx.fill();
    ctx.restore();

    ctx.globalAlpha = 0.28 + 0.14 * cover;
    ctx.fillStyle = light;
    ctx.save();
    ctx.translate(-radius * 0.17, -radius * aspect * 0.2);
    traceCrown(ctx, crownX, crownY, crownSilhouette(seed + 0.31, variant + 2,
        definition.lobes || 3, radius * 0.64, radius * aspect * 0.58, 1.35));
    ctx.fill();
    ctx.restore();

    // Irregular lobe patches, dappled leaf clusters and a few darker hollows
    // build the canopy as a wash rather than a stack of identical ellipses.
    for (let i = 0; i < definition.lobes + 2; i++) {
        const angle = i * 2.399 + seed * 5 + variant * 0.42;
        ctx.fillStyle = i % 3 === 0 ? light : i % 3 === 1 ? crown : darkCrown;
        ctx.globalAlpha = 0.18 + (i % 2) * 0.07 + cover * 0.06;
        ctx.beginPath();
        ctx.ellipse(crownX + Math.cos(angle) * radius * 0.38,
            crownY + Math.sin(angle) * radius * aspect * 0.3,
            radius * (0.31 + (i % 3) * 0.055), radius * aspect * (0.23 + (i % 2) * 0.055),
            angle * 0.24, 0, Math.PI * 2);
        ctx.fill();
    }
    // A cluster of small light catches on the sun side and a deeper shoulder
    // under the shaded side give the wash volume without a plastic highlight.
    for (let i = 0; i < 3; i++) {
        const angle = -2.45 + i * 0.42;
        ctx.fillStyle = light;
        ctx.globalAlpha = 0.2 + i * 0.025;
        ctx.beginPath();
        ctx.ellipse(crownX + Math.cos(angle) * radius * 0.42,
            crownY + Math.sin(angle) * radius * aspect * 0.37,
            radius * (0.25 + i * 0.02), radius * aspect * 0.18,
            angle * 0.3, 0, Math.PI * 2);
        ctx.fill();
    }
    for (let i = 0; i < 2; i++) {
        const angle = 0.45 + i * 0.55;
        ctx.fillStyle = darkCrown;
        ctx.globalAlpha = 0.18;
        ctx.beginPath();
        ctx.ellipse(crownX + Math.cos(angle) * radius * 0.46,
            crownY + Math.sin(angle) * radius * aspect * 0.4,
            radius * 0.3, radius * aspect * 0.2, angle * 0.25, 0, Math.PI * 2);
        ctx.fill();
    }
    for (let i = 0; i < 16; i++) {
        const angle = i * 2.399 + seed * 8 + variant * 0.7;
        const edge = 0.48 + ((i * 7) % 9) / 9 * 0.46;
        ctx.fillStyle = i % 3 === 0 ? light : i % 3 === 1 ? crown : darkCrown;
        ctx.globalAlpha = 0.17 + ((i * 5) % 4) * 0.035 + cover * 0.11;
        ctx.beginPath();
        ctx.ellipse(crownX + Math.cos(angle) * radius * edge,
            crownY + Math.sin(angle) * radius * aspect * edge * 0.82,
            radius * (0.12 + (i % 4) * 0.024), radius * aspect * (0.09 + (i % 3) * 0.02),
            angle * 0.35, 0, Math.PI * 2);
        ctx.fill();
    }
    ctx.globalAlpha = 0.16 + 0.08 * cover;
    ctx.fillStyle = deepCrown;
    for (let i = 0; i < 3; i++) {
        ctx.beginPath();
        ctx.ellipse(crownX + (i - 1) * radius * 0.26, crownY + radius * aspect * (0.3 + i * 0.08),
            radius * (0.17 + i * 0.03), radius * aspect * 0.14, -0.2 + i * 0.3, 0, Math.PI * 2);
        ctx.fill();
    }

    // At ground-study distance a crown is no longer a wash: it is a colony of
    // individual leaves. The same authored silhouette supplies the volume, and
    // this bounded layer adds leaf blades, midribs and a few twig-like veins so
    // the enlarged canopy still reads as a drawing rather than a green blob.
    if (study) {
        ctx.save();
        ctx.lineCap = "round";
        for (let i = 0; i < 64; i++) {
            const angle = i * 2.399 + seed * 9 + variant * 0.37;
            const edge = 0.10 + ((i * 17) % 100) / 100 * 0.86;
            const x = crownX + Math.cos(angle) * radius * edge;
            const y = crownY + Math.sin(angle) * radius * aspect * edge * 0.88;
            const leaf = radius * (0.026 + (i % 5) * 0.006);
            const width = leaf * (0.38 + (i % 3) * 0.07);
            const rotation = angle + 1.15 + (i % 5) * 0.19;
            ctx.globalAlpha = 0.25 + (i % 4) * 0.045 + cover * 0.07;
            ctx.fillStyle = i % 3 === 0 ? light : i % 3 === 1 ? crown : darkCrown;
            ctx.beginPath();
            ctx.ellipse(x, y, leaf, width, rotation, 0, Math.PI * 2);
            ctx.fill();
            if (i % 3 === 0) {
                ctx.globalAlpha = 0.2;
                ctx.strokeStyle = mixHex(light, "#f3e8bb", 0.18);
                ctx.lineWidth = Math.max(0.3, 0.09 * s);
                ctx.beginPath();
                ctx.moveTo(x - Math.cos(rotation) * leaf * 0.7, y - Math.sin(rotation) * leaf * 0.7);
                ctx.lineTo(x + Math.cos(rotation) * leaf * 0.7, y + Math.sin(rotation) * leaf * 0.7);
                ctx.stroke();
            }
        }
        // A few short branchlets sit on top of the wash as visible structure.
        ctx.globalAlpha = 0.34;
        ctx.strokeStyle = mixHex(barkInk, "#20160e", 0.2);
        for (let i = 0; i < 7; i++) {
            const angle = i * 2.399 + seed * 5.2 + 0.3;
            const inner = radius * (0.16 + (i % 3) * 0.08);
            const outer = radius * (0.52 + (i % 4) * 0.09);
            ctx.lineWidth = Math.max(0.4, 0.25 * s);
            ctx.beginPath();
            ctx.moveTo(crownX + Math.cos(angle) * inner, crownY + Math.sin(angle) * inner * aspect);
            ctx.quadraticCurveTo(
                crownX + Math.cos(angle + 0.25) * (inner + outer) * 0.52,
                crownY + Math.sin(angle + 0.25) * (inner + outer) * 0.52 * aspect,
                crownX + Math.cos(angle + 0.08) * outer,
                crownY + Math.sin(angle + 0.08) * outer * aspect
            );
            ctx.stroke();
        }
        ctx.restore();
    }

    // Leaf tips outside the main wash break the balloon edge into foliage.
    for (let i = 0; i < 12; i++) {
        const angle = i * 2.399 + seed * 4 + variant * 0.5;
        const tip = 0.96 + (i % 3) * 0.04;
        ctx.fillStyle = i % 2 === 0 ? light : darkCrown;
        ctx.globalAlpha = (lowZoom ? 0.52 : 0.38) + (i % 3) * 0.045;
        ctx.beginPath();
        ctx.ellipse(crownX + Math.cos(angle) * radius * tip,
            crownY + Math.sin(angle) * radius * aspect * tip * 0.84,
            radius * (0.18 + (i % 2) * 0.05), radius * aspect * 0.12,
            angle * 0.5, 0, Math.PI * 2);
        ctx.fill();
    }

    // Short curved hatching inside the wash makes the crown read as pen work
    // even when several trees overlap; without it the layered fills still
    // average into a flat green disc at gameplay distance.
    const hatchCount = study ? 18 : lowZoom ? 15 : 10;
    ctx.globalAlpha = (study ? 0.25 : lowZoom ? 0.46 : 0.18) + 0.06 * cover;
    ctx.strokeStyle = lowZoom ? mixHex(crown, "#0b120a", 0.84) : mixHex(crown, "#10180f", 0.72);
    ctx.lineWidth = Math.max(lowZoom ? 0.8 : 0.45, (study ? 0.32 : 0.58) * s);
    ctx.lineCap = "round";
    for (let i = 0; i < hatchCount; i++) {
        const angle = i * 2.399 + seed * 6.1 + variant * 0.6;
        const inner = radius * (0.18 + (i % 3) * 0.11);
        const outer = radius * (0.62 + (i % 4) * 0.07);
        ctx.beginPath();
        ctx.moveTo(crownX + Math.cos(angle) * inner, crownY + Math.sin(angle) * inner * aspect);
        ctx.quadraticCurveTo(
            crownX + Math.cos(angle + 0.25) * (inner + outer) * 0.5,
            crownY + Math.sin(angle + 0.25) * (inner + outer) * 0.5 * aspect,
            crownX + Math.cos(angle + 0.12) * outer,
            crownY + Math.sin(angle + 0.12) * outer * aspect
        );
        ctx.stroke();
    }
    ctx.lineCap = "butt";

    // The rim is a sequence of short pen strokes with deliberate gaps. This is
    // the hand-drawn break between the wash and the ground that a vector circle
    // can never give.
    ctx.globalAlpha = (study ? 0.5 : lowZoom ? 0.72 : 0.55) + 0.12 * cover;
    strokeCrownContour(ctx, crownX, crownY, crownPoints,
        mixHex(crown, lowZoom ? "#080d07" : "#0f160f", lowZoom ? 0.9 : 0.78),
        Math.max(study ? 0.7 : lowZoom ? 1.05 : 0.7,
            (study ? 0.42 : lowZoom ? 1.05 : 0.9) * s), seed, study ? 0.3 : lowZoom ? 0.16 : 0.24);

    ctx.restore();

    // Thinning crowns drop visible leaves around the trunk; this is the local
    // expression of the same seasonal leaf curve used by the larger canopy.
    if (foliage.leaf > 0.2 && foliage.leaf < 0.78 && forestParticleScale() > 0.45
        && forestMotionScale() > 0.3 && !forestRenderTuning(stand).skipFallingLeaves) {
        ctx.save();
        ctx.globalAlpha = 0.7 * (1 - foliage.leaf);
        ctx.fillStyle = mixHex(definition.autumn[0], "#6d4c24", 0.4);
        const falling = Math.max(3, Math.round(7 * forestParticleScale()));
        for (let i = 0; i < falling; i++) {
            const ox = ((i * 43) % 15 - 7) / 7 * 9 * s;
            const oy = ((i * 67) % 11 - 5) / 5 * 7 * s;
            const fall = (tick * (0.2 + (i % 3) * 0.07) + i) % 7;
            ctx.beginPath();
            ctx.ellipse(px + ox + sway, py + oy - fall * s * 0.5, 1.5 * s, 0.9 * s, i * 0.7, 0, Math.PI * 2);
            ctx.fill();
        }
        ctx.restore();
    }

    if (foliage.holding && foliage.leaf < 0.9) {
        drawBareCrown(ctx, px, py, s, sway, seed, { ...foliage, holding: false, snow: 0 }, "#5f442c", ageScale);
    }

    if (stand?.disturbance === 'windthrow' && seed > 0.55) {
        ctx.strokeStyle = "rgba(93, 73, 50, 0.82)";
        ctx.lineWidth = Math.max(1, 1.2 * s);
        ctx.beginPath();
        ctx.moveTo(px + lean, crownY + 8 * s);
        ctx.lineTo(px + lean + 9 * s, crownY + 14 * s);
        ctx.stroke();
    }

    // Nests sit on the canopy, so they must be painted after the crown lobes;
    // previously they were drawn underneath and vanished in the foliage.
    if (ageScale > 1.05 && seed > 0.58) {
        drawNest(ctx, px + lean - radius * 0.34, crownY - radius * 0.04, s, seed);
    }
    // Two low blades at the base break the lawn between trunks without
    // becoming a per-tile grass grid. They belong to the tree, not the floor.
    if (stand?.forest && s > 1.1) {
        ctx.save();
        ctx.globalAlpha = 0.36;
        ctx.strokeStyle = mixHex(definition.summer[0], "#28401f", 0.45);
        ctx.lineWidth = Math.max(0.7, 0.8 * s);
        ctx.lineCap = "round";
        for (let i = 0; i < 2; i++) {
            const side = i === 0 ? -1 : 1;
            ctx.beginPath();
            ctx.moveTo(px + side * (4 + seed * 3) * s, py + 7 * s);
            ctx.quadraticCurveTo(px + side * (6 + i) * s, py + 3 * s, px + side * (8 + seed * 4) * s, py + (1 + i * 2) * s);
            ctx.stroke();
        }
        ctx.lineCap = "butt";
        ctx.restore();
    }
    drawSnowCaps(ctx, px, py, s * ageScale, sway, seed, foliage.snow, crownY + radius * 0.25, 9 * ageScale);
}

function drawBirch(ctx, px, py, s, sway, seed, dayOfYear, climateKey = "temperate", ageScale = 1, treeForm = null, stand = null) {
    const presentation = stand?.forest ? forestPresentationProfileForStand(stand) : null;
    const foliage = foliageState(dayOfYear + (presentation ? presentation.leaves.turnShift : 0),
        { seed, species: "birch", climate: climateKey });
    if (presentation) foliage.snow = Math.min(1, foliage.snow * presentation.snow.retention);
    const heightScale = treeForm?.heightScale || 1;
    const trunkScale = treeForm?.trunkScale || 1;
    const crownScale = treeForm?.crownScale || 1;
    const trunkW = Math.max(1.05, 3.1 * s * (0.72 + ageScale * 0.28) * trunkScale);
    const trunkH = 14 * s * ageScale * heightScale;
    const baseY = py + 8 * s;
    const topY = baseY - trunkH;
    const topW = Math.max(0.75, trunkW * 0.44);
    const lean = sway * 0.45;

    // A tapered, slightly leaning bole instead of a rectangular white post.
    ctx.fillStyle = "#c8bca5";
    const birchBend = (seed - 0.5) * trunkW * 1.4;
    ctx.beginPath();
    ctx.moveTo(px - trunkW * 0.5, baseY);
    ctx.quadraticCurveTo(px - trunkW * 0.4 + lean * 0.5 + birchBend, py + 1 * s, px - topW * 0.5 + lean, topY);
    ctx.lineTo(px + topW * 0.5 + lean, topY);
    ctx.quadraticCurveTo(px + trunkW * 0.42 + lean * 0.5 + birchBend, py + 1 * s, px + trunkW * 0.5, baseY);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = "rgba(74,65,54,0.4)";
    ctx.lineWidth = Math.max(0.45, 0.42 * s);
    ctx.stroke();
    ctx.save();
    ctx.globalAlpha = 0.3;
    ctx.fillStyle = "#8f836d";
    ctx.beginPath();
    ctx.moveTo(px + trunkW * 0.08, baseY);
    ctx.quadraticCurveTo(px + trunkW * 0.2 + lean * 0.5 + birchBend, py + 1 * s, px + topW * 0.02 + lean, topY);
    ctx.lineTo(px + topW * 0.5 + lean, topY);
    ctx.quadraticCurveTo(px + trunkW * 0.42 + lean * 0.5, py + 1 * s, px + trunkW * 0.5, baseY);
    ctx.closePath();
    ctx.fill();
    ctx.restore();

    // Black birch fissures are short and irregular; a row of equal bars was
    // what made the old trunk read as a fence post.
    ctx.save();
    ctx.fillStyle = "#38322a";
    for (let i = 0; i < 3; i++) {
        ctx.globalAlpha = 0.62 - i * 0.1;
        const y = baseY - (2.4 + i * 3.1) * s * Math.max(0.8, ageScale);
        ctx.beginPath();
        ctx.ellipse(px - trunkW * (0.14 - i * 0.06) + lean * 0.25 + birchBend * 0.4,
            y, trunkW * (0.17 + (i % 2) * 0.06), Math.max(0.24, 0.3 * s),
            -0.1 + (i % 2) * 0.16, 0, Math.PI * 2);
        ctx.fill();
    }
    ctx.restore();

    if (foliage.bare) {
        drawBareCrown(ctx, px, py, s, sway, seed, foliage, "#8a7f6e", ageScale);
        return;
    }

    const crownY = py - (9 + 3 * ageScale) * s * heightScale;
    const leaf = foliage.leaf;
    const radiusX = (8.5 + seed * 3) * s * (0.66 + 0.34 * leaf) * Math.max(0.7, ageScale) * crownScale * 0.9;
    const radiusY = radiusX * 1.08;
    let base = mixHex("#5d963f", "#c9a83a", foliage.turn);
    let light = mixHex("#86ba5b", "#e0c25a", foliage.turn);
    if (presentation) {
        base = mixHex(base, foliage.turn > 0.5 ? presentation.leaves.autumn : presentation.leaves.summer, 0.17);
        light = mixHex(light, presentation.leaves.summerLight, 0.12);
    }
    const dark = mixHex(base, "#1b2a1b", 0.48);
    const crownX = px + sway;
    const points = crownSilhouette(seed, 3, 2, radiusX, radiusY, 1.5);

    // Two fine limbs reach into the airy crown and remain visible at its edge.
    ctx.save();
    ctx.strokeStyle = "#6b5d4c";
    ctx.globalAlpha = 0.55;
    ctx.lineWidth = Math.max(0.55, 0.62 * s);
    ctx.lineCap = "round";
    for (let i = 0; i < 2; i++) {
        const side = i === 0 ? -1 : 1;
        ctx.beginPath();
        ctx.moveTo(px + lean, topY + 1 * s);
        ctx.quadraticCurveTo(px + lean + side * radiusX * 0.28, crownY + radiusY * 0.32,
            px + lean + side * radiusX * 0.74, crownY - radiusY * 0.08 + i * radiusY * 0.16);
        ctx.stroke();
    }
    ctx.restore();

    ctx.save();
    ctx.globalAlpha = 0.46 + 0.3 * leaf;
    ctx.fillStyle = base;
    traceCrown(ctx, crownX, crownY, points);
    ctx.fill();

    ctx.globalAlpha = 0.15 + 0.12 * leaf;
    ctx.fillStyle = dark;
    ctx.save();
    ctx.translate(radiusX * 0.08, radiusY * 0.12);
    traceCrown(ctx, crownX, crownY, crownSilhouette(seed + 0.23, 4, 2, radiusX * 0.85, radiusY * 0.84, 1.4));
    ctx.fill();
    ctx.restore();

    // Birch is airy: several small leaf masses with ground showing between them,
    // not one solid dome with a highlight stamped on top.
    for (let i = 0; i < 6; i++) {
        const angle = i * 2.1 + seed * 6;
        const edge = 0.22 + (i % 3) * 0.15;
        ctx.fillStyle = i % 2 === 0 ? light : base;
        ctx.globalAlpha = 0.18 + (i % 3) * 0.05 + leaf * 0.08;
        ctx.beginPath();
        ctx.ellipse(crownX + Math.cos(angle) * radiusX * edge,
            crownY + Math.sin(angle) * radiusY * (edge + 0.05),
            radiusX * (0.24 + (i % 2) * 0.05), radiusY * (0.19 + (i % 3) * 0.04),
            angle * 0.35, 0, Math.PI * 2);
        ctx.fill();
    }
    for (let i = 0; i < 11; i++) {
        const angle = i * 2.399 + seed * 7;
        const edge = i < 7 ? 0.44 + ((i * 5) % 7) / 7 * 0.42 : 0.96 + (i % 2) * 0.05;
        ctx.fillStyle = i % 3 === 0 ? light : i % 3 === 1 ? base : dark;
        ctx.globalAlpha = 0.22 + (i % 4) * 0.04;
        ctx.beginPath();
        ctx.ellipse(crownX + Math.cos(angle) * radiusX * edge,
            crownY + Math.sin(angle) * radiusY * edge * 0.84,
            radiusX * (0.09 + (i % 3) * 0.025), radiusY * (0.07 + (i % 2) * 0.02),
            angle * 0.4, 0, Math.PI * 2);
        ctx.fill();
    }
    ctx.globalAlpha = 0.24 + 0.08 * leaf;
    strokeCrownContour(ctx, crownX, crownY, points, mixHex(base, "#1f2a18", 0.58),
        Math.max(0.45, 0.54 * s), seed, 0.3);
    ctx.restore();

    drawSnowCaps(ctx, px, py, s * ageScale, sway, seed, foliage.snow, py - 10 * s * ageScale, 9);
}

// ---------------------------------------------------------------------------
// Forest floor and canopy detail
// ---------------------------------------------------------------------------

function drawLeafCarpet(ctx, px, py, cellPx, stand, roll, seed, dayOfYear, climateKey) {
    const s = cellPx / 48;
    const season = seasonalState(dayOfYear, climateKey);
    // Fallen leaves do not turn green again in winter. Keep the litter brown
    // after leaf-fall so the woodland floor stays legible against frost and
    // grass even when the canopy itself is bare.
    const turned = Math.max(season.foliageTurn, season.season === 3 ? 0.62 : 0.35);
    const colors = turned > 0.48
        ? ['#7d4a24', '#9c6433', '#6f4a2a', '#a87535', '#5f4327']
        : ['#5f7a37', '#8b8a42', '#6f7e3b', '#9a8438'];
    ctx.save();
    ctx.globalAlpha = 0.75 + stand.ground.litter * 0.18;
    for (let i = 0; i < 20; i++) {
        const angle = i * 2.1 + seed * 7 + roll * 2;
        const radius = (1.3 + ((i * 17) % 13)) * s;
        const ox = Math.cos(angle) * radius;
        const oy = 2.5 * s + Math.sin(angle) * radius * 0.62;
        ctx.fillStyle = colors[(i + Math.floor(roll * 3)) % colors.length];
        ctx.beginPath();
        ctx.ellipse(px + ox, py + oy, (1.15 + (i % 3) * 0.38) * s, (0.55 + (i % 2) * 0.18) * s, angle + (i % 4) * 0.22, 0, Math.PI * 2);
        ctx.fill();
    }
    // The dominant species leaves a few recognisable silhouettes in the
    // carpet: lobed oak, heart-shaped linden, triangular birch, palmate maple.
    // This keeps species-specific woodland readable at close zoom without a
    // new per-tile texture.
    const species = FOREST_SPECIES[stand.dominantSpecies];
    if (species?.leafShape) {
        ctx.globalAlpha = 0.46 + stand.ground.litter * 0.22;
        for (let i = 0; i < 3; i++) {
            const angle = i * 2.7 + seed * 5;
            drawSpeciesLeaf(ctx, px + Math.cos(angle) * (2.4 + i * 1.5) * s, py + (2.8 + i * 0.8) * s,
                (2.1 + i * 0.3) * s, angle, species.leafShape, colors[(i + 2) % colors.length]);
        }
    }
    // Two pale veins of exposed twig keep the carpet from reading as flat
    // confetti, especially at the close rooftop zoom.
    ctx.strokeStyle = "rgba(86, 65, 42, 0.52)";
    ctx.lineWidth = Math.max(0.55, 0.65 * s);
    ctx.beginPath();
    ctx.moveTo(px - 5 * s, py + 1 * s);
    ctx.quadraticCurveTo(px, py + 4 * s, px + 7 * s, py + 2 * s);
    ctx.moveTo(px - 2 * s, py + 4.5 * s);
    ctx.lineTo(px + 3 * s, py + 1.5 * s);
    ctx.stroke();
    ctx.restore();
}

// Leaf silhouettes for the species that actually dominates the stand. The
// shapes stay small and flat; they are floor litter, not floating icons.
function drawSpeciesLeaf(ctx, x, y, size, angle, shape, fill) {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(angle);
    ctx.fillStyle = fill;
    ctx.beginPath();
    if (shape === 'lobed' || shape === 'palmate') {
        const lobes = shape === 'lobed' ? 6 : 5;
        for (let i = 0; i <= lobes * 2; i++) {
            const a = -Math.PI / 2 + (i / (lobes * 2)) * Math.PI * 2;
            const r = size * (i % 2 === 0 ? 1 : 0.55);
            const lx = Math.cos(a) * r * 0.7;
            const ly = Math.sin(a) * r;
            if (i === 0) ctx.moveTo(lx, ly);
            else ctx.lineTo(lx, ly);
        }
    } else if (shape === 'heart') {
        ctx.moveTo(0, size * 0.9);
        ctx.bezierCurveTo(-size * 0.9, size * 0.2, -size * 0.7, -size * 0.8, 0, -size * 0.35);
        ctx.bezierCurveTo(size * 0.7, -size * 0.8, size * 0.9, size * 0.2, 0, size * 0.9);
    } else if (shape === 'triangular') {
        ctx.moveTo(0, size);
        ctx.lineTo(-size * 0.62, -size * 0.55);
        ctx.quadraticCurveTo(0, -size * 0.95, size * 0.62, -size * 0.55);
    } else if (shape === 'serrated') {
        for (let i = 0; i <= 10; i++) {
            const a = -Math.PI / 2 + (i / 10) * Math.PI * 2;
            const r = size * (i % 2 === 0 ? 0.54 : 0.42);
            const lx = Math.cos(a) * r * 0.62;
            const ly = Math.sin(a) * r;
            if (i === 0) ctx.moveTo(lx, ly);
            else ctx.lineTo(lx, ly);
        }
    } else {
        const width = shape === 'lance' ? size * 0.26 : size * 0.46;
        ctx.ellipse(0, 0, width, size * (shape === 'lance' ? 0.95 : 0.78), 0, 0, Math.PI * 2);
    }
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = "rgba(52, 40, 28, 0.35)";
    ctx.lineWidth = Math.max(0.35, size * 0.08);
    ctx.beginPath();
    ctx.moveTo(0, -size * 0.6);
    ctx.lineTo(0, size * 0.6);
    ctx.stroke();
    ctx.restore();
}

function drawMossPatch(ctx, px, py, cellPx, stand, seed, climateKey, dayOfYear) {
    const s = cellPx / 48;
    const season = seasonalState(dayOfYear, climateKey);
    const cold = season.snowCover > 0.45;
    ctx.save();
    ctx.globalAlpha = cold ? 0.34 : 0.52 + stand.ground.moss * 0.28;
    ctx.fillStyle = cold ? "#8f9b8b" : "#4c6e3b";
    ctx.beginPath();
    ctx.ellipse(px, py + 4 * s, (5.5 + seed * 3) * s, (2.8 + seed * 2) * s, 0.12, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = cold ? "rgba(210,226,224,0.5)" : "rgba(108,137,73,0.55)";
    ctx.beginPath();
    ctx.ellipse(px - 2 * s, py + 3 * s, (3 + seed * 2) * s, 1.5 * s, 0.1, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
}

function drawNeedleCarpet(ctx, px, py, cellPx, stand, roll, seed) {
    const s = cellPx / 48;
    ctx.save();
    ctx.globalAlpha = 0.34 + (stand.ground.needles || 0) * 0.32;
    const colors = ["#6d4d2e", "#8a633a", "#9a7443", "#5b422b", "#7d6744"];
    for (let i = 0; i < 15; i++) {
        const angle = i * 2.37 + seed * 5 + roll;
        const radius = (1.4 + ((i * 13) % 11)) * s;
        const ox = Math.cos(angle) * radius;
        const oy = Math.sin(angle) * radius * 0.66 + 3 * s;
        ctx.fillStyle = colors[(i + Math.floor(roll * 4)) % colors.length];
        ctx.beginPath();
        ctx.ellipse(px + ox, py + oy, (2.4 + (i % 3) * 0.45) * s, 0.5 * s, angle + 0.8, 0, Math.PI * 2);
        ctx.fill();
    }
    // A few needles still attached to a fallen twig read as conifer litter,
    // not as the broadleaf carpet used elsewhere in the wood.
    ctx.strokeStyle = "rgba(85, 61, 38, 0.56)";
    ctx.lineWidth = Math.max(0.45, 0.55 * s);
    ctx.beginPath();
    ctx.moveTo(px - 7 * s, py + 1 * s);
    ctx.quadraticCurveTo(px, py + 4.5 * s, px + 8 * s, py + 1.8 * s);
    ctx.stroke();
    ctx.restore();
}

function drawLichen(ctx, px, py, s, seed, snow) {
    ctx.save();
    ctx.globalAlpha = Math.max(0.12, 0.55 - snow * 0.34);
    ctx.fillStyle = seed > 0.5 ? "#9ba585" : "#b3b48f";
    for (let i = 0; i < 4; i++) {
        const ox = ((i * 17) % 13 - 6) * s;
        const oy = ((i * 11) % 9 - 4) * s;
        ctx.beginPath();
        ctx.ellipse(px + ox, py + 3 * s + oy, (1.7 + (i % 2) * 0.5) * s, 0.7 * s, i * 0.4, 0, Math.PI * 2);
        ctx.fill();
    }
    ctx.restore();
}

function drawBerryShrub(ctx, px, py, s, seed, autumn, snow) {
    if (snow > 0.55) return;
    ctx.save();
    ctx.globalAlpha = 0.78;
    ctx.strokeStyle = "#4e633d";
    ctx.lineWidth = Math.max(0.55, 0.7 * s);
    for (let i = 0; i < 3; i++) {
        const side = i % 2 === 0 ? -1 : 1;
        ctx.beginPath();
        ctx.moveTo(px, py + 4 * s);
        ctx.quadraticCurveTo(px + side * 3 * s, py, px + side * (5 + seed * 3) * s, py - 3 * s);
        ctx.stroke();
    }
    if (autumn > 0.35 || seed > 0.58) {
        ctx.fillStyle = seed > 0.5 ? "#5b476f" : "#943f42";
        for (let i = 0; i < 5; i++) {
            ctx.beginPath();
            ctx.arc(px + ((i * 13) % 11 - 5) * s, py - 1 * s + ((i * 7) % 7 - 3) * s, 0.65 * s, 0, Math.PI * 2);
            ctx.fill();
        }
    }
    ctx.restore();
}

function drawConiferSapling(ctx, px, py, s, seed, snow) {
    ctx.save();
    ctx.globalAlpha = Math.max(0.24, 1 - snow * 0.5);
    const height = (7 + seed * 5) * s;
    ctx.fillStyle = "#57442d";
    ctx.fillRect(px - 0.7 * s, py + 2 * s, 1.4 * s, height * 0.55);
    for (let tier = 0; tier < 3; tier++) {
        const base = py + 2 * s - tier * height * 0.22;
        const width = (4.6 - tier * 1.1) * s;
        ctx.fillStyle = tier % 2 ? "#356345" : "#264f39";
        ctx.beginPath();
        ctx.moveTo(px, base - height * 0.3);
        ctx.lineTo(px - width, base);
        ctx.lineTo(px + width, base);
        ctx.closePath();
        ctx.fill();
    }
    ctx.restore();
}

function drawFern(ctx, px, py, s, seed, turn, snow) {
    ctx.save();
    ctx.globalAlpha = Math.max(0.2, 1 - snow * 0.72);
    ctx.strokeStyle = mixHex("#3d7034", "#8b7134", turn);
    ctx.lineWidth = Math.max(0.7, 0.95 * s);
    ctx.lineCap = "round";
    for (let i = 0; i < 5; i++) {
        const angle = -Math.PI * 0.9 + i * Math.PI * 0.38 + seed * 0.5;
        const length = (5 + seed * 4 + (i % 2)) * s;
        const tipX = px + Math.cos(angle) * length;
        const tipY = py + 2 * s + Math.sin(angle) * length * 0.6;
        ctx.beginPath();
        ctx.moveTo(px, py + 2.5 * s);
        ctx.quadraticCurveTo(px + Math.cos(angle) * length * 0.48, py - length * 0.25, tipX, tipY);
        ctx.stroke();
        for (let j = 1; j < 4; j++) {
            const at = j / 4;
            const leafX = px + Math.cos(angle) * length * at;
            const leafY = py + 2 * s + Math.sin(angle) * length * at * 0.6 - length * 0.13;
            ctx.beginPath();
            ctx.moveTo(leafX, leafY);
            ctx.lineTo(leafX + Math.cos(angle - 0.9) * 1.2 * s, leafY + Math.sin(angle - 0.9) * 1.2 * s);
            ctx.stroke();
        }
    }
    ctx.restore();
}

function drawBramble(ctx, px, py, s, seed, turn, snow) {
    ctx.save();
    ctx.globalAlpha = Math.max(0.18, 1 - snow * 0.8);
    ctx.strokeStyle = mixHex("#5b4e38", "#8d6934", turn);
    ctx.lineWidth = Math.max(0.7, 0.9 * s);
    for (let i = 0; i < 3; i++) {
        const side = i % 2 === 0 ? -1 : 1;
        ctx.beginPath();
        ctx.moveTo(px, py + 4 * s);
        ctx.quadraticCurveTo(px + side * 3 * s, py + (1 + i) * s, px + side * (6 + seed * 3) * s, py - (2 + i) * s);
        ctx.stroke();
    }
    if (turn < 0.55 && snow < 0.5) {
        ctx.fillStyle = "rgba(130, 70, 80, 0.75)";
        for (let i = 0; i < 3; i++) {
            ctx.beginPath();
            ctx.arc(px + (i - 1) * 3 * s, py + (i % 2 ? -1 : 2) * s, 0.75 * s, 0, Math.PI * 2);
            ctx.fill();
        }
    }
    ctx.restore();
}

function drawMast(ctx, px, py, cellPx, stand, dayOfYear, climateKey) {
    const profile = stand?.forest ? forestPresentationProfileForStand(stand) : null;
    if (!profile) return;
    const season = seasonalState(dayOfYear, climateKey);
    if (season.snowCover > 0.4) return;
    // 1.2.23.1.253: mast follows the type's own fruit day, not one autumn
    // threshold. Oak acorns, beech mast, spruce cones and savanna pods each
    // ripen in their own window, and late-summer fruit is no longer invisible.
    const phenology = forestPhenologyAt(profile, dayOfYear);
    if (phenology.fruit < 0.08) return;
    const fruits = (stand.goods || []).filter(id => ["acorns", "beechnuts", "chestnuts", "berries", "spruce-cones", "fir-cones", "pine-cones", "juniper-berries", "blueberries", "lingonberries", "pods", "acacia-pods", "carob", "olives", "figs", "dates"].includes(id));
    if (!fruits.length) return;
    state.terrainForestMastPasses = (Number(state.terrainForestMastPasses) || 0) + 1;
    const s = cellPx / 48;
    const colors = { acorns: "#9b6a32", beechnuts: "#8b5c34", chestnuts: "#7d432b", berries: "#8f3e4a", "spruce-cones": "#6b4e34", "fir-cones": "#76543b", "pine-cones": "#9b6a32", "juniper-berries": "#5b476f", blueberries: "#4f527e", lingonberries: "#9a3e46", pods: "#8f7434", "acacia-pods": "#8f7434", carob: "#67452b", olives: "#555b34", figs: "#6d4a35", dates: "#8d4f2f" };
    const count = Math.max(2, Math.round(9 * phenology.fruit * (0.7 + profile.bloom.fruit * 0.3)));
    ctx.save();
    for (let i = 0; i < count; i++) {
        const id = fruits[i % fruits.length];
        const ox = px + ((i * 17) % 29 - 14) * s * 0.62;
        const oy = py + ((i * 11) % 17 - 7) * s * 0.5 + 3 * s;
        ctx.fillStyle = colors[id] || "#7d5a32";
        ctx.globalAlpha = 0.82;
        ctx.beginPath();
        ctx.ellipse(ox, oy, Math.max(1, 1.35 * s), Math.max(0.7, 0.9 * s), i * 0.4, 0, Math.PI * 2);
        ctx.fill();
        if (id !== "berries") {
            // A pale cup makes the mast read against brown autumn litter
            // instead of merging into it.
            ctx.fillStyle = "rgba(211, 180, 128, 0.8)";
            ctx.beginPath();
            ctx.ellipse(ox, oy - 0.35 * s, Math.max(0.7, 0.85 * s), Math.max(0.3, 0.4 * s), i * 0.4, 0, Math.PI * 2);
            ctx.fill();
        }
    }
    ctx.restore();
}

// Close forest floor: a second, deliberately dense pass over the same cached
// raster. The stand query already knows the soil, litter, moss, flowers and
// deadwood, so this adds the small things a player can inspect at ground study
// zoom without touching the simulation or drawing an unbounded per-frame pass.
function drawCloseForestFloor(ctx, px, py, cellPx, stand, s1, s2, s3, dayOfYear, climateKey, zoom) {
    if (!stand?.forest || zoom < 2.8) return;
    const season = seasonalState(dayOfYear, climateKey);
    if (season.snowCover >= 0.58) return;
    const s = cellPx / 48;
    const turn = season.foliageTurn;
    const floorSpecies = FOREST_SPECIES[stand.dominantSpecies];
    const regional = Array.isArray(stand.regionalRender?.palette) ? stand.regionalRender.palette : null;
    const palette = regional && regional.length >= 4
        ? regional
        : turn > 0.52
            ? ["#6b482b", "#955e32", "#b07a3c", "#5b432a", "#8d6b3e"]
            : ["#4b6236", "#6d713b", "#5b472d", "#7b5d36", "#456b3e"];
    const leafShape = floorSpecies?.leafShape || "lance";
    const vein = turn > 0.52 ? "rgba(50, 34, 19, 0.42)" : "rgba(34, 50, 28, 0.42)";
    ctx.save();
    ctx.lineCap = "round";
    ctx.lineJoin = "round";

    // Overlapping leaf litter. Species-shaped leaves are mixed with simple
    // oval flecks so the floor reads as a real drift rather than one repeated
    // leaf stamp. The pass is bounded to 14 marks per tile.
    for (let i = 0; i < 14; i++) {
        const angle = i * 2.399963 + s1 * 6.283 + (i % 3) * 0.51;
        const reach = cellPx * (0.12 + ((i * 37 + Math.floor(s2 * 97)) % 13) * 0.026);
        const x = px + Math.cos(angle) * reach;
        const y = py + 3.2 * s + Math.sin(angle) * reach * 0.48;
        const size = (1.7 + (i % 4) * 0.52) * s;
        ctx.globalAlpha = 0.58 + (i % 3) * 0.12;
        if (i % 5 === 0) {
            drawSpeciesLeaf(ctx, x, y, size, angle * 0.78, leafShape,
                palette[(i + Math.floor(s3 * 5)) % palette.length]);
        } else {
            ctx.fillStyle = palette[(i + Math.floor(s1 * 4)) % palette.length];
            ctx.beginPath();
            ctx.ellipse(x, y, size, size * 0.45, angle, 0, Math.PI * 2);
            ctx.fill();
            ctx.strokeStyle = vein;
            ctx.lineWidth = Math.max(0.35, 0.34 * s);
            ctx.beginPath();
            ctx.moveTo(x - Math.cos(angle) * size * 0.7, y - Math.sin(angle) * size * 0.7);
            ctx.lineTo(x + Math.cos(angle) * size * 0.7, y + Math.sin(angle) * size * 0.7);
            ctx.stroke();
        }
    }

    // Exposed twigs, root hairs and fine mycelium. These are the highest-
    // frequency strokes in the pass, which is what makes the ground stop
    // looking like an enlarged texture at 5x.
    ctx.strokeStyle = turn > 0.52 ? "#4d3520" : "#2f4326";
    ctx.globalAlpha = 0.56;
    ctx.lineWidth = Math.max(0.55, 0.62 * s);
    for (let i = 0; i < 5; i++) {
        const angle = i * 2.8 + s2 * 4.6;
        const x = px + Math.cos(angle) * cellPx * (0.12 + i * 0.045);
        const y = py + 2.4 * s + Math.sin(angle) * cellPx * 0.1;
        const length = (3.8 + (i % 3) * 2.1) * s;
        ctx.beginPath();
        ctx.moveTo(x - length * 0.5, y + length * 0.18);
        ctx.quadraticCurveTo(x, y - length * 0.28, x + length * 0.5, y - length * 0.05);
        ctx.stroke();
        if (i % 2 === 0) {
            ctx.beginPath();
            ctx.moveTo(x, y - length * 0.04);
            ctx.lineTo(x + length * 0.16, y - length * 0.34);
            ctx.stroke();
        }
    }
    ctx.globalAlpha = 0.22;
    ctx.strokeStyle = "#d7c9a1";
    ctx.lineWidth = Math.max(0.35, 0.32 * s);
    for (let i = 0; i < 3; i++) {
        const x = px + (i - 1) * cellPx * 0.23 + (s3 - 0.5) * 8 * s;
        const y = py + 3.8 * s + (i % 2) * 2.2 * s;
        ctx.beginPath();
        ctx.moveTo(x - 3.5 * s, y + 1.2 * s);
        ctx.quadraticCurveTo(x - 1.2 * s, y - 1.4 * s, x + 2.6 * s, y - 0.4 * s);
        ctx.quadraticCurveTo(x + 4.2 * s, y + 0.5 * s, x + 5.2 * s, y - 1.2 * s);
        ctx.stroke();
    }

    // Short blades and a few sedge stems break up the leaf carpet. They are
    // separate from the existing tuft pass so a flower-rich or fern-rich tile
    // still has ground cover under the larger motif.
    ctx.globalAlpha = 0.5;
    ctx.strokeStyle = turn > 0.55 ? "#8a743a" : "#466c38";
    ctx.lineWidth = Math.max(0.55, 0.58 * s);
    for (let i = 0; i < 9; i++) {
        const angle = i * 2.1 + s1 * 5.4;
        const x = px + Math.cos(angle) * cellPx * (0.14 + (i % 4) * 0.055);
        const y = py + 3.4 * s + Math.sin(angle) * cellPx * 0.16;
        const height = (2.6 + (i % 4) * 1.2) * s;
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.quadraticCurveTo(x + Math.cos(angle) * 1.3 * s, y - height * 0.6,
            x + Math.sin(angle) * 1.8 * s, y - height);
        ctx.stroke();
    }

    // Small stones with a lit top face and a dark under-edge. Three is enough
    // to read as mineral soil without turning every tile into a scree field.
    for (let i = 0; i < 3; i++) {
        const x = px + ((i * 31 + Math.floor(s2 * 71)) % 37 - 18) * s * 0.42;
        const y = py + ((i * 19 + Math.floor(s3 * 53)) % 21 - 10) * s * 0.36 + 3.4 * s;
        const size = (0.8 + (i % 2) * 0.35) * s;
        ctx.globalAlpha = 0.66;
        ctx.fillStyle = i === 1 ? "#a99b81" : "#887c68";
        ctx.beginPath();
        ctx.ellipse(x, y, size, size * 0.54, i * 0.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = "rgba(222, 211, 181, 0.5)";
        ctx.beginPath();
        ctx.ellipse(x - size * 0.2, y - size * 0.16, size * 0.52, size * 0.22, i * 0.5, 0, Math.PI * 2);
        ctx.fill();
    }

    // Fine tooth: tiny leaf fragments, grit and dry-brush fibres fill the gaps
    // between the larger motifs. This is the layer that gives the close ground
    // a drawn surface instead of leaving the enlarged shader wash visible.
    if (zoom >= 3.4) {
        for (let i = 0; i < 64; i++) {
            const angle = i * 2.17 + s1 * 4.3;
            const x = px + Math.cos(angle) * cellPx * (0.08 + ((i * 13) % 41) / 100);
            const y = py + 3.4 * s + Math.sin(angle) * cellPx * (0.06 + ((i * 7) % 29) / 100);
            const size = (0.18 + (i % 4) * 0.16) * s;
            ctx.globalAlpha = 0.24 + (i % 3) * 0.1;
            ctx.fillStyle = i % 5 === 0 ? "#bba77a" : i % 5 === 1 ? "#4c3d28" : palette[i % palette.length];
            ctx.beginPath();
            ctx.ellipse(x, y, size * 1.8, size * 0.7, angle, 0, Math.PI * 2);
            ctx.fill();
        }
        ctx.globalAlpha = 0.28;
        ctx.strokeStyle = turn > 0.52 ? "#6b4e2d" : "#49643a";
        ctx.lineWidth = Math.max(0.45, 0.38 * s);
        for (let i = 0; i < 20; i++) {
            const angle = i * 2.63 + s2 * 5.1;
            const x = px + Math.cos(angle) * cellPx * (0.1 + (i % 5) * 0.055);
            const y = py + 4.1 * s + Math.sin(angle) * cellPx * 0.2;
            ctx.beginPath();
            ctx.moveTo(x - Math.cos(angle) * 2.2 * s, y);
            ctx.lineTo(x + Math.cos(angle) * (1.2 + (i % 4) * 0.5) * s, y + Math.sin(angle) * 0.8 * s);
            ctx.stroke();
        }
    }

    // Ground-study tooth. The 3.4× pass gives the floor a drawn surface; at
    // 5.4× and 7.4× the same world distances cover several times more screen
    // pixels, so a second, finer pass keeps the wash from reading as a blur.
    // It is bounded to this already-visible close tile and cached with the
    // decoration raster, never run on the simulation tick or per map tile.
    if (zoom >= 4.6) {
        ctx.globalAlpha = 0.30 + 0.05 * s3;
        for (let i = 0; i < 48; i++) {
            const angle = i * 2.399963 + s1 * 7.1 + (i % 3) * 0.37;
            const reach = cellPx * (0.055 + ((i * 29) % 47) / 420);
            const x = px + Math.cos(angle) * reach;
            const y = py + 3.8 * s + Math.sin(angle) * reach * 0.54;
            const size = (0.42 + (i % 4) * 0.15) * s;
            ctx.fillStyle = i % 6 === 0 ? "#b7a172" : i % 3 === 0 ? "#59412a" : palette[(i + 2) % palette.length];
            ctx.beginPath();
            ctx.ellipse(x, y, size * (1.4 + (i % 3) * 0.4), size * 0.56, angle, 0, Math.PI * 2);
            ctx.fill();
        }
        ctx.globalAlpha = 0.26;
        ctx.strokeStyle = turn > 0.52 ? "#6b4b2c" : "#3d5a31";
        ctx.lineWidth = Math.max(0.38, 0.34 * s);
        for (let i = 0; i < 22; i++) {
            const angle = i * 2.73 + s2 * 6.2;
            const reach = cellPx * (0.08 + (i % 5) * 0.045);
            const x = px + Math.cos(angle) * reach;
            const y = py + 4.25 * s + Math.sin(angle) * reach * 0.42;
            const length = (1.4 + (i % 4) * 0.9) * s;
            ctx.beginPath();
            ctx.moveTo(x - Math.cos(angle) * length * 0.45, y);
            ctx.quadraticCurveTo(x, y - length * 0.35, x + Math.cos(angle) * length * 0.55, y - length * 0.08);
            ctx.stroke();
        }
        // A handful of seed heads and dry grass blades sit above the litter so
        // the near-field has depth as well as texture.
        for (let i = 0; i < 9; i++) {
            const x = px + ((i * 23 + Math.floor(s2 * 67)) % 43 - 21) * s * 0.38;
            const y = py + 4.4 * s + ((i * 17) % 13 - 6) * s * 0.3;
            const height = (2.2 + (i % 3) * 1.2) * s;
            ctx.strokeStyle = turn > 0.52 ? "#a58a48" : "#638449";
            ctx.globalAlpha = 0.42;
            ctx.beginPath();
            ctx.moveTo(x, y);
            ctx.quadraticCurveTo(x + Math.sin(i + s1) * 0.9 * s, y - height * 0.55,
                x + Math.sin(i * 1.7 + s2) * 1.4 * s, y - height);
            ctx.stroke();
            if (i % 3 === 0) {
                ctx.fillStyle = turn > 0.52 ? "#d2b76a" : "#b8b46d";
                ctx.globalAlpha = 0.52;
                ctx.beginPath();
                ctx.ellipse(x + Math.sin(i * 1.7 + s2) * 1.4 * s, y - height, 0.62 * s, 1.15 * s, 0.15, 0, Math.PI * 2);
                ctx.fill();
            }
        }
    }

    // Moss rosettes, lichen crust and a rare close mushroom cluster.
    if ((stand.ground?.moss || 0) > 0.12) {
        drawMossPatch(ctx, px + (s1 - 0.5) * cellPx * 0.28, py + 4.2 * s,
            cellPx * 0.46, stand, s3, climateKey, dayOfYear);
    }
    if ((stand.ground?.mushrooms || 0) > 0.1 && s2 > 0.24) {
        drawMushroomCluster(ctx, px + (s2 - 0.5) * cellPx * 0.36, py + 4.3 * s,
            s * 0.95, s3, season.snowCover);
    }
    if (flowerBloom(dayOfYear, climateKey) > 0.15 && (stand.ground?.flowers || 0) > 0.1) {
        for (let i = 0; i < 2; i++) {
            drawFlower(ctx, px + (s3 - 0.5) * cellPx * 0.3 + (i - 0.5) * 5 * s,
                py + 4.5 * s + i * 2.4 * s, cellPx * 0.62, s1 + i * 0.19, dayOfYear, climateKey);
        }
    }
    ctx.restore();
}

// The map's forest economy is a visual layer, not a second data source: the
// same FOREST_GOODS records that the inspector and gather action read become
// small hand-drawn ground marks. Wood is already the tree itself, so the icons
// focus on the gathered, mast, medicine and specialty goods.
function forestGoodKind(good) {
    const id = String(good?.id || "");
    const category = String(good?.category || "");
    if (category === "wood" || /timber|logs?$|firewood|charcoal/.test(id)) return "log";
    if (/mushroom|truffle|porcini|chanterelle|fungus/.test(id)) return "mushroom";
    if (id === "lichen" || /lichen/.test(id)) return "lichen";
    if (category === "mast" || /^(acorns|beechnuts|chestnuts|hazelnuts|hornbeam-seeds|.*-cones)$/.test(id)) return "mast";
    if (/berr|sloe|rosehip|cherry|apple|pear|plum|hip$/.test(id)) return "berry";
    if (/honey|beeswax|wax$/.test(id)) return "honey";
    if (/resin|amber|pitch|tar$/.test(id)) return "resin";
    if (category === "hunt" || /game|venison|meat|hide|pelt/.test(id)) return "game";
    if (/fish|shell|mussel|oyster|crab|lobster/.test(id)) return "fish";
    if (category === "medicine" || /herb|flower|blossom|garlic|sorrel|medicinal|orchid|tea$/.test(id)) return "herb";
    if (category === "fibre" || /fibre|fiber|withy|rattan|reed|straw|grass/.test(id)) return "fibre";
    return "leaf";
}

function drawGoodIcon(ctx, kind, x, y, size, seed, good) {
    ctx.save();
    ctx.translate(x, y);
    const tilt = (seed - 0.5) * 0.5;
    ctx.rotate(tilt);
    ctx.fillStyle = "rgba(24, 20, 12, 0.22)";
    ctx.beginPath();
    ctx.ellipse(0, size * 0.48, size * 0.5, size * 0.14, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.lineJoin = "round";
    ctx.lineCap = "round";
    if (kind === "log") {
        ctx.fillStyle = "#6b4a2c";
        ctx.fillRect(-size * 0.56, -size * 0.2, size * 1.12, size * 0.4);
        ctx.fillStyle = "#9a7448";
        ctx.beginPath();
        ctx.ellipse(-size * 0.54, 0, size * 0.16, size * 0.2, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = "#5a3d24";
        ctx.lineWidth = Math.max(0.5, size * 0.055);
        ctx.beginPath();
        ctx.ellipse(-size * 0.54, 0, size * 0.09, size * 0.12, 0, 0, Math.PI * 2);
        ctx.stroke();
        ctx.fillStyle = "#7f5c37";
        ctx.fillRect(-size * 0.28, size * 0.2, size * 1.02, size * 0.32);
        ctx.fillStyle = "#a57c4d";
        ctx.beginPath();
        ctx.ellipse(-size * 0.29, size * 0.36, size * 0.12, size * 0.15, 0, 0, Math.PI * 2);
        ctx.fill();
    } else if (kind === "mushroom") {
        ctx.fillStyle = "#d8c7a6";
        ctx.fillRect(-size * 0.2, -size * 0.04, size * 0.4, size * 0.5);
        ctx.fillStyle = seed > 0.5 ? "#a34f38" : "#8c5b3d";
        ctx.beginPath();
        ctx.ellipse(0, -size * 0.08, size * 0.58, size * 0.3, 0, Math.PI, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = "#e1cba8";
        ctx.lineWidth = Math.max(0.45, size * 0.045);
        ctx.beginPath();
        ctx.moveTo(-size * 0.4, -size * 0.07);
        ctx.lineTo(size * 0.4, -size * 0.07);
        ctx.stroke();
        ctx.fillStyle = "rgba(243, 231, 207, 0.82)";
        for (let i = 0; i < 3; i++) {
            ctx.beginPath();
            ctx.arc((i - 1) * size * 0.22, -size * 0.2, size * 0.045, 0, Math.PI * 2);
            ctx.fill();
        }
    } else if (kind === "mast") {
        if (/cone/.test(String(good?.id || ""))) {
            ctx.fillStyle = "#765235";
            ctx.beginPath();
            ctx.moveTo(0, -size * 0.6);
            ctx.lineTo(size * 0.38, size * 0.45);
            ctx.lineTo(-size * 0.38, size * 0.45);
            ctx.closePath();
            ctx.fill();
            ctx.strokeStyle = "#4f3622";
            ctx.lineWidth = Math.max(0.4, size * 0.04);
            for (let i = 0; i < 3; i++) {
                ctx.beginPath();
                ctx.moveTo(-size * 0.27, -size * 0.18 + i * size * 0.2);
                ctx.lineTo(size * 0.27, -size * 0.15 + i * size * 0.2);
                ctx.stroke();
            }
        } else {
            ctx.fillStyle = "#9a6a35";
            ctx.beginPath();
            ctx.ellipse(0, size * 0.1, size * 0.3, size * 0.4, 0, 0, Math.PI * 2);
            ctx.fill();
            ctx.fillStyle = "#684326";
            ctx.beginPath();
            ctx.ellipse(0, -size * 0.22, size * 0.4, size * 0.18, 0, Math.PI, Math.PI * 2);
            ctx.fill();
            ctx.strokeStyle = "#4e321d";
            ctx.lineWidth = Math.max(0.4, size * 0.045);
            ctx.beginPath();
            ctx.moveTo(0, -size * 0.35);
            ctx.lineTo(0, -size * 0.52);
            ctx.stroke();
        }
    } else if (kind === "berry") {
        ctx.fillStyle = seed > 0.5 ? "#8f3f4a" : "#5a4c78";
        for (let i = 0; i < 4; i++) {
            ctx.beginPath();
            ctx.arc((i % 2 ? 0.22 : -0.16) * size, (i < 2 ? -0.08 : 0.28) * size, size * 0.21, 0, Math.PI * 2);
            ctx.fill();
        }
        ctx.strokeStyle = "#536b3e";
        ctx.lineWidth = Math.max(0.45, size * 0.05);
        ctx.beginPath();
        ctx.moveTo(0, -size * 0.1);
        ctx.lineTo(size * 0.1, -size * 0.5);
        ctx.stroke();
        ctx.fillStyle = "#6f8c4e";
        ctx.beginPath();
        ctx.ellipse(size * 0.22, -size * 0.4, size * 0.2, size * 0.09, -0.4, 0, Math.PI * 2);
        ctx.fill();
    } else if (kind === "honey") {
        ctx.fillStyle = "#c79035";
        ctx.beginPath();
        for (let i = 0; i < 6; i++) {
            const a = Math.PI / 6 + i * Math.PI / 3;
            const px = Math.cos(a) * size * 0.52;
            const py = Math.sin(a) * size * 0.52;
            if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
        }
        ctx.closePath();
        ctx.fill();
        ctx.strokeStyle = "#f1d391";
        ctx.lineWidth = Math.max(0.45, size * 0.05);
        ctx.beginPath();
        ctx.moveTo(-size * 0.25, -size * 0.2);
        ctx.lineTo(-size * 0.25, size * 0.25);
        ctx.moveTo(size * 0.25, -size * 0.2);
        ctx.lineTo(size * 0.25, size * 0.25);
        ctx.stroke();
    } else if (kind === "resin") {
        ctx.fillStyle = "#c48b2e";
        ctx.beginPath();
        ctx.moveTo(0, -size * 0.52);
        ctx.bezierCurveTo(size * 0.38, -size * 0.1, size * 0.42, size * 0.3, 0, size * 0.48);
        ctx.bezierCurveTo(-size * 0.42, size * 0.3, -size * 0.38, -size * 0.1, 0, -size * 0.52);
        ctx.fill();
        ctx.fillStyle = "rgba(255, 235, 172, 0.72)";
        ctx.beginPath();
        ctx.ellipse(-size * 0.13, -size * 0.1, size * 0.08, size * 0.18, -0.35, 0, Math.PI * 2);
        ctx.fill();
    } else if (kind === "game") {
        ctx.strokeStyle = "#755336";
        ctx.lineWidth = Math.max(0.6, size * 0.075);
        ctx.beginPath();
        ctx.moveTo(-size * 0.3, size * 0.4);
        ctx.lineTo(-size * 0.3, -size * 0.1);
        ctx.lineTo(-size * 0.55, -size * 0.5);
        ctx.moveTo(-size * 0.3, -size * 0.1);
        ctx.lineTo(0, -size * 0.55);
        ctx.moveTo(-size * 0.3, -size * 0.1);
        ctx.lineTo(size * 0.3, -size * 0.42);
        ctx.stroke();
        ctx.fillStyle = "#8e6a45";
        ctx.beginPath();
        ctx.ellipse(0, size * 0.18, size * 0.34, size * 0.2, 0, 0, Math.PI * 2);
        ctx.fill();
    } else if (kind === "fish") {
        ctx.fillStyle = "#78949a";
        ctx.beginPath();
        ctx.ellipse(-size * 0.05, 0, size * 0.44, size * 0.2, 0.1, 0, Math.PI * 2);
        ctx.fill();
        ctx.beginPath();
        ctx.moveTo(size * 0.3, 0);
        ctx.lineTo(size * 0.58, -size * 0.22);
        ctx.lineTo(size * 0.58, size * 0.22);
        ctx.closePath();
        ctx.fill();
        ctx.fillStyle = "#202c2c";
        ctx.beginPath();
        ctx.arc(-size * 0.3, -size * 0.04, size * 0.035, 0, Math.PI * 2);
        ctx.fill();
    } else if (kind === "fibre" || kind === "lichen") {
        ctx.strokeStyle = kind === "lichen" ? "#a9b18d" : "#b29b62";
        ctx.lineWidth = Math.max(0.5, size * 0.055);
        for (let i = 0; i < 4; i++) {
            ctx.beginPath();
            ctx.moveTo((i - 1.5) * size * 0.13, size * 0.44);
            ctx.quadraticCurveTo((i - 1.5) * size * 0.18, 0, (i - 1.5) * size * 0.3, -size * 0.48);
            ctx.stroke();
        }
        ctx.fillStyle = "#74552f";
        ctx.fillRect(-size * 0.3, size * 0.1, size * 0.6, size * 0.12);
    } else if (kind === "herb") {
        ctx.strokeStyle = "#506d3d";
        ctx.lineWidth = Math.max(0.5, size * 0.055);
        ctx.beginPath();
        ctx.moveTo(0, size * 0.45);
        ctx.quadraticCurveTo(size * 0.08, 0, size * 0.02, -size * 0.46);
        ctx.stroke();
        ctx.fillStyle = "#6e8d4e";
        for (let i = 0; i < 3; i++) {
            ctx.beginPath();
            ctx.ellipse((i % 2 ? 1 : -1) * size * 0.18, -size * 0.08 + i * size * 0.18,
                size * 0.2, size * 0.08, (i % 2 ? -0.5 : 0.5), 0, Math.PI * 2);
            ctx.fill();
        }
        ctx.fillStyle = seed > 0.5 ? "#d6b95e" : "#d9d6b3";
        for (let i = 0; i < 4; i++) {
            ctx.beginPath();
            ctx.arc(Math.cos(i * Math.PI / 2) * size * 0.1, -size * 0.48 + Math.sin(i * Math.PI / 2) * size * 0.1,
                size * 0.075, 0, Math.PI * 2);
            ctx.fill();
        }
    } else {
        ctx.fillStyle = seed > 0.5 ? "#738a4e" : "#8b7544";
        ctx.beginPath();
        ctx.ellipse(0, 0, size * 0.28, size * 0.5, 0.3, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = "rgba(40, 45, 25, 0.55)";
        ctx.lineWidth = Math.max(0.4, size * 0.04);
        ctx.beginPath();
        ctx.moveTo(0, -size * 0.38);
        ctx.lineTo(0, size * 0.48);
        ctx.stroke();
    }
    ctx.restore();
}

function drawGoodLabel(ctx, text, x, y, maxWidth, size) {
    const label = String(text || "").toUpperCase();
    if (!label) return;
    const fontSize = Math.max(8, Math.min(12, size * 0.72));
    ctx.save();
    ctx.font = `700 ${fontSize}px Georgia, "Times New Roman", serif`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    const width = Math.min(maxWidth, ctx.measureText(label).width + fontSize * 0.8);
    const height = fontSize + 5;
    ctx.globalAlpha = 0.92;
    ctx.fillStyle = "#f2e7c9";
    ctx.strokeStyle = "#8f7446";
    ctx.lineWidth = 1;
    ctx.fillRect(x - width / 2, y, width, height);
    ctx.strokeRect(x - width / 2, y, width, height);
    ctx.fillStyle = "#3c3325";
    ctx.fillText(label, x, y + height / 2 + 0.2);
    ctx.restore();
}

function drawForestGoods(ctx, px, py, cellPx, stand, dayOfYear, climateKey, s1, s2, s3, zoom) {
    if (!stand?.forest || zoom < 2.8) return;
    const goods = forestGoodsFor(stand, dayOfYear, climateKey)
        .filter(good => good.category !== "wood" && good.abundance > 0.2)
        .slice(0, zoom >= 4.7 ? 4 : 3);
    if (!goods.length) return;
    const iconSize = Math.max(3, Math.min(18, cellPx * 0.075));
    // Positions stay in the lower half of the tile, away from the trunk and
    // crown, and are stable because they are derived from the stand's own
    // deterministic rolls rather than from the current frame.
    const spots = [
        { x: -0.28, y: 0.18, r: -0.22 },
        { x: 0.25, y: 0.28, r: 0.28 },
        { x: -0.12, y: -0.24, r: 0.16 },
        { x: 0.31, y: -0.12, r: -0.34 },
    ];
    for (let i = 0; i < goods.length; i++) {
        const good = goods[i];
        const spot = spots[i % spots.length];
        const jitterX = Math.sin(i * 7.1 + s2 * 5.3) * 0.04;
        const jitterY = Math.cos(i * 5.7 + s3 * 4.9) * 0.03;
        const x = px + (spot.x + jitterX) * cellPx;
        const y = py + (spot.y + jitterY) * cellPx;
        drawGoodIcon(ctx, forestGoodKind(good), x, y, iconSize, (s2 + i * 0.23) % 1, good);
        if (i === 0 && zoom >= 4.7 && s1 > 0.28) {
            drawGoodLabel(ctx, good.label, x, y + iconSize * 0.72, cellPx * 0.48, iconSize);
        }
    }
}

function drawAntTrail(ctx, px, py, cellPx, seed) {
    const s = cellPx / 48;
    const x0 = px - cellPx * 0.34;
    const y0 = py + cellPx * 0.24;
    const x1 = px + cellPx * 0.33;
    const y1 = py + cellPx * 0.13;
    ctx.save();
    ctx.strokeStyle = "rgba(91, 56, 33, 0.42)";
    ctx.lineWidth = Math.max(0.6, 0.55 * s);
    ctx.setLineDash([Math.max(1.2, 0.8 * s), Math.max(1.8, 1.2 * s)]);
    ctx.beginPath();
    ctx.moveTo(x0, y0);
    ctx.quadraticCurveTo(px - cellPx * 0.06, py + cellPx * 0.32, x1, y1);
    ctx.stroke();
    ctx.setLineDash([]);
    // A small excavated mound at the trail head gives the ants a reason to be
    // on this tile and makes the colony legible without a UI marker.
    ctx.fillStyle = "#6b4a2e";
    ctx.globalAlpha = 0.72;
    ctx.beginPath();
    ctx.ellipse(x0 - cellPx * 0.06, y0 + cellPx * 0.025, 2.6 * s, 1.25 * s, 0.1, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "#2f2115";
    for (let i = 0; i < 3; i++) {
        ctx.beginPath();
        ctx.arc(x0 - cellPx * 0.06 + (i - 1) * 1.5 * s, y0 + cellPx * 0.018 + (i % 2) * 0.7 * s,
            Math.max(0.5, 0.28 * s), 0, Math.PI * 2);
        ctx.fill();
    }
    for (let i = 0; i < 5; i++) {
        const t = (i + 0.5) / 5;
        const x = x0 + (x1 - x0) * t + Math.sin(t * Math.PI + seed * 4) * cellPx * 0.035;
        const y = y0 + (y1 - y0) * t + Math.cos(t * Math.PI) * cellPx * 0.025;
        drawMicroFauna(ctx, { id: "ant", count: 1 }, x, y, s * 0.9, 4.8);
    }
    ctx.restore();
}

function drawCloseInsects(ctx, px, py, cellPx, stand, dayOfYear, climateKey, seed, zoom, tileX, tileY) {
    if (!stand?.forest || zoom < 3.0) return;
    const saved = forestInsectAt(tileX, tileY);
    const simulatedIds = new Set(saved.map(entry => entry.id));
    const fallback = forestMicrofaunaAt(stand, dayOfYear, climateKey, seed)
        .filter(entry => !simulatedIds.has(entry.id));
    // Butterflies and bees are habitat marks rather than saved colonies. A
    // close study still needs to show them when the stand's flowering edge
    // selects one, even if the deadwood/insect population table has no row.
    const habitat = forestFaunaFor(stand, dayOfYear, climateKey, seed)
        .filter(entry => entry.group === "insect" && !simulatedIds.has(entry.id)
            && !fallback.some(other => other.id === entry.id))
        .map(entry => ({ ...entry, count: 1 }));
    const entries = [...saved.slice(0, 3), ...fallback.slice(0, 2), ...habitat.slice(0, 2)];
    if (!entries.length) return;
    if (saved.some(entry => entry.id === "ant")) {
        drawAntTrail(ctx, px, py, cellPx, seed);
    }
    const s = cellPx / 56;
    for (let entryIndex = 0; entryIndex < entries.length; entryIndex++) {
        const entry = entries[entryIndex];
        const count = Math.max(1, Math.min(3,
            Math.round(Number(entry.count ?? (Number(entry.population) || 0.6) * 2) || 1)));
        for (let i = 0; i < count; i++) {
            const phase = seed * 7 + entryIndex * 9 + i * 2.7;
            const x = px + Math.sin(phase * 3.1) * cellPx * 0.28 + (i - (count - 1) / 2) * cellPx * 0.1;
            const y = py + 4.1 * s + Math.cos(phase * 2.3) * cellPx * 0.16 + (i % 2) * 1.3 * s;
            drawMicroFauna(ctx, entry, x, y, s, zoom);
        }
    }
}

function drawMushroomCluster(ctx, px, py, s, seed, snow) {
    if (snow > 0.6) return;
    ctx.save();
    ctx.globalAlpha = 0.9;
    for (let i = 0; i < 3; i++) {
        const ox = (i - 1) * 2.2 * s + (seed - 0.5) * 2 * s;
        const oy = (i % 2 === 0 ? 0.3 : 1.5) * s;
        ctx.fillStyle = i === 1 ? "#d7cdb9" : "#c9b99d";
        ctx.fillRect(px + ox - 0.35 * s, py + oy, 0.7 * s, 2.2 * s);
        ctx.fillStyle = i === 1 ? "#a04f37" : "#8d5a37";
        ctx.beginPath();
        ctx.ellipse(px + ox, py + oy, (1.4 + (i % 2) * 0.3) * s, 0.7 * s, 0.1, 0, Math.PI);
        ctx.fill();
    }
    ctx.restore();
}

function drawNest(ctx, px, py, s, seed) {
    ctx.save();
    // A twig basket needs a solid warm fill to separate from the leaf mass; a
    // bare outline disappeared against both summer green and autumn brown.
    ctx.fillStyle = "rgba(122, 88, 51, 0.94)";
    ctx.beginPath();
    ctx.ellipse(px, py, 2.4 * s, 1.4 * s, -0.2, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = "rgba(52, 36, 21, 0.95)";
    ctx.lineWidth = Math.max(0.7, 0.8 * s);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(px - 2.4 * s, py + 0.2 * s);
    ctx.lineTo(px + (seed - 0.5) * 3 * s, py - 1.8 * s);
    ctx.moveTo(px + 1.8 * s, py + 0.5 * s);
    ctx.lineTo(px - 1.2 * s, py - 1.4 * s);
    ctx.stroke();
    ctx.restore();
}

function drawRoots(ctx, px, py, s, seed) {
    ctx.save();
    ctx.strokeStyle = "rgba(83, 60, 39, 0.8)";
    ctx.lineWidth = Math.max(0.8, 1.1 * s);
    ctx.lineCap = "round";
    for (let i = 0; i < 3; i++) {
        const side = i % 2 === 0 ? -1 : 1;
        ctx.beginPath();
        ctx.moveTo(px, py + 2 * s);
        ctx.quadraticCurveTo(px + side * (2 + i) * s, py + 4 * s, px + side * (6 + seed * 3) * s, py + (1 + i) * s);
        ctx.stroke();
    }
    ctx.restore();
}

function drawStump(ctx, px, py, s, seed, burned) {
    const trunk = burned ? "#3e352c" : "#6d5136";
    ctx.fillStyle = trunk;
    ctx.beginPath();
    ctx.moveTo(px - 3.2 * s, py + 4 * s);
    ctx.lineTo(px - 2.4 * s, py - 1.5 * s);
    ctx.quadraticCurveTo(px, py - 2.8 * s, px + 2.4 * s, py - 1.5 * s);
    ctx.lineTo(px + 3.2 * s, py + 4 * s);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = burned ? "#5b4b3d" : "#9b7a54";
    ctx.beginPath();
    ctx.ellipse(px, py - 1.8 * s, 2.5 * s, 0.9 * s, 0, 0, Math.PI * 2);
    ctx.fill();
    if (seed > 0.55 && !burned) drawMushroomCluster(ctx, px + 2.6 * s, py + 1.4 * s, s * 0.8, seed, 0);
}

function drawFallenLog(ctx, px, py, cellPx, stand, roll, seed, dayOfYear, climateKey) {
    const s = cellPx / 48;
    const season = seasonalState(dayOfYear, climateKey);
    const angle = -0.35 + roll * 0.75;
    const length = (10 + seed * 8) * s;
    ctx.save();
    ctx.translate(px, py + 4 * s);
    ctx.rotate(angle);
    ctx.fillStyle = "rgba(67, 48, 31, 0.9)";
    ctx.beginPath();
    ctx.roundRect(-length * 0.5, -1.7 * s, length, 3.4 * s, 1.7 * s);
    ctx.fill();
    ctx.strokeStyle = "rgba(143, 105, 68, 0.65)";
    ctx.lineWidth = Math.max(0.6, 0.8 * s);
    ctx.beginPath();
    ctx.moveTo(-length * 0.42, -0.6 * s);
    ctx.lineTo(length * 0.42, -0.4 * s);
    ctx.stroke();
    // A torn root plate is the signature of a windthrown giant.
    if (stand.disturbance === 'windthrow') {
        ctx.strokeStyle = "rgba(88, 64, 41, 0.9)";
        for (let i = 0; i < 4; i++) {
            ctx.beginPath();
            ctx.moveTo(length * 0.48, 0);
            ctx.lineTo(length * (0.58 + i * 0.05), (i - 1.5) * 2.2 * s);
            ctx.stroke();
        }
    }
    if (stand.ground.moss > 0.3 && season.snowCover < 0.5) {
        ctx.fillStyle = "rgba(74, 107, 55, 0.55)";
        ctx.beginPath();
        ctx.ellipse(-length * 0.1, -1.2 * s, length * 0.3, 1.1 * s, 0, 0, Math.PI * 2);
        ctx.fill();
    }
    ctx.restore();
    // A torn root plate at the uprooted end. Windthrow exposes the whole disc;
    // other woods show it on their oldest, largest stems.
    const profile = stand?.forest ? forestPresentationProfileForStand(stand) : null;
    if (seed > 0.58 && (profile ? profile.rootPlate : 0.3) > 0.22) {
        drawRootPlate(ctx,
            px + Math.cos(angle) * length * 0.52,
            py + 4 * s + Math.sin(angle) * length * 0.52,
            s * 0.9, seed);
    }
}

function drawSnag(ctx, px, py, s, sway, seed, burned) {
    const bark = burned ? "#40372d" : "#76634d";
    const height = (10 + seed * 8) * s;
    ctx.save();
    ctx.strokeStyle = bark;
    ctx.lineWidth = Math.max(1.4, 2.4 * s);
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.moveTo(px, py + 7 * s);
    ctx.lineTo(px + sway * 0.4, py - height);
    ctx.stroke();
    ctx.lineWidth = Math.max(0.8, 1.1 * s);
    for (let i = 0; i < 4; i++) {
        const side = i % 2 === 0 ? -1 : 1;
        const y = py - height * (0.35 + i * 0.13);
        ctx.beginPath();
        ctx.moveTo(px + sway * 0.2, y);
        ctx.lineTo(px + side * (3 + (i % 2) * 2) * s, y - (2 + i) * s);
        ctx.stroke();
    }
    // Broken crown: a jagged top rather than a clean pole.
    ctx.lineWidth = Math.max(1.2, 1.8 * s);
    ctx.beginPath();
    ctx.moveTo(px + sway * 0.4, py - height);
    ctx.lineTo(px + sway * 0.4 - 2.6 * s, py - height - 2.2 * s);
    ctx.lineTo(px + sway * 0.4 + 1.4 * s, py - height - 3.4 * s);
    ctx.stroke();
    ctx.restore();
    if (!burned && seed > 0.4) drawMushroomCluster(ctx, px + 2.8 * s, py + 1.5 * s, s * 0.75, seed, 0);
}

function drawSapling(ctx, px, py, s, seed, turn, snow, ageScale = 1) {
    if (snow > 0.72) return;
    ctx.save();
    ctx.strokeStyle = "#6b5238";
    ctx.lineWidth = Math.max(0.6, 0.8 * s);
    ctx.beginPath();
    ctx.moveTo(px, py + 3 * s);
    ctx.lineTo(px + (seed - 0.5) * 2 * s, py - 6 * s * ageScale);
    ctx.stroke();
    ctx.fillStyle = mixHex("#5f963d", "#b28a39", turn);
    ctx.globalAlpha = 0.85;
    for (let i = 0; i < 4; i++) {
        const side = i % 2 === 0 ? -1 : 1;
        ctx.beginPath();
        ctx.ellipse(px + side * (1.7 + (i % 2)) * s, py - (2 + i * 1.4) * s * ageScale,
            1.5 * s, 0.8 * s, side * 0.4, 0, Math.PI * 2);
        ctx.fill();
    }
    ctx.restore();
}

function drawDeerTrail(ctx, px, py, cellPx, stand, seed) {
    const s = cellPx / 48;
    ctx.save();
    ctx.globalAlpha = 0.34;
    ctx.fillStyle = "#7c6a4c";
    ctx.beginPath();
    ctx.ellipse(px, py + 2.5 * s, (8 + seed * 5) * s, (1.2 + seed) * s, -0.25, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "rgba(63, 49, 33, 0.62)";
    for (let i = 0; i < 4; i++) {
        ctx.beginPath();
        ctx.ellipse(px + (i - 1.5) * 4 * s, py + 2.5 * s + (i % 2) * 1.2 * s, 0.7 * s, 0.4 * s, 0.2, 0, Math.PI * 2);
        ctx.fill();
    }
    ctx.restore();
}

function drawForestMist(ctx, px, py, cellPx, stand, seed, tick, strength = 1) {
    const s = cellPx / 48;
    if (strength <= 0.02) return;
    const profile = stand?.forest ? forestPresentationProfileForStand(stand) : null;
    // Mist hangs in the trunk layer while the crown roof moves at its own
    // depth. Reduced motion freezes the bank in place, not merely its alpha.
    const depth = forestLayerOffset(state.camera?.x, state.camera?.y, cellPx, profile, 'trunk', 0.014);
    const motion = forestMotionScale();
    const drift = Math.sin((motion > 0.3 ? tick : 0) * 0.006 + seed * 9) * 4 * s;
    px += depth.x;
    py += depth.y;
    state.terrainForestMistPasses = (Number(state.terrainForestMistPasses) || 0) + 1;
    const close = cellPx > 68;
    // Dense stands trap more vapour. Visibility is a derived stand property,
    // so mist and the canopy-light pass agree about which woods are closed.
    const visibility = Math.max(0.15, Math.min(1, Number(stand.visibility) || 0.7));
    const veil = 1 + (1 - visibility) * 0.7;
    // Nine fog behaviours: coastal veil, valley mist, ground fog, river steam,
    // canopy breath, dry haze, dust, wood mist and ash fall. The profile owns
    // the colour, how high the bank rises and how far it spreads sideways.
    const fog = profile?.fog;
    const [fr, fg, fb] = rgbTriplet(fog?.color || "#dce6df");
    const fogColor = alpha => `rgba(${fr}, ${fg}, ${fb}, ${alpha})`;
    const rise = Number(fog?.rise) || 0.28;
    const spread = Number(fog?.spread) || 1;
    ctx.save();
    if (close) {
        // Three overlapping puffs form a soft bank below the canopy. A single
        // large pool either left a pale ring around the crown or, when
        // feathered with a transform, read as a rectangular wash. Small
        // overlapping radial puffs have no hard edge in either axis.
        const alpha = (0.05 + stand.canopy * 0.022) * strength * veil;
        for (let i = 0; i < 3; i++) {
            const ox = (i - 1) * cellPx * 0.34 * spread + drift + (seed - 0.5) * cellPx * 0.12;
            const oy = py + (6 + rise * 18 + i * 2) * s;
            const radius = cellPx * (0.34 + (i % 2) * 0.08) * spread;
            ctx.save();
            ctx.translate(px + ox, oy);
            ctx.scale(1, 0.22 + rise * 0.18);
            const gradient = ctx.createRadialGradient(0, 0, 0, 0, 0, radius);
            gradient.addColorStop(0, fogColor(alpha));
            gradient.addColorStop(0.5, fogColor(alpha * 0.55));
            gradient.addColorStop(1, fogColor(0));
            ctx.fillStyle = gradient;
            ctx.beginPath();
            ctx.arc(0, 0, radius, 0, Math.PI * 2);
            ctx.fill();
            ctx.restore();
        }
    } else {
        ctx.globalAlpha = (0.035 + stand.canopy * 0.025) * strength * veil;
        ctx.fillStyle = fogColor(1);
        ctx.beginPath();
        ctx.ellipse(px + drift, py + (2 + rise * 7) * s, (8 + seed * 5) * s * spread,
            (2.2 + seed * 1.5) * s, 0, 0, Math.PI * 2);
        ctx.fill();
    }
    ctx.restore();
}

function drawSoilWash(ctx, px, py, cellPx, stand, seed) {
    const s = cellPx / 48;
    const soil = stand.ground?.soil || "loam";
    const palettes = {
        dry: ["#9b8152", "#b29a63", "#7d633e"],
        alluvial: ["#53613f", "#6e7148", "#3f4b35"],
        humus: ["#4c3827", "#6b4d34", "#3b2d20"],
        loam: ["#6b5438", "#8a6c46", "#55422d"],
        latosol: ["#3e3824", "#54452b", "#2d2d1e"],
    };
    const palette = palettes[soil] || palettes.loam;
    const ecotone = stand.ecotone;
    ctx.save();
    if (ecotone?.soil) {
        // The transition soil is a real mineral wash under the humus, not a
        // separate biome disc: one low-alpha patch lets the two soil palettes
        // interlock while the tile grain still breaks up the edge.
        ctx.globalAlpha = 0.10 + ecotone.strength * 0.10;
        ctx.fillStyle = `rgb(${ecotone.soil[0]},${ecotone.soil[1]},${ecotone.soil[2]})`;
        ctx.beginPath();
        ctx.ellipse(px + (seed - 0.5) * 6 * s, py + 3.4 * s,
            (5.8 + seed * 2.2) * s, (1.8 + seed * 0.8) * s, 0.08, 0, Math.PI * 2);
        ctx.fill();
    }
    // Soil is a mottled wash, not one ellipse stamped on every tile. Several
    // smaller overlapping stains cross the tile edge and interlock with their
    // neighbours; the old cell-sized disc left a visible row of brown pools at
    // interior zoom even when the trees themselves were scattered.
    ctx.globalAlpha = 0.24 + (stand.ground?.humus || 0) * 0.12;
    for (let i = 0; i < 7; i++) {
        const angle = i * 2.399963 + seed * 6.283 + i * 0.41;
        const reach = cellPx * (0.12 + ((i * 37 + Math.floor(seed * 100)) % 9) * 0.027);
        ctx.fillStyle = palette[(i + Math.floor(seed * 3)) % palette.length];
        ctx.beginPath();
        ctx.ellipse(
            px + Math.cos(angle) * reach,
            py + 4 * s + Math.sin(angle) * reach * 0.43,
            cellPx * (0.27 + (i % 3) * 0.045),
            cellPx * (0.11 + (i % 2) * 0.025),
            angle * 0.24, 0, Math.PI * 2
        );
        ctx.fill();
    }
    if (soil === "dry") {
        ctx.globalAlpha = 0.28;
        ctx.strokeStyle = "#675238";
        ctx.lineWidth = Math.max(0.55, 0.65 * s);
        ctx.beginPath();
        ctx.moveTo(px - 6 * s, py + 3 * s);
        ctx.lineTo(px - 2 * s, py + 4 * s);
        ctx.lineTo(px + 1 * s, py + 2.5 * s);
        ctx.moveTo(px + 2 * s, py + 5 * s);
        ctx.lineTo(px + 5 * s, py + 4 * s);
        ctx.stroke();
    }
    ctx.restore();
}

function drawLocalSnowDrifts(ctx, px, py, cellPx, stand, s1, s2) {
    const s = cellPx / 48;
    const depth = Math.max(0, Math.min(1, Number(stand?.snowPotential) || 0));
    if (depth <= 0.05) return;
    ctx.save();
    // Drifts gather on the lee side of trunks and in shallow hollows. Their
    // low, overlapping alpha is deliberate: a single opaque stamp would read
    // as the same white dot on every tile.
    ctx.fillStyle = "#9db6c1";
    ctx.globalAlpha = 0.06 + depth * 0.1;
    for (let i = 0; i < 2; i++) {
        const ox = ((s1 - 0.5) * 18 + (i === 0 ? -9 : 8)) * s;
        const oy = ((s2 - 0.5) * 9 + i * 4) * s;
        ctx.beginPath();
        ctx.ellipse(px + ox, py + 5 * s + oy, (9 - i * 2.2) * s, (2.1 + i * 0.5) * s, 0.06 + i * 0.08, 0, Math.PI * 2);
        ctx.fill();
    }
    ctx.fillStyle = "#eef6fa";
    ctx.globalAlpha = 0.14 + depth * 0.3;
    for (let i = 0; i < 2; i++) {
        const ox = ((s1 - 0.5) * 15 + (i === 0 ? -6 : 7)) * s;
        const oy = ((s2 - 0.5) * 6 + i * 4) * s;
        ctx.beginPath();
        ctx.ellipse(px + ox, py + 3.5 * s + oy, (6.5 - i * 1.4) * s, (1.2 + i * 0.35) * s, 0.02, 0, Math.PI * 2);
        ctx.fill();
    }
    ctx.restore();
}

function drawBogPool(ctx, px, py, cellPx, stand, s1, s2) {
    const s = cellPx / 48;
    const wet = Math.max(0, Math.min(1, Number(stand?.wetness) || 0));
    const ox = (s1 - 0.5) * 8 * s;
    const oy = (s2 - 0.5) * 5 * s;
    const cx = px + ox;
    const cy = py + 4 * s + oy;
    ctx.save();
    // A soaked mud rim first: the hollow is waterlogged before it holds open
    // water, and the darker edge separates the pool from the mossy floor.
    ctx.fillStyle = "#463a26";
    ctx.globalAlpha = 0.34 + wet * 0.22;
    ctx.beginPath();
    ctx.ellipse(cx, cy, 11.4 * s, 4.5 * s, 0.05, 0, Math.PI * 2);
    ctx.fill();
    // Standing water stays opaque enough to read as a surface against moss.
    // It is a flat fill rather than a per-tile gradient to keep the draw cheap
    // on low-end devices where a wide view can show dozens of pools.
    ctx.fillStyle = "#15323a";
    ctx.globalAlpha = 0.72 + wet * 0.2;
    ctx.beginPath();
    ctx.ellipse(cx, cy, 9.6 * s, 3.5 * s, 0.04, 0, Math.PI * 2);
    ctx.fill();
    // A pale sky reflection and a sphagnum rim keep the pool from reading as
    // a shadow or a hole in the ground.
    ctx.fillStyle = "#a9c9c4";
    ctx.globalAlpha = 0.24 + wet * 0.24;
    ctx.beginPath();
    ctx.ellipse(cx - 1.3 * s, cy - 1 * s, 4.4 * s, 0.9 * s, 0.03, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = "#7f9a5c";
    ctx.globalAlpha = 0.28 + wet * 0.16;
    ctx.lineWidth = Math.max(0.7, 0.85 * s);
    ctx.beginPath();
    ctx.ellipse(cx, cy + 0.4 * s, 10.4 * s, 4 * s, 0.04, 0, Math.PI * 2);
    ctx.stroke();
    // Sedge and reeds break the outline where the water meets the moss.
    ctx.strokeStyle = "#6d7f45";
    ctx.globalAlpha = 0.52;
    ctx.lineWidth = Math.max(0.6, 0.7 * s);
    for (let i = 0; i < 4; i++) {
        const rx = cx + (i - 1.5) * 2.7 * s;
        const base = cy + (i % 2) * 0.6 * s;
        ctx.beginPath();
        ctx.moveTo(rx, base);
        ctx.lineTo(rx - 0.9 * s, base - 3.2 * s);
        ctx.stroke();
    }
    ctx.restore();
}

function canopyShadeSpriteFor(color) {
    if (canopyShadeSprite && canopyShadeSpriteColor === color) return canopyShadeSprite;
    const sprite = document.createElement("canvas");
    sprite.width = 128;
    sprite.height = 128;
    const sctx = sprite.getContext("2d");
    if (!sctx) return sprite;
    const [r, g, b] = rgbTriplet(color);
    const gradient = sctx.createRadialGradient(64, 64, 3, 64, 64, 62);
    gradient.addColorStop(0, `rgba(${r},${g},${b},0.94)`);
    gradient.addColorStop(0.46, `rgba(${r},${g},${b},0.76)`);
    gradient.addColorStop(0.78, `rgba(${r},${g},${b},0.34)`);
    gradient.addColorStop(1, `rgba(${r},${g},${b},0)`);
    sctx.fillStyle = gradient;
    sctx.fillRect(0, 0, 128, 128);
    canopyShadeSprite = sprite;
    canopyShadeSpriteColor = color;
    return sprite;
}

// A soft local ambient-occlusion stamp under a closed conifer canopy. The
// profile follows crown cover, stem density, sun elevation and snow cover; the
// art is a single cached sprite so a dense forest does not turn into a
// per-pixel full-screen shader on low-end devices.
function drawCanopyShade(ctx, px, py, cellPx, stand, sun, snowCover, opacityScale = 1) {
    const shade = forestCanopyShade(stand, { sun, snowCover });
    if (shade.alpha <= 0.004) return;
    const profile = stand?.forest ? forestPresentationProfileForStand(stand) : null;
    const depth = forestLayerOffset(state.camera?.x, state.camera?.y, cellPx, profile, 'roof', 0.022);
    const sprite = canopyShadeSpriteFor(shade.color);
    const size = cellPx * (1.7 + shade.reach * 1.25);
    ctx.save();
    state.terrainForestCanopyPasses = (Number(state.terrainForestCanopyPasses) || 0) + 1;
    // Canopy contrast is a map-legibility mode, separate from the interface
    // high-contrast switch: it lifts the ambient shade and inks the mass edge.
    ctx.globalAlpha = shade.alpha * Math.max(0, Math.min(1, opacityScale))
        * forestRenderTuning(stand).shade;
    ctx.drawImage(sprite,
        px + depth.x + shade.offsetX * cellPx - size * 0.5,
        py + depth.y + shade.offsetY * cellPx - size * 0.5,
        size, size);
    ctx.restore();
}

// The regional floor weave. It is deliberately separate from the generic leaf
// litter: the litter pass is shared by every wood, while this pass gives each
// regional ground its own material. All marks stay inside the cached tile.
function drawRegionalGroundTexture(ctx, px, py, cellPx, stand, s1, s2, s3, dayOfYear, climateKey) {
    const profile = stand?.forest ? forestPresentationProfileForStand(stand) : null;
    if (!profile) return;
    const texture = profile.ground.litter;
    const s = cellPx / 48;
    const season = seasonalState(dayOfYear, climateKey);
    if (season.snowCover > 0.55) return;
    ctx.save();
    ctx.lineCap = "round";
    if (texture === "needle") {
        ctx.globalAlpha = 0.34 + (stand.ground?.needles || 0) * 0.18;
        ctx.strokeStyle = season.foliageTurn > 0.5 ? "#6b4a2b" : "#5b462f";
        ctx.lineWidth = Math.max(0.45, 0.5 * s);
        for (let i = 0; i < 16; i++) {
            const angle = i * 2.399 + s1 * 5.2;
            const x = px + Math.cos(angle) * cellPx * (0.1 + (i % 4) * 0.07);
            const y = py + 2.4 * s + Math.sin(angle) * cellPx * (0.06 + (i % 3) * 0.04);
            ctx.beginPath();
            ctx.moveTo(x, y);
            ctx.lineTo(x + Math.cos(angle + 0.7) * (2.2 + (i % 3) * 0.8) * s,
                y + Math.sin(angle + 0.7) * (1.1 + (i % 2) * 0.5) * s);
            ctx.stroke();
        }
        ctx.globalAlpha = 0.3;
        ctx.fillStyle = "#b98a4c";
        for (let i = 0; i < 3; i++) {
            ctx.beginPath();
            ctx.arc(px + ((i * 17) % 13 - 6) * s, py + (2 + i) * s, Math.max(0.35, 0.4 * s), 0, Math.PI * 2);
            ctx.fill();
        }
    } else if (texture === "mud" || texture === "marsh") {
        ctx.globalAlpha = 0.3 + profile.ground.wetSheen * 0.2;
        ctx.fillStyle = texture === "mud" ? "#2b3127" : "#3d4531";
        ctx.beginPath();
        ctx.ellipse(px, py + 3.2 * s, cellPx * 0.5, cellPx * 0.22, 0.05, 0, Math.PI * 2);
        ctx.fill();
        // Pneumatophores and sedge: vertical breathing roots are the mud's
        // signature, not a generic grass tuft.
        ctx.strokeStyle = texture === "mud" ? "#5b4a35" : "#6d7f45";
        ctx.globalAlpha = 0.55;
        ctx.lineWidth = Math.max(0.6, 0.62 * s);
        for (let i = 0; i < 7; i++) {
            const x = px + ((i * 19) % 29 - 14) * s * 0.5;
            const y = py + 3.4 * s + ((i * 7) % 9 - 4) * s * 0.35;
            ctx.beginPath();
            ctx.moveTo(x, y);
            ctx.lineTo(x - (i % 3 === 0 ? 0.8 : 0.3) * s, y - (2.4 + (i % 4) * 0.9) * s);
            ctx.stroke();
        }
        if (texture === "mud") {
            ctx.globalAlpha = 0.22;
            ctx.fillStyle = "#cfd8c9";
            for (let i = 0; i < 4; i++) {
                ctx.beginPath();
                ctx.ellipse(px + ((i * 13) % 21 - 10) * s * 0.6, py + 4.2 * s + (i % 2) * 1.2 * s,
                    2.1 * s, 0.5 * s, i * 0.4, 0, Math.PI * 2);
                ctx.fill();
            }
        }
    } else if (texture === "moss") {
        ctx.globalAlpha = 0.3;
        for (let i = 0; i < 6; i++) {
            ctx.fillStyle = i % 2 === 0 ? "#4f6b38" : "#5f7a42";
            ctx.beginPath();
            ctx.ellipse(px + ((i * 23) % 31 - 15) * s * 0.45, py + 3.5 * s + ((i * 11) % 13 - 6) * s * 0.32,
                (2.8 + (i % 3) * 0.8) * s, (1.2 + (i % 2) * 0.4) * s, i * 0.5, 0, Math.PI * 2);
            ctx.fill();
        }
    } else if (texture === "sand") {
        ctx.globalAlpha = 0.3;
        ctx.strokeStyle = season.foliageTurn > 0.5 ? "#a98b55" : "#b39a63";
        ctx.lineWidth = Math.max(0.4, 0.38 * s);
        for (let i = 0; i < 5; i++) {
            const y = py + (2.4 + i * 1.5) * s;
            ctx.beginPath();
            ctx.moveTo(px - cellPx * 0.34, y);
            ctx.quadraticCurveTo(px, y - 1.1 * s, px + cellPx * 0.34, y);
            ctx.stroke();
        }
    } else if (texture === "ash") {
        ctx.globalAlpha = 0.3;
        ctx.fillStyle = "#76736b";
        for (let i = 0; i < 5; i++) {
            ctx.beginPath();
            ctx.ellipse(px + ((i * 17) % 25 - 12) * s * 0.55, py + 3.2 * s + (i % 3) * 1.4 * s,
                (2.6 + (i % 2)) * s, (1.1 + (i % 3) * 0.3) * s, i * 0.6, 0, Math.PI * 2);
            ctx.fill();
        }
        ctx.fillStyle = "#3b3731";
        ctx.globalAlpha = 0.36;
        for (let i = 0; i < 7; i++) {
            ctx.beginPath();
            ctx.arc(px + ((i * 13) % 23 - 11) * s * 0.7, py + 3.8 * s + (i % 4) * 1.1 * s,
                Math.max(0.3, 0.34 * s), 0, Math.PI * 2);
            ctx.fill();
        }
    } else if (texture === "litter") {
        ctx.globalAlpha = 0.32;
        ctx.fillStyle = "#3c3322";
        for (let i = 0; i < 4; i++) {
            ctx.beginPath();
            ctx.ellipse(px + ((i * 19) % 27 - 13) * s * 0.55, py + 3.1 * s + (i % 3) * 1.6 * s,
                (3.4 + (i % 2)) * s, 1.5 * s, i * 0.5, 0, Math.PI * 2);
            ctx.fill();
        }
        ctx.strokeStyle = "#d8c89e";
        ctx.globalAlpha = 0.18;
        ctx.lineWidth = Math.max(0.3, 0.28 * s);
        for (let i = 0; i < 5; i++) {
            const x = px + ((i * 11) % 21 - 10) * s * 0.7;
            const y = py + 4 * s + (i % 3) * s;
            ctx.beginPath();
            ctx.moveTo(x - 3 * s, y);
            ctx.bezierCurveTo(x - 1 * s, y - 1.4 * s, x + 1.4 * s, y + 0.8 * s, x + 3.4 * s, y - 0.6 * s);
            ctx.stroke();
        }
    }
    ctx.restore();
}

// Rain is not only a screen-space streak: a wet wood has dark ground, standing
// water and dripping crowns. The pass is bounded to the tile and only runs when
// the simulation says it is raining.
function drawForestWetness(ctx, px, py, cellPx, stand, s1, s2, s3, dayOfYear, climateKey) {
    const weather = String(state.weather || "clear").toLowerCase();
    if (weather !== "rain" && weather !== "storm") return;
    const profile = stand?.forest ? forestPresentationProfileForStand(stand) : null;
    const s = cellPx / 48;
    const wet = Math.max(0.25, Math.min(1, Number(profile?.ground.wetSheen) || 0.4));
    ctx.save();
    ctx.globalAlpha = 0.1 + wet * 0.12;
    ctx.fillStyle = "#17231f";
    ctx.beginPath();
    ctx.ellipse(px + (s2 - 0.5) * cellPx * 0.14, py + 3.6 * s, cellPx * 0.48, cellPx * 0.2, 0.04, 0, Math.PI * 2);
    ctx.fill();
    const puddles = weather === "storm" ? 3 : 2;
    for (let i = 0; i < puddles; i++) {
        const x = px + ((i * 23 + Math.floor(s1 * 31)) % 29 - 14) * s * 0.5;
        const y = py + (2.8 + i * 1.9) * s;
        ctx.globalAlpha = 0.22 + wet * 0.2;
        ctx.fillStyle = "#a8c6c6";
        ctx.beginPath();
        ctx.ellipse(x, y, (2.6 + (i % 2)) * s, (0.8 + (i % 3) * 0.25) * s, i * 0.3, 0, Math.PI * 2);
        ctx.fill();
        ctx.globalAlpha = 0.34;
        ctx.strokeStyle = "#d7ecf0";
        ctx.lineWidth = Math.max(0.3, 0.3 * s);
        ctx.beginPath();
        ctx.ellipse(x, y, (1.7 + (i % 2) * 0.6) * s, (0.4 + (i % 2) * 0.2) * s, i * 0.3, 0, Math.PI * 2);
        ctx.stroke();
    }
    // Close study: water hangs on the leaf edge and falls in short threads.
    if (cellPx >= 70) {
        ctx.globalAlpha = 0.26 + wet * 0.18;
        ctx.strokeStyle = "#c7dde2";
        ctx.lineWidth = Math.max(0.4, 0.38 * s);
        for (let i = 0; i < 4; i++) {
            const x = px + ((i * 17) % 23 - 11) * s * 0.7;
            const y = py - (3 + i * 1.4) * s;
            ctx.beginPath();
            ctx.moveTo(x, y);
            ctx.lineTo(x + 0.3 * s, y + (2.2 + (i % 2)) * s);
            ctx.stroke();
            ctx.fillStyle = "#d9edf2";
            ctx.beginPath();
            ctx.arc(x + 0.3 * s, y + (2.6 + (i % 2)) * s, Math.max(0.35, 0.34 * s), 0, Math.PI * 2);
            ctx.fill();
        }
        ctx.globalAlpha = 0.2 + wet * 0.12;
        ctx.fillStyle = "#e6f4f4";
        for (let i = 0; i < 4; i++) {
            ctx.beginPath();
            ctx.ellipse(px + ((i * 13) % 19 - 9) * s * 0.8, py + (1 + i * 0.8) * s,
                0.7 * s, 0.3 * s, i * 0.5, 0, Math.PI * 2);
            ctx.fill();
        }
    }
    ctx.restore();
}

function drawRootPlate(ctx, x, y, s, seed) {
    ctx.save();
    ctx.translate(x, y);
    ctx.fillStyle = "rgba(77, 56, 36, 0.9)";
    ctx.beginPath();
    ctx.ellipse(0, 0, 3.6 * s, 3.2 * s, (seed - 0.5) * 0.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = "rgba(118, 87, 54, 0.9)";
    ctx.lineWidth = Math.max(0.6, 0.7 * s);
    ctx.lineCap = "round";
    for (let i = 0; i < 7; i++) {
        const angle = i * 0.897 + seed * 2;
        ctx.beginPath();
        ctx.moveTo(Math.cos(angle) * 1.7 * s, Math.sin(angle) * 1.4 * s);
        ctx.lineTo(Math.cos(angle) * (4.4 + (i % 3)) * s, Math.sin(angle) * (3.6 + (i % 2)) * s);
        ctx.stroke();
    }
    ctx.fillStyle = "rgba(48, 36, 24, 0.55)";
    ctx.beginPath();
    ctx.ellipse(0, 0.4 * s, 1.5 * s, 1.1 * s, 0.2, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
}

function drawStandingDeadwood(ctx, px, py, s, seed, burned = false) {
    ctx.save();
    const height = (7 + seed * 9) * s;
    ctx.strokeStyle = burned ? "#3d342b" : "#7a6850";
    ctx.lineWidth = Math.max(1, 1.6 * s);
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.moveTo(px, py + 5 * s);
    ctx.lineTo(px + (seed - 0.5) * 2 * s, py - height);
    ctx.stroke();
    ctx.lineWidth = Math.max(0.55, 0.65 * s);
    for (let i = 0; i < 3; i++) {
        const side = i % 2 === 0 ? -1 : 1;
        const y = py - height * (0.35 + i * 0.18);
        ctx.beginPath();
        ctx.moveTo(px, y);
        ctx.lineTo(px + side * (2.4 + i) * s, y - (1.2 + i * 0.6) * s);
        ctx.stroke();
    }
    if (!burned && seed > 0.45) {
        ctx.fillStyle = "#9c7a46";
        ctx.globalAlpha = 0.7;
        for (let i = 0; i < 2; i++) {
            ctx.beginPath();
            ctx.ellipse(px + (i - 0.5) * 1.7 * s, py - height * (0.4 + i * 0.2), 1.3 * s, 0.5 * s, 0.2, 0, Math.PI * 2);
            ctx.fill();
        }
    }
    ctx.restore();
}

function drawBlossoms(ctx, px, py, cellPx, stand, seed, dayOfYear, climateKey) {
    const profile = stand?.forest ? forestPresentationProfileForStand(stand) : null;
    if (!profile || profile.bloom.blossom <= 0.12) return;
    const season = seasonalState(dayOfYear, climateKey);
    if (season.snowCover > 0.35) return;
    // 1.2.23.1.253: the regional blossom day is the window. A mangrove, an
    // almond grove and a lime wood no longer bloom together just because the
    // integer season is spring.
    const phenology = forestPhenologyAt(profile, dayOfYear);
    if (phenology.blossom < 0.06) return;
    state.terrainForestBlossomPasses = (Number(state.terrainForestBlossomPasses) || 0) + 1;
    const s = cellPx / 48;
    const pct = profile.bloom.blossom * phenology.blossom;
    const count = Math.max(2, Math.round(9 * pct));
    ctx.save();
    ctx.globalAlpha = 0.55 + pct * 0.3;
    ctx.fillStyle = profile.bloom.color;
    for (let i = 0; i < count; i++) {
        const angle = i * 2.399 + seed * 7;
        const x = px + Math.cos(angle) * cellPx * (0.14 + (i % 3) * 0.13);
        const y = py - cellPx * (0.12 + (i % 4) * 0.05) + Math.sin(angle) * cellPx * 0.08;
        ctx.beginPath();
        ctx.ellipse(x, y, (0.9 + (i % 2) * 0.4) * s, (0.45 + (i % 3) * 0.16) * s, angle, 0, Math.PI * 2);
        ctx.fill();
        if (i % 3 === 0) {
            ctx.fillStyle = "rgba(246, 230, 170, 0.8)";
            ctx.beginPath();
            ctx.arc(x, y, Math.max(0.25, 0.24 * s), 0, Math.PI * 2);
            ctx.fill();
            ctx.fillStyle = profile.bloom.color;
        }
    }
    ctx.restore();
}

function drawInsectCloud(ctx, px, py, cellPx, stand, seed, tick, zoom) {
    const profile = stand?.forest ? forestPresentationProfileForStand(stand) : null;
    if (!profile) return;
    const season = Number(state.seasonIndex) || 0;
    if (season === 3) return;
    const weather = String(state.weather || "clear").toLowerCase();
    if (weather === "rain" || weather === "storm") return;
    const density = Math.max(0, Math.min(1, profile.fauna.richness * 0.8 + 0.1));
    const count = Math.round(8 * density * forestParticleScale());
    if (count < 2) return;
    state.terrainForestInsectPasses = (Number(state.terrainForestInsectPasses) || 0) + 1;
    // Reduced motion holds the cloud in place instead of leaving a fast-moving
    // haze that the setting claims to have removed.
    const t = forestMotionScale() > 0.3 ? (Number(tick) || 0) : 0;
    const s = cellPx / 48;
    ctx.save();
    ctx.globalAlpha = 0.5;
    for (let i = 0; i < count; i++) {
        const phase = seed * 9 + i * 2.1;
        const x = px + Math.sin(t * 0.012 + phase) * cellPx * 0.3 + (i % 3 - 1) * cellPx * 0.1;
        const y = py - cellPx * 0.18 + Math.cos(t * 0.009 + phase) * cellPx * 0.1;
        if (profile.fauna.insect === "butterfly" && i % 3 === 0) {
            ctx.fillStyle = i % 2 ? "#e0c05a" : "#e8d9a0";
            ctx.beginPath();
            ctx.ellipse(x - 1.1 * s, y - 0.6 * s, 1.3 * s, 0.7 * s, -0.5, 0, Math.PI * 2);
            ctx.ellipse(x + 1.1 * s, y - 0.6 * s, 1.3 * s, 0.7 * s, 0.5, 0, Math.PI * 2);
            ctx.fill();
        } else {
            ctx.fillStyle = "#3f4032";
            ctx.beginPath();
            ctx.arc(x, y, Math.max(0.35, 0.36 * s), 0, Math.PI * 2);
            ctx.fill();
        }
    }
    ctx.restore();
}

function drawRegionBirds(ctx, px, py, cellPx, stand, seed, tick, zoom) {
    const profile = stand?.forest ? forestPresentationProfileForStand(stand) : null;
    if (!profile || profile.fauna.birds.length === 0) return;
    state.terrainForestBirdPasses = (Number(state.terrainForestBirdPasses) || 0) + 1;
    const s = cellPx / 48;
    const flapTime = forestMotionScale() > 0.3 ? (Number(tick) || 0) : 0;
    const flap = Math.sin(flapTime * 0.06 + seed * 8) * 0.6;
    const count = zoom >= 1.6 ? 3 : 2;
    ctx.save();
    ctx.globalAlpha = 0.6;
    ctx.strokeStyle = "#3b3a31";
    ctx.lineWidth = Math.max(0.55, 0.62 * s);
    ctx.lineCap = "round";
    for (let i = 0; i < count; i++) {
        const x = px + ((i * 47 + Math.floor(seed * 31)) % 31 - 15) * s * 0.8;
        const y = py - cellPx * (0.42 + (i % 2) * 0.1) + Math.sin(tick * 0.02 + i) * s;
        const span = (2.4 + (i % 2) * 0.8) * s;
        ctx.beginPath();
        ctx.moveTo(x - span, y + flap * s * 0.4);
        ctx.quadraticCurveTo(x, y - (1 + flap) * s, x + span, y + flap * s * 0.4);
        ctx.stroke();
    }
    ctx.restore();
}

// Small map marks: family glyph, use and danger. They are drawn from simple
// paths rather than text so a landscape rebuild never pays for font shaping.
function traceForestTypeGlyph(ctx, x, y, s, family) {
    if (family === "conifer") {
        ctx.moveTo(x, y - 3.6 * s);
        ctx.lineTo(x - 2.6 * s, y + 2.4 * s);
        ctx.lineTo(x + 2.6 * s, y + 2.4 * s);
        ctx.closePath();
    } else if (family === "emergent") {
        // A tall dominant crown with a second emergent leader, not a plain dot.
        ctx.ellipse(x, y + 0.4 * s, 2.1 * s, 2.8 * s, 0, 0, Math.PI * 2);
        ctx.moveTo(x + 1.8 * s, y - 1.4 * s);
        ctx.arc(x + 1.8 * s, y - 1.9 * s, 1.25 * s, 0, Math.PI * 2);
    } else if (family === "umbrella" || family === "thorn" || family === "baobab") {
        ctx.ellipse(x, y - 0.2 * s, 3.4 * s, 1.3 * s, 0, 0, Math.PI * 2);
        if (family === "baobab") ctx.rect(x - 0.65 * s, y, 1.3 * s, 3.1 * s);
    } else if (family === "mangrove" || family === "riparian") {
        ctx.moveTo(x - 3 * s, y + 1.6 * s);
        ctx.quadraticCurveTo(x, y + 3 * s, x + 3 * s, y + 1.6 * s);
        ctx.quadraticCurveTo(x, y + 0.4 * s, x - 3 * s, y + 1.6 * s);
        if (family === "mangrove") {
            ctx.moveTo(x - 1.8 * s, y + 1.9 * s);
            ctx.lineTo(x - 2.8 * s, y + 3.6 * s);
            ctx.moveTo(x + 1.8 * s, y + 1.9 * s);
            ctx.lineTo(x + 2.8 * s, y + 3.6 * s);
        }
    } else if (family === "columnar") {
        ctx.rect(x - 1.4 * s, y - 3.6 * s, 2.8 * s, 6.2 * s);
    } else if (family === "bamboo") {
        for (const side of [-1, 0, 1]) {
            const top = y - (2.4 + Math.abs(side) * 0.4) * s;
            ctx.rect(x + side * 1.35 * s - 0.35 * s, top, 0.7 * s, y + 3.2 * s - top);
        }
    } else if (family === "scrub") {
        ctx.ellipse(x, y + 1.3 * s, 3 * s, 1.7 * s, 0, Math.PI, Math.PI * 2);
    } else if (family === "airy" || family === "willow") {
        ctx.ellipse(x, y - 0.4 * s, 2.8 * s, 2.2 * s, 0, 0, Math.PI * 2);
        ctx.moveTo(x - 2.2 * s, y + 0.4 * s);
        ctx.quadraticCurveTo(x - 3.2 * s, y + 2.2 * s, x - 2.4 * s, y + 3.4 * s);
        ctx.moveTo(x + 2.2 * s, y + 0.4 * s);
        ctx.quadraticCurveTo(x + 3.2 * s, y + 2.2 * s, x + 2.4 * s, y + 3.4 * s);
    } else {
        ctx.arc(x, y - 0.4 * s, 2.7 * s, 0, Math.PI * 2);
    }
}

// 1.2.23.1.263: the family pattern is clipped into the real map glyph. CSS
// already patterns legends and chips, but the map is where colour-blind mode
// matters most. The mark is drawn from the same profile.pattern the atlas
// prints, so the key and the map cannot describe different symbols.
function drawForestIconPattern(ctx, x, y, s, family, pattern, color) {
    ctx.save();
    ctx.beginPath();
    traceForestTypeGlyph(ctx, x, y, s, family);
    ctx.clip();
    ctx.strokeStyle = color;
    ctx.fillStyle = color;
    ctx.globalAlpha = 0.72;
    ctx.lineWidth = Math.max(0.38, 0.42 * s);
    if (pattern === "chevron") {
        for (let row = -2; row <= 2; row += 2) {
            ctx.beginPath();
            ctx.moveTo(x - 3 * s, y + row * s);
            ctx.lineTo(x, y + (row - 1.2) * s);
            ctx.lineTo(x + 3 * s, y + row * s);
            ctx.stroke();
        }
    } else if (pattern === "dots") {
        for (let row = -2; row <= 2; row += 2) {
            for (let col = -2; col <= 2; col += 2) {
                ctx.beginPath();
                ctx.arc(x + col * s, y + row * s, Math.max(0.3, 0.38 * s), 0, Math.PI * 2);
                ctx.fill();
            }
        }
    } else if (pattern === "diamond") {
        for (const row of [-2, 0, 2]) {
            ctx.beginPath();
            ctx.moveTo(x, y + (row - 1) * s);
            ctx.lineTo(x + 1.1 * s, y + row * s);
            ctx.lineTo(x, y + (row + 1) * s);
            ctx.lineTo(x - 1.1 * s, y + row * s);
            ctx.closePath();
            ctx.stroke();
        }
    } else if (pattern === "rays") {
        for (let ray = 0; ray < 6; ray++) {
            const angle = ray * Math.PI / 3 + 0.2;
            ctx.beginPath();
            ctx.moveTo(x + Math.cos(angle) * 0.9 * s, y + Math.sin(angle) * 0.9 * s);
            ctx.lineTo(x + Math.cos(angle) * 4 * s, y + Math.sin(angle) * 4 * s);
            ctx.stroke();
        }
    } else if (pattern === "waves") {
        for (let row = -1; row <= 2; row++) {
            ctx.beginPath();
            ctx.moveTo(x - 4 * s, y + row * 2 * s);
            ctx.quadraticCurveTo(x - 2 * s, y + (row * 2 - 0.9) * s, x, y + row * 2 * s);
            ctx.quadraticCurveTo(x + 2 * s, y + (row * 2 + 0.9) * s, x + 4 * s, y + row * 2 * s);
            ctx.stroke();
        }
    } else if (pattern === "cross") {
        ctx.beginPath();
        ctx.moveTo(x - 2.6 * s, y - 2.6 * s);
        ctx.lineTo(x + 2.6 * s, y + 2.6 * s);
        ctx.moveTo(x + 2.6 * s, y - 2.6 * s);
        ctx.lineTo(x - 2.6 * s, y + 2.6 * s);
        ctx.moveTo(x - 2.6 * s, y);
        ctx.lineTo(x + 2.6 * s, y);
        ctx.stroke();
    } else if (pattern === "bars") {
        for (let col = -2; col <= 2; col += 2) {
            ctx.beginPath();
            ctx.moveTo(x + col * s, y - 3.4 * s);
            ctx.lineTo(x + col * s, y + 3.4 * s);
            ctx.stroke();
        }
    } else if (pattern === "rings") {
        for (const radius of [1.1, 2.5]) {
            ctx.beginPath();
            ctx.arc(x, y, radius * s, 0, Math.PI * 2);
            ctx.stroke();
        }
    }
    ctx.restore();
}

function drawForestMapIcons(ctx, px, py, cellPx, stand, seed, emphasis = 1) {
    const profile = stand?.forest ? forestPresentationProfileForStand(stand) : null;
    if (!profile) return;
    // Map icons need their own scale rather than the crop scale: at a phone's
    // district zoom a 48-based glyph shrinks to a barely visible speck. The
    // symbolic view draws only one flat patch, so it can spend more pixels on
    // the family glyph than the detailed crown mosaic can.
    const s = Math.max(1, cellPx / 38) * emphasis;
    const x = px + cellPx * 0.27;
    const y = py - cellPx * 0.3;
    const colorblind = forestColorblind();
    ctx.save();
    // A dark cartographic boss keeps a pale family glyph readable on every
    // regional green, including the symbolic view where the tile behind the
    // icon is the same canopy colour as the glyph used to be.
    ctx.globalAlpha = 0.86;
    ctx.fillStyle = "rgba(18, 25, 18, 0.64)";
    ctx.beginPath();
    ctx.arc(x, y - 0.2 * s, 5.3 * s, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "#f1dfb4";
    ctx.strokeStyle = forestCanopyContrast() ? "#0e1710" : "rgba(14, 20, 14, 0.9)";
    ctx.lineWidth = Math.max(0.55, 0.6 * s);
    ctx.beginPath();
    traceForestTypeGlyph(ctx, x, y, s, profile.family);
    ctx.fill();
    if (colorblind) drawForestIconPattern(ctx, x, y, s, profile.family, profile.pattern, "#6b4423");
    // Redraw the outline after the pattern so the family silhouette survives
    // the extra ink instead of becoming a patterned smudge.
    ctx.beginPath();
    traceForestTypeGlyph(ctx, x, y, s, profile.family);
    ctx.stroke();
    // Use mark: a tiny axe head or basket arc.
    const use = FOREST_USE_ICONS[profile.useIcon];
    ctx.globalAlpha = 0.9;
    ctx.strokeStyle = use?.id === "axe" ? "#f1dfb4" : "#cfe2ab";
    ctx.lineWidth = Math.max(0.55, 0.6 * s);
    ctx.beginPath();
    if (use?.id === "axe") {
        ctx.moveTo(x - 5 * s, y + 4.2 * s);
        ctx.lineTo(x - 2.4 * s, y + 2.3 * s);
        ctx.moveTo(x - 2.4 * s, y + 2.3 * s);
        ctx.lineTo(x - 1.1 * s, y + 3.7 * s);
    } else {
        ctx.arc(x - 4 * s, y + 3.3 * s, 1.6 * s, 0, Math.PI);
    }
    ctx.stroke();
    if (profile.danger !== "none") {
        ctx.globalAlpha = 0.92;
        ctx.fillStyle = profile.danger === "fire" ? "#f0ae5d"
            : profile.danger === "flood" ? "#8ebbc0" : "#c9c3a2";
        ctx.beginPath();
        if (profile.danger === "fire") {
            ctx.moveTo(x + 4.2 * s, y + 4.4 * s);
            ctx.lineTo(x + 3 * s, y + 1.6 * s);
            ctx.lineTo(x + 5.4 * s, y + 1.6 * s);
        } else if (profile.danger === "flood") {
            ctx.ellipse(x + 4.2 * s, y + 3.3 * s, 2 * s, 0.8 * s, 0, 0, Math.PI * 2);
        } else {
            ctx.arc(x + 4.2 * s, y + 3 * s, 1.2 * s, 0, Math.PI * 2);
        }
        ctx.fill();
    }
    ctx.restore();
}

// Alternative map view for weak devices: one flat regional patch per sampled
// forest tile with the family glyph, use and danger. No individual crowns,
// understorey, mist, fauna or shafts are drawn on this path.
function drawSymbolicForestTile(ctx, px, py, cellPx, stand, climate, seed) {
    const profile = stand?.forest ? forestPresentationProfileForStand(stand) : null;
    if (!profile) return;
    const palette = stand.regionalRender?.palette || [profile.leaves.summer, profile.leaves.summerLight, profile.leaves.autumn];
    const turn = Math.max(0, Math.min(1, climate.foliageTurn));
    const fill = mixHex(palette[0], palette[2] || profile.leaves.autumn, turn * 0.7);
    const light = mixHex(palette[1] || profile.leaves.summerLight, fill, 0.2);
    const s = cellPx / 48;
    ctx.save();
    // A near-tile patch reads as a continuous cartographic canopy instead of
    // isolated green polka dots; the irregular corner radius keeps the lattice
    // from looking like a spreadsheet. Still one flat shape and one icon per
    // sampled tile, so the weak-device path stays cheaper than a crown pass.
    const inset = cellPx * 0.015;
    ctx.globalAlpha = 0.78;
    ctx.fillStyle = fill;
    ctx.beginPath();
    ctx.roundRect(px - cellPx * 0.5 + inset, py - cellPx * 0.5 + inset,
        cellPx - inset * 2, cellPx - inset * 2,
        cellPx * (0.2 + (seed - 0.5) * 0.04));
    ctx.fill();
    ctx.globalAlpha = 0.38;
    ctx.fillStyle = light;
    ctx.beginPath();
    ctx.ellipse(px - cellPx * 0.12, py - cellPx * 0.16, cellPx * 0.3, cellPx * 0.18, -0.2, 0, Math.PI * 2);
    ctx.fill();
    // A fine ink border keeps adjacent regional types distinguishable even
    // when their summer palettes are close.
    ctx.globalAlpha = 0.3;
    ctx.strokeStyle = "#1c281c";
    ctx.lineWidth = Math.max(0.35, 0.45 * s);
    ctx.beginPath();
    ctx.roundRect(px - cellPx * 0.5 + inset, py - cellPx * 0.5 + inset,
        cellPx - inset * 2, cellPx - inset * 2,
        cellPx * (0.2 + (seed - 0.5) * 0.04));
    ctx.stroke();
    drawForestMapIcons(ctx, px, py, cellPx, stand, seed, 1.35);
    if (climate.snowCover > 0.35) {
        ctx.globalAlpha = Math.min(0.7, climate.snowCover * 0.7);
        ctx.fillStyle = "#eef6fb";
        ctx.beginPath();
        ctx.ellipse(px, py - cellPx * 0.1, cellPx * 0.3, cellPx * 0.08, 0, 0, Math.PI * 2);
        ctx.fill();
    }
    ctx.restore();
}

function drawForestGround(ctx, px, py, cellPx, stand, s1, s2, s3, dayOfYear, climateKey) {
    const s = cellPx / 48;
    const season = seasonalState(dayOfYear, climateKey);
    if (stand.tropical) {
        // The tropical floor owns its water, fields, huts and leaf litter. Do
        // not let the temperate soil/leaf pass paint over those features.
        drawTropicalFloor(ctx, px, py, cellPx, stand, s1, s2, s3, dayOfYear, climateKey);
        return;
    }
    const snow = season.snowCover;
    const turn = season.season === 3 ? Math.max(season.foliageTurn, 0.62) : season.foliageTurn;
    ctx.save();
    // Ground is a soft soil/humus wash, never a hard dark disc. The old broad
    // circle read as a hole under every tree; a smaller, layered patch lets the
    // shader's litter texture and the scattered leaves do the work.
    if (snow >= 0.45) {
        drawLocalSnowDrifts(ctx, px, py, cellPx, stand, s1, s2);
        // Snow does not erase the woodland floor. Exposed leaf litter and a
        // low, brown canopy shadow keep a snowy stand distinct from an open
        // snowfield when the crowns themselves are bare.
        const litter = Math.max(0, Math.min(1, Number(stand.ground?.litter) || 0));
        ctx.globalAlpha = 0.12 + (Number(stand.canopy) || 0) * 0.1;
        ctx.fillStyle = "#3b2d20";
        ctx.beginPath();
        ctx.ellipse(px + (s2 - 0.5) * cellPx * 0.12, py + 5 * s,
            cellPx * 0.56, cellPx * 0.24, (s3 - 0.5) * 0.2, 0, Math.PI * 2);
        ctx.fill();
        ctx.globalAlpha = 0.28 + litter * 0.3;
        for (let i = 0; i < 9; i++) {
            const angle = i * 2.399 + s1 * 6.2;
            ctx.fillStyle = i % 3 === 0 ? "#8a5a2f" : i % 3 === 1 ? "#6b4a2b" : "#4f3a27";
            ctx.beginPath();
            ctx.ellipse(px + Math.cos(angle) * cellPx * (0.18 + (i % 3) * 0.12),
                py + 3 * s + Math.sin(angle) * cellPx * 0.16,
                (2.2 + (i % 4) * 0.55) * s, (0.9 + (i % 2) * 0.25) * s,
                angle + i * 0.21, 0, Math.PI * 2);
            ctx.fill();
        }
        ctx.restore();
        return;
    }
    drawSoilWash(ctx, px, py, cellPx, stand, s1);
    // The regional ground weave names the floor before the generic leaf pass
    // covers it: needles, mangrove mud, moss, sand, marsh or ash.
    drawRegionalGroundTexture(ctx, px, py, cellPx, stand, s1, s2, s3, dayOfYear, climateKey);
    // No per-tile fill here. A large circle under every tree read as polka dots,
    // and a full cell tint exposed the tile grid. Instead the floor is built from
    // leaf litter and humus specks, letting the baked ground and the leaf carpet
    // blend across tile borders.
    ctx.globalAlpha = 0.42 + stand.ground.litter * 0.24;
    const coniferFloor = stand.coniferShare > 0.45;
    const regionalPalette = stand.regionalRender?.palette;
    const basePalette = Array.isArray(regionalPalette) && regionalPalette.length >= 3
        ? regionalPalette
        : (stand.tropical
        ? ["#2f4c2d", "#3b5d32", "#4c4a2a", "#2a3d26", "#5a5632"]
        : coniferFloor
        ? (turn > 0.5 ? ["#59402a", "#75512f", "#8b6538", "#4d3826", "#6d5a3b"]
            : ["#4a3e2c", "#665033", "#7a5a37", "#3f4c35", "#8b7447"])
        : turn > 0.42 ? ["#704b2b", "#986130", "#8c7138", "#5d472b", "#a8793a"]
            : ["#4c6538", "#70733a", "#57462d", "#7a5b36", "#617b40"]);
    // At a type boundary the neighbouring woodland bleeds into the floor
    // palette. The blend is capped at 40% and reuses the same cached ground
    // pass, so a transition belt is visible without a second render path.
    const transitionPalette = stand.regionalTransition?.render?.palette;
    const transitionShare = Math.max(0, Math.min(0.4, Number(stand.regionalTransition?.share) || 0));
    const rawPalette = Array.isArray(transitionPalette) && transitionPalette.length >= 3 && transitionShare > 0
        ? basePalette.map((color, index) => mixHex(color,
            transitionPalette[(index + 1) % transitionPalette.length], transitionShare))
        : basePalette;
    // Dense interiors are genuinely darker. This is a palette shift, not a
    // translucent disc per tile, so it cannot expose the ground lattice.
    const gloom = Math.max(0, Math.min(0.42, (0.58 - (Number(stand.visibility) || 0.7)) * 0.8));
    const densityTint = stand.vegetation?.tint;
    const tintedPalette = densityTint
        ? rawPalette.map(color => mixHex(color, densityTint, 0.12 + (Number(stand.vegetation?.density) || 0) * 0.10))
        : rawPalette;
    const palette = gloom > 0.01
        ? tintedPalette.map(color => mixHex(color, "#17251b", gloom))
        : tintedPalette;
    // Broad, offset humus and moss stains sit under the leaf litter. They are
    // low-contrast and cross tile edges, so the forest floor reads as a painted
    // wash rather than a green lawn with isolated dots on it.
    ctx.globalAlpha = 0.22 + (stand.ground.humus || 0) * 0.1;
    ctx.fillStyle = mixHex(palette[1], "#3b2e1e", 0.28);
    for (let i = 0; i < 4; i++) {
        const angle = s1 * 6.283 + i * 2.4;
        ctx.beginPath();
        ctx.ellipse(px + Math.cos(angle) * cellPx * (0.18 + i * 0.05),
            py + cellPx * (0.04 + i * 0.035) + Math.sin(angle) * cellPx * 0.1,
            cellPx * (0.29 + i * 0.035), cellPx * (0.14 + i * 0.022),
            angle * 0.18, 0, Math.PI * 2);
        ctx.fill();
    }
    ctx.globalAlpha = 0.22 + (stand.ground.moss || 0) * 0.12;
    ctx.fillStyle = turn > 0.55 ? "#6a5732" : "#466435";
    ctx.beginPath();
    ctx.ellipse(px + (s2 - 0.5) * cellPx * 0.34, py + cellPx * 0.075,
        cellPx * 0.27, cellPx * 0.12, (s2 - 0.5) * 0.4, 0, Math.PI * 2);
    ctx.fill();
    // The canopy intercepts light before it reaches the floor. A broad, soft
    // shadow (not a hard disc under each stem) makes the wood's interior
    // darker than the meadow even when the individual crowns are separated.
    const canopyCover = Math.max(0, Math.min(1, Number(stand.canopy) || 0));
    ctx.globalAlpha = 0.06 + canopyCover * 0.08;
    ctx.fillStyle = "#26331b";
    ctx.beginPath();
    ctx.ellipse(px + (s3 - 0.5) * cellPx * 0.18, py + 5 * s,
        cellPx * 0.46, cellPx * 0.21, (s3 - 0.5) * 0.22, 0, Math.PI * 2);
    ctx.fill();

    // Litter marks are cheap path fills on the cached layer. Twenty-four keeps
    // a 2.4x tile from reading as a flat lawn while staying bounded per tile.
    for (let i = 0; i < 24; i++) {
        const angle = i * 2.4 + s1 * 7;
        const ox = (Math.cos(angle) * (cellPx * 0.34) + (s2 - 0.5) * cellPx * 0.5) * (0.7 + (i % 3) * 0.12);
        const oy = (Math.sin(angle) * (cellPx * 0.25) + (s1 - 0.5) * cellPx * 0.32) * (0.8 + (i % 2) * 0.15);
        ctx.fillStyle = palette[(i + Math.floor(s2 * 4)) % palette.length];
        ctx.beginPath();
        ctx.ellipse(px + ox, py + 2.5 * s + oy,
            (2.4 + (i % 3) * 0.7) * s, (1 + (i % 2) * 0.28) * s, angle + i * 0.17, 0, Math.PI * 2);
        ctx.fill();
    }

    // Leaf clusters, not just isolated specks. Three overlapping leaves catch
    // the eye at rooftop zoom while still sitting low in the litter layer.
    ctx.globalAlpha = 0.85 + (stand.ground.litter || 0) * 0.14;
    for (let cluster = 0; cluster < 6; cluster++) {
        const cx0 = px + (s2 - 0.5) * cellPx * 0.52 + (cluster - 0.5) * cellPx * 0.22;
        const cy0 = py + cellPx * (0.03 + cluster * 0.045) + (s3 - 0.5) * cellPx * 0.1;
        for (let leaf = 0; leaf < 4; leaf++) {
            const angle = leaf * 2.1 + s2 * 6 + cluster;
            ctx.fillStyle = palette[(leaf + cluster + 1) % palette.length];
            ctx.beginPath();
            ctx.ellipse(cx0 + Math.cos(angle) * 3.1 * s, cy0 + Math.sin(angle) * 1.7 * s,
                (3.4 + leaf * 0.5) * s, (1.45 + leaf * 0.16) * s, angle * 0.7, 0, Math.PI * 2);
            ctx.fill();
        }
    }

    // Recognisable species leaves in the litter, not only anonymous flecks.
    const floorSpecies = FOREST_SPECIES[stand.dominantSpecies];
    if (floorSpecies?.leafShape) {
        for (let i = 0; i < 2; i++) {
            const angle = i * 2.7 + s2 * 5;
            drawSpeciesLeaf(ctx, px + Math.cos(angle) * 3.1 * s,
                py + cellPx * 0.035 + Math.sin(angle) * 2.2 * s,
                (2.1 + i * 0.5) * s, angle * 0.8, floorSpecies.leafShape,
                palette[(i + 2) % palette.length]);
        }
    }

    // Three bent pen strokes per tile: exposed twigs, root hairs and the tooth
    // of the paper. Without them the close-up floor stays unnaturally smooth.
    ctx.globalAlpha = 0.44 + (stand.ground.litter || 0) * 0.14;
    ctx.strokeStyle = turn > 0.5 ? "#452d18" : "#24351b";
    ctx.lineWidth = Math.max(0.7, 0.78 * s);
    ctx.lineCap = "round";
    for (let i = 0; i < 4; i++) {
        const angle = i * 2.9 + s1 * 5;
        const ox = px + Math.cos(angle) * cellPx * (0.2 + i * 0.07);
        const oy = py + cellPx * 0.02 + Math.sin(angle) * cellPx * 0.12;
        ctx.beginPath();
        ctx.moveTo(ox - cellPx * (0.075 + i * 0.02), oy + cellPx * 0.02);
        ctx.quadraticCurveTo(ox + cellPx * 0.015, oy - cellPx * (0.025 + i * 0.01), ox + cellPx * (0.06 + i * 0.025), oy - cellPx * 0.005);
        ctx.stroke();
    }
    ctx.lineCap = "butt";

    // Darker pockets of wet humus and bright moss give the litter depth without
    // introducing another large stamp.
    ctx.globalAlpha = 0.42 + stand.ground.moss * 0.16;
    ctx.fillStyle = turn > 0.55 ? "#7b6538" : "#4f7038";
    for (let i = 0; i < 8; i++) {
        ctx.beginPath();
        ctx.ellipse(px + ((i * 17) % 15 - 7) * s + (s1 - 0.5) * 8 * s,
            py + ((i * 11) % 9 - 4) * s + (s2 - 0.5) * 8 * s, 2.6 * s, 1.05 * s, i * 0.3, 0, Math.PI * 2);
        ctx.fill();
    }
    // A few short green blades at the end restore the pen texture that the
    // opaque humus and leaf clusters otherwise cover at close zoom.
    ctx.globalAlpha = 0.32;
    ctx.strokeStyle = turn > 0.55 ? "#72602f" : "#35532a";
    ctx.lineWidth = Math.max(0.6, 0.72 * s);
    ctx.lineCap = "round";
    for (let i = 0; i < 4; i++) {
        const angle = i * 2.4 + s2 * 4.2;
        const bx = px + Math.cos(angle) * cellPx * (0.18 + (i % 2) * 0.16);
        const by = py + cellPx * (0.2 + (i % 3) * 0.12);
        ctx.beginPath();
        ctx.moveTo(bx, by + 2.2 * s);
        ctx.quadraticCurveTo(bx + Math.cos(angle) * 1.2 * s, by - 1.8 * s, bx + Math.cos(angle) * 2.4 * s, by - 4.2 * s);
        ctx.stroke();
    }
    ctx.lineCap = "butt";
    drawForestWetness(ctx, px, py, cellPx, stand, s1, s2, s3, dayOfYear, climateKey);
    ctx.restore();
}

// 1.3 — the player's own marks on a wood: stumps from felling and saplings
// from afforestation. Only tiles with a ledger record are touched, so an
// untouched realm pays two map lookups and nothing else.
function drawParcelTraces(ctx, px, py, cellPx, x, y, dayOfYear, climateKey) {
    const stumps = treeVegetationStumpsAt(x, y);
    const saplings = treeVegetationSaplingsAt(x, y);
    const hedge = treeVegetationHedgeAt(x, y);
    const marker = geologyMarkerAt(x, y);
    if (!stumps && !saplings && !hedge && !marker) return;
    const s = cellPx / 48;
    const seed = treeClusterSeed(x, y, Number(state.worldSeed) || 1);
    const season = seasonalState(dayOfYear, climateKey);
    // A mineral seam, a quarry face or a cave mouth is a real map feature, not
    // only a line in the survey. It is drawn on the same detail pass as stumps
    // and hedges and disappears at far zoom where it would become noise.
    if (marker && cellPx >= 13) {
        ctx.save();
        ctx.globalAlpha = 0.62;
        const mx = px + cellPx * 0.5;
        const my = py + cellPx * 0.54;
        if (marker.kind === 'cave') {
            ctx.fillStyle = '#3c3931';
            ctx.beginPath();
            ctx.ellipse(mx, my, cellPx * 0.15, cellPx * 0.11, 0, Math.PI, Math.PI * 2);
            ctx.fill();
            ctx.strokeStyle = '#a39a86';
            ctx.lineWidth = Math.max(0.6, s * 0.7);
            ctx.beginPath();
            ctx.ellipse(mx, my, cellPx * 0.17, cellPx * 0.13, 0, Math.PI, Math.PI * 2);
            ctx.stroke();
        } else if (marker.kind === 'vein') {
            ctx.fillStyle = marker.colour;
            ctx.strokeStyle = '#4a4438';
            ctx.lineWidth = Math.max(0.5, s * 0.55);
            for (let index = 0; index < 3; index++) {
                const ox = (treeClusterRoll(seed, 80 + index) - 0.5) * cellPx * 0.34;
                const oy = (treeClusterRoll(seed, 83 + index) - 0.5) * cellPx * 0.22;
                const r = cellPx * (0.035 + treeClusterRoll(seed, 86 + index) * 0.02);
                ctx.beginPath();
                ctx.moveTo(mx + ox, my + oy - r);
                ctx.lineTo(mx + ox + r, my + oy);
                ctx.lineTo(mx + ox, my + oy + r);
                ctx.lineTo(mx + ox - r, my + oy);
                ctx.closePath();
                ctx.fill();
                ctx.stroke();
            }
        } else if (marker.kind === 'peat') {
            ctx.strokeStyle = '#4a4030';
            ctx.lineWidth = Math.max(1, s * 1.1);
            for (let index = 0; index < 3; index++) {
                const oy = (index - 1) * cellPx * 0.07;
                ctx.beginPath();
                ctx.moveTo(mx - cellPx * 0.17, my + oy);
                ctx.lineTo(mx + cellPx * 0.17, my + oy - cellPx * 0.02);
                ctx.stroke();
            }
        } else {
            ctx.fillStyle = '#8f8b7d';
            ctx.beginPath();
            ctx.moveTo(mx - cellPx * 0.16, my + cellPx * 0.10);
            ctx.lineTo(mx + cellPx * 0.02, my - cellPx * 0.10);
            ctx.lineTo(mx + cellPx * 0.17, my + cellPx * 0.08);
            ctx.closePath();
            ctx.fill();
            ctx.fillStyle = marker.colour;
            ctx.fillRect(mx - cellPx * 0.07, my + cellPx * 0.02, cellPx * 0.05, cellPx * 0.045);
        }
        ctx.restore();
    }
    if (hedge) {
        const cover = Math.max(0.18, Math.min(1, Number(hedge.cover) || 0.3));
        ctx.save();
        ctx.globalAlpha = hedge.dead ? 0.42 : 0.72;
        ctx.fillStyle = hedge.dead ? "#7a6a52" : season.foliageTurn > 0.62 ? "#9a7d35" : "#4e7d3b";
        for (let index = 0; index < 5; index++) {
            const bx = px + (0.12 + index * 0.19) * cellPx;
            const by = py + (0.62 + (index % 2) * 0.06) * cellPx;
            const r = (2.4 + cover * 2.2 + (index % 3) * 0.35) * s;
            ctx.beginPath();
            ctx.ellipse(bx, by, r, r * 0.62, -0.18, 0, Math.PI * 2);
            ctx.fill();
        }
        ctx.restore();
    }
    for (let index = 0; index < Math.min(3, stumps); index++) {
        const r1 = treeClusterRoll(seed, 32 + index * 5);
        const r2 = treeClusterRoll(seed, 33 + index * 5);
        const r3 = treeClusterRoll(seed, 34 + index * 5);
        drawStump(ctx,
            px + (r1 - 0.5) * cellPx * 0.58,
            py + (r2 - 0.42) * cellPx * 0.34,
            s * (0.88 + r3 * 0.30), r2, false);
    }
    for (let index = 0; index < Math.min(2, saplings); index++) {
        const r1 = treeClusterRoll(seed, 44 + index * 4);
        const r2 = treeClusterRoll(seed, 45 + index * 4);
        const r3 = treeClusterRoll(seed, 46 + index * 4);
        drawSapling(ctx,
            px + (r1 - 0.5) * cellPx * 0.52,
            py + (r2 - 0.38) * cellPx * 0.30,
            s * (0.80 + r3 * 0.26), r2, season.foliageTurn, season.snowCover, 0.62);
    }
}

function drawForestFloor(ctx, px, py, cellPx, stand, s1, s2, s3, dayOfYear, climateKey, tick, zoom) {
    // The tropical floor already carries its own understorey, water, tracks and
    // land use. The generic leaf/moss/fern pass would cover them again.
    if (stand.tropical) return;
    const profile = forestPresentationProfileForStand(stand);
    const fernBias = forestUnderstoryBias(profile, 'fern');
    const brambleBias = forestUnderstoryBias(profile, 'bramble');
    const shrubBias = forestUnderstoryBias(profile, 'shrub');
    const season = seasonalState(dayOfYear, climateKey);
    // Deep winter hides the needle/leaf carpet under the baked snow ground.
    // Do not stamp a snow shape here: ground detail is drawn on a coarse world
    // lattice, so a per-tile stamp can only produce visible dots or a grid.
    // Skipping the summer floor also costs less than drawing an overlay.
    if (season.snowCover >= 0.55) return;
    const roll = s1;
    if (stand.coniferShare > 0.45) {
        if (stand.ground.trail && s2 > 0.54) { drawDeerTrail(ctx, px, py, cellPx, stand, s2); return; }
        // Saturated hollows hold standing water. The chance is highest in the
        // wet-conifer formation but also follows site moisture, so a damp
        // spruce wood gets the occasional bog pool without becoming a swamp.
        if ((Number(stand.wetness) || 0) > 0.48
            && roll < (stand.type === 'wet-conifer' ? 0.42 : 0.14)) {
            drawBogPool(ctx, px, py, cellPx, stand, s2, s3);
            return;
        }
        let cursor = (stand.ground.needles || 0) * 0.7;
        if (roll < cursor) { drawNeedleCarpet(ctx, px, py, cellPx, stand, s2, s3); return; }
        cursor += (stand.understory.lichen || 0) * 0.4;
        if (roll < cursor) { drawLichen(ctx, px, py, cellPx / 48, s2, season.snowCover); return; }
        cursor += (stand.understory.berry || 0) * 0.34;
        if (roll < cursor) { drawBerryShrub(ctx, px, py, cellPx / 48, s2, season.foliageTurn, season.snowCover); return; }
        cursor += stand.understory.fern * 0.28;
        if (roll < cursor) { drawFern(ctx, px, py, cellPx / 48, s3, season.foliageTurn, season.snowCover); return; }
        cursor += stand.ground.moss * 0.24;
        if (roll < cursor) { drawMossPatch(ctx, px, py, cellPx, stand, s3, climateKey, dayOfYear); return; }
        cursor += stand.ground.mushrooms * 0.2;
        if (roll < cursor) { drawMushroomCluster(ctx, px, py, cellPx / 48, s2, season.snowCover); return; }
        cursor += stand.ground.stones * 0.18;
        if (roll < cursor) { drawRock(ctx, px, py, cellPx, zoom, season.snowCover > 0.5); return; }
        cursor += stand.ground.logs * 0.22;
        if (roll < cursor) { drawFallenLog(ctx, px, py, cellPx, stand, s2, s3, dayOfYear, climateKey); return; }
        cursor += stand.ground.roots * 0.16;
        if (roll < cursor) { drawRoots(ctx, px, py, cellPx / 48, s3); return; }
        cursor += stand.understory.shrub * 0.18;
        if (roll < cursor) { drawShrub(ctx, px, py, cellPx, s1, s2, dayOfYear, climateKey); return; }
        if (stand.ground.stumps > 0.2 && s3 > 0.58) { drawStump(ctx, px, py, cellPx / 48, s2, false); return; }
        drawNeedleCarpet(ctx, px, py, cellPx, stand, s2, s3);
        return;
    }
    if (stand.ground.trail && s2 > 0.54) { drawDeerTrail(ctx, px, py, cellPx, stand, s2); return; }
    if (roll < stand.ground.litter * 0.62) { drawLeafCarpet(ctx, px, py, cellPx, stand, s2, s3, dayOfYear, climateKey); return; }
    if (roll < stand.ground.litter * 0.62 + stand.ground.moss * 0.5) { drawMossPatch(ctx, px, py, cellPx, stand, s3, climateKey, dayOfYear); return; }
    const fernChance = stand.understory.fern * 0.65 * fernBias;
    const brambleChance = stand.understory.bramble * 0.44 * brambleBias;
    if (roll < 0.32 + fernChance) { drawFern(ctx, px, py, cellPx / 48, s2, season.foliageTurn, season.snowCover); return; }
    if (roll < 0.32 + fernChance + brambleChance) { drawBramble(ctx, px, py, cellPx / 48, s3, season.foliageTurn, season.snowCover); return; }
    if (roll < 0.78 && stand.ground.mushrooms > 0.25) { drawMushroomCluster(ctx, px, py, cellPx / 48, s2, season.snowCover); return; }
    if (roll < 0.85 && stand.ground.roots > 0.2) { drawRoots(ctx, px, py, cellPx / 48, s3); return; }
    if (roll < 0.91 && stand.ground.stones > 0.18) { drawRock(ctx, px, py, cellPx, zoom, season.snowCover > 0.5); return; }
    if (roll < 0.96 && stand.ground.stumps > 0.2) { drawStump(ctx, px, py, cellPx / 48, s2, stand.disturbance === 'burned'); return; }
    if (stand.ground.logs > 0.2) { drawFallenLog(ctx, px, py, cellPx, stand, s2, s3, dayOfYear, climateKey); return; }
    if (stand.understory.shrub > 0.2 && s3 > 0.55) { drawShrub(ctx, px, py, cellPx, s1, s2, dayOfYear, climateKey); return; }
    if (stand.ground.flowers > 0.3) drawFlowerCluster(ctx, px, py, cellPx, s1, s2, dayOfYear, climateKey);
    else drawGrassTufts(ctx, px, py, cellPx, s1, s2, season.foliageTurn > 0.55, season.foliageTurn, season.snowCover);
}

function drawUnderstory(ctx, px, py, cellPx, stand, s1, s2, s3, dayOfYear, climateKey, allowSapling = true) {
    const season = seasonalState(dayOfYear, climateKey);
    const s = cellPx / 48;
    const profile = stand?.forest ? forestPresentationProfileForStand(stand) : null;
    // 1.2.23.1.241: the low layer is drawn at the floor depth, so a pan moves
    // ferns and shrubs less than trunks and much less than the crown roof.
    const floorDepth = forestLayerOffset(state.camera?.x, state.camera?.y, cellPx, profile, 'floor', 0.012);
    px += floorDepth.x;
    py += floorDepth.y;
    state.terrainForestUnderstoryPasses = (Number(state.terrainForestUnderstoryPasses) || 0) + 1;
    const canSapling = allowSapling || stand.type === "regenerating" || stand.type === "cutover";
    if (stand.tropical) {
        // A third of the floor stays low herb and leaf litter. Without the
        // gaps the dense understorey competed with the giant crowns and the
        // stand read as a field of saplings instead of a closed rainforest.
        if (s3 < 0.3) return;
        drawTropicalUnderstory(ctx, px, py, cellPx, stand, s1, s2, s3, dayOfYear, climateKey, state.performanceProbe?.jungle || null);
        return;
    }
    if (stand.coniferShare > 0.45) {
        const coniferOptions = [
            ['fern', stand.understory.fern * forestUnderstoryBias(profile, 'fern')],
            ['berry', stand.understory.berry * forestUnderstoryBias(profile, 'berry')],
            ['lichen', stand.understory.lichen * forestUnderstoryBias(profile, 'lichen')],
            ['heather', stand.understory.heather * forestUnderstoryBias(profile, 'heather')],
            ['shrub', stand.understory.shrub * forestUnderstoryBias(profile, 'shrub')],
            ['grass', stand.understory.grass * forestUnderstoryBias(profile, 'grass')],
            ['sapling', canSapling ? 0.26 + (stand.type === 'regenerating' ? 0.3 : 0) : 0],
        ];
        const total = coniferOptions.reduce((sum, [, weight]) => sum + Math.max(0, weight), 0) || 1;
        let cursor = s1 * total;
        let chosen = 'sapling';
        for (const [id, weight] of coniferOptions) {
            cursor -= Math.max(0, weight);
            if (cursor <= 0) { chosen = id; break; }
        }
        if (chosen === 'fern') drawFern(ctx, px, py, s, s2, season.foliageTurn, season.snowCover);
        else if (chosen === 'berry') drawBerryShrub(ctx, px, py, s, s2, season.foliageTurn, season.snowCover);
        else if (chosen === 'lichen') drawLichen(ctx, px, py, s, s3, season.snowCover);
        else if (chosen === 'heather') drawGrassTufts(ctx, px, py, cellPx, s1, s2, true, season.foliageTurn, season.snowCover);
        else if (chosen === 'shrub') drawShrub(ctx, px, py, cellPx, s1, s2, dayOfYear, climateKey);
        else if (chosen === 'grass') drawGrassTufts(ctx, px, py, cellPx, s1, s2, false, season.foliageTurn, season.snowCover);
        else drawConiferSapling(ctx, px, py, s, s2, season.snowCover);
        return;
    }
    const options = [
        ['fern', stand.understory.fern * forestUnderstoryBias(profile, 'fern')],
        ['bramble', stand.understory.bramble * forestUnderstoryBias(profile, 'bramble')],
        ['shrub', stand.understory.shrub * forestUnderstoryBias(profile, 'shrub')],
        ['heather', stand.understory.heather * forestUnderstoryBias(profile, 'heather')],
        ['grass', stand.understory.grass * forestUnderstoryBias(profile, 'grass')],
        ['sapling', canSapling
            ? (stand.type === 'regenerating' || stand.type === 'cutover' ? 0.65 : 0.18)
            : 0],
    ];
    const total = options.reduce((sum, [, weight]) => sum + Math.max(0, weight), 0);
    let cursor = s1 * total;
    let chosen = 'fern';
    for (const [id, weight] of options) {
        cursor -= Math.max(0, weight);
        if (cursor <= 0) { chosen = id; break; }
    }
    if (chosen === 'fern') drawFern(ctx, px, py, s, s2, season.foliageTurn, season.snowCover);
    else if (chosen === 'bramble') drawBramble(ctx, px, py, s, s2, season.foliageTurn, season.snowCover);
    else if (chosen === 'shrub') drawShrub(ctx, px, py, cellPx, s1, s2, dayOfYear, climateKey);
    else if (chosen === 'heather') drawGrassTufts(ctx, px, py, cellPx, s1, s2, true, season.foliageTurn, season.snowCover);
    else if (chosen === 'grass') drawGrassTufts(ctx, px, py, cellPx, s1, s2, false, season.foliageTurn, season.snowCover);
    else drawSapling(ctx, px, py, s, s2, season.foliageTurn, season.snowCover, 0.7 + s3 * 0.4);
}

function drawForestClearing(ctx, px, py, cellPx, stand, s1, s2, dayOfYear, climateKey) {
    const season = seasonalState(dayOfYear, climateKey);
    const bloom = flowerBloom(dayOfYear, climateKey);
    drawGrassTufts(ctx, px, py, cellPx, s1, s2, season.foliageTurn > 0.48, season.foliageTurn, season.snowCover);
    if (bloom > 0.12 && stand.ground.flowers > 0.2) drawFlowerCluster(ctx, px, py, cellPx, s1, s2, dayOfYear, climateKey);
    if (bloom > 0.25 && s2 > 0.45) {
        // A few butterflies working the sunny gap.
        const s = cellPx / 48;
        ctx.fillStyle = "rgba(226, 190, 88, 0.9)";
        ctx.beginPath();
        ctx.ellipse(px + (s1 - 0.5) * 8 * s, py - 4 * s, 1.5 * s, 0.7 * s, 0.4, 0, Math.PI * 2);
        ctx.fill();
    }
}

function drawCanopyLight(ctx, px, py, cellPx, stand, seed, tick, sun = null) {
    const s = cellPx / 48;
    const beam = sun || { shadowX: -0.35, shadowY: 0.2 };
    // The regional light mood and shaft strength are read from the same
    // profile that colours the leaves, so a coastal fog wood gets a weak,
    // cold beam and an open savanna a broad golden wash.
    const tuning = forestRenderTuning(stand);
    const profile = tuning.profile;
    const shaft = Math.max(0, Math.min(1, tuning.shaft));
    const visibility = Math.max(0, Math.min(1, Number(profile.fog.visibility) || 0.7));
    const motion = forestMotionScale();
    const alpha = (0.03 + shaft * 0.1) * (0.55 + visibility * 0.45)
        * (tuning.contrast ? 0.55 : 1);
    if (alpha <= 0.008) return;
    ctx.save();
    ctx.globalCompositeOperation = "screen";
    ctx.globalAlpha = alpha;
    ctx.fillStyle = profile.light.mood;
    const shaftX = beam.shadowX * 12 * s;
    const shaftY = beam.shadowY * 5 * s;
    ctx.beginPath();
    ctx.moveTo(px + (seed - 0.5) * 4 * s, py - 18 * s);
    ctx.lineTo(px + (seed - 0.5) * 9 * s - 4 * s + shaftX, py + 4 * s + shaftY);
    ctx.lineTo(px + (seed - 0.5) * 9 * s + 5 * s + shaftX, py + 4 * s + shaftY);
    ctx.closePath();
    ctx.fill();
    // A second, narrower ray breaks the single flat cone. Performance mode
    // and reduced motion keep one shaft; the contrast mode keeps the beam
    // away from the crown edge it is meant to separate.
    if (motion > 0.3 && !tuning.performance) {
        ctx.globalAlpha = alpha * 0.62;
        ctx.beginPath();
        ctx.moveTo(px + (seed - 0.5) * 6 * s + 4 * s, py - 16 * s);
        ctx.lineTo(px + (seed - 0.5) * 8 * s + 7 * s + shaftX * 0.7, py + 3 * s + shaftY);
        ctx.lineTo(px + (seed - 0.5) * 8 * s + 11 * s + shaftX * 0.7, py + 3 * s + shaftY);
        ctx.closePath();
        ctx.fill();
    }
    const pulse = motion > 0.3 ? 0.1 + 0.08 * Math.abs(Math.sin(tick * 0.01 + seed * 5)) : 0.14;
    ctx.globalAlpha = pulse;
    ctx.fillStyle = profile.light.familyMood;
    ctx.beginPath();
    ctx.ellipse(px + (seed - 0.5) * 4 * s + beam.shadowX * 8 * s, py + 2 * s, 3.5 * s, 1.4 * s, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
}


function drawTropicalFaunaShape(ctx, animal, x, y, s) {
    const group = animal?.group;
    if (!['primate', 'reptile', 'fish', 'amphibian', 'bird', 'insect'].includes(group)) return false;
    ctx.save();
    ctx.translate(x, y);
    ctx.globalAlpha = 0.8;
    if (group === 'primate') {
        const fur = animal.id === 'howler-monkey' ? '#4a3627' : '#2c2822';
        ctx.fillStyle = fur;
        ctx.beginPath();
        ctx.ellipse(0, -4.2 * s, 2.4 * s, 1.5 * s, -0.15, 0, Math.PI * 2);
        ctx.fill();
        ctx.beginPath();
        ctx.arc(2.2 * s, -5.3 * s, 1.05 * s, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = fur;
        ctx.lineWidth = Math.max(0.55, 0.65 * s);
        ctx.beginPath();
        ctx.moveTo(-1.8 * s, -3.8 * s);
        ctx.quadraticCurveTo(-5.2 * s, -2.2 * s, -4.5 * s, 0.4 * s);
        ctx.moveTo(0, -3.6 * s);
        ctx.lineTo(-1.2 * s, -0.6 * s);
        ctx.moveTo(1.3 * s, -3.6 * s);
        ctx.lineTo(2.2 * s, -0.8 * s);
        ctx.stroke();
        if (animal.id === 'spider-monkey') {
            ctx.beginPath();
            ctx.moveTo(-2.4 * s, -4.6 * s);
            ctx.quadraticCurveTo(-6 * s, -6 * s, -8 * s, -3.2 * s);
            ctx.stroke();
        }
    } else if (group === 'reptile') {
        if (animal.id === 'caiman') {
            ctx.fillStyle = '#3f5142';
            ctx.beginPath();
            ctx.ellipse(0, -1.4 * s, 4.2 * s, 1.2 * s, 0.05, 0, Math.PI * 2);
            ctx.fill();
            ctx.beginPath();
            ctx.moveTo(3.4 * s, -1.6 * s);
            ctx.lineTo(6.4 * s, -2.1 * s);
            ctx.lineTo(6.1 * s, -0.8 * s);
            ctx.closePath();
            ctx.fill();
            ctx.fillStyle = '#b49a58';
            for (let i = 0; i < 3; i++) {
                ctx.beginPath();
                ctx.arc(-1.4 * s + i * 1.6 * s, -2.2 * s, 0.35 * s, 0, Math.PI * 2);
                ctx.fill();
            }
        } else {
            ctx.strokeStyle = '#4e6b38';
            ctx.lineWidth = Math.max(0.8, 1.2 * s);
            ctx.beginPath();
            ctx.moveTo(-5 * s, 0.2 * s);
            ctx.bezierCurveTo(-2 * s, -2.8 * s, 2 * s, 1.2 * s, 5 * s, -1.2 * s);
            ctx.stroke();
            ctx.strokeStyle = '#71834a';
            ctx.lineWidth = Math.max(0.35, 0.45 * s);
            ctx.beginPath();
            ctx.moveTo(-4.2 * s, 0.1 * s);
            ctx.bezierCurveTo(-1 * s, -2 * s, 2.2 * s, 1 * s, 4.4 * s, -1 * s);
            ctx.stroke();
        }
    } else if (group === 'fish') {
        const bright = animal.id === 'piranha' ? '#b85b43' : '#9eb9ac';
        ctx.fillStyle = bright;
        ctx.beginPath();
        ctx.ellipse(0, -1 * s, 2.8 * s, 1.15 * s, 0.08, 0, Math.PI * 2);
        ctx.fill();
        ctx.beginPath();
        ctx.moveTo(-2.3 * s, -1 * s);
        ctx.lineTo(-4.3 * s, -2.4 * s);
        ctx.lineTo(-4.3 * s, 0.4 * s);
        ctx.closePath();
        ctx.fill();
        ctx.fillStyle = '#d7e2c7';
        ctx.beginPath();
        ctx.arc(1.8 * s, -1.2 * s, 0.32 * s, 0, Math.PI * 2);
        ctx.fill();
    } else if (group === 'bird') {
        if (!['toucan', 'macaw', 'harpy-eagle'].includes(animal.id)) { ctx.restore(); return false; }
        if (animal.id === 'harpy-eagle') {
            ctx.fillStyle = '#756b57';
            ctx.beginPath();
            ctx.ellipse(0, -4 * s, 2.4 * s, 1.4 * s, 0.1, 0, Math.PI * 2);
            ctx.fill();
            ctx.fillStyle = '#d8d4c2';
            ctx.beginPath();
            ctx.arc(1.8 * s, -5.1 * s, 1.1 * s, 0, Math.PI * 2);
            ctx.fill();
            ctx.strokeStyle = '#514a3d';
            ctx.lineWidth = Math.max(0.7, 0.9 * s);
            ctx.beginPath();
            ctx.moveTo(-1.2 * s, -4.6 * s);
            ctx.quadraticCurveTo(-6 * s, -7.6 * s, -8.4 * s, -4.2 * s);
            ctx.moveTo(0.8 * s, -4.5 * s);
            ctx.quadraticCurveTo(5.4 * s, -7.2 * s, 7.8 * s, -4 * s);
            ctx.stroke();
        } else if (animal.id === 'toucan') {
            ctx.fillStyle = '#202724';
            ctx.beginPath();
            ctx.ellipse(0, -3.2 * s, 1.9 * s, 1.3 * s, 0.05, 0, Math.PI * 2);
            ctx.fill();
            ctx.beginPath();
            ctx.arc(1.5 * s, -4.1 * s, 0.9 * s, 0, Math.PI * 2);
            ctx.fill();
            ctx.fillStyle = '#e9a33f';
            ctx.beginPath();
            ctx.moveTo(2.1 * s, -4.4 * s);
            ctx.quadraticCurveTo(5.8 * s, -4.3 * s, 6.4 * s, -3.2 * s);
            ctx.quadraticCurveTo(4.8 * s, -2.9 * s, 2.1 * s, -3.6 * s);
            ctx.closePath();
            ctx.fill();
            ctx.fillStyle = '#c94a38';
            ctx.beginPath();
            ctx.arc(1.2 * s, -4.2 * s, 0.28 * s, 0, Math.PI * 2);
            ctx.fill();
        } else {
            ctx.fillStyle = '#c84436';
            ctx.beginPath();
            ctx.ellipse(0, -3.3 * s, 2.1 * s, 1.35 * s, 0.05, 0, Math.PI * 2);
            ctx.fill();
            ctx.beginPath();
            ctx.arc(1.7 * s, -4.2 * s, 0.9 * s, 0, Math.PI * 2);
            ctx.fill();
            ctx.fillStyle = '#2e5f9a';
            ctx.beginPath();
            ctx.moveTo(-1.2 * s, -3.3 * s);
            ctx.lineTo(-5.4 * s, -2.2 * s);
            ctx.lineTo(-1.4 * s, -2.1 * s);
            ctx.closePath();
            ctx.fill();
            ctx.fillStyle = '#e2c26a';
            ctx.beginPath();
            ctx.moveTo(-0.8 * s, -2.6 * s);
            ctx.lineTo(-4.2 * s, -1.4 * s);
            ctx.lineTo(-0.6 * s, -1.5 * s);
            ctx.closePath();
            ctx.fill();
            ctx.strokeStyle = '#c84436';
            ctx.lineWidth = Math.max(0.45, 0.55 * s);
            ctx.beginPath();
            ctx.moveTo(-2 * s, -3 * s);
            ctx.lineTo(-6.4 * s, -1.2 * s);
            ctx.stroke();
        }
    } else if (group === 'insect') {
        if (!['morpho-butterfly', 'butterfly', 'bee'].includes(animal.id)) { ctx.restore(); return false; }
        ctx.fillStyle = animal.id === 'bee' ? '#d6a943' : '#3f83bd';
        ctx.globalAlpha = 0.86;
        ctx.beginPath();
        ctx.ellipse(-1.2 * s, -2.2 * s, 1.5 * s, 0.7 * s, -0.35, 0, Math.PI * 2);
        ctx.ellipse(1.2 * s, -2.2 * s, 1.5 * s, 0.7 * s, 0.35, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#25352f';
        ctx.beginPath();
        ctx.ellipse(0, -2.2 * s, 0.4 * s, 0.9 * s, 0, 0, Math.PI * 2);
        ctx.fill();
    } else {
        ctx.fillStyle = animal.id === 'poison-dart-frog' ? '#ce5c3f' : '#6f8f4e';
        ctx.beginPath();
        ctx.ellipse(0, -0.8 * s, 1.5 * s, 0.95 * s, 0.1, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#e8d46d';
        for (let i = 0; i < 3; i++) {
            ctx.beginPath();
            ctx.arc(-0.8 * s + i * 0.8 * s, -1.3 * s, 0.22 * s, 0, Math.PI * 2);
            ctx.fill();
        }
    }
    ctx.restore();
    return true;
}

function drawForestFauna(ctx, px, py, cellPx, stand, dayOfYear, climateKey, seed, zoom, tileX = null, tileY = null) {
    if (tileX !== null && tileY !== null && !isForestSightVisible(tileX + 0.5, tileY + 0.5)) return;
    const season = seasonalState(dayOfYear, climateKey);
    // A simulated herd owns this tile when one is present. The old habitat
    // pick remains a fallback for forest edges and fresh worlds before the
    // first fauna update has run.
    const simulated = tileX !== null && tileY !== null ? forestFaunaAt(tileX, tileY, stand, dayOfYear) : [];
    const fauna = simulated.length ? simulated : forestFaunaFor(stand, dayOfYear, climateKey, seed);
    if (!fauna.length) return;
    const s = cellPx / 56;
    const animal = fauna[0];
    const x = px + (seed - 0.5) * 8 * s;
    const y = py + 1.5 * s;
    ctx.save();
    ctx.globalAlpha = 0.72;
    if (animal.group === 'large') {
        const body = animal.id === 'boar' ? "#493d31" : animal.id === 'roe-deer' ? "#a77b52" : "#8d6947";
        ctx.fillStyle = body;
        ctx.beginPath();
        ctx.ellipse(x, y - 3 * s, 4.2 * s, 2 * s, 0.05, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillRect(x - 2.6 * s, y - 2 * s, 0.8 * s, 3.6 * s);
        ctx.fillRect(x + 2 * s, y - 2 * s, 0.8 * s, 3.6 * s);
        ctx.beginPath();
        ctx.ellipse(x + 4.4 * s, y - 4.5 * s, 1.4 * s, 1.2 * s, 0.2, 0, Math.PI * 2);
        ctx.fill();
        if (animal.id !== 'boar') {
            ctx.strokeStyle = "#6b4e32";
            ctx.lineWidth = Math.max(0.5, 0.6 * s);
            ctx.beginPath();
            ctx.moveTo(x + 4.6 * s, y - 5.5 * s);
            ctx.lineTo(x + 5.6 * s, y - 8 * s);
            ctx.moveTo(x + 5.1 * s, y - 5.5 * s);
            ctx.lineTo(x + 7 * s, y - 7.2 * s);
            ctx.stroke();
        }
    } else if (animal.group === 'predator') {
        const pelt = animal.id === 'wolf' ? "#59605c" : animal.id === 'lynx' ? "#b68a5a" : animal.id === 'jaguar' ? "#c39a55" : "#b18454";
        ctx.fillStyle = pelt;
        ctx.beginPath();
        ctx.ellipse(x, y - 2.5 * s, (animal.id === 'wolf' ? 4.2 : 3.6) * s, 1.6 * s, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.beginPath();
        ctx.ellipse(x + 3.3 * s, y - 3.5 * s, 1.2 * s, 1 * s, 0.2, 0, Math.PI * 2);
        ctx.fill();
        ctx.beginPath();
        ctx.moveTo(x - 3.2 * s, y - 2.5 * s);
        ctx.quadraticCurveTo(x - 8 * s, y - 4 * s, x - 8 * s, y - 1 * s);
        ctx.strokeStyle = pelt;
        ctx.lineWidth = 1.5 * s;
        ctx.stroke();
        if (animal.id === 'jaguar' || animal.id === 'ocelot') {
            ctx.fillStyle = 'rgba(40, 31, 20, 0.75)';
            for (let i = 0; i < 3; i++) {
                ctx.beginPath();
                ctx.arc(x - 1 * s + i * 2.1 * s, y - 3.1 * s + (i % 2) * 0.8 * s, 0.28 * s, 0, Math.PI * 2);
                ctx.fill();
            }
        }
    } else if (drawTropicalFaunaShape(ctx, animal, x, y, s)) {
    } else if (animal.group === 'small') {
        ctx.fillStyle = animal.id === 'hare' ? "#a38b68" : animal.id === 'squirrel' ? "#9a633a" : "#76604d";
        ctx.beginPath();
        ctx.ellipse(x, y - 1.5 * s, 2.2 * s, 1.3 * s, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.beginPath();
        ctx.arc(x + 1.8 * s, y - 2.4 * s, 0.9 * s, 0, Math.PI * 2);
        ctx.fill();
        if (animal.id === 'hare') {
            ctx.strokeStyle = "#a38b68";
            ctx.lineWidth = 0.7 * s;
            ctx.beginPath();
            ctx.moveTo(x + 2 * s, y - 3 * s);
            ctx.lineTo(x + 2.6 * s, y - 5.2 * s);
            ctx.stroke();
        }
    } else if (animal.group === 'bird') {
        if (animal.id === 'raptor') {
            ctx.strokeStyle = "#564b3c";
            ctx.lineWidth = 1.2 * s;
            ctx.beginPath();
            ctx.moveTo(x - 5 * s, y - 12 * s);
            ctx.quadraticCurveTo(x, y - 15 * s, x + 5 * s, y - 12 * s);
            ctx.stroke();
        } else {
            ctx.fillStyle = animal.id === 'owl' ? "#8d7a5e" : animal.id === 'crossbill' ? "#a6533f" : animal.id === 'capercaillie' ? "#3f3a31" : animal.id === 'toucan' ? "#1f2422" : animal.id === 'macaw' ? "#c84436" : animal.id === 'harpy-eagle' ? "#6b6252" : "#655946";
            ctx.beginPath();
            ctx.ellipse(x, y - 4 * s, (animal.id === 'capercaillie' ? 2.2 : 1.5) * s, (animal.id === 'capercaillie' ? 2.8 : 2.1) * s, 0.1, 0, Math.PI * 2);
            ctx.fill();
            ctx.beginPath();
            ctx.arc(x + (animal.id === 'woodpecker' ? 1.4 : animal.id === 'crossbill' ? 1.6 : 0.8) * s, y - 5.6 * s, 0.9 * s, 0, Math.PI * 2);
            ctx.fill();
            if (animal.id === 'toucan' || animal.id === 'macaw' || animal.id === 'crossbill') {
                ctx.strokeStyle = animal.id === 'toucan' ? "#e9a33f" : animal.id === 'macaw' ? "#e2c26a" : "#d8c18a";
                ctx.lineWidth = Math.max(0.55, 0.7 * s);
                ctx.beginPath();
                ctx.moveTo(x + 1.8 * s, y - 5.8 * s);
                ctx.lineTo(x + (animal.id === 'toucan' ? 5 : 3.2) * s, y - (animal.id === 'toucan' ? 5.1 : 5.2) * s);
                ctx.stroke();
            }
            if (animal.id === 'macaw') {
                ctx.fillStyle = "#2e5f9a";
                ctx.beginPath();
                ctx.ellipse(x - 1.5 * s, y - 4.2 * s, 1.2 * s, 0.7 * s, -0.4, 0, Math.PI * 2);
                ctx.fill();
            }
        }
    } else {
        ctx.fillStyle = animal.id === 'butterfly' ? "#d9b24d" : animal.id === 'bee' ? "#c9a33e" : "#554637";
        ctx.beginPath();
        ctx.ellipse(x, y - 3 * s, 1.1 * s, 0.6 * s, 0.3, 0, Math.PI * 2);
        ctx.fill();
        if (animal.id === 'butterfly') {
            ctx.globalAlpha = 0.55;
            ctx.beginPath();
            ctx.ellipse(x - 1.1 * s, y - 4 * s, 1.3 * s, 0.9 * s, -0.6, 0, Math.PI * 2);
            ctx.ellipse(x + 1.1 * s, y - 4 * s, 1.3 * s, 0.9 * s, 0.6, 0, Math.PI * 2);
            ctx.fill();
        }
    }
    ctx.restore();
    if (zoom > 1.4 && season.snowCover < 0.4 && animal.group === 'large') {
        ctx.fillStyle = "rgba(62, 48, 32, 0.55)";
        for (let i = 0; i < 4; i++) {
            ctx.beginPath();
            ctx.arc(x + (i - 2) * 2.6 * s, y + 3.2 * s + (i % 2) * 0.5 * s, 0.55 * s, 0, Math.PI * 2);
            ctx.fill();
        }
    }
}

// P1 fauna: one herd is now read as a group. Population sets the number of
// silhouettes, the solar tick gives them a small in-tile walk, and the same
// tile carries the signs a hunter or naturalist would actually see: tracks,
// browsed shoots, a recent carcass and a hollow-nesting bird's nest.
function drawForestFaunaScene(ctx, px, py, cellPx, stand, dayOfYear, climateKey, seed, zoom, tileX, tileY, tick) {
    // At map and district distance a dense stand can hide a herd completely.
    // At ground-study distance the player has deliberately moved into the tile
    // and the close pass is the whole point of the view: show the resident
    // animals there, using the same simulated herd data. The sight wall still
    // applies to the wider view, so this does not reveal animals across the map.
    if (tileX !== null && tileY !== null && zoom < 2.8 && !isForestSightVisible(tileX + 0.5, tileY + 0.5)) return;
    const season = seasonalState(dayOfYear, climateKey);
    const herds = tileX !== null && tileY !== null ? forestFaunaAt(tileX, tileY, stand, dayOfYear) : [];
    if (herds.length) state.terrainFaunaDrawnTiles = (Number(state.terrainFaunaDrawnTiles) || 0) + 1;
    const signs = tileX !== null && tileY !== null ? forestFaunaSignAt(tileX, tileY, stand, dayOfYear, herds) : null;
    // Saved ant/beetle colonies drive the close-up marks. The old habitat
    // fallback remains for butterflies, bees and fresh worlds where the fauna
    // update has not run yet; simulated species are not drawn twice.
    const savedInsects = tileX !== null && tileY !== null ? forestInsectAt(tileX, tileY) : [];
    const simulatedInsectIds = new Set(savedInsects.map(entry => entry.id));
    const fallbackMicro = forestMicrofaunaAt(stand, dayOfYear, climateKey, seed)
        .filter(entry => !simulatedInsectIds.has(entry.id));
    const micro = zoom >= 1.05
        ? [...savedInsects.map(entry => ({
            ...entry,
            count: Math.max(1, Math.min(3, Math.round(Number(entry.population) * 2))),
        })), ...fallbackMicro].slice(0, 3)
        : [];
    if (!herds.length && !micro.length) return;
    state.terrainForestFaunaPasses = (Number(state.terrainForestFaunaPasses) || 0) + 1;
    const s = cellPx / 56;
    const jitter = (hashA, hashB) => ((hashA * 37 + hashB * 17 + Math.floor(seed * 997)) % 100) / 100 - 0.5;

    if (signs?.tracks) drawFaunaTracks(ctx, px, py, cellPx, signs, s);
    if (signs?.territory > 0) drawFaunaTerritory(ctx, px, py, cellPx, signs, s);
    if (signs?.browse > 0) drawBrowseLine(ctx, px, py, cellPx, signs.browse, s);
    if (signs?.carcass) drawFaunaCarcass(ctx, px, py, cellPx, signs, s);
    if (signs?.nest) drawFaunaNest(ctx, px, py, cellPx, signs.nest, s);

    const animals = herds.length ? herds : forestFaunaFor(stand, dayOfYear, climateKey, seed).slice(0, 2);
    // A close study is about seeing the animal, not proving it exists. Grow the
    // same authored silhouette at ground-study distance; signs and tracks keep
    // their own world scale.
    const animalScale = zoom >= 3 ? 1.35 : 1;
    for (let herdIndex = 0; herdIndex < animals.length; herdIndex++) {
        const animal = animals[herdIndex];
        const population = Math.max(1, Number(animal.population) || 4);
        const count = animal.group === 'large' ? Math.max(1, Math.min(4, Math.round(population / 3)))
            : animal.group === 'bird' ? Math.max(1, Math.min(3, Math.round(population / 2)))
                : animal.group === 'fish' ? Math.max(2, Math.min(5, Math.round(population / 2)))
                    : Math.max(1, Math.min(3, Math.round(population / 4)));
        for (let i = 0; i < count; i++) {
            const phase = seed * 11 + herdIndex * 7 + i * 2.7;
            const spread = cellPx * (animal.group === 'large' ? 0.19 : 0.14);
            const ox = (i - (count - 1) / 2) * spread + Math.sin(tick * 0.018 + phase) * 1.7 * s + jitter(herdIndex + 1, i + 1) * 2 * s;
            const oy = ((i % 2) - 0.5) * cellPx * 0.08 + Math.cos(tick * 0.014 + phase) * 1.1 * s + jitter(i + 2, herdIndex + 1) * 1.5 * s;
            drawFaunaShape(ctx, animal, px + ox, py + 1.5 * s + oy, s * animalScale, Math.sin(tick * 0.012 + phase) * 0.08, season, zoom);
        }
    }

    // Small mammals and insects are population groups too, not one symbolic
    // icon per tile. Their counts come from deadwood, flowers and moisture.
    for (let entryIndex = 0; entryIndex < micro.length; entryIndex++) {
        const entry = micro[entryIndex];
        const count = Math.min(3, Math.max(1, entry.count));
        for (let i = 0; i < count; i++) {
            const phase = seed * 7 + entryIndex * 9 + i * 3.1;
            const ox = jitter(entryIndex + 3, i + 5) * cellPx * 0.6 + Math.sin(tick * 0.018 + phase) * s;
            const oy = 3.2 * s + jitter(i + 4, entryIndex + 2) * cellPx * 0.32 + Math.cos(tick * 0.015 + phase) * 0.7 * s;
            drawMicroFauna(ctx, entry, px + ox, py + oy, s, zoom);
        }
    }
}

function drawFaunaShape(ctx, animal, x, y, s, rotation, season, zoom) {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(rotation);
    ctx.globalAlpha = 0.78;
    if (animal.group === 'large') {
        const body = animal.id === 'boar' ? "#493d31" : animal.id === 'roe-deer' ? "#a77b52" : "#8d6947";
        ctx.fillStyle = body;
        ctx.beginPath();
        ctx.ellipse(0, -3 * s, 4.2 * s, 2 * s, 0.05, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillRect(-2.6 * s, -2 * s, 0.8 * s, 3.6 * s);
        ctx.fillRect(2 * s, -2 * s, 0.8 * s, 3.6 * s);
        ctx.beginPath();
        ctx.ellipse(4.4 * s, -4.5 * s, 1.4 * s, 1.2 * s, 0.2, 0, Math.PI * 2);
        ctx.fill();
        if (animal.id !== 'boar') {
            ctx.strokeStyle = "#6b4e32";
            ctx.lineWidth = Math.max(0.5, 0.6 * s);
            ctx.beginPath();
            ctx.moveTo(4.6 * s, -5.5 * s);
            ctx.lineTo(5.6 * s, -8 * s);
            ctx.moveTo(5.1 * s, -5.5 * s);
            ctx.lineTo(7 * s, -7.2 * s);
            ctx.stroke();
        }
    } else if (animal.group === 'predator') {
        ctx.fillStyle = animal.id === 'jaguar' ? "#c39a55" : animal.id === 'ocelot' ? "#b18454" : "#a85b2f";
        ctx.beginPath();
        ctx.ellipse(0, -2.5 * s, 3.6 * s, 1.6 * s, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.beginPath();
        ctx.ellipse(3.3 * s, -3.5 * s, 1.2 * s, 1 * s, 0.2, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = "#a85b2f";
        ctx.lineWidth = 1.5 * s;
        ctx.beginPath();
        ctx.moveTo(-3.2 * s, -2.5 * s);
        ctx.quadraticCurveTo(-8 * s, -4 * s, -8 * s, -1 * s);
        ctx.stroke();
        if (animal.id === 'jaguar' || animal.id === 'ocelot') {
            ctx.fillStyle = 'rgba(40, 31, 20, 0.75)';
            for (let i = 0; i < 3; i++) {
                ctx.beginPath();
                ctx.arc(-1 * s + i * 2.1 * s, -3.1 * s + (i % 2) * 0.8 * s, 0.28 * s, 0, Math.PI * 2);
                ctx.fill();
            }
        }
    } else if (drawTropicalFaunaShape(ctx, animal, 0, 0, s)) {
    } else if (animal.group === 'small') {
        ctx.fillStyle = animal.id === 'hare' ? "#a38b68" : animal.id === 'squirrel' ? "#9a633a" : "#76604d";
        ctx.beginPath();
        ctx.ellipse(0, -1.5 * s, 2.2 * s, 1.3 * s, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.beginPath();
        ctx.arc(1.8 * s, -2.4 * s, 0.9 * s, 0, Math.PI * 2);
        ctx.fill();
        if (animal.id === 'hare') {
            ctx.strokeStyle = "#a38b68";
            ctx.lineWidth = 0.7 * s;
            ctx.beginPath();
            ctx.moveTo(2 * s, -3 * s);
            ctx.lineTo(2.6 * s, -5.2 * s);
            ctx.stroke();
        }
    } else if (animal.group === 'bird') {
        if (animal.id === 'raptor') {
            ctx.strokeStyle = "#564b3c";
            ctx.lineWidth = 1.2 * s;
            ctx.beginPath();
            ctx.moveTo(-5 * s, -12 * s);
            ctx.quadraticCurveTo(0, -15 * s, 5 * s, -12 * s);
            ctx.stroke();
        } else {
            ctx.fillStyle = animal.id === 'owl' ? "#8d7a5e" : animal.id === 'toucan' ? "#1f2422" : animal.id === 'macaw' ? "#c84436" : "#655946";
            ctx.beginPath();
            ctx.ellipse(0, -4 * s, 1.5 * s, 2.1 * s, 0.1, 0, Math.PI * 2);
            ctx.fill();
            ctx.beginPath();
            ctx.arc((animal.id === 'woodpecker' ? 1.4 : 0.8) * s, -5.6 * s, 0.9 * s, 0, Math.PI * 2);
            ctx.fill();
        }
    } else {
        ctx.fillStyle = animal.id === 'butterfly' ? "#d9b24d" : animal.id === 'bee' ? "#c9a33e" : "#554637";
        ctx.beginPath();
        ctx.ellipse(0, -3 * s, 1.1 * s, 0.6 * s, 0.3, 0, Math.PI * 2);
        ctx.fill();
    }
    ctx.restore();
    if (zoom > 1.4 && season.snowCover < 0.4 && animal.group === 'large') {
        ctx.fillStyle = "rgba(62, 48, 32, 0.55)";
        for (let i = 0; i < 4; i++) {
            ctx.beginPath();
            ctx.arc(x + (i - 2) * 2.6 * s, y + 3.2 * s + (i % 2) * 0.5 * s, 0.55 * s, 0, Math.PI * 2);
            ctx.fill();
        }
    }
}

function drawMicroFauna(ctx, entry, x, y, s, zoom = 1) {
    const id = String(entry?.id || "");
    // At ground-study distance the same insect becomes a small authored study,
    // not a three-pixel dot. The scale is capped so the mark never turns into
    // a creature larger than the leaf it sits on.
    const studyScale = zoom >= 2.4 ? Math.min(2.25, 1 + (zoom - 2.4) * 0.4) : 1;
    const u = s * studyScale;
    const ant = /ant/.test(id);
    const beetle = /beetle/.test(id);
    const butterfly = /butterfly/.test(id);
    const bee = /bee|wasp|hornet/.test(id);
    const mosquito = /mosquito|midge|fly$/.test(id);
    ctx.save();
    ctx.translate(x, y);
    ctx.globalAlpha = zoom >= 3 ? 0.94 : 0.7;
    ctx.fillStyle = "rgba(24, 20, 12, 0.18)";
    ctx.beginPath();
    ctx.ellipse(0, u * 0.45, u * 0.85, u * 0.2, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.lineCap = "round";
    if (ant) {
        const body = /bullet/.test(id) ? "#6b2e1f" : "#4b3020";
        ctx.strokeStyle = body;
        ctx.lineWidth = Math.max(0.55, u * 0.09);
        // Six articulated legs and two antennae; the old mark had none, which
        // is why it read as a dot instead of an insect.
        for (let side = -1; side <= 1; side += 2) {
            for (let leg = 0; leg < 3; leg++) {
                const baseX = (leg - 1) * u * 0.45;
                const baseY = u * 0.05;
                ctx.beginPath();
                ctx.moveTo(baseX, baseY);
                ctx.quadraticCurveTo(baseX + side * u * 0.4, baseY - u * 0.3,
                    baseX + side * (u * 0.65 + leg * u * 0.08), baseY + u * 0.25);
                ctx.stroke();
            }
            ctx.beginPath();
            ctx.moveTo(side * u * 0.7, -u * 0.2);
            ctx.quadraticCurveTo(side * u * 0.95, -u * 0.55, side * u * 1.1, -u * 0.72);
            ctx.stroke();
        }
        ctx.fillStyle = body;
        for (let i = 0; i < 3; i++) {
            ctx.beginPath();
            ctx.ellipse((i - 1) * u * 0.55, i === 0 ? -u * 0.2 : (i === 1 ? 0 : u * 0.06),
                i === 0 ? u * 0.28 : (i === 1 ? u * 0.24 : u * 0.36),
                i === 0 ? u * 0.22 : (i === 1 ? u * 0.2 : u * 0.28),
                i === 0 ? -0.35 : 0.1, 0, Math.PI * 2);
            ctx.fill();
        }
        ctx.fillStyle = "rgba(233, 196, 138, 0.7)";
        ctx.beginPath();
        ctx.arc(-u * 0.55, -u * 0.16, u * 0.045, 0, Math.PI * 2);
        ctx.fill();
    } else if (beetle) {
        const bark = /bark/.test(id);
        const elytra = bark ? "#5e4028" : (entry?.id === "beetle" ? "#4c3b2a" : "#486047");
        ctx.strokeStyle = "#3b2b1c";
        ctx.lineWidth = Math.max(0.5, u * 0.075);
        for (let side = -1; side <= 1; side += 2) {
            for (let leg = 0; leg < 3; leg++) {
                const baseX = (leg - 1) * u * 0.44;
                ctx.beginPath();
                ctx.moveTo(baseX, u * 0.06);
                ctx.quadraticCurveTo(baseX + side * u * 0.35, u * 0.22,
                    baseX + side * (u * 0.6 + leg * u * 0.06), u * 0.5);
                ctx.stroke();
            }
        }
        ctx.fillStyle = elytra;
        ctx.beginPath();
        ctx.ellipse(0, 0, u * (bark ? 0.34 : 0.58), u * (bark ? 0.72 : 0.5), 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = /bark/.test(id) ? "#7c5837" : "#8a7144";
        ctx.beginPath();
        ctx.ellipse(-u * (bark ? 0.12 : 0.3), -u * (bark ? 0.32 : 0.18), u * 0.16, u * 0.12, -0.4, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = "rgba(30, 25, 16, 0.68)";
        ctx.lineWidth = Math.max(0.35, u * 0.045);
        ctx.beginPath();
        ctx.moveTo(0, -u * (bark ? 0.45 : 0.3));
        ctx.lineTo(0, u * (bark ? 0.45 : 0.3));
        ctx.stroke();
        ctx.fillStyle = "#2c2116";
        ctx.beginPath();
        ctx.ellipse(0, -u * (bark ? 0.48 : 0.34), u * 0.18, u * 0.14, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = "#2c2116";
        ctx.beginPath();
        ctx.moveTo(-u * 0.12, -u * 0.55);
        ctx.lineTo(-u * 0.32, -u * 0.78);
        ctx.moveTo(u * 0.12, -u * 0.55);
        ctx.lineTo(u * 0.32, -u * 0.78);
        ctx.stroke();
    } else if (butterfly) {
        const wing = /morpho/.test(id) ? "#5f8fd5" : (entry?.id === "butterfly" ? "#d9b24d" : "#c47a4b");
        ctx.globalAlpha = 0.9;
        ctx.fillStyle = wing;
        ctx.beginPath();
        ctx.ellipse(-u * 0.62, -u * 0.24, u * 0.62, u * 0.4, -0.55, 0, Math.PI * 2);
        ctx.ellipse(u * 0.62, -u * 0.24, u * 0.62, u * 0.4, 0.55, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = /morpho/.test(id) ? "#bcd6f1" : "#e8d39a";
        ctx.globalAlpha = 0.52;
        ctx.beginPath();
        ctx.ellipse(-u * 0.45, -u * 0.2, u * 0.3, u * 0.2, -0.55, 0, Math.PI * 2);
        ctx.ellipse(u * 0.45, -u * 0.2, u * 0.3, u * 0.2, 0.55, 0, Math.PI * 2);
        ctx.fill();
        ctx.globalAlpha = 0.92;
        ctx.fillStyle = "#3f3020";
        ctx.beginPath();
        ctx.ellipse(0, -u * 0.02, u * 0.09, u * 0.46, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = "#3f3020";
        ctx.lineWidth = Math.max(0.4, u * 0.045);
        ctx.beginPath();
        ctx.moveTo(-u * 0.05, -u * 0.4);
        ctx.quadraticCurveTo(-u * 0.25, -u * 0.75, -u * 0.42, -u * 0.82);
        ctx.moveTo(u * 0.05, -u * 0.4);
        ctx.quadraticCurveTo(u * 0.25, -u * 0.75, u * 0.42, -u * 0.82);
        ctx.stroke();
    } else if (bee) {
        ctx.fillStyle = "rgba(230, 218, 175, 0.48)";
        ctx.beginPath();
        ctx.ellipse(-u * 0.35, -u * 0.48, u * 0.42, u * 0.23, -0.75, 0, Math.PI * 2);
        ctx.ellipse(u * 0.35, -u * 0.48, u * 0.42, u * 0.23, 0.75, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = "#c39b36";
        ctx.beginPath();
        ctx.ellipse(0, -u * 0.12, u * 0.32, u * 0.56, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = "#3f3019";
        ctx.lineWidth = Math.max(0.5, u * 0.08);
        for (let i = 0; i < 3; i++) {
            ctx.beginPath();
            ctx.moveTo(-u * 0.27, -u * 0.28 + i * u * 0.24);
            ctx.quadraticCurveTo(0, -u * 0.2 + i * u * 0.24, u * 0.27, -u * 0.28 + i * u * 0.24);
            ctx.stroke();
        }
        ctx.fillStyle = "#2f2416";
        ctx.beginPath();
        ctx.arc(0, -u * 0.62, u * 0.14, 0, Math.PI * 2);
        ctx.fill();
    } else if (mosquito) {
        ctx.strokeStyle = "#4e4130";
        ctx.lineWidth = Math.max(0.55, u * 0.08);
        ctx.beginPath();
        ctx.moveTo(-u * 0.7, -u * 0.2);
        ctx.quadraticCurveTo(0, u * 0.1, u * 0.65, -u * 0.45);
        ctx.stroke();
        ctx.fillStyle = "#3e3327";
        ctx.beginPath();
        ctx.ellipse(-u * 0.1, -u * 0.16, u * 0.36, u * 0.12, 0.12, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = "rgba(220, 221, 193, 0.52)";
        ctx.beginPath();
        ctx.ellipse(u * 0.18, -u * 0.36, u * 0.3, u * 0.1, -0.55, 0, Math.PI * 2);
        ctx.fill();
        ctx.beginPath();
        ctx.moveTo(-u * 0.4, -u * 0.15);
        ctx.lineTo(-u * 0.85, -u * 0.02);
        ctx.stroke();
    } else if (/mouse|vole|shrew/.test(id)) {
        ctx.fillStyle = "#76604d";
        ctx.beginPath();
        ctx.ellipse(0, -u * 0.15, u * 0.9, u * 0.48, 0.08, 0, Math.PI * 2);
        ctx.fill();
        ctx.beginPath();
        ctx.arc(u * 0.85, -u * 0.3, u * 0.32, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = "#a99174";
        ctx.beginPath();
        ctx.arc(u * 0.7, -u * 0.68, u * 0.2, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = "#5d4938";
        ctx.lineWidth = Math.max(0.4, u * 0.04);
        ctx.beginPath();
        ctx.moveTo(-u * 0.85, -u * 0.1);
        ctx.quadraticCurveTo(-u * 1.3, u * 0.05, -u * 1.45, u * 0.3);
        ctx.stroke();
    } else {
        ctx.fillStyle = "#554637";
        ctx.beginPath();
        ctx.ellipse(0, -u * 0.12, u * 0.55, u * 0.28, 0.25, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = "#46382a";
        ctx.lineWidth = Math.max(0.4, u * 0.05);
        for (let i = 0; i < 3; i++) {
            ctx.beginPath();
            ctx.moveTo((i - 1) * u * 0.28, 0);
            ctx.lineTo((i - 1) * u * 0.4, u * 0.3);
            ctx.stroke();
        }
    }
    ctx.restore();
}

function drawFaunaTracks(ctx, px, py, cellPx, signs, s) {
    ctx.save();
    ctx.globalAlpha = 0.28 + Math.min(0.24, signs.browse * 0.2);
    ctx.fillStyle = "#554431";
    for (let i = 0; i < 4; i++) {
        const x = px - cellPx * 0.2 + i * cellPx * 0.13;
        const y = py + cellPx * 0.3 + (i % 2) * 1.2 * s;
        ctx.beginPath();
        ctx.ellipse(x, y, 0.65 * s, 0.35 * s, 0.25, 0, Math.PI * 2);
        ctx.ellipse(x + 1.3 * s, y + 1.1 * s, 0.55 * s, 0.3 * s, 0.25, 0, Math.PI * 2);
        ctx.fill();
    }
    ctx.restore();
}

// Territory is not a painted polygon: a fox leaves scent and scratch marks at
// a boundary tree, a bird keeps a song post above its nest. Both are small and
// read as sign, not as a glowing range indicator.
function drawFaunaTerritory(ctx, px, py, cellPx, signs, s) {
    ctx.save();
    ctx.globalAlpha = 0.22 + signs.territory * 0.2;
    ctx.strokeStyle = signs.territoryKind === "bird" ? "#5e5140" : "#6d5335";
    ctx.lineWidth = Math.max(0.6, 0.75 * s);
    if (signs.territoryKind === "bird") {
        ctx.beginPath();
        ctx.moveTo(px - cellPx * 0.26, py + cellPx * 0.18);
        ctx.lineTo(px - cellPx * 0.26, py - cellPx * 0.03);
        ctx.moveTo(px - cellPx * 0.3, py - cellPx * 0.03);
        ctx.lineTo(px - cellPx * 0.22, py - cellPx * 0.03);
        ctx.stroke();
        ctx.fillStyle = "#5e5140";
        ctx.beginPath();
        ctx.arc(px - cellPx * 0.17, py - cellPx * 0.05, 0.8 * s, 0, Math.PI * 2);
        ctx.arc(px - cellPx * 0.13, py - cellPx * 0.09, 0.6 * s, 0, Math.PI * 2);
        ctx.fill();
    } else {
        ctx.beginPath();
        ctx.moveTo(px + cellPx * 0.27, py + cellPx * 0.22);
        ctx.lineTo(px + cellPx * 0.27, py + cellPx * 0.13);
        for (let i = 0; i < 3; i++) {
            ctx.moveTo(px + cellPx * 0.23 + i * 2.2 * s, py + cellPx * 0.2);
            ctx.lineTo(px + cellPx * 0.24 + i * 2.2 * s, py + cellPx * 0.14);
        }
        ctx.stroke();
    }
    ctx.restore();
}

function drawBrowseLine(ctx, px, py, cellPx, strength, s) {
    ctx.save();
    ctx.globalAlpha = 0.24 + strength * 0.18;
    ctx.strokeStyle = "#6e5938";
    ctx.lineWidth = Math.max(0.65, 0.8 * s);
    ctx.beginPath();
    ctx.moveTo(px - cellPx * 0.28, py + cellPx * 0.18);
    ctx.lineTo(px + cellPx * 0.26, py + cellPx * 0.21);
    ctx.stroke();
    for (let i = 0; i < 4; i++) {
        const x = px - cellPx * 0.22 + i * cellPx * 0.13;
        ctx.beginPath();
        ctx.moveTo(x, py + cellPx * 0.2);
        ctx.lineTo(x + 1.5 * s, py + cellPx * 0.25);
        ctx.stroke();
    }
    ctx.restore();
}

function drawFaunaCarcass(ctx, px, py, cellPx, signs, s) {
    ctx.save();
    ctx.globalAlpha = 0.62;
    ctx.translate(px + cellPx * 0.14, py + cellPx * 0.24);
    ctx.rotate(-0.18);
    ctx.fillStyle = "#6f5138";
    ctx.beginPath();
    ctx.ellipse(0, 0, 3.8 * s, 1.5 * s, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = "#d4c6a2";
    ctx.lineWidth = 0.55 * s;
    for (let i = 0; i < 4; i++) {
        ctx.beginPath();
        ctx.arc(-2 * s + i * 1.3 * s, -0.4 * s, 0.65 * s, 0.1, Math.PI - 0.1);
        ctx.stroke();
    }
    ctx.restore();
}

function drawFaunaNest(ctx, px, py, cellPx, kind, s) {
    ctx.save();
    ctx.globalAlpha = 0.7;
    ctx.fillStyle = kind === 'hollow' ? "#2f2418" : "#6d5539";
    ctx.beginPath();
    ctx.ellipse(px + cellPx * 0.2, py + cellPx * 0.09, 1.7 * s, 1.0 * s, -0.2, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = "#93744c";
    ctx.lineWidth = Math.max(0.45, 0.5 * s);
    ctx.beginPath();
    ctx.arc(px + cellPx * 0.2, py + cellPx * 0.09, 2.1 * s, 0.2, Math.PI - 0.2);
    ctx.stroke();
    ctx.restore();
}

function drawShrub(ctx, px, py, cellPx, s1, s2, dayOfYear, climateKey = "temperate") {
    const s = cellPx / 48;
    // Roughly a quarter of the shrubs are evergreen; the rest lose their
    // leaves on the same continuous schedule as the broadleaf trees.
    const evergreen = s1 > 0.72;
    const foliage = foliageState(dayOfYear, { seed: s2, species: evergreen ? "conifer" : "shrub", climate: climateKey });
    if (!evergreen && foliage.bare) {
        ctx.strokeStyle = "rgba(120,112,96,0.8)";
        ctx.lineWidth = Math.max(0.8, 1.1 * s);
        for (let i = 0; i < 3; i++) {
            ctx.beginPath();
            ctx.moveTo(px, py + 2 * s);
            ctx.lineTo(px + (i - 1) * 4 * s, py - 4 * s);
            ctx.stroke();
        }
        drawSnowCaps(ctx, px, py, s, 1, s2, foliage.snow, py - 4 * s, 5);
        return;
    }
    const cover = evergreen ? 1 : Math.max(0.2, foliage.leaf);
    const crown = mixHex(s1 > 0.5 ? "#3c7238" : "#4c7f3e", "#8a6a34", evergreen ? 0 : foliage.turn);
    ctx.save();
    ctx.globalAlpha = 0.4 + 0.6 * cover;
    ctx.fillStyle = crown;
    ctx.beginPath();
    ctx.ellipse(px, py, (6 + s2 * 3) * s * (0.7 + 0.3 * cover), (4.2 + s1 * 2) * s * (0.7 + 0.3 * cover), 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = evergreen ? "rgba(146,190,96,0.65)" : `rgba(146,190,96,${0.25 + 0.4 * (1 - foliage.turn)})`;
    ctx.beginPath();
    ctx.ellipse(px - 2 * s, py - 2 * s, 2.6 * s, 1.8 * s, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
    if (s2 > 0.7 && cover > 0.6) {
        ctx.fillStyle = "rgba(190,74,74,0.9)";
        for (let i = 0; i < 3; i++) {
            ctx.beginPath();
            ctx.arc(px + (i - 1) * 2.4 * s, py + (i % 2 ? -1 : 1) * 1.6 * s, 0.8 * s, 0, Math.PI * 2);
            ctx.fill();
        }
    }
    drawSnowCaps(ctx, px, py, s, 1, s2, foliage.snow * 0.7, py - 4 * s, 6);
}

function drawFlowerCluster(ctx, px, py, cellPx, s1, s2, dayOfYear, climateKey = "temperate") {
    drawFlower(ctx, px, py, cellPx, s1, dayOfYear, climateKey);
    drawFlower(ctx, px + (s2 - 0.5) * 7 * (cellPx / 48), py + 3 * (cellPx / 48), cellPx, 1 - s1, dayOfYear, climateKey);
    drawFlower(ctx, px - 4 * (cellPx / 48), py + (s1 - 0.5) * 5 * (cellPx / 48), cellPx, s2, dayOfYear, climateKey);
}

// A conifer is not one repeated triangle. Spruce is a narrow, drooping spire;
// fir is a dense broad tier stack; pine lifts a crown above a long bare trunk;
// larch is airy and drops its needles; juniper is a low, many-stemmed scrub.
// Age, wind exposure, snow load and damage all change the same species form.
export function drawConifer(ctx, px, py, s, sway, seed, dayOfYear, climateKey = "temperate", ageScale = 1, species = "spruce", stand = null, treeForm = null) {
    const definition = FOREST_SPECIES[species] || FOREST_SPECIES.spruce;
    const presentation = stand?.forest ? forestPresentationProfileForStand(stand) : null;
    const heightScale = treeForm?.heightScale || 1;
    const trunkScale = treeForm?.trunkScale || 1;
    const crownScale = treeForm?.crownScale || 1;
    const krummholz = Boolean(stand?.treeline);
    const foliage = foliageState(dayOfYear + (presentation ? presentation.leaves.turnShift : 0),
        { seed, species, climate: climateKey });
    if (presentation) foliage.snow = Math.min(1, foliage.snow * presentation.snow.retention);
    // Local snow depth is derived from elevation and exposure, so a high, open
    // ridge holds visibly more snow than a sheltered lowland stand on the same
    // winter day. The weather-driven cover remains the outer bound.
    const snowPotential = Number(stand?.snowPotential);
    if (Number.isFinite(snowPotential)) foliage.snow = Math.min(1, foliage.snow * (0.78 + snowPotential * 0.38));
    const shape = definition.crownShape || "spire";
    const height = (17 + definition.height * 13) * s * ageScale * heightScale * (krummholz ? 0.62 : 1);
    const baseY = py + 8 * s;
    const lean = sway + (seed - 0.5) * 1.8 * s + (treeForm?.lean || 0) * s
        + (krummholz ? 2.2 * s : 0) + (stand?.disturbance === 'windthrow' ? 3.8 * s : 0);
    const trunkW = Math.max(1.1, definition.trunk * 3.3 * s * (0.7 + ageScale * 0.3) * trunkScale);
    let crown = mixHex(definition.summer[0], definition.autumn[0], foliage.turn * 0.88);
    let light = mixHex(definition.summer[1], definition.autumn[1], foliage.turn * 0.88);
    if (presentation) {
        crown = mixHex(crown, presentation.leaves.summer, 0.18);
        light = mixHex(light, presentation.leaves.summerLight, 0.14);
    }
    if (stand?.disturbance === 'bark-beetle') {
        crown = mixHex(crown, "#81543a", 0.78);
        light = mixHex(light, "#a06a43", 0.7);
    } else if (stand?.disturbance === 'drought-stressed') {
        crown = mixHex(crown, "#8f803f", 0.48);
        light = mixHex(light, "#b39b55", 0.36);
    }
    const cover = foliage.evergreen ? 1 : Math.max(0.06, foliage.leaf);

    // The trunk is visible between the lower tiers and through the deep shade.
    // A subtle light edge and a few resin glints make wet bark readable.
    ctx.fillStyle = definition.bark;
    ctx.beginPath();
    ctx.moveTo(px - trunkW * 0.5, baseY);
    ctx.quadraticCurveTo(px - trunkW * 0.4 + lean * 0.3, py, px - trunkW * 0.22 + lean, py - height * 0.74);
    ctx.lineTo(px + trunkW * 0.22 + lean, py - height * 0.74);
    ctx.quadraticCurveTo(px + trunkW * 0.44 + lean * 0.3, py, px + trunkW * 0.5, baseY);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = definition.barkLight;
    ctx.globalAlpha = 0.48;
    ctx.fillRect(px - trunkW * 0.3 + lean * 0.25, py - height * 0.58, Math.max(0.7, trunkW * 0.18), height * 0.55);
    // Wet bark catches a narrow cool specular edge. Resin beads only appear on
    // the warmer, drier side, so a wet conifer does not become a painted gloss.
    const wetness = Math.max(0, Math.min(1, Number(stand?.wetness) || 0));
    if (wetness > 0.1) {
        ctx.fillStyle = "#d6e7e1";
        ctx.globalAlpha = 0.08 + wetness * 0.28;
        ctx.fillRect(px + trunkW * 0.08 + lean * 0.18, py - height * 0.5,
            Math.max(0.45, trunkW * 0.1), height * 0.4);
        if (wetness > 0.42) {
            ctx.fillStyle = "#c89a52";
            ctx.globalAlpha = 0.38 + wetness * 0.25;
            for (let i = 0; i < 2; i++) {
                ctx.beginPath();
                ctx.ellipse(px + trunkW * 0.26 + lean * 0.2, py - height * (0.24 + i * 0.13),
                    Math.max(0.45, 0.55 * s), Math.max(0.75, 1.1 * s), 0.18, 0, Math.PI * 2);
                ctx.fill();
            }
        }
    }
    ctx.globalAlpha = 1;
    if (ageScale > 1.02) {
        ctx.strokeStyle = mixHex(definition.bark, "#1e1610", 0.35);
        ctx.lineWidth = Math.max(0.55, 0.72 * s);
        ctx.beginPath();
        ctx.moveTo(px - trunkW * 0.18, baseY - height * 0.12);
        ctx.lineTo(px + trunkW * 0.2, baseY - height * 0.3);
        ctx.stroke();
    }

    // Larch is the deciduous conifer: in winter only its fine branch skeleton
    // remains. The other four keep their needles and only carry more snow.
    if (foliage.bare) {
        ctx.save();
        ctx.strokeStyle = definition.barkLight;
        ctx.lineCap = "round";
        const branches = shape === 'scrub' ? 4 : 6;
        for (let i = 0; i < branches; i++) {
            const t = i / Math.max(1, branches - 1);
            const y = py - height * (0.18 + t * 0.65);
            const reach = (10 - t * 5.5) * s * ageScale;
            ctx.lineWidth = Math.max(0.55, (1.15 - t * 0.45) * s);
            ctx.beginPath();
            ctx.moveTo(px + lean * t, y + 1.2 * s);
            ctx.lineTo(px + lean * t - reach, y + 3.2 * s - t * 1.4 * s);
            ctx.moveTo(px + lean * t, y + 1.2 * s);
            ctx.lineTo(px + lean * t + reach, y + 3.2 * s - t * 1.4 * s);
            ctx.stroke();
        }
        ctx.restore();
        if (foliage.snow > 0.18) drawSnowCaps(ctx, px, py, s * ageScale * 0.72, sway, seed, foliage.snow, py - height * 0.65, 7);
        return;
    }

    // Tier geometry: from a full lower skirt to a narrow leader. A pine keeps a
    // long bare trunk before its crown; juniper starts at the ground and fans
    // out from several stems.
    // The regional profile sets the tier rhythm and crown width. A redwood
    // spire, a broad fir stack and a wind-sheared coastal spruce are different
    // silhouettes even before the species palette is applied.
    const tierCount = Math.max(3, Math.min(10, presentation ? presentation.crown.tiers : (Number(definition.tiers) || 5)));
    const crownBase = shape === 'crown' ? 0.42 : shape === 'scrub' ? 0.08 : shape === 'yew' ? 0.2 : 0.17;
    const tierSpan = shape === 'crown' ? 0.42 : shape === 'scrub' ? 0.52 : shape === 'yew' ? 0.58 : 0.73;
    const widthScale = (shape === 'scrub' ? 1.22 : shape === 'yew' ? 0.96 : shape === 'crown' ? 0.84 : 1)
        * (presentation ? 0.72 + presentation.crown.aspect * 0.42 : 1);
    const tiers = shape === 'crown' || shape === 'scrub' || shape === 'yew' ? 3 : tierCount;
    for (let tier = 0; tier < tiers; tier++) {
        const t = tiers === 1 ? 0 : tier / (tiers - 1);
        const layerBase = py + 2 * s - height * (crownBase + t * tierSpan);
        const top = layerBase - height * (0.3 - t * 0.055);
        const width = (11.4 - t * (shape === 'crown' ? 4 : shape === 'yew' ? 5.5 : 7.2)) * s * widthScale * definition.crown * ageScale * crownScale;
        const droop = (definition.branchDrop || 0.1) * s * (1 - t * 0.55);
        const layerX = px + lean * 0.4;
        const branchY = layerBase + droop;
        const edgeJitter = ((seed * 31 + tier * 17 + 0.5) % 1 - 0.5) * width * 0.06;
        ctx.fillStyle = tier % 2 === 0 ? crown : light;
        ctx.globalAlpha = 0.58 + cover * 0.42;
        // Each tier is a drooping branch skirt with shoulders and two low
        // notches, not a clean triangle. Straight triangular tiers read as a
        // paper cut-out beside the new broadleaf washes.
        ctx.beginPath();
        ctx.moveTo(px + lean * (0.4 + t * 0.6), top);
        ctx.lineTo(layerX - width * 0.52, layerBase - (layerBase - top) * 0.2 + edgeJitter);
        ctx.lineTo(layerX - width * 0.84, branchY - 1.2 * s + edgeJitter);
        ctx.lineTo(layerX - width, branchY + edgeJitter);
        ctx.lineTo(layerX - width * 0.7, branchY + 1.8 * s);
        ctx.lineTo(layerX - width * 0.36, layerBase + 2.4 * s + droop);
        ctx.lineTo(layerX, layerBase - 1.4 * s);
        ctx.lineTo(layerX + width * 0.36, layerBase + 2.4 * s + droop);
        ctx.lineTo(layerX + width * 0.7, branchY + 1.8 * s);
        ctx.lineTo(layerX + width, branchY + edgeJitter);
        ctx.lineTo(layerX + width * 0.84, branchY - 1.2 * s - edgeJitter);
        ctx.lineTo(layerX + width * 0.52, layerBase - (layerBase - top) * 0.2 - edgeJitter);
        ctx.closePath();
        ctx.fill();

        if (s >= 0.9) {
            // Needle clumps and a broken lower rim keep the tier from becoming a
            // flat filled polygon at close zoom.
            ctx.save();
            ctx.globalAlpha = 0.26;
            for (let side = -1; side <= 1; side += 2) {
                ctx.fillStyle = side < 0 ? light : crown;
                ctx.beginPath();
                ctx.ellipse(layerX + side * width * 0.58, branchY - 0.9 * s,
                    Math.max(1, 2.2 * s), Math.max(0.55, 0.7 * s), side * 0.28, 0, Math.PI * 2);
                ctx.fill();
                ctx.beginPath();
                ctx.ellipse(layerX + side * width * 0.8, branchY + 0.9 * s,
                    Math.max(0.8, 1.7 * s), Math.max(0.45, 0.58 * s), -side * 0.24, 0, Math.PI * 2);
                ctx.fill();
            }
            ctx.globalAlpha = 0.32;
            ctx.strokeStyle = mixHex(crown, "#0d1a12", 0.5);
            ctx.lineWidth = Math.max(0.5, 0.55 * s);
            ctx.lineCap = "round";
            ctx.beginPath();
            ctx.moveTo(layerX - width * 0.7, branchY + 1.7 * s);
            ctx.lineTo(layerX - width * 0.36, layerBase + 2.25 * s + droop);
            ctx.lineTo(layerX, layerBase - 1.6 * s);
            ctx.lineTo(layerX + width * 0.36, layerBase + 2.25 * s + droop);
            ctx.lineTo(layerX + width * 0.7, branchY + 1.7 * s);
            ctx.stroke();
            ctx.restore();
        }

        if (foliage.snow > 0.1) {
            const snow = Math.min(1, foliage.snow * (1.02 - t * 0.08));
            const snowLine = top + (layerBase - top) * (0.38 + snow * 0.3);
            const snowWidth = width * ((snowLine - top) / Math.max(0.001, layerBase - top));
            ctx.save();
            ctx.globalAlpha = Math.min(0.94, snow);
            ctx.fillStyle = "#edf6fb";
            ctx.beginPath();
            ctx.moveTo(px + lean * 0.5, top + 0.8 * s);
            ctx.lineTo(px + lean * 0.4 - snowWidth, snowLine);
            for (let i = 1; i < 5; i++) {
                const u = i / 5;
                ctx.lineTo(px + lean * 0.4 - snowWidth + u * snowWidth * 2, snowLine + (i % 2 === 0 ? 0.85 : 0.15) * s);
            }
            ctx.lineTo(px + lean * 0.4 + snowWidth, snowLine);
            ctx.closePath();
            ctx.fill();
            ctx.restore();
        }
    }
    ctx.globalAlpha = 1;

    // Evergreens do shoot new needles in spring; the seasonal sampler already
    // computes `fresh`, so show it as a pale fringe on the upper branch tips.
    const fresh = Math.max(0, Math.min(1, Number(foliage.fresh) || 0));
    if (fresh > 0.12 && !foliage.bare) {
        ctx.save();
        ctx.fillStyle = mixHex(light, "#b9d47a", 0.62);
        ctx.globalAlpha = 0.2 + fresh * 0.55;
        for (let i = 0; i < 4; i++) {
            const t = 0.44 + i * 0.12;
            const y = py - height * t;
            const x = px + lean * 0.38 + (i % 2 === 0 ? -1 : 1) * (5.2 - i * 0.6) * s;
            ctx.beginPath();
            ctx.ellipse(x, y, Math.max(0.7, 1.6 * s), Math.max(0.45, 0.7 * s), 0.2, 0, Math.PI * 2);
            ctx.fill();
        }
        ctx.restore();
    }

    // Cones, snow clumps and broken leaders are small but species-readable at
    // close zoom. Only a handful of marks are drawn per tree to keep the tile
    // budget bounded.
    if ((definition.id === 'pine' || definition.id === 'spruce' || definition.id === 'fir') && seed > 0.45) {
        ctx.fillStyle = definition.id === 'pine' ? "#9b6a32" : "#6b4e34";
        for (let i = 0; i < 3; i++) {
            const y = py - height * (0.34 + i * 0.11);
            const x = px + lean * 0.4 + (i % 2 === 0 ? -1 : 1) * (5.2 - i * 0.7) * s;
            ctx.beginPath();
            ctx.ellipse(x, y, 1.05 * s, 1.7 * s, 0.25, 0, Math.PI * 2);
            ctx.fill();
        }
    }
    if (foliage.snow > 0.22) {
        ctx.save();
        ctx.globalAlpha = Math.min(0.9, foliage.snow);
        ctx.fillStyle = "#eef6fb";
        for (let i = 0; i < 3; i++) {
            const y = py - height * (0.2 + i * 0.19);
            const x = px + lean * 0.4 + (i % 2 === 0 ? -1 : 1) * (7 - i * 1.5) * s;
            ctx.beginPath();
            ctx.ellipse(x, y, (2.6 - i * 0.35) * s, 0.8 * s, 0.15, 0, Math.PI * 2);
            ctx.fill();
        }
        ctx.restore();
    }
    if (stand?.disturbance === 'snowbreak' && seed > 0.4) {
        ctx.strokeStyle = definition.bark;
        ctx.lineWidth = Math.max(0.8, 1.1 * s);
        ctx.beginPath();
        ctx.moveTo(px + lean * 0.7, py - height * 0.58);
        ctx.lineTo(px + lean * 0.7 + 4.6 * s, py - height * 0.5);
        ctx.stroke();
    }
}

function drawPalm(ctx, px, py, s, sway, seed) {
    ctx.strokeStyle = "#6b5232";
    ctx.lineWidth = Math.max(1.4, 2.6 * s);
    ctx.beginPath();
    ctx.moveTo(px, py + 8 * s);
    ctx.quadraticCurveTo(px + 2 * s, py - 2 * s, px + sway * 0.6, py - 10 * s);
    ctx.stroke();
    ctx.fillStyle = "#3f7a3f";
    for (let i = 0; i < 5; i++) {
        const angle = -Math.PI * 0.9 + i * Math.PI * 0.45;
        const tipX = px + Math.cos(angle) * (12 + seed * 4) * s + sway;
        const tipY = py - 10 * s + Math.sin(angle) * 8 * s;
        ctx.beginPath();
        ctx.moveTo(px + sway, py - 10 * s);
        ctx.quadraticCurveTo(px + Math.cos(angle) * 7 * s, py - 12 * s + Math.sin(angle) * 4 * s, tipX, tipY);
        ctx.quadraticCurveTo(px + Math.cos(angle) * 6 * s, py - 8 * s, px + sway, py - 10 * s);
        ctx.fill();
    }
    ctx.fillStyle = "#8a6a34";
    ctx.beginPath();
    ctx.arc(px + sway, py - 9 * s, 1.8 * s, 0, Math.PI * 2);
    ctx.fill();
}

function drawDeadTree(ctx, px, py, s, sway) {
    ctx.strokeStyle = "#6a5a44";
    ctx.lineWidth = Math.max(1.2, 2.2 * s);
    ctx.beginPath();
    ctx.moveTo(px, py + 9 * s);
    ctx.lineTo(px + sway * 0.5, py - 9 * s);
    ctx.moveTo(px + sway * 0.3, py - 2 * s);
    ctx.lineTo(px - 6 * s, py - 7 * s);
    ctx.moveTo(px + sway * 0.3, py - 4 * s);
    ctx.lineTo(px + 6 * s, py - 11 * s);
    ctx.stroke();
}

function drawRock(ctx, px, py, cellPx, zoom, snowy) {
    const s = cellPx / 48;
    ctx.fillStyle = snowy ? "#9aa2a4" : "#6e6e64";
    ctx.beginPath();
    ctx.moveTo(px - 9 * s, py + 7 * s);
    ctx.lineTo(px - 5 * s, py - 5 * s);
    ctx.lineTo(px + 5 * s, py - 3 * s);
    ctx.lineTo(px + 9 * s, py + 7 * s);
    ctx.closePath();
    ctx.fill();
    if (zoom > 0.9) {
        ctx.fillStyle = snowy ? "#c8d0d2" : "#9a9a90";
        ctx.beginPath();
        ctx.moveTo(px - 4 * s, py);
        ctx.lineTo(px - 1 * s, py - 4 * s);
        ctx.lineTo(px + 3 * s, py - 2 * s);
        ctx.lineTo(px - 1 * s, py + 2 * s);
        ctx.closePath();
        ctx.fill();
    }
    if (snowy) {
        ctx.fillStyle = "rgba(244,248,250,0.9)";
        ctx.beginPath();
        ctx.ellipse(px, py - 5 * s, 5 * s, 2 * s, 0, 0, Math.PI * 2);
        ctx.fill();
    }
}

function drawCactus(ctx, px, py, cellPx, s1) {
    const s = cellPx / 48;
    ctx.fillStyle = s1 > 0.5 ? "#5f7f4a" : "#6f8a52";
    ctx.fillRect(px - 2 * s, py - 8 * s, 4 * s, 14 * s);
    ctx.fillRect(px - 7 * s, py - 4 * s, 3 * s, 6 * s);
    ctx.fillRect(px - 7 * s, py + 1 * s, 6 * s, 2.4 * s);
    ctx.fillRect(px + 4 * s, py - 6 * s, 3 * s, 5 * s);
    ctx.fillRect(px + 2 * s, py - 6 * s, 5 * s, 2.2 * s);
}

// Direction from a land tile towards the nearest water, or null inland. One
// step is enough for the shoreline dressing band and keeps this cheap.
function shoreDirection(x, y, sea) {
    let dx = 0, dy = 0;
    if (getHeightAt(x + 1.5, y + 0.5) < sea) dx += 1;
    if (getHeightAt(x - 0.5, y + 0.5) < sea) dx -= 1;
    if (getHeightAt(x + 0.5, y + 1.5) < sea) dy += 1;
    if (getHeightAt(x + 0.5, y - 0.5) < sea) dy -= 1;
    if (!dx && !dy) return null;
    const length = Math.hypot(dx, dy) || 1;
    return { x: dx / length, y: dy / length };
}

function drawWetEdge(ctx, px, py, cellPx, shore, s1) {
    const s = cellPx / 48;
    const angle = Math.atan2(shore.y, shore.x);
    ctx.save();
    ctx.fillStyle = `rgba(26, 38, 33, ${0.08 + s1 * 0.07})`;
    ctx.beginPath();
    ctx.ellipse(px + shore.x * cellPx * 0.22, py + shore.y * cellPx * 0.22,
        cellPx * 0.40, cellPx * 0.17, angle, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = "rgba(196, 214, 204, 0.14)";
    ctx.lineWidth = Math.max(0.7, 0.9 * s);
    ctx.beginPath();
    ctx.ellipse(px + shore.x * cellPx * 0.44, py + shore.y * cellPx * 0.44,
        cellPx * 0.36, cellPx * 0.14, angle, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
}

function drawShoreStones(ctx, px, py, cellPx, s1, s2) {
    const s = cellPx / 48;
    ctx.fillStyle = "rgba(94, 100, 96, 0.82)";
    for (let i = 0; i < 3; i++) {
        const ox = (i - 1) * 4.5 * s + (s1 - 0.5) * 3 * s;
        const oy = (i % 2 === 0 ? 1 : -1) * 2.2 * s + (s2 - 0.5) * 2 * s;
        ctx.beginPath();
        ctx.ellipse(px + ox, py + oy, (2.6 + (i % 2) * 1.2) * s, (1.7 + (i % 3)) * s, 0.2, 0, Math.PI * 2);
        ctx.fill();
    }
    ctx.fillStyle = "rgba(198, 206, 198, 0.32)";
    ctx.beginPath();
    ctx.ellipse(px - 3 * s, py - 1 * s, 1.6 * s, 0.8 * s, 0.2, 0, Math.PI * 2);
    ctx.fill();
}

function drawDriftwood(ctx, px, py, cellPx, s1, shore) {
    const s = cellPx / 48;
    const angle = Math.atan2(shore?.y ?? 0.4, shore?.x ?? 0.8) + Math.PI * 0.5;
    ctx.save();
    ctx.translate(px, py);
    ctx.rotate(angle);
    ctx.strokeStyle = "rgba(104, 86, 62, 0.85)";
    ctx.lineWidth = Math.max(1.2, 2 * s);
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.moveTo(-7 * s, 0);
    ctx.quadraticCurveTo(0, (-1.2 + s1) * s, 8 * s, 0.6 * s);
    ctx.stroke();
    ctx.lineWidth = Math.max(0.8, 1.1 * s);
    ctx.beginPath();
    ctx.moveTo(2 * s, 0);
    ctx.lineTo(5 * s, -3.4 * s);
    ctx.stroke();
    ctx.restore();
}

function drawReeds(ctx, px, py, cellPx, s1, s2, temp, shore = null, turn = 0, snow = 0) {
    const s = cellPx / 48;
    const height = (8 + s2 * 8) * s;
    if (shore) {
        // A faint reflection keeps the cluster attached to the bank.
        ctx.strokeStyle = temp < 0.4 ? "rgba(110,120,104,0.18)" : "rgba(58,84,48,0.20)";
        ctx.lineWidth = Math.max(0.8, 1.1 * s);
        for (let i = 0; i < 3; i++) {
            const offset = (i - 1) * 2.6 * s;
            ctx.beginPath();
            ctx.moveTo(px + offset + shore.x * 4 * s, py + 5 * s + shore.y * 4 * s);
            ctx.lineTo(px + offset + shore.x * 7 * s, py + 8 * s + shore.y * 7 * s);
            ctx.stroke();
        }
    }
    const reedBase = temp < 0.4 ? [142, 150, 120] : [84, 112, 58];
    const reedWarm = [160, 128, 66];
    const rr = Math.round(reedBase[0] + (reedWarm[0] - reedBase[0]) * turn);
    const rg = Math.round(reedBase[1] + (reedWarm[1] - reedBase[1]) * turn);
    const rb = Math.round(reedBase[2] + (reedWarm[2] - reedBase[2]) * turn);
    ctx.strokeStyle = `rgba(${rr},${rg},${rb},${0.85 * (1 - snow * 0.5)})`;
    ctx.lineWidth = Math.max(1, 1.25 * s);
    for (let i = 0; i < 5; i++) {
        const offset = (i - 2) * 1.9 * s;
        const lean = (s1 - 0.5) * (4 + i * 0.7) * s;
        const tall = height * (0.72 + ((i * 37) % 10) / 18);
        ctx.beginPath();
        ctx.moveTo(px + offset, py + 4 * s);
        ctx.quadraticCurveTo(px + offset + lean * 0.4, py - tall * 0.55, px + offset + lean, py - tall);
        ctx.stroke();
    }
    ctx.fillStyle = "#7b5d34";
    for (let i = 0; i < 2; i++) {
        ctx.beginPath();
        ctx.ellipse(px + (s1 - 0.5) * 3 * s + i * 2.4 * s, py - height * (0.92 - i * 0.1), 1.3 * s, 2.8 * s, 0, 0, Math.PI * 2);
        ctx.fill();
    }
}

function drawFlower(ctx, px, py, cellPx, s1, dayOfYear, climateKey = "temperate") {
    const bloom = flowerBloom(dayOfYear, climateKey);
    if (bloom < 0.08) return;
    const climate = seasonalState(dayOfYear, climateKey);
    const r = cellPx * 0.045;
    const color = climate.foliageTurn > 0.35
        ? "rgba(196,132,64,0.8)"
        : s1 > 0.5 ? "rgba(214,96,132,0.8)" : "rgba(244,239,208,0.85)";
    ctx.save();
    ctx.globalAlpha = bloom;
    ctx.fillStyle = color;
    for (let i = 0; i < 4; i++) {
        const angle = i * Math.PI / 2;
        ctx.beginPath();
        ctx.arc(px + Math.cos(angle) * r * 0.7, py + Math.sin(angle) * r * 0.7, r * 0.62, 0, Math.PI * 2);
        ctx.fill();
    }
    ctx.fillStyle = "rgba(226,182,60,0.9)";
    ctx.beginPath();
    ctx.arc(px, py, r * 0.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
}

function drawGrassTufts(ctx, px, py, cellPx, s1, s2, dry, turn = 0, snow = 0) {
    if (snow > 0.7) return;
    const s = cellPx / 48;
    const lean = (s2 - 0.5) * 4 * s;
    // Grass browns off with the same curve as the trees instead of staying
    // green until the first day of autumn and then snapping to ochre.
    const base = dry ? [150, 132, 78] : [38, 82, 36];
    const warm = [156, 112, 52];
    const r = Math.round(base[0] + (warm[0] - base[0]) * turn);
    const g = Math.round(base[1] + (warm[1] - base[1]) * turn);
    const b = Math.round(base[2] + (warm[2] - base[2]) * turn);
    ctx.strokeStyle = `rgba(${r},${g},${b},${(dry ? 0.55 : 0.5) * (1 - snow * 0.55)})`;
    ctx.lineWidth = Math.max(1, 1.05 * s);
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.moveTo(px, py + 3.4 * s);
    ctx.quadraticCurveTo(px - 1.4 * s + lean, py - 0.8 * s, px - 2 * s + lean, py - 4.6 * s);
    ctx.moveTo(px + 1.8 * s, py + 3.4 * s);
    ctx.quadraticCurveTo(px + 3 * s + lean, py - 0.6 * s, px + 2.4 * s + lean, py - 3.8 * s);
    ctx.stroke();
    ctx.lineCap = "butt";
}


// ── Grassland ecology renderer ──────────────────────────────────────────────
// The profile already knows whether this tile is short turf, a hay meadow, wet
// ground, chalk downland, a hillside, an orchard or a mountain pasture. The
// renderer only turns that shared description into strokes: no second biome
// decision can disagree with gathering or the survey.
function drawMeadowFlower(ctx, x, y, size, flower, alpha = 0.85, glow = 0) {
    if (!flower) return;
    const colour = flower.colours?.[0] || "#e7d9a4";
    const centre = flower.colours?.[1] || "#dfae42";
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.strokeStyle = "rgba(72,92,47,0.62)";
    ctx.lineWidth = Math.max(0.5, 0.55 * size);
    ctx.beginPath();
    ctx.moveTo(x, y + 4 * size);
    ctx.lineTo(x + 0.4 * size, y);
    ctx.stroke();
    if (glow > 0.08) {
        ctx.globalAlpha = alpha * (0.16 + glow * 0.2);
        ctx.fillStyle = colour;
        ctx.beginPath();
        ctx.arc(x, y, 2.6 * size, 0, Math.PI * 2);
        ctx.fill();
        ctx.globalAlpha = alpha;
    }
    ctx.fillStyle = colour;
    for (let petal = 0; petal < 4; petal++) {
        const angle = petal * Math.PI / 2 + 0.35;
        ctx.beginPath();
        ctx.ellipse(x + Math.cos(angle) * 1.35 * size, y + Math.sin(angle) * 1.35 * size,
            1.25 * size, 0.8 * size, angle, 0, Math.PI * 2);
        ctx.fill();
    }
    ctx.fillStyle = centre;
    ctx.beginPath();
    ctx.arc(x, y, 0.8 * size, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
}

function drawMeadowHerb(ctx, x, y, size, herb) {
    if (!herb) return;
    ctx.save();
    ctx.globalAlpha = 0.72;
    ctx.strokeStyle = "rgba(79,106,56,0.8)";
    ctx.lineWidth = Math.max(0.45, 0.5 * size);
    ctx.beginPath();
    ctx.moveTo(x, y + 4 * size);
    ctx.quadraticCurveTo(x + 0.7 * size, y + 1 * size, x + 0.2 * size, y - 1.6 * size);
    ctx.stroke();
    ctx.fillStyle = herb.colour || "#d9d0ad";
    for (let index = 0; index < 4; index++) {
        const angle = index * Math.PI / 2;
        ctx.beginPath();
        ctx.arc(x + 0.2 * size + Math.cos(angle) * 1.2 * size, y - 1.6 * size + Math.sin(angle) * 1.2 * size,
            0.55 * size, 0, Math.PI * 2);
        ctx.fill();
    }
    ctx.restore();
}

function drawMeadowSapling(ctx, x, y, size, profile) {
    ctx.save();
    ctx.strokeStyle = "rgba(87,107,57,0.72)";
    ctx.lineWidth = Math.max(0.5, 0.55 * size);
    ctx.beginPath();
    ctx.moveTo(x, y + 2.8 * size);
    ctx.lineTo(x + 0.3 * size, y - 2.6 * size);
    ctx.stroke();
    ctx.fillStyle = profile.leafColour || "#6d8c4c";
    ctx.globalAlpha = 0.72;
    ctx.beginPath();
    ctx.ellipse(x + 0.2 * size, y - 2.5 * size, 1.4 * size, 0.68 * size, -0.3, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
}

export function drawGrasslandFauna(ctx, x, y, size, animal, tick, season) {
    if (!animal) return;
    const kind = animal.kind;
    ctx.save();
    ctx.translate(x, y);
    ctx.globalAlpha = 0.82;
    const bob = Math.sin(tick * 0.012 + x * 0.02) * 0.3 * size;
    if (kind === "deer") {
        ctx.fillStyle = season === "winter" ? "#756e5b" : "#92724e";
        ctx.beginPath();
        ctx.ellipse(0, -3.4 * size + bob, 3.5 * size, 1.8 * size, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillRect(-2.2 * size, -2.2 * size, 0.7 * size, 3.1 * size);
        ctx.fillRect(1.7 * size, -2.2 * size, 0.7 * size, 3.1 * size);
        ctx.beginPath();
        ctx.ellipse(3.7 * size, -5 * size + bob, 1.2 * size, 1.05 * size, 0.25, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = "#654d36";
        ctx.lineWidth = Math.max(0.45, 0.45 * size);
        ctx.beginPath();
        ctx.moveTo(4.1 * size, -6 * size + bob);
        ctx.lineTo(5.6 * size, -8.6 * size + bob);
        ctx.moveTo(4.6 * size, -6 * size + bob);
        ctx.lineTo(6.2 * size, -7.4 * size + bob);
        ctx.stroke();
    } else if (kind === "hare") {
        ctx.fillStyle = season === "winter" ? "#d9d6c8" : "#a98d66";
        ctx.beginPath();
        ctx.ellipse(0, -1.8 * size + bob, 2.8 * size, 1.55 * size, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.beginPath();
        ctx.ellipse(2.4 * size, -3.1 * size + bob, 0.9 * size, 0.7 * size, 0.2, 0, Math.PI * 2);
        ctx.fill();
        ctx.beginPath();
        ctx.ellipse(2.6 * size, -5.2 * size + bob, 0.34 * size, 1.6 * size, -0.3, 0, Math.PI * 2);
        ctx.fill();
    } else if (kind === "fox" || kind === "stoat") {
        const stoat = kind === "stoat";
        ctx.fillStyle = stoat ? (season === "winter" ? "#e5e2d6" : "#b28d5c") : "#ad6234";
        ctx.beginPath();
        ctx.ellipse(0, -2 * size + bob, stoat ? 2.5 * size : 3.2 * size, 1.15 * size, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.beginPath();
        ctx.ellipse(2.4 * size, -3 * size + bob, 0.9 * size, 0.72 * size, 0.25, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = ctx.fillStyle;
        ctx.lineWidth = 0.8 * size;
        ctx.beginPath();
        ctx.moveTo(-2.2 * size, -1.8 * size + bob);
        ctx.quadraticCurveTo(-4.8 * size, -1.2 * size + bob, -5.2 * size, -3.2 * size + bob);
        ctx.stroke();
    } else if (kind === "butterfly") {
        const wing = Math.sin(tick * 0.09 + x) * 0.35 + 0.75;
        ctx.fillStyle = animal.id === "meadow-brown" ? "#8f6b45" : "#c48544";
        ctx.beginPath();
        ctx.ellipse(-0.9 * size, -1.2 * size, 1.2 * size * wing, 1.5 * size, -0.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.beginPath();
        ctx.ellipse(0.9 * size, -1.2 * size, 1.2 * size * wing, 1.5 * size, 0.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = "#4e3e2c";
        ctx.fillRect(-0.18 * size, -2.4 * size, 0.36 * size, 2.4 * size);
    } else if (kind === "bee") {
        ctx.fillStyle = "#d4a62e";
        ctx.beginPath();
        ctx.ellipse(0, -1.6 * size, 1.2 * size, 0.8 * size, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = "rgba(232,235,218,0.7)";
        ctx.beginPath();
        ctx.ellipse(-0.55 * size, -2.2 * size, 0.9 * size, 0.55 * size, -0.4, 0, Math.PI * 2);
        ctx.fill();
        ctx.beginPath();
        ctx.ellipse(0.55 * size, -2.2 * size, 0.9 * size, 0.55 * size, 0.4, 0, Math.PI * 2);
        ctx.fill();
    } else if (kind === "raptor") {
        ctx.strokeStyle = "#66523d";
        ctx.lineWidth = Math.max(0.6, 0.65 * size);
        ctx.beginPath();
        ctx.moveTo(-4 * size, -4 * size + bob);
        ctx.quadraticCurveTo(-1 * size, -2.8 * size + bob, 0, -3.6 * size + bob);
        ctx.quadraticCurveTo(1 * size, -2.8 * size + bob, 4 * size, -4 * size + bob);
        ctx.stroke();
    } else if (kind === "songbird" || kind === "ground-bird") {
        ctx.fillStyle = kind === "ground-bird" ? "#9a8762" : "#6d6754";
        ctx.beginPath();
        ctx.ellipse(0, -1.8 * size + bob, 1.5 * size, 1.05 * size, -0.1, 0, Math.PI * 2);
        ctx.fill();
        ctx.beginPath();
        ctx.arc(1.4 * size, -2.8 * size + bob, 0.65 * size, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = "#7a5e38";
        ctx.lineWidth = 0.4 * size;
        ctx.beginPath();
        ctx.moveTo(-0.3 * size, -0.7 * size);
        ctx.lineTo(-0.3 * size, 1.6 * size);
        ctx.moveTo(0.5 * size, -0.7 * size);
        ctx.lineTo(0.5 * size, 1.6 * size);
        ctx.stroke();
    } else if (kind === "mouse") {
        ctx.fillStyle = "#8c7655";
        ctx.beginPath();
        ctx.ellipse(0, -0.9 * size, 1.35 * size, 0.75 * size, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.beginPath();
        ctx.arc(1.1 * size, -1.4 * size, 0.5 * size, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = "#8c7655";
        ctx.lineWidth = 0.35 * size;
        ctx.beginPath();
        ctx.moveTo(-1.2 * size, -0.7 * size);
        ctx.quadraticCurveTo(-2.3 * size, -0.5 * size, -2.8 * size, 0.2 * size);
        ctx.stroke();
    } else if (kind === "cattle" || kind === "sheep" || kind === "goat" || kind === "horse") {
        const horse = kind === "horse";
        const sheep = kind === "sheep";
        const goat = kind === "goat";
        const body = horse ? "#6c5440" : sheep ? "#ddd8c6" : goat ? "#a18a67" : "#795540";
        ctx.fillStyle = body;
        if (sheep) {
            for (let index = 0; index < 3; index++) {
                ctx.beginPath();
                ctx.ellipse((index - 1) * 1.25 * size, -2.4 * size + bob, 1.8 * size, 1.35 * size, 0, 0, Math.PI * 2);
                ctx.fill();
            }
        } else {
            ctx.beginPath();
            ctx.ellipse(0, -2.6 * size + bob, 3.6 * size, 1.65 * size, 0, 0, Math.PI * 2);
            ctx.fill();
        }
        ctx.fillStyle = sheep ? "#6f604e" : body;
        ctx.beginPath();
        ctx.ellipse(3.1 * size, -3.5 * size + bob, 1.05 * size, 0.85 * size, horse ? 0.3 : 0.1, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillRect(-2.2 * size, -1.5 * size, 0.65 * size, 3.8 * size);
        ctx.fillRect(1.7 * size, -1.5 * size, 0.65 * size, 3.8 * size);
        if (goat || sheep) {
            ctx.strokeStyle = "#6d5b45";
            ctx.lineWidth = 0.4 * size;
            ctx.beginPath();
            ctx.moveTo(3.2 * size, -4.2 * size + bob);
            ctx.lineTo(4.1 * size, -5.8 * size + bob);
            ctx.stroke();
        }
    }
    ctx.restore();
}

export function drawGrasslandTree(ctx, px, py, cellPx, tree, profile, tick) {
    if (!tree) return;
    const s = cellPx / 48;
    const scale = Number(tree.scale) || 1;
    const x = px + (Number(tree.offsetX) || 0) * cellPx;
    const baseY = py + (Number(tree.offsetY) || 0) * cellPx + 4 * s;
    const sway = Math.sin(tick * 0.0016 + profile.visual.phase + x * 0.01) * 1.2 * s * (0.4 + profile.visual.windSway);
    const kind = tree.kind || "old";
    const hedge = kind === "hedge";
    const trunkHeight = (hedge ? 5 : 12) * s * scale;
    const crownY = baseY - trunkHeight * (hedge ? 0.62 : 0.86);
    const crownWidth = (hedge ? 8.2 : 6.8) * s * scale * (tree.crown || 0.7);
    const crownHeight = (hedge ? 4.2 : 5.2) * s * scale * (tree.crown || 0.7);
    const colour = tree.colours?.[profile.season] || profile.leafColour;
    const light = profile.season === "winter" ? "#ddd9ca" : profile.season === "autumn" ? "#c6a05d" : "#8daa61";
    ctx.save();
    ctx.globalAlpha = 0.92;
    ctx.strokeStyle = "#5e4832";
    ctx.fillStyle = "#5e4832";
    ctx.lineWidth = Math.max(0.8, (hedge ? 0.9 : 1.5) * s * scale);
    if (!hedge) {
        ctx.beginPath();
        ctx.moveTo(x - 0.8 * s, baseY);
        ctx.quadraticCurveTo(x + sway * 0.4, baseY - trunkHeight * 0.55, x + sway, crownY + crownHeight * 0.25);
        ctx.stroke();
        ctx.fillRect(x - 1.2 * s, baseY - 1.2 * s, 2.4 * s, 1.1 * s);
    }
    ctx.fillStyle = colour;
    ctx.beginPath();
    ctx.ellipse(x + sway, crownY, crownWidth, crownHeight, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = light;
    ctx.globalAlpha = 0.48;
    ctx.beginPath();
    ctx.ellipse(x + sway - crownWidth * 0.22, crownY - crownHeight * 0.28,
        crownWidth * 0.52, crownHeight * 0.46, -0.2, 0, Math.PI * 2);
    ctx.fill();
    ctx.globalAlpha = 0.92;
    if (kind === "fruit" && profile.season === "autumn") {
        ctx.fillStyle = "#b34f3d";
        for (let fruit = 0; fruit < 4; fruit++) {
            ctx.beginPath();
            ctx.arc(x + sway + (fruit - 1.5) * crownWidth * 0.26, crownY + (fruit % 2 ? 1 : -1) * crownHeight * 0.2,
                0.7 * s * scale, 0, Math.PI * 2);
            ctx.fill();
        }
    }
    if (profile.visual.snowCover > 0.18) {
        ctx.globalAlpha = Math.min(0.8, profile.visual.snowCover * 0.9);
        ctx.fillStyle = "#eef5f4";
        ctx.beginPath();
        ctx.ellipse(x + sway, crownY - crownHeight * 0.44, crownWidth * 0.68, crownHeight * 0.22, 0, 0, Math.PI * 2);
        ctx.fill();
    }
    ctx.restore();
}

export function drawGrassland(ctx, px, py, cellPx, profile, s1, s2, s3, tick, zoom, sun, dayOfYear, climateKey) {
    if (!profile) return;
    const s = cellPx / 48;
    const snow = profile.visual.snowCover;
    if (snow > 0.86) return;
    const use = profile.use;
    const density = Math.max(0.2, profile.sward.density);
    const tall = profile.sward.tall;
    const medium = profile.sward.medium;
    const useScale = use.overgrazed ? 0.34 : use.grazed ? 0.48 : use.mowed ? 0.54 : use.trampled ? 0.28 : 1;
    const localGap = Math.max(0, Math.min(0.7, Number(profile.vegetation?.gap) || 0));
    const bladeCount = Math.max(2, Math.min(8, Math.round((3 + density * 5) * (1 - localGap * 0.3))));
    const phase = profile.visual.phase;
    const grassList = profile.grasses.length ? profile.grasses : [{ colours: [profile.grassHex, profile.grassHex] }];
    ctx.save();
    // The sward base supplies the hill colour gradient and the broad seasonal
    // tint; the individual blades then break it up at close range.
    ctx.globalAlpha = 0.13 + density * 0.08;
    ctx.fillStyle = profile.grassHex;
    ctx.beginPath();
    ctx.ellipse(px, py + 2.5 * s, (5 + density * 3.4) * s, (2.2 + density * 1.4) * s, 0, 0, Math.PI * 2);
    ctx.fill();

    if (use.bareSoil) {
        ctx.globalAlpha = use.overgrazed ? 0.48 : 0.32;
        ctx.fillStyle = use.overgrazed ? "#8b7854" : "#aa9871";
        ctx.beginPath();
        ctx.ellipse(px + (s1 - 0.5) * 4 * s, py + 2.4 * s, (3.4 + density * 1.8) * s, 1.8 * s, 0, 0, Math.PI * 2);
        ctx.fill();
    }

    const seasonOffset = profile.seasonIndex;
    for (let index = 0; index < bladeCount; index++) {
        const grass = grassList[index % grassList.length];
        const colour = grass.colours?.[(seasonOffset + index) % 2] || profile.grassHex;
        const bladePhase = phase + index * 1.37 + py * 0.01;
        const wave = Math.sin(tick * 0.0024 + bladePhase + (px + py) * 0.006);
        const sway = wave * profile.visual.windSway * 2.7 * s;
        const heightScale = (tall ? 1 : medium ? 0.78 : 0.56)
            * Math.max(0.7, Math.min(1.3, Number(profile.vegetation?.heightScale) || 1));
        const bladeHeight = (3.4 + (index % 4) * 1.25) * s * heightScale * useScale;
        const baseY = py + 2.8 * s + (index % 2) * 0.8 * s;
        const offset = (index - (bladeCount - 1) / 2) * 1.28 * s;
        ctx.globalAlpha = (use.overgrazed ? 0.34 : 0.62) * (1 - snow * 0.78);
        ctx.strokeStyle = colour;
        ctx.lineWidth = Math.max(0.65, (tall ? 1.08 : 0.88) * s);
        ctx.beginPath();
        ctx.moveTo(px + offset, baseY);
        ctx.quadraticCurveTo(px + offset + sway * 0.28, baseY - bladeHeight * 0.55,
            px + offset + sway, baseY - bladeHeight);
        ctx.stroke();
    }

    // Use the locally bundled hand-drawn Grove ground sprites as sparse
    // foreground accents. The existing ecological profile still decides
    // whether a meadow is lush, grazed, blooming or bare; sprites only render
    // where that profile says living cover belongs.
    if (zoom >= 0.72 && !use.overgrazed && !use.mowed && !use.path) {
        if (s1 > 0.48) {
            drawIllustratedGroundSprite(ctx, {
                kind: "grass",
                px: px + (s1 - 0.5) * 8 * s,
                py: py + 3.2 * s,
                size: 0.68 * s,
                dayOfYear,
                seed: s2,
                alpha: 0.78,
            });
        }
        if (profile.bloom > 0.14 && s2 > 0.46) {
            drawIllustratedGroundSprite(ctx, {
                kind: profile.rarePlant && s3 > 0.78 ? "lavender" : "daisies",
                px: px + (s3 - 0.5) * 8.5 * s,
                py: py + 2.8 * s,
                size: 0.72 * s,
                dayOfYear,
                seed: s1 + s3,
                alpha: 0.88,
            });
        } else if (s3 > 0.86) {
            drawIllustratedGroundSprite(ctx, {
                kind: "clover",
                px: px + (s2 - 0.5) * 7 * s,
                py: py + 2.7 * s,
                size: 0.76 * s,
                dayOfYear,
                seed: s3,
                alpha: 0.82,
            });
        }
    }

    if (use.mowed) {
        ctx.globalAlpha = 0.32;
        ctx.strokeStyle = "#c1a96b";
        ctx.lineWidth = Math.max(0.45, 0.5 * s);
        for (let row = 0; row < 3; row++) {
            ctx.beginPath();
            ctx.moveTo(px - 5 * s, py + (row - 1) * 1.7 * s);
            ctx.lineTo(px + 5 * s, py + (row - 1) * 1.7 * s);
            ctx.stroke();
        }
    }

    if (use.path) {
        ctx.globalAlpha = 0.28;
        ctx.fillStyle = "#c9b68a";
        ctx.beginPath();
        ctx.ellipse(px, py + 2.8 * s, 7 * s, 1.5 * s, -0.12, 0, Math.PI * 2);
        ctx.fill();
        ctx.globalAlpha = 0.24;
        ctx.strokeStyle = "#9e8a62";
        ctx.lineWidth = Math.max(0.45, 0.45 * s);
        for (let rut = -1; rut <= 1; rut += 2) {
            ctx.beginPath();
            ctx.moveTo(px - 6 * s, py + 2.4 * s + rut * 0.55 * s);
            ctx.quadraticCurveTo(px, py + 2.1 * s + rut * 0.4 * s, px + 6 * s, py + 2.5 * s + rut * 0.5 * s);
            ctx.stroke();
        }
    }

    if (profile.bloom > 0.1 && profile.flowers.length && !use.overgrazed) {
        // A rare plant is part of the promise of 1.2.6.15. It arrives at the
        // end of the flower list, so a plain slice(0, 3) could hide it forever.
        // Put the rare flower first while keeping the per-tile cap at three.
        const flowerList = profile.rarePlant
            ? [profile.rarePlant, ...profile.flowers.filter(flower => flower.id !== profile.rarePlant.id)]
            : profile.flowers;
        const flowerCount = Math.min(3, flowerList.length);
        for (let index = 0; index < flowerCount; index++) {
            const flower = flowerList[index];
            const fx = px + ((index - (flowerCount - 1) / 2) * 3.5 + (s1 - 0.5) * 2.2) * s;
            const fy = py - (1.4 + index * 1.1 + density * 1.2) * s;
            drawMeadowFlower(ctx, fx, fy, s * (tall ? 1.06 : 0.9), flower, 0.76 + profile.visual.flowerGlow * 0.18, profile.visual.flowerGlow);
        }
    }

    if (profile.herbs.length) {
        const herbCount = Math.min(2, profile.herbs.length);
        for (let index = 0; index < herbCount; index++) {
            drawMeadowHerb(ctx, px + (index ? 3.2 : -4.2) * s, py - 0.4 * s, s * 0.92, profile.herbs[index]);
        }
    }

    if (profile.pollinator > 0.54 && profile.bloom > 0.16 && s3 > 0.36) {
        const wing = Math.sin(tick * 0.09 + s1 * 12) * 0.2 + 0.8;
        ctx.globalAlpha = 0.56;
        ctx.fillStyle = profile.flowers[0]?.colours?.[0] || "#d8aa3c";
        ctx.beginPath();
        ctx.ellipse(px + (s2 - 0.5) * 7 * s, py - 5 * s, 1.15 * s * wing, 1.35 * s, -0.35, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = "#6b593b";
        ctx.fillRect(px + (s2 - 0.5) * 7 * s - 0.12 * s, py - 6 * s, 0.24 * s, 2.3 * s);
    }

    if ((profile.hedge || profile.shrubPatches > 0.56) && s1 > 0.44) {
        drawShrub(ctx, px + (s2 - 0.5) * 6 * s, py - 0.8 * s, cellPx * 0.86, s1, s2, dayOfYear, climateKey);
    }
    if (profile.use.encroachment && s1 > 0.62) {
        drawMeadowSapling(ctx, px + (s2 - 0.5) * 7 * s, py + 1.2 * s, s, profile);
        if (s3 > 0.55) drawMeadowSapling(ctx, px - 3.6 * s, py + 2.4 * s, s * 0.84, profile);
    }
    if (profile.use.reforestation && s1 > 0.5) {
        drawMeadowSapling(ctx, px - 4.6 * s, py + 1.8 * s, s * 1.08, profile);
        drawMeadowSapling(ctx, px + 2.8 * s, py - 0.4 * s, s * 0.9, profile);
    }

    if (profile.landform.rocky && s1 > 0.58) drawRock(ctx, px, py, cellPx, zoom, false);

    if (profile.visual.dew > 0.24 && zoom >= 0.75) {
        ctx.globalAlpha = Math.min(0.72, profile.visual.dew * 0.8);
        ctx.fillStyle = "#eef4e9";
        for (let drop = 0; drop < 3; drop++) {
            ctx.beginPath();
            ctx.arc(px + (drop - 1) * 3.2 * s + (s1 - 0.5) * 2 * s, py - (1.8 + drop * 0.7) * s,
                Math.max(0.42, 0.5 * s), 0, Math.PI * 2);
            ctx.fill();
        }
    }
    if (profile.visual.mist > 0.2 && zoom >= 0.6) {
        ctx.globalAlpha = Math.min(0.22, profile.visual.mist * 0.19);
        ctx.fillStyle = "#dbe6df";
        ctx.beginPath();
        ctx.ellipse(px, py - 1.5 * s, 8 * s, 4.2 * s, 0, 0, Math.PI * 2);
        ctx.fill();
    }
    if (profile.visual.sunlight > 0.3 && profile.bloom > 0.12) {
        ctx.globalAlpha = Math.min(0.46, profile.visual.sunlight * 0.35);
        ctx.strokeStyle = "#f3dd9b";
        ctx.lineWidth = Math.max(0.5, 0.48 * s);
        ctx.beginPath();
        ctx.moveTo(px - 3 * s, py - 1 * s);
        ctx.lineTo(px - 2 * s, py - 4 * s);
        ctx.moveTo(px + 3 * s, py - 0.8 * s);
        ctx.lineTo(px + 3.6 * s, py - 3.5 * s);
        ctx.stroke();
    }
    ctx.restore();

    if (zoom >= 0.95 && s3 > 0.92 && profile.fauna.length) {
        // A meadow is not a single animal. Drawing only fauna[0] made foxes,
        // birds and insects unreachable whenever a deer or hare came first in
        // the list. Pick at most three distinct groups per tile: livestock is
        // preferred on grazed ground, then the next groups in profile order.
        // The cap keeps a close-up cluster bounded while making every group
        // visible across a meadow.
        const maxVisible = zoom >= 1.15 ? 3 : 2;
        const ordered = profile.use.grazed
            ? [...profile.fauna].sort((a, b) => Number(b.group === "livestock") - Number(a.group === "livestock"))
            : profile.fauna;
        const visibleFauna = [];
        const groups = new Set();
        for (const animal of ordered) {
            if (visibleFauna.length >= maxVisible) break;
            if (groups.has(animal.group)) continue;
            visibleFauna.push(animal);
            groups.add(animal.group);
        }
        for (let index = 0; index < visibleFauna.length; index++) {
            const spread = index === 0 ? 0 : (index === 1 ? 0.26 : -0.24);
            drawGrasslandFauna(
                ctx,
                px + (s1 - 0.5) * cellPx * 0.3 + spread * cellPx,
                py + (s2 - 0.5) * cellPx * 0.18 + (index === 2 ? 0.15 : 0) * cellPx,
                s * (index === 0 ? 1 : 0.82),
                visibleFauna[index],
                tick,
                profile.season,
            );
        }
    }
}

// A bounded animated overlay on top of the cached detail layer. Only wind is
// redrawn per frame: a small, fixed number of tall-grass tufts near the camera
// gives the meadow its wave motion without re-rasterising every planted tile.
//
// The overlay follows the presented frame clock, not the simulation tick. A
// tick only changes once per in-game day (750 ms at 1x), so using it made the
// grass and loose canopy leaves jump forward in visible steps. The optional
// `time` argument is for deterministic render tests; production leaves it out
// and gets a continuous performance clock even while the simulation is paused.
export const GRASSLAND_WIND_LIMITS = Object.freeze({ maxTufts: 44, maxExamined: 260 });

// The two loose leaves above a baked crown are presentation geometry, kept in
// one place so the batched fill and the geometry guard cannot drift apart.
export function canopyLeafEllipses({ px, y, sway, s }) {
    return [
        { x: px - 2.1 * s + sway * 0.42, y, rx: 1.55 * s, ry: 0.5 * s, rotation: -0.18 },
        { x: px + 2.6 * s + sway * 0.54, y: y - 2.4 * s, rx: 1.55 * s, ry: 0.5 * s, rotation: -0.42 },
    ];
}

// The animated overlay only needs four values from each tile: whether it can
// grow a tall tuft, its sway strength, its grass colour and its alpha. Deriving
// the complete ecology profile (grasses, trees, fauna, goods, soils, hazards)
// for every scanned tile on every rendered frame cost several milliseconds in
// the savanna. Cache those four visual values per tile and only recompute them
// when a real visual input changes. The map is hard-bounded; the key includes
// terrain, season, weather, wind and land-use revisions, so a regenerated map,
// a new day-bucket or a new building/road invalidates it.
const WIND_TILE_CACHE_LIMIT = 8192;
// A cold wind cache used to evaluate every visible swamp profile in one frame.
// On a 4x-throttled device that is a >50 ms main-thread task exactly when a
// realm becomes visible. Fill the cache cooperatively across frames instead:
// cached tufts still draw immediately, while new tiles are admitted within a
// small per-frame budget. The result settles visually in a few frames without
// ever blocking one frame on a whole viewport of ecosystem work.
const WIND_FILL_BUDGET_MS = 2;
let windTileCache = new Map();
let windTileCacheCount = 0;
// Nested maps key on the two integer coordinates directly. The old single
// map built a new "x|y" string for every examined tile on every frame; at
// 60 Hz that string stream was the largest young-generation allocation in
// the pan path and repeatedly forced a full collection.
function windCacheGet(cache, x, y) {
    const row = cache.get(x);
    return row ? row.get(y) : undefined;
}
function windCacheSet(cache, x, y, value) {
    let row = cache.get(x);
    if (!row) { row = new Map(); cache.set(x, row); }
    if (!row.has(y)) windTileCacheCount += 1;
    row.set(y, value);
}
function windCacheClear(cache) {
    cache.clear();
}
// The cache key changes whenever the coarse day bucket, weather or wind step
// changes (roughly every 1.5 s at 4x). Clearing the map emptied the whole
// viewport until the cooperative fill cursor reached each tile again, so tufts
// visibly blinked on those frames. Keep the previous generation as a fallback:
// every tile that was cached still draws immediately, the new generation is
// filled under the same 2 ms budget, and the old map is released on the next
// key change.
let windTilePreviousCache = new Map();
// The previous generation is a two-frame visual bridge, never a permanent
// store. Writing an old tuft into the new cache made it a hit forever, so a
// weather change could freeze the old sway and colour for the rest of the
// session. Draw from it for two frames while the new cache warms, then drop it
// and let the normal per-tile path recompute every remaining tile.
const WIND_FALLBACK_FRAMES = 2;
let windTileFallbackFrames = 0;
let windTileCacheKey = "";
let windTileStructureKey = "";
let windFillCursor = null;
let windFillKey = "";
const windTileCacheStats = { hits: 0, misses: 0, generation: 0 };

function endXForFill(bounds) {
    return bounds.endX;
}

function terrainContentSignature() {
    const sample = map => {
        if (!map || !map.length) return "";
        const middle = Math.floor(map.length / 2);
        return [map[0], map[middle], map[map.length - 1]]
            .map(value => Math.round((Number(value) || 0) * 1000)).join(",");
    };
    return sample(state.heightMap) + "|" + sample(state.moistureMap) + "|" + sample(state.temperatureMap);
}

// Read-only diagnostic for the renderer regression tests. It reports only
// counter values and the current cache size, never profile payloads.
export function grasslandWindCacheStats() {
    return { ...windTileCacheStats, size: windTileCacheCount, previousSize: windTilePreviousCache.size };
}

// `probe` is optional instrumentation for the headless renderer test. It is
// never allocated by the game loop; production calls pass no probe.
export function drawGrasslandWindOverlay(ctx, zoom, cam, canvas, probe = null, time = null) {
    const startedAt = performance.now();
    if (probe) { probe.examined = 0; probe.tufts = 0; probe.elapsedMs = 0; probe.cacheHits = 0; probe.cacheMisses = 0; probe.cacheFallbacks = 0; }
    if (!state.heightMap || zoom < 0.55) return;
    const cellPx = CELL * zoom;
    // The live wind layer fades in over a short camera distance instead of
    // popping into existence at one zoom value. Its alpha is the only visual
    // budget cost; the per-frame tuft and scan caps stay unchanged.
    const overlayFade = Math.max(0, Math.min(1, (zoom - 0.55) / 0.22));
    const forestChance = Math.max(0, Math.min(1, (zoom - 0.62) / 0.35));
    if (cellPx < 14) return;
    const sea = state.seaLevel ?? 0.33;
    const dayOfYear = Number.isFinite(Number(state.dayOfYear))
        ? Number(state.dayOfYear)
        : (Number(state.seasonIndex) || 0) * 100;
    const climateKey = state.worldOptions?.climate || "temperate";
    const hour = Number(state.timeOfDay);
    const tick = Number(state.tick) || 0;
    const animationSeconds = Number.isFinite(Number(time))
        ? Number(time)
        : performance.now() / 1000;
    // Reduced motion keeps the authored grass but holds it still instead of
    // replacing the overlay or disabling the wind pass for other settings.
    const motionSeconds = state.settings?.reduceMotion === true ? 0 : animationSeconds;
    const wind = windMultiplier();
    // Hurry the wave a little in a storm, but keep the frame clock continuous.
    const waveRate = 0.62 + Math.min(2.6, wind) * 0.22;
    const forests = state.worldOptions?.forests ?? 52;
    const bounds = visibleTileBounds({
        cellPx, cameraX: cam.x, cameraY: cam.y, width: canvas.width, height: canvas.height,
        worldWidth: worldW(), worldHeight: worldH(),
    });
    // A fixed lattice keeps the wind sample density continuous while the
    // per-frame tuft and examined caps still bound the work.
    const step = 2;
    const startX = Math.max(0, Math.floor(bounds.startX / step) * step);
    const startY = Math.max(0, Math.floor(bounds.startY / step) * step);
    let drawn = 0;
    let examined = 0;
    let cacheHits = 0;
    // Loose canopy leaves share one season colour, wind sway and zoom fade.
    // Batch their ellipses by style into a single fill instead of issuing two
    // fills for every forest tuft; the software Canvas2D cold-start path is
    // sensitive to those per-tuft fill calls even though the tuft cap is small.
    const canopyBatches = new Map();
    let canopyLeafCount = 0;
    let cacheMisses = 0;
    let cacheFallbacks = 0;
    const { maxTufts, maxExamined } = GRASSLAND_WIND_LIMITS;
    // The four cached visual values do not depend on the clock hour. Sway and
    // grass colour change with the season, weather and land use, so a coarse
    // day bucket and the real revision counters invalidate the tile cache.
    const dayBucket = Math.floor(dayOfYear / 8);
    const useBucket = Math.floor(tick / 400);
    // Structural inputs describe the world itself. A variant key (day bucket,
    // weather, wind step, land-use bucket) may reuse the previous generation
    // while the new one fills. Serving a tuft across a structural change would
    // paint last world's grass into a new forest, so that boundary still clears
    // both maps instead of falling back.
    const structureKey = [
        Number(state.worldSeed) || 0, worldW(), worldH(),
        Number(state.terrainPixW) || 0, Number(state.terrainPixH) || 0,
        Number(state.terrainVersion) || 0, Math.round(sea * 1000),
        climateKey, forests, Number(state.worldOptions?.aridity) || 0,
        terrainContentSignature(),
        Number(state.exploredRevision) || 0,
        Number(state.terrainCacheRevision) || 0,
        Number(state.roads?.revision) || 0,
        Number(state.buildingCollisionVersion) || 0,
        Math.floor((Number(state.forestVisualRevision) || 0) / 2000),
        Number(state.year) || 1, Number(state.seasonIndex) || 0,
    ].join("|");
    const nextCacheKey = structureKey + "|" + [
        dayBucket, state.weather || "clear", Math.round(wind * 20), useBucket,
    ].join("|");
    if (nextCacheKey !== windTileCacheKey) {
        const structureChanged = structureKey !== windTileStructureKey;
        windTilePreviousCache = structureChanged ? new Map() : windTileCache;
        windTileCache = new Map();
        windTileCacheCount = 0;
        windTileFallbackFrames = structureChanged ? 0 : WIND_FALLBACK_FRAMES;
        windTileStructureKey = structureKey;
        windTileCacheKey = nextCacheKey;
        windFillCursor = null;
        windFillKey = "";
        windTileCacheStats.generation += 1;
    }
    const fillKey = nextCacheKey + "|" + startX + "|" + endXForFill(bounds) + "|" + startY + "|" + bounds.endY + "|" + step;
    if (fillKey !== windFillKey) {
        windFillKey = fillKey;
        windFillCursor = null;
    }
    // The probe is the headless determinism/budget harness. It deliberately
    // scans the fixed viewport from the beginning in one bounded pass so two
    // identical calls emit identical commands. Production uses the cooperative
    // cursor below and may finish the cache over several frames.
    const deterministicProbe = Boolean(probe);
    if (deterministicProbe) windFillCursor = null;
    let x = windFillCursor?.x ?? startX;
    let y = windFillCursor?.y ?? startY;
    let stopped = false;
    ctx.save();
    outer: for (; x < bounds.endX && drawn < maxTufts && examined < maxExamined; x += step, y = startY) {
        for (; y < bounds.endY && drawn < maxTufts && examined < maxExamined; y += step) {
            if (!deterministicProbe && performance.now() - startedAt >= WIND_FILL_BUDGET_MS) {
                windFillCursor = { x, y };
                stopped = true;
                break outer;
            }
            examined += 1;
            if (!state.explored?.[x]?.[y]) continue;
            let tuft = windCacheGet(windTileCache, x, y);
            if (tuft === undefined && windTileFallbackFrames > 0) {
                const previous = windCacheGet(windTilePreviousCache, x, y);
                if (previous !== undefined) {
                    // Draw-only bridge. Do not insert: the new generation must
                    // still recompute this tile when its turn comes.
                    tuft = previous;
                    cacheHits += 1;
                    cacheFallbacks += 1;
                    windTileCacheStats.fallbacks = (Number(windTileCacheStats.fallbacks) || 0) + 1;
                }
            }
            if (tuft === undefined) {
                tuft = null;
                const h = getHeightAt(x + 0.5, y + 0.5);
                if (h >= sea + 0.03 && h <= sea + 0.52) {
                    const m = getMoistureAt(x + 0.5, y + 0.5);
                    const temp = getTemperatureAt(x + 0.5, y + 0.5);
                    const openSavanna = isSavannaSite(x + 0.5, y + 0.5, {
                        seed: Number(state.worldSeed) || 1, moisture: m, temperature: temp, height: h,
                        climate: climateKey, seaLevel: sea,
                    });
                    const openSwamp = isSwampSite(x + 0.5, y + 0.5, {
                        seed: Number(state.worldSeed) || 1, moisture: m, temperature: temp, height: h,
                        climate: climateKey, seaLevel: sea,
                    });
                    const openTaiga = isTaigaSite(x + 0.5, y + 0.5, {
                        seed: Number(state.worldSeed) || 1, moisture: m, temperature: temp, height: h,
                        climate: climateKey, seaLevel: sea,
                    }) && taigaOpenAt(x + 0.5, y + 0.5, {
                        seed: Number(state.worldSeed) || 1, moisture: m, temperature: temp, height: h,
                        climate: climateKey, seaLevel: sea,
                    });
                    const forested = !openSwamp && !openSavanna && !openTaiga
                        && forestPotentialAt({ moisture: m, height: h, forests, rockLine: 0.92 })
                        && !forestClearingAt(x, y, {
                            seed: Number(state.worldSeed) || 1, moisture: m, height: h, forests, rockLine: 0.92,
                        });
                    if (!forested) {
                        const windContext = {
                            seed: Number(state.worldSeed) || 1, moisture: m, temperature: temp, height: h,
                            climate: climateKey, aridity: state.worldOptions?.aridity ?? 50, forests, seaLevel: sea,
                            dayOfYear, year: Number(state.year) || 1,
                            hour: Number.isFinite(hour) ? hour : 12, weather: state.weather || "clear", wind,
                            use: grasslandUseAt(x, y),
                        };
                        if (openSwamp) {
                            // Wetland tiles are the whole population of the swamp
                            // climate. Asking for their complete profile here built
                            // every flora, fauna, goods and feature collection for a
                            // viewport of tiles that the overlay only reads two
                            // numbers from. The dedicated query returns exactly the
                            // same visible sway and reed colour, and lets the fill
                            // stay inside its 2 ms frame budget.
                            const swampTuft = swampWindTuftAt(x + 0.5, y + 0.5, windContext);
                            if (swampTuft) tuft = swampTuft;
                        } else {
                            const tundraWind = isTundraSite(x + 0.5, y + 0.5, windContext)
                                ? tundraProfileAt(x + 0.5, y + 0.5, windContext)
                                : null;
                            const taigaWind = !tundraWind && isTaigaSite(x + 0.5, y + 0.5, windContext)
                                ? taigaProfileAt(x + 0.5, y + 0.5, windContext)
                                : null;
                            const desertWind = !tundraWind && !taigaWind && isDesertSite(x + 0.5, y + 0.5, windContext)
                                ? desertProfileAt(x + 0.5, y + 0.5, windContext)
                                : null;
                            const steppeWind = !tundraWind && !taigaWind && !desertWind && isSteppeSite(x + 0.5, y + 0.5, windContext)
                                ? steppeProfileAt(x + 0.5, y + 0.5, windContext)
                                : null;
                            const savannaWind = !tundraWind && !taigaWind && !desertWind && !steppeWind && openSavanna
                                ? savannaProfileAt(x + 0.5, y + 0.5, windContext)
                                : null;
                            const profile = tundraWind || taigaWind || savannaWind || desertWind || steppeWind || grasslandProfileAt(x + 0.5, y + 0.5, windContext);
                            if ((profile.sward?.tall || profile.desert || profile.tundra || profile.taiga || profile.savanna)
                                && profile.visual.windSway >= 0.14) {
                                tuft = { sway: profile.visual.windSway, colour: profile.grassHex };
                            }
                        }
                    } else if (((x * 13 + y * 7) & 3) === 0) {
                        // The detailed canopy is baked into the terrain cache, but
                        // the forest floor still moves every frame. A sparse
                        // understory blade keeps the wood visibly alive in wind
                        // without duplicating a tree or touching the cache. Cache
                        // the stable candidate and apply the zoom fade at draw
                        // time; putting the fade in the key rebuilt the whole
                        // viewport up to twenty times while zooming.
                        const seasonIndex = Math.max(0, Math.min(3, Number(state.seasonIndex) || 0));
                        const forestColour = seasonIndex === 2 ? "#75613a"
                            : seasonIndex === 3 ? "#71805e"
                                : seasonIndex === 0 ? "#587f40" : "#466f36";
                        tuft = {
                            sway: 0.52 + Math.max(0, wind - 1) * 0.12,
                            colour: forestColour,
                            forest: true,
                        };
                    }
                }
                if (windTileCacheCount >= WIND_TILE_CACHE_LIMIT) {
                    windCacheClear(windTileCache);
                    windTileCacheCount = 0;
                    windTileCacheStats.generation += 1;
                }
                windCacheSet(windTileCache, x, y, tuft);
                cacheMisses += 1;
            } else {
                cacheHits += 1;
            }
            if (!tuft) continue;
            const s = cellPx / 48;
            const px = x * cellPx - cam.x + cellPx * (0.28 + ((x * 7 + y * 3) % 10) / 22);
            const py = y * cellPx - cam.y + cellPx * (0.35 + ((x * 3 + y * 7) % 10) / 28);
            if (px < -10 || py < -10 || px > canvas.width + 10 || py > canvas.height + 10) continue;
            const wave = Math.sin(motionSeconds * waveRate + x * 0.17 + y * 0.11);
            const sway = wave * (2.6 + tuft.sway * 3.4) * s;
            if (tuft.forest) {
                if (forestChance <= 0
                    || ((x * 29 + y * 17) % 100) / 100 >= forestChance) continue;
                // Two low fronds, not a second canopy. They sit at the forest
                // floor so a moving wood reads even while its baked crowns are
                // waiting for the next settled rebuild.
                ctx.globalAlpha = (0.16 + tuft.sway * 0.11) * overlayFade;
                ctx.strokeStyle = tuft.colour;
                ctx.lineWidth = Math.max(0.55, 0.62 * s);
                ctx.beginPath();
                ctx.moveTo(px - 1.6 * s, py + 2.6 * s);
                ctx.quadraticCurveTo(px - 1.2 * s + sway * 0.38, py - 1.4 * s, px - 2.2 * s + sway * 0.9, py - 4.8 * s);
                ctx.moveTo(px + 1.4 * s, py + 2.4 * s);
                ctx.quadraticCurveTo(px + 1.8 * s + sway * 0.3, py - 1.2 * s, px + 2 * s + sway * 0.7, py - 3.8 * s);
                ctx.stroke();
                if (tuft.sway > 0.55 && s > 1.1) {
                    ctx.globalAlpha = (0.2 + tuft.sway * 0.1) * overlayFade;
                    ctx.fillStyle = tuft.colour;
                    ctx.beginPath();
                    ctx.ellipse(px + sway * 0.8, py - 2.2 * s, 1.5 * s, 0.55 * s, -0.35, 0, Math.PI * 2);
                    ctx.fill();
                }
                // The canopy is baked into the terrain raster, but a few loose
                // leaf clusters above it still catch the same wind tick. This
                // keeps a wood visibly alive at rooftop distance without a
                // second per-frame tree pass or a cache rebuild.
                const canopyFade = Math.max(0, Math.min(1, (s - 0.45) / 0.5));
                if (canopyFade > 0.01) {
                    const alpha = (0.18 + tuft.sway * 0.12) * overlayFade * canopyFade;
                    const style = tuft.colour + "|" + alpha.toFixed(3);
                    let batch = canopyBatches.get(style);
                    if (!batch) {
                        batch = { alpha, colour: tuft.colour, leaves: [] };
                        canopyBatches.set(style, batch);
                    }
                    batch.leaves.push({
                        px,
                        y: py - cellPx * (0.52 + ((x * 3 + y * 5) % 7) * 0.035),
                        sway, s,
                    });
                    canopyLeafCount += 1;
                }
            } else {
                ctx.globalAlpha = (0.2 + tuft.sway * 0.16) * overlayFade;
                ctx.strokeStyle = tuft.colour;
                ctx.lineWidth = Math.max(0.7, 0.8 * s);
                ctx.beginPath();
                ctx.moveTo(px - 2.2 * s, py + 3 * s);
                ctx.quadraticCurveTo(px - 1.2 * s + sway * 0.4, py - 2 * s, px - 1.4 * s + sway, py - 6.2 * s);
                ctx.moveTo(px + 1.8 * s, py + 3 * s);
                ctx.quadraticCurveTo(px + 2.4 * s + sway * 0.35, py - 1.5 * s, px + 2.1 * s + sway * 0.82, py - 5.2 * s);
                ctx.stroke();
            }
            drawn += 1;
        }
    }
    for (const batch of canopyBatches.values()) {
        ctx.globalAlpha = batch.alpha;
        ctx.fillStyle = batch.colour;
        ctx.beginPath();
        for (const leaf of batch.leaves) {
            // Two loose leaves on opposite sides of the baked crown. They stay
            // in one path per style so the whole canopy costs one fill per
            // frame in the normal single-season case.
            for (const ellipse of canopyLeafEllipses(leaf)) {
                ctx.ellipse(ellipse.x, ellipse.y, ellipse.rx, ellipse.ry,
                    ellipse.rotation, 0, Math.PI * 2);
            }
        }
        ctx.fill();
    }
    ctx.restore();
    if (!stopped) windFillCursor = null;
    if (windTileFallbackFrames > 0) windTileFallbackFrames -= 1;
    if (windTileFallbackFrames === 0) windCacheClear(windTilePreviousCache);
    windTileCacheStats.hits += cacheHits;
    windTileCacheStats.misses += cacheMisses;
    if (probe) {
        probe.examined = examined;
        probe.tufts = drawn;
        probe.elapsedMs = performance.now() - startedAt;
        probe.cacheHits = cacheHits;
        probe.cacheMisses = cacheMisses;
        probe.cacheFallbacks = cacheFallbacks;
        probe.cacheSize = windTileCache.size;
        probe.cacheGeneration = windTileCacheStats.generation;
        probe.canopyLeaves = canopyLeafCount;
        probe.canopyBatches = canopyBatches.size;
        probe.canopyFirstLeaf = canopyBatches.values().next().value?.leaves[0] ?? null;
    }
}

function drawSnowTuft(ctx, px, py, cellPx, s1) {
    const s = cellPx / 48;
    ctx.fillStyle = "rgba(236,242,246,0.5)";
    ctx.beginPath();
    ctx.ellipse(px, py + 2 * s, (4 + s1 * 5) * s, 2.2 * s, 0, 0, Math.PI * 2);
    ctx.fill();
}
