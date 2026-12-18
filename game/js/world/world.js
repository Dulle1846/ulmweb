// ═══════════════════════════════════════════════════════════════
//  WORLD — terrain generation, geography and exploration
//  A single height/moisture/temperature model drives the canvas,
//  the gameplay checks and the start-screen preview.
// ═══════════════════════════════════════════════════════════════

import { WORLD_W, WORLD_H, NOISE_SCALE } from '../core/config.js';
import {
    getWorldData, TERRAIN_GENERATION_VERSION,
    classifyTerrain, gameplayBiome, terrainColor,
    normalizeWorldOptions, resolveWorldDimensions, seaLevelFor,
} from './terrain-model.js';
import { state } from '../core/state.js';
import { distance } from '../core/utils.js';
import { generateResourceGeography } from '../systems/resource-geography.js';
import { ensureForestSuccession, resetForestSuccession } from '../systems/forest-succession.js';
import { generateSpecialBiomes, paintSpecialBiomeTint } from '../systems/special-biome-state.js';
import { generateBiomeAtlas, syncBiomeDiscovery } from '../systems/biome-resource-state.js';
import { getClimateMoistureOffset, getClimateTemperatureOffset } from '../systems/climate-drift.js';
import { getHazardMoistureOffsetAt, paintHazardTerrain } from '../systems/hazard-scars.js';
import {
    buildBiomeIndexMap, biomeIndexAt, BIOME_MAP_ORDER,
    BIOME_TINT_COLORS, BIOME_WATER_TINT_COLORS
} from './biome-generation.js';
import { BIOME_GROUND_GRAIN } from './biome-generation-data.js';
import { buildHydrology } from './water.js';
import {
    createFrontierState, frontierEnabled, frontierHeightAt, frontierMoistureAt,
    frontierTemperatureAt, frontierExploredAt, revealFrontierArea,
    resetFrontierState, FRONTIER_BLEND, queueFrontierSurvey, advanceFrontierSurvey,
} from './frontier.js';
import { resetFrontierChunks } from './chunk-store.js';
import { resetChunkStreaming } from './chunk-streamer.js';

export { normalizeWorldOptions, resolveWorldDimensions, seaLevelFor };

// The baked ground layer only depends on the seed, world options and terrain
// version. Loading the same realm must not re-run the per-pixel palette and
// hillshade loop; cache the untinted pixels and repaint the save's rare-biome
// tint over an exact copy. One entry is enough: a new seed replaces it.
// ── dimensions ────────────────────────────────────────────────

export function worldWidth() {
    return Number(state.worldW) || WORLD_W;
}

export function worldHeight() {
    return Number(state.worldH) || WORLD_H;
}

// ═══════════════════════════════════════════════════════════════
//  GENERATION
// ═══════════════════════════════════════════════════════════════

function markWorldTime(name, startedAt) {
    const times = globalThis.__KAC_LOAD_TIMES;
    if (times && Number.isFinite(startedAt)) times[name] = Math.round((performance.now() - startedAt) * 10) / 10;
}

let skipNextForestSuccessionGeneration = false;

// A save with a forest-succession snapshot replaces the generated baseline
// before anything reads it. Skipping the throwaway seed scan keeps the same
// restored state and removes one full-map pass from the load path.
export function skipNextForestSuccessionForRestore() {
    skipNextForestSuccessionGeneration = true;
}

