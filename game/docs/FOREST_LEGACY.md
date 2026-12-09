# Long-term forest systems, events, modding and QA (3.89.0)

**Points:** `1.2.23.1.271–300` · **Status: implemented and wired**  
**Yearly pass:** once a year in the existing annual maintenance chain  
**Save:** additive under `state.forestLegacy`, schema 15 stays unchanged

## What the player sees

The **Forest Legacy** block sits in the Forest Atlas under forest culture and
forest war. Ten provincial forests show their regional forest type, climate
pressure, elevation, species cohorts, six hazard chronicles, growth rings,
three century projections and their real actions. The display is a reader over
the same ledger the yearly simulation writes; it creates no second map and no
second tick.

Each forest is a province, not its own forest type: the ten regions use the
existing `REGIONAL_FOREST_TYPES`, `REGIONAL_SPECIES`, `FOREST_FAUNA` and
`FOREST_CULTURE_REGIONS`. That keeps the 60 forest formations and their
existing ecology, harvest and atlas paths the only source for timber, species
and presentation.

## The 30 points and their live consumer

| Point | System | Live consumer |
|---|---|---|
| 271 | Forest succession across centuries | `forestLegacyCentury`, yearly phase change |
| 272 | Slow climate shift of forest types | `getClimateDrift`, `region.climateShift`, type change |
| 273 | Species migration into cooler elevations | `advanceSpeciesMigration` |
| 274 | Local extinction of tree and animal species | `advanceExtinctionRisk` |
| 275 | Reintroduction of vanished species | `reintroduceForestSpecies` |
| 276 | Nature conservation as a political decision | `setForestConservationLaw` |
| 277 | Protected areas with their own rules | `protectForestRegion`, `forestLegacyRegionRules` |
| 278 | Afforestation and reforestation | `afforestForestRegion`, nursery |
| 279 | Forest fire as a regional major event | `applyForestHazard("fire")`, `advanceHazards` |
| 280 | Drought with tree die-off and harvest failure | `applyForestHazard("drought")`, `advanceHazards` |
| 281 | Storms with windthrow and debris | `applyForestHazard("storm")`, `advanceHazards` |
| 282 | Insect outbreaks in conifer forests | `applyForestHazard("insect")`, `advanceHazards` |
| 283 | Invasive species with displacement | `applyForestHazard("invasive")`, `advanceHazards` |
| 284 | Fungal epidemics with regional hosts | `applyForestHazard("fungus")`, `advanceHazards` |
| 285 | Seed banks for threatened forest types | `buildForestInstitution("seed-bank")` |
| 286 | Gene banks and conservation breeding | `buildForestInstitution("gene-bank")` |
| 287 | Nurseries for reforestation | `buildForestInstitution("nursery")` |
| 288 | Forest museum and natural history collection | `buildForestInstitution("museum")`, codex |
| 289 | Natural monuments and protected old trees | `designateForestMonument` |
| 290 | Growth rings as a climate archive | `forestLegacyRingArchive` |
| 291 | Old trees with their own history | `monument.story` in the region detail |
| 292 | Citizen science for species observation | `fundCitizenScience`, yearly observations |
| 293 | Modding custom forest types and species | `data-packs.js` `forests`, `forestLegacyModdedTypes` |
| 294 | Community scenarios with regional forests | `scenario.forestType`, `applyScenarioStart` |
| 295 | Achievements for discovery and protection | `evaluateAchievements`, 8 achievements |
| 296 | Codex for trees, animals and forest cultures | `forestLegacyCodex` |
| 297 | Reference seeds for visual/ecological tests | `FOREST_LEGACY_REFERENCE_CASES` |
| 298 | Browser tests for every forest region | `tests/browser/forest-legacy-mobile.mjs` |
| 299 | Long-term soaks for growth and species shift | `scripts/forest-legacy-soak.mjs` |
| 300 | Roadmap guardrails | `FOREST_LEGACY_GUARDRAILS` and save/determinism tests |

## Yearly pass

`updateForestLegacy()` runs in `ANNUAL_TASKS` exactly once a year, after
`biomeAtlas`. It is idempotent: a second call in the same year changes nothing.
The pass:

