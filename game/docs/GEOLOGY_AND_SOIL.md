# Geology and Soil — 1.4

**Spec:** `1.4.1–1.4.10` · **Runtime:** `world/geology.js`, `systems/geology.js` · **Survey:** Explore → `1.4 · GEOLOGIE UND BODEN` · **Persistence:** bounded geology ledger v3 (optional on old saves; v1 and v2 migrate in place) · **Version:** `3.105.0`

## What this layer is

The ground already existed as a height/moisture/temperature field, a river
network and a shared resource geography. This layer reads that same world; it
does not own a second height map, a second forest or a second economy.

`geologyProfileAt(x, y, context)` is pure and deterministic. It returns one
named soil area: the soil mixture, local fertility, erosion risk, flood-plain
state, the regional geological province, a layered stratigraphy with formations
and fossils, a finite mineral deposit (or none), a cave with an authored chain
of chambers (or none), and a soil chemistry derived from all of them. The field
economy, the construction site, the map marker, the annual ledger and the
Explore survey all read this one profile, so a displayed number cannot disagree
with a harvested crop or a foundation.

The persistent part is deliberately small. `systems/geology.js` records only
what the player did on a tile: what was surveyed and prospected, how much of a
deposit was taken, which terrace, drainage, soil treatment or permanent works
was built, which cave chambers were explored, and how much silt or extraction
scar the soil carries. A fresh realm writes nothing, so its economy, terrain and
campaign results are unchanged until the player acts.

This document covers the 3.105.0 long-game expansion. The ten spec points
themselves are unchanged; the expansion deepens the same layer rather than
adding a parallel map, economy or resource system.

## Content at a glance

| Catalogue | Count | Used for |
|---|---|---|
| Soils | 18 | fertility, drainage, bearing, erosion, work, pH, salinity |
| Provinces | 18 | soil weights, deposits, cave kinds, formations, flood/erosion |
| Formations | 24 | age, lithology, thickness, hardness, aquifer, fossil chance |
| Fossil species | 16 | collected by mapping a formation that can preserve them |
| Minerals | 38 | finite deposits, ore veins, groundwater and specialty goods |
| Cave kinds | 12 | chamber counts, depth, hazard, possible finds |
| Soil treatments | 5 | lime, compost, marl, gypsum, green manure |
| Works levels | 3 | mine/quarry output and wear |
| Industry goods | 8 | ore, metal, materials, fuel, tools, arms, luxury, knowledge |
| Geological events | 5 | earthquake, subsidence, landslide, groundwater, collapse |
| Deep finds | 8 | authored underground discoveries with stock and lore |
| Decision quests | 3 | court, guilds and envoys each choose a real reward |
| Compendium slots | 7 × 64 | soils, regions, formations, minerals, fossils, caves, discoveries |

The compendium therefore has 134 authored entries at launch
(18 + 18 + 24 + 38 + 16 + 12), and a world can expose different subsets of them
through its seed, climate and terrain.

## Soil areas

A soil **area** is roughly seven tiles across, not one tile. Its province is a
16-tile patch, so the map reads as several geological landscapes rather than a
checkerboard. Within an area the mixture is deterministic and each area carries
its own fertility factor (`0.82–1.14`), so two loam fields need not be equally
good.

