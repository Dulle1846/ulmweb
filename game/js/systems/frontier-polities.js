// Frontier polities — kingdoms, provinces and power centres in generated land.
//
// This is not a second political simulation. Each discovered frontier region
// is a province record stored inside the existing worldMap state, owned by the
// crown, one of the four existing diplomatic realms, or an independent local
// kingdom. Its stance (relation, treaty, missions, trade volume) is read from
// and written back through the same diplomacy ledger and world-map history as
// the ten heartland provinces. Regions are 8 x 8 chunks (256 tiles) and are
// discovered from real explored chunks and settlement seats, so every political
// record points at a real, walkable place on the infinite map.
import { state } from "../core/state.js";
import { DIPLOMATIC_REALMS } from "./diplomacy-config.js";
import { CROWN_OWNER_ID } from "../world/world-regions.js";
import { chunkBaseline, stepChunkBaseline, REGION_CHUNKS } from "./regional-simulation.js";
import { chunkId, isChunkCoordinate, MAX_CHUNK_COORD, CHUNK_SIZE } from "../world/coordinates.js";
import { sampleFrontier } from "../world/frontier.js";

export const FRONTIER_POLITY_VERSION = 1;
export const FRONTIER_PROVINCE_LIMIT = 48;
// Provinces may sit in any region that can hold a real chunk coordinate. The
// old ±128-region guard (tile 33,024) dropped a province for a far-explored
// region after the generator had already returned it, so its court vanished on
// reload; the limit now follows the same coordinate guard as the chunks.
export const MAX_FRONTIER_REGION = Math.ceil(MAX_CHUNK_COORD / REGION_CHUNKS);
const POLITY_HISTORY_LIMIT = 24;
const OWNER_IDS = Object.freeze(DIPLOMATIC_REALMS.map(realm => realm.id));
const REALM_NAMES = new Map(DIPLOMATIC_REALMS.map(realm => [realm.id, realm.name]));

const CULTURES = Object.freeze([
    { id: "highland-clans", name: "Highland Clans", title: "Kingdom", rulerTitle: "High King", species: "dwarf", style: "Stone halls and mountain passes" },
    { id: "river-league", name: "River League", title: "League", rulerTitle: "River Speaker", species: "human", style: "Bridges, mills and barges" },
    { id: "forest-marches", name: "Forest Marches", title: "March", rulerTitle: "Woodward", species: "elf", style: "Woodland halls and timber roads" },
    { id: "coast-concord", name: "Coast Concord", title: "Principality", rulerTitle: "Sea Prince", species: "human", style: "Fisheries, salt and safe harbours" },
    { id: "steppe-riders", name: "Steppe Riders", title: "Khanate", rulerTitle: "Khan", species: "orc", style: "Horse pastures and caravan fairs" },
    { id: "icehold", name: "Icehold", title: "Jarldom", rulerTitle: "Jarl", species: "dwarf", style: "Fur, iron and winter stores" },
    { id: "desert-principality", name: "Desert Principality", title: "Emirate", rulerTitle: "Emir", species: "human", style: "Oases, glass and rare ores" },
    { id: "free-towns", name: "Free Towns", title: "Free Kingdom", rulerTitle: "First Citizen", species: "human", style: "Independent markets and citizen militia" },
]);
const NAME_STEMS = Object.freeze([
    "Ald", "Bryn", "Cor", "Dun", "Eld", "Fen", "Gal", "Har",
    "Ith", "Jor", "Kel", "Lor", "Mor", "Nor", "Or", "Pel",
    "Quen", "Rav", "Syl", "Tor", "Ul", "Val", "Wyn", "Yara",
]);
const NAME_ENDS = Object.freeze([
    "moor", "reach", "vale", "fall", "crest", "haven", "mark", "ridge",
    "ford", "mere", "gard", "watch", "stead", "cairn", "holt", "wold",
]);
const RULER_FIRST = Object.freeze([
    "Aldric", "Bryn", "Caelia", "Doran", "Elowen", "Fenn", "Gwend", "Halden",
    "Isolde", "Jorun", "Kael", "Liora", "Maren", "Niam", "Orin", "Perrin",
    "Quill", "Rhea", "Soren", "Talia", "Ulric", "Vessa", "Wren", "Yorick",
]);
const RULER_LAST = Object.freeze([
    "Vane", "Ironvale", "Voss", "Rook", "Thorne", "Hollow", "Marsh", "Frost",
    "Ashdown", "Greymoor", "Redfern", "Duskwater", "Staghelm", "Bergstrom",
]);

const clamp = (value, min = 0, max = 100) => Math.max(min, Math.min(max, Number.isFinite(Number(value)) ? Number(value) : min));
const round = (value, digits = 2) => Math.round((Number(value) || 0) * 10 ** digits) / 10 ** digits;
const finite = (value, fallback = 0) => Number.isFinite(Number(value)) ? Number(value) : fallback;
const text = (value, limit = 80) => String(value ?? "").trim().slice(0, limit);

function hash32(seed, a, b, salt = "") {
    let hash = (Number(seed) >>> 0) ^ Math.imul((Number(a) | 0) + 1, 0x9e3779b1) ^ Math.imul((Number(b) | 0) + 1, 0x85ebca6b);
    for (let i = 0; i < salt.length; i++) {
        hash ^= salt.charCodeAt(i);
        hash = Math.imul(hash, 0x01000193) >>> 0;
    }
    hash ^= hash >>> 16;
    hash = Math.imul(hash, 0x7feb352d) >>> 0;
    hash ^= hash >>> 15;
    return (hash >>> 0);
}

function unit(seed, a, b, salt = "") {
    return hash32(seed, a, b, salt) / 0x100000000;
}

