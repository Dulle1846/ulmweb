# Water, Hydrology and Aquatic Land — 1.5

**Spec:** `1.5.1–1.5.12` · **Runtime:** `world/water.js`, `systems/water.js` · **Survey:** Realm Management → `WATER` · **Map layer:** `WATER AND FLOOD` · **Persistence:** bounded optional water ledger v2 (v1 saves load with neutral salinity/intrusion and no surge; 3.107.0 adds two optional province fields; 3.108.0 adds an optional `lakes` map with safe hydrology defaults; 3.108.4 adds a `storm-surge` event kind; 3.108.5 hardens flood defence, works damage and the map cache; 3.109.0 adds no save field and invalidates only the derived grid) · **Version:** `3.109.2`

## What this layer is

The realm already carved rivers into the shared height field, painted the sea,
and used the same geometry for movement and resource geography. This layer does
not create a second world map or a second economy. It derives **one compact
hydrology grid** from the terrain, moisture, temperature and the real carved
river paths, then records what the player does with that water in a small
persistent ledger.

Every river name, spring, waterfall, lake, wetland and flow value is a pure
deterministic function of the world seed and the terrain the player already
chose. The grid is built when a realm is founded or loaded and is never saved;
only the works, drained/restored ground, province quality and event history are
persisted. A fresh realm therefore has no water ledger until the player acts,
and old saves remain playable without migration.

## Content at a glance

| Catalogue | Count | Used for |
|---|---|---|
| Water classes | 26 | ocean, sea, lake, river hierarchy, wetlands, spring, waterfall, reservoir, floodwater |
| Player works | 12 | supply, irrigation, drainage, flood control, industry, crossings, fisheries, filtration, restoration |
| Water goods | 6 | fish, reeds, salt, river clay, ice, watercress |
| Water events | 9 | flood, flash flood, drought, contamination, algal bloom, ice jam, bank erosion, spring failure, coastal storm surge |
| Requirements | 12 | the 1.5.1–1.5.12 player-facing manifest |
| Province ledgers | 18 | one groundwater and quality record per existing geology province |
| Works per tile | 3 | a bounded local work stack |
| Work modes | 3 pairs | reservoir hold/release, irrigation full/thrifty, fishery sustain/harvest |

The classes are not cosmetic labels. Each one carries aquatic, fish,
navigable and colour data, and the survey derives depth, salinity, ice,
navigability, clarity, nutrients, sediment, flood/drought/erosion risk and
resource yields from it.

## Hydrology grid

`buildHydrology()` receives the existing world dimensions, sea level, climate,
height field, moisture field, temperature field, pixel resolution and carved
river paths. It builds:

- a tile height, moisture and temperature grid;
- local relief and a D8 steepest-descent flow target and direction;
- flow accumulation through a deterministic height-bucket sweep, not a random
  traversal; every tile contributes its own area plus a small moisture weight,
  so the value is a contributing-area reading rather than a rank;
- an authoritative channel mask rasterised from the real carved river paths and
  then extended upstream through the same D8 reverse tree wherever a cell has
  enough accumulated area; this creates real tributaries and confluences
  without a second flow calculation;
- Strahler stream order and per-cell channel width from that accumulation;
  equal-height bucket ties are relaxed along the channel graph and a short
  backwater ramp prevents a one-tile width jump at a confluence;
- a two-sweep Manhattan distance-to-water field capped at six tiles;
- connected river components with peak flow, width, depth, grade, maximum
  order, confluence count, mouth type and a stable generated name;
- border-connected sea components and enclosed lake components with area,
  maximum depth, level, floor, lowest rim, traced outlet target, closed-basin
  state, salinity, pollution, fish and a stable name;
- one potential lake basin around each lake and highland tarn candidates from
  genuine sinks with enough catchment, flat enough ground and a rim that can
  hold water; a hollow that cannot fill stays dry;
- wetland and floodplain candidates from low elevation, moisture, flat relief
  and distance to water, plus the current shallow lake edge;
- springs on high, wet, sloping ground, and waterfalls only on a real channel
  cell with a real downstream drop. Both are stored in tile-index arrays so a
  per-farm or per-settlement profile read is O(1) instead of a list search.

Rivers are classified as `major-river`, `river`, `minor-river`, `brook` or
`stream` from their accumulated flow. A channel that meets the sea becomes an
`estuary`; one that meets a lake becomes a `delta`. A carved or derived channel
above the waterline remains a `dry-channel`, not bare hillside; on the WATER
overlay it is still painted as a reach so the network stays readable. The
river's width grows with the same accumulated discharge (up to 6.4 tiles), so a
headwater brook and a major river do not paint the same line. On continental
maps the order audit routinely reaches Strahler 3–4, and the four-seed ×
three-climate test rejects a network below order 3.

The TILE grid is sized from the live world and bounded by
`WATER_LIMITS` (64 river networks, 32 lakes, 16 springs, 12 waterfalls). The
derived data uses typed arrays and is rebuilt only when the terrain version,
seed, size, climate or sea level changes.

Two more derived fields are attached to the same grid by the water system, not
saved, and rebuilt only when the terrain or water-ledger revision changes:

- **Flood footprint** — an active flood is a byte depth field filled from the
  event origin over low ground, capped at 1,500 cells and four events. The
  origin's accumulated discharge scales rise, radius and cell budget (bounded
  0.78–1.34×), so a headwater flood stays local and a high-order reach can
  raise a wider footprint. A lake whose traced outlet is a channel adds a
  synthetic source at that outlet, so a real spill raises downstream depth
  through the same field. Levees can stop the fill, wetlands and reservoirs
  remove depth, and the field decays with the event's age. Farms, industry,
  combat, settlement siting and the map layer read this one field.
- **Downstream load** — channel cells are routed along the actual
  `flowTarget` graph, not a global sorted list. Each cell receives the load
  from every upstream channel, adds its province source, applies filters,
  restored/natural wetlands and discharge dilution, then passes the result to
  its own downstream target. Lake outlets use the traced outlet index. The
  local province score still pays for its own source; the river term is only
  what upstream ground sent downstream.

## Water profile

`hydrologyProfileAt()` is the read model shared by the survey, renderer,
agriculture, construction and economic factors. For one tile it resolves:

- class, depth, current lake level or sea surface, catchment, discharge,
  stream order, channel width, flow, direction and slope;
