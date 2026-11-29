// 1.4 — Persistent geology ledger.
//
// The ground itself stays a pure deterministic function of the shared terrain.
// This ledger records only the player's own marks on a tile: what was
// prospected, how much of a finite deposit was taken, which terrace or drainage
// was built, and how much soil has silted or been scarred. It is deliberately
// small (bounded tile map, bounded history) and additive on old saves.
//
// Extraction pays into the existing stone or gold treasury, terracing and
// drainage are real works with a cost and a lifetime, and the annual pass walks
// only the bounded ledger. No map-wide scan is added.
import { state } from "../core/state.js";
import { addLog } from "../core/event-log.js";
import { addResource } from "./resources.js";
import { getResourceSiteAt, getTerrainSampleAt } from "./resource-geography.js";
import { treeVegetationHedgeAt } from "./tree-vegetation.js";
import {
    GEOLOGY_LIMITS, GEOLOGY_REQUIREMENTS, GEOLOGY_VERSION,
    geologyCaveFor, geologyDepositFor, geologyMarkerFor, geologyProfileAt,
    geologyRegionFor, geologySoilAreaFor, geologySoilById,
} from "../world/geology.js";

const TILE_LIMIT = GEOLOGY_LIMITS.tileLimit;
const HISTORY_LIMIT = GEOLOGY_LIMITS.history;

const clamp = (value, min, max) => Math.max(min, Math.min(max, Number.isFinite(Number(value)) ? Number(value) : min));
const clamp01 = value => clamp(value, 0, 1);
const number = (value, fallback = 0) => Number.isFinite(Number(value)) ? Number(value) : fallback;
const round = (value, digits = 2) => Math.round((Number(value) || 0) * 10 ** digits) / 10 ** digits;

function tileKey(x, y) {
    return Math.floor(number(x)) + ":" + Math.floor(number(y));
}

function validKey(key) {
    return /^-?\d+:-?\d+$/.test(String(key));
}

function emptyModel(seed = 1) {
    return {
        version: GEOLOGY_VERSION,
        seed: Math.max(1, Math.floor(number(seed, 1))),
        year: Math.max(1, Math.floor(number(state.year, 1))),
        prospected: 0,
        mined: 0,
        terraced: 0,
        drained: 0,
        revision: 0,
        tiles: {},
        history: [],
        lastResult: null,
    };
}

function validModel(model) {
    return Boolean(model && model.version === GEOLOGY_VERSION
        && model.tiles && typeof model.tiles === "object" && !Array.isArray(model.tiles));
}

export function ensureGeology() {
    if (validModel(state.geology)) return state.geology;
    state.geology = emptyModel(state.worldSeed);
    return state.geology;
}

export function resetGeology() {
    state.geology = null;
}

export function geologyRecordAt(x, y) {
    const model = state.geology;
    if (!validModel(model)) return null;
    return model.tiles[tileKey(x, y)] || null;
}

function recordFor(model, x, y) {
    const key = tileKey(x, y);
    let record = model.tiles[key];
    if (!record) {
        if (Object.keys(model.tiles).length >= TILE_LIMIT) return null;
        record = {
            prospected: false, prospectYear: 0, mined: 0, exhausted: false,
            lastMineYear: 0, terrace: null, drainage: null, silt: 0, scar: 0,
            caveSurveyed: false,
        };
        model.tiles[key] = record;
    }
    return record;
}

function trimTiles(model) {
    const keys = Object.keys(model.tiles);
    if (keys.length <= TILE_LIMIT) return;
    const ordered = keys.map(key => {
        const record = model.tiles[key] || {};
        const latest = Math.max(
            number(record.prospectYear),
            number(record.lastMineYear),
            number(record.terrace?.year),
            number(record.drainage?.year),
        );
        return { key, latest };
    }).sort((a, b) => a.latest - b.latest);
    for (let index = 0; keys.length - index > TILE_LIMIT; index++) {
        delete model.tiles[ordered[index].key];
    }
}

function bumpVisual() {
    state.terrainCacheRevision = (Number(state.terrainCacheRevision) || 0) + 1;
}

function pushHistory(model, entry) {
    if (!Array.isArray(model.history)) model.history = [];
    model.history.push({
        action: ["prospect", "mine", "terrace", "drain", "flood"].includes(entry.action) ? entry.action : "prospect",
        year: Math.max(1, Math.floor(number(entry.year, state.year || 1))),
        dayOfYear: clamp(Math.floor(number(entry.dayOfYear)), 0, 400),
        x: Math.floor(number(entry.x)),
        y: Math.floor(number(entry.y)),
        label: String(entry.label || "").slice(0, 64),
        amount: clamp(Math.floor(number(entry.amount)), 0, 1000000),
        note: String(entry.note || "").slice(0, 120),
    });
    if (model.history.length > HISTORY_LIMIT) model.history = model.history.slice(-HISTORY_LIMIT);
}

function charge(cost) {
    const entries = Object.entries(cost || {}).filter(([, amount]) => Number(amount) > 0);
    for (const [key, amount] of entries) {
        if ((Number(state.resources?.[key]) || 0) + 1e-9 < Number(amount)) return false;
    }
    for (const [key, amount] of entries) addResource(key, -Number(amount));
    return true;
}

function affordable(cost) {
    return Object.entries(cost || {}).every(([key, amount]) =>
        (Number(state.resources?.[key]) || 0) + 1e-9 >= Number(amount));
}

function costLabel(cost) {
    return Object.entries(cost || {})
        .filter(([, amount]) => Number(amount) > 0)
        .map(([key, amount]) => amount + " " + String(key).toUpperCase())
        .join(" + ");
}

// ── terrain context ───────────────────────────────────────────

