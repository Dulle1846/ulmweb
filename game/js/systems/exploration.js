// Prompt 7 — persistent exploration, charting, scouting and discoveries.
//
// The frontier chunk bitsets stay the single authority for explored ground.
// This ledger only records what the realm knows ABOUT that ground: regional
// progress, knowledge tiers, known sites, known routes, staff, active
// expeditions, discovery reports, geographic records and permanent unlocks.
// Everything is additive and optional in the save (schema 19 unchanged).
import { state } from "../core/state.js";
import { addLog } from "../core/event-log.js";
import { queueMessage } from "../core/presentation-effects.js";
import { addResource } from "./resources.js";
import {
    frontierExploredAt, frontierEnabled, revealFrontierArea, frontierChunkKey, frontierBitsPopcount
} from "../world/frontier.js";
import {
    REGION_TILES, KNOWLEDGE_TIERS, KNOWLEDGE_TIER_BY_ID, LANDSCAPE_VARIETIES,
    NATURAL_WONDERS, HUMAN_TRACES, SETTLEMENT_TYPES, REGION_CHUNKS
} from "../world/world-content-data.js";
import {
    generateWorldRegionContent, regionKeyForTile, regionKeyForChunk, regionNameFor, contentHash,
    REGION_SITE_SURVEY_THRESHOLD
} from "../world/world-content.js";
import { normalizeExpeditionsState, validateExpeditionsState } from "./expeditions.js";

export const EXPLORATION_VERSION = 1;
export const EXPLORATION_PROGRESS_TARGET = 2400;
export const REGION_TOTAL_TILES = REGION_TILES * REGION_TILES; // 4096
export const EXPLORED_FULL_THRESHOLD = 3072;
export const MAX_EXPEDITION_PARTY = 4;
const MAX_REGIONS = 512;
const MAX_SITES = 768;
const MAX_REPORTS = 24;
const MAX_RECORDS = 48;
const MAX_ROUTES = 48;
const MAX_UNLOCKS = 48;
const MAX_ACTIVE_EXPEDITIONS = 4;

const SITE_KIND_ORDER = { wonder: 0, trace: 1, settlement: 2 };
// Ground discovery bookkeeping: one check per region and explored-tile count.
const groundCheckExplored = new Map();
const GROUND_SITE_CHECK_BUDGET = 8;
const WONDER_BY_ID = new Map(NATURAL_WONDERS.map(entry => [entry.id, entry]));
const TRACE_BY_ID = new Map(HUMAN_TRACES.map(entry => [entry.id, entry]));
const SETTLEMENT_BY_ID = new Map(SETTLEMENT_TYPES.map(entry => [entry.id, entry]));

export const EXPEDITION_KINDS = Object.freeze({
    chart: Object.freeze({ id: "chart", label: "Charting Expedition", gold: 18, food: 10, days: 5, circles: 6, radius: 12, staff: "cartographer" }),
    scout: Object.freeze({ id: "scout", label: "Scout Patrol", gold: 10, food: 14, days: 3, circles: 7, radius: 13, staff: "scout" }),
    observe: Object.freeze({ id: "observe", label: "Observation Watch", gold: 8, food: 6, days: 2, circles: 2, radius: 10, staff: "scout" })
});

export const STAFF_COSTS = Object.freeze({
    cartographer: Object.freeze({ gold: 20, food: 0, label: "Court Cartographer" }),
    scout: Object.freeze({ gold: 12, food: 8, label: "Frontier Scout" })
});

const SITE_ACTION_COSTS = Object.freeze({
    wonder: Object.freeze({ gold: 12, food: 0 }),
    trace: Object.freeze({ gold: 6, food: 8 }),
    settlement: Object.freeze({ gold: 10, food: 0 })
});

export function createExplorationState() {
    return {
        version: EXPLORATION_VERSION,
        revision: 0,
        syncedFrontierRevision: -1,
        syncedLegacyRevision: -1,
        regions: {},
        sites: {},
        expeditions: [],
        // Royal survey ledger (landmarks, the active party, history, lore).
        // state.exploration is the single saved and validated expedition
        // ledger: the frontier parties above and the royal survey here.
        royal: null,
        staff: { cartographer: false, scout: false },
        reports: [],
        records: { regions: [], discoveries: [], kingdoms: [] },
        routes: { known: [], unknown: [] },
        unlocks: [],
        totals: {
            legacyTiles: 0,
            frontierTiles: 0,
            exploredTiles: 0,
            regionsSeen: 0,
            regionsExplored: 0,
            regionsScouted: 0,
            wondersKnown: 0,
            wondersStudied: 0,
            tracesKnown: 0,
            tracesExplored: 0,
            settlementsKnown: 0,
            settlementsContacted: 0,
            discoveries: 0,
            insight: 0,
            expeditionsCompleted: 0,
            routesKnown: 0,
            kingdomsKnown: 0
        },
        nextId: 1
    };
}

export function ensureExploration() {
    if (!state.exploration || typeof state.exploration !== "object" || Array.isArray(state.exploration)) {
        state.exploration = createExplorationState();
    }
    return state.exploration;
}

// ── normalisation, serialisation, validation ────────────────────────────────

const isPlain = value => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const num = (value, fallback = 0) => Number.isFinite(Number(value)) ? Number(value) : fallback;
const clampInt = (value, min, max, fallback = 0) => Math.max(min, Math.min(max, Math.trunc(num(value, fallback))));
const shortText = (value, max = 80) => String(value ?? "").slice(0, max);

function sanitizeRegion(key, raw) {
    const [rxRaw, ryRaw] = key.split(",");
    const rx = Math.trunc(Number(rxRaw)), ry = Math.trunc(Number(ryRaw));
    if (!Number.isFinite(rx) || !Number.isFinite(ry)) return null;
    return {
        id: key, rx, ry,
        name: shortText(raw.name || regionNameFor(rx, ry, state.worldSeed || 1), 60),
        explored: clampInt(raw.explored, 0, REGION_TOTAL_TILES),
        total: REGION_TOTAL_TILES,
        farKnown: raw.farKnown === true,
        scouted: raw.scouted === true,
        observed: raw.observed === true,
        charted: raw.charted === true,
        surveyed: raw.surveyed === true,
        sitesCharted: raw.sitesCharted === true,
        siteCount: clampInt(raw.siteCount, 0, 12),
        culture: shortText(raw.culture, 60),
        kingdom: shortText(raw.kingdom, 80),
        landscapeId: shortText(raw.landscapeId, 40),
        landscapeLabel: shortText(raw.landscapeLabel, 60),
        ecologyTrait: shortText(raw.ecologyTrait, 120),
        firstSeenYear: clampInt(raw.firstSeenYear, 0, 100000),
        updatedTick: clampInt(raw.updatedTick, 0, Number.MAX_SAFE_INTEGER)
    };
}

function sanitizeReward(value) {
    if (!isPlain(value)) return {};
    const out = {};
    for (const resource of ["wood", "stone", "gold", "food"]) {
        const amount = Math.trunc(num(value[resource], 0));
        if (amount > 0 && amount <= 100000) out[resource] = amount;
    }
    return out;
}

function sanitizeSite(key, raw) {
    if (!isPlain(raw)) return null;
    const kind = raw.kind === "wonder" ? "wonder" : raw.kind === "trace" ? "trace" : "settlement";
    const typeId = shortText(raw.typeId, 40);
    if (!typeId) return null;
    const x = Math.trunc(num(raw.x, NaN)), y = Math.trunc(num(raw.y, NaN));
    if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
    return {
        key, id: shortText(raw.id || key, 80), regionKey: shortText(raw.regionKey, 30), kind, typeId,
        label: shortText(raw.label, 60), name: shortText(raw.name, 90), x, y,
        known: raw.known === true, resolved: raw.resolved === true,
        status: ["known", "studied", "explored", "contacted"].includes(raw.status) ? raw.status : "known",
        rewardText: shortText(raw.rewardText, 80), unlockId: shortText(raw.unlockId, 50), unlockLabel: shortText(raw.unlockLabel, 80),
        reward: sanitizeReward(raw.reward), insight: clampInt(raw.insight, 1, 9, 1),
        unlock: isPlain(raw.unlock) && raw.unlock.id ? { id: shortText(raw.unlock.id, 50), label: shortText(raw.unlock.label || raw.unlock.id, 80) } : null,
        discoveredYear: clampInt(raw.discoveredYear, 0, 100000)
    };
}

