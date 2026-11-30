// 1.2.23.2–16 — persistent frontier biomes, player actions and one yearly pass.
//
// The fifteen catalogued ecosystems are bound to the existing 36-region biome
// atlas. There is no second map and no per-tile work: each site is one small
// DTO, every action spends real resources, and the annual consequences settle
// once in the ordinary yearly chain. The ledger is additive and optional, so a
// save written before this release keeps working and starts a deterministic
// catalogue on its next tick.
import { state } from "../core/state.js";
import { addLog } from "../core/event-log.js";
import { addResource } from "./resources.js";
import { getClimateDrift } from "./climate-drift.js";
import { applyPoliticalEffects } from "./politics.js";
import { BIOME_FRONTIER_IDENTITIES } from "../world/biome-frontier-identities.js";
import {
    BIOME_FRONTIER_ACTIONS, BIOME_FRONTIER_ASPECTS, BIOME_FRONTIER_BY_ID,
    BIOME_FRONTIER_CYCLE_LIMIT, BIOME_FRONTIER_FAMILIES, BIOME_FRONTIER_FIELDWORK_NOTE_LIMIT,
    BIOME_FRONTIER_FIELDWORK_ORDER_LIMIT, BIOME_FRONTIER_FIELDWORK_ORDER_STEP_LIMIT,
    BIOME_FRONTIER_GOOD_LIMIT, BIOME_FRONTIER_GOODS_CAP, BIOME_FRONTIER_GROUPS, BIOME_FRONTIER_GUARDRAILS,
    BIOME_FRONTIER_HAZARD_LIMIT, BIOME_FRONTIER_HISTORY_LIMIT,
    BIOME_FRONTIER_JOURNAL_TIER_LIMIT, BIOME_FRONTIER_PHASES,
    BIOME_FRONTIER_REFERENCE_SEEDS, BIOME_FRONTIER_REQUIREMENTS,
    BIOME_FRONTIER_SITE_HISTORY_LIMIT, BIOME_FRONTIER_SITE_LIMIT,
    BIOME_FRONTIER_SPECIALIST_LIMIT, BIOME_FRONTIER_SPECIES_LIMIT,
    BIOME_FRONTIER_VERSION,
} from "../world/biome-frontiers.js";

export const BIOME_FRONTIER_UPDATE_INTERVAL_YEARS = 1;
export const BIOME_FRONTIER_VANISH_CONDITION = 0.5;
export const BIOME_FRONTIER_REVIVE_CONDITION = 16;
export const BIOME_FRONTIER_GOOD_STOCK_LIMIT = 40;
export const BIOME_FRONTIER_COMMISSION_PERIOD_YEARS = 6;
export const BIOME_FRONTIER_IDENTITY_DISTURBANCE_LIMIT = 6;
export const BIOME_FRONTIER_IDENTITY_FORM_LIMIT = 2;

const COMMISSION_GOAL_LABELS = Object.freeze({
    restored: "RESTORE SITE WORK",
    harvested: "HARVEST THE SITE",
    sold: "SELL RARE GOODS",
    cycleHarvests: "KEEP CYCLE WINDOWS",
    cycleCompletions: "COMPLETE ROTATIONS",
});

const clamp = (value, min, max) => Math.max(min, Math.min(max, Number.isFinite(Number(value)) ? Number(value) : min));
const num = (value, fallback = 0) => Number.isFinite(Number(value)) ? Number(value) : fallback;
const round = (value, digits = 2) => Math.round((Number(value) || 0) * 10 ** digits) / 10 ** digits;
const text = (value, limit = 180) => String(value ?? "").replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, limit);
const title = value => String(value || "").replace(/[-_]/g, " ").replace(/\b\w/g, letter => letter.toUpperCase());

function hash32(seed, a = 0, b = 0, c = 0) {
    let value = (Number(seed) >>> 0) ^ Math.imul((Number(a) | 0) + 1, 0x9e3779b1)
        ^ Math.imul((Number(b) | 0) + 7, 0x85ebca6b)
        ^ Math.imul((Number(c) | 0) + 13, 0xc2b2ae35);
    value ^= value >>> 16;
    value = Math.imul(value, 0x7feb352d);
    value ^= value >>> 15;
    value = Math.imul(value, 0x846ca68b);
    value ^= value >>> 16;
    return value >>> 0;
}

function hashString(value) {
    let hash = 2166136261;
    const source = String(value ?? "");
    for (let index = 0; index < source.length; index++) {
        hash ^= source.charCodeAt(index);
        hash = Math.imul(hash, 16777619);
    }
    return hash >>> 0;
}

const unit = (seed, a, b, c) => hash32(seed, a, b, c) / 4294967296;

function yearNow() {
    return Math.max(1, Math.floor(num(state.year, 1)));
}

function logEvent(message, color = "#9fc08e") {
    try { addLog(message, color, "nature"); } catch { /* presentation only */ }
}

function biomeRegions() {
    return Array.isArray(state.biomeAtlas?.regions) ? state.biomeAtlas.regions : [];
}

function linkedAtlasRegion(def) {
    const regions = biomeRegions();
    if (!regions.length) return null;
    const anchor = def.site?.anchor || [0.5, 0.5];
    const width = Math.max(1, num(state.worldW, 1));
    const height = Math.max(1, num(state.worldH, 1));
    const x = anchor[0] * width;
    const y = anchor[1] * height;
    const preferred = regions.filter(region => def.atlasBiomes.includes(String(region.rawBiome || region.biome || "")));
    const pool = preferred.length ? preferred : regions;
    let best = null;
    let bestDistance = Infinity;
    for (const region of pool) {
        const cx = num(region.x, 0) + num(region.width, 0) / 2;
        const cy = num(region.y, 0) + num(region.height, 0) / 2;
        const distance = (cx - x) ** 2 + (cy - y) ** 2;
        if (distance < bestDistance) { best = region; bestDistance = distance; }
    }
    return best || null;
}

export function biomeFrontierPhaseFor(condition) {
    const value = clamp(condition, 0, 100);
    if (value < BIOME_FRONTIER_VANISH_CONDITION) return BIOME_FRONTIER_PHASES[BIOME_FRONTIER_PHASES.length - 1];
    for (const phase of BIOME_FRONTIER_PHASES) if (value >= phase.minCondition) return phase;
    return BIOME_FRONTIER_PHASES[BIOME_FRONTIER_PHASES.length - 1];
}

const CYCLE_PHASE_COUNT = 4;

function cyclePeriodNumber(cycle, year, offset) {
    return Math.floor((Math.max(1, year) - 1 + Math.max(0, offset)) / Math.max(1, cycle.period));
}

function cyclePhaseIndex(cycle, year, offset) {
    const period = Math.max(1, cycle.period);
    const span = Math.max(1, Math.floor(period / CYCLE_PHASE_COUNT));
    return Math.min(CYCLE_PHASE_COUNT - 1, Math.floor(((Math.max(1, year) - 1 + Math.max(0, offset)) % period) / span));
}

function cycleYearsToPhase(cycle, year, offset, target) {
    const period = Math.max(1, cycle.period);
    const span = Math.max(1, Math.floor(period / CYCLE_PHASE_COUNT));
    const elapsed = Math.max(1, year) - 1 + Math.max(0, offset);
    const targetAt = Math.floor(elapsed / period) * period + Math.max(0, Math.min(CYCLE_PHASE_COUNT - 1, target)) * span;
    return targetAt >= elapsed ? targetAt - elapsed : targetAt + period - elapsed;
}

function createCycles(def, year, seed) {
    const state = {};
    for (const [index, cycle] of (def.cycles || []).slice(0, BIOME_FRONTIER_CYCLE_LIMIT).entries()) {
        const offset = hash32(seed, hashString(def.id), index + 1, 0x43594c) % Math.max(1, cycle.period);
        const phase = cyclePhaseIndex(cycle, year, offset);
        const periodNumber = cyclePeriodNumber(cycle, year, offset);
        state[cycle.id] = {
            phase,
            offset,
            lastYear: year,
            harvests: 0,
            regenerations: 0,
            completions: 0,
            lastHarvestPeriod: phase === cycle.harvestPhase ? periodNumber : -1,
            lastRegenerationPeriod: phase === cycle.regenerationPhase ? periodNumber : -1,
            lastCompletionPeriod: phase === 0 ? periodNumber : -1,
        };
    }
    return state;
}

function normalizeCycles(saved, def, year, seed) {
    const base = createCycles(def, year, seed);
    const source = saved && typeof saved === "object" && !Array.isArray(saved) ? saved : {};
    const cycles = {};
    for (const [id, fallback] of Object.entries(base)) {
        const row = source[id] && typeof source[id] === "object" && !Array.isArray(source[id]) ? source[id] : {};
        const cycle = (def.cycles || []).find(entry => entry.id === id);
        const offset = cycle ? Math.max(0, Math.floor(num(row.offset, fallback.offset))) % Math.max(1, cycle.period) : fallback.offset;
        const phase = Math.max(0, Math.min(CYCLE_PHASE_COUNT - 1, Math.floor(num(row.phase, fallback.phase))));
        cycles[id] = {
            phase,
            offset,
            lastYear: Math.max(1, Math.floor(num(row.lastYear, year))),
            harvests: Math.max(0, Math.floor(num(row.harvests, 0))),
            regenerations: Math.max(0, Math.floor(num(row.regenerations, 0))),
            completions: Math.max(0, Math.floor(num(row.completions, 0))),
            lastHarvestPeriod: Number.isFinite(Number(row.lastHarvestPeriod)) ? Math.floor(Number(row.lastHarvestPeriod)) : fallback.lastHarvestPeriod,
            lastRegenerationPeriod: Number.isFinite(Number(row.lastRegenerationPeriod)) ? Math.floor(Number(row.lastRegenerationPeriod)) : fallback.lastRegenerationPeriod,
            lastCompletionPeriod: Number.isFinite(Number(row.lastCompletionPeriod)) ? Math.floor(Number(row.lastCompletionPeriod)) : fallback.lastCompletionPeriod,
        };
    }
    return cycles;
}

function cycleTotals(site) {
    const def = definitionFor(site);
    const identityIds = new Set((def?.cycles || []).filter(cycle => cycle.identity).map(cycle => cycle.id));
    const rows = Object.entries(site.cycles || {})
        .filter(([id, row]) => row && typeof row === "object" && !identityIds.has(id))
        .map(([, row]) => row);
    return {
        harvests: rows.reduce((sum, row) => sum + Math.max(0, Math.floor(num(row.harvests, 0))), 0),
        regenerations: rows.reduce((sum, row) => sum + Math.max(0, Math.floor(num(row.regenerations, 0))), 0),
        completions: rows.reduce((sum, row) => sum + Math.max(0, Math.floor(num(row.completions, 0))), 0),
    };
}

function commissionPeriod(year) {
    return Math.floor((Math.max(1, year) - 1) / BIOME_FRONTIER_COMMISSION_PERIOD_YEARS);
}

function commissionGoalValue(site, goal) {
    if (goal === "restored") return Math.max(0, Math.floor(num(site.restored, 0)));
    if (goal === "harvested") return Math.max(0, Math.floor(num(site.harvested, 0)));
    if (goal === "sold") return Math.max(0, Math.floor(num(site.sold, 0)));
    if (goal === "cycleHarvests") return cycleTotals(site).harvests;
    if (goal === "cycleCompletions") return cycleTotals(site).completions;
    return 0;
}

function commissionProgress(site, commission) {
    if (!commission || !commission.id || commission.paid) return 0;
    const goal = commission.goal || "";
    const current = commissionGoalValue(site, goal);
    const baseline = Math.max(0, Math.floor(num(commission.baseline?.[goal], 0)));
    return Math.max(0, current - baseline);
}

function normalizeCommission(saved, def, year) {
    if (!saved || typeof saved !== "object" || Array.isArray(saved)) return null;
    const row = (def.commissions || []).find(entry => entry.id === String(saved.id));
    if (!row) return null;
    const period = Math.max(0, Math.floor(num(saved.period, commissionPeriod(year))));
    const baseline = {};
    for (const goal of ["restored", "harvested", "sold", "cycleHarvests", "cycleCompletions"]) {
        baseline[goal] = Math.max(0, Math.floor(num(saved.baseline?.[goal], 0)));
    }
    return {
        period,
        id: row.id,
        goal: row.goal,
        at: Math.max(1, Math.floor(num(row.at, 1))),
        baseline,
        paid: Boolean(saved.paid),
        openedYear: Math.max(1, Math.floor(num(saved.openedYear, period * BIOME_FRONTIER_COMMISSION_PERIOD_YEARS + 1))),
    };
}

function ensureCommission(model, site, year = yearNow()) {
    const def = definitionFor(site);
    if (!def?.commissions?.length || !site.surveyed || site.phase === "vanished") return null;
    const period = commissionPeriod(year);
    const current = site.commission;
    if (current && current.period === period && def.commissions.some(entry => entry.id === current.id)) return current;
    const index = hash32(model.seed, hashString(def.id), period, 0x434f4d) % def.commissions.length;
    const chosen = def.commissions[index];
    const totals = cycleTotals(site);
    site.commission = {
        period,
        id: chosen.id,
        goal: chosen.goal,
        at: Math.max(1, Math.floor(num(chosen.at, 1))),
        baseline: {
            restored: Math.max(0, Math.floor(num(site.restored, 0))),
            harvested: Math.max(0, Math.floor(num(site.harvested, 0))),
            sold: Math.max(0, Math.floor(num(site.sold, 0))),
            cycleHarvests: totals.harvests,
            cycleCompletions: totals.completions,
        },
        paid: false,
        openedYear: Math.max(1, Math.floor(year)),
    };
    return site.commission;
}

function settleCommission(model, site, year = yearNow()) {
    const def = definitionFor(site);
    if (!def?.commissions?.length || !site.surveyed || site.phase === "vanished") return 0;
    const active = ensureCommission(model, site, year);
    if (!active || active.paid) return 0;
    const row = def.commissions.find(entry => entry.id === active.id);
    if (!row || commissionProgress(site, active) < Math.max(1, Math.floor(num(row.at, 1)))) return 0;
    active.paid = true;
    site.commissions = Math.max(0, Math.floor(num(site.commissions, 0))) + 1;
    bump(model, "commissions", 1);
    applyFrontierReward(model, site, row.reward || {});
    pushHistory(model, site, "commission", "Field commission fulfilled: " + row.label + " · " + rewardSummary(row.reward));
    logEvent("FRONTIER COMMISSION · " + row.label.toUpperCase() + " · " + site.name.toUpperCase(), "#d8c28e");
    return 1;
}

function createSpecies(def, seed) {
    return def.species.slice(0, BIOME_FRONTIER_SPECIES_LIMIT).map((row, index) => ({
        id: row.id,
        label: row.label,
        kind: row.kind,
        cover: round(clamp(row.cover + unit(seed, index, 1, 0x535045) * 8 - 4, 1, 100), 1),
        note: text(row.note, 100),
        status: "living",
    }));
}

function createSpecialists(def) {
    return def.specialists.slice(0, BIOME_FRONTIER_SPECIALIST_LIMIT).map(row => ({
        id: row.id,
        label: row.label,
        kind: row.kind,
        note: text(row.note, 120),
        status: "living",
    }));
}

function createHazards(def) {
    return def.hazards.slice(0, BIOME_FRONTIER_HAZARD_LIMIT).map(row => ({
        id: row.id,
        label: row.label,
        trigger: text(row.trigger, 100),
        effect: text(row.effect, 140),
        memory: 0,
        severity: 0,
        year: 0,
    }));
}

function createGoods(def) {
    return def.goods.slice(0, BIOME_FRONTIER_GOOD_LIMIT).map(row => ({
        id: row.id,
        label: row.label,
        value: Math.max(1, Math.round(num(row.value, 5))),
        annual: clamp(num(row.annual, 1), 1, 4),
        note: text(row.note, 100),
        stock: 0,
    }));
}

function identityFor(site) {
    return BIOME_FRONTIER_IDENTITIES[site?.family] || null;
}

function fieldworkFor(site) {
    return definitionFor(site)?.fieldwork || null;
}

function emptyFieldworkState() {
    return { notes: [], orders: {}, lastNoteYear: 0, lastOrderYear: 0, noteComplete: false };
}

function createFieldworkState(def) {
    const data = def?.fieldwork;
    const orders = {};
    for (const order of data?.orders || []) orders[order.id] = { stage: 0, lastYear: 0 };
    return { notes: [], orders, lastNoteYear: 0, lastOrderYear: 0, noteComplete: false };
}

function normalizeFieldworkState(saved, def) {
    const data = def?.fieldwork;
    const empty = emptyFieldworkState();
    if (!data) return empty;
    const source = saved && typeof saved === "object" && !Array.isArray(saved) ? saved : {};
    const validNotes = new Set((data.notes || []).map(note => note.id));
    const savedNotes = new Set(Array.isArray(source.notes) ? source.notes.filter(id => validNotes.has(String(id))).map(String) : []);
    const notes = [];
    for (const note of data.notes || []) {
        if (!savedNotes.has(note.id)) break;
        notes.push(note.id);
    }
    const savedOrders = source.orders && typeof source.orders === "object" && !Array.isArray(source.orders) ? source.orders : {};
    const orders = {};
    for (const order of data.orders || []) {
        const row = savedOrders[order.id] && typeof savedOrders[order.id] === "object" ? savedOrders[order.id] : {};
        orders[order.id] = {
            stage: clamp(Math.floor(num(row.stage, 0)), 0, order.steps.length),
            lastYear: Math.max(0, Math.floor(num(row.lastYear, 0))),
        };
    }
    return {
        notes,
        orders,
        lastNoteYear: Math.max(0, Math.floor(num(source.lastNoteYear, 0))),
        lastOrderYear: Math.max(0, Math.floor(num(source.lastOrderYear, 0))),
        noteComplete: Boolean((data.notes || []).length && notes.length === data.notes.length),
    };
}

