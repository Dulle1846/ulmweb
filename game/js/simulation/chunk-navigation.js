// Chunk navigation — global pathfinding over loaded and unloaded chunks.
//
// The old A* grid only existed inside the founded rectangle. This router works
// in signed world coordinates and never allocates a world-sized array: a
// bounded coarse A* walks cell centres sampled from the same deterministic
// geography the chunks use, discounts persisted roads, allows bridges across
// rivers/lakes and charges a pass cost over high relief. Loaded live systems
// can pass their own walkability test (buildings, hazards, water) so the
// router obeys the same rules as the local grid without importing villagers.
import { state } from "../core/state.js";
import { sampleFrontier, FRONTIER_LIMIT } from "../world/frontier.js";
import { chunkId, tileToChunk } from "../world/coordinates.js";
import { getRoadTravelCost, isBridgeWater } from "../systems/roads.js";

export const CHUNK_NAV_VERSION = 1;
const ROUTE_CACHE_LIMIT = 64;
const ROUTE_CACHE = new Map();
const routeCacheStats = { hits: 0, misses: 0, searches: 0, nodes: 0 };

const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
const finite = (value, fallback = 0) => Number.isFinite(Number(value)) ? Number(value) : fallback;

// The router only needs relief, hydrography and biome, never ground details.
// A route search asks for the same coarse cell centres and segment endpoints
// several times; memoising the pure terrain sample inside one search removes
// most procedural noise work on a low-end CPU without changing any route.
function pointSample(x, y, memo = null) {
    const key = memo ? x + "," + y : null;
    if (memo && memo.has(key)) return memo.get(key);
    try {
        const raw = sampleFrontier(x, y, state.worldOptions);
        const sample = {
            h: raw.h, sea: raw.sea, m: raw.m, t: raw.t, biome: raw.biome,
            river: raw.river, lake: raw.lake, relief: raw.relief,
        };
        if (memo && memo.size < 12000) memo.set(key, sample);
        return sample;
    } catch {
        return { h: 0.5, sea: 0.33, m: 0.5, t: 0.5, biome: "meadow", river: 0, lake: 0, relief: 0.2, generation: true };
    }
}

// Returns { ok, water, bridge, pass, forest, cost, h, relief }. `water` is
// true only for open sea/lake water that is not a crossable river or lake
// shore. Rivers and lakes can be bridged at a steep cost when bridges are on.
export function globalTerrainStep(x, y, { allowBridges = true, isWalkable = null, roadFactor = true, sampleMemo = null } = {}) {
    const tx = Math.floor(x), ty = Math.floor(y);
    if (Math.abs(tx) > FRONTIER_LIMIT || Math.abs(ty) > FRONTIER_LIMIT) {
        return { ok: false, water: true, bridge: false, pass: false, forest: false, cost: Infinity, h: 0, relief: 0 };
    }
    const sample = pointSample(x, y, sampleMemo);
    const sea = Number(sample.sea) || Number(state.seaLevel) || 0.33;
    const h = finite(sample.h, 0.5);
    const river = clamp(finite(sample.river, 0), 0, 1);
    const lake = clamp(finite(sample.lake, 0), 0, 1);
    const relief = clamp(finite(sample.relief, 0), 0, 1);
    const wetland = h < sea;
    const bridge = wetland && isBridgeWater(h, sea, river, lake);
    if (wetland && !(allowBridges && bridge)) {
        return { ok: false, water: true, bridge: false, pass: false, forest: false, cost: Infinity, h, relief };
    }
    if (typeof isWalkable === "function" && !isWalkable(tx, ty, { water: wetland, bridge })) {
        // A live building or hazard blocked this tile; a bridge over water is
        // still accepted by the caller's walkability only when it allows it.
        if (!(allowBridges && bridge && isWalkable(tx, ty, { water: true, bridge: true, ignoreWater: true }))) {
            return { ok: false, water: false, bridge, pass: false, forest: false, cost: Infinity, h, relief };
        }
    }
    const biome = String(sample.biome || "meadow");
    const forest = biome === "forest" || biome === "dense-forest" || biome === "taiga" || biome === "jungle" || biome === "swamp";
    const pass = relief > 0.66 || h > 0.78;
    let factor = 1;
    if (pass) factor += 0.55 + Math.max(0, relief - 0.66) * 2.2;
    if (forest) factor += 0.32;
    if (biome === "swamp") factor += 0.3;
    if (biome === "snow" || biome === "tundra") factor += 0.18;
    if (bridge) factor += 1.65;
    if (roadFactor) {
        const road = getRoadTravelCost(x, y);
        if (Number.isFinite(road) && road > 0) factor *= clamp(road, 0.55, 1.4);
    }
    return { ok: true, water: false, bridge, pass, forest, cost: factor, h, relief };
}

