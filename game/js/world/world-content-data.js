// Prompt 7 — world content catalogues.
//
// Every entry here is deterministic data, not a second terrain generator. The
// existing height/moisture/temperature field and biome classifier stay the
// single source of ground truth; this file only names regional variants,
// wonders, human traces, settlement archetypes and knowledge tiers layered on
// top of that field. All tables are frozen so a presentation pass can read
// them without copying.

export const FRONTIER_CHUNK_TILES = 32;   // one frontier chunk is 32 x 32 tiles
// A region is 2 x 2 frontier chunks (four 32-tile chunks) = 64 x 64 tiles.
export const REGION_CHUNKS = 2;
export const REGION_TILES = REGION_CHUNKS * FRONTIER_CHUNK_TILES; // 64 tiles per side, 4096 tiles per region

// ── 29 regional landscape variants ──────────────────────────────────────────
// `biomes` are the base classifier names that may host the variant.
// `where` narrows by height above sea (h), moisture (m), temperature (t),
// river/lake strength, climate id and lowland (close to sea level).
// `tint` is a palette wash mixed over the baked ground of frontier tiles only.
export const LANDSCAPE_VARIETIES = Object.freeze([
    { id: "old-broadleaf", label: "Old Broadleaf Forests", group: "forest", biomes: ["forest", "dense-forest"], climates: ["temperate", "mediterranean", "enchanted", "coastal", "swamp"], where: { m: [0.44, 0.8], t: [0.36, 0.64] }, weight: 3, tint: [66, 108, 48], wash: 0.17, ecology: { soil: 4, water: 3, timber: 5, forage: 4, game: 4, hazard: 1 }, trait: "Ancient crowns, deep leaf litter and rich forage." },
    { id: "ancient-conifer", label: "Ancient Conifer Forests", group: "forest", biomes: ["taiga", "forest", "snow"], climates: ["northern", "taiga", "mountain", "snow", "temperate"], where: { t: [0.14, 0.46] }, weight: 3, tint: [42, 82, 66], wash: 0.18, ecology: { soil: 2, water: 2, timber: 5, forage: 2, game: 3, hazard: 1 }, trait: "Old spruce and fir with resin, game and winter shelter." },
    { id: "light-mixed", label: "Light Mixed Woodlands", group: "forest", biomes: ["forest", "meadow"], climates: ["temperate", "mediterranean", "enchanted", "coastal", "savanna", "mountain"], where: { m: [0.38, 0.64] }, weight: 2, tint: [160, 172, 116], wash: 0.14, ecology: { soil: 4, water: 3, timber: 4, forage: 4, game: 4, hazard: 0 }, trait: "Open canopy, glades and easy passage for carts." },
    { id: "dense-jungle", label: "Dense Primeval Jungles", group: "forest", biomes: ["dense-forest", "forest", "swamp"], climates: ["tropical", "savanna", "enchanted"], where: { m: [0.48, 1], t: [0.58, 1] }, weight: 3, tint: [32, 108, 52], wash: 0.19, ecology: { soil: 3, water: 5, timber: 5, forage: 5, game: 5, hazard: 3 }, trait: "Layered giants, rare plants and hidden clearings." },
    { id: "montane-forest", label: "Montane Forests", group: "highland", biomes: ["forest", "taiga", "dense-forest"], climates: ["mountain", "temperate", "northern", "taiga", "snow", "tropical", "enchanted"], where: { h: [0.16, 0.5] }, weight: 3, tint: [44, 88, 72], wash: 0.17, ecology: { soil: 2, water: 3, timber: 5, forage: 3, game: 3, hazard: 2 }, trait: "Slope-hardy timber and cool mountain streams." },
    { id: "alpine-meadow", label: "Alpine Meadows", group: "highland", biomes: ["meadow", "tundra"], climates: ["mountain", "snow", "temperate", "northern", "tundra", "enchanted"], where: { h: [0.2, 0.62] }, weight: 2, tint: [176, 192, 92], wash: 0.16, ecology: { soil: 3, water: 3, timber: 1, forage: 5, game: 3, hazard: 1 }, trait: "Short summer grass, medicinal herbs and grazing." },
    { id: "subalpine", label: "Subalpine Zones", group: "highland", biomes: ["taiga", "tundra", "rock", "meadow"], climates: ["mountain", "snow", "northern", "taiga", "tundra", "volcanic"], where: { h: [0.27, 0.72], t: [0.1, 0.5] }, weight: 3, tint: [100, 112, 122], wash: 0.16, ecology: { soil: 2, water: 2, timber: 3, forage: 3, game: 2, hazard: 2 }, trait: "Krummholz, scree and a short growing season." },
    { id: "high-plateau", label: "High Plateaus", group: "highland", biomes: ["meadow", "steppe", "rock", "tundra"], climates: ["mountain", "arid", "savanna", "tundra", "volcanic", "snow", "mediterranean"], where: { h: [0.22, 0.48] }, weight: 2, tint: [156, 128, 84], wash: 0.15, ecology: { soil: 2, water: 1, timber: 1, forage: 3, game: 2, hazard: 2 }, trait: "Wide dry tablelands, wind-swept grass and stone." },
    { id: "jagged-mountains", label: "Jagged Mountains", group: "highland", biomes: ["rock", "snow", "taiga"], climates: ["mountain", "snow", "northern", "volcanic", "arid", "tundra"], where: { h: [0.38, 1] }, weight: 3, tint: [112, 110, 122], wash: 0.18, ecology: { soil: 1, water: 1, timber: 1, forage: 1, game: 1, hazard: 4 }, trait: "Serrated ridges, ore veins and dangerous passes." },
    { id: "rolling-hills", label: "Rolling Hill Country", group: "grassland", biomes: ["meadow", "forest"], climates: ["temperate", "mediterranean", "enchanted", "coastal", "savanna", "mountain"], where: { h: [0.03, 0.24] }, weight: 2, tint: [150, 158, 62], wash: 0.14, ecology: { soil: 4, water: 3, timber: 3, forage: 4, game: 3, hazard: 0 }, trait: "Gentle ridges, orchards, pasture and good roads." },
    { id: "river-valley", label: "River Valleys", group: "water", biomes: ["meadow", "forest", "dense-forest", "steppe"], climates: ["temperate", "tropical", "savanna", "enchanted", "mediterranean", "arid", "mountain", "coastal"], where: { river: 0.04, h: [0.01, 0.3] }, weight: 5, tint: [80, 152, 132], wash: 0.17, ecology: { soil: 5, water: 5, timber: 3, forage: 4, game: 4, hazard: 1 }, trait: "Fertile banks, silt, fish and natural crossings." },
    { id: "lake-district", label: "Lake Districts", group: "water", biomes: ["meadow", "forest", "swamp", "beach"], climates: ["temperate", "northern", "mountain", "enchanted", "coastal", "tropical", "snow", "swamp"], where: { lake: 0.08, h: [0.01, 0.28] }, weight: 5, tint: [76, 134, 166], wash: 0.16, ecology: { soil: 4, water: 5, timber: 3, forage: 4, game: 4, hazard: 1 }, trait: "Glacial lakes, reedy shallows, fisheries and islets." },
    { id: "moorlands", label: "Moorlands", group: "wetland", biomes: ["swamp", "meadow", "tundra"], climates: ["swamp", "northern", "tundra", "temperate", "coastal", "snow", "mountain"], where: { m: [0.58, 1] }, weight: 3, tint: [104, 92, 78], wash: 0.18, ecology: { soil: 2, water: 5, timber: 1, forage: 2, game: 2, hazard: 3 }, trait: "Peat, heather, mist and treacherous bog." },
    { id: "mangroves", label: "Mangrove Swamps", group: "coast", biomes: ["swamp", "dense-forest", "beach"], climates: ["tropical", "savanna", "enchanted"], where: { lowland: 0.06, m: [0.42, 1], t: [0.56, 1] }, weight: 5, tint: [66, 108, 72], wash: 0.18, ecology: { soil: 2, water: 5, timber: 3, forage: 3, game: 4, hazard: 2 }, trait: "Tangled roots, tidal creeks and nurseries of fish." },
    { id: "salt-marshes", label: "Salt Marshes", group: "coast", biomes: ["swamp", "beach", "meadow"], climates: ["coastal", "temperate", "arid", "mediterranean", "savanna", "northern"], where: { lowland: 0.055, m: [0.5, 1] }, weight: 3, tint: [146, 142, 116], wash: 0.16, ecology: { soil: 2, water: 5, timber: 0, forage: 2, game: 4, hazard: 2 }, trait: "Brine pools, salt pans, reeds and seabirds." },
    { id: "dunefields", label: "Dune Fields", group: "arid", biomes: ["beach", "desert", "steppe"], climates: ["arid", "coastal", "savanna", "mediterranean", "tropical"], where: { lowland: 0.09, t: [0.5, 1], m: [0, 0.5] }, weight: 3, tint: [204, 168, 100], wash: 0.18, ecology: { soil: 1, water: 1, timber: 0, forage: 1, game: 1, hazard: 3 }, trait: "Shifting sand, wind ridges and scarce water." },
    { id: "desert-oases", label: "Desert Oases", group: "arid", biomes: ["desert", "steppe"], climates: ["arid", "savanna", "tropical"], where: { m: [0.3, 1], h: [0.01, 0.2] }, weight: 5, tint: [86, 140, 80], wash: 0.19, ecology: { soil: 4, water: 4, timber: 1, forage: 4, game: 2, hazard: 1 }, trait: "Palm hollows, springs and a lifeline for caravans." },
    { id: "rocky-desert", label: "Rocky Deserts", group: "arid", biomes: ["desert", "rock", "steppe"], climates: ["arid", "savanna", "volcanic"], where: { t: [0.5, 1], m: [0, 0.34] }, weight: 3, tint: [172, 122, 86], wash: 0.17, ecology: { soil: 1, water: 0, timber: 0, forage: 0, game: 1, hazard: 3 }, trait: "Gravel plains, mesas, salt crust and mineral seams." },
    { id: "steppes", label: "Steppes", group: "grassland", biomes: ["steppe", "meadow"], climates: ["savanna", "arid", "temperate", "mediterranean", "mountain", "coastal"], where: { m: [0.3, 0.52], t: [0.4, 0.68] }, weight: 3, tint: [176, 158, 80], wash: 0.16, ecology: { soil: 3, water: 1, timber: 0, forage: 4, game: 3, hazard: 1 }, trait: "Open grass sea, horse pasture and long sight lines." },
    { id: "savannas", label: "Savannas", group: "grassland", biomes: ["steppe", "meadow"], climates: ["savanna", "tropical"], where: { t: [0.58, 1], m: [0.3, 0.58] }, weight: 3, tint: [190, 152, 68], wash: 0.17, ecology: { soil: 3, water: 1, timber: 1, forage: 4, game: 5, hazard: 2 }, trait: "Tall golden grass, flat acacias and great herds." },
    { id: "tundras", label: "Tundras", group: "cold", biomes: ["tundra", "taiga"], climates: ["tundra", "northern", "snow", "mountain"], where: { t: [0.08, 0.3] }, weight: 3, tint: [128, 136, 118], wash: 0.16, ecology: { soil: 1, water: 3, timber: 1, forage: 2, game: 3, hazard: 2 }, trait: "Lichen, berry shrubs and frozen ground." },
    { id: "ice-fields", label: "Ice Fields", group: "cold", biomes: ["snow", "tundra", "rock"], climates: ["snow", "tundra", "northern", "mountain", "taiga"], where: { cold: true }, weight: 4, tint: [196, 214, 230], wash: 0.18, ecology: { soil: 0, water: 2, timber: 0, forage: 0, game: 1, hazard: 4 }, trait: "Blue crevasses, snowfields and killing cold." },
    { id: "volcanic-fields", label: "Volcanic Fields", group: "volcanic", biomes: ["rock", "steppe", "tundra", "desert", "meadow"], climates: ["volcanic"], where: { h: [0.06, 1] }, weight: 4, tint: [104, 72, 62], wash: 0.19, ecology: { soil: 2, water: 0, timber: 0, forage: 1, game: 1, hazard: 5 }, trait: "Basalt, ash, cinders and fertile lava soil." },
    { id: "geothermal-regions", label: "Geothermal Regions", group: "volcanic", biomes: ["rock", "meadow", "tundra", "steppe"], climates: ["volcanic", "mountain", "snow", "northern", "tropical", "arid"], where: { h: [0.01, 0.36], geo: true }, weight: 3, tint: [148, 118, 88], wash: 0.17, ecology: { soil: 2, water: 3, timber: 1, forage: 2, game: 2, hazard: 3 }, trait: "Steam vents, hot springs, sulphur and warm ground." },
    { id: "island-worlds", label: "Island Worlds", group: "coast", biomes: ["meadow", "forest", "beach", "dense-forest"], climates: ["coastal", "tropical", "temperate", "mediterranean", "savanna", "northern", "enchanted"], where: { lowland: 0.05, island: true }, weight: 3, tint: [108, 166, 128], wash: 0.15, ecology: { soil: 3, water: 5, timber: 3, forage: 3, game: 3, hazard: 1 }, trait: "Close horizons, sheltered coves and sea birds." },
    { id: "fjords", label: "Fjords", group: "coast", biomes: ["rock", "snow", "taiga", "forest", "beach"], climates: ["northern", "mountain", "snow", "coastal", "taiga"], where: { lowland: 0.09, h: [0.01, 0.3], cold: true }, weight: 3, tint: [64, 106, 130], wash: 0.18, ecology: { soil: 1, water: 5, timber: 2, forage: 2, game: 3, hazard: 3 }, trait: "Deep cold inlets, sheer walls and narrow shelves." },
    { id: "cliff-coasts", label: "Cliff Coasts", group: "coast", biomes: ["rock", "beach", "meadow"], climates: ["coastal", "mediterranean", "temperate", "northern", "mountain", "enchanted"], where: { lowland: 0.06, h: [0.025, 0.3] }, weight: 3, tint: [118, 124, 146], wash: 0.16, ecology: { soil: 1, water: 5, timber: 1, forage: 2, game: 3, hazard: 2 }, trait: "White cliffs, sea stacks and hidden coves." },
    { id: "tropical-coasts", label: "Tropical Coasts", group: "coast", biomes: ["beach", "dense-forest", "swamp", "meadow"], climates: ["tropical", "savanna", "enchanted"], where: { lowland: 0.06, t: [0.56, 1] }, weight: 4, tint: [100, 174, 140], wash: 0.16, ecology: { soil: 3, water: 5, timber: 3, forage: 4, game: 4, hazard: 2 }, trait: "Pale sand, palms, lagoons and warm shallows." },
    { id: "fertile-floodplains", label: "Fertile Floodplains", group: "wetland", biomes: ["meadow", "forest", "swamp"], climates: ["temperate", "tropical", "savanna", "enchanted", "mediterranean", "arid", "coastal", "mountain"], where: { lowland: 0.1, m: [0.5, 1] }, weight: 3, tint: [124, 150, 64], wash: 0.16, ecology: { soil: 5, water: 5, timber: 2, forage: 5, game: 4, hazard: 2 }, trait: "Fresh silt, reed beds and the best farmland." }
]);

