// The Goblin Tide — a saved, deterministic migration simulation.
//
// Three tribes follow remembered routes across the same terrain, herds, farms
// and settlements the realm already owns. A wave is an aggregate population,
// not thousands of entity objects: it forages real herds, tramples fields,
// takes real stores when hungry, camps, splits and remembers what the crown
// did. Every daily pass is bounded (at most six waves, nine nearby tiles and
// one settlement) and every choice uses a stable hash, never the shared RNG.
//
// Player choices are real exchanges, not scripted events: tribute feeds the
// band, guidance moves the route away from the capital, and a garrison can
// break a wave. Regard survives the wave and changes what the next generation
// will accept.

import { BUILDING_SIZE, CELL } from "../core/config.js";
import { state } from "../core/state.js";
import { TYPE } from "../core/types.js";
import { getTerrainProfileAt, worldHeight, worldWidth } from "../world/world.js";
import {
    GOBLIN_ACTION_COSTS, GOBLIN_EVENT_TEXT, GOBLIN_REWARD, GOBLIN_TIDE_VERSION,
    GOBLIN_TRIBES, goblinStageLabel, goblinTribe, goblinWaveName,
} from "../world/goblin-tide-data.js";
import { addLog } from "./events.js";
import { recordResourceMovement } from "./goods-book.js";
import { addResource } from "./resources.js";

const VERSION = GOBLIN_TIDE_VERSION;
const MAX_WAVES = 6;
const MAX_WAYPOINTS = 12;
const MAX_TRAIL = 14;
const MAX_SCARS = 96;
const MAX_HISTORY = 48;
const MAX_MEMORY = 8;
const MAX_WAVE_UPDATES_PER_DAY = MAX_WAVES;
const MAX_POPULATION = 420;
const MIN_POPULATION = 24;
const DAYS_PER_YEAR = 400;
const CAMP_INTERVAL = 7;
const TIDE_SEED_SALT = 0x54494445;

const clamp = (value, min, max) => Math.max(min, Math.min(max, Number(value) || 0));
const round1 = value => Math.round(value * 10) / 10;
const round2 = value => Math.round(value * 100) / 100;

function hash32(seed, a, b, salt = 0) {
    let value = (Number(seed) >>> 0) ^ Math.imul((Number(a) | 0) + 1, 0x9e3779b1)
        ^ Math.imul((Number(b) | 0) + 1, 0x85ebca6b) ^ (Number(salt) >>> 0);
    value = Math.imul(value ^ (value >>> 16), 0x7feb352d);
    value = Math.imul(value ^ (value >>> 15), 0x846ca68b);
    return (value ^ (value >>> 16)) >>> 0;
}

function unit(seed, a, b, salt = 0) {
    return hash32(seed, a, b, salt) / 0x100000000;
}

function tideSeed() {
    return Number(state.goblinTide?.seed) || Number(state.worldSeed) || 1;
}

function seasonIndex() {
    return Math.floor((Number(state.dayOfYear) || 0) / 100) % 4;
}

function seasonName() {
    return ["spring", "summer", "autumn", "winter"][seasonIndex()] || "spring";
}

function worldSize() {
    return {
        w: Math.max(1, Math.floor(Number(state.worldW) || worldWidth() || 1)),
        h: Math.max(1, Math.floor(Number(state.worldH) || worldHeight() || 1)),
    };
}

function terrainAt(x, y) {
    try {
        return getTerrainProfileAt(Number(x) + 0.5, Number(y) + 0.5);
    } catch {
        return null;
    }
}

function passable(profile) {
    return Boolean(profile && Number(profile.h) > Number(profile.sea ?? state.seaLevel ?? 0.33) + 0.004
        && profile.biome !== "water");
}

// The route score is the ecological reading a scout would make: water is a
// wall, rock and snow are costly, the tribe's remembered country is cheap, a
// roof is not a camp, and the edges of two habitats are the best foraging.
// The rule is shared by the simulation and its route audit.
function buildingAtTile(x, y) {
    for (const entity of state.entities || []) {
        if (!entity || entity.dead) continue;
        let building = false;
        try { building = typeof entity.isBuilding === "function" && entity.isBuilding(); } catch { building = false; }
        if (!building) continue;
        const base = BUILDING_SIZE[entity.type] || { w: 1, h: 1 };
        const scale = Math.max(0.25, Math.min(6, Number(entity.footprintScale) || 1));
        const halfW = base.w * scale / 2, halfH = base.h * scale / 2;
        const centerX = Number(entity.x) + 0.5, centerY = Number(entity.y) + 0.5;
        if (x + 0.5 >= centerX - halfW && x + 0.5 < centerX + halfW
            && y + 0.5 >= centerY - halfH && y + 0.5 < centerY + halfH) return true;
    }
    return false;
}

export function goblinHabitatScore(x, y, tribe = GOBLIN_TRIBES[0]) {
    const profile = terrainAt(x, y);
    if (!passable(profile)) return -120;
    let score = 8;
    if (tribe.preference.includes(profile.biome)) score += 10;
    if (tribe.aversion.includes(profile.biome)) score -= 8;
    if (profile.biome === "forest" || profile.biome === "dense-forest") score += 2;
    if (profile.biome === "swamp") score += tribe.id === "reedcackle" ? 5 : -2;
    if (profile.biome === "beach") score += tribe.id === "reedcackle" ? 4 : 1;
    if (profile.biome === "rock" || profile.biome === "snow") score -= 4;
    score += clamp((Number(profile.m) || 0.5) - 0.28, -0.25, 0.45) * 8;
    score += clamp((Number(profile.h) || 0.5) - (Number(profile.sea) || 0.33), 0, 0.35) * 5;
    return score;
}

// The route planner layers two settlement facts over the ecological score: a
// roof is not a camp, and a tribe remembers a battlefield. `goblinHabitatScore`
// stays a pure terrain reading for tests and other callers.
export function goblinRouteScore(x, y, tribe = GOBLIN_TRIBES[0]) {
    let score = goblinHabitatScore(x, y, tribe);
    if (buildingAtTile(x, y)) score -= 22;
    for (const scar of state.goblinTide?.scars || []) {
        if (scar.kind !== "battle" || scar.tribeId !== tribe.id) continue;
        if (Number(scar.age) > 25) continue;
        const distance = Math.hypot((Number(scar.x) || 0) - x, (Number(scar.y) || 0) - y);
        if (distance < 10) score -= (10 - distance) * 0.8;
    }
    return score;
}

function bestNearbyTile(x, y, tribe, radius = 5) {
    const { w, h } = worldSize();
    let best = null;
    let bestScore = -Infinity;
    for (let dy = -radius; dy <= radius; dy++) {
        for (let dx = -radius; dx <= radius; dx++) {
            const tx = clamp(Math.round(x) + dx, 0, w - 1);
            const ty = clamp(Math.round(y) + dy, 0, h - 1);
            const score = goblinRouteScore(tx, ty, tribe);
            if (score > bestScore) {
                bestScore = score;
                best = { x: tx, y: ty, score: round2(score) };
            }
        }
    }
    return bestScore > -60 ? best : { x: clamp(Math.round(x), 0, w - 1), y: clamp(Math.round(y), 0, h - 1), score: -60 };
}

function perimeterTile(index, seed, w, h) {
    const side = index % 4;
    const along = 0.08 + unit(seed, index, side, 0x53544152) * 0.84;
    const edge = 0.035 + unit(seed, index, side, 0x45444745) * 0.055;
    const x = side === 0 ? Math.floor(w * edge) : side === 1 ? Math.floor(w * (1 - edge)) : Math.floor(w * along);
    const y = side === 2 ? Math.floor(h * edge) : side === 3 ? Math.floor(h * (1 - edge)) : Math.floor(h * along);
    return { x: clamp(x, 0, w - 1), y: clamp(y, 0, h - 1) };
}

