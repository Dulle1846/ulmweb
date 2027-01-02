// Regional simulation — the living land beyond the loaded chunks.
//
// The generated base of every chunk (heights, moisture, biome, minerals,
// wildlife) stays a pure function of world seed + coordinate. This module
// derives a compact resource and ecology profile per chunk from five
// deterministic ground samples and stores only what actually changes: forest
// stock, regenerating deposits, wildlife counts, soil, population, hazards and
// trade movements. Unloaded chunks advance once per year in a bounded round
// robin, so a mature realm never pays a per-tile or per-chunk every tick.
// Loaded chunks stay with the existing live systems; the abstract pass skips
// them and catches their summary up when they are queried or entered again.
import { state } from "../core/state.js";
import { sampleFrontier, FRONTIER_LIMIT } from "../world/frontier.js";
import { chunkId, isChunkCoordinate, tileToChunk, CHUNK_SIZE } from "../world/coordinates.js";
import { BIOME_WILDLIFE } from "../world/biome-resource-data.js";

export const REGIONAL_SIM_VERSION = 1;
export const REGION_TILE_SIZE = 256;
export const REGION_CHUNKS = REGION_TILE_SIZE / CHUNK_SIZE;
export const REGIONAL_CHUNK_LIMIT = 4096;
export const REGIONAL_ANNUAL_BUDGET = 24;
export const REGIONAL_EVENT_LIMIT = 24;
export const REGIONAL_MIGRATION_LIMIT = 16;

const PROFILE_CACHE_LIMIT = 24;
const RESOURCE_KEYS = Object.freeze([
    "timber", "stone", "ore", "coal", "precious", "rare",
    "fish", "game", "agriculture", "water",
]);
const HAZARD_KEYS = Object.freeze(["drought", "flood", "fire", "disease"]);
const SPECIALTY_BY_KEY = Object.freeze({
    timber: "Hardwood", stone: "Building stone", ore: "Iron & copper",
    coal: "Coal & peat", precious: "Gold & silver", rare: "Rare crystals",
    fish: "Fisheries", game: "Fur & venison", agriculture: "Grain & flax",
    water: "Springs & wells",
});
const BIOME_VEGETATION = Object.freeze({
    water: 0, beach: 0.1, snow: 0.02, rock: 0.03, tundra: 0.16, taiga: 0.76,
    swamp: 0.6, desert: 0.03, steppe: 0.24, "dense-forest": 1, forest: 0.82, meadow: 0.36,
});
const BIOME_ORDER = Object.freeze([
    "water", "beach", "snow", "rock", "tundra", "taiga", "swamp",
    "desert", "steppe", "dense-forest", "forest", "meadow",
]);

const profileCache = new Map();

const clamp = (value, min = 0, max = 100) => Math.max(min, Math.min(max, Number.isFinite(Number(value)) ? Number(value) : min));
const round = (value, digits = 2) => Math.round((Number(value) || 0) * 10 ** digits) / 10 ** digits;
const finite = (value, fallback = 0) => Number.isFinite(Number(value)) ? Number(value) : fallback;

function hash32(seed, cx, cy, salt = 0) {
    let hash = (Number(seed) >>> 0) ^ Math.imul((Number(cx) | 0) + 1, 0x9e3779b1)
        ^ Math.imul((Number(cy) | 0) + 1, 0x85ebca6b);
    const text = String(salt);
    for (let i = 0; i < text.length; i++) {
        hash ^= text.charCodeAt(i);
        hash = Math.imul(hash, 0x01000193) >>> 0;
    }
    hash ^= hash >>> 16;
    hash = Math.imul(hash, 0x7feb352d) >>> 0;
    hash ^= hash >>> 15;
    hash = Math.imul(hash, 0x846ca68b) >>> 0;
    return (hash ^ (hash >>> 16)) >>> 0;
}

function unit(seed, cx, cy, salt = 0) {
    return hash32(seed, cx, cy, salt) / 0x100000000;
}

export function regionKeyForChunk(cx, cy) {
    const rx = Math.floor(Number(cx) / REGION_CHUNKS);
    const ry = Math.floor(Number(cy) / REGION_CHUNKS);
    return "fr:" + rx + ":" + ry;
}

export function regionAnchorForChunk(cx, cy) {
    const rx = Math.floor(Number(cx) / REGION_CHUNKS);
    const ry = Math.floor(Number(cy) / REGION_CHUNKS);
    const originTile = REGION_TILE_SIZE / 2;
    return {
        rx, ry,
        regionId: "fr:" + rx + ":" + ry,
        x: rx * REGION_TILE_SIZE + originTile,
        y: ry * REGION_TILE_SIZE + originTile,
    };
}

export function tileToRegion(tx, ty) {
    const cx = tileToChunk(Number(tx));
    const cy = tileToChunk(Number(ty));
    if (cx === null || cy === null) return null;
    return regionAnchorForChunk(cx, cy);
}

function emptyChunkRecord(cx, cy, baseline, year) {
    const resources = {};
    for (const key of RESOURCE_KEYS) resources[key] = round(baseline.resources[key], 2);
    const wildlife = {};
    for (const [species, count] of Object.entries(baseline.wildlife)) wildlife[species] = Math.max(0, Math.round(count));
    return {
        cx, cy,
        regionId: baseline.regionId,
        firstYear: Math.max(1, Math.floor(year)),
        // A fresh chunk has not yet lived through its first abstract year; the
        // annual pass and materialisation both catch it up from this year.
        lastYear: Math.max(0, Math.floor(year) - 1),
        forest: round(baseline.forest, 2),
        forestCapacity: round(baseline.forestCapacity, 2),
        soil: round(baseline.soil, 2),
        fertility: round(baseline.fertility, 2),
        moisture: round(baseline.moisture, 3),
        water: round(baseline.resources.water, 2),
        resources,
        wildlife,
        wildlifeBaseline: baseline.wildlifeTotal,
        population: baseline.population,
        prosperity: baseline.prosperity,
        production: { food: 0, timber: 0, goods: 0 },
        hazards: { drought: 0, flood: 0, fire: 0, disease: 0 },
        events: [],
        trade: { imports: 0, exports: 0 },
        migrated: 0,
        activeYears: 0,
        // Materialisation into the live world. Null until this chunk has been
        // caught up and resolved into real buildings, roads, seats, forest
        // stock, resources and wildlife. Pure additive state: older saves and
        // unloaded chunks simply carry null.
        materialized: null,
    };
}

const MATERIALIZED_BUILDING_LIMIT = 16;
const MATERIALIZED_ROAD_LIMIT = 48;

