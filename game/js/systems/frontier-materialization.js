// Frontier materialisation — resolve the abstract regional state into real
// playable places when a generated chunk becomes visible.
//
// The regional ledger stays the single deterministic history for every chunk.
// This module only turns a caught-up chunk record into ordinary live state:
// completed buildings from the existing entity pipeline, settlement seats from
// the normal owner ledger, road tiles in the existing road network, forest and
// resource readings consumed by placement/rendering, and a persisted marker on
// the chunk record so re-entering never duplicates a building or a road.
import { state } from "../core/state.js";
import { TYPE } from "../core/types.js";
import { addLog } from "../core/event-log.js";
import { chunkId, isChunkCoordinate, CHUNK_SIZE } from "../world/coordinates.js";
import { frontierEnabled, sampleFrontier, frontierExploredAt } from "../world/frontier.js";
import {
    chunkBaseline, stepChunkBaseline, ensureRegionalChunk, materializeRegionalChunk, regionKeyForChunk, ensureRegionalState,
} from "./regional-simulation.js";
import { ensureWorldMap, recordFrontierZug } from "./world-map.js";
import { addResource } from "./resources.js";
import { createFrontierProvinceTask } from "./frontier-polities.js";
import { spawnEntity, canSpawnEntity, buildingOverlaps } from "../world/entities.js";
import { registerSettlementSeat } from "./settlement-owners.js";
import { layMaterializedRoad } from "./roads.js";

export const FRONTIER_MATERIALIZATION_VERSION = 1;
const QUEUE_LIMIT = 64;
const MAX_BUILDINGS_PER_CHUNK = 8;
const MAX_ROADS_PER_CHUNK = 32;
// Live villagers drawn from a chunk's recorded regional population. They are
// real, saved units, capped so a wide viewport never floods the mobile cap or
// the low-end frame budget while still giving a new court two builders.
export const FRONTIER_RESIDENT_CAP = 2;
// A Crown Zug is the visible, paid route for a population-0 frontier chunk to
// gain its first real builder without any free settler from a placed site.
export const FRONTIER_ZUG_COST = Object.freeze({ gold: 25, food: 10 });

const queue = [];
const queued = new Set();
const rosterRetryAt = new Map();
const ROSTER_NO_SPOT_RETRY_MS = 800;
const lastErrors = [];
let lastMaterializedKey = "";
let materializedThisSession = 0;
let processedThisSession = 0;

const clamp = (value, min = 0, max = 100) => Math.max(min, Math.min(max, Number.isFinite(Number(value)) ? Number(value) : min));
const finite = (value, fallback = 0) => Number.isFinite(Number(value)) ? Number(value) : fallback;

function hash32(seed, cx, cy, salt = 0) {
    let hash = (Number(seed) >>> 0) ^ Math.imul(Math.floor(cx) + 1, 0x9e3779b1) ^ Math.imul(Math.floor(cy) + 1, 0x85ebca6b);
    const text = String(salt);
    for (let i = 0; i < text.length; i++) {
        hash ^= text.charCodeAt(i);
        hash = Math.imul(hash, 0x01000193) >>> 0;
    }
    hash ^= hash >>> 16;
    hash = Math.imul(hash, 0x7feb352d) >>> 0;
    hash ^= hash >>> 15;
    return (hash >>> 0);
}

function unit(seed, cx, cy, salt = 0) {
    return hash32(seed, cx, cy, salt) / 0x100000000;
}

function dryTile(tx, ty) {
    try {
        const reading = sampleFrontier(tx + 0.5, ty + 0.5, state.worldOptions, { ground: true });
        const sea = Number(reading.sea) || Number(state.seaLevel) || 0.33;
        return (Number(reading.h) || 0) >= sea + 0.006 && (Number(reading.river) || 0) <= 0.45 && (Number(reading.lake) || 0) <= 0.3;
    } catch {
        return false;
    }
}

function insideChunk(tx, ty, cx, cy) {
    const ox = Math.floor(cx) * CHUNK_SIZE, oy = Math.floor(cy) * CHUNK_SIZE;
    return tx >= ox && ty >= oy && tx < ox + CHUNK_SIZE && ty < oy + CHUNK_SIZE;
}

function dryTileCandidates(cx, cy, originX, originY) {
    const ox = Math.floor(cx) * CHUNK_SIZE, oy = Math.floor(cy) * CHUNK_SIZE;
    const offsets = [
        [0, 0], [4, 0], [-4, 0], [0, 4], [0, -4], [4, 4], [-4, 4], [4, -4], [-4, -4],
        [2, 0], [-2, 0], [0, 2], [0, -2], [7, 0], [-7, 0], [0, 7], [0, -7],
        [8, 6], [-8, 6], [6, -8], [-6, -8], [10, 0], [-10, 0], [0, 10], [0, -10],
    ];
    const list = [];
    const seen = new Set();
    for (const [dx, dy] of offsets) {
        const tx = Math.floor(originX) + dx, ty = Math.floor(originY) + dy;
        if (!insideChunk(tx, ty, cx, cy)) continue;
        const key = tx + ":" + ty;
        if (seen.has(key)) continue;
        seen.add(key);
        list.push({ x: tx, y: ty });
    }
    // Deterministic fallback candidates inside the chunk.
    for (let i = 0; i < 24; i++) {
        const tx = ox + 3 + Math.floor(unit(Number(state.worldSeed) || 1, cx, cy, "mx:" + i) * 26);
        const ty = oy + 3 + Math.floor(unit(Number(state.worldSeed) || 1, cx, cy, "my:" + i) * 26);
        const key = tx + ":" + ty;
        if (seen.has(key)) continue;
        seen.add(key);
        list.push({ x: tx, y: ty });
    }
    return list;
}

function roadLine(from, to, cx, cy, type) {
    const laid = [];
    let x = Math.floor(from.x), y = Math.floor(from.y);
    const tx = Math.floor(to.x), ty = Math.floor(to.y);
    let guard = 0;
    while ((x !== tx || y !== ty) && guard < 48) {
        guard += 1;
        if (x !== tx) x += Math.sign(tx - x);
        else if (y !== ty) y += Math.sign(ty - y);
        if (!insideChunk(x, y, cx, cy)) break;
        if (x === tx && y === ty) break;
        const result = layMaterializedRoad(x, y, type);
        if (result.ok) laid.push({ x, y, type: result.type });
    }
    return laid;
}

