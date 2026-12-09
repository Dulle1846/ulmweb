# Fauna, Ecology and Food Webs · 1.2.23.1.091–120

> **Status: implemented, deepened and wired as game mechanics (v3.67.0).**
> The 30 points run as one pure, derived `forest-fauna-ecology` layer over the
> existing `forestStandAt()` contract. There is no second map, no second forest
> simulator, no new save type and no extra per-frame loop. Every forest tile
> computes the same deterministic community from species, age, deadwood, water,
> edge, soil, management and season when it is read. Atlas, inspector,
> gathering, hunting, regrowth and the herd model read exactly this record.

## 1. Architecture

`js/world/forest-fauna-ecology.js` is a pure function. It imports only
`seasonalState()` and knows no game state, no entity and no render context. It
can therefore return the same value during world generation, in a test and in
the running game.

```js
forestFaunaEcologyFor(stand, {
  day,        // day in the 400-day year (default 150)
  climate,    // 'temperate', 'taiga', 'savannah', ...
  seed, x, y  // for deterministic cycles and corridors
});
```

The result contains, for each of the 30 points, its own named sub-record with a
stable ID (`1.2.23.1.091` to `1.2.23.1.120`), plus `foodWeb`, `indicators`,
`pressures`, `products`, `signals`, `community`, `headline` and `summary`. All
numbers are bounded (0–1, percent, kg/ha, m³, animals/100 ha, years) and are
never saved.

### Two projections, one truth

| Projection | Consumers | Cost | Purpose |
|---|---|---|---|
| `forestFaunaEcologyFor()` | Atlas, inspector, gathering, tests | 30 small guild objects per call | complete, readable ecology |
| `forestFaunaQuickSignalsFor()` | daily herd model | 25 numbers, no guild objects | bounded simulation without an allocation spike |
| `forestFaunaSignalsFor()` | signature for tools/tests | full record, only `signals` | one source for checks |
| `forestFaunaCommunityFor()` | marker selection | full record | only species with an existing renderer entry |

The fast path is not a second model: it reads the same stand fields and the
same formulas for habitat, predation and water. The detailed path adds the
guild details that only the player sees. The test
`tests/world/forest-fauna-ecology.test.js` checks both directions.

### Why the record does not hang on the stand

`forestStandAt()` is called per visible tile and frame. A 30-guild object there
would needlessly burden the ground view measured in v3.63.0. So:

- **Default:** `forestStandAt()` stays unchanged and light; the renderer reads
  the existing `stand.fauna` markers.
- **`context.faunaDetail: true`:** the stand receives `stand.faunaEcology`.
  Atlas, inspector, gathering and tests use that.
- **Herd model:** uses `forestFaunaQuickSignalsFor()` with a `WeakMap` cache per
  stand and day. A migration checks at most the neighbouring tiles, not the
  whole map.

## 2. The 30 points

