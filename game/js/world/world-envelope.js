// ═══════════════════════════════════════════════════════════════
//  WORLD ENVELOPE — durable chunk identity, index and deltas
//
//  The world envelope is the index of the save system, not a second save
//  system. It names the world (worldId), records the original finite region
//  (legacyBounds) and lists every chunk that was discovered or changed as a
//  compact chunkIndex entry. The authoritative data stays in the existing
//  domain ledgers of the snapshot (roads, treeVegetation, geology, water,
//  entities, frontier, ...); every chunk record below is a compact delta
//  derived from those ledgers.
//
//  Durable rule: what follows from the seed and the coordinate (the generated
//  base terrain) is never stored. A chunk record stores only coordinates,
//  versions, discovery state, player changes and a checksum. The base can
//  always be regenerated from worldId + generatorVersion + cx, cy.
//
//  Key grammar: every tile ledger uses "x:y"; chunk keys are "cx,cy" with
//  Math.floor, so negative coordinates stay west/north of the origin.
// ═══════════════════════════════════════════════════════════════

import {
    CHUNK_SIZE, chunkId, isChunkCoordinate, isWorldTile, parseTileId, tileToChunk, tileId,
} from "./coordinates.js";
import {
    FRONTIER_GENERATOR_VERSIONS, FRONTIER_MAX_EXPLORED_CHUNKS,
    decodeFrontierChunkBits, isSupportedFrontierGeneratorVersion,
} from "./frontier.js";
import { resolveSavedTerrainVersion, resolveWorldDimensions } from "./terrain-model.js";
import { regionalChunkDeltaRows } from "../systems/regional-simulation.js";

export const WORLD_ENVELOPE_VERSION = 1;
export const CHUNK_RECORD_VERSION = 1;
export const CHUNK_DATA_VERSION = 1;
// Indexed chunks cover the frontier explored cap plus the legacy finite grid,
// explored tiles and tile-keyed delta locations (e.g. far buildings or roads).
// Keep the frontier cap itself untouched at FRONTIER_MAX_EXPLORED_CHUNKS.
export const CHUNK_INDEX_LIMIT = FRONTIER_MAX_EXPLORED_CHUNKS + 4096;
export const CHUNK_RECORD_MAX_DELTAS = 50000;
export const CHUNK_RECORD_MAX_ENTRY = 16;
export const WORLD_KEY_GRAMMAR = "^-?\\d+:-?\\d+$";
export const WORLD_MODES = Object.freeze(["legacy", "endless"]);

// Compact delta buckets. Every bucket holds arrays of small primitive rows.
export const CHUNK_DELTA_DOMAINS = Object.freeze([
    "buildings", "roads", "fields", "vegetation", "resources", "water",
    "land", "settlements", "animals", "places", "events", "expeditions",
]);
const DELTA_DOMAIN_SET = new Set(CHUNK_DELTA_DOMAINS);
const RECORD_FIELDS = new Set([
    "recordVersion", "dataVersion", "worldId", "key", "cx", "cy",
    "generatorVersion", "terrainVersion", "discovered", "deltas",
    "simulation", "deltaHash", "checksum", "savedAt", "revision",
]);
const HEX_HASH = /^[0-9a-f]{8,16}$/;
const EXPLORED_BITS_HEX = /^[0-9a-f]{256}$/;

export class WorldEnvelopeError extends Error {
    constructor(message, { code = "INVALID_WORLD_ENVELOPE", field = null } = {}) {
        super(message);
        this.name = "WorldEnvelopeError";
        this.code = code;
        this.field = field;
    }
}

export class WorldEnvelopeLimitError extends WorldEnvelopeError {
    constructor(count, limit = CHUNK_INDEX_LIMIT) {
        super("The world index exceeds the supported chunk storage limit (" + count + " > " + limit + " chunks).");
        this.name = "WorldEnvelopeLimitError";
        this.code = "WORLD_ENVELOPE_LIMIT";
        this.field = "world.chunkIndex";
        this.count = count;
        this.limit = limit;
    }
}

// ── deterministic hashing ──────────────────────────────────────

const FNV_OFFSET = 0x811c9dc5;
const FNV_PRIME = 0x01000193;

function fnv1a32(text, seed = FNV_OFFSET) {
    let hash = seed >>> 0;
    for (let i = 0; i < text.length; i++) {
        hash ^= text.charCodeAt(i);
        hash = Math.imul(hash, FNV_PRIME);
    }
    return hash >>> 0;
}

// Stable JSON: object keys are sorted so two equal worlds hash equally
// regardless of property insertion order. Undefined members are skipped.
export function canonicalJson(value) {
    if (value === null || value === undefined) return "null";
    const type = typeof value;
    if (type === "number") return Number.isFinite(value) ? JSON.stringify(value) : "null";
    if (type === "boolean") return value ? "true" : "false";
    if (type === "string") return JSON.stringify(value);
    if (Array.isArray(value)) return "[" + value.map(canonicalJson).join(",") + "]";
    if (type === "object") {
        const keys = Object.keys(value).sort();
        const parts = [];
        for (const key of keys) {
            const member = value[key];
            if (member === undefined) continue;
            parts.push(JSON.stringify(key) + ":" + canonicalJson(member));
        }
        return "{" + parts.join(",") + "}";
    }
    return "null";
}

export function hashHex(value) {
    const text = typeof value === "string" ? value : canonicalJson(value);
    const low = fnv1a32(text);
    const high = fnv1a32(text, 0x9e3779b9);
    return low.toString(16).padStart(8, "0") + high.toString(16).padStart(8, "0");
}

// ── world identity ─────────────────────────────────────────────

export function emptyChunkDeltas() {
    const deltas = {};
    for (const domain of CHUNK_DELTA_DOMAINS) deltas[domain] = [];
    return deltas;
}

function legacyBoundsOf(source) {
    const options = source.worldOptions && typeof source.worldOptions === "object" ? source.worldOptions : {};
    let dimensions = null;
    try {
        dimensions = resolveWorldDimensions(options);
    } catch { /* fall back to the classic finite grid */ }
    const w = Math.max(1, Math.floor(Number(dimensions?.w) || 176));
    const h = Math.max(1, Math.floor(Number(dimensions?.h) || 176));
    return { w, h };
}

function frontierGeneratorVersionOf(snapshot) {
    const raw = snapshot?.frontier?.generatorVersion;
    const version = Number(raw);
    if (Number.isInteger(version) && isSupportedFrontierGeneratorVersion(version)) return version;
    return FRONTIER_GENERATOR_VERSIONS[0];
}

