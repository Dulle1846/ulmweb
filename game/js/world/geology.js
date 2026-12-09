// 1.4 — Geology and soil.
//
// This is a pure reading of the ground beneath the terrain that already exists.
// It does not own a second height map or a second economy: height, moisture,
// temperature, sea level, rivers and the shared resource geography stay the
// source of truth. What this layer adds is a per-tile soil area with a real
// composition (clay, sand, gravel, rock, silt, organic matter, chalk), a local
// fertility, erosion and flood-plain behaviour, a regional geological identity,
// a layered stratigraphy with formations and fossils, finite mineral deposits
// and veins, caves/underground cavities, and a soil chemistry that agriculture
// and construction actually read.
//
// The persistent part (what the player surveyed, mined, terraced, drained,
// treated, mined in a permanent works or explored in a cave) lives in
// `systems/geology.js`; this module stays pure. Every consumer — the field
// economy, the construction site, the survey, the map marker, the annual
// ledger — reads the same functions, so a shown number can never disagree with
// a harvested crop or a built foundation.

export const GEOLOGY_VERSION = 3;

export const GEOLOGY_REQUIREMENTS = Object.freeze([
    Object.freeze({ id: '1.4.1', key: 'soil-types', group: 'soil', label: 'Different soil types', labelDe: 'Different soil types' }),
    Object.freeze({ id: '1.4.2', key: 'fertility', group: 'soil', label: 'Fertility of individual soil areas', labelDe: 'Fertility of individual soil areas' }),
    Object.freeze({ id: '1.4.3', key: 'composition', group: 'soil', label: 'Clay, sand, gravel and rock', labelDe: 'Clay, sand, gravel and rock' }),
    Object.freeze({ id: '1.4.4', key: 'erosion', group: 'process', label: 'Soil erosion', labelDe: 'Soil erosion' }),
    Object.freeze({ id: '1.4.5', key: 'floodplain', group: 'process', label: 'Flood plains', labelDe: 'Flood plains' }),
    Object.freeze({ id: '1.4.6', key: 'minerals', group: 'deposits', label: 'Mineral deposits', labelDe: 'Mineral deposits' }),
    Object.freeze({ id: '1.4.7', key: 'veins', group: 'deposits', label: 'Ore veins and raw-material deposits', labelDe: 'Ore veins and raw-material deposits' }),
    Object.freeze({ id: '1.4.8', key: 'caves', group: 'underground', label: 'Caves and underground cavities', labelDe: 'Caves and underground cavities' }),
    Object.freeze({ id: '1.4.9', key: 'regions', group: 'region', label: 'Geological differences between regions', labelDe: 'Geological differences between regions' }),
    Object.freeze({ id: '1.4.10', key: 'effects', group: 'use', label: 'Effects on agriculture and construction', labelDe: 'Effects on agriculture and construction' }),
]);

export const GEOLOGY_REQUIREMENT_IDS = Object.freeze(GEOLOGY_REQUIREMENTS.map(entry => entry.id));

// Soil is a mixture, not a single label. The dominant mixture decides the name;
// the actual fractions are what the survey, the field and the builder read. pH
// and salinity are the two chemistry anchors every treatment works against.
export const GEOLOGY_SOIL_TYPES = Object.freeze([
    Object.freeze({
        id: 'loam', label: 'Loam', labelDe: 'Loam', colour: '#8a7448',
        fertility: 0.86, drainage: 0.55, bearing: 0.62, erodibility: 0.38, work: 0.92, ph: 6.6, salinity: 2,
        composition: Object.freeze({ clay: 0.22, sand: 0.34, gravel: 0.10, rock: 0.04, silt: 0.30, organic: 0, chalk: 0 }),
        noteDe: 'Balanced loam: good tilth, workable drainage and a solid foundation.',
    }),
    Object.freeze({
        id: 'clay', label: 'Clay', labelDe: 'Clay', colour: '#7d6b52',
        fertility: 0.62, drainage: 0.18, bearing: 0.48, erodibility: 0.30, work: 1.20, ph: 6.1, salinity: 4,
        composition: Object.freeze({ clay: 0.58, sand: 0.10, gravel: 0.05, rock: 0.03, silt: 0.24, organic: 0, chalk: 0 }),
        noteDe: 'Heavy, swelling clay: holds water, fertile once drained, costly to build on.',
    }),
    Object.freeze({
        id: 'sand', label: 'Sand', labelDe: 'Sand', colour: '#c6b487',
        fertility: 0.42, drainage: 0.92, bearing: 0.55, erodibility: 0.72, work: 0.76, ph: 5.7, salinity: 6,
        composition: Object.freeze({ clay: 0.05, sand: 0.74, gravel: 0.08, rock: 0.01, silt: 0.12, organic: 0, chalk: 0 }),
        noteDe: 'Loose sand: dry, poor in nutrients and blown by the wind, but easy to work.',
    }),
    Object.freeze({
        id: 'gravel', label: 'Gravel', labelDe: 'Gravel', colour: '#9d9888',
        fertility: 0.22, drainage: 1.00, bearing: 0.82, erodibility: 0.55, work: 0.95, ph: 6.8, salinity: 5,
        composition: Object.freeze({ clay: 0.04, sand: 0.22, gravel: 0.58, rock: 0.10, silt: 0.06, organic: 0, chalk: 0 }),
        noteDe: 'Gravelly ground: load-bearing and water-bearing, but hardly farmland.',
    }),
    Object.freeze({
        id: 'rock', label: 'Rock', labelDe: 'Rock', colour: '#7c7d78',
        fertility: 0.08, drainage: 0.95, bearing: 1.00, erodibility: 0.15, work: 1.48, ph: 6.9, salinity: 3,
        composition: Object.freeze({ clay: 0.01, sand: 0.05, gravel: 0.14, rock: 0.78, silt: 0.02, organic: 0, chalk: 0 }),
        noteDe: 'Solid rock: the highest bearing strength, slow building work, no deep soil.',
    }),
    Object.freeze({
        id: 'silt', label: 'Silt', labelDe: 'Silt', colour: '#b3a07a',
        fertility: 0.94, drainage: 0.48, bearing: 0.45, erodibility: 0.58, work: 0.86, ph: 6.8, salinity: 3,
        composition: Object.freeze({ clay: 0.18, sand: 0.20, gravel: 0.06, rock: 0.02, silt: 0.54, organic: 0, chalk: 0 }),
        noteDe: 'Alluvial loam and silt: the best farmland in the realm, but soft and open to floods.',
    }),
    Object.freeze({
        id: 'peat', label: 'Peat', labelDe: 'Peat', colour: '#4f4a38',
        fertility: 0.35, drainage: 0.10, bearing: 0.16, erodibility: 0.20, work: 1.34, ph: 4.3, salinity: 2,
        composition: Object.freeze({ clay: 0.10, sand: 0.08, gravel: 0.04, rock: 0, silt: 0.16, organic: 0.62, chalk: 0 }),
        noteDe: 'Deep peat: very wet, poor bearing strength, valued as fuel and moor soil.',
    }),
    Object.freeze({
        id: 'chalk', label: 'Chalk', labelDe: 'Chalk', colour: '#c9c4ae',
        fertility: 0.55, drainage: 0.86, bearing: 0.88, erodibility: 0.30, work: 1.08, ph: 7.9, salinity: 4,
        composition: Object.freeze({ clay: 0.10, sand: 0.10, gravel: 0.08, rock: 0.12, silt: 0.12, organic: 0, chalk: 0.48 }),
        noteDe: 'Limestone karst soil: dry, hard, often undermined by caves; good ground above the fissure.',
    }),
    Object.freeze({
        id: 'sandy-loam', label: 'Sandy loam', labelDe: 'Sandy loam', colour: '#a89466',
        fertility: 0.66, drainage: 0.78, bearing: 0.60, erodibility: 0.60, work: 0.80, ph: 6.3, salinity: 4,
        composition: Object.freeze({ clay: 0.14, sand: 0.55, gravel: 0.08, rock: 0.02, silt: 0.21, organic: 0, chalk: 0 }),
        noteDe: 'Light, warm sandy loam: early to sow, but poor in nutrients and sensitive to wind.',
    }),
    Object.freeze({
        id: 'silty-clay', label: 'Silty clay', labelDe: 'Silty clay', colour: '#8f7f61',
        fertility: 0.78, drainage: 0.28, bearing: 0.40, erodibility: 0.42, work: 1.12, ph: 6.5, salinity: 5,
        composition: Object.freeze({ clay: 0.36, sand: 0.08, gravel: 0.03, rock: 0.01, silt: 0.52, organic: 0, chalk: 0 }),
        noteDe: 'Heavy silty clay: rich in nutrients, waterlogged and only good to farm with drainage.',
    }),
    Object.freeze({
        id: 'rendzina', label: 'Rendzina', labelDe: 'Rendzina', colour: '#a99f83',
        fertility: 0.64, drainage: 0.72, bearing: 0.80, erodibility: 0.34, work: 1.02, ph: 7.4, salinity: 3,
        composition: Object.freeze({ clay: 0.16, sand: 0.14, gravel: 0.08, rock: 0.10, silt: 0.22, organic: 0, chalk: 0.30 }),
        noteDe: 'Shallow limestone soil over rock: lean, but warm, well drained and load-bearing.',
    }),
    Object.freeze({
        id: 'podzol', label: 'Podzol', labelDe: 'Podzol', colour: '#7f6f55',
        fertility: 0.38, drainage: 0.74, bearing: 0.52, erodibility: 0.46, work: 0.94, ph: 4.8, salinity: 3,
        composition: Object.freeze({ clay: 0.08, sand: 0.48, gravel: 0.10, rock: 0.03, silt: 0.19, organic: 0.12, chalk: 0 }),
        noteDe: 'Bleached forest soil: acid, lean, but light and usable after liming.',
    }),
    Object.freeze({
        id: 'chernozem', label: 'Chernozem', labelDe: 'Chernozem', colour: '#5f5137',
        fertility: 0.98, drainage: 0.58, bearing: 0.66, erodibility: 0.26, work: 0.88, ph: 6.9, salinity: 2,
        composition: Object.freeze({ clay: 0.24, sand: 0.14, gravel: 0.03, rock: 0.01, silt: 0.40, organic: 0.18, chalk: 0 }),
        noteDe: 'Deep black earth: the most valuable farmland, rich in humus and very reliable.',
    }),
    Object.freeze({
        id: 'saline', label: 'Saline soil', labelDe: 'Saline soil', colour: '#b8ae94',
        fertility: 0.24, drainage: 0.60, bearing: 0.58, erodibility: 0.62, work: 1.06, ph: 8.1, salinity: 55,
        composition: Object.freeze({ clay: 0.20, sand: 0.28, gravel: 0.05, rock: 0.02, silt: 0.17, organic: 0.02, chalk: 0.10 }),
        noteDe: 'Saline soil: white crusts, poor germination; gypsum, drainage and leaching help.',
    }),
    Object.freeze({
        id: 'laterite', label: 'Laterite', labelDe: 'Laterite', colour: '#a55f3d',
        fertility: 0.30, drainage: 0.66, bearing: 0.70, erodibility: 0.50, work: 1.14, ph: 5.2, salinity: 6,
        composition: Object.freeze({ clay: 0.38, sand: 0.20, gravel: 0.14, rock: 0.08, silt: 0.14, organic: 0.06, chalk: 0 }),
        noteDe: 'Iron-rich tropical soil: brick red, acid and quick to crust after clearing.',
    }),
    Object.freeze({
        id: 'volcanic-ash', label: 'Volcanic ash', labelDe: 'Volcanic ash', colour: '#6f6862',
        fertility: 0.74, drainage: 0.64, bearing: 0.54, erodibility: 0.44, work: 0.98, ph: 6.4, salinity: 3,
        composition: Object.freeze({ clay: 0.14, sand: 0.24, gravel: 0.08, rock: 0.10, silt: 0.26, organic: 0.06, chalk: 0.02 }),
        noteDe: 'Fresh ash soils: rich in minerals and loose, but ready to erode on steep slopes.',
    }),
    Object.freeze({
        id: 'marl', label: 'Marl', labelDe: 'Marl', colour: '#b3ad96',
        fertility: 0.68, drainage: 0.40, bearing: 0.64, erodibility: 0.36, work: 1.10, ph: 7.2, salinity: 4,
        composition: Object.freeze({ clay: 0.28, sand: 0.08, gravel: 0.04, rock: 0.02, silt: 0.20, organic: 0, chalk: 0.34 }),
        noteDe: 'Calcareous marl: holds water, fertilises by nature and burns into cement.',
    }),
    Object.freeze({
        id: 'alluvium', label: 'Alluvium', labelDe: 'Alluvial loam', colour: '#9b8a63',
        fertility: 0.92, drainage: 0.62, bearing: 0.42, erodibility: 0.48, work: 0.90, ph: 6.7, salinity: 3,
        composition: Object.freeze({ clay: 0.18, sand: 0.22, gravel: 0.12, rock: 0.02, silt: 0.36, organic: 0.10, chalk: 0 }),
        noteDe: 'Young river deposit: rich in nutrients, deep and given anew each spring.',
    }),
]);

