// Deterministic woodland fauna simulation.
//
// The first forest pass drew one habitat-appropriate animal per tile. That is
// useful decoration, but it cannot starve, breed, move or respond to hunting.
// This module keeps a bounded set of real herds. Each herd has a home tile, a
// population, a carrying capacity and a seasonal migration step. All choices
// use stable hashes of the world seed and herd id, so the same realm and the
// same number of elapsed days always produce the same wildlife.
//
// Ants, bark beetles and deadwood beetles are also real, saved colonies. They
// use the same bounded home-tile model as the herds, grow or decline from local
// stand density, drought and monoculture, and feed bark-beetle pressure back
// into the existing disturbance succession. Butterflies and bees remain cheap
// habitat markers; the simulation does not turn every insect into a solver.

import { state } from "../core/state.js";
import { WORLD_W, WORLD_H } from "../core/config.js";
import { forestStandAt, FOREST_FAUNA } from "../world/forest-ecology.js";
import { forestFaunaQuickSignalsFor } from "../world/forest-fauna-ecology.js";
import { getForestHabitatAt } from "./resource-geography.js";
import { getHeightAt, getMoistureAt, getTemperatureAt } from "../world/world.js";
import { seasonalState } from "../world/season.js";
import { getHazardPastureCapacityFactor } from "./hazard-modifiers.js";
import { sacredGroveTileAt } from "../world/sacred-groves.js";

const VERSION = 1;
const MAX_HERDS = 240;
// A single day must not resolve every due or crowded herd in one frame. The
// budget is spread over the following days; the eighth-day refresh still
// reaches every herd and the long-run audit verifies the bounded outcome.
const MAX_HERD_RESOLVES_PER_DAY = 32;
const HERD_REFRESH_DAYS = 8;
// Camouflaged jungle species are harder to take in one visit. This is a
// hunting-pressure rule, not a second population model: the herd still breeds,
// moves and can be hunted, but a single shot yields fewer animals.
const CAMOUFLAGED_SPECIES = new Set([
    "jaguar", "ocelot", "bushmaster", "anaconda", "iguana", "vine-snake",
    "tarantula", "poison-dart-frog", "leaf-mimic-frog",
]);
// These guild lists are read thousands of times during a wetland migration
// wave. Sets keep the membership test allocation-free on the daily path.
const DEER_GUILD = new Set(["deer", "roe-deer", "moose", "reindeer"]);
const BIRD_GUILD = new Set(["owl", "woodpecker", "raptor"]);
const PARASITE_BIRD_GUILD = new Set(["owl", "woodpecker", "songbird", "crossbill", "capercaillie"]);
const HARE_GUILD = new Set(["deer", "roe-deer", "hare"]);
const TROPICAL_CANOPY_GUILD = new Set(["howler-monkey", "spider-monkey", "toucan", "macaw"]);
const TROPICAL_GAME_GUILD = new Set(["tapir", "agouti", "paca"]);
const MAX_INSECTS = 480;
const INSECT_UPDATE_BATCHES = 16;
// Small woods still step every colony daily. Only the largest wetland insect
// sets are spread over sixteen days (thirty colonies per day at the cap); this
// keeps existing forest behaviour exact.
const INSECT_DAILY_LIMIT = 240;
const MAX_DAY_STEP = 30;
const DAYS_PER_YEAR = 400;

const SIMULATED_SPECIES = Object.freeze({
    // Periods are seasonal movement intervals, not animation frames. With the
    // old 6–14 day cadence every herd was constantly roaming, which produced
    // thousands of migrations per year and stacked several herds on one tile.
    deer: { base: 18, reproduction: 0.085, mortality: 0.032, mobility: 2, period: 80 },
    "roe-deer": { base: 10, reproduction: 0.11, mortality: 0.038, mobility: 2, period: 70 },
    boar: { base: 9, reproduction: 0.09, mortality: 0.04, mobility: 2, period: 90 },
    fox: { base: 4, reproduction: 0.085, mortality: 0.052, mobility: 3, period: 65, winterReproduction: 0.9 },
    hare: { base: 8, reproduction: 0.14, mortality: 0.075, mobility: 2, period: 55 },
    squirrel: { base: 10, reproduction: 0.1, mortality: 0.04, mobility: 1, period: 75 },
    owl: { base: 3, reproduction: 0.06, mortality: 0.035, mobility: 2, period: 95, winterReproduction: 0.9 },
    woodpecker: { base: 4, reproduction: 0.065, mortality: 0.03, mobility: 2, period: 85, winterReproduction: 0.9 },
    // Conifer specialists and the predators that depend on the herbivore base.
    // These are real herds: they breed, move, can be hunted and are saved. A
    // wolf without local prey loses condition instead of being a decorative
    // habitat marker.
    crossbill: { base: 6, reproduction: 0.1, mortality: 0.05, mobility: 3, period: 55, winterReproduction: 0.95 },
    capercaillie: { base: 3, reproduction: 0.06, mortality: 0.045, mobility: 1, period: 90 },
    mouse: { base: 12, reproduction: 0.18, mortality: 0.095, mobility: 1, period: 35 },
    songbird: { base: 9, reproduction: 0.13, mortality: 0.07, mobility: 3, period: 45 },
    wolf: { base: 2.2, reproduction: 0.05, mortality: 0.045, mobility: 4, period: 60, predator: true, prey: ["deer", "roe-deer"] },
    lynx: { base: 1.8, reproduction: 0.05, mortality: 0.04, mobility: 4, period: 65, predator: true, prey: ["roe-deer", "hare", "squirrel"] },
    // 1.2.23.1.091–120. Regional deer, the rare apex predator and the two
    // water-bound guilds are real herds: they breed, move, can be hunted and
    // are saved. Beaver and otter capacity is driven by the shared fauna
    // ecology record, not by a second wetlands model.
    moose: { base: 3.4, reproduction: 0.055, mortality: 0.03, mobility: 2, period: 85 },
    reindeer: { base: 6, reproduction: 0.07, mortality: 0.045, mobility: 3, period: 70 },
    bear: { base: 1.1, reproduction: 0.03, mortality: 0.025, mobility: 4, period: 95, predator: true, prey: ["deer", "roe-deer", "boar", "moose", "reindeer"] },
    beaver: { base: 2.2, reproduction: 0.06, mortality: 0.035, mobility: 1, period: 120 },
    otter: { base: 1.6, reproduction: 0.05, mortality: 0.035, mobility: 2, period: 70 },
    // Tropical rainforest (1.2.4.37–43). These are simulated populations like
    // the temperate herds: they breed, move, use habitat and can be hunted.
    "howler-monkey": { base: 7, reproduction: 0.075, mortality: 0.045, mobility: 2, period: 70 },
    "spider-monkey": { base: 6, reproduction: 0.07, mortality: 0.05, mobility: 3, period: 62 },
    tapir: { base: 3.2, reproduction: 0.05, mortality: 0.03, mobility: 2, period: 85 },
    agouti: { base: 10, reproduction: 0.13, mortality: 0.075, mobility: 1, period: 48 },
    paca: { base: 7, reproduction: 0.1, mortality: 0.06, mobility: 1, period: 55 },
    toucan: { base: 5, reproduction: 0.09, mortality: 0.055, mobility: 2, period: 50 },
    macaw: { base: 4, reproduction: 0.07, mortality: 0.05, mobility: 3, period: 58 },
    jaguar: { base: 1.2, reproduction: 0.035, mortality: 0.035, mobility: 4, period: 78, predator: true, prey: ["tapir", "agouti", "paca", "capybara"] },
    ocelot: { base: 1.8, reproduction: 0.045, mortality: 0.04, mobility: 3, period: 66, predator: true, prey: ["agouti", "paca"] },
});

export const SIMULATED_FAUNA_IDS = Object.freeze(Object.keys(SIMULATED_SPECIES));

// 117 — host binding. A tick load on deer must not become an identical tax on
// every bird and fish. The factors are ecological exposure, not a second health
// model; the density brake is applied separately below.
const PARASITE_HOST_FACTORS = Object.freeze({
    deer: 1, "roe-deer": 1, moose: 1, reindeer: 1, boar: 0.72, fox: 0.55,
    wolf: 0.38, bear: 0.3, lynx: 0.32, hare: 0.42, squirrel: 0.22, mouse: 0.2,
    owl: 0.16, woodpecker: 0.14, songbird: 0.18, crossbill: 0.14, capercaillie: 0.2,
    beaver: 0.18, otter: 0.16, "howler-monkey": 0.2, "spider-monkey": 0.2,
    tapir: 0.3, agouti: 0.2, paca: 0.2, toucan: 0.14, macaw: 0.14,
    jaguar: 0.3, ocelot: 0.3,
});

// 119 — which real saved guild follows which deterministic cycle. The cycle
// supplies a bounded swing; local prey and predator pressure supply the damped
// coupling, so the swing cannot run away on its own.
const CYCLE_GUILD = Object.freeze({
    hare: "hare", lynx: "lynx", mouse: "vole", owl: "owl", fox: "vole",
    squirrel: "mast", deer: "mast", "roe-deer": "mast", moose: "mast",
    reindeer: "mast", boar: "mast", bear: "mast", crossbill: "mast",
    capercaillie: "mast", songbird: "mast", woodpecker: "mast", wolf: "hare",
});
const PREDATOR_SPECIES = Object.freeze(new Set(["wolf", "lynx", "bear", "jaguar", "ocelot"]));

// Insect populations use the same tile/home model as herds, but their capacity
// and stress terms come from the stand. Ants need a litter-rich, shady floor and
// suffer from drought and pure stands. Bark beetles need conifer hosts and do
// better in drought-stressed or monoculture stands. Deadwood beetles follow
// coarse woody debris. Populations are densities, not counts of individual
// insects, so a value of 1 means a fully occupied local habitat.
const SIMULATED_INSECTS = Object.freeze({
    ant: Object.freeze({
        label: "Wood ant", group: "insect",
        basePopulation: 0.55, reproduction: 0.19, mortality: 0.045, capacity: 2.6,
    }),
    "bark-beetle": Object.freeze({
        label: "Bark beetle", group: "insect",
        basePopulation: 0.24, reproduction: 0.23, mortality: 0.06, capacity: 2.2,
    }),
    beetle: Object.freeze({
        label: "Stag beetle", group: "insect",
        basePopulation: 0.14, reproduction: 0.11, mortality: 0.04, capacity: 1.25,
    }),
});

