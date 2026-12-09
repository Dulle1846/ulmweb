# Frontier biomes 1.2.23.2–16 — savannas, coasts, ice, depth, magic and memory

**Version:** 3.95.1

**Catalogue:** `js/world/biome-frontiers.js` + `js/world/biome-frontier-expansion.js` + `js/world/biome-frontier-lifeworks.js` + `js/world/biome-frontier-horizons.js` + `js/world/biome-frontier-fieldwork.js`
**Identity:** `js/world/biome-frontier-identities.js`

**Simulation:** `js/systems/biome-frontiers.js`  
**UI:** `js/presentation/biome-frontier-panel.js` (inside the biome panel)  
**Yearly pass:** `updateBiomeFrontiers()` in `js/simulation/simulation.js`  
**Save:** additive `state.biomeFrontiers`, save schema 15 unchanged

## 1. What was built here

1.2.23.1 gives the ten provinces one shared long-term forest register. 1.2.23.2–16
adds **fifteen frontier ecosystems** that do not lie in every province
and are not all forests: open savanna, tidal forest, coral coast,
high-mountain grassland, subarctic shrubland, ice desert, underground lakes,
magic primeval forest, cursed wasteland, fungal and crystal ground, magically
transfigured biomes, rare endemic communities, historic landforms, climate-shifted
ecotones and catastrophe belts.

The catalogue is **not a second map**. The horizon pack 3.93.0 expands every
family to **30 cohorts, 15 rare species, 15 named disturbances, 10 goods,
15 relic layers, 24 field notes in six stages, 4 recurring cycles
and 3 rotating field orders**. 3.95.0 adds **5 field notes, 2 orders with
3 steps each and 2 identity cycles** per family. That is **450
species groups, 225 specialists, 225 hazards, 150 goods, 225 relic layers,
435 field notes (360 core + 75 fieldwork), 90 cycles (60 core + 30
identity) and 75 orders (45 core + 30 fieldwork)** — 510 catalogue entries
from 3.93.0 plus 225 fieldwork entries from 3.95.0.

### Identity layer 3.94.0 — 519 new entries and four real mechanics

The 3.93.0 depth was still catalogue work: every family had many rows, but
all families read like the same frontier with different names. 3.94.0 lays a
second, mechanical identity layer over it. Every site now has:

| Identity field | per site | total |
| --- | ---: | ---: |
| Keystone species | 3 | **45** |
| Identity specialists with an ability | 2 | **30** |
| Signature disturbances | 2 | **30** |
| Raw and processed goods | 4 | **60** |
| Identity relics | 3 (historically 6) | **48** |
| Magical forms | 2 | **30** |
| Climate successors | 2 | **30** |
| Catastrophe successors | 2 | **30** |
| Signature steps | 4 | **60** |
| Reconstruction works | 0 (historically 6) | **6** |

On top come the species communities of the forms (3 species, 1 specialist,
1 lead good each), so the identity layer holds **519 individually named entries**.
The existing core catalogue stays unchanged at 450 species groups,
225 specialists, 225 disturbances, 150 goods, 225 relic layers, 360
field notes, 60 cycles and 45 orders.

**Signature process:** four steps per family, each with its own action,
cost and reward. Every step reads an identity relic layer; the
completion pays the large reward and raises the yearly resilience.
The two identity specialists pay their bonus on every step as long as
the site stays above condition 30.

**Processing:** two raw goods grow each year, two processed goods
come only from `craftBiomeFrontierGood()` out of 2 raw goods plus
gold/wood/stone. One batch per site and year; the sale runs through its
own button and pays the higher value. So the chain is a real economic
decision, not a second yearly production.

**The four special points:**

- **1.2.23.12** — `rewriteBiomeFrontierForm()` sets one of two
  family-owned forms permanently: palette, community, specialist and
  lead good change, the aspect becomes `transfigured`. `revertBiomeFrontierForm()`
  brings the native form back. Both directions write into the SITE RECORD.
- **1.2.23.14** — `reconstructBiomeFrontierLandscape()` runs six works from
  "Survey the Furrow" to "Found the Living Museum". Every stage costs real
  resources, pays legitimacy/prestige, reads a relic layer and raises
  `heritage`. The works are active only on the historic landscape.
- **1.2.23.15** — The existing `climateAnalogIndex` now sets a
  named climate successor with its own palette, community and effect.
  The change runs in the bounded yearly pass, not per frame.
- **1.2.23.16** — Every catastrophe leaves one of two successor biomes,
  depending on severity. `recoverBiomeFrontierSuccession()` removes it,
  raises condition/extent and brings the native community back; a real
  vanished site is still restored through `revive`.

**Save:** `identity` is an additive, normalised and validated field
under every site DTO. `BIOME_FRONTIER_VERSION` and the save schema stay
unchanged; an old save receives the identity deterministically on the first
`ensureBiomeFrontiers()`. The yearly pass stays a bounded
loop over 15 sites; disturbance risk, form effect and successor state are
evaluated at most once per site and year.