function segmentClear(ax, ay, bx, by, step, options) {
    const dx = bx - ax, dy = by - ay;
    const length = Math.hypot(dx, dy);
    const samples = Math.max(1, Math.ceil(length / Math.max(2, step * 0.5)));
    let bridge = false, pass = false, forest = false, cost = 0;
    for (let i = 0; i <= samples; i++) {
        const t = i / samples;
        const row = globalTerrainStep(ax + dx * t, ay + dy * t, options);
        if (!row.ok) return null;
        bridge = bridge || row.bridge;
        pass = pass || row.pass;
        forest = forest || row.forest;
        cost += row.cost;
    }
    return { ok: true, bridge, pass, forest, factor: cost / (samples + 1) };
}

function worldKeyFor(options) {
    return [
        finite(state.worldSeed, 1), state.frontier?.generatorVersion || 0, state.worldEpoch || 0,
        state.buildingCollisionVersion || 0, state.roads?.revision || 0, state.water?.revision || 0,
        options.allowBridges === false ? 0 : 1, options.isWalkable ? "live" : "geo",
    ].join("|");
}

function routeCacheKey(startX, startY, targetX, targetY, options) {
    return worldKeyFor(options) + "|" + Math.floor(startX) + "," + Math.floor(startY) + "|" + Math.floor(targetX) + "," + Math.floor(targetY);
}

function heapPush(heap, node) {
    heap.push(node);
    let index = heap.length - 1;
    while (index > 0) {
        const parent = (index - 1) >> 1;
        if (heap[parent].f <= node.f && (heap[parent].f < node.f || heap[parent].g <= node.g)) break;
        heap[index] = heap[parent];
        index = parent;
    }
    heap[index] = node;
}

function heapPop(heap) {
    const top = heap[0];
    const last = heap.pop();
    if (heap.length && last) {
        let index = 0;
        const length = heap.length;
        while (true) {
            const left = index * 2 + 1, right = left + 1;
            let smallest = index, smallestNode = last;
            if (left < length && (heap[left].f < smallestNode.f || (heap[left].f === smallestNode.f && heap[left].g < smallestNode.g))) {
                smallest = left; smallestNode = heap[left];
            }
            if (right < length && (heap[right].f < smallestNode.f || (heap[right].f === smallestNode.f && heap[right].g < smallestNode.g))) {
                smallest = right; smallestNode = heap[right];
            }
            if (smallest === index) break;
            heap[index] = heap[smallest];
            index = smallest;
        }
        heap[index] = last;
    }
    return top;
}

