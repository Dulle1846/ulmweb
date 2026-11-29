// 1.4 — Geology and soil.
//
// This is a pure reading of the ground beneath the terrain that already exists.
// It does not own a second height map or a second economy: height, moisture,
// temperature, sea level, rivers and the shared resource geography stay the
// source of truth. What this layer adds is a per-tile soil area with a real
// composition (clay, sand, gravel, rock, silt, organic matter, chalk), a local
// fertility, erosion and flood-plain behaviour, a regional geological identity,
// finite mineral deposits and veins, and caves/underground cavities.
//
// The persistent part (what the player prospected, mined, terraced or drained)
// lives in `systems/geology.js`; this module stays pure. Every consumer — the
// field economy, the construction site, the survey, the map marker and the
// annual ledger — reads the same functions, so a shown number can never
// disagree with a harvested crop or a built foundation.

export const GEOLOGY_VERSION = 1;

export const GEOLOGY_REQUIREMENTS = Object.freeze([
    Object.freeze({ id: '1.4.1', key: 'soil-types', group: 'soil', label: 'Different soil types', labelDe: 'Verschiedene Bodenarten' }),
    Object.freeze({ id: '1.4.2', key: 'fertility', group: 'soil', label: 'Fertility of individual soil areas', labelDe: 'Fruchtbarkeit einzelner Bodenflächen' }),
    Object.freeze({ id: '1.4.3', key: 'composition', group: 'soil', label: 'Clay, sand, gravel and rock', labelDe: 'Lehm, Sand, Kies und Fels' }),
    Object.freeze({ id: '1.4.4', key: 'erosion', group: 'process', label: 'Soil erosion', labelDe: 'Bodenerosion' }),
    Object.freeze({ id: '1.4.5', key: 'floodplain', group: 'process', label: 'Flood plains', labelDe: 'Überschwemmungsgebiete' }),
    Object.freeze({ id: '1.4.6', key: 'minerals', group: 'deposits', label: 'Mineral deposits', labelDe: 'Mineralvorkommen' }),
    Object.freeze({ id: '1.4.7', key: 'veins', group: 'deposits', label: 'Ore veins and raw-material deposits', labelDe: 'Erzadern und Rohstofflagerstätten' }),
    Object.freeze({ id: '1.4.8', key: 'caves', group: 'underground', label: 'Caves and underground cavities', labelDe: 'Höhlen und unterirdische Hohlräume' }),
    Object.freeze({ id: '1.4.9', key: 'regions', group: 'region', label: 'Geological differences between regions', labelDe: 'Geologische Unterschiede zwischen Regionen' }),
    Object.freeze({ id: '1.4.10', key: 'effects', group: 'use', label: 'Effects on agriculture and construction', labelDe: 'Auswirkungen auf Landwirtschaft und Bauwesen' }),
]);

export const GEOLOGY_REQUIREMENT_IDS = Object.freeze(GEOLOGY_REQUIREMENTS.map(entry => entry.id));

// Soil is a mixture, not a single label. The dominant mixture decides the name;
// the actual fractions are what the survey, the field and the builder read.
export const GEOLOGY_SOIL_TYPES = Object.freeze([
    Object.freeze({
        id: 'loam', label: 'Loam', labelDe: 'Lehm', colour: '#8a7448',
        fertility: 0.86, drainage: 0.55, bearing: 0.62, erodibility: 0.38, work: 0.92,
        composition: Object.freeze({ clay: 0.22, sand: 0.34, gravel: 0.10, rock: 0.04, silt: 0.30, organic: 0, chalk: 0 }),
        noteDe: 'Ausgewogener Lehm: gute Krume, brauchbare Drainage und solide Gründung.',
    }),
    Object.freeze({
        id: 'clay', label: 'Clay', labelDe: 'Ton', colour: '#7d6b52',
        fertility: 0.62, drainage: 0.18, bearing: 0.48, erodibility: 0.30, work: 1.20,
        composition: Object.freeze({ clay: 0.58, sand: 0.10, gravel: 0.05, rock: 0.03, silt: 0.24, organic: 0, chalk: 0 }),
        noteDe: 'Schwerer, quellender Ton: wasserstauend, fruchtbar nach Entwässerung, teure Gründung.',
    }),
    Object.freeze({
        id: 'sand', label: 'Sand', labelDe: 'Sand', colour: '#c6b487',
        fertility: 0.42, drainage: 0.92, bearing: 0.55, erodibility: 0.72, work: 0.76,
        composition: Object.freeze({ clay: 0.05, sand: 0.74, gravel: 0.08, rock: 0.01, silt: 0.12, organic: 0, chalk: 0 }),
        noteDe: 'Durchlässiger Sand: trocken, nährstoffarm und windverweht, aber leicht zu bearbeiten.',
    }),
    Object.freeze({
        id: 'gravel', label: 'Gravel', labelDe: 'Kies', colour: '#9d9888',
        fertility: 0.22, drainage: 1.00, bearing: 0.82, erodibility: 0.55, work: 0.95,
        composition: Object.freeze({ clay: 0.04, sand: 0.22, gravel: 0.58, rock: 0.10, silt: 0.06, organic: 0, chalk: 0 }),
        noteDe: 'Kiesiger Untergrund: tragfähig und wasserführend, aber kaum Ackerland.',
    }),
    Object.freeze({
        id: 'rock', label: 'Rock', labelDe: 'Fels', colour: '#7c7d78',
        fertility: 0.08, drainage: 0.95, bearing: 1.00, erodibility: 0.15, work: 1.48,
        composition: Object.freeze({ clay: 0.01, sand: 0.05, gravel: 0.14, rock: 0.78, silt: 0.02, organic: 0, chalk: 0 }),
        noteDe: 'Anstehender Fels: höchste Tragfähigkeit, langsame Bauarbeiten, kein tiefer Boden.',
    }),
    Object.freeze({
        id: 'silt', label: 'Silt', labelDe: 'Schluff', colour: '#b3a07a',
        fertility: 0.94, drainage: 0.48, bearing: 0.45, erodibility: 0.58, work: 0.86,
        composition: Object.freeze({ clay: 0.18, sand: 0.20, gravel: 0.06, rock: 0.02, silt: 0.54, organic: 0, chalk: 0 }),
        noteDe: 'Auenlehm und Schluff: der beste Ackerboden des Reiches, aber weich und hochwasserbereit.',
    }),
    Object.freeze({
        id: 'peat', label: 'Peat', labelDe: 'Torf', colour: '#4f4a38',
        fertility: 0.35, drainage: 0.10, bearing: 0.16, erodibility: 0.20, work: 1.34,
        composition: Object.freeze({ clay: 0.10, sand: 0.08, gravel: 0.04, rock: 0, silt: 0.16, organic: 0.62, chalk: 0 }),
        noteDe: 'Tiefer Torf: sehr nass, gering tragfähig, als Brennstoff und Moorboden wertvoll.',
    }),
    Object.freeze({
        id: 'chalk', label: 'Chalk', labelDe: 'Kalk', colour: '#c9c4ae',
        fertility: 0.55, drainage: 0.86, bearing: 0.88, erodibility: 0.30, work: 1.08,
        composition: Object.freeze({ clay: 0.10, sand: 0.10, gravel: 0.08, rock: 0.12, silt: 0.12, organic: 0, chalk: 0.48 }),
        noteDe: 'Kalkiger Karstboden: trocken, hart, oft von Höhlen unterzogen; guter Baugrund über der Kluft.',
    }),
]);

