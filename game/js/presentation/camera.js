// Camera, zoom interpolation and world/screen coordinate conversion.

import {
    WORLD_W, WORLD_H, CELL,
    ZOOM_MIN, ZOOM_MAX, ZOOM_SPEED, ZOOM_LERP,
    ZOOM_THRESHOLD_DISTRICTS, ZOOM_THRESHOLD_ROOFTOPS, ZOOM_THRESHOLD_INTERIORS,
    ZOOM_THRESHOLD_GROUND
} from '../core/config.js';
import { state } from '../core/state.js';
import { TYPE } from '../core/types.js';
import {
    ZOOM_PRESETS,
    clampZoom,
    resolveZoomLevel,
    interpolateZoom,
    cameraOffsetForAnchor
} from '../core/zoom-model.js';
import { paceEntityLodZoom } from '../core/entity-lod.js';
import { frontierEnabled } from '../world/frontier.js';
import { tileAtWorld, WORLD_COORD_LIMIT } from '../world/coordinates.js';
import { terrainRasterViewForFallback } from './rendering/terrain.js';
import { isLowEndRenderProfile } from './weak-pan.js';
import { rememberStreamingJump, collectImportantPlaces, playerWorldPosition } from '../world/chunk-streamer.js';

// The residency budget is measured at this floor: on a 4K viewport the far
// tier stays under 160 chunks, and a 1080p viewport stays near 50.
export const ENDLESS_ZOOM_MIN = 0.18;
// One canvas pixel per device pixel is the most a phone needs: modern phones
// ship DPR 2-3, and rendering all three device pixels costs more than the
// player can see at map distance. The cap keeps the 600x900 DPR 2 target at a
// true 2x backing store while stopping a DPR 3 phone from paying 9x the CSS
// raster cost.
export const MAX_RENDER_SCALE = 2;
let requestedRenderScale = 1;

// A viewport change resizes both canvases, which clears the terrain bitmap.
// Keep one copy of the last complete raster over the stage until the new detail
// layer has fully painted. Without it the visible cold build shows its dark
// fill and band edges through the bottom of the map.
function removeTerrainResizeFallback() {
    const fallback = state.terrainResizeFallback;
    if (fallback?.isConnected) fallback.remove();
    state.terrainResizeFallback = null;
}

function preserveTerrainSurface(terrainCanvas, targetWidth, targetHeight) {
    if (!terrainCanvas || !terrainCanvas.width || !terrainCanvas.height) return;
    // A build is already in flight. Keep the older fallback instead of copying
    // a blank or half-painted surface over it when the player resizes again.
    if (state.terrainResizeFallback?.isConnected) return;
    if (terrainCanvas.style.opacity === "0" || terrainCanvas.style.visibility === "hidden") return;
    // Mixed or empty pixels have no single authoring view to follow the camera.
    if (!terrainRasterViewForFallback()) return;
    let fallback = state.terrainResizeFallback;
    if (!fallback?.isConnected) {
        fallback = document.createElement("canvas");
        fallback.className = "terrain-resize-fallback";
        fallback.setAttribute("aria-hidden", "true");
        fallback.style.cssText = "position:absolute;inset:0;display:block;width:100%;height:100%;z-index:0;pointer-events:none";
        terrainCanvas.parentElement?.insertBefore(fallback, terrainCanvas);
        state.terrainResizeFallback = fallback;
    }
    // Scale the preserved ground to the new interaction backing size. Keeping
    // it at the old full-DPR size made the interior look sharp while the strips
    // painted at the moving render scale looked soft, which showed up as a
    // vertical quality seam during the first low-end pan after rest sharpening.
    const keepWidth = Math.max(1, Math.round(Number(targetWidth) || terrainCanvas.width));
    const keepHeight = Math.max(1, Math.round(Number(targetHeight) || terrainCanvas.height));
    fallback.width = keepWidth;
    fallback.height = keepHeight;
    const context = fallback.getContext("2d", { alpha: false });
    if (!context) {
        fallback.remove();
        state.terrainResizeFallback = null;
        return;
    }
    context.imageSmoothingEnabled = true;
    context.imageSmoothingQuality = "low";
    context.drawImage(terrainCanvas, 0, 0, keepWidth, keepHeight);
    fallback.style.opacity = "1";
    fallback.style.visibility = "visible";
    // The resized surface starts as opaque black with alpha:false. Hide it
    // until the offscreen rebuild is copied in whole, otherwise it covers the
    // preserved ground and shows the dark cold-build fill.
    terrainCanvas.style.opacity = "0";
    terrainCanvas.style.visibility = "hidden";
    // A plate left over from the old viewport would sit above this ground copy.
    // Hide it now: the resize frame must show real terrain, not atlas contours.
    document.querySelectorAll(".tabletop-plate-layer").forEach(layer => {
        layer.style.display = "none";
        layer.style.opacity = "0";
    });
}

