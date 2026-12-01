// 1.5 — Water, hydrology and aquatic geography.
//
// The realm already carves rivers and lakes into the shared height field and
// paints the sea from the same data. This module does not create a second map:
// it derives one compact tile-scale hydrology grid from that height field, the
// moisture and temperature maps and the carved river paths. Every profile,
// spring, waterfall, lake, wetland and flow value below is a pure deterministic
// function of the world seed and the terrain the player already chose.
//
// The grid is intentionally small (one byte per tile where possible), built
// once when a realm is founded or loaded, and never saved. The persistent
// ledger in systems/water.js stores only what the player changed.
import { seasonalState } from './season.js';

// v2 adds the optional coastal-surge event fields and province salinity /
// intrusion. v1 snapshots load through the same normalizer with neutral
// defaults, so an in-flight old save is never rejected.
export const WATER_VERSION = 2;
// The grid gained basin/outlet/level fields in 3.108.0. It is derived on load
// and never saved, so this version only invalidates an in-memory grid, not a
// player's water ledger.
export const WATER_GRID_VERSION = 3;

// ── water classification ──────────────────────────────────────

const TYPE_ROWS = [
    ['none', 'Dry land', 'Trockenes Land', '#8f8a69', 0, 0, 0],
    ['ocean', 'Ocean', 'Ozean', '#225d76', 1, 0.06, 0.9],
    ['deep-ocean', 'Deep ocean', 'Tiefsee', '#183f57', 1, 0, 1],
    ['shallow-sea', 'Coastal shallows', 'Küstenseichtwasser', '#3b8196', 1, 0.16, 0.55],
    ['inland-sea', 'Inland sea', 'Binnenmeer', '#2d6d84', 1, 0.32, 0.75],
    ['pond', 'Pond', 'Teich', '#4f8798', 1, 0.02, 0.22],
    ['lake', 'Lake', 'See', '#3f7e92', 1, 0.55, 0.45],
    ['deep-lake', 'Deep lake', 'Tiefsee', '#2c657c', 1, 0.35, 0.6],
    ['river', 'River', 'Fluss', '#3e8797', 1, 0.7, 0.4],
    ['minor-river', 'Minor river', 'Nebenfluss', '#438b9a', 1, 0.5, 0.34],
    ['stream', 'Stream', 'Bach', '#4b94a0', 1, 0.25, 0.12],
    ['brook', 'Brook', 'Rinnsal', '#5b9daa', 1, 0.08, 0.08],
    ['major-river', 'Major river', 'Strom', '#357b90', 1, 0.85, 0.55],
    ['wetland', 'Wetland', 'Feuchtgebiet', '#5f7d58', 1, 0.05, 0.15],
    ['marsh', 'Marsh', 'Marsch', '#6b865d', 1, 0.04, 0.1],
    ['swamp', 'Swamp', 'Sumpf', '#526b4b', 1, 0.03, 0.08],
    ['bog', 'Bog', 'Moor', '#57654a', 1, 0.01, 0.03],
    ['fen', 'Fen', 'Niedermoor', '#647a55', 1, 0.02, 0.07],
    ['floodplain', 'Floodplain', 'Aue', '#7d9161', 0.9, 0, 0.2],
    ['delta', 'Delta', 'Delta', '#5c8b72', 0.75, 0.2, 0.3],
    ['estuary', 'Estuary', 'Ästuar', '#497f86', 0.42, 0.3, 0.5],
    ['spring', 'Spring', 'Quelle', '#67a6ad', 1, 0.1, 0.02],
    ['waterfall', 'Waterfall', 'Wasserfall', '#7fb5bd', 1, 0.05, 0.3],
    ['dry-channel', 'Dry channel', 'Trockenes Bett', '#a39a7c', 0, 0, -1],
    ['reservoir', 'Reservoir', 'Staubecken', '#3f7f91', 1, 0.3, 0.35],
    ['floodwater', 'Floodwater', 'Hochwasser', '#5f8f92', 0.8, 0.02, 0.05],
];

export const WATER_TYPES = Object.freeze(Object.fromEntries(TYPE_ROWS.map((row, index) => [row[0], Object.freeze({
    id: row[0], code: index, label: row[1], labelDe: row[2], colour: row[3],
    aquatic: row[4] > 0, fish: row[5], navigable: row[6],
})])));
export const WATER_TYPE_CODES = Object.freeze(Object.fromEntries(TYPE_ROWS.map((row, index) => [row[0], index])));
export const WATER_TYPE_BY_CODE = Object.freeze(TYPE_ROWS.map(row => row[0]));
export const WATER_TYPE_COUNT = TYPE_ROWS.length;

export const WATER_REQUIREMENTS = Object.freeze([
    '1.5.1', '1.5.2', '1.5.3', '1.5.4', '1.5.5', '1.5.6',
    '1.5.7', '1.5.8', '1.5.9', '1.5.10', '1.5.11', '1.5.12',
]);
export const WATER_REQUIREMENT_LABELS = Object.freeze({
    '1.5.1': 'Rivers and drainage networks',
    '1.5.2': 'Streams, brooks and small watercourses',
    '1.5.3': 'Lakes, ponds and inland basins',
    '1.5.4': 'Waterfalls and cascades',
    '1.5.5': 'Coastlines, shores and beaches',
    '1.5.6': 'Springs and groundwater',
    '1.5.7': 'Swamps, marshes and wetlands',
    '1.5.8': 'Currents, flow and seasonal discharge',
    '1.5.9': 'Floods, floodplains and flood risk',
    '1.5.10': 'Frozen water and ice',
    '1.5.11': 'Drinking water quality and safety',
    '1.5.12': 'Water for farms, industry and trade',
});

// Player-built works. Costs use the realm's existing treasury resources; the
// water works never invent a parallel currency. A tile can hold at most three.
export const WATER_WORKS = Object.freeze({
    well: Object.freeze({
        id: 'well', label: 'Well', note: 'A lined shaft and bucket lift that reaches the local water table.',
        kind: 'supply', cost: Object.freeze({ wood: 8, stone: 14 }), upkeep: 0.4,
        radius: 6, maxLevel: 3, groundwaterUse: 0.9, requires: 'groundwater',
        effectDe: 'Trinkwasser für umliegende Haushalte, Grundwasserentnahme.',
    }),
    cistern: Object.freeze({
        id: 'cistern', label: 'Cistern', note: 'A sealed rain cistern for households beyond a reliable well field.',
        kind: 'supply', cost: Object.freeze({ wood: 6, stone: 8 }), upkeep: 0.2,
        radius: 4, maxLevel: 2, groundwaterUse: 0, requires: 'land',
        effectDe: 'Regenwasserspeicher, unabhängig vom Grundwasserspiegel.',
    }),
    irrigation: Object.freeze({
        id: 'irrigation', label: 'Irrigation channel', note: 'A graded channel and sluice that carries water to the fields.',
        kind: 'field', cost: Object.freeze({ wood: 9, stone: 7 }), upkeep: 0.5,
        radius: 4, maxLevel: 3, groundwaterUse: 0.35, requires: 'waterNear',
        effectDe: 'Höherer Feldertrag und mehr Dürreresistenz in der Umgebung.',
    }),
    drainage: Object.freeze({
        id: 'drainage', label: 'Drainage ditch', note: 'A cut drain that lowers the water table on wet ground.',
        kind: 'control', cost: Object.freeze({ wood: 10, stone: 8 }), upkeep: 0.3,
        radius: 3, maxLevel: 2, groundwaterUse: 0, requires: 'wet',
        effectDe: 'Senkt das Hochwasserrisiko und macht feuchten Boden baubar; trocknet aber Feuchtlebensräume.',
    }),
    levee: Object.freeze({
        id: 'levee', label: 'Levee', note: 'A raised earth embankment faced with stone along the flood line.',
        kind: 'control', cost: Object.freeze({ wood: 12, stone: 18 }), upkeep: 0.7,
        radius: 5, maxLevel: 3, groundwaterUse: 0, requires: 'floodplain',
        effectDe: 'Schützt Siedlungen, Straßen und Felder vor Hochwasser; wird bei Sturm beschädigt.',
    }),
    reservoir: Object.freeze({
        id: 'reservoir', label: 'Reservoir', note: 'A dammed basin that stores the spring flood and releases it through the dry season.',
        kind: 'control', cost: Object.freeze({ wood: 18, stone: 30, gold: 6 }), upkeep: 1.2,
        radius: 7, maxLevel: 2, groundwaterUse: 0, requires: 'channel',
        effectDe: 'Hält Hochwasser zurück, stützt den Sommerabfluss und die Bewässerung flussabwärts.',
    }),
    millrace: Object.freeze({
        id: 'millrace', label: 'Mill race', note: 'A leat and wheel pit that turns falling water into workshop power.',
        kind: 'industry', cost: Object.freeze({ wood: 11, stone: 12 }), upkeep: 0.6,
        radius: 5, maxLevel: 3, groundwaterUse: 0, requires: 'fallingWater',
        effectDe: 'Antreibt Mühlen, Sägen und Werkstätten in der Umgebung; braucht Gefälle oder einen Wasserfall.',
    }),
    bridge: Object.freeze({
        id: 'bridge', label: 'Bridge', note: 'A timber and stone crossing that keeps the road open when the river is high.',
        kind: 'crossing', cost: Object.freeze({ wood: 14, stone: 16 }), upkeep: 0.6,
        radius: 3, maxLevel: 2, groundwaterUse: 0, requires: 'channel',
        effectDe: 'Sichere Überquerung, Handels- und Bewegungsbonus; Hochwasser und Eis können sie beschädigen.',
    }),
    ferry: Object.freeze({
        id: 'ferry', label: 'Ferry', note: 'A cable or pole ferry for a broad, slow reach where a bridge is not worth the cost.',
        kind: 'crossing', cost: Object.freeze({ wood: 7, gold: 5 }), upkeep: 0.3,
        radius: 3, maxLevel: 2, groundwaterUse: 0, requires: 'waterNear',
        effectDe: 'Günstige Überfahrt und Handelsweg; im Winter durch Eis eingeschränkt.',
    }),
    fishery: Object.freeze({
        id: 'fishery', label: 'Fishery', note: 'Weirs, nets and a smokehouse worked from the bank.',
        kind: 'harvest', cost: Object.freeze({ wood: 8, stone: 4 }), upkeep: 0.3,
        radius: 4, maxLevel: 3, groundwaterUse: 0, requires: 'fishWater',
        effectDe: 'Jährlicher Fischfang für die Nahrungsversorgung; nachhaltige Bewirtschaftung erhält den Bestand.',
    }),
    filter: Object.freeze({
        id: 'filter', label: 'Filter bed', note: 'A sand and gravel filter with a settled basin, fed by the cleaner upstream reach.',
        kind: 'supply', cost: Object.freeze({ wood: 7, stone: 12, gold: 4 }), upkeep: 0.5,
        radius: 6, maxLevel: 2, groundwaterUse: 0.1, requires: 'settled',
        effectDe: 'Verbessert die Trinkwasserqualität und senkt das Krankheitsrisiko.',
    }),
    restoration: Object.freeze({
        id: 'restoration', label: 'Wetland restoration', note: 'Reed beds, meanders and a raised water table restore a drained fen.',
        kind: 'repair', cost: Object.freeze({ wood: 6, gold: 5 }), upkeep: 0.2,
        radius: 5, maxLevel: 2, groundwaterUse: 0, requires: 'wet',
        effectDe: 'Stellt Feuchtlebensraum und natürlichen Hochwasserschutz wieder her.',
    }),
});

export const WATER_WORK_IDS = Object.freeze(Object.keys(WATER_WORKS));

export const WATER_GOODS = Object.freeze({
    fish: Object.freeze({ id: 'fish', label: 'Fish', labelDe: 'Fisch', resource: 'food', value: 2, note: 'River, lake and coastal catches feed the realm.' }),
    reeds: Object.freeze({ id: 'reeds', label: 'Reeds', labelDe: 'Schilf', resource: 'wood', value: 1, note: 'Thatch, baskets and light building material from the marsh.' }),
    salt: Object.freeze({ id: 'salt', label: 'Salt', labelDe: 'Salz', resource: 'gold', value: 3, note: 'Brine and sea salt move through the existing market as coin.' }),
    clay: Object.freeze({ id: 'clay', label: 'River clay', labelDe: 'Flusston', resource: 'stone', value: 1, note: 'Alluvial clay and gravel for bricks, daub and road metal.' }),
    ice: Object.freeze({ id: 'ice', label: 'Ice', labelDe: 'Eis', resource: 'food', value: 1, note: 'Winter ice preserves food through the warm months.' }),
    cress: Object.freeze({ id: 'cress', label: 'Watercress', labelDe: 'Brunnenkresse', resource: 'food', value: 1, note: 'Clean spring-fed greens for the household table.' }),
});
export const WATER_GOOD_IDS = Object.freeze(Object.keys(WATER_GOODS));

