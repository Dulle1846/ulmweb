# Trees and Vegetation — 1.3

**Spec:** `1.3.1–1.3.15` · **Runtime:** `world/tree-vegetation.js`, `systems/tree-vegetation.js` · **Survey:** Explore → `1.3 · BÄUME UND VEGETATION` · **Persistence:** bounded felling/planting/established/hedge/soil ledger (optional on old saves) · **Version:** `3.102.0`

## What this layer is

This is the named, player-facing parcel view over the woodland that the game
already simulates. It is deliberately not a second forest model:

- tree species, formation, age structure, canopy, understorey, deadwood, soil,
  goods and seasonal foliage come from `forestStandAt()`;
- local density, shrub cover, ground layers, gaps and regeneration come from
  `vegetationDensityAt()`;
- felling removes the shared `forestStock` through `harvestForest()`, the same
  path the lumber yard, thinning crew and forester use;
- afforestation calls the existing `reforestNearestForestTile()` planting crew
  and pays its real gold/food cost;
- gathering calls the existing `gatherForestProducts()` visit, and firebreaks
  call the existing `buildNearestForestFirebreak()` stewardship action;
- hedge crops and medicinal plants are written into the existing
  `forestGathering` stock, and `treeMedicineAt()` moves gathered herbs into the
  existing royal `health.medicineStock`.

What 1.3 adds is a parcel-level reading that names real tree cohorts — species,
height, crown, age stage, dead stems, stumps — together with the
shrub/hedge layer, flowers/grasses/ferns/herbs, rare and medicinal plants, soil
grade, altitude/climate band, leaf phase and fire/regeneration state. The same
reading feeds the panel, the felling choice, planting validation, annual
survival and the harvest focus.

## Species traits

Every catalogued species (temperate, tropical and future catalog entries) gets a
deterministic trait record from `treeTraitsFor(id)`. Explicit temperate traits
and derived tropical traits carry:

| Trait | Effect in play |
| --- | --- |
| `growth` | Sapling clock; `treeSaplingGrowthFor()` lets birch mature years before oak or yew. |
| `lifespan` | Age stage and natural death; old-growth species keep veteran and dead cohorts longer. |
| `timberYield` | Multiplies felled timber volume through `fellYield()`. |
| `timberValue` | Adds a real gold premium for valuable timber through `fellValue()`. |
| `shade`, `drought`, `fire` | Site reading, rare-plant conditions and fire/regeneration context. |
| `soilHumus`, `compactionTolerance`, `coppice` | `soilHumus` changes the shared soil grade; the others shape hedge condition and yield. |

The panel prints Wuchs, Leben, Holz, Wert, Trocken and Feuer per species. Oak
and yew carry slow, long-lived, valuable timber; birch and alder are fast
pioneers; spruce and pine carry high fire load and lower humus quality. The
traits are not labels: `fellTreeAt()` uses the selected tree's `yieldFactor`
and `timberValue`, so the same six cuts produce different wood and gold on
different species; `treeSaplingGrowthFor()` makes birch reach the four-year
cohort threshold before oak; and the dominant species' `soilHumus` is part of
the shared soil grade that controls germination, growth and rare plants.

## Site fit and planting

`treeSiteFitFor(id, stand, soil, altitude, climate)` is shared by the planting
chooser and the annual survival pass. It weighs the regional species mix, soil
bias, climate zone, altitude band, moisture and existing cohorts. A native
recommendation carries a high fit. The chooser deliberately also exposes up to
two **foreign** choices.

- A site-suited sapling keeps vitality, matures and enters the permanent
  `established` cohort.
- A climate- or altitude-foreign sapling is marked `foreign`, loses vitality
  every year and becomes a dead cohort rather than silently surviving.
- The player sees the real fit percentage and the note
  `Standortfremd · Ausfallrisiko` before paying.

## Cohorts and age

