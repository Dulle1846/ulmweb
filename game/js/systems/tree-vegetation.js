// 1.3 — Persistent felling, stumps and planted saplings.
//
// The stand itself stays a pure deterministic function of the site. This ledger
// records only the player's own marks on a tile: which tree was felled and when,
// which saplings were planted. It is deliberately small (bounded tile map,
// bounded per-tile lists) and additive on old saves. Felling removes the same
// `forestStock` the lumber yard, renderer and survey already share, so there is
// no second forest economy. The stump list is what the renderer draws and what
// the 1.3 survey ages in years.
import { state } from "../core/state.js";
import { addLog } from "../core/event-log.js";
import { addResource } from "./resources.js";
import { getResourceNodeAt, harvestForest } from "./resource-geography.js";
import { FOREST_GOODS, FOREST_SPECIES } from "../world/forest-ecology.js";
import {
    TREE_ESTABLISHED_LIMIT, TREE_FELLED_PER_TILE_LIMIT, TREE_HEDGE_COST, TREE_HEDGE_LIFE_YEARS,
    TREE_HEDGE_TEND_COST, TREE_MEDICINAL_GOODS, TREE_PLANTED_PER_TILE_LIMIT,
    TREE_SAPLING_GROWTH_YEARS, TREE_SOIL_EFFECT_LIMIT, TREE_STUMP_LIFE_YEARS,
    TREE_VEGETATION_REQUIREMENTS, TREE_VEGETATION_TILE_LIMIT,
    TREE_VEGETATION_VERSION, createTreeVegetationBuild, finishTreeVegetation,
    hedgeStateFor, prepareTreeVegetationBase, prepareTreeVegetationGoods,
    prepareTreeVegetationUnderstory, treeSaplingGrowthFor, treeSiteFitFor,
    treeTraitsFor, treeVegetationAt,
} from "../world/tree-vegetation.js";
import { FOREST_REFOREST_RATIO, buildNearestForestFirebreak, forestStewardshipAt, reforestNearestForestTile } from "./forest-succession.js";
import { addForestGatheringStock, convertForestMedicine, gatherForestProducts } from "./forest-gathering.js";

export const TREE_FELL_MIN_STOCK = 8;
export const TREE_PLANT_COST = Object.freeze({ gold: 8, food: 5 });
export const TREE_HISTORY_LIMIT = 24;
export const GROVE_SPECIMEN_LIMIT = 36;
export const TREE_STUMP_CLEAR_WOOD = 2;
export const TREE_HEDGE_SPECIES = Object.freeze(['hazel', 'willow', 'rowan']);
export const TREE_MEDICINE_BATCH = 3;

const clamp = (value, min, max) => Math.max(min, Math.min(max, Number.isFinite(Number(value)) ? Number(value) : min));
const number = (value, fallback = 0) => Number.isFinite(Number(value)) ? Number(value) : fallback;
const round = (value, digits = 2) => Math.round((Number(value) || 0) * 10 ** digits) / 10 ** digits;
const clamp01 = value => clamp(value, 0, 1);

function tileKey(x, y) {
    return Math.floor(number(x)) + ":" + Math.floor(number(y));
}

function validKey(key) {
    return /^-?\d+:-?\d+$/.test(String(key));
}

function emptyModel(seed = 1) {
    return {
        version: TREE_VEGETATION_VERSION,
        seed: Math.max(1, Math.floor(number(seed, 1))),
        year: Math.max(1, Math.floor(number(state.year, 1))),
        felled: 0,
        planted: 0,
        grown: 0,
        prunedStumps: 0,
        lastActionYear: 0,
        revision: 0,
        tiles: {},
        specimens: [],
        history: [],
        lastResult: null,
    };
}

function validModel(model) {
    return Boolean(model && model.version === TREE_VEGETATION_VERSION
        && model.tiles && typeof model.tiles === "object" && !Array.isArray(model.tiles));
}

export function ensureTreeVegetation() {
    if (validModel(state.treeVegetation)) return state.treeVegetation;
    state.treeVegetation = emptyModel(state.worldSeed);
    return state.treeVegetation;
}

export function resetTreeVegetation() {
    state.treeVegetation = null;
}

function specimenString(value, length = 48) {
    return String(value ?? "").replace(/[\u0000-\u001f\u007f]/g, "").trim().slice(0, length);
}

function validSpecimenSeed(value) {
    const seed = Math.floor(number(value));
    return Number.isFinite(seed) && seed > 0 ? Math.min(0xffffffff, seed) : 0;
}

/**
 * A planted cutting is also a named individual. The grove ledger stays next to
 * the tree register so it is saved, bounded and additively restored with the
 * same model old saves already use. It never changes forest stock; planting
 * itself still goes through plantTreesAt().
 */
export function recordGroveSpecimen(options = {}) {
    const seed = validSpecimenSeed(options.seed);
    if (!seed) return { ok: false, reason: "invalid seed", count: 0 };
    const x = Math.floor(number(options.x, NaN));
    const y = Math.floor(number(options.y, NaN));
    if (!Number.isFinite(x) || !Number.isFinite(y) || x < 0 || y < 0) {
        return { ok: false, reason: "invalid location", count: 0 };
    }
    const species = FOREST_SPECIES[options.species] ? String(options.species) : "oak";
    const code = specimenString(options.code, 24).toUpperCase();
    const name = specimenString(options.name, 72) || (FOREST_SPECIES[species]?.label || "Grove tree");
    const model = ensureTreeVegetation();
    if (!Array.isArray(model.specimens)) model.specimens = [];
    const existing = model.specimens.find(entry => entry.seed === seed && entry.species === species
        && Number(entry.x) === x && Number(entry.y) === y);
    if (existing) return { ok: true, specimen: existing, count: model.specimens.length, duplicate: true, trimmed: false };
    let trimmed = false;
    if (model.specimens.length >= GROVE_SPECIMEN_LIMIT) {
        model.specimens.shift();
        trimmed = true;
    }
    const entry = {
        seed,
        code: code || `${seed}`,
        name,
        species,
        speciesLabel: FOREST_SPECIES[species]?.label || species,
        form: specimenString(options.form, 20) || "natural",
        silhouetteId: specimenString(options.silhouetteId, 40) || "auto",
        sourceId: specimenString(options.sourceId, 40),
        x,
        y,
        plantedYear: Math.max(1, Math.floor(number(state.year, 1))),
        plantedDay: Math.max(0, Math.floor(number(state.dayOfYear))),
        health: 1,
    };
    model.specimens.push(entry);
    model.revision = Math.max(0, Math.floor(number(model.revision))) + 1;
    return { ok: true, specimen: entry, count: model.specimens.length, duplicate: false, trimmed };
}

export function groveSpecimens() {
    const model = state.treeVegetation;
    if (!validModel(model) || !Array.isArray(model.specimens)) return [];
    const year = Math.max(1, Math.floor(number(state.year, 1)));
    return model.specimens.slice(-GROVE_SPECIMEN_LIMIT).reverse().map(entry => {
        const plantedYear = Math.max(1, Math.floor(number(entry.plantedYear, year)));
        return {
            ...entry,
            ageYears: Math.max(6, Math.min(620, year - plantedYear + 6)),
            speciesLabel: FOREST_SPECIES[entry.species]?.label || entry.speciesLabel || entry.species,
        };
    });
}

export function treeVegetationRecordAt(x, y) {
    const model = state.treeVegetation;
    if (!validModel(model)) return null;
    return model.tiles[tileKey(x, y)] || null;
}

function recordFor(model, x, y) {
    const key = tileKey(x, y);
    let record = model.tiles[key];
    if (!record) {
        if (Object.keys(model.tiles).length >= TREE_VEGETATION_TILE_LIMIT) return null;
        record = { felled: [], planted: [], established: [], soil: { humus: 0, compaction: 0 }, hedge: null };
        model.tiles[key] = record;
    }
    return record;
}

function trimTiles(model) {
    const keys = Object.keys(model.tiles);
    if (keys.length <= TREE_VEGETATION_TILE_LIMIT) return;
    // Oldest marks are trimmed first; an empty record is dropped entirely.
    const ordered = keys.map(key => {
        const record = model.tiles[key];
        const latest = Math.max(
            ...(Array.isArray(record.felled) ? record.felled.map(entry => number(entry.year)) : [0]),
            ...(Array.isArray(record.planted) ? record.planted.map(entry => number(entry.year)) : [0]),
            ...(Array.isArray(record.established) ? record.established.map(entry => number(entry.year)) : [0]),
            number(record.hedge?.year),
        );
        return { key, latest };
    }).sort((a, b) => a.latest - b.latest);
    for (let index = 0; keys.length - index > TREE_VEGETATION_TILE_LIMIT; index++) {
        delete model.tiles[ordered[index].key];
    }
}