| Point | Implementation | Effect / proof |
|---|---|---|
| **091** Regional deer species | `deer.species[]` with ID, label, Latin, share, diet and weight; `deerSpeciesFor()` chooses by regional forest type and climate; `densityPer100Ha`, `browsePressure`, `rutSeason`, `winterYard`, `hunting.quotaPer100Ha` | The player sees the real regional species in the Atlas/inspector (red deer, black-tailed deer, fallow deer, sika deer, moose, reindeer, sambar, chital, muntjac, red deer, kudu, impala, saiga, red brocket); the herd model keeps the shared deer marker so the existing renderer and save language stay intact. Test: taiga → moose, temperate → red/roe/fallow, Mediterranean → fallow, tropical → red brocket, Miombo → kudu |
| **092** Wild boar with soil damage | `boar {present, sounderSize, rooting, soilDamage, mastUse, cropRisk, farrowingSeason, earthworms, wallowSites}` | Mast, litter, earthworms and moisture raise the sounder; `rooting` and `soilDamage` are real pressure values that go into `pressures` and the `rooting` signal to the game/regeneration model. Test: mast-rich forest > young pine forest |
| **093** Bears as rare apex predators | `bear {present, densityPer100Km2, denSites, prey, berrySeason, salmonRun, danger, cubs}` | Density stays bounded at 0–6 animals/100 km²; old, mast- and berry-rich, remote forests carry bears, young ones do not. `prey` names deer/boar/moose; `danger` is readable in the inspector. Test: old > young, density ≤ 6 |
| **094** Wolves with pack and roaming behaviour | `wolf {present, packSize, packs, territoryKm2, huntSuccess, prey, corridorUse, livestockRisk, howlSeason}` | Pack size 2–9, territory 70–260 km², hunting success from prey base and habitat; `corridorUse` links 120 to the pack. Test: prey-rich conifer forest has a pack, isolated/heavily hunted forest does not |
| **095** Lynx as secretive solitary hunters | `lynx {present, densityPer100Km2, territoryKm2, solitary, stealth, prey, ambushCover}` | Always `solitary: true`, territory 12–50 km², cover from deadwood, shrub and young growth. Test: solitary status, territory bounds, prey |
| **096** Raptors as forest-health indicators | `raptors {species, pairs, canopyNesting, huntingLanes, prey, indicator, forestHealth, nestingSeason}` | `indicator` and `forestHealth` aggregate canopy space, cavities, prey, disturbance and site fit; the Atlas shows them as their own row. Test: rich edge/old forest > young closed stand |
| **097** Owls in old trees and cavities | `owls {species, pairs, hollows, oldTrees, prey, nightActivity, fledgingSeason}` | Cavities and old trees raise the pair count; the species changes with conifer/broadleaf forest. Test: old > young in pairs, cavities and old trees |
| **098** Woodpeckers as deadwood specialists | `woodpeckers {species, pairs, standingDeadwoodUse, cavitiesExcavated, drumming, indicator}` | Standing deadwood, decay and age raise pairs and excavated trunks; `drumming` is highest in spring. Test: rich > poor |
| **099** Songbirds with time-of-day song | `songbirds {speciesRichness, migrants, residents, chorus {dawn, midday, dusk}, chorusWindow, seedsEaten, insectsEaten}` | The chorus is strongest in the morning, weakest at midday and almost silent in winter; species count follows layers, edge, blossom, berries and age. Test: dawn > midday, summer > winter |
| **100** Beavers as landscape builders | `beavers {present, colonies, dams, pondsHa, waterStorageM3, coppiceUse, floodRisk, fishNursery, willowRegrowth, peltValue}` | Only real waters with willow/alder/poplar carry beavers; dams create ponds, water storage and a limited flood risk. Test: floodplain forest > dry pine forest |
| **101** Otters on clean forest waters | `otters {present, individuals, territoryKm, fishShare, cleanWaterNeed, spraintSites, waterQuality, furValue}` | Otters follow water quality and fish biomass, not every wet tile; pollution and hunting pressure lower the count. Test: clean > muddy, dry = 0 |
| **102** Martens and weasels as small predators | `smallPredators {marten, weasel, smallPreyRelief}` | The marten needs old growth, deadwood and cavities; the weasel lives in shrub/edge fringe and controls rodents. Both name their prey. Test: different densities and prey binding |
| **103** Hares and rabbits as prey and cultural followers | `lagomorphs {hare, rabbit}` with density, leverets, open edge or warrens, cultural following, crop damage and prey list | Hares prefer open edges, rabbits dry, sunny, human-shaped soils. Test: open > closed; spring = leverets |
| **104** Rodents with seed dispersal and stores | `rodents {species, abundance, seedCacheKgHa, cachedSpecies, seedDispersal, mastYearResponse, owlPrey, hoards}` | Mast and litter fill the stores; `seedDispersal` feeds the signal for berry/seed availability. Test: rich > poor, acorns in the cache |
| **105** Bats in cavities and old crowns | `bats {species, colony, roosts, nurseryRoosts, nightlyInsectKg, hibernacula, activity, waterTrapline}` | Cavities and age raise roosts; `hibernating` in winter, `nursery` in summer; water lines are their own flight routes. Test: rich > poor, seasons |
| **106** Insects as pollinators, pests and food | `insects {speciesRichness, pollinators, pests, foodForBirdsKgHa, decomposers, aquaticInsects, flowerVisitors}` | Three separate values: flower pollination, real pest pressure (drought, monoculture, beetle disturbance) and insect biomass as bird food. Test: rich > poor, outbreak > calm forest |
| **107** Ants as soil turners and defenders | `ants {moundsPerHa, soilTurnoverKgHaYear, pestDefence, aphidTending, protected, swarming, prey}` | Mounds and soil turnover rise with litter, canopy closure and moisture; `pestDefence` feeds the pest-control signal. Test: rich > poor, swarming only in summer |
| **108** Wild bees with nesting sites in deadwood | `wildBees {speciesRichness, deadwoodNesters, groundNesters, cavityNesters, pollinationShare, nestingSites, honeyPotential}` | Deadwood, open soil patches and cavities are separate nesting guilds; the pollination share feeds honey and berries. Test: rich > poor |
| **109** Butterflies as seasonal colour and pollination carriers | `butterflies {speciesRichness, flightWeeks, nectarSources, brood, seasonalColour, migrants, caterpillars}` | Flight weeks and colour value fall to 0 in winter; brood and nectar sources follow phenology. Test: summer > winter |
| **110** Deadwood beetles as indicators of old forests | `deadwoodBeetles {speciesRichness, oldGrowthIndicator, deadwoodNeed, saproxylicShare, redListed, flightSeason}` | Species count, old-growth indicator and deadwood need rise with lying/standing deadwood and decay. Test: old > young |
| **111** Amphibians in damp forest hollows | `amphibians {present, species, pools, chorusSeason, moistureNeed, juvenileSurvival, fishPredation}` | Only real waters and hollows carry amphibians; stocked fish lower survival; spring = breeding chorus, winter = hibernation. Test: wet > dry |
| **112** Reptiles on sunny forest clearings | `reptiles {species, abundance, baskingSites, sunnyClearings, winterRefuge, eggLaying}` | Gaps, edge and open canopy raise basking sites; closed high forest lowers them. Test: sunny > closed |
| **113** Fish in clear forest streams | `fish {present, species, biomassKgHa, waterQuality, shadeNeed, spawning, pools}` | Water quality, shade, pools and absent compaction determine biomass; dry and muddy sites fall to 0. Test: clean > muddy |
| **114** Crayfish and mussels as water-quality indicators | `waterFilters {crayfish, mussels, waterQuality, indicator, sensitive}` | Crayfish and mussels have separate densities; mussels filter a computed amount of water per day. Test: clean > muddy |
| **115** Fungi as food, medicine and decomposers | `fungi {speciesRichness, edible, medicinal, decomposers, mycorrhizal, fruiting, yieldKgHa}` | Mycorrhiza, decomposition and deadwood separate edible, medicinal and decomposer shares; the main yield is in autumn. Test: autumn > spring |
| **116** Mosses and lichens as moisture indicators | `mossLichen {mossCover, lichenCover, humidityIndicator, oldGrowthIndicator, speciesRichness, airQuality, desiccationRisk}` | Moisture and epiphytes raise the indicator values; drought raises desiccation risk. Test: damp > dry |
| **117** Parasites with regional host bindings | `parasites {load, hosts[4], ticksPerDeer, liverFlukeRisk, mangeRisk, herdCondition, capacityBrake, meatQuality, biodiversityBrake}` | Four real host-parasite pairs: deer tick, liver fluke (boar), sarcoptic mange (fox), feather mite (songbird). The host binding is a factor in the herd model; density above 45 % fill is the brake. `capacityBrake` lowers carrying capacity, `meatQuality` lowers venison quality. Test: dense > thin, owl < deer, no constant penalty |
| **118** Scavengers as part of the nutrient cycle | `scavengers {species, abundance, carcassRemovalDays, nutrientReturnKgHaYear, carcassSites, diseaseCleanup, parasiteRelief, winterReliance}` | Fox, raven, beetle and wild boar remove carrion; warmer forest removes faster, winter slower. The herd model keeps a bounded, unsaved carrion register from real deaths and hunting remains. `scavenging` lowers parasite pressure; a small `bone` find appears only at actual `carcassSites`. Test: carrion > no carrion, bone find only with carcass sites |
| **119** Predator-prey cycles | `cycles {hareLynx, voleOwl, mast, predationPressure, herbivorePressure}` with phase, label, period, amplitude and indices | Nine-year lynx-hare, four-year owl-vole and 5–7-year mast cycle; the phase comes deterministically from seed, tile and simulation year. `forestProcessFactorsFor()` turns it into a bounded factor on reproduction and carrying capacity. Prey decline slows predators, predator pressure slows prey, overshoot is damped. Test: deterministic, bounded, different next year, reciprocal coupling |
| **120** Migration corridors | `corridors {quality, connectivity, nearestWoodKm, links, pinchPoints, direction, targetRegionalType, migration, roadBarrier}` | Edge, canopy closure, deadwood, water and the regional transition zone form the corridor; settlement, gap and stream are pinch points. `maybeMigrate()` checks corridor quality of the source and target forest, stock pressure and a deterministic move gate. Test: transition forest > isolated stand, migration only over viable corridors |