function identityGoodsState(identity) {
    const goods = {};
    for (const good of identity?.goods || []) goods[good.id] = 0;
    return goods;
}

function createIdentityState(def, year) {
    const identity = BIOME_FRONTIER_IDENTITIES[def.id] || null;
    if (!identity) return null;
    return {
        signature: 0,
        form: def.aspect === "transfigured" ? Math.min(1, identity.forms.length) : 0,
        formSince: def.aspect === "transfigured" ? Math.max(1, year - 3) : 0,
        climateStage: 0,
        heritage: 0,
        succession: null,
        goods: identityGoodsState(identity),
        relics: [],
        disturbances: [],
        lastCraftYear: 0,
        lastRewriteYear: 0,
        lastReconstructYear: 0,
        lastRecoveryYear: 0,
        signatureCompletions: 0,
        fieldwork: createFieldworkState(def),
    };
}

function normalizeSuccession(saved, identity) {
    if (!saved || typeof saved !== "object" || Array.isArray(saved)) return null;
    const row = (identity?.catastrophes || []).find(entry => entry.id === String(saved.id));
    if (!row) return null;
    return {
        id: row.id,
        year: Math.max(1, Math.floor(num(saved.year, 1))),
        severity: round(clamp(num(saved.severity, 0.5), 0, 1), 2),
    };
}

function normalizeIdentityState(saved, def, year) {
    const identity = BIOME_FRONTIER_IDENTITIES[def.id] || null;
    if (!identity) return null;
    const source = saved && typeof saved === "object" && !Array.isArray(saved) ? saved : {};
    const goodsSource = source.goods && typeof source.goods === "object" && !Array.isArray(source.goods) ? source.goods : {};
    const goods = identityGoodsState(identity);
    for (const good of identity.goods) {
        goods[good.id] = clamp(Math.floor(num(goodsSource[good.id], 0)), 0, BIOME_FRONTIER_GOODS_CAP);
    }
    const relicSet = new Set(identity.relics);
    const relics = Array.isArray(source.relics)
        ? [...new Set(source.relics.filter(row => relicSet.has(String(row))).map(String))].slice(0, identity.relics.length)
        : [];
    const disturbanceIds = new Set(identity.disturbances.map(row => row.id));
    const disturbances = Array.isArray(source.disturbances)
        ? source.disturbances.filter(row => row && disturbanceIds.has(String(row.id))).map(row => ({
            id: String(row.id),
            year: Math.max(1, Math.floor(num(row.year, 1))),
            severity: round(clamp(num(row.severity, 0.2), 0, 1), 2),
        })).slice(-BIOME_FRONTIER_IDENTITY_DISTURBANCE_LIMIT)
        : [];
    const defaultForm = def.aspect === "transfigured" ? Math.min(1, identity.forms.length) : 0;
    return {
        signature: clamp(Math.floor(num(source.signature, 0)), 0, identity.signature.steps.length),
        form: clamp(Math.floor(num(source.form, defaultForm)), 0, Math.min(BIOME_FRONTIER_IDENTITY_FORM_LIMIT, identity.forms.length)),
        formSince: Math.max(0, Math.floor(num(source.formSince, defaultForm ? year : 0))),
        climateStage: clamp(Math.floor(num(source.climateStage, 0)), 0, identity.climate.length),
        heritage: clamp(Math.floor(num(source.heritage, 0)), 0, identity.works.length),
        succession: normalizeSuccession(source.succession, identity),
        goods,
        relics,
        disturbances,
        lastCraftYear: Math.max(0, Math.floor(num(source.lastCraftYear, 0))),
        lastRewriteYear: Math.max(0, Math.floor(num(source.lastRewriteYear, 0))),
        lastReconstructYear: Math.max(0, Math.floor(num(source.lastReconstructYear, 0))),
        lastRecoveryYear: Math.max(0, Math.floor(num(source.lastRecoveryYear, 0))),
        signatureCompletions: Math.max(0, Math.floor(num(source.signatureCompletions, 0))),
        fieldwork: normalizeFieldworkState(source.fieldwork, def),
    };
}

export function createBiomeFrontierSite(def, index, seed, year = yearNow()) {
    const siteSeed = hash32(seed, hashString(def.id), index + 1, 0x46524e54);
    const linked = linkedAtlasRegion(def);
    const condition = round(clamp(def.startCondition + unit(siteSeed, 2, 3, 5) * 10 - 5, 8, 96), 1);
    const corruption = round(clamp((def.curseBase || 0) * 100 + unit(siteSeed, 4, 6, 8) * 6, 0, 100), 1);
    const magic = round(clamp((def.magicBase || 0) * 100 + unit(siteSeed, 7, 9, 11) * 8, 0, 100), 1);
    const aspect = def.aspect === "transfigured" ? "transfigured" : corruption >= 55 ? "blighted" : "natural";
    return {
        id: "frontier-" + def.id,
        family: def.id,
        requirement: def.requirement,
        name: def.site.name,
        variant: def.site.variant,
        lore: text(def.site.lore, 180),
        originBiome: text(def.originBiome || def.site.originBiome || "", 140),
        atlasRegionId: linked?.id ? text(linked.id, 40) : null,
        atlasRegionName: linked?.name ? text(linked.name, 60) : null,
        biomeLabel: linked ? text(linked.biomeLabel || linked.biome || "", 60) : "",
        climate: def.climates[0],
        climateAnalogIndex: 0,
        climatePressure: round(10 + unit(siteSeed, 13, 15, 17) * 16, 1),
        condition,
        extent: round(clamp(def.startExtent + unit(siteSeed, 19, 21, 23) * 10 - 5, 2, 100), 1),
        magic,
        corruption,
        ageYears: Math.max(1, Math.round(def.ageYears + unit(siteSeed, 25, 27, 29) * Math.max(40, def.ageYears * 0.18))),
        aspect,
        aspectSince: aspect === "natural" ? 0 : Math.max(1, year),
        phase: biomeFrontierPhaseFor(condition).id,
        protected: false,
        charter: false,
        surveyed: false,
        deepSurveyed: false,
        lastActionYear: 0,
        lastStabiliseYear: 0,
        vanishedYear: 0,
        transfiguredYear: aspect === "transfigured" ? Math.max(1, year - 3) : 0,
        climateShiftYear: 0,
        surveys: 0,
        restored: 0,
        harvested: 0,
        stabilised: 0,
        layers: def.relics.slice(0, 1),
        species: createSpecies(def, siteSeed),
        specialists: createSpecialists(def),
        hazards: createHazards(def),
        goods: createGoods(def),
        journal: [],
        sold: 0,
        commissions: 0,
        commission: null,
        cycles: createCycles(def, year, siteSeed),
        identity: createIdentityState(def, year),
        history: [],
    };
}

function baseState(year = yearNow()) {
    const seed = Math.max(1, Math.floor(num(state.worldSeed, 23201)));
    const sites = BIOME_FRONTIER_FAMILIES.map((def, index) => createBiomeFrontierSite(def, index, seed, year))
        .slice(0, BIOME_FRONTIER_SITE_LIMIT);
    return {
        version: BIOME_FRONTIER_VERSION,
        seed,
        lastYear: year,
        lastUpdateYear: year,
        revision: 0,
        climate: { drift: getClimateDrift(), warming: 0 },
        sites,
        history: [],
        stats: {
            surveyed: 0, conserved: 0, restored: 0, revived: 0, harvested: 0,
            stabilised: 0, vanished: 0, transfigured: 0, climateShifts: 0,
            magicEvents: 0, catastrophes: 0, goods: 0, discoveries: 0,
            cycleHarvests: 0, cycleRegenerations: 0, cycleCompletions: 0,
            sold: 0, commissions: 0, signatureSteps: 0, signatures: 0,
            forms: 0, reversions: 0, recoveries: 0, crafted: 0, reconstructions: 0,
            successions: 0, identityDisturbances: 0,
            fieldNotes: 0, noteChains: 0, fieldOrders: 0, orderSteps: 0,
        },
    };
}

function normalizeSpecies(row, def, index) {
    const catalog = def.species[index];
    if (!catalog) return null;
    return {
        id: catalog.id,
        label: catalog.label,
        kind: catalog.kind,
        cover: round(clamp(num(row?.cover, catalog.cover), 0, 100), 1),
        note: text(catalog.note, 100),
        status: row?.status === "vanished" || row?.status === "extinct" ? "vanished" : "living",
    };
}

function normalizeSpecialist(row, def, index) {
    const catalog = def.specialists[index];
    if (!catalog) return null;
    return {
        id: catalog.id,
        label: catalog.label,
        kind: catalog.kind,
        note: text(catalog.note, 120),
        status: row?.status === "vanished" || row?.status === "extinct" ? "vanished" : "living",
    };
}

function normalizeHazard(row, def, index) {
    const catalog = def.hazards[index];
    if (!catalog) return null;
    return {
        id: catalog.id,
        label: catalog.label,
        trigger: text(catalog.trigger, 100),
        effect: text(catalog.effect, 140),
        memory: Math.max(0, Math.floor(num(row?.memory, 0))),
        severity: round(clamp(num(row?.severity, 0), 0, 1), 2),
        year: Math.max(0, Math.floor(num(row?.year, 0))),
    };
}

function normalizeGood(row, def, index) {
    const catalog = def.goods[index];
    if (!catalog) return null;
    return {
        id: catalog.id,
        label: catalog.label,
        value: Math.max(1, Math.round(num(catalog.value, 5))),
        annual: clamp(num(catalog.annual, 1), 1, 4),
        note: text(catalog.note, 100),
        stock: clamp(Math.floor(num(row?.stock, 0)), 0, BIOME_FRONTIER_GOODS_CAP),
    };
}

function normalizeHistory(entry) {
    if (!entry || typeof entry !== "object") return null;
    return {
        year: Math.max(1, Math.floor(num(entry.year, 1))),
        kind: text(entry.kind || "note", 24),
        text: text(entry.text || "", 160),
    };
}

function normalizeSite(row, def, index, seed, year) {
    const saved = row && typeof row === "object" ? row : {};
    const condition = round(clamp(num(saved.condition, def.startCondition), 0, 100), 1);
    const phase = biomeFrontierPhaseFor(condition).id;
    const species = def.species.slice(0, BIOME_FRONTIER_SPECIES_LIMIT).map((entry, at) => normalizeSpecies(
        (Array.isArray(saved.species) ? saved.species : []).find(item => item?.id === entry.id) || saved.species?.[at],
        def, at
    )).filter(Boolean);
    const specialists = def.specialists.slice(0, BIOME_FRONTIER_SPECIALIST_LIMIT).map((entry, at) => normalizeSpecialist(
        (Array.isArray(saved.specialists) ? saved.specialists : []).find(item => item?.id === entry.id) || saved.specialists?.[at],
        def, at
    )).filter(Boolean);
    const hazards = def.hazards.slice(0, BIOME_FRONTIER_HAZARD_LIMIT).map((entry, at) => normalizeHazard(
        (Array.isArray(saved.hazards) ? saved.hazards : []).find(item => item?.id === entry.id) || saved.hazards?.[at],
        def, at
    )).filter(Boolean);
    const goods = def.goods.slice(0, BIOME_FRONTIER_GOOD_LIMIT).map((entry, at) => normalizeGood(
        (Array.isArray(saved.goods) ? saved.goods : []).find(item => item?.id === entry.id) || saved.goods?.[at],
        def, at
    )).filter(Boolean);
    const layers = Array.isArray(saved.layers)
        ? saved.layers.filter(layer => def.relics.includes(String(layer))).slice(0, def.relics.length)
        : [];
    const journalIds = new Set(def.journal.map(entry => entry.id));
    const journal = Array.isArray(saved.journal)
        ? [...new Set(saved.journal.filter(id => journalIds.has(String(id))).map(String))].slice(0, def.journal.length)
        : [];
    return {
        id: "frontier-" + def.id,
        family: def.id,
        requirement: def.requirement,
        name: def.site.name,
        variant: def.site.variant,
        lore: text(def.site.lore, 180),
        originBiome: text(saved.originBiome || def.originBiome || def.site.originBiome || "", 140),
        atlasRegionId: saved.atlasRegionId ? text(saved.atlasRegionId, 40) : null,
        atlasRegionName: saved.atlasRegionName ? text(saved.atlasRegionName, 60) : null,
        biomeLabel: saved.biomeLabel ? text(saved.biomeLabel, 60) : "",
        climate: def.climates[0],
        climateAnalogIndex: Math.max(0, Math.min(def.climateAnalog.length - 1, Math.floor(num(saved.climateAnalogIndex, 0)))),
        climatePressure: round(clamp(num(saved.climatePressure, 10), 0, 100), 1),
        condition,
        extent: round(clamp(num(saved.extent, def.startExtent), 0, 100), 1),
        magic: round(clamp(num(saved.magic, def.magicBase * 100), 0, 100), 1),
        corruption: round(clamp(num(saved.corruption, def.curseBase * 100), 0, 100), 1),
        ageYears: Math.max(0, Math.floor(num(saved.ageYears, def.ageYears))),
        aspect: ["natural", "transfigured", "blighted"].includes(saved.aspect)
            ? saved.aspect
            : def.aspect === "transfigured" ? "transfigured" : "natural",
        aspectSince: Math.max(0, Math.floor(num(saved.aspectSince, 0))),
        phase,
        protected: Boolean(saved.protected),
        charter: Boolean(saved.charter),
        surveyed: Boolean(saved.surveyed),
        deepSurveyed: Boolean(saved.deepSurveyed),
        lastActionYear: Math.max(0, Math.floor(num(saved.lastActionYear, 0))),
        lastStabiliseYear: Math.max(0, Math.floor(num(saved.lastStabiliseYear, 0))),
        vanishedYear: Math.max(0, Math.floor(num(saved.vanishedYear, 0))),
        transfiguredYear: Math.max(0, Math.floor(num(saved.transfiguredYear, 0))),
        climateShiftYear: Math.max(0, Math.floor(num(saved.climateShiftYear, 0))),
        surveys: Math.max(0, Math.floor(num(saved.surveys, 0))),
        restored: Math.max(0, Math.floor(num(saved.restored, 0))),
        harvested: Math.max(0, Math.floor(num(saved.harvested, 0))),
        stabilised: Math.max(0, Math.floor(num(saved.stabilised, 0))),
        layers: layers.length ? layers : def.relics.slice(0, 1),
        species,
        specialists,
        hazards,
        goods,
        journal,
        sold: Math.max(0, Math.floor(num(saved.sold, 0))),
        commissions: Math.max(0, Math.floor(num(saved.commissions, 0))),
        commission: normalizeCommission(saved.commission, def, year),
        cycles: normalizeCycles(saved.cycles, def, year, seed),
        identity: normalizeIdentityState(saved.identity, def, year),
        history: Array.isArray(saved.history)
            ? saved.history.map(normalizeHistory).filter(Boolean).slice(-BIOME_FRONTIER_SITE_HISTORY_LIMIT)
            : [],
    };
}