function exploredFrontier(tribe, seed) {
    const { w, h } = worldSize();
    const explored = state.explored;
    if (!Array.isArray(explored) || !explored.length) return null;
    let minX = w, maxX = -1, minY = h, maxY = -1;
    // The explored mask is a realm-sized array, but this scan runs only when a
    // band enters (a handful of times per campaign), never per frame.
    for (let x = 0; x < w; x++) {
        const column = explored[x];
        if (!column) continue;
        for (let y = 0; y < h; y++) {
            if (!column[y]) continue;
            if (x < minX) minX = x;
            if (x > maxX) maxX = x;
            if (y < minY) minY = y;
            if (y > maxY) maxY = y;
        }
    }
    if (maxX - minX < 4 || maxY - minY < 4) return null;
    const keep = (state.entities || []).find(entity => entity && !entity.dead && entity.isKing);
    const keepX = keep ? Number(keep.x) : (minX + maxX) / 2;
    const keepY = keep ? Number(keep.y) : (minY + maxY) / 2;
    let best = null;
    let bestScore = -Infinity;
    // Walk the perimeter of the known land. The first contact then enters
    // through country the player has actually seen, not through black fog.
    for (let index = 0; index < 96; index++) {
        const t = index / 95;
        const side = index % 4;
        const x = side === 0 || side === 2 ? minX + Math.round((maxX - minX) * t) : side === 1 ? maxX : minX;
        const y = side === 1 || side === 3 ? minY + Math.round((maxY - minY) * t) : side === 0 ? minY : maxY;
        if (!explored[x]?.[y]) continue;
        let score = goblinRouteScore(x, y, tribe);
        score += Math.hypot(x - keepX, y - keepY) * 0.12;
        score += unit(seed, index, 19, 0x46524f4e) * 2;
        if (score > bestScore) {
            bestScore = score;
            best = { x, y };
        }
    }
    return best;
}

function edgeStart(tribe, seed) {
    const { w, h } = worldSize();
    // A first contact should be readable on the player's own map. Prefer the
    // frontier of explored land, then an explored perimeter tile, and only
    // fall back to the wider edge for a realm whose map is still dark.
    const frontier = exploredFrontier(tribe, seed);
    if (frontier) return frontier;
    let best = null;
    let bestScore = -Infinity;
    let explored = null;
    let exploredScore = -Infinity;
    for (let index = 0; index < 72; index++) {
        const tile = perimeterTile(index, seed, w, h);
        const score = goblinRouteScore(tile.x, tile.y, tribe) + unit(seed, index, 7, 0x4f50454e) * 2;
        if (score > bestScore) {
            bestScore = score;
            best = tile;
        }
        if (state.explored?.[tile.x]?.[tile.y] && score > exploredScore) {
            exploredScore = score;
            explored = tile;
        }
    }
    return explored || best || { x: Math.floor(w * 0.06), y: Math.floor(h * 0.5) };
}

function oppositePoint(start, tribe, seed, avoid = null) {
    const { w, h } = worldSize();
    const baseX = w - start.x;
    const baseY = h - start.y;
    let best = null;
    let bestScore = -Infinity;
    for (let index = 0; index < 64; index++) {
        const x = clamp(baseX + (unit(seed, index, 11, 0x46415245) - 0.5) * w * 0.46, 0, w - 1);
        const y = clamp(baseY + (unit(seed, index, 23, 0x4e455854) - 0.5) * h * 0.46, 0, h - 1);
        let score = goblinRouteScore(x, y, tribe);
        score += Math.hypot(x - start.x, y - start.y) / Math.max(1, Math.hypot(w, h)) * 14;
        if (avoid) score -= Math.max(0, 24 - Math.hypot(x - avoid.x, y - avoid.y)) * 1.4;
        if (score > bestScore) {
            bestScore = score;
            best = { x: Math.round(x), y: Math.round(y) };
        }
    }
    return best || { x: clamp(Math.round(baseX), 0, w - 1), y: clamp(Math.round(baseY), 0, h - 1) };
}

// A bounded migration route: a start at a remembered edge, a far destination
// with the best habitat, and ten readable bends. Each bend is snapped to a
// passable tile, so a band never walks through open sea.
export function planMigrationRoute(tribeInput = GOBLIN_TRIBES[0], options = {}) {
    const tribe = typeof tribeInput === "string" ? goblinTribe(tribeInput) : tribeInput;
    const seed = Number(options.seed) || tideSeed();
    const start = options.start
        ? { x: clamp(options.start.x, 0, worldSize().w - 1), y: clamp(options.start.y, 0, worldSize().h - 1) }
        : edgeStart(tribe, seed);
    const end = options.end || oppositePoint(start, tribe, seed, options.avoid || null);
    const route = [{ x: start.x, y: start.y, kind: "start" }];
    const dx = end.x - start.x;
    const dy = end.y - start.y;
    const length = Math.max(1, Math.hypot(dx, dy));
    const px = -dy / length;
    const py = dx / length;
    const bends = Math.min(MAX_WAYPOINTS - 2, Math.max(5, Math.round(length / 11)));
    for (let index = 1; index <= bends; index++) {
        const t = index / (bends + 1);
        const sway = (unit(seed, index, 41, 0x524f5554) - 0.5) * Math.min(18, length * 0.24);
        const targetX = start.x + dx * t + px * sway;
        const targetY = start.y + dy * t + py * sway;
        const tile = bestNearbyTile(targetX, targetY, tribe, 4);
        route.push({ ...tile, kind: index === Math.ceil(bends / 2) ? "ford" : "march" });
    }
    const finalTile = bestNearbyTile(end.x, end.y, tribe, 3);
    route.push({ ...finalTile, kind: "camp" });
    return route;
}

function createTribeState(tribe) {
    return {
        id: tribe.id,
        regard: tribe.id === "reedcackle" ? 6 : 0,
        fear: 18,
        debt: 0,
        gifts: 0,
        grudges: 0,
        met: false,
        lastContactYear: 0,
        lastContactDay: 0,
        memory: [],
    };
}

export function createGoblinTideState(seed = Number(state.worldSeed) || 1) {
    return {
        version: VERSION,
        seed: Number(seed) >>> 0,
        // A fresh domain has not run yet. Setting the current tick here would
        // make the first daily pass believe it had already processed this day.
        day: -1,
        tick: -1,
        waves: [],
        tribes: GOBLIN_TRIBES.map(createTribeState),
        scars: [],
        history: [],
        stats: {
            waves: 0, raids: 0, tributes: 0, barter: 0, guided: 0, driven: 0,
            foraged: 0, births: 0, deaths: 0, settled: 0, broken: 0,
        },
        pressure: 0.35,
        lastSpawnYear: 0,
        seeded: false,
    };
}

export function ensureGoblinTide() {
    if (state.goblinTide?.version === VERSION && Array.isArray(state.goblinTide.waves)) {
        return state.goblinTide;
    }
    const model = createGoblinTideState();
    state.goblinTide = model;
    return model;
}

function tribeState(model, id) {
    let entry = model.tribes.find(row => row.id === id);
    if (!entry) {
        entry = createTribeState(goblinTribe(id));
        model.tribes.push(entry);
    }
    return entry;
}

function rememberWave(wave, text) {
    wave.memory = Array.isArray(wave.memory) ? wave.memory : [];
    wave.memory.unshift({ day: Number(state.dayOfYear) || 0, year: Number(state.year) || 1, text: String(text).slice(0, 150) });
    if (wave.memory.length > MAX_MEMORY) wave.memory.length = MAX_MEMORY;
}

