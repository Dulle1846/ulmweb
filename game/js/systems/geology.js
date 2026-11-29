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
import { addResource } from "./resources.js";
import { getResourceSiteAt, getTerrainSampleAt } from "./resource-geography.js";
import { treeVegetationHedgeAt } from "./tree-vegetation.js";
import {
    GEOLOGY_CAVE_KINDS, GEOLOGY_FOSSILS, GEOLOGY_FORMATIONS, GEOLOGY_LIMITS,
    GEOLOGY_MINERALS, GEOLOGY_REGIONS, GEOLOGY_REQUIREMENTS, GEOLOGY_SOIL_TYPES,
    GEOLOGY_VERSION, geologyCaveFor, geologyDepositFor, geologyMarkerFor,
    geologyProfileAt, geologyRegionFor, geologySoilAreaFor, geologySoilById,
} from "../world/geology.js";

const TILE_LIMIT = GEOLOGY_LIMITS.tileLimit;
const HISTORY_LIMIT = GEOLOGY_LIMITS.history;
const COMPENDIUM_LIMIT = 64;
const HAZARD_LIMIT = 16;
const CAVE_FIND_LIMIT = GEOLOGY_LIMITS.maxChambers;
const COMPENDIUM_KINDS = Object.freeze(["soils", "regions", "formations", "minerals", "fossils", "caves"]);
const HISTORY_ACTIONS = Object.freeze(["prospect", "mine", "terrace", "drain", "flood", "map", "work", "cave", "treat", "collapse"]);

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
        revision: 0,
        tiles: {},
        compendium: emptyCompendium(),
        hazards: [],
        history: [],
        lastResult: null,
    };
}

function validModel(model) {
    return Boolean(model && model.version === GEOLOGY_VERSION
        && model.tiles && typeof model.tiles === "object" && !Array.isArray(model.tiles));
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
            caveFinds: [],
            works: null,
            treatments: {},
            lastWorkYear: 0,
        };
    }
    model.history = (Array.isArray(snapshot?.history) ? snapshot.history : []).slice(-HISTORY_LIMIT);
    return model;
}