function slopeAt(x, y, height) {
    const west = getTerrainSampleAt(x - 1, y).height;
    const east = getTerrainSampleAt(x + 1, y).height;
    const north = getTerrainSampleAt(x, y - 1).height;
    const south = getTerrainSampleAt(x, y + 1).height;
    const delta = Math.max(Math.abs(east - west), Math.abs(south - north), Math.abs(height - (west + east + north + south) / 4));
    return clamp(delta * 7.5, 0, 1);
}

function vegetationCoverAt(x, y) {
    try {
        const site = getResourceSiteAt(x, y);
        if (!site) return 0.18;
        if (site.forest > 0) {
            // The resource site does not carry capacity, so a forested tile is
            // read as a closed stand; open land keeps a grass/scrub floor.
            return 0.82;
        }
        return site.water ? 0.32 : 0.20;
    } catch {
        return 0.22;
    }
}

function hedgeProtectionAt(x, y) {
    try {
        const hedge = treeVegetationHedgeAt(x, y);
        if (!hedge || hedge.dead || !hedge.active) return 0;
        return clamp01(number(hedge.cover, 0.35) * number(hedge.effects?.erosionProtection, 0.35));
    } catch {
        return 0;
    }
}

export function geologyContextAt(x, y, record = null) {
    const tx = Math.floor(number(x));
    const ty = Math.floor(number(y));
    let terrain = { height: 0, moisture: 0.5, temperature: 0.55 };
    let site = null;
    try { terrain = getTerrainSampleAt(tx, ty); } catch { /* legacy fixture */ }
    try { site = getResourceSiteAt(tx, ty); } catch { /* legacy fixture */ }
    const resolution = Number(state.terrainResolution) || 1;
    const height = clamp01(terrain.height);
    const moisture = clamp01(terrain.moisture);
    const temperature = clamp01(terrain.temperature);
    const cover = clamp01(vegetationCoverAt(tx, ty) - number(record?.scar) * 0.42);
    return {
        x: tx, y: ty,
        seed: Math.max(1, Math.floor(number(state.worldSeed, 1))),
        climate: state.worldOptions?.climate || "temperate",
        height,
        moisture,
        temperature,
        sea: Number(state.seaLevel) || 0.30,
        resources: Number(state.worldOptions?.resources) || 50,
        terrainFertility: Number(site?.fertility) || 0,
        slope: slopeAt(tx, ty, height),
        vegetationCover: cover,
        hedgeProtection: hedgeProtectionAt(tx, ty),
        terrace: Boolean(record?.terrace?.active),
        drainage: Boolean(record?.drainage?.active),
        silt: number(record?.silt),
        resolution,
    };
}

// ── survey ────────────────────────────────────────────────────

function actionsFor(profile, record) {
    const prospect = {
        id: "prospect",
        ok: !record?.prospected && Boolean(profile.deposit || profile.cave),
        reason: record?.prospected ? "Dieses Tile ist bereits prospektiert"
            : profile.deposit || profile.cave ? ""
                : "Keine Lagerstätte oder Höhle an diesem Tile",
        label: record?.prospected ? "PROSPEKTIERT" : "PROSPEKTION",
        cost: GEOLOGY_LIMITS.prospectCost,
    };
    const deposit = profile.deposit;
    const mine = {
        id: "mine",
        ok: Boolean(record?.prospected && deposit && !deposit.exhausted && deposit.resource),
        reason: !deposit ? "Keine Lagerstätte"
            : !record?.prospected ? "Erst prospektieren, dann abbauen"
                : deposit.exhausted ? "Lagerstätte ist erschöpft"
                    : !deposit.resource ? "Dieses Vorkommen wird nicht abgebaut"
                        : "",
        label: deposit?.exhausted ? "ERSCHÖPFT" : "ABBAUEN · " + (deposit?.labelDe || "Lagerstätte").toUpperCase(),
        cost: GEOLOGY_LIMITS.mineCost,
        remaining: deposit?.remaining ?? 0,
    };
    const terraceActive = Boolean(record?.terrace?.active);
    const terraceCondition = number(record?.terrace?.condition);
    const terrace = {
        id: "terrace",
        ok: terraceActive
            ? terraceCondition < 0.75
            : profile.erosion.risk >= 0.16,
        reason: terraceActive && terraceCondition >= 0.75
            ? "Terrassen sind in gutem Zustand"
            : terraceActive ? "" : profile.erosion.risk < 0.16 ? "Zu flach für echte Terrassen" : "",
        label: terraceActive
            ? terraceCondition < 0.75 ? "TERRASSEN INSTAND SETZEN" : "TERRASSEN AKTIV"
            : "TERRASSIEREN",
        cost: terraceActive ? {
            stone: Math.max(1, Math.round(GEOLOGY_LIMITS.terraceCost.stone * GEOLOGY_LIMITS.repairShare)),
            gold: Math.max(1, Math.round(GEOLOGY_LIMITS.terraceCost.gold * GEOLOGY_LIMITS.repairShare)),
        } : GEOLOGY_LIMITS.terraceCost,
        condition: terraceCondition,
    };
    const drainageActive = Boolean(record?.drainage?.active);
    const drainageCondition = number(record?.drainage?.condition);
    const drainage = {
        id: "drain",
        ok: drainageActive
            ? drainageCondition < 0.75
            : profile.flood.risk >= 0.18 || profile.soil.drainage < 0.45,
        reason: drainageActive && drainageCondition >= 0.75
            ? "Entwässerung ist in gutem Zustand"
            : drainageActive ? "" : profile.flood.risk < 0.18 && profile.soil.drainage >= 0.45
                ? "Dieser Boden braucht keine Entwässerung" : "",
        label: drainageActive
            ? drainageCondition < 0.75 ? "ENTWÄSSERUNG INSTAND SETZEN" : "ENTWÄSSERUNG AKTIV"
            : "ENTWÄSSERN",
        cost: drainageActive ? {
            wood: Math.max(1, Math.round(GEOLOGY_LIMITS.drainageCost.wood * GEOLOGY_LIMITS.repairShare)),
            stone: Math.max(1, Math.round(GEOLOGY_LIMITS.drainageCost.stone * GEOLOGY_LIMITS.repairShare)),
        } : GEOLOGY_LIMITS.drainageCost,
        condition: drainageCondition,
    };
    return { prospect, mine, terrace, drainage };
}