function sanitizeSiteList(value, limit = MAX_RECORDS * 2) {
    if (!Array.isArray(value)) return [];
    return value.slice(0, limit).map(entry => (isPlain(entry) ? {
        name: shortText(entry.name, 90), label: shortText(entry.label, 80),
        region: shortText(entry.region, 60), year: clampInt(entry.year, 0, 100000)
    } : null)).filter(Boolean);
}

function sanitizeRoutes(value) {
    if (!Array.isArray(value)) return [];
    return value.slice(0, MAX_ROUTES).map(entry => (isPlain(entry) ? {
        id: shortText(entry.id, 80), regionKey: shortText(entry.regionKey, 30), name: shortText(entry.name, 70),
        from: isPlain(entry.from) ? { x: Math.trunc(num(entry.from.x)), y: Math.trunc(num(entry.from.y)), label: shortText(entry.from.label, 80) } : null,
        to: isPlain(entry.to) ? { x: Math.trunc(num(entry.to.x)), y: Math.trunc(num(entry.to.y)), label: shortText(entry.to.label, 80) } : null
    } : null)).filter(entry => entry && entry.id && entry.regionKey);
}

export function normalizeExplorationState(snapshot) {
    if (!isPlain(snapshot)) return null;
    const raw = snapshot;
    const out = createExplorationState();
    if (isPlain(raw.regions)) {
        let count = 0;
        for (const [key, value] of Object.entries(raw.regions)) {
            if (count >= MAX_REGIONS) break;
            if (!/^-?\d+,-?\d+$/.test(key) || !isPlain(value)) continue;
            const region = sanitizeRegion(key, value);
            if (!region) continue;
            out.regions[key] = region;
            count++;
        }
    }
    if (isPlain(raw.sites)) {
        let count = 0;
        for (const [key, value] of Object.entries(raw.sites)) {
            if (count >= MAX_SITES) break;
            const site = sanitizeSite(key, value);
            if (!site) continue;
            out.sites[key] = site;
            count++;
        }
    }
    if (Array.isArray(raw.expeditions)) {
        out.expeditions = raw.expeditions.slice(0, MAX_ACTIVE_EXPEDITIONS).map(entry => {
            if (!isPlain(entry)) return null;
            const kind = ["chart", "scout", "observe"].includes(entry.kind) ? entry.kind : null;
            const rx = Math.trunc(num(entry.rx, NaN)), ry = Math.trunc(num(entry.ry, NaN));
            if (!kind || !Number.isFinite(rx) || !Number.isFinite(ry)) return null;
            const departTick = Math.max(0, Math.trunc(num(entry.departTick)));
            const arriveTick = Math.max(departTick, Math.trunc(num(entry.arriveTick, departTick)));
            return { id: shortText(entry.id, 40), kind, rx, ry, regionKey: rx + "," + ry, departTick, arriveTick, status: "travelling" };
        }).filter(Boolean);
    }
    if (isPlain(raw.royal)) {
        out.royal = normalizeExpeditionsState(raw.royal, { assign: false });
    }
    if (isPlain(raw.staff)) {
        out.staff.cartographer = raw.staff.cartographer === true;
        out.staff.scout = raw.staff.scout === true;
    }
    if (Array.isArray(raw.reports)) {
        out.reports = raw.reports.slice(0, MAX_REPORTS).map(entry => (isPlain(entry) ? {
            id: shortText(entry.id, 40), year: clampInt(entry.year, 0, 100000), tick: clampInt(entry.tick, 0, Number.MAX_SAFE_INTEGER),
            kind: shortText(entry.kind, 24), title: shortText(entry.title, 90), text: shortText(entry.text, 240),
            regionKey: shortText(entry.regionKey, 30)
        } : null)).filter(Boolean);
    }
    if (isPlain(raw.records)) {
        out.records.regions = sanitizeSiteList(raw.records.regions, MAX_RECORDS);
        out.records.discoveries = sanitizeSiteList(raw.records.discoveries, MAX_RECORDS);
        out.records.kingdoms = sanitizeSiteList(raw.records.kingdoms, MAX_RECORDS);
    }
    if (isPlain(raw.routes)) {
        out.routes.known = sanitizeRoutes(raw.routes.known);
        out.routes.unknown = sanitizeRoutes(raw.routes.unknown);
    }
    if (Array.isArray(raw.unlocks)) {
        out.unlocks = raw.unlocks.slice(0, MAX_UNLOCKS).map(entry => (isPlain(entry) ? {
            id: shortText(entry.id, 50), label: shortText(entry.label, 80), source: shortText(entry.source, 80), year: clampInt(entry.year, 0, 100000)
        } : null)).filter(entry => entry && entry.id);
    }
    if (isPlain(raw.totals)) {
        for (const key of Object.keys(out.totals)) {
            out.totals[key] = Math.max(0, Math.trunc(num(raw.totals[key])));
        }
    }
    out.nextId = Math.max(1, clampInt(raw.nextId, 1, 1e9, 1));
    out.revision = Math.max(0, clampInt(raw.revision, 0, 1e9));
    // A restored save always recounts the frontier chunks once: the chunk
    // bitsets remain the single authority for explored ground.
    out.syncedFrontierRevision = -1;
    out.syncedLegacyRevision = -1;
    return out;
}

export function serializeExplorationState() {
    const ex = ensureExploration();
    const snapshot = {
        version: EXPLORATION_VERSION,
        revision: ex.revision,
        regions: {}, sites: {}, expeditions: ex.expeditions.slice(0, MAX_ACTIVE_EXPEDITIONS),
        royal: ex.royal ? normalizeExpeditionsState(ex.royal, { assign: false }) : null,
        staff: { cartographer: ex.staff.cartographer === true, scout: ex.staff.scout === true },
        reports: ex.reports.slice(0, MAX_REPORTS),
        records: {
            regions: (ex.records.regions || []).slice(0, MAX_RECORDS),
            discoveries: (ex.records.discoveries || []).slice(0, MAX_RECORDS),
            kingdoms: (ex.records.kingdoms || []).slice(0, MAX_RECORDS)
        },
        routes: {
            known: (ex.routes.known || []).slice(0, MAX_ROUTES),
            unknown: (ex.routes.unknown || []).slice(0, MAX_ROUTES)
        },
        unlocks: (ex.unlocks || []).slice(0, MAX_UNLOCKS),
        totals: { ...ex.totals },
        nextId: ex.nextId
    };
    const regionEntries = Object.entries(ex.regions).slice(0, MAX_REGIONS);
    for (const [key, region] of regionEntries) snapshot.regions[key] = { ...region, total: undefined };
    const siteEntries = Object.entries(ex.sites).slice(0, MAX_SITES);
    for (const [key, site] of siteEntries) snapshot.sites[key] = { ...site };
    return snapshot;
}