function rememberTribe(model, id, text) {
    const tribe = tribeState(model, id);
    tribe.memory = Array.isArray(tribe.memory) ? tribe.memory : [];
    tribe.memory.unshift({ year: Number(state.year) || 1, text: String(text).slice(0, 150) });
    if (tribe.memory.length > 8) tribe.memory.length = 8;
}

function addHistory(model, type, text, wave = null) {
    model.history = Array.isArray(model.history) ? model.history : [];
    model.history.unshift({
        day: Math.floor(Number(state.dayOfYear) || 0),
        year: Math.max(1, Math.floor(Number(state.year) || 1)),
        type,
        waveId: wave?.id || null,
        text: String(text).slice(0, 170),
    });
    if (model.history.length > MAX_HISTORY) model.history.length = MAX_HISTORY;
}

function addScar(model, x, y, kind, label, intensity = 0.5, tribeId = null) {
    model.scars = Array.isArray(model.scars) ? model.scars : [];
    const wx = clamp(Math.floor(Number(x) || 0), 0, worldSize().w - 1);
    const wy = clamp(Math.floor(Number(y) || 0), 0, worldSize().h - 1);
    const existing = model.scars.find(scar => scar.x === wx && scar.y === wy && scar.kind === kind);
    if (existing) {
        existing.age = 0;
        existing.intensity = Math.max(existing.intensity, clamp(intensity, 0.05, 1));
        existing.label = label;
        if (tribeId) existing.tribeId = String(tribeId);
        return existing;
    }
    model.scars.unshift({
        x: wx, y: wy, kind, label,
        intensity: round2(clamp(intensity, 0.05, 1)),
        age: 0,
        year: Math.max(1, Math.floor(Number(state.year) || 1)),
        ...(tribeId ? { tribeId: String(tribeId) } : {}),
    });
    if (model.scars.length > MAX_SCARS) model.scars.length = MAX_SCARS;
    return model.scars[0];
}

function nearestSettlement(x, y) {
    let best = null;
    let bestDistance = Infinity;
    for (const entity of state.entities || []) {
        if (!entity || entity.dead || entity.construction) continue;
        if (![TYPE.HOUSE, TYPE.FARM, TYPE.MILL, TYPE.BARRACKS, TYPE.WAREHOUSE, TYPE.TAVERN].includes(entity.type)) continue;
        const distance = Math.hypot((Number(entity.x) || 0) - x, (Number(entity.y) || 0) - y);
        if (distance < bestDistance) {
            bestDistance = distance;
            best = entity;
        }
    }
    return best ? { entity: best, distance: bestDistance } : null;
}

function militaryPower() {
    const listed = Number(state.military?.strengthPower);
    if (Number.isFinite(listed) && listed > 0) return listed;
    let power = 0;
    for (const entity of state.entities || []) {
        if (!entity || entity.dead || !entity.military) continue;
        power += Number(entity.military.power) || Number(entity.military.equipment) * 0.5 + 2;
    }
    return round1(power);
}

function waveThreat(wave) {
    const warriors = Math.max(0, Number(wave.warriors) || 0);
    return Math.round(clamp(warriors * 0.8 + (Number(wave.hunger) || 0) * 0.25
        + (Number(wave.raids) || 0) * 3 + (Number(wave.fear) || 0) * 0.12, 0, 100));
}

function distanceToRealm(wave) {
    const king = (state.entities || []).find(entity => entity && !entity.dead && entity.isKing);
    const x = king ? Number(king.x) : Number(state.worldW) * 0.5;
    const y = king ? Number(king.y) : Number(state.worldH) * 0.5;
    return Math.round(Math.hypot((Number(wave.x) || 0) - x, (Number(wave.y) || 0) - y));
}

export function spawnGoblinWave(options = {}) {
    const model = ensureGoblinTide();
    if (model.waves.length >= MAX_WAVES) return { ok: false, reason: "tide-cap" };
    const tribe = options.tribeId
        ? goblinTribe(options.tribeId)
        : GOBLIN_TRIBES[hash32(model.seed, Number(state.year) || 1, model.stats.waves, 0x54524942) % GOBLIN_TRIBES.length];
    const serial = Math.max(0, Math.floor(Number(model.stats.waves) || 0));
    const route = planMigrationRoute(tribe, { seed: model.seed + serial * 101, start: options.start, avoid: options.avoid });
    if (route.length < 2) return { ok: false, reason: "no-route" };
    const population = Math.round(clamp(
        58 + unit(model.seed, serial, 3, 0x504f50) * 78 + Math.min(60, (Number(state.year) || 1) * 1.5),
        48, MAX_POPULATION
    ));
    const wave = {
        id: "tide-" + String(model.seed) + "-" + String(serial + 1),
        serial: serial + 1,
        name: goblinWaveName(serial + Number(state.year) * 3, tribe.id),
        tribeId: tribe.id,
        stage: "migrating",
        x: route[0].x,
        y: route[0].y,
        route,
        routeIndex: 1,
        routeProgress: 0,
        population,
        warriors: Math.round(population * 0.27),
        foragers: Math.round(population * 0.34),
        scouts: Math.max(3, Math.round(population * 0.08)),
        young: Math.round(population * 0.19),
        elders: Math.max(1, Math.round(population * 0.12)),
        hunger: 38,
        fear: 24,
        cohesion: 68,
        morale: 58,
        fatigue: 0,
        pace: 0.42 + tribe.speed * 0.2,
        heading: 0,
        pauseDays: 0,
        tributeDays: 0,
        campDays: 0,
        endDays: 0,
        trail: [{ x: route[0].x, y: route[0].y, day: Number(state.dayOfYear) || 0 }],
        trailDay: 0,
        lootFood: 0,
        lootGold: 0,
        raids: 0,
        foraged: 0,
        born: 0,
        died: 0,
        guided: false,
        met: true,
        lastEvent: "The band crosses the boundary at first light.",
        lastRaidLogDay: -99,
        memory: [],
    };
    model.waves.push(wave);
    model.stats.waves += 1;
    const tribeRow = tribeState(model, tribe.id);
    tribeRow.met = true;
    tribeRow.lastContactYear = Math.max(1, Number(state.year) || 1);
    tribeRow.lastContactDay = Math.max(0, Number(state.dayOfYear) || 0);
    rememberWave(wave, "The band crosses the boundary at first light.");
    rememberTribe(model, tribe.id, wave.name + " entered the realm with " + population + " mouths.");
    addHistory(model, "spawn", wave.name + " entered the realm.", wave);
    addLog("THE GOBLIN TIDE MOVES · " + wave.name.toUpperCase() + " · " + population + " STRONG", "#c7b27a", "tide");
    return { ok: true, wave };
}

function computePressure(model) {
    const active = model.waves.reduce((sum, wave) => sum + Math.max(0, Number(wave.population) || 0), 0);
    const hunted = Math.max(0, 260 - (state.forestFauna?.herds?.length || 0));
    return round2(clamp(0.22 + active / 2400 + hunted / 1200
        + Math.max(0, Number(state.year) - 4) * 0.004, 0.1, 0.95));
}

function maybeSpawnWave(model) {
    if (!state.hasStarted || model.waves.length >= MAX_WAVES) return null;
    const day = Math.max(0, Number(state.dayOfYear) || 0);
    const year = Math.max(1, Number(state.year) || 1);
    if (!model.seeded && year === 1 && day >= 64 && seasonIndex() !== 3) {
        model.seeded = true;
        const result = spawnGoblinWave({ tribeId: "mossfang" });
        return result.ok ? result.wave : null;
    }
    if (year <= 1 || model.lastSpawnYear >= year) return null;
    const season = seasonIndex();
    if (season !== 0 && season !== 2) return null;
    const threshold = 0.42 + model.waves.length * 0.05;
    if (model.pressure < threshold) return null;
    if (unit(model.seed, year, model.waves.length, 0x59454152) > 0.42 + model.pressure * 0.4) return null;
    model.lastSpawnYear = year;
    const result = spawnGoblinWave();
    return result.ok ? result.wave : null;
}