function ensureMaterializedEntity(chunkRecord, province, role, type, x, y, rec) {
    const id = "fr-" + chunkRecord.cx + "-" + chunkRecord.cy + "-" + role;
    const existing = state.entities.find(entity => !entity.dead && entity.id === id);
    if (existing) return existing;
    if (!Number.isInteger(type) || !canSpawnEntity(type)) return null;
    const entity = spawnEntity(x, y, type);
    if (!entity) return null;
    entity.id = id;
    entity.construction = null;
    entity.footprintScale = 1;
    entity.hp = Math.max(1, Number(entity.hp) || 100);
    entity.maxHp = Math.max(entity.hp, Number(entity.maxHp) || entity.hp);
    entity.materialized = true;
    entity.materializedRole = role;
    entity.materializedChunk = chunkId(chunkRecord.cx, chunkRecord.cy);
    entity.materializedPolity = province?.id || rec.regionId;
    if (role === "seat" && (type === TYPE.KEEP || type === TYPE.TOWN_HALL)) {
        registerSettlementSeat(entity);
    }
    return entity;
}

function buildMaterializedRecord(rec, cx, cy, province, buildingRows, roadRows, seatId, seatName, residentNextIndex = rec.materialized?.residentNextIndex || 0, residentRoster = true) {
    return {
        version: FRONTIER_MATERIALIZATION_VERSION,
        appliedYear: Math.max(1, Math.floor(finite(rec.lastYear, state.year))),
        syncedYear: Math.max(0, Math.floor(finite(state.year, 1))),
        cx, cy,
        regionId: rec.regionId,
        polityId: province?.id || rec.materialized?.polityId || rec.regionId,
        seatId: seatId || null,
        seatName: seatName || "",
        biome: rec.materialized?.biome || chunkBaseline(cx, cy).biome,
        specialty: chunkBaseline(cx, cy).specialty,
        site: rec.materialized?.site || chunkBaseline(cx, cy).site,
        forest: rec.forest,
        forestCapacity: rec.forestCapacity,
        soil: rec.soil,
        fertility: rec.fertility,
        water: rec.resources.water,
        resources: { ...rec.resources },
        wildlife: { ...rec.wildlife },
        hazards: { ...rec.hazards },
        population: rec.population,
        prosperity: rec.prosperity,
        buildings: buildingRows,
        roads: roadRows,
        liveBuildings: buildingRows.length,
        liveRoads: roadRows.length,
        liveSeats: seatId ? 1 : 0,
        liveResidents: chunkResidentCount(cx, cy),
        residentNextIndex: Math.max(0, Math.floor(finite(residentNextIndex, 0))),
        residentRoster: residentRoster === true,
        livePopulation: Math.max(0, Math.round(rec.population)),
    };
}

function chunkResidentCount(cx, cy) {
    const key = chunkId(cx, cy);
    let count = 0;
    for (const entity of state.entities) {
        if (!entity || entity.dead || entity.type !== TYPE.VILLAGER) continue;
        if (entity.materializedRole === "resident" && entity.materializedChunk === key) count += 1;
    }
    return count;
}

// The next resident index is persisted on the materialised record and also
// recovered from any existing ids, including dead in-session units. A dead or
// saved-away resident is therefore never resurrected under its old identity;
// later population fills the roster with a fresh deterministic index.
function residentIndexForChunk(cx, cy, stored) {
    const prefix = "fr-" + cx + "-" + cy + "-resident-";
    let next = Math.max(0, Math.floor(finite(stored, 0)));
    for (const entity of state.entities) {
        const id = String(entity?.id || "");
        if (!id.startsWith(prefix)) continue;
        const index = Number(id.slice(prefix.length));
        if (Number.isSafeInteger(index) && index >= next) next = index + 1;
    }
    return next;
}

// The population in the regional ledger is the authority. Materialisation
// turns a bounded number of those existing residents into ordinary villagers
// with deterministic ids, so a site finds a real builder without ever creating
// a person just because a foundation was placed. Re-entry and save/load find
// the same ids and never add a second unit.
const RESIDENT_OFFSETS = [];
for (let oy = -6; oy <= 6; oy++) for (let ox = -6; ox <= 6; ox++) {
    if (ox === 0 && oy === 0) continue;
    RESIDENT_OFFSETS.push([ox, oy, ox * ox + oy * oy]);
}
RESIDENT_OFFSETS.sort((a, b) => a[2] - b[2] || a[1] - b[1] || a[0] - b[0]);

function frontierResidentSpots(job, homes, needed) {
    const { x, y, build } = job;
    const bases = homes.length
        ? homes.map(home => ({ x: Math.floor(Number(home.x)), y: Math.floor(Number(home.y)) }))
        : [{ x: Math.floor(Number(build.origin?.x ?? x * CHUNK_SIZE + 16)), y: Math.floor(Number(build.origin?.y ?? y * CHUNK_SIZE + 16)) }];
    if (build.origin && bases.length && (bases[0].x !== Math.floor(build.origin.x) || bases[0].y !== Math.floor(build.origin.y))) {
        bases.push({ x: Math.floor(build.origin.x), y: Math.floor(build.origin.y) });
    }
    const spots = [];
    const used = new Set();
    const accept = candidate => {
        if (spots.length >= needed) return true;
        const tx = candidate.x, ty = candidate.y;
        if (!insideChunk(tx, ty, x, y)) return false;
        const key = tx + ":" + ty;
        if (used.has(key)) return false;
        used.add(key);
        if (buildingOverlaps(tx, ty, TYPE.VILLAGER)) return false;
        if (state.entities.some(entity => !entity.dead && entity.type === TYPE.VILLAGER &&
            Math.floor(entity.x) === tx && Math.floor(entity.y) === ty)) return false;
        if (!dryTile(tx, ty)) return false;
        spots.push({ x: tx, y: ty });
        return spots.length >= needed;
    };
    if (homes.length) {
        for (const base of bases) {
            for (const [ox, oy] of RESIDENT_OFFSETS) {
                if (accept({ x: base.x + ox, y: base.y + oy })) return spots;
            }
        }
    }
    // A sparse chunk can have its centre under water while dry land lies
    // elsewhere. The shared deterministic candidate list finds it in bounded
    // steps; if no dry spot is free the roster stays open for a later retry.
    const originX = Math.floor(Number(build.origin?.x ?? x * CHUNK_SIZE + 16));
    const originY = Math.floor(Number(build.origin?.y ?? y * CHUNK_SIZE + 16));
    for (const candidate of dryTileCandidates(x, y, originX, originY)) {
        if (accept(candidate)) return spots;
    }
    return spots;
}