- river/lake/spring/waterfall identity, including closed-basin and spilling
  state;
- shoreline distance, wetland kind and floodplain state;
- ice cover and frozen state from snow, water temperature, salinity, flow and
  depth;
- salinity, freshness, navigability and fish potential;
- clarity, quality base, nutrients, sediment and contamination risk;
- flood, drought and erosion risk, plus the current floodwater depth;
- upstream pollution load and lake inflow load;
- habitat and the aquatic resources the tile can yield.

Water quality has six player-facing grades: excellent, clean, usable,
contaminated, dangerous and unusable. The persistent province ledger adds
pollution, extraction, drought, quality and recharge to the physical profile,
so a displayed grade cannot disagree with the health and farm consumers.

## Seasons, flow and the water cycle

`waterSeasonAt()` reads the existing seasonal curve and climate rainfall. It
produces snow cover, melt, flow factor, ice bias, flood bias and drought bias.
The same climate table is used for temperate, northern, taiga, tundra, snow,
mountain, volcanic, coastal, savanna, swamp, Mediterranean, arid, enchanted and
tropical worlds.

- Spring snowmelt and rain raise flow and flood risk.
- Summer warmth lowers flow and raises evaporation and drought stress.
- Autumn rain and storms refill groundwater and raise flood risk.
- Winter accumulates snow, reduces runoff and freezes still or shallow water.
  Fast, deep or saline water resists ice.
- Weather multiplies flow, flood and clarity (`storm`, `rain`, `snow`, clear).

Snowmelt and the rain-fed wet-season flush are separate now. A tropical or
savanna river no longer receives a phantom snowmelt pulse: its spring rise comes
from the wet-season flush, while the taiga, tundra, mountain and snow climates
are driven by the pack. The full table is `CLIMATE_SNOWMELT` and
`CLIMATE_WET_FLUSH` in `world/water.js`.

Groundwater is a per-province storage level with recharge from rain, snowmelt,
the wet-season flush and the province's share of wetlands. Wells, irrigation and
filters withdraw from the same store; industry competes through the
shortage-weighted efficiency of the works and buildings around it, but there is
no separate metered industrial withdrawal. Drought and over-extraction draw it
down and persist across years; wells and irrigation deplete a province;
cisterns and reservoirs reduce dependence. A dry spring can fail as a real event and recover
when the province recharges. A shortage is computed from demand against the
usable table plus recharge and is applied with a priority: household supply
first, then fisheries and irrigation, then industry. It is a bounded regional
allocation, not a household-by-household queue.

## Water works and allocation

All works spend the realm's existing wood, stone and gold, and all output goes
into the existing food, wood, stone or gold stores. There is no parallel
currency.

| Work | Purpose | Requirement |
|---|---|---|
| Well | household drinking water, draws groundwater | groundwater |
| Cistern | rain storage independent of the water table | land |
| Irrigation channel | field yield and drought resilience | water nearby |
| Drainage ditch | lowers the water table and flood risk | wet ground |
| Levee | protects a floodplain band | floodplain |
| Reservoir | stores the spring flood, supports summer flow | channel |
| Mill race | workshop power from falling water | falling water |
| Bridge | reliable crossing and trade route | channel |
| Ferry | cheap crossing of a broad reach | water nearby |
| Fishery | annual food catch with a sustainable mode | fish water |
| Filter bed | raises drinking quality and lowers illness | settled bank |
| Wetland restoration | restores habitat and natural flood protection | wet ground |

Each work has a cost, yearly upkeep, radius, maximum level and condition. A
storm or flood can damage it; the player repairs it through the same deck.
Reservoir, irrigation and fishery also expose a real mode with a trade-off.
Water allocation prioritises drinking supply and sanitation, then fisheries and
critical irrigation, then the remaining works. Workshops and other buildings
face a province shortage through their production factor, but they do not have
a separately metered intake. The annual pass charges operations from the
treasury; an unpaid work stops contributing rather than producing free output.

## Gameplay integration

Water is read through small bounded functions, not by scanning the map:

- **Fields:** `waterAgricultureFactorAt()` changes real crop growth and harvest.
  Irrigation helps; standing floodwater, drought, shortage, salinity and poor
  drainage hurt. A flood is no longer only a risk number: its derived depth is
  subtracted from the same growth factor the field panel reports.
- **Health:** wells, cisterns and filters raise household coverage; province
  quality and sanitation change illness pressure. Well coverage is weighted by
  the regional aquifer, so a drained province serves fewer households. Clean
  water is a real public health input, not a number on a panel.
- **Industry:** `waterIndustryFactorAt()` prices water availability and mill
  power into workshop efficiency, and a flooded workshop loses output.
- **Trade and navigation:** navigable rivers, lakes and coasts add a real
  payout share to maritime lots; ice, low flow and waterfalls reduce it.
- **Combat and movement:** `waterCombatFactorAt()` slows combat across fords,
  wetlands and ice; `waterCrossingModeAt()` is the shared read used by the
  survey and panel, and returns bridge, ford, ice, open-water, flood or dry
  from the same ice and flood fields; the survey shows both the combat speed
  and the travel-time multiplier the pathfinder pays. Villager steering and A* now pay
  `waterTravelCostAt()`: dry ground is 1, a ford 1.6, a frozen channel 1.45,
  standing floodwater up to 1.8, and open lake water 2.35–2.8. A maintained
  bridge or ferry removes the channel penalty. Path costs are cached with the
  water revision, so a new bridge, flood or season invalidates the old route
  without a per-frame water scan.
- **Settlement siting:** `waterSettlementScoreAt()` rejects flood-prone house
  footings in construction and rejects ground under an active flood, while a
  levee can make the same bank buildable.
- **AI and economy:** the annual water balance feeds the realm snapshot used by
  advice, health, trade and works; no AI runs a per-tile hydrological search.

## Events

One water event per year is selected only from candidates that pass a real
local precondition, with a deterministic seed and a maximum of one new event
per year. Floods need a floodplain or channel and saturated ground; flash
floods need steep wet catchments; droughts need low rainfall and summer heat;
contamination needs a settled or industrial bank; algal blooms need warm,
still, nutrient-rich water; ice jams need a frozen channel; bank erosion needs
flow and slope; spring failure needs an over-drawn aquifer.

