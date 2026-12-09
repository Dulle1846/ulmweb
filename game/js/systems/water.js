// 1.5 — Persistent water ledger, water works, hydrology events and effects.
//
// The land itself carries the rivers, lakes, coasts and rainfall. This module
// records what the realm does with that water: wells, cisterns, irrigation,
// drainage, levees, reservoirs, mill races, crossings, fisheries and filters,
// plus the groundwater and pollution balance of each geology province. The
// hydrology grid is rebuilt from the same terrain on load and is never saved;
// only the bounded player marks and the province ledger are persisted.
//
// Annual work is bounded to the ledger (at most 512 tiles). Seasonal work is a
// four-per-year state change. No map-wide scan and no per-frame work is added;
// the effect lattices are derived once per revision and read O(1) by farms,
// households, combat and the panel.
import { BUILDING_SIZE } from "../core/config.js";
import { addLog } from "../core/event-log.js";
import { appendTimelineEvent } from "../core/event-timeline.js";
import { state } from "../core/state.js";
import { TYPE } from "../core/types.js";
import { addResource } from "./resources.js";
import { recordResourceMovement } from "./goods-book.js";
import { destroyRoad, getRoadAt, getRoadTiles } from "./roads.js";
import { buildingLabel } from "./city-config.js";
import { getTerrainSampleAt } from "./resource-geography.js";
import { GEOLOGY_REGIONS, geologyRegionFor } from "../world/geology.js";
import {
    WATER_EVENTS, WATER_EVENT_IDS, WATER_GOODS, WATER_GRID_VERSION, WATER_LIMITS,
    WATER_REQUIREMENTS, WATER_TYPES, WATER_VERSION, WATER_WORKS, WATER_WORK_IDS,
    applyLakeLevels, buildHydrology, hydrologyIndexAt, hydrologyProfileAt,
    waterIceCoverAt, waterQualityGrade, waterSeasonAt, waterWeatherFactor,
} from "../world/water.js";

const clamp = (value, min, max) => Math.max(min, Math.min(max, Number.isFinite(Number(value)) ? Number(value) : min));
const clamp01 = value => clamp(value, 0, 1);
const number = (value, fallback = 0) => Number.isFinite(Number(value)) ? Number(value) : fallback;
const round = (value, digits = 2) => Math.round((Number(value) || 0) * 10 ** digits) / 10 ** digits;

const COMPENDIUM_KINDS = Object.freeze(["rivers", "lakes", "wetlands", "springs", "waterfalls", "types", "works", "events"]);
const HISTORY_ACTIONS = Object.freeze(["build", "upgrade", "repair", "mode", "event", "restore", "drain", "survey"]);
const EFFECT_KEYS = Object.freeze(["supply", "filter", "irrigation", "drainage", "levee", "reservoir", "industry", "crossing", "restoration"]);
const WORK_MODES = Object.freeze({
    reservoir: Object.freeze(["hold", "release"]),
    irrigation: Object.freeze(["full", "thrifty"]),
    fishery: Object.freeze(["sustain", "harvest"]),
});
const TILE_LIMIT = WATER_LIMITS.tileLimit;
// Floodwater is a bounded derived footprint, not a saved grid. A flood paints
// at most this many cells once per ledger revision; the overlay and every
// consumer read the same byte field, so a shown flood is a real flood.
const FLOOD_LIMITS = Object.freeze({
    maxCells: 1500,
    maxEvents: 4,
    maxAge: 3,
});
const SURGE_LIMITS = Object.freeze({
    maxCells: 1200,
    maxEvents: 2,
    maxDuration: 180,
});

export const WATER_SYSTEM_LIMITS = Object.freeze({
    version: WATER_VERSION,
    tileLimit: WATER_LIMITS.tileLimit,
    history: WATER_LIMITS.history,
    events: WATER_LIMITS.events,
    discoveries: WATER_LIMITS.discoveries,
    compendium: WATER_LIMITS.compendiumEntries,
    works: WATER_WORK_IDS.length,
    goods: Object.keys(WATER_GOODS).length,
    requirements: WATER_REQUIREMENTS.length,
    maxWorksPerTile: WATER_LIMITS.worksPerTile,
    surges: WATER_LIMITS.surges,
});

function tileKey(x, y) { return Math.floor(number(x)) + ":" + Math.floor(number(y)); }
function validKey(key) { return /^-?\d+:-?\d+$/.test(String(key)); }

function hashText(value) {
    let hash = 2166136261;
    const text = String(value || "");
    for (let index = 0; index < text.length; index++) {
        hash ^= text.charCodeAt(index);
        hash = Math.imul(hash, 16777619);
    }
    return hash >>> 0;
}

function hash32(seed, a, b, salt = 0) {
    let value = (Number(seed) >>> 0) ^ Math.imul((Number(a) | 0) + 1, 0x9e3779b1)
        ^ Math.imul((Number(b) | 0) + 1, 0x85ebca6b) ^ (Number(salt) >>> 0);
    value = Math.imul(value ^ (value >>> 16), 0x7feb352d);
    value = Math.imul(value ^ (value >>> 15), 0x846ca68b);
    return (value ^ (value >>> 16)) >>> 0;
}
function unit(seed, a, b, salt = 0) { return hash32(seed, a, b, salt) / 0x100000000; }

function emptyCompendium() {
    const compendium = {};
    for (const kind of COMPENDIUM_KINDS) compendium[kind] = [];
    return compendium;
}

function regionBaseLevel(region, seed, index) {
    const groundwater = (region.deposits || []).find(entry => entry[0] === "groundwater");
    const weight = groundwater ? Number(groundwater[1]) || 0 : 0;
    const wet = ["swamp", "tropical", "coastal", "taiga"].includes(state.worldOptions?.climate || "temperate") ? 0.07 : 0;
    return clamp01(0.34 + weight * 0.065 + wet + unit(seed, index, 5, 17) * 0.08);
}

function initialRegions(seed) {
    const regions = {};
    GEOLOGY_REGIONS.forEach((region, index) => {
        const level = regionBaseLevel(region, seed, index);
        regions[region.id] = {
            id: region.id,
            label: region.label,
            level: round(level, 3),
            base: round(level, 3),
            pollution: 0.04,
            quality: 84,
            recharge: 0,
            extraction: 0,
            drought: 0,
            shortage: 0,
            shock: 0,
            salinity: 0,
            intrusion: 0,
            lastYear: 0,
        };
    });
    return regions;
}

function emptyModel(seed = 1) {
    return {
        version: WATER_VERSION,
        seed: Math.max(1, Math.floor(number(seed, 1))),
        year: Math.max(1, Math.floor(number(state.year, 1))),
        revision: 0,
        tiles: {},
        lakes: {},
        regions: initialRegions(Math.max(1, Math.floor(number(seed, 1)))),
        season: { season: -1, flowFactor: 1, iceExtent: 0, day: 0, year: 0 },
        events: [],
        history: [],
        discoveries: [],
        compendium: emptyCompendium(),
        stats: emptyStats(),
        lastResult: null,
        qualityAlert: 0,
        lastEventYear: 0,
    };
}

function emptyStats() {
    return {
        works: 0, wells: 0, cisterns: 0, irrigation: 0, drainage: 0, levees: 0,
        reservoirs: 0, millraces: 0, bridges: 0, ferries: 0, fisheries: 0,
        filters: 0, restorations: 0,
        irrigatedArea: 0, protectedArea: 0, drinkingCoverage: 0,
        navigation: 0, floodProtection: 0, quality: 80, groundwaterStress: 0,
        fisheryStock: 0, reservoirStorage: 0, population: 0, foodOutput: 0,
        iceExtent: 0, wetlandHealth: 0, surgeCells: 0, surgeMax: 0, salinity: 0,
    };
}

function validModel(model) {
    return Boolean(model && model.version === WATER_VERSION
        && model.tiles && typeof model.tiles === "object" && !Array.isArray(model.tiles)
        && model.regions && typeof model.regions === "object");
}

function normalizeWork(raw, definition) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
    const level = clamp(Math.floor(number(raw.level, 1)), 1, definition.maxLevel || 3);
    const modes = WORK_MODES[definition.id] || null;
    return {
        year: clamp(Math.floor(number(raw.year, state.year || 1)), 1, 100000),
        condition: round(clamp(number(raw.condition, 1), 0, 1), 3),
        level,
        mode: modes && modes.includes(raw.mode) ? raw.mode : modes ? modes[0] : null,
        lastYear: clamp(Math.floor(number(raw.lastYear)), 0, 100000),
        output: clamp(Math.floor(number(raw.output)), 0, 1000000),
        stock: clamp(Math.floor(number(raw.stock)), 0, 1000000),
        storage: clamp(Math.floor(number(raw.storage)), 0, 1000000),
    };
}

function normalizeTile(raw) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
    const tile = { works: {}, drained: raw.drained === true, restored: raw.restored === true, lastYear: clamp(Math.floor(number(raw.lastYear)), 0, 100000) };
    const works = raw.works && typeof raw.works === "object" && !Array.isArray(raw.works) ? raw.works : {};
    for (const [id, entry] of Object.entries(works)) {
        const definition = WATER_WORKS[id];
        if (!definition) continue;
        const work = normalizeWork(entry, definition);
        if (work) tile.works[id] = work;
    }
    if (!Object.keys(tile.works).length && !tile.drained && !tile.restored) return null;
    return tile;
}

function normalizeCompendium(raw) {
    const compendium = emptyCompendium();
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return compendium;
    for (const kind of COMPENDIUM_KINDS) {
        const seen = new Set();
        for (const entry of Array.isArray(raw[kind]) ? raw[kind] : []) {
            if (!entry || typeof entry !== "object") continue;
            const id = String(entry.id || "").slice(0, 64);
            if (!id || seen.has(id)) continue;
            seen.add(id);
            compendium[kind].push({ id, label: String(entry.label || id).slice(0, 72) });
            if (compendium[kind].length >= WATER_LIMITS.compendiumEntries) break;
        }
    }
    return compendium;
}

function eventDefinition(value) {
    return WATER_EVENTS[value] || Object.values(WATER_EVENTS).find(definition => definition.id === value) || WATER_EVENTS.flood;
}

function normalizeEvent(raw) {
    if (!raw || typeof raw !== "object") return null;
    const definition = eventDefinition(raw.kind);
    const surge = definition.kind === "surge";
    return {
        id: String(raw.id || (definition.id + ":" + raw.year + ":" + raw.x + ":" + raw.y)).slice(0, 96),
        kind: definition.id,
        year: clamp(Math.floor(number(raw.year, state.year || 1)), 1, 100000),
        x: Math.floor(number(raw.x)),
        y: Math.floor(number(raw.y)),
        label: String(raw.label || definition.label).slice(0, 72),
        note: String(raw.note || definition.noteDe).slice(0, 180),
        severity: round(clamp(number(raw.severity, 0.6), 0.2, 1), 3),
        active: raw.active !== false,
        resolvedYear: clamp(Math.floor(number(raw.resolvedYear)), 0, 100000),
        repairCost: raw.repairCost && typeof raw.repairCost === "object" ? {
            gold: clamp(Math.floor(number(raw.repairCost.gold)), 0, 1000),
            wood: clamp(Math.floor(number(raw.repairCost.wood)), 0, 1000),
            stone: clamp(Math.floor(number(raw.repairCost.stone)), 0, 1000),
        } : { gold: 4, wood: 3, stone: 0 },
        effect: String(raw.effect || "").slice(0, 180),
        // Optional surge record. A v1 save simply has none; a current surge
        // restores its exact start day, duration and one-time-damage marker.
        startedDay: surge ? clamp(Math.floor(number(raw.startedDay, state.dayOfYear || 0)), 0, 399) : 0,
        durationDays: surge ? clamp(Math.floor(number(raw.durationDays, 90)), 1, 240) : 0,
        peakM: surge ? round(clamp(number(raw.peakM, 2), 0, 12), 2) : 0,
        frozen: surge ? raw.frozen === true : false,
        damageApplied: surge ? raw.damageApplied === true : false,
        recoveryFunded: surge ? raw.recoveryFunded === true : false,
        phase: surge ? round(clamp(number(raw.phase, 1), 0, 1), 3) : 0,
        landfallX: surge ? Math.floor(number(raw.landfallX, raw.x)) : 0,
        landfallY: surge ? Math.floor(number(raw.landfallY, raw.y)) : 0,
    };
}

function normalizeLake(raw) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
    return {
        level: round(clamp(number(raw.level, 0.33), 0, 1), 4),
        salinity: round(clamp(number(raw.salinity), 0, 1), 4),
        pollution: round(clamp(number(raw.pollution), 0, 1), 4),
        spill: round(clamp(number(raw.spill), 0, 1), 4),
        closed: raw.closed === true,
        lastYear: clamp(Math.floor(number(raw.lastYear)), 0, 100000),
    };
}

function normalizeRegions(raw, seed) {
    const regions = initialRegions(seed);
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return regions;
    for (const [id, entry] of Object.entries(raw)) {
        if (!regions[id] || !entry || typeof entry !== "object") continue;
        regions[id] = {
            ...regions[id],
            level: round(clamp(number(entry.level, regions[id].level), 0, 1), 3),
            base: round(clamp(number(entry.base, regions[id].base), 0, 1), 3),
            pollution: round(clamp(number(entry.pollution, 0.04), 0, 1), 4),
            quality: Math.round(clamp(number(entry.quality, 84), 0, 100)),
            recharge: round(clamp(number(entry.recharge), 0, 20), 3),
            extraction: round(clamp(number(entry.extraction), 0, 60), 3),
            drought: round(clamp(number(entry.drought), 0, 1), 3),
            // Derived annually; kept in the save so an in-flight drought,
            // contamination shock or storm-surge salt load survives a reload.
            shortage: round(clamp(number(entry.shortage), 0, 1), 3),
            shock: round(clamp(number(entry.shock), 0, 1), 3),
            salinity: round(clamp(number(entry.salinity), 0, 1), 3),
            intrusion: round(clamp(number(entry.intrusion), 0, 1), 3),
            lastYear: clamp(Math.floor(number(entry.lastYear)), 0, 100000),
        };
    }
    return regions;
}

export function normalizeWater(snapshot) {
    const seed = Math.max(1, Math.floor(number(snapshot?.seed, state.worldSeed || 1)));
    const model = emptyModel(seed);
    if (!snapshot || typeof snapshot !== "object" || Array.isArray(snapshot)) return model;
    model.year = clamp(Math.floor(number(snapshot.year, state.year || 1)), 1, 100000);
    model.revision = clamp(Math.floor(number(snapshot.revision)), 0, 10000000);
    const tiles = snapshot.tiles && typeof snapshot.tiles === "object" && !Array.isArray(snapshot.tiles) ? snapshot.tiles : {};
    for (const [key, raw] of Object.entries(tiles).slice(-TILE_LIMIT)) {
        if (!validKey(key)) continue;
        const tile = normalizeTile(raw);
        if (tile) model.tiles[key] = tile;
    }
    model.regions = normalizeRegions(snapshot.regions, seed);
    const rawLakes = snapshot.lakes && typeof snapshot.lakes === "object" && !Array.isArray(snapshot.lakes) ? snapshot.lakes : {};
    for (const [id, entry] of Object.entries(rawLakes).slice(0, WATER_LIMITS.lakes)) {
        const numeric = Number(id);
        if (!Number.isInteger(numeric) || numeric < 0 || numeric >= WATER_LIMITS.lakes) continue;
        const lake = normalizeLake(entry);
        if (lake) model.lakes[numeric] = lake;
    }
    const season = snapshot.season && typeof snapshot.season === "object" ? snapshot.season : {};
    model.season = {
        season: clamp(Math.floor(number(season.season, -1)), -1, 3),
        flowFactor: round(clamp(number(season.flowFactor, 1), 0.2, 2.2), 3),
        iceExtent: round(clamp(number(season.iceExtent), 0, 1), 3),
        day: clamp(Math.floor(number(season.day)), 0, 399),
        year: clamp(Math.floor(number(season.year)), 0, 100000),
    };
    model.events = (Array.isArray(snapshot.events) ? snapshot.events : []).map(normalizeEvent).filter(Boolean).slice(-WATER_LIMITS.events);
    model.history = (Array.isArray(snapshot.history) ? snapshot.history : []).slice(-WATER_LIMITS.history).map(entry => ({
        action: HISTORY_ACTIONS.includes(entry?.action) ? entry.action : "survey",
        year: clamp(Math.floor(number(entry?.year, 1)), 1, 100000),
        x: Math.floor(number(entry?.x)),
        y: Math.floor(number(entry?.y)),
        label: String(entry?.label || "").slice(0, 72),
        note: String(entry?.note || "").slice(0, 140),
    }));
    model.discoveries = (Array.isArray(snapshot.discoveries) ? snapshot.discoveries : []).slice(-WATER_LIMITS.discoveries).map(entry => ({
        id: String(entry?.id || "").slice(0, 64),
        label: String(entry?.label || entry?.id || "").slice(0, 72),
        year: clamp(Math.floor(number(entry?.year, 1)), 1, 100000),
    })).filter(entry => entry.id);
    model.compendium = normalizeCompendium(snapshot.compendium);
    model.stats = { ...emptyStats(), ...(snapshot.stats && typeof snapshot.stats === "object" ? snapshot.stats : {}) };
    model.lastResult = snapshot.lastResult && typeof snapshot.lastResult === "object" ? {
        ok: Boolean(snapshot.lastResult.ok),
        action: String(snapshot.lastResult.action || "").slice(0, 40),
        message: String(snapshot.lastResult.message || "").slice(0, 180),
        year: clamp(Math.floor(number(snapshot.lastResult.year, model.year)), 1, 100000),
    } : null;
    model.qualityAlert = clamp(Math.floor(number(snapshot.qualityAlert)), 0, 10);
    model.lastEventYear = clamp(Math.floor(number(snapshot.lastEventYear)), 0, 100000);
    return model;
}