function bumpVisual() {
    state.forestVisualRevision = (Number(state.forestVisualRevision) || 0) + 1;
    // A felled stump is a real change to the baked forest decoration. The
    // detail cache is otherwise rebuilt on a year or day bucket, so one player
    // action asks for exactly one fresh viewport instead of waiting a season.
    state.terrainCacheRevision = (Number(state.terrainCacheRevision) || 0) + 1;
}

// Local soil pressure is the bridge between the 1.3 actions and the soil grade
// the parcel reports. It is deliberately bounded, local and additive on old
// saves; it never becomes a second map-wide soil simulation.
function adjustSoil(record, humus = 0, compaction = 0) {
    if (!record) return null;
    const row = record.soil && typeof record.soil === "object" ? record.soil : (record.soil = { humus: 0, compaction: 0 });
    row.humus = round(clamp(number(row.humus) + humus, -TREE_SOIL_EFFECT_LIMIT.humus, TREE_SOIL_EFFECT_LIMIT.humus), 3);
    row.compaction = round(clamp(number(row.compaction) + compaction, -TREE_SOIL_EFFECT_LIMIT.compaction, TREE_SOIL_EFFECT_LIMIT.compaction), 3);
    return row;
}

function rememberResult(result) {
    const model = ensureTreeVegetation();
    model.lastResult = result;
    model.revision = Math.max(0, Math.floor(number(model.revision))) + 1;
}

function firebreakStatus(x, y) {
    const status = forestStewardshipAt(x, y);
    const day = Math.max(0, Math.floor(number(state.forestSuccession?.day)));
    const left = Math.max(0, Math.floor(number(status.firebreakUntil) - day));
    return { active: Boolean(status.firebreak && left > 0), daysLeft: left, until: status.firebreakUntil };
}

function tileContext(x, y, node) {
    const climate = state.worldOptions?.climate || "temperate";
    return {
        seed: Number(state.worldSeed) || 1,
        climate,
        dayOfYear: number(state.dayOfYear, 150),
        year: number(state.year, 1),
        stockRatio: node?.forestCapacity ? number(node.forestStock) / Math.max(1, number(node.forestCapacity)) : 1,
        stand: node?.forestStand || null,
        succession: node?.forestSuccession || null,
        drainage: number(node?.forestDrainage),
        records: null,
    };
}

// The renderer asks only these two O(1) questions per visible forest tile.
export function treeVegetationStumpsAt(x, y) {
    const record = treeVegetationRecordAt(x, y);
    if (!record || !Array.isArray(record.felled)) return 0;
    const year = Math.max(1, Math.floor(number(state.year, 1)));
    return record.felled.filter(entry => year - number(entry.year, year) <= TREE_STUMP_LIFE_YEARS).length;
}

export function treeVegetationSaplingsAt(x, y) {
    const record = treeVegetationRecordAt(x, y);
    if (!record || !Array.isArray(record.planted)) return 0;
    return record.planted.filter(entry => number(entry.growth) < TREE_SAPLING_GROWTH_YEARS).length;
}

/** O(1) hedge mark for the map; the panel uses the full parcel reading. */
export function treeVegetationHedgeAt(x, y) {
    const record = treeVegetationRecordAt(x, y);
    const hedge = hedgeStateFor(record, state.year);
    return hedge && (hedge.active || hedge.dead) ? hedge : null;
}

export function treeVegetationParcelAt(x, y, options = {}) {
    const node = options.node || getResourceNodeAt(Math.floor(x), Math.floor(y));
    const context = tileContext(x, y, node);
    if (options.records === false) context.records = null;
    else context.records = treeVegetationRecordAt(x, y);
    const parcel = treeVegetationAt(Math.floor(x), Math.floor(y), context);
    const firebreak = firebreakStatus(x, y);
    return {
        ...parcel,
        node,
        stock: number(node?.forestStock),
        capacity: number(node?.forestCapacity),
        firebreak,
        record: context.records,
        actions: treeVegetationActions(x, y, node, { ...parcel, firebreak }),
    };
}

function selectFellTree(parcel, record) {
    const trees = parcel.individuals || [];
    if (!trees.length) return null;
    const living = trees.filter(tree => !tree.dead);
    const pool = (living.length ? living : trees)
        .slice()
        .sort((a, b) => number(b.heightM) - number(a.heightM))
        .slice(0, 4);
    return pool[(Number(record?.felled?.length) || 0) % pool.length];
}

function fellYield(tree) {
    if (!tree) return 0;
    const traits = tree.traits || treeTraitsFor(tree.species) || null;
    const age = tree.ageClass === "old" ? 4 : tree.ageClass === "mature" ? 2 : tree.ageClass === "young" ? 0 : -1;
    const factor = number(tree.yieldFactor, number(traits?.timberYield, 1));
    return Math.max(2, Math.min(16, Math.round((5 + number(tree.heightM) / 6 + age)
        * (0.55 + factor * 0.65) * (tree.dead ? 0.45 : 1))));
}

function fellValue(tree, amount) {
    const traits = tree?.traits || treeTraitsFor(tree?.species) || null;
    if (!traits || tree.dead) return 0;
    return Math.max(0, Math.round(number(amount) * Math.max(0, number(traits.timberValue, 1) - 0.85) * 0.55));
}

export function treeFellingAvailability(x, y, node = null) {
    const point = node || getResourceNodeAt(Math.floor(x), Math.floor(y));
    const stand = point?.forestStand;
    if (!stand?.forest) return { ok: false, reason: "No tree on this tile" };
    if (!point.forestCapacity) return { ok: false, reason: "No wooded ground" };
    if (number(point.forestStock) < TREE_FELL_MIN_STOCK) {
        return { ok: false, reason: "The stand is too heavily felled" };
    }
    const record = treeVegetationRecordAt(x, y);
    if ((record?.felled?.length || 0) >= TREE_FELLED_PER_TILE_LIMIT) {
        return { ok: false, reason: "Enough stumps already stand on this tile" };
    }
    return {
        ok: true, stock: number(point.forestStock), capacity: number(point.forestCapacity),
        reason: "",
    };
}

export function fellTreeAt(x, y, options = {}) {
    const tx = Math.floor(number(x));
    const ty = Math.floor(number(y));
    const model = ensureTreeVegetation();
    const node = options.node || getResourceNodeAt(tx, ty);
    const availability = treeFellingAvailability(tx, ty, node);
    if (!availability.ok) return { ok: false, reason: availability.reason };
    const record = recordFor(model, tx, ty);
    if (!record) return { ok: false, reason: "The felling register is full" };
    const parcel = treeVegetationAt(tx, ty, { ...tileContext(tx, ty, node), records: record });
    const tree = selectFellTree(parcel, record);
    if (!tree) return { ok: false, reason: "No tree to fell on this tile" };
    const wanted = fellYield(tree);
    const taken = harvestForest(tx, ty, wanted);
    if (!taken) return { ok: false, reason: "The grove is protected or the trunk is out of reach" };
    addResource("wood", taken);
    const premium = fellValue(tree, taken);
    if (premium > 0) addResource("gold", premium);
    const entry = {
        species: tree.species,
        label: tree.label,
        ageClass: tree.ageClass,
        dead: Boolean(tree.dead),
        heightM: tree.heightM,
        crownM: tree.crownM,
        timber: tree.timber || FOREST_SPECIES[tree.species]?.wood || "timber",
        amount: taken,
        premium,
        material: tree.dead ? "deadwood" : "timber",
        yieldFactor: tree.yieldFactor || 1,
        year: Math.max(1, Math.floor(number(state.year, 1))),
        dayOfYear: Math.max(0, Math.floor(number(state.dayOfYear, 0))),
    };
    record.felled.push(entry);
    // Felling removes shade and litter but compacts the extraction track. The
    // values are small and bounded; four cuts move a rich parcel at most one
    // grade, and annual recovery can heal it again.
    adjustSoil(record, -0.012, 0.028);
    if (record.felled.length > TREE_FELLED_PER_TILE_LIMIT) {
        record.felled.splice(0, record.felled.length - TREE_FELLED_PER_TILE_LIMIT);
    }
    model.felled = Math.max(0, Math.floor(number(model.felled))) + 1;
    model.lastActionYear = entry.year;
    model.revision = Math.max(0, Math.floor(number(model.revision))) + 1;
    trimTiles(model);
    bumpVisual();
    const result = {
        ok: true, action: "fell", x: tx, y: ty, tree: entry, taken,
        stockBefore: availability.stock, stockAfter: Math.max(0, availability.stock - taken),
        stumpYear: entry.year, premium,
        message: entry.label + (tree.dead ? " (deadwood)" : "") + " felled · +" + taken + " timber"
            + (premium > 0 ? " · +" + premium + " Gold timber" : "") + " · stump remains",
    };
    model.lastResult = result;
    model.history.push({
        action: "fell", year: entry.year, dayOfYear: entry.dayOfYear, x: tx, y: ty,
        species: entry.species, label: entry.label, ageClass: entry.ageClass, amount: taken,
        stockBefore: result.stockBefore, stockAfter: result.stockAfter,
    });
    if (model.history.length > TREE_HISTORY_LIMIT) model.history.splice(0, model.history.length - TREE_HISTORY_LIMIT);
    addLog(entry.label.toUpperCase() + " FELLED · " + taken + " TIMBER · THE STUMP REMAINS", "#8a6f48", "nature");
    return result;
}