A flood event now creates a floodwater footprint over the surrounding low
ground instead of damaging one tile and vanishing. The footprint follows
connected ground below the local flood surface, can run further along a
channel, is stopped by a maintained levee, loses depth to wetlands and
province-local reservoir storage, and decays over its three-year life. Fields
inside the footprint lose soil; a structure at the peak can be wrecked; the
same depth field slows combat and blocks house footings. Works standing in the
water lose condition, including levees and crossings, so repeated floods can
take a defence below its protection threshold instead of leaving it
permanently invincible. A surge applies the same wear to the works in its salt
footprint. A contamination or bloom event
adds a persistent province shock that decays over several years instead of
being erased by the next annual quality formula. The panel lists active
events, their cause, severity, cost and the works that prevent them.

## Deck and map

`WATER` is a top-level Realm Management tab with eight decks:

1. **Overview** — the twelve-point manifest, survey tile, facts, works,
   connected water, step/jump controls and build actions.
2. **Rivers** — every named river with grade, cells, flow, width, depth,
   navigability and mouth.
3. **Lakes** — named lakes with area, depth, salinity, fish and centre.
4. **Groundwater** — each province's level, recharge, extraction, drought,
   quality and stress.
5. **Wetlands** — wetland cells, health, restoration and drainage.
6. **Works** — every standing work with condition, mode, output, upkeep and
   repair.
7. **Trade** — navigable reaches, crossings, ferries, fisheries and the
   navigation share.
8. **Codex** — all twelve requirements, classes, works, goods and events.

The HUD map layer `WATER AND FLOOD` draws water classes and works over the
shared terrain. It is grouped with the existing map layers and uses the same
legend, selection and zoom pipeline; it does not replace the base renderer.
Connected reaches are stroked from cell centre to downstream centre with round
caps and a width taken from `channelWidth`; dry reaches use the water family
rather than the ochre flood-risk colour so tributaries remain legible at
landscape zoom.

## Save, determinism and compatibility

The water ledger is optional. `serializeWater()` writes the version, seed,
year, tile works, province records, season, bounded events/history/discoveries,
compendium, stats and last result. `restoreWater()` normalizes every field;
`validateWaterSnapshot()` rejects malformed keys, unknown works, excess tiles,
excess works per tile and oversized event ledgers. The hydrology grid is
rebuilt from the saved world seed and terrain after load, so no derived array is
stored and save size stays small. The same seed, actions and years produce the
same water ledger; works and events can only change through player actions or
the deterministic annual/seasonal passes.

## 3.109.2 bounded colossal build cost

3.109.2 removes the residual cold-build cost left by 3.109.1 without changing a
single generated tile. The profiler root cause was unchanged in character: the
build still paid for whole-map passes, per-build full-map allocation and GC
churn, a duplicate cached copy, redundant initial lake work and cold-interpreter
cost in the oversized `buildHydrology`. The remaining four sources were removed:

- the cold build no longer clones four full arrays into the base cache; the live
  grid becomes the cache base, and the first seasonal mutation clears the cache
  before touching a cell, so a repeat build until then still gets an independent
  copy;
- the initial `applyLakeLevels` skips the redundant `baseWet`/`baseType` restores
  and full recount, carrying the initial counters forward locally;
- the 4-neighbour distance BFS is a two-pass Manhattan transform whose forward
  sweep also seeds the source mask, producing the same field capped at six with
  one fewer full-map initialization;
- border-connected sea is filled by horizontal spans sorted on their first
  row-major index, highland cluster marks use a sparse `Map`, and water cells are
  omitted from the flow-accumulation height order because they contribute zero
  and target themselves. Land sums and mouth accumulations are unchanged.

The cold cache clone still copies only `water`, `type`, `wet` and
`waterDistance`; `lakeBasin` and `waterComponent` are static after the build and
are shared. Terrain version 4, the D8 choice order, channel thresholds and every
output array stay identical.

### Equality proof

Against the frozen 3.109.0 implementation, **16/16 full hydrology signatures**
are exactly equal: channel set, water/type/wet masks, `flowTarget`,
`flowDirection`, `flowAccum`, Strahler order, `channelWidth`, `waterDistance`,
`lakeBasin`, `waterComponent`, `riverId`, rivers, lakes, mouths, lake inflow,
springs and waterfalls. **7/7 flood and quality cases** also match exactly:
flood field, river surge/load/pollution, per-channel quality samples and flood
extent. Focused water + lake suites pass 36/36.

### Fresh-process measurements

`scripts/water-second-pass-audit.mjs` measured **39.8 / 46.5 / 34.1 ms** for
temperate / arid / snow, **32.4 ms** at standard size, and **130 ms** for the
colossal sequential build in an already-warm process (down from 272.6 ms).

The decisive session was calibrated before and after with a fixed 50-million-
iteration arithmetic loop, one process per run. Calibration was **228.88 /
239.33 / 257.85 / 229.40 / 315.79 ms** before and **245.73 / 292.54 / 240.96 /
227.40 / 244.27 ms** after, with no background load, so the host was demonstrably
quiet rather than assumed quiet.

Ten interleaved colossal runs, one fresh Node process per build and the frozen
3.109.0 implementation paired with the new one, measured:

| Build | Individual runs (ms) | Median | Max | Spread |
|---|---|---:|---:|---:|
| 3.109.0 baseline | 275.0 / 381.9 / 245.4 / 310.9 / 296.9 / 322.4 / 247.4 / 335.1 / 250.6 / 239.7 | 286.0 | 381.9 | 142.2 |
| 3.109.2 current | 175.9 / 174.4 / 197.4 / 194.2 / 180.3 / 213.2 / 176.4 / 154.9 / 188.3 / 213.7 | **184.3** | **213.7** | **58.8** |

Standard temperate measured **44.8–55.7 ms** (median 50.2) and arid
**42.1–56.7 ms** (median 46.6), against baseline 61.5–70.3 and 53.9–96.8 ms in
the same session. The colossal build therefore meets the **≤232 ms median**,
**no run above 250 ms** and **standard/arid ≤60 ms** targets, while cutting the
paired baseline median by 35.6% and its spread by 83.6 ms.

The seasonal lake ledger is **69.55 ms total / 10.15 ms worst year**. Save remains
**18,550 B**; save/load was 0.79 / 3.40 ms, and the byte size is unchanged. The
colossal grid still has 331,776 cells and 447 channel cells. The hydrology build
remains a one-time load step: no full-map work was added to a frame or tick.

