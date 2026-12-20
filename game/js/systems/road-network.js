// Road network — long-distance planning and multi-region connectivity.
//
// The road ledger already stores global tile ids ("x:y") across chunks. This
// module turns a global chunk route into a built, connected road: it places
// dirt/gravel/paved tiles, raises bridges where the route crosses a river or
// lake shore, and reports mountain passes, forest paths, cross-chunk edges and
// connected components. Routes are ordinary persisted road tiles, so reload
// restores them without a second transport ledger.
import { state } from "../core/state.js";
import {
    getRoadAt, getRoadTiles, isBridgeWater, placeRoad, placeBridge, roadStructureAt, serializeRoads,
} from "./roads.js";
import { findChunkRoute } from "../simulation/chunk-navigation.js";
import { CHUNK_SIZE, tileToChunk, tileId } from "../world/coordinates.js";
import { sampleFrontier } from "../world/frontier.js";

const SAMPLE_CACHE_LIMIT = 64;
const structureCache = new Map();

const finite = (value, fallback = 0) => Number.isFinite(Number(value)) ? Number(value) : fallback;

function sampleAt(tx, ty) {
    const key = [finite(state.worldSeed, 1), state.worldEpoch || 0, state.frontier?.generatorVersion || 0, tx, ty].join(":");
    if (structureCache.has(key)) return structureCache.get(key);
    let row = null;
    try {
        row = sampleFrontier(tx + 0.5, ty + 0.5, state.worldOptions, { ground: true });
    } catch {
        row = null;
    }
    if (structureCache.size >= SAMPLE_CACHE_LIMIT) structureCache.delete(structureCache.keys().next().value);
    structureCache.set(key, row);
    return row;
}

export function clearRoadNetworkCache() {
    structureCache.clear();
}

// Convert a global route's coarse points into a connected, de-duplicated tile
// list ordered from start to goal. Segments are sampled every tile so the
// resulting road has 8-neighbour steps and can be used by the live A*.
export function roadTilesForRoute(route) {
    if (!route || route.ok !== true || !Array.isArray(route.points) || route.points.length < 2) return [];
    const tiles = [];
    const seen = new Set();
    const add = (x, y) => {
        const key = tileId(x, y);
        if (seen.has(key)) return;
        seen.add(key);
        tiles.push({ x, y });
    };
    let previous = route.points[0];
    add(Math.floor(previous.x), Math.floor(previous.y));
    for (let i = 1; i < route.points.length; i++) {
        const point = route.points[i];
        const dx = point.x - previous.x, dy = point.y - previous.y;
        const steps = Math.max(1, Math.ceil(Math.max(Math.abs(dx), Math.abs(dy))));
        for (let step = 1; step <= steps; step++) {
            add(Math.floor(previous.x + dx * (step / steps)), Math.floor(previous.y + dy * (step / steps)));
        }
        previous = point;
    }
    return tiles;
}

export function planRoadNetwork(fromX, fromY, toX, toY, { type = "dirt", maxNodes = 6000 } = {}) {
    const route = findChunkRoute(fromX, fromY, toX, toY, { maxNodes });
    if (!route.ok) return { ok: false, reason: route.reason || "NO_ROUTE", tiles: [], route };
    const tiles = roadTilesForRoute(route);
    let bridges = 0, passes = 0, forestPaths = 0;
    for (const tile of tiles) {
        const row = sampleAt(tile.x, tile.y);
        if (row && isBridgeWater(row.h, row.sea, row.river, row.lake)) { tile.structure = "bridge"; bridges += 1; }
        else if (Number(row?.relief) > 0.66 || Number(row?.h) > 0.78) { tile.structure = "mountain-pass"; passes += 1; }
        else if (["forest", "dense-forest", "taiga", "swamp", "jungle"].includes(String(row?.biome || ""))) {
            tile.structure = "forest-path"; forestPaths += 1;
        } else tile.structure = "road";
    }
    return {
        ok: true, type, tiles, route,
        chunks: route.chunks.map(row => row.key),
        distance: route.distance,
        bridges, mountainPasses: passes, forestPaths,
    };
}

