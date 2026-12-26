# Playable Frontier (3.131.0) — Living Frontier Prompt 6 + Prompt 7

The infinite chunk world is a playable world, not only a rendered landscape.
The existing city, road, resource, ecology, simulation, inhabitant, diplomacy
and world-map systems now operate on generated land outside the founding
rectangle, and discovered frontier land materialises into real, visitable
places. No second engine or parallel political state was added.

## What is integrated

- **Buildings and settlements** (`js/systems/construction.js`,
  `js/systems/settlement-owners.js`): placement already accepted explored
  frontier tiles; the villager collision grid now indexes far buildings in a
  sparse signed-coordinate set instead of clamping them to the legacy dense
  array (`frontierBlockedBuildingTiles` in `js/simulation/villagers.js`).
  Construction sites keep their normal persistence and delivery pipeline, and
  a completed keep or town hall outside the old map registers a real
  settlement seat with the same founding grant and save round-trip. Placement
  checks the nearest stocked warehouse first, so a frontier site tries the
  local court store before the distant legacy capital. Outside the start
  region a site never creates a free settler: `assignBuilder` only uses real
  villagers already within reach, and without one the site waits at WAITING
  FOR BUILDERS. Frontier materialisation brings recorded regional population
  into the world as persistent residents, so a populated chunk provides the
  builders for its sites and an empty chunk provides none until real settlers
  arrive; a population-0 frontier chunk can hire a visibly paid Crown Zug
  (25 gold, 10 food) from the World Map to bring one persistent settler to a
  waiting site in that province. A planned
  cross-chunk road is laid through the real road builder, keeps its tiles and
  bridges in the road ledger and is restored after reload.
- **Roads and transport** (`js/systems/road-network.js`,
  `js/systems/roads.js`, `js/simulation/chunk-navigation.js`): roads can be
  planned and built over global chunk routes. The builder emits connected
  eight-neighbour tiles, raises persisted bridges over rivers and lake shores,
  records mountain passes and forest paths, refuses open sea and unexplored
  land, and reports components, cross-chunk edges and far tiles. Bridges are an
  explicit `structure: "bridge"` tag that survives `serializeRoads` /
  `restoreRoads`. Road travel cost and speed already used sparse far-tile
  storage.
- **Resources and economy** (`js/systems/regional-simulation.js`): every chunk
  has a deterministic profile derived from five ground samples. It separates
  timber, stone, ore, coal, precious metal, rare minerals, fish, game,
  agriculture and water, plus soil, fertility and one regional specialty.
  Profiles depend only on world seed, world options and coordinate, so reload
  never rerolls them.
- **Ecology** (`js/systems/regional-simulation.js`): the annual abstract pass
  grows or thins forest toward local capacity, regenerates deposits and soil,
  tracks water and fertility, moves wildlife between chunks, and records
  deterministic drought, flood, fire and disease hazards in the same event
  ledger. Live loaded chunks stay with the existing per-tile ecology and their
  summaries catch up when queried or re-entered.
- **Abstract unloaded-chunk simulation**: one bounded annual pass processes at
  most `REGIONAL_ANNUAL_BUDGET = 24` chunks in round-robin order. It stores only
  sparse changed chunks (cap 4096), not base terrain, and performs simplified
  production, population, prosperity, trade movement, migration and hazard
  rolls. It is idempotent per year, skips loaded chunks, and replays identically
  after save/restore. `materializeRegionalChunk` catches a chunk up to the
  current year deterministically.
- **Inhabitants and animals** (`js/simulation/villagers.js`,
  `js/simulation/chunk-navigation.js`): `findChunkRoute` is a signed-coordinate
  coarse A* that works over loaded and unloaded chunks, discounts built roads,
  allows bridge crossings, charges for mountain passes and forest paths and
  accepts a live walkability callback. Villager `findPath` falls back to it
  whenever the legacy dense grid or capped local window cannot serve a
  cross-chunk destination; long routes over frontier ground beyond local
  walking range go straight to the chunk router instead of running two dense
  per-tile searches that would sample thousands of procedural terrain tiles.
  The chunk router memoises its pure terrain samples inside each search, so
  repeated coarse cell centres cost one sample instead of many. The fallback
  honours frontier building blocks, hazards and built bridges. Units remain
  ordinary persisted entities, so they are not duplicated or lost at chunk
  borders.
