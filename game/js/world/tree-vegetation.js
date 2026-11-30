// 1.3 — Trees and vegetation.
//
// This is the named, player-facing view over the woodland that already exists.
// It does not own a second forest model: the stand, species mix, age structure,
// ground layers, soil and seasonal foliage come from `forestStandAt()` and
// `vegetationDensityAt()`. What this module adds is a parcel-level reading that
// names the individual tree cohorts on one tile — species, size, age, dead
// stems, stumps, shrubs and hedges, flowers/grasses/ferns/herbs, rare and
// medicinal plants and the soil grade — and the 15-point 1.3 manifest with the
// points that actually apply at that tile.
//
// The persistent part (a felled tree, a planted sapling) lives in
// `systems/tree-vegetation.js`; this module stays pure. `records` is passed in
// so the renderer, survey and save can never disagree about a stump.
import {
    FOREST_GOODS, FOREST_SPECIES, forestAgeScale, forestGoodsFor, forestStandAt,
} from './forest-ecology.js';
import { vegetationDensityAt } from './vegetation-density.js';
import { seasonalState } from './season.js';

export const TREE_VEGETATION_VERSION = 1;
export const TREE_VEGETATION_TILE_LIMIT = 512;
export const TREE_FELLED_PER_TILE_LIMIT = 6;
export const TREE_PLANTED_PER_TILE_LIMIT = 3;
export const TREE_STUMP_LIFE_YEARS = 25;
export const TREE_SAPLING_GROWTH_YEARS = 4;
export const TREE_ESTABLISHED_LIMIT = 3;
export const TREE_COHORT_LIMIT = 6;
export const TREE_HEDGE_LIFE_YEARS = 30;
export const TREE_HEDGE_LIMIT = 1;
export const TREE_HEDGE_COST = Object.freeze({ gold: 4, wood: 2 });
export const TREE_HEDGE_TEND_COST = Object.freeze({ gold: 2 });
export const TREE_SOIL_EFFECT_LIMIT = Object.freeze({ humus: 0.18, compaction: 0.18 });
export const TREE_MEDICINAL_GOODS = Object.freeze(new Set([
    'herbs', 'valerian', 'woodruff', 'linden-flower', 'wild-garlic', 'yarrow',
    'chamomile', 'bog-orchid', 'sphagnum', 'yew-berries', 'juniper-berries',
    'birch-sap', 'honey',
]));

// A species is not only a name and a colour. These traits are deliberately
// shared by the survey, planting economics, annual growth and felling yield.
// Species outside the explicit list still receive deterministic derived traits,
// so tropical and future species never become second-class names.
export const TREE_SPECIES_TRAITS = Object.freeze({
    oak: Object.freeze({ growth: 0.52, lifespan: 320, timberYield: 1.28, timberValue: 1.25, shade: 0.82, drought: 0.60, fire: 0.34, soilHumus: 0.92, compactionTolerance: 0.58, coppice: 1.20, noteDe: 'Langlebiges Wertholz, tiefe Wurzeln, gute Bodenruhe' }),
    beech: Object.freeze({ growth: 0.58, lifespan: 240, timberYield: 1.10, timberValue: 1.06, shade: 0.96, drought: 0.32, fire: 0.28, soilHumus: 0.98, compactionTolerance: 0.44, coppice: 0.55, noteDe: 'Schattenspender und Laubhumusbildner, empfindlich gegen Trockenheit' }),
    birch: Object.freeze({ growth: 1.02, lifespan: 82, timberYield: 0.78, timberValue: 0.82, shade: 0.18, drought: 0.62, fire: 0.44, soilHumus: 0.60, compactionTolerance: 0.72, coppice: 0.80, noteDe: 'Schneller Pionier auf Lichtungen und Rohboden' }),
    maple: Object.freeze({ growth: 0.74, lifespan: 180, timberYield: 0.96, timberValue: 0.98, shade: 0.70, drought: 0.42, fire: 0.28, soilHumus: 0.86, compactionTolerance: 0.50, coppice: 0.65, noteDe: 'Ausgeglichener Mischbaum mit gutem Wertholz' }),
    chestnut: Object.freeze({ growth: 0.82, lifespan: 220, timberYield: 0.92, timberValue: 1.02, shade: 0.52, drought: 0.58, fire: 0.24, soilHumus: 0.78, compactionTolerance: 0.62, coppice: 0.90, noteDe: 'Mast und dauerhaftes Holz auf milden Böden' }),
    linden: Object.freeze({ growth: 0.70, lifespan: 250, timberYield: 0.84, timberValue: 0.96, shade: 0.76, drought: 0.38, fire: 0.24, soilHumus: 0.92, compactionTolerance: 0.52, coppice: 0.75, noteDe: 'Bienenweide, Lindenblüte und weiches Holz' }),
    elm: Object.freeze({ growth: 0.66, lifespan: 220, timberYield: 1.02, timberValue: 1.12, shade: 0.62, drought: 0.34, fire: 0.28, soilHumus: 0.84, compactionTolerance: 0.50, coppice: 0.60, noteDe: 'Zähes Wertholz auf frischen, nährstoffreichen Böden' }),
    alder: Object.freeze({ growth: 0.98, lifespan: 90, timberYield: 0.70, timberValue: 0.76, shade: 0.34, drought: 0.12, fire: 0.18, soilHumus: 1.14, compactionTolerance: 0.78, coppice: 1.10, noteDe: 'Stickstoffbinder an Wasser und feuchten Senken' }),
    ash: Object.freeze({ growth: 0.80, lifespan: 180, timberYield: 1.06, timberValue: 1.05, shade: 0.46, drought: 0.44, fire: 0.28, soilHumus: 0.80, compactionTolerance: 0.48, coppice: 0.82, noteDe: 'Elastisches Werkholz auf frischem Lehm' }),
    hornbeam: Object.freeze({ growth: 0.48, lifespan: 200, timberYield: 1.14, timberValue: 1.16, shade: 0.90, drought: 0.50, fire: 0.30, soilHumus: 0.88, compactionTolerance: 0.64, coppice: 1.15, noteDe: 'Sehr hartes Holz; langsam, schattenfest und schnittverträglich' }),
    rowan: Object.freeze({ growth: 0.92, lifespan: 90, timberYield: 0.58, timberValue: 0.72, shade: 0.28, drought: 0.65, fire: 0.34, soilHumus: 0.68, compactionTolerance: 0.70, coppice: 0.95, noteDe: 'Pionier mit Vogelbeeren für Wild und Markt' }),
    hazel: Object.freeze({ growth: 0.88, lifespan: 70, timberYield: 0.34, timberValue: 0.65, shade: 0.54, drought: 0.46, fire: 0.34, soilHumus: 0.80, compactionTolerance: 0.66, coppice: 1.30, noteDe: 'Stockausschlag und Haselnüsse; ideal für Hecken' }),
    willow: Object.freeze({ growth: 1.00, lifespan: 70, timberYield: 0.48, timberValue: 0.64, shade: 0.24, drought: 0.08, fire: 0.16, soilHumus: 0.88, compactionTolerance: 0.82, coppice: 1.40, noteDe: 'Schnelle Ufer- und Heckenart, biegsame Ruten' }),
    spruce: Object.freeze({ growth: 0.76, lifespan: 200, timberYield: 0.90, timberValue: 0.96, shade: 0.70, drought: 0.34, fire: 0.76, soilHumus: 0.40, compactionTolerance: 0.42, coppice: 0.20, noteDe: 'Nadelholz mit hoher Brandlast und saurem Nadelstreu' }),
    fir: Object.freeze({ growth: 0.66, lifespan: 250, timberYield: 1.02, timberValue: 1.18, shade: 0.86, drought: 0.38, fire: 0.70, soilHumus: 0.44, compactionTolerance: 0.38, coppice: 0.18, noteDe: 'Schattenfester Wertholz-Nadelbaum der Montanstufe' }),
    pine: Object.freeze({ growth: 0.82, lifespan: 220, timberYield: 1.00, timberValue: 1.00, shade: 0.32, drought: 0.88, fire: 0.82, soilHumus: 0.34, compactionTolerance: 0.84, coppice: 0.30, noteDe: 'Trockenfester Pionier mit hoher Harz- und Brandlast' }),
    larch: Object.freeze({ growth: 0.88, lifespan: 180, timberYield: 0.88, timberValue: 0.94, shade: 0.28, drought: 0.62, fire: 0.54, soilHumus: 0.46, compactionTolerance: 0.62, coppice: 0.25, noteDe: 'Lichtnadelbaum, der im Herbst seine Nadeln verliert' }),
    juniper: Object.freeze({ growth: 0.54, lifespan: 300, timberYield: 0.38, timberValue: 0.72, shade: 0.28, drought: 0.92, fire: 0.48, soilHumus: 0.42, compactionTolerance: 0.90, coppice: 0.35, noteDe: 'Zäher Magerkeitszeiger mit Wacholderbeeren' }),
    yew: Object.freeze({ growth: 0.32, lifespan: 620, timberYield: 0.46, timberValue: 1.42, shade: 0.96, drought: 0.68, fire: 0.32, soilHumus: 0.58, compactionTolerance: 0.56, coppice: 0.45, noteDe: 'Extrem langlebig, schattenfest und sehr wertvoll' }),
    'dwarf-pine': Object.freeze({ growth: 0.46, lifespan: 150, timberYield: 0.30, timberValue: 0.52, shade: 0.28, drought: 0.90, fire: 0.52, soilHumus: 0.38, compactionTolerance: 0.82, coppice: 0.25, noteDe: 'Windgebeugte Krummholzkiefer der oberen Stufe' }),
});