const SOIL_BY_ID = Object.freeze(Object.fromEntries(GEOLOGY_SOIL_TYPES.map(entry => [entry.id, entry])));

// A region is a broad, contiguous geological province. The local soil area is
// chosen inside it, so two neighbouring tiles can share a region but not a
// soil, and two regions never read the same.
export const GEOLOGY_REGIONS = Object.freeze([
    Object.freeze({
        id: 'river-plain', label: 'River plain', labelDe: 'Auenebene', colour: '#9caf74',
        soilWeights: Object.freeze([['silt', 5], ['loam', 3], ['clay', 2]]),
        deposits: Object.freeze([['sand', 4], ['gravel', 3], ['clay', 2], ['groundwater', 2]]),
        depositChance: 0.20, caveChance: 0.12, caveKinds: Object.freeze(['sinkhole']),
        flood: 0.92, erosion: 0.82, noteDe: 'Flache Aue mit frischem Schluff, Kiesbänken und hohem Grundwasser.',
    }),
    Object.freeze({
        id: 'loess-plateau', label: 'Loess plateau', labelDe: 'Lössplateau', colour: '#b7a06c',
        soilWeights: Object.freeze([['loam', 5], ['silt', 3], ['clay', 1]]),
        deposits: Object.freeze([['clay', 3], ['sand', 2], ['groundwater', 2]]),
        depositChance: 0.13, caveChance: 0.08, caveKinds: Object.freeze(['fissure']),
        flood: 0.18, erosion: 1.05, noteDe: 'Windabgelagerter Löss: tiefgründig, sehr fruchtbar, bei Hanglage erosionsgefährdet.',
    }),
    Object.freeze({
        id: 'clay-basin', label: 'Clay basin', labelDe: 'Tonbecken', colour: '#8b8067',
        soilWeights: Object.freeze([['clay', 5], ['silt', 2], ['peat', 2], ['loam', 1]]),
        deposits: Object.freeze([['clay', 5], ['peat', 2], ['salt', 1], ['groundwater', 1]]),
        depositChance: 0.20, caveChance: 0.05, caveKinds: Object.freeze(['fissure']),
        flood: 0.66, erosion: 0.55, noteDe: 'Schweres Becken aus Ton und Torf: wasserstauend, reich an Ziegelton.',
    }),
    Object.freeze({
        id: 'sandstone-upland', label: 'Sandstone upland', labelDe: 'Sandstein-Hochland', colour: '#a89272',
        soilWeights: Object.freeze([['sand', 4], ['rock', 3], ['loam', 2], ['gravel', 1]]),
        deposits: Object.freeze([['sand', 4], ['stone', 5], ['salt', 1], ['iron', 1]]),
        depositChance: 0.18, caveChance: 0.24, caveKinds: Object.freeze(['rockshelter', 'cave']),
        flood: 0.22, erosion: 0.92, noteDe: 'Geschichteter Sandstein: weite Klüfte, Felsbögen und alte Salzadern.',
    }),
    Object.freeze({
        id: 'limestone-karst', label: 'Limestone karst', labelDe: 'Kalkkarst', colour: '#b9b8a3',
        soilWeights: Object.freeze([['chalk', 4], ['rock', 3], ['loam', 2], ['clay', 1]]),
        deposits: Object.freeze([['stone', 5], ['marble', 2], ['iron', 2], ['lead', 1], ['groundwater', 2]]),
        depositChance: 0.17, caveChance: 0.42, caveKinds: Object.freeze(['cave', 'cavern', 'sinkhole']),
        flood: 0.30, erosion: 0.48, noteDe: 'Verkarsteter Kalk: Höhlen, Schwinden und harte, trockene Böden.',
    }),
    Object.freeze({
        id: 'granite-highland', label: 'Granite highland', labelDe: 'Granit-Hochland', colour: '#9b958c',
        soilWeights: Object.freeze([['rock', 5], ['gravel', 3], ['sand', 2]]),
        deposits: Object.freeze([['stone', 5], ['tin', 2], ['copper', 2], ['gold', 1], ['gems', 1]]),
        depositChance: 0.19, caveChance: 0.14, caveKinds: Object.freeze(['fissure']),
        flood: 0.10, erosion: 0.62, noteDe: 'Harter Granit: gerundete Rücken, Blockhalden und edle Erzadern.',
    }),
    Object.freeze({
        id: 'volcanic-belt', label: 'Volcanic belt', labelDe: 'Vulkanischer Gürtel', colour: '#7b756f',
        soilWeights: Object.freeze([['rock', 4], ['gravel', 3], ['sand', 2], ['loam', 1]]),
        deposits: Object.freeze([['basalt', 4], ['sulfur', 3], ['obsidian', 2], ['copper', 2], ['gold', 1]]),
        depositChance: 0.18, caveChance: 0.34, caveKinds: Object.freeze(['lava-tube', 'cave']),
        flood: 0.08, erosion: 0.70, noteDe: 'Erstarrte Lavadecken, Ascheböden und Lavaröhren unter der Oberfläche.',
    }),
    Object.freeze({
        id: 'coastal-dunes', label: 'Coastal dunes', labelDe: 'Küstendünen', colour: '#cbb98f',
        soilWeights: Object.freeze([['sand', 6], ['gravel', 2], ['loam', 1]]),
        deposits: Object.freeze([['sand', 6], ['salt', 3], ['shells', 2], ['groundwater', 1]]),
        depositChance: 0.21, caveChance: 0.03, caveKinds: Object.freeze(['fissure']),
        flood: 0.48, erosion: 1.22, noteDe: 'Windverlagerte Dünen: lockerer Sand, Salz und wenig Süßwasser.',
    }),
    Object.freeze({
        id: 'glacial-till', label: 'Glacial till', labelDe: 'Glaziale Grundmoräne', colour: '#9d9a82',
        soilWeights: Object.freeze([['loam', 4], ['gravel', 3], ['clay', 2], ['sand', 1]]),
        deposits: Object.freeze([['gravel', 5], ['clay', 3], ['stone', 2], ['groundwater', 2]]),
        depositChance: 0.22, caveChance: 0.04, caveKinds: Object.freeze(['fissure']),
        flood: 0.30, erosion: 0.78, noteDe: 'Eiszeitliche Grundmoräne: Findlinge, Kieslinsen und schwerer Geschiebelehm.',
    }),
    Object.freeze({
        id: 'marsh-basin', label: 'Marsh basin', labelDe: 'Moorbecken', colour: '#77835f',
        soilWeights: Object.freeze([['peat', 6], ['silt', 2], ['clay', 2]]),
        deposits: Object.freeze([['peat', 6], ['bog-iron', 2], ['clay', 1], ['groundwater', 2]]),
        depositChance: 0.23, caveChance: 0.02, caveKinds: Object.freeze(['sinkhole']),
        flood: 0.96, erosion: 0.22, noteDe: 'Wasser gesättigtes Moor: tiefe Torfschichten, Raseneisen und kein tragfähiger Grund.',
    }),
    Object.freeze({
        id: 'arid-badlands', label: 'Arid badlands', labelDe: 'Trockene Badlands', colour: '#b9986e',
        soilWeights: Object.freeze([['sand', 4], ['gravel', 3], ['rock', 3], ['clay', 1]]),
        deposits: Object.freeze([['salt', 4], ['gypsum', 3], ['copper', 2], ['stone', 2], ['gems', 1]]),
        depositChance: 0.19, caveChance: 0.16, caveKinds: Object.freeze(['rockshelter', 'fissure']),
        flood: 0.18, erosion: 1.30, noteDe: 'Zerschnittene Trockentäler: Salz, Gips, Kupfer und heftige Sturzfluten.',
    }),
    Object.freeze({
        id: 'tundra-shield', label: 'Tundra shield', labelDe: 'Tundra-Schild', colour: '#8f9690',
        soilWeights: Object.freeze([['rock', 4], ['gravel', 3], ['peat', 2], ['sand', 1]]),
        deposits: Object.freeze([['stone', 4], ['copper', 2], ['iron', 2], ['groundwater', 1]]),
        depositChance: 0.15, caveChance: 0.10, caveKinds: Object.freeze(['fissure']),
        flood: 0.26, erosion: 0.58, noteDe: 'Permafrostgeprägter Schild: flache Felsen, Frostmuster und zähe Erze.',
    }),
]);