function cultureForBiome(biome) {
    if (biome === "rock" || biome === "snow") return CULTURES[5];
    if (biome === "desert" || biome === "steppe") return CULTURES[biome === "desert" ? 6 : 4];
    if (biome === "swamp" || biome === "meadow") return CULTURES[1];
    if (biome === "forest" || biome === "dense-forest" || biome === "taiga") return CULTURES[2];
    if (biome === "beach") return CULTURES[3];
    return CULTURES[Math.floor(unit(1, 0, 0, "culture") * 2)] || CULTURES[0];
}

export function frontierRegionKey(rx, ry) {
    return "fr:" + Math.floor(rx) + ":" + Math.floor(ry);
}

export function parseFrontierRegionKey(key) {
    const match = /^fr:(-?\d+):(-?\d+)$/.exec(String(key || ""));
    if (!match) return null;
    return { rx: Number(match[1]), ry: Number(match[2]) };
}

function* baselineSliceTask(cx, cy) {
    while (true) {
        const step = stepChunkBaseline(cx, cy);
        if (step.done) return step.value;
        yield;
    }
}

function* groundSliceTask(wx, wy) {
    let reading = null;
    try {
        reading = sampleFrontier(wx, wy, state.worldOptions, { ground: true });
    } catch {
        reading = null;
    }
    yield;
    return reading;
}