### Fieldwork 3.95.0 — 225 new entries and three real game paths

The three content types required by 1.2.23.2–16 but unchanged until 3.94.0
are now their own layer in the existing ledger:

| Category | before 3.95.0 per site | 3.95.0 per site | before total | after total |
| --- | ---: | ---: | ---: | ---: |
| Field notes | 24 | **29** (24 core + 5 fieldwork) | **360** | **435** |
| Cycles | 4 | **6** (4 core + 2 identity) | **60** | **90** |
| Orders | 3 | **5** (3 rotating + 2 fieldwork) | **45** | **75** |
| Order steps | 0 | **6** (2 × 3) | **0** | **90** |
| Individually named fieldwork entries | 0 | **15** | **0** | **225** |

The five note stages are **find → examine → interpret →
conclude → apply**. Every stage has its own requirements:
survey, deep survey, signature stage, relic and, for the special biomes,
form, successor, heritage or climate stage. The chain pays per stage and
additionally a completion reward. Every order has three steps with
resource costs, an immediate reward and a completion reward. Per site and year
exactly one new note and exactly one order step are possible; the
existing core actions keep their own yearly budget.

| Point | Family | Field-note chain | Orders | Cycles |
| --- | --- | --- | --- | --- |
| 1.2.23.2 | `savanna-dry-woodland` | Red-grass fire line → Termite mound cross-section → Herd path in the grass → Firebreak charter → Redpass seed register | Reopen the red pasture · Seed and market at once | Red-grass pasture year 5y · Great herd migration 13y |
| 1.2.23.3 | `mangrove` | Root net at low tide → Salt wedge in the brackish water → Crab colony on the mud → Storm-flood mark → Brackwater nursery charter | Reopen the creek · Propagules for the market | Tidal nursery rhythm 5y · Delta century 13y |
| 1.2.23.4 | `coral-coast` | Coral skeleton on the reef roof → Fish census on the reef roof → Thermal spring in the reef → Spawning reserve at the weir → Turquoise reef charter | Steady the reef roof · Pearl cement and fish market | Reef spawning year 5y · Coral generation 13y |
| 1.2.23.5 | `alpine-grassland` | Snow edge on the ridge → Pasture limit in the rock → Avalanche tongue → Shieling charter → High-pasture charter | Secure the high pasture · Felt and mountain cheese | Snowmelt pasture year 5y · Glacier generation 13y |
| 1.2.23.6 | `subarctic-shrub` | Thaw cube in the peat → Berry bank under the moss → Permafrost jump → Winter pasture pact → Dwarf-birch winter register | Close the thaw-cube path · Berries and birch tar | Thaw berry walk 5y · Permafrost generation 13y |
| 1.2.23.7 | `ice-desert` | Blue-ice transect → Krill swarm under the shelf → Crevasse mark in the white → Polar refuge at the cairn → White-shelf map | Survey the shelf edge · Ice lenses and polar thaw | Shelf core year 5y · Polar generation 13y |
| 1.2.23.8 | `underground-lakes` | Water-level mark in the sump → Blind fish in the siphon → Calcite column in the dome → Deep refuge at the flood mark → Cathedral water book | Drain the sump · Lamp oil and sump cement | Sump water year 5y · Cave generation 13y |
| 1.2.23.9 | `magic-primeval` | Oath stone in the moss → Veil path at night → Court moth in the light → Sleeping accord at the horn → Thorn-court charter | Open the veil path · Court wine and glamour ink | Court year circle 5y · Glamour generation 13y |
| 1.2.23.10 | `cursed-wasteland` | Salt line in the grey → Name stone without a name → Grave moth on the hill → Grey-watch pact at the post → Grey-line watch book | Hold the salt line · Ward chalk and black glass | Ward watch year 5y · Curse generation 13y |
| 1.2.23.11 | `fungal-crystal` | Glow spore in the shaft → Crystal dust in the draught → Flood newt in the sump → Prism-vent charter at the shaft → Crowncap deep book | Keep the vent clear · Cold light and prism | Spore-vent year 5y · Crystal generation 13y |
| 1.2.23.12 | `magic-transfigured` | First-form scar → Glass leaf in the echo → Two forms on one path → Prism accord in the glass → Form-grammar register | Read the form · Mirror lens and echo chord | Form-change year 5y · Echo generation 13y |
| 1.2.23.13 | `rare-community` | Relict orchid on the slope → Serpentine fern in the scree → Metapopulation count → Guardian pact at the stone → Refuge network book | Open the corridor · Seed exchange and market | Refuge exchange year 5y · Metapopulation generation 13y |
| 1.2.23.14 | `historic-landform` | Plough furrow under grass → Orchard wall in the soil → Charter stone at the farm → Living museum at the foundation → Old-ridge heritage book | Read the old furrow · Apple and heritage flour | Harvest memory year 5y · Heritage generation 13y |
| 1.2.23.15 | `climate-shift` | Birch steppe at the forest edge → Dry oak in the wind → Moving tree line → Assisted-migration pact → Moving-treeline register | Accompany the tree line · Feather-grass seed | Dry year 5y · Climate generation 13y |
| 1.2.23.16 | `catastrophe-belt` | Pioneer salt marsh → Ash birch after the storm → Open lagoon in the breach → Succession garden at the mound → Drowned-coast rebuild | Close the lagoon again · Pioneer brick and storm lash | Storm succession year 5y · Catastrophe generation 13y |