export const SIMULATED_INSECT_IDS = Object.freeze(Object.keys(SIMULATED_INSECTS));

function clamp(value, min, max) {
    return Math.max(min, Math.min(max, value));
}

function number(value, fallback = 0) {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : fallback;
}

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

function worldWidth() {
    return Math.max(1, Math.floor(number(state.worldW, WORLD_W) || WORLD_W));
}

function worldHeight() {
    return Math.max(1, Math.floor(number(state.worldH, WORLD_H) || WORLD_H));
}

function seasonFor(day) {
    return ["spring", "summer", "autumn", "winter"][seasonalState(day).season] || "spring";
}

function herdHash(herd) {
    return hash32(state.forestFauna?.seed || state.worldSeed, herd.x, herd.y, 0x48455244);
}

function nodeAt(x, y) {
    try {
        return getForestHabitatAt(x, y);
    } catch {
        return null;
    }
}

function standAt(x, y, node = null) {
    const h = node ? Math.max(0, Math.min(1, Number(node.forestStock) / Math.max(1, Number(node.forestCapacity)))) : 1;
    try {
        // getResourceNodeAt already built this tile's stand from the same map
        // pixel and succession record. Reuse it when the ecology seed matches;
        // otherwise fall back to a fresh deterministic calculation.
        if (node?.forestStand && Number(node.forestStandSeed) === Number(state.forestFauna?.seed || state.worldSeed)) {
            return node.forestStand;
        }
        return forestStandAt(x + 0.5, y + 0.5, {
            seed: state.forestFauna?.seed || state.worldSeed,
            moisture: getMoistureAt(x + 0.5, y + 0.5),
            temperature: getTemperatureAt(x + 0.5, y + 0.5),
            height: getHeightAt(x + 0.5, y + 0.5),
            climate: state.worldOptions?.climate || "temperate",
            forests: state.worldOptions?.forests ?? 52,
            stockRatio: h,
            rockLine: 0.92,
            succession: node?.forestSuccession || null,
            drainage: node?.forestDrainage || 0,
        });
    } catch {
        return null;
    }
}

function speciesMeta(id) {
    return FOREST_FAUNA[id] || { label: id, group: "small", note: "moving through the wood" };
}

function insectMeta(id) {
    const spec = SIMULATED_INSECTS[id];
    const fauna = FOREST_FAUNA[id] || {};
    return spec ? { ...spec, ...fauna, id } : null;
}

// The habitat response is pure. Keeping it separate makes the drought and
// monoculture tests exercise the same rule the daily update uses, rather than
// a test-only approximation.
export function forestInsectHabitat(stand = {}, species) {
    const spec = SIMULATED_INSECTS[species];
    if (!spec) return null;
    const density = clamp(number(stand?.density, 0.55), 0, 1);
    const litter = clamp(number(stand?.ground?.litter, 0.3), 0, 1);
    const deadwood = clamp(number(stand?.ground?.deadwood ?? stand?.ground?.logs, 0), 0, 1);
    const conifer = clamp(number(stand?.coniferShare, 0), 0, 1);
    const wetness = clamp(number(stand?.wetness, 0.55), 0, 1);
    const monoculture = clamp(number(stand?.monoculture, 0), 0, 1);
    const drought = stand?.disturbance === "drought-stressed" ? 1
        : wetness < 0.46 && Number(stand?.fireRisk) > 0.46 ? 0.65 : 0;
    // Detailed deadwood fractions and soil structure are the actual insect
    // habitat. Standing deadwood feeds bark beetles, fallen wood and stumps
    // feed the stag beetle, and a deep mull litter with a working mycorrhiza
    // network supports ants. The neutral values leave a synthetic stand at the
    // historical capacity.
    const structure = stand?.dynamics?.structure || stand?.structure || {};
    const deadwoodProfile = structure.deadwoodProfile || {};
    const litterProfile = structure.litterProfile || {};
    const fallen = clamp(number(deadwoodProfile.fallen, deadwood), 0, 1);
    const standing = clamp(number(deadwoodProfile.standing, deadwood), 0, 1);
    const stumps = clamp(number(deadwoodProfile.stumps, 0), 0, 1);
    const cavity = clamp(number(deadwoodProfile.cavityTreesPerHa, 0) / 20, 0, 1);
    const litterDepth = clamp(number(litterProfile.depthCm, 0) / 10, 0, 1);
    const cToN = litterProfile.cToN === undefined ? 18 : number(litterProfile.cToN, 18);
    const litterAcidity = clamp((cToN - 18) / 30, 0, 1);
    const mycorrhiza = clamp(number(stand?.dynamics?.soil?.mycorrhiza, 0), 0, 1);
    const diseaseResistance = clamp(number(stand?.dynamics?.health?.diseaseResistance, 0), 0, 1);
    let capacity;
    if (species === "ant") {
        capacity = spec.capacity * (0.28 + density * 0.52 + litter * 0.5 + wetness * 0.12)
            * (1 - drought * 0.62) * (1 - monoculture * 0.46)
            * (1 + litterDepth * 0.08 + mycorrhiza * 0.05 - litterAcidity * 0.06);
    } else if (species === "bark-beetle") {
        capacity = spec.capacity * (0.16 + conifer * 0.82 + density * 0.24 + deadwood * 0.18)
            * (1 + drought * 0.5) * (1 + monoculture * 0.34)
            * (1 + standing * 0.10 + fallen * 0.05)
            * (1 - diseaseResistance * 0.20);
    } else {
        capacity = spec.capacity * (0.2 + deadwood * 0.74 + litter * 0.25 + density * 0.2)
            * (1 - drought * 0.22)
            * (1 + fallen * 0.16 + stumps * 0.10 + cavity * 0.06 + mycorrhiza * 0.04);
    }
    return {
        species, capacity: Math.max(0.15, Math.round(capacity * 1000) / 1000),
        droughtStress: species === "ant" ? drought : 0,
        monocultureStress: species === "ant" ? monoculture : 0,
        drought, monoculture, conifer, litter, deadwood, density,
    };
}

// A positive result is population growth per simulation day. Drought and a
// pure stand raise mortality for ants and lower their effective capacity; bark
// beetles instead benefit through their habitat calculation above.
export function forestInsectGrowth({
    population, capacity, reproduction, mortality,
    droughtStress = 0, monocultureStress = 0,
} = {}) {
    const current = Math.max(0, number(population));
    const cap = Math.max(0.15, number(capacity, 1));
    const crowding = current / cap;
    const gain = Math.max(0, number(reproduction)) * current * Math.max(-0.2, 1 - crowding);
    const stress = clamp(number(droughtStress), 0, 1) * 0.14
        + clamp(number(monocultureStress), 0, 1) * 0.08;
    const loss = Math.max(0, number(mortality)) * current * (1 + stress * 1.5)
        + current * stress * 0.25;
    return gain - loss;
}

function initialInsect(species, x, y, stand, seed) {
    const spec = SIMULATED_INSECTS[species];
    const habitat = forestInsectHabitat(stand, species);
    if (!spec || !habitat) return null;
    const roll = unit(seed, x, y, 0x494e5345);
    const population = Math.max(0.08,
        Math.round(spec.basePopulation * (0.62 + roll * 0.7) * 10) / 10);
    return {
        id: "i" + x.toString(36) + "-" + y.toString(36) + "-" + species,
        species, x, y,
        population: Math.min(population, habitat.capacity * 0.78),
        capacity: Math.round(habitat.capacity * 10) / 10,
        density: Math.round((population / habitat.capacity) * 1000) / 1000,
        droughtStress: habitat.droughtStress,
        monocultureStress: habitat.monocultureStress,
        trend: "stable",
    };
}

function buildInsectIndex(colonies = []) {
    const index = new Map();
    for (const colony of colonies) {
        const key = colony.x + ":" + colony.y;
        if (!index.has(key)) index.set(key, []);
        index.get(key).push(colony);
    }
    return index;
}

function buildInsects(seed = state.worldSeed) {
    const width = worldWidth();
    const height = worldHeight();
    const step = Math.max(4, Math.floor(Math.sqrt((width * height) / MAX_HERDS)));
    const colonies = [];
    for (let y = Math.floor(step / 2); y < height && colonies.length < MAX_INSECTS; y += step) {
        for (let x = Math.floor(step / 2); x < width && colonies.length < MAX_INSECTS; x += step) {
            const node = nodeAt(x, y);
            if (!node?.forestCapacity) continue;
            const stand = standAt(x, y, node);
            if (!stand?.forest) continue;
            const species = new Set();
            if ((stand.fauna || []).includes("ant") || number(stand.ground?.litter) > 0.4) species.add("ant");
            if (number(stand.coniferShare) > 0.22 || (stand.fauna || []).includes("bark-beetle")) species.add("bark-beetle");
            if (number(stand.ground?.deadwood ?? stand.ground?.logs) > 0.2 || (stand.fauna || []).includes("beetle")) species.add("beetle");
            for (const id of species) {
                if (colonies.length >= MAX_INSECTS) break;
                const colony = initialInsect(id, x, y, stand, seed);
                if (colony) colonies.push(colony);
            }
        }
    }
    return colonies;
}

function ensureInsectCollection(model) {
    if (!Array.isArray(model.insects)) model.insects = buildInsects(model.seed);
    if (!(model.insectIndex instanceof Map)) model.insectIndex = buildInsectIndex(model.insects);
    return model.insects;
}

// The detailed ecology record is pure and deterministic. Cache it per stand
// object for one calendar day: a herd resolution or migration scan reads the
// same record instead of rebuilding thirty guilds for every candidate.
// A weak map still grows one table entry and one value per visited stand. A
// migration wave visits thousands of temporary stand records, so the table
// itself became garbage that only a major collection could clear, and that
// collection landed in the measured pan. A small bounded strong cache keeps the
// hot home stands and lets every other temporary stand die young.
const FAUNA_CACHE_LIMIT = 256;
let ECOLOGY_CACHE = new Map();
function ecologyFor(stand, day) {
    if (!stand?.forest) return null;
    if (stand.faunaEcology?.signals) return stand.faunaEcology.signals;
    const key = ((Math.floor(number(day)) % DAYS_PER_YEAR) + DAYS_PER_YEAR) % DAYS_PER_YEAR;
    const cached = ECOLOGY_CACHE.get(stand);
    if (cached && cached.day === key) return cached.value;
    // A bounded signal projection, not the thirty-guild record: this runs
    // inside daily herd resolution and must stay cheap.
    const value = forestFaunaQuickSignalsFor(stand, { day: key });
    if (ECOLOGY_CACHE.size >= FAUNA_CACHE_LIMIT && !ECOLOGY_CACHE.has(stand)) {
        ECOLOGY_CACHE.delete(ECOLOGY_CACHE.keys().next().value);
    }
    ECOLOGY_CACHE.set(stand, { day: key, value });
    return value;
}

