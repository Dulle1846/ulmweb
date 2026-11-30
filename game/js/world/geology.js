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
// the actual fractions are what the survey, the field and the builder read. pH
// and salinity are the two chemistry anchors every treatment works against.
export const GEOLOGY_SOIL_TYPES = Object.freeze([
    Object.freeze({
        id: 'loam', label: 'Loam', labelDe: 'Lehm', colour: '#8a7448',
        fertility: 0.86, drainage: 0.55, bearing: 0.62, erodibility: 0.38, work: 0.92, ph: 6.6, salinity: 2,
        composition: Object.freeze({ clay: 0.22, sand: 0.34, gravel: 0.10, rock: 0.04, silt: 0.30, organic: 0, chalk: 0 }),
        noteDe: 'Ausgewogener Lehm: gute Krume, brauchbare Drainage und solide Gründung.',
    }),
    Object.freeze({
        id: 'clay', label: 'Clay', labelDe: 'Ton', colour: '#7d6b52',
        fertility: 0.62, drainage: 0.18, bearing: 0.48, erodibility: 0.30, work: 1.20, ph: 6.1, salinity: 4,
        composition: Object.freeze({ clay: 0.58, sand: 0.10, gravel: 0.05, rock: 0.03, silt: 0.24, organic: 0, chalk: 0 }),
        noteDe: 'Schwerer, quellender Ton: wasserstauend, fruchtbar nach Entwässerung, teure Gründung.',
    }),
    Object.freeze({
        id: 'sand', label: 'Sand', labelDe: 'Sand', colour: '#c6b487',
        fertility: 0.42, drainage: 0.92, bearing: 0.55, erodibility: 0.72, work: 0.76, ph: 5.7, salinity: 6,
        composition: Object.freeze({ clay: 0.05, sand: 0.74, gravel: 0.08, rock: 0.01, silt: 0.12, organic: 0, chalk: 0 }),
        noteDe: 'Durchlässiger Sand: trocken, nährstoffarm und windverweht, aber leicht zu bearbeiten.',
    }),
    Object.freeze({
        id: 'gravel', label: 'Gravel', labelDe: 'Kies', colour: '#9d9888',
        fertility: 0.22, drainage: 1.00, bearing: 0.82, erodibility: 0.55, work: 0.95, ph: 6.8, salinity: 5,
        composition: Object.freeze({ clay: 0.04, sand: 0.22, gravel: 0.58, rock: 0.10, silt: 0.06, organic: 0, chalk: 0 }),
        noteDe: 'Kiesiger Untergrund: tragfähig und wasserführend, aber kaum Ackerland.',
    }),
    Object.freeze({
        id: 'rock', label: 'Rock', labelDe: 'Fels', colour: '#7c7d78',
        fertility: 0.08, drainage: 0.95, bearing: 1.00, erodibility: 0.15, work: 1.48, ph: 6.9, salinity: 3,
        composition: Object.freeze({ clay: 0.01, sand: 0.05, gravel: 0.14, rock: 0.78, silt: 0.02, organic: 0, chalk: 0 }),
        noteDe: 'Anstehender Fels: höchste Tragfähigkeit, langsame Bauarbeiten, kein tiefer Boden.',
    }),
    Object.freeze({
        id: 'silt', label: 'Silt', labelDe: 'Schluff', colour: '#b3a07a',
        fertility: 0.94, drainage: 0.48, bearing: 0.45, erodibility: 0.58, work: 0.86, ph: 6.8, salinity: 3,
        composition: Object.freeze({ clay: 0.18, sand: 0.20, gravel: 0.06, rock: 0.02, silt: 0.54, organic: 0, chalk: 0 }),
        noteDe: 'Auenlehm und Schluff: der beste Ackerboden des Reiches, aber weich und hochwasserbereit.',
    }),
    Object.freeze({
        id: 'peat', label: 'Peat', labelDe: 'Torf', colour: '#4f4a38',
        fertility: 0.35, drainage: 0.10, bearing: 0.16, erodibility: 0.20, work: 1.34, ph: 4.3, salinity: 2,
        composition: Object.freeze({ clay: 0.10, sand: 0.08, gravel: 0.04, rock: 0, silt: 0.16, organic: 0.62, chalk: 0 }),
        noteDe: 'Tiefer Torf: sehr nass, gering tragfähig, als Brennstoff und Moorboden wertvoll.',
    }),
    Object.freeze({
        id: 'chalk', label: 'Chalk', labelDe: 'Kalk', colour: '#c9c4ae',
        fertility: 0.55, drainage: 0.86, bearing: 0.88, erodibility: 0.30, work: 1.08, ph: 7.9, salinity: 4,
        composition: Object.freeze({ clay: 0.10, sand: 0.10, gravel: 0.08, rock: 0.12, silt: 0.12, organic: 0, chalk: 0.48 }),
        noteDe: 'Kalkiger Karstboden: trocken, hart, oft von Höhlen unterzogen; guter Baugrund über der Kluft.',
    }),
    Object.freeze({
        id: 'sandy-loam', label: 'Sandy loam', labelDe: 'Sandiger Lehm', colour: '#a89466',
        fertility: 0.66, drainage: 0.78, bearing: 0.60, erodibility: 0.60, work: 0.80, ph: 6.3, salinity: 4,
        composition: Object.freeze({ clay: 0.14, sand: 0.55, gravel: 0.08, rock: 0.02, silt: 0.21, organic: 0, chalk: 0 }),
        noteDe: 'Leichter, warmer Sandlehm: früh zu bestellen, aber nährstoffarm und windempfindlich.',
    }),
    Object.freeze({
        id: 'silty-clay', label: 'Silty clay', labelDe: 'Schluffton', colour: '#8f7f61',
        fertility: 0.78, drainage: 0.28, bearing: 0.40, erodibility: 0.42, work: 1.12, ph: 6.5, salinity: 5,
        composition: Object.freeze({ clay: 0.36, sand: 0.08, gravel: 0.03, rock: 0.01, silt: 0.52, organic: 0, chalk: 0 }),
        noteDe: 'Schwerer Schluffton: sehr nährstoffhaltig, staunass und nur mit Drainage gut zu bestellen.',
    }),
    Object.freeze({
        id: 'rendzina', label: 'Rendzina', labelDe: 'Rendzina', colour: '#a99f83',
        fertility: 0.64, drainage: 0.72, bearing: 0.80, erodibility: 0.34, work: 1.02, ph: 7.4, salinity: 3,
        composition: Object.freeze({ clay: 0.16, sand: 0.14, gravel: 0.08, rock: 0.10, silt: 0.22, organic: 0, chalk: 0.30 }),
        noteDe: 'Flachgründiger Kalkboden über Fels: mager, aber warm, gut drainiert und tragfähig.',
    }),
    Object.freeze({
        id: 'podzol', label: 'Podzol', labelDe: 'Podsol', colour: '#7f6f55',
        fertility: 0.38, drainage: 0.74, bearing: 0.52, erodibility: 0.46, work: 0.94, ph: 4.8, salinity: 3,
        composition: Object.freeze({ clay: 0.08, sand: 0.48, gravel: 0.10, rock: 0.03, silt: 0.19, organic: 0.12, chalk: 0 }),
        noteDe: 'Ausgebleichter Waldboden: sauer, mager, aber leicht und nach Kalkung brauchbar.',
    }),
    Object.freeze({
        id: 'chernozem', label: 'Chernozem', labelDe: 'Tschernosem', colour: '#5f5137',
        fertility: 0.98, drainage: 0.58, bearing: 0.66, erodibility: 0.26, work: 0.88, ph: 6.9, salinity: 2,
        composition: Object.freeze({ clay: 0.24, sand: 0.14, gravel: 0.03, rock: 0.01, silt: 0.40, organic: 0.18, chalk: 0 }),
        noteDe: 'Tiefe Schwarzerde: der wertvollste Ackerboden, humusreich und sehr ertragssicher.',
    }),
    Object.freeze({
        id: 'saline', label: 'Saline soil', labelDe: 'Salzboden', colour: '#b8ae94',
        fertility: 0.24, drainage: 0.60, bearing: 0.58, erodibility: 0.62, work: 1.06, ph: 8.1, salinity: 55,
        composition: Object.freeze({ clay: 0.20, sand: 0.28, gravel: 0.05, rock: 0.02, silt: 0.17, organic: 0.02, chalk: 0.10 }),
        noteDe: 'Versalzener Boden: weiße Krusten, geringe Keimung; Gips, Drainage und Auswaschung helfen.',
    }),
    Object.freeze({
        id: 'laterite', label: 'Laterite', labelDe: 'Laterit', colour: '#a55f3d',
        fertility: 0.30, drainage: 0.66, bearing: 0.70, erodibility: 0.50, work: 1.14, ph: 5.2, salinity: 6,
        composition: Object.freeze({ clay: 0.38, sand: 0.20, gravel: 0.14, rock: 0.08, silt: 0.14, organic: 0.06, chalk: 0 }),
        noteDe: 'Eisenreicher Tropenboden: ziegelrot, sauer und nach Rodung schnell verkrustet.',
    }),
    Object.freeze({
        id: 'volcanic-ash', label: 'Volcanic ash', labelDe: 'Vulkanasche', colour: '#6f6862',
        fertility: 0.74, drainage: 0.64, bearing: 0.54, erodibility: 0.44, work: 0.98, ph: 6.4, salinity: 3,
        composition: Object.freeze({ clay: 0.14, sand: 0.24, gravel: 0.08, rock: 0.10, silt: 0.26, organic: 0.06, chalk: 0.02 }),
        noteDe: 'Frische Ascheböden: mineralreich und locker, aber erosionsbereit an steilen Hängen.',
    }),
    Object.freeze({
        id: 'marl', label: 'Marl', labelDe: 'Mergel', colour: '#b3ad96',
        fertility: 0.68, drainage: 0.40, bearing: 0.64, erodibility: 0.36, work: 1.10, ph: 7.2, salinity: 4,
        composition: Object.freeze({ clay: 0.28, sand: 0.08, gravel: 0.04, rock: 0.02, silt: 0.20, organic: 0, chalk: 0.34 }),
        noteDe: 'Kalkhaltiger Mergel: bindet Wasser, düngt von Natur aus und brennt zu Zement.',
    }),
    Object.freeze({
        id: 'alluvium', label: 'Alluvium', labelDe: 'Auelehm', colour: '#9b8a63',
        fertility: 0.92, drainage: 0.62, bearing: 0.42, erodibility: 0.48, work: 0.90, ph: 6.7, salinity: 3,
        composition: Object.freeze({ clay: 0.18, sand: 0.22, gravel: 0.12, rock: 0.02, silt: 0.36, organic: 0.10, chalk: 0 }),
        noteDe: 'Junge Flussablagerung: nährstoffreich, tiefgründig und in jedem Frühjahr neu geschenkt.',
    }),
]);