export function ensureGeology() {
    if (state.geology?.version === 1) {
        state.geology = migrateV1(state.geology);
    }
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
            prospected: false, prospectYear: 0, mapped: false, surveyYear: 0,
            mined: 0, exhausted: false, lastMineYear: 0,
            terrace: null, drainage: null, silt: 0, scar: 0,
            caveSurveyed: false, caveMapped: 0, caveFinds: [],
            works: null, treatments: {}, lastWorkYear: 0,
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
    model.hazards.push({
        kind: ["collapse", "sinkhole", "flood", "rockfall"].includes(entry.kind) ? entry.kind : "collapse",
        year: Math.max(1, Math.floor(number(entry.year, state.year || 1))),
        x: Math.floor(number(entry.x)),
        y: Math.floor(number(entry.y)),
        label: String(entry.label || "Geologische Gefahr").slice(0, 64),
        note: String(entry.note || "").slice(0, 120),
    });
    if (model.hazards.length > HAZARD_LIMIT) model.hazards = model.hazards.slice(-HAZARD_LIMIT);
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
        profile.cave.chambers = profile.cave.chambers.map(chamber => ({
            ...chamber,
            mapped: chamber.index < mapped,
        }));
        profile.cave.finds = Array.isArray(record?.caveFinds) ? record.caveFinds.slice(0, CAVE_FIND_LIMIT) : [];
    }
    profile.works = record?.works ? {
        kind: record.works.kind,
        level: clamp(Math.floor(number(record.works.level, 1)), 1, GEOLOGY_LIMITS.maxWorksLevel),
        condition: round(number(record.works.condition, 1), 2),
        openedYear: Math.max(0, Math.floor(number(record.works.openedYear))),
        produced: Math.max(0, Math.floor(number(record.works.produced))),
        sealed: Boolean(record.works.sealed),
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
            terrace: false, drainage: false, silt: 0, chemistryIndex: 50,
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
    discover(model, "caves", cave.kind, cave.labelDe);
    const discovered = discoverProfile(model, survey.sample);
    const label = chamber.labelDe + (find ? " · " + find.labelDe : "");
    const message = (accident ? "STEINSCHLAG · " : "HÖHLENFAHRT · ")
        + cave.labelDe + " · " + chamber.labelDe + " · " + chamber.depthM + " m Tiefe"
        + (find ? " · " + find.amount + " " + find.labelDe : accident ? " · Ladung verloren" : " · kein verwertbarer Fund")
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
        find, discovered, cost: GEOLOGY_LIMITS.caveCost,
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
    const paid = deposit.resource === "stone"
        ? amount
        : Math.max(1, Math.round(amount * deposit.value * 0.7));
    if (deposit.resource) addResource(deposit.resource, paid);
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
        pushHazard(model, {
            kind: "collapse", year, x, y,
            label: (works.kind === "mine" ? "Grubenkollaps" : "Bruchwandbruch"),
            note: "Ein ungewarteter Betrieb ist eingestürzt; die Förderung endet.",
        });
    }
    return amount;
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
    if (terraces || drained || silted || weathered || worked) {
        model.revision = Math.max(0, Math.floor(number(model.revision))) + 1;
    }
    return { terraces, drained, silted, weathered, worked, produced, year };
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
            caveChambers: 0, compendium: 0, hazards: 0,
        };
    }
    let terraces = 0, drains = 0, silt = 0, deposits = 0;
    let works = 0, activeWorks = 0, caveChambers = 0;
    for (const record of Object.values(model.tiles)) {
        if (record?.terrace?.active) terraces += 1;
        if (record?.drainage?.active) drains += 1;
        silt += number(record?.silt);
        if (record?.prospected) deposits += 1;
        if (record?.works) {
            works += 1;
            if (!record.works.sealed) activeWorks += 1;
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
            sealed: Boolean(record.works.sealed),
            lastYear: clamp(Math.floor(number(record.works.lastYear)), 0, 100000),
        } : null;
        const treatments = serializeTreatments(record.treatments);
        const mapped = clamp(Math.floor(number(record.mapped)), 0, 1);
        const mined = clamp(Math.floor(number(record.mined)), 0, 1000000);
        const silt = clamp(number(record.silt), 0, 5);
        const scar = clamp(number(record.scar), 0, 1);
        const caveMapped = clamp(Math.floor(number(record.caveMapped)), 0, GEOLOGY_LIMITS.maxChambers);
        const caveFinds = Array.isArray(record.caveFinds)
            ? record.caveFinds.slice(-CAVE_FIND_LIMIT).map(entry => ({
                chamber: clamp(Math.floor(number(entry.chamber)), 0, GEOLOGY_LIMITS.maxChambers),
                labelDe: String(entry.labelDe || "").slice(0, 48),
                amount: clamp(Math.floor(number(entry.amount)), 0, 1000000),
                year: clamp(Math.floor(number(entry.year, 1)), 1, 100000),
            })) : [];
        if (!record.prospected && !mapped && mined <= 0 && !terrace && !drainage && !works
            && silt <= 0 && scar <= 0 && caveMapped <= 0 && !Object.keys(treatments).length) continue;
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
            caveFinds,
            works,
            treatments,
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
        revision: clamp(Math.floor(number(model.revision)), 0, 1000000),
        tiles,
        compendium: normaliseCompendium(model.compendium),
        hazards: (Array.isArray(model.hazards) ? model.hazards : []).slice(-HAZARD_LIMIT).map(entry => ({
            kind: ["collapse", "sinkhole", "flood", "rockfall"].includes(entry.kind) ? entry.kind : "collapse",
            year: clamp(Math.floor(number(entry.year, 1)), 1, 100000),
            x: Math.floor(number(entry.x)), y: Math.floor(number(entry.y)),
            label: String(entry.label || "").slice(0, 64),
            note: String(entry.note || "").slice(0, 120),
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
    if (version !== GEOLOGY_VERSION && version !== 1) {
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
                || (works.condition !== undefined && (!Number.isFinite(Number(works.condition)) || Number(works.condition) < 0 || Number(works.condition) > 1))) {
                throw new Error("Save data contains an invalid geology works.");
            }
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
    model.revision = clamp(Math.floor(number(snapshot.revision)), 0, 1000000);
    model.compendium = normaliseCompendium(snapshot.compendium);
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
            caveFinds: Array.isArray(record.caveFinds) ? record.caveFinds.slice(-CAVE_FIND_LIMIT).map(entry => ({
                chamber: clamp(Math.floor(number(entry.chamber)), 0, GEOLOGY_LIMITS.maxChambers),
                labelDe: String(entry.labelDe || "").slice(0, 48),
                amount: clamp(Math.floor(number(entry.amount)), 0, 1000000),
                year: clamp(Math.floor(number(entry.year, 1)), 1, 100000),
            })) : [],
            works: record.works ? {
                kind: record.works.kind === "quarry" ? "quarry" : "mine",
                mineral: String(record.works.mineral || "").slice(0, 32),
                level: clamp(Math.floor(number(record.works.level, 1)), 1, GEOLOGY_LIMITS.maxWorksLevel),
                condition: clamp(number(record.works.condition, 1), 0, 1),
                openedYear: clamp(Math.floor(number(record.works.openedYear, 1)), 1, 100000),
                produced: clamp(Math.floor(number(record.works.produced)), 0, 1000000),
                sealed: Boolean(record.works.sealed),
                lastYear: clamp(Math.floor(number(record.works.lastYear)), 0, 100000),
            } : null,
            treatments: serializeTreatments(record.treatments),
            lastWorkYear: clamp(Math.floor(number(record.lastWorkYear)), 0, 100000),
        };
    }
    model.history = (Array.isArray(snapshot.history) ? snapshot.history : []).slice(-HISTORY_LIMIT);
    model.hazards = (Array.isArray(snapshot.hazards) ? snapshot.hazards : []).slice(-HAZARD_LIMIT);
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
});