export function ensureWater() {
    if (!validModel(state.water)) state.water = normalizeWater(state.water);
    // Fill bounded fields an older or hand-built fixture may lack without
    // replacing any tile, work, region or chronicle entry.
    if (!Array.isArray(state.water.events)) state.water.events = [];
    if (!Array.isArray(state.water.history)) state.water.history = [];
    if (!Array.isArray(state.water.discoveries)) state.water.discoveries = [];
    if (!state.water.lakes || typeof state.water.lakes !== "object" || Array.isArray(state.water.lakes)) state.water.lakes = {};
    if (!state.water.compendium) state.water.compendium = emptyCompendium();
    if (!state.water.stats) state.water.stats = emptyStats();
    if (!state.water.regions || typeof state.water.regions !== "object") state.water.regions = initialRegions(state.water.seed);
    for (const region of GEOLOGY_REGIONS) {
        if (!state.water.regions[region.id]) {
            state.water.regions[region.id] = normalizeRegions({ [region.id]: {} }, state.water.seed)[region.id];
        }
    }
    return state.water;
}

export function resetWater() {
    state.water = null;
    state.hydrology = null;
    derivedCache = null;
    realmCache = null;
    regionTileCache.clear();
    regionCacheGeneration = "";
    wetlandShareCache = null;
}

export function resetHydrology() {
    state.hydrology = null;
    derivedCache = null;
    realmCache = null;
    regionTileCache.clear();
    regionCacheGeneration = "";
    wetlandShareCache = null;
}

export function ensureHydrology() {
    const current = state.hydrology;
    if (current
        && current.version === WATER_GRID_VERSION
        && current.seed === state.worldSeed
        && current.width === state.worldW
        && current.height === state.worldH
        && current.terrainVersion === state.terrainVersion
        && Math.abs(Number(current.sea) - Number(state.seaLevel)) < 1e-6
        && current.climate === (state.worldOptions?.climate || "temperate")) return current;
    if (!state.heightMap || !state.terrainPixW || !state.terrainPixH || !state.worldW || !state.worldH) return null;
    state.hydrology = buildHydrology({
        seed: state.worldSeed,
        width: state.worldW,
        height: state.worldH,
        sea: state.seaLevel,
        climate: state.worldOptions?.climate || "temperate",
        heights: state.heightMap,
        moistures: state.moistureMap,
        temperatures: state.temperatureMap,
        resolution: state.terrainResolution,
        pixW: state.terrainPixW,
        pixH: state.terrainPixH,
        riverPaths: state.rivers,
    });
    state.hydrology.terrainVersion = state.terrainVersion;
    derivedCache = null;
    realmCache = null;
    return state.hydrology;
}

// ── lake state ───────────────────────────────────────────────

// The hydrology grid is rebuilt from terrain, while lake levels, salinity and
// pollution are player-world state. Keep those in the bounded ledger and apply
// them to the fresh grid exactly once per revision. Matching by id is stable
// because lake discovery is deterministic for a given seed/terrain.
function ensureLakeState(model = ensureWater()) {
    const hydrology = ensureHydrology();
    if (!hydrology || !hydrology.lakes) return hydrology;
    if (hydrology.lakeAppliedSeed === model.seed && hydrology.lakeAppliedRevision === model.revision) return hydrology;
    const hasSavedLevels = hydrology.lakes.some(lake => model.lakes?.[lake.id]);
    for (const lake of hydrology.lakes) {
        const saved = model.lakes?.[lake.id];
        if (saved) {
            lake.level = round(clamp(number(saved.level, lake.level ?? lake.surface), 0, 1), 4);
            lake.salinity = round(clamp(number(saved.salinity, lake.salinity), 0, 1), 4);
            lake.pollution = round(clamp(number(saved.pollution, lake.pollution), 0, 1), 4);
            lake.spill = round(clamp(number(saved.spill, lake.spill), 0, 1), 4);
            lake.lastYear = clamp(Math.floor(number(saved.lastYear)), 0, 100000);
        } else {
            model.lakes = model.lakes || {};
            model.lakes[lake.id] = {
                level: round(clamp(number(lake.level, lake.surface ?? state.seaLevel ?? 0.33), 0, 1), 4),
                salinity: round(clamp(number(lake.salinity), 0, 1), 4),
                pollution: round(clamp(number(lake.pollution), 0, 1), 4),
                spill: 0,
                closed: Boolean(lake.closed),
                lastYear: clamp(Math.floor(number(state.year, 1)), 0, 100000),
            };
            lake.lastYear = model.lakes[lake.id].lastYear;
        }
    }
    // buildHydrology() already ran the initial level pass. Reapplying it for a
    // fresh/legacy world with no saved levels would duplicate the whole-grid
    // shoreline pass during realm load for no state change.
    if (hasSavedLevels) applyLakeLevels(hydrology);
    hydrology.lakeAppliedSeed = model.seed;
    hydrology.lakeAppliedRevision = model.revision;
    return hydrology;
}

// Bounded seasonal lake balance. Inflow is direct rain/snowmelt plus the
// discharge of adjacent channels and upstream lake spills; outflow is
// evaporation, lake-fed works and the spill over the rim. The pass touches the
// lake ledger (at most 32) and the works ledger (at most 512), never every tile
// per frame. The 25-year campaign runs this four times per year.
function balanceLakes(model, season) {
    const hydrology = ensureHydrology();
    if (!hydrology?.lakes?.length) return 0;
    const lakes = hydrology.lakes;
    const inflow = new Float32Array(lakes.length);
    const withdrawal = new Float32Array(lakes.length);
    const chronicDrought = clamp01(number(state.environmentalHazards?.chronic?.droughtLevel));
    let maxDrought = chronicDrought;
    for (const region of Object.values(model.regions || {})) {
        maxDrought = Math.max(maxDrought, clamp01(number(region.drought)));
    }
    // River discharge entering each lake: a channel cell on the basin edge.
    // The immutable edge list is built with the grid, so the seasonal balance
    // never scans the whole map merely to rediscover the same shoreline cells.
    if (hydrology.lakeInflowEdges) {
        for (const [id, index] of hydrology.lakeInflowEdges) {
            if (id >= 0 && id < inflow.length) inflow[id] += hydrology.flowAccum[index] * 0.00055 * season.flowFactor;
        }
    } else {
        for (let index = 0; index < hydrology.lakeBasin.length; index++) {
            const id = hydrology.lakeBasin[index];
            if (id < 0 || !hydrology.channel[index]) continue;
            const x = index % hydrology.width, y = (index / hydrology.width) | 0;
            for (let d = 0; d < 4; d++) {
                const nx = x + (d === 0 ? 1 : d === 1 ? -1 : 0);
                const ny = y + (d === 2 ? 1 : d === 3 ? -1 : 0);
                if (nx < 0 || ny < 0 || nx >= hydrology.width || ny >= hydrology.height) continue;
                const neighbour = ny * hydrology.width + nx;
                if (hydrology.lakeBasin[neighbour] === id) {
                    inflow[id] += hydrology.flowAccum[index] * 0.00055 * season.flowFactor;
                }
            }
        }
    }
    // Works on the lake basin withdraw from the same lake they stand on.
    for (const [key, record] of Object.entries(model.tiles || {})) {
        const [x, y] = key.split(":").map(Number);
        const index = hydrologyIndexAt(hydrology, x, y);
        if (index < 0) continue;
        const id = hydrology.lakeBasin[index];
        if (id < 0) continue;
        for (const [workId, work] of Object.entries(record.works || {})) {
            if (workId !== "irrigation" && workId !== "well" && workId !== "reservoir") continue;
            withdrawal[id] += number(WATER_WORKS[workId]?.groundwaterUse, 0)
                * Math.max(1, number(work.level, 1)) * clamp01(work.condition) * 0.00023;
        }
    }
    const pending = new Float32Array(lakes.length);
    hydrology.lakeSpill = new Float32Array(hydrology.width * hydrology.height);
    const order = lakes.slice().sort((a, b) => number(b.level, 0) - number(a.level, 0) || a.id - b.id);
    for (const lake of order) {
        const id = lake.id;
        const area = Math.max(8, number(lake.area, 8));
        const rain = (season.rain * 0.0048 + season.melt * 0.0032 + (season.wetFlush || 0) * 0.0026);
        const river = Math.min(0.012, number(inflow[id]) * 0.55);
        const evaporation = 0.0018 + season.warmth * 0.0042 + maxDrought * 0.0028;
        const use = number(withdrawal[id]) * (0.35 + maxDrought * 0.65);
        const rawDelta = (rain + river + number(pending[id]) - evaporation - use) * (90 / area);
        let level = clamp(number(lake.level, lake.surface ?? state.seaLevel ?? 0.33) + rawDelta,
            number(lake.floor, 0), 1);
        const outletHeight = number(lake.outletHeight, 1);
        const hasOutlet = Boolean(lake.outlet && lake.outlet.kind !== "basin" && lake.outlet.kind !== "none");
        lake.closed = !hasOutlet;
        let spill = 0;
        if (hasOutlet && level > outletHeight) {
            spill = Math.min(0.12, level - outletHeight);
            level = outletHeight;
            if (lake.outlet.kind === "lake" && lakes[lake.outlet.id]) {
                pending[lake.outlet.id] += spill * 0.65;
            } else if (lake.outlet.kind === "river" && lake.outlet.index >= 0) {
                hydrology.lakeSpill = hydrology.lakeSpill || new Float32Array(hydrology.width * hydrology.height);
                hydrology.lakeSpill[lake.outlet.index] = Math.min(1, number(hydrology.lakeSpill[lake.outlet.index]) + spill * 8);
            }
        }
        lake.level = round(level, 4);
        lake.spill = round(spill, 4);
        lake.spilling = spill > 0;
        // Closed basins concentrate what evaporation leaves behind. A basin
        // that reopens or spills flushes most of that salt downstream.
        if (!hasOutlet) lake.salinity = clamp01(number(lake.salinity) + evaporation * 0.42 + 0.0012);
        else if (spill > 0) lake.salinity = clamp01(number(lake.salinity) * 0.46);
        else lake.salinity = clamp01(number(lake.salinity) * 0.985);
        const upstreamLoad = number(hydrology.riverLakePollution?.[id], 0);
        lake.pollution = clamp01(number(lake.pollution) * 0.9 + upstreamLoad * 0.1);
        lake.fish = Math.round(clamp(0.12 + lake.area / 900 + number(lake.maxDepth) * 1.2
            - lake.salinity * 0.42 - (season.iceBias > 0.55 ? 0.12 : 0), 0.02, 0.9) * 100) / 100;
        lake.lastYear = Math.max(1, Math.floor(number(state.year, 1)));
        model.lakes = model.lakes || {};
        model.lakes[id] = {
            level: lake.level, salinity: round(lake.salinity, 4), pollution: round(lake.pollution, 4),
            spill: round(spill, 4), closed: Boolean(lake.closed), lastYear: lake.lastYear,
        };
    }
    applyLakeLevels(hydrology);
    hydrology.lakeAppliedSeed = model.seed;
    hydrology.lakeAppliedRevision = model.revision;
    return lakes.filter(lake => lake.spilling).length;
}

// ── terrain context and region ────────────────────────────────

function terrainAt(x, y) {
    try { return getTerrainSampleAt(x, y); } catch { return { height: 0, moisture: 0.5, temperature: 0.55 }; }
}

// Province lookup is on the farm-day and settlement-siting path. The geology
// classifier samples terrain and a noise patch, so resolve each integer tile
// once per generation instead of once per read. The cache is tiny (only tiles
// the realm actually asks about) and is dropped with the hydrology grid.
let regionTileCache = new Map();
let regionCacheGeneration = "";
let wetlandShareCache = null;

function regionGeneration() {
    return [
        Math.max(1, Math.floor(number(state.worldSeed, 1))),
        Number(state.terrainVersion) || 0,
        state.worldOptions?.climate || "temperate",
    ].join("|");
}

function regionForTile(x, y) {
    const generation = regionGeneration();
    if (generation !== regionCacheGeneration) {
        regionTileCache.clear();
        regionCacheGeneration = generation;
    }
    const key = Math.floor(number(x)) + ":" + Math.floor(number(y));
    const cached = regionTileCache.get(key);
    if (cached) return cached;
    const terrain = terrainAt(x, y);
    const region = geologyRegionFor({
        x, y,
        seed: Math.max(1, Math.floor(number(state.worldSeed, 1))),
        climate: state.worldOptions?.climate || "temperate",
        height: terrain.height,
        sea: Number(state.seaLevel) || 0.33,
        moisture: terrain.moisture,
        temperature: terrain.temperature,
    });
    if (regionTileCache.size > 16384) regionTileCache.clear();
    regionTileCache.set(key, region);
    return region;
}

function regionStateFor(model, region) {
    if (!model.regions[region.id]) {
        const normalized = normalizeRegions({}, model.seed);
        model.regions[region.id] = normalized[region.id] || {
            id: region.id, label: region.label, level: 0.55, base: 0.55,
            pollution: 0.04, quality: 84, recharge: 0, extraction: 0, drought: 0,
            shortage: 0, shock: 0, salinity: 0, intrusion: 0, lastYear: 0,
        };
    }
    return model.regions[region.id];
}

function profileFor(x, y) {
    const hydrology = ensureLakeState();
    if (!hydrology) return null;
    return hydrologyProfileAt(hydrology, x, y, {
        dayOfYear: Number(state.dayOfYear) || 0,
        climate: state.worldOptions?.climate || "temperate",
        seaLevel: Number(state.seaLevel) || 0.33,
        seed: state.worldSeed,
    });
}

export function waterRecordAt(x, y) {
    const model = ensureWater();
    return model.tiles[tileKey(x, y)] || null;
}

// ── quality and groundwater for a tile ───────────────────────

function pollutionAt(model, regionState) {
    return clamp01(number(regionState?.pollution, 0.04));
}

function qualityForProfile(profile, regionState, tile, effects) {
    if (!profile) return { score: 60, grade: waterQualityGrade(60) };
    const filter = effects?.filter || 0;
    const restoration = effects?.restoration || 0;
    const pollution = pollutionAt(null, regionState);
    const drought = number(regionState?.drought, 0);
    const shock = number(regionState?.shock, 0);
    const hydrology = state.hydrology;
    // Pollution enters at the province where it is produced and is carried
    // downstream by the river walk. The local province score still pays for
    // the source; this term is only what upstream ground sent here.
    const upstream = profile.channel && hydrology?.riverPollution
        ? number(hydrology.riverPollution[profile.index], 0) : 0;
    const lakeLoad = profile.lake && hydrology?.riverLakePollution
        ? number(hydrology.riverLakePollution[profile.lake.id], 0) : 0;
    const score = Math.round(clamp(
        profile.qualityBase
        - pollution * 42
        - drought * 10
        - shock * 20
        - number(regionState?.salinity) * 22
        - number(regionState?.intrusion) * 12
        + filter * 11
        + restoration * 5
        - (tile?.drained ? 4 : 0)
        + (profile.spring ? 5 : 0)
        - upstream * 0.5
        - lakeLoad * 18,
        4, 99
    ));
    return { score, grade: waterQualityGrade(score) };
}

function groundwaterForProfile(profile, regionState) {
    if (!profile) return { level: 0.5, depthM: 24, potential: 0, recharge: 0, extraction: 0, stress: 0 };
    const level = clamp01(number(regionState?.level, 0.5));
    const potential = profile.water ? 1 : clamp01(level * (1 - profile.slope * 0.3) + 0.08);
    return {
        level: round(level, 3),
        depthM: Math.round(6 + (1 - level) * 38 + (1 - potential) * 8),
        potential: round(potential, 3),
        recharge: round(number(regionState?.recharge), 3),
        extraction: round(number(regionState?.extraction), 3),
        stress: round(clamp01(number(regionState?.extraction) / 8), 3),
        drought: round(clamp01(number(regionState?.drought)), 3),
        shortage: round(clamp01(number(regionState?.shortage)), 3),
        salinity: round(clamp01(number(regionState?.salinity)), 3),
        intrusion: round(clamp01(number(regionState?.intrusion)), 3),
    };
}

// ── derived effect lattice ───────────────────────────────────

let derivedCache = null;

function emptyEffectVector() { return new Float32Array(EFFECT_KEYS.length); }

function effectIndex(key) { return EFFECT_KEYS.indexOf(key); }

function rebuildDerived(model) {
    // The hydrology key is part of the identity. A new realm can have the same
    // seed, year and revision counters as the previous one in the same process;
    // without the grid key the old flood/pollution lattice would be reused.
    // worldEpoch changes on every reset/load, so restarting the same seed in
    // the same process cannot answer from the previous realm's lattice.
    const key = String(state.worldEpoch || 0) + "|" + String(model.revision) + "|" + String(state.worldSeed) + "|" + String(model.year)
        + "|" + String(state.hydrology?.key || "none") + "|" + String(state.terrainVersion || 0);
    if (derivedCache?.key === key) return derivedCache;
    const tiles = new Map();
    const add = (x, y, keyName, amount) => {
        if (amount <= 0) return;
        const mapKey = x + ":" + y;
        let vector = tiles.get(mapKey);
        if (!vector) { vector = emptyEffectVector(); tiles.set(mapKey, vector); }
        vector[effectIndex(keyName)] += amount;
    };
    for (const [tile, record] of Object.entries(model.tiles)) {
        if (!record?.works) continue;
        const [sx, sy] = tile.split(":").map(Number);
        for (const [id, work] of Object.entries(record.works)) {
            const definition = WATER_WORKS[id];
            if (!definition || work.condition <= 0.05) continue;
            const strength = clamp01(work.condition) * (0.55 + Math.min(3, work.level) * 0.22);
            const radius = Math.max(1, Math.round(definition.radius * (0.85 + work.level * 0.1)));
            for (let oy = -radius; oy <= radius; oy++) {
                for (let ox = -radius; ox <= radius; ox++) {
                    const distance = Math.hypot(ox, oy);
                    if (distance > radius) continue;
                    const falloff = Math.pow(1 - distance / (radius + 0.5), 1.35);
                    const amount = strength * falloff;
                    if (definition.kind === "supply") add(sx + ox, sy + oy, "supply", amount);
                    if (definition.kind === "field") add(sx + ox, sy + oy, "irrigation", amount);
                    if (definition.kind === "control") add(sx + ox, sy + oy, id === "levee" ? "levee" : id === "reservoir" ? "reservoir" : "drainage", amount);
                    if (id === "filter") add(sx + ox, sy + oy, "filter", amount);
                    if (definition.kind === "industry") add(sx + ox, sy + oy, "industry", amount);
                    if (definition.kind === "crossing") add(sx + ox, sy + oy, "crossing", amount);
                    if (definition.kind === "repair") add(sx + ox, sy + oy, "restoration", amount);
                }
            }
        }
    }
    const hydrology = state.hydrology;
    const flood = buildFloodField(model, hydrology, tiles);
    const river = buildRiverQualityField(model, hydrology);
    if (hydrology) {
        // Publish the derived fields on the grid itself. The map overlay is a
        // presentation reader and must never run a simulation pass per frame;
        // it paints exactly what farms, combat and siting already read.
        hydrology.flood = flood.field;
        hydrology.floodCells = flood.cells;
        hydrology.floodCoverage = flood.coverage;
        hydrology.floodMax = flood.maxDepth;
        hydrology.surge = flood.surgeField;
        hydrology.surgeCells = flood.surgeCells;
        hydrology.surgeMax = flood.surgeMaxDepth;
        hydrology.riverPollution = river.penalty;
        hydrology.riverLoad = river.load;
        hydrology.riverLakePollution = river.lakes;
        // Presentation cache key: a new flood/levee changes this without any
        // camera movement, so the overlay knows to repaint its seasonal layer.
        hydrology.waterRevision = model.revision;
    }
    derivedCache = { key, tiles, revision: model.revision, flood, river };
    return derivedCache;
}