function forageWave(model, wave, tribe) {
    if (wave.tributeDays > 0) return;
    const x = Math.floor(Number(wave.x) || 0);
    const y = Math.floor(Number(wave.y) || 0);
    let gained = 0;
    // Farms are a real food store: growth is consumed, not a scripted raid.
    // A band that is not hungry grazes the wild herd line instead of stripping
    // the realm's crops, so an ignored migration is a cost, not a permanent tax.
    let fields = 0;
    if (wave.hunger >= 42) {
        for (const entity of state.entities || []) {
            if (!entity || entity.dead || entity.type !== TYPE.FARM || !entity.field) continue;
            if (Math.abs(Number(entity.x) - x) > 2 || Math.abs(Number(entity.y) - y) > 2) continue;
            const field = entity.field;
            const growth = Math.max(0, Number(field.growth) || 0);
            if (growth <= 0) continue;
            const loss = Math.min(growth, 3.2 + wave.population / 58);
            field.growth = round1(growth - loss);
            gained += loss * 0.55;
            fields += 1;
            if (fields >= 2) break;
        }
    }
    // Wild herds are the other food store. Only nearby herds are read; the
    // model is the one the woodland simulation already owns.
    let herds = 0;
    for (const herd of state.forestFauna?.herds || []) {
        if (!herd || Math.abs(Number(herd.x) - x) > 1 || Math.abs(Number(herd.y) - y) > 1) continue;
        if (Number(herd.population) < 1.2) continue;
        const take = Math.min(Number(herd.population) - 0.6, 0.35 + wave.population / 520);
        if (take <= 0) continue;
        herd.population = round1(Number(herd.population) - take);
        herd.huntingPressure = clamp(Number(herd.huntingPressure) + take * 0.05, 0, 2);
        gained += take * 1.5;
        herds += 1;
        if (herds >= 2) break;
    }
    if (!gained) {
        const profile = terrainAt(x, y);
        const wild = profile && ["forest", "dense-forest", "taiga", "meadow", "grass", "savanna", "steppe", "beach"].includes(profile.biome);
        if (wild) gained = 0.45 * tribe.forage;
    }
    if (gained <= 0) return;
    wave.hunger = clamp(wave.hunger - gained, 0, 120);
    wave.lootFood = round1(wave.lootFood + gained * 0.25);
    wave.foraged += 1;
    model.stats.foraged += 1;
    if (wave.foraged % 9 === 0) {
        wave.lastEvent = fields ? "The foragers strip the edge of a ripe field." : "The band eats from the herd line and moves on.";
        rememberWave(wave, wave.lastEvent);
        if (fields) addScar(model, x, y, "field", "A field edge stripped by goblin foragers.", 0.35, wave.tribeId);
    }
}

function raidSettlement(model, wave, near, tribe) {
    if (!near || wave.tributeDays > 0) return;
    const entity = near.entity;
    const defense = militaryPower();
    const threshold = Math.max(8, wave.warriors * 2.4);
    if (defense >= threshold) {
        const loss = Math.max(1, Math.round(wave.population * 0.045));
        wave.population = Math.max(MIN_POPULATION - 1, wave.population - loss);
        wave.warriors = Math.max(1, Math.round(wave.warriors - loss * 0.35));
        wave.fear = clamp(wave.fear + 9, 0, 100);
        wave.morale = clamp(wave.morale - 4, 0, 100);
        wave.died += loss;
        wave.lastEvent = "The garrison answers; the band recoils from the wall.";
        rememberWave(wave, wave.lastEvent);
        if (wave.raids === 0 || state.tick - wave.lastRaidLogDay > 20) {
            addLog("THE GARRISON TURNS BACK " + wave.name.toUpperCase() + " · " + loss + " GOBLINS LOST", "#c7a17a", "tide");
            wave.lastRaidLogDay = Number(state.tick) || 0;
        }
        model.stats.raids += 1;
        return;
    }
    const food = Math.min(Math.max(0, Number(state.resources.food) || 0), Math.max(1, wave.population * 0.055));
    const gold = Math.min(Math.max(0, Number(state.resources.gold) || 0), Math.max(0.5, wave.population * 0.012));
    if (food > 0) {
        addResource("food", -food);
        recordResourceMovement("food", -food, "goblin-forage", {
            from: { kind: "realm", id: "royal-stores" },
            to: { kind: "goblin-wave", id: wave.id },
            key: "tide:" + wave.id + ":" + state.tick,
        });
    }
    if (gold > 0) addResource("gold", -gold);
    wave.lootFood = round1(wave.lootFood + food);
    wave.lootGold = round1(wave.lootGold + gold);
    wave.hunger = clamp(wave.hunger - 8 - food * 0.25, 0, 120);
    wave.fear = clamp(wave.fear + 2.5, 0, 100);
    wave.raids += 1;
    wave.population = Math.min(MAX_POPULATION, wave.population + Math.round(food * 0.06));
    if (Number(entity.hp) > 1) entity.hp = Math.max(1, Number(entity.hp) - (1 + wave.population * 0.012));
    entity.goblinDamagedYear = Math.max(1, Number(state.year) || 1);
    state.morale = Math.max(0, (Number(state.morale) || 0) - 0.45);
    tribe.regard = clamp(tribe.regard - 3, -100, 100);
    addScar(model, entity.x, entity.y, "raid", "A wall scratched and a store emptied by " + wave.name + ".", 0.6, wave.tribeId);
    wave.lastEvent = "A store is emptied at the edge of " + (entity.type === TYPE.FARM ? "the field" : "the settlement") + ".";
    rememberWave(wave, wave.lastEvent);
    if (Number(state.tick) - wave.lastRaidLogDay > 18) {
        addLog(wave.name.toUpperCase() + " TAKES " + Math.round(food) + " FOOD / " + Math.round(gold) + " GOLD", "#c7a17a", "tide");
        wave.lastRaidLogDay = Number(state.tick) || 0;
    }
    model.stats.raids += 1;
}

function populationChange(model, wave, tribe) {
    const hunger = Number(wave.hunger) || 0;
    const camped = wave.stage === "camped" || wave.pauseDays > 0 || wave.tributeDays > 0;
    if (hunger > 82) {
        const deaths = Math.max(1, Math.round(wave.population * (hunger - 78) / 900));
        wave.population = Math.max(0, wave.population - deaths);
        wave.died += deaths;
        model.stats.deaths += deaths;
        wave.fear = clamp(wave.fear + 1.2, 0, 100);
        wave.cohesion = clamp(wave.cohesion - 0.5, 0, 100);
    } else if (camped && hunger < 34 && wave.population < MAX_POPULATION) {
        const births = Math.max(0, Math.round(wave.population * 0.004 * (1 + (34 - hunger) / 40)));
        if (births && unit(model.seed, wave.serial, Math.floor(state.dayOfYear) || 0, 0x42495254) < 0.22) {
            wave.population = Math.min(MAX_POPULATION, wave.population + births);
            wave.born += births;
            model.stats.births += births;
        }
    }
    wave.warriors = Math.max(1, Math.min(wave.population, Math.round(wave.population * 0.27)));
    wave.foragers = Math.max(1, Math.min(wave.population, Math.round(wave.population * 0.34)));
    wave.scouts = Math.max(1, Math.min(wave.population, Math.round(wave.population * 0.08)));
    wave.young = Math.max(0, Math.min(wave.population, Math.round(wave.population * 0.19)));
    wave.elders = Math.max(1, Math.min(wave.population, Math.round(wave.population * 0.12)));
    wave.morale = clamp(wave.morale - (hunger > 70 ? 0.4 : 0) + (camped ? 0.25 : 0), 0, 100);
    wave.cohesion = clamp(wave.cohesion + (camped ? 0.3 : -0.1), 0, 100);
    if (wave.population <= MIN_POPULATION || wave.morale < 14) {
        wave.stage = "broken";
        wave.endDays = Math.max(wave.endDays, 1);
        wave.lastEvent = "The band is too small and too hungry to stay a band.";
        rememberWave(wave, wave.lastEvent);
        model.stats.broken += 1;
        tribe.regard = clamp(tribe.regard + 1, -100, 100);
        addHistory(model, "broken", wave.name + " breaks apart on the road.", wave);
    }
}