**Cycles:** the fifteen short cycles have period 5, the fifteen long ones
period 13. Both run in the existing `settleCycles()` yearly pass, pay
their harvest/regeneration windows and stay outside the
old journal and commission goals with `identity: true`. **Save:** `fieldwork` lies
additively under `identity`; `ensureBiomeFrontiers()` adds it in old saves,
`normalizeFieldworkState()` repairs missing or surplus stages, and
the validation checks note IDs, order, order stages and years.

### Before/after per category

| Category | 3.92.0 per site | 3.93.0 per site | 3.92.0 total | 3.93.0 total |
| --- | ---: | ---: | ---: | ---: |
| Species groups / cohorts | 24 | **30** | 360 | **450** |
| Rare specialists | 12 | **15** | 180 | **225** |
| Named disturbances | 12 | **15** | 180 | **225** |
| Rare goods | 8 | **10** | 120 | **150** |
| Relic layers | 12 | **15** | 180 | **225** |
| Field notes | 12 | **24** | 180 | **360** |
| Chain stages | 3 (4/4/4) | **6** (4/4/4/4/4/4) | 3 | **6** |
| Recurring cycles | 2 | **4** | 30 | **60** |
| Rotating orders | 0 | **3** | 0 | **45** |

The field notes pay **T1 18–34 gold, T2 40–76 gold, T3 96–128 gold, T4
160–190 gold, T5 240–285 gold and T6 390–470 gold** (plus morale, food,
wood, stone, legitimacy, relations, garrison morale, prestige or a
permanent crown charter). The short cycles have period 4 or 8, the
long ones period 20 or 24; every short harvest pays 14–30 gold, every long one
92–110 gold and additionally at least one cross-system effect.

- Each of the 15 sites is tied to the existing
  36-region biome atlas through a stable anchor (`atlasRegionId`, `atlasRegionName`).
- There is exactly **one site per family** (at most 15), not a grid of new
  tiles.
- The yearly pass runs **once** after `updateBiomeAtlasAnnual()` and
  `updateForestLegacy()` and reads the same climate drift.
- Actions cost real gold, wood or stone; their consequences are stored in the same
  ledger.
- There is no function, no DOM and no URL in the persistent state.

## 2. Data contract of a family

Every family in `BIOME_FRONTIER_FAMILIES` declares:

| Field | Meaning |
| --- | --- |
| `id`, `requirement` | stable ID and roadmap point 1.2.23.2–16 |
| `label`, `labelDe`, `title`, `titleDe` | game name and roadmap wording |
| `climates`, `atlasBiomes` | climate envelope and preferred atlas biomes |
| `palette` | three colours for the map/panel |
| `warmingGain`, `warmingStress` | reaction to the shared climate drift |
| `catastropheRisk` | yearly base chance of a catastrophe |
| `magicBase`, `curseBase` | starting magic and corruption |
| `ageYears`, `startCondition`, `startExtent` | founding values |
| `soil`, `water`, `seasonality` | site factors in plain words |
| `profile`, `formation` | detailed player description and structure |
| `climateAnalog` | ordered climate analogue (long-term shift) |
| `species` | 30 tree, plant, animal, fungus, coral or lichen cohorts |
| `specialists` | 15 rare species of the regional community |
| `hazards` | 15 named disturbance regimes with trigger and effect |
| `goods` | 10 rare goods with value and yearly yield |
| `journal` | 24 field notes in 6 stages, 4 notes each, with rising one-time reward |
| `cycles` | 4 recurring cycles: 4- and 8-year windows plus 20- and 24-year arcs |
| `commissions` | 3 rotating orders per family, 6 years runtime, one-time payment |
| `catastrophes` | named catastrophe(s) |
| `relics` | 15 historic/relic layers |
| `magicShift` | magical transformation with its own name |
| `site` | name, variant, lore and atlas anchor |
| `referenceSeed` | deterministic reference seed |

The catalogue is read by `scripts/spec-audit.mjs` as section **1.2.23.2-16**.
Each of the 15 points names its living consumer in `consumer`.

## 3. The fifteen ecosystems