## 3.109.0 drainage tree, Strahler orders and discharge geometry

3.109.0 closes the P1 geographic gap left by the first two water passes. The
old channel mask was only the handful of source-to-sea paths the terrain
generator carved. It could not contain a real tributary, so stream order never
reached three on many continental maps and width was effectively a per-river
rank. The terrain generator now produces version-4 monotone trunks, and
`buildHydrology()` extends the channel mask upstream from those trunks through
the **same D8 reverse tree**. A cell joins only when its own steepest descent
reaches an existing channel and its accumulated area clears a bounded
threshold. Every accepted cell is therefore downstream-connected to a mouth;
there is no second routing field and no decorative hillside stream.

`flowAccum` adds one unit of area plus a moisture weight per contributing tile.
The channel graph then computes Strahler order from the two highest orders
entering each cell and counts confluences. A bounded high-to-low relaxation
repairs equal-height ties so discharge and width cannot fall downstream. Width
uses `0.75 + log2(1 + discharge / 2.5) * 0.72`, capped at 6.4 tiles; a
backwater ramp lifts upstream cells by at most 0.55 tiles so a confluence
does not produce a single square step. River metadata records peak flow, width,
maximum order and grade from the same arrays.

Flood rise, radius and cell budget multiply by a bounded discharge factor.
Quality routes along `flowTarget`, so a filter on one tributary now affects its
real mouth rather than the next cell in a global sort; lake load uses the traced
outlet index and releases downstream. Irrigation and works read reach width from
the profile, and the profile exposes `discharge`, `streamOrder` and
`channelWidth` beside `catchment`. All of these are narrow, presentation-only
readers of the one grid; the per-frame loop and the saved schema are unchanged.

### Proof

`tests/systems/water.test.js` now runs four seeds × three climates on standard
continental maps and rejects any uphill channel, falling downstream width,
single-edge width jump above 0.56 tiles, disconnected channel, river ending away
from a coast/lake/valid basin, fewer than three Strahler orders, no confluence,
too-sparse network, or order/width monotonicity failure. A second test rebuilds
the same seed and compares channel, order, accumulation, width and order counts.
Focused results on this head: water 29/29, terrain depth 23/23, lake model 7/7,
regional forests 9/9. The browser `water-ui.mjs` proof passes on 1440×900 and
390×844 with zero page/console errors and no legend or section overflow; its
WATER-layer captures show the connected reaches, a visible branch and a wider
main stem. The deterministic 25-year campaign ends `ok: true`,
`campaignEra: common-weal`, 10,040 ticks at 1.519 ms/tick, no game over.

### Bounded-cost measurements

The original 3.109.0 cost figures are superseded by the 3.109.2 measurements
above: the colossal build is now **130 ms** in the warm sequential audit and
**184.3 ms** median / **213.7 ms** maximum across ten fresh calibrated processes,
down from 272.6 ms and 244.3 ms in 3.109.1. The 25-water-year ledger is
**69.55 ms total / 10.15 ms worst year**, save remains **18,550 B**, and the
colossal grid still has 331,776 cells with 447 channel cells. No full-map work
was added per frame or tick.

## 3.108.0 independent lake water bodies

Every lake now has a level that is its own state. The terrain pass derives a
potential basin (all connected ground below the lowest rim), the floor, the rim
and an outlet target in the existing D8 drainage. A rim cell that drains back
into its own lake is skipped as a shoreline; a nearby existing channel at or
below the rim is used as the outlet when the local depression has no direct D8
path. No river cell, river order or coast code is replaced.

The seasonal balance (`balanceLakes`, four calls per year) adds direct rain,
snowmelt, channel discharge and upstream lake spill, then subtracts evaporation,
drought pressure and lake-fed works. The result is bounded to the lake ledger
(at most 32 lakes), not applied per tile per frame. Closed basins accumulate
salt from evaporation and release it only when the outlet exists and spills;
an open lake flushes most of its salt on a real spill. Lake pollution takes the
same upstream channel load as a river and is released by the lake at its outlet.

A level change re-runs one derived pass over the lake's own basin-cell list
(`hydrology.lakeCells`): water mask, lake types, shoreline wetland, lake
area/depth/fish and counts. The six-tile distance field is rebuilt only when the
water mask actually changed, and the map cache revision rises only when water,
type or shore class changed. A level change that leaves the painted water and
shore identical therefore costs no full-map distance walk and does not force a
base-wash repaint. The renderer's WATER base wash keys on that revision as well
as camera/zoom, so the printed shoreline still cannot stay on the old edge after
a dry year. The survey and lake deck read the same level and status.

### Proof

`tests/systems/lake-model.test.js` covers closed-basin salt accumulation, forced
spill into an existing channel plus downstream flood extent, upstream lake load
and release, a 12-season drought/refill with exposed shoreline, current
shoreline/basin/flood agreement, legacy save defaults and level round-trip, and
a 3-seed × 3-size geographic sweep. The sweep rejects self-outlets, duplicate
ids/centres, a rim below the floor, water above sea outside a basin, a lake
whose centre is not water, a basin cell below its own level that is not painted,
and highland lakes on a cliff. `water.test.js` remains the existing 18-test
water suite and now allows a highland tarn above sea only when it belongs to a
derived `lakeBasin`.

## Performance

The hydrology grid is a single bounded pass over the world, with typed arrays,
a height-bucket accumulation sweep and a capped BFS. On the standard 176×176
seed used by the smoke run it builds in about 52–66 ms cold once at realm load
(55–69 ms paired first-build range across host sessions), finding 5 rivers, 56
river cells, 10 lakes, 668 lake cells, 16 springs, 2 waterfalls and 969 wetland
cells. A second standard seed builds in 46–54 ms cold. Once V8 has warmed the
same 100-build loop runs at 7.7–8.6 ms, statistically level with the 8.0–8.6 ms
pre-lake grid. The annual pass reads only the bounded ledger and 18 province
records; seasonal lake changes run four times per year. Per-tile effect reads
are O(1) after a revision change. No water work is added to the per-frame loop
or to every tick, and no distantly simulated tile is visited at full detail.
The highland candidate search is capped at 16 candidates and 48 cells per
candidate; uncapped plateau clusters were the one measured pathological case
(14 s) and are rejected as too large to be a tarn.