function carrionAt(model, x, y) {
    const value = model?.carrion instanceof Map ? model.carrion.get(x + ":" + y) : 0;
    return clamp(number(value), 0, 12);
}

function addCarrion(model, x, y, amount) {
    const value = Math.max(0, number(amount));
    if (!model || value <= 0) return 0;
    if (!(model.carrion instanceof Map)) model.carrion = new Map();
    const key = x + ":" + y;
    const next = clamp(carrionAt(model, x, y) + value, 0, 12);
    model.carrion.set(key, Math.round(next * 1000) / 1000);
    return next;
}

// The four process points share one bounded record. It is derived from the
// existing quick ecology projection and the existing saved herd fields, so a
// reload needs no new save field: carrion is short-lived state rebuilt from
// recent hunting/death events, while condition and corridor are pure reads.
export function forestProcessFactorsFor({
    herd = {}, stand = null, day = state.dayOfYear, ecology = null,
    carrion = 0, predatorPressure = 0, preyBiomass = 0,
} = {}) {
    const signals = ecology || ecologyFor(stand, day) || {};
    const species = String(herd.species || "");
    const hostFactor = number(PARASITE_HOST_FACTORS[species], 0.18);
    let parasiteBase;
    if (DEER_GUILD.has(species)) {
        parasiteBase = signals.parasiteDeer ?? signals.parasiteLoad ?? 0;
    } else if (species === "boar") {
        parasiteBase = signals.parasiteBoar ?? number(signals.parasiteLoad) * 0.72;
    } else if (species === "fox") {
        parasiteBase = signals.parasiteFox ?? number(signals.parasiteLoad) * 0.55;
    } else if (PARASITE_BIRD_GUILD.has(species)) {
        parasiteBase = signals.parasiteSongbird ?? number(signals.parasiteLoad) * hostFactor;
    } else {
        parasiteBase = number(signals.parasiteLoad) * hostFactor;
    }
    parasiteBase = clamp(parasiteBase, 0, 1);
    const capacity = Math.max(1, number(herd.capacity, 1));
    const crowding = Math.max(0, number(herd.population, 0)) / capacity;
    // Below 45% fill the herd is not concentrated enough for a meaningful
    // parasite brake. Above it the brake rises linearly to its full value.
    const densityBrake = clamp((crowding - 0.45) / 0.55, 0, 1);
    const load = clamp(parasiteBase * densityBrake, 0, 1);
    const scavenging = clamp(number(signals.scavenging), 0, 1);
    const scavengerRelief = clamp(number(carrion) * scavenging * 0.075, 0, 0.35);
    const effectiveLoad = clamp(load * (1 - scavengerRelief), 0, 1);

    const guild = CYCLE_GUILD[species] || "mast";
    const cycleValue = guild === "hare" ? number(signals.cycleHare, 0.5)
        : guild === "lynx" ? number(signals.cycleLynx, 0.5)
            : guild === "vole" ? number(signals.cycleVole, 0.5)
                : guild === "owl" ? number(signals.cycleOwl, 0.5)
                    : number(signals.cycleMast, 0.5);
    // The swing is centred a little below replacement so the new coupling
    // settles into a damped band instead of ratcheting the whole metapopulation
    // upward. Amplitude remains ±6%, which is enough to read in a 25-year run.
    let cycleFactor = 0.92 + clamp(cycleValue, 0, 1) * 0.12;
    if (PREDATOR_SPECIES.has(species)) {
        // Predator capacity follows local prey; an empty range lowers it, a
        // full prey base restores it. An overshoot above the range's support
        // level is capped and then eased back, so a prey spike cannot turn into
        // an unbounded predator boom.
        const preyLoad = clamp(number(preyBiomass) / 24, 0, 2);
        const preyCoupling = preyLoad <= 1
            ? 0.9 + preyLoad * 0.1
            : 1 - Math.min(0.06, (preyLoad - 1) * 0.06);
        cycleFactor *= preyCoupling;
    } else {
        // Reciprocal coupling: predator pressure lowers prey capacity a little,
        // while density-dependent growth remains the dominant damping term.
        cycleFactor *= 1 - clamp(number(predatorPressure), 0, 1) * 0.05;
    }
    return {
        parasiteBase: Math.round(parasiteBase * 1000) / 1000,
        densityBrake: Math.round(densityBrake * 1000) / 1000,
        parasiteLoad: Math.round(effectiveLoad * 1000) / 1000,
        scavengerRelief: Math.round(scavengerRelief * 1000) / 1000,
        parasiteBrake: Math.round(effectiveLoad * 0.26 * 1000) / 1000,
        meatQualityFactor: Math.round((1 - effectiveLoad * 0.3) * 1000) / 1000,
        cycleFactor: Math.round(clamp(cycleFactor, 0.86, 1.06) * 1000) / 1000,
        corridorQuality: Math.round(clamp(number(signals.corridor), 0, 1) * 1000) / 1000,
    };
}

// Pure for a stand/species/day except for the mutable day cache. A migration
// scan asks for the same neighbour score from several herds, so memoising it
// removes most of the repeated work without changing a single value.
let PREFERENCE_CACHE = new Map();
function preferenceScore(stand, species, day) {
    if (!stand) return 0.35;
    const keyDay = ((Math.floor(number(day)) % DAYS_PER_YEAR) + DAYS_PER_YEAR) % DAYS_PER_YEAR;
    let cached = PREFERENCE_CACHE.get(stand);
    if (!cached || cached.day !== keyDay) {
        if (PREFERENCE_CACHE.size >= FAUNA_CACHE_LIMIT && !PREFERENCE_CACHE.has(stand)) {
            PREFERENCE_CACHE.delete(PREFERENCE_CACHE.keys().next().value);
        }
        cached = { day: keyDay, scores: new Map() };
        PREFERENCE_CACHE.set(stand, cached);
    }
    const hit = cached.scores.get(species);
    if (hit !== undefined) return hit;
    const score = computePreferenceScore(stand, species, day);
    cached.scores.set(species, score);
    return score;
}

function computePreferenceScore(stand, species, day) {
    const season = seasonFor(day);
    let score = 0.32 + (stand?.density || 0.55) * 0.2
        + (stand?.canopy || 0.5) * 0.1 + (stand?.ground?.litter || 0.3) * 0.09
        + (stand?.understory?.fern || 0.2) * 0.08;
    // The detailed structure is the habitat the herd actually occupies. These
    // terms feed the same preference score that decides carrying capacity and
    // migration, so a deadwood-rich edge is not merely a prettier panel.
    const dynamics = stand.dynamics || null;
    const structure = dynamics?.structure || stand.structure || {};
    const working = dynamics?.working || null;
    const habitat = working?.habitat || {};
    const deadwoodProfile = structure.deadwoodProfile || {};
    const edgeProfile = structure.edgeProfile || {};
    const gapProfile = structure.gapProfile || {};
    const understoryProfile = structure.understoryProfile || {};
    const herbProfile = structure.herbProfile || {};
    const litterProfile = structure.litterProfile || {};
    score += (Number(habitat.score) || 0) * 0.10;
    const ecology = ecologyFor(stand, day);
    if (ecology) {
        const fauna = ecology;
        if (DEER_GUILD.has(species)) {
            score += fauna.deer * 0.12 - fauna.predation * 0.05;
        }
        if (species === "boar") score += fauna.boar * 0.12;
        if (species === "bear") score += fauna.bear * 0.20;
        if (species === "wolf") score += fauna.wolf * 0.18 + fauna.deer * 0.05;
        if (species === "lynx") score += fauna.lynx * 0.18 + fauna.rabbit * 0.04;
        if (species === "beaver") score += fauna.beaver * 0.20;
        if (species === "otter") score += fauna.fish * 0.18 + fauna.waterQuality * 0.10;
        if (BIRD_GUILD.has(species)) score += fauna.biodiversity * 0.05;
    }

    if (HARE_GUILD.has(species)) {
        score += stand.edge ? 0.18 : 0;
        score += stand.clearing > 0.25 ? 0.14 : 0;
        score += stand.ageClass === "young" ? 0.08 : 0;
        score += (Number(edgeProfile.mantleCover) || 0) * 0.06
            + (Number(gapProfile.regenerationShare) || 0) * 0.05
            + (Number(herbProfile.food) || 0) * 0.06;
    }
    if (species === "boar") {
        score += stand.ground?.mushrooms || 0;
        score += season === "autumn" ? 0.18 : 0;
        score += stand.ground?.litter || 0;
        score += (Number(working?.forage?.mast) || 0) * 0.12
            + (Number(deadwoodProfile.fallen) || 0) * 0.06;
    }
    if (species === "fox") {
        score += stand.edge ? 0.22 : 0;
        score += stand.disturbance === "diseased" ? 0.06 : 0;
        score += (Number(edgeProfile.mantleCover) || 0) * 0.05;
    }
    if (species === "squirrel") {
        score += stand.type === "beechwood" || stand.type === "oakwood" ? 0.16 : 0;
        score += stand.ageClass === "ancient" ? 0.1 : 0;
    }
    if (species === "owl" || species === "woodpecker") {
        score += stand.ageClass === "ancient" ? 0.22 : 0;
        score += stand.ground?.logs || 0;
        score += stand.disturbance === "diseased" ? 0.08 : 0;
        score += Math.min(0.12, (Number(deadwoodProfile.cavityTreesPerHa) || 0) / 100)
            + (Number(deadwoodProfile.standing) || 0) * 0.05;
    }
    if (species === "wolf" || species === "lynx") {
        score += Math.max(0, stand.coniferShare || 0) * 0.16;
        score += stand.ageClass === "ancient" ? 0.12 : 0;
        score += (stand.fauna || []).includes("deer") || (stand.fauna || []).includes("roe-deer") ? 0.14 : 0;
        score -= stand.edge ? 0.06 : 0;
    }
    if (species === "crossbill") {
        score += Math.max(0, stand.coniferShare || 0) * 0.24;
        score += (stand.goods || []).some(id => ["spruce-cones", "fir-cones", "pine-cones"].includes(id)) ? 0.1 : 0;
        score += (Number(working?.forage?.mast) || 0) * 0.05;
    }
    if (species === "capercaillie") {
        score += stand.ageClass === "ancient" ? 0.2 : 0.04;
        score += (stand.understory?.berry || 0) * 0.18;
        score += (Number(understoryProfile.shrub) || 0) * 0.05
            + (Number(herbProfile.food) || 0) * 0.04;
    }
    if (species === "mouse") {
        score += (stand.ground?.litter || 0) * 0.18 + (stand.ground?.logs || 0) * 0.12;
        score += Math.min(0.06, (Number(litterProfile.depthCm) || 0) / 120)
            + (Number(deadwoodProfile.fallen) || 0) * 0.05;
    }
    if (TROPICAL_CANOPY_GUILD.has(species)) {
        score += (stand.tropical?.features?.["1.2.4.12"] || 0) * 0.2;
        score += (stand.tropical?.features?.["1.2.4.7"] || 0) * 0.16;
        score += (stand.understory?.shrub || 0) * 0.08;
        score += (Number(structure.lianaCover) || 0) * 0.05
            + (Number(structure.epiphyteCover) || 0) * 0.04;
    }
    if (TROPICAL_GAME_GUILD.has(species)) {
        score += (stand.ground?.litter || 0) * 0.18;
        score += (stand.tropical?.features?.["1.2.4.45"] || 0) * 0.12;
        score += (stand.tropical?.water?.pools || 0) * 0.08;
    }
    if (species === "jaguar" || species === "ocelot") {
        score += (stand.tropical?.features?.["1.2.4.55"] || 0) * 0.15;
        score += (stand.fauna || []).filter(id => TROPICAL_GAME_GUILD.has(id)).length * 0.07;
    }
    if (species === "songbird") {
        score += stand.edge ? 0.14 : 0;
        score += (stand.ground?.flowers || 0) * 0.12 + (stand.clearing || 0) * 0.08;
    }
    if (season === "winter") score *= 0.82;
    if (season === "spring") score *= 1.04;
    return clamp(score, 0.08, 1);
}