function browserDevicePixelRatio() {
    const value = Number(globalThis.devicePixelRatio);
    return Number.isFinite(value) && value > 0 ? value : 1;
}

// Settings are a fraction of the device's native pixels, not of CSS pixels.
// 100% therefore means "one backing pixel per device pixel" (capped at 2x).
// Below the half-quality point the device multiplier is deliberately not
// earned, and it ramps in linearly from 50% to 100%. On a DPR 2 phone that
// makes 70% resolve to 0.98x CSS while 100% stays a full 2x raster. The 70%
// low-end path therefore keeps the shipped frame budget instead of paying the
// full pixel cost; the default path is the one that ends the 1x CSS blur.
// Browsers can report a DPR below 1 through page zoom; that must not make the
// map softer than the existing 1x CSS floor.
export function renderScaleForSetting(setting, devicePixelRatio = browserDevicePixelRatio()) {
    const base = Math.max(0.25, Math.min(1, Number(setting) || 1));
    const density = Math.min(MAX_RENDER_SCALE, Math.max(1, Number(devicePixelRatio) || 1));
    const deviceShare = 1 + (density - 1) * Math.max(0, Math.min(1, (base - 0.5) / 0.5));
    return Math.max(0.25, Math.min(MAX_RENDER_SCALE, base * deviceShare));
}

// The interaction raster for a saved quality fraction. At 100 % on a DPR 2
// display the full device-density raster is 2x CSS (four times the pixels of a
// 1x raster); on a weak device (the low-end class the chunk planner already
// budgets for: four or fewer hardware threads or a very small reported memory)
// that is a software-raster frame of 100 ms and more. A weak device therefore
// interacts at CSS density and keeps the device density for the settled rest
// raster the game loop promotes to (the same rest promotion the 70 % preset
// already uses). Desktop DPR 1 displays, the low-end preset (85 % and below)
// and strong devices keep their full raster. The player's saved setting is
// never rewritten.
export function adaptiveRenderScaleForSetting(setting, devicePixelRatio = browserDevicePixelRatio(), nav = globalThis.navigator || {}) {
    const full = renderScaleForSetting(setting, devicePixelRatio);
    if (full <= 1.0001) return full;
    const base = Math.max(0.25, Math.min(1, Number(setting) || 1));
    if (base <= 0.85) return full;
    const cores = Number(nav.hardwareConcurrency) || 8;
    const memory = Number(nav.deviceMemory) || 8;
    return cores <= 4 || memory <= 2 ? Math.min(full, 1) : full;
}

// True when the rest promotion in the game loop has a higher device-density
// raster to promote to: the low-end quality preset below the device density, or
// the adaptive interaction raster of a weak high-DPR device at a full-quality
// setting.
export function restSharpPromotionAvailable(devicePixelRatio = browserDevicePixelRatio(), nav = globalThis.navigator || {}) {
    const full = Math.min(MAX_RENDER_SCALE, Math.max(1, Number(devicePixelRatio) || 1));
    if (!(full > requestedRenderScale + 0.0001)) return false;
    if (requestedRenderScale <= 0.85) return true;
    return adaptiveRenderScaleForSetting(requestedRenderScale, devicePixelRatio, nav) < full - 0.0001;
}

export function worldMinZoom() {
    return frontierEnabled() ? ENDLESS_ZOOM_MIN : ZOOM_MIN;
}