export const LANDSCAPE_COUNT = LANDSCAPE_VARIETIES.length; // 29
export const LANDSCAPE_INDEX_BY_ID = Object.freeze(new Map(LANDSCAPE_VARIETIES.map((entry, index) => [entry.id, index])));
export const LANDSCAPE_TINT_FLAT = (() => {
    const flat = new Float32Array(LANDSCAPE_VARIETIES.length * 3);
    LANDSCAPE_VARIETIES.forEach((entry, index) => {
        flat[index * 3] = entry.tint[0];
        flat[index * 3 + 1] = entry.tint[1];
        flat[index * 3 + 2] = entry.tint[2];
    });
    return flat;
})();

// ── 16 natural wonders ──────────────────────────────────────────────────────
export const NATURAL_WONDERS = Object.freeze([
    { id: "great-waterfall", label: "Great Waterfall", biomes: ["forest", "dense-forest", "meadow", "rock"], where: { river: 0.1, h: [0.06, 0.42] }, reward: { food: 24, gold: 14 }, unlock: { id: "water-mills", label: "Water Mill Plans" }, insight: 3, lore: "A river throws itself over a mossy lip into a basin of white spray. The roar carries for miles." },
    { id: "monumental-massif", label: "Monumental Massif", biomes: ["rock", "snow", "tundra"], where: { h: [0.34, 1] }, reward: { stone: 36, gold: 10 }, unlock: { id: "high-quarries", label: "High Quarry Maps" }, insight: 3, lore: "A single stone giant rises above its range, its shoulders wrapped in cloud." },
    { id: "wondrous-lake", label: "Wondrous Lake", biomes: ["meadow", "forest", "swamp", "beach"], where: { lake: 0.14 }, reward: { food: 28, gold: 12 }, unlock: { id: "deep-fishery", label: "Deep Fishery Rights" }, insight: 3, lore: "Still, deep water holds a colour no sky owns. Fish crowd the reeds at dusk." },
    { id: "vast-cave-system", label: "Vast Cave System", biomes: ["rock", "steppe", "desert", "forest", "meadow"], where: { h: [0.06, 0.62] }, reward: { stone: 22, gold: 20 }, unlock: { id: "deep-mines", label: "Deep Mine Shafts" }, insight: 4, lore: "A cold breath leaves a black mouth in the hillside. Passages run far into the dark." },
    { id: "primordial-grove", label: "Primordial Grove", biomes: ["forest", "dense-forest", "taiga"], where: { m: [0.44, 1] }, reward: { wood: 34, food: 10 }, unlock: { id: "sacred-timber", label: "Sacred Timber Charter" }, insight: 3, lore: "Trees older than any crown stand so wide that three people cannot join hands around them." },
    { id: "hidden-valley", label: "Hidden Valley", biomes: ["meadow", "forest", "tundra"], where: { h: [0.04, 0.36] }, reward: { food: 26, wood: 14 }, unlock: { id: "sheltered-haven", label: "Sheltered Haven Site" }, insight: 3, lore: "Sheer walls open into a green hollow with water, game and no wind." },
    { id: "stone-arch", label: "Natural Stone Arch", biomes: ["rock", "desert", "steppe", "beach"], where: { h: [0.03, 0.5] }, reward: { stone: 24, gold: 10 }, unlock: { id: "arch-survey", label: "Arch Survey Notes" }, insight: 3, lore: "Wind and time have carved a bridge of stone that frames the horizon." },
    { id: "crystal-formation", label: "Rare Crystal Formation", biomes: ["rock", "snow", "tundra", "desert"], where: { h: [0.12, 0.8] }, reward: { gold: 32, stone: 8 }, unlock: { id: "crystal-lore", label: "Crystal Lore" }, insight: 5, lore: "Columns of clear mineral catch the light far below ground and sing faintly in the wind." },
    { id: "hot-springs", label: "Hot Springs", biomes: ["rock", "meadow", "tundra", "snow", "taiga"], where: { geo: true }, reward: { food: 18, gold: 18 }, unlock: { id: "healing-waters", label: "Healing Waters" }, insight: 4, lore: "Steaming terraces of warm mineral water sit ringed by pale stone." },
    { id: "geothermal-field", label: "Geothermal Field", biomes: ["rock", "steppe", "tundra", "desert"], where: { geo: true, h: [0.01, 0.4] }, reward: { stone: 18, gold: 22 }, unlock: { id: "geothermal-works", label: "Geothermal Works" }, insight: 4, lore: "Vents hiss through yellow crust. The ground itself is warm enough to dry timber." },
    { id: "wonder-archipelago", label: "Wonder Archipelago", biomes: ["beach", "meadow", "forest", "dense-forest"], where: { lowland: 0.045, island: true }, reward: { food: 22, gold: 22 }, unlock: { id: "sea-lanes", label: "Sea Lane Charts" }, insight: 4, lore: "A chain of green islets rings a sheltered lagoon like stepping stones." },
    { id: "volcano-crater", label: "Ancient Volcano Crater", biomes: ["rock", "tundra", "steppe", "snow", "meadow"], where: { h: [0.2, 1] }, reward: { stone: 30, gold: 16 }, unlock: { id: "obsidian-trade", label: "Obsidian Trade" }, insight: 4, lore: "A broken caldera holds a dark lake and glassy black stone." },
    { id: "river-delta", label: "Great River Delta", biomes: ["swamp", "meadow", "beach", "dense-forest"], where: { river: 0.06, lowland: 0.07 }, reward: { food: 34, gold: 12 }, unlock: { id: "delta-farms", label: "Delta Farmsteads" }, insight: 4, lore: "The river splits into a hundred channels and builds new land with every flood." },
    { id: "mysterious-moor", label: "Mysterious Moor", biomes: ["swamp", "meadow", "tundra"], where: { m: [0.62, 1] }, reward: { wood: 16, gold: 18 }, unlock: { id: "peat-works", label: "Peat Works" }, insight: 4, lore: "Mist hangs over black pools. Will-o-wisps and old offerings mark the safe paths." },
    { id: "rare-resource-region", label: "Rare Resource Outcrop", biomes: ["rock", "desert", "steppe", "tundra", "snow"], where: { h: [0.08, 0.8] }, reward: { stone: 20, gold: 26 }, unlock: { id: "rich-prospecting", label: "Rich Prospecting" }, insight: 4, lore: "Bright seams break the surface: iron, copper and stranger metals in one place." },
    { id: "wildlife-habitat", label: "Great Wildlife Habitat", biomes: ["forest", "meadow", "steppe", "dense-forest", "taiga"], where: { m: [0.34, 1] }, reward: { food: 30, gold: 8 }, unlock: { id: "royal-game-wardens", label: "Royal Game Wardens" }, insight: 3, lore: "Herds, predators and rare birds share one rich range. This is the land's living heart." }
]);

