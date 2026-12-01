// 1.4 — Persistent geology ledger.
//
// The ground itself stays a pure deterministic function of the shared terrain.
// This ledger records only the player's own marks on a tile: what was surveyed
// and prospected, how much of a finite deposit was taken, which terrace,
// drainage, soil treatment or permanent works was built, which cave chambers
// were explored, and how much soil has silted or been scarred. It is
// deliberately small (bounded tile map, bounded history, bounded compendium)
// and additive on old saves.
//
// Extraction pays into the existing stone or gold treasury, terracing,
// drainage and soil treatment are real works with a cost and a lifetime,
// permanent mines and quarries produce once a year from the same finite
// deposit and can collapse, and cave exploration maps one authored chamber at
// a time. The annual pass walks only the bounded ledger; no map-wide scan is
// added and no per-frame work is introduced.
import { state } from "../core/state.js";
import { addLog } from "../core/event-log.js";
import { appendTimelineEvent } from "../core/event-timeline.js";
import { addResource } from "./resources.js";
import { getResourceSiteAt, getTerrainSampleAt } from "./resource-geography.js";
import { treeVegetationHedgeAt } from "./tree-vegetation.js";
import { destroyRoad, getRoadAt } from "./roads.js";
import { recordLegacy } from "./legacy.js";
import { applyPoliticalEffects } from "./politics.js";
import {
    GEOLOGY_CAVE_KINDS, GEOLOGY_DEEP_FINDS, GEOLOGY_EVENTS, GEOLOGY_FOSSILS,
    GEOLOGY_FORMATIONS, GEOLOGY_GOODS, GEOLOGY_LIMITS, GEOLOGY_MINERALS,
    GEOLOGY_PROCESSING, GEOLOGY_QUESTS, GEOLOGY_REGIONS, GEOLOGY_REQUIREMENTS,
    GEOLOGY_SOIL_TYPES, GEOLOGY_VERSION, geologyCaveFor, geologyCaveKindById,
    geologyDeepFindById, geologyDepositFor, geologyEventById, geologyGoodById,
    geologyMarkerFor, geologyProcessingFor, geologyProfileAt, geologyQuestById,
    geologyRegionById, geologyRegionFor, geologySoilAreaFor, geologySoilById,
} from "../world/geology.js";

const TILE_LIMIT = GEOLOGY_LIMITS.tileLimit;
const HISTORY_LIMIT = GEOLOGY_LIMITS.history;
const COMPENDIUM_LIMIT = 64;
const HAZARD_LIMIT = 24;
const CAVE_FIND_LIMIT = GEOLOGY_LIMITS.maxChambers;
const DISCOVERY_LIMIT = 12;
const TRADE_HISTORY_LIMIT = 20;
const QUEST_LIMIT = 4;
const COMPENDIUM_KINDS = Object.freeze(["soils", "regions", "formations", "minerals", "fossils", "caves", "discoveries"]);
const HISTORY_ACTIONS = Object.freeze(["prospect", "mine", "terrace", "drain", "flood", "map", "work", "cave", "treat", "collapse", "refine", "trade", "event", "restore", "deepen", "secure", "quest"]);
const HAZARD_KINDS = Object.freeze(["collapse", "sinkhole", "flood", "rockfall", "earthquake", "subsidence", "landslide", "groundwater"]);
const TRADE_DIRECTIONS = Object.freeze(["import", "export"]);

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

function hash32(seed, a, b, salt = 0) {
    let value = (Number(seed) >>> 0) ^ Math.imul((Number(a) | 0) + 1, 0x9e3779b1)
        ^ Math.imul((Number(b) | 0) + 1, 0x85ebca6b) ^ (Number(salt) >>> 0);
    value = Math.imul(value ^ (value >>> 16), 0x7feb352d);
    value = Math.imul(value ^ (value >>> 15), 0x846ca68b);
    return (value ^ (value >>> 16)) >>> 0;
}

function unit(seed, a, b, salt = 0) {
    return hash32(seed, a, b, salt) / 0x100000000;
}

function emptyCompendium() {
    const compendium = {};
    for (const kind of COMPENDIUM_KINDS) compendium[kind] = [];
    return compendium;
}

function emptyIndustry() {
    return {
        ore: {}, metal: 0, materials: 0, fuel: 0, tools: 0, arms: 0,
        luxury: 0, knowledge: 0, processed: 0, refined: 0, lastYear: 0,
    };
}

function emptyTrade() {
    return { contracts: [], history: [], lastYear: 0, priceFactor: 1 };
}

function emptyModel(seed = 1) {
    return {
        version: GEOLOGY_VERSION,
        seed: Math.max(1, Math.floor(number(seed, 1))),
        year: Math.max(1, Math.floor(number(state.year, 1))),
        prospected: 0,
        mapped: 0,
        mined: 0,
        terraced: 0,
        drained: 0,
        worksOpened: 0,
        worksCollapsed: 0,
        treatments: 0,
        caveExpeditions: 0,
        deepExpeditions: 0,
        revision: 0,
        tiles: {},
        compendium: emptyCompendium(),
        hazards: [],
        history: [],
        industry: emptyIndustry(),
        trade: emptyTrade(),
        discoveries: [],
        quests: [],
        lastResult: null,
    };
}

function validModel(model) {
    return Boolean(model && model.version === GEOLOGY_VERSION
        && model.tiles && typeof model.tiles === "object" && !Array.isArray(model.tiles));
}

function normaliseIndustry(raw) {
    const industry = emptyIndustry();
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return industry;
    for (const key of ["metal", "materials", "fuel", "tools", "arms", "luxury", "knowledge", "processed", "refined", "lastYear"]) {
        industry[key] = clamp(Math.floor(number(raw[key])), 0, GEOLOGY_LIMITS.industryStockLimit);
    }
    const ore = raw.ore && typeof raw.ore === "object" && !Array.isArray(raw.ore) ? raw.ore : {};
    for (const [id, value] of Object.entries(ore)) {
        if (!GEOLOGY_MINERALS[id]) continue;
        const amount = clamp(Math.floor(number(value)), 0, GEOLOGY_LIMITS.industryStockLimit);
        if (amount > 0) industry.ore[id] = amount;
    }
    return industry;
}

function normaliseTrade(raw) {
    const trade = emptyTrade();
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return trade;
    trade.lastYear = clamp(Math.floor(number(raw.lastYear)), 0, 100000);
    trade.priceFactor = clamp(number(raw.priceFactor, 1), 0.6, 1.6);
    const contracts = Array.isArray(raw.contracts) ? raw.contracts : [];
    for (const entry of contracts.slice(-GEOLOGY_LIMITS.contractLimit * 3)) {
        if (!entry || typeof entry !== "object") continue;
        const mineral = GEOLOGY_MINERALS[entry.mineralId];
        if (!mineral || !TRADE_DIRECTIONS.includes(entry.direction)) continue;
        trade.contracts.push({
            id: String(entry.id || (entry.mineralId + ":" + entry.regionId)).slice(0, 80),
            regionId: String(entry.regionId || "").slice(0, 40),
            regionLabelDe: String(entry.regionLabelDe || entry.regionId || "").slice(0, 64),
            mineralId: String(entry.mineralId).slice(0, 32),
            labelDe: String(entry.labelDe || mineral.labelDe).slice(0, 48),
            direction: entry.direction,
            amount: clamp(Math.floor(number(entry.amount, 5)), 1, 20),
            price: clamp(number(entry.price, 4), 0.5, 40),
            startYear: clamp(Math.floor(number(entry.startYear, state.year || 1)), 1, 100000),
            endYear: clamp(Math.floor(number(entry.endYear, (state.year || 1) + GEOLOGY_LIMITS.contractYears)), 1, 100000),
            delivered: clamp(Math.floor(number(entry.delivered)), 0, 1000000),
            goldPaid: clamp(Math.floor(number(entry.goldPaid)), 0, 1000000),
            goldEarned: clamp(Math.floor(number(entry.goldEarned)), 0, 1000000),
            missed: clamp(Math.floor(number(entry.missed)), 0, 100),
            status: ["active", "expired", "failed", "cancelled"].includes(entry.status) ? entry.status : "active",
            lastNote: String(entry.lastNote || "").slice(0, 120),
        });
    }
    trade.history = (Array.isArray(raw.history) ? raw.history : []).slice(-TRADE_HISTORY_LIMIT).map(entry => ({
        year: clamp(Math.floor(number(entry.year, 1)), 1, 100000),
        label: String(entry.label || "").slice(0, 64),
        note: String(entry.note || "").slice(0, 120),
        ok: Boolean(entry.ok),
    }));
    return trade;
}

function normaliseDiscoveries(raw) {
    const result = [];
    const seen = new Set();
    for (const entry of Array.isArray(raw) ? raw : []) {
        if (!entry || typeof entry !== "object") continue;
        const id = String(entry.id || "").slice(0, 40);
        if (!id || seen.has(id) || !geologyDeepFindById(id)) continue;
        seen.add(id);
        result.push({
            id,
            labelDe: String(entry.labelDe || geologyDeepFindById(id).labelDe).slice(0, 64),
            year: clamp(Math.floor(number(entry.year, 1)), 1, 100000),
            x: Math.floor(number(entry.x)), y: Math.floor(number(entry.y)),
            chamber: clamp(Math.floor(number(entry.chamber)), -GEOLOGY_LIMITS.maxCaveDepth, GEOLOGY_LIMITS.maxChambers),
            noteDe: String(entry.noteDe || geologyDeepFindById(id).noteDe).slice(0, 160),
        });
        if (result.length >= DISCOVERY_LIMIT) break;
    }
    return result;
}

function normaliseQuests(raw) {
    const result = [];
    const seen = new Set();
    for (const entry of Array.isArray(raw) ? raw : []) {
        if (!entry || typeof entry !== "object") continue;
        const definition = geologyQuestById(entry.id);
        if (!definition || seen.has(definition.id)) continue;
        seen.add(definition.id);
        result.push({
            id: definition.id,
            status: ["available", "resolved"].includes(entry.status) ? entry.status : "available",
            choice: definition.choices.some(choice => choice.id === entry.choice) ? entry.choice : null,
            year: clamp(Math.floor(number(entry.year, 1)), 1, 100000),
            resolvedYear: clamp(Math.floor(number(entry.resolvedYear)), 0, 100000),
        });
        if (result.length >= QUEST_LIMIT) break;
    }
    return result;
}

function normaliseCompendium(raw) {
    const compendium = emptyCompendium();
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return compendium;
    for (const kind of COMPENDIUM_KINDS) {
        const seen = new Set();
        const entries = Array.isArray(raw[kind]) ? raw[kind] : [];
        for (const entry of entries) {
            if (!entry || typeof entry !== "object") continue;
            const id = String(entry.id || "").slice(0, 48);
            if (!id || seen.has(id)) continue;
            seen.add(id);
            compendium[kind].push({ id, labelDe: String(entry.labelDe || id).slice(0, 64) });
            if (compendium[kind].length >= COMPENDIUM_LIMIT) break;
        }
    }
    return compendium;
}

function migrateV1(snapshot) {
    const model = emptyModel(snapshot?.seed || state.worldSeed);
    model.year = clamp(Math.floor(number(snapshot?.year, state.year || 1)), 1, 100000);
    model.prospected = clamp(Math.floor(number(snapshot?.prospected)), 0, 1000000);
    model.mined = clamp(Math.floor(number(snapshot?.mined)), 0, 1000000);
    model.terraced = clamp(Math.floor(number(snapshot?.terraced)), 0, 1000000);
    model.drained = clamp(Math.floor(number(snapshot?.drained)), 0, 1000000);
    model.revision = clamp(Math.floor(number(snapshot?.revision)), 0, 1000000);
    for (const [key, record] of Object.entries(snapshot?.tiles || {})) {
        if (!validKey(key) || !record || typeof record !== "object") continue;
        model.tiles[key] = {
            prospected: Boolean(record.prospected),
            prospectYear: clamp(Math.floor(number(record.prospectYear)), 0, 100000),
            surveyed: false,
            surveyYear: 0,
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
            caveMapped: 0,
            caveDepth: 0,
            caveFinds: [],
            works: null,
            treatments: {},
            security: 0,
            restoredYear: 0,
            lastHazardYear: 0,
            lastWorkYear: 0,
        };
    }
    model.history = (Array.isArray(snapshot?.history) ? snapshot.history : []).slice(-HISTORY_LIMIT);
    return model;
}