function derivedTreeTraits(profile) {
    const conifer = Boolean(profile.conifer);
    return {
        growth: round(clamp(0.42 + number(profile.height, 1) * 0.26 + number(profile.crown, 0.7) * 0.13
            - number(profile.timber, 0.8) * 0.06, 0.25, 1.15), 2),
        lifespan: Math.round(70 + number(profile.height, 1) * 90 + number(profile.timber, 0.8) * 80 + (conifer ? 50 : 0)),
        timberYield: round(clamp(number(profile.timber, 0.8), 0.25, 1.4), 2),
        timberValue: round(clamp(0.55 + number(profile.timber, 0.8) * 0.48 + (profile.wood ? 0.06 : 0), 0.45, 1.5), 2),
        shade: round(clamp(0.18 + number(profile.crown, 0.7) * 0.72, 0.1, 1), 2),
        drought: round(clamp((conifer ? 0.62 : 0.38) + (profile.wood === 'yew-timber' ? 0.08 : 0), 0.05, 0.95), 2),
        fire: round(clamp((conifer ? 0.55 : 0.28) + (profile.goods?.includes('resin') ? 0.22 : 0), 0.1, 0.95), 2),
        soilHumus: round(conifer ? 0.42 : 0.82, 2),
        compactionTolerance: round(conifer ? 0.58 : 0.62, 2),
        coppice: conifer ? 0.2 : 0.7,
        noteDe: conifer ? 'Standortgerechtes Nadelholz' : 'Laubbaum des regionalen Bestands',
    };
}

/** Real sapling clock: a pioneer reaches a workable stem before a slow oak. */
export function treeSaplingGrowthFor(id) {
    return round(clamp(number(treeTraitsFor(id)?.growth, 0.7), 0.3, 1.2), 2);
}

/** Shared traits for any catalogued tree, including tropical future species. */
export function treeTraitsFor(id) {
    const profile = FOREST_SPECIES[id];
    if (!profile) return null;
    const override = TREE_SPECIES_TRAITS[id] || {};
    return Object.freeze({
        id,
        label: profile.label,
        ...derivedTreeTraits(profile),
        ...override,
    });
}

export const TREE_VEGETATION_REQUIREMENTS = Object.freeze([
    { id: '1.3.1', key: 'tree-species', group: 'trees', label: 'Different tree species', labelDe: 'Verschiedene Baumarten' },
    { id: '1.3.2', key: 'tree-forms', group: 'trees', label: 'Different sizes and growth forms', labelDe: 'Unterschiedliche Größen und Wuchsformen' },
    { id: '1.3.3', key: 'tree-densities', group: 'trees', label: 'Different tree densities', labelDe: 'Unterschiedliche Baumdichten' },
    { id: '1.3.4', key: 'tree-ages', group: 'trees', label: 'Old, young and dead trees', labelDe: 'Alte, junge und abgestorbene Bäume' },
    { id: '1.3.5', key: 'biome-species', group: 'site', label: 'Tree species depending on the biome', labelDe: 'Unterschiedliche Baumarten abhängig vom Biom' },
    { id: '1.3.6', key: 'altitude-climate', group: 'site', label: 'Tree species depending on altitude and climate', labelDe: 'Unterschiedliche Baumarten abhängig von Höhenlage und Klima' },
    { id: '1.3.7', key: 'leaf-change', group: 'season', label: 'Leaf change through the year', labelDe: 'Laubwechsel im Jahresverlauf' },
    { id: '1.3.8', key: 'felling', group: 'use', label: 'Trees can be felled', labelDe: 'Bäume können gefällt werden' },
    { id: '1.3.9', key: 'stumps', group: 'use', label: 'Stumps remain after felling', labelDe: 'Baumstümpfe bleiben nach dem Fällen erhalten' },
    { id: '1.3.10', key: 'regrowth', group: 'use', label: 'Regrowing trees and afforestation', labelDe: 'Nachwachsende Bäume und Aufforstung' },
    { id: '1.3.11', key: 'fire', group: 'disturbance', label: 'Forest fires and natural regeneration', labelDe: 'Waldbrände und natürliche Regeneration' },
    { id: '1.3.12', key: 'shrubs', group: 'understory', label: 'Shrubs, bushes and hedges', labelDe: 'Sträucher, Büsche und Hecken' },
    { id: '1.3.13', key: 'ground-flora', group: 'understory', label: 'Flowers, grasses, ferns and herbs', labelDe: 'Blumen, Gräser, Farne und Kräuter' },
    { id: '1.3.14', key: 'rare-plants', group: 'understory', label: 'Rare plants and medicinal plants', labelDe: 'Seltene Pflanzen und Heilpflanzen' },
    { id: '1.3.15', key: 'soil', group: 'site', label: 'Vegetation depending on soil quality', labelDe: 'Unterschiedliche Vegetation je nach Bodenqualität' },
]);

export const TREE_VEGETATION_REQUIREMENT_IDS = Object.freeze(TREE_VEGETATION_REQUIREMENTS.map(entry => entry.id));

export const TREE_AGE_CLASSES = Object.freeze({
    young: Object.freeze({ id: 'young', label: 'Young', labelDe: 'Jung', size: 0.55, timber: 0.55 }),
    mature: Object.freeze({ id: 'mature', label: 'Mature', labelDe: 'Reif', size: 1, timber: 1 }),
    old: Object.freeze({ id: 'old', label: 'Old', labelDe: 'Alt', size: 1.24, timber: 1.16 }),
    dead: Object.freeze({ id: 'dead', label: 'Dead', labelDe: 'Abgestorben', size: 0.92, timber: 0.35 }),
});

export const TREE_LEAF_PHASES = Object.freeze({
    budding: Object.freeze({ id: 'budding', label: 'Budding', labelDe: 'Knospen' }),
    leaf: Object.freeze({ id: 'leaf', label: 'In leaf', labelDe: 'Belaubt' }),
    turning: Object.freeze({ id: 'turning', label: 'Turning', labelDe: 'Laubfärbung' }),
    bare: Object.freeze({ id: 'bare', label: 'Bare', labelDe: 'Kahl' }),
    evergreen: Object.freeze({ id: 'evergreen', label: 'Evergreen', labelDe: 'Immergrün' }),
});

export const TREE_SOIL_GRADES = Object.freeze([
    Object.freeze({ id: 'poor', label: 'Poor, thin soil', labelDe: 'Armer, flacher Boden', min: 0, max: 0.24, colour: '#93896b', bias: ['pine', 'birch', 'juniper', 'rowan'] }),
    Object.freeze({ id: 'thin', label: 'Thin soil', labelDe: 'Flacher Boden', min: 0.24, max: 0.40, colour: '#8a805f', bias: ['pine', 'birch', 'oak', 'hornbeam'] }),
    Object.freeze({ id: 'moderate', label: 'Moderate loam', labelDe: 'Mittlerer Lehmboden', min: 0.40, max: 0.57, colour: '#77694d', bias: ['oak', 'ash', 'maple', 'cherry'] }),
    Object.freeze({ id: 'rich', label: 'Rich woodland soil', labelDe: 'Nährstoffreicher Waldboden', min: 0.57, max: 0.74, colour: '#5f5138', bias: ['beech', 'linden', 'elm', 'maple'] }),
    Object.freeze({ id: 'deep', label: 'Deep humus', labelDe: 'Tiefer Humus', min: 0.74, max: 1.01, colour: '#4b3f2b', bias: ['beech', 'oak', 'chestnut', 'linden'] }),
]);