export function initWorld(seed = state.worldSeed, options = state.worldOptions, terrainVersion = TERRAIN_GENERATION_VERSION) {
    const skipForestSuccession = skipNextForestSuccessionGeneration;
    skipNextForestSuccessionGeneration = false;
    state.worldOptions = normalizeWorldOptions(options);
    const worldSeed = Number.isSafeInteger(Number(seed)) && Number(seed) > 0
        ? Number(seed)
        : 1 + Math.floor(Math.random() * 2147483000);
    state.worldSeed = worldSeed;

    const dims = resolveWorldDimensions(state.worldOptions);
    state.worldW = dims.w;
    state.worldH = dims.h;
    state.worldSizeId = dims.id;
    state.seaLevel = seaLevelFor(state.worldOptions);
    state.terrainVersion = terrainVersion;
    // The hydrology grid is derived from the new terrain and is never saved;
    // drop the previous realm's grid so the first water lookup rebuilds it.
    state.hydrology = null;
    state.fogCanvas = null;
    state.fogDirty = true;
    state.fogExploredRef = null;

    // One shared, cached world data set backs both the forge preview and the
    // live realm. Starting the displayed world reuses its exact terrain arrays.
    const worldDataStarted = performance.now();
    const worldData = getWorldData(worldSeed, state.worldOptions, terrainVersion);
    markWorldTime("worldDataMs", worldDataStarted);
    state.heightMap = worldData.heights;
    state.moistureMap = worldData.moistures;
    state.temperatureMap = worldData.temperatures;
    state.terrainResolution = worldData.resolution;
    state.terrainPixW = worldData.pixW;
    state.terrainPixH = worldData.pixH;
    state.rivers = worldData.rivers;

    // 1.5: one derived hydrology grid from the very same heights, moisture,
    // temperature and carved river paths. It is built on the loading path and
    // never saved, so the first farm, household or panel already reads it.
    const hydrologyStarted = performance.now();
    state.hydrology = buildHydrology({
        seed: worldSeed,
        width: dims.w, height: dims.h,
        sea: state.seaLevel,
        climate: state.worldOptions.climate,
        heights: state.heightMap,
        moistures: state.moistureMap,
        temperatures: state.temperatureMap,
        resolution: state.terrainResolution,
        pixW: state.terrainPixW,
        pixH: state.terrainPixH,
        riverPaths: state.rivers,
    });
    state.hydrology.terrainVersion = terrainVersion;
    markWorldTime("hydrologyMs", hydrologyStarted);

    const W = dims.w;
    const H = dims.h;

    // 1.2.22: one coarse biome identity map for the baked ground hue. It is
    // derived from the same arrays, sampled every fourth tile, and never saved.
    const biomeMapStarted = performance.now();
    state.biomeIndexMap = buildBiomeIndexMap({
        heights: state.heightMap,
        moistures: state.moistureMap,
        temperatures: state.temperatureMap,
        resolution: state.terrainResolution,
        pixW: state.terrainPixW,
        pixH: state.terrainPixH,
        width: W, height: H, sea: state.seaLevel, seed: worldSeed
    }, 4);
    markWorldTime("biomeMapMs", biomeMapStarted);

    const resourceStarted = performance.now();
    generateResourceGeography(worldSeed);
    markWorldTime("resourceMs", resourceStarted);
    const forestStarted = performance.now();
    resetForestSuccession();
    if (!skipForestSuccession) ensureForestSuccession();
    markWorldTime("forestMs", forestStarted);
    // The rare atlas is generated from the same seed and terrain samples as
    // the normal biomes. It is a handful of regions plus one byte per tile, not
    // a second tile-object graph.
    const specialStarted = performance.now();
    generateSpecialBiomes(worldSeed, state.worldOptions, {
        heights: state.heightMap,
        moistures: state.moistureMap,
        temperatures: state.temperatureMap,
        resolution: state.terrainResolution,
        pixW: state.terrainPixW,
        pixH: state.terrainPixH,
        W, H, sea: state.seaLevel,
    });
    markWorldTime("specialMs", specialStarted);
    const atlasStarted = performance.now();
    // 1.2.19 builds one bounded 6×6 region atlas from the same terrain samples.
    // It is generated after the rare-biome atlas so both systems read the same
    // world, and it stores only compact region/resource rows.
    generateBiomeAtlas(worldSeed, {
        heights: state.heightMap,
        moistures: state.moistureMap,
        temperatures: state.temperatureMap,
        resolution: state.terrainResolution,
        pixW: state.terrainPixW,
        pixH: state.terrainPixH,
        W, H, sea: state.seaLevel,
    });
    markWorldTime("atlasMs", atlasStarted);

    const exploreStarted = performance.now();
    state.explored = [];
    for (let x = 0; x < W; x++) {
        state.explored[x] = [];
        for (let y = 0; y < H; y++) state.explored[x][y] = false;
    }
    // The founded realm is the start region of an endless field. Reset the
    // sparse outside map and the chunk cache before the opening reveal; a
    // loaded save overlays its own explored frontier afterwards.
    resetFrontierState({ mode: 'endless' });
    resetFrontierChunks();
    resetChunkStreaming();
    state.frontierSurveyX = NaN;
    state.frontierSurveyY = NaN;
    revealArea(Math.floor(W / 2), Math.floor(H / 2), Math.max(18, Math.round(W * 0.13)));
    // A frontier realm knows the rim of its own start region. The thin surveyed
    // band makes the join visible from the first pan instead of hiding it under
    // fog; the interior still has to be explored by play.
    revealLegacyEdgeBand(3);
    // The starting clearing is real exploration and therefore reveals the
    // regions it actually covers. Rare deposits stay hidden until surveyed.
    syncBiomeDiscovery({ silent: true });
    markWorldTime("exploreMs", exploreStarted);
    const prerenderStarted = performance.now();
    prerenderTerrain();
    markWorldTime("prerenderMs", prerenderStarted);
}