export function treePlantingAvailability(x, y, radius = 2) {
    const missing = ["gold", "food"].find(key => number(state.resources?.[key]) < TREE_PLANT_COST[key]);
    if (missing) return { ok: false, reason: "Missing " + TREE_PLANT_COST[missing] + " " + missing, cost: TREE_PLANT_COST };
    const limit = clamp(Math.floor(number(radius, 2)), 1, 6);
    let target = null;
    // The Grove Atelier's reforestation search walks the same Manhattan
    // radius and the same restorable-fill rule. Availability must describe
    // exactly the clearing the action can restore, or the panel offers a
    // button that refuses the work it promised.
    for (let oy = -limit; oy <= limit && !target; oy++) {
        for (let ox = -limit; ox <= limit; ox++) {
            if (Math.abs(ox) + Math.abs(oy) > limit) continue;
            const tx = Math.floor(x) + ox;
            const ty = Math.floor(y) + oy;
            const node = getResourceNodeAt(tx, ty);
            if (!node?.forestCapacity || node.forestCapacity < 20) continue;
            if (number(node.forestStock) >= number(node.forestCapacity) * FOREST_REFOREST_RATIO) continue;
            if (!node.forestStand?.forest) continue;
            target = { x: tx, y: ty, node, ox, oy };
            break;
        }
    }
    if (!target) return { ok: false, reason: "No plantable clearing in reach", cost: TREE_PLANT_COST };
    return { ok: true, target, cost: TREE_PLANT_COST, reason: "" };
}

export function plantTreesAt(x, y, options = {}) {
    const tx = Math.floor(number(x));
    const ty = Math.floor(number(y));
    const model = ensureTreeVegetation();
    const availability = treePlantingAvailability(tx, ty, options.radius ?? 2);
    if (!availability.ok) return availability;
    const result = reforestNearestForestTile(tx, ty, options.radius ?? 2);
    if (!result.ok) return result;
    const record = recordFor(model, result.x, result.y);
    if (!record) return { ok: false, reason: "The planting register is full" };
    const node = getResourceNodeAt(result.x, result.y);
    const stand = node?.forestStand;
    // The chosen species must be one of the native recommendations for this
    // exact target parcel. UI and action share the same list, so an old action
    // payload cannot plant a tropical species in a spruce stand.
    const parcel = treeVegetationAt(result.x, result.y, {
        ...tileContext(result.x, result.y, node), records: record,
    });
    const recommendations = [...(parcel.planting || []), ...(parcel.plantingForeign || [])];
    const requested = String(options.species || "");
    const choice = recommendations.find(entry => entry.id === requested) || recommendations[0];
    const species = choice?.id
        || stand?.dominantSpecies
        || stand?.species?.find(entry => FOREST_SPECIES[entry.id])?.id
        || "oak";
    const site = choice?.siteFit || treeSiteFitFor(species, stand, parcel.soil, parcel.altitude, parcel.climate);
    const entry = {
        species,
        label: FOREST_SPECIES[species]?.label || species,
        count: Math.max(1, Math.min(6, Math.round(result.tiles || 1) + 2)),
        growth: 0,
        age: 0,
        health: site.fit,
        siteFit: site.fit,
        foreign: Boolean(site.foreign),
        origin: "planted",
        year: Math.max(1, Math.floor(number(state.year, 1))),
        dayOfYear: Math.max(0, Math.floor(number(state.dayOfYear, 0))),
        stockAfter: number(node?.forestStock),
    };
    record.planted.push(entry);
    // Young roots and canopy cover rebuild humus and loosen the extraction
    // track left by the previous felling.
    adjustSoil(record, 0.018, -0.024);
    if (record.planted.length > TREE_PLANTED_PER_TILE_LIMIT) {
        record.planted.splice(0, record.planted.length - TREE_PLANTED_PER_TILE_LIMIT);
    }
    model.planted = Math.max(0, Math.floor(number(model.planted))) + entry.count;
    model.lastActionYear = entry.year;
    model.revision = Math.max(0, Math.floor(number(model.revision))) + 1;
    trimTiles(model);
    bumpVisual();
    const plantedResult = {
        ok: true, action: "plant", x: result.x, y: result.y, targetX: result.x, targetY: result.y,
        species: entry.species, label: entry.label, count: entry.count,
        siteFit: site.fit, foreign: Boolean(site.foreign),
        planted: result.planted, tiles: result.tiles, cost: availability.cost,
        speciesChoice: Boolean(options.species && options.species === entry.species),
        message: entry.count + " " + entry.label + " seedlings · site fit " + Math.round(site.fit * 100) + "%"
            + (site.foreign ? " · off-site, failure risk" : " · site-matched")
            + " · " + result.planted + " units established",
    };
    model.lastResult = plantedResult;
    model.history.push({
        action: "plant", year: entry.year, dayOfYear: entry.dayOfYear, x: result.x, y: result.y,
        species: entry.species, label: entry.label, amount: result.planted, tiles: result.tiles,
        stockBefore: result.stockBefore, stockAfter: result.stockAfter,
    });
    if (model.history.length > TREE_HISTORY_LIMIT) model.history.splice(0, model.history.length - TREE_HISTORY_LIMIT);
    addLog(entry.count + " " + entry.label.toUpperCase() + " SAPLINGS PLANTED · " + result.planted + " STOCK RESTORED", "#5f8a52", "nature");
    return plantedResult;
}

function updateCohortHealth(entry, parcel, stand, step, year) {
    if (!entry || !FOREST_SPECIES[entry.species]) return null;
    const traits = treeTraitsFor(entry.species);
    const site = treeSiteFitFor(entry.species, stand, parcel.soil, parcel.altitude, parcel.climate);
    const age = Math.max(0, (entry.age === null || entry.age === undefined
        ? number(year, 1) - number(entry.year, year) : number(entry.age)) + step);
    const shelter = parcel.hedge?.active ? number(parcel.hedge.effects?.seedlingShelter) * 0.035 : 0;
    const pressure = number(parcel.soil?.compaction) * 0.030
        + number(parcel.dynamics?.competition) * 0.012;
    let health = clamp01(Number.isFinite(Number(entry.health)) ? Number(entry.health) : site.fit);
    health += ((site.fit - 0.55) * 0.050 + shelter - pressure) * step;
    if (site.fit < 0.45 || site.foreign) health -= 0.080 * step;
    if (parcel.fire?.burned) health -= 0.040 * step;
    health = clamp(health, 0.05, 1.08);
    entry.age = Math.round(age * 10) / 10;
    entry.health = round(health, 2);
    entry.siteFit = site.fit;
    entry.foreign = Boolean(site.foreign);
    entry.origin = entry.origin || 'planted';
    entry.dead = Boolean(entry.dead) || health < 0.18 || age >= number(traits?.lifespan, 120);
    if (health < 0.35 && number(entry.count) > 1) {
        entry.count = Math.max(1, Math.floor(number(entry.count) - step * 0.35));
    }
    return { site, traits, age, health };
}