const ZOOM_THRESHOLDS = {
    district: ZOOM_THRESHOLD_DISTRICTS,
    rooftops: ZOOM_THRESHOLD_ROOFTOPS,
    interiors: ZOOM_THRESHOLD_INTERIORS,
    ground: ZOOM_THRESHOLD_GROUND
};

function activeRenderScale() {
    return Number(state.renderScale) || 1;
}

function cssViewportSize() {
    const canvas = state.canvas;
    const rect = canvas?.parentElement?.getBoundingClientRect?.();
    return {
        width: Math.max(1, Math.floor(rect?.width || canvas?.clientWidth || 1)),
        height: Math.max(1, Math.floor(rect?.height || canvas?.clientHeight || 1))
    };
}

export function updateCamera(deltaSeconds = 1 / 60) {
    const rawZoom = interpolateZoom(state.zoom, state.zoomTarget, deltaSeconds, ZOOM_LERP);
    // A preset jump is fast enough to cross a handoff window in one frame. Pace
    // the fallback on shared gates so the player always sees the blend play.
    const minZoom = worldMinZoom() * activeRenderScale();
    if (frontierEnabled() && state.zoomTarget < minZoom) state.zoomTarget = minZoom;
    state.zoom = paceEntityLodZoom(state.zoom, rawZoom, state.zoomTarget, activeRenderScale());

    if (state.zoomAnchor) {
        const anchor = state.zoomAnchor;
        state.camera.x = cameraOffsetForAnchor(anchor.worldX, anchor.screenX, CELL, state.zoom);
        state.camera.y = cameraOffsetForAnchor(anchor.worldY, anchor.screenY, CELL, state.zoom);

        if (state.zoom === state.zoomTarget) {
            state.zoomAnchor = null;
        }
    }

    state.zoomLevel = resolveZoomLevel(state.zoom / activeRenderScale(), ZOOM_THRESHOLDS);
    clampCamera();
}

export function setZoomTarget(targetZoom, screenX, screenY) {
    const canvas = state.canvas;
    if (!canvas) return;

    const scale = activeRenderScale();
    const view = cssViewportSize();
    const anchorX = Number.isFinite(screenX) ? screenX : view.width / 2;
    const anchorY = Number.isFinite(screenY) ? screenY : view.height / 2;
    const worldAnchor = screenToWorld(anchorX, anchorY);

    state.zoomTarget = clampZoom(targetZoom, worldMinZoom(), ZOOM_MAX) * scale;
    state.zoomAnchor = {
        worldX: worldAnchor.x,
        worldY: worldAnchor.y,
        screenX: anchorX * scale,
        screenY: anchorY * scale
    };
}

export function applyZoomDelta(delta, mouseScreenX, mouseScreenY) {
    if (!Number.isFinite(delta) || delta === 0) return;
    const scale = activeRenderScale();
    const target = (state.zoomTarget / scale) * Math.exp(-delta * ZOOM_SPEED);
    setZoomTarget(target, mouseScreenX, mouseScreenY);
}

export function setZoomLevel(level) {
    const index = Number(level) - 1;
    if (!Number.isInteger(index) || index < 0 || index >= ZOOM_PRESETS.length) {
        throw new RangeError("Zoom level must be between 1 and 5.");
    }
    setZoomTarget(ZOOM_PRESETS[index]);
}

export function clampCamera() {
    if (!state.canvas) return;

    const viewportW = state.canvas.width;
    const viewportH = state.canvas.height;
    if (frontierEnabled()) {
        // The founded realm is a start region, not a camera cage. The limit is
        // a safe-integer guard far outside any reachable journey, not a border.
        const limitX = WORLD_COORD_LIMIT * CELL * state.zoom;
        const limitY = WORLD_COORD_LIMIT * CELL * state.zoom;
        state.camera.x = Math.max(-limitX, Math.min(state.camera.x, limitX - viewportW));
        state.camera.y = Math.max(-limitY, Math.min(state.camera.y, limitY - viewportH));
        return;
    }

    const worldPixelW = (Number(state.worldW)||WORLD_W) * CELL * state.zoom;
    const worldPixelH = (Number(state.worldH)||WORLD_H) * CELL * state.zoom;

    if (worldPixelW <= viewportW) {
        state.camera.x = (worldPixelW - viewportW) / 2;
    } else {
        state.camera.x = Math.max(0, Math.min(state.camera.x, worldPixelW - viewportW));
    }

    if (worldPixelH <= viewportH) {
        state.camera.y = (worldPixelH - viewportH) / 2;
    } else {
        state.camera.y = Math.max(0, Math.min(state.camera.y, worldPixelH - viewportH));
    }
}