// ═══════════════════════════════════════════════════════════════
//  PRERENDER — colour, hillshade and coastal detail are baked once
// ═══════════════════════════════════════════════════════════════

export function prerenderTerrain() {
    const res = state.terrainResolution;
    const pixW = state.terrainPixW;
    const pixH = state.terrainPixH;
    if (!pixW || !pixH || !state.heightMap) return;

    const tc = document.createElement('canvas');
    tc.width = pixW;
    tc.height = pixH;
    const tctx = tc.getContext('2d');
    // The old cache kept a 704x704 Uint8ClampedArray (about two megabytes)
    // alive for the whole session just to shorten a realm reload. It was one
    // of the largest live objects the pan's mark-compact had to evacuate; the
    // reload now repaints the base once instead.
    const imageData = tctx.createImageData(pixW, pixH);
    {
        const data = imageData.data;
        const sea = state.seaLevel;
        const climate = state.worldOptions?.climate || 'temperate';
        const heights = state.heightMap;
        const moistures = state.moistureMap;
        const temperatures = state.temperatureMap;
        const worldSeed = state.worldSeed;
        const resolution = state.terrainResolution || 1;
        const highRelief = climate === 'mountain' || climate === 'volcanic';
        const reliefScale = highRelief ? 5600 : 2400;
        const map = state.biomeIndexMap;
        const stride = Math.max(1, Number(map?.stride) || 4);
        const mapWidth = map?.width || 1;
        const mapHeight = map?.height || 1;
        const mapIds = map?.ids || null;
        const pixelColor = new Float64Array(3);
        // Column mapping depends only on px, so resolve it once per bake column
        // instead of once per pixel. Row mapping is resolved once per row.
        const colX0 = new Int32Array(pixW), colX1 = new Int32Array(pixW), colFx = new Float64Array(pixW);
        for (let px = 0; px < pixW; px++) {
            const mx = (px / resolution) / stride - 0.5;
            const x0 = Math.max(0, Math.min(mapWidth - 1, Math.floor(mx)));
            colX0[px] = x0;
            colX1[px] = Math.min(mapWidth - 1, x0 + 1);
            colFx[px] = mapWidth > 1 ? Math.max(0, Math.min(1, mx - x0)) : 0;
        }

        for (let py = 0; py < pixH; py++) {
            const my = (py / resolution) / stride - 0.5;
            const y0 = Math.max(0, Math.min(mapHeight - 1, Math.floor(my)));
            const y1 = Math.min(mapHeight - 1, y0 + 1);
            const fy = mapHeight > 1 ? Math.max(0, Math.min(1, my - y0)) : 0;
            const row0 = y0 * mapWidth, row1 = y1 * mapWidth;
            for (let px = 0; px < pixW; px++) {
                const idx = py * pixW + px;
                const h = heights[idx];
                const m = moistures[idx] ?? 0.5;
                const temperature = temperatures?.[idx] ?? 0.55;

                // Hillshade from the height gradient: light comes from the north-west,
                // so south-east facing slopes fall into shade. Baked during prerender.
                const west = terrainHeight(px - 1, py, h);
                const north = py > 0 ? heights[idx - pixW] : h;
                const northWest = px > 0 && py > 0 ? heights[idx - pixW - 1] : h;
                const slope = h - (west + north + northWest) / 3;
                // Mountain relief needs a harder key light than pasture: the same
                // height step can be a 30-degree ridge or a gentle field. Increase
                // only the mountain bake, leaving every other climate's goldens and
                // illumination contract untouched.
                const hillshade = highRelief
                    ? Math.max(-52, Math.min(58, slope * reliefScale))
                    : Math.max(-30, Math.min(32, slope * reliefScale));

                const color = terrainColor(h, m, temperature, px, py, climate, sea, hillshade, worldSeed, pixelColor);
                // Sample the coarse identity field with bilinear weights. The
                // four-tile source cells become gradients instead of four-tile
                // colour blocks, so a biome edge is organic in the bake itself.
                const x0 = colX0[px], x1 = colX1[px], fx = colFx[px];
                const i00 = mapIds?.[row0 + x0] || 0;
                const i10 = mapIds?.[row0 + x1] || i00;
                const i01 = mapIds?.[row1 + x0] || i00;
                const i11 = mapIds?.[row1 + x1] || i01;
                const w00 = (1 - fx) * (1 - fy), w10 = fx * (1 - fy);
                const w01 = (1 - fx) * fy, w11 = fx * fy;
                const water = h < sea;
                let washR, washG, washB, wash;
                if (water) {
                    const w00c = BIOME_WATER_TINT_COLORS[i00] || BIOME_WATER_TINT_COLORS[0];
                    const w10c = BIOME_WATER_TINT_COLORS[i10] || w00c;
                    const w01c = BIOME_WATER_TINT_COLORS[i01] || w00c;
                    const w11c = BIOME_WATER_TINT_COLORS[i11] || w01c;
                    washR = w00c[0] * w00 + w10c[0] * w10 + w01c[0] * w01 + w11c[0] * w11;
                    washG = w00c[1] * w00 + w10c[1] * w10 + w01c[1] * w01 + w11c[1] * w11;
                    washB = w00c[2] * w00 + w10c[2] * w10 + w01c[2] * w01 + w11c[2] * w11;
                    wash = 0.11;
                } else {
                    const t00 = BIOME_TINT_COLORS[i00] || BIOME_TINT_COLORS[0];
                    const t10 = BIOME_TINT_COLORS[i10] || t00;
                    const t01 = BIOME_TINT_COLORS[i01] || t00;
                    const t11 = BIOME_TINT_COLORS[i11] || t01;
                    washR = t00[0] * w00 + t10[0] * w10 + t01[0] * w01 + t11[0] * w11;
                    washG = t00[1] * w00 + t10[1] * w10 + t01[1] * w01 + t11[1] * w11;
                    washB = t00[2] * w00 + t10[2] * w10 + t01[2] * w01 + t11[2] * w11;
                    wash = 0.155;
                }
                // A per-biome grain gives sand, scree, peat and leaf litter a
                // surface instead of a flat fill. The hash is integer-only and
                // deterministic; it costs no noise texture allocation.
                let grainHash = Math.imul(px + 1, 374761393) ^ Math.imul(py + 1, 668265263) ^ worldSeed;
                grainHash = Math.imul(grainHash ^ (grainHash >>> 13), 1274126177);
                const noise = ((grainHash ^ (grainHash >>> 16)) >>> 0) / 4294967295 - 0.5;
                // The nearest map cell is one of the four bilinear cells; pick
                // it from the same weights instead of rounding and looking it up again.
                const nearest = fy >= 0.5
                    ? (fx >= 0.5 ? i11 : i01)
                    : (fx >= 0.5 ? i10 : i00);
                const grain = noise * (water ? 0.012 : (BIOME_GROUND_GRAIN[BIOME_MAP_ORDER[nearest]] || 0.04)) * 170;
                const r = color[0] * (1 - wash) + washR * wash + grain;
                const g = color[1] * (1 - wash) + washG * wash + grain;
                const b = color[2] * (1 - wash) + washB * wash + grain;
                const pi = idx * 4;
                data[pi] = r < 0 ? 0 : r > 255 ? 255 : r;
                data[pi + 1] = g < 0 ? 0 : g > 255 ? 255 : g;
                data[pi + 2] = b < 0 ? 0 : b > 255 ? 255 : b;
                data[pi + 3] = 255;
            }
        }
    }

    tctx.putImageData(imageData, 0, 0);
    // The rare biome tint is a low-resolution atlas stretched over the baked
    // ground. It adds no per-pixel branch to the normal terrain palette.
    paintSpecialBiomeTint(tctx, pixW, pixH);
    // Keep the clean tinted raster so hazard scars can be repainted on top
    // without baking the whole height/moisture field again.
    const clean = document.createElement('canvas');
    clean.width = pixW;
    clean.height = pixH;
    const cleanCtx = clean.getContext?.('2d');
    if (cleanCtx && typeof cleanCtx.drawImage === 'function') {
        cleanCtx.drawImage(tc, 0, 0);
        state.terrainCleanCanvas = clean;
    } else {
        state.terrainCleanCanvas = null;
    }
    paintHazardTerrain(tctx, pixW, pixH);
    state.hazardTerrainDirty = false;
    state.terrainCanvas = tc;
    state.terrainDirty = false;
}