| Point | Family | Site | Climate | Rare community | Goods |
| --- | --- | --- | --- | --- | --- |
| 1.2.23.2 | `savanna-dry-woodland` | Redpass Thornsea | savanna, arid, mediterranean | Shea Fruit Moth, Kori Bustard, Baobab Fruit Bat | Shea Butter, Gum Arabic |
| 1.2.23.3 | `mangrove` | Brackwater Maze | tropical, coastal, swamp | Mangrove Rivulus, Milky Stork, Horseshoe Crab | Mangrove Honey, Tannin Bark |
| 1.2.23.4 | `coral-coast` | Turquoise Shelf | tropical, coastal | Hawksbill Turtle, Giant Triton, Reef Heron | Reef Pearl, Sea Salt |
| 1.2.23.5 | `alpine-grassland` | High Choir Meadow | mountain, tundra | Apollo Butterfly, Alpine Salamander, Snow Finch | Alpine Hay, Gentian Root |
| 1.2.23.6 | `subarctic-shrub` | Dwarf Birch Reach | taiga, tundra, northern | Arctic Bramble, Lapland Bunting, Moor Frog | Cloudberry, Lichen Dye |
| 1.2.23.7 | `ice-desert` | The White Silence | snow, tundra, northern | Emperor Penguin Colony, Antarctic Silverfish, Snowy Sheathbill | Ice Crystal, Seal Oil |
| 1.2.23.8 | `underground-lakes` | The Amber Vault | mountain, volcanic, temperate, tundra | Blind Cave Salamander, Cave Pearl Mussel, White Cave Crab | Cave Amber, Cave Pearl |
| 1.2.23.9 | `magic-primeval` | The Sleeping Court | temperate, enchanted, taiga, tropical | Glimmer Fox, Echo Owl, Ley-root | Aether Sap, Moonpetal |
| 1.2.23.10 | `cursed-wasteland` | The Grey Wound | temperate, taiga, swamp, volcanic | Mire Wraith, Rot-fed Stork, Thorn Oracle | Blight Resin, Grave Salt |
| 1.2.23.11 | `fungal-crystal` | Crowncap Deep | swamp, mountain, volcanic, temperate | Glasswing Moth, Chandelier Fungus, Prism Newt | Glowcap, Crystal Shard |
| 1.2.23.12 | `magic-transfigured` | The Prism Scar | temperate, enchanted, tropical, mountain | Ley-touched Stag, Mirror Carp, Echo Warbler | Ley Crystal, Shimmer Down |
| 1.2.23.13 | `rare-community` | The Relict Garden | mountain, mediterranean, temperate, coastal | Serpentine Snail, Cliff Bee, Ghost Orchid | Rare Seed, Naturalist's Specimen |
| 1.2.23.14 | `historic-landform` | The Old Ridge | temperate, mediterranean, coastal | Great Crested Newt, Old-wood Lichen, Hazel Dormouse | Historic Hay, Old-wood Timber |
| 1.2.23.15 | `climate-shift` | The Moving Treeline | taiga, tundra, mountain, temperate | Northern Hawk Owl, Tundra Vole, Bog Rosemary | Treeline Seed, Summer Pasture |
| 1.2.23.16 | `catastrophe-belt` | The Drowned Coast | coastal, swamp, temperate, tropical | Pioneer Ground Beetle, Saltmarsh Sparrow, Grey Seal Pup | Salvage Driftwood, Saltmarsh Hay |

The table names the original core species and goods. The panel shows the full
30 cohorts, 15 specialists, 15 hazards, 10 goods, 15
relic layers, 24 field notes and 4 cycles per site; the new horizon names live
only in `biome-frontier-horizons.js`.

### Horizon pack 3.93.0 — six stages, four windows and rotating work

Every site receives six cohorts, three specialists, three
disturbances, two goods, three relic layers, twelve field notes in T4–T6, two
cycles and three orders in the new data module. The twelve new notes also read sales,
completed orders, cycle harvests, regenerations and full rotations.
The six stages are called **SURVEY, STEWARDSHIP, CHARTER, DEEP TIME, LEGACY,
APEX**; every stage opens only after all four notes of the previous one. T6 also
grants prestige and closes the family with a second, larger long-term balance.

The two new cycles are an **8-year pulse** and a **24-year epoch**.
The pulse gives every family a second short harvest/regeneration window;
the epoch is the longest arc in the catalogue and pays on every harvest in
resources, morale, legitimacy, relations, garrison and goods.

**Orders** are not accepted voluntarily: after the first survey the site draws
one of three family-owned orders every six years. The order
stores `baseline` for restoration, harvest, sale, cycle harvests and
rotations; only work after the issue counts. On completion it pays exactly
once, sets `paid`, raises the order counter and writes into the SITE
RECORD. When the period changes it expires and the next one is drawn. So
a long campaign cannot be rebalanced retroactively, and a
save/reload cannot pay twice.

### Content pack 3.92.0 — the three-stage fieldwork chain

Every site has twelve **field notes**, spread over three stages with four
notes each. A note is not unlockable text without play: it reads a
real counter or state — survey, deep survey, conservation, restoration,
harvest, stabilisation, condition, hazard, climate analogue stage, relic layer,
living specialists, cycle harvests or completed rotations — and pays
exactly once. The rewards rise with the stage and include gold, morale,
food, wood, stone, legitimacy, faction approval, diplomatic
relations, garrison morale, wild magic/corruption and the permanent
**crown charter** of stage 3.