// The understory catalogue is a reading of the goods the stand already
// carries. It never adds a good that `FOREST_GOODS` or the stand does not know.
export const RARE_UNDERSTORY = Object.freeze([
    Object.freeze({ id: 'wild-garlic', labelDe: 'Bärlauch', rarity: 'common', medicinal: true, soils: ['rich', 'deep'], habitats: ['broadleaf', 'alluvial'], note: 'Frühjahrsaustrieb in feuchtem Laubwald' }),
    Object.freeze({ id: 'wood-sorrel', labelDe: 'Sauerklee', rarity: 'common', medicinal: true, soils: ['moderate', 'rich', 'deep'], habitats: ['broadleaf', 'conifer'], note: 'Säurezeiger auf moosigem Waldboden' }),
    Object.freeze({ id: 'woodruff', labelDe: 'Waldmeister', rarity: 'common', medicinal: true, soils: ['rich', 'deep'], habitats: ['broadleaf'], note: 'Duftkraut lichter Buchen- und Eichenwälder' }),
    Object.freeze({ id: 'valerian', labelDe: 'Baldrian', rarity: 'uncommon', medicinal: true, soils: ['moderate', 'rich'], habitats: ['edge', 'wet'], note: 'Feuchte Waldränder und Gräben' }),
    Object.freeze({ id: 'linden-flower', labelDe: 'Lindenblüte', rarity: 'common', medicinal: true, soils: ['rich', 'deep'], habitats: ['broadleaf'], note: 'Bienenweide und Hustentee' }),
    Object.freeze({ id: 'bog-herb', labelDe: 'Moorheilpflanze', rarity: 'rare', medicinal: true, soils: ['poor', 'thin', 'moderate'], habitats: ['wet'], note: 'Nur auf nassem, nährstoffarmem Torfboden' }),
    Object.freeze({ id: 'juniper-berries', labelDe: 'Wacholderbeere', rarity: 'uncommon', medicinal: true, soils: ['poor', 'thin'], habitats: ['dry', 'conifer'], note: 'Magerrasen, Heiden und lichte Nadelwälder' }),
    Object.freeze({ id: 'yew-berries', labelDe: 'Eibenbeere', rarity: 'rare', medicinal: true, soils: ['moderate', 'rich'], habitats: ['conifer', 'ancient'], note: 'Alte Eibenbestände; giftige Kerne' }),
    Object.freeze({ id: 'truffles', labelDe: 'Trüffel', rarity: 'rare', medicinal: false, soils: ['rich', 'deep'], habitats: ['broadleaf'], note: 'Unter Eiche und Buche, nur in alten Beständen' }),
    Object.freeze({ id: 'chanterelle', labelDe: 'Pfifferling', rarity: 'uncommon', medicinal: false, soils: ['moderate', 'rich'], habitats: ['conifer', 'mixed'], note: 'Sommermonate in moosigem Nadelmischwald' }),
    Object.freeze({ id: 'tinder-fungus', labelDe: 'Zunderschwamm', rarity: 'rare', medicinal: true, soils: ['moderate', 'rich'], habitats: ['broadleaf', 'ancient'], note: 'An alten Birken und Buchen' }),
    Object.freeze({ id: 'wild-strawberry', labelDe: 'Walderdbeere', rarity: 'common', medicinal: true, soils: ['moderate', 'rich'], habitats: ['edge', 'clearing'], note: 'Lichtungen und sonnige Waldränder' }),
]);

const SOIL_BY_ID = Object.freeze(Object.fromEntries(TREE_SOIL_GRADES.map(entry => [entry.id, entry])));
const AGE_ORDER = Object.freeze(['young', 'mature', 'old', 'dead']);

const clamp = (value, min, max) => Math.max(min, Math.min(max, Number.isFinite(Number(value)) ? Number(value) : min));
const clamp01 = value => clamp(value, 0, 1);
const number = (value, fallback = 0) => Number.isFinite(Number(value)) ? Number(value) : fallback;
const round = (value, digits = 2) => Math.round((Number(value) || 0) * 10 ** digits) / 10 ** digits;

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
    const total = entries.reduce((sum, entry) => sum + Math.max(0, number(entry.weight)), 0);
    if (!entries.length || total <= 0) return entries[0] || null;
    let cursor = roll * total;
    for (const entry of entries) {
        cursor -= Math.max(0, number(entry.weight));
        if (cursor <= 0) return entry;
    }
    return entries[entries.length - 1];
}

function gradeFor(value) {
    const score = clamp01(value);
    for (let index = TREE_SOIL_GRADES.length - 1; index >= 0; index--) {
        const grade = TREE_SOIL_GRADES[index];
        if (score >= grade.min && score < grade.max) return grade;
    }
    return TREE_SOIL_GRADES[0];
}

function altitudeBandFor(height) {
    if (height >= 0.82) return { id: 'subalpine', label: 'Subalpine', labelDe: 'Subalpin' };
    if (height >= 0.66) return { id: 'montane', label: 'Montane', labelDe: 'Montan' };
    if (height >= 0.45) return { id: 'hill', label: 'Hill country', labelDe: 'Hügelland' };
    return { id: 'lowland', label: 'Lowland', labelDe: 'Tiefland' };
}

function leafPhaseFor(stand, season) {
    if (!stand || number(stand.deciduousShare) < 0.18 || season.evergreenCanopy) return 'evergreen';
    if (season.season === 3) return 'bare';
    if (season.season === 2) return number(season.foliageTurn) > 0.58 ? 'bare' : 'turning';
    if (season.season === 0) return number(season.greenUp) > 0.46 ? 'leaf' : 'budding';
    return 'leaf';
}

// A parcel is one tile. The same tile always yields the same named cohort,
// because every sample is a hash of the world seed and the tile coordinates.
function stageFor(ageYears, traits) {
    const age = Math.max(0, number(ageYears));
    if (age < 5) return 'seedling';
    if (age < 25) return 'young';
    if (age < number(traits?.lifespan, 120) * 0.62) return 'mature';
    if (age < number(traits?.lifespan, 120)) return 'old';
    return 'dead';
}

function ageClassForStage(stage) {
    if (stage === 'dead') return 'dead';
    if (stage === 'old') return 'old';
    if (stage === 'mature') return 'mature';
    return 'young';
}

function cohortAge(entry, year) {
    if (entry?.age !== null && entry?.age !== undefined && Number.isFinite(Number(entry.age))) {
        return Math.max(0, Number(entry.age));
    }
    return Math.max(0, number(year, 1) - number(entry?.year, year));
}

function cohortFitFor(id, stand, soil, altitude, climate) {
    return treeSiteFitFor(id, stand, soil, altitude, climate);
}

/** Site fit used both by the planting chooser and by annual survival/growth. */
export function treeSiteFitFor(id, stand, soil, altitude, climate) {
    const profile = FOREST_SPECIES[id];
    const traits = treeTraitsFor(id);
    if (!profile || !traits) return { id, fit: 0, foreign: true, noteDe: 'Unbekannte Art' };
    const soilFit = (soil?.bias || []).includes(id) ? 1 : 0.48;
    const climateFit = profile.tropical ? climate === 'tropical' : climate !== 'tropical';
    const altitudeFit = altitude?.id === 'subalpine' ? !profile.tropical
        : altitude?.id === 'montane' ? !profile.tropical : true;
    const existing = Array.isArray(stand?.species) && stand.species.some(entry => entry.id === id);
    const moisture = number(stand?.moisture, 0.55);
    const humidityFit = profile.goods?.includes('willow-withies') || id === 'alder'
        ? 1 - Math.abs(moisture - 0.82) * 0.8
        : traits.drought > 0.75 ? 0.45 + moisture * 0.25 : 0.72;
    const fit = clamp01(0.20 + (soilFit * 0.25) + (climateFit ? 0.20 : 0)
        + (altitudeFit ? 0.14 : 0) + (existing ? 0.13 : 0) + humidityFit * 0.08);
    return {
        id, fit: round(fit, 2), foreign: !climateFit || !altitudeFit || fit < 0.45, soilFit, climateFit, altitudeFit, existing,
        noteDe: !climateFit ? 'Falsche Klimazone' : !altitudeFit ? 'Falsche Höhenstufe'
            : !soilFit ? 'Boden passt nur bedingt' : existing ? 'Standstypisch' : 'Standortgeeignet',
    };
}

