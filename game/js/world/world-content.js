// Prompt 7 — deterministic world content layered on the existing terrain field.
//
// Nothing here changes ground height, moisture, temperature or the legacy
// heartland. Landscape varieties are a palette wash and ecological label for
// frontier samples; wonders, traces and settlements are dry-site placements
// with real rewards and unlocks consumed by systems/exploration.js.
import { state } from "../core/state.js";
import { sampleFrontier, frontierInLegacy } from "./frontier.js";
import {
    REGION_TILES, FRONTIER_CHUNK_TILES, LANDSCAPE_VARIETIES, LANDSCAPE_INDEX_BY_ID, LANDSCAPE_TINT_FLAT,
    NATURAL_WONDERS, HUMAN_TRACES, SETTLEMENT_TYPES, CULTURES,
    WONDER_LANDSCAPE_AFFINITY, WONDER_GENERIC_IDS,
    REGION_NAME_PARTS, SETTLEMENT_NAME_PREFIX, SETTLEMENT_NAME_SUFFIX, ROUTE_NAMES
} from "./world-content-data.js";

export const LANDSCAPE_CELL_TILES = 26;
export const REGION_SITE_SURVEY_THRESHOLD = 512; // 12.5% of a 64x64 region
const MAX_CELL_CACHE = 1600;
const MAX_REGION_CACHE = 160;
const CONTENT_VERSION = 1;

const cellCache = new Map();
const regionCache = new Map();
const probeScratch = { h: 0, m: 0, t: 0, biome: "meadow", sea: 0.33, legacy: false, river: 0, lake: 0, relief: 0, rare: null, blend: 1 };

function hash32(seed, a, b) {
    let value = (Number(seed) >>> 0) ^ Math.imul((Number(a) | 0) + 1, 0x9e3779b1)
        ^ Math.imul((Number(b) | 0) + 1, 0x85ebca6b);
    value = Math.imul(value ^ (value >>> 16), 0x7feb352d);
    value = Math.imul(value ^ (value >>> 15), 0x846ca68b);
    return (value ^ (value >>> 16)) >>> 0;
}

function unit(seed, a, b) {
    return hash32(seed, a, b) / 0x100000000;
}

export function contentHash(seed, a, b) {
    return hash32(seed, a, b);
}

export function clearWorldContentCache() {
    cellCache.clear();
    regionCache.clear();
}

// ── landscape variants ──────────────────────────────────────────────────────

export function matchesLandscapeVariant(entry, sample, climate = "temperate", shape = "continent") {
    if (!entry || !sample) return false;
    if (sample.legacy) return false;
    if (sample.biome && !entry.biomes.includes(sample.biome)) return false;
    if (entry.climates && !entry.climates.includes(climate)) return false;
    const sea = Number(sample.sea) || Number(state.seaLevel) || 0.33;
    const h = Number(sample.h) - sea;
    const m = Number(sample.m);
    const t = Number(sample.t);
    const w = entry.where || {};
    if (w.h && (h < w.h[0] || h > w.h[1])) return false;
    if (w.m && (m < w.m[0] || m > w.m[1])) return false;
    if (w.t && (t < w.t[0] || t > w.t[1])) return false;
    if (w.lowland !== undefined && h > w.lowland) return false;
    if (w.river !== undefined && (Number(sample.river) || 0) < w.river) return false;
    if (w.lake !== undefined) {
        // The frontier field exposes river strength directly; lakes show up as
        // swamp basins and wet low hollows, so they share one bounded signal.
        const lakeSignal = Math.max(Number(sample.lake) || 0, sample.biome === "swamp" ? 0.24 : 0, (h <= 0.045 && m > 0.6 ? 0.2 : 0));
        if (lakeSignal < w.lake) return false;
    }
    if (w.cold && !(t < 0.27 || sample.biome === "snow")) return false;
    if (w.geo && !(climate === "volcanic" || sample.biome === "rock")) return false;
    if (w.island && !(shape === "archipelago" || shape === "coastal" || climate === "coastal" || climate === "tropical")) return false;
    return true;
}