function* generateProvinceTask(rx, ry, year, index = 0) {
    const seed = Math.max(1, Math.floor(finite(state.worldSeed, 1)));
    const centerCx = rx * REGION_CHUNKS + Math.floor(REGION_CHUNKS / 2);
    const centerCy = ry * REGION_CHUNKS + Math.floor(REGION_CHUNKS / 2);
    const center = yield* baselineSliceTask(centerCx, centerCy);
    const north = yield* baselineSliceTask(centerCx, ry * REGION_CHUNKS + 1);
    const south = yield* baselineSliceTask(centerCx, ry * REGION_CHUNKS + REGION_CHUNKS - 2);
    const west = yield* baselineSliceTask(rx * REGION_CHUNKS + 1, centerCy);
    const east = yield* baselineSliceTask(rx * REGION_CHUNKS + REGION_CHUNKS - 2, centerCy);
    const corners = [center, north, south, west, east];
    const biome = corners.map(row => row.biome).sort((a, b) => corners.filter(row => row.biome === b).length - corners.filter(row => row.biome === a).length)[0] || center.biome;
    const culture = cultureForBiome(biome);
    const name = NAME_STEMS[Math.floor(unit(seed, rx, ry, "name-a") * NAME_STEMS.length) % NAME_STEMS.length]
        + NAME_ENDS[Math.floor(unit(seed, rx, ry, "name-b") * NAME_ENDS.length) % NAME_ENDS.length];
    const roll = salt => unit(seed, rx, ry, salt);
    const ownerRoll = roll("owner");
    let ownerId = "independent";
    if (ownerRoll < 0.16) ownerId = CROWN_OWNER_ID;
    else if (ownerRoll < 0.62) ownerId = OWNER_IDS[Math.floor(roll("owner-realm") * OWNER_IDS.length) % OWNER_IDS.length];
    const alignedRealmId = OWNER_IDS.includes(ownerId)
        ? ownerId
        : OWNER_IDS[Math.floor(roll("alignment") * OWNER_IDS.length) % OWNER_IDS.length];
    const ruler = RULER_FIRST[Math.floor(roll("ruler-a") * RULER_FIRST.length) % RULER_FIRST.length]
        + " " + RULER_LAST[Math.floor(roll("ruler-b") * RULER_LAST.length) % RULER_LAST.length];
    const resources = {};
    for (const key of ["timber", "stone", "ore", "coal", "precious", "rare", "fish", "game", "agriculture", "water"]) {
        let sum = 0;
        for (const row of corners) sum += row.resources[key] || 0;
        resources[key] = Math.round(sum / corners.length);
    }
    let specialtyKey = center.specialtyKey;
    let top = -1;
    for (const [key, value] of Object.entries(resources)) {
        if (value > top) { top = value; specialtyKey = key; }
    }
    const specialty = center.specialtyKey === specialtyKey ? center.specialty : ({
        timber: "Hardwood", stone: "Building stone", ore: "Iron & copper", coal: "Coal & peat",
        precious: "Gold & silver", rare: "Rare crystals", fish: "Fisheries", game: "Fur & venison",
        agriculture: "Grain & flax", water: "Springs & wells",
    }[specialtyKey] || center.specialty);
    // Power centres must sit on generated frontier ground. A region that
    // overlaps the old rectangle picks the best dry chunk outside the original
    // map so a new kingdom is never anchored only in the start land. Scanning
    // the region's 64 chunks is cheap and also finds dry seats in regions whose
    // geometric centre is open water.
    const legacyW = finite(state.worldW, 0), legacyH = finite(state.worldH, 0);
    const insideLegacy = (x, y) => legacyW > 0 && legacyH > 0 && x >= 0 && y >= 0 && x < legacyW && y < legacyH;
    let powerX = center.site.x, powerY = center.site.y;
    let powerChunk = chunkId(centerCx, centerCy);
    if (insideLegacy(powerX, powerY) || center.landRatio < 0.05) {
        // A full 8x8 profile scan costs 64 deterministic terrain surveys. A
        // player walking over the border only needs a dry power centre near
        // the region middle outside the old rectangle, so evaluate the
        // nearest outside chunks in a fixed order and take the first chunk
        // whose own court site is dry. Requiring a dry site keeps the travel
        // button pointed at a court that can really materialise, and stopping
        // at the first one keeps the first frontier materialisation off the
        // long-task budget while staying deterministic for the same seed.
        const candidates = [];
        for (let oy = 0; oy < REGION_CHUNKS; oy++) {
            for (let ox = 0; ox < REGION_CHUNKS; ox++) {
                const ccx = rx * REGION_CHUNKS + ox, ccy = ry * REGION_CHUNKS + oy;
                const chunkOutside = legacyW > 0 && legacyH > 0
                    && (ccx * CHUNK_SIZE >= legacyW || ccy * CHUNK_SIZE >= legacyH
                        || (ccx + 1) * CHUNK_SIZE <= 0 || (ccy + 1) * CHUNK_SIZE <= 0);
                candidates.push({ ox, oy, ccx, ccy, chunkOutside, distance: Math.abs(ox - 4) + Math.abs(oy - 4) });
            }
        }
        const hasOutside = candidates.some(row => row.chunkOutside);
        candidates.sort((a, b) =>
            (Number(b.chunkOutside) - Number(a.chunkOutside))
            || (a.distance - b.distance)
            || (a.oy - b.oy || a.ox - b.ox));
        const seaFallback = Number(state.seaLevel) || 0.33;
        // A cheap centre sample rejects open-water chunks before the full
        // five-point profile and site search run. Every terrain probe and
        // baseline slice yields so the first court search can be driven one
        // bounded step per frame by the materialiser.
        const chunkCentreIsLand = ground => {
            if (!ground) return false;
            const sea = Number(ground.sea) || seaFallback;
            return Number(ground.h) >= sea + 0.006;
        };
        const drySite = ground => {
            if (!ground) return false;
            const sea = Number(ground.sea) || seaFallback;
            return Number(ground.h) >= sea + 0.02
                && Number(ground.river || 0) <= 0.45 && Number(ground.lake || 0) <= 0.3;
        };
        let best = null;
        let viable = 0;
        for (const candidate of candidates) {
            if (hasOutside && !candidate.chunkOutside) break;
            const centreGround = yield* groundSliceTask(candidate.ccx * CHUNK_SIZE + 16.5, candidate.ccy * CHUNK_SIZE + 16.5);
            if (!chunkCentreIsLand(centreGround)) continue;
            const row = yield* baselineSliceTask(candidate.ccx, candidate.ccy);
            if (row.landRatio <= 0.02) continue;
            const outside = !insideLegacy(row.site.x, row.site.y);
            const siteGround = yield* groundSliceTask(row.site.x + 0.5, row.site.y + 0.5);
            if (!drySite(siteGround)) continue;
            const score = row.landRatio * 10 - Math.abs(candidate.ox - 4) * 0.05 - Math.abs(candidate.oy - 4) * 0.05;
            if (!best || (outside && !best.outside) || (outside === best.outside && score > best.score)) {
                best = { row, ccx: candidate.ccx, ccy: candidate.ccy, outside, score };
            }
            if (outside || !hasOutside) viable += 1;
            if (viable >= 1) break;
        }
        if (!best) {
            // Very small islands can miss the centre sample; fall back to the
            // full five-point profile so a narrow coastal court still exists.
            for (const candidate of candidates) {
                if (hasOutside && !candidate.chunkOutside) break;
                const row = yield* baselineSliceTask(candidate.ccx, candidate.ccy);
                if (row.landRatio <= 0.02) continue;
                const outside = !insideLegacy(row.site.x, row.site.y);
                const siteGround = yield* groundSliceTask(row.site.x + 0.5, row.site.y + 0.5);
                if (!drySite(siteGround)) continue;
                const score = row.landRatio * 10 - Math.abs(candidate.ox - 4) * 0.05 - Math.abs(candidate.oy - 4) * 0.05;
                best = { row, ccx: candidate.ccx, ccy: candidate.ccy, outside, score };
                break;
            }
        }
        if (best && (!insideLegacy(best.row.site.x, best.row.site.y) || !insideLegacy(powerX, powerY))) {
            powerX = best.row.site.x; powerY = best.row.site.y;
            powerChunk = chunkId(best.ccx, best.ccy);
        }
    }
    const richness = clamp(Object.values(resources).reduce((sum, value) => sum + value, 0) / 10, 0, 100);
    const power = Math.round(clamp(20 + richness * 0.65 + (ownerId === CROWN_OWNER_ID ? 8 : 0), 0, 100));
    const control = Math.round(clamp(30 + power * 0.4 + roll("control") * 18, 0, 100));
    const ownKingdom = ownerId === CROWN_OWNER_ID
        ? "Crown of " + (state.kingdomName || "Eldria")
        : ownerId === "independent"
            ? culture.title + " of " + name
            : REALM_NAMES.get(ownerId) || ownerId;
    return {
        id: frontierRegionKey(rx, ry),
        version: FRONTIER_POLITY_VERSION,
        rx, ry,
        name,
        kingdomName: ownerId === "independent" ? ownKingdom : ownKingdom + " · " + name,
        culture: culture.name,
        cultureId: culture.id,
        cultureStyle: culture.style,
        ruler,
        ownerId,
        alignedRealmId,
        isCrown: ownerId === CROWN_OWNER_ID,
        independent: ownerId === "independent",
        biome,
        specialty,
        specialtyKey,
        power,
        control,
        loyalty: Math.round(clamp(38 + roll("loyalty") * 38 + (ownerId === "independent" ? 8 : 0), 0, 100)),
        garrison: 1 + Math.floor(roll("garrison") * 4),
        expansion: 0,
        contestedBy: null,
        treaty: ownerId === CROWN_OWNER_ID ? "crown" : "none",
        relation: Math.round(clamp(44 + roll("relation") * 30, 0, 100)),
        tradeVolume: 0,
        conflicts: 0,
        missions: 0,
        diplomaticMission: null,
        powerCenter: {
            name: name + (biome === "water" || biome === "beach" ? " Harbour" : biome === "rock" || biome === "snow" ? " Hold" : " Court"),
            x: powerX,
            y: powerY,
            chunkId: powerChunk,
        },
        resources,
        discoveredYear: Math.max(1, Math.floor(finite(year, state.year) || 1)),
        lastYear: 0,
        changes: 0,
        history: [],
        order: index,
    };
}