export function worldIdOf({ seed, terrainVersion, generatorVersion, legacyBounds, worldOptions }) {
    const bounds = legacyBounds || { w: 176, h: 176 };
    const optionsDigest = hashHex(worldOptions && typeof worldOptions === "object" ? worldOptions : {}).slice(0, 8);
    return "w1-" + Math.floor(Number(seed) || 0) + "-t" + Math.floor(Number(terrainVersion) || 1)
        + "-g" + Math.floor(Number(generatorVersion) || 1)
        + "-" + bounds.w + "x" + bounds.h + "-" + optionsDigest;
}

// The identity is a pure function of seed, saved terrain version, frontier
// generator version, the original finite region and the world options.
export function deriveWorldIdentity(snapshot) {
    const source = snapshot && typeof snapshot === "object" ? snapshot : {};
    const seed = Math.floor(Number(source.worldSeed ?? source.seed) || 0);
    const terrainVersion = resolveSavedTerrainVersion(source.terrainVersion);
    const generatorVersion = frontierGeneratorVersionOf(source);
    const legacyBounds = legacyBoundsOf(source);
    const worldOptions = source.worldOptions && typeof source.worldOptions === "object"
        ? { ...source.worldOptions } : {};
    const mode = source.frontier && source.frontier.mode !== "island" && source.frontier.enabled !== false
        ? "endless" : "legacy";
    const worldId = worldIdOf({ seed, terrainVersion, generatorVersion, legacyBounds, worldOptions });
    return { worldId, seed, terrainVersion, generatorVersion, legacyBounds, worldOptions, mode, chunkSize: CHUNK_SIZE };
}

// ── delta collection (compact per-chunk change rows) ───────────

function finiteTile(value) {
    const number = Number(value);
    if (!Number.isFinite(number)) return null;
    const tile = Math.floor(number);
    return isWorldTile(tile, tile) ? tile : null;
}

function isBuildingType(type) {
    return type < 20 || (type >= 60 && type <= 91);
}

function directionKey(key) {
    return parseTileId(key);
}