const FALLBACK_BY_BIOME = Object.freeze({
    water: [],
    beach: ["tropical-coasts", "cliff-coasts", "dunefields", "salt-marshes", "island-worlds"],
    snow: ["ice-fields", "subalpine", "jagged-mountains"],
    rock: ["jagged-mountains", "volcanic-fields", "high-plateau", "rocky-desert"],
    tundra: ["tundras", "alpine-meadow", "subalpine", "ice-fields"],
    taiga: ["ancient-conifer", "subalpine", "montane-forest", "tundras"],
    swamp: ["moorlands", "mangroves", "salt-marshes", "fertile-floodplains"],
    desert: ["dunefields", "desert-oases", "rocky-desert"],
    steppe: ["steppes", "savannas", "high-plateau", "rocky-desert"],
    meadow: ["rolling-hills", "alpine-meadow", "steppes", "fertile-floodplains", "light-mixed"],
    forest: ["old-broadleaf", "light-mixed", "montane-forest", "river-valley"],
    "dense-forest": ["dense-jungle", "old-broadleaf", "montane-forest", "mangroves"]
});

function contextDefaults(context = {}) {
    const options = context.options || state.worldOptions || {};
    const seed = Number(context.seed ?? state.worldSeed) || 1;
    return {
        seed,
        options,
        climate: context.climate || options.climate || "temperate",
        shape: context.shape || options.shape || "continent",
        sea: Number(context.sea ?? state.seaLevel) || 0.33
    };
}

export function fallbackLandscapeIndex(sample, seed = 1) {
    if (!sample || sample.legacy) return -1;
    if (!(Number(sample.h) >= (Number(sample.sea) || 0.33))) return -1;
    const list = FALLBACK_BY_BIOME[sample.biome] || FALLBACK_BY_BIOME.meadow;
    if (!list.length) return -1;
    // Temperature breaks ties so a cold shore does not wear a tropical tint.
    const t = Number(sample.t) || 0.5;
    let pick;
    if (sample.biome === "beach") {
        if (t < 0.4) pick = "cliff-coasts";
        else if (t > 0.62 && (Number(sample.m) || 0) > 0.45) pick = "tropical-coasts";
        else pick = list[hash32(seed, Math.floor(Number(sample.h) * 977), Math.floor(t * 911)) % list.length];
    } else if (sample.biome === "rock" && t < 0.3) {
        pick = hash32(seed, Math.floor(t * 100), 17) % 2 ? "jagged-mountains" : "subalpine";
    } else {
        pick = list[hash32(seed, Math.floor((Number(sample.m) || 0) * 997), Math.floor(t * 991)) % list.length];
    }
    const index = LANDSCAPE_INDEX_BY_ID.get(pick);
    return index === undefined ? -1 : index;
}

function cellCentre(cx, cy, seed) {
    const h = hash32(seed + 7919, cx, cy);
    const u = (h & 0xffff) / 0xffff;
    const v = ((h >>> 16) & 0xffff) / 0xffff;
    return [(cx + 0.18 + 0.64 * u) * LANDSCAPE_CELL_TILES, (cy + 0.18 + 0.64 * v) * LANDSCAPE_CELL_TILES];
}

function varietyForCell(cx, cy, ctx) {
    const key = `${ctx.seed}|${ctx.climate}|${ctx.shape}|${cx},${cy}`;
    const cached = cellCache.get(key);
    if (cached !== undefined) return cached;
    let result = -2;
    // Probe the jittered centre first, then four offsets, so a water cell can
    // still lend its shore a coherent landscape identity.
    const [pcx, pcy] = cellCentre(cx, cy, ctx.seed);
    const offsets = [[0, 0], [6.5, 0], [-6.5, 0], [0, 6.5], [0, -6.5]];
    let sample = null;
    for (const [ox, oy] of offsets) {
        const wx = pcx + ox, wy = pcy + oy;
        if (frontierInLegacy(wx, wy)) continue;
        sampleFrontier(wx, wy, ctx.options, { out: probeScratch });
        if (probeScratch.legacy) continue;
        if (probeScratch.biome === "water" || probeScratch.h < ctx.sea + 0.012) continue;
        sample = { ...probeScratch };
        break;
    }
    if (sample) {
        const candidates = [];
        let total = 0;
        for (let i = 0; i < LANDSCAPE_VARIETIES.length; i++) {
            const entry = LANDSCAPE_VARIETIES[i];
            if (!matchesLandscapeVariant(entry, sample, ctx.climate, ctx.shape)) continue;
            candidates.push(i);
            total += entry.weight || 1;
        }
        if (total > 0) {
            let roll = hash32(ctx.seed + 104729, cx, cy) % total;
            let chosen = candidates[candidates.length - 1];
            for (const index of candidates) {
                roll -= LANDSCAPE_VARIETIES[index].weight || 1;
                if (roll < 0) { chosen = index; break; }
            }
            result = chosen;
        }
    }
    if (cellCache.size >= MAX_CELL_CACHE) cellCache.clear();
    cellCache.set(key, result);
    return result;
}