function moveWave(model, wave, tribe) {
    if (wave.pauseDays > 0 || wave.stage === "camped" || wave.stage === "settling" || wave.stage === "broken") return;
    const route = Array.isArray(wave.route) ? wave.route : [];
    if (wave.routeIndex >= route.length) {
        settleWave(model, wave, tribe);
        return;
    }
    const target = route[wave.routeIndex];
    const dx = Number(target.x) - Number(wave.x);
    const dy = Number(target.y) - Number(wave.y);
    const distance = Math.hypot(dx, dy);
    const season = seasonIndex();
    const weather = String(state.weather || "clear");
    const weatherFactor = weather === "storm" ? 0.62 : weather === "rain" ? 0.82
        : weather === "snow" ? 0.7 : weather === "fog" ? 0.9 : 1;
    const seasonFactor = season === 3 ? 0.7 : season === 0 ? 0.92 : 1;
    const speed = Math.max(0.18, wave.pace * seasonFactor * weatherFactor
        * (1 - Math.min(0.4, wave.fatigue / 240)) * (wave.hunger > 80 ? 0.72 : 1));
    if (distance <= speed) {
        wave.x = target.x;
        wave.y = target.y;
        wave.routeIndex += 1;
        wave.fatigue = clamp(wave.fatigue + 0.35, 0, 100);
        const day = Math.floor(Number(state.dayOfYear) || 0);
        if (wave.routeIndex >= route.length) {
            settleWave(model, wave, tribe);
            return;
        }
        if (day % CAMP_INTERVAL === 0 || wave.fatigue > 74 || unit(model.seed, wave.serial, day, 0x43414d50) < 0.2) {
            wave.stage = "camped";
            wave.pauseDays = 2;
            wave.campDays += 2;
            wave.fatigue = Math.max(0, wave.fatigue - 18);
            addScar(model, wave.x, wave.y, "camp", "A ring of cold ash and trampled fern.", 0.55, wave.tribeId);
            wave.lastEvent = "The band camps at " + (target.kind === "ford" ? "a remembered crossing" : "a sheltered edge") + ".";
            rememberWave(wave, wave.lastEvent);
            addHistory(model, "camp", wave.name + " camps at " + wave.x + ":" + wave.y + ".", wave);
        }
    } else {
        wave.x += dx / distance * speed;
        wave.y += dy / distance * speed;
        wave.heading = Math.atan2(dy, dx);
        wave.fatigue = clamp(wave.fatigue + 0.2, 0, 100);
    }
    wave.routeProgress = clamp(wave.routeIndex / Math.max(1, route.length - 1), 0, 1);
    const day = Math.floor(Number(state.dayOfYear) || 0);
    if (day - wave.trailDay >= 6) {
        wave.trailDay = day;
        wave.trail.push({ x: round1(wave.x), y: round1(wave.y), day });
        if (wave.trail.length > MAX_TRAIL) wave.trail.splice(0, wave.trail.length - MAX_TRAIL);
    }
}

function settleWave(model, wave, tribe) {
    if (wave.stage === "settling") return;
    wave.stage = "settling";
    wave.pauseDays = 0;
    wave.endDays = 3;
    wave.lastEvent = "The band reaches its remembered ground and begins to settle.";
    rememberWave(wave, wave.lastEvent);
    addScar(model, wave.x, wave.y, "settle", "A new goblin camp on remembered ground.", 0.8, wave.tribeId);
    addHistory(model, "settle", wave.name + " settles at " + Math.floor(wave.x) + ":" + Math.floor(wave.y) + ".", wave);
    tribe.regard = clamp(tribe.regard + 2, -100, 100);
    tribe.gifts += 1;
    model.stats.settled += 1;
    addLog(wave.name.toUpperCase() + " SETTLES ON THE OLD GROUND", "#c7b27a", "tide");
}

function endWave(model, wave, tribe) {
    wave.endDays = Math.max(0, Number(wave.endDays) - 1);
    if (wave.endDays > 0) return false;
    if (wave.stage === "broken") model.stats.broken = Math.max(model.stats.broken, 1);
    addHistory(model, "depart", wave.name + " leaves the road.", wave);
    tribe.lastContactYear = Math.max(1, Number(state.year) || 1);
    tribe.lastContactDay = Math.max(0, Number(state.dayOfYear) || 0);
    return true;
}

export function updateGoblinTide() {
    if (!state.hasStarted) return 0;
    const model = ensureGoblinTide();
    const tick = Number(state.tick) || 0;
    if (model.tick === tick && model.day === (Number(state.dayOfYear) || 0)) return 0;
    model.tick = tick;
    model.day = Math.max(0, Math.floor(Number(state.dayOfYear) || 0));
    model.pressure = computePressure(model);
    maybeSpawnWave(model);
    let processed = 0;
    const snapshot = model.waves.slice();
    for (const wave of snapshot) {
        if (!wave) break;
        if (processed >= MAX_WAVE_UPDATES_PER_DAY) break;
        const tribe = tribeState(model, wave.tribeId);
        processed += 1;
        wave.pauseDays = Math.max(0, Number(wave.pauseDays) - 1);
        wave.tributeDays = Math.max(0, Number(wave.tributeDays) - 1);
        if (wave.stage === "camped" && wave.pauseDays <= 0 && wave.tributeDays <= 0) wave.stage = "migrating";
        wave.hunger = clamp(Number(wave.hunger) + 0.55 + wave.population / 360 + (seasonIndex() === 3 ? 0.25 : 0), 0, 120);
        forageWave(model, wave, tribe);
        if (wave.stage === "migrating") moveWave(model, wave, tribe);
        if (wave.stage === "camped") {
            wave.fatigue = clamp(wave.fatigue - 0.6, 0, 100);
            wave.hunger = clamp(wave.hunger - 0.15, 0, 120);
            if (wave.pauseDays <= 0 && wave.tributeDays <= 0) wave.stage = "migrating";
        }
        const near = nearestSettlement(wave.x, wave.y);
        if (near && near.distance <= 2.6 && wave.tributeDays <= 0 && wave.stage !== "broken" && wave.hunger > 28) {
            raidSettlement(model, wave, near, tribe);
        }
        populationChange(model, wave, tribe);
        if (wave.stage === "broken" || wave.stage === "settling") {
            wave.routeProgress = 1;
        }
    }
    model.waves = model.waves.filter(wave => {
        const tribe = tribeState(model, wave.tribeId);
        if (wave.stage !== "broken" && wave.stage !== "settling") {
            if (wave.population < MIN_POPULATION || wave.morale < 8) {
                wave.stage = "broken";
                wave.endDays = 1;
            }
            return true;
        }
        return !endWave(model, wave, tribe);
    });
    model.pressure = computePressure(model);
    return processed;
}

