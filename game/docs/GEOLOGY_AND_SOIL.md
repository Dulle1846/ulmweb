# Geology and Soil — 1.4

**Spec:** `1.4.1–1.4.10` · **Runtime:** `world/geology.js`, `systems/geology.js` · **Survey:** Explore → `1.4 · GEOLOGIE UND BODEN` · **Persistence:** bounded prospect/mine/terrace/drainage ledger (optional on old saves) · **Version:** `3.103.0`

## What this layer is

The ground already existed as a height/moisture/temperature field, a river
network and a shared resource geography. This layer reads that same world; it
does not own a second height map, a second forest or a second economy.

`geologyProfileAt(x, y, context)` is pure and deterministic. It returns one
named soil area: the soil mixture, local fertility, erosion risk, flood-plain
state, the regional geological province, a finite mineral deposit (or none),
and a cave or underground cavity (or none). The field economy, the construction
site, the map marker, the annual ledger and the Explore survey all read this one
profile, so a displayed number cannot disagree with a harvested crop or a
foundation.

The persistent part is deliberately small. `systems/geology.js` records only
what the player did on a tile: what was prospected, how much of a deposit was
taken, which terrace or drainage was built, how much silt or extraction scar the
soil carries. A fresh realm writes nothing, so its economy, terrain and
campaign results are unchanged until the player acts.

## Soil areas

A soil **area** is roughly seven tiles across, not one tile. Its province is a
16-tile patch, so the map reads as several geological landscapes rather than a
checkerboard. Within an area the mixture is deterministic and each area carries
its own fertility factor (`0.82–1.14`), so two loam fields need not be equally
good.

| Soil | German | Fertility | Drainage | Bearing | Erosion | Character |
|---|---|---|---|---|---|---|
| loam | Lehm | 0.86 | 0.55 | 0.62 | 0.38 | Balanced crumb, workable and solid |
| clay | Ton | 0.62 | 0.18 | 0.48 | 0.30 | Heavy, waterlogged, good brick clay |
| sand | Sand | 0.42 | 0.92 | 0.55 | 0.72 | Dry, nutrient-poor, wind-blown |
| gravel | Kies | 0.22 | 1.00 | 0.82 | 0.55 | Bearing ground, little arable value |
| rock | Fels | 0.08 | 0.95 | 1.00 | 0.15 | Highest bearing, slowest to build |
| silt | Schluff | 0.94 | 0.48 | 0.45 | 0.58 | Best arable soil, soft and flood-prone |
| peat | Torf | 0.35 | 0.10 | 0.16 | 0.20 | Deep organic moor, very poor bearing |
| chalk | Kalk | 0.55 | 0.86 | 0.88 | 0.30 | Karst soil, dry and hard, cave-bearing |

Every soil also exposes a real mixture of **clay, sand, gravel, rock, silt,
organic matter and chalk**. The survey draws all seven fractions; they sum to
one. `1.4.3` is therefore not a label but the actual composition that decides
drainage, fertility and bearing.

## Fertility

```
raw fertility  = shared terrain fertility, or the resource-geography formula
local ceiling  = raw × soil fertility × area factor × (1 − erosion × 0.30)
                 × flood-plain bonus + silt × 2.0
```

The ceiling is `8–100`. A flood plain can gain up to five points of silt per
year while undrained; a terrace traps a little soil on an eroding slope. The
panel shows both the raw terrain value and the named soil ceiling, so a player
can tell a rich river silt from a thin sandstone sand.

A farm stores the same ceiling as `field.maxFertility`. A **fresh** farm starts
at its real local ceiling. An **existing** save never loses standing fertility:
the migration takes the higher of the old ceiling, the current fertility and the
new soil ceiling, with a 45-point safety floor for unlucky legacy starter
layouts. Harvest depletion is multiplied by the soil's depletion factor
(`0.72–1.42`), so sand and rock wear out faster than silt and loam. Growth is
multiplied by the soil growth factor (`0.75–1.18`).

## Erosion

Erosion is derived from the local slope, the soil's erodibility, rainfall
(moisture), vegetation cover, a player hedge, a terrace, drainage and the
province's own erosion tendency. It is reported as a risk (`0–1`), a level
(`stabil / leicht / mittel / stark`) and centimetres of topsoil per year. Steep
sand or badlands ground erodes; flat peat and protected woodland do not.

Hedges from the 1.3 layer lower erosion through their real cover and
`erosionProtection` effect. A terrace lowers it by half and traps soil; drainage
removes a little more. Extraction leaves a bounded `scar` that lowers vegetation
cover and recovers by about 6 % a year. No map-wide erosion simulation runs.

## Flood plains

A flood plain is low ground with a wet province or high moisture. The profile
reports risk, depth, return period and a German level. A flood is a **regional
event**, not a per-farm dice roll: every field in the same eight-tile river block
sees the same water in the same year (risk × 0.65, or × 0.35 when drained).

Spring flooding cuts standing crop growth in the real field update and writes
one event-log line per region and year. Flood silt remains on the tile and
raises the local ceiling; drainage lowers the risk and the flood loss. The
survey shows the last silt and the current drainage condition.