- **Diplomacy and kingdoms** (`js/systems/frontier-polities.js`,
  `js/systems/world-map.js`, `js/presentation/world-map-panel.js`): discovered
  frontier regions (8 × 8 chunks) become provinces inside the existing
  `state.worldMap` record. They are owned by the crown, one of the four
  existing diplomatic realms or an independent frontier kingdom, with named
  cultures, rulers and power centres outside the old rectangle when the region
  overlaps it. Relations, treaties, trade volume, diplomatic missions,
  territorial control, border conflicts and ownership changes read and write
  the same diplomacy ledger, missions list, trade routes and world-map history
  as the heartland provinces. The World Map panel shows frontier crowns,
  provinces, control, specialized resources and power centres beside a compact
  living-land summary from the regional ledger. A realm holds at most 48
  frontier provinces (`FRONTIER_PROVINCE_LIMIT`): one per discovered 8 × 8
  chunk region (256 × 256 tiles). Region keys cover the full chunk coordinate
  guard (`MAX_FRONTIER_REGION`, 3,907 regions); the World Map card shows
  "n / 48 DISCOVERED" and a 49th court request returns `null`.

## Materialised frontier places (3.131.0)

`js/systems/frontier-materialization.js` turns caught-up regional chunks into
ordinary persisted game state when they are visible or when a court travel
button jumps to them:

- Deterministic ids (`fr-<cx>-<cy>-seat`, `...-house`, `...-store`,
  `...-works`, ...) make materialisation idempotent across reload, re-entry
  and a return after a year away. Nothing is duplicated or lost.
- A province's power-centre chunk hosts its court (`fr-<cx>-<cy>-seat`, the
  province's `materializedSeatId`) with houses, a store, and specialty works
  or a market; other populated dry chunks host smaller hamlets tied to their
  specialty. Roads connect the buildings on dry tiles and join the existing
  road ledger; villagers are ordinary entities and persist with the realm.
- Each materialised chunk brings `min(2, recorded population)` real
  residents into the world from its recorded regional population
  (`FRONTIER_RESIDENT_CAP = 2`). Residents are placed only on distinct free dry
  tiles: a chunk with one dry spot spawns one resident, never two on the same
  tile, and leaves `residentRoster: false` so the remainder arrives on a later
  materialisation. A roster is marked complete only when every required
  resident was actually spawned; a spawn blocked by the entity cap keeps
  `residentRoster: false`, consumes no resident index, is skipped by the visible
  queue while the cap is full and retries automatically once a mobile slot
  frees. Their deterministic ids (`fr-<cx>-<cy>-resident-<i>`),
  `materializedRole: "resident"`, `materializedChunk`,
  `civicOrigin: "frontier-resident"` (or `"paid-zug"` for a Crown Zug),
  person profiles and a home at a materialised house (or their own settled
  spot when the chunk has no house) persist with the realm. The materialised
  record keeps a `residentRoster` flag, live count and `residentNextIndex`,
  clamps `population` to at least the live residents, and backfills older saves
  once. Roster readiness counts the living residents in the chunk instead of
  the stored count, so a resident who dies during the same year leaves the
  roster incomplete and re-materialising that chunk immediately replaces the
  missing resident. A dead resident is never resurrected: the replacement uses
  the next deterministic index, and later population growth fills the roster
  the same way. A placed frontier site creates
  no unit at all. Remote residents outside the camera's neighbourhood keep
  their identities, homes, jobs and construction work but skip live movement,
  pathfinding and terrain sampling, so a long exploration pan does not spend
  the frame budget on dozens of off-screen walkers.
