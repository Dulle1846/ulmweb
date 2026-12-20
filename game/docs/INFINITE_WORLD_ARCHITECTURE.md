# Infinite World 2.1 — Inventory, Target Architecture and Implementation Plan

**Status:** Prompt 1 (this document) is complete and revalidated at runtime
commit `0eff671` on 2026-12-10. Phase 0 is this file. Phase 1, the Phase 2
frontier art/verification pass and Phase 8.0 **Classic Tabletop Atlas** are
shipped in 3.117.0. Phase 3 (chunk bake/camera guard) and Phase 4 (durable
chunk exploration, schema 17 and the 53-bit frontier hash) are implemented on
`ulmweb-branch` on 2026-12-10; `/version.json` on both hosts is the runtime
authority. Phases 5–7 and Phase 9 **Painted World** remain the plan. The
2026-12-10 revalidation is §13; the new art track is §4.10–§4.17. Prompt 2's
coordinate kernel is shipped: `js/world/coordinates.js` is the single owner for
tile/chunk math, IDs and negative-safe transforms. Prompt 3 adds the versioned
procedural geography in `js/world/geography.js` and the 32-tile chunk record in
`js/world/chunk-generation.js`; old realms keep generator version 1. Deep
simulation integration beyond roads remains in Phases 5–7.
**Base:** started from `bbcc802`; revalidated against `ulmweb-branch` at
`0eff671`, game version 3.117.0.
**Authority:** Binding basis for Prompt 2 and every later implementation phase.

### Summary

- **Goal:** the finite 176 × 176 raster world becomes a deterministic, chunked
  world without a map edge. The existing simulation remains; there is no second
  world engine.
- **Current state:** the camera and the ground have no visible edge, and
  exploration outside the realm persists as chunk bitsets in schema 17
  (±1,000,000-tile safe guard). The core simulation — resources, forest,
  politics, expeditions and the save payload beyond the compact frontier state
  — still works on the founding rectangle. Buildings and roads are mixed:
  placeable and saveable outside, but not yet fully integrated into the
  simulation.
- **Target architecture:** a coordinate-based sampler, a persistent chunk store,
  a shared hydrology and biome kernel, a chunk pathfinder and schema 17. Old
  saves remain an exact island.
- **Visual track:** “Painted World 2.1” — a distinct procedural hand-cartography
  aesthetic in the spirit of the 2minutetabletop maps: 2.5D edges, hard light,
  saturated materials, tree canopies, separate labels. The shipped Classic
  Atlas remains a style option.
- **Next step:** the remaining Phase 5–7 simulation integrations and the
  Painted World visual slices. The Prompt 2 coordinate kernel, chunk bake,
  camera guard and the Prompt 3 macro geography are shipped.

## 0. Result

### 0.1 Coordinate contract (shipped)

- A durable position is a signed integer tile `(x, y)`. The founded realm is a
  start region inside that space; it is not the origin or the border.
- `CHUNK_SIZE = 32`. A chunk is `floor(tile / 32)`, so negative tiles never
  cross to the wrong side: `-1 -> chunk -1, local 31`; `-32 -> chunk -1, local 0`;
  `-33 -> chunk -2, local 31`.
- Tile IDs are canonical `x:y`; chunk IDs are canonical `cx,cy`. Leading zeros,
  `-0`, fractions and whitespace are rejected, so one tile has one ID.
- `±1,000,000` tiles is a numeric safe range, not a visible wall. Chunk IDs are
  bounded by `±31,250`; camera clamping uses the same range. The last positive
  chunk has 31 bits outside the guard; the writer clears them, the validator
  names crafted ones and the loader masks them. The save also carries
  `frontier.generatorVersion` so a future generator change cannot silently
  rewrite an old world's open field.
- Screen coordinates are temporary. The screen-to-world conversion subtracts
  the camera; the durable tile is stored separately and never changes when the
  camera moves. Canvas drawing receives camera-local offsets, which is the
  origin-rebasing step that keeps 1,000,000-tile views precise.
- Roads outside the founded rectangle use a sparse coordinate Map for speed and
  travel cost. They no longer need a world-sized dense array.
- Old saves keep their seed, terrain version, camera, buildings, resources,
  residents, roads and explored chunks. Schema 16 exploration still migrates to
  the schema 17 chunk bitsets.

### 0.2 Procedural geography (Prompt 3, shipped)

- `js/world/geography.js` is the pure macro field. It reads the world seed,
  global options and world position, and returns height, moisture, temperature,
  river, lake, relief, rock, soil, fertility, erosion, sediment and minerals.
  It has no mutable noise table and no shared random stream.
- Domain warping and multi-scale noise form continents, ocean basins, islands,
  plateaus, basins and long mountain belts. River courses are level sets of a
  warped field, so tributaries and valleys cross chunk borders continuously.
- Climate follows a low-frequency latitude field, altitude and a rain shadow
  behind mountain belts. The same height, moisture and temperature classifier
  keeps the shipped biome identities (`water` through `meadow`).
- Rare regions use a deterministic 320-tile cell grid at an 18% candidate rate.
  Each candidate has a type, a jittered centre and a 42–112-tile radius. The
  nine kinds include ancient forest, fertile valley, volcanic isles, great
  falls, lake district, crystal cavern, badlands, sea pillars and a great
  wonder. Their influence is a smooth part of the same field, not a separate
  square patch. Each kind also shapes its own relief and carries a muted map
  face: the wonder is an uneven high massif, the volcanic isles are a cone
  cluster, the falls cut a gorge and every face fades with the same continuous
  strength, so a rare region never has a patch border.
- `js/world/chunk-generation.js` builds one 32 × 32 record on demand: height,
  moisture, temperature, fertility, river, lake, erosion, sediment, vegetation,
  habitat and biome arrays plus rock, soil, minerals, resources, wildlife
  habitats, rare features, common natural features (waterfall, cave, spring,
  glacier/snowfield, salt flat, hot spring) and up to three settlement sites.
  Decoration motifs and a possible natural event come from their own named
  streams, never from the resource or terrain stream. The 32-tile size matches
  the 1,024-bit exploration bitset and the existing near/far bake; a larger
  chunk would raise the bake long task and a smaller one would add cache and
  save overhead.
- `js/world/frontier.js` keeps generator version 1 byte-for-byte and assigns
  version 2 to new worlds. A save carries its own version. Loading an old realm
  therefore keeps its old land, while a new realm receives the macro geography.
- `js/world/chunk-store.js` bakes with a one-sample apron on all four sides.
  Hillshade, biome tint and the first/last pixel now use global samples, so a
  chunk edge has no private light or colour rule. The far landscape tier uses
  one field sample per tile (about 8 ms native, 12–15 ms under 4× CPU in the
  cloud preview); the near tier keeps two samples for district and interior
  detail. Rare map faces
  are painted above the authored canopy and below the fog, then the fog is
  re-asserted, so a wonder is legible without revealing undiscovered ground.
- Mountain belts keep a global gully/crag texture and a smooth tanh ceiling, so
  a high massif has shoulders and separate peaks instead of one flat plateau at
  the numeric clamp. The far tier now shades its one-tile slope and draws
  height contours from the apron; a massif stays legible without a second
  sample. The alpine tree line thins the stand between 0.74 and 0.84 instead of
  ending the forest on one contour.
- The Tabletop Atlas plate is a cached image of the legacy height map. It is
  composited only while the whole viewport is inside the founded rectangle;
  frontier ground keeps the CSS paper tint and live object kit. Stretching the
  plate over the frontier previously painted a false parchment contour blob
  over real mountains.

The world today is a **finite raster** inside that contract: one seed produces exactly one rectangle of
height, moisture and temperature, then hydrology, resources, forest, rare biomes and
fog are laid over that one raster. The limit is not one constant. It lives in four
assumptions spread across the code:

1. **Normalized shape:** `sampleHeight()` divides `wx / W` and `wy / H`, so every
   point is defined relative to the finite map.
2. **Full-surface arrays:** terrain, hydrology, resources and fog are `W × H` arrays
   in memory.
3. **Full-surface bake:** `prerenderTerrain()` bakes one canvas for the whole world;
   `drawBakedGround()` only crops the visible part of it.
4. **Hard edges:** camera, placement, pathfinding, minimap and save validation clamp
   to `worldW` and `worldH`.

The target architecture replaces those four assumptions without building a second
world engine:

- **One** deterministic sampler returns terrain, climate and water per coordinate.
- **Chunks** are only a memory and bake cache, never the source of truth.
- **Durable changes** stay with their current owners and are stored per coordinate,
  not per world array.
- **Old saves** remain an exact bounded island and open the infinite world at their
  edge through a 32-tile transition ring.

The existing simulation stays intact. There is no second terrain, no second
hydrology and no second game state.

---

## 1. Inventory

### 1.1 Real data flow of one world

From founding to frame, the chain is:

| Step | Function | Result |
|---|---|---|
| 1 | `resolveWorldDimensions()` in `js/world/terrain-model.js` | fixed `w/h` from `WORLD_SIZES` (128–576) |
| 2 | `generateWorldData()` | `heights`, `moistures`, `temperatures` as `Float32Array` in `W × H × resolution` |
| 3 | `carveWaterFeatures()` | rivers and lakes cut into the same height array |
| 4 | `initWorld()` in `js/world/world.js` | arrays in `state`, then hydrology, biomes, resources, forest, rare biomes, atlas |
| 5 | `prerenderTerrain()` | one canvas `terrainPixW × terrainPixH` with colour, hillshade, grain and biomes |
| 6 | `drawTerrain()` / `drawBakedGround()` | visible crop of that canvas plus detail layer and fog |
| 7 | `drawWorld()` in `js/presentation/rendering/renderer.js` | roads, fields, map layers, entities, buildings, effects |
| 8 | `serializeSaveSnapshot()` | DTOs; terrain is **not** saved, it is rebuilt from the seed |
| 9 | `migrateSaveSnapshot()` → `validateSaveSnapshot()` → `restoreSaveSnapshot()` | schema 17, checks, `initWorld()`, then overlays |

The world is already **seed-deterministic**. That is the decisive advantage: an
endless space needs no stored map, only a function `(seed, x, y) → terrain` and a
cache for what the player currently sees.

### 1.2 Data owners today

| Owner | Data | Lifetime |
|---|---|---|
| `js/world/terrain-model.js` | height, moisture, temperature, rivers, palettes | rebuilt on every load |
| `js/core/state.js` | one global `state` holds `worldW`, `worldH`, `heightMap`, `moistureMap`, `temperatureMap`, `terrainCanvas`, `explored`, `hydrology` | runtime, one owner for all |
| `js/world/world.js` | fills those fields in `initWorld()` and bakes `terrainCanvas` | runtime, terrain rebuilt |
| `js/world/water.js` | one hydrology grid per world | derived, never saved |
| `js/world/frontier.js` | deterministic field, 32-tile blend, explored chunk bitsets | runtime; explored is saved |
| `js/world/chunk-store.js` | ephemeral chunk cache, bakes, fog, LRU | evicted, never saved |
| `js/world/biome-generation.js` | biome classification and fallback | derived |
| `js/systems/resource-geography.js` | `forestStock`, `stoneStock`, `fertility`, `waterAccess` and more as `W × H` | baseline generated, changes saved |
| `js/systems/geology.js` | soil, strata, deposits, works | baseline plus ledger |
| `js/world/forest-ecology.js` | stand per tile, fully derived | deterministic |
| `js/systems/forest-succession.js`, `js/systems/tree-vegetation.js` | stock, age, interventions | ledger |
| `js/systems/roads.js` | `state.roads.tiles` as an `"x:y"` map | saved |
| `js/world/entities.js` | buildings and units with `x, y` | saved |
| `js/systems/world-map.js` + `js/world/world-regions.js` | four diplomatic regions, ten provinces, caravans | saved, **schematic**, not tile-based |
| `js/core/save-migrations.js` | schema migrations and normalization | persistence contract |
| `js/core/save-validation.js` | schema 17, caps and shape checks | persistence contract |

Important: `js/systems/world-map.js` is **not** a terrain map. It is the political
overview with fixed anchors (`0…1`). It needs no chunks, only a new mapping from
province to world region.

### 1.3 Already coordinate-native

These systems keep working without a rebuild because they compute per tile or per
entity:

- Buildings, units, jobs, routines and ownership (`js/world/entities.js`,
  `js/simulation/villagers.js`).
- Roads as a coordinate map with a 5,000 tile cap.
- Forest stand per tile (`forestStandAt(seed, x, y)`), species, age and harvest.
- Geology, soil, water works, tree vegetation and hazard scars as ledgers.
- Expeditions: eight sites, coordinates and durable state.
- Map layers, selection, build mode, UI and panels, as long as coordinates are valid.

These systems are the foundation. They are not replaced.

### 1.4 The real limits: legacy path, shipped guard and targets

The first table is the **legacy array path**. It still serves the 176 × 176
founded realm and old saves; it is not a description of the endless path. The
second table lists the shipped endless guard. The third table names the branches
that bypass the legacy limit outside the start region.