function spawnFrontierResident(job, index, home, spot, civicOrigin = "frontier-resident") {
    const { x, y, rec, province } = job;
    const id = "fr-" + x + "-" + y + "-resident-" + index;
    if (state.entities.some(entity => entity.id === id)) return null;
    const villager = spawnEntity(spot.x, spot.y, TYPE.VILLAGER, { id });
    if (!villager) return null;
    villager.materialized = true;
    villager.materializedRole = "resident";
    villager.materializedChunk = chunkId(x, y);
    villager.materializedPolity = province?.id || rec.regionId;
    villager.civicOrigin = civicOrigin;
    if (home) {
        villager.home = { x: home.x, y: home.y };
        villager.anchor = { x: home.x, y: home.y };
        villager.householdId = "house:" + home.x + ":" + home.y;
    } else {
        villager.home = { x: spot.x, y: spot.y };
        villager.anchor = { x: spot.x, y: spot.y };
    }
    villager.lastAgedYear = Math.max(1, Math.floor(finite(state.year, 1)));
    return villager;
}

function ensureFrontierResidents(job) {
    let nextIndex = residentIndexForChunk(job.x, job.y, job.rec.materialized?.residentNextIndex);
    job.nextResidentIndex = nextIndex;
    const target = Math.min(FRONTIER_RESIDENT_CAP, Math.max(0, Math.floor(finite(job.rec.population, 0))));
    const live = chunkResidentCount(job.x, job.y);
    const needed = Math.min(FRONTIER_RESIDENT_CAP, Math.max(0, target - live));
    if (needed <= 0) return { live, ready: live >= target, spawned: [] };
    if (!canSpawnEntity(TYPE.VILLAGER)) return { live, ready: false, spawned: [] };
    const homes = [];
    for (const row of job.build.buildingRows) {
        if (row.role !== "house" && row.role !== "house-2") continue;
        const home = state.entities.find(entity => !entity.dead && entity.id === row.id);
        if (home) homes.push(home);
    }
    // Find truly free dry tiles first. Never reuse one tile for two residents:
    // a chunk with only one free dry spot spawns one resident now and leaves
    // the roster incomplete so the remainder can arrive on a later pass.
    const spots = frontierResidentSpots(job, homes, needed);
    if (!spots.length) return { live, ready: false, spawned: [] };
    const spawned = [];
    for (const spot of spots) {
        if (!canSpawnEntity(TYPE.VILLAGER)) break;
        let index = null;
        while (nextIndex < 100000) {
            const candidate = nextIndex;
            const id = "fr-" + job.x + "-" + job.y + "-resident-" + candidate;
            if (state.entities.some(entity => entity.id === id)) {
                nextIndex += 1;
                continue;
            }
            index = candidate;
            break;
        }
        if (index === null) break;
        const home = homes.length ? homes[spawned.length % homes.length] : null;
        const villager = spawnFrontierResident(job, index, home, spot, job.residentCivicOrigin || "frontier-resident");
        if (!villager) break;
        nextIndex = index + 1;
        spawned.push(villager);
    }
    job.nextResidentIndex = nextIndex;
    const liveAfter = chunkResidentCount(job.x, job.y);
    return { live: liveAfter, ready: liveAfter >= target, spawned };
}

// Prepare one caught-up frontier chunk and finish it in small stages. Each
// advance call performs one bounded slice: one terrain sample of the cached
// five-point baseline, the regional record, the owning province, or the final
// buildings, roads and persisted record. A low-end pan therefore never pays
// the whole settlement cost in a single frame, and a frontier chunk still
// settles during a walk across the border.
// Older saves may carry a materialised chunk from before residents were
// materialised, or a roster marked complete by an older build even when an
// entity cap blocked the spawn. Readiness always counts the living residents
// in the chunk, never the stored count alone: a resident who dies during the
// same year leaves the stored count stale, so readiness must turn false at
// once and re-materialisation must replace the missing resident.
function residentRosterReady(rec) {
    const materialized = rec?.materialized;
    if (materialized?.residentRoster !== true) return false;
    const target = Math.min(FRONTIER_RESIDENT_CAP, Math.max(0, Math.floor(finite(rec.population, 0))));
    const cx = Number(rec?.cx ?? materialized.cx), cy = Number(rec?.cy ?? materialized.cy);
    if (!Number.isFinite(cx) || !Number.isFinite(cy)) return false;
    return chunkResidentCount(cx, cy) >= target;
}

function alreadyMaterialized(x, y) {
    const rec = state.regional?.chunks ? state.regional.chunks[chunkId(x, y)] : null;
    return Boolean(rec?.materialized) && rec.materialized.appliedYear >= Math.max(1, Math.floor(finite(state.year, 1))) && residentRosterReady(rec);
}

function prepareFrontierJob(x, y, force = false) {
    if (!isChunkCoordinate(x, y)) return null;
    if (!state.hasStarted) return null;
    if (!force) {
        const existing = state.regional?.chunks?.[chunkId(x, y)] || null;
        const year = Math.max(1, Math.floor(finite(state.year, 1)));
        if (existing?.materialized && existing.materialized.appliedYear >= year) {
            if (residentRosterReady(existing)) return { x, y, result: existing.materialized };
            // The settlement is already standing for this year; retry only the
            // incomplete resident roster instead of replanning its buildings.
            return { x, y, retry: true, stage: 0 };
        }
    }
    return { x, y, rec: null, baseline: null, province: null, stage: 0 };
}