- The World Map shows a `CROWN ZUG · 1 SETTLER · 25 GOLD · 10 FOOD` button on
  every frontier province card. `sponsorFrontierZug` prefers a waiting player
  construction site in that province, otherwise the province court, charges
  gold and food only after a successful spawn, adds one persistent
  `civicOrigin: "paid-zug"` resident on a free dry tile, raises the recorded
  chunk population, records a `crown-zug` → chunk `settlers` row in the
  regional migration ledger and a `frontier-zug` entry in province and world
  history. This is the legitimate builder route for a population-0 frontier
  chunk; no site placement creates a unit.
- The regional record keeps an additive `materialized` marker (biome,
  specialty, site, forest, soil, fertility, water, resources, wildlife,
  hazards, population, prosperity, buildings, roads and live counts). Schema 19
  does not change; normalisation and validation bound and round-trip it.
- When a chunk leaves memory, `syncFrontierChunkToRegional` folds the live
  player buildings, roads, seats and people back into the regional ledger.
  `queueVisibleFrontierMaterialization` runs from the chunk-streamer frame hook
  and re-checks visible frontier chunks for the current year, so a chunk whose
  canvas is still cached still returns fresh after a year away. At most two
  chunks are processed per frame with a small time budget.

## Court travel, envoys and frontier trade

`world-frontier-travel`, `world-frontier-envoy`, `world-frontier-negotiate`,
`world-frontier-ratify` and `world-frontier-route` are visible buttons on each
non-crown frontier court card in the World Map panel:

- **Travel to court** jumps the real camera to the province's power centre and
  reveals the surrounding frontier, which materialises the court chunk.
- **Send envoy · 6G** records a persisted mission (`province.diplomaticMission`)
  with stage `sent`.
- After a year away, **Negotiate at court** advances the mission to
  `negotiated` or records a refusal/outcome, and **Seal … pact** or **Close
  refused envoy** ratifies it. A ratified trade pact sets `province.treaty` to
  `trade`, aligns the province with the crown's realm and records world
  history.
- **Open frontier route** opens a route through the existing `openTradeRoute`
  ledger and records the frontier treaty/trade history; independent frontier
  provinces also trade with their neighbours each year in
  `updateFrontierPolities`.
- Power-centre selection in `ensureFrontierProvinceForChunk` sorts outside-legacy
  candidates nearest to the region centre and stops at the first chunk whose
  centre sample is land and whose deterministic court site is dry
  (`sampleFrontier` h ≥ sea + 0.02, river ≤ 0.45, lake ≤ 0.3). If a region is
  mostly water, it scans further; if no centre sample qualifies, a full
  five-point profile fallback finds a narrow coastal court.

## Low-end frontier crossing budget

Crossing into forest or coastal frontier regions at 4× CPU throttle must stay
inside the 55 ms action-window p95 budget and 50 long-task budget:

- Court selection rejects open-water chunks with one centre `sampleFrontier`
  probe before running the full five-point profile and site search (the first
  materialisation dropped from 55.6 ms to 25.1 ms at 4× CPU in the local
  benchmark).
- `getFrontierResourceNodeAt` samples the clicked tile with bounded per-tile
  and per-domain caches instead of baking a whole frontier chunk synchronously,
  and `chunkTileEcology` gives per-tile ecology reads without a full chunk
  domain bake.
- `tabletop-finish.js` only allows the 1024 px tabletop plate over the legacy
  rectangle (`legacyPlateView`), so crossing the border no longer builds a
  wasted plate.
- Frontier building placement sorts candidate stores by distance before
  asking for a delivery route. In local low-end captures the first frontier
  house click dropped from a 2.8 s extra long task (checking the legacy
  capital across the map) to under 1 s at 4× CPU, and a border tent click from
  7.8 s to about 0.2 s in a quiet run; every action window stayed inside the
  55 ms p95 / 50 long-task budget.
- Route-planning mode keeps map drag and pan input alive: holding a drag on
  the map pans the camera instead of painting a road, while a short click
  still paints a tile or starts a long route (`roadModePaintsOnDrag` /
  `mapInputBlockedFor`). This lets a player pan to a distant frontier
  destination while the route tool is armed.
