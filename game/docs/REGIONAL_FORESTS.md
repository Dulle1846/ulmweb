# Regional forest types — 1.2.23.1

> **Status: implemented and verified (v3.67.0).** All 60 points of **1.2.23.1 Further regional forest types** run as a regional overlay layer over the existing `forestStandAt()` contract. Every generated forest tile receives exactly one type deterministically; there is no untyped default. With 3.57.0 the regional effects are no longer display only: `timber` prices the lumber batch, thinning and timber harvest, `forage` the actual gathered amount, `work` the work factor, `flood` spoilage and wetness, `regrowth` the regrowth and `fire` the fire risk. Every type carries three field traits, a signature good with its own season and a real transition belt to the neighbouring type. Proof: `tests/world/regional-forests.test.js` (60/60 site samples, 0 untyped tiles in the 9-climate scan, character/goods audit, transition tiles, save roundtrip), `tests/systems/forest-gathering.test.js` (season bonus and effect factors), `tests/systems/regional-timber-economy.test.js`, `tests/world/building-forms.test.js`, `tests/presentation/forest-atlas.test.js`, a 25-year campaign run with type and timber counts and `tests/browser/regional-forest-reference.mjs` (inspector, atlas, market sale, rendered types, no console errors). The concrete implemented values stand in section 10; the timber economy in section 11; character and transitions in 6.4 and 12.

## 1. Why this section exists

The existing biomes 1.2.1–1.2.22 already cover broadleaf, conifer, mixed, tropical, savanna, taiga, tundra, steppe, desert, mountain, coastal, swamp and special forests as one shared deterministic site model. 1.2.23.1 therefore invents **no second forest simulator**. The 60 regional types are a finer geographic and ecological layer over the same `forestStandAt()` contract:

- the same tile, the same seed and the same context still give exactly one stand;
- the type influences species mixture, structure, soil, goods, fauna, hazards and reforestation;
- renderer, resource map, forester/lumberjack check and gathering ledger keep reading the same stand;
- old saves stay readable, because new formation indices are appended only at the end and the regional type is derived from the stand, not from a new required field.

The player notices the difference not through a new HUD bar, but through what he sees on the map, reads in the forester report, can harvest and which risks he must carry.

## 2. Shared contract

### 2.1 A regional type is a data object, not special logic

Every type describes at least:

| Field | Meaning |
|---|---|
| `id` | Stable number `1.2.23.1.001`–`1.2.23.1.060`. |
| `label` / `shortLabel` | Game name and short map label. |
| `baseFormation` | Existing formation the type builds on; prevents duplicate ecology. |
| `climate` | Allowed climate families and exclusions. |
| `site` | Temperature, moisture, height, salt, water and soil windows. |
| `species` | Weighted species list with real tree species and regional stand-ins. |
| `structure` | Canopy layers, density, light, deadwood, age structure. |
| `goods` | Timber, firewood, food, medicine, fibre, resin, special good. |
| `fauna` | Real vertebrate and insect species, not pure decoration. |
| `hazards` | Fire, storm, flood, salt, frost, drought, pests. |
| `succession` | Fresh disturbance, regeneration, young forest, recovery, climax. |
| `gameplay` | One clear decision this type creates. |
| `render` | Silhouette, ground, light, yearly course, recognisable signature. |
| `acceptance` | Checkable minimum conditions for the implementation. |

### 2.2 Gate order

The selection must be deterministic and in this order:

1. **Hard exclusions:** climate, salt, permanent flooding, height above the tree line, missing forest pressure.
2. **Site window:** temperature, moisture, soil, groundwater, distance to coast, slope.
3. **Regional patch:** a coarse, seed-based hash decides whether this type or its base formation arises inside a suitable belt.
4. **Existing formation:** disturbance, age, management and succession are applied afterwards as before.

The regional patch must **never** jump randomly between ten similar types per tile. It works in connected cells, so a forest stays readable as a region on the map. The cell size is set per type, typically 5×5 to 9×9 tiles.

### 2.3 Resource and economy rules

- Every type delivers at least one named timber and one seasonal good.
- The 18 regional timber sorts are real goods in the existing `GOODS` catalogue, appended at the end; there is no type-local shadow economy and no shift of old goods indices.
- Every timber sort has a real sawmill recipe (2 timber → 1–3 planks + firewood), a seasonal market price and the same warehouse/logistics chain as the old goods. The old logs recipe stays unchanged.
- The type must not multiply the existing timber amount without limit. `effects.timber` lies between 52 % and 134 % per type; the lumber batch additionally caps the factor at 70–135 %, thinning at the same corridor. Stand, age and management stay the main drivers.
- Every harvest runs through the existing gathering/timber ledger and reduces the real stand.

### 2.4 Presentation and player read

Every type needs features that are distinguishable at a glance:

- **Silhouette:** crown shape, height, stem share, gaps.
- **Ground:** needle litter, broadleaf litter, peat, salt, sand, rock, mud.
- **Light:** closed, dappled, foggy, glaring, blue-green.
- **Yearly course:** budbreak, bloom, fruit, leaf fall, snow, drought.
- **Movement:** fog, wind, water, insects, birds.
- **Readability at 390 px:** the type must be recognisable through colour field, crown shape and one or two ground features, not through small details.

### 2.5 Performance, save and determinism

- Type selection is O(1) per tile and must not trigger a neighbour scan over the whole map.
- Static metadata is computed once per formation and cached.
- There are no new required fields in the save. If a regional type is stored, it is stored as a stable string or appended index, never as an object graph.
- A save/load cycle must give the same type, the same goods and the same fauna.
- The 25-year campaign and the 60-year soak must run without new outliers; the type must not break the existing wildlife, timber and disturbance budgets.

## 3. Overview of all 60 types

| ID | Type | Climate / site | Water | Recognisable feature | Existing base |
|---|---|---|---|---|---|
| 001 | Boreal conifer forest / taiga | cold, continental | moderately moist | dark spruce, bogs, long snow | `taiga-spruce`, `taiga-pine`, `taiga-larch`, `taiga-birch` |
| 002 | Temperate rainforest | cool-oceanic, very moist | wet all year | giant trees, moss, tree ferns | none; new formation |
| 003 | Atlantic cloud forest | cool, near the coast | fog and drizzle | short mossy crowns, lichens | none; new formation |
| 004 | Mediterranean sclerophyll forest | warm, dry summer | winter rain | evergreen, leathery leaves | `oakwood`, `pinewood` |
| 005 | Summer-green broadleaf mixed forest | temperate, deep soil | even | oak, beech, ash, maple | `mixed`, `oakwood`, `beechwood` |
| 006 | Pure beech forest | temperate, cool-moist | well supplied | smooth stems, closed roof | `beechwood` |
| 007 | Oak-hornbeam forest | temperate, nutrient-rich | fresh | oaks over hornbeam understorey | `linden-elm` |
| 008 | Floodplain forest | temperate, river lowland | flood pulse | willows, ashes, oxbow lakes | `alluvial`, `mixed-alluvial` |
| 009 | Carr forest | temperate, permanently wet | water level near the ground | alders, willows, black mud | `swamp-carr` |
| 010 | Bog forest | cold-temperate, acidic | peat, waterlogging | pines, birches, peat moss | `wet-conifer` |
| 011 | Pine-birch forest | cool, sandy, nutrient-poor | dry to fresh | open pines, white birches | `pine-heath`, `birchwood` |
| 012 | Spruce-fir forest | cool, mid-mountain | moist | dark spruce and fir | `sprucewood`, `firwood` |
| 013 | Larch forest | continental, cool | moderate | golden needles in autumn | `larchwood` |
| 014 | Mountain mixed forest | montane, changing | fresh to moist | beech, fir, spruce, maple | `mixed-montane` |
| 015 | Subalpine forest | high-montane, rough | changing | krummholz, stone pine, larch | `subalpine-scrub` |
| 016 | Coastal redwood forest | coastal fog zone | high air humidity | monumental red stems | none; new formation |
| 017 | Pacific rainforest | oceanic, very wet | all year | Sitka spruce, hemlock, moss | none; new formation |
| 018 | Eucalyptus forest | warm, dry summer | seasonal | tall, open stems, fire adaptation | none; new formation |
| 019 | Acacia woodland | semi-dry, warm | rainy and dry season | umbrella acacias over grass | `savanna-woodland` |
| 020 | Miombo woodland | tropical-seasonal | dry season | open crowns, Brachystegia | none; new formation |
| 021 | Baobab woodland | dry, hot | strongly seasonal | barrel-shaped stems | savanna baobab grove |
| 022 | Thornscrub | dry, hot | very little | thorny, low crowns | savanna thornscrub |
| 023 | Gallery forest | dry, river bank | all year | green corridor in dry land | `alluvial`, `riparian-corridor` |
| 024 | Mangrove forest | tropical, near the coast | salt and brackish water | stilt roots, tides | none; new formation |
| 025 | Bamboo forest | tropical to warm-temperate | moist | hollow culms, fast regeneration | tropical bamboo formation |
| 026 | Teak forest | tropical-seasonal | summer-green | large leaves, valuable timber | none; new formation |
| 027 | Sal forest | tropical-seasonal | summer-green | sal trees, fire ecology | none; new formation |
| 028 | Dipterocarp forest | tropical, lowland | very moist | tall emergents, mast years | tropical forest 1.2.4 |
| 029 | Laurel forest | mild, moist, montane | fog and rain | leathery laurel leaves | none; new formation |
| 030 | Monsoon forest | tropical, marked dry season | seasonal | leaf drop, teak, bamboo | none; new formation |
| 031 | Coastal cloud forest | cool, near the coast, salty air | fog and drizzle | wind-sheared crowns, mosses, salt edge | `beechwood`, `oakwood`, `mixed`, `pinewood`, `hillside` |
| 032 | Montane cloud forest | montane, cloud-forest belt | foggy all year | short mossy stems, tree ferns | `mixed-montane`, `mixed-conifer`, `mountain-conifer` |
| 033 | Lowland dipterocarp forest | tropical, ever-wet, lowland | very high | giant emergents, buttress roots | `tropical-emergent`, `tropical-canopy`, `tropical-ancient` |
| 034 | Peat forest | cold-temperate, peat | waterlogging, acidic water | extremely slow decomposition | `wet-conifer`, `taiga-mixed`, `taiga-birch`, `taiga-spruce`, `pine-heath`, `swamp-carr` |
| 035 | Blackwater flood forest | tropical, blackwater | nutrient-poor, periodic | tea-brown water, specialised floodplain species | `tropical-floodplain`, `tropical-swamp`, `tropical-riverbank` |
| 036 | Whitewater floodplain forest | tropical, whitewater | nutrient-rich, periodic | young sediments, fast growth | `tropical-floodplain`, `tropical-riverbank` |
| 037 | Delta mangrove | tropical delta | brackish water, tides | branching waterways, mud banks | `tropical-swamp`, `tropical-floodplain`, `tropical-riverbank` |
| 038 | Lagoon mangrove | tropical coastal lagoon | tide-dependent | calm lagoon, salt pans | `tropical-swamp`, `tropical-floodplain` |
| 039 | Cold-slope forest | montane, cool north slope | moist, snowy | north slope, moss, slow conifers | `mixed-montane`, `mixed-conifer` |
| 040 | Rain-shadow forest | coastal or temperate, lee side | clearly lower | open pines, sclerophyll, juniper | `pinewood`, `oakwood`, `mixed-open`, `chestnut-grove` |
| 041 | Steppe forest | temperate, forest-grassland border | moderately dry | open oaks, pines, grass layer | `pine-heath`, `oakwood`, `mixed-open`, `pinewood`, `mixed-ecotone` |
| 042 | Semi-desert forest island | semi-dry savanna | isolated moisture site | tree island in thornbush | `savanna-woodland` |
| 043 | Oasis forest | hot savanna | groundwater connection | palms, figs, tamarisks | `savanna-woodland` |
| 044 | Volcanic ash forest | tropical-montane, volcanic soils | moist | very fertile young soils | `tropical-montane` |
| 045 | Serpentine forest | montane, serpentine | changing | toxic soil metals, endemics | `mixed-conifer`, `mixed-montane`, `pinewood` |
| 046 | Limestone forest | coastal or montane, limestone | karst water | karst, caves, shallow soils | `mixed-montane`, `hillside`, `oakwood`, `beechwood` |
| 047 | Dune pine forest | coastal dunes | dry, salty | moving sand, deep roots | `pinewood`, `pine-heath`, `oakwood`, `mixed-open` |
| 048 | Salt-soil forest | coast, salt site | salty | halophile trees, sparse undergrowth | `oakwood`, `chestnut-grove`, `pinewood`, `mixed-open` |
| 049 | Gravel floodplain forest | mountain river valley | changing, flood | gravel banks, narrow bank forest | `mixed-alluvial` |
| 050 | Loess forest | temperate, loess | fresh | wind-deposited, deep soils | `linden-elm`, `maplewood`, `mixed` |
| 051 | Clay-soil oak forest | temperate, clay | waterlogging | broad oaks, hornbeam, heavy soil | `maplewood`, `oakwood`, `linden-elm`, `mixed` |
| 052 | Bog birch forest | cold, bog edge | high groundwater | crooked birches, open bog | `taiga-birch`, `taiga-mixed`, `wet-conifer`, `pine-heath`, `swamp-carr` |
| 053 | Alder carr | temperate, fen | very wet | alders, mud, tussocks, water holes | `swamp-carr` |
| 054 | Willow grove | temperate, bank | flooding | low willows, pliant branches | `alluvial`, `mixed-alluvial` |
| 055 | Ash-elm floodplain forest | temperate, large river lowland | flooding | tall ashes and elms | `alluvial`, `mixed-alluvial`, `linden-elm` |
| 056 | Poplar forest | temperate, fresh floodplain | fresh | fast young growth, slender stems | `alluvial`, `mixed-alluvial` |
| 057 | Hazel coppice forest | temperate, transition site | fresh | multi-stem hazels, open roof | `coppice-with-standards`, `mixed-open`, `mixed`, `maplewood` |
| 058 | Juniper heath | montane, wind-exposed | meagre, dry | juniper, tree islands, grazing | `subalpine-scrub`, `mixed-conifer`, `mixed-montane` |
| 059 | Dwarf-pine krummholz | high-montane, windy | changing | low, gnarled crowns | `subalpine-scrub`, `mountain-conifer` |
| 060 | Treeline pioneer forest | tree line, rough | changing | tough, slow-growing pioneers | `subalpine-scrub`, `mixed-conifer`, `larchwood` |

## 4. The 60 types in detail

### 4.1 Cold-boreal and cool-oceanic forests

#### 1.2.23.1.001 — Boreal conifer forest / taiga

**Short profile:** The closed boreal conifer forest of long winters, short summers and wide needle litter. It is not a "cold pine picture", but its own regional type with permafrost edge, snow load, fire mosaic and very slow regeneration.

**Site:** Climate `taiga`, `snow` or cold `mountain` positions; temperature about 0.18–0.38; moisture 0.45–0.70; height below the tree line; soils podzol, podzolised brown earth, peat islands and sandy moraines. Waterlogging is common, but not continuous.

**Stand and structure:** Two to three layers. The top layer is spruce and pine, regionally larch; below stand birch, rowan and young spruce. Density 0.75–0.90, but with real gaps from fire, windthrow and insects. Deadwood is a defining element: standing dry trunks, root plates, decayed wood and snow-broken tops.

**Species palette:** *Picea abies* or *P. obovata* 45–60 %, *Pinus sylvestris* 15–30 %, *Larix sibirica* / *L. gmelinii* 5–20 %, *Betula pubescens* / *B. pendula* 8–20 %, *Sorbus aucuparia* 2–5 %. Ground: *Pleurozium schreberi*, *Hylocomium splendens*, *Cladonia* spp., *Vaccinium myrtillus*, *V. vitis-idaea*, *Ledum palustre*.

**Yearly course:** Winter with deep snow cover, broken branches and reduced movement; spring with snowmelt, visible roots and the first birch green; short, bright summer with berry harvest and insect flight; autumn with larch gold, first frosts and store work.

**Soil and herb layer:** Needle litter, moss, lichens, blueberry, lingonberry, dwarf shrubs and peat moss in hollows. The soil is acidic and nutrient-poor; earthworms are largely absent. Mushrooms appear after wet summer weeks, not all year.

**Use:** Spruce and pine timber, firewood, resin, cones, blueberries, lingonberries, mushrooms, game, furs, reindeer lichen, peat in edge bogs. The paths are muddy in summer and passable over snow roads in winter; transport is the real bottleneck, not the stand.

**Fauna:** Moose, reindeer (regional), brown bear, wolf, lynx, wolverine, capercaillie, crossbill, pygmy owl, fox, hare, bark beetle, ants. The predator population must stay coupled to the real hoofed-animal biomass; no decorative wolves without prey.

**Disturbances and succession:** Fire, bark beetle, snow break, windthrow and drought stress. After a fire birch, willow and moss dominate first, then pine, later spruce. Regeneration is clearly slower than in temperate broadleaf forest; a clear-cut stays readable for decades. Bogs and permafrost edge react especially slowly.

**Player experience:** The player must secure winter fuel and building timber across the year, but also decide whether to protect the last old-growth forests or push into the remote stands. Resin and pelts give a lucrative but risky side use. Good planning rewards storage; bad planning punishes not immediately, but in the second or third winter.

**Distinction:** The existing `taiga-spruce`, `taiga-pine`, `taiga-larch` and `taiga-birch` stay the small-scale formations. 001 is the regional umbrella type with its own map legend, its own winter/peat profile and its own resource priority. 011 is the nutrient-poor sand pine-birch forest of the temperate zone, not the boreal taiga; 012 is the moist spruce-fir forest of the mid-mountains.

**Acceptance:** The type is reachable in at least one taiga and one snow seed; forester report, map and resource node name the same type; firewood, resin and berries follow the yearly course; a clear-cut visibly regenerates through the defined stages; a save/load cycle changes neither type nor stand.

#### 1.2.23.1.002 — Temperate rainforest

**Short profile:** A cool-oceanic, all-year very moist forest with enormous biomass, tree ferns, mosses and a dense, multi-layered crown. It is the temperate counterpart to the tropical rainforest, but with other species, slower growth and other dangers.

**Site:** Cool-oceanic, windward, all-year high rainfall and fog; temperature 0.40–0.58; moisture above 0.76; near the coast or mountains with high air humidity; deep, organic, strongly leached soils. No long frost, but frequent stormy periods.

**Stand and structure:** Three to four layers: giant canopy species, medium broadleaf trees, tree ferns and a mossy ground flora. Density 0.80–0.95, very little light at the ground. Epiphytes, lianas and moss cushions cover stems and branches. Deadwood rots quickly and forms germination islands for young trees.

**Species palette:** Depending on the region *Nothofagus* (southern hemisphere), *Podocarpus*, *Weinmannia*, *Dicksonia antarctica*, *Eucryphia cordifolia*, *Aextoxicon punctatum*; in a European variant *Quercus robur*, *Fagus sylvatica*, *Ilex aquifolium*, *Betula pendula* with a high moss share. The species list must be regionally clear, so 002 does not merge with 017 into one single "rainforest" mixture.

**Yearly course:** Mild, wet winters; all-year vegetation; spring with fern fronds and fresh moss; summer with short dry spells and mushroom flushes; autumn with leaf fall of the summer-green species, but without a real bare phase. Fog is a daily, not a seasonal event.

**Soil and herb layer:** Deep raw humus, decayed stems, mosses, ferns, wood sorrel, cranberry and mushrooms. The soil is nutrient-poor, but biologically active through high moisture and fast decay. Erosion is a real risk on steep ground.

**Use:** Valuable but hard-to-transport timber; firewood; moss and fern as fibre/padding material; mushrooms; medicinal plants; honey; game. The high moisture makes drying and storage difficult. Paths overgrow quickly and must be maintained.

**Fauna:** Red deer, wild boar, marten, fox, owl, woodpecker, frog, salamander, snail, beetle; in the southern variant Tasmanian devil, kiwi or pudu as regional stand-ins. Deadwood hosts its own community.

**Disturbances and succession:** Windthrow, slope slide, flood, rarely fire. Gaps close through tree ferns, pioneer trees and shade species. Succession is fast in canopy closure, slow in species composition. A large windthrow is a landscape event visible for decades.

**Player experience:** High timber value and high biodiversity stand against expensive infrastructure, slow drying and landslide risk. The player chooses between careful removal of single stems and area-wide use; the latter destroys the habitat and raises erosion. Fog lowers sight and movement speed, but raises regeneration.

**Distinction:** 017 is the Pacific coastal rainforest with Sitka spruce, hemlock and redwood; 002 is the general temperate rainforest of the southern hemisphere and European ocean edges. 003 is the cooler cloud forest with a shorter crown and another species palette; 029 is the mild laurel forest with leathery leaves.

**Acceptance:** The type is reachable only at very high moisture and without hard frost; at least three layers and two epiphytes are visible; moss and fern react to moisture; windthrow creates a real gap; the species list differs measurably from 017.

#### 1.2.23.1.003 — Atlantic cloud forest

**Short profile:** A cool, coastal forest that draws its water balance mainly from fog, drizzle and high air humidity. The trees are lower and more gnarled than in the rainforest, the stems densely covered with moss and lichens.

**Site:** Cool coastal or island hills, temperature 0.38–0.55, moisture 0.62–0.82, low-salt wind shadows, height below cloud formation. Soils are acidic, peaty, shallow and often water-saturated. Salt spray and strong winds limit the growth height.

**Stand and structure:** Two layers, often with a "wind-sheared" crown line. Beech, oak, holly, rowan, hazel and pine; mosses, lichens, ferns and wood sorrel. Density 0.65–0.85; light at the ground changes with fog and cloud gaps. Epiphytes are more common than lianas.

**Species palette:** *Fagus sylvatica*, *Quercus petraea*, *Ilex aquifolium*, *Sorbus aucuparia*, *Corylus avellana*, *Pinus sylvestris*, *Erica cinerea*; mosses *Hylocomium*, *Thuidium*, *Sphagnum* in hollows; lichens *Usnea*, *Lobaria*.

**Yearly course:** Mild, moist, stormy; spring with fresh green and fog drops; summer rarely hot, with mushrooms and ferns; autumn with leaf fall and storms; winter with little frost, but windy and wet. Fog appears especially in the morning and after rain fronts.

**Soil and herb layer:** Shallow raw humus, peat, acidic brown earth, moss, fern, heather, wood sorrel, mushrooms. The soil is nutrient-poor and strongly dependent on air humidity. Dry spells hit surprisingly hard, because the species are not adapted to deep roots.