// Generator form: yields between ledger sections and inside the long tile
// walks so an automatic save can bake the envelope in bounded slices. The
// synchronous collectChunkDeltas() drains the same steps, so both paths build
// exactly the same rows.
function* collectChunkDeltasSteps(snapshot) {
    const source = snapshot && typeof snapshot === "object" ? snapshot : {};
    const identity = deriveWorldIdentity(source);
    const bounds = identity.legacyBounds;
    const map = new Map();
    let totalEntries = 0;

    function bucket(cx, cy) {
        const key = chunkId(cx, cy);
        let entry = map.get(key);
        if (!entry) {
            entry = { cx, cy, key, deltas: emptyChunkDeltas(), entries: 0 };
            map.set(key, entry);
        }
        return entry;
    }

    function add(domain, tileX, tileY, row) {
        if (!DELTA_DOMAIN_SET.has(domain) || !isWorldTile(tileX, tileY)) return;
        const cx = tileToChunk(tileX);
        const cy = tileToChunk(tileY);
        if (!isChunkCoordinate(cx, cy)) return;
        const entry = bucket(cx, cy);
        entry.deltas[domain].push(row);
        entry.entries += 1;
        totalEntries += 1;
    }

    function* addTileKeyedSteps(domain, ledger, mapper) {
        if (!ledger || typeof ledger !== "object" || Array.isArray(ledger)) return;
        let seen = 0;
        for (const [key, record] of Object.entries(ledger)) {
            const point = directionKey(key);
            if (!point) continue;
            const row = mapper(record, point);
            if (row) add(domain, point.x, point.y, row);
            if ((++seen & 255) === 0) yield;
        }
    }

    // Buildings (raise/destroy), construction sites and fields.
    const entities = Array.isArray(source.entities) ? source.entities : [];
    for (let entityIndex = 0; entityIndex < entities.length; entityIndex++) {
        const entity = entities[entityIndex];
        if ((entityIndex & 63) === 63) yield;
        if (!entity || typeof entity !== "object" || entity.dead) continue;
        const type = Number(entity.type);
        const tileX = finiteTile(entity.x);
        const tileY = finiteTile(entity.y);
        if (tileX === null || tileY === null) continue;
        if (isBuildingType(type) || (entity.construction && typeof entity.construction === "object")) {
            const stage = entity.construction && typeof entity.construction === "object"
                ? Math.max(1, Math.min(3, Math.floor(Number(entity.construction.stage) || 1))) : 0;
            add("buildings", tileX, tileY, [
                String(entity.id || ""), type, tileX, tileY, stage,
            ]);
        }
        const field = entity.field && typeof entity.field === "object" ? entity.field : null;
        if (field || type === 2) {
            const crop = String(field?.crop || field?.kind || field?.type || "").slice(0, 24);
            const stage = String(field?.stage || "").slice(0, 24);
            const growth = Math.max(0, Math.min(100, Math.round((Number(field?.growth) || 0) * 10) / 10));
            const fertility = Math.max(0, Math.min(100, Math.round((Number(field?.fertility) || 0) * 10) / 10));
            const harvests = Math.max(0, Math.floor(Number(field?.harvests) || 0));
            add("fields", tileX, tileY, [String(entity.id || ""), tileX, tileY, crop, stage, growth, fertility, harvests]);
        }
        if (type === 50) add("places", tileX, tileY, ["ruin", tileX, tileY]);
    }

    // Roads and trade posts stay coordinate ledgers ("x:y"). Bridges keep
    // their explicit structure tag so a reloaded crossing is still a bridge.
    yield* addTileKeyedSteps("roads", source.roads?.tiles, (tile, point) => {
        const row = [point.x, point.y, String(tile?.type || "")];
        if (tile?.structure === "bridge") row.push("bridge");
        return row;
    });

    // Vegetation changes: felled / planted trees and succession breaks.
    yield* addTileKeyedSteps("vegetation", source.treeVegetation?.tiles, (record, point) => [
        "tree", point.x, point.y,
        Array.isArray(record?.felled) ? record.felled.length : 0,
        Array.isArray(record?.planted) ? record.planted.length : 0,
        Array.isArray(record?.established) ? record.established.length : 0,
    ]);
    yield* addTileKeyedSteps("vegetation", source.forestSuccession?.tiles, (_record, point) => [
        "succession", point.x, point.y,
    ]);
    yield* addTileKeyedSteps("vegetation", source.forestSuccession?.breaks, (_value, point) => [
        "break", point.x, point.y,
    ]);
    yield* addTileKeyedSteps("vegetation", source.forestSuccession?.drainage, (_value, point) => [
        "drain", point.x, point.y,
    ]);

    // Resource changes: resource stock departures are indexed by legacy cell
    // index (x = i % w, y = floor(i / w)) and become tile deltas.
    const geography = source.resourceGeography;
    if (geography && typeof geography === "object") {
        for (const kind of ["forest", "stone", "forestCapacity", "stoneCapacity"]) {
            const rows = geography[kind];
            if (!Array.isArray(rows)) continue;
            for (let rowIndex = 0; rowIndex < rows.length; rowIndex++) {
                const row = rows[rowIndex];
                if ((rowIndex & 127) === 127) yield;
                if (!Array.isArray(row) || row.length !== 2) continue;
                const index = Math.floor(Number(row[0]));
                if (!(index >= 0)) continue;
                const tileX = index % bounds.w;
                const tileY = Math.floor(index / bounds.w);
                add("resources", tileX, tileY, ["stock", kind, tileX, tileY, Math.floor(Number(row[1]) || 0)]);
            }
        }
    }
    yield* addTileKeyedSteps("resources", source.geology?.tiles, (record, point) => {
        const works = record?.works && typeof record.works === "object" ? record.works : null;
        if (works && (works.kind === "mine" || works.kind === "quarry")) {
            return ["works", point.x, point.y, String(works.kind)];
        }
        return null;
    });
    // Land reshaping: terraces, drainage and the biome works ledgers.
    // Regional simulation: per-chunk stocks, wildlife and recent events are
    // indexed into the existing resources, animals and events delta buckets.
    const regionalRows = regionalChunkDeltaRows(source.regional);
    for (const row of regionalRows.resources) add("resources", row[1] * CHUNK_SIZE, row[2] * CHUNK_SIZE, row);
    for (const row of regionalRows.animals) add("animals", row[1] * CHUNK_SIZE, row[2] * CHUNK_SIZE, row);
    for (const row of regionalRows.events) add("events", row[1], row[2], row);
    yield* addTileKeyedSteps("land", source.geology?.tiles, (record, point) => {
        const works = record?.works && typeof record.works === "object" ? record.works : null;
        if (works && (works.kind === "mine" || works.kind === "quarry")) return null;
        const terrace = record?.terrace?.active ? "terrace" : "reshaped";
        return [
            "geology", point.x, point.y, terrace,
            record?.mapped ? 1 : 0, record?.prospected ? 1 : 0,
            Math.max(0, Math.floor(Number(record?.mined) || 0)), record?.exhausted ? 1 : 0,
        ];
    });
    for (const [name, ledger] of [
        ["swampWorks", source.swampWorks], ["mountainWorks", source.mountainWorks],
        ["volcanoWorks", source.volcanoWorks], ["coastWorks", source.coastWorks],
    ]) {
        yield* addTileKeyedSteps("land", ledger?.tiles, (_record, point) => [name, point.x, point.y]);
    }

    // Water: drained/restored tiles with their explicit work ids. The lake
    // ledger (water.lakes) is keyed by hydrology lake id, not by tile, so it
    // stays in the snapshot water block and is not a chunk delta. Flood/surge
    // events and water history rows carry tile coordinates (see events below).
    yield* addTileKeyedSteps("water", source.water?.tiles, (tile, point) => {
        const works = tile?.works && typeof tile.works === "object" && !Array.isArray(tile.works)
            ? Object.keys(tile.works).sort().join(",") : "";
        return ["water", point.x, point.y, tile?.drained ? 1 : 0, tile?.restored ? 1 : 0, works];
    });

    // Founded settlements (owners slate seats).
    const seats = Array.isArray(source.settlements?.seats) ? source.settlements.seats : [];
    for (const seat of seats) {
        if (!seat || typeof seat !== "object") continue;
        const tileX = finiteTile(seat.x), tileY = finiteTile(seat.y);
        if (tileX === null || tileY === null) continue;
        add("settlements", tileX, tileY, [tileX, tileY, String(seat.buildingId || "")]);
    }

    // Settled animal herds and insect colonies.
    const fauna = source.forestFauna;
    if (fauna && typeof fauna === "object") {
        for (const herd of Array.isArray(fauna.herds) ? fauna.herds : []) {
            const tileX = finiteTile(herd?.x), tileY = finiteTile(herd?.y);
            if (tileX === null || tileY === null) continue;
            add("animals", tileX, tileY, ["herd", tileX, tileY, String(herd?.species || "")]);
        }
        for (const insect of Array.isArray(fauna.insects) ? fauna.insects : []) {
            const tileX = finiteTile(insect?.x), tileY = finiteTile(insect?.y);
            if (tileX === null || tileY === null) continue;
            add("animals", tileX, tileY, ["insects", tileX, tileY, String(insect?.species || "")]);
        }
    }

    // Special places: discovered biomes, expedition landmarks and ruins.
    // Discovery is durable state: a special biome, expedition landmark or
    // atlas region must change its delta row when the player charts it even
    // though its coordinates never move.
    const regions = Array.isArray(source.specialBiomes?.regions) ? source.specialBiomes.regions : [];
    for (const region of regions) {
        const tileX = finiteTile(region?.x), tileY = finiteTile(region?.y);
        if (tileX === null || tileY === null) continue;
        add("places", tileX, tileY, ["biome", tileX, tileY, String(region?.family || ""), region?.discovered ? 1 : 0]);
    }
    const royalExpeditions = source.exploration?.royal && typeof source.exploration.royal === "object"
        ? source.exploration.royal
        : (source.expeditions && typeof source.expeditions === "object" ? source.expeditions : null);
    const sites = Array.isArray(royalExpeditions?.sites) ? royalExpeditions.sites : [];
    for (const site of sites) {
        const tileX = finiteTile(site?.x), tileY = finiteTile(site?.y);
        if (tileX === null || tileY === null) continue;
        const row = [tileX, tileY, String(site?.type || ""), String(site?.id || ""), site?.known ? 1 : 0, site?.cleared ? 1 : 0];
        add("places", tileX, tileY, row);
        add("expeditions", tileX, tileY, ["site", ...row]);
    }
    if (royalExpeditions?.active && typeof royalExpeditions.active === "object") {
        const active = royalExpeditions.active;
        let tileX = finiteTile(active.x ?? active.siteX);
        let tileY = finiteTile(active.y ?? active.siteY);
        if (tileX === null || tileY === null) {
            // Real serializer output (normalizeActive) keeps only siteId.
            const site = sites.find(candidate => String(candidate?.id || "") === String(active.siteId || ""));
            if (site) {
                tileX = finiteTile(site.x);
                tileY = finiteTile(site.y);
            }
        }
        if (tileX !== null && tileY !== null) {
            add("expeditions", tileX, tileY, ["active", tileX, tileY, String(active.siteId || ""), String(active.phase || "")]);
        }
    }

    // Biome atlas: discovered regions, surveyed species and reintroduced
    // wildlife live on the region tile. These rows make animal settling and
    // place discovery first-class chunk deltas instead of snapshot-only data.
    const atlasRegions = Array.isArray(source.biomeAtlas?.regions) ? source.biomeAtlas.regions : [];
    const atlasWidth = Math.max(1, Number(bounds?.w) || 160);
    const atlasHeight = Math.max(1, Number(bounds?.h) || 160);
    for (let regionIndex = 0; regionIndex < atlasRegions.length; regionIndex++) {
        const region = atlasRegions[regionIndex];
        if (!region || typeof region !== "object" || !region.discovered) continue;
        // The real serializer (serializeBiomeAtlasState) stores only the region
        // id + state and omits x/y/width/height, so derive the same grid layout
        // the runtime uses (regionBounds) when the geometry is not in the save.
        let tileX = null;
        let tileY = null;
        if (Number.isFinite(Number(region.x)) && Number.isFinite(Number(region.y))
            && Number(region.width) > 0 && Number(region.height) > 0) {
            tileX = finiteTile(Number(region.x) + Number(region.width) / 2);
            tileY = finiteTile(Number(region.y) + Number(region.height) / 2);
        } else {
            const parsed = Number(String(region.id || "").replace(/^biome-/, ""));
            const index = Number.isInteger(parsed) && parsed >= 0 && parsed < 36 ? parsed : regionIndex;
            const column = index % 6;
            const row = Math.floor(index / 6);
            const x0 = Math.floor(column * atlasWidth / 6);
            const y0 = Math.floor(row * atlasHeight / 6);
            const x1 = Math.max(x0 + 1, Math.floor((column + 1) * atlasWidth / 6));
            const y1 = Math.max(y0 + 1, Math.floor((row + 1) * atlasHeight / 6));
            tileX = finiteTile((x0 + x1) / 2);
            tileY = finiteTile((y0 + y1) / 2);
        }
        if (tileX === null || tileY === null) continue;
        const regionId = String(region.id || "");
        const surveyLevel = Math.max(0, Math.floor(Number(region.surveyLevel) || 0));
        add("places", tileX, tileY, ["atlas-region", tileX, tileY, regionId, surveyLevel]);
        add("land", tileX, tileY, [
            "biome-region", tileX, tileY, regionId, surveyLevel,
            region.protectedArea ? 1 : 0,
            String(region.policy || "").slice(0, 24),
            String(region.focus || "").slice(0, 24),
        ]);
        const faunaRows = Array.isArray(region.fauna) ? region.fauna : [];
        for (const row of faunaRows) {
            if (!row || typeof row !== "object") continue;
            const population = Math.max(0, Math.round((Number(row.population) || 0) * 1000) / 1000);
            if (!row.discovered && population <= 0) continue;
            add("animals", tileX, tileY, [
                "biome-fauna", tileX, tileY, regionId, String(row.id || ""), population, row.discovered ? 1 : 0,
            ]);
        }
    }

    // Local events with a tile position: water floods/surges (water.events)
    // and water action history (water.history). eventTimeline events and
    // eventLog entries carry no tile coordinates in real saves, so they stay
    // in the global chronicle; if a future entry carries x/y it is indexed.
    function collectEvents(list, tag) {
        if (!Array.isArray(list)) return;
        for (const event of list) {
            if (!event || typeof event !== "object") continue;
            const tileX = finiteTile(event.x), tileY = finiteTile(event.y);
            if (tileX === null || tileY === null) continue;
            const label = String(event.title || event.label || event.kind || event.type || event.action || event.category || "").slice(0, 48);
            add("events", tileX, tileY, [tag, tileX, tileY, label]);
        }
    }
    collectEvents(source.water?.events, "water");
    collectEvents(source.water?.history, "water-history");
    collectEvents(source.eventTimeline?.events, "timeline");
    collectEvents(source.eventLog, "chronicle");

    // Deterministic ordering inside every chunk so equal worlds always hash
    // equally, independent of insertion order.
    // Sort by the canonical text of each row. The canonical text is computed
    // once per row instead of on every comparison; the comparator itself only
    // ever compared those two strings, so the order is identical (the sort is
    // stable for equal keys, exactly like the previous comparator returned 0).
    let sortedChunks = 0;
    for (const entry of map.values()) {
        for (const domain of CHUNK_DELTA_DOMAINS) {
            const rows = entry.deltas[domain].filter(row => Array.isArray(row));
            const keyed = rows.map(row => [canonicalJson(row), row]);
            keyed.sort((a, b) => a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0);
            entry.deltas[domain] = keyed.map(pair => pair[1]);
        }
        entry.entries = CHUNK_DELTA_DOMAINS.reduce((sum, domain) => sum + entry.deltas[domain].length, 0);
        if ((++sortedChunks & 15) === 15) yield;
    }

    return { identity, map, totalEntries };
}

