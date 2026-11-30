// 1.2.23.2-16 - biome identities: what each frontier is like to live in and
// change, not another row of generic catalogue counts.
//
// Every family declares one four-step signature process, three keystone
// species, two specialists with a real ability bonus, two signature
// disturbances with a mitigation path, two raw goods and two processed goods,
// three identity relic layers, two magical forms, two climate successors, two
// catastrophe successors and (for the historic landscape) six reconstruction
// works. The runtime reads this through the single frontier ledger.

const freeze = Object.freeze;
const st = (label, reward) => freeze({ label, reward: freeze(reward) });
const sig = (id, label, action, detail, cost, steps, completion) => freeze({
    id, label, action, detail, cost: freeze(cost), steps: freeze(steps), completion: freeze(completion),
});
const key = (id, label, kind, role) => freeze({ id, label, kind, role });
const asp = (id, label, ability, effect, bonus) => freeze({
    id, label, ability, effect, bonus: freeze(bonus || {}),
});
const dis = (id, label, trigger, effect, mitigation) => freeze({ id, label, trigger, effect, mitigation });
const raw = (id, label, value, annual, note) => freeze({ id, label, value, annual, note, crafted: false });
const made = (id, label, value, note, from, amount, cost) => freeze({
    id, label, value, annual: 0, note, crafted: true,
    recipe: freeze({ from, amount, cost: freeze(cost) }),
});
const form = (id, label, detail, palette, species, specialist, good) => freeze({
    id, label, detail, palette: freeze(palette), species: freeze(species), specialist, good,
});
const suc = (id, label, detail, palette, effect) => freeze({
    id, label, detail, palette: freeze(palette), effect: freeze(effect),
});
const work = (id, label, detail, cost, reward) => freeze({
    id, label, detail, cost: freeze(cost), reward: freeze(reward),
});