// Exposed for the focused habitat test. The production path is
// carryingCapacity(), which calls the same preference score. This test hook
// deliberately bypasses the day memo: a caller inspecting a mutable stand must
// see that stand's current values, not the simulation's derived snapshot.
export function forestFaunaHabitatScore(stand, species, day = state.dayOfYear) {
    if (!stand) return 0.35;
    return computePreferenceScore(stand, species, day);
}

function carryingCapacity(herd, stand, node, day) {
    const spec = SIMULATED_SPECIES[herd.species];
    if (!spec) return 1;
    const stock = node?.forestCapacity ? Number(node.forestStock) / Number(node.forestCapacity) : 0.55;
    const season = seasonFor(day);
    const seasonal = season === "winter" ? 0.62 : season === "spring" ? 0.94 : season === "autumn" ? 1.06 : 1;
    const score = preferenceScore(stand, herd.species, day);
    // Drought, frost and lost pasture lower the browse the wood can carry. The
    // factor is exactly 1 when no hazard is active. Parasite load is part of the
    // same capacity, not a separate health bar: a crowded host loses range,
    // while scavenger cleanup of recent carcasses returns some of it.
    const process = forestProcessFactorsFor({
        herd, stand, day,
        carrion: carrionAt(state.forestFauna, herd.x, herd.y),
    });
    const capacity = spec.base * (0.52 + score * 0.88) * (0.72 + stock * 0.28) * seasonal
        * getHazardPastureCapacityFactor() * (1 - process.parasiteBrake);
    return Math.max(1, capacity);
}

function resolveHerd(herd, day) {
    const node = nodeAt(herd.x, herd.y);
    if (!node || !node.forestCapacity) return null;
    const stand = standAt(herd.x, herd.y, node);
    const capacity = carryingCapacity(herd, stand, node, day);
    return { node, stand, capacity };
}

function chooseSpecies(stand) {
    const candidates = (stand?.fauna || []).filter(id => SIMULATED_SPECIES[id]);
    if (!candidates.length) return stand?.edge ? "hare" : "squirrel";
    const roll = unit(state.forestFauna?.seed || state.worldSeed, stand.x * 17, stand.y * 19, 0x53504543);
    return candidates[Math.min(candidates.length - 1, Math.floor(roll * candidates.length))];
}

function initialHerd(tile) {
    const species = chooseSpecies(tile.stand);
    const spec = SIMULATED_SPECIES[species];
    const score = preferenceScore(tile.stand, species, Number(state.dayOfYear) || 0);
    const stock = tile.node.forestCapacity ? tile.node.forestStock / tile.node.forestCapacity : 0.55;
    const roll = unit(state.worldSeed, tile.x, tile.y, 0x48455244);
    const population = Math.max(2, Math.round(spec.base * (0.45 + score * 0.8) * (0.62 + roll * 0.55) * (0.72 + stock * 0.28) * 10) / 10);
    return {
        id: "h" + tile.x.toString(36) + "-" + tile.y.toString(36),
        species, x: tile.x, y: tile.y,
        population,
        capacity: Math.max(population, Math.round(carryingCapacity({ species, x: tile.x, y: tile.y }, tile.stand, tile.node, Number(state.dayOfYear) || 0) * 10) / 10),
        trend: "stable",
        // Hunting pressure is real offtake pressure, not a habitat proxy. It
        // rises when this herd loses animals and decays during quiet days.
        huntingPressure: 0,
        lastHuntedDay: 0,
        // A newly built wood starts settled. Give every herd a deterministic
        // phase inside its own migration period so a fresh wetland does not
        // make every deer, boar and bird due on the same calendar day. The
        // phase changes only when a fresh realm's herd is founded; saved herds
        // keep their lastMoved value exactly.
        lastMoved: ((Number(state.dayOfYear) || 0)
            - Math.floor(unit(Number(state.worldSeed) || 1, tile.x * 31, tile.y * 17, 0x4d494752)
                * Math.max(1, Math.floor(Number(spec.period) || 1)))
            + DAYS_PER_YEAR) % DAYS_PER_YEAR,
    };
}

function buildModel() {
    const width = worldWidth();
    const height = worldHeight();
    const seed = Number(state.worldSeed) >>> 0;
    if (!seed || !state.resourceGeography) return null;
    const step = Math.max(4, Math.floor(Math.sqrt((width * height) / MAX_HERDS)));
    const herds = [];
    for (let y = Math.floor(step / 2); y < height && herds.length < MAX_HERDS; y += step) {
        for (let x = Math.floor(step / 2); x < width && herds.length < MAX_HERDS; x += step) {
            const node = nodeAt(x, y);
            if (!node?.forestCapacity) continue;
            const stand = standAt(x, y, node);
            if (!stand?.forest) continue;
            const roll = unit(seed, x, y, 0x48455244);
            // Leave real gaps between herds; the result is a metapopulation,
            // not one herd on every forest tile.
            if (roll > 0.72) continue;
            herds.push(initialHerd({ x, y, node, stand }));
        }
    }
    const insects = buildInsects(seed);
    return {
        version: VERSION,
        seed,
        day: Number(state.dayOfYear) || 0,
        herds,
        insects,
        insectIndex: buildInsectIndex(insects),
        // Short-lived carcass pressure. It is deliberately not serialized:
        // recent carrion is rebuilt by the next hunt or natural-loss event and
        // must never become a new save schema field.
        carrion: new Map(),
        stats: {
            births: 0, deaths: 0, migrations: 0, splits: 0, hunts: 0,
            insectBirths: 0, insectDeaths: 0,
        },
        history: [],
    };
}

export function ensureForestFauna() {
    const existing = state.forestFauna;
    if (existing?.version === VERSION && Array.isArray(existing.herds)) {
        ensureInsectCollection(existing);
        if (!(existing.carrion instanceof Map)) existing.carrion = new Map();
        return existing;
    }
    const model = buildModel();
    if (model) state.forestFauna = model;
    return model;
}

// Initialise the herd model and its spatial pressure maps while the start
// screen still covers the realm. Both are pure derived state; the first
// visible simulation day no longer pays for generating them.
export function warmForestFaunaCaches() {
    const model = ensureForestFauna();
    if (model) buildFaunaPressureMaps(model);
    return Boolean(model);
}

export function resetForestFauna() {
    pendingFaunaDay = null;
    state.forestFauna = null;
    // Derived ecology and preference views are keyed by stand objects. A new
    // realm may reuse the same object identities, so drop them with the model.
    ECOLOGY_CACHE = new Map();
    PREFERENCE_CACHE = new Map();
}

function addHistory(model, entry) {
    model.history = Array.isArray(model.history) ? model.history : [];
    model.history.push(entry);
    if (model.history.length > 32) model.history.splice(0, model.history.length - 32);
}

function neighbourCandidates(herd, radius) {
    const candidates = [];
    const width = worldWidth(), height = worldHeight();
    for (let dy = -radius; dy <= radius; dy++) {
        for (let dx = -radius; dx <= radius; dx++) {
            if (!dx && !dy) continue;
            if (Math.abs(dx) + Math.abs(dy) > radius + 1) continue;
            const x = herd.x + dx;
            const y = herd.y + dy;
            if (x < 0 || y < 0 || x >= width || y >= height) continue;
            const node = nodeAt(x, y);
            if (!node?.forestCapacity) continue;
            const stand = standAt(x, y, node);
            if (!stand?.forest) continue;
            candidates.push({ x, y, node, stand });
        }
    }
    return candidates;
}

function daysSince(lastMoved, day) {
    return ((Number(day) || 0) - (Number(lastMoved) || 0) + DAYS_PER_YEAR) % DAYS_PER_YEAR;
}

function corridorQualityFor(stand, day) {
    const signals = ecologyFor(stand, day);
    return Math.round(clamp(number(signals?.corridor), 0, 1) * 1000) / 1000;
}