function buildIndividuals(stand, x, y, seed, stockRatio, records) {
    if (!stand?.forest) return [];
    const species = Array.isArray(stand.species) && stand.species.length
        ? stand.species
        : Object.keys(stand.speciesWeights || {}).map(id => ({ id, weight: 1, label: FOREST_SPECIES[id]?.label || id }));
    const age = stand.ageStructure || { young: 0.14, mature: 0.77, old: 0.09 };
    const felled = Math.max(0, Number(records?.felled?.length) || 0);
    // Density is not just a label: repeated felling lowers the shared stock and
    // removes named stems from the parcel. The stock ratio keeps the reading
    // anchored to the same resource node the lumber yard and renderer use.
    const densityFactor = clamp(0.50 + stockRatio * 0.50, 0.50, 1);
    const baseCount = Math.round((number(stand.density, 0.4) * 5 + number(stand.canopy, 0) * 2) * densityFactor);
    const count = clamp(baseCount - Math.floor(felled * 0.8), 1, 5);
    const trees = [];
    for (let index = 0; index < count; index++) {
        const roll = unit(seed, x * 17 + index, y * 29 + index, 0x54524545);
        const entry = pickWeighted(species, roll);
        const speciesId = entry?.id || stand.dominantSpecies || 'oak';
        const profile = FOREST_SPECIES[speciesId] || null;
        const ageRoll = unit(seed, x * 31 + index, y * 13 + index, 0x41474531);
        let ageClass = 'mature';
        if (ageRoll < number(age.young, 0.14) * 0.9) ageClass = 'young';
        else if (ageRoll > 1 - number(age.ancient, 0.09) * 0.9) ageClass = 'old';
        const deadRoll = unit(seed, x * 7 + index, y * 11 + index, 0x44454144);
        const deadShare = clamp01(number(stand.deadwood, 0) * 0.16 + (stand.ageClass === 'ancient' ? 0.05 : 0));
        if (deadRoll < deadShare) ageClass = 'dead';
        const ageInfo = TREE_AGE_CLASSES[ageClass];
        const speciesHeight = number(profile?.height, 1);
        const traits = treeTraitsFor(speciesId) || treeTraitsFor('oak');
        const baseHeight = 7.5 + speciesHeight * 6.5 + number(stand.density, 0.4) * 3.2;
        const jitter = 0.82 + unit(seed, x * 3 + index, y * 5 + index, 0x53495a45) * 0.42;
        const ageYears = ageClass === 'dead' ? Math.round(traits.lifespan * 1.08)
            : ageClass === 'old' ? Math.round(traits.lifespan * (0.68 + ageRoll * 0.20))
                : ageClass === 'young' ? Math.round(4 + ageRoll * 18)
                    : Math.round(traits.lifespan * (0.30 + ageRoll * 0.22));
        const heightM = round(baseHeight * ageInfo.size * jitter * (0.90 + traits.growth * 0.12), 1);
        const crownM = round(heightM * (0.3 + number(profile?.crown, 1) * 0.16), 1);
        trees.push({
            id: speciesId + '-' + (index + 1),
            species: speciesId,
            label: profile?.label || entry?.label || speciesId,
            ageClass,
            ageYears,
            ageLabel: ageInfo.labelDe,
            dead: ageClass === 'dead',
            conifer: Boolean(profile?.conifer),
            form: profile?.form || 'round',
            leafShape: profile?.leafShape || 'oval',
            heightM,
            crownM,
            timber: profile?.wood || 'timber',
            yieldFactor: round((traits.timberYield || 1) * ageInfo.size * (ageClass === 'dead' ? 0.35 : 1), 2),
            traits,
            sizeShare: round(ageInfo.size, 2),
        });
    }
    // Stumps are the visible trace of a felling. Baseline stand stumps stay
    // visible too; they belong to the cut-over and disturbance states.
    const stumpBaseline = number(stand.ground?.stumps) > 0.2 ? Math.round(number(stand.ground.stumps) * 3) : 0;
    const stumps = Math.min(8, stumpBaseline + felled);
    return { trees, stumps, felled };
}

function canopyCohorts(stand, seed, x, y) {
    if (!stand?.forest || !Array.isArray(stand.species)) return [];
    const total = stand.species.reduce((sum, entry) => sum + Math.max(0, number(entry.weight)), 0) || 1;
    return stand.species.slice(0, 5).map(entry => {
        const profile = FOREST_SPECIES[entry.id] || null;
        const roll = unit(seed, x * 19 + entry.id.length, y * 23 + entry.id.charCodeAt(0), 0x434f484f);
        const share = clamp01(number(entry.weight) / total);
        const ageInfo = TREE_AGE_CLASSES[stand.ageClass === 'ancient' ? 'old' : stand.ageClass === 'young' ? 'young' : 'mature'];
        const traits = treeTraitsFor(entry.id);
        return {
            id: entry.id,
            label: profile?.label || entry.label || entry.id,
            share: round(share, 3),
            percent: Math.round(share * 100),
            conifer: Boolean(profile?.conifer),
            form: profile?.form || 'round',
            heightM: round((7.5 + number(profile?.height, 1) * 6.5) * ageInfo.size * (0.9 + roll * 0.2), 1),
            timber: profile?.wood || 'timber',
            leafPhase: profile?.conifer ? 'evergreen' : null,
            traits,
        };
    });
}

function soilFor(stand, density, seed, x, y, records = null) {
    const effect = records?.soil || {};
    const humusDelta = clamp(number(effect.humus), -TREE_SOIL_EFFECT_LIMIT.humus, TREE_SOIL_EFFECT_LIMIT.humus);
    const compactionDelta = clamp(number(effect.compaction), -TREE_SOIL_EFFECT_LIMIT.compaction, TREE_SOIL_EFFECT_LIMIT.compaction);
    const humus = clamp01(number(stand?.ground?.humus) + humusDelta);
    const compaction = clamp01(number(stand?.ground?.compaction) + compactionDelta);
    const moisture = number(stand?.moisture, 0.55);
    const mycorrhiza = number(stand?.dynamics?.soil?.mycorrhiza);
    const litterQuality = number(stand?.dynamics?.soil?.litterQuality);
    const densitySoil = number(density?.drivers?.find?.(driver => driver.id === 'soil-quality')?.value);
    // The dominant species changes the soil it lives on: alder and linden build
    // humus, spruce acidifies and compacts it. This is the same trait record the
    // panel prints and the planting/felling code reads.
    const dominant = stand?.dominantSpecies || stand?.species?.[0]?.id;
    const speciesSoil = dominant ? (number(treeTraitsFor(dominant)?.soilHumus, 0.7) - 0.7) * 0.10 : 0;
    const raw = stand?.forest
        ? humus * 0.52 + mycorrhiza * 0.20 + litterQuality * 0.12 - compaction * 0.20 + moisture * 0.10 + number(stand?.litter, 0) * 0.04 + speciesSoil
        : densitySoil * 0.62 + number(density?.structure?.litter) * 0.18 + 0.12;
    const score = clamp01(raw + 0.05);
    const grade = gradeFor(score);
    return {
        id: grade.id,
        label: grade.label,
        labelDe: grade.labelDe,
        colour: grade.colour,
        score: round(score, 2),
        humusCm: stand?.forest ? Math.max(1, Math.round(number(stand?.dynamics?.soil?.humusDepthCm, humus * 18) + humusDelta * 16)) : 0,
        humusForm: stand?.dynamics?.soil?.humusForm || null,
        moisture: round(moisture, 2),
        compaction: round(compaction, 2),
        richness: round(clamp01(score * 0.7 + mycorrhiza * 0.15 + litterQuality * 0.15), 2),
        growthFactor: round(clamp(0.42 + score * 0.72 - compaction * 0.22 + mycorrhiza * 0.08, 0.35, 1.16), 2),
        germination: round(clamp(0.28 + score * 0.56 - compaction * 0.30 + moisture * 0.12 + litterQuality * 0.08, 0.20, 1.08), 2),
        bias: grade.bias,
        effect: {
            humus: round(humusDelta, 3), compaction: round(compactionDelta, 3),
            labelDe: humusDelta || compactionDelta ? 'Eingriffe wirken auf den Boden' : 'Keine lokale Bodenwirkung',
        },
    };
}

function establishedFor(records) {
    return (Array.isArray(records?.established) ? records.established : [])
        .filter(entry => entry && FOREST_SPECIES[entry.species])
        .slice(0, TREE_ESTABLISHED_LIMIT)
        .map(entry => {
            const traits = treeTraitsFor(entry.species);
            const year = clamp(Math.floor(number(entry.year, 1)), 1, 100000);
            return {
                species: entry.species,
                label: FOREST_SPECIES[entry.species]?.label || entry.label || entry.species,
                count: clamp(Math.floor(number(entry.count, 1)), 1, 12),
                year,
                age: entry.age !== null && entry.age !== undefined && Number.isFinite(Number(entry.age)) ? Math.max(0, Number(entry.age)) : null,
                health: entry.health !== null && entry.health !== undefined && Number.isFinite(Number(entry.health)) ? clamp01(Number(entry.health)) : null,
                siteFit: entry.siteFit !== null && entry.siteFit !== undefined && Number.isFinite(Number(entry.siteFit)) ? clamp01(Number(entry.siteFit)) : null,
                dead: Boolean(entry.dead),
                foreign: Boolean(entry.foreign),
                origin: entry.origin || 'planted',
                traits,
            };
        });
}