export function ensureGeology() {
    if (state.geology?.version === 1) {
        state.geology = migrateV1(state.geology);
    } else if (state.geology?.version === 2) {
        // A v2 save keeps every tile, work, cave and compendium entry; the v3
        // fields start empty and are filled as the player builds the chain.
        restoreGeology({ ...state.geology, version: GEOLOGY_VERSION });
    }
    if (validModel(state.geology)) {
        // A v3 fixture or a hand-built state from an older test may predate the
        // industry block. Fill only the missing bounded fields; never replace
        // existing tiles, works or history.
        if (!state.geology.industry) state.geology.industry = emptyIndustry();
        if (!state.geology.trade) state.geology.trade = emptyTrade();
        if (!Array.isArray(state.geology.discoveries)) state.geology.discoveries = [];
        if (!Array.isArray(state.geology.quests)) state.geology.quests = [];
        return state.geology;
    }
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
            prospected: false, prospectYear: 0, mapped: false, surveyYear: 0,
            mined: 0, exhausted: false, lastMineYear: 0,
            terrace: null, drainage: null, silt: 0, scar: 0,
            caveSurveyed: false, caveMapped: 0, caveDepth: 0, caveFinds: [],
            works: null, treatments: {}, security: 0, restoredYear: 0,
            lastHazardYear: 0, lastWorkYear: 0,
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
            number(record.surveyYear),
            number(record.lastMineYear),
            number(record.terrace?.year),
            number(record.drainage?.year),
            number(record.works?.openedYear),
            number(record.lastWorkYear),
            number(record.cave?.lastYear),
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
        action: HISTORY_ACTIONS.includes(entry.action) ? entry.action : "prospect",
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

function pushHazard(model, entry) {
    if (!Array.isArray(model.hazards)) model.hazards = [];
    const kind = HAZARD_KINDS.includes(entry.kind) ? entry.kind : "collapse";
    const definition = geologyEventById(kind);
    const event = {
        id: String(entry.id || (kind + ":" + Math.floor(number(entry.x)) + ":" + Math.floor(number(entry.y)) + ":" + number(entry.year))).slice(0, 80),
        kind,
        year: Math.max(1, Math.floor(number(entry.year, state.year || 1))),
        x: Math.floor(number(entry.x)),
        y: Math.floor(number(entry.y)),
        label: String(entry.label || definition.labelDe).slice(0, 64),
        note: String(entry.note || definition.noteDe).slice(0, 160),
        severity: clamp(number(entry.severity, 1), 0.2, 1),
        active: entry.active !== false,
        repairedYear: clamp(Math.floor(number(entry.repairedYear)), 0, 100000),
        repairCost: entry.repairCost && typeof entry.repairCost === "object" ? entry.repairCost : definition.repairCost,
        preventionDe: String(entry.preventionDe || definition.preventionDe).slice(0, 160),
        effectDe: String(entry.effectDe || definition.repairDe).slice(0, 160),
    };
    model.hazards.push(event);
    if (model.hazards.length > HAZARD_LIMIT) model.hazards = model.hazards.slice(-HAZARD_LIMIT);
    model.lastHazard = event;
    return event;
}

function discover(model, kind, id, labelDe) {
    if (!model.compendium) model.compendium = emptyCompendium();
    const list = model.compendium[kind];
    if (!Array.isArray(list) || !id) return false;
    if (list.some(entry => entry.id === id) || list.length >= COMPENDIUM_LIMIT) return false;
    list.push({ id: String(id).slice(0, 48), labelDe: String(labelDe || id).slice(0, 64) });
    return true;
}

function discoverProfile(model, profile) {
    if (!profile) return 0;
    let added = 0;
    if (discover(model, "soils", profile.soil?.id, profile.soil?.labelDe)) added++;
    if (discover(model, "regions", profile.region?.id, profile.region?.labelDe)) added++;
    for (const layer of profile.strata?.layers || []) {
        if (discover(model, "formations", layer.formationId, layer.labelDe)) added++;
        if (layer.fossil && discover(model, "fossils", layer.fossil.id, layer.fossil.labelDe)) added++;
    }
    if (profile.deposit && discover(model, "minerals", profile.deposit.id, profile.deposit.labelDe)) added++;
    if (profile.cave && discover(model, "caves", profile.cave.kind, profile.cave.labelDe)) added++;
    return added;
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
        treatments: record?.treatments || null,
        year: Math.max(1, Math.floor(number(state.year, 1))),
        resolution,
    };
}

// ── survey ────────────────────────────────────────────────────

function workKindFor(deposit) {
    return deposit?.vein || deposit?.kind === "ore" ? "mine" : "quarry";
}

function annualWorkOutput(profile, works) {
    if (!profile?.deposit || !works || works.sealed) return 0;
    const levelFactor = [0, 1, 1.55, 2.1][clamp(Math.floor(number(works.level, 1)), 1, 3)] || 1;
    const remaining = Math.max(0, profile.deposit.remaining);
    return Math.min(remaining, Math.round((9 + profile.deposit.richness * 9)
        * levelFactor * clamp(number(works.condition, 1), 0, 1)));
}