**Unlocking:** stage 1 is open from the start. Stage 2 opens only when
all four notes of stage 1 stand in the `state.biomeFrontiers` ledger; stage 3
only after all four notes of stage 2. The reachable stage is fixed once during the
settle call. A single action therefore cannot cascade through
several stages. Every ID stays valid in old saves; the earlier
six notes were assigned to stages 1/1/1, 2/2 and 3 and their fixed
gold/morale grants rise with the stage.

Examples: the **fire calendar** and the **grass cohort** form stage 1; the
**restoration line** and the **rotation book** open stage 2; the
**Redpass charter** completes stage 3 after five full rotations.
The same chain exists for all 15 families with their own names and goals,
such as **Creek Harvest → Root Restoration → Blue-Carbon Pact** at the mangrove,
**Shelf Take → Snow Wall → Ice Steward** in the ice desert or **Wrack Take →
Dune Repair → Living-Coast Charter** at the catastrophe belt.

### Overview of the new chains and cycles

Every site follows the same mechanical rhythm, but with its own names:
stage 1 requires survey, deep survey, conservation and the first harvest;
stage 2 links restoration with a real cycle harvest; stage 3 requires
hazard experience, four restorations, eight cycle harvests and five full
rotations. T4 requires two sales, three cycle windows, one regeneration
and two orders; T5 five sales, six windows, three regenerations and
four orders; T6 ten sales, ten windows and eight orders. Every stage
fixes its reachable notes per settle call, so one action does not
cascade through several stages.

The four windows: **seasonal** (4 years), **pulse** (8), **long** (20) and
**epoch** (24). Every short window opens harvest and then regeneration;
every long arc touches economy, morale, politics,
diplomacy, garrison and/or magic on every harvest. The orders lie across that: they run
six years, are issued only after the survey and pay only new work
of the same period.

| Point | Family | Short cycle | Long cycle |
| --- | --- | --- | --- |
| 1.2.23.2 | `savanna-dry-woodland` | Grass-and-Fire Rotation · 4y | Elephant Road Decade · 20y |
| 1.2.23.3 | `mangrove` | Tide and Propagule Cycle · 4y | Cyclone Recovery Arc · 20y |
| 1.2.23.4 | `coral-coast` | Reef Spawning Window · 4y | Reef Resilience Decade · 20y |
| 1.2.23.5 | `alpine-grassland` | Shieling Season · 4y | Transhumance Generation · 20y |
| 1.2.23.6 | `subarctic-shrub` | Lichen Recovery Cycle · 4y | Reindeer Migration Arc · 20y |
| 1.2.23.7 | `ice-desert` | Meltwater Window · 4y | Shelf Break Cycle · 20y |
| 1.2.23.8 | `underground-lakes` | Drip and Flood Cycle · 4y | Lake Level Century · 20y |
| 1.2.23.9 | `magic-primeval` | Ley Tide · 4y | Covenant Renewal · 20y |
| 1.2.23.10 | `cursed-wasteland` | Mourning Cycle · 4y | Curse Waning · 20y |
| 1.2.23.11 | `fungal-crystal` | Fruiting Pulse · 4y | Crystal Seam Cycle · 20y |
| 1.2.23.12 | `magic-transfigured` | Fold Weather · 4y | Anchor Alignment · 20y |
| 1.2.23.13 | `rare-community` | Refuge Season · 4y | Refugium Century · 20y |
| 1.2.23.14 | `historic-landform` | Parish Year · 4y | Charter Renewal · 20y |
| 1.2.23.15 | `climate-shift` | Treeline Season · 4y | Analog Transition · 20y |
| 1.2.23.16 | `catastrophe-belt` | Storm and Salvage Cycle · 4y | Breach Recovery Arc · 20y |

### 1.2.23.2 — Savannas and dry woodlands

Baobab, umbrella acacia, shea and marula stand over a grass field of red oat
grass; elephant, giraffe and harvester termite keep the canopy open. Three
disturbances — late grass fire, multi-year drought, overgrazing — change
condition and extent. The climate analogue leads from Sudan savanna over
Sahel thornbush to the sahelo-Saharan transition zone. Shea butter and gum
Arabic are real goods; the catastrophe is a crown fire.

### 1.2.23.3 — Mangroves

Red, black and white mangrove, nipa, mudskipper, fiddler crab,
mangrove heron and seagrass form a tidal forest. Cyclone flood,
saltwater intrusion and charcoal cutting are the yearly disturbances.
Conservation raises the vegetation of the connected coastal region and lowers
erosion; felling does the opposite. Goods: mangrove honey and tannin bark.

### 1.2.23.4 — Coral islands and tropical coasts