/**
 * Coherent landscape variant for a world position. Uses a jittered-cell
 * Voronoi so neighbouring samples share one regional identity. Legacy tiles
 * and open water return null.
 */
function landscapeIndexAtPosition(wx, wy, sample, context = {}) {
    const ctx = contextDefaults(context);
    const gx = Number(wx) / LANDSCAPE_CELL_TILES;
    const gy = Number(wy) / LANDSCAPE_CELL_TILES;
    if (!Number.isFinite(gx) || !Number.isFinite(gy)) return -1;
    const ix = Math.floor(gx), iy = Math.floor(gy);
    let best = -2, bestDist = Infinity;
    for (let oy = 0; oy <= 1; oy++) {
        for (let ox = 0; ox <= 1; ox++) {
            const cx = ix + ox, cy = iy + oy;
            const [px, py] = cellCentre(cx, cy, ctx.seed);
            const dx = px - Number(wx), dy = py - Number(wy);
            const dist = dx * dx + dy * dy;
            if (dist < bestDist) {
                bestDist = dist;
                best = varietyForCell(cx, cy, ctx);
            }
        }
    }
    if (best === -2) {
        if (!sample) return -1;
        const fallback = fallbackLandscapeIndex(sample.sea === undefined ? { ...sample, sea: ctx.sea } : sample, ctx.seed);
        return fallback >= 0 ? fallback : -1;
    }
    return best >= 0 ? best : -1;
}

export function landscapeVarietyAt(wx, wy, sample, context = {}) {
    if (sample && (sample.legacy || sample.biome === "water")) return null;
    const index = landscapeIndexAtPosition(wx, wy, sample, context);
    return LANDSCAPE_VARIETIES[index] || null;
}

export function landscapeIndexAt(wx, wy, sample, context = {}) {
    if (sample && (sample.legacy || sample.biome === "water")) return -1;
    return landscapeIndexAtPosition(wx, wy, sample, context);
}

/**
 * Precomputes the few Voronoi cells around one chunk so a bake can resolve the
 * regional landscape for thousands of grid samples without repeating cell
 * hashes, cache keys or object graph work on the low-end frame budget.
 */
export function createLandscapeCellGrid(x0, y0, width, height, context = {}) {
    const ctx = contextDefaults(context);
    const cell = LANDSCAPE_CELL_TILES;
    const baseCx = Math.floor((Number(x0) - 1) / cell);
    const baseCy = Math.floor((Number(y0) - 1) / cell);
    const lastCx = Math.floor((Number(x0) + Number(width)) / cell) + 1;
    const lastCy = Math.floor((Number(y0) + Number(height)) / cell) + 1;
    const cols = Math.max(1, Math.min(6, lastCx - baseCx + 1));
    const rows = Math.max(1, Math.min(6, lastCy - baseCy + 1));
    const centres = new Float64Array(cols * rows * 2);
    const indices = new Int16Array(cols * rows);
    for (let cy = 0; cy < rows; cy++) {
        for (let cx = 0; cx < cols; cx++) {
            const gx = baseCx + cx, gy = baseCy + cy;
            const [px, py] = cellCentre(gx, gy, ctx.seed);
            const p = (cy * cols + cx) * 2;
            centres[p] = px;
            centres[p + 1] = py;
            indices[cy * cols + cx] = varietyForCell(gx, gy, ctx);
        }
    }
    return { ctx, baseCx, baseCy, cols, rows, centres, indices };
}