const SOIL_BY_ID = Object.freeze(Object.fromEntries(GEOLOGY_SOIL_TYPES.map(entry => [entry.id, entry])));

// Formations are the layers below the plough. They give a tile an age, a rock
// body, an aquifer and a fossil record; none of them is a second map, they are
// drawn deterministically from the same province and tile hash.
export const GEOLOGY_FORMATIONS = Object.freeze([
    Object.freeze({ id: 'alluvial-silt', labelDe: 'Auen- und Hochflutlehm', age: 'Holozän', lithology: 'Schluff und Feinsand', colour: '#a3916a', hardness: 0.18, thicknessM: [2, 9], aquifer: true, fossilChance: 0.12, minerals: ['sand', 'clay', 'groundwater'], noteDe: 'Junge Flussablagerung über älteren Schichten; wasserführend und leicht zu graben.' }),
    Object.freeze({ id: 'delta-silt', labelDe: 'Deltaschluff', age: 'Holozän', lithology: 'Feinsand, Schluff, Torflinsen', colour: '#8f8a66', hardness: 0.20, thicknessM: [4, 16], aquifer: true, fossilChance: 0.20, minerals: ['sand', 'peat', 'amber', 'phosphate'], noteDe: 'Wechsellagerung aus Flussarmen, Torf und Bernsteinschichten.' }),
    Object.freeze({ id: 'river-gravel', labelDe: 'Flussschotter', age: 'Pleistozän', lithology: 'Rundkies und Sand', colour: '#9f9a88', hardness: 0.38, thicknessM: [3, 14], aquifer: true, fossilChance: 0.10, minerals: ['gravel', 'sand', 'groundwater'], noteDe: 'Durchlässiger Kieskörper; ergiebiges Grundwasser, aber kein dichter Baugrund.' }),
    Object.freeze({ id: 'loess-cover', labelDe: 'Lössdecke', age: 'Pleistozän', lithology: 'Windschluff', colour: '#bdab7d', hardness: 0.24, thicknessM: [4, 24], aquifer: false, fossilChance: 0.08, minerals: ['clay', 'sand'], noteDe: 'Mächtiger Windstaub: tiefgründig, fruchtbar und an Hängen stark erosionsgefährdet.' }),
    Object.freeze({ id: 'peat-bed', labelDe: 'Torfschicht', age: 'Holozän', lithology: 'Torf und Mudde', colour: '#4b4636', hardness: 0.06, thicknessM: [1, 7], aquifer: true, fossilChance: 0.16, minerals: ['peat', 'bog-iron', 'groundwater'], noteDe: 'Wasser gesättigte Pflanzenreste; Brennstoff, Moorboden und ein weicher Untergrund.' }),
    Object.freeze({ id: 'lake-marl', labelDe: 'SeemergeL', age: 'Holozän', lithology: 'Kalkmudde und Ton', colour: '#b5ae96', hardness: 0.26, thicknessM: [1, 6], aquifer: false, fossilChance: 0.24, minerals: ['clay', 'marl', 'shells'], noteDe: 'Kalkreiche Seesedimente mit Schnecken und Muscheln; natürlicher Dünger.' }),
    Object.freeze({ id: 'marine-clay', labelDe: 'Meeresletten', age: 'Neogen', lithology: 'Blaugrauer Ton', colour: '#7c7f78', hardness: 0.32, thicknessM: [6, 30], aquifer: false, fossilChance: 0.28, minerals: ['clay', 'gypsum', 'shells'], noteDe: 'Dichter Meeresboden: wasserstauend, fossilreich und als Ziegelton begehrt.' }),
    Object.freeze({ id: 'sandstone-bed', labelDe: 'Sandsteinbank', age: 'Trias', lithology: 'Quarzsandstein', colour: '#b39a70', hardness: 0.62, thicknessM: [8, 40], aquifer: true, fossilChance: 0.18, minerals: ['sand', 'stone', 'flint', 'ochre'], noteDe: 'Geschichtete Sandsteinbänke mit Klüften, Felsdächern und alten Küstenspuren.' }),
    Object.freeze({ id: 'shale-bed', labelDe: 'Tonschieferfolge', age: 'Karbon', lithology: 'Schwarzschiefer', colour: '#5c5b57', hardness: 0.48, thicknessM: [6, 34], aquifer: false, fossilChance: 0.30, minerals: ['slate', 'coal', 'clay', 'alum'], noteDe: 'Dunkle, fein geschichtete Tonsteine mit Pflanzenresten und Alaun.' }),
    Object.freeze({ id: 'coal-seam', labelDe: 'Steinkohlenflöz', age: 'Karbon', lithology: 'Kohle und Brandschiefer', colour: '#3f3c38', hardness: 0.30, thicknessM: [1, 5], aquifer: false, fossilChance: 0.36, minerals: ['coal', 'lignite', 'iron', 'clay'], noteDe: 'Ein Flöz aus gepresstem Urwald: Brennstoff, Grubengas und fossile Farne.' }),
    Object.freeze({ id: 'limestone-reef', labelDe: 'Riffkalk', age: 'Jura', lithology: 'Massiger Kalkstein', colour: '#c7c3ad', hardness: 0.70, thicknessM: [12, 60], aquifer: true, fossilChance: 0.46, minerals: ['stone', 'limestone', 'marble', 'flint'], noteDe: 'Riffkalk mit Korallen, Ammoniten und weiten Karsthallen.' }),
    Object.freeze({ id: 'dolomite-bed', labelDe: 'Dolomitbank', age: 'Trias', lithology: 'Dolomit', colour: '#b6b09a', hardness: 0.78, thicknessM: [10, 45], aquifer: true, fossilChance: 0.30, minerals: ['stone', 'limestone', 'marble'], noteDe: 'Harter, spröder Dolomit: gute Gründung, schlechter Acker, tiefe Klüfte.' }),
    Object.freeze({ id: 'karst-breccia', labelDe: 'Karstbrekzie', age: 'Kreide', lithology: 'Kalkbruchstücke in Lehm', colour: '#a9a18a', hardness: 0.54, thicknessM: [3, 18], aquifer: true, fossilChance: 0.22, minerals: ['stone', 'clay', 'limestone'], noteDe: 'Zerfallener Kalk über Hohlräumen; jede Gründung braucht hier eine Vorerkundung.' }),
    Object.freeze({ id: 'granite-batholith', labelDe: 'Granitpluton', age: 'Karbon', lithology: 'Granit', colour: '#9a948c', hardness: 0.96, thicknessM: [30, 120], aquifer: false, fossilChance: 0, minerals: ['stone', 'quartz', 'tin', 'copper', 'gold', 'gems'], noteDe: 'Tief erstarrte Schmelze: hart, blockig und Träger edler Erzgänge.' }),
    Object.freeze({ id: 'gneiss-shield', labelDe: 'Gneisschild', age: 'Präkambrium', lithology: 'Gneis und Glimmerschiefer', colour: '#8d8b84', hardness: 0.92, thicknessM: [40, 160], aquifer: false, fossilChance: 0, minerals: ['stone', 'slate', 'iron', 'nickel', 'quartz'], noteDe: 'Uraltes Grundgebirge: gefaltet, zäh und frei von Fossilien.' }),
    Object.freeze({ id: 'slate-bed', labelDe: 'Dachschieferlager', age: 'Devon', lithology: 'Tonschiefer', colour: '#565a5c', hardness: 0.56, thicknessM: [4, 22], aquifer: false, fossilChance: 0.18, minerals: ['slate', 'stone', 'alum'], noteDe: 'Spaltbarer Schiefer für Dächer und Tafeln; dünne, brüchige Bänke.' }),
    Object.freeze({ id: 'quartz-vein', labelDe: 'Quarzgang', age: 'Variskisch', lithology: 'Quarz mit Erzadern', colour: '#cfd0c9', hardness: 0.88, thicknessM: [1, 6], aquifer: false, fossilChance: 0, minerals: ['quartz', 'gold', 'silver', 'gems', 'copper'], noteDe: 'Weißer Quarzgang mit edlen Begleitern; schmal, aber oft reich.' }),
    Object.freeze({ id: 'ore-lode', labelDe: 'Erzgangzug', age: 'Variskisch', lithology: 'Sulfiderze in Gneis', colour: '#7c6a58', hardness: 0.84, thicknessM: [2, 9], aquifer: false, fossilChance: 0, minerals: ['silver', 'zinc', 'lead', 'copper', 'cobalt', 'nickel'], noteDe: 'Bündel von Erzgängen im Grundgebirge; reich an Bunt- und Edelmetallen.' }),
    Object.freeze({ id: 'basalt-flow', labelDe: 'Basaltdecke', age: 'Tertiär', lithology: 'Säulenbasalt', colour: '#65635f', hardness: 0.90, thicknessM: [8, 55], aquifer: false, fossilChance: 0, minerals: ['basalt', 'stone', 'copper', 'jade'], noteDe: 'Erstarrte Lavadecke mit Säulenklüften und dünnen Erznestern.' }),
    Object.freeze({ id: 'ash-tuff', labelDe: 'Aschentuff', age: 'Tertiär', lithology: 'Vulkanische Asche', colour: '#8b857c', hardness: 0.34, thicknessM: [2, 16], aquifer: true, fossilChance: 0.14, minerals: ['volcanic-ash', 'sulfur', 'obsidian', 'stone'], noteDe: 'Verfestigte Asche: leicht zu brechen, wasserführend, voller vulkanischer Gläser.' }),
    Object.freeze({ id: 'obsidian-flow', labelDe: 'Obsidianstrom', age: 'Tertiär', lithology: 'Vulkanisches Glas', colour: '#3c3b44', hardness: 0.86, thicknessM: [1, 5], aquifer: false, fossilChance: 0, minerals: ['obsidian', 'basalt', 'gems'], noteDe: 'Schwarzes Glas, scharf wie Messer; dünne Decken über Lavaröhren.' }),
    Object.freeze({ id: 'glacial-till', labelDe: 'Geschiebemergel', age: 'Pleistozän', lithology: 'Kies, Sand und Geschiebelehm', colour: '#9d9a82', hardness: 0.44, thicknessM: [3, 24], aquifer: false, fossilChance: 0.10, minerals: ['gravel', 'clay', 'stone', 'groundwater', 'amber'], noteDe: 'Vom Eis zusammengeschoben: Findlinge, Kieslinsen und dichter Geschiebelehm.' }),
    Object.freeze({ id: 'gypsum-bed', labelDe: 'Gipslager', age: 'Trias', lithology: 'Gips und Anhydrit', colour: '#d0cab9', hardness: 0.40, thicknessM: [2, 12], aquifer: false, fossilChance: 0.06, minerals: ['gypsum', 'salt', 'clay'], noteDe: 'Ausgetrocknete Meeresreste: Gips, Steinsalz und quellende Sulfatböden.' }),
    Object.freeze({ id: 'salt-bed', labelDe: 'Steinsalzlager', age: 'Perm', lithology: 'Steinsalz mit Tonlagen', colour: '#d6d3c7', hardness: 0.36, thicknessM: [3, 30], aquifer: false, fossilChance: 0.02, minerals: ['salt', 'potash', 'gypsum', 'clay'], noteDe: 'Mächtiges Salzgestein: wertvoll, wasserlöslich und über Hohlräumen einsturzgefährdet.' }),
]);