export function updateGoblinTideYear() {
    const model = ensureGoblinTide();
    model.pressure = computePressure(model);
    for (const scar of model.scars || []) scar.age = Math.max(0, Number(scar.age) + 1);
    model.scars = (model.scars || []).filter(scar => scar.age <= 80).slice(0, MAX_SCARS);
    for (const tribe of model.tribes) {
        tribe.fear = clamp(Number(tribe.fear) * 0.92, 0, 100);
        if (tribe.regard > 0) tribe.regard = clamp(tribe.regard - 1, -100, 100);
    }
    maybeSpawnWave(model);
    return model;
}

function findWave(id) {
    const model = ensureGoblinTide();
    return { model, wave: model.waves.find(row => row.id === String(id)) || null };
}

export function offerGoblinTribute(id) {
    const { model, wave } = findWave(id);
    if (!wave) return { ok: false, reason: "wave-not-found" };
    const food = GOBLIN_ACTION_COSTS.tribute.food;
    const gold = GOBLIN_ACTION_COSTS.tribute.gold;
    if ((Number(state.resources.food) || 0) < food || (Number(state.resources.gold) || 0) < gold) {
        return { ok: false, reason: "tribute-cost" };
    }
    addResource("food", -food);
    addResource("gold", -gold);
    recordResourceMovement("food", -food, "goblin-tribute", {
        from: { kind: "realm", id: "royal-stores" },
        to: { kind: "goblin-wave", id: wave.id },
        key: "tribute:" + wave.id + ":" + state.tick,
    });
    const tribe = tribeState(model, wave.tribeId);
    wave.tributeDays = 12;
    wave.pauseDays = 2;
    wave.hunger = clamp(wave.hunger - 18, 0, 120);
    wave.fear = clamp(wave.fear - 4, 0, 100);
    wave.morale = clamp(wave.morale + 4, 0, 100);
    wave.stage = "camped";
    wave.lastEvent = "The gift is accepted. The band camps and sends a scout to speak.";
    rememberWave(wave, wave.lastEvent);
    tribe.regard = clamp(tribe.regard + GOBLIN_REWARD.tributeRegard, -100, 100);
    tribe.fear = clamp(tribe.fear - 5, 0, 100);
    tribe.gifts += 1;
    tribe.lastContactYear = Math.max(1, Number(state.year) || 1);
    tribe.lastContactDay = Math.max(0, Number(state.dayOfYear) || 0);
    model.stats.tributes += 1;
    addHistory(model, "tribute", wave.name + " accepts a gift of " + food + " food and " + gold + " gold.", wave);
    addLog("TRIBUTE ACCEPTED · " + wave.name.toUpperCase() + " CAMPS", "#a9c38b", "tide");
    return { ok: true, message: "The band accepts the gift and camps." };
}

export function guideGoblinWave(id) {
    const { model, wave } = findWave(id);
    if (!wave) return { ok: false, reason: "wave-not-found" };
    const gold = GOBLIN_ACTION_COSTS.guide.gold;
    if ((Number(state.resources.gold) || 0) < gold) return { ok: false, reason: "guide-cost" };
    addResource("gold", -gold);
    const king = (state.entities || []).find(entity => entity && !entity.dead && entity.isKing);
    const avoid = king ? { x: Number(king.x), y: Number(king.y) } : null;
    const start = { x: Math.floor(Number(wave.x) || 0), y: Math.floor(Number(wave.y) || 0) };
    const tribe = goblinTribe(wave.tribeId);
    wave.route = planMigrationRoute(tribe, { seed: model.seed + 771, start, avoid });
    wave.routeIndex = Math.min(1, wave.route.length - 1);
    wave.routeProgress = 0;
    wave.x = wave.route[0].x;
    wave.y = wave.route[0].y;
    wave.pauseDays = 1;
    wave.guided = true;
    wave.fear = clamp(wave.fear - 3, 0, 100);
    wave.lastEvent = "A line of white stones turns the band away from the capital.";
    rememberWave(wave, wave.lastEvent);
    const row = tribeState(model, wave.tribeId);
    row.regard = clamp(row.regard + GOBLIN_REWARD.guideRegard, -100, 100);
    row.lastContactYear = Math.max(1, Number(state.year) || 1);
    model.stats.guided += 1;
    addHistory(model, "guide", wave.name + " follows the marked line away from the capital.", wave);
    addLog("THE BAND FOLLOWS THE MARKED LINE · " + wave.name.toUpperCase(), "#a9c38b", "tide");
    return { ok: true, message: "The scouts accept the marked line." };
}

export function driveOffGoblinWave(id) {
    const { model, wave } = findWave(id);
    if (!wave) return { ok: false, reason: "wave-not-found" };
    const food = GOBLIN_ACTION_COSTS.drive.food;
    if (militaryPower() <= 0) return { ok: false, reason: "garrison-required" };
    if ((Number(state.resources.food) || 0) < food) return { ok: false, reason: "drive-cost" };
    addResource("food", -food);
    const power = Math.max(1, militaryPower());
    const difficulty = Math.max(1, wave.warriors * 4 + wave.fear * 0.4);
    const roll = unit(model.seed, wave.serial, Number(state.tick) || 0, 0x44524956);
    const success = power / (power + difficulty) + 0.08 > 0.42 && roll < 0.9;
    const tribe = tribeState(model, wave.tribeId);
    model.stats.driven += 1;
    if (success) {
        const loss = Math.max(2, Math.round(wave.population * (0.28 + roll * 0.18)));
        wave.population = Math.max(0, wave.population - loss);
        wave.warriors = Math.max(1, Math.round(wave.warriors * 0.55));
        wave.fear = clamp(wave.fear + 24, 0, 100);
        wave.morale = clamp(wave.morale - 18, 0, 100);
        // A successful drive ends the migration even when survivors remain.
        // The next daily pass gives the broken band its one grace day and then
        // removes it through the same endWave path as any other ending.
        wave.stage = "broken";
        wave.endDays = 1;
        const gold = Math.min(Math.max(0, Number(state.resources.gold) || 0), Math.max(2, wave.lootGold * 0.5 + wave.population * 0.01));
        if (gold > 0) addResource("gold", gold);
        state.morale = Math.min(100, (Number(state.morale) || 0) + 1.2);
        tribe.regard = clamp(tribe.regard + GOBLIN_REWARD.driveRegard, -100, 100);
        tribe.fear = clamp(tribe.fear + 15, 0, 100);
        tribe.grudges += 1;
        wave.lastEvent = "The garrison breaks the band at the ford.";
        rememberWave(wave, wave.lastEvent);
        addScar(model, wave.x, wave.y, "battle", "A broken goblin line at the ford.", 0.7, wave.tribeId);
        addHistory(model, "drive", wave.name + " is broken by the garrison. " + loss + " lost.", wave);
        addLog("GARRISON BREAKS " + wave.name.toUpperCase() + " · " + loss + " GOBLINS LOST", "#a9c38b", "tide");
        return { ok: true, message: "The garrison breaks the band.", loss, gold };
    }
    const loss = Math.max(1, Math.round(wave.population * 0.1));
    wave.population = Math.max(MIN_POPULATION, wave.population - loss);
    wave.fear = clamp(wave.fear - 4, 0, 100);
    wave.morale = clamp(wave.morale + 3, 0, 100);
    wave.raids += 1;
    state.morale = Math.max(0, (Number(state.morale) || 0) - 2.5);
    tribe.regard = clamp(tribe.regard + GOBLIN_REWARD.driveRegard + 4, -100, 100);
    tribe.grudges += 1;
    wave.lastEvent = "The line holds; the band slips into the trees and takes a store.";
    rememberWave(wave, wave.lastEvent);
    addHistory(model, "drive-failed", wave.name + " slips away from the garrison.", wave);
    addLog("THE GARRISON IS DRIVEN BACK · " + wave.name.toUpperCase() + " HOLDS THE ROAD", "#d19a7c", "tide");
    return { ok: false, reason: "drive-repelled", message: "The band holds the road." };
}