## Mineral deposits and ore veins

Deposits cluster in eight-tile blocks and only a fraction of a block's tiles
carries one. A deposit is **finite**: its reserve is derived from the seed, the
province and the resource slider, and the player's extraction is stored in the
ledger. The survey distinguishes a surface deposit from an **ore vein** with a
real strike and dip and a greater depth.

| Group | Examples | Paid into |
|---|---|---|
| Construction raw material | sand, gravel, clay, stone, marble, basalt, obsidian | existing `stone` treasury |
| Fuel and salt | peat, salt, gypsum, sulfur, shells, bog iron | existing `gold` treasury |
| Ore veins | iron, copper, tin, lead, gold, silver, gems | existing `gold` treasury |
| Groundwater | aquifer | no extraction; soil, well and building survey |

**Prospection** costs 6 gold and verifies the reserve, depth, vein geometry and
any cave. **Extraction** costs 2 gold, takes a bounded batch (6–16 units),
pays the existing stone or gold treasury and leaves an extraction scar. A
depleted deposit is permanently exhausted and its map marker disappears. There
is no second resource inventory.

## Caves and underground cavities

Caves are rare and clustered in twelve-tile blocks: karst, sandstone and
volcanic provinces carry most of them. The profile names the kind (cave,
cavern, sinkhole, lava tube, rock shelter, fissure), length, depth and
stability. A cave lowers the bearing capacity of the ground and raises the
foundation work; prospection also surveys it. A cave is a real site condition
for the builder and a real survey line for the player, not a cosmetic label.

## Geological regions

| Region | German | Typical soils | Signature deposits | Character |
|---|---|---|---|---|
| river-plain | Auenebene | silt, loam, clay | sand, gravel, groundwater | fresh alluvium, high flood risk |
| loess-plateau | Lössplateau | loam, silt, clay | clay, sand, groundwater | deep, very fertile, slope erosion |
| clay-basin | Tonbecken | clay, silt, peat | clay, peat, salt | heavy, waterlogged brick country |
| sandstone-upland | Sandstein-Hochland | sand, rock, loam | sand, stone, salt, iron | layered rock, fissures, old salt |
| limestone-karst | Kalkkarst | chalk, rock, loam | stone, marble, iron, lead | caves, sinkholes, dry hard soil |
| granite-highland | Granit-Hochland | rock, gravel, sand | stone, tin, copper, gold, gems | hard ridges, precious veins |
| volcanic-belt | Vulkanischer Gürtel | rock, gravel, sand | basalt, sulfur, obsidian, copper | lava tubes, ash soils |
| coastal-dunes | Küstendünen | sand, gravel, loam | sand, salt, shells | wind-blown, salty, erodible |
| glacial-till | Glaziale Grundmoräne | loam, gravel, clay | gravel, clay, stone, groundwater | boulders and heavy till |
| marsh-basin | Moorbecken | peat, silt, clay | peat, bog iron, groundwater | deep peat, very poor bearing |
| arid-badlands | Trockene Badlands | sand, gravel, rock | salt, gypsum, copper, stone, gems | cut gullies, flash floods |
| tundra-shield | Tundra-Schild | rock, gravel, peat | stone, copper, iron, groundwater | permafrost, frost-patterned rock |

The survey prints the current province and up to four neighbouring provinces
with their soils and distance. `1.4.9` is therefore visible on one screen, not
only in the data model.

## Effects on agriculture and construction

**Agriculture** reads the same profile in `systems/fields.js`:

- the named soil ceiling becomes `field.maxFertility`;
- the growth factor multiplies spring and summer growth;
- the depletion factor multiplies harvest soil loss;
- a regional flood cuts real standing growth in summer;
- flood silt and terraces raise the ceiling over time;
- drainage lowers the flood loss and improves bearing.

**Construction** reads the same profile in `systems/construction.js`:

- every new site stores its `foundation` (soil, bearing, work factor, kind,
  cave risk, flood risk) in the construction record;
- soft clay, peat, sand or a cave needs a broad footing or deep piles and adds
  real builder-days;
- solid rock is slower to cut but needs less preparation;
- the building register and the geology survey show the same foundation note.

## Player flow

1. Open **Explore** and scroll to `1.4 · GEOLOGIE UND BODEN`.
2. Read the soil area, its seven fractions, fertility, erosion, flood risk,
   province, neighbouring provinces, groundwater, bearing and foundation.
3. **PROSPEKTION** (6 gold) verifies a deposit, its reserve, depth, vein
   geometry and any cave.
4. **ABBAUEN** (2 gold) takes a bounded batch and pays stone or gold. Repeat
   until the deposit is exhausted; the remaining reserve is always visible.
5. **TERRASSIEREN** (12 stone + 4 gold) builds a lasting terrace on an
   erodible slope. It lowers erosion, improves growth and needs repair after
   decades.
6. **ENTWÄSSERN** (8 wood + 6 stone) drains a wet or flood-prone soil. It
   lowers flood risk and improves bearing, and also ages.
