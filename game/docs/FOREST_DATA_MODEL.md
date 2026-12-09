# Forest Data Model, Performance and Modding — 1.2.23.1.121–150

> **Status: implemented (v3.71.0).** The thirty points from **E. Simulation,
> data model and performance** live in `js/world/forest-model.js`. The module
> does not build a second simulation: it reads the existing regional types,
> stands, soils, succession profiles and RNG streams and provides from them the
> matrices, indices and budgets that Atlas, disturbance spread, regeneration
> and save share. Since 3.70.0 the most important read values are also wired
> into the running simulation: fire, windthrow and flood choose and spread real
> disturbances; erosion, biodiversity and seed stock change stock loss,
> regeneration and the harvest of non-wood products. The 30 points also stand
> as a machine-readable manifest `FOREST_MODEL_REQUIREMENTS` in the code; the
> spec audit reads this manifest directly.

## 1. One shared data path

Every forest tile still runs through:

`regional-forests.js` (type, IDs, climate/height windows)
→ `forest-ecology.js` (`forestStandAt`, soil, structure, phenology)
→ `forest-model.js` (matrices, water, erosion, biodiversity, chunk budget)
→ `forest-succession.js` (disturbance, age, neighbourhood, event RNG)
→ `resource-geography.js` (model-driven regeneration, stock, save)
→ `forest-gathering.js` (biodiversity factor of the non-wood harvest)
→ `forest-atlas-panel.js` (player view with live pulse).

`forest-model.js` stays a shared **read layer** over the one forest, but no
longer a dead Atlas table. It stores no second forest state and writes no tile
of its own. The only persisted addition is the version marker in the resource
snapshot; the type IDs themselves are still derived deterministically from the
seed.

## 2. The thirty points

| Point | Implementation | Public function |
|---|---|---|
| 121 | Stable IDs `1.2.23.1.001`–`060`, legacy index migration | `forestTypeIdFor`, `forestTypeIdFromLegacy` |
| 122 | Normalised weights from climate, height, temperature and moisture | `forestRegionalWeightsFor` |
| 123 | Height window per type and per tree species | `forestLimitsFor` |
| 124 | Temperature, frost and precipitation windows | `forestClimateEnvelopeFor` |
| 125 | Soil matrix from nutrient, pH, water storage, drainage and erosion | `forestSoilFor` |
| 126 | Moisture index and habitat class floodplain/mire/dry forest | `forestMoistureIndexFor` |
| 127 | Disturbance matrix fire, storm, ice, flood, disease; chooses real events | `forestDisturbanceMatrixFor`, `forestDisturbanceKindFor` |
| 128 | Succession matrix with fresh → regeneration → young forest → recovered → closed | `forestSuccessionMatrixFor` |
| 129 | Regional species pool for trees, animals and undergrowth | `forestSpeciesPoolFor` |
| 130 | Four LOD levels with tree spacing, shadow and tree cap | `forestLodFor` |
| 131 | Deterministic chunk precomputation with bounded sample | `precomputeForestChunk` |
| 132 | Annual cadence on the existing 400-day calendar | `forestAnnualCadenceFor` |
| 133 | Leaf, blossom and fruit phase from the stand | `forestPhenologyFor` |
| 134 | Stable region seed from seed, coordinate and type | `forestRegionSeedFor` |
| 135 | Versioned save marker | `forestModelSaveMeta` |
| 136 | Migration of old `forestKind` indices without forest loss | `migrateForestModelSave` |
| 137 | Modding schema for custom types | `validateForestTypeDefinition` |
| 138 | Catalogue-wide validation of IDs, species and weights | `validateForestModelCatalog` |
| 139 | Telemetry for chunks, cache, runtime and seen types | `forestModelTelemetrySnapshot` |
| 140 | Fixed work budget per chunk | `forestChunkBudgetFor` |
| 141 | Cached limits, species pools, distributions and chunks | `forestModelCacheStats` |
| 142 | Spatial index for animals, resources and neighbour search | `buildForestSpatialIndex` |
| 143 | Eight-neighbour rule for forest edges and transitions | `forestNeighboursFor` |
| 144 | Fire spread with wind direction and cell neighbours, live in succession | `forestFireSpreadFor` |
| 145 | Windthrow with direction, stand age and salvage wood, live in succession | `forestWindthrowFor` |
| 146 | Water flow through floodplains and fen forests; flood event and spread | `forestWaterFlowFor`, `forestFloodPressureFor`, `forestDisturbanceKindFor` |
| 147 | Erosion after clearcut or fire; raises stock loss and slows regeneration | `forestErosionFor` |
| 148 | Regeneration of cleared land over decades; real growth in `regrowForests` | `forestRegenerationFor` |
| 149 | Biodiversity index per forest type; lowers stock loss and raises non-wood harvest | `forestBiodiversityFor` |
| 150 | Separate seeds for vegetation, animals and events | `forestRngSeedFor` |

