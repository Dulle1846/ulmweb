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
export const TREE_SOIL_EFFECT_LIMIT = Object.freeze({ humus: 0.18, compaction: 0.18 });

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
        const baseHeight = 7.5 + speciesHeight * 6.5 + number(stand.density, 0.4) * 3.2;
        const jitter = 0.82 + unit(seed, x * 3 + index, y * 5 + index, 0x53495a45) * 0.42;
        const heightM = round(baseHeight * ageInfo.size * jitter, 1);
        const crownM = round(heightM * (0.3 + number(profile?.crown, 1) * 0.16), 1);
        trees.push({
            id: speciesId + '-' + (index + 1),
            species: speciesId,
            label: profile?.label || entry?.label || speciesId,
            ageClass,
            ageLabel: ageInfo.labelDe,
            dead: ageClass === 'dead',
            conifer: Boolean(profile?.conifer),
            form: profile?.form || 'round',
            leafShape: profile?.leafShape || 'oval',
            heightM,
            crownM,
            timber: profile?.wood || 'timber',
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
    const raw = stand?.forest
        ? humus * 0.52 + mycorrhiza * 0.20 + litterQuality * 0.12 - compaction * 0.20 + moisture * 0.10 + number(stand?.litter, 0) * 0.04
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
        .map(entry => ({
            species: entry.species,
            label: FOREST_SPECIES[entry.species]?.label || entry.label || entry.species,
            count: clamp(Math.floor(number(entry.count, 1)), 1, 12),
            year: clamp(Math.floor(number(entry.year, 1)), 1, 100000),
        }));
}

// The planting list is deliberately native-first: the regional stand, the soil
// bias and the climate/altitude band all narrow the choice. The same list is
// passed to the player and to the action, so a selected species cannot drift
// from the one the parcel recommended.
function plantingSpeciesFor(stand, soil, altitude, climate, records) {
    if (!stand?.forest) return [];
    const total = (stand.species || []).reduce((sum, entry) => sum + Math.max(0, number(entry.weight)), 0) || 1;
    const existing = new Map((stand.species || []).map(entry => [entry.id, Math.max(0, number(entry.weight)) / total]));
    const established = establishedFor(records);
    const candidates = new Set([
        ...existing.keys(),
        ...(soil.bias || []),
        ...established.map(entry => entry.species),
    ]);
    return [...candidates]
        .filter(id => FOREST_SPECIES[id])
        .map(id => {
            const profile = FOREST_SPECIES[id];
            const soilFit = (soil.bias || []).includes(id);
            const standFit = existing.has(id);
            const establishedFit = established.some(entry => entry.species === id);
            const altitudeFit = altitude.id === 'subalpine' ? !profile.tropical : altitude.id === 'montane' ? !profile.tropical : true;
            const climateFit = profile.tropical ? climate === 'tropical' : climate !== 'tropical';
            const fit = clamp01(0.30 + (standFit ? 0.26 : 0) + (soilFit ? 0.24 : 0)
                + (establishedFit ? 0.10 : 0) + (altitudeFit ? 0.08 : 0) + (climateFit ? 0.08 : 0));
            const note = establishedFit ? 'Bereits gepflanzt' : soilFit ? 'Bodenfit'
                : standFit ? 'Standstypisch' : profile.conifer ? 'Nadelholz' : 'Pionier';
            return { id, label: profile.label, conifer: Boolean(profile.conifer), fit: round(fit, 2), note };
        })
        .sort((a, b) => b.fit - a.fit || a.label.localeCompare(b.label))
        .slice(0, 3);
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
    const shrubCover = clamp01(Math.max(number(understory.shrub), densityShrub) * 0.86 + number(understory.bramble) * 0.18 + (stand?.edge ? 0.10 : 0));
    const hedgeRoll = unit(seed, x * 5, y * 7, 0x48454447);
    const hedge = Boolean(stand?.forest && (stand.edge || number(stand.clearing) > 0.22) && hedgeRoll < 0.24 + shrubCover * 0.45);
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
        { id: 'hedges', label: 'Hecken', labelDe: 'Hecken', cover: round(hedge ? 0.22 + shrubCover * 0.35 : 0, 2), active: hedge },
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
    ]);
    const availableGoods = seasonalGoods instanceof Set ? seasonalGoods : new Set();
    const rarePlants = RARE_UNDERSTORY.map(entry => {
        const soilFit = entry.soils.includes(soil.id);
        const habitatFit = habitat === entry.habitats[0] || entry.habitats.includes(habitat)
            || (entry.habitats.includes('wet') && number(stand?.moisture) > 0.62)
            || (entry.habitats.includes('dry') && number(stand?.moisture) < 0.4)
            || (entry.habitats.includes('clearing') && number(stand?.clearing) > 0.2);
        const carried = goods.has(entry.id);
        const chance = (entry.rarity === 'rare' ? 0.16 : entry.rarity === 'uncommon' ? 0.34 : 0.62)
            * (soilFit ? 1 : 0.28) * (habitatFit ? 1 : 0.22)
            * (carried ? 1.35 : 1) * (0.72 + soil.richness * 0.55)
            * (1 + established.length * 0.04);
        const roll = unit(seed, x * 13 + entry.id.length, y * 17 + entry.labelDe.length, 0x52415245);
        return {
            id: entry.id,
            label: FOREST_GOODS[entry.id]?.label || entry.labelDe,
            labelDe: entry.labelDe,
            rarity: entry.rarity,
            medicinal: entry.medicinal,
            note: entry.note,
            present: roll < chance,
            available: roll < chance && availableGoods.has(entry.id),
            seasonLabel: availableGoods.has(entry.id) ? 'Jetzt sammelbar' : 'Außer Saison',
            chance: round(clamp01(chance), 2),
            good: FOREST_GOODS[entry.id] ? entry.id : null,
        };
    }).filter(entry => entry.present);
    // A rich wood should never read as sterile just because every independent
    // roll missed. Keep the best-fitting site plant as a guaranteed find.
    if (!rarePlants.length && stand?.forest) {
        const soilFit = RARE_UNDERSTORY.filter(entry => entry.soils.includes(soil.id));
        const fallback = (soilFit.length ? soilFit : RARE_UNDERSTORY)[0];
        if (fallback) {
            rarePlants.push({
                id: fallback.id,
                label: FOREST_GOODS[fallback.id]?.label || fallback.labelDe,
                labelDe: fallback.labelDe,
                rarity: fallback.rarity,
                medicinal: fallback.medicinal,
                note: fallback.note,
                present: true,
                available: availableGoods.has(fallback.id),
                seasonLabel: availableGoods.has(fallback.id) ? 'Jetzt sammelbar' : 'Außer Saison',
                chance: 0.2,
                good: FOREST_GOODS[fallback.id] ? fallback.id : null,
            });
        }
    }
    return {
        shrubs: round(shrubCover, 2),
        bushes: Math.round(shrubCover * 5),
        hedge,
        hedgeCover: round(hedge ? 0.22 + shrubCover * 0.35 : 0, 2),
        layers,
        rarePlants: rarePlants.slice(0, 4),
        rareCount: rarePlants.length,
        availableRareCount: rarePlants.filter(entry => entry.available).length,
        medicinalCount: rarePlants.filter(entry => entry.medicinal).length,
        established,
        establishedCount: established.reduce((sum, entry) => sum + entry.count, 0),
        soilFavoured: soil.bias.map(id => FOREST_SPECIES[id]?.label || id).slice(0, 3),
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

// Pure parcel reading for one tile. `context.stand` is the normal path; when it
// is omitted the shared stand is built from the context exactly like the
// renderer does. `context.records` is the small persistent felling/planting
// ledger, if any.
export function treeVegetationAt(x, y, context = {}) {
    const tx = Math.floor(number(x));
    const ty = Math.floor(number(y));
    const seed = Math.max(1, Math.floor(number(context.seed)));
    const climate = String(context.climate || 'temperate');
    const dayOfYear = number(context.dayOfYear, 150);
    const season = seasonalState(dayOfYear, climate);
    const stockRatio = clamp01(number(context.stockRatio, 1));
    const stand = context.stand || forestStandAt(tx + 0.5, ty + 0.5, {
        seed,
        moisture: clamp01(number(context.moisture, 0.55)),
        temperature: clamp01(number(context.temperature, 0.55)),
        height: clamp01(number(context.height, 0.45)),
        climate,
        forests: number(context.forests, 52),
        stockRatio,
        rockLine: number(context.rockLine, 0.92),
        succession: context.succession || null,
        drainage: number(context.drainage, 0),
    });
    const density = context.density || vegetationDensityAt(tx + 0.5, ty + 0.5, {
        seed, climate, dayOfYear, stand, year: number(context.year, 1),
    });
    const soil = soilFor(stand, density, seed, tx, ty, context.records);
    const altitude = altitudeBandFor(number(stand?.height, context.height));
    const forest = Boolean(stand?.forest);
    const canopy = canopyCohorts(stand, seed, tx, ty);
    const parcel = buildIndividuals(stand, tx, ty, seed, stockRatio, context.records);
    const individuals = Array.isArray(parcel) ? parcel : parcel.trees;
    const stumps = Array.isArray(parcel) ? 0 : parcel.stumps;
    const felled = Array.isArray(parcel) ? 0 : parcel.felled;
    const planted = Math.max(0, Number(context.records?.planted?.length) || 0);
    const established = establishedFor(context.records);
    const goods = forestGoodsFor(stand, dayOfYear, climate);
    const seasonalGoods = new Set((goods || []).map(entry => entry.id));
    const understory = buildUnderstory(stand, density, seed, tx, ty, soil,
        context.records, season, seasonalGoods);
    const planting = plantingSpeciesFor(stand, soil, altitude, climate, context.records);
    const leafPhase = leafPhaseFor(stand, season);
    const leafInfo = TREE_LEAF_PHASES[leafPhase];
    const fire = fireStateFor(stand, season);
    const speciesCount = canopy.length || (Array.isArray(stand?.species) ? stand.species.length : 0);
    const heightSpread = canopy.length > 1
        ? Math.max(...canopy.map(entry => entry.heightM)) - Math.min(...canopy.map(entry => entry.heightM))
        : 0;
    const forms = new Set(canopy.map(entry => entry.form));
    const active = new Set();
    if (speciesCount >= 2) active.add(1);
    if (heightSpread >= 1.2 || forms.size >= 2) active.add(2);
    if (number(density?.density) >= 0.12 && number(density?.band, 0) >= 0) active.add(3);
    const youngTrees = individuals.filter(tree => tree.ageClass === 'young').length;
    const oldTrees = individuals.filter(tree => tree.ageClass === 'old').length;
    const deadTrees = individuals.filter(tree => tree.dead).length;
    if (youngTrees > 0 && (oldTrees > 0 || deadTrees > 0 || stumps > 0)) active.add(4);
    if (forest) active.add(5);
    if (forest && (altitude.id !== 'lowland' || climate !== 'temperate')) active.add(6);
    if (leafPhase !== 'evergreen' && number(stand?.deciduousShare, 0) > 0.15) active.add(7);
    if (forest && stockRatio > 0.02) active.add(8);
    if (stumps > 0) active.add(9);
    if (number(stand?.structure?.sapling) > 0.18 || number(density?.structure?.seedlings) > 0.22
        || planted > 0 || established.length > 0 || stumps > 0) active.add(10);
    if (fire.risk > 0.16 || fire.burned || fire.recovering) active.add(11);
    if (understory && understory.layers.some(layer => (layer.id === 'shrubs' || layer.id === 'hedges') && layer.cover > 0.1)) active.add(12);
    if (understory && understory.layers.some(layer => ['flowers', 'grasses', 'ferns', 'herbs'].includes(layer.id) && layer.cover > 0.08)) active.add(13);
    if (understory && understory.rareCount > 0) active.add(14);
    if (soil.id) active.add(15);

    const requirements = [...active].sort((a, b) => a - b);
    return {
        version: TREE_VEGETATION_VERSION,
        x: tx, y: ty, seed, climate, dayOfYear, season: season.season, seasonLabel: ['Frühling', 'Sommer', 'Herbst', 'Winter'][season.season],
        forest,
        stand,
        density,
        soil,
        altitude,
        leafPhase,
        leafPhaseLabel: leafInfo.label,
        leafPhaseLabelDe: leafInfo.labelDe,
        deciduousShare: round(number(stand?.deciduousShare), 2),
        foliageTurn: round(number(season.foliageTurn), 2),
        greenUp: round(number(season.greenUp), 2),
        canopy,
        speciesCount,
        heightSpread: round(heightSpread, 1),
        individuals,
        stumps,
        felled,
        planted,
        established,
        establishedCount: established.reduce((sum, entry) => sum + entry.count, 0),
        planting,
        stockRatio: round(stockRatio, 2),
        understory,
        fire,
        seasonalGoods: (goods || []).map(entry => entry.id).slice(0, 12),
        biome: stand?.regionalLabel || stand?.label || density?.habitatLabel || 'Offenes Land',
        livingCount: individuals.filter(tree => !tree.dead).length,
        deadCount: individuals.filter(tree => tree.dead).length,
        biomeId: stand?.regionalTypeId || stand?.type || density?.habitat || null,
        densityBand: number(density?.band, 0) + 1,
        densityLabel: density?.labelDe || density?.label || null,
        requirements,
        activeCount: requirements.length,
        implementedCount: TREE_VEGETATION_REQUIREMENTS.length,
        requirementIds: requirements.map(id => '1.3.' + id),
        summary: (canopy.length ? canopy.slice(0, 3).map(entry => entry.label).join(' · ') : 'Keine Baumkrone')
            + ' · ' + leafInfo.labelDe + ' · Boden ' + soil.score,
    };
}

export const __internals = { hash32, unit, pickWeighted, gradeFor, leafPhaseFor, altitudeBandFor };