### Process points 117–120: from measurement to mechanics (3.66.0)

Until 3.65.0 the four process points were mostly diagnosis. Since **3.66.0**
they read the same saved herds and the same ecology source, but they act on
four existing paths:

- **117 Parasites** act through `forestProcessFactorsFor()` on
  `carryingCapacity()` and `harvestForestGameAt()`. The host binding chooses
  the matching parasite load (deer/roe/moose/reindeer, boar, fox, songbird,
  otherwise a small residual factor). Below 45 % fill the density brake is
  zero; above it grows linearly. The resulting `parasiteBrake` lowers carrying
  capacity by at most 26 %, the `meatQualityFactor` lowers meat quality by at
  most 30 %. A dense deer herd therefore loses venison quality and range, an
  empty herd pays no constant penalty.
- **118 Scavengers** hang on real deaths: predation, winter losses and hunting
  remains create a bounded carrion register per tile. The daily herd resolution
  reads `carrionAt()`, multiplies by the existing `scavenging` signal and
  thereby reduces parasite pressure. The register is **not a save field**: it
  is built from the running events, reseeded from `huntingPressure` on load and
  decays after a few days. In addition, a small, bounded `bone` find appears at
  real `carcassSites` in the existing gathering ledger.
- **119 Predator-prey cycles** no longer deliver only an Atlas value. The
  deterministic `cycleAt()` value becomes, through `forestProcessFactorsFor()`,
  a factor on reproduction and effective carrying capacity. Predators react to
  local prey, prey to local predation pressure; a prey surplus is capped and
  slightly pulled back. The existing density-dependent growth brake remains the
  dominant damper, so the cycle does not escalate.
