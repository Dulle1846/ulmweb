# Trees and Vegetation — 1.3

**Spec:** `1.3.1–1.3.15` · **Runtime:** `world/tree-vegetation.js`, `systems/tree-vegetation.js` · **Survey:** Explore → `1.3 · BÄUME UND VEGETATION` · **Persistence:** bounded felling/planting/established/soil ledger (optional on old saves)

## What this layer is

This is the named, player-facing parcel view over the woodland that the game
already simulates. It is deliberately not a second forest model:

- the tree species, formation, age structure, canopy, understorey, deadwood,
  soil, goods and seasonal foliage come from `forestStandAt()`;
- the local density, shrub cover, ground layer, gaps and regeneration come from
  `vegetationDensityAt()`;
- felling removes the shared `forestStock` through `harvestForest()`, the same
  path the lumber yard, thinning crew and forester use;
- afforestation calls the existing `reforestNearestForestTile()` planting crew
  and pays its real gold/food cost;
- gathering calls the existing `gatherForestProducts()` visit, and firebreaks
  call the existing `buildNearestForestFirebreak()` stewardship action.

What 1.3 adds is a parcel-level reading that names individual tree cohorts on a
tile — species, height, crown, age class, dead stems, stumps — together with the
shrub/hedge layer, flowers/grasses/ferns/herbs, rare and medicinal plants, soil
grade, altitude/climate band, leaf phase and fire/regeneration state. It also
adds a small persisted ledger for the player's own marks:

| Field | Bound | Purpose |
| --- | --- | --- |
| `tiles` | 512 parcels | only tiles the player actually felled or planted |
| `felled` per tile | 6 | each entry is one stump with species, age, height and year |
| `planted` per tile | 3 | sapling records, four growth years |
| `established` per tile | 3 species | permanent species cohorts after the saplings mature |
| `soil` per tile | ±0.18 | bounded local humus/compaction effect from cuts and planting |
| history | 24 entries | visible chronicle of the last woodland actions |
| stump life | 25 years | stumps remain visible, then weather away |

A fresh real fells and plants nothing, so its stock, economy, terrain and
campaign results are unchanged. The annual pass walks only the bounded ledger,
never the map.

## The fifteen points