function runCoarseSearch(startX, startY, targetX, targetY, cellSize, maxNodes, options) {
    const S = Math.max(2, Math.floor(cellSize));
    const minGX = Math.floor((Math.min(startX, targetX) - S) / S) - 1;
    const maxGX = Math.ceil((Math.max(startX, targetX) + S) / S) + 1;
    const minGY = Math.floor((Math.min(startY, targetY) - S) / S) - 1;
    const maxGY = Math.ceil((Math.max(startY, targetY) + S) / S) + 1;
    const width = maxGX - minGX + 1;
    const height = maxGY - minGY + 1;
    if (width <= 0 || height <= 0 || width * height > 250000) return null;
    const center = (gx, gy) => ({ x: gx * S + S / 2, y: gy * S + S / 2 });
    const cellOf = (x, y) => ({
        gx: clamp(Math.floor(x / S), minGX, maxGX),
        gy: clamp(Math.floor(y / S), minGY, maxGY),
    });
    const startCell = cellOf(startX, startY);
    const goalCell = cellOf(targetX, targetY);
    const startPoint = center(startCell.gx, startCell.gy);
    const goalPoint = center(goalCell.gx, goalCell.gy);
    const indexOf = (gx, gy) => (gy - minGY) * width + (gx - minGX);
    const startIndex = indexOf(startCell.gx, startCell.gy);
    const goalIndex = indexOf(goalCell.gx, goalCell.gy);
    const gScore = new Map();
    const cameFrom = new Map();
    const closed = new Set();
    const heap = [];
    const heuristic = (gx, gy) => (Math.abs(gx - goalCell.gx) + Math.abs(gy - goalCell.gy)) * S * 0.8;
    gScore.set(startIndex, 0);
    heapPush(heap, { index: startIndex, gx: startCell.gx, gy: startCell.gy, g: 0, f: heuristic(startCell.gx, startCell.gy) });
    const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]];
    let expanded = 0;
    let found = false;
    while (heap.length && expanded < maxNodes) {
        const current = heapPop(heap);
        if (closed.has(current.index)) continue;
        closed.add(current.index);
        expanded += 1;
        if (current.index === goalIndex) { found = true; break; }
        const p = center(current.gx, current.gy);
        for (const [dx, dy] of dirs) {
            const nx = current.gx + dx, ny = current.gy + dy;
            if (nx < minGX || nx > maxGX || ny < minGY || ny > maxGY) continue;
            const nextIndex = indexOf(nx, ny);
            if (closed.has(nextIndex)) continue;
            const np = center(nx, ny);
            const stepInfo = segmentClear(p.x, p.y, np.x, np.y, Math.max(2, S * 0.5), options);
            if (!stepInfo) continue;
            if (dx !== 0 && dy !== 0) {
                const orthoOne = globalTerrainStep(np.x, p.y, options);
                const orthoTwo = globalTerrainStep(p.x, np.y, options);
                if (!orthoOne.ok || !orthoTwo.ok) continue;
            }
            const distance = Math.hypot(np.x - p.x, np.y - p.y);
            const cost = distance * stepInfo.factor * (dx !== 0 && dy !== 0 ? 1.02 : 1);
            const nextG = current.g + cost;
            const known = gScore.get(nextIndex);
            if (known !== undefined && nextG >= known) continue;
            gScore.set(nextIndex, nextG);
            cameFrom.set(nextIndex, current.index);
            heapPush(heap, { index: nextIndex, gx: nx, gy: ny, g: nextG, f: nextG + heuristic(nx, ny) });
        }
    }
    if (!found) return null;
    const cells = [];
    let cursor = goalIndex;
    while (cursor !== undefined && cursor !== startIndex) {
        const gy = Math.floor(cursor / width) + minGY;
        const gx = (cursor % width) + minGX;
        cells.push(center(gx, gy));
        cursor = cameFrom.get(cursor);
    }
    cells.push(startPoint);
    cells.reverse();
    // Connect exact endpoints. The first/last coarse cell can be off by up to
    // one cell, so test and add the real start/target through their cells.
    const points = [{ x: Math.floor(startX) + 0.5, y: Math.floor(startY) + 0.5 }];
    for (const point of cells) {
        const last = points[points.length - 1];
        if (Math.hypot(point.x - last.x, point.y - last.y) > 0.4) points.push(point);
    }
    const targetPoint = { x: Math.floor(targetX) + 0.5, y: Math.floor(targetY) + 0.5 };
    const tailCheck = segmentClear(points[points.length - 1].x, points[points.length - 1].y, targetPoint.x, targetPoint.y, Math.max(2, S * 0.5), options);
    if (!tailCheck) return null;
    points.push(targetPoint);
    return { points, nodes: expanded, cellSize: S };
}

function refinePoints(rawPoints, step) {
    const refined = [];
    for (let i = 0; i < rawPoints.length; i++) {
        const point = rawPoints[i];
        if (i === 0) { refined.push(point); continue; }
        const previous = rawPoints[i - 1];
        const dx = point.x - previous.x, dy = point.y - previous.y;
        const distance = Math.hypot(dx, dy);
        const count = Math.max(1, Math.floor(distance / Math.max(3, Math.min(10, step / 2))));
        for (let j = 1; j <= count; j++) {
            refined.push({ x: previous.x + dx * (j / count), y: previous.y + dy * (j / count) });
        }
    }
    // Drop duplicate consecutive points.
    return refined.filter((point, index) => index === 0 || Math.hypot(point.x - refined[index - 1].x, point.y - refined[index - 1].y) > 0.25);
}

function describeRoute(points, options, nodes, step) {
    const chunks = [];
    const seen = new Set();
    let bridges = 0, passes = 0, forestTiles = 0, distance = 0, previousBridge = false, previousPass = false;
    let forest = false, pass = false, bridge = false;
    for (let i = 0; i < points.length; i++) {
        const point = points[i];
        const tx = Math.floor(point.x), ty = Math.floor(point.y);
        const cx = tileToChunk(tx), cy = tileToChunk(ty);
        const key = chunkId(cx, cy);
        if (!seen.has(key)) { seen.add(key); chunks.push({ cx, cy, key }); }
        const row = globalTerrainStep(point.x, point.y, options);
        forest = forest || row.forest;
        if (row.bridge && !previousBridge) bridges += 1;
        previousBridge = row.bridge;
        if (row.pass && !previousPass) passes += 1;
        previousPass = row.pass;
        pass = pass || row.pass;
        if (row.forest) forestTiles += 1;
        if (i > 0) distance += Math.hypot(point.x - points[i - 1].x, point.y - points[i - 1].y);
    }
    return {
        ok: true, points, chunks, nodes, step,
        distance: Math.round(distance * 10) / 10,
        bridges, passes, forestTiles, forest, bridge: bridges > 0,
        terrain: { forest, pass, bridge },
    };
}

export function clearChunkRouteCache() {
    ROUTE_CACHE.clear();
}

export function chunkNavStats() {
    return { ...routeCacheStats, cached: ROUTE_CACHE.size };
}