export const WATER_EVENTS = Object.freeze({
    flood: Object.freeze({
        id: 'flood', label: 'River flood', labelDe: 'Flusshochwasser', kind: 'flood',
        noteDe: 'Anhaltender Regen und gesättigte Böden treiben den Fluss über die Ufer.',
        preventionDe: 'Deiche, Staubecken, Feuchtgebiete und hochwasserfreie Siedlungen mindern den Schaden.',
    }),
    flashFlood: Object.freeze({
        id: 'flash-flood', label: 'Flash flood', labelDe: 'Sturzflut', kind: 'flood',
        noteDe: 'Ein enges Einzugsgebiet schickt nach einem Starkregen eine kurze, hohe Welle talwärts.',
        preventionDe: 'Bewaldete Hänge, Rückhaltebecken und Drainage mindern die Welle.',
    }),
    drought: Object.freeze({
        id: 'drought', label: 'Drought', labelDe: 'Dürre', kind: 'drought',
        noteDe: 'Ausbleibender Regen, hohe Verdunstung und sinkende Grundwasserstände.',
        preventionDe: 'Zisternen, Staubecken, sparsame Bewässerung und angepasste Saat mindern den Verlust.',
    }),
    contamination: Object.freeze({
        id: 'contamination', label: 'Water contamination', labelDe: 'Wasserverunreinigung', kind: 'quality',
        noteDe: 'Abwässer, Grubenwasser oder Gülle erreichen einen genutzten Wasserlauf.',
        preventionDe: 'Filterbetten, Abwasserentsorgung, Abstand zu Gruben und geschützte Ufer mindern das Risiko.',
    }),
    algalBloom: Object.freeze({
        id: 'algal-bloom', label: 'Algal bloom', labelDe: 'Algenblüte', kind: 'quality',
        noteDe: 'Warmes, nährstoffreiches und träges Wasser trägt eine grüne Blüte.',
        preventionDe: 'Durchfluss, Nährstoffbegrenzung und bewachsene Ufer halten das Wasser klar.',
    }),
    iceJam: Object.freeze({
        id: 'ice-jam', label: 'Ice jam', labelDe: 'Eisstau', kind: 'ice',
        noteDe: 'Treibendes Eis staut sich an einer Engstelle und hebt den Pegel schnell an.',
        preventionDe: 'Brücken mit weitem Bogen, Uferräumung und kontrollierter Abfluss mindern den Stau.',
    }),
    bankErosion: Object.freeze({
        id: 'bank-erosion', label: 'Bank erosion', labelDe: 'Ufererosion', kind: 'erosion',
        noteDe: 'Hoher Abfluss unterspült die Ufer und trägt Ackerland ab.',
        preventionDe: 'Ufergehölz, Steinwurf und renaturierte Auen halten den Boden.',
    }),
    springFailure: Object.freeze({
        id: 'spring-failure', label: 'Spring failure', labelDe: 'Quellversiegen', kind: 'supply',
        noteDe: 'Ein übernutzter Grundwasserleiter lässt eine Quelle versiegen.',
        preventionDe: 'Weniger Entnahme, Regenrückhalt und Zisternen halten die Quelle am Laufen.',
    }),
    stormSurge: Object.freeze({
        id: 'storm-surge', label: 'Coastal storm surge', labelDe: 'Sturmflut', kind: 'surge',
        noteDe: 'Ein Sturm treibt das Meer über die niedrige Küste und die Flussmündung; das Wasser steht tiefer und länger als eine gewöhnliche Flut.',
        preventionDe: 'Deiche, Rückhaltebecken, Drainage, wiederhergestellte Ufer und eine hochwasserfreie Siedlung mindern Tiefe und Dauer.',
    }),
});

export const WATER_EVENT_IDS = Object.freeze(Object.keys(WATER_EVENTS));

export const WATER_LIMITS = Object.freeze({
    tileLimit: 512,
    history: 24,
    events: 24,
    discoveries: 16,
    compendiumEntries: 64,
    rivers: 48,
    lakes: 32,
    springs: 16,
    waterfalls: 12,
    worksPerTile: 3,
    maxRiverNetworks: 64,
    surges: 4,
});

// Deterministic naming, so a river keeps its name across saves and reloads.
const RIVER_STEMS = Object.freeze([
    'Auen', 'Stein', 'Moor', 'Silber', 'Kronen', 'Wolken', 'Falken', 'Eschen',
    'Birken', 'Raben', 'Sonnen', 'Nebel', 'Eichen', 'Erlen', 'Weiden', 'Hirsch',
]);
const RIVER_SUFFIXES = Object.freeze(['bach', 'wasser', 'fluss', 'strom', 'aue', 'ried']);
const LAKE_STEMS = Object.freeze([
    'Spiegel', 'Silber', 'Moor', 'Kronen', 'Wald', 'Schilf', 'Fisch', 'Sonnen',
    'Nebel', 'Eschen', 'Raben', 'Birken', 'Wolken', 'Tiefen', 'Ufer', 'Fels',
]);
const LAKE_SUFFIXES = Object.freeze(['see', 'teich', 'weiher', 'pfuhl', 'lache']);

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

export function waterNameFor(seed, index, lake = false) {
    const stems = lake ? LAKE_STEMS : RIVER_STEMS;
    const suffixes = lake ? LAKE_SUFFIXES : RIVER_SUFFIXES;
    const stem = stems[Math.abs(Math.floor(Number(index) || 0)) % stems.length];
    const suffix = suffixes[Math.abs(Math.floor(unit(seed, index, 7, lake ? 91 : 47) * suffixes.length)) % suffixes.length];
    return stem + suffix;
}

const clamp = (value, min, max) => Math.max(min, Math.min(max, Number.isFinite(Number(value)) ? Number(value) : min));
const clamp01 = value => clamp(value, 0, 1);
const number = (value, fallback = 0) => Number.isFinite(Number(value)) ? Number(value) : fallback;

// ── hydrology grid ────────────────────────────────────────────

const DIRECTIONS = Object.freeze([
    [1, 0], [-1, 0], [0, 1], [0, -1],
    [1, 1], [-1, 1], [1, -1], [-1, -1],
]);
const DIRECTION_LABELS = Object.freeze(['E', 'W', 'S', 'N', 'SE', 'SW', 'NE', 'NW']);
const DIRECTION_ANGLES = Object.freeze([0, 180, 90, 270, 45, 135, 315, 225]);

function tileIndex(x, y, width) { return y * width + x; }

// Follow the existing D8 drainage from a lake's lowest rim until it reaches
// another lake, a river, the sea, or a closed sink. This is the only place a
// lake outlet is derived; the renderer and simulation never guess a target.
function traceLakeOutlet(start, flowTarget, waterComponent, channel, width, height, selfId = -1, limit = 96) {
    let index = start;
    const seen = new Set();
    for (let step = 0; step < limit; step++) {
        if (!Number.isInteger(index) || index < 0 || index >= width * height) return { kind: "none", index: -1 };
        if (seen.has(index)) return { kind: "basin", index };
        seen.add(index);
        const component = waterComponent[index];
        if (component === -2) return { kind: "sea", index };
        if (component >= 0 && component !== selfId) return { kind: "lake", id: component, index };
        // A rim cell can drain straight back into its own lake. That is a
        // shoreline, not an outlet; keep following the D8 path until it leaves.
        if (component === selfId) {
            const insideTarget = flowTarget[index];
            if (!Number.isInteger(insideTarget) || insideTarget === index) return { kind: "basin", index };
            index = insideTarget;
            continue;
        }
        if (channel[index]) return { kind: "river", index };
        const target = flowTarget[index];
        if (!Number.isInteger(target) || target === index) return { kind: "basin", index };
        index = target;
    }
    return { kind: "basin", index };
}

// The one lake type rule. It is used both at generation and whenever a lake
// level changes, so a shrinking lake can become a pond and a drying one can
// stop being painted as water without inventing a second classification.
function lakeTypeCode(lake) {
    const area = Number(lake?.area) || 0;
    const depth = Number(lake?.maxDepth) || 0;
    return area <= 10 && depth <= 0.035 ? WATER_TYPE_CODES.pond
        : area > 320 || depth > 0.1 ? WATER_TYPE_CODES["inland-sea"]
            : depth > 0.045 && area > 12 ? WATER_TYPE_CODES["deep-lake"] : WATER_TYPE_CODES.lake;
}

function wetlandTypeCode(wet, moisture, aboveSea) {
    if (wet === 3) return aboveSea < 0.02 ? WATER_TYPE_CODES.bog : WATER_TYPE_CODES.swamp;
    if (wet === 2) return moisture > 0.8 ? WATER_TYPE_CODES.fen : WATER_TYPE_CODES.marsh;
    return WATER_TYPE_CODES.floodplain;
}

// Recompute the six-tile distance field after a lake shoreline moves. This is
// one bounded BFS per lake update, never a per-tile-per-frame scan. The queue is
// stored on the grid and reused so a seasonal update does not allocate a new
// 300k-cell array.
function recomputeWaterDistance(hydrology) {
    const { width, height, water, channel, waterDistance } = hydrology;
    const n = width * height;
    const queue = hydrology.waterQueue || (hydrology.waterQueue = new Int32Array(n));
    waterDistance.fill(255);
    let head = 0, tail = 0;
    for (let index = 0; index < n; index++) {
        if (!water[index] && !channel[index]) continue;
        waterDistance[index] = 0;
        queue[tail++] = index;
    }
    while (head < tail) {
        const index = queue[head++];
        const distance = waterDistance[index];
        if (distance >= 6) continue;
        const x = index % width, y = (index / width) | 0;
        const next = distance + 1;
        if (x + 1 < width && waterDistance[index + 1] > next) {
            waterDistance[index + 1] = next; queue[tail++] = index + 1;
        }
        if (x > 0 && waterDistance[index - 1] > next) {
            waterDistance[index - 1] = next; queue[tail++] = index - 1;
        }
        if (y + 1 < height && waterDistance[index + width] > next) {
            waterDistance[index + width] = next; queue[tail++] = index + width;
        }
        if (y > 0 && waterDistance[index - width] > next) {
            waterDistance[index - width] = next; queue[tail++] = index - width;
        }
    }
}

// Add new water cells to an already computed six-tile distance field. A
// distance transform can only fall when sources are added, so a bounded BFS
// from the new tarns is equivalent to rebuilding the whole field and leaves
// every cell outside their six-tile halo untouched.
function extendWaterDistance(hydrology, sources) {
    const { width, height, water, waterDistance } = hydrology;
    const n = width * height;
    const queue = hydrology.waterQueue || (hydrology.waterQueue = new Int32Array(n));
    let head = 0, tail = 0;
    for (const index of sources) {
        if (!water[index] || waterDistance[index] === 0) continue;
        waterDistance[index] = 0;
        queue[tail++] = index;
    }
    while (head < tail) {
        const index = queue[head++];
        const distance = waterDistance[index];
        if (distance >= 6) continue;
        const x = index % width, y = (index / width) | 0;
        const next = distance + 1;
        if (x + 1 < width && waterDistance[index + 1] > next) {
            waterDistance[index + 1] = next; queue[tail++] = index + 1;
        }
        if (x > 0 && waterDistance[index - 1] > next) {
            waterDistance[index - 1] = next; queue[tail++] = index - 1;
        }
        if (y + 1 < height && waterDistance[index + width] > next) {
            waterDistance[index + width] = next; queue[tail++] = index + width;
        }
        if (y > 0 && waterDistance[index - width] > next) {
            waterDistance[index - width] = next; queue[tail++] = index - width;
        }
    }
}

/**
 * Apply the current lake levels to the one hydrology grid. Water, type,
 * shoreline wetland, water distance and lake area/depth all move together, so
 * the survey, map, flood footprint and farms cannot disagree about a drying
 * or spilling lake. Called after a bounded seasonal/annual lake balance, never
 * per frame. `baseType`/`baseWet` are snapshots of the static terrain classes.
 */