export function geologySurveyAt(x, y) {
    const tx = Math.floor(number(x));
    const ty = Math.floor(number(y));
    const model = ensureGeology();
    const key = tileKey(tx, ty);
    const record = model.tiles[key] || null;
    const profile = geologyProfileAt(tx, ty, geologyContextAt(tx, ty, record));
    profile.terrace = record?.terrace ? {
        active: Boolean(record.terrace.active),
        year: number(record.terrace.year),
        condition: round(record.terrace.condition, 2),
    } : null;
    profile.drainage = record?.drainage ? {
        active: Boolean(record.drainage.active),
        year: number(record.drainage.year),
        condition: round(record.drainage.condition, 2),
    } : null;
    profile.silt = round(number(record?.silt), 1);
    profile.scar = round(number(record?.scar), 2);
    if (profile.deposit) {
        profile.deposit.mined = Math.max(0, Math.floor(number(record?.mined)));
        profile.deposit.remaining = Math.max(0, profile.deposit.reserve - profile.deposit.mined);
        profile.deposit.exhausted = profile.deposit.remaining <= 0;
        profile.deposit.verified = Boolean(record?.prospected);
    }
    if (profile.cave) profile.cave.surveyed = Boolean(record?.caveSurveyed || record?.prospected);
    profile.actions = actionsFor(profile, record);
    profile.summary = profile.soil.labelDe + " · " + profile.region.labelDe + " · " + profile.activeCount + "/" + GEOLOGY_REQUIREMENTS.length;
    return {
        version: GEOLOGY_VERSION,
        manifestCount: GEOLOGY_REQUIREMENTS.length,
        implementedCount: GEOLOGY_REQUIREMENTS.length,
        tile: { x: tx, y: ty },
        sample: profile,
        pulse: geologyPulse(),
    };
}

export function geologyRegionNeighboursAt(x, y) {
    const tx = Math.floor(number(x));
    const ty = Math.floor(number(y));
    const seed = Math.max(1, Math.floor(number(state.worldSeed, 1)));
    const climate = state.worldOptions?.climate || "temperate";
    const sea = Number(state.seaLevel) || 0.30;
    const resources = Number(state.worldOptions?.resources) || 50;
    let center = { height: 0, moisture: 0.5, temperature: 0.55 };
    try { center = getTerrainSampleAt(tx, ty); } catch { /* edge */ }
    const currentRegion = geologyRegionFor({
        x: tx, y: ty, seed, climate, sea, resources,
        height: clamp01(center.height), moisture: clamp01(center.moisture),
        temperature: clamp01(center.temperature),
    });
    const seen = new Map();
    for (const radius of [3, 8, 14]) {
        for (const [ox, oy] of [[-radius, 0], [radius, 0], [0, -radius], [0, radius], [-radius, -radius], [radius, radius], [-radius, radius], [radius, -radius]]) {
            const px = tx + ox, py = ty + oy;
            let terrain = { height: 0, moisture: 0.5, temperature: 0.55 };
            try { terrain = getTerrainSampleAt(px, py); } catch { /* edge */ }
            const context = {
                x: px, y: py, seed, climate, sea, resources,
                height: clamp01(terrain.height), moisture: clamp01(terrain.moisture),
                temperature: clamp01(terrain.temperature),
            };
            const region = geologyRegionFor(context);
            if (seen.has(region.id) || region.id === currentRegion.id) continue;
            const area = geologySoilAreaFor(context, region);
            seen.set(region.id, {
                id: region.id, labelDe: region.labelDe, noteDe: region.noteDe,
                soilId: area.soil.id, soilLabelDe: area.soil.labelDe,
                distance: Math.max(Math.abs(ox), Math.abs(oy)),
            });
            if (seen.size >= 4) break;
        }
        if (seen.size >= 4) break;
    }
    return [...seen.values()].sort((a, b) => a.distance - b.distance);
}

// ── agriculture and construction ──────────────────────────────

// A farm asks for its soil once per day, but the answer only changes when the
// year, the player's ledger or the terrain revision changes. This bounded cache
// turns tens of thousands of daily full profiles into one profile per tile and
// year. The epoch includes every input that can change the answer, so a player
// action invalidates it immediately; the cache is deliberately not saved.
const FIELD_CACHE_LIMIT = 4096;
const fieldCache = new Map();
let fieldCacheEpoch = null;
let fieldCacheWorld = null;

function fieldWorldChanged() {
    const world = {
        heightMap: state.heightMap,
        moistureMap: state.moistureMap,
        options: state.worldOptions,
        seed: state.worldSeed,
        resolution: state.terrainResolution,
        sea: state.seaLevel,
    };
    if (!fieldCacheWorld
        || fieldCacheWorld.heightMap !== world.heightMap
        || fieldCacheWorld.moistureMap !== world.moistureMap
        || fieldCacheWorld.options !== world.options
        || fieldCacheWorld.seed !== world.seed
        || fieldCacheWorld.resolution !== world.resolution
        || fieldCacheWorld.sea !== world.sea) {
        fieldCacheWorld = world;
        fieldCache.clear();
        fieldCacheEpoch = null;
    }
}