const SOIL_BY_ID = Object.freeze(Object.fromEntries(GEOLOGY_SOIL_TYPES.map(entry => [entry.id, entry])));

// Formations are the layers below the plough. They give a tile an age, a rock
// body, an aquifer and a fossil record; none of them is a second map, they are
// drawn deterministically from the same province and tile hash.
export const GEOLOGY_FORMATIONS = Object.freeze([
    Object.freeze({ id: 'alluvial-silt', labelDe: 'Alluvial and flood loam', age: 'Holocene', lithology: 'Silt and fine sand', colour: '#a3916a', hardness: 0.18, thicknessM: [2, 9], aquifer: true, fossilChance: 0.12, minerals: ['sand', 'clay', 'groundwater'], noteDe: 'Young river deposit over older layers; water-bearing and easy to dig.' }),
    Object.freeze({ id: 'delta-silt', labelDe: 'Delta silt', age: 'Holocene', lithology: 'Fine sand, silt, peat lenses', colour: '#8f8a66', hardness: 0.20, thicknessM: [4, 16], aquifer: true, fossilChance: 0.20, minerals: ['sand', 'peat', 'amber', 'phosphate'], noteDe: 'Alternating river channels, peat and amber layers.' }),
    Object.freeze({ id: 'river-gravel', labelDe: 'River gravel', age: 'Pleistocene', lithology: 'Rounded gravel and sand', colour: '#9f9a88', hardness: 0.38, thicknessM: [3, 14], aquifer: true, fossilChance: 0.10, minerals: ['gravel', 'sand', 'groundwater'], noteDe: 'Permeable gravel body; plentiful groundwater, but no tight building ground.' }),
    Object.freeze({ id: 'loess-cover', labelDe: 'Loess cover', age: 'Pleistocene', lithology: 'Wind-blown silt', colour: '#bdab7d', hardness: 0.24, thicknessM: [4, 24], aquifer: false, fossilChance: 0.08, minerals: ['clay', 'sand'], noteDe: 'Thick wind-blown dust: deep, fertile and badly exposed to erosion on slopes.' }),
    Object.freeze({ id: 'peat-bed', labelDe: 'Peat bed', age: 'Holocene', lithology: 'Peat and mud', colour: '#4b4636', hardness: 0.06, thicknessM: [1, 7], aquifer: true, fossilChance: 0.16, minerals: ['peat', 'bog-iron', 'groundwater'], noteDe: 'Water-soaked plant remains; fuel, moor soil and a soft base.' }),
    Object.freeze({ id: 'lake-marl', labelDe: 'Lake marl', age: 'Holocene', lithology: 'Lime mud and clay', colour: '#b5ae96', hardness: 0.26, thicknessM: [1, 6], aquifer: false, fossilChance: 0.24, minerals: ['clay', 'marl', 'shells'], noteDe: 'Lime-rich lake sediment with snails and shells; natural fertiliser.' }),
    Object.freeze({ id: 'marine-clay', labelDe: 'Marine clay', age: 'Neogene', lithology: 'Blue-grey clay', colour: '#7c7f78', hardness: 0.32, thicknessM: [6, 30], aquifer: false, fossilChance: 0.28, minerals: ['clay', 'gypsum', 'shells'], noteDe: 'Tight sea floor: holds water, rich in fossils and prized as brick clay.' }),
    Object.freeze({ id: 'sandstone-bed', labelDe: 'Sandstone bed', age: 'Triassic', lithology: 'Quartz sandstone', colour: '#b39a70', hardness: 0.62, thicknessM: [8, 40], aquifer: true, fossilChance: 0.18, minerals: ['sand', 'stone', 'flint', 'ochre'], noteDe: 'Layered sandstone beds with fissures, rock shelters and old shoreline traces.' }),
    Object.freeze({ id: 'shale-bed', labelDe: 'Shale sequence', age: 'Carboniferous', lithology: 'Black shale', colour: '#5c5b57', hardness: 0.48, thicknessM: [6, 34], aquifer: false, fossilChance: 0.30, minerals: ['slate', 'coal', 'clay', 'alum'], noteDe: 'Dark, finely layered mudstones with plant remains and alum.' }),
    Object.freeze({ id: 'coal-seam', labelDe: 'Coal seam', age: 'Carboniferous', lithology: 'Coal and burnt shale', colour: '#3f3c38', hardness: 0.30, thicknessM: [1, 5], aquifer: false, fossilChance: 0.36, minerals: ['coal', 'lignite', 'iron', 'clay'], noteDe: 'A seam of pressed primeval forest: fuel, firedamp and fossil ferns.' }),
    Object.freeze({ id: 'limestone-reef', labelDe: 'Reef limestone', age: 'Jurassic', lithology: 'Massive limestone', colour: '#c7c3ad', hardness: 0.70, thicknessM: [12, 60], aquifer: true, fossilChance: 0.46, minerals: ['stone', 'limestone', 'marble', 'flint'], noteDe: 'Reef limestone with corals, ammonites and wide karst halls.' }),
    Object.freeze({ id: 'dolomite-bed', labelDe: 'Dolomite bed', age: 'Triassic', lithology: 'Dolomite', colour: '#b6b09a', hardness: 0.78, thicknessM: [10, 45], aquifer: true, fossilChance: 0.30, minerals: ['stone', 'limestone', 'marble'], noteDe: 'Hard, brittle dolomite: good foundation, poor farmland, deep fissures.' }),
    Object.freeze({ id: 'karst-breccia', labelDe: 'Karst breccia', age: 'Cretaceous', lithology: 'Limestone rubble in loam', colour: '#a9a18a', hardness: 0.54, thicknessM: [3, 18], aquifer: true, fossilChance: 0.22, minerals: ['stone', 'clay', 'limestone'], noteDe: 'Crumbled limestone over cavities; every foundation here needs a survey first.' }),
    Object.freeze({ id: 'granite-batholith', labelDe: 'Granite pluton', age: 'Carboniferous', lithology: 'Granite', colour: '#9a948c', hardness: 0.96, thicknessM: [30, 120], aquifer: false, fossilChance: 0, minerals: ['stone', 'quartz', 'tin', 'copper', 'gold', 'gems'], noteDe: 'Deep-frozen melt: hard, blocky and host to noble ore veins.' }),
    Object.freeze({ id: 'gneiss-shield', labelDe: 'Gneiss shield', age: 'Precambrian', lithology: 'Gneiss and mica schist', colour: '#8d8b84', hardness: 0.92, thicknessM: [40, 160], aquifer: false, fossilChance: 0, minerals: ['stone', 'slate', 'iron', 'nickel', 'quartz'], noteDe: 'Ancient basement rock: folded, tough and free of fossils.' }),
    Object.freeze({ id: 'slate-bed', labelDe: 'Roofing-slate bed', age: 'Devonian', lithology: 'Slate', colour: '#565a5c', hardness: 0.56, thicknessM: [4, 22], aquifer: false, fossilChance: 0.18, minerals: ['slate', 'stone', 'alum'], noteDe: 'Splittable slate for roofs and tablets; thin, brittle beds.' }),
    Object.freeze({ id: 'quartz-vein', labelDe: 'Quartz vein', age: 'Variscan', lithology: 'Quartz with ore veins', colour: '#cfd0c9', hardness: 0.88, thicknessM: [1, 6], aquifer: false, fossilChance: 0, minerals: ['quartz', 'gold', 'silver', 'gems', 'copper'], noteDe: 'White quartz vein with noble companions; narrow, but often rich.' }),
    Object.freeze({ id: 'ore-lode', labelDe: 'Ore lode', age: 'Variscan', lithology: 'Sulphide ores in gneiss', colour: '#7c6a58', hardness: 0.84, thicknessM: [2, 9], aquifer: false, fossilChance: 0, minerals: ['silver', 'zinc', 'lead', 'copper', 'cobalt', 'nickel'], noteDe: 'A bundle of ore veins in the basement rock; rich in base and precious metals.' }),
    Object.freeze({ id: 'basalt-flow', labelDe: 'Basalt sheet', age: 'Tertiary', lithology: 'Columnar basalt', colour: '#65635f', hardness: 0.90, thicknessM: [8, 55], aquifer: false, fossilChance: 0, minerals: ['basalt', 'stone', 'copper', 'jade'], noteDe: 'Solidified lava sheet with columnar joints and thin ore nests.' }),
    Object.freeze({ id: 'ash-tuff', labelDe: 'Ash tuff', age: 'Tertiary', lithology: 'Volcanic ash', colour: '#8b857c', hardness: 0.34, thicknessM: [2, 16], aquifer: true, fossilChance: 0.14, minerals: ['volcanic-ash', 'sulfur', 'obsidian', 'stone'], noteDe: 'Hardened ash: easy to break, water-bearing, full of volcanic glass.' }),
    Object.freeze({ id: 'obsidian-flow', labelDe: 'Obsidian flow', age: 'Tertiary', lithology: 'Volcanic glass', colour: '#3c3b44', hardness: 0.86, thicknessM: [1, 5], aquifer: false, fossilChance: 0, minerals: ['obsidian', 'basalt', 'gems'], noteDe: 'Black glass, sharp as a knife; thin sheets over lava tubes.' }),
    Object.freeze({ id: 'glacial-till', labelDe: 'Boulder marl', age: 'Pleistocene', lithology: 'Gravel, sand and boulder clay', colour: '#9d9a82', hardness: 0.44, thicknessM: [3, 24], aquifer: false, fossilChance: 0.10, minerals: ['gravel', 'clay', 'stone', 'groundwater', 'amber'], noteDe: 'Pushed together by ice: boulders, gravel lenses and tight boulder clay.' }),
    Object.freeze({ id: 'gypsum-bed', labelDe: 'Gypsum bed', age: 'Triassic', lithology: 'Gypsum and anhydrite', colour: '#d0cab9', hardness: 0.40, thicknessM: [2, 12], aquifer: false, fossilChance: 0.06, minerals: ['gypsum', 'salt', 'clay'], noteDe: 'Dried sea remnants: gypsum, rock salt and swelling sulphate soils.' }),
    Object.freeze({ id: 'salt-bed', labelDe: 'Rock-salt bed', age: 'Perm', lithology: 'Rock salt with clay layers', colour: '#d6d3c7', hardness: 0.36, thicknessM: [3, 30], aquifer: false, fossilChance: 0.02, minerals: ['salt', 'potash', 'gypsum', 'clay'], noteDe: 'Thick salt rock: valuable, water-soluble and prone to collapse over cavities.' }),
]);