export function applyLakeLevels(hydrology, { refreshWater = true, refreshDistance = true, initial = false } = {}) {
    if (!initial) baseHydrologyCache = null;
    if (!hydrology?.lakeBasin || !hydrology.lakes?.length) return hydrology;
    const { width, height, heights, water, channel, lakeBasin, lakes, type, wet } = hydrology;
    const lakeCellsById = hydrology.lakeCells;
    const n = width * height;
    const baseWet = hydrology.baseWet;
    const baseType = hydrology.baseType;
    let waterMaskChanged = false;
    if (refreshWater) {
        // On the initial build type/wet already are the base snapshot. Avoid
        // copying both full maps back over themselves before recomputing the
        // same lake levels.
        if (!initial) {
            if (baseWet) wet.set(baseWet);
            if (baseType) type.set(baseType);
        }
        for (const lake of lakes) {
            lake.area = 0;
            lake.maxDepth = 0;
            lake.waterCells = 0;
        }
        const refreshCells = (cells, lake) => {
            const current = Number(lake.level ?? lake.surface ?? hydrology.sea);
            for (let cursor = 0; cursor < cells.length; cursor++) {
                const index = cells[cursor];
                if (channel[index]) continue;
                const isWet = heights[index] < current - 1e-9 ? 1 : 0;
                if (water[index] !== isWet) waterMaskChanged = true;
                water[index] = isWet;
                if (!isWet) continue;
                lake.area += 1;
                lake.waterCells += 1;
                lake.maxDepth = Math.max(lake.maxDepth, current - heights[index]);
            }
        };
        for (const lake of lakes) {
            const cells = lakeCellsById?.[lake.id];
            if (cells) { refreshCells(cells, lake); continue; }
            for (let index = 0; index < n; index++) {
                if (lakeBasin[index] !== lake.id || channel[index]) continue;
                const current = Number(lake.level ?? lake.surface ?? hydrology.sea);
                const isWet = heights[index] < current - 1e-9 ? 1 : 0;
                if (water[index] !== isWet) waterMaskChanged = true;
                water[index] = isWet;
                if (!isWet) continue;
                lake.area += 1;
                lake.waterCells += 1;
                lake.maxDepth = Math.max(lake.maxDepth, current - heights[index]);
            }
        }
    }
    // A shallow lake edge is a real wetland, even above sea level. This is
    // deliberately local to the current shoreline and disappears when the
    // level drops; it is not a new global biome pass. Only the lake's own
    // basin cells are visited, not the whole map.
    const refreshShore = (cells, changedRef) => {
        for (let cursor = 0; cursor < cells.length; cursor++) {
            const index = cells[cursor];
            if (!water[index]) continue;
            const lake = lakes[lakeBasin[index]];
            if (!lake) continue;
            const level = Number(lake.level ?? lake.surface ?? hydrology.sea);
            const x = index % width, y = (index / width) | 0;
            for (let oy = -1; oy <= 1; oy++) {
                for (let ox = -1; ox <= 1; ox++) {
                    if (!ox && !oy) continue;
                    const nx = x + ox, ny = y + oy;
                    if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
                    const neighbour = ny * width + nx;
                    if (water[neighbour] || channel[neighbour] || lakeBasin[neighbour] >= 0) continue;
                    if (wet[neighbour]) continue;
                    if (hydrology.slope[neighbour] > 0.42) continue;
                    if (heights[neighbour] > level + 0.014) continue;
                    wet[neighbour] = heights[neighbour] < level + 0.006 ? 1 : 2;
                    changedRef.value = true;
                    // The classification loop below visits lake basins only.
                    // A shore cell outside every basin gets its wetland class
                    // here, matching the old full-map classification pass.
                    if (type[neighbour] === WATER_TYPE_CODES.none) {
                        type[neighbour] = wetlandTypeCode(wet[neighbour], hydrology.moisture[neighbour], heights[neighbour] - hydrology.sea);
                    }
                    // Seasonal calls recount the whole map below; the initial
                    // build can keep its classification count incrementally.
                    if (initial) hydrology.counts.wetlandCells += 1;
                }
            }
        }
    };
    const changed = { value: false };
    if (lakeCellsById) {
        for (const lake of lakes) {
            const cells = lakeCellsById[lake.id];
            if (cells) refreshShore(cells, changed);
        }
    } else {
        for (let index = 0; index < n; index++) {
            if (!water[index] || lakeBasin[index] < 0) continue;
            refreshShore([index], changed);
        }
    }
    // Reclassify only lake basin cells. Base classes are restored first, so a
    // lake that dries out becomes ordinary ground again; shore cells outside
    // the basin were classified while they were painted above.
    if (lakeCellsById) {
        for (const lake of lakes) {
            const cells = lakeCellsById[lake.id];
            if (!cells) continue;
            for (let cursor = 0; cursor < cells.length; cursor++) {
                const index = cells[cursor];
                if (channel[index]) continue;
                const typeCode = water[index] ? lakeTypeCode(lake)
                    : wet[index] ? wetlandTypeCode(wet[index], hydrology.moisture[index], heights[index] - hydrology.sea)
                        : WATER_TYPE_CODES.none;
                if (type[index] !== typeCode) { type[index] = typeCode; changed.value = true; }
            }
        }
    } else {
        for (let index = 0; index < n; index++) {
            const id = lakeBasin[index];
            if (id < 0) continue;
            if (channel[index]) continue;
            const lake = lakes[id];
            if (!lake) continue;
            const typeCode = water[index] ? lakeTypeCode(lake)
                : wet[index] ? wetlandTypeCode(wet[index], hydrology.moisture[index], heights[index] - hydrology.sea)
                    : WATER_TYPE_CODES.none;
            if (type[index] !== typeCode) { type[index] = typeCode; changed.value = true; }
        }
    }
    if (refreshDistance && waterMaskChanged) recomputeWaterDistance(hydrology);
    if (!initial) {
        let lakeCells = 0, wetlandCells = 0;
        for (let index = 0; index < n; index++) {
            if (water[index] && lakeBasin[index] >= 0) lakeCells++;
            if (wet[index] && !water[index]) wetlandCells++;
        }
        hydrology.counts.lakeCells = lakeCells;
        hydrology.counts.wetlandCells = wetlandCells;
    }
    for (const lake of lakes) {
        lake.area = lake.area || 0;
        lake.maxDepth = Math.round((lake.maxDepth || 0) * 1000) / 1000;
        lake.surface = Math.round((Number(lake.level ?? lake.surface ?? hydrology.sea)) * 1000) / 1000;
        lake.dried = lake.area === 0;
        const outletHeight = Number(lake.outletHeight);
        const hasOutlet = Boolean(lake.outlet && lake.outlet.kind !== "basin" && lake.outlet.kind !== "none");
        lake.spilling = hasOutlet && Number.isFinite(outletHeight)
            && Number(lake.level) >= outletHeight - 1e-5
            && (Number(lake.spill) > 1e-5 || Number(lake.level) > outletHeight + 1e-5);
        lake.spill = lake.spilling ? Math.max(Number(lake.spill) || 0, Number(lake.level) - outletHeight) : 0;
        lake.closed = !hasOutlet;
        lake.fish = lake.area === 0 ? 0 : Math.round(clamp(0.12 + lake.area / 900 + lake.maxDepth * 1.2
            - clamp01(lake.salinity) * 0.42, 0.02, 0.9) * 100) / 100;
    }
    if (waterMaskChanged) changed.value = true;
    const previousRevision = Number(hydrology.waterRevision) || 0;
    if (changed.value || !previousRevision) hydrology.waterRevision = previousRevision + 1;
    return hydrology;
}

const FLOW_BUCKETS = 160;
let flowScratch = null;
let baseHydrologyCache = null;

function flowScratchFor(n) {
    if (!flowScratch || flowScratch.order.length !== n) {
        flowScratch = {
            bucketOf: new Uint8Array(n),
            bucketCount: new Int32Array(FLOW_BUCKETS),
            bucketStart: new Int32Array(FLOW_BUCKETS),
            writeCursor: new Int32Array(FLOW_BUCKETS),
            order: new Int32Array(n),
        };
    }
    return flowScratch;
}

// The base grid is immutable until a seasonal update runs. Loading the same
// realm (same seed, options and source arrays) only needs an independent copy
// of that base, not another full generation sweep. Copying typed arrays also
// keeps the live grid free to mutate without touching the cached base.
const MUTABLE_HYDROLOGY_VIEWS = new Set([
    'water', 'type', 'wet', 'waterDistance',
]);
function cloneHydrology(source) {
    const out = { ...source };
    // Terrain, flow, channel and classification snapshots are read-only after
    // the build. Sharing them with the cached base avoids copying roughly a
    // dozen full-map arrays on every load, while the arrays a seasonal update
    // actually edits still get their own copy.
    for (const key of Object.keys(out)) {
        if (ArrayBuffer.isView(out[key]) && MUTABLE_HYDROLOGY_VIEWS.has(key)) out[key] = out[key].slice();
    }
    out.rivers = source.rivers.map(river => ({ ...river, ...(river.outlet ? { outlet: { ...river.outlet } } : {}) }));
    out.springs = source.springs.map(spring => ({ ...spring }));
    out.waterfalls = source.waterfalls.map(fall => ({ ...fall }));
    out.lakes = source.lakes.map(lake => ({
        ...lake,
        ...(lake.centre ? { centre: { ...lake.centre } } : {}),
        ...(lake.outlet ? { outlet: { ...lake.outlet } } : {}),
        ...(lake.outletPoint ? { outletPoint: { ...lake.outletPoint } } : {}),
    }));
    out.lakeCells = source.lakeCells.map(cells => (cells ? cells.slice() : cells));
    out.lakeInflowEdges = source.lakeInflowEdges ? source.lakeInflowEdges.map(edge => edge.slice()) : source.lakeInflowEdges;
    out.seaComponents = source.seaComponents ? source.seaComponents.slice() : source.seaComponents;
    out.counts = { ...source.counts };
    return out;
}

/**
 * Build the one derived hydrology grid for a realm.
 *
 * `riverPaths` are the carved pixel paths from terrain generation. They mark the
 * actual channels, so the drainage hierarchy can never invent a river where the
 * renderer shows dry hillside. Flow accumulation itself is computed on the tile
 * height field with a steepest-descent D8 network and a linear height-bucket
 * sweep, which keeps even a colossal world in a single bounded pass.
 */
