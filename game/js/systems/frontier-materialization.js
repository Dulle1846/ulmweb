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
    chunkBaseline, ensureRegionalChunk, materializeRegionalChunk, regionKeyForChunk,
} from "./regional-simulation.js";
import { ensureWorldMap } from "./world-map.js";
import { discoverFrontierPolities, ensureFrontierProvinceForChunk } from "./frontier-polities.js";
import { spawnEntity, canSpawnEntity, buildingOverlaps } from "../world/entities.js";
import { registerSettlementSeat } from "./settlement-owners.js";
import { layMaterializedRoad } from "./roads.js";

export const FRONTIER_MATERIALIZATION_VERSION = 1;
const QUEUE_LIMIT = 64;
const MAX_BUILDINGS_PER_CHUNK = 8;
const MAX_ROADS_PER_CHUNK = 32;

const queue = [];
const queued = new Set();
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

function findDryTile(cx, cy, originX, originY, occupied, type) {
    const ox = Math.floor(cx) * CHUNK_SIZE, oy = Math.floor(cy) * CHUNK_SIZE;
    const offsets = [
        [0, 0], [4, 0], [-4, 0], [0, 4], [0, -4], [4, 4], [-4, 4], [4, -4], [-4, -4],
        [2, 0], [-2, 0], [0, 2], [0, -2], [7, 0], [-7, 0], [0, 7], [0, -7],
        [8, 6], [-8, 6], [6, -8], [-6, -8], [10, 0], [-10, 0], [0, 10], [0, -10],
    ];
    for (const [dx, dy] of offsets) {
        const tx = Math.floor(originX) + dx, ty = Math.floor(originY) + dy;
        if (!insideChunk(tx, ty, cx, cy)) continue;
        if (occupied.has(tx + ":" + ty)) continue;
        if (!dryTile(tx, ty)) continue;
        if (buildingOverlaps(tx, ty, type)) continue;
        occupied.add(tx + ":" + ty);
        return { x: tx, y: ty };
    }
    // Deterministic fallback scan inside the chunk.
    for (let i = 0; i < 24; i++) {
        const tx = ox + 3 + Math.floor(unit(Number(state.worldSeed) || 1, cx, cy, "mx:" + i) * 26);
        const ty = oy + 3 + Math.floor(unit(Number(state.worldSeed) || 1, cx, cy, "my:" + i) * 26);
        if (occupied.has(tx + ":" + ty) || !dryTile(tx, ty)) continue;
        if (buildingOverlaps(tx, ty, type)) continue;
        occupied.add(tx + ":" + ty);
        return { x: tx, y: ty };
    }
    return null;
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

function provinceForChunk(rec, cx, cy) {
    const map = ensureWorldMap();
    if (!map) return null;
    discoverFrontierPolities(map, state.year);
    let province = map.frontierProvinces.find(row => row.id === rec.regionId) || null;
    if (!province) {
        // Direct materialisation (tests, or the first frame after a jump) must
        // still resolve the region that owns this chunk.
        ensureFrontierProvinceForChunk(map, cx, cy, state.year);
        province = map.frontierProvinces.find(row => row.id === rec.regionId) || null;
    }
    return province;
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

function buildMaterializedRecord(rec, cx, cy, province, buildingRows, roadRows, seatId, seatName) {
    return {
        version: FRONTIER_MATERIALIZATION_VERSION,
        appliedYear: Math.max(1, Math.floor(finite(rec.lastYear, state.year))),
        syncedYear: Math.max(0, Math.floor(finite(state.year, 1))),
        cx, cy,
        regionId: rec.regionId,
        polityId: province?.id || rec.regionId,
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
        livePopulation: Math.max(0, Math.round(rec.population)),
    };
}

// Turn one caught-up regional chunk into live places. Idempotent: deterministic
// ids and existing road tiles mean calling it again after reload never adds a
// duplicate entity, seat or road.
export function materializeFrontierChunk(cx, cy, { force = false } = {}) {
    const x = Math.floor(Number(cx)), y = Math.floor(Number(cy));
    if (!isChunkCoordinate(x, y)) return null;
    if (!state.hasStarted) return null;
    if (!force && state.regional?.chunks && state.regional.chunks[chunkId(x, y)]?.materialized?.appliedYear >= Math.max(1, Math.floor(finite(state.year, 1)))) {
        return state.regional.chunks[chunkId(x, y)].materialized;
    }
    const rec = materializeRegionalChunk(x, y);
    if (!rec) return null;
    const baseline = chunkBaseline(x, y);
    const province = provinceForChunk(rec, x, y);
    const seed = Math.max(1, Math.floor(finite(state.worldSeed, 1)));
    const occupied = new Set();
    const buildingRows = [];
    const roadRows = [];
    // All five baseline samples (including the chunk centre) are water: this
    // is an open-water chunk with no population or court site. Record it
    // without probing dozens of dry-tile candidates, which made the first
    // frontier crossing a long task.
    if (Number(baseline.landRatio) <= 0) {
        rec.materialized = buildMaterializedRecord(rec, x, y, province, [], [], null, "");
        return rec.materialized;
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
    if (!dryTile(origin.x, origin.y)) {
        const scanned = findDryTile(x, y, origin.x, origin.y, new Set(), TYPE.HOUSE);
        if (!scanned) {
            // Entire chunk is open water; keep the atmospheric record only.
            rec.materialized = buildMaterializedRecord(rec, x, y, province, [], [], null, "");
            return rec.materialized;
        }
        origin = scanned;
        occupied.add(origin.x + ":" + origin.y);
    } else {
        occupied.add(origin.x + ":" + origin.y);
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

    let seatId = rec.materialized?.seatId || null;
    let seatName = rec.materialized?.seatName || "";
    for (const entry of plan.slice(0, MAX_BUILDINGS_PER_CHUNK)) {
        const spot = entry.role === "seat" && dryTile(origin.x, origin.y)
            ? origin : findDryTile(x, y, origin.x, origin.y, occupied, entry.type);
        if (!spot) continue;
        if (entry.role === "seat" && !dryTile(spot.x, spot.y)) continue;
        const entity = ensureMaterializedEntity(rec, province, entry.role, entry.type, spot.x, spot.y, rec);
        if (!entity) continue;
        // Existing entities keep their saved position; deterministic placement is
        // only used when a building is first created.
        const ex = Math.floor(Number(entity.x)), ey = Math.floor(Number(entity.y));
        buildingRows.push({ id: entity.id, type: entry.type, x: ex, y: ey, role: entry.role });
        if (entry.role === "seat") {
            seatId = entity.id;
            seatName = province?.powerCenter?.x === ex && province?.powerCenter?.y === ey
                ? province.powerCenter.name
                : (province ? province.name + " Court" : "Frontier Court");
        }
    }

    const roadType = rec.prosperity >= 58 ? "gravel" : "dirt";
    if (buildingRows.length >= 2) {
        const seat = buildingRows.find(row => row.role === "seat") || buildingRows[0];
        for (const row of buildingRows) {
            if (row === seat) continue;
            for (const tile of roadLine(seat, row, x, y, roadType)) {
                const key = tile.x + ":" + tile.y;
                if (!occupied.has(key)) occupied.add(key);
                if (!roadRows.some(existing => existing.x === tile.x && existing.y === tile.y)) roadRows.push(tile);
            }
            if (roadRows.length >= MAX_ROADS_PER_CHUNK) break;
        }
    }

    if (province && isPowerCentre && seatId) {
        province.materializedSeatId = seatId;
        province.materializedChunk = chunkId(x, y);
        province.materializedYear = Math.max(1, Math.floor(finite(state.year, 1)));
    }
    rec.materialized = buildMaterializedRecord(rec, x, y, province, buildingRows, roadRows, seatId, seatName);
    // Count what is really standing in the chunk, including player-built
    // houses, sites and extra roads that are not part of the regional plan.
    syncFrontierChunkToRegional(x, y);
    lastMaterializedKey = chunkId(x, y);
    materializedThisSession += 1;
    if (buildingRows.length > 0 || roadRows.length > 0) {
        addLog("FRONTIER SETTLEMENT MATERIALISED · " + chunkId(x, y).toUpperCase() + " · " + buildingRows.length + " BUILDINGS · " + roadRows.length + " ROAD TILES", "#9fc5e8", "frontier");
    }
    return rec.materialized;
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
    if (rec.materialized) {
        rec.materialized.syncedYear = year;
        rec.materialized.liveBuildings = buildings;
        rec.materialized.liveRoads = roads;
        rec.materialized.liveSeats = seats;
        rec.materialized.livePopulation = Math.max(rec.materialized.livePopulation || 0, rec.population + buildings * 2);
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
    if (state.regional?.chunks?.[key]?.materialized?.appliedYear >= Math.max(1, Math.floor(finite(state.year, 1)))) return false;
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
export function advanceFrontierMaterialization(budgetMs = 1.4) {
    if (!queue.length || !state.hasStarted || !frontierEnabled()) return 0;
    const started = typeof performance !== "undefined" && typeof performance.now === "function" ? performance.now() : Date.now();
    let processed = 0;
    while (queue.length && processed < 1) {
        if (processed > 0 && (typeof performance !== "undefined" ? performance.now() : Date.now()) - started > budgetMs) break;
        const item = queue.shift();
        queued.delete(item.key);
        try {
            const result = materializeFrontierChunk(item.cx, item.cy);
            if (result) processedThisSession += 1;
            processed += 1;
        } catch (error) {
            lastErrors.push({ key: item.key, message: String(error?.message || error) });
            if (lastErrors.length > 6) lastErrors.shift();
            processed += 1;
        }
    }
    return processed;
}

export function resetFrontierMaterializationQueue() {
    queue.length = 0;
    queued.clear();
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
