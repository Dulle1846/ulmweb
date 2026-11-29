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
import { destroyRoad, getRoadAt } from "./roads.js";
import { buildingLabel } from "./city-config.js";
import { getTerrainSampleAt } from "./resource-geography.js";
import { GEOLOGY_REGIONS, geologyRegionFor } from "../world/geology.js";
import {
    WATER_EVENTS, WATER_EVENT_IDS, WATER_GOODS, WATER_LIMITS, WATER_REQUIREMENTS,
    WATER_TYPES, WATER_VERSION, WATER_WORKS, WATER_WORK_IDS, buildHydrology,
    hydrologyIndexAt, hydrologyProfileAt, waterQualityGrade, waterSeasonAt,
    waterWeatherFactor,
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
});

function tileKey(x, y) { return Math.floor(number(x)) + ":" + Math.floor(number(y)); }
function validKey(key) { return /^-?\d+:-?\d+$/.test(String(key)); }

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
        iceExtent: 0, wetlandHealth: 0,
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
}

export function resetHydrology() {
    state.hydrology = null;
    derivedCache = null;
    realmCache = null;
}

export function ensureHydrology() {
    const current = state.hydrology;
    if (current
        && current.version === 1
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

// ── terrain context and region ────────────────────────────────

function terrainAt(x, y) {
    try { return getTerrainSampleAt(x, y); } catch { return { height: 0, moisture: 0.5, temperature: 0.55 }; }
}

function regionForTile(x, y) {
    const terrain = terrainAt(x, y);
    return geologyRegionFor({
        x, y,
        seed: Math.max(1, Math.floor(number(state.worldSeed, 1))),
        climate: state.worldOptions?.climate || "temperate",
        height: terrain.height,
        sea: Number(state.seaLevel) || 0.33,
        moisture: terrain.moisture,
        temperature: terrain.temperature,
    });
}

function regionStateFor(model, region) {
    if (!model.regions[region.id]) {
        const normalized = normalizeRegions({}, model.seed);
        model.regions[region.id] = normalized[region.id] || {
            id: region.id, label: region.label, level: 0.55, base: 0.55,
            pollution: 0.04, quality: 84, recharge: 0, extraction: 0, drought: 0, lastYear: 0,
        };
    }
    return model.regions[region.id];
}

function profileFor(x, y) {
    const hydrology = ensureHydrology();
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
    const drainage = effects?.drainage || 0;
    const restoration = effects?.restoration || 0;
    const pollution = pollutionAt(null, regionState);
    const drought = number(regionState?.drought, 0);
    const score = Math.round(clamp(
        profile.qualityBase
        - pollution * 42
        - drought * 10
        + filter * 11
        + restoration * 5
        - (tile?.drained ? 4 : 0)
        + (profile.spring ? 5 : 0)
        - Math.max(0, (profile.water ? 0 : 0)),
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
    };
}

// ── derived effect lattice ───────────────────────────────────

let derivedCache = null;

function emptyEffectVector() { return new Float32Array(EFFECT_KEYS.length); }

function effectIndex(key) { return EFFECT_KEYS.indexOf(key); }

function rebuildDerived(model) {
    const key = String(model.revision) + "|" + String(state.worldSeed) + "|" + String(model.year);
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
    derivedCache = { key, tiles, revision: model.revision };
    return derivedCache;
}

function effectsForModel(model, x, y) {
    const derived = rebuildDerived(model);
    const vector = derived.tiles.get(Math.floor(number(x)) + ":" + Math.floor(number(y)));
    const effects = {};
    for (let index = 0; index < EFFECT_KEYS.length; index++) effects[EFFECT_KEYS[index]] = vector ? vector[index] : 0;
    return effects;
}

export function waterEffectsAt(x, y) {
    const model = ensureWater();
    return effectsForModel(model, x, y);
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
    const profile = profileFor(x, y) || hydrologyProfileAt(null, x, y, {});
    const region = regionForTile(x, y);
    const regionState = regionStateFor(model, region);
    const tile = model.tiles[tileKey(x, y)] || null;
    const effects = effectsForModel(model, x, y);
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
    if (!charge(event.repairCost)) return applyResult(model, { ok: false, action: "event", message: "The treasury cannot pay for the recovery work" });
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
    return clamp01(0.12 + navigable * 0.035 + works.bridges * 0.015 + works.ferries * 0.02 + ports * 0.06
        - (1 - season.flowFactor) * 0.06 - number(model.season.iceExtent) * 0.22);
}

export function waterRealmSnapshot() {
    const model = ensureWater();
    const key = String(model.revision) + "|" + state.year + "|" + state.seasonIndex + "|" + Math.floor((Number(state.tick) || 0) / 100);
    if (realmCache?.key === key) return realmCache.snapshot;
    const works = worksInventory(model);
    const population = residentCount();
    const wells = works.wells + works.cisterns * 0.55 + countBuildings(TYPE.WELL) * 0.8 + countBuildings(TYPE.BATHHOUSE) * 0.2;
    const drinkingCoverage = population > 0 ? clamp01((wells * 7) / population) : 0;
    const quality = regionWeightedQuality(model);
    let groundwaterStress = 0, drought = 0;
    for (const region of Object.values(model.regions)) {
        groundwaterStress = Math.max(groundwaterStress, clamp01(number(region.extraction) / 8));
        drought = Math.max(drought, clamp01(number(region.drought)));
    }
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
        irrigationArea, floodProtection: round(floodProtection, 3), navigation: round(navigation, 3),
        fisheryStock, reservoirStorage, foodOutput,
        iceExtent: round(clamp01(model.season.iceExtent), 3),
        wetlandHealth: round(clamp01(works.restorations * 0.12 + works.drainage * -0.02 + 0.48), 3),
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
    return round(clamp(1 + effects.industry * 0.05 + flowPower * 0.025, 1, 1.12), 3);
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
    const curve = waterSeasonAt(state.dayOfYear, state.worldOptions?.climate || "temperate");
    const irrigation = clamp01(effects.irrigation * 0.32);
    const drainage = clamp01(effects.drainage * 0.22);
    const waterAccess = shore <= 2 ? 0.055 : 0;
    const floodRisk = (wet === 1 ? 0.42 : wet ? 0.3 : shore <= 2 ? 0.26 : 0) + curve.floodBias * 0.2;
    const factor = 1 + irrigation * 0.16 + drainage * 0.05 + waterAccess
        - floodRisk * 0.08 * weather.flood * (1 - clamp01(effects.levee * 0.4))
        - drought * 0.06 * (1 - irrigation * 0.8) + (level - 0.5) * 0.04
        + (weather.flow - 1) * 0.015 - slope * 0.01;
    return round(clamp(factor, 0.82, 1.18), 3);
}

export function waterSettlementScoreAt(x, y) {
    const profile = profileFor(x, y);
    if (!profile) return 0;
    const effects = waterEffectsAt(x, y);
    const water = profile.water ? 0 : profile.shoreDistance <= 1 ? 0.16 : profile.shoreDistance <= 3 ? 0.1 : profile.spring ? 0.12 : 0;
    const risk = profile.floodRisk * (1 - clamp01(effects.levee * 0.5 + effects.reservoir * 0.3));
    return round(clamp(water - risk * 0.2 + effects.supply * 0.02, -0.2, 0.24), 3);
}

export function waterCombatFactorAt(x, y) {
    const effects = waterEffectsAt(x, y);
    const hydrology = state.hydrology;
    const index = hydrology ? hydrologyIndexAt(hydrology, x, y) : -1;
    if (index < 0) return 1;
    if (effects.crossing > 0.15) return 1;
    const curve = waterSeasonAt(state.dayOfYear, state.worldOptions?.climate || "temperate");
    const frozen = curve.snowCover > 0.55 && number(hydrology.temperature[index]) < 0.28;
    if (hydrology.channel[index]) return frozen ? 0.82 : 0.62;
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
    if (effects.crossing > 0.15) return "bridge";
    const curve = waterSeasonAt(state.dayOfYear, state.worldOptions?.climate || "temperate");
    if (curve.snowCover > 0.55 && number(hydrology.temperature[index]) < 0.28 && hydrology.channel[index]) return "ice";
    if (hydrology.channel[index]) return "ford";
    return "dry";
}

// ── seasonal state ───────────────────────────────────────────

export function updateWaterSeason({ force = false } = {}) {
    const model = ensureWater();
    const season = Math.floor((Number(state.dayOfYear) || 0) / 100) % 4;
    const currentYear = Math.max(1, Math.floor(number(state.year, 1)));
    if (!force && model.season.season === season && model.season.year === currentYear) return null;
    const previous = model.season.season;
    const curve = waterSeasonAt(state.dayOfYear, state.worldOptions?.climate || "temperate");
    const iceExtent = clamp01(curve.iceBias * (0.7 + curve.snowCover * 0.4));
    model.season = {
        season, day: Number(state.dayOfYear) || 0, year: currentYear,
        flowFactor: round(curve.flowFactor, 3),
        iceExtent: round(iceExtent, 3),
    };
    model.revision += 1;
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
    return { ...model.season };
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
    const report = [];
    for (const region of Object.values(model.regions)) {
        const recharge = clamp01(season.rain * (0.7 + unit(model.seed, state.year, region.id.length, 3) * 0.6));
        const use = number(extraction[region.id]);
        const drain = use * 0.0075 + droughtLevel * 0.035;
        region.recharge = round(recharge, 3);
        region.extraction = round(use, 3);
        // A drought event lingers for a few years instead of being erased by
        // the next ordinary spring; the chronic hazard feeds it again.
        region.drought = round(clamp01(number(region.drought) * 0.55 + droughtLevel * 0.5), 3);
        region.level = round(clamp01(number(region.level, 0.5) + recharge * 0.028 - drain), 0, 1);
        const pollutionSource = number(sources[region.id]);
        region.pollution = round(clamp01(number(region.pollution, 0.04) * 0.94 + pollutionSource * 0.12 - 0.006), 0, 1);
        region.quality = Math.round(clamp(86 - region.pollution * 58 - droughtLevel * 10 - Math.max(0, 0.35 - region.level) * 24, 4, 98));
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
        for (const [id, work] of Object.entries(record.works || {})) {
            const definition = WATER_WORKS[id];
            if (!definition) continue;
            const cost = number(definition.upkeep) * Math.max(1, work.level);
            upkeepDue += cost;
            let wear = 0.018 + (definition.kind === "control" ? floodPressure * 0.05 : 0)
                + (definition.kind === "crossing" && season.iceBias > 0.3 ? 0.04 : 0)
                + (definition.kind === "supply" ? Math.max(0, 0.4 - number(model.regions[regionForTile(x, y).id]?.level, 0.5)) * 0.02 : 0);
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
                const capacity = 35 + Math.max(0, number(profile?.fish, 0.3)) * 45 + work.level * 12;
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
                work.output = Math.round((profile?.shoreDistance <= 2 ? 3 : 1) * work.level * (work.mode === "thrifty" ? 0.7 : 1));
                extracted += number(definition.groundwaterUse) * work.level * (work.mode === "thrifty" ? 0.6 : 1);
            } else if (id === "filter") {
                quality += 0.4 * work.level * clamp01(work.condition);
            } else if (id === "well" || id === "cistern") {
                work.output = Math.round((id === "well" ? 4 : 2) * work.level * clamp01(work.condition));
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
    if (candidate.kind === "flood" || candidate.kind === "flashFlood") {
        damage = destroyWaterTargetAt(x, y, candidate.kind);
        const fields = damageFieldsNear(x, y, 4, 2 + Math.round(severity * 3));
        const foodLoss = Math.min(Number(state.resources?.food) || 0, 1 + Math.round(severity * 2));
        if (foodLoss > 0) addResource("food", -foodLoss);
        effect = (damage.kind === "none" ? "The water crossed the bank without a structure in its path" : "A " + damage.kind + " was lost")
            + (fields ? " · " + fields + " field(s) lost topsoil" : "") + (foodLoss ? " · food -" + foodLoss : "");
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
        stateRegion.quality = Math.max(4, Math.round(number(stateRegion.quality, 80) - 8 - severity * 6));
        model.qualityAlert = clamp(model.qualityAlert + 1, 0, 10);
        effect = region.label + " water quality fell to " + stateRegion.quality + " · filters and upstream care matter";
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
    model.year = Math.max(1, Math.floor(number(state.year, 1)));
    pushHistory(model, {
        action: "survey", year: state.year,
        x: event?.x ?? Math.floor((Number(state.worldW) || 1) / 2),
        y: event?.y ?? Math.floor((Number(state.worldH) || 1) / 2),
        label: "Annual water balance",
        note: "quality " + snapshot.quality + " · groundwater stress " + Math.round(snapshot.groundwaterStress * 100) + "%"
            + (event ? " · " + event.label : ""),
    });
    model.revision += 1;
    derivedCache = null;
    realmCache = null;
    return {
        regions, works, event,
        quality: snapshot.quality,
        groundwaterStress: snapshot.groundwaterStress,
        navigation: snapshot.navigation,
        drinkingCoverage: snapshot.drinkingCoverage,
        floodProtection: snapshot.floodProtection,
    };
}

// ── persistence ──────────────────────────────────────────────

export function serializeWater() {
    const model = ensureWater();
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
        season: { ...model.season },
        events: model.events.map(entry => ({ ...entry, repairCost: { ...entry.repairCost } })),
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
    derivedCache = null;
    realmCache = null;
    return Object.keys(state.water.tiles).length;
}

export function validateWaterSnapshot(snapshot) {
    if (!snapshot || typeof snapshot !== "object" || Array.isArray(snapshot)) throw new Error("Water snapshot must be an object");
    if (snapshot.version !== WATER_VERSION) throw new Error("Unsupported water snapshot version");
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
    const hydrology = ensureHydrology();
    if (!hydrology) {
        return { rivers: [], lakes: [], springs: [], waterfalls: [], counts: { rivers: 0, lakes: 0, springs: 0, waterfalls: 0 } };
    }
    return {
        rivers: hydrology.rivers.map(river => ({ ...river, outlet: { ...river.outlet } })),
        lakes: hydrology.lakes.map(lake => ({ ...lake, centre: { ...lake.centre } })),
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