const FORMATION_BY_ID = Object.freeze(Object.fromEntries(GEOLOGY_FORMATIONS.map(entry => [entry.id, entry])));

// Fossil species are attached to formations, never rolled independently of the
// rock. That keeps the collection readable: a coal seam yields ferns, a reef
// yields corals and ammonites, a glacial till yields mammoth teeth.
export const GEOLOGY_FOSSILS = Object.freeze([
    Object.freeze({ id: 'ammonite', labelDe: 'Ammonite', kind: 'marine', formations: ['limestone-reef', 'marine-clay', 'shale-bed'], noteDe: 'A spiral sea snail; an index fossil of the Jurassic.' }),
    Object.freeze({ id: 'belemnite', labelDe: 'Belemnite', kind: 'marine', formations: ['limestone-reef', 'shale-bed', 'marine-clay'], noteDe: 'The thunderbolt of an ancient squid.' }),
    Object.freeze({ id: 'crinoid', labelDe: 'Crinoid', kind: 'marine', formations: ['limestone-reef', 'dolomite-bed'], noteDe: 'The lime skeleton of a crinoid; often a star in polished limestone.' }),
    Object.freeze({ id: 'brachiopod', labelDe: 'Brachiopod', kind: 'shell', formations: ['limestone-reef', 'shale-bed', 'dolomite-bed'], noteDe: 'A two-valved shell with an arm frame, typical of shallow seas.' }),
    Object.freeze({ id: 'shark-tooth', labelDe: 'Shark tooth', kind: 'bone', formations: ['marine-clay', 'delta-silt', 'sandstone-bed'], noteDe: 'The tooth of a great predator, well preserved in the silt.' }),
    Object.freeze({ id: 'fish-scale', labelDe: 'Fish scale', kind: 'bone', formations: ['lake-marl', 'shale-bed', 'delta-silt'], noteDe: 'The shining scale of a freshwater fish from the lake mud.' }),
    Object.freeze({ id: 'coral', labelDe: 'Coral', kind: 'marine', formations: ['limestone-reef', 'dolomite-bed'], noteDe: 'A reef coral from a warm reef; it speaks of tropical seas.' }),
    Object.freeze({ id: 'fern', labelDe: 'Fern imprint', kind: 'plant', formations: ['coal-seam', 'shale-bed'], noteDe: 'A black fern frond in the seam; the primeval forest of the Carboniferous.' }),
    Object.freeze({ id: 'horsetail', labelDe: 'Horsetail', kind: 'plant', formations: ['coal-seam', 'peat-bed'], noteDe: 'A giant horsetail from a wet coal swamp.' }),
    Object.freeze({ id: 'leaf', labelDe: 'Leaf imprint', kind: 'plant', formations: ['lake-marl', 'delta-silt', 'coal-seam'], noteDe: 'Fine leaf veins in the lake clay; a window into the shore vegetation.' }),
    Object.freeze({ id: 'petrified-wood', labelDe: 'Petrified wood', kind: 'plant', formations: ['sandstone-bed', 'ash-tuff', 'river-gravel'], noteDe: 'Silica has replaced the cell structure of a tree.' }),
    Object.freeze({ id: 'amber-insect', labelDe: 'Amber insect', kind: 'amber', formations: ['coal-seam', 'delta-silt'], noteDe: 'A tiny midge in golden resin, unchanged for millions of years.' }),
    Object.freeze({ id: 'dinosaur-bone', labelDe: 'Dinosaur bone', kind: 'bone', formations: ['sandstone-bed', 'karst-breccia'], noteDe: 'A fragment of a great land animal; rare and royal.' }),
    Object.freeze({ id: 'footprint', labelDe: 'Trace fossil', kind: 'trace', formations: ['sandstone-bed', 'loess-cover'], noteDe: 'A three-toed track in hardened sand.' }),
    Object.freeze({ id: 'shell-bed', labelDe: 'Shell bed', kind: 'shell', formations: ['marine-clay', 'delta-silt', 'limestone-reef'], noteDe: 'Tightly packed shells, once a surf zone.' }),
    Object.freeze({ id: 'mammoth-tooth', labelDe: 'Mammoth tooth', kind: 'bone', formations: ['glacial-till', 'river-gravel', 'loess-cover'], noteDe: 'A huge molar from the cold age; often well preserved in gravel.' }),
]);

const FOSSIL_BY_ID = Object.freeze(Object.fromEntries(GEOLOGY_FOSSILS.map(entry => [entry.id, entry])));