function ensureDerivedForRead(model = ensureWater()) {
    if (!derivedCache || derivedCache.revision !== model.revision) rebuildDerived(model);
    return derivedCache;
}

function effectsForModel(model, x, y) {
    const derived = rebuildDerived(model);
    const vector = derived.tiles.get(Math.floor(number(x)) + ":" + Math.floor(number(y)));
    const effects = {};
    for (let index = 0; index < EFFECT_KEYS.length; index++) effects[EFFECT_KEYS[index]] = vector ? vector[index] : 0;
    return effects;
}

// A flood is a footprint over real low ground, not a damage number attached to
// one tile. Starting at the event, a bounded breadth-first fill is allowed onto
// neighbours below the local flood surface; levees can stop it, wetlands and
// reservoirs take depth out of it, and the result is a single byte grid both
// the simulation and the map overlay read. The pass is capped (FLOOD_LIMITS)
// and rebuilt only when the water ledger revision changes.
function surgeAgeDays(event, nowYear = state.year, nowDay = state.dayOfYear) {
    const year = Math.max(1, Math.floor(number(event?.year, nowYear || 1)));
    const started = clamp(Math.floor(number(event?.startedDay, 0)), 0, 399);
    const day = ((Math.floor(number(nowDay, 0)) % 360) + 360) % 360;
    return Math.max(0, (Math.max(1, Math.floor(number(nowYear, 1))) - year) * 360 + day - started);
}

function surgeDuration(event) {
    return clamp(Math.floor(number(event?.durationDays, 90)), 1, SURGE_LIMITS.maxDuration);
}

/** 1 at landfall, falling to 0 at the end of the event's bounded duration. */
export function stormSurgeRecession(event) {
    const duration = surgeDuration(event);
    const age = surgeAgeDays(event);
    if (age >= duration) return 0;
    return round(clamp(1 - Math.pow(age / duration, 1.35), 0, 1), 3);
}

function surgeSources(model) {
    return (model.events || []).filter(entry => entry.active && entry.kind === "storm-surge")
        .slice(-SURGE_LIMITS.maxEvents);
}

// A surge starts at the nearest real sea edge, not at an arbitrary inland
// coordinate. The scan is bounded to 12 tiles around the coast-hazard target
// and runs only when an event is born.
function nearestSeaInlet(hydrology, x, y, radius = 12) {
    const width = hydrology.width, height = hydrology.height;
    const cx = Math.floor(number(x)), cy = Math.floor(number(y));
    let best = null;
    for (let oy = -radius; oy <= radius; oy++) {
        for (let ox = -radius; ox <= radius; ox++) {
            const sx = cx + ox, sy = cy + oy;
            if (sx < 0 || sy < 0 || sx >= width || sy >= height) continue;
            const index = sy * width + sx;
            if (hydrology.waterComponent?.[index] !== -2) continue;
            const score = Math.hypot(ox, oy);
            if (!best || score < best.score) best = { x: sx, y: sy, index, score };
        }
    }
    return best;
}

function surgeLandfallAt(hydrology, x, y) {
    const originalX = Math.floor(number(x)), originalY = Math.floor(number(y));
    const originalIndex = hydrologyIndexAt(hydrology, originalX, originalY);
    const sea = nearestSeaInlet(hydrology, originalX, originalY, 14);
    // Keep the caller's exact tile only when it is genuinely beside the sea.
    // A riverbank or lake margin is not a marine landfall.
    if (sea && sea.score <= 5 && originalIndex >= 0 && !hydrology.water[originalIndex]
        && !hydrology.channel[originalIndex]) {
        return { x: originalX, y: originalY, index: originalIndex, score: 0 };
    }
    let best = null;
    const considerLand = (cx, cy, radius) => {
        for (let oy = -radius; oy <= radius; oy++) {
            for (let ox = -radius; ox <= radius; ox++) {
                const nx = cx + ox, ny = cy + oy;
                if (nx < 0 || ny < 0 || nx >= hydrology.width || ny >= hydrology.height) continue;
                const index = ny * hydrology.width + nx;
                if (hydrology.water[index] || hydrology.channel[index]) continue;
                const distance = Math.hypot(nx - cx, ny - cy);
                const score = distance + Math.hypot(nx - originalX, ny - originalY) * 0.05
                    + hydrology.heights[index] * 4
                    + Math.min(6, number(hydrology.waterDistance[index], 6)) * 0.3;
                if (!best || score < best.score) best = { x: nx, y: ny, index, score };
            }
        }
    };
    if (sea) considerLand(sea.x, sea.y, 12);
    // No sea within the bounded neighbourhood means the coast-hazard target is
    // not a real coast. Refuse the event rather than painting a surge on an
    // inland province where no marine water can reach.
    return best;
}

function buildFloodField(model, hydrology, effectTiles) {
    if (!hydrology || !hydrology.heights) return { field: null, cells: 0, coverage: 0, maxDepth: 0, surgeField: null, surgeCells: 0, surgeMaxDepth: 0 };
    const active = (model.events || []).filter(entry => entry.active
        && (entry.kind === "flood" || entry.kind === "flash-flood"));
    const surges = surgeSources(model).filter(entry => stormSurgeRecession(entry) > 0);
    // A spilling lake is a real flood source, not a decorative shoreline. The
    // synthetic source sits at the traced outlet, so the same bounded flood
    // fill that rivers use raises depth downstream of the lake.
    const sources = active.map(event => ({ event }));
    for (const lake of hydrology.lakes || []) {
        if (!lake.spilling || !lake.outletPoint) continue;
        if (!lake.outlet || lake.outlet.kind !== "river") continue;
        sources.push({
            event: {
                kind: "lake-spill", x: lake.outletPoint.x, y: lake.outletPoint.y,
                year: Math.max(1, Math.floor(number(state.year, 1))), severity: clamp(0.3 + number(lake.spill) * 7, 0.3, 0.95),
                lakeId: lake.id,
            },
            lake,
        });
    }
    if (!sources.length && !surges.length) return { field: null, cells: 0, coverage: 0, maxDepth: 0, surgeField: null, surgeCells: 0, surgeMaxDepth: 0 };
    const width = hydrology.width, height = hydrology.height;
    const n = width * height;
    const field = new Uint8Array(n);
    const surgeField = new Uint8Array(n);
    const visited = new Uint8Array(n);
    const distance = new Uint8Array(n);
    const queue = new Int32Array(FLOOD_LIMITS.maxCells);
    const leveeIndex = effectIndex("levee");
    const now = Math.max(1, Math.floor(number(state.year, 1)));
    // Storage protects the province that built it, not every flood on the map.
    // A single reservoir used to attenuate a flood in an unrelated region.
    const reservoirsByRegion = new Map();
    for (const [key, record] of Object.entries(model.tiles || {})) {
        const reservoir = record?.works?.reservoir;
        if (!reservoir || reservoir.condition <= 0.2) continue;
        const [x, y] = key.split(":").map(Number);
        const id = regionForTile(x, y).id;
        const guard = clamp01(reservoir.condition) * (0.4 + Math.min(2, number(reservoir.level, 1)) * 0.2);
        reservoirsByRegion.set(id, (reservoirsByRegion.get(id) || 0) + guard);
    }
    const reservoirGuardAt = (x, y) => Math.min(0.35,
        (reservoirsByRegion.get(regionForTile(x, y).id) || 0) * 0.06);
    for (const source of sources.slice(-FLOOD_LIMITS.maxEvents - 8)) {
        const event = source.event;
        const eventYear = Math.max(1, Math.floor(number(event.year, now)));
        const age = source.lake ? 0 : Math.max(0, now - eventYear);
        if (age > FLOOD_LIMITS.maxAge) continue;
        const severity = clamp(number(event.severity, 0.5), 0.25, 1) * Math.max(0.3, 1 - age * 0.28);
        const origin = hydrologyIndexAt(hydrology, event.x, event.y);
        if (origin < 0) continue;
        const reservoirGuard = reservoirGuardAt(origin % width, (origin / width) | 0);
        visited.fill(0);
        distance.fill(0);
        let head = 0, tail = 0;
        queue[tail++] = origin;
        visited[origin] = 1;
        const flash = event.kind === "flash-flood";
        const fromLake = Boolean(source.lake);
        // The same accumulated discharge that sizes the reach also sizes its
        // flood wave. A headwater flood stays local; a high-order reach has the
        // contributing area to raise a wider, longer footprint.
        const reach = Math.max(0, number(hydrology.flowAccum[origin], 0));
        const dischargeFactor = clamp(0.78 + Math.log2(1 + reach / 6) * 0.14, 0.78, 1.34);
        const rise = ((flash ? 0.022 : fromLake ? 0.018 : 0.014)
            + severity * (flash ? 0.045 : fromLake ? 0.04 : 0.03))
            * (1 - reservoirGuard) * dischargeFactor;
        const surface = hydrology.heights[origin] + 0.004 + rise;
        const radius = ((flash ? 3 : fromLake ? 5 : 4) + severity * (flash ? 6 : fromLake ? 8 : 9))
            * dischargeFactor;
        const budget = Math.min(FLOOD_LIMITS.maxCells,
            Math.round((420 + severity * (fromLake ? 640 : 780)) * Math.min(1.2, dischargeFactor)));
        if (hydrology.water[origin] !== 1) {
            field[origin] = Math.max(field[origin], Math.round(clamp01(severity) * 255));
        }
        floodFill: while (head < tail) {
            const index = queue[head++];
            const distanceHere = distance[index];
            const channel = hydrology.channel[index] === 1;
            const limit = radius * (channel ? 1.8 : 1);
            if (distanceHere >= limit) continue;
            const x = index % width, y = (index / width) | 0;
            for (let oy = -1; oy <= 1; oy++) {
                for (let ox = -1; ox <= 1; ox++) {
                    if (!ox && !oy) continue;
                    if (tail >= budget) break floodFill;
                    const nx = x + ox, ny = y + oy;
                    if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
                    const neighbour = ny * width + nx;
                    if (visited[neighbour]) continue;
                    if (hydrology.heights[neighbour] > surface) continue;
                    const openWater = hydrology.water[neighbour] === 1;
                    const neighbourChannel = hydrology.channel[neighbour] === 1;
                    // The sea and a lake are already water; only a channel may
                    // carry the wave through them. Land is what gets painted.
                    if (openWater && !neighbourChannel) continue;
                    const vector = effectTiles?.get(nx + ":" + ny);
                    const levee = vector ? vector[leveeIndex] : 0;
                    // A maintained levee protects its ring unless the flood is
                    // severe enough to overtop it.
                    if (levee >= 0.5 + severity * 0.2) continue;
                    visited[neighbour] = 1;
                    distance[neighbour] = distanceHere + 1;
                    queue[tail++] = neighbour;
                    if (openWater) continue;
                    const wet = hydrology.wet[neighbour];
                    const raw = (surface - hydrology.heights[neighbour]) / Math.max(0.012, rise * 2.2);
                    const depth = clamp01(raw * (1 - levee * 0.6) - (wet ? 0.1 : 0));
                    const value = Math.round(clamp01(depth * severity) * 255);
                    if (value > field[neighbour]) field[neighbour] = value;
                }
            }
        }
    }
    // A coastal surge is the same flood surface, driven by the sea instead of
    // a river bank. It is separately layered for attribution, salinity and the
    // panel, while the total field remains the one combat/farm/travel reads.
    for (const event of surges) {
        const recession = stormSurgeRecession(event);
        if (recession <= 0) continue;
        const severity = clamp(number(event.severity, 0.6), 0.25, 1);
        const origin = surgeLandfallAt(hydrology, event.landfallX ?? event.x, event.landfallY ?? event.y);
        if (!origin || origin.index < 0) continue;
        visited.fill(0);
        distance.fill(0);
        let head = 0, tail = 0;
        queue[tail++] = origin.index;
        visited[origin.index] = 1;
        const frozen = event.frozen === true;
        const reservoirGuard = reservoirGuardAt(origin.x, origin.y);
        const rise = (0.012 + severity * 0.05) * (frozen ? 0.72 : 1) * (1 - reservoirGuard * 0.5);
        const surface = Math.max(hydrology.heights[origin.index], hydrology.sea) + 0.004 + rise;
        const radius = (3 + severity * 8) * (frozen ? 0.78 : 1);
        const inlandLimit = Math.min(6, 3 + severity * 5);
        const budget = Math.min(SURGE_LIMITS.maxCells, 320 + Math.round(severity * 760));
        if (hydrology.water[origin.index] !== 1) {
            const originVector = effectTiles?.get(origin.x + ":" + origin.y);
            const originLevee = originVector ? originVector[leveeIndex] : 0;
            const relief = (surface - hydrology.heights[origin.index]) / Math.max(0.012, rise * 2.4);
            const value = Math.round(clamp01(relief * recession * severity
                * (1 - originLevee * 0.6) * (frozen ? 0.82 : 1)) * 255);
            if (value > field[origin.index]) field[origin.index] = value;
            if (value > surgeField[origin.index]) surgeField[origin.index] = value;
        }
        floodFill: while (head < tail) {
            const index = queue[head++];
            const distanceHere = distance[index];
            if (distanceHere >= radius) continue;
            const x = index % width, y = (index / width) | 0;
            for (let oy = -1; oy <= 1; oy++) {
                for (let ox = -1; ox <= 1; ox++) {
                    if (!ox && !oy) continue;
                    if (tail >= budget) break floodFill;
                    const nx = x + ox, ny = y + oy;
                    if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
                    const neighbour = ny * width + nx;
                    if (visited[neighbour]) continue;
                    if (hydrology.heights[neighbour] > surface) continue;
                    const openWater = hydrology.water[neighbour] === 1;
                    const neighbourChannel = hydrology.channel[neighbour] === 1;
                    if (openWater && !neighbourChannel) continue;
                    if (hydrology.waterDistance[neighbour] > inlandLimit) continue;
                    const vector = effectTiles?.get(nx + ":" + ny);
                    const levee = vector ? vector[leveeIndex] : 0;
                    const drainage = vector ? vector[effectIndex("drainage")] : 0;
                    if (levee >= 0.5 + severity * 0.2) continue;
                    visited[neighbour] = 1;
                    distance[neighbour] = distanceHere + 1;
                    queue[tail++] = neighbour;
                    if (openWater) continue;
                    const relief = (surface - hydrology.heights[neighbour]) / Math.max(0.012, rise * 2.4);
                    const distanceNorm = (distanceHere + 1) / (radius + 1);
                    const inlandFalloff = 1 - Math.min(0.5, distanceNorm * 0.5);
                    // Far cells lose their water first: the same storm has a
                    // shorter effective duration at the inland edge than at the
                    // shoreline, instead of the whole footprint vanishing at once.
                    const localRecession = clamp01((recession - distanceNorm * 0.30)
                        / Math.max(0.2, 1 - distanceNorm * 0.30));
                    if (localRecession <= 0.01) continue;
                    const depth = clamp01(relief * inlandFalloff * (1 - levee * 0.6)
                        * (1 - drainage * 0.22) * localRecession * (frozen ? 0.82 : 1));
                    const value = Math.round(depth * severity * 255);
                    if (value > field[neighbour]) field[neighbour] = value;
                    if (value > surgeField[neighbour]) surgeField[neighbour] = value;
                }
            }
        }
    }
    let cells = 0, maxDepth = 0, surgeCells = 0, surgeMaxDepth = 0;
    for (let index = 0; index < n; index++) {
        if (field[index]) {
            cells += 1;
            if (field[index] > maxDepth) maxDepth = field[index];
        }
        if (surgeField[index]) {
            surgeCells += 1;
            if (surgeField[index] > surgeMaxDepth) surgeMaxDepth = surgeField[index];
        }
    }
    return {
        field, cells, coverage: cells / n, maxDepth: maxDepth / 255,
        surgeField, surgeCells, surgeMaxDepth: surgeMaxDepth / 255,
    };
}