// Once a year: stumps weather away after their long visible life, planted
// saplings grow through four year classes and then become a permanent,
// species-specific cohort on the parcel. Soil pressure from cuts and planting
// recovers slowly. Nothing here runs daily and nothing touches a campaign that
// never felled or planted a tree.
export function updateTreeVegetation(years = 1) {
    const model = ensureTreeVegetation();
    const step = clamp(Math.floor(number(years, 1)), 1, 25);
    const year = Math.max(1, Math.floor(number(state.year, 1)));
    model.year = year;
    let grown = 0;
    let established = 0;
    let pruned = 0;
    let stumps = 0;
    let saplings = 0;
    let failed = 0;
    let hedges = 0;
    let hedgeYield = 0;
    for (const [key, record] of Object.entries(model.tiles)) {
        if (!record || typeof record !== "object") continue;
        const [rx, ry] = key.split(':').map(part => Math.floor(number(part)));
        const node = getResourceNodeAt(rx, ry);
        const parcel = treeVegetationAt(rx, ry, { ...tileContext(rx, ry, node), records: record });
        // A player-planted hedge is a real, aging feature: it shelters young
        // cohorts, slows soil compaction and yields a small annual crop.
        if (record.hedge && FOREST_SPECIES[record.hedge.species]) {
            const hedge = record.hedge;
            hedge.age = number(hedge.age, year - number(hedge.year, year)) + step;
            const overAge = Math.max(0, number(hedge.age) - TREE_HEDGE_LIFE_YEARS);
            hedge.health = round(clamp(number(hedge.health, 1) - overAge * 0.012 * step, 0, 1), 2);
            hedge.cover = round(clamp(0.35 + Math.min(0.42, number(hedge.age) * 0.012), 0.35, 0.82), 2);
            hedge.dead = hedge.health <= 0.04;
            if (!hedge.dead) {
                hedges += 1;
                adjustSoil(record, 0.0012 * step, -0.0020 * step);
                if (number(hedge.lastYieldYear) !== year) {
                    const good = FOREST_SPECIES[hedge.species]?.goods?.find(id => FOREST_GOODS[id]);
                    if (good) {
                        const amount = Math.max(1, Math.round(number(hedge.cover) * 2));
                        const accepted = addForestGatheringStock(good, amount);
                        hedgeYield += accepted;
                    }
                    hedge.lastYieldYear = year;
                }
            }
        }
        if (Array.isArray(record.felled)) {
            const before = record.felled.length;
            record.felled = record.felled.filter(entry => year - number(entry.year, year) <= TREE_STUMP_LIFE_YEARS);
            const lost = before - record.felled.length;
            if (lost > 0) adjustSoil(record, 0.004 * Math.min(4, lost), 0);
            pruned += lost;
            stumps += record.felled.length;
        }
        if (Array.isArray(record.planted)) {
            for (const entry of record.planted) {
                updateCohortHealth(entry, parcel, node?.forestStand, step, year);
                // Growth is a species property, not one shared clock: birch
                // reaches the canopy years before yew or oak.
                entry.growth = Math.min(TREE_SAPLING_GROWTH_YEARS,
                    number(entry.growth) + step * (0.62 + treeSaplingGrowthFor(entry.species) * 0.55));
            }
            const matured = record.planted.filter(entry => number(entry.growth) >= TREE_SAPLING_GROWTH_YEARS);
            record.planted = record.planted.filter(entry => number(entry.growth) < TREE_SAPLING_GROWTH_YEARS);
            if (matured.length) {
                if (!Array.isArray(record.established)) record.established = [];
                for (const entry of matured) {
                    const species = FOREST_SPECIES[entry.species] ? entry.species : null;
                    if (!species) continue;
                    const count = clamp(Math.floor(number(entry.count, 1)), 1, 12);
                    if (entry.dead) failed += count;
                    const existing = record.established.find(row => row.species === species);
                    if (existing) {
                        existing.count = clamp(Math.floor(number(existing.count) + count), 1, 12);
                        existing.health = entry.health;
                        existing.dead = existing.dead || entry.dead;
                        existing.age = Math.max(number(existing.age, 0), number(entry.age, 0));
                    } else if (record.established.length < TREE_ESTABLISHED_LIMIT) {
                        record.established.push({
                            species,
                            label: FOREST_SPECIES[species]?.label || entry.label || species,
                            count,
                            year: number(entry.year, year),
                            age: number(entry.age, 0),
                            health: number(entry.health, 1),
                            siteFit: number(entry.siteFit, 0.5),
                            foreign: Boolean(entry.foreign),
                            dead: Boolean(entry.dead),
                            origin: 'planted',
                        });
                    } else {
                        record.established[0].count = clamp(Math.floor(number(record.established[0].count) + count), 1, 12);
                    }
                    if (!entry.dead) established += count;
                }
                adjustSoil(record, 0.008, -0.006);
            }
            grown += matured.length;
            saplings += record.planted.length;
        }
        if (Array.isArray(record.established)) {
            for (const entry of record.established) {
                if (!FOREST_SPECIES[entry.species]) continue;
                updateCohortHealth(entry, parcel, node?.forestStand, step, year);
            }
        }
        // Compaction heals from root growth and weather; humus drifts only a
        // hair toward neutral so a planted parcel keeps its advantage.
        if (record.soil && typeof record.soil === "object") {
            record.soil.compaction = round(number(record.soil.compaction) * Math.max(0, 1 - 0.045 * step), 3);
            record.soil.humus = round(number(record.soil.humus) * Math.max(0, 1 - 0.006 * step), 3);
        }
    }
    if (grown || pruned || established) {
        model.grown += grown;
        model.prunedStumps += pruned;
        model.revision = Math.max(0, Math.floor(number(model.revision))) + 1;
        bumpVisual();
    }
    return { grown, pruned, stumps, saplings, established, failed, hedges, hedgeYield, year };
}

export function treeVegetationPulse() {
    const model = validModel(state.treeVegetation) ? state.treeVegetation : null;
    if (!model) return { felled: 0, planted: 0, grown: 0, establishment: 0, stumps: 0, saplings: 0, tiles: 0, lastResult: null };
    let stumps = 0;
    let saplings = 0;
    let establishment = 0;
    let hedges = 0;
    for (const record of Object.values(model.tiles)) {
        stumps += Array.isArray(record?.felled) ? record.felled.length : 0;
        saplings += Array.isArray(record?.planted) ? record.planted.length : 0;
        establishment += Array.isArray(record?.established)
            ? record.established.reduce((sum, entry) => sum + Math.max(0, number(entry.count)), 0) : 0;
        if (record?.hedge && !record.hedge.dead) hedges += 1;
    }
    return {
        felled: model.felled, planted: model.planted, grown: model.grown,
        prunedStumps: model.prunedStumps, stumps, saplings, establishment, hedges,
        tiles: Object.keys(model.tiles).length, lastResult: model.lastResult || null,
    };
}

export function treeStumpClearAvailability(x, y) {
    const record = treeVegetationRecordAt(x, y);
    const count = Array.isArray(record?.felled) ? record.felled.length : 0;
    if (!count) return { ok: false, count: 0, reason: "No stump on this tile", wood: 0 };
    return { ok: true, count, reason: "", wood: TREE_STUMP_CLEAR_WOOD };
}

export function clearTreeStumpAt(x, y) {
    const tx = Math.floor(number(x));
    const ty = Math.floor(number(y));
    const model = ensureTreeVegetation();
    const record = treeVegetationRecordAt(tx, ty);
    const availability = treeStumpClearAvailability(tx, ty);
    if (!availability.ok) return availability;
    const stump = record.felled.shift();
    if (!stump) return { ok: false, reason: "No stump on this tile" };
    const wood = Math.max(1, Math.min(TREE_STUMP_CLEAR_WOOD, Math.round(number(stump.amount) * 0.12) || TREE_STUMP_CLEAR_WOOD));
    addResource("wood", wood);
    adjustSoil(record, 0.004, -0.008);
    model.prunedStumps = Math.max(0, Math.floor(number(model.prunedStumps))) + 1;
    model.revision = Math.max(0, Math.floor(number(model.revision))) + 1;
    model.lastActionYear = Math.max(1, Math.floor(number(state.year, 1)));
    const result = {
        ok: true, action: "clear", x: tx, y: ty, wood, stump, count: record.felled.length,
        message: "Stump cleared · +" + wood + " timber · soil relieved",
    };
    model.lastResult = result;
    model.history.push({
        action: "clear", year: Math.max(1, Math.floor(number(state.year, 1))), dayOfYear: Math.max(0, Math.floor(number(state.dayOfYear))),
        x: tx, y: ty, species: stump.species, label: stump.label, amount: wood,
    });
    if (model.history.length > TREE_HISTORY_LIMIT) model.history.splice(0, model.history.length - TREE_HISTORY_LIMIT);
    bumpVisual();
    addLog("STUMP CLEARED · +" + wood + " TIMBER", "#7d674a", "nature");
    return result;
}