export function buildHydrology({
    seed = 1, width = 1, height = 1, sea = 0.33, climate = 'temperate',
    heights = null, moistures = null, temperatures = null,
    resolution = 1, pixW = 0, pixH = 0, riverPaths = [],
} = {}) {
    const W = Math.max(1, Math.floor(number(width, 1)));
    const H = Math.max(1, Math.floor(number(height, 1)));
    const n = W * H;
    const worldSeed = Math.max(1, Math.floor(number(seed, 1)));
    const seaLevel = clamp01(sea);
    const res = Math.max(1, Math.floor(number(resolution, 1)));
    const cacheKey = [worldSeed, W, H, res, seaLevel.toFixed(4), climate, pixW, pixH].join('|');
    const cached = baseHydrologyCache;
    if (cached
        && cached.key === cacheKey
        && cached.heights === heights
        && cached.moistures === moistures
        && cached.temperatures === temperatures
        && cached.riverPaths === riverPaths) {
        return cloneHydrology(cached.hydrology);
    }
    const heightGrid = new Float32Array(n);
    const moistureGrid = new Float32Array(n);
    const temperatureGrid = new Float32Array(n);
    const slope = new Float32Array(n);

    const halfRes = res >> 1;
    const exactSource = pixW === W * res && pixH === H * res;
    const water = new Uint8Array(n);
    if (exactSource) {
        // The generated terrain is exactly one source pixel per tile cell at
        // this resolution. Fill the height/moisture/temperature grids, the sea
        // mask and the relief slope in one pass; slope can read the source
        // neighbours directly instead of waiting for a second whole-grid walk.
        for (let y = 0; y < H; y++) {
            const row = (y * res + halfRes) * pixW + halfRes;
            for (let x = 0; x < W; x++) {
                const index = y * W + x;
                const sampleIndex = row + x * res;
                heightGrid[index] = heights[sampleIndex] || 0;
                const moisture = moistures?.[sampleIndex] ?? 0.5;
                const temperature = temperatures?.[sampleIndex] ?? 0.55;
                moistureGrid[index] = moisture > 1 ? 1 : moisture < 0 ? 0
                    : moisture === moisture ? moisture : 0;
                temperatureGrid[index] = temperature > 1 ? 1 : temperature < 0 ? 0
                    : temperature === temperature ? temperature : 0;
                const h = heightGrid[index];
                water[index] = h < seaLevel ? 1 : 0;
                let relief = 0, delta;
                if (x > 0) {
                    delta = h - heightGrid[index - 1]; if (delta < 0) delta = -delta;
                    if (delta > relief) relief = delta;
                }
                if (x + 1 < W) {
                    delta = h - Math.fround(heights[sampleIndex + res] || 0); if (delta < 0) delta = -delta;
                    if (delta > relief) relief = delta;
                }
                if (y > 0) {
                    delta = h - heightGrid[index - W]; if (delta < 0) delta = -delta;
                    if (delta > relief) relief = delta;
                }
                if (y + 1 < H) {
                    delta = h - Math.fround(heights[sampleIndex + pixW * res] || 0); if (delta < 0) delta = -delta;
                    if (delta > relief) relief = delta;
                }
                const scaled = relief * 15;
                slope[index] = scaled === scaled ? (scaled < 0 ? 0 : scaled > 1 ? 1 : scaled) : 0;
            }
        }
    } else {
        for (let y = 0; y < H; y++) {
            const py = y * res + halfRes;
            for (let x = 0; x < W; x++) {
                const index = tileIndex(x, y, W);
                const px = x * res + halfRes;
                const inside = px >= 0 && py >= 0 && px < pixW && py < pixH;
                const sampleIndex = inside ? py * pixW + px : -1;
                heightGrid[index] = inside ? Number(heights[sampleIndex]) || 0 : 0;
                const moisture = inside ? (moistures?.[sampleIndex] ?? 0.5) : 0.5;
                const temperature = inside ? (temperatures?.[sampleIndex] ?? 0.55) : 0.55;
                moistureGrid[index] = moisture > 1 ? 1 : moisture < 0 ? 0
                    : typeof moisture === 'number' ? (moisture === moisture ? moisture : 0)
                        : Number.isFinite(Number(moisture)) ? Number(moisture) : 0;
                temperatureGrid[index] = temperature > 1 ? 1 : temperature < 0 ? 0
                    : typeof temperature === 'number' ? (temperature === temperature ? temperature : 0)
                        : Number.isFinite(Number(temperature)) ? Number(temperature) : 0;
            }
        }
        for (let y = 0; y < H; y++) {
            for (let x = 0; x < W; x++) {
                const index = y * W + x;
                const h = heightGrid[index];
                water[index] = h < seaLevel ? 1 : 0;
                let relief = 0;
                if (x > 0) relief = Math.max(relief, Math.abs(h - heightGrid[index - 1]));
                if (x + 1 < W) relief = Math.max(relief, Math.abs(h - heightGrid[index + 1]));
                if (y > 0) relief = Math.max(relief, Math.abs(h - heightGrid[index - W]));
                if (y + 1 < H) relief = Math.max(relief, Math.abs(h - heightGrid[index + W]));
                slope[index] = clamp01(relief * 15);
            }
        }
    }


    // Carved channels are rasterised from the real river paths before flow
    // routing. Their order is the authoritative network: a main path runs to
    // its mouth and each attached tributary runs into a junction already on the
    // network. The D8 pass still supplies hillslope drainage, but channel cells
    // follow this graph so a physical confluence cannot become two parallel
    // sink chains merely because the carve left a low bank beside the centre.
    const channel = new Uint8Array(n);
    // One work queue serves every BFS in this build. It starts as the path
    // graph, then is reused for the tributary, distance, component and lake
    // floods once each stage has consumed the previous contents. This keeps a
    // colossal build from allocating four full-map Int32 buffers back to back.
    const workQueue = new Int32Array(n);
    const pathNext = workQueue;
    for (const path of Array.isArray(riverPaths) ? riverPaths : []) {
        let previous = -1;
        for (const point of path || []) {
            const x = Math.floor(number(point?.x) / res);
            const y = Math.floor(number(point?.y) / res);
            if (x < 0 || y < 0 || x >= W || y >= H) continue;
            const cell = tileIndex(x, y, W);
            channel[cell] = 1;
            if (previous >= 0 && previous !== cell && pathNext[previous] === 0) {
                const dx = (cell % W) - (previous % W);
                const dy = ((cell / W) | 0) - ((previous / W) | 0);
                for (let direction = 0; direction < DIRECTIONS.length; direction++) {
                    if (DIRECTIONS[direction][0] !== dx || DIRECTIONS[direction][1] !== dy) continue;
                    if (heightGrid[cell] <= heightGrid[previous] + 1e-6) {
                        // Encode target and direction in one word; zero means no
                        // carved path. This removes a second full-map byte array
                        // and the per-build fill(-1) over the whole world.
                        pathNext[previous] = ((cell + 1) << 3) | direction;
                    }
                    break;
                }
            }
            previous = cell;
        }
    }

    // Flow direction: steepest descent on the eight-neighbour ring. Flats fall
    // to the lowest neighbour with a deterministic tie-break, otherwise become
    // a closed sink (which is exactly what a real depression is). The bucket
    // index is filled in the same pass so the height sweep needs no second
    // whole-grid read.
    const flowTarget = new Int32Array(n);
    const flowDirection = new Int8Array(n);
    const scratch = flowScratchFor(n);
    const bucketOf = scratch.bucketOf;
    const bucketCount = scratch.bucketCount;
    const bucketStart = scratch.bucketStart;
    const writeCursor = scratch.writeCursor;
    const order = scratch.order;
    bucketCount.fill(0);
    const sinks = [];
    for (let y = 0; y < H; y++) {
        for (let x = 0; x < W; x++) {
            const index = y * W + x;
            const here = heightGrid[index];
            flowTarget[index] = index;
            if (water[index]) {
                flowDirection[index] = -1;
                continue;
            }
            let bucket = (here * FLOW_BUCKETS) | 0;
            if (bucket < 0) bucket = 0;
            else if (bucket >= FLOW_BUCKETS) bucket = FLOW_BUCKETS - 1;
            bucketOf[index] = bucket;
            bucketCount[bucket]++;
            // Every tile contributes its own area and a smaller moisture weight.
            // The unit term makes flowAccum an actual upstream-area reading;
            // moisture only lets wet ground feed a reach a little faster.
            let bestHeight = here;
            let bestTarget = index;
            let bestDirection = -1;
            if (x > 0 && x + 1 < W && y > 0 && y + 1 < H) {
                // Interior tiles own all eight neighbours. Skipping the eight
                // edge tests is the same choice order and the same tie-break;
                // only the border ring needs the guarded path.
                let value = heightGrid[index + 1];
                if (value < bestHeight - 1e-6) { bestHeight = value; bestTarget = index + 1; bestDirection = 0; }
                value = heightGrid[index - 1];
                if (value < bestHeight - 1e-6) { bestHeight = value; bestTarget = index - 1; bestDirection = 1; }
                value = heightGrid[index + W];
                if (value < bestHeight - 1e-6) { bestHeight = value; bestTarget = index + W; bestDirection = 2; }
                value = heightGrid[index - W];
                if (value < bestHeight - 1e-6) { bestHeight = value; bestTarget = index - W; bestDirection = 3; }
                value = heightGrid[index + W + 1];
                if (value < bestHeight - 1e-6) { bestHeight = value; bestTarget = index + W + 1; bestDirection = 4; }
                value = heightGrid[index + W - 1];
                if (value < bestHeight - 1e-6) { bestHeight = value; bestTarget = index + W - 1; bestDirection = 5; }
                value = heightGrid[index - W + 1];
                if (value < bestHeight - 1e-6) { bestHeight = value; bestTarget = index - W + 1; bestDirection = 6; }
                value = heightGrid[index - W - 1];
                if (value < bestHeight - 1e-6) { bestHeight = value; bestTarget = index - W - 1; bestDirection = 7; }
            } else {
                if (x + 1 < W) {
                    const value = heightGrid[index + 1];
                    if (value < bestHeight - 1e-6) { bestHeight = value; bestTarget = index + 1; bestDirection = 0; }
                }
                if (x > 0) {
                    const value = heightGrid[index - 1];
                    if (value < bestHeight - 1e-6) { bestHeight = value; bestTarget = index - 1; bestDirection = 1; }
                }
                if (y + 1 < H) {
                    const value = heightGrid[index + W];
                    if (value < bestHeight - 1e-6) { bestHeight = value; bestTarget = index + W; bestDirection = 2; }
                }
                if (y > 0) {
                    const value = heightGrid[index - W];
                    if (value < bestHeight - 1e-6) { bestHeight = value; bestTarget = index - W; bestDirection = 3; }
                }
                if (x + 1 < W && y + 1 < H) {
                    const value = heightGrid[index + W + 1];
                    if (value < bestHeight - 1e-6) { bestHeight = value; bestTarget = index + W + 1; bestDirection = 4; }
                }
                if (x > 0 && y + 1 < H) {
                    const value = heightGrid[index + W - 1];
                    if (value < bestHeight - 1e-6) { bestHeight = value; bestTarget = index + W - 1; bestDirection = 5; }
                }
                if (x + 1 < W && y > 0) {
                    const value = heightGrid[index - W + 1];
                    if (value < bestHeight - 1e-6) { bestHeight = value; bestTarget = index - W + 1; bestDirection = 6; }
                }
                if (x > 0 && y > 0) {
                    const value = heightGrid[index - W - 1];
                    if (value < bestHeight - 1e-6) { bestHeight = value; bestTarget = index - W - 1; bestDirection = 7; }
                }
            }
            const networked = pathNext[index];
            const networkTarget = networked ? (networked >> 3) - 1 : -1;
            if (!water[index] && networkTarget >= 0 && networkTarget !== index) {
                flowTarget[index] = networkTarget;
                flowDirection[index] = networked & 7;
            } else if (bestDirection >= 0) {
                flowTarget[index] = bestTarget;
                flowDirection[index] = bestDirection;
            } else {
                flowDirection[index] = -1;
                sinks.push(index);
            }
        }
    }

    // Linear bucket sweep from high ground to low ground. The order is sorted
    // by height only, so it is deterministic and independent of traversal order.
    let cursor = 0;
    for (let bucket = 0; bucket < FLOW_BUCKETS; bucket++) {
        bucketStart[bucket] = cursor;
        cursor += bucketCount[bucket];
    }
    for (let bucket = 0; bucket < FLOW_BUCKETS; bucket++) writeCursor[bucket] = bucketStart[bucket];
    // Water contributes no area and always targets itself. It still receives
    // the land area that drains into it, but it never needs a slot in the
    // height order or an iteration of the accumulation walk. Leaving it out
    // keeps the same land sums and the same mouth accumulation while skipping
    // the ocean's share of two random-memory passes.
    const landCount = cursor;
    for (let index = 0; index < n; index++) {
        if (water[index]) continue;
        order[writeCursor[bucketOf[index]]++] = index;
    }

    const flowAccum = new Float32Array(n);
    for (let position = landCount - 1; position >= 0; position--) {
        const index = order[position];
        // Every land tile contributes its own area and a smaller moisture
        // weight. Deriving that weight here instead of storing another
        // full-map array keeps the same arithmetic and cuts one allocation and
        // one fill pass from a cold build.
        flowAccum[index] += Math.fround(1 + moistureGrid[index] * 0.6);
        const target = flowTarget[index];
        if (target !== index) flowAccum[target] += flowAccum[index];
    }

    // Carved trunks only cover the few source-to-sea paths. Extend the same
    // channel mask upstream through the D8 tree wherever enough contributing
    // area drains into it. These are real tributaries of the same accumulation
    // network: the reverse walk starts at a carved channel and only accepts a
    // cell whose own steepest descent reaches the current channel. There is no
    // second flow field and no arbitrary decoration on a hillside.
    const streamThreshold = Math.max(2, Math.round(W / 56));
    const channelQueue = workQueue;
    let channelHead = 0, channelTail = 0;
    for (let index = 0; index < n; index++) {
        if (channel[index]) channelQueue[channelTail++] = index;
    }
    while (channelHead < channelTail) {
        const index = channelQueue[channelHead++];
        const x = index % W, y = (index / W) | 0;
        for (let oy = -1; oy <= 1; oy++) {
            for (let ox = -1; ox <= 1; ox++) {
                if (!ox && !oy) continue;
                const nx = x + ox, ny = y + oy;
                if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
                const neighbour = ny * W + nx;
                if (channel[neighbour] || water[neighbour]) continue;
                if (flowTarget[neighbour] !== index) continue;
                if (flowAccum[neighbour] < streamThreshold) continue;
                channel[neighbour] = 1;
                channelQueue[channelTail++] = neighbour;
            }
        }
    }

    const channelIndices = [];
    for (let index = 0; index < n; index++) if (channel[index]) channelIndices.push(index);

    // Equal-height buckets can process a channel target before one of its
    // upstream cells. Repair the few ties along the channel graph from high to
    // low, so discharge and width never fall downstream. This is a bounded
    // relaxation of the same accumulation array, not a second flow model.
    const channelByHeight = channelIndices.slice().sort((a, b) => heightGrid[b] - heightGrid[a]
        || a - b);
    for (let pass = 0; pass < 2; pass++) {
        for (const index of channelByHeight) {
            const target = flowTarget[index];
            if (target < 0 || target === index || !channel[target]) continue;
            const carried = flowAccum[index] + Math.max(0, water[target] ? 0 : Math.fround(1 + moistureGrid[target] * 0.6));
            if (flowAccum[target] < carried) flowAccum[target] = carried;
        }
    }

    // One discharge reading for geometry, hierarchy, flood reach, quality
    // dilution and irrigation. The channel graph above has already replaced
    // the local D8 target on channel cells, so this is the same accumulation
    // array every reader uses, not a separate river-only calculation.
    const streamOrder = new Int8Array(n);
    const channelWidth = new Float32Array(n);
    const orderCounts = new Int32Array(8);
    for (const index of channelIndices) {
        const flow = Math.max(0, flowAccum[index]);
        channelWidth[index] = Math.min(6.4, 0.75 + Math.log2(1 + flow / 2.5) * 0.72);
    }
    // A confluence can multiply catchment area in one tile. Give the upstream
    // reach a short backwater ramp instead of a single square width jump: walk
    // from the mouth upstream and lift each cell to at most 0.55 tiles below
    // its downstream neighbour. This keeps the drawing continuous and still
    // leaves the main stem widest.
    const widthByFlow = channelIndices.slice().sort((a, b) => flowAccum[b] - flowAccum[a]
        || a - b);
    for (const index of widthByFlow) {
        const target = flowTarget[index];
        if (target < 0 || target === index || !channel[target]) continue;
        const ceiling = channelWidth[target] - 0.55;
        if (channelWidth[index] < ceiling) channelWidth[index] = ceiling;
    }
    const byFlow = channelIndices.slice().sort((a, b) => flowAccum[a] - flowAccum[b]
        || heights[b] - heights[a] || a - b);
    // The hierarchy only ever touches channel cells (a few hundred even on a
    // colossal map). Keep its three small counters sparse instead of zeroing
    // three more full-map typed arrays that would never be read elsewhere.
    const channelSlot = new Map();
    for (let slot = 0; slot < channelIndices.length; slot++) channelSlot.set(channelIndices[slot], slot);
    const best1 = new Int8Array(channelIndices.length);
    const best2 = new Int8Array(channelIndices.length);
    const upstreamCount = new Int8Array(channelIndices.length);
    let maxStreamOrder = 0, confluenceCount = 0;
    for (const index of byFlow) {
        const slot = channelSlot.get(index);
        const order = upstreamCount[slot] > 0
            ? (best1[slot] === best2[slot] ? best1[slot] + 1 : Math.max(best1[slot], best2[slot]))
            : 1;
        streamOrder[index] = order;
        if (order < orderCounts.length) orderCounts[order] += 1;
        if (order > maxStreamOrder) maxStreamOrder = order;
        if (upstreamCount[slot] >= 2) confluenceCount += 1;
        const next = flowTarget[index];
        if (next < 0 || next === index || !channel[next]) continue;
        const nextSlot = channelSlot.get(next);
        upstreamCount[nextSlot] += 1;
        if (order > best1[nextSlot]) {
            best2[nextSlot] = best1[nextSlot];
            best1[nextSlot] = order;
        } else if (order > best2[nextSlot]) {
            best2[nextSlot] = order;
        }
    }

    // Distance to the nearest water or channel, capped at six tiles. A multi-
    // source BFS is one pass and gives floodplains, wetlands and irrigation a
    // cheap local lookup instead of a per-call radius search.
    const waterDistance = new Uint8Array(n);
    // Two sequential 4-neighbour sweeps give the exact capped Manhattan
    // distance. This is the same field as the former multi-source BFS, but it
    // replaces a ring scan plus a random-access queue with two linear passes.
    // The forward sweep also seeds the source mask, so there is no separate
    // initialization pass.
    for (let y = 0; y < H; y++) {
        const row = y * W;
        for (let x = 0; x < W; x++) {
            const index = row + x;
            let distance = water[index] || channel[index] ? 0 : 255;
            if (!distance) { waterDistance[index] = 0; continue; }
            if (x > 0) {
                const left = waterDistance[index - 1];
                if (left < 6 && left + 1 < distance) distance = left + 1;
            }
            if (y > 0) {
                const above = waterDistance[index - W];
                if (above < 6 && above + 1 < distance) distance = above + 1;
            }
            waterDistance[index] = distance;
        }
    }
    for (let y = H - 1; y >= 0; y--) {
        const row = y * W;
        for (let x = W - 1; x >= 0; x--) {
            const index = row + x;
            let distance = waterDistance[index];
            if (!distance) continue;
            if (x + 1 < W) {
                const right = waterDistance[index + 1];
                if (right < 6 && right + 1 < distance) distance = right + 1;
            }
            if (y + 1 < H) {
                const below = waterDistance[index + W];
                if (below < 6 && below + 1 < distance) distance = below + 1;
            }
            waterDistance[index] = distance > 6 ? 255 : distance;
        }
    }
    const queue = workQueue;

    // River components: connected channel cells, sized by peak flow.
    const riverId = new Int16Array(n).fill(-1);
    const visitedRiver = new Uint8Array(n);
    const rivers = [];
    const riverThreshold = Math.max(5, Math.round(W / 16));
    const majorThreshold = Math.max(11, Math.round(W / 7));
    const componentQueue = workQueue;
    for (let start = 0; start < n; start++) {
        if (!channel[start] || visitedRiver[start]) continue;
        let qHead = 0, qTail = 0;
        componentQueue[qTail++] = start;
        visitedRiver[start] = 1;
        const cells = [];
        let maxFlow = 0, maxWidth = 1, maxOrder = 0, minHeight = 1, outlet = start;
        while (qHead < qTail) {
            const index = componentQueue[qHead++];
            cells.push(index);
            if (flowAccum[index] > maxFlow) maxFlow = flowAccum[index];
            if (channelWidth[index] > maxWidth) maxWidth = channelWidth[index];
            if (streamOrder[index] > maxOrder) maxOrder = streamOrder[index];
            if (heightGrid[index] < minHeight) { minHeight = heightGrid[index]; outlet = index; }
            const x = index % W, y = (index / W) | 0;
            for (let dy = -1; dy <= 1; dy++) {
                for (let dx = -1; dx <= 1; dx++) {
                    if (!dx && !dy) continue;
                    const nx = x + dx, ny = y + dy;
                    if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
                    const neighbour = tileIndex(nx, ny, W);
                    if (!channel[neighbour] || visitedRiver[neighbour]) continue;
                    visitedRiver[neighbour] = 1;
                    componentQueue[qTail++] = neighbour;
                }
            }
        }
        if (rivers.length >= WATER_LIMITS.maxRiverNetworks) continue;
        const length = cells.length;
        const grade = maxOrder >= 3 ? 'major' : maxOrder >= 2 ? 'river' : 'stream';
        const id = rivers.length;
        const name = waterNameFor(worldSeed, id, false);
        const point = { x: outlet % W, y: (outlet / W) | 0 };
        rivers.push({
            id, name, grade,
            cells: cells.length,
            length: cells.length,
            maxFlow: Math.round(maxFlow * 10) / 10,
            // Display and movement geometry derived from the same discharge:
            // a headwater brook is one tile wide, a major river up to six.
            width: Math.min(6, Math.max(1, Math.round(maxWidth))),
            order: maxOrder,
            depth: Math.round((0.35 + Math.sqrt(maxFlow) * 0.17) * 100) / 100,
            navigable: grade !== 'stream' && maxFlow >= riverThreshold * 2,
            outlet: point,
            mouthType: water[outlet] ? 'sea' : waterDistance[outlet] <= 1 ? 'lake' : 'basin',
            mouthKind: water[outlet] ? 'SEA MOUTH' : waterDistance[outlet] <= 1 ? 'LAKE MOUTH' : 'INLAND BASIN',
        });
        for (const index of cells) riverId[index] = id;
    }

    // Water bodies: border-connected water is the sea, enclosed water is a
    // lake. Every lake also gets a potential basin, its lowest rim, and the
    // actual downstream target of that rim. The basin can extend above the
    // current shoreline, which is what lets a level rise later flood real low
    // ground instead of painting a new lake from nowhere.
    const waterComponent = new Int32Array(n).fill(-1);
    const visitedWater = visitedRiver;
    visitedWater.fill(0);
    const lakes = [];
    const seaComponents = [];
    // Border-connected sea is the overwhelming majority of water cells. Fill
    // it in horizontal spans instead of one queue entry per ocean tile, then
    // sort the few parts back into their row-major discovery order. Enclosed
    // water still uses the original BFS below, so lake seed-cell order and all
    // lake geometry stay byte-identical.
    const fillSea = (start) => {
        const stack = [];
        let cells = 0, maxDepth = 0, min = start;
        const pushSpan = (y, index) => {
            const row = y * W;
            let left = index, right = index;
            while (left > row && water[left - 1]) left--;
            while (right + 1 < row + W && water[right + 1]) right++;
            let fresh = false;
            for (let i = left; i <= right; i++) {
                if (!visitedWater[i]) { fresh = true; break; }
            }
            if (!fresh) return -1;
            for (let i = left; i <= right; i++) {
                if (visitedWater[i]) continue;
                visitedWater[i] = 1;
                waterComponent[i] = -2;
                cells++;
                if (i < min) min = i;
                const depth = seaLevel - heightGrid[i];
                if (depth > maxDepth) maxDepth = depth;
            }
            stack.push(left, right, y);
            return right - row;
        };
        pushSpan((start / W) | 0, start);
        while (stack.length) {
            const y = stack.pop(), right = stack.pop(), left = stack.pop();
            const startX = left - y * W, endX = right - y * W;
            for (const nextY of [y - 1, y + 1]) {
                if (nextY < 0 || nextY >= H) continue;
                const row = nextY * W;
                let x = startX;
                while (x <= endX) {
                    const index = row + x;
                    if (!water[index] || visitedWater[index]) { x++; continue; }
                    const end = pushSpan(nextY, index);
                    x = end >= 0 ? end + 1 : x + 1;
                }
            }
        }
        return { cells, depth: maxDepth, min };
    };
    for (let x = 0; x < W; x++) {
        if (water[x] && !visitedWater[x]) seaComponents.push(fillSea(x));
        const bottom = (H - 1) * W + x;
        if (water[bottom] && !visitedWater[bottom]) seaComponents.push(fillSea(bottom));
    }
    for (let y = 1; y < H - 1; y++) {
        const left = y * W, right = left + W - 1;
        if (water[left] && !visitedWater[left]) seaComponents.push(fillSea(left));
        if (water[right] && !visitedWater[right]) seaComponents.push(fillSea(right));
    }
    seaComponents.sort((a, b) => a.min - b.min);
    for (const part of seaComponents) delete part.min;
    for (let start = 0; start < n; start++) {
        if (!water[start] || visitedWater[start]) continue;
        let qHead = 0, qTail = 0;
        componentQueue[qTail++] = start;
        visitedWater[start] = 1;
        let touchesBorder = false, maxDepth = 0;
        let centreX = 0, centreY = 0;
        while (qHead < qTail) {
            const index = componentQueue[qHead++];
            const x = index % W, y = (index / W) | 0;
            centreX += x; centreY += y;
            if (x === 0 || y === 0 || x === W - 1 || y === H - 1) touchesBorder = true;
            maxDepth = Math.max(maxDepth, seaLevel - heightGrid[index]);
            if (x + 1 < W) {
                const neighbour = index + 1;
                if (water[neighbour] && !visitedWater[neighbour]) {
                    visitedWater[neighbour] = 1; componentQueue[qTail++] = neighbour;
                }
            }
            if (x > 0) {
                const neighbour = index - 1;
                if (water[neighbour] && !visitedWater[neighbour]) {
                    visitedWater[neighbour] = 1; componentQueue[qTail++] = neighbour;
                }
            }
            if (y + 1 < H) {
                const neighbour = index + W;
                if (water[neighbour] && !visitedWater[neighbour]) {
                    visitedWater[neighbour] = 1; componentQueue[qTail++] = neighbour;
                }
            }
            if (y > 0) {
                const neighbour = index - W;
                if (water[neighbour] && !visitedWater[neighbour]) {
                    visitedWater[neighbour] = 1; componentQueue[qTail++] = neighbour;
                }
            }
        }
        const size = qTail;
        if (touchesBorder) {
            // Defensive fallback: every border-connected component was already
            // filled above, so this branch only protects future mask changes.
            seaComponents.push({ cells: size, depth: maxDepth });
            for (let cursor = 0; cursor < size; cursor++) waterComponent[componentQueue[cursor]] = -2;
        } else if (size >= 4) {
            const lakeId = lakes.length;
            if (lakeId < WATER_LIMITS.lakes) {
                const seedCells = componentQueue.slice(0, size);
                lakes.push({
                    id: lakeId,
                    name: waterNameFor(worldSeed, lakeId + 3, true),
                    area: size,
                    maxDepth: Math.round(maxDepth * 1000) / 1000,
                    surface: Math.round(seaLevel * 1000) / 1000,
                    level: seaLevel,
                    salinity: 0,
                    pollution: 0,
                    fish: Math.round(Math.min(0.9, 0.3 + size / 900 + maxDepth * 1.2) * 100) / 100,
                    centre: {
                        x: Math.round(centreX / size),
                        y: Math.round(centreY / size),
                    },
                    highland: false,
                    seedCells,
                });
                for (let cursor = 0; cursor < size; cursor++) waterComponent[componentQueue[cursor]] = lakeId;
            }
        } else {
            for (let cursor = 0; cursor < size; cursor++) waterComponent[componentQueue[cursor]] = -3;
        }
    }

    // Give every lake one potential basin and one traced outlet. The lowest
    // boundary cell is the rim; water below that rim is storage, while water
    // above it spills through the existing D8 target.
    const lakeBasin = new Int16Array(n).fill(-1);
    const lakeCellsById = [];
    const lakeGeometry = (lake) => {
        const seedCells = lake.seedCells || [];
        for (const index of seedCells) {
            lakeBasin[index] = lake.id;
        }
        let spillHeight = 1, outletIndex = -1, outletComponent = -1;
        const considerBoundary = (index) => {
            if (index < 0 || index >= n || lakeBasin[index] === lake.id) return;
            if (waterComponent[index] === -2) return;
            if (heightGrid[index] < spillHeight) {
                spillHeight = heightGrid[index];
                outletIndex = index;
                outletComponent = waterComponent[index];
            }
        };
        for (const index of seedCells) {
            const x = index % W, y = (index / W) | 0;
            for (let oy = -1; oy <= 1; oy++) {
                for (let ox = -1; ox <= 1; ox++) {
                    if (!ox && !oy) continue;
                    const nx = x + ox, ny = y + oy;
                    if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
                    considerBoundary(ny * W + nx);
                }
            }
        }
        if (outletIndex < 0) {
            spillHeight = 1;
            outletIndex = lake.centre.y * W + lake.centre.x;
        }
        // Expand through connected ground below the rim, stopping at the sea,
        // another lake and every channel. The channel is the outlet, not lake
        // storage, so a low valley downstream is never absorbed into the lake.
        let qHead = 0, qTail = 0;
        for (const index of seedCells) componentQueue[qTail++] = index;
        let floor = 1;
        while (qHead < qTail) {
            const index = componentQueue[qHead++];
            floor = Math.min(floor, heightGrid[index]);
            const x = index % W, y = (index / W) | 0;
            for (let oy = -1; oy <= 1; oy++) {
                for (let ox = -1; ox <= 1; ox++) {
                    if (!ox && !oy) continue;
                    const nx = x + ox, ny = y + oy;
                    if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
                    const neighbour = ny * W + nx;
                    if (lakeBasin[neighbour] >= 0) continue;
                    if (waterComponent[neighbour] === -2) continue;
                    if (waterComponent[neighbour] >= 0 && waterComponent[neighbour] !== lake.id) continue;
                    if (channel[neighbour]) continue;
                    if (heightGrid[neighbour] >= spillHeight - 1e-7) continue;
                    lakeBasin[neighbour] = lake.id;
                    floor = Math.min(floor, heightGrid[neighbour]);
                    componentQueue[qTail++] = neighbour;
                }
            }
        }
        let outlet = traceLakeOutlet(outletIndex, flowTarget, waterComponent, channel, W, H, lake.id);
        // Some carved basins have no D8 path to a channel because the local
        // depression is real. If a genuine river channel at or below the rim
        // is close enough to be the lake's drainage, connect to that existing
        // reach rather than inventing a second river. Only the outlet target is
        // added; river cells, ordering and flow still come from the shared grid.
        if (outlet.kind === "basin" || outlet.kind === "none") {
            let best = -1, bestDistance = Infinity;
            const cx = lake.centre.x, cy = lake.centre.y;
            for (const index of channelIndices) {
                if (heightGrid[index] > spillHeight + 0.004) continue;
                const dx = (index % W) - cx, dy = ((index / W) | 0) - cy;
                const distance = Math.hypot(dx, dy);
                if (distance > 9 || distance >= bestDistance) continue;
                bestDistance = distance;
                best = index;
            }
            if (best >= 0) outlet = { kind: "river", index: best };
        }
        let currentLevel = clamp(number(lake.level ?? lake.surface ?? seaLevel), 0, 1);
        // The geometry rim uses all eight neighbours while the candidate scan
        // used four. A diagonal low outlet can therefore be lower than the
        // candidate estimate; cap the initial highland surface so a tarn does
        // not start perched above the rim that actually drains it.
        if (lake.highland && Number.isFinite(spillHeight)) currentLevel = Math.min(currentLevel, spillHeight - 0.001);
        let area = 0, maxDepth = 0;
        for (let cursor = 0; cursor < qTail; cursor++) {
            const index = componentQueue[cursor];
            if (channel[index]) continue;
            const isWet = heightGrid[index] < currentLevel;
            water[index] = isWet ? 1 : 0;
            floor = Math.min(floor, heightGrid[index]);
            if (!isWet) continue;
            area += 1;
            maxDepth = Math.max(maxDepth, currentLevel - heightGrid[index]);
        }
        lake.area = area;
        lake.maxDepth = Math.round(maxDepth * 1000) / 1000;
        lake.surface = Math.round(currentLevel * 1000) / 1000;
        lake.floor = Math.round(floor * 1000) / 1000;
        lake.outletHeight = Math.round(spillHeight * 1000) / 1000;
        lake.outlet = outlet;
        lake.outletPoint = outletIndex >= 0 ? { x: outletIndex % W, y: (outletIndex / W) | 0 } : { ...lake.centre };
        lake.closed = outlet.kind === 'basin' || outlet.kind === 'none';
        lake.fish = Math.round(Math.min(0.9, 0.18 + area / 900 + maxDepth * 1.2
            + (lake.highland ? 0.08 : 0)) * (1 - clamp01(lake.salinity) * 0.65) * 100) / 100;
        for (let cursor = 0; cursor < qTail; cursor++) {
            waterComponent[componentQueue[cursor]] = lake.id;
        }
        lakeCellsById[lake.id] = componentQueue.slice(0, qTail);
        delete lake.seedCells;
    };
    for (const lake of lakes) lakeGeometry(lake);

    // Highland tarns: only a real closed sink with enough catchment and a
    // rim that can hold water becomes a lake. A flat plain or a mountain peak
    // has no ponded basin and is left dry. The scan is bounded by the lake
    // budget and runs once at world load; the sink list removes a second
    // whole-map pass after flow direction is known.
    const highlandCandidates = [];
    // Highland clusters are at most 48 cells and at most 16 candidates. Mark
    // only those visited cells instead of allocating and zeroing a full-map
    // stamp array on every build.
    const clusterMark = new Map();
    let clusterStamp = 0;
    for (const index of sinks) {
        if (lakes.length + highlandCandidates.length >= WATER_LIMITS.lakes) break;
        if (highlandCandidates.length >= 16) break;
        if (water[index] || channel[index]) continue;
        const height = heightGrid[index];
        if (height < seaLevel + 0.018 || height > 0.92) continue;
        if (slope[index] > 0.32 || moistureGrid[index] < (climate === 'arid' ? 0.52 : 0.4)) continue;
        if (flowAccum[index] < 6) continue;
        const x = index % W, y = (index / W) | 0;
        // A tarn needs a small ponded floor, not a single noise pit.
        const cluster = [index];
        const stamp = ++clusterStamp;
        clusterMark.set(index, stamp);
        let tooLarge = false;
        for (let c = 0; c < cluster.length; c++) {
            if (cluster.length > 48) { tooLarge = true; break; }
            const cell = cluster[c];
            const cx = cell % W, cy = (cell / W) | 0;
            for (let d = 0; d < 4; d++) {
                const nx = cx + DIRECTIONS[d][0], ny = cy + DIRECTIONS[d][1];
                if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
                const neighbour = ny * W + nx;
                if (clusterMark.get(neighbour) === stamp || water[neighbour] || channel[neighbour]) continue;
                if (heightGrid[neighbour] > height + 0.004) continue;
                clusterMark.set(neighbour, stamp); cluster.push(neighbour);
            }
        }
        if (tooLarge || cluster.length < 5) continue;
        let rimHeight = 1, rimIndex = -1;
        for (const cell of cluster) {
            const cx = cell % W, cy = (cell / W) | 0;
            for (let d = 0; d < 4; d++) {
                const nx = cx + DIRECTIONS[d][0], ny = cy + DIRECTIONS[d][1];
                if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
                const neighbour = ny * W + nx;
                if (clusterMark.get(neighbour) === stamp || water[neighbour] || channel[neighbour]) continue;
                if (heightGrid[neighbour] < rimHeight) { rimHeight = heightGrid[neighbour]; rimIndex = neighbour; }
            }
        }
        if (rimIndex < 0 || rimHeight <= height + 0.005 || rimHeight > height + 0.12) continue;
        const level = Math.min(rimHeight - 0.001, height + 0.006 + moistureGrid[index] * 0.006);
        if (level <= height + 0.001) continue;
        if (lakes.some(entry => Math.hypot(entry.centre.x - x, entry.centre.y - y) < 7)) continue;
        const candidate = { x, y, index, height, cluster, rimHeight, rimIndex, level };
        highlandCandidates.push(candidate);
    }
    highlandCandidates.sort((a, b) => (b.level - b.height) * 20 + flowAccum[b.index] * 0.01
        - ((a.level - a.height) * 20 + flowAccum[a.index] * 0.01) || a.y - b.y || a.x - b.x);
    const highlandWaterCells = [];
    for (const candidate of highlandCandidates.slice(0, 8)) {
        if (lakes.length >= WATER_LIMITS.lakes) break;
        if (candidate.cluster.some(cell => lakeBasin[cell] >= 0)) continue;
        if (lakes.some(entry => Math.hypot(entry.centre.x - candidate.x, entry.centre.y - candidate.y) < 6)) continue;
        const id = lakes.length;
        const lake = {
            id,
            name: waterNameFor(worldSeed, id + 31, true),
            area: 0,
            maxDepth: 0,
            surface: candidate.level,
            level: candidate.level,
            salinity: 0,
            pollution: 0,
            fish: 0.1,
            centre: { x: candidate.x, y: candidate.y },
            highland: true,
            seedCells: candidate.cluster,
            outletHeight: candidate.rimHeight,
            outletHint: candidate.rimIndex,
        };
        // Mark the whole candidate floor; water below the initial level is set
        // by the geometry pass. The D8 target is already flowing into this sink.
        lakes.push(lake);
        lakeGeometry(lake);
        if (lake.area < 4) {
            // A candidate that cannot hold even a small pond is a dry hollow,
            // not a decorative lake. Release its derived cells and keep it off
            // the map; the next candidate reuses the id deterministically.
            for (let index = 0; index < n; index++) {
                if (lakeBasin[index] !== id) continue;
                lakeBasin[index] = -1;
                waterComponent[index] = -1;
                water[index] = 0;
            }
            lakes.pop();
            lakeCellsById[id] = undefined;
            continue;
        }
        for (const cell of candidate.cluster) {
            water[cell] = heightGrid[cell] < lake.level ? 1 : 0;
            if (water[cell]) highlandWaterCells.push(cell);
        }
    }
    // Only a new tarn changes the water mask after the first distance BFS.
    // A local source update is equivalent to a full rebuild and much smaller
    // than touching every tile in the realm again.
    if (highlandWaterCells.length) {
        extendWaterDistance({ width: W, height: H, water, waterDistance, waterQueue: workQueue }, highlandWaterCells);
    }
    for (const river of rivers) {
        const outlet = tileIndex(river.outlet.x, river.outlet.y, W);
        if (water[outlet]) river.mouthType = 'sea';
        else if (waterComponent[outlet] >= 0 || waterDistance[outlet] <= 1) river.mouthType = 'lake';
        else river.mouthType = 'basin';
        river.mouthKind = river.mouthType === 'sea' ? 'SEA MOUTH' : river.mouthType === 'lake' ? 'LAKE MOUTH' : 'INLAND BASIN';
    }

    // Cache the channel/basin edges that feed each lake. The seasonal balance
    // used to scan every tile four times a year just to rediscover these few
    // boundary cells; the set is immutable for the life of the grid.
    const lakeInflowEdges = [];
    // Base water classes, wetlands and river overrides all need the same
    // per-tile inputs, and the waterfall candidates and headline counts do not
    // change once they are read. One raster pass keeps a colossal build from
    // walking the whole grid four separate times.
    const type = new Uint8Array(n);
    const wet = new Uint8Array(n);
    const code = WATER_TYPE_CODES;
    const waterfalls = [];
    let riverCells = 0, lakeCells = 0, wetlandCells = 0;
    for (let y = 0; y < H; y++) {
        const row = y * W;
        for (let x = 0; x < W; x++) {
            const index = row + x;
            const isChannel = channel[index] === 1;
            const isWater = water[index] === 1;
            if (isWater) {
                const depth = seaLevel - heightGrid[index];
                const component = waterComponent[index];
                if (component === -2) {
                    type[index] = depth > 0.07 ? code['deep-ocean'] : depth > 0.025 ? code.ocean : code['shallow-sea'];
                } else if (component >= 0 && component < lakes.length) {
                    const lake = lakes[component];
                    type[index] = lake.area <= 10 && lake.maxDepth <= 0.035 ? code.pond
                        : lake.area > 320 || lake.maxDepth > 0.1 ? code['inland-sea']
                            : lake.maxDepth > 0.045 && lake.area > 12 ? code['deep-lake'] : code.lake;
                } else {
                    type[index] = depth > 0.05 ? code['deep-lake'] : code.lake;
                }
            } else {
                // Wetlands and floodplains: low, wet, slowly drained ground near water.
                const above = heightGrid[index] - seaLevel;
                if (above <= 0.085) {
                    const m = moistureGrid[index];
                    const relief = slope[index];
                    const near = waterDistance[index];
                    const flat = relief < 0.42;
                    if (m > 0.74 && above < 0.065 && flat) wet[index] = 3;
                    else if (near <= 2 && above < 0.05 && flat) wet[index] = 1;
                    else if (m > 0.68 && above < 0.075 && relief < 0.3) wet[index] = 2;
                }
            }
            if (wet[index]) {
                const above = heightGrid[index] - seaLevel;
                type[index] = wet[index] === 3
                    ? (above < 0.02 ? code.bog : code.swamp)
                    : wet[index] === 2
                        ? (moistureGrid[index] > 0.8 ? code.fen : code.marsh)
                        : code.floodplain;
            }
            if (isChannel) {
                riverCells++;
                if (!isWater) {
                    const target = flowTarget[index];
                    if (target !== index) {
                        const drop = heightGrid[index] - heightGrid[target];
                        if (drop >= 0.030) {
                            waterfalls.push({ x, y, drop: Math.round(drop * 1000) / 1000, index, flow: Math.round(flowAccum[index] * 10) / 10 });
                        }
                    }
                }
            }
            if (isWater && waterComponent[index] >= 0) lakeCells++;
            if (wet[index]) wetlandCells++;
            const basinId = lakeBasin[index];
            if (basinId >= 0 && isChannel) {
                for (let d = 0; d < DIRECTIONS.length; d++) {
                    const nx = x + DIRECTIONS[d][0];
                    const ny = y + DIRECTIONS[d][1];
                    if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
                    if (lakeBasin[nx + ny * W] !== basinId) continue;
                    lakeInflowEdges.push([basinId, index]);
                    break;
                }
            }
        }
    }
    const baseWet = wet.slice();

    // Rivers override the base classes, with delta/estuary mouths and dry upper
    // courses distinguished from the wetted lower reach. Only a few hundred
    // cells carry a channel, so this is a short pass rather than another
    // whole-map branch in the base classification loop.
    for (const index of channelIndices) {
        const x = index % W, y = (index / W) | 0;
        if (water[index]) {
            let nextToSea = false, nextToLake = false;
            for (let d = 0; d < 4; d++) {
                const nx = x + DIRECTIONS[d][0];
                const ny = y + DIRECTIONS[d][1];
                if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
                const neighbour = nx + ny * W;
                if (!water[neighbour]) continue;
                if (waterComponent[neighbour] === -2) nextToSea = true;
                else if (waterComponent[neighbour] >= 0) nextToLake = true;
            }
            const river = riverId[index] >= 0 ? rivers[riverId[index]] : null;
            if (nextToSea) type[index] = code.estuary;
            else if (nextToLake) type[index] = code.delta;
            else if (river?.grade === 'major') type[index] = code['major-river'];
            else if (river?.grade === 'river') type[index] = code.river;
            else if (river && river.maxFlow >= streamThreshold) type[index] = code['minor-river'];
            else if (river) type[index] = code.brook;
            else type[index] = code.stream;
        } else if (wet[index]) {
            const above = heightGrid[index] - seaLevel;
            type[index] = wet[index] === 3
                ? (above < 0.02 ? code.bog : code.swamp)
                : wet[index] === 2
                    ? (moistureGrid[index] > 0.8 ? code.fen : code.marsh)
                    : code.floodplain;
        } else {
            type[index] = code['dry-channel'];
        }
    }

    // Springs: high, wet, sloping ground. The scan is strided and the candidate
    // count is bounded, so this never becomes a whole-map per-year search.
    const springs = [];
    const springIndex = new Int16Array(n).fill(-1);
    const waterfallIndex = new Int16Array(n).fill(-1);
    const stride = Math.max(3, Math.round(W / 44));
    const springCandidates = [];
    for (let y = 1; y < H - 1; y += stride) {
        for (let x = 1; x < W - 1; x += stride) {
            const index = tileIndex(x, y, W);
            if (water[index] || channel[index] || wet[index]) continue;
            const above = heightGrid[index] - seaLevel;
            if (above < 0.04 || above > 0.34) continue;
            if (slope[index] < 0.12 || slope[index] > 0.9) continue;
            if (moistureGrid[index] < 0.45) continue;
            const score = moistureGrid[index] * 0.75 + slope[index] * 0.4
                + 0.2 - Math.abs(above - 0.16) * 0.6;
            if (unit(worldSeed, x, y, 101) > 0.16 + score * 0.34) continue;
            springCandidates.push({ x, y, index, score });
        }
    }
    springCandidates.sort((a, b) => b.score - a.score || a.y - b.y || a.x - b.x);
    for (const candidate of springCandidates) {
        if (springs.length >= WATER_LIMITS.springs) break;
        if (springs.some(entry => Math.hypot(entry.x - candidate.x, entry.y - candidate.y) < 5)) continue;
        springs.push({
            x: candidate.x, y: candidate.y,
            name: waterNameFor(worldSeed, springs.length + 17, true),
            flow: Math.round((1.4 + candidate.score * 4) * 10) / 10,
        });
        springIndex[candidate.index] = springs.length - 1;
        type[candidate.index] = code.spring;
    }

    // Waterfalls: real drops on a channel, not decoration on flat ground.
    waterfalls.sort((a, b) => (b.drop * (1 + b.flow / 30)) - (a.drop * (1 + a.flow / 30)) || a.y - b.y || a.x - b.x);
    const chosenFalls = [];
    for (const fall of waterfalls) {
        if (chosenFalls.length >= WATER_LIMITS.waterfalls) break;
        if (chosenFalls.some(entry => Math.hypot(entry.x - fall.x, entry.y - fall.y) < 4)) continue;
        chosenFalls.push({ x: fall.x, y: fall.y, drop: fall.drop, flow: fall.flow });
        waterfallIndex[fall.index] = chosenFalls.length - 1;
        type[fall.index] = code.waterfall;
    }

    const baseType = type.slice();

    const hydrology = {
        version: WATER_GRID_VERSION,
        seed: worldSeed,
        width: W, height: H, sea: seaLevel, climate,
        heights: heightGrid,
        moisture: moistureGrid,
        temperature: temperatureGrid,
        slope,
        water,
        type,
        channel,
        wet,
        waterDistance,
        flowAccum,
        flowDirection,
        flowTarget,
        channelWidth,
        streamOrder,
        orderCounts,
        maxStreamOrder,
        confluenceCount,
        riverId,
        waterComponent,
        lakeInflowEdges,
        rivers,
        lakes,
        springs,
        waterfalls,
        springIndex,
        waterfallIndex,
        seaComponents,
        streamThreshold,
        riverThreshold,
        majorThreshold,
        lakeBasin,
        lakeCells: lakeCellsById,
        baseWet,
        baseType,
        counts: {
            rivers: rivers.length,
            riverCells,
            lakes: lakes.length,
            lakeCells,
            springs: springs.length,
            waterfalls: chosenFalls.length,
            wetlandCells,
        },
        key: [worldSeed, W, H, res, seaLevel.toFixed(4), climate].join('|'),
    };
    // Apply the initial levels after the static classes exist. This also sets
    // the lake shoreline wetlands and the one distance field every consumer
    // reads, so the first frame already agrees with the survey.
    applyLakeLevels(hydrology, { refreshDistance: false, initial: true });
    // Keep the build as the cache base without copying it. The first seasonal
    // mutation clears the cache before touching a cell, so a later build can
    // never clone a mutated grid; until then a repeat build gets an independent
    // copy. This removes four full-map copies and their GC churn from the cold
    // path without changing the cache's safety contract.
    baseHydrologyCache = {
        key: cacheKey,
        heights,
        moistures,
        temperatures,
        riverPaths,
        hydrology,
    };
    return hydrology;
}