**Use:** Timber, firewood, charcoal, moss, lichens, mushrooms, honey, game, medicinal plants. Lichens are sensitive to air pollution and can serve as an early-warning system for smoke and industry. The low growth height makes felling cheap, but the yield small.

**Fauna:** Red deer, roe deer, wild boar, pine marten, fox, owl, raven, woodpecker, frog, snail, moss mite. The moist herb layer is a spawning and retreat space; drought reduces the amphibian population.

**Disturbances and succession:** Storm, salt spray, frost drought, pest infestation, rarely fire. Windthrow creates small to medium gaps; regeneration through beech, oak and holly is slow. Salt influences the tree line and the species composition.

**Player experience:** Fog delivers water, but lowers sight, morale and travel speed. The player can harvest moss and lichens as special goods, but must spare the sensitive stands. Wind protection and drainage are real building measures; wrong drainage destroys the site.

**Distinction:** 002 is wetter and structurally taller; 029 is warmer, milder and laurel-dominated; 016/017 are the fog-rich conifer coastal forests of North America. 003 is the cool Atlantic broadleaf/mixed forest with a salt and wind signature.

**Acceptance:** Fog measurably raises soil moisture; salt influences the species composition; lichens react to smoke; a storm creates a visible gap; the 390-px view shows fog, moss and crown line clearly.

#### 1.2.23.1.004 — Mediterranean sclerophyll forest

**Short profile:** An evergreen, leathery-leaved forest with a dry summer, mild winter and high fire adaptation. It is lower and more open than the temperate broadleaf forest, but not mere macchia: closed sclerophyll forests form real canopies and old, gnarled stems.

**Site:** Warm, summer-dry, winter-wet; temperature 0.60–0.78; moisture 0.28–0.52; near the coast or in warm basins; shallow, stony limestone or silicate soils, terra rossa, strongly eroded. Salt spray at the coast, drought stress in summer.

**Stand and structure:** Two layers. In the roof holm oak and cork oak, Aleppo and maritime pine, strawberry tree, olive; below mastic shrub, rockrose, broom, lavender. Density 0.45–0.72; the crowns are broad and often gnarled. Light at the ground is high; deadwood is dry and stays standing long.

**Species palette:** *Quercus ilex*, *Q. suber*, *Pinus halepensis*, *P. pinaster*, *Arbutus unedo*, *Olea europaea*, *Pistacia lentiscus*, *Cistus* spp., *Lavandula stoechas*, *Thymus* spp.

**Yearly course:** Winter with rain and a green herb layer; spring with bloom and insects; summer with heat, drought stress, resin flow and fire danger; autumn with rain, mushrooms and renewed bloom. Leaves stay mostly evergreen, cork oak and some shrubs shed leaves for a time.

**Soil and herb layer:** Shallow, stony, lime-rich or acidic, often affected by erosion. Herb layer: thyme, rosemary, lavender, rockrose, grasses, bulb plants. The soil stores little water; mulch and stone cover large areas.

**Use:** Cork, holm-oak mast, pine nuts, resin, olives, honey, herbs, charcoal, firewood, game. Cork is a renewable special good with a long harvest period; improper harvest damages the tree. Firewood is scarce and valuable.

**Fauna:** Wild boar, roe deer, rabbit, hare, fox, golden eagle, buzzard, lizard, cicada, mantis, bees. Reptiles and insects are species-rich; amphibians are largely absent.

**Disturbances and succession:** Fire, drought, erosion, grazing, cork harvest. Many species resprout after fire; pines open their cones. Repeated fires can turn the forest into macchia or grassland. Regeneration is fast in the first year, slow in canopy closure.

**Player experience:** The player manages a water-poor, fire-prone forest. Cork and pine nuts are valuable, but the harvest is seasonal and the stand sensitive. Fire breaks, grazing management and water points are central decisions. A fire can destroy more in one night than years of overuse.

**Distinction:** 018 is the eucalyptus forest with another fire adaptation and another species palette; 022 is the drier thorn forest without a closed sclerophyll crown; 005 is summer-green and wetter. 004 is the true Mediterranean sclerophyll forest.

**Acceptance:** The type is bound to warm, summer-dry coastal/basin sites; cork, mast and resin are seasonally available; fire spreads faster than in broadleaf forest; resprouting species appear after the fire; the panel clearly distinguishes 004 from 022.

#### 1.2.23.1.005 — Summer-green broadleaf mixed forest

**Short profile:** The classic temperate broadleaf forest with a full summer crown, nutrient-rich soil, rich mast and a marked change of seasons. It is the game's "normal case" against which the other types must be measured.

**Site:** Temperate, 0.45–0.64 temperature, 0.50–0.72 moisture, deep brown earth, mull, good water retention; lowland to lower slopes. No permanent frost, no long drought.

**Stand and structure:** Two to three layers. Oak, beech, ash, maple, lime, elm, hornbeam; hazel and elder in the understorey; spring bloomers before leaf flush. Density 0.70–0.88; canopy closed in summer, open in winter. Old trees, cavities and deadwood are present, but less extreme than in old-growth forest.

**Species palette:** *Quercus robur*, *Q. petraea*, *Fagus sylvatica*, *Fraxinus excelsior*, *Acer pseudoplatanus*, *Tilia cordata*, *Ulmus glabra*, *Carpinus betulus*, *Corylus avellana*, *Anemone nemorosa*, *Allium ursinum*.

**Yearly course:** Spring with bloom, fresh green and ground herbs; summer with a closed roof, mast set and insects; autumn with leaf colour, acorns, beechnuts and mushrooms; winter with a bare crown, deadwood and snow. The ground vegetation has a clear spring window.

**Soil and herb layer:** Brown earth, mull, earthworms, leaf litter, spring bloomers, fern, wood sorrel, sweet woodruff. The soil is fertile and regenerates faster than in conifer forests. Compaction by vehicles and cattle is a real risk.

**Use:** High-quality broadleaf timber, veneer, firewood, charcoal, mast for pigs, mushrooms, bee honey, herbs, game. The diversity allows many small operations; the forest is the economic standard case.

**Fauna:** Red deer, roe deer, wild boar, fox, badger, pine marten, squirrel, owl, woodpecker, songbirds, bat, beetle, butterfly. The mast influences wild boar and mouse populations in the following year.

**Disturbances and succession:** Windthrow, drought, browsing, timber harvest, rarely fire. Gaps close through ash, maple, birch and bramble; beech and oak need longer. Succession is forgiving, but not arbitrarily fast.
**Player experience:** The type is the most accessible and most versatile forest. The player can bet on timber, mast, honey or recreation and combine several strategies. The price is that it serves no extreme niche; specialising in other types can be more lucrative.

**Distinction:** 005 is the regional umbrella type for the summer-green mixed forest. 006 is the beech-dominated special case, 007 the oak-hornbeam-rich special case, 008 the floodplain forest. The existing formation `mixed` stays the small-scale expression; 005 delivers the regional backdrop and the standard expectation.

**Acceptance:** All four seasons are clearly distinguishable; mast and spring bloomers appear in the right windows; the resource palette covers at least timber, mast, honey and game; the recreation and biodiversity values lie above the conifer types; a save/load cycle stays identical.

#### 1.2.23.1.006 — Pure beech forest

**Short profile:** A shady forest dominated by the European beech, with smooth, pale stems and a closed summer roof. In winter it is strikingly open and recognisable by the silver-grey stems and the copper-coloured leaf litter.

**Site:** Temperate, cool-moist; temperature 0.40–0.58; moisture 0.50–0.72; nutrient-rich to moderately acidic brown earth, loess, clay or limestone weathering. Beech tolerates shade better than most competitors, but no permanent waterlogging.

**Stand and structure:** One dominant canopy layer, hardly any shrubbery below. Beech share 65–88 %, mixed with oak, ash, maple, elm and hornbeam. Density 0.82–0.95; the canopy is almost closed in summer. The stems are cylindrical, smooth and often branch-free up into the crown. Deadwood and cavities arise mainly in old stands.

**Species palette:** *Fagus sylvatica* 65–88 %, *Quercus petraea* 5–12 %, *Fraxinus excelsior* 3–8 %, *Acer pseudoplatanus* 2–6 %, *Carpinus betulus* 2–5 %. Ground: *Luzula luzuloides*, *Melica uniflora*, *Asperula odorata*, *Poa nemoralis*, *Mycelis muralis*; spring bloomers only in light phases.

**Yearly course:** Spring with translucent, fresh green; summer with a dark, closed roof; autumn with golden-brown colour and heavy leaf litter; winter with bare crowns and clearly visible stem structure. Mast years occur irregularly and shape game and pig keeping.

**Soil and herb layer:** Mull or moder, depending on the parent rock; shallow root plates, leaf litter, mushrooms, moss and few herbs. The litter decomposes well, but the soil can compact under traffic. Erosion is possible on shallow slopes.

**Use:** Beech timber for furniture, tools, parquet and railway sleepers; firewood and charcoal; beechnuts as mast; mushrooms; game. The heavy shade makes the forest unsuitable for pasture and crops, but very valuable for high-forest management.

**Fauna:** Roe deer, red deer, wild boar, squirrel, pine marten, fox, tawny owl, great spotted woodpecker, songbirds, beetles, butterflies. Mast years let wild boar and mouse populations rise; that must show in hunting and damage.

**Disturbances and succession:** Windthrow, drought, beech bark disease, browsing and timber harvest. In gaps ash, maple, birch and bramble establish; beech dominates again later. On exposed sites a storm can throw whole stands flat.

**Player experience:** The beech forest is a reliable timber supplier, but species-poor and dark. The player must decide whether to keep the closed crown for maximum timber yield or create light for biodiversity, mast and recreation through thinning. A pure beech monoculture is productive, but susceptible to storm and drought.

**Distinction:** 005 is the species-rich summer-green mixed forest; 007 is the oak-hornbeam-rich lowland forest; 006 is the beech-dominated regional expression. The existing formation `beechwood` stays the small-scale base, but gains regional metadata, mast years and beech bark disease.

**Acceptance:** Beech share and canopy closure are provable in the stand; mast years change game stock and pig keeping; thinning raises light and herb layer; a storm creates a real gap; the species count stays below 005, but the timber quality above it.

#### 1.2.23.1.007 — Oak-hornbeam forest

**Short profile:** A nutrient-rich lowland forest with broad oak crowns over a dense understorey of hornbeam, hazel and lime. It is the classic forest of coppice and coppice-with-standards management: oaks deliver large timber, hornbeam delivers firewood and tool handles.

**Site:** Temperate, summer-warm to cool; temperature 0.46–0.62; moisture 0.55–0.74; deep loam, clay and loess soils, periodically waterlogged, but not permanently flooded. Lowland and lower slopes, often near rivers.

**Stand and structure:** Two layers. Upper stand of old oaks, below hornbeam, lime, field maple, hazel and young oak. Density 0.65–0.82; in spring the ground blooms, in summer the crown closes. Hornbeam forms a dense, cut-tolerant understorey; without use an almost impenetrable shade arises.

**Species palette:** *Quercus robur* 30–48 %, *Carpinus betulus* 20–35 %, *Tilia cordata* 8–15 %, *Acer campestre* 5–10 %, *Corylus avellana* 5–12 %, *Quercus petraea* 3–8 %. Ground: *Anemone nemorosa*, *Ranunculus ficaria*, *Stellaria holostea*, *Pulmonaria officinalis*, *Primula elatior*.

**Yearly course:** Spring with striking ground bloom before leaf closure; summer with a dense roof and mast set; autumn with acorns, hazelnuts and leaf colour; winter with an open crown and visible coppice. Acorn mast and hazelnut yield vary strongly between years.

**Soil and herb layer:** Nutrient-rich mull, temporary waterlogging, earthworms, spring bloomers, grasses and herbs. Soil fertility is high; compaction and overgrazing are the main damage. Part of the year the soil is water-saturated, in summer it dries at the surface.

**Use:** Oak large timber, hornbeam working wood, firewood, charcoal, hazelnuts, acorn mast, game, mushrooms, spring bloomers as recreation value. Coppice and coppice-with-standards management creates a characteristic coppice-shoot structure.

**Fauna:** Roe deer, red deer, wild boar, hazel dormouse, edible dormouse, squirrel, fox, tawny owl, green woodpecker, middle spotted woodpecker, beetles, butterflies. Old oaks with cavities are key trees for bats and cavity nesters.

**Disturbances and succession:** Coppice management, grazing, storm, drought, oak defoliation and browsing. Without use hornbeam grows high and displaces oak; with regular coppicing oak stays competitive. Succession depends strongly on management.

**Player experience:** The player runs real forest management: oaks as long-term capital, hornbeam as fast-renewing working material. He can switch to coppice, coppice with standards or high forest; every decision changes light, species diversity and yields over decades. Pig keeping in a mast year is a lucrative coupling.

**Distinction:** 005 is the general broadleaf mixed forest; 006 is beech-dominated; 007 is the oak-hornbeam-rich lowland forest. The existing formation `coppice-with-standards` describes a management form, not the regional type; 007 can carry this management, but stays ecologically its own.

**Acceptance:** Oak and hornbeam are provable together; coppice shoots and acorns follow the management; without use hornbeam visibly gains the upper hand; spring bloomers appear before leaf closure; timber yields differ from 006.

#### 1.2.23.1.008 — Floodplain forest

**Short profile:** A dynamic forest along large rivers, shaped by periodic floods, fresh alluvium and a mosaic of willows, poplars, ashes, oaks and oxbow lakes. It is not a quiet forest, but a site renegotiated every year.

**Site:** Temperate to warm-temperate; temperature 0.44–0.66; moisture 0.70–0.92; river lowland, groundwater connection, periodic flooding; deep silt, sand and clay deposits. Flood duration is the decisive site factor.

**Stand and structure:** A mosaic of pioneer willows and poplars on young gravel banks, ashes, oaks and elms on higher terraces, oxbow lakes, reed beds and wet meadows. Density 0.55–0.80; the crown is irregular, often patchy. Lianas such as hop and traveller's joy connect the layers.

**Species palette:** *Salix alba*, *S. fragilis*, *Populus nigra*, *P. alba*, *Quercus robur*, *Fraxinus excelsior*, *Ulmus laevis*, *Alnus glutinosa*, *Humulus lupulus*, *Phalaris arundinacea*, *Iris pseudacorus*.

**Yearly course:** Winter with high water, ice drift and flooding; spring with the water retreating, fresh growth and spawning; summer with lush vegetation, high groundwater and insects; autumn with leaf fall, mushrooms and renewed wetness. Floods can occur all year, but are most likely in winter/spring.

**Soil and herb layer:** Fresh alluvium, silt, sand, clay, high groundwater, nutrient-rich. Herb layer: reed, sedges, nettle, meadowsweet, touch-me-not. The soil is young and constantly moving; erosion and sedimentation are normal processes.

**Use:** Soft and hard timber, willow withies, firewood, hay, fish, game, berries, medicinal plants. The floodplain is attractive for farming, but flood-prone. Willow cultures deliver fibres for baskets and wickerwork; the floodplain forest filters nutrients and stores floodwater.

**Fauna:** Beaver, otter, heron, kingfisher, dipper, frog, dragonfly, mosquito, fish, wild boar, roe deer. The flood creates spawning grounds and deadwood; drying out destroys them.

**Disturbances and succession:** Flood, ice drift, erosion, sedimentation, drought, timber harvest. Pioneers settle new gravel banks; hard-timber species follow on higher terraces. Succession is reset again and again; there is no static "climax stage" here.

**Player experience:** The floodplain forest is fertile, but risky. The player must place settlements and fields on higher terraces, plan dikes and drainage and respect the flood cycle. Willow withies and fish are valuable; a wrong dike line can change the whole valley.

**Distinction:** 009 is the permanently wet carr forest without regular flooding; 023 is the gallery forest in dry land; the existing formation `alluvial` is the small-scale base. 008 is the large river-floodplain umbrella type with flood and sediment dynamics.

**Acceptance:** Floods change soil moisture and reachable ground; pioneer species appear on young sediments; beaver and fish react to water levels; dikes and drainage change the type understandably; a save/load cycle keeps the floodplain structure.

#### 1.2.23.1.009 — Carr forest

**Short profile:** A permanently wet forest, often dominated by alders and willows, on peaty or gley-like soil. Water does not always stand openly above the surface, but the soil is saturated all year and shaped by black mud, tussocks and moss cushions.

**Site:** Temperate to cool; temperature 0.38–0.58; moisture above 0.84; climate `swamp` or groundwater-near hollows; gley, fen peat, peat, nutrient-rich to moderately acidic. No regular current, but a high, stable water level.

**Stand and structure:** Alder and willow dominate, birch and alder buckthorn join in; the crowns are loose to half-open. Density 0.55–0.75. The ground is a mosaic of tussocks, hollows, root plates and open water. Deadwood is water-saturated and lasts long.

**Species palette:** *Alnus glutinosa* 35–55 %, *Salix cinerea* 15–30 %, *Betula pubescens* 5–15 %, *Frangula alnus* 3–8 %, *Carex* spp., *Sphagnum* spp., *Iris pseudacorus*, *Menyanthes trifoliata*.

**Yearly course:** Spring with a high water level, alder catkins and first green; summer with a dense herb layer, mosquitoes and dragonflies; autumn with alder cones, leaf fall and mushrooms; winter with ice, open water holes and bare crowns. The water level fluctuates, but rarely falls deep.

**Soil and herb layer:** Gley, fen peat, peat, mud, oxygen shortage, high groundwater. Herb layer: sedges, reed, iris, moss, fern, wood sorrel. The soil is sensitive to trampling and unsuitable for heavy vehicles.

**Use:** Alder timber (water-resistant), willow withies, firewood, peat, reed, hay, game, fish, berries, medicinal plants. Alder binds nitrogen and improves the soil; drainage radically changes the site.

**Fauna:** Beaver, otter, fox, roe deer, wild boar, heron, snipe, frog, newt, dragonfly, mosquito, snail. The carr forest is an important spawning and resting place; drainage drives the amphibians away.

**Disturbances and succession:** Drainage, flooding, windthrow, peat extraction, firewood harvest. Without intervention the carr forest stays stable; after drainage it moves towards carr/wet forest, after rewetting back. Regeneration is slow, but robust.

**Player experience:** The player can use the carr forest for water-resistant alder timber and fuel, but must master drainage. Drainage creates land in the short term, but destroys the site and raises later flood risk. Rewetting is expensive, but worthwhile in the long term.

**Distinction:** 008 is the periodically flooded floodplain forest with current and sediment; 010 is the acidic, ombrotrophic bog forest; 009 is the nutrient-richer, permanently wet carr forest. The existing formation `swamp-carr` stays the base, but gains water-level and drainage states.

**Acceptance:** The water level is high all year; alder and willow dominate; drainage changes species and soil understandably; amphibians and beaver react to the water level; the map shows tussocks, hollows and open water.

#### 1.2.23.1.010 — Bog forest

**Short profile:** An acidic, nutrient-poor forest on deep peat, with stunted pines, birches and spruces, open bog hollows and a ground that stores water and carbon. It is not a wet conifer forest, but its own extremely slow habitat.

**Site:** Cool-temperate to boreal; temperature 0.28–0.50; moisture above 0.78; raised bog, fen edge, water-retaining top layers; acidic pH, very scarce nutrients, deep peat. No groundwater connection in the raised bog, but all-year saturation from rain.

**Stand and structure:** Open, low stand of pine, birch and spruce; between them open peat-moss surfaces, hollows and dwarf shrubs. Density 0.25–0.55; the trees are often crooked, short and slow-growing. Deadwood lasts very long through wetness and cold.

**Species palette:** *Pinus sylvestris* (bog form) 25–45 %, *Betula pubescens* 20–35 %, *Picea abies* 5–20 %, *Vaccinium uliginosum*, *V. oxycoccos*, *Sphagnum* spp., *Eriophorum vaginatum*, *Drosera rotundifolia*, *Andromeda polifolia*.

**Yearly course:** Spring with thawing peat, open water and first insects; summer with cotton grass, sundew and cranberries; autumn with peat-moss growth and berry harvest; winter with snow, ice and very slow decomposition. Growth is barely visible in any decade.

**Soil and herb layer:** Deep peat layers, anaerobic conditions, low pH, low nutrient availability. Herb layer: peat moss, cotton grass, sundew, marsh rosemary, cranberry, bog bilberry. The soil stores enormous amounts of water and reacts sensitively to drainage.

**Use:** Peat as fuel, pine and birch timber, cranberries, cloudberries, medicinal plants, game. Peat extraction is attractive, but practically irreversible; rewetting takes decades. The bog forest is also an important carbon store.

**Fauna:** Crane, snipe, curlew, willow ptarmigan (regional), adder, dragonfly, moor frog, moose, fox. The open hollows are spawning grounds; drainage destroys them quickly.

**Disturbances and succession:** Peat extraction, drainage, fire (including smouldering underground), windthrow, climate warming. Regeneration is extremely slow; an extracted site regenerates over centuries, not decades. Fire in peat is hard to extinguish and leaves deep scars.

**Player experience:** The player faces the classic resource trap: peat and timber are tempting, but the site exists only once. A sustainable strategy uses berry harvest, hunting and careful single-tree removal; a short-term strategy destroys the water balance and biodiversity. The game must make this decision visible and expensive.

**Distinction:** 009 is nutrient-richer and dominated by alder/willow; 010 is acidic, peat-forming and shaped by pine/birch. The existing formation `wet-conifer` describes wet conifer forest, not the ombrotrophic bog. 010 needs its own peat, water-level and regeneration values.

**Acceptance:** Peat and water level are real site values; peat extraction lowers the water level and changes the species; rewetting needs a defined, long time; a bog fire spreads differently from a crown fire; the map shows open hollows and low bog trees.

### 4.2 Nutrient-poor, montane and subalpine forests

#### 1.2.23.1.011 — Pine-birch forest

**Short profile:** An open, poor sand forest of pines and birches with heather, lichens and bare raw soil. It looks meagre at first, but is an important habitat for specialised birds, insects and lichens.

**Site:** Cool-temperate to southern-boreal; temperature 0.34–0.56; moisture 0.32–0.56; sandy, gravelly or podzolised soils, nutrient-poor, fast-draining. Often on outwash plains, dune edges, moraines and dry slopes.

**Stand and structure:** An open pine crown over birches, juniper and single oaks; below heather, blueberry, lichens and raw soil. Density 0.38–0.64; the stems are tall and branch-free, the crowns begin only far up. Deadwood is sun-exposed and dry; fallen stems rot slowly.