const FORMATION_BY_ID = Object.freeze(Object.fromEntries(GEOLOGY_FORMATIONS.map(entry => [entry.id, entry])));

// Fossil species are attached to formations, never rolled independently of the
// rock. That keeps the collection readable: a coal seam yields ferns, a reef
// yields corals and ammonites, a glacial till yields mammoth teeth.
export const GEOLOGY_FOSSILS = Object.freeze([
    Object.freeze({ id: 'ammonite', labelDe: 'Ammonit', kind: 'marine', formations: ['limestone-reef', 'marine-clay', 'shale-bed'], noteDe: 'Spiralig eingerollte Meeresschnecke; Leitfossil des Jura.' }),
    Object.freeze({ id: 'belemnite', labelDe: 'Belemnit', kind: 'marine', formations: ['limestone-reef', 'shale-bed', 'marine-clay'], noteDe: 'Donnerkeil eines urzeitlichen Tintenfischs.' }),
    Object.freeze({ id: 'crinoid', labelDe: 'Seelilie', kind: 'marine', formations: ['limestone-reef', 'dolomite-bed'], noteDe: 'Kalkskelett einer Seelilie; oft als Stern in poliertem Kalk.' }),
    Object.freeze({ id: 'brachiopod', labelDe: 'Armfüßer', kind: 'shell', formations: ['limestone-reef', 'shale-bed', 'dolomite-bed'], noteDe: 'Zweiklappige Muschel mit Armgerüst, typisch für flache Meere.' }),
    Object.freeze({ id: 'shark-tooth', labelDe: 'Haizahn', kind: 'bone', formations: ['marine-clay', 'delta-silt', 'sandstone-bed'], noteDe: 'Zahn eines großen Raubfischs, im Schluff gut erhalten.' }),
    Object.freeze({ id: 'fish-scale', labelDe: 'Fischschuppe', kind: 'bone', formations: ['lake-marl', 'shale-bed', 'delta-silt'], noteDe: 'Glänzende Schuppe eines Süßwasserfischs aus dem Seeschlamm.' }),
    Object.freeze({ id: 'coral', labelDe: 'Koralle', kind: 'marine', formations: ['limestone-reef', 'dolomite-bed'], noteDe: 'Stockkoralle eines warmen Riffs; zeigt tropische Meere.' }),
    Object.freeze({ id: 'fern', labelDe: 'Farnabdruck', kind: 'plant', formations: ['coal-seam', 'shale-bed'], noteDe: 'Schwarzer Farnwedel im Flöz; der Urwald des Karbons.' }),
    Object.freeze({ id: 'horsetail', labelDe: 'Schachtelhalm', kind: 'plant', formations: ['coal-seam', 'peat-bed'], noteDe: 'Riesiger Schachtelhalm aus einem feuchten Kohlesumpf.' }),
    Object.freeze({ id: 'leaf', labelDe: 'Blattabdruck', kind: 'plant', formations: ['lake-marl', 'delta-silt', 'coal-seam'], noteDe: 'Feine Blattaderung im Seeton; ein Fenster in die Ufervegetation.' }),
    Object.freeze({ id: 'petrified-wood', labelDe: 'Versteineres Holz', kind: 'plant', formations: ['sandstone-bed', 'ash-tuff', 'river-gravel'], noteDe: 'Kieselsäure hat die Zellstruktur eines Baums ersetzt.' }),
    Object.freeze({ id: 'amber-insect', labelDe: 'Bernsteininsekt', kind: 'amber', formations: ['coal-seam', 'delta-silt'], noteDe: 'Winzige Mücke in goldgelbem Harz, seit Jahrmillionen unverändert.' }),
    Object.freeze({ id: 'dinosaur-bone', labelDe: 'Dinosaurierknochen', kind: 'bone', formations: ['sandstone-bed', 'karst-breccia'], noteDe: 'Fragment eines großen Landwirbeltiers; selten und königlich.' }),
    Object.freeze({ id: 'footprint', labelDe: 'Spurenfossil', kind: 'trace', formations: ['sandstone-bed', 'loess-cover'], noteDe: 'Dreizehige Fährte im verfestigten Sand.' }),
    Object.freeze({ id: 'shell-bed', labelDe: 'Muschelbank', kind: 'shell', formations: ['marine-clay', 'delta-silt', 'limestone-reef'], noteDe: 'Dicht gepackte Schalen, einst eine Brandungszone.' }),
    Object.freeze({ id: 'mammoth-tooth', labelDe: 'Mammutzahn', kind: 'bone', formations: ['glacial-till', 'river-gravel', 'loess-cover'], noteDe: 'Gewaltiger Backenzahn aus der Kaltzeit; im Kies oft gut erhalten.' }),
]);