export function collectChunkDeltas(snapshot) {
    return drainEnvelopeSteps(collectChunkDeltasSteps(snapshot));
}

// ── discovery state ────────────────────────────────────────────

// Returns per-chunk exploration data:
//  - bits: frontier 1,024-bit bitset hex per frontier chunk (authority: frontier)
//  - tiles: count of explored legacy-grid tiles inside each finite-region chunk
function* collectChunkDiscoverySteps(snapshot) {
    const bits = new Map();
    const tiles = new Map();
    const frontier = snapshot?.frontier;
    if (frontier && typeof frontier === "object" && !Array.isArray(frontier)) {
        if (Array.isArray(frontier.exploredChunks)) {
            for (let exploredIndex = 0; exploredIndex < frontier.exploredChunks.length; exploredIndex++) {
                if ((exploredIndex & 255) === 255) yield;
                const entry = frontier.exploredChunks[exploredIndex];
                const cx = Math.floor(Number(entry?.cx)), cy = Math.floor(Number(entry?.cy));
                if (!isChunkCoordinate(cx, cy)) continue;
                const decoded = decodeFrontierChunkBits(entry?.bits);
                if (!decoded) continue;
                const key = chunkId(cx, cy);
                const encoded = String(entry.bits);
                if (EXPLORED_BITS_HEX.test(encoded)) bits.set(key, encoded);
            }
        } else if (Array.isArray(frontier.explored)) {
            // Pre-schema-17 row form that could not be migrated yet.
            for (const row of frontier.explored) {
                if (!Array.isArray(row) || row.length !== 2) continue;
                const x = Number(row[0]), y = Number(row[1]);
                if (!isWorldTile(x, y)) continue;
                const cx = tileToChunk(x), cy = tileToChunk(y);
                if (!isChunkCoordinate(cx, cy)) continue;
                const key = chunkId(cx, cy);
                tiles.set(key, (tiles.get(key) || 0) + 1);
            }
        }
    }
    const explored = snapshot?.explored;
    if (Array.isArray(explored) && explored.length) {
        const height = Array.isArray(explored[0]) ? explored[0].length : 0;
        for (let x = 0; x < explored.length; x++) {
            if ((x & 15) === 15) yield;
            const column = explored[x];
            if (!Array.isArray(column)) continue;
            for (let y = 0; y < Math.min(height, column.length); y++) {
                if (!column[y]) continue;
                const cx = Math.floor(x / CHUNK_SIZE), cy = Math.floor(y / CHUNK_SIZE);
                if (!isChunkCoordinate(cx, cy)) continue;
                const key = chunkId(cx, cy);
                tiles.set(key, (tiles.get(key) || 0) + 1);
            }
        }
    }
    return { bits, tiles };
}