// Pollution is produced in a province and then travels with the drainage, so
// the river walk processes channel cells in flow-accumulation order. A filter
// bed or restored wetland on the bank removes part of the load it passes; a
// drained wetland passes a little more. Downstream cells keep the load, while
// the province score still owns the local source. This is one pass over the
// channel cells per ledger revision, not a per-farm or per-frame search.
function buildRiverQualityField(model, hydrology) {
    if (!hydrology) return { penalty: null, lakes: null };
    const width = hydrology.width, height = hydrology.height;
    const n = width * height;
    const penalty = new Uint8Array(n);
    const loadField = new Float32Array(n);
    const lakes = new Float32Array(hydrology.lakes?.length || 0);
    if (!hydrology.channel || !hydrology.riverId) return { penalty, load: loadField, lakes };
    // Route on the actual flow graph. Sorting all channel cells by accumulated
    // area is only a topological order for a single chain; on a branching
    // network it would hand one tributary's load to an unrelated neighbour.
    // `carried` accumulates upstream load and each cell passes its filtered,
    // diluted load to its own flow target. That is still one pass per revision
    // over the same accumulation and the same D8 tree the map draws.
    const carried = new Float32Array(n);
    const channelCells = [];
    for (let index = 0; index < n; index++) {
        if (!hydrology.channel[index] || hydrology.riverId[index] < 0) continue;
        channelCells.push(index);
    }
    channelCells.sort((a, b) => hydrology.flowAccum[a] - hydrology.flowAccum[b]
        || hydrology.heights[b] - hydrology.heights[a] || a - b);
    // A lake can discharge through an outlet cell a few tiles outside its
    // painted water. Carry its load at that exact outlet rather than looking
    // only at immediate neighbours.
    const lakeOutlets = new Map();
    for (const lake of hydrology.lakes || []) {
        const outlet = lake?.outlet;
        if (outlet?.kind !== "river" || !Number.isInteger(outlet.index) || outlet.index < 0) continue;
        let ids = lakeOutlets.get(outlet.index);
        if (!ids) { ids = []; lakeOutlets.set(outlet.index, ids); }
        ids.push(lake.id);
    }
    const pollutionByRegion = new Map();
    for (const index of channelCells) {
        const load = carried[index];
        loadField[index] = load;
        // Keep a positive trace visible downstream even when the float load is
        // smaller than half a penalty point; a lake release must not vanish
        // into integer rounding at its outlet.
        penalty[index] = load > 0.001
            ? Math.min(48, Math.max(1, Math.round(load * 55))) : 0;
        const x = index % width, y = (index / width) | 0;
        let wetlandBorder = 0, lakeRelease = 0;
        const lakeNeighbours = [];
        const outletLakeIds = lakeOutlets.get(index) || [];
        for (const id of outletLakeIds) {
            lakeRelease = Math.max(lakeRelease, clamp01(number(hydrology.lakes?.[id]?.pollution)));
        }
        for (let direction = 0; direction < 4; direction++) {
            const nx = x + (direction === 0 ? 1 : direction === 1 ? -1 : 0);
            const ny = y + (direction === 2 ? 1 : direction === 3 ? -1 : 0);
            if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
            const neighbour = ny * width + nx;
            const component = hydrology.waterComponent[neighbour];
            if (component >= 0 && component < lakes.length) {
                lakeNeighbours.push(component);
                // A lake that has accumulated a load releases it into an
                // adjacent channel. The next downstream cell carries it,
                // exactly like a province source upstream.
                lakeRelease = Math.max(lakeRelease, clamp01(number(hydrology.lakes?.[component]?.pollution)));
            }
            if (hydrology.wet?.[neighbour]) wetlandBorder += 1;
        }
        let downstreamLoad = lakeRelease > 0 ? Math.max(load, lakeRelease * 0.72) : load;
        const region = regionForTile(x, y);
        let pollution = pollutionByRegion.get(region.id);
        if (pollution === undefined) {
            pollution = clamp01(number(model.regions[region.id]?.pollution, 0.04));
            pollutionByRegion.set(region.id, pollution);
        }
        const record = model.tiles[x + ":" + y];
        let attenuation = 1;
        const filter = record?.works?.filter;
        if (filter) attenuation *= 1 - clamp01(number(filter.condition, 1)) * 0.55;
        const restoration = record?.works?.restoration;
        if (restoration) attenuation *= 1 - clamp01(number(restoration.condition, 1)) * 0.2;
        if (record?.drained) attenuation *= 1.06;
        // Natural marsh on the bank is a filter too, not only a built one.
        if (wetlandBorder) attenuation *= 1 - Math.min(0.18, wetlandBorder * 0.035);
        // Larger accumulated discharge dilutes the same province load; a
        // headwater brook carries it much farther than a major river.
        const reachFlow = Math.max(0, number(hydrology.flowAccum[index], 0));
        const dilution = 1 + Math.min(0.52, Math.log2(1 + reachFlow / 6) * 0.075);
        // The filter sees the province source on its own tile as well as the
        // load arriving from upstream, so a bed on a headwater still removes
        // part of what that reach would otherwise carry.
        downstreamLoad = clamp01(((downstreamLoad + pollution * 0.08) * 0.92 * attenuation) / dilution);
        // The receiving lake reads the reach after its local source, so even a
        // short headwater beside a province contributes a real load.
        for (const component of lakeNeighbours) {
            lakes[component] = Math.max(lakes[component], clamp01(downstreamLoad * 1.2));
        }
        for (const id of outletLakeIds) {
            lakes[id] = Math.max(lakes[id], clamp01(downstreamLoad * 1.2));
        }
        const target = hydrology.flowTarget[index];
        if (target !== index && target >= 0 && hydrology.channel[target]) {
            carried[target] = clamp01(carried[target] + downstreamLoad);
        }
    }
    return { penalty, load: loadField, lakes };
}

export function waterEffectsAt(x, y) {
    const model = ensureWater();
    return effectsForModel(model, x, y);
}

/** Active floodwater depth (0–1) on one tile. O(1) once the ledger revision's
 * footprint exists; a tile outside every active flood reads 0. */
export function waterFloodAt(x, y) {
    const hydrology = state.hydrology;
    if (!hydrology?.flood) return 0;
    const index = hydrologyIndexAt(hydrology, x, y);
    if (index < 0) return 0;
    return Math.round((hydrology.flood[index] / 255) * 1000) / 1000;
}

export function waterSurgeAt(x, y) {
    ensureDerivedForRead();
    const hydrology = state.hydrology;
    if (!hydrology?.surge) return 0;
    const index = hydrologyIndexAt(hydrology, x, y);
    if (index < 0) return 0;
    return Math.round((hydrology.surge[index] / 255) * 1000) / 1000;
}

export function waterFloodExtent() {
    ensureDerivedForRead();
    const hydrology = state.hydrology;
    const model = ensureWater();
    const surgeEvents = surgeSources(model);
    const active = model.events.filter(entry => entry.active
        && (entry.kind === "flood" || entry.kind === "flash-flood" || entry.kind === "storm-surge")).length
        + (hydrology?.lakes || []).filter(lake => lake.spilling && lake.outlet?.kind === "river").length;
    if (!hydrology?.flood) return {
        cells: 0, coverage: 0, maxDepth: 0, active,
        surgeCells: 0, surgeMaxDepth: 0, activeSurges: surgeEvents.length,
    };
    return {
        cells: hydrology.floodCells || 0,
        coverage: round(hydrology.floodCoverage || 0, 3),
        maxDepth: round(hydrology.floodMax || 0, 3),
        active,
        surgeCells: hydrology.surgeCells || 0,
        surgeMaxDepth: round(hydrology.surgeMax || 0, 3),
        activeSurges: surgeEvents.length,
    };
}

function surgeDepthAtIndex(hydrology, index) {
    if (!hydrology?.surge || index < 0) return 0;
    return hydrology.surge[index] / 255;
}

// Floodwater wears the works that stand in it. Control and crossing works
// take the full load, so a levee can be overtopped, damaged and lose its
// protection over successive events instead of being permanently invincible.
function damageWaterWorksInFootprint(model, hydrology, field, base, source) {
    if (!hydrology || !field) return 0;
    const year = Math.max(1, Math.floor(number(state.year, 1)));
    let damaged = 0;
    for (const [key, record] of Object.entries(model.tiles || {})) {
        const [x, y] = key.split(":").map(Number);
        const index = hydrologyIndexAt(hydrology, x, y);
        if (index < 0) continue;
        const depth = number(field[index]) / 255;
        if (depth < 0.12) continue;
        for (const [id, work] of Object.entries(record?.works || {})) {
            const definition = WATER_WORKS[id];
            if (!definition) continue;
            const exposure = definition.kind === "control" || definition.kind === "crossing" ? 1 : 0.45;
            const loss = (number(base) + depth * 0.3) * exposure;
            if (loss <= 0) continue;
            work.condition = round(clamp01(number(work.condition, 1) - loss), 3);
            work.lastWaterDamage = source;
            work.lastYear = year;
            damaged += 1;
        }
    }
    return damaged;
}

// A storm surge is a real event in the existing water ledger, not a one-tile
// hazard roll. It starts at a sea inlet, carries a bounded duration and applies
// its one-time structural, field, population and salt damage only once. The
// footprint itself is rebuilt by buildFloodField(), so map, combat, farms and
// movement read the same water.
function applySurgeDamage(model, event) {
    const hydrology = state.hydrology;
    if (!hydrology?.surge) return { buildings: 0, fields: 0, residents: 0, roads: 0, regions: 0 };
    const severity = clamp(number(event.severity, 0.6), 0.25, 1);
    let buildings = 0, fields = 0, residents = 0, roads = 0;
    const affectedRegions = new Set();
    for (const entity of state.entities || []) {
        if (!entity || entity.dead) continue;
        const index = hydrologyIndexAt(hydrology, entity.x, entity.y);
        const depth = surgeDepthAtIndex(hydrology, index);
        if (depth <= 0.04) continue;
        if (isBuilding(entity) && entity.type !== TYPE.KEEP && entity.type !== TYPE.WONDER) {
            const maxHp = Math.max(1, Number(entity.maxHp) || 100);
            const hp = Math.max(1, Number(entity.hp) || maxHp);
            const damage = Math.round((6 + depth * 38) * (0.7 + severity * 0.5));
            entity.hp = Math.max(1, hp - damage);
            entity.lastWaterDamage = "storm-surge";
            entity.lastWaterDamageYear = Math.max(1, Math.floor(number(state.year, 1)));
            buildings += 1;
            continue;
        }
        if (entity.field) {
            const loss = 1 + Math.round(depth * 5 + severity * 2);
            entity.field.fertility = Math.max(1, Number(entity.field.fertility || 1) - loss);
            entity.field.lastReason = "Salt water from a storm surge";
            entity.field.lastWaterDamage = "storm-surge";
            fields += 1;
            continue;
        }
        if (entity.type === TYPE.VILLAGER && depth > 0.1 && residents < 8) {
            const maxHp = Math.max(1, Number(entity.maxHp) || 60);
            const hp = Math.max(1, Number(entity.hp) || maxHp);
            entity.hp = Math.max(1, hp - Math.round(10 + depth * 26 + severity * 8));
            entity.lastInjury = "storm-surge";
            entity.lastInjuryYear = Math.max(1, Math.floor(number(state.year, 1)));
            residents += 1;
        }
    }
    for (const road of getRoadTiles().slice(0, 512)) {
        if (roads >= 1) break;
        const index = hydrologyIndexAt(hydrology, road.x, road.y);
        if (surgeDepthAtIndex(hydrology, index) < 0.18) continue;
        if (destroyRoad(road.x, road.y).ok) roads += 1;
    }
    const worksDamaged = damageWaterWorksInFootprint(model, hydrology, hydrology.surge,
        0.06 + severity * 0.06, "storm-surge");
    // Salt reaches every province the surge actually touches. The full-grid
    // read is bounded to the event's capped footprint and happens once.
    for (let index = 0; index < hydrology.surge.length; index++) {
        if (hydrology.surge[index] < 24) continue;
        const x = index % hydrology.width, y = (index / hydrology.width) | 0;
        affectedRegions.add(regionForTile(x, y).id);
        if (affectedRegions.size >= 24) break;
    }
    for (const id of affectedRegions) {
        const region = model.regions[id];
        if (!region) continue;
        region.salinity = round(clamp01(number(region.salinity) + 0.035 + severity * 0.055), 3);
        region.intrusion = round(clamp01(number(region.intrusion) + 0.025 + severity * 0.045), 3);
        region.shock = round(clamp01(number(region.shock) + 0.12 + severity * 0.18), 3);
        // The panel and public health read the settled quality immediately,
        // not only after the next annual balance rewrites it.
        region.quality = Math.round(clamp(number(region.quality, 82)
            - 6 - severity * 8 - region.salinity * 18 - region.intrusion * 10, 4, 98));
    }
    const foodLoss = Math.min(Number(state.resources?.food) || 0, 2 + Math.round(severity * 4));
    if (foodLoss > 0) addResource("food", -foodLoss);
    event.effect = [
        buildings + " structure(s) damaged",
        fields + " field(s) salted",
        residents + " resident(s) injured",
        roads + " road lost",
        worksDamaged ? worksDamaged + " water work(s) damaged" : "",
        foodLoss ? "food -" + foodLoss : "",
    ].filter(Boolean).join(" · ");
    return { buildings, fields, residents, roads, works: worksDamaged, regions: affectedRegions.size };
}

/** Start a linked storm-surge event. Used by the coast-hazard pass and by the
 * player proof; it is deterministic for the same year, location and severity. */
export function beginStormSurge({ x, y, severity = 0.65, heightM = 2, frozen = false } = {}) {
    const model = ensureWater();
    const hydrology = ensureHydrology();
    if (!hydrology) return { ok: false, reason: "Hydrology is not available" };
    const landfall = surgeLandfallAt(hydrology, x, y);
    if (!landfall) return { ok: false, reason: "No coastal landfall is available" };
    const year = Math.max(1, Math.floor(number(state.year, 1)));
    const day = ((Math.floor(number(state.dayOfYear, 0)) % 360) + 360) % 360;
    const id = "storm-surge:" + year + ":" + landfall.x + ":" + landfall.y + ":" + day;
    const existing = model.events.find(entry => entry.id === id && entry.active);
    if (existing) return { ok: true, event: existing, duplicate: true };
    const strength = clamp(number(severity, 0.65), 0.25, 1);
    const event = {
        id,
        kind: "storm-surge",
        year,
        x: landfall.x,
        y: landfall.y,
        landfallX: landfall.x,
        landfallY: landfall.y,
        label: WATER_EVENTS.stormSurge.label,
        note: WATER_EVENTS.stormSurge.noteDe,
        severity: round(strength, 3),
        active: true,
        resolvedYear: 0,
        repairCost: { gold: 12 + Math.round(strength * 14), wood: 6 + Math.round(strength * 8), stone: 3 + Math.round(strength * 6) },
        effect: "The sea is crossing the low shore",
        startedDay: day,
        durationDays: Math.round(65 + strength * 85),
        peakM: round(clamp(number(heightM, 2), 0, 12), 2),
        frozen: frozen === true,
        damageApplied: false,
        recoveryFunded: false,
        phase: 1,
    };
    const liveSurges = model.events.filter(entry => entry.active && entry.kind === "storm-surge");
    if (liveSurges.length >= SURGE_LIMITS.maxEvents) {
        const oldest = liveSurges[0];
        oldest.active = false;
        oldest.phase = 0;
        oldest.resolvedYear = year;
        oldest.effect = (oldest.effect || "") + " · superseded by the next surge";
    }
    model.events.push(event);
    if (model.events.length > WATER_LIMITS.events) model.events = model.events.slice(-WATER_LIMITS.events);
    model.lastEventYear = year;
    const region = regionForTile(landfall.x, landfall.y);
    const regionState = regionStateFor(model, region);
    regionState.salinity = round(clamp01(number(regionState.salinity) + 0.06 + strength * 0.09), 3);
    regionState.intrusion = round(clamp01(number(regionState.intrusion) + 0.05 + strength * 0.08), 3);
    regionState.shock = round(clamp01(number(regionState.shock) + 0.18 + strength * 0.2), 3);
    model.revision += 1;
    derivedCache = null;
    realmCache = null;
    rebuildDerived(model);
    const damage = applySurgeDamage(model, event);
    event.damageApplied = true;
    event.phase = stormSurgeRecession(event);
    if (event.frozen) event.effect += " · shore ice muffles the first wave and leaves brash ice on the works";
    discover(model, "events", event.kind, event.label);
    addLog("STORM SURGE ON " + region.label.toUpperCase() + " · " + event.peakM + " M · "
        + damage.buildings + " STRUCTURE(S) · " + damage.fields + " FIELD(S)", "#5aa8b8", "disaster");
    try {
        appendTimelineEvent(state.eventTimeline, {
            tick: state.tick || 0,
            year,
            day: Math.max(1, Math.min(365, day || 1)),
            category: "DISASTER",
            severity: strength >= 0.7 ? 3 : strength >= 0.45 ? 2 : 1,
            title: "COASTAL STORM SURGE",
            text: event.effect + " · " + event.peakM + " m surge at " + landfall.x + ", " + landfall.y,
            location: landfall.x + ", " + landfall.y,
            source: "water",
            templateId: "water-storm-surge",
        });
    } catch { /* optional timeline */ }
    return { ok: true, event, landfall, damage };
}

/** Recede or retire active surges. Called on the bounded seasonal/annual
 * cadence, never per tick or per frame. */
export function advanceStormSurges() {
    const model = ensureWater();
    let changed = false;
    const active = [];
    for (const event of model.events) {
        if (event.kind !== "storm-surge" || !event.active) continue;
        const duration = surgeDuration(event);
        const age = surgeAgeDays(event);
        if (age >= duration) {
            event.active = false;
            event.resolvedYear = Math.max(1, Math.floor(number(state.year, 1)));
            event.phase = 0;
            event.effect = (event.effect || "") + " · the surge has receded";
            addLog("THE STORM SURGE RECEDES · THE COAST DRAINS", "#7fb5bd", "water");
            changed = true;
            continue;
        }
        const phase = stormSurgeRecession(event);
        if (Math.abs(number(event.phase, 1) - phase) > 0.02) {
            event.phase = phase;
            changed = true;
        }
        active.push(event);
    }
    if (changed) {
        model.revision += 1;
        derivedCache = null;
        realmCache = null;
    }
    return { active: active.length, events: active, changed };
}

/** Upstream pollution load (0–48) at a channel tile, for the survey and tests. */
export function waterRiverQualityAt(x, y) {
    const hydrology = state.hydrology;
    if (!hydrology?.riverPollution) return 0;
    const index = hydrologyIndexAt(hydrology, x, y);
    if (index < 0) return 0;
    const load = hydrology.riverLoad?.[index];
    return load === undefined ? hydrology.riverPollution[index] : Math.round(load * 1000) / 1000;
}

// ── survey and actions ───────────────────────────────────────

function defaultMode(id) {
    if (id === "reservoir") return "hold";
    if (id === "irrigation") return "full";
    if (id === "fishery") return "sustain";
    return null;
}

function workModes(id) {
    return WORK_MODES[id] || null;
}

function requirementOk(requirement, profile, regionState, tile) {
    if (requirement === "land") return !profile.water && profile.typeId !== "dry-channel";
    if (requirement === "waterNear") return profile.shoreDistance <= 3;
    if (requirement === "wet") return profile.wet > 0 || Boolean(tile?.drained);
    if (requirement === "floodplain") return profile.floodplain || profile.shoreDistance <= 2;
    if (requirement === "channel") return profile.channel;
    if (requirement === "fallingWater") return Boolean(profile.channel && (profile.slope >= 0.16 || profile.waterfall));
    if (requirement === "fishWater") return profile.fish > 0.04 || profile.shoreDistance <= 1;
    if (requirement === "groundwater") return !profile.water && number(regionState?.level, 0.5) > 0.14;
    if (requirement === "settled") return profile.shoreDistance <= 6;
    return false;
}

