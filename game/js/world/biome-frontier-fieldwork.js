// 1.2.23.2-16 — the fieldwork layer of the fifteen frontier biomes.
//
// Pure data, merged into the one existing frontier ledger. Each family gains
// five linked field notes (find, examine, interpret, conclude, apply), two
// three-step orders and two extra cycles. The notes and orders are deliberate
// player actions, not another automatic counter; the cycles keep using the
// existing bounded yearly settle pass.
const freeze = Object.freeze;
const reward = (value = {}) => freeze({
    gold: 0, food: 0, wood: 0, stone: 0, morale: 0, legitimacy: 0,
    relation: 0, military: 0, magic: 0, corruption: 0, goods: 0,
    prestige: 0, condition: 0, extent: 0, charter: false, ...value,
});
const note = (id, stage, label, detail, requires, grant) => freeze({
    id, stage, label, detail, requires: freeze({ ...requires }), reward: reward(grant),
});
const step = (id, label, detail, requires, cost, grant) => freeze({
    id, label, detail, requires: freeze({ ...requires }), cost: freeze({ gold: 0, wood: 0, stone: 0, ...cost }), reward: reward(grant),
});
const order = (id, label, detail, steps, completion) => freeze({
    id, label, detail, steps: freeze(steps), completion: reward(completion),
});
const cycle = (id, label, rhythm, detail, period, phaseLabels, harvestPhase, regenerationPhase, grant) => freeze({
    id, label, rhythm, detail, period, phaseLabels: freeze(phaseLabels),
    harvestPhase, regenerationPhase, reward: reward(grant), identity: true,
});
const family = value => freeze({
    notes: freeze(value.notes),
    orders: freeze(value.orders),
    cycles: freeze(value.cycles),
    chainReward: reward(value.chainReward),
});

