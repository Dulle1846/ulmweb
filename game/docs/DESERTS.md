# Deserts and semi-deserts 1.2.8

Deserts are not sand-coloured grassland. `game/js/world/desert-ecology.js`
derives a deterministic profile from elevation, moisture, temperature, climate,
season, weather, wind and real land use. The same profile supplies terrain,
gathering, the farm/stable overview and the shared goods catalogue. There is no
extra tick loop, no new save field and no per-tile stored state.

## Implementation

- **Ecology:** `desert-ecology.js` with `desertPotentialAt()`, `isDesertSite()`,
  `desertProfileAt()`, `desertGoodsFor()`, `desertProductsAt()`,
  `desertSummary()` and `desertRequirement()`.
- **Landforms:** ten formations from sand sea and dune field through rock,
  scree, gravel and salt surfaces to cold, mountain and dry-basin desert.
- **Dunes:** small sand hills, great migrating dunes, long ridges, crescent
  dunes and wind scour; four sand colours.
- **Rock:** exposed rock, boulders, cliffs, mesas, canyons, rugged slopes,
  weathering, scree fields, erosion gullies, caves and fissures.
- **Vegetation:** deep-rooted dry grasses, thorn shrubs, succulents, rain
  bloomers, herbs and palms. Oases carry palm groves, water, fertile soil,
  fields and orchards.
- **Animals:** fennec fox, sand cat, snakes, monitor lizards, scorpions,
  beetles, jerboa, sand rat, vultures and camels; nocturnal and largely
  water-independent species.
- **Goods:** salt, sand, stone, gems, copper ore, medicinal herbs, dates, plant
  fibres, resin and archaeological finds. Existing goods such as wool, hides,
  game and furs stay in the same ledger.
- **Terrain:** `terrain.js` chooses the desert profile first on open, dry
  surfaces and calls `desert-render.js`. Palms run through the existing tree
  grid; the wind pass also uses the desert profile.
- **Gathering:** `gatherMeadowProducts()` and
  `gatherNearestGrasslandProducts()` check desert before steppe before
  grassland. Dates give food, desert herbs give medicine, the other new goods
  give gold; salt and wool are also deliverable.
- **Settlements:** `grasslandSiteSummaryAt()` shows the desert overview on
  desert tiles. Oases report water, cultivation, caravans and settlement
  suitability through the same farm/stable path.

## 75-point audit