function costText(cost) {
    return Object.entries(cost || {}).filter(([, amount]) => Number(amount) > 0)
        .map(([key, amount]) => Math.round(amount) + " " + String(key).toUpperCase()).join(" + ");
}

function affordable(cost) {
    return Object.entries(cost || {}).every(([key, amount]) => (Number(state.resources?.[key]) || 0) + 1e-9 >= Number(amount));
}

function charge(cost) {
    if (!affordable(cost)) return false;
    for (const [key, amount] of Object.entries(cost || {})) {
        if (Number(amount) > 0) addResource(key, -Number(amount));
    }
    return true;
}

function scaleCost(cost, factor) {
    const result = {};
    for (const [key, amount] of Object.entries(cost || {})) result[key] = Math.max(1, Math.round(Number(amount) * factor));
    return result;
}

function actionsFor(profile, record, regionState) {
    const works = [];
    if (!profile) return { works, upgrades: [], repairs: [], modes: [] };
    for (const id of WATER_WORK_IDS) {
        const definition = WATER_WORKS[id];
        if (record?.works?.[id]) continue;
        if (Object.keys(record?.works || {}).length >= WATER_LIMITS.worksPerTile) {
            works.push({ id, ok: false, reason: "This tile already carries three water works", label: definition.label, cost: definition.cost });
            continue;
        }
        const ok = requirementOk(definition.requires, profile, regionState, record);
        works.push({
            id,
            ok,
            reason: ok ? "" : requirementReason(definition, profile, regionState, record),
            label: definition.label,
            cost: definition.cost,
            costText: costText(definition.cost),
            note: definition.note,
        });
    }
    const upgrades = [];
    const repairs = [];
    const modes = [];
    for (const [id, work] of Object.entries(record?.works || {})) {
        const definition = WATER_WORKS[id];
        if (!definition) continue;
        if (work.level < definition.maxLevel) {
            const cost = scaleCost(definition.cost, 0.7 + work.level * 0.45);
            upgrades.push({
                id, ok: work.condition > 0.35 && affordable(cost),
                reason: work.condition <= 0.35 ? "Repair the work before expanding it" : affordable(cost) ? "" : "The treasury cannot pay the expansion",
                label: "Upgrade " + definition.label + " · level " + (work.level + 1), cost, costText: costText(cost),
            });
        }
        if (work.condition < 0.82) {
            const cost = scaleCost(definition.cost, 0.32 * (1 - work.condition) + 0.16);
            repairs.push({
                id, ok: affordable(cost), reason: affordable(cost) ? "" : "The treasury cannot pay the repair",
                label: "Repair " + definition.label, cost, costText: costText(cost), condition: work.condition,
            });
        }
        if (definition.id === "reservoir" || definition.id === "irrigation" || definition.id === "fishery") {
            modes.push({ id, mode: work.mode, modes: workModes(id) });
        }
    }
    return { works, upgrades, repairs, modes };
}

function requirementReason(definition, profile, regionState, record) {
    if (definition.requires === "land") return profile.water ? "Needs dry land beside the water" : "This channel is too raw to build on";
    if (definition.requires === "waterNear") return "Needs water within three tiles";
    if (definition.requires === "wet") return "Needs wet or drained ground";
    if (definition.requires === "floodplain") return "Needs a floodplain or low bank";
    if (definition.requires === "channel") return "Needs a river or stream channel";
    if (definition.requires === "fallingWater") return "Needs a river with a real fall or a waterfall";
    if (definition.requires === "fishWater") return "Needs a fish-bearing lake, river or shore";
    if (definition.requires === "groundwater") return "The local aquifer is too low for a well";
    if (definition.requires === "settled") return "Needs water within six tiles of a working shore";
    return "Not suitable on this tile";
}

function requirementsFor(profile, record, regionState) {
    const active = new Set(profile?.requirements || []);
    if (number(regionState?.level, 0.5) > 0.15) active.add("1.5.6");
    if ((record?.works?.levee || record?.works?.reservoir) || profile?.floodplain) active.add("1.5.9");
    if (profile?.frozen) active.add("1.5.10");
    if (profile?.type?.aquatic || profile?.water) active.add("1.5.11");
    if (Object.keys(record?.works || {}).length) active.add("1.5.12");
    return [...active].sort();
}

export function waterSurveyAt(x, y) {
    const model = ensureWater();
    // Prime the derived footprint/pollution fields before the profile is read,
    // so the survey's quality and flood line match the map layer exactly.
    if (ensureLakeState(model)) rebuildDerived(model);
    const profile = profileFor(x, y) || hydrologyProfileAt(null, x, y, {});
    const region = regionForTile(x, y);
    const regionState = regionStateFor(model, region);
    const tile = model.tiles[tileKey(x, y)] || null;
    const effects = effectsForModel(model, x, y);
    const surgeDepth = waterSurgeAt(x, y);
    const weather = waterWeatherFactor(state.weather);
    const qualityBase = qualityForProfile(profile, regionState, tile, effects);
    const quality = {
        score: Math.round(clamp(qualityBase.score + weather.clarity * 0.5, 4, 99)),
        grade: waterQualityGrade(Math.round(clamp(qualityBase.score + weather.clarity * 0.5, 4, 99))),
    };
    const groundwater = groundwaterForProfile(profile, regionState);
    const works = tile?.works || {};
    const actions = actionsFor(profile, tile, regionState);
    const activeEvents = model.events.filter(entry => entry.active && entry.x === profile.x && entry.y === profile.y);
    const sample = {
        ...profile,
        region: { id: region.id, label: region.label, specialty: region.specialtyDe },
        regionState: { ...regionState },
        quality: { score: quality.score, grade: quality.grade },
        groundwater,
        works,
        drained: Boolean(tile?.drained),
        restored: Boolean(tile?.restored),
        effects,
        actions,
        activeEvents,
        activeFlood: waterFloodAt(x, y),
        crossingMode: waterCrossingModeAt(x, y),
        crossingSpeed: waterCombatFactorAt(x, y),
        travelCost: waterTravelCostAt(x, y),
        upstreamPollution: round(number(state.hydrology?.riverPollution?.[profile.index], 0), 1),
        floodExtent: waterFloodExtent(),
        surgeDepth,
        surgeActive: surgeSources(model).length,
        requirements: requirementsFor(profile, tile, regionState),
        floodRisk: round(clamp01(profile.floodRisk * weather.flood + Math.max(0, number(regionState.drought) * 0.05)
            - clamp01(effects.levee * 0.24 + effects.reservoir * 0.16 + effects.restoration * 0.12 + effects.drainage * 0.08)), 3),
        drinking: round(clamp01(effects.supply * 0.2 + effects.filter * 0.08 + (profile.water ? 0 : 0)), 3),
        irrigation: round(clamp01(effects.irrigation * 0.25 + (profile.shoreDistance <= 2 ? 0.2 : 0)), 3),
        industry: round(clamp01(effects.industry * 0.24 + (profile.channel ? profile.slope * 0.3 : 0)), 3),
        crossing: round(clamp01(effects.crossing * 0.24 + (profile.channel ? 0 : 0.2)), 3),
        wetlandHealth: round(clamp01((profile.wet ? 0.55 : 0) + effects.restoration * 0.2 - effects.drainage * 0.18 - (tile?.drained ? 0.25 : 0)), 3),
    };
    return {
        sample,
        implementedCount: WATER_REQUIREMENTS.length,
        manifestCount: WATER_REQUIREMENTS.length,
        focus: { x: Math.floor(number(x)), y: Math.floor(number(y)) },
    };
}

function applyResult(model, result) {
    model.lastResult = {
        ok: Boolean(result.ok),
        action: String(result.action || "").slice(0, 40),
        message: String(result.message || "").slice(0, 180),
        year: Math.max(1, Math.floor(number(state.year, 1))),
    };
    model.revision += 1;
    derivedCache = null;
    realmCache = null;
    return result;
}

function pushHistory(model, entry) {
    model.history.push({
        action: HISTORY_ACTIONS.includes(entry.action) ? entry.action : "survey",
        year: Math.max(1, Math.floor(number(entry.year, state.year || 1))),
        x: Math.floor(number(entry.x)),
        y: Math.floor(number(entry.y)),
        label: String(entry.label || "").slice(0, 72),
        note: String(entry.note || "").slice(0, 140),
    });
    if (model.history.length > WATER_LIMITS.history) model.history = model.history.slice(-WATER_LIMITS.history);
}

function discover(model, kind, id, label) {
    if (!id) return false;
    if (!model.compendium[kind]) model.compendium[kind] = [];
    const list = model.compendium[kind];
    if (list.some(entry => entry.id === id) || list.length >= WATER_LIMITS.compendiumEntries) return false;
    list.push({ id: String(id).slice(0, 64), label: String(label || id).slice(0, 72) });
    if (model.discoveries.length < WATER_LIMITS.discoveries) {
        model.discoveries.push({ id: String(id).slice(0, 64), label: String(label || id).slice(0, 72), year: Math.max(1, Math.floor(number(state.year, 1))) });
    }
    return true;
}

function discoverProfile(model, profile, tile) {
    if (!profile) return;
    discover(model, "types", profile.typeId, profile.type?.label || profile.label);
    if (profile.river) discover(model, "rivers", "river:" + profile.river.id, profile.river.name);
    if (profile.lake) discover(model, "lakes", "lake:" + profile.lake.id, profile.lake.name);
    if (profile.spring) discover(model, "springs", "spring:" + profile.spring.x + ":" + profile.spring.y, profile.spring.name);
    if (profile.waterfall) discover(model, "waterfalls", "fall:" + profile.waterfall.x + ":" + profile.waterfall.y, "Cascade at " + profile.waterfall.x + "," + profile.waterfall.y);
    if (profile.wetland) discover(model, "wetlands", profile.wetland, WATER_TYPES[profile.wetland]?.label || profile.wetland);
    if (tile?.drained) discover(model, "wetlands", "drained", "Drained wetland");
    if (tile?.restored) discover(model, "wetlands", "restored", "Restored wetland");
}

export function buildWaterWorkAt(x, y, id) {
    const model = ensureWater();
    const definition = WATER_WORKS[id];
    if (!definition) return { ok: false, reason: "Unknown water work" };
    const survey = waterSurveyAt(x, y);
    const action = survey.sample.actions.works.find(entry => entry.id === id);
    if (!action?.ok) return applyResult(model, { ok: false, action: "build", message: action?.reason || "This work cannot be built here" });
    if (!charge(definition.cost)) return applyResult(model, { ok: false, action: "build", message: "The treasury cannot pay for " + definition.label });
    const key = tileKey(x, y);
    let tile = model.tiles[key];
    if (!tile) tile = model.tiles[key] = { works: {}, drained: false, restored: false, lastYear: 0 };
    tile.works[id] = { year: Math.max(1, Math.floor(number(state.year, 1))), condition: 1, level: 1, mode: defaultMode(id), lastYear: 0, output: 0, stock: id === "fishery" ? 40 : 0, storage: 0 };
    if (id === "drainage") tile.drained = true;
    if (id === "restoration") { tile.restored = true; tile.drained = false; }
    tile.lastYear = Math.max(1, Math.floor(number(state.year, 1)));
    discover(model, "works", id, definition.label);
    discoverProfile(model, survey.sample, tile);
    model.stats.works = Object.keys(model.tiles).reduce((sum, entry) => sum + Object.keys(model.tiles[entry].works || {}).length, 0);
    pushHistory(model, { action: "build", year: state.year, x, y, label: definition.label, note: costText(definition.cost) });
    addLog("WATER WORKS RAISED: " + definition.label.toUpperCase() + " AT " + Math.floor(x) + "," + Math.floor(y), "#6bb5c4", "water");
    const keys = Object.keys(model.tiles);
    if (keys.length > TILE_LIMIT) {
        for (const stale of keys.slice(0, keys.length - TILE_LIMIT)) delete model.tiles[stale];
    }
    return applyResult(model, { ok: true, action: "build", message: definition.label + " raised · " + definition.effectDe, work: id });
}

export function upgradeWaterWorkAt(x, y, id) {
    const model = ensureWater();
    const definition = WATER_WORKS[id];
    const tile = model.tiles[tileKey(x, y)];
    const work = tile?.works?.[id];
    if (!definition || !work) return { ok: false, reason: "No such water work here" };
    if (work.level >= definition.maxLevel) return { ok: false, reason: definition.label + " is already at its highest level" };
    if (work.condition <= 0.35) return { ok: false, reason: "Repair the work before expanding it" };
    const cost = scaleCost(definition.cost, 0.7 + work.level * 0.45);
    if (!charge(cost)) return applyResult(model, { ok: false, action: "upgrade", message: "The treasury cannot pay the expansion" });
    work.level += 1;
    work.condition = Math.max(0.55, round(1 - work.level * 0.08, 3));
    discover(model, "works", id, definition.label);
    pushHistory(model, { action: "upgrade", year: state.year, x, y, label: definition.label, note: "level " + work.level });
    addLog("WATER WORK EXPANDED: " + definition.label.toUpperCase() + " · LEVEL " + work.level, "#6bb5c4", "water");
    return applyResult(model, { ok: true, action: "upgrade", message: definition.label + " expanded to level " + work.level });
}

export function repairWaterWorkAt(x, y, id) {
    const model = ensureWater();
    const definition = WATER_WORKS[id];
    const tile = model.tiles[tileKey(x, y)];
    const work = tile?.works?.[id];
    if (!definition || !work) return { ok: false, reason: "No such water work here" };
    if (work.condition >= 0.98) return { ok: false, reason: definition.label + " is already in good repair" };
    const cost = scaleCost(definition.cost, 0.32 * (1 - work.condition) + 0.16);
    if (!charge(cost)) return applyResult(model, { ok: false, action: "repair", message: "The treasury cannot pay the repair" });
    work.condition = 1;
    pushHistory(model, { action: "repair", year: state.year, x, y, label: definition.label, note: costText(cost) });
    addLog("WATER WORK REPAIRED: " + definition.label.toUpperCase(), "#6bb5c4", "water");
    return applyResult(model, { ok: true, action: "repair", message: definition.label + " restored to full condition" });
}

export function setWaterWorkModeAt(x, y, id, mode) {
    const model = ensureWater();
    const tile = model.tiles[tileKey(x, y)];
    const work = tile?.works?.[id];
    const modes = workModes(id);
    if (!work || !modes) return { ok: false, reason: "This work has no operating mode" };
    if (!modes.includes(mode)) return { ok: false, reason: "Unknown operating mode" };
    work.mode = mode;
    pushHistory(model, { action: "mode", year: state.year, x, y, label: WATER_WORKS[id].label, note: mode });
    const labels = {
        hold: "holds the spring flood for the dry season",
        release: "releases stored water downstream",
        full: "irrigates the full field ring",
        thrifty: "uses less groundwater per field",
        sustain: "leaves the fish stock to recover",
        harvest: "takes the full seasonal catch",
    };
    return applyResult(model, { ok: true, action: "mode", message: WATER_WORKS[id].label + " " + (labels[mode] || mode) });
}

export function repairWaterEventAt(eventId) {
    const model = ensureWater();
    const event = model.events.find(entry => entry.id === String(eventId));
    if (!event || !event.active) return { ok: false, reason: "No active water event with that record" };
    if (event.kind === "storm-surge" && event.recoveryFunded) {
        return { ok: false, reason: "Recovery is already funded for this surge" };
    }
    if (!charge(event.repairCost)) return applyResult(model, { ok: false, action: "event", message: "The treasury cannot pay for the recovery work" });
    if (event.kind === "storm-surge") {
        // Relief is real, but it cannot wish the sea away. Funding recovery
        // repairs the aftermath while the bounded surge footprint drains on its
        // own schedule, so the player cannot cancel a live hazard for free.
        event.recoveryFunded = true;
        const region = regionStateFor(model, regionForTile(event.x, event.y));
        region.shock = round(clamp01(number(region.shock) * 0.55), 3);
        region.salinity = round(clamp01(number(region.salinity) * 0.8), 3);
        pushHistory(model, { action: "event", year: state.year, x: event.x, y: event.y, label: event.label, note: "surge recovery funded" });
        addLog("SURGE RECOVERY FUNDED: " + event.label.toUpperCase(), "#6bb5c4", "water");
        return applyResult(model, { ok: true, action: "event", message: "Storm-surge recovery funded · repairs, clean water and salt relief begin while the coast drains" });
    }
    event.active = false;
    event.resolvedYear = Math.max(1, Math.floor(number(state.year, 1)));
    pushHistory(model, { action: "event", year: state.year, x: event.x, y: event.y, label: event.label, note: "recovery funded" });
    addLog("WATER RECOVERY FUNDED: " + event.label.toUpperCase(), "#6bb5c4", "water");
    return applyResult(model, { ok: true, action: "event", message: event.label + " recovery funded · the damage is settled" });
}

// ── realm snapshot and effects ───────────────────────────────

let realmCache = null;

function countBuildings(type) {
    return (state.entities || []).filter(entity => !entity.dead && entity.type === type
        && !(entity.construction && Number(entity.construction.stage) < 3)).length;
}

function residentCount() {
    return (state.entities || []).filter(entity => !entity.dead && entity.type === TYPE.VILLAGER).length;
}

function worksInventory(model) {
    const counts = emptyStats();
    for (const record of Object.values(model.tiles)) {
        for (const id of Object.keys(record?.works || {})) {
            counts.works += 1;
            if (id === "well") counts.wells += 1;
            if (id === "cistern") counts.cisterns += 1;
            if (id === "irrigation") counts.irrigation += 1;
            if (id === "drainage") counts.drainage += 1;
            if (id === "levee") counts.levees += 1;
            if (id === "reservoir") counts.reservoirs += 1;
            if (id === "millrace") counts.millraces += 1;
            if (id === "bridge") counts.bridges += 1;
            if (id === "ferry") counts.ferries += 1;
            if (id === "fishery") counts.fisheries += 1;
            if (id === "filter") counts.filters += 1;
            if (id === "restoration") counts.restorations += 1;
        }
    }
    return counts;
}