function fieldEpoch() {
    const model = validModel(state.geology) ? state.geology : null;
    return [
        Math.max(1, Math.floor(number(state.year, 1))),
        model ? 1 : 0,
        Math.max(0, Math.floor(number(model?.revision))),
        Math.max(0, Math.floor(number(state.terrainCacheRevision))),
    ].join(":");
}

export function geologyFieldModifiersAt(x, y) {
    const tx = Math.floor(number(x));
    const ty = Math.floor(number(y));
    fieldWorldChanged();
    const epoch = fieldEpoch();
    if (fieldCacheEpoch !== epoch) {
        fieldCache.clear();
        fieldCacheEpoch = epoch;
    }
    const cacheKey = tx + ":" + ty;
    const cached = fieldCache.get(cacheKey);
    if (cached) return cached;
    try {
        const model = state.geology;
        const record = validModel(model) ? model.tiles[tileKey(tx, ty)] || null : null;
        const profile = geologyProfileAt(tx, ty, geologyContextAt(tx, ty, record));
        const result = {
            ok: true,
            soilId: profile.soil.id,
            soilLabelDe: profile.soil.labelDe,
            regionId: profile.region.id,
            regionLabelDe: profile.region.labelDe,
            maxFertility: profile.agriculture.maxFertility,
            growthFactor: profile.agriculture.growthFactor,
            depletionFactor: profile.agriculture.depletionFactor,
            floodRisk: profile.flood.risk,
            floodplain: profile.flood.floodplain,
            erosion: profile.erosion.risk,
            terrace: Boolean(record?.terrace?.active),
            drainage: Boolean(record?.drainage?.active),
            silt: number(record?.silt),
            noteDe: profile.agriculture.noteDe,
        };
        if (fieldCache.size >= FIELD_CACHE_LIMIT) fieldCache.clear();
        fieldCache.set(cacheKey, result);
        return result;
    } catch {
        return {
            ok: false, soilId: "loam", soilLabelDe: "Lehm", regionId: "loess-plateau",
            regionLabelDe: "Lössplateau", maxFertility: 50, growthFactor: 1,
            depletionFactor: 1, floodRisk: 0, floodplain: false, erosion: 0,
            terrace: false, drainage: false, silt: 0, noteDe: "Boden nicht vermessen",
        };
    }
}

export function geologyConstructionAt(x, y) {
    try {
        const model = state.geology;
        const record = validModel(model) ? model.tiles[tileKey(x, y)] || null : null;
        const profile = geologyProfileAt(Math.floor(number(x)), Math.floor(number(y)), geologyContextAt(x, y, record));
        return {
            ok: true,
            soilId: profile.soil.id,
            soilLabelDe: profile.soil.labelDe,
            regionId: profile.region.id,
            ...profile.construction,
        };
    } catch {
        return {
            ok: false, soilId: "loam", soilLabelDe: "Lehm", regionId: "loess-plateau",
            bearing: 0.6, workFactor: 1, foundation: "broad-footing",
            foundationLabelDe: "Breite Fundamentplatte", caveRisk: 0, floodRisk: 0,
            noteDe: "Baugrund nicht vermessen",
        };
    }
}

// A flood is a regional event, not a per-farm dice roll: every field in the
// same river block sees the same water in the same year.
export function geologyFloodSeasonAt(x, y) {
    const modifiers = geologyFieldModifiersAt(x, y);
    if (!modifiers.ok || !modifiers.floodplain || modifiers.floodRisk < 0.15) {
        return { flooded: false, severity: 0, risk: modifiers.floodRisk || 0, noteDe: "Kein Hochwasser in diesem Jahr." };
    }
    const seed = Math.max(1, Math.floor(number(state.worldSeed, 1)));
    const year = Math.max(1, Math.floor(number(state.year, 1)));
    const block = 8;
    let roll = 0;
    let value = (seed >>> 0) ^ Math.imul(Math.floor(number(x) / block) + 1, 0x9e3779b1)
        ^ Math.imul(Math.floor(number(y) / block) + 1, 0x85ebca6b) ^ Math.imul(year + 1, 0x27d4eb2f);
    value = Math.imul(value ^ (value >>> 15), 0x2c1b3c6d);
    roll = ((value ^ (value >>> 12)) >>> 0) / 0x100000000;
    const chance = modifiers.floodRisk * (modifiers.drainage ? 0.35 : 0.65);
    const flooded = roll < chance;
    return {
        flooded,
        severity: flooded ? round(clamp(0.30 + ((chance - roll) / Math.max(0.001, chance)) * 0.70, 0.30, 1), 2) : 0,
        risk: modifiers.floodRisk,
        noteDe: flooded
            ? "Frühjahrshochwasser steht auf den Feldern; die Saat nimmt Schaden."
            : "Der Fluss bleibt in diesem Jahr im Bett.",
    };
}

// ── player actions ────────────────────────────────────────────

function applyResult(model, result) {
    model.lastResult = {
        ok: Boolean(result.ok),
        message: String(result.message || result.reason || "").slice(0, 180),
        action: result.action || null,
        year: Math.max(1, Math.floor(number(state.year, 1))),
    };
    return result;
}

