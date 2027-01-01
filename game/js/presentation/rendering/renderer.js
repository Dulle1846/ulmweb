// ═══════════════════════════════════════════════════════════════
//  RENDERER — main render pipeline with zoom levels
// ═══════════════════════════════════════════════════════════════

import { CELL } from '../../core/config.js';
import { state } from '../../core/state.js';
import { isLowEndPan } from '../weak-pan.js';
import { TYPE } from '../../core/types.js';
import { drawTerrain, drawForestVisibility, updateForestSightOrigin, isForestSightVisible } from './terrain.js';
import { drawFrontierRareLabels } from '../../world/chunk-store.js';
import { drawTabletopFinish } from './tabletop-finish.js';
import { TABLETOP, tabletopEnabled } from './tabletop-palette.js';
import { forestCoverShareAt, getBiomeDensityCells, getBiomeOverlayCells, shouldDrawForestPoints } from '../../systems/biome-resource-state.js';
import { drawEntity, resetEntityLodBlends, resetEntityShadowPaints } from './entities.js';
import { resetBuildingShadowPaints } from './building-art.js';
import { drawPlacementPreview } from './placement-preview.js';
import { getRoadTiles,getRoadAt,ROAD_TYPES } from '../../systems/roads.js';
import { getResourceNodeAt } from '../../systems/resource-geography.js';
import { getServiceBuildingsForOverlay } from '../../systems/settlement.js';
import { getLogisticsSnapshot, getCarriersForRender } from '../../systems/logistics.js';
import { worldWidth,worldHeight,isExploredAt } from '../../world/world.js';
import { drawWeatherOverlay } from './weather-overlay.js';
import { drawGoblinTide } from './goblin-tide-render.js';
import { drawDaylightOverlay } from './daylight.js';
import {
    aerialPerspectiveFor, ambientFade, ambientKind, beginOpticalFrame, drawAerialPerspective,
    drawAmbientMotes, drawFogBanks, drawNightLights, drawWaterMotion, opticalWindMultiplier,
} from './optical-atmosphere.js';
import { seasonPhase, seasonalState } from '../../world/season.js';
import { HAZARD_TERRAIN_STYLES, refreshHazardTerrainBake } from '../../systems/hazard-scars.js';
import { WATER_TYPES, WATER_TYPE_BY_CODE, WATER_WORKS, waterIceCoverAt, waterSeasonAt } from '../../world/water.js';

// Reused by drawWorld; the aerial profile is constant during a pan.
let aerialFrameCache = {
    zoom: null, renderScale: null, weather: null, hour: null, seasonIndex: null,
    seasonPhase: null, forestPerformance: null, reducedMotion: null, value: null,
};