function normalizeModel(snapshot) {
    if (!snapshot || typeof snapshot !== "object" || Array.isArray(snapshot)) return null;
    if (Number(snapshot.version) !== BIOME_FRONTIER_VERSION) return null;
    const seed = Math.max(1, Math.floor(num(snapshot.seed, state.worldSeed || 23201)));
    const year = Math.max(1, Math.floor(num(snapshot.lastYear, yearNow())));
    const savedSites = Array.isArray(snapshot.sites) ? snapshot.sites : [];
    const sites = BIOME_FRONTIER_FAMILIES.map((def, index) => normalizeSite(
        savedSites.find(row => row?.family === def.id) || savedSites[index],
        def, index, seed, year
    )).filter(Boolean).slice(0, BIOME_FRONTIER_SITE_LIMIT);
    if (!sites.length) return null;
    return {
        version: BIOME_FRONTIER_VERSION,
        seed,
        lastYear: year,
        lastUpdateYear: Math.max(1, Math.floor(num(snapshot.lastUpdateYear, year))),
        revision: Math.max(0, Math.floor(num(snapshot.revision, 0))),
        climate: {
            drift: Math.round(clamp(num(snapshot.climate?.drift, 0), -20, 20)),
            warming: round(clamp(num(snapshot.climate?.warming, 0), -1, 1), 3),
        },
        sites,
        history: Array.isArray(snapshot.history)
            ? snapshot.history.map(normalizeHistory).filter(Boolean).slice(-BIOME_FRONTIER_HISTORY_LIMIT)
            : [],
        stats: {
            surveyed: Math.max(0, Math.floor(num(snapshot.stats?.surveyed, 0))),
            conserved: Math.max(0, Math.floor(num(snapshot.stats?.conserved, 0))),
            restored: Math.max(0, Math.floor(num(snapshot.stats?.restored, 0))),
            revived: Math.max(0, Math.floor(num(snapshot.stats?.revived, 0))),
            harvested: Math.max(0, Math.floor(num(snapshot.stats?.harvested, 0))),
            stabilised: Math.max(0, Math.floor(num(snapshot.stats?.stabilised, 0))),
            vanished: Math.max(0, Math.floor(num(snapshot.stats?.vanished, 0))),
            transfigured: Math.max(0, Math.floor(num(snapshot.stats?.transfigured, 0))),
            climateShifts: Math.max(0, Math.floor(num(snapshot.stats?.climateShifts, 0))),
            magicEvents: Math.max(0, Math.floor(num(snapshot.stats?.magicEvents, 0))),
            catastrophes: Math.max(0, Math.floor(num(snapshot.stats?.catastrophes, 0))),
            goods: Math.max(0, Math.floor(num(snapshot.stats?.goods, 0))),
            discoveries: Math.max(0, Math.floor(num(snapshot.stats?.discoveries, 0))),
            cycleHarvests: Math.max(0, Math.floor(num(snapshot.stats?.cycleHarvests, 0))),
            cycleRegenerations: Math.max(0, Math.floor(num(snapshot.stats?.cycleRegenerations, 0))),
            cycleCompletions: Math.max(0, Math.floor(num(snapshot.stats?.cycleCompletions, 0))),
            sold: Math.max(0, Math.floor(num(snapshot.stats?.sold, 0))),
            commissions: Math.max(0, Math.floor(num(snapshot.stats?.commissions, 0))),
            signatureSteps: Math.max(0, Math.floor(num(snapshot.stats?.signatureSteps, 0))),
            signatures: Math.max(0, Math.floor(num(snapshot.stats?.signatures, 0))),
            forms: Math.max(0, Math.floor(num(snapshot.stats?.forms, 0))),
            reversions: Math.max(0, Math.floor(num(snapshot.stats?.reversions, 0))),
            recoveries: Math.max(0, Math.floor(num(snapshot.stats?.recoveries, 0))),
            crafted: Math.max(0, Math.floor(num(snapshot.stats?.crafted, 0))),
            reconstructions: Math.max(0, Math.floor(num(snapshot.stats?.reconstructions, 0))),
            successions: Math.max(0, Math.floor(num(snapshot.stats?.successions, 0))),
            identityDisturbances: Math.max(0, Math.floor(num(snapshot.stats?.identityDisturbances, 0))),
            fieldNotes: Math.max(0, Math.floor(num(snapshot.stats?.fieldNotes, 0))),
            noteChains: Math.max(0, Math.floor(num(snapshot.stats?.noteChains, 0))),
            fieldOrders: Math.max(0, Math.floor(num(snapshot.stats?.fieldOrders, 0))),
            orderSteps: Math.max(0, Math.floor(num(snapshot.stats?.orderSteps, 0))),
        },
    };
}

export function ensureBiomeFrontiers() {
    if (!state.biomeFrontiers || typeof state.biomeFrontiers !== "object" || !Array.isArray(state.biomeFrontiers.sites)) {
        state.biomeFrontiers = baseState(yearNow());
    }
    if (!state.biomeFrontiers.sites.length) state.biomeFrontiers = baseState(yearNow());
    // Additive migration for a ledger written by an earlier 1.2.23 build.
    // No existing field is replaced and no catalogue id is invented.
    for (const site of state.biomeFrontiers.sites) {
        if (!site) continue;
        const def = definitionFor(site);
        if (!def) continue;
        if (!site.identity) site.identity = normalizeIdentityState(null, def, yearNow());
        else if (!site.identity.fieldwork) site.identity = normalizeIdentityState(site.identity, def, yearNow());
        if (!site.cycles || typeof site.cycles !== "object" || Array.isArray(site.cycles)
            || def.cycles.some(cycle => !site.cycles[cycle.id])) {
            site.cycles = normalizeCycles(site.cycles, def, yearNow(), state.biomeFrontiers.seed);
        }
    }
    return state.biomeFrontiers;
}

export function resetBiomeFrontiers() {
    state.biomeFrontiers = null;
}

function siteById(model, siteId) {
    return model.sites.find(site => site.id === String(siteId || "")) || null;
}

function definitionFor(site) {
    return BIOME_FRONTIER_BY_ID[site?.family] || null;
}

function linkedBiome(site) {
    if (!site?.atlasRegionId) return null;
    return biomeRegions().find(region => region.id === site.atlasRegionId) || null;
}

function adjustBiome(site, changes = {}) {
    const biome = linkedBiome(site);
    if (!biome) return null;
    if (changes.vegetation) biome.vegetation = clamp(num(biome.vegetation) + changes.vegetation, 0.01, 1);
    if (changes.water) biome.water = clamp(num(biome.water) + changes.water, 0.01, 1);
    if (changes.erosion) biome.erosion = clamp(num(biome.erosion) + changes.erosion, 0, 1);
    if (changes.diseasePressure) biome.diseasePressure = clamp(num(biome.diseasePressure) + changes.diseasePressure, 0, 1);
    return biome;
}

function hasResources(cost) {
    const gold = num(state.resources?.gold, 0);
    const wood = num(state.resources?.wood, 0);
    const stone = num(state.resources?.stone, 0);
    return gold >= num(cost.gold, 0) && wood >= num(cost.wood, 0) && stone >= num(cost.stone, 0);
}

function spend(cost) {
    if (!hasResources(cost)) return false;
    for (const key of ["gold", "wood", "stone"]) {
        if (num(cost[key], 0)) addResource(key, -num(cost[key], 0));
    }
    return true;
}

function pushHistory(model, site, kind, message) {
    const year = yearNow();
    site.history.push({ year, kind, text: text(message, 160) });
    if (site.history.length > BIOME_FRONTIER_SITE_HISTORY_LIMIT) {
        site.history.splice(0, site.history.length - BIOME_FRONTIER_SITE_HISTORY_LIMIT);
    }
    model.history.push({ year, kind, text: text(site.name + ": " + message, 160) });
    if (model.history.length > BIOME_FRONTIER_HISTORY_LIMIT) {
        model.history.splice(0, model.history.length - BIOME_FRONTIER_HISTORY_LIMIT);
    }
    model.revision = Math.max(0, model.revision) + 1;
}

function bump(model, key, amount = 1) {
    model.stats[key] = Math.max(0, num(model.stats[key], 0) + amount);
}

function journalGoalMet(site, entry) {
    const at = Math.max(0, num(entry.at, 1));
    const totals = cycleTotals(site);
    switch (entry.goal) {
        case "surveys": return site.surveys >= at;
        case "deep": return site.deepSurveyed;
        case "conserved": return site.protected;
        case "restored": return site.restored >= at;
        case "harvested": return site.harvested >= at;
        case "stabilised": return site.stabilised >= at;
        case "condition": return site.condition >= at;
        case "hazard": return site.hazards.some(row => row.year > 0);
        case "climate": return site.climateAnalogIndex >= at;
        case "layers": return site.layers.length >= at;
        case "specialists": return site.specialists.filter(row => row.status === "living").length >= at;
        case "cycleHarvests": return totals.harvests >= at;
        case "cycleRegenerations": return totals.regenerations >= at;
        case "cycleCompletions": return totals.completions >= at;
        case "sold": return Math.max(0, Math.floor(num(site.sold, 0))) >= at;
        case "commissions": return Math.max(0, Math.floor(num(site.commissions, 0))) >= at;
        default: return false;
    }
}

function shiftFrontierRelations(amount) {
    const realms = Array.isArray(state.diplomacy?.realms) ? state.diplomacy.realms : [];
    let changed = 0;
    for (const realm of realms.slice(0, 4)) {
        if (!realm || typeof realm !== "object" || realm.treaty === "war") continue;
        realm.relation = round(clamp(num(realm.relation, 0) + amount, 0, 100), 1);
        realm.lastContactYear = yearNow();
        changed += 1;
    }
    return changed;
}

function bolsterFrontierGarrison(amount) {
    let changed = 0;
    for (const entity of state.entities || []) {
        if (changed >= 24) break;
        if (!entity || entity.dead || !entity.military || typeof entity.military !== "object") continue;
        entity.military.morale = round(clamp(num(entity.military.morale, 60) + amount, 0, 100), 1);
        changed += 1;
    }
    return changed;
}

function addCycleGoods(site, amount) {
    let left = Math.max(0, Math.floor(num(amount, 0)));
    let changed = 0;
    for (const good of site.goods || []) {
        if (left <= 0) break;
        const before = good.stock;
        good.stock = clamp(good.stock + Math.min(left, 2), 0, BIOME_FRONTIER_GOODS_CAP);
        left -= good.stock - before;
        if (good.stock > before) changed += 1;
    }
    return changed;
}

function rewardSummaryDe(reward = {}) {
    return [
        reward.gold ? "+" + Math.round(reward.gold) + " Gold" : "",
        reward.food ? "+" + Math.round(reward.food) + " Nahrung" : "",
        reward.wood ? "+" + Math.round(reward.wood) + " Holz" : "",
        reward.stone ? "+" + Math.round(reward.stone) + " Stein" : "",
        reward.morale ? "+" + reward.morale + " Moral" : "",
        reward.legitimacy ? "+" + reward.legitimacy + " Legitimität" : "",
        reward.relation ? "+" + reward.relation + " Beziehungen" : "",
        reward.military ? "+" + reward.military + " Garnisonsmoral" : "",
        reward.magic ? (reward.magic > 0 ? "+" : "") + reward.magic + " Wildmagie" : "",
        reward.corruption ? (reward.corruption > 0 ? "+" : "") + reward.corruption + " Korruption" : "",
        reward.goods ? "+" + reward.goods + " Güter" : "",
        reward.prestige ? "+" + reward.prestige + " Prestige" : "",
        reward.condition ? (reward.condition > 0 ? "+" : "") + reward.condition + " Zustand" : "",
        reward.extent ? (reward.extent > 0 ? "+" : "") + reward.extent + " Ausdehnung" : "",
        reward.charter ? "Kronen-Charta" : "",
    ].filter(Boolean).join(", ");
}

function rewardSummary(reward = {}) {
    return [
        reward.gold ? "+" + Math.round(reward.gold) + " gold" : "",
        reward.food ? "+" + Math.round(reward.food) + " food" : "",
        reward.wood ? "+" + Math.round(reward.wood) + " wood" : "",
        reward.stone ? "+" + Math.round(reward.stone) + " stone" : "",
        reward.morale ? "+" + reward.morale + " morale" : "",
        reward.legitimacy ? "+" + reward.legitimacy + " legitimacy" : "",
        reward.relation ? "+" + reward.relation + " relations" : "",
        reward.military ? "+" + reward.military + " soldier morale" : "",
        reward.magic ? (reward.magic > 0 ? "+" : "") + reward.magic + " wild magic" : "",
        reward.corruption ? (reward.corruption > 0 ? "+" : "") + reward.corruption + " corruption" : "",
        reward.goods ? "+" + reward.goods + " goods" : "",
        reward.prestige ? "+" + reward.prestige + " prestige" : "",
        reward.condition ? (reward.condition > 0 ? "+" : "") + reward.condition + " condition" : "",
        reward.extent ? (reward.extent > 0 ? "+" : "") + reward.extent + " extent" : "",
        reward.charter ? "crown charter" : "",
    ].filter(Boolean).join(", ");
}

function applyFrontierReward(model, site, reward = {}) {
    if (reward.gold) addResource("gold", reward.gold);
    for (const key of ["food", "wood", "stone"]) if (reward[key]) addResource(key, reward[key]);
    if (reward.morale && state.morale != null) state.morale = clamp(num(state.morale, 50) + reward.morale, 0, 100);
    const politics = {};
    if (reward.legitimacy) politics.legitimacy = reward.legitimacy;
    if (reward.faction && reward.factionAmount) politics[reward.faction] = reward.factionAmount;
    if (Object.keys(politics).length) applyPoliticalEffects(politics);
    if (reward.relation) shiftFrontierRelations(reward.relation);
    if (reward.military) bolsterFrontierGarrison(reward.military);
    if (reward.magic) site.magic = round(clamp(num(site.magic, 0) + reward.magic, 0, 100), 1);
    if (reward.corruption) site.corruption = round(clamp(num(site.corruption, 0) + reward.corruption, 0, 100), 1);
    if (reward.condition) site.condition = round(clamp(num(site.condition, 0) + reward.condition, 0, 100), 1);
    if (reward.extent) site.extent = round(clamp(num(site.extent, 0) + reward.extent, 0, 100), 1);
    if (reward.goods) addCycleGoods(site, reward.goods);
    if (reward.prestige) {
        if (!state.legacy || typeof state.legacy !== "object") state.legacy = {};
        state.legacy.prestige = Math.min(10000, Math.max(0, num(state.legacy.prestige, 0) + reward.prestige));
    }
    if (reward.charter) site.charter = true;
}

// Field notes are the long-term research ladder. Four notes form each tier;
// the next tier opens only after the previous tier is complete, and the tier
// is fixed when this pass begins so one action cannot cascade through it.
function journalTierComplete(site, def, tier) {
    const rows = def.journal.filter(entry => entry.tier === tier);
    return rows.length > 0 && rows.every(entry => site.journal.includes(entry.id));
}

function accessibleJournalTier(site, def) {
    let tier = 1;
    for (let current = 1; current < BIOME_FRONTIER_JOURNAL_TIER_LIMIT; current += 1) {
        if (!journalTierComplete(site, def, current)) break;
        tier = current + 1;
    }
    return tier;
}

// Field notes unlock once, pay once and never consume the shared RNG. Tier 3
// may grant a permanent crown charter, which is the site's visible unlock.
function settleJournal(model, site) {
    const def = definitionFor(site);
    // The journal records work the crown has actually seen. An unsurveyed
    // frontier still lives its own ecology, but it cannot pay research grants
    // before the first survey reaches it.
    if (!site.surveyed || !def?.journal?.length || !Array.isArray(site.journal)) return 0;
    const maxTier = accessibleJournalTier(site, def);
    let unlocked = 0;
    for (const entry of def.journal) {
        if (entry.tier > maxTier || site.journal.includes(entry.id) || !journalGoalMet(site, entry)) continue;
        site.journal.push(entry.id);
        if (site.journal.length > def.journal.length) site.journal.splice(0, site.journal.length - def.journal.length);
        unlocked += 1;
        bump(model, "discoveries", 1);
        applyFrontierReward(model, site, entry.reward || {});
        pushHistory(model, site, "journal", "T" + entry.tier + " " + entry.label + " recorded: " + entry.detail);
        logEvent("FIELD NOTE T" + entry.tier + " · " + entry.label.toUpperCase() + " · " + site.name.toUpperCase(), "#b7c99b");
    }
    return unlocked;
}

function applyCycleReward(model, site, cycle, phaseLabel) {
    const reward = cycle.reward || {};
    applyFrontierReward(model, site, reward);
    const summary = rewardSummary(reward);
    if (summary) {
        pushHistory(model, site, "cycle", cycle.label + " · " + phaseLabel + ": " + summary);
        logEvent("FRONTIER CYCLE · " + cycle.label.toUpperCase() + " · " + phaseLabel.toUpperCase() + " · " + site.name.toUpperCase(), "#c7b27a");
    }
}

function settleCycles(model, site, year) {
    const def = definitionFor(site);
    if (!def?.cycles?.length || !site.cycles) return 0;
    // Cycles keep turning in the wild, but harvest and regeneration windows
    // only pay the crown once a survey has made the site legible. The period
    // marker advances anyway, so a late survey cannot claim years of back pay.
    const observed = Boolean(site.surveyed);
    let paid = 0;
    for (const cycle of def.cycles.slice(0, BIOME_FRONTIER_CYCLE_LIMIT)) {
        const row = site.cycles[cycle.id];
        if (!row) continue;
        const phase = cyclePhaseIndex(cycle, year, row.offset);
        const periodNumber = cyclePeriodNumber(cycle, year, row.offset);
        const phaseLabel = cycle.phaseLabels[phase] || "phase " + (phase + 1);
        if (phase === cycle.harvestPhase && row.lastHarvestPeriod !== periodNumber) {
            row.lastHarvestPeriod = periodNumber;
            if (observed) {
                row.harvests += 1;
                bump(model, "cycleHarvests", 1);
                applyCycleReward(model, site, cycle, phaseLabel);
                paid += 1;
            }
        }
        if (phase === cycle.regenerationPhase && row.lastRegenerationPeriod !== periodNumber) {
            row.lastRegenerationPeriod = periodNumber;
            if (observed) {
                row.regenerations += 1;
                site.condition = round(clamp(num(site.condition, 0) + 2 + (site.charter ? 0.5 : 0), 0, 100), 1);
                site.corruption = round(clamp(num(site.corruption, 0) - 1, 0, 100), 1);
                bump(model, "cycleRegenerations", 1);
                pushHistory(model, site, "cycle", cycle.label + " · " + phaseLabel + ": regeneration restored the site.");
            }
        }
        if (phase === 0 && row.phase !== 0 && row.lastCompletionPeriod !== periodNumber) {
            row.lastCompletionPeriod = periodNumber;
            if (observed) {
                row.completions += 1;
                site.condition = round(clamp(num(site.condition, 0) + 1, 0, 100), 1);
                bump(model, "cycleCompletions", 1);
                pushHistory(model, site, "cycle", cycle.label + " completed a full " + cycle.period + "-year rotation.");
                logEvent("FRONTIER ROTATION COMPLETE · " + cycle.label.toUpperCase() + " · " + site.name.toUpperCase(), "#a9c58d");
            }
        }
        row.phase = phase;
        row.lastYear = year;
    }
    return paid;
}