export function prospectGeologyAt(x, y) {
    const model = ensureGeology();
    const tx = Math.floor(number(x));
    const ty = Math.floor(number(y));
    const record = recordFor(model, tx, ty);
    if (!record) return applyResult(model, { ok: false, reason: "Der geologische Ledger ist voll" });
    if (record.prospected) return applyResult(model, { ok: false, reason: "Dieses Tile ist bereits prospektiert" });
    const survey = geologySurveyAt(tx, ty);
    const profile = survey.sample;
    if (!profile.deposit && !profile.cave) {
        return applyResult(model, { ok: false, reason: "Keine Lagerstätte oder Höhle an diesem Tile" });
    }
    if (!charge(GEOLOGY_LIMITS.prospectCost)) {
        return applyResult(model, { ok: false, reason: "Nicht genug Gold für die Prospektion (" + costLabel(GEOLOGY_LIMITS.prospectCost) + ")" });
    }
    record.prospected = true;
    record.prospectYear = Math.max(1, Math.floor(number(state.year, 1)));
    if (profile.cave) record.caveSurveyed = true;
    model.prospected += 1;
    const parts = [];
    if (profile.deposit) {
        parts.push(profile.deposit.labelDe + " · " + profile.deposit.reserve + " " + profile.deposit.unit
            + " · " + profile.deposit.depthM + " m tief" + (profile.deposit.vein ? " · Erzader" : ""));
    }
    if (profile.cave) parts.push(profile.cave.labelDe + " · " + profile.cave.lengthM + " m");
    const message = "PROSPEKTION · " + parts.join(" · ");
    pushHistory(model, {
        action: "prospect", year: state.year, dayOfYear: state.dayOfYear, x: tx, y: ty,
        label: profile.deposit?.labelDe || profile.cave?.labelDe || "Prospektion",
        amount: profile.deposit?.reserve || 0, note: message,
    });
    addLog(message, "#8d7a4e", "geology");
    return applyResult(model, {
        ok: true, action: "prospect", x: tx, y: ty, message,
        deposit: profile.deposit, cave: profile.cave, cost: GEOLOGY_LIMITS.prospectCost,
    });
}

export function mineGeologyAt(x, y) {
    const model = ensureGeology();
    const tx = Math.floor(number(x));
    const ty = Math.floor(number(y));
    const record = recordFor(model, tx, ty);
    if (!record) return applyResult(model, { ok: false, reason: "Der geologische Ledger ist voll" });
    if (!record.prospected) return applyResult(model, { ok: false, reason: "Erst prospektieren, dann abbauen" });
    const profile = geologyProfileAt(tx, ty, geologyContextAt(tx, ty, record));
    if (!profile.deposit) return applyResult(model, { ok: false, reason: "Keine Lagerstätte an diesem Tile" });
    const remaining = Math.max(0, profile.deposit.reserve - Math.max(0, Math.floor(number(record.mined))));
    if (remaining <= 0) return applyResult(model, { ok: false, reason: "Die Lagerstätte ist erschöpft" });
    if (!profile.deposit.resource) return applyResult(model, { ok: false, reason: "Dieses Vorkommen wird nicht abgebaut" });
    if (!charge(GEOLOGY_LIMITS.mineCost)) {
        return applyResult(model, { ok: false, reason: "Nicht genug Gold für den Abbau (" + costLabel(GEOLOGY_LIMITS.mineCost) + ")" });
    }
    const amount = Math.min(remaining, Math.max(6, Math.round(6 + profile.deposit.richness * 10)));
    const paid = profile.deposit.resource === "stone"
        ? amount
        : Math.max(1, Math.round(amount * profile.deposit.value * 0.75));
    record.mined = Math.max(0, Math.floor(number(record.mined))) + amount;
    record.lastMineYear = Math.max(1, Math.floor(number(state.year, 1)));
    record.scar = round(clamp(number(record.scar) + 0.09, 0, 1), 2);
    if (record.mined >= profile.deposit.reserve) record.exhausted = true;
    model.mined += amount;
    addResource(profile.deposit.resource, paid);
    const message = "ABBAU · " + amount + " " + profile.deposit.unit + " " + profile.deposit.labelDe
        + " → " + paid + " " + String(profile.deposit.resource).toUpperCase()
        + (record.exhausted ? " · LAGERSTÄTTE ERSCHÖPFT" : "");
    pushHistory(model, {
        action: "mine", year: state.year, dayOfYear: state.dayOfYear, x: tx, y: ty,
        label: profile.deposit.labelDe, amount, note: message,
    });
    addLog(message, "#8d7a4e", "geology");
    bumpVisual();
    return applyResult(model, {
        ok: true, action: "mine", x: tx, y: ty, message, amount,
        resource: profile.deposit.resource, paid,
        remaining: Math.max(0, remaining - amount), exhausted: record.exhausted,
    });
}

export function terraceGeologyAt(x, y) {
    const model = ensureGeology();
    const tx = Math.floor(number(x));
    const ty = Math.floor(number(y));
    const record = recordFor(model, tx, ty);
    if (!record) return applyResult(model, { ok: false, reason: "Der geologische Ledger ist voll" });
    const survey = geologySurveyAt(tx, ty);
    const profile = survey.sample;
    const active = Boolean(record.terrace?.active);
    if (active && number(record.terrace.condition) >= 0.75) {
        return applyResult(model, { ok: false, reason: "Die Terrassen sind in gutem Zustand" });
    }
    if (!active && profile.erosion.risk < 0.16) {
        return applyResult(model, { ok: false, reason: "Zu flach für echte Terrassen" });
    }
    const cost = active ? {
        stone: Math.max(1, Math.round(GEOLOGY_LIMITS.terraceCost.stone * GEOLOGY_LIMITS.repairShare)),
        gold: Math.max(1, Math.round(GEOLOGY_LIMITS.terraceCost.gold * GEOLOGY_LIMITS.repairShare)),
    } : GEOLOGY_LIMITS.terraceCost;
    if (!charge(cost)) {
        return applyResult(model, { ok: false, reason: "Nicht genug Material für die Terrassen (" + costLabel(cost) + ")" });
    }
    record.terrace = {
        active: true,
        year: active ? number(record.terrace.year, state.year) : Math.max(1, Math.floor(number(state.year, 1))),
        condition: 1,
        repairedYear: Math.max(1, Math.floor(number(state.year, 1))),
    };
    if (!active) model.terraced += 1;
    const message = (active ? "TERRASSEN INSTAND GESETZT · " : "TERRASSIERT · ")
        + profile.soil.labelDe + " · Erosion " + Math.round(profile.erosion.risk * 100) + "%";
    pushHistory(model, {
        action: "terrace", year: state.year, dayOfYear: state.dayOfYear, x: tx, y: ty,
        label: "Terrassen", amount: 0, note: message,
    });
    addLog(message, "#7b8a5a", "geology");
    bumpVisual();
    return applyResult(model, { ok: true, action: "terrace", x: tx, y: ty, message, cost });
}