export const BIOME_FRONTIER_FIELDWORK = freeze({
    "savanna-dry-woodland": family({
        notes: [
            note("sav-fn-1", 1, "Redgrass Burn Line", "An old burn line is still readable in the red grass: ash, open seed and the first green edge mark the safe fire corridor.", { surveyed: true }, { gold: 20, food: 4 }),
            note("sav-fn-2", 2, "Termite Mound Cross-Section", "The cross-section shows damp chambers, root remains and the mound's line of generations. The ground beneath the grass is a water store of its own.", { deep: true }, { gold: 26, wood: 4 }),
            note("sav-fn-3", 3, "Herd Path in the Grass", "The herd does not take the shortest way, but the old termite rim. The path joins the fire window, the watering place and the market square.", { signature: 2 }, { gold: 34, goods: 1 }),
            note("sav-fn-4", 4, "Firebreak Charter", "The firebreak line is bound to the relic at the old cattle kraal. Only the signature turns a track into a shared obligation.", { signature: 2, relic: 2 }, { gold: 42, prestige: 1 }),
            note("sav-fn-5", 5, "Redpass Seed Register", "The register records every grass kind, every burn month and every herd rotation. Redpass becomes a readable, repeatable landscape.", { signature: 4 }, { gold: 58, goods: 2 }),
        ],
        orders: [
            order("sav-fo-1", "Open the Red Pasture Again", "The old pasture is cut by thorn scrub and false fires. Three steps lead from the burn line through the first herd to the council charter.", [
                step("sav-fo-1-s1", "Walk the Burn Line", "Compare the safe fire line with the old kraal wall and mark the open grass.", { surveyed: true }, { gold: 6 }, { food: 4, condition: 1 }),
                step("sav-fo-1-s2", "Lead the First Herd Back", "Lead a small herd to the termite rim; its way opens the grass seed and carries it into the open ground.", { signature: 1 }, { gold: 10, wood: 4 }, { gold: 18, relation: 1 }),
                step("sav-fo-1-s3", "Anchor the Firebreak in the Council", "Bind the pasture to the signature and the local voice, so the next fire is not a punishment again.", { signature: 2 }, { gold: 14, wood: 6 }, { gold: 30, prestige: 1 }),
            ], { gold: 55, legitimacy: 0.5, condition: 1 }),
            order("sav-fo-2", "Seed and Market Together", "The savanna can yield grain, resin and firecord if the harvest spares the rootstock. The order joins deep sample, harvest and market.", [
                step("sav-fo-2-s1", "Deep Root Sample", "Take a root sample from the termite rim and read the seed bank beneath the burn horizon.", { deep: true }, { gold: 8 }, { gold: 16, stone: 4 }),
                step("sav-fo-2-s2", "Harvest Without Clearing", "Take a handful of ember pods and resin without opening the rootstock.", { any: [{ harvested: 1 }, { notes: 2 }] }, { gold: 10, stone: 4 }, { gold: 20, food: 4 }),
                step("sav-fo-2-s3", "Supply the Redpass Market", "Deliver a load of firecord or seed by the old caravan road and hold the price against the next drought.", { any: [{ notes: 3 }, { cycleHarvests: 1 }] }, { gold: 12, wood: 4 }, { gold: 34, goods: 1 }),
            ], { gold: 50, relation: 1, goods: 1 }),
        ],
        cycles: [
            cycle("sav-fc-1", "Redgrass Pasture Year", "SHORT RHYTHM · 5 YEARS", "The grass returns in a short rhythm: first green, fire window, herd and rest turn over five years. The fire window pays fodder, the rest restores the termite rim.", 5, ["First Green", "Fire Window", "Herd", "Rest"], 1, 3, { gold: 18, food: 6, condition: 1 }),
            cycle("sav-fc-2", "Great Herd Migration", "ESCALATION · 13 YEARS", "The great migration gathers over years until the drive, the calving and the dust carry all of Redpass. The peak pays gold, food and diplomatic ties.", 13, ["Gathering", "Drive", "Calving", "Dust"], 2, 3, { gold: 65, food: 18, relation: 1, morale: 1 }),
        ],
        chainReward: { gold: 85, prestige: 2, condition: 2, goods: 2 },
    }),
    "mangrove": family({
        notes: [
            note("man-fn-1", 1, "Root Net at Low Tide", "At low tide the root net lies bare: support plants, breathing roots and the first fish fry show where the mud still lives.", { surveyed: true }, { gold: 20, food: 4 }),
            note("man-fn-2", 2, "Salt Wedge in the Brackish Water", "The salt wedge moves with the moon. A series of readings over three tides separates the living channel from the salted side arm.", { deep: true }, { gold: 26, wood: 4 }),
            note("man-fn-3", 3, "Crab Colony on the Mud", "The crabs do not dig at random: their burrows keep the mud open and carry the propagules into the lee.", { signature: 2 }, { gold: 34, goods: 1 }),
            note("man-fn-4", 4, "Storm Flood Mark", "The old flood mark at the fish-weir relic stands higher than the new dike. The difference explains why the Root Weir must move.", { signature: 2, relic: 2 }, { gold: 42, prestige: 1 }),
            note("man-fn-5", 5, "Brackwater Nursery Charter", "The charter joins tide, propagule bank, crabs and market. Every future harvest is measured at the nursery.", { signature: 4 }, { gold: 58, wood: 8 }),
        ],
        orders: [
            order("man-fo-1", "Open the Creek Again", "A silted creek chokes the inner basin. Three steps bring tide, root and warden together again.", [
                step("man-fo-1-s1", "Sight the Creek Mouth", "Sight the old mouth at low water and clear the first bed.", { surveyed: true }, { gold: 6 }, { food: 4, condition: 1 }),
                step("man-fo-1-s2", "Set the Propagules", "Set propagules on the cleared bank and hold them with a temporary Root Weir.", { signature: 1 }, { gold: 10, wood: 4 }, { gold: 18, wood: 4 }),
                step("man-fo-1-s3", "Anchor the Tide in the Council", "Agree the opening with the signature and the neighbouring harbours, so the next storm does not close it again.", { signature: 2 }, { gold: 14, wood: 6 }, { gold: 30, relation: 1 }),
            ], { gold: 55, relation: 1, condition: 1 }),
            order("man-fo-2", "Propagules for the Market", "The nursery can yield a surplus if the market does not strip the root. Deep sample, crab harvest and tannin join ecology and trade.", [
                step("man-fo-2-s1", "Read the Salt Profile", "Take a salt profile from the inner basin and mark the drinkable line.", { deep: true }, { gold: 8 }, { gold: 16, stone: 4 }),
                step("man-fo-2-s2", "Harvest Crabs Gently", "Take only the large males and leave the bearing females in the mud.", { any: [{ harvested: 1 }, { notes: 2 }] }, { gold: 10, stone: 4 }, { gold: 20, food: 4 }),
                step("man-fo-2-s3", "Deliver Tannin and Mats", "Deliver tannin and root-weir mats to the coast harbours without cutting the young nursery.", { any: [{ notes: 3 }, { cycleHarvests: 1 }] }, { gold: 12, wood: 4 }, { gold: 34, goods: 1 }),
            ], { gold: 50, relation: 1, goods: 1 }),
        ],
        cycles: [
            cycle("man-fc-1", "Tide Nursery Rhythm", "SHORT RHYTHM · 5 YEARS", "Five years follow bloom, propagule, settlement and spring tide. The spring tide opens the market, the settlement pays in wood and fodder.", 5, ["Bloom", "Propagule", "Settlement", "Spring Tide"], 3, 2, { gold: 18, wood: 4, food: 4 }),
            cycle("man-fc-2", "Delta Century", "ESCALATION · 13 YEARS", "Silt, roots and channels shift the delta over thirteen years. The channel shift pays gold, ties and a new trade route.", 13, ["Silt Surge", "Root Lift", "Channel Shift", "Delta Rest"], 2, 3, { gold: 65, wood: 10, relation: 1, morale: 1 }),
        ],
        chainReward: { gold: 85, prestige: 2, condition: 2, wood: 10 },
    }),
    "coral-coast": family({
        notes: [
            note("cor-fn-1", 1, "Coral Skeleton on the Reef Roof", "On the reef roof a fresh skeleton lies beside healthy staghorn coral. The broken edge shows where the last storm opened the frame.", { surveyed: true }, { gold: 20, food: 4 }),
            note("cor-fn-2", 2, "Fish Census on the Reef Roof", "The census counts cleaner wrasse, parrotfish and the first young fish. A reef without cleaners is no stable reef.", { deep: true }, { gold: 26, wood: 4 }),
            note("cor-fn-3", 3, "Thermal Spring in the Reef", "A warm spring beneath the reef explains the sulfur stains. The Thermal Garden is not damage but a second habitat.", { signature: 2 }, { gold: 34, goods: 1 }),
            note("cor-fn-4", 4, "Spawning Reserve at the Weir", "The old fish-weir relics mark the spawning bay. The reserve must lie outside the boat lane, or the shoal will not return.", { signature: 2, relic: 2 }, { gold: 42, prestige: 1 }),
            note("cor-fn-5", 5, "Turquoise Reef Charter", "The charter joins nursery, census, spawning bay and pearl market. Every future harvest is checked at the reef roof.", { signature: 4 }, { gold: 58, goods: 2 }),
        ],
        orders: [
            order("cor-fo-1", "Steady the Reef Roof", "The broken reef roof loses sand and spawning ground. Three steps set frame, cleaners and reserve together again.", [
                step("cor-fo-1-s1", "Map the Broken Edge", "Map the broken edge at low water and mark the stable frame line.", { surveyed: true }, { gold: 6 }, { food: 4, condition: 1 }),
                step("cor-fo-1-s2", "Set a Reef Frame", "Set a new Reef Frame and seed it with coral plugs.", { signature: 1 }, { gold: 10, wood: 4 }, { gold: 18, goods: 1 }),
                step("cor-fo-1-s3", "Guard the Spawning Bay", "Secure the spawning bay with the census and the local fisher order.", { signature: 2 }, { gold: 14, wood: 6 }, { gold: 30, prestige: 1 }),
            ], { gold: 55, prestige: 1, condition: 1 }),
            order("cor-fo-2", "Pearl Cement and Fish Market", "The reef yields lime, spawn and glass, but only a gentle harvest keeps the market through the season. Depth, harvest and trade are joined.", [
                step("cor-fo-2-s1", "Survey the Reef Gap", "Measure the depth of the old reef chamber and fix the safe place to take.", { deep: true }, { gold: 8 }, { gold: 16, stone: 4 }),
                step("cor-fo-2-s2", "Take Spawn Gently", "Take a small spawn sample without opening the spawn cloud.", { any: [{ harvested: 1 }, { notes: 2 }] }, { gold: 10, stone: 4 }, { gold: 20, food: 4 }),
                step("cor-fo-2-s3", "Deliver Pearl Cement", "Deliver Pearl Cement and Reef Glass to the coast workshop and hold the price against the storm season.", { any: [{ notes: 3 }, { cycleHarvests: 1 }] }, { gold: 12, wood: 4 }, { gold: 34, goods: 1 }),
            ], { gold: 50, relation: 1, goods: 1 }),
        ],
        cycles: [
            cycle("cor-fc-1", "Reef Spawning Year", "SHORT RHYTHM · 5 YEARS", "Five years follow spawn, larvae, settlement and spawning window. The spawning window pays food and goods, the settlement repairs the frame.", 5, ["Spawn", "Larvae", "Settlement", "Spawning Window"], 3, 2, { gold: 18, food: 4, goods: 1 }),
            cycle("cor-fc-2", "Coral Generation", "ESCALATION · 13 YEARS", "The reef generation grows over thirteen years from pioneer coral to a closed roof. The closing pays prestige, gold and a new spawning bay.", 13, ["Pioneer", "Growth", "Roof", "Spawning Bay"], 2, 3, { gold: 65, goods: 2, prestige: 1, condition: 1 }),
        ],
        chainReward: { gold: 85, prestige: 2, condition: 2, goods: 2 },
    }),
    "alpine-grassland": family({
        notes: [
            note("alp-fn-1", 1, "Snow Edge on the Ridge", "The snow edge lies lower than last year. A post from the old shieling shows how fast the pasture season shrinks.", { surveyed: true }, { gold: 20, food: 4 }),
            note("alp-fn-2", 2, "Pasture Line in the Rock", "The pasture line follows not the height but the film of water on the rock. A deep sample separates safe ground from the slide.", { deep: true }, { gold: 26, wood: 4 }),
            note("alp-fn-3", 3, "Avalanche Tongue", "The avalanche tongue carries fine stone and seed from the high country. Where it settles, a new pasture grows in a few years.", { signature: 2 }, { gold: 34, goods: 1 }),
            note("alp-fn-4", 4, "Shieling Charter", "The old shieling charter names pasture, water and the winter way. Without the signature it stays a paper without a shared charge.", { signature: 2, relic: 2 }, { gold: 42, prestige: 1 }),
            note("alp-fn-5", 5, "High Pasture Charter", "The charter joins snow line, shieling, herd and market. Every future alpine season is measured at the snow edge.", { signature: 4 }, { gold: 58, food: 8 }),
        ],
        orders: [
            order("alp-fo-1", "Secure the High Pasture", "The shieling path is unclear after the last winter. Three steps join snow survey, hay reserve and high pasture charter.", [
                step("alp-fo-1-s1", "Set Snow Posts", "Set new snow posts on the ridge and clear the old shieling path.", { surveyed: true }, { gold: 6 }, { food: 4, condition: 1 }),
                step("alp-fo-1-s2", "Lay a Hay Reserve", "Lay a hay reserve for the first herd and store it dry.", { signature: 1 }, { gold: 10, wood: 4 }, { gold: 18, food: 4 }),
                step("alp-fo-1-s3", "Anchor the High Pasture", "Anchor the pasture with the signature and the alpine commoners as a shared charter.", { signature: 2 }, { gold: 14, wood: 6 }, { gold: 30, relation: 1 }),
            ], { gold: 55, legitimacy: 0.5, condition: 1 }),
            order("alp-fo-2", "Felt and Mountain Cheese", "Wool, snowbell and herbs carry the winter. The order joins deep sample, herd work and the market of the valley towns.", [
                step("alp-fo-2-s1", "Measure the Rock Water", "Measure the water beneath the pasture and mark the safe watering place.", { deep: true }, { gold: 8 }, { gold: 16, stone: 4 }),
                step("alp-fo-2-s2", "Shear the Wool", "Take the first shearing without opening the herd's winter coat.", { any: [{ harvested: 1 }, { notes: 2 }] }, { gold: 10, stone: 4 }, { gold: 20, food: 4 }),
                step("alp-fo-2-s3", "Deliver Felt and Cordial", "Deliver Alpine Felt and Highland Cordial to the valley towns and keep the winter way open.", { any: [{ notes: 3 }, { cycleHarvests: 1 }] }, { gold: 12, wood: 4 }, { gold: 34, goods: 1 }),
            ], { gold: 50, relation: 1, goods: 1 }),
        ],
        cycles: [
            cycle("alp-fc-1", "Snowmelt Pasture Year", "SHORT RHYTHM · 5 YEARS", "Five years follow snowmelt, first pasture, high summer and first frost. The high pasture pays fodder and wool, the frost repairs the turf.", 5, ["Snowmelt", "First Pasture", "High Summer", "First Frost"], 1, 3, { gold: 18, food: 6, wood: 3 }),
            cycle("alp-fc-2", "Glacier Generation", "ESCALATION · 13 YEARS", "The glacier retreats over thirteen years and frees new rock ground. The freeing pays stone, prestige and a new high pasture.", 13, ["Retreat", "Rock Ground", "Pioneer Pasture", "New Alp"], 2, 3, { gold: 65, stone: 10, prestige: 1, condition: 1 }),
        ],
        chainReward: { gold: 85, prestige: 2, condition: 2, food: 10 },
    }),
    "subarctic-shrub": family({
        notes: [
            note("sub-fn-1", 1, "Thaw Pit in the Peat", "A thaw pit has opened the peat. The exposed roots smell of methane, and the old winter way is no longer safe.", { surveyed: true }, { gold: 20, food: 4 }),
            note("sub-fn-2", 2, "Berry Bank Beneath the Moss", "Beneath the moss lies an old berry bank of cloudberry and birch sap. The deep sample shows how the permafrost kept it.", { deep: true }, { gold: 26, wood: 4 }),
            note("sub-fn-3", 3, "Permafrost Crack", "The crack in the permafrost follows an old stream bed. Where the water seeps out, a new Thaw Pond forms.", { signature: 2 }, { gold: 34, goods: 1 }),
            note("sub-fn-4", 4, "Winter Pasture Pact", "The old pact at the reindeer pit relic names winter pasture, Thaw Pond and the wandering herd. The signature turns it into a readable border.", { signature: 2, relic: 2 }, { gold: 42, prestige: 1 }),
            note("sub-fn-5", 5, "Dwarf Birch Winter Register", "The register joins thaw stakes, berry bank and winter pasture. Every future frost season is checked against it.", { signature: 4 }, { gold: 58, wood: 8 }),
        ],
        orders: [
            order("sub-fo-1", "Close the Thaw Pit Path", "The old path crosses a fresh thaw pit. Three steps secure the herd, the path and the winter peace.", [
                step("sub-fo-1-s1", "Survey the Thaw Pit", "Survey the edge of the thaw pit and move the old path.", { surveyed: true }, { gold: 6 }, { food: 4, condition: 1 }),
                step("sub-fo-1-s2", "Set a Thaw Stake", "Set a new Thaw Stake and peg out the winter pasture.", { signature: 1 }, { gold: 10, wood: 4 }, { gold: 18, food: 4 }),
                step("sub-fo-1-s3", "Renew the Winter Pact", "Renew the winter pact with the signature and the reindeer herders.", { signature: 2 }, { gold: 14, wood: 6 }, { gold: 30, relation: 1 }),
            ], { gold: 55, relation: 1, condition: 1 }),
            order("sub-fo-2", "Berries and Birch Tar", "Cloudberry, peat and birch tar carry the winter. The order joins deep sample, gentle harvest and trade with the north harbours.", [
                step("sub-fo-2-s1", "Read the Permafrost Core", "Read a shallow core from the safe peat and date the old berry bank.", { deep: true }, { gold: 8 }, { gold: 16, stone: 4 }),
                step("sub-fo-2-s2", "Pick Berries Gently", "Pick cloudberry and cranberry without opening the root cover.", { any: [{ harvested: 1 }, { notes: 2 }] }, { gold: 10, stone: 4 }, { gold: 20, food: 4 }),
                step("sub-fo-2-s3", "Deliver Birch Tar", "Deliver Birch Tar and Permafrost Salve to the north harbours and secure the winter store.", { any: [{ notes: 3 }, { cycleHarvests: 1 }] }, { gold: 12, wood: 4 }, { gold: 34, goods: 1 }),
            ], { gold: 50, relation: 1, goods: 1 }),
        ],
        cycles: [
            cycle("sub-fc-1", "Thaw Berry Round", "SHORT RHYTHM · 5 YEARS", "Five years follow snowmelt, berry round, frost and rest. The berry round pays food and wood, the rest closes the Thaw Pond.", 5, ["Snowmelt", "Berry Round", "Frost", "Rest"], 1, 3, { gold: 18, food: 6, wood: 4 }),
            cycle("sub-fc-2", "Permafrost Generation", "ESCALATION · 13 YEARS", "The permafrost retreats over thirteen years and frees new ponds. The freeing pays water, food and a new winter way.", 13, ["Thaw Begins", "Pond Forms", "New Path", "Winter Way"], 2, 3, { gold: 65, food: 16, relation: 1, condition: 1 }),
        ],
        chainReward: { gold: 85, prestige: 2, condition: 2, wood: 10 },
    }),
    "ice-desert": family({
        notes: [
            note("ice-fn-1", 1, "Blue Ice Transect", "The blue ice is clear and old. A transect shows where the shelf bears and where the first crevasse hides beneath the snow.", { surveyed: true }, { gold: 20, food: 4 }),
            note("ice-fn-2", 2, "Krill Shoal Beneath the Shelf", "Beneath the shelf edge krill gathers at the warm water line. The deep sample joins shelf, lead and the first fish food.", { deep: true }, { gold: 26, wood: 4 }),
            note("ice-fn-3", 3, "Crevasse Mark in the White", "The old crevasse mark has vanished under the snow. A new cairn must stand higher, or the next whiteout will not find it.", { signature: 2 }, { gold: 34, goods: 1 }),
            note("ice-fn-4", 4, "Polar Refuge at the Cairn", "The old survey cairn marks the only wind-sheltered point. The refuge can stand only where the mark remains.", { signature: 2, relic: 2 }, { gold: 42, prestige: 1 }),
            note("ice-fn-5", 5, "White Shelf Map", "The map joins transect, crevasse mark, refuge and krill ground. Every future route is checked at the shelf edge.", { signature: 4 }, { gold: 58, stone: 8 }),
        ],
        orders: [
            order("ice-fo-1", "Survey the Shelf Edge", "The shelf edge breaks away further each year. Three steps secure route, refuge and the map for the next expedition.", [
                step("ice-fo-1-s1", "Sight the Shelf Edge", "Sight the new shelf edge and mark the old route.", { surveyed: true }, { gold: 6 }, { food: 4, condition: 1 }),
                step("ice-fo-1-s2", "Draw a Shelf Core", "Draw a Shelf Core and read the layers at the edge.", { signature: 1 }, { gold: 10, wood: 4 }, { gold: 18, stone: 4 }),
                step("ice-fo-1-s3", "Open the Polar Refuge", "Open the Polar Refuge at the cairn and give the map to the north harbours.", { signature: 2 }, { gold: 14, wood: 6 }, { gold: 30, prestige: 1 }),
            ], { gold: 55, prestige: 1, condition: 1 }),
            order("ice-fo-2", "Ice Lenses and Polar Thaw", "Blue ice, krill meal and ice lens are valuable, but the shelf loses an edge every season. Depth, harvest and trade are joined.", [
                step("ice-fo-2-s1", "Sound the Krill Ground", "Sound the krill ground beneath the lead and mark the safe place to take.", { deep: true }, { gold: 8 }, { gold: 16, stone: 4 }),
                step("ice-fo-2-s2", "Take Krill Gently", "Take a small amount of krill and leave the shoal beneath the shelf.", { any: [{ harvested: 1 }, { notes: 2 }] }, { gold: 10, stone: 4 }, { gold: 20, food: 4 }),
                step("ice-fo-2-s3", "Deliver Ice Lens", "Deliver Ice Lens and Polar Rope to the north harbours and secure the route for winter.", { any: [{ notes: 3 }, { cycleHarvests: 1 }] }, { gold: 12, wood: 4 }, { gold: 34, goods: 1 }),
            ], { gold: 50, relation: 1, goods: 1 }),
        ],
        cycles: [
            cycle("ice-fc-1", "Shelf Core Year", "SHORT RHYTHM · 5 YEARS", "Five years follow cold, core drilling, melt and new frost. The core drilling pays stone and prestige, the frost closes the crevasses.", 5, ["Cold", "Core Drilling", "Melt", "New Frost"], 1, 3, { gold: 18, stone: 6, prestige: 1 }),
            cycle("ice-fc-2", "Polar Generation", "ESCALATION · 13 YEARS", "The shelf passes through growth, calving and retreat over thirteen years. The new edge pays stone, gold and a safe route.", 13, ["Growth", "Calving", "Retreat", "New Edge"], 2, 3, { gold: 65, stone: 12, relation: 1, condition: 1 }),
        ],
        chainReward: { gold: 85, prestige: 2, condition: 2, stone: 12 },
    }),
    "underground-lakes": family({
        notes: [
            note("und-fn-1", 1, "Water Mark in the Sump", "The old mark at the lamp niche relic stands higher than today's sump. The difference shows how much water the mountain still holds.", { surveyed: true }, { gold: 20, food: 4 }),
            note("und-fn-2", 2, "Blind Fish in the Siphon", "The blind fish stands in the siphon against the current. Its posture tells whether the drain is free or the pressure is rising.", { deep: true }, { gold: 26, wood: 4 }),
            note("und-fn-3", 3, "Calcite Column in the Dome", "The calcite column grows only where water and air are in balance. Its rings are a readable yearly calendar.", { signature: 2 }, { gold: 34, goods: 1 }),
            note("und-fn-4", 4, "Deep Refuge at the Flood Mark", "The refuge lies above the old flood mark but below the new crack. Only the signature keeps the way there open.", { signature: 2, relic: 2 }, { gold: 42, prestige: 1 }),
            note("und-fn-5", 5, "Cathedral Water Book", "The water book joins sump, Flow Gate, refuge and lamp oil. Every future chamber is checked at the mark.", { signature: 4 }, { gold: 58, stone: 10 }),
        ],
        orders: [
            order("und-fo-1", "Drain the Sump", "The sump rises and the lower passage is no longer passable. Three steps secure water level, Flow Gate and refuge.", [
                step("und-fo-1-s1", "Read the Water Level", "Read the mark at the siphon and mark the safe passage.", { surveyed: true }, { gold: 6 }, { food: 4, condition: 1 }),
                step("und-fo-1-s2", "Set a Flow Gate", "Set a Flow Gate and lead the sump back to the old drain.", { signature: 1 }, { gold: 10, wood: 4 }, { gold: 18, stone: 4 }),
                step("und-fo-1-s3", "Open the Refuge", "Open the deep refuge and anchor the water rights in the cave council.", { signature: 2 }, { gold: 14, wood: 6 }, { gold: 30, prestige: 1 }),
            ], { gold: 55, legitimacy: 0.5, condition: 1 }),
            order("und-fo-2", "Lamp Oil and Sump Cement", "Fish oil, guano and calcite carry the deep. The order joins deep sample, gentle harvest and the market of the mountain towns.", [
                step("und-fo-2-s1", "Sound the Siphon", "Sound the siphon and fix the safe place to take above the flood mark.", { deep: true }, { gold: 8 }, { gold: 16, stone: 4 }),
                step("und-fo-2-s2", "Take Guano Gently", "Take guano from the dry side passage without opening the bat wall.", { any: [{ harvested: 1 }, { notes: 2 }] }, { gold: 10, stone: 4 }, { gold: 20, food: 4 }),
                step("und-fo-2-s3", "Deliver Lamp Oil", "Deliver Cave Lamp Oil and Sump Cement to the mountain towns and keep the deep way open.", { any: [{ notes: 3 }, { cycleHarvests: 1 }] }, { gold: 12, wood: 4 }, { gold: 34, goods: 1 }),
            ], { gold: 50, relation: 1, goods: 1 }),
        ],
        cycles: [
            cycle("und-fc-1", "Sump Water Year", "SHORT RHYTHM · 5 YEARS", "Five years follow rain, rise, clear siphon and retreat. The clear siphon pays stone and food, the retreat opens the dry gallery.", 5, ["Rain", "Rise", "Clear Siphon", "Retreat"], 2, 3, { gold: 18, stone: 6, food: 4 }),
            cycle("und-fc-2", "Cave Generation", "ESCALATION · 13 YEARS", "The cave shifts water, calcite and passage over thirteen years. The new chamber pays stone, prestige and a safe deep way.", 13, ["Water Way", "Calcite Growth", "New Chamber", "Deep Way"], 2, 3, { gold: 65, stone: 12, prestige: 1, condition: 1 }),
        ],
        chainReward: { gold: 85, prestige: 2, condition: 2, stone: 14 },
    }),
    "magic-primeval": family({
        notes: [
            note("mag-fn-1", 1, "Oath Stone in the Moss", "The Oath Stone is overgrown with glamour moss. Its runes are readable only by candlelight and name three old borders.", { surveyed: true }, { gold: 20, food: 4 }),
            note("mag-fn-2", 2, "Veil Path at Night", "The Veil Path appears only after midnight. A deep sample with silver heron feathers shows which fork remains in summer.", { deep: true }, { gold: 26, wood: 4 }),
            note("mag-fn-3", 3, "Court Moth in the Light", "The Court Moth carries the smell of summer through the winter. Its flight joins Oath Stone, Veil Path and the sleeping court.", { signature: 2 }, { gold: 34, goods: 1 }),
            note("mag-fn-4", 4, "Sleeping Accord at the Horn", "The old horn-mask relic lies at the edge of the court. The accord stays valid only if the mask bears the court's name.", { signature: 2, any: [{ form: 1 }, { signature: 3 }] }, { gold: 42, prestige: 1 }),
            note("mag-fn-5", 5, "Thorn Court Charter", "The charter joins Oath Stone, Veil Path, court and wood. Every future gift is measured by the court's name.", { signature: 4 }, { gold: 58, prestige: 2 }),
        ],
        orders: [
            order("mag-fo-1", "Open the Veil Path", "The Veil Path has shifted after the last glamour flood. Three steps join Oath Stone, path and court name.", [
                step("mag-fo-1-s1", "Read the Oath Stone", "Read the three borders on the Oath Stone and mark the safe entry.", { surveyed: true }, { gold: 6 }, { food: 4, condition: 1 }),
                step("mag-fo-1-s2", "Walk the Veil Path", "Walk the Veil Path at night and speak the court's name at the fork.", { signature: 1 }, { gold: 10, wood: 4 }, { gold: 18, goods: 1 }),
                step("mag-fo-1-s3", "Renew the Accord", "Renew the Sleeping Accord with the court and the wood charter.", { signature: 2 }, { gold: 14, wood: 6 }, { gold: 30, prestige: 1 }),
            ], { gold: 55, prestige: 1, condition: 1 }),
            order("mag-fo-2", "Court Wine and Glamour Ink", "Oath acorns, veil dew and court wine are gifts, not wares. The order joins deep sample, harvest and the market of mortals.", [
                step("mag-fo-2-s1", "Read the Veil Depth", "Read the depth of the veil at the old root and mark the safe gathering place.", { deep: true }, { gold: 8 }, { gold: 16, stone: 4 }),
                step("mag-fo-2-s2", "Take Acorns as a Gift", "Take oath acorns as a gift and leave the court a gift in return.", { any: [{ harvested: 1 }, { notes: 2 }] }, { gold: 10, stone: 4 }, { gold: 20, food: 4 }),
                step("mag-fo-2-s3", "Deliver Court Wine", "Deliver Court Wine and Glamour Ink to the wood harbours without binding the court.", { any: [{ notes: 3 }, { cycleHarvests: 1 }] }, { gold: 12, wood: 4 }, { gold: 34, goods: 1 }),
            ], { gold: 50, relation: 1, goods: 1 }),
        ],
        cycles: [
            cycle("mag-fc-1", "Court Year Circle", "SHORT RHYTHM · 5 YEARS", "Five years follow oath, veil, court and sleep. The court opens the gift, sleep closes the path and restores the wood.", 5, ["Oath", "Veil", "Court", "Sleep"], 2, 3, { gold: 18, food: 4, magic: 0.2, prestige: 1 }),
            cycle("mag-fc-2", "Glamour Generation", "ESCALATION · 13 YEARS", "The court dreams deep for thirteen years and frees a new path on waking. The waking pays prestige, gold and wild magic.", 13, ["Deep Sleep", "Dream", "Waking", "New Path"], 2, 3, { gold: 65, prestige: 2, magic: 0.8, condition: 1 }),
        ],
        chainReward: { gold: 85, prestige: 3, condition: 2, magic: 0.5 },
    }),
    "cursed-wasteland": family({
        notes: [
            note("cur-fn-1", 1, "Salt Line in the Grey", "The salt line is still visible, but black in two places. The white elm bark shows where the curse still sleeps.", { surveyed: true }, { gold: 20, food: 4 }),
            note("cur-fn-2", 2, "Name Stone Without a Name", "The name stone is deliberately blank. A deep sample beneath the stone finds the old list of names the curse could not hold.", { deep: true }, { gold: 26, wood: 4 }),
            note("cur-fn-3", 3, "Grave Moth on the Mound", "The grave moth settles only on unsealed graves. Its wings draw the line the Grey Watch still lacks.", { signature: 2 }, { gold: 34, goods: 1 }),
            note("cur-fn-4", 4, "Grey Watch Pact at the Post", "The old Grey Watch post stands on the salt line. The pact demands a name, a key and a shared night watch.", { signature: 2, relic: 2 }, { gold: 42, prestige: 1 }),
            note("cur-fn-5", 5, "Grey Line Watch Book", "The watch book joins salt line, name stone, grave moth and post. Every future watch is checked at the line.", { signature: 4 }, { gold: 58, stone: 8 }),
        ],
        orders: [
            order("cur-fo-1", "Hold the Salt Line", "Two black spots have broken the salt line. Three steps join border, names and night watch.", [
                step("cur-fo-1-s1", "Walk the Salt Line", "Walk the salt line and mark the two black spots.", { surveyed: true }, { gold: 6 }, { food: 4, condition: 1 }),
                step("cur-fo-1-s2", "Set a Name Stone", "Set a new name stone and secure the old list beneath it.", { signature: 1 }, { gold: 10, wood: 4 }, { gold: 18, stone: 4 }),
                step("cur-fo-1-s3", "Set the Grey Watch", "Set the Grey Watch on the line and anchor the salt rights in the council.", { signature: 2 }, { gold: 14, wood: 6 }, { gold: 30, military: 1 }),
            ], { gold: 55, military: 1, condition: 1 }),
            order("cur-fo-2", "Ward Chalk and Black Glass", "Grave salt, wound resin and black glass are scarce, but the curse makes every harvest a risk. Depth, harvest and market are joined.", [
                step("cur-fo-2-s1", "Read the Grave Ground", "Read the ground beneath the name stone and mark the safe salt chamber.", { deep: true }, { gold: 8 }, { gold: 16, stone: 4 }),
                step("cur-fo-2-s2", "Break Salt Gently", "Break grave salt without opening the sealed layer.", { any: [{ harvested: 1 }, { notes: 2 }] }, { gold: 10, stone: 4 }, { gold: 20, food: 4 }),
                step("cur-fo-2-s3", "Deliver Ward Chalk", "Deliver Ward Chalk and Black Glass to the border houses and secure the line for winter.", { any: [{ notes: 3 }, { cycleHarvests: 1 }] }, { gold: 12, wood: 4 }, { gold: 34, goods: 1 }),
            ], { gold: 50, relation: 1, goods: 1 }),
        ],
        cycles: [
            cycle("cur-fc-1", "Ward Watch Year", "SHORT RHYTHM · 5 YEARS", "Five years follow salt, name, watch and rest. The watch pays stone and morale, the rest lowers corruption on the line.", 5, ["Salt", "Name", "Watch", "Rest"], 1, 3, { gold: 18, stone: 5, morale: 1, corruption: -0.2 }),
            cycle("cur-fc-2", "Curse Generation", "ESCALATION · 13 YEARS", "The curse draws together over thirteen years and opens a new border at the end. The border pays gold, prestige and a safer ward.", 13, ["Pressure", "Rift", "New Border", "Ward"], 2, 3, { gold: 65, stone: 10, prestige: 1, corruption: -0.5 }),
        ],
        chainReward: { gold: 85, prestige: 2, condition: 2, stone: 12 },
    }),
    "fungal-crystal": family({
        notes: [
            note("fun-fn-1", 1, "Glow Spore in the Shaft", "In the old air shaft lantern spores drift against the draught. Their direction shows which vent is still open.", { surveyed: true }, { gold: 20, food: 4 }),
            note("fun-fn-2", 2, "Crystal Dust in the Draught", "The crystal dust settles only on the cold side. A deep sample separates the dry garden from the warm spore nest.", { deep: true }, { gold: 26, wood: 4 }),
            note("fun-fn-3", 3, "Flood Newt in the Sump", "The flood newt stands in the film of water on the quartz. Its skin colour tells whether the vent still breathes.", { signature: 2 }, { gold: 34, goods: 1 }),
            note("fun-fn-4", 4, "Prism Vent Charter at the Shaft", "The old spore-mask relic lies beside the vent. The charter demands an open shaft, a cold chamber and a warden.", { signature: 2, relic: 2 }, { gold: 42, prestige: 1 }),
            note("fun-fn-5", 5, "Crowncap Deep Book", "The deep book joins vent, quartz, flood newt and air castle. Every future harvest is checked at the draught.", { signature: 4 }, { gold: 58, stone: 8 }),
        ],
        orders: [
            order("fun-fo-1", "Keep the Vent Clear", "A warm spore bloom has blocked the vent. Three steps join air shaft, Air Lock and crystal garden.", [
                step("fun-fo-1-s1", "Measure the Draught", "Measure the draught at the shaft and mark the blocked chamber.", { surveyed: true }, { gold: 6 }, { food: 4, condition: 1 }),
                step("fun-fo-1-s2", "Open the Vent Shaft", "Open the Vent Shaft and lead the spores into the cold passage.", { signature: 1 }, { gold: 10, wood: 4 }, { gold: 18, stone: 4 }),
                step("fun-fo-1-s3", "Set an Air Lock", "Set an Air Lock and anchor the vent rights in the deep council.", { signature: 2 }, { gold: 14, wood: 6 }, { gold: 30, prestige: 1 }),
            ], { gold: 55, prestige: 1, condition: 1 }),
            order("fun-fo-2", "Cold Light and Prism", "Lantern spores and crystal dust shine only if the vent stays clean. Depth, harvest and market are joined.", [
                step("fun-fo-2-s1", "Sound the Crystal Chamber", "Sound the crystal chamber and mark the cold place to take.", { deep: true }, { gold: 8 }, { gold: 16, stone: 4 }),
                step("fun-fo-2-s2", "Take Spores Gently", "Harvest lantern spores without closing the vent.", { any: [{ harvested: 1 }, { notes: 2 }] }, { gold: 10, stone: 4 }, { gold: 20, food: 4 }),
                step("fun-fo-2-s3", "Deliver Cold Lantern", "Deliver Cold Lantern and Prism Powder to the mountain towns and keep the air way open.", { any: [{ notes: 3 }, { cycleHarvests: 1 }] }, { gold: 12, wood: 4 }, { gold: 34, goods: 1 }),
            ], { gold: 50, relation: 1, goods: 1 }),
        ],
        cycles: [
            cycle("fun-fc-1", "Spore Vent Year", "SHORT RHYTHM · 5 YEARS", "Five years follow spore fall, vent, crystal growth and drought. The vent pays food and stone, the drought cleans the garden.", 5, ["Spore Fall", "Vent", "Crystal Growth", "Drought"], 1, 3, { gold: 18, food: 5, stone: 4 }),
            cycle("fun-fc-2", "Crystal Generation", "ESCALATION · 13 YEARS", "The quartz grows into the chamber over thirteen years and opens a new mirror passage at the end. The passage pays stone, gold and a new air route.", 13, ["Seed", "Growth", "Mirror Passage", "New Air"], 2, 3, { gold: 65, stone: 12, goods: 1, condition: 1 }),
        ],
        chainReward: { gold: 85, prestige: 2, condition: 2, stone: 12 },
    }),
    "magic-transfigured": family({
        notes: [
            note("tra-fn-1", 1, "First Form Scar", "The first-form scar is still warm. It shows which plant took the new form first.", { surveyed: true }, { gold: 20, food: 4 }),
            note("tra-fn-2", 2, "Glass Leaf in the Echo", "Glass leaf sounds different at every step. A deep sample separates the true echo of the form from the lingering name.", { deep: true }, { gold: 26, wood: 4 }),
            note("tra-fn-3", 3, "Two Forms on One Path", "At the Prism Shard winter form and summer form stand at once. The path is readable only if both names stay apart.", { signature: 2 }, { gold: 34, goods: 1 }),
            note("tra-fn-4", 4, "Prism Accord in the Glass", "The Prism Accord demands an active form and a name the site can keep. The starting form is the first proof.", { signature: 2, form: 1 }, { gold: 42, prestige: 1 }),
            note("tra-fn-5", 5, "Form Grammar Register", "The register joins scar, echo, second form and accord. Every future rewriting is checked against the grammar.", { signature: 4 }, { gold: 58, prestige: 2 }),
        ],
        orders: [
            order("tra-fo-1", "Read the Form", "The site has two forms but only one readable grammar. Three steps join scar, echo and accord.", [
                step("tra-fo-1-s1", "Read the Scar", "Read the First-form Scar and name the first form.", { surveyed: true }, { gold: 6 }, { food: 4, condition: 1 }),
                step("tra-fo-1-s2", "Test the Echo", "Test the echo at the second form and rule out the false name.", { signature: 1 }, { gold: 10, wood: 4 }, { gold: 18, goods: 1 }),
                step("tra-fo-1-s3", "Close the Accord", "Close the Prism Accord with the active form and the wood council.", { signature: 2, form: 1 }, { gold: 14, wood: 6 }, { gold: 30, prestige: 1 }),
            ], { gold: 55, prestige: 1, condition: 1 }),
            order("tra-fo-2", "Mirror Lens and Echo Cord", "Glass leaves and echo nectar are stable only in the right form. The order joins deep sample, harvest and market.", [
                step("tra-fo-2-s1", "Read the Echo Depth", "Read the depth of the echo at the glass root and mark the safe gathering place.", { deep: true }, { gold: 8 }, { gold: 16, stone: 4 }),
                step("tra-fo-2-s2", "Harvest Glass Leaf", "Harvest glass leaf without breaking the active form.", { any: [{ harvested: 1 }, { notes: 2 }] }, { gold: 10, stone: 4 }, { gold: 20, food: 4 }),
                step("tra-fo-2-s3", "Deliver Mirror Lens", "Deliver Mirror Lens and Echo Cord to the prism workshop and secure the form for winter.", { any: [{ notes: 3 }, { cycleHarvests: 1 }] }, { gold: 12, wood: 4 }, { gold: 34, goods: 1 }),
            ], { gold: 50, relation: 1, goods: 1 }),
        ],
        cycles: [
            cycle("tra-fc-1", "Form Change Year", "SHORT RHYTHM · 5 YEARS", "Five years follow winter form, echo, summer form and return. The change pays goods and wild magic, the return lowers corruption.", 5, ["Winter Form", "Echo", "Summer Form", "Return"], 2, 3, { gold: 18, goods: 2, magic: 0.3 }),
            cycle("tra-fc-2", "Echo Generation", "ESCALATION · 13 YEARS", "The site carries both forms for thirteen years and frees a third reading at the end. The reading pays prestige, gold and a new mirror path.", 13, ["First Form", "Second Form", "Third Reading", "Mirror Path"], 2, 3, { gold: 65, prestige: 2, goods: 2, condition: 1 }),
        ],
        chainReward: { gold: 85, prestige: 3, condition: 2, goods: 2 },
    }),
    "rare-community": family({
        notes: [
            note("rar-fn-1", 1, "Relict Orchid on the Slope", "The Relict Orchid blooms in one place only on the serpentine slope. Its pollen shows which pollinators still move between the patches.", { surveyed: true }, { gold: 20, food: 4 }),
            note("rar-fn-2", 2, "Serpentine Fern in the Scree", "The Serpentine Fern holds the mineral soil against the rain. A deep sample shows how thin the living crust is above the scree.", { deep: true }, { gold: 26, wood: 4 }),
            note("rar-fn-3", 3, "Metapopulation Count", "The count joins Relict Skipper, orchid and fern. Three small patches are still connected, two are isolated.", { signature: 2 }, { gold: 34, goods: 1 }),
            note("rar-fn-4", 4, "Guardian Pact at the Stone", "The old stone marks the path between the patches. The pact demands a corridor, a seed bank and a warden.", { signature: 2, relic: 2 }, { gold: 42, prestige: 1 }),
            note("rar-fn-5", 5, "Refuge Network Book", "The network book joins orchid, fern, skipper and corridor. Every future count is measured at the whole net.", { signature: 4 }, { gold: 58, prestige: 2 }),
        ],
        orders: [
            order("rar-fo-1", "Open the Corridor", "Two relict patches are isolated. Three steps join count, corridor and guardian pact.", [
                step("rar-fo-1-s1", "Count the Patches", "Count the relict patches and mark the isolated places.", { surveyed: true }, { gold: 6 }, { food: 4, condition: 1 }),
                step("rar-fo-1-s2", "Cut the Corridor", "Cut a narrow corridor through the scree and fix it with serpentine fern.", { signature: 1 }, { gold: 10, wood: 4 }, { gold: 18, food: 4 }),
                step("rar-fo-1-s3", "Close the Guardian Pact", "Close the guardian pact with the local gatherers and the wood council.", { signature: 2 }, { gold: 14, wood: 6 }, { gold: 30, relation: 1 }),
            ], { gold: 55, relation: 1, condition: 1 }),
            order("rar-fo-2", "Seed Exchange and Market", "The rare community can yield seed if every taking strengthens the metapopulation. Depth, exchange and market are joined.", [
                step("rar-fo-2-s1", "Read the Mineral Soil", "Read the mineral soil beneath the fern and mark the safe seed place.", { deep: true }, { gold: 8 }, { gold: 16, stone: 4 }),
                step("rar-fo-2-s2", "Exchange Seed", "Exchange seed with the neighbouring patch without emptying the local gene pool.", { any: [{ harvested: 1 }, { notes: 2 }] }, { gold: 10, stone: 4 }, { gold: 20, food: 4 }),
                step("rar-fo-2-s3", "Supply the Refuge Market", "Deliver relict seed and orchid honey to the refuge market and pay for the corridor.", { any: [{ notes: 3 }, { cycleHarvests: 1 }] }, { gold: 12, wood: 4 }, { gold: 34, goods: 1 }),
            ], { gold: 50, relation: 1, goods: 1 }),
        ],
        cycles: [
            cycle("rar-fc-1", "Refuge Exchange Year", "SHORT RHYTHM · 5 YEARS", "Five years follow bloom, pollinators, seed and exchange. The exchange pays food and ties, the rest steadies the mineral soil.", 5, ["Bloom", "Pollinators", "Seed", "Exchange"], 2, 3, { gold: 18, food: 5, relation: 1, condition: 1 }),
            cycle("rar-fc-2", "Metapopulation Generation", "ESCALATION · 13 YEARS", "The metapopulation grows over thirteen years from two relict patches to a net. The net pays prestige, gold and a lasting corridor.", 13, ["Relict", "Colonisation", "Net", "Corridor"], 2, 3, { gold: 65, prestige: 2, relation: 2, condition: 1 }),
        ],
        chainReward: { gold: 85, prestige: 3, condition: 2, food: 10 },
    }),
    "historic-landform": family({
        notes: [
            note("his-fn-1", 1, "Plough Furrow Beneath the Grass", "Beneath the new grass lies an old plough furrow. Its direction shows where the farm had its first threshing floor.", { surveyed: true }, { gold: 20, food: 4 }),
            note("his-fn-2", 2, "Orchard Wall in the Ground", "The Orchard Wall reads as a line of stone in the ground. A deep sample finds the root pits of the old trees.", { deep: true }, { gold: 26, wood: 4 }),
            note("his-fn-3", 3, "Charter Stone at the Farm", "The Charter Stone names three families, two roads and a mill. The stone is the oldest readable border of the site.", { signature: 2 }, { gold: 34, goods: 1 }),
            note("his-fn-4", 4, "Living Museum at the Foundation", "The Manor Foundation still carries the trace of the first hearth. Two heritage works turn it into a museum you can walk.", { signature: 2, any: [{ heritage: 2 }, { signature: 3 }] }, { gold: 42, prestige: 1 }),
            note("his-fn-5", 5, "Old Ridge Heritage Book", "The heritage book joins furrow, wall, charter and museum. Every future reconstruction is checked against the six works.", { signature: 4 }, { gold: 58, prestige: 2 }),
        ],
        orders: [
            order("his-fo-1", "Read the Old Furrow", "The farm lies buried under grass and rubble. Three steps join furrow, wall and charter.", [
                step("his-fo-1-s1", "Walk the Furrow", "Walk the old plough furrow and mark the farm ground.", { surveyed: true }, { gold: 6 }, { food: 4, condition: 1 }),
                step("his-fo-1-s2", "Clear the Wall", "Clear the Orchard Wall and secure the old root pit.", { signature: 1 }, { gold: 10, wood: 4 }, { gold: 18, stone: 4 }),
                step("his-fo-1-s3", "Read the Charter", "Read the Charter Stone and recognise the three families in the council.", { signature: 2 }, { gold: 14, wood: 6 }, { gold: 30, prestige: 1 }),
            ], { gold: 55, prestige: 1, condition: 1 }),
            order("his-fo-2", "Apple and Heritage Flour", "Old-field grain, orchard apples and heritage flour carry the farm. The order joins deep sample, harvest and the market of the old road.", [
                step("his-fo-2-s1", "Read the Root Pit", "Read the root pits beneath the wall and name the old apple kind.", { deep: true }, { gold: 8 }, { gold: 16, stone: 4 }),
                step("his-fo-2-s2", "Harvest the Old Kind", "Harvest orchard apples without harming the last old root.", { any: [{ harvested: 1 }, { notes: 2 }] }, { gold: 10, stone: 4 }, { gold: 20, food: 4 }),
                step("his-fo-2-s3", "Deliver Heritage Flour", "Deliver Heritage Flour and Cider Vinegar to the old road and help fund the museum.", { any: [{ notes: 3 }, { cycleHarvests: 1 }] }, { gold: 12, wood: 4 }, { gold: 34, goods: 1 }),
            ], { gold: 50, relation: 1, goods: 1 }),
        ],
        cycles: [
            cycle("his-fc-1", "Harvest Memory Year", "SHORT RHYTHM · 5 YEARS", "Five years follow bloom, harvest, pressing and open threshing floor. The harvest pays food and gold, the open floor makes the museum visible.", 5, ["Bloom", "Harvest", "Pressing", "Open Floor"], 1, 3, { gold: 18, food: 6, prestige: 1 }),
            cycle("his-fc-2", "Heritage Generation", "ESCALATION · 13 YEARS", "The old farm is rebuilt over thirteen years from furrow to living museum. The museum pays prestige, gold and a lasting charter.", 13, ["Furrow", "Rebuilding", "Museum", "Charter"], 2, 3, { gold: 65, prestige: 2, legitimacy: 1, condition: 1 }),
        ],
        chainReward: { gold: 85, prestige: 3, condition: 2, goods: 2 },
    }),
    "climate-shift": family({
        notes: [
            note("cli-fn-1", 1, "Birch Steppe at the Wood Edge", "The birch steppe pushes into the old wood edge. Young birches and dry grasses show how fast the site tips.", { surveyed: true }, { gold: 20, food: 4 }),
            note("cli-fn-2", 2, "Dry Oak in the Wind", "The dry oak still holds water in its deep root. A deep sample shows how long the wood can carry its last reserve.", { deep: true }, { gold: 26, wood: 4 }),
            note("cli-fn-3", 3, "Wandering Tree Line", "The tree line does not move evenly: it follows the lee and the old stream bed. Three lines are already readable.", { signature: 2 }, { gold: 34, goods: 1 }),
            note("cli-fn-4", 4, "Assisted Migration Pact", "The old boundary stone marks the new place for the drought-hardy oak. The pact demands seed, shade and a shared route.", { signature: 2, any: [{ climate: 1 }, { signature: 3 }] }, { gold: 42, prestige: 1 }),
            note("cli-fn-5", 5, "Moving Treeline Register", "The register joins birch steppe, dry oak, tree line and pact. Every future planting is measured at the moving line.", { signature: 4 }, { gold: 58, prestige: 2 }),
        ],
        orders: [
            order("cli-fo-1", "Follow the Tree Line", "The tree line shifts faster than the old map. Three steps join steppe, oak and assisted migration.", [
                step("cli-fo-1-s1", "Mark the New Line", "Mark the new tree line and lay the old map beside it.", { surveyed: true }, { gold: 6 }, { food: 4, condition: 1 }),
                step("cli-fo-1-s2", "Plant a Shade Island", "Plant a small shade island of drought-hardy oak and secure it against the wind.", { signature: 1 }, { gold: 10, wood: 4 }, { gold: 18, wood: 4 }),
                step("cli-fo-1-s3", "Anchor the Migration", "Anchor the assisted migration with the signature and the neighbouring woods.", { signature: 2 }, { gold: 14, wood: 6 }, { gold: 30, relation: 1 }),
            ], { gold: 55, relation: 1, condition: 1 }),
            order("cli-fo-2", "Feather Grass Seed", "The steppe can yield seed and dry wood, but the line must not tip. Depth, harvest and market are joined.", [
                step("cli-fo-2-s1", "Read the Root Reserve", "Read the root reserve of the dry oak and mark the safe gathering place.", { deep: true }, { gold: 8 }, { gold: 16, stone: 4 }),
                step("cli-fo-2-s2", "Harvest Steppe Grass", "Harvest feather grass seed without opening the last shade island.", { any: [{ harvested: 1 }, { notes: 2 }] }, { gold: 10, stone: 4 }, { gold: 20, food: 4 }),
                step("cli-fo-2-s3", "Deliver Dry Wood", "Deliver dry wood and seed to the wood harbours and help fund the new line.", { any: [{ notes: 3 }, { cycleHarvests: 1 }] }, { gold: 12, wood: 4 }, { gold: 34, goods: 1 }),
            ], { gold: 50, relation: 1, goods: 1 }),
        ],
        cycles: [
            cycle("cli-fc-1", "Dry Year", "SHORT RHYTHM · 5 YEARS", "Five years follow spring rain, drought stress, seed flight and first recovery. The seed flight pays food and wood, the recovery lowers erosion.", 5, ["Spring Rain", "Drought Stress", "Seed Flight", "Recovery"], 2, 3, { gold: 18, food: 4, wood: 4, condition: 1 }),
            cycle("cli-fc-2", "Climate Generation", "ESCALATION · 13 YEARS", "The tree line moves noticeably north over thirteen years. The new line pays wood, gold and a sturdy climate charter.", 13, ["Old Line", "Movement", "New Line", "Climate Charter"], 2, 3, { gold: 65, wood: 12, prestige: 1, condition: 1 }),
        ],
        chainReward: { gold: 85, prestige: 2, condition: 2, wood: 12 },
    }),
    "catastrophe-belt": family({
        notes: [
            note("cat-fn-1", 1, "Pioneer Salt Marsh", "The first Saltmarsh Grass stands on the old storm beach. Its roots hold the mud before the next flood opens it again.", { surveyed: true }, { gold: 20, food: 4 }),
            note("cat-fn-2", 2, "Ash Birch After the Storm", "The Ash Birch sprouts from a burnt trunk. A deep sample shows how deep the ash layer feeds the new soil.", { deep: true }, { gold: 26, wood: 4 }),
            note("cat-fn-3", 3, "Open Lagoon in the Breach", "The open lagoon follows the old breach line. At spring tide it joins the sea and brings new pioneers.", { signature: 2 }, { gold: 34, goods: 1 }),
            note("cat-fn-4", 4, "Succession Garden at the Mound", "The old Refuge Mound lies above the highest flood mark. The garden needs a dry core and an open salt meadow.", { signature: 2, any: [{ succession: true }, { signature: 3 }] }, { gold: 42, prestige: 1 }),
            note("cat-fn-5", 5, "Drowned Coast Rebuilding", "The rebuilding joins pioneer grass, ash birch, lagoon and refuge. Every future disaster is measured at the garden.", { signature: 4 }, { gold: 58, goods: 2 }),
        ],
        orders: [
            order("cat-fo-1", "Close the Lagoon Again", "The lagoon has opened the old way and the salt marsh is still thin. Three steps join pioneer, breach and refuge.", [
                step("cat-fo-1-s1", "Walk the Breach Line", "Walk the old breach line and mark the safe refuge point.", { surveyed: true }, { gold: 6 }, { food: 4, condition: 1 }),
                step("cat-fo-1-s2", "Plant Saltmarsh", "Plant Saltmarsh Grass on the pioneer beach and secure it with straw against the flood.", { signature: 1 }, { gold: 10, wood: 4 }, { gold: 18, food: 4 }),
                step("cat-fo-1-s3", "Renew the Refuge", "Renew the Refuge Mound and anchor the succession in the coast council.", { signature: 2 }, { gold: 14, wood: 6 }, { gold: 30, military: 1 }),
            ], { gold: 55, relation: 1, condition: 1 }),
            order("cat-fo-2", "Pioneer Brick and Storm Lash", "Ash glass, saltmarsh hay and pioneer brick are scarce after every storm. Depth, harvest and market are joined.", [
                step("cat-fo-2-s1", "Read the Ash Layer", "Read the ash layer beneath the birch and mark the safe brick pit.", { deep: true }, { gold: 8 }, { gold: 16, stone: 4 }),
                step("cat-fo-2-s2", "Harvest Pioneer Grass", "Harvest saltmarsh hay without opening the new mud.", { any: [{ harvested: 1 }, { notes: 2 }] }, { gold: 10, stone: 4 }, { gold: 20, food: 4 }),
                step("cat-fo-2-s3", "Deliver Pioneer Brick", "Deliver Pioneer Brick and Storm Lash to the coast harbours and fund the next rebuilding.", { any: [{ notes: 3 }, { cycleHarvests: 1 }] }, { gold: 12, wood: 4 }, { gold: 34, goods: 1 }),
            ], { gold: 50, relation: 1, goods: 1 }),
        ],
        cycles: [
            cycle("cat-fc-1", "Storm Succession Year", "SHORT RHYTHM · 5 YEARS", "Five years follow storm, pioneer, salt meadow and refuge. The pioneer pays food and wood, the refuge lowers erosion.", 5, ["Storm", "Pioneer", "Salt Meadow", "Refuge"], 1, 3, { gold: 18, food: 5, wood: 4, condition: 1 }),
            cycle("cat-fc-2", "Catastrophe Generation", "ESCALATION · 13 YEARS", "The coast passes through storm, breach, succession and rebuilding over thirteen years. The rebuilding pays gold, prestige and a new refuge line.", 13, ["Storm", "Breach", "Succession", "Rebuilding"], 2, 3, { gold: 65, prestige: 1, goods: 2, condition: 1 }),
        ],
        chainReward: { gold: 85, prestige: 2, condition: 2, goods: 2 },
    }),
});