| Location | Assumption | Effect today (legacy path) |
|---|---|---|
| `js/core/config.js` `WORLD_W`, `WORLD_H` | 160 as fallback | any code that does not read `state.worldW` uses 160 |
| `js/world/terrain-model.js` `WORLD_SIZES` | seven fixed sizes, largest 576 | the map is a selection, not a space |
| `sampleHeight(wx, wy, W, H)` | `nx = wx / W`, `ny = wy / H`, then a shape mask | outside the map is clamped; the same coast repeats |
| `sampleTemperature(wx, wy, W, H, h, sea)` | `latitude = 1 - abs(wy / H - 0.5) * 2` | an endless plane would get one equator and poles at the old rectangle edges |
| `terrainResolutionFor(w, h)` | resolution depends on **world size** | a chunk cannot be baked independently |
| `generateWorldData()` | allocates `pixW × pixH` and fills all of it | memory and start time grow with area |
| `getWorldData()` | one `cachedWorldKey` / `cachedWorldData` for the whole world | two regions cannot be cached at once |
| `state.rivers` | absolute pixel indices in `pixW × pixH` | river data needs the whole map |
| `carveWaterFeatures()` | global candidate search, D8 over the full grid | rivers are not reproducible without the whole map |
| `js/world/world.js` `initWorld()` | builds all derived world systems at once | every load costs the full world |
| `js/world/world.js` `getHeightAt()` | returns 0 outside the array | “outside” is deep sea, not a new coast |
| `js/world/world.js` `revealArea()` | clamps to `0…W/H` | exploration ends at the edge |
| `js/presentation/camera.js` `clampCamera()` | camera clamps to world pixels | the edge is an invisible wall |
| `js/presentation/camera.js` `centerCamera()`, `resize()` | centre is `worldW / 2` | assumes a finite centre |
| `js/presentation/rendering/terrain.js` `drawBakedGround()` | source is **one** `state.terrainCanvas` | no full-world bake, no image |
| `js/presentation/rendering/terrain.js` `getFogCanvas()` | canvas in `W × H` | fog is one world image |
| `js/presentation/rendering/terrain.js` `visibleTileBounds()` | `endX/endY` clamp to world size | detail layer ends at the edge |
| `js/presentation/rendering/terrain.js` `prepareForestOcclusionField()` | field over the whole world | sight line is world-sized |
| `js/presentation/rendering/terrain.js` `seasonalTintOverlay()` | full canvas in `terrainPixW × terrainPixH` | seasonal tint needs the whole world |
| `js/presentation/rendering/minimap.js` | loop over every tile | minimap cost grows with area |
| `js/systems/resource-geography.js` | `Uint16Array(W × H)` and `length === cells` | resources need the whole world |
| `js/world/water.js` | hydrology grid `width × height` | water needs the whole world |
| `js/core/save-runtime.js` | `explored.length === worldW` | old saves are rectangular |
| `js/core/save-validation.js` | `savedCellCount` from `resolveWorldDimensions()` | any other shape is rejected |
| `js/presentation/build-mode.js` `validPlacement()` | “Outside the realm” at `0…W/H` | building ends at the edge |
| `js/presentation/input.js` | pointer outside `0…W/H` is dropped | no click beyond the edge |
| `js/presentation/rendering/renderer.js` | road and field loops clamp to `worldWidth()-1` | the edge is everywhere |
| `js/simulation/villagers.js` `getReachableTiles()` | flood fill over the whole walkable field | pathfinding is O(world) |
| `js/presentation/rendering/biome-identity-render.js` | `x >= worldW` is dropped | biome display ends at the edge |
| `js/core/save-validation.js` roads, `js/systems/forest-succession.js`, `js/systems/forest-gathering.js` | key pattern `^\d+:\d+$` in the old tree; roads now accept `^-?\d+:-?\d+$` | roads save negative tiles, but `getRoadAt()`, speed/travel and the dense `worldW × worldH` grid still reject them; forest succession and gathering still reject negative keys; frontier ledgers west and north can be lost |
| `js/world/world-regions.js` | ten provinces with `0…1` anchors | politics is bound to one map |
| `js/systems/goblin-tide.js` | A* allocates `Int32Array(total)` over all terrain pixels | every wave costs the whole world |
| `js/world/terrain-model.js` `initNoise`, `js/core/state.js` `randomStreams` | one global permutation and RNG stream | generation depends on visit order; the frontier core is stateless. Target: no global stream in endless generation. |
| `docs/TECHNICAL_FOUNDATION.md` | states 160×160 and 3 samples | document is stale against the code |
| terrain and fog consumers | 25 files read `state.heightMap` / `moistureMap` / `temperatureMap`, 15 read `state.explored` | changing `js/world/world.js` alone does not reach the simulation (Appendix A) |

### 1.4.1 Shipped endless guard (3.117.0)

| Location | Value | Effect today | Status |
|---|---|---|---|
| `js/world/frontier.js` `FRONTIER_LIMIT` | **1,000,000 tiles** | safe-integer guard only; camera, roads, build placement and pointer input accept every tile inside it | Phase 3 raised it from 4,096 |
| `js/world/frontier.js` legacy explored rows | **60,000 tiles** | only a schema-16 migration input; new saves store 1,024-bit chunk bitsets and never prune | Phase 4 removed the live cap |
| `js/world/chunk-store.js` `FRONTIER_NEAR_LIMIT`, `FRONTIER_FAR_LIMIT`, `FRONTIER_TOTAL_LIMIT` | **48 / 180 / 210** | far chunks evict in LRU order; visible chunks are pinned | shipped; 25 / 120 is the post-worker target |
| `js/world/chunk-store.js` tier samples | **2 / 2** | both tiers bake at 2 samples/tile to avoid a resolution switch | shipped; 4 near / 1 far is the post-worker target |
| `js/presentation/camera.js` `ENDLESS_ZOOM_MIN` | **0.18** | the far tier is the floor; 0.10 is not reachable | shipped; 0.10 needs the worker |

### 1.4.2 Branches that bypass the legacy limits

| Legacy limit | Endless branch | Shipped behavior |
|---|---|---|
| `clampCamera()` clamps to world pixels | `js/presentation/camera.js:103-114` | ±1,000,000-tile safe guard; no legacy rectangle |
| Pointer, build and roads reject outside `0…W/H` | `js/presentation/input.js:396`, `js/presentation/build-mode.js:94`, `js/systems/roads.js:182` | negative coordinates accepted within ±1,000,000 |
| `getHeightAt()` returns 0 outside the array | `js/world/world.js:342` | frontier sample outside the arrays |
| `revealArea()` clamps to `0…W/H` | `js/world/world.js:436` | frontier chunk bitsets outside |
| One full-world ground bake | `js/world/chunk-store.js`, `js/presentation/rendering/terrain.js` | per-chunk 64 × 64 bakes, 32 × 32 fog, endless bounds |
| Minimap loops every tile | `js/presentation/rendering/minimap.js:188` | camera-following local window and shared palette |
| Renderer loops clamp to `worldWidth()` | `js/presentation/rendering/renderer.js` | frontier branches; legacy loops stay for the founded realm |

### 1.4.3 Shipped-path findings at `0eff671` (2026-12-10)

These are new facts from the revalidation. They are current limits, not target
architecture. Each row names the phase that closes it.

| Area | Current fact | Effect | Closed by |
|---|---|---|---|
| Roads | `placeRoad()`, `removeRoad()` and the save validator accept negative keys inside ±4,096; `getRoadAt()`, `getRoadSpeedMultiplier()`, `getRoadTravelCost()` and `ensureRoadGrids()` are still `0…W/H` and a `W × H` dense array | A frontier road can be built and saved but has no travel effect, and the dense grid cannot index a negative tile | 4 / 6 |
| Settlement seats | `SETTLEMENT_SEAT_LIMIT = 24`; normalized/saved seat `x/y` use `Math.max(0, …)` | A legitimate negative seat is moved to the origin; a large realm stops at 24 seats | 6 |
| Households | `validatePopulationState()` rejects `x < 0` or `y < 0` | Negative frontier homes are rejected on load | 6 / 7 |
| Logistics | 10 carriers and 72 jobs; construction delivery calls `findPath(..., 2400)` | One large realm starves new settlements; a far building site can fail the delivery gate | 6 |
| War front | `military.js` clamps raid spawns to `WORLD_WIDTH/WORLD_HEIGHT` (160) | A raid on a 176–576 start region spawns inside a 160 square, not around the keep | 6 |
| Expeditions | Exactly 8 sites sampled inside `worldWidth()/worldHeight()`; a site outside is regenerated | No expedition discovers the frontier; sites cannot be placed in new regions | 7 |
| Politics | `WORLD_REGION_LIMIT = 10`; `world-map.js` rejects more than the catalog | A realm larger than the ten named provinces cannot record a new frontier province | 7 |
| Fauna | 240 herds / 480 insects over the legacy rectangle | No frontier herds, and the cap is a world-level population brake | 5 / 6 |
| Biome regions | 6 × 6 = 36 atlas regions; coordinates are clamped into them | The frontier has no regional ecology; the atlas is a legacy map | 5 |
| Hazards | permanent hazard coordinates are chosen modulo `state.worldW/H`; one global chronicle | A frontier fire/flood cannot be recorded; hazards are spatially limited to the core | 5 / 7 |
| Cards | `cards.js` rejects a footprint that crosses `worldWidth()/worldHeight()` | A card cannot be placed on explored frontier ground | 3 / 7 |
| Goblin tide | `worldSize()` and an A* over `w × h`; start and targets clamp to the rectangle | The tide cannot cross the frontier without a full-legacy-grid search | 6 |
| Chunk store | near 2 / far 1 sample per tile; 48 near / 180 far / 210 total; no simulation payload; 4,096 view clamp | The visual frontier is bounded and carries no persistent world data | 3 / 7 |
| Exploration | dense `state.explored` plus a 60,000-entry `Map`; restore silently skips rows beyond the cap | Long travel re-fogs old ground; a chunked save would lose exploration | 4 / 7 |
| Preview | forge label is already “ENDLESS START REGION · SEEDED CORE”; `renderWorldPreview()` still paints the selected 128–576 rectangle; `resolveWorldDimensions()` still returns it | The label is honest, but the picture is still a finite plate | 3 / 9 (V1) |
| Noise | legacy `initNoise()` uses one module-global `PERM`; `frontierHash()` uses `x\|0` on lattice values | A second concurrent world or a worker can change the legacy field; the open hash loses fractional/high-word information | 1 / 3 |
| World map | 10 provinces, 4 realms, `0…1` anchors | The political layer is schematic and cannot address a coordinate outside the start region | 7 |

### 1.4.4 Randomness inventory (scan at `0eff671`)

The order asks for every global random dependency. The production scan finds
**eight `Math.random()` calls in six files**, all at seed/profile/audio boundaries,
plus the seeded-stream code:

| Source | Files | Role | Endless owner |
|---|---|---|---|
| Seed creation | `js/app/main.js`, `js/world/world.js`, `js/app/start-randomizer.js`, `js/presentation/grove/grove-generator.js` | one-time world, start or grove seed | seed authority; never the chunk path |
| Profile identity | `js/core/persistence.js` | local profile id | settings, not world |
| Audio ambience | `js/core/forest-ambience.js` | cue timing and variation | presentation only; excluded from determinism |
| Seeded streams | `js/core/random.js`, `js/core/state.js`, `js/systems/micro-events.js`, `js/systems/population-register.js`, `js/systems/expeditions.js`; carried by `save-migrations.js` / `save-runtime.js` | events, expeditions and population draws | namespaced stream; stored with its owner or re-derived; no shared advance |
| Legacy noise | `js/world/terrain-model.js` `initNoise` | one module-global permutation | version 4 only; byte-exact |
| Open field hash | `js/world/frontier.js` `frontierHash` | lattice hash, currently `x\|0` | new versioned hash; hash both 32-bit words; no shared state |

The target is **no shared advancing stream**, not “no randomness”. Each owner gets
a namespaced stream from `(seed, domain, coordinate or event key)`; it is stored
with the owner or re-derived. Two load orders of the same seed must produce the same
events.

Phase 3 adds `tests/world/random-ownership.test.js`: it fails on `Math.random()` in
the sampler/chunk path and compares two load orders of the same seed. The eight boundary calls above stay; a new call in the sampler, chunk, resource,
forest, biome, hydrology, road, settlement, expedition or save path does not.

### 1.5 Present, missing, rebuild

| Area | Present | Missing | Needed |
|---|---|---|---|
| Terrain | shipped frontier field and legacy v4 sampler; 14 climates, palettes, hillshade | one facade for every consumer; a versioned open sampler | **extend** `frontier.js` into the sampler; keep v4 byte-exact |
| Rivers | D8, lakes, banks, hydrology, 26 water classes; analytic frontier river | cross-chunk, order-independent source | **new** coarse catchment network plus local carve |
| Chunks | shipped 32-tile ground cache (48/180/210, near 2 / far 1 sample), no simulation payload | simulation chunk owner, persistence, worker, 4/1 tiers | **extend** `chunk-store.js`; new `world-extent.js` |
| Rendering | shipped chunk ground, detail layer, LOD, near 2 / far 1 bakes | seam guarantee, 4/1 tiers, full painted layer | **extend** `drawBakedGround`; no second renderer |
| Fog and minimap | shipped local minimap and durable chunk bitsets (schema 17) | chunk-owned simulation payload | **extend** the store; keep the draw |
| Resources | deterministic per-tile baseline; stateless frontier node | durable ledger at any coordinate | **extend** `resourceAt()` plus ledger |
| Hydrology | derived full grid; analytic frontier river only | query per tile and chunk | **rebuild** to chunk grid plus coarse network |
| Pathfinding | collision, local steps, existing hierarchy | chunk-wide hierarchy without a world flood | **extend** the existing path |
| Persistence | schema 17 frontier chunks, migrations, validation | world envelope, chunk deltas, offsets | **extend** the frontier envelope |
| Politics | ten provinces, four regions | mapping to endless regions | **extension** |
| Visual | strong canvas forest, biomes, water | one tabletop painting language | **overhaul** in phase 8 |

### 1.6 System preservation

The order requires every existing system to survive. This table is the acceptance
list per system. Each phase closes its rows.

| System | Owner | World assumption | Solution | Phase |
|---|---|---|---|---|
| Biomes and regional vegetation | `js/world/biome-generation.js`, `js/world/vegetation-density.js` | array index and `worldW` | chunk ids plus region (256) | 5 |
| Forests and forest ecology | `js/world/forest-ecology.js`, `js/world/regional-forests.js`, `js/world/forest-dynamics.js` | pure per tile | unchanged; `forestStandAt(seed, x, y)` stays the truth | 5 |
| Mountains, valleys and geology | `js/world/geology.js`, `js/systems/geology.js` | per tile plus ledger | unchanged; ledger keys stay | 5 |
| Rivers, lakes, coasts and hydrology | `js/world/water.js`, `js/world/coast-ecology.js` | global grid | coarse network, local carve, `hydroAt()` | 5 |
| Resources and raw materials | `js/systems/resource-geography.js` | `W × H` arrays | `resourceAt()` plus ledger | 5 |
| Agriculture and soil | `js/systems/fields.js`, `js/world/building-forms.js` | height and moisture arrays | chunk sampler | 5 |
| Buildings and building sites | `js/world/entities.js`, `js/presentation/build-mode.js` | `0…W/H` | range check against the play area | 3 |
| Roads and trade routes | `js/systems/roads.js`, `js/systems/world-map.js` | `"x:y"`; negative save/placement, positive lookup; `W × H` road grid; 5,000 cap | signed key everywhere, chunk-cell travel cost, per-region budget | 4 / 6 |
| Inhabitants and animals | `js/simulation/villagers.js`, `js/world/forest-fauna-ecology.js`, `js/systems/forest-fauna.js` | local movement, world flood fill; 240 herds / 480 insects; frontier has no herds | nav chunks; regional fauna budgets; no world flood | 6 |
| Households and logistics | `js/systems/population-register.js`, `js/systems/logistics.js`, `js/systems/construction.js` | non-negative household x/y; 10 carriers / 72 jobs; 2,400-tile delivery path | signed homes; per-settlement jobs; chunk route for delivery | 6 / 7 |
| War and raids | `js/systems/military.js`, `js/systems/feudal-campaigns.js` | constant 160 raid clamp; scalar two-theatre campaigns | keep the strategic layer; spawn and march on entity routes | 6 |
| Seasons and climate | `js/world/season.js`, `js/world/weather.js`, `js/systems/climate-drift.js` | no world size | unchanged; regional climate blend | 1 |
| Natural disasters | `js/systems/environmental-hazards.js`, `js/world/volcano-hazards.js`, `js/world/snow-hazards.js`, `js/systems/hazard-scars.js` | partly arrays, partly coordinates | coordinate ledger plus chunk sampler | 5 |
| Political provinces and kingdoms | `js/world/world-regions.js`, `js/systems/world-map.js` | 10 named provinces, 4 realms, `0…1` anchors | 10 named core plus procedural frontier provinces; active-region budget, not a map border | 7 |
| Expeditions and discoveries | `js/systems/expeditions.js`, `js/systems/biome-resource-state.js`, `js/systems/special-biome-state.js` | exactly 8 sites in the start rectangle; array exploration | site rings per region; 8 core sites migrate; new sites on discovery | 7 |
| Rare biomes and atlas | `js/systems/biome-resource-state.js`, `js/systems/special-biome-state.js` | one atlas per world | atlas per region | 5 |
| Map layers and UI | `js/presentation/rendering/renderer.js`, `js/presentation/rendering/ui.js` | `worldW` loops | visible chunks | 3 |
| Save and load | `js/core/save-runtime.js`, `js/core/save-validation.js`, `js/core/save-migrations.js` | schema 17 compact frontier bitsets; dense legacy `explored`; linear resource index; 8,192 frontier chunk cap | world envelope, chunk RLE, signed keys, resource envelope | 7 |