// Forest goods are visible on the atlas as a small drawn mark, not only as a
// coloured survey square. The glyphs use the same marker category and colour as
// the discovered resource data, so the map remains a reading of the world and
// never a second economy state.
function drawBiomeMarkerGlyph(ctx, marker, x, y, size, color) {
    const category = String(marker?.category || "");
    ctx.save();
    ctx.translate(x, y);
    ctx.globalAlpha = marker?.rare ? 0.98 : 0.86;
    ctx.fillStyle = "rgba(18, 25, 17, 0.62)";
    ctx.strokeStyle = "rgba(241, 232, 205, 0.58)";
    ctx.lineWidth = Math.max(0.6, size * 0.075);
    ctx.beginPath();
    ctx.arc(0, 0, size * 0.56, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = color;
    ctx.strokeStyle = color;
    ctx.lineJoin = "round";
    ctx.lineCap = "round";
    if (category === "wood") {
        ctx.beginPath();
        ctx.moveTo(0, -size * 0.35);
        ctx.lineTo(size * 0.3, size * 0.15);
        ctx.lineTo(-size * 0.3, size * 0.15);
        ctx.closePath();
        ctx.fill();
        ctx.fillRect(-size * 0.065, size * 0.1, size * 0.13, size * 0.25);
    } else if (category === "fungus") {
        ctx.beginPath();
        ctx.ellipse(0, -size * 0.1, size * 0.34, size * 0.18, 0, Math.PI, Math.PI * 2);
        ctx.fill();
        ctx.fillRect(-size * 0.07, -size * 0.02, size * 0.14, size * 0.3);
    } else if (category === "fruit") {
        for (let i = 0; i < 3; i++) {
            ctx.beginPath();
            ctx.arc((i - 1) * size * 0.2, (i === 1 ? -size * 0.12 : size * 0.08), size * 0.11, 0, Math.PI * 2);
            ctx.fill();
        }
        ctx.beginPath();
        ctx.moveTo(0, -size * 0.18);
        ctx.lineTo(size * 0.07, -size * 0.4);
        ctx.stroke();
    } else if (category === "herb" || category === "fiber" || category === "dye" || category === "poison") {
        ctx.lineWidth = Math.max(0.65, size * 0.08);
        ctx.beginPath();
        ctx.moveTo(0, size * 0.32);
        ctx.quadraticCurveTo(size * 0.06, 0, 0, -size * 0.34);
        ctx.stroke();
        ctx.fillStyle = color;
        for (let i = 0; i < 3; i++) {
            ctx.beginPath();
            ctx.ellipse((i % 2 ? 1 : -1) * size * 0.18, -size * 0.09 + i * size * 0.13,
                size * 0.16, size * 0.07, (i % 2 ? -0.45 : 0.45), 0, Math.PI * 2);
            ctx.fill();
        }
    } else if (category === "animal") {
        ctx.lineWidth = Math.max(0.6, size * 0.075);
        ctx.beginPath();
        ctx.moveTo(-size * 0.28, size * 0.3);
        ctx.lineTo(-size * 0.28, -size * 0.05);
        ctx.lineTo(-size * 0.5, -size * 0.4);
        ctx.moveTo(-size * 0.28, -size * 0.05);
        ctx.lineTo(0, -size * 0.35);
        ctx.moveTo(-size * 0.28, -size * 0.05);
        ctx.lineTo(size * 0.28, -size * 0.28);
        ctx.stroke();
    } else if (category === "fish") {
        ctx.beginPath();
        ctx.ellipse(-size * 0.08, 0, size * 0.34, size * 0.17, 0.1, 0, Math.PI * 2);
        ctx.fill();
        ctx.beginPath();
        ctx.moveTo(size * 0.23, 0);
        ctx.lineTo(size * 0.48, -size * 0.22);
        ctx.lineTo(size * 0.48, size * 0.22);
        ctx.closePath();
        ctx.fill();
    } else if (["ore", "stone", "gem", "salt"].includes(category)) {
        ctx.beginPath();
        ctx.moveTo(0, -size * 0.35);
        ctx.lineTo(size * 0.33, 0);
        ctx.lineTo(0, size * 0.35);
        ctx.lineTo(-size * 0.33, 0);
        ctx.closePath();
        ctx.fill();
    } else if (category === "grain" || category === "spice") {
        ctx.lineWidth = Math.max(0.6, size * 0.075);
        for (let i = 0; i < 3; i++) {
            ctx.beginPath();
            ctx.moveTo((i - 1) * size * 0.16, size * 0.3);
            ctx.lineTo((i - 1) * size * 0.22, -size * 0.3);
            ctx.stroke();
        }
    } else {
        ctx.beginPath();
        ctx.arc(0, 0, size * 0.18, 0, Math.PI * 2);
        ctx.fill();
    }
    ctx.restore();
}

let visibleEntitiesCache=[];
let visibleEntitiesUntil=0;
let visibleEntitiesKey="";
let visibleCarrierIdsCache=new Set();
let visibleCarrierIdsUntil=0;
const WEAK_CARRIER_DOT_LIMIT=12;
let particleDrawCount=0;
let floaterDrawCount=0;
// The hydrology wash is static between camera, zoom, season and hydrology
// changes. Rasterising it once per viewport removes tens of thousands of
// per-frame fillRect/style writes on the zoomed-out map without changing a
// pixel of the overlay.
let waterOverlayCanvas=null;
let waterOverlayCameraX=NaN;
let waterOverlayCameraY=NaN;
let waterOverlayZoom=NaN;
let waterOverlayHydrology=null;
let waterOverlayRevision=0;
let waterOverlayWaterRevision=-1;
let waterOverlayExploredRevision=-1;
let waterOverlayBounds=null;
let waterOverlayCells=null;
let waterFrameCanvas=null;
let waterFrameFloodBucket=null;
let waterFrameCameraX=0,waterFrameCameraY=0,waterFrameCameraZoom=null;
let waterFrameSnowBucket=null;
let waterFrameBaseRevision=-1;
let waterFrameWaterRevision=-1;
let waterSeasonDay=-1;
let waterSeasonClimate="";
let waterSeasonCache=null;
let waterWorkModel=null;
let waterWorkRevision=-1;
let waterWorkYear=-1;
let waterWorkMarkers=[];

// The overlay is the only map layer that asks for the seasonal water curve
// every frame. Cache it per calendar day so ordinary frames allocate nothing;
// the curve itself remains the single source of flood and ice presentation.
function waterSeasonForState(){
    const day=Number(state.dayOfYear)||0;
    const climate=state.worldOptions?.climate||"temperate";
    if(day!==waterSeasonDay||climate!==waterSeasonClimate||!waterSeasonCache){
        waterSeasonCache=waterSeasonAt(day,climate);
        waterSeasonDay=day;
        waterSeasonClimate=climate;
    }
    return waterSeasonCache;
}

// Water works are a saved ledger, not a per-frame scan. Rebuild the marker
// list only when that ledger (or the year that can retire a work) changes.
function waterWorkMarkersForState(){
    const model=state.water;
    const revision=Number(model?.revision)||0;
    const year=Number(state.year)||0;
    if(model!==waterWorkModel||revision!==waterWorkRevision||year!==waterWorkYear){
        const markers=[];
        const tiles=model?.tiles||{};
        for(const key in tiles){
            const record=tiles[key];
            if(!record?.works)continue;
            let workId=null;
            for(const id in record.works){
                const work=record.works[id];
                if(work&&Number(work.condition)>0.05){workId=id;break;}
            }
            if(!workId)continue;
            const colon=key.indexOf(":");
            if(colon<1)continue;
            const x=Number(key.slice(0,colon));
            const y=Number(key.slice(colon+1));
            if(!Number.isFinite(x)||!Number.isFinite(y))continue;
            markers.push({x,y,kind:WATER_WORKS[workId]?.kind||""});
        }
        waterWorkMarkers=markers;
        waterWorkModel=model;
        waterWorkRevision=revision;
        waterWorkYear=year;
    }
    return waterWorkMarkers;
}

const WATER_WORK_MARKER_COLORS=Object.freeze({
    supply:"#7fc7d0",field:"#9fc47c",control:"#cfae6b",industry:"#b58b6a",
    crossing:"#ded6bd",harvest:"#83bcd0",repair:"#94bd8c"
});

// Read-only diagnostics for the real-browser occlusion audit.
export function visibleEntityIdsForTest(){return visibleEntitiesCache.map(entity=>entity.id);}
export function visibleCarrierIdsForTest(){return [...visibleCarrierIdsCache];}
export function visibleParticleCountForTest(){return particleDrawCount;}
export function visibleFloaterCountForTest(){return floaterDrawCount;}

// Bounded hazard map layer: the saved scar list is culled to the viewport.
// The same marks drive the baked-canvas repaint, movement, gathering and the
// resource survey, so the map is never a second source of truth. The base
// damage tint is always visible; the toggle adds the strong survey treatment
// and the legend.
const HAZARD_KINDS = Object.freeze(Object.keys(HAZARD_TERRAIN_STYLES));
function drawHazardTerrainMarks(ctx, zoom, camera, canvas, highlight) {
    const scars = state.environmentalHazards?.scars;
    if (!scars || typeof scars !== "object") return;
    const cellPx = CELL * zoom;
    if (cellPx <= 0) return;
    // Most realms carry no terrain scar. Object.keys() built a fresh array on
    // every pan frame even for that empty case and was the largest allocation
    // in the near leg; the key list is fixed by the style table.
    let hasMarks = false;
    for (let index = 0; index < HAZARD_KINDS.length; index++) {
        if (Array.isArray(scars[HAZARD_KINDS[index]]) && scars[HAZARD_KINDS[index]].length) {
            hasMarks = true;
            break;
        }
    }
    if (!hasMarks) return;
    ctx.save();
    ctx.globalAlpha = highlight ? 1 : 0.72;
    for (const kind of HAZARD_KINDS) {
        const style = HAZARD_TERRAIN_STYLES[kind];
        const marks = Array.isArray(scars[kind]) ? scars[kind] : [];
        ctx.fillStyle = style.fill;
        for (const mark of marks) {
            const sx = Number(mark.x) * cellPx - camera.x;
            const sy = Number(mark.y) * cellPx - camera.y;
            if (sx < -cellPx || sy < -cellPx || sx > canvas.width || sy > canvas.height) continue;
            const size = Math.max(1, cellPx + 0.5);
            ctx.fillRect(sx, sy, size, size);
            // A small deterministic mark tells the three terrain states apart
            // even when the player is colour-blind or the view is very small.
            if (cellPx >= 5) {
                ctx.save();
                ctx.strokeStyle = style.accent;
                ctx.fillStyle = style.accent;
                ctx.globalAlpha = highlight ? 0.95 : 0.58;
                ctx.lineWidth = Math.max(0.7, cellPx * 0.055);
                if (kind === "lava") {
                    ctx.beginPath();
                    ctx.moveTo(sx + cellPx * 0.18, sy + cellPx * 0.24);
                    ctx.lineTo(sx + cellPx * 0.44, sy + cellPx * 0.56);
                    ctx.lineTo(sx + cellPx * 0.34, sy + cellPx * 0.82);
                    ctx.stroke();
                    ctx.beginPath();
                    ctx.moveTo(sx + cellPx * 0.62, sy + cellPx * 0.18);
                    ctx.lineTo(sx + cellPx * 0.7, sy + cellPx * 0.46);
                    ctx.stroke();
                } else if (kind === "flooded") {
                    ctx.beginPath();
                    ctx.moveTo(sx + cellPx * 0.14, sy + cellPx * 0.42);
                    ctx.quadraticCurveTo(sx + cellPx * 0.32, sy + cellPx * 0.3, sx + cellPx * 0.5, sy + cellPx * 0.42);
                    ctx.quadraticCurveTo(sx + cellPx * 0.68, sy + cellPx * 0.54, sx + cellPx * 0.86, sy + cellPx * 0.42);
                    ctx.stroke();
                } else if (kind === "burnt") {
                    for (let dot = 0; dot < 3; dot++) {
                        ctx.beginPath();
                        ctx.arc(sx + cellPx * (0.3 + dot * 0.2), sy + cellPx * (0.36 + (dot % 2) * 0.28), Math.max(0.6, cellPx * 0.035), 0, Math.PI * 2);
                        ctx.fill();
                    }
                } else {
                    ctx.beginPath();
                    ctx.moveTo(sx + cellPx * 0.2, sy + cellPx * 0.3);
                    ctx.lineTo(sx + cellPx * 0.8, sy + cellPx * 0.7);
                    ctx.moveTo(sx + cellPx * 0.8, sy + cellPx * 0.3);
                    ctx.lineTo(sx + cellPx * 0.2, sy + cellPx * 0.7);
                    ctx.stroke();
                }
                ctx.restore();
            }
            if (highlight) {
                ctx.strokeStyle = "rgba(255,255,255,0.32)";
                ctx.lineWidth = Math.max(0.5, zoom * 0.5);
                ctx.strokeRect(sx + 0.5, sy + 0.5, Math.max(1, cellPx - 1), Math.max(1, cellPx - 1));
            }
        }
    }
    ctx.restore();
}

function drawHazardOverlay(ctx, zoom, camera, canvas) {
    if (!state.hazardOverlay) return;
    drawHazardTerrainMarks(ctx, zoom, camera, canvas, true);
    const fog = Number(state.environmentalHazards?.magic?.fog) || 0;
    if (fog > 0.15) {
        ctx.fillStyle = "rgba(188, 196, 205, " + (Math.min(0.3, fog * 0.24)).toFixed(3) + ")";
        ctx.fillRect(0, 0, canvas.width, canvas.height);
    }
}

// ═══════════════════════════════════════════════════════════════
//  WELT ZEICHNEN
// ═══════════════════════════════════════════════════════════════

const SEASON_NAMES = ["spring", "summer", "autumn", "winter"];
let activePhaseProbe = null;
let activePhaseMark = 0;
function phase(name) {
    if (!activePhaseProbe) return;
    const now = performance.now();
    const duration = Math.round((now - activePhaseMark) * 10) / 10;
    activePhaseProbe[name] = duration;
    const max = state.performanceProbe?.max;
    if (max) max[name] = Math.max(max[name] || 0, duration);
    activePhaseMark = now;
}

export function drawWorld() {
    const { ctx, canvas, camera, zoom, tick } = state;
    // The low-end proof enables this bounded breakdown. It adds one
    // performance.now() read per named pass and allocates only while a probe is
    // active, so a shipped frame keeps its old path. The marker is module
    // level so the hot frame does not create a closure.
    activePhaseProbe = state.performanceProbe?.breakdown ? {} : null;
    activePhaseMark = activePhaseProbe ? performance.now() : 0;
    const phaseFrameStart = activePhaseProbe ? activePhaseMark : 0;
    phase("preDraw");
    if (state.hazardTerrainDirty) refreshHazardTerrainBake();
    phase("hazardRefresh");
    const seasonIndex = Number(state.seasonIndex) || 0;
    const seasonName = SEASON_NAMES[seasonIndex] || "summer";
    const daylightPhase = seasonPhase(state.dayOfYear, state.seasonIndex);
    // One bounded optical reading per presented frame. It records the same
    // solar vector the shadows use and caps every new overlay by zoom, render
    // scale and the player's particle setting. The phase is solved once here
    // and shared with the aerial wash and the daylight overlay.
    const opticalBudget = beginOpticalFrame({ season: seasonName, seasonPhase: daylightPhase });
    const opticalTime = performance.now() / 1000;
    // The moving weak view is a navigation pass. Live water shimmer and the
    // broad rare-biome tint pause while the camera moves; the cached ground,
    // fog, labels and entities own the readable map. The settled frame
    // restores the shimmer and tint before input returns.
    const lowEndPan = isLowEndPan();
    // Sight is anchored to the camera centre. This is the world point the
    // player is actually looking from; panning the camera moves the anchor.
    updateForestSightOrigin(canvas, camera, zoom);
    phase("optical");

    // ── Terrain ──────────────────────────────────────────────
    drawTerrain(ctx);
    phase("terrain");
    // The atlas sheet sits on the shipped bake, above terrain detail and below
    // every road, field and entity. Canvas mode reuses a cached plate layer;
    // WebGL mode draws one cropped plate.
    drawTabletopFinish(ctx, canvas, camera, zoom);
    phase("tabletop");
    // The height bake carries seas and lakes; the derived drainage grid carries
    // the rivers and brooks that cross land. Paint those channels on Terrain
    // too, below roads and buildings, so a river is ground the player can read
    // without switching to the Water survey layer.
    if (state.mapLayer === "terrain") drawRiverNetwork(ctx, zoom, camera, canvas);
    drawRoadNetwork(ctx,zoom,camera,canvas);
    phase("roads");
    drawFieldPatches(ctx,zoom,camera,canvas);
    phase("fields");
    drawMapLayer(ctx,zoom,camera,canvas);
    phase("mapLayer");
    drawForesterStewardshipOverlay(ctx,zoom,camera,canvas);
    phase("stewardship");
    // Scar marks are a survey overlay, not ground the player navigates by.
    // Hundreds of 96 px marks cost 53 ms on the 4x phone profile. Hide the
    // overlay while the camera moves; the settled frame restores every mark.
    if (!lowEndPan) {
        drawHazardTerrainMarks(ctx,zoom,camera,canvas,false);
        drawHazardOverlay(ctx,zoom,camera,canvas);
    }
    phase("hazards");
    drawLogisticsRoutes(ctx,zoom,camera,canvas);
    phase("logistics");
    // 1.6.6: moving highlights over the real derived hydrology grid. The wash
    // itself stays cached; only a viewport-bounded sample of water cells is
    // painted live.
    if (!lowEndPan) drawWaterMotion(ctx, canvas, camera, zoom, opticalTime, opticalBudget);
    phase("waterMotion");

    // ── Entities (sorted by Y for pseudo-depth) ──────────
    // A player is panning or zooming the map. Units and buildings are static
    // and cost about 45 ms per frame at 4x on a 600x900 phone; hide them only
    // while the camera is still moving, then draw them again at rest. This
    // applies to live play as well as a paused inspection.
    const mapZoomLod = state.mapPanning === true
        || Math.abs(zoom - state.zoomTarget) > 0.003;
    const cellPx = CELL * zoom;
    const margin = cellPx * 4;
    const left = camera.x - margin;
    const top = camera.y - margin;
    const right = camera.x + canvas.width + margin;
    const bottom = camera.y + canvas.height + margin;
    // Key the visible list in world-space buckets and the resolved zoom tier.
    // A key that used the raw zoom rebuilt and sorted the list on every frame
    // of a zoom animation, which cost about 50 ms per frame at 4x throttle.
    // The list's world bounds only move with the camera; entity positions are
    // still drawn at the live zoom.
    const now=performance.now();
    if(!mapZoomLod&&state.mapPanning!==true&&now>=visibleEntitiesUntil){
        // Build the string key only when a rebuild is actually due. It was
        // previously built on every pan frame and discarded unused, which was
        // 328 kB of short-lived strings per leg.
        // Re-arm the deadline on every check, not only when the key changed.
        // Armed inside the change branch, a resting camera never reached the
        // deadline again and rebuilt the same string on every still frame,
        // which is the work this guard exists to skip.
        visibleEntitiesUntil=now+100;
        const cacheKey=[state.entities.length,state.forestVisualRevision||0,state.terrainVersion||0,Math.floor(camera.x/(CELL*2)),Math.floor(camera.y/(CELL*2)),canvas.width,canvas.height,state.zoomLevel].join(":");
        if(cacheKey!==visibleEntitiesKey){
        visibleEntitiesKey=cacheKey;
        visibleEntitiesCache=state.entities.filter(e=>{
            if(e.dead)return false;
            const x=e.x*cellPx,y=e.y*cellPx;
            if(!(x>=left&&x<=right&&y>=top&&y<=bottom))return false;
            // A dense stand between the camera anchor and the entity hides the
            // entity (and its selection ring) completely. Open ground at the
            // same distance returns true and keeps the old draw path.
            return isForestSightVisible(e.x,e.y);
        }).sort((a,b)=>a.y-b.y);
        }
    }
    phase("entityFilter");
    // The per-frame entity-shadow counter is read by the optical proof. One
    // integer reset per frame makes a dropped sun shadow visible to a test
    // instead of silently disappearing from the composed canvas.
    resetEntityShadowPaints();
    resetEntityLodBlends();
    resetBuildingShadowPaints();
    if(!mapZoomLod){
        visibleEntitiesCache.forEach(entity => {
            // Only visible (explored) entities
            const ex = Math.floor(entity.x);
            const ey = Math.floor(entity.y);
            if (isExploredAt(ex, ey)) {
                drawEntity(ctx, entity, tick, zoom, camera);
            }
        });
        phase("entityDraw");
        drawConstructionSites(ctx,zoom,camera,canvas);
        phase("construction");
        drawCarriers(ctx,zoom,camera,canvas);
        phase("carriers");
    } else {
        // Buildings are the player's fixed anchors on the ground. Keep them
        // drawn in live camera coordinates while the floor moves or scales, so
        // a drag, wheel zoom or key pan never shows a terrain-only frame and
        // never lets a building slide over a frozen background. Units and
        // carriers still use the settled draw path to stay inside the phone
        // frame budget.
        const liveEntities = state.entities;
        for (let index = 0; index < liveEntities.length; index++) {
            const entity = liveEntities[index];
            if (entity.dead || typeof entity.isBuilding !== "function" || !entity.isBuilding()) continue;
            const x = entity.x * cellPx, y = entity.y * cellPx;
            if (!(x >= left && x <= right && y >= top && y <= bottom)) continue;
            if (!isExploredAt(Math.floor(entity.x), Math.floor(entity.y))) continue;
            if (!isForestSightVisible(entity.x, entity.y)) continue;
            drawEntity(ctx, entity, tick, zoom, camera);
        }
        phase("entityDraw");
    }
    phase("entities");
    // The tide is painted above the terrain and below particles. It is a
    // bounded read of saved bands and scars, never a second source of state.
    drawGoblinTide(ctx, canvas, camera, zoom, tick);
    phase("tide");
    // Named rare landmarks sit above the map and units, below weather. The
    // label is the player-facing identity of the rare face, not a second
    // simulation state; it reads the same seeded region the terrain uses.
    drawFrontierRareLabels(ctx, zoom, camera, canvas);
    phase("rareLabels");

    // ── Card placement preview ───────────────────────────────
    if (!state.cardPreview || isForestSightVisible(state.cardPreview.tx + 0.5, state.cardPreview.ty + 0.5)) {
        drawPlacementPreview(ctx);
    }

    // ── Partikel ─────────────────────────────────────────────
    particleDrawCount=0;
    const particles = state.particles;
    for (let index = 0; index < particles.length; index++) {
        const p = particles[index];
        if(!isForestSightVisible(p.x / CELL, p.y / CELL))continue;
        particleDrawCount++;
        const alpha = p.life / p.maxLife;
        const px = p.x * zoom - camera.x;
        const py = p.y * zoom - camera.y;

        ctx.globalAlpha = alpha * 0.9;
        ctx.fillStyle = p.color;
        ctx.fillRect(px, py, p.size * zoom, p.size * 0.6 * zoom);
    }
    ctx.globalAlpha = 1;

    // ── Floater ──────────────────────────────────────────────
    ctx.textAlign = "center";
    const floaterSize = Math.max(10, Math.floor(13 * Math.min(zoom, 1.5)));
    ctx.font = `600 ${floaterSize}px monospace`;

    floaterDrawCount=0;
    const floaters = state.floaters;
    for (let index = 0; index < floaters.length; index++) {
        const f = floaters[index];
        if(!isForestSightVisible(f.x / CELL, f.y / CELL))continue;
        floaterDrawCount++;
        const alpha = Math.max(0, f.life / 44);
        const px = f.x * zoom - camera.x;
        const py = f.y * zoom - camera.y;

        ctx.globalAlpha = alpha;
        ctx.fillStyle = f.color;
        ctx.fillText(f.text, px, py);
    }

    ctx.globalAlpha = 1;
    ctx.textAlign = "left";
    phase("particles");

    // This screen-space wall is atmosphere only. Entities behind a dense stand
    // were already removed from visibleEntitiesCache above; the wall still
    // tints the reduced sight below daily light and weather.
    drawForestVisibility(ctx, canvas, camera, zoom);
    phase("forestVisibility");

    // 1.6.8: the far edge of the view is hazier than the centre. The effect is
    // a continuous function of zoom, so crossing a zoom tier cannot pop it.
    // The profile only changes with these scalars. Rebuilding it and spreading
    // its twelve fields every pan frame was 295 kB of short-lived objects.
    const forestPerformance = state.settings?.forestPerformance === true;
    const reducedMotion = state.settings?.reduceMotion === true;
    if (aerialFrameCache.zoom !== zoom || aerialFrameCache.renderScale !== state.renderScale
        || aerialFrameCache.weather !== state.weather || aerialFrameCache.hour !== state.timeOfDay
        || aerialFrameCache.seasonIndex !== seasonIndex || aerialFrameCache.seasonPhase !== daylightPhase
        || aerialFrameCache.forestPerformance !== forestPerformance
        || aerialFrameCache.reducedMotion !== reducedMotion) {
        aerialFrameCache = {
            zoom, renderScale: state.renderScale, weather: state.weather,
            hour: state.timeOfDay, seasonIndex, seasonPhase: daylightPhase,
            forestPerformance, reducedMotion,
            value: aerialPerspectiveFor({
                zoom, renderScale: state.renderScale, weather: state.weather,
                particleScale: opticalBudget.particles, hour: state.timeOfDay,
                seasonIndex, seasonPhase: daylightPhase,
                forestPerformance, reducedMotion, budget: opticalBudget,
            }),
        };
    }
    drawAerialPerspective(ctx, canvas, aerialFrameCache.value);

    // Daily light sits above the terrain and units, but below the weather and
    // vignette. At noon its alpha is zero, so the 100% default look is intact.
    drawDaylightOverlay(ctx, canvas, state.timeOfDay, seasonName, daylightPhase);
    // 1.6.3: warm windows fade in through dusk. They sit above the daylight
    // veil so the night reads as lit, not merely blue.
    drawNightLights(ctx, canvas, camera, zoom, opticalBudget, visibleEntitiesCache);
    // 1.6.7: season-appropriate ambient motes. Weather owns rain, snow and fog,
    // so these only run in the clear window; reduced motion disables them.
    const season = seasonalState(state.dayOfYear, state.worldOptions?.climate || 'temperate');
    const moteKind = ambientKind({
        seasonIndex, hour: state.timeOfDay, weather: state.weather,
        snowCover: season.snowCover,
    });
    if (moteKind !== 'none' && opticalBudget.moteCount > 0) {
        const fade = ambientFade({ seasonIndex, hour: state.timeOfDay });
        const count = Math.max(0, Math.round(opticalBudget.moteCount * fade));
        if (count > 0) {
            drawAmbientMotes(ctx, canvas, opticalTime, moteKind, count,
                opticalWindMultiplier(state.weather));
        }
    }
    // 1.6.4: fog weather becomes a real screen veil with slow banks, above the
    // lit world and below the weather particles.
    drawFogBanks(ctx, canvas, opticalTime, opticalBudget);
    // Screen-space weather sits above the map but below the vignette.
    drawWeatherOverlay(ctx, canvas);
    phase("atmosphere");
    if (activePhaseProbe) {
        const total = Math.round((performance.now() - phaseFrameStart) * 10) / 10;
        if (total > 40) {
            console.log("WORLD_SLOW", total, JSON.stringify(activePhaseProbe));
        }
        if (total > 50 && Array.isArray(state.performanceProbe?.slow)) {
            state.performanceProbe.slow.push({ total, phases: { ...activePhaseProbe } });
        }
        state.lastWorldDrawPhases = activePhaseProbe;
    }
    activePhaseProbe = null;
}

function drawRoadNetwork(ctx,zoom,camera,canvas){
    const tileSize=CELL*zoom;
    if(tileSize<1.5)return;
    const tabletop=tabletopEnabled();
    const minX=Math.floor(camera.x/tileSize)-1;
    const minY=Math.floor(camera.y/tileSize)-1;
    const maxX=Math.ceil((camera.x+canvas.width)/tileSize)+1;
    const maxY=Math.ceil((camera.y+canvas.height)/tileSize)+1;
    const roads=getRoadTiles();
    if(!roads.length)return;
    ctx.save();
    ctx.lineCap="round";
    ctx.lineJoin="round";
    for(const road of roads){
        if(road.x<minX||road.x>maxX||road.y<minY||road.y>maxY)continue;
        if(!isExploredAt(road.x,road.y))continue;
        const style=ROAD_TYPES[road.type];
        if(!style)continue;
        const x=road.x*tileSize-camera.x;
        const y=road.y*tileSize-camera.y;
        const width=Math.max(2,tileSize*(road.type==="dirt"?0.24:road.type==="gravel"?0.31:0.38));
        const centerX=x+tileSize*.5,centerY=y+tileSize*.5;
        // Atlas roads are pale ribbons with a hard ink edge, the same reading
        // at world and settlement zoom. The old palette stays one toggle away.
        const routeColor=tabletop
            ? (road.type==="dirt"?TABLETOP.roadDirt:road.type==="gravel"?TABLETOP.roadGravel:TABLETOP.roadStone)
            : style.color;
        const routeEdge=tabletop?TABLETOP.roadEdge:style.edge;
        const neighbors=[
            [0,-1,getRoadAt(road.x,road.y-1)],
            [1,0,getRoadAt(road.x+1,road.y)],
            [0,1,getRoadAt(road.x,road.y+1)],
            [-1,0,getRoadAt(road.x-1,road.y)]
        ];
        const drawStroke=(color,lineWidth)=>{
            ctx.strokeStyle=color;ctx.lineWidth=lineWidth;ctx.beginPath();
            for(const [dx,dy,neighbor] of neighbors){
                if(!neighbor)continue;
                ctx.moveTo(centerX,centerY);
                ctx.lineTo(centerX+dx*tileSize*.5,centerY+dy*tileSize*.5);
            }
            if(neighbors.every(([, ,neighbor])=>!neighbor)){
                ctx.moveTo(x+tileSize*.08,centerY);ctx.lineTo(x+tileSize*.92,centerY);
            }
            ctx.stroke();
            ctx.fillStyle=color;ctx.beginPath();ctx.arc(centerX,centerY,lineWidth*.5,0,Math.PI*2);ctx.fill();
        };
        drawStroke(tabletop?"rgba(52,42,28,.9)":"rgba(35,25,17,.72)",width+Math.max(1,tileSize*.07));
        drawStroke(routeColor,width);
        if(zoom>=0.7&&road.type!=="dirt"){
            ctx.strokeStyle=routeEdge;ctx.lineWidth=Math.max(1,tileSize*.025);
            ctx.beginPath();ctx.arc(centerX,centerY,width*.5,0,Math.PI*2);ctx.stroke();
        }
    }
    ctx.restore();
}

// ── Map intelligence overlays ────────────────────────────────────
// These are presentation-only readings of the existing geography and road
// records. They never mutate world state and are sampled coarsely so the
// overlay stays cheap even on the colossal world sizes.

// Paint the 1.5 hydrology base wash into any 2D context. Adjacent cells with
// the same style are merged into one horizontal run; this preserves the wash
// while removing the per-cell fillStyle/globalAlpha churn that dominated the
// zoomed-out map. Narrow channels stay per-cell so their geometry is unchanged.
// Flood bands and ice are seasonal and are painted live by paintWaterSeason().
function paintWaterHydrology(target,hydrology,minX,minY,maxX,maxY,tileSize,camera){
    const hydroCode=WATER_TYPE_BY_CODE;
    const paintRun=(style,alpha,startX,endX,y,runHeight,offsetY=0)=>{
        target.globalAlpha=alpha;
        target.fillStyle=style;
        target.fillRect(
            startX*tileSize-camera.x,
            y*tileSize-camera.y+offsetY,
            (endX-startX+1)*tileSize,
            runHeight
        );
    };
    for(let y=minY;y<=maxY;y++){
        let runStyle=null,runAlpha=0,runStart=0;
        const flush=endX=>{
            if(runStyle!==null&&endX>=runStart)paintRun(runStyle,runAlpha,runStart,endX,y,tileSize);
            runStyle=null;
        };
        for(let x=minX;x<=maxX;x++){
            if(!isExploredAt(x,y)){flush(x-1);continue;}
            const index=y*hydrology.width+x;
            const typeId=hydroCode[hydrology.type[index]]||"none";
            const wet=hydrology.wet[index];
            const channel=hydrology.channel[index]===1;
            const distance=hydrology.waterDistance[index];
            const aquatic=typeId!=="none"&&typeId!=="dry-channel";
            if(!aquatic&&!wet&&!channel&&distance>1){flush(x-1);continue;}
            // The river ribbon is the only owner of channel geometry. Painting
            // a translucent square here stamped a second, tile-shaped river
            // under the smoothed stroke and made the water look gridded.
            if(channel){flush(x-1);continue;}
            if(aquatic){
                const style=WATER_TYPES[typeId]?.colour||"#3f7e92";
                if(runStyle!==style||runAlpha!==.34){flush(x-1);runStart=x;runStyle=style;runAlpha=.34;}
            }else if(wet){
                const style=wet===3?"#596f4b":wet===2?"#6f8557":"#8a9463";
                if(runStyle!==style||runAlpha!==.26){flush(x-1);runStart=x;runStyle=style;runAlpha=.26;}
            }else{
                if(runStyle!=="#c9b98b"||runAlpha!==.14){flush(x-1);runStart=x;runStyle="#c9b98b";runAlpha=.14;}
            }
        }
        flush(maxX);
    }
    target.globalAlpha=1;
}

// Seasonal flood strips and ice ride above the cached base wash. Here too,
// adjacent cells with the same alpha share a run, so a flooded spring map stays
// cheap even though its band changes with the live season.
function paintWaterSeason(target,hydrology,season,minX,minY,maxX,maxY,tileSize,camera){
    const floodHeight=Math.max(1,tileSize*.16);
    const paintRun=(style,alpha,startX,endX,y,runHeight,offsetY=0)=>{
        target.globalAlpha=alpha;
        target.fillStyle=style;
        target.fillRect(
            startX*tileSize-camera.x,
            y*tileSize-camera.y+offsetY,
            (endX-startX+1)*tileSize,
            runHeight
        );
    };
    for(let y=minY;y<=maxY;y++){
        // The risk band and the active flood share one run cache. An active
        // flood is painted in the stronger water colour; dry-season risk stays
        // the lighter ochre line. Adjacent equal cells still merge.
        let runStart=-1,runStyle=null,runAlpha=0;
        const flush=endX=>{
            // Surge cells fill the whole tile so a coastal emergency reads at a
            // glance; river floodwater keeps the established thin strip.
            const runHeight=runStyle==="#2f8fa4"?tileSize:floodHeight;
            if(runStart>=0&&endX>=runStart)paintRun(runStyle,runAlpha,runStart,endX,y,runHeight);
            runStart=-1;
        };
        for(let x=minX;x<=maxX;x++){
            if(!isExploredAt(x,y)){flush(x-1);continue;}
            const index=y*hydrology.width+x;
            const depth=hydrology.flood?hydrology.flood[index]/255:0;
            const surge=hydrology.surge?hydrology.surge[index]/255:0;
            let style=null,alpha=0;
            if(surge>0.02){
                // A coastal surge is the same depth field with a distinct cold
                // blue face, so the player can tell the sea from a river flood
                // without a second overlay. Two depth bands keep a deep coast
                // readable while letting equal cells merge into one run; the
                // old continuous alpha painted a separate translucent square
                // on every tile and made the whole shore look gridded.
                style="#2f8fa4";
                alpha=surge>.4?.58:.46;
            }else if(depth>0.02){
                style="#3f7d80";
                alpha=depth>.35?.52:.4;
            }else{
                const wet=hydrology.wet[index];
                const distance=hydrology.waterDistance[index];
                const risk=(wet===1?.55:wet?.4:distance<=1?.34:distance<=2?.12:0)+season.floodBias*0.25;
                if(risk>0.45){style="#b9783f";alpha=Math.min(.55,.24+risk*.3);}
            }
            if(style===null){flush(x-1);continue;}
            if(runStart<0||style!==runStyle||alpha!==runAlpha){flush(x-1);runStart=x;runStyle=style;runAlpha=alpha;}
        }
        flush(maxX);
        if(season.snowCover>0.5){
            let iceStart=-1;
            const flushIce=endX=>{
                if(iceStart>=0&&endX>=iceStart)paintRun("#e8f2f4",.54,iceStart,endX,y,tileSize);
                iceStart=-1;
            };
            for(let x=minX;x<=maxX;x++){
                const index=y*hydrology.width+x;
                if(!isExploredAt(x,y)||waterIceCoverAt(hydrology,index,season)<=0.55){
                    flushIce(x-1);
                    continue;
                }
                if(iceStart<0)iceStart=x;
            }
            flushIce(maxX);
        }
    }
    target.globalAlpha=1;
}

// Drainage channels are derived per hydrology cell. At landscape range the
// tabletop plate owns the whole sheet, and at reduced zoom a per-frame channel
// pass over tens of thousands of cells is wasted work. Within the settled
// district/ground range the visible channel count is small, so a direct
// screen-space pass is bounded and keeps rivers under roads and units.
function drawRiverNetwork(ctx, zoom, camera, canvas) {
    // A moving map already owns the weak-device budget with the cached ground
    // and entities. The drawn drainage returns on the settled frame, exactly
    // like fields and carriers.
    if (state.mapPanning === true || !(zoom >= 0.75)) return;
    // The banked ribbon is a still-surface detail. On the low-end interaction
    // raster the wide two-pass stroke at 4x software cost enough frames to
    // miss the quiet gate, so draw it only once the view has promoted. The
    // full-resolution paths (desktop, 100%) still draw it every frame.
    if (Number(state.renderScale) < 0.995 && state.restSharp !== true) return;
    const hydrology = state.hydrology;
    if (!hydrology) return;
    const tileSize = CELL * zoom;
    const minX = Math.max(0, Math.floor(camera.x / tileSize) - 1);
    const minY = Math.max(0, Math.floor(camera.y / tileSize) - 1);
    const maxX = Math.min(hydrology.width - 1, Math.ceil((camera.x + canvas.width) / tileSize) + 1);
    const maxY = Math.min(hydrology.height - 1, Math.ceil((camera.y + canvas.height) / tileSize) + 1);
    ctx.save();
    // A per-cell stroke was measurable on the 4x phone profile; batching keeps
    // the map pass to two Canvas commands while still following the hydrology
    // flow graph. A river is both water and a bank. The old 3.5 px ink line disappeared
    // under canopy at landscape zoom. Chain each flow into one continuous path
    // so the round joins bend a reach like a watercourse instead of stamping a
    // set of separate straight segments. The darker bank ribbon keeps both
    // shores legible without a tile-shaped edge.
    const waterWidth = Math.max(2, Math.min(tileSize * 0.14, 10));
    // A bank is a real, continuous dark ribbon on both shores, not a hairline
    // hidden under the water. The bank stroke is wide enough to leave about
    // 3 px of dark ground on each side at coast/river zoom, so the player can
    // see both edges without zooming in.
    const bankWidth = waterWidth + Math.max(6, tileSize * 0.12);
    const bankStyle = "#182e21";
    const bankRimStyle = "#35543a";
    const waterStyle = "#5fb4bf";
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    const flow = new Map();
    const incoming = new Set();
    for (let y = minY; y <= maxY; y++) {
        for (let x = minX; x <= maxX; x++) {
            const index = y * hydrology.width + x;
            if (!hydrology.channel[index] || !isExploredAt(x, y)) continue;
            const next = hydrology.flowTarget?.[index];
            if (next === undefined || next === index) continue;
            flow.set(index, next);
            incoming.add(next);
        }
    }
    const path = new Path2D();
    const used = new Set();
    let segments = 0;
    for (const start of flow.keys()) {
        if (incoming.has(start) || used.has(start)) continue;
        let index = start;
        const chain = [];
        for (let step = 0; step < 96; step++) {
            const next = flow.get(index);
            if (next === undefined || used.has(index)) break;
            used.add(index);
            chain.push([index % hydrology.width * tileSize - camera.x + tileSize * 0.5,
                ((index / hydrology.width) | 0) * tileSize - camera.y + tileSize * 0.5]);
            index = next;
        }
        if (!chain.length) continue;
        const last = flow.get(index);
        if (last !== undefined) {
            chain.push([index % hydrology.width * tileSize - camera.x + tileSize * 0.5,
                ((index / hydrology.width) | 0) * tileSize - camera.y + tileSize * 0.5]);
        }
        path.moveTo(chain[0][0], chain[0][1]);
        // Catmull-Rom smoothing keeps the stroke exactly on every cell centre
        // while rounding the grid elbows. A midpoint quadratic pulled the line
        // off the channel by half a tile, so six river-centre samples read as
        // bank; using neighbour-tangent control points fixes that without
        // lowering the proof threshold.
        for (let point = 0; point < chain.length - 1; point++) {
            const x = chain[point][0], y = chain[point][1];
            const nx = chain[point + 1][0], ny = chain[point + 1][1];
            const previous = chain[Math.max(0, point - 1)];
            const after = chain[Math.min(chain.length - 1, point + 2)];
            path.bezierCurveTo(
                x + (nx - previous[0]) / 6, y + (ny - previous[1]) / 6,
                nx - (after[0] - x) / 6, ny - (after[1] - y) / 6,
                nx, ny);
        }
        segments += Math.max(1, chain.length - 1);
        const end = chain[chain.length - 1];
        path.lineTo(end[0], end[1]);
    }
    if (segments) {
        // One owner draws the whole watercourse in three passes: a dark bank
        // ribbon, a narrow damp rim that separates bank from water, and the
        // water itself. No per-cell stamp is allowed to paint a channel.
        ctx.globalAlpha = 0.94;
        ctx.strokeStyle = bankStyle;
        ctx.lineWidth = bankWidth;
        ctx.stroke(path);
        ctx.globalAlpha = 0.82;
        ctx.strokeStyle = bankRimStyle;
        ctx.lineWidth = waterWidth + Math.max(2, tileSize * 0.03);
        ctx.stroke(path);
        ctx.globalAlpha = 0.94;
        ctx.strokeStyle = waterStyle;
        ctx.lineWidth = waterWidth;
        ctx.stroke(path);
    }
    ctx.restore();
}

function drawMapLayer(ctx,zoom,camera,canvas){
    const layer=state.mapLayer;
    if(!layer||layer==="terrain")return;
    const tileSize=CELL*zoom;
    if(tileSize<1)return;
    const minX=Math.floor(camera.x/tileSize)-1;
    const minY=Math.floor(camera.y/tileSize)-1;
    const maxX=Math.ceil((camera.x+canvas.width)/tileSize)+1;
    const maxY=Math.ceil((camera.y+canvas.height)/tileSize)+1;
    ctx.save();
    if(layer==="services"||layer==="fields"){
        if(layer==="services"){
            for(const service of getServiceBuildingsForOverlay()){
                if(!service.active)continue;
                if(!isForestSightVisible(service.x,service.y))continue;
                const x=service.x*CELL*zoom-camera.x+CELL*zoom*.5;
                const y=service.y*CELL*zoom-camera.y+CELL*zoom*.5;
                const radius=service.radius*CELL*zoom;
                const colors={water:"rgba(84,140,168,",social:"rgba(181,121,66,",safety:"rgba(123,139,87,",health:"rgba(154,109,126,"};
                ctx.fillStyle=(colors[service.category]||"rgba(228,189,114,")+"0.12)";
                ctx.strokeStyle=(colors[service.category]||"rgba(228,189,114,")+"0.58)";
                ctx.lineWidth=1.2;
                ctx.beginPath();ctx.arc(x,y,radius,0,Math.PI*2);ctx.fill();ctx.stroke();
            }
        }else{
            for(const entity of state.entities){
                if(entity.dead||!entity.field)continue;
                drawFieldTile(ctx,entity,zoom,camera,0.72);
            }
        }
        ctx.restore();
        return;
    }
    if(layer==="biomes"){
        const cells=getBiomeOverlayCells();
        const showForestPoints=shouldDrawForestPoints(state.zoomLevel,layer);
        // A separate budgeted reading of the same discovered regions. Bars are
        // the low-detail aggregate; detail 3 adds a few clustered points per
        // family, so the atlas never paints every sampled tile at once.
        const densityById=new Map(getBiomeDensityCells(state.renderedFrames).map(cell=>[cell.id,cell]));
        for(const cell of cells){
            const left=cell.x*tileSize-camera.x,top=cell.y*tileSize-camera.y;
            const width=cell.width*tileSize,height=cell.height*tileSize;
            if(left+width<0||top+height<0||left>canvas.width||top>canvas.height)continue;
            ctx.globalAlpha=.08+Math.max(0,Math.min(100,Number(cell.health)||0))/600;
            ctx.fillStyle=cell.color;
            ctx.fillRect(left,top,width,height);
            if(cell.seasonTint){
                // A low-alpha seasonal wash changes the biome face without
                // replacing the region colour or adding per-tile draw work.
                ctx.globalAlpha=Math.max(0,Math.min(.2,Number(cell.seasonTintAlpha)||.08));
                ctx.fillStyle=cell.seasonTint;
                ctx.fillRect(left,top,width,height);
            }
            ctx.globalAlpha=.48;
            ctx.strokeStyle=cell.color;
            ctx.lineWidth=Math.max(1,tileSize*.04);
            ctx.strokeRect(left,top,width,height);
            const markerColors={ore:"#c3b7a2",stone:"#d0c7b7",gem:"#9fd0e0",salt:"#f0ece3",herb:"#8fbf7a",wood:"#75a958",fish:"#78b6d0",fruit:"#d9a05b",fungus:"#b58b6a",fiber:"#c6c08a",dye:"#b07cc6",poison:"#9a6fa8",animal:"#c98a6a",fantastic:"#9fd7ff",grain:"#d8c070",spice:"#d98d4a"};
            const markerSize=Math.max(1.5,Math.min(4,tileSize*.16));
            const families=densityById.get(cell.id)?.families||[];
            if(families.length){
                // One compact bar segment per discovered family. The bar is
                // the quantitative aggregate and stays legible at low zoom.
                const gap=Math.max(1,tileSize*.06);
                const barHeight=Math.max(2,Math.min(6,tileSize*.42));
                const usableWidth=Math.max(2,width-gap*(families.length+1));
                const weights=families.map(family=>Math.max(0,Number(family.capacity)||0) || Math.max(1,family.value||0));
                const weightTotal=weights.reduce((sum,weight)=>sum+weight,0) || 1;
                let barX=left+gap;
                const barY=top+height-barHeight-gap;
                for(let index=0;index<families.length;index++){
                    const family=families[index];
                    // Segment length is the sampled capacity share; opacity
                    // keeps the local suitability readable on top of it.
                    const barWidth=Math.max(2,usableWidth*weights[index]/weightTotal);
                    ctx.globalAlpha=.18+Math.max(0,Math.min(100,family.value||0))/180;
                    ctx.fillStyle=family.color;
                    ctx.fillRect(barX,barY,barWidth,barHeight);
                    barX+=barWidth+gap;
                }
                if(showForestPoints){
                    const pointSize=Math.max(1.2,Math.min(3.2,tileSize*.075));
                    for(const family of families){
                        for(const point of family.points||[]){
                            const px=point.x*tileSize-camera.x,py=point.y*tileSize-camera.y;
                            if(px<-pointSize||py<-pointSize||px>canvas.width+pointSize||py>canvas.height+pointSize)continue;
                            ctx.globalAlpha=.32+Math.max(0,Math.min(100,point.value||0))/190;
                            ctx.fillStyle=family.color;
                            ctx.fillRect(px-pointSize*.5,py-pointSize*.5,pointSize,pointSize);
                        }
                    }
                }
            }
            for(const marker of cell.markers||[]){
                const mx=marker.x*tileSize-camera.x,my=marker.y*tileSize-camera.y;
                const glyphSize=Math.max(3.2,Math.min(9,tileSize*.19));
                if(mx<-glyphSize||my<-glyphSize||mx>canvas.width+glyphSize||my>canvas.height+glyphSize)continue;
                drawBiomeMarkerGlyph(ctx,marker,mx,my,glyphSize,markerColors[marker.category]||"#e4bd72");
            }
            for(const refuge of cell.refuges||[]){
                const mx=refuge.x*tileSize-camera.x,my=refuge.y*tileSize-camera.y;
                if(mx<-4||my<-4||mx>canvas.width+4||my>canvas.height+4)continue;
                ctx.globalAlpha=.9;
                ctx.fillStyle=refuge.endangered?"#d98282":"#e9dfc8";
                ctx.beginPath();ctx.moveTo(mx,my-markerSize*.8);ctx.lineTo(mx+markerSize*.8,my);ctx.lineTo(mx,my+markerSize*.8);ctx.lineTo(mx-markerSize*.8,my);ctx.closePath();ctx.fill();
            }
            if(cell.protectedArea){
                ctx.globalAlpha=.8;ctx.strokeStyle="#8fd0a0";ctx.lineWidth=Math.max(1,tileSize*.06);
                ctx.setLineDash([Math.max(3,tileSize*.4),Math.max(2,tileSize*.24)]);
                ctx.strokeRect(left+2,top+2,Math.max(2,width-4),Math.max(2,height-4));
                ctx.setLineDash([]);
            }
        }
        ctx.globalAlpha=1;
        // Forest survey stipple. Levels 1 and 2 keep a sparse reading so the
        // region fill remains legible; the third tier switches to one point per
        // forest tile, which is the condensed green carpet the atlas promises.
        // Reading the compact geography arrays avoids rebuilding a forest
        // stand per sampled tile and keeps this bounded to the visible window.
        const forestTier=showForestPoints?3:(state.zoomLevel===2?2:1);
        if(layer==="biomes"){
            if(forestTier===3){
                // Detail 3 is a stipple, not four oversized beads per tile. A
                // 3x3-5x5 grid with a hashed phase fills the woodland with fine
                // points; immediate fillRect calls keep the draw bounded.
                const side=Math.max(3,Math.min(5,Math.round(tileSize/15)));
                const total=side*side;
                const radius=Math.max(1.45,Math.min(2.6,tileSize*.04));
                const size=radius*2;
                ctx.fillStyle="#a9ee7a";
                ctx.globalAlpha=.9;
                for(let y=minY;y<=maxY;y++){
                    for(let x=minX;x<=maxX;x++){
                        if(!isExploredAt(x,y))continue;
                        const share=forestCoverShareAt(x,y);
                        if(share<.08)continue;
                        const left=x*tileSize-camera.x,top=y*tileSize-camera.y;
                        const noise=(Math.imul(x+1,0x9e3779b1)^Math.imul(y+1,0x85ebca6b))>>>0;
                        const count=Math.max(1,Math.round(total*(.4+share*.6)));
                        const phase=noise%total;
                        for(let i=0;i<count;i++){
                            // 7 is coprime with 16, 25 and 36, so each slot is
                            // visited once before the chosen points wrap.
                            const slot=(phase+i*7)%total;
                            const col=slot%side,row=Math.floor(slot/side);
                            const ox=(col+.5)/side;
                            const oy=(row+.5)/side;
                            const jitterX=(((noise>>(i*3+4))&7)/7-.5)*.16;
                            const jitterY=(((noise>>(i*3+7))&7)/7-.5)*.16;
                            const px=left+(ox+jitterX)*tileSize-size*.5;
                            const py=top+(oy+jitterY)*tileSize-size*.5;
                            ctx.fillRect(px,py,size,size);
                        }
                    }
                }
            }else{
                const sample=forestTier===2?3:6;
                const radius=forestTier===2
                    ?Math.max(1.8,tileSize*sample*.075)
                    :Math.max(1.8,tileSize*sample*.13);
                ctx.fillStyle=forestTier===2?"#80c26e":"#6ea45e";
                for(let y=minY;y<=maxY;y+=sample){
                    for(let x=minX;x<=maxX;x+=sample){
                        if(!isExploredAt(x,y))continue;
                        const share=forestCoverShareAt(x,y);
                        if(share<.08)continue;
                        const left=x*tileSize-camera.x,top=y*tileSize-camera.y;
                        const noise=(Math.imul(x+1,0x9e3779b1)^Math.imul(y+1,0x85ebca6b))>>>0;
                        const driftX=((noise&7)/7-.5)*.2;
                        const driftY=(((noise>>3)&7)/7-.5)*.2;
                        ctx.globalAlpha=.44+share*.44;
                        const px=left+(.5+driftX)*tileSize;
                        const py=top+(.5+driftY)*tileSize;
                        ctx.beginPath();
                        ctx.arc(px,py,radius,0,Math.PI*2);
                        ctx.fill();
                    }
                }
            }
        }
        ctx.globalAlpha=1;
        ctx.restore();
        return;
    }
    if(layer==="water"){
        // 1.5 hydrology overlay: the same derived grid the water panel reads.
        // Only visible, explored cells are painted, so the cost is bounded by
        // the viewport rather than by world size. The wash only changes when
        // the camera, zoom, season or derived grid changes, so it is cached for
        // the intervening frames; work markers below stay live.
        const hydrology=state.hydrology;
        if(!hydrology){ctx.restore();return;}
        // Rebuilding the hydrology wash for every camera step forced a
        // full-viewport 2D repaint that is invisible to the draw ledger: the
        // commands are cheap, but the 1200x1800 software rasterisation lands in
        // the compositor and was the unnamed 50-140 ms stall on a weak pan.
        // The wash is static world content, so while the map moves the previous
        // finished frame is shifted with the camera (same idea as the detail
        // layer). A settled frame repaints exactly. Zoom changes fall through
        // because a translated raster cannot represent them.
        if (isLowEndPan() && waterFrameCanvas && waterFrameCameraZoom === zoom
            && waterFrameBaseRevision === waterOverlayRevision) {
            ctx.drawImage(waterFrameCanvas,
                waterFrameCameraX - camera.x, waterFrameCameraY - camera.y,
                canvas.width, canvas.height);
            for(const marker of waterWorkMarkersForState()){
                const x=marker.x,y=marker.y;
                if(x<minX||x>maxX||y<minY||y>maxY||!isExploredAt(x,y))continue;
                const px=x*tileSize-camera.x+tileSize*.5,py=y*tileSize-camera.y+tileSize*.5;
                ctx.globalAlpha=.92;
                ctx.fillStyle=WATER_WORK_MARKER_COLORS[marker.kind]||"#8fc7c4";
                ctx.beginPath();
                ctx.arc(px,py,Math.max(2.2,tileSize*.12),0,Math.PI*2);
                ctx.fill();
            }
            ctx.globalAlpha=1;
            return;
        }
        const season=waterSeasonForState();
        const waterW=canvas.width;
        const waterH=canvas.height;
        if(!waterOverlayCanvas||waterOverlayCanvas.width!==waterW||waterOverlayCanvas.height!==waterH
            ||waterOverlayCameraX!==camera.x||waterOverlayCameraY!==camera.y
            ||waterOverlayZoom!==zoom||waterOverlayHydrology!==hydrology
            ||waterOverlayExploredRevision!==(Number(state.exploredRevision)||0)
            ||waterOverlayWaterRevision!==(Number(hydrology.waterRevision)||0)){
            if(!waterOverlayCanvas)waterOverlayCanvas=document.createElement("canvas");
            if(waterOverlayCanvas.width!==waterW||waterOverlayCanvas.height!==waterH){
                waterOverlayCanvas.width=waterW;
                waterOverlayCanvas.height=waterH;
            }
            const cacheCtx=waterOverlayCanvas.getContext("2d");
            cacheCtx.setTransform(1,0,0,1,0,0);
            cacheCtx.globalAlpha=1;
            cacheCtx.clearRect(0,0,canvas.width,canvas.height);
            paintWaterHydrology(cacheCtx,hydrology,minX,minY,maxX,maxY,tileSize,camera);
            // Present only the painted part of the wash. Outside this box the
            // cache is transparent, so skipping it is pixel-identical while
            // keeping the per-frame software blend proportional to real water
            // rather than to the whole viewport.
            const hydroCode=WATER_TYPE_BY_CODE;
            let cellMinX=Infinity,cellMinY=Infinity,cellMaxX=-1,cellMaxY=-1;
            for(let y=minY;y<=maxY;y++){
                for(let x=minX;x<=maxX;x++){
                    if(!isExploredAt(x,y))continue;
                    const index=y*hydrology.width+x;
                    const typeId=hydroCode[hydrology.type[index]]||"none";
                    const aquatic=typeId!=="none"&&typeId!=="dry-channel";
                    if(!aquatic&&!hydrology.wet[index]&&hydrology.channel[index]!==1&&hydrology.waterDistance[index]>1)continue;
                    if(x<cellMinX)cellMinX=x;
                    if(x>cellMaxX)cellMaxX=x;
                    if(y<cellMinY)cellMinY=y;
                    if(y>cellMaxY)cellMaxY=y;
                }
            }
            waterOverlayCells=cellMaxX>=cellMinX?{minX:cellMinX,minY:cellMinY,maxX:cellMaxX,maxY:cellMaxY}:null;
            waterOverlayBounds=waterOverlayCells?{
                x:Math.max(0,Math.floor(waterOverlayCells.minX*tileSize-camera.x)),
                y:Math.max(0,Math.floor(waterOverlayCells.minY*tileSize-camera.y)),
                w:Math.min(canvas.width,Math.ceil((waterOverlayCells.maxX+1)*tileSize-camera.x))-Math.max(0,Math.floor(waterOverlayCells.minX*tileSize-camera.x)),
                h:Math.min(canvas.height,Math.ceil((waterOverlayCells.maxY+1)*tileSize-camera.y))-Math.max(0,Math.floor(waterOverlayCells.minY*tileSize-camera.y))
            }:null;
            waterOverlayCameraX=camera.x;
            waterOverlayCameraY=camera.y;
            waterOverlayZoom=zoom;
            waterOverlayHydrology=hydrology;
            waterOverlayWaterRevision=Number(hydrology.waterRevision)||0;
            waterOverlayExploredRevision=Number(state.exploredRevision)||0;
            waterOverlayRevision++;
        }
        // The flood band moves continuously, but its alpha changes by less than
        // one 8-bit step inside a 0.02 flood-bias bucket. Compose the seasonal
        // layer over the cached base per bucket, then present the finished
        // viewport with one blit instead of repainting the shoreline daily.
        // Numeric revisions and buckets replace the old per-frame key strings;
        // this hot path now allocates nothing between calendar days.
        const floodBucket=Math.round(season.floodBias*50);
        const snowBucket=Math.round(season.snowCover*100);
        // A new flood or levee changes the derived water revision without
        // moving the camera. Repaint the seasonal layer for that revision so
        // the map cannot keep showing yesterday's flood outline.
        const waterRevision=Number(hydrology.waterRevision)||0;
        const frameBaseChanged=!waterFrameCanvas
            ||waterFrameCanvas.width!==waterW||waterFrameCanvas.height!==waterH
            ||waterFrameBaseRevision!==waterOverlayRevision;
        if(frameBaseChanged){
            if(!waterFrameCanvas)waterFrameCanvas=document.createElement("canvas");
            if(waterFrameCanvas.width!==waterW||waterFrameCanvas.height!==waterH){
                waterFrameCanvas.width=waterW;
                waterFrameCanvas.height=waterH;
            }
        }
        if(frameBaseChanged||floodBucket!==waterFrameFloodBucket||snowBucket!==waterFrameSnowBucket
            ||waterRevision!==waterFrameWaterRevision){
            const frameCtx=waterFrameCanvas.getContext("2d");
            frameCtx.setTransform(1,0,0,1,0,0);
            frameCtx.globalAlpha=1;
            if(frameBaseChanged){
                frameCtx.clearRect(0,0,canvas.width,canvas.height);
            }else if(waterOverlayBounds){
                frameCtx.clearRect(waterOverlayBounds.x,waterOverlayBounds.y,waterOverlayBounds.w,waterOverlayBounds.h);
            }
            if(waterOverlayBounds){
                const {x,y,w,h}=waterOverlayBounds;
                frameCtx.drawImage(waterOverlayCanvas,x,y,w,h,x,y,w,h);
            }
            if(waterOverlayCells){
                const cells=waterOverlayCells;
                paintWaterSeason(frameCtx,hydrology,season,cells.minX,cells.minY,cells.maxX,cells.maxY,tileSize,camera);
            }
            waterFrameFloodBucket=floodBucket;
            waterFrameSnowBucket=snowBucket;
            waterFrameWaterRevision=waterRevision;
            waterFrameBaseRevision=waterOverlayRevision;
            waterFrameCameraX=camera.x;
            waterFrameCameraY=camera.y;
            waterFrameCameraZoom=zoom;
        }
        ctx.globalAlpha=1;
        if(waterOverlayBounds){
            const {x,y,w,h}=waterOverlayBounds;
            ctx.drawImage(waterFrameCanvas,x,y,w,h,x,y,w,h);
        }
        // The Water survey reads lakes and wetlands from the cached wash. Its
        // rivers come from the same ribbon owner as Terrain, so both layers
        // show one continuous channel instead of two different river shapes.
        drawRiverNetwork(ctx,zoom,camera,canvas);
        for(const marker of waterWorkMarkersForState()){
            const x=marker.x,y=marker.y;
            if(x<minX||x>maxX||y<minY||y>maxY||!isExploredAt(x,y))continue;
            const px=x*tileSize-camera.x+tileSize*.5,py=y*tileSize-camera.y+tileSize*.5;
            ctx.globalAlpha=.92;
            ctx.fillStyle=WATER_WORK_MARKER_COLORS[marker.kind]||"#8fc7c4";
            ctx.beginPath();
            ctx.arc(px,py,Math.max(1.6,Math.min(4,tileSize*.16)),0,Math.PI*2);
            ctx.fill();
            ctx.strokeStyle="#2e4b4b";
            ctx.lineWidth=Math.max(.6,tileSize*.025);
            ctx.stroke();
        }
        ctx.globalAlpha=1;
        ctx.restore();
        return;
    }
    if(layer==="roads"){
        const roads=getRoadTiles();
        ctx.globalAlpha=.42;
        for(const road of roads){
            if(road.x<minX||road.x>maxX||road.y<minY||road.y>maxY)continue;
            if(!isExploredAt(road.x,road.y))continue;
            const style=ROAD_TYPES[road.type];
            if(!style)continue;
            const x=road.x*tileSize-camera.x+tileSize*.5;
            const y=road.y*tileSize-camera.y+tileSize*.5;
            ctx.fillStyle=style.color;
            ctx.beginPath();
            ctx.arc(x,y,Math.max(2.5,tileSize*.52),0,Math.PI*2);
            ctx.fill();
        }
        ctx.restore();
        return;
    }
    const sample=Math.max(2,Math.ceil(4/Math.max(.35,zoom)));
    for(let y=minY;y<=maxY;y+=sample){
        for(let x=minX;x<=maxX;x+=sample){
            if(!isExploredAt(x,y))continue;
            if(!isForestSightVisible(x+.5,y+.5))continue;
            let node;
            try{node=getResourceNodeAt(x,y);}catch{continue;}
            if(!node)continue;
            const px=x*tileSize-camera.x+tileSize*.5;
            const py=y*tileSize-camera.y+tileSize*.5;
            const size=Math.max(3,tileSize*sample*.62);
            if(layer==="resources"){
                const forest=node.forestCapacity?Math.max(0,Math.min(1,node.forestStock/node.forestCapacity)):0;
                const stone=node.stoneCapacity?Math.max(0,Math.min(1,node.stoneStock/node.stoneCapacity)):0;
                if(forest>.03){
                    ctx.globalAlpha=.18+forest*.62;
                    ctx.fillStyle="#5f8f54";
                    ctx.fillRect(px-size*.5,py-size*.5,size,size);
                }
                if(stone>.03){
                    ctx.globalAlpha=.16+stone*.58;
                    ctx.fillStyle="#a9a39a";
                    ctx.beginPath();
                    ctx.moveTo(px,py-size*.42);ctx.lineTo(px+size*.4,py);
                    ctx.lineTo(px,py+size*.42);ctx.lineTo(px-size*.4,py);ctx.closePath();ctx.fill();
                }
                if(Number(node.fertility)>=55){
                    ctx.globalAlpha=.35;
                    ctx.fillStyle="#d2b262";
                    ctx.beginPath();ctx.arc(px,py,Math.max(1.5,size*.16),0,Math.PI*2);ctx.fill();
                }
            }else if(layer==="fertility"){
                const fertility=Math.max(0,Math.min(1,Number(node.fertility)/100));
                ctx.globalAlpha=.18+fertility*.52;
                ctx.fillStyle="rgb("+(Math.round(93+55*fertility))+","+(Math.round(75+105*fertility))+","+(Math.round(50+35*fertility))+")";
                ctx.fillRect(px-size*.5,py-size*.5,size,size);
            }
        }
    }
    ctx.globalAlpha=1;
    ctx.restore();
}

function fieldColor(stage){
    return {fallow:"#9b8156",sown:"#b9a45c",growing:"#71934d",ripe:"#d8ac45",harvested:"#8a7450"}[stage]||"#9b8156";
}
function drawForesterStewardshipOverlay(ctx,zoom,camera,canvas){
    const selected=state.entities.find(entity=>!entity.dead&&entity.type===TYPE.FORESTER&&String(entity.id)===String(state.selectedBuildingId));
    if(!selected)return;
    if(!isForestSightVisible(selected.x,selected.y))return;
    const cellPx=CELL*zoom;
    if(cellPx<10)return;
    const x=Math.floor(selected.x),y=Math.floor(selected.y),radius=5;
    const left=(x-radius)*cellPx-camera.x,top=(y-radius)*cellPx-camera.y;
    const size=(radius*2+1)*cellPx;
    if(left+size<0||top+size<0||left>canvas.width||top>canvas.height)return;
    ctx.save();
    ctx.setLineDash([Math.max(4,cellPx*.13),Math.max(3,cellPx*.09)]);
    ctx.lineWidth=Math.max(1,zoom*1.1);
    ctx.strokeStyle="rgba(209,180,118,.5)";
    ctx.strokeRect(left,top,size,size);
    ctx.setLineDash([]);
    for(let oy=-radius;oy<=radius;oy++){
        for(let ox=-radius;ox<=radius;ox++){
            const node=getResourceNodeAt(x+ox,y+oy);
            if(!node||node.forestCapacity<=0||node.forestStock>=node.forestCapacity)continue;
            const ratio=node.forestStock/Math.max(1,node.forestCapacity);
            const px=(x+ox+.5)*cellPx-camera.x;
            const py=(y+oy+.5)*cellPx-camera.y;
            if(px< -cellPx||py< -cellPx||px>canvas.width+cellPx||py>canvas.height+cellPx)continue;
            ctx.beginPath();
            ctx.arc(px,py,Math.max(3,cellPx*.085),0,Math.PI*2);
            ctx.fillStyle=ratio<=0?"#e9857b":ratio<.5?"#e4bd72":"#a3d6a7";
            ctx.globalAlpha=.92;
            ctx.fill();
            ctx.globalAlpha=1;
            ctx.lineWidth=Math.max(1,cellPx*.018);
            ctx.strokeStyle="rgba(15,22,13,.85)";
            ctx.stroke();
        }
    }
    ctx.restore();
}

function drawFieldTile(ctx,entity,zoom,camera,alpha=1){
    if(!isForestSightVisible(entity.x,entity.y))return;
    const tile=CELL*zoom,x=entity.x*tile-camera.x,y=entity.y*tile-camera.y;
    const size=tile*1.9;
    const left=x-size*.5+tile*.5,top=y-size*.5+tile*.5;
    ctx.save();
    if(tabletopEnabled()){
        // A field is a parcel on the map, not a translucent square: parchment
        // base, ink border, crop tint and furrows that survive the wheel zoom.
        ctx.globalAlpha=Math.max(alpha,.88);
        ctx.fillStyle=TABLETOP.paper;
        ctx.fillRect(left,top,size,size);
        ctx.fillStyle=fieldColor(entity.field?.stage);
        ctx.globalAlpha=Math.max(alpha,.32);
        ctx.fillRect(left+size*.08,top+size*.08,size*.84,size*.84);
        ctx.globalAlpha=1;
        ctx.strokeStyle=TABLETOP.inkSoft;ctx.lineWidth=Math.max(.8,tile*.055);
        ctx.strokeRect(left+.5,top+.5,size-1,size-1);
        ctx.strokeStyle="rgba(60,49,34,.52)";ctx.lineWidth=Math.max(.6,tile*.028);
        const rows=zoom>=.7?7:4;
        for(let row=0;row<rows;row++){
            const yy=top+size*(row+.5)/rows;
            ctx.beginPath();ctx.moveTo(left+size*.1,yy);ctx.lineTo(left+size*.9,yy);ctx.stroke();
        }
        // A second pass of short marks breaks the ruler-straight rows.
        if(zoom>=1.1){
            ctx.strokeStyle="rgba(72,56,34,.34)";
            for(let row=0;row<rows;row+=2){
                const yy=top+size*(row+.72)/rows;
                ctx.beginPath();ctx.moveTo(left+size*.24,yy);ctx.lineTo(left+size*.46,yy);
                ctx.moveTo(left+size*.58,yy);ctx.lineTo(left+size*.78,yy);ctx.stroke();
            }
        }
        ctx.restore();
        return;
    }
    ctx.globalAlpha=alpha;ctx.fillStyle=fieldColor(entity.field?.stage);
    ctx.fillRect(left,top,size,size);
    ctx.strokeStyle="rgba(54,43,26,.55)";ctx.lineWidth=Math.max(.7,tile*.035);
    for(let row=0;row<4;row++){
        const yy=top+size*(row+.5)/4;
        ctx.beginPath();ctx.moveTo(left+size*.08,yy);ctx.lineTo(left+size*.92,yy);ctx.stroke();
    }
    ctx.restore();
}
function drawFieldPatches(ctx,zoom,camera,canvas){
    const tile=CELL*zoom;
    if(tile<2)return;
    // Crop detail is entity art, not ground. A dense field block cost 62 ms in
    // one near-pan frame on the 4x profile. Hide it while the camera moves,
    // exactly like units and carriers; the settled frame restores every field.
    if(state.mapPanning===true)return;
    for(const entity of state.entities){
        if(entity.dead||!entity.field)continue;
        const px=entity.x*tile-camera.x,py=entity.y*tile-camera.y;
        if(px< -tile*4||py< -tile*4||px>canvas.width+tile*4||py>canvas.height+tile*4)continue;
        drawFieldTile(ctx,entity,zoom,camera,0.55);
    }
}
function drawConstructionSites(ctx,zoom,camera,canvas){
    const tile=CELL*zoom;
    if(tile<3)return;
    ctx.save();
    for(const entity of state.entities){
        const construction=entity.construction;
        if(entity.dead||!construction||construction.stage>=3)continue;
        if(!isForestSightVisible(entity.x,entity.y))continue;
        const px=entity.x*tile-camera.x,py=entity.y*tile-camera.y;
        if(px< -tile*4||py< -tile*4||px>canvas.width+tile*4||py>canvas.height+tile*4)continue;
        const width=tile*1.65,height=tile*1.65;
        const x=px-width*.32,y=py-height*.32;
        ctx.fillStyle="rgba(52,41,28,.34)";ctx.fillRect(x,y,width,height);
        ctx.strokeStyle="rgba(228,189,114,.9)";ctx.lineWidth=Math.max(1,tile*.06);
        ctx.setLineDash([Math.max(2,tile*.16),Math.max(2,tile*.12)]);
        ctx.strokeRect(x,y,width,height);ctx.setLineDash([]);
        for(let i=0;i<3;i++){
            ctx.beginPath();ctx.moveTo(x+width*(.2+i*.28),y+height*.8);ctx.lineTo(x+width*(.2+i*.28),y+height*.2);ctx.stroke();
        }
        const percent=Math.max(0,Math.min(1,((construction.stage||0)+(Number(construction.progress)||0))/3));
        const barW=Math.max(24,tile*1.4),barH=Math.max(3,tile*.1);
        ctx.fillStyle="rgba(27,22,16,.78)";ctx.fillRect(x,y-7,barW,barH);
        ctx.fillStyle=construction.paused?"#b57942":"#8dbd72";ctx.fillRect(x,y-7,barW*percent,barH);
    }
    ctx.restore();
}
function drawLogisticsRoutes(ctx,zoom,camera,canvas){
    if(state.mapLayer!=="logistics")return;
    const tile=CELL*zoom;
    if(tile<2)return;
    let snapshot;
    try{snapshot=getLogisticsSnapshot();}catch{return;}
    ctx.save();ctx.lineWidth=Math.max(1.2,tile*.07);
    for(const job of snapshot.jobs||[]){
        const from=state.entities.find(entity=>!entity.dead&&entity.id===job.from?.id);
        const to=state.entities.find(entity=>!entity.dead&&entity.id===job.to?.id);
        if(!from||!to)continue;
        if(!isForestSightVisible(from.x,from.y)||!isForestSightVisible(to.x,to.y))continue;
        const x1=from.x*tile-camera.x+tile*.5,y1=from.y*tile-camera.y+tile*.5;
        const x2=to.x*tile-camera.x+tile*.5,y2=to.y*tile-camera.y+tile*.5;
        ctx.strokeStyle=job.status==="blocked"||job.reason?"rgba(164,71,57,.8)":"rgba(93,124,137,.82)";
        ctx.setLineDash(job.status==="blocked"||job.reason?[6,5]:[2,4]);
        ctx.beginPath();ctx.moveTo(x1,y1);ctx.lineTo(x2,y2);ctx.stroke();
        ctx.fillStyle=ctx.strokeStyle;ctx.beginPath();ctx.arc(x1,y1,2.5,0,Math.PI*2);ctx.fill();ctx.beginPath();ctx.arc(x2,y2,2.5,0,Math.PI*2);ctx.fill();
    }
    ctx.setLineDash([]);ctx.restore();
}
function drawCarriers(ctx,zoom,camera,canvas){
    if(zoom<.45)return;
    if(state.mapPanning===true)return;
    let carriers;
    try{carriers=getCarriersForRender();}catch{return;}
    const now=performance.now();
    if(now>=visibleCarrierIdsUntil){
        visibleCarrierIdsUntil=now+250;
        // A carrier is a small moving dot. On the weak profile the per-carrier
        // forest DDA cost more than the dot itself; the shipped forest preset
        // keeps carriers visible above the canopy instead.
        const checkCanopy=!(state.forestPerformance&&Number(state.renderScale)<0.75);
        visibleCarrierIdsCache=new Set((checkCanopy?carriers.filter(carrier=>isForestSightVisible(carrier.x,carrier.y)):carriers)
            .map(carrier=>carrier.id));
    }
    const tile=CELL*zoom;
    // Keep the weak-device map readable and bounded: at this zoom the dots
    // overlap into noise, and drawing every active route in one frame was the
    // remaining 27 ms carrier pass after a pan settled.
    const weak=state.forestPerformance&&Number(state.renderScale)<0.75;
    // Weak phones get the nearest twelve active route dots, the same bounded
    // policy used for entity LOD; the remaining routes stay in the logistics
    // panel and their roads/warehouses remain on the map.
    const drawable=weak?carriers.slice(0,WEAK_CARRIER_DOT_LIMIT):carriers;
    ctx.save();
    for(const carrier of drawable){
        if(!visibleCarrierIdsCache.has(carrier.id))continue;
        const x=carrier.x*tile-camera.x,y=carrier.y*tile-camera.y;
        if(x< -tile||y< -tile||x>canvas.width+tile||y>canvas.height+tile)continue;
        ctx.fillStyle="rgba(228,189,114,.95)";ctx.strokeStyle="#4a3425";ctx.lineWidth=Math.max(1,tile*.05);
        ctx.beginPath();ctx.arc(x,y,Math.max(3,tile*.2),0,Math.PI*2);ctx.fill();ctx.stroke();
        if(carrier.cargo){ctx.fillStyle="#d8c59d";ctx.fillRect(x-tile*.13,y-tile*.28,tile*.26,tile*.2);ctx.strokeRect(x-tile*.13,y-tile*.28,tile*.26,tile*.2);}
    }
    ctx.restore();
}

// ═══════════════════════════════════════════════════════════════
//  VIGNETTE
// ═══════════════════════════════════════════════════════════════

let vignetteContext = null;
let vignetteWidth = 0;
let vignetteHeight = 0;
let vignetteGradient = null;

export function drawVignette() {
    const { ctx, canvas } = state;
    if (!ctx || !canvas) return;
    // The vignette is static for a given backing size. A fresh screen-sized
    // radial gradient on every frame was a steady stream of native gradient
    // objects during the pan; one cached gradient paints the same pixels.
    if (vignetteContext !== ctx || vignetteWidth !== canvas.width || vignetteHeight !== canvas.height) {
        vignetteContext = ctx;
        vignetteWidth = canvas.width;
        vignetteHeight = canvas.height;
        vignetteGradient = ctx.createRadialGradient(
            canvas.width / 2, canvas.height / 2,
            Math.min(canvas.width, canvas.height) * 0.6,
            canvas.width / 2, canvas.height / 2,
            Math.max(canvas.width, canvas.height) * 0.9
        );
        vignetteGradient.addColorStop(0, "transparent");
        vignetteGradient.addColorStop(1, "rgba(9, 13, 9, 0.6)");
    }
    ctx.fillStyle = vignetteGradient;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
}