export function validateExplorationSnapshot(snapshot) {
    const fail = (message, field) => { const error = new Error(message); error.field = field; throw error; };
    if (!isPlain(snapshot)) fail("exploration state is not an object", "exploration");
    if (snapshot.version !== undefined && Number(snapshot.version) !== EXPLORATION_VERSION) fail("unsupported exploration version", "exploration.version");
    if (!isPlain(snapshot.regions) || Object.keys(snapshot.regions).length > MAX_REGIONS) fail("invalid exploration region ledger", "exploration.regions");
    for (const [key, region] of Object.entries(snapshot.regions)) {
        if (!/^-?\d+,-?\d+$/.test(key) || !isPlain(region) || !Number.isFinite(Number(region.explored)) || Number(region.explored) < 0 || Number(region.explored) > REGION_TOTAL_TILES) {
            fail("invalid exploration region entry", "exploration.regions." + key);
        }
    }
    if (!isPlain(snapshot.sites) || Object.keys(snapshot.sites).length > MAX_SITES) fail("invalid exploration site ledger", "exploration.sites");
    for (const [key, site] of Object.entries(snapshot.sites)) {
        if (!isPlain(site) || !["wonder", "trace", "settlement"].includes(site.kind) || typeof site.typeId !== "string" || !Number.isFinite(Number(site.x)) || !Number.isFinite(Number(site.y))) {
            fail("invalid exploration site entry", "exploration.sites." + key);
        }
    }
    if (snapshot.expeditions !== undefined && (!Array.isArray(snapshot.expeditions) || snapshot.expeditions.length > MAX_ACTIVE_EXPEDITIONS)) fail("invalid exploration expedition list", "exploration.expeditions");
    for (const [index, entry] of (snapshot.expeditions || []).entries()) {
        if (!isPlain(entry) || !["chart", "scout", "observe"].includes(entry.kind) || !Number.isFinite(Number(entry.rx)) || !Number.isFinite(Number(entry.ry)) || !Number.isFinite(Number(entry.arriveTick))) {
            fail("invalid exploration expedition entry", "exploration.expeditions[" + index + "]");
        }
    }
    if (snapshot.royal !== undefined && snapshot.royal !== null) {
        try {
            validateExpeditionsState(snapshot.royal);
        } catch (error) {
            fail(error.message || "invalid royal expedition ledger", "exploration.royal");
        }
    }
    if (snapshot.staff !== undefined && (!isPlain(snapshot.staff) || typeof snapshot.staff.cartographer !== "boolean" || typeof snapshot.staff.scout !== "boolean")) fail("invalid exploration staff", "exploration.staff");
    if (snapshot.reports !== undefined && (!Array.isArray(snapshot.reports) || snapshot.reports.length > MAX_REPORTS)) fail("invalid exploration reports", "exploration.reports");
    if (snapshot.records !== undefined) {
        if (!isPlain(snapshot.records)) fail("invalid exploration records", "exploration.records");
        for (const key of ["regions", "discoveries", "kingdoms"]) {
            if (snapshot.records[key] !== undefined && (!Array.isArray(snapshot.records[key]) || snapshot.records[key].length > MAX_RECORDS)) fail("invalid exploration record list", "exploration.records." + key);
        }
    }
    if (snapshot.routes !== undefined) {
        if (!isPlain(snapshot.routes)) fail("invalid exploration routes", "exploration.routes");
        for (const key of ["known", "unknown"]) {
            if (snapshot.routes[key] !== undefined && (!Array.isArray(snapshot.routes[key]) || snapshot.routes[key].length > MAX_ROUTES)) fail("invalid exploration route list", "exploration.routes." + key);
        }
    }
    if (snapshot.unlocks !== undefined && (!Array.isArray(snapshot.unlocks) || snapshot.unlocks.length > MAX_UNLOCKS)) fail("invalid exploration unlocks", "exploration.unlocks");
    if (snapshot.totals !== undefined && !isPlain(snapshot.totals)) fail("invalid exploration totals", "exploration.totals");
    return true;
}

export function restoreExplorationState(snapshot) {
    const normalized = normalizeExplorationState(snapshot);
    state.exploration = normalized || createExplorationState();
    // Region landscape headlines follow the world generator. A card charted
    // under an older rule keeps its site, route and progress records; only the
    // derived landscape label and trait refresh so the card matches the map.
    for (const region of Object.values(state.exploration.regions)) {
        if (!region.charted && !region.sitesCharted) continue;
        const content = generateWorldRegionContent(region.rx, region.ry);
        if (!content || !content.landscape) continue;
        region.landscapeId = content.landscape.id || "";
        region.landscapeLabel = content.landscape.label || "";
        region.ecologyTrait = content.landscape.trait || "";
    }
    // A restored realm re-checks every known region once so a hidden site on
    // already walked ground is discovered on the next sync.
    groundCheckExplored.clear();
    return state.exploration;
}

// ── exploration helpers ─────────────────────────────────────────────────────

export function isTileExplored(tx, ty) {
    const x = Math.floor(Number(tx)), y = Math.floor(Number(ty));
    if (!Number.isFinite(x) || !Number.isFinite(y)) return false;
    const W = Number(state.worldW) || 0, H = Number(state.worldH) || 0;
    if (x >= 0 && y >= 0 && x < W && y < H) {
        return Boolean(state.explored?.[x]?.[y]);
    }
    return frontierExploredAt(x, y);
}

function regionKeyForValidTile(tx, ty) {
    return regionKeyForTile(Math.floor(tx), Math.floor(ty));
}

function bumpRevision(ex) {
    ex.revision = (Number(ex.revision) || 0) + 1;
}

function pushReport(ex, { kind, title, text, regionKey = "", year = state.year || 1 }) {
    ex.reports.unshift({ id: "report-" + (ex.nextId++), year, tick: Number(state.tick) || 0, kind, title: text ? shortText(title, 90) : shortText(title, 90), text: shortText(text || "", 240), regionKey });
    if (ex.reports.length > MAX_REPORTS) ex.reports.length = MAX_REPORTS;
}

function pushRecord(ex, list, entry, key = "name") {
    const bucket = ex.records[list];
    if (!Array.isArray(bucket)) return;
    const existing = bucket.find(item => String(item[key] || item.id || item.title) === String(entry[key] || entry.id || entry.title));
    if (existing) return;
    bucket.unshift(entry);
    if (bucket.length > MAX_RECORDS) bucket.length = MAX_RECORDS;
}

function addUnlock(ex, unlock, source) {
    if (!unlock || !unlock.id) return;
    if (ex.unlocks.some(entry => entry.id === unlock.id)) return;
    ex.unlocks.unshift({ id: unlock.id, label: unlock.label || unlock.id, source: source || "", year: Number(state.year) || 1 });
    if (ex.unlocks.length > MAX_UNLOCKS) ex.unlocks.length = MAX_UNLOCKS;
}

function ensureRegionRecord(ex, rx, ry) {
    const key = rx + "," + ry;
    let region = ex.regions[key];
    if (!region) {
        region = {
            id: key, rx, ry, name: regionNameFor(rx, ry, Number(state.worldSeed) || 1), explored: 0, total: REGION_TOTAL_TILES,
            farKnown: false, scouted: false, observed: false, charted: false, surveyed: false, sitesCharted: false,
            siteCount: 0, culture: "", kingdom: "", landscapeId: "", landscapeLabel: "", ecologyTrait: "",
            firstSeenYear: Number(state.year) || 1, updatedTick: Number(state.tick) || 0
        };
        if (Object.keys(ex.regions).length >= MAX_REGIONS) return null;
        ex.regions[key] = region;
    }
    return region;
}