// A region is a broad, contiguous geological province. The local soil area is
// chosen inside it, so two neighbouring tiles can share a region but not a
// soil, and two regions never read the same.
export const GEOLOGY_REGIONS = Object.freeze([
    Object.freeze({
        id: 'river-plain', label: 'River plain', labelDe: 'River plain', colour: '#9caf74',
        soilWeights: Object.freeze([['silt', 5], ['loam', 3], ['alluvium', 2], ['clay', 2]]),
        deposits: Object.freeze([['sand', 4], ['gravel', 3], ['clay', 2], ['groundwater', 2]]),
        formations: Object.freeze(['alluvial-silt', 'river-gravel', 'peat-bed', 'delta-silt']),
        depositChance: 0.20, caveChance: 0.12, caveKinds: Object.freeze(['sinkhole', 'karst-spring']),
        flood: 0.92, erosion: 0.82, phDelta: 0, salinity: 0, specialtyDe: 'Alluvial loam and gravel bars',
        noteDe: 'A flat floodplain of fresh silt, gravel bars and high groundwater.',
    }),
    Object.freeze({
        id: 'loess-plateau', label: 'Loess plateau', labelDe: 'Loess plateau', colour: '#b7a06c',
        soilWeights: Object.freeze([['loam', 5], ['silt', 3], ['chernozem', 2], ['clay', 1]]),
        deposits: Object.freeze([['clay', 3], ['sand', 2], ['groundwater', 2], ['phosphate', 1]]),
        formations: Object.freeze(['loess-cover', 'lake-marl', 'sandstone-bed', 'river-gravel']),
        depositChance: 0.13, caveChance: 0.08, caveKinds: Object.freeze(['fissure', 'rockshelter']),
        flood: 0.18, erosion: 1.05, phDelta: 0.1, salinity: 0, specialtyDe: 'Deep black earth',
        noteDe: 'Wind-laid loess: deep, very fertile, and exposed to erosion on slopes.',
    }),
    Object.freeze({
        id: 'clay-basin', label: 'Clay basin', labelDe: 'Clay basin', colour: '#8b8067',
        soilWeights: Object.freeze([['clay', 5], ['silty-clay', 3], ['silt', 2], ['peat', 2], ['loam', 1]]),
        deposits: Object.freeze([['clay', 5], ['peat', 2], ['salt', 1], ['groundwater', 1]]),
        formations: Object.freeze(['lake-marl', 'marine-clay', 'coal-seam', 'peat-bed']),
        depositChance: 0.20, caveChance: 0.05, caveKinds: Object.freeze(['fissure']),
        flood: 0.66, erosion: 0.55, phDelta: -0.1, salinity: 0, specialtyDe: 'Brick clay and marl',
        noteDe: 'A heavy basin of clay and peat: holds water, rich in brick clay.',
    }),
    Object.freeze({
        id: 'sandstone-upland', label: 'Sandstone upland', labelDe: 'Sandstone highland', colour: '#a89272',
        soilWeights: Object.freeze([['sand', 4], ['rock', 3], ['sandy-loam', 2], ['loam', 2], ['gravel', 1]]),
        deposits: Object.freeze([['sand', 4], ['stone', 5], ['salt', 1], ['iron', 1], ['flint', 1], ['ochre', 1]]),
        formations: Object.freeze(['sandstone-bed', 'shale-bed', 'coal-seam', 'loess-cover']),
        depositChance: 0.18, caveChance: 0.24, caveKinds: Object.freeze(['rockshelter', 'cave', 'bat-cavern']),
        flood: 0.22, erosion: 0.92, phDelta: -0.2, salinity: 0, specialtyDe: 'Rock shelters and sandstone',
        noteDe: 'Layered sandstone: wide fissures, rock arches and old salt veins.',
    }),
    Object.freeze({
        id: 'limestone-karst', label: 'Limestone karst', labelDe: 'Limestone karst', colour: '#b9b8a3',
        soilWeights: Object.freeze([['chalk', 4], ['rendzina', 3], ['rock', 3], ['loam', 2], ['clay', 1]]),
        deposits: Object.freeze([['stone', 5], ['limestone', 4], ['marble', 2], ['iron', 2], ['lead', 1], ['groundwater', 2]]),
        formations: Object.freeze(['limestone-reef', 'dolomite-bed', 'karst-breccia', 'marine-clay']),
        depositChance: 0.17, caveChance: 0.42, caveKinds: Object.freeze(['cave', 'cavern', 'sinkhole', 'crystal-grotto', 'karst-spring', 'bat-cavern']),
        flood: 0.30, erosion: 0.48, phDelta: 0.5, salinity: 0, specialtyDe: 'Reef limestone and karst caves',
        noteDe: 'Karst limestone: caves, sinkholes and hard, dry soils.',
    }),
    Object.freeze({
        id: 'granite-highland', label: 'Granite highland', labelDe: 'Granite highland', colour: '#9b958c',
        soilWeights: Object.freeze([['rock', 5], ['gravel', 3], ['podzol', 2], ['sand', 2]]),
        deposits: Object.freeze([['stone', 5], ['quartz', 3], ['tin', 2], ['copper', 2], ['gold', 1], ['gems', 1]]),
        formations: Object.freeze(['granite-batholith', 'gneiss-shield', 'quartz-vein']),
        depositChance: 0.19, caveChance: 0.14, caveKinds: Object.freeze(['fissure', 'crystal-grotto']),
        flood: 0.10, erosion: 0.62, phDelta: -0.3, salinity: 0, specialtyDe: 'Granite and quartz veins',
        noteDe: 'Hard granite: rounded ridges, boulder fields and noble ore veins.',
    }),
    Object.freeze({
        id: 'volcanic-belt', label: 'Volcanic belt', labelDe: 'Volcanic belt', colour: '#7b756f',
        soilWeights: Object.freeze([['rock', 4], ['volcanic-ash', 3], ['gravel', 3], ['sand', 2], ['loam', 1]]),
        deposits: Object.freeze([['basalt', 4], ['sulfur', 3], ['obsidian', 2], ['copper', 2], ['gold', 1], ['manganese', 1]]),
        formations: Object.freeze(['basalt-flow', 'ash-tuff', 'obsidian-flow', 'limestone-reef']),
        depositChance: 0.18, caveChance: 0.34, caveKinds: Object.freeze(['lava-tube', 'cave', 'sulfur-vent']),
        flood: 0.08, erosion: 0.70, phDelta: 0, salinity: 0, specialtyDe: 'Basalt, ash and lava tubes',
        noteDe: 'Solidified lava sheets, ash soils and lava tubes beneath the surface.',
    }),
    Object.freeze({
        id: 'coastal-dunes', label: 'Coastal dunes', labelDe: 'Coastal dunes', colour: '#cbb98f',
        soilWeights: Object.freeze([['sand', 6], ['sandy-loam', 2], ['gravel', 2], ['saline', 1]]),
        deposits: Object.freeze([['sand', 6], ['salt', 3], ['shells', 2], ['groundwater', 1]]),
        formations: Object.freeze(['marine-clay', 'sandstone-bed', 'river-gravel']),
        depositChance: 0.21, caveChance: 0.03, caveKinds: Object.freeze(['fissure', 'sea-cave']),
        flood: 0.48, erosion: 1.22, phDelta: 0.3, salinity: 0.2, specialtyDe: 'Dune sand and salt',
        noteDe: 'Wind-shifted dunes: loose sand, salt and little fresh water.',
    }),
    Object.freeze({
        id: 'glacial-till', label: 'Glacial till', labelDe: 'Glacial till', colour: '#9d9a82',
        soilWeights: Object.freeze([['loam', 4], ['gravel', 3], ['clay', 2], ['sandy-loam', 2], ['sand', 1]]),
        deposits: Object.freeze([['gravel', 5], ['clay', 3], ['stone', 2], ['groundwater', 2], ['amber', 1]]),
        formations: Object.freeze(['glacial-till', 'lake-marl', 'gneiss-shield']),
        depositChance: 0.22, caveChance: 0.04, caveKinds: Object.freeze(['fissure', 'ice-cave']),
        flood: 0.30, erosion: 0.78, phDelta: 0, salinity: 0, specialtyDe: 'Boulders and glacial drift',
        noteDe: 'Ice-age ground moraine: boulders, gravel lenses and heavy boulder clay.',
    }),
    Object.freeze({
        id: 'marsh-basin', label: 'Marsh basin', labelDe: 'Moor basin', colour: '#77835f',
        soilWeights: Object.freeze([['peat', 6], ['silty-clay', 2], ['silt', 2], ['clay', 2]]),
        deposits: Object.freeze([['peat', 6], ['bog-iron', 2], ['clay', 1], ['groundwater', 2]]),
        formations: Object.freeze(['peat-bed', 'lake-marl', 'marine-clay']),
        depositChance: 0.23, caveChance: 0.02, caveKinds: Object.freeze(['sinkhole']),
        flood: 0.96, erosion: 0.22, phDelta: -0.6, salinity: 0, specialtyDe: 'Peat, bog iron and moor earth',
        noteDe: 'Waterlogged moor: deep peat layers, bog iron and no load-bearing ground.',
    }),
    Object.freeze({
        id: 'arid-badlands', label: 'Arid badlands', labelDe: 'Dry badlands', colour: '#b9986e',
        soilWeights: Object.freeze([['sand', 4], ['gravel', 3], ['rock', 3], ['saline', 2], ['clay', 1]]),
        deposits: Object.freeze([['salt', 4], ['gypsum', 3], ['copper', 2], ['stone', 2], ['gems', 1], ['ochre', 1], ['alum', 1]]),
        formations: Object.freeze(['gypsum-bed', 'salt-bed', 'sandstone-bed', 'loess-cover']),
        depositChance: 0.19, caveChance: 0.16, caveKinds: Object.freeze(['rockshelter', 'fissure', 'sinkhole']),
        flood: 0.18, erosion: 1.30, phDelta: 0.4, salinity: 0.5, specialtyDe: 'Salt, gypsum and ochre',
        noteDe: 'Cut dry valleys: salt, gypsum, copper and violent flash floods.',
    }),
    Object.freeze({
        id: 'tundra-shield', label: 'Tundra shield', labelDe: 'Tundra shield', colour: '#8f9690',
        soilWeights: Object.freeze([['rock', 4], ['gravel', 3], ['podzol', 2], ['peat', 2], ['sand', 1]]),
        deposits: Object.freeze([['stone', 4], ['copper', 2], ['iron', 2], ['nickel', 1], ['groundwater', 1]]),
        formations: Object.freeze(['gneiss-shield', 'glacial-till', 'quartz-vein']),
        depositChance: 0.15, caveChance: 0.10, caveKinds: Object.freeze(['fissure', 'ice-cave']),
        flood: 0.26, erosion: 0.58, phDelta: -0.2, salinity: 0, specialtyDe: 'Frost patterns and nickel ore',
        noteDe: 'Permafrost shield: flat rock, frost patterns and stubborn ores.',
    }),
    Object.freeze({
        id: 'coal-measures', label: 'Coal measures', labelDe: 'Coal-seam country', colour: '#6f6d60',
        soilWeights: Object.freeze([['clay', 3], ['loam', 3], ['podzol', 2], ['sandy-loam', 2]]),
        deposits: Object.freeze([['coal', 5], ['lignite', 3], ['iron', 3], ['clay', 2], ['slate', 2], ['kaolin', 1]]),
        formations: Object.freeze(['coal-seam', 'shale-bed', 'sandstone-bed', 'slate-bed']),
        depositChance: 0.24, caveChance: 0.06, caveKinds: Object.freeze(['fissure', 'rockshelter']),
        flood: 0.42, erosion: 0.70, phDelta: -0.3, salinity: 0, specialtyDe: 'Hard coal, slate and alum',
        noteDe: 'Alternating seam, shale and sandstone: fuel, iron and old pits.',
    }),
    Object.freeze({
        id: 'salt-flats', label: 'Salt flats', labelDe: 'Salt steppe', colour: '#cfc7ae',
        soilWeights: Object.freeze([['saline', 5], ['sand', 2], ['clay', 2], ['gravel', 1]]),
        deposits: Object.freeze([['salt', 6], ['potash', 3], ['gypsum', 3], ['phosphate', 1], ['clay', 1]]),
        formations: Object.freeze(['salt-bed', 'gypsum-bed', 'marine-clay']),
        depositChance: 0.26, caveChance: 0.04, caveKinds: Object.freeze(['sinkhole', 'fissure']),
        flood: 0.12, erosion: 0.88, phDelta: 0.7, salinity: 1, specialtyDe: 'Rock salt, potash and gypsum',
        noteDe: 'Dried salt pans: white crusts, potash and a swelling base.',
    }),
    Object.freeze({
        id: 'basalt-plateau', label: 'Basalt plateau', labelDe: 'Basalt plateau', colour: '#706e68',
        soilWeights: Object.freeze([['volcanic-ash', 4], ['rock', 3], ['loam', 2], ['gravel', 2]]),
        deposits: Object.freeze([['basalt', 5], ['obsidian', 2], ['copper', 2], ['sulfur', 2], ['jade', 1]]),
        formations: Object.freeze(['basalt-flow', 'ash-tuff', 'limestone-reef', 'obsidian-flow']),
        depositChance: 0.21, caveChance: 0.30, caveKinds: Object.freeze(['lava-tube', 'cavern', 'crystal-grotto']),
        flood: 0.16, erosion: 0.66, phDelta: 0.1, salinity: 0, specialtyDe: 'Basalt columns and jade',
        noteDe: 'Stacked lava sheets: columnar joints, fertile ash and hidden grottoes.',
    }),
    Object.freeze({
        id: 'fjord-coast', label: 'Fjord coast', labelDe: 'Fjord coast', colour: '#8c9994',
        soilWeights: Object.freeze([['loam', 3], ['gravel', 3], ['rock', 3], ['podzol', 2]]),
        deposits: Object.freeze([['stone', 4], ['slate', 3], ['gravel', 3], ['groundwater', 2]]),
        formations: Object.freeze(['gneiss-shield', 'marine-clay', 'river-gravel']),
        depositChance: 0.17, caveChance: 0.15, caveKinds: Object.freeze(['sea-cave', 'fissure', 'ice-cave']),
        flood: 0.40, erosion: 0.86, phDelta: 0, salinity: 0.1, specialtyDe: 'Roofing slate and deep water',
        noteDe: 'Steep gneiss fjord walls: deep water, slate quarries and narrow shores.',
    }),
    Object.freeze({
        id: 'river-delta', label: 'River delta', labelDe: 'River delta', colour: '#8fa07a',
        soilWeights: Object.freeze([['alluvium', 5], ['silt', 3], ['clay', 2], ['peat', 2]]),
        deposits: Object.freeze([['sand', 4], ['clay', 3], ['peat', 2], ['groundwater', 2], ['amber', 1], ['phosphate', 1]]),
        formations: Object.freeze(['delta-silt', 'alluvial-silt', 'peat-bed', 'marine-clay']),
        depositChance: 0.24, caveChance: 0.03, caveKinds: Object.freeze(['sinkhole', 'sea-cave']),
        flood: 0.98, erosion: 0.44, phDelta: 0, salinity: 0.1, specialtyDe: 'Amber, reeds and mud',
        noteDe: 'A delta pushing outward: ever-new land, deep peats and amber layers.',
    }),
    Object.freeze({
        id: 'ore-mountains', label: 'Ore mountains', labelDe: 'Ore mountains', colour: '#7d756a',
        soilWeights: Object.freeze([['rock', 4], ['podzol', 3], ['gravel', 2], ['loam', 2]]),
        deposits: Object.freeze([['silver', 4], ['zinc', 3], ['lead', 3], ['copper', 2], ['iron', 2], ['cobalt', 1], ['nickel', 1], ['gems', 1]]),
        formations: Object.freeze(['ore-lode', 'gneiss-shield', 'quartz-vein', 'slate-bed']),
        depositChance: 0.28, caveChance: 0.28, caveKinds: Object.freeze(['fissure', 'cave', 'crystal-grotto']),
        flood: 0.14, erosion: 0.74, phDelta: -0.2, salinity: 0, specialtyDe: 'Silver, zinc and cobalt',
        noteDe: 'Old mountains over an ore lode: silver, base metals and hard work.',
    }),
]);

const REGION_BY_ID = Object.freeze(Object.fromEntries(GEOLOGY_REGIONS.map(entry => [entry.id, entry])));