Planted records now carry `age`, `health`, `siteFit`, `foreign` and `dead`.
After four sapling years they become a permanent `established` cohort with the
same fields. The parcel derives named cohorts from those records plus natural
cohorts from the shared stand:

```
Setzling (< 5 J.) → jung (< 25 J.) → reif (< 62 % der Lebensdauer)
→ alt (< Lebensdauer) → stehend abgestorben
```

The annual `updateTreeVegetation()` pass, not a frame loop, advances age and
vitality. A hedge shelters young cohorts; compaction and competition reduce
vitality; fire lowers it; old age and a failed foreign planting end in a dead
cohort. A dead cohort still appears as a named stem and yields less, different
material when felled. Natural cohorts derive their age from the world year and
the stand's regeneration structure, so the named stand ages even on a parcel
the player never touched. `dynamics.naturalRegeneration`, `competition`,
`mortality` and the named stem count expose that change.

## Bounded ledger

The ledger records only the player's own marks. It is additive on old saves; all
new fields are optional.

| Field | Bound | Purpose |
| --- | --- | --- |
| `tiles` | 512 parcels | only tiles the player actually worked |
| `felled` per tile | 6 | one stump with species, age, height, year, material and premium |
| `planted` per tile | 3 | saplings with age, health, site fit, foreign/dead state |
| `established` per tile | 3 species | permanent, aging cohorts with health and site fit |
| `hedge` per tile | 1 | species, planted year, age, health, cover, dead state, last crop year |
| `soil` per tile | ±0.18 | bounded local humus/compaction effect |
| history | 24 entries | fell, plant, clear, hedge and medicine actions |
| stump life | 25 years | visible stump, then weathered away |

A fresh real fells, plants and hedges nothing, so its stock, economy, terrain
and campaign results are unchanged. The annual pass walks only the bounded
ledger; the per-frame renderer asks O(1) stump/sapling/hedge questions per
visible tile. No map-wide scan is added.

## The fifteen points

| ID | Point | Status | Implementation and evidence |
|---|---|---|---|
| 1.3.1 | Different tree species | **implemented** | Shared `FOREST_SPECIES` and regional mixes; every species has effective traits. `treeTraitsFor()`, `canopy`, `speciesTraits`; traits change felling yield/value and planting fit. |
| 1.3.2 | Different sizes and growth forms | **implemented** | Species height/crown/form plus age-scaled named stems and cohorts. `buildIndividuals()`, `cohortTree()`, `canopyCohorts()`. |
| 1.3.3 | Different tree densities | **implemented** | Shared density bands, canopy closure and stock ratio drive named stems, natural cohort counts and `dynamics.competition`; felling lowers both stock and living stems. |
| 1.3.4 | Old, young and dead trees | **implemented** | Persistent cohorts age through seedling/young/mature/old/dead; natural cohorts derive age from the world year; dead cohorts remain named and yield less material. |
| 1.3.5 | Tree species depending on the biome | **implemented** | Formations and regional types select the stand; `treeSiteFitFor()` reads the same species mix and soil for planting and survival. |
| 1.3.6 | Tree species depending on altitude and climate | **implemented** | `altitudeBandFor()` and climate fit decide native vs foreign; foreign planting demonstrably fails in the annual pass. |
| 1.3.7 | Leaf change through the year | **implemented** | `leafPhaseFor()` reads `seasonalState()`; survey refreshes on `kac:season-change`. |
| 1.3.8 | Trees can be felled | **implemented** | `fellTreeAt()` selects a named stem, calls `harvestForest()`, pays real wood and a species-dependent value premium. |
| 1.3.9 | Stumps remain after felling | **implemented** | One bounded stump entry per cut with species, age, height, year, material; terrain draws it for 25 years. |
| 1.3.10 | Regrowing trees and afforestation | **implemented** | Natural cohorts age from the shared stand; Aufforsten offers native and deliberately foreign species, validates against target site fit, pays the existing crew and records aging saplings. |
| 1.3.11 | Forest fires and natural regeneration | **implemented** | Shared succession owns ignition, spread, firebreaks and recovery; hedges lower the parcel fire risk; fire scars lower cohort vitality. No second fire sim. |
| 1.3.12 | Shrubs, bushes and hedges | **implemented** | `manageTreeHedgeAt()` plants or tends a real hedge for gold/wood, with age, health, cover, annual crop and measurable erosion, compaction, seedling-shelter and fire effects. The map draws active/dead hedges. |
| 1.3.13 | Flowers, grasses, ferns and herbs | **implemented** | The layer reads season, soil and stand structure; `treeGatherAt()` focuses all in-season ground goods; hedge crops enter the same gathering ledger. |
| 1.3.14 | Rare plants and medicinal plants | **implemented** | `RARE_UNDERSTORY` plus density/age/soil conditions; seasonal availability, focused gathering and `treeMedicineAt()` conversion into royal medicine. No parallel inventory. |
| 1.3.15 | Vegetation depending on soil quality | **implemented** | `soilFor()` derives growth and germination factors; they change natural cohort size/health, planting fit, hedge condition and rare-plant chance. Felling, planting, stump clearing and hedge care move the bounded local soil effect in both directions, and the annual pass lets it recover. |