const REGION_BY_ID = Object.freeze(Object.fromEntries(GEOLOGY_REGIONS.map(entry => [entry.id, entry])));

// A deposit is finite. The catalogue names what the realm can actually use:
// construction stone, clay, sand, gravel, peat, salt, and real ore veins whose
// value is paid in gold through the normal treasury.
export const GEOLOGY_MINERALS = Object.freeze({
    sand: Object.freeze({ id: 'sand', labelDe: 'Sand', kind: 'sand', resource: 'stone', value: 1.0, vein: false, unit: 't', colour: '#d6c48f', noteDe: 'Bausand und Glasgrundlage' }),
    gravel: Object.freeze({ id: 'gravel', labelDe: 'Kies', kind: 'gravel', resource: 'stone', value: 1.0, vein: false, unit: 't', colour: '#a9a493', noteDe: 'Wege, Fundamente und Betonzuschlag' }),
    clay: Object.freeze({ id: 'clay', labelDe: 'Ziegelton', kind: 'clay', resource: 'stone', value: 1.1, vein: false, unit: 't', colour: '#a5754f', noteDe: 'Ziegel, Ofenauskleidung und Töpferware' }),
    stone: Object.freeze({ id: 'stone', labelDe: 'Bruchstein', kind: 'stone', resource: 'stone', value: 1.0, vein: false, unit: 't', colour: '#9b9b92', noteDe: 'Mauersteine und Schotter' }),
    marble: Object.freeze({ id: 'marble', labelDe: 'Marmor', kind: 'stone', resource: 'stone', value: 1.6, vein: false, unit: 't', colour: '#d8d6cc', noteDe: 'Feiner Werkstein für Repräsentationsbauten' }),
    basalt: Object.freeze({ id: 'basalt', labelDe: 'Basalt', kind: 'stone', resource: 'stone', value: 1.2, vein: false, unit: 't', colour: '#6d6a66', noteDe: 'Harter Pflaster- und Mauerstein' }),
    peat: Object.freeze({ id: 'peat', labelDe: 'Torf', kind: 'peat', resource: 'gold', value: 0.45, vein: false, unit: 't', colour: '#544a36', noteDe: 'Brennstoff und Moorerde' }),
    salt: Object.freeze({ id: 'salt', labelDe: 'Salz', kind: 'salt', resource: 'gold', value: 1.25, vein: false, unit: 't', colour: '#d9d7cc', noteDe: 'Konservierung und Fernhandel' }),
    gypsum: Object.freeze({ id: 'gypsum', labelDe: 'Gips', kind: 'salt', resource: 'gold', value: 0.8, vein: false, unit: 't', colour: '#cfc9ba', noteDe: 'Mörtel, Stuck und Dünger' }),
    sulfur: Object.freeze({ id: 'sulfur', labelDe: 'Schwefel', kind: 'salt', resource: 'gold', value: 1.0, vein: false, unit: 't', colour: '#c8b04a', noteDe: 'Arznei, Brandmittel und Handel' }),
    obsidian: Object.freeze({ id: 'obsidian', labelDe: 'Obsidian', kind: 'stone', resource: 'stone', value: 2.0, vein: false, unit: 't', colour: '#3f3d46', noteDe: 'Scharfer Glasmantel und Zierstein' }),
    shells: Object.freeze({ id: 'shells', labelDe: 'Muschelkalk', kind: 'salt', resource: 'gold', value: 0.55, vein: false, unit: 't', colour: '#d8cdb4', noteDe: 'Kalkbrand und Ziergut' }),
    'bog-iron': Object.freeze({ id: 'bog-iron', labelDe: 'Raseneisen', kind: 'ore', resource: 'gold', value: 1.15, vein: false, unit: 't', colour: '#7a5236', noteDe: 'Flach aus dem Moor gewonnenes Eisen' }),
    iron: Object.freeze({ id: 'iron', labelDe: 'Eisenerz', kind: 'ore', resource: 'gold', value: 1.65, vein: true, unit: 't', colour: '#8a5a44', noteDe: 'Roteisenader für Werkzeug und Nägel' }),
    copper: Object.freeze({ id: 'copper', labelDe: 'Kupfererz', kind: 'ore', resource: 'gold', value: 2.2, vein: true, unit: 't', colour: '#7f9a67', noteDe: 'Grünspanige Ader für Gefäße und Münzen' }),
    tin: Object.freeze({ id: 'tin', labelDe: 'Zinnerz', kind: 'ore', resource: 'gold', value: 2.9, vein: true, unit: 't', colour: '#8d8f99', noteDe: 'Seltenes Legierungsmetall' }),
    lead: Object.freeze({ id: 'lead', labelDe: 'Bleiglanz', kind: 'ore', resource: 'gold', value: 1.4, vein: true, unit: 't', colour: '#6e737c', noteDe: 'Weiches Metall und Silberbegleiter' }),
    gold: Object.freeze({ id: 'gold', labelDe: 'Goldader', kind: 'ore', resource: 'gold', value: 5.2, vein: true, unit: 't', colour: '#c9a23c', noteDe: 'Gediegenes Edelmetall in Quarz' }),
    gems: Object.freeze({ id: 'gems', labelDe: 'Edelsteine', kind: 'ore', resource: 'gold', value: 7.0, vein: true, unit: 't', colour: '#8a6fb0', noteDe: 'Klare Kristalle in Drusen und Klüften' }),
    groundwater: Object.freeze({ id: 'groundwater', labelDe: 'Grundwasser', kind: 'water', resource: null, value: 0, vein: false, unit: 'm³', colour: '#6d9bb0', noteDe: 'Brauchbares Grundwasser für Brunnen und Felder' }),
});