| Soil | German | Fertility | Drainage | Bearing | Erosion | pH | Character |
|---|---|---|---|---|---|---|---|
| loam | Lehm | 0.86 | 0.55 | 0.62 | 0.38 | 6.6 | Balanced crumb, workable and solid |
| clay | Ton | 0.62 | 0.18 | 0.48 | 0.30 | 6.1 | Heavy, waterlogged, good brick clay |
| sand | Sand | 0.42 | 0.92 | 0.55 | 0.72 | 5.7 | Dry, nutrient-poor, wind-blown |
| gravel | Kies | 0.22 | 1.00 | 0.82 | 0.55 | 6.8 | Bearing ground, little arable value |
| rock | Fels | 0.08 | 0.95 | 1.00 | 0.15 | 6.9 | Highest bearing, slowest to build |
| silt | Schluff | 0.94 | 0.48 | 0.45 | 0.58 | 6.8 | Best arable soil, soft and flood-prone |
| peat | Torf | 0.35 | 0.10 | 0.16 | 0.20 | 4.3 | Deep organic moor, very poor bearing |
| chalk | Kalk | 0.55 | 0.86 | 0.88 | 0.30 | 7.9 | Karst soil, dry and hard, cave-bearing |
| sandy-loam | Sandiger Lehm | 0.66 | 0.78 | 0.60 | 0.60 | 6.3 | Warm early soil, nutrient-poor |
| silty-clay | Schluffton | 0.78 | 0.28 | 0.40 | 0.42 | 6.5 | Rich but staunass, needs drainage |
| rendzina | Rendzina | 0.64 | 0.72 | 0.80 | 0.34 | 7.4 | Thin, warm soil over limestone |
| podzol | Podsol | 0.38 | 0.74 | 0.52 | 0.46 | 4.8 | Acid forest soil, responds to lime |
| chernozem | Tschernosem | 0.98 | 0.58 | 0.66 | 0.26 | 6.9 | Deep black earth, the best arable land |
| saline | Salzboden | 0.24 | 0.60 | 0.58 | 0.62 | 8.1 | Salt crust, poor germination |
| laterite | Laterit | 0.30 | 0.66 | 0.70 | 0.50 | 5.2 | Iron-rich, acid, crusts after clearing |
| volcanic-ash | Vulkanasche | 0.74 | 0.64 | 0.54 | 0.44 | 6.4 | Mineral-rich, loose, erodible |
| marl | Mergel | 0.68 | 0.40 | 0.64 | 0.36 | 7.2 | Calcareous, binds water, makes cement |
| alluvium | Auelehm | 0.92 | 0.62 | 0.42 | 0.48 | 6.7 | Young river deposit, renewed each flood |

Every soil also exposes a real mixture of **clay, sand, gravel, rock, silt,
organic matter and chalk**. The survey draws all seven fractions; they sum to
one. `1.4.3` is therefore not a label but the actual composition that decides
drainage, fertility and bearing.

## Fertility