function terrainHeight(px, py, fallback) {
    const width = state.terrainPixW, height = state.terrainPixH;
    if (px < 0 || py < 0 || px >= width || py >= height) return fallback;
    return state.heightMap[py * width + px];
}

// ═══════════════════════════════════════════════════════════════
//  QUERIES
// ═══════════════════════════════════════════════════════════════

export function getHeightAt(wx, wy) {
    const res = state.terrainResolution || 1;
    const px = Math.floor(wx * res);
    const py = Math.floor(wy * res);
    if (px < 0 || py < 0 || px >= state.terrainPixW || py >= state.terrainPixH) {
        // The founded realm keeps its exact arrays. Everything outside samples
        // the deterministic frontier; an old build without a frontier still
        // returns the legacy zero instead of silently clamping to the edge.
        return frontierEnabled() ? frontierHeightAt(wx, wy) : 0;
    }
    return state.heightMap[py * state.terrainPixW + px];
}

export function getMoistureAt(wx, wy) {
    const res = state.terrainResolution || 1;
    const px = Math.floor(wx * res);
    const py = Math.floor(wy * res);
    const outside = px < 0 || py < 0 || px >= state.terrainPixW || py >= state.terrainPixH;
    const base = outside
        ? (frontierEnabled() ? frontierMoistureAt(wx, wy) : 0.5)
        : (state.moistureMap?.[py * state.terrainPixW + px] ?? 0.5);
    return Math.max(0, Math.min(1, base + getClimateMoistureOffset() + getHazardMoistureOffsetAt(wx, wy)));
}