const FOSSIL_BY_ID = Object.freeze(Object.fromEntries(GEOLOGY_FOSSILS.map(entry => [entry.id, entry])));

// A region is a broad, contiguous geological province. The local soil area is
// chosen inside it, so two neighbouring tiles can share a region but not a
// soil, and two regions never read the same.
export const GEOLOGY_REGIONS = Object.freeze([
    Object.freeze({
        id: 'river-plain', label: 'River plain', labelDe: 'Auenebene', colour: '#9caf74',
        soilWeights: Object.freeze([['silt', 5], ['loam', 3], ['alluvium', 2], ['clay', 2]]),
        deposits: Object.freeze([['sand', 4], ['gravel', 3], ['clay', 2], ['groundwater', 2]]),
        formations: Object.freeze(['alluvial-silt', 'river-gravel', 'peat-bed', 'delta-silt']),
        depositChance: 0.20, caveChance: 0.12, caveKinds: Object.freeze(['sinkhole', 'karst-spring']),
        flood: 0.92, erosion: 0.82, phDelta: 0, salinity: 0, specialtyDe: 'Auelehm und Kiesbänke',
        noteDe: 'Flache Aue mit frischem Schluff, Kiesbänken und hohem Grundwasser.',
    }),
    Object.freeze({
        id: 'loess-plateau', label: 'Loess plateau', labelDe: 'Lössplateau', colour: '#b7a06c',
        soilWeights: Object.freeze([['loam', 5], ['silt', 3], ['chernozem', 2], ['clay', 1]]),
        deposits: Object.freeze([['clay', 3], ['sand', 2], ['groundwater', 2], ['phosphate', 1]]),
        formations: Object.freeze(['loess-cover', 'lake-marl', 'sandstone-bed', 'river-gravel']),
        depositChance: 0.13, caveChance: 0.08, caveKinds: Object.freeze(['fissure', 'rockshelter']),
        flood: 0.18, erosion: 1.05, phDelta: 0.1, salinity: 0, specialtyDe: 'Tiefe Schwarzerde',
        noteDe: 'Windabgelagerter Löss: tiefgründig, sehr fruchtbar, bei Hanglage erosionsgefährdet.',
    }),
    Object.freeze({
        id: 'clay-basin', label: 'Clay basin', labelDe: 'Tonbecken', colour: '#8b8067',
        soilWeights: Object.freeze([['clay', 5], ['silty-clay', 3], ['silt', 2], ['peat', 2], ['loam', 1]]),
        deposits: Object.freeze([['clay', 5], ['peat', 2], ['salt', 1], ['groundwater', 1]]),
        formations: Object.freeze(['lake-marl', 'marine-clay', 'coal-seam', 'peat-bed']),
        depositChance: 0.20, caveChance: 0.05, caveKinds: Object.freeze(['fissure']),
        flood: 0.66, erosion: 0.55, phDelta: -0.1, salinity: 0, specialtyDe: 'Ziegelton und Mergel',
        noteDe: 'Schweres Becken aus Ton und Torf: wasserstauend, reich an Ziegelton.',
    }),
    Object.freeze({
        id: 'sandstone-upland', label: 'Sandstone upland', labelDe: 'Sandstein-Hochland', colour: '#a89272',
        soilWeights: Object.freeze([['sand', 4], ['rock', 3], ['sandy-loam', 2], ['loam', 2], ['gravel', 1]]),
        deposits: Object.freeze([['sand', 4], ['stone', 5], ['salt', 1], ['iron', 1], ['flint', 1], ['ochre', 1]]),
        formations: Object.freeze(['sandstone-bed', 'shale-bed', 'coal-seam', 'loess-cover']),
        depositChance: 0.18, caveChance: 0.24, caveKinds: Object.freeze(['rockshelter', 'cave', 'bat-cavern']),
        flood: 0.22, erosion: 0.92, phDelta: -0.2, salinity: 0, specialtyDe: 'Felsdächer und Sandstein',
        noteDe: 'Geschichteter Sandstein: weite Klüfte, Felsbögen und alte Salzadern.',
    }),
    Object.freeze({
        id: 'limestone-karst', label: 'Limestone karst', labelDe: 'Kalkkarst', colour: '#b9b8a3',
        soilWeights: Object.freeze([['chalk', 4], ['rendzina', 3], ['rock', 3], ['loam', 2], ['clay', 1]]),
        deposits: Object.freeze([['stone', 5], ['limestone', 4], ['marble', 2], ['iron', 2], ['lead', 1], ['groundwater', 2]]),
        formations: Object.freeze(['limestone-reef', 'dolomite-bed', 'karst-breccia', 'marine-clay']),
        depositChance: 0.17, caveChance: 0.42, caveKinds: Object.freeze(['cave', 'cavern', 'sinkhole', 'crystal-grotto', 'karst-spring', 'bat-cavern']),
        flood: 0.30, erosion: 0.48, phDelta: 0.5, salinity: 0, specialtyDe: 'Riffkalk und Karsthöhlen',
        noteDe: 'Verkarsteter Kalk: Höhlen, Schwinden und harte, trockene Böden.',
    }),
    Object.freeze({
        id: 'granite-highland', label: 'Granite highland', labelDe: 'Granit-Hochland', colour: '#9b958c',
        soilWeights: Object.freeze([['rock', 5], ['gravel', 3], ['podzol', 2], ['sand', 2]]),
        deposits: Object.freeze([['stone', 5], ['quartz', 3], ['tin', 2], ['copper', 2], ['gold', 1], ['gems', 1]]),
        formations: Object.freeze(['granite-batholith', 'gneiss-shield', 'quartz-vein']),
        depositChance: 0.19, caveChance: 0.14, caveKinds: Object.freeze(['fissure', 'crystal-grotto']),
        flood: 0.10, erosion: 0.62, phDelta: -0.3, salinity: 0, specialtyDe: 'Granit und Quarzgänge',
        noteDe: 'Harter Granit: gerundete Rücken, Blockhalden und edle Erzadern.',
    }),
    Object.freeze({
        id: 'volcanic-belt', label: 'Volcanic belt', labelDe: 'Vulkanischer Gürtel', colour: '#7b756f',
        soilWeights: Object.freeze([['rock', 4], ['volcanic-ash', 3], ['gravel', 3], ['sand', 2], ['loam', 1]]),
        deposits: Object.freeze([['basalt', 4], ['sulfur', 3], ['obsidian', 2], ['copper', 2], ['gold', 1], ['manganese', 1]]),
        formations: Object.freeze(['basalt-flow', 'ash-tuff', 'obsidian-flow', 'limestone-reef']),
        depositChance: 0.18, caveChance: 0.34, caveKinds: Object.freeze(['lava-tube', 'cave', 'sulfur-vent']),
        flood: 0.08, erosion: 0.70, phDelta: 0, salinity: 0, specialtyDe: 'Basalt, Asche und Lavaröhren',
        noteDe: 'Erstarrte Lavadecken, Ascheböden und Lavaröhren unter der Oberfläche.',
    }),
    Object.freeze({
        id: 'coastal-dunes', label: 'Coastal dunes', labelDe: 'Küstendünen', colour: '#cbb98f',
        soilWeights: Object.freeze([['sand', 6], ['sandy-loam', 2], ['gravel', 2], ['saline', 1]]),
        deposits: Object.freeze([['sand', 6], ['salt', 3], ['shells', 2], ['groundwater', 1]]),
        formations: Object.freeze(['marine-clay', 'sandstone-bed', 'river-gravel']),
        depositChance: 0.21, caveChance: 0.03, caveKinds: Object.freeze(['fissure', 'sea-cave']),
        flood: 0.48, erosion: 1.22, phDelta: 0.3, salinity: 0.2, specialtyDe: 'Dünensand und Salz',
        noteDe: 'Windverlagerte Dünen: lockerer Sand, Salz und wenig Süßwasser.',
    }),
    Object.freeze({
        id: 'glacial-till', label: 'Glacial till', labelDe: 'Glaziale Grundmoräne', colour: '#9d9a82',
        soilWeights: Object.freeze([['loam', 4], ['gravel', 3], ['clay', 2], ['sandy-loam', 2], ['sand', 1]]),
        deposits: Object.freeze([['gravel', 5], ['clay', 3], ['stone', 2], ['groundwater', 2], ['amber', 1]]),
        formations: Object.freeze(['glacial-till', 'lake-marl', 'gneiss-shield']),
        depositChance: 0.22, caveChance: 0.04, caveKinds: Object.freeze(['fissure', 'ice-cave']),
        flood: 0.30, erosion: 0.78, phDelta: 0, salinity: 0, specialtyDe: 'Findlinge und Geschiebe',
        noteDe: 'Eiszeitliche Grundmoräne: Findlinge, Kieslinsen und schwerer Geschiebelehm.',
    }),
    Object.freeze({
        id: 'marsh-basin', label: 'Marsh basin', labelDe: 'Moorbecken', colour: '#77835f',
        soilWeights: Object.freeze([['peat', 6], ['silty-clay', 2], ['silt', 2], ['clay', 2]]),
        deposits: Object.freeze([['peat', 6], ['bog-iron', 2], ['clay', 1], ['groundwater', 2]]),
        formations: Object.freeze(['peat-bed', 'lake-marl', 'marine-clay']),
        depositChance: 0.23, caveChance: 0.02, caveKinds: Object.freeze(['sinkhole']),
        flood: 0.96, erosion: 0.22, phDelta: -0.6, salinity: 0, specialtyDe: 'Torf, Raseneisen und Moorerde',
        noteDe: 'Wassergesättigtes Moor: tiefe Torfschichten, Raseneisen und kein tragfähiger Grund.',
    }),
    Object.freeze({
        id: 'arid-badlands', label: 'Arid badlands', labelDe: 'Trockene Badlands', colour: '#b9986e',
        soilWeights: Object.freeze([['sand', 4], ['gravel', 3], ['rock', 3], ['saline', 2], ['clay', 1]]),
        deposits: Object.freeze([['salt', 4], ['gypsum', 3], ['copper', 2], ['stone', 2], ['gems', 1], ['ochre', 1], ['alum', 1]]),
        formations: Object.freeze(['gypsum-bed', 'salt-bed', 'sandstone-bed', 'loess-cover']),
        depositChance: 0.19, caveChance: 0.16, caveKinds: Object.freeze(['rockshelter', 'fissure', 'sinkhole']),
        flood: 0.18, erosion: 1.30, phDelta: 0.4, salinity: 0.5, specialtyDe: 'Salz, Gips und Ocker',
        noteDe: 'Zerschnittene Trockentäler: Salz, Gips, Kupfer und heftige Sturzfluten.',
    }),
    Object.freeze({
        id: 'tundra-shield', label: 'Tundra shield', labelDe: 'Tundra-Schild', colour: '#8f9690',
        soilWeights: Object.freeze([['rock', 4], ['gravel', 3], ['podzol', 2], ['peat', 2], ['sand', 1]]),
        deposits: Object.freeze([['stone', 4], ['copper', 2], ['iron', 2], ['nickel', 1], ['groundwater', 1]]),
        formations: Object.freeze(['gneiss-shield', 'glacial-till', 'quartz-vein']),
        depositChance: 0.15, caveChance: 0.10, caveKinds: Object.freeze(['fissure', 'ice-cave']),
        flood: 0.26, erosion: 0.58, phDelta: -0.2, salinity: 0, specialtyDe: 'Frostmuster und Nickelerz',
        noteDe: 'Permafrostgeprägter Schild: flache Felsen, Frostmuster und zähe Erze.',
    }),
    Object.freeze({
        id: 'coal-measures', label: 'Coal measures', labelDe: 'Kohleflözlandschaft', colour: '#6f6d60',
        soilWeights: Object.freeze([['clay', 3], ['loam', 3], ['podzol', 2], ['sandy-loam', 2]]),
        deposits: Object.freeze([['coal', 5], ['lignite', 3], ['iron', 3], ['clay', 2], ['slate', 2], ['kaolin', 1]]),
        formations: Object.freeze(['coal-seam', 'shale-bed', 'sandstone-bed', 'slate-bed']),
        depositChance: 0.24, caveChance: 0.06, caveKinds: Object.freeze(['fissure', 'rockshelter']),
        flood: 0.42, erosion: 0.70, phDelta: -0.3, salinity: 0, specialtyDe: 'Steinkohle, Schiefer und Alaun',
        noteDe: 'Wechsel von Flöz, Schiefer und Sandstein: Brennstoff, Eisen und alte Gruben.',
    }),
    Object.freeze({
        id: 'salt-flats', label: 'Salt flats', labelDe: 'Salzsteppe', colour: '#cfc7ae',
        soilWeights: Object.freeze([['saline', 5], ['sand', 2], ['clay', 2], ['gravel', 1]]),
        deposits: Object.freeze([['salt', 6], ['potash', 3], ['gypsum', 3], ['phosphate', 1], ['clay', 1]]),
        formations: Object.freeze(['salt-bed', 'gypsum-bed', 'marine-clay']),
        depositChance: 0.26, caveChance: 0.04, caveKinds: Object.freeze(['sinkhole', 'fissure']),
        flood: 0.12, erosion: 0.88, phDelta: 0.7, salinity: 1, specialtyDe: 'Steinsalz, Kali und Gips',
        noteDe: 'Ausgetrocknete Salzpfannen: weiße Krusten, Kali und ein quellender Untergrund.',
    }),
    Object.freeze({
        id: 'basalt-plateau', label: 'Basalt plateau', labelDe: 'Basaltplateau', colour: '#706e68',
        soilWeights: Object.freeze([['volcanic-ash', 4], ['rock', 3], ['loam', 2], ['gravel', 2]]),
        deposits: Object.freeze([['basalt', 5], ['obsidian', 2], ['copper', 2], ['sulfur', 2], ['jade', 1]]),
        formations: Object.freeze(['basalt-flow', 'ash-tuff', 'limestone-reef', 'obsidian-flow']),
        depositChance: 0.21, caveChance: 0.30, caveKinds: Object.freeze(['lava-tube', 'cavern', 'crystal-grotto']),
        flood: 0.16, erosion: 0.66, phDelta: 0.1, salinity: 0, specialtyDe: 'Basaltsäulen und Jade',
        noteDe: 'Gestapelte Lavadecken: Säulenklüfte, fruchtbare Asche und verborgene Grotten.',
    }),
    Object.freeze({
        id: 'fjord-coast', label: 'Fjord coast', labelDe: 'Fjordküste', colour: '#8c9994',
        soilWeights: Object.freeze([['loam', 3], ['gravel', 3], ['rock', 3], ['podzol', 2]]),
        deposits: Object.freeze([['stone', 4], ['slate', 3], ['gravel', 3], ['groundwater', 2]]),
        formations: Object.freeze(['gneiss-shield', 'marine-clay', 'river-gravel']),
        depositChance: 0.17, caveChance: 0.15, caveKinds: Object.freeze(['sea-cave', 'fissure', 'ice-cave']),
        flood: 0.40, erosion: 0.86, phDelta: 0, salinity: 0.1, specialtyDe: 'Dachschiefer und tiefes Wasser',
        noteDe: 'Steile Fjordwände aus Gneis: tiefes Wasser, Schieferbrüche und schmale Ufer.',
    }),
    Object.freeze({
        id: 'river-delta', label: 'River delta', labelDe: 'Flussdelta', colour: '#8fa07a',
        soilWeights: Object.freeze([['alluvium', 5], ['silt', 3], ['clay', 2], ['peat', 2]]),
        deposits: Object.freeze([['sand', 4], ['clay', 3], ['peat', 2], ['groundwater', 2], ['amber', 1], ['phosphate', 1]]),
        formations: Object.freeze(['delta-silt', 'alluvial-silt', 'peat-bed', 'marine-clay']),
        depositChance: 0.24, caveChance: 0.03, caveKinds: Object.freeze(['sinkhole', 'sea-cave']),
        flood: 0.98, erosion: 0.44, phDelta: 0, salinity: 0.1, specialtyDe: 'Bernstein, Schilf und Schlamm',
        noteDe: 'Vorgeschobenes Delta: ständig neues Land, tiefe Torfe und Bernsteinschichten.',
    }),
    Object.freeze({
        id: 'ore-mountains', label: 'Ore mountains', labelDe: 'Erzgebirge', colour: '#7d756a',
        soilWeights: Object.freeze([['rock', 4], ['podzol', 3], ['gravel', 2], ['loam', 2]]),
        deposits: Object.freeze([['silver', 4], ['zinc', 3], ['lead', 3], ['copper', 2], ['iron', 2], ['cobalt', 1], ['nickel', 1], ['gems', 1]]),
        formations: Object.freeze(['ore-lode', 'gneiss-shield', 'quartz-vein', 'slate-bed']),
        depositChance: 0.28, caveChance: 0.28, caveKinds: Object.freeze(['fissure', 'cave', 'crystal-grotto']),
        flood: 0.14, erosion: 0.74, phDelta: -0.2, salinity: 0, specialtyDe: 'Silber, Zink und Kobalt',
        noteDe: 'Altes Gebirge über einem Erzgangzug: Silber, Buntmetalle und harte Arbeit.',
    }),
]);

