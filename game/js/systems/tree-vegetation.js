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
import { FOREST_SPECIES } from "../world/forest-ecology.js";
import {
    TREE_FELLED_PER_TILE_LIMIT, TREE_PLANTED_PER_TILE_LIMIT, TREE_SAPLING_GROWTH_YEARS,
    TREE_STUMP_LIFE_YEARS, TREE_VEGETATION_REQUIREMENTS, TREE_VEGETATION_TILE_LIMIT,
    TREE_VEGETATION_VERSION, treeVegetationAt,
} from "../world/tree-vegetation.js";
import { reforestNearestForestTile } from "./forest-succession.js";

export const TREE_FELL_MIN_STOCK = 8;
export const TREE_PLANT_COST = Object.freeze({ gold: 8, food: 5 });
export const TREE_HISTORY_LIMIT = 24;

const clamp = (value, min, max) => Math.max(min, Math.min(max, Number.isFinite(Number(value)) ? Number(value) : min));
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
        record = { felled: [], planted: [] };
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

export function treeVegetationParcelAt(x, y, options = {}) {
    const node = options.node || getResourceNodeAt(Math.floor(x), Math.floor(y));
    const context = tileContext(x, y, node);
    if (options.records === false) context.records = null;
    else context.records = treeVegetationRecordAt(x, y);
    const parcel = treeVegetationAt(Math.floor(x), Math.floor(y), context);
    return {
        ...parcel,
        node,
        stock: number(node?.forestStock),
        capacity: number(node?.forestCapacity),
        record: context.records,
        actions: treeVegetationActions(x, y, node, parcel),
    };
}

function selectFellTree(parcel, record) {
    const trees = parcel.individuals || [];
    if (!trees.length) return null;
    const living = trees.filter(tree => !tree.dead);
    const pool = living.length ? living : trees;
    return pool[(Number(record?.felled?.length) || 0) % pool.length];
}

function fellYield(tree) {
    if (!tree) return 0;
    const age = tree.ageClass === "old" ? 4 : tree.ageClass === "mature" ? 2 : tree.ageClass === "young" ? 0 : -1;
    return Math.max(2, Math.min(16, Math.round(3 + number(tree.heightM) / 7 + age)));
}