Staghorn and brain coral, giant clam, seagrass, coconut palm, parrotfish,
green sea turtle and frigatebird share one condition. Mass bleaching,
storm flood and blast fishing are the hazard chronicle; the catastrophe can turn
the whole shallow-water region into an algae rubble field. Reef pearl and
sea salt finance protection and restoration.

### 1.2.23.5 — Alpine grasslands

Tufted fescue, edelweiss, yellow gentian and dwarf willow form a 10–25 cm
turf; chamois, ibex, marmot and golden eagle keep it open.
Avalanche, frost drought and overgrazing are the hazard chronicle. The
climate analogue moves from alpine mat over subalpine mountain scrub to
scree and snow bed. Hay and gentian root are the goods.

### 1.2.23.6 — Subarctic shrublands

Dwarf birch, tea-leaved willow, cloudberry, bog bilberry and reindeer lichen grow
on discontinuous permafrost; reindeer, willow ptarmigan and Norwegian
lemming move the food chain. Permafrost thaw, late frost and overbrowsing
are the disturbances. The climate analogue leads from low-arctic
shrub tundra over lichen heath to polar desert.

### 1.2.23.7 — Ice deserts

Snow algae, ice lichens, Arctic poppy, cryo mosses, snow petrel,
ice worm and Weddell seal live on plateau, nunatak and blue-ice tongue.
Katabatic storm, whiteout and meltwater flood are the hazard chronicle;
the highest warming sensitivity of the catalogue and a possible
ice-shelf collapse make the site an early-warning system. Ice crystal and
seal oil are quota goods.

### 1.2.23.8 — Underground lakes and cave systems

Blind fish, olm, cave shrimp, glowworm, pale cave mosses,
cave fungus and horseshoe bat inhabit a limestone cave with a still lake.
Roof collapse, gas bubble and underground flood are the disturbances; the
deep survey documents blind salamander, cave pearl mussel and white
cave crab. Cave amber and calcite pearl are the goods.

### 1.2.23.9 — Magic primeval forests

Silver bark, moon willow, prism fern and glowcap form a primeval forest in which
warden stag, phoenix moth and bellbird live. Veil thinning,
wild growth and glamour are the hazard chronicle. A magical event can
transfigure the site; stabilisation lowers magic and corruption. Goods: aether sap
and moonpetal.

### 1.2.23.10 — Cursed wastelands

Blackthorn, ash blight, corpse reed, blight beetle, hollow hound and
grave owl occupy a grey wound. Curse spread, poisoned water and
wasting fever are the disturbances; corruption is a visible value and drives
condition and species loss. Blight resin and grave salt are the goods;
stabilisation can lead the blighted aspect back to natural.

### 1.2.23.11 — Fungal and crystal ecosystems

Giant cap, lantern shelf, crystal moss, quartz spine, sporeling,
crystal beetle and blind newt share a living ground. Spore cloud,
splinter storm and tunnel rot are the disturbances. Glowcaps and
crystal shards are harvested at a real condition loss; the
deep survey documents glasswing moth, chandelier fungus and prism newt.

### 1.2.23.12 — Biomes changed by magical events

Shimmer-oak, glassfern, skyroot, ley-eel, echo moth and mirror finch have grown
out of an ordinary river forest. The site starts in the aspect
`transfigured` and carries its original biome in the field `originBiome`.
Unstable magic, terrain shift and glamour storm are the disturbances; a
wild-magic discharge can trigger a second fold, while stabilisation
naturalises the aspect without erasing the memory. Goods: ley crystal and
shimmer down.

### 1.2.23.13 — Rare regional plant and animal communities

Serpentine fern, cliff cotoneaster, snow lotus, cave orchid, relict rail,
snow leopard and night parrot survive on serpentine, cliff and old
hedge bank. Gathering pressure, invasive browsing and fragmentation are the
disturbances; below 30 condition a specialist disappears first, from 65 it
returns. Rare seed and naturalist's specimen are quota goods.

### 1.2.23.14 — Historic landforms

Relict lime, old yew, bog orchid, marsh marigold, sand lizard, old
herd cattle and church owl keep ridge-and-furrow, Roman road hedge and
medieval fish pond readable. Deep ploughing, drainage and neglect
are the disturbances. Every deep survey and every twelfth year reads one
more relic layer (open-field ridge, monastic grange boundary and so on).

### 1.2.23.15 — Biomes shaped by long-term climate change

Spruce and downy birch give way to feather grass, saiga and steppe species. The site is
a process: `climatePressure` shifts the analogue from closed
boreal forest over open birch woodland-steppe to feather-grass steppe. Drought, early
thaw and edge fire are the disturbances. Treeline seed and summer pasture are
the goods; the species list is itself the climate archive.

### 1.2.23.16 — Biomes that vanish or change through ecological catastrophes

Pioneer birch, rosebay willowherb, saltmarsh grass, glasswort, crows, grey seal
and mud shrimp settle a coast that is already broken. Storm flood,
mudslide and salt leaching are the disturbances. The site starts closest to
the threshold, its catastrophe can pass into open water, and
even a vanished site keeps its history and relic layers. Revival costs
26 gold and 10 wood and restores three founding cohorts.
## 4. Actions and costs