const REGION_BY_ID = Object.freeze(Object.fromEntries(GEOLOGY_REGIONS.map(entry => [entry.id, entry])));

// A deposit is finite. The catalogue names what the realm can actually use:
// construction stone, clay, sand, gravel, peat, salt, coal, and real ore veins
// whose value is paid in gold through the normal treasury.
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
    coal: Object.freeze({ id: 'coal', labelDe: 'Steinkohle', kind: 'coal', resource: 'gold', value: 0.9, vein: false, unit: 't', colour: '#3b3a37', noteDe: 'Dichter Brennstoff für Schmiede und Öfen' }),
    lignite: Object.freeze({ id: 'lignite', labelDe: 'Braunkohle', kind: 'coal', resource: 'gold', value: 0.55, vein: false, unit: 't', colour: '#6b5138', noteDe: 'Weiche Kohle, rauchreich, aber reichlich vorhanden' }),
    silver: Object.freeze({ id: 'silver', labelDe: 'Silbererz', kind: 'ore', resource: 'gold', value: 4.4, vein: true, unit: 't', colour: '#b9bcc2', noteDe: 'Edles Begleitmetall der Blei-Zink-Gänge' }),
    zinc: Object.freeze({ id: 'zinc', labelDe: 'Zinkerz', kind: 'ore', resource: 'gold', value: 1.5, vein: true, unit: 't', colour: '#8b9187', noteDe: 'Messingzuschlag und Dachblech' }),
    nickel: Object.freeze({ id: 'nickel', labelDe: 'Nickelerz', kind: 'ore', resource: 'gold', value: 2.1, vein: true, unit: 't', colour: '#9a9b8d', noteDe: 'Zähe Legierung für Werkzeuge und Geschirr' }),
    cobalt: Object.freeze({ id: 'cobalt', labelDe: 'Kobalterz', kind: 'ore', resource: 'gold', value: 2.7, vein: true, unit: 't', colour: '#5b6fa8', noteDe: 'Tiefblaue Glasur und kräftige Farben' }),
    manganese: Object.freeze({ id: 'manganese', labelDe: 'Manganerz', kind: 'ore', resource: 'gold', value: 1.8, vein: true, unit: 't', colour: '#6b5f58', noteDe: 'Härtet Stahl und färbt Glas violett' }),
    phosphate: Object.freeze({ id: 'phosphate', labelDe: 'Phosphat', kind: 'salt', resource: 'gold', value: 1.1, vein: false, unit: 't', colour: '#c7bda0', noteDe: 'Knochenmehl und kräftiger Dünger' }),
    potash: Object.freeze({ id: 'potash', labelDe: 'Kalisalz', kind: 'salt', resource: 'gold', value: 1.35, vein: false, unit: 't', colour: '#d8c7ad', noteDe: 'Pottasche, Seife und Kalidünger' }),
    limestone: Object.freeze({ id: 'limestone', labelDe: 'Kalkstein', kind: 'stone', resource: 'stone', value: 1.0, vein: false, unit: 't', colour: '#c4c0a9', noteDe: 'Mörtel, Branntkalk und Bodenkalk' }),
    slate: Object.freeze({ id: 'slate', labelDe: 'Dachschiefer', kind: 'stone', resource: 'stone', value: 1.15, vein: false, unit: 't', colour: '#565a5c', noteDe: 'Spaltbare Dächer und Tafeln' }),
    quartz: Object.freeze({ id: 'quartz', labelDe: 'Quarz', kind: 'stone', resource: 'stone', value: 1.5, vein: false, unit: 't', colour: '#d5d6cf', noteDe: 'Glas, Mahlsteine und feine Werkzeuge' }),
    kaolin: Object.freeze({ id: 'kaolin', labelDe: 'Kaolin', kind: 'clay', resource: 'stone', value: 1.45, vein: false, unit: 't', colour: '#e2ded3', noteDe: 'Weißer Ton für Porzellan und feine Keramik' }),
    flint: Object.freeze({ id: 'flint', labelDe: 'Feuerstein', kind: 'stone', resource: 'stone', value: 0.95, vein: false, unit: 't', colour: '#8e8b7c', noteDe: 'Scharfe Klingen und Feuerstahl' }),
    amber: Object.freeze({ id: 'amber', labelDe: 'Bernstein', kind: 'gem', resource: 'gold', value: 3.4, vein: false, unit: 'kg', colour: '#caa24a', noteDe: 'Goldgelbes Harz mit Insekten; begehrtes Handelsgut' }),
    jade: Object.freeze({ id: 'jade', labelDe: 'Jade', kind: 'gem', resource: 'gold', value: 4.0, vein: false, unit: 'kg', colour: '#6f9e7c', noteDe: 'Zäher grüner Zierstein für Krone und Altar' }),
    ochre: Object.freeze({ id: 'ochre', labelDe: 'Ocker', kind: 'salt', resource: 'gold', value: 0.7, vein: false, unit: 't', colour: '#b4763c', noteDe: 'Erdfarbe für Wand, Stoff und Schrift' }),
    alum: Object.freeze({ id: 'alum', labelDe: 'Alaun', kind: 'salt', resource: 'gold', value: 0.9, vein: false, unit: 't', colour: '#c8c6b8', noteDe: 'Gerbstoff, Beize und Arznei' }),
});