export function getTemperatureAt(wx, wy) {
    const res = state.terrainResolution || 1;
    const px = Math.floor(wx * res);
    const py = Math.floor(wy * res);
    const outside = px < 0 || py < 0 || px >= state.terrainPixW || py >= state.terrainPixH;
    const base = outside
        ? (frontierEnabled() ? frontierTemperatureAt(wx, wy) : 0.55)
        : (state.temperatureMap?.[py * state.terrainPixW + px] ?? 0.55);
    return Math.max(0, Math.min(1, base + getClimateTemperatureOffset()));
}

export function getBiomeAt(wx, wy) {
    const h = getHeightAt(wx, wy);
    const sea = state.seaLevel ?? 0.33;
    const m = getMoistureAt(wx, wy);
    const t = getTemperatureAt(wx, wy);
    return gameplayBiome(classifyTerrain(h, m, t, sea));
}

export function getTerrainProfileAt(wx, wy) {
    const h = getHeightAt(wx, wy);
    const sea = state.seaLevel ?? 0.33;
    const m = getMoistureAt(wx, wy);
    const t = getTemperatureAt(wx, wy);
    return { h, m, temp: t, sea, biome: classifyTerrain(h, m, t, sea) };
}

export function isWaterAt(wx, wy) {
    return getHeightAt(wx, wy) < (state.seaLevel ?? 0.33);
}

export function isExploredAt(tx, ty) {
    const x = Math.floor(Number(tx)), y = Math.floor(Number(ty));
    if (!Number.isFinite(x) || !Number.isFinite(y)) return false;
    if (x >= 0 && y >= 0 && x < worldWidth() && y < worldHeight()) {
        return Boolean(state.explored?.[x]?.[y]);
    }
    return frontierExploredAt(x, y);
}