The lake pass now reuses work instead of repeating it: height/moisture/
temperature are sampled in one loop; sinks are collected during the flow pass
rather than found again; highland cluster and seed membership use reusable
`Int32Array` stamps instead of per-lake `Uint8Array`/`Set`; geometry records a
per-lake basin-cell list; applying levels visits those cells instead of the
whole grid twice; a new highland tarn extends the existing distance field from
its new water cells instead of rebuilding all of it; and the initial level
apply skips the build-time distance rebuild because the build already seeds and
walks the field. The result is checked against a frozen behaviour oracle (counts,
lake records, rivers, springs, waterfalls, key arrays and revision) for ten
seed/size/climate cases after every change.

### 3.108.1 independent measurement

`scripts/water-second-pass-audit.mjs` measures the second-pass additions
without a gate. On this machine (shared container, single process), three runs:

| Measurement | Standard 176² | Colossal 576² |
| --- | ---: | ---: |
| `buildHydrology` (seed 20261129) | 52.2 / 60.8 / 66.3 ms | 206 / 263 / 281 ms |
| Cold derived pass (effects + river load) | 1.1–3.2 ms | — |
| Same pass with a severe flood | 0.3–1.6 ms | — |
| Water survey read | 0.3–2.1 ms | — |
| 25 water years, total / worst year | 51.3–70.6 / 12.3–17.0 ms | — |
| Save / load (15.5 KB) | 0.5 / 2.1 ms | — |

The pre-lake 8da41c1 grid measured 49.3 ms cold on this standard seed and
330.7 ms on the colossal grid; the post-lake 3.108.0 grid measured 74 ms and
306 ms. This pass brings the cold standard build back into the paired 55–69 ms
range and the colossal build down to 206–281 ms, while the 25-year ledger falls
from 75 ms to 51–71 ms. The remaining cold-first-build gap to the baseline is
V8 warm-up and host noise; a 100-build steady-state loop is level (7.7–8.6 ms
current versus 8.0–8.6 ms baseline).

The flood fill is bounded to 1,500 cells; the actual severe-flood footprints in
the sampled seeds were 2–33 cells because the carved valleys are narrow. The
river walk visits only channel cells and region lookups are cached per
generation. A new realm cannot reuse the previous realm's derived lattice: the
cache key now includes the hydrology key and terrain version.

The unchanged low-end reference was run on the WATER layer at 1366×768 with 4×
CPU throttling, 70% render scale and two years. Both current and the previous
commit 8da41c1 were run in the same host session. Frame and load budgets pass on
both. The zero-long-task gate fails on both: current measured tasks of 50, 61
and 56 ms across the quiet/dense phases, 8da41c1 measured one 51 ms task in the
dense phase. The gate is therefore pre-existing at commit level, not a gate
that passes on the baseline; the task counts are not identical and are reported
as measured rather than tuned away. No threshold was lowered.

The mobile reference on 390×844 fails the same zero-long-task gate in its
latest full-strength run (one 50 ms task; p95 16.7–16.8 ms, over-50 0 %, save
299 ms, load 2,542 ms, just over the unchanged 2,500 ms load budget). An earlier
3.108.0 mobile run was clean (zero long tasks, load 2,065 ms), so this is a
host-sensitive task-count/load outcome, not a frame-budget regression. The
latest run is reported as failing rather than substituted with the older clean
run. Both runs used the same years, render scale, throttle and tolerances as
before; no gate was weakened.

### 3.108.2 cold reload reuse

The immutable base grid is now kept once per seed/options/source-array identity
and returned as an independent copy when the same realm is loaded again. The
first build also samples exactly one source pixel per cell without bounds
checks, merges water and slope, fills the flow buckets during the unrolled D8
pass, reuses the bucket/order/feed buffers, and merges water type with the
wetland pass. The seasonal path is untouched; there is still no per-tile work
per frame.

The frozen ten-case oracle (counts, lake records, rivers, springs, waterfalls,
key arrays and revision) reports 0 differences. Focused lake/water tests: 25/25.
Four interleaved cold standard-grid audit pairs on this host measure head
13.2–72.0 ms (median 51.1) against 8da41c1 16.5–72.8 ms (median 49.6), so the
head is inside the baseline spread. The real reload path measures 3.2 ms of
hydrology after the first build, versus 128.6 ms at 8da41c1.

The full-strength mobile reference still uses 390×844, 4× CPU throttling, 70%
render scale and two years. Load now passes the unchanged 2,500 ms budget at
1,888 ms (breakdown run) and 2,094 ms (no-breakdown run); p95 is 16.7–16.8 ms
and over-50 is 0.21%. The zero-long-task gate remains pre-existing on both
commits: head 1–4 tasks of 53–81 ms, 8da41c1 one 58–88 ms task in the sampled
runs. Desktop 1366×768 passes frame and load budgets (p95 16.8 ms, over-33 max
1.92%, over-50 max 0.43%, load 1,586 ms) and fails only the same zero-long-task
gate (1–2 tasks, max 62 ms); 8da41c1 shows the same failure. The full suite
passes 1,834/1,834 and the deterministic 25-year campaign exits 0 with
`campaignEra: common-weal`. No threshold, year count, FPS cap or render scale
was changed. The 3.108.5 second pass and its 31 focused water/coast tests are
recorded below.

### WATER AND FLOOD map overlay

`tests/browser/low-end-performance.mjs` is the shared render/FPS reference. It
now accepts `PERF_MAP_LAYER=terrain|water`, `PERF_WATER_SCENE=1` (landscape zoom
on the densest hydrology window) and `PERF_MOBILE=1` / `PERF_VIEWPORT=WxH`. The
scene is presentation-only; years, render scale, CPU throttle, sample lengths
and every gate stay unchanged. The standard desktop run uses 1366×768, 70%
render scale, a 60 fps cap and 4× CPU throttle; the mobile run uses 390×844 with
touch/mobile emulation. The 176×176 test realm exposes 24,640 cells at landscape
zoom (10,680 water, 485 wetland, 10,852 flood band) on desktop and 8,930 cells
(4,442 water, 189 wetland, 4,524 flood band) on mobile.