const MINERAL_BY_ID = Object.freeze(Object.fromEntries(Object.entries(GEOLOGY_MINERALS)));

// The cave catalogue is the vocabulary of the underground. A province chooses
// which kinds can occur; a tile then rolls one kind, a stability and a bounded
// chain of chambers. The chambers are the exploration content, not a second map.
export const GEOLOGY_CAVE_KINDS = Object.freeze([
    Object.freeze({ id: 'cave', labelDe: 'Höhle', minDepthM: 4, maxDepthM: 70, chamberRange: [3, 6], hazard: 0.30, finds: ['groundwater', 'flint', 'ochre'], noteDe: 'Unterirdischer Hohlraum: die Oberfläche trägt weniger als sie zeigt.' }),
    Object.freeze({ id: 'cavern', labelDe: 'Höhlenhalle', minDepthM: 12, maxDepthM: 120, chamberRange: [4, 7], hazard: 0.42, finds: ['gems', 'marble', 'groundwater'], noteDe: 'Weite Kalkhalle: eindrucksvoll, aber eine Gründung darüber braucht Pfähle.' }),
    Object.freeze({ id: 'sinkhole', labelDe: 'Erdfall', minDepthM: 2, maxDepthM: 40, chamberRange: [2, 4], hazard: 0.48, finds: ['clay', 'iron', 'groundwater'], noteDe: 'Erdfall über einer Kluft: Wasser verschwindet, der Baugrund sackt.' }),
    Object.freeze({ id: 'lava-tube', labelDe: 'Lavaröhre', minDepthM: 3, maxDepthM: 55, chamberRange: [3, 6], hazard: 0.38, finds: ['obsidian', 'basalt', 'sulfur'], noteDe: 'Erstarrte Lavaröhre: trocken, großräumig, aber dünne Decke.' }),
    Object.freeze({ id: 'rockshelter', labelDe: 'Felsdach', minDepthM: 1, maxDepthM: 18, chamberRange: [2, 3], hazard: 0.22, finds: ['flint', 'ochre', 'stone'], noteDe: 'Überhängende Felsbank: trocken, flach und seit jeher bewohnt.' }),
    Object.freeze({ id: 'fissure', labelDe: 'Kluft', minDepthM: 6, maxDepthM: 90, chamberRange: [2, 4], hazard: 0.36, finds: ['quartz', 'iron', 'groundwater'], noteDe: 'Tiefe Kluft: kein begehbarer Gang, aber ein ernster Gründungshinweis.' }),
    Object.freeze({ id: 'crystal-grotto', labelDe: 'Kristallgrotte', minDepthM: 20, maxDepthM: 140, chamberRange: [2, 5], hazard: 0.40, finds: ['gems', 'quartz', 'jade'], noteDe: 'Mit Kristallen ausgekleidete Kammer: selten, schön und zerbrechlich.' }),
    Object.freeze({ id: 'ice-cave', labelDe: 'Eishöhle', minDepthM: 2, maxDepthM: 45, chamberRange: [2, 5], hazard: 0.34, finds: ['groundwater', 'stone', 'flint'], noteDe: 'Das ganze Jahr vereiste Kammern; im Sommer eine Kältefalle.' }),
    Object.freeze({ id: 'sea-cave', labelDe: 'Brandungshöhle', minDepthM: 1, maxDepthM: 25, chamberRange: [2, 4], hazard: 0.32, finds: ['salt', 'shells', 'amber'], noteDe: 'Vom Meer ausgewaschene Kammer; bei Flut steht der Eingang unter Wasser.' }),
    Object.freeze({ id: 'bat-cavern', labelDe: 'Fledermaushalle', minDepthM: 8, maxDepthM: 80, chamberRange: [3, 6], hazard: 0.26, finds: ['phosphate', 'gypsum', 'groundwater'], noteDe: 'Warme Halle mit Fledermäusen; Guano und Phosphat sammeln sich am Boden.' }),
    Object.freeze({ id: 'karst-spring', labelDe: 'Karstquelle', minDepthM: 4, maxDepthM: 60, chamberRange: [2, 4], hazard: 0.28, finds: ['groundwater', 'limestone', 'shells'], noteDe: 'Höhlenbach im Kalk: klares Wasser, aber bei Hochwasser unpassierbar.' }),
    Object.freeze({ id: 'sulfur-vent', labelDe: 'Schwefelkammer', minDepthM: 10, maxDepthM: 100, chamberRange: [2, 4], hazard: 0.52, finds: ['sulfur', 'alum', 'ochre'], noteDe: 'Heiße, schwefelhaltige Dämpfe: reich an Mineralien und giftig.' }),
]);