**Species palette:** *Pinus sylvestris* 40–62 %, *Betula pendula* 18–30 %, *B. pubescens* 5–12 %, *Juniperus communis* 3–8 %, *Quercus robur* 2–6 %, *Sorbus aucuparia* 2–4 %. Ground: *Calluna vulgaris*, *Vaccinium myrtillus*, *V. vitis-idaea*, *Cladonia* spp., *Pleurozium schreberi*, *Deschampsia flexuosa*.

**Yearly course:** Spring with birch green and the first insect flight; summer with dry, bright ground and berry harvest; autumn with birch and larch gold, mushrooms and seed; winter with an open structure, snow and clearly visible stems. The herb layer is not fully covered in winter.

**Soil and herb layer:** Podzol, sand, gravel, acidic, nutrient-poor, low water retention. Herb layer: heather, wavy hair-grass, lichens, blueberry, lingonberry, pine regrowth. The soil is sensitive to trampling, traffic and erosion.

**Use:** Pine timber, birch bark wood, firewood, charcoal, tar and pitch (historic), mushrooms, berries, game, honey, pasture for sheep and bees. Yields per hectare are low, but management is cheap and regeneration comparatively fast.

**Fauna:** Capercaillie, black grouse, nightjar, pine marten, squirrel, fox, adder, wood ant, bark beetle, butterflies. Open sand patches are important sunning and nesting places; full canopy closure drives them away.

**Disturbances and succession:** Fire, drought, nutrient input, clear-cutting, grazing. After fire birch and pine return quickly; without disturbance the crown closes and the heath disappears. Succession is fast, but species-poor; light is the decisive resource.

**Player experience:** The player gets a cheap, robust forest that delivers little per area. He can use it as a firewood reserve, for bee pasture or as a hunting ground. Too much afforestation or nutrient input destroys the open heath and with it the specialised species; that is a visible trade-off.

**Distinction:** 001 is the boreal taiga with a closed spruce crown and permafrost proximity; 012 is the moist spruce-fir forest; 013 is larch-dominated. 011 is the open pine-birch sand forest of the temperate and southern-boreal zone. The existing formations `pine-heath` and `birchwood` stay the small-scale expressions.

**Acceptance:** Pine and birch dominate together; heather and lichens are visible with an open crown; fire leads to birch succession; clear-cutting and nutrient input change the herb layer; capercaillie and nightjar react to openness.

#### 1.2.23.1.012 — Spruce-fir forest

**Short profile:** A dark, moist conifer forest of the cool mid-mountains, in which spruce and fir form the crown and moss, ferns and needle litter cover the ground. It is the productive but disturbance-prone conifer region of the moist mountain areas.

**Site:** Cool, rainfall-rich; temperature 0.32–0.52; moisture 0.58–0.80; height about 0.42–0.76; deep, acidic brown earth, podzol, blocky loam. Waterlogging is possible, but not a permanent bog.

**Stand and structure:** Two to three layers. Spruce and fir form the main crown, beech and sycamore are mixed in; rowan and young spruce stand in gaps. Density 0.78–0.92; the crowns are dense, the stems long and straight. Deadwood and decayed wood are plentiful, but often reduced by forestry.

**Species palette:** *Picea abies* 35–55 %, *Abies alba* 20–40 %, *Fagus sylvatica* 5–15 %, *Acer pseudoplatanus* 3–8 %, *Sorbus aucuparia* 2–5 %. Ground: *Oxalis acetosella*, *Vaccinium myrtillus*, *Dryopteris* spp., *Rhytidiadelphus*, *Bazzania*, *Amanita* and *Boletus*.

**Yearly course:** Evergreen all year, but with fresh shoots and birdsong in spring; summer with deep shade and mushrooms; autumn with cones, leaf fall of the mixture and first snow; winter with snow load, storm and limited forestry work. Firs show striking cones in the crown.

**Soil and herb layer:** Acidic, deep, humus-rich, good water retention; needle litter, moss, ferns, wood sorrel, bilberry. The roots are shallow to heart-shaped; windthrow is a central risk. The soil can compact and waterlog under heavy traffic.

**Use:** Construction timber, furniture wood, resonance wood, masts, firewood, resin, mushrooms, game. Spruce and fir timber are valuable, but the monoculture is susceptible. Selection and shelterwood management keep the structure better than clear-cutting.

**Fauna:** Roe deer, red deer, pine marten, fox, tawny owl, Tengmalm's owl, great spotted woodpecker, crossbill, capercaillie, bark beetle, ant. The bark beetle profits from drought and spruce monoculture; its mass outbreak is a real event.

**Disturbances and succession:** Windthrow, bark beetle, snow break, drought, acid deposition. After a windthrow a spruce-bark-beetle cascade follows; without intervention a mosaic of deadwood, young growth and remnant stands arises. Succession is slow and strongly dependent on the starting stand.

**Player experience:** The player can achieve high timber yields, but must reckon with windthrow and bark beetle. Clear-cuts are cheap, but raise the risk; selection management is more laborious, more stable and more species-rich. The decision between maximum short-term yield and long-term stability is the core of this type.

**Distinction:** 001 is the boreal taiga with long snow cover, permafrost proximity and other species; 013 is larch-dominated and light; 014 is the species-rich mountain mixed forest with beech and maple. 012 is the moist, dark spruce-fir forest of the mid-mountains. The existing formations `sprucewood` and `firwood` stay the small-scale base.

**Acceptance:** Spruce and fir are provable together; bark beetle spreads after drought and windthrow; selection management keeps more structure than clear-cutting; snow break creates visible damage; timber yields lie above 011, stability below 014.

#### 1.2.23.1.013 — Larch forest

**Short profile:** An airy, light-flooded conifer forest of larches that turn golden yellow in autumn and lose their needles in winter. It is the only large conifer forest that shows the change of seasons as clearly as a broadleaf forest.

**Site:** Continental-cool to montane; temperature 0.28–0.50; moisture 0.38–0.62; height 0.45–0.82; well-drained brown earths, podzols, scree and moraine soils. Larches need light and tolerate no strong shading.

**Stand and structure:** An open canopy layer of larch, mixed with stone pine, spruce, pine and birch; below juniper, rowan and young growth. Density 0.42–0.66; the crowns are narrow and let much light through. The ground is covered by needle litter, lichens, grasses and low shrubs.

**Species palette:** *Larix decidua* 45–65 %, *L. sibirica* 10–20 % (regional), *Pinus cembra* 5–15 %, *Picea abies* 5–15 %, *Pinus sylvestris* 3–10 %, *Betula pendula* 3–8 %. Ground: *Vaccinium*, *Calluna*, *Cladonia*, *Deschampsia flexuosa*, *Gentiana* at higher sites.

**Yearly course:** Spring with delicate, bright green; summer with a dense but light needle dress; autumn with spectacular gold and beginning needle fall; winter with bare branches, snow and a very clear crown structure. Needle fall is a central recognition feature.

**Soil and herb layer:** Well drained, often stony, acidic to neutral; needle litter, lichens, grasses, heather, young growth. Erosion is possible on steep slopes; larch is deep-rooted and relatively storm-proof.

**Use:** Durable construction and furniture wood, veneer, masts, firewood, resin, turpentine, mushrooms, game. Larch wood is weather-resistant and especially suited to outdoor building, bridges and shingles. The slow youth makes the rotation long.

**Fauna:** Red deer, roe deer, capercaillie, black grouse, crossbill, squirrel, pine marten, fox, bark beetle, butterflies. The open structure favours ground nesters and insects; dense young stands are species-poor instead.

**Disturbances and succession:** Fire, avalanche, windthrow, larch canker, game browsing. Larches need light; without disturbance or thinning they are displaced by spruce and fir. After fire larch and pine often return as pioneers.

**Player experience:** The player receives a valuable, weather-resistant timber, but must wait long and control competition from shade species. Autumn is the visually strongest season; too early or too late a harvest changes the yield. The type rewards patience and targeted thinning.

**Distinction:** 001 contains larch only as a mixture of the boreal taiga; 012 is moist and dark; 015 is the subalpine krummholz stage. 013 is the larch-dominated, light continental/montane forest. The existing formation `larchwood` stays the base, but gains needle fall, timber quality and light demand.

**Acceptance:** Larches visibly shed needles in autumn; the crown is bare in winter; light transmission is higher than in 012; larch timber has its own durability value; without thinning shade species gain the upper hand.

#### 1.2.23.1.014 — Mountain mixed forest

**Short profile:** A species-rich, multi-layered forest of the middle mountain stage, in which beech, fir, spruce, sycamore and wych elm change with height and exposure. It is the stable, diverse counterpole to the dark spruce-fir forest.

**Site:** Montane, 0.48–0.84 height; temperature 0.34–0.56; moisture 0.55–0.80; steep to moderate slopes, changing exposure, deep to shallow brown earths, ranker, block scree. Avalanches, slides and windthrow are real site factors.

**Stand and structure:** Three layers: beech and fir in the main roof, spruce and sycamore in groups, wych elm and rowan in gaps; below hazel, young growth, ferns and moss. Density 0.72–0.88; the crowns are irregular and built in groups. Deadwood, block cover and root stocks shape the ground.

**Species palette:** *Fagus sylvatica* 20–35 %, *Abies alba* 15–28 %, *Picea abies* 15–28 %, *Acer pseudoplatanus* 8–15 %, *Ulmus glabra* 3–8 %, *Sorbus aucuparia* 3–6 %. Ground: *Dryopteris filix-mas*, *Athyrium filix-femina*, *Oxalis*, *Mercurialis perennis*, *Prenanthes purpurea*.

**Yearly course:** Spring with a height gradient: leaf flush below, snow above; summer with cool, moist air and a lush herb layer; autumn with beech and maple colours, mushrooms and first snowfall; winter with snow, avalanche danger and limited extraction. The height zoning is visible in the terrain.

**Soil and herb layer:** Brown earth, ranker, humus, block scree, varying depth; ferns, moss, wood sorrel, dog's mercury, tall herbs. The roots stabilise slopes; clear-cutting raises erosion and slide risk.

**Use:** Mixed timber, veneer, construction wood, firewood, protection function, mushrooms, game, pasture on open sites. The mountain mixed forest is an important water and soil protection; its protection function can be economically worth more than the timber yield.

**Fauna:** Red deer, roe deer, chamois, lynx, fox, pine marten, goshawk, pygmy owl, black woodpecker, alpine salamander, beetles. The variety of heights creates retreats; avalanches and snow structure the populations.

**Disturbances and succession:** Avalanche, slide, windthrow, bark beetle, snow break, drought. After an avalanche pioneers and tall herbs establish; after windthrow a mosaic of bramble, maple and young spruce follows. Succession is slow and site-dependent.

**Player experience:** The player manages a versatile but hard-to-reach forest. Steep slopes, snow and avalanches raise extraction costs; clear-cutting is not only economically risky, but can endanger settlements and waterways. Protection, use and recreation must be balanced.

**Distinction:** 012 is the moist, dark spruce-fir forest; 015 is the subalpine krummholz stage; 014 is the species-rich mountain mixed forest with beech, maple and elm. The existing formation `mixed-montane` stays the small-scale base, but gains avalanche, erosion and protection-function values.
**Acceptance:** At least four tree species form the stand; height zoning changes the species composition; clear-cutting raises erosion and slide risk; avalanches create their own succession; the protection function is visible in the panel and economically valued.

#### 1.2.23.1.015 — Subalpine forest

**Short profile:** The upper forest stage near the tree line: low, wind-shaped trees, krummholz, open rock surfaces and a short growing season. Here the closed forest ends, and every use is a crossing of a boundary.

**Site:** High-montane to subalpine, 0.78–0.94 height; temperature 0.20–0.40; moisture 0.45–0.72; shallow ranker, podzols, scree, rock, periglacial soils. Strong wind, snow, frost and short summers limit growth.

**Stand and structure:** Open stand of stone pine, larch, spruce, sycamore and rowan; between them green alder, willow, juniper and krummholz. Density 0.22–0.48; the trees are often multi-stemmed, bent and snow-covered. Open rock and turf surfaces alternate with tree groups.

**Species palette:** *Pinus cembra* 20–40 %, *Larix decidua* 20–35 %, *Picea abies* 10–25 %, *Sorbus aucuparia* 5–10 %, *Alnus viridis* 5–15 %, *Salix* spp., *Juniperus communis*. Ground: *Vaccinium*, *Empetrum*, *Loiseleuria*, *Cladonia*, *Nardus stricta*.

**Yearly course:** Long winter with snow and avalanches; short spring with snowmelt and rapid growth; summer with mountain flowers, berries and insects; autumn with early frost, larch gold and snow. The growing season lasts only a few months.

**Soil and herb layer:** Shallow, stony, acidic, nutrient-poor, strongly shaped by wind and frost. Herb layer: dwarf shrubs, mat grass, lichens, mosses, mountain flowers. The soil is sensitive to trampling and erosion; a closed plant cover is often missing.

**Use:** Protection from avalanches, slides and erosion; firewood to a limited extent; pasture; berries; mushrooms; game; stone-pine nuts. The timber yield is low, the protection effect high. Clearing can direct avalanches into settlements below.

**Fauna:** Chamois, ibex, marmot, snow hare, fox, golden eagle, black grouse, capercaillie, chough, adder, butterflies. The open surfaces are pasture and sunning places; snow and avalanches structure the habitats.

**Disturbances and succession:** Avalanche, snow pressure, wind, frost, slide, grazing. Regeneration is extremely slow; a destroyed subalpine forest needs centuries. The tree line shifts with the climate, but not abruptly.

**Player experience:** The player may harvest only in a limited way here. The most important decision is whether to keep the protection effect or gain timber in the short term. Clearing can trigger avalanches and floods that cause damage far below the forest. The type makes the ecological debt visible.

**Distinction:** 014 is the closed mountain mixed forest below; 015 is the open, wind-shaped tree line. The existing formation `subalpine-scrub` stays the base, but gains avalanche, tree-line and protection-function values. 001 is the boreal taiga, not the alpine height stage.

**Acceptance:** The stand is open and wind-shaped; avalanches and snow pressure change the structure; clearing raises avalanche danger; the tree line reacts to climate, but slowly; stone-pine nuts and pasture are seasonally available.

### 4.3 Oceanic giant forests and fire-shaped dry forests

#### 1.2.23.1.016 — Coastal redwood forest

**Short profile:** A coastal forest with monumental, red-brown redwoods that rise out of the fog and are often hundreds of years old. The forest lives on summer fog, deep alluvial soils and an exceptionally high biomass.

**Site:** Coastal fog zone, temperature 0.44–0.60, moisture 0.72–0.92, height 0.20–0.58; sheltered valleys, alluvial flats and lower slopes; deep, acidic, humus-rich soils. Summer fog and winter rain are the decisive water sources.

**Stand and structure:** One or two towering canopy layers of redwood, Douglas fir and hemlock; below laurel, tanoak, maple and a dense shrub layer of rhododendron, blueberry and hazel. Density 0.78–0.94; the stems are very thick, red-brown and often hollow-burned. The ground is covered by ferns, wood sorrel and decayed wood.

**Species palette:** *Sequoia sempervirens* 35–60 %, *Pseudotsuga menziesii* 10–25 %, *Tsuga heterophylla* 8–18 %, *Lithocarpus densiflorus* 5–12 %, *Umbellularia californica* 3–8 %, *Polystichum munitum*, *Oxalis oregana*, *Rhododendron macrophyllum*.

**Yearly course:** Winter with heavy rain, floods and storms; spring with fresh fern growth and birdsong; summer with cool fog, dry topsoil and hardly any rain; autumn with mushrooms, leaf fall of the mixture and first rain. The fog keeps the forest alive even in the driest month.

**Soil and herb layer:** Deep alluvial and slope soils, acidic, humus-rich, high organic matter; ferns, wood sorrel, moss, mushrooms. The roots reach deep water reserves; fog water is taken up through leaves and branches. Erosion is a large risk after clearing and on steep ground.

**Use:** Weather-resistant redwood timber, Douglas fir timber, firewood, fern fronds, mushrooms, berries, game. The trees grow fast for their size, but the rotation is long. A felled old tree is centuries-old capital that cannot be replaced quickly.

**Fauna:** Roosevelt elk, black-tailed deer, puma, pine marten, spotted owl, marbled murrelet, bald eagle, salamander, banana slug, beetles. The hollow old stems are nesting and retreat spaces; clearing destroys them irreplaceably.

**Disturbances and succession:** Fire of low to medium intensity, windthrow, flood, slope slide, timber harvest. Redwoods are fire-resistant and can live on after injuries; after a fire cavities and open crowns arise. Succession is slow, but the stand can outlast centuries.

**Player experience:** The player manages one of the most valuable and slowest forests in the game. He can remove single trees without destroying the stand, or clear areas and gain wealth in the short term. Fog delivers water, but lowers sight and does not dry the timber. The forest is a natural wonder that cannot be replaced quickly.

**Distinction:** 002 is the general temperate rainforest without the monumental redwood dominance; 017 is the Pacific rainforest with Sitka spruce and hemlock, but without the red giant stems. 016 is bound to the coastal fog zone and deep alluvial soils.

**Acceptance:** Redwoods are visible as their own, very large species; fog raises water availability; fire leaves cavities but does not automatically kill old trees; clearing destroys the stand for centuries; timber quality is high, regeneration slow.

#### 1.2.23.1.017 — Pacific rainforest

**Short profile:** A very wet, evergreen coastal forest of Sitka spruce, hemlock and giant cedar with a lush moss and fern layer. It is the epitome of the temperate rainforest of North America and an important spawning and migration corridor for salmon.

**Site:** Hypermaritime, cool summers, mild winters; temperature 0.38–0.56; moisture above 0.80; coastal strips, river valleys, islands; deep, organic, acidic soils, high rainfall, frequent fog.

**Stand and structure:** Three layers: Sitka spruce and hemlock in the roof, giant cedar and maple in groups, below sword fern, salal, devil's club and moss. Density 0.80–0.95; the stems are moss-covered, the crowns close almost completely. Deadwood and fallen trees are central structural elements.

**Species palette:** *Picea sitchensis* 30–45 %, *Tsuga heterophylla* 25–40 %, *Thuja plicata* 8–18 %, *Acer macrophyllum* 5–12 %, *Alnus rubra* 3–8 %, *Polystichum munitum*, *Gaultheria shallon*, *Oplopanax horridus*, *Hylocomium splendens*.

**Yearly course:** Winter with heavy rain, floods and storm; spring with lush fern and moss growth; summer with mild temperatures, fog and short dry spells; autumn with mushrooms, leaf fall of the mixture and beginning rain. There is no real vegetation rest.

**Soil and herb layer:** Deep organic soils, acidic, nutrient-rich through marine nutrients and leaf litter, very moist; ferns, mosses, salal, devil's club, mushrooms. The soils store much water; after clearing rain can run off unchecked and tear open streams.

**Use:** Sitka spruce timber, hemlock, cedar (very weather-resistant), maple, firewood, mushrooms, berries, game, salmon. Cedar is especially valuable for boats, shingles and outdoor building; salmon is a seasonal but central food and economic factor.

**Fauna:** Black bear, Roosevelt elk, black-tailed deer, puma, fisher, spotted owl, bald eagle, salmon, salamander, dragonfly. The salmon run brings marine nutrients into the forest and must be simulated as a real seasonal event.

**Disturbances and succession:** Windthrow, flood, slope slide, rarely fire, timber harvest. Windthrow creates large gaps that are settled by maple, salal and young spruce; deadwood in the stream stabilises the banks and creates spawning grounds. Succession is fast in canopy closure, slow in species composition.

**Player experience:** The player receives very high biomass and valuable timber, but must respect rain, slide risk and dependence on salmon. Clearing at the stream destroys spawning grounds and with them an important food source. The forest rewards careful management and long-term planning.

**Distinction:** 002 is the general temperate rainforest of the southern hemisphere and European ocean edges; 016 is the redwood forest with red giant stems and deeper alluvial soils. 017 is the Pacific conifer rainforest with Sitka spruce, hemlock, cedar and salmon.

**Acceptance:** Sitka spruce and hemlock dominate; moss and ferns are visible all year; salmon migrates seasonally and influences bear, eagle and nutrients; clearing at the stream reduces spawning grounds; windthrow creates a real gap.

#### 1.2.23.1.018 — Eucalyptus forest

**Short profile:** A warm, summer-dry forest with tall, open eucalyptus trees, hard leaves and a fire-adapted flora. After a fire much of it resprouts from the stem, while other species return only from seed.

**Site:** Warm-temperate to subtropical; temperature 0.56–0.78; moisture 0.30–0.56; coastal and hill country, lateritic or sandy, nutrient-poor soils; summer-dry, winter-wet, frost-poor.

**Stand and structure:** A tall, open canopy layer of eucalyptus, below acacias, banksias, grass trees and a grassy to shrubby ground layer. Density 0.35–0.68; the stems are often smooth, pale and tall, the crowns narrow and light. Deadwood and tree cavities are important habitats.

**Species palette:** *Eucalyptus regnans* 25–40 %, *E. globulus* 15–25 %, *E. marginata* 10–20 %, *Corymbia* spp. 5–12 %, *Acacia* spp. 5–10 %, *Banksia* spp. 3–8 %, *Xanthorrhoea* spp. Ground: *Themeda*, *Poa*, *Pteridium*, *Daviesia*, *Hakea*.

**Yearly course:** Winter with rain and growth; spring with bloom and insects; summer with heat, drought, resin and fire danger; autumn with seed ripening and first rain. Many eucalypts bloom irregularly; some lose part of their leaves in summer.

**Soil and herb layer:** Nutrient-poor, acidic, often lateritic, sandy or stony; grass, bracken, banksias, acacias, grass trees. The soil can become water-repellent after fire; erosion is strong on cleared ground.

**Use:** Hardwood, furniture wood, posts, firewood, charcoal, eucalyptus oil, tannin, honey, game. Eucalyptus grows fast and can serve as a plantation, but monocultures are susceptible and species-poor. Oil and honey are attractive special goods.

**Fauna:** Koala, kangaroo, wombat, possum, cockatoo, kookaburra, lyrebird, termite, ant, skink. Koalas need certain eucalyptus species; a monoculture with the wrong species is no koala habitat.

**Disturbances and succession:** Crown fire, drought, storm, timber harvest, Phytophthora. Many eucalypts resprout from the stem after fire (epicormic); other species die and germinate from seed. Succession is fast, but the species composition can change permanently.

**Player experience:** The player can produce valuable timber and oil quickly, but lives with a high fire risk. Fire breaks, fire strips and the choice between fire resistance and timber yield are central decisions. Koala and bird habitats make a pure plantation strategy expensive in the long term.