// ── seasonal water state ──────────────────────────────────────

const CLIMATE_RAIN = Object.freeze({
    temperate: 0.5, northern: 0.48, taiga: 0.55, tundra: 0.42, snow: 0.55,
    mountain: 0.52, volcanic: 0.44, coastal: 0.62, savanna: 0.42, swamp: 0.72,
    mediterranean: 0.38, arid: 0.18, enchanted: 0.52, tropical: 0.8,
});

// Not every climate stores its water as snow. The old curve treated any
// spring green-up as snowmelt, which gave tropical and savanna rivers a
// meltwater pulse they cannot physically have. Snowmelt and the rain-fed wet
// season flush are separate contributors now: a taiga spring is driven by the
// pack, a savanna spring by the monsoon, and neither pretends to be the other.
const CLIMATE_SNOWMELT = Object.freeze({
    snow: 1, tundra: 0.95, taiga: 0.95, mountain: 0.9, northern: 0.9,
    temperate: 0.75, enchanted: 0.72, mediterranean: 0.4, coastal: 0.25,
    arid: 0.15, swamp: 0.1, savanna: 0, tropical: 0, volcanic: 0,
});
const CLIMATE_WET_FLUSH = Object.freeze({
    tropical: 1, savanna: 0.85, swamp: 0.55, coastal: 0.35, mediterranean: 0.25,
    temperate: 0.15, enchanted: 0.15, northern: 0.12, taiga: 0.1, mountain: 0.1,
    snow: 0.05, tundra: 0.05, arid: 0.05, volcanic: 0,
});