// On phones the hand dock covers the lower part of the stage, so the opening
// view is raised by roughly half the dock height to keep the keep in sight.
function openingViewBias() {
    if (typeof window === "undefined") return 0;
    return (window.innerWidth <= 560 ? 88 : 0) * activeRenderScale();
}

// Fast jump to any signed world tile. The camera only clamps at the numeric
// safe guard, so known places and far coordinates behave the same way.
export function jumpCameraToTile(tx, ty, { zoom = null, biasY = 0, source = 'jump' } = {}) {
    if (!state.canvas) return false;
    const tileX = Number(tx), tileY = Number(ty);
    if (!Number.isFinite(tileX) || !Number.isFinite(tileY)) return false;
    const limit = WORLD_COORD_LIMIT;
    if (Math.abs(tileX) > limit + 1 || Math.abs(tileY) > limit + 1) return false;
    if (Number.isFinite(zoom)) {
        const scale = activeRenderScale();
        const nextZoom = clampZoom(zoom, worldMinZoom(), ZOOM_MAX) * scale;
        state.zoom = nextZoom;
        state.zoomTarget = nextZoom;
        state.zoomAnchor = null;
        state.zoomLevel = resolveZoomLevel(nextZoom / scale, ZOOM_THRESHOLDS);
    }
    const scale = CELL * state.zoom;
    state.zoomAnchor = null;
    state.camera.x = (tileX + 0.5) * scale - state.canvas.width / 2;
    state.camera.y = (tileY + 0.5) * scale - state.canvas.height / 2 + (Number(biasY) || 0);
    clampCamera();
    rememberStreamingJump();
    state.lastCameraJump = {
        x: tileX, y: tileY, zoom: state.zoom,
        source, at: typeof performance !== 'undefined' ? performance.now() : Date.now(),
    };
    if (typeof document !== 'undefined' && typeof CustomEvent === 'function') {
        document.dispatchEvent(new CustomEvent('kac:camera-jump', { detail: state.lastCameraJump }));
    }
    return true;
}

export function jumpCameraToKnownPlace(placeOrId, opts = {}) {
    const id = typeof placeOrId === 'string' ? placeOrId : placeOrId?.id;
    const places = collectImportantPlaces();
    const place = typeof placeOrId === 'object' && placeOrId ? placeOrId : places.find(item => item.id === id);
    if (!place) return false;
    const zoom = Number.isFinite(opts.zoom) ? opts.zoom
        : (state.zoom < 0.3 ? 0.3 : state.zoom);
    return jumpCameraToTile(place.x, place.y, { zoom, biasY: opts.biasY || 0, source: opts.source || place.kind || 'place' });
}

// Return to the player's settlement. The founded keep is the anchor when it
// exists; old test fixtures without a keep keep the rectangle-centre path.
export function returnToSettlement(opts = {}) {
    const player = playerWorldPosition();
    const keep = Array.isArray(state.entities)
        ? state.entities.find(entity => entity && !entity.dead && entity.type === TYPE.KEEP)
        : null;
    if (!keep) {
        centerCamera();
        rememberStreamingJump();
        return false;
    }
    const bias = Number.isFinite(opts.biasY) ? opts.biasY : openingViewBias();
    return jumpCameraToTile(Number(keep.x), Number(keep.y), {
        zoom: Number.isFinite(opts.zoom) ? opts.zoom : Math.max(Number(state.zoom) || 1, 0.3),
        biasY: bias,
        source: 'settlement',
    });
}