## 3. Site and climate matrix

The distribution is not a new random generator. For a climate the matching
types are filtered and weighted with their priority and three window fits:

```text
fit = 0.38 * fit(height) + 0.34 * fit(temperature) + 0.28 * fit(moisture)
weight = priority * (0.2 + fit * 0.8)
share = weight / sum(weight)
```

`fit` is 1 inside the species-specific window and falls with distance outside
it. The distribution therefore stays continuous across climate borders without
a tile jumping between ten similar types. The sum of all `share` is exactly 1.
The result is cached by climate and by site values rounded to two decimals.

The soil matrix combines the existing `BIOME_SOIL_TYPES` with humus, acidity,
water level and canopy closure. The pH lies between 4.2 and 7.4; the classes
`poor/moderate/rich`, `acidic/neutral/alkaline` and `dry/fresh/retentive` are
pure display and rule helpers. The moisture index weights moisture, wetness,
water holes and the regional flood factor. From that follow `dry`, `fresh`,
`moist`, `wet`, `flooded` as well as the habitats `dry-forest`, `upland`,
`mire` and `floodplain`. `forestFloodPressureFor` links this index with water
flow, the regional flood factor and rain/snowmelt. The 3.70.0 formation
`flooded` has its own succession profile (`freshDays: 40`, `regrowthDays: 120`,
`youngDays: 280`, `recoveredDays: 420`, `severity: 0.46`, `spreadChance: 0.14`)
and its own formation index 59; the old indices 0–58 stay unchanged.

## 4. Disturbance, succession and neighbourhood

The disturbance matrix reads the existing stand values `fireRisk`,
`windExposure`, `snowPotential`, `pestRisk` and the regional flood factor. It
invents no new random events; it makes the composition visible and provides a
rough return time.

The succession matrix uses exactly the thresholds from
`FOREST_SUCCESSION_PROFILES` and `forestSuccessionStage`:

| Stage | Transition |
|---|---|
| fresh | `freshDays` → regrowth |
| regrowth | `regrowthDays` → young |
| young | `youngDays` → recovered |
| recovered | `recoveredDays` → closed |

The spread in `forest-succession.js` uses the same `forestNeighbourOrderFor`
order as the model. In a storm the downwind neighbours are checked first; in
calm weather the deterministic seed hash still decides the start. The eight
neighbours stay bounded to the map; edge tiles have three, interior tiles eight
valid neighbours.

Since 3.70.0 the matrix is no longer only display:

- `spawnDisturbance` draws the event from the separate `forest-events` stream
  and asks `forestDisturbanceKindFor`. A damp floodplain/fen forest can thus
  receive a real `flooded` event; dry sites cannot.
- `spreadDisturbances` reads the neighbours of each source through the spatial
  index, lets fire follow the wind, windthrow follow age/exposure and flood
  spread only to wet targets. The spread stays limited to one neighbour per
  source and interval.
- The stock loss of a new event combines the disturbance factor with erosion
  and biodiversity. A biodiverse, closed stand loses less than a monoculture on
  an erosion-prone slope.
- `forestSuccessionStats()` gives the Atlas active, contained and recovered
  disturbances as well as counters per type, without copying the tiles.

## 5. Chunks, LOD and budget

`precomputeForestChunk` samples at most 16 points per 16×16 chunk. The sample
is tied to the LOD tier:

| LOD | Zoom | Step | Trees/chunk | Shadows |
|---|---:|---:|---:|---|
| detail | ≥ 0.95 | 1 | 48 | full |
| canopy | ≥ 0.55 | 1 | 24 | ambient |
| mass | ≥ 0.28 | 2 | 10 | none |
| impostor | < 0.28 | 6 | 3 | none |