function planFrontierBuild(job) {
    const { x, y, rec, baseline } = job;
    const province = job.province || null;
    const occupied = new Set();
    const buildingRows = [];
    const roadRows = [];
    const seed = Math.max(1, Math.floor(finite(state.worldSeed, 1)));
    job.build = {
        occupied, buildingRows, roadRows, plan: [], planIndex: 0, search: null, roadIndex: 0,
        seatId: rec.materialized?.seatId || null, seatName: rec.materialized?.seatName || "",
        isPowerCentre: false, origin: { x: x * CHUNK_SIZE + 16, y: y * CHUNK_SIZE + 16 },
    };
    // All five baseline samples (including the chunk centre) are water: this
    // is an open-water chunk with no population or court site. Record it
    // without probing dry-tile candidates. There is no habitable land to retry
    // for, so the empty resident roster is complete; a paid Crown Zug can
    // still target a player site on a dry coastal corner when one exists.
    if (Number(baseline.landRatio) <= 0) {
        rec.materialized = buildMaterializedRecord(rec, x, y, province, [], [], null, "", rec.materialized?.residentNextIndex || 0, true);
        job.result = rec.materialized;
        job.stage = 7;
        return;
    }

    // A province's power-centre chunk hosts its court settlement. Other dry
    // chunks with people host a smaller hamlet or works tied to the regional
    // specialty, so newly generated land is visibly inhabited.
    const centerChunkKey = province?.powerCenter
        ? chunkId(Math.floor(Number(province.powerCenter.x) / CHUNK_SIZE), Math.floor(Number(province.powerCenter.y) / CHUNK_SIZE))
        : null;
    const isPowerCentre = Boolean(province && centerChunkKey === chunkId(x, y));
    const seedSite = baseline.site && Number.isFinite(Number(baseline.site.x)) && Number.isFinite(Number(baseline.site.y))
        ? { x: Math.floor(baseline.site.x), y: Math.floor(baseline.site.y) } : { x: x * CHUNK_SIZE + 16, y: y * CHUNK_SIZE + 16 };
    let origin = seedSite && insideChunk(seedSite.x, seedSite.y, x, y) ? seedSite : { x: x * CHUNK_SIZE + 16, y: y * CHUNK_SIZE + 16 };
    if (isPowerCentre && Number.isFinite(Number(province.powerCenter.x)) && insideChunk(Math.floor(province.powerCenter.x), Math.floor(province.powerCenter.y), x, y)) {
        origin = { x: Math.floor(province.powerCenter.x), y: Math.floor(province.powerCenter.y) };
    }

    const roll = salt => unit(seed, x, y, salt);
    const specialty = baseline.specialtyKey;
    const wantsHamlet = rec.population >= 8 || rec.prosperity >= 44;
    const hamletRoll = roll("hamlet");
    const plan = [];
    const seatType = province?.ownerId === "crown" ? TYPE.TOWN_HALL : TYPE.KEEP;
    if (isPowerCentre) {
        plan.push({ role: "seat", type: seatType });
        plan.push({ role: "house", type: TYPE.HOUSE });
        plan.push({ role: "house-2", type: TYPE.HOUSE });
        plan.push({ role: "store", type: TYPE.WAREHOUSE });
        if (specialty === "agriculture" || rec.fertility >= 52) plan.push({ role: "farm", type: TYPE.FARM });
        if (specialty === "timber") plan.push({ role: "works", type: TYPE.SAWMILL });
        else if (specialty === "stone" || specialty === "ore" || specialty === "coal") plan.push({ role: "works", type: TYPE.QUARRY });
        else if (specialty === "fish" || specialty === "water") plan.push({ role: "works", type: TYPE.MARKET });
        else if (rec.population >= 20) plan.push({ role: "works", type: TYPE.MARKET });
    } else if (wantsHamlet && hamletRoll < 0.82) {
        plan.push({ role: "house", type: TYPE.HOUSE });
        if (specialty === "timber" || rec.forest >= 45) plan.push({ role: "works", type: TYPE.FORESTER });
        else if (specialty === "stone" || specialty === "ore" || specialty === "coal") plan.push({ role: "works", type: TYPE.QUARRY });
        else plan.push({ role: "farm", type: TYPE.FARM });
        if (rec.population >= 24) plan.push({ role: "house-2", type: TYPE.HOUSE });
    }
    job.build.origin = origin;
    job.build.isPowerCentre = isPowerCentre;
    job.build.plan = plan.slice(0, MAX_BUILDINGS_PER_CHUNK);
    job.stage = 4;
}

function placeNextFrontierBuilding(job) {
    const { x, y, rec } = job;
    const province = job.province || null;
    const build = job.build;
    if (build.planIndex >= build.plan.length) {
        job.stage = 5;
        return false;
    }
    const entry = build.plan[build.planIndex];
    if (!build.search) build.search = { candidates: dryTileCandidates(x, y, build.origin.x, build.origin.y), cursor: 0 };
    const search = build.search;
    while (search.cursor < search.candidates.length) {
        const candidate = search.candidates[search.cursor];
        const key = candidate.x + ":" + candidate.y;
        if (build.occupied.has(key)) { search.cursor += 1; continue; }
        search.cursor += 1;
        // One terrain probe per frame. The remaining candidates stay queued
        // for the next frames, so a coastal chunk never pays 40 probes at once.
        if (!dryTile(candidate.x, candidate.y)) return false;
        if (buildingOverlaps(candidate.x, candidate.y, entry.type)) return false;
        build.occupied.add(key);
        const entity = ensureMaterializedEntity(rec, province, entry.role, entry.type, candidate.x, candidate.y, rec);
        if (entity) {
            // Existing entities keep their saved position; deterministic placement is
            // only used when a building is first created.
            const ex = Math.floor(Number(entity.x)), ey = Math.floor(Number(entity.y));
            build.buildingRows.push({ id: entity.id, type: entry.type, x: ex, y: ey, role: entry.role });
            if (entry.role === "seat") {
                build.seatId = entity.id;
                build.seatName = province?.powerCenter?.x === ex && province?.powerCenter?.y === ey
                    ? province.powerCenter.name
                    : (province ? province.name + " Court" : "Frontier Court");
            }
        }
        build.planIndex += 1;
        build.search = null;
        return false;
    }
    build.planIndex += 1;
    build.search = null;
    return false;
}