const FIELDWORK_NOTE_STAGES = Object.freeze(["Fund", "Untersuchung", "Deutung", "Schlussfolgerung", "Umsetzung"]);

function requirementMet(site, requirement = {}) {
    const identity = site.identity;
    if (!requirement || typeof requirement !== "object") return true;
    if (Array.isArray(requirement.any)) {
        return requirement.any.length > 0 && requirement.any.some(entry => requirementMet(site, entry));
    }
    const field = site.identity?.fieldwork;
    if (requirement.surveyed && !site.surveyed) return false;
    if (requirement.deep && !site.deepSurveyed) return false;
    if (requirement.signature && Math.max(0, Math.floor(num(identity?.signature, 0))) < requirement.signature) return false;
    if (Number.isInteger(Number(requirement.relic))) {
        const label = identity?.relics?.[Number(requirement.relic)];
        if (!label || !(identity.relics || []).includes(label)) return false;
    }
    if (requirement.form && Math.max(0, Math.floor(num(identity?.form, 0))) < requirement.form) return false;
    if (requirement.climate && Math.max(0, Math.floor(num(identity?.climateStage, 0))) < requirement.climate) return false;
    if (requirement.succession && !identity?.succession) return false;
    if (requirement.heritage && Math.max(0, Math.floor(num(identity?.heritage, 0))) < requirement.heritage) return false;
    if (requirement.harvested && Math.max(0, Math.floor(num(site.harvested, 0))) < requirement.harvested) return false;
    if (requirement.cycles && cycleTotals(site).harvests < requirement.cycles) return false;
    if (requirement.notes && Math.max(0, field?.notes?.length || 0) < requirement.notes) return false;
    if (requirement.condition && num(site.condition, 0) < requirement.condition) return false;
    return true;
}

function requirementText(site, requirement = {}) {
    if (!requirement || typeof requirement !== "object") return "";
    if (Array.isArray(requirement.any)) return requirement.any.map(entry => requirementText(site, entry)).filter(Boolean).join(" oder ");
    const parts = [];
    if (requirement.surveyed) parts.push("Site vermessen");
    if (requirement.deep) parts.push("Tiefenvermessung");
    if (requirement.signature) parts.push("Signaturstufe " + requirement.signature);
    if (Number.isInteger(Number(requirement.relic))) {
        const label = identityFor(site)?.relics?.[Number(requirement.relic)] || "Identitätsrelikt";
        parts.push("Relikt „" + label + "“");
    }
    if (requirement.form) parts.push("aktive Form " + requirement.form);
    if (requirement.climate) parts.push("Klimastufe " + requirement.climate);
    if (requirement.succession) parts.push("Nachfolgerzustand");
    if (requirement.heritage) parts.push(requirement.heritage + " Heritage-Werke");
    if (requirement.harvested) parts.push(requirement.harvested + " Ernte");
    if (requirement.cycles) parts.push(requirement.cycles + " Zyklusfenster");
    if (requirement.notes) parts.push(requirement.notes + " Feldnotizen");
    if (requirement.condition) parts.push("Zustand ≥ " + requirement.condition);
    return parts.join(" · ");
}

function fieldworkNoteStatus(site, note) {
    const data = fieldworkFor(site);
    const field = site.identity?.fieldwork;
    if (!data || !field) return { ok: false, reason: "Für diese Site ist keine Feldforschung registriert." };
    if (site.phase === "vanished") return { ok: false, reason: "Die Site ist verschwunden. Zuerst wiederbeleben." };
    if (field.notes.includes(note.id)) return { ok: false, reason: "Diese Notiz ist bereits aufgenommen." };
    const index = data.notes.findIndex(entry => entry.id === note.id);
    if (index > 0 && !field.notes.includes(data.notes[index - 1].id)) {
        return { ok: false, reason: "Vorherige Stufe fehlt: " + data.notes[index - 1].label + "." };
    }
    if (!requirementMet(site, note.requires)) {
        return { ok: false, reason: "Voraussetzung: " + requirementText(site, note.requires) + "." };
    }
    if (field.lastNoteYear === yearNow()) return { ok: false, reason: "Eine Feldnotiz pro Site und Jahr." };
    return { ok: true, reason: "Notiz aufnehmen und Belohnung sichern." };
}

function fieldworkOrderStatus(site, order) {
    const field = site.identity?.fieldwork;
    if (!field) return { ok: false, reason: "Für diese Site ist keine Feldforschung registriert." };
    if (site.phase === "vanished") return { ok: false, reason: "Die Site ist verschwunden. Zuerst wiederbeleben." };
    const row = field.orders?.[order.id];
    if (!row) return { ok: false, reason: "Dieser Auftrag ist nicht registriert." };
    if (row.stage >= order.steps.length) return { ok: false, reason: "Auftrag abgeschlossen." };
    if (field.lastOrderYear === yearNow()) return { ok: false, reason: "Ein Auftragsschritt pro Site und Jahr." };
    const step = order.steps[row.stage];
    if (!requirementMet(site, step.requires)) {
        return { ok: false, reason: "Voraussetzung: " + requirementText(site, step.requires) + "." };
    }
    if (!hasResources(step.cost)) {
        const cost = [step.cost.gold ? step.cost.gold + " Gold" : "", step.cost.wood ? step.cost.wood + " Holz" : "", step.cost.stone ? step.cost.stone + " Stein" : ""].filter(Boolean).join(" · ");
        return { ok: false, reason: "Benötigt " + (cost || "keine Ressourcen") + "." };
    }
    return { ok: true, reason: "Auftragsschritt ausführen.", step };
}

function fieldworkSummary(site, def = definitionFor(site)) {
    const data = def?.fieldwork;
    const field = site.identity?.fieldwork;
    if (!data || !field) return null;
    const notes = (data.notes || []).slice(0, BIOME_FRONTIER_FIELDWORK_NOTE_LIMIT).map((note, index) => {
        const collected = field.notes.includes(note.id);
        const status = fieldworkNoteStatus(site, note);
        return {
            ...note,
            index: index + 1,
            stageLabel: FIELDWORK_NOTE_STAGES[note.stage - 1] || "Feldnotiz",
            collected,
            current: !collected && (index === 0 || field.notes.includes(data.notes[index - 1].id)),
            available: status.ok,
            reason: status.reason,
            requiresLabel: requirementText(site, note.requires),
            rewardSummary: rewardSummaryDe(note.reward),
        };
    });
    const orders = (data.orders || []).slice(0, BIOME_FRONTIER_FIELDWORK_ORDER_LIMIT).map((order, index) => {
        const row = field.orders?.[order.id] || { stage: 0, lastYear: 0 };
        const stage = Math.max(0, Math.min(order.steps.length, Math.floor(num(row.stage, 0))));
        const status = fieldworkOrderStatus(site, order);
        const steps = order.steps.slice(0, BIOME_FRONTIER_FIELDWORK_ORDER_STEP_LIMIT).map((step, stepIndex) => ({
            ...step,
            index: stepIndex + 1,
            complete: stepIndex < stage,
            current: stepIndex === stage && stage < order.steps.length,
            available: stepIndex === stage && status.ok,
            reason: stepIndex === stage ? status.reason : stepIndex < stage ? "Erledigt." : "Vorheriger Schritt fehlt.",
            requiresLabel: requirementText(site, step.requires),
            costLabel: costLabelDe(step.cost),
            rewardSummary: rewardSummaryDe(step.reward),
        }));
        return {
            ...order,
            index: index + 1,
            stage,
            total: order.steps.length,
            complete: stage >= order.steps.length,
            currentStep: steps[stage] || null,
            available: status.ok,
            reason: status.reason,
            steps,
            completionRewardSummary: rewardSummaryDe(order.completion),
        };
    });
    return {
        notes,
        orders,
        notesCollected: field.notes.length,
        notesTotal: data.notes.length,
        notesComplete: Boolean(field.noteComplete),
        noteThisYear: field.lastNoteYear === yearNow(),
        orderThisYear: field.lastOrderYear === yearNow(),
        chainReward: { ...(data.chainReward || {}) },
        chainRewardSummary: rewardSummaryDe(data.chainReward || {}),
        ordersComplete: orders.filter(order => order.complete).length,
        ordersTotal: orders.length,
        orderStepsComplete: orders.reduce((sum, order) => sum + order.stage, 0),
    };
}

function costLabel(cost) {
    return [cost.gold ? cost.gold + " gold" : "", cost.wood ? cost.wood + " wood" : "", cost.stone ? cost.stone + " stone" : ""]
        .filter(Boolean).join(", ");
}

function costLabelDe(cost) {
    return [cost.gold ? cost.gold + " Gold" : "", cost.wood ? cost.wood + " Holz" : "", cost.stone ? cost.stone + " Stein" : ""]
        .filter(Boolean).join(", ");
}

function actionEntry(id, site, model, enabled, reason = "", definition = BIOME_FRONTIER_ACTIONS[id]) {
    const costSource = definition?.cost || definition || {};
    return {
        id,
        label: String(definition?.label || id).toUpperCase(),
        cost: { gold: costSource.gold || 0, wood: costSource.wood || 0, stone: costSource.stone || 0 },
        detail: definition?.detail || "",
        enabled: Boolean(enabled),
        reason: enabled ? "" : reason,
    };
}

export function biomeFrontierActionAvailability(site, model = ensureBiomeFrontiers()) {
    const acted = site.lastActionYear === yearNow();
    const gold = num(state.resources?.gold, 0);
    const wood = num(state.resources?.wood, 0);
    const stone = num(state.resources?.stone, 0);
    const locked = acted ? "One frontier action per site each year; the next annual pass reopens it." : "";
    const actions = [];
    if (!site.surveyed) {
        actions.push(actionEntry("survey", site, model, !acted && gold >= 8,
            locked || "Needs 8 gold."));
    } else if (!site.deepSurveyed) {
        actions.push(actionEntry("deepSurvey", site, model, !acted && gold >= 12,
            locked || "Needs 12 gold."));
    }
    const canRestore = site.phase === "vanished" ? (gold >= 26 && wood >= 10) : site.condition < 96 && gold >= 12 && wood >= 8;
    const restoreId = site.phase === "vanished" ? "revive" : "restore";
    if (site.phase === "vanished" || site.condition < 96) {
        actions.push(actionEntry(restoreId, site, model, !acted && canRestore,
            locked || (site.phase === "vanished" ? "Needs 26 gold and 10 wood." : "Needs 12 gold and 8 wood.")));
    }
    if (!site.protected && site.phase !== "vanished") {
        actions.push(actionEntry("conserve", site, model, !acted && gold >= 14 && wood >= 6,
            locked || "Needs 14 gold and 6 wood."));
    }
    if (site.surveyed && site.phase !== "vanished" && site.condition >= 25 && site.goods.some(good => good.stock < BIOME_FRONTIER_GOODS_CAP)) {
        actions.push(actionEntry("harvest", site, model, !acted, locked));
    }
    if (site.aspect !== "natural" || site.magic >= 30 || site.corruption >= 30) {
        actions.push(actionEntry("stabilise", site, model, !acted && gold >= 16 && stone >= 4,
            locked || "Needs 16 gold and 4 stone."));
    }
    const identity = identityFor(site);
    const row = site.identity;
    if (identity && row && site.surveyed && site.phase !== "vanished") {
        if (row.signature < identity.signature.steps.length) {
            const step = identity.signature.steps[row.signature];
            const cost = identity.signature.cost;
            const definition = {
                label: identity.signature.action + " · STEP " + (row.signature + 1) + "/" + identity.signature.steps.length,
                cost,
                detail: identity.signature.detail + " Next: " + step.label + ".",
            };
            actions.push(actionEntry("signature", site, model, !acted && hasResources(cost), locked || costLabel(cost), definition));
        }
        if (row.form < identity.forms.length) {
            const cost = { gold: 16, stone: 6 };
            actions.push(actionEntry("rewrite", site, model, !acted && site.magic >= 32 && hasResources(cost),
                locked || (site.magic < 32 ? "Needs wild magic 32; this site is too settled to hold a new form." : costLabel(cost)), {
                    label: "RITUAL OF REWRITING · FORM " + (row.form + 1) + "/" + identity.forms.length,
                    cost,
                    detail: "A permanent, visible layer: the site takes " + identity.forms[row.form].label + " and its old community is held in the record.",
                }));
        }
        if (row.form > 0) {
            const cost = { gold: 12, stone: 4 };
            actions.push(actionEntry("revert", site, model, !acted && hasResources(cost), locked || costLabel(cost), {
                label: "RETURN TO NATIVE FORM", cost,
                detail: "End the active form and restore the family's native community, palette and yield profile.",
            }));
        }
        if (identity.works.length && row.heritage < identity.works.length) {
            const work = identity.works[row.heritage];
            actions.push(actionEntry("reconstruct", site, model, !acted && hasResources(work.cost), locked || costLabel(work.cost), {
                label: work.label, cost: work.cost, detail: work.detail,
            }));
        }
    }
    if (identity && row && row.succession && site.phase !== "vanished") {
        const cost = { gold: 24, wood: 10 };
        actions.push(actionEntry("recover", site, model, !acted && hasResources(cost), locked || costLabel(cost), {
            label: "RECOVER NATIVE BIOME", cost,
            detail: "Remove the successor community and return the site to its named native biome.",
        }));
    }
    for (const entry of actions) {
        if (entry.enabled) continue;
        if (!entry.reason) entry.reason = entry.id === "survey" || entry.id === "deepSurvey" ? "Not enough gold." : "Not available.";
    }
    return actions;
}

function identitySummary(site, def = definitionFor(site)) {
    const identity = identityFor(site);
    const row = site.identity;
    if (!identity || !row) return null;
    const activeForm = row.form > 0 ? identity.forms[row.form - 1] || null : null;
    const activeClimate = row.climateStage > 0 ? identity.climate[row.climateStage - 1] || null : null;
    const activeSuccession = row.succession
        ? identity.catastrophes.find(entry => entry.id === row.succession.id) || null
        : null;
    const signature = {
        id: identity.signature.id,
        label: identity.signature.label,
        action: identity.signature.action,
        detail: identity.signature.detail,
        cost: { ...identity.signature.cost },
        stage: row.signature,
        total: identity.signature.steps.length,
        complete: row.signature >= identity.signature.steps.length,
        nextLabel: identity.signature.steps[row.signature]?.label || identity.signature.completion.label,
        completion: { ...identity.signature.completion, reward: { ...identity.signature.completion.reward } },
        steps: identity.signature.steps.map((step, index) => ({
            label: step.label,
            reward: { ...step.reward },
            rewardSummary: rewardSummary(step.reward),
            index: index + 1,
            complete: index < row.signature,
            current: index === row.signature,
        })),
    };
    const works = identity.works.map((work, index) => ({
        ...work,
        cost: { ...work.cost },
        reward: { ...work.reward },
        rewardSummary: rewardSummary(work.reward),
        stage: index + 1,
        complete: index < row.heritage,
        current: index === row.heritage,
    }));
    return {
        signature,
        keystones: identity.keystones.map(entry => ({ ...entry })),
        specialists: identity.specialists.map(entry => ({ ...entry, bonus: { ...entry.bonus } })),
        disturbances: identity.disturbances.map(entry => {
            const records = row.disturbances.filter(record => record.id === entry.id);
            const latest = records[records.length - 1] || null;
            return { ...entry, count: records.length, year: latest?.year || 0, severity: latest?.severity || 0 };
        }),
        chain: identity.goods.map(good => ({
            ...good,
            recipe: good.recipe ? { ...good.recipe, cost: { ...good.recipe.cost } } : null,
            stock: Math.max(0, Math.floor(num(row.goods?.[good.id], 0))),
            canCraft: Boolean(good.recipe && num(row.goods?.[good.recipe.from], 0) >= good.recipe.amount
                && hasResources(good.recipe.cost)),
        })),
        relics: identity.relics.map(label => ({ label, unlocked: row.relics.includes(label) })),
        forms: identity.forms.map((entry, index) => ({
            ...entry,
            palette: [...entry.palette],
            species: [...entry.species],
            index: index + 1,
            active: row.form === index + 1,
        })),
        form: activeForm ? { ...activeForm, palette: [...activeForm.palette], species: [...activeForm.species], active: true } : null,
        climate: identity.climate.map((entry, index) => ({
            ...entry,
            palette: [...entry.palette],
            index: index + 1,
            active: row.climateStage === index + 1,
        })),
        climateStage: row.climateStage,
        climateLabel: activeClimate?.label || null,
        succession: activeSuccession ? {
            ...activeSuccession,
            palette: [...activeSuccession.palette],
            year: row.succession.year,
            severity: row.succession.severity,
        } : null,
        catastrophes: identity.catastrophes.map(entry => ({ ...entry, palette: [...entry.palette] })),
        works,
        heritage: row.heritage,
        formStage: row.form,
        formLabel: activeForm?.label || null,
        label: activeForm?.label || activeSuccession?.label || activeClimate?.label || null,
        palette: activeForm?.palette || activeSuccession?.palette || activeClimate?.palette || null,
        signatureCompletions: row.signatureCompletions,
        identityDisturbances: row.disturbances.length,
        identityRelics: row.relics.length,
        processedGoods: identity.goods.filter(good => good.crafted).reduce((sum, good) => sum + Math.max(0, Math.floor(num(row.goods?.[good.id], 0))), 0),
        craftedThisYear: row.lastCraftYear === yearNow(),
        fieldwork: fieldworkSummary(site, def),
    };
}