const MINERAL_BY_ID = Object.freeze(Object.fromEntries(Object.entries(GEOLOGY_MINERALS)));

const clamp = (value, min, max) => Math.max(min, Math.min(max, Number.isFinite(Number(value)) ? Number(value) : min));
const clamp01 = value => clamp(value, 0, 1);
const number = (value, fallback = 0) => Number.isFinite(Number(value)) ? Number(value) : fallback;
const round = (value, digits = 3) => Math.round((Number(value) || 0) * 10 ** digits) / 10 ** digits;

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

function pickWeighted(entries, roll) {
    const total = entries.reduce((sum, entry) => sum + Math.max(0, number(entry[1])), 0);
    if (!entries.length || total <= 0) return entries[0]?.[0] || null;
    let cursor = roll * total;
    for (const entry of entries) {
        cursor -= Math.max(0, number(entry[1]));
        if (cursor <= 0) return entry[0];
    }
    return entries[entries.length - 1][0];
}

function smoothstep(edge0, edge1, value) {
    const t = clamp01((Number(value) - edge0) / (edge1 - edge0 || 1e-6));
    return t * t * (3 - 2 * t);
}

export function geologySoilById(id) {
    return SOIL_BY_ID[id] || null;
}

export function geologyRegionById(id) {
    return REGION_BY_ID[id] || null;
}