function layNextFrontierRoad(job) {
    const { x, y, rec } = job;
    const build = job.build;
    if (build.buildingRows.length < 2) {
        job.stage = 6;
        return false;
    }
    const seat = build.buildingRows.find(row => row.role === "seat") || build.buildingRows[0];
    const roadType = rec.prosperity >= 58 ? "gravel" : "dirt";
    while (build.roadIndex < build.buildingRows.length) {
        const row = build.buildingRows[build.roadIndex++];
        if (row === seat) continue;
        for (const tile of roadLine(seat, row, x, y, roadType)) {
            const key = tile.x + ":" + tile.y;
            if (!build.occupied.has(key)) build.occupied.add(key);
            if (!build.roadRows.some(existing => existing.x === tile.x && existing.y === tile.y)) build.roadRows.push(tile);
        }
        if (build.roadRows.length >= MAX_ROADS_PER_CHUNK) build.roadIndex = build.buildingRows.length;
        return false;
    }
    job.stage = 6;
    return false;
}

function completeFrontierJob(job) {
    const { x, y, rec, province } = job;
    const build = job.build;
    if (province && build.isPowerCentre && build.seatId) {
        province.materializedSeatId = build.seatId;
        province.materializedChunk = chunkId(x, y);
        province.materializedYear = Math.max(1, Math.floor(finite(state.year, 1)));
    }
    const residents = ensureFrontierResidents(job);
    build.liveResidents = residents.live;
    rec.materialized = buildMaterializedRecord(rec, x, y, province, build.buildingRows, build.roadRows, build.seatId, build.seatName, job.nextResidentIndex, residents.ready);
    // Count what is really standing in the chunk, including player-built
    // houses, sites and extra roads that are not part of the regional plan.
    syncFrontierChunkToRegional(x, y);
    lastMaterializedKey = chunkId(x, y);
    materializedThisSession += 1;
    if (build.buildingRows.length > 0 || build.roadRows.length > 0) {
        addLog("FRONTIER SETTLEMENT MATERIALISED · " + chunkId(x, y).toUpperCase() + " · " + build.buildingRows.length + " BUILDINGS · " + build.roadRows.length + " ROAD TILES · " + (build.liveResidents || 0) + " RESIDENTS", "#9fc5e8", "frontier");
    }
    job.result = rec.materialized;
    job.stage = 7;
    return true;
}

function retryFrontierResidents(x, y) {
    const rec = state.regional?.chunks?.[chunkId(x, y)] || null;
    if (!rec?.materialized) return null;
    const province = (Array.isArray(state.worldMap?.frontierProvinces) ? state.worldMap.frontierProvinces : [])
        .find(row => row && row.id === rec.materialized.polityId) || null;
    const buildingRows = Array.isArray(rec.materialized.buildings) ? rec.materialized.buildings : [];
    const job = {
        x, y, rec, province, retry: true, stage: 6,
        build: {
            buildingRows,
            roadRows: Array.isArray(rec.materialized.roads) ? rec.materialized.roads : [],
            seatId: rec.materialized.seatId || null,
            seatName: rec.materialized.seatName || "",
            isPowerCentre: false,
            origin: rec.materialized.site || { x: x * CHUNK_SIZE + 16, y: y * CHUNK_SIZE + 16 },
        },
    };
    const before = chunkResidentCount(x, y);
    const result = ensureFrontierResidents(job);
    rec.materialized.liveResidents = result.live;
    rec.materialized.residentNextIndex = Math.max(0, Math.floor(finite(job.nextResidentIndex, rec.materialized.residentNextIndex || 0)));
    rec.materialized.residentRoster = result.ready;
    syncFrontierChunkToRegional(x, y);
    const after = chunkResidentCount(x, y);
    if (after > before) {
        addLog("FRONTIER RESIDENTS ARRIVED · " + chunkId(x, y).toUpperCase() + " · +" + (after - before), "#9fc5e8", "frontier");
    }
    return rec.materialized;
}

function frontierZugTargetSite(province) {
    const region = province?.id || "";
    let best = null;
    for (const entity of state.entities) {
        if (!entity || entity.dead || !entity.construction || !(Number(entity.construction.stage) < 3)) continue;
        const cx = Math.floor(Number(entity.x) / CHUNK_SIZE), cy = Math.floor(Number(entity.y) / CHUNK_SIZE);
        if (!isChunkCoordinate(cx, cy)) continue;
        if (regionKeyForChunk(cx, cy) !== region) continue;
        const key = chunkId(cx, cy);
        const stage = Number(entity.construction.stage) || 0;
        const id = String(entity.id || "");
        if (!best || stage < best.stage || (stage === best.stage && (key < best.key || (key === best.key && id < best.id)))) {
            best = { cx, cy, key, stage, id, site: entity };
        }
    }
    return best;
}