// The planting list is native-first, but the player can also deliberately try
// a foreign species. Both lists go through the same site-fit function used by
// the annual survival pass, so the displayed fit is the real fit.
function plantingChoice(id, stand, soil, altitude, climate, native) {
    const profile = FOREST_SPECIES[id];
    const site = treeSiteFitFor(id, stand, soil, altitude, climate);
    return {
        id,
        label: profile.label,
        conifer: Boolean(profile.conifer),
        fit: site.fit,
        foreign: !native || site.foreign,
        siteFit: site,
        traits: treeTraitsFor(id),
        note: !native ? 'Standortfremd · Ausfallrisiko' : site.noteDe,
    };
}

function plantingSpeciesFor(stand, soil, altitude, climate, records) {
    if (!stand?.forest) return [];
    const total = (stand.species || []).reduce((sum, entry) => sum + Math.max(0, number(entry.weight)), 0) || 1;
    const existing = new Map((stand.species || []).map(entry => [entry.id, Math.max(0, number(entry.weight)) / total]));
    const established = establishedFor(records);
    const native = new Set([
        ...existing.keys(),
        ...(soil.bias || []),
        ...established.map(entry => entry.species),
    ]);
    const ranked = [...native]
        .filter(id => FOREST_SPECIES[id])
        .map(id => {
            const choice = plantingChoice(id, stand, soil, altitude, climate, true);
            if (established.some(entry => entry.species === id)) choice.note = 'Bereits gepflanzt';
            return choice;
        })
        .sort((a, b) => b.fit - a.fit || a.label.localeCompare(b.label));
    const selected = ranked.slice(0, 3);
    // An existing plantation must stay visible in the chooser even when three
    // equally good native species would otherwise push it out of the shortlist.
    for (const establishedEntry of established) {
        if (selected.some(entry => entry.id === establishedEntry.species)) continue;
        const replacement = ranked.find(entry => entry.id === establishedEntry.species);
        if (replacement) selected[Math.max(0, selected.length - 1)] = replacement;
    }
    return selected;
}

function foreignPlantingSpeciesFor(stand, soil, altitude, climate, records) {
    if (!stand?.forest) return [];
    const native = new Set([
        ...(stand.species || []).map(entry => entry.id),
        ...(soil.bias || []),
        ...establishedFor(records).map(entry => entry.species),
    ]);
    return Object.keys(FOREST_SPECIES)
        .filter(id => !native.has(id))
        .map(id => plantingChoice(id, stand, soil, altitude, climate, false))
        .filter(choice => choice.fit < 0.72)
        .sort((a, b) => a.fit - b.fit || a.label.localeCompare(b.label))
        .slice(0, 2);
}

function habitatClassFor(stand) {
    const type = String(stand?.type || '');
    const species = Array.isArray(stand?.species) ? stand.species : [];
    const coniferShare = number(stand?.coniferShare);
    if (/wet|alluvial|marsh|carr|flood/.test(type)) return 'wet';
    if (stand?.edge || number(stand?.clearing) > 0.2) return 'edge';
    if (species.some(entry => entry.id === 'yew') && stand?.ageClass === 'ancient') return 'ancient';
    if (coniferShare > 0.55) return 'conifer';
    if (species.length >= 4) return 'mixed';
    return 'broadleaf';
}

function buildUnderstory(stand, density, seed, x, y, soil, records = null, season = null, seasonalGoods = null) {
    if (!stand?.forest && !density) return null;
    const understory = stand?.understory || {};
    const densityShrub = number(density?.structure?.shrub) || number(density?.shrub);
    const hedgeRecord = records?.hedge && FOREST_SPECIES[records.hedge.species] ? records.hedge : null;
    const plantedHedgeCover = hedgeRecord
        ? clamp01(number(hedgeRecord.cover, 0.35) * (Number.isFinite(Number(hedgeRecord.health)) ? Number(hedgeRecord.health) : 1))
        : 0;
    const shrubCover = clamp01(Math.max(number(understory.shrub), densityShrub) * 0.86
        + number(understory.bramble) * 0.18 + (stand?.edge ? 0.10 : 0) + plantedHedgeCover * 0.24);
    const hedgeRoll = unit(seed, x * 5, y * 7, 0x48454447);
    const hedge = Boolean(plantedHedgeCover > 0.04 || (stand?.forest && (stand.edge || number(stand.clearing) > 0.22) && hedgeRoll < 0.24 + shrubCover * 0.45));
    const hedgeCover = Math.max(plantedHedgeCover, hedge ? 0.22 + shrubCover * 0.35 : 0);
    const seasonIndex = Math.max(0, Math.min(3, Math.floor(number(season?.season, 1))));
    const snow = clamp01(number(season?.snowCover));
    const flowerSeason = seasonIndex === 0 ? 1.12 : seasonIndex === 2 ? 0.52 : seasonIndex === 3 ? 0.12 : 1;
    const herbSeason = seasonIndex === 0 ? 1.08 : seasonIndex === 2 ? 0.78 : seasonIndex === 3 ? 0.44 : 1;
    const fernSeason = seasonIndex === 3 ? 0.36 : seasonIndex === 2 ? 0.82 : 1;
    const grassSeason = seasonIndex === 3 ? 0.46 : seasonIndex === 2 ? 0.86 : 1;
    const ferns = clamp01(Math.max(number(understory.fern), number(density?.understory) * 0.55) * fernSeason);
    const grasses = clamp01(Math.max(number(understory.grass), number(density?.grass), number(density?.structure?.herb) * 0.5) * grassSeason * (1 - snow * 0.55));
    const herbs = clamp01(Math.max(number(density?.structure?.herb), number(stand?.structure?.medicinalHerbs) * 0.7) * herbSeason);
    const flowers = clamp01(Math.max(number(stand?.ground?.flowers), number(density?.grass) * 0.16, number(stand?.clearing) * 0.4) * flowerSeason * (1 - snow * 0.7));
    const flowersPresent = flowers > 0.10 || (flowers > 0.04 && density?.habitat === 'flower-meadow');
    const layers = [
        { id: 'shrubs', label: 'Sträucher', labelDe: 'Sträucher', cover: round(shrubCover, 2), active: shrubCover > 0.12 },
        { id: 'hedges', label: 'Hecken', labelDe: 'Hecken', cover: round(hedgeCover, 2), active: hedgeCover > 0.04 },
        { id: 'flowers', label: 'Blumen', labelDe: 'Blumen', cover: round(flowers, 2), active: flowersPresent },
        { id: 'grasses', label: 'Gräser', labelDe: 'Gräser', cover: round(grasses, 2), active: grasses > 0.12 },
        { id: 'ferns', label: 'Farne', labelDe: 'Farne', cover: round(ferns, 2), active: ferns > 0.12 },
        { id: 'herbs', label: 'Kräuter', labelDe: 'Kräuter', cover: round(herbs, 2), active: herbs > 0.10 },
    ];

    const habitat = habitatClassFor(stand);
    const established = establishedFor(records);
    const goods = new Set([
        ...(stand?.goods || []),
        ...(Array.isArray(stand?.species) ? stand.species.flatMap(entry => FOREST_SPECIES[entry.id]?.goods || []) : []),
        ...established.flatMap(entry => FOREST_SPECIES[entry.species]?.goods || []),
        ...(hedgeRecord ? FOREST_SPECIES[hedgeRecord.species]?.goods || [] : []),
    ]);
    const availableGoods = seasonalGoods instanceof Set ? seasonalGoods : new Set();
    const seasonalOpen = seasonIndex !== 3;
    const harvestGoods = [...goods].filter(id => FOREST_GOODS[id] && !['timber', 'firewood', 'charcoal'].includes(id));
    const medicinalGoods = harvestGoods.filter(id => TREE_MEDICINAL_GOODS.has(id)
        || FOREST_GOODS[id]?.category === 'medicine');
    const rarePlants = RARE_UNDERSTORY.map(entry => {
        const soilFit = entry.soils.includes(soil.id);
        const habitatFit = habitat === entry.habitats[0] || entry.habitats.includes(habitat)
            || (entry.habitats.includes('wet') && number(stand?.moisture) > 0.62)
            || (entry.habitats.includes('dry') && number(stand?.moisture) < 0.4)
            || (entry.habitats.includes('clearing') && number(stand?.clearing) > 0.2);
        const carried = goods.has(entry.id);
        const oldGrowth = entry.id === 'truffles' || entry.id === 'yew-berries'
            || entry.id === 'tinder-fungus' || entry.id === 'bog-orchid';
        const densityNeed = oldGrowth
            ? (stand?.ageClass === 'old' || stand?.ageClass === 'ancient' ? 1 : 0.24)
            : clamp01(0.48 + number(density?.density) * 0.52);
        const layerNeed = entry.habitats.includes('clearing')
            ? clamp01(0.55 + number(stand?.clearing) * 0.7)
            : clamp01(0.58 + number(stand?.canopy) * 0.42);
        const chance = (entry.rarity === 'rare' ? 0.16 : entry.rarity === 'uncommon' ? 0.34 : 0.62)
            * (soilFit ? 1 : 0.28) * (habitatFit ? 1 : 0.22)
            * (carried ? 1.35 : 1) * (0.72 + soil.richness * 0.55)
            * densityNeed * layerNeed * (1 - soil.compaction * 0.28)
            * (1 + established.length * 0.04) * soil.growthFactor;
        const roll = unit(seed, x * 13 + entry.id.length, y * 17 + entry.labelDe.length, 0x52415245);
        return {
            id: entry.id,
            label: FOREST_GOODS[entry.id]?.label || entry.labelDe,
            labelDe: entry.labelDe,
            rarity: entry.rarity,
            medicinal: entry.medicinal,
            note: entry.note,
            present: roll < chance,
            available: roll < chance && (seasonalOpen || availableGoods.has(entry.id)),
            seasonLabel: roll < chance && (seasonalOpen || availableGoods.has(entry.id)) ? 'Jetzt sammelbar' : 'Außer Saison',
            chance: round(clamp01(chance), 2),
            densityFit: round(densityNeed * layerNeed, 2),
            conditionNote: oldGrowth ? 'braucht alten, dichten Bestand' : 'Boden, Licht und Feuchte passen',
            good: FOREST_GOODS[entry.id] ? entry.id : null,
        };
    }).filter(entry => entry.present);
    // A seasonal herbal layer must remain usable even when several independent
    // rolls miss. Promote an already-present in-season plant first; only then
    // add the best-fitting guaranteed find.
    const availableCandidate = rarePlants.find(entry => entry.good && (seasonalOpen || availableGoods.has(entry.good)));
    if (availableCandidate) {
        availableCandidate.available = true;
        availableCandidate.seasonLabel = 'Jetzt sammelbar';
    }
    // A rich wood should never read as sterile just because every independent
    // roll missed. Keep the best-fitting site plant as a guaranteed find.
    if (!rarePlants.length && stand?.forest) {
        const soilFit = RARE_UNDERSTORY.filter(entry => entry.soils.includes(soil.id));
        const fallback = (availableGoods.size
            ? RARE_UNDERSTORY.find(entry => availableGoods.has(entry.id) && entry.soils.includes(soil.id))
                || RARE_UNDERSTORY.find(entry => availableGoods.has(entry.id))
            : null)
            || (soilFit.length ? soilFit : RARE_UNDERSTORY)[0];
        if (fallback) {
            rarePlants.push({
                id: fallback.id,
                label: FOREST_GOODS[fallback.id]?.label || fallback.labelDe,
                labelDe: fallback.labelDe,
                rarity: fallback.rarity,
                medicinal: fallback.medicinal,
                note: fallback.note,
                present: true,
                available: seasonalOpen || availableGoods.has(fallback.id),
                seasonLabel: seasonalOpen || availableGoods.has(fallback.id) ? 'Jetzt sammelbar' : 'Außer Saison',
                chance: 0.2,
                good: FOREST_GOODS[fallback.id] ? fallback.id : null,
            });
        }
    }
    return {
        shrubs: round(shrubCover, 2),
        bushes: Math.round(shrubCover * 5),
        hedge,
        hedgeCover: round(hedgeCover, 2),
        layers,
        rarePlants: rarePlants.slice(0, 4),
        rareCount: rarePlants.length,
        availableRareCount: rarePlants.filter(entry => entry.available).length,
        medicinalCount: rarePlants.filter(entry => entry.medicinal).length,
        harvestGoods,
        availableGoods: harvestGoods.filter(id => availableGoods.has(id)),
        medicinalGoods,
        established,
        establishedCount: established.reduce((sum, entry) => sum + entry.count, 0),
        soilFavoured: soil.bias.map(id => FOREST_SPECIES[id]?.label || id).slice(0, 3),
        growthFactor: soil.growthFactor,
        germination: soil.germination,
    };
}