export function buildRoadNetwork(fromX, fromY, toX, toY, { type = "dirt", maxNodes = 6000, maxTiles = 5000 } = {}) {
    const plan = planRoadNetwork(fromX, fromY, toX, toY, { type, maxNodes });
    if (!plan.ok) return { ok: false, reason: plan.reason, built: 0, failedAt: null, plan };
    let built = 0, upgraded = 0, bridges = 0, passes = 0, forestPaths = 0;
    const limit = Math.max(1, Math.min(5000, Math.floor(finite(maxTiles, 5000))));
    if (plan.tiles.length > limit) {
        // Refuse before laying any tile instead of returning ok while only
        // part of the planned route exists.
        return {
            ok: false, reason: "ROUTE_TOO_LONG", built: 0, upgraded: 0, failedAt: null,
            bridges: 0, mountainPasses: 0, forestPaths: 0, plan, tiles: 0, truncated: true,
        };
    }
    for (const tile of plan.tiles) {
        const existing = getRoadAt(tile.x, tile.y);
        if (existing && existing.type === type && (tile.structure !== "bridge" || existing.structure === "bridge")) continue;
        let result;
        if (tile.structure === "bridge") {
            result = placeBridge(tile.x, tile.y, type);
        } else {
            result = placeRoad(tile.x, tile.y, type);
        }
        if (!result.ok) {
            // A bridge call on a dry tile (river bank sample) falls back to a
            // normal road; other refusals stop so the player sees the blocker.
            if (tile.structure === "bridge" && /bridge needs/i.test(String(result.reason))) {
                result = placeRoad(tile.x, tile.y, type);
            }
        }
        if (!result.ok) {
            return {
                ok: false, reason: result.reason, built, upgraded, failedAt: { x: tile.x, y: tile.y },
                bridges, mountainPasses: passes, forestPaths, plan,
            };
        }
        if (result.upgraded) upgraded += 1; else built += 1;
        if (result.structure === "bridge") bridges += 1;
        else if (tile.structure === "mountain-pass") passes += 1;
        else if (tile.structure === "forest-path") forestPaths += 1;
    }
    return {
        ok: true, built, upgraded, bridges, mountainPasses: passes, forestPaths,
        chunks: plan.chunks, distance: plan.distance, tiles: plan.tiles.length,
    };
}

// Read-side connectivity of the persisted road network across chunks.
export function describeRoadNetwork() {
    const tiles = getRoadTiles().slice(0, 5000);
    const byKey = new Map();
    for (const tile of tiles) {
        const key = tileId(Math.floor(tile.x), Math.floor(tile.y));
        byKey.set(key, { x: Math.floor(tile.x), y: Math.floor(tile.y), structure: tile.structure || null });
    }
    const structures = { road: 0, bridge: 0, "mountain-pass": 0, "forest-path": 0 };
    for (const tile of byKey.values()) {
        const structure = tile.structure === "bridge" ? "bridge" : (roadStructureAt(tile.x, tile.y) || "road");
        tile.structure = structure;
        structures[structure] = (structures[structure] || 0) + 1;
    }
    const seen = new Set();
    let components = 0, largestComponent = 0;
    const chunks = new Set();
    let crossChunkEdges = 0, farTiles = 0;
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    const legacyW = finite(state.worldW, 0), legacyH = finite(state.worldH, 0);
    for (const tile of byKey.values()) {
        chunks.add(tileToChunk(tile.x) + "," + tileToChunk(tile.y));
        minX = Math.min(minX, tile.x); maxX = Math.max(maxX, tile.x);
        minY = Math.min(minY, tile.y); maxY = Math.max(maxY, tile.y);
        if (tile.x < 0 || tile.y < 0 || tile.x >= legacyW || tile.y >= legacyH) farTiles += 1;
        const cx = tileToChunk(tile.x), cy = tileToChunk(tile.y);
        for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) {
            if (!dx && !dy) continue;
            const nx = tile.x + dx, ny = tile.y + dy;
            if (!byKey.has(tileId(nx, ny))) continue;
            if (dx > 0 || (dx === 0 && dy > 0)) {
                if (tileToChunk(nx) !== cx || tileToChunk(ny) !== cy) crossChunkEdges += 1;
            }
        }
    }
    for (const key of byKey.keys()) {
        if (seen.has(key)) continue;
        components += 1;
        let size = 0;
        const stack = [key];
        seen.add(key);
        while (stack.length) {
            const currentKey = stack.pop();
            size += 1;
            const tile = byKey.get(currentKey);
            for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) {
                if (!dx && !dy) continue;
                const neighbourKey = tileId(tile.x + dx, tile.y + dy);
                if (byKey.has(neighbourKey) && !seen.has(neighbourKey)) {
                    seen.add(neighbourKey);
                    stack.push(neighbourKey);
                }
            }
        }
        largestComponent = Math.max(largestComponent, size);
    }
    return {
        tiles: byKey.size,
        components,
        largestComponent,
        connected: byKey.size > 0 && components === 1,
        crossChunkEdges,
        chunks: chunks.size,
        farTiles,
        structures,
        span: byKey.size ? { minX, maxX, minY, maxY } : null,
        revision: serializeRoads().revision,
        tileChunkSize: CHUNK_SIZE,
        restored: Boolean(state.roads && state.roads.tiles),
    };
}

export function restoreRoadRoutes() {
    // Roads are restored by restoreRoads(); this verifies the same persisted
    // network is coherent across chunk boundaries after a load.
    return describeRoadNetwork();
}