**Distinction:** 004 is the Mediterranean sclerophyll forest with another species palette and another fire adaptation; 022 is the drier thorn forest; 020 is the tropical miombo woodland. 018 is the Australasian eucalyptus forest with tall, open stems and epicormic resprouting.

**Acceptance:** Eucalyptus dominates and is visible as its own species; fire triggers epicormic resprouting and seed germination; koalas depend on certain species; eucalyptus oil and honey are seasonally available; a monoculture reduces species diversity.

#### 1.2.23.1.019 — Acacia woodland

**Short profile:** A semi-dry, warm woodland with umbrella-shaped acacias over a grass and herb layer. It is not a closed forest, but an open transition between savanna and dry forest, shaped by rainy season, fire and grazing.

**Site:** Semi-dry to dry, warm; temperature 0.64–0.86; moisture 0.24–0.46; savanna and steppe edges, sandy to clayey soils, low but seasonal rainfall. Frost is absent or rare.

**Stand and structure:** Umbrella acacias and thorn trees stand singly or in groups over grass, herbs and low shrubs. Density 0.18–0.40; the crowns are flat and wide, the stems often twisted. The ground stays open and sunny between the trees.

**Species palette:** *Vachellia tortilis* 25–40 %, *V. nilotica* 10–20 %, *Senegalia* spp. 10–20 %, *Balanites aegyptiaca* 5–12 %, *Commiphora* spp. 5–12 %, *Adansonia digitata* 0–5 % (transition to 021). Grasses: *Themeda*, *Digitaria*, *Eragrostis*; herbs: *Acacia* pod plants, *Ocimum*.

**Yearly course:** Dry season with leaf drop, thorns, dust and water shortage; rainy season with rapid green, bloom, insects and pasture; then seed and pods; cool dry season with harvest and fire. The crowns often look bare during the dry season.

**Soil and herb layer:** Sandy to clayey, nutrient-poor, often salinised or crusted; grass, herbs, thorn shrubs, termite mounds. The soil is strongly shaped by grazing, fire and water erosion.

**Use:** Gum arabic, pods as cattle feed, firewood, charcoal, construction wood, honey, medicine, game, pasture. Gum arabic is a high-quality special good; the pods are an important fodder reserve in the dry season.

**Fauna:** Giraffe, elephant, impala, gazelle, kudu, lion, cheetah, hyena, vulture, guineafowl, termite, weaver bird. The trees are food, shade and nesting places; elephants can change stands strongly.

**Disturbances and succession:** Fire, grazing, drought, elephant damage, timber harvest. Fire kills young trees and favours grass; intensive grazing prevents regeneration; without disturbance bush encroachment can occur. Succession is slow and strongly dependent on rainfall.

**Player experience:** The player balances cattle, game, firewood and gum yield. Too many animals destroy regeneration; too little fire lets shrubs take over. Gum arabic and honey reward careful use, while charcoal brings quick money but thins the stand.

**Distinction:** 020 is the wetter miombo woodland with an open but more closed crown; 021 is the baobab-dominated woodland; 022 is the drier, low thorn forest. 019 is the acacia-dominated, semi-dry woodland with a grass matrix.

**Acceptance:** Acacias form the canopy layer; grass stays visible between the trees; gum, pods and honey are seasonally available; fire and grazing change regeneration; elephants can open the stand.

#### 1.2.23.1.020 — Miombo woodland

**Short profile:** A tropical, deciduous woodland with an open crown of Brachystegia and Julbernardia over a tall grass and herb layer. It is the widespread "dry forest" of southern Africa and lives on the change between rainy and dry season.

**Site:** Tropical-seasonal; temperature 0.62–0.84; moisture 0.38–0.60; 700–1,200 mm annual rainfall with a marked dry season; sandy, strongly leached, nutrient-poor soils; no permanent waterlogging.

**Stand and structure:** An open to half-open canopy layer of miombo trees, below shrubbery, young trees and a tall grass layer. Density 0.35–0.62; the crowns are round to umbrella-shaped, the stems often crooked and gnarled. In summer the forest is green, in the dry season largely bare.

**Species palette:** *Brachystegia spiciformis* 25–40 %, *B. boehmii* 10–20 %, *Julbernardia globiflora* 15–25 %, *Isoberlinia angolensis* 5–12 %, *Pterocarpus angolensis* 3–8 %, *Uapaca kirkiana* 3–8 %. Grasses: *Hyparrhenia*, *Andropogon*; herbs: *Cryptosepalum*.

**Yearly course:** Dry season with leaf drop, fire, dust and timber harvest; early rain with rapid leaf flush and bloom; rainy season with dense green, mushrooms and insects; post-rain season with fruit and seed. Leaf flush often happens before the first rain.

**Soil and herb layer:** Deep, sandy, acidic, nutrient-poor soils; tall grass and herb layer, mushrooms, termites. The soil is poor but deeply rooted; fire and grazing influence the nutrient cycles.

**Use:** Firewood and charcoal (the most important local use), construction wood, bee honey, wild fruit, mushrooms, medicine, game, pasture. Miombo honey and Uapaca fruit are regional special goods; charcoal is lucrative, but destroys regeneration.

**Fauna:** Elephant, sable antelope, roan antelope, wild dog, lion, leopard, miombo specialist birds, termite, bee, beetles. The open structure and the grass layer carry a different animal community from the closed rainforest.

**Disturbances and succession:** Fire, elephant damage, charcoal production, drought, farming. Many miombo trees resprout after fire; intensive charcoal production and repeated fires prevent regeneration. Succession is slow because the trees grow slowly.

**Player experience:** The player faces the choice between charcoal as quick money and the long-term preservation of the miombo. Honey, fruit and game reward careful use; fire management is decisive. The type makes visible how a seemingly inexhaustible resource can disappear within a few decades.

**Distinction:** 019 is the acacia-dominated, drier woodland with umbrella crowns; 021 is baobab-dominated; 030 is the Asian monsoon forest with teak and sal. 020 is the African miombo woodland with Brachystegia/Julbernardia and a marked dry season.

**Acceptance:** Brachystegia and Julbernardia dominate; the forest is deciduous in the dry season; charcoal reduces regeneration; honey and fruit are seasonally available; fire and elephants change the structure.

### 4.4 Dry and seasonal tropical forests

#### 1.2.23.1.021 — Baobab woodland

**Short profile:** A hot, dry woodland with barrel-shaped baobabs that store water and stay bare in the dry season. Between the old giants stand acacias, tamarinds and a sparse grass and herb layer.

**Site:** Hot and strongly seasonal; temperature 0.68–0.90; moisture 0.18–0.40; savanna and dry-forest zone, sandy to clayey soils, low and irregular rainfall. Frost is excluded; drought is the normal case, not the exception.

**Stand and structure:** Baobabs as single emergents or in loose groups, between them acacias, tamarind, Balanites and Commiphora. Density 0.12–0.32; the crowns are green in summer, bare in the dry season. The baobab stores water in the trunk and can become centuries old.

**Species palette:** *Adansonia digitata* 25–45 %, *Tamarindus indica* 10–20 %, *Vachellia* spp. 15–25 %, *Balanites aegyptiaca* 5–12 %, *Commiphora* spp. 5–10 %. Grasses: *Digitaria*, *Eragrostis*, *Panicum*; herbs: *Adenium*, *Sansevieria*.

**Yearly course:** Dry season with bare crowns, heat, dust and water shortage; before the rain bloom and fruit ripening; rainy season with rapid leaf flush, grass and insects; then fruit, seed and renewed drought. The baobab often blooms at night and is pollinated by bats.

**Soil and herb layer:** Sandy to clayey, nutrient-poor, often strongly salinised or crusted; sparse grass and herb layer, succulents, thorn shrubs. The soil dries out deeply; only deep-rooted species survive.

**Use:** Baobab fruit (vitamin C), leaves, bark, fibres, seed, honey, medicine, firewood, cattle feed. The wood is soft and of little value; the fruit and the fibre are the real goods. A felled baobab is a centuries-old loss.

**Fauna:** Elephant, giraffe, impala, baboon, bat, bee, weaver bird, gecko, snake. Elephants can ring-bark baobabs and kill them; bats pollinate the flowers.

**Disturbances and succession:** Drought, fire, elephant damage, farming, timber harvest. Baobabs grow extremely slowly; their regeneration is hardly observable. Fire kills young trees, old baobabs often survive. Succession is slower than in any other type.

**Player experience:** The player receives a long-lived, fruitful tree that cannot be replaced quickly. Fruit, fibres and honey are seasonal and valuable; felling for firewood is almost always a bad decision. The type rewards long-term thinking and punishes short-term exploitation.

**Distinction:** 019 is acacia-dominated and less dry; 020 is the wetter miombo woodland; 022 is the low thorn forest. 021 is the baobab-dominated, hot woodland with seasonal leaf drop and water storage.

**Acceptance:** Baobabs are visible as their own, very long-lived species; fruit and leaves follow the rainy season; felling reduces the stand permanently; elephants can damage baobabs; regeneration is clearly slower than in 019.

#### 1.2.23.1.022 — Thornscrub

**Short profile:** A dry, low and often impenetrable thorn forest of acacias, Commiphora and succulents. It is the driest forest formation in the game and closer to the desert than to the savanna.

**Site:** Arid to semi-arid; temperature 0.72–0.92; moisture 0.10–0.30; desert edge, rocky slopes, sandy plains, salty soils. Rainfall is irregular and often extremely low.

**Stand and structure:** Low, thorny trees and shrubs of 1–5 m, often woven into impenetrable thickets; between them succulents, grasses and bare soil. Density 0.28–0.55; the crowns are flat, the thorns long and numerous. After rain a short-lived herb layer appears.

**Species palette:** *Vachellia* spp. 20–35 %, *Commiphora* spp. 15–28 %, *Boscia* spp. 8–15 %, *Euphorbia* spp. 3–8 %, *Aloe* spp., *Sansevieria*, *Balanites*. Grasses: *Aristida*, *Eragrostis*, *Cenchrus*.

**Yearly course:** Long dry season with dormancy, thorns and dust; short rainy season with rapid green, bloom and insects; then fruit and seed; cool dry season with cold nights. Most plants are succulent or deep-rooted.

**Soil and herb layer:** Rocky, sandy, salty, shallow, nutrient-poor; succulents, thorn shrubs, sparse grasses. The soil is strongly erosion-prone, especially after grazing and timber harvest.

**Use:** Firewood, charcoal, gum, resin, medicine, cattle feed, fibres, game. Yields are low; the forest is above all a survival resource. Thorns make movement hard and felling dangerous.

**Fauna:** Dik-dik, kudu, ibex, hyena, leopard, jackal, hornbill, weaver bird, snake, scorpion, termite. The thorns protect nests and young; succulents store water.

**Disturbances and succession:** Drought, overgrazing, timber harvest, fire (rare), erosion. Intensive grazing can turn the thorn forest into desert; after rain and protection it recovers slowly. Succession takes decades.

**Player experience:** The player fights for fuel and pasture. Thornscrub is an important border and defence landscape, but economically poor. Too much cattle or timber harvest leads to steppe formation; the type makes the fragility of dry ecosystems visible.

**Distinction:** 019 is the semi-dry acacia woodland with more grass and larger trees; 021 is baobab-dominated; 004 is the Mediterranean sclerophyll forest with winter rain. 022 is the driest, lowest and thorniest forest type.

**Acceptance:** The stand stays low and thorny; after rain a short-lived herb layer appears; overgrazing and timber harvest raise erosion; thorns hinder movement; the species differ clearly from 019.

#### 1.2.23.1.023 — Gallery forest

**Short profile:** A narrow, green forest corridor along a river in an otherwise dry landscape. It forms its own moist world with tall trees, lianas and a dense herb layer that stands out sharply from the surrounding dryness.

**Site:** Dry land with a permanent or seasonal river; temperature 0.58–0.86; local moisture 0.50–0.82; alluvial bank soils, groundwater connection, periodic flooding. The surroundings can be semi-desert.

**Stand and structure:** A narrow strip, often only a few trees wide, with a closed crown, tall poplars, tamarisks, willows, acacias and figs; below reed, lianas and tall herbs. Density 0.65–0.88; the crowns touch and form a dark corridor.

**Species palette:** *Populus euphratica* 20–35 %, *Tamarix* spp. 15–25 %, *Salix* spp. 10–20 %, *Vachellia nilotica* 8–15 %, *Ficus* spp. 5–10 %, *Phoenix* spp. 3–8 %, *Phragmites*, *Cynodon*, *Clematis*.

**Yearly course:** Flood in spring or during the rainy season; then lush growth, bloom and fruit; dry season with the water retreating, but a green crown; winter with cooler nights and leaf fall of some species. The corridor stays green longer than the surroundings.

**Soil and herb layer:** Alluvial, sandy to silty, nutrient-rich, periodically flooded, often salinised; reed, grasses, tall herbs, lianas. The soil is unstable and erosion-prone when the bank vegetation is removed.

**Use:** Timber, firewood, fodder, fruit, shade, fish, game, medicine, transport corridor. The gallery forest is often the only timber source in the dry season; its destruction hits the whole landscape.

**Fauna:** Elephant, buffalo, antelope, crocodile, hippo, fish, heron, kingfisher, frog, dragonfly, mosquito. The corridor is a migration route, shade place and spawning ground; it connects otherwise isolated habitats.

**Disturbances and succession:** Flood, drought, bank erosion, logging, grazing, river regulation. The forest recovers quickly if water and banks remain; after dam building or groundwater lowering it disappears. Succession follows the water, not only time.

**Player experience:** The player controls a strategic bottleneck: water, shade, timber and movement all run through the same corridor. A settlement at the river profits enormously, but overuse destroys the only green strip. The type makes visible how water organises the whole landscape.

**Distinction:** 008 is the broad floodplain forest of temperate rivers; 019 is the open acacia woodland; 023 is the narrow, linear gallery forest in dry land. The existing formation `alluvial` and the savanna riparian corridors are the base, but gain corridor width, water flow and fragmentation.

**Acceptance:** The forest forms a clearly recognisable corridor; water level and flood change width and species; logging raises bank erosion; animals use the corridor as a migration route; a dam or falling groundwater lets the forest shrink.

### 4.5 Tropical coastal and bamboo forests

#### 1.2.23.1.024 — Mangrove forest

**Short profile:** A tropical coastal forest on salt water, with stilt roots, breathing roots and a dense, dark canopy. It stands in the tidal change, protects the coast from storms and is a nursery for fish and crabs.

**Site:** Tropical to subtropical; temperature 0.66–0.90; salt and brackish water, tides, soft mud, coastal lagoons, deltas, river mouths. No frost; high air humidity and periodic flooding.

**Stand and structure:** One to three layers of mangrove species with stilt, prop roots and pneumatophores. Density 0.72–0.92; the crowns are dark green and often impenetrable. The zoning follows the salt and flood gradient: Rhizophora in front, Avicennia and Laguncularia behind.
**Species palette:** *Rhizophora mangle* 25–40 %, *Avicennia germinans* 15–28 %, *Laguncularia racemosa* 10–20 %, *Bruguiera* spp. 5–15 %, *Sonneratia* spp. 3–10 %; seagrass and algae in adjacent shallow-water zones.

**Yearly course:** Tides shape the daily rhythm, not the seasons; the rainy season brings fresh water and nutrients; the dry season raises salinity; reproduction through floating propagules spread by the water. Storms can throw whole stands flat.

**Soil and herb layer:** Salt water, mud, anaerobic, sulphurous, unstable; only a few herbaceous plants, much aerial root work and detritus. The soil stores carbon and stabilises the coast.

**Use:** Mangrove timber, charcoal, tannin, honey, fish, crab, mussel, shrimp, cattle feed, roofing material. The ecological value as coastal protection and fish nursery often exceeds the direct timber yield.

**Fauna:** Crab, shrimp, fish, mussel, heron, stork, crocodile, monkey, manatee, mosquito. The roots offer hiding places and spawning grounds; the crowns are nesting places for water birds.

**Disturbances and succession:** Cyclone, storm flood, erosion, timber harvest, aquaculture, freshwater diversion, sea-level rise. Mangroves recover slowly after area-wide clearing; a change in the salt or water regime can destroy the site permanently.

**Player experience:** The player can protect the coast or sacrifice the mangroves for quick timber and shrimp farms. The short-term gain is high, the long-term loss of coastal protection and fisheries is too. The type makes the link between forest, sea and settlement directly visible.

**Distinction:** 009 is the permanently wet carr forest with fresh water; 017 is the temperate coastal rainforest; 024 is the salt-tolerant, tide-dependent mangrove forest. The zoning by salt and flooding is the decisive unique feature.

**Acceptance:** Stilt and breathing roots are visible; salt and tides determine the zoning; clearing raises coastal erosion; fish and crabs use the roots as a nursery; a save/load cycle keeps the zoning.

#### 1.2.23.1.025 — Bamboo forest

**Short profile:** A dense forest of tall, hollow bamboo culms that dies off over large areas after flowering and quickly resprouts from rhizomes. It is the fastest-regenerating timber formation in the game.

**Site:** Tropical to warm-temperate; temperature 0.54–0.86; moisture 0.55–0.86; deep, moist, well-drained soils, river banks, slopes, secondary forests. Bamboo often settles disturbed ground and forest edges.

**Stand and structure:** Dense culms 5–30 m tall, an open canopy layer and a dense litter layer; between them young shoots and broad-leaved herbs. Density 0.65–0.90; the culms are hollow, ringed and often green or yellowish. After flowering whole stands die.

**Species palette:** *Dendrocalamus strictus* 25–40 %, *Bambusa bambos* 15–25 %, *B. vulgaris* 10–20 %, *Phyllostachys* spp. 5–15 %, *Guadua angustifolia* 5–15 % (regional); understorey: *Alpinia*, *Musa*, ferns, grasses.

**Yearly course:** Rainy season with rapid culm growth (up to several centimetres per day); dry season with hardening and harvest; flowering in long, irregular cycles (often decades); after flowering the culms die, seedlings germinate. The fast regeneration is the hallmark.

**Soil and herb layer:** Deep, moist, nutrient-rich, well drained; rhizomes form a dense net. The litter layer is dense and hard to decompose; erosion is slowed by the root net.

**Use:** Construction wood, scaffolding, furniture, baskets, paper, fibres, food (shoots), cattle feed, erosion control, water pipes. Bamboo is light, elastic and quickly available; durability is lower than solid timber.

**Fauna:** Bamboo rat, bamboo bear (regional), pheasant, squirrel, insects, spiders, frogs. The dense structure offers hiding; flowering and the following die-off change the food supply massively.

**Disturbances and succession:** Fire, clearing, flowering/die-off, overharvest. Bamboo resprouts quickly after fire and cutting; after flowering the stand collapses and other species germinate. Succession is fast and uneven.

**Player experience:** The player receives an almost renewable building material that regrows within a few years. The downside is the monoculture and the sudden collapse after flowering. A clever strategy keeps reserves and mixed stands; a pure bamboo economy is highly efficient, but risky.

**Distinction:** The tropical bamboo formation in 1.2.4 is a small-scale expression; 025 is the regional bamboo-forest umbrella type with flowering, die-off and fast rhizome regeneration. 030 is the monsoon forest with teak, sal and bamboo as a mixture, not as the dominant stand.

**Acceptance:** Bamboo dominates and visibly grows fast; harvest and fire promote resprouting; flowering triggers a stand die-off; building and fibre products are available; regeneration is faster than in all other timber types.

### 4.6 Asian seasonal and rain forests

#### 1.2.23.1.026 — Teak forest

**Short profile:** A tropical seasonal forest with large, broad-leaved teak trees that lose their leaves in the dry season and form a mighty crown during the monsoon. Teak is the most valuable timber of the type, but the rotation is long.

**Site:** Tropical-seasonal; temperature 0.64–0.86; moisture 0.44–0.66; 1,200–2,500 mm rainfall with three to five dry months; deep, fertile, well-drained alluvial or basalt soils. No frost, no permanent waterlogging.

**Stand and structure:** Teak forms the upper crown, mixed with Lagerstroemia, Dalbergia, Xylia and Terminalia; below bamboo, grasses and young trees. Density 0.52–0.74; the crowns are large and broad, the stems straight and tall. In the dry season the forest is strikingly bare and sunny.

**Species palette:** *Tectona grandis* 35–55 %, *Lagerstroemia speciosa* 8–15 %, *Dalbergia latifolia* 5–12 %, *Xylia xylocarpa* 5–10 %, *Terminalia* spp. 5–10 %, *Bambusa* spp. 5–12 %. Ground: *Dendrocalamus*, *Imperata*, *Dioscorea*, *Phyllanthus*.

**Yearly course:** Dry season with leaf drop, timber harvest and fire danger; pre-monsoon with bloom and first green; monsoon with lush growth, bamboo shoots and insects; post-monsoon with fruit ripening and seed. Teak often flowers only after several decades.

**Soil and herb layer:** Deep, nutrient-rich, well drained, often red or brown; bamboo, grasses, herbs, young growth. The soil is sensitive to erosion when the monsoon starts after the timber harvest.

**Use:** Teak timber for furniture, shipbuilding, doors and carving; firewood, bamboo, honey, lacquer, fodder, medicine. Teak is weather-resistant and very valuable; the long growth time makes overexploitation especially harmful.

**Fauna:** Elephant, gaur, tiger, leopard, sambar, axis deer, hornbill, peacock, langur, termite. The open dry-season crown offers sight and pasture; the monsoon creates cover and water.

**Disturbances and succession:** Fire, grazing, slash-and-burn, timber harvest, cyclone. Teak resprouts after fire and cutting; bamboo spreads quickly after disturbance. Succession is fast in the understorey, slow in teak large timber.

**Player experience:** The player invests in a long-term premium timber. In the short term bamboo, honey and firewood tempt; whoever overuses the teak stand loses decades of value growth. Fire and grazing must be actively managed, otherwise only bamboo and grass remain.

**Distinction:** 027 is sal-dominated and more fire-adapted; 030 is the broader monsoon forest with teak, sal and bamboo; 028 is the ever-wet dipterocarp forest. 026 is the teak-dominated seasonal forest with a long rotation.

**Acceptance:** Teak dominates and is bare in the dry season; teak timber has its own premium value; fire and grazing reduce regeneration; bamboo spreads after disturbance; the rotation is clearly longer than in 025.

#### 1.2.23.1.027 — Sal forest

**Short profile:** A semi-evergreen to deciduous tropical forest with sal trees that lose their leaves in the dry season, but resprout shortly after. Sal is fire-adapted, economically versatile and shapes large parts of South Asia.