function chartRegionContent(ex, region, mode = "survey") {
    const content = generateWorldRegionContent(region.rx, region.ry);
    if (!content) { region.sitesCharted = true; return 0; }
    region.name = content.name || region.name;
    region.culture = content.culture || "";
    region.kingdom = content.kingdom || "";
    region.landscapeId = content.landscape?.id || "";
    region.landscapeLabel = content.landscape?.label || "";
    region.ecologyTrait = content.landscape?.trait || "";
    region.charted = true;
    region.siteCount = content.sites.length;
    let revealed = 0;
    for (const site of content.sites) {
        const key = region.id + "|" + site.id;
        const existing = ex.sites[key];
        const onGround = isTileExplored(site.x, site.y);
        const shouldKnow = mode === "scout" || mode === "observe" || existing?.known || onGround
            || region.scouted || region.observed
            || (mode === "survey" && region.explored >= 1024)
            || content.sites.indexOf(site) === 0;
        if (!existing) {
            if (Object.keys(ex.sites).length >= MAX_SITES) break;
            const rewardText = site.reward ? Object.entries(site.reward).map(([k, v]) => v + " " + k).join(", ") : "";
            ex.sites[key] = {
                key, id: site.id, regionKey: region.id, kind: site.kind, typeId: site.typeId,
                label: site.label, name: site.name, x: site.x, y: site.y,
                known: shouldKnow, resolved: false, status: "known", rewardText,
                unlockId: site.unlock?.id || "", unlockLabel: site.unlock?.label || "",
                reward: sanitizeReward(site.reward), insight: Math.max(1, Math.trunc(Number(site.insight) || 1)),
                unlock: site.unlock?.id ? { id: site.unlock.id, label: site.unlock.label || site.unlock.id } : null,
                discoveredYear: Number(state.year) || 1
            };
            if (shouldKnow) {
                revealed++;
                pushReport(ex, { kind: site.kind, title: site.name, text: site.lore, regionKey: region.id });
                if (site.kind === "settlement") pushRecord(ex, "kingdoms", { name: content.kingdom || site.name, label: `${site.label} of the ${content.culture}`, region: content.name, year: Number(state.year) || 1 });
            }
        } else if (shouldKnow && !existing.known) {
            existing.known = true;
            revealed++;
            pushReport(ex, { kind: site.kind, title: site.name, text: site.lore, regionKey: region.id });
        }
    }
    // Route hints: one route per region is known to locals, others stay unknown until contact or scout.
    for (const route of content.routes) {
        const known = ex.routes.known.some(r => r.id === route.id);
        const unknown = ex.routes.unknown.some(r => r.id === route.id);
        if (known) continue;
        if ((mode === "scout" || mode === "observe" || region.scouted || region.observed) && route.known !== false) {
            markRouteKnown(ex, route, region);
        } else if (!unknown) {
            ex.routes.unknown.unshift({ id: route.id, regionKey: region.id, name: route.name, from: route.from, to: route.to });
            if (ex.routes.unknown.length > MAX_ROUTES) ex.routes.unknown.length = MAX_ROUTES;
        }
    }
    region.sitesCharted = true;
    if (mode === "survey") region.surveyed = true;
    region.updatedTick = Number(state.tick) || 0;
    return revealed;
}

// Walking onto a hidden site's tile reveals it. The record is created if the
// region has not been charted yet, and a settlement also records its kingdom.
function revealGroundSite(ex, region, content, site) {
    const key = region.id + "|" + site.id;
    let record = ex.sites[key];
    if (!record) {
        if (Object.keys(ex.sites).length >= MAX_SITES) return false;
        const rewardText = site.reward ? Object.entries(site.reward).map(([k, v]) => v + " " + k).join(", ") : "";
        record = ex.sites[key] = {
            key, id: site.id, regionKey: region.id, kind: site.kind, typeId: site.typeId,
            label: site.label, name: site.name, x: site.x, y: site.y,
            known: false, resolved: false, status: "known", rewardText,
            unlockId: site.unlock?.id || "", unlockLabel: site.unlock?.label || "",
            reward: sanitizeReward(site.reward), insight: Math.max(1, Math.trunc(Number(site.insight) || 1)),
            unlock: site.unlock?.id ? { id: site.unlock.id, label: site.unlock.label || site.unlock.id } : null,
            discoveredYear: Number(state.year) || 1
        };
    }
    if (record.known) return false;
    record.known = true;
    pushReport(ex, { kind: site.kind, title: site.name, text: site.lore, regionKey: region.id });
    if (site.kind === "settlement") {
        pushRecord(ex, "kingdoms", { name: content.kingdom || site.name, label: `${site.label} of the ${content.culture}`, region: content.name, year: Number(state.year) || 1 });
    }
    addLog("DISCOVERED · " + String(site.name || site.label || "SITE").toUpperCase(), "#e4bd72", "exploration");
    return true;
}

function discoverSitesOnGround(ex, region) {
    if (!region || region.explored <= 0) return 0;
    if (groundCheckExplored.get(region.id) === region.explored) return 0;
    const content = generateWorldRegionContent(region.rx, region.ry);
    groundCheckExplored.set(region.id, region.explored);
    if (!content || !content.sites.length) return 0;
    let revealed = 0;
    for (const site of content.sites) {
        if (!isTileExplored(site.x, site.y)) continue;
        if (revealGroundSite(ex, region, content, site)) revealed++;
    }
    return revealed;
}

function markRouteKnown(ex, route, region) {
    if (!route || ex.routes.known.some(r => r.id === route.id)) return;
    ex.routes.known.unshift({ id: route.id, regionKey: route.regionKey || region.id, name: route.name, from: route.from, to: route.to });
    if (ex.routes.known.length > MAX_ROUTES) ex.routes.known.length = MAX_ROUTES;
    ex.routes.unknown = ex.routes.unknown.filter(r => r.id !== route.id);
    bumpRevision(ex);
}

function markNeighboursFarKnown(ex, region) {
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const neighbour = ensureRegionRecord(ex, region.rx + dx, region.ry + dy);
        if (!neighbour || neighbour.explored > 0) continue;
        if (!neighbour.farKnown) {
            neighbour.farKnown = true;
            neighbour.name = regionNameFor(neighbour.rx, neighbour.ry, Number(state.worldSeed) || 1);
        }
    }
}

function recountRegionsFromChunks(ex) {
    const counts = new Map();
    let frontierTiles = 0;
    let changed = false;
    const chunks = state.frontier?.chunks;
    if (chunks && typeof chunks.forEach === "function" && frontierEnabled()) {
        for (const [key, bits] of chunks) {
            const count = frontierBitsPopcount(bits);
            if (!count) continue;
            const comma = String(key).indexOf(",");
            if (comma < 1) continue;
            const cx = Number(key.slice(0, comma)), cy = Number(key.slice(comma + 1));
            if (!Number.isFinite(cx) || !Number.isFinite(cy)) continue;
            const regionKey = regionKeyForChunk(cx, cy);
            counts.set(regionKey, (counts.get(regionKey) || 0) + count);
            frontierTiles += count;
        }
    }
    // Existing regions that now have zero explored tiles keep any knowledge
    // flags but lose the explored count.
    // Legacy heartland tiles are explored ground too: attribute them to their
    // regions without adding them to the frontier tile total.
    const explored = state.explored;
    if (Array.isArray(explored) && explored.length) {
        const limitX = Math.min(explored.length, Number(state.worldW) || explored.length);
        for (let x = 0; x < limitX; x++) {
            const column = explored[x];
            if (!column) continue;
            const rx = Math.floor(x / REGION_TILES);
            const limitY = Math.min(column.length, Number(state.worldH) || column.length);
            for (let y = 0; y < limitY; y++) {
                if (!column[y]) continue;
                const key = rx + "," + Math.floor(y / REGION_TILES);
                counts.set(key, (counts.get(key) || 0) + 1);
            }
        }
    }
    for (const [key, region] of Object.entries(ex.regions)) {
        const before = region.explored;
        region.explored = Math.min(REGION_TOTAL_TILES, counts.get(key) || 0);
        if (region.explored !== before) changed = true;
        if (region.explored > 0 && !region.culture && !region.charted) {
            region.name = regionNameFor(region.rx, region.ry, Number(state.worldSeed) || 1);
        }
    }
    for (const [key, count] of counts) {
        const region = ex.regions[key] || ensureRegionRecord(ex, Number(key.split(",")[0]), Number(key.split(",")[1]));
        if (!region) continue;
        const before = region.explored;
        region.explored = Math.min(REGION_TOTAL_TILES, count);
        if (region.explored !== before) changed = true;
        if (region.explored > 0 && before === 0) {
            region.firstSeenYear = region.firstSeenYear || Number(state.year) || 1;
            pushRecord(ex, "regions", { name: region.name, label: "Region entered", region: region.name, year: Number(state.year) || 1 });
        }
    }
    return { frontierTiles, changed };
}

function legacyTileCount() {
    const explored = state.explored;
    if (!Array.isArray(explored) || !explored.length) return 0;
    let total = 0;
    for (let x = 0; x < explored.length; x++) {
        const column = explored[x];
        if (!column) continue;
        for (let y = 0; y < column.length; y++) if (column[y]) total++;
    }
    return total;
}