export function landscapeIndexFromCellGrid(grid, wx, wy, sample) {
    if (sample && (sample.legacy || sample.biome === "water")) return -1;
    if (!grid) return landscapeIndexAt(wx, wy, sample);
    const x = Number(wx), y = Number(wy);
    if (!Number.isFinite(x) || !Number.isFinite(y)) return -1;
    const cell = LANDSCAPE_CELL_TILES;
    const ix = Math.floor(x / cell) - grid.baseCx;
    const iy = Math.floor(y / cell) - grid.baseCy;
    let best = -2, bestDist = Infinity;
    for (let oy = 0; oy <= 1; oy++) {
        const cy = iy + oy;
        if (cy < 0 || cy >= grid.rows) continue;
        for (let ox = 0; ox <= 1; ox++) {
            const cx = ix + ox;
            if (cx < 0 || cx >= grid.cols) continue;
            const at = cy * grid.cols + cx;
            const p = at * 2;
            const dx = grid.centres[p] - x, dy = grid.centres[p + 1] - y;
            const dist = dx * dx + dy * dy;
            if (dist < bestDist) {
                bestDist = dist;
                best = grid.indices[at];
            }
        }
    }
    if (best === -2) {
        if (!sample) return -1;
        const fallback = fallbackLandscapeIndex(sample.sea === undefined ? { ...sample, sea: grid.ctx.sea } : sample, grid.ctx.seed);
        return fallback >= 0 ? fallback : -1;
    }
    return best >= 0 ? best : -1;
}

export { LANDSCAPE_TINT_FLAT };

// ── region content ──────────────────────────────────────────────────────────

export function regionForTile(tx, ty) {
    return { rx: Math.floor(Number(tx) / REGION_TILES), ry: Math.floor(Number(ty) / REGION_TILES) };
}

export function regionKeyForTile(tx, ty) {
    const { rx, ry } = regionForTile(tx, ty);
    return rx + "," + ry;
}

export function regionKeyForChunk(cx, cy) {
    const chunksPerRegion = REGION_TILES / FRONTIER_CHUNK_TILES;
    return Math.floor(Number(cx) / chunksPerRegion) + "," + Math.floor(Number(cy) / chunksPerRegion);
}

export function regionOrigin(rx, ry) {
    return { x: rx * REGION_TILES, y: ry * REGION_TILES };
}

export function regionNameFor(rx, ry, seed = 1) {
    return regionName(Number(seed) || 1, Math.trunc(Number(rx)) || 0, Math.trunc(Number(ry)) || 0);
}

function regionName(seed, rx, ry) {
    const a = REGION_NAME_PARTS.first[hash32(seed + 31, rx, ry) % REGION_NAME_PARTS.first.length];
    const b = REGION_NAME_PARTS.second[hash32(seed + 67, rx + 11, ry - 7) % REGION_NAME_PARTS.second.length];
    return a + b.charAt(0).toUpperCase() + b.slice(1);
}

function settlementName(seed, rx, ry, index) {
    const p = SETTLEMENT_NAME_PREFIX[hash32(seed + 131, rx + index * 7, ry - index * 3) % SETTLEMENT_NAME_PREFIX.length];
    const s = SETTLEMENT_NAME_SUFFIX[hash32(seed + 197, rx - index * 5, ry + index * 13) % SETTLEMENT_NAME_SUFFIX.length];
    return p + s;
}

function kingdomName(seed, rx, ry) {
    const a = REGION_NAME_PARTS.first[hash32(seed + 251, rx - 5, ry + 9) % REGION_NAME_PARTS.first.length];
    const forms = ["Kingdom", "Principality", "League", "Reach", "Crown", "Confederation", "March"];
    const form = forms[hash32(seed + 307, rx + 3, ry + 3) % forms.length];
    return "The " + a + " " + form;
}