export function geologyMineralById(id) {
    return MINERAL_BY_ID[id] || null;
}

// The raw terrain fertility formula is the same one the shared resource
// geography uses, so a field survey and a geology survey start from one number.
export function geologyRawFertility(context = {}) {
    const supplied = Number(context.terrainFertility);
    if (Number.isFinite(supplied) && supplied > 0) return clamp(supplied, 0, 100);
    const height = clamp01(context.height);
    const moisture = clamp01(context.moisture);
    return clamp01(0.18 + moisture * 0.72 + (0.58 - height) * 0.28) * 100;
}

// Broad, contiguous provinces. A 16-tile patch hash keeps a province larger
// than a screen, while the local soil area inside it is smaller.
export function geologyRegionFor(context = {}) {
    const x = Math.floor(number(context.x));
    const y = Math.floor(number(context.y));
    const seed = Math.max(1, Math.floor(number(context.seed, 1)));
    const climate = String(context.climate || 'temperate');
    const height = clamp01(context.height);
    const sea = clamp01(context.sea);
    const moisture = clamp01(context.moisture);
    const elevation = clamp01((height - sea) / Math.max(0.001, 1 - sea));
    const patch = unit(seed, Math.floor(x / 16), Math.floor(y / 16), 11);

    if (climate === 'volcanic') return REGION_BY_ID['volcanic-belt'];
    if (climate === 'arid' && moisture < 0.36) return REGION_BY_ID['arid-badlands'];
    if (climate === 'coastal' && elevation < 0.08 && moisture < 0.58) return REGION_BY_ID['coastal-dunes'];
    if (climate === 'tundra' || climate === 'snow') {
        return patch < 0.58 ? REGION_BY_ID['tundra-shield'] : REGION_BY_ID['glacial-till'];
    }
    if (climate === 'swamp') {
        return patch < 0.64 ? REGION_BY_ID['marsh-basin'] : REGION_BY_ID['river-plain'];
    }
    if (climate === 'mountain') {
        if (elevation > 0.44) {
            if (patch < 0.46) return REGION_BY_ID['limestone-karst'];
            if (patch < 0.78) return REGION_BY_ID['granite-highland'];
            return REGION_BY_ID['sandstone-upland'];
        }
        return patch < 0.52 ? REGION_BY_ID['glacial-till'] : REGION_BY_ID['limestone-karst'];
    }
    if (elevation < 0.045 && moisture > 0.56) return REGION_BY_ID['marsh-basin'];
    if (elevation < 0.10 && moisture > 0.44) {
        return patch < 0.66 ? REGION_BY_ID['river-plain'] : REGION_BY_ID['clay-basin'];
    }
    if (elevation > 0.42) {
        if (patch < 0.42) return REGION_BY_ID['limestone-karst'];
        if (patch < 0.76) return REGION_BY_ID['sandstone-upland'];
        return REGION_BY_ID['granite-highland'];
    }
    if (moisture > 0.70) return patch < 0.58 ? REGION_BY_ID['marsh-basin'] : REGION_BY_ID['clay-basin'];
    if (moisture < 0.30 && Number(context.temperature) > 0.60) return REGION_BY_ID['arid-badlands'];
    if (patch < 0.56) return REGION_BY_ID['loess-plateau'];
    if (patch < 0.82) return REGION_BY_ID['glacial-till'];
    return REGION_BY_ID['sandstone-upland'];
}

// A soil area is roughly seven tiles across. The patch, not the tile, owns the
// local fertility ceiling, so the player sees distinct fields of good and poor
// ground instead of per-tile noise.
export function geologySoilAreaFor(context = {}, region = null) {
    const x = Math.floor(number(context.x));
    const y = Math.floor(number(context.y));
    const seed = Math.max(1, Math.floor(number(context.seed, 1)));
    const province = region || geologyRegionFor(context);
    const patchX = Math.floor(x / 7);
    const patchY = Math.floor(y / 7);
    let soilId = pickWeighted(province.soilWeights, unit(seed, patchX, patchY, 41));
    // A narrow edge band lets a second soil reach into the area without turning
    // the map into a checkerboard.
    if (unit(seed, x, y, 42) < 0.13) {
        soilId = pickWeighted(province.soilWeights, unit(seed, patchX, patchY, 43));
    }
    const soil = SOIL_BY_ID[soilId] || GEOLOGY_SOIL_TYPES[0];
    const patchFertility = 0.82 + unit(seed, patchX, patchY, 44) * 0.32;
    return { soil, patchX, patchY, patchFertility };
}