The first implementation repainted every water, wetland, shoreline and flood
cell each frame. It could not advance the standard two-year run inside the
five-minute proof window. The overlay now merges adjacent equal-style cells into
horizontal runs, caches the static hydrology wash per viewport, composes the
seasonal flood/ice layer per alpha bucket, and presents the finished viewport
with one blit. Water-work dots remain live so a newly built work appears
immediately. Since 3.107.0 the seasonal layer also paints the real active-flood
byte field and calls the same `waterIceCoverAt()` the survey and combat read;
the frame cache carries the water-ledger revision, so a new flood or levee
repaints without moving the camera. Simulation, save data and the map styling
are otherwise untouched.

| Phase, standard gate | Desktop terrain | Desktop water | Mobile terrain | Mobile water |
| --- | ---: | ---: | ---: | ---: |
| Frame p95 quiet / dense (≤ 33 ms) | 16.8 / 16.8 ms | 16.8 / 16.8 ms | 16.7 / 16.7 ms | 16.8 / 16.8 ms |
| Frames > 33 ms quiet / dense (≤ 15%) | 1.48 / 1.92% | 4.11 / 2.23% | 0.21 / 0.67% | 0.42 / 1.01% |
| Frames > 50 ms quiet / dense (≤ 3%) | 0 / 0.70% | 0.22 / 0.17% | 0 / 0% | 0 / 0% |
| Canvas draw p95 quiet / dense | 8.0 / 6.1 ms | 11.5 / 9.2 ms | 5.5 / 6.8 ms | 6.2 / 8.0 ms |
| Save / load (≤ 1000 / 2500 ms) | 255 / 1868 ms | 249 / 1581 ms | 321 / 2662 ms* | 305 / 2347 ms |

The water frame gates pass on both profiles. The mobile baseline load in this
shared container exceeded its unchanged budget by 162 ms; the water build loaded
inside it. A separate mobile overlay run recorded two 52–63 ms host GC long
tasks in the dense window while frame p95 stayed 16.8 ms; the clean desktop run
recorded zero long tasks. The overlay's performance claim rests on the frame and
draw gates, not on host GC timing.

### 3.106.2 long-task attribution

`PERF_WATER_DIAG=1` adds harness-only timers around the water cache and the
complete water branch; it does not change the scene, frame loop or gates. On the
mobile profile the seasonal cache rebuilds cost **0.1–8.3 ms**, and on the
day-100 season boundary the complete water branch (including work markers) is
**under 2 ms**. The 48–62 ms world draw recorded on that frame is therefore
outside the overlay. `PERF_WATER_DIAG` also showed no base rebuild at that
boundary.

The hot path was nevertheless tightened: the seasonal curve is cached per day,
numeric cache revisions replace strings built every frame, and water-work
markers are rebuilt only when the saved water ledger revision or year changes.
The frame buffer is copied and presented only over the painted hydrology
bounding box; transparent pixels outside are skipped. The visual reference is
unchanged.

Paired mobile evidence from the same reference, with the layer off:

| Run | Layer | Long-task result |
|---|---|---|
| Mobile baseline 1 | terrain | 346 ms world spike at day 18 in the dense window |
| Mobile baseline 2 | terrain | 0 long tasks in all phases |
| Mobile baseline 3 | terrain | 54 ms quiet task (49.9 ms simulation) plus 98/83 ms panel tasks |
| Mobile water, clean run | water | 0 long tasks in all phases; p95 16.7–16.8 ms; 0% over 50 ms; save 287 ms; load 2202 ms |
| Mobile water, boundary run | water | one 53 ms task from 48.3 ms world draw + 3.8 ms simulation at day 100; all other phases clean |

The 0-long-task gate is not stably achievable on this shared runner because
independent simulation, terrain-boundary and GC stalls also appear with the
layer off. The cache cadence is not the cause, so it was not weakened or
reverted: flood alpha still uses the 0.02 bucket and the two-year, 4×, 70%
scene is unchanged.

## Verification

The focused unit suite is `tests/systems/water.test.js` (18 tests: grid
determinism, real flow-target direction, river/lake/spring/waterfall
plausibility, wetland classification on dry land, flood spread/levee
protection, downstream pollution and filter attenuation, climate snowmelt and
wet-season flush, one shared ice model, legacy save defaults, seasonal ice and
thaw, quality, works, events, save round-trip and validation).
`tests/spec/spec-audit.test.js` checks every point's live consumer. The player
browser proof is `tests/browser/water-ui.mjs`, which founds a real realm, opens
the deck, reads all twelve points, jumps through water tiles, builds a work,
opens the works and codex decks, turns on the map layer and captures desktop and
smartphone references under `artifacts/water/`. The deterministic campaign
(`npm run test:campaign`, 25 years) exercises the same realm economy with the
water layer active. Final verification for this version is recorded in
`CHANGELOG.md`.

## Second-pass audit — what changed in 3.107.0

This pass was independent of the original completion report. It inspected the
runtime, the consumers and the tests, then fixed the issues it could verify.
The table lists the meaningful findings, not cosmetic preferences.

| Priority | Finding | Evidence / root cause | Resolution |
| --- | --- | --- | --- |
| P1 | Floods did not propagate | `applyWaterEvent` destroyed one structure and damaged fields in a fixed radius; `floodRisk` was only a number and the overlay's flood band was season+wetness, never an event | Added the bounded derived flood footprint and `waterFloodAt()`, used by fields, industry, combat, siting and the map; fields inside the footprint are damaged; levees/reservoirs/wetlands attenuate |
| P1 | Pollution never moved downstream | Quality was `province.quality` only; no flow-ordered walk existed | Added `buildRiverQualityField()` in flow-accumulation order, filters/restoration/natural wetlands attenuate, lake inflow recorded, `upstreamPollution` exposed in the survey |
| P1 | Derived cache could be reused across realms | Key was `revision|seed|year`; a new world with the same counters in the same process served stale flood/pollution data | Hydrology key and terrain version are part of both derived and realm cache keys |
| P1 | The uphill-flow test did not test uphill flow | It indexed `heights[flowDirection]` (a 0–7 code) instead of the downstream tile | Exported `flowTarget` and asserted the real target |
| P1 | Recharge ignored snowmelt and wetlands and collided on id length | `unit(seed, year, region.id.length)` gave same-length provinces the same roll; only `season.rain` recharged | Hashed the full id; recharge now includes snowmelt, wet-season flush and wetland share |
| P2 | Contamination events were erased | Event wrote `region.quality`, then the next annual formula overwrote it | Added a persisted decaying `shock` included in quality |
| P2 | Two ice models | Survey used snow/temperature/flow/depth; map and combat used a bare snow+temperature threshold | One `waterIceCoverAt()` read by profile, map, combat and crossing |
| P2 | Groundwater shortage had no economic effect | Extraction changed a panel number; irrigation/fishery output ignored it | Region `shortage` now scales irrigation, fisheries, wells and industry with a household-first priority; aquifer level weights well coverage and output |
| P2 | Phantom snowmelt in hot climates | `melt = greenUp * 1.15` in every climate | Split `melt` from `wetFlush` with per-climate tables |
| P2 | Dead ice-bias term | `0.36 - (0.5 + rain*0.02)` is always negative | Replaced with a warmth/snow term |
| P2 | Province lookup on the farm-day path was uncached | `geologyRegionFor` samples terrain/noise for every read | Per-generation tile→province cache, cleared with the hydrology |
| P2 | Spring/waterfall lookups were list scans | `hydrology.springs.find` and `waterfalls.find` in every profile | Tile-index arrays built once |
| P2 | Waterfalls did not affect navigation | `navigationScore` counted grades only | Cascade count reduces the navigation share |