function siteSummary(site, model) {
    const def = definitionFor(site);
    const phase = BIOME_FRONTIER_PHASES.find(entry => entry.id === site.phase) || BIOME_FRONTIER_PHASES[0];
    const aspect = BIOME_FRONTIER_ASPECTS[site.aspect] || BIOME_FRONTIER_ASPECTS.natural;
    const goods = site.goods.map(good => ({ ...good }));
    const year = Math.max(1, Math.floor(num(model.lastUpdateYear, yearNow())));
    const totals = cycleTotals(site);
    const identity = identitySummary(site, def);
    const journalTiers = Array.from({ length: BIOME_FRONTIER_JOURNAL_TIER_LIMIT }, (_, index) => {
        const tier = index + 1;
        const rows = (def?.journal || []).filter(entry => entry.tier === tier);
        const unlocked = rows.filter(entry => site.journal.includes(entry.id)).length;
        return { tier, total: rows.length, unlocked, complete: rows.length > 0 && unlocked === rows.length };
    });
    const accessibleTier = def ? accessibleJournalTier(site, def) : 1;
    const cycles = (def?.cycles || []).slice(0, BIOME_FRONTIER_CYCLE_LIMIT).map(cycle => {
        const row = site.cycles?.[cycle.id] || { phase: 0, offset: 0, harvests: 0, regenerations: 0, completions: 0 };
        const phaseIndex = cyclePhaseIndex(cycle, year, row.offset);
        return {
            id: cycle.id,
            label: cycle.label,
            detail: cycle.detail,
            rhythm: cycle.rhythm || "",
            identity: Boolean(cycle.identity),
            period: cycle.period,
            phase: phaseIndex,
            phaseLabel: cycle.phaseLabels[phaseIndex] || "phase " + (phaseIndex + 1),
            phaseLabels: [...cycle.phaseLabels],
            harvestPhase: cycle.harvestPhase,
            regenerationPhase: cycle.regenerationPhase,
            harvestOpen: phaseIndex === cycle.harvestPhase,
            regenerationOpen: phaseIndex === cycle.regenerationPhase,
            yearsToHarvest: phaseIndex === cycle.harvestPhase ? 0 : cycleYearsToPhase(cycle, year, row.offset, cycle.harvestPhase),
            yearsToRegeneration: phaseIndex === cycle.regenerationPhase ? 0 : cycleYearsToPhase(cycle, year, row.offset, cycle.regenerationPhase),
            harvests: Math.max(0, Math.floor(num(row.harvests, 0))),
            regenerations: Math.max(0, Math.floor(num(row.regenerations, 0))),
            completions: Math.max(0, Math.floor(num(row.completions, 0))),
            reward: { ...cycle.reward },
            rewardSummary: rewardSummary(cycle.reward),
        };
    });
    return {
        ...site,
        title: def?.title || title(site.family),
        titleDe: def?.titleDe || "",
        label: def?.label || title(site.family),
        labelDe: def?.labelDe || "",
        kicker: def?.kicker || "",
        glyph: def?.glyph || "◆",
        band: def?.band || "surface",
        requirementPoint: def?.requirement || site.requirement,
        profile: def?.profile || "",
        formation: def?.formation || "",
        soil: def?.soil || "",
        water: def?.water || "",
        seasonality: def?.seasonality || "",
        palette: identity?.palette ? [...identity.palette] : def?.palette ? [...def.palette] : [],
        identity,
        fieldwork: identity?.fieldwork || null,
        identityLabel: identity?.label || "",
        identityForm: identity?.formLabel || "",
        identitySuccessor: identity?.succession?.label || "",
        identityClimate: identity?.climateLabel || "",
        magicShift: def?.magicShift ? { ...def.magicShift } : null,
        catastrophes: def?.catastrophes ? def.catastrophes.map(entry => ({ ...entry })) : [],
        climateAnalog: def?.climateAnalog?.[site.climateAnalogIndex] || def?.climateAnalog?.[0] || "",
        climateAnalogs: def?.climateAnalog ? [...def.climateAnalog] : [],
        phaseLabel: phase.label,
        phaseDetail: phase.detail,
        aspectLabel: aspect.label,
        aspectDetail: aspect.detail,
        actedThisYear: site.lastActionYear === yearNow(),
        actions: biomeFrontierActionAvailability(site, model),
        species: site.species.map(row => ({ ...row })),
        specialists: site.specialists.map(row => ({ ...row })),
        hazards: site.hazards.map(row => ({ ...row })),
        goods,
        history: site.history.map(row => ({ ...row })),
        layers: [...site.layers],
        journal: (def?.journal || []).map(entry => ({
            id: entry.id,
            label: entry.label,
            detail: entry.detail,
            goal: entry.goal,
            goalLabel: entry.goalLabel,
            tier: entry.tier,
            tierAccessible: entry.tier <= accessibleTier,
            reward: { ...entry.reward },
            rewardSummary: rewardSummary(entry.reward),
            unlocked: site.journal.includes(entry.id),
        })),
        journalTiers,
        journalTier: accessibleTier,
        journalNextTier: accessibleTier < BIOME_FRONTIER_JOURNAL_TIER_LIMIT ? accessibleTier + 1 : 0,
        journalUnlocked: site.journal.length,
        journalTotal: def?.journal?.length || 0,
        cycles,
        commission: site.commission ? {
            ...site.commission,
            baseline: { ...site.commission.baseline },
            label: (def?.commissions || []).find(entry => entry.id === site.commission.id)?.label || "Field commission",
            detail: (def?.commissions || []).find(entry => entry.id === site.commission.id)?.detail || "",
            goalLabel: COMMISSION_GOAL_LABELS[site.commission.goal] || "FIELD WORK",
            progress: site.commission.paid ? site.commission.at : commissionProgress(site, site.commission),
            remainingYears: Math.max(0, commissionPeriod(year) * BIOME_FRONTIER_COMMISSION_PERIOD_YEARS + BIOME_FRONTIER_COMMISSION_PERIOD_YEARS - year + 1),
            reward: { ...((def?.commissions || []).find(entry => entry.id === site.commission.id)?.reward || {}) },
            rewardSummary: rewardSummary((def?.commissions || []).find(entry => entry.id === site.commission.id)?.reward || {}),
        } : null,
        cycleHarvests: totals.harvests,
        cycleRegenerations: totals.regenerations,
        cycleCompletions: totals.completions,
        charter: Boolean(site.charter),
        livingSpecies: site.species.filter(row => row.status === "living").length,
        livingSpecialists: site.specialists.filter(row => row.status === "living").length,
        goodsStock: goods.reduce((sum, row) => sum + row.stock, 0),
        rareGood: goods[0] ? { ...goods[0] } : null,
    };
}

export function biomeFrontierSite(siteId) {
    const model = ensureBiomeFrontiers();
    const site = siteById(model, siteId);
    return site ? siteSummary(site, model) : null;
}

let frontierSummaryCache = null;

function buildBiomeFrontierSummary(model, sites) {
    const goods = sites.flatMap(site => site.goods.map(good => ({ ...good, siteId: site.id, siteName: site.name })));
    return {
        version: model.version,
        seed: model.seed,
        year: model.lastUpdateYear,
        climate: { ...model.climate },
        sites,
        goods,
        stats: {
            ...model.stats,
            sites: sites.length,
            surveyed: sites.filter(site => site.surveyed).length,
            deepSurveyed: sites.filter(site => site.deepSurveyed).length,
            conserved: sites.filter(site => site.protected).length,
            vanished: sites.filter(site => site.phase === "vanished").length,
            transfigured: sites.filter(site => site.aspect === "transfigured").length,
            blighted: sites.filter(site => site.aspect === "blighted").length,
            goods: goods.reduce((sum, good) => sum + good.stock, 0),
            specialists: sites.reduce((sum, site) => sum + site.specialists.length, 0),
            livingSpecialists: sites.reduce((sum, site) => sum + site.livingSpecialists, 0),
            discoveries: sites.reduce((sum, site) => sum + site.journalUnlocked, 0),
            journal: sites.reduce((sum, site) => sum + site.journalTotal, 0),
            charters: sites.filter(site => site.charter).length,
            cycleHarvests: sites.reduce((sum, site) => sum + site.cycleHarvests, 0),
            cycleRegenerations: sites.reduce((sum, site) => sum + site.cycleRegenerations, 0),
            cycleCompletions: sites.reduce((sum, site) => sum + site.cycleCompletions, 0),
            sold: sites.reduce((sum, site) => sum + Math.max(0, Math.floor(num(site.sold, 0))), 0),
            commissions: sites.reduce((sum, site) => sum + Math.max(0, Math.floor(num(site.commissions, 0))), 0),
            averageCondition: round(sites.reduce((sum, site) => sum + site.condition, 0) / Math.max(1, sites.length), 1),
            signatureSites: sites.filter(site => site.identity?.signature.complete).length,
            signatureSteps: sites.reduce((sum, site) => sum + Math.max(0, num(site.identity?.signature.stage, 0)), 0),
            activeForms: sites.filter(site => (site.identity?.formStage || 0) > 0).length,
            activeSuccessions: sites.filter(site => Boolean(site.identity?.succession)).length,
            identityRelics: sites.reduce((sum, site) => sum + Math.max(0, num(site.identity?.identityRelics, 0)), 0),
            identityDisturbances: sites.reduce((sum, site) => sum + Math.max(0, num(site.identity?.identityDisturbances, 0)), 0),
            identityStock: sites.reduce((sum, site) => sum + (site.identity?.chain || []).reduce((inner, good) => inner + Math.max(0, num(good.stock, 0)), 0), 0),
            processedStock: sites.reduce((sum, site) => sum + Math.max(0, num(site.identity?.processedGoods, 0)), 0),
            fieldNotes: sites.reduce((sum, site) => sum + Math.max(0, num(site.fieldwork?.notesCollected, 0)), 0),
            fieldNoteChains: sites.filter(site => Boolean(site.fieldwork?.notesComplete)).length,
            fieldOrders: sites.reduce((sum, site) => sum + Math.max(0, num(site.fieldwork?.ordersComplete, 0)), 0),
            fieldOrderSteps: sites.reduce((sum, site) => sum + Math.max(0, num(site.fieldwork?.orderStepsComplete, 0)), 0),
            fieldNotesTotal: sites.reduce((sum, site) => sum + Math.max(0, num(site.fieldwork?.notesTotal, 0)), 0),
        },
        history: model.history.slice().reverse().map(row => ({ ...row })),
        requirements: BIOME_FRONTIER_REQUIREMENTS,
        groups: BIOME_FRONTIER_GROUPS,
        guardrails: BIOME_FRONTIER_GUARDRAILS,
        referenceSeeds: Object.entries(BIOME_FRONTIER_REFERENCE_SEEDS).map(([family, seed]) => ({ family, seed })),
        regions: sites.map(site => ({
            siteId: site.id, family: site.family, name: site.name,
            atlasRegionId: site.atlasRegionId, atlasRegionName: site.atlasRegionName,
        })),
    };
}

// A yearly action changes exactly one site. The staged panel advances one site
// view per part so the fifteen snapshots never share a 250 ms producer; ordinary
// callers still run the same stream to completion in one turn and get the same
// single summary object. Cached, unchanged views are reused exactly as before.
export function createBiomeFrontierSummaryStream(refreshFamily = null) {
    const model = ensureBiomeFrontiers();
    const cached = frontierSummaryCache;
    const canReuse = Boolean(refreshFamily && cached && cached.model === model && cached.year === model.lastUpdateYear);
    const refreshed = canReuse
        ? model.sites.find(site => site.family === refreshFamily || site.id === refreshFamily)
        : null;
    const cachedSites = refreshed ? cached.sites : null;
    const sites = new Array(model.sites.length);
    return {
        model,
        count: sites.length,
        step(index) {
            const site = model.sites[index];
            if (!site) return;
            const previous = cachedSites?.[index];
            if (!refreshed) sites[index] = siteSummary(site, model);
            else if (previous && previous.family === refreshed.family) sites[index] = siteSummary(refreshed, model);
            else sites[index] = previous || siteSummary(site, model);
        },
        result() {
            const summary = buildBiomeFrontierSummary(model, sites);
            frontierSummaryCache = { model, year: model.lastUpdateYear, sites };
            return summary;
        }
    };
}

export function biomeFrontierSummary(refreshFamily = null) {
    const stream = createBiomeFrontierSummaryStream(refreshFamily);
    for (let index = 0; index < stream.count; index++) stream.step(index);
    return stream.result();
}

function clearActionLock(site) {
    site.lastActionYear = yearNow();
}

export function surveyBiomeFrontier(siteId, deep = false) {
    const model = ensureBiomeFrontiers();
    const site = siteById(model, siteId);
    const def = definitionFor(site);
    if (!site || !def) return { ok: false, reason: "unknown-frontier-site" };
    if (site.phase === "vanished") return { ok: false, reason: "site-vanished" };
    if (site.lastActionYear === yearNow()) return { ok: false, reason: "one-frontier-action-per-year" };
    const wantsDeep = deep || site.surveyed;
    if (wantsDeep && site.deepSurveyed) return { ok: false, reason: "already-fully-surveyed" };
    const cost = wantsDeep ? BIOME_FRONTIER_ACTIONS.deepSurvey : BIOME_FRONTIER_ACTIONS.survey;
    if (!spend({ gold: cost.gold })) return { ok: false, reason: "not-enough-gold" };
    site.surveyed = true;
    site.surveys += 1;
    if (wantsDeep) {
        site.deepSurveyed = true;
        site.specialists.forEach(row => { row.status = "living"; });
        const nextLayer = def.relics.find(layer => !site.layers.includes(layer));
        if (nextLayer) site.layers.push(nextLayer);
    }
    clearActionLock(site);
    bump(model, "surveyed", 1);
    ensureCommission(model, site, yearNow());
    settleJournal(model, site);
    settleCommission(model, site, yearNow());
    const message = wantsDeep
        ? def.site.name + " deep survey: " + site.specialists.length + " specialist species and " + site.layers.length + " relict layers recorded."
        : def.site.name + " surveyed: " + site.species.length + " species and " + site.hazards.length + " disturbance regimes charted.";
    pushHistory(model, site, "survey", message);
    logEvent("FRONTIER SURVEY · " + def.site.name.toUpperCase() + " · " + (wantsDeep ? "DEEP RECORD" : "CHARTED"));
    return { ok: true, site: site.id, deep: wantsDeep, message: wantsDeep ? "DEEP SURVEY COMPLETE · " + def.site.name.toUpperCase() : "SURVEY COMPLETE · " + def.site.name.toUpperCase() };
}

export function conserveBiomeFrontier(siteId) {
    const model = ensureBiomeFrontiers();
    const site = siteById(model, siteId);
    if (!site) return { ok: false, reason: "unknown-frontier-site" };
    if (site.phase === "vanished") return { ok: false, reason: "site-vanished" };
    if (site.protected) return { ok: false, reason: "already-conserved" };
    if (site.lastActionYear === yearNow()) return { ok: false, reason: "one-frontier-action-per-year" };
    const cost = BIOME_FRONTIER_ACTIONS.conserve;
    if (!spend({ gold: cost.gold, wood: cost.wood })) return { ok: false, reason: "not-enough-resources" };
    site.protected = true;
    site.condition = round(clamp(site.condition + 4, 0, 100), 1);
    site.extent = round(clamp(site.extent + 1, 0, 100), 1);
    clearActionLock(site);
    bump(model, "conserved", 1);
    adjustBiome(site, { vegetation: 0.012, erosion: -0.006 });
    settleJournal(model, site);
    const message = "A warden's agreement protects " + site.name + "; annual decline is halved and the rare community has priority.";
    pushHistory(model, site, "conserve", message);
    logEvent("FRONTIER CONSERVED · " + site.name.toUpperCase());
    return { ok: true, site: site.id, message: "CONSERVED · " + site.name.toUpperCase() };
}

export function restoreBiomeFrontier(siteId) {
    const model = ensureBiomeFrontiers();
    const site = siteById(model, siteId);
    if (!site) return { ok: false, reason: "unknown-frontier-site" };
    if (site.lastActionYear === yearNow()) return { ok: false, reason: "one-frontier-action-per-year" };
    const def = definitionFor(site);
    if (site.phase === "vanished") {
        const cost = BIOME_FRONTIER_ACTIONS.revive;
        if (!spend({ gold: cost.gold, wood: cost.wood })) return { ok: false, reason: "not-enough-resources" };
        site.condition = BIOME_FRONTIER_REVIVE_CONDITION;
        site.extent = round(clamp(Math.max(8, site.extent), 8, 100), 1);
        site.phase = biomeFrontierPhaseFor(site.condition).id;
        site.species.forEach((row, index) => {
            row.status = index < 3 ? "living" : "vanished";
            row.cover = index < 3 ? Math.max(1, round(row.cover * 0.2, 1)) : 0;
        });
        if (site.identity) site.identity.succession = null;
        site.restored += 1;
        clearActionLock(site);
        bump(model, "revived", 1);
        bump(model, "restored", 1);
        adjustBiome(site, { vegetation: 0.03, erosion: -0.012 });
        settleJournal(model, site);
        const message = site.name + " was revived from stored seed and local material; three founder cohorts now hold the site.";
        pushHistory(model, site, "revive", message);
        logEvent("FRONTIER REVIVED · " + site.name.toUpperCase());
        return { ok: true, site: site.id, revived: true, message: "REVIVED · " + site.name.toUpperCase() };
    }
    if (site.condition >= 96) return { ok: false, reason: "site-already-whole" };
    const cost = BIOME_FRONTIER_ACTIONS.restore;
    if (!spend({ gold: cost.gold, wood: cost.wood })) return { ok: false, reason: "not-enough-resources" };
    site.condition = round(clamp(site.condition + 9, 0, 100), 1);
    site.extent = round(clamp(site.extent + 3, 0, 100), 1);
    site.phase = biomeFrontierPhaseFor(site.condition).id;
    site.restored += 1;
    clearActionLock(site);
    bump(model, "restored", 1);
    adjustBiome(site, { vegetation: 0.018, water: 0.004, erosion: -0.006 });
    if (state.morale != null) state.morale = clamp(num(state.morale, 50) + 1, 0, 100);
    settleJournal(model, site);
    const message = "Restoration work in " + site.name + " raised condition to " + Math.round(site.condition) + " and extent to " + Math.round(site.extent) + ".";
    pushHistory(model, site, "restore", message);
    logEvent("FRONTIER RESTORED · " + site.name.toUpperCase());
    return { ok: true, site: site.id, condition: site.condition, message: "RESTORED · " + site.name.toUpperCase() };
}