const CAVE_KIND_BY_ID = Object.freeze(Object.fromEntries(GEOLOGY_CAVE_KINDS.map(entry => [entry.id, entry])));

// 1.4 long game: a mine is not the end of the chain. Raw rock and ore can be
// sold as before, or the player can invest in a smelter/saw and a workshop and
// turn the same finite output into strategic goods. These are not a second
// currency: they are bounded stocks that modify existing construction, farm,
// military and expedition systems, and they wear out every year.
export const GEOLOGY_GOODS = Object.freeze({
    ore: Object.freeze({ id: 'ore', labelDe: 'Roherz', shortDe: 'ERZ', noteDe: 'Unverarbeitetes Gut aus einem Betrieb; wird über Handel oder Hütte weitergereicht.' }),
    metal: Object.freeze({ id: 'metal', labelDe: 'Metall', shortDe: 'METALL', noteDe: 'Aus Erz geschmolzen; Grundlage für Werkzeuge, Waffen und feine Ware.' }),
    materials: Object.freeze({ id: 'materials', labelDe: 'Baustoffe', shortDe: 'BAUSTOFF', noteDe: 'Gesägter Stein, Ziegel und Balken; senken den Materialaufwand neuer Bauten.' }),
    fuel: Object.freeze({ id: 'fuel', labelDe: 'Brennstoff', shortDe: 'BRENNSTOFF', noteDe: 'Kohle, Torf und Holzkohle; ohne ihn schmelzen Hütten langsamer.' }),
    tools: Object.freeze({ id: 'tools', labelDe: 'Werkzeuge', shortDe: 'WERKZEUG', noteDe: 'Beschleunigen Bauarbeiten und heben den Feldertrag, verschleißen aber jährlich.' }),
    arms: Object.freeze({ id: 'arms', labelDe: 'Waffen & Rüstung', shortDe: 'AUSRÜSTUNG', noteDe: 'Stärken Garnison und Expeditionen, solange der Vorrat reicht.' }),
    luxury: Object.freeze({ id: 'luxury', labelDe: 'Luxuswaren', shortDe: 'LUXUS', noteDe: 'Feine Metalle, Bernstein, Jade und Kristalle; für Fernhandel und Hofprestige.' }),
    knowledge: Object.freeze({ id: 'knowledge', labelDe: 'Wissen', shortDe: 'WISSEN', noteDe: 'Aus Höhlen und alten Stätten; öffnet Erkundungsaufträge und bessere Handelsbedingungen.' }),
});

// Stage 2 is the first processing step, stage 3 the finished workshop step.
// A deposit keeps its identity: iron makes metal and tools, coal makes fuel,
// clay and stone make materials. The same finite reserve feeds every stage.
export const GEOLOGY_PROCESSING = Object.freeze({
    ore: Object.freeze({ stage2: 'metal', stage3: 'tools', fuelUse: 1, noteDe: 'Erz → Metall → Werkzeuge und Waffen' }),
    gem: Object.freeze({ stage2: 'metal', stage3: 'luxury', fuelUse: 1, noteDe: 'Edelstein → feine Ware → Luxus und Prestige' }),
    coal: Object.freeze({ stage2: 'fuel', stage3: 'fuel', fuelUse: 0, noteDe: 'Kohle → Brennstoff → dichter Koks' }),
    peat: Object.freeze({ stage2: 'fuel', stage3: 'fuel', fuelUse: 0, noteDe: 'Torf → Brennstoff → getrocknete Ware' }),
    stone: Object.freeze({ stage2: 'materials', stage3: 'materials', fuelUse: 0, noteDe: 'Bruchstein → Werksteine → Baustoffe' }),
    clay: Object.freeze({ stage2: 'materials', stage3: 'materials', fuelUse: 1, noteDe: 'Ton → Ziegel → feine Baustoffe' }),
    sand: Object.freeze({ stage2: 'materials', stage3: 'materials', fuelUse: 1, noteDe: 'Sand → Glas und Mörtel → Baustoffe' }),
    gravel: Object.freeze({ stage2: 'materials', stage3: 'materials', fuelUse: 0, noteDe: 'Kies → Wege und Fundamente → Baustoffe' }),
    salt: Object.freeze({ stage2: 'materials', stage3: 'luxury', fuelUse: 1, noteDe: 'Salz → Konservierung → Handelsware' }),
    water: Object.freeze({ stage2: null, stage3: null, fuelUse: 0, noteDe: 'Grundwasser wird nicht verhüttet' }),
});

// Recurring geological events. They use the same annual cadence as works and
// are also written into the existing hazard/event timeline, so a collapse is
// visible beside storms and outbreaks, not in a private geology feed.
export const GEOLOGY_EVENTS = Object.freeze([
    Object.freeze({
        id: 'earthquake', labelDe: 'Erdbeben', tone: '#b98b72',
        noteDe: 'Ein Stoß erschüttert Schächte, Terrassen und Fundamente.',
        repairDe: 'Schäden aufnehmen, Strecken sichern und Fundamente prüfen.',
        preventionDe: 'Ausgebauter Betrieb, Terrassen und Sicherung senken das Risiko.',
        repairCost: Object.freeze({ stone: 16, wood: 10, gold: 12 }),
    }),
    Object.freeze({
        id: 'subsidence', labelDe: 'Setzung', tone: '#a8906a',
        noteDe: 'Der Untergrund gibt nach; Gebäude neigen sich und Wege brechen.',
        repairDe: 'Fundament unterfangen und den Hohlraum verfüllen.',
        preventionDe: 'Entwässerung und verfüllte Altstrecken halten den Baugrund.',
        repairCost: Object.freeze({ stone: 20, wood: 8, gold: 10 }),
    }),
    Object.freeze({
        id: 'landslide', labelDe: 'Hangrutschung', tone: '#9c7f5a',
        noteDe: 'Ein Hang rutscht ab, begräbt Wege und reißt die Krume mit.',
        repairDe: 'Rutschung räumen, Weg wiederherstellen und Hang sichern.',
        preventionDe: 'Terrassen, Hecken und Bewuchs halten den Hang.',
        repairCost: Object.freeze({ wood: 12, stone: 12, gold: 8 }),
    }),
    Object.freeze({
        id: 'groundwater', labelDe: 'Grundwasserwandel', tone: '#6d8fa0',
        noteDe: 'Der Spiegel steigt oder fällt; Brunnen, Felder und Strecken ändern sich.',
        repairDe: 'Wasser fassen, Dränung erneuern und Felder anpassen.',
        preventionDe: 'Dränage und schonende Wasserhaltung verhindern Schäden.',
        repairCost: Object.freeze({ wood: 10, stone: 8, gold: 6 }),
    }),
    Object.freeze({
        id: 'collapse', labelDe: 'Grubenkollaps', tone: '#9a7d72',
        noteDe: 'Ein ungewarteter Schacht stürzt ein; die Förderung endet.',
        repairDe: 'Verschütteten Betrieb renaturieren und die Familie entschädigen.',
        preventionDe: 'Instandhaltung und Ausbau verhindern den Kollaps.',
        repairCost: Object.freeze({ wood: 10, food: 8, gold: 10 }),
    }),
]);

const GEOLOGY_EVENT_BY_ID = Object.freeze(Object.fromEntries(GEOLOGY_EVENTS.map(entry => [entry.id, entry])));