function actionsFor(profile, record) {
    const survey = {
        id: "map",
        ok: !record?.mapped,
        reason: record?.mapped ? "Dieses Tile ist bereits kartiert" : "",
        label: record?.mapped ? "KARTIERT" : "KARTIEREN",
        cost: GEOLOGY_LIMITS.mapCost,
    };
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
    const works = record?.works || null;
    const mine = {
        id: "mine",
        ok: Boolean(record?.prospected && deposit && !deposit.exhausted && deposit.resource && !works),
        reason: !deposit ? "Keine Lagerstätte"
            : works ? "Das Bergwerk fördert diese Lagerstätte bereits"
                : !record?.prospected ? "Erst prospektieren, dann abbauen"
                    : deposit.exhausted ? "Lagerstätte ist erschöpft"
                        : !deposit.resource ? "Dieses Vorkommen wird nicht abgebaut"
                            : "",
        label: deposit?.exhausted ? "ERSCHÖPFT" : "ABBAUEN · " + (deposit?.labelDe || "Lagerstätte").toUpperCase(),
        cost: GEOLOGY_LIMITS.mineCost,
        remaining: deposit?.remaining ?? 0,
    };
    const workCost = workKindFor(deposit) === "mine" ? GEOLOGY_LIMITS.workCost.mine : GEOLOGY_LIMITS.workCost.quarry;
    const openMine = {
        id: "openMine",
        ok: Boolean(record?.prospected && deposit && !deposit.exhausted && deposit.resource && !works),
        reason: !deposit ? "Keine Lagerstätte"
            : !record?.prospected ? "Erst prospektieren, dann ein Bergwerk anlegen"
                : deposit.exhausted ? "Lagerstätte ist erschöpft"
                    : !deposit.resource ? "Dieses Vorkommen trägt kein förderbares Gut"
                        : works ? "An diesem Tile steht bereits ein Betrieb"
                            : "",
        label: "BERGWERK ANLEGEN",
        cost: workCost,
        kind: workKindFor(deposit),
    };
    const upgradeMine = {
        id: "upgradeMine",
        ok: Boolean(works && !works.sealed && number(works.level, 1) < GEOLOGY_LIMITS.maxWorksLevel
            && number(works.condition, 1) > 0.35),
        reason: !works ? "Kein Bergwerk vorhanden"
            : works.sealed ? "Das Bergwerk ist verschüttet"
                : number(works.level, 1) >= GEOLOGY_LIMITS.maxWorksLevel ? "Höchste Ausbaustufe erreicht"
                    : number(works.condition, 1) <= 0.35 ? "Erst den Betrieb instand setzen"
                        : "",
        label: works ? "AUSBAUEN · STUFE " + Math.max(1, Math.floor(number(works.level, 1))) + " → "
            + Math.min(GEOLOGY_LIMITS.maxWorksLevel, Math.floor(number(works.level, 1)) + 1) : "AUSBAUEN",
        cost: GEOLOGY_LIMITS.workUpgradeCost,
    };
    const cave = profile.cave;
    const mapped = clamp(Math.floor(number(record?.caveMapped)), 0, cave?.chamberCount || 0);
    const explore = {
        id: "explore",
        ok: Boolean(cave && record?.caveSurveyed && mapped < (cave?.chamberCount || 0)),
        reason: !cave ? "Keine Höhle an diesem Tile"
            : !record?.caveSurveyed ? "Erst prospektieren, dann die Höhle betreten"
                : mapped >= (cave?.chamberCount || 0) ? "Alle Kammern sind kartiert"
                    : "",
        label: cave ? (mapped >= cave.chamberCount ? "HÖHLE KARTIERT" : "HÖHLE ERFORSCHEN · " + mapped + " / " + cave.chamberCount) : "HÖHLE ERFORSCHEN",
        cost: GEOLOGY_LIMITS.caveCost,
        mapped,
        chamberCount: cave?.chamberCount || 0,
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
    return { map: survey, prospect, mine, terrace, drainage, openMine, upgradeMine, explore };
}

function treatmentActionsFor(profile, record) {
    const chemistry = profile.chemistry || {};
    const year = Math.max(1, Math.floor(number(state.year, 1)));
    const entries = record?.treatments || {};
    const lastYear = id => clamp(Math.floor(number(entries?.[id]?.year)), 0, 100000);
    const recent = id => year - lastYear(id) < 2 && lastYear(id) > 0;
    const lime = {
        id: "lime",
        ok: !recent("lime") && number(chemistry.ph, 6.6) < 6.9,
        reason: recent("lime") ? "Zu frisch gekalkt" : number(chemistry.ph, 6.6) >= 6.9 ? "Der pH-Wert braucht keinen Kalk" : "",
        label: "KALKEN",
        cost: GEOLOGY_LIMITS.treatmentCosts.lime,
        effectDe: "pH +" + (round(Math.min(1, 0.7 + (entries?.lime?.applications || 0) * 0.18) * 1.35, 1)) + " · gegen Säure",
    };
    const compost = {
        id: "compost",
        ok: !recent("compost"),
        reason: recent("compost") ? "Der Kompost liegt noch frisch" : "",
        label: "KOMPOSTIEREN",
        cost: GEOLOGY_LIMITS.treatmentCosts.compost,
        effectDe: "N + Humus + Wasserhaltevermögen",
    };
    const marl = {
        id: "marl",
        ok: !recent("marl") && number(chemistry.ph, 6.6) < 7.6,
        reason: recent("marl") ? "Mergel ist bereits eingearbeitet" : number(chemistry.ph, 6.6) >= 7.6 ? "Der Boden ist bereits kalkreich" : "",
        label: "MERGELN",
        cost: GEOLOGY_LIMITS.treatmentCosts.marl,
        effectDe: "pH + Kalk · Tonbindung",
    };
    const gypsum = {
        id: "gypsum",
        ok: !recent("gypsum") && number(chemistry.salinity, 0) > 8,
        reason: recent("gypsum") ? "Gips wirkt noch" : number(chemistry.salinity, 0) <= 8 ? "Kein Salzboden, Gips würde nur Kosten verursachen" : "",
        label: "GIPSEN",
        cost: GEOLOGY_LIMITS.treatmentCosts.gypsum,
        effectDe: "Salz − · pH − · Krume locker",
    };
    const greenManure = {
        id: "greenManure",
        ok: !recent("greenManure"),
        reason: recent("greenManure") ? "Die Gründüngung steht noch" : "",
        label: "GRÜNDÜNGEN",
        cost: GEOLOGY_LIMITS.treatmentCosts.greenManure,
        effectDe: "N + Humus · Erosion −",
    };
    return { lime, compost, marl, gypsum, greenManure };
}

export function geologySurveyAt(x, y) {
    const tx = Math.floor(number(x));
    const ty = Math.floor(number(y));
    const model = ensureGeology();
    const key = tileKey(tx, ty);
    const record = model.tiles[key] || null;
    const profile = geologyProfileAt(tx, ty, geologyContextAt(tx, ty, record));
    profile.surveyed = Boolean(record?.mapped);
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
    if (profile.cave) {
        const mapped = clamp(Math.floor(number(record?.caveMapped)), 0, profile.cave.chamberCount);
        profile.cave.mapped = mapped;
        profile.cave.depth = clamp(Math.floor(number(record?.caveDepth)), 0, GEOLOGY_LIMITS.maxCaveDepth);
        profile.cave.maxDepth = GEOLOGY_LIMITS.maxCaveDepth;
        profile.cave.chambers = profile.cave.chambers.map(chamber => ({
            ...chamber,
            mapped: chamber.index < mapped,
        }));
        profile.cave.finds = Array.isArray(record?.caveFinds) ? record.caveFinds.slice(0, CAVE_FIND_LIMIT) : [];
    }
    profile.security = round(number(record?.security), 2);
    profile.works = record?.works ? {
        kind: record.works.kind,
        level: clamp(Math.floor(number(record.works.level, 1)), 1, GEOLOGY_LIMITS.maxWorksLevel),
        condition: round(number(record.works.condition, 1), 2),
        openedYear: Math.max(0, Math.floor(number(record.works.openedYear))),
        produced: Math.max(0, Math.floor(number(record.works.produced))),
        refined: Math.max(0, Math.floor(number(record.works.refined))),
        chain: clamp(Math.floor(number(record.works.chain, 1)), 1, 3),
        mode: record.works.mode === "refine" ? "refine" : "sell",
        sealed: Boolean(record.works.sealed),
        restored: Boolean(record.works.restored),
        restoredYear: Math.max(0, Math.floor(number(record.works.restoredYear))),
        mineral: String(record.works.mineral || ""),
        annualOutput: annualWorkOutput(profile, record.works),
    } : null;
    profile.treatmentHistory = Object.fromEntries(Object.entries(record?.treatments || {}).map(([id, entry]) => [id, {
        year: clamp(Math.floor(number(entry?.year)), 0, 100000),
        applications: clamp(Math.floor(number(entry?.applications, 1)), 1, 9),
    }]));
    profile.actions = { ...actionsFor(profile, record), treatments: treatmentActionsFor(profile, record) };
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
                specialtyDe: region.specialtyDe || "",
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
        const profile = geologyProfileAt(tx, ty, { ...geologyContextAt(tx, ty, record), lean: true });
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
            industryGrowth: Math.max(1, number(geologyIndustryEffects().farmGrowth, 1)),
            chemistryIndex: profile.chemistry.fertilityIndex,
            ph: profile.chemistry.ph,
            humusPct: profile.chemistry.humusPct,
            salinity: profile.chemistry.salinity,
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
            terrace: false, drainage: false, silt: 0, industryGrowth: 1, chemistryIndex: 50,
            ph: 6.6, humusPct: 1.5, salinity: 0, noteDe: "Boden nicht vermessen",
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
            formation: profile.formation?.labelDe || "",
            ...profile.construction,
        };
    } catch {
        return {
            ok: false, soilId: "loam", soilLabelDe: "Lehm", regionId: "loess-plateau",
            formation: "", bearing: 0.6, workFactor: 1, foundation: "broad-footing",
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

export function mapGeologyAt(x, y) {
    const model = ensureGeology();
    const tx = Math.floor(number(x));
    const ty = Math.floor(number(y));
    const record = recordFor(model, tx, ty);
    if (!record) return applyResult(model, { ok: false, reason: "Der geologische Ledger ist voll" });
    if (record.mapped) return applyResult(model, { ok: false, reason: "Dieses Tile ist bereits kartiert" });
    if (!charge(GEOLOGY_LIMITS.mapCost)) {
        return applyResult(model, { ok: false, reason: "Nicht genug Gold für die Kartierung (" + costLabel(GEOLOGY_LIMITS.mapCost) + ")" });
    }
    const profile = geologyProfileAt(tx, ty, geologyContextAt(tx, ty, record));
    record.mapped = true;
    record.surveyYear = Math.max(1, Math.floor(number(state.year, 1)));
    model.mapped += 1;
    const discovered = discoverProfile(model, profile);
    const parts = [profile.soil.labelDe, profile.region.labelDe, profile.formation?.labelDe].filter(Boolean);
    if (profile.strata?.fossils?.length) parts.push(profile.strata.fossils.map(fossil => fossil.labelDe).join(", "));
    const message = "KARTIERUNG · " + parts.join(" · ") + (discovered ? " · " + discovered + " NEUE EINTRÄGE" : "");
    pushHistory(model, {
        action: "map", year: state.year, dayOfYear: state.dayOfYear, x: tx, y: ty,
        label: profile.formation?.labelDe || profile.soil.labelDe, amount: discovered, note: message,
    });
    addLog(message, "#8d7a4e", "geology");
    bumpVisual();
    return applyResult(model, {
        ok: true, action: "map", x: tx, y: ty, message,
        discovered, strata: profile.strata, chemistry: profile.chemistry, cost: GEOLOGY_LIMITS.mapCost,
    });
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
    record.mapped = true;
    record.surveyYear = Math.max(1, Math.floor(number(state.year, 1)));
    if (profile.cave) record.caveSurveyed = true;
    model.prospected += 1;
    const discovered = discoverProfile(model, profile);
    const parts = [];
    if (profile.deposit) {
        parts.push(profile.deposit.labelDe + " · " + profile.deposit.reserve + " " + profile.deposit.unit
            + " · " + profile.deposit.depthM + " m tief" + (profile.deposit.vein ? " · Erzader" : ""));
    }
    if (profile.cave) parts.push(profile.cave.labelDe + " · " + profile.cave.chamberCount + " Kammern");
    const message = "PROSPEKTION · " + parts.join(" · ");
    pushHistory(model, {
        action: "prospect", year: state.year, dayOfYear: state.dayOfYear, x: tx, y: ty,
        label: profile.deposit?.labelDe || profile.cave?.labelDe || "Prospektion",
        amount: profile.deposit?.reserve || 0, note: message,
    });
    addLog(message, "#8d7a4e", "geology");
    bumpVisual();
    return applyResult(model, {
        ok: true, action: "prospect", x: tx, y: ty, message,
        deposit: profile.deposit, cave: profile.cave, discovered, cost: GEOLOGY_LIMITS.prospectCost,
    });
}

export function mineGeologyAt(x, y) {
    const model = ensureGeology();
    const tx = Math.floor(number(x));
    const ty = Math.floor(number(y));
    const record = recordFor(model, tx, ty);
    if (!record) return applyResult(model, { ok: false, reason: "Der geologische Ledger ist voll" });
    if (!record.prospected) return applyResult(model, { ok: false, reason: "Erst prospektieren, dann abbauen" });
    if (record.works && !record.works.sealed) {
        return applyResult(model, { ok: false, reason: "Das Bergwerk fördert diese Lagerstätte bereits" });
    }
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
    discoverProfile(model, profile);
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

export function openMineGeologyAt(x, y) {
    const model = ensureGeology();
    const tx = Math.floor(number(x));
    const ty = Math.floor(number(y));
    const record = recordFor(model, tx, ty);
    if (!record) return applyResult(model, { ok: false, reason: "Der geologische Ledger ist voll" });
    if (!record.prospected) return applyResult(model, { ok: false, reason: "Erst prospektieren, dann ein Bergwerk anlegen" });
    if (record.works) return applyResult(model, { ok: false, reason: "An diesem Tile steht bereits ein Betrieb" });
    const survey = geologySurveyAt(tx, ty);
    const profile = survey.sample;
    const deposit = profile.deposit;
    if (!deposit) return applyResult(model, { ok: false, reason: "Keine Lagerstätte an diesem Tile" });
    if (deposit.exhausted) return applyResult(model, { ok: false, reason: "Die Lagerstätte ist erschöpft" });
    if (!deposit.resource) return applyResult(model, { ok: false, reason: "Dieses Vorkommen trägt kein förderbares Gut" });
    const kind = workKindFor(deposit);
    const cost = kind === "mine" ? GEOLOGY_LIMITS.workCost.mine : GEOLOGY_LIMITS.workCost.quarry;
    if (!charge(cost)) {
        return applyResult(model, { ok: false, reason: "Nicht genug Material für den Betrieb (" + costLabel(cost) + ")" });
    }
    const year = Math.max(1, Math.floor(number(state.year, 1)));
    record.works = {
        kind, mineral: deposit.id, level: 1, condition: 1,
        openedYear: year, produced: 0, sealed: false,
    };
    record.lastWorkYear = year;
    model.worksOpened += 1;
    discoverProfile(model, profile);
    const message = (kind === "mine" ? "BERGWERK ERÖFFNET" : "STEINBRUCH ERÖFFNET") + " · "
        + deposit.labelDe + " · Jahresförderung " + annualWorkOutput(profile, record.works)
        + " " + deposit.unit;
    pushHistory(model, {
        action: "work", year: state.year, dayOfYear: state.dayOfYear, x: tx, y: ty,
        label: (kind === "mine" ? "Bergwerk " : "Steinbruch ") + deposit.labelDe, amount: 0, note: message,
    });
    addLog(message, "#8d7a4e", "geology");
    bumpVisual();
    return applyResult(model, {
        ok: true, action: "openMine", x: tx, y: ty, message, works: geologySurveyAt(tx, ty).sample.works, cost,
    });
}

export function upgradeMineGeologyAt(x, y) {
    const model = ensureGeology();
    const tx = Math.floor(number(x));
    const ty = Math.floor(number(y));
    const record = recordFor(model, tx, ty);
    if (!record) return applyResult(model, { ok: false, reason: "Der geologische Ledger ist voll" });
    const works = record.works;
    if (!works) return applyResult(model, { ok: false, reason: "Kein Bergwerk vorhanden" });
    if (works.sealed) return applyResult(model, { ok: false, reason: "Das Bergwerk ist verschüttet" });
    if (number(works.level, 1) >= GEOLOGY_LIMITS.maxWorksLevel) {
        return applyResult(model, { ok: false, reason: "Höchste Ausbaustufe erreicht" });
    }
    if (number(works.condition, 1) <= 0.35) {
        return applyResult(model, { ok: false, reason: "Erst den Betrieb instand setzen" });
    }
    const cost = GEOLOGY_LIMITS.workUpgradeCost;
    if (!charge(cost)) {
        return applyResult(model, { ok: false, reason: "Nicht genug Material für den Ausbau (" + costLabel(cost) + ")" });
    }
    works.level = clamp(Math.floor(number(works.level, 1)) + 1, 1, GEOLOGY_LIMITS.maxWorksLevel);
    works.condition = clamp(number(works.condition, 1) + 0.08, 0, 1);
    record.lastWorkYear = Math.max(1, Math.floor(number(state.year, 1)));
    const profile = geologySurveyAt(tx, ty).sample;
    const message = "BERGWERK AUSGEBAUT · STUFE " + works.level + " · Jahresförderung "
        + (profile.works?.annualOutput || 0) + " " + (profile.deposit?.unit || "t");
    pushHistory(model, {
        action: "work", year: state.year, dayOfYear: state.dayOfYear, x: tx, y: ty,
        label: "Ausbau Stufe " + works.level, amount: 0, note: message,
    });
    addLog(message, "#8d7a4e", "geology");
    bumpVisual();
    return applyResult(model, { ok: true, action: "upgradeMine", x: tx, y: ty, message, works: profile.works, cost });
}

export function repairMineGeologyAt(x, y) {
    const model = ensureGeology();
    const tx = Math.floor(number(x));
    const ty = Math.floor(number(y));
    const record = recordFor(model, tx, ty);
    if (!record) return applyResult(model, { ok: false, reason: "Der geologische Ledger ist voll" });
    const works = record.works;
    if (!works) return applyResult(model, { ok: false, reason: "Kein Bergwerk vorhanden" });
    if (works.sealed) return applyResult(model, { ok: false, reason: "Das Bergwerk ist verschüttet" });
    if (number(works.condition, 1) >= 0.9) return applyResult(model, { ok: false, reason: "Der Betrieb ist in gutem Zustand" });
    const cost = {
        wood: Math.max(2, Math.round(6 * (1 - number(works.condition, 1)))),
        stone: Math.max(2, Math.round(5 * (1 - number(works.condition, 1)))),
        gold: 3,
    };
    if (!charge(cost)) {
        return applyResult(model, { ok: false, reason: "Nicht genug Material für die Instandsetzung (" + costLabel(cost) + ")" });
    }
    works.condition = 1;
    record.lastWorkYear = Math.max(1, Math.floor(number(state.year, 1)));
    const message = "BERGWERK INSTAND GESETZT · " + (record.works.kind === "mine" ? "Schacht und Strecken" : "Bruchwand und Wege") + " tragen wieder";
    pushHistory(model, {
        action: "work", year: state.year, dayOfYear: state.dayOfYear, x: tx, y: ty,
        label: "Instandsetzung", amount: 0, note: message,
    });
    addLog(message, "#8d7a4e", "geology");
    bumpVisual();
    return applyResult(model, { ok: true, action: "repairMine", x: tx, y: ty, message, cost });
}

export function buildSmelterGeologyAt(x, y) {
    const model = ensureGeology();
    const tx = Math.floor(number(x));
    const ty = Math.floor(number(y));
    const record = recordFor(model, tx, ty);
    if (!record) return applyResult(model, { ok: false, reason: "Der geologische Ledger ist voll" });
    const works = record.works;
    if (!works) return applyResult(model, { ok: false, reason: "Kein Betrieb vorhanden" });
    if (works.sealed) return applyResult(model, { ok: false, reason: "Der Betrieb ist stillgelegt" });
    if (number(works.chain, 1) >= 2) return applyResult(model, { ok: false, reason: "Die erste Veredelungsstufe steht bereits" });
    const survey = geologySurveyAt(tx, ty);
    const deposit = survey.sample.deposit;
    const processing = geologyProcessingFor(deposit?.kind);
    if (!deposit || !processing.stage2) return applyResult(model, { ok: false, reason: "Diese Lagerstätte lässt sich nicht veredeln" });
    if (!charge(GEOLOGY_LIMITS.smelterCost)) {
        return applyResult(model, { ok: false, reason: "Nicht genug Material für die Veredelung (" + costLabel(GEOLOGY_LIMITS.smelterCost) + ")" });
    }
    works.chain = 2;
    works.mode = "refine";
    works.condition = clamp(number(works.condition, 1) + 0.05, 0, 1);
    refreshQuests(model);
    record.lastWorkYear = Math.max(1, Math.floor(number(state.year, 1)));
    const message = (deposit.kind === "ore" || deposit.kind === "gem" ? "SCHMELZE GEBAUT" : deposit.kind === "coal" || deposit.kind === "peat" ? "BRENNOFEN GEBAUT" : "STEINSÄGE GEBAUT")
        + " · " + deposit.labelDe + " wird zu: " + (GEOLOGY_GOODS[processing.stage2]?.labelDe || processing.stage2);
    pushHistory(model, { action: "refine", year: state.year, dayOfYear: state.dayOfYear, x: tx, y: ty, label: "Veredelung Stufe 2", amount: 0, note: message });
    addLog(message, "#b08a5a", "geology");
    model.revision += 1;
    bumpVisual();
    return applyResult(model, { ok: true, action: "buildSmelter", x: tx, y: ty, message, cost: GEOLOGY_LIMITS.smelterCost, works: geologySurveyAt(tx, ty).sample.works });
}

export function buildWorkshopGeologyAt(x, y) {
    const model = ensureGeology();
    const tx = Math.floor(number(x));
    const ty = Math.floor(number(y));
    const record = recordFor(model, tx, ty);
    if (!record) return applyResult(model, { ok: false, reason: "Der geologische Ledger ist voll" });
    const works = record.works;
    if (!works) return applyResult(model, { ok: false, reason: "Kein Betrieb vorhanden" });
    if (works.sealed) return applyResult(model, { ok: false, reason: "Der Betrieb ist stillgelegt" });
    if (number(works.chain, 1) < 2) return applyResult(model, { ok: false, reason: "Erst die Schmelze oder Steinsäge bauen" });
    if (number(works.chain, 1) >= 3) return applyResult(model, { ok: false, reason: "Die Werkstatt steht bereits" });
    if (!charge(GEOLOGY_LIMITS.workshopCost)) {
        return applyResult(model, { ok: false, reason: "Nicht genug Material für die Werkstatt (" + costLabel(GEOLOGY_LIMITS.workshopCost) + ")" });
    }
    works.chain = 3;
    works.mode = "refine";
    refreshQuests(model);
    record.lastWorkYear = Math.max(1, Math.floor(number(state.year, 1)));
    const survey = geologySurveyAt(tx, ty);
    const message = "WERKSTATT GEBAUT · " + (survey.sample.deposit?.labelDe || "Betrieb")
        + " verarbeitet jetzt zu: " + (GEOLOGY_GOODS[geologyProcessingFor(survey.sample.deposit?.kind).stage3]?.labelDe || "Fertigware");
    pushHistory(model, { action: "refine", year: state.year, dayOfYear: state.dayOfYear, x: tx, y: ty, label: "Werkstatt Stufe 3", amount: 0, note: message });
    addLog(message, "#b08a5a", "geology");
    model.revision += 1;
    bumpVisual();
    return applyResult(model, { ok: true, action: "buildWorkshop", x: tx, y: ty, message, cost: GEOLOGY_LIMITS.workshopCost, works: survey.sample.works });
}

export function setWorksModeGeologyAt(x, y, mode = "sell") {
    const model = ensureGeology();
    const tx = Math.floor(number(x));
    const ty = Math.floor(number(y));
    const record = recordFor(model, tx, ty);
    if (!record) return applyResult(model, { ok: false, reason: "Der geologische Ledger ist voll" });
    const works = record.works;
    if (!works) return applyResult(model, { ok: false, reason: "Kein Betrieb vorhanden" });
    if (works.sealed) return applyResult(model, { ok: false, reason: "Der Betrieb ist stillgelegt" });
    if (!["sell", "refine"].includes(mode)) return applyResult(model, { ok: false, reason: "Unbekannter Betriebsmodus" });
    if (mode === "refine" && number(works.chain, 1) < 2) {
        return applyResult(model, { ok: false, reason: "Erst Schmelze oder Steinsäge bauen" });
    }
    works.mode = mode;
    record.lastWorkYear = Math.max(1, Math.floor(number(state.year, 1)));
    const message = mode === "refine"
        ? "VEREDELUNG EINGESTELLT · Die Jahresförderung bleibt im Betrieb und wird weiterverarbeitet"
        : "VERKAUF EINGESTELLT · Die Jahresförderung geht direkt in die bestehende Schatzkammer";
    pushHistory(model, { action: "refine", year: state.year, dayOfYear: state.dayOfYear, x: tx, y: ty, label: mode === "refine" ? "Veredelung" : "Verkauf", amount: 0, note: message });
    addLog(message, "#b08a5a", "geology");
    model.revision += 1;
    return applyResult(model, { ok: true, action: "setWorksMode", x: tx, y: ty, message, mode });
}

export function restoreWorksGeologyAt(x, y) {
    const model = ensureGeology();
    const tx = Math.floor(number(x));
    const ty = Math.floor(number(y));
    const record = recordFor(model, tx, ty);
    if (!record) return applyResult(model, { ok: false, reason: "Der geologische Ledger ist voll" });
    const works = record.works;
    if (!works) return applyResult(model, { ok: false, reason: "Kein Betrieb vorhanden" });
    if (!works.sealed) return applyResult(model, { ok: false, reason: "Der Betrieb läuft noch; erst stilllegen oder erschöpfen" });
    if (works.restored) return applyResult(model, { ok: false, reason: "Der Betrieb ist bereits renaturiert" });
    const cost = { wood: 8, food: 6, gold: 5 };
    if (!charge(cost)) return applyResult(model, { ok: false, reason: "Nicht genug Material für die Renaturierung (" + costLabel(cost) + ")" });
    works.restored = true;
    works.restoredYear = Math.max(1, Math.floor(number(state.year, 1)));
    record.restoredYear = works.restoredYear;
    record.scar = round(clamp(number(record.scar) - 0.42, 0, 1), 2);
    record.silt = round(clamp(number(record.silt) + 0.35, 0, 5), 2);
    record.lastWorkYear = works.restoredYear;
    const message = "RENATURIERT · " + (record.works.kind === "mine" ? "Schacht verfüllt" : "Bruchwand gesichert")
        + " · Abbaunarbe " + Math.round(number(record.scar) * 100) + "% · Boden erhält Schlamm und Zeit";
    pushHistory(model, { action: "restore", year: state.year, dayOfYear: state.dayOfYear, x: tx, y: ty, label: "Renaturierung", amount: 0, note: message });
    addLog(message, "#7b8a5a", "geology");
    recordLegacy("geology", "A worked ground restored", message, { importance: 1 });
    model.revision += 1;
    bumpVisual();
    return applyResult(model, { ok: true, action: "restoreWorks", x: tx, y: ty, message, cost, restoredYear: works.restoredYear });
}

export function secureGeologyAt(x, y) {
    const model = ensureGeology();
    const tx = Math.floor(number(x));
    const ty = Math.floor(number(y));
    const record = recordFor(model, tx, ty);
    if (!record) return applyResult(model, { ok: false, reason: "Der geologische Ledger ist voll" });
    if (!record.works && !record.terrace?.active && !record.prospected) {
        return applyResult(model, { ok: false, reason: "Hier gibt es noch nichts zu sichern" });
    }
    if (number(record.security) >= 0.75) return applyResult(model, { ok: false, reason: "Die Sicherung ist bereits stark" });
    if (!charge(GEOLOGY_LIMITS.securityCost)) {
        return applyResult(model, { ok: false, reason: "Nicht genug Material für die Sicherung (" + costLabel(GEOLOGY_LIMITS.securityCost) + ")" });
    }
    record.security = round(clamp(number(record.security) + 0.30, 0, 0.85), 2);
    record.lastWorkYear = Math.max(1, Math.floor(number(state.year, 1)));
    const message = "SICHERUNG · Stützen, Dränage und Hangbefestigung senken das Risiko auf " + Math.round((1 - record.security) * 100) + "%";
    pushHistory(model, { action: "secure", year: state.year, dayOfYear: state.dayOfYear, x: tx, y: ty, label: "Sicherung", amount: 0, note: message });
    addLog(message, "#8d7a4e", "geology");
    model.revision += 1;
    bumpVisual();
    return applyResult(model, { ok: true, action: "secure", x: tx, y: ty, message, security: record.security, cost: GEOLOGY_LIMITS.securityCost });
}

function availableDeepFinds(model) {
    const seen = new Set((model.discoveries || []).map(entry => entry.id));
    return GEOLOGY_DEEP_FINDS.filter(entry => !seen.has(entry.id));
}

function applyDeepFind(model, record, find, year, tx, ty, chamber = -1) {
    if (!find) return null;
    const already = (model.discoveries || []).some(entry => entry.id === find.id);
    const discovery = {
        id: find.id, labelDe: find.labelDe, year, x: tx, y: ty, chamber,
        noteDe: find.noteDe,
    };
    if (!already) {
        if (!Array.isArray(model.discoveries)) model.discoveries = [];
        model.discoveries.push(discovery);
        if (model.discoveries.length > DISCOVERY_LIMIT) model.discoveries = model.discoveries.slice(-DISCOVERY_LIMIT);
        industryAdd(model.industry, "knowledge", find.knowledge);
        if (find.good) industryAdd(model.industry, find.good, find.amount);
        discover(model, "discoveries", find.id, find.labelDe);
        try {
            recordLegacy("discovery", find.labelDe.toUpperCase(), find.noteDe, { importance: find.prestige >= 3 ? 2 : 1 });
        } catch { /* legacy is optional in fixtures */ }
    } else {
        industryAdd(model.industry, "knowledge", 1);
    }
    if (!Array.isArray(record.caveFinds)) record.caveFinds = [];
    record.caveFinds.push({ chamber, labelDe: find.labelDe, amount: 1, year, deep: true, discoveryId: find.id });
    if (record.caveFinds.length > CAVE_FIND_LIMIT) record.caveFinds = record.caveFinds.slice(-CAVE_FIND_LIMIT);
    refreshQuests(model);
    model.revision += 1;
    return discovery;
}

function rollCaveDiscovery(model, record, cave, mapped, year, tx, ty) {
    const seed = Math.max(1, Math.floor(number(state.worldSeed, 1)));
    if (unit(seed, tx, ty, 920 + mapped + year) > 0.30) return null;
    const available = availableDeepFinds(model);
    const pool = available.length ? available : GEOLOGY_DEEP_FINDS;
    const find = pool[Math.floor(unit(seed, tx, ty, 940 + mapped) * pool.length) % pool.length];
    return applyDeepFind(model, record, find, year, tx, ty, mapped);
}

export function exploreCaveGeologyAt(x, y) {
    const model = ensureGeology();
    const tx = Math.floor(number(x));
    const ty = Math.floor(number(y));
    const record = recordFor(model, tx, ty);
    if (!record) return applyResult(model, { ok: false, reason: "Der geologische Ledger ist voll" });
    const survey = geologySurveyAt(tx, ty);
    const cave = survey.sample.cave;
    if (!cave) return applyResult(model, { ok: false, reason: "Keine Höhle an diesem Tile" });
    if (!record.caveSurveyed) return applyResult(model, { ok: false, reason: "Erst prospektieren, dann die Höhle betreten" });
    const mapped = clamp(Math.floor(number(record.caveMapped)), 0, cave.chamberCount);
    if (mapped >= cave.chamberCount) return applyResult(model, { ok: false, reason: "Alle Kammern sind kartiert" });
    if (!charge(GEOLOGY_LIMITS.caveCost)) {
        return applyResult(model, { ok: false, reason: "Nicht genug Ausrüstung für die Höhlenfahrt (" + costLabel(GEOLOGY_LIMITS.caveCost) + ")" });
    }
    const chamber = cave.chambers[mapped];
    const year = Math.max(1, Math.floor(number(state.year, 1)));
    const seed = Math.max(1, Math.floor(number(state.worldSeed, 1)));
    const accident = unit(seed, tx, ty, 300 + mapped + year) < chamber.hazard * 0.14;
    record.caveMapped = mapped + 1;
    record.caveSurveyed = true;
    model.caveExpeditions += 1;
    if (!Array.isArray(record.caveFinds)) record.caveFinds = [];
    let find = null;
    let discovery = null;
    let loot = 0;
    if (!accident && chamber.find) {
        const mineral = GEOLOGY_MINERALS[chamber.find];
        if (mineral) {
            loot = mineral.resource === "stone"
                ? 2 + Math.round(unit(seed, tx, ty, 320 + mapped) * 4)
                : 2 + Math.round(unit(seed, tx, ty, 320 + mapped) * 6);
            if (mineral.resource) addResource(mineral.resource, loot);
            find = { id: mineral.id, labelDe: mineral.labelDe, amount: loot, resource: mineral.resource };
            record.caveFinds.push({ chamber: mapped, labelDe: mineral.labelDe, amount: loot, year });
            if (record.caveFinds.length > CAVE_FIND_LIMIT) record.caveFinds = record.caveFinds.slice(-CAVE_FIND_LIMIT);
        }
    }
    if (!accident) discovery = rollCaveDiscovery(model, record, cave, mapped, year, tx, ty);
    discover(model, "caves", cave.kind, cave.labelDe);
    const discovered = discoverProfile(model, survey.sample);
    const label = chamber.labelDe + (find ? " · " + find.labelDe : discovery ? " · " + discovery.labelDe : "");
    const message = (accident ? "STEINSCHLAG · " : "HÖHLENFAHRT · ")
        + cave.labelDe + " · " + chamber.labelDe + " · " + chamber.depthM + " m Tiefe"
        + (find ? " · " + find.amount + " " + find.labelDe : accident ? " · Ladung verloren" : " · kein verwertbarer Fund")
        + (discovery ? " · FUND: " + discovery.labelDe : "")
        + " · " + (mapped + 1) + "/" + cave.chamberCount + " kartiert";
    pushHistory(model, {
        action: "cave", year: state.year, dayOfYear: state.dayOfYear, x: tx, y: ty,
        label, amount: find?.amount || 0, note: message,
    });
    addLog(message, "#6d7f8a", "geology");
    bumpVisual();
    return applyResult(model, {
        ok: true, action: "explore", x: tx, y: ty, message, accident,
        chamber, mapped: mapped + 1, chamberCount: cave.chamberCount,
        find, discovery, discovered, cost: GEOLOGY_LIMITS.caveCost,
    });
}

export function deepenCaveGeologyAt(x, y) {
    const model = ensureGeology();
    const tx = Math.floor(number(x));
    const ty = Math.floor(number(y));
    const record = recordFor(model, tx, ty);
    if (!record) return applyResult(model, { ok: false, reason: "Der geologische Ledger ist voll" });
    const survey = geologySurveyAt(tx, ty);
    const cave = survey.sample.cave;
    if (!cave) return applyResult(model, { ok: false, reason: "Keine Höhle an diesem Tile" });
    if (!record.caveSurveyed) return applyResult(model, { ok: false, reason: "Erst prospektieren, dann die Höhle betreten" });
    if (Math.floor(number(record.caveMapped)) < cave.chamberCount) {
        return applyResult(model, { ok: false, reason: "Erst alle Kammern kartieren, dann tiefer graben" });
    }
    const depth = clamp(Math.floor(number(record.caveDepth)), 0, GEOLOGY_LIMITS.maxCaveDepth);
    if (depth >= GEOLOGY_LIMITS.maxCaveDepth) {
        return applyResult(model, { ok: false, reason: "Die tiefste erschlossene Ebene ist erreicht; das Kompendium hält alle Funde" });
    }
    if (!charge(GEOLOGY_LIMITS.deepCaveCost)) {
        return applyResult(model, { ok: false, reason: "Nicht genug Ausrüstung für die Tiefenforschung (" + costLabel(GEOLOGY_LIMITS.deepCaveCost) + ")" });
    }
    const year = Math.max(1, Math.floor(number(state.year, 1)));
    const seed = Math.max(1, Math.floor(number(state.worldSeed, 1)));
    record.caveDepth = depth + 1;
    model.deepExpeditions += 1;
    const accident = unit(seed, tx, ty, 1300 + depth + year) < 0.10 + depth * 0.018;
    let discovery = null;
    if (!accident) {
        const available = availableDeepFinds(model);
        const pool = available.length ? available : GEOLOGY_DEEP_FINDS;
        const find = pool[Math.floor(unit(seed, tx, ty, 1320 + depth) * pool.length) % pool.length];
        discovery = applyDeepFind(model, record, find, year, tx, ty, -1 - depth);
    }
    const message = (accident ? "TIEFENFORSCHUNG · Einsturzgefahr · " : "TIEFENFORSCHUNG · Ebene " + record.caveDepth + "/" + GEOLOGY_LIMITS.maxCaveDepth + " · ")
        + cave.labelDe + (discovery ? " · FUND: " + discovery.labelDe : accident ? " · Ausrüstung verloren, keine neue Kammer" : " · keine neuen Funde");
    pushHistory(model, {
        action: "deepen", year: state.year, dayOfYear: state.dayOfYear, x: tx, y: ty,
        label: "Tiefenforschung " + record.caveDepth, amount: discovery ? 1 : 0, note: message,
    });
    addLog(message, "#65758a", "geology");
    bumpVisual();
    return applyResult(model, {
        ok: true, action: "deepen", x: tx, y: ty, message, accident,
        depth: record.caveDepth, maxDepth: GEOLOGY_LIMITS.maxCaveDepth,
        discovery, cost: GEOLOGY_LIMITS.deepCaveCost,
    });
}

export function treatSoilGeologyAt(x, y, treatment = "lime") {
    const model = ensureGeology();
    const tx = Math.floor(number(x));
    const ty = Math.floor(number(y));
    const record = recordFor(model, tx, ty);
    if (!record) return applyResult(model, { ok: false, reason: "Der geologische Ledger ist voll" });
    const id = ["lime", "compost", "marl", "gypsum", "greenManure"].includes(treatment) ? treatment : null;
    if (!id) return applyResult(model, { ok: false, reason: "Unbekannte Bodenbehandlung" });
    const survey = geologySurveyAt(tx, ty);
    const profile = survey.sample;
    const action = profile.actions.treatments[id];
    if (!action || !action.ok) {
        return applyResult(model, { ok: false, reason: action?.reason || "Diese Behandlung ist jetzt nicht möglich" });
    }
    if (!charge(action.cost)) {
        return applyResult(model, { ok: false, reason: "Nicht genug Material für " + action.label + " (" + costLabel(action.cost) + ")" });
    }
    if (!record.treatments || typeof record.treatments !== "object") record.treatments = {};
    const year = Math.max(1, Math.floor(number(state.year, 1)));
    const previous = record.treatments[id];
    record.treatments[id] = {
        year,
        applications: clamp(Math.floor(number(previous?.applications)) + 1, 1, 9),
    };
    model.treatments += 1;
    discoverProfile(model, profile);
    const after = geologySurveyAt(tx, ty).sample;
    const message = action.label + " · " + profile.soil.labelDe + " · pH "
        + profile.chemistry.ph + " → " + after.chemistry.ph
        + " · " + action.effectDe;
    pushHistory(model, {
        action: "treat", year: state.year, dayOfYear: state.dayOfYear, x: tx, y: ty,
        label: action.label, amount: 0, note: message,
    });
    addLog(message, "#7b8a5a", "geology");
    bumpVisual();
    return applyResult(model, {
        ok: true, action: "treat", treatment: id, x: tx, y: ty, message,
        before: profile.chemistry, after: after.chemistry, cost: action.cost,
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
    discoverProfile(model, profile);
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
    discoverProfile(model, profile);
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

function industryAdd(industry, key, amount) {
    if (!Number.isFinite(Number(amount)) || Number(amount) <= 0) return 0;
    const before = Math.max(0, Math.floor(number(industry[key])));
    industry[key] = clamp(before + Math.floor(number(amount)), 0, GEOLOGY_LIMITS.industryStockLimit);
    return industry[key] - before;
}

function industryOreAdd(industry, id, amount) {
    if (!GEOLOGY_MINERALS[id] || !Number.isFinite(Number(amount)) || Number(amount) <= 0) return 0;
    const before = Math.max(0, Math.floor(number(industry.ore?.[id])));
    if (!industry.ore || typeof industry.ore !== "object") industry.ore = {};
    industry.ore[id] = clamp(before + Math.floor(number(amount)), 0, GEOLOGY_LIMITS.industryStockLimit);
    return industry.ore[id] - before;
}

// A refining works keeps the deposit's identity. Stage two turns the same
// finite annual output into metal, fuel or building material; stage three turns
// that intermediate stock into tools, arms or luxury goods. Selling remains a
// single button and is still the default, so old saves and old strategies keep
// their exact treasury behaviour.
function refineWorksOutput(model, record, deposit, works, amount, year) {
    const industry = model.industry;
    const processing = geologyProcessingFor(deposit?.kind);
    const quality = clamp(number(works.condition, 1), 0, 1) * (0.72 + number(works.level, 1) * 0.08);
    const units = Math.max(1, Math.floor(amount * quality));
    industryOreAdd(industry, deposit.id, units);
    industry.processed += units;
    let refined = 0;
    if (works.chain >= 2 && processing.stage2) {
        if (processing.stage2 === "metal") refined += industryAdd(industry, "metal", Math.max(1, Math.round(units * 0.58)));
        else if (processing.stage2 === "fuel") refined += industryAdd(industry, "fuel", Math.max(1, Math.round(units * 0.82)));
        else if (processing.stage2 === "materials") refined += industryAdd(industry, "materials", Math.max(1, Math.round(units * 0.74)));
    }
    if (works.chain >= 3 && processing.stage3) {
        if (processing.stage3 === "tools") {
            const metal = Math.floor(number(industry.metal));
            const fuel = Math.floor(number(industry.fuel));
            if (metal >= 4) {
                industry.metal = metal - 4;
                industryAdd(industry, "tools", 1);
                if (fuel > 0) industry.fuel = fuel - 1;
                if (year % 2 === 0) industryAdd(industry, "arms", 1);
                refined += 1;
            }
        } else if (processing.stage3 === "luxury") {
            const metal = Math.floor(number(industry.metal));
            if (metal >= 2) {
                industry.metal = metal - 2;
                industryAdd(industry, "luxury", 1);
                refined += 1;
            }
        } else if (processing.stage3 === "fuel") {
            refined += industryAdd(industry, "fuel", Math.max(1, Math.round(units * 0.30)));
        } else if (processing.stage3 === "materials") {
            refined += industryAdd(industry, "materials", Math.max(1, Math.round(units * 0.38)));
        }
    }
    works.refined = Math.max(0, Math.floor(number(works.refined))) + refined;
    industry.refined += refined;
    industry.lastYear = year;
    return refined;
}

function settleWorks(model, record, profile, year, step) {
    const works = record.works;
    if (!works || works.sealed) return 0;
    const deposit = profile.deposit;
    if (!deposit) {
        works.sealed = true;
        works.condition = 0;
        return 0;
    }
    const remaining = Math.max(0, deposit.reserve - Math.max(0, Math.floor(number(record.mined))));
    if (remaining <= 0) {
        works.sealed = true;
        works.condition = 0;
        return 0;
    }
    const levelFactor = [0, 1, 1.55, 2.1][clamp(Math.floor(number(works.level, 1)), 1, GEOLOGY_LIMITS.maxWorksLevel)] || 1;
    const amount = Math.min(remaining, Math.max(1, Math.round((9 + deposit.richness * 9)
        * levelFactor * clamp(number(works.condition, 1), 0, 1) * step)));
    if (works.mode === "refine" && number(works.chain, 1) >= 2) {
        refineWorksOutput(model, record, deposit, works, amount, year);
    } else {
        const paid = deposit.resource === "stone"
            ? amount
            : Math.max(1, Math.round(amount * deposit.value * 0.7));
        if (deposit.resource) addResource(deposit.resource, paid);
    }
    record.mined = Math.max(0, Math.floor(number(record.mined))) + amount;
    works.produced = Math.max(0, Math.floor(number(works.produced))) + amount;
    works.condition = round(clamp(number(works.condition, 1) - 0.010 * step, 0, 1), 2);
    works.lastYear = year;
    record.lastWorkYear = year;
    model.mined += amount;
    if (record.mined >= deposit.reserve) {
        works.sealed = true;
        works.condition = 0;
    }
    if (works.condition <= 0.22 && !works.sealed
        && unit(state.worldSeed, Math.floor(number(record.works.openedYear)), amount, year + step) < 0.07 * step) {
        works.sealed = true;
        works.condition = 0;
        model.worksCollapsed += 1;
        const [x, y] = [record.x, record.y];
        const event = pushHazard(model, {
            kind: "collapse", year, x, y,
            label: (works.kind === "mine" ? "Grubenkollaps" : "Bruchwandbruch"),
            note: "Ein ungewarteter Betrieb ist eingestürzt; die Förderung endet.",
        });
        record.lastHazardYear = year;
        publishHazard(model, event);
    }
    return amount;
}

function publishHazard(model, event) {
    if (!event) return;
    try {
        appendTimelineEvent(state.eventTimeline, {
            tick: state.tick || 0,
            year: event.year,
            day: Math.max(1, Math.min(365, Math.floor(number(state.dayOfYear, 1)) || 1)),
            category: "DISASTER",
            severity: event.severity >= 0.75 ? 3 : event.severity >= 0.45 ? 2 : 1,
            title: event.label.toUpperCase(),
            text: event.note + " " + event.effectDe,
            location: event.x + ", " + event.y,
            source: "simulation",
            templateId: "geology-" + event.kind,
            impact: { summary: event.effectDe },
        });
    } catch { /* the timeline is optional in pure fixtures */ }
    addLog(event.label.toUpperCase() + " · " + event.note, "#b98b72", "geology");
    model.revision = Math.max(0, Math.floor(number(model.revision))) + 1;
}

// ── industry, trade, events and quests ────────────────────────

export function geologyIndustryEffects() {
    const model = validModel(state.geology) ? state.geology : null;
    return industryEffectsFor(model?.industry);
}

function industryEffectsFor(industry) {
    const stock = industry || emptyIndustry();
    const tools = Math.max(0, Math.floor(number(stock.tools)));
    const materials = Math.max(0, Math.floor(number(stock.materials)));
    const arms = Math.max(0, Math.floor(number(stock.arms)));
    const knowledge = Math.max(0, Math.floor(number(stock.knowledge)));
    return {
        tools,
        materials,
        arms,
        knowledge,
        metal: Math.max(0, Math.floor(number(stock.metal))),
        fuel: Math.max(0, Math.floor(number(stock.fuel))),
        luxury: Math.max(0, Math.floor(number(stock.luxury))),
        buildSpeed: 1 + Math.min(0.20, tools / 240 * 0.20),
        buildDiscount: Math.min(0.12, materials / 500 * 0.12),
        farmGrowth: 1 + Math.min(0.08, tools / 420 * 0.08),
        militaryBonus: Math.min(0.12, arms / 300 * 0.12),
        expeditionBonus: Math.min(0.16, arms / 280 * 0.10 + knowledge / 240 * 0.06),
        tradeDiscount: Math.min(0.15, knowledge / 120 * 0.15),
        noteDe: "Werkzeuge " + tools + " · Baustoffe " + materials + " · Ausrüstung " + arms + " · Wissen " + knowledge,
    };
}

function applyIndustryWear(model, step) {
    const industry = model.industry;
    const toolsWear = Math.ceil(number(industry.tools) * 0.045 * step);
    const armsWear = Math.ceil(number(industry.arms) * 0.030 * step);
    if (toolsWear > 0) industry.tools = Math.max(0, Math.floor(number(industry.tools)) - toolsWear);
    if (armsWear > 0) industry.arms = Math.max(0, Math.floor(number(industry.arms)) - armsWear);
    industry.lastYear = Math.max(1, Math.floor(number(state.year, 1)));
}

function questProgressFor(model, definition) {
    if (definition.targetKind === "discoveries") return (model.discoveries || []).length;
    if (definition.targetKind === "workshops") {
        return Object.values(model.tiles).filter(record => record?.works && !record.works.sealed
            && number(record.works.chain, 1) >= 3).length;
    }
    if (definition.targetKind === "contracts") {
        return (model.trade?.contracts || []).filter(entry => entry.status === "active").length;
    }
    return 0;
}

function refreshQuests(model) {
    if (!Array.isArray(model.quests)) model.quests = [];
    for (const definition of GEOLOGY_QUESTS) {
        const existing = model.quests.find(entry => entry.id === definition.id);
        if (existing?.status === "resolved") continue;
        const progress = questProgressFor(model, definition);
        if (progress < definition.target) continue;
        if (!existing) {
            model.quests.push({ id: definition.id, status: "available", choice: null, year: Math.max(1, Math.floor(number(state.year, 1))), resolvedYear: 0 });
            addLog("AUFTRAG · " + definition.labelDe + " · Der Hof kann jetzt entscheiden", "#8a6f9e", "geology");
        }
    }
    if (model.quests.length > QUEST_LIMIT) model.quests = model.quests.slice(-QUEST_LIMIT);
}

export function geologyQuestProgress(model = state.geology) {
    if (!validModel(model)) return [];
    return GEOLOGY_QUESTS.map(definition => {
        const entry = (model.quests || []).find(item => item.id === definition.id) || null;
        return {
            id: definition.id,
            labelDe: definition.labelDe,
            descriptionDe: definition.descriptionDe,
            target: definition.target,
            targetKind: definition.targetKind,
            progress: questProgressFor(model, definition),
            status: entry?.status || (questProgressFor(model, definition) >= definition.target ? "available" : "open"),
            choice: entry?.choice || null,
            year: entry?.year || 0,
            choices: definition.choices,
        };
    });
}

function tradeRegionOffer(neighbour, currentRegion, knowledge) {
    const region = geologyRegionById(neighbour.id);
    if (!region) return [];
    const deposits = Array.isArray(region.deposits) ? region.deposits : [];
    const localIds = new Set((currentRegion?.deposits || []).map(entry => entry[0]));
    const options = [];
    for (const [mineralId, weight] of deposits.slice(0, 3)) {
        const mineral = GEOLOGY_MINERALS[mineralId];
        if (!mineral || mineral.kind === "water") continue;
        const local = localIds.has(mineralId);
        const base = 1.4 + mineral.value * 0.72 + weight * 0.08;
        const distance = 1 + Math.max(0, number(neighbour.distance, 1)) * 0.02;
        const discount = 1 - clamp(number(knowledge) / 120, 0, 1) * 0.12;
        options.push({
            regionId: region.id,
            labelDe: region.labelDe,
            distance: Math.max(1, Math.floor(number(neighbour.distance, 1))),
            mineralId,
            mineralLabelDe: mineral.labelDe,
            local,
            importPrice: round(clamp(base * distance * (local ? 1.05 : 1.38) * discount, 0.8, 40), 2),
            exportPrice: round(clamp((base * 0.78) * distance * (local ? 0.92 : 1.05) * discount, 0.4, 40), 2),
            noteDe: local
                ? "Auch in der eigenen Region vorhanden; Import lohnt nur bei Knappheit."
                : "In der eigenen Region nicht vorhanden; der Import schließt eine Lücke.",
        });
    }
    return options;
}

export function geologyTradeOffersAt(x, y) {
    const model = ensureGeology();
    const tx = Math.floor(number(x));
    const ty = Math.floor(number(y));
    const seed = Math.max(1, Math.floor(number(state.worldSeed, 1)));
    const climate = state.worldOptions?.climate || "temperate";
    let terrain = { height: 0, moisture: 0.5, temperature: 0.55 };
    try { terrain = getTerrainSampleAt(tx, ty); } catch { /* edge */ }
    const resources = Number(state.worldOptions?.resources) || 50;
    const context = {
        x: tx, y: ty, seed, climate, sea: Number(state.seaLevel) || 0.30, resources,
        height: clamp01(terrain.height), moisture: clamp01(terrain.moisture), temperature: clamp01(terrain.temperature),
    };
    const currentRegion = geologyRegionFor(context);
    const neighbours = geologyRegionNeighboursAt(tx, ty);
    const knowledge = Math.floor(number(model.industry?.knowledge));
    const priceFactor = clamp(number(model.trade?.priceFactor, 1), 0.6, 1.6);
    const offers = neighbours.flatMap(neighbour => tradeRegionOffer(neighbour, currentRegion, knowledge)).slice(0, 8)
        .map(offer => ({
            ...offer,
            importPrice: round(clamp(offer.importPrice * priceFactor, 0.8, 40), 2),
            exportPrice: round(clamp(offer.exportPrice * priceFactor, 0.4, 40), 2),
        }));
    return {
        x: tx, y: ty,
        currentRegion: { id: currentRegion.id, labelDe: currentRegion.labelDe, noteDe: currentRegion.noteDe, specialtyDe: currentRegion.specialtyDe },
        neighbours,
        offers,
        contracts: model.trade.contracts,
        active: model.trade.contracts.filter(entry => entry.status === "active").length,
        limit: GEOLOGY_LIMITS.contractLimit,
        history: model.trade.history.slice(-8).reverse(),
        knowledge,
    };
}

export function signGeologyTradeAt(x, y, regionId, mineralId, direction = "import", amount = 5) {
    const model = ensureGeology();
    const overview = geologyTradeOffersAt(x, y);
    const offer = overview.offers.find(entry => entry.regionId === regionId && entry.mineralId === mineralId);
    if (!offer) return applyResult(model, { ok: false, reason: "Dieses Handelsangebot gibt es nicht" });
    if (!TRADE_DIRECTIONS.includes(direction)) return applyResult(model, { ok: false, reason: "Unbekannte Handelsrichtung" });
    if (model.trade.contracts.filter(entry => entry.status === "active").length >= GEOLOGY_LIMITS.contractLimit) {
        return applyResult(model, { ok: false, reason: "Höchstens " + GEOLOGY_LIMITS.contractLimit + " laufende Verträge" });
    }
    if (model.trade.contracts.some(entry => entry.status === "active" && entry.regionId === regionId && entry.mineralId === mineralId && entry.direction === direction)) {
        return applyResult(model, { ok: false, reason: "Dieser Vertrag läuft bereits" });
    }
    if (!charge(GEOLOGY_LIMITS.tradeBrokerCost)) {
        return applyResult(model, { ok: false, reason: "Nicht genug Gold für den Vertrag (" + costLabel(GEOLOGY_LIMITS.tradeBrokerCost) + ")" });
    }
    const year = Math.max(1, Math.floor(number(state.year, 1)));
    const qty = clamp(Math.floor(number(amount, 5)), 2, 12);
    const price = direction === "import" ? offer.importPrice : offer.exportPrice;
    const contract = {
        id: regionId + ":" + mineralId + ":" + direction + ":" + year,
        regionId, regionLabelDe: offer.labelDe, mineralId, labelDe: offer.mineralLabelDe,
        direction, amount: qty, price, startYear: year, endYear: year + GEOLOGY_LIMITS.contractYears,
        delivered: 0, goldPaid: 0, goldEarned: 0, missed: 0, status: "active",
        lastNote: direction === "import" ? "Import noch nicht angeliefert" : "Export noch nicht abgeholt",
    };
    model.trade.contracts.push(contract);
    if (model.trade.contracts.length > GEOLOGY_LIMITS.contractLimit * 3) model.trade.contracts = model.trade.contracts.slice(-GEOLOGY_LIMITS.contractLimit * 3);
    model.trade.history.push({
        year, label: (direction === "import" ? "IMPORTVERTRAG · " : "EXPORTVERTRAG · ") + offer.labelDe,
        note: qty + " " + offer.mineralLabelDe + " pro Jahr · " + price + " Gold je Einheit · bis Jahr " + contract.endYear,
        ok: true,
    });
    if (model.trade.history.length > TRADE_HISTORY_LIMIT) model.trade.history = model.trade.history.slice(-TRADE_HISTORY_LIMIT);
    refreshQuests(model);
    model.revision += 1;
    const message = (direction === "import" ? "IMPORTVERTRAG · " : "EXPORTVERTRAG · ")
        + offer.labelDe + " · " + qty + " " + offer.mineralLabelDe + " pro Jahr · "
        + price + " Gold · bis Jahr " + contract.endYear;
    addLog(message, "#7b8a9a", "geology");
    return applyResult(model, { ok: true, action: "signTrade", x: overview.x, y: overview.y, message, contract });
}

export function cancelGeologyTradeAt(contractId) {
    const model = ensureGeology();
    const contract = model.trade.contracts.find(entry => entry.id === contractId && entry.status === "active");
    if (!contract) return applyResult(model, { ok: false, reason: "Kein laufender Vertrag mit dieser Kennung" });
    contract.status = "cancelled";
    contract.lastNote = "Vom Hof gekündigt";
    model.trade.history.push({ year: state.year, label: "VERTRAG GEKÜNDIGT · " + contract.regionLabelDe, note: contract.labelDe + " · " + contract.direction, ok: false });
    if (model.trade.history.length > TRADE_HISTORY_LIMIT) model.trade.history = model.trade.history.slice(-TRADE_HISTORY_LIMIT);
    model.revision += 1;
    const message = "VERTRAG GEKÜNDIGT · " + contract.regionLabelDe + " · " + contract.labelDe;
    addLog(message, "#7b8a9a", "geology");
    return applyResult(model, { ok: true, action: "cancelTrade", message, contract });
}

function settleTrade(model, year, step) {
    const trade = model.trade;
    if (!Array.isArray(trade.contracts) || !trade.contracts.length) return { delivered: 0, missed: 0 };
    let delivered = 0;
    let missed = 0;
    const industry = model.industry;
    for (const contract of trade.contracts) {
        if (contract.status !== "active") continue;
        let event = null;
        if (contract.direction === "import") {
            const cost = round(contract.price * contract.amount, 1);
            if (number(state.resources?.gold) >= cost) {
                addResource("gold", -cost);
                industryOreAdd(industry, contract.mineralId, contract.amount);
                contract.delivered += contract.amount;
                contract.goldPaid = round(contract.goldPaid + cost, 1);
                contract.lastNote = contract.amount + " " + contract.labelDe + " für " + cost + " Gold angeliefert";
                delivered += contract.amount;
                event = { year, label: "IMPORT · " + contract.regionLabelDe, note: contract.lastNote, ok: true };
            } else {
                contract.missed += 1;
                contract.lastNote = "Gold fehlt; Lieferung ausgeblieben (" + contract.missed + "/2)";
                missed += 1;
                event = { year, label: "IMPORT AUSGEFALLEN · " + contract.regionLabelDe, note: contract.lastNote, ok: false };
            }
        } else {
            const stock = Math.floor(number(industry.ore?.[contract.mineralId]));
            if (stock >= contract.amount) {
                industry.ore[contract.mineralId] = stock - contract.amount;
                const income = round(contract.price * contract.amount, 1);
                addResource("gold", income);
                contract.delivered += contract.amount;
                contract.goldEarned = round(contract.goldEarned + income, 1);
                contract.lastNote = contract.amount + " " + contract.labelDe + " für " + income + " Gold verkauft";
                delivered += contract.amount;
                event = { year, label: "EXPORT · " + contract.regionLabelDe, note: contract.lastNote, ok: true };
            } else {
                contract.missed += 1;
                contract.lastNote = "Zu wenig " + contract.labelDe + " im Lager (" + contract.missed + "/2)";
                missed += 1;
                event = { year, label: "EXPORT AUSGEFALLEN · " + contract.regionLabelDe, note: contract.lastNote, ok: false };
            }
        }
        if (event) {
            trade.history.push(event);
            if (trade.history.length > TRADE_HISTORY_LIMIT) trade.history = trade.history.slice(-TRADE_HISTORY_LIMIT);
        }
        const drift = (unit(state.worldSeed, contract.startYear, contract.amount, year + 71) - 0.5) * 0.12;
        contract.price = round(clamp(contract.price * (1 + drift), 0.6, 40), 2);
        if (contract.missed >= 2) {
            contract.status = "failed";
            contract.lastNote = "Vertrag nach zwei Fehljahren gescheitert";
        } else if (year >= contract.endYear) {
            contract.status = "expired";
            contract.lastNote = "Vertragslaufzeit beendet";
        }
    }
    trade.lastYear = year;
    if (delivered > 0 || missed > 0) {
        addLog("FERNANDEL · " + delivered + " Einheiten geliefert · " + missed + " Fehljahre · " + Math.floor(number(state.resources?.gold)) + " Gold", "#7b8a9a", "geology");
    }
    return { delivered, missed };
}

function damageSettlementNear(model, record, year, severity) {
    const x = Math.floor(number(record.x));
    const y = Math.floor(number(record.y));
    const candidates = (state.entities || []).filter(entity => entity && !entity.dead
        && typeof entity.isBuilding === "function" && entity.isBuilding()
        && entity.x != null && entity.y != null
        && Math.abs(number(entity.x) - x) <= 4 && Math.abs(number(entity.y) - y) <= 4);
    if (!candidates.length) return null;
    const target = candidates[Math.floor(unit(state.worldSeed, x, y, year + 991) * candidates.length) % candidates.length];
    if (typeof target.hp === "number") {
        target.hp = Math.max(1, target.hp - Math.round(8 + severity * 20));
    }
    if (target.construction && typeof target.construction === "object") {
        target.construction.progress = Math.max(0, number(target.construction.progress) - 0.12 * severity);
    }
    return { id: target.id, name: target.name || target.label || "Gebäude", hp: target.hp };
}

function raiseGeologyEvent(model, record, kind, year, severity, source = "natural") {
    const definition = geologyEventById(kind);
    const works = record.works;
    const event = pushHazard(model, {
        kind: kind === "rockfall" ? "landslide" : kind,
        year, x: record.x, y: record.y,
        label: definition.labelDe,
        note: source === "natural" ? definition.noteDe : definition.noteDe + " Der Betrieb meldet Schäden.",
        severity,
        repairCost: definition.repairCost,
        effectDe: definition.repairDe,
        preventionDe: definition.preventionDe,
    });
    const effective = clamp(number(record.security), 0, 0.85);
    if (works && !works.sealed && (kind === "earthquake" || kind === "subsidence")) {
        works.condition = round(clamp(number(works.condition, 1) - 0.30 * severity * (1 - effective), 0, 1), 2);
    }
    if (record.terrace?.active && (kind === "earthquake" || kind === "landslide" || kind === "subsidence")) {
        record.terrace.condition = round(clamp(number(record.terrace.condition) - 0.38 * severity * (1 - effective), 0, 1), 2);
        if (record.terrace.condition <= 0) record.terrace.active = false;
    }
    if (record.drainage?.active && (kind === "groundwater" || kind === "subsidence")) {
        record.drainage.condition = round(clamp(number(record.drainage.condition) - 0.40 * severity * (1 - effective), 0, 1), 2);
        if (record.drainage.condition <= 0) record.drainage.active = false;
    }
    if (kind === "collapse" && works && !works.sealed) {
        works.sealed = true;
        works.condition = 0;
        model.worksCollapsed += 1;
    }
    if (kind === "landslide") {
        record.scar = round(clamp(number(record.scar) + 0.30 * severity, 0, 1), 2);
        const tx = Math.floor(number(record.x));
        const ty = Math.floor(number(record.y));
        let cutRoad = false;
        for (const [ox, oy] of [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]]) {
            if (getRoadAt(tx + ox, ty + oy)) {
                destroyRoad(tx + ox, ty + oy);
                cutRoad = true;
                break;
            }
        }
        if (cutRoad) event.note += " Ein Verkehrsweg ist verschüttet.";
    }
    if (kind === "groundwater") {
        record.silt = round(clamp(number(record.silt) + 0.45 * severity, 0, 5), 2);
    }
    const damaged = damageSettlementNear(model, record, year, severity);
    if (damaged) {
        event.note += " Betroffen: " + damaged.name + " (" + damaged.hp + " Hüllenpunkte).";
    }
    event.effectDe = damaged
        ? "Gebäude beschädigt; Reparatur und Sicherung stehen im Geologie-Deck."
        : "Sichtbare Schäden am Betrieb; Reparatur und Sicherung stehen im Geologie-Deck.";
    record.lastHazardYear = year;
    publishHazard(model, event);
    try {
        recordLegacy("geology-event", "Die Erde bebt", event.note, { importance: 1 });
    } catch { /* legacy is optional */ }
    return event;
}

function maybeRaiseGeologyEvent(model, year, step) {
    const candidates = Object.entries(model.tiles).filter(([, record]) => record && (
        (record.works && !record.works.sealed) || record.terrace?.active || record.drainage?.active || record.caveSurveyed || record.prospected
    ));
    if (!candidates.length) return null;
    const activeAt = new Set(model.hazards.filter(entry => entry.active).map(entry => entry.x + ":" + entry.y));
    const eligible = candidates.filter(([, record]) => !activeAt.has(record.x + ":" + record.y));
    if (!eligible.length) return null;
    const chance = clamp(0.07 + Math.floor(number(model.mines?.length || 0)) * 0 + eligible.length * 0.004, 0.07, 0.26);
    const roll = unit(state.worldSeed, year, eligible.length, 733);
    if (roll > (1 - Math.pow(1 - chance, step))) return null;
    const index = Math.floor(unit(state.worldSeed, year, eligible.length, 737) * eligible.length) % eligible.length;
    const [, record] = eligible[index];
    const hasWorks = Boolean(record.works && !record.works.sealed);
    const hasTerrace = Boolean(record.terrace?.active);
    const hasDrainage = Boolean(record.drainage?.active);
    const hasCave = Boolean(record.caveSurveyed);
    const table = [];
    if (hasWorks) table.push(["collapse", 3], ["earthquake", 3], ["subsidence", 2]);
    if (hasTerrace) table.push(["landslide", 3], ["earthquake", 2], ["subsidence", 1]);
    if (hasDrainage) table.push(["groundwater", 3], ["subsidence", 2]);
    if (hasCave) table.push(["collapse", 2], ["earthquake", 1]);
    if (!table.length) table.push(["earthquake", 1]);
    const total = table.reduce((sum, entry) => sum + entry[1], 0);
    let pick = unit(state.worldSeed, year, eligible.length, 739) * total;
    let kind = table[0][0];
    for (const [candidate, weight] of table) {
        pick -= weight;
        if (pick <= 0) { kind = candidate; break; }
    }
    const severity = round(clamp(0.35 + unit(state.worldSeed, year, eligible.length, 743) * 0.6 - number(record.security) * 0.25, 0.25, 1), 2);
    return raiseGeologyEvent(model, record, kind, year, severity);
}

export function repairGeologyHazardAt(x, y) {
    const model = ensureGeology();
    const tx = Math.floor(number(x));
    const ty = Math.floor(number(y));
    const hazard = [...model.hazards].reverse().find(entry => entry.active && entry.x === tx && entry.y === ty);
    if (!hazard) return applyResult(model, { ok: false, reason: "Hier ist kein aktives geologisches Ereignis" });
    const cost = hazard.repairCost;
    if (!charge(cost)) {
        return applyResult(model, { ok: false, reason: "Nicht genug Material für die Wiederherstellung (" + costLabel(cost) + ")" });
    }
    hazard.active = false;
    hazard.repairedYear = Math.max(1, Math.floor(number(state.year, 1)));
    const record = recordFor(model, tx, ty);
    if (record) {
        if (record.works && !record.works.sealed) record.works.condition = clamp(number(record.works.condition, 1) + 0.18, 0, 1);
        if (record.terrace?.active) record.terrace.condition = clamp(number(record.terrace.condition, 1) + 0.20, 0, 1);
        if (record.drainage?.active) record.drainage.condition = clamp(number(record.drainage.condition, 1) + 0.20, 0, 1);
        record.lastHazardYear = hazard.year;
    }
    const message = "WIEDERHERSTELLUNG · " + hazard.label + " · Schäden aufgenommen, Wege und Fundamente gesichert";
    pushHistory(model, { action: "restore", year: state.year, dayOfYear: state.dayOfYear, x: tx, y: ty, label: hazard.label, amount: 0, note: message });
    addLog(message, "#8a9a6a", "geology");
    model.revision += 1;
    bumpVisual();
    return applyResult(model, { ok: true, action: "repairHazard", x: tx, y: ty, message, hazard, cost });
}

export function resolveGeologyQuestAt(questId, choiceId) {
    const model = ensureGeology();
    refreshQuests(model);
    const quest = geologyQuestById(questId);
    const entry = model.quests.find(item => item.id === questId);
    if (!quest || !entry) return applyResult(model, { ok: false, reason: "Dieser Auftrag ist noch nicht verfügbar" });
    if (entry.status === "resolved") return applyResult(model, { ok: false, reason: "Dieser Auftrag ist bereits entschieden" });
    const choice = quest.choices.find(item => item.id === choiceId);
    if (!choice) return applyResult(model, { ok: false, reason: "Diese Entscheidung gibt es nicht" });
    if (questProgressFor(model, quest) < quest.target) return applyResult(model, { ok: false, reason: "Die Voraussetzung ist noch nicht erfüllt" });
    entry.status = "resolved";
    entry.choice = choice.id;
    entry.resolvedYear = Math.max(1, Math.floor(number(state.year, 1)));
    const industry = model.industry;
    let reward = "";
    if (quest.id === "archive") {
        if (choice.id === "court") {
            applyPoliticalEffects({ legitimacy: 3 });
            industryAdd(industry, "knowledge", 1);
            reward = "Legitimität +3 · Wissen +1";
        } else if (choice.id === "guilds") {
            addResource("gold", 24);
            applyPoliticalEffects({ guilds: 3 });
            reward = "Gold +24 · Gilden +3";
        } else {
            const realm = Array.isArray(state.diplomacy?.realms) ? state.diplomacy.realms[0] : null;
            if (realm) {
                realm.relation = clamp(number(realm.relation, 50) + 8, 0, 100);
                realm.trust = clamp(number(realm.trust, 50) + 4, 0, 100);
            }
            industryAdd(industry, "knowledge", 1);
            reward = "Beziehung +8 · Wissen +1";
        }
    } else if (quest.id === "masterworks") {
        if (choice.id === "crown") {
            industryAdd(industry, "tools", 4);
            recordLegacy("quest", quest.labelDe, "Der Hof hat die Meisterwerke angenommen.", { importance: 2 });
            reward = "Werkzeuge +4 · Prestige";
        } else if (choice.id === "guilds") {
            addResource("gold", 30);
            applyPoliticalEffects({ guilds: 4 });
            reward = "Gold +30 · Gilden +4";
        } else {
            industryAdd(industry, "arms", 6);
            state.morale = clamp(number(state.morale, 50) + 2, 0, 100);
            reward = "Ausrüstung +6 · Moral +2";
        }
    } else {
        if (choice.id === "renew") {
            addResource("gold", 18);
            model.trade.priceFactor = clamp(number(model.trade.priceFactor, 1) - 0.05, 0.6, 1.6);
            reward = "Gold +18 · künftige Preise −5%";
        } else if (choice.id === "fortify") {
            industryAdd(industry, "materials", 10);
            for (const record of Object.values(model.tiles)) {
                if (record?.works && !record.works.sealed) record.security = clamp(number(record.security) + 0.10, 0, 0.85);
            }
            reward = "Baustoffe +10 · Sicherung +10%";
        } else {
            const realm = Array.isArray(state.diplomacy?.realms) ? state.diplomacy.realms[0] : null;
            if (realm) {
                realm.relation = clamp(number(realm.relation, 50) + 6, 0, 100);
                realm.trust = clamp(number(realm.trust, 50) + 3, 0, 100);
            }
            industryAdd(industry, "knowledge", 2);
            reward = "Beziehung +6 · Wissen +2";
        }
    }
    pushHistory(model, { action: "quest", year: state.year, dayOfYear: state.dayOfYear, x: entry.x || 0, y: entry.y || 0, label: quest.labelDe, amount: 0, note: choice.labelDe + " · " + reward });
    addLog("ENTSCHEIDUNG · " + quest.labelDe + " · " + reward, "#8a6f9e", "geology");
    try {
        appendTimelineEvent(state.eventTimeline, {
            tick: state.tick || 0, year: state.year, day: Math.max(1, Math.floor(number(state.dayOfYear, 1)) || 1),
            category: "ECONOMY", severity: 2, title: "ENTSCHEIDUNG: " + quest.labelDe.toUpperCase(),
            text: choice.noteDe + " " + reward, source: "player", templateId: "geology-quest-" + quest.id,
        });
    } catch { /* optional */ }
    model.revision += 1;
    bumpVisual();
    return applyResult(model, { ok: true, action: "resolveQuest", message: quest.labelDe + " · " + reward, quest: entry, reward });
}

export function updateGeology(years = 1) {
    const model = ensureGeology();
    const step = clamp(Math.floor(number(years, 1)), 1, 25);
    const year = Math.max(1, Math.floor(number(state.year, 1)));
    model.year = year;
    let terraces = 0;
    let drained = 0;
    let silted = 0;
    let weathered = 0;
    let worked = 0;
    let produced = 0;
    for (const [key, record] of Object.entries(model.tiles)) {
        if (!record || typeof record !== "object") continue;
        const [rx, ry] = key.split(":").map(part => Math.floor(number(part)));
        record.x = rx;
        record.y = ry;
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
        if (number(record.security) > 0) {
            record.security = round(clamp(number(record.security) - 0.025 * step, 0, 0.85), 2);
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
        if (record.works && !record.works.sealed) {
            const amount = settleWorks(model, record, survey.sample, year, step);
            if (amount > 0) {
                worked += 1;
                produced += amount;
            }
        }
    }
    applyIndustryWear(model, step);
    const trade = settleTrade(model, year, step);
    const event = maybeRaiseGeologyEvent(model, year, step);
    refreshQuests(model);
    if (terraces || drained || silted || weathered || worked || trade.delivered || trade.missed || event) {
        model.revision = Math.max(0, Math.floor(number(model.revision))) + 1;
    }
    return {
        terraces, drained, silted, weathered, worked, produced, year,
        industry: { ...model.industry, ore: { ...model.industry.ore } },
        contracts: model.trade.contracts.filter(entry => entry.status === "active").length,
        delivered: trade.delivered,
        missed: trade.missed,
        event,
        quests: model.quests.length,
    };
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
            if (remaining <= 0) {
                const cave = geologyCaveFor(context, region);
                return cave ? { kind: "cave", labelDe: cave.labelDe, colour: "#4c4a42" } : null;
            }
            if (record.works && !record.works.sealed) {
                return { ...marker, works: record.works.kind, level: record.works.level };
            }
        }
        return marker;
    } catch {
        return null;
    }
}

function compendiumCount(model) {
    if (!model?.compendium) return 0;
    return COMPENDIUM_KINDS.reduce((total, kind) => total + (Array.isArray(model.compendium[kind]) ? model.compendium[kind].length : 0), 0);
}

export function geologyCompendium() {
    const model = validModel(state.geology) ? state.geology : null;
    const compendium = normaliseCompendium(model?.compendium);
    const manifest = {
        soils: GEOLOGY_SOIL_TYPES.length,
        regions: GEOLOGY_REGIONS.length,
        formations: GEOLOGY_FORMATIONS.length,
        minerals: Object.keys(GEOLOGY_MINERALS).length,
        fossils: GEOLOGY_FOSSILS.length,
        caves: GEOLOGY_CAVE_KINDS.length,
        discoveries: GEOLOGY_DEEP_FINDS.length,
    };
    const counts = Object.fromEntries(COMPENDIUM_KINDS.map(kind => [kind, compendium[kind].length]));
    return {
        ...compendium,
        counts,
        manifest,
        total: Object.values(counts).reduce((sum, value) => sum + value, 0),
        manifestTotal: Object.values(manifest).reduce((sum, value) => sum + value, 0),
    };
}

export function geologyPulse() {
    const model = validModel(state.geology) ? state.geology : null;
    if (!model) {
        return {
            prospected: 0, mapped: 0, mined: 0, terraced: 0, drained: 0, tiles: 0, history: 0,
            works: 0, activeWorks: 0, collapsed: 0, treatments: 0, caveExpeditions: 0,
            caveChambers: 0, compendium: 0, hazards: 0, activeHazards: 0, contracts: 0,
            discoveries: 0, quests: 0, chainWorks: 0, refined: 0,
        };
    }
    let terraces = 0, drains = 0, silt = 0, deposits = 0;
    let works = 0, activeWorks = 0, caveChambers = 0, chainWorks = 0;
    for (const record of Object.values(model.tiles)) {
        if (record?.terrace?.active) terraces += 1;
        if (record?.drainage?.active) drains += 1;
        silt += number(record?.silt);
        if (record?.prospected) deposits += 1;
        if (record?.works) {
            works += 1;
            if (!record.works.sealed) activeWorks += 1;
            if (number(record.works.chain, 1) >= 2) chainWorks += 1;
        }
        caveChambers += clamp(Math.floor(number(record?.caveMapped)), 0, GEOLOGY_LIMITS.maxChambers);
    }
    return {
        prospected: Math.max(0, Math.floor(number(model.prospected))),
        mapped: Math.max(0, Math.floor(number(model.mapped))),
        mined: Math.max(0, Math.floor(number(model.mined))),
        terraced: Math.max(0, Math.floor(number(model.terraced))),
        drained: Math.max(0, Math.floor(number(model.drained))),
        tiles: Object.keys(model.tiles).length,
        history: Array.isArray(model.history) ? model.history.length : 0,
        activeTerraces: terraces,
        activeDrainage: drains,
        silt: round(silt, 1),
        surveyed: deposits,
        works,
        activeWorks,
        collapsed: Math.max(0, Math.floor(number(model.worksCollapsed))),
        treatments: Math.max(0, Math.floor(number(model.treatments))),
        caveExpeditions: Math.max(0, Math.floor(number(model.caveExpeditions))),
        caveChambers,
        compendium: compendiumCount(model),
        compendiumTotal: Object.values(geologyCompendium().manifest).reduce((sum, value) => sum + value, 0),
        hazards: Array.isArray(model.hazards) ? model.hazards.length : 0,
        activeHazards: (Array.isArray(model.hazards) ? model.hazards : []).filter(entry => entry.active).length,
        contracts: model.trade.contracts.filter(entry => entry.status === "active").length,
        discoveries: (model.discoveries || []).length,
        quests: (model.quests || []).filter(entry => entry.status === "available").length,
        chainWorks,
        refined: Math.max(0, Math.floor(number(model.industry?.refined))),
        industry: { ...model.industry, ore: { ...model.industry.ore } },
    };
}

export function geologySummary(x = null, y = null) {
    if (Number.isFinite(Number(x)) && Number.isFinite(Number(y))) {
        const survey = geologySurveyAt(x, y);
        return survey.sample.summary;
    }
    const pulse = geologyPulse();
    return "Geologie & Boden · " + pulse.prospected + " prospektiert · " + pulse.activeWorks
        + " Bergwerke · " + pulse.caveChambers + " Höhlenkammern · " + pulse.compendium + " Kompendiumseinträge";
}

// ── save ──────────────────────────────────────────────────────

function serializeTreatments(treatments) {
    if (!treatments || typeof treatments !== "object" || Array.isArray(treatments)) return {};
    const output = {};
    for (const id of ["lime", "compost", "marl", "gypsum", "greenManure"]) {
        const entry = treatments[id];
        if (!entry || typeof entry !== "object") continue;
        output[id] = {
            year: clamp(Math.floor(number(entry.year, 1)), 1, 100000),
            applications: clamp(Math.floor(number(entry.applications, 1)), 1, 9),
        };
    }
    return output;
}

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
        const works = record.works && typeof record.works === "object" ? {
            kind: record.works.kind === "quarry" ? "quarry" : "mine",
            mineral: String(record.works.mineral || "").slice(0, 32),
            level: clamp(Math.floor(number(record.works.level, 1)), 1, GEOLOGY_LIMITS.maxWorksLevel),
            condition: clamp(number(record.works.condition, 1), 0, 1),
            openedYear: clamp(Math.floor(number(record.works.openedYear, 1)), 1, 100000),
            produced: clamp(Math.floor(number(record.works.produced)), 0, 1000000),
            refined: clamp(Math.floor(number(record.works.refined)), 0, 1000000),
            chain: clamp(Math.floor(number(record.works.chain, 1)), 1, 3),
            mode: record.works.mode === "refine" ? "refine" : "sell",
            sealed: Boolean(record.works.sealed),
            restored: Boolean(record.works.restored),
            restoredYear: clamp(Math.floor(number(record.works.restoredYear)), 0, 100000),
            lastYear: clamp(Math.floor(number(record.works.lastYear)), 0, 100000),
        } : null;
        const treatments = serializeTreatments(record.treatments);
        const mapped = clamp(Math.floor(number(record.mapped)), 0, 1);
        const mined = clamp(Math.floor(number(record.mined)), 0, 1000000);
        const silt = clamp(number(record.silt), 0, 5);
        const scar = clamp(number(record.scar), 0, 1);
        const caveMapped = clamp(Math.floor(number(record.caveMapped)), 0, GEOLOGY_LIMITS.maxChambers);
        const caveDepth = clamp(Math.floor(number(record.caveDepth)), 0, GEOLOGY_LIMITS.maxCaveDepth);
        const security = clamp(number(record.security), 0, 0.85);
        const caveFinds = Array.isArray(record.caveFinds)
            ? record.caveFinds.slice(-CAVE_FIND_LIMIT).map(entry => ({
                chamber: clamp(Math.floor(number(entry.chamber)), -GEOLOGY_LIMITS.maxCaveDepth, GEOLOGY_LIMITS.maxChambers),
                labelDe: String(entry.labelDe || "").slice(0, 48),
                amount: clamp(Math.floor(number(entry.amount)), 0, 1000000),
                year: clamp(Math.floor(number(entry.year, 1)), 1, 100000),
            })) : [];
        if (!record.prospected && !mapped && mined <= 0 && !terrace && !drainage && !works
            && silt <= 0 && scar <= 0 && caveMapped <= 0 && caveDepth <= 0 && security <= 0
            && !Object.keys(treatments).length) continue;
        tiles[key] = {
            prospected: Boolean(record.prospected),
            prospectYear: clamp(Math.floor(number(record.prospectYear)), 0, 100000),
            mapped: Boolean(mapped),
            surveyYear: clamp(Math.floor(number(record.surveyYear)), 0, 100000),
            mined,
            exhausted: Boolean(record.exhausted),
            lastMineYear: clamp(Math.floor(number(record.lastMineYear)), 0, 100000),
            terrace,
            drainage,
            silt,
            scar,
            caveSurveyed: Boolean(record.caveSurveyed),
            caveMapped,
            caveDepth,
            caveFinds,
            works,
            treatments,
            security,
            restoredYear: clamp(Math.floor(number(record.restoredYear)), 0, 100000),
            lastHazardYear: clamp(Math.floor(number(record.lastHazardYear)), 0, 100000),
            lastWorkYear: clamp(Math.floor(number(record.lastWorkYear)), 0, 100000),
        };
    }
    return {
        version: GEOLOGY_VERSION,
        seed: Math.max(1, Math.floor(number(model.seed, state.worldSeed || 1))),
        year: clamp(Math.floor(number(model.year, state.year || 1)), 1, 100000),
        prospected: clamp(Math.floor(number(model.prospected)), 0, 1000000),
        mapped: clamp(Math.floor(number(model.mapped)), 0, 1000000),
        mined: clamp(Math.floor(number(model.mined)), 0, 1000000),
        terraced: clamp(Math.floor(number(model.terraced)), 0, 1000000),
        drained: clamp(Math.floor(number(model.drained)), 0, 1000000),
        worksOpened: clamp(Math.floor(number(model.worksOpened)), 0, 1000000),
        worksCollapsed: clamp(Math.floor(number(model.worksCollapsed)), 0, 1000000),
        treatments: clamp(Math.floor(number(model.treatments)), 0, 1000000),
        caveExpeditions: clamp(Math.floor(number(model.caveExpeditions)), 0, 1000000),
        deepExpeditions: clamp(Math.floor(number(model.deepExpeditions)), 0, 1000000),
        revision: clamp(Math.floor(number(model.revision)), 0, 1000000),
        tiles,
        compendium: normaliseCompendium(model.compendium),
        industry: normaliseIndustry(model.industry),
        trade: normaliseTrade(model.trade),
        discoveries: normaliseDiscoveries(model.discoveries),
        quests: normaliseQuests(model.quests),
        hazards: (Array.isArray(model.hazards) ? model.hazards : []).slice(-HAZARD_LIMIT).map(entry => ({
            id: String(entry.id || "").slice(0, 80),
            kind: HAZARD_KINDS.includes(entry.kind) ? entry.kind : "collapse",
            year: clamp(Math.floor(number(entry.year, 1)), 1, 100000),
            x: Math.floor(number(entry.x)), y: Math.floor(number(entry.y)),
            label: String(entry.label || "").slice(0, 64),
            note: String(entry.note || "").slice(0, 180),
            severity: clamp(number(entry.severity, 1), 0.2, 1),
            active: entry.active !== false,
            repairedYear: clamp(Math.floor(number(entry.repairedYear)), 0, 100000),
            repairCost: entry.repairCost && typeof entry.repairCost === "object" ? entry.repairCost : geologyEventById(entry.kind).repairCost,
            preventionDe: String(entry.preventionDe || "").slice(0, 180),
            effectDe: String(entry.effectDe || "").slice(0, 180),
        })),
        history: (Array.isArray(model.history) ? model.history : []).slice(-HISTORY_LIMIT).map(entry => ({
            action: HISTORY_ACTIONS.includes(entry.action) ? entry.action : "prospect",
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
    const version = Number(snapshot.version);
    if (version !== GEOLOGY_VERSION && version !== 2 && version !== 1) {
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
        if (record.works !== undefined && record.works !== null) {
            const works = record.works;
            if (typeof works !== "object" || Array.isArray(works)
                || !["mine", "quarry"].includes(works.kind)
                || !Number.isFinite(Number(works.level))
                || (works.condition !== undefined && (!Number.isFinite(Number(works.condition)) || Number(works.condition) < 0 || Number(works.condition) > 1))
                || (works.chain !== undefined && (!Number.isFinite(Number(works.chain)) || Number(works.chain) < 1 || Number(works.chain) > 3))
                || (works.mode !== undefined && !["sell", "refine"].includes(works.mode))) {
                throw new Error("Save data contains an invalid geology works.");
            }
        }
        if (record.security !== undefined && (!Number.isFinite(Number(record.security)) || Number(record.security) < 0 || Number(record.security) > 0.851)) {
            throw new Error("Save data contains an invalid geology security value.");
        }
        if (record.caveDepth !== undefined && (!Number.isFinite(Number(record.caveDepth)) || Number(record.caveDepth) < 0 || Number(record.caveDepth) > GEOLOGY_LIMITS.maxCaveDepth)) {
            throw new Error("Save data contains an invalid cave depth.");
        }
        if (record.treatments !== undefined && record.treatments !== null
            && (typeof record.treatments !== "object" || Array.isArray(record.treatments))) {
            throw new Error("Save data contains invalid geology treatments.");
        }
        if (record.caveMapped !== undefined
            && (!Number.isFinite(Number(record.caveMapped)) || Number(record.caveMapped) < 0 || Number(record.caveMapped) > GEOLOGY_LIMITS.maxChambers)) {
            throw new Error("Save data contains an invalid cave mapping count.");
        }
        if (record.caveFinds !== undefined
            && (!Array.isArray(record.caveFinds) || record.caveFinds.length > CAVE_FIND_LIMIT)) {
            throw new Error("Save data contains invalid cave finds.");
        }
    }
    if (snapshot.history !== undefined
        && (!Array.isArray(snapshot.history) || snapshot.history.length > HISTORY_LIMIT)) {
        throw new Error("Save data contains an invalid geology history.");
    }
    if (snapshot.hazards !== undefined
        && (!Array.isArray(snapshot.hazards) || snapshot.hazards.length > HAZARD_LIMIT)) {
        throw new Error("Save data contains invalid geology hazards.");
    }
    if (snapshot.industry !== undefined && (typeof snapshot.industry !== "object" || snapshot.industry === null || Array.isArray(snapshot.industry))) {
        throw new Error("Save data contains invalid geology industry.");
    }
    if (snapshot.trade !== undefined && (typeof snapshot.trade !== "object" || snapshot.trade === null || Array.isArray(snapshot.trade))) {
        throw new Error("Save data contains invalid geology trade.");
    }
    if (snapshot.discoveries !== undefined
        && (!Array.isArray(snapshot.discoveries) || snapshot.discoveries.length > DISCOVERY_LIMIT)) {
        throw new Error("Save data contains invalid geology discoveries.");
    }
    if (snapshot.quests !== undefined
        && (!Array.isArray(snapshot.quests) || snapshot.quests.length > QUEST_LIMIT)) {
        throw new Error("Save data contains invalid geology quests.");
    }
    return true;
}

export function restoreGeology(snapshot) {
    if (snapshot === undefined || snapshot === null) return 0;
    validateGeologySnapshot(snapshot);
    if (Number(snapshot.version) === 1) {
        state.geology = migrateV1(snapshot);
        bumpVisual();
        return Object.keys(state.geology.tiles).length;
    }
    const model = emptyModel(snapshot.seed);
    model.year = clamp(Math.floor(number(snapshot.year, state.year || 1)), 1, 100000);
    model.prospected = clamp(Math.floor(number(snapshot.prospected)), 0, 1000000);
    model.mapped = clamp(Math.floor(number(snapshot.mapped)), 0, 1000000);
    model.mined = clamp(Math.floor(number(snapshot.mined)), 0, 1000000);
    model.terraced = clamp(Math.floor(number(snapshot.terraced)), 0, 1000000);
    model.drained = clamp(Math.floor(number(snapshot.drained)), 0, 1000000);
    model.worksOpened = clamp(Math.floor(number(snapshot.worksOpened)), 0, 1000000);
    model.worksCollapsed = clamp(Math.floor(number(snapshot.worksCollapsed)), 0, 1000000);
    model.treatments = clamp(Math.floor(number(snapshot.treatments)), 0, 1000000);
    model.caveExpeditions = clamp(Math.floor(number(snapshot.caveExpeditions)), 0, 1000000);
    model.deepExpeditions = clamp(Math.floor(number(snapshot.deepExpeditions)), 0, 1000000);
    model.revision = clamp(Math.floor(number(snapshot.revision)), 0, 1000000);
    model.compendium = normaliseCompendium(snapshot.compendium);
    model.industry = normaliseIndustry(snapshot.industry);
    model.trade = normaliseTrade(snapshot.trade);
    model.discoveries = normaliseDiscoveries(snapshot.discoveries);
    model.quests = normaliseQuests(snapshot.quests);
    for (const [key, record] of Object.entries(snapshot.tiles)) {
        if (!validKey(key)) continue;
        model.tiles[key] = {
            prospected: Boolean(record.prospected),
            prospectYear: clamp(Math.floor(number(record.prospectYear)), 0, 100000),
            mapped: Boolean(record.mapped),
            surveyYear: clamp(Math.floor(number(record.surveyYear)), 0, 100000),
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
            caveMapped: clamp(Math.floor(number(record.caveMapped)), 0, GEOLOGY_LIMITS.maxChambers),
            caveDepth: clamp(Math.floor(number(record.caveDepth)), 0, GEOLOGY_LIMITS.maxCaveDepth),
            caveFinds: Array.isArray(record.caveFinds) ? record.caveFinds.slice(-CAVE_FIND_LIMIT).map(entry => ({
                chamber: clamp(Math.floor(number(entry.chamber)), -GEOLOGY_LIMITS.maxCaveDepth, GEOLOGY_LIMITS.maxChambers),
                labelDe: String(entry.labelDe || "").slice(0, 48),
                amount: clamp(Math.floor(number(entry.amount)), 0, 1000000),
                year: clamp(Math.floor(number(entry.year, 1)), 1, 100000),
                deep: Boolean(entry.deep),
                discoveryId: entry.discoveryId ? String(entry.discoveryId).slice(0, 40) : undefined,
            })) : [],
            works: record.works ? {
                kind: record.works.kind === "quarry" ? "quarry" : "mine",
                mineral: String(record.works.mineral || "").slice(0, 32),
                level: clamp(Math.floor(number(record.works.level, 1)), 1, GEOLOGY_LIMITS.maxWorksLevel),
                condition: clamp(number(record.works.condition, 1), 0, 1),
                openedYear: clamp(Math.floor(number(record.works.openedYear, 1)), 1, 100000),
                produced: clamp(Math.floor(number(record.works.produced)), 0, 1000000),
                refined: clamp(Math.floor(number(record.works.refined)), 0, 1000000),
                chain: clamp(Math.floor(number(record.works.chain, 1)), 1, 3),
                mode: record.works.mode === "refine" ? "refine" : "sell",
                sealed: Boolean(record.works.sealed),
                restored: Boolean(record.works.restored),
                restoredYear: clamp(Math.floor(number(record.works.restoredYear)), 0, 100000),
                lastYear: clamp(Math.floor(number(record.works.lastYear)), 0, 100000),
            } : null,
            treatments: serializeTreatments(record.treatments),
            security: clamp(number(record.security), 0, 0.85),
            restoredYear: clamp(Math.floor(number(record.restoredYear)), 0, 100000),
            lastHazardYear: clamp(Math.floor(number(record.lastHazardYear)), 0, 100000),
            lastWorkYear: clamp(Math.floor(number(record.lastWorkYear)), 0, 100000),
        };
    }
    model.history = (Array.isArray(snapshot.history) ? snapshot.history : []).slice(-HISTORY_LIMIT);
    model.hazards = [];
    for (const entry of (Array.isArray(snapshot.hazards) ? snapshot.hazards : []).slice(-HAZARD_LIMIT)) {
        pushHazard(model, entry || {});
    }
    model.lastHazard = null;
    state.geology = model;
    bumpVisual();
    return Object.keys(model.tiles).length;
}

export const GEOLOGY_SYSTEM_LIMITS = Object.freeze({
    ...GEOLOGY_LIMITS,
    history: HISTORY_LIMIT,
    compendium: COMPENDIUM_LIMIT,
    hazards: HAZARD_LIMIT,
    soilTypes: GEOLOGY_SOIL_TYPES.length,
    regions: GEOLOGY_REGIONS.length,
    formations: GEOLOGY_FORMATIONS.length,
    minerals: Object.keys(GEOLOGY_MINERALS).length,
    fossils: GEOLOGY_FOSSILS.length,
    caveKinds: GEOLOGY_CAVE_KINDS.length,
    requirements: GEOLOGY_REQUIREMENTS.length,
    discoveries: GEOLOGY_DEEP_FINDS.length,
    quests: GEOLOGY_QUESTS.length,
    goods: Object.keys(GEOLOGY_GOODS).length,
    contracts: GEOLOGY_LIMITS.contractLimit,
});