export function centerCamera() {
    if (!state.canvas) return;
    state.camera.x = (Number(state.worldW)||WORLD_W) * CELL * state.zoom / 2 - state.canvas.width / 2;
    state.camera.y = (Number(state.worldH)||WORLD_H) * CELL * state.zoom / 2 - state.canvas.height / 2 + openingViewBias();
    clampCamera();
    // If a zoom animation is still running, keep the newly centred realm as
    // its anchor. A stale anchor would otherwise pull the camera back to the
    // old frontier position on the next frame.
    if (state.zoomAnchor) {
        const scale = CELL * state.zoom;
        if (scale > 0) {
            state.zoomAnchor = {
                worldX: (state.camera.x + state.canvas.width / 2) / scale,
                worldY: (state.camera.y + state.canvas.height / 2) / scale,
                screenX: state.canvas.width / 2,
                screenY: state.canvas.height / 2,
            };
        } else {
            state.zoomAnchor = null;
        }
    }
}

export function resize() {
    if (!state.canvas) return;

    // A window resize can also change the reported device pixel ratio (browser
    // zoom, a dragged window between monitors). Recompute the backing store
    // before laying out the new CSS viewport so the map never stays at the old
    // density after the player changes screens or zoom.
    const expectedScale = adaptiveRenderScaleForSetting(requestedRenderScale);
    if (Math.abs(expectedScale - activeRenderScale()) > 0.0001) {
        setRenderScale(requestedRenderScale);
    }

    const view = cssViewportSize();
    const scale = activeRenderScale();
    const width = Math.max(1, Math.round(view.width * scale));
    const height = Math.max(1, Math.round(view.height * scale));

    const oldWidth = state.canvas.width;
    const oldHeight = state.canvas.height;
    const centerWorldX = oldWidth > 0 ? (state.camera.x + oldWidth / 2) / (CELL * state.zoom) : (Number(state.worldW)||WORLD_W) / 2;
    const centerWorldY = oldHeight > 0 ? (state.camera.y + oldHeight / 2) / (CELL * state.zoom) : (Number(state.worldH)||WORLD_H) / 2;

    const terrainCanvas = state.terrainCanvasEl || document.getElementById("terrain-canvas");
    if (state.canvas.width !== width || state.canvas.height !== height
        || (terrainCanvas && (terrainCanvas.width !== width || terrainCanvas.height !== height))) {
        // A resize changes screen coordinates; preserve the view centre and release a cursor anchor.
        state.zoomAnchor = null;
        preserveTerrainSurface(terrainCanvas);
        state.canvas.width = width;
        state.canvas.height = height;
        if (terrainCanvas) {
            terrainCanvas.width = width;
            terrainCanvas.height = height;
        }
        state.camera.x = centerWorldX * CELL * state.zoom - width / 2;
        state.camera.y = centerWorldY * CELL * state.zoom - height / 2;
        clampCamera();
    }
}

// The internal resolution. The canvas CSS size stays full; zoom and camera are
// stored in backing pixels, so the same world region is visible at every scale
// and all drawing code keeps one coordinate system. The configured fraction is
// multiplied by the device pixel ratio, capped at MAX_RENDER_SCALE.
export function setRenderScale(nextScale) {
    requestedRenderScale = Math.max(0.25, Math.min(1, Number(nextScale) || 1));
    applyRenderScale(adaptiveRenderScaleForSetting(requestedRenderScale));
}

// Promote the live backing without rewriting the player's saved quality
// setting. The low-end rest path uses this to reach the device density once
// the view settles; setRenderScale() remains the settings-owner API and will
// demote back to the configured fraction.
export function setRestSharpRenderScale(activeScale) {
    applyRenderScale(Math.max(0.25, Math.min(MAX_RENDER_SCALE, Number(activeScale) || 1)));
}

// The low-end CSS presentation (no full-stage backdrop blur, no scanline/vignette
// grain layer) follows the same render profile as the world passes. A backing
// density change from the rest promotion or its demotion updates it here so a
// settled full-density still gets the full presentation back.
function syncPerformanceModeClass() {
    if (typeof document === "undefined" || !document.documentElement) return;
    document.documentElement.classList.toggle("ui-performance-mode", isLowEndRenderProfile());
}