function regionWeightedQuality(model) {
    // Filters and restored wetlands clean the province they actually serve.
    // This is a bounded pass over the works ledger, not a second water map.
    const filterByRegion = new Map();
    for (const [key, record] of Object.entries(model.tiles)) {
        const [x, y] = key.split(":").map(Number);
        const region = regionForTile(x, y);
        let bonus = filterByRegion.get(region.id) || 0;
        if (record.works?.filter) bonus += 10 * clamp01(record.works.filter.condition) * Math.max(1, record.works.filter.level);
        if (record.works?.restoration) bonus += 3 * clamp01(record.works.restoration.condition);
        filterByRegion.set(region.id, bonus);
    }
    let total = 0, weight = 0;
    for (const region of Object.values(model.regions)) {
        const w = 1 + number(region.extraction) * 0.4;
        const quality = clamp(number(region.quality, 80) + (filterByRegion.get(region.id) || 0), 4, 98);
        total += quality * w;
        weight += w;
    }
    return weight ? Math.round(total / weight) : 80;
}

function navigationScore(model) {
    const hydrology = ensureHydrology();
    const works = worksInventory(model);
    const ports = (state.coastWorks?.stats?.harbour || 0) + (state.coastWorks?.stats?.tradingPost || 0) * 0.4
        + (state.coastWorks?.stats?.shipyard || 0) * 0.5;
    const season = waterSeasonAt(state.dayOfYear, state.worldOptions?.climate || "temperate");
    if (!hydrology) return clamp01(works.bridges * 0.02 + ports * 0.05);
    let navigable = 0;
    for (const river of hydrology.rivers) {
        if (river.grade === "major") navigable += 2;
        else if (river.grade === "river") navigable += 1;
    }
    // An open, unfrozen lake is a navigable body in its own right; a dried or
    // ice-locked one contributes nothing. The same ice function the map uses
    // decides this, at the lake centroid only (bounded, not per lake tile).
    for (const lake of hydrology.lakes || []) {
        if (lake.dried || number(lake.area) < 8 || !lake.centre) continue;
        const index = hydrologyIndexAt(hydrology, lake.centre.x, lake.centre.y);
        if (index < 0 || waterIceCoverAt(hydrology, index, season) > 0.55) continue;
        navigable += Math.min(3, number(lake.area) / 70) * (number(lake.salinity) > 0.35 ? 0.35 : 1);
    }
    // A cascade is a real break in a reach, not only scenery.
    const falls = Math.min(0.2, (hydrology.waterfalls?.length || 0) * 0.02);
    return clamp01(0.12 + navigable * 0.035 + works.bridges * 0.015 + works.ferries * 0.02 + ports * 0.06
        - falls - (1 - season.flowFactor) * 0.06 - number(model.season.iceExtent) * 0.22);
}

export function waterRealmSnapshot() {
    const model = ensureWater();
    ensureLakeState(model);
    const key = String(state.worldEpoch || 0) + "|" + String(model.revision) + "|" + state.year + "|" + state.seasonIndex
        + "|" + Math.floor((Number(state.tick) || 0) / 100)
        + "|" + String(state.worldSeed) + "|" + String(state.hydrology?.key || "none");
    if (realmCache?.key === key) return realmCache.snapshot;
    // A panel or health read can be the first reader after a load; make sure
    // the derived flood footprint and river load exist before the snapshot.
    rebuildDerived(model);
    const works = worksInventory(model);
    const population = residentCount();
    const quality = regionWeightedQuality(model);
    const hydrology = state.hydrology;
    const lakes = (hydrology?.lakes || []).map(lake => ({
        id: lake.id, name: lake.name, area: lake.area, maxDepth: lake.maxDepth,
        surface: lake.surface, level: lake.level, outletHeight: lake.outletHeight,
        closed: Boolean(lake.closed), spilling: Boolean(lake.spilling), spill: round(number(lake.spill), 3),
        dried: Boolean(lake.dried), highland: Boolean(lake.highland),
        salinity: round(number(lake.salinity), 3), pollution: round(number(lake.pollution), 3),
        fish: round(number(lake.fish), 3), outlet: lake.outlet ? { ...lake.outlet } : null,
        centre: lake.centre ? { ...lake.centre } : null,
    }));
    let groundwaterStress = 0, drought = 0, shortage = 0, levelSum = 0, levelCount = 0;
    let salinity = 0, intrusion = 0;
    for (const region of Object.values(model.regions)) {
        groundwaterStress = Math.max(groundwaterStress, clamp01(number(region.extraction) / 8));
        drought = Math.max(drought, clamp01(number(region.drought)));
        shortage = Math.max(shortage, clamp01(number(region.shortage)));
        salinity = Math.max(salinity, clamp01(number(region.salinity)));
        intrusion = Math.max(intrusion, clamp01(number(region.intrusion)));
        levelSum += clamp01(number(region.level, 0.5));
        levelCount += 1;
    }
    // A well in a drained aquifer serves fewer households. The level is a
    // province mean here, a deliberate realm-scale abstraction, but it makes
    // depletion feed the same drinking coverage public health reads.
    const aquiferFactor = clamp(0.6 + (levelCount ? levelSum / levelCount : 0.5) * 0.7
        - salinity * 0.32 - intrusion * 0.18, 0.4, 1.2);
    const wells = (works.wells + works.cisterns * 0.55 + countBuildings(TYPE.WELL) * 0.8
        + countBuildings(TYPE.BATHHOUSE) * 0.2) * aquiferFactor;
    const drinkingCoverage = population > 0 ? clamp01((wells * 7) / population) : 0;
    let fisheryStock = 0, reservoirStorage = 0, foodOutput = 0;
    for (const record of Object.values(model.tiles)) {
        for (const [id, work] of Object.entries(record?.works || {})) {
            if (id === "fishery") { fisheryStock += number(work.stock); foodOutput += number(work.output); }
            if (id === "reservoir") reservoirStorage += number(work.storage);
        }
    }
    const irrigationArea = works.irrigation * 25;
    const floodProtection = clamp01(works.levees * 0.08 + works.reservoirs * 0.1 + works.restorations * 0.06 + works.drainage * 0.03
        + (state.coastWorks?.stats?.fortress || 0) * 0.02);
    const navigation = navigationScore(model);
    const snapshot = {
        works, population, drinkingCoverage: round(drinkingCoverage, 3),
        quality, groundwaterStress: round(groundwaterStress, 3), drought: round(drought, 3),
        shortage: round(shortage, 3), flood: waterFloodExtent(),
        salinity: round(salinity, 3), intrusion: round(intrusion, 3),
        irrigationArea, floodProtection: round(floodProtection, 3), navigation: round(navigation, 3),
        fisheryStock, reservoirStorage, foodOutput,
        iceExtent: round(clamp01(model.season.iceExtent), 3),
        wetlandHealth: round(clamp01(works.restorations * 0.12 + works.drainage * -0.02 + 0.48), 3),
        lakes,
        lakeSpilling: lakes.filter(lake => lake.spilling).length,
        lakeDried: lakes.filter(lake => lake.dried).length,
        regions: Object.values(model.regions).map(region => ({ ...region })),
        industries: {
            millpower: clamp01(works.millraces * 0.12),
            fisheries: works.fisheries,
            navigation,
        },
    };
    realmCache = { key, snapshot };
    return snapshot;
}

export function waterDrinkingCoverage() {
    return waterRealmSnapshot().drinkingCoverage;
}

export function waterQualityScore() {
    return waterRealmSnapshot().quality;
}

export function waterHealthModifier() {
    const snapshot = waterRealmSnapshot();
    const clean = clamp01((snapshot.quality - 35) / 60);
    return {
        coverage: snapshot.drinkingCoverage,
        quality: snapshot.quality,
        sanitationBonus: (clean - 0.5) * 10,
        risk: clamp01(1 - clean * 0.75 - snapshot.drinkingCoverage * 0.2),
    };
}

export function waterNavigationFactor() {
    const snapshot = waterRealmSnapshot();
    return round(clamp(0.9 + snapshot.navigation * 0.22 + snapshot.works.ferries * 0.004 - snapshot.iceExtent * 0.12, 0.86, 1.16), 3);
}

// Hot-path effects: one derived-lattice read and a typed-grid lookup, with no
// profile object allocation. Called by every producing building and every
// farm-day, so it must stay cheap enough for a full low-end settlement.
export function waterIndustryFactorAt(x, y) {
    const effects = waterEffectsAt(x, y);
    const hydrology = state.hydrology;
    const index = hydrology ? hydrologyIndexAt(hydrology, x, y) : -1;
    if (index < 0) return 1;
    const channel = hydrology.channel[index] === 1;
    const slope = number(hydrology.slope[index]);
    const flowPower = channel ? clamp01(slope * 1.4) : 0;
    const flood = hydrology.flood ? hydrology.flood[index] / 255 : 0;
    const model = ensureWater();
    const shortage = number(regionStateFor(model, regionForTile(x, y)).shortage, 0);
    return round(clamp(1 + effects.industry * 0.05 + flowPower * 0.025
        - flood * 0.18 - shortage * 0.06, 0.7, 1.12), 3);
}

export function waterAgricultureFactorAt(x, y) {
    const effects = waterEffectsAt(x, y);
    const hydrology = state.hydrology;
    const index = hydrology ? hydrologyIndexAt(hydrology, x, y) : -1;
    if (index < 0) return 1;
    const weather = waterWeatherFactor(state.weather);
    const shore = number(hydrology.waterDistance[index]);
    const wet = number(hydrology.wet[index]);
    const slope = number(hydrology.slope[index]);
    const model = ensureWater();
    const regionState = regionStateFor(model, regionForTile(x, y));
    const level = number(regionState.level, 0.5);
    const drought = number(regionState.drought, 0);
    const shortage = number(regionState.shortage, 0);
    const salinity = number(regionState.salinity, 0);
    const reach = number(hydrology.channelWidth?.[index], 0);
    const curve = waterSeasonAt(state.dayOfYear, state.worldOptions?.climate || "temperate");
    const irrigation = clamp01(effects.irrigation * 0.32);
    const drainage = clamp01(effects.drainage * 0.22);
    // A broad, high-discharge reach waters a wider bank than a headwater
    // brook. This is the same reach width the map paints, not a farm-only
    // moisture calculation.
    const waterAccess = shore <= 2 ? 0.055 + Math.min(0.025, reach * 0.008) : 0;
    const floodRisk = (wet === 1 ? 0.42 : wet ? 0.3 : shore <= 2 ? 0.26 : 0) + curve.floodBias * 0.2;
    // Standing floodwater is a crop loss now, not only a risk line on the
    // survey. The levee in the same effect lattice reduces the depth it leaves.
    const flood = hydrology.flood ? hydrology.flood[index] / 255 : 0;
    const factor = 1 + irrigation * 0.16 + drainage * 0.05 + waterAccess
        - floodRisk * 0.08 * weather.flood * (1 - clamp01(effects.levee * 0.4))
        - flood * 0.22 * (1 - clamp01(effects.levee * 0.5))
        - drought * 0.06 * (1 - irrigation * 0.8)
        - shortage * 0.05 * (1 - irrigation * 0.8) - salinity * 0.14
        + (level - 0.5) * 0.04 + (weather.flow - 1) * 0.015 - slope * 0.01;
    return round(clamp(factor, 0.68, 1.18), 3);
}

export function waterSettlementScoreAt(x, y) {
    const profile = profileFor(x, y);
    if (!profile) return 0;
    const effects = waterEffectsAt(x, y);
    const water = profile.water ? 0 : profile.shoreDistance <= 1 ? 0.16 : profile.shoreDistance <= 3 ? 0.1 : profile.spring ? 0.12 : 0;
    const risk = profile.floodRisk * (1 - clamp01(effects.levee * 0.5 + effects.reservoir * 0.3));
    const flood = waterFloodAt(x, y);
    if (flood > 0.08) return round(clamp(-0.2 - flood * 0.3, -0.34, -0.2), 3);
    return round(clamp(water - risk * 0.2 + effects.supply * 0.02, -0.2, 0.24), 3);
}

export function waterCombatFactorAt(x, y) {
    const effects = waterEffectsAt(x, y);
    const hydrology = state.hydrology;
    const index = hydrology ? hydrologyIndexAt(hydrology, x, y) : -1;
    if (index < 0) return 1;
    if (waterFloodAt(x, y) > 0.2) return 0.55;
    if (effects.crossing > 0.15) return 1;
    const season = waterSeasonAt(state.dayOfYear, state.worldOptions?.climate || "temperate");
    // The same ice model the survey and the map paint, not a second threshold.
    const frozen = waterIceCoverAt(hydrology, index, season) > 0.55;
    if (hydrology.channel[index]) return frozen ? 0.9 : 0.62;
    if (number(hydrology.waterDistance[index]) <= 1) return 0.9;
    const wet = number(hydrology.wet[index]);
    if (wet === 3) return 0.78;
    if (wet === 2) return 0.86;
    return 1;
}

export function waterCrossingModeAt(x, y) {
    const effects = waterEffectsAt(x, y);
    const hydrology = state.hydrology;
    const index = hydrology ? hydrologyIndexAt(hydrology, x, y) : -1;
    if (index < 0) return "dry";
    if (waterFloodAt(x, y) > 0.2) return "flood";
    if (effects.crossing > 0.15) return "bridge";
    const season = waterSeasonAt(state.dayOfYear, state.worldOptions?.climate || "temperate");
    if (waterIceCoverAt(hydrology, index, season) > 0.55
        && (hydrology.channel[index] || hydrology.water[index])) return "ice";
    if (hydrology.channel[index]) return "ford";
    if (hydrology.water[index]) return "open-water";
    return "dry";
}

/**
 * Travel-time multiplier for one land step. This is the movement consumer of
 * the same crossing/ice/flood fields the survey and combat read, not a second
 * water model: dry ground costs 1, a ford or frozen channel costs more, a
 * bridge or ferry removes the ford penalty, and standing floodwater, open lake
 * water and wetland each price their own delay. It never blocks a tile that
 * was walkable before, so existing realms cannot become disconnected when a
 * bridge is absent; it only makes the water-aware route the cheaper one.
 */
export function waterTravelCostAt(x, y) {
    const hydrology = state.hydrology;
    if (!hydrology) return 1;
    const index = hydrologyIndexAt(hydrology, x, y);
    if (index < 0) return 1;
    const flood = hydrology.flood ? number(hydrology.flood[index]) / 255 : 0;
    if (flood > 0.2) return round(clamp(1.35 + flood * 0.45, 1.35, 1.8), 3);
    const channel = hydrology.channel[index] === 1;
    const openWater = hydrology.water[index] === 1 && !channel;
    const wet = number(hydrology.wet[index]);
    if (!channel && !openWater && wet <= 0) return 1;
    if (channel) {
        const effects = waterEffectsAt(x, y);
        if (effects.crossing > 0.15) return 1;
        const season = waterSeasonAt(state.dayOfYear, state.worldOptions?.climate || "temperate");
        if (waterIceCoverAt(hydrology, index, season) > 0.55) return 1.45;
        return 1.6;
    }
    if (openWater) {
        const season = waterSeasonAt(state.dayOfYear, state.worldOptions?.climate || "temperate");
        return waterIceCoverAt(hydrology, index, season) > 0.55 ? 2 : 2.8;
    }
    return wet === 3 ? 1.45 : wet === 2 ? 1.3 : 1.16;
}

// ── seasonal state ───────────────────────────────────────────

export function updateWaterSeason({ force = false } = {}) {
    const model = ensureWater();
    const season = Math.floor((Number(state.dayOfYear) || 0) / 100) % 4;
    const currentYear = Math.max(1, Math.floor(number(state.year, 1)));
    if (!force && model.season.season === season && model.season.year === currentYear) return null;
    // A surge has a bounded sub-year life. The seasonal boundary is the only
    // cadence that advances it, so the render loop never walks the coast.
    advanceStormSurges();
    ensureLakeState(model);
    const previous = model.season.season;
    const curve = waterSeasonAt(state.dayOfYear, state.worldOptions?.climate || "temperate");
    const spillingLakes = balanceLakes(model, curve);
    const iceExtent = clamp01(curve.iceBias * (0.7 + curve.snowCover * 0.4));
    model.season = {
        season, day: Number(state.dayOfYear) || 0, year: currentYear,
        flowFactor: round(curve.flowFactor, 3),
        iceExtent: round(iceExtent, 3),
    };
    model.revision += 1;
    if (state.hydrology) {
        state.hydrology.lakeAppliedSeed = model.seed;
        state.hydrology.lakeAppliedRevision = model.revision;
    }
    derivedCache = null;
    realmCache = null;
    if (previous === 3 && season === 0) {
        addLog("THE ICE BREAKS ON THE RIVERS · SPRING FLOW RISES", "#7fb5bd", "water");
    } else if (previous === 2 && season === 3) {
        addLog("THE FIRST ICE CLOSES THE SHALLOW REACHES", "#a9c9d1", "water");
    } else if (previous >= 0 && previous !== season) {
        const labels = ["THE THAW FEEDS THE STREAMS", "THE SUMMER FLOW FALLS", "AUTUMN RAIN REFILLS THE CHANNELS", "WINTER HOLDS THE WATER"];
        addLog(labels[season], "#6bb5c4", "water");
    }
    return { ...model.season, spillingLakes };
}

// ── annual balance ───────────────────────────────────────────

function regionForEntity(entity) {
    return regionForTile(entity.x, entity.y);
}

function regionCenter(regionId) {
    const tiles = Object.keys(ensureWater().tiles).map(key => key.split(":").map(Number))
        .filter(([x, y]) => regionForTile(x, y).id === regionId);
    if (tiles.length) return { x: tiles[0][0], y: tiles[0][1] };
    const W = Math.max(1, Number(state.worldW) || 1);
    const H = Math.max(1, Number(state.worldH) || 1);
    return { x: Math.floor(W / 2), y: Math.floor(H / 2) };
}

function gatherAnnualSources(model) {
    const sources = {};
    for (const region of Object.values(model.regions)) sources[region.id] = 0;
    const add = (entity, amount) => {
        const region = regionForEntity(entity);
        if (sources[region.id] !== undefined) sources[region.id] += amount;
    };
    for (const entity of state.entities || []) {
        if (!entity || entity.dead) continue;
        if (entity.type === TYPE.GOLDMINE) add(entity, 0.035);
        else if (entity.type === TYPE.QUARRY) add(entity, 0.014);
        else if (entity.type === TYPE.SMITHY) add(entity, 0.018);
        else if (entity.type === TYPE.BREWERY) add(entity, 0.012);
        else if (entity.type === TYPE.MARKET) add(entity, 0.006);
        else if (entity.type === TYPE.VILLAGER) add(entity, 0.00035);
    }
    return sources;
}