| ID | Point | Status | Implementation and evidence |
|---|---|---|---|
| 1.3.1 | Different tree species | **implemented** | Shared `FOREST_SPECIES` and regional species mixes; the parcel names up to five canopy cohorts with shares and timber. `treeVegetationAt()` `canopy`; `tests/world/tree-vegetation.test.js`. |
| 1.3.2 | Different sizes and growth forms | **implemented** | Species height/crown/form plus young/mature/old/dead age scaling; each named stem carries height, crown and form. `buildIndividuals()`, `canopyCohorts()`. |
| 1.3.3 | Different tree densities | **implemented** | The shared density bands and canopy closure decide the number of named stems (1–5) and the 1–5 density band; felling lowers both the shared stock ratio and the number of named living stems. `treeVegetationAt().densityBand`, `buildIndividuals()`. |
| 1.3.4 | Old, young and dead trees | **implemented** | `ageStructure` selects young, mature and ancient stems; dead stems come from deadwood/disturbance. The survey renders each age class and a dead marker. |
| 1.3.5 | Tree species depending on the biome | **implemented** | The 59 formations and 60 regional forest types already select species by site; the parcel reports the regional label, species mix and biome. |
| 1.3.6 | Tree species depending on altitude and climate | **implemented** | `altitudeBandFor()` exposes lowland/hill/montane/subalpine and the climate string; formation selection already responds to height, temperature and climate. |
| 1.3.7 | Leaf change through the year | **implemented** | `leafPhaseFor()` reads the shared `seasonalState()`: budding/leaf/turning/bare for deciduous woods, evergreen for conifers and tropical canopies. Survey refreshes on `kac:season-change`. |
| 1.3.8 | Trees can be felled | **implemented** | `fellTreeAt()` selects a named stem, calls `harvestForest()` and adds the real timber to the realm. The button is disabled with a reason when the stock is too low or the parcel is full. |
| 1.3.9 | Stumps remain after felling | **implemented** | Each felling writes a stump entry with species, age, height and year. The terrain draws the stump from the ledger and the survey ages the record; stumps persist 25 years. `drawParcelTraces()`. |
| 1.3.10 | Regrowing trees and afforestation | **implemented** | Natural regrowth is the existing stock/succession model. Aufforsten offers three native, soil- and climate-aware species; the chosen species is validated against the target parcel, paid through `reforestNearestForestTile()` (8 gold + 5 food), and recorded as saplings. After four growth years the saplings become a permanent `established` species cohort on the parcel, visible in the survey and in saves. |
| 1.3.11 | Forest fires and natural regeneration | **implemented** | The shared succession model owns ignition, spread, firebreaks, controlled burns and recovery. The parcel reports fire risk, burned/recovering stage and the natural-regeneration note, and its BRANDSCHNEISE action builds a real protected strip through `buildNearestForestFirebreak()`, paying the existing wood/gold cost. No second fire sim. |
| 1.3.12 | Shrubs, bushes and hedges | **implemented** | `buildUnderstory()` names the shrub, hedge, flower, grass, fern and herb layers with cover values. Hedges appear on edges and clearings of wooded tiles. |
| 1.3.13 | Flowers, grasses, ferns and herbs | **implemented** | The same layer reads the stand understorey and density structure; the survey shows each layer as active/inactive with a percentage. |
| 1.3.14 | Rare plants and medicinal plants | **implemented** | `RARE_UNDERSTORY` maps twelve site-bound plants (Bärlauch, Baldrian, Eibe, Trüffel, Zunderschwamm and others) to soil, habitat and existing `FOREST_GOODS`. Findings show rarity, medicinal use, season availability and a note. SAMMELN makes a real gather visit through `gatherForestProducts()` with the ripe rare plants focused into the same stock/cooldown ledger. |
| 1.3.15 | Vegetation depending on soil quality | **implemented** | `soilFor()` derives poor/thin/moderate/rich/deep from humus, mycorrhiza, litter quality and compaction; the grade changes the favoured species and the rare-plant chance. Felling adds bounded compaction and removes a little humus, planting and stump clearing loosen the soil, and the annual pass heals it. The effect is saved per parcel and shown as BODENWIRKUNG. |

## Player flow

1. Open **Explore** and scroll to `1.3 · BÄUME UND VEGETATION`.
2. The parcel follows the same PREV/NEXT survey tile as 1.2.17 and 1.2.18.
3. Read the species mix, named stems, age bars, understorey, rare plants, soil,
   altitude, leaf phase and fire state.
4. **BAUM FÄLLEN** takes one named stem. Stock falls, timber rises, a stump
   stays and the map redraws its forest decoration once.
5. **ARTENWAHL** picks one of the three native species recommended for the
   parcel; soil, climate, altitude and existing cohorts shape the list.
6. **AUFFORSTEN** sends the existing planting crew to a restorable clearing
   within two tiles. It costs 8 gold and 5 food, restores real stock and shows
   the new saplings in the parcel and on the map. After four years they become
   a permanent established cohort instead of disappearing.
7. **SAMMELN** harvests the ripe understorey and rare/medicinal plants through
   the shared seasonal gather ledger, including real cooldowns and stock.
8. **BRANDSCHNEISE** creates a protected strip in the existing forest
   succession model; the parcel shows the remaining days of cover.
9. **STUMPF RODEN** removes one aged stump, returns a little firewood and
   relieves local soil compaction.

All actions are deterministic, bounded and reversible only through the normal
economy (planting costs resources; felling is limited by the stand's stock).
Sacred groves still refuse felling and firebreak clearing through the shared
guards.

## Tests

- `tests/world/tree-vegetation.test.js` — 15-point manifest, determinism,
  species/age/size naming, seasonal leaf phases and seasonal understorey,
  stumps/saplings, stock-linked density, soil grades and soil effects,
  native planting recommendations, established cohorts, rare plants,
  altitude/climate and a real shared stand.
- `tests/systems/tree-vegetation.test.js` — real stock and timber, bounded
  felling, species choice, soil pressure, mature established cohorts, real
  gather/firebreak/stump actions, 25-year stump life, annual ledger-only pass,
  save round-trip and malformed-save rejection.
- `tests/browser/tree-vegetation-ui.mjs` — desktop and phone player path:
  fifteen points, felling, gathering, firebreak, stump clearing, species
  planting, save and screenshots.