function recomputeTotals(ex) {
    let seen = 0, explored = 0, scouted = 0;
    for (const region of Object.values(ex.regions)) {
        if (region.explored > 0) seen++;
        if (region.explored >= EXPLORED_FULL_THRESHOLD || region.scouted) explored++;
        if (region.scouted) scouted++;
    }
    let wondersKnown = 0, wondersStudied = 0, tracesKnown = 0, tracesExplored = 0, settlementsKnown = 0, settlementsContacted = 0;
    for (const site of Object.values(ex.sites)) {
        if (!site.known) continue;
        if (site.kind === "wonder") { wondersKnown++; if (site.resolved) wondersStudied++; }
        else if (site.kind === "trace") { tracesKnown++; if (site.resolved) tracesExplored++; }
        else { settlementsKnown++; if (site.resolved) settlementsContacted++; }
    }
    ex.totals.regionsSeen = seen;
    ex.totals.regionsExplored = explored;
    ex.totals.regionsScouted = scouted;
    ex.totals.wondersKnown = wondersKnown;
    ex.totals.wondersStudied = wondersStudied;
    ex.totals.tracesKnown = tracesKnown;
    ex.totals.tracesExplored = tracesExplored;
    ex.totals.settlementsKnown = settlementsKnown;
    ex.totals.settlementsContacted = settlementsContacted;
    ex.totals.routesKnown = ex.routes.known.length;
    ex.totals.kingdomsKnown = ex.records.kingdoms.length;
    ex.totals.exploredTiles = (Number(ex.totals.legacyTiles) || 0) + (Number(ex.totals.frontierTiles) || 0);
}

/**
 * Reconcile the exploration ledger with the frontier chunk bitsets. Bounded:
 * at most `budget` regions generate their site rosters per call, so a long pan
 * never turns into a multi-region survey inside one frame.
 */
export function syncExplorationFromFrontier({ budget = 2 } = {}) {
    const ex = ensureExploration();
    const frontierRevision = frontierEnabled() ? (Number(state.frontier?.revision) || 0) : 0;
    const legacyRevision = Number(state.exploredRevision) || 0;
    let changed = false;
    if (ex.syncedFrontierRevision !== frontierRevision || ex.syncedLegacyRevision !== legacyRevision) {
        // A restored save recounts once, because the chunk bitsets are the only
        // authority for explored ground. That recount used to raise the
        // revision even when it found exactly the numbers the ledger already
        // held, which made a load look like a discovery to every consumer keyed
        // on the revision (PASS 2346). Bump only when a count really moved.
        const recount = recountRegionsFromChunks(ex);
        if (recount.frontierTiles !== (Number(ex.totals.frontierTiles) || 0)) changed = true;
        ex.totals.frontierTiles = recount.frontierTiles;
        if (recount.changed) changed = true;
        if (ex.syncedLegacyRevision !== legacyRevision) {
            const legacyTiles = legacyTileCount();
            if (legacyTiles !== (Number(ex.totals.legacyTiles) || 0)) changed = true;
            ex.totals.legacyTiles = legacyTiles;
            ex.syncedLegacyRevision = legacyRevision;
        }
        ex.syncedFrontierRevision = frontierRevision;
    }
    // Chart site rosters for explored regions, most-explored first, bounded.
    if (budget > 0) {
        const pending = Object.values(ex.regions)
            .filter(region => region.explored >= REGION_SITE_SURVEY_THRESHOLD && !region.sitesCharted && !region.scouted && !region.observed)
            .sort((a, b) => b.explored - a.explored);
        let generated = 0;
        for (const region of pending) {
            if (generated >= budget) break;
            chartRegionContent(ex, region, "survey");
            generated++;
            changed = true;
        }
        const frontierPending = Object.values(ex.regions).filter(region => (region.scouted || region.observed) && !region.sitesCharted);
        for (const region of frontierPending) {
            if (generated >= budget) break;
            chartRegionContent(ex, region, region.scouted ? "scout" : "observe");
            generated++;
            changed = true;
        }
    }
    // Walking onto a hidden site reveals it even in an already charted region.
    // This pass runs on its own small budget so a queued regional survey can
    // never starve it: only the regions whose explored count grew since the
    // last check are visited, so a walking player sees each discovery on the
    // next day tick.
    const groundPending = Object.values(ex.regions)
        .filter(region => region.explored > 0 && groundCheckExplored.get(region.id) !== region.explored)
        .sort((a, b) => b.explored - a.explored);
    let groundChecked = 0;
    for (const region of groundPending) {
        if (groundChecked >= GROUND_SITE_CHECK_BUDGET) break;
        groundChecked++;
        if (discoverSitesOnGround(ex, region)) changed = true;
    }
    if (changed) {
        recomputeTotals(ex);
        bumpRevision(ex);
    }
    return ex;
}

// ── knowledge / fog tiers ───────────────────────────────────────────────────

export function currentViewRegionKeys() {
    const keys = new Set();
    if (!state.canvas || !state.camera) return keys;
    const zoom = Number(state.zoom) || 1;
    const cellPx = 48 * zoom;
    if (!(cellPx > 0)) return keys;
    const left = Number(state.camera.x) / cellPx, top = Number(state.camera.y) / cellPx;
    const right = (Number(state.camera.x) + Number(state.canvas.width || 0)) / cellPx;
    const bottom = (Number(state.camera.y) + Number(state.canvas.height || 0)) / cellPx;
    if (![left, top, right, bottom].every(Number.isFinite)) return keys;
    const x0 = Math.floor(left / REGION_TILES), x1 = Math.floor(right / REGION_TILES);
    const y0 = Math.floor(top / REGION_TILES), y1 = Math.floor(bottom / REGION_TILES);
    if ((x1 - x0 + 1) * (y1 - y0 + 1) > 64) return keys;
    for (let ry = y0; ry <= y1; ry++) for (let rx = x0; rx <= x1; rx++) keys.add(rx + "," + ry);
    return keys;
}

export function regionKnowledgeTier(region, { visible = false } = {}) {
    if (!region) return "unknown";
    if (region.scouted) return "scouted";
    if (region.observed) return "observed";
    if (visible) return "visible";
    if ((Number(region.explored) || 0) > 0) return "seen";
    if (region.farKnown) return "farKnown";
    return "unknown";
}

export function regionStatusLabel(region) {
    if (!region) return "unknown";
    if (region.scouted) return "scouted";
    if (region.observed) return "observed";
    const explored = Number(region.explored) || 0;
    if (explored >= REGION_TOTAL_TILES * 0.96) return "complete";
    if (explored >= EXPLORED_FULL_THRESHOLD) return "explored";
    if (explored > 0) return "partial";
    if (region.farKnown) return "farKnown";
    return "unknown";
}

/**
 * Fog tier for one tile. Explored ground never returns to unknown, even after
 * its chunk is evicted from the render cache, because the tier reads the
 * persistent frontier chunk bitsets and the exploration ledger only.
 */
export function explorationFogTierAt(tx, ty, { visible = null } = {}) {
    const ex = ensureExploration();
    const explored = isTileExplored(tx, ty);
    const key = regionKeyForValidTile(tx, ty);
    const region = ex.regions[key] || null;
    const inView = visible === null ? currentViewRegionKeys().has(key) : Boolean(visible);
    if (explored) {
        if (region?.scouted) return "scouted";
        if (region?.observed) return "observed";
        return inView ? "visible" : "seen";
    }
    if (region) {
        if (region.scouted) return "scouted";
        if (region.observed) return "observed";
        if (region.farKnown || region.explored > 0) return "farKnown";
    }
    return "unknown";
}

// ── staff ───────────────────────────────────────────────────────────────────

export function appointCartographer() {
    const ex = ensureExploration();
    if (!state.hasStarted) return { ok: false, reason: "no-realm" };
    if (ex.staff.cartographer) return { ok: false, reason: "cartographer-already-appointed" };
    const cost = STAFF_COSTS.cartographer;
    if ((Number(state.resources?.gold) || 0) < cost.gold) return { ok: false, reason: "not-enough-gold" };
    addResource("gold", -cost.gold);
    ex.staff.cartographer = true;
    pushReport(ex, { kind: "staff", title: "Court Cartographer Appointed", text: "Charts now draw every region in full and charting expeditions travel one quarter faster." });
    pushRecord(ex, "regions", { name: "Court Cartographer", label: "Staff appointed", region: "", year: Number(state.year) || 1 });
    bumpRevision(ex);
    addLog("COURT CARTOGRAPHER APPOINTED", "#e4bd72", "exploration");
    return { ok: true, message: "CARTOGRAPHER APPOINTED · CHARTS REACH FURTHER" };
}