// The former rectangle's rim is surveyed when the realm is founded. Only a
// narrow band is revealed: the edge that the player can walk across, not the
// interior map that the normal exploration loop still owns.
function revealLegacyEdgeBand(depth = 3) {
    const W = worldWidth(), H = worldHeight();
    const d = Math.max(1, Math.floor(depth));
    for (let x = 0; x < W; x++) {
        for (let band = 0; band < d; band++) {
            if (state.explored[x]) {
                state.explored[x][band] = true;
                state.explored[x][H - 1 - band] = true;
            }
        }
    }
    for (let y = 0; y < H; y++) {
        for (let band = 0; band < d; band++) {
            if (state.explored[band]) state.explored[band][y] = true;
            if (state.explored[W - 1 - band]) state.explored[W - 1 - band][y] = true;
        }
    }
    state.fogDirty = true;
    state.exploredRevision = (Number(state.exploredRevision) || 0) + 1;
}

export function revealArea(tx, ty, radius) {
    const W = worldWidth(), H = worldHeight();
    let revealed = false;
    for (let x = tx - radius; x <= tx + radius; x++) {
        for (let y = ty - radius; y <= ty + radius; y++) {
            if (x < 0 || x >= W || y < 0 || y >= H) continue;
            if (!state.explored[x]) state.explored[x] = [];
            if (distance(tx, ty, x, y) < radius && !state.explored[x][y]) {
                state.explored[x][y] = true;
                state.fogDirty = true;
                revealed = true;
            }
        }
    }
    if (frontierEnabled() && revealFrontierArea(tx, ty, radius)) revealed = true;
    if (revealed) state.exploredRevision = (Number(state.exploredRevision) || 0) + 1;
}

export function frontierBlendDistance() {
    return FRONTIER_BLEND;
}

// The camera is the player's survey in a management realm: looking at the
// frontier reveals a small local patch. It never writes inside the founded
// rectangle, so legacy exploration and its set-piece reveals stay intact.
export function revealFrontierAroundCamera() {
    if (!frontierEnabled() || !state.canvas) return false;
    const cellPx = 48 * (Number(state.zoom) || 1);
    if (!(cellPx > 0)) return false;
    const tx = (Number(state.camera?.x) + state.canvas.width / 2) / cellPx;
    const ty = (Number(state.camera?.y) + state.canvas.height / 2) / cellPx;
    const lastX = Number(state.frontierSurveyX);
    const lastY = Number(state.frontierSurveyY);
    if (!Number.isFinite(lastX) || !Number.isFinite(lastY)) {
        // First look in this session, which in a loaded realm means the first
        // draw after the restore. Record where the camera stands and reveal
        // nothing: the ground around the saved camera was already surveyed
        // when the save was written, so a fresh look would open fog that the
        // save never had and no two saves of one realm would match.
        state.frontierSurveyX = tx;
        state.frontierSurveyY = ty;
        return false;
    }
    const travel = Math.hypot(tx - lastX, ty - lastY);
    // A long jump (a map teleport, return-home, or a test driving the camera
    // straight to a coordinate) is not a pan. Reveal its landing circle at
    // once so the place is not an empty fog sheet for the first frames.
    // A wide step still needs a continuous trail: the landing circle reaches
    // back to overlap the previous circle instead of leaving a round island.
    // Far teleports stay a single landing patch, not a huge survey.
    const stepRadius = travel <= 64 ? Math.max(11, Math.ceil(travel - 10)) : 11;
    if (travel >= 24) {
        state.frontierSurveyX = tx;
        state.frontierSurveyY = ty;
        return revealFrontierArea(tx, ty, stepRadius);
    }
    if (travel >= 3) {
        state.frontierSurveyX = tx;
        state.frontierSurveyY = ty;
        queueFrontierSurvey(tx, ty, stepRadius);
    }
    // Spread the moving circle over a few frames. Once the camera rests, drain
    // the queued circles faster so a long pan's trail and its fog masks finish
    // before the player reads the still map.
    return advanceFrontierSurvey(state.mapPanning === true ? 128 : 512);
}

// Exposed for diagnostics and tests without importing the canvas pipeline.
export const __internals = { NOISE_SCALE, terrainHeight };