1. shifts the regional forest type at most every `shiftYears` years under
   sustained warming, and adjusts only the affected species;
2. moves living species with the climate signal into higher elevations and
   raises heat stress there;
3. raises stress and rolls deterministic local extinction; seed and gene banks
   secure part of the cases;
4. rolls one regional major event from the six hazard types, depending on
   climate, protection status and rare formation;
5. writes growth rings, institutions, observations, codex and achievements;
6. keeps every field bounded: 10 regions, 8 species per region, 60 rings,
   40 history entries and 80 actions.

Protection rules are real rules, not just text: a reserve forbids salvage
timber, lowers hazard load and extinction risk, but allows afforestation, seed
and gene work. A natural monument protects the named tree and its history.
Conservation laws cost gold and legitimacy and are limited to one decision per
year.

## Actions and costs

| Action | Cost | Effect |
|---|---|---|
| Seed bank / gene bank / nursery / museum | tiered by level 1–3 | stock, backup, saplings and codex grow each year |
| Conservation law | gold, sometimes legitimacy | one standing policy per year; affects risk and protection status |
| Protected area | 18 gold | reserve with its own rules and less disturbance |
| Afforestation | 10 gold, 8 wood, 8 saplings | +4.5% canopy, less stress, real biomass |
| Reintroduction | 14 gold, seed or gene material | brings back a locally extinct species |
| Natural monument | 16 gold, 6 wood | names an old tree, protects it and writes its history |
| Citizen science | 18 / 34 / 58 gold | more observations, codex and lower stress |

## Modding and community scenarios

A local data pack may contain up to six `forests`. Each entry has an ID, a
name, a description, one to four climate zones, a palette and two to eight
species (at least one tree). IDs are namespaced with the pack ID, lengths and
values are bounded, and executable fields are rejected. A scenario can bind to
one of these forests with `forestType`. At start the forest is placed into the
first province through the same `chooseType` selection; without an installed
pack the scenario stays invalid. There is no plugin execution, no URLs and no
DOM content.

## Save and performance contract

- `state.forestLegacy` is optional. Old saves without the block keep loading
  and receive a fresh, deterministic ledger on the next yearly pass or when the
  atlas opens.
- `save-runtime.js` serialises and restores the ledger; `save-validation.js`
  checks version, seed, region IDs, species/ring bounds and institutions.
- No per-frame, per-tick or per-tile cost. The atlas reads the stored ledger;
  the only new simulation call is the yearly pass.
- All random decisions come from `hash32(seed, region, year, species)` and thus
  from the world seed, not from `Math.random()`.

## Verification

- `tests/systems/forest-legacy.test.js` — 30-point manifest, ten regions, all
  six hazards, actions, extinction/reintroduction, save roundtrip, 25-year
  determinism and a 300-year soak.
- `tests/core/data-packs.test.js` — forest validation, namespacing, bounds,
  scenario binding and installed forests.
- `tests/systems/scenario.test.js` — `forestType` through definition, start and
  normalisation.
- `tests/core/save-validation.test.js` — optional ledger and old saves.
- `tests/browser/forest-legacy-mobile.mjs` — responsive player path for
  390×844, 820×1180 and 1440×900: all ten regions opened, 30 points and ten
  growth-ring archives checked, all four institutions and all eight actions
  performed (including citizen science and natural monument), one-action-per-
  year lock, no horizontal overflow, no overlaps, no clipped rings and no
  console or load errors.
- `npm run test:forest-legacy-soak` — ten reference seeds × 300 years.

## Guardrails for new forest types

1. New types stay additive in the shared type source; no parallel forest model
   and no new map.
2. Each new type supplies climate, palette and at least one tree species;
   missing data must not block the start.
3. No per-frame query: atlas and inspector read cached or stored values, and
   the yearly pass stays the only ecological beat.
4. New ledger fields need defaults, an upper bound, save validation and a test
   with an old save that lacks the field.
5. Randomness only from the world seed and stable keys; no time, DOM or render
   dependency.
6. A new forest type gets a reference seed and a browser path before it counts
   as released.