function maybeMigrate(model, herd, current, day, occupied) {
    const spec = SIMULATED_SPECIES[herd.species];
    if (!spec) return false;
    const lastMoved = Number(herd.lastMoved) || 0;
    // Compare in calendar days. A plain subtraction stops matching when the
    // 400-day calendar wraps, which used to freeze migration for most of the
    // following year.
    const due = daysSince(lastMoved, model.day) >= spec.period;
    const crowded = herd.population > current.capacity * 0.94;
    const season = seasonFor(model.day);
    if (!crowded && !due) return false;
    // Outside the two movement seasons only a genuinely crowded herd moves.
    // This keeps ordinary herds in their home wood and reserves roaming for
    // spring dispersal and autumn range shifts.
    if (!crowded && season !== "spring" && season !== "autumn") return false;
    const currentStand = current.stand || standAt(herd.x, herd.y);
    const currentCorridor = corridorQualityFor(currentStand, model.day);
    // A severely fragmented home range pins even a due herd unless it is truly
    // crowded. This is the difference between a corridor report and a corridor.
    if (!crowded && currentCorridor < 0.16) return false;
    // Corridor quality is read by both the reachability filter and the score.
    // Walk the same neighbour window as neighbourCandidates() in the same
    // order, but without temporary candidate arrays or spread copies: a
    // crowded wetland herd can inspect dozens of woods every day.
    const width = worldWidth(), height = worldHeight();
    const radius = spec.mobility;
    const currentScore = preferenceScore(currentStand, herd.species, model.day);
    let best = null;
    let bestCorridor = 0;
    // An empty wood may be better, but a herd must gain a meaningful amount of
    // habitat quality to leave. Without this margin the random tie-breaker made
    // almost every due herd move every season. Corridor quality is a real part
    // of the destination score, so a linked wood beats an isolated one at the
    // same habitat value.
    let bestScore = currentScore + (crowded ? 0.015 : 0.08);
    const herdHash = day + hash32(model.seed, herd.x, herd.y, 0x4d494752);
    const minCorridor = crowded ? 0.08 : 0.2;
    for (let dy = -radius; dy <= radius; dy++) {
        for (let dx = -radius; dx <= radius; dx++) {
            if (!dx && !dy) continue;
            if (Math.abs(dx) + Math.abs(dy) > radius + 1) continue;
            const x = herd.x + dx;
            const y = herd.y + dy;
            if (x < 0 || y < 0 || x >= width || y >= height) continue;
            if (occupied.get(x * PRESSURE_KEY_STRIDE + y)) continue;
            const node = nodeAt(x, y);
            if (!node?.forestCapacity) continue;
            const stand = standAt(x, y, node);
            if (!stand?.forest) continue;
            const corridor = corridorQualityFor(stand, model.day);
            if (corridor < minCorridor) continue;
            const score = preferenceScore(stand, herd.species, model.day)
                + corridor * 0.18
                + unit(model.seed, x + herd.x, y + herd.y, herdHash) * 0.02;
            if (score > bestScore) {
                best = { x, y };
                bestScore = score;
                bestCorridor = corridor;
            }
        }
    }
    if (!best) return false;
    // Corridor quality and crowding decide whether the move actually happens.
    // The roll is a stable hash, so a save reload repeats the same decision.
    const moveChance = clamp(0.16 + bestCorridor * 0.4 + (crowded ? 0.12 : 0), 0.15, 0.68);
    const gate = unit(model.seed, herd.x + best.x, herd.y + best.y,
        day + hash32(model.seed, herd.x, herd.y, 0x434f5252));
    if (gate > moveChance) return false;
    addHistory(model, {
        day: model.day, kind: "migration", species: herd.species,
        from: [herd.x, herd.y], to: [best.x, best.y],
        population: Math.round(herd.population * 10) / 10,
        corridor: bestCorridor,
    });
    herd.x = best.x;
    herd.y = best.y;
    herd.lastMoved = model.day;
    model.stats.migrations++;
    return true;
}

// The daily population step is pure so the over-hunting model can be tested
// without advancing a whole realm. `mortality` is the already season-adjusted
// rate; hunting pressure adds a loss proportional to the herd.
// The loss side is exported separately so the daily step can feed the actual
// carrion produced by natural mortality, predation and hunting back into the
// scavenger path. It is exactly the loss used by forestHerdGrowth().
export function forestHerdLoss({ population, mortality, huntingPressure = 0, predationPressure = 0 }) {
    const current = Math.max(0, number(population));
    // Hunting pressure has diminishing returns: the first hunters take the
    // easiest animals, while a whole village in the same wood cannot keep
    // removing the same share forever. Without this curve sustained heavy
    // pressure pushed small resident species below a viable fill even though
    // the forest still had habitat capacity.
    const pressure = Math.max(0, Number(huntingPressure) || 0);
    const effectiveHunting = pressure / (1 + pressure * 0.35);
    return Math.max(0, number(mortality)) * current
        + effectiveHunting * current * 0.025
        // Predation is a real loss term, but it must not double-count hunting
        // or turn a heavily hunted wood into an empty one. The bounded 0.008
        // coefficient keeps wolf/lynx pressure visible without collapsing the
        // herbivore base that feeds them.
        + clamp(number(predationPressure), 0, 1) * current * 0.008;
}

export function forestHerdGrowth({ population, capacity, reproduction, mortality, huntingPressure = 0, predationPressure = 0 }) {
    const current = Math.max(0, number(population));
    const crowding = current / Math.max(1, capacity);
    const gain = number(reproduction) * current * Math.max(-0.2, 1 - crowding);
    return gain - forestHerdLoss({ population: current, mortality, huntingPressure, predationPressure });
}

// Player hunting removes animals from one concrete herd. The returned quality
// is the condition of that herd at the moment of the shot, not a fixed loot
// tier. Pressure rises with the share removed and only decays over later days.
export function harvestForestGameAt(x, y, requested = 1) {
    // A sacred grove is a refuge for game as well as trees. Hunters can still
    // take animals on every neighbouring tile, but not inside the protected
    // island itself.
    if (sacredGroveTileAt(x, y)) return null;
    const model = ensureForestFauna();
    if (!model) return null;
    const tx = Math.floor(number(x, -1));
    const ty = Math.floor(number(y, -1));
    if (tx < 0 || ty < 0) return null;
    const herds = model.herds
        .filter(herd => herd.x === tx && herd.y === ty && herd.population >= 1)
        .sort((a, b) => b.population - a.population || String(a.id).localeCompare(String(b.id)));
    const herd = herds[0];
    if (!herd) return null;
    const before = Math.max(1, Number(herd.population) || 0);
    const camouflagePenalty = CAMOUFLAGED_SPECIES.has(herd.species) ? 1 : 0;
    const baseWanted = Math.max(0, Math.min(3, Math.floor(number(requested, 1))) - camouflagePenalty);
    // Stressed pasture does not merely lower tomorrow's carrying capacity; the
    // same hunting trip finds less to take today. Keep a successful hunt at one
    // animal and leave calm weather at exactly the old take.
    const pastureYield = Math.max(0.1, Math.min(1, Number(getHazardPastureCapacityFactor()) || 1));
    const wanted = baseWanted <= 0 ? 0 : Math.max(1, Math.round(baseWanted * pastureYield));
    const taken = Math.min(wanted, Math.max(0, Math.floor(before - 0.8)));
    if (taken <= 0) return null;
    const after = Math.round((before - taken) * 10) / 10;
    const share = taken / before;
    const node = nodeAt(tx, ty);
    const stand = node?.forestCapacity ? standAt(tx, ty, node) : null;
    const process = forestProcessFactorsFor({
        herd, stand, day: model.day,
        carrion: carrionAt(model, tx, ty),
    });
    herd.population = after;
    herd.huntingPressure = Math.min(2, Math.max(0, number(herd.huntingPressure)) + share * 2);
    herd.lastHuntedDay = model.day;
    herd.trend = "declining";
    model.stats.hunts = Math.max(0, Math.floor(number(model.stats.hunts))) + 1;
    // A parasitised animal is leaner even when the wood is full. The condition
    // is still driven by local fill, but the meat-quality factor is a real
    // penalty from the host-bound load, not a cosmetic label.
    const condition = (before / Math.max(1, Number(herd.capacity) || before))
        * process.meatQualityFactor;
    const quality = condition >= 0.72 && herd.huntingPressure < 0.85 ? "prime"
        : condition >= 0.4 ? "good" : "lean";
    // The kill leaves a carcass for the scavenger guild. This is the same
    // bounded short-lived map natural mortality feeds below.
    addCarrion(model, tx, ty, taken * 0.65);
    addHistory(model, {
        day: model.day, kind: "hunt", species: herd.species,
        at: [tx, ty], taken, populationBefore: before, populationAfter: after, quality,
        parasiteLoad: process.parasiteLoad,
    });
    return {
        ok: true, herdId: herd.id, species: herd.species, label: speciesMeta(herd.species).label,
        taken, populationBefore: before, populationAfter: after, quality,
        parasiteLoad: process.parasiteLoad, meatQualityFactor: process.meatQualityFactor,
    };
}

// A hazard-borne animal plague is a real, bounded loss from the same herds the
// player hunts and the forest model carries. It runs once per event (season or
// year), never per frame, and only touches the existing capped herd list.
// Returns the number of herds affected and the animals lost so the hazard
// ledger and the player-facing log can report the actual consequence.
export function damageHazardHerds(fraction = 0.1, key = "hazard-herd") {
    const model = state.forestFauna;
    if (!model || !Array.isArray(model.herds) || !model.herds.length) {
        return { affected: 0, lost: 0 };
    }
    const share = Math.max(0, Math.min(0.4, Number(fraction) || 0));
    if (share <= 0) return { affected: 0, lost: 0 };
    let affected = 0;
    let lost = 0;
    for (const herd of model.herds) {
        const before = Math.max(0, Number(herd.population) || 0);
        if (before <= 0) continue;
        const loss = Math.round(before * share * 10) / 10;
        if (loss < 0.1) continue;
        herd.population = Math.round(Math.max(0, before - loss) * 10) / 10;
        herd.trend = "declining";
        affected++;
        lost += Math.min(before, loss);
    }
    lost = Math.round(lost * 10) / 10;
    if (affected > 0) {
        model.stats.deaths = Math.max(0, Math.floor(number(model.stats.deaths))) + Math.ceil(lost);
        addHistory(model, {
            day: model.day, kind: "plague", source: String(key).slice(0, 32),
            herdsAffected: affected, lost
        });
    }
    return { affected, lost };
}