export function treeGatherAt(x, y) {
    const parcel = treeVegetationParcelAt(x, y);
    if (!parcel.forest) return { ok: false, reason: "No forest on this tile" };
    const available = parcel.understory?.availableGoods || [];
    const ground = available.filter(id => FOREST_GOODS[id]?.category !== 'wood');
    const focus = [...new Set([
        ...ground,
        ...(parcel.understory?.rarePlants || [])
            .filter(entry => entry.good && entry.available)
            .map(entry => entry.good),
        ...available.filter(id => FOREST_GOODS[id]?.category === 'wood'),
    ])].slice(0, 12);
    const result = gatherForestProducts(x, y, { focusGoods: focus });
    if (!result.ok) return result;
    const goods = (result.goods || []).map(good =>
        good.amount + " " + (FOREST_GOODS[good.id]?.label || good.id));
    const summary = {
        ...result, action: "gather", x: parcel.x, y: parcel.y,
        rare: Boolean(focus.length), focus,
        message: goods.length ? goods.join(" · ") : "Forest visit complete",
    };
    rememberResult(summary);
    return summary;
}

export function treeFirebreakAt(x, y) {
    const status = firebreakStatus(x, y);
    if (status.active) return { ...status, ok: false, reason: "A firebreak is already active" };
    const node = getResourceNodeAt(Math.floor(x), Math.floor(y));
    if (!node?.forestCapacity) return { ...status, ok: false, reason: "No forest worth protecting in reach" };
    return { ...status, ok: true, reason: "", label: "FIREBREAK" };
}

export function buildTreeFirebreakAt(x, y) {
    const status = treeFirebreakAt(x, y);
    if (!status.ok) return status;
    const result = buildNearestForestFirebreak(x, y, 2);
    if (!result.ok) return result;
    const summary = {
        ...result, action: "firebreak",
        message: "Firebreak · " + result.tiles + " tiles · " + result.days + " days of shelter",
    };
    rememberResult(summary);
    addLog("FIREBREAK LAID · " + result.tiles + " TILES", "#9a5c3a", "nature");
    return summary;
}

export function treeHedgeAvailability(x, y, node = null, parcel = null) {
    const point = node || getResourceNodeAt(Math.floor(x), Math.floor(y));
    if (!point || point.water) return { ok: false, reason: "No plantable ground" };
    const record = treeVegetationRecordAt(x, y);
    const existing = record?.hedge && FOREST_SPECIES[record.hedge.species] ? record.hedge : null;
    const active = existing && !existing.dead;
    const cost = active ? TREE_HEDGE_TEND_COST : TREE_HEDGE_COST;
    const missing = Object.keys(cost).find(key => number(state.resources?.[key]) < cost[key]);
    if (missing) return { ok: false, reason: "Missing " + cost[missing] + " " + missing, cost };
    const choices = TREE_HEDGE_SPECIES.filter(id => FOREST_SPECIES[id]).map(id => ({
        id, label: FOREST_SPECIES[id].label,
        goods: (FOREST_SPECIES[id].goods || []).filter(good => FOREST_GOODS[good]).slice(0, 2),
        traits: treeTraitsFor(id),
    }));
    return {
        ok: true, action: active ? 'tend' : 'plant', cost, choices,
        species: existing?.species || choices[0]?.id || 'hazel',
        hedge: parcel?.hedge || null,
        label: active ? "TEND HEDGE" : "PLANT HEDGE",
        reason: "",
    };
}

export function manageTreeHedgeAt(x, y, options = {}) {
    const tx = Math.floor(number(x));
    const ty = Math.floor(number(y));
    const model = ensureTreeVegetation();
    const node = getResourceNodeAt(tx, ty);
    const parcel = treeVegetationAt(tx, ty, { ...tileContext(tx, ty, node), records: treeVegetationRecordAt(tx, ty) });
    const availability = treeHedgeAvailability(tx, ty, node, parcel);
    if (!availability.ok) return availability;
    const record = recordFor(model, tx, ty);
    if (!record) return { ok: false, reason: "The hedge register is full" };
    const existing = record.hedge && FOREST_SPECIES[record.hedge.species] ? record.hedge : null;
    const cost = availability.cost;
    for (const [key, amount] of Object.entries(cost)) addResource(key, -amount);
    let action = 'plant';
    if (existing && !existing.dead) {
        action = 'tend';
        existing.age = number(existing.age, number(state.year) - number(existing.year, state.year));
        existing.health = round(clamp(number(existing.health, 1) + 0.28, 0, 1), 2);
        existing.cover = round(clamp(number(existing.cover, 0.35) + 0.06, 0.35, 0.84), 2);
        existing.dead = false;
    } else {
        const requested = String(options.species || availability.species || 'hazel');
        const species = TREE_HEDGE_SPECIES.includes(requested) ? requested : TREE_HEDGE_SPECIES[0];
        record.hedge = {
            species, year: Math.max(1, Math.floor(number(state.year, 1))), age: 0,
            health: 1, cover: 0.35, dead: false, lastYieldYear: 0,
        };
        adjustSoil(record, 0.006, -0.010);
    }
    model.lastActionYear = Math.max(1, Math.floor(number(state.year, 1)));
    model.revision = Math.max(0, Math.floor(number(model.revision))) + 1;
    trimTiles(model);
    bumpVisual();
    const hedge = record.hedge;
    const result = {
        ok: true, action: "hedge", hedgeAction: action, x: tx, y: ty,
        species: hedge.species, label: FOREST_SPECIES[hedge.species]?.label || hedge.species,
        cost, hedge: hedgeStateFor(record, state.year), age: hedge.age,
        message: action === 'tend'
            ? "Hedge tended · " + resultLabel(hedge.species) + " · shelter and yield rise"
            : "Hedge planted · " + resultLabel(hedge.species) + " · erosion and seedling shelter active",
    };
    model.lastResult = result;
    model.history.push({
        action: "hedge", year: result.hedge?.plantedYear || number(state.year, 1),
        dayOfYear: Math.max(0, Math.floor(number(state.dayOfYear))), x: tx, y: ty,
        species: hedge.species, label: result.label, amount: 1,
    });
    if (model.history.length > TREE_HISTORY_LIMIT) model.history.splice(0, model.history.length - TREE_HISTORY_LIMIT);
    addLog(action === 'tend' ? "HEDGE TENDED · " + result.label.toUpperCase() : "HEDGE PLANTED · " + result.label.toUpperCase(), "#5c7e52", "nature");
    return result;
}

function resultLabel(species) {
    return FOREST_SPECIES[species]?.label || species;
}

export function treeMedicineAt(x, y) {
    const parcel = treeVegetationParcelAt(x, y);
    const goods = [...new Set(parcel.understory?.medicinalGoods || [])];
    if (!goods.length) return { ok: false, reason: "No healing herb on this tile" };
    let converted = 0;
    const used = [];
    for (const id of goods) {
        if (converted >= TREE_MEDICINE_BATCH) break;
        const result = convertForestMedicine(id, TREE_MEDICINE_BATCH - converted);
        if (result?.accepted > 0) {
            converted += result.accepted;
            used.push({ id, amount: result.accepted, label: FOREST_GOODS[id]?.label || id });
        }
    }
    if (!converted) {
        return { ok: false, reason: "Gather herbs first: the medicine store is empty" };
    }
    const result = {
        ok: true, action: "medicine", x: parcel.x, y: parcel.y, medicine: converted,
        goods: used, message: "Medicine made · " + converted + " store from "
            + used.map(entry => entry.amount + " " + entry.label).join(' · '),
    };
    rememberResult(result);
    addLog("MEDICINE · +" + converted + " STORE", "#6c8f5c", "nature");
    return result;
}