| Action | Cost | Effect |
| --- | --- | --- |
| Survey | 8 gold | Condition, species, hazards and goods become visible |
| Deep Survey | 12 gold | Rare community, relic layers and exact values |
| Conserve | 14 gold, 6 wood | permanent warden contract; halves the yearly loss, protects specialists, raises the atlas vegetation |
| Restore | 12 gold, 8 wood | Condition +9, extent +3, atlas vegetation +, morale +1 |
| Revive | 26 gold, 10 wood | only when vanished; condition 16, three founding cohorts |
| Harvest | free | +2–5 goods, condition −3 (−1.5 under protection), extent −0.4, atlas vegetation − |
| Stabilise | 16 gold, 4 stone | magic −24, corruption −24, condition +3; natural when magic < 55 and corruption < 45 |
| Sell | free | turns goods into gold; no yearly slot |

Every site has **one action per year**. The reason stands as a `title` on the
disabled button, never as a silent `disabled`.

## 5. The yearly pass

`updateBiomeFrontiers()` runs exactly once per year and is idempotent.

1. **Climate:** the same `getClimateDrift()` as the atlas and the forest ledger.
   `warming = drift / 20 + max(0, year − 1) × 0.002`, capped at
   ±0.4 for frontier sites. That is the ecological expression limit of these formations,
   not a second climate model.
2. **Condition:** `gain − stress + protection + regeneration − corruption − aspect ± jitter`.
   Regeneration applies below 55 and is deliberately suspended at polar or
   catastrophe sites.
3. **Climate analogue:** from 52 pressure and no earlier than after 6 years the
   analogue moves one stage; `stats.climateShifts` counts the event.
4. **Magic:** deterministic roll; a surge raises magic, can transfigure a natural site
   at ≥ 62. A fresh stabilisation keeps the
   magic low for three years.
5. **Corruption:** open sites rise, protected ones fall; from 60 the
   aspect becomes `blighted`, above 45 corruption additionally costs condition.
6. **Catastrophe:** at most one per site-year, deterministic from
   seed/site/year. It lowers condition and extent, writes hazard memory,
   can set the site vanished and lower the atlas vegetation.
7. **Rare community:** below 30 a specialist disappears, from 65 one
   returns.
8. **Goods:** yearly yield only at condition ≥ 30, slightly lower under protection,
   with crown charter +8 %; stock is capped at 999.
9. **Cycles:** four cycles are read per site. A harvest window pays
   once per period, a regeneration window raises condition and lowers
   corruption, and a full rotation raises the counter. The paid
   periods are stored in `site.cycles`, so save/load does not pay a
   harvest twice. **Only surveyed sites pay**: the first survey
   makes the site readable for the crown; before that the ecology keeps running, but
   harvest and regeneration windows expire instead of paying years afterwards.
   Long harvests also write into `state.resources`,
   `state.morale`, `state.politics`, `state.diplomacy`, soldier morale and/or
   wild magic.
10. **Orders:** after the survey every site draws one of
    three family-owned orders every six years. The issue stores the starting counters;
    only new restoration, new harvest, new sales, new cycle harvests or
    new rotations count. Completion pays exactly once and sets `paid`;
    a period change discards the old order and draws the next.
11. **Relic layers:** historic sites read one more layer every twelve years.
12. **Field notes:** declarative goals are checked after every action, every
    catastrophe and at the end of the yearly pass, but only after the first
    survey. The stage reachable at the call is fixed; every note pays
    exactly once and is stored in the site history.
13. **Phase:** pristine ≥ 82, resilient ≥ 62, strained ≥ 40, relict ≥ 18,
    collapse ≥ 1, vanished < 0.5.

## 6. Persistence and performance

- `state.biomeFrontiers` is additive. An old save without the field starts a
  deterministic catalogue on the next tick.
- `serializeBiomeFrontierState()` also normalises while saving, so an
  exact JSON roundtrip is guaranteed.
- `validateBiomeFrontierSnapshot()` checks version, seed, 15 sites, unique
  families, array bounds and all 0–100 values.
- Every site has at most 30 species, 15 specialists, 15 hazards, 10 goods, 24
  field notes in 6 stages, 4 cycles, 3 orders, 12 history rows and 15
  relic layers; the global history is capped at 48 rows.
- The yearly pass runs over 15 sites. There is no per-frame, per-tick or
  per-tile cost and no new canvas.

## 7. UI

The register sits in the existing **BIOMES** panel between the frontier market and
the discovered regions. Every site is a `<details>` card with:

- name, family, climate analogue, phase and aspect,
- four meters (condition, extent, wild magic, corruption),
- fifteen hazard cards with year and severity,
- four cycle cards with phase, harvest/regeneration window, rotations and
  reward line,
- one rotating order card with progress, remaining years, goal and reward,
- species roster, rare community, 24 field notes in six stages and
  fifteen relic layers,