// Wetlands hold water above the general table and release it slowly. The
// share is a coarse, strided count of wet ground per province, cached for the
// life of the terrain, so this never becomes a per-year map scan.
function wetlandRechargeShares() {
    const hydrology = state.hydrology;
    const key = [regionGeneration(), hydrology?.counts?.wetlandCells || 0].join("|");
    if (wetlandShareCache?.key === key) return wetlandShareCache.shares;
    const shares = {};
    if (hydrology) {
        const counts = new Map();
        let total = 0;
        for (let y = 0; y < hydrology.height; y += 2) {
            for (let x = 0; x < hydrology.width; x += 2) {
                if (!hydrology.wet[y * hydrology.width + x]) continue;
                const region = regionForTile(x, y);
                counts.set(region.id, (counts.get(region.id) || 0) + 1);
                total += 1;
            }
        }
        if (total > 0) {
            for (const [id, count] of counts) shares[id] = count / total;
        }
    }
    wetlandShareCache = { key, shares };
    return shares;
}

function annualRegions(model, season, sources) {
    const extraction = {};
    for (const region of Object.values(model.regions)) extraction[region.id] = 0;
    for (const [key, record] of Object.entries(model.tiles)) {
        const [x, y] = key.split(":").map(Number);
        const region = regionForTile(x, y);
        for (const [id, work] of Object.entries(record.works || {})) {
            const definition = WATER_WORKS[id];
            if (!definition) continue;
            const use = number(definition.groundwaterUse) * Math.max(1, work.level) * clamp01(work.condition);
            if (use > 0) extraction[region.id] = (extraction[region.id] || 0) + use;
        }
    }
    const chronic = state.environmentalHazards?.chronic || {};
    const droughtLevel = clamp01(number(chronic.droughtLevel));
    const wetlandShares = wetlandRechargeShares();
    const report = [];
    for (const region of Object.values(model.regions)) {
        // The old variation keyed on the region id's length, so every province
        // with a same-length id received the identical recharge roll. Hash the
        // full id; rain, snowmelt, the wet-season flush and local wetlands all
        // contribute to the same table.
        const variation = unit(model.seed, state.year, hashText(region.id), 3);
        const recharge = clamp01(season.rain * (0.62 + variation * 0.5)
            + season.melt * 0.2 + (season.wetFlush || 0) * 0.16
            + number(wetlandShares[region.id], 0) * 0.18);
        const use = number(extraction[region.id]);
        const drain = use * 0.0075 + droughtLevel * 0.035;
        region.recharge = round(recharge, 3);
        region.extraction = round(use, 3);
        // A drought event lingers for a few years instead of being erased by
        // the next ordinary spring; the chronic hazard feeds it again.
        region.drought = round(clamp01(number(region.drought) * 0.55 + droughtLevel * 0.5), 3);
        region.level = round(clamp01(number(region.level, 0.5) + recharge * 0.028 - drain), 0, 1);
        // A real allocation state: demand above the usable share of the table
        // and the year's recharge is a shortage, and the same shortage prices
        // irrigation, wells and fisheries instead of only being a panel number.
        const level = number(region.level, 0.5);
        const available = 0.35 + level * 6 + recharge * 12;
        region.shortage = round(clamp01((use - available * 0.75) / Math.max(1, available * 0.5)), 3);
        // A contamination or bloom shock decays over a few years instead of
        // being erased by the next annual quality formula.
        region.shock = round(clamp01(number(region.shock) * 0.5), 3);
        // Salt and marine intrusion are a separate legacy from pollution: a
        // surge can leave a fresh aquifer brackish for several years even after
        // the visible flood has receded. Both decay only through recharge and
        // the annual balance, never through a per-frame map scan.
        region.salinity = round(clamp01(number(region.salinity) * 0.72), 3);
        region.intrusion = round(clamp01(number(region.intrusion) * 0.66), 3);
        const pollutionSource = number(sources[region.id]);
        region.pollution = round(clamp01(number(region.pollution, 0.04) * 0.94 + pollutionSource * 0.12 - 0.006), 0, 1);
        region.quality = Math.round(clamp(86 - region.pollution * 58 - droughtLevel * 10
            - Math.max(0, 0.35 - level) * 24 - region.shock * 20
            - region.salinity * 24 - region.intrusion * 12, 4, 98));
        region.lastYear = Math.max(1, Math.floor(number(state.year, 1)));
        report.push({ ...region });
    }
    return report;
}

function annualWorks(model, season) {
    let upkeepDue = 0, upkeepPaid = 0;
    let food = 0, quality = 0, extracted = 0;
    const floodPressure = season.floodBias * (0.5 + number(model.season.iceExtent) * 0.2);
    for (const [key, record] of Object.entries(model.tiles)) {
        const [x, y] = key.split(":").map(Number);
        const profile = profileFor(x, y);
        const regionState = model.regions[regionForTile(x, y).id];
        const shortage = number(regionState?.shortage, 0);
        const salinity = number(regionState?.salinity, 0);
        // A coarse but real priority: household supply feels a shortage less
        // than irrigation or the fishery, and a cistern not at all. This is the
        // allocation order the deck describes, kept as a bounded multiplier.
        const shortagePriority = { supply: 0.2, harvest: 0.5, field: 0.6, industry: 0.4, control: 0.25, crossing: 0, repair: 0 };
        for (const [id, work] of Object.entries(record.works || {})) {
            const definition = WATER_WORKS[id];
            if (!definition) continue;
            const cost = number(definition.upkeep) * Math.max(1, work.level);
            upkeepDue += cost;
            let wear = 0.018 + (definition.kind === "control" ? floodPressure * 0.05 : 0)
                + (definition.kind === "crossing" && season.iceBias > 0.3 ? 0.04 : 0)
                + (definition.kind === "supply" ? Math.max(0, 0.4 - number(regionState?.level, 0.5)) * 0.02 : 0);
            if ((Number(state.resources?.gold) || 0) >= cost) {
                addResource("gold", -cost);
                upkeepPaid += cost;
            } else {
                wear += 0.06;
                model.lastResult = { ok: false, action: "upkeep", message: "The treasury could not pay the water works upkeep · condition falls", year: Math.max(1, Math.floor(number(state.year, 1))) };
            }
            work.condition = round(clamp01(number(work.condition, 1) - wear), 3);
            work.lastYear = Math.max(1, Math.floor(number(state.year, 1)));
            if (id === "fishery") {
                const sustainable = work.mode !== "harvest";
                // A depleted or low-flow reach cannot carry a full fishery.
                const capacity = (35 + Math.max(0, number(profile?.fish, 0.3)) * 45 + work.level * 12)
                    * (1 - shortage * (shortagePriority[definition.kind] ?? 0.5))
                    * (1 - salinity * 0.42) * (profile?.frozen ? 0.55 : 1);
                const regen = sustainable ? Math.round(capacity * 0.22) : Math.round(capacity * 0.13);
                const catchSize = Math.min(number(work.stock), Math.round(capacity * (sustainable ? 0.16 : 0.42)));
                work.stock = clamp(Math.round(number(work.stock) + regen - catchSize), 0, Math.round(capacity));
                work.output = catchSize;
                food += Math.max(0, catchSize);
            } else if (id === "reservoir") {
                const inflow = season.flowFactor * (profile?.channel ? 12 : 7);
                const release = work.mode === "release" ? 9 : 3;
                work.storage = clamp(number(work.storage) + inflow - release, 0, 120 + work.level * 60);
                work.output = work.mode === "release" ? Math.round(number(work.storage) * 0.1) : 0;
            } else if (id === "irrigation") {
                // Allocation, not a free yield: a short aquifer delivers less,
                // and a broad reach can feed a larger channel than a brook.
                const reachFactor = clamp(0.75 + number(profile?.channelWidth, 1) * 0.07, 0.75, 1.18);
                work.output = Math.round((profile?.shoreDistance <= 2 ? 3 : 1) * work.level * reachFactor
                    * (work.mode === "thrifty" ? 0.7 : 1) * (1 - shortage * (shortagePriority[definition.kind] ?? 0.5)));
                extracted += number(definition.groundwaterUse) * work.level * (work.mode === "thrifty" ? 0.6 : 1);
            } else if (id === "filter") {
                quality += 0.4 * work.level * clamp01(work.condition);
            } else if (id === "well" || id === "cistern") {
                // A cistern is rain storage and is not rationed by the aquifer.
                const aquifer = clamp01(number(regionState?.level, 0.5));
                work.output = Math.round((id === "well" ? 4 : 2) * work.level * clamp01(work.condition)
                    * (id === "well" ? (1 - shortage * (shortagePriority.supply ?? 0.2))
                        * clamp(0.35 + aquifer * 1.1, 0.35, 1.15) : 1));
                extracted += number(definition.groundwaterUse) * work.level;
            }
        }
        record.lastYear = Math.max(1, Math.floor(number(state.year, 1)));
    }
    return { upkeepDue: round(upkeepDue, 2), upkeepPaid: round(upkeepPaid, 2), food, quality, extracted: round(extracted, 2) };
}

// ── events ───────────────────────────────────────────────────

function isBuilding(entity) {
    if (!entity || entity.dead) return false;
    try { return typeof entity.isBuilding === "function" && entity.isBuilding(); } catch { return false; }
}

function footprintContains(entity, x, y) {
    const base = BUILDING_SIZE[entity.type] || { w: 1, h: 1 };
    const scale = Math.max(0.25, Math.min(6, Number(entity.footprintScale) || 1));
    const halfW = base.w * scale / 2, halfH = base.h * scale / 2;
    const centerX = Number(entity.x) + 0.5, centerY = Number(entity.y) + 0.5;
    return x + 0.5 >= centerX - halfW && x + 0.5 < centerX + halfW
        && y + 0.5 >= centerY - halfH && y + 0.5 < centerY + halfH;
}

function buildingAtTile(x, y) {
    return (state.entities || []).find(entity => isBuilding(entity) && footprintContains(entity, x, y)) || null;
}

function destroyWaterTargetAt(x, y, cause) {
    const tx = Math.floor(number(x)), ty = Math.floor(number(y));
    const building = buildingAtTile(tx, ty);
    if (building && building.type !== TYPE.KEEP && building.type !== TYPE.WONDER) {
        building.dead = true;
        building.destroyedBy = "water-" + cause;
        building.destroyedYear = Math.max(1, Number(state.year) || 1);
        for (const villager of state.entities || []) {
            if (villager.workplace !== building) continue;
            villager.workplace = null;
            if (villager.job === "builder") villager.job = "idle";
        }
        if (state.selectedBuildingId === building.id) state.selectedBuildingId = null;
        state.buildingCollisionVersion = (Number(state.buildingCollisionVersion) || 0) + 1;
        if (state.city) state.city.constructionVersion = (Number(state.city.constructionVersion) || 0) + 1;
        const label = buildingLabel(building.type);
        addLog("FLOODWATER WRECKS " + label.toUpperCase(), "#6bb5c4", "disaster");
        return { kind: "building", label, x: tx, y: ty };
    }
    const road = getRoadAt(tx, ty);
    if (road) {
        const removed = destroyRoad(tx, ty);
        if (removed.ok) {
            addLog("FLOODWATER BREAKS THE ROAD · " + tx + "," + ty, "#6bb5c4", "disaster");
            return { kind: "road", label: "road", x: tx, y: ty };
        }
    }
    return { kind: "none", x: tx, y: ty };
}

function damageFieldsNear(x, y, radius, amount) {
    let damaged = 0;
    for (const entity of state.entities || []) {
        if (!entity || entity.dead || !entity.field) continue;
        if (Math.hypot(Number(entity.x) - x, Number(entity.y) - y) > radius) continue;
        entity.field.fertility = Math.max(1, Number(entity.field.fertility || 1) - amount);
        entity.field.lastReason = "Flood silt and lost topsoil";
        damaged += 1;
    }
    return damaged;
}

// Only fields actually inside the derived flood footprint lose soil. The old
// radius check damaged fields on high ground behind a levee as if the water
// had crossed it.
function damageFieldsInActiveFlood(amount) {
    const hydrology = state.hydrology;
    if (!hydrology?.flood) return 0;
    let damaged = 0;
    for (const entity of state.entities || []) {
        if (!entity || entity.dead || !entity.field) continue;
        const index = hydrologyIndexAt(hydrology, entity.x, entity.y);
        if (index < 0 || hydrology.flood[index] < 40) continue;
        entity.field.fertility = Math.max(1, Number(entity.field.fertility || 1) - amount);
        entity.field.lastReason = "Floodwater stood on the field";
        damaged += 1;
    }
    return damaged;
}

function eventCandidates(model, season) {
    const weather = waterWeatherFactor(state.weather);
    const candidates = [];
    const floodCandidates = [];
    const seen = new Set();
    for (const entity of state.entities || []) {
        if (!entity || entity.dead) continue;
        const isTarget = isBuilding(entity) && entity.type !== TYPE.KEEP && entity.type !== TYPE.WONDER;
        if (!isTarget) continue;
        const x = Math.floor(Number(entity.x)), y = Math.floor(Number(entity.y));
        const key = x + ":" + y;
        if (seen.has(key)) continue;
        seen.add(key);
        const profile = profileFor(x, y);
        if (!profile) continue;
        const risk = (profile.floodRisk + (profile.floodplain ? 0.12 : 0) + (profile.shoreDistance <= 2 ? 0.08 : 0)) * weather.flood;
        if (risk > 0.28) floodCandidates.push({ x, y, risk, profile, entity });
        if (floodCandidates.length >= 32) break;
    }
    const hydrology = ensureHydrology();
    if (hydrology) {
        for (const river of hydrology.rivers.slice(0, 8)) {
            const x = river.outlet.x, y = river.outlet.y;
            const profile = profileFor(x, y);
            if (profile) floodCandidates.push({ x, y, risk: profile.floodRisk + 0.18, profile, entity: null });
        }
        for (const lake of hydrology.lakes.slice(0, 6)) {
            const profile = profileFor(lake.centre.x, lake.centre.y);
            if (profile) floodCandidates.push({ x: lake.centre.x, y: lake.centre.y, risk: profile.floodRisk + 0.08, profile, entity: null });
        }
    }
    floodCandidates.sort((a, b) => b.risk - a.risk);
    const flood = floodCandidates[0];
    if (flood && flood.risk > 0.3) {
        candidates.push({
            kind: "flood", x: flood.x, y: flood.y,
            score: flood.risk + (flood.entity ? 0.1 : 0),
            profile: flood.profile,
        });
        // A saturated catchment under storm rain produces a flash flood, not
        // a slow bank overflow. The same candidate supplies both; the chosen
        // kind depends on the weather and the season.
        if (weather.flood > 1.2 || season.rain > 0.72) {
            candidates.push({
                kind: "flashFlood", x: flood.x, y: flood.y,
                score: flood.risk + 0.18, profile: flood.profile,
            });
        }
    }
    // Warm, nutrient-rich, slow lake water can bloom. The candidate is a real
    // lake centre, so a filter or wetland upstream is a meaningful defence.
    if (hydrology) {
        for (const lake of hydrology.lakes.slice(0, 6)) {
            const profile = profileFor(lake.centre.x, lake.centre.y);
            if (!profile) continue;
            const bloom = clamp01(season.warmth * 0.45 + number(profile.nutrients) * 0.45
                - number(profile.flowFactor, 1) * 0.2 + (1 - number(season.flowFactor, 1)) * 0.15);
            if (bloom > 0.5) candidates.push({
                kind: "algalBloom", x: lake.centre.x, y: lake.centre.y,
                score: bloom, profile,
            });
        }
    }
    // Spring failure is an aquifer condition: heavy extraction in a low
    // province can silence a source even after the drought has passed.
    for (const region of Object.values(model.regions)) {
        const stress = clamp01(number(region.extraction) / 8 + (1 - number(region.level, 0.5)) * 0.4
            + number(region.drought) * 0.3);
        if (stress < 0.5) continue;
        const centre = regionCenter(region.id);
        candidates.push({
            kind: "springFailure", x: centre.x, y: centre.y,
            score: stress, profile: profileFor(centre.x, centre.y),
        });
    }
    // Drought is a province condition, not a tile roll.
    let dryRegion = null;
    for (const region of Object.values(model.regions)) {
        const dry = clamp01(season.droughtBias * 0.6 + (1 - number(region.level, 0.5)) * 0.5 + number(region.drought) * 0.4);
        if (!dryRegion || dry > dryRegion.score) dryRegion = { region, score: dry };
    }
    if (dryRegion && dryRegion.score > 0.34) {
        const centre = regionCenter(dryRegion.region.id);
        candidates.push({ kind: "drought", x: centre.x, y: centre.y, score: dryRegion.score, profile: profileFor(centre.x, centre.y) });
    }
    // Contamination follows the most polluted worked province.
    let dirtyRegion = null;
    for (const region of Object.values(model.regions)) {
        const dirty = clamp01(number(region.pollution) * 1.4 + (number(region.quality) < 55 ? 0.2 : 0));
        if (!dirtyRegion || dirty > dirtyRegion.score) dirtyRegion = { region, score: dirty };
    }
    if (dirtyRegion && dirtyRegion.score > 0.32) {
        const centre = regionCenter(dirtyRegion.region.id);
        candidates.push({ kind: "contamination", x: centre.x, y: centre.y, score: dirtyRegion.score, profile: profileFor(centre.x, centre.y) });
    }
    // Ice jam at a real crossing in a cold season.
    const coldClimate = ["snow", "northern", "taiga", "tundra", "mountain"].includes(state.worldOptions?.climate || "temperate");
    if (coldClimate && (season.iceBias > 0.35 || model.season.season === 0)) {
        for (const [key, record] of Object.entries(model.tiles)) {
            if (!record.works?.bridge && !record.works?.ferry && !record.works?.levee) continue;
            const [x, y] = key.split(":").map(Number);
            candidates.push({
                kind: "iceJam", x, y, score: clamp01(season.iceBias + 0.2), profile: profileFor(x, y),
            });
            break;
        }
    }
    // Bank erosion where a fast channel runs beside worked ground.
    if (hydrology) {
        for (const river of hydrology.rivers.slice(0, 8)) {
            for (let step = 0; step < river.length && step < 3; step++) {
                const x = river.outlet.x + (step % 3) - 1;
                const y = river.outlet.y - Math.floor(step / 3);
                const profile = profileFor(x, y);
                if (profile && profile.erosionRisk > 0.45) {
                    candidates.push({ kind: "bankErosion", x, y, score: profile.erosionRisk, profile });
                    break;
                }
            }
        }
    }
    return candidates.sort((a, b) => b.score - a.score);
}