function applyRenderScale(scale) {
    const canvas = state.canvas;
    if (!canvas) {
        state.renderScale = scale;
        syncPerformanceModeClass();
        return;
    }
    const previous = activeRenderScale();
    if (scale === previous) return;

    const centerWorldX = (state.camera.x + canvas.width / 2) / (CELL * state.zoom);
    const centerWorldY = (state.camera.y + canvas.height / 2) / (CELL * state.zoom);
    const ratio = scale / previous;

    const view = cssViewportSize();
    const width = Math.max(1, Math.round(view.width * scale));
    const height = Math.max(1, Math.round(view.height * scale));
    const terrainCanvas = state.terrainCanvasEl || document.getElementById("terrain-canvas");
    // Preserve before changing the live zoom and scale: the fallback pixels
    // still belong to the old raster view.
    preserveTerrainSurface(terrainCanvas, width, height);
    state.renderScale = scale;
    state.zoom *= ratio;
    state.zoomTarget *= ratio;
    canvas.width = width;
    canvas.height = height;
    if (terrainCanvas) {
        terrainCanvas.width = width;
        terrainCanvas.height = height;
    }
    state.camera.x = centerWorldX * CELL * state.zoom - width / 2;
    state.camera.y = centerWorldY * CELL * state.zoom - height / 2;
    // A backing-density change (rest-sharp promotion or demotion) must keep an
    // active wheel/pinch anchor. Screen coordinates are stored in backing
    // pixels, so scale them with the canvas; dropping the anchor made the rest
    // of a phone wheel zoom pivot on the top-left corner and threw the view
    // several tiles sideways.
    if (state.zoomAnchor) {
        state.zoomAnchor = {
            ...state.zoomAnchor,
            screenX: state.zoomAnchor.screenX * ratio,
            screenY: state.zoomAnchor.screenY * ratio,
        };
    }
    state.zoomLevel = resolveZoomLevel(state.zoom / scale, ZOOM_THRESHOLDS);
    clampCamera();
    syncPerformanceModeClass();
}

// Read-only diagnostics for proofs: the saved fraction and the effective
// backing pixels per CSS pixel.
export function renderScaleDiagnostics() {
    return {
        requested: requestedRenderScale,
        effective: activeRenderScale(),
        devicePixelRatio: browserDevicePixelRatio(),
        max: MAX_RENDER_SCALE,
        resizeFallback: Boolean(state.terrainResizeFallback?.isConnected),
    };
}

export function clearTerrainResizeFallback() {
    removeTerrainResizeFallback();
}

export function screenToWorld(screenX, screenY) {
    const scale = CELL * state.zoom;
    const renderScale = activeRenderScale();
    return {
        x: (screenX * renderScale + state.camera.x) / scale,
        y: (screenY * renderScale + state.camera.y) / scale
    };
}

// Camera-local backing pixels. Subtracting the camera before any canvas call
// is the origin rebasing step: far world coordinates never reach the canvas as
// large absolute numbers, so precision stays stable at the safe-range edge.
export function worldToView(worldX, worldY) {
    const scale = CELL * state.zoom;
    return {
        x: worldX * scale - state.camera.x,
        y: worldY * scale - state.camera.y
    };
}

export function viewToWorld(viewX, viewY) {
    const scale = CELL * state.zoom;
    return {
        x: (viewX + state.camera.x) / scale,
        y: (viewY + state.camera.y) / scale
    };
}

export function worldToScreen(worldX, worldY) {
    const view = worldToView(worldX, worldY);
    const renderScale = activeRenderScale();
    return {
        x: view.x / renderScale,
        y: view.y / renderScale
    };
}

// Screen pixels are temporary. This is the only place a pointer becomes a
// durable tile; the stored tile never depends on the camera afterwards.
export function screenToTile(screenX, screenY) {
    const world = screenToWorld(screenX, screenY);
    return tileAtWorld(world.x, world.y);
}

// Top-left corner of a tile in CSS pixels. Fractional positions are valid for
// entities, projectiles and other smooth movers.
export function tileToScreen(tileX, tileY) {
    return worldToScreen(tileX, tileY);
}

export function tileCenterToScreen(tileX, tileY) {
    return worldToScreen(tileX + 0.5, tileY + 0.5);
}

// The view centre in durable world tiles. This is independent of the backing
// render scale and survives a canvas resize at the same zoom.
export function cameraCenterWorld() {
    const canvas = state.canvas;
    if (!canvas) return null;
    return viewToWorld(canvas.width / 2, canvas.height / 2);
}