export function waterSeasonAt(dayOfYear, climate = 'temperate') {
    const curve = seasonalState(dayOfYear, climate);
    const rain = CLIMATE_RAIN[climate] ?? 0.5;
    const melt = clamp01(curve.greenUp * (CLIMATE_SNOWMELT[climate] ?? 0.7));
    const wetFlush = clamp01(curve.greenUp * (CLIMATE_WET_FLUSH[climate] ?? 0.15));
    const autumn = clamp01(curve.foliageTurn);
    const summer = clamp01(curve.warmth);
    const flowFactor = clamp(0.58 + rain * 0.45 + melt * 0.42 + wetFlush * 0.28 + autumn * 0.18 - summer * 0.26, 0.32, 1.9);
    const iceBias = clamp01(curve.snowCover * 0.9 + Math.max(0, 0.18 - curve.warmth) * 0.25);
    const floodBias = clamp01(0.18 + melt * 0.5 + wetFlush * 0.36 + autumn * 0.26 + (rain - 0.4) * 0.45);
    const droughtBias = clamp01(summer * 0.55 + (0.5 - rain) * 0.55);
    return {
        day: curve.day, season: curve.season, snowCover: curve.snowCover,
        rain, melt, wetFlush, flowFactor, warmth: summer, autumn,
        iceBias: iceBias * (climate === 'tropical' ? 0.1 : 1),
        floodBias, droughtBias,
    };
}