export function drainGeologyAt(x, y) {
    const model = ensureGeology();
    const tx = Math.floor(number(x));
    const ty = Math.floor(number(y));
    const record = recordFor(model, tx, ty);
    if (!record) return applyResult(model, { ok: false, reason: "Der geologische Ledger ist voll" });
    const survey = geologySurveyAt(tx, ty);
    const profile = survey.sample;
    const active = Boolean(record.drainage?.active);
    if (active && number(record.drainage.condition) >= 0.75) {
        return applyResult(model, { ok: false, reason: "Die Entwässerung ist in gutem Zustand" });
    }
    if (!active && profile.flood.risk < 0.18 && profile.soil.drainage >= 0.45) {
        return applyResult(model, { ok: false, reason: "Dieser Boden braucht keine Entwässerung" });
    }
    const cost = active ? {
        wood: Math.max(1, Math.round(GEOLOGY_LIMITS.drainageCost.wood * GEOLOGY_LIMITS.repairShare)),
        stone: Math.max(1, Math.round(GEOLOGY_LIMITS.drainageCost.stone * GEOLOGY_LIMITS.repairShare)),
    } : GEOLOGY_LIMITS.drainageCost;
    if (!charge(cost)) {
        return applyResult(model, { ok: false, reason: "Nicht genug Material für die Entwässerung (" + costLabel(cost) + ")" });
    }
    record.drainage = {
        active: true,
        year: active ? number(record.drainage.year, state.year) : Math.max(1, Math.floor(number(state.year, 1))),
        condition: 1,
        repairedYear: Math.max(1, Math.floor(number(state.year, 1))),
    };
    if (!active) model.drained += 1;
    const message = (active ? "ENTWÄSSERUNG INSTAND GESETZT · " : "ENTWÄSSERT · ")
        + profile.soil.labelDe + " · Hochwasser " + Math.round(profile.flood.risk * 100) + "%";
    pushHistory(model, {
        action: "drain", year: state.year, dayOfYear: state.dayOfYear, x: tx, y: ty,
        label: "Entwässerung", amount: 0, note: message,
    });
    addLog(message, "#6d8a9a", "geology");
    bumpVisual();
    return applyResult(model, { ok: true, action: "drain", x: tx, y: ty, message, cost });
}

// ── annual pass ───────────────────────────────────────────────

export function updateGeology(years = 1) {
    const model = ensureGeology();
    const step = clamp(Math.floor(number(years, 1)), 1, 25);
    const year = Math.max(1, Math.floor(number(state.year, 1)));
    model.year = year;
    let terraces = 0;
    let drained = 0;
    let silted = 0;
    let weathered = 0;
    for (const [key, record] of Object.entries(model.tiles)) {
        if (!record || typeof record !== "object") continue;
        const [rx, ry] = key.split(":").map(part => Math.floor(number(part)));
        if (record.terrace?.active) {
            record.terrace.condition = round(clamp(number(record.terrace.condition) - 0.012 * step, 0, 1), 2);
            if (record.terrace.condition <= 0) record.terrace.active = false;
            else terraces += 1;
        }
        if (record.drainage?.active) {
            record.drainage.condition = round(clamp(number(record.drainage.condition) - 0.018 * step, 0, 1), 2);
            if (record.drainage.condition <= 0) record.drainage.active = false;
            else drained += 1;
        }
        if (number(record.scar) > 0) {
            record.scar = round(clamp(number(record.scar) * Math.pow(0.94, step), 0, 1), 2);
            weathered += 1;
        }
        // Flood silt and terrace trapping are slow soil gains. They are only
        // read by this tile's fields and never become a map-wide fertility pass.
        const survey = geologySurveyAt(rx, ry);
        if (survey.sample.flood.floodplain && !record.drainage?.active) {
            const chance = survey.sample.flood.risk * 0.45;
            let roll = 0;
            let value = ((Number(state.worldSeed) >>> 0) ^ Math.imul(Math.floor(rx / 8) + 1, 0x9e3779b1)
                ^ Math.imul(Math.floor(ry / 8) + 1, 0x85ebca6b) ^ Math.imul(year + 1, 0x27d4eb2f)) >>> 0;
            value = Math.imul(value ^ (value >>> 15), 0x2c1b3c6d);
            roll = ((value ^ (value >>> 12)) >>> 0) / 0x100000000;
            if (roll < chance) {
                record.silt = round(clamp(number(record.silt) + 0.35 * step, 0, 5), 2);
                silted += 1;
                pushHistory(model, {
                    action: "flood", year, dayOfYear: state.dayOfYear, x: rx, y: ry,
                    label: "Hochwasser-Schlamm", amount: 0, note: "Fruchtbarer Schlamm bleibt auf dem Feld.",
                });
            }
        } else if (record.terrace?.active && survey.sample.erosion.risk >= 0.28) {
            record.silt = round(clamp(number(record.silt) + 0.10 * step, 0, 5), 2);
        }
    }
    if (terraces || drained || silted || weathered) {
        model.revision = Math.max(0, Math.floor(number(model.revision))) + 1;
    }
    return { terraces, drained, silted, weathered, year };
}