export function harvestBiomeFrontier(siteId) {
    const model = ensureBiomeFrontiers();
    const site = siteById(model, siteId);
    if (!site) return { ok: false, reason: "unknown-frontier-site" };
    if (!site.surveyed) return { ok: false, reason: "survey-required" };
    if (site.phase === "vanished") return { ok: false, reason: "site-vanished" };
    if (site.condition < 25) return { ok: false, reason: "site-too-fragile" };
    if (site.lastActionYear === yearNow()) return { ok: false, reason: "one-frontier-action-per-year" };
    const good = site.goods[0];
    if (!good) return { ok: false, reason: "no-frontier-good" };
    const amount = Math.max(1, Math.round(good.annual * 2 + site.condition / 40));
    good.stock = clamp(good.stock + amount, 0, BIOME_FRONTIER_GOODS_CAP);
    site.condition = round(clamp(site.condition - (site.protected ? 1.5 : 3), 0, 100), 1);
    site.extent = round(clamp(site.extent - 0.4, 0, 100), 1);
    site.phase = biomeFrontierPhaseFor(site.condition).id;
    site.harvested += 1;
    clearActionLock(site);
    bump(model, "harvested", 1);
    bump(model, "goods", amount);
    adjustBiome(site, { vegetation: -0.005 });
    settleJournal(model, site);
    settleCommission(model, site, yearNow());
    const message = amount + " " + good.label + " taken from " + site.name + "; condition fell to " + Math.round(site.condition) + ".";
    pushHistory(model, site, "harvest", message);
    logEvent("FRONTIER HARVEST · " + amount + " " + good.label.toUpperCase() + " · " + site.name.toUpperCase());
    return { ok: true, site: site.id, good: good.id, label: good.label, amount, stock: good.stock, condition: site.condition, message: "+" + amount + " " + good.label.toUpperCase() };
}

export function stabiliseBiomeFrontier(siteId) {
    const model = ensureBiomeFrontiers();
    const site = siteById(model, siteId);
    if (!site) return { ok: false, reason: "unknown-frontier-site" };
    if (site.phase === "vanished") return { ok: false, reason: "site-vanished" };
    if (site.lastActionYear === yearNow()) return { ok: false, reason: "one-frontier-action-per-year" };
    if (site.aspect === "natural" && site.magic < 30 && site.corruption < 30) return { ok: false, reason: "nothing-to-stabilise" };
    const cost = BIOME_FRONTIER_ACTIONS.stabilise;
    if (!spend({ gold: cost.gold, stone: cost.stone })) return { ok: false, reason: "not-enough-resources" };
    site.magic = round(clamp(site.magic - 24, 0, 100), 1);
    site.corruption = round(clamp(site.corruption - 24, 0, 100), 1);
    site.condition = round(clamp(site.condition + 3, 0, 100), 1);
    if (site.magic < 55 && site.corruption < 45) {
        site.aspect = "natural";
        site.aspectSince = 0;
    }
    site.stabilised += 1;
    site.lastStabiliseYear = yearNow();
    clearActionLock(site);
    bump(model, "stabilised", 1);
    settleJournal(model, site);
    const message = "Stabilisation reduced wild magic to " + Math.round(site.magic) + " and corruption to " + Math.round(site.corruption) + " in " + site.name + ".";
    pushHistory(model, site, "stabilise", message);
    logEvent("FRONTIER STABILISED · " + site.name.toUpperCase());
    return { ok: true, site: site.id, magic: site.magic, corruption: site.corruption, message: "STABILISED · " + site.name.toUpperCase() };
}

export function advanceBiomeFrontierSignature(siteId) {
    const model = ensureBiomeFrontiers();
    const site = siteById(model, siteId);
    const identity = identityFor(site);
    if (!site || !identity) return { ok: false, reason: "unknown-frontier-site" };
    if (!site.surveyed) return { ok: false, reason: "survey-required" };
    if (site.phase === "vanished") return { ok: false, reason: "site-vanished" };
    if (site.lastActionYear === yearNow()) return { ok: false, reason: "one-frontier-action-per-year" };
    const row = site.identity;
    if (row.signature >= identity.signature.steps.length) return { ok: false, reason: "signature-already-complete" };
    if (!spend(identity.signature.cost)) return { ok: false, reason: "not-enough-resources" };
    const step = identity.signature.steps[row.signature];
    row.signature += 1;
    applyFrontierReward(model, site, step.reward);
    for (const specialist of identity.specialists) {
        if (site.condition >= 30) applyFrontierReward(model, site, specialist.bonus || {});
    }
    let unlocked = null;
    const nextRelic = identity.relics[row.relics.length];
    if (nextRelic) {
        row.relics.push(nextRelic);
        unlocked = nextRelic;
    }
    bump(model, "signatureSteps", 1);
    if (row.signature >= identity.signature.steps.length) {
        row.signatureCompletions += 1;
        applyFrontierReward(model, site, identity.signature.completion.reward);
        bump(model, "signatures", 1);
        pushHistory(model, site, "signature", identity.signature.completion.label + ": " + identity.signature.completion.detail);
        logEvent("FRONTIER SIGNATURE COMPLETE · " + identity.signature.label.toUpperCase() + " · " + site.name.toUpperCase(), "#b7c99b");
    } else {
        pushHistory(model, site, "signature", identity.signature.label + " step " + row.signature + "/" + identity.signature.steps.length + ": " + step.label + (unlocked ? " · relic read: " + unlocked : ""));
    }
    clearActionLock(site);
    settleJournal(model, site);
    settleCommission(model, site, yearNow());
    return {
        ok: true, site: site.id, step: row.signature, total: identity.signature.steps.length,
        label: step.label, relic: unlocked, complete: row.signature >= identity.signature.steps.length,
        message: (row.signature >= identity.signature.steps.length ? "SIGNATURE COMPLETE · " : "SIGNATURE STEP " + row.signature + " · ") + site.name.toUpperCase(),
    };
}

export function rewriteBiomeFrontierForm(siteId) {
    const model = ensureBiomeFrontiers();
    const site = siteById(model, siteId);
    const identity = identityFor(site);
    if (!site || !identity) return { ok: false, reason: "unknown-frontier-site" };
    if (!site.surveyed) return { ok: false, reason: "survey-required" };
    if (site.phase === "vanished") return { ok: false, reason: "site-vanished" };
    if (site.lastActionYear === yearNow()) return { ok: false, reason: "one-frontier-action-per-year" };
    if (site.identity.form >= identity.forms.length) return { ok: false, reason: "form-already-at-limit" };
    if (site.magic < 32) return { ok: false, reason: "wild-magic-too-low" };
    const cost = { gold: 16, stone: 6 };
    if (!spend(cost)) return { ok: false, reason: "not-enough-resources" };
    const form = identity.forms[site.identity.form];
    site.identity.form += 1;
    site.identity.formSince = yearNow();
    site.identity.lastRewriteYear = yearNow();
    site.magic = round(clamp(site.magic - 18, 0, 100), 1);
    site.condition = round(clamp(site.condition + 1, 0, 100), 1);
    site.aspect = "transfigured";
    site.aspectSince = yearNow();
    site.transfiguredYear = yearNow();
    bump(model, "forms", 1);
    bump(model, "transfigured", 1);
    adjustBiome(site, { vegetation: 0.006, water: 0.002 });
    clearActionLock(site);
    const message = form.label + " took " + site.name + ": " + form.detail + " The native community is held in the record and can be restored.";
    pushHistory(model, site, "form", message);
    logEvent("MAGIC REWRITES THE FRONTIER · " + site.name.toUpperCase() + " · " + form.label.toUpperCase(), "#c9a6e6");
    settleJournal(model, site);
    return { ok: true, site: site.id, form: form.id, label: form.label, step: site.identity.form, message: "FORM " + site.identity.form + " · " + form.label.toUpperCase() };
}

export function revertBiomeFrontierForm(siteId) {
    const model = ensureBiomeFrontiers();
    const site = siteById(model, siteId);
    const identity = identityFor(site);
    if (!site || !identity) return { ok: false, reason: "unknown-frontier-site" };
    if (!site.surveyed) return { ok: false, reason: "survey-required" };
    if (site.phase === "vanished") return { ok: false, reason: "site-vanished" };
    if (site.lastActionYear === yearNow()) return { ok: false, reason: "one-frontier-action-per-year" };
    if (site.identity.form <= 0) return { ok: false, reason: "no-active-form" };
    const cost = { gold: 12, stone: 4 };
    if (!spend(cost)) return { ok: false, reason: "not-enough-resources" };
    const old = identity.forms[site.identity.form - 1];
    site.identity.form = 0;
    site.identity.formSince = 0;
    site.identity.lastRewriteYear = yearNow();
    site.magic = round(clamp(site.magic - 8, 0, 100), 1);
    site.corruption = round(clamp(site.corruption - 2, 0, 100), 1);
    site.condition = round(clamp(site.condition + 2, 0, 100), 1);
    if (site.magic < 55 && site.corruption < 45) {
        site.aspect = "natural";
        site.aspectSince = 0;
    }
    bump(model, "reversions", 1);
    adjustBiome(site, { vegetation: 0.004, erosion: -0.002 });
    clearActionLock(site);
    const message = old.label + " was returned to the native form of " + site.name + "; the old shape remains in the site record.";
    pushHistory(model, site, "revert", message);
    logEvent("NATIVE FORM RESTORED · " + site.name.toUpperCase(), "#a9c58d");
    settleJournal(model, site);
    return { ok: true, site: site.id, label: old.label, message: "NATIVE FORM RESTORED · " + site.name.toUpperCase() };
}

export function reconstructBiomeFrontierLandscape(siteId) {
    const model = ensureBiomeFrontiers();
    const site = siteById(model, siteId);
    const identity = identityFor(site);
    if (!site || !identity) return { ok: false, reason: "unknown-frontier-site" };
    if (!identity.works.length) return { ok: false, reason: "no-historic-layers" };
    if (!site.surveyed) return { ok: false, reason: "survey-required" };
    if (site.phase === "vanished") return { ok: false, reason: "site-vanished" };
    if (site.lastActionYear === yearNow()) return { ok: false, reason: "one-frontier-action-per-year" };
    if (site.identity.heritage >= identity.works.length) return { ok: false, reason: "landscape-already-reconstructed" };
    const work = identity.works[site.identity.heritage];
    if (!spend(work.cost)) return { ok: false, reason: "not-enough-resources" };
    site.identity.heritage += 1;
    site.identity.lastReconstructYear = yearNow();
    applyFrontierReward(model, site, work.reward);
    const relic = identity.relics[site.identity.relics.length];
    if (relic) site.identity.relics.push(relic);
    const def = definitionFor(site);
    const layer = def.relics.find(entry => !site.layers.includes(entry));
    if (layer) site.layers.push(layer);
    site.condition = round(clamp(site.condition + 1, 0, 100), 1);
    bump(model, "reconstructions", 1);
    adjustBiome(site, { vegetation: 0.006, erosion: -0.006 });
    clearActionLock(site);
    const message = work.label + " reconstructed in " + site.name + ": " + work.detail + (relic ? " Relic read: " + relic + "." : "");
    pushHistory(model, site, "reconstruct", message);
    logEvent("HISTORIC LANDSCAPE RECONSTRUCTED · " + site.name.toUpperCase() + " · " + work.label.toUpperCase(), "#d8c28e");
    settleJournal(model, site);
    return { ok: true, site: site.id, work: work.id, stage: site.identity.heritage, total: identity.works.length, relic, message: work.label.toUpperCase() + " · " + site.identity.heritage + "/" + identity.works.length };
}

export function recoverBiomeFrontierSuccession(siteId) {
    const model = ensureBiomeFrontiers();
    const site = siteById(model, siteId);
    const identity = identityFor(site);
    if (!site || !identity) return { ok: false, reason: "unknown-frontier-site" };
    if (site.phase === "vanished") return { ok: false, reason: "site-vanished" };
    if (!site.identity.succession) return { ok: false, reason: "no-successor-biome" };
    if (site.lastActionYear === yearNow()) return { ok: false, reason: "one-frontier-action-per-year" };
    const cost = { gold: 24, wood: 10 };
    if (!spend(cost)) return { ok: false, reason: "not-enough-resources" };
    const successor = identity.catastrophes.find(entry => entry.id === site.identity.succession.id);
    site.identity.succession = null;
    site.identity.lastRecoveryYear = yearNow();
    site.condition = round(clamp(Math.max(site.condition, 20) + 7, 0, 100), 1);
    site.extent = round(clamp(site.extent + 3, 0, 100), 1);
    site.phase = biomeFrontierPhaseFor(site.condition).id;
    site.specialists.forEach(row => { if (row.status === "vanished") row.status = "living"; });
    bump(model, "recoveries", 1);
    adjustBiome(site, { vegetation: 0.02, erosion: -0.01, water: 0.004 });
    clearActionLock(site);
    const message = (successor?.label || "Successor community") + " removed from " + site.name + "; the native biome is returning.";
    pushHistory(model, site, "recovery", message);
    logEvent("SUCCESSOR BIOME RECOVERED · " + site.name.toUpperCase(), "#a9c58d");
    settleJournal(model, site);
    return { ok: true, site: site.id, successor: successor?.label || "", message: "NATIVE BIOME RECOVERING · " + site.name.toUpperCase() };
}

export function collectBiomeFrontierNote(siteId, noteId) {
    const model = ensureBiomeFrontiers();
    const site = siteById(model, siteId);
    const data = fieldworkFor(site);
    const note = data?.notes?.find(entry => entry.id === String(noteId));
    if (!site || !data) return { ok: false, reason: "unknown-frontier-site" };
    if (!note) return { ok: false, reason: "unknown-field-note" };
    const status = fieldworkNoteStatus(site, note);
    if (!status.ok) return { ok: false, reason: status.reason };
    const field = site.identity.fieldwork;
    field.notes.push(note.id);
    field.lastNoteYear = yearNow();
    applyFrontierReward(model, site, note.reward);
    bump(model, "fieldNotes", 1);
    let chainComplete = false;
    if (field.notes.length >= data.notes.length) {
        field.noteComplete = true;
        chainComplete = true;
        applyFrontierReward(model, site, data.chainReward || {});
        bump(model, "noteChains", 1);
    }
    pushHistory(model, site, "field-note", note.label + " recorded (" + field.notes.length + "/" + data.notes.length + ")" + (chainComplete ? "; the complete field-note chain paid its final grant" : ""));
    logEvent("FIELD NOTE · " + note.label.toUpperCase() + " · " + site.name.toUpperCase(), "#b7c99b");
    return {
        ok: true, site: site.id, note: note.id, label: note.label,
        stage: field.notes.length, total: data.notes.length, complete: chainComplete,
        message: (chainComplete ? "NOTIZKETTE ABGESCHLOSSEN · " : "FELDNOTIZ " + field.notes.length + "/" + data.notes.length + " · ") + note.label.toUpperCase(),
    };
}

export function advanceBiomeFrontierOrder(siteId, orderId) {
    const model = ensureBiomeFrontiers();
    const site = siteById(model, siteId);
    const data = fieldworkFor(site);
    const order = data?.orders?.find(entry => entry.id === String(orderId));
    if (!site || !data) return { ok: false, reason: "unknown-frontier-site" };
    if (!order) return { ok: false, reason: "unknown-field-order" };
    const status = fieldworkOrderStatus(site, order);
    if (!status.ok) return { ok: false, reason: status.reason };
    const field = site.identity.fieldwork;
    const row = field.orders[order.id];
    const step = order.steps[row.stage];
    if (!spend(step.cost)) return { ok: false, reason: "not-enough-resources" };
    row.stage += 1;
    row.lastYear = yearNow();
    field.lastOrderYear = yearNow();
    applyFrontierReward(model, site, step.reward);
    bump(model, "orderSteps", 1);
    const complete = row.stage >= order.steps.length;
    if (complete) {
        applyFrontierReward(model, site, order.completion || {});
        bump(model, "fieldOrders", 1);
    }
    pushHistory(model, site, "field-order", order.label + " step " + row.stage + "/" + order.steps.length + ": " + step.label + (complete ? "; the order paid its completion grant" : ""));
    logEvent("FIELD ORDER · " + order.label.toUpperCase() + " · " + site.name.toUpperCase(), "#d8c28e");
    return {
        ok: true, site: site.id, order: order.id, label: order.label,
        step: row.stage, total: order.steps.length, complete,
        message: (complete ? "AUFTRAG ABGESCHLOSSEN · " : "AUFTRAG " + row.stage + "/" + order.steps.length + " · ") + order.label.toUpperCase(),
    };
}