**Site:** Tropical-seasonal; temperature 0.60–0.86; moisture 0.40–0.62; 1,000–2,000 mm rainfall with a marked dry season; deep, well-drained, often acidic soils. Sal tolerates periodic drought, but no frost.

**Stand and structure:** Sal forms a dense to half-open crown, mixed with Terminalia, Buchanania, Madhuca, Diospyros and bamboo. Density 0.62–0.84; the stems are straight, the crowns broad. In the dry season the leaves fall, in spring the forest flushes with reddish young leaves.

**Species palette:** *Shorea robusta* 35–55 %, *Terminalia tomentosa* 8–15 %, *Buchanania latifolia* 5–12 %, *Madhuca longifolia* 5–10 %, *Diospyros* spp. 3–8 %, *Bambusa* spp. 5–12 %. Ground: *Imperata*, *Themeda*, *Curcuma*, *Dioscorea*.

**Yearly course:** Dry season with leaf fall, leaf raking, fire and timber harvest; spring with reddish new growth and bloom; monsoon with dense green, mushrooms and insects; post-monsoon with fruit and seed. The leaf litter is an important raw material and nutrient carrier.

**Soil and herb layer:** Deep, well drained, acidic to neutral, nutrient-rich; grasses, herbs, bamboo, young growth. Leaf litter is collected and used as fuel, mulch or compost; too intensive removal impoverishes the soil.

**Use:** Sal timber for building, furniture, sleepers and tools; resin, flowers, fruit, honey, lacquer, fodder, medicine, leaf litter. Sal is versatile, but the timber is less valuable than teak.

**Fauna:** Elephant, gaur, tiger, leopard, sambar, axis deer, sloth bear, hornbill, peacock, langur. The leaf litter hosts insects and small animals; fire and leaf raking reduce them.

**Disturbances and succession:** Fire, grazing, leaf raking, timber harvest, slash-and-burn. Sal resprouts vigorously after fire; repeated fires and intensive grazing prevent regeneration. Succession is fast in the understorey, slow in sal large timber.

**Player experience:** The player can use sal in many ways, but must spare the leaf litter and regeneration. Fire is a tool and a danger: it can control bamboo and competition, but kills young sal trees. The type rewards a balanced forest-pasture economy.

**Distinction:** 026 is teak-dominated and less fire-dependent; 030 is the overarching monsoon forest; 028 is ever-wet. 027 is the sal-dominated, deciduous seasonal forest with a strong fire and leaf-litter coupling.

**Acceptance:** Sal dominates and resprouts after fire; leaf litter is a usable good; too intensive removal reduces soil fertility; fire kills young plants, not old trees; the species differ clearly from 026.

#### 1.2.23.1.028 — Dipterocarp forest

**Short profile:** A species-rich, ever-wet lowland rainforest with tall dipterocarps, a closed roof and extraordinary tree diversity. Many species flower and fruit together in irregular mast years.

**Site:** Ever-wet tropical; temperature 0.70–0.92; moisture above 0.76; 2,000 mm+ rainfall without a real dry season; deep clay and loam soils, nutrient-poor, but well rooted; height below 0.40.

**Stand and structure:** Three to four layers: giant emergents, a closed main roof, medium trees and a shady understorey layer. Density 0.82–0.95; the stems are tall and often buttressed; lianas and epiphytes are common. Deadwood and tree cavities are diverse.

**Species palette:** *Shorea* spp. 20–35 %, *Dipterocarpus* spp. 10–20 %, *Dryobalanops* spp. 8–15 %, *Hopea* spp. 5–12 %, *Eusideroxylon zwageri* 3–8 %, *Koompassia* spp. 3–8 %. Understorey: *Rattan*, *Alpinia*, ferns, seedlings.

**Yearly course:** No real dry season; rain falls all year, with a slight seasonal variation. General flowering occurs irregularly after drier weeks; then many species flower and fruit at the same time. The crowns stay mostly green.

**Soil and herb layer:** Deep, clayey, acidic, nutrient-poor soils; high biomass, fast decay, mycorrhiza. The soil is sensitive to compaction and erosion; nutrients circulate quickly in the ecosystem.

**Use:** Hardwood (Shorea, Dipterocarpus), resin, illipe nuts, camphor, rattan, medicine, game, honey. The timber is valuable, but the species are often threatened; selective removal is difficult because single emergents are missing.

**Fauna:** Orangutan, gibbon, hornbill, tiger, sun bear, civet, bat, beetles, termite. The mast years influence wild boar, rodents and predators across the whole landscape.

**Disturbances and succession:** Windthrow, drought, fire (rare), timber harvest, forest fires after clearing. Gaps close slowly; mast years are decisive for regeneration. Succession is complex and strongly dependent on species diversity.

**Player experience:** The player receives a high-quality but hard-to-manage forest. Selective logging is possible, but the paths and species diversity suffer. Mast years are a rare event that changes food and hunting for years. The type rewards patience and the protection of emergents.

**Distinction:** The existing tropical forest 1.2.4 is the general base; 028 is the dipterocarp-rich, ever-wet lowland expression with mast years. 026 and 027 are seasonal and deciduous; 030 is the monsoon forest with teak/sal.

**Acceptance:** At least five dipterocarps are provable; the crown is multi-layered and closed; mast years synchronise bloom/fruit; selective logging reduces species diversity; regeneration is slower than in 026/027.

#### 1.2.23.1.029 — Laurel forest

**Short profile:** A mild, moist mountain forest with evergreen laurels, leathery leaves and a dense moss and epiphyte layer. It occurs in oceanic island and highland regions and feels like a green, foggy cloud forest.

**Site:** Mild-oceanic to montane; temperature 0.50–0.68; moisture 0.68–0.88; height 0.30–0.72; volcanic or old, deeply weathered soils, acidic, humus-rich, often fog-moist. No hard frost, no long drought.

**Stand and structure:** Two to three layers of laurel, Ocotea, Persea, Apollonias, holly and tree heath; below ferns, mosses and young growth. Density 0.70–0.86; the crowns are evergreen and leathery, the stems often moss-covered. Epiphytes and lichens are striking.

**Species palette:** *Laurus azorica* / *L. novocanariensis* 20–35 %, *Ocotea foetens* 10–20 %, *Persea indica* 10–18 %, *Apollonias barbujana* 5–12 %, *Ilex perado* 5–10 %, *Erica arborea* 5–12 %, *Myrica faya* 5–10 %. Ground: *Woodwardia*, *Dryopteris*, *Saxifraga*, mosses.

**Yearly course:** Mild and moist; spring with bloom and fresh growth; summer with fog, but without real drought; autumn with fruit and leaf fall of some species; winter with rain, wind and rarely frost. The evergreen crown stays closed all year.

**Soil and herb layer:** Deep, acidic, humus-rich volcanic soils; ferns, mosses, wood sorrel, lichens. The soil is nutrient-rich, but erosion-prone; fog delivers additional water.

**Use:** Timber, firewood, charcoal, fruit, honey, medicine, laurel oil, game. The trees grow slowly; timber quality is good, but the stands are often small and protected.

**Fauna:** Laurel pigeon, Bolle's pigeon, blackbird, chaffinch, lizard, bat, beetles, snails. Endemic birds depend on the fruit and the dense crown; rats and feral animals are a real danger.

**Disturbances and succession:** Wind, slope slide, fire, clearing, invasive species. Laurel forests recover slowly; after clearing heath and invasive species spread. Succession is slow and strongly dependent on isolation.

**Player experience:** The player manages a rare, species-rich forest with endemic species. Timber is valuable, but the stands are small; fruit and honey are more sustainable. Fog delivers water, but lowers sight and harvest yield. The type rewards protection and punishes area-wide clearing.

**Distinction:** 003 is the cool Atlantic cloud forest with beech/oak and salt; 002 is the temperate rainforest; 028 is the tropical dipterocarp forest. 029 is the mild-montane laurel forest with evergreen, leathery leaves and endemic birds.

**Acceptance:** Laurel dominates and stays evergreen; fog and moss are visible; endemic birds react to fruit; clearing promotes invasive species; the stands are small and slowly regenerating.

#### 1.2.23.1.030 — Monsoon forest

**Short profile:** A tropical seasonal forest with a short but heavy rainy season and a long dry season. Teak, sal, Terminalia and bamboo alternate; the forest is green in the monsoon and largely bare in the dry season.

**Site:** Tropical-seasonal; temperature 0.66–0.88; moisture 0.48–0.74 during the rainy season, 0.20–0.40 in the dry season; 1,500–2,500 mm rainfall, three to five dry months; deep, well-drained, often basaltic or alluvial soils.

**Stand and structure:** A changing canopy layer of teak, sal, Terminalia, Anogeissus and bamboo; below grasses, herbs and young growth. Density 0.58–0.80; the crowns are closed in the monsoon, open in the dry season. Bamboo can dominate after disturbance.

**Species palette:** *Tectona grandis* 15–25 %, *Shorea robusta* 15–25 %, *Terminalia* spp. 10–18 %, *Anogeissus latifolia* 5–10 %, *Bambusa* spp. 10–20 %, *Dendrocalamus* spp. 5–12 %. Ground: *Themeda*, *Imperata*, *Curcuma*, *Dioscorea*.

**Yearly course:** Dry season with leaf fall, fire, timber harvest and dust; pre-monsoon with bloom and first green; monsoon with heavy rain, lush growth and bamboo shoots; post-monsoon with fruit, seed and renewed drought. The change is abrupt and shapes the landscape.

**Soil and herb layer:** Deep, nutrient-rich, well drained, but strongly water-bearing during the monsoon; grasses, herbs, bamboo, young growth. The soil is erosion-prone when the dry-season vegetation is missing and the monsoon starts.

**Use:** Teak and sal timber, bamboo, firewood, fodder, honey, lacquer, fruit, medicine, game. The monsoon forest is a multifunctional production forest; the harvest must happen before the monsoon, otherwise the paths are impassable.

**Fauna:** Elephant, gaur, tiger, leopard, sambar, axis deer, hornbill, peacock, langur, termite, bee. The dry season concentrates animals at water points; the monsoon disperses them again.

**Disturbances and succession:** Fire, grazing, slash-and-burn, timber harvest, cyclone, erosion. Fire and grazing shape the understorey; bamboo spreads after disturbance; teak and sal resprout after cutting. Succession is fast, but the species composition shifts.

**Player experience:** The player plans in the yearly rhythm: harvest and fire protection in the dry season, growth and water in the monsoon. Teak, sal and bamboo offer different strategies; a pure bamboo economy is fast, a teak economy slow and valuable. The type makes the monsoon visible as a real economic factor.

**Distinction:** 026 is teak-dominated, 027 sal-dominated, 028 ever-wet; 030 is the overarching monsoon forest with the full teak-sal-bamboo mosaic and the strongest seasonal change. 025 is the pure bamboo forest.

**Acceptance:** The forest loses its leaves in the dry season and flushes in the monsoon; teak, sal and bamboo are provable together; harvest before the monsoon is economically decisive; fire and grazing change the understorey; the species differ clearly from 026/027/028.

### 4.7 Regional sub-variants and transitions (031–060)

The second group are not new biomes, but finer regional sub-variants and transitions inside the existing climate and formation families. They are selected through narrower site windows, their own species/goods lists and a higher ecological priority; the base formation, the resource node, the inspector and the renderer stay the same. Every type has a documented site test and must actually be generated in the 9-climate scan.

| ID / type | Short profile | Site, structure and use | Central decision |
|---|---|---|---|
| 031 Coastal cloud forest | Salt-laden coastal air, fog and wind-sheared crowns; mosses and lichens over salt-tolerant edge trees. | Coast, temperature 0.42–0.56, moisture 0.60–0.70; beech, oak, pine, rowan, hazel; timber, mushrooms, honey, moss. | Keep wind protection and coastal forest or use timber; wrong drainage destroys the fog site. |
| 032 Montane cloud forest | High cloud forest with short, mossy stems, tree ferns and all-year fog precipitation. | Montane, 0.26–0.50 temperature, 0.70–0.94 moisture; mountain mixed forest, fog moisture, tree fern; moss, timber, mushrooms. | Selective removal vs. protection of cloud forests; erosion is the main risk. |
| 033 Lowland dipterocarp forest | Species-rich, ever-wet lowland forest with giant emergents, buttress roots and a closed main roof. | Tropics, 0.72–0.90 temperature, 0.82–0.94 moisture, low heights; dipterocarp, ironwood, rosewood; precious timber, resin, rattan. | Selective logging vs. area; mast years and old trees carry regeneration. |
| 034 Peat forest | Pines, birches and spruces on deep peat; very slow decomposition and a high, fluctuating water level. | Taiga/snow/montane, 0.10–0.26 temperature, 0.78–0.86 moisture; peat, berries, pine timber. | Peat extraction vs. carbon store and water balance; regeneration is extremely slow. |
| 035 Blackwater flood forest | Nutrient-poor, tea-brown water, slow decomposition and specialised flood species. | Tropics, 0.90–1.00 moisture, medium floodplain height; palms, figs, mangroves; fish, fibres, some timber. | Fish and water quality vs. timber use; the species react sensitively to nutrient input. |
| 036 Whitewater floodplain forest | Nutrient-rich young sediments, regular flooding and very fast regeneration. | Tropics, 0.78–0.90 moisture, medium floodplain height; kapok, fig, balsa, cacao; fish, cacao, timber. | Harvest vs. sediment dynamics; after every flood a new site arises. |
| 037 Delta mangrove | Branching waterways, changing salinity and constant tidal current in the delta. | Tropical delta, 0.80–1.00 moisture, very low heights; Rhizophora, palm, fig; coastal protection, fish, timber. | Timber and aquaculture vs. delta protection; clearing opens the coast to storm floods. |
| 038 Lagoon mangrove | Calm coastal lagoon with tide-dependent flooding, salt pans behind and a dense nursery. | Tropical lagoon, 0.76–0.98 moisture, low heights; mangrove, palm, fig; mussels, fish, timber. | Lagoon and fishery vs. short-term timber harvest. |
| 039 Cold-slope forest | Cool, moist north slope with slow-growing conifers, deep moss and snow load. | Montane, 0.12–0.23 temperature, 0.52–0.70 moisture; beech, fir, spruce, maple; timber, mushrooms, moss. | Erosion protection vs. use; the north slope regenerates more slowly than the south. |
| 040 Rain-shadow forest | Dry lee-side forest with clearly lower rainfall, open pines and sclerophyll. | Coast/temperate, 0.42–0.56 moisture, 0.48–0.62 temperature; pine, juniper, oak, holm oak; timber, resin, game. | Fire break and grazing vs. timber use; the forest stays closed only with little disturbance. |
| 041 Steppe forest | Transition from closed forest to grassland: open oaks, pines and birches over a dense grass layer. | Temperate/near-coast, 0.38–0.46 moisture; oak, pine, birch, hazel; mast, game, timber. | Forest vs. pasture; fire and browsing keep the transition open. |
| 042 Semi-desert forest island | Isolated tree island in a semi-arid surrounding, only at a reliable moisture site. | Savanna, 0.42–0.47 moisture, 0.68–0.84 temperature; acacia, juniper, thorn wood; gum, game, little timber. | Protect the island vs. timber use; the population is small and isolated. |
| 043 Oasis forest | Green oasis island with groundwater connection: palms, figs and tamarisks in dry savanna. | Savanna, 0.60–0.72 moisture, 0.30–0.48 height; palm, fig, acacia; dates, figs, shade. | Water and shade vs. timber; the oasis is the only reliable wet point. |
| 044 Volcanic ash forest | Young, very fertile forest on volcanic ash with fast young growth and tree ferns. | Tropical-montane, 0.72–0.90 moisture, high sites; tree fern, fig, laurel, cacao; timber, cacao, mushrooms. | Use fertility vs. erosion and slope protection; after ash falls succession starts again. |
| 045 Serpentine forest | Open forest on toxic soil metals with tough endemics, bare rock and slow regeneration. | Montane, 0.39–0.46 moisture, 0.18–0.32 temperature; pine, juniper, oak, laurel; little timber, medicinal plants. | Protect the endemics vs. yield; fertilising and liming change the site permanently. |
| 046 Limestone forest | Limestone forest over karst and caves with shallow soils and a hidden water regime. | Coast/montane, 0.56–0.66 moisture, 0.24–0.34 temperature; laurel, oak, hornbeam, fig; timber, lime, caves. | Cave water and forest vs. quarry; karst water is hard to replace. |
| 047 Dune pine forest | Open pine forest on moving coastal sand with deep roots and a sensitive grass layer. | Coast, 0.43–0.49 moisture, low to medium heights; pine, juniper, birch, tamarisk; timber, resin, dune grass. | Dune fixation vs. timber; any area-wide clearing sets the sand in motion. |
| 048 Salt-soil forest | Salt-soil forest with halophile tree species, salty soils and a sparse herb layer. | Coast, 0.53–0.64 moisture, 0.54–0.68 temperature; tamarisk, oak, ash, willow; tamarisk timber, salt, honey. | Salt production vs. forest; salt sites recover only slowly. |
| 049 Gravel floodplain forest | Narrow bank forest in mountain river valleys with gravel banks and rapidly changing flow. | Montane, 0.64–0.80 moisture, 0.22–0.34 temperature; alder, willow, ash, poplar; timber, fish, bank protection. | Bank protection and flood space vs. timber; after every flood the site shifts. |
| 050 Loess forest | Loess forest on wind-deposited, deep soils with high fertility and fast young growth. | Temperate, 0.45–0.50 moisture; oak, lime, hornbeam, ash; noble broadleaf timber, mast, honey. | Farmland vs. forest; without plant cover loess is strongly erosion-prone. |
| 051 Clay-soil oak forest | Clay-soil oak forest with winter waterlogging, summer drought and heavy, dense soil. | Temperate, 0.57–0.64 moisture; oak, hornbeam, ash, maple; oak timber, mast, game. | Drainage vs. natural waterlogging; interventions change the whole herb layer. |
| 052 Bog birch forest | Open bog birch forest at the edge of the open bog with crooked birches and peat moss. | Taiga/snow, 0.70–0.80 moisture, 0.10–0.21 temperature; birch, pine, alder, dwarf pine; birch sap, peat, berries. | Protect the bog edge vs. peat and firewood; the water level is the decisive value. |
| 053 Alder carr | Alder carr with a high groundwater level, black mud, tussocks and open water holes. | Swamp/temperate, 0.84–0.96 moisture; alder, willow, birch, ash; alder timber, fish, peat moss. | Drain vs. preserve; drainage releases peat and destroys the carr. |
| 054 Willow grove | Low bank forest of willows and poplars with pliant branches and fast regeneration. | Temperate/near-coast, 0.62–0.72 moisture; willow, alder, poplar, ash; willow withies, fish, timber. | Short rotations vs. bank protection; willows resprout quickly after harvest. |
| 055 Ash-elm floodplain forest | Tall ashes and elms of the large river lowlands on nutrient-rich sediments. | Temperate/near-coast, 0.72–0.82 moisture; ash, elm, oak, alder, poplar; noble broadleaf timber, mushrooms, game. | Hard timber vs. flood space; the floodplain needs regular flooding. |
| 056 Poplar forest | Poplar forest with fast young growth, slender stems and short rotations. | Temperate/near-coast, 0.72–0.76 moisture; poplar, willow, alder, ash; poplar timber, biomass, withies. | Fast harvest vs. stability; pure poplar stands are susceptible to wind and drought. |
| 057 Hazel coppice forest | Transition between forest and shrub with multi-stem hazels, an open roof and a rich nut harvest. | Temperate, 0.51–0.56 moisture; hazel, oak, hornbeam, rowan; hazelnuts, mast, game. | Coppice vs. high forest; hazel rewards short rotations, but loses timber mass. |
| 058 Juniper heath | Open juniper heath with scattered tree islands, wind-exposed and kept open by grazing. | Montane, 0.39–0.47 moisture, 0.76–0.92 height; juniper, pine, oak, birch; juniper berries, pasture, little timber. | Grazing vs. scrub encroachment; without use the heath closes. |
| 059 Dwarf-pine krummholz | Wind-shaped dwarf-pine krummholz of the high sites with low, gnarled crowns. | Montane/snow, 0.45–0.62 moisture, 0.82–0.94 height; dwarf pine, pine, juniper, birch; firewood, juniper berries. | Protect the high sites vs. firewood; the stands grow extremely slowly. |
| 060 Treeline pioneer forest | Tough, slow-growing pioneer forest at the tree line of rowan, birch and dwarf pine. | Montane/snow/tundra, 0.55–0.72 moisture, 0.78–0.94 height; rowan, birch, dwarf pine, willow; berries, firewood, protection. | Protect the tree line vs. use; the forest is the most sensitive forest form in the game. |

## 5. Cross-section matrix

The matrix is the quick design check. It does not replace the individual sections, but makes visible whether a type has its own niche or would be only a colour variant.