### Claims corrected rather than implemented

- **“Allocation priorities”** is a regional shortage multiplier with a
  household-first order, not a per-household queue. The deck and this document
  now say so.
- **“Movement”** now includes the villager steering/A* cost from
  `waterTravelCostAt()` as well as combat speed and the survey/map crossing
  read. Water remains traversable rather than a hard barrier, so a realm with
  no bridge cannot become permanently stranded; the route simply pays the ford,
  ice, flood or wetland cost.
- **“Lakes feed navigation and drinking”** was only partly true in 3.107: the
  province/fishery path existed, but every lake used the sea-level surface.
  Since 3.108 lakes carry independent levels, closed/spilling state, current
  area and salt; drinking coverage still comes from works and the province
  ledger, not a household-by-household lake allocation. That remaining
  abstraction is named below.

### 3.108.5 independent second pass

The second pass checked the actual hydrology builders, flood fill, lake balance,
works, quality, save path and player overlay rather than relying on the earlier
completion report. Four concrete defects were fixed:

1. **Flood storage protected the whole map.** A single reservoir anywhere
   multiplied the rise of river, lake-spill and surge floods in unrelated
   provinces. Protection is now summed by geology province and applied only to
   a source in that province. A reservoir in another province no longer changes
   the footprint or depth; six local reservoirs still reduce the same flood.
2. **Flood defences could not fail.** Works standing in a surge or river flood
   now lose condition in proportion to depth. Control and crossing works take
   the full wear; a weakened levee can be overtopped on the next event. Their
   condition, and therefore their contribution to the effect lattice, is what
   the next flood reads.
3. **The WATER overlay could keep a stale exploration mask.** The cached
   hydrology wash keyed on camera, zoom, season and water revision, but not on
   `state.exploredRevision`. Newly revealed water or shore therefore stayed
   unpainted until the camera moved. Exploration is now part of the cache key,
   for both the base wash and the seasonal frame.
4. **Lake inflow rescanned the whole map every season.** The balance used to
   walk every tile four times a year to rediscover the same channel/basin
   boundary. `buildHydrology` now caches the immutable `lakeInflowEdges`; the
   seasonal pass reads that small list, with the old loop only as a legacy
   fallback.

The overlay also uses two depth bands instead of a continuous per-tile alpha.
Equal cells merge into runs again, so a surge reads as one cold-blue surface
rather than a mosaic of translucent squares; the panel still exposes the exact
depth. This is presentation-only and does not change the flood model.

The second pass added a four-seed climate sweep to the water suite (river
mouths, every D8 channel target, lake tributary edges), a province-local
reservoir regression, and a surge-wears-the-levee regression. The focused
water/coast suite is 31/31. The independent benchmark measures a 50.8 ms
standard hydrology build, a 193.9 ms colossal build, a 3.5 ms cold derived
pass, a 2.0 ms severe-flood derived pass, 56.3 ms for 25 water years (worst
14.1 ms), and a 19 KB save/load at 0.86/2.4 ms. The unchanged low-end WATER
reference at 1366×768, 70% render scale and 4× CPU throttling holds p95
16.8 ms, 3.34% over 33 ms, 0.70% over 50 ms and save/load 269/1,880 ms. Its
pre-existing zero-long-task gate still reports three tasks (maximum 77 ms) and
is not weakened. The deterministic 25-year campaign still exits with
`ok: true` and `common-weal`.

### 3.108.4 coastal storm surge

A coastal storm now starts a real `storm-surge` event in the existing water
event ledger. `beginStormSurge()` chooses the nearest sea inlet, then the
lowest adjacent landfall; an inland or lake-margin candidate is refused rather
than painted as a marine surge. The surge footprint is added to the **same**
`buildFloodField()` total flood surface that river floods, farms, travel,
combat and the map already read. A separate `hydrology.surge` byte layer keeps
attribution, cold-blue rendering and the panel warning distinct without a
second water model.

The surge surface is the sea plus severity-scaled rise, capped by
`SURGE_LIMITS` (1,200 cells, two live events, 180 days). Depth falls with
height above the sea and with distance from the shore; the far inland edge also
loses its water earlier than the landfall, so duration falls off as well as
depth. A levee blocks cells over its threshold and reduces depth; a reservoir
lowers the initial rise. Frozen ground scales the rise, radius and depth down
and writes the shore-ice note into the event instead of pretending it is open
water.

The one-time damage pass reads the derived surge field: buildings lose HP,
fields are salted, residents are injured, roads are lost and the affected
provinces gain `salinity`, `intrusion`, `shock` and a quality loss. The same
province fields drive the existing well/groundwater, drinking coverage,
agriculture and fishery paths; the panel warns with a **STORM SURGE · COAST
DRAINING** banner and offers **FUND RECOVERY** through the normal water event
repair action. Relief funds recovery but does not cancel a live surge.