### 1.7 Founding flow

The first screen still sells a finite map. That must change with the world
architecture, or the game opens with a false promise:

| Location | Today | Target |
|---|---|---|
| `js/app/main.js` `renderPreview()` | already writes “ENDLESS START REGION · SEEDED CORE”, but `renderWorldPreview()` still paints the selected 128–576 rectangle; `resolveWorldDimensions()` still returns it | paints only a 176 × 176 start window plus a soft edge; the label stays |
| `js/app/start-randomizer.js` | random starts force `size: standard`; the forge data path still carries a size | picks start climate, regional style and start point; no world size |
| `js/world/terrain-model.js` `WORLD_SIZES` | seven sizes from 128 to 576; the UI no longer exposes a world-size choice | only the start-region size for the first map (standard 176) |
| `js/world/terrain-model.js` `WORLD_SHAPES`, `shapeField()` | five shapes normalized to `0…1` | five **regional styles** (continent, archipelago, coast, inland, valley) used as the start-region mask and as the neighbour-region rule |
| `js/world/terrain-model.js` `renderWorldPreview()` | draws the whole rectangle; no soft edge | takes `bounds` and draws only the start region plus a soft edge |

The player still sees a map they understand, but it is a view, not a promise of an
end. The regional style is the only choice; the start size is the standard 176.

### 1.8 Prompt 1 coverage

| Prompt 1 item | Where it is answered |
|---|---|
| `world.js`, `terrain-model.js`, `biome-generation.js`, `water.js`, `world-regions.js` | §1.1 data flow, §1.2 owners, §1.4 limits, §1.6 preservation |
| `systems/world-map.js` | §1.2 (schematic), §2.10 politics |
| `renderer.js`, `state.js`, `config.js` | §1.1, §1.2, §1.4, §2.5 |
| `save-runtime.js`, `save-migrations.js`, `save-validation.js` | §1.2, §2.11, §3.2–§3.3, Phase 7 |
| `WORLD_W`, `WORLD_H`, `WORLD_SIZES`, `resolveWorldDimensions()`, `sampleHeight()`, `getWorldData()`, `initWorld()` | §1.4 |
| Camera, placement, exploration, hydrology, saves and global RNG limits | §1.4, §1.4.4, §2.3, §2.6, §2.11 |
| Every existing system preserved | §1.6, §6.2 |
| Coordinate levels, chunk lifecycle, async/unload, persistence, deltas, cross-chunk systems, LOD, old saves | §2.1–§2.12, §3 |
| Files, modules, dependencies, data, migrations, tests, risks, acceptance | §5–§8 |
| Tabletop Atlas visual overhaul | §4, Phase 8.0 |
| Current shipped-path corrections at `0eff671` | §1.4.3, §13 |
| Painted World 2.1 visual track | §4.10–§4.17, Phase 9 |
| “No uncontrolled engine rewrite” | Phase 0, status line |

---

## 2. Target architecture

### 2.1 Coordinate contract

There are exactly four levels. Each file uses the right one; no file does its own
math.

| Level | Unit | Type | Definition |
|---|---|---|---|
| World point | tile, fractional | `number` | `x, y` free, for camera and entities |
| Tile | integer | `int` | `tx = floor(x)`, `ty = floor(y)` |
| Chunk | 32 × 32 tiles | `int` | `cx = floor(tx / 32)`, `lx = tx - cx * 32` |
| Region | 256 × 256 tiles | `int` | `rx = floor(tx / 256)` for climate, politics and discovery |

Binding rules:

- `js/world/coords.js` is the **only** place for `floor`, modulo, chunk keys and
  coordinate checks. A guard test forbids `Math.floor(tx / 32)` outside that file.
- Chunk keys are `"cx,cy"` with `-0` normalized.
- Valid play range: **±1,000,000 tiles** per axis is the target. This is not a map
  edge, only a floating-point guard. The UI never shows it as a border. The shipped
  Phase 3 guard is **1,000,000 tiles** (`FRONTIER_LIMIT`); it is a safe-integer
  stop, not the final range. The Phase 1–2 value was ±4,096 tiles. See §1.4.
- Negative coordinates are valid and use `Math.floor`, never `| 0`.
- The camera works relative to its own position so large coordinates keep precision.
- `worldBounds()` returns `null` in endless mode. Every caller must handle `null`;
  a test lists every caller.

### 2.2 Deterministic generation

The current global permutation state (`initNoise`) is unsuitable for chunks because
generation order can change the result. The endless core uses **stateless noise**:

```text
hash32(seed, salt, x, y)      -> uint32
unit(seed, salt, x, y)        -> [0,1)
valueNoise(seed, salt, x, y)  -> bilinear, smoothstep
fbm(seed, salt, x, y, oct)    -> 4 octaves
```

Properties enforced by tests:

1. **Order independent:** 1,000 random chunk load orders produce byte-equal arrays.
2. **Seam equal:** every edge pixel comes from the same global sample coordinate.
   Neighbour chunks share the edge value exactly.
3. **No global stream:** chunk generation never reads `state.randomStreams` and never
   writes the game RNG.
4. **Version faithful:** `terrainVersion 4` stays byte-equal for old saves. The
   endless core gets `TERRAIN_GENERATION_VERSION 5`.

Shape of the endless terrain:

- Instead of a centred continent mask, the core uses a **warped land/sea mask** at
  very low frequency. It has no centre and no edge. The start point comes from a
  deterministic spiral search for dry land, not from `W / 2`.
- The player still chooses a **start climate**. It applies to the start region. Over
  2,048 tiles, `climateAt(region)` blends into neighbouring climates. The start
  stays familiar and the world becomes believable to the north, south, east and
  west. The choice is not an invisible wall.
- Height, moisture and temperature stay continuous fields. There is no per-tile
  biome table as truth; biomes are still classified from the three values.
- `sampleTemperature()` loses `wy / H`. Version 5 uses a **climate zone**
  `climateZone(x, y)`: a low-frequency field plus a region type. The start region
  gets exactly the chosen climate; each region (256) gets a climate share that
  blends over 2,048 tiles. There is no single equator and no pole at a rectangle
  edge.
- `state.rivers` no longer stores absolute pixel indices. Each chunk keeps its river
  paths relative to `(cx, cy)`; the coarse network definition lives in
  `js/world/infinite-terrain.js`.

### 2.3 Chunk lifecycle

A chunk is a **cache object**, not game state.

```text
absent -> queued -> sampling -> resident -> baking -> resident
                                  \-> dirty -> baking
resident -> evicted (only without a pin and without an open bake)
```

| Field | Content |
|---|---|
| `cx, cy` | chunk coordinate |
| `version` | terrain version |
| `heights, moistures, temperatures` | `Float32Array(128 × 128)` at 4 samples per tile |
| `biomeIds` | `Uint8Array(32 × 32)`, from `classifyBiome()` with a 3 × 3 chunk context; `classifyTerrain` is legacy/coarse only |
| `hydro` | channel, bank, lake type per tile, derived |
| `resourceBase` | compact baseline per tile, derived |
| `bake` | one canvas per LOD tier, otherwise `null` |
| `revision` | rises on a new bake |
| `lastUsed` | LRU |

Rules:

- **Residency follows zoom and viewport, not a fixed 3 × 3 island.** At
  `ZOOM_MIN = 0.055`, `CELL = 48` and 600 × 900, the camera shows 227 × 341 tiles,
  or 88 chunks; at 1440 × 900 it shows about 198. A fixed 3 × 3 residency would
  reload constantly at a wide view.
- **Near tier (post-worker target, 4 samples per tile):** camera chunk plus two
  rings, at most 5 × 5 = 25 chunks. Closer chunks load first.
- **Far tier (post-worker target, 1 sample per tile):** every visible chunk outside
  the near tier, at most 120 chunks. It holds only 32 × 32 values and a 32 × 32
  bake. Zooming in re-samples the same chunk as near.
- **Endless zoom:** shipped `ENDLESS_ZOOM_MIN = 0.18` in
  `js/presentation/camera.js`; the strategic overview is the political world map.
  The old `ZOOM_MIN = 0.055` stays for bounded legacy realms. A 0.10 floor is the
  post-worker target; at 0.18 the far tier stays inside the cache budget.
- **Generation in a worker:** `js/world/chunk-worker.js` generates near and far
  arrays and transfers them as transferables. The main thread receives and bakes in
  time slices. Without a worker: at most 4 ms of contiguous generation per frame,
  then a loading veil; no frame block above the budget.
- **No game knowledge in a chunk.** Entities, roads, ownership and ledgers live
  outside. An evicted chunk loses nothing.
- **Deterministic rebuild:** a reloaded chunk is byte-equal unless the ledger
  overrides a value.

Measured baseline (this workspace, 2026-12-10): `sampleHeight()` costs **0.493 µs
per point**; a 128² chunk costs **8.08 ms** for height alone (median of five runs).
Three fields come to about **24 ms** per near chunk before hydrology, resources and
bake. Worker generation is therefore not optional.

Estimated memory per chunk:

| Part | Near (4 samples) | Far (1 sample) |
|---|---:|---:|
| three `Float32Array` | 192 KB | 12 KB |
| biomes, hydrology, resource baseline | about 12 KB | about 2 KB |
| bake RGBA | 64 KB | 4 KB |
| **total** | **about 268 KB** | **about 18 KB** |

**Post-worker target.** 25 near chunks (6.7 MB) plus 120 far chunks (2.2 MB) make
about **8.9 MB** of terrain cache. That stays below the 16 MB target and below
today's full-world memory for a large realm.

**Phase 2 shipped configuration (3.117.0).** The current store is not the 25/120
sketch above. Both tiers bake at **2 samples/tile**; residency is **48 near, 180
far, 210 total**. Near chunks keep only a 64 × 64 bake and a 32 × 32 fog surface,
not full sample arrays. A 210-canvas cache with fog is about **4–6 MB**, and the
visible set is pinned. The 4/1 tiers and 25/120 residency remain the post-worker
target; they are not claimed today.

### 2.4 Ownership and persistence

The most important rule: **no second owner for game data.**

- `js/world/chunk-store.js` owns only ephemeral terrain arrays and bakes.
- `js/world/world-extent.js` owns the persistent **world envelope**: mode, seed,
  chunk size, terrain version, start point, legacy island bounds and the list of
  chunks with explored bits.
- Every current system keeps its data and its serializer:
  `js/systems/roads.js` still stores roads as an `"x:y"` map;
  `js/systems/tree-vegetation.js` still stores trees as a ledger;
  `js/systems/geology.js` still stores works as a ledger;
  `js/systems/resource-geography.js` still stores only departures from the baseline.
- The world envelope is an **index**, not a copy. It tells the load path which chunks
  have stored deltas, then calls the existing normalizers.

Durable rule: **what the player changes is stored per coordinate.** What follows from
seed and coordinate is never stored. That keeps saves small and every world
reproducible.

Key grammar: every ledger uses `^-?\d+:-?\d+$`. `js/systems/geology.js`,
`js/systems/water.js`, `js/systems/roads.js` (save/placement) and the road validator
already allow negative values. The road lookup/travel path and the dense
`worldW × worldH` grid do not yet; `js/systems/forest-succession.js` and
`js/systems/forest-gathering.js` still reject negative keys. Phase 4 changes the
validators and the road grid; Phase 6 moves both onto chunk cells. Without that,
the frontier west and north of the origin loses its roads, forest succession and
harvest times.

### 2.5 Rendering and level of detail

The current bake remains the model, but runs per chunk.

| LOD | When | Samples per tile | Canvas per chunk | Content |
|---|---|---|---|---|
| `FAR` | zoom < 0.12 | 1 | 32 × 32 | coast, land/sea, biome colour, forest stipple |
| `MID` | 0.12–0.35 | 2 | 64 × 64 | plus relief, river bands, forest mass |
| `NEAR` | >= 0.35 | 4 | 128 × 128 | plus grain, banks, hachures, ink contours |
| `DETAIL` | as today | 4 | visible crop | existing detail layer, trees, ground, water |

**Phase 2 shipped status (3.117.0):** both tiers use a **2 samples/tile** bake, not
the 4/1 table above. A tier change crossfades the cache swap for 420 ms, so the
tier is a residency policy, not a visible resolution switch. The 4/1 target returns
with the Phase 3 worker; it is not claimed today.

Rules:

- `drawBakedGround()` iterates **visible chunk coordinates**, not world pixels. For
  each chunk: exact source crop, `drawImage` at integer destination coordinates.
- A chunk rebakes only when it is new, dirty or the LOD band changes. No bake per
  frame.
- A bake runs in time slices and writes to an offscreen canvas first; only the
  finished canvas is swapped in. No half chunk on screen.
- Detail layer, entities and UI stay visibility-based, as today.
- Fog is a 32 × 32 bit mask per chunk, drawn as a smoothed image. No `W × H` canvas.
- The minimap shows a **local window** around the camera plus a scale. It iterates
  only visible chunks.
- The world-map layer stays schematic (diplomacy) but is bound to world regions.

Seam guarantee:

- Every bake samples with a **1-tile apron** for hillshade, coast distance and edge
  light.
- The edge pixel of one chunk and the edge pixel of its neighbour use the same global
  sample coordinate. A test measures the maximum colour difference over 100 seams:
  target **<= 2/255** per channel.
- Water and rivers come from the same global source, not a per-chunk roll.
- The Painted World's 2.5D side faces use a **2-tile relief apron** (§4.12), not
  the 1-tile ground apron above; the same global sample coordinate still decides
  the seam. The Classic and Painted finishes are never active on the same tile.

### 2.6 Hydrology without a world array

Hydrology today is a derived raster over the whole world. For endless space it
becomes three stages:

1. **Base relief:** `baseHeight(x, y)` is purely analytic and knows no rivers.
2. **Coarse network:** D8 runs on a 16-tile lattice of `baseHeight`. That gives
   sources, reaches, junctions and basins. The network is finite per region and kept
   only for loaded regions.