- **120 Migration corridors** now determine migration itself. `maybeMigrate()`
  reads the corridor quality of the current and neighbouring forests, filters
  unreachable targets, weights reachable targets more strongly and demands a
  deterministic move gate that rises with corridor quality and stock pressure.
  An isolated forest can hold a due herd; a well-connected forest lets it move.
  The migration history carries the actual corridor value.

The shared, pure record is `forestProcessFactorsFor()` in
`js/systems/forest-fauna.js`. It reads only `forestFaunaQuickSignalsFor()` and
already saved herd fields. There are no new save fields, no per-frame work and
no second ecology simulator.

#### 25-year proof (seed 20261108, 10,000 days)

`npm run test:forest-process` runs the same deterministic run before and after
3.66.0. Both runs hunt one animal from the largest huntable herd every 40 days;
the comparison is therefore real game offtake, not a test mutation.

| Measure | 3.65.0 (before) | 3.66.0 (after) |
|---|---:|---:|
| Herds / population | 79 / 281.5 | 78 / 266.7 |
| Deer/boar population | 134.7 | 126.3 |
| Fill rate | 0.495 | 0.486 |
| Migrations (25 years) | 573 | 2,511 |
| Harvest: prime / good / lean | 26 / 224 / 0 | 8 / 218 / 24 |
| Parasite capacity brake (mean) | 0 % | 9.30 % |
| Meat quality (mean) | 0 % | 89.28 % |
| Corridor migration value (mean) | 0 % | 34.90 % |

The run ends with 78 herds, finite population and no NaN. Harvest quality shows
the effect of 117 directly: 24 of 250 hunted animals were "lean" under parasite
pressure, before none were. Migrations rise because reachable corridors are now
real targets and the gate blocks only unreachable or poorly connected moves.
The population falls slightly because parasite capacity and cycle damping are
real costs; it does not collapse.