function drySampleAt(tx, ty, ctx) {
    sampleFrontier(tx + 0.5, ty + 0.5, ctx.options, { out: probeScratch });
    if (probeScratch.legacy) return null;
    if (probeScratch.biome === "water" || probeScratch.h < ctx.sea + 0.018) return null;
    return { h: probeScratch.h, m: probeScratch.m, t: probeScratch.t, biome: probeScratch.biome, sea: probeScratch.sea, river: probeScratch.river, lake: probeScratch.lake, relief: probeScratch.relief, legacy: false };
}

function pickCandidates(rx, ry, seed, ctx, count, margin, minSpacing, placed) {
    const out = [];
    const span = REGION_TILES - margin * 2;
    for (let attempt = 0; attempt < 64 && out.length < count; attempt++) {
        const h1 = hash32(seed + 401 + attempt * 17, rx, ry + attempt);
        const h2 = hash32(seed + 601 + attempt * 23, rx - attempt, ry);
        const tx = rx * REGION_TILES + margin + (h1 % span);
        const ty = ry * REGION_TILES + margin + (h2 % span);
        if (placed.some(p => Math.hypot(p.x - tx, p.y - ty) < minSpacing)) continue;
        const sample = drySampleAt(tx, ty, ctx);
        if (!sample) continue;
        const point = { x: tx, y: ty, sample };
        placed.push(point);
        out.push(point);
    }
    return out;
}

function siteId(prefix, rx, ry, index) {
    return prefix + ":" + rx + "," + ry + ":" + index;
}