export function barterWithGoblins(id) {
    const { model, wave } = findWave(id);
    if (!wave) return { ok: false, reason: "wave-not-found" };
    const tribe = tribeState(model, wave.tribeId);
    if (tribe.regard < 20) return { ok: false, reason: "regard-too-low" };
    const food = GOBLIN_ACTION_COSTS.barter.food;
    if ((Number(state.resources.food) || 0) < food) return { ok: false, reason: "barter-cost" };
    addResource("food", -food);
    addResource("gold", GOBLIN_REWARD.barterGold);
    wave.hunger = clamp(wave.hunger - 6, 0, 120);
    wave.pauseDays = Math.max(1, wave.pauseDays);
    wave.stage = "camped";
    wave.lastEvent = "A quiet barter: salt, amber and a promise not to follow.";
    rememberWave(wave, wave.lastEvent);
    tribe.regard = clamp(tribe.regard + GOBLIN_REWARD.barterRegard, -100, 100);
    tribe.gifts += 1;
    tribe.lastContactYear = Math.max(1, Number(state.year) || 1);
    model.stats.barter += 1;
    addHistory(model, "barter", wave.name + " trades amber for food.", wave);
    addLog("Goblin barter · " + wave.name + " · +" + GOBLIN_REWARD.barterGold + " gold", "#a9c38b", "tide");
    return { ok: true, message: "The band trades amber and salt for food.", gold: GOBLIN_REWARD.barterGold };
}

export function serializeGoblinTide() {
    const model = state.goblinTide;
    if (!model || model.version !== VERSION) return null;
    return JSON.parse(JSON.stringify({
        version: VERSION,
        seed: model.seed,
        // A never-run fresh domain starts at -1 internally so its first daily
        // pass is not skipped. Saved domains are always non-negative.
        day: Math.max(0, Math.floor(Number(model.day) || 0)),
        tick: Math.max(0, Math.floor(Number(model.tick) || 0)),
        waves: model.waves,
        tribes: model.tribes,
        scars: model.scars,
        history: model.history,
        stats: model.stats,
        pressure: model.pressure,
        lastSpawnYear: model.lastSpawnYear,
        seeded: model.seeded,
    }));
}

export function validateGoblinTideSnapshot(snapshot) {
    if (snapshot === undefined || snapshot === null) return true;
    if (!snapshot || typeof snapshot !== "object" || Array.isArray(snapshot) || snapshot.version !== VERSION) {
        throw new Error("Save data contains an invalid goblin-tide state.");
    }
    if (!Array.isArray(snapshot.waves) || snapshot.waves.length > MAX_WAVES) {
        throw new Error("Save data contains an invalid goblin-tide wave list.");
    }
    for (const wave of snapshot.waves) {
        if (!wave || typeof wave !== "object" || !String(wave.id || "") || !goblinTribe(wave.tribeId)
            || !Number.isFinite(Number(wave.x)) || !Number.isFinite(Number(wave.y))
            || !Number.isFinite(Number(wave.population)) || Number(wave.population) < 0 || Number(wave.population) > MAX_POPULATION
            || !Array.isArray(wave.route) || wave.route.length < 2 || wave.route.length > MAX_WAYPOINTS
            || !Array.isArray(wave.trail) || wave.trail.length > MAX_TRAIL) {
            throw new Error("Save data contains an invalid goblin-tide wave.");
        }
        for (const node of wave.route) {
            if (!node || !Number.isFinite(Number(node.x)) || !Number.isFinite(Number(node.y))) {
                throw new Error("Save data contains an invalid goblin-tide route.");
            }
        }
    }
    if (!Array.isArray(snapshot.tribes) || snapshot.tribes.length !== GOBLIN_TRIBES.length
        || snapshot.tribes.some(row => !row || !goblinTribe(row.id))) {
        throw new Error("Save data contains an invalid goblin-tide tribe list.");
    }
    if (snapshot.scars !== undefined && (!Array.isArray(snapshot.scars) || snapshot.scars.length > MAX_SCARS)) {
        throw new Error("Save data contains an invalid goblin-tide scar list.");
    }
    if (snapshot.history !== undefined && (!Array.isArray(snapshot.history) || snapshot.history.length > MAX_HISTORY)) {
        throw new Error("Save data contains an invalid goblin-tide history.");
    }
    return true;
}

export function restoreGoblinTide(snapshot) {
    state.goblinTide = null;
    if (!snapshot) return 0;
    validateGoblinTideSnapshot(snapshot);
    const model = createGoblinTideState(Number(snapshot.seed) || Number(state.worldSeed) || 1);
    model.day = clamp(Math.floor(Number(snapshot.day) || 0), 0, DAYS_PER_YEAR - 1);
    model.tick = Math.max(0, Math.floor(Number(snapshot.tick) || 0));
    const { w, h } = worldSize();
    model.waves = snapshot.waves.map(wave => ({
        ...wave,
        x: clamp(Number(wave.x), 0, w - 1),
        y: clamp(Number(wave.y), 0, h - 1),
        population: clamp(Number(wave.population), 0, MAX_POPULATION),
        hunger: clamp(Number(wave.hunger), 0, 120),
        fear: clamp(Number(wave.fear), 0, 100),
        cohesion: clamp(Number(wave.cohesion), 0, 100),
        morale: clamp(Number(wave.morale), 0, 100),
        fatigue: clamp(Number(wave.fatigue), 0, 100),
        routeIndex: Math.max(0, Math.floor(Number(wave.routeIndex) || 0)),
        routeProgress: clamp(Number(wave.routeProgress), 0, 1),
        route: wave.route.map(node => ({
            x: clamp(Math.floor(Number(node.x)), 0, w - 1),
            y: clamp(Math.floor(Number(node.y)), 0, h - 1),
            ...(Number.isFinite(Number(node.score)) ? { score: round2(Number(node.score)) } : {}),
            kind: String(node.kind || "march"),
        })),
        trail: (wave.trail || []).slice(-MAX_TRAIL).map(point => ({
            x: round1(clamp(Number(point.x), 0, w - 1)),
            y: round1(clamp(Number(point.y), 0, h - 1)),
            day: Math.max(0, Math.floor(Number(point.day) || 0)),
        })),
        memory: (wave.memory || []).slice(0, MAX_MEMORY),
    }));
    model.tribes = GOBLIN_TRIBES.map(tribe => {
        const saved = snapshot.tribes.find(row => row?.id === tribe.id);
        const fresh = createTribeState(tribe);
        if (!saved) return fresh;
        return {
            ...fresh,
            regard: clamp(Number(saved.regard), -100, 100),
            fear: clamp(Number(saved.fear), 0, 100),
            debt: Math.max(0, Number(saved.debt) || 0),
            gifts: Math.max(0, Math.floor(Number(saved.gifts) || 0)),
            grudges: Math.max(0, Math.floor(Number(saved.grudges) || 0)),
            met: saved.met === true,
            lastContactYear: Math.max(0, Math.floor(Number(saved.lastContactYear) || 0)),
            lastContactDay: Math.max(0, Math.floor(Number(saved.lastContactDay) || 0)),
            memory: Array.isArray(saved.memory) ? saved.memory.slice(0, 8) : [],
        };
    });
    model.scars = (snapshot.scars || []).slice(0, MAX_SCARS).map(scar => ({
        x: clamp(Math.floor(Number(scar.x) || 0), 0, worldSize().w - 1),
        y: clamp(Math.floor(Number(scar.y) || 0), 0, worldSize().h - 1),
        kind: String(scar.kind || "trail"),
        label: String(scar.label || "A mark of the tide.").slice(0, 160),
        intensity: clamp(Number(scar.intensity), 0.05, 1),
        age: Math.max(0, Math.floor(Number(scar.age) || 0)),
        year: Math.max(1, Math.floor(Number(scar.year) || 1)),
        ...(scar.tribeId ? { tribeId: String(scar.tribeId) } : {}),
    }));
    model.history = (snapshot.history || []).slice(0, MAX_HISTORY);
    const savedStats = snapshot.stats && typeof snapshot.stats === "object" ? snapshot.stats : {};
    model.stats = Object.fromEntries(Object.keys(model.stats).map(key => [
        key,
        clamp(Math.floor(Number(savedStats[key]) || 0), 0, 1000000),
    ]));
    model.pressure = clamp(Number(snapshot.pressure) || computePressure(model), 0.1, 1);
    model.lastSpawnYear = Math.max(0, Math.floor(Number(snapshot.lastSpawnYear) || 0));
    model.seeded = snapshot.seeded === true;
    state.goblinTide = model;
    return model.waves.length;
}