| ID | Water | Fire | Frost | Salt | Timber | Food | Special good | Main risk | Central decision |
|---|---|---|---|---|---|---|---|---|---|
| 001 | moderate, waterlogging | medium | very high | no | conifer timber | berries, mushrooms, game | resin, pelt, peat | winter, bark beetle | store vs. old growth |
| 002 | very high | rare | low | no | mixed timber | mushrooms, berries, game | moss, fern, medicine | windthrow, erosion | single-tree vs. area |
| 003 | fog, high | rare | moderate | yes | broadleaf/mixed timber | mushrooms, honey | lichens, moss | storm, salt, drought | wind protection vs. drainage |
| 004 | winter rain | very high | low | yes | sclerophyll, pine | mast, oil, honey | cork, pine nuts | drought, fire | cork vs. firewood |
| 005 | even | low | moderate | no | noble broadleaf timber | mast, mushrooms, honey | veneer, game | browsing, storm | versatility vs. specialisation |
| 006 | fresh | low | moderate | no | beech timber | mast, mushrooms | veneer, mast | storm, drought | pure stand vs. mixture |
| 007 | fresh, waterlogged | low | moderate | no | oak/hornbeam | mast, nuts | coppice shoots | browsing, abandonment | coppice vs. high forest |
| 008 | flood | very low | moderate | no | soft/hard timber | fish, game, fruit | willow withies | flooding | dike vs. floodplain |
| 009 | permanently wet | very low | moderate | no | alder/willow | fish, game | peat, reed | drainage, windthrow | drain vs. preserve |
| 010 | peat, acidic | medium | high | no | bog timber | berries, game | peat, medicine | peat extraction, fire | peat vs. carbon |
| 011 | dry | high | moderate | no | pine/birch | berries, mushrooms | tar, heath | fire, nutrient input | openness vs. afforestation |
| 012 | moist | low | high | no | spruce/fir | mushrooms, game | resonance wood, resin | windthrow, bark beetle | clear-cut vs. selection |
| 013 | moderate | medium | high | no | larch | mushrooms, game | turpentine | fire, shade competition | patience vs. thinning |
| 014 | fresh | low | high | no | mixed timber | mushrooms, game | protection wood | avalanche, erosion | use vs. protection |
| 015 | changing | rare | very high | no | stone pine/larch | berries, game | stone-pine nuts | avalanche, clearing | protection vs. firewood |
| 016 | fog, high | medium | low | yes | redwood | fern, mushrooms | redwood, burl | clearing, erosion | single tree vs. area |
| 017 | very high | rare | low | yes | Sitka/cedar | salmon, berries | cedar, salmon | windthrow, slide | timber vs. stream |
| 018 | summer-dry | very high | low | no | eucalyptus | honey, game | oil, tannin | crown fire | fire break vs. yield |
| 019 | seasonal | high | no | possible | acacia | pods, honey | gum arabic | drought, overgrazing | cattle vs. game |
| 020 | seasonal | high | no | no | miombo | fruit, honey | charcoal, honey | charcoal, fire | charcoal vs. regeneration |
| 021 | very dry | medium | no | possible | soft wood | fruit, leaves | baobab fibre | drought, elephant | fruit vs. felling |
| 022 | arid | rare | no | yes | thorn wood | fodder, game | gum, medicine | overgrazing, erosion | pasture vs. protection |
| 023 | river | low | no | possible | soft wood | fish, game | shade, fodder | dam building, logging | water vs. timber |
| 024 | salt tides | rare | no | very high | mangrove timber | fish, crabs | tannin, honey | clearing, storm flood | coastal protection vs. timber |
| 025 | moist | medium | low | no | bamboo | shoots | fibres, paper | flowering, monoculture | speed vs. reserve |
| 026 | seasonal | high | no | no | teak | honey, game | teak timber | fire, overuse | long term vs. bamboo |
| 027 | seasonal | very high | no | no | sal | honey, fruit | resin, lacquer | leaf raking, fire | use vs. soil |
| 028 | ever-wet | rare | no | no | dipterocarp | nuts, game | resin, rattan | mast years, clearing | selection vs. area |
| 029 | fog, high | rare | low | no | laurel | fruit, honey | laurel oil | clearing, invaders | protection vs. timber |
| 030 | monsoon | high | no | no | teak/sal/bamboo | honey, fruit | lacquer, bamboo | monsoon, fire | yearly rhythm vs. maximum yield |
| 031 | fog, salty | rare | moderate | yes | broadleaf/mixed timber | mushrooms, honey | moss, lichens | storm, salt, drainage | wind protection vs. timber harvest |
| 032 | fog, very high | rare | moderate | no | mountain mixed timber | mushrooms, berries | tree fern, moss | windthrow, erosion | protection vs. selective removal |
| 033 | ever-wet | rare | no | no | dipterocarp | nuts, game | resin, rattan | mast years, clearing | selection vs. area |
| 034 | peat, acidic | low | high | no | bog timber | berries, game | peat, medicine | peat extraction, fire | peat vs. carbon |
| 035 | blackwater | very low | no | no | soft timber | fish, game | fibres, fish | nutrient poverty, clearing | water quality vs. timber |
| 036 | whitewater | low | no | no | soft/noble timber | fish, cacao | kapok, cacao | flooding, erosion | harvest vs. sediment dynamics |
| 037 | brackish, tides | rare | no | very high | mangrove timber | fish, crabs | coastal protection, tannin | clearing, storm flood | delta protection vs. timber |
| 038 | lagoon, tides | rare | no | very high | mangrove timber | mussels, fish | nursery, salt | clearing, storm flood | lagoon vs. timber harvest |
| 039 | moist, cool | rare | high | no | conifer/mixed timber | mushrooms, game | moss, protection wood | erosion, snow break | protection vs. use |
| 040 | rain shadow | high | moderate | possible | pine/sclerophyll | mast, game | resin, juniper | fire, grazing | fire break vs. pasture |
| 041 | moderately dry | high | moderate | no | oak/pine | mast, game | fodder, hazelnuts | fire, browsing | forest vs. pasture |
| 042 | isolated moisture | medium | no | possible | thorn wood | game, gum | gum, medicinal plants | drought, isolation | protect the island vs. use |
| 043 | groundwater | low | no | possible | palm timber | dates, figs | shade, fruit | water extraction, overuse | water vs. timber |
| 044 | moist, fertile | low | no | no | mixed timber | cacao, mushrooms | cacao, tree fern | erosion, ash fall | fertility vs. slope protection |
| 045 | changing | low | moderate | no | tough conifer timber | berries, game | endemics, medicinal plants | toxic soils, erosion | protection vs. yield |
| 046 | karst water | very low | moderate | no | broadleaf timber | mushrooms, honey | lime, caves | water runoff, quarry | cave vs. quarry |
| 047 | dry, salty | medium | moderate | yes | pine timber | mushrooms, game | dune grass, resin | dune movement, fire | dune fixation vs. timber |
| 048 | salty | low | moderate | very high | tamarisk timber | honey, game | salt, tannin | salt, erosion | salt vs. forest |
| 049 | flood | very low | high | no | soft timber | fish, game | gravel, bank protection | flood, erosion | bank protection vs. timber |
| 050 | fresh | low | moderate | no | noble broadleaf timber | mast, honey | veneer, fruit | erosion, farming | field vs. forest |
| 051 | waterlogging | low | moderate | no | oak timber | mast, game | clay, veneer | waterlogging, drought | drainage vs. natural site |
| 052 | bog edge | low | high | no | birch timber | berries, sap | peat, bog berries | drainage, peat extraction | protect the bog vs. use |
| 053 | very wet | very low | moderate | no | alder timber | fish, game | peat moss, reed | drainage, windthrow | drain vs. preserve |
| 054 | bank, flooding | very low | moderate | no | willow timber | fish, game | willow withies, wickerwork | flood, clearing | short rotations vs. bank protection |
| 055 | large floodplain | low | moderate | no | ash/elm timber | mushrooms, game | veneer, flood space | flooding, logging | hard timber vs. retention space |
| 056 | fresh floodplain | low | moderate | no | poplar timber | game, honey | biomass, pulp | windthrow, drought | fast harvest vs. stability |
| 057 | fresh | low | moderate | no | hazel timber | nuts, mast | coppice, wickerwork | browsing, abandonment | coppice vs. high forest |
| 058 | meagre, windy | medium | high | no | juniper timber | berries, game | pasture, medicine | scrub encroachment, fire | grazing vs. openness |
| 059 | windy, high | rare | very high | no | dwarf-pine timber | berries, game | firewood, protection | wind, frost, clearing | protection vs. firewood |
| 060 | tree line | rare | very high | no | pioneer timber | berries, game | protection, gene resource | frost, wind, erosion | protect the tree line vs. use |

## 6. Implementation

The 60 types are not a second forest simulator. They are a regional overlay layer over the existing stand, the existing resource node, the existing inspector and the existing renderer.

### 6.1 Data and selection

- `game/js/world/regional-forests.js` holds `REGIONAL_FOREST_TYPES` (60 types), `REGIONAL_FOREST_CHARACTER` (60 field-trait/signature records), `REGIONAL_SPECIES` (18 appended species), `REGIONAL_TIMBERS` (18 named timber sorts with `basePrice`, `planks` and `firewoodYield`), `regionalTimberGood()`/`signatureTimberForRegionalType()`, `regionalCharacterFor()`, `regionalForestSelectionFor()` and `REGIONAL_FORESTS_TEST_SITES`.
- `regionalForestTypeFor()` checks climate, base formation, temperature, moisture and height. Among the matching candidates the ecological priority decides; a 7×7 cell hash breaks ties and makes the type readable as a region. `regionalForestSelectionFor()` runs the same pass and also returns the second-best matching type and the transition mixture. There is no neighbour scan and no untyped return value for a real forest tile.
- `forestStandAt()` calls the regional type before disturbance, age and succession. `stand.type` stays the existing formation, `stand.regionalTypeId` and the derived fields carry the regional type.
- `regionalFormationFor()` caches the combination of base formation and regional type. The base composition stays, so old saves and the existing mixed/conifer contracts stay unchanged. Regional goods and fauna are added additively; the regional palette, crown height, stem shape and fog come from `regionalType.render`.

### 6.2 Effect on existing systems