## Player flow

1. Open **Explore** and scroll to `1.3 · BÄUME UND VEGETATION`.
2. Read species traits, named stems, cohort ages/vitality, understorey, rare
   plants, soil, altitude, leaf phase and fire state.
3. **BAUM FÄLLEN** takes one named stem. Stock falls, species-specific timber and
   value rise, a stump stays and the map redraws once. Dead stems yield less.
4. **ARTENWAHL** lists up to three native species plus two foreign choices.
   Native species keep vitality; foreign species visibly wither and become dead
   cohorts.
5. **AUFFORSTEN** sends the existing planting crew to a restorable clearing
   within two tiles (8 gold + 5 food), restores real stock and records aging
   saplings. After four years they enter the permanent cohort list.
6. **SAMMELN** harvests the in-season understorey, including flowers, grasses,
   ferns, herbs and ripe rare plants, through the shared cooldown ledger.
7. **HECKE ANLEGEN / PFLEGEN** plants or tends a hedge (hazel, willow or rowan)
   for real resources. It adds annual crops, loosens soil, shelters young
   cohorts and is part of the shared fire gate: a full hedge blocks new
   ignition, a young or dead one only slows or fails to stop it. Its age and
   health are saved.
8. **HEILMITTEL** converts gathered medicinal stock into royal medicine through
   the existing health system.
9. **BRANDSCHNEISE** creates a protected strip in the shared succession model.
10. **STUMPF RODEN** removes one aged stump, returns a little firewood and
    relieves local compaction.

All actions are deterministic, bounded and paid through the normal economy.
Sacred groves still refuse felling and firebreak clearing through the shared
guards.

## Verification

- `tests/world/tree-vegetation.test.js` — manifest, determinism, species
  traits, age/size/form, seasonal layers, stumps/saplings, stock-linked density,
  soil grades, native/foreign planting lists, established cohorts and a real
  shared stand.
- `tests/systems/tree-vegetation.test.js` — real timber/value, bounded felling,
  species choice, foreign failure, suited cohort aging, hedge costs/effects,
  real medicine conversion, natural cohort aging, species growth/soil effects,
  the shared hedge fire gate, save round-trip and malformed-save rejection.
- `tests/browser/tree-vegetation-ui.mjs` — 1440×900 and 390×844 player proof:
  fifteen points, felling, gathering, hedge, medicine, firebreak, stump
  clearing, species planting, seasonal change, normal save/load and screenshots,
  with 0 console errors and 44-px touch targets.

Current verification is recorded in `CHANGELOG.md` for `3.102.0`.