Recession advances on the bounded seasonal/annual cadence, never per tick or
frame. The event retires at its duration; `hydrology.surge` and the total flood
footprint clear together. Movement and combat already read the total flood
field, so a surge tile costs 1.35–1.8 travel and drops coastal combat speed to
0.55, exactly like river floodwater. The river flood test, coast-hazard test and
new surge lifecycle, attenuation, frozen, damage/save and annual-trigger cases
pass 28/28 in the focused water/coast run; the full `npm test` passes 1840/1840
and the 25-year deterministic campaign exits 0 with era `common-weal` unchanged.
The player proof is `tests/browser/storm-surge-ui.mjs` at 1440×900 and 390×844:
it starts the surge through the real coast-hazard pass, reads the banner and
depth, paints the WATER layer, advances the ledger to recession and checks the
same tile is dry. The low-end WATER reference keeps p95 at 16.8 ms and every
frame/draw gate; its pre-existing zero-long-task gate still reports 2/1/1
startup/panel long tasks (53–77 ms), which remains a documented pre-existing
release limitation rather than a gate weakened for this feature.

### 3.108.3 movement crossings

Land movement now consumes the same crossing fields the survey exposes. The
step cost is bounded and read from the existing hydrology grid: dry ground 1,
ford 1.6, frozen channel 1.45, floodwater 1.35–1.8, open lake water 2.35–2.8,
and wetland 1.16–1.45. A bridge or ferry inside its existing effect radius
removes the channel penalty. The villager direct steering and A* use the same
read; the route cache includes the water-ledger revision so a new bridge, a
flood or a seasonal freeze cannot serve an old route. The synthetic pathfinding
tests with no hydrology keep unit cost, and the full water/pathfinding/roads
focused run is 44/44. This is a movement-cost integration, not a per-tile
water solver and not a hard new barrier.

## Remaining limitations and deferred work

- Rivers are carved by the terrain generator and the D8 grid is derived beside
  that path. A carved cell can disagree with the D8 target in rare edge cases;
  the test now checks every D8 target but does not re-carve the art.
- Lake outlets are derived geometrically from the D8 rim or a nearby existing
  channel; this is not a hydrodynamic overflow solver. A fallback outlet can
  connect a basin to a channel up to nine tiles away when the local D8 path
  ends in another sink.
- Highland tarns are limited to genuine sinks with enough catchment, gentle
  enough ground and a rim that holds water. They are intentionally rarer than
  lowland lakes and do not carve new terrain.
- Lake levels are a bounded seasonal state, not a per-tile shallow-water model.
  They feed shoreline, flood, fishery and navigation through the existing
  providers; they do not simulate waves, sediment deltas or groundwater
  exchange.
- The flood and surge are capped BFS footprints with depth decay, not a
  shallow-water solver. A surge is a marine-driven layer of the same field, not
  a wave, sediment or estuary-hydrodynamics model.
- Surge damage is a bounded one-time pass over the capped footprint. It does not
  model building-by-building floodproofing, insurance or evacuation queues;
  recovery is the existing water-event repair payment.
- Pollution is a one-dimensional flow-ordered channel load plus a province
  source. It does not model sediment storage, groundwater contamination or
  atmospheric deposition.
- Ice is a cover/thickness scalar used for movement and navigation. Ice breaking,
  weight limits and ice-jam geometry beyond the existing event are deferred.
- Groundwater is 18 province stores, not a per-tile aquifer. Springs fail at the
  province level; the named spring marker is not deleted.
- Save schema is water v2. A v1 ledger is accepted and normalized with neutral
  `salinity`/`intrusion`, no surge events and no new required fields; there is no
  destructive migration. `shortage` and `shock` remain optional province fields.
- The carved river paths remain sparse on a standard realm (five or six named
  networks in the audited seeds). Flow accumulation sizes and orders those
  channels but does not invent new tributaries; confluences only occur where
  the carved paths actually meet. A generated tributary/meander pass is deferred.
- Industrial water is not metered as a separate withdrawal. Waterworks and
  irrigation draw from the province table; workshops compete through
  shortage-weighted efficiency and flood damage, not through a per-industry
  intake. This is the main remaining gap behind the broad “water for industry”
  promise.
- Navigation is a realm-scale share used by maritime trade payout, not a routed
  vessel graph. River/lake/ice/falls inputs are real, but a bridge anywhere in
  the realm contributes to the same navigation share.
- The overlay's two depth bands are still quantised at tile resolution. At
  roof-zoom the bands are visible as broad steps; a continuous shoreline mask
  would need a separate presentation texture and is deferred.

## 1.5 point manifest

| Point | Requirement | Status | Live evidence |
|---|---|---|---|
| 1.5.1 | Rivers and drainage networks | Implemented | `buildHydrology` D8 flow, channel mask, river hierarchy and `WATER` river deck |
| 1.5.2 | Streams, brooks and small watercourses | Implemented | stream/brook classes, slope and flow hierarchy, dry channels and survey |
| 1.5.3 | Lakes, ponds and inland basins | Implemented | independent level, floor/rim, traced outlet, closed-basin salt, highland tarns, dynamic shoreline and lake deck |
| 1.5.4 | Waterfalls and cascades | Implemented | channel-drop detection, bounded ranked falls, cascade habitat and mill-race requirement |
| 1.5.5 | Coastlines, shores and beaches | Implemented | border sea components, shallows, estuary/delta mouths, shore distance and coastal resources |
| 1.5.6 | Springs and groundwater | Implemented | spring candidates, province water table, recharge/extraction, well, cistern and spring failure |
| 1.5.7 | Swamps, marshes and wetlands | Implemented | wet/floodplain classification, marsh/swamp/bog/fen, drainage and restoration works |
| 1.5.8 | Currents, flow and seasonal discharge | Implemented | flow accumulation, seasonal flow factor, weather factor, navigation, mill power and villager crossing cost |
| 1.5.9 | Floods, floodplains and flood risk | Implemented | per-tile flood risk, flood/flash-flood and coastal storm-surge events, surge salinity/recession, levees, reservoirs, construction rejection |
| 1.5.10 | Frozen water and ice | Implemented | snow/temperature/flow/depth ice model, frozen state, navigation block, ice-jam event, shore-ice surge attenuation |
| 1.5.11 | Drinking water quality and safety | Implemented | quality grades, province pollution, wells/cisterns/filters, health and sanitation integration |
| 1.5.12 | Water for farms, industry and trade | Implemented | field factor, workshop factor, fishery food, navigation payout, six water goods |