function normalizeMaterialized(input, cx, cy) {
    if (!input || typeof input !== "object" || Array.isArray(input)) return null;
    const year = Math.max(1, Math.floor(finite(input.appliedYear ?? input.year, 1)));
    const resources = {};
    for (const key of RESOURCE_KEYS) resources[key] = round(clamp(input.resources?.[key], 0, 100), 2);
    const wildlife = {};
    if (input.wildlife && typeof input.wildlife === "object" && !Array.isArray(input.wildlife)) {
        for (const [species, amount] of Object.entries(input.wildlife).slice(0, 8)) {
            if (!/^[a-z0-9-]{1,40}$/.test(species)) continue;
            wildlife[species] = Math.max(0, Math.min(100000, Math.round(finite(amount, 0))));
        }
    }
    const hazards = {};
    for (const key of HAZARD_KEYS) hazards[key] = round(clamp(input.hazards?.[key], 0, 100), 1);
    const buildings = (Array.isArray(input.buildings) ? input.buildings : []).slice(0, MATERIALIZED_BUILDING_LIMIT).map(row => ({
        id: String(row?.id || "").slice(0, 64),
        type: Math.max(0, Math.floor(finite(row?.type, 0))),
        x: Math.floor(clamp(row?.x, -1000000, 1000000)),
        y: Math.floor(clamp(row?.y, -1000000, 1000000)),
        role: String(row?.role || "building").slice(0, 24),
    })).filter(row => row.id);
    const roads = (Array.isArray(input.roads) ? input.roads : []).slice(0, MATERIALIZED_ROAD_LIMIT).map(row => ({
        x: Math.floor(clamp(row?.x, -1000000, 1000000)),
        y: Math.floor(clamp(row?.y, -1000000, 1000000)),
        type: String(row?.type || "dirt").slice(0, 16),
        ...(row?.structure === "bridge" ? { structure: "bridge" } : {}),
    }));
    return {
        version: 1,
        appliedYear: year,
        syncedYear: Math.max(0, Math.floor(finite(input.syncedYear, 0))),
        cx: Math.floor(cx), cy: Math.floor(cy),
        regionId: String(input.regionId || regionKeyForChunk(cx, cy)).slice(0, 24),
        polityId: input.polityId ? String(input.polityId).slice(0, 24) : null,
        seatId: input.seatId ? String(input.seatId).slice(0, 64) : null,
        seatName: String(input.seatName || "").slice(0, 72),
        biome: String(input.biome || "meadow").slice(0, 24),
        specialty: String(input.specialty || "").slice(0, 48),
        site: {
            x: Math.floor(clamp(input.site?.x, -1000000, 1000000)),
            y: Math.floor(clamp(input.site?.y, -1000000, 1000000)),
        },
        forest: round(clamp(input.forest, 0, 100), 2),
        forestCapacity: round(clamp(input.forestCapacity, 0, 100), 2),
        soil: round(clamp(input.soil, 0, 100), 2),
        fertility: round(clamp(input.fertility, 0, 100), 2),
        water: round(clamp(input.water ?? resources.water, 0, 100), 2),
        resources, wildlife, hazards,
        population: Math.max(0, Math.min(100000, Math.round(finite(input.population, 0)))),
        prosperity: round(clamp(input.prosperity, 0, 100), 1),
        buildings, roads,
        liveBuildings: Math.max(0, Math.min(10000, Math.floor(finite(input.liveBuildings, 0)))),
        liveRoads: Math.max(0, Math.min(100000, Math.floor(finite(input.liveRoads, 0)))),
        liveSeats: Math.max(0, Math.min(100, Math.floor(finite(input.liveSeats, 0)))),
        liveResidents: Math.max(0, Math.min(100, Math.floor(finite(input.liveResidents, 0)))),
        residentNextIndex: Math.max(0, Math.min(10000, Math.floor(finite(input.residentNextIndex, 0)))),
        residentRoster: input.residentRoster === true,
        livePopulation: Math.max(0, Math.min(100000, Math.round(finite(input.livePopulation, 0)))),
    };
}

// Deterministic five-point ground profile. The base can always be rebuilt from
// the seed and coordinate; no generated tile arrays are retained. The profile
// can be built in one call or sampled one point per frame through
// stepChunkBaseline, so a frontier chunk never pays all five terrain samples in
// a single low-end frame.
const BASELINE_OFFSETS = [[16, 16], [4, 4], [28, 4], [4, 28], [28, 28]];
const baselineDrafts = new Map();

function baselineCacheKey(x, y) {
    const seed = Math.max(1, Math.floor(finite(state.worldSeed, 1)));
    return seed + "|" + (state.frontier?.generatorVersion || 0) + "|" + (state.worldOptions?.climate || "") + "|" + x + "|" + y;
}

function sampleBaselinePoint(ox, oy, dx, dy) {
    try {
        return sampleFrontier(ox + dx + 0.5, oy + dy + 0.5, state.worldOptions, { ground: true });
    } catch {
        return { h: 0.5, m: 0.5, t: 0.5, biome: "meadow", river: 0, lake: 0, relief: 0.2, fertility: 0.5, minerals: [] };
    }
}