## 3. Regional deer species (091)

The species choice is not a global list. It follows the regional forest type
and, if that is missing, the climate:

| Region / type | Species (selection) |
|---|---|
| Taiga, boreal conifer forest, spruce-fir, pine-birch, larch, subalpine | moose (62 %), roe deer (38 %) |
| Tundra, snow, arctic | reindeer (78 %), moose (22 %) |
| Mediterranean sclerophyll forest, cork/holm oak, Aleppo pine | fallow deer (52 %), red deer (34 %), roe deer (14 %) |
| Coast redwood, Pacific rainforest, Atlantic cloud forest, temperate rainforest | black-tailed deer (58 %), roe deer (24 %), red deer (18 %) |
| Floodplain, fen, bog, gallery, delta, lagoon | red deer (44 %), roe deer (34 %), sika deer (22 %) |
| Miombo, acacia, baobab, thornbush, savanna, steppe | greater kudu (50 %), impala (34 %), saiga (16 %) — not true deer, but the same browser/grazer niche |
| Teak, sal, dipterocarp, bamboo, monsoon, laurel | sambar (46 %), chital (34 %), muntjac (20 %) |
| Tropical rainforest, jungle | red brocket (52 %), sambar (28 %), muntjac (20 %) |
| Temperate broadleaf forest (fallback) | red deer (46 %), roe deer (38 %), fallow deer (16 %) |

Each entry names `weightKg`, `diet` (`browser`, `grazer`, `mixed`), `share` and
`latin`. The player therefore sees in the Atlas and inspector the same species
that the herd model keeps as game and forest dweller.

## 4. Food web

`foodWeb` is a bounded list of 16 guilds (plants, seeds, insects, rodents,
hares, deer, boar, fish, amphibians, songbirds, raptors, owls, wolves, lynx,
bears, otters, carrion) with trophic level and biomass percentage. The edges
are real paths:

- plants → deer (browse), boar (rooting), hares (grass), insects (nectar)
- seeds → rodents (cache), boar (mast)
- insects → songbirds, bats, amphibians, fish
- rodents → owls, raptors
- hares → lynx, raptor
- deer → wolf, bear, lynx
- boar → wolf, bear
- fish → otter
- amphibians → otter
- songbirds → raptor
- carrion → bear, raptor, insects

`keystone` names the highest guild that is actually present (wolves/lynx,
otherwise raptors/owls, otherwise insect-eating birds). The record stays under
24 nodes and 40 edges; it is a reading projection, not an agent solver.

## 5. Game role: what the 30 points actually change

The values are not a parallel ecology. They flow into existing systems:

| System | Values read | Concrete effect |
|---|---|---|
| **Daily herd model** (`js/systems/forest-fauna.js`) | `forestFaunaQuickSignalsFor()`: `deer`, `boar`, `bear`, `wolf`, `lynx`, `beaver`, `otter`, `fish`, `rabbit`, `predation`, `waterQuality` | New real herds for moose, reindeer, bear, beaver and otter; preference and capacity of the existing deer/roe/boar/wolf/lynx herds react to the same signals. Bear is a real predator with deer/boar/moose/reindeer as prey. Beaver and otter settle only on real waters. |
| **Hunting** (`harvestForestGameAt`) | herd state, `parasiteLoad`, `meatQualityFactor`, `products.venisonKgHa`, `products.boarKgHa` | The shot still takes real animals from a concrete herd; quality falls with effective parasite pressure, and the kill leaves carrion for 118. |
| **Gathering** (`forestGoodsFor`) | `signals.gameYield`, `fishYield`, `mushroomYield`, `honeyYield`, `seedDispersal`, `biodiversity`, `scavenging` | Venison, fish, mushrooms, honey, berries, herbs/medicine and pelts change their abundance. At real carcass sites a small `bone` find is added. The test `the shared stand and goods path consume the fauna record` isolates each channel. |
| **Regrowth** (`forestRegrowthFactor`, succession) | `stand.browsingPressure`, browse/rooting values, `pressures.barkBeetle` | Roe deer and wild boar slow regeneration; beetle pressure stays coupled to the existing disturbance succession. |
| **Water and soil** | `mossLichen.humidityIndicator`, `waterFilters.indicator`, `beavers.waterStorageM3`, `fungi.mycorrhizal` | Water quality, water retention, mushroom yield and the moisture indicators are readable in the inspector; beaver ponds raise water storage. |
| **Atlas** (`forest-atlas-panel.js`) | Eight new cells: WILDLIFE, PREDATORS, WATER FAUNA, INSECTS, DEADWOOD LIFE, CYCLE, CORRIDOR, HARVEST | Each of the 60 regional maps shows the real community of its first stand, without a second survey. CYCLE now names parasite load and cleanup, CORRIDOR the real migration tendency. |
| **Inspector** (`management-ui.js`) | `forestFaunaEcologySummary()` plus `FAUNA ECOLOGY`, `FOOD WEB`, `INDICATORS` | The lumberyard/forester shows regional deer species, browse, rooting, wolf/bear, beaver/otter, fish, pollinators, pests, water, cycle, corridor, health/old-growth/diversity indices and the size of the food web. |
| **Map** (`forestFaunaFor`) | `stand.fauna`, regional key, `wetness`, `mastCrop`, age | Bear, beaver, otter, moose and reindeer appear as real markers when their habitat carries them. The selection stays bounded and uses the existing renderer forms. |