// A deposit is finite. The catalogue names what the realm can actually use:
// construction stone, clay, sand, gravel, peat, salt, coal, and real ore veins
// whose value is paid in gold through the normal treasury.
export const GEOLOGY_MINERALS = Object.freeze({
    sand: Object.freeze({ id: 'sand', labelDe: 'Sand', kind: 'sand', resource: 'stone', value: 1.0, vein: false, unit: 't', colour: '#d6c48f', noteDe: 'Building sand and the base of glass' }),
    gravel: Object.freeze({ id: 'gravel', labelDe: 'Gravel', kind: 'gravel', resource: 'stone', value: 1.0, vein: false, unit: 't', colour: '#a9a493', noteDe: 'Roads, foundations and concrete aggregate' }),
    clay: Object.freeze({ id: 'clay', labelDe: 'Brick clay', kind: 'clay', resource: 'stone', value: 1.1, vein: false, unit: 't', colour: '#a5754f', noteDe: 'Bricks, kiln linings and pottery' }),
    stone: Object.freeze({ id: 'stone', labelDe: 'Rubble stone', kind: 'stone', resource: 'stone', value: 1.0, vein: false, unit: 't', colour: '#9b9b92', noteDe: 'Wall stone and crushed stone' }),
    marble: Object.freeze({ id: 'marble', labelDe: 'Marble', kind: 'stone', resource: 'stone', value: 1.6, vein: false, unit: 't', colour: '#d8d6cc', noteDe: 'Fine dressed stone for halls of state' }),
    basalt: Object.freeze({ id: 'basalt', labelDe: 'Basalt', kind: 'stone', resource: 'stone', value: 1.2, vein: false, unit: 't', colour: '#6d6a66', noteDe: 'Hard paving and wall stone' }),
    peat: Object.freeze({ id: 'peat', labelDe: 'Peat', kind: 'peat', resource: 'gold', value: 0.45, vein: false, unit: 't', colour: '#544a36', noteDe: 'Fuel and moor earth' }),
    salt: Object.freeze({ id: 'salt', labelDe: 'Salt', kind: 'salt', resource: 'gold', value: 1.25, vein: false, unit: 't', colour: '#d9d7cc', noteDe: 'Preservation and long-distance trade' }),
    gypsum: Object.freeze({ id: 'gypsum', labelDe: 'Gypsum', kind: 'salt', resource: 'gold', value: 0.8, vein: false, unit: 't', colour: '#cfc9ba', noteDe: 'Mortar, plaster and fertiliser' }),
    sulfur: Object.freeze({ id: 'sulfur', labelDe: 'Sulfur', kind: 'salt', resource: 'gold', value: 1.0, vein: false, unit: 't', colour: '#c8b04a', noteDe: 'Medicine, incendiaries and trade' }),
    obsidian: Object.freeze({ id: 'obsidian', labelDe: 'Obsidian', kind: 'stone', resource: 'stone', value: 2.0, vein: false, unit: 't', colour: '#3f3d46', noteDe: 'A sharp glass edge and an ornamental stone' }),
    shells: Object.freeze({ id: 'shells', labelDe: 'Shell limestone', kind: 'salt', resource: 'gold', value: 0.55, vein: false, unit: 't', colour: '#d8cdb4', noteDe: 'Lime burning and ornament' }),
    'bog-iron': Object.freeze({ id: 'bog-iron', labelDe: 'Bog iron', kind: 'ore', resource: 'gold', value: 1.15, vein: false, unit: 't', colour: '#7a5236', noteDe: 'Iron won shallow from the bog' }),
    iron: Object.freeze({ id: 'iron', labelDe: 'Iron ore', kind: 'ore', resource: 'gold', value: 1.65, vein: true, unit: 't', colour: '#8a5a44', noteDe: 'A red-iron vein for tools and nails' }),
    copper: Object.freeze({ id: 'copper', labelDe: 'Copper ore', kind: 'ore', resource: 'gold', value: 2.2, vein: true, unit: 't', colour: '#7f9a67', noteDe: 'A verdigrised vein for vessels and coins' }),
    tin: Object.freeze({ id: 'tin', labelDe: 'Tin ore', kind: 'ore', resource: 'gold', value: 2.9, vein: true, unit: 't', colour: '#8d8f99', noteDe: 'A rare alloying metal' }),
    lead: Object.freeze({ id: 'lead', labelDe: 'Galena', kind: 'ore', resource: 'gold', value: 1.4, vein: true, unit: 't', colour: '#6e737c', noteDe: 'A soft metal and companion to silver' }),
    gold: Object.freeze({ id: 'gold', labelDe: 'Gold vein', kind: 'ore', resource: 'gold', value: 5.2, vein: true, unit: 't', colour: '#c9a23c', noteDe: 'Native precious metal in quartz' }),
    gems: Object.freeze({ id: 'gems', labelDe: 'Gemstones', kind: 'ore', resource: 'gold', value: 7.0, vein: true, unit: 't', colour: '#8a6fb0', noteDe: 'Clear crystals in vugs and fissures' }),
    groundwater: Object.freeze({ id: 'groundwater', labelDe: 'Groundwater', kind: 'water', resource: null, value: 0, vein: false, unit: 'm³', colour: '#6d9bb0', noteDe: 'Usable groundwater for wells and fields' }),
    coal: Object.freeze({ id: 'coal', labelDe: 'Hard coal', kind: 'coal', resource: 'gold', value: 0.9, vein: false, unit: 't', colour: '#3b3a37', noteDe: 'A dense fuel for forges and ovens' }),
    lignite: Object.freeze({ id: 'lignite', labelDe: 'Lignite', kind: 'coal', resource: 'gold', value: 0.55, vein: false, unit: 't', colour: '#6b5138', noteDe: 'Soft coal, smoky, but plentiful' }),
    silver: Object.freeze({ id: 'silver', labelDe: 'Silver ore', kind: 'ore', resource: 'gold', value: 4.4, vein: true, unit: 't', colour: '#b9bcc2', noteDe: 'A noble companion metal of the lead-zinc lodes' }),
    zinc: Object.freeze({ id: 'zinc', labelDe: 'Zinc ore', kind: 'ore', resource: 'gold', value: 1.5, vein: true, unit: 't', colour: '#8b9187', noteDe: 'Brass alloy and roof sheet' }),
    nickel: Object.freeze({ id: 'nickel', labelDe: 'Nickel ore', kind: 'ore', resource: 'gold', value: 2.1, vein: true, unit: 't', colour: '#9a9b8d', noteDe: 'A tough alloy for tools and vessels' }),
    cobalt: Object.freeze({ id: 'cobalt', labelDe: 'Cobalt ore', kind: 'ore', resource: 'gold', value: 2.7, vein: true, unit: 't', colour: '#5b6fa8', noteDe: 'Deep blue glaze and strong colours' }),
    manganese: Object.freeze({ id: 'manganese', labelDe: 'Manganese ore', kind: 'ore', resource: 'gold', value: 1.8, vein: true, unit: 't', colour: '#6b5f58', noteDe: 'Hardens steel and tints glass violet' }),
    phosphate: Object.freeze({ id: 'phosphate', labelDe: 'Phosphate', kind: 'salt', resource: 'gold', value: 1.1, vein: false, unit: 't', colour: '#c7bda0', noteDe: 'Bone meal and a strong fertiliser' }),
    potash: Object.freeze({ id: 'potash', labelDe: 'Potash', kind: 'salt', resource: 'gold', value: 1.35, vein: false, unit: 't', colour: '#d8c7ad', noteDe: 'Potash, soap and potash fertiliser' }),
    limestone: Object.freeze({ id: 'limestone', labelDe: 'Limestone', kind: 'stone', resource: 'stone', value: 1.0, vein: false, unit: 't', colour: '#c4c0a9', noteDe: 'Mortar, quicklime and soil lime' }),
    slate: Object.freeze({ id: 'slate', labelDe: 'Roofing slate', kind: 'stone', resource: 'stone', value: 1.15, vein: false, unit: 't', colour: '#565a5c', noteDe: 'Splittable roofs and tablets' }),
    quartz: Object.freeze({ id: 'quartz', labelDe: 'Quartz', kind: 'stone', resource: 'stone', value: 1.5, vein: false, unit: 't', colour: '#d5d6cf', noteDe: 'Glass, millstones and fine tools' }),
    kaolin: Object.freeze({ id: 'kaolin', labelDe: 'Kaolin', kind: 'clay', resource: 'stone', value: 1.45, vein: false, unit: 't', colour: '#e2ded3', noteDe: 'White clay for porcelain and fine ceramics' }),
    flint: Object.freeze({ id: 'flint', labelDe: 'Flint', kind: 'stone', resource: 'stone', value: 0.95, vein: false, unit: 't', colour: '#8e8b7c', noteDe: 'Sharp blades and fire steel' }),
    amber: Object.freeze({ id: 'amber', labelDe: 'Amber', kind: 'gem', resource: 'gold', value: 3.4, vein: false, unit: 'kg', colour: '#caa24a', noteDe: 'Golden resin with insects; a sought-after trade good' }),
    jade: Object.freeze({ id: 'jade', labelDe: 'Jade', kind: 'gem', resource: 'gold', value: 4.0, vein: false, unit: 'kg', colour: '#6f9e7c', noteDe: 'A tough green stone for crown and altar' }),
    ochre: Object.freeze({ id: 'ochre', labelDe: 'Ochre', kind: 'salt', resource: 'gold', value: 0.7, vein: false, unit: 't', colour: '#b4763c', noteDe: 'Earth colour for wall, cloth and script' }),
    alum: Object.freeze({ id: 'alum', labelDe: 'Alum', kind: 'salt', resource: 'gold', value: 0.9, vein: false, unit: 't', colour: '#c8c6b8', noteDe: 'Tannin, mordant and medicine' }),
});

const MINERAL_BY_ID = Object.freeze(Object.fromEntries(Object.entries(GEOLOGY_MINERALS)));

// The cave catalogue is the vocabulary of the underground. A province chooses
// which kinds can occur; a tile then rolls one kind, a stability and a bounded
// chain of chambers. The chambers are the exploration content, not a second map.
export const GEOLOGY_CAVE_KINDS = Object.freeze([
    Object.freeze({ id: 'cave', labelDe: 'Cave', minDepthM: 4, maxDepthM: 70, chamberRange: [3, 6], hazard: 0.30, finds: ['groundwater', 'flint', 'ochre'], noteDe: 'An underground cavity: the surface carries less than it shows.' }),
    Object.freeze({ id: 'cavern', labelDe: 'Cavern hall', minDepthM: 12, maxDepthM: 120, chamberRange: [4, 7], hazard: 0.42, finds: ['gems', 'marble', 'groundwater'], noteDe: 'Wide limestone hall: impressive, but a foundation above it needs piles.' }),
    Object.freeze({ id: 'sinkhole', labelDe: 'Sinkhole', minDepthM: 2, maxDepthM: 40, chamberRange: [2, 4], hazard: 0.48, finds: ['clay', 'iron', 'groundwater'], noteDe: 'A sinkhole over a fissure: water vanishes, the ground sinks.' }),
    Object.freeze({ id: 'lava-tube', labelDe: 'Lava tube', minDepthM: 3, maxDepthM: 55, chamberRange: [3, 6], hazard: 0.38, finds: ['obsidian', 'basalt', 'sulfur'], noteDe: 'Solidified lava tube: dry, roomy, but a thin roof.' }),
    Object.freeze({ id: 'rockshelter', labelDe: 'Rock shelter', minDepthM: 1, maxDepthM: 18, chamberRange: [2, 3], hazard: 0.22, finds: ['flint', 'ochre', 'stone'], noteDe: 'Overhanging rock ledge: dry, flat and lived in since old times.' }),
    Object.freeze({ id: 'fissure', labelDe: 'Fissure', minDepthM: 6, maxDepthM: 90, chamberRange: [2, 4], hazard: 0.36, finds: ['quartz', 'iron', 'groundwater'], noteDe: 'A deep fissure: no walkable passage, but a serious warning for foundations.' }),
    Object.freeze({ id: 'crystal-grotto', labelDe: 'Crystal grotto', minDepthM: 20, maxDepthM: 140, chamberRange: [2, 5], hazard: 0.40, finds: ['gems', 'quartz', 'jade'], noteDe: 'A chamber lined with crystals: rare, beautiful and fragile.' }),
    Object.freeze({ id: 'ice-cave', labelDe: 'Ice cave', minDepthM: 2, maxDepthM: 45, chamberRange: [2, 5], hazard: 0.34, finds: ['groundwater', 'stone', 'flint'], noteDe: 'Chambers frozen all year; a cold trap in summer.' }),
    Object.freeze({ id: 'sea-cave', labelDe: 'Sea cave', minDepthM: 1, maxDepthM: 25, chamberRange: [2, 4], hazard: 0.32, finds: ['salt', 'shells', 'amber'], noteDe: 'A chamber carved by the sea; at high tide the entrance lies under water.' }),
    Object.freeze({ id: 'bat-cavern', labelDe: 'Bat hall', minDepthM: 8, maxDepthM: 80, chamberRange: [3, 6], hazard: 0.26, finds: ['phosphate', 'gypsum', 'groundwater'], noteDe: 'A warm hall of bats; guano and phosphate gather on the floor.' }),
    Object.freeze({ id: 'karst-spring', labelDe: 'Karst spring', minDepthM: 4, maxDepthM: 60, chamberRange: [2, 4], hazard: 0.28, finds: ['groundwater', 'limestone', 'shells'], noteDe: 'A cave stream in the limestone: clear water, but impassable in flood.' }),
    Object.freeze({ id: 'sulfur-vent', labelDe: 'Sulfur chamber', minDepthM: 10, maxDepthM: 100, chamberRange: [2, 4], hazard: 0.52, finds: ['sulfur', 'alum', 'ochre'], noteDe: 'Hot, sulphur-laden vapours: rich in minerals and poisonous.' }),
]);