export function appointScout() {
    const ex = ensureExploration();
    if (!state.hasStarted) return { ok: false, reason: "no-realm" };
    if (ex.staff.scout) return { ok: false, reason: "scout-already-appointed" };
    const cost = STAFF_COSTS.scout;
    if ((Number(state.resources?.gold) || 0) < cost.gold) return { ok: false, reason: "not-enough-gold" };
    if ((Number(state.resources?.food) || 0) < cost.food) return { ok: false, reason: "not-enough-food" };
    addResource("gold", -cost.gold);
    addResource("food", -cost.food);
    ex.staff.scout = true;
    pushReport(ex, { kind: "staff", title: "Frontier Scout Appointed", text: "Scout patrols cover more ground and observation watches cost less time." });
    pushRecord(ex, "regions", { name: "Frontier Scout", label: "Staff appointed", region: "", year: Number(state.year) || 1 });
    bumpRevision(ex);
    addLog("FRONTIER SCOUT APPOINTED", "#e4bd72", "exploration");
    return { ok: true, message: "SCOUT APPOINTED · PATROLS REVEAL ALL SITES" };
}

// ── expeditions ─────────────────────────────────────────────────────────────

export function expeditionTravelDays(kindId, rx, ry, ex = ensureExploration()) {
    const kind = EXPEDITION_KINDS[kindId];
    if (!kind) return Infinity;
    const W = Number(state.worldW) || 160, H = Number(state.worldH) || 160;
    const distance = Math.hypot((rx + 0.5) * REGION_TILES - W / 2, (ry + 0.5) * REGION_TILES - H / 2);
    let days = Math.max(1, Math.round(kind.days * (0.55 + Math.min(1.4, distance / 420))));
    if (kind.staff === "cartographer" && ex.staff.cartographer) days = Math.max(1, Math.ceil(days * 0.75));
    else if (kind.staff === "scout" && ex.staff.scout) days = Math.max(1, Math.ceil(days * 0.75));
    return Math.min(24, days);
}

export function dispatchExpedition(kindId, rx, ry) {
    const ex = ensureExploration();
    if (!state.hasStarted) return { ok: false, reason: "no-realm" };
    const kind = EXPEDITION_KINDS[kindId];
    if (!kind) return { ok: false, reason: "unknown-expedition-kind" };
    const rxi = Math.trunc(Number(rx)), ryi = Math.trunc(Number(ry));
    if (!Number.isFinite(rxi) || !Number.isFinite(ryi)) return { ok: false, reason: "unknown-region" };
    if (ex.expeditions.length >= MAX_ACTIVE_EXPEDITIONS) return { ok: false, reason: "too-many-expeditions" };
    const regionKey = rxi + "," + ryi;
    if (ex.expeditions.some(entry => entry.regionKey === regionKey && entry.kind === kindId)) return { ok: false, reason: "expedition-already-bound" };
    if ((Number(state.resources?.gold) || 0) < kind.gold) return { ok: false, reason: "not-enough-gold" };
    if ((Number(state.resources?.food) || 0) < kind.food) return { ok: false, reason: "not-enough-food" };
    const region = ensureRegionRecord(ex, rxi, ryi);
    if (!region) return { ok: false, reason: "atlas-full" };
    if ((kindId === "scout" || kindId === "observe") && region.charted && region.scouted && kindId === "scout") {
        return { ok: false, reason: "region-already-scouted" };
    }
    addResource("gold", -kind.gold);
    addResource("food", -kind.food);
    const days = expeditionTravelDays(kindId, rxi, ryi, ex);
    const departTick = Number(state.tick) || 0;
    const expedition = {
        id: "survey-" + (ex.nextId++), kind: kindId, rx: rxi, ry: ryi, regionKey,
        departTick, arriveTick: departTick + days, status: "travelling"
    };
    ex.expeditions.push(expedition);
    region.name = region.name || regionNameFor(rxi, ryi, Number(state.worldSeed) || 1);
    pushReport(ex, { kind: "expedition", title: kind.label + " dispatched to " + region.name, text: "The party leaves the court and will report in " + days + (days === 1 ? " day." : " days."), regionKey });
    bumpRevision(ex);
    addLog(kind.label.toUpperCase() + " TO " + region.name.toUpperCase(), "#8fc7e8", "exploration");
    return { ok: true, message: kind.label.toUpperCase() + " DISPATCHED · " + days + (days === 1 ? " DAY" : " DAYS"), expeditionId: expedition.id, days, regionKey };
}

export function dispatchChartExpedition(rx, ry) { return dispatchExpedition("chart", rx, ry); }
export function dispatchScoutExpedition(rx, ry) { return dispatchExpedition("scout", rx, ry); }
export function orderRegionWatch(rx, ry) { return dispatchExpedition("observe", rx, ry); }

function revealRegionGround(rx, ry, circles, radius) {
    const seed = contentHash(Number(state.worldSeed) || 1, rx * 37 + 5, ry * 53 + 11);
    const baseX = rx * REGION_TILES, baseY = ry * REGION_TILES;
    const anchors = circles >= 5
        ? [[0.5, 0.5], [0.2, 0.2], [0.8, 0.2], [0.2, 0.8], [0.8, 0.8], [0.5, 0.15], [0.5, 0.85], [0.15, 0.5], [0.85, 0.5]]
        : [[0.5, 0.5], [0.25, 0.5], [0.75, 0.5]];
    let revealed = 0;
    for (let i = 0; i < Math.min(circles, anchors.length); i++) {
        const jx = (contentHash(seed, i, 3) % 5) - 2;
        const jy = (contentHash(seed, i, 7) % 5) - 2;
        const tx = Math.round(baseX + anchors[i][0] * REGION_TILES + jx);
        const ty = Math.round(baseY + anchors[i][1] * REGION_TILES + jy);
        if (revealFrontierArea(tx, ty, radius)) revealed++;
    }
    return revealed;
}

function completeExpedition(ex, expedition) {
    const kind = EXPEDITION_KINDS[expedition.kind];
    const region = ensureRegionRecord(ex, expedition.rx, expedition.ry);
    if (!region) return;
    region.name = region.name || regionNameFor(region.rx, region.ry, Number(state.worldSeed) || 1);
    const radiusBoost = ex.staff.cartographer && expedition.kind === "chart" ? 4 : 0;
    let circles = kind.circles + (ex.staff.scout && expedition.kind === "scout" ? 2 : 0);
    if (expedition.kind === "observe") circles = kind.circles + (ex.staff.scout ? 1 : 0);
    let revealedGround = 0;
    if (frontierEnabled()) {
        revealedGround = revealRegionGround(region.rx, region.ry, circles, kind.radius + radiusBoost);
    }
    if (expedition.kind === "scout") region.scouted = true;
    else if (expedition.kind === "observe") region.observed = true;
    else { region.surveyed = true; region.charted = true; }
    markNeighboursFarKnown(ex, region);
    // The revealed bitsets are authoritative: recount before charting sites so
    // on-ground discoveries match the map exactly.
    ex.syncedFrontierRevision = -1;
    syncExplorationFromFrontier({ budget: 0 });
    const revealedSites = chartRegionContent(ex, region, expedition.kind);
    recomputeTotals(ex);
    const summary = expedition.kind === "chart"
        ? (revealedSites > 0
            ? "The cartographers map " + region.name + " and log " + revealedSites + " site" + (revealedSites === 1 ? "" : "s") + "."
            : "The cartographers map every approach to " + region.name + " and chart the ground. No site is in reach from the road; a scout patrol walks the valleys and names them.")
        : expedition.kind === "scout"
            ? "The scouts walk every valley of " + region.name + ". All " + region.siteCount + " sites are now known and its routes are charted."
            : "A watch is kept on " + region.name + ". Its sites are known and the ground is being observed.";
    pushReport(ex, { kind: "expedition", title: kind.label + " returned from " + region.name, text: summary + (revealedGround ? " New ground was added to the royal map." : ""), regionKey: region.id });
    pushRecord(ex, "regions", { name: region.name, label: kind.label + " completed", region: region.name, year: Number(state.year) || 1 });
    ex.totals.expeditionsCompleted = (Number(ex.totals.expeditionsCompleted) || 0) + 1;
    bumpRevision(ex);
    addLog(kind.label.toUpperCase() + " RETURNED · " + region.name.toUpperCase(), "#a5d6a7", "exploration");
    queueMessage(kind.label.toUpperCase() + " RETURNED", region.name.toUpperCase() + (revealedSites > 0
        ? " · " + revealedSites + " SITE" + (revealedSites === 1 ? "" : "S")
        : " · GROUND CHARTED"), 2600);
}