### The field guide in the Atlas (3.65.0)

Until then the Atlas showed eight summary cells per regional type. Since
**3.65.0** a single, closed-by-default `FIELD GUIDE · 30 POINTS` block also
opens all thirty points at once. It is not a second survey: the block takes the
already sampled stand with the highest biodiversity as reference and reads
`forestFaunaFieldGuide()` from the same `forestFaunaEcologyFor()` record.

Each row contains:

- the stable ID and title of the point,
- the guild (for example `predator`, `insect`, `aquatic`),
- two live values with unit,
- a static field note from `FOREST_FAUNA_NOTES` that explains which site
  decision moves the value.

`forestFaunaFieldGuide()` always returns exactly 30 entries in the order of
`FOREST_FAUNA_POINT_IDS`; the test checks IDs, titles, guild, note length, two
readings per point and that no `undefined`/`NaN` values reach the UI. The Atlas
test counts exactly 30 `data-fauna-point` rows, and the live browser proof opens
the block through the real player UI and checks the percentage bounds. The guide
costs only when the Atlas renders; the daily herd model keeps reading the
25-number projection.

### The five new saved herds

`SIMULATED_FAUNA_IDS` now also contains `moose`, `reindeer`, `bear`, `beaver`
and `otter`. They live in the existing `forestFauna.herds` schema (`id`,
`species`, `x`, `y`, `population`, `capacity`, `trend`, `lastMoved`,
`huntingPressure`, `lastHuntedDay`) and are carried by the same validation,
serialisation and restoration. Old saves stay valid: if a species is missing,
it is not injected into an existing stand on the next `ensureForestFauna()`;
new realms seed them from `stand.fauna`. `FOREST_FAUNA_LIMITS` stays at 240
herds and 480 insect colonies.

## 6. Save and performance contract

- **No new save field for the ecology.** The 30-point record is recomputed on
  every read. The carrion register for 118 is short-lived and is not
  serialised; on load it is reseeded from the saved `huntingPressure`.
- **Five new herd species** use the existing, validated herd schema.
  `validateForestFaunaSnapshot()` accepts them through `SIMULATED_SPECIES`;
  old saves without them stay valid without migration.
- **No per-frame call.** The renderer keeps reading only `stand.fauna` and the
  markers. The detailed record is created only with `faunaDetail`, in the Atlas
  (once per type and survey window), in the inspector (when the panel is open)
  and during gathering (once per action).
- **Bounded simulation.** The herd model stays at 48 resolutions/day, eight
  insect batches and 240 herds. The fast signal projection costs 25 numbers
  instead of 30 guild objects. The carrion register is capped at 12 units per
  tile and 512 tiles and decays by 55 % daily.
- **Bounded process factors.** Parasite brake ≤ 26 %, meat quality ≥ 70 %,
  cycle factor 0.86–1.06, corridor move gate 0.15–0.68. All values are clamped
  before they enter growth or migration.