// ── 20 human traces ─────────────────────────────────────────────────────────
export const HUMAN_TRACES = Object.freeze([
    { id: "abandoned-village", label: "Abandoned Village", reward: { food: 14, wood: 12 }, risk: 1, unlock: { id: "old-fields", label: "Old Field Rotation" }, lore: "Empty cottages, a choked well and fields gone to seed. Someone left in a hurry." },
    { id: "castle-ruin", label: "Old Castle Ruin", reward: { stone: 20, gold: 12 }, risk: 2, unlock: { id: "masonry-lore", label: "Masonry Lore" }, lore: "A broken keep keeps watch over the valley. Cellars and a collapsed stair remain." },
    { id: "fortress", label: "Frontier Fortress", reward: { stone: 16, gold: 10 }, risk: 3, unlock: { id: "fortification-plans", label: "Fortification Plans" }, lore: "Thick walls and a dry moat were built to hold this pass. The garrison is gone." },
    { id: "watchtower", label: "Watchtower", reward: { gold: 8, food: 8 }, risk: 1, unlock: { id: "signal-network", label: "Signal Network" }, lore: "A narrow tower with a brass signal mirror still set toward the old border." },
    { id: "trading-post", label: "Old Trading Post", reward: { gold: 18, food: 8 }, risk: 1, unlock: { id: "caravan-contract", label: "Caravan Contract" }, lore: "Ledgers, empty store rooms and wheel ruts leading in four directions." },
    { id: "forgotten-mine", label: "Forgotten Mine", reward: { stone: 18, gold: 14 }, risk: 2, unlock: { id: "mine-shafts", label: "Timbered Mine Shafts" }, lore: "A timbered adit follows a rich seam. The rails stop where the water starts." },
    { id: "abandoned-quarry", label: "Abandoned Quarry", reward: { stone: 24 }, risk: 1, unlock: { id: "dressed-stone", label: "Dressed Stone Cutting" }, lore: "Half-cut blocks wait beside the sheer quarry face, dressed and ready to move." },
    { id: "old-kingdom-ruins", label: "Ruins of an Old Kingdom", reward: { gold: 24, stone: 14 }, risk: 3, unlock: { id: "crown-legacy", label: "Crown Legacy" }, lore: "Fallen columns, a paved forum and boundary inscriptions from a vanished realm." },
    { id: "old-road", label: "Old Highway", reward: { food: 10, gold: 8 }, risk: 0, unlock: { id: "road-charter", label: "Road Charter" }, lore: "Stone kerbs and a wide bed run straight across the country, still sound after ages." },
    { id: "ruined-bridge", label: "Ruined Bridge", reward: { wood: 12, stone: 12 }, risk: 1, unlock: { id: "bridge-engineering", label: "Bridge Engineering" }, lore: "Two piers and a broken arch mark an old crossing. The abutments can be reused." },
    { id: "pilgrimage-site", label: "Pilgrimage Site", reward: { gold: 14, food: 8 }, risk: 1, unlock: { id: "pilgrim-road", label: "Pilgrim Road" }, lore: "Worn steps and votive ribbons lead to a spring or a stone said to grant safe passage." },
    { id: "monastery", label: "Old Monastery", reward: { food: 12, gold: 16 }, risk: 1, unlock: { id: "scriptorium", label: "Scriptorium Copying" }, lore: "A cloister garden still bears fruit beside a library of patient chronicles." },
    { id: "shrine", label: "Roadside Shrine", reward: { gold: 8, food: 8 }, risk: 0, unlock: { id: "local-blessing", label: "Local Blessing" }, lore: "A small carved niche with fresh offerings. Travellers leave a coin for good weather." },
    { id: "monument", label: "Ancient Monument", reward: { stone: 14, gold: 12 }, risk: 1, unlock: { id: "chronicle-stone", label: "Chronicle Stone" }, lore: "A standing stone carved with kings, rivers and victories that no book remembers." },
    { id: "graveyard", label: "Old Graveyard", reward: { gold: 10, food: 6 }, risk: 2, unlock: { id: "ancestor-records", label: "Ancestor Records" }, lore: "Weathered markers record names, trades and plagues. The ground is quiet but not empty." },
    { id: "battlefield", label: "Old Battlefield", reward: { gold: 16, stone: 12 }, risk: 3, unlock: { id: "war-archive", label: "War Archive" }, lore: "Broken blades and shield bosses litter the turf. Ravens keep watch on the cairn." },
    { id: "boundary-stone", label: "Old Boundary Stone", reward: { stone: 8, gold: 8 }, risk: 0, unlock: { id: "border-survey", label: "Border Survey" }, lore: "A carved marker where two old claims met. The line is still visible in the hedgerows." },
    { id: "sunken-settlement", label: "Sunken Settlement", reward: { food: 14, gold: 16 }, risk: 2, unlock: { id: "drowned-archive", label: "Drowned Archive" }, lore: "Roof beams and wall footings emerge from the shallows after a dry year." },
    { id: "hidden-camp", label: "Hidden Camp", reward: { food: 14, gold: 10 }, risk: 2, unlock: { id: "forest-tracks", label: "Forest Tracks" }, lore: "A screened fire pit, cached supplies and a trail that avoids the road." },
    { id: "abandoned-harbor", label: "Abandoned Harbor", reward: { gold: 18, food: 14 }, risk: 1, unlock: { id: "harbor-charter", label: "Harbor Charter" }, lore: "A stone quay, rotted piles and a warehouse with a sound roof over grey water." }
]);