```
raw fertility  = shared terrain fertility, or the resource-geography formula
local ceiling  = raw × soil fertility × area factor × (1 − erosion × 0.30)
                 × flood-plain bonus + silt × 2.0 + chemistry bonus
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

## Soil chemistry and treatment

Chemistry is derived, not persisted. The ledger stores only when a treatment was
applied and how often; the current values are recomputed from the soil, province,
flood state, erosion, composition and treatment age.

| Value | What it does |
|---|---|
| pH | nutrient availability; lime and marl raise it, gypsum and acid soils lower it |
| Nitrogen | leaf and stem growth; compost and green manure raise it |
| Phosphorus | root and seed strength; chalk, compost and marl raise it |
| Potassium | straw strength and disease resistance; clay and silt carry it |
| Humus % | water and nutrient storage; compost and green manure build it |
| Salinity | germination and yield; gypsum, drainage and flooding affect it |
| Compaction | root depth and infiltration; compost, green manure and drainage loosen it |
| Soil index | the combined 0–100 reading shown in the survey |

Five treatments are real, paid actions with a cooldown and an aging effect:

| Treatment | Cost | Effect |
|---|---|---|
| Kalken | 10 stone + 3 gold | raises pH, unlocks locked nutrients |
| Kompostieren | 12 food + 2 gold | raises nitrogen, phosphorus, humus and water storage |
| Mergeln | 6 stone + 2 gold | raises pH and binds clay; also a natural cement input |
| Gipsen | 6 gold | lowers salinity and loosens a sodic crust |
| Gründüngen | 8 food + 3 gold | raises nitrogen and humus, lowers compaction and erosion |

A treatment is strongest in the first two years, fades by year five and is gone
by year nine. The panel measures the result immediately (`pH 6.15 → 7.34`), and
the field economy reads the same chemistry index through
`geologyFieldModifiersAt()`. There is no separate fertiliser inventory.

## Stratigraphy, formations and fossils

The layers below the plough are a deterministic read of the province. Each tile
stacks two to four formations from that province's pool, with a real topsoil
depth, thickness, age, lithology, hardness, aquifer flag and fossil chance. The
survey exposes the complete sequence, the bedrock depth, the first aquifer and
every preserved fossil.

The 24 formations cover:

- **Recent and glacial:** alluvial silt, delta silt, river gravel, loess cover,
  peat bed, lake marl, glacial till.
- **Sedimentary:** marine clay, sandstone, shale, coal seam, limestone reef,
  dolomite, karst breccia, gypsum, rock salt, slate.
- **Igneous and metamorphic:** granite batholith, gneiss shield, quartz vein,
  ore lode, basalt flow, ash tuff, obsidian flow.

The 16 fossil species are tied to formations, never rolled independently: ferns
and horsetails in coal, ammonites and corals in reef limestone, shark teeth in
marine clay, petrified wood in sandstone and tuff, amber insects in coal and
delta silt, mammoth teeth in till and river gravel. A formation with no fossil
chance (granite, gneiss, basalt, quartz, ore lode) never produces one.

Mapping a tile records its soil, province, formations and fossils in the
compendium. Prospecting records them as well, plus the mineral and cave type.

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
| Construction raw material | sand, gravel, clay, stone, marble, basalt, obsidian, limestone, slate, quartz, flint, kaolin | existing `stone` treasury |
| Fuel and salt | peat, salt, gypsum, sulfur, shells, bog iron, coal, lignite, phosphate, potash, ochre, alum | existing `gold` treasury |
| Ore veins | iron, copper, tin, lead, gold, silver, zinc, nickel, cobalt, manganese, gems | existing `gold` treasury |
| Gem and specialty goods | amber, jade | existing `gold` treasury |
| Groundwater | aquifer | no extraction; soil, well and building survey |

**Prospection** costs 6 gold and verifies the reserve, depth, vein geometry and
any cave. **Extraction** costs 2 gold, takes a bounded batch (6–16 units),
pays the existing stone or gold treasury and leaves an extraction scar. A
depleted deposit is permanently exhausted and its map marker disappears. There
is no second resource inventory.

## Permanent mines and quarries

A verified deposit can become a permanent works. Opening costs 18 gold + 12 wood
for an ore mine, or 12 gold + 8 wood for a quarry. A works has:

- level 1–3 (upgrade costs 24 gold + 10 stone + 8 wood each step);
- condition 0–100 %, worn by every annual production pass;
- a yearly output derived from the deposit's richness, the level and the
  current condition;
- the same finite reserve as manual extraction, so it eventually exhausts;
- a real history entry and an entry in the ledger pulse.

Production pays the existing treasury once a year. A neglected works below 22 %
condition can collapse; a collapse seals the works, stops production and writes
a hazard entry. Instandsetzung restores condition for a small material cost.
Manual mining is blocked while an active works serves the tile. This is the
difference between a one-off raid on a seam and a real mining settlement.

## Caves and underground cavities

Caves are rare and clustered in twelve-tile blocks: karst, sandstone and
volcanic provinces carry most of them. Twelve kinds exist — cave, cavern,
sinkhole, lava tube, rock shelter, fissure, crystal grotto, ice cave, sea cave,
bat cavern, karst spring and sulfur vent. The profile names the kind, length,
depth, stability and a chain of three to seven authored chambers with their own
depth, segment length, hazard and possible find.

Prospection surveys the cave. Each **Höhlenfahrt** costs 12 food + 8 gold + 4
wood, maps exactly one chamber and can recover a mineral (paid into the existing
treasury), a fossil or groundwater. A rockfall is a real risk scaled by the
chamber hazard: it costs the load, not the life, and the chamber still becomes
mapped. A cave lowers the bearing capacity of the ground above it and raises the
foundation work. The cave deck shows every chamber, the mapped fraction and the
recovered finds.

## Geological regions

| Region | German | Typical soils | Signature deposits | Character |
|---|---|---|---|---|
| river-plain | Auenebene | silt, loam, alluvium, clay | sand, gravel, groundwater | fresh alluvium, high flood risk |
| loess-plateau | Lössplateau | loam, silt, chernozem | clay, sand, phosphate | deep, very fertile, slope erosion |
| clay-basin | Tonbecken | clay, silty clay, silt, peat | clay, peat, salt | heavy, waterlogged brick country |
| sandstone-upland | Sandstein-Hochland | sand, rock, sandy loam | sand, stone, flint, ochre | layered rock, fissures, old salt |
| limestone-karst | Kalkkarst | chalk, rendzina, rock | stone, limestone, marble, lead | caves, sinkholes, dry hard soil |
| granite-highland | Granit-Hochland | rock, gravel, podzol | stone, quartz, tin, gold, gems | hard ridges, precious veins |
| volcanic-belt | Vulkanischer Gürtel | rock, ash, gravel | basalt, sulfur, obsidian, copper | lava tubes, ash soils |
| coastal-dunes | Küstendünen | sand, sandy loam, saline | sand, salt, shells | wind-blown, salty, erodible |
| glacial-till | Glaziale Grundmoräne | loam, gravel, clay | gravel, clay, stone, amber | boulders and heavy till |
| marsh-basin | Moorbecken | peat, silty clay, silt | peat, bog iron, groundwater | deep peat, very poor bearing |
| arid-badlands | Trockene Badlands | sand, gravel, saline | salt, gypsum, copper, ochre | cut gullies, flash floods |
| tundra-shield | Tundra-Schild | rock, gravel, podzol, peat | stone, copper, nickel, iron | permafrost, frost-patterned rock |
| coal-measures | Kohleflözlandschaft | clay, loam, podzol | coal, lignite, iron, kaolin | seams, shale and old pits |
| salt-flats | Salzsteppe | saline, sand, clay | salt, potash, gypsum, phosphate | white crusts, swelling ground |
| basalt-plateau | Basaltplateau | ash, rock, loam | basalt, obsidian, jade, copper | columnar lava, hidden grottoes |
| fjord-coast | Fjordküste | loam, gravel, rock, podzol | stone, slate, groundwater | steep walls, deep water, slate |
| river-delta | Flussdelta | alluvium, silt, clay, peat | sand, clay, amber, phosphate | new land, deep peat, amber beds |
| ore-mountains | Erzgebirge | rock, podzol, gravel | silver, zinc, lead, cobalt, nickel | old lodes, hard country |

The survey prints the current province and up to four neighbouring provinces
with their soils, specialty and distance. `1.4.9` is therefore visible on one
screen, not only in the data model.

## Effects on agriculture and construction

**Agriculture** reads the same profile in `systems/fields.js`:

- the named soil ceiling becomes `field.maxFertility`;
- the growth factor multiplies spring and summer growth;
- the depletion factor multiplies harvest soil loss;
- a regional flood cuts real standing growth in summer;
- flood silt and terraces raise the ceiling over time;
- drainage lowers the flood loss and improves bearing;
- the chemistry index, pH, humus and salinity are stored in the field's
  `geology` object (`geologyVersion: 2`) for the building register.

**Construction** reads the same profile in `systems/construction.js`:

- every new site stores its `foundation` (soil, bearing, work factor, kind,
  cave risk, flood risk) in the construction record;
- the top formation is exposed to the builder as `formation`;
- soft clay, peat, sand or a cave needs a broad footing or deep piles and adds
  real builder-days;
- solid rock is slower to cut but needs less preparation;
- the building register and the geology survey show the same foundation note.

## Veredelung, Handel und Ereignisse (3.105.0)

### One annual output, three stages

A works keeps the same finite deposit and the same annual output. Its **mode**
decides where that output goes:

- **sell** is the default and preserves the original behaviour: ore pays gold,
  stone/quarry output pays stone into the existing treasury.
- **refine** keeps the output in the geology ledger as `ore` for that mineral.

A works can build one **stage 2** works (24 stone, 16 wood, 12 gold): a smelter
for ore/gem, a kiln for coal/peat, or a saw for stone/clay/sand/gravel. Stage 2
turns the same annual units into `metal`, `fuel` or `materials`. A **stage 3**
workshop (20 stone, 20 wood, 18 gold) turns metal into `tools` and, every other
year, `arms`; gem/salt chains make `luxury`; stone chains make denser
`materials`. A workshop needs fuel for its best output; without fuel the last
step stalls, not the mine.

The chain is deliberately coupled to existing systems:

| Stock | Real effect |
|---|---|
| tools | build speed up to ×1.20; field growth up to ×1.08 |
| materials | building cost up to −12% (stacks multiplicatively with research) |
| arms | named soldiers up to +12% power; expeditions up to +16% score |
| knowledge | trade prices up to −12%; expedition bonus up to +6% |

Tools and arms wear out every year. The chain must keep producing; a stock is
not a permanent unlock. All effects are capped and read once per construction
pass, field-day or annual muster, not per frame.

### Regional trade

One **HANDEL** deck lists up to eight offers from the four nearest geological
provinces. Each offer names a mineral the neighbour actually deposits, its
import and export price, and whether the home province also carries it. A
contract runs ten years, up to four at once, and delivers once per year. Imports
cost gold and add ore; exports consume ore and pay gold. Prices drift yearly.
Two missed years (no gold, or not enough ore) end the contract. This is the
alternative when a local deposit is exhausted: the realm can import the missing
input, or export a surplus that a refinery created.

### Recurring geological events

Every annual pass can raise one of five events on a surveyed, worked, terraced,
drained or caved tile: earthquake, subsidence, landslide, groundwater change or
collapse. The roll is deterministic from seed, year and eligible tiles, and is
bounded to at most one event per annual call. Events write to the existing
`hazards` ledger, the shared event timeline (`DISASTER`) and the log.

An event is active until the player repairs it in the deck. Repair costs stone,
wood, gold or food and clears the hazard; prevention (works level, terraces,
drainage, `security`) lowers severity and can prevent the next one. A landslide
searches adjacent tiles for a real road and destroys it; a collapse seals the
works; earthquakes and subsidence damage works, terraces, drainage and nearby
buildings. One active event per tile is enough to force a decision without
creating a second disaster engine.

### Deep finds and decision quests

A fully mapped cave can be deepened up to twelve levels. Each level costs food,
gold and wood, can fail with an accident, and otherwise draws from eight
authored finds: ancient forge, drowned library, old mine, ritual grotto, fossil
gallery, crystal seam, underground spring and sealed vault. Finds add knowledge
and a real stock (tools, luxury, ore or materials), enter the compendium, and
carry prestige/lore into the existing legacy record.

Three quests open from play: two discoveries, three stage-3 workshops, or two
active trade contracts. Each offers a choice between court, guilds and envoys
(or crown, guilds and garrison) with real rewards: legitimacy, guild support,
gold, tools, arms, materials, knowledge or a neighbour relation. A resolved
quest is stored with its choice and never re-opened.

## Compendium and long-term play

The compendium is the long-horizon layer: seven groups, each capped at 64
entries, for 134 authored entries in total. Entries are earned by real play:

- **soils and regions** — mapping or prospecting a tile;
- **formations and fossils** — mapping the strata of a tile;
- **minerals** — prospecting a deposit or opening a works;
- **caves** — prospecting or entering a cave;
- **discoveries** — a deep find in a fully mapped cave.

Because a world only exposes a subset of provinces, formations and fossils, a
single campaign is a survey of that seed. Different climates, seeds and
far-flung regions complete the collection over many campaigns. The bounded
ledger makes the collection cheap to keep: 512 tile records, 24 history rows,
24 hazards, 12 discoveries, 4 quests and 64 entries per compendium group.

The repeatable loop is deliberately layered:

1. **Survey** the candidate tiles and read soil, strata, chemistry and
   neighbours.
2. **Map** a tile (4 gold) to record its formation and fossils.
3. **Prospect** a deposit or cave (6 gold) to verify the reserve or chamber
   chain.
4. **Treat** the soil where the chemistry limits the field; the effect lasts
   years and can be renewed.
5. **Open a works** and upgrade it, or take manual batches and move on.
6. **Build the chain** — smelter/saw, then workshop — and choose sell or refine.
7. **Trade** a missing or surplus mineral with a neighbouring province.
8. **Repair** terraces, drainage, works and active geological events as they
   age or strike; secure the tile before the next one.
9. **Explore** a cave chamber by chamber, then deepen it for authored finds.
10. **Decide** the three quests and carry their effects into court, army or
    diplomacy.
11. **Renaturate** a sealed works when its deposit is exhausted; the ground
    recovers and becomes available for another use.
12. **Complete** the compendium across seeds and climates.

## Player flow

1. Open **Explore** and scroll to `1.4 · GEOLOGIE UND BODEN`.
2. The **ÜBERSICHT** deck keeps the original ten-point proof, the soil mixture,
   fertility, erosion, flood risk, province, groundwater, bearing, foundation,
   deposit, cave and the four field actions.
3. **BODEN** shows the eight chemistry readings and the five treatments.
4. **SCHICHTEN** shows the formation stack, ages, thicknesses, bedrock, aquifer
   and fossils.
5. **BERGWERKE** shows a permanent works, its output, condition, level, reserve,
   chain, mode, security and chronicle, and offers the chain/renaturation
   actions.
6. **HÖHLEN** shows the chamber chain, mapped fraction, finds, cave depth and
   the next expedition or deep dig.
7. **HANDEL** shows neighbour offers, annual prices, running contracts, their
   delivered/missed record and the trade chronicle.
8. **KOMPENDIUM** shows the seven collections, the three quests and every active
   or repaired hazard with its repair action.

The original actions keep their costs: prospection 6 gold, extraction 2 gold,
terracing 12 stone + 4 gold, drainage 8 wood + 6 stone. Mapping costs 4 gold;
opening a works 12–18 gold plus wood; a cave expedition 12 food + 8 gold + 4
wood. Stage 2 costs 24 stone + 16 wood + 12 gold; the workshop 20 stone + 20
wood + 18 gold; deep research 16 food + 12 gold + 6 wood; a trade broker 8 gold;
security 10 stone + 6 wood; renaturation 8 wood + 6 food + 5 gold. All payments
go into the existing treasury.

## Save compatibility

`state.geology` is optional. `serializeGeology()` writes a versioned, bounded
snapshot (512 tiles, 24 history rows, 24 hazards, 12 discoveries, 4 quests, 4
active-contract slots and 64 entries per compendium group) with only changed
tiles. Old saves load without it.

Version 1 snapshots are accepted by validation and migrated in place:
prospection, mined amounts, exhaustion, terraces, drainage, silt, scar and cave
survey flags are preserved; the new fields start empty (`works: null`,
`treatments: {}`, `caveMapped: 0`, empty compendium). Version 2 snapshots keep
their tiles, works, caves and compendium; the v3 fields start empty (industry,
trade, discoveries, quests, cave depth, security, chain stage 1, mode `sell`).
Both migrations are immediately writable as version 3, and the next save writes
version 3.

Validation rejects a wrong version, an invalid tile key, a non-numeric
extraction, out-of-range silt/scar/cave/security values, malformed terrace,
drainage or works records, too many tiles/history/hazards/discoveries/quests
and invalid compendium or industry/trade data. Restoration is exact; the terrain
cache is invalidated once so exhausted markers, refinery markers and new works
markers update.

Farm fields gain optional `lastFloodYear`, `geologyVersion: 2` and a small
`geology` object (soil, region, ceiling, erosion, flood, terrace, drainage,
chemistry index, pH, humus, salinity, note). Existing fields without them are
normalized on the next `ensureField()`. Save schema version is unchanged.

## Performance

- One survey is a handful of typed-array reads, four neighbour height samples
  and deterministic hashes. It runs on panel open, on a player action, on a
  farm-day and on construction start — never per frame.
- The map marker asks one cheap `geologyMarkerAt()` question per visible detail
  tile; it is skipped below 13 px per tile.
- The annual pass walks only ledger tiles (maximum 512). It settles permanent
  works only on tiles that have one, checks at most four contracts and raises at
  most one event; all three are bounded by the ledger, not by world size.
- The field cache is invalidated by year, ledger revision and terrain revision,
  so a treatment is visible immediately without recomputing every farm daily.
- The panel's candidate scan is bounded to the existing coarse survey grid and
  runs once when the panel is painted.
- The compendium is seven small arrays; it is never scanned by the simulation.
- Deep research is one bounded action at one cave; it does not create an
  underground map or a per-tick scan.
- No new timers, event listeners, arrays or per-frame allocations were added.

## The ten points

| ID | Point | Status | Implementation and evidence |
|---|---|---|---|
| 1.4.1 | Different soil types | **implemented** | Eighteen named soils chosen by province and a seven-tile soil area; the survey names the soil, its area, its chemistry and its note. |
| 1.4.2 | Fertility of individual soil areas | **implemented** | `geologyRawFertility()`, the soil factor, the per-area `patchFertility` and the chemistry index produce a real `8–100` ceiling; `geologyFieldModifiersAt()` is the same value a farm stores. |
| 1.4.3 | Clay, sand, gravel and rock | **implemented** | `geologyCompositionFor()` returns seven normalized fractions; the survey draws clay, sand, gravel, rock, silt, humus and chalk. They drive drainage, bearing and chemistry. |
| 1.4.4 | Soil erosion | **implemented** | `geologyErosionFor()` reads slope, soil erodibility, moisture, vegetation, hedge, terrace, drainage, organic matter and province; the risk changes fertility and construction. Extraction scars recover annually. |
| 1.4.5 | Flood plains | **implemented** | `geologyFloodFor()` derives low wet ground, depth, return period and risk; `geologyFloodSeasonAt()` floods a whole river block, cuts real crop growth and leaves silt. Drainage reduces the risk. |
| 1.4.6 | Mineral deposits | **implemented** | Thirty-eight finite minerals in eight-tile blocks, with reserve, richness, depth, verified state, permanent exhaustion and a permanent works option; extraction pays the existing stone or gold treasury. |
| 1.4.7 | Ore veins and raw-material deposits | **implemented** | Iron, copper, tin, lead, gold, silver, zinc, nickel, cobalt, manganese and gems are real veins with strike and dip; sand, gravel, clay, coal, stone, limestone, salt, gypsum, amber and groundwater are surface deposits. |
| 1.4.8 | Caves and underground cavities | **implemented** | Twelve cavity kinds with three to seven authored chambers, depth, length, stability, hazard and finds; they lower bearing, raise foundation work, and are explored chamber by chamber. |
| 1.4.9 | Geological differences between regions | **implemented** | Eighteen provinces with distinct soil weights, deposit suites, cave kinds, formations, flood and erosion tendencies, specialties, notes and a neighbouring-province survey. |
| 1.4.10 | Effects on agriculture and construction | **implemented** | The same profile sets farm ceiling/growth/depletion/flood loss and a construction foundation/work factor stored on the site; the panel, field and builder read one source. |

## Verification

- `tests/world/geology.test.js` — manifest, determinism, eighteen soils,
  normalized composition, area fertility, slope/cover/hedge/terrace erosion,
  flood-plain behaviour, finite deposits and veins, stratigraphy, fossils,
  chemistry and treatment aging, caves, eighteen provinces,
  agriculture/construction values and the ten active points.
- `tests/systems/geology.test.js` — empty bounded ledger, mapping and compendium,
  prospection and real extraction, permanent exhaustion, permanent works
  production/upgrade/repair, terrace cost/effect/aging/repair, drainage
  cost/effect/field link, soil treatment and field chemistry, cave chamber
  exploration, real farm ceiling, construction foundation, regional flood
  seasons, map marker, neighbour survey, normal save round-trip, malformed-save
  rejection and version-1 migration; the long-game suite covers v2 migration
  and the new chain/trade/event/discovery save fields.
- `tests/systems/geology-longgame.test.js` — refinery chain and treasury
  preservation, stock effects on construction and field growth, import/export
  contracts, security and active-event repair, 40-year event recurrence, cave
  deepening, persistent discoveries/quests, v2→v3 migration and save round-trip.
- `tests/browser/geology-ui.mjs` — 1440×900 and 390×844 player proof: ten
  points, seven fractions, province and neighbours, prospection, extraction,
  permanent works, stage-2 and stage-3 construction, two annual refinery passes,
  a signed import contract, an active earthquake repaired from the compendium,
  cave deepening and a real underground find, 22 compendium entries, terrace,
  drainage, normal save/Continue persistence of chain/stock/contracts/find,
  44-px touch targets, 0 console errors and screenshots.

Current verification is recorded in `CHANGELOG.md` for `3.105.0`.

## Limits / next steps

- Deposits are finite but do not regenerate; a realm can exhaust its easiest
  stone and ore and must prospect farther out, import through a trade contract,
  or renaturate the sealed works.
- Caves are explored as a bounded chain at one tile; they are not a separate
  free-roaming underground map. Twelve deep levels are the authored limit.
- A refinery needs fuel for the best stage-3 output; a realm without coal/peat
  can still sell, or import fuel through trade.
- Geological events are one per annual pass at most; they are recurring pressure
  and a repair decision, not a separate disaster simulation.
- Farm crop choice is still automatic; soil type changes the ceiling, growth,
  depletion, chemistry and flood loss, not the crop variety.
- The map marker shows the seam, works or cave mouth, not a full geological map
  layer. The province/neighbour survey and the decks are the map-reading tools.
- Compendium entries are per realm; there is no cross-save account collection.