export function geologyCompositionFor(soil, context = {}) {
    const x = Math.floor(number(context.x));
    const y = Math.floor(number(context.y));
    const seed = Math.max(1, Math.floor(number(context.seed, 1)));
    const base = soil?.composition || GEOLOGY_SOIL_TYPES[0].composition;
    const keys = ['clay', 'sand', 'gravel', 'rock', 'silt', 'organic', 'chalk'];
    const values = {};
    let total = 0;
    keys.forEach((key, index) => {
        const raw = Math.max(0, number(base[key]) + (unit(seed, x, y, 50 + index) - 0.5) * 0.07);
        values[key] = raw;
        total += raw;
    });
    const composition = {};
    keys.forEach(key => { composition[key] = round(values[key] / Math.max(1e-6, total), 3); });
    return composition;
}

export function geologyErosionFor(context = {}, soil = GEOLOGY_SOIL_TYPES[0], region = null, composition = null) {
    const slope = clamp01(context.slope);
    const moisture = clamp01(context.moisture);
    const cover = clamp01(context.vegetationCover ?? 0.55);
    const hedge = clamp01(context.hedgeProtection);
    const terrace = context.terrace ? 0.50 : 0;
    const drainage = context.drainage ? 0.12 : 0;
    const organic = clamp01(composition?.organic ?? 0);
    const regional = number(region?.erosion, 1);
    const risk = clamp01(number(soil.erodibility, 0.5)
        * (0.26 + slope * 1.30)
        * (0.28 + moisture * 0.88)
        * (1 - cover * 0.42)
        * (1 - hedge * 0.32)
        * (1 - terrace)
        * (1 - drainage)
        * (1 - organic * 0.35)
        * regional);
    const level = risk < 0.12 ? 'stable' : risk < 0.28 ? 'slight' : risk < 0.50 ? 'moderate' : 'severe';
    return {
        risk: round(risk, 3),
        level,
        levelDe: { stable: 'stabil', slight: 'leicht', moderate: 'mittel', severe: 'stark' }[level],
        soilLossCmPerYear: round(risk * 4.2, 1),
        noteDe: level === 'stable'
            ? 'Der Boden liegt fest; Vegetation und Relief bremsen den Abtrag.'
            : level === 'slight'
                ? 'Leichter Abtrag an Kanten und Hängen; Hecken und Terrassen helfen.'
                : level === 'moderate'
                    ? 'Messbarer Bodenabtrag: hangaufwärts locker, hangabwärts Schlamm.'
                    : 'Starker Abtrag: ohne Terrassen, Hecken oder Bewuchs verliert der Acker seine Krume.',
    };
}

export function geologyFloodFor(context = {}, region = null, soil = GEOLOGY_SOIL_TYPES[0]) {
    const height = clamp01(context.height);
    const sea = clamp01(context.sea);
    const moisture = clamp01(context.moisture);
    const elevation = clamp01((height - sea) / Math.max(0.001, 1 - sea));
    const low = 1 - smoothstep(0.015, 0.125, elevation);
    const regional = number(region?.flood, 0.35);
    const drainage = context.drainage ? 0.42 : 0;
    const terrace = context.terrace ? 0.08 : 0;
    const risk = clamp01((low * 0.70 + moisture * 0.30) * regional - drainage - terrace);
    const floodplain = elevation < 0.095 && (regional > 0.35 || moisture > 0.55);
    return {
        floodplain,
        risk: round(risk, 3),
        level: risk < 0.12 ? 'dry' : risk < 0.32 ? 'low' : risk < 0.58 ? 'seasonal' : 'high',
        levelDe: risk < 0.12 ? 'trocken' : risk < 0.32 ? 'gering' : risk < 0.58 ? 'saisonal' : 'hoch',
        depthCm: Math.round(risk * 110),
        returnYears: risk >= 0.60 ? 2 : risk >= 0.32 ? 5 : risk >= 0.15 ? 12 : 40,
        siltBonus: context.silt ? clamp(number(context.silt), 0, 5) : 0,
        noteDe: floodplain
            ? 'Überschwemmungsgebiet: fruchtbarer Auenboden, aber Frühjahrshochwasser kann die Saat nehmen.'
            : 'Kein Überschwemmungsgebiet; nur seltene Sturzfluten erreichen diese Höhe.',
    };
}