// A Crown Zug is the visible paid route into a frontier chunk whose recorded
// population cannot supply a builder. It prefers a waiting player site in the
// province, otherwise the province court, and spawns one persistent resident
// with deterministic identity, pays gold and food, and records the movement in
// the regional migration ledger and world-map history. A blocked Zug leaves the
// chunk, treasury and resident index untouched.
export function sponsorFrontierZug(provinceId) {
    if (!state.hasStarted) return { ok: false, reason: "realm-not-started" };
    const map = ensureWorldMap();
    const id = String(provinceId || "").trim();
    const province = (Array.isArray(map.frontierProvinces) ? map.frontierProvinces : []).find(row => row && row.id === id) || null;
    if (!province) return { ok: false, reason: "unknown-frontier-province" };
    const cost = FRONTIER_ZUG_COST;
    if ((Number(state.resources?.gold) || 0) < cost.gold) return { ok: false, reason: "not-enough-gold" };
    if ((Number(state.resources?.food) || 0) < cost.food) return { ok: false, reason: "not-enough-food" };
    const targetSite = frontierZugTargetSite(province);
    const centre = province.powerCenter || {};
    const cx = targetSite ? targetSite.cx : Math.floor(Number(centre.x) / CHUNK_SIZE);
    const cy = targetSite ? targetSite.cy : Math.floor(Number(centre.y) / CHUNK_SIZE);
    if (!isChunkCoordinate(cx, cy)) return { ok: false, reason: "unknown-frontier-chunk" };
    const key = chunkId(cx, cy);
    // A failed Zug must not materialise a chunk or its recorded residents as a
    // side effect. Check the resident and entity caps before touching the chunk.
    const existingRec = state.regional?.chunks?.[key] || null;
    const recorded = existingRec ? existingRec.population : chunkBaseline(cx, cy).population;
    if (Math.min(FRONTIER_RESIDENT_CAP, Math.max(0, Math.floor(finite(recorded, 0)))) >= FRONTIER_RESIDENT_CAP
        || chunkResidentCount(cx, cy) >= FRONTIER_RESIDENT_CAP) {
        return { ok: false, reason: "frontier-resident-cap" };
    }
    if (!canSpawnEntity(TYPE.VILLAGER)) return { ok: false, reason: "population-cap" };
    materializeFrontierChunk(cx, cy);
    let rec = state.regional?.chunks?.[key] || ensureRegionalChunk(cx, cy, state.year);
    if (!rec) return { ok: false, reason: "frontier-chunk-unavailable" };
    if (!rec.materialized) {
        materializeFrontierChunk(cx, cy, { force: true });
        rec = state.regional?.chunks?.[key] || rec;
    }
    if (!rec.materialized) return { ok: false, reason: "frontier-chunk-unavailable" };
    const beforeLive = chunkResidentCount(cx, cy);
    if (beforeLive >= FRONTIER_RESIDENT_CAP) return { ok: false, reason: "frontier-resident-cap" };
    if (!canSpawnEntity(TYPE.VILLAGER)) return { ok: false, reason: "population-cap" };
    const prevPopulation = Math.max(0, Math.floor(finite(rec.population, 0)));
    const prevMigrated = Math.max(0, Math.floor(finite(rec.migrated, 0)));
    const populationAfter = Math.min(100000, Math.max(prevPopulation, beforeLive) + 1);
    // Ask the regular roster pass for exactly one new arrival this action.
    rec.population = Math.min(FRONTIER_RESIDENT_CAP, beforeLive + 1);
    const buildingRows = Array.isArray(rec.materialized.buildings) ? rec.materialized.buildings : [];
    const recordSite = rec.materialized.site;
    const origin = targetSite
        ? { x: Math.floor(Number(targetSite.site.x)), y: Math.floor(Number(targetSite.site.y)) }
        : (recordSite && Number.isFinite(Number(recordSite.x)) && Number.isFinite(Number(recordSite.y))
            ? { x: Math.floor(Number(recordSite.x)), y: Math.floor(Number(recordSite.y)) }
            : { x: Math.floor(Number(centre.x) || cx * CHUNK_SIZE + 16), y: Math.floor(Number(centre.y) || cy * CHUNK_SIZE + 16) });
    const job = {
        x: cx, y: cy, rec, province, residentCivicOrigin: "paid-zug",
        build: {
            buildingRows,
            roadRows: Array.isArray(rec.materialized.roads) ? rec.materialized.roads : [],
            seatId: rec.materialized.seatId || null,
            seatName: rec.materialized.seatName || "",
            isPowerCentre: false,
            origin,
        },
    };
    const result = ensureFrontierResidents(job);
    if (!result.spawned.length) {
        rec.population = prevPopulation;
        rec.migrated = prevMigrated;
        return { ok: false, reason: "no-dry-resident-spot" };
    }
    const spawned = result.spawned[0];
    spawned.civicOrigin = "paid-zug";
    rec.population = populationAfter;
    rec.migrated = prevMigrated + 1;
    rec.materialized.residentNextIndex = Math.max(0, Math.floor(finite(job.nextResidentIndex, rec.materialized.residentNextIndex || 0)));
    syncFrontierChunkToRegional(cx, cy);
    const liveNow = chunkResidentCount(cx, cy);
    const target = Math.min(FRONTIER_RESIDENT_CAP, Math.max(0, Math.floor(finite(rec.population, 0))));
    rec.materialized.liveResidents = liveNow;
    rec.materialized.residentRoster = liveNow >= target;
    rec.materialized.population = Math.max(Number(rec.materialized.population) || 0, rec.population);
    rec.materialized.livePopulation = Math.max(Number(rec.materialized.livePopulation) || 0, rec.population);
    addResource("gold", -cost.gold);
    addResource("food", -cost.food);
    const regional = ensureRegionalState();
    if (Array.isArray(regional.migrations)) {
        regional.migrations.unshift({
            year: Math.max(1, Math.floor(finite(state.year, 1))),
            from: "crown-zug",
            to: key,
            species: "settlers",
            count: 1,
        });
        if (regional.migrations.length > 16) regional.migrations.length = 16;
        regional.totals.migrations = Math.max(0, Math.floor(finite(regional.totals.migrations, 0))) + 1;
    }
    const summary = "Crown Zug reached " + key + " with one paid settler (" + cost.gold + " gold, " + cost.food + " food).";
    recordFrontierZug(province.id, summary);
    addLog("FRONTIER ZUG · " + String(province.name || province.id).toUpperCase() + " → " + key.toUpperCase() + " · 1 SETTLER · " + cost.gold + " GOLD · " + cost.food + " FOOD", "#9fc5e8", "frontier");
    return {
        ok: true,
        message: "CROWN ZUG · " + String(province.name || province.id).toUpperCase() + " · 1 SETTLER → " + key.toUpperCase(),
        provinceId: province.id,
        chunkId: key,
        residentId: spawned.id,
        cost: { ...cost },
    };
}

function stepFrontierJob(job) {
    if (job.retry) {
        const result = retryFrontierResidents(job.x, job.y);
        if (!result) {
            job.skipped = true;
            return true;
        }
        job.result = result;
        job.stage = 7;
        return true;
    }
    if (job.stage === 0) {
        if (alreadyMaterialized(job.x, job.y)) { job.skipped = true; return true; }
        const step = stepChunkBaseline(job.x, job.y);
        if (!step.done) return false;
        job.baseline = step.value;
        job.stage = 1;
        return false;
    }
    if (job.stage === 1) {
        if (alreadyMaterialized(job.x, job.y)) { job.skipped = true; return true; }
        const rec = materializeRegionalChunk(job.x, job.y);
        if (!rec) { job.skipped = true; return true; }
        job.rec = rec;
        job.stage = 2;
        return false;
    }
    if (job.stage === 2) {
        if (!job.provinceTask) job.provinceTask = createFrontierProvinceTask(ensureWorldMap(), job.x, job.y, state.year);
        const province = job.provinceTask.step();
        if (!job.provinceTask.done) return false;
        job.province = province;
        job.provinceTask = null;
        job.stage = 3;
        return false;
    }
    if (job.stage === 3) {
        if (alreadyMaterialized(job.x, job.y)) {
            job.result = state.regional.chunks[chunkId(job.x, job.y)].materialized;
            job.skipped = true;
            return true;
        }
        planFrontierBuild(job);
        return job.stage === 7;
    }
    if (job.stage === 4) return placeNextFrontierBuilding(job);
    if (job.stage === 5) return layNextFrontierRoad(job);
    if (job.stage === 6) return completeFrontierJob(job);
    return true;
}