export function craftBiomeFrontierGood(siteId, goodId) {
    const model = ensureBiomeFrontiers();
    const site = siteById(model, siteId);
    const identity = identityFor(site);
    if (!site || !identity) return { ok: false, reason: "unknown-frontier-site" };
    if (!site.surveyed) return { ok: false, reason: "survey-required" };
    if (site.phase === "vanished") return { ok: false, reason: "site-vanished" };
    if (site.identity.lastCraftYear === yearNow()) return { ok: false, reason: "one-craft-per-site-year" };
    const good = identity.goods.find(entry => entry.id === String(goodId) && entry.crafted);
    if (!good?.recipe) return { ok: false, reason: "unknown-processing-chain" };
    const raw = Math.max(0, Math.floor(num(site.identity.goods?.[good.recipe.from], 0)));
    if (raw < good.recipe.amount) return { ok: false, reason: "not-enough-raw-goods" };
    if (!spend(good.recipe.cost)) return { ok: false, reason: "not-enough-resources" };
    site.identity.goods[good.recipe.from] = raw - good.recipe.amount;
    site.identity.goods[good.id] = clamp(Math.floor(num(site.identity.goods[good.id], 0)) + 1, 0, BIOME_FRONTIER_GOODS_CAP);
    site.identity.lastCraftYear = yearNow();
    bump(model, "crafted", 1);
    pushHistory(model, site, "craft", good.label + " crafted from " + good.recipe.amount + " " + (identity.goods.find(entry => entry.id === good.recipe.from)?.label || good.recipe.from) + ".");
    logEvent("FRONTIER WORKSHOP · " + good.label.toUpperCase() + " · " + site.name.toUpperCase(), "#d8bd82");
    return { ok: true, site: site.id, good: good.id, label: good.label, amount: 1, message: "+" + good.label.toUpperCase() };
}

export function sellBiomeFrontierIdentityGood(siteId, goodId) {
    const model = ensureBiomeFrontiers();
    const site = siteById(model, siteId);
    const identity = identityFor(site);
    if (!site || !identity) return { ok: false, reason: "unknown-frontier-site" };
    const good = identity.goods.find(entry => entry.id === String(goodId));
    if (!good) return { ok: false, reason: "unknown-frontier-good" };
    const stock = Math.max(0, Math.floor(num(site.identity.goods?.[good.id], 0)));
    if (stock <= 0) return { ok: false, reason: "no-good-stored" };
    const value = good.value * stock;
    addResource("gold", value);
    site.identity.goods[good.id] = 0;
    site.sold = Math.max(0, Math.floor(num(site.sold, 0))) + 1;
    bump(model, "goods", -stock);
    bump(model, "sold", 1);
    settleCommission(model, site, yearNow());
    pushHistory(model, site, "trade", stock + " " + good.label + " sold for " + value + " gold.");
    logEvent("FRONTIER GOODS SOLD · " + stock + " " + good.label.toUpperCase() + " FOR " + value + " GOLD", "#d8bd82");
    return { ok: true, site: site.id, good: good.id, amount: stock, gold: value, message: "SOLD " + stock + " " + good.label.toUpperCase() + " · +" + value + "G" };
}

export function sellBiomeFrontierGood(siteId, goodId = null) {
    const model = ensureBiomeFrontiers();
    const site = siteById(model, siteId);
    if (!site) return { ok: false, reason: "unknown-frontier-site" };
    const good = goodId ? site.goods.find(row => row.id === String(goodId)) : site.goods.find(row => row.stock > 0);
    if (!good || good.stock <= 0) return { ok: false, reason: "no-good-stored" };
    const value = good.value * good.stock;
    addResource("gold", value);
    const amount = good.stock;
    good.stock = 0;
    site.sold = Math.max(0, Math.floor(num(site.sold, 0))) + 1;
    bump(model, "goods", -amount);
    bump(model, "sold", 1);
    settleCommission(model, site, yearNow());
    pushHistory(model, site, "trade", amount + " " + good.label + " sold for " + value + " gold.");
    logEvent("FRONTIER GOODS SOLD · " + amount + " " + good.label.toUpperCase() + " FOR " + value + " GOLD", "#d8bd82");
    return { ok: true, site: site.id, good: good.id, amount, gold: value, message: "SOLD " + amount + " " + good.label.toUpperCase() + " · +" + value + "G" };
}

export function runBiomeFrontierAction(siteId, actionId) {
    const action = String(actionId || "");
    if (action === "survey") return surveyBiomeFrontier(siteId, false);
    if (action === "deepSurvey") return surveyBiomeFrontier(siteId, true);
    if (action === "conserve") return conserveBiomeFrontier(siteId);
    if (action === "restore") return restoreBiomeFrontier(siteId);
    if (action === "revive") return restoreBiomeFrontier(siteId);
    if (action === "harvest") return harvestBiomeFrontier(siteId);
    if (action === "stabilise") return stabiliseBiomeFrontier(siteId);
    if (action === "signature") return advanceBiomeFrontierSignature(siteId);
    if (action === "rewrite") return rewriteBiomeFrontierForm(siteId);
    if (action === "revert") return revertBiomeFrontierForm(siteId);
    if (action === "reconstruct") return reconstructBiomeFrontierLandscape(siteId);
    if (action === "recover") return recoverBiomeFrontierSuccession(siteId);
    return { ok: false, reason: "unknown-frontier-action" };
}

/** A named catastrophe with real, bounded consequences. Public for the soak. */
export function applyBiomeFrontierCatastrophe(siteId, kind = null, options = {}) {
    const model = ensureBiomeFrontiers();
    const site = siteById(model, siteId);
    if (!site) return { ok: false, reason: "unknown-frontier-site" };
    if (site.phase === "vanished") return { ok: false, reason: "already-vanished" };
    const def = definitionFor(site);
    const event = def.catastrophes.find(entry => entry.id === kind) || def.catastrophes[0];
    const year = Math.max(1, Math.floor(num(options.year, yearNow())));
    const severity = round(clamp(num(options.severity, 0.55 + unit(model.seed, hashString(site.id), year, 0x534556) * 0.4), 0.1, 1), 2);
    const before = site.condition;
    site.condition = round(clamp(site.condition - (6 + severity * 12), 0, 100), 1);
    site.extent = round(clamp(site.extent - (2 + severity * 3), 0, 100), 1);
    const hazard = site.hazards[0];
    if (hazard) {
        hazard.memory += 1;
        hazard.severity = severity;
        hazard.year = year;
    }
    const identity = identityFor(site);
    const successor = identity?.catastrophes?.[severity >= 0.68 ? 1 : 0] || identity?.catastrophes?.[0] || null;
    const vanished = site.condition < BIOME_FRONTIER_VANISH_CONDITION;
    if (vanished) {
        site.condition = 0;
        site.phase = "vanished";
        site.vanishedYear = year;
        site.species.forEach(row => { row.cover = 0; row.status = "vanished"; });
        site.specialists.forEach(row => { row.status = "vanished"; });
        site.goods.forEach(row => { row.stock = 0; });
        if (site.identity) site.identity.succession = successor ? { id: successor.id, year, severity } : null;
        site.magic = round(clamp(site.magic - 10, 0, 100), 1);
        bump(model, "vanished", 1);
        if (state.morale != null) state.morale = clamp(num(state.morale, 50) - 1, 0, 100);
        adjustBiome(site, { vegetation: -0.03, erosion: 0.015 });
    } else {
        adjustBiome(site, { vegetation: -0.012 * severity, erosion: 0.008 * severity });
    }
    bump(model, "catastrophes", 1);
    if (successor && site.identity) {
        site.identity.succession = { id: successor.id, year, severity };
        const effect = successor.effect || {};
        if (effect.condition) site.condition = round(clamp(site.condition + effect.condition * 0.5, 0, 100), 1);
        if (effect.corruption) site.corruption = round(clamp(site.corruption + effect.corruption, 0, 100), 1);
        if (effect.water) adjustBiome(site, { water: effect.water });
        if (effect.vegetation) adjustBiome(site, { vegetation: effect.vegetation });
        if (effect.erosion) adjustBiome(site, { erosion: effect.erosion });
        bump(model, "successions", 1);
    }
    settleJournal(model, site);
    const message = (event?.label || "Ecological catastrophe") + " struck " + site.name + " at severity " + Math.round(severity * 100)
        + "% · condition " + Math.round(before) + " → " + Math.round(site.condition) + (vanished ? " · the site is gone" : "");
    pushHistory(model, site, "catastrophe", message);
    logEvent("FRONTIER CATASTROPHE · " + site.name.toUpperCase() + " · " + (event?.label || "COLLAPSE").toUpperCase(), "#d99a6c");
    return {
        ok: true, site: site.id, kind: event?.id || "catastrophe", year, severity,
        before, condition: site.condition, vanished, text: message,
    };
}

function transfigureSite(model, site, year) {
    const def = definitionFor(site);
    if (!def?.magicShift) return false;
    site.aspect = "transfigured";
    site.aspectSince = year;
    site.transfiguredYear = year;
    const identity = identityFor(site);
    if (identity && site.identity && site.identity.form === 0) {
        site.identity.form = Math.min(1, identity.forms.length);
        site.identity.formSince = year;
    }
    site.magic = round(clamp(site.magic + 8, 0, 100), 1);
    bump(model, "transfigured", 1);
    pushHistory(model, site, "magic", def.magicShift.label + ": " + def.magicShift.detail);
    logEvent("THE FRONTIER TURNS · " + site.name.toUpperCase() + " · " + def.magicShift.label.toUpperCase(), "#c9a6e6");
    return true;
}

function applyIdentityEffect(model, site, effect = {}) {
    if (effect.condition) site.condition = round(clamp(num(site.condition, 0) + effect.condition, 0, 100), 1);
    if (effect.magic) site.magic = round(clamp(num(site.magic, 0) + effect.magic, 0, 100), 1);
    if (effect.corruption) site.corruption = round(clamp(num(site.corruption, 0) + effect.corruption, 0, 100), 1);
    for (const resource of ["gold", "food", "wood", "stone"]) {
        if (effect[resource]) addResource(resource, effect[resource]);
    }
    if (effect.vegetation || effect.water || effect.erosion) {
        adjustBiome(site, {
            vegetation: effect.vegetation || 0,
            water: effect.water || 0,
            erosion: effect.erosion || 0,
        });
    }
}

// Identity work is settled once a year with the ordinary frontier pass. It is
// a bounded loop over fifteen sites and a handful of rows, never a per-tile or
// per-frame scan. Climate successors lag the shared analogue signal by design;
// a form or succession is a visible state, not a second map.
function advanceIdentityYear(model, site, year) {
    const identity = identityFor(site);
    const row = site.identity;
    if (!identity || !row || site.phase === "vanished") return 0;
    let changed = 0;
    const analog = clamp(site.climateAnalogIndex, 0, identity.climate.length);
    while (row.climateStage < analog) {
        const successor = identity.climate[row.climateStage];
        row.climateStage += 1;
        if (successor) {
            applyIdentityEffect(model, site, successor.effect);
            pushHistory(model, site, "successor", successor.label + " became the visible climate state: " + successor.detail);
            logEvent("CLIMATE SUCCESSOR · " + successor.label.toUpperCase() + " · " + site.name.toUpperCase(), "#c7b27a");
            changed += 1;
        }
    }
    if (row.form > 0) {
        const form = identity.forms[row.form - 1];
        if (form) {
            site.condition = round(clamp(site.condition + (row.form === 1 ? 0.35 : -0.15), 0, 100), 1);
            site.magic = round(clamp(site.magic + 0.2, 0, 100), 1);
            site.corruption = round(clamp(site.corruption + (row.form === 1 ? -0.15 : 0.2), 0, 100), 1);
        }
    }
    if (row.succession) {
        site.condition = round(clamp(site.condition + 0.3, 0, 100), 1);
        site.corruption = round(clamp(site.corruption + 0.2, 0, 100), 1);
    }
    if (row.signature >= identity.signature.steps.length) {
        site.condition = round(clamp(site.condition + 0.4, 0, 100), 1);
    }
    if (site.condition >= 30) {
        const factor = 1 + row.form * 0.1 + (row.signature >= identity.signature.steps.length ? 0.15 : 0);
        for (const good of identity.goods) {
            if (good.crafted) continue;
            const amount = Math.max(1, Math.round(good.annual * (0.4 + site.condition / 100) * factor * (site.protected ? 0.85 : 1)));
            row.goods[good.id] = clamp(Math.floor(num(row.goods[good.id], 0)) + amount, 0, BIOME_FRONTIER_GOODS_CAP);
        }
    }
    const risk = clamp(0.014 + (row.signature < 2 ? 0.012 : 0) + (row.form > 0 ? 0.007 : 0)
        + (site.corruption > 50 ? 0.008 : 0) - (site.protected ? 0.006 : 0), 0.004, 0.045);
    if (site.surveyed && unit(model.seed, hashString(site.id), year, 0x49444e) < risk) {
        const disturbance = identity.disturbances[hash32(model.seed, hashString(site.id), year, 0x444953) % Math.max(1, identity.disturbances.length)];
        if (disturbance) {
            const severity = round(0.2 + unit(model.seed, hashString(site.id), year, 0x534556) * 0.6, 2);
            row.disturbances.push({ id: disturbance.id, year, severity });
            if (row.disturbances.length > BIOME_FRONTIER_IDENTITY_DISTURBANCE_LIMIT) {
                row.disturbances.splice(0, row.disturbances.length - BIOME_FRONTIER_IDENTITY_DISTURBANCE_LIMIT);
            }
            site.condition = round(clamp(site.condition - (2 + severity * 5), 0, 100), 1);
            site.extent = round(clamp(site.extent - severity * 1.2, 0, 100), 1);
            bump(model, "identityDisturbances", 1);
            pushHistory(model, site, "disturbance", disturbance.label + ": " + disturbance.effect + " · mitigate with " + disturbance.mitigation + ".");
            logEvent("SIGNATURE DISTURBANCE · " + disturbance.label.toUpperCase() + " · " + site.name.toUpperCase(), "#d99a6c");
            changed += 1;
        }
    }
    return changed;
}