export function collectChunkDiscovery(snapshot) {
    return drainEnvelopeSteps(collectChunkDiscoverySteps(snapshot));
}

function drainEnvelopeSteps(generator) {
    let step = generator.next();
    while (!step.done) step = generator.next();
    return step.value;
}

// ── envelope build / validate / migrate ────────────────────────

function sortedChunkIndex(entries) {
    return entries.sort((a, b) => a.cy - b.cy || a.cx - b.cx);
}

function indexHashOf(chunkIndex) {
    return hashHex(chunkIndex.map(entry => [
        entry.cx, entry.cy, entry.domains, entry.deltaHash, entry.discovered ? 1 : 0,
    ]));
}

export function* buildWorldEnvelopeSteps(snapshot) {
    if (!snapshot || typeof snapshot !== "object" || Array.isArray(snapshot)) {
        throw new WorldEnvelopeError("A world envelope needs a realm snapshot.", { code: "INVALID_SNAPSHOT" });
    }
    const { identity, map, totalEntries } = yield* collectChunkDeltasSteps(snapshot);
    const discovery = yield* collectChunkDiscoverySteps(snapshot);
    const discoveredKeys = new Set([...discovery.bits.keys(), ...discovery.tiles.keys()]);
    const keys = new Set([...map.keys(), ...discoveredKeys]);
    if (keys.size > CHUNK_INDEX_LIMIT) throw new WorldEnvelopeLimitError(keys.size, CHUNK_INDEX_LIMIT);

    const chunkIndex = [];
    let withDeltas = 0, discovered = 0, deltaEntries = 0, indexedChunks = 0;
    for (const key of keys) {
        if ((++indexedChunks & 3) === 0) yield;
        const entry = map.get(key);
        const cx = entry ? entry.cx : Number(key.split(",")[0]);
        const cy = entry ? entry.cy : Number(key.split(",")[1]);
        if (!isChunkCoordinate(cx, cy)) continue;
        const deltas = entry ? entry.deltas : emptyChunkDeltas();
        const domains = CHUNK_DELTA_DOMAINS.filter(domain => deltas[domain].length > 0);
        const isDiscovered = discoveredKeys.has(key) || domains.length > 0;
        if (domains.length) {
            withDeltas += 1;
            deltaEntries += entry ? entry.entries : 0;
        }
        if (isDiscovered) discovered += 1;
        chunkIndex.push({
            cx, cy, domains,
            deltaHash: hashHex(deltas),
            discovered: isDiscovered,
        });
    }
    sortedChunkIndex(chunkIndex);
    const legacyBounds = { w: identity.legacyBounds.w, h: identity.legacyBounds.h };
    return {
        version: WORLD_ENVELOPE_VERSION,
        worldId: identity.worldId,
        mode: identity.mode,
        seed: identity.seed,
        chunkSize: CHUNK_SIZE,
        terrainVersion: identity.terrainVersion,
        generatorVersion: identity.generatorVersion,
        legacyBounds,
        start: { x: Math.floor(legacyBounds.w / 2), y: Math.floor(legacyBounds.h / 2) },
        keyGrammar: WORLD_KEY_GRAMMAR,
        limits: { maxChunks: CHUNK_INDEX_LIMIT, maxExploredChunks: FRONTIER_MAX_EXPLORED_CHUNKS },
        revision: Math.max(0, Math.floor(Number(snapshot.tick) || 0)),
        chunkIndex,
        counts: {
            chunks: chunkIndex.length,
            withDeltas,
            discovered,
            deltas: deltaEntries,
        },
        indexHash: indexHashOf(chunkIndex),
        totalEntries,
    };
}

// Synchronous build for every caller that holds the complete snapshot body.
// Drains the same steps as the incremental automatic save.
export function buildWorldEnvelope(snapshot) {
    return drainEnvelopeSteps(buildWorldEnvelopeSteps(snapshot));
}

// Schema 17 and older saves had no envelope. The migration derives the index
// from the saved seed, options, terrain version, frontier and ledgers. The old
// finite rectangle becomes the original world area (legacyBounds); nothing is
// regenerated or rewritten.
export function migrateWorldEnvelope(snapshot) {
    if (!snapshot || typeof snapshot !== "object" || Array.isArray(snapshot)) {
        throw new WorldEnvelopeError("A world envelope needs a realm snapshot.", { code: "INVALID_SNAPSHOT" });
    }
    if (snapshot.world !== undefined && snapshot.world !== null) {
        validateWorldEnvelopeSnapshot(snapshot.world);
        return snapshot.world;
    }
    return buildWorldEnvelope(snapshot);
}