export const BIOME_FRONTIER_IDENTITIES = freeze({
    "savanna-dry-woodland": freeze({
        signature: sig(
            "sav-fire-grazing", "Fire-Grazing Covenant", "SET CONTROLLED BURN",
            "A patch burn, a green flush and a moving herd keep the grass from closing into scrub. The last step writes the firebreak into the common charter.",
            { gold: 10, wood: 6 },
            [
                st("Patch Burn", { food: 8, condition: 2, morale: 1 }),
                st("Green Flush", { food: 14, goods: 1, condition: 2 }),
                st("Herd Rotation", { food: 10, relation: 1, military: 1, condition: 1 }),
                st("Firebreak Charter", { gold: 38, legitimacy: 0.6, prestige: 1, condition: 4 }),
            ],
            { label: "Redpass Fire Charter", detail: "The burn, the herd and the firebreak now answer to one calendar.", reward: { gold: 46, food: 12, prestige: 1 } },
        ),
        keystones: [
            key("sav-k-redgrass", "Redgrass Seedhead", "plant", "carries the first green flush and feeds the seed bank"),
            key("sav-k-termite", "Harvester Termite", "animal", "turns dead grass into the mound soil that holds the savanna"),
            key("sav-k-kori", "Kori Bustard", "animal", "reads the open grass and warns the herd before the burn"),
        ],
        specialists: [
            asp("sav-a-fire-kite", "Black-shouldered Kite", "BURN LINE", "Hunts the insects that flee the controlled burn; every signature step pays 2 extra food.", { food: 2 }),
            asp("sav-a-baobab-bat", "Baobab Fruit Bat", "SEED DROP", "Carries baobab seed across the burn; the completion reward pays 25 extra gold.", { gold: 25 }),
        ],
        disturbances: [
            dis("sav-d-late-burn", "Late Burn", "a dry wind pushes the burn past the firebreak", "the seed bank is scorched and the next green flush is thin", "SET CONTROLLED BURN in the wet window"),
            dis("sav-d-cattle-crush", "Cattle Crush", "too many herds enter the same green flush", "the turf is pounded into a hard pan and the termite mounds close", "move the herd with HERD ROTATION"),
        ],
        goods: [
            raw("sav-g-ember-pod", "Ember Pods", 12, 2, "oil-rich pods that only open after heat"),
            raw("sav-g-redpass-resin", "Redpass Resin", 9, 2, "red resin tapped from the old thorn trees"),
            made("sav-g-firecord", "Firecord", 26, "braided seed cord that carries fire safely across a break", "sav-g-ember-pod", 2, { gold: 4, wood: 2 }),
            made("sav-g-baobab-balm", "Baobab Balm", 30, "balm that keeps a burn wound clean through the dry season", "sav-g-redpass-resin", 2, { gold: 6, wood: 1 }),
        ],
        relics: ["Fire-scarred termite mound", "Cattle kraal wall", "Old borehole"],
        forms: [
            form("sav-f-ash-orchard", "Ash-Blooded Orchard", "The burn did not stop at the break. Thorn trees fruit in ash and the grass tastes of smoke, but the orchard shelters the seed bank through the dry wind.", ["#b8704b", "#5f2f24", "#d8b27a"], ["Ember Acacia", "Cinder Grass", "Glasswing Weaver"], "Pyre Kite", "Smoke Pear"),
            form("sav-f-milkstone", "Milkstone Thicket", "A mineral spring has turned the thornsea into a dense milkstone thicket. The grass is short, the shade is deep and the old herds must walk around it.", ["#d8d0b0", "#7a8068", "#f2ead0"], ["Milkstone Baobab", "Moon Grass", "Ochre Ant"], "Milkstone Dik-dik", "Stone Milk"),
        ],
        climate: [
            suc("sav-c-sahel", "Thornscrub Sahel", "The wet months shorten and the grass gives way to thornscrub. Herds concentrate on the old river line.", ["#c79a58", "#7a5c34", "#b8b58c"], { condition: -2, food: 3, vegetation: -0.012, erosion: 0.006 }),
            suc("sav-c-dune", "Red Dune Steppe", "The last grass holds in the dune slack. The open plain is now a red dust road.", ["#c97a4a", "#6e3c2a", "#d8c08a"], { condition: -4, food: -2, vegetation: -0.022, erosion: 0.012 }),
        ],
        catastrophes: [
            suc("sav-x-ashpan", "Ash Pan", "A runaway fire leaves a black pan that reflects the sun and refuses the seed.", ["#4a423c", "#8c5a42", "#b8a080"], { condition: -3, food: -3, erosion: 0.01, corruption: 3 }),
            suc("sav-x-gully", "Red Gully Scrub", "The burn removes the turf and one storm cuts a red gully through the pasture.", ["#b06040", "#5c3a2a", "#c8a070"], { condition: -2, food: -1, vegetation: -0.018, erosion: 0.02 }),
        ],
        works: [],
    }),
    "mangrove": freeze({
        signature: sig(
            "man-tidal-nursery", "Tidal Nursery", "PLANT PROPAGULES",
            "Propagules are gathered, planted on the mudflat and protected by a root weir until the first storm. The last step makes the nursery part of the coastal charter.",
            { gold: 12, wood: 8 },
            [
                st("Propagule Bank", { food: 4, wood: 4, condition: 2 }),
                st("Mudflat Planting", { wood: 8, condition: 3, relation: 1 }),
                st("Root Weir", { wood: 6, stone: 4, condition: 3, military: 1 }),
                st("Storm Shield", { gold: 40, food: 8, legitimacy: 0.5, prestige: 1, condition: 4 }),
            ],
            { label: "Brackwater Shield Charter", detail: "The nursery, the root weir and the storm watch now protect the whole inlet.", reward: { gold: 44, wood: 12, relation: 1 } },
        ),
        keystones: [
            key("man-k-prop-root", "Propagule Root", "plant", "the floating seedling that starts every new mangrove island"),
            key("man-k-mud-crab", "Mudflat Fiddler Crab", "animal", "aerates the mud and feeds the returning waders"),
            key("man-k-jumping-fish", "Mudskipper", "animal", "reads the tide line and shows where the root weir must go"),
        ],
        specialists: [
            asp("man-a-reef-egret", "Reef Egret", "TIDE READ", "Nests above the nursery; every signature step pays 2 extra wood.", { wood: 2 }),
            asp("man-a-horseshoe", "Horseshoe Crab", "BLUE BLOOD", "Its blood tests the inlet water; the completion reward pays 20 extra gold.", { gold: 20 }),
        ],
        disturbances: [
            dis("man-d-sediment", "Sediment Pulse", "a cleared upstream bank releases mud into the nursery", "the propagules are buried and the root weir closes", "PLANT PROPAGULES after the first slack tide"),
            dis("man-d-crab-boom", "Crab Boom", "the nursery removes the wading birds", "the fiddler crabs multiply and cut the young roots", "keep the ROOT WEIR open for the birds"),
        ],
        goods: [
            raw("man-g-propagule", "Propagule Clusters", 11, 2, "living seedlings ready for the mudflat"),
            raw("man-g-tidal-wax", "Tidal Wax", 8, 2, "wax from the tidal palms, used for waterproof cloth"),
            made("man-g-root-mat", "Root Weir Mat", 27, "woven root mat that holds a new mudflat against the first storm", "man-g-propagule", 2, { gold: 4, wood: 3 }),
            made("man-g-tannin", "Mangrove Tannin", 24, "dark tannin for rope, sail and leather", "man-g-tidal-wax", 2, { gold: 5, wood: 2 }),
        ],
        relics: ["Old fish trap stakes", "Charcoal hearth", "Boat burial"],
        forms: [
            form("man-f-saltglass", "Saltglass Maze", "The inlet has turned to saltglass. Roots are clear as window panes and the tide moves through a maze that cuts like a blade.", ["#7ab8b0", "#2f5d58", "#d8f0e8"], ["Saltglass Rhizophora", "Mirror Pneumatophore", "Glass Crab"], "Tide Glassfish", "Saltglass Pearl"),
            form("man-f-cathedral", "Freshwater Cathedral", "A river has broken into the mangrove and pushed the salt out. Freshwater fern hangs from tall roots and the inlet smells of rain.", ["#7aa86a", "#2f5a3a", "#d8e8b8"], ["River Mangrove", "Freshwater Fern", "Cathedral Crab"], "Freshwater Sawfish", "River Comb"),
        ],
        climate: [
            suc("man-c-palm", "Landward Palm Swamp", "The sea rises and the mangrove walks inland behind a line of palms.", ["#8ab06a", "#3e5d3a", "#d8d8a8"], { condition: -1, food: 2, water: 0.01, vegetation: 0.006 }),
            suc("man-c-saltflat", "Salt Flat", "The roots lose the race with the tide. A white salt flat keeps the shape of the old channels.", ["#d8d8c0", "#8a9078", "#f4f0d8"], { condition: -4, food: -3, water: -0.02, vegetation: -0.02 }),
        ],
        catastrophes: [
            suc("man-x-mudscar", "Mud Scar", "The nursery fails and the first storm leaves a bare mud scar across the inlet.", ["#6e5a44", "#3e3226", "#a08a68"], { condition: -3, wood: -3, erosion: 0.02, water: 0.008 }),
            suc("man-x-open-lagoon", "Drowned Inlet", "The root wall is gone and the inlet becomes open water.", ["#5aa8b8", "#2f5d78", "#b8e0e0"], { condition: -4, food: -2, vegetation: -0.022, erosion: 0.014 }),
        ],
        works: [],
    }),
    "coral-coast": freeze({
        signature: sig(
            "cor-reef-accretion", "Reef Accretion", "PLACE CORAL FRAME",
            "A nursery frame is anchored, coral plugs are set and the fish census follows the new structure. The last step reserves the spawning aggregation.",
            { gold: 14, wood: 5, stone: 4 },
            [
                st("Nursery Frame", { food: 6, goods: 1, condition: 2 }),
                st("Coral Plug", { stone: 4, goods: 1, condition: 3, relation: 1 }),
                st("Fish Census", { food: 8, relation: 1, prestige: 1, condition: 2 }),
                st("Spawning Reserve", { gold: 42, goods: 2, legitimacy: 0.5, military: 1, condition: 4 }),
            ],
            { label: "Turquoise Reef Charter", detail: "The nursery, the census and the spawning reserve now answer to the island charter.", reward: { gold: 48, goods: 3, prestige: 1 } },
        ),
        keystones: [
            key("cor-k-staghorn", "Staghorn Coral", "coral", "the fast-growing frame that gives the nursery its shape"),
            key("cor-k-parrotfish", "Bumphead Parrotfish", "animal", "grazes the algae and makes sand for the new reef"),
            key("cor-k-cleaner", "Cleaner Wrasse", "animal", "keeps the nursery fish healthy and signals a working reef"),
        ],
        specialists: [
            asp("cor-a-nudibranch", "Coral Nudibranch", "COLOR READ", "Its colour marks a healthy coral plug; every signature step pays 2 extra goods.", { goods: 2 }),
            asp("cor-a-triton", "Giant Triton", "CROWN CONTROL", "Hunts the crown-of-thorns starfish; the completion reward pays 22 extra gold.", { gold: 22 }),
        ],
        disturbances: [
            dis("cor-d-sediment", "Sediment Plume", "a cleared beach releases mud over the nursery", "the plugs smother and the fish census empties", "PLACE CORAL FRAME above the mud line"),
            dis("cor-d-crown", "Crown-of-thorns Outbreak", "the starfish lose their triton predator", "the branching coral is stripped and the nursery frame collapses", "keep the GIANT TRITON in the census"),
        ],
        goods: [
            raw("cor-g-spawn", "Coral Spawn", 10, 2, "spawn collected in a closed larval trap"),
            raw("cor-g-reef-lime", "Reef Lime", 8, 2, "clean coral rubble for mortar and glass"),
            made("cor-g-pearl-cement", "Pearl Cement", 28, "lime mortar that sets under water", "cor-g-reef-lime", 2, { gold: 4, wood: 1 }),
            made("cor-g-reef-glass", "Reef Glass", 31, "clear glass fused with coral lime", "cor-g-spawn", 2, { gold: 6, wood: 2 }),
        ],
        relics: ["Old fish-weir walls", "Shipwreck ballast", "Storm-cut reef ridge"],
        forms: [
            form("cor-f-bone", "Bleached Bone Garden", "The reef has bleached white. Bone coral and ghost urchins hold the old shape, and every fish is a memory.", ["#e8e0d0", "#a8a090", "#f8f4e8"], ["Bone Coral", "White Algae", "Ghost Urchin"], "Bone Wrasse", "White Coral Lime"),
            form("cor-f-vent", "Thermal Garden", "A warm vent has opened under the reef. Sulfur weed and vent coral grow in the rising water.", ["#b88a4a", "#5d3e2a", "#e8d090"], ["Vent Coral", "Sulfur Weed", "Vent Shrimp"], "Thermal Nudibranch", "Vent Sulfur"),
        ],
        climate: [
            suc("cor-c-ragged", "Warm Ragged Reef", "The warm sea leaves a ragged reef with fewer branches and more algae.", ["#b8a878", "#5d6a58", "#e8d8a8"], { condition: -2, food: 2, water: 0.008, vegetation: -0.012 }),
            suc("cor-c-algal", "Algal Flat", "The corals are gone and a green algal flat covers the old reef.", ["#7a9a58", "#3e5d3a", "#c8d890"], { condition: -4, food: -2, water: -0.005, vegetation: -0.022 }),
        ],
        catastrophes: [
            suc("cor-x-rubble", "Rubble Bank", "A storm breaks the reef into a rubble bank that moves with every tide.", ["#b8b0a0", "#6e685c", "#d8d0c0"], { condition: -3, food: -2, erosion: 0.018, goods: -1 }),
            suc("cor-x-blue", "Open Blue Water", "The reef is gone. Deep blue water covers the old shelf.", ["#4a90b8", "#1f4a68", "#a8d8e8"], { condition: -5, food: -4, vegetation: -0.03, erosion: 0.012 }),
        ],
        works: [],
    }),
    "alpine-grassland": freeze({
        signature: sig(
            "alp-snow-transhumance", "Snowpack Transhumance", "READ THE SNOWPACK",
            "Snow stakes are read, hay is banked and the shieling repaired before the herds climb. The last step writes the high pasture into the common charter.",
            { gold: 10, wood: 8 },
            [
                st("Snow Gauge", { food: 6, condition: 2, morale: 1 }),
                st("Hay Reserve", { food: 14, wood: 4, condition: 2 }),
                st("Shieling Repair", { wood: 6, stone: 4, morale: 2, relation: 1 }),
                st("High Pasture Charter", { gold: 36, food: 12, legitimacy: 0.5, prestige: 1, condition: 3 }),
            ],
            { label: "High Choir Pasture Charter", detail: "The snow gauge, the hay reserve and the shieling now share one calendar.", reward: { gold: 40, food: 16, morale: 1 } },
        ),
        keystones: [
            key("alp-k-snowbell", "Spring Snowbell", "plant", "flowers at the retreating snow edge and marks the safe grazing line"),
            key("alp-k-chough", "Alpine Chough", "animal", "follows the herds and finds the open water"),
            key("alp-k-snow-vole", "Snow Vole", "animal", "turns the winter snowpack into a living soil layer"),
        ],
        specialists: [
            asp("alp-a-ibex", "Alpine Ibex", "CLIFF READ", "Finds the safe ledge above the shieling; every signature step pays 2 extra food.", { food: 2 }),
            asp("alp-a-apollo", "Apollo Butterfly", "SUN BANK", "Its wing colour predicts a good hay window; the completion reward pays 18 extra gold.", { gold: 18 }),
        ],
        disturbances: [
            dis("alp-d-snow-creep", "Snow Creep", "a heavy snowpack slides over the turf", "the shieling path is sheared and the hay bank is buried", "READ THE SNOWPACK before the first hard frost"),
            dis("alp-d-gully", "Gully Flood", "a violent summer storm breaks over the shoulder", "the hay meadow is cut and the seed crop is carried downslope", "repair the SHIELING and the gully bank"),
        ],
        goods: [
            raw("alp-g-snowbell", "Snowbell Seed", 12, 2, "seed from the highest flowers"),
            raw("alp-g-shieling-wool", "Shieling Wool", 9, 2, "wool from the high summer pasture"),
            made("alp-g-felt", "Alpine Felt", 26, "tight felt for mountain cloaks and tent walls", "alp-g-shieling-wool", 2, { gold: 4, wood: 1 }),
            made("alp-g-cordial", "Highland Cordial", 30, "snowbell cordial that warms a winter watch", "alp-g-snowbell", 2, { gold: 5, wood: 2 }),
        ],
        relics: ["Cairn fields", "Old cheese hut", "Glacier-polished stones"],
        forms: [
            form("alp-f-cloudstone", "Cloudstone Meadow", "A mineral spring has lifted the meadow into a cloudstone terrace. The grass is short and the shieling sits on a white shelf.", ["#d8d8c8", "#7a8068", "#f0f0e0"], ["Cloudstone Avens", "Mist Sedge", "Cloud Moth"], "Cloudstone Ibex", "Cloudstone Salt"),
            form("alp-f-scree", "Scree Choir", "The turf has slipped and the meadow is now a ringing scree slope. Bellflowers grow in the cracks and the choughs have moved in.", ["#b8b0a0", "#6e6858", "#d8d0c0"], ["Scree Bellflower", "Iron Moss", "Scree Chough"], "Scree Pipit", "Iron Honey"),
        ],
        climate: [
            suc("alp-c-shrub", "Shrubby High Pasture", "Warm winters let scrub climb the meadow. The shieling is still there, but the hay is shorter.", ["#9aa878", "#4e5d3a", "#d8d8b8"], { condition: -2, food: -1, vegetation: 0.008, erosion: 0.004 }),
            suc("alp-c-bare", "Bare Wind Ridge", "The snow no longer holds and the wind strips the turf to bare ridge.", ["#a8a090", "#5d584c", "#d8d0b8"], { condition: -4, food: -4, vegetation: -0.02, erosion: 0.016 }),
        ],
        catastrophes: [
            suc("alp-x-scree", "Scree Apron", "A rockfall buries the lower meadow under a scree apron.", ["#b8b0a0", "#6e6858", "#e0d8c8"], { condition: -3, food: -3, erosion: 0.02, goods: -1 }),
            suc("alp-x-gully", "Erosion Gully", "One storm cuts a gully through the hay meadow and the shieling path.", ["#8a7a60", "#4e4030", "#c8b898"], { condition: -2, food: -2, erosion: 0.024, water: 0.004 }),
        ],
        works: [],
    }),
    "subarctic-shrub": freeze({
        signature: sig(
            "sub-permafrost-watch", "Permafrost Watch", "DRIVE THAW STAKES",
            "Thaw stakes are driven into the peat, the ponds are mapped and the winter range is closed to the herds. The last step binds the watch to the northern charter.",
            { gold: 10, wood: 8, stone: 4 },
            [
                st("Thaw Stake", { food: 4, condition: 2, prestige: 1 }),
                st("Peat Plug", { wood: 4, stone: 4, condition: 3, water: 0.004 }),
                st("Berry Bank", { food: 12, goods: 1, morale: 1 }),
                st("Winter Range Pact", { gold: 34, food: 10, relation: 1, legitimacy: 0.4, condition: 3 }),
            ],
            { label: "Dwarf Birch Winter Charter", detail: "The thaw watch, the berry bank and the winter range now share one agreement.", reward: { gold: 38, food: 14, relation: 1 } },
        ),
        keystones: [
            key("sub-k-cloudberry", "Cloudberry", "plant", "the berry that carries the summer into the winter store"),
            key("sub-k-arctic-hare", "Arctic Hare", "animal", "browses the willow tips and shows where the snow crust will break"),
            key("sub-k-peat-moss", "Peat Moss", "plant", "holds the water and keeps the thaw pond alive"),
        ],
        specialists: [
            asp("sub-a-snowy-owl", "Snowy Owl", "SNOW READ", "Hunts above the thaw stakes; every signature step pays 2 extra food.", { food: 2 }),
            asp("sub-a-char", "Arctic Char", "COLD WATER", "Its condition marks a healthy thaw pond; the completion reward pays 18 extra gold.", { gold: 18 }),
        ],
        disturbances: [
            dis("sub-d-ice-rain", "Ice Rain", "a warm front freezes on contact", "the browse is sealed under a hard crust and the herds cannot feed", "DRIVE THAW STAKES before the freeze"),
            dis("sub-d-pond-drain", "Thaw Pond Drain", "a new channel opens under the peat", "the breeding pond drains and the char fry are lost", "plug the PEAT and keep the winter range closed"),
        ],
        goods: [
            raw("sub-g-cloudberry", "Cloudberry Mash", 10, 2, "summer berries preserved in birch sap"),
            raw("sub-g-thaw-peat", "Thaw Peat", 8, 2, "peat cut from a safe, already-thawed bank"),
            made("sub-g-birch-tar", "Birch Tar", 27, "waterproof tar for boots, boats and roofs", "sub-g-thaw-peat", 2, { gold: 4, wood: 2 }),
            made("sub-g-permafrost-salve", "Permafrost Salve", 29, "cold salve that keeps a wound clean in the wet", "sub-g-cloudberry", 2, { gold: 5, wood: 1 }),
        ],
        relics: ["Reindeer pit traps", "Old turf hut", "Frost-split fence"],
        forms: [
            form("sub-f-thaw-willow", "Thaw Willow Labyrinth", "The permafrost has opened a maze of thaw slumps. Willows grow sideways and the bog smells of methane.", ["#8a9a6a", "#3e4a32", "#c8d0a0"], ["Thaw Willow", "Methane Sedge", "Bog Beetle"], "Thaw Crane", "Thaw Amber"),
            form("sub-f-frost-pine", "Frost-Hollow Pine", "A cold pulse has brought pine back to the shrubland. The hollows are deep and the lichen is hard as glass.", ["#6a8878", "#2f4038", "#b8d0c0"], ["Frost Pine", "Hollow Lichen", "Bog Pine Marten"], "Hollow Owl", "Frost Resin"),
        ],
        climate: [
            suc("sub-c-birch", "Birch Scrub", "Warmer winters let birch close over the berry ground.", ["#9aa878", "#4e5d3a", "#d8d8b8"], { condition: -1, food: -2, wood: 3, vegetation: 0.008 }),
            suc("sub-c-bog", "Open Peat Bog", "The thaw wins and the shrubland becomes an open peat bog.", ["#6e7a58", "#3e4432", "#a8b090"], { condition: -3, food: -3, wood: -2, water: 0.02, vegetation: -0.012 }),
        ],
        catastrophes: [
            suc("sub-x-melt", "Melt Scar", "A thaw slump opens a raw melt scar through the berry bank.", ["#8a7a60", "#4e4030", "#c8b898"], { condition: -3, food: -3, erosion: 0.02, water: 0.01 }),
            suc("sub-x-pool", "Sphagnum Pool", "The scar fills with water and sphagnum takes the old range.", ["#5a8a6a", "#2f4a3a", "#a8d0b0"], { condition: -2, food: -1, water: 0.026, vegetation: -0.006 }),
        ],
        works: [],
    }),
    "ice-desert": freeze({
        signature: sig(
            "ice-shelf-survey", "Ice-Shelf Survey", "DRILL SHELF CORE",
            "A blue-ice transect is walked, crevasses are marked and a shelf core is pulled before the polar refuge is opened. The last step puts the shelf on the northern sea chart.",
            { gold: 12, stone: 6 },
            [
                st("Blue-Ice Transect", { stone: 6, prestige: 1, condition: 2 }),
                st("Crevasse Mark", { wood: 4, stone: 4, military: 1, condition: 2 }),
                st("Shelf Core", { stone: 8, goods: 1, prestige: 1 }),
                st("Polar Refuge", { gold: 40, food: 8, relation: 1, legitimacy: 0.4, condition: 3 }),
            ],
            { label: "White Shelf Chart", detail: "The transect, the crevasse marks and the refuge now share one sea chart.", reward: { gold: 46, stone: 14, prestige: 1 } },
        ),
        keystones: [
            key("ice-k-blue-algae", "Blue-Ice Algae", "microbe", "colours the ice shelf blue and feeds the whole meltwater pulse"),
            key("ice-k-skuas", "South Polar Skua", "animal", "follows the shelf edge and finds every open lead"),
            key("ice-k-cryoconite", "Cryoconite Moss", "plant", "darkens the ice and makes the first meltwater pocket"),
        ],
        specialists: [
            asp("ice-a-snow-petrel", "Snow Petrel", "WHITE READ", "Nests on the nunatak; every signature step pays 2 extra stone.", { stone: 2 }),
            asp("ice-a-krill", "Antarctic Krill", "SWARM MARK", "Its swarm marks a healthy shelf edge; the completion reward pays 20 extra gold.", { gold: 20 }),
        ],
        disturbances: [
            dis("ice-d-calve", "Shelf Calving", "a warm sea undercuts the shelf front", "the survey line is lost and the refuge is cut off", "DRILL SHELF CORE before the warm season"),
            dis("ice-d-whiteout", "Whiteout", "wind lifts loose snow across the transect", "the crevasse marks vanish and the team loses the route", "keep CREVASSE MARKS above the drift line"),
        ],
        goods: [
            raw("ice-g-blue-ice", "Blue Ice", 12, 2, "clear old ice cut from a safe shelf face"),
            raw("ice-g-krill-meal", "Krill Meal", 9, 2, "dried krill for winter feed"),
            made("ice-g-ice-lens", "Ice Lens", 30, "a clear lens ground from shelf ice for a beacon", "ice-g-blue-ice", 2, { gold: 6, wood: 1 }),
            made("ice-g-polar-rope", "Polar Rope", 27, "rope laid with krill oil and hide", "ice-g-krill-meal", 2, { gold: 4, wood: 2 }),
        ],
        relics: ["Old sled runner", "Seal-oil lamp", "Survey cairn"],
        forms: [
            form("ice-f-meltwater", "Meltwater Garden", "A blue-ice lake has opened under the shelf. Algae bloom on the ceiling and the melt fleas fall with the drips.", ["#7ab8d8", "#2f5d78", "#d8f0f8"], ["Meltwater Blue-Ice Algae", "Meltwater Cryoconite", "Melt Flea"], "Meltwater Skua", "Blue Ice Salt"),
            form("ice-f-ashglass", "Ash-Shelf Glass", "A distant volcano has dusted the shelf. The ash melts into black glass and the krill gather under it.", ["#5a5a68", "#26262e", "#a8a8b8"], ["Ash Glass Sponge", "Black Ice Lichen", "Glass Krill"], "Shelf Glassfish", "Black Ice Crystal"),
        ],
        climate: [
            suc("ice-c-lead", "Open Water Lead", "A permanent lead opens along the shelf. The ice desert gains a blue edge that never closes.", ["#7ab8d8", "#2f5d78", "#d8f0f8"], { condition: -2, food: 3, water: 0.012, vegetation: -0.006 }),
            suc("ice-c-nunatak", "Ice-Free Nunatak", "The snow retreats from a rock ridge and a dark nunatak appears.", ["#8a7a68", "#4e4038", "#c8b8a0"], { condition: -3, food: -1, stone: 6, vegetation: 0.004, erosion: 0.01 }),
        ],
        catastrophes: [
            suc("ice-x-bay", "Calved Bay", "The shelf front breaks away and leaves a bay of black water and floating ice.", ["#4a7a98", "#1f3e58", "#a8d0e0"], { condition: -4, stone: -4, water: 0.03, erosion: 0.01 }),
            suc("ice-x-scar", "Black Ice Scar", "Ash and wind grind a black scar across the white shelf.", ["#4a4a4a", "#1e1e22", "#888888"], { condition: -3, stone: -2, vegetation: -0.01, corruption: 2 }),
        ],
        works: [],
    }),
    "underground-lakes": freeze({
        signature: sig(
            "und-sump-ledger", "Sump Ledger", "SOUND THE SUMP",
            "The water mark is read, the sump mapped and a flow gate set before the deep refuge is opened. The last step writes the water ledger into the cave charter.",
            { gold: 12, wood: 6, stone: 8 },
            [
                st("Water Mark", { stone: 6, food: 4, condition: 2 }),
                st("Sump Map", { stone: 4, goods: 1, prestige: 1 }),
                st("Flow Gate", { stone: 8, wood: 4, condition: 3, water: 0.004 }),
                st("Deep Refuge", { gold: 38, food: 8, stone: 10, legitimacy: 0.4, condition: 3 }),
            ],
            { label: "Cathedral Water Ledger", detail: "The sump, the flow gate and the refuge now answer to one water ledger.", reward: { gold: 42, stone: 18, food: 8 } },
        ),
        keystones: [
            key("und-k-calcite", "Cathedral Calcite", "mineral", "grows the columns that hold the cave roof and mark the water line"),
            key("und-k-blind-fish", "Blind Cave Fish", "animal", "reads the sump flow and finds the safe passage"),
            key("und-k-glass-fern", "Glass Cave Fern", "plant", "grows at the lamp line and turns stone dust into soil"),
        ],
        specialists: [
            asp("und-a-salamander", "Blind Cave Salamander", "WATER SENSE", "Feels a change in the sump; every signature step pays 2 extra stone.", { stone: 2 }),
            asp("und-a-glass-bat", "Glass Bat", "ECHO MAP", "Its echo maps the dry gallery; the completion reward pays 18 extra gold.", { gold: 18 }),
        ],
        disturbances: [
            dis("und-d-flood", "Sump Flood", "a storm on the surface sends water down the shaft", "the lower gallery floods and the flow gate is forced", "SOUND THE SUMP before the wet season"),
            dis("und-d-roof", "Column Fall", "the calcite columns lose their footing", "the dry gallery is blocked and the refuge is cut off", "set the FLOW GATE and keep the columns clear"),
        ],
        goods: [
            raw("und-g-guano", "Cave Guano", 8, 2, "mineral-rich guano from the bat gallery"),
            raw("und-g-fish-oil", "Blind Fish Oil", 10, 2, "clear oil from the sump fish"),
            made("und-g-lamp-oil", "Cave Lamp Oil", 27, "smokeless oil for a deep gallery lamp", "und-g-fish-oil", 2, { gold: 3, stone: 2 }),
            made("und-g-sump-cement", "Sump Cement", 31, "cement that sets in running water", "und-g-guano", 2, { gold: 5, stone: 4 }),
        ],
        relics: ["Old lamp niche", "Bone fish hook", "Flood-line mark"],
        forms: [
            form("und-f-flooded", "Flooded Cathedral", "The sump has risen and the lower gallery is a clear lake. Calcite columns stand in the water like a drowned church.", ["#6a9ab8", "#2f4a5d", "#c8e0e8"], ["Flooded Cathedral Calcite", "Blind Glass Fern", "Flood Shrimp"], "Flood Salamander", "Cathedral Pearl"),
            form("und-f-dry", "Dry Crystal Gallery", "The water has gone and left a gallery of dry crystal. Dust mites and glass bats share the warm air.", ["#b8a880", "#5d4e38", "#e8d8b8"], ["Dry Crystal Moss", "Dust Mite", "Gallery Glass Bat"], "Gallery Scorpion", "Gallery Crystal"),
        ],
        climate: [
            suc("und-c-wet", "Wet Sump", "The water table rises and the sump becomes a permanent lake.", ["#5a8aa8", "#2f4a58", "#b8d8e0"], { condition: -1, food: 2, water: 0.02, stone: -2 }),
            suc("und-c-collapse", "Dry Collapse", "The water table drops and the dry gallery begins to crack.", ["#a89070", "#4e4030", "#d8c0a0"], { condition: -3, stone: 4, water: -0.024, erosion: 0.012 }),
        ],
        catastrophes: [
            suc("und-x-rooffall", "Sealed Gallery", "A whole gallery ceiling comes down and seals the old sump.", ["#6e6458", "#2f2a24", "#a89880"], { condition: -4, stone: -5, food: -2, erosion: 0.018 }),
            suc("und-x-sink", "Mineral Sink", "The calcite dissolves and the floor opens into a mineral sink.", ["#8a7a9a", "#3e3448", "#c8b8d8"], { condition: -3, stone: -3, water: 0.012, corruption: 2 }),
        ],
        works: [],
    }),
    "magic-primeval": freeze({
        signature: sig(
            "mag-court-covenant", "Court Covenant", "OFFER AT THE OATH STONE",
            "An oath stone is raised, a veil path walked and a gift given before the court is asked to sleep. The last step binds the old court to the wood's charter.",
            { gold: 16, wood: 8, stone: 6 },
            [
                st("Oath Stone", { prestige: 1, condition: 2, magic: 0.4 }),
                st("Veil Path", { wood: 6, food: 8, relation: 1, condition: 2 }),
                st("Court Gift", { gold: 18, goods: 1, morale: 2, magic: 0.5 }),
                st("Sleeping Accord", { gold: 44, legitimacy: 0.5, prestige: 1, condition: 4, magic: 1 }),
            ],
            { label: "Thorn Court Accord", detail: "The oath stone, the veil path and the sleeping court now share one agreement.", reward: { gold: 50, prestige: 2, magic: 1 } },
        ),
        keystones: [
            key("mag-k-thorn-oak", "Thorn Court Oak", "plant", "its roots hold the old court boundary and its acorns remember the oath"),
            key("mag-k-court-moth", "Court Moth", "animal", "carries glamour between the veil paths"),
            key("mag-k-glamour-moss", "Glamour Moss", "plant", "glows where the old court is still awake"),
        ],
        specialists: [
            asp("mag-a-heron", "Silver Heron", "VEIL STEP", "Walks the veil path without a guide; every signature step pays 2 extra food.", { food: 2 }),
            asp("mag-a-stag", "Winter Stag", "COURT NAME", "Its antlers carry a court name; the completion reward pays 24 extra gold.", { gold: 24 }),
        ],
        disturbances: [
            dis("mag-d-wild-hunt", "Wild Hunt", "the court rides before the covenant is renewed", "the veil paths twist and the wood's animals scatter", "OFFER AT THE OATH STONE before the first frost"),
            dis("mag-d-glamour", "Glamour Flood", "a spring of raw magic opens under the moss", "the paths move and the harvest is hidden behind illusion", "walk the VEIL PATH and name the court"),
        ],
        goods: [
            raw("mag-g-oath-acorn", "Oath Acorns", 13, 2, "acorns from the oath stone oak"),
            raw("mag-g-veil-dew", "Veil Dew", 11, 2, "dew gathered where the veil is thin"),
            made("mag-g-court-wine", "Court Wine", 34, "wine that lets a mortal hear the court", "mag-g-oath-acorn", 2, { gold: 6, wood: 2 }),
            made("mag-g-glamour-ink", "Glamour Ink", 36, "ink that writes a true name without lying", "mag-g-veil-dew", 2, { gold: 8, wood: 1 }),
        ],
        relics: ["Oath stone fragment", "Hornbeam mask", "Veil-path marker"],
        forms: [
            form("mag-f-winter", "Thorn-Court Winter", "The court has taken winter into the wood. Thorn oaks stand in frost and the moths carry snow on their wings.", ["#8aa8b8", "#344a58", "#d8e8f0"], ["Winter Thorn Court Oak", "Winter Glamour Moss", "Winter Court Moth"], "Frost Stag", "Court Thorn"),
            form("mag-f-summer", "Moth-Lit Summer", "The court has brought a second summer. Willow light and moth wings keep the wood awake all night.", ["#d8b858", "#7a5a2f", "#f8e8a0"], ["Moth-Lit Willow", "Summer Bellflower", "Moth-Lit Knight"], "Moth Knight", "Summer Nectar"),
        ],
        climate: [
            suc("mag-c-fading", "Fading Glamour Wood", "The old magic thins and the wood becomes an ordinary coppice with a few bright corners.", ["#8a9a78", "#46523c", "#c8d0b0"], { condition: -1, magic: -0.4, vegetation: 0.006, prestige: -1 }),
            suc("mag-c-mundane", "Mundane Coppice", "The court is gone. The wood is quiet, workable and no longer remembers.", ["#7a8a68", "#3e4a32", "#b8c0a0"], { condition: -2, magic: -0.8, wood: 4, prestige: -1 }),
        ],
        catastrophes: [
            suc("mag-x-hollow", "Hollow Court", "The court turns on itself and leaves a hollow ring where the oath stone stood.", ["#6a5a78", "#2f2638", "#a898b8"], { condition: -4, magic: -0.8, morale: -2, corruption: 3 }),
            suc("mag-x-bramble", "Bramble Waste", "Glamour collapses into thorn and the paths close.", ["#6a5a3a", "#2f2618", "#a89868"], { condition: -3, food: -3, wood: -2, vegetation: -0.012 }),
        ],
        works: [],
    }),
    "cursed-wasteland": freeze({
        signature: sig(
            "cur-ward-line", "Ward Line", "RELAY THE SALT LINE",
            "A salt boundary is laid, a grave sealed and a name stone set before the grey watch takes the line. The last step makes the ward a common obligation.",
            { gold: 10, stone: 8, wood: 4 },
            [
                st("Salt Boundary", { stone: 4, condition: 2, morale: 2 }),
                st("Grave Seal", { stone: 6, wood: 2, corruption: -0.5, condition: 2 }),
                st("Name Stone", { stone: 4, prestige: 1, legitimacy: 0.3, condition: 2 }),
                st("Grey Watch", { gold: 34, military: 2, relation: 1, corruption: -1, condition: 3 }),
            ],
            { label: "Grey Line Ward", detail: "The salt, the grave seals and the watch now hold one line.", reward: { gold: 38, stone: 10, military: 2 } },
        ),
        keystones: [
            key("cur-k-salt-elm", "Salt White Elm", "plant", "its white bark marks the safe edge of the curse"),
            key("cur-k-grave-moth", "Grave Moth", "animal", "feeds on the old grief and shows where a grave is unsealed"),
            key("cur-k-quiet-moss", "Quiet Moss", "plant", "grows only where the curse is sleeping"),
        ],
        specialists: [
            asp("cur-a-mourner", "White Mourner", "NAME THE DEAD", "Speaks the names the curse cannot hold; every signature step pays 2 extra stone.", { stone: 2 }),
            asp("cur-a-heron", "Red Heron", "WOUND READ", "Its red wing marks a fresh wound in the land; the completion reward pays 22 extra gold.", { gold: 22 }),
        ],
        disturbances: [
            dis("cur-d-name-loss", "Name Loss", "a traveller forgets a name at the boundary", "the ward weakens and the grey watch loses its line", "set the NAME STONE before the watch"),
            dis("cur-d-grave-open", "Grave Open", "frost lifts a sealed grave", "the old grief walks and the salt line turns black", "seal the GRAVE and relay the salt"),
        ],
        goods: [
            raw("cur-g-grave-salt", "Grave Salt", 9, 2, "salt from a sealed boundary"),
            raw("cur-g-wound-resin", "Wound Resin", 11, 2, "red resin from the wound thorn"),
            made("cur-g-ward-chalk", "Ward Chalk", 28, "chalk that marks a line the curse cannot cross", "cur-g-grave-salt", 2, { gold: 4, stone: 2 }),
            made("cur-g-black-glass", "Black Glass", 32, "glass made from cursed sand and wound resin", "cur-g-wound-resin", 2, { gold: 6, stone: 3 }),
        ],
        relics: ["Salt line marker", "Unnamed grave", "Grey watch post"],
        forms: [
            form("cur-f-salt-white", "Salt-White Quiet", "The ward has bleached the waste white. Nothing hurts here, and nothing remembers either.", ["#e8e4d8", "#a8a498", "#f8f4e8"], ["Saltglass White Elm", "Saltglass Quiet Moss", "Saltglass Grave Moth"], "Salt Mourner", "Quiet Salt"),
            form("cur-f-red-wound", "Red Wound Bloom", "The curse has opened a red wound. Thorn and sedge grow from it and the heron will not leave.", ["#a84a4a", "#5d2626", "#d88878"], ["Red Wound Thorn", "Blood Sedge", "Wound Beetle"], "Grey Heron", "Salt Wound Resin"),
        ],
        climate: [
            suc("cur-c-grey", "Grey Scrub", "The curse dries into a grey scrub that is merely poor, not actively cruel.", ["#9a9488", "#5d584e", "#c8c0b0"], { condition: -1, corruption: -0.4, food: -1, vegetation: 0.004 }),
            suc("cur-c-saltpan", "Salt Pan", "The wound closes into a hard salt pan with no memory at all.", ["#d8d0c0", "#8a8478", "#f0e8d8"], { condition: -3, corruption: -0.8, food: -3, water: -0.02 }),
        ],
        catastrophes: [
            suc("cur-x-gravefield", "Open Grave Field", "The salt line fails and the old graves open across the waste.", ["#5a5048", "#2a2420", "#8a8070"], { condition: -4, morale: -3, corruption: 4, stone: -2 }),
            suc("cur-x-blackpool", "Black Pool", "The wound sinks into a black pool that reflects nothing.", ["#2f2f38", "#121218", "#5a5a68"], { condition: -3, corruption: 3, water: 0.012, food: -2 }),
        ],
        works: [],
    }),
    "fungal-crystal": freeze({
        signature: sig(
            "fun-spore-ventilation", "Spore Ventilation", "OPEN THE VENT",
            "The caps are counted, a vent shaft opened and an air lock set before the crystal nursery is founded. The last step puts the ventilation on the deep charter.",
            { gold: 10, wood: 6, stone: 8 },
            [
                st("Cap Count", { food: 6, goods: 1, condition: 2 }),
                st("Vent Shaft", { stone: 6, condition: 3, corruption: -0.3 }),
                st("Air Lock", { wood: 6, stone: 6, military: 1, condition: 2 }),
                st("Crystal Nursery", { gold: 38, stone: 12, goods: 2, legitimacy: 0.4, condition: 3 }),
            ],
            { label: "Prism Vent Charter", detail: "The caps, the vents and the nursery now share one air charter.", reward: { gold: 44, stone: 16, goods: 2 } },
        ),
        keystones: [
            key("fun-k-lantern", "Lantern Cap", "fungus", "lights the safe path and feeds the cave moths"),
            key("fun-k-quartz", "Quartz Bloom", "mineral", "the crystal that stores the vent's cold light"),
            key("fun-k-flood-newt", "Flood Newt", "animal", "reads the water film on the crystal and finds the nursery"),
        ],
        specialists: [
            asp("fun-a-lantern-eel", "Lantern Eel", "COLD LIGHT", "Carries a cold light through the sump; every signature step pays 2 extra food.", { food: 2 }),
            asp("fun-a-quartz-spider", "Quartz Spider", "PRISM WEAVE", "Weaves a lens from crystal dust; the completion reward pays 20 extra gold.", { gold: 20 }),
        ],
        disturbances: [
            dis("fun-d-spore-bloom", "Spore Bloom", "the ventilation fails and a warm pocket fills with spores", "the nursery is choked and the air lock is sealed", "OPEN THE VENT before the warm pocket grows"),
            dis("fun-d-crystal-slip", "Crystal Slip", "water undercuts a crystal shelf", "the shelf falls and cuts the dry gallery", "set the AIR LOCK and keep the vent clear"),
        ],
        goods: [
            raw("fun-g-lantern-spore", "Lantern Spores", 10, 2, "glowing spores from the lantern cap"),
            raw("fun-g-crystal-dust", "Crystal Dust", 9, 2, "dust from a safely worked quartz bloom"),
            made("fun-g-cold-lantern", "Cold Lantern", 30, "a lantern that burns without smoke", "fun-g-lantern-spore", 2, { gold: 5, stone: 2 }),
            made("fun-g-prism-powder", "Prism Powder", 33, "powder that splits a lamp into a safe spectrum", "fun-g-crystal-dust", 2, { gold: 6, stone: 4 }),
        ],
        relics: ["Old air shaft", "Crystal chisel", "Spore mask"],
        forms: [
            form("fun-f-lantern", "Lantern Flood", "A warm flood has filled the lower cave. Lantern caps float and the water carries a cold green light.", ["#7ac8a8", "#2f5d4a", "#c8f0d8"], ["Flood Lantern Cap", "Water Crystal Moss", "Flood Cave Newt"], "Flood Lantern Eel", "Lantern Oil"),
            form("fun-f-quartz", "Quartz Dry Garden", "The water is gone and the cave is a dry garden of quartz. Every footstep rings and the air tastes of dust.", ["#c8b8a0", "#6e5d48", "#f0e0c8"], ["Quartz Cap", "Dry Crystal Fern", "Quartz Beetle"], "Sump Quartz Spider", "Quartz Dust"),
        ],
        climate: [
            suc("fun-c-dry", "Dry Crystal Rubble", "The water film dries and the crystal garden collapses into rubble.", ["#b8a890", "#5d5040", "#d8c8b0"], { condition: -2, water: -0.02, food: -2, stone: 4 }),
            suc("fun-c-wet", "Wet Spore Marsh", "The sump rises and the cave becomes a warm spore marsh.", ["#7a9a68", "#3e4a32", "#b8d0a0"], { condition: -1, water: 0.02, food: 3, corruption: 0.4 }),
        ],
        catastrophes: [
            suc("fun-x-collapse", "Cap Collapse", "The cap ceiling gives way and buries the lantern beds.", ["#5a4a3a", "#2a2018", "#8a7a60"], { condition: -4, food: -4, stone: -2, erosion: 0.016 }),
            suc("fun-x-sink", "Crystal Sink", "The crystal dissolves into a mineral sink that glows from below.", ["#8a7a9a", "#3e3448", "#c8b8d8"], { condition: -3, stone: -3, corruption: 2, water: 0.01 }),
        ],
        works: [],
    }),
    "magic-transfigured": freeze({
        signature: sig(
            "tra-form-grammar", "Form Grammar", "READ THE FORM",
            "A scar is read, the new form named and a second shape tested before the prism accord accepts it. The last step makes the form legible to the whole frontier.",
            { gold: 14, stone: 6, wood: 4 },
            [
                st("Read the Scar", { prestige: 1, condition: 2, magic: 0.4 }),
                st("Name the Form", { gold: 10, goods: 1, condition: 2, magic: 0.4 }),
                st("Second Shape", { stone: 6, condition: 3, magic: 0.5, corruption: -0.3 }),
                st("Prism Accord", { gold: 42, prestige: 2, legitimacy: 0.5, condition: 4, magic: 1 }),
            ],
            { label: "Prism Form Accord", detail: "The scar, the name and the second shape now form one readable grammar.", reward: { gold: 48, prestige: 2, magic: 1 } },
        ),
        keystones: [
            key("tra-k-glass-oak", "Glass Oak", "plant", "its clear wood shows the shape the magic is trying to make"),
            key("tra-k-echo-reed", "Echo Reed", "plant", "repeats a name back in the form's own voice"),
            key("tra-k-glass-hare", "Glass Hare", "animal", "its fur records every form the site has worn"),
        ],
        specialists: [
            asp("tra-a-glass-stag", "Glass Stag", "FORM SIGHT", "Sees the shape under the shape; every signature step pays 2 extra goods.", { goods: 2 }),
            asp("tra-a-echo-heron", "Echo Heron", "TRUE ECHO", "Calls a form by its true name; the completion reward pays 24 extra gold.", { gold: 24 }),
        ],
        disturbances: [
            dis("tra-d-form-drift", "Form Drift", "the magic changes the site faster than the name can follow", "the community loses its shape and the resources turn strange", "READ THE FORM and stabilize the grammar"),
            dis("tra-d-echo", "Echo Storm", "a second form answers the first", "two shapes occupy one site and the paths repeat", "name the form at the PRISM ACCORD"),
        ],
        goods: [
            raw("tra-g-glass-leaf", "Glass Leaves", 13, 2, "leaves that ring like small bells"),
            raw("tra-g-echo-nectar", "Echo Nectar", 11, 2, "nectar that repeats the taste of the flower"),
            made("tra-g-mirror-lens", "Mirror Lens", 34, "a lens that shows the true form under the magic", "tra-g-glass-leaf", 2, { gold: 6, stone: 3 }),
            made("tra-g-echo-cord", "Echo Cord", 36, "cord that carries a name through a transfigured site", "tra-g-echo-nectar", 2, { gold: 7, wood: 2 }),
        ],
        relics: ["First-form scar", "Name tablet", "Prism shard"],
        forms: [
            form("tra-f-glasswood", "Glasswood Winter", "The site has chosen a winter form. Glass oak and frost fern hold a bright, brittle silence.", ["#9ac8d8", "#3e5d68", "#e0f0f8"], ["Winter Glass Oak", "Frost Glassfern", "Winter Glass Hare"], "Winter Glass Stag", "Glass Resin"),
            form("tra-f-echowood", "Echowood Summer", "The site has chosen a summer form. Echo oak and reed repeat every sound, and the nectar is never still.", ["#d8c878", "#7a6838", "#f8e8b0"], ["Echo Oak", "Summer Echo Reed", "Echo Moth"], "Summer Echo Heron", "Mirror Nectar"),
        ],
        climate: [
            suc("tra-c-faded", "Faded Glass Scrub", "The magic thins and the glasswood becomes a bright scrub with broken lenses on the ground.", ["#a8b0a0", "#5d6458", "#d8d8c8"], { condition: -1, magic: -0.5, vegetation: 0.004, prestige: -1 }),
            suc("tra-c-mundane", "Mundane Birch", "The form is gone and an ordinary birch wood stands in its place.", ["#8aa878", "#3e5a3a", "#c8d8b0"], { condition: -2, magic: -0.9, wood: 4, prestige: -1 }),
        ],
        catastrophes: [
            suc("tra-x-shatter", "Shatter Field", "The form breaks and leaves a field of bright shards.", ["#b8c8d0", "#6e7a80", "#e8f0f8"], { condition: -4, goods: -3, corruption: 3, vegetation: -0.018 }),
            suc("tra-x-quiet", "Quiet Meadow", "The magic leaves without a successor and a quiet meadow takes the site.", ["#9ab078", "#4e5d3a", "#d8e0b8"], { condition: -2, magic: -0.7, food: 3, prestige: -1 }),
        ],
        works: [],
    }),
    "rare-community": freeze({
        signature: sig(
            "rar-metapopulation", "Metapopulation Exchange", "OPEN A CORRIDOR",
            "Colonies are counted, a corridor cut and seed exchanged before the guardian pact protects the whole network. The last step makes the refuge a shared obligation.",
            { gold: 12, wood: 6, stone: 4 },
            [
                st("Colony Count", { food: 6, prestige: 1, condition: 2 }),
                st("Reopen the Corridor", { wood: 6, stone: 4, relation: 1, condition: 2 }),
                st("Seed Swap", { food: 8, goods: 1, relation: 1, condition: 3 }),
                st("Guardian Pact", { gold: 40, legitimacy: 0.5, prestige: 2, condition: 4 }),
            ],
            { label: "Refugium Guardian Pact", detail: "The colonies, the corridor and the seed swap now protect one network.", reward: { gold: 44, food: 12, prestige: 2 } },
        ),
        keystones: [
            key("rar-k-orchid", "Relict Orchid", "plant", "its flowering marks a colony that has survived the last bottleneck"),
            key("rar-k-skipper", "Relict Skipper", "animal", "moves between the last patches of the rare meadow"),
            key("rar-k-serpentine", "Serpentine Fern", "plant", "grows only on the rare mineral soil and holds it against rain"),
        ],
        specialists: [
            asp("rar-a-falcon", "Serpentine Falcon", "PATCH SIGHT", "Counts every colony from the cliff; every signature step pays 2 extra food.", { food: 2 }),
            asp("rar-a-bee", "Relict Bee", "NARROW FLOWER", "Visits one flower no other bee can reach; the completion reward pays 22 extra gold.", { gold: 22 }),
        ],
        disturbances: [
            dis("rar-d-corridor-cut", "Corridor Cut", "a new fence or fire break splits the last two colonies", "the exchange stops and the rare seed set fails", "OPEN A CORRIDOR before the flowering"),
            dis("rar-d-collector", "Collector Pressure", "a rare specimen becomes suddenly valuable", "the colony is stripped and the guardian pact loses its witnesses", "keep the GUARDIAN PACT and the seed bank closed"),
        ],
        goods: [
            raw("rar-g-seed", "Relict Seed", 15, 2, "seed from a colony that survived a bottleneck"),
            raw("rar-g-serpentine-fibre", "Serpentine Fibre", 10, 2, "strong fibre from the cliff fern"),
            made("rar-g-seed-cake", "Refuge Seed Cake", 31, "a seed cake that can restart a failed colony", "rar-g-seed", 2, { gold: 5, wood: 1 }),
            made("rar-g-serpentine-cloth", "Serpentine Cloth", 33, "cloth that resists rot and salt", "rar-g-serpentine-fibre", 2, { gold: 6, wood: 2 }),
        ],
        relics: ["Old seed bank", "Guardian boundary stone", "Extinct colony marker"],
        forms: [
            form("rar-f-meadow", "Relict Meadow", "The rare meadow has widened. Orchid and sedge cover the old paths, and the skipper is everywhere.", ["#c8b868", "#6e5d2f", "#f0e0a0"], ["Meadow Relict Orchid", "Relict Sedge", "Meadow Relict Bee"], "Meadow Skipper", "Meadow Relict Seed"),
            form("rar-f-serpentine", "Serpentine Cliff", "The rare mineral soil has spread up the cliff. Fern and moss hold a green ledge above the ordinary wood.", ["#7a9a78", "#3e5a4a", "#b8d0b0"], ["Cliff Serpentine Fern", "Cliff Moss", "Cliff Snail"], "Cliff Serpentine Falcon", "Serpentine Stone"),
        ],
        climate: [
            suc("rar-c-refuge", "Shrubby Refugium", "The rare community survives in a shrubby refugium around the last spring.", ["#9aa878", "#4e5d3a", "#d8d8b8"], { condition: -1, food: 2, vegetation: 0.006, prestige: -1 }),
            suc("rar-c-cliff", "Open Cliff", "The soil dries and the community retreats to an open cliff face.", ["#a89878", "#5d4e38", "#d8c8a8"], { condition: -3, food: -2, erosion: 0.012, prestige: -1 }),
        ],
        catastrophes: [
            suc("rar-x-landslide", "Landslide Scar", "A slope fails and buries the richest rare patch.", ["#8a7a60", "#4e4030", "#c8b898"], { condition: -4, food: -4, erosion: 0.022 }),
            suc("rar-x-pioneer", "Pioneer Bank", "The scar is colonised by common pioneers before the rare seed can return.", ["#9aa868", "#4e5a32", "#d0d8a0"], { condition: -2, food: 2, prestige: -1, vegetation: 0.008 }),
        ],
        works: [],
    }),
    "historic-landform": freeze({
        signature: sig(
            "his-estate-reconstruction", "Estate Reconstruction", "RECONSTRUCT LANDSCAPE",
            "A furrow is surveyed, a wall rebuilt and an orchard restored before the house, the charter and the living museum are opened. Each step reads a different historical layer out of the present ground.",
            { gold: 14, wood: 8, stone: 6 },
            [
                st("Survey the Furrow", { food: 6, prestige: 1, condition: 2 }),
                st("Rebuild the Wall", { stone: 6, wood: 4, legitimacy: 0.3, condition: 2 }),
                st("Restore the Orchard", { food: 12, wood: 4, condition: 3 }),
                st("Open the House", { gold: 34, legitimacy: 0.5, prestige: 1, condition: 3 }),
            ],
            { label: "Living Estate Charter", detail: "The furrow, the wall, the orchard and the house now read as one landscape.", reward: { gold: 42, food: 14, prestige: 2 } },
        ),
        keystones: [
            key("his-k-ridge-grass", "Ridge Furrow Grass", "plant", "grows only on the old plough ridge and marks the field system"),
            key("his-k-cornflower", "Headland Cornflower", "plant", "survives on the unploughed headland and dates the rotation"),
            key("his-k-orchard-bee", "Orchard Bee", "animal", "nests in the old orchard wall and pollinates the restored trees"),
        ],
        specialists: [
            asp("his-a-furrow-hare", "Furrow Hare", "LAYER READ", "Reads the old furrow under the new grass; every signature step pays 2 extra food.", { food: 2 }),
            asp("his-a-orchard-owl", "Orchard Owl", "WALL MEMORY", "Nests in the rebuilt wall; the completion reward pays 24 extra gold.", { gold: 24 }),
        ],
        disturbances: [
            dis("his-d-plough", "Deep Plough", "a new plough cuts through the old ridge", "the furrow layer is mixed and the field system becomes unreadable", "SURVEY THE FURROW before ploughing"),
            dis("his-d-wall", "Wall Fall", "frost and roots bring down the old orchard wall", "the bee nest is lost and the orchard layer is buried", "REBUILD THE WALL before the next frost"),
        ],
        goods: [
            raw("his-g-grain", "Old-field Grain", 9, 2, "grain from a field that has not been deep-ploughed"),
            raw("his-g-apples", "Orchard Apples", 11, 2, "apples from the restored orchard"),
            made("his-g-flour", "Heritage Flour", 26, "flour milled from the old-field grain", "his-g-grain", 2, { gold: 4, wood: 2 }),
            made("his-g-vinegar", "Cider Vinegar", 30, "orchard cider vinegar for the estate kitchen", "his-g-apples", 2, { gold: 5, wood: 2 }),
        ],
        relics: ["Plough ridge", "Orchard wall", "Manor foundation", "Charter stone", "Oast house", "Field boundary oak"],
        forms: [
            form("his-f-openfield", "Open-Field Memory", "The old open field has returned. Ridge and furrow run under a thin crop and the headland flowers are back.", ["#c8b878", "#6e5d38", "#f0e0b0"], ["Open-field Ridge Grass", "Open-field Cornflower", "Furrow Beetle"], "Open-field Hare", "Old-field Wheat"),
            form("his-f-orchard", "Orchard Ruin", "The orchard has taken the house. Fallen apples, moss and bees fill the rooms, and the wall is still warm.", ["#a8b078", "#4e5a38", "#d8e0b0"], ["Orchard Moss", "Fallen Apple", "Ruined Orchard Bee"], "Ruined Orchard Owl", "Cider Pear"),
        ],
        climate: [
            suc("his-c-commons", "Scrubby Commons", "The estate fields revert to scrubby common and the layers close over.", ["#9a9a78", "#4e5040", "#c8c8a8"], { condition: -1, food: -1, wood: 3, vegetation: 0.008 }),
            suc("his-c-dry", "Dry Ridge", "The ridge dries and the old furrows show through the dead grass.", ["#b8a878", "#5d4e38", "#d8c8a0"], { condition: -2, food: -3, erosion: 0.012, prestige: -1 }),
        ],
        catastrophes: [
            suc("his-x-barn", "Collapsed Barn", "The last standing barn goes down and buries the estate yard.", ["#6e5a48", "#2f2620", "#a89070"], { condition: -3, wood: -4, food: -2, prestige: -1 }),
            suc("his-x-nettle", "Nettle Waste", "The yard fills with nettle and the historical layers vanish under it.", ["#5a6e48", "#2f3a28", "#8a9a68"], { condition: -2, food: -2, vegetation: 0.012, prestige: -1 }),
        ],
        works: [
            work("his-w-furrow", "Rod the Ridge Furrows", "Walk the ridge and furrow with a rod and record the field system before it is ploughed away.", { gold: 10, wood: 4 }, { food: 8, prestige: 1, condition: 2 }),
            work("his-w-wall", "Rebuild the Orchard Wall", "Reset the fallen stone and leave the bee niches open.", { gold: 14, stone: 8 }, { condition: 3, wood: 4, legitimacy: 0.3 }),
            work("his-w-orchard", "Graft the Old Varieties", "Graft the old apple varieties and reopen the headland path.", { gold: 18, food: 6 }, { food: 14, prestige: 1, condition: 3 }),
            work("his-w-house", "Open the Manor House", "Clear the fallen roof and open the hall as a field museum.", { gold: 24, stone: 8, wood: 6 }, { gold: 38, legitimacy: 0.5, prestige: 2 }),
            work("his-w-charter", "Read the Charter Stone", "Decipher the estate charter and compare it with the living field boundaries.", { gold: 20, stone: 4 }, { legitimacy: 0.7, prestige: 2, relation: 1 }),
            work("his-w-museum", "Found the Living Museum", "Tie the furrow, wall, orchard, house and charter into one walkable landscape.", { gold: 30, wood: 8, stone: 6 }, { gold: 52, food: 12, prestige: 3, legitimacy: 0.8, condition: 4 }),
        ],
    }),
    "climate-shift": freeze({
        signature: sig(
            "cli-assisted-migration", "Assisted Migration", "PLANT THE NORTH PLOT",
            "Seed provenance is recorded, a north plot planted and a shelter belt raised before the moving refuge is accepted. The last step makes migration a standing policy.",
            { gold: 12, wood: 8, food: 4 },
            [
                st("Seed Provenance", { food: 6, prestige: 1, condition: 2 }),
                st("North Plot", { wood: 6, food: 8, condition: 3, vegetation: 0.004 }),
                st("Shelter Belt", { wood: 8, stone: 4, condition: 3, erosion: -0.004 }),
                st("Moving Refuge", { gold: 40, food: 12, legitimacy: 0.5, relation: 1, condition: 4 }),
            ],
            { label: "Moving Refuge Policy", detail: "The provenance, the north plot and the shelter belt now move together.", reward: { gold: 44, food: 16, prestige: 1 } },
        ),
        keystones: [
            key("cli-k-birch", "Dwarf Birch", "plant", "the first woody species to follow the retreating cold"),
            key("cli-k-feather", "Feather Grass", "plant", "holds the steppe soil when the old grass fails"),
            key("cli-k-steppe-vole", "Steppe Vole", "animal", "moves seed north along the new grass corridor"),
        ],
        specialists: [
            asp("cli-a-eagle", "Steppe Eagle", "THERMAL READ", "Rides the new warm updraft; every signature step pays 2 extra food.", { food: 2 }),
            asp("cli-a-marten", "Pine Marten", "RANGE MARK", "Marks the new northern range; the completion reward pays 22 extra gold.", { gold: 22 }),
        ],
        disturbances: [
            dis("cli-d-false-spring", "False Spring", "a warm week wakes the north plot before the last frost", "the new seedlings are cut back and the provenance is lost", "PLANT THE NORTH PLOT after the last frost"),
            dis("cli-d-drought", "Drought Pulse", "three dry years follow the planting", "the shelter belt fails and the steppe opens", "raise the SHELTER BELT before the dry years"),
        ],
        goods: [
            raw("cli-g-steppe-wool", "Steppe Wool", 10, 2, "wool from the new steppe herds"),
            raw("cli-g-dry-resin", "Dry Resin", 8, 2, "resin from the drought-stressed pines"),
            made("cli-g-steppe-felt", "Steppe Felt", 28, "felt that sheds heat and keeps the north plot warm", "cli-g-steppe-wool", 2, { gold: 4, wood: 2 }),
            made("cli-g-climate-ledger", "Climate Ledger", 34, "a bound record of provenance, frost and northward range", "cli-g-dry-resin", 2, { gold: 6, wood: 3 }),
        ],
        relics: ["Old frost marker", "Abandoned farm", "Drought ring"],
        forms: [
            form("cli-f-birch", "Birch-Steppe Transition", "The north plot has become a birch-steppe mosaic. Grass and small trees share the ground and the voles are everywhere.", ["#b8b878", "#5d5a38", "#e8e0b0"], ["North-Plot Dwarf Birch", "North-Plot Feather Grass", "North-Plot Vole"], "North-Plot Eagle", "North-Plot Wool"),
            form("cli-f-dry-pine", "Dry Pine Edge", "The pines have opened into a dry edge. Needle moss and borers work the dead wood while the marten follows.", ["#a8a878", "#4e5038", "#d8d0a0"], ["Dry Pine", "Needle Moss", "Pine Borer"], "North-Range Marten", "Dry-Edge Resin"),
        ],
        climate: [
            suc("cli-c-steppe", "Feather-Grass Steppe", "The old wood gives way to open feather-grass steppe.", ["#c8b878", "#6e5d38", "#f0e0b0"], { condition: -2, food: 2, wood: -3, vegetation: -0.012 }),
            suc("cli-c-oak", "Dry Oak Scrub", "A dry oak scrub holds the slope above the new steppe.", ["#a8a868", "#4e502f", "#d8d0a0"], { condition: -1, food: 1, wood: 2, vegetation: -0.004, erosion: 0.008 }),
        ],
        catastrophes: [
            suc("cli-x-sand", "Blown Sand", "The shelter belt fails and the north plot is buried in blown sand.", ["#d8c8a0", "#8a7a5a", "#f0e0c0"], { condition: -4, food: -4, erosion: 0.026, wood: -2 }),
            suc("cli-x-hollow", "Dry Hollow", "The drought leaves a dry hollow where the north plot stood.", ["#b8a878", "#5d4e38", "#d8c8a8"], { condition: -3, food: -2, water: -0.02, vegetation: -0.014 }),
        ],
        works: [],
    }),
    "catastrophe-belt": freeze({
        signature: sig(
            "cat-succession-garden", "Succession Garden", "SOW PIONEERS",
            "A pioneer plot is sown, a nurse coppice planted and a soil net laid before the return meadow is opened. The last step writes recovery into the frontier charter.",
            { gold: 12, wood: 8, stone: 6 },
            [
                st("Pioneer Plot", { food: 6, condition: 2, vegetation: 0.006 }),
                st("Nurse Coppice", { wood: 6, food: 6, condition: 3, vegetation: 0.008 }),
                st("Soil Net", { wood: 6, stone: 6, condition: 3, erosion: -0.008 }),
                st("Return Meadow", { gold: 38, food: 14, legitimacy: 0.5, prestige: 1, condition: 4 }),
            ],
            { label: "Return Meadow Charter", detail: "Pioneer, nurse and soil net now hold one recovery calendar.", reward: { gold: 42, food: 18, prestige: 1 } },
        ),
        keystones: [
            key("cat-k-salt-grass", "Saltmarsh Grass", "plant", "the first root in a drowned or salted field"),
            key("cat-k-pioneer-beetle", "Pioneer Beetle", "animal", "carries seed into the raw scar"),
            key("cat-k-ash-birch", "Ash Birch", "plant", "nurses a burnt wood back into leaf"),
        ],
        specialists: [
            asp("cat-a-sparrow", "Saltmarsh Sparrow", "SALT READ", "Nests in the first pioneer grass; every signature step pays 2 extra food.", { food: 2 }),
            asp("cat-a-stork", "Black Stork", "SCAR WALK", "Walks the raw scar without losing the path; the completion reward pays 22 extra gold.", { gold: 22 }),
        ],
        disturbances: [
            dis("cat-d-second-blow", "Second Blow", "a second storm hits before the nurse coppice roots", "the pioneer plot is erased and the soil net is buried", "SOW PIONEERS and stake the nurse coppice"),
            dis("cat-d-salt", "Salt Pulse", "a storm surge leaves salt in the new soil", "the return meadow fails and the scar widens", "lay the SOIL NET and flush the salt"),
        ],
        goods: [
            raw("cat-g-ash-glass", "Ash Glass", 11, 2, "glass fused in a burnt scar"),
            raw("cat-g-salt-hay", "Saltmarsh Hay", 9, 2, "hay cut from the first pioneer grass"),
            made("cat-g-pioneer-brick", "Pioneer Brick", 29, "brick tempered with ash glass and salt hay", "cat-g-ash-glass", 2, { gold: 5, stone: 2 }),
            made("cat-g-storm-lash", "Storm Lash", 27, "salt hay rope for tying down a recovery frame", "cat-g-salt-hay", 2, { gold: 4, wood: 2 }),
        ],
        relics: ["Storm ridge", "Buried field line", "Refuge mound"],
        forms: [
            form("cat-f-saltmarsh", "Pioneer Saltmarsh", "The scar has become a young saltmarsh. Grass and glasswort hold the mud and the sparrow has returned.", ["#8aa878", "#3e5a4a", "#c8d8b0"], ["Pioneer Saltmarsh Grass", "Glasswort", "Saltmarsh Beetle"], "Pioneer Sparrow", "Pioneer Hay"),
            form("cat-f-ashwood", "Birch Ash Wood", "The burn has become a birch ash wood. Fire moss and ash borers work the dead trunks while the stork nests above.", ["#b8b8a0", "#5d5d4a", "#e0e0c8"], ["Birch Ash", "Fire Moss", "Ash Borer"], "Ashwood Stork", "Ashwood Glass"),
        ],
        climate: [
            suc("cat-c-lagoon", "Open Lagoon", "The recovered field drowns again and becomes an open lagoon.", ["#6aa8b8", "#2f5d68", "#b8e0e8"], { condition: -2, food: 3, water: 0.03, vegetation: -0.01 }),
            suc("cat-c-breach", "Dry Breach", "The lagoon drains through a new breach and leaves a dry flat.", ["#c8b890", "#7a6a4a", "#e8d8b0"], { condition: -3, food: -3, water: -0.02, erosion: 0.016 }),
        ],
        catastrophes: [
            suc("cat-x-drowned", "Drowned Field", "A storm surge drowns the recovery plot and the field line disappears under water.", ["#5a8a98", "#2f4a58", "#a8c8d0"], { condition: -4, food: -4, water: 0.03, wood: -2 }),
            suc("cat-x-tidal", "Open Tidal Flat", "The drowned field opens into a bare tidal flat.", ["#b8a880", "#6e5d48", "#d8c8a0"], { condition: -3, food: -2, water: 0.012, vegetation: -0.016 }),
        ],
        works: [],
    }),
});

export const BIOME_FRONTIER_IDENTITY_IDS = freeze(Object.keys(BIOME_FRONTIER_IDENTITIES));