- `tests/browser/frontier-prompt6-loop.mjs` runs the complete Prompt 6 loop
  at the same profile: it founds/visits a frontier court, places a house and a
  frontier tent whose footprint spans the `x=32` chunk border, plans a
  connected cross-chunk road, surveys/fells/gathers a frontier tree and
  regional resources, exports and reimports the save, pans far enough to evict
  the court chunk, lets a full year pass through the visible 4× speed control,
  returns to the court, and verifies both player buildings finished while the
  chunk was unloaded, the regional ledger applied the new year with surviving
  residents/wildlife, the reloaded road network and gathering ledger are
  intact, and the envoy mission, treaty and frontier trade route complete.
- `tests/browser/frontier-player-proof.mjs` runs the real player flow at
  600×900 CSS px, DPR 2, 4× CPU throttle, software canvas and the shipped
  low-end presentation preset (70% render scale, performance mode and the
  weak-device symbolic forest map view): visible keyboard approach and border
  crossing, real World Map travel and envoy click, house
  and dirt road placement through the build UI, Settings save export, reload
  and save import, panning the court chunk into the durable cache with live
  counts folded, advancing a year through the visible 4× speed control,
  travelling back to the court via the visible button, negotiating, ratifying
  and opening a frontier trade route. The full realm import is a loading-gate
  operation and is timed separately as `importLoad`; only gameplay action
  windows are compared with the budget.

## Save data

Schema 19 adds `regional` to the save snapshot. Migration 18 sets it to `null`
for older saves, and the next annual boundary catches discovered chunks up.
`serializeRegionalState`, `normalizeRegionalSnapshot`,
`restoreRegionalState` and `validateRegionalSnapshot` clamp, deduplicate and
bound every field, including the optional `materialized` marker. The chunk
envelope mirrors regional resource, wildlife and event rows into its existing
`resources`, `animals` and `events` domains and bridge tags into `roads`, so
the IndexedDB chunk store sees frontier changes without a new store.

## Bounds and tests

`game/tests/world/regional-simulation.test.js` (8 tests) covers deterministic
profiles, bounded/idempotent annual slices, loaded-chunk exclusion, ecology,
hazards, wildlife conservation, migration, round-trip, validation, reset and
envelope rows. `game/tests/world/living-frontier.test.js` (12 tests) covers
signed-coordinate routing and caching, terrain classes, bridge persistence and
sea refusal, multi-chunk road building/restore, real river bridges, villager
cross-chunk paths and far building blocks, frontier building placement and far
settlement seats, nearest-store route preflight, direct chunk routing for long
frontier paths, frontier resource nodes, and frontier polity discovery,
missions, trade, conflicts, world-map snapshots and validation. `game/tests/world/frontier-materialization.test.js`
(20 tests) covers deterministic materialisation, idempotent reload/re-entry,
unload folding of player works, year re-application on return, court selection
with dry sites, deterministic trade/treaty flow, snapshot round-trip and the
resident roster: recorded population becomes persistent residents without
duplicates or loss across save/unload, an empty chunk or placed site creates
no free settler, a single free dry tile spawns only one resident and keeps the
roster open for the next arrival, a cap-blocked spawn is retried and consumes
no resident index, a stale completed flag from an older save with missing
residents is repaired, a population-0 chunk gains one paid Crown Zug resident
with migration and history and finishes a real site, a cap-blocked Crown Zug
leaves the chunk and treasury untouched, a dead resident is never resurrected
and is replaced with a fresh deterministic index, a resident killed during the
same year is replaced on re-materialisation without sharing a tile, and older
materialised saves backfill residents once. A roster with no free dry spot backs off briefly
before the visible scan retries it again.
`game/tests/browser/frontier-player-proof.mjs`,
`game/tests/browser/frontier-prompt6-loop.mjs` and
`game/tests/browser/frontier-zug-proof.mjs` record the low-end mobile player
proofs for both hosts under `artifacts/frontier-player-proof/`. The Crown Zug
proof founds a custom inland high-water realm, pans to a natural population-0
chunk, places a tent through the build UI with no resident created, pauses at
SITE PREPARATION, pays the visible 25 gold and 10 food button, and records the
site finishing with the paid resident as its builder.