// ── read-only helpers for rendering and UI ────────────────────

export function geologyMarkerAt(x, y) {
    try {
        const tx = Math.floor(number(x));
        const ty = Math.floor(number(y));
        const terrain = getTerrainSampleAt(tx, ty);
        const seed = Math.max(1, Math.floor(number(state.worldSeed, 1)));
        const context = {
            x: tx, y: ty, seed,
            climate: state.worldOptions?.climate || "temperate",
            height: clamp01(terrain.height), moisture: clamp01(terrain.moisture),
            temperature: clamp01(terrain.temperature),
            sea: Number(state.seaLevel) || 0.30,
            resources: Number(state.worldOptions?.resources) || 50,
        };
        const region = geologyRegionFor(context);
        const marker = geologyMarkerFor(context, region);
        if (!marker) return null;
        const record = validModel(state.geology) ? state.geology.tiles[tileKey(tx, ty)] : null;
        const deposit = geologyDepositFor(context, region);
        if (deposit && record) {
            const remaining = deposit.reserve - Math.max(0, Math.floor(number(record.mined)));
            if (remaining <= 0 && !geologyCaveFor(context, region)) {
                const cave = geologyCaveFor(context, region);
                return cave ? { kind: "cave", labelDe: cave.labelDe, colour: "#4c4a42" } : null;
            }
        }
        return marker;
    } catch {
        return null;
    }
}

export function geologyPulse() {
    const model = validModel(state.geology) ? state.geology : null;
    if (!model) {
        return { prospected: 0, mined: 0, terraced: 0, drained: 0, tiles: 0, history: 0 };
    }
    let terraces = 0, drains = 0, silt = 0, deposits = 0;
    for (const record of Object.values(model.tiles)) {
        if (record?.terrace?.active) terraces += 1;
        if (record?.drainage?.active) drains += 1;
        silt += number(record?.silt);
        if (record?.prospected) deposits += 1;
    }
    return {
        prospected: Math.max(0, Math.floor(number(model.prospected))),
        mined: Math.max(0, Math.floor(number(model.mined))),
        terraced: Math.max(0, Math.floor(number(model.terraced))),
        drained: Math.max(0, Math.floor(number(model.drained))),
        tiles: Object.keys(model.tiles).length,
        history: Array.isArray(model.history) ? model.history.length : 0,
        activeTerraces: terraces,
        activeDrainage: drains,
        silt: round(silt, 1),
        surveyed: deposits,
    };
}

export function geologySummary(x = null, y = null) {
    if (Number.isFinite(Number(x)) && Number.isFinite(Number(y))) {
        const survey = geologySurveyAt(x, y);
        return survey.sample.summary;
    }
    const pulse = geologyPulse();
    return "Geologie & Boden · " + pulse.prospected + " prospektiert · " + pulse.mined
        + " t abgebaut · " + pulse.activeTerraces + " Terrassen · " + pulse.activeDrainage + " Entwässerungen";
}

// ── save ──────────────────────────────────────────────────────

export function serializeGeology() {
    const model = state.geology;
    if (!validModel(model)) return null;
    const tiles = {};
    for (const [key, record] of Object.entries(model.tiles)) {
        if (!validKey(key) || !record || typeof record !== "object") continue;
        const terrace = record.terrace && typeof record.terrace === "object" ? {
            active: Boolean(record.terrace.active),
            year: clamp(Math.floor(number(record.terrace.year, 1)), 1, 100000),
            condition: clamp(number(record.terrace.condition, 1), 0, 1),
            repairedYear: clamp(Math.floor(number(record.terrace.repairedYear)), 0, 100000),
        } : null;
        const drainage = record.drainage && typeof record.drainage === "object" ? {
            active: Boolean(record.drainage.active),
            year: clamp(Math.floor(number(record.drainage.year, 1)), 1, 100000),
            condition: clamp(number(record.drainage.condition, 1), 0, 1),
            repairedYear: clamp(Math.floor(number(record.drainage.repairedYear)), 0, 100000),
        } : null;
        const mined = clamp(Math.floor(number(record.mined)), 0, 1000000);
        const silt = clamp(number(record.silt), 0, 5);
        const scar = clamp(number(record.scar), 0, 1);
        if (!record.prospected && mined <= 0 && !terrace && !drainage && silt <= 0 && scar <= 0) continue;
        tiles[key] = {
            prospected: Boolean(record.prospected),
            prospectYear: clamp(Math.floor(number(record.prospectYear)), 0, 100000),
            mined,
            exhausted: Boolean(record.exhausted),
            lastMineYear: clamp(Math.floor(number(record.lastMineYear)), 0, 100000),
            terrace,
            drainage,
            silt,
            scar,
            caveSurveyed: Boolean(record.caveSurveyed),
        };
    }
    return {
        version: GEOLOGY_VERSION,
        seed: Math.max(1, Math.floor(number(model.seed, state.worldSeed || 1))),
        year: clamp(Math.floor(number(model.year, state.year || 1)), 1, 100000),
        prospected: clamp(Math.floor(number(model.prospected)), 0, 1000000),
        mined: clamp(Math.floor(number(model.mined)), 0, 1000000),
        terraced: clamp(Math.floor(number(model.terraced)), 0, 1000000),
        drained: clamp(Math.floor(number(model.drained)), 0, 1000000),
        revision: clamp(Math.floor(number(model.revision)), 0, 1000000),
        tiles,
        history: (Array.isArray(model.history) ? model.history : []).slice(-HISTORY_LIMIT).map(entry => ({
            action: ["prospect", "mine", "terrace", "drain", "flood"].includes(entry.action) ? entry.action : "prospect",
            year: clamp(Math.floor(number(entry.year, 1)), 1, 100000),
            dayOfYear: clamp(Math.floor(number(entry.dayOfYear)), 0, 400),
            x: Math.floor(number(entry.x)), y: Math.floor(number(entry.y)),
            label: String(entry.label || "").slice(0, 64),
            amount: clamp(Math.floor(number(entry.amount)), 0, 1000000),
            note: String(entry.note || "").slice(0, 120),
        })),
    };
}