// Global A* route. Tries an adaptive coarse cell first and a fine cell as a
// fallback. Every returned point is in signed world tile coordinates.
export function findChunkRoute(startX, startY, targetX, targetY, options = {}) {
    const sx = Number(startX), sy = Number(startY), tx = Number(targetX), ty = Number(targetY);
    if (![sx, sy, tx, ty].every(Number.isFinite)) {
        return { ok: false, reason: "INVALID_COORDINATES", points: [], chunks: [], nodes: 0 };
    }
    if (Math.abs(Math.floor(tx)) > FRONTIER_LIMIT || Math.abs(Math.floor(ty)) > FRONTIER_LIMIT
        || Math.abs(Math.floor(sx)) > FRONTIER_LIMIT || Math.abs(Math.floor(sy)) > FRONTIER_LIMIT) {
        return { ok: false, reason: "OUTSIDE_WORLD", points: [], chunks: [], nodes: 0 };
    }
    const normalized = {
        allowBridges: options.allowBridges !== false,
        isWalkable: typeof options.isWalkable === "function" ? options.isWalkable : null,
        sampleMemo: new Map(),
    };
    const maxNodes = Math.max(64, Math.min(20000, Math.floor(finite(options.maxNodes, 6000))));
    const cacheKey = routeCacheKey(sx, sy, tx, ty, normalized);
    const cached = ROUTE_CACHE.get(cacheKey);
    if (cached) {
        routeCacheStats.hits += 1;
        ROUTE_CACHE.delete(cacheKey);
        ROUTE_CACHE.set(cacheKey, cached);
        return { ...cached, points: cached.points.slice(), chunks: cached.chunks.map(row => ({ ...row })) };
    }
    routeCacheStats.misses += 1;
    const straight = Math.hypot(tx - sx, ty - sy);
    if (Math.floor(sx) === Math.floor(tx) && Math.floor(sy) === Math.floor(ty)) {
        const empty = { ok: true, points: [], chunks: [], nodes: 0, distance: 0, bridges: 0, passes: 0, forestTiles: 0, forest: false, bridge: false, terrain: { forest: false, pass: false, bridge: false }, step: 1 };
        return empty;
    }
    const startRow = globalTerrainStep(sx, sy, normalized);
    const targetRow = globalTerrainStep(tx, ty, normalized);
    if (!startRow.ok || !targetRow.ok) {
        return { ok: false, reason: "BLOCKED_ENDPOINT", points: [], chunks: [], nodes: 0 };
    }
    const preferred = Math.max(0, Math.floor(finite(options.step, 0)));
    let baseStep = preferred || 8;
    if (!preferred) {
        let adaptive = 8;
        while (straight / adaptive > 80 && adaptive < 96) adaptive *= 2;
        baseStep = adaptive;
    }
    const attempts = preferred ? [baseStep] : [...new Set([baseStep, Math.max(4, baseStep / 2), 4])];
    let totalNodes = 0;
    let result = null;
    for (const step of attempts) {
        routeCacheStats.searches += 1;
        const search = runCoarseSearch(sx, sy, tx, ty, step, maxNodes, normalized);
        totalNodes += search?.nodes || 0;
        if (!search) continue;
        const points = refinePoints(search.points, step);
        const described = describeRoute(points, normalized, totalNodes, step);
        // Reject a coarse route whose first move walks through a blocked tile
        // when the live collision check is active; the finer attempt can route
        // around buildings or a narrow hazard.
        if (typeof normalized.isWalkable === "function" && points.length > 1) {
            let valid = true;
            for (let i = 0; i < Math.min(points.length - 1, 12); i++) {
                const segment = segmentClear(points[i].x, points[i].y, points[i + 1].x, points[i + 1].y, 2, normalized);
                if (!segment) { valid = false; break; }
            }
            if (!valid) continue;
        }
        result = described;
        break;
    }
    routeCacheStats.nodes += totalNodes;
    const final = result || { ok: false, reason: "NO_ROUTE", points: [], chunks: [], nodes: totalNodes };
    if (ROUTE_CACHE.size >= ROUTE_CACHE_LIMIT) ROUTE_CACHE.delete(ROUTE_CACHE.keys().next().value);
    ROUTE_CACHE.set(cacheKey, { ...final, points: final.points.slice(), chunks: final.chunks.map(row => ({ ...row })) });
    return final;
}

export function describeChunkRoute(startX, startY, targetX, targetY, options = {}) {
    const route = findChunkRoute(startX, startY, targetX, targetY, options);
    if (!route.ok) return { ok: false, reason: route.reason, chunks: 0, distance: 0, bridges: 0, passes: 0 };
    return {
        ok: true, chunks: route.chunks.length, chunkKeys: route.chunks.map(row => row.key),
        distance: route.distance, bridges: route.bridges, passes: route.passes,
        forestTiles: route.forestTiles, nodes: route.nodes,
    };
}