// ── 11 settlement and culture archetypes ────────────────────────────────────
export const SETTLEMENT_TYPES = Object.freeze([
    { id: "small-village", label: "Small Village", biomes: ["meadow", "forest", "steppe"], terrain: "Open meadow or forest edge", water: "Well or small stream", resources: "Grain, garden produce, timber", climate: "Mild to temperate", trade: "Local cart track", access: "Easy", dangers: "Weather, small raids", population: [60, 240], culture: "Folk of the Green", economy: "Farming and cottage crafts" },
    { id: "trading-town", label: "Trading Town", biomes: ["meadow", "steppe", "forest"], terrain: "River crossing or road junction", water: "River ford or wells", resources: "Cloth, salt, tools, grain", climate: "Temperate or warm", trade: "Caravan roads and a market", access: "Easy", dangers: "Bandits, price shocks", population: [600, 2600], culture: "Freeburghers", economy: "Commerce and workshops" },
    { id: "fortified-city", label: "Fortified City", biomes: ["meadow", "rock", "forest"], terrain: "High ground above a crossing", water: "Cisterns and a river", resources: "Garrison stores, metalwork, grain", climate: "Any temperate", trade: "Tolls and war supply", access: "Guarded gates", dangers: "Sieges, intrigue", population: [1500, 6000], culture: "Marchlanders", economy: "Garrison, guilds and trade" },
    { id: "mining-settlement", label: "Mining Settlement", biomes: ["rock", "tundra", "desert", "snow"], terrain: "Rocky hills and outcrops", water: "Mountain spring or hauled water", resources: "Iron, copper, stone, coal", climate: "Cold or dry highlands", trade: "Ore wagons", access: "Hard, narrow paths", dangers: "Cave-ins, collapse, cold", population: [180, 900], culture: "Deepdelvers", economy: "Mining and smelting" },
    { id: "fishing-village", label: "Fishing Village", biomes: ["beach", "swamp", "meadow"], terrain: "Sheltered shore or lake bank", water: "Open water and tidal flats", resources: "Fish, salt, reeds, boats", climate: "Coastal or lake-mild", trade: "Coastal boat traffic", access: "Water or shore path", dangers: "Storms, floods", population: [80, 420], culture: "Shorefolk", economy: "Fishing and boat building" },
    { id: "harbor-city", label: "Harbor City", biomes: ["beach", "meadow"], terrain: "Deep natural harbour", water: "Sea, wells and cisterns", resources: "Imported goods, salt, ships", climate: "Coastal", trade: "Sea lanes and customs", access: "Best by sea", dangers: "Pirates, storm surge", population: [900, 5000], culture: "Saltwind League", economy: "Maritime trade and shipyards" },
    { id: "border-fortress", label: "Border Fortress", biomes: ["rock", "meadow", "tundra", "steppe"], terrain: "Pass, ford or ridge", water: "Rain cisterns", resources: "Arms, fodder, signal wood", climate: "Exposed", trade: "Garrison supply only", access: "Controlled pass", dangers: "Invasion, frontier raids", population: [220, 900], culture: "Watchbound", economy: "Garrison and tolls" },
    { id: "nomadic-community", label: "Nomadic Community", biomes: ["steppe", "desert", "tundra", "savanna"], terrain: "Open grass, sand or tundra", water: "Seasonal springs and wells", resources: "Herds, hides, felt, salt", climate: "Dry or extreme", trade: "Seasonal fairs", access: "Open country", dangers: "Drought, blizzards, raiders", population: [40, 220], culture: "Star-Riders", economy: "Herding and caravan escort" },
    { id: "mountain-settlement", label: "Isolated Mountain Settlement", biomes: ["rock", "taiga", "snow", "tundra"], terrain: "Terraced shelf in the highlands", water: "Glacier melt stream", resources: "Herbs, cheese, timber, ore", climate: "Cold and clear", trade: "One mule track", access: "Hard, weather-bound", dangers: "Avalanche, isolation", population: [50, 260], culture: "Highland Clans", economy: "Pasture, herbs and mining" },
    { id: "religious-center", label: "Religious Center", biomes: ["meadow", "forest", "rock", "desert"], terrain: "Sacred hill, spring or grove", water: "Holy spring or cistern", resources: "Offerings, books, medicine", climate: "Mild or meditative", trade: "Pilgrim traffic", access: "Pilgrim road", dangers: "Schism, pilgrimage crowds", population: [150, 800], culture: "Order of the Lantern", economy: "Pilgrimage, copying and healing" },
    { id: "regional-capital", label: "Regional Capital", biomes: ["meadow", "forest", "steppe"], terrain: "Broad fertile basin on a river", water: "River and aqueduct source", resources: "All regional goods and taxes", climate: "Favourable", trade: "Road hub and river port", access: "Best in the region", dangers: "Court intrigue, plague, siege", population: [2000, 9000], culture: "Crown Province", economy: "Administration, trade and industry" }
]);