function generateProvince(rx, ry, year, index = 0) {
    const task = generateProvinceTask(rx, ry, year, index);
    let result = task.next();
    while (!result.done) result = task.next();
    return result.value;
}

export function createFrontierProvinceTask(map, cx, cy, year = state.year) {
    if (!map || typeof map !== "object") return { done: true, province: null, step() { return null; } };
    if (!Array.isArray(map.frontierProvinces)) map.frontierProvinces = [];
    const x = Math.floor(Number(cx)), y = Math.floor(Number(cy));
    if (!isChunkCoordinate(x, y)) return { done: true, province: null, step() { return null; } };
    const rx = Math.floor(x / REGION_CHUNKS), ry = Math.floor(y / REGION_CHUNKS);
    const key = frontierRegionKey(rx, ry);
    const existing = map.frontierProvinces.find(row => row.id === key);
    if (existing) return { done: true, province: existing, step() { return existing; } };
    if (map.frontierProvinces.length >= FRONTIER_PROVINCE_LIMIT) return { done: true, province: null, step() { return null; } };
    const task = generateProvinceTask(rx, ry, year, map.frontierProvinces.length);
    return {
        done: false,
        province: null,
        step() {
            if (this.done) return this.province;
            const result = task.next();
            if (!result.done) return null;
            const province = result.value;
            map.frontierProvinces.push(province);
            map.frontierProvinces = normalizeFrontierProvinces(map.frontierProvinces, year);
            map.revision = Math.max(0, Math.floor(finite(map.revision, 0))) + 1;
            this.province = map.frontierProvinces.find(row => row.id === key) || province;
            this.done = true;
            return this.province;
        },
    };
}

// Group real explored chunks and settlement seats into frontier regions.
export function discoveredFrontierRegions() {
    const regions = new Map();
    const add = (cx, cy) => {
        if (!isChunkCoordinate(cx, cy)) return;
        const rx = Math.floor(cx / REGION_CHUNKS), ry = Math.floor(cy / REGION_CHUNKS);
        const key = frontierRegionKey(rx, ry);
        if (!regions.has(key)) regions.set(key, { key, rx, ry, chunks: 0 });
        regions.get(key).chunks += 1;
    };
    const explored = Array.isArray(state.frontier?.exploredChunks) ? state.frontier.exploredChunks : [];
    for (const entry of explored) {
        const cx = Math.floor(Number(entry?.cx)), cy = Math.floor(Number(entry?.cy));
        if (Number.isFinite(cx) && Number.isFinite(cy)) add(cx, cy);
    }
    if (state.frontier?.chunks && typeof state.frontier.chunks.entries === "function") {
        for (const [key, bits] of state.frontier.chunks) {
            if (bits && typeof bits.length === "number") {
                let count = 0;
                for (let i = 0; i < bits.length; i++) count += Number(bits[i]) || 0;
                if (count === 0) continue;
            }
            const match = /^(-?\d+),(-?\d+)$/.exec(String(key));
            if (!match) continue;
            const cx = Number(match[1]), cy = Number(match[2]);
            if (Number.isFinite(cx) && Number.isFinite(cy)) add(cx, cy);
        }
    }
    const seats = Array.isArray(state.settlements?.seats) ? state.settlements.seats : [];
    for (const seat of seats) {
        const cx = Math.floor(finite(seat?.x) / 32), cy = Math.floor(finite(seat?.y) / 32);
        add(cx, cy);
    }
    return [...regions.values()].sort((a, b) => a.ry - b.ry || a.rx - b.rx);
}