function fireStateFor(stand, season) {
    const risk = clamp01(number(stand?.fireRisk));
    const succession = stand?.succession || null;
    const burned = stand?.disturbance === 'burned' || succession?.kind === 'burned';
    const stage = succession?.stage || null;
    const recovering = Boolean(succession && stage && stage !== 'recovered');
    return {
        risk: round(risk, 2),
        level: risk > 0.62 ? 'severe' : risk > 0.38 ? 'high' : risk > 0.2 ? 'moderate' : 'low',
        levelDe: risk > 0.62 ? 'sehr hoch' : risk > 0.38 ? 'hoch' : risk > 0.2 ? 'mäßig' : 'gering',
        burned,
        stage,
        recovering,
        naturalRegeneration: recovering || (stand?.ageClass === 'young' && !burned),
        note: burned ? 'Brandnarbe; Pionierwuchs und Stockausschlag tragen die Regeneration.'
            : recovering ? 'Störungsfläche in natürlicher Wiederbewaldung.'
                : 'Keine aktive Brandfläche an diesem Tile.',
        season: season.season,
    };
}

export function hedgeStateFor(record, year) {
    const raw = record?.hedge;
    if (!raw || !FOREST_SPECIES[raw.species]) return null;
    const traits = treeTraitsFor(raw.species);
    const age = Number.isFinite(Number(raw.age)) ? Math.max(0, Number(raw.age))
        : Math.max(0, number(year, 1) - number(raw.year, year));
    const health = clamp01(Number.isFinite(Number(raw.health)) ? Number(raw.health)
        : 1 - Math.max(0, age - TREE_HEDGE_LIFE_YEARS) * 0.08);
    const dead = Boolean(raw.dead) || health <= 0.04;
    const cover = dead ? 0 : clamp01(number(raw.cover, 0.35) * health);
    return {
        active: !dead && cover > 0.04,
        species: raw.species,
        label: FOREST_SPECIES[raw.species].label,
        age,
        ageLabel: age < 5 ? 'jung' : age < 18 ? 'tragend' : age < TREE_HEDGE_LIFE_YEARS ? 'reif' : 'überaltert',
        health: round(health, 2),
        cover: round(cover, 2),
        dead,
        plantedYear: number(raw.year, year),
        goods: (FOREST_SPECIES[raw.species].goods || []).filter(id => FOREST_GOODS[id]).slice(0, 3),
        effects: {
            erosionProtection: round(Math.min(0.82, 0.30 + cover * 0.48), 2),
            compactionRelief: round(Math.min(0.72, 0.16 + cover * 0.38), 2),
            seedlingShelter: round(Math.min(0.78, 0.22 + cover * 0.52), 2),
            fireBreak: round(Math.min(0.76, 0.18 + cover * 0.42), 2),
            yield: round(cover * (traits?.coppice || 0.7), 2),
        },
        traits,
    };
}

function cohortTree(cohort, index) {
    const profile = FOREST_SPECIES[cohort.species];
    const traits = cohort.traits || treeTraitsFor(cohort.species) || treeTraitsFor('oak');
    const ageFraction = clamp(number(cohort.ageYears) / Math.max(1, traits.lifespan * 0.62), 0, 1.15);
    const size = cohort.dead ? 0.92 : 0.18 + Math.sqrt(Math.max(0, ageFraction)) * 0.88;
    const base = 7.5 + number(profile?.height, 1) * 6.5;
    const health = clamp01(number(cohort.health, 1));
    const heightM = round(base * size * (0.82 + health * 0.18), 1);
    const crownM = round(heightM * (0.28 + number(profile?.crown, 1) * 0.16), 1);
    const ageInfo = TREE_AGE_CLASSES[cohort.ageClass] || TREE_AGE_CLASSES.young;
    return {
        id: 'cohort-' + cohort.id + '-' + (index + 1),
        species: cohort.species,
        label: cohort.label,
        ageClass: cohort.ageClass,
        ageYears: cohort.ageYears,
        ageLabel: cohort.stage === 'seedling' ? 'Setzling' : ageInfo.labelDe,
        dead: cohort.dead,
        conifer: Boolean(profile?.conifer),
        form: profile?.form || 'round',
        leafShape: profile?.leafShape || 'oval',
        heightM,
        crownM,
        timber: profile?.wood || 'timber',
        count: cohort.count,
        cohort: true,
        cohortId: cohort.id,
        origin: cohort.origin,
        siteFit: cohort.siteFit,
        health: cohort.health,
        yieldFactor: round((traits.timberYield || 1) * (cohort.dead ? 0.35 : cohort.stage === 'old' ? 1.15 : cohort.stage === 'mature' ? 1 : 0.55) * health, 2),
        traits,
        sizeShare: round(size, 2),
    };
}