function finalizeChunkBaseline(x, y, cacheKey, samples, site = null, cache = true) {
    const seed = Math.max(1, Math.floor(finite(state.worldSeed, 1)));
    const ox = x * CHUNK_SIZE;
    const oy = y * CHUNK_SIZE;
    const biomes = Object.fromEntries(BIOME_ORDER.map(biome => [biome, 0]));
    let land = 0, veg = 0, habitat = 0, relief = 0, fertility = 0, moisture = 0;
    let river = 0, lake = 0, waterSamples = 0, coast = 0;
    let rareFeature = 0;
    const minerals = new Map();
    for (const reading of samples) {
        const biome = reading.biome || "meadow";
        if (biomes[biome] !== undefined) biomes[biome] += 1;
        const wet = (Number(reading.h) || 0) < (Number(reading.sea) || 0.33);
        if (!wet) {
            land += 1;
            veg += BIOME_VEGETATION[biome] ?? 0.4;
            fertility += clamp(Number(reading.fertility) || 0, 0, 1);
        } else {
            waterSamples += 1;
        }
        habitat += clamp(Number(reading.relief) < 0.78 ? 0.4 + (BIOME_VEGETATION[biome] ?? 0.3) * 0.45 : 0.25, 0, 1);
        relief += clamp(Number(reading.relief) || 0, 0, 1);
        moisture += clamp(Number(reading.m) || 0, 0, 1);
        river += clamp(Number(reading.river) || 0, 0, 1);
        lake += clamp(Number(reading.lake) || 0, 0, 1);
        coast += clamp(Number(reading.coast) || 0, 0, 1);
        if (reading.rare && (Number(reading.rare.strength) || 0) > 0.05) rareFeature += 1;
        for (const mineral of reading.minerals || []) {
            const id = String(mineral || "").toLowerCase();
            minerals.set(id, (minerals.get(id) || 0) + 1);
        }
    }
    const count = samples.length;
    const landRatio = land / count;
    const vegAvg = land ? veg / land : 0;
    const fertAvg = land ? fertility / land : 0;
    const habitatAvg = clamp(habitat / count, 0, 1);
    const reliefAvg = clamp(relief / count, 0, 1);
    const moistAvg = clamp(moisture / count, 0, 1);
    const riverAvg = clamp(river / count, 0, 1);
    const lakeAvg = clamp(lake / count, 0, 1);
    const coastAvg = clamp(coast / count, 0, 1);
    const dominantBiome = BIOME_ORDER.reduce((best, biome) => biomes[biome] > biomes[best] ? biome : best, "meadow");
    let mineralScore = { stone: 0, ore: 0, coal: 0, precious: 0, rare: 0 };
    for (const [id, hits] of minerals) {
        if (/iron|copper|tin|zinc|lead|metal|bog-iron/.test(id)) mineralScore.ore += hits;
        if (/coal|lignite|peat|oil|bitumen/.test(id)) mineralScore.coal += hits;
        if (/gold|silver|gem|jade|amber/.test(id)) mineralScore.precious += hits;
        if (/crystal|quartz|sapphire|emerald|ruby|rare|cobalt|nickel|uran|mana/.test(id)) mineralScore.rare += hits;
        if (/stone|granite|marble|slate|sandstone|basalt|obsidian|gravel|limestone/.test(id)) mineralScore.stone += hits;
    }
    const roll = salt => unit(seed, x, y, salt);
    const stone = clamp(landRatio * 34 + reliefAvg * 36 + mineralScore.stone * 7 + roll("stone") * 12, 0, 100);
    const ore = clamp(landRatio * (mineralScore.ore * 9 + reliefAvg * 18 + roll("ore") * 17), 0, 100);
    const coal = clamp(landRatio * (mineralScore.coal * 12 + moistAvg * 16 + roll("coal") * 13), 0, 100);
    const precious = clamp(landRatio * (mineralScore.precious * 11 + rareFeature * 14 + reliefAvg * 8 + roll("precious") * 9), 0, 100);
    const rare = clamp(landRatio * (mineralScore.rare * 13 + rareFeature * 20 + roll("rare") * 8), 0, 100);
    const water = clamp((waterSamples / count) * 58 + riverAvg * 42 + lakeAvg * 34 + moistAvg * 18, 0, 100);
    const fish = clamp(water * 0.52 + (waterSamples / count) * 28 + riverAvg * 16 + coastAvg * 14 + roll("fish") * 8, 0, 100);
    const forestCapacity = clamp(landRatio * 78 + vegAvg * 62, 0, 100);
    const forest = clamp(forestCapacity * (0.56 + roll("forest") * 0.34), 0, 100);
    const game = clamp(landRatio * (habitatAvg * 46 + vegAvg * 26 + (1 - reliefAvg) * 10) + roll("game") * 10, 0, 100);
    const agriculture = clamp(fertAvg * 72 + landRatio * 16 + moistAvg * 10 - reliefAvg * 12, 0, 100);
    const resources = {
        timber: clamp(forest * 0.94, 0, 100),
        stone: round(stone),
        ore: round(ore),
        coal: round(coal),
        precious: round(precious),
        rare: round(rare),
        fish: round(fish),
        game: round(game),
        agriculture: round(agriculture),
        water: round(water),
    };
    let specialtyKey = "timber";
    let specialtyValue = -Infinity;
    for (const key of RESOURCE_KEYS) {
        const weight = key === "water" ? 0.62 : key === "agriculture" ? 0.92 : 1;
        const value = resources[key] * weight;
        if (value > specialtyValue) { specialtyValue = value; specialtyKey = key; }
    }
    const speciesRows = BIOME_WILDLIFE
        .filter(entry => Array.isArray(entry.biomes) && entry.biomes.includes(dominantBiome))
        .slice(0, 4);
    const pickedSpecies = speciesRows.length
        ? speciesRows
        : BIOME_WILDLIFE.filter(entry => Array.isArray(entry.biomes) && entry.biomes.some(biome => biomes[biome] > 0)).slice(0, 3);
    const wildlife = {};
    let wildlifeTotal = 0;
    for (const entry of pickedSpecies) {
        const amount = Math.max(2, Math.round((0.4 + game / 110) * (5 + roll("fauna:" + entry.id) * 16)));
        wildlife[entry.id] = amount;
        wildlifeTotal += amount;
    }
    // A dry, buildable anchor near the chunk centre is picked by the staged
    // baseline builder one sample at a time; synchronous callers hand in the
    // resolved site, or fall back to the chunk centre.
    const chosenSite = site || { x: ox + 16, y: oy + 16 };
    const baseline = {
        cx: x, cy: y,
        regionId: regionKeyForChunk(x, y),
        biome: dominantBiome,
        biomeShares: biomes,
        landRatio: round(landRatio, 3),
        vegetation: round(vegAvg, 3),
        habitat: round(habitatAvg, 3),
        relief: round(reliefAvg, 3),
        moisture: round(moistAvg, 3),
        temperature: round(samples.reduce((sum, s) => sum + (Number(s.t) || 0.5), 0) / count, 3),
        forest: round(forest),
        forestCapacity: round(forestCapacity),
        soil: round(fertAvg * 100),
        fertility: round(fertAvg * 100),
        resources,
        specialtyKey,
        specialty: SPECIALTY_BY_KEY[specialtyKey],
        wildlife,
        wildlifeTotal,
        population: landRatio > 0.1 ? Math.round(clamp(landRatio * 0.5 + agriculture * 0.006 + game * 0.002, 0, 4) * 10 + roll("pop") * 6) : 0,
        prosperity: Math.round(clamp(30 + agriculture * 0.35 + resources.timber * 0.15 + stone * 0.1, 0, 100)),
        site: chosenSite,
    };
    if (cache) {
        profileCache.set(cacheKey, baseline);
        if (profileCache.size > PROFILE_CACHE_LIMIT) profileCache.delete(profileCache.keys().next().value);
    }
    return baseline;
}

export function stepChunkBaseline(cx, cy) {
    const x = Math.floor(Number(cx));
    const y = Math.floor(Number(cy));
    const cacheKey = baselineCacheKey(x, y);
    const cached = profileCache.get(cacheKey);
    if (cached) return { done: true, value: cached };
    let draft = baselineDrafts.get(cacheKey);
    if (!draft) {
        draft = { x, y, ox: x * CHUNK_SIZE, oy: y * CHUNK_SIZE, samples: [], next: 0, baseline: null, site: null, siteFound: false, siteAttempt: 0 };
        baselineDrafts.set(cacheKey, draft);
        if (baselineDrafts.size > PROFILE_CACHE_LIMIT) baselineDrafts.delete(baselineDrafts.keys().next().value);
    }
    if (draft.next < BASELINE_OFFSETS.length) {
        const [dx, dy] = BASELINE_OFFSETS[draft.next++];
        draft.samples.push(sampleBaselinePoint(draft.ox, draft.oy, dx, dy));
        if (draft.next < BASELINE_OFFSETS.length) return { done: false, value: null };
        // Fifth sample stored; the pure arithmetic pass runs as its own slice.
        return { done: false, value: null };
    }
    if (!draft.baseline) {
        draft.baseline = finalizeChunkBaseline(x, y, cacheKey, draft.samples, null, false);
        return { done: false, value: null };
    }
    if (!draft.siteFound && draft.siteAttempt < 12) {
        const seed = Math.max(1, Math.floor(finite(state.worldSeed, 1)));
        const attempt = draft.siteAttempt++;
        const sx = draft.ox + 4 + Math.floor(unit(seed, x, y, "site-x:" + attempt) * 24);
        const sy = draft.oy + 4 + Math.floor(unit(seed, x, y, "site-y:" + attempt) * 24);
        const reading = sampleBaselinePoint(sx, sy, 0, 0);
        // sampleBaselinePoint adds +0.5 and uses the raw coordinates, so sx/sy
        // are the tile under test exactly like the synchronous site search.
        if ((Number(reading.h) || 0) >= (Number(reading.sea) || 0.33) + 0.008) {
            draft.site = { x: sx, y: sy };
            draft.siteFound = true;
        }
    }
    if (!draft.siteFound && draft.siteAttempt < 12) return { done: false, value: null };
    draft.baseline.site = draft.site || { x: draft.ox + 16, y: draft.oy + 16 };
    baselineDrafts.delete(cacheKey);
    profileCache.set(cacheKey, draft.baseline);
    if (profileCache.size > PROFILE_CACHE_LIMIT) profileCache.delete(profileCache.keys().next().value);
    return { done: true, value: draft.baseline };
}

