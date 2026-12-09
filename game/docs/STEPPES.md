# Steppes 1.2.7

The steppe is an open, arid grassland with pronounced seasons, little cover and
real water, grazing and fire pressure. It is not a side biome:
`steppe-ecology.js` supplies the same deterministic profile for terrain,
gathering, pasture/horse-breeding assessment and the building overview. There is
no extra tick loop and no new save field.

## Implementation

- **Profile:** `game/js/world/steppe-ecology.js` with `steppePotentialAt()`,
  `isSteppeSite()`, `steppeProfileAt()`, `steppeProductsAt()`,
  `steppeGoodsFor()` and `steppeSummary()`.
- **Terrain:** `terrain.js` chooses the steppe profile instead of the grassland
  profile on open, warm, dry surfaces. `steppe-render.js` draws short and
  medium grasses, thorn bushes, flowers, herbs, salt, sand, erosion, seasonal
  water, dust, snow and selected fauna.
- **Gathering:** `gatherMeadowProducts()` and `gatherNearestGrasslandProducts()`
  recognise steppe surfaces and use the same `FOREST_GOODS` ledger as forest
  and grassland products.
- **Settlements:** `grasslandSiteSummaryAt()` returns the steppe overview on
  steppe tiles; farm and stable panels show it without a second UI path.
- **Goods catalogue:** the new goods `steppe-grass`, `steppe-fibre`, `wool`,
  `clay` and `salt` are registered through `FOREST_GOODS`. Existing goods such
  as `hay`, `game`, `hides`, `fur`, `herbs` and `wildflowers` stay unchanged.

## 56-point audit

| ID | Implementation |
| --- | --- |
| 1.2.7.1 | `STEPPE_GRASSES` with short and medium grasses; `sward.height` |
| 1.2.7.2 | Drought-resistant grass/shrub species, `steppePotentialAt` |
| 1.2.7.3 | `thorny` shrubs, thorn branches in the renderer |
| 1.2.7.4 | Seasonal bloomers and medicinal herbs in `flowers`/`herbs` |
| 1.2.7.5 | `shrubPatches`, shrub groups in profile and image |
| 1.2.7.6 | Rare `tree-island` formation and tree islands |
| 1.2.7.7 | Formation-dependent `sward.density` |
| 1.2.7.8 | `deepRoot` on grasses and shrubs |
| 1.2.7.9 | `soil.bare`, open soil surfaces |
| 1.2.7.10 | `soil.chernozem`, `cropSuitability` |
| 1.2.7.11 | `soil.sand`, dust in profile and renderer |
| 1.2.7.12 | `landform.hill`, hilly steppe |
| 1.2.7.13 | `landform.plain`, wide plain |
| 1.2.7.14 | `landform.gully`, erosion gully |
| 1.2.7.15 | `soil.salt`, salt surfaces |
| 1.2.7.16 | `landform.seasonalPool`, seasonal hollow |
| 1.2.7.17 | `season.summerHeat`, hot summers |
| 1.2.7.18 | `season.winterCold`, cold winters |
| 1.2.7.19 | `season.temperatureRange` |
| 1.2.7.20 | `season.seasonalRain` |
| 1.2.7.21 | `season.drought`, drought periods |
| 1.2.7.22 | `springBloom` and spring flowering |
| 1.2.7.23 | `summerScorch`, summer scorching |
| 1.2.7.24 | `visual.snowCover`, snow steppe |
| 1.2.7.25 | Wild horse `tarpan`, steppe sheep |
| 1.2.7.26 | Saiga antelope on open plains |
| 1.2.7.27 | Marmot, ground squirrel, jerboa with `burrow` |
| 1.2.7.28 | Steppe wolf and steppe fox |
| 1.2.7.29 | Steppe eagle and kestrel |
| 1.2.7.30 | Great bustard with `groundNesting` |
| 1.2.7.31 | Steppe locust and steppe bee |
| 1.2.7.32 | Migrating herds through `migratory` |
| 1.2.7.33 | `pasture`, grazing land |
| 1.2.7.34 | `game`, `hides`, `fur` from hunting |
| 1.2.7.35 | `medicine` herbs |
| 1.2.7.36 | `chernozem` and grain suitability |
| 1.2.7.37 | `materials.clay`, clay deposits |
| 1.2.7.38 | `materials.stone`, near-surface minerals |
| 1.2.7.39 | `wool`, `hides`, animal skins |
| 1.2.7.40 | `steppe-fibre`, plant fibres |
| 1.2.7.41 | `nomadism` from pasture, water and sight lines |
| 1.2.7.42 | `pastureArea`, large grazing areas |
| 1.2.7.43 | `horseBreeding`, horse-breeding conditions |
| 1.2.7.44 | `sightlines`, wide sight |
| 1.2.7.45 | `cover`, few cover options |
| 1.2.7.46 | `waterholes`, water places |
| 1.2.7.47 | `settlementDistance`, settlement spacing |
| 1.2.7.48 | `seasonalMigration`, seasonal migration |
| 1.2.7.49 | `hazards.drought` |
| 1.2.7.50 | `hazards.dustStorm`, dust storms |
| 1.2.7.51 | `hazards.waterScarcity` |
| 1.2.7.52 | `hazards.fire`, steppe fires |
| 1.2.7.53 | `hazards.overgrazing` |
| 1.2.7.54 | `hazards.foodShortage` |
| 1.2.7.55 | `hazards.extremeWinter` |
| 1.2.7.56 | `hazards.soilDegradation` |

## Verification

- `node --test tests/world/steppe-ecology.test.js tests/presentation/steppe-render.test.js`
  checks all 56 IDs, the completeness of the vocabularies, determinism, value
  ranges, seasons, goods, hazards and the renderer.
- The sampler in the test reaches all 56 IDs across dry, fertile, hilly, salty
  and overgrazed tiles in four seasons.
- The existing grassland, forest, inventory and UI tests stay the regression
  base; the steppe shares their paths instead of duplicating them.