- **Determinism.** The same stand, day, seed and coordinates return the same
  record. The cycles depend only on seed, tile and year, not on frame time. The
  migration gate is a stable hash of herd, target and day; a reload repeats the
  same decision.

## 7. Tests

- `tests/world/forest-fauna-ecology.test.js` — all 30 points, regional deer
  species, rooting damage, bear rarity, wolf packs, lynx solitary status, raptor
  indicator, cavities/owls/woodpeckers, daily chorus, beaver, otter, marten/
  weasel, hares/rabbits, rodent caches, bats, pollinators/pests, ants, wild
  bees, butterflies, deadwood beetles, amphibians, reptiles, fish, crayfish/
  mussels, fungi, moss/lichen, parasites, scavengers, cycles, corridors, food
  web, determinism, stand/goods consumers and herd preference.
- `tests/systems/forest-fauna.test.js` — existing herd, marker, save and
  habitat gates.
- `tests/systems/forest-fauna-longrun.test.js` — four simulated years with
  three seeds, migration, dispersion, hunting pressure and bounded fill rate.
- `tests/systems/forest-process-effects.test.js` — the four process points:
  density-dependent, host-bound parasites; carrion cleanup and bone find;
  damped cycles with reciprocal coupling; corridor difference; hunting quality
  and carrion on the real tile.
- `scripts/forest-process-audit.mjs` — the reproducible 25-year comparison
  (`npm run test:forest-process`). It hunts a real herd every 40 days and
  reports population, capacity, migrations, harvest quality, parasite brake,
  meat quality and corridor migration value.
- `tests/world/forest-ecology.test.js` — stand, formations, goods and fauna stay
  consistent.
- `tests/presentation/forest-atlas.test.js` and
  `tests/ui/master-ui-contract.test.js` — Atlas/inspector contract.

## 8. What the player sees and does

1. **Open the forest atlas.** Every present regional map now also shows
   WILDLIFE, PREDATORS, WATER FAUNA, INSECTS, DEADWOOD LIFE, CYCLE, CORRIDOR and
   HARVEST in the ecology block. The deer species is the real regional species.
2. **Inspect the lumberyard or forester's lodge.** The `FAUNA ECOLOGY` row
   names deer species and density, browse, rooting, wolf/bear, beaver/otter,
   fish, pollinators, pests, water, cycle and corridor. `FOOD WEB` names the
   keystone guild and the number of guilds/edges; `INDICATORS` names health,
   water, deadwood continuity, old growth and biodiversity.
3. **Hunt.** The herd on the tile is the real population. A wolf needs prey, a
   bear is rare, a beaver sits by water, an otter by a clean stream. The bag
   stays a concrete offtake.
4. **Gather.** Venison, fish, mushrooms, honey, berries, herbs and pelts react
   to the same values; a blossom-rich edge yields more honey, an old
   mycorrhizal forest more mushrooms, a clean stream more fish.
5. **Let four years run.** The cycles change deterministically; the corridor
   and forest health stay readable; the herds stay within their capacity.

## 9. Verification

As of 2026-11-26 (release v3.64.0): the focus test passes with **35/35**
checks. The existing forest/fauna/insect tests pass with **30/30**, the
four-year soak with **2/2**. The full `npm test` run passes with **1527/1527**;
the syntax gate reports **224 files / 254 UI IDs**. The deterministic 25-year
campaign ends with `ok: true`: **25 years, 10,040 ticks, 3.15–3.19 ms/tick**
(31.2 s and 43.9 s in two runs on the shared runner), 64 residents, **13/13
ambition tiers** and no game over. The browser reference opens **60 atlas
maps**, reads **14 ecology blocks** and **12 samples**, names **four regional
deer species**, confirms **17 guilds / 24 edges**, checks all **30 fauna
points** in the visible text and records **0 page or console errors**. The
screenshots are under `artifacts/forest-dynamics-live/`.

The measurement from v3.63.0 (5.4×/7.4×, software WebGL) remains the reference
for the ground view. The new layer adds no per-frame record there: Atlas,
inspector and gathering read the detailed data set only on request, while the
daily herd model uses the cached quick signals.