function advanceBiomeFrontierYear(model, site, year) {
    const def = definitionFor(site);
    if (!def) return null;
    const warming = num(model.climate.warming, 0);
    if (site.phase === "vanished") {
        site.climatePressure = round(clamp(site.climatePressure + 0.2, 0, 100), 1);
        return { vanished: true, changed: false };
    }
    const beforePhase = site.phase;
    const beforeAspect = site.aspect;
    const jitter = (unit(model.seed, hashString(site.id), year, 0x4a4954) - 0.5) * 2.4;
    // The frontier catalogue reads the shared drift but deliberately damps the
    // long linear trend: a 300-year soak must show a changed world, not erase
    // every site before the player can act. The clamp is the ecological limit
    // of what these formations can express, not a second climate model.
    const effectiveWarming = clamp(warming, -0.4, 0.4);
    const stress = effectiveWarming * def.warmingStress * 2.6;
    const gain = effectiveWarming * def.warmingGain * 2.2;
    const protection = site.protected ? 2.2 : 0;
    const recovery = def.band === "polar" || def.band === "catastrophe"
        ? 0
        : clamp((55 - site.condition) * 0.05, 0, 2.2);
    const corruptionDrag = site.corruption / 45;
    const aspectDrag = site.aspect === "transfigured" ? 0.6 : site.aspect === "blighted" ? 1.1 : 0;
    site.condition = round(clamp(site.condition + gain - stress + protection + recovery - corruptionDrag - aspectDrag + jitter + (site.charter ? 0.55 : 0), 0, 100), 1);
    site.extent = round(clamp(site.extent + (site.condition - 55) * 0.035 + (site.protected ? 0.2 : 0), 0, 100), 1);
    site.ageYears = Math.max(0, site.ageYears + 1);
    site.climatePressure = round(clamp(site.climatePressure + Math.max(0, effectiveWarming) * 5 + (def.warmingStress - 0.5) * 0.8, 0, 100), 1);
    if (site.climatePressure >= 52 && site.climateAnalogIndex < def.climateAnalog.length - 1
        && (!site.climateShiftYear || year - site.climateShiftYear >= 6)) {
        site.climateAnalogIndex += 1;
        site.climateShiftYear = year;
        bump(model, "climateShifts", 1);
        pushHistory(model, site, "climate", site.name + " crossed toward " + def.climateAnalog[site.climateAnalogIndex] + ".");
    }
    // Magic: an annual event can transfigure a natural site, and a recent
    // stabilisation keeps the residue low for a few years.
    if (def.magicBase > 0.15 || site.aspect !== "natural") {
        const stabilisedRecently = site.lastStabiliseYear > 0 && year - site.lastStabiliseYear <= 3;
        const magicRoll = unit(model.seed, hashString(site.id), year, 0x4d4147);
        if (!stabilisedRecently && magicRoll < 0.025 + def.magicBase * 0.03) {
            site.magic = round(clamp(site.magic + 14 + unit(model.seed, hashString(site.id), year, 0x4d4148) * 12, 0, 100), 1);
            bump(model, "magicEvents", 1);
            pushHistory(model, site, "magic", "A surge raised wild magic in " + site.name + " to " + Math.round(site.magic) + ".");
            if (site.magic >= 62 && site.aspect === "natural" && def.magicShift) transfigureSite(model, site, year);
        } else {
            site.magic = round(clamp(site.magic - (stabilisedRecently ? 3.5 : 1.2), 0, 100), 1);
        }
    }
    // Curse and corruption: a conserved site holds the boundary, an open site
    // lets it write further into the soil and the rare community.
    if (def.curseBase > 0 || site.aspect === "blighted") {
        site.corruption = round(clamp(site.corruption + (site.protected ? -3.2 : 1.8) + (site.aspect === "blighted" ? 1.2 : 0), 0, 100), 1);
        if (site.corruption >= 60 && site.aspect !== "blighted") {
            site.aspect = "blighted";
            site.aspectSince = year;
            pushHistory(model, site, "corruption", "The blight took the boundary of " + site.name + ".");
        }
        if (site.corruption > 45) site.condition = round(clamp(site.condition - 1.5, 0, 100), 1);
    } else if (site.corruption > 0) {
        site.corruption = round(clamp(site.corruption - 1, 0, 100), 1);
    }
    // One named catastrophe at most per site-year, deterministic from the seed.
    const risk = clamp(def.catastropheRisk * 0.35 + Math.max(0, warming) * 0.005
        + (site.condition < 35 ? 0.01 : 0) - (site.protected ? 0.02 : 0), 0.003, 0.06);
    let catastrophe = null;
    if (unit(model.seed, hashString(site.id), year, 0x434154) < risk) {
        catastrophe = applyBiomeFrontierCatastrophe(site.id, null, { year });
    }
    // Rare community: specialists vanish first when the site thins and return
    // only when the habitat is genuinely restored.
    if (!catastrophe?.vanished) {
        if (site.condition < 30) {
            const lost = site.specialists.find(row => row.status === "living");
            if (lost) {
                lost.status = "vanished";
                pushHistory(model, site, "specialist", lost.label + " vanished from " + site.name + ".");
            }
        } else if (site.condition >= 65) {
            const back = site.specialists.find(row => row.status === "vanished");
            if (back) {
                back.status = "living";
                pushHistory(model, site, "specialist", back.label + " returned to " + site.name + ".");
            }
        }
    }
    // Annual good: the site produces only while it is alive, and a conserved
    // site gives up a little less to the harvest economy.
    if (site.condition >= 30 && site.phase !== "vanished") {
        for (const good of site.goods) {
            const amount = Math.max(1, Math.round(good.annual * (0.4 + site.condition / 100) * (site.protected ? 0.8 : 1) * (site.charter ? 1.08 : 1)));
            good.stock = clamp(good.stock + amount, 0, BIOME_FRONTIER_GOODS_CAP);
        }
    }
    const identityChanged = advanceIdentityYear(model, site, year);
    if (def.band === "historic" && year % 12 === 0) {
        const nextLayer = def.relics.find(layer => !site.layers.includes(layer));
        if (nextLayer) {
            site.layers.push(nextLayer);
            pushHistory(model, site, "layer", "A new relict layer was read in " + site.name + ": " + nextLayer + ".");
        }
    }
    site.history = site.history.slice(-BIOME_FRONTIER_SITE_HISTORY_LIMIT);
    site.phase = biomeFrontierPhaseFor(site.condition).id;
    if (site.phase === "vanished" && !catastrophe?.vanished) {
        site.vanishedYear = year;
        site.species.forEach(row => { row.cover = 0; row.status = "vanished"; });
        site.goods.forEach(row => { row.stock = 0; });
        bump(model, "vanished", 1);
        pushHistory(model, site, "vanish", site.name + " crossed the threshold and vanished from the atlas.");
    } else if (site.phase !== beforePhase && !catastrophe?.vanished) {
        pushHistory(model, site, "phase", site.name + " moved from " + beforePhase + " to " + site.phase + ".");
    }
    settleCycles(model, site, year);
    settleJournal(model, site);
    ensureCommission(model, site, year);
    settleCommission(model, site, year);
    return {
        vanished: site.phase === "vanished",
        changed: site.phase !== beforePhase || site.aspect !== beforeAspect || Boolean(catastrophe) || identityChanged > 0,
        catastrophe: Boolean(catastrophe),
        condition: site.condition,
    };
}

export function updateBiomeFrontiers() {
    const model = ensureBiomeFrontiers();
    const year = yearNow();
    if (model.lastUpdateYear >= year) return { updated: false, reason: "already-settled", year };
    model.lastUpdateYear = year;
    model.lastYear = year;
    const drift = getClimateDrift();
    model.climate.drift = drift;
    model.climate.warming = round(clamp(drift / 20 + Math.max(0, year - 1) * 0.002, -1, 1), 3);
    let vanished = 0;
    let catastrophes = 0;
    let changed = 0;
    for (const site of model.sites) {
        const result = advanceBiomeFrontierYear(model, site, year);
        if (result?.vanished) vanished += 1;
        if (result?.catastrophe) catastrophes += 1;
        if (result?.changed) changed += 1;
    }
    model.stats.surveyed = model.sites.filter(site => site.surveyed).length;
    model.stats.conserved = model.sites.filter(site => site.protected).length;
    model.stats.goods = model.sites.reduce((sum, site) => sum + site.goods.reduce((inner, good) => inner + good.stock, 0), 0);
    if (vanished || catastrophes) {
        logEvent("BIOME FRONTIERS · " + catastrophes + " CATASTROPHE(S) · " + vanished + " SITE(S) LOST", "#d99a6c");
    }
    return {
        updated: true,
        year,
        sites: model.sites.length,
        changed,
        catastrophes,
        vanished: model.sites.filter(site => site.phase === "vanished").length,
        surveyed: model.stats.surveyed,
        conserved: model.stats.conserved,
        condition: round(model.sites.reduce((sum, site) => sum + site.condition, 0) / Math.max(1, model.sites.length), 1),
    };
}

export function serializeBiomeFrontierState() {
    const model = ensureBiomeFrontiers();
    const snapshot = {
        version: BIOME_FRONTIER_VERSION,
        seed: model.seed,
        lastYear: model.lastYear,
        lastUpdateYear: model.lastUpdateYear,
        revision: model.revision,
        climate: { ...model.climate },
        sites: model.sites.map(site => ({
            ...site,
            layers: [...site.layers],
            species: site.species.map(row => ({ ...row })),
            specialists: site.specialists.map(row => ({ ...row })),
            hazards: site.hazards.map(row => ({ ...row })),
            goods: site.goods.map(row => ({ ...row })),
            identity: site.identity ? {
                ...site.identity,
                goods: { ...site.identity.goods },
                relics: [...site.identity.relics],
                disturbances: site.identity.disturbances.map(row => ({ ...row })),
                succession: site.identity.succession ? { ...site.identity.succession } : null,
                fieldwork: site.identity.fieldwork ? {
                    ...site.identity.fieldwork,
                    notes: [...site.identity.fieldwork.notes],
                    orders: Object.fromEntries(Object.entries(site.identity.fieldwork.orders || {}).map(([id, row]) => [id, { ...row }])),
                } : null,
            } : null,
            commission: site.commission ? { ...site.commission, baseline: { ...site.commission.baseline } } : null,
            history: site.history.map(row => ({ ...row })),
        })),
        history: model.history.map(row => ({ ...row })),
        stats: { ...model.stats },
    };
    return normalizeModel(snapshot);
}

export function validateBiomeFrontierSnapshot(snapshot) {
    if (snapshot === undefined || snapshot === null) return true;
    if (!snapshot || typeof snapshot !== "object" || Array.isArray(snapshot)) throw new Error("Save data contains an invalid biome-frontier ledger.");
    if (Number(snapshot.version) !== BIOME_FRONTIER_VERSION) throw new Error("Save data contains an unsupported biome-frontier version.");
    if (!Array.isArray(snapshot.sites) || snapshot.sites.length > BIOME_FRONTIER_SITE_LIMIT) throw new Error("Save data contains too many frontier sites.");
    if (Number(snapshot.seed) <= 0) throw new Error("Save data contains an invalid biome-frontier seed.");
    const seen = new Set();
    for (const site of snapshot.sites) {
        if (!site || typeof site !== "object" || !BIOME_FRONTIER_BY_ID[site.family]) throw new Error("Save data contains an invalid frontier family.");
        if (seen.has(site.family)) throw new Error("Save data contains a duplicate frontier family.");
        seen.add(site.family);
        for (const key of ["condition", "extent", "magic", "corruption", "climatePressure"]) {
            const value = Number(site[key]);
            if (!Number.isFinite(value) || value < 0 || value > 100) throw new Error("Save data contains an out-of-range frontier " + key + ".");
        }
        if (!Array.isArray(site.species) || site.species.length > BIOME_FRONTIER_SPECIES_LIMIT) throw new Error("Save data contains too many frontier species.");
        if (!Array.isArray(site.specialists) || site.specialists.length > BIOME_FRONTIER_SPECIALIST_LIMIT) throw new Error("Save data contains too many frontier specialists.");
        if (!Array.isArray(site.hazards) || site.hazards.length > BIOME_FRONTIER_HAZARD_LIMIT) throw new Error("Save data contains too many frontier hazards.");
        if (!Array.isArray(site.goods) || site.goods.length > BIOME_FRONTIER_GOOD_LIMIT) throw new Error("Save data contains too many frontier goods.");
        if (site.layers !== undefined && (!Array.isArray(site.layers) || site.layers.length > BIOME_FRONTIER_BY_ID[site.family].relics.length)) {
            throw new Error("Save data contains too many frontier relict layers.");
        }
        if (site.cycles !== undefined && (!site.cycles || typeof site.cycles !== "object" || Array.isArray(site.cycles))) {
            throw new Error("Save data contains an invalid frontier cycle ledger.");
        }
        if (site.cycles && Object.keys(site.cycles).length > BIOME_FRONTIER_CYCLE_LIMIT) {
            throw new Error("Save data contains too many frontier cycles.");
        }
        for (const cycle of Object.values(site.cycles || {})) {
            if (!cycle || typeof cycle !== "object" || Array.isArray(cycle)) throw new Error("Save data contains an invalid frontier cycle.");
            if (!Number.isFinite(Number(cycle.phase)) || Number(cycle.phase) < 0 || Number(cycle.phase) >= 4) throw new Error("Save data contains an out-of-range frontier cycle phase.");
        }
        const journalIds = new Set(BIOME_FRONTIER_BY_ID[site.family].journal.map(entry => entry.id));
        if (site.journal !== undefined && (!Array.isArray(site.journal) || site.journal.length > BIOME_FRONTIER_BY_ID[site.family].journal.length
            || site.journal.some(id => !journalIds.has(String(id))))) {
            throw new Error("Save data contains an invalid frontier field journal.");
        }
        if (site.sold !== undefined && (!Number.isFinite(Number(site.sold)) || Number(site.sold) < 0)) throw new Error("Save data contains an invalid frontier sold counter.");
        if (site.commissions !== undefined && (!Number.isFinite(Number(site.commissions)) || Number(site.commissions) < 0)) throw new Error("Save data contains an invalid frontier commission counter.");
        if (site.identity !== undefined && site.identity !== null) {
            if (typeof site.identity !== "object" || Array.isArray(site.identity)) throw new Error("Save data contains an invalid frontier identity ledger.");
            const identity = BIOME_FRONTIER_IDENTITIES[site.family];
            if (!identity) throw new Error("Save data contains a frontier identity without a catalogue entry.");
            const row = site.identity;
            for (const [key, max] of [["signature", identity.signature.steps.length], ["form", identity.forms.length], ["climateStage", identity.climate.length], ["heritage", identity.works.length]]) {
                const value = Number(row[key]);
                if (!Number.isFinite(value) || value < 0 || value > max) throw new Error("Save data contains an out-of-range frontier identity " + key + ".");
            }
            if (row.goods !== undefined) {
                if (!row.goods || typeof row.goods !== "object" || Array.isArray(row.goods)) throw new Error("Save data contains an invalid frontier identity goods ledger.");
                const ids = new Set(identity.goods.map(entry => entry.id));
                for (const [id, value] of Object.entries(row.goods)) {
                    if (!ids.has(id)) throw new Error("Save data contains an unknown frontier identity good.");
                    if (!Number.isFinite(Number(value)) || Number(value) < 0 || Number(value) > BIOME_FRONTIER_GOODS_CAP) throw new Error("Save data contains an out-of-range frontier identity good stock.");
                }
            }
            if (row.relics !== undefined) {
                if (!Array.isArray(row.relics) || row.relics.length > identity.relics.length
                    || row.relics.some(label => !identity.relics.includes(String(label)))) throw new Error("Save data contains an invalid frontier identity relic layer.");
            }
            if (row.disturbances !== undefined) {
                if (!Array.isArray(row.disturbances) || row.disturbances.length > BIOME_FRONTIER_IDENTITY_DISTURBANCE_LIMIT) throw new Error("Save data contains too many frontier identity disturbances.");
                const ids = new Set(identity.disturbances.map(entry => entry.id));
                if (row.disturbances.some(entry => !entry || typeof entry !== "object" || !ids.has(String(entry.id)))) throw new Error("Save data contains an invalid frontier identity disturbance.");
            }
            if (row.succession !== undefined && row.succession !== null) {
                if (typeof row.succession !== "object" || Array.isArray(row.succession)
                    || !identity.catastrophes.some(entry => entry.id === String(row.succession.id))) throw new Error("Save data contains an invalid frontier succession.");
            }
            const fieldworkData = BIOME_FRONTIER_BY_ID[site.family].fieldwork;
            if (row.fieldwork !== undefined && row.fieldwork !== null) {
                const fieldwork = row.fieldwork;
                if (typeof fieldwork !== "object" || Array.isArray(fieldwork)) throw new Error("Save data contains an invalid frontier fieldwork ledger.");
                const noteIds = new Set((fieldworkData?.notes || []).map(entry => entry.id));
                if (fieldwork.notes !== undefined) {
                    if (!Array.isArray(fieldwork.notes) || fieldwork.notes.length > BIOME_FRONTIER_FIELDWORK_NOTE_LIMIT
                        || fieldwork.notes.some(id => !noteIds.has(String(id))) || new Set(fieldwork.notes.map(String)).size !== fieldwork.notes.length) {
                        throw new Error("Save data contains an invalid frontier field-note chain.");
                    }
                }
                if (fieldwork.orders !== undefined) {
                    if (!fieldwork.orders || typeof fieldwork.orders !== "object" || Array.isArray(fieldwork.orders)) throw new Error("Save data contains an invalid frontier order ledger.");
                    for (const [id, orderRow] of Object.entries(fieldwork.orders)) {
                        const order = (fieldworkData?.orders || []).find(entry => entry.id === id);
                        if (!order || !orderRow || typeof orderRow !== "object" || Array.isArray(orderRow)) throw new Error("Save data contains an invalid frontier field order.");
                        const stage = Number(orderRow.stage);
                        if (!Number.isFinite(stage) || stage < 0 || stage > order.steps.length) throw new Error("Save data contains an out-of-range frontier field-order step.");
                    }
                }
                for (const key of ["lastNoteYear", "lastOrderYear"]) {
                    if (fieldwork[key] !== undefined && (!Number.isFinite(Number(fieldwork[key])) || Number(fieldwork[key]) < 0)) throw new Error("Save data contains an invalid frontier fieldwork year.");
                }
            }
        }
        if (site.commission !== undefined && site.commission !== null) {
            if (typeof site.commission !== "object" || Array.isArray(site.commission)) throw new Error("Save data contains an invalid frontier commission.");
            const commission = BIOME_FRONTIER_BY_ID[site.family].commissions.find(entry => entry.id === site.commission.id);
            if (!commission) throw new Error("Save data contains an unknown frontier commission.");
            if (!Number.isFinite(Number(site.commission.period)) || Number(site.commission.period) < 0) throw new Error("Save data contains an invalid frontier commission period.");
            if (!site.commission.baseline || typeof site.commission.baseline !== "object" || Array.isArray(site.commission.baseline)) throw new Error("Save data contains an invalid frontier commission baseline.");
        }
        if (!Array.isArray(site.history) || site.history.length > BIOME_FRONTIER_SITE_HISTORY_LIMIT) throw new Error("Save data contains too much frontier site history.");
    }
    return true;
}

export function restoreBiomeFrontierState(snapshot) {
    if (snapshot === undefined || snapshot === null) {
        state.biomeFrontiers = null;
        return null;
    }
    validateBiomeFrontierSnapshot(snapshot);
    const model = normalizeModel(snapshot);
    if (!model) throw new Error("Save data contains an invalid biome-frontier ledger.");
    state.biomeFrontiers = model;
    return state.biomeFrontiers;
}

export function biomeFrontierGuardrails() {
    return BIOME_FRONTIER_GUARDRAILS.slice();
}

export const __internals = Object.freeze({
    hash32, unit, linkedAtlasRegion, createBiomeFrontierSite,
    normalizeModel, advanceBiomeFrontierYear, transfigureSite, costLabel,
    cycleTotals, fieldworkSummary, fieldworkNoteStatus, fieldworkOrderStatus,
});