// Turn one caught-up regional chunk into live places. Idempotent: deterministic
// ids and existing road tiles mean calling it again after reload never adds a
// duplicate entity, seat or road.
export function materializeFrontierChunk(cx, cy, { force = false } = {}) {
    const x = Math.floor(Number(cx)), y = Math.floor(Number(cy));
    const job = prepareFrontierJob(x, y, force);
    if (!job) return null;
    if (job.result) return job.result;
    let guard = 0;
    while (!stepFrontierJob(job) && guard++ < 2048) { /* run stages synchronously */ }
    if (job.skipped) return job.rec?.materialized || state.regional?.chunks?.[chunkId(x, y)]?.materialized || null;
    return job.result || job.rec?.materialized || null;
}

// Fold live player changes back into the regional ledger when a chunk leaves
// memory. The abstract yearly pass then resumes from this year without ever
// simulating the chunk twice or erasing what the player built.
export function syncFrontierChunkToRegional(cx, cy) {
    const x = Math.floor(Number(cx)), y = Math.floor(Number(cy));
    if (!isChunkCoordinate(x, y)) return null;
    const rec = ensureRegionalChunk(x, y, state.year);
    if (!rec) return null;
    const ox = x * CHUNK_SIZE, oy = y * CHUNK_SIZE;
    let buildings = 0, seats = 0, roads = 0;
    for (const entity of state.entities) {
        if (!entity || entity.dead) continue;
        const ex = Math.floor(Number(entity.x)), ey = Math.floor(Number(entity.y));
        if (ex < ox || ey < oy || ex >= ox + CHUNK_SIZE || ey >= oy + CHUNK_SIZE) continue;
        if (typeof entity.isBuilding === "function" && entity.isBuilding()) buildings += 1;
    }
    for (const seat of Array.isArray(state.settlements?.seats) ? state.settlements.seats : []) {
        const sx = Math.floor(Number(seat?.x)), sy = Math.floor(Number(seat?.y));
        if (sx >= ox && sy >= oy && sx < ox + CHUNK_SIZE && sy < oy + CHUNK_SIZE) seats += 1;
    }
    const tiles = state.roads?.tiles && typeof state.roads.tiles === "object" ? state.roads.tiles : {};
    for (const key of Object.keys(tiles)) {
        const parts = key.split(":");
        const tx = Math.floor(Number(parts[0])), ty = Math.floor(Number(parts[1]));
        if (tx >= ox && ty >= oy && tx < ox + CHUNK_SIZE && ty < oy + CHUNK_SIZE) roads += 1;
    }
    const year = Math.max(1, Math.floor(finite(state.year, 1)));
    rec.lastYear = Math.max(rec.lastYear, year);
    const liveResidents = chunkResidentCount(x, y);
    // Living, saved residents are part of the chunk population; the abstract
    // yearly pass may never erase them from the ledger.
    rec.population = Math.max(rec.population, liveResidents);
    if (rec.materialized) {
        rec.materialized.syncedYear = year;
        rec.materialized.liveBuildings = buildings;
        rec.materialized.liveRoads = roads;
        rec.materialized.liveSeats = seats;
        rec.materialized.liveResidents = liveResidents;
        const target = Math.min(FRONTIER_RESIDENT_CAP, Math.max(0, Math.floor(finite(rec.population, 0))));
        rec.materialized.residentRoster = liveResidents >= target;
        rec.materialized.population = Math.max(rec.materialized.population || 0, rec.population);
        rec.materialized.livePopulation = Math.max(rec.materialized.livePopulation || 0, rec.population + buildings * 2, liveResidents);
    }
    return rec;
}

export function queueFrontierMaterialization(cx, cy) {
    const x = Math.floor(Number(cx)), y = Math.floor(Number(cy));
    if (!isChunkCoordinate(x, y) || !frontierEnabled()) return false;
    if (x >= 0 && y >= 0 && (x + 1) * CHUNK_SIZE <= (Number(state.worldW) || 0) && (y + 1) * CHUNK_SIZE <= (Number(state.worldH) || 0)) return false;
    if (!frontierExploredAt(x * CHUNK_SIZE + CHUNK_SIZE / 2, y * CHUNK_SIZE + CHUNK_SIZE / 2) && !state.frontier?.chunks?.has(chunkId(x, y))) return false;
    const key = chunkId(x, y);
    if (queued.has(key) || queue.length >= QUEUE_LIMIT) return false;
    const existing = state.regional?.chunks?.[key];
    const year = Math.max(1, Math.floor(finite(state.year, 1)));
    if (existing?.materialized?.appliedYear >= year && residentRosterReady(existing)) return false;
    if (existing?.materialized?.appliedYear >= year && !residentRosterReady(existing)) {
        // A roster blocked by the entity cap stays pending, but do not spin the
        // visible scan while no villager can spawn; it retries when a slot frees.
        // Retries stay deterministic and never skip a resident index unless a
        // spawn succeeds. A roster with no free dry spot backs off briefly so a busy viewport
        // does not resample terrain every scan while the tiles stay blocked.
        if (!canSpawnEntity(TYPE.VILLAGER)) return false;
        const now = monotonicNow();
        if ((rosterRetryAt.get(key) || 0) > now) return false;
        rosterRetryAt.set(key, now + ROSTER_NO_SPOT_RETRY_MS);
    }
    queued.add(key);
    queue.push({ cx: x, cy: y, key });
    return true;
}