export function normalizeFrontierProvinces(input, year = state.year) {
    if (!Array.isArray(input)) return [];
    const seen = new Set();
    const rows = [];
    for (const raw of input) {
        if (!raw || typeof raw !== "object" || Array.isArray(raw)) continue;
        const parsed = parseFrontierRegionKey(raw.id);
        if (!parsed || seen.has(raw.id)) continue;
        if (Math.abs(parsed.rx) > MAX_FRONTIER_REGION || Math.abs(parsed.ry) > MAX_FRONTIER_REGION) continue;
        seen.add(raw.id);
        const ownerId = raw.ownerId === CROWN_OWNER_ID || raw.ownerId === "independent" || OWNER_IDS.includes(raw.ownerId)
            ? raw.ownerId : "independent";
        const alignedRealmId = OWNER_IDS.includes(raw.alignedRealmId) ? raw.alignedRealmId
            : OWNER_IDS.includes(ownerId) ? ownerId : OWNER_IDS[0];
        const centerCx = parsed.rx * REGION_CHUNKS + 4, centerCy = parsed.ry * REGION_CHUNKS + 4;
        const anchor = chunkBaseline(centerCx, centerCy);
        const resources = {};
        for (const key of ["timber", "stone", "ore", "coal", "precious", "rare", "fish", "game", "agriculture", "water"]) {
            resources[key] = Math.round(clamp(raw.resources?.[key] ?? anchor.resources[key], 0, 100));
        }
        rows.push({
            id: raw.id,
            version: FRONTIER_POLITY_VERSION,
            rx: parsed.rx, ry: parsed.ry,
            name: text(raw.name, 60) || "Frontier",
            kingdomName: text(raw.kingdomName, 90) || "Frontier",
            culture: text(raw.culture, 60) || "Frontier Folk",
            cultureId: text(raw.cultureId, 40) || "free-towns",
            cultureStyle: text(raw.cultureStyle, 90) || "",
            ruler: text(raw.ruler, 60) || "Unknown Ruler",
            ownerId,
            alignedRealmId,
            isCrown: ownerId === CROWN_OWNER_ID,
            independent: ownerId === "independent",
            biome: text(raw.biome, 24) || anchor.biome,
            specialty: text(raw.specialty, 48) || anchor.specialty,
            specialtyKey: text(raw.specialtyKey, 24) || anchor.specialtyKey,
            power: Math.round(clamp(raw.power ?? 40, 0, 100)),
            control: Math.round(clamp(raw.control ?? 45, 0, 100)),
            loyalty: Math.round(clamp(raw.loyalty ?? 50, 0, 100)),
            garrison: Math.round(clamp(raw.garrison ?? 2, 0, 10)),
            expansion: Math.max(0, Math.min(999, Math.floor(finite(raw.expansion, 0)))),
            contestedBy: raw.contestedBy === CROWN_OWNER_ID || OWNER_IDS.includes(raw.contestedBy) || raw.contestedBy === "independent" ? raw.contestedBy : null,
            treaty: ["crown", "none", "trade", "alliance", "war"].includes(raw.treaty) ? raw.treaty : "none",
            relation: Math.round(clamp(raw.relation ?? 50, 0, 100)),
            tradeVolume: Math.max(0, Math.min(10_000_000, Math.floor(finite(raw.tradeVolume, 0)))),
            conflicts: Math.max(0, Math.min(9999, Math.floor(finite(raw.conflicts, 0)))),
            missions: Math.max(0, Math.min(9999, Math.floor(finite(raw.missions, 0)))),
            diplomaticMission: raw.diplomaticMission && typeof raw.diplomaticMission === "object" && !Array.isArray(raw.diplomaticMission)
                ? {
                    realmId: text(raw.diplomaticMission.realmId, 40), stage: text(raw.diplomaticMission.stage, 20), goal: text(raw.diplomaticMission.goal, 20),
                    sentYear: Math.max(0, Math.floor(finite(raw.diplomaticMission.sentYear, 0))),
                    negotiatedYear: Math.max(0, Math.floor(finite(raw.diplomaticMission.negotiatedYear, 0))),
                    score: Math.max(0, Math.floor(finite(raw.diplomaticMission.score, 0))),
                    difficulty: Math.max(0, Math.floor(finite(raw.diplomaticMission.difficulty, 0))),
                    outcome: ["pending", "accepted", "rejected"].includes(raw.diplomaticMission.outcome) ? raw.diplomaticMission.outcome : "pending",
                }
                : null,
            powerCenter: {
                name: text(raw.powerCenter?.name, 70) || "Frontier Court",
                x: Math.floor(clamp(raw.powerCenter?.x ?? anchor.site.x, -1000000, 1000000)),
                y: Math.floor(clamp(raw.powerCenter?.y ?? anchor.site.y, -1000000, 1000000)),
            },
            resources,
            discoveredYear: Math.max(1, Math.floor(finite(raw.discoveredYear, year) || 1)),
            lastYear: Math.max(0, Math.floor(finite(raw.lastYear, 0))),
            changes: Math.max(0, Math.min(9999, Math.floor(finite(raw.changes, 0)))),
            history: (Array.isArray(raw.history) ? raw.history : []).slice(-4).map(entry => ({
                year: Math.max(0, Math.floor(finite(entry?.year, 0))),
                kind: text(entry?.kind, 24) || "polity",
                summary: text(entry?.summary, 160),
            })),
            order: Math.max(0, Math.round(finite(raw.order, 0))),
        });
        if (rows.length >= FRONTIER_PROVINCE_LIMIT) break;
    }
    return rows.sort((a, b) => a.ry - b.ry || a.rx - b.rx);
}

export function validateFrontierProvincesSnapshot(input) {
    if (input === undefined) return true;
    if (!Array.isArray(input) || input.length > FRONTIER_PROVINCE_LIMIT) {
        throw new Error("Save data contains an invalid frontier province list.");
    }
    const seen = new Set();
    for (const [index, row] of input.entries()) {
        if (!row || typeof row !== "object" || Array.isArray(row)) {
            throw new Error("Save data contains an invalid frontier province at position " + index + ".");
        }
        const parsed = parseFrontierRegionKey(row.id);
        if (!parsed || seen.has(row.id)) throw new Error("Save data contains an unknown or duplicate frontier province id.");
        seen.add(row.id);
        if (row.ownerId !== CROWN_OWNER_ID && row.ownerId !== "independent" && !OWNER_IDS.includes(row.ownerId)) {
            throw new Error("Save data contains an unknown frontier province owner.");
        }
        if (!Number.isFinite(Number(row.control)) || Number(row.control) < 0 || Number(row.control) > 100 ||
            !Number.isFinite(Number(row.loyalty)) || Number(row.loyalty) < 0 || Number(row.loyalty) > 100) {
            throw new Error("Save data contains an invalid frontier province control record.");
        }
        if (!row.powerCenter || !Number.isFinite(Number(row.powerCenter.x)) || !Number.isFinite(Number(row.powerCenter.y))) {
            throw new Error("Save data contains a frontier province without a power centre.");
        }
    }
    return true;
}

function diplomacyRow(realmId) {
    const realms = Array.isArray(state.diplomacy?.realms) ? state.diplomacy.realms : [];
    return realms.find(row => row && row.id === realmId) || null;
}