// ── six persistent knowledge / fog tiers ────────────────────────────────────
export const KNOWLEDGE_TIERS = Object.freeze([
    { id: "unknown", label: "Unknown", fog: [10, 18, 10, 255], hint: "Opaque fog. No route, site or terrain is known here." },
    { id: "farKnown", label: "Far-Known", fog: [10, 18, 10, 150], hint: "Charts and rumours show the outline, not the ground." },
    { id: "seen", label: "Once Seen", fog: [10, 18, 10, 0], hint: "The ground was surveyed once. It stays on the map after chunks unload." },
    { id: "visible", label: "Currently Visible", fog: [10, 18, 10, 0], hint: "Inside the royal survey circle right now." },
    { id: "observed", label: "Long Observed", fog: [26, 34, 22, 10], hint: "A watch is kept on the region. Its sites and routes are charted." },
    { id: "scouted", label: "Scouted", fog: [26, 34, 22, 0], hint: "A scout has walked the region. All sites and hidden paths are revealed." }
]);

export const KNOWLEDGE_TIER_BY_ID = Object.freeze(new Map(KNOWLEDGE_TIERS.map(tier => [tier.id, tier])));

// ── name and culture material ───────────────────────────────────────────────
export const REGION_NAME_PARTS = Object.freeze({
    first: ["Alder", "Ash", "Barrow", "Bright", "Cold", "Dawn", "Dun", "Elder", "Fen", "Gale", "Grey", "Hart", "Hollow", "Iron", "Kings", "Lark", "Mist", "North", "Oak", "Raven", "Red", "Salt", "Silver", "Stone", "Thorn", "Vale", "West", "Wolf", "Wyrm", "Yew"],
    second: ["march", "wood", "vale", "reach", "fell", "moor", "strand", "water", "crag", "field", "ford", "glen", "haven", "ridge", "shore", "stead", "watch", "weald", "cliff", "downs"]
});
export const CULTURES = Object.freeze(["Folk of the Green", "Freeburghers", "Marchlanders", "Deepdelvers", "Shorefolk", "Saltwind League", "Watchbound", "Star-Riders", "Highland Clans", "Order of the Lantern", "Crown Province"]);
export const SETTLEMENT_NAME_PREFIX = Object.freeze(["Ald", "Bram", "Cald", "Dun", "Eld", "Fen", "Gorm", "Harrow", "Ild", "Jor", "Keld", "Lorn", "Mor", "Nor", "Orin", "Pel", "Quen", "Rav", "Soren", "Tarn", "Ul", "Vard", "Wen", "Yor"]);
export const SETTLEMENT_NAME_SUFFIX = Object.freeze(["ford", "holm", "stead", "wick", "gate", "mere", "burg", "ton", "hollow", "reach", "haven", "cairn"]);
export const ROUTE_NAMES = Object.freeze(["Old Kings Road", "Salt Cart Track", "Pilgrim Way", "River Ford Road", "Herders' Pass", "Timber Haul", "Caravan Spur", "Moor Causeway", "Copper Trail", "Cliff Stair"]);
// Each regional landscape hosts a themed set of natural wonders. A wonder in
// this list may appear on that landscape even when the local sample alone
// lacks the terrain signal (a river valley has water, a volcanic field is
// geothermal, an island world is coastal).
export const WONDER_LANDSCAPE_AFFINITY = Object.freeze({
    "old-broadleaf": Object.freeze(["primordial-grove", "great-waterfall", "mysterious-moor", "wildlife-habitat", "hidden-valley"]),
    "ancient-conifer": Object.freeze(["primordial-grove", "crystal-formation", "hot-springs", "wildlife-habitat", "hidden-valley"]),
    "light-mixed": Object.freeze(["wildlife-habitat", "hidden-valley", "great-waterfall", "stone-arch", "primordial-grove"]),
    "dense-jungle": Object.freeze(["great-waterfall", "vast-cave-system", "primordial-grove", "wildlife-habitat", "river-delta"]),
    "montane-forest": Object.freeze(["great-waterfall", "vast-cave-system", "monumental-massif", "crystal-formation", "hidden-valley"]),
    "alpine-meadow": Object.freeze(["hidden-valley", "crystal-formation", "hot-springs", "monumental-massif", "wildlife-habitat"]),
    "subalpine": Object.freeze(["crystal-formation", "monumental-massif", "hot-springs", "vast-cave-system", "hidden-valley"]),
    "high-plateau": Object.freeze(["stone-arch", "vast-cave-system", "rare-resource-region", "volcano-crater", "crystal-formation"]),
    "jagged-mountains": Object.freeze(["monumental-massif", "crystal-formation", "vast-cave-system", "volcano-crater", "rare-resource-region"]),
    "rolling-hills": Object.freeze(["wildlife-habitat", "hidden-valley", "vast-cave-system", "stone-arch", "rare-resource-region"]),
    "river-valley": Object.freeze(["great-waterfall", "river-delta", "wondrous-lake", "wildlife-habitat", "primordial-grove"]),
    "lake-district": Object.freeze(["wondrous-lake", "great-waterfall", "wildlife-habitat", "river-delta", "primordial-grove"]),
    "moorlands": Object.freeze(["mysterious-moor", "wondrous-lake", "primordial-grove", "rare-resource-region", "crystal-formation"]),
    "mangroves": Object.freeze(["river-delta", "wonder-archipelago", "wildlife-habitat", "wondrous-lake", "mysterious-moor"]),
    "salt-marshes": Object.freeze(["wonder-archipelago", "wildlife-habitat", "mysterious-moor", "river-delta", "wondrous-lake"]),
    "dunefields": Object.freeze(["stone-arch", "rare-resource-region", "vast-cave-system", "crystal-formation", "wildlife-habitat"]),
    "desert-oases": Object.freeze(["wondrous-lake", "wildlife-habitat", "stone-arch", "vast-cave-system", "rare-resource-region"]),
    "rocky-desert": Object.freeze(["stone-arch", "rare-resource-region", "vast-cave-system", "crystal-formation", "volcano-crater"]),
    "steppes": Object.freeze(["wildlife-habitat", "stone-arch", "rare-resource-region", "hidden-valley", "geothermal-field"]),
    "savannas": Object.freeze(["wildlife-habitat", "stone-arch", "vast-cave-system", "rare-resource-region", "great-waterfall"]),
    "tundras": Object.freeze(["crystal-formation", "rare-resource-region", "hot-springs", "monumental-massif", "wildlife-habitat"]),
    "ice-fields": Object.freeze(["crystal-formation", "monumental-massif", "hot-springs", "vast-cave-system", "geothermal-field"]),
    "volcanic-fields": Object.freeze(["volcano-crater", "geothermal-field", "hot-springs", "crystal-formation", "rare-resource-region"]),
    "geothermal-regions": Object.freeze(["geothermal-field", "hot-springs", "volcano-crater", "wondrous-lake", "crystal-formation"]),
    "island-worlds": Object.freeze(["wonder-archipelago", "great-waterfall", "wildlife-habitat", "stone-arch", "vast-cave-system"]),
    "fjords": Object.freeze(["great-waterfall", "monumental-massif", "wonder-archipelago", "crystal-formation", "hot-springs"]),
    "cliff-coasts": Object.freeze(["wonder-archipelago", "stone-arch", "vast-cave-system", "great-waterfall", "wildlife-habitat"]),
    "tropical-coasts": Object.freeze(["wonder-archipelago", "river-delta", "great-waterfall", "wildlife-habitat", "vast-cave-system"]),
    "fertile-floodplains": Object.freeze(["river-delta", "wondrous-lake", "great-waterfall", "wildlife-habitat", "primordial-grove"])
});
// Common wonders get a lower draw weight so specific places stay varied.
export const WONDER_GENERIC_IDS = Object.freeze(new Set(["wildlife-habitat", "hidden-valley", "primordial-grove", "rare-resource-region"]));
export const WONDER_TYPES_COUNT = NATURAL_WONDERS.length; // 16
export const HUMAN_TRACES_COUNT = HUMAN_TRACES.length; // 20
export const SETTLEMENT_TYPES_COUNT = SETTLEMENT_TYPES.length; // 11