export function updateExploration() {
    if (!state.hasStarted) return { ok: false, arrived: 0 };
    const ex = ensureExploration();
    const tick = Number(state.tick) || 0;
    let arrived = 0;
    if (ex.expeditions.length) {
        const due = ex.expeditions.filter(entry => entry.arriveTick <= tick);
        if (due.length) {
            const keep = [];
            for (const entry of ex.expeditions) {
                if (entry.arriveTick <= tick && arrived < 2) {
                    completeExpedition(ex, entry);
                    arrived++;
                } else keep.push(entry);
            }
            ex.expeditions = keep;
        }
    }
    syncExplorationFromFrontier({ budget: arrived ? 2 : 1 });
    return { ok: true, arrived };
}

export function updateExplorationAnnual() {
    if (!state.hasStarted) return { ok: false, gold: 0, food: 0 };
    const ex = syncExplorationFromFrontier({ budget: 2 });
    const studied = Math.min(12, Number(ex.totals.wondersStudied) || 0);
    const routes = Math.min(10, Number(ex.totals.routesKnown) || 0);
    if (studied > 0) addResource("gold", studied);
    if (routes > 0) addResource("food", routes);
    if (studied || routes) {
        pushReport(ex, { kind: "annual", title: "Royal Survey Accounts", text: "Studied wonders bring " + studied + " gold in scholars' fees and known routes add " + routes + " food in waystation trade." });
    }
    return { ok: true, gold: studied, food: routes };
}

// ── site discoveries with real consequences ─────────────────────────────────

function findSiteRecord(ref) {
    const ex = ensureExploration();
    if (!ref) return null;
    if (ex.sites[ref]) return ex.sites[ref];
    for (const site of Object.values(ex.sites)) if (site.id === ref) return site;
    return null;
}

function siteCatalogEntry(site) {
    if (site.kind === "wonder") return WONDER_BY_ID.get(site.typeId) || null;
    if (site.kind === "trace") return TRACE_BY_ID.get(site.typeId) || null;
    return SETTLEMENT_BY_ID.get(site.typeId) || null;
}

export function resolveExplorationSite(ref) {
    const ex = ensureExploration();
    const site = findSiteRecord(ref);
    if (!state.hasStarted) return { ok: false, reason: "no-realm" };
    if (!site) return { ok: false, reason: "unknown-site" };
    if (!site.known) return { ok: false, reason: "site-not-yet-discovered" };
    if (site.resolved) return { ok: false, reason: "already-resolved" };
    const cost = SITE_ACTION_COSTS[site.kind];
    const entry = siteCatalogEntry(site);
    if (!entry) return { ok: false, reason: "unknown-site-type" };
    if ((Number(state.resources?.gold) || 0) < cost.gold) return { ok: false, reason: "not-enough-gold" };
    if ((Number(state.resources?.food) || 0) < cost.food) return { ok: false, reason: "not-enough-food" };
    if (cost.gold) addResource("gold", -cost.gold);
    if (cost.food) addResource("food", -cost.food);
    const reward = site.reward && Object.keys(site.reward).length ? site.reward : sanitizeReward(entry.reward);
    const unlock = site.unlock && site.unlock.id ? site.unlock : entry.unlock || null;
    for (const [resource, amount] of Object.entries(reward)) {
        const value = Math.max(0, Math.trunc(Number(amount) || 0));
        if (!value) continue;
        if (resource in (state.resources || {})) addResource(resource, value);
    }
    const gained = Object.entries(reward).map(([k, v]) => "+" + v + " " + k).join(" · ");
    if (unlock) addUnlock(ex, unlock, site.name);
    const insight = Math.max(1, Math.trunc(Number(site.insight) || Number(entry.insight) || (site.kind === "settlement" ? 2 : 1)));
    ex.totals.insight = (Number(ex.totals.insight) || 0) + insight;
    ex.totals.discoveries = (Number(ex.totals.discoveries) || 0) + 1;
    site.resolved = true;
    site.status = site.kind === "wonder" ? "studied" : site.kind === "trace" ? "explored" : "contacted";
    const region = ex.regions[site.regionKey];
    if (site.kind === "settlement") {
        const content = generateWorldRegionContent(region?.rx ?? Math.floor(site.x / REGION_TILES), region?.ry ?? Math.floor(site.y / REGION_TILES));
        for (const route of content?.routes || []) if (route.betweenSettlements || route.from?.label === site.name) markRouteKnown(ex, route, content);
        pushRecord(ex, "kingdoms", { name: (region?.kingdom || "Frontier Realm") + " · " + site.name, label: entry.label + " contacted", region: region?.name || "", year: Number(state.year) || 1 });
        addUnlock(ex, { id: "alliance-" + entry.id, label: "Alliance Envoy · " + entry.label }, site.name);
    }
    pushRecord(ex, "discoveries", { name: site.name, label: site.kind === "wonder" ? "Wonder studied" : site.kind === "trace" ? "Trace explored" : "Settlement contacted", region: region?.name || "", year: Number(state.year) || 1 });
    pushReport(ex, {
        kind: site.kind,
        title: (site.kind === "wonder" ? "Wonder Studied · " : site.kind === "trace" ? "Trace Explored · " : "Settlement Contacted · ") + site.name,
        text: (entry.lore || entry.economy || "") + (gained ? " Gained " + gained + "." : "") + (unlock ? " Unlocked " + unlock.label + "." : ""),
        regionKey: site.regionKey
    });
    recomputeTotals(ex);
    bumpRevision(ex);
    const headline = site.kind === "wonder" ? "WONDER STUDIED" : site.kind === "trace" ? "TRACE EXPLORED" : "SETTLEMENT CONTACTED";
    addLog(headline + " · " + site.name.toUpperCase(), "#e4bd72", "exploration");
    queueMessage(headline, site.name.toUpperCase() + (gained ? " · " + gained.toUpperCase() : ""), 2600);
    return { ok: true, message: headline + " · " + site.name.toUpperCase() + (gained ? " · " + gained.toUpperCase() : ""), gained, unlock, insight };
}

export function studyWonder(ref) {
    const site = findSiteRecord(ref);
    if (site && site.kind !== "wonder") return { ok: false, reason: "not-a-wonder" };
    return resolveExplorationSite(ref);
}
export function exploreHumanTrace(ref) {
    const site = findSiteRecord(ref);
    if (site && site.kind !== "trace") return { ok: false, reason: "not-a-trace" };
    return resolveExplorationSite(ref);
}
export function contactSettlement(ref) {
    const site = findSiteRecord(ref);
    if (site && site.kind !== "settlement") return { ok: false, reason: "not-a-settlement" };
    return resolveExplorationSite(ref);
}

// ── snapshot for the Explore deck ───────────────────────────────────────────

function regionSiteList(ex, regionKey, limit = 8) {
    const sites = [];
    for (const site of Object.values(ex.sites)) {
        if (site.regionKey !== regionKey) continue;
        sites.push(site);
    }
    sites.sort((a, b) => (SITE_KIND_ORDER[a.kind] - SITE_KIND_ORDER[b.kind]) || (a.resolved === b.resolved ? String(a.name).localeCompare(String(b.name)) : a.resolved ? -1 : 1));
    return sites.slice(0, limit).map(site => {
        const entry = siteCatalogEntry(site);
        return {
            ...site,
            reward: site.reward && Object.keys(site.reward).length ? site.reward : (entry?.reward || {}),
            unlock: site.unlock && site.unlock.id ? site.unlock : (entry?.unlock || null),
            lore: entry?.lore || entry?.economy || "",
            risk: entry?.risk ?? 1,
            cost: SITE_ACTION_COSTS[site.kind],
            canResolve: site.known && !site.resolved
        };
    });
}