function missionFor(realmId) {
    const missions = Array.isArray(state.diplomacy?.missions) ? state.diplomacy.missions : [];
    const mission = missions.find(row => row && row.realmId === realmId && row.stage !== "reported");
    if (!mission) return null;
    return { realmId, stage: String(mission.stage || "sent").slice(0, 20), goal: String(mission.goalTreaty || "trade").slice(0, 20) };
}

function ownerLabel(ownerId, province) {
    if (ownerId === CROWN_OWNER_ID) return state.kingdomName || "the Crown";
    if (ownerId === "independent") return province.kingdomName || province.name;
    return REALM_NAMES.get(ownerId) || ownerId;
}

// Ensure one frontier province exists for a region even before its exploration
// bits are saved (direct tests and the materialiser both use this path).
export function ensureFrontierProvinceForChunk(map, cx, cy, year = state.year) {
    if (!map || typeof map !== "object") return null;
    if (!Array.isArray(map.frontierProvinces)) map.frontierProvinces = [];
    const x = Math.floor(Number(cx)), y = Math.floor(Number(cy));
    if (!isChunkCoordinate(x, y)) return null;
    const rx = Math.floor(x / REGION_CHUNKS), ry = Math.floor(y / REGION_CHUNKS);
    const key = frontierRegionKey(rx, ry);
    let province = map.frontierProvinces.find(row => row.id === key);
    if (province) return province;
    if (map.frontierProvinces.length >= FRONTIER_PROVINCE_LIMIT) return null;
    province = generateProvince(rx, ry, year, map.frontierProvinces.length);
    map.frontierProvinces.push(province);
    map.frontierProvinces = normalizeFrontierProvinces(map.frontierProvinces, year);
    map.revision = Math.max(0, Math.floor(finite(map.revision, 0))) + 1;
    return map.frontierProvinces.find(row => row.id === key) || province;
}

export function discoverFrontierPolities(map, year = state.year) {
    if (!map || typeof map !== "object") return 0;
    if (!Array.isArray(map.frontierProvinces)) map.frontierProvinces = [];
    const existing = new Set(map.frontierProvinces.map(row => row.id));
    let added = 0;
    const regions = discoveredFrontierRegions();
    for (const region of regions) {
        if (map.frontierProvinces.length >= FRONTIER_PROVINCE_LIMIT) break;
        const key = frontierRegionKey(region.rx, region.ry);
        if (existing.has(key)) continue;
        map.frontierProvinces.push(generateProvince(region.rx, region.ry, year, map.frontierProvinces.length));
        existing.add(key);
        added += 1;
    }
    if (added) {
        map.frontierProvinces = normalizeFrontierProvinces(map.frontierProvinces, year);
        map.revision = Math.max(0, Math.floor(finite(map.revision, 0))) + 1;
    }
    return added;
}

function pushProvinceHistory(map, province, year, kind, summary) {
    const entry = { year, kind, summary };
    province.history.push(entry);
    if (province.history.length > 4) province.history.shift();
    map.history.unshift({ year, tick: Math.floor(finite(state.tick, 0)), kind, summary });
    if (map.history.length > POLITY_HISTORY_LIMIT) map.history.length = POLITY_HISTORY_LIMIT;
}