// The predator neighbourhood is fixed, so resolve its 3.4-tile footprint once
// instead of calling Math.hypot for every predator cell on every simulated
// day. The weights are the same values the old inline loop computed.
const PREDATOR_OFFSETS = (() => {
    const offsets = [];
    for (let dy = -3; dy <= 3; dy++) {
        for (let dx = -3; dx <= 3; dx++) {
            const distance = Math.hypot(dx, dy);
            if (distance > 3.4) continue;
            offsets.push({ dx, dy, weight: Math.max(0, 1 - distance / 4) });
        }
    }
    return Object.freeze(offsets);
})();
const PRESSURE_KEY_STRIDE = 100000;

// A bounded trophic pass. Prey biomass and predator pressure are aggregated by
// tile once per update, so adding wolves does not turn every prey herd into a
// full scan of all 240 herds on every day.
function buildFaunaPressureMaps(model) {
    const preyTiles = new Map();
    const predatorTiles = new Map();
    for (const herd of model.herds) {
        const spec = SIMULATED_SPECIES[herd.species];
        if (!spec) continue;
        const key = herd.x * PRESSURE_KEY_STRIDE + herd.y;
        if (spec.predator) {
            predatorTiles.set(key, (predatorTiles.get(key) || 0) + Math.max(0, herd.population));
            continue;
        }
        const row = preyTiles.get(key) || { total: 0, bySpecies: {} };
        row.total += Math.max(0, herd.population);
        row.bySpecies[herd.species] = (row.bySpecies[herd.species] || 0) + Math.max(0, herd.population);
        preyTiles.set(key, row);
    }
    const predatorPressure = new Map();
    for (const [key, population] of predatorTiles) {
        const x = Math.floor(key / PRESSURE_KEY_STRIDE);
        const y = key % PRESSURE_KEY_STRIDE;
        // Numeric keys avoid one short-lived string per neighbour cell per
        // predator per day, which is the largest allocation source in the
        // swamp quiet phase. Coordinates are small non-negative integers, so
        // the stride cannot collide.
        for (const offset of PREDATOR_OFFSETS) {
            const target = (x + offset.dx) * PRESSURE_KEY_STRIDE + (y + offset.dy);
            predatorPressure.set(target, (predatorPressure.get(target) || 0) + population * offset.weight * 0.035);
        }
    }
    return { preyTiles, predatorPressure };
}

const PREY_SET_CACHE = new WeakMap();
function preyBiomassAt(preyTiles, x, y, species, radius = 4) {
    const list = species || [];
    let wanted = PREY_SET_CACHE.get(list);
    if (!wanted) {
        wanted = new Set(list);
        PREY_SET_CACHE.set(list, wanted);
    }
    if (!wanted.size) return 0;
    let total = 0;
    for (let dy = -radius; dy <= radius; dy++) {
        for (let dx = -radius; dx <= radius; dx++) {
            if (Math.abs(dx) + Math.abs(dy) > radius + 1) continue;
            const row = preyTiles.get((x + dx) * PRESSURE_KEY_STRIDE + (y + dy));
            if (!row) continue;
            for (const id of wanted) total += row.bySpecies[id] || 0;
        }
    }
    return total;
}

function decayCarrion(model) {
    if (!(model.carrion instanceof Map)) {
        model.carrion = new Map();
        return;
    }
    for (const [key, value] of model.carrion) {
        const next = number(value) * 0.55;
        if (next < 0.04) model.carrion.delete(key);
        else model.carrion.set(key, Math.round(next * 1000) / 1000);
    }
    // The map is fed by at most the capped herd list plus player hunts. This
    // guard keeps a pathological old save from growing without bound.
    if (model.carrion.size > 512) {
        const excess = model.carrion.size - 512;
        let removed = 0;
        for (const key of model.carrion.keys()) {
            model.carrion.delete(key);
            if (++removed >= excess) break;
        }
    }
}

function updateInsectPopulations(model) {
    const colonies = ensureInsectCollection(model);
    const survivors = new Array(colonies.length);
    // Insect colonies are slow-moving and bounded. Updating all 480 every day
    // made a wetland with many carr tiles the only remaining >30 ms simulation
    // tick. Small sets still step daily; a large set updates a deterministic
    // sixteenth per day, so the 480-colony cap advances thirty colonies a day
    // and every colony every sixteen days, reproducibly across saves.
    const batchSize = colonies.length <= INSECT_DAILY_LIMIT
        ? colonies.length
        : Math.max(1, Math.ceil(colonies.length / INSECT_UPDATE_BATCHES));
    const batchStart = colonies.length ? (Math.floor(number(model.day)) * batchSize) % colonies.length : 0;
    let removed = false;
    const count = colonies.length;
    let keptCount = 0;
    for (let colonyIndex = 0; colonyIndex < count; colonyIndex++) {
        const insect = colonies[colonyIndex];
        let batchOffset = colonyIndex - batchStart;
        if (batchOffset < 0) batchOffset += count;
        const inBatch = batchOffset < batchSize;
        if (!inBatch) {
            survivors[keptCount++] = insect;
            continue;
        }
        const spec = SIMULATED_INSECTS[insect.species];
        if (!spec) { removed = true; continue; }
        const node = nodeAt(insect.x, insect.y);
        const stand = node?.forestCapacity ? standAt(insect.x, insect.y, node) : null;
        const habitat = forestInsectHabitat(stand, insect.species);
        if (!stand?.forest || !habitat) {
            insect.population = Math.round(Math.max(0, number(insect.population) - 0.12) * 100) / 100;
            insect.trend = "declining";
            if (insect.population <= 0.04) {
                model.stats.insectDeaths = Math.max(0, Math.floor(number(model.stats.insectDeaths))) + 1;
                removed = true;
            } else survivors[keptCount++] = insect;
            continue;
        }
        const before = Math.max(0, number(insect.population));
        const capacity = habitat.capacity;
        const delta = forestInsectGrowth({
            population: before,
            capacity,
            reproduction: spec.reproduction,
            mortality: spec.mortality,
            droughtStress: habitat.droughtStress,
            monocultureStress: habitat.monocultureStress,
        });
        const next = clamp(before + delta, 0, capacity * 1.25);
        insect.capacity = Math.round(capacity * 10) / 10;
        insect.population = Math.round(next * 100) / 100;
        insect.density = Math.round(clamp(next / capacity, 0, 1.5) * 1000) / 1000;
        insect.droughtStress = Math.round(habitat.droughtStress * 1000) / 1000;
        insect.monocultureStress = Math.round(habitat.monocultureStress * 1000) / 1000;
        insect.trend = next > before + 0.01 ? "growing" : next < before - 0.01 ? "declining" : "stable";
        if (insect.trend === "growing") model.stats.insectBirths = Math.max(0, Math.floor(number(model.stats.insectBirths))) + 1;
        if (insect.trend === "declining") model.stats.insectDeaths = Math.max(0, Math.floor(number(model.stats.insectDeaths))) + 1;
        if (insect.population > 0.04) survivors[keptCount++] = insect;
    }
    model.insects = survivors.slice(0, Math.min(keptCount, MAX_INSECTS));
    // Population changes mutate colony objects in place. The spatial index only
    // needs a rebuild when a colony actually dropped out of the collection.
    if (removed || !(model.insectIndex instanceof Map)) {
        model.insectIndex = buildInsectIndex(model.insects);
    }
    return model.insects;
}

let pendingFaunaDay = null;

function beginFaunaDay(model, stepsRemaining) {
    model.day = (model.day + 1) % DAYS_PER_YEAR;
    const additions = [];
    const pressureMaps = buildFaunaPressureMaps(model);
    // One occupancy map per day instead of rebuilding a Set for every
    // migrating herd. Counts preserve the old behaviour even if a save
    // contains two herds on one tile.
    const occupied = new Map();
    for (const herd of model.herds) {
        const key = herd.x * PRESSURE_KEY_STRIDE + herd.y;
        occupied.set(key, (occupied.get(key) || 0) + 1);
    }
    return {
        season: seasonFor(model.day), additions, pressureMaps, occupied,
        resolvedHerds: 0, herdIndex: 0, stepsRemaining
    };
}

