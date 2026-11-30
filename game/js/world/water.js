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

export const WATER_VERSION = 1;
export const WATER_GRID_VERSION = 1;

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

function sampleAt(heights, pixW, pixH, resolution, x, y) {
    const px = Math.floor((x + 0.5) * resolution);
    const py = Math.floor((y + 0.5) * resolution);
    if (px < 0 || py < 0 || px >= pixW || py >= pixH) return 0;
    return Number(heights[py * pixW + px]) || 0;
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
    const heightGrid = new Float32Array(n);
    const moistureGrid = new Float32Array(n);
    const temperatureGrid = new Float32Array(n);
    const slope = new Float32Array(n);

    for (let y = 0; y < H; y++) {
        for (let x = 0; x < W; x++) {
            const index = tileIndex(x, y, W);
            heightGrid[index] = sampleAt(heights, pixW, pixH, res, x, y);
            const px = Math.floor((x + 0.5) * res);
            const py = Math.floor((y + 0.5) * res);
            const sampleIndex = px >= 0 && py >= 0 && px < pixW && py < pixH ? py * pixW + px : -1;
            moistureGrid[index] = sampleIndex >= 0 ? clamp01(moistures?.[sampleIndex] ?? 0.5) : 0.5;
            temperatureGrid[index] = sampleIndex >= 0 ? clamp01(temperatures?.[sampleIndex] ?? 0.55) : 0.55;
        }
    }

    for (let y = 0; y < H; y++) {
        for (let x = 0; x < W; x++) {
            const index = tileIndex(x, y, W);
            const h = heightGrid[index];
            let relief = 0;
            if (x > 0) relief = Math.max(relief, Math.abs(h - heightGrid[index - 1]));
            if (x + 1 < W) relief = Math.max(relief, Math.abs(h - heightGrid[index + 1]));
            if (y > 0) relief = Math.max(relief, Math.abs(h - heightGrid[index - W]));
            if (y + 1 < H) relief = Math.max(relief, Math.abs(h - heightGrid[index + W]));
            slope[index] = clamp01(relief * 15);
        }
    }

    const water = new Uint8Array(n);
    for (let index = 0; index < n; index++) water[index] = heightGrid[index] < seaLevel ? 1 : 0;

    // Flow direction: steepest descent on the eight-neighbour ring. Flats fall
    // to the lowest neighbour with a deterministic tie-break, otherwise become
    // a closed sink (which is exactly what a real depression is).
    const flowTarget = new Int32Array(n);
    const flowDirection = new Int8Array(n).fill(-1);
    const feed = new Float32Array(n);
    for (let y = 0; y < H; y++) {
        for (let x = 0; x < W; x++) {
            const index = tileIndex(x, y, W);
            flowTarget[index] = index;
            if (water[index]) continue;
            feed[index] = 0.35 + moistureGrid[index] * 1.25;
            const here = heightGrid[index];
            let bestHeight = here;
            let bestDirection = -1;
            for (let d = 0; d < DIRECTIONS.length; d++) {
                const nx = x + DIRECTIONS[d][0];
                const ny = y + DIRECTIONS[d][1];
                if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
                const neighbour = tileIndex(nx, ny, W);
                const value = heightGrid[neighbour];
                if (value < bestHeight - 1e-6) {
                    bestHeight = value;
                    bestDirection = d;
                }
            }
            if (bestDirection >= 0) {
                const nx = x + DIRECTIONS[bestDirection][0];
                const ny = y + DIRECTIONS[bestDirection][1];
                flowTarget[index] = tileIndex(nx, ny, W);
                flowDirection[index] = bestDirection;
            }
        }
    }

    // Linear bucket sweep from high ground to low ground. The order is sorted
    // by height only, so it is deterministic and independent of traversal order.
    const BUCKETS = 160;
    const bucketOf = new Int16Array(n);
    const bucketCount = new Int32Array(BUCKETS);
    for (let index = 0; index < n; index++) {
        const bucket = Math.max(0, Math.min(BUCKETS - 1, Math.floor(heightGrid[index] * BUCKETS)));
        bucketOf[index] = bucket;
        bucketCount[bucket]++;
    }
    const bucketStart = new Int32Array(BUCKETS);
    let cursor = 0;
    for (let bucket = 0; bucket < BUCKETS; bucket++) {
        bucketStart[bucket] = cursor;
        cursor += bucketCount[bucket];
    }
    const order = new Int32Array(n);
    const writeCursor = new Int32Array(BUCKETS);
    for (let bucket = 0; bucket < BUCKETS; bucket++) writeCursor[bucket] = bucketStart[bucket];
    for (let index = 0; index < n; index++) order[writeCursor[bucketOf[index]]++] = index;

    const flowAccum = new Float32Array(n);
    for (let position = n - 1; position >= 0; position--) {
        const index = order[position];
        flowAccum[index] += feed[index];
        const target = flowTarget[index];
        if (target !== index) flowAccum[target] += flowAccum[index];
    }

    // Carved channels are rasterised from the real river paths. This is the
    // authoritative channel mask; flow accumulation only sizes the hierarchy.
    const channel = new Uint8Array(n);
    for (const path of Array.isArray(riverPaths) ? riverPaths : []) {
        for (const point of path || []) {
            const x = Math.floor(number(point?.x) / res);
            const y = Math.floor(number(point?.y) / res);
            if (x < 0 || y < 0 || x >= W || y >= H) continue;
            channel[tileIndex(x, y, W)] = 1;
        }
    }

    // Distance to the nearest water or channel, capped at six tiles. A multi-
    // source BFS is one pass and gives floodplains, wetlands and irrigation a
    // cheap local lookup instead of a per-call radius search.
    const waterDistance = new Uint8Array(n).fill(255);
    const queue = new Int32Array(n);
    let head = 0, tail = 0;
    for (let index = 0; index < n; index++) {
        if (water[index] || channel[index]) {
            waterDistance[index] = 0;
            queue[tail++] = index;
        }
    }
    while (head < tail) {
        const index = queue[head++];
        const distance = waterDistance[index];
        if (distance >= 6) continue;
        const x = index % W, y = (index / W) | 0;
        for (let d = 0; d < 4; d++) {
            const nx = x + DIRECTIONS[d][0];
            const ny = y + DIRECTIONS[d][1];
            if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
            const neighbour = tileIndex(nx, ny, W);
            if (waterDistance[neighbour] <= distance + 1) continue;
            waterDistance[neighbour] = distance + 1;
            queue[tail++] = neighbour;
        }
    }

    // River components: connected channel cells, sized by peak flow.
    const riverId = new Int16Array(n).fill(-1);
    const visitedRiver = new Uint8Array(n);
    const rivers = [];
    const streamThreshold = Math.max(2, Math.round(W / 44));
    const riverThreshold = Math.max(5, Math.round(W / 16));
    const majorThreshold = Math.max(11, Math.round(W / 7));
    const componentQueue = new Int32Array(n);
    for (let start = 0; start < n; start++) {
        if (!channel[start] || visitedRiver[start]) continue;
        let qHead = 0, qTail = 0;
        componentQueue[qTail++] = start;
        visitedRiver[start] = 1;
        const cells = [];
        let maxFlow = 0, minHeight = 1, outlet = start;
        while (qHead < qTail) {
            const index = componentQueue[qHead++];
            cells.push(index);
            if (flowAccum[index] > maxFlow) maxFlow = flowAccum[index];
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
        const grade = maxFlow >= majorThreshold ? 'major' : maxFlow >= riverThreshold ? 'river' : 'stream';
        const id = rivers.length;
        const name = waterNameFor(worldSeed, id, false);
        const point = { x: outlet % W, y: (outlet / W) | 0 };
        rivers.push({
            id, name, grade,
            cells: cells.length,
            length: cells.length,
            maxFlow: Math.round(maxFlow),
            // Display and movement geometry derived from the same discharge:
            // a headwater brook is one tile wide, a major river up to six.
            width: Math.min(6, 1 + Math.round(maxFlow / 9)),
            depth: Math.round((0.35 + Math.sqrt(maxFlow) * 0.17) * 100) / 100,
            navigable: grade !== 'stream' && maxFlow >= riverThreshold * 2,
            outlet: point,
            mouthType: water[outlet] ? 'sea' : waterDistance[outlet] <= 1 ? 'lake' : 'basin',
            mouthKind: water[outlet] ? 'SEA MOUTH' : waterDistance[outlet] <= 1 ? 'LAKE MOUTH' : 'INLAND BASIN',
        });
        for (const index of cells) riverId[index] = id;
    }

    // Water bodies: border-connected water is the sea, enclosed water is a lake.
    const waterComponent = new Int32Array(n).fill(-1);
    const visitedWater = new Uint8Array(n);
    const lakes = [];
    const seaComponents = [];
    for (let start = 0; start < n; start++) {
        if (!water[start] || visitedWater[start]) continue;
        let qHead = 0, qTail = 0;
        componentQueue[qTail++] = start;
        visitedWater[start] = 1;
        const cells = [];
        let touchesBorder = false, maxDepth = 0;
        let centreX = 0, centreY = 0;
        while (qHead < qTail) {
            const index = componentQueue[qHead++];
            cells.push(index);
            const x = index % W, y = (index / W) | 0;
            centreX += x; centreY += y;
            if (x === 0 || y === 0 || x === W - 1 || y === H - 1) touchesBorder = true;
            maxDepth = Math.max(maxDepth, seaLevel - heightGrid[index]);
            for (let d = 0; d < 4; d++) {
                const nx = x + DIRECTIONS[d][0];
                const ny = y + DIRECTIONS[d][1];
                if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
                const neighbour = tileIndex(nx, ny, W);
                if (!water[neighbour] || visitedWater[neighbour]) continue;
                visitedWater[neighbour] = 1;
                componentQueue[qTail++] = neighbour;
            }
        }
        const id = waterComponent[start];
        if (touchesBorder) {
            seaComponents.push({ cells: cells.length, depth: maxDepth });
            for (const index of cells) waterComponent[index] = -2;
        } else if (cells.length >= 4) {
            const lakeId = lakes.length;
            if (lakeId < WATER_LIMITS.lakes) {
                lakes.push({
                    id: lakeId,
                    name: waterNameFor(worldSeed, lakeId + 3, true),
                    area: cells.length,
                    maxDepth: Math.round(maxDepth * 1000) / 1000,
                    surface: Math.round(seaLevel * 1000) / 1000,
                    salinity: climate === 'arid' ? 0.32 : 0,
                    fish: Math.round(Math.min(0.9, 0.3 + cells.length / 900 + maxDepth * 1.2) * 100) / 100,
                    centre: {
                        x: Math.round(centreX / cells.length),
                        y: Math.round(centreY / cells.length),
                    },
                });
                for (const index of cells) waterComponent[index] = lakeId;
            }
        } else {
            for (const index of cells) waterComponent[index] = -3;
        }
    }

    // Base classification. Channel cells keep a river class even where their bed
    // is below sea level; the water body underneath still exists and is drawn.
    const type = new Uint8Array(n);
    const code = WATER_TYPE_CODES;
    for (let index = 0; index < n; index++) {
        if (!water[index]) { type[index] = code.none; continue; }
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
    }

    // Wetlands and floodplains: low, wet, slowly drained ground near water.
    const wet = new Uint8Array(n);
    for (let index = 0; index < n; index++) {
        if (water[index]) continue;
        const h = heightGrid[index];
        const above = h - seaLevel;
        if (above > 0.085) continue;
        const m = moistureGrid[index];
        const relief = slope[index];
        const near = waterDistance[index];
        const flat = relief < 0.42;
        if (m > 0.74 && above < 0.065 && flat) wet[index] = 3;
        else if (near <= 2 && above < 0.05 && flat) wet[index] = 1;
        else if (m > 0.68 && above < 0.075 && relief < 0.3) wet[index] = 2;
    }

    // Rivers override the base type, with delta/estuary mouths and dry upper
    // courses distinguished from the wetted lower reach.
    for (let index = 0; index < n; index++) {
        if (!channel[index] && !wet[index]) continue;
        if (channel[index] && water[index]) {
            const x = index % W, y = (index / W) | 0;
            let nextToSea = false, nextToLake = false;
            for (let d = 0; d < 4; d++) {
                const nx = x + DIRECTIONS[d][0];
                const ny = y + DIRECTIONS[d][1];
                if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
                const neighbour = tileIndex(nx, ny, W);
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
            // A living wetland carries its own class; the water flag stays 0 so
            // it is not mistaken for open water, but the panel and survey read
            // bog, fen, marsh, swamp or floodplain instead of bare land.
            const above = heightGrid[index] - seaLevel;
            type[index] = wet[index] === 3
                ? (above < 0.02 ? code.bog : code.swamp)
                : wet[index] === 2
                    ? (moistureGrid[index] > 0.8 ? code.fen : code.marsh)
                    : code.floodplain;
        } else {
            // A carved channel at or just above the waterline is a seasonal or
            // dry reach, not bare hillside. The wet flag still marks a marsh.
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
    const waterfalls = [];
    for (let index = 0; index < n; index++) {
        if (!channel[index] || water[index]) continue;
        const target = flowTarget[index];
        if (target === index) continue;
        const drop = heightGrid[index] - heightGrid[target];
        if (drop < 0.030) continue;
        const x = index % W, y = (index / W) | 0;
        waterfalls.push({ x, y, drop: Math.round(drop * 1000) / 1000, index, flow: Math.round(flowAccum[index] * 10) / 10 });
    }
    waterfalls.sort((a, b) => (b.drop * (1 + b.flow / 30)) - (a.drop * (1 + a.flow / 30)) || a.y - b.y || a.x - b.x);
    const chosenFalls = [];
    for (const fall of waterfalls) {
        if (chosenFalls.length >= WATER_LIMITS.waterfalls) break;
        if (chosenFalls.some(entry => Math.hypot(entry.x - fall.x, entry.y - fall.y) < 4)) continue;
        chosenFalls.push({ x: fall.x, y: fall.y, drop: fall.drop, flow: fall.flow });
        waterfallIndex[fall.index] = chosenFalls.length - 1;
        type[fall.index] = code.waterfall;
    }

    let riverCells = 0, lakeCells = 0, wetlandCells = 0;
    for (let index = 0; index < n; index++) {
        if (channel[index]) riverCells++;
        if (waterComponent[index] >= 0) lakeCells++;
        if (wet[index]) wetlandCells++;
    }

    return {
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
        riverId,
        waterComponent,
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
        rain, melt, wetFlush, flowFactor,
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
            slope: 0, catchment: 0, channel: false, water: false,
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
    const wetCode = hydrology.wet[index];
    const depth = isWater ? Math.max(0, sea - h) : 0;
    const flow = channel ? (2.4 + hydrology.flowAccum[index] * 0.72) * season.flowFactor : 0;
    const slope = hydrology.slope[index];
    const shoreDistance = hydrology.waterDistance[index];
    // Springs and waterfalls are indexed at build time. The old profile did a
    // linear search over both lists on every settlement, farm and combat read.
    const spring = hydrology.springIndex?.[index] >= 0 ? hydrology.springs[hydrology.springIndex[index]] : null;
    const waterfall = hydrology.waterfallIndex?.[index] >= 0 ? hydrology.waterfalls[hydrology.waterfallIndex[index]] : null;
    const wet = wetCode === 1 ? 'floodplain' : wetCode === 2 ? 'marsh' : wetCode === 3 ? 'swamp' : null;
    const salinity = typeDef.id === 'ocean' || typeDef.id === 'deep-ocean' || typeDef.id === 'inland-sea'
        ? 1 : typeDef.id === 'shallow-sea' ? 0.9 : typeDef.id === 'estuary' ? 0.45
            : lake && climate === 'arid' ? 0.32 : 0;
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
        if (typeDef.fish > 0) resources.push({ id: 'fish', yield: Math.round(typeDef.fish * 12 * (fresh ? 1 : 0.8)) });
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
        fish: Math.round(typeDef.fish * 100) / 100,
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
    const depth = overrides.depth !== undefined ? overrides.depth : isWater ? Math.max(0, hydrology.sea - hydrology.heights[index]) : 0;
    const flow = overrides.flow !== undefined ? overrides.flow
        : hydrology.channel[index] ? (2.4 + hydrology.flowAccum[index] * 0.72) * (curve.flowFactor || 1) : 0;
    let salinity = overrides.salinity;
    if (salinity === undefined) {
        const id = typeDef.id;
        salinity = id === 'ocean' || id === 'deep-ocean' || id === 'inland-sea' ? 1
            : id === 'shallow-sea' ? 0.9 : id === 'estuary' ? 0.45
                : id === 'lake' || id === 'deep-lake' || id === 'pond'
                    ? (hydrology.climate === 'arid' ? 0.32 : 0) : 0;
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