export function treeVegetationActions(x, y, node = null, parcel = null) {
    const fell = treeFellingAvailability(x, y, node);
    const plant = treePlantingAvailability(x, y);
    const gatherAvailable = Math.max(0, Number(parcel?.understory?.availableGoods?.length) || 0)
        + Math.max(0, Number(parcel?.understory?.availableRareCount) || 0);
    const firebreak = treeFirebreakAt(x, y);
    const stump = treeStumpClearAvailability(x, y);
    const hedge = treeHedgeAvailability(x, y, node, parcel);
    const hasMedicine = (parcel?.understory?.medicinalGoods || []).some(id =>
        number(state.forestGathering?.stock?.[id]) > 0);
    return {
        fell: { ...fell, label: "FELL TREE", id: "fell" },
        plant: {
            ...plant, label: "AFFOREST", id: "plant", cost: TREE_PLANT_COST,
            species: Array.isArray(parcel?.planting) ? parcel.planting : [],
            foreign: Array.isArray(parcel?.plantingForeign) ? parcel.plantingForeign : [],
        },
        gather: {
            ok: Boolean(parcel?.forest),
            label: gatherAvailable ? "GATHER · " + gatherAvailable + " RIPE" : "GATHER",
            id: "gather", available: gatherAvailable,
        },
        hedge: { ...hedge, id: "hedge" },
        medicine: {
            ok: hasMedicine, id: "medicine", label: "MEDICINE",
            reason: hasMedicine ? "" : "Gather herbs first",
        },
        firebreak: { ...firebreak, id: "firebreak" },
        clearStump: { ...stump, id: "clearStump", label: "CLEAR STUMP" },
    };
}

// The staged Explore panel advances one deterministic reader per prepared part.
// The ordinary renderer still calls treeVegetationSurvey() and gets one string;
// both paths share the same world builders and the same tiny wrapper object.
export function createTreeVegetationSurveySteps(x, y, options = {}) {
    const tx = Math.floor(number(x));
    const ty = Math.floor(number(y));
    const node = options.node || getResourceNodeAt(tx, ty);
    const context = tileContext(tx, ty, node);
    context.records = treeVegetationRecordAt(tx, ty);
    const build = createTreeVegetationBuild(tx, ty, context);
    const finish = () => {
        const parcel = finishTreeVegetation(build);
        const firebreak = firebreakStatus(tx, ty);
        const sample = {
            ...parcel,
            node,
            stock: number(node?.forestStock),
            capacity: number(node?.forestCapacity),
            firebreak,
            record: context.records,
            actions: treeVegetationActions(tx, ty, node, { ...parcel, firebreak }),
        };
        return {
            version: TREE_VEGETATION_VERSION,
            manifestCount: TREE_VEGETATION_REQUIREMENTS.length,
            implementedCount: TREE_VEGETATION_REQUIREMENTS.length,
            tile: { x: tx, y: ty },
            sample,
            pulse: treeVegetationPulse(),
            label: parcel.summary,
        };
    };
    return {
        stepBase: () => { prepareTreeVegetationBase(build); },
        stepGoods: () => { prepareTreeVegetationGoods(build); },
        stepUnderstory: () => { prepareTreeVegetationUnderstory(build); },
        finish,
    };
}

export function treeVegetationSurvey(x, y, options = {}) {
    const tx = Math.floor(number(x));
    const ty = Math.floor(number(y));
    const node = options.node || getResourceNodeAt(tx, ty);
    const parcel = treeVegetationParcelAt(tx, ty, { node });
    return {
        version: TREE_VEGETATION_VERSION,
        manifestCount: TREE_VEGETATION_REQUIREMENTS.length,
        implementedCount: TREE_VEGETATION_REQUIREMENTS.length,
        tile: { x: tx, y: ty },
        sample: parcel,
        pulse: treeVegetationPulse(),
        label: parcel.summary,
    };
}

export function treeVegetationSummary(x = null, y = null) {
    if (Number.isFinite(Number(x)) && Number.isFinite(Number(y))) {
        const parcel = treeVegetationParcelAt(x, y);
        return parcel.summary + " · " + parcel.activeCount + "/" + TREE_VEGETATION_REQUIREMENTS.length;
    }
    const pulse = treeVegetationPulse();
    return "Trees & vegetation · " + pulse.felled + " felled · " + pulse.stumps + " stumps · " +
        pulse.planted + " seedlings · " + pulse.hedges + " hedgerows · " + pulse.tiles + " plots";
}

export function serializeTreeVegetation() {
    const model = state.treeVegetation;
    if (!validModel(model)) return null;
    const tiles = {};
    for (const [key, record] of Object.entries(model.tiles)) {
        if (!validKey(key) || !record || typeof record !== "object") continue;
        const felled = (Array.isArray(record.felled) ? record.felled : [])
            .slice(-TREE_FELLED_PER_TILE_LIMIT)
            .map(entry => ({
                species: String(entry.species || "oak").slice(0, 32),
                label: String(entry.label || "").slice(0, 48),
                ageClass: ["young", "mature", "old", "dead"].includes(entry.ageClass) ? entry.ageClass : "mature",
                dead: entry.dead === true,
                heightM: clamp(round(entry.heightM), 0, 80),
                crownM: clamp(round(entry.crownM), 0, 40),
                timber: String(entry.timber || "timber").slice(0, 32),
                amount: clamp(Math.floor(number(entry.amount)), 0, 99),
                premium: clamp(Math.floor(number(entry.premium)), 0, 999),
                material: String(entry.material || "Premium timber").slice(0, 24),
                yieldFactor: clamp(number(entry.yieldFactor, 1), 0, 3),
                year: clamp(Math.floor(number(entry.year, 1)), 1, 100000),
                dayOfYear: clamp(Math.floor(number(entry.dayOfYear)), 0, 400),
            }));
        const planted = (Array.isArray(record.planted) ? record.planted : [])
            .slice(-TREE_PLANTED_PER_TILE_LIMIT)
            .map(entry => ({
                species: String(entry.species || "oak").slice(0, 32),
                label: String(entry.label || "").slice(0, 48),
                count: clamp(Math.floor(number(entry.count, 1)), 1, 12),
                growth: clamp(Math.floor(number(entry.growth)), 0, TREE_SAPLING_GROWTH_YEARS),
                age: clamp(number(entry.age), 0, 100000),
                health: clamp(number(entry.health, 1), 0.05, 1.08),
                siteFit: clamp(number(entry.siteFit, 0.5), 0, 1),
                foreign: Boolean(entry.foreign),
                dead: Boolean(entry.dead),
                origin: 'planted',
                year: clamp(Math.floor(number(entry.year, 1)), 1, 100000),
                dayOfYear: clamp(Math.floor(number(entry.dayOfYear)), 0, 400),
            }));
        const established = (Array.isArray(record.established) ? record.established : [])
            .slice(0, TREE_ESTABLISHED_LIMIT)
            .map(entry => ({
                species: String(entry.species || "oak").slice(0, 32),
                label: String(entry.label || "").slice(0, 48),
                count: clamp(Math.floor(number(entry.count, 1)), 1, 12),
                age: clamp(number(entry.age), 0, 100000),
                health: clamp(number(entry.health, 1), 0.05, 1.08),
                siteFit: clamp(number(entry.siteFit, 0.5), 0, 1),
                foreign: Boolean(entry.foreign),
                dead: Boolean(entry.dead),
                origin: entry.origin === 'planted' ? 'planted' : 'established',
                year: clamp(Math.floor(number(entry.year, 1)), 1, 100000),
            }));
        const soil = record.soil && typeof record.soil === "object" ? {
            humus: round(clamp(number(record.soil.humus), -TREE_SOIL_EFFECT_LIMIT.humus, TREE_SOIL_EFFECT_LIMIT.humus), 3),
            compaction: round(clamp(number(record.soil.compaction), -TREE_SOIL_EFFECT_LIMIT.compaction, TREE_SOIL_EFFECT_LIMIT.compaction), 3),
        } : null;
        const hedge = record.hedge && FOREST_SPECIES[record.hedge.species] ? {
            species: String(record.hedge.species).slice(0, 32),
            year: clamp(Math.floor(number(record.hedge.year, 1)), 1, 100000),
            age: clamp(number(record.hedge.age), 0, 100000),
            health: clamp(number(record.hedge.health, 1), 0, 1),
            cover: clamp(number(record.hedge.cover, 0.35), 0, 1),
            dead: Boolean(record.hedge.dead),
            lastYieldYear: clamp(Math.floor(number(record.hedge.lastYieldYear)), 0, 100000),
        } : null;
        if (!felled.length && !planted.length && !established.length && !hedge
            && (!soil || (!soil.humus && !soil.compaction))) continue;
        tiles[key] = { felled, planted, established, soil, hedge };
    }
    return {
        version: TREE_VEGETATION_VERSION,
        seed: Math.max(1, Math.floor(number(model.seed, state.worldSeed || 1))),
        year: clamp(Math.floor(number(model.year, state.year || 1)), 1, 100000),
        felled: clamp(Math.floor(number(model.felled)), 0, 1000000),
        planted: clamp(Math.floor(number(model.planted)), 0, 1000000),
        grown: clamp(Math.floor(number(model.grown)), 0, 1000000),
        prunedStumps: clamp(Math.floor(number(model.prunedStumps)), 0, 1000000),
        lastActionYear: clamp(Math.floor(number(model.lastActionYear)), 0, 100000),
        revision: clamp(Math.floor(number(model.revision)), 0, 1000000),
        tiles,
        specimens: (Array.isArray(model.specimens) ? model.specimens : [])
            .slice(-GROVE_SPECIMEN_LIMIT)
            .map(entry => ({
                seed: clamp(Math.floor(number(entry.seed, 1)), 1, 0xffffffff),
                code: String(entry.code || "").slice(0, 24),
                name: String(entry.name || "").slice(0, 72),
                species: String(entry.species || "oak").slice(0, 32),
                form: String(entry.form || "natural").slice(0, 20),
                silhouetteId: String(entry.silhouetteId || "auto").slice(0, 40),
                sourceId: String(entry.sourceId || "").slice(0, 40),
                x: Math.floor(number(entry.x)),
                y: Math.floor(number(entry.y)),
                plantedYear: clamp(Math.floor(number(entry.plantedYear, 1)), 1, 100000),
                plantedDay: clamp(Math.floor(number(entry.plantedDay)), 0, 400),
                health: clamp(number(entry.health, 1), 0, 1),
            })),
        history: (Array.isArray(model.history) ? model.history : []).slice(-TREE_HISTORY_LIMIT).map(entry => ({
            action: ["fell", "plant", "clear", "hedge", "medicine"].includes(entry.action) ? entry.action : "fell",
            year: clamp(Math.floor(number(entry.year, 1)), 1, 100000),
            dayOfYear: clamp(Math.floor(number(entry.dayOfYear)), 0, 400),
            x: Math.floor(number(entry.x)), y: Math.floor(number(entry.y)),
            species: String(entry.species || "oak").slice(0, 32),
            label: String(entry.label || "").slice(0, 48),
            amount: clamp(Math.floor(number(entry.amount)), 0, 999),
            tiles: clamp(Math.floor(number(entry.tiles)), 0, 25),
            stockBefore: clamp(Math.floor(number(entry.stockBefore)), 0, 1000000),
            stockAfter: clamp(Math.floor(number(entry.stockAfter)), 0, 1000000),
        })),
    };
}