// ── per-tile water profile ────────────────────────────────────

export function hydrologyIndexAt(hydrology, x, y) {
    if (!hydrology) return -1;
    const tx = Math.floor(number(x));
    const ty = Math.floor(number(y));
    if (!Number.isInteger(tx) || !Number.isInteger(ty)) return -1;
    if (tx < 0 || ty < 0 || tx >= hydrology.width || ty >= hydrology.height) return -1;
    return tileIndex(tx, ty, hydrology.width);
}

export function waterTypeAt(hydrology, x, y) {
    const index = hydrologyIndexAt(hydrology, x, y);
    if (index < 0) return WATER_TYPES.none;
    return WATER_TYPES[WATER_TYPE_BY_CODE[hydrology.type[index]]] || WATER_TYPES.none;
}

export function riverForIndex(hydrology, index) {
    if (!hydrology || index < 0) return null;
    const id = hydrology.riverId[index];
    return id >= 0 ? hydrology.rivers[id] || null : null;
}

export function lakeForIndex(hydrology, index) {
    if (!hydrology || index < 0) return null;
    const id = hydrology.waterComponent[index];
    return id >= 0 ? hydrology.lakes[id] || null : null;
}

/**
 * Physical water profile for one tile. Pure with respect to the hydrology grid
 * and the calendar; the persistent ledger adds ownership, quality and works in
 * systems/water.js.
 */