3. **Local carve:** every channel is a spline with a hash-driven midpoint offset cut
   into the chunk samples. The carve is a pure function of `baseHeight`, channel path
   and local coordinate. It is applied with `min()`.

Why that is stable:

- Chunk order does not change the channel path because the path follows `baseHeight`,
  not already carved chunks.
- Two neighbour chunks cut the same edge with the same values.
- Lakes form at local basins of the coarse network with a bounded fill depth. The
  shore follows the carved height, not a stamp.
- The existing 26 water classes, banks, floodplains and water works still read
  `hydroAt(tx, ty)`. Only the source of the grid changes.

`state.hydrology` must **not** remain a full-surface raster. `js/systems/water.js`
floods `hydrology.width * hydrology.height` for floods and levees;
`js/presentation/water-panel.js` reads the grid directly. Therefore:

- `hydroAt(tx, ty)` is the query for game and panel.
- Floods compute in a bounded local window of at most 4 chunks.
- The panel reads only the visible region and shows an edge note when the local
  window ends.
- The water ledger still owns the works; the grid stays derived.

### 2.7 Vegetation, resources and geology

These systems are already close to coordinate-native. The rebuild is small:

- `resourceAt(tx, ty)` returns baseline values from `hash32(seed, salt, tx, ty)` plus
  regional density. Ledger overrides apply after that.
- The `W × H` arrays in `js/systems/resource-geography.js` disappear in endless mode.
  Old saves keep the array path as a legacy adapter.
- `forestStandAt()` stays the truth for species, age and structure. Timber stock
  comes from ledger plus baseline.
- Geology and soil stay deterministic per tile; works and extraction sites stay
  ledgers.
- The biome map is no longer built as a global `biomeIndexMap`. Each chunk holds its
  32 × 32 ids; the existing renderer reads them from the chunk.
- `classifyBiome()` in `js/world/biome-generation.js` is the single identity owner
  for those ids; it receives a 3 × 3 chunk context (96 × 96 tiles) for continuity,
  while the 256-tile region remains the atlas layer. `classifyTerrain()` stays the
  version-4 and coarse gameplay classifier; a parity test requires every chunk id
  to resolve through `gameplayBiome()` to a `BIOME_IDENTITY` face. Phase 3/5 must
  not introduce a third classifier.
- Rare biomes and the frontier atlas are generated per region (256 tiles), not per
  world. The existing generators are called with region coordinates.

### 2.8 Exploration, fog and minimap

- `state.explored` is replaced by `exploredAt(tx, ty)` and `revealArea()` over chunk
  bit masks. The API stays the same so the renderer and panels need little change.
- Exploration is durable and stored per chunk as RLE.
- The start radius stays 13 % of the **start region**, not of the world.
- Fog and minimap draw only loaded chunks.
- The world map still shows the political region; it also gets a frontier ring with
  the nearest unexplored regions.

### 2.9 Navigation and simulation

Pathfinding is already multi-stage today, but world-sized:

1. `findPathDirect()` searches with a node cap of 1,800.
2. `findHierarchicalPath()` then tries 16-, 8- and 4-tile grids, but only when the
   direct search hits the cap and the target is at least 64 tiles away; the route is
   cached per unit.
3. `getReachableTiles()` is the fallback and floods the whole walkable field.

The target is **an extension of this path**, not a second pathfinder:

- **Nav chunk:** 32 × 32 tiles, walkable cells, costs; the existing tile A* is
  bounded to a local window.
- **Portals:** crossings at chunk edges, deterministic from the cells.
- **Hierarchy:** the existing 16/8/4 tile grids stay for local refinement; a 32-tile
  chunk layer sits above them. The route goes through portals first, then local.
  Visible units still move locally.
- **Cap:** path search at most 4 chunks for normal residents, 9 for armies. Beyond
  that the target is dropped or moved to the nearest reachable edge point; no hang.
- **Goblin tide:** A* only on the local nav window, not the pixel raster.
- **Trade and caravans:** already schematic and stay so.

### 2.10 Politics and regions

`js/world/world-regions.js` stays the owner of the ten provinces. The new part is the
mapping:

- Each province gets a **world region** `(rx, ry)` and an anchor inside it.
- The start region holds today's ten named provinces and five crowns. They keep their
  IDs and their `0…1` anchors inside the start region.
- Frontier regions get deterministic province records from the same catalogue
  (name, resource, yield) when discovered. The ten named provinces are not a cap:
  the `worldMap` save becomes a sparse region map, and `WORLD_REGION_LIMIT` becomes
  a per-save budget for active regions (recommendation: 4,096), not a map border.
- `js/systems/world-map.js` stays a yearly, bounded task. It never iterates the whole
  world, only loaded/discovered regions. The four diplomatic realms stay the known
  neighbours; new frontier realms are generated only when a region becomes active.

### 2.11 Legacy saves

This is the most delicate part. An old save must stay **exactly the same inside**.
The shipped Phase 4 save changes only the frontier block: `state.explored` stays
the dense island array, while exploration outside it is a `frontier` object with
`version: 2` and one `{cx, cy, bits}` entry per explored 32 × 32 chunk. The
envelope procedure below shipped in **3.127.0** (schema 18, `js/world/world-envelope.js`
and `js/world/chunk-persistence.js`); see `docs/CHUNK_PERSISTENCE.md` for the
shipped record, write protocol and migration details.

Procedure:

1. Schema 17 stores `world.mode = "legacy"`, `seed`, `legacyBounds {w,h}`,
   `terrainVersion 4` and the previous data unchanged.
2. On load, the old island is built as today through
   `generateWorldData(seed, options, 4)`. Inside the island the sampler reads the old
   arrays.
3. Outside the island, the endless core provides version 5.
4. In a **32-tile ring** at the island edge, the new height blends into the old edge
   height. The transition is smooth; the old interior stays pixel-equal.
5. Exploration, roads and buildings outside the island are normal ledger entries.
6. When the island is fully explored, the player can move on; there is no “world end”
   message, only open frontier.

New realms start directly with `world.mode = "endless"`.

### 2.12 Failure and fallback paths

- Chunk generation throws: the chunk stays `absent`, the game draws the base colour
  and writes **one** diagnostic entry. No frame stop, no endless retry.
- Bake fails: the previous bake stays visible; the chunk is not evicted.
- Save validation finds an unknown chunk field: keep it, do not apply it; log the
  field name, no crash.
- Memory pressure: reduce the near tier to 3 × 3, halve the far tier, drop LOD one
  step, pause the detail layer. The player sees a short debug-HUD note, no block.
- Save with schema > 17: reject as today.

---

## 3. Data models

### 3.1 Chunk (runtime)

```js
{
  cx, cy, key: "cx,cy",
  version: 5,
  size: 32,
  samplesPerTile: 4,
  heights: Float32Array,      // 128 x 128
  moistures: Float32Array,
  temperatures: Float32Array,
  biomeIds: Uint8Array,       // 32 x 32
  hydro: Uint8Array,          // water type per tile
  resourceBase: Uint16Array,  // optional, per tile
  bakes: { far: Canvas|null, mid: Canvas|null, near: Canvas|null },
  revision: 0,
  lastUsed: 0,
  pinned: false
}
```

### 3.2 World envelope (target; schema 17 ships only the frontier block)

Shipped schema 17 saves this block verbatim:

```js
frontier: {
  version: 2,
  enabled: true,
  mode: "endless" | "island",
  exploredChunks: [ { cx, cy, bits: "<256 lowercase hex>" } ], // 32 × 32 bits, bit 0 north-west
  count: 85931 // explored frontier tiles, equal to the popcount of every bitset
}
```

The wider envelope below shipped in **3.127.0** (schema 18) as
`snapshot.world`; the frontier block stays the exploration authority, so the
envelope carries no duplicated exploration bitsets and `generatorVersion`
identifies the terrain generator (the rendered frontier terrain version stays 4
in the terrain module, `terrainVersion` in the envelope names the saved terrain
schema):

```js
world: {
  version: 1,
  mode: "endless" | "legacy",
  seed: 123456,
  chunkSize: 32,
  terrainVersion: 4,
  generatorVersion: 2,
  worldId: "w1-123456-t4-g2-176x176-91c70f8b",
  start: { x: 880, y: 880 },
  legacyBounds: { w: 176, h: 176 } | null,
  keyGrammar: "^-?\\d+:-?\\d+$",
  revision: 3,
  indexHash: "<sha-style digest>",
  chunkIndex: [ { cx, cy, domains: ["buildings"], deltaHash, discovered: true } ],
  counts: { chunks, withDeltas, discovered, deltas },
  limits: { maxChunks: 12288, maxExploredChunks: 8192 } // chunk counts
}
```

Compact per-chunk delta records live in the subordinate IndexedDB store
(`kings-and-cards-chunks`, key `<worldId>|<cx,cy>`) and are validated against the
envelope's `deltaHash` before use; the snapshot ledgers stay authoritative.
`knownRegions` is not stored in the envelope; regions are re-derived from the
deterministic catalogue.

Rules:

- `maxChunks` and `maxExploredChunks` are **chunk counts**, not the
  1,000,000-tile `FRONTIER_LIMIT`.
- The shipped writer refuses more than 8,192 explored chunks with
  `FrontierSaveLimitError` instead of writing a save the loader rejects. At the
  cap the save still round-trips every explored bit. The schema-18 envelope
  indexes up to 12,288 chunks: the 8,192 explored cap plus 4,096 headroom so a
  full frontier together with the legacy finite region and far deltas saves and
  loads.
- `chunkIndex` is only an index. Data lives in the existing modules.
- Every domain ledger gets a coordinate-based form. Existing fields stay readable;
  migration is additive.
- Negative coordinates are valid. The key grammar is in the envelope so old and new
  saves stay distinguishable.
- No base64, no binary file. JSON with arrays, like today's saves.
- Caps are checked on save **and** on load.
- `knownRegions` is capped at 4,096 active/discovered entries; older regions are
  re-derived from the deterministic catalogue. This is a save budget, not a map edge.

### 3.3 Validation rules

- `cx, cy` are integers in ±31,250 (which is ±1,000,000 tiles).
- Ledger keys match `^-?\d+:-?\d+$`; leading zeros and `-0` are forbidden. Old saves
  with positive keys stay valid.
- The shipped frontier block has no `rle`: `bits` is exactly 256 hex characters and
  `count` must equal the popcount of all chunk bitsets.
- Target only: `rle` is an even list of non-negative integers, sum exactly 1,024.
- `chunkIndex` has at most 4,096 **chunks** (entries).
- `exploredChunks` has at most 8,192 entries.
- Every coordinate in a ledger is checked against the play range.
- Unknown domains are ignored, not deleted.
- A save with `mode: "endless"` and no `seed` is rejected.

---

## 4. Visual overhaul — from Classic Atlas to Painted World

Sections 4.1–4.9 are the shipped **Classic Atlas 8.0** and its reusable layer
plan. Sections 4.10–4.17 are the new **Painted World 2.1** track the 2.1 order
asks for. Both share one renderer and one map-style setting; the Classic is not
deleted.

### 4.1 Reference and boundary

The reference is the look of printed tabletop battle maps, as produced by
**2minutetabletop** and similar map makers: top-down, hand-painted, dense materials,
clear coastlines, soft watercolour transitions, a drawn grid and a map frame that
feels like a physical sheet.

Boundary:

- No files, tiles or layouts from the reference site are copied. The look is produced
  **procedurally** with the existing renderer. That is licence-safe and stays
  deterministic.
- No second renderer. The overhaul replaces the colour and finish layer inside the
  existing bake and detail path.

The reference's published process adds six concrete rules to the direction below:

1. **Bold ink is the skeleton; fine ink is texture.** Bold lines define playable
   form (ledges, banks, walls, tree masses). Fine lines carry material and flourish.
2. **Cluster detail big/medium/small.** Do not carpet the map with even detail; the
   set piece gets the densest serving.
3. **Separate shadow jobs.** One hard-shadow layer for objects and ambient
   occlusion, one soft layer for slopes, one mottle layer for grass, water and
   stone.
4. **Never pure black.** Shadows are near-black blue or purple; highlights are
   sparse and warm.
5. **One readable grid.** The grid and terrain patterns must answer "can I stand
   here?" without a second look.
6. **The sheet is physical.** Grain, edge wear and a calm frame make the image read
   as a printed map, not a screen texture.