| ID | Implementation |
| --- | --- |
| 1.2.8.1 | `sand-sea`/`dune-field`, wide dune fields, `drawDune` |
| 1.2.8.2 | `rock-desert`, `rocks.exposed` |
| 1.2.8.3 | `gravel-desert`, `soil.gravel`, scree points |
| 1.2.8.4 | `pebble-plain`, `soil.pebble`, gravel surfaces |
| 1.2.8.5 | `salt-flat`, `soil.salt`, bright salt crust |
| 1.2.8.6 | `semi-desert`, scattered grasses and shrubs |
| 1.2.8.7 | `cold-desert`, frost/cold profile, snow cover |
| 1.2.8.8 | `mountain-desert`, high relief conditions |
| 1.2.8.9 | `dry-basin`, closed dry basins |
| 1.2.8.10 | Dune type `small-hills` |
| 1.2.8.11 | Dune type `great-dunes`, large dune bodies |
| 1.2.8.12 | Dune type `linear-ridges` |
| 1.2.8.13 | Dune type `crescent-dunes`, crescent silhouette |
| 1.2.8.14 | Dune type `wind-scour`, wind scour |
| 1.2.8.15 | `DESERT_SANDS` with four colours, `sand.hex`, renderer |
| 1.2.8.16 | `exposedRock`, rock between sand surfaces |
| 1.2.8.17 | Sand at rock walls/buildings, `sand` + `rock`, soil wash |
| 1.2.8.18 | `rocks.boulders`, free-standing blocks |
| 1.2.8.19 | `rocks.cliff`, steep rock walls |
| 1.2.8.20 | `rocks.mesa`, mesas with a plateau |
| 1.2.8.21 | `rocks.canyon`, canyons in the renderer |
| 1.2.8.22 | `rocks.rugged`, rugged mountain sections |
| 1.2.8.23 | `rocks.weathered`, weathered formations |
| 1.2.8.24 | `rocks.scree`, scree fields |
| 1.2.8.25 | `rocks.erosion`, erosion gullies |
| 1.2.8.26 | `rocks.cave`, caves and rock fissures |
| 1.2.8.27 | `DESERT_SHRUBS` with `thorny`, thorn branches |
| 1.2.8.28 | `DESERT_GRASSES` with `deepRoot` |
| 1.2.8.29 | `DESERT_SUCCULENTS`: agave, aloe, cactus, euphorbia |
| 1.2.8.30 | `DESERT_FLOWERS`, `bloom` after rain |
| 1.2.8.31 | `deepRoot` and `vegetation.deepRoots` |
| 1.2.8.32 | `DESERT_PALMS`, scattered palms |
| 1.2.8.33 | Semi-desert with higher grass density |
| 1.2.8.34 | `vegetation.groundwater`, vegetation at water veins |
| 1.2.8.35 | `water.spring`, natural spring |
| 1.2.8.36 | `water.oasis` + `vegetation.palms`, palm grove |
| 1.2.8.37 | `water.pond`, small lakes and ponds |
| 1.2.8.38 | `soil.fertile`, fertile oasis soil |
| 1.2.8.39 | `settlement.fields`, small fields |
| 1.2.8.40 | `settlement.orchards`, fruit/crop plants |
| 1.2.8.41 | `water.waterhole`, animal watering places |
| 1.2.8.42 | `settlement.label` caravan rest, `drawCaravan` |
| 1.2.8.43 | `settlement.suitable`, settlement at a water place |
| 1.2.8.44 | `DESERT_FAUNA.fennec`/`sand-cat` |
| 1.2.8.45 | `horned-viper` and `monitor-lizard` |
| 1.2.8.46 | `scorpion` and `darkling-beetle` |
| 1.2.8.47 | `jerboa` and `sand-rat` |
| 1.2.8.48 | `vulture`, scavenger |
| 1.2.8.49 | `camel`, adapted livestock |
| 1.2.8.50 | `nocturnal`, nocturnal species |
| 1.2.8.51 | `waterIndependent`, high water independence |
| 1.2.8.52 | `materials.salt`, salt/minerals |
| 1.2.8.53 | `desert-sand` and `desert-stone` |
| 1.2.8.54 | `materials.gems`/`metal`, gems/copper |
| 1.2.8.55 | `DESERT_HERBS`, `desert-herb` as medicine |
| 1.2.8.56 | `dates`, oasis fruits |
| 1.2.8.57 | `hides`, `wool` from desert fauna |
| 1.2.8.58 | `desert-resin`, rare resins |
| 1.2.8.59 | `materials.archaeology`, `archaeological-find` |
| 1.2.8.60 | `hazards.heat`, extreme daytime heat |
| 1.2.8.61 | `hazards.nightCold`, strong night cooling |
| 1.2.8.62 | `hazards.sandstorm`, sandstorms |
| 1.2.8.63 | `hazards.dust`, dusty winds |
| 1.2.8.64 | `hazards.heavyRain`, rare heavy rainfall |
| 1.2.8.65 | `hazards.flashFlood`, flash floods |
| 1.2.8.66 | `hazards.drought`, drought periods |
| 1.2.8.67 | `hazards.visibility`, sight obstruction |
| 1.2.8.68 | `water.scarcity`, high importance of water |
| 1.2.8.69 | `economy.supplyCost`, high troop supply costs |
| 1.2.8.70 | `economy.agriculture`, difficult agriculture |
| 1.2.8.71 | `waterhole` + `caravan`, routes between water places |
| 1.2.8.72 | `economy.wellControl`, strategic well control |
| 1.2.8.73 | `economy.caravanTrade`, caravan trade |
| 1.2.8.74 | `economy.building`, specialised building methods |
| 1.2.8.75 | `economy.storage`, high importance of stockkeeping |

## Verification

- `node --test tests/world/desert-ecology.test.js tests/presentation/desert-render.test.js`
  checks all 75 IDs, the completeness of the vocabularies, determinism, value
  ranges, seasons, oases, hazards, goods, delivery channels and all ten
  renderer formations.
- The ten-tile sampler in the test reaches all 75 IDs as well as all ten
  formations, four sand colours and five dune types.
- `desert-render.test.js` checks finite coordinates and a hard call ceiling at
  18–96 px tile size, so detail does not turn into unbounded drawing cost.
- The existing forest, grassland, steppe, inventory and UI tests stay the
  regression base; the desert shares their paths.