function buildRegionContent(rx, ry, ctx) {
    const seed = hash32(ctx.seed + 8191, rx, ry);
    const name = regionName(ctx.seed, rx, ry);
    // Dominant landscape from nine probes.
    const landscapeCounts = new Map();
    for (let gy = 0; gy < 3; gy++) {
        for (let gx = 0; gx < 3; gx++) {
            const wx = rx * REGION_TILES + 6 + gx * 26, wy = ry * REGION_TILES + 6 + gy * 26;
            if (frontierInLegacy(wx, wy)) continue;
            sampleFrontier(wx, wy, ctx.options, { out: probeScratch });
            if (probeScratch.legacy || probeScratch.biome === "water") continue;
            const entry = landscapeVarietyAt(wx, wy, probeScratch, ctx);
            if (!entry) continue;
            landscapeCounts.set(entry.id, (landscapeCounts.get(entry.id) || 0) + 1);
        }
    }
    let landscape = null;
    let bestCount = 0;
    for (const [id, count] of landscapeCounts) {
        if (count > bestCount) { bestCount = count; landscape = LANDSCAPE_VARIETIES[LANDSCAPE_INDEX_BY_ID.get(id)] || null; }
    }
    const culture = CULTURES[hash32(seed + 13, rx, ry) % CULTURES.length];
    const kingdom = kingdomName(ctx.seed, rx, ry);
    const placed = [];
    const sites = [];

    // Wonders: two per region, matched against their own terrain conditions.
    const wonderPoints = pickCandidates(rx, ry, seed + 1000, ctx, 2, 3, 12, placed);
    let wonderIndex = 0;
    for (const point of wonderPoints) {
        const localLandscape = landscapeVarietyAt(point.x + 0.5, point.y + 0.5, point.sample, ctx);
        const localId = localLandscape?.id || "";
        const affinity = WONDER_LANDSCAPE_AFFINITY[localId] || [];
        // Weighted draw over every wonder that fits this terrain or landscape,
        // so one generic wonder cannot take most regions and specific places
        // (a waterfall in a river valley, hot springs in a volcanic field) win.
        const candidates = [];
        let totalWeight = 0;
        for (const entry of NATURAL_WONDERS) {
            if (sites.some(s => s.kind === "wonder" && s.typeId === entry.id)) continue;
            if (!wondersMatch(entry, point.sample, ctx, localId)) continue;
            let weight = WONDER_GENERIC_IDS.has(entry.id) ? 2 : 5;
            if (affinity.includes(entry.id)) weight *= 3;
            candidates.push({ entry, weight });
            totalWeight += weight;
        }
        if (totalWeight > 0) {
            let roll = hash32(seed + 1777, rx + wonderIndex * 13, ry) % totalWeight;
            let choice = candidates[candidates.length - 1].entry;
            for (const candidate of candidates) {
                roll -= candidate.weight;
                if (roll < 0) { choice = candidate.entry; break; }
            }
            sites.push({
                id: siteId("wonder", rx, ry, wonderIndex), kind: "wonder", typeId: choice.id,
                label: choice.label, name: choice.label + " of " + name, lore: choice.lore,
                x: point.x, y: point.y, regionKey: rx + "," + ry, regionName: name,
                reward: choice.reward, unlock: choice.unlock, insight: choice.insight, risk: 1
            });
            wonderIndex++;
        }
    }
    // Human traces: three per region on dry land.
    const tracePoints = pickCandidates(rx, ry, seed + 2000, ctx, 3, 2, 8, placed);
    tracePoints.forEach((point, index) => {
        const start = hash32(seed + 2333, rx + index, ry) % HUMAN_TRACES.length;
        for (let k = 0; k < HUMAN_TRACES.length; k++) {
            const entry = HUMAN_TRACES[(start + k) % HUMAN_TRACES.length];
            if (sites.some(s => s.kind === "trace" && s.typeId === entry.id)) continue;
            if (point.sample.biome === "snow" && entry.risk > 2) continue;
            sites.push({
                id: siteId("trace", rx, ry, index), kind: "trace", typeId: entry.id,
                label: entry.label, name: entry.label, lore: entry.lore,
                x: point.x, y: point.y, regionKey: rx + "," + ry, regionName: name,
                reward: entry.reward, unlock: entry.unlock, risk: entry.risk, insight: 1 + (2 - entry.risk)
            });
            break;
        }
    });
    // Settlements: two per region, grounded in their terrain and water.
    const settlementPoints = pickCandidates(rx, ry, seed + 3000, ctx, 2, 2, 10, placed);
    const settlementSites = [];
    settlementPoints.forEach((point, index) => {
        const preferred = SETTLEMENT_TYPES.filter(t => t.biomes.includes(point.sample.biome));
        const basePool = preferred.length ? preferred : SETTLEMENT_TYPES.filter(t => t.id === "small-village" || t.id === "nomadic-community");
        let pool = basePool.filter(t => !sites.some(s => s.kind === "settlement" && s.typeId === t.id));
        if (!pool.length) {
            pool = SETTLEMENT_TYPES.filter(t => !sites.some(s => s.kind === "settlement" && s.typeId === t.id));
        }
        if (index === 0 && !sites.some(s => s.kind === "settlement")) {
            // A regional capital needs water or a rich meadow basin, and is rarer than a village.
            const capital = pool.find(t => t.id === "regional-capital");
            const hasWater = point.sample.river > 0.02 || point.sample.lake > 0.05 || point.sample.biome === "swamp";
            if (capital && (hasWater || hash32(seed + 3301, rx, ry) % 3 === 0)) pool = [capital, ...pool.filter(t => t.id !== "regional-capital")];
        }
        if (pool.length > 1 && pool[0].id === "regional-capital" && pool[1].id !== "regional-capital" && hash32(seed + 3307, rx + 3, ry) % 4 !== 0) {
            pool = pool.slice(1);
        }
        const weights = pool.map(t => t.id === "regional-capital" ? 1 : t.id === "small-village" ? 4 : 2);
        const totalWeight = weights.reduce((a, b) => a + b, 0);
        let roll = hash32(seed + 3617, rx + index * 11, ry - index * 7) % Math.max(1, totalWeight);
        let type = pool[0] || SETTLEMENT_TYPES[0];
        for (let i = 0; i < pool.length; i++) {
            roll -= weights[i];
            if (roll < 0) { type = pool[i]; break; }
        }
        const popSpan = type.population[1] - type.population[0];
        const population = type.population[0] + Math.floor(unit(seed + 3701, index, rx + ry) * popSpan);
        const settlement = {
            id: siteId("settlement", rx, ry, index), kind: "settlement", typeId: type.id,
            label: type.label, name: settlementName(seed, rx, ry, index),
            x: point.x, y: point.y, regionKey: rx + "," + ry, regionName: name,
            culture, kingdom, population,
            groundwork: {
                terrain: type.terrain, water: type.water, resources: type.resources, climate: type.climate,
                trade: type.trade, access: type.access, dangers: type.dangers, economy: type.economy,
                localTerrain: point.sample.biome, river: point.sample.river > 0.02, lake: point.sample.lake > 0.02
            },
            reward: { gold: 10 + Math.round(population / 120), food: 8 }, unlock: { id: "contact-" + type.id, label: type.label + " Trade Charter" },
            lore: type.label + " of the " + culture + ", " + population + " souls. " + type.economy + ". " + type.terrain + "."
        };
        sites.push(settlement);
        settlementSites.push(settlement);
    });
    // Routes: link the region's settlements; an unsettled region gets a hint
    // route between its first trace and wonder so cartography has a goal.
    const routes = [];
    if (settlementSites.length >= 2) {
        routes.push({
            id: "route:" + rx + "," + ry + ":0", regionKey: rx + "," + ry,
            name: ROUTE_NAMES[hash32(seed + 4001, rx, ry) % ROUTE_NAMES.length],
            from: { x: settlementSites[0].x, y: settlementSites[0].y, label: settlementSites[0].name },
            to: { x: settlementSites[1].x, y: settlementSites[1].y, label: settlementSites[1].name },
            betweenSettlements: true
        });
    }
    const otherSites = sites.filter(s => s.kind !== "settlement");
    if (otherSites.length >= 2 && routes.length < 2) {
        routes.push({
            id: "route:" + rx + "," + ry + ":" + routes.length, regionKey: rx + "," + ry,
            name: ROUTE_NAMES[hash32(seed + 4099, rx + 1, ry) % ROUTE_NAMES.length],
            from: { x: otherSites[0].x, y: otherSites[0].y, label: otherSites[0].name },
            to: { x: otherSites[1].x, y: otherSites[1].y, label: otherSites[1].name },
            betweenSettlements: false
        });
    }
    sites.sort((a, b) => (a.kind === b.kind ? a.id.localeCompare(b.id) : (a.kind === "wonder" ? -1 : a.kind === "trace" ? 0 : 1)));
    return {
        version: CONTENT_VERSION, id: rx + "," + ry, rx, ry, seed, name, culture, kingdom,
        landscape: landscape ? { id: landscape.id, label: landscape.label, tint: landscape.tint, ecology: landscape.ecology, trait: landscape.trait } : null,
        sites, routes
    };
}