function processFaunaHerd(model, herd, herdIndex, dayState) {
    const spec = SIMULATED_SPECIES[herd.species];
    if (!spec) return;
    const { season, pressureMaps, occupied, additions } = dayState;
    // Habitat and carrying capacity move much more slowly than a day.
    // Refresh an eighth of the herds per day, and resolve immediately
    // only when the herd is due to migrate or is crowding its range.
    // The old daily resolve over every herd rebuilt habitat objects for
    // a whole wetland every tick, which was the remaining low-end
    // simulation spike after the renderer fixes. Splitting the due
    // herds over two days prevents the periodic migration wave from
    // resolving all of them in one frame.
    const due = daysSince(herd.lastMoved, model.day) >= spec.period;
    const dueTurn = (model.day + herdIndex) % 2 === 0;
    const crowded = herd.population > Math.max(1, Number(herd.capacity) || 1) * 0.94;
    const refresh = (model.day + herdIndex) % HERD_REFRESH_DAYS === 0;
    let resolved = null;
    if (((due && dueTurn) || crowded || refresh) && dayState.resolvedHerds < MAX_HERD_RESOLVES_PER_DAY) {
        dayState.resolvedHerds += 1;
        resolved = resolveHerd(herd, model.day);
        if (!resolved) {
            herd.population = Math.max(0, herd.population - 1);
            return;
        }
        herd.capacity = Math.round(resolved.capacity * 10) / 10;
    }
    const canMigrate = Boolean(resolved) || (!due && !crowded);
    const capacity = resolved ? resolved.capacity : Math.max(1, Number(herd.capacity) || 1);
    const crowding = herd.population / Math.max(1, capacity);
    const winterReproduction = Number(spec.winterReproduction ?? 0.85);
    const reproduction = spec.reproduction * (season === "spring" ? 1.18 : season === "winter" ? winterReproduction : 1);
    const hunting = clamp(number(herd.huntingPressure), 0, 2);
    // Winter is a lean season, not a population reset. The old 1.55
    // multiplier removed roughly seven eighths of every herd by spring.
    const preyBiomass = spec.predator
        ? preyBiomassAt(pressureMaps.preyTiles, herd.x, herd.y, spec.prey || [], 4) : 0;
    const predatorCondition = spec.predator ? clamp(0.42 + preyBiomass / 24, 0.42, 1.3) : 1;
    const mortality = spec.mortality * (season === "winter" ? 0.95 : 0.9)
        * (spec.predator && preyBiomass < 2 ? 1.7 : 1);
    const effectiveCapacity = Math.max(1, capacity * predatorCondition);
    const before = herd.population;
    const predationPressure = spec.predator ? 0 : (pressureMaps.predatorPressure.get(herd.x * PRESSURE_KEY_STRIDE + herd.y) || 0);
    // 117/118/119 act on the same daily step as the existing herd
    // model. The record is pure; carrion is the only short-lived input
    // and it is bounded to the current tile.
    const process = resolved?.stand ? forestProcessFactorsFor({
        herd, stand: resolved.stand, day: model.day,
        carrion: carrionAt(model, herd.x, herd.y),
        predatorPressure: predationPressure, preyBiomass,
    }) : null;
    const cycleFactor = process?.cycleFactor || 1;
    const next = clamp(before + forestHerdGrowth({
        population: before, capacity: effectiveCapacity * cycleFactor,
        reproduction: reproduction * predatorCondition * cycleFactor, mortality, huntingPressure: hunting,
        predationPressure,
    }), 0, effectiveCapacity * cycleFactor * 1.35);
    if (next > before + 0.05) model.stats.births++;
    if (next < before - 0.05) model.stats.deaths++;
    // Actual loss, not net growth, feeds scavengers. A herd that
    // births and dies in the same day still leaves the winter/predation
    // carcasses the guild cleans up.
    const losses = forestHerdLoss({ population: before, mortality, huntingPressure: hunting, predationPressure });
    addCarrion(model, herd.x, herd.y, Math.min(before, losses) * 0.55);
    herd.population = Math.round(next * 10) / 10;
    herd.huntingPressure = Math.max(0, Math.round(hunting * 0.985 * 1000) / 1000);
    herd.trend = herd.population > before + 0.2 ? "growing" : herd.population < before - 0.2 ? "declining" : "stable";
    const oldX = herd.x, oldY = herd.y;
    if (canMigrate && maybeMigrate(model, herd, resolved || { capacity, stand: null }, model.day, occupied)) {
        const oldKey = oldX * PRESSURE_KEY_STRIDE + oldY;
        const remaining = (occupied.get(oldKey) || 0) - 1;
        if (remaining > 0) occupied.set(oldKey, remaining);
        else occupied.delete(oldKey);
        const newKey = herd.x * PRESSURE_KEY_STRIDE + herd.y;
        occupied.set(newKey, (occupied.get(newKey) || 0) + 1);
    }

    // A crowded herd disperses a small satellite group into a
    // neighbouring wood. The cap is a hard save/performance bound.
    // A realm that has never dispersed gets one bootstrap opportunity
    // at a lower overshoot, so a quiet seed still founds a second
    // range. After that the normal 1.26 threshold prevents the annual
    // fragmentation that the old 1.18 rule allowed under the new
    // cycle coupling.
    const splitThreshold = Number(model.stats.splits) === 0 ? 1.1 : 1.26;
    if (herd.population > effectiveCapacity * cycleFactor * splitThreshold && model.herds.length + additions.length < MAX_HERDS) {
        const candidates = neighbourCandidates(herd, 1);
        const target = candidates.find(candidate =>
            !model.herds.some(other => other.x === candidate.x && other.y === candidate.y)
            && !additions.some(other => other.x === candidate.x && other.y === candidate.y));
        if (target) {
            const targetKey = target.x * PRESSURE_KEY_STRIDE + target.y;
            occupied.set(targetKey, (occupied.get(targetKey) || 0) + 1);
            const split = Math.max(1, Math.round(herd.population * 0.26 * 10) / 10);
            herd.population = Math.round((herd.population - split) * 10) / 10;
            const splitSequence = Number(model.stats.splits) || 0;
            additions.push({
                id: herd.id + "s" + splitSequence.toString(36),
                species: herd.species, x: target.x, y: target.y,
                population: split,
                capacity: Math.max(split, Math.round(carryingCapacity({ species: herd.species, x: target.x, y: target.y }, target.stand, target.node, model.day) * 10) / 10),
                trend: "growing", lastMoved: model.day,
                huntingPressure: 0, lastHuntedDay: model.day,
            });
            model.stats.splits++;
            addHistory(model, { day: model.day, kind: "dispersal", species: herd.species, from: [herd.x, herd.y], to: [target.x, target.y], population: split });
        }
    }
}

function finishFaunaDay(model, dayState) {
    if (dayState.additions.length) model.herds.push(...dayState.additions);
    model.herds = model.herds.filter(herd => herd.population >= 0.4);
    updateInsectPopulations(model);
    decayCarrion(model);
    model.herds = model.herds.slice(0, MAX_HERDS);
}

function advanceFaunaSlice(model, budgetMs, stepsRemaining) {
    let pending = pendingFaunaDay;
    if (!pending || pending.model !== model) {
        pending = {
            model,
            stepsRemaining: Math.max(1, Math.floor(number(stepsRemaining, 1))),
            day: null
        };
        pending.day = beginFaunaDay(model, pending.stepsRemaining);
        pendingFaunaDay = pending;
    }
    const started = budgetMs > 0 ? performance.now() : 0;
    for (;;) {
        const day = pending.day;
        while (day.herdIndex < model.herds.length) {
            const herdIndex = day.herdIndex;
            processFaunaHerd(model, model.herds[herdIndex], herdIndex, day);
            day.herdIndex += 1;
            if (budgetMs > 0 && performance.now() - started >= budgetMs) return false;
        }
        finishFaunaDay(model, day);
        pending.stepsRemaining -= 1;
        if (pending.stepsRemaining <= 0) {
            pendingFaunaDay = null;
            return true;
        }
        pending.day = beginFaunaDay(model, pending.stepsRemaining);
        if (budgetMs > 0 && performance.now() - started >= budgetMs) return false;
    }
}

export function advanceForestFaunaSlice(budgetMs = 4) {
    const model = ensureForestFauna();
    if (!model) return true;
    const budget = Number(budgetMs);
    return advanceFaunaSlice(model, Number.isFinite(budget) && budget > 0 ? budget : 0, 1);
}

export function hasPendingForestFauna() {
    return pendingFaunaDay !== null;
}

// Read-only cursor for the deterministic slice guard. A frame must never walk
// more than one herd when its slice budget is already spent.
export function forestFaunaProgressForTest() {
    if (!pendingFaunaDay) return null;
    return {
        herdIndex: pendingFaunaDay.day.herdIndex,
        herdCount: pendingFaunaDay.model.herds.length,
        stepsRemaining: pendingFaunaDay.stepsRemaining,
    };
}

export function resetForestFaunaSlice() {
    pendingFaunaDay = null;
}

export function updateForestFauna(days = 1) {
    // A direct caller (tests, the campaign, a save) owns the complete day. If
    // the presented loop left a herd pass in flight, finish it first so the
    // synchronous caller never observes a half-updated woodland.
    while (pendingFaunaDay) {
        const pending = pendingFaunaDay;
        advanceFaunaSlice(pending.model, 0, pending.stepsRemaining);
    }
    const model = ensureForestFauna();
    if (!model) return null;
    const steps = Math.max(1, Math.min(MAX_DAY_STEP, Math.floor(number(days, 1))));
    advanceFaunaSlice(model, 0, steps);
    return model;
}

export function forestFaunaAt(x, y, stand = null, day = state.dayOfYear) {
    const model = ensureForestFauna();
    if (!model) return [];
    const tx = Math.floor(number(x, -1));
    const ty = Math.floor(number(y, -1));
    if (tx < 0 || ty < 0) return [];
    const herds = model.herds
        .filter(herd => herd.x === tx && herd.y === ty && herd.population >= 0.8)
        // `id` must name the species: the renderer keys its animal shapes and
        // colours off it. The herd's stable id lives on as `herdId`.
        .map(herd => ({ ...herd, ...speciesMeta(herd.species), herdId: String(herd.id), id: herd.species, day: model.day }));
    if (herds.length || !stand) return herds;
    return [];
}

// Saved insect colonies on a tile, used by the renderer and the survey. The
// returned object deliberately mirrors the herd shape (id names the species,
// population is the visible density) so existing fauna drawing helpers can use
// it without a second renderer vocabulary.
export function forestInsectAt(x, y) {
    const model = ensureForestFauna();
    if (!model) return [];
    const tx = Math.floor(number(x, -1));
    const ty = Math.floor(number(y, -1));
    if (tx < 0 || ty < 0) return [];
    const indexed = model.insectIndex instanceof Map
        ? model.insectIndex.get(tx + ":" + ty) || []
        : (model.insects || []).filter(insect => insect.x === tx && insect.y === ty);
    return indexed
        .filter(insect => Number(insect.population) > 0.04)
        .map(insect => ({
            ...insect,
            ...(insectMeta(insect.species) || {}),
            insectId: String(insect.id),
            id: insect.species,
            population: Math.max(0.1, Number(insect.population) || 0),
        }));
}

// The succession pass reads bark-beetle pressure as a deterministic habitat
// input. It is read-only: asking for pressure never creates a fauna model, so
// world generation cannot recursively build a savannah of empty colonies.
export function forestBarkBeetlePressureAt(x, y) {
    const model = state.forestFauna;
    const tx = Math.floor(number(x, -1));
    const ty = Math.floor(number(y, -1));
    if (!Array.isArray(model?.insects) || tx < 0 || ty < 0) return 0;
    const colonies = model.insectIndex instanceof Map
        ? model.insectIndex.get(tx + ":" + ty) || []
        : model.insects.filter(insect => insect.x === tx && insect.y === ty);
    let pressure = 0;
    for (const insect of colonies) {
        if (insect.species !== "bark-beetle") continue;
        pressure += clamp(number(insect.population) / Math.max(0.15, number(insect.capacity, 1)), 0, 1.5);
    }
    return clamp(pressure / 1.1, 0, 1);
}