function applyWaterEvent(model, candidate, severity, season) {
    const definition = WATER_EVENTS[candidate.kind] || WATER_EVENTS.flood;
    const x = Math.floor(candidate.x), y = Math.floor(candidate.y);
    let effect = "";
    let damage = null;
    let floodFieldLoss = 0;
    if (candidate.kind === "flood" || candidate.kind === "flashFlood") {
        damage = destroyWaterTargetAt(x, y, candidate.kind);
        floodFieldLoss = 2 + Math.round(severity * 3);
        const foodLoss = Math.min(Number(state.resources?.food) || 0, 1 + Math.round(severity * 2));
        if (foodLoss > 0) addResource("food", -foodLoss);
        effect = (damage.kind === "none" ? "The water crossed the bank without a structure in its path" : "A " + damage.kind + " was lost")
            + (foodLoss ? " · food -" + foodLoss : "");
    } else if (candidate.kind === "drought") {
        const region = regionForTile(x, y);
        const stateRegion = regionStateFor(model, region);
        stateRegion.level = round(clamp01(number(stateRegion.level, 0.5) - (0.08 + severity * 0.08)), 0, 1);
        stateRegion.drought = round(clamp01(number(stateRegion.drought) + 0.35), 0, 1);
        const fields = damageFieldsNear(x, y, 6, 3 + Math.round(severity * 3));
        const foodLoss = Math.min(Number(state.resources?.food) || 0, 2 + Math.round(severity * 3));
        if (foodLoss > 0) addResource("food", -foodLoss);
        effect = region.label + " groundwater fell · " + fields + " field(s) parched · food -" + foodLoss;
    } else if (candidate.kind === "contamination" || candidate.kind === "algalBloom") {
        const region = regionForTile(x, y);
        const stateRegion = regionStateFor(model, region);
        stateRegion.pollution = round(clamp01(number(stateRegion.pollution) + 0.16 + severity * 0.08), 0, 1);
        // A shock is persisted and decays; writing only region.quality here
        // used to be erased by the very next annual quality formula.
        stateRegion.shock = round(clamp01(number(stateRegion.shock) + 0.45 + severity * 0.25), 0, 1);
        const projected = Math.max(4, Math.round(number(stateRegion.quality, 80) - 8 - severity * 6));
        // Set the immediate grade and keep the shock for the annual formula;
        // the old code set only the grade, which the next pass overwrote.
        stateRegion.quality = projected;
        model.qualityAlert = clamp(model.qualityAlert + 1, 0, 10);
        effect = region.label + " water quality fell to " + projected + " · filters and upstream care matter";
    } else if (candidate.kind === "iceJam") {
        damage = destroyWaterTargetAt(x, y, "ice");
        for (const record of Object.values(model.tiles)) {
            for (const [id, work] of Object.entries(record.works || {})) {
                if (id === "bridge" || id === "ferry") work.condition = round(clamp01(number(work.condition, 1) - 0.2 - severity * 0.15), 3);
            }
        }
        effect = "Ice piled against the crossing · " + (damage.kind === "none" ? "no structure lost" : damage.kind + " damaged");
    } else if (candidate.kind === "bankErosion") {
        const fields = damageFieldsNear(x, y, 3, 2);
        effect = "The bank gave way · " + fields + " field(s) lost soil";
    } else if (candidate.kind === "springFailure") {
        const region = regionForTile(x, y);
        const stateRegion = regionStateFor(model, region);
        stateRegion.level = round(clamp01(number(stateRegion.level, 0.5) - 0.1), 0, 1);
        effect = "A spring fell silent · " + region.label + " aquifer is overused";
    }
    const event = {
        id: definition.id + ":" + state.year + ":" + x + ":" + y,
        // Store the catalogue id (hyphenated), not the internal candidate key.
        // A save round-trip must reproduce the exact ledger.
        kind: definition.id, year: Math.max(1, Math.floor(number(state.year, 1))), x, y,
        label: definition.label, note: definition.noteDe, severity: round(severity, 3),
        active: true, resolvedYear: 0,
        repairCost: { gold: 3 + Math.round(severity * 6), wood: 2 + Math.round(severity * 4), stone: candidate.kind === "flood" ? 2 : 0 },
        effect,
    };
    model.events.push(event);
    if (model.events.length > WATER_LIMITS.events) model.events = model.events.slice(-WATER_LIMITS.events);
    model.lastEventYear = event.year;
    if (floodFieldLoss > 0) {
        // Build the footprint now, while the event is in the ledger, then apply
        // the real field loss where the water actually stands.
        derivedCache = null;
        rebuildDerived(model);
        const drowned = damageFieldsInActiveFlood(floodFieldLoss);
        if (drowned > 0) {
            effect += " · " + drowned + " field(s) drowned across the flood";
            event.effect = effect;
        }
        const worksDamaged = damageWaterWorksInFootprint(model, state.hydrology, state.hydrology?.flood,
            0.035 + severity * 0.04, definition.id);
        if (worksDamaged > 0) {
            effect += " · " + worksDamaged + " water work(s) damaged";
            event.effect = effect;
        }
    }
    discover(model, "events", event.kind, definition.label);
    addLog(definition.label.toUpperCase() + " · " + effect, "#6bb5c4", "disaster");
    try {
        appendTimelineEvent(state.eventTimeline, {
            tick: state.tick || 0,
            year: event.year,
            day: Math.max(1, Math.min(365, Math.floor(number(state.dayOfYear, 1)) || 1)),
            category: "DISASTER",
            severity: severity >= 0.7 ? 3 : severity >= 0.45 ? 2 : 1,
            title: definition.label.toUpperCase(),
            text: effect,
            location: x + ", " + y,
            source: "water",
            templateId: "water-" + event.kind,
        });
    } catch { /* optional timeline */ }
    return event;
}

function annualEvents(model, season) {
    // At most one water event a year, and not every year. The roll reads the
    // same deterministic seed/year pair on every replay.
    if (unit(model.seed, state.year, 0, 0x57415452) > 0.72) return null;
    const candidates = eventCandidates(model, season);
    if (!candidates.length) return null;
    const best = candidates[0];
    if (best.score < 0.45) return null;
    const severity = clamp(0.32 + best.score * 0.6 + unit(model.seed, state.year, best.x + best.y, 17) * 0.12, 0.3, 1);
    return applyWaterEvent(model, best, severity, season);
}

export function updateWater({ force = false } = {}) {
    const model = ensureWater();
    advanceStormSurges();
    ensureLakeState(model);
    const season = waterSeasonAt(state.dayOfYear, state.worldOptions?.climate || "temperate");
    updateWaterSeason({ force: force || model.season.season !== season.season });
    const sources = gatherAnnualSources(model);
    const regions = annualRegions(model, season, sources);
    const works = annualWorks(model, season);
    if (works.food > 0 && model.lastFoodYear !== state.year) {
        model.lastFoodYear = Math.max(1, Math.floor(number(state.year, 1)));
        // The fishery catch is food in the same royal store every other food
        // producer uses, booked once per year with an idempotent key.
        addResource("food", works.food);
        recordResourceMovement("food", works.food, "water-fishery", {
            to: { kind: "realm", id: "royal-stores" },
            key: "water:fishery:" + state.year,
        });
    }
    const event = annualEvents(model, season);
    for (const entry of model.events) {
        if (entry.active && state.year - entry.year >= 3) {
            entry.active = false;
            entry.resolvedYear = Math.max(1, Math.floor(number(state.year, 1)));
        }
    }
    // Move the ledger revision and year before the snapshot so the one derived
    // build inside waterRealmSnapshot() is already keyed to the settled state.
    // The old code built the same flood/pollution lattice twice per annual pass.
    model.year = Math.max(1, Math.floor(number(state.year, 1)));
    model.revision += 1;
    if (state.hydrology) {
        state.hydrology.lakeAppliedSeed = model.seed;
        state.hydrology.lakeAppliedRevision = model.revision;
    }
    const snapshot = waterRealmSnapshot();
    model.stats = { ...emptyStats(), ...snapshot.works };
    model.stats.irrigatedArea = snapshot.irrigationArea;
    model.stats.protectedArea = Math.round(snapshot.floodProtection * 100);
    model.stats.drinkingCoverage = snapshot.drinkingCoverage;
    model.stats.navigation = snapshot.navigation;
    model.stats.floodProtection = snapshot.floodProtection;
    model.stats.quality = snapshot.quality;
    model.stats.groundwaterStress = snapshot.groundwaterStress;
    model.stats.fisheryStock = snapshot.fisheryStock;
    model.stats.reservoirStorage = snapshot.reservoirStorage;
    model.stats.population = snapshot.population;
    model.stats.foodOutput = works.food;
    model.stats.iceExtent = snapshot.iceExtent;
    model.stats.wetlandHealth = snapshot.wetlandHealth;
    model.stats.surgeCells = snapshot.flood.surgeCells || 0;
    model.stats.surgeMax = snapshot.flood.surgeMax || 0;
    model.stats.salinity = snapshot.salinity;
    pushHistory(model, {
        action: "survey", year: state.year,
        x: event?.x ?? Math.floor((Number(state.worldW) || 1) / 2),
        y: event?.y ?? Math.floor((Number(state.worldH) || 1) / 2),
        label: "Annual water balance",
        note: "quality " + snapshot.quality + " · groundwater stress " + Math.round(snapshot.groundwaterStress * 100) + "%"
            + (event ? " · " + event.label : ""),
    });
    const flood = waterFloodExtent();
    return {
        regions, works, event,
        quality: snapshot.quality,
        groundwaterStress: snapshot.groundwaterStress,
        shortage: snapshot.shortage,
        flood,
        navigation: snapshot.navigation,
        drinkingCoverage: snapshot.drinkingCoverage,
        floodProtection: snapshot.floodProtection,
    };
}

// ── persistence ──────────────────────────────────────────────

export function serializeWater() {
    const model = ensureWater();
    // Materialize the independent lake ledger at save time even if no season
    // has run yet. A save taken on day one still restores the same levels.
    ensureLakeState(model);
    return {
        version: WATER_VERSION,
        seed: model.seed,
        year: model.year,
        revision: model.revision,
        tiles: Object.fromEntries(Object.entries(model.tiles).map(([key, tile]) => [key, {
            works: Object.fromEntries(Object.entries(tile.works || {}).map(([id, work]) => [id, { ...work }])),
            drained: Boolean(tile.drained), restored: Boolean(tile.restored), lastYear: tile.lastYear,
        }])),
        regions: Object.fromEntries(Object.entries(model.regions).map(([id, region]) => [id, { ...region }])),
        lakes: Object.fromEntries(Object.entries(model.lakes || {}).map(([id, lake]) => [id, {
            level: lake.level, salinity: lake.salinity, pollution: lake.pollution,
            spill: lake.spill, closed: lake.closed, lastYear: lake.lastYear,
        }])),
        season: { ...model.season },
        // Serialize every event through the same normalizer the load path uses.
        // Older event creators did not write the optional surge record; without
        // this an exact save/load round-trip would grow those fields only after
        // loading and fail the canonical save test.
        events: model.events.map(entry => {
            const normalized = normalizeEvent(entry);
            return { ...normalized, repairCost: { ...normalized.repairCost } };
        }),
        history: model.history.map(entry => ({ ...entry })),
        discoveries: model.discoveries.map(entry => ({ ...entry })),
        compendium: Object.fromEntries(Object.entries(model.compendium).map(([kind, entries]) => [kind, entries.map(entry => ({ ...entry }))])),
        stats: { ...model.stats },
        lastResult: model.lastResult ? { ...model.lastResult } : null,
        qualityAlert: model.qualityAlert,
        lastEventYear: model.lastEventYear,
    };
}

export function restoreWater(snapshot) {
    state.water = normalizeWater(snapshot);
    if (state.hydrology) {
        state.hydrology.lakeAppliedSeed = null;
        state.hydrology.lakeAppliedRevision = -1;
    }
    derivedCache = null;
    realmCache = null;
    regionTileCache.clear();
    regionCacheGeneration = "";
    wetlandShareCache = null;
    // A loaded save can carry an active flood. Prime the derived footprint so
    // the map and the survey agree before the first annual pass runs.
    if (state.hydrology) {
        try { rebuildDerived(state.water); } catch { /* a fixture may lack terrain */ }
    }
    return Object.keys(state.water.tiles).length;
}

export function validateWaterSnapshot(snapshot) {
    if (!snapshot || typeof snapshot !== "object" || Array.isArray(snapshot)) throw new Error("Water snapshot must be an object");
    // v1 is the pre-surge ledger. It is accepted and upgraded by normalizeWater
    // so an old in-flight save keeps every tile, region, lake and event.
    if (snapshot.version !== WATER_VERSION && snapshot.version !== 1) throw new Error("Unsupported water snapshot version");
    if (!snapshot.tiles || typeof snapshot.tiles !== "object" || Array.isArray(snapshot.tiles)) throw new Error("Water tiles must be an object");
    const keys = Object.keys(snapshot.tiles);
    if (keys.length > TILE_LIMIT) throw new Error("Water tiles exceed the ledger limit");
    for (const [key, tile] of Object.entries(snapshot.tiles)) {
        if (!validKey(key)) throw new Error("Invalid water tile key");
        if (!tile || typeof tile !== "object" || Array.isArray(tile)) throw new Error("Invalid water tile record");
        if (tile.works !== undefined) {
            if (!tile.works || typeof tile.works !== "object" || Array.isArray(tile.works)) throw new Error("Invalid water works");
            if (Object.keys(tile.works).length > WATER_LIMITS.worksPerTile) throw new Error("Too many water works on one tile");
            for (const id of Object.keys(tile.works)) {
                if (!WATER_WORKS[id]) throw new Error("Unknown water work " + id);
            }
        }
    }
    if (snapshot.events !== undefined && (!Array.isArray(snapshot.events) || snapshot.events.length > WATER_LIMITS.events)) {
        throw new Error("Invalid water event ledger");
    }
    if (snapshot.regions !== undefined && (!snapshot.regions || typeof snapshot.regions !== "object" || Array.isArray(snapshot.regions))) {
        throw new Error("Invalid water province ledger");
    }
    if (snapshot.season !== undefined && (!snapshot.season || typeof snapshot.season !== "object" || Array.isArray(snapshot.season))) {
        throw new Error("Invalid water season record");
    }
    if (snapshot.lakes !== undefined) {
        if (!snapshot.lakes || typeof snapshot.lakes !== "object" || Array.isArray(snapshot.lakes)) throw new Error("Invalid lake ledger");
        if (Object.keys(snapshot.lakes).length > WATER_LIMITS.lakes) throw new Error("Lake ledger exceeds the limit");
        for (const [id, lake] of Object.entries(snapshot.lakes)) {
            if (!/^\d+$/.test(id) || Number(id) >= WATER_LIMITS.lakes) throw new Error("Invalid lake id");
            if (!lake || typeof lake !== "object" || Array.isArray(lake)) throw new Error("Invalid lake record");
            for (const field of ["level", "salinity", "pollution", "spill"]) {
                if (lake[field] !== undefined && (!Number.isFinite(Number(lake[field])) || Number(lake[field]) < 0 || Number(lake[field]) > 1)) {
                    throw new Error("Invalid lake " + field);
                }
            }
        }
    }
    return true;
}

// ── panel helpers ────────────────────────────────────────────

export function waterCompendium() {
    const model = ensureWater();
    const compendium = model.compendium;
    const counts = {};
    let total = 0;
    for (const kind of COMPENDIUM_KINDS) {
        counts[kind] = compendium[kind]?.length || 0;
        total += counts[kind];
    }
    return { entries: compendium, counts, total, kinds: COMPENDIUM_KINDS };
}

export function waterWorkList() {
    const model = ensureWater();
    const works = [];
    for (const [key, record] of Object.entries(model.tiles)) {
        const [x, y] = key.split(":").map(Number);
        for (const [id, work] of Object.entries(record.works || {})) {
            works.push({ x, y, id, label: WATER_WORKS[id]?.label || id, ...work });
        }
    }
    return works.sort((a, b) => a.y - b.y || a.x - b.x);
}

export function waterRegionList() {
    ensureWater();
    return Object.values(state.water.regions).map(region => ({ ...region }));
}

export function waterEventList({ active = null } = {}) {
    const model = ensureWater();
    return model.events
        .filter(entry => active === null || entry.active === active)
        .map(entry => ({ ...entry, definition: eventDefinition(entry.kind) }))
        .sort((a, b) => b.year - a.year || b.x - a.x);
}

export function waterNetworkSnapshot() {
    const hydrology = ensureLakeState();
    if (!hydrology) {
        return { rivers: [], lakes: [], springs: [], waterfalls: [], counts: { rivers: 0, lakes: 0, springs: 0, waterfalls: 0 } };
    }
    return {
        rivers: hydrology.rivers.map(river => ({ ...river, outlet: { ...river.outlet } })),
        lakes: hydrology.lakes.map(lake => ({ ...lake, centre: { ...lake.centre }, outlet: lake.outlet ? { ...lake.outlet } : null })),
        springs: hydrology.springs.map(spring => ({ ...spring })),
        waterfalls: hydrology.waterfalls.map(fall => ({ ...fall })),
        counts: { ...hydrology.counts },
    };
}

export function waterPulse() {
    const model = ensureWater();
    const snapshot = waterRealmSnapshot();
    return {
        version: model.version,
        works: waterWorkList().length,
        tiles: Object.keys(model.tiles).length,
        events: model.events.filter(entry => entry.active).length,
        quality: snapshot.quality,
        drinkingCoverage: snapshot.drinkingCoverage,
        navigation: snapshot.navigation,
        groundwaterStress: snapshot.groundwaterStress,
        floodProtection: snapshot.floodProtection,
        revision: model.revision,
        requirements: WATER_REQUIREMENTS.length,
    };
}