function managedCohortsFor(stand, records, year, soil, altitude, climate) {
    const rows = [];
    const append = (entry, origin) => {
        if (!entry || !FOREST_SPECIES[entry.species]) return;
        if (rows.length >= TREE_COHORT_LIMIT) return;
        const traits = treeTraitsFor(entry.species);
        const ageYears = cohortAge(entry, year);
        const site = Number.isFinite(Number(entry.siteFit))
            ? { fit: clamp01(Number(entry.siteFit)), foreign: Boolean(entry.foreign), noteDe: entry.foreign ? 'Standortfremd' : 'Standortgeeignet' }
            : cohortFitFor(entry.species, stand, soil, altitude, climate);
        const health = clamp01(Number.isFinite(Number(entry.health)) ? Number(entry.health) : site.fit);
        const dead = Boolean(entry.dead) || health < 0.18 || ageYears >= number(traits.lifespan, 120);
        const stage = dead ? 'dead' : stageFor(ageYears, traits);
        const ageClass = ageClassForStage(stage);
        rows.push({
            id: origin + '-' + entry.species + '-' + Math.floor(number(entry.year, year)),
            species: entry.species,
            label: FOREST_SPECIES[entry.species].label,
            origin,
            ageYears: Math.round(ageYears),
            stage,
            stageLabelDe: stage === 'seedling' ? 'Setzling' : stage === 'dead' ? 'stehend abgestorben' : TREE_AGE_CLASSES[ageClass].labelDe,
            ageClass,
            dead,
            count: clamp(Math.floor(number(entry.count, 1)), 1, 12),
            health: round(health, 2),
            siteFit: round(site.fit, 2),
            foreign: Boolean(site.foreign),
            noteDe: site.noteDe,
            traits,
        });
    };
    (Array.isArray(records?.planted) ? records.planted : []).forEach(entry => append(entry, 'planted'));
    (Array.isArray(records?.established) ? records.established : []).forEach(entry => append(entry, 'established'));
    return rows;
}

function naturalCohortsFor(stand, density, seed, x, y, year, stockRatio, soil, altitude, climate) {
    if (!stand?.forest) return [];
    const sapling = Math.max(number(stand.structure?.sapling), number(density?.structure?.seedlings));
    // Even a closed, mature stand carries at least one named age cohort. The
    // count is smaller there, but the canopy never becomes an unexplained mass.
    const regenerationFactor = sapling < 0.06 && stockRatio > 0.94 ? 0.42 : 1;
    const species = (stand.species || []).slice(0, 2);
    const rows = [];
    species.forEach((entry, index) => {
        const traits = treeTraitsFor(entry.id);
        if (!traits) return;
        const roll = unit(seed, x * 41 + index, y * 43 + index, 0x4e415455);
        const ageYears = clamp((number(year, 1) - 1) * (0.65 + roll * 0.55) + roll * 9, 0, Math.min(45, traits.lifespan));
        const count = clamp(Math.round((1 + number(density?.density) * 4 * (0.55 + stockRatio * 0.45))
            * (0.62 + number(soil?.growthFactor, 0.8) * 0.45) * regenerationFactor), 1, 6);
        const site = cohortFitFor(entry.id, stand, soil, altitude, climate);
        const stage = stageFor(ageYears, traits);
        const dead = stage === 'dead';
        rows.push({
            id: 'natural-' + entry.id + '-' + index,
            species: entry.id,
            label: FOREST_SPECIES[entry.id]?.label || entry.label || entry.id,
            origin: 'natural',
            ageYears: Math.round(ageYears),
            stage,
            stageLabelDe: stage === 'seedling' ? 'Naturverjüngung' : stage === 'dead' ? 'stehend abgestorben' : TREE_AGE_CLASSES[ageClassForStage(stage)].labelDe,
            ageClass: ageClassForStage(stage),
            dead,
            count,
            health: round(clamp01(site.fit * (dead ? 0.25 : 1) * (0.70 + number(soil?.growthFactor, 0.8) * 0.30)), 2),
            siteFit: site.fit,
            foreign: site.foreign,
            noteDe: site.noteDe,
            traits,
        });
    });
    if (rows.length < 2 && number(stand.deadwood) > 0.22) {
        const entry = species[0] || { id: stand.dominantSpecies || 'oak' };
        const traits = treeTraitsFor(entry.id);
        if (traits && rows.length < TREE_COHORT_LIMIT) {
            rows.push({
                id: 'deadwood-' + entry.id,
                species: entry.id,
                label: FOREST_SPECIES[entry.id]?.label || entry.id,
                origin: 'natural',
                ageYears: Math.round(number(traits.lifespan) * 0.92),
                stage: 'dead',
                stageLabelDe: 'Totholz',
                ageClass: 'dead',
                dead: true,
                count: 1,
                health: 0.2,
                siteFit: 0.5,
                foreign: false,
                noteDe: 'stehendes Totholz',
                traits,
            });
        }
    }
    return rows;
}

// Pure parcel reading for one tile. `context.stand` is the normal path; when it
// is omitted the shared stand is built from the context exactly like the
// renderer does. `context.records` is the small persistent felling/planting
// ledger, if any.
// A mature woodland parcel used to be computed in one 140-170 ms producer at
// 4x CPU. The three preparation stages below are pure and idempotent, so the
// staged management deck can spread the same deterministic work over frames.
// The ordinary single-string callers still run all stages in one turn.
export function createTreeVegetationBuild(x, y, context = {}) {
    return {
        x: Math.floor(number(x)),
        y: Math.floor(number(y)),
        seed: Math.max(1, Math.floor(number(context.seed))),
        climate: String(context.climate || 'temperate'),
        year: Math.max(1, Math.floor(number(context.year, 1))),
        dayOfYear: number(context.dayOfYear, 150),
        season: seasonalState(number(context.dayOfYear, 150), String(context.climate || 'temperate')),
        stockRatio: clamp01(number(context.stockRatio, 1)),
        context,
        stand: context.stand || null,
        density: context.density || null,
        prepared: { base: false, goods: false, understory: false },
    };
}

export function prepareTreeVegetationBase(build) {
    if (build.prepared.base) return build;
    const stand = build.stand || forestStandAt(build.x + 0.5, build.y + 0.5, {
        seed: build.seed,
        moisture: clamp01(number(build.context.moisture, 0.55)),
        temperature: clamp01(number(build.context.temperature, 0.55)),
        height: clamp01(number(build.context.height, 0.45)),
        climate: build.climate,
        forests: number(build.context.forests, 52),
        stockRatio: build.stockRatio,
        rockLine: number(build.context.rockLine, 0.92),
        succession: build.context.succession || null,
        drainage: number(build.context.drainage, 0),
    });
    const density = build.density || vegetationDensityAt(build.x + 0.5, build.y + 0.5, {
        seed: build.seed, climate: build.climate, dayOfYear: build.dayOfYear, stand,
        year: number(build.context.year, 1),
    });
    build.stand = stand;
    build.density = density;
    build.soil = soilFor(stand, density, build.seed, build.x, build.y, build.context.records);
    build.altitude = altitudeBandFor(number(stand?.height, build.context.height));
    build.forest = Boolean(stand?.forest);
    build.canopy = canopyCohorts(stand, build.seed, build.x, build.y);
    const individuals = buildIndividuals(stand, build.x, build.y, build.seed, build.stockRatio, build.context.records);
    build.baselineIndividuals = Array.isArray(individuals) ? individuals : individuals.trees;
    build.stumps = Array.isArray(individuals) ? 0 : individuals.stumps;
    build.felled = Array.isArray(individuals) ? 0 : individuals.felled;
    const managedCohorts = managedCohortsFor(stand, build.context.records, build.year, build.soil, build.altitude, build.climate);
    const naturalCohorts = naturalCohortsFor(stand, density, build.seed, build.x, build.y, build.year, build.stockRatio, build.soil, build.altitude, build.climate);
    build.managedCohorts = managedCohorts;
    build.naturalCohorts = naturalCohorts;
    build.cohorts = [...naturalCohorts, ...managedCohorts].slice(0, TREE_COHORT_LIMIT);
    build.individuals = [...build.cohorts.map(cohortTree), ...build.baselineIndividuals].slice(0, 7);
    build.planted = Math.max(0, Number(build.context.records?.planted?.length) || 0);
    build.established = establishedFor(build.context.records);
    build.prepared.base = true;
    return build;
}