export function chunkBaseline(cx, cy) {
    const x = Math.floor(Number(cx));
    const y = Math.floor(Number(cy));
    const cached = profileCache.get(baselineCacheKey(x, y));
    if (cached) return cached;
    let result;
    do {
        result = stepChunkBaseline(x, y);
    } while (!result.done);
    return result.value;
}

export function getChunkRegionalProfile(cx, cy) {
    const x = Math.floor(Number(cx)), y = Math.floor(Number(cy));
    if (!isChunkCoordinate(x, y) || Math.abs(x * CHUNK_SIZE) > FRONTIER_LIMIT || Math.abs(y * CHUNK_SIZE) > FRONTIER_LIMIT) return null;
    return chunkBaseline(x, y);
}

// ── durable state ───────────────────────────────────────────────

export function createRegionalState() {
    return {
        version: REGIONAL_SIM_VERSION,
        lastUpdatedYear: 0,
        cursor: 0,
        chunks: {},
        events: [],
        migrations: [],
        totals: { years: 0, chunksSimulated: 0, hazards: 0, migrations: 0, timber: 0, food: 0, goods: 0 },
    };
}

export function ensureRegionalState() {
    let regional = state.regional;
    if (!regional || typeof regional !== "object" || Array.isArray(regional) || regional.version !== REGIONAL_SIM_VERSION || !regional.chunks || typeof regional.chunks !== "object") {
        regional = createRegionalState();
        state.regional = regional;
    } else {
        if (!Array.isArray(regional.events)) regional.events = [];
        if (!Array.isArray(regional.migrations)) regional.migrations = [];
        if (!regional.totals || typeof regional.totals !== "object") regional.totals = createRegionalState().totals;
    }
    return regional;
}

function normalizeChunkRecord(raw, key) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
    const parts = String(key).split(",");
    if (parts.length !== 2) return null;
    const cx = Math.floor(Number(parts[0])), cy = Math.floor(Number(parts[1]));
    if (!isChunkCoordinate(cx, cy)) return null;
    const baseline = chunkBaseline(cx, cy);
    const rec = emptyChunkRecord(cx, cy, baseline, finite(state.year, 1));
    rec.firstYear = Math.max(1, Math.floor(finite(raw.firstYear, 1)));
    rec.lastYear = Math.max(0, Math.floor(finite(raw.lastYear, 0)));
    rec.forest = clamp(raw.forest, 0, 100);
    rec.forestCapacity = clamp(raw.forestCapacity ?? baseline.forestCapacity, 0, 100);
    rec.soil = clamp(raw.soil, 0, 100);
    rec.fertility = clamp(raw.fertility, 0, 100);
    rec.moisture = clamp(raw.moisture, 0, 1);
    for (const resourceKey of RESOURCE_KEYS) {
        rec.resources[resourceKey] = clamp(raw.resources?.[resourceKey] ?? rec.resources[resourceKey], 0, 100);
    }
    rec.water = rec.resources.water;
    rec.wildlife = {};
    if (raw.wildlife && typeof raw.wildlife === "object" && !Array.isArray(raw.wildlife)) {
        const entries = Object.entries(raw.wildlife).slice(0, 12);
        for (const [species, amount] of entries) {
            if (!/^[a-z0-9-]{1,40}$/.test(species)) continue;
            rec.wildlife[species] = Math.max(0, Math.min(100000, Math.round(finite(amount, 0))));
        }
    }
    rec.wildlifeBaseline = Math.max(0, Math.round(finite(raw.wildlifeBaseline, baseline.wildlifeTotal)));
    rec.population = Math.max(0, Math.min(100000, Math.round(finite(raw.population, baseline.population))));
    rec.prosperity = clamp(raw.prosperity ?? baseline.prosperity, 0, 100);
    for (const name of ["food", "timber", "goods"]) {
        rec.production[name] = Math.max(0, Math.round(finite(raw.production?.[name], 0)));
    }
    for (const hazard of HAZARD_KEYS) rec.hazards[hazard] = clamp(raw.hazards?.[hazard], 0, 100);
    rec.trade = {
        imports: Math.max(0, Math.min(1_000_000, Math.round(finite(raw.trade?.imports, 0)))),
        exports: Math.max(0, Math.min(1_000_000, Math.round(finite(raw.trade?.exports, 0)))),
    };
    rec.migrated = Math.max(0, Math.min(1_000_000, Math.round(finite(raw.migrated, 0))));
    rec.activeYears = Math.max(0, Math.min(1_000_000, Math.round(finite(raw.activeYears, 0))));
    rec.materialized = normalizeMaterialized(raw.materialized, cx, cy);
    rec.events = (Array.isArray(raw.events) ? raw.events : []).slice(-4).map(event => ({
        year: Math.max(0, Math.floor(finite(event?.year, 0))),
        kind: String(event?.kind || "event").slice(0, 20),
        severity: clamp(event?.severity, 0, 100),
    }));
    return rec;
}

export function normalizeRegionalSnapshot(input) {
    const fresh = createRegionalState();
    if (!input || typeof input !== "object" || Array.isArray(input)) return fresh;
    const source = input;
    fresh.lastUpdatedYear = Math.max(0, Math.floor(finite(source.lastUpdatedYear, 0)));
    fresh.cursor = Math.max(0, Math.floor(finite(source.cursor, 0)));
    let count = 0;
    for (const [key, raw] of Object.entries(source.chunks || {})) {
        if (count >= REGIONAL_CHUNK_LIMIT) break;
        const rec = normalizeChunkRecord(raw, key);
        if (!rec) continue;
        fresh.chunks[chunkId(rec.cx, rec.cy)] = rec;
        count += 1;
    }
    fresh.events = (Array.isArray(source.events) ? source.events : []).slice(0, REGIONAL_EVENT_LIMIT).map(event => ({
        year: Math.max(0, Math.floor(finite(event?.year, 0))),
        cx: Math.floor(finite(event?.cx, 0)),
        cy: Math.floor(finite(event?.cy, 0)),
        regionId: String(event?.regionId || "").slice(0, 24),
        kind: String(event?.kind || "event").slice(0, 24),
        severity: clamp(event?.severity, 0, 100),
        label: String(event?.label || "").slice(0, 120),
    }));
    fresh.migrations = (Array.isArray(source.migrations) ? source.migrations : []).slice(0, REGIONAL_MIGRATION_LIMIT).map(row => ({
        year: Math.max(0, Math.floor(finite(row?.year, 0))),
        from: String(row?.from || "").slice(0, 24),
        to: String(row?.to || "").slice(0, 24),
        species: String(row?.species || "").slice(0, 40),
        count: Math.max(0, Math.min(100000, Math.round(finite(row?.count, 0)))),
    }));
    for (const key of Object.keys(fresh.totals)) {
        fresh.totals[key] = Math.max(0, Math.min(1_000_000_000, Math.round(finite(source.totals?.[key], 0))));
    }
    return fresh;
}