export function validateGeologySnapshot(snapshot) {
    if (snapshot === undefined || snapshot === null) return true;
    if (!snapshot || typeof snapshot !== "object" || Array.isArray(snapshot)) {
        throw new Error("Save data contains an invalid geology state.");
    }
    if (Number(snapshot.version) !== GEOLOGY_VERSION) {
        throw new Error("Save data contains an unsupported geology version.");
    }
    if (!Number.isFinite(Number(snapshot.seed)) || Number(snapshot.seed) <= 0) {
        throw new Error("Save data contains an invalid geology seed.");
    }
    if (!snapshot.tiles || typeof snapshot.tiles !== "object" || Array.isArray(snapshot.tiles)) {
        throw new Error("Save data contains an invalid geology tile map.");
    }
    if (Object.keys(snapshot.tiles).length > TILE_LIMIT) {
        throw new Error("Save data contains too many geology tiles.");
    }
    for (const [key, record] of Object.entries(snapshot.tiles)) {
        if (!validKey(key) || !record || typeof record !== "object" || Array.isArray(record)) {
            throw new Error("Save data contains an invalid geology tile.");
        }
        if (record.mined !== undefined && (!Number.isFinite(Number(record.mined)) || Number(record.mined) < 0)) {
            throw new Error("Save data contains an invalid geology extraction amount.");
        }
        if (record.silt !== undefined && (!Number.isFinite(Number(record.silt)) || Number(record.silt) < 0 || Number(record.silt) > 5.001)) {
            throw new Error("Save data contains an invalid geology silt value.");
        }
        if (record.scar !== undefined && (!Number.isFinite(Number(record.scar)) || Number(record.scar) < 0 || Number(record.scar) > 1.001)) {
            throw new Error("Save data contains an invalid geology scar value.");
        }
        for (const kind of ["terrace", "drainage"]) {
            const work = record[kind];
            if (work === undefined || work === null) continue;
            if (typeof work !== "object" || Array.isArray(work)
                || !Number.isFinite(Number(work.year))
                || (work.condition !== undefined && (!Number.isFinite(Number(work.condition)) || Number(work.condition) < 0 || Number(work.condition) > 1))) {
                throw new Error("Save data contains an invalid geology " + kind + ".");
            }
        }
    }
    if (snapshot.history !== undefined
        && (!Array.isArray(snapshot.history) || snapshot.history.length > HISTORY_LIMIT)) {
        throw new Error("Save data contains an invalid geology history.");
    }
    return true;
}

export function restoreGeology(snapshot) {
    if (snapshot === undefined || snapshot === null) return 0;
    validateGeologySnapshot(snapshot);
    const model = emptyModel(snapshot.seed);
    model.year = clamp(Math.floor(number(snapshot.year, state.year || 1)), 1, 100000);
    model.prospected = clamp(Math.floor(number(snapshot.prospected)), 0, 1000000);
    model.mined = clamp(Math.floor(number(snapshot.mined)), 0, 1000000);
    model.terraced = clamp(Math.floor(number(snapshot.terraced)), 0, 1000000);
    model.drained = clamp(Math.floor(number(snapshot.drained)), 0, 1000000);
    model.revision = clamp(Math.floor(number(snapshot.revision)), 0, 1000000);
    for (const [key, record] of Object.entries(snapshot.tiles)) {
        if (!validKey(key)) continue;
        model.tiles[key] = {
            prospected: Boolean(record.prospected),
            prospectYear: clamp(Math.floor(number(record.prospectYear)), 0, 100000),
            mined: clamp(Math.floor(number(record.mined)), 0, 1000000),
            exhausted: Boolean(record.exhausted),
            lastMineYear: clamp(Math.floor(number(record.lastMineYear)), 0, 100000),
            terrace: record.terrace ? {
                active: Boolean(record.terrace.active),
                year: clamp(Math.floor(number(record.terrace.year, 1)), 1, 100000),
                condition: clamp(number(record.terrace.condition, 1), 0, 1),
                repairedYear: clamp(Math.floor(number(record.terrace.repairedYear)), 0, 100000),
            } : null,
            drainage: record.drainage ? {
                active: Boolean(record.drainage.active),
                year: clamp(Math.floor(number(record.drainage.year, 1)), 1, 100000),
                condition: clamp(number(record.drainage.condition, 1), 0, 1),
                repairedYear: clamp(Math.floor(number(record.drainage.repairedYear)), 0, 100000),
            } : null,
            silt: clamp(number(record.silt), 0, 5),
            scar: clamp(number(record.scar), 0, 1),
            caveSurveyed: Boolean(record.caveSurveyed),
        };
    }
    model.history = (Array.isArray(snapshot.history) ? snapshot.history : []).slice(-HISTORY_LIMIT);
    state.geology = model;
    bumpVisual();
    return Object.keys(model.tiles).length;
}

export const GEOLOGY_SYSTEM_LIMITS = Object.freeze({
    ...GEOLOGY_LIMITS,
    history: HISTORY_LIMIT,
    soilTypes: 8,
    regions: 12,
    requirements: GEOLOGY_REQUIREMENTS.length,
});