function nearbyTargets(ex, focusRx, focusRy, limit = 6) {
    const out = [];
    for (let ring = 0; ring <= 3 && out.length < limit; ring++) {
        for (let dy = -ring; dy <= ring && out.length < limit; dy++) {
            for (let dx = -ring; dx <= ring && out.length < limit; dx++) {
                if (Math.max(Math.abs(dx), Math.abs(dy)) !== ring) continue;
                const rx = focusRx + dx, ry = focusRy + dy;
                const key = rx + "," + ry;
                const region = ex.regions[key];
                if (region && (region.scouted || region.charted && region.explored >= EXPLORED_FULL_THRESHOLD)) continue;
                out.push({
                    key, rx, ry,
                    name: region?.name || regionNameFor(rx, ry, Number(state.worldSeed) || 1),
                    explored: region?.explored || 0,
                    status: regionStatusLabel(region),
                    farKnown: Boolean(region?.farKnown),
                    ring
                });
            }
        }
    }
    return out;
}

export function getExplorationSnapshot() {
    const ex = syncExplorationFromFrontier({ budget: 2 });
    const visibleKeys = currentViewRegionKeys();
    const regions = Object.values(ex.regions)
        .filter(region => region.explored > 0 || region.farKnown || region.scouted || region.observed || region.charted)
        .sort((a, b) => {
            const aActive = a.explored > 0 || a.scouted || a.observed ? 1 : 0;
            const bActive = b.explored > 0 || b.scouted || b.observed ? 1 : 0;
            if (aActive !== bActive) return bActive - aActive;
            return (b.explored - a.explored) || (a.ry - b.ry) || (a.rx - b.rx);
        });
    const regionCards = regions.slice(0, 16).map(region => {
        const tier = regionKnowledgeTier(region, { visible: visibleKeys.has(region.id) });
        const sites = region.sitesCharted || region.scouted || region.observed ? regionSiteList(ex, region.id, 8) : [];
        return {
            ...region,
            total: REGION_TOTAL_TILES,
            percent: Math.min(100, Math.round(((Number(region.explored) || 0) / REGION_TOTAL_TILES) * 100)),
            status: regionStatusLabel(region),
            tier,
            tierLabel: KNOWLEDGE_TIER_BY_ID.get(tier)?.label || "Unknown",
            center: { x: region.rx * REGION_TILES + REGION_TILES / 2, y: region.ry * REGION_TILES + REGION_TILES / 2 },
            sites,
            knownSites: sites.length
        };
    });
    // Focus for target suggestions: the camera centre when the map is live,
    // otherwise the heartland centre. A camera inside the legacy heartland is
    // pointed at the first frontier region past its corner, so a new realm's
    // survey list leads to fresh ground with real site rosters.
    let focusRx = 0, focusRy = 0;
    if (state.canvas && state.camera) {
        const zoom = Number(state.zoom) || 1;
        const cellPx = 48 * zoom;
        const cx = (Number(state.camera.x) + Number(state.canvas.width || 0) / 2) / cellPx;
        const cy = (Number(state.camera.y) + Number(state.canvas.height || 0) / 2) / cellPx;
        if (Number.isFinite(cx) && Number.isFinite(cy)) {
            focusRx = Math.floor(cx / REGION_TILES);
            focusRy = Math.floor(cy / REGION_TILES);
        }
    } else if (Number(state.worldW) > 0) {
        focusRx = Math.floor((state.worldW / 2) / REGION_TILES);
        focusRy = Math.floor((state.worldH / 2) / REGION_TILES);
    }
    const legacyW = Number(state.worldW) || 0, legacyH = Number(state.worldH) || 0;
    if (legacyW > 0 && legacyH > 0 && (focusRx + 1) * REGION_TILES <= legacyW && (focusRy + 1) * REGION_TILES <= legacyH) {
        focusRx = Math.floor(legacyW / REGION_TILES);
        focusRy = Math.floor(legacyH / REGION_TILES);
    }
    const focusKey = focusRx + "," + focusRy;
    const activeKindByRegion = new Map(ex.expeditions.map(entry => [entry.regionKey + ":" + entry.kind, entry]));
    const nearby = nearbyTargets(ex, focusRx, focusRy, 6).map(target => ({
        ...target,
        focus: target.key === focusKey,
        activeKinds: ex.expeditions.filter(entry => entry.regionKey === target.key).map(entry => entry.kind),
        travelDays: {
            chart: expeditionTravelDays("chart", target.rx, target.ry, ex),
            scout: expeditionTravelDays("scout", target.rx, target.ry, ex),
            observe: expeditionTravelDays("observe", target.rx, target.ry, ex)
        }
    }));
    const exploredTiles = (Number(ex.totals.legacyTiles) || 0) + (Number(ex.totals.frontierTiles) || 0);
    // The survey bar measures progress into the endless frontier, so the home
    // island's legacy tiles never start a new realm at one hundred percent.
    const frontierTiles = Math.max(0, Number(ex.totals.frontierTiles) || 0);
    const progressPercent = Math.min(100, Math.round((frontierTiles / EXPLORATION_PROGRESS_TARGET) * 100));
    // The survey bar is a repeating landmark, not a finish line: the frontier is
    // endless, so one 2,400-tile bar is complete after the first wide sweep and
    // the panel must keep naming a landmark the player can still reach.
    const surveyLandmarks = Math.floor(frontierTiles / EXPLORATION_PROGRESS_TARGET);
    const surveyRemainder = frontierTiles - surveyLandmarks * EXPLORATION_PROGRESS_TARGET;
    const tilesToNextLandmark = EXPLORATION_PROGRESS_TARGET - surveyRemainder;
    const knownSiteCount = Object.values(ex.sites).filter(site => site.known).length;
    return {
        totals: {
            ...ex.totals,
            exploredTiles,
            progressPercent,
            regionsKnown: regions.length,
            knownSites: knownSiteCount,
            activeExpeditions: ex.expeditions.length,
            unlocks: ex.unlocks.length
        },
        progressPercent,
        progressTarget: EXPLORATION_PROGRESS_TARGET,
        surveyLandmarks,
        tilesToNextLandmark,
        staff: { ...ex.staff, cartographerCost: STAFF_COSTS.cartographer, scoutCost: STAFF_COSTS.scout },
        expeditions: ex.expeditions.map(entry => ({
            ...entry,
            label: EXPEDITION_KINDS[entry.kind]?.label || entry.kind,
            regionName: ex.regions[entry.regionKey]?.name || regionNameFor(entry.rx, entry.ry, Number(state.worldSeed) || 1),
            remainingDays: Math.max(0, entry.arriveTick - (Number(state.tick) || 0))
        })),
        regions: regionCards,
        nearby,
        routes: { known: ex.routes.known.slice(0, 8), unknown: ex.routes.unknown.slice(0, 6) },
        reports: ex.reports.slice(0, 8),
        records: {
            regions: (ex.records.regions || []).slice(0, 6),
            discoveries: (ex.records.discoveries || []).slice(0, 8),
            kingdoms: (ex.records.kingdoms || []).slice(0, 6)
        },
        unlocks: (ex.unlocks || []).slice(0, 10),
        legend: KNOWLEDGE_TIERS,
        worldContent: { landscapes: LANDSCAPE_VARIETIES.length, wonders: NATURAL_WONDERS.length, traces: HUMAN_TRACES.length, settlements: SETTLEMENT_TYPES.length, regionChunks: REGION_CHUNKS }
    };
}

// Test/reset helper: drops the ledger without touching frontier ground.
export function resetExplorationState() {
    state.exploration = createExplorationState();
    groundCheckExplored.clear();
    return state.exploration;
}