export function validateWorldEnvelopeSnapshot(envelope) {
    function fail(message, details = {}) {
        throw new WorldEnvelopeError(message, details);
    }
    if (!envelope || typeof envelope !== "object" || Array.isArray(envelope)) {
        fail("Save data contains an invalid world envelope.", { code: "INVALID_WORLD_ENVELOPE", field: "world" });
    }
    if (envelope.version !== WORLD_ENVELOPE_VERSION) {
        fail("Save data contains an unsupported world envelope version.", { code: "INVALID_WORLD_VERSION", field: "world.version" });
    }
    if (typeof envelope.worldId !== "string" || !envelope.worldId || envelope.worldId.length > 160) {
        fail("Save data contains an invalid world id.", { code: "INVALID_WORLD_ID", field: "world.worldId" });
    }
    if (!WORLD_MODES.includes(envelope.mode)) {
        fail("Save data contains an invalid world mode.", { code: "INVALID_WORLD_MODE", field: "world.mode" });
    }
    if (!Number.isSafeInteger(Number(envelope.seed)) || Number(envelope.seed) <= 0) {
        fail("Save data contains an invalid world seed.", { code: "INVALID_WORLD_SEED", field: "world.seed" });
    }
    if (Number(envelope.chunkSize) !== CHUNK_SIZE) {
        fail("Save data contains an invalid world chunk size.", { code: "INVALID_WORLD_CHUNK_SIZE", field: "world.chunkSize" });
    }
    const terrainVersion = Number(envelope.terrainVersion);
    if (!Number.isInteger(terrainVersion) || terrainVersion < 1) {
        fail("Save data contains an invalid world terrain version.", { code: "INVALID_WORLD_TERRAIN_VERSION", field: "world.terrainVersion" });
    }
    if (!Number.isInteger(Number(envelope.generatorVersion)) || !isSupportedFrontierGeneratorVersion(Number(envelope.generatorVersion))) {
        fail("Save data contains an unsupported world generator version.", { code: "INVALID_WORLD_GENERATOR", field: "world.generatorVersion" });
    }
    const bounds = envelope.legacyBounds;
    if (!bounds || typeof bounds !== "object" || Array.isArray(bounds)
        || !Number.isSafeInteger(Number(bounds.w)) || !Number.isSafeInteger(Number(bounds.h))
        || Number(bounds.w) < 1 || Number(bounds.h) < 1 || Number(bounds.w) > 4096 || Number(bounds.h) > 4096) {
        fail("Save data contains invalid legacy world bounds.", { code: "INVALID_WORLD_BOUNDS", field: "world.legacyBounds" });
    }
    if (!envelope.start || typeof envelope.start !== "object"
        || !Number.isFinite(Number(envelope.start.x)) || !Number.isFinite(Number(envelope.start.y))) {
        fail("Save data contains an invalid world start point.", { code: "INVALID_WORLD_START", field: "world.start" });
    }
    if (envelope.keyGrammar !== WORLD_KEY_GRAMMAR) {
        fail("Save data contains an unsupported world key grammar.", { code: "INVALID_WORLD_KEY_GRAMMAR", field: "world.keyGrammar" });
    }
    const limits = envelope.limits;
    if (!limits || typeof limits !== "object" || Array.isArray(limits)
        || !Number.isSafeInteger(Number(limits.maxChunks)) || Number(limits.maxChunks) < 1 || Number(limits.maxChunks) > CHUNK_INDEX_LIMIT
        || !Number.isSafeInteger(Number(limits.maxExploredChunks)) || Number(limits.maxExploredChunks) < 1
        || Number(limits.maxExploredChunks) > FRONTIER_MAX_EXPLORED_CHUNKS) {
        fail("Save data contains invalid world limits.", { code: "INVALID_WORLD_LIMITS", field: "world.limits" });
    }
    if (!Array.isArray(envelope.chunkIndex)) {
        fail("Save data contains an invalid world chunk index.", { code: "INVALID_WORLD_CHUNK_INDEX", field: "world.chunkIndex" });
    }
    if (envelope.chunkIndex.length > Number(limits.maxChunks)) {
        fail("Save data contains an oversized world chunk index.", { code: "OVERSIZED_WORLD_CHUNK_INDEX", field: "world.chunkIndex" });
    }
    const seen = new Set();
    let withDeltas = 0, discovered = 0;
    for (const [index, entry] of envelope.chunkIndex.entries()) {
        const field = "world.chunkIndex[" + index + "]";
        if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
            fail("Save data contains an invalid world chunk index entry.", { code: "INVALID_WORLD_CHUNK_ENTRY", field });
        }
        const cx = Number(entry.cx), cy = Number(entry.cy);
        if (!isChunkCoordinate(cx, cy)) {
            fail("Save data contains an invalid world chunk coordinate.", { code: "INVALID_WORLD_CHUNK_COORDINATE", field });
        }
        const key = chunkId(cx, cy);
        if (seen.has(key)) {
            fail("Save data contains a duplicate world chunk id.", { code: "DUPLICATE_WORLD_CHUNK", field });
        }
        seen.add(key);
        if (!Array.isArray(entry.domains) || entry.domains.length > CHUNK_DELTA_DOMAINS.length) {
            fail("Save data contains invalid world chunk domains.", { code: "INVALID_WORLD_CHUNK_DOMAINS", field });
        }
        const domainSeen = new Set();
        for (const domain of entry.domains) {
            if (!DELTA_DOMAIN_SET.has(domain) || domainSeen.has(domain)) {
                fail("Save data contains an unknown or duplicate world chunk domain.", { code: "INVALID_WORLD_CHUNK_DOMAIN", field });
            }
            domainSeen.add(domain);
        }
        if (typeof entry.deltaHash !== "string" || !HEX_HASH.test(entry.deltaHash)) {
            fail("Save data contains an invalid world chunk delta hash.", { code: "INVALID_WORLD_CHUNK_HASH", field });
        }
        if (typeof entry.discovered !== "boolean") {
            fail("Save data contains an invalid world chunk discovery flag.", { code: "INVALID_WORLD_CHUNK_DISCOVERY", field });
        }
        if (entry.domains.length) withDeltas += 1;
        if (entry.discovered) discovered += 1;
    }
    if (envelope.revision !== undefined && (!Number.isSafeInteger(Number(envelope.revision)) || Number(envelope.revision) < 0)) {
        fail("Save data contains an invalid world revision.", { code: "INVALID_WORLD_REVISION", field: "world.revision" });
    }
    if (envelope.indexHash !== undefined && (typeof envelope.indexHash !== "string" || !HEX_HASH.test(envelope.indexHash))) {
        fail("Save data contains an invalid world index hash.", { code: "INVALID_WORLD_INDEX_HASH", field: "world.indexHash" });
    }
    if (envelope.counts !== undefined) {
        const counts = envelope.counts;
        if (!counts || typeof counts !== "object" || Array.isArray(counts)
            || Number(counts.chunks) !== envelope.chunkIndex.length
            || Number(counts.withDeltas) !== withDeltas
            || Number(counts.discovered) !== discovered) {
            fail("Save data contains world counts that do not match its chunk index.", { code: "INVALID_WORLD_COUNTS", field: "world.counts" });
        }
    }
    return true;
}

// ── chunk records ──────────────────────────────────────────────

export function chunkRecordChecksum(record) {
    if (!record || typeof record !== "object" || Array.isArray(record)) return "";
    const content = {};
    for (const key of Object.keys(record)) {
        if (key === "checksum" || key === "savedAt" || key === "revision") continue;
        content[key] = record[key];
    }
    return hashHex(content);
}