export function treeFellingAvailability(x, y, node = null) {
    const point = node || getResourceNodeAt(Math.floor(x), Math.floor(y));
    const stand = point?.forestStand;
    if (!stand?.forest) return { ok: false, reason: "Kein Baum auf diesem Tile" };
    if (!point.forestCapacity) return { ok: false, reason: "Kein bewaldeter Boden" };
    if (number(point.forestStock) < TREE_FELL_MIN_STOCK) {
        return { ok: false, reason: "Der Bestand ist zu stark abgeholzt" };
    }
    const record = treeVegetationRecordAt(x, y);
    if ((record?.felled?.length || 0) >= TREE_FELLED_PER_TILE_LIMIT) {
        return { ok: false, reason: "Auf diesem Tile stehen bereits genug Stümpfe" };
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
    if (!record) return { ok: false, reason: "Der Fällregister ist voll" };
    const parcel = treeVegetationAt(tx, ty, { ...tileContext(tx, ty, node), records: record });
    const tree = selectFellTree(parcel, record);
    if (!tree) return { ok: false, reason: "Kein fällbarer Baum auf diesem Tile" };
    const wanted = fellYield(tree);
    const taken = harvestForest(tx, ty, wanted);
    if (!taken) return { ok: false, reason: "Der Hain ist geschützt oder der Stamm ist unerreichbar" };
    addResource("wood", taken);
    const entry = {
        species: tree.species,
        label: tree.label,
        ageClass: tree.ageClass,
        dead: Boolean(tree.dead),
        heightM: tree.heightM,
        crownM: tree.crownM,
        timber: tree.timber || FOREST_SPECIES[tree.species]?.wood || "timber",
        amount: taken,
        year: Math.max(1, Math.floor(number(state.year, 1))),
        dayOfYear: Math.max(0, Math.floor(number(state.dayOfYear, 0))),
    };
    record.felled.push(entry);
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
        stumpYear: entry.year, message: entry.label + " gefällt · +" + taken + " Holz · Stumpf bleibt",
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
    if (missing) return { ok: false, reason: "Es fehlen " + TREE_PLANT_COST[missing] + " " + missing, cost: TREE_PLANT_COST };
    const limit = clamp(Math.floor(number(radius, 2)), 1, 6);
    let target = null;
    for (let oy = -limit; oy <= limit && !target; oy++) {
        for (let ox = -limit; ox <= limit; ox++) {
            const tx = Math.floor(x) + ox;
            const ty = Math.floor(y) + oy;
            const node = getResourceNodeAt(tx, ty);
            if (!node?.forestCapacity || node.forestCapacity < 20) continue;
            if (number(node.forestStock) >= number(node.forestCapacity) * 0.86) continue;
            if (!node.forestStand?.forest) continue;
            target = { x: tx, y: ty, node, ox, oy };
            break;
        }
    }
    if (!target) return { ok: false, reason: "Keine aufforstbare Lichtung in Reichweite", cost: TREE_PLANT_COST };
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
    if (!record) return { ok: false, reason: "Der Pflanzregister ist voll" };
    const node = getResourceNodeAt(result.x, result.y);
    const stand = node?.forestStand;
    const species = stand?.dominantSpecies
        || stand?.species?.find(entry => FOREST_SPECIES[entry.id])?.id
        || "oak";
    const entry = {
        species,
        label: FOREST_SPECIES[species]?.label || species,
        count: Math.max(1, Math.min(6, Math.round(result.tiles || 1) + 2)),
        growth: 0,
        year: Math.max(1, Math.floor(number(state.year, 1))),
        dayOfYear: Math.max(0, Math.floor(number(state.dayOfYear, 0))),
        stockAfter: number(node?.forestStock),
    };
    record.planted.push(entry);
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
        planted: result.planted, tiles: result.tiles, cost: availability.cost,
        message: entry.count + " " + entry.label + "-Setzlinge gepflanzt · " + result.planted + " Einheiten nachgewachsen",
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

// Once a year: stumps weather away after their long visible life, planted
// saplings grow through four year classes. Nothing here runs daily and nothing
// touches a campaign that never felled or planted a tree.
export function updateTreeVegetation(years = 1) {
    const model = ensureTreeVegetation();
    const step = clamp(Math.floor(number(years, 1)), 1, 25);
    const year = Math.max(1, Math.floor(number(state.year, 1)));
    model.year = year;
    let grown = 0;
    let pruned = 0;
    let stumps = 0;
    let saplings = 0;
    for (const record of Object.values(model.tiles)) {
        if (!record || typeof record !== "object") continue;
        if (Array.isArray(record.felled)) {
            const before = record.felled.length;
            record.felled = record.felled.filter(entry => year - number(entry.year, year) <= TREE_STUMP_LIFE_YEARS);
            pruned += before - record.felled.length;
            stumps += record.felled.length;
        }
        if (Array.isArray(record.planted)) {
            for (const entry of record.planted) entry.growth = Math.min(TREE_SAPLING_GROWTH_YEARS, number(entry.growth) + step);
            const before = record.planted.length;
            record.planted = record.planted.filter(entry => number(entry.growth) < TREE_SAPLING_GROWTH_YEARS);
            grown += before - record.planted.length;
            saplings += record.planted.length;
        }
    }
    if (grown || pruned) {
        model.grown += grown;
        model.prunedStumps += pruned;
        model.revision = Math.max(0, Math.floor(number(model.revision))) + 1;
        bumpVisual();
    }
    return { grown, pruned, stumps, saplings, year };
}

export function treeVegetationPulse() {
    const model = validModel(state.treeVegetation) ? state.treeVegetation : null;
    if (!model) return { felled: 0, planted: 0, grown: 0, stumps: 0, saplings: 0, tiles: 0, lastResult: null };
    let stumps = 0;
    let saplings = 0;
    for (const record of Object.values(model.tiles)) {
        stumps += Array.isArray(record?.felled) ? record.felled.length : 0;
        saplings += Array.isArray(record?.planted) ? record.planted.length : 0;
    }
    return {
        felled: model.felled, planted: model.planted, grown: model.grown,
        prunedStumps: model.prunedStumps, stumps, saplings,
        tiles: Object.keys(model.tiles).length, lastResult: model.lastResult || null,
    };
}

export function treeVegetationActions(x, y, node = null, parcel = null) {
    const fell = treeFellingAvailability(x, y, node);
    const plant = treePlantingAvailability(x, y);
    return {
        fell: { ...fell, label: "BAUM FÄLLEN", id: "fell" },
        plant: { ...plant, label: "AUFFORSTEN", id: "plant", cost: TREE_PLANT_COST },
        gather: {
            ok: Boolean(parcel?.forest || parcel?.understory?.rareCount),
            label: "KRAUT & BEEREN SAMMELN", id: "gather",
        },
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
    return "Bäume & Vegetation · " + pulse.felled + " gefällt · " + pulse.stumps + " Stümpfe · " +
        pulse.planted + " Setzlinge · " + pulse.tiles + " Parzellen";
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
                year: clamp(Math.floor(number(entry.year, 1)), 1, 100000),
                dayOfYear: clamp(Math.floor(number(entry.dayOfYear)), 0, 400),
            }));
        if (!felled.length && !planted.length) continue;
        tiles[key] = { felled, planted };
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
        history: (Array.isArray(model.history) ? model.history : []).slice(-TREE_HISTORY_LIMIT).map(entry => ({
            action: entry.action === "plant" ? "plant" : "fell",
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
        for (const entry of record.felled) {
            if (!entry || typeof entry.species !== "string" || !Number.isFinite(Number(entry.year))
                || Number(entry.year) < 1 || Number(entry.amount) < 0) {
                throw new Error("Save data contains an invalid felled tree.");
            }
        }
        for (const entry of record.planted) {
            if (!entry || typeof entry.species !== "string" || !Number.isFinite(Number(entry.year))
                || Number(entry.growth) < 0 || Number(entry.growth) > TREE_SAPLING_GROWTH_YEARS) {
                throw new Error("Save data contains an invalid planted sapling.");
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
                year: clamp(Math.floor(number(entry.year, 1)), 1, 100000),
                dayOfYear: clamp(Math.floor(number(entry.dayOfYear)), 0, 400),
            })),
            planted: record.planted.slice(-TREE_PLANTED_PER_TILE_LIMIT).map(entry => ({
                species: String(entry.species).slice(0, 32),
                label: String(entry.label || "").slice(0, 48),
                count: clamp(Math.floor(number(entry.count, 1)), 1, 12),
                growth: clamp(Math.floor(number(entry.growth)), 0, TREE_SAPLING_GROWTH_YEARS),
                year: clamp(Math.floor(number(entry.year, 1)), 1, 100000),
                dayOfYear: clamp(Math.floor(number(entry.dayOfYear)), 0, 400),
            })),
        };
    }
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
});