function actionState(model, wave, tribe) {
    const food = Number(state.resources?.food) || 0;
    const gold = Number(state.resources?.gold) || 0;
    const power = militaryPower();
    return {
        tribute: { available: wave.tributeDays <= 0 && food >= GOBLIN_ACTION_COSTS.tribute.food && gold >= GOBLIN_ACTION_COSTS.tribute.gold, cost: GOBLIN_ACTION_COSTS.tribute },
        guide: { available: gold >= GOBLIN_ACTION_COSTS.guide.gold, cost: GOBLIN_ACTION_COSTS.guide },
        drive: { available: food >= GOBLIN_ACTION_COSTS.drive.food && power > 0, cost: GOBLIN_ACTION_COSTS.drive, power, difficulty: Math.max(1, wave.warriors * 4 + wave.fear * 0.4) },
        barter: { available: tribe.regard >= 20 && food >= GOBLIN_ACTION_COSTS.barter.food, cost: GOBLIN_ACTION_COSTS.barter, regard: tribe.regard },
    };
}

export function goblinTideSnapshot() {
    const model = state.goblinTide;
    if (!model || model.version !== VERSION) {
        return {
            active: false, waves: [], tribes: [], scars: [], history: [], stats: null,
            pressure: 0, totalPopulation: 0, nearestDistance: null, threat: 0,
            audio: { intensity: 0, drums: false, stage: null, waveName: null, distance: null },
        };
    }
    const waves = model.waves
        .filter(wave => wave && wave.stage !== "broken")
        .map(wave => {
            const tribe = tribeState(model, wave.tribeId);
            return {
                id: wave.id,
                name: wave.name,
                tribeId: wave.tribeId,
                tribeName: goblinTribe(wave.tribeId).name,
                colour: goblinTribe(wave.tribeId).colour,
                accent: goblinTribe(wave.tribeId).accent,
                stage: wave.stage,
                stageLabel: goblinStageLabel(wave.stage),
                x: round1(wave.x),
                y: round1(wave.y),
                population: Math.round(wave.population),
                warriors: Math.round(wave.warriors),
                scouts: Math.round(wave.scouts),
                young: Math.round(wave.young),
                hunger: Math.round(wave.hunger),
                fear: Math.round(wave.fear),
                cohesion: Math.round(wave.cohesion),
                morale: Math.round(wave.morale),
                fatigue: Math.round(wave.fatigue),
                routeProgress: Math.round(wave.routeProgress * 100),
                routeLength: wave.route.length,
                routeIndex: wave.routeIndex,
                lootFood: Math.round(wave.lootFood),
                lootGold: Math.round(wave.lootGold),
                raids: wave.raids,
                foraged: wave.foraged,
                born: wave.born,
                died: wave.died,
                guided: wave.guided,
                tributeDays: wave.tributeDays,
                lastEvent: wave.lastEvent,
                memory: (wave.memory || []).slice(0, 4),
                distance: distanceToRealm(wave),
                threat: waveThreat(wave),
                actions: actionState(model, wave, tribe),
            };
        })
        .sort((a, b) => b.threat - a.threat);
    const tribes = model.tribes.map(row => {
        const tribe = goblinTribe(row.id);
        return {
            ...row,
            name: tribe.name,
            epithet: tribe.epithet,
            colour: tribe.colour,
            accent: tribe.accent,
            temperament: tribe.temperament,
            temperamentNote: tribe.temperamentNote,
            gift: tribe.gift,
            demand: tribe.demand,
            taboo: tribe.taboo,
            craft: tribe.craft,
            memory: (row.memory || []).slice(0, 3),
            activeWaves: waves.filter(wave => wave.tribeId === row.id).length,
        };
    });
    const totalPopulation = waves.reduce((sum, wave) => sum + wave.population, 0);
    const nearestDistance = waves.length ? Math.min(...waves.map(wave => wave.distance)) : null;
    return {
        active: waves.length > 0,
        waves,
        tribes,
        scars: (model.scars || []).slice(0, 8),
        history: (model.history || []).slice(0, 10),
        stats: { ...model.stats },
        pressure: Math.round(model.pressure * 100),
        totalPopulation,
        nearestDistance,
        threat: waves.length ? Math.max(...waves.map(wave => wave.threat)) : 0,
        lastSpawnYear: model.lastSpawnYear,
        audio: goblinTideAudioScene(),
    };
}

export function goblinTideAudioScene() {
    const model = state.goblinTide;
    if (!model || !model.waves?.length) {
        return { intensity: 0, drums: false, stage: null, waveName: null, distance: null, tribeId: null };
    }
    let nearest = null;
    let best = Infinity;
    const canvas = state.canvas;
    const zoom = Number(state.zoom) || 1;
    const camera = state.camera || { x: 0, y: 0 };
    const centerX = canvas && zoom > 0 ? (camera.x + canvas.width / 2) / (CELL * zoom) : 0;
    const centerY = canvas && zoom > 0 ? (camera.y + canvas.height / 2) / (CELL * zoom) : 0;
    for (const wave of model.waves) {
        const distance = Math.hypot((Number(wave.x) || 0) - centerX, (Number(wave.y) || 0) - centerY);
        if (distance < best) {
            best = distance;
            nearest = wave;
        }
    }
    if (!nearest) return { intensity: 0, drums: false, stage: null, waveName: null, distance: null, tribeId: null };
    const proximity = clamp(1 - best / 30, 0, 1);
    const size = clamp((Number(nearest.population) || 0) / 220, 0.15, 1.2);
    const intensity = round2(clamp(proximity * (0.42 + size * 0.58), 0, 1));
    return {
        intensity,
        drums: intensity > 0.22,
        stage: nearest.stage,
        waveName: nearest.name,
        distance: Math.round(best),
        tribeId: nearest.tribeId,
    };
}

export function goblinTideCueText(scene = goblinTideAudioScene()) {
    if (!scene?.waveName) return "The road is quiet.";
    const index = hash32(tideSeed(), scene.distance || 0, Math.floor((Number(state.tick) || 0) / 12), 0x435545) % GOBLIN_EVENT_TEXT.length;
    return scene.waveName + " · " + GOBLIN_EVENT_TEXT[index];
}

export const GOBLIN_TIDE_LIMITS = Object.freeze({
    maxWaves: MAX_WAVES,
    maxWaypoints: MAX_WAYPOINTS,
    maxTrail: MAX_TRAIL,
    maxScars: MAX_SCARS,
    maxHistory: MAX_HISTORY,
    maxPopulation: MAX_POPULATION,
    updatesPerDay: MAX_WAVE_UPDATES_PER_DAY,
    tribes: GOBLIN_TRIBES.length,
});