7. Both works can be repaired at half cost once their condition falls below
   75 %. The annual pass ages them and records flood silt; it walks only the
   bounded ledger.

## Save compatibility

`state.geology` is optional. `serializeGeology()` writes a versioned, bounded
snapshot (512 tiles, 24 history rows) with only changed tiles. Old saves load
without it. Validation rejects a wrong version, an invalid tile key, a
non-numeric extraction, out-of-range silt/scar values and malformed terrace or
drainage records. Restoration is exact; the terrain cache is invalidated once
so exhausted markers disappear.

Farm fields gain optional `lastFloodYear`, `geologyVersion` and a small
`geology` object (soil, region, ceiling, erosion, flood, terrace, drainage,
note). Existing fields without them are normalized on the next `ensureField()`.
Save schema version is unchanged.

## Performance

- One survey is a handful of typed-array reads, four neighbour height samples
  and deterministic hashes. It runs on panel open, on a player action, on a
  farm-day and on construction start — never per frame.
- The map marker asks one cheap `geologyMarkerAt()` question per visible detail
  tile; it is skipped below 13 px per tile.
- The annual pass walks only ledger tiles (maximum 512).
- The panel's candidate scan is bounded to the existing coarse survey grid and
  runs once when the panel is painted.
- No new timers, event listeners, arrays or per-frame allocations were added.

## The ten points

| ID | Point | Status | Implementation and evidence |
|---|---|---|---|
| 1.4.1 | Different soil types | **implemented** | Eight named soils (`loam, clay, sand, gravel, rock, silt, peat, chalk`) chosen by province and a seven-tile soil area; the survey names the soil, its area and its note. |
| 1.4.2 | Fertility of individual soil areas | **implemented** | `geologyRawFertility()`, the soil factor and the per-area `patchFertility` produce a real `8–100` ceiling; `geologyFieldModifiersAt()` is the same value a farm stores. |
| 1.4.3 | Clay, sand, gravel and rock | **implemented** | `geologyCompositionFor()` returns seven normalized fractions; the survey draws clay, sand, gravel, rock, silt, humus and chalk. They drive drainage, bearing and fertility. |
| 1.4.4 | Soil erosion | **implemented** | `geologyErosionFor()` reads slope, soil erodibility, moisture, vegetation, hedge, terrace, drainage, organic matter and province; the risk changes fertility and construction. Extraction scars recover annually. |
| 1.4.5 | Flood plains | **implemented** | `geologyFloodFor()` derives low wet ground, depth, return period and risk; `geologyFloodSeasonAt()` floods a whole river block, cuts real crop growth and leaves silt. Drainage reduces the risk. |
| 1.4.6 | Mineral deposits | **implemented** | Twenty finite minerals in eight-tile blocks, with reserve, richness, depth, verified state and permanent exhaustion; extraction pays the existing stone or gold treasury. |
| 1.4.7 | Ore veins and raw-material deposits | **implemented** | Iron, copper, tin, lead, gold, silver and gems are real veins with strike and dip; sand, gravel, clay, stone, marble, basalt, peat, salt and groundwater are surface deposits. |
| 1.4.8 | Caves and underground cavities | **implemented** | Six cavity kinds in karst, sandstone and volcanic provinces, with length, depth, stability and hazard; they lower bearing, raise foundation work and are revealed by prospection. |
| 1.4.9 | Geological differences between regions | **implemented** | Twelve provinces with distinct soil weights, deposit suites, cave chances, flood and erosion tendencies, notes and a neighbouring-province survey. |
| 1.4.10 | Effects on agriculture and construction | **implemented** | The same profile sets farm ceiling/growth/depletion/flood loss and a construction foundation/work factor stored on the site; the panel, field and builder read one source. |

## Verification

- `tests/world/geology.test.js` — manifest, determinism, eight soils,
  normalized composition, area fertility, slope/cover/hedge/terrace erosion,
  flood-plain behaviour, finite deposits and veins, caves, twelve provinces,
  agriculture/construction values and the ten active points.
- `tests/systems/geology.test.js` — empty bounded ledger, prospection and real
  extraction, permanent exhaustion, terrace cost/effect/aging/repair, drainage
  cost/effect/field link, real farm ceiling, construction foundation, regional
  flood seasons, map marker, neighbour survey, normal save round-trip and
  malformed-save rejection.
- `tests/browser/geology-ui.mjs` — 1440×900 and 390×844 player proof: ten
  points, seven fractions, province and neighbours, prospection, extraction,
  terrace, drainage, normal save/Continue persistence, 44-px touch targets,
  0 console errors and screenshots.

Current verification is recorded in `CHANGELOG.md` for `3.103.0`.

## Limits / next steps

- Deposits are finite but do not regenerate; a realm can exhaust its easiest
  stone and ore and must prospect farther out.
- Caves are survey and foundation features. A dedicated underground expedition
  map is not part of 1.4.
- Farm crop choice is still automatic; soil type changes the ceiling, growth,
  depletion and flood loss, not the crop variety.
- The map marker shows the seam or cave mouth, not a full geological map layer.
  The province and neighbouring-province survey is the map-reading tool.