export function createChunkRecord({
    worldId, cx, cy, generatorVersion, terrainVersion, discovered = false,
    deltas, simulation = {}, deltaHash, savedAt = 0, revision = 0,
}) {
    const key = chunkId(cx, cy);
    if (!key) throw new WorldEnvelopeError("A chunk record needs valid chunk coordinates.", { code: "INVALID_WORLD_CHUNK_COORDINATE" });
    const normalizedDeltas = emptyChunkDeltas();
    if (deltas && typeof deltas === "object") {
        for (const domain of CHUNK_DELTA_DOMAINS) {
            if (Array.isArray(deltas[domain])) normalizedDeltas[domain] = deltas[domain];
        }
    }
    const record = {
        recordVersion: CHUNK_RECORD_VERSION,
        dataVersion: CHUNK_DATA_VERSION,
        worldId: String(worldId),
        key,
        cx, cy,
        generatorVersion: Math.floor(Number(generatorVersion) || FRONTIER_GENERATOR_VERSIONS[0]),
        terrainVersion: Math.max(1, Math.floor(Number(terrainVersion) || 1)),
        discovered: discovered === true,
        deltas: normalizedDeltas,
        simulation: simulation && typeof simulation === "object" && !Array.isArray(simulation) ? { ...simulation } : {},
        deltaHash: deltaHash || hashHex(normalizedDeltas),
        savedAt: finiteTimestamp(savedAt),
        revision: Math.max(0, Math.floor(Number(revision) || 0)),
    };
    record.checksum = chunkRecordChecksum(record);
    return record;
}

function finiteTimestamp(value) {
    const number = Number(value);
    return Number.isFinite(number) && number >= 0 ? Math.floor(number) : 0;
}

// Legacy record versions migrate in memory before validation. Version 0 was
// the pre-envelope store: it had no recordVersion/dataVersion/checksum.
export function migrateChunkRecord(raw) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return raw;
    if (raw.recordVersion === CHUNK_RECORD_VERSION) return raw;
    const cx = Math.floor(Number(raw.cx));
    const cy = Math.floor(Number(raw.cy));
    const key = chunkId(cx, cy) || String(raw.key || "");
    // Missing buckets are filled with empty arrays, but malformed values are
    // kept as they are so validation rejects them instead of laundering them.
    const deltas = emptyChunkDeltas();
    if (raw.deltas === undefined || raw.deltas === null) {
        // no legacy buckets at all
    } else if (typeof raw.deltas === "object" && !Array.isArray(raw.deltas)) {
        for (const [domain, rows] of Object.entries(raw.deltas)) {
            if (!DELTA_DOMAIN_SET.has(domain)) continue;
            deltas[domain] = rows;
        }
    } else {
        deltas.invalid = raw.deltas;
    }
    const migrated = { ...raw };
    migrated.recordVersion = CHUNK_RECORD_VERSION;
    migrated.dataVersion = CHUNK_DATA_VERSION;
    migrated.key = key;
    migrated.cx = cx;
    migrated.cy = cy;
    migrated.terrainVersion = Math.max(1, Math.floor(Number(raw.terrainVersion) || 1));
    migrated.generatorVersion = Math.floor(Number(raw.generatorVersion) || FRONTIER_GENERATOR_VERSIONS[0]);
    migrated.discovered = raw.discovered === true;
    migrated.deltas = deltas;
    migrated.simulation = raw.simulation && typeof raw.simulation === "object" && !Array.isArray(raw.simulation)
        ? { ...raw.simulation } : {};
    migrated.savedAt = finiteTimestamp(raw.savedAt);
    migrated.revision = Math.max(0, Math.floor(Number(raw.revision) || 0));
    migrated.deltaHash = typeof raw.deltaHash === "string" ? raw.deltaHash : hashHex(migrated.deltas);
    // A legacy record has no checksum; a record that carries one must keep it
    // so a forged or damaged checksum is never replaced by a fresh one.
    if (typeof raw.checksum !== "string") migrated.checksum = chunkRecordChecksum(migrated);
    return migrated;
}

function validDeltaRow(row) {
    if (!Array.isArray(row) || row.length === 0 || row.length > CHUNK_RECORD_MAX_ENTRY) return false;
    for (const value of row) {
        const type = typeof value;
        if (type === "string") { if (value.length > 96) return false; continue; }
        if (type === "number") { if (!Number.isFinite(value)) return false; continue; }
        if (type === "boolean") continue;
        return false;
    }
    return true;
}