function wondersMatch(entry, sample, ctx, landscapeId = "") {
    if (landscapeId) {
        const affinity = WONDER_LANDSCAPE_AFFINITY[landscapeId];
        if (affinity && affinity.includes(entry.id)) return true;
    }
    return matchesLandscapeVariant({ ...entry, climates: null }, sample, ctx.climate, ctx.shape);
}

/**
 * Deterministically generate one 32x32-tile region's content. Cached and
 * bounded; never reads player state, so any caller gets the same answer.
 */
export function generateWorldRegionContent(rx, ry, context = {}) {
    const rxi = Math.trunc(Number(rx)), ryi = Math.trunc(Number(ry));
    if (!Number.isFinite(rxi) || !Number.isFinite(ryi)) return null;
    const ctx = contextDefaults(context);
    const key = `${ctx.seed}|${ctx.climate}|${ctx.shape}|${rxi},${ryi}`;
    const cached = regionCache.get(key);
    if (cached) return cached;
    const content = buildRegionContent(rxi, ryi, ctx);
    if (regionCache.size >= MAX_REGION_CACHE) regionCache.delete(regionCache.keys().next().value);
    regionCache.set(key, content);
    return content;
}

export function worldContentStats() {
    return { landscapes: LANDSCAPE_VARIETIES.length, wonders: NATURAL_WONDERS.length, traces: HUMAN_TRACES.length, settlements: SETTLEMENT_TYPES.length, cachedCells: cellCache.size, cachedRegions: regionCache.size };
}