export function hydrologyProfileAt(hydrology, x, y, {
    dayOfYear = 0, climate = 'temperate', seaLevel = null, seed = null,
} = {}) {
    const index = hydrologyIndexAt(hydrology, x, y);
    const season = waterSeasonAt(dayOfYear, climate);
    if (index < 0) {
        return {
            x: Math.floor(number(x)), y: Math.floor(number(y)), index: -1,
            type: WATER_TYPES.none, typeId: 'none', label: WATER_TYPES.none.label,
            height: 0, sea: seaLevel ?? hydrology?.sea ?? 0.33, depth: 0,
            flow: 0, flowFactor: season.flowFactor, flowDirection: -1, flowLabel: '',
            slope: 0, catchment: 0, discharge: 0, streamOrder: 0, channelWidth: 0,
            channel: false, water: false,
            river: null, lake: null, spring: null, waterfall: null,
            wet: 0, floodplain: false, wetland: null, shoreDistance: 99,
            iceCover: 0, frozen: false, waterTemperature: 0, salinity: 0,
            fresh: false, navigable: false, navigability: 0, fish: 0,
            qualityBase: 0, clarity: 0, nutrients: 0, sediment: 0,
            habitat: 'dry', resources: [], floodRisk: 0, droughtRisk: 0,
            erosionRisk: 0, contaminationRisk: 0, season, requirements: [],
        };
    }
    const h = hydrology.heights[index];
    const sea = seaLevel ?? hydrology.sea;
    const typeDef = WATER_TYPES[WATER_TYPE_BY_CODE[hydrology.type[index]]] || WATER_TYPES.none;
    const river = riverForIndex(hydrology, index);
    const lake = lakeForIndex(hydrology, index);
    const channel = hydrology.channel[index] === 1;
    const isWater = hydrology.water[index] === 1;
    const reachWidth = channel ? number(hydrology.channelWidth?.[index], 1) : 0;
    const streamOrder = channel ? number(hydrology.streamOrder?.[index], 1) : 0;
    const wetCode = hydrology.wet[index];
    // A lake has its own surface. Using sea - height here made every lake
    // read as sea-level even after its level moved or it dried out.
    const lakeLevel = number(lake?.level, sea);
    const depth = isWater ? Math.max(0, (lake ? lakeLevel : sea) - h) : 0;
    const flow = channel ? (2.4 + hydrology.flowAccum[index] * 0.72) * season.flowFactor : 0;
    const slope = hydrology.slope[index];
    const shoreDistance = hydrology.waterDistance[index];
    // Springs and waterfalls are indexed at build time. The old profile did a
    // linear search over both lists on every settlement, farm and combat read.
    const spring = hydrology.springIndex?.[index] >= 0 ? hydrology.springs[hydrology.springIndex[index]] : null;
    const waterfall = hydrology.waterfallIndex?.[index] >= 0 ? hydrology.waterfalls[hydrology.waterfallIndex[index]] : null;
    const wet = wetCode === 1 ? 'floodplain' : wetCode === 2 ? 'marsh' : wetCode === 3 ? 'swamp' : null;
    const salinity = lake ? clamp01(number(lake.salinity, 0))
        : typeDef.id === 'ocean' || typeDef.id === 'deep-ocean' || typeDef.id === 'inland-sea'
            ? 1 : typeDef.id === 'shallow-sea' ? 0.9 : typeDef.id === 'estuary' ? 0.45 : 0;
    const fresh = typeDef.aquatic && salinity < 0.2;
    const flowCooling = clamp01(flow / 45);
    const iceCover = waterIceCoverAt(hydrology, index, season, { flow, salinity, depth });
    const frozen = iceCover > 0.55;
    const waterTemperature = typeDef.aquatic
        ? clamp01(0.24 + hydrology.temperature[index] * 0.72 + (isWater ? 0.03 : 0) - iceCover * 0.24 - flowCooling * 0.06)
        : 0;
    const navigability = typeDef.aquatic
        ? clamp01(typeDef.navigable
            * (typeDef.id === 'major-river' || typeDef.id === 'river' ? clamp01(flow / 34) : 1)
            * (1 - (waterfall ? 0.65 : 0)) * (1 - iceCover * 0.92)
            * clamp01(0.4 + depth * 3))
        : 0;
    const navigable = navigability >= 0.34;
    const clarityBase = 80 + Math.min(14, flow * 0.11) + (wet ? 5 : 0) + (spring ? 6 : 0)
        - salinity * 48 - (typeDef.id === 'marsh' || typeDef.id === 'swamp' ? 6 : 0) - (frozen ? 3 : 0);
    const qualityBase = Math.round(clamp(clarityBase, 4, 98));
    const nutrients = clamp01(0.32 + (lake ? 0.2 : 0) + (wet ? 0.24 : 0) + (typeDef.id === 'estuary' ? 0.26 : 0) + (season.warmth * 0.08) - flowCooling * 0.12);
    const sediment = clamp01(0.16 + slope * 0.5 + flow * 0.004 - (lake ? 0.12 : 0));
    const floodRisk = clamp01(
        (wetCode === 1 ? 0.5 : wetCode ? 0.36 : shoreDistance <= 2 ? 0.34 : shoreDistance <= 4 ? 0.12 : 0)
        + season.floodBias * (channel ? 0.42 : 0.18)
        + (channel ? Math.min(0.12, reachWidth * 0.022) : 0)
        + (1 - clamp01((h - sea) / 0.1)) * 0.2
        - (lake ? 0.06 : 0)
    );
    const droughtRisk = clamp01(season.droughtBias * 0.55 + (1 - hydrology.moisture[index]) * 0.3
        + (shoreDistance > 4 && !isWater ? 0.15 : 0));
    const erosionRisk = clamp01(slope * 0.55 + flow * 0.006 + (channel && shoreDistance <= 1 ? 0.12 : 0) - (wet ? 0.1 : 0));
    const contaminationRisk = clamp01(0.12 + (typeDef.id === 'estuary' ? 0.18 : 0) + (wetCode === 3 ? 0.14 : 0)
        + (1 - flowCooling) * 0.12 + (lake ? 0.08 : 0));
    const resources = [];
    if (typeDef.aquatic || shoreDistance <= 1) {
        if (typeDef.fish > 0) resources.push({ id: 'fish', yield: Math.round((lake ? number(lake.fish, typeDef.fish) : typeDef.fish) * 12 * (fresh ? 1 : 0.8)) });
        if (wet) { resources.push({ id: 'reeds', yield: wetCode === 3 ? 5 : 3 }); resources.push({ id: 'clay', yield: 1 }); }
        if (salinity > 0.5) resources.push({ id: 'salt', yield: 3 });
        if (frozen) resources.push({ id: 'ice', yield: 2 });
        if (spring) resources.push({ id: 'cress', yield: 2 });
    }
    const requirements = [];
    if (channel) requirements.push('1.5.1');
    if (channel && typeDef.id === 'stream') requirements.push('1.5.2');
    if (lake) requirements.push('1.5.3');
    if (waterfall) requirements.push('1.5.4');
    if (shoreDistance <= 1 && (typeDef.id === 'ocean' || typeDef.id === 'shallow-sea' || typeDef.id === 'deep-ocean' || typeDef.id === 'inland-sea')) requirements.push('1.5.5');
    if (spring) requirements.push('1.5.6');
    if (wet) requirements.push('1.5.7');
    if (channel || typeDef.aquatic) requirements.push('1.5.8');
    if (wetCode === 1 || floodRisk > 0.4) requirements.push('1.5.9');
    if (iceCover > 0.2) requirements.push('1.5.10');
    if (typeDef.aquatic || spring) requirements.push('1.5.11');
    if (typeDef.aquatic || wet || shoreDistance <= 2) requirements.push('1.5.12');

    return {
        x: index % hydrology.width,
        y: (index / hydrology.width) | 0,
        index,
        type: typeDef, typeId: typeDef.id, label: typeDef.label,
        height: h, sea, aboveSea: h - sea, depth,
        flow: Math.round(flow * 10) / 10,
        flowFactor: Math.round(season.flowFactor * 100) / 100,
        flowDirection: hydrology.flowDirection[index],
        flowLabel: hydrology.flowDirection[index] >= 0 ? DIRECTION_LABELS[hydrology.flowDirection[index]] : '',
        slope: Math.round(slope * 1000) / 1000,
        catchment: Math.round(hydrology.flowAccum[index]),
        discharge: Math.round(number(hydrology.flowAccum[index]) * 10) / 10,
        streamOrder,
        channelWidth: Math.round(reachWidth * 100) / 100,
        channel, water: isWater,
        river, lake, spring, waterfall,
        wet: wetCode, wetland: wet, floodplain: wetCode === 1,
        shoreDistance,
        iceCover: Math.round(iceCover * 1000) / 1000,
        frozen,
        waterTemperature: Math.round(waterTemperature * 1000) / 1000,
        salinity: Math.round(salinity * 1000) / 1000,
        fresh,
        navigable, navigability: Math.round(navigability * 1000) / 1000,
        fish: Math.round((lake ? number(lake.fish, typeDef.fish) : typeDef.fish) * 100) / 100,
        lakeLevel: lake ? Math.round(lakeLevel * 1000) / 1000 : null,
        lakeClosed: lake ? Boolean(lake.closed) : null,
        lakeSpilling: lake ? Boolean(lake.spilling) : null,
        qualityBase, clarity: qualityBase,
        nutrients: Math.round(nutrients * 1000) / 1000,
        sediment: Math.round(sediment * 1000) / 1000,
        habitat: wet ? wet : typeDef.id === 'spring' ? 'spring'
            : typeDef.id === 'waterfall' ? 'cascade'
                : typeDef.id === 'ocean' || typeDef.id === 'deep-ocean' || typeDef.id === 'shallow-sea' || typeDef.id === 'inland-sea' ? 'coastal'
                    : typeDef.id === 'lake' || typeDef.id === 'deep-lake' ? 'lacustrine'
                        : channel ? 'riverine' : typeDef.id === 'dry-channel' ? 'dry valley' : 'dry',
        resources,
        floodRisk: Math.round(floodRisk * 1000) / 1000,
        droughtRisk: Math.round(droughtRisk * 1000) / 1000,
        erosionRisk: Math.round(erosionRisk * 1000) / 1000,
        contaminationRisk: Math.round(contaminationRisk * 1000) / 1000,
        season,
        requirements,
    };
}

// One ice model for the survey, the map overlay, movement and combat. The
// old code painted ice from a bare snow/temperature threshold while the
// profile used flow and depth; shallow ponds and deep lakes could disagree
// with their own map symbol. Every caller now reads this function.
export function waterIceCoverAt(hydrology, index, season = null, overrides = {}) {
    if (!hydrology || !Number.isInteger(index) || index < 0 || index >= hydrology.type.length) return 0;
    const typeDef = WATER_TYPES[WATER_TYPE_BY_CODE[hydrology.type[index]]] || WATER_TYPES.none;
    if (!typeDef.aquatic) return 0;
    const curve = season || waterSeasonAt(0, hydrology.climate || 'temperate');
    const isWater = hydrology.water[index] === 1;
    const lake = lakeForIndex(hydrology, index);
    const lakeLevel = number(lake?.level, hydrology.sea);
    const depth = overrides.depth !== undefined ? overrides.depth
        : isWater ? Math.max(0, (lake ? lakeLevel : hydrology.sea) - hydrology.heights[index]) : 0;
    const flow = overrides.flow !== undefined ? overrides.flow
        : hydrology.channel[index] ? (2.4 + hydrology.flowAccum[index] * 0.72) * (curve.flowFactor || 1) : 0;
    let salinity = overrides.salinity;
    if (salinity === undefined) {
        const id = typeDef.id;
        salinity = lake ? clamp01(number(lake.salinity, 0))
            : id === 'ocean' || id === 'deep-ocean' || id === 'inland-sea' ? 1
                : id === 'shallow-sea' ? 0.9 : id === 'estuary' ? 0.45 : 0;
    }
    return Math.round(clamp01(curve.snowCover * (1 - salinity * 0.5)
        + Math.max(0, 0.34 - hydrology.temperature[index]) * 1.7
        - clamp01(flow / 45) * 0.34 - depth * 0.9) * 1000) / 1000;
}

export function waterQualityGrade(score) {
    const value = clamp(number(score), 0, 100);
    if (value >= 85) return { id: 'excellent', label: 'Excellent', note: 'Clean, cold and safe to drink without treatment.' };
    if (value >= 70) return { id: 'clean', label: 'Clean', note: 'Safe for drinking and livestock; minor sediment after rain.' };
    if (value >= 55) return { id: 'usable', label: 'Usable', note: 'Drinkable after settling or boiling; watch the banks upstream.' };
    if (value >= 40) return { id: 'contaminated', label: 'Contaminated', note: 'Unsafe for regular drinking; skin and stomach illness rise.' };
    if (value >= 24) return { id: 'dangerous', label: 'Dangerous', note: 'Heavily polluted. Households fall ill without a filter or cistern.' };
    return { id: 'unusable', label: 'Unusable', note: 'Brine, sewage or mine water. No household should draw here.' };
}

export function waterWeatherFactor(weather = 'clear') {
    const value = String(weather || 'clear').toLowerCase();
    if (value === 'storm') return { flow: 1.5, flood: 1.55, clarity: -12 };
    if (value === 'rain') return { flow: 1.24, flood: 1.24, clarity: -5 };
    if (value === 'snow') return { flow: 0.68, flood: 0.72, clarity: 2 };
    return { flow: 1, flood: 1, clarity: 0 };
}

export function waterTypeLabel(id) {
    return WATER_TYPES[id]?.label || WATER_TYPES.none.label;
}