export function serializeRegionalState() {
    return normalizeRegionalSnapshot(ensureRegionalState());
}

export function restoreRegionalState(snapshot) {
    state.regional = normalizeRegionalSnapshot(snapshot);
    profileCache.clear();
    return state.regional;
}

export function validateRegionalSnapshot(snapshot) {
    if (snapshot === undefined || snapshot === null) return true;
    if (typeof snapshot !== "object" || Array.isArray(snapshot)) throw new Error("Save data contains an invalid regional simulation state.");
    if (Number(snapshot.version) !== REGIONAL_SIM_VERSION) throw new Error("Save data contains an unsupported regional simulation version.");
    if (snapshot.chunks === null || typeof snapshot.chunks !== "object" || Array.isArray(snapshot.chunks)) {
        throw new Error("Save data contains an invalid regional chunk ledger.");
    }
    const keys = Object.keys(snapshot.chunks);
    if (keys.length > REGIONAL_CHUNK_LIMIT) throw new Error("Save data contains an oversized regional chunk ledger.");
    for (const key of keys) {
        const parts = key.split(",");
        if (parts.length !== 2 || !isChunkCoordinate(Number(parts[0]), Number(parts[1]))) {
            throw new Error("Save data contains an invalid regional chunk key.");
        }
        const rec = snapshot.chunks[key];
        if (!rec || typeof rec !== "object" || Array.isArray(rec)) throw new Error("Save data contains an invalid regional chunk record.");
        if (!Number.isFinite(Number(rec.forest)) || Number(rec.forest) < 0 || Number(rec.forest) > 100 ||
            !Number.isFinite(Number(rec.lastYear)) || Number(rec.lastYear) < 0) {
            throw new Error("Save data contains an invalid regional chunk state.");
        }
    }
    if (snapshot.events !== undefined && (!Array.isArray(snapshot.events) || snapshot.events.length > REGIONAL_EVENT_LIMIT)) {
        throw new Error("Save data contains an invalid regional event ledger.");
    }
    if (snapshot.migrations !== undefined && (!Array.isArray(snapshot.migrations) || snapshot.migrations.length > REGIONAL_MIGRATION_LIMIT)) {
        throw new Error("Save data contains an invalid regional migration ledger.");
    }
    for (const rec of Object.values(snapshot.chunks)) {
        const materialized = rec.materialized;
        if (materialized === undefined || materialized === null) continue;
        if (typeof materialized !== "object" || Array.isArray(materialized)) {
            throw new Error("Save data contains an invalid regional materialisation record.");
        }
        if (!Number.isFinite(Number(materialized.appliedYear)) || Number(materialized.appliedYear) < 1 ||
            !materialized.site || !Number.isFinite(Number(materialized.site.x)) || !Number.isFinite(Number(materialized.site.y)) ||
            (Array.isArray(materialized.buildings) && materialized.buildings.length > MATERIALIZED_BUILDING_LIMIT) ||
            (Array.isArray(materialized.roads) && materialized.roads.length > MATERIALIZED_ROAD_LIMIT) ||
            (materialized.buildings !== undefined && !Array.isArray(materialized.buildings)) ||
            (materialized.roads !== undefined && !Array.isArray(materialized.roads))) {
            throw new Error("Save data contains an invalid regional materialisation record.");
        }
    }
    return true;
}

// ── chunk lookup and materialisation ────────────────────────────

export function getRegionalChunk(cx, cy) {
    const x = Math.floor(Number(cx)), y = Math.floor(Number(cy));
    if (!isChunkCoordinate(x, y)) return null;
    const regional = ensureRegionalState();
    const key = chunkId(x, y);
    const existing = regional.chunks[key];
    if (existing) return existing;
    const baseline = chunkBaseline(x, y);
    const rec = emptyChunkRecord(x, y, baseline, Math.max(1, Math.floor(finite(state.year, 1))));
    return rec;
}

export function ensureRegionalChunk(cx, cy, yearOverride = null) {
    const x = Math.floor(Number(cx)), y = Math.floor(Number(cy));
    if (!isChunkCoordinate(x, y)) return null;
    const regional = ensureRegionalState();
    const key = chunkId(x, y);
    if (regional.chunks[key]) return regional.chunks[key];
    if (Object.keys(regional.chunks).length >= REGIONAL_CHUNK_LIMIT) return null;
    const baseline = chunkBaseline(x, y);
    const baseYear = yearOverride === null || yearOverride === undefined
        ? Math.max(1, Math.floor(finite(state.year, 1)))
        : Math.max(1, Math.floor(finite(yearOverride, 1)));
    const rec = emptyChunkRecord(x, y, baseline, baseYear);
    regional.chunks[key] = rec;
    return rec;
}

export function loadedChunkKeys() {
    const keys = new Set();
    const states = state.chunkStreaming && typeof state.chunkStreaming === "object" ? state.chunkStreaming.states : null;
    if (states && typeof states === "object") {
        for (const [key, row] of Object.entries(states)) {
            if (row && ["loaded", "loading", "active-simulated", "partial-simulated", "active_simulated", "partial_simulated"].includes(row.state)) keys.add(key);
        }
    }
    const canvas = state.canvas;
    if (canvas && Number(canvas.width) > 0 && Number(canvas.height) > 0) {
        const zoom = Math.max(0.001, finite(state.zoom, 1));
        const cellPx = 48 * zoom;
        const left = Math.floor((finite(state.camera?.x, 0)) / cellPx / CHUNK_SIZE);
        const top = Math.floor((finite(state.camera?.y, 0)) / cellPx / CHUNK_SIZE);
        const right = Math.floor((finite(state.camera?.x, 0) + canvas.width) / cellPx / CHUNK_SIZE);
        const bottom = Math.floor((finite(state.camera?.y, 0) + canvas.height) / cellPx / CHUNK_SIZE);
        for (let cx = left; cx <= right; cx++) for (let cy = top; cy <= bottom; cy++) {
            if (isChunkCoordinate(cx, cy)) keys.add(chunkId(cx, cy));
        }
    }
    return keys;
}

function exploredFrontierChunks() {
    const rows = [];
    const list = state.frontier?.exploredChunks;
    if (Array.isArray(list)) {
        for (const entry of list) {
            const cx = Math.floor(Number(entry?.cx)), cy = Math.floor(Number(entry?.cy));
            if (isChunkCoordinate(cx, cy)) rows.push(chunkId(cx, cy));
        }
    }
    // Live state keeps explored frontier chunks in a Map keyed "cx,cy"; the
    // serialized array form only exists in snapshots.
    if (state.frontier?.chunks && typeof state.frontier.chunks.entries === "function") {
        for (const [key, bits] of state.frontier.chunks) {
            if (bits && typeof bits.length === "number" && bits.length > 0) {
                let count = 0;
                for (let i = 0; i < bits.length; i++) count += Number(bits[i]) || 0;
                if (count === 0) continue;
            }
            const match = /^(-?\d+),(-?\d+)$/.exec(String(key));
            if (!match) continue;
            const cx = Number(match[1]), cy = Number(match[2]);
            if (isChunkCoordinate(cx, cy)) rows.push(chunkId(cx, cy));
        }
    }
    const seats = Array.isArray(state.settlements?.seats) ? state.settlements.seats : [];
    for (const seat of seats) {
        const cx = tileToChunk(Number(seat?.x)), cy = tileToChunk(Number(seat?.y));
        if (cx !== null && cy !== null && isChunkCoordinate(cx, cy)) rows.push(chunkId(cx, cy));
    }
    return [...new Set(rows)].sort((a, b) => {
        const [ax, ay] = a.split(",").map(Number), [bx, by] = b.split(",").map(Number);
        return ay - by || ax - bx;
    });
}