export function prepareTreeVegetationGoods(build) {
    if (build.prepared.goods) return build;
    prepareTreeVegetationBase(build);
    build.goods = forestGoodsFor(build.stand && { ...build.stand, productivity: number(build.stand.productivity, 0.55) }, build.dayOfYear, build.climate);
    build.seasonalGoods = new Set((build.goods || []).map(entry => entry.id));
    build.prepared.goods = true;
    return build;
}

export function prepareTreeVegetationUnderstory(build) {
    if (build.prepared.understory) return build;
    prepareTreeVegetationGoods(build);
    build.understory = buildUnderstory(build.stand, build.density, build.seed, build.x, build.y, build.soil,
        build.context.records, build.season, build.seasonalGoods);
    build.hedge = hedgeStateFor(build.context.records, build.year);
    build.planting = plantingSpeciesFor(build.stand, build.soil, build.altitude, build.climate, build.context.records);
    build.plantingForeign = foreignPlantingSpeciesFor(build.stand, build.soil, build.altitude, build.climate, build.context.records);
    build.leafPhase = leafPhaseFor(build.stand, build.season);
    build.leafInfo = TREE_LEAF_PHASES[build.leafPhase];
    build.fire = fireStateFor(build.stand, build.season);
    if (build.hedge?.active) {
        build.fire.risk = round(clamp01(build.fire.risk - build.hedge.effects.fireBreak * 0.5), 2);
        build.fire.level = build.fire.risk > 0.62 ? 'severe' : build.fire.risk > 0.38 ? 'high' : build.fire.risk > 0.2 ? 'moderate' : 'low';
        build.fire.levelDe = build.fire.risk > 0.62 ? 'sehr hoch' : build.fire.risk > 0.38 ? 'hoch' : build.fire.risk > 0.2 ? 'mäßig' : 'gering';
        build.fire.hedgeProtected = true;
    }
    if (build.understory) {
        build.understory.hedge = build.hedge;
        build.understory.hedgeCover = Math.max(number(build.understory.hedgeCover), number(build.hedge?.cover));
        build.understory.medicinalGoods = [...new Set([...(build.understory.medicinalGoods || []), ...(build.hedge?.goods || []).filter(id => TREE_MEDICINAL_GOODS.has(id))])];
    }
    build.prepared.understory = true;
    return build;
}

export function finishTreeVegetation(build) {
    prepareTreeVegetationUnderstory(build);
    const speciesTraits = Object.fromEntries([...build.canopy, ...build.cohorts]
        .filter(entry => entry.traits).map(entry => [entry.id || entry.species, entry.traits]));
    const speciesCount = build.canopy.length || (Array.isArray(build.stand?.species) ? build.stand.species.length : 0);
    const heightSpread = build.canopy.length > 1
        ? Math.max(...build.canopy.map(entry => entry.heightM)) - Math.min(...build.canopy.map(entry => entry.heightM))
        : 0;
    const forms = new Set(build.canopy.map(entry => entry.form));
    const active = new Set();
    if (speciesCount >= 2) active.add(1);
    if (heightSpread >= 1.2 || forms.size >= 2) active.add(2);
    if (number(build.density?.density) >= 0.12 && number(build.density?.band, 0) >= 0) active.add(3);
    const youngTrees = build.individuals.filter(tree => tree.ageClass === 'young').length;
    const oldTrees = build.individuals.filter(tree => tree.ageClass === 'old').length;
    const deadTrees = build.individuals.filter(tree => tree.dead).length;
    if (youngTrees > 0 && (oldTrees > 0 || deadTrees > 0 || build.stumps > 0)) active.add(4);
    if (build.cohorts.some(cohort => cohort.stage === 'mature' || cohort.stage === 'old')
        && build.cohorts.some(cohort => cohort.stage === 'seedling' || cohort.stage === 'young')) active.add(4);
    if (build.forest) active.add(5);
    if (build.forest && (build.altitude.id !== 'lowland' || build.climate !== 'temperate')) active.add(6);
    if (build.leafPhase !== 'evergreen' && number(build.stand?.deciduousShare, 0) > 0.15) active.add(7);
    if (build.forest && build.stockRatio > 0.02) active.add(8);
    if (build.stumps > 0) active.add(9);
    if (number(build.stand?.structure?.sapling) > 0.18 || number(build.density?.structure?.seedlings) > 0.22
        || build.planted > 0 || build.established.length > 0 || build.stumps > 0
        || build.cohorts.some(cohort => cohort.origin === 'natural')) active.add(10);
    if (build.fire.risk > 0.16 || build.fire.burned || build.fire.recovering) active.add(11);
    if ((build.understory && build.understory.layers.some(layer => (layer.id === 'shrubs' || layer.id === 'hedges') && layer.cover > 0.1)) || build.hedge?.active) active.add(12);
    if (build.understory && build.understory.layers.some(layer => ['flowers', 'grasses', 'ferns', 'herbs'].includes(layer.id) && layer.cover > 0.08)) active.add(13);
    if (build.understory && build.understory.rareCount > 0) active.add(14);
    if (build.soil.id) active.add(15);

    const dynamics = {
        naturalRegeneration: build.cohorts.filter(cohort => cohort.origin === 'natural' && !cohort.dead)
            .reduce((sum, cohort) => sum + cohort.count, 0),
        competition: round(clamp01(number(build.density?.density) * (0.55 + (1 - build.stockRatio) * 0.35)), 2),
        mortality: deadTrees + build.cohorts.filter(cohort => cohort.dead).reduce((sum, cohort) => sum + cohort.count, 0),
        growthFactor: build.soil.growthFactor,
        germination: build.soil.germination,
        cohortCount: build.cohorts.length,
        managedCount: build.managedCohorts.length,
        siteFitBest: build.planting.length ? Math.max(...build.planting.map(entry => entry.fit)) : null,
        siteFitWorst: build.plantingForeign.length ? Math.min(...build.plantingForeign.map(entry => entry.fit)) : null,
    };
    const requirements = [...active].sort((a, b) => a - b);
    return {
        version: TREE_VEGETATION_VERSION,
        x: build.x, y: build.y, seed: build.seed, climate: build.climate, dayOfYear: build.dayOfYear,
        season: build.season.season, seasonLabel: ['Frühling', 'Sommer', 'Herbst', 'Winter'][build.season.season],
        forest: build.forest,
        stand: build.stand,
        density: build.density,
        soil: build.soil,
        altitude: build.altitude,
        leafPhase: build.leafPhase,
        leafPhaseLabel: build.leafInfo.label,
        leafPhaseLabelDe: build.leafInfo.labelDe,
        deciduousShare: round(number(build.stand?.deciduousShare), 2),
        foliageTurn: round(number(build.season.foliageTurn), 2),
        greenUp: round(number(build.season.greenUp), 2),
        year: build.year,
        canopy: build.canopy,
        speciesCount,
        heightSpread: round(heightSpread, 1),
        individuals: build.individuals,
        cohorts: build.cohorts,
        dynamics,
        speciesTraits,
        hedge: build.hedge,
        stumps: build.stumps,
        felled: build.felled,
        planted: build.planted,
        established: build.established,
        establishedCount: build.established.reduce((sum, entry) => sum + entry.count, 0),
        planting: build.planting,
        plantingForeign: build.plantingForeign,
        stockRatio: round(build.stockRatio, 2),
        understory: build.understory,
        fire: build.fire,
        seasonalGoods: (build.goods || []).map(entry => entry.id).slice(0, 12),
        biome: build.stand?.regionalLabel || build.stand?.label || build.density?.habitatLabel || 'Offenes Land',
        livingCount: build.individuals.filter(tree => !tree.dead).length,
        deadCount: build.individuals.filter(tree => tree.dead).length,
        biomeId: build.stand?.regionalTypeId || build.stand?.type || build.density?.habitat || null,
        densityBand: number(build.density?.band, 0) + 1,
        densityLabel: build.density?.labelDe || build.density?.label || null,
        requirements,
        activeCount: requirements.length,
        implementedCount: TREE_VEGETATION_REQUIREMENTS.length,
        requirementIds: requirements.map(id => '1.3.' + id),
        summary: (build.canopy.length ? build.canopy.slice(0, 3).map(entry => entry.label).join(' · ') : 'Keine Baumkrone')
            + ' · ' + build.leafInfo.labelDe + ' · Boden ' + build.soil.score,
    };
}

export function treeVegetationAt(x, y, context = {}) {
    return finishTreeVegetation(createTreeVegetationBuild(x, y, context));
}

export const __internals = { hash32, unit, pickWeighted, gradeFor, leafPhaseFor, altitudeBandFor };
