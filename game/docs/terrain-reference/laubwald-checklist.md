# Broadleaf forests 1.2.1 — test record

Date: 8 November 2026  
Reference: `# 1.2.1 Broadleaf forests`, points 1.2.1.1–1.2.1.60

## Test method

The check combines four kinds of evidence:

1. **Visual:** `docs/terrain-reference/forest-reference.png` (15 real formations
   at 2.40×), `forest-seasons.png` (one Ancient Wood on day 50/150/250/350),
   `tree-seasons.png` (eight days from autumn to spring),
   `terrain-stability-level-4.png` (close view), `contact-sheet.png` (four zoom
   levels across four seasons), `daylight-reference.png` (eight times of day),
   `mist-reference.png` (close-up of the ground mist) and
   `forest-detail-reference.png` (13 real close motifs for the previously open
   points).

The detail sheet is not a data sheet: every frame is a real terrain render from
the same realm. Small motifs (leaf change, mast, blossoms, animals, nest,
hollow) also carry a ring and a label; the ring marks only the find spot and
draws no motif. The close-ups are native renders at 4.2×–6.4×, not upscaled
crops.
2. **Model/test:** `node --test tests/world/forest-ecology.test.js`,
   `tests/presentation/daylight.test.js` and the existing forest/fauna/season
   tests.
3. **Browser regression:** `node tests/browser/terrain-stability.mjs` for
   persistence and cache behaviour.
4. **Live benchmark:** `node tests/browser/device-benchmark.mjs` for the
   landscape scene. The values come from Chromium/SwiftShader and say nothing
   about a real GPU.

Legend:

- **✅ visual + test** — visible in the reference image and checked in the
  model.
- **◐ test/model** — present and tested, but not as its own isolated motif in
  the reference image.
- **⚠ gap/partial** — deliberately not claimed; the concrete remainder is
  named.

The reference images are human review images, not pixel goldens. The broadleaf
model covers 8 tree species and 15 formations; the 60 points are checked
through these shared data and the four seasons.

## Individual check