// Deposits cluster in 8-tile blocks and only a fraction of the block's tiles
// carries one. This keeps a mineral map readable and bounded.
export function geologyDepositFor(context = {}, region = null) {
    const x = Math.floor(number(context.x));
    const y = Math.floor(number(context.y));
    const seed = Math.max(1, Math.floor(number(context.seed, 1)));
    const province = region || geologyRegionFor(context);
    const resourceLevel = clamp(number(context.resources, 50), 0, 100);
    const block = 8;
    const blockChance = number(province.depositChance, 0.14) + (resourceLevel - 50) * 0.0006;
    if (unit(seed, Math.floor(x / block), Math.floor(y / block), 71) >= blockChance) return null;
    if (unit(seed, x, y, 72) >= 0.10) return null;
    const mineralId = pickWeighted(province.deposits, unit(seed, x, y, 73));
    const mineral = MINERAL_BY_ID[mineralId];
    if (!mineral) return null;
    const richness = round(0.72 + unit(seed, x, y, 74) * 0.66, 2);
    const reserve = Math.max(12, Math.round((42 + unit(seed, x, y, 75) * 210) * richness
        * (0.82 + (resourceLevel - 50) * 0.004)));
    const vein = Boolean(mineral.vein);
    return {
        id: mineral.id,
        mineral,
        labelDe: mineral.labelDe,
        kind: mineral.kind,
        vein,
        unit: mineral.unit,
        resource: mineral.resource,
        value: mineral.value,
        richness,
        reserve,
        depthM: vein ? Math.round(18 + unit(seed, x, y, 76) * 170) : Math.round(2 + unit(seed, x, y, 76) * 22),
        strikeDeg: vein ? Math.round(unit(seed, x, y, 77) * 360) : null,
        dipDeg: vein ? Math.round(28 + unit(seed, x, y, 78) * 52) : null,
        surface: !vein || unit(seed, x, y, 79) > 0.45,
        noteDe: mineral.noteDe,
    };
}

// Caves are local, clustered and rare: a province block must be cave-bearing,
// and only a small fraction of its tiles opens into the cavity.
export function geologyCaveFor(context = {}, region = null) {
    const x = Math.floor(number(context.x));
    const y = Math.floor(number(context.y));
    const seed = Math.max(1, Math.floor(number(context.seed, 1)));
    const province = region || geologyRegionFor(context);
    const block = 12;
    const blockChance = number(province.caveChance, 0.1);
    if (unit(seed, Math.floor(x / block), Math.floor(y / block), 61) >= blockChance) return null;
    if (unit(seed, x, y, 62) >= 0.006) return null;
    const kinds = province.caveKinds || ['cave'];
    const kind = kinds[Math.floor(unit(seed, x, y, 63) * kinds.length) % kinds.length];
    const kindLabels = {
        cave: 'Höhle', cavern: 'Höhlenhalle', sinkhole: 'Erdfall', 'lava-tube': 'Lavaröhre',
        rockshelter: 'Felsdach', fissure: 'Kluft',
    };
    const stability = round(0.34 + unit(seed, x, y, 64) * 0.62, 2);
    return {
        id: 'cave-' + x + '-' + y,
        kind,
        labelDe: kindLabels[kind] || 'Hohlraum',
        lengthM: Math.round(12 + unit(seed, x, y, 65) * 240),
        depthM: Math.round(4 + unit(seed, x, y, 66) * 90),
        stability,
        hazard: round(1 - stability, 2),
        noteDe: kind === 'lava-tube'
            ? 'Erstarrte Lavaröhre: trocken, großräumig, aber dünne Decke.'
            : kind === 'cavern'
                ? 'Weite Kalkhalle: eindrucksvoll, aber eine Gründung darüber braucht Pfähle.'
                : kind === 'sinkhole'
                    ? 'Erdfall über einer Kluft: Wasser verschwindet, der Baugrund Sackung.'
                    : kind === 'fissure'
                        ? 'Tiefe Kluft: kein begehbarer Gang, aber ein ernster Gründungshinweis.'
                        : 'Unterirdischer Hohlraum: die Oberfläche trägt weniger als sie zeigt.',
    };
}

export function geologyMarkerFor(context = {}, region = null) {
    const cave = geologyCaveFor(context, region);
    const deposit = geologyDepositFor(context, region);
    if (!deposit && !cave) return null;
    if (deposit?.mineral?.kind === 'water') {
        return cave ? { kind: 'cave', labelDe: cave.labelDe, colour: '#4c4a42' } : null;
    }
    if (deposit) {
        return {
            kind: deposit.vein ? 'vein' : deposit.kind === 'peat' ? 'peat' : 'quarry',
            labelDe: deposit.labelDe,
            colour: deposit.mineral.colour,
            vein: deposit.vein,
        };
    }
    return { kind: 'cave', labelDe: cave.labelDe, colour: '#4c4a42' };
}