// Validation is total: it never throws for bad record data and returns a
// structured verdict. A record that fails is quarantined by the store and
// never breaks the realm snapshot.
export function validateChunkRecord(record, expected = {}) {
    function bad(code, reason) {
        return { ok: false, code, reason };
    }
    if (!record || typeof record !== "object" || Array.isArray(record)) {
        return bad("INVALID_CHUNK_RECORD", "Chunk record is not an object.");
    }
    const rawVersion = record.recordVersion === undefined ? 0 : record.recordVersion;
    if (!Number.isInteger(Number(rawVersion)) || Number(rawVersion) < 0) {
        return bad("INVALID_CHUNK_RECORD_VERSION", "Chunk record version is not a non-negative integer.");
    }
    if (Number(rawVersion) > CHUNK_RECORD_VERSION) {
        return bad("NEWER_CHUNK_RECORD", "Chunk record was written by a newer game build.");
    }
    const migrated = Number(rawVersion) < CHUNK_RECORD_VERSION;
    const value = migrated ? migrateChunkRecord(record) : record;

    const unknownFields = Object.keys(value).filter(key => !RECORD_FIELDS.has(key));

    const dataVersion = Number(value.dataVersion);
    if (!Number.isInteger(dataVersion) || dataVersion < 1) {
        return bad("INVALID_CHUNK_DATA_VERSION", "Chunk data version is invalid.");
    }
    if (dataVersion > CHUNK_DATA_VERSION) {
        return bad("NEWER_CHUNK_DATA", "Chunk record uses a newer data version (" + dataVersion + ").");
    }
    if (typeof value.worldId !== "string" || !value.worldId) {
        return bad("INVALID_CHUNK_WORLD", "Chunk record has no world id.");
    }
    if (expected.worldId !== undefined && value.worldId !== expected.worldId) {
        return bad("WORLD_MISMATCH", "Chunk record belongs to a different world.");
    }
    const cx = Number(value.cx), cy = Number(value.cy);
    if (!isChunkCoordinate(cx, cy)) {
        return bad("INVALID_CHUNK_COORDINATE", "Chunk record coordinate is invalid.");
    }
    const key = chunkId(cx, cy);
    if (value.key !== undefined && value.key !== key) {
        return bad("INVALID_CHUNK_KEY", "Chunk record key does not match its coordinate.");
    }
    if (expected.key !== undefined && expected.key !== key) {
        return bad("MISMATCHED_CHUNK_KEY", "Chunk record is not the requested chunk.");
    }
    if (expected.cx !== undefined && Number(expected.cx) !== cx) {
        return bad("MISMATCHED_CHUNK_COORDINATE", "Chunk record cx does not match the index.");
    }
    if (expected.cy !== undefined && Number(expected.cy) !== cy) {
        return bad("MISMATCHED_CHUNK_COORDINATE", "Chunk record cy does not match the index.");
    }
    const generatorVersion = Number(value.generatorVersion);
    if (!Number.isInteger(generatorVersion) || generatorVersion < 1) {
        return bad("INVALID_CHUNK_GENERATOR_VERSION", "Chunk generator version is invalid.");
    }
    const terrainVersion = Number(value.terrainVersion);
    if (!Number.isInteger(terrainVersion) || terrainVersion < 1) {
        return bad("INVALID_CHUNK_TERRAIN_VERSION", "Chunk terrain version is invalid.");
    }
    if (typeof value.discovered !== "boolean") {
        return bad("INVALID_CHUNK_DISCOVERY", "Chunk discovery flag is invalid.");
    }
    if (!value.deltas || typeof value.deltas !== "object" || Array.isArray(value.deltas)) {
        return bad("INVALID_CHUNK_DELTAS", "Chunk deltas are missing.");
    }
    const unknownDomains = [];
    let totalEntries = 0;
    for (const [domain, rows] of Object.entries(value.deltas)) {
        if (!DELTA_DOMAIN_SET.has(domain)) {
            // The synthetic marker of an unreadable legacy delta payload is a
            // hard validation failure, not an unknown future domain.
            if (domain === "invalid") {
                return bad("INVALID_CHUNK_DELTAS", "Chunk deltas are not an object of buckets.");
            }
            unknownDomains.push(domain);
            continue;
        }
        if (!Array.isArray(rows)) {
            return bad("INVALID_CHUNK_DELTAS", "Chunk delta bucket " + domain + " is not an array.");
        }
        totalEntries += rows.length;
        if (totalEntries > CHUNK_RECORD_MAX_DELTAS) {
            return bad("OVERSIZED_CHUNK_DELTAS", "Chunk record contains too many delta rows.");
        }
        for (const row of rows) {
            if (!validDeltaRow(row)) {
                return bad("INVALID_CHUNK_DELTA_ROW", "Chunk delta bucket " + domain + " contains an invalid row.");
            }
        }
    }
    for (const domain of CHUNK_DELTA_DOMAINS) {
        if (!Array.isArray(value.deltas[domain])) {
            return bad("INVALID_CHUNK_DELTAS", "Chunk delta bucket " + domain + " is missing.");
        }
    }
    if (!value.simulation || typeof value.simulation !== "object" || Array.isArray(value.simulation)) {
        return bad("INVALID_CHUNK_SIMULATION", "Chunk simulation data is invalid.");
    }
    if (value.simulation.exploredBits !== undefined && !EXPLORED_BITS_HEX.test(String(value.simulation.exploredBits))) {
        return bad("INVALID_CHUNK_EXPLORED_BITS", "Chunk exploration bitset is invalid.");
    }
    const deltaHash = hashHex(value.deltas);
    if (value.deltaHash !== deltaHash) {
        return bad("DELTA_HASH_MISMATCH", "Chunk delta hash does not match its deltas.");
    }
    const expectedChecksum = chunkRecordChecksum(value);
    if (typeof value.checksum !== "string" || value.checksum !== expectedChecksum) {
        return bad("CHECKSUM_MISMATCH", "Chunk checksum does not match its content.");
    }
    const savedAt = Number(value.savedAt);
    if (!Number.isFinite(savedAt) || savedAt < 0) {
        return bad("INVALID_CHUNK_TIMESTAMP", "Chunk timestamp is invalid.");
    }
    const revision = Number(value.revision);
    if (!Number.isInteger(revision) || revision < 0) {
        return bad("INVALID_CHUNK_REVISION", "Chunk revision is invalid.");
    }
    const staleGenerator = !isSupportedFrontierGeneratorVersion(generatorVersion);
    const baseGeneratorVersion = staleGenerator
        ? (isSupportedFrontierGeneratorVersion(Number(expected.generatorVersion))
            ? Number(expected.generatorVersion) : FRONTIER_GENERATOR_VERSIONS[0])
        : generatorVersion;
    const normalized = {
        ...value,
        key,
        cx, cy,
        worldId: value.worldId,
        dataVersion,
        generatorVersion,
        terrainVersion,
        deltas: value.deltas,
        simulation: { ...value.simulation },
        savedAt: Math.floor(savedAt),
        revision,
        deltaHash,
        checksum: expectedChecksum,
    };
    return {
        ok: true,
        record: normalized,
        migrated,
        staleGenerator,
        baseGeneratorVersion,
        unknownFields,
        unknownDomains,
    };
}

// Builds the envelope and one compact record per indexed chunk from a
// snapshot. Deterministic: equal worlds produce equal envelopes and records.
export function buildWorldChunkRecords(snapshot, { savedAt = 0 } = {}) {
    const envelope = snapshot && snapshot.world && typeof snapshot.world === "object"
        ? snapshot.world
        : buildWorldEnvelope(snapshot);
    const { map } = collectChunkDeltas(snapshot);
    const discovery = collectChunkDiscovery(snapshot);
    const index = Array.isArray(envelope.chunkIndex) ? envelope.chunkIndex : [];
    const stamp = finiteTimestamp(savedAt);
    const records = [];
    const seen = new Set();
    let duplicates = 0;
    for (const entry of index) {
        const key = chunkId(Number(entry?.cx), Number(entry?.cy));
        if (!key) continue;
        if (seen.has(key)) { duplicates += 1; continue; }
        seen.add(key);
        const deltaEntry = map.get(key);
        const deltas = deltaEntry ? deltaEntry.deltas : emptyChunkDeltas();
        const simulation = { exploredTiles: discovery.tiles.get(key) || 0 };
        const bits = discovery.bits.get(key);
        if (bits) simulation.exploredBits = bits;
        records.push(createChunkRecord({
            worldId: envelope.worldId,
            cx: Number(entry.cx), cy: Number(entry.cy),
            generatorVersion: envelope.generatorVersion,
            terrainVersion: envelope.terrainVersion,
            discovered: entry.discovered === true,
            deltas,
            simulation,
            deltaHash: entry.deltaHash,
            savedAt: stamp,
            revision: Math.max(0, Math.floor(Number(envelope.revision) || 0)),
        }));
    }
    return { envelope, records, duplicates };
}

export { tileId };