// ── one abstract year in one chunk ──────────────────────────────

function pushChunkEvent(regional, rec, year, kind, severity, label) {
    const event = { year, kind, severity: Math.round(severity), label };
    rec.events.push(event);
    if (rec.events.length > 4) rec.events.shift();
    regional.events.unshift({
        year, cx: rec.cx, cy: rec.cy, regionId: rec.regionId,
        kind, severity: Math.round(severity), label,
    });
    if (regional.events.length > REGIONAL_EVENT_LIMIT) regional.events.length = REGIONAL_EVENT_LIMIT;
}

function simulateChunkYear(rec, year, baseline) {
    const regional = ensureRegionalState();
    const seed = Math.max(1, Math.floor(finite(state.worldSeed, 1)));
    const roll = salt => unit(seed, rec.cx, rec.cy, year + ":" + salt);
    const climate = String(state.worldOptions?.climate || "temperate");
    const arid = climate === "desert" || climate === "savanna" || baseline.biome === "desert" || baseline.biome === "steppe";
    const wet = climate === "swamp" || baseline.biome === "swamp" || baseline.biome === "dense-forest";
    const cold = climate === "tundra" || climate === "taiga" || baseline.biome === "snow" || baseline.biome === "tundra";
    const droughtPressure = baseline.moisture < 0.42 || arid ? 0.26 : wet ? 0.06 : 0.14;
    const floodPressure = wet || baseline.moisture > 0.68 ? 0.24 : 0.07;
    const firePressure = baseline.forest > 46 && !wet ? (arid ? 0.22 : 0.1) : 0.025;
    const diseasePressure = rec.population > 30 ? 0.08 : 0.02;
    let hazard = null;
    if (roll("hazard") < 0.16) {
        const kindRoll = roll("hazard-kind");
        let acc = 0;
        const weighted = [
            ["drought", droughtPressure], ["flood", floodPressure],
            ["fire", firePressure], ["disease", diseasePressure],
        ];
        const total = weighted.reduce((sum, row) => sum + row[1], 0);
        for (const [kind, weight] of weighted) {
            acc += weight / total;
            if (kindRoll <= acc) { hazard = kind; break; }
        }
        hazard = hazard || "drought";
        const severity = Math.round(18 + roll("hazard-severity") * 52);
        if (hazard === "drought") {
            rec.moisture = clamp(rec.moisture - 0.18, 0, 1);
            rec.soil = clamp(rec.soil - severity * 0.06, 0, 100);
            rec.fertility = clamp(rec.fertility - severity * 0.05, 0, 100);
            rec.forest = clamp(rec.forest - severity * 0.07, 0, 100);
            rec.hazards.drought = clamp(rec.hazards.drought + severity * 0.45, 0, 100);
            pushChunkEvent(regional, rec, year, "drought", severity, "Drought in a frontier chunk (" + rec.cx + "," + rec.cy + ")");
        } else if (hazard === "flood") {
            rec.moisture = clamp(rec.moisture + 0.2, 0, 1);
            rec.fertility = clamp(rec.fertility + severity * 0.03, 0, 100);
            rec.soil = clamp(rec.soil - severity * 0.03, 0, 100);
            rec.resources.timber = clamp(rec.resources.timber - severity * 0.05, 0, 100);
            rec.hazards.flood = clamp(rec.hazards.flood + severity * 0.45, 0, 100);
            pushChunkEvent(regional, rec, year, "flood", severity, "Flood in a frontier chunk (" + rec.cx + "," + rec.cy + ")");
        } else if (hazard === "fire") {
            rec.forest = clamp(rec.forest - severity * 0.22, 0, 100);
            rec.resources.timber = clamp(rec.resources.timber - severity * 0.2, 0, 100);
            for (const species of Object.keys(rec.wildlife)) rec.wildlife[species] = Math.max(0, Math.round(rec.wildlife[species] * (1 - severity / 240)));
            rec.hazards.fire = clamp(rec.hazards.fire + severity * 0.5, 0, 100);
            pushChunkEvent(regional, rec, year, "fire", severity, "Wildfire in a frontier chunk (" + rec.cx + "," + rec.cy + ")");
        } else {
            const loss = Math.round(rec.population * severity / 220);
            rec.population = Math.max(0, rec.population - loss);
            for (const species of Object.keys(rec.wildlife)) rec.wildlife[species] = Math.max(0, Math.round(rec.wildlife[species] * (1 - severity / 320)));
            rec.hazards.disease = clamp(rec.hazards.disease + severity * 0.45, 0, 100);
            pushChunkEvent(regional, rec, year, "disease", severity, "Disease in a frontier chunk (" + rec.cx + "," + rec.cy + ")");
        }
        regional.totals.hazards += 1;
    }
    // Seasonal relief. Each hazard decays; cold winters slow forest growth.
    for (const key of HAZARD_KEYS) rec.hazards[key] = clamp(rec.hazards[key] * 0.62, 0, 100);
    rec.moisture = clamp(rec.moisture + (baseline.moisture - rec.moisture) * 0.25, 0, 1);
    // Forest growth, logging and natural regeneration.
    const capacity = Math.max(0, Math.min(100, rec.forestCapacity || baseline.forestCapacity));
    const growthFactor = (cold ? 0.045 : 0.075) + rec.moisture * 0.04;
    const logging = rec.population > 0 ? Math.min(0.05, rec.population / 4000) : 0;
    const forestBefore = rec.forest;
    rec.forest = clamp(rec.forest + (capacity - rec.forest) * growthFactor - rec.forest * logging, 0, 100);
    rec.resources.timber = clamp(rec.resources.timber + (rec.forest * 0.94 - rec.resources.timber) * 0.34, 0, 100);
    // Soil and fertility follow the ground and recover slowly.
    rec.soil = clamp(rec.soil + (baseline.soil - rec.soil) * 0.08, 0, 100);
    rec.fertility = clamp(rec.fertility + (baseline.fertility - rec.fertility) * 0.1 + (hazard === "flood" ? 1 : 0), 0, 100);
    // Resource regeneration. Stone and ore are slow; precious/rare slower still.
    const regen = (key, rate, baseKey = key) => {
        const cap = baseline.resources[baseKey] ?? 0;
        rec.resources[key] = clamp(rec.resources[key] + Math.max(0.04, (cap - rec.resources[key]) * rate), 0, 100);
    };
    regen("stone", 0.035);
    regen("ore", 0.025);
    regen("coal", 0.03);
    regen("precious", 0.012);
    regen("rare", 0.009);
    rec.resources.agriculture = clamp(rec.resources.agriculture + (baseline.resources.agriculture * (rec.fertility / Math.max(1, baseline.fertility || 1)) - rec.resources.agriculture) * 0.25, 0, 100);
    rec.resources.water = clamp(rec.resources.water + (baseline.resources.water * (0.75 + rec.moisture * 0.35) - rec.resources.water) * 0.3, 0, 100);
    rec.water = rec.resources.water;
    rec.resources.fish = clamp(rec.resources.fish + (baseline.resources.fish * (0.6 + rec.resources.water / 160) - rec.resources.fish) * 0.18, 0, 100);
    // Wildlife growth toward baseline carrying capacity.
    let wildlifeTotal = 0;
    for (const [species, count] of Object.entries(rec.wildlife)) {
        const baseCount = Math.max(1, Number(baseline.wildlife[species]) || 1);
        const cap = Math.max(1, Math.round(baseCount * (0.72 + rec.resources.game / 180)));
        const next = count + (cap - count) * 0.11;
        rec.wildlife[species] = Math.max(0, Math.round(next));
        wildlifeTotal += rec.wildlife[species];
    }
    rec.resources.game = clamp(rec.resources.game + (baseline.resources.game * (0.62 + Math.min(1, wildlifeTotal / Math.max(1, rec.wildlifeBaseline || 1)) * 0.4) - rec.resources.game) * 0.2, 0, 100);
    rec.wildlifeBaseline = Math.max(1, wildlifeTotal);
    // Simplified population and production for a remote settlement or camp.
    const sitePop = baseline.landRatio > 0.1 ? Math.round(clamp(4 + baseline.resources.agriculture * 0.4 + baseline.resources.timber * 0.18 + rec.prosperity * 0.12, 0, 220)) : 0;
    const popTarget = Math.max(baseline.population, sitePop);
    rec.population = Math.max(0, Math.round(rec.population + (popTarget - rec.population) * 0.08));
    rec.prosperity = clamp(rec.prosperity + (rec.resources.agriculture * 0.25 + rec.resources.timber * 0.12 + rec.resources.stone * 0.08 + wildlifeTotal * 0.05 - 16) * 0.12, 0, 100);
    const food = Math.round(rec.population * 0.55 + rec.resources.agriculture * 0.12 + rec.resources.fish * 0.05);
    const timber = Math.round(rec.forest * 0.08 + rec.resources.timber * 0.08);
    const goods = Math.round((rec.resources.ore + rec.resources.stone + rec.resources.coal + rec.population * 0.1) * 0.06);
    rec.production.food += food;
    rec.production.timber += timber;
    rec.production.goods += goods;
    regional.totals.timber += timber;
    regional.totals.food += food;
    regional.totals.goods += goods;
    // Trade movement: surplus leaves toward a deterministic neighbour region.
    const surplus = Math.max(rec.resources.timber, rec.resources.stone, rec.resources.food ?? 0, rec.resources.agriculture, rec.resources.fish) - 42;
    if (surplus > 0 && rec.population > 0) {
        const amount = Math.round(surplus * 0.2);
        const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1]];
        const dir = dirs[Math.floor(roll("trade") * dirs.length) % dirs.length];
        rec.trade.exports += amount;
        regional.totals.migrations += 0;
        if (regional.migrations.length >= REGIONAL_MIGRATION_LIMIT) regional.migrations.pop();
        regional.migrations.unshift({
            year, from: chunkId(rec.cx, rec.cy), to: chunkId(rec.cx + dir[0], rec.cy + dir[1]),
            species: "goods", count: amount,
        });
    }
    // Aggression history is capped; no per-tile work happened here.
    rec.lastYear = Math.max(rec.lastYear, Math.floor(year));
    rec.activeYears += 1;
    rec.migrated = Math.max(0, rec.migrated + (forestBefore < rec.forest ? 1 : 0));
    return rec;
}