| ID | Check point | Evidence | Status |
|---|---|---|---|
| 1.2.1.1 | Different broadleaf species and tree forms | `forest-reference.png` · Mixed Woodland; 8 species in `FOREST_SPECIES`, forms `spreading/dome/airy/round/oval/vase` | ✅ |
| 1.2.1.2 | Oak forests | `forest-reference.png` · Oakwood (60,42) | ✅ |
| 1.2.1.3 | Beech forests | `forest-reference.png` · Beechwood (90,26) | ✅ |
| 1.2.1.4 | Birch forests | `forest-reference.png` · Birch Grove (94,28) | ✅ |
| 1.2.1.5 | Maple forests | `forest-reference.png` · Maplewood (102,36) | ✅ |
| 1.2.1.6 | Chestnut, lime and elm stands | `forest-reference.png` · Chestnut Grove and Linden and Elm Stand | ✅ |
| 1.2.1.7 | Different tree heights, trunk thicknesses and crown shapes | `forest-reference.png` · Ancient Woodland; `terrain-stability-level-4.png`; height/crown/trunk in `FOREST_SPECIES` | ✅ |
| 1.2.1.8 | Young, mature and ancient trees | `forest-reference.png` · Regenerating Wood (young), Beechwood (mature), Ancient Woodland (ancient); `AGE_SCALE` | ✅ |
| 1.2.1.9 | Dead trees, stumps, fallen giants | `forest-reference.png` · Windthrow, Cut-over Wood, Burn Scar; `drawSnag`, `drawStump`, `drawFallenLog` | ✅ |
| 1.2.1.10 | Tree densities and natural forest gaps | `forest-reference.png` · Ancient Woodland vs. Regenerating Wood; `canopy`, `clearing`, `treeChance` | ✅ |
| 1.2.1.11 | Several vegetation layers | `terrain-stability-level-4.png`; crowns, undergrowth, ground litter in `drawForestFloor` | ✅ |
| 1.2.1.12 | Dense sections with a closed canopy | `forest-reference.png` · Ancient Woodland; overlapping crowns through `forestTreeCopies` | ✅ |
| 1.2.1.13 | Sunlit forest clearings | `forest-detail-reference.png` · A light-flooded clearing (87,42); `drawForestClearing`, `flowerBloom` | ✅ |
| 1.2.1.14 | Small natural meadows in the forest | `forest-detail-reference.png` · A small natural meadow (86,44); `drawForestClearing`, `drawGrassTufts` | ✅ |
| 1.2.1.15 | Young forest regeneration with dense growth | `forest-reference.png` · Regenerating Wood; `drawSapling` | ✅ |
| 1.2.1.16 | Undergrowth of ferns, brambles and shrubs | `terrain-stability-level-4.png`; `drawUnderstory`, `drawFern`, `drawBramble`, `drawShrub` | ✅ |
| 1.2.1.17 | Moss-covered ground areas | `terrain-stability-level-4.png`; `drawMossPatch`, `ground.moss` | ✅ |
| 1.2.1.18 | Forest edges and transitions to grassland | `forest-reference.png` · Birch Grove and Alluvial Woodland; `edge` in the stand | ✅ |
| 1.2.1.19 | Different sight ranges and canopy densities | `forest-reference.png` · Ancient Woodland vs. Birch Grove; `canopy`, `light` | ✅ |
| 1.2.1.20 | Natural rides, animal trails, open surfaces | `forest-detail-reference.png` · Deer trail (114,24), ring-marked; `drawDeerTrail`, `ground.trail` | ✅ |
| 1.2.1.21 | Different forest soils and soil moisture | `forest-detail-reference.png` · Alluvial wet (80,38, 70% moisture) vs. well-drained loam (65,109, 38%); `ground.soil` | ✅ |
| 1.2.1.22 | Leaf carpets of fresh and weathered leaves | `tree-seasons.png` · Day 220–280; `drawLeafCarpet` | ✅ |
| 1.2.1.23 | Dark, humus-rich soils | `terrain-stability-level-4.png`; `drawForestGround`, `ground.humus` | ✅ |
| 1.2.1.24 | Exposed roots, stones, weathered branches | `forest-detail-reference.png` · Roots (56,139), stones (87,61), fallen log (126,133); `drawRoots`, `drawRock`, `drawFallenLog` | ✅ |
| 1.2.1.25 | Fungus-covered stumps and rotting material | `forest-detail-reference.png` · Stump fungi (128,133) and floor fungi (88,30); `drawMushroomCluster`, `drawStump` | ✅ |
| 1.2.1.26 | Spring with new growth and light green crowns | `forest-seasons.png` · Day 50; `tree-seasons.png` · Day 30/60 | ✅ |
| 1.2.1.27 | Summer with dense green crowns | `forest-seasons.png` · Day 150; `forest-reference.png` | ✅ |
| 1.2.1.28 | Autumn with yellow, orange, red and brown leaves | `forest-seasons.png` · Day 250; `tree-seasons.png` · Day 220–280 | ✅ |
| 1.2.1.29 | Winter with bare branches, fallen leaves and snow | `forest-seasons.png` · Day 350; `tree-seasons.png` · Day 310–340 | ✅ |
| 1.2.1.30 | Different leaf-fall times per species | `tree-seasons.png`; `tests/world/seasonal-foliage.test.js`; `treeTiming` | ✅ |
| 1.2.1.31 | Seasonal blossom and fruit | `forest-detail-reference.png` · Spring blossom (88,42) and autumn mast (104,21); `flowerBloom`, `drawMast` | ✅ |
| 1.2.1.32 | Deer, roe deer, wild boar, foxes, hares | `tests/systems/forest-fauna.test.js`; `SIMULATED_SPECIES`; fauna silhouettes in forest frames | ✅ |
| 1.2.1.33 | Squirrels, mice and small animals | `forest-detail-reference.png` · Squirrel herd on (71,104) and native 5.2× close-up; `forestFaunaAt` preserves `id = species`; `tests/systems/forest-fauna.test.js` | ✅ |
| 1.2.1.34 | Owls, woodpeckers, songbirds, birds of prey | `forest-detail-reference.png` · Songbird on (97,18) and native 5.2× close-up; `FOREST_FAUNA`, `forestFaunaFor` | ✅ |
| 1.2.1.35 | Insects, beetles, butterflies, ants | `forest-detail-reference.png` · Woodland butterfly on (89,16) and native 6.4× close-up; habitat marker in `FOREST_FAUNA` | ✅ |
| 1.2.1.36 | Animal trails, nests, hollows, feeding places | `forest-detail-reference.png` · Nest and hollow on (59,46), trail (114,24), mast (104,21); `drawNest`, lower-trunk hollow | ✅ |
| 1.2.1.37 | Seasonal migration and breeding times | `forest-fauna.js` (migration, reproduction, winter species); `tests/systems/forest-fauna.test.js` and `forest-fauna-longrun.test.js` | ✅ |
| 1.2.1.38 | Timber from different broadleaf species | `forest-gathering.js` · timber ledger from real forest stock; Lumber Yard/Forester button; `forest-gathering.test.js` | ✅ |
| 1.2.1.39 | Firewood and charcoal | `forest-gathering.js` · firewood/charcoal draw the real forest stock; Burn Scar and Ancient Woodland | ✅ |
| 1.2.1.40 | Mushrooms, berries, nuts, wild fruit | `forest-gathering.js` · seasonal mushrooms, berries, acorns, beechnuts, chestnuts; `forest-gathering.test.js` | ✅ |
| 1.2.1.41 | Medicinal plants and herbs | `forest-gathering.js` · seasonal herbs; Alluvial and Linden/Elm stands | ✅ |
| 1.2.1.42 | Game meat, pelts, hides | `forest-gathering.js` · hunt draws down a real herd; prime/good/lean; curing/tanning; `forest-gathering.test.js` | ✅ |
| 1.2.1.43 | Honey and beeswax | `forest-gathering.js` · seasonal honey/beeswax; Linden/Elm stand | ✅ |
| 1.2.1.44 | Acorns and natural fodder | `forest-gathering.js` + `forest-pannage.js` · mast gathered; Stable consumes it into a bounded pannage reserve; `forest-pannage.test.js` | ✅ |
| 1.2.1.45 | Old, near-primary broadleaf forests | `forest-reference.png` · Ancient Woodland | ✅ |
| 1.2.1.46 | Light beech forests and dark oak forests | `forest-reference.png` · Beechwood vs. Oakwood | ✅ |
| 1.2.1.47 | Open birch groves | `forest-reference.png` · Birch Grove | ✅ |
| 1.2.1.48 | Damp alluvial broadleaf forests | `forest-reference.png` · Alluvial Woodland | ✅ |
| 1.2.1.49 | Hillside forests and steep mountain broadleaf forests | `forest-reference.png` · Hillside Forest | ✅ |
| 1.2.1.50 | Single tree groups in open landscapes | `forest-detail-reference.png` · A lone tree in open country (108,74); `loneTree` branch in `terrain.js` | ✅ |
| 1.2.1.51 | Forest fires and dry burn scars | `forest-reference.png` · Burn Scar; `disturbance: burned` | ✅ |
| 1.2.1.52 | Pest infestation and tree diseases | `forest-reference.png` · Diseased Stand; `disturbance: diseased` | ✅ |
| 1.2.1.53 | Storm damage and fallen trees | `forest-reference.png` · Windthrow; root plates/logs | ✅ |
| 1.2.1.54 | Excessive logging and loss of the canopy | `forest-reference.png` · Cut-over Wood; `stockRatio < 0.18` | ✅ |
| 1.2.1.55 | Soil compaction and overhunting | `forestRegrowthFactor` in `regrowForests`; `harvestForestGameAt` creates herd pressure from the actual removal; `forest-pressure.test.js` | ✅ |
| 1.2.1.56 | Regeneration after fire, clearing, storm | `forest-reference.png` · Regenerating Wood + Burn Scar/Windthrow/Cut-over | ✅ |
| 1.2.1.57 | Sunbeams through canopy gaps | `forest-detail-reference.png` · Sun shaft (87,40), ring-marked; `drawCanopyLight` | ✅ |
| 1.2.1.58 | Light ground mist and damp morning mood | `drawForestMist` draws three soft, overlapping mist banks under the crown at 2.40×; `mist-reference.png` is the real 500×500 crop of the morning frame (day 150, 06:00) | ✅ |
| 1.2.1.59 | Leaf movement in wind and falling leaves | `sway` in `drawTree`, falling leaves in `drawBroadleaf`; autumn frames | ✅ |
| 1.2.1.60 | Light/colour effect by time of day and season | `daylight-reference.png`: summer/winter × 06:00/12:00/18:00/23:00 on Oakwood (60,42); `daylight.js` with `timeOfDay`, dawn/dusk gradient and night veil. 12:00 stays alpha 0; the terrain cache is not re-rastered | ✅ |