Inspiration: [2-Minute Tabletop's map process](https://2minutetabletop.com/how-to-design-draw-battle-maps/).
No art, tiles or layouts are copied; everything is procedural.

### 4.2 Design rules

1. **Material before symbol.** Every surface reads as material: grass, soil, rock,
   water, snow, ash. No flat colour ramps.
2. **Ink carries the form.** Coasts, cliffs, river banks and building edges get an
   irregular dark contour that breaks like pen work.
3. **Light from the north-west.** One key light, soft shadows to the south-east. No
   conflicting light sources.
4. **Calm far view, dense near view.** At small zoom, silhouette and water flow
   matter; at large zoom, foliage, furrows, pebbles and hachures matter.
5. **Paper stays visible.** A very fine grain and a light vignette give the image a
   physical surface.
6. **Readability wins.** UI, units and selection stay clear above the finish. No
   effect may cover a panel, a label or a control.
7. **Objects carry the finish.** Roofs, walls, roads, fields, carts and villagers
   use the same ink, light and material language as the ground. A painted ground
   under flat props is not the look.

### 4.3 Layers

| Layer | When | Cost | Content |
|---|---|---|---|
| 1 base wash | bake | once per chunk | material colour from height, moisture, temperature |
| 2 brush wash | bake | once | two octaves of low-frequency noise as colour offset |
| 3 relief | bake | once | hillshade, edge light, ambient occlusion |
| 4 water | bake | once | depth bands, shoreline, foam, flow direction |
| 5 ink | bake, near only | once | coast, cliff and river contours |
| 6 hachures | bake, near only | once | short strokes along the gradient on steep slopes |
| 7 paper grain | bake | once | tiled 256² grain, `multiply`, cached |
| 8 objects | detail layer | visible | trees and ground plus the tabletop props for buildings, roads, fields, carts and units |
| 9 map frame | per frame | constant | double rule, compass, scale bar, cartouche |
| 10 grid | per frame, optional | visible | 1-tile grid, 5-tile emphasis |

Layers 1–7 run **only during a bake**, never per frame. Layers 9 and 10 are ten to
twenty draw calls, independent of world size.

### 4.4 Materials per climate

One shared finish, but separate motifs and palettes per climate:

| Climate | Base tone | Motif |
|---|---|---|
| temperate | warm olive, ochre | hedges, orchards, damp hollows |
| northern | spruce green, slate blue | needle hachures, snow left in north-facing hollows |
| taiga | fir green, bog brown | lichen, block fields, waterlogged hollows |
| tundra | grey-green, rust brown | lichen, frost patterns, shallow tarns |
| mountain | grey, slate, ivory | cliff hachures, scree fans, snow bands |
| volcanic | umber, ash grey, ember red | lava tongues, cracks, smoke plumes |
| coastal | turquoise, sand, white | surf, dunes, salt marsh |
| snow | blue-white, grey | ice edges, wind ribs, bare rock |
| savanna | gold, red-brown, dusty green | grass hatching, flat-crowned trees, termite mounds |
| swamp | moss green, peat brown | duckweed, reeds, wet paths |
| mediterranean | terracotta, silver-green | terraces, olive groves, cypress |
| arid | sand, red stone | dune ribs, wadis, oasis rings |
| enchanted | indigo, turquoise, old rose | uncanny veins, glowing spores |
| tropical | saturated green, deep blue | leaf roofs, lianas, steam veils |

### 4.5 Finish per LOD

The LOD bands, sample counts and canvas sizes are in §2.5; there is **no second LOD
system**. The finish assignment is:

- `FAR`: base wash, coastline, water bands, forest stipple, paper grain.
- `MID`: plus relief, flow direction, banks, field structure, first hachures.
- `NEAR`: plus ink, full hachures, grain, pebbles, material edges.
- `DETAIL`: the existing trees, ground and water motion; the tabletop props for
  buildings, roads, fields, carts and units.

The existing detail layer remains the owner of trees, ground and water; the object
kit owns the finish of buildings, roads and fields. The overhaul duplicates neither
trees nor ground.

### 4.6 Map frame

A calm frame in screen space, not world space:

- Double rule with broken corners, like a mounted sheet.
- Compass rose at the lower left, visible only at zoom < 0.6.
- Scale bar in tiles, switching with zoom (10 / 50 / 250 / 1,000).
- Cartouche at the top centre with realm name and year, at most 240 px wide.
- Coordinate readout appears only in the debug HUD, never in normal play.
- At 600 × 900 the frame must produce **zero** horizontal overflow. The cartouche is
  hidden below 520 px width; the scale bar stays.

### 4.7 Performance rules

- Extra bake time per chunk: **<= 2 ms** on the reference device.
- Extra memory: one 256² grain tile (256 KB), nothing else.
- No `filter`, no `shadowBlur`, no full-screen `getImageData` per frame.
- No new canvas per frame. Bakes are reused.
- The published budgets stay: **p95 <= 55 ms**, **<= 50 long tasks** in the measured
  action window, 600 × 900, DPR 2, 4× CPU throttle, software canvas.

### 4.8 Files

| File | Task |
|---|---|
| `js/presentation/rendering/tabletop-finish.js` | **8.0 shipped:** legacy-bake plate, reused as a Canvas compositor layer; later: layers 1–7 per chunk and LOD |
| `js/presentation/rendering/tabletop-props.js` | object kit: roofs, walls, roads, fields, market stalls, docks, carts and units (8.0 ships the kit inside `renderer.js`, `entities.js` and `building-art.js`) |
| `js/presentation/map-chrome.js` | **8.0 shipped:** frame, cartouche, legend, CSS paper layer; later: compass, scale bar, grid |
| `js/presentation/rendering/tabletop-palette.js` | **8.0 shipped:** shared ink/paper/material palette; later: 14 Classic tint tables derived from `BIOME_IDENTITY` |
| `js/presentation/rendering/terrain.js` | bake call and LOD selection |
| `js/presentation/rendering/terrain-atlas.js` | seam and grain variant checks |
| `css/tabletop-atlas.css` | **8.0 shipped:** frame, cartouche, legend, paper texture, responsive rules |
| `js/presentation/rendering/painted-palette.js` | **Phase 9:** thin adapter over `BIOME_IDENTITY` and `tabletop-palette.js`; owns no independent colour truth |
| `js/presentation/rendering/painted-ground.js`, `canopy.js`, `painted-props.js` | **Phase 9:** ground/fields/forest floor, 2.5D relief, crowns and object re-skin (see §4.10–§4.17) |
| `js/presentation/cartography-overlay.js`, `js/core/map-style.js`, `css/painted-world.css` | **Phase 9:** place/route labels only; `map-chrome.js` keeps frame, cartouche, compass, scale and grid; style resolver; responsive frame |

### 4.9 Visual acceptance

- A contact sheet with six biomes at `NEAR` and `DETAIL`, all from real generated
  tiles.
- A settlement contact sheet at `NEAR` and `DETAIL`: hall, houses, market, roads,
  fields, dock, carts and villagers in the same finish.
- A player still at 600 × 900, DPR 2, with HUD and no clipped control.
- A before/after comparison of the same tile crop and seed.
- Proof that p95 and long tasks stay inside the budget; bake time in the log.
- No text outside its panel, no horizontal overflow, no dead controls.

### 4.10 Painted World 2.1 — the second visual stage

The shipped 8.0 finish is a **Classic Atlas**: paper, ink, hachure, muted colour.
The 2.1 order adds a second, larger stage: **Painted World**, a rich hand-painted
campaign atlas inspired by the many battle maps of 2minutetabletop. It is an
original style, not a copy: no maps, tiles, layouts, palettes or line work are
taken from the reference. The Classic Atlas stays available as a style; the
Painted World is the default for fresh profiles.

Why a second stage: the 8.0 plate proves the frame and the paper language, but it
is a legacy-bake plate capped at 1024 px and skipped above zoom 0.88. The 2.1
world needs the same finish on every chunk, at every LOD, with real 2.5D terrain
and a canopy. That is the “gigantic” overhaul; it is not a colour tweak.

No Painted World pixels exist at this HEAD. V0's three style tiles are the first
committed visual proof; this document is the plan, not a claim that the look is
already rendered.

### 4.11 Visual grammar (researched, original)

The reference's published process gives six rules; the Painted World keeps the
grammar, changes the medium and adds three game constraints. The result is its
own:

1. **2.5D, not flat top-down.** Cliffs, walls, roofs and tree trunks get a short
   side face and a hard cast shadow. The plan stays top-down; height reads from
   the side faces, not from perspective.
2. **One key light, from the north-west.** Objects get a hard shadow to the
   south-east; slopes get a softer ambient shadow. Shadows are near-black blue or
   purple, never pure black. Warm light is sparse (fires, windows, forges).
3. **Saturated material flats, then mottle.** Every surface is a material:
   grass, soil, rock, water, snow, ash. A low-frequency brush pass breaks the
   flat; a high-frequency grain pass gives tooth.
4. **Two-tier ink.** A bold contour holds the playable skeleton (coast, cliff,
   bank, wall, tree mass); fine ink carries texture and flourish. The Painted
   World uses a **coloured contour** (deep umber/indigo) rather than black ink.
5. **Cluster detail big/medium/small.** The set piece gets the densest detail;
   wilderness stays readable. Forest edges are a wall of canopy; the interior is
   a textured floor with clearings.
6. **Route-first composition.** Rivers and roads are continuous polylines with
   width/material changes; bridges, fords, passes and settlements are nodes.
   Forests, cliffs and fields are masks around those routes.
7. **No baked labels.** Names, compass, scale and grid live in a separate
   cartography overlay. The terrain never contains text. The grid is optional and
   subtle; the world must read without it.
8. **Readability wins.** Each tile has one dominant terrain; water depth, cliff
   height and walkability are legible at 25% zoom. UI, units and selection stay
   above the finish. Canopy never hides a selected unit or a road.
9. **The sheet is physical.** A fine grain, a soft edge and a calm frame make the
   map read as a painted sheet, not a screen texture.

References: [design process](https://2minutetabletop.com/how-to-design-draw-battle-maps/),
[painting process](https://2minutetabletop.com/my-painting-process),
[printing guide](https://2minutetabletop.com/faq/printing-guide/),
[natural walls and cliffs](https://2minutetabletop.com/the-natural-walls-cliffs-assets),
[Forest Floor](https://2minutetabletop.com/forest-floor-map-assets),
[Endless River](https://2minutetabletop.com/endless-river-battle-map),
[medieval city](https://2minutetabletop.com/medieval-city-battle-map/),
[Arvyre campaign map](https://2minutetabletop.com/fantasy-campaign-map-arvyre).
All art in Kings & Cards is generated by code; none of these assets is used.

### 4.12 Layer stack and LOD

The Painted World uses the existing bake/detail split. There is no second
renderer and no per-frame filter.

| Layer | Owner | When | Content |
|---|---|---|---|
| 1 macro ground | `painted-ground.js` | bake | biome base, macro value blocks, coast |
| 2 material mottle | `painted-ground.js` | bake | low-frequency brush, grain, material edges |
| 3 relief and 2.5D | `painted-ground.js` | bake | hillshade, cliff side faces, cast slope shadows, AO |
| 4 water | `painted-ground.js` | bake | depth bands, shoreline, foam, flow, falls |
| 5 field structure | `painted-ground.js` | bake | crop rows and field boundaries; no road lines |
| 6 forest floor | `painted-ground.js` | bake | floor and edge underlay; no crowns |
| 7 canopy and props | `canopy.js`, `painted-props.js` | detail | treetops, rocks, reeds, roofs, walls, carts, units |
| 8 atmosphere | existing `optical-atmosphere.js` | per frame | mist, motes, weather, day/night |
| 9 cartography | `cartography-overlay.js` | per frame | place and route labels only |
| 10 UI | existing | per frame | panels, tokens, selection, controls |

This is the Painted assignment; §4.3 remains the Classic assignment. One surface is
never drawn by both:

- `renderer.js` keeps the road/field overlay and the road lines; `painted-props.js`
  re-skins the pieces, `painted-ground.js` paints the field ground.
- `canopy.js` owns the crowns; `painted-ground.js` paints only the forest floor.
- `map-chrome.js` owns the frame, cartouche, compass, scale and grid;
  `cartography-overlay.js` owns place/route labels.
- `painted-palette.js` is an adapter over `BIOME_IDENTITY` and
  `tabletop-palette.js`; it never introduces a third palette.

LOD assignment:

| Band | Zoom | Painted content |
|---|---|---|
| FAR | < 0.12 | macro colour/value, coast, water bands, forest stipple, roads |
| MID | 0.12–0.35 | material mottle, relief, river banks, field structure, first hachures |
| NEAR | >= 0.35 | 2.5D side faces, full hatching, canopy edge, props |
| DETAIL | as today | canopy, roofs, carts, villagers, ground detail |

Rules:

- Layers 1–6 run only during a bake; layers 7–10 are visibility culled.
- One shared painted stamp atlas (1,024² page plus a 512² detail page) with
  material-family slots; no per-family canvas at runtime and no `filter`,
  `shadowBlur` or per-frame `getImageData`.
- A canopy is two surfaces: a floor and a treetop. The treetop fades when a
  selected unit or a road is under it; the player can toggle canopy.
- The grid is a screen-space overlay, not a baked line.
- The frame and cartouche are HTML/CSS, as today; they are not part of the chunk.
- 2.5D overhang: a side face extends at most 2 tiles south-east. The painted bake
  uses a 2-tile apron (4 px per side at 2 samples/tile); the draw culls to the
  chunk; the neighbour's overhang is not double-drawn. The seam test includes a
  cliff and a roof.

### 4.13 Palette contract

The Painted World does not invent a second biome truth. It derives from the
existing `BIOME_IDENTITY` faces in `js/world/biome-generation-data.js` and adds
shadow/light tokens plus a small shared ink/foam/warm/cold palette:

| Token | Rule |
|---|---|
| base | the existing biome `face.base` |
| accent | the existing biome `face.accent` |
| shadow | base × 0.62, blue shift +8 on B; never #000 |
| light | accent × 1.12, warm shift +12 R / +8 G |
| ink | #241f1a (deep umber); water ink #16303a |
| paper | #e8dcc0 (Classic only) |
| foam | #d9ecec |
| warm light | #f2c96b |
| cold light | #a8c7d8 |

Per-climate signature stamps (one dominant motif per face):

| Climate | Motif | Signature |
|---|---|---|
| temperate | hedges, orchards, damp hollows | rounded broadleaf clusters |
| northern | spruce, slate, needle litter | narrow conifer spires |
| taiga | fir, bog, lichen | black spruce and bog pools |
| tundra | lichen, frost, tarns | flat rust/grey cushions |
| mountain | cliff, scree, snow bands | stepped rock faces |
| volcanic | ash, lava, cracks | ember veins and smoke |
| coastal | surf, dunes, salt marsh | white foam arcs |
| snow | ice, wind ribs, bare rock | blue-white ridges |
| savanna | grass, flat crowns, mounds | gold grass and acacia |
| swamp | reed, peat, duckweed | drowned trunks and reeds |
| mediterranean | terrace, olive, cypress | silver-green terraces |
| arid | dune, wadi, oasis | red stone and sand ribs |
| enchanted | uncanny veins, spores | indigo glow and pale trunks |
| tropical | leaf roofs, lianas, steam | layered broadleaf and mist |

`painted-palette.js` is a thin adapter over `tabletop-palette.js` and the existing
`BIOME_IDENTITY`; it owns no biome truth and no second palette table. The
`BIOME_IDENTITY` is the single source. A test compares the 14 painted faces to the
14 identity entries; no face may be missing.

### 4.14 Asset pipeline and performance

- **Procedural only.** Trees, rocks, reeds, roofs, walls, carts and cliffs are
  generated from seeded shapes into offscreen stamp canvases. No external image
  is shipped. The stamped variants are cached per climate and season.
- **Texture atlas.** Ground grain, grass tufts, leaf litter, cobbles and foam live
  in small repeating patterns. `createPattern` is set once per bake, not per frame.
- **Two-scale stamps.** A 32 px far stamp and a 128 px near stamp per family; the
  far tier uses the small set, the near tier the large set.
- **No per-frame effects.** No blur, filter, shadowBlur, or full-screen readback.
  Cast shadows are baked into the stamp or the chunk bake.
- **Budget.** Extra bake <= 2 ms per 32 × 32 chunk on the reference device; p95
  <= 55 ms and <= 50 long tasks at 600 × 900, DPR 2, 4× CPU, software canvas;
  terrain cache <= 16 MB. Painted assets are separate: one 1,024² RGBA stamp page
  (4 MB), one 512² detail page (1 MB) and at most 2 MB of canopy surfaces; total
  <= 8 MB. Seasonal variants are regenerated, not retained. The current 48/180/210
  two-sample cache is the floor; the 25/120 four/one target returns with the worker.
- **Degradation.** A missing stamp falls back to the flat material; a painted bake
  over 2 ms drops one LOD tier; the chunk still bakes. No retry loop, no frame stop.

### 4.15 Painted World delivery phases (V0–V6)

The visual track runs in parallel with the world phases. V0 can start now; V1
needs Phase 3; V2 needs Phase 5; V3 needs V2; V4 needs V1 and the existing
road/field renderer, not Phase 6; V5 needs V1; V6 needs all. Each V phase is
playable and deployable.

| Phase | Goal | Files | Depends | Tests | Done when |
|---|---|---|---|---|---|
| V0 | art bible, palette, 3 style tiles | this doc, `painted-palette.js` (adapter only) | none | visual review; 3 tiles at 25/100% | 3 tiles and the palette are approved; no runtime change |
| V1 | macro ground and 14 climate faces | `painted-palette.js`, `painted-ground.js`, chunk bake | Phase 3, V0 | `painted-world.test.js`; 14 contact sheets; biome parity; seam <= 2/255 | far/mid read by biome; p95 unchanged |
| V2 | relief, 2.5D cliffs, water | `painted-ground.js` | V1, Phase 5 | 3 cliff/water scenes; depth and height legibility | 2.5D reads at 25% and 100%; bake <= 2 ms |
| V3 | canopy and forest props | `canopy.js`, `painted-props.js` | V2 | forest edge; canopy toggle; 600 × 900 | no unit/road hidden; no long task |
| V4 | settlements, roads, fields | `painted-props.js`, `building-art.js`, `entities.js`, `renderer.js` | V1; existing road/field renderer | 6 settlement plates; IDs unchanged; one owner | one kit; no double draw; roads/fields painted |
| V5 | cartography and style UI | `cartography-overlay.js`, `map-chrome.js`, `css/painted-world.css` | V1 | 600 × 900, 390 × 844; label culling; one cartography owner | no baked text; no overflow |
| V6 | migration, budget, rollout | `map-style.js`, `persistence.js`, docs | V1–V5 | full suite; browser gate; style matrix; p95 | fresh profiles painted; existing profiles keep Classic/Off; evidence committed |

The six settlement plates: hamlet, market town, river town, hill town, port and
capital. The 14 climate sheets × three scenes (forest, coast, cliff) are the
minimum art matrix; the contact sheet is the review artifact.

### 4.16 Map style, migration and options

The current `tabletopFinish` is a persisted **display setting**, not a realm-save
field (`kings-and-cards:settings:v1` in `js/core/persistence.js`). Add `mapStyle`
to that settings record with three values:

- `painted` — Painted World (default for a fresh profile).
- `classic` — the shipped 8.0 Classic Atlas.
- `off` — the previous map.

Migration in the settings normalizer, not in a save schema:

- `mapStyle` present -> normalize to one of the three.
- Otherwise, `tabletopFinish === false` -> `off`.
- Otherwise, `tabletopFinish === true` -> `classic`.
- Otherwise (no Atlas key: a fresh profile) -> `painted`.
- The old `tabletopFinish` remains a computed alias (`mapStyle !== "off"`) for
  tests and old UI; the Options row writes `mapStyle` and becomes a three-way
  select.

No save field is added and schema 17 is not involved. A realm always renders the
current setting, so an explicit Off survives; a new realm uses the current
setting. A fresh profile starts Painted; an existing profile keeps its Classic/Off
choice until the player switches. The renderer chooses one finish; both share the
same geometry, camera, chunks, entities and save. The Painted World is not a
second game.

### 4.17 Painted World acceptance

- 14 climate contact sheets at FAR, MID and NEAR; three scenes each.
- Six settlement plates at NEAR and DETAIL: hamlet, market, river, hill, port,
  capital.
- Three landmark scenes: sea cliff, river gorge, forest edge.
- A 600 × 900, DPR 2 player still with the frame, units and HUD; no clipped
  control, no text outside a panel.
- A 390 × 844 phone still with the canopy, labels and hand dock.
- A before/after of the same seed and crop: Classic, Painted, Off.
- 100 chunk seams with a maximum colour difference <= 2/255; no visible join.
- The 55 ms / 50 long-task budget holds; extra bake <= 2 ms; terrain cache
  <= 16 MB.
- A selected unit and a road remain visible under the canopy.
- An existing settings profile keeps Classic/Off; a fresh profile starts Painted;
  a new realm uses the current setting; switching is live and persists.
- A cliff side face and roof eaves cross a chunk seam at 25% and 100% with no
  clipped side face and no doubled wall.
- Painted assets stay <= 8 MB, separate from the 16 MB terrain cache; a missing
  stamp or an over-budget bake degrades one tier without a frame block.
- The style matrix is proven: existing profile + Atlas on -> Classic; existing +
  Atlas off -> Off; fresh profile -> Painted; a live switch does not reload.

---

## 5. Implementation sequence

Every phase is playable, testable and deployable on its own. Phases 1–7 are
sequential; no phase starts before the previous one meets its acceptance criteria.
Phase 8.0 was the exception: it used only the legacy bake and ran in parallel
with Phases 1–2 after Phase 0. It is shipped; Phase 8 proper remains planned.
The visual track V0–V6 (§4.15/Phase 9) runs in parallel: V0 can start now, V1
needs Phase 3, V2 needs Phase 5, V3 needs V2 and V4 needs V1 (the existing
road/field renderer), not Phase 6.

### Phase 0 — Inventory (this order)

**Goal:** this file is the binding basis. No runtime change.
**Files:** `game/docs/INFINITE_WORLD_ARCHITECTURE.md`, index line in `docs/README.md`.
**Tests:** document check only.
**Risk:** the plan goes stale. Mitigation: every phase updates its rows here.
**Done when:** the plan is in the repository and every limit is cited by path and
symbol. **Met:** this file is linked from `docs/README.md`; Phases 1–2 are recorded
in §11–§12.

### Phase 1 — Coordinates and sampler — SHIPPED AS THE FRONTIER SLICE (see §11)

**Goal:** a pure endless terrain core that can reproduce old worlds byte-equal.
**Shipped:** `js/world/frontier.js` (stateless open field, 32-tile blend, analytic
river, sparse exploration) and the negative-coordinate routing in `world.js`,
`terrain.js`, `camera.js`, `minimap.js`, `renderer.js`, `villagers.js`,
`construction.js`, `resource-geography.js` and `roads.js`.
**Remaining for the target:** `js/world/coords.js` and a single
`infinite-terrain.js` facade (or a `frontier.js` export) that every consumer uses;
`terrain-model.js` keeps the byte-exact version-4 path. The current
`sampleFrontier()` and `sampleHeight()` are still two field paths; the 32-tile
blend hides the join, but it is not the final single owner.
**Measurement:** `sampleHeight()` costs 0.493 µs per point here; a 128² chunk costs
8.08 ms for height alone. The shipped near bake measures 13.3–16.1 ms last and
22.9–23.8 ms average at 2 samples/tile. The full target sampler is measured in
Phase 3; the 18–25 ms estimate still implies worker generation.
**Data:** no new save fields in the shipped slice.
**Tests:** `tests/world/coords.test.js`, `tests/world/infinite-terrain.test.js`
(order, seam, negative coordinates, climate blend, version fidelity) are the target;
the shipped slice is covered by the existing terrain tests and the §11 runtime proof.
**Risk:** the old path changes. Mitigation: version 4 stays untouched; a parity test
over 10,000 random points.
**Done when:** the target facade samples at 1,000 random points without a world size,
is order independent, and version 4 returns exactly today's values. The shipped
slice meets the negative-coordinate and seam behavior; the facade is Phase 3.

### Phase 2 — Chunk store and query adapter — SHIPPED AS A RENDER CACHE (see §12)

**Goal:** terrain queries go through chunks without changing the game.
**Shipped:** `js/world/chunk-store.js` as a 32-tile near/far **render** cache
(48 near / 180 far / 210 total, 2 samples/tile, LRU, per-chunk fog, prefetch) and
the shared decoration pass for explored frontier tiles.
**Remaining for the target:** the simulation chunk owner, the query adapter for the
25 height/moisture/temperature consumers and the 15 `state.explored` consumers
(Appendix A), `world-extent.js`, and `chunk-worker.js`. The shipped cache has no
simulation payload and cannot be saved.
**Changes still due:** `js/world/world.js` `getHeightAt`, `getMoistureAt`,
`getTemperatureAt`, `getBiomeAt`, `isWaterAt` and `revealArea` delegate to the
store; legacy arrays stay as an adapter.
**Tests:** `tests/world/chunk-store.test.js` (LRU, cap, eviction, reload equality,
pin, memory budget) is the target for the simulation store; the render cache is
covered by the §12 proof.
**Consumers:** 25 files read `state.heightMap` / `moistureMap` / `temperatureMap`,
15 read `state.explored` (Appendix A). They need an adapter before `js/world/world.js`
changes. Without that step, Phase 5 breaks in about 40 files at once.
**Worker:** `js/world/chunk-worker.js` generates and transfers arrays. Without a
worker: a 4 ms time slice with a loading veil, never a frame block above budget.
**Risk:** two paths for the same query. Mitigation: a guard test forbids direct
`state.heightMap` access outside the adapter, `js/world/world.js` and tests.
**Done when:** near and far tiers run, eviction and reload are byte-equal, the 40
consumer adapters are green, and every existing terrain test passes. The shipped
render cache meets the eviction and reload behavior; the simulation adapter is
Phase 3.

### Phase 3 — Chunk bake and camera

**Goal:** the player can pan without an edge; the image comes from chunk bakes.
**Camera:** the shipped `FRONTIER_LIMIT` was raised from 4,096 tiles to the
±1,000,000 play range, and `clampCamera()` clamps only to that guard;
`ENDLESS_ZOOM_MIN` moves from 0.18 to the 0.10 target after the worker. The old
minimum stays for legacy realms.
**Changes:** `js/presentation/rendering/terrain.js` `drawBakedGround`, `getFogCanvas`,
`visibleTileBounds`; `js/presentation/camera.js` `clampCamera`, `centerCamera`,
`resize`; `js/presentation/rendering/minimap.js`; `js/presentation/rendering/renderer.js`
edge loops; `js/presentation/rendering/biome-identity-render.js`.
**Tests:** `tests/rendering/chunk-bake.test.js` (seam, LOD, visible chunks),
`tests/world/random-ownership.test.js` (no `Math.random()` in the sampler/chunk
path; two load orders produce the same event stream), `tests/browser/infinite-frontier.mjs`
(600 × 900, DPR 2, 4×, software canvas, a 4,500-tile pan and a ±1,000,000 camera
assertion, no console errors, p95 inside budget).
**Risk:** a seam or a hitch. Mitigation: apron, LOD bands, bake budget, before/after
frame log.
**Done when:** a 4,500-tile pan runs without a visible seam, without a missing chunk
and without a budget breach; the ±1,000,000 guard does not overflow.

### Phase 4 — Exploration and fog

**Goal:** reveal, fog and minimap work beyond the old island.
**Changes:** `js/world/world.js` `revealArea`, `js/presentation/rendering/terrain.js`
fog, `js/presentation/rendering/minimap.js`, `js/core/save-runtime.js`,
`js/core/save-validation.js`.
**Limit removed:** the shipped `FRONTIER_EXPLORED_LIMIT = 60,000` tile map and its
oldest-first eviction become per-chunk RLE bits; no explored tile is discarded.
**Tests:** `tests/world/exploration-chunks.test.js` (10,000- and 70,000-tile
cases; the 70,000 case fails if any explored tile is evicted),
`tests/browser/infinite-fog.mjs`.
**Risk:** save size. Mitigation: RLE, caps, store only explored chunks.
**Done when:** 70,000 revealed tiles round-trip with no oldest-tile eviction and a
reload shows exactly the same view; 10,000 tiles stay under 40 KB as RLE.

### Phase 5 — Resources, hydrology and works

**Goal:** extraction, water, farming and geology run per coordinate.
**Changes:** `js/systems/resource-geography.js`, `js/world/water.js`,
`js/systems/geology.js`, `js/systems/tree-vegetation.js`,
`js/systems/forest-succession.js`, `js/world/biome-generation.js`,
`js/systems/fields.js`, `js/world/building-forms.js`,
`js/world/vegetation-density.js`, `js/world/transition-biomes.js`,
`js/world/volcano-hazards.js`, `js/world/snow-hazards.js`,
`js/world/coast-hazards.js`, `js/presentation/water-panel.js`.
**Order:** first move the 25 terrain consumers from Appendix A to the sampler
adapter, then delete the arrays. No mixed operation beyond one release.
**Tests:** `tests/world/resource-chunks.test.js`, `tests/world/hydro-chunks.test.js`,
`tests/world/geology-chunks.test.js`.
**Risk:** rivers jump at chunk edges. Mitigation: coarse network from `baseHeight`,
local carve, seam tests at 100 random borders.
**Done when:** a river runs through 20 chunks without a jump; resources answer at any
point without a world array; ledger overrides survive reload.

### Phase 6 — Navigation and simulation

**Goal:** residents, armies and the goblin tide find paths without a world flood.
**New files:** `js/simulation/nav-chunks.js`.
**Changes:** `js/simulation/villagers.js` (extend the existing
`findHierarchicalPath()`, do not replace it), `js/simulation/combat.js`,
`js/systems/goblin-tide.js`, `js/systems/expeditions.js`.
**Tests:** `tests/simulation/nav-chunks.test.js`, `tests/browser/infinite-nav.mjs`.
**Risk:** a resident stops moving. Mitigation: target cap, fallback to the nearest
reachable portal, diagnostic counter.
**Done when:** 200 residents spread over 9 chunks navigate in <= 4 ms per tick and no
resident hangs without a path.

### Phase 7 — Persistence and migration

**Shipped in 3.127.0:** schema 18 adds the `world` envelope and the IndexedDB
chunk-persistence layer described in `docs/CHUNK_PERSISTENCE.md`. The envelope
uses the real generator version (`generatorVersion 2` for frontier realms,
`1` for legacy finite realms) next to the saved terrain version; the migration
from schema 17 and older keeps the old world as the original region
(`legacyBounds`) and opens new land outside it. Limiting is 8,192 explored
frontier chunks and 12,288 indexed chunks (legacy/delta headroom included). Records store only deltas and exploration data, never deterministic
base terrain.

**Goal:** schema 17, old saves as an island, new saves endless.
**Changes:** `js/core/save-validation.js`, `js/core/save-migrations.js`,
`js/core/save-runtime.js`, `js/world/world-extent.js`.
**Tests:** `tests/core/save-infinite.test.js`, `tests/core/save-legacy-island.test.js`,
`tests/core/save-migration-17.test.js`.
**Risk:** old saves lose terrain. Mitigation: version 4 stays, the island is built
from the same arrays, hash comparison before and after load.
**Done when:** a schema-16 save loads byte-equal inside, opens the frontier, and a
save/load round trip with 200 chunk deltas is exact.

### Phase 8 — Classic Tabletop Atlas

**Goal:** the whole map reads as a hand-painted tabletop sheet.
**Files:** see 4.8.
**Tests:** `tests/core/tabletop-atlas.test.js`,
`tests/core/persistence.test.js`, `tests/ui/master-ui-contract.test.js`,
`tests/browser/e2e.mjs`, `tests/browser/tabletop-webgl.mjs`.
**Risk:** performance and readability. Mitigation: bake-only, LOD, budget, visual
review at 600 × 900.
**Done when:** the contact sheet, player still, before/after and budget proof exist.

**Phase 8.0 — one-region vertical slice — SHIPPED 2026-12-10.**
Status: shipped on `ulmweb-branch`. The finish runs on the existing legacy bake;
no chunk engine, generation, save or simulation change was made.
**Setting:** visible **Tabletop Atlas** switch in **Options → Map style**, on by
default. Turning it off restores the previous map and removes the frame,
cartouche and legend. The setting is persisted with the other display options;
an explicit off survives a reload and a new realm, and the frame and the plate
read one switch.
**Files:** `js/presentation/rendering/tabletop-palette.js` (palette and switch),
`js/presentation/rendering/tabletop-finish.js` (cached contour/coast plate, bounded
at 1024 px and reused as a Canvas compositor layer),
`js/presentation/map-chrome.js` (frame, cartouche, legend, CSS paper
layer), `css/tabletop-atlas.css`, `js/presentation/rendering/renderer.js` (draw
order, inked roads, furrowed fields), `js/presentation/rendering/entities.js`
(district plans, unit tokens), `js/presentation/rendering/building-art.js` (roof
courses and eaves), `index.html` (Options row), `js/core/persistence.js`
(persisted setting).
**Evidence:** `artifacts/tabletop-atlas-8.0/` with `world-zoom.png`,
`region-zoom.png`, `settlement-zoom.png`, `low-end-600x900.png`,
`legacy-off.png` and `README.md`.
**WebGL proof:** the shipped game runs Canvas 2D; the optional WebGL reference
path draws one cropped plate on the game canvas and never creates the compositor
layer. `tests/browser/tabletop-webgl.mjs` asserts that branch in the push
browser gate.
**Measured:** the canonical repository low-end gate passed at 33 ms p95 / 0 long
tasks (600 × 900, DPR 2, 4× CPU, Canvas2D, render scale 70, plate skipped). The
default 100% path was sampled in the same shared cloud browser with the feature
on and off: finish-on p95 16.8 ms / 1 long task (257 ms max); finish-off p95
16.8 ms / 0 long tasks. The single 257 ms long task is the one-time synchronous
plate build on the first allowed 100% frame; the sheet is cached after it, and
the 70% gate skips the build. The cached plate layer adds no measurable p95, and
the 100% path is inside the 55 ms budget in that browser. The canonical 70% gate
remains the CI budget.
**Degradation:** below 85% render scale the contour plate is skipped; the CSS
paper layer, frame, roads, fields, buildings and unit tokens remain. At 100% the
plate runs through region zoom and fades to zero by 0.88, so the rooftop object
kit stays legible. No control is clipped at either zoom.
**Done when:** the slice renders at 600 × 900, the settlement reads as one kit,
the old look remains behind the setting, and the evidence above is committed.
No frontier change in this slice; the chunk path adopts the finish in Phase 8
proper.

### Phase 9 — Painted World

**Goal:** the rich, hand-painted 2.1 look on every chunk, with the Classic Atlas
kept as a style.
**Depends on:** Phase 3 (chunk bake) and Phase 5 (hydrology); V0 can start now.
V1 needs Phase 3; V2 needs Phase 5; V3 needs V2; V4 needs V1 and the existing
road/field renderer, not Phase 6; V5 needs V1; V6 needs all.
**Files:** see §4.15. The new modules are `painted-palette.js`,
`painted-ground.js`, `canopy.js`, `painted-props.js`,
`cartography-overlay.js`, `map-style.js` and `css/painted-world.css`.
**Tests:** `tests/ui/painted-world.test.js`, `tests/browser/painted-world.mjs`,
`tests/browser/painted-low-end.mjs` (planned in V1/V6).
**Data:** no new world data. The finish reads the same height, biome, water, road
and settlement state; it adds a `mapStyle` display setting only.
**Risk:** art cost, readability and seam drift. Mitigation: bake-only stamps, LOD,
contact sheets, canopy fade, 100-seam test and the 55 ms gate.
**Done when:** the §4.17 acceptance matrix passes, fresh profiles start in Painted,
existing profiles keep Classic/Off, and both styles load from one save.

---

## 6. Overall acceptance criteria

### 6.1 Measured baseline

So the targets do not come from nowhere, here is the shipped baseline and the
gate:

| Measurement | Value | Source |
|---|---:|---|
| Frame p95, 8.0 low-end gate, 600 × 900, DPR 2, 4× CPU, 70% scale | **33 ms / 0 long tasks** | `artifacts/tabletop-atlas-8.0/README.md`, 2026-12-10 |
| Frame p95, 8.0 finish-on at 100%, shared cloud browser | **16.8 ms / 1 long task** | §8.0 record, 2026-12-10 |
| Frame p95, pre-Atlas 100% baseline | **33.3 ms** | `artifacts/player-session-final/summary.json`, six runs, 2026-12-09 |
| Long tasks, pre-Atlas 100% baseline | **7–16** | same file; not the current gate |
| Budget | 55 ms / 50 tasks | `AGENTS.md` |
| `sampleHeight()` | **0.493 µs per point** | Node run in this workspace, 2026-12-10, five runs, median |
| 128² chunk, height only | **8.08 ms** | same run |
| Near chunk, three fields | **about 24 ms** before hydrology, resources and bake | derived; Phase 1 measures the full path |

The 33 ms/0 task gate and the 16.8 ms finish-on sample are the current 8.0
evidence; the 33.3 ms / 7–16 task row is the pre-Atlas baseline and is kept for
context only. The architecture does not change the 55 ms / 50 task budget. After
each phase the same proof runs again. The targets below are acceptance limits, not
claimed measurements.

### 6.2 Acceptance list

The canonical current configuration is §1.4 (limits) and §2.3 (cache); the repeats
in §6.2, §7 and §8 must match it.

The endless world is done only when **every** point is proven:

1. **No artificial edge:** pan from the start region 4,500 tiles in four directions
   (past the shipped 4,096 guard) without a wall, a crash or a missing chunk, and
   assert that the ±1,000,000 camera guard does not overflow.
2. **Seam-free:** 100 random chunk borders with a maximum colour difference <= 2/255,
   plus 10 cliff/roof overhang seams with no clipped or doubled side face.
3. **Deterministic:** 1,000 random load orders produce byte-equal chunks; the same
   seed and coordinate always return the same value; two load orders produce the
   same event stream.
4. **Memory brake:** shipped 48 near + 180 far, 210 total, <= 16 MB terrain cache,
   stable chunk count and no evicted visible chunk after five minutes of pan. The
   25/120 figures are the post-worker target, not the current claim.
5. **Budget:** p95 <= 55 ms and <= 50 long tasks at 600 × 900, DPR 2, 4× CPU,
   software canvas.
6. **Old saves:** a schema-16 save loads pixel-equal inside, explores and opens the
   frontier; no data loss.
7. **Saving:** 200 chunk deltas and a 70,000-tile survey survive save/load exactly
   with no oldest-tile eviction; save size stays below 2 MB for a typical realm.
8. **Simulation:** 200 residents, trade, forest, water and geology run across chunk
   borders; no system reads a `W × H` world array in endless mode; every chunk
   biome id resolves through `gameplayBiome()` to a `BIOME_IDENTITY` face.
9. **Politics:** the ten provinces stay; frontier regions appear deterministically
   and only when needed.
10. **Classic Atlas:** the shipped ground, settlement kit and frame at `NEAR` and
    `DETAIL`, no clipped control, no text outside its panel.
11. **Documentation:** `docs/TECHNICAL_FOUNDATION.md`, `docs/WORLD_MAP.md`,
    `docs/TERRAIN_VISUAL_REFERENCE.md` and this plan §4.10–§4.17 describe the new
    state, not the old one.
12. **Painted World:** the §4.17 matrix passes; a fresh profile starts Painted,
    existing profiles keep Classic/Off, and the option switches live.
13. **Painted performance:** p95 <= 55 ms / <= 50 long tasks; extra bake <= 2 ms;
    terrain cache <= 16 MB; painted assets <= 8 MB; no per-frame filter or
    full-screen readback.
14. **Painted readability:** a selected unit and a road remain visible under the
    canopy; walkability, water depth and cliff height read at 25% and 100%.
15. **No baked labels:** all place names, the compass, the scale and the grid are
    overlay elements; turning the overlay off leaves a clean map.

---

## 7. Risks and mitigation

| Risk | Severity | Mitigation |
|---|---|---|
| Rivers jump at chunk borders | high | base relief without carves, coarse D8 network, local carve, 100-seam test |
| Old saves lose their look | high | version 4 unchanged, island adapter, hash comparison, blending only outside |
| Chunk generation stutters | high | worker, measured budget, near/far tiers, LOD, prefetch, eviction |
| Memory grows without bound | medium | shipped 48/180/210 cap + LRU + visible pins; 16 MB cap; 25/120 after the worker |
| Coordinates lose precision | medium | ±1,000,000 tiles, camera-relative math, boundary test |
| Pathfinding stays O(world) | high | nav chunks, portals, caps, no flood fill |
| Two truths for terrain | high | one sampler, one store, guard test against direct access |
| Visual costs frames | medium | bake-only, LOD, no per-frame filter, budget measurement |
| Save format grows too large | medium | deltas only, RLE, caps, validation |
| Climate feels random | medium | fixed start climate, 2,048-tile blend, region test |
| Painted art costs the frame | high | bake-only stamps, LOD, 2 ms extra bake, 55 ms gate |
| Canopy hides gameplay | high | canopy fade over selected units/roads, toggle, contact sheets |
| Style drifts into imitation | medium | original medium signature, no reference assets, art review |
| 14 climate faces drift apart | medium | one palette source (`BIOME_IDENTITY`), paired contact sheets |
| Existing profile loses its Atlas choice | medium | settings migration preserves explicit Off; no save field |
| 2.5D side face clipped at a seam | high | 2-tile relief apron; cliff/roof seam test |
| Painted stamp memory grows | medium | 8 MB asset budget; regenerate seasonal variants |
| Painted stamps show chunk seams | high | global sample coordinates, 1-tile apron, 100-seam test |

---

## 8. Open decisions

| Question | Recommendation | Reason |
|---|---|---|
| Chunk size 32 or 64? | **32** | shipped 48 near + 180 far (near 2 / far 1 sample) stays around 4–6 MB; a 4× CPU far bake measured 12–15 ms |
| Convert old saves or keep an island? | **island with a soft edge** | no data loss, no regeneration |
| Global or regional climate? | **start climate plus regional blend** | believable travel, no break at the start |
| Politics per region or per tile? | **per region (256)** | ten provinces stay readable, cost stays bounded |
| Maximum world size? | **±1,000,000 tiles** | floating-point safety, practically endless |
| Tabletop grid on by default? | **Classic: subtle on; Painted: off** | the painted sheet reads without a grid; the overlay is a toggle |
| Delete old docs or update them? | **update them** | `docs/TECHNICAL_FOUNDATION.md` is already stale |
| Painted World default? | **fresh profiles: painted; existing profiles keep Classic/Off** | the overhaul is the fresh default, but an explicit Off survives |
| Where does map style live? | **display settings, not a save field** | `tabletopFinish` is a settings key; no realm data migration |
| One finish or two? | **two, one renderer** | Classic is shipped and cheap; Painted is the new default |
| 2.5D or flat? | **2.5D side faces** | the reference reads height; flat top-down loses cliffs and roofs |
| Hard or soft shadows? | **hard object, soft slope** | the reference's light; baked, not per frame |
| Labels baked? | **no; overlay** | crisp at every zoom; the reference maps are label-free |
| Canvas or WebGL? | **Canvas-first; WebGL optional** | the shipped game is Canvas 2D; the finish must not require WebGL |
| Canopy? | **two layers, fade over units** | the forest reads as a wall; playability stays |

---

## 9. Commands and evidence

After each phase, from `game/`:

```sh
npm test
npm run spec:audit
npm run verify:evidence
```

For the frontier and visual proofs:

```sh
node tests/browser/infinite-frontier.mjs
node tests/browser/infinite-fog.mjs
node tests/browser/infinite-nav.mjs
node tests/browser/tabletop-atlas.mjs
node tests/browser/painted-world.mjs       # planned, V1+
node tests/browser/painted-low-end.mjs     # planned, V6
```

The painted commands are planned; the files do not exist until V1/V6. Every proof
must record commit, host, viewport, DPR, CPU throttle, detail level,
frame p95, long tasks and the real phase order. A green workflow alone is not proof;
`/version.json` on both hosts must carry the commit.

---

## 10. Documents to update

- `docs/TECHNICAL_FOUNDATION.md`: 160 × 160 and 3 samples are stale.
- `docs/WORLD_MAP.md`: separate the political map from the terrain map.
- `docs/TERRAIN_VISUAL_REFERENCE.md`: add the Classic Atlas and the Painted World.
- `docs/WORLD_KINGDOMS.md`: bind province anchors to world regions.
- `docs/SAVE_LOAD_DERIVED_VIEWS.md`: schema 17 and chunk invalidation.
- `docs/TERRAIN_PERFORMANCE.md`: chunk budget and bake measurement.
- `docs/README.md`: link this plan and its Painted World section.

The art bible is §4.10–§4.17 of this plan. Do not fork it into a second document
that can drift; a player-facing style note may link to it.

---

## Appendix A — Direct consumers of the world arrays

This list is measured at the base commit and is worked through in phase 2. It
contains production files only, no tests.

### A.1 `state.heightMap`, `state.moistureMap`, `state.temperatureMap` (25)

```text
js/systems/biome-resource-state.js
js/systems/geology.js
js/systems/special-biome-state.js
js/systems/forest-gathering.js
js/systems/forest-succession.js
js/systems/goblin-tide.js
js/systems/cross-biome-state.js
js/systems/construction.js
js/systems/expeditions.js
js/systems/resource-geography.js
js/systems/fields.js
js/systems/water.js
js/world/volcano-hazards.js
js/world/transition-biomes.js
js/world/winter-economy.js
js/world/snow-hazards.js
js/world/vegetation-density.js
js/world/entities.js
js/world/coast-hazards.js
js/world/building-forms.js
js/world/world.js
js/presentation/forest-atlas-panel.js
js/presentation/rendering/minimap.js
js/presentation/rendering/terrain.js
js/presentation/rendering/terrain-webgl.js
```

### A.2 `state.explored` (15)

```text
js/systems/biome-resource-state.js
js/systems/special-biome-state.js
js/systems/goblin-tide.js
js/systems/expeditions.js
js/systems/roads.js
js/systems/forest-presentation.js
js/presentation/rendering/special-biome-render.js
js/core/save-runtime.js
js/presentation/rendering/biome-identity-render.js
js/presentation/rendering/optical-atmosphere.js
js/presentation/rendering/goblin-tide-render.js
js/presentation/rendering/minimap.js
js/presentation/rendering/renderer.js
js/world/world.js
js/presentation/rendering/terrain.js
```

Rule: none of these files gets its own chunk access. They call `sampleTerrainAt()`,
`exploredAt()` or the matching domain adapter. The phase-2 guard test checks exactly
that.

---

## 11. Phase 1 implementation record (3.117.0)

Implemented from base `462635a` on the endless-world branch.

### What shipped

- `js/world/frontier.js`: deterministic open field, 32-tile blend to the exact
  legacy rim, connected river curves, sparse exploration and save DTO.
- `js/world/chunk-store.js`: 32-tile near/far bakes, hillshade, baked vegetation,
  per-chunk fog, prefetch, LRU eviction and stats. Near chunks keep no full
  sample arrays; far chunks keep only their baked canvas.
- `world.js`, `terrain.js`, `camera.js`, `minimap.js`, `renderer.js`,
  `villagers.js`, `construction.js`, `resource-geography.js` and `roads.js`
  accept negative coordinates and route outside reads through the field.
- The forge has no size selector, defaults to **Inland frontier · connected
  edge**, labels the preview **ENDLESS START REGION · SEEDED CORE**, and the
  random start chooses inland or high valley so the default rim is walkable.
- A save without `frontier` restores in `mode: "island"`; the legacy arrays stay
  exact and the outside still generates on demand.

### Measured on the cloud preview (593 × 343, software canvas)

| Run | Bakes | Evictions | Chunks after | Long tasks | p95 frame | Max frame |
|---|---:|---:|---:|---:|---:|---:|
| 40 drags, zoom 0.18 (far tier) | 328 | 140 | 180 far + 8 near = 188 | 0 | 16.8 ms | 16.8 ms |
| 30 drags, zoom 1 (near tier) | 364 | 154 | 210 total (cap) | 0 | 16.8 ms | 33.4 ms |

- Near bake at 2 samples/tile: 13.3–16.1 ms last, 22.9–23.8 ms average over 8
  chunks.
- Far bake at 1 sample/tile: 4.7–5.0 ms average.
- The near tier bakes at most one chunk per frame; the far tier never keeps a
  full sample array. The 210-chunk cap held under 550 tiles of travel.

### Browser proof

- `docs/endless-world/endless-start.png` — a new inland realm on the endless
  start region.
- `docs/endless-world/endless-north-seam-tent.png` — the former north rim with a
  tent construction site outside it and no seam or black gap.
- `docs/endless-world/endless-north-seam-final.png` — the same rim with the fog
  boundary visible inside the old rectangle.
- `docs/endless-world/endless-oldsave-island.png` — a save without `frontier`
  restored as a bounded island at the old centre.
- Save/reload at `(2946, -250)` restored the tent at `(87, -4)` and roads at
  `86:-4` and `88:-4`; villager `findPath` crossed from `(88, 1)` to `(88, -4)`.

### Limits

- The outside uses the shared terrain palette and a baked vegetation pass in
  this phase. The Phase 2 art pass in §12 supersedes that limit with the authored
decoration pass.
- Sea-ringed styles stay selectable for players who want them, but only inland
  and high valley guarantee a walkable rim in every direction.
- The minimap is a camera-following window outside the old rectangle; the
  political world map still describes the old realm.

---

## 12. Phase 2 implementation record (same release line)

The frontier now uses the start region's authored render pass, not a second
stipple style. The goal is visual: a player who crosses the former edge must see
the same ground, seasonal face, trees, understorey, rocks, shore props, shadows,
fog and minimap language on both sides at every reachable zoom.

### What shipped

- **Shared decoration pass.** `drawTerrainDecorations` takes `endless` bounds
  and reads `isExploredAt`, so the existing tree, forest-floor, understorey,
  grass, rock, mountain, coast, snow and shore code runs on explored frontier
  tiles. Canvas mode builds a transparent frontier-only overlay above the chunk
  ground (four legacy tiles of margin for canopy overhang); WebGL uses the same
  pass over the whole visible field. The old placeholder blob vegetation was
  removed from the chunk bake.
- **Ground parity.** The chunk bake uses the same per-biome grain, bilinear
  biome tint and seasonal snow/foliage face as the founded realm. A forty-day
  season key re-bakes the visible chunks when the calendar changes, with a
  crossfade over the old canvas.
- **No resolution switch.** Both tiers bake at 2 samples/tile (the shipped
  ground resolution). A tier change crossfades the finer bake over the coarser
  one for 420 ms. The tier remains a cache-residency policy: 48 near, 180 far,
  210 total, LRU with visible chunks protected.
- **Minimap.** The frontier window uses `terrainColor` plus the same biome tint
  and deterministic grain as the main bake. The zoom label no longer prints
  `undefined` at the deepest level.
- **Test blindness fixed.** `tests/browser/e2e.mjs` builds a sorted fingerprint
  of every `state.frontier.explored` key, includes the schema version, mode and
  count, seeds a real northwest patch, proves the fingerprint changes when one
  tile is removed or added, and compares it through the paused probe, the
  save/load path and the successful import. Telemetry stays excluded.

### Measured on the cloud preview

593 × 343 software canvas, min zoom 0.18, paused simulation with player camera
keys. Each direction travelled over 300 tiles past the former edge.

| Direction | Tiles past edge | Bakes | Chunks after | Evictions | Bake avg | p95 frame | Max frame | Long tasks |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| West | 312 | 48 | 48 far | 0 | 14.1 ms | 16.8 ms | 50.0 ms | 0 |
| East | 301 | 100 | 100 far | 0 | 12.9 ms | 16.8 ms | 33.4 ms | 0 |
| North | 312 | 178 | 178 far | 0 | 12.6 ms | 16.8 ms | 100.1 ms frame gap | 0 |
| South | 301 | 250 | 180 far (cap) | 70 | 12.3 ms | 16.8 ms | 50.1 ms | 0 |

- Near tier, zoom 0.34–1: 16 near bakes, 10.9 ms last, 12.2 ms overall
  average, p95 16.7 ms, max 33.4 ms, zero long tasks.
- Save/reload at the deep frontier restored all 29,237 explored tiles, the same
  seed, camera and zoom, in `mode: "endless"`.
- The chunk cap held at 180 far with 70 evictions after a 300-tile south run;
  no chunk leak and no long task.

### Limits

- The ground bake is still 2 samples per tile, while the founded realm's raster
  is 4; the authored decoration layer carries the close-range detail on the
  frontier. Raising the chunk bake to 4 samples would exceed the one-bake-per-
  frame budget without a worker.
- The topographic contour ink is still a legacy-rectangle layer. It is not
  visible at close zoom (where the frontier art is compared) and the legacy
  interior is normally fogged at summary zoom.
- The decoration overlay rebuilds after the camera settles, as the legacy
  detail layer always has; while a pan is in flight the previous raster is
  transformed and newly exposed tiles wait for the settle.

---

## 13. Revalidation at `0eff671` (2026-12-10)

**Scope:** read-only audit of the shipped tree; no runtime code changed. The base
was `bbcc802`; this section records what the current code proves and what it does
not. The target architecture is unchanged; the corrections below replace stale
statements in §1.4–§1.7 and §2.4.

### 13.1 Phase status at this HEAD

| Phase | State | Evidence |
|---|---|---|
| 0 plan | complete | this file, linked from `docs/README.md` |
| 1 coordinates/frontier | shipped | `frontier.js`, `chunk-store.js`; 3.117.0 |
| 2 frontier art | shipped | shared decorations, 2-sample tiers, 48/180/210 |
| 3 chunk bake/camera | implemented in this branch | camera guard at ±1,000,000 tiles, one-bake-per-frame chunks, far clip guard |
| 4 exploration | implemented in this branch | 1,024-bit chunk bitsets, no 60,000 prune, schema 17 validation |
| 5 resources/hydrology | not yet | full `W × H` arrays and one hydrology grid |
| 6 navigation | not yet | `getReachableTiles()` floods the legacy walkable field |
| 7 persistence | partial | schema 17 compact frontier chunks; resource envelope remains the target |
| 8.0 Classic Atlas | shipped | `artifacts/tabletop-atlas-8.0/` |
| 8 proper (chunk Classic) | not yet | plate is legacy-only, 1024 px cap |
| 9 Painted World | planned | §4.10–§4.17 |

### 13.2 What the current “endless” really is

- The start region is still `resolveWorldDimensions()`: 128–576 tiles, normally
  176. `WORLD_SIZES` still exists; random starts force `standard`; the forge label
  already says “ENDLESS START REGION · SEEDED CORE”, but `renderWorldPreview()`
  still paints the selected rectangle.
- Outside it, `sampleFrontier()` is a **stateless terrain/exploration field**, not
  the one simulation sampler. `chunk-store.js` is a render cache: 32-tile bakes,
  48 near / 180 far / 210 total, 2 samples/tile, LRU. It has no forest, resource,
  water, navigation or save payload.
- Exploration is a dense legacy `state.explored` array plus one 1,024-bit
  `Uint32Array` per explored 32-tile chunk. The old 60,000-row prune is gone;
  malformed or oversized schema-16 rows are rejected by name during migration.
- The `FRONTIER_LIMIT` guard is now 1,000,000 tiles in every direction. It is a
  safe-integer guard, not a visible border; the old ±4,096 camera wall is gone.
- `frontier.js` and `terrain-model.js` are still two field paths; the 32-tile
  blend hides the join, so a visual comparison can pass while the underlying
  values differ. The target sampler has one owner.
- The current `chunk-store` uses `classifyTerrain` for its bake; the rich
  `classifyBiome` is not the chunk’s single classifier. Phase 3/5 unify this.

### 13.3 Highest-risk findings

| Gap | Why it matters | Phase |
|---|---|---|
| No single sampler | `frontier.js` and `terrain-model.js` can disagree; the seam is hidden by a blend | 3 |
| No simulation chunk | The render cache cannot own forest, resources, water, nav or saves | 3–7 |
| Roads are half-signed | Negative roads save but do not affect travel; the grid is `W × H` | 4 / 6 |
| Seats clamp to zero | A negative or far settlement seat is moved to the origin; 24-seat cap | 6 |
| Households reject negatives | Frontier homes fail validation | 6 / 7 |
| War/expedition/politics clamps | Raids use 160, exactly 8 expedition sites, 10 provinces | 6 / 7 |
| Fauna and hazards are core-only | 240/480 caps and modulo `W/H` hazard coordinates | 5 / 7 |
| Frontier is not the whole simulation | Chunk bitsets and schema 17 are durable, but forest, resources and hydrology still use the core arrays | 5–7 |
| Classic is legacy-only | The plate is 1024 px and skipped above 0.88; no chunk finish | 8 / 9 |

### 13.4 Corrections applied to this plan

- The §1.4 road row now says “negative save/placement, positive lookup” instead of
  “save rejects negative”.
- The §1.5 chunk row now says “shipped render cache” instead of “none”; the terrain
  and rendering rows now say “extend”, not “rebuild from nothing”.
- The §1.7 preview row now says “label shipped, rectangle still painted”; the
  randomizer and `WORLD_SIZES` rows now match the forge behavior.
- The §2.4 key grammar and the §2.10 politics rules now match the shipped roads and
  the 10-province catalogue.
- Phase 1 and Phase 2 are marked as shipped slices, not unchecked future work; the
  remaining facade and simulation store are explicit.
- The new §4.10–§4.17 Painted World track and Phase 9 are added; the Classic 8.0
  record is unchanged.
- The map-style rule is now a settings migration, not a save field; an explicit
  Off survives and no realm data is migrated.
- The Painted layers have one owner each; the 2.5D relief apron and the 8 MB asset
  budget are in §4.12/§4.14; the random inventory is §1.4.4.
- The summary now says the core simulation is fixed; buildings and roads are
  mixed (placeable/saved, not fully simulated outside).

### 13.5 The art decision

The visual request is not a palette swap. §4.10–§4.17 define a second stage with
2.5D relief, one north-west light, saturated material flats, two-tier coloured ink,
cluster detail, a two-layer canopy and a separate cartography overlay. The shipped
Classic Atlas remains a style; a fresh profile starts in the Painted World, and
an existing profile keeps its Classic/Off choice. V0 can start now with three
style tiles and the palette; V1 needs Phase 3. No reference asset, tile or layout
is copied. No Painted World pixels exist at this HEAD; V0 is the first artifact.

### 13.6 What this revalidation does not prove

The Phase 3, Phase 4 and Prompt 2 claims above come from the code and the focused
tests in this branch; the deployed build still has to pass the proofs in §9 —
`/version.json`, the browser gate and the measured frame log — before any claim of
completion. Phases 5–7 and Phase 9 remain estimates and acceptance targets. No
Painted World artifact exists at this HEAD; V0 is the first. The next phase must
run the same proofs after every slice, not only at the end of the plan.

### 13.7 Next slices after this plan

1. **Prompt 2:** durable coordinates, IDs, negative-safe chunks, camera-local
   rendering and a versioned open field. This is implemented in
   `js/world/coordinates.js`; the boundary bits are masked to the tile guard.
2. **Prompt 3:** macro geography, geology, rare regions and on-demand chunk
   records. This is implemented in `js/world/geography.js` and
   `js/world/chunk-generation.js`; old realms keep generator version 1.
3. **Phase 4:** durable chunk exploration and schema 17. This is implemented;
   V1 (the 14 climate ground faces) is the next visual slice.
4. **Phase 5 + V2:** chunk hydrology and the 2.5D relief/water pass.

Each slice ends with its own acceptance row, a browser proof and a commit that
`/version.json` can identify.

## 14. Living Frontier (3.130.0)

Prompt 6 turns generated land into playable territory without adding a second
engine or a parallel political state. The shipped integration is documented in
[LIVING_FRONTIER.md](LIVING_FRONTIER.md) and audited as section `P6` in
[SPEC_COVERAGE_AUDIT.md](SPEC_COVERAGE_AUDIT.md):

- **Global movement and transport**: `js/simulation/chunk-navigation.js` runs a
  signed-coordinate coarse A* over loaded and unloaded chunks (road discount,
  bridge crossings, mountain pass and forest costs). `js/systems/road-network.js`
  plans and builds connected multi-chunk road networks, raises persisted
  bridges through `js/systems/roads.js`, and restores routes after load.
  Villager pathfinding keeps the legacy dense grid for the heartland and falls
  back to the global router for frontier buildings and far destinations.
- **Deterministic regional resources and ecology**: `js/systems/regional-simulation.js`
  derives each chunk profile from five ground samples and world coordinates,
  advances at most 24 sparse chunks per year in round-robin order, and stores
  only changed chunks. Loaded chunks stay with live per-tile simulation and
  catch up deterministically; unloaded chunks advance forest, soil, water,
  deposits, wildlife, simplified production, population, trade and regional
  hazards. The ledger is part of save schema 19 and mirrors delta rows into the
  existing `resources`, `animals`, `events` and `roads` envelope domains.
- **Politics on the same world map**: `js/systems/frontier-polities.js`
  discovers provinces from explored 8 × 8 chunk regions, assigns them to the
  crown, one of the four diplomatic realms or an independent frontier kingdom,
  and reads and writes the existing diplomacy, trade, missions and world-map
  history ledgers. `js/presentation/world-map-panel.js` renders frontier crowns,
  provinces and power centres.
- **Persistence**: save schema 19 (`regional`) migrates schema 18 realms with an
  empty ledger, validates and bounds every stored field, and restores
  deterministically. The old finite world remains generator version 1 with
  unchanged terrain; new regions use the open-field generator.
