# World Content, Exploration and Visible Discoveries (Prompt 7)

This layer fills the infinite frontier with varied regional landscapes, rare
natural wonders, human traces, grounded settlements and persistent exploration.
It is additive on save schema 19: old saves load with an empty exploration
ledger, the frontier chunk bitsets stay the single authority for explored
ground, and the legacy heartland keeps its exact terrain bake and pixel lock.

## 1. Regional landscape variety

`js/world/world-content-data.js` defines 29 landscape variants:
old broadleaf forests, ancient conifer forests, light mixed woodlands, dense
primeval jungles, montane forests, alpine meadows, subalpine zones, high
plateaus, jagged mountains, rolling hill country, river valleys, lake
districts, moorlands, mangroves, salt marshes, dune fields, desert oases,
rocky deserts, steppes, savannas, tundras, ice fields, volcanic fields,
geothermal regions, island worlds, fjords, cliff coasts, tropical coasts and
fertile floodplains.

Each variant carries the base biomes, climate and height/moisture/temperature
ranges it can occupy, a palette tint, ecological ratings (soil, water, timber,
forage, game, hazard) and a short trait line. `landscapeVarietyAt` chooses the
variant on a jittered-cell Voronoi field (`LANDSCAPE_CELL_TILES = 26`) so
neighbouring tiles share one regional identity instead of per-pixel noise.
`js/world/chunk-store.js` mixes a smoothed 16% wash of the four nearest grid
samples into the frontier bake only; legacy samples and open water store 0 and
stay pixel-identical. `tests/world/world-content.test.js` observes all 29
variants across the shipped climates.

## 2. Rare places and natural wonders

`NATURAL_WONDERS` defines 16 wonders with their own terrain rules, lore, reward
and permanent unlock: great waterfall, monumental massif, wondrous lake, vast
cave system, primordial grove, hidden valley, natural stone arch, rare crystal
formation, hot springs, geothermal field, wonder archipelago, ancient volcano
crater, great river delta, mysterious moor, rare resource outcrop and great
wildlife habitat. `generateWorldRegionContent` places up to two wonders per
64 x 64-tile region on dry frontier land after matching the wonder's terrain
rule (river strength, lake basin, elevation, temperature, coast, volcano or
wet ground signal).

## 3. Human traces

`HUMAN_TRACES` defines 20 trace types: abandoned village, old castle ruin,
frontier fortress, watchtower, old trading post, forgotten mine, abandoned
quarry, old kingdom ruins, old highway, ruined bridge, pilgrimage site,
monastery, roadside shrine, ancient monument, old graveyard, old battlefield,
old boundary stone, sunken settlement, hidden camp and abandoned harbor. Each
trace carries a risk rating (0-3), a resource reward, an unlock and a story.
Three traces are placed per region on dry land with spacing.

## 4. Settlements and cultures

`SETTLEMENT_TYPES` defines 11 archetypes: small village, trading town,
fortified city, mining settlement, fishing village, harbor city, border
fortress, nomadic community, isolated mountain settlement, religious center and
regional capital. Every settlement stores its ground: terrain, water, local
resources, climate, trade, access, dangers, population range, culture and
economic focus. Placement filters archetypes by the sampled biome, prefers a
rare regional capital on water or rich meadow, and names the settlement, its
culture and its regional kingdom deterministically. Up to two settlements are
placed per region; each region also gets known or unknown route hints linking
its sites.

## 5. Exploration

`js/systems/exploration.js` owns the persistent ledger:

- **Regions** (2 x 2 frontier chunks = 64 x 64 tiles): explored tile count
  recounted from chunk bitsets, `farKnown`, `charted`, `surveyed`, `observed`
  and `scouted` flags, landscape, culture and kingdom metadata.
- **Progress**: explored frontier tiles plus heartland tiles against the 2,400
  tile royal survey bar; region, wonder, trace, settlement, route, kingdom and
  unlock counters.
- **Expeditions**: charting expedition (18 gold, 10 food), scout patrol
  (10 gold, 14 food) and observation watch (8 gold, 6 food). Parties travel
  one day per tick, up to four may be away, and arrival reveals ground,
  charts sites, opens routes and writes a report.
- **Staff**: Court Cartographer (20 gold) extends charting radius by four
  tiles and speeds charting travel by 25%; Frontier Scout (12 gold, 8 food)
  extends scout patrols and observation watches.
- **Reports, records and maps**: bounded reports (24), geographic records for
  regions, discoveries and kingdoms, known and unknown route lists, and a
  permanent unlock list.
- **Site actions**: study a wonder (12 gold), explore a trace (6 gold, 8 food)
  or contact a settlement (10 gold). Each resolves once, pays its reward,
  records insight, unlocks a named benefit, opens routes and writes a report.

Discovery sync is bounded: each pass recounts changed chunks and charts at most
a small budget of region rosters, so a long pan never triggers a multi-region
survey in one frame. The daily tick calls `updateExploration()`; the annual
maintenance calls `updateExplorationAnnual()`, which pays bounded scholars'
fees for studied wonders and waystation trade along known routes.

## 6. Fog of war

`KNOWLEDGE_TIERS` defines six persistent tiers: unknown, far-known, once seen,
currently visible, long observed and scouted. `explorationFogTierAt` reads the
frontier chunk bitsets and the exploration ledger, never the render chunk
cache, so explored ground never returns to fog when a chunk is evicted or the
save is reloaded. `chunkFog` in `js/world/chunk-store.js` uses the tier colours:
opaque dark for unknown, a heavy veil for far-known, veils for observed and
scouted, and clear for explored tiles. Restoring a save forces one recount of
the restored frontier chunks.

## 7. Discoveries with consequences

Wonders, traces and settlements grant real resources, permanent unlocks,
kingdom and culture records, known trade routes and insight. Contacting a
settlement opens its routes and adds an alliance envoy unlock. The annual pass
turns studied wonders into gold and known routes into food. Every effect is
recorded in reports and the geographic record; nothing is a decorative counter.

## 8. Visual presentation

Known sites draw as map markers through
`js/presentation/rendering/world-content-render.js`: gold diamonds for
wonders, standing stones for traces and roofed houses for settlements, with
labels at near zoom and a dimmer ring once resolved. Markers never draw under
unknown or far-known fog. The Explore deck section
(`js/presentation/exploration-panel.js`, styles in `css/exploration.css`)
shows the progress bar, six-tier legend, staff, nearby targets, active
expeditions, charted region cards with site actions, routes, reports, records
and unlocks. All actions use visible buttons in the command deck
(`js/presentation/management-ui.js`).

## 9. Persistence and compatibility

`state.exploration` is optional and additive in the schema-19 save. Serialize,
normalize, restore and validation live in `js/systems/exploration.js` and are
wired through `js/core/save-runtime.js` and `js/core/save-validation.js`.
Malformed, oversized or unsupported ledgers are rejected before restore; valid
ledgers are capped and sanitised on load. Older saves without the field open
with an empty ledger that recounts on the next pass.

## Tests

- `tests/world/world-content.test.js`: catalogue counts and fields, all 29
  landscapes across climates, deterministic coherent selection, legacy and
  water exclusion, deterministic dry-site region content, site families,
  route hints and region key alignment.
- `tests/systems/exploration.test.js`: frontier sync, progress, all six fog
  tiers, unload-safe restore, malformed save rejection, staff, expedition
  costs/timing/reveals, once-only site payouts and unlocks, snapshot shape,
  bounded sync budget and annual rewards.