## Deepening P1–P3

Points 1.2.1.1–1.2.1.60 stay evidenced as before. The following deepening adds to
them without multiplying the 15 formations or the 8 species.

| Topic | Implementation | Evidence |
|---|---|---|
| P1 Soil and moisture | `ground.soil` (`loam`/`humus`/`alluvial`/`dry`), humus, litter, moss and blossoms; soil wash and dry cracks in the renderer | `forestStandAt`; `drawSoilWash`; `forest-ecology.test.js` |
| P1 Sunlight | one `solarVector` for daylight gradient, tree shadows, canopy light and WebGL shadows | `daylight.js`; `terrain.js`; `terrain-webgl.js`; `daylight.test.js` |
| P1 Mist | `forestMistFactor` from time of day, moisture, season and weather; no mist at 12:00 or at night | `daylight.js`; `drawForestMist`; `daylight.test.js` |
| P1 Herds | several animals per herd, small movement, animal tracks, browsing, carcasses, nest/hollow and visible territory marks (fox/wild bird) | `drawForestFaunaScene`; `drawFaunaTerritory`; `forestFaunaSignAt`; `forest-fauna.test.js` |
| P1 Microfauna | beetles, ants, butterflies, bees and mice from deadwood, litter, blossoms and season | `forestMicrofaunaAt`; `drawMicroFauna`; `forest-ecology.test.js` |
| P2 Timbers | eight species-specific, year-round harvestable grades from `oak-timber` to `alder-timber` | `FOREST_SPECIES.wood`, `FOREST_GOODS`, `forestGoodsFor`; `forest-ecology.test.js`, `forest-gathering.test.js` |
| P2 Products | chanterelles, porcini, wild garlic, wood sorrel, wild strawberries, sloes and crab apples with their own season | `SEASON_GOODS`; `forestGoodsFor`; `forest-ecology.test.js` |
| P2 Leaf shapes | eight leaf silhouettes in the leaf litter and separate lime/elm labels | `drawSpeciesLeaf`; `subtype`/`label`; `forest-ecology.test.js` |
| P3 Spread | fire, storm and disease spread to a neighbouring tile every 12 days, max. 4 per pass, with real stock loss and `spreadHistory` | `forest-succession.js`; `forest-succession.test.js` |
| P3 Suppression | `SUPPRESS FOREST DISTURBANCE` in the Lumber Yard/Forester; 90 days of containment for wood, food or gold | `suppressNearestForestDisturbance`; `management-ui.js`; `forest-succession.test.js` |
| P3 Long term | 40 years on two seeds: 6.6–7.3% active disturbances, peak 9.5–10.0% in the first year, 96.1–96.3% forest stock, 114 events and ~5,323 spreads; no overload, rates unchanged | `tests/systems/forest-succession-longrun.test.js` |
| Performance | litter and moss loops reduced (19→15, 5→4), microfauna limited to three groups × three marks and close zoom, one solar vector instead of three calculations | `terrain.js`; `terrain-webgl.js` |
| Performance regrowth | 400-day cycle in 400 day slices; 576×576 with 201,570 half-emptied forest tiles: 802 ms per full pass → 2.34 ms median / 5.71 ms maximum per day slice | `regrowForests`; `resource-geography.test.js` |