// Underground finds are authored, not random flavour. Each one feeds a real
// stock or opens a decision, so a cave remains a long-term destination after
// its last chamber is mapped.
export const GEOLOGY_DEEP_FINDS = Object.freeze([
    Object.freeze({ id: 'ancient-forge', labelDe: 'Alte Schmiede', knowledge: 3, prestige: 2, good: 'tools', amount: 6, noteDe: 'Ein versiegelter Herd mit Schlacke und Werkzeugen: altes Handwerk, neu nutzbar.' }),
    Object.freeze({ id: 'drowned-library', labelDe: 'Versunkene Bibliothek', knowledge: 4, prestige: 2, good: 'knowledge', amount: 4, noteDe: 'Tontafeln und Karten in einer wassergefüllten Kammer; der Hof kann daraus lernen.' }),
    Object.freeze({ id: 'old-mine', labelDe: 'Alter Bergbau', knowledge: 2, prestige: 1, good: 'ore', amount: 12, noteDe: 'Ein vergessener Stollen mit noch tragenden Strecken und einem Rest Erz.' }),
    Object.freeze({ id: 'ritual-grotto', labelDe: 'Ritualgrotte', knowledge: 2, prestige: 3, good: 'luxury', amount: 3, noteDe: 'Zeichen an den Wänden und ein verschlossener Schrein: ein diplomatischer Anlass.' }),
    Object.freeze({ id: 'fossil-gallery', labelDe: 'Fossiliengalerie', knowledge: 3, prestige: 1, good: 'knowledge', amount: 2, noteDe: 'Eine ganze Wand aus Meeresfossilien; die Gelehrten können die Schichten datieren.' }),
    Object.freeze({ id: 'crystal-seam', labelDe: 'Kristallader', knowledge: 1, prestige: 2, good: 'luxury', amount: 5, noteDe: 'Klare Drusen in einer trockenen Kammer; begehrt am Hof und im Fernhandel.' }),
    Object.freeze({ id: 'underground-spring', labelDe: 'Unterirdische Quelle', knowledge: 2, prestige: 1, good: 'materials', amount: 8, noteDe: 'Ein klarer Bach in der Tiefe; Wasser für die Siedlung und ein Anlass für Streit.' }),
    Object.freeze({ id: 'sealed-vault', labelDe: 'Versiegelte Gruft', knowledge: 4, prestige: 4, good: 'luxury', amount: 2, noteDe: 'Ein verschlossener Raum mit alten Gaben; die Öffnung ist eine königliche Entscheidung.' }),
]);

const DEEP_FIND_BY_ID = Object.freeze(Object.fromEntries(GEOLOGY_DEEP_FINDS.map(entry => [entry.id, entry])));

// Quests are the bridge from a found thing to the rest of the realm. They are
// resolved by a real choice in the deck, not by a passive counter.
export const GEOLOGY_QUESTS = Object.freeze([
    Object.freeze({
        id: 'archive', labelDe: 'Das Gedächtnis unter der Erde',
        descriptionDe: 'Zwei unterirdische Funde liegen im Ledger. Der Hof, die Gilden und die Nachbarn wollen sie sehen.',
        target: 2, targetKind: 'discoveries',
        choices: Object.freeze([
            Object.freeze({ id: 'court', labelDe: 'DEM HOF ÜBERGEBEN', noteDe: 'Legitimität und Klerus gewinnen; die Gilden bleiben außen vor.' }),
            Object.freeze({ id: 'guilds', labelDe: 'DEN GILDEN ÜBERGEBEN', noteDe: 'Gold und Gildenvertrauen; der Hof verliert etwas Deutungshoheit.' }),
            Object.freeze({ id: 'envoys', labelDe: 'DEN NACHBARN ZEIGEN', noteDe: 'Ein diplomatischer Anlass; die Beziehung zum ersten Nachbarn steigt.' }),
        ]),
    }),
    Object.freeze({
        id: 'masterworks', labelDe: 'Meisterwerke aus eigener Erde',
        descriptionDe: 'Drei Betriebe sollen bis zur Werkstattkette ausgebaut sein.',
        target: 3, targetKind: 'workshops',
        choices: Object.freeze([
            Object.freeze({ id: 'crown', labelDe: 'FÜR DIE KRONE ARBEITEN', noteDe: 'Prestige und Werkzeuge für den Hof.' }),
            Object.freeze({ id: 'guilds', labelDe: 'DEN GILDEN FREIGEBEN', noteDe: 'Gold und Gildenvertrauen; der Hof erhält weniger.' }),
            Object.freeze({ id: 'army', labelDe: 'DIE GARNISON AUSRÜSTEN', noteDe: 'Waffen und Rüstung für die bestehende Armee.' }),
        ]),
    }),
    Object.freeze({
        id: 'tradeWeb', labelDe: 'Straßen, die bleiben',
        descriptionDe: 'Zwei laufende Fernhandelsverträge machen die Region unabhängiger von einzelnen Vorkommen.',
        target: 2, targetKind: 'contracts',
        choices: Object.freeze([
            Object.freeze({ id: 'renew', labelDe: 'VERTRÄGE VERLÄNGERN', noteDe: 'Gold und ein Preisfaktor für neue Verträge.' }),
            Object.freeze({ id: 'fortify', labelDe: 'STRASSEN SICHERN', noteDe: 'Baustoffe für den Ausbau und ein Sicherheitspolster.' }),
            Object.freeze({ id: 'envoys', labelDe: 'GESANDTE SCHICKEN', noteDe: 'Diplomatische Beziehung und Wissen.' }),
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
        bedrock: layers.length ? layers[layers.length - 1].labelDe : 'unbekannt',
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
    const phLabel = ph < 5.0 ? 'stark sauer' : ph < 5.8 ? 'sauer' : ph < 6.8 ? 'optimal'
        : ph < 7.6 ? 'neutral' : ph < 8.3 ? 'alkalisch' : 'stark alkalisch';
    const limiting = salinity > 34 ? 'Salz' : ph < 5.2 ? 'Säure'
        : compaction > 70 ? 'Verdichtung' : nitrogen < 30 ? 'Stickstoff'
            : humusPct < 0.9 ? 'Humus' : 'keine';
    const noteDe = limiting === 'Salz'
        ? 'Salzkruste hemmt die Keimung: Gips, Drainage und Auswaschung sind nötig.'
        : limiting === 'Säure'
            ? 'Saurer Boden: Kalk hebt den pH und öffnet die Nährstoffe.'
            : limiting === 'Verdichtung'
                ? 'Verdichteter Unterboden: Kompost, Gründüngung und Drainage lockern ihn.'
                : limiting === 'Stickstoff'
                    ? 'Stickstoffarm: Kompost und Gründüngung tragen den nächsten Ertrag.'
                    : limiting === 'Humus'
                        ? 'Wenig Humus: der Boden speichert kaum Wasser und Nährstoffe.'
                        : 'Die Bodenchemie ist im guten Bereich; Fruchtfolge hält sie dort.';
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
    const chamberLabels = ['Eingangshalle', 'Gang', 'Kammer', 'Schacht', 'Dom', 'Wasserstelle', 'Schluf'];
    let lengthM = 0;
    const chambers = [];
    for (let index = 0; index < chamberCount; index++) {
        const segment = 8 + Math.round(unit(seed, x, y, 140 + index) * 46);
        lengthM += segment;
        const findId = kind.finds[Math.floor(unit(seed, x, y, 160 + index) * kind.finds.length) % kind.finds.length];
        chambers.push({
            index,
            labelDe: chamberLabels[index] || 'Kammer ' + (index + 1),
            depthM: Math.round(kind.minDepthM + unit(seed, x, y, 170 + index)
                * Math.max(1, kind.maxDepthM - kind.minDepthM)),
            lengthM: segment,
            hazard: round(clamp(kind.hazard + unit(seed, x, y, 180 + index) * 0.18, 0.05, 0.95), 2),
            find: MINERAL_BY_ID[findId] ? findId : null,
            findLabelDe: MINERAL_BY_ID[findId]?.labelDe || 'kein Fund',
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
            ? 'Erstarrte Lavaröhre: trocken, großräumig, aber dünne Decke.'
            : kind.id === 'cavern'
                ? 'Weite Kalkhalle: eindrucksvoll, aber eine Gründung darüber braucht Pfähle.'
                : kind.id === 'sinkhole'
                    ? 'Erdfall über einer Kluft: Wasser verschwindet, der Baugrund Sackung.'
                    : kind.id === 'fissure'
                        ? 'Tiefe Kluft: kein begehbarer Gang, aber ein ernster Gründungshinweis.'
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
        ? 'Tiefgründung auf Pfählen'
        : foundation === 'broad-footing'
            ? 'Breite Fundamentplatte'
            : 'Flaches Streifenfundament';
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
            formation: topFormation?.labelDe || '',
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