export function updateFrontierPolities(map, year = state.year) {
    const currentYear = Math.max(1, Math.floor(finite(year, state.year) || 1));
    discoverFrontierPolities(map, currentYear);
    if (!Array.isArray(map.frontierProvinces)) return { updated: 0, discovered: 0 };
    const provinces = map.frontierProvinces;
    let updated = 0, conflicts = 0, changes = 0, missionsHandled = 0;
    const frontierPressure = Array.isArray(map.frontiers)
        ? map.frontiers.reduce((sum, row) => sum + finite(row?.pressure, 0), 0) / Math.max(1, map.frontiers.length)
        : 0;
    const crownMorale = finite(state.morale, 50);
    for (const province of provinces) {
        if (province.lastYear >= currentYear) continue;
        const previousYear = province.lastYear;
        province.lastYear = currentYear;
        updated += 1;
        const realm = diplomacyRow(province.alignedRealmId);
        const relation = realm ? clamp(realm.relation) : province.relation;
        province.relation = Math.round(clamp(relation + (province.independent ? 4 : 0), 0, 100));
        province.treaty = province.ownerId === CROWN_OWNER_ID
            ? "crown"
            : province.independent && province.tradeVolume > 0 && !realm
                ? "trade"
                : (realm?.treaty || "none");
        // Trade movement reads the standing caravans of the aligned realm.
        const routes = Array.isArray(map.routes) ? map.routes.filter(route => route.realmId === province.alignedRealmId) : [];
        const routeVolume = routes.reduce((sum, route) => sum + Math.max(0, finite(route.delivered, 0)) + (route.lastSettledYear === currentYear ? 1 : 0), 0);
        if (routeVolume > 0) {
            province.tradeVolume += routeVolume;
            province.loyalty = clamp(province.loyalty + 1, 0, 100);
        }
        // Diplomatic missions already in the shared diplomacy ledger reach the
        // aligned frontier court. A frontier envoy commissioned from the World
        // Map writes the same province.diplomaticMission field, so both paths
        // settle through this one annual pass instead of a second simulation.
        const ledgerMission = missionFor(province.alignedRealmId);
        const localMission = province.diplomaticMission && typeof province.diplomaticMission === "object"
            && province.diplomaticMission.stage !== "reported" ? province.diplomaticMission : null;
        const mission = ledgerMission
            ? { ...(localMission || {}), ...ledgerMission }
            : localMission;
        if (mission) province.diplomaticMission = mission;
        if (mission) {
            missionsHandled += 1;
            province.missions += 1;
            province.relation = Math.round(clamp(province.relation + 2, 0, 100));
            if (mission.goal === "trade" && mission.stage === "negotiated" && mission.outcome !== "rejected") {
                province.treaty = "trade";
                province.tradeVolume += 4;
            } else if (mission.goal === "alliance" && mission.stage === "negotiated" && mission.outcome !== "rejected") {
                province.treaty = "alliance";
            }
        }
        // Territorial control drifts with loyalty, treaty and existing border
        // pressure. Alliances steady a border; wars press it.
        const treaty = realm?.treaty || "none";
        let drift = 0;
        if (province.ownerId === CROWN_OWNER_ID) drift = crownMorale >= 50 ? 1 : -1;
        else if (treaty === "war") drift = -3;
        else if (treaty === "alliance") drift = 2;
        else if (treaty === "trade") drift = 1;
        else if (!province.independent) drift = relation >= 50 ? 1 : -1;
        if (frontierPressure > 55 && !province.independent) drift -= 1;
        if (province.loyalty >= 60) drift += 1;
        if (province.loyalty < 35) drift -= 1;
        province.control = Math.round(clamp(province.control + drift, 0, 100));
        if (province.control < 38) {
            const rival = OWNER_IDS.find(id => id !== province.ownerId) || CROWN_OWNER_ID;
            const hostileOwner = treaty === "war" ? CROWN_OWNER_ID : rival;
            province.contestedBy = hostileOwner !== province.ownerId ? hostileOwner : null;
        } else if (province.control >= 48) {
            province.contestedBy = null;
        }
        // Expansion and conflict: a strong province pushes into a weaker
        // neighbouring frontier record when its owner is at war with theirs,
        // or when it has no contested border and room to grow.
        let neighbour = null;
        for (const other of provinces) {
            if (other === province) continue;
            const distance = Math.abs(other.rx - province.rx) + Math.abs(other.ry - province.ry);
            if (distance === 1 && (!neighbour || other.control < neighbour.control)) neighbour = other;
        }
        if (neighbour && province.control > 48) {
            const hostile = province.ownerId !== neighbour.ownerId && (
                treaty === "war" || neighbour.treaty === "war" ||
                (province.ownerId === CROWN_OWNER_ID && neighbour.contestedBy === CROWN_OWNER_ID)
            );
            const roll = hash32(Math.max(1, Math.floor(finite(state.worldSeed, 1))), province.rx * 31 + neighbour.rx, province.ry * 31 + neighbour.ry, currentYear + ":frontier-conflict") / 0x100000000;
            if (hostile && roll < 0.42) {
                conflicts += 1;
                province.conflicts += 1;
                neighbour.conflicts += 1;
                neighbour.control = Math.round(clamp(neighbour.control - 6, 0, 100));
                province.expansion += 1;
                province.control = Math.round(clamp(province.control + 2, 0, 100));
                const summary = province.name + " presses the border of " + neighbour.name + " (" + ownerLabel(province.ownerId, province) + " against " + ownerLabel(neighbour.ownerId, neighbour) + ").";
                pushProvinceHistory(map, province, currentYear, "frontier-conflict", summary);
                if (neighbour.control <= 12 && roll < 0.18) {
                    const previous = neighbour.ownerId;
                    neighbour.ownerId = province.ownerId;
                    neighbour.isCrown = neighbour.ownerId === CROWN_OWNER_ID;
                    neighbour.independent = neighbour.ownerId === "independent";
                    if (OWNER_IDS.includes(neighbour.ownerId)) neighbour.alignedRealmId = neighbour.ownerId;
                    neighbour.contestedBy = null;
                    neighbour.control = Math.round(clamp(province.control * 0.6, 0, 100));
                    neighbour.changes += 1;
                    changes += 1;
                    pushProvinceHistory(map, neighbour, currentYear, "frontier-province-changed",
                        neighbour.name + " passed from " + ownerLabel(previous, neighbour) + " to " + ownerLabel(neighbour.ownerId, neighbour) + ".");
                }
            } else if (!hostile && !province.contestedBy && !neighbour.contestedBy && roll > 0.86) {
                province.expansion += 1;
                province.control = Math.round(clamp(province.control + 1, 0, 100));
            }
        }
        if (province.independent && province.treaty === "alliance" && treaty === "alliance") {
            province.loyalty = clamp(province.loyalty + 1, 0, 100);
        }
        // Independent frontier markets trade with a land neighbour every year.
        // It uses the same province trade ledger and world-map history as the
        // heartland caravans; newly generated kingdoms are never passive.
        if (province.independent && neighbour && province.control >= 40) {
            const tradeRoll = hash32(Math.max(1, Math.floor(finite(state.worldSeed, 1))), province.rx + 17, neighbour.ry + 31, currentYear + ":frontier-trade") / 0x100000000;
            if (tradeRoll < 0.62) {
                const flow = 2 + Math.floor(tradeRoll * 10);
                province.tradeVolume += flow;
                neighbour.tradeVolume += flow;
                province.loyalty = clamp(province.loyalty + 1, 0, 100);
                if (province.treaty === "none") province.treaty = "trade";
                pushProvinceHistory(map, province, currentYear, "frontier-trade",
                    province.name + " traded " + flow + " goods with " + neighbour.name + " along the frontier road.");
            }
        }
        if (province.control <= 12 && province.contestedBy && province.contestedBy !== province.ownerId) {
            const roll = hash32(Math.max(1, Math.floor(finite(state.worldSeed, 1))), province.rx, province.ry, currentYear + ":frontier-flip") / 0x100000000;
            if (roll < 0.3) {
                const previous = province.ownerId;
                province.ownerId = province.contestedBy;
                province.isCrown = province.ownerId === CROWN_OWNER_ID;
                province.independent = province.ownerId === "independent";
                if (OWNER_IDS.includes(province.ownerId)) province.alignedRealmId = province.ownerId;
                province.contestedBy = null;
                province.control = Math.round(clamp(province.control + 24, 0, 100));
                province.changes += 1;
                changes += 1;
                pushProvinceHistory(map, province, currentYear, "frontier-province-changed",
                    province.name + " passed from " + ownerLabel(previous, province) + " to " + ownerLabel(province.ownerId, province) + ".");
            }
        }
        province.power = Math.round(clamp(province.power + (province.productionGain || 0) * 0.01, 0, 100));
    }
    if (!map.totals || typeof map.totals !== "object") map.totals = {};
    map.totals.frontierProvinces = provinces.length;
    map.totals.frontierIndependent = provinces.filter(row => row.ownerId === "independent").length;
    map.totals.frontierCrown = provinces.filter(row => row.ownerId === CROWN_OWNER_ID).length;
    map.totals.frontierConflicts = Math.max(0, Math.floor(finite(map.totals.frontierConflicts, 0))) + conflicts;
    map.totals.frontierChanges = Math.max(0, Math.floor(finite(map.totals.frontierChanges, 0))) + changes;
    map.totals.frontierMissions = Math.max(0, Math.floor(finite(map.totals.frontierMissions, 0))) + missionsHandled;
    map.lastFrontierPolityYear = currentYear;
    return { updated, conflicts, changes, missionsHandled, provinces: provinces.length };
}