const CAVE_KIND_BY_ID = Object.freeze(Object.fromEntries(GEOLOGY_CAVE_KINDS.map(entry => [entry.id, entry])));

// 1.4 long game: a mine is not the end of the chain. Raw rock and ore can be
// sold as before, or the player can invest in a smelter/saw and a workshop and
// turn the same finite output into strategic goods. These are not a second
// currency: they are bounded stocks that modify existing construction, farm,
// military and expedition systems, and they wear out every year.
export const GEOLOGY_GOODS = Object.freeze({
    ore: Object.freeze({ id: 'ore', labelDe: 'Raw ore', shortDe: 'ORE', noteDe: 'Unworked goods from a works; passed on through trade or the smelter.' }),
    metal: Object.freeze({ id: 'metal', labelDe: 'Metal', shortDe: 'METAL', noteDe: 'Smelted from ore; the base of tools, weapons and fine wares.' }),
    materials: Object.freeze({ id: 'materials', labelDe: 'Building materials', shortDe: 'MATERIALS', noteDe: 'Sawn stone, brick and timber; they lower the material cost of new buildings.' }),
    fuel: Object.freeze({ id: 'fuel', labelDe: 'Fuel', shortDe: 'FUEL', noteDe: 'Coal, peat and charcoal; without it the smelters run slower.' }),
    tools: Object.freeze({ id: 'tools', labelDe: 'Tools', shortDe: 'TOOLS', noteDe: 'They speed building work and raise field yields, but wear out each year.' }),
    arms: Object.freeze({ id: 'arms', labelDe: 'Weapons & armour', shortDe: 'EQUIPMENT', noteDe: 'They strengthen the garrison and expeditions while the store lasts.' }),
    luxury: Object.freeze({ id: 'luxury', labelDe: 'Luxury goods', shortDe: 'LUXURY', noteDe: 'Fine metals, amber, jade and crystals; for long-distance trade and court prestige.' }),
    knowledge: Object.freeze({ id: 'knowledge', labelDe: 'Knowledge', shortDe: 'KNOWLEDGE', noteDe: 'From caves and old places; it opens survey work and better trade terms.' }),
});

// Stage 2 is the first processing step, stage 3 the finished workshop step.
// A deposit keeps its identity: iron makes metal and tools, coal makes fuel,
// clay and stone make materials. The same finite reserve feeds every stage.
export const GEOLOGY_PROCESSING = Object.freeze({
    ore: Object.freeze({ stage2: 'metal', stage3: 'tools', fuelUse: 1, noteDe: 'Ore → metal → tools and weapons' }),
    gem: Object.freeze({ stage2: 'metal', stage3: 'luxury', fuelUse: 1, noteDe: 'Gemstone → fine ware → luxury and prestige' }),
    coal: Object.freeze({ stage2: 'fuel', stage3: 'fuel', fuelUse: 0, noteDe: 'Coal → fuel → dense coke' }),
    peat: Object.freeze({ stage2: 'fuel', stage3: 'fuel', fuelUse: 0, noteDe: 'Peat → fuel → dried goods' }),
    stone: Object.freeze({ stage2: 'materials', stage3: 'materials', fuelUse: 0, noteDe: 'Rubble → dressed stone → building materials' }),
    clay: Object.freeze({ stage2: 'materials', stage3: 'materials', fuelUse: 1, noteDe: 'Clay → brick → fine building materials' }),
    sand: Object.freeze({ stage2: 'materials', stage3: 'materials', fuelUse: 1, noteDe: 'Sand → glass and mortar → building materials' }),
    gravel: Object.freeze({ stage2: 'materials', stage3: 'materials', fuelUse: 0, noteDe: 'Gravel → roads and foundations → building materials' }),
    salt: Object.freeze({ stage2: 'materials', stage3: 'luxury', fuelUse: 1, noteDe: 'Salt → preservation → trade goods' }),
    water: Object.freeze({ stage2: null, stage3: null, fuelUse: 0, noteDe: 'Groundwater is not smelted' }),
});

// Recurring geological events. They use the same annual cadence as works and
// are also written into the existing hazard/event timeline, so a collapse is
// visible beside storms and outbreaks, not in a private geology feed.
export const GEOLOGY_EVENTS = Object.freeze([
    Object.freeze({
        id: 'earthquake', labelDe: 'Earthquake', tone: '#b98b72',
        noteDe: 'A shock shakes shafts, terraces and foundations.',
        repairDe: 'Assess the damage, secure the galleries and check the foundations.',
        preventionDe: 'A developed works, terraces and shoring lower the risk.',
        repairCost: Object.freeze({ stone: 16, wood: 10, gold: 12 }),
    }),
    Object.freeze({
        id: 'subsidence', labelDe: 'Subsidence', tone: '#a8906a',
        noteDe: 'The ground gives way; buildings lean and roads break.',
        repairDe: 'Underpin the foundation and fill the cavity.',
        preventionDe: 'Drainage and backfilled old galleries keep the ground sound.',
        repairCost: Object.freeze({ stone: 20, wood: 8, gold: 10 }),
    }),
    Object.freeze({
        id: 'landslide', labelDe: 'Landslide', tone: '#9c7f5a',
        noteDe: 'A slope slips, buries roads and tears the topsoil with it.',
        repairDe: 'Clear the slide, restore the road and secure the slope.',
        preventionDe: 'Terraces, hedges and cover hold the slope.',
        repairCost: Object.freeze({ wood: 12, stone: 12, gold: 8 }),
    }),
    Object.freeze({
        id: 'groundwater', labelDe: 'Groundwater change', tone: '#6d8fa0',
        noteDe: 'The water table rises or falls; wells, fields and galleries change with it.',
        repairDe: 'Capture the water, renew the drainage and adapt the fields.',
        preventionDe: 'Drainage and careful water control prevent damage.',
        repairCost: Object.freeze({ wood: 10, stone: 8, gold: 6 }),
    }),
    Object.freeze({
        id: 'collapse', labelDe: 'Mine collapse', tone: '#9a7d72',
        noteDe: 'An unmaintained shaft collapses; the output ends.',
        repairDe: 'Restore the buried works and compensate the family.',
        preventionDe: 'Maintenance and expansion prevent the collapse.',
        repairCost: Object.freeze({ wood: 10, food: 8, gold: 10 }),
    }),
]);

const GEOLOGY_EVENT_BY_ID = Object.freeze(Object.fromEntries(GEOLOGY_EVENTS.map(entry => [entry.id, entry])));

// Underground finds are authored, not random flavour. Each one feeds a real
// stock or opens a decision, so a cave remains a long-term destination after
// its last chamber is mapped.
export const GEOLOGY_DEEP_FINDS = Object.freeze([
    Object.freeze({ id: 'ancient-forge', labelDe: 'Old smithy', knowledge: 3, prestige: 2, good: 'tools', amount: 6, noteDe: 'A sealed hearth with slag and tools: old craft, usable again.' }),
    Object.freeze({ id: 'drowned-library', labelDe: 'Sunken library', knowledge: 4, prestige: 2, good: 'knowledge', amount: 4, noteDe: 'Clay tablets and maps in a water-filled chamber; the court can learn from them.' }),
    Object.freeze({ id: 'old-mine', labelDe: 'Old mine', knowledge: 2, prestige: 1, good: 'ore', amount: 12, noteDe: 'A forgotten adit with galleries still standing and a little ore left.' }),
    Object.freeze({ id: 'ritual-grotto', labelDe: 'Ritual grotto', knowledge: 2, prestige: 3, good: 'luxury', amount: 3, noteDe: 'Marks on the walls and a sealed shrine: a matter for diplomacy.' }),
    Object.freeze({ id: 'fossil-gallery', labelDe: 'Fossil gallery', knowledge: 3, prestige: 1, good: 'knowledge', amount: 2, noteDe: 'A whole wall of sea fossils; the scholars can date the layers.' }),
    Object.freeze({ id: 'crystal-seam', labelDe: 'Crystal vein', knowledge: 1, prestige: 2, good: 'luxury', amount: 5, noteDe: 'Clear vugs in a dry chamber; prized at court and in long-distance trade.' }),
    Object.freeze({ id: 'underground-spring', labelDe: 'Underground spring', knowledge: 2, prestige: 1, good: 'materials', amount: 8, noteDe: 'A clear stream in the depths; water for the settlement and a cause for dispute.' }),
    Object.freeze({ id: 'sealed-vault', labelDe: 'Sealed crypt', knowledge: 4, prestige: 4, good: 'luxury', amount: 2, noteDe: 'A sealed room with old gifts; opening it is a royal decision.' }),
]);

const DEEP_FIND_BY_ID = Object.freeze(Object.fromEntries(GEOLOGY_DEEP_FINDS.map(entry => [entry.id, entry])));

// Quests are the bridge from a found thing to the rest of the realm. They are
// resolved by a real choice in the deck, not by a passive counter.
export const GEOLOGY_QUESTS = Object.freeze([
    Object.freeze({
        id: 'archive', labelDe: 'The memory beneath the earth',
        descriptionDe: 'Two underground finds lie in the ledger. The court, the guilds and the neighbours want to see them.',
        target: 2, targetKind: 'discoveries',
        choices: Object.freeze([
            Object.freeze({ id: 'court', labelDe: 'SURRENDER TO THE COURT', noteDe: 'Legitimacy and clergy gain; the guilds stay outside.' }),
            Object.freeze({ id: 'guilds', labelDe: 'SURRENDER TO THE GUILDS', noteDe: 'Gold and guild trust; the court loses some say.' }),
            Object.freeze({ id: 'envoys', labelDe: 'SHOW TO THE NEIGHBOURS', noteDe: 'A matter for diplomacy; the bond with the first neighbour grows.' }),
        ]),
    }),
    Object.freeze({
        id: 'masterworks', labelDe: 'Masterworks from our own soil',
        descriptionDe: 'Three works must be raised into the workshop chain.',
        target: 3, targetKind: 'workshops',
        choices: Object.freeze([
            Object.freeze({ id: 'crown', labelDe: 'WORK FOR THE CROWN', noteDe: 'Prestige and tools for the court.' }),
            Object.freeze({ id: 'guilds', labelDe: 'RELEASE TO THE GUILDS', noteDe: 'Gold and guild trust; the court receives less.' }),
            Object.freeze({ id: 'army', labelDe: 'EQUIP THE GARRISON', noteDe: 'Weapons and armour for the standing army.' }),
        ]),
    }),
    Object.freeze({
        id: 'tradeWeb', labelDe: 'Roads that remain',
        descriptionDe: 'Two running long-distance contracts make the region less dependent on single deposits.',
        target: 2, targetKind: 'contracts',
        choices: Object.freeze([
            Object.freeze({ id: 'renew', labelDe: 'EXTEND THE CONTRACTS', noteDe: 'Gold and a price factor for new contracts.' }),
            Object.freeze({ id: 'fortify', labelDe: 'SECURE THE ROADS', noteDe: 'Building materials for expansion and a cushion of safety.' }),
            Object.freeze({ id: 'envoys', labelDe: 'SEND ENVOYS', noteDe: 'A diplomatic bond and knowledge.' }),
        ]),
    }),
]);