| Effect | Connected system | Visible to the player |
|---|---|---|
| `timber` | lumber batch, thinning amount and timber share of a gathering visit; capped at 0.70–1.35 | timber yield in the lumber/forester inspector, actually harvested logs, thinning |
| `regrowth` | `forestRegrowthFactor()` and `regrowForests()` | regeneration value in the inspector, actual regrowth |
| `fire` | `forestFireRisk` and the existing disturbance/succession logic | fire risk in the inspector, fire events |
| `fauna` | habitat/wildlife pressure and the existing fauna composition; transitions give up to +6 % | wildlife value and animal species in the inspector |
| `forage` | actual gathered amount of plant and hunting goods; capped at 0.75–1.35 | forage value in the atlas/inspector, gathering toast and ledger |
| `work` | work factor when gathering and at the forest node; capped at 0.70–1.15 | work value, gathered amount and path costs |
| `flood` | wetness of the stand and spoilage of perishable gathered goods; no second hydrology grid | flood value in the inspector, loss in the gathering ledger |
| Signature timber | the lumber camp deposits 1 unit of its regional sort every 3–7 production batches, depending on the regional `timber` factor and `quality`/`specialty` | named goods in the store, sawmill recipe, market row; details in [FOREST_DYNAMICS §3b](FOREST_DYNAMICS.md#3b-every-forest-good-has-a-price-or-a-consumer-v3610) |
| Signature good + season | the gathering visit always offers the signature good and pays +1 unit in its season | atlas card, inspector, gather toast `SEASONAL BOUNTY` |
| Transition | a second, also matching type at an area border; at most 50 % mixture | inspector, atlas `EDGE`, mixed ground palette |
| `timber` recipe | the sawmill processes regional goods first, logs stay the fallback | sawmill inspector "Timber recipe", produced planks/firewood |
| `insulation` | hearth interval of the dwellings through the regional building form | warmer/colder houses in winter, form row in the inspector |

Every effect is read on demand and stays bound to the existing tick or the existing bounded regeneration/succession cadence. There is no new global forest simulation and no extra per-frame scan. Timber processing runs in the existing sawmill batch; the building form is cached once per building, not computed per frame.

### 6.3 Save and determinism

- The type is not stored as a new required field. It is re-derived on load from seed, tile and site factors.
- `serializeResourceGeography()` and `restoreResourceGeography()` reproduce stand, capacity and the derived type; the test in `tests/world/regional-forests.test.js` checks the roundtrip.
- Old saves without regional data load unchanged; on first access the same type arises as in a freshly generated world.
- Old timber yards with the three previous filters are migrated on load to the full 18-sort profile; real custom filters stay. The building form is derived and needs no save field. Existing stocks are extended with empty regional-timber slots on load, not rewritten.

### 6.4 Regional character, signature good and transitions

`REGIONAL_FOREST_CHARACTER` is a second, equally frozen data table next to the type catalogue. It delivers per type:

- three field traits for atlas and inspector (for example `salt-laden fog`, `deep peat`, `moving dunes`);
- a signature good that is guaranteed to be registered in the type's `goods` and in `FOREST_GOODS`;
- a season (spring, summer, autumn, winter) and the display label for the season bonus.

The gathering path reads the same record. The signature good is always added to the candidate list, even if the generic five-slot selection would otherwise push it out; in its season it receives **+1 unit** and the toast reports `SEASONAL BOUNTY`. Outside the season it stays a normal good. Four new, real ledger goods complete the table: `moss` (medicine), `crab` (food), `serpentine-stone` and `dune-grass` (gold path). Six goods that previously existed only as text (`cacao`, `cranberries`, `fibre`, `palm-fronds`, `poplar-bark`, `tamarisk-twigs`) were mapped to already registered goods, so no card promises a good the ledger cannot deliver.

The transition is not a third category. `regionalForestSelectionFor()` returns, next to the primary type, the second-best also matching type and a mixture of 0–50 % when the site lies near a temperature, moisture or height limit of the primary type. The primary type keeps tile, resources, save and harvest; the neighbour delivers only character, palette and a small ecotone bonus. `forestStandAt()` returns `regionalTransition`, `regionalTransitionId`, `regionalTransitionLabel` and `regionalTransitionShare` for this. The renderer shifts the ground palette on such tiles by at most 40 %, the atlas counts them as `EDGE`.

## 7. Verification

### 7.1 Unit and integration tests

`game/tests/world/regional-forests.test.js` checks:

- 60 unique IDs and 60 documented site samples, each delivering exactly its type;
- 60 complete character records with three field traits, a valid season and a signature good that the type itself carries and that is registered in the ledger;
- that every good named by types or species exists in `FOREST_GOODS` (no phantom good);
- differentiated effect tuples and at least 55 different palettes;
- a generated temperate world without a single untyped forest tile;
- real transition tiles: second type different from the primary type, mixture 0–50 %, valid ID and inspector fields;
- a 9-climate scan that actually generates all 60 types;
- determinism and a resource save/load roundtrip for type, effects and stand.

`game/tests/systems/forest-gathering.test.js` additionally checks that a real gathering visit reports the regional factors and that the signature good receives the bonus and ledger entry in its season.

The existing forest, conifer, mixed, tropical, savanna, taiga, tundra and resource tests stay green. The new species were appended only at the end of `FOREST_SPECIES`; the existing 38 indices stay unchanged.

### 7.2 Generated worlds: 9-climate scan

Seed `20261123`, `small`, `continent`, water 46, landmass 58, fertility 55, forests 70, mountains 55, roughness 58:

| Climate | Forest tiles |
|---|---:|
| temperate | 4,168 |
| taiga | 4,285 |
| snow | 4,493 |
| mountain | 6,386 |
| swamp | 4,190 |
| savanna | 1,332 |
| coastal | 5,306 |
| tropical | 9,047 |
| tundra | 693 |
| **Total** | **39,900** |

Result: **39,900 forest tiles, 0 untyped, 60/60 types generated.** The actual tile counts per type: 001 8,248 · 002 71 · 003 2,714 · 004 220 · 005 1,867 · 006 445 · 007 81 · 008 512 · 009 3,625 · 010 177 · 011 49 · 012 1,587 · 013 782 · 014 1,257 · 015 2,883 · 016 169 · 017 101 · 018 7 · 019 273 · 020 747 · 021 46 · 022 1 · 023 120 · 024 1,206 · 025 634 · 026 102 · 027 6 · 028 2,494 · 029 404 · 030 2,476 · 031 519 · 032 125 · 033 43 · 034 11 · 035 216 · 036 440 · 037 194 · 038 200 · 039 528 · 040 140 · 041 118 · 042 74 · 043 64 · 044 1,030 · 045 182 · 046 268 · 047 6 · 048 176 · 049 117 · 050 183 · 051 347 · 052 63 · 053 120 · 054 248 · 055 436 · 056 283 · 057 207 · 058 47 · 059 72 · 060 139.

### 7.3 25-year campaign

The deterministic run `npm run test:campaign` (seed 20261108, common-weal, 25 years) was green: 10,040 ticks, 14.83 s, 0.977 ms per tick, all campaign requirements met, no game over. The type count after 25 years:

| Type | Tiles |
|---|---:|
| 1.2.23.1.002 Temperate rainforest | 77 |
| 1.2.23.1.004 Mediterranean sclerophyll forest | 12 |
| 1.2.23.1.005 Summer-green broadleaf mixed forest | 1,694 |
| 1.2.23.1.006 Pure beech forest | 161 |
| 1.2.23.1.011 Pine-birch forest | 83 |
| 1.2.23.1.012 Spruce-fir forest | 56 |
| 1.2.23.1.013 Larch forest | 40 |
| 1.2.23.1.014 Mountain mixed forest | 319 |
| 1.2.23.1.040 Rain-shadow forest | 209 |
| 1.2.23.1.041 Steppe forest | 59 |
| 1.2.23.1.050 Loess forest | 173 |
| 1.2.23.1.051 Clay-soil oak forest | 350 |
| 1.2.23.1.054 Willow grove | 39 |
| 1.2.23.1.055 Ash-elm floodplain forest | 10 |
| 1.2.23.1.056 Poplar forest | 7 |
| 1.2.23.1.057 Hazel coppice forest | 218 |
| **Total** | **3,507, of which 0 untyped** |

A temperate campaign naturally contains only the temperate types. The 9-climate scan above proves the reachability of all 60; the campaign run proves that the typing stays complete even after 25 years of forest management, succession and harvest.

The same run writes `timberEconomy` into the report: **176 regional timber sorts produced**, of which **2 in store** across **2 sorts** (`cork-timber`, `holm-timber`). Production comes from the lumber-camp signature path and sawmill consumption; the stock stays small because the sawmill processes the goods immediately and the market sells only against real stock. The separate temperate reference scan counts **419 transition tiles among 4,168 forest tiles** (about 10 %), without changing the primary type or the stand.

### 7.4 Browser reference

`node tests/browser/regional-forest-reference.mjs` starts a real tropical realm (seed 20261104), pauses the simulation, scans all 9,526 forest tiles and opens a real lumberyard inspector. Result:

- **9,526 forest tiles, 0 untyped**, three checked regional types in the tropical realm (mangrove, bamboo, dipterocarp);
- inspector line: `Forest type: Mangrove forest — … · Signature shellfish (Summer bounty) · Timber yield 78% · Regrowth 94% · Fire -6% · Wildlife 124% · Forage 120% · Work 78% · Flood 100%`;
- three rendered stands (024 mangrove, 028 dipterocarp forest, 025 bamboo forest) with three different SHA-256 image hashes;
- **FORESTS tab with 60 atlas cards**, each with three field traits and signature good/season; expanded cards for mangrove and coastal redwood with a named timber row, sawmill yield and base price;
- **STORES tab with 18 market rows**: 6 mangrove timber placed into the real keep, 5 sold through the SELL button, **+22 gold**, 1 unit stayed in store, toast `TIMBER SOLD`;
- no console errors and no page errors.

Artifacts: `artifacts/regional-forests/regional-forests.json`, `regional-forests.png`, `forest-atlas.png`, `timber-market.png`, `stand-024.png`, `stand-028.png`, `stand-025.png`.

### 7.5 Performance

The selection is O(1) per tile and runs only while the stand is built. The 60 regional formations are cached once per base formation/type; resource nodes keep the already built stand. The lumber path caches the immutable regional share per site (seed + tile), so the harvest does not rebuild a full stand after every batch. The campaign tick stayed at 0.977 ms in the normal range (previously 0.929 ms). There is no new per-frame path; the renderer reads only the existing stand fields. Building forms are cached once per building/site in `building-forms.js` and keyed into the existing sprite cache only through a palette/form row. The atlas survey runs only when the tab opens and samples at most 240 forest tiles; the market rows read the existing stock without starting a scan over all entities.

## 8. Implemented decisions

1. **Overlay instead of a parallel model:** `stand.type` stays the existing formation. The regional type rides on `forestStandAt()`, so resources, fauna, gathering, inspector and renderer keep the same source.
2. **Save compatibility:** No new required fields. The type is re-derived deterministically; old saves stay readable.
3. **Species indices:** The 18 new species and the new timber sorts were appended at the end. Existing indices and formations stay unchanged.
4. **Base formation stays base:** Mixed and conifer forests keep their existing species mixture; regional goods/fauna are additive. That prevents a mixed forest from losing its ecological identity through an overlay.
5. **Visibility:** Regional ground palette, crown height, stem shape, fog and silhouette come from the type; the inspector shows label, short profile and the concrete effect values.
6. **No default:** For a real forest tile the selector always delivers a type. The fallback applies only to synthetic calls without a base formation and is also climate-determined.
7. **Timber is a real good, not a counter:** The 18 sorts lie in the existing `GOODS` catalogue and run through the same storage, recipe and market paths. The sawmill prefers regional goods, but can always fall back to logs; the old chain stays fully intact.
8. **Signature instead of random drop:** The lumber camp deposits only the sort of its site, and only when output space and storage limit are free. That prevents an unlimited timber flood and makes the regional origin readable in the store.
9. **Market sells stock:** `regional-timber-market.js` creates no stock. A sale removes the goods from a real warehouse and books gold through `addResource`; without stock there is only a reason.
10. **Forms are derived:** Climate, terrain and a stable hash choose one of seven building forms. They change silhouette, palette and hearth insulation factor, but no tile size, no recipe and no save field.

## 9. Deliberate limits

- The regional layer adds 18 species and its own timber sorts, but the existing formations still draw their base composition. The regional identity is primarily palette, crown/stem shape, fog, goods, fauna, building form and effect; a separate tree-drawing path per type is not part of this pass.
- Regional goods arise through the lumber camp and named forester deliveries; not every arbitrary lumberjack action automatically creates a regional sort. That keeps the harvest amount inside the existing budget.
- The market sells only physically present stock and only in lots of 5. An empty store cannot be "refilled" through the market row.
- The atlas survey is a bounded sample (at most 240 forest tiles), not a complete map; the tile count per type is an orientation, not an exact census.
- Building forms are a visual and warmth factor. They change no footprint, no building cost and no recipe.
- A single realm contains only the types of its climate zone. All 60 are proven through the 9-climate scan and the 60 site samples, not all at the same time in a single seed.
- The 60-year soak was not run again for this batch; the 25-year campaign and the 9-climate scan are the required proofs. The nightly soak remains the release gate.

## 10. Implemented values

The following tables are generated from `REGIONAL_FOREST_TYPES` and reflect the actual state of the code, not the original design. Percentages are multipliers (100 % = unchanged), fire and flood are relative bonuses/penalties.

### 10.1 Site windows and species

| ID | Type | Climate | Base formations | Temperature | Moisture | Height | Prio | Species | Silhouette |
|---|---|---|---|---|---|---|---|---|---|
| 001 | Boreal conifer forest / taiga | taiga, snow, mountain | taiga-spruce, taiga-pine, taiga-larch, taiga-birch, taiga-mixed, sprucewood, pinewood | 0.10–0.46 | 0.34–0.82 | 0.00–0.86 | 6 | spruce, pine, larch, birch, rowan | spire |
| 002 | Temperate rainforest | temperate, mountain | beechwood, mixed, alluvial, mixed-alluvial, sprucewood, firwood | 0.40–0.58 | 0.72–1.00 | 0.00–0.72 | 8 | nothofagus, podocarpus, beech, oak, birch, treefern | emergent |
| 003 | Atlantic cloud forest | coastal, mountain | beechwood, oakwood, birchwood, pinewood, hillside, mixed | 0.34–0.54 | 0.60–0.83 | 0.04–0.85 | 5 | beech, oak, birch, pine, rowan, hazel | wind-sheared |
| 004 | Mediterranean sclerophyll forest | coastal, temperate | oakwood, pinewood, chestnut-grove, hillside | 0.60–0.82 | 0.20–0.54 | 0.00–0.66 | 7 | cork-oak, holm-oak, aleppo-pine, juniper, oak | gnarled |
| 005 | Summer-green broadleaf mixed forest | temperate, mountain | oakwood, beechwood, mixed, maplewood, linden-elm, chestnut-grove, mixed-open, mixed-ecotone | 0.44–0.66 | 0.46–0.76 | 0.00–0.63 | 2 | oak, beech, ash, maple, linden, elm, hornbeam | dome |
| 006 | Pure beech forest | temperate, mountain | beechwood, mixed, hillside | 0.38–0.60 | 0.48–0.76 | 0.00–0.70 | 4 | beech, oak, ash, maple, hornbeam | dome |
| 007 | Oak-hornbeam forest | temperate, coastal | linden-elm, mixed, coppice-with-standards, mixed-open | 0.46–0.65 | 0.54–0.78 | 0.00–0.52 | 5 | oak, hornbeam, linden, hazel, maple, elm | dome |
| 008 | Floodplain forest | temperate, coastal, swamp | alluvial, mixed-alluvial, swamp-carr, tropical-floodplain | 0.40–0.70 | 0.72–0.97 | 0.00–0.52 | 9 | willow, alder, ash, oak, elm, birch | airy |
| 009 | Carr forest | swamp, temperate | swamp-carr | 0.36–0.60 | 0.78–1.00 | 0.00–0.48 | 10 | alder, willow, birch, ash, oak | airy |
| 010 | Bog forest | taiga, snow, temperate, mountain | wet-conifer, pine-heath, taiga-spruce, taiga-mixed, taiga-pine, taiga-birch, pinewood, subalpine-scrub | 0.18–0.55 | 0.72–1.00 | 0.00–0.82 | 9 | pine, birch, spruce, dwarf-pine, juniper | gnarled |
| 011 | Pine-birch forest | temperate, taiga, snow | pine-heath, pinewood, birchwood, mixed-open, taiga-pine | 0.30–0.60 | 0.28–0.58 | 0.00–0.72 | 4 | pine, birch, juniper, oak, rowan | airy |
| 012 | Spruce-fir forest | mountain, taiga, temperate | sprucewood, firwood, mixed-conifer, mountain-conifer | 0.26–0.56 | 0.55–0.84 | 0.18–0.86 | 6 | spruce, fir, beech, maple, rowan, birch | spire |
| 013 | Larch forest | taiga, snow, mountain | larchwood, taiga-larch, mountain-conifer, mixed-conifer | 0.22–0.54 | 0.32–0.68 | 0.18–0.86 | 6 | larch, pine, spruce, birch, juniper | airy |
| 014 | Mountain mixed forest | mountain, temperate | mixed-montane, mixed-conifer, mixed-fir-beech-maple, hillside, selection-forest | 0.28–0.62 | 0.44–0.80 | 0.42–0.90 | 5 | beech, fir, spruce, maple, rowan, birch | layered |
| 015 | Subalpine forest | mountain, snow, taiga | subalpine-scrub, mountain-conifer, taiga-larch, larchwood | 0.08–0.48 | 0.28–0.82 | 0.72–1.00 | 8 | juniper, pine, larch, spruce, dwarf-pine, birch | krummholz |
| 016 | Coastal redwood forest | coastal | sprucewood, firwood, mixed-conifer, mixed-fir-beech-maple, beechwood, oakwood, mixed, pinewood | 0.47–0.62 | 0.66–0.80 | 0.22–0.55 | 8 | redwood, sitka, hemlock, nothofagus, treefern | column |
| 017 | Pacific rainforest | coastal | sprucewood, firwood, mixed-conifer, wet-conifer | 0.38–0.54 | 0.64–0.84 | 0.00–0.66 | 7 | sitka, hemlock, redwood, nothofagus, treefern | emergent |
| 018 | Eucalyptus forest | savanna, coastal | savanna-woodland, oakwood, pinewood | 0.62–0.86 | 0.26–0.41 | 0.00–0.72 | 6 | eucalyptus, aleppo-pine, acacia, ironwood, juniper | airy |
| 019 | Acacia woodland | savanna | savanna-woodland, mixed-open | 0.55–0.86 | 0.30–0.56 | 0.00–0.76 | 4 | acacia, camelthorn, marula, fever-tree, baobab | umbrella |
| 020 | Miombo woodland | savanna | savanna-woodland, mixed-open | 0.52–0.82 | 0.48–0.64 | 0.00–0.72 | 5 | miombo, acacia, marula, baobab, fever-tree | umbrella |
| 021 | Baobab woodland | savanna | savanna-woodland | 0.55–0.92 | 0.24–0.46 | 0.40–0.78 | 6 | baobab, marula, camelthorn, acacia, fever-tree | baobab |
| 022 | Thornscrub | savanna | savanna-woodland | 0.55–0.96 | 0.06–0.40 | 0.00–0.46 | 7 | acacia, camelthorn, baobab, marula, juniper | thorn |
| 023 | Gallery forest | savanna | savanna-woodland, alluvial, mixed-alluvial, tropical-riverbank | 0.48–0.88 | 0.62–0.92 | 0.00–0.50 | 9 | willow, alder, fever-tree, acacia, fig, ash | corridor |
| 024 | Mangrove forest | tropical | tropical-swamp, tropical-floodplain, tropical-riverbank, tropical-palm-grove | 0.62–0.92 | 0.58–1.00 | 0.00–0.44 | 10 | mangrove, palm, fig, balsa, bamboo | stilt |
| 025 | Bamboo forest | tropical | tropical-bamboo, tropical-secondary, tropical-gap, tropical-plantation | 0.58–0.88 | 0.68–0.96 | 0.05–0.66 | 8 | bamboo, balsa, fig, palm, teak | bamboo |
| 026 | Teak forest | tropical | tropical-monsoon, tropical-canopy, tropical-secondary | 0.60–0.88 | 0.56–0.66 | 0.05–0.66 | 6 | teak, sal, bamboo, fig, ironwood | large-leaf |
| 027 | Sal forest | tropical | tropical-monsoon, tropical-secondary, tropical-gap | 0.60–0.90 | 0.46–0.58 | 0.05–0.70 | 7 | sal, teak, bamboo, acacia, ironwood | large-leaf |
| 028 | Dipterocarp forest | tropical | tropical-emergent, tropical-canopy, tropical-ancient, tropical-montane | 0.64–0.92 | 0.76–1.00 | 0.00–0.72 | 9 | dipterocarp, ironwood, rosewood, fig, bamboo, palm | emergent |
| 029 | Laurel forest | coastal, mountain, tropical | beechwood, mixed-montane, tropical-montane, hillside, mixed-fir-beech-maple | 0.46–0.68 | 0.64–0.88 | 0.55–0.88 | 6 | laurel, nothofagus, beech, oak, podocarpus, treefern | dome |
| 030 | Monsoon forest | tropical | tropical-monsoon, tropical-secondary, tropical-canopy | 0.60–0.90 | 0.64–0.78 | 0.05–0.72 | 5 | teak, sal, bamboo, fig, ironwood, dipterocarp | layered |
| 031 | Coastal cloud forest | coastal | beechwood, oakwood, mixed, pinewood, hillside | 0.42–0.56 | 0.60–0.70 | 0.00–0.72 | 6 | beech, oak, pine, birch, rowan, hazel | fog-column |
| 032 | Montane cloud forest | mountain | mixed-montane, mixed-conifer, mountain-conifer | 0.26–0.50 | 0.70–0.94 | 0.50–0.90 | 7 | nothofagus, podocarpus, treefern, beech, laurel, maple | cloud-layered |
| 033 | Lowland dipterocarp forest | tropical | tropical-emergent, tropical-canopy, tropical-ancient | 0.72–0.90 | 0.82–0.94 | 0.32–0.46 | 10 | dipterocarp, ironwood, fig, rosewood, palm | emergent-giant |
| 034 | Peat forest | taiga, snow, mountain | wet-conifer, taiga-mixed, taiga-birch, taiga-spruce, pine-heath, swamp-carr | 0.10–0.26 | 0.78–0.86 | 0.30–0.86 | 10 | pine, birch, spruce, dwarf-pine, juniper | stunted-bog |
| 035 | Blackwater flood forest | tropical | tropical-floodplain, tropical-swamp, tropical-riverbank | 0.72–0.90 | 0.90–1.00 | 0.40–0.54 | 11 | palm, fig, mangrove, balsa, bamboo | blackwater |
| 036 | Whitewater floodplain forest | tropical | tropical-floodplain, tropical-riverbank | 0.72–0.90 | 0.78–0.90 | 0.40–0.54 | 11.5 | kapok, fig, balsa, palm, bamboo, cacao | sediment-fan |
| 037 | Delta mangrove | tropical | tropical-swamp, tropical-floodplain, tropical-riverbank | 0.70–0.92 | 0.80–1.00 | 0.30–0.36 | 13 | mangrove, palm, fig, bamboo | delta-stilt |
| 038 | Lagoon mangrove | tropical | tropical-swamp, tropical-floodplain | 0.70–0.92 | 0.76–0.98 | 0.36–0.40 | 12 | mangrove, palm, fig, balsa | lagoon-stilt |
| 039 | Cold-slope forest | mountain | mixed-montane, mixed-conifer | 0.12–0.23 | 0.52–0.70 | 0.48–0.74 | 7 | beech, fir, spruce, maple, rowan, birch | north-slope |
| 040 | Rain-shadow forest | coastal, temperate | pinewood, oakwood, mixed-open, chestnut-grove | 0.48–0.62 | 0.42–0.56 | 0.30–0.74 | 7 | pine, juniper, oak, holm-oak, aleppo-pine, hazel | rain-shadow |
| 041 | Steppe forest | temperate, coastal | pine-heath, oakwood, mixed-open, pinewood, mixed-ecotone | 0.46–0.60 | 0.38–0.46 | 0.52–0.78 | 6 | oak, pine, birch, hazel, juniper, rowan | parkland |
| 042 | Semi-desert forest island | savanna | savanna-woodland | 0.68–0.84 | 0.42–0.47 | 0.32–0.72 | 8 | acacia, juniper, camelthorn, baobab, marula | island |
| 043 | Oasis forest | savanna | savanna-woodland | 0.68–0.84 | 0.60–0.72 | 0.30–0.48 | 10 | palm, fig, acacia, tamarisk, willow | oasis-fan |
| 044 | Volcanic ash forest | tropical | tropical-montane | 0.66–0.82 | 0.72–0.90 | 0.72–0.92 | 7 | treefern, fig, laurel, cacao, balsa, bamboo | ash-cone |
| 045 | Serpentine forest | mountain | mixed-conifer, mixed-montane, pinewood | 0.18–0.32 | 0.39–0.46 | 0.48–0.74 | 7 | pine, juniper, oak, laurel, ironwood, rowan | serpentine |
| 046 | Limestone forest | coastal, mountain | mixed-montane, hillside, oakwood, beechwood | 0.24–0.34 | 0.56–0.66 | 0.48–0.72 | 7 | laurel, oak, hornbeam, fig, ash, hazel | karst |
| 047 | Dune pine forest | coastal | pinewood, pine-heath, oakwood, mixed-open | 0.49–0.64 | 0.43–0.49 | 0.30–0.58 | 8 | pine, juniper, birch, oak, tamarisk | dune-pine |
| 048 | Salt-soil forest | coastal | oakwood, chestnut-grove, pinewood, mixed-open | 0.54–0.68 | 0.53–0.64 | 0.30–0.62 | 7 | tamarisk, oak, ash, willow, juniper | salt-flat |
| 049 | Gravel floodplain forest | mountain | mixed-alluvial | 0.22–0.34 | 0.64–0.80 | 0.32–0.54 | 9 | alder, willow, ash, poplar, elm, birch | gravel-bar |
| 050 | Loess forest | temperate | linden-elm, maplewood, mixed | 0.46–0.60 | 0.45–0.50 | 0.52–0.76 | 6 | oak, linden, hornbeam, ash, maple, hazel | loess-dome |
| 051 | Clay-soil oak forest | temperate | maplewood, oakwood, linden-elm, mixed | 0.48–0.60 | 0.57–0.64 | 0.52–0.76 | 6 | oak, hornbeam, ash, maple, elm, hazel | clay-oak |
| 052 | Bog birch forest | taiga, snow | taiga-birch, taiga-mixed, wet-conifer, pine-heath, swamp-carr | 0.10–0.21 | 0.70–0.80 | 0.30–0.78 | 10 | birch, pine, alder, willow, dwarf-pine | bog-birch |
| 053 | Alder carr | swamp, temperate | swamp-carr | 0.38–0.58 | 0.84–0.96 | 0.30–0.56 | 11 | alder, willow, birch, ash, oak | alder-carr |
| 054 | Willow grove | coastal, temperate | alluvial, mixed-alluvial | 0.48–0.62 | 0.62–0.72 | 0.30–0.66 | 10 | willow, alder, poplar, ash, birch | willow-grove |
| 055 | Ash-elm floodplain forest | coastal, temperate | alluvial, mixed-alluvial, linden-elm | 0.50–0.62 | 0.72–0.82 | 0.30–0.66 | 10 | ash, elm, oak, alder, poplar, maple | ash-elm |
| 056 | Poplar forest | coastal, temperate | alluvial, mixed-alluvial | 0.48–0.62 | 0.72–0.76 | 0.30–0.66 | 10 | poplar, willow, alder, ash, birch | poplar-column |
| 057 | Hazel coppice forest | temperate | coppice-with-standards, mixed-open, mixed, maplewood | 0.46–0.60 | 0.51–0.56 | 0.52–0.72 | 6 | hazel, oak, hornbeam, rowan, birch, maple | hazel-scrub |
| 058 | Juniper heath | mountain | subalpine-scrub, mixed-conifer, mixed-montane | 0.24–0.36 | 0.39–0.47 | 0.76–0.92 | 9 | juniper, pine, oak, birch, rowan, hazel | juniper-heath |
| 059 | Dwarf-pine krummholz | mountain, snow | subalpine-scrub, mountain-conifer | 0.08–0.16 | 0.45–0.62 | 0.82–0.94 | 9 | dwarf-pine, pine, juniper, birch, rowan, larch | krummholz-dwarf |
| 060 | Treeline pioneer forest | mountain, snow, tundra | subalpine-scrub, mixed-conifer, larchwood | 0.16–0.24 | 0.55–0.72 | 0.78–0.94 | 9.5 | rowan, birch, dwarf-pine, willow, juniper, larch | treeline-pioneer |

### 10.2 Effect per type

| ID | Type | Timber yield | Regeneration | Fire risk | Fauna | Forage | Work | Flood | Goods |
|---|---|---|---|---|---|---|---|---|---|
| 001 | Boreal conifer forest / taiga | 106% | 68% | +2% | 92% | 96% | 90% | +0% | spruce-cones, pine-cones, resin, blueberries, lingonberries, mushrooms, lichen, game, timber, firewood |
| 002 | Temperate rainforest | 112% | 112% | -4% | 118% | 114% | 86% | +20% | mushrooms, herbs, lichen, moss, timber, firewood, game |
| 003 | Atlantic cloud forest | 92% | 90% | -2% | 108% | 108% | 90% | +12% | mushrooms, lichen, moss, herbs, honey, timber, firewood |
| 004 | Mediterranean sclerophyll forest | 84% | 72% | +16% | 94% | 108% | 96% | +0% | acorns, bark, pine-cones, resin, honey, herbs, timber, firewood |
| 005 | Summer-green broadleaf mixed forest | 100% | 100% | +0% | 105% | 108% | 100% | +0% | acorns, beechnuts, mushrooms, honey, herbs, game, timber, firewood |
| 006 | Pure beech forest | 108% | 96% | -1% | 92% | 94% | 102% | +0% | beechnuts, mushrooms, porcini, game, timber, firewood |
| 007 | Oak-hornbeam forest | 102% | 108% | +0% | 106% | 110% | 104% | +0% | acorns, hazelnuts, mushrooms, herbs, game, timber, firewood |
| 008 | Floodplain forest | 94% | 96% | -3% | 114% | 112% | 88% | +70% | willow-withies, herbs, mushrooms, honey, game, river-fish, timber, firewood |
| 009 | Carr forest | 86% | 82% | -5% | 116% | 100% | 82% | +85% | alder-timber, willow-withies, sphagnum, bog-herb, game, firewood, timber |
| 010 | Bog forest | 62% | 42% | +6% | 112% | 106% | 74% | +90% | pine-cones, blueberries, lingonberries, cloudberry, sphagnum, peat, timber, firewood |
| 011 | Pine-birch forest | 86% | 116% | +8% | 100% | 112% | 106% | +0% | pine-cones, birch-sap, blueberries, lingonberries, lichen, mushrooms, timber, firewood |
| 012 | Spruce-fir forest | 118% | 78% | -1% | 98% | 94% | 88% | +0% | spruce-cones, fir-cones, resin, mushrooms, lichen, game, timber, firewood |
| 013 | Larch forest | 98% | 104% | +4% | 98% | 108% | 104% | +0% | larch-timber, larch-cones, resin, mushrooms, blueberries, herbs, timber, firewood |
| 014 | Mountain mixed forest | 110% | 92% | -2% | 110% | 104% | 94% | +0% | mushrooms, herbs, game, rowan-berries, resin, timber, firewood |
| 015 | Subalpine forest | 60% | 58% | +0% | 90% | 92% | 78% | +0% | juniper-berries, pine-cones, larch-cones, lichen, herbs, resin, timber, firewood |
| 016 | Coastal redwood forest | 134% | 82% | -2% | 112% | 98% | 90% | +10% | resin, mushrooms, lichen, herbs, timber, firewood |
| 017 | Pacific rainforest | 120% | 100% | -4% | 116% | 108% | 86% | +16% | resin, mushrooms, lichen, herbs, game, timber, firewood |
| 018 | Eucalyptus forest | 106% | 124% | +18% | 92% | 106% | 102% | +0% | resin, honey, herbs, timber, firewood, charcoal |
| 019 | Acacia woodland | 78% | 100% | +10% | 112% | 114% | 98% | +0% | gum-arabic, marula-fruit, honey, game, timber, firewood |
| 020 | Miombo woodland | 82% | 108% | +12% | 108% | 116% | 96% | +0% | honey, mushrooms, game, marula-fruit, timber, firewood |
| 021 | Baobab woodland | 72% | 72% | +8% | 114% | 110% | 92% | +0% | baobab-fruit, baobab-fibre, marula-fruit, game, timber, firewood |
| 022 | Thornscrub | 56% | 66% | +6% | 84% | 100% | 90% | +0% | thorn-branches, gum-arabic, game, firewood, timber |
| 023 | Gallery forest | 92% | 122% | -5% | 120% | 116% | 94% | +60% | willow-withies, river-fish, honey, game, herbs, timber, firewood |
| 024 | Mangrove forest | 78% | 94% | -6% | 124% | 120% | 78% | +100% | mangrove-timber, shellfish, salt, fish, reed, timber, firewood |
| 025 | Bamboo forest | 90% | 132% | +2% | 96% | 118% | 90% | +0% | bamboo, bamboo-shoots, rattan, herbs, timber, firewood |
| 026 | Teak forest | 126% | 90% | +6% | 98% | 100% | 100% | +0% | honey, mushrooms, herbs, timber, firewood, charcoal |
| 027 | Sal forest | 112% | 98% | +12% | 106% | 108% | 102% | +0% | resin, honey, herbs, game, timber, firewood |
| 028 | Dipterocarp forest | 116% | 104% | -4% | 126% | 114% | 84% | +10% | resin, rattan, mushrooms, herbs, timber, firewood |
| 029 | Laurel forest | 90% | 102% | -2% | 114% | 112% | 92% | +10% | herbs, honey, mushrooms, lichen, timber, firewood |
| 030 | Monsoon forest | 104% | 112% | +6% | 108% | 108% | 96% | +0% | bamboo, bamboo-shoots, honey, mushrooms, herbs, timber, firewood |
| 031 | Coastal cloud forest | 90% | 98% | -3% | 112% | 110% | 88% | +15% | mushrooms, lichen, moss, herbs, honey, timber, firewood |
| 032 | Montane cloud forest | 102% | 106% | -5% | 118% | 112% | 84% | +18% | mushrooms, moss, lichen, herbs, treefern-timber, timber, firewood |
| 033 | Lowland dipterocarp forest | 122% | 108% | -4% | 130% | 112% | 82% | +8% | dipterocarp-timber, resin, rattan, mushrooms, herbs, timber, firewood |
| 034 | Peat forest | 58% | 40% | +4% | 114% | 102% | 70% | +95% | peat, pine-cones, cloudberry, sphagnum, bog-cranberry, timber, firewood |
| 035 | Blackwater flood forest | 72% | 88% | -6% | 126% | 92% | 74% | +120% | river-fish, kapok-fibre, herbs, mushrooms, timber, firewood |
| 036 | Whitewater floodplain forest | 92% | 126% | -5% | 122% | 118% | 94% | +110% | kapok-fibre, cacao-pods, river-fish, herbs, game, timber, firewood |
| 037 | Delta mangrove | 76% | 100% | -6% | 128% | 116% | 78% | +115% | mangrove-timber, shellfish, crab, fish, salt, reed, timber, firewood |
| 038 | Lagoon mangrove | 74% | 96% | -5% | 126% | 114% | 76% | +110% | mangrove-timber, shellfish, crab, fish, salt, honey, timber, firewood |
| 039 | Cold-slope forest | 94% | 86% | -3% | 108% | 104% | 86% | +5% | mushrooms, lichen, moss, herbs, game, timber, firewood |
| 040 | Rain-shadow forest | 84% | 82% | +12% | 92% | 100% | 94% | +0% | pine-cones, resin, juniper-berries, herbs, game, timber, firewood |
| 041 | Steppe forest | 80% | 96% | +10% | 108% | 114% | 98% | +0% | acorns, hazelnuts, mushrooms, herbs, game, timber, firewood |
| 042 | Semi-desert forest island | 52% | 62% | +8% | 82% | 96% | 88% | +0% | gum-arabic, thorn-branches, game, firewood, timber |
| 043 | Oasis forest | 68% | 134% | -4% | 124% | 130% | 90% | +35% | dates, figs, palm-oil, honey, herbs, timber, firewood |
| 044 | Volcanic ash forest | 112% | 122% | +2% | 116% | 120% | 96% | +5% | treefern-timber, cacao-pods, mushrooms, herbs, game, timber, firewood |
| 045 | Serpentine forest | 62% | 70% | +4% | 88% | 104% | 80% | +0% | pine-cones, serpentine-stone, herbs, lichen, timber, firewood |
| 046 | Limestone forest | 88% | 82% | -4% | 112% | 108% | 86% | +20% | limestone, mushrooms, herbs, honey, game, timber, firewood |
| 047 | Dune pine forest | 78% | 106% | +8% | 94% | 100% | 92% | +25% | pine-cones, resin, dune-grass, herbs, timber, firewood |
| 048 | Salt-soil forest | 66% | 76% | +2% | 90% | 98% | 84% | +30% | tamarisk-timber, salt, herbs, honey, firewood, timber |
| 049 | Gravel floodplain forest | 90% | 118% | -5% | 114% | 110% | 90% | +80% | alder-timber, willow-withies, river-fish, herbs, game, timber, firewood |
| 050 | Loess forest | 104% | 100% | -1% | 106% | 112% | 100% | +0% | acorns, hazelnuts, mushrooms, honey, herbs, game, timber, firewood |
| 051 | Clay-soil oak forest | 98% | 90% | -2% | 104% | 100% | 92% | +40% | acorns, mushrooms, herbs, clay, game, timber, firewood |
| 052 | Bog birch forest | 60% | 50% | +3% | 116% | 108% | 74% | +90% | birch-sap, peat, cloudberry, mushrooms, firewood, timber |
| 053 | Alder carr | 78% | 80% | -6% | 120% | 100% | 78% | +105% | alder-timber, willow-withies, sphagnum, bog-herb, fish, firewood, timber |
| 054 | Willow grove | 70% | 116% | -5% | 118% | 112% | 86% | +90% | willow-withies, herbs, honey, river-fish, game, timber, firewood |
| 055 | Ash-elm floodplain forest | 100% | 110% | -4% | 120% | 108% | 92% | +85% | ash-timber, elm-timber, mushrooms, herbs, game, timber, firewood |
| 056 | Poplar forest | 86% | 138% | -3% | 110% | 106% | 94% | +75% | poplar-timber, willow-withies, herbs, honey, timber, firewood |
| 057 | Hazel coppice forest | 56% | 120% | +2% | 110% | 122% | 88% | +0% | hazelnuts, acorns, mushrooms, herbs, game, timber, firewood |
| 058 | Juniper heath | 52% | 68% | +10% | 96% | 102% | 82% | +0% | juniper-berries, mushrooms, herbs, game, firewood, timber |
| 059 | Dwarf-pine krummholz | 54% | 54% | +2% | 94% | 96% | 76% | +0% | juniper-berries, pine-cones, lichen, herbs, firewood, timber |
| 060 | Treeline pioneer forest | 52% | 46% | +0% | 90% | 94% | 72% | +0% | rowan-berries, birch-sap, lichen, herbs, game, timber, firewood |

### 10.3 Ground palette per type

| ID | Type | Palette |
|---|---|---|
| 001 | Boreal conifer forest / taiga | #4b3e2b #635036 #78613f #3d4a35 #8a744b |
| 002 | Temperate rainforest | #33452d #425b34 #566b3d #293b28 #66744b |
| 003 | Atlantic cloud forest | #40503b #53654a #68735a #354434 #747d64 |
| 004 | Mediterranean sclerophyll forest | #7a6546 #93764e #a88b5e #66543d #b59b6e |
| 005 | Summer-green broadleaf mixed forest | #4d6338 #6f763d #57452e #7a5b36 #647b40 |
| 006 | Pure beech forest | #5a5338 #756a42 #8b7b4c #48432f #9a8958 |
| 007 | Oak-hornbeam forest | #4d6337 #6c743c #594a2f #7b5f39 #657b41 |
| 008 | Floodplain forest | #3f5236 #587042 #6a6a3d #30432f #7b7b4b |
| 009 | Carr forest | #35452f #4a5d39 #5d6040 #29382b #6b6b4a |
| 010 | Bog forest | #3e4432 #54583b #676746 #31362a #757652 |
| 011 | Pine-birch forest | #6a5a3e #84704b #9a8459 #564932 #aa9468 |
| 012 | Spruce-fir forest | #3f3c2d #55503a #6a6043 #343529 #776b4d |
| 013 | Larch forest | #5d5136 #756641 #8c794c #4a432f #a18c5b |
| 014 | Mountain mixed forest | #435032 #5b6740 #6f754d #35432e #7e855c |
| 015 | Subalpine forest | #5c5c45 #747251 #89855d #484b39 #9a9469 |
| 016 | Coastal redwood forest | #4a3a2b #624d36 #786044 #352d24 #8a7051 |
| 017 | Pacific rainforest | #33432e #465a37 #596a41 #283628 #6b7650 |
| 018 | Eucalyptus forest | #8a7452 #a58a61 #b89d73 #725f44 #c5ad84 |
| 019 | Acacia woodland | #8a7444 #a38a52 #b89c61 #705e3a #c4aa70 |
| 020 | Miombo woodland | #7d6d45 #957e51 #aa9160 #655838 #b9a06d |
| 021 | Baobab woodland | #92784a #a88d58 #bd9f66 #77603c #c9ae78 |
| 022 | Thornscrub | #9a7d4d #af9159 #c2a466 #7d653f #cdb37a |
| 023 | Gallery forest | #435c35 #5c7442 #6f7d4a #32452f #81905b |
| 024 | Mangrove forest | #34543a #456b45 #587b4d #294530 #6b8a59 |
| 025 | Bamboo forest | #3c5d33 #517545 #657f4d #2e4a2c #788f5e |
| 026 | Teak forest | #4b6234 #627548 #777c4f #3a4c2d #8a8b5d |
| 027 | Sal forest | #5c6536 #747b45 #888a50 #48502e #9a9b60 |
| 028 | Dipterocarp forest | #2f4f30 #42653b #557546 #263f28 #687f55 |
| 029 | Laurel forest | #3b5335 #506b3e #647a49 #2e452d #778c5b |
| 030 | Monsoon forest | #3f6136 #557844 #6b824d #304b2e #7d905b |
| 031 | Coastal cloud forest | #3d4f47 #51655a #667768 #2f403a #7d8a78 |
| 032 | Montane cloud forest | #355147 #48685a #5d7a67 #2a423a #73907a |
| 033 | Lowland dipterocarp forest | #244f2e #37683c #4d7b48 #1c4026 #638c58 |
| 034 | Peat forest | #3b3c2c #50513a #666446 #2e3024 #797653 |
| 035 | Blackwater flood forest | #2e4638 #405b48 #556b55 #24382e #6a7d64 |
| 036 | Whitewater floodplain forest | #33583a #4a7148 #628857 #28472f #7a9b68 |
| 037 | Delta mangrove | #2e4d38 #406746 #547d55 #253e2e #688f63 |
| 038 | Lagoon mangrove | #31513b #446c49 #587f57 #274231 #6c9165 |
| 039 | Cold-slope forest | #3d4b3a #52634b #67765a #303d2f #7c8a6d |
| 040 | Rain-shadow forest | #6b5d3f #82724d #99875c #574b34 #ac9a6d |
| 041 | Steppe forest | #5f6238 #777a49 #8d8c58 #4b4d2d #a19f6c |
| 042 | Semi-desert forest island | #8a7648 #a28c56 #b7a064 #73613c #c6b078 |
| 043 | Oasis forest | #4c6b38 #657f45 #7d9454 #3c562d #91a568 |
| 044 | Volcanic ash forest | #3f5a36 #557347 #6b8957 #31472c #809c68 |
| 045 | Serpentine forest | #55604a #6c7660 #838c74 #434d3a #98a187 |
| 046 | Limestone forest | #5b5b48 #72715c #89876f #484838 #9d9b83 |
| 047 | Dune pine forest | #7a6844 #927d53 #a89265 #625238 #bba676 |
| 048 | Salt-soil forest | #666246 #7e7958 #948d69 #514e38 #a8a07b |
| 049 | Gravel floodplain forest | #4a5642 #5f6d51 #747f60 #3b4535 #899275 |
| 050 | Loess forest | #5a5636 #716c44 #888153 #48452c #9d9565 |
| 051 | Clay-soil oak forest | #46583a #5b7048 #718557 #37472e #859967 |
| 052 | Bog birch forest | #4a4d35 #5f6343 #757752 #3b3e2b #898b61 |
| 053 | Alder carr | #354631 #495c3e #5d704b #293828 #71835a |
| 054 | Willow grove | #4c6238 #627947 #788d55 #3c4f2d #8da168 |
| 055 | Ash-elm floodplain forest | #3e5634 #536d41 #687f4e #31452b #7d9260 |
| 056 | Poplar forest | #4f6f39 #668647 #7d9b56 #3f5b2d #92ae68 |
| 057 | Hazel coppice forest | #59663a #707c48 #868f56 #47522e #9ba367 |
| 058 | Juniper heath | #5d5d42 #747352 #8a8862 #4a4a36 #9f9c74 |
| 059 | Dwarf-pine krummholz | #4f5841 #646d50 #798160 #3f4734 #8d9572 |
| 060 | Treeline pioneer forest | #555c45 #6a7054 #7f8465 #444a38 #939776 |

### 10.4 Character, signature good and season per type

The table is read from `REGIONAL_FOREST_CHARACTER`. The signature good is always part of the typical goods list and registered in the ledger; in its season the gathering visit pays +1 unit.

| ID | Type | Field traits | Signature good | Season |
|---|---|---|---|---|
| 001 | Boreal conifer forest | long snow cover, peat pockets, slow regeneration | Resin | Summer |
| 002 | Temperate rainforest | year-round rain, giant crowns, mossy floors | Mushrooms | Autumn |
| 003 | Atlantic cloud forest | wind-sheared crowns, fog drip, lichen-draped bark | Moss | Spring |
| 004 | Mediterranean sclerophyll forest | summer drought, leathery leaves, fire-adapted | Bark | Summer |
| 005 | Summer-green broadleaf mixed forest | deep brown earth, four full seasons, rich mast years | Acorns | Autumn |
| 006 | Pure beech forest | smooth grey trunks, copper leaf litter, open winter light | Beechnuts | Autumn |
| 007 | Oak-hornbeam forest | coppice stools, dense hazel understorey, rich loam | Hazelnuts | Autumn |
| 008 | Floodplain forest | annual floods, fresh sediment, oxbow pools | Willow withies | Winter |
| 009 | Carr forest | standing water, black mud, alder roots | Sphagnum moss | Summer |
| 010 | Bog forest | deep peat, acid water, stunted pines | Peat | Summer |
| 011 | Pine-birch forest | poor sand, heather and lichen, fire-prone | Birch sap | Spring |
| 012 | Spruce-fir forest | dark spruce, mossy deadwood, long snow | Resin | Summer |
| 013 | Larch forest | gold autumn needles, open light, deep roots | Larch cones | Autumn |
| 014 | Mountain mixed forest | layered altitudes, beech and fir, fresh slopes | Mushrooms | Autumn |
| 015 | Subalpine forest | wind-bent scrub, short summer, snow load | Juniper berries | Autumn |
| 016 | Coastal redwood forest | red giants, coastal fog, fern understorey | Resin | Summer |
| 017 | Pacific rainforest | sitka spruce, hemlock shade, enormous biomass | Lichen | Winter |
| 018 | Eucalyptus forest | smooth pale bark, fire regrowth, dry summer | Honey | Summer |
| 019 | Acacia woodland | flat acacia crowns, thorn and gum, dry season | Gum arabic | Winter |
| 020 | Miombo woodland | brachystegia crowns, fire ecology, miombo mast | Mushrooms | Autumn |
| 021 | Baobab woodland | barrel trunks, hot dry air, marula fruit | Baobab fruit | Autumn |
| 022 | Thornscrub | thornbush, stony ground, thin shade | Thorn branches | Summer |
| 023 | Gallery forest | river corridor, fever trees, dryland green | River fish | Summer |
| 024 | Mangrove forest | stilt roots, brackish tide, coastal shield | Shellfish | Summer |
| 025 | Bamboo forest | hollow culms, fast rhizomes, mass flowering | Bamboo shoots | Spring |
| 026 | Teak forest | large leaves, valuable boles, monsoon drought | Honey | Spring |
| 027 | Sal forest | sal crowns, leaf fall, fire scars | Resin | Summer |
| 028 | Dipterocarp forest | emergent giants, buttress roots, mast years | Rattan | Summer |
| 029 | Laurel forest | leathery laurel, cloud belt, mossy trunks | Herbs | Spring |
| 030 | Monsoon forest | teak and bamboo, monsoon rhythm, leaf flush | Giant bamboo | Summer |
| 031 | Coastal cloud forest | salt-laden fog, wind-sheared crowns, mossy bark | Moss | Spring |
| 032 | Montane cloud forest | cloud forest, short mossy trunks, tree ferns | Lichen | Winter |
| 033 | Lowland dipterocarp forest | giant emergents, closed dark canopy, dipterocarp mast | Rattan | Summer |
| 034 | Peat forest | deep peat, very slow decay, black water | Peat | Summer |
| 035 | Blackwater floodplain | tea-brown water, nutrient-poor, flood pulse | River fish | Summer |
| 036 | Whitewater floodplain | rich sediment, fast growth, white water | Cacao pods | Autumn |
| 037 | Delta mangrove | braided channels, brackish tide, mud banks | Crabs | Summer |
| 038 | Lagoon mangrove | calm lagoon, tidal flooding, salt pans behind | Shellfish | Summer |
| 039 | Cold-slope forest | cool north slope, deep moss, late snow | Mushrooms | Autumn |
| 040 | Rain-shadow forest | little rain, open pine, dry ridges | Juniper berries | Autumn |
| 041 | Steppe forest | grass between trunks, woodland edge, parkland | Hazelnuts | Autumn |
| 042 | Semi-desert forest island | isolated wet island, arid surround, fragile cover | Gum arabic | Summer |
| 043 | Oasis forest | groundwater, date palms, shade in dryland | Dates | Summer |
| 044 | Volcanic ash forest | young ash soil, very fertile, fast juvenile growth | Cacao pods | Autumn |
| 045 | Serpentine forest | toxic metals, stunted endemics, bare rock | Serpentine Stone | Summer |
| 046 | Limestone forest | karst and caves, thin soil, hidden water | Limestone | Summer |
| 047 | Dune pine forest | moving dunes, deep pine roots, brittle grass | Dune Grass | Summer |
| 048 | Salt-soil forest | saline soil, halophile trees, sparse herbs | Salt | Summer |
| 049 | Gravel floodplain forest | gravel bars, shifting water, narrow riparian belt | River fish | Spring |
| 050 | Loess forest | wind-blown loess, deep fertile soil, fast youth growth | Hazelnuts | Autumn |
| 051 | Clay-soil oak forest | heavy clay, winter waterlogging, summer cracking | Clay | Summer |
| 052 | Bog birch forest | bog edge, crooked birches, high water table | Cloudberries | Summer |
| 053 | Alder carr | alder carr, black silt, open water holes | Sphagnum moss | Summer |
| 054 | Willow grove | low willow bank, flexible rods, fast coppice | Willow withies | Winter |
| 055 | Ash-elm floodplain | great river plain, tall ash and elm, long flood rhythm | Mushrooms | Autumn |
| 056 | Poplar forest | fast juvenile growth, slender boles, fresh alluvium | Honey | Summer |
| 057 | Hazel coppice forest | multi-stemmed hazel, bright understorey, nut harvest | Hazelnuts | Autumn |
| 058 | Juniper heath | open heath, scattered tree islands, grazed and burned | Juniper berries | Autumn |
| 059 | Dwarf-pine krummholz | wind-shaped krummholz, low tangled crowns, treeline | Juniper berries | Autumn |
| 060 | Treeline pioneer forest | tough pioneers, slow growth, wind and frost | Rowan berries | Autumn |

## 11. Regional timber economy (3.56.0)

The 18 timber sorts are not display trophies. They run through the same four stages as the old timber chains: harvest → store → recipe → market.

### 11.1 Harvest and storage chain

- **Lumber camp:** depending on the regional `timber`, the camp deposits 1 unit of the signature timber sort of its site every 4–6 production batches, provided `outputSpace` and the storage limit are free. The immutable regional share of the site is cached per seed + tile; `findNearestResourceNode()` stays unchanged, so the path needs no extra regional fields. The batch itself scales with `extractionFactor × regional timber (0.70–1.35)`.
- **Thinning:** `thinNearestForest()` takes up to 12 units, scales with the same regional timber factor and still converts only real stand.
- **Forester:** still delivers named forest goods. A named timber sort stays its own good; the generic `timber` becomes `logs` as before. `delivered.timber` counts both paths.
- **Timber yard:** accepts all 18 new sorts and keeps a target of 18 per sort. Old yards with the three previous filters are migrated on load to the full profile; real custom filters stay untouched.
- **Sawmill:** the old recipe stays exactly `2 logs → 2 planks + 1 firewood`. In addition the sawmill processes regional goods: `2 regional units → planks` (1–3 depending on density) `+ firewoodYield` (1). Regional goods are preferred when they lie at the sawmill; logs stay the fallback. Every fifth delivery requests regional goods, so the chain does not hang on an empty regional store.
- **Stock:** the sawmill batch consumes the goods through `consumeFromWarehouse` and writes `regionalTimberProduced`; no timber arises from nothing.

### 11.2 Market and prices

`regional-timber-market.js` reads the real warehouse stock and computes a seasonal base rate per sort:

- season factor `0.94 / 1.00 / 1.06 / 1.12` for spring, summer, autumn, winter;
- market factor from the existing timber price, capped at `0.8–1.5`;
- stock factor `1.12 − min(1, stock/60) × 0.18`, capped at `0.94–1.12`;
- `price = basePrice × season × market × stock`, rounded to two places.

The STORES tab shows all 18 rows with stock, rate and SELL button. A sale removes up to 5 units from real warehouses (only unreserved stock), books the movement in the goods book and writes the gold through `addResource`. Without stock there is no payout, only a reason. The market rows themselves create no stock and do not run per tick.

| Sort | Kind | Base price | Planks from 2 | Firewood |
|---|---|---:|---:|---:|
| Southern Beech Timber | Southern Beech | 4.1 G | 2 | 1 |
| Podocarp Timber | Podocarp | 3.9 G | 2 | 1 |
| Tree Fern Trunks | Tree Fern | 2.7 G | 1 | 1 |
| Redwood Timber | Coast Redwood | 4.8 G | 3 | 1 |
| Sitka Spruce Timber | Sitka Spruce | 4.4 G | 2 | 1 |
| Hemlock Timber | Western Hemlock | 4.2 G | 2 | 1 |
| Eucalyptus Timber | Eucalyptus | 4.2 G | 2 | 1 |
| Cork Oak Timber | Cork Oak | 3.9 G | 2 | 1 |
| Holm Oak Timber | Holm Oak | 3.8 G | 2 | 1 |
| Aleppo Pine Timber | Aleppo Pine | 3.5 G | 1 | 1 |
| Miombo Timber | Miombo | 3.8 G | 2 | 1 |
| Teak Timber | Teak | 5.3 G | 2 | 1 |
| Sal Timber | Sal | 5.0 G | 2 | 1 |
| Dipterocarp Timber | Dipterocarp | 5.1 G | 2 | 1 |
| Mangrove Timber | Mangrove | 4.3 G | 1 | 1 |
| Laurel Timber | Laurel | 3.7 G | 2 | 1 |
| Poplar Timber | Poplar | 3.6 G | 1 | 1 |
| Tamarisk Timber | Tamarisk | 3.2 G | 1 | 1 |

### 11.3 Save and compatibility

The goods lie at the end of the `GOODS` catalogue; old goods indices and recipes stay unchanged. Stocks are extended with empty slots on load. The timber-yard migration is idempotent. There is no new required field and no new save-schema step: a save with the old chains still loads, a save with regional goods keeps its stock.

## 12. Forest-type atlas

The FORESTS tab is the player catalogue of all 60 types. Every card shows:

- ID, short name, climate and priority;
- the ground palette as a colour strip;
- a bounded presence statement (`N SAMPLED · X%`, `N EDGE` or `NOT SURVEYED`);
- three field traits and the signature good with its season; in the running season it is highlighted as `IN SEASON`;
- expanded: profile, timber/regrowth/fire/wildlife/forage/work bars, signature timber with sawmill yield and current seasonal rate, and species and goods chips;
- since 3.67.0 additionally the shared data-model rows `MODEL`, `SOIL / WATER`, `DISTURBANCE` and `PERFORMANCE` from `js/world/forest-model.js`. They show stable ID and regional share, soil/pH/water, fire/storm/ice/flood with succession stage, and LOD, biodiversity, regeneration horizon and RNG stream. Details: [FOREST_DATA_MODEL.md](FOREST_DATA_MODEL.md).

The survey is deliberately a sample: at most 240 forest tiles, drawn deterministically from the realm, cached per seed/year/tick and 60 types. It counts primary type and transition tiles separately; `TRANSITION EDGES` is the sum of tiles that name a second type. It runs only when the tab opens or renders, not per frame. The displayed tile count is an orientation; the campaign report still delivers the exact type count. If a survey is missing (no running realm), the tab explains that instead of showing an empty card.

## 13. Regional building forms

`building-forms.js` derives a visible building tradition for dwellings and working buildings from climate, terrain and a stable building hash. The form is purely derived; it costs no save field and no extra simulation.

| Form | Accent | Insulation factor | Typical region |
|---|---|---:|---|
| Timber frame | half-timbering | 1.02 | temperate, coast |
| Log house | log construction | 1.05 | taiga, snow, mountain |
| Plank house | plank construction | 0.99 | dry tropics |
| Stilt house | stilt construction | 0.94 | tropics, swamp |
| Stone-footed house | stone base | 1.07 | Mediterranean, mountain, volcanic |
| Thatched house | thatched roof | 0.97 | savanna |
| Turf house | turf house | 1.09 | tundra |

The renderer uses the form for wall/roof colour, silhouette and a small accent (half-timbering, log joints, stilts, stone base, thatch, turf). The sprite cache is extended by the form ID; the form itself is held per building/site in a cache with 900 entries and cleared when the seed changes. `settlement.js` multiplies the hearth interval by the insulation factor: a turf house keeps a firewood load longer, a stilt house shorter. The form changes no footprint, no building cost and no recipe.