function migrateWildlife(records, year, regional, loaded = new Set()) {
    const seed = Math.max(1, Math.floor(finite(state.worldSeed, 1)));
    const moved = [];
    records.sort((a, b) => chunkId(a.cx, a.cy) < chunkId(b.cx, b.cy) ? -1 : 1);
    for (const rec of records) {
        const speciesList = Object.keys(rec.wildlife);
        if (!speciesList.length) continue;
        const drought = rec.hazards.drought >= 18;
        const pressure = drought || rec.hazards.fire >= 18 || rec.hazards.flood >= 24 || rec.population > 4;
        if (!pressure) continue;
        const species = speciesList[Math.floor(unit(seed, rec.cx, rec.cy, year + ":migrate-species") * speciesList.length) % speciesList.length];
        const count = rec.wildlife[species] || 0;
        const step = Math.max(count > 4 ? 1 : 0, Math.floor(count * (drought ? 0.12 : 0.06)));
        if (step <= 0) continue;
        const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1]];
        const dir = dirs[Math.floor(unit(seed, rec.cx, rec.cy, year + ":migrate-dir") * dirs.length) % dirs.length];
        const nx = rec.cx + dir[0], ny = rec.cy + dir[1];
        if (!isChunkCoordinate(nx, ny)) continue;
        // Loaded chunks stay with their live systems; migrants turn toward the
        // next unloaded neighbour instead of writing into an active chunk.
        const targetKey = chunkId(nx, ny);
        if (loaded.has(targetKey)) {
            const alt = dirs[(dirs.indexOf(dir) + 1) % dirs.length];
            const ax = rec.cx + alt[0], ay = rec.cy + alt[1];
            if (!isChunkCoordinate(ax, ay) || loaded.has(chunkId(ax, ay))) continue;
            dir[0] = alt[0]; dir[1] = alt[1];
        }
        const tx = rec.cx + dir[0], ty = rec.cy + dir[1];
        const target = ensureRegionalChunk(tx, ty, year);
        if (!target) continue;
        rec.wildlife[species] = count - step;
        target.wildlife[species] = (target.wildlife[species] || 0) + step;
        target.migrated += step;
        rec.migrated += step;
        moved.push({ year, from: chunkId(rec.cx, rec.cy), to: chunkId(tx, ty), species, count: step });
        regional.totals.migrations += 1;
    }
    for (const row of moved) {
        regional.migrations.unshift(row);
        if (regional.migrations.length > REGIONAL_MIGRATION_LIMIT) regional.migrations.length = REGIONAL_MIGRATION_LIMIT;
    }
}