const QUEST_BY_ID = Object.freeze(Object.fromEntries(GEOLOGY_QUESTS.map(entry => [entry.id, entry])));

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

export function geologyFormationById(id) {
    return FORMATION_BY_ID[id] || null;
}

export function geologyFossilById(id) {
    return FOSSIL_BY_ID[id] || null;
}

export function geologyCaveKindById(id) {
    return CAVE_KIND_BY_ID[id] || null;
}

export function geologyGoodById(id) {
    return GEOLOGY_GOODS[id] || null;
}

export function geologyProcessingFor(kind) {
    const mineral = GEOLOGY_MINERALS[kind];
    return GEOLOGY_PROCESSING[mineral ? mineral.kind : kind] || GEOLOGY_PROCESSING.stone;
}

export function geologyEventById(id) {
    return GEOLOGY_EVENT_BY_ID[id] || GEOLOGY_EVENTS[0];
}

export function geologyDeepFindById(id) {
    return DEEP_FIND_BY_ID[id] || null;
}

export function geologyQuestById(id) {
    return QUEST_BY_ID[id] || null;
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

    if (climate === 'volcanic') return patch < 0.72 ? REGION_BY_ID['volcanic-belt'] : REGION_BY_ID['basalt-plateau'];
    if (climate === 'arid' && moisture < 0.36) return patch < 0.62 ? REGION_BY_ID['arid-badlands'] : REGION_BY_ID['salt-flats'];
    if (climate === 'coastal' && elevation < 0.08 && moisture < 0.58) {
        return patch < 0.70 ? REGION_BY_ID['coastal-dunes'] : REGION_BY_ID['fjord-coast'];
    }
    if (climate === 'tundra' || climate === 'snow') {
        return patch < 0.58 ? REGION_BY_ID['tundra-shield'] : REGION_BY_ID['glacial-till'];
    }
    if (climate === 'swamp') {
        if (patch < 0.50) return REGION_BY_ID['marsh-basin'];
        if (patch < 0.78) return REGION_BY_ID['river-delta'];
        return REGION_BY_ID['river-plain'];
    }
    if (climate === 'mountain') {
        if (elevation > 0.44) {
            if (patch < 0.36) return REGION_BY_ID['limestone-karst'];
            if (patch < 0.64) return REGION_BY_ID['granite-highland'];
            if (patch < 0.84) return REGION_BY_ID['ore-mountains'];
            return REGION_BY_ID['sandstone-upland'];
        }
        return patch < 0.46 ? REGION_BY_ID['glacial-till'] : REGION_BY_ID['limestone-karst'];
    }
    if (elevation < 0.045 && moisture > 0.56) return REGION_BY_ID['marsh-basin'];
    if (elevation < 0.10 && moisture > 0.44) {
        if (patch < 0.48) return REGION_BY_ID['river-plain'];
        if (patch < 0.76) return REGION_BY_ID['clay-basin'];
        return REGION_BY_ID['river-delta'];
    }
    if (elevation > 0.42) {
        if (patch < 0.36) return REGION_BY_ID['limestone-karst'];
        if (patch < 0.62) return REGION_BY_ID['ore-mountains'];
        if (patch < 0.82) return REGION_BY_ID['sandstone-upland'];
        return REGION_BY_ID['granite-highland'];
    }
    if (moisture > 0.70) return patch < 0.58 ? REGION_BY_ID['marsh-basin'] : REGION_BY_ID['clay-basin'];
    if (moisture < 0.30 && Number(context.temperature) > 0.60) return REGION_BY_ID['arid-badlands'];
    if (patch < 0.34) return REGION_BY_ID['loess-plateau'];
    if (patch < 0.56) return REGION_BY_ID['glacial-till'];
    if (patch < 0.78) return REGION_BY_ID['coal-measures'];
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

// The layers below the plough. Three or four formations are stacked from the
// province's own pool; each carries a real age, thickness, aquifer flag and a
// fossil where the rock allows one. The total depth stays bounded.
export function geologyStrataFor(context = {}, region = null) {
    const province = region || geologyRegionFor(context);
    const x = Math.floor(number(context.x));
    const y = Math.floor(number(context.y));
    const seed = Math.max(1, Math.floor(number(context.seed, 1)));
    const pool = (province.formations || []).map(geologyFormationById).filter(Boolean);
    const formations = pool.length ? pool : [GEOLOGY_FORMATIONS[0]];
    const patchX = Math.floor(x / 11);
    const patchY = Math.floor(y / 11);
    const start = Math.floor(unit(seed, patchX, patchY, 91) * formations.length);
    const layerCount = Math.min(4, Math.max(2, formations.length));
    const layers = [];
    let top = round(0.20 + unit(seed, x, y, 92) * 0.32, 2);
    for (let index = 0; index < layerCount; index++) {
        const formation = formations[(start + index) % formations.length];
        const spread = Math.max(0, formation.thicknessM[1] - formation.thicknessM[0]);
        const thickness = Math.max(1, Math.round(formation.thicknessM[0]
            + unit(seed, x, y, 100 + index) * spread));
        const bottom = round(top + thickness, 2);
        const fossilRoll = unit(seed, x, y, 120 + index);
        const candidates = GEOLOGY_FOSSILS.filter(fossil => fossil.formations.includes(formation.id));
        const fossil = candidates.length && fossilRoll < Math.min(0.9, formation.fossilChance * 2.2)
            ? candidates[Math.floor(unit(seed, x, y, 130 + index) * candidates.length) % candidates.length]
            : null;
        layers.push({
            index,
            formationId: formation.id,
            labelDe: formation.labelDe,
            age: formation.age,
            lithology: formation.lithology,
            colour: formation.colour,
            hardness: formation.hardness,
            topM: top,
            bottomM: bottom,
            thicknessM: thickness,
            aquifer: Boolean(formation.aquifer),
            fossil: fossil ? { id: fossil.id, labelDe: fossil.labelDe, kind: fossil.kind, noteDe: fossil.noteDe } : null,
            noteDe: formation.noteDe,
        });
        top = bottom;
    }
    const aquiferLayer = layers.find(layer => layer.aquifer) || null;
    const fossilLayers = layers.filter(layer => layer.fossil);
    return {
        layers,
        formationCount: layers.length,
        totalDepthM: layers.length ? layers[layers.length - 1].bottomM : 0,
        bedrock: layers.length ? layers[layers.length - 1].labelDe : 'unknown',
        bedrockDepthM: layers.length ? layers[layers.length - 1].topM : 0,
        aquifer: Boolean(aquiferLayer),
        aquiferDepthM: aquiferLayer ? aquiferLayer.topM : 0,
        fossils: fossilLayers.map(layer => layer.fossil),
    };
}

function treatmentAge(treatments, id, year) {
    const entry = treatments?.[id];
    if (!entry) return null;
    const applied = Math.floor(number(entry.year, 0));
    if (applied <= 0) return null;
    const age = Math.max(0, Math.floor(number(year, applied)) - applied);
    const strength = age <= 1 ? 1 : age <= 3 ? 0.72 : age <= 5 ? 0.42 : age <= 8 ? 0.16 : 0;
    if (strength <= 0) return null;
    return { age, strength, applications: clamp(Math.floor(number(entry.applications, 1)), 1, 9) };
}

// Soil chemistry is the bridge between "a named soil" and "a decision the
// player can take". pH, nitrogen, phosphorus, potassium, humus, salinity and
// compaction are all derived; only the treatment record is persistent.
export function geologyChemistryFor(context = {}, soil = GEOLOGY_SOIL_TYPES[0], region = null, flood = null, erosion = null, composition = null, treatments = null) {
    const province = region || GEOLOGY_REGION_FALLBACK;
    const year = Math.max(1, Math.floor(number(context.year, 1)));
    const organic = clamp01(composition?.organic ?? soil.composition?.organic ?? 0);
    const clay = clamp01(composition?.clay ?? soil.composition?.clay ?? 0);
    const chalk = clamp01(composition?.chalk ?? soil.composition?.chalk ?? 0);
    const silt = clamp01(composition?.silt ?? soil.composition?.silt ?? 0);
    const lime = treatmentAge(treatments, 'lime', year);
    const marl = treatmentAge(treatments, 'marl', year);
    const compost = treatmentAge(treatments, 'compost', year);
    const gypsum = treatmentAge(treatments, 'gypsum', year);
    const greenManure = treatmentAge(treatments, 'greenManure', year);
    const limeEffect = lime ? lime.strength * Math.min(1.6, 0.7 + lime.applications * 0.18) : 0;
    const marlEffect = marl ? marl.strength * Math.min(1.0, 0.45 + marl.applications * 0.12) : 0;
    const compostEffect = compost ? compost.strength * Math.min(1.5, 0.6 + compost.applications * 0.15) : 0;
    const gypsumEffect = gypsum ? gypsum.strength : 0;
    const greenEffect = greenManure ? greenManure.strength : 0;
    const ph = round(clamp(number(soil.ph, 6.5) + number(province.phDelta, 0)
        + limeEffect * 1.35 + marlEffect * 0.65 + compostEffect * 0.12
        - gypsumEffect * 0.42 - greenEffect * 0.08
        - (flood?.floodplain ? 0.05 : 0), 3.2, 9.2), 2);
    const nitrogen = round(clamp(38 + organic * 55 + compostEffect * 22 + greenEffect * 16
        + (flood?.floodplain ? 6 : 0) - number(soil.salinity, 0) * 0.18
        - number(erosion?.risk, 0) * 12, 0, 100), 1);
    const phosphorus = round(clamp(34 + chalk * 26 + compostEffect * 10 + marlEffect * 8
        + number(soil.fertility, 0.5) * 18 - number(erosion?.risk, 0) * 8, 0, 100), 1);
    const potassium = round(clamp(36 + clay * 38 + silt * 20 + compostEffect * 8
        - number(erosion?.risk, 0) * 6, 0, 100), 1);
    const humusPct = round(clamp(1.2 + organic * 5.6 + compostEffect * 1.6 + greenEffect * 0.9
        - number(erosion?.risk, 0) * 1.1, 0.3, 9), 1);
    const salinity = round(clamp(number(soil.salinity, 0) + number(province.salinity, 0) * 30
        + (flood?.floodplain ? 3 : 0) - gypsumEffect * 16 - (context.drainage ? 14 : 0), 0, 100), 0);
    const compaction = round(clamp(44 + (1 - number(soil.drainage, 0.5)) * 22 + clay * 14
        - compostEffect * 8 - greenEffect * 5 - (context.terrace ? 4 : 0)
        - (context.drainage ? 8 : 0), 0, 100), 0);
    const phPenalty = Math.abs(ph - 6.6) * (ph < 5.2 || ph > 8.0 ? 4.4 : 2.6);
    const index = round(clamp(50
        + (nitrogen - 40) * 0.35
        + (phosphorus - 40) * 0.25
        + (potassium - 40) * 0.25
        + (humusPct - 1.5) * 5
        - phPenalty
        - salinity * 0.20
        - Math.max(0, compaction - 55) * 0.12, 0, 100), 1);
    const phLabel = ph < 5.0 ? 'strongly acid' : ph < 5.8 ? 'acid' : ph < 6.8 ? 'optimal'
        : ph < 7.6 ? 'neutral' : ph < 8.3 ? 'alkaline' : 'strongly alkaline';
    const limiting = salinity > 34 ? 'Salt' : ph < 5.2 ? 'Acid'
        : compaction > 70 ? 'Compaction' : nitrogen < 30 ? 'Nitrogen'
            : humusPct < 0.9 ? 'Humus' : 'none';
    const noteDe = limiting === 'Salt'
        ? 'Salt crust checks germination: gypsum, drainage and leaching are needed.'
        : limiting === 'Acid'
            ? 'Acid soil: lime raises the pH and unlocks the nutrients.'
            : limiting === 'Compaction'
                ? 'Compacted subsoil: compost, green manure and drainage loosen it.'
                : limiting === 'Nitrogen'
                    ? 'Low in nitrogen: compost and green manure carry the next harvest.'
                    : limiting === 'Humus'
                        ? 'Little humus: the soil holds hardly any water or nutrients.'
                        : 'Soil chemistry is in good order; crop rotation keeps it there.';
    return {
        ph,
        phLabel,
        nitrogen,
        phosphorus,
        potassium,
        humusPct,
        salinity,
        compaction,
        fertilityIndex: index,
        limeNeed: round(clamp((6.6 - ph) * 120, 0, 400), 0),
        limiting,
        noteDe,
        treatments: {
            lime: Boolean(lime), marl: Boolean(marl), compost: Boolean(compost),
            gypsum: Boolean(gypsum), greenManure: Boolean(greenManure),
        },
    };
}

const GEOLOGY_REGION_FALLBACK = GEOLOGY_REGIONS[0];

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
            ? 'The ground holds firm; vegetation and relief slow the loss.'
            : level === 'slight'
                ? 'Light loss at edges and slopes; hedges and terraces help.'
                : level === 'moderate'
                    ? 'Measurable soil loss: loose uphill, mud downhill.'
                    : 'Heavy loss: without terraces, hedges or cover the field loses its topsoil.',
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
            ? 'Flood plain: fertile alluvial soil, but spring floods can take the seed.'
            : 'No flood plain; only rare flash floods reach this height.',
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
// and only a small fraction of its tiles opens into the cavity. The chamber
// chain is generated once from the tile hash and is the whole exploration unit.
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
    const kindId = kinds[Math.floor(unit(seed, x, y, 63) * kinds.length) % kinds.length];
    const kind = CAVE_KIND_BY_ID[kindId] || GEOLOGY_CAVE_KINDS[0];
    const stability = round(0.34 + unit(seed, x, y, 64) * 0.62, 2);
    const chamberMin = Math.max(2, kind.chamberRange[0]);
    const chamberMax = Math.max(chamberMin, kind.chamberRange[1]);
    const chamberCount = chamberMin + Math.floor(unit(seed, x, y, 67) * (chamberMax - chamberMin + 1));
    const chamberLabels = ['Entrance hall', 'Passage', 'Chamber', 'Shaft', 'Dome', 'Water place', 'Narrow cleft'];
    let lengthM = 0;
    const chambers = [];
    for (let index = 0; index < chamberCount; index++) {
        const segment = 8 + Math.round(unit(seed, x, y, 140 + index) * 46);
        lengthM += segment;
        const findId = kind.finds[Math.floor(unit(seed, x, y, 160 + index) * kind.finds.length) % kind.finds.length];
        chambers.push({
            index,
            labelDe: chamberLabels[index] || 'Chamber ' + (index + 1),
            depthM: Math.round(kind.minDepthM + unit(seed, x, y, 170 + index)
                * Math.max(1, kind.maxDepthM - kind.minDepthM)),
            lengthM: segment,
            hazard: round(clamp(kind.hazard + unit(seed, x, y, 180 + index) * 0.18, 0.05, 0.95), 2),
            find: MINERAL_BY_ID[findId] ? findId : null,
            findLabelDe: MINERAL_BY_ID[findId]?.labelDe || 'no find',
            mapped: false,
        });
    }
    const depthM = chambers.length ? Math.max(...chambers.map(chamber => chamber.depthM)) : kind.minDepthM;
    return {
        id: 'cave-' + x + '-' + y,
        kind: kind.id,
        labelDe: kind.labelDe,
        lengthM,
        depthM,
        stability,
        hazard: round(1 - stability, 2),
        chamberCount,
        chambers,
        kindNoteDe: kind.noteDe,
        noteDe: kind.id === 'lava-tube'
            ? 'Solidified lava tube: dry, roomy, but a thin roof.'
            : kind.id === 'cavern'
                ? 'Wide limestone hall: impressive, but a foundation above it needs piles.'
                : kind.id === 'sinkhole'
                    ? 'A sinkhole over a fissure: water vanishes, the ground subsides.'
                    : kind.id === 'fissure'
                        ? 'A deep fissure: no walkable passage, but a serious warning for foundations.'
                        : kind.noteDe,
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
            kind: deposit.vein ? 'vein' : deposit.kind === 'peat' ? 'peat' : deposit.kind === 'coal' ? 'coal' : 'quarry',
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
    // A farm asks for the agricultural half of this profile every farm-day.
    // `lean` skips the survey-only layers (strata, deposit, cave and the
    // construction requirements) so the daily cache stays cheap; the values it
    // does return are computed by the same formulas as the full profile.
    const lean = Boolean(context.lean);
    const deposit = lean ? null : geologyDepositFor(baseContext, region);
    const cave = lean ? null : geologyCaveFor(baseContext, region);
    const strata = lean
        ? { layers: [], formationCount: 0, totalDepthM: 0, bedrock: '', bedrockDepthM: 0, aquifer: false, aquiferDepthM: 0, fossils: [] }
        : geologyStrataFor(baseContext, region);
    const chemistry = geologyChemistryFor(baseContext, soil, region, flood, erosion, composition, context.treatments);
    const rawFertility = geologyRawFertility(baseContext);
    const siltBonus = flood.siltBonus;
    const chemistryBonus = (chemistry.fertilityIndex - 50) * 0.18;
    const maxFertility = clamp(Math.round(
        rawFertility
        * soil.fertility
        * area.patchFertility
        * (1 - erosion.risk * 0.30)
        * (flood.floodplain ? 1.06 : 1)
        + siltBonus * 2.0
        + chemistryBonus
    ), 8, 100);
    const growthFactor = clamp(0.90
        + (maxFertility - 50) * 0.0024
        + (context.terrace ? 0.08 : 0)
        - erosion.risk * 0.12
        - flood.risk * 0.05
        + (chemistry.fertilityIndex - 50) * 0.0012
        - chemistry.salinity * 0.0008
        - chemistry.compaction * 0.0005, 0.75, 1.18);
    const depletionFactor = clamp(1.20 - soil.fertility * 0.35 + erosion.risk * 0.16
        - Math.max(0, chemistry.humusPct - 2) * 0.012, 0.72, 1.42);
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
        ? 'Deep foundation on piles'
        : foundation === 'broad-footing'
            ? 'Broad foundation slab'
            : 'Shallow strip foundation';
    const requirements = new Set([1, 2, 3, 4, 9, 10]);
    if (flood.floodplain || flood.risk >= 0.15) requirements.add(5);
    if (deposit) requirements.add(6);
    if (deposit?.vein) requirements.add(7);
    if (cave) requirements.add(8);
    const topFormation = strata.layers[0] || null;
    return {
        version: GEOLOGY_VERSION,
        x: tx,
        y: ty,
        seed,
        climate,
        slope: round(clamp01(context.slope), 2),
        region: {
            id: region.id, labelDe: region.labelDe, label: region.label, colour: region.colour,
            noteDe: region.noteDe, specialtyDe: region.specialtyDe || '', formationCount: (region.formations || []).length,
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
        chemistry,
        formation: topFormation ? {
            id: topFormation.formationId, labelDe: topFormation.labelDe, age: topFormation.age,
            lithology: topFormation.lithology, colour: topFormation.colour,
        } : null,
        strata: {
            totalDepthM: strata.totalDepthM,
            bedrock: strata.bedrock,
            bedrockDepthM: strata.bedrockDepthM,
            aquifer: strata.aquifer,
            aquiferDepthM: strata.aquiferDepthM,
            layers: strata.layers,
            fossils: strata.fossils,
        },
        fossils: strata.fossils,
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
        aquifer: Boolean(deposit?.mineral?.kind === 'water') || strata.aquifer || soil.drainage >= 0.8 || region.flood >= 0.6,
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
            chemistryIndex: chemistry.fertilityIndex,
            noteDe: chemistry.fertilityIndex < 40
                ? chemistry.noteDe
                : soil.fertility >= 0.8
                    ? 'Deep soil with good yield potential.'
                    : soil.fertility <= 0.3
                        ? 'Thin or wet soil; only fertile with manure and drainage.'
                        : 'Middling farmland; crop rotation and soil care keep the yield.',
        },
        construction: {
            bearing: round(bearing, 2),
            workFactor: round(workFactor, 2),
            foundation,
            foundationLabelDe,
            caveRisk: cave ? round(cave.hazard, 2) : 0,
            floodRisk: flood.risk,
            formation: topFormation?.labelDe || '',
            noteDe: foundation === 'deep-piles'
                ? 'Soft or hollow ground: piles and more building time are needed.'
                : foundation === 'broad-footing'
                    ? 'Moderately load-bearing: a wide slab spreads the load.'
                    : 'Load-bearing ground; a shallow foundation is enough.',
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
    mapCost: Object.freeze({ gold: 4 }),
    mineCost: Object.freeze({ gold: 2 }),
    terraceCost: Object.freeze({ stone: 12, gold: 4 }),
    drainageCost: Object.freeze({ wood: 8, stone: 6 }),
    workCost: Object.freeze({
        mine: Object.freeze({ gold: 18, wood: 12 }),
        quarry: Object.freeze({ gold: 12, wood: 8 }),
    }),
    workUpgradeCost: Object.freeze({ gold: 24, stone: 10, wood: 8 }),
    treatmentCosts: Object.freeze({
        lime: Object.freeze({ stone: 10, gold: 3 }),
        compost: Object.freeze({ food: 12, gold: 2 }),
        marl: Object.freeze({ stone: 6, gold: 2 }),
        gypsum: Object.freeze({ gold: 6 }),
        greenManure: Object.freeze({ food: 8, gold: 3 }),
    }),
    caveCost: Object.freeze({ food: 12, gold: 8, wood: 4 }),
    smelterCost: Object.freeze({ stone: 24, wood: 16, gold: 12 }),
    workshopCost: Object.freeze({ stone: 20, wood: 20, gold: 18 }),
    deepCaveCost: Object.freeze({ food: 16, gold: 12, wood: 6 }),
    tradeBrokerCost: Object.freeze({ gold: 8 }),
    securityCost: Object.freeze({ stone: 10, wood: 6 }),
    contractLimit: 4,
    contractYears: 10,
    maxCaveDepth: 12,
    industryStockLimit: 1200,
    repairShare: 0.5,
    terraceLifeYears: 70,
    drainageLifeYears: 55,
    maxWorksLevel: 3,
    maxChambers: 7,
    treatmentYears: 8,
});