export function validateTreeVegetationSnapshot(snapshot) {
    if (snapshot === undefined || snapshot === null) return true;
    if (!snapshot || typeof snapshot !== "object" || Array.isArray(snapshot)) {
        throw new Error("Save data contains an invalid tree-vegetation state.");
    }
    if (Number(snapshot.version) !== TREE_VEGETATION_VERSION) {
        throw new Error("Save data contains an unsupported tree-vegetation version.");
    }
    if (!Number.isFinite(Number(snapshot.seed)) || Number(snapshot.seed) <= 0) {
        throw new Error("Save data contains an invalid tree-vegetation seed.");
    }
    if (!snapshot.tiles || typeof snapshot.tiles !== "object" || Array.isArray(snapshot.tiles)) {
        throw new Error("Save data contains an invalid tree-vegetation tile map.");
    }
    const keys = Object.keys(snapshot.tiles);
    if (keys.length > TREE_VEGETATION_TILE_LIMIT) {
        throw new Error("Save data contains too many tree-vegetation tiles.");
    }
    for (const [key, record] of Object.entries(snapshot.tiles)) {
        if (!validKey(key) || !record || typeof record !== "object" || Array.isArray(record)) {
            throw new Error("Save data contains an invalid tree-vegetation parcel.");
        }
        if (!Array.isArray(record.felled) || record.felled.length > TREE_FELLED_PER_TILE_LIMIT
            || !Array.isArray(record.planted) || record.planted.length > TREE_PLANTED_PER_TILE_LIMIT) {
            throw new Error("Save data contains an invalid tree-vegetation parcel list.");
        }
        if (record.established !== undefined) {
            if (!Array.isArray(record.established) || record.established.length > TREE_ESTABLISHED_LIMIT) {
                throw new Error("Save data contains an invalid established tree list.");
            }
            for (const entry of record.established) {
                if (!entry || typeof entry.species !== "string" || !Number.isFinite(Number(entry.count))
                    || Number(entry.count) < 1 || Number(entry.count) > 12) {
                    throw new Error("Save data contains an invalid established tree cohort.");
                }
                if (entry.age !== undefined && (!Number.isFinite(Number(entry.age)) || Number(entry.age) < 0)) {
                    throw new Error("Save data contains an invalid established cohort age.");
                }
                if (entry.health !== undefined && (!Number.isFinite(Number(entry.health)) || Number(entry.health) < 0 || Number(entry.health) > 1.1)) {
                    throw new Error("Save data contains an invalid established cohort health.");
                }
            }
        }
        if (record.hedge !== undefined && record.hedge !== null) {
            if (typeof record.hedge !== "object" || Array.isArray(record.hedge)
                || typeof record.hedge.species !== "string" || !FOREST_SPECIES[record.hedge.species]
                || !Number.isFinite(Number(record.hedge.year))
                || (record.hedge.health !== undefined && (!Number.isFinite(Number(record.hedge.health)) || Number(record.hedge.health) < 0 || Number(record.hedge.health) > 1))
                || (record.hedge.cover !== undefined && (!Number.isFinite(Number(record.hedge.cover)) || Number(record.hedge.cover) < 0 || Number(record.hedge.cover) > 1))) {
                throw new Error("Save data contains an invalid tree-vegetation hedge.");
            }
        }
        if (record.soil !== undefined) {
            if (!record.soil || typeof record.soil !== "object" || Array.isArray(record.soil)
                || !Number.isFinite(Number(record.soil.humus)) || !Number.isFinite(Number(record.soil.compaction))
                || Math.abs(Number(record.soil.humus)) > TREE_SOIL_EFFECT_LIMIT.humus + 0.001
                || Math.abs(Number(record.soil.compaction)) > TREE_SOIL_EFFECT_LIMIT.compaction + 0.001) {
                throw new Error("Save data contains an invalid tree-vegetation soil effect.");
            }
        }
        for (const entry of record.felled) {
            if (!entry || typeof entry.species !== "string" || !Number.isFinite(Number(entry.year))
                || Number(entry.year) < 1 || Number(entry.amount) < 0) {
                throw new Error("Save data contains an invalid felled tree.");
            }
        }
        for (const entry of record.planted) {
            if (!entry || typeof entry.species !== "string" || !Number.isFinite(Number(entry.year))
                || !Number.isFinite(Number(entry.growth)) || Number(entry.growth) < 0 || Number(entry.growth) > TREE_SAPLING_GROWTH_YEARS) {
                throw new Error("Save data contains an invalid planted sapling.");
            }
            if (entry.age !== undefined && (!Number.isFinite(Number(entry.age)) || Number(entry.age) < 0)) {
                throw new Error("Save data contains an invalid planted sapling age.");
            }
            if (entry.health !== undefined && (!Number.isFinite(Number(entry.health)) || Number(entry.health) < 0 || Number(entry.health) > 1.1)) {
                throw new Error("Save data contains an invalid planted sapling health.");
            }
        }
    }
    if (snapshot.specimens !== undefined) {
        if (!Array.isArray(snapshot.specimens) || snapshot.specimens.length > GROVE_SPECIMEN_LIMIT) {
            throw new Error("Save data contains an invalid grove specimen ledger.");
        }
        for (const entry of snapshot.specimens) {
            if (!entry || typeof entry !== "object" || Array.isArray(entry)
                || !Number.isFinite(Number(entry.seed)) || Number(entry.seed) <= 0
                || !FOREST_SPECIES[entry.species]
                || typeof entry.name !== "string" || !entry.name.trim()
                || !Number.isFinite(Number(entry.x)) || Number(entry.x) < 0
                || !Number.isFinite(Number(entry.y)) || Number(entry.y) < 0
                || !Number.isFinite(Number(entry.plantedYear)) || Number(entry.plantedYear) < 1
                || (entry.health !== undefined && (!Number.isFinite(Number(entry.health)) || Number(entry.health) < 0 || Number(entry.health) > 1))) {
                throw new Error("Save data contains an invalid grove specimen.");
            }
        }
    }
    if (snapshot.history !== undefined) {
        if (!Array.isArray(snapshot.history) || snapshot.history.length > TREE_HISTORY_LIMIT) {
            throw new Error("Save data contains an invalid tree-vegetation history.");
        }
    }
    return true;
}