export function geologyProfileAt(x, y, context = {}) {
    const tx = Math.floor(number(x, context.x));
    const ty = Math.floor(number(y, context.y));
    const seed = Math.max(1, Math.floor(number(context.seed, 1)));
    const climate = String(context.climate || 'temperate');
    const height = clamp01(context.height);
    const sea = clamp01(context.sea);
    const moisture = clamp01(context.moisture);
    const temperature = clamp01(context.temperature);
    const baseContext = {
        ...context, x: tx, y: ty, seed, climate, height, sea, moisture, temperature,
        terrainFertility: context.terrainFertility,
        resources: context.resources,
    };
    const region = geologyRegionFor(baseContext);
    const area = geologySoilAreaFor(baseContext, region);
    const soil = area.soil;
    const composition = geologyCompositionFor(soil, baseContext);
    const erosion = geologyErosionFor(baseContext, soil, region, composition);
    const flood = geologyFloodFor(baseContext, region, soil);
    const deposit = geologyDepositFor(baseContext, region);
    const cave = geologyCaveFor(baseContext, region);
    const rawFertility = geologyRawFertility(baseContext);
    const siltBonus = flood.siltBonus;
    const maxFertility = clamp(Math.round(
        rawFertility
        * soil.fertility
        * area.patchFertility
        * (1 - erosion.risk * 0.30)
        * (flood.floodplain ? 1.06 : 1)
        + siltBonus * 2.0
    ), 8, 100);
    const growthFactor = clamp(0.90
        + (maxFertility - 50) * 0.0024
        + (context.terrace ? 0.08 : 0)
        - erosion.risk * 0.12
        - flood.risk * 0.05, 0.75, 1.18);
    const depletionFactor = clamp(1.20 - soil.fertility * 0.35 + erosion.risk * 0.16, 0.72, 1.42);
    const bearing = clamp01(soil.bearing
        * (1 - erosion.risk * 0.18)
        - (cave ? 0.22 + cave.hazard * 0.12 : 0)
        - flood.risk * 0.16
        + (context.drainage ? 0.15 : 0)
        + (context.terrace ? 0.06 : 0));
    const workFactor = clamp(soil.work
        * (1 + erosion.risk * 0.12)
        * (cave ? 1.07 : 1)
        * (flood.risk > 0.5 && !context.drainage ? 1.06 : 1), 0.78, 1.55);
    const foundation = bearing < 0.36 ? 'deep-piles' : bearing < 0.56 ? 'broad-footing' : 'shallow-footing';
    const foundationLabelDe = foundation === 'deep-piles'
        ? 'Tiefgründung auf Pfählen'
        : foundation === 'broad-footing'
            ? 'Breite Fundamentplatte'
            : 'Flaches Streifenfundament';
    const requirements = new Set([1, 2, 3, 4, 9, 10]);
    if (flood.floodplain || flood.risk >= 0.15) requirements.add(5);
    if (deposit) requirements.add(6);
    if (deposit?.vein) requirements.add(7);
    if (cave) requirements.add(8);
    return {
        version: GEOLOGY_VERSION,
        x: tx,
        y: ty,
        seed,
        climate,
        slope: round(clamp01(context.slope), 2),
        region: {
            id: region.id, labelDe: region.labelDe, label: region.label, colour: region.colour,
            noteDe: region.noteDe,
        },
        soil: {
            id: soil.id, labelDe: soil.labelDe, label: soil.label,
            colour: soil.colour, noteDe: soil.noteDe,
            drainage: round(soil.drainage, 2), bearing: round(soil.bearing, 2),
            work: round(soil.work, 2), fertilityFactor: round(soil.fertility, 2),
        },
        composition,
        patch: { x: area.patchX, y: area.patchY, fertilityFactor: round(area.patchFertility, 2) },
        rawFertility: round(rawFertility, 1),
        fertility: maxFertility,
        erosion,
        flood,
        deposit: deposit ? {
            ...deposit,
            mineral: {
                id: deposit.mineral.id, labelDe: deposit.mineral.labelDe,
                kind: deposit.mineral.kind, resource: deposit.mineral.resource,
                value: deposit.mineral.value, colour: deposit.mineral.colour,
            },
            remaining: deposit.reserve,
            verified: false,
        } : null,
        cave: cave ? { ...cave, surveyed: false } : null,
        aquifer: Boolean(deposit?.mineral?.kind === 'water') || soil.drainage >= 0.8 || region.flood >= 0.6,
        agriculture: {
            maxFertility,
            fertility: maxFertility,
            growthFactor: round(growthFactor, 2),
            depletionFactor: round(depletionFactor, 2),
            floodRisk: flood.risk,
            erosionRisk: erosion.risk,
            terrace: Boolean(context.terrace),
            drainage: Boolean(context.drainage),
            silt: round(siltBonus, 1),
            noteDe: soil.fertility >= 0.8
                ? 'Tiefgründiger Boden mit gutem Ertragspotenzial.'
                : soil.fertility <= 0.3
                    ? 'Dünner oder nasser Boden; nur mit Düngung und Entwässerung ertragreich.'
                    : 'Mittlerer Ackerboden; Fruchtfolge und Bodenpflege halten den Ertrag.',
        },
        construction: {
            bearing: round(bearing, 2),
            workFactor: round(workFactor, 2),
            foundation,
            foundationLabelDe,
            caveRisk: cave ? round(cave.hazard, 2) : 0,
            floodRisk: flood.risk,
            noteDe: foundation === 'deep-piles'
                ? 'Weicher oder hohler Untergrund: Pfähle und mehr Bauzeit sind nötig.'
                : foundation === 'broad-footing'
                    ? 'Mäßig tragfähig: eine breite Platte verteilt die Last.'
                    : 'Tragfähiger Grund; ein flaches Fundament genügt.',
        },
        requirements: [...requirements].sort((a, b) => a - b),
        activeCount: requirements.size,
    };
}

export const GEOLOGY_LIMITS = Object.freeze({
    version: GEOLOGY_VERSION,
    tileLimit: 512,
    history: 24,
    prospectCost: Object.freeze({ gold: 6 }),
    mineCost: Object.freeze({ gold: 2 }),
    terraceCost: Object.freeze({ stone: 12, gold: 4 }),
    drainageCost: Object.freeze({ wood: 8, stone: 6 }),
    repairShare: 0.5,
    terraceLifeYears: 70,
    drainageLifeYears: 55,
});