// Once per year, advance a bounded slice of unloaded/discovered chunks in a
// deterministic round robin. Idempotent for the same year and realm state.
export function advanceRegionalSimulation({ year = null, budget = REGIONAL_ANNUAL_BUDGET } = {}) {
    const regional = ensureRegionalState();
    // The annual rollover calls this with no year, and `finite(null, x)` is 0
    // because Number(null) is 0, so the fallback has to be read explicitly:
    // otherwise the ledger pinned itself to year 1 and the frontier stopped
    // living after its first slice.
    const requestedYear = Number(year);
    const fallbackYear = Math.max(1, Math.floor(finite(state.year, 1)));
    const currentYear = Math.max(1, Math.floor(Number.isFinite(requestedYear) && requestedYear > 0 ? requestedYear : fallbackYear));
    if (regional.lastUpdatedYear >= currentYear) return regional;
    const loaded = loadedChunkKeys();
    const eligible = exploredFrontierChunks().filter(key => !loaded.has(key));
    if (!eligible.length) {
        regional.lastUpdatedYear = currentYear;
        return regional;
    }
    const limit = Math.max(1, Math.min(64, Math.floor(finite(budget, REGIONAL_ANNUAL_BUDGET))));
    const start = ((regional.cursor % eligible.length) + eligible.length) % eligible.length;
    const processed = [];
    for (let index = 0; index < Math.min(limit, eligible.length); index++) {
        const key = eligible[(start + index) % eligible.length];
        const [cx, cy] = key.split(",").map(Number);
        const rec = ensureRegionalChunk(cx, cy, currentYear);
        if (!rec) continue;
        if (rec.lastYear >= currentYear) continue;
        const baseline = chunkBaseline(cx, cy);
        // A chunk that returns after a long absence catches up year by year
        // with the same deterministic function, never a single special case.
        const fromYear = Math.max(rec.lastYear + 1, currentYear - 250);
        for (let y = fromYear; y <= currentYear; y++) simulateChunkYear(rec, y, baseline);
        processed.push(rec);
    }
    migrateWildlife(processed, currentYear, regional, loaded);
    regional.cursor = (start + limit) % eligible.length;
    regional.lastUpdatedYear = currentYear;
    regional.totals.years += 1;
    regional.totals.chunksSimulated += processed.length;
    return regional;
}

// Sync a chunk that has just become visible again: catch it up to the current
// year before live systems read it, so unloading never freezes its history.
export function materializeRegionalChunk(cx, cy) {
    const x = Math.floor(Number(cx)), y = Math.floor(Number(cy));
    if (!isChunkCoordinate(x, y)) return null;
    const year = Math.max(1, Math.floor(finite(state.year, 1)));
    const rec = ensureRegionalChunk(x, y, year);
    if (!rec) return null;
    const baseline = chunkBaseline(x, y);
    const fromYear = Math.max(rec.lastYear + 1, year - 250);
    for (let y2 = fromYear; y2 <= year; y2++) simulateChunkYear(rec, y2, baseline);
    return rec;
}

// ── read-side summaries ─────────────────────────────────────────

export function getRegionalChunkSummary(cx, cy) {
    const x = Math.floor(Number(cx)), y = Math.floor(Number(cy));
    const baseline = getChunkRegionalProfile(x, y);
    if (!baseline) return null;
    const rec = getRegionalChunk(x, y);
    return {
        chunkId: chunkId(x, y), regionId: baseline.regionId,
        biome: baseline.biome, specialty: baseline.specialty,
        forest: rec.forest, forestCapacity: rec.forestCapacity,
        soil: rec.soil, fertility: rec.fertility, water: rec.resources.water,
        resources: { ...rec.resources },
        wildlife: { ...rec.wildlife },
        population: rec.population, prosperity: rec.prosperity,
        hazards: { ...rec.hazards }, lastYear: rec.lastYear,
        events: rec.events.map(event => ({ ...event })),
        site: { ...baseline.site },
        loaded: loadedChunkKeys().has(chunkId(x, y)),
    };
}

export function getRegionalSnapshot() {
    const regional = ensureRegionalState();
    const regions = new Map();
    let tracked = 0, forestTotal = 0, wildlifeTotal = 0, populationTotal = 0;
    for (const rec of Object.values(regional.chunks)) {
        tracked += 1;
        forestTotal += rec.forest;
        populationTotal += rec.population;
        for (const count of Object.values(rec.wildlife)) wildlifeTotal += count;
        let row = regions.get(rec.regionId);
        if (!row) {
            row = {
                id: rec.regionId, chunks: 0, forest: 0, population: 0,
                wildlife: 0, hazards: 0, specialty: chunkBaseline(rec.cx, rec.cy).specialty,
                timber: 0, food: 0,
            };
            regions.set(rec.regionId, row);
        }
        row.chunks += 1;
        row.forest += rec.forest;
        row.population += rec.population;
        row.timber += rec.production.timber;
        row.food += rec.production.food;
        for (const count of Object.values(rec.wildlife)) row.wildlife += count;
        row.hazards += HAZARD_KEYS.reduce((sum, key) => sum + rec.hazards[key], 0);
    }
    const regionRows = [...regions.values()].map(row => ({
        ...row,
        forest: Math.round(row.forest / Math.max(1, row.chunks)),
        hazards: Math.round(row.hazards / Math.max(1, row.chunks)),
    })).sort((a, b) => a.id < b.id ? -1 : 1);
    return {
        version: regional.version,
        year: Math.max(1, Math.floor(finite(state.year, 1))),
        lastUpdatedYear: regional.lastUpdatedYear,
        trackedChunks: tracked,
        loadedChunks: loadedChunkKeys().size,
        annualBudget: REGIONAL_ANNUAL_BUDGET,
        totals: {
            ...regional.totals,
            forestAverage: tracked ? Math.round(forestTotal / tracked) : 0,
            wildlife: wildlifeTotal,
            population: populationTotal,
        },
        regions: regionRows.slice(0, 12),
        events: regional.events.slice(0, 8).map(event => ({ ...event })),
        migrations: regional.migrations.slice(0, 8).map(row => ({ ...row })),
        ready: tracked > 0,
    };
}

// Rows indexed into the existing chunk delta domains (resources, animals,
// events) so chunk records show regional changes without a second save file.
export function regionalChunkDeltaRows(source) {
    // Callers that pass a save snapshot must get rows derived from that
    // snapshot only. Reading live state here makes an async chunk save race
    // the next simulation tick and drop changed chunks from the store.
    const regional = source === undefined
        ? ensureRegionalState()
        : (source && typeof source === "object" && !Array.isArray(source) ? source : { chunks: {} });
    const chunks = regional.chunks && typeof regional.chunks === "object" ? regional.chunks : {};
    const resources = [], animals = [], events = [];
    for (const rec of Object.values(chunks)) {
        if (!rec || typeof rec !== "object") continue;
        const stock = rec.resources && typeof rec.resources === "object" ? rec.resources : {};
        resources.push([
            "regional", rec.cx, rec.cy,
            round(stock.timber, 1), round(stock.stone, 1), round(stock.ore, 1),
            round(stock.coal, 1), round(stock.precious, 1), round(stock.rare, 1),
            round(rec.fertility, 1), round(stock.fish, 1), round(stock.water, 1),
            round(stock.game, 1), Math.round(Number(rec.population) || 0), Math.round(Number(rec.forest) || 0),
        ]);
        const wildlife = rec.wildlife && typeof rec.wildlife === "object" ? rec.wildlife : {};
        for (const [species, count] of Object.entries(wildlife).slice(0, 4)) {
            animals.push(["regional-fauna", rec.cx, rec.cy, species, Math.round(Number(count) || 0)]);
        }
        const tx = rec.cx * CHUNK_SIZE + CHUNK_SIZE / 2;
        const ty = rec.cy * CHUNK_SIZE + CHUNK_SIZE / 2;
        const recEvents = Array.isArray(rec.events) ? rec.events : [];
        for (const event of recEvents.slice(-2)) {
            events.push(["regional", tx, ty, String(event?.kind || "event").slice(0, 24) + ":" + Math.round(Number(event?.severity) || 0), Number(event?.year) || 0]);
        }
    }
    return { resources, animals, events };
}

export function resetRegionalSimulation() {
    profileCache.clear();
    state.regional = createRegionalState();
    return state.regional;
}