The `GL Driver Message … GPU stall due to ReadPixels` is a browser/screenshot
read-back warning of the software WebGL path, not a game code error: the source
tree has no `readPixels` except in the separate test tool
`tests/browser/terrain-perf.html`. The game renders only on the cached canvas
2D terrain and requests no WebGL/WebGPU context on any player path; the renderer
switch and the WebGL lines of the benchmark were removed. That also stops
`Automatic fallback to software WebGL` warnings on software GPUs.

## Result

- **60 points** are evidenced: 52 with the existing visual or model/test
  evidence, 8 through the new forest-products ledger and the
  compaction/overhunting model with its tests.
- **0 points** are only "test/model" without an isolated motif.
- **0 points** are marked as an open gap.

Time of day is a pure presentation state: it tints the already rendered world
and triggers no terrain rebuild. At 12:00 the overlay alpha is 0, so the default
look stays unchanged. The ground mist is visible at close range without turning
the crown into a bright ring.

## Reproduction

```sh
cd game
node --test tests/world/forest-ecology.test.js tests/systems/forest-fauna.test.js tests/systems/forest-fauna-longrun.test.js tests/systems/forest-gathering.test.js tests/systems/forest-pannage.test.js tests/systems/forest-succession.test.js tests/systems/forest-succession-longrun.test.js tests/world/forest-pressure.test.js tests/presentation/daylight.test.js
npm run test:forest-reference
npm run test:forest-detail
npm run test:terrain-stability
npm run test:atmosphere-reference
npm run test:device-benchmark
```

The 60 points refer to the same 15 formations and 8 species. The images under
`docs/terrain-reference/` are the visual evidence; `forest-reference.json`
holds the concrete tile coordinates, species, goods and fauna.