The work budget is `maxStands: 16`, `maxTypes: 8`, `maxTrees` per LOD and
`maxMs: 1.6` (detail) or `0.8`. `withinBudget` refers to the **amount of work**,
not to a shaky wall clock: a slow CI machine must not make the test wrongly
red. The actual runtime is in `elapsedMs` and in the telemetry.

The caches are hard bounded:

- distributions: 64 entries,
- limits: 64,
- species pools: 64,
- chunks: 64.

On overflow the oldest entry is evicted. `forestModelCacheStats` makes the
sizes visible; `clearForestModelCaches` empties them for tests and seed
changes. The telemetry keeps at most eight recent chunk samples and counts
chunks, cache hits, misses, maximum time and seen types.

## 6. Fire, windthrow, water, erosion and regeneration

- **Fire:** `forestFireSpreadFor` scores the eight neighbours with their
  `fireRisk`, the wind alignment and the seasonal dryness factor. In
  `spreadDisturbances` this becomes the first valid neighbour cell; the wind
  comes from `state.wind`, the dryness from the model stand.
- **Windthrow:** `forestWindthrowFor` derives the direction from the stand seed;
  age and wind exposure raise the risk, shallow-rooted stands additionally.
  `salvage` is the rough salvage wood amount. Succession uses the downwind
  neighbour cell and the stand-age penalty.
- **Water:** `forestWaterFlowFor` links wetness, moisture, flood and slope.
  Floodplains and fen forests are marked as `floodplain`/`mire`.
  `forestFloodPressureFor` turns that into the real probability of a flood
  event; the spread may flood only wet targets.
- **Erosion:** `forestErosionFor` combines soil erodibility, open canopy, slope,
  disturbance and water flow. Clearcut and fire lie clearly above closed old
  growth. The value raises the loss of a new event and lengthens regeneration.
- **Regeneration:** `forestRegenerationFor` uses the existing
  `forestRegrowthFactor`, the seed stock, mother trees and the erosion surcharge.
  `regrowForests` writes the growth into `forestStock`; the years to canopy
  closure stay a display, not a new tick loop.
- **Biodiversity:** `forestBiodiversityFor` weights species diversity, deadwood,
  canopy layers, faunal richness and age class into 0–100 %. A high index
  buffers disturbance losses and raises the yield of berries, mushrooms, resin
  and other non-wood products in `forest-gathering.js`.

## 7. Save and migration

New resource snapshots carry:

```js
{
  version: 1,
  forestModelVersion: 1,
  forest: [...],
  stone: [...],
  forestCapacity: [...],
  stoneCapacity: [...]
}
```

`restoreResourceGeography` still accepts snapshots without
`forestModelVersion`. The marker is optional; an old 3.66 save loads without
forest loss. `migrateForestModelSave` translates old `forestKind` indices
(1-based) into stable IDs and deduplicates them. `validateForestModelSave`
rejects unknown IDs, duplicates and foreign versions. The type IDs themselves
are not saved as a required field, because they follow deterministically from
seed, catalogue and site.

## 8. Modding

A custom type must pass `validateForestTypeDefinition`:

- `id`: `1.2.23.1.NNN` or `mod:name`,
- `key`, `label`, `climates`, `formations`,
- `temp`, `moisture`, `height` as ascending values in `[0,1]`,
- `priority` as a number 0.5–20 in half steps,
- weighted `species`, `goods`, `fauna`.

`validateForestModelCatalog` also checks unique IDs and keys as well as weight
sums. The 60 built-in types pass the validator; a mod type with a negative
species weight is rejected with a concrete error message.

## 9. RNG streams and determinism

`FOREST_RNG_STREAMS` separates:

- `forest-vegetation`,
- `forest-animals`,
- `forest-events`.

`forestRngSeedFor(stream, seed, x, y)` salts the stand seed with the stream
name. Vegetation, animal and event logic can therefore roll independently
without an extra animal decision shifting the tree species distribution. All
functions are pure reads; they change no global counter.

## 10. Player view

The FORESTS atlas shows eight additional rows per present type:

- `MODEL` — stable ID, regional share, temperature/moisture/height window,
- `SOIL / WATER` — soil, pH, nutrient, water storage, moisture class,
- `DISTURBANCE` — fire, storm, ice, flood, succession stage, return time,
- `PERFORMANCE` — LOD, trees/chunk, chunk ID, work budget, vegetation RNG,
- `WATER` — floodplain/mire/upland, water flow, flood pressure, retention,
- `EROSION` — erosion class, soil loss, risk, mitigation,
- `RECOVERY` — years to canopy closure, trajectory, seed bank, mother trees,
- `HABITAT` — biodiversity, layers, faunal richness, deadwood.

Above the maps stands a **LIVE ECOLOGY PULSE**. It reads the real active,
contained and recovered disturbances from `forestSuccessionStats`, counts flood
events, shows a bounded 16×16 chunk with LOD/budget and the hit rate of the
model cache. The pulse adds no extra tick work: it is computed only when the
Atlas opens or refreshes.

The rows are derived from the same stand that the forester and the harvest
read. They show no invented numbers and no `NaN` placeholders.

## 11. Proofs

- `tests/world/forest-model.test.js` — 15 tests over all 30 points, including
  manifest, IDs, weights, soil, moisture, disturbance, succession, species pool,
  LOD, chunk/cache/telemetry, save migration, modding, spatial index,
  neighbourhood, fire, windthrow, water, erosion, regeneration, biodiversity
  and RNG. The new flood test checks flood pressure, matrix and formation.
- `tests/presentation/forest-atlas.test.js` — the eight model rows and the live
  pulse with a bounded chunk.
- `tests/world/regional-forests.test.js` — save roundtrip and an old save
  without a marker.
- `tests/systems/forest-succession.test.js` — spread, control, a reproducible
  flood on a damp realm and the event choice from the separate RNG stream.
- `tests/browser/regional-forest-reference.mjs` — real browser run with 60
  atlas maps, 10 model blocks, the eight model rows, the live pulse, three
  rendered stills and no `undefined`/`NaN` or console error message.

## 12. What 3.70.0 actually rewired

| Area | Before | Now |
|---|---|---|
| Flood | matrix row and moisture label | own profile, own formation, event choice, spread only to wet targets, control costs food/gold |
| Fire | spread by fixed factor | neighbour risk, wind direction, dryness, first valid neighbour |
| Windthrow | blanket neighbour loss | direction, stand age, exposure, salvage wood |
| Erosion | display | raises loss, slows regeneration |
| Biodiversity | display | buffers loss, raises non-wood harvest |
| Regeneration | global factor | `forestRegenerationFor` in `regrowForests` |
| Player view | four model rows | eight rows plus live pulse, chunk and cache |

## 13. What 3.71.0 newly wired: stewardship and regional history

Succession is now also the place for real forestry decisions.
`forest-succession.js` runs version 2 of the saved model:

| Field | Meaning |
|---|---|
| `breaks` | bounded firebreaks per tile with an expiry date; `forestFireMayEnter()` is read by ignition and spread together |
| `drainage` | permanent drainage decision per wet tile; `forestStewardshipAt()` reads it even without a disturbance |
| `stewardshipHistory` | bounded player orders with year, area, cost, stock before/after, flood and biodiversity effect |
| `revision` | invalidates habitat and Atlas caches when an order changes a stand |

The four actions are not a parallel ecology:

- **Afforestation** raises the real `forestStock` of a 3×3 cleared patch. The
  amount comes from `forestBiodiversityFor`, `forestErosionFor`,
  `forestRegenerationFor`, stand age and site matrix.
- **Firebreak** stores a 3×3 protective belt. Fire can neither ignite it
  naturally nor jump it; other disturbances stay possible.
- **Controlled burning** creates a real `burned` succession event, takes stock,
  delivers salvage wood to the economy and can escape at high fire risk. The
  roll comes from its own `forest-stewardship` RNG stream.
- **Drainage/restoration** changes `wetness`, `forestFloodPressureFor`,
  `forestWaterFlowFor`, `forestBiodiversityFor` and the habitat grade. The
  decision survives save, load and the turn of the year; restoration returns
  the natural water level.

The Atlas shows per present region an expandable chronicle with biodiversity,
erosion, flood, moisture and regeneration in real percentages, acute
disturbances, areas and recovery progress as well as the player's orders. Old
version-1 saves keep every disturbance tile and every forest stock; the new
registers start empty.

The relevant proofs are `tests/systems/forest-succession.test.js`,
`tests/presentation/forest-atlas.test.js` and
`tests/browser/forest-stewardship-actions.mjs`.