export function frontierProvincesSnapshot(map) {
    const rows = Array.isArray(map?.frontierProvinces) ? map.frontierProvinces : [];
    return rows.map(province => {
        const realm = diplomacyRow(province.alignedRealmId);
        const ownerName = province.ownerId === CROWN_OWNER_ID
            ? state.kingdomName || "Crown"
            : province.ownerId === "independent"
                ? province.kingdomName
                : REALM_NAMES.get(province.ownerId) || province.ownerId;
        const pcx = Math.floor(finite(province.powerCenter?.x) / 32);
        const pcy = Math.floor(finite(province.powerCenter?.y) / 32);
        const rec = state.regional?.chunks?.[chunkId(pcx, pcy)] || null;
        const materialized = rec?.materialized || null;
        const materializedSummary = materialized ? {
            chunkId: chunkId(pcx, pcy),
            appliedYear: materialized.appliedYear,
            buildings: materialized.liveBuildings ?? materialized.buildings?.length ?? 0,
            roads: materialized.liveRoads ?? materialized.roads?.length ?? 0,
            seatId: materialized.seatId || null,
            forest: Math.round(Number(materialized.forest) || 0),
            fertility: Math.round(Number(materialized.fertility) || 0),
            wildlife: Object.values(materialized.wildlife || {}).reduce((sum, count) => sum + (Number(count) || 0), 0),
            population: Math.round(Number(materialized.livePopulation ?? materialized.population) || 0),
            liveResidents: Math.max(0, Math.floor(Number(materialized.liveResidents) || 0)),
        } : null;
        const mission = province.diplomaticMission && province.diplomaticMission.stage !== "reported" ? province.diplomaticMission : null;
        const year = Math.max(1, Math.floor(finite(state.year, 1)));
        return {
            ...province,
            ownerName,
            alignedRealmName: REALM_NAMES.get(province.alignedRealmId) || province.alignedRealmId,
            regionRelation: realm ? Math.round(clamp(realm.relation)) : province.relation,
            contested: Boolean(province.contestedBy),
            status: province.contestedBy ? "CONTESTED" : province.control >= 60 ? "SECURE" : "WATCHFUL",
            powerCenterLabel: province.powerCenter.name + " (" + province.powerCenter.x + "," + province.powerCenter.y + ")",
            materializedSummary,
            hasFrontierMission: Boolean(mission),
            canNegotiateFrontier: Boolean(mission && mission.stage === "sent" && year > (Number(mission.sentYear) || 0)),
            canRatifyFrontier: Boolean(mission && mission.stage === "negotiated" && mission.outcome === "accepted"),
            canSendFrontierEnvoy: province.ownerId !== CROWN_OWNER_ID && !mission && province.treaty !== "alliance"
                && !(province.treaty === "trade" && false) && Number(province.relation) >= 24,
            missionOutcome: mission?.outcome || "pending",
            missionGoal: mission?.goal || null,
        };
    });
}

export function frontierKingdomsSnapshot(map) {
    const provinces = Array.isArray(map?.frontierProvinces) ? map.frontierProvinces : [];
    const kingdoms = new Map();
    for (const province of provinces) {
        if (province.ownerId !== "independent") continue;
        let row = kingdoms.get(province.kingdomName);
        if (!row) {
            row = {
                id: "frontier:" + province.id,
                name: province.kingdomName,
                ruler: province.ruler,
                culture: province.culture,
                cultureStyle: province.cultureStyle,
                isFrontier: true,
                isCrown: false,
                regionCount: 0,
                control: 0,
                contested: 0,
                power: 0,
                powerCenter: { ...province.powerCenter },
                specialty: province.specialty,
                treaty: province.treaty,
                relation: province.relation,
            };
            kingdoms.set(province.kingdomName, row);
        }
        row.regionCount += 1;
        row.control += province.control;
        row.power += province.power;
        if (province.contestedBy) row.contested += 1;
    }
    return [...kingdoms.values()].map(row => ({
        ...row,
        control: Math.round(row.control / Math.max(1, row.regionCount)),
        power: Math.round(row.power / Math.max(1, row.regionCount)),
    })).sort((a, b) => b.power - a.power || (a.name < b.name ? -1 : 1));
}

export function resetFrontierPolityCache() {
    // No module-level mutable cache; provided for symmetry with other ledger
    // reset helpers and to let tests assert determinism from a clean start.
}