- ten goods with stock and sale,
- real action buttons with cost and reason,
- site record and field guide 1.2.23.2–16.

The cards are closed by default; only the first one opens. That keeps
the DOM cost bounded even in the late game. After an action the
last opened card stays open, so its result is visible in the same place.
Directly above the action bar stands the last decision with year, kind
and full result text; the full history stays below in the
SITE RECORD.

### Smartphone and landscape

Below 641 px the 29-part register bar becomes a native
select field; the dialog uses almost the full viewport height and the banner
shrinks. That also applies to short landscape formats up to 960 px wide, where the
register bar would otherwise use the whole scrollport.

The action bar stands directly after condition, extent, climate and phase,
not below species, goods and history. All frontier buttons are
at least 44×44 CSS pixels, also on desktop and for the chain and
field-note actions. On narrow viewports the field guide becomes single-column, and
card and guide texts grow to 10–12 px. Long site names, climate analogues and hints wrap instead of
being cut off; disabled actions keep a readable
contrast and the visible yearly reason.

## 8. Verification

- `tests/systems/biome-frontiers.test.js` — **15 tests**: catalogue
  (30/15/15/10/15/24, six stages, four cycles, three orders), 15 sites,
  actions, yearly lock, catastrophe/revival, climate analogue, atlas coupling,
  field notes, stage gating with a one-time T2 reward, order exactly once
  and period change, save roundtrip, cycle and cross-system effects,
  25-year determinism, 300-year soak, action reasons.
- `tests/browser/biome-frontiers-ui.mjs` — desktop/tablet player path: 15
  cards, **450 cohorts, 225 specialists, 225 hazards, 150 goods, 360
  field notes**, 15 guide points, survey with order card, deep survey,
  conservation, restoration, stage 1 → stage 2, exactly one T2 reward, four
  cycles, real save/reload through `#save-btn` and `#continue-game-btn`,
  layout audit and screenshots.
- `tests/browser/biome-frontiers-mobile.mjs` — smartphone reference at
  360×640, 390×844 and 414×896 plus 640×360, 844×390 and 896×414: all 15
  guide points are read one by one, every site card opened and closed
  and all eight actions (survey, deep survey, conservation, restoration,
  revival, harvest, stabilisation, sale) run through real touch targets.
  In addition the chain stage 1 → stage 2 runs on every viewport, the
  order card is checked after the survey and all four cycles are
  read; at 640×360 the progress is saved, reloaded and
  found unchanged. The base check covers 18 checks and 12
  screenshots; only 640×360 also runs the save/reload check and therefore
  reaches 19 checks and 13 screenshots. The `lazyBodies` check verifies
  that a freshly rendered register holds only the open site body and
  a closed site reloads it on opening. The test checks both
  target numbers explicitly, so no incomplete viewport counts as PASS.
  44-px targets, text wrapping, scrollport, overlap, console and asset errors
  are checked per width.
- `tests/browser/biome-frontiers-fieldwork-all.mjs` — full
  player run over all 15 biomes and all seven viewports
  (1440×900 plus the six mobile sizes). Per biome, survey, deep
  survey, four signature stages, all five field notes, all six
  order steps and both identity cycles run only through real
  panel buttons. Every field note and every order step is logged with
  resources before/after, visible tooltip, visible reward and
  exact target delta; requirements are checked negatively with a reason
  and positively through the further game path. Both identity cycles
  run through real year changes to harvest, regeneration and full
  rotation; the report holds all stages, amounts and
  cycle counters per family.
- **Load behaviour (from 3.95.2):** closed site cards keep only their
  summary in the DOM; the body is built on first opening from the
  current snapshot. Measured with 4× CPU throttling at 390×844:
  **1,123 instead of 13,050 nodes**, **76 instead of 758 KB** register markup and
  **12.5 s instead of 37.8 s** to the full register; opening all fifteen cards
  once costs **1.6 s**. The three browser references open the
  sites before counting the body contents, so all target numbers are
  still checked unchanged.
- `scripts/biome-frontiers-soak.mjs` — three seeds × 300 years, bound and
  finite checks, JSON report.
- `npm run spec:audit` — section `1.2.23.2-16` with no open points.

## 9. Guardrails

1. The catalogue is pure data: no code, DOM, URL or save mutation from a
   family definition.
2. One site per family, 15 in total; all arrays are bounded (30 species, 15
   specialists, 15 hazards, 10 goods, 24 field notes in 6 stages, 4 cycles, 3
   orders, 12 history rows, 15 relic layers).
3. The yearly pass runs once in the existing yearly chain.
4. Deterministic hashes from seed, site and year; no use of the
   shared gameplay RNG.
5. Additive `state.biomeFrontiers`; save schema 15 stays valid.
6. Every action costs real resources and respects one action per site/year.
7. Condition, extent, magic and corruption stay 0–100; a vanished site
   keeps its history and relic layers and can be revived at higher cost.