// Read-only signs of the herd on this tile. Tracks and browse follow the herd's
// habitat, a carcass lingers for a short while after a kill, and hollow-nesting
// birds claim an old tree rather than appearing as a floating icon.
export function forestFaunaSignAt(x, y, stand = null, day = state.dayOfYear, herds = null) {
    const model = ensureForestFauna();
    // The terrain pass already resolved this tile's herds; reuse them instead
    // of scanning the whole metapopulation twice per visible tile.
    const present = Array.isArray(herds) ? herds : model ? forestFaunaAt(x, y, stand, day) : [];
    if (!present.length) return null;
    let herd = present[0];
    for (const entry of present) {
        if (Number(entry.population) > Number(herd.population)) herd = entry;
    }
    const lastHunted = model.day - (Number(herd.lastHuntedDay) || 0);
    const recentHunt = herd.lastHuntedDay > 0 && lastHunted >= 0 && lastHunted <= 10;
    const large = herd.group === "large";
    const bird = herd.group === "bird";
    return {
        herdId: herd.herdId,
        tracks: herd.population >= 0.8,
        browse: large && ["deer", "roe-deer"].includes(herd.species) && stand?.ageClass === "young"
            ? Math.max(0.2, Math.min(1, herd.population / 14)) : 0,
        carcass: recentHunt && Number(herd.huntingPressure) > 0.12,
        carcassSpecies: recentHunt ? herd.species : null,
        nest: bird && (stand?.ageClass === "ancient" || (stand?.ageClass === "mature" && stand?.ground?.logs > 0.2))
            ? (herd.species === "owl" ? "hollow" : "nest") : null,
        territory: bird || herd.species === "fox" ? Math.max(0.25, Math.min(1, herd.population / 8)) : 0,
        territoryKind: bird ? "bird" : herd.species === "fox" ? "predator" : null,
    };
}

export function forestFaunaSummaryAt(x, y, fallback = []) {
    const herds = forestFaunaAt(x, y);
    if (!herds.length) return fallback.slice(0, 3).map(id => speciesMeta(id).label).join(" · ");
    return herds
        .sort((a, b) => b.population - a.population)
        .slice(0, 3)
        .map(herd => herd.label + " " + Math.round(herd.population))
        .join(" · ");
}

export function serializeForestFauna() {
    const model = state.forestFauna;
    if (!model || model.version !== VERSION) return null;
    return {
        version: VERSION,
        seed: model.seed,
        day: model.day,
        herds: model.herds.map(herd => ({
            id: String(herd.id), species: herd.species, x: Math.floor(herd.x), y: Math.floor(herd.y),
            population: Math.round(number(herd.population) * 10) / 10,
            capacity: Math.round(number(herd.capacity) * 10) / 10,
            trend: ["growing", "stable", "declining"].includes(herd.trend) ? herd.trend : "stable",
            lastMoved: Math.max(0, Math.floor(number(herd.lastMoved))),
            huntingPressure: Math.round(clamp(number(herd.huntingPressure), 0, 2) * 1000) / 1000,
            lastHuntedDay: Math.max(0, Math.floor(number(herd.lastHuntedDay))),
        })),
        insects: (model.insects || []).slice(0, MAX_INSECTS).map(insect => ({
            id: String(insect.id), species: insect.species,
            x: Math.floor(number(insect.x)), y: Math.floor(number(insect.y)),
            population: Math.round(clamp(number(insect.population), 0, 1000) * 100) / 100,
            capacity: Math.round(clamp(number(insect.capacity), 0.15, 1000) * 100) / 100,
            density: Math.round(clamp(number(insect.density), 0, 1.5) * 1000) / 1000,
            droughtStress: Math.round(clamp(number(insect.droughtStress), 0, 1) * 1000) / 1000,
            monocultureStress: Math.round(clamp(number(insect.monocultureStress), 0, 1) * 1000) / 1000,
            trend: ["growing", "stable", "declining"].includes(insect.trend) ? insect.trend : "stable",
        })),
        stats: { ...model.stats },
        history: (model.history || []).slice(-16).map(entry => ({ ...entry })),
        // Short-lived carcass pressure. It used to be dropped on reload and
        // replaced at restore by a figure derived from hunting pressure, so the
        // first tick after a load saw less carrion than the live realm had and
        // a herd's capacity could land one tenth lower (PASS 2296). It is bound
        // by the same 512 tiles decayCarrion enforces, so it rides the snapshot
        // as an optional field and older saves keep the derived fallback.
        carrion: [...(model.carrion instanceof Map ? model.carrion : [])]
            .filter(([key, value]) => /^-?\d+:-?\d+$/.test(String(key)) && Number(value) > 0)
            .slice(0, 512)
            .map(([key, value]) => [String(key), Math.round(clamp(number(value), 0, 12) * 1000) / 1000]),
    };
}

export function validateForestFaunaSnapshot(snapshot) {
    if (snapshot === undefined || snapshot === null) return true;
    if (!snapshot || typeof snapshot !== "object" || Array.isArray(snapshot) || snapshot.version !== VERSION) {
        throw new Error("Save data contains an invalid forest-fauna state.");
    }
    if (!Array.isArray(snapshot.herds) || snapshot.herds.length > MAX_HERDS) {
        throw new Error("Save data contains an invalid forest-fauna herd list.");
    }
    for (const herd of snapshot.herds) {
        if (!herd || typeof herd !== "object" || !SIMULATED_SPECIES[herd.species]
            || !Number.isFinite(Number(herd.x)) || !Number.isFinite(Number(herd.y))
            || !Number.isFinite(Number(herd.population)) || Number(herd.population) < 0 || Number(herd.population) > 500
            || !Number.isFinite(Number(herd.capacity)) || Number(herd.capacity) < 0 || Number(herd.capacity) > 2000
            || (herd.huntingPressure !== undefined && (!Number.isFinite(Number(herd.huntingPressure)) || Number(herd.huntingPressure) < 0 || Number(herd.huntingPressure) > 5))) {
            throw new Error("Save data contains an invalid forest-fauna herd entry.");
        }
    }
    if (snapshot.carrion !== undefined) {
        if (!Array.isArray(snapshot.carrion) || snapshot.carrion.length > 512) {
            throw new Error("Save data contains an invalid forest-fauna carrion list.");
        }
        for (const entry of snapshot.carrion) {
            if (!Array.isArray(entry) || entry.length !== 2 || !/^-?\d+:-?\d+$/.test(String(entry[0]))
                || !Number.isFinite(Number(entry[1])) || Number(entry[1]) < 0 || Number(entry[1]) > 12) {
                throw new Error("Save data contains an invalid forest-fauna carrion entry.");
            }
        }
    }
    if (snapshot.insects !== undefined) {
        if (!Array.isArray(snapshot.insects) || snapshot.insects.length > MAX_INSECTS) {
            throw new Error("Save data contains an invalid forest-insect list.");
        }
        for (const insect of snapshot.insects) {
            if (!insect || typeof insect !== "object" || !SIMULATED_INSECTS[insect.species]
                || !Number.isFinite(Number(insect.x)) || !Number.isFinite(Number(insect.y))
                || !Number.isFinite(Number(insect.population)) || Number(insect.population) < 0 || Number(insect.population) > 1000
                || !Number.isFinite(Number(insect.capacity)) || Number(insect.capacity) < 0 || Number(insect.capacity) > 1000) {
                throw new Error("Save data contains an invalid forest-insect colony.");
            }
        }
    }
    if (!Number.isFinite(Number(snapshot.day)) || Number(snapshot.day) < 0 || Number(snapshot.day) >= DAYS_PER_YEAR) {
        throw new Error("Save data contains an invalid forest-fauna day.");
    }
    return true;
}

export function restoreForestFauna(snapshot) {
    state.forestFauna = null;
    if (!snapshot) return 0;
    validateForestFaunaSnapshot(snapshot);
    state.forestFauna = {
        version: VERSION,
        seed: Number(state.worldSeed) >>> 0,
        day: Number(snapshot.day) || 0,
        herds: snapshot.herds.map(herd => ({
            ...herd,
            x: Math.floor(Number(herd.x)), y: Math.floor(Number(herd.y)),
            population: Math.round(Number(herd.population) * 10) / 10,
            capacity: Math.round(Number(herd.capacity) * 10) / 10,
            lastMoved: Math.max(0, Math.floor(Number(herd.lastMoved) || 0)),
            huntingPressure: Math.max(0, Math.min(2, Number(herd.huntingPressure) || 0)),
            lastHuntedDay: Math.max(0, Math.floor(Number(herd.lastHuntedDay) || 0)),
        })),
        // A realm saved with the carrion list keeps exactly the carcasses it
        // had. A realm saved before that field existed keeps the older derived
        // guess, because there is no way to recover what it dropped.
        carrion: Array.isArray(snapshot.carrion)
            ? new Map(snapshot.carrion
                .filter(entry => Array.isArray(entry) && /^-?\d+:-?\d+$/.test(String(entry[0]))
                    && Number.isFinite(Number(entry[1])) && Number(entry[1]) > 0)
                .slice(0, 512)
                .map(entry => [String(entry[0]), Math.round(clamp(number(entry[1]), 0, 12) * 1000) / 1000]))
            : new Map(snapshot.herds
                .filter(herd => Number(herd.huntingPressure) > 0)
                .map(herd => [
                    Math.floor(Number(herd.x)) + ":" + Math.floor(Number(herd.y)),
                    Math.min(5, Number(herd.huntingPressure) * 0.8),
                ])),
        // Older snapshots predate insect colonies. Leave the field absent so
        // ensureForestFauna() can seed the normal bounded colony set instead
        // of mistaking an empty compatibility array for a deliberately
        // extinct population.
        insects: Array.isArray(snapshot.insects) ? snapshot.insects.map(insect => ({
            ...insect,
            x: Math.floor(Number(insect.x)), y: Math.floor(Number(insect.y)),
            population: Math.round(Math.max(0, Number(insect.population)) * 100) / 100,
            capacity: Math.round(Math.max(0.15, Number(insect.capacity) || 0.15) * 100) / 100,
            density: Math.max(0, Number(insect.density) || 0),
            droughtStress: Math.max(0, Math.min(1, Number(insect.droughtStress) || 0)),
            monocultureStress: Math.max(0, Math.min(1, Number(insect.monocultureStress) || 0)),
            trend: ["growing", "stable", "declining"].includes(insect.trend) ? insect.trend : "stable",
        })) : undefined,
        stats: { births: 0, deaths: 0, migrations: 0, splits: 0, hunts: 0, insectBirths: 0, insectDeaths: 0, ...(snapshot.stats || {}) },
        history: Array.isArray(snapshot.history) ? snapshot.history.slice(-32) : [],
    };
    return state.forestFauna.herds.length;
}

export const FOREST_FAUNA_LIMITS = Object.freeze({
    maxHerds: MAX_HERDS, maxInsects: MAX_INSECTS, version: VERSION,
    insectSpecies: SIMULATED_INSECT_IDS,
});