export function restoreTreeVegetation(snapshot) {
    if (snapshot === undefined || snapshot === null) return 0;
    validateTreeVegetationSnapshot(snapshot);
    const model = emptyModel(snapshot.seed);
    model.year = clamp(Math.floor(number(snapshot.year, state.year || 1)), 1, 100000);
    model.felled = clamp(Math.floor(number(snapshot.felled)), 0, 1000000);
    model.planted = clamp(Math.floor(number(snapshot.planted)), 0, 1000000);
    model.grown = clamp(Math.floor(number(snapshot.grown)), 0, 1000000);
    model.prunedStumps = clamp(Math.floor(number(snapshot.prunedStumps)), 0, 1000000);
    model.lastActionYear = clamp(Math.floor(number(snapshot.lastActionYear)), 0, 100000);
    model.revision = clamp(Math.floor(number(snapshot.revision)), 0, 1000000);
    for (const [key, record] of Object.entries(snapshot.tiles)) {
        if (!validKey(key)) continue;
        model.tiles[key] = {
            felled: record.felled.slice(-TREE_FELLED_PER_TILE_LIMIT).map(entry => ({
                species: String(entry.species).slice(0, 32),
                label: String(entry.label || "").slice(0, 48),
                ageClass: ["young", "mature", "old", "dead"].includes(entry.ageClass) ? entry.ageClass : "mature",
                dead: entry.dead === true,
                heightM: clamp(round(entry.heightM), 0, 80),
                crownM: clamp(round(entry.crownM), 0, 40),
                timber: String(entry.timber || "timber").slice(0, 32),
                amount: clamp(Math.floor(number(entry.amount)), 0, 99),
                premium: clamp(Math.floor(number(entry.premium)), 0, 999),
                material: String(entry.material || "Premium timber").slice(0, 24),
                yieldFactor: clamp(number(entry.yieldFactor, 1), 0, 3),
                year: clamp(Math.floor(number(entry.year, 1)), 1, 100000),
                dayOfYear: clamp(Math.floor(number(entry.dayOfYear)), 0, 400),
            })),
            planted: record.planted.slice(-TREE_PLANTED_PER_TILE_LIMIT).map(entry => ({
                species: String(entry.species).slice(0, 32),
                label: String(entry.label || "").slice(0, 48),
                count: clamp(Math.floor(number(entry.count, 1)), 1, 12),
                growth: clamp(Math.floor(number(entry.growth)), 0, TREE_SAPLING_GROWTH_YEARS),
                age: clamp(number(entry.age), 0, 100000),
                health: clamp(number(entry.health, 1), 0.05, 1.08),
                siteFit: clamp(number(entry.siteFit, 0.5), 0, 1),
                foreign: Boolean(entry.foreign),
                dead: Boolean(entry.dead),
                origin: 'planted',
                year: clamp(Math.floor(number(entry.year, 1)), 1, 100000),
                dayOfYear: clamp(Math.floor(number(entry.dayOfYear)), 0, 400),
            })),
            established: (Array.isArray(record.established) ? record.established : []).slice(0, TREE_ESTABLISHED_LIMIT).map(entry => ({
                species: String(entry.species || "oak").slice(0, 32),
                label: String(entry.label || "").slice(0, 48),
                count: clamp(Math.floor(number(entry.count, 1)), 1, 12),
                age: clamp(number(entry.age), 0, 100000),
                health: clamp(number(entry.health, 1), 0.05, 1.08),
                siteFit: clamp(number(entry.siteFit, 0.5), 0, 1),
                foreign: Boolean(entry.foreign),
                dead: Boolean(entry.dead),
                origin: entry.origin === 'planted' ? 'planted' : 'established',
                year: clamp(Math.floor(number(entry.year, 1)), 1, 100000),
            })),
            soil: record.soil && typeof record.soil === "object" ? {
                humus: round(clamp(number(record.soil.humus), -TREE_SOIL_EFFECT_LIMIT.humus, TREE_SOIL_EFFECT_LIMIT.humus), 3),
                compaction: round(clamp(number(record.soil.compaction), -TREE_SOIL_EFFECT_LIMIT.compaction, TREE_SOIL_EFFECT_LIMIT.compaction), 3),
            } : { humus: 0, compaction: 0 },
            hedge: record.hedge && FOREST_SPECIES[record.hedge.species] ? {
                species: String(record.hedge.species).slice(0, 32),
                year: clamp(Math.floor(number(record.hedge.year, 1)), 1, 100000),
                age: clamp(number(record.hedge.age), 0, 100000),
                health: clamp(number(record.hedge.health, 1), 0, 1),
                cover: clamp(number(record.hedge.cover, 0.35), 0, 1),
                dead: Boolean(record.hedge.dead),
                lastYieldYear: clamp(Math.floor(number(record.hedge.lastYieldYear)), 0, 100000),
            } : null,
        };
    }
    model.specimens = (Array.isArray(snapshot.specimens) ? snapshot.specimens : [])
        .slice(-GROVE_SPECIMEN_LIMIT)
        .map(entry => ({
            seed: clamp(Math.floor(number(entry.seed, 1)), 1, 0xffffffff),
            code: String(entry.code || "").slice(0, 24),
            name: String(entry.name || "Grove tree").slice(0, 72),
            species: FOREST_SPECIES[entry.species] ? String(entry.species) : "oak",
            speciesLabel: FOREST_SPECIES[entry.species]?.label || "Oak",
            form: String(entry.form || "natural").slice(0, 20),
            silhouetteId: String(entry.silhouetteId || "auto").slice(0, 40),
            sourceId: String(entry.sourceId || "").slice(0, 40),
            x: Math.floor(number(entry.x)),
            y: Math.floor(number(entry.y)),
            plantedYear: clamp(Math.floor(number(entry.plantedYear)), 1, 100000),
            plantedDay: clamp(Math.floor(number(entry.plantedDay)), 0, 400),
            health: clamp(number(entry.health, 1), 0, 1),
        }));
    model.history = (Array.isArray(snapshot.history) ? snapshot.history : []).slice(-TREE_HISTORY_LIMIT);
    state.treeVegetation = model;
    bumpVisual();
    return Object.keys(model.tiles).length;
}

export const TREE_VEGETATION_LIMITS = Object.freeze({
    version: TREE_VEGETATION_VERSION, tileLimit: TREE_VEGETATION_TILE_LIMIT,
    fellPerTile: TREE_FELLED_PER_TILE_LIMIT, plantPerTile: TREE_PLANTED_PER_TILE_LIMIT,
    stumpLifeYears: TREE_STUMP_LIFE_YEARS, saplingGrowthYears: TREE_SAPLING_GROWTH_YEARS,
    history: TREE_HISTORY_LIMIT, fellMinStock: TREE_FELL_MIN_STOCK, plantCost: TREE_PLANT_COST,
    establishedPerTile: TREE_ESTABLISHED_LIMIT, soilEffect: TREE_SOIL_EFFECT_LIMIT,
    hedgesPerTile: 1, hedgeLifeYears: TREE_HEDGE_LIFE_YEARS, hedgeCost: TREE_HEDGE_COST,
    medicineBatch: TREE_MEDICINE_BATCH, groveSpecimens: GROVE_SPECIMEN_LIMIT,
});