const VISIBLE_SCAN_CELLS = 8;
const VISIBLE_SCAN_BUDGET_MS = 1.2;
let visibleScan = { key: "", at: -Infinity, cells: [], index: 0 };

const monotonicNow = () => typeof performance !== "undefined" && typeof performance.now === "function" ? performance.now() : Date.now();

// Re-check the chunks currently on screen when the camera or the year moves.
// A chunk whose canvas is still cached never fires `created` again, so without
// this pass re-entering it after time away would leave its live state stale.
// The scan is resumable and budgeted: a wide landscape view can cover a 12x12
// frontier grid, and testing every chunk in one frame was a long task during
// a low-end pan. The caller only invokes this while the camera rests; newly
// rendered chunks are queued directly by the chunk streamer observer.
export function queueVisibleFrontierMaterialization(force = false) {
    if (!state.hasStarted || !frontierEnabled()) return 0;
    const canvas = state.canvas;
    const width = Number(canvas?.width) || 0, height = Number(canvas?.height) || 0;
    if (!(width > 0) || !(height > 0)) return 0;
    const now = monotonicNow();
    const zoom = Math.max(0.001, finite(state.zoom, 1));
    const cell = 48 * zoom;
    const camX = finite(state.camera?.x, 0), camY = finite(state.camera?.y, 0);
    const left = Math.floor(camX / cell / CHUNK_SIZE);
    const top = Math.floor(camY / cell / CHUNK_SIZE);
    const right = Math.floor((camX + width) / cell / CHUNK_SIZE);
    const bottom = Math.floor((camY + height) / cell / CHUNK_SIZE);
    const year = Math.max(1, Math.floor(finite(state.year, 1)));
    const key = left + "," + top + "," + right + "," + bottom + "," + year;
    if (force || key !== visibleScan.key) {
        const cells = [];
        const maxX = Math.min(right, left + 11);
        const maxY = Math.min(bottom, top + 11);
        for (let cx = left; cx <= maxX; cx++) {
            for (let cy = top; cy <= maxY; cy++) cells.push([cx, cy]);
        }
        visibleScan = { key, at: now, cells, index: 0 };
    } else if (visibleScan.index >= visibleScan.cells.length) {
        if (now - visibleScan.at < 400) return 0;
        visibleScan.at = now;
        visibleScan.index = 0;
    }
    let added = 0;
    let scanned = 0;
    while (visibleScan.index < visibleScan.cells.length && scanned < VISIBLE_SCAN_CELLS) {
        const [cx, cy] = visibleScan.cells[visibleScan.index++];
        scanned += 1;
        if (queueFrontierMaterialization(cx, cy)) added += 1;
        if (monotonicNow() - now > VISIBLE_SCAN_BUDGET_MS) break;
    }
    return added;
}

// Called once per rendered frame by the chunk streamer. One chunk per call is
// enough for a visible viewport and keeps the catch-up off the frame budget.
let pendingJob = null;

export function advanceFrontierMaterialization(budgetMs = 1.4) {
    if ((!queue.length && !pendingJob) || !state.hasStarted || !frontierEnabled()) return 0;
    const started = monotonicNow();
    let processed = 0;
    while (true) {
        if (!pendingJob) {
            if (!queue.length) break;
            const item = queue.shift();
            queued.delete(item.key);
            try {
                const job = prepareFrontierJob(item.cx, item.cy);
                if (!job) continue;
                if (job.result) {
                    processed += 1;
                    processedThisSession += 1;
                    break;
                }
                pendingJob = job;
                // Preparing the baseline is one frame's slice. Wait for the
                // next frame before resolving the province and finishing.
                if (monotonicNow() - started > budgetMs) break;
            } catch (error) {
                lastErrors.push({ key: item.key, message: String(error?.message || error) });
                if (lastErrors.length > 6) lastErrors.shift();
                processed += 1;
                continue;
            }
        }
        try {
            const finished = stepFrontierJob(pendingJob);
            if (finished) {
                const skipped = pendingJob.skipped === true;
                pendingJob = null;
                if (!skipped) {
                    processed += 1;
                    processedThisSession += 1;
                }
            }
        } catch (error) {
            lastErrors.push({ key: chunkId(pendingJob.x, pendingJob.y), message: String(error?.message || error) });
            if (lastErrors.length > 6) lastErrors.shift();
            pendingJob = null;
            processed += 1;
        }
        if (processed > 0) break;
        if (monotonicNow() - started > budgetMs) break;
    }
    return processed;
}

export function resetFrontierMaterializationQueue() {
    queue.length = 0;
    queued.clear();
    rosterRetryAt.clear();
    pendingJob = null;
    visibleScan = { key: "", at: -Infinity, cells: [], index: 0 };
    lastErrors.length = 0;
    lastMaterializedKey = "";
    materializedThisSession = 0;
    processedThisSession = 0;
}

export function frontierMaterializationSnapshot() {
    const chunks = state.regional?.chunks && typeof state.regional.chunks === "object" ? Object.values(state.regional.chunks) : [];
    const rows = chunks.map(rec => rec?.materialized).filter(Boolean);
    let buildings = 0, roads = 0, seats = 0, population = 0;
    for (const row of rows) {
        buildings += row.liveBuildings || row.buildings?.length || 0;
        roads += row.liveRoads || row.roads?.length || 0;
        seats += row.liveSeats || (row.seatId ? 1 : 0);
        population += row.livePopulation || row.population || 0;
    }
    return {
        version: FRONTIER_MATERIALIZATION_VERSION,
        materializedChunks: rows.length,
        buildings, roads, seats, population,
        queued: queue.length,
        lastKey: lastMaterializedKey,
        materializedThisSession,
        processedThisSession,
        errors: lastErrors.slice(-3).map(row => ({ ...row })),
        trackedChunks: chunks.length,
    };
}

// Deterministic per-chunk lookup used by resource geography and terrain. The
// live regional record is the authority once a chunk has been simulated or
// materialised; before that the caller gets the pure seed baseline.
export function materializedFrontierRecord(cx, cy) {
    const key = chunkId(Math.floor(cx), Math.floor(cy));
    const rec = state.regional?.chunks?.[key] || null;
    return rec && rec.materialized ? rec.materialized : null;
}
