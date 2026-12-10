# Infinite World 2.1 — Inventory, Target Architecture and Implementation Plan

**Status:** Prompt 1 (this document) is complete. Phase 0 is this file. Phase 1,
the Phase 2 frontier art/verification pass and Phase 8.0 **Tabletop Atlas** are
shipped in 3.117.0; the live `/version.json` is authoritative for the current
runtime head. See §4 and §12 for the shipped scope, measured numbers and limits.
Phases 3–7 and Phase 8 proper remain the plan.
**Base:** `ulmweb-branch`, commit `bbcc802`, game version 3.117.0.
**Authority:** Binding basis for Prompt 2 and every later implementation phase.

## 0. Result

The world today is a **finite raster**: one seed produces exactly one rectangle of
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
| 9 | `migrateSaveSnapshot()` → `validateSaveSnapshot()` → `restoreSaveSnapshot()` | schema 16, checks, `initWorld()`, then overlays |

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
| `js/world/frontier.js` | deterministic field, 32-tile blend, explored Map | runtime; explored is saved |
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
| `js/core/save-validation.js` | schema 16, caps and shape checks | persistence contract |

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
| `js/core/save-validation.js` roads, `js/systems/forest-succession.js`, `js/systems/forest-gathering.js` | key pattern `^\d+:\d+$` | negative coordinates are rejected; frontier ledgers west and north of the origin are lost |
| `js/world/world-regions.js` | ten provinces with `0…1` anchors | politics is bound to one map |
| `js/systems/goblin-tide.js` | A* allocates `Int32Array(total)` over all terrain pixels | every wave costs the whole world |
| `js/world/terrain-model.js` `initNoise`, `js/core/state.js` `randomStreams` | one global permutation and RNG stream | generation depends on visit order; the frontier core is stateless. Target: no global stream in endless generation. |
| `docs/TECHNICAL_FOUNDATION.md` | states 160×160 and 3 samples | document is stale against the code |
| terrain and fog consumers | 25 files read `state.heightMap` / `moistureMap` / `temperatureMap`, 15 read `state.explored` | changing `js/world/world.js` alone does not reach the simulation (Appendix A) |

### 1.4.1 Shipped endless guard (3.117.0)

| Location | Value | Effect today | Status |
|---|---|---|---|
| `js/world/frontier.js` `FRONTIER_LIMIT` | **4,096 tiles** | camera, roads, build placement and pointer input stop at ±4,096; the surveyed frontier is far smaller | current guard; Phase 3/7 raises it |
| `js/world/frontier.js` `FRONTIER_EXPLORED_LIMIT` | **60,000 tiles** | the oldest explored tile is evicted; a long survey loses its first fog history | current save brake; Phase 4 removes it |
| `js/world/chunk-store.js` `FRONTIER_NEAR_LIMIT`, `FRONTIER_FAR_LIMIT`, `FRONTIER_TOTAL_LIMIT` | **48 / 180 / 210** | far chunks evict in LRU order; visible chunks are pinned | shipped; 25 / 120 is the post-worker target |
| `js/world/chunk-store.js` tier samples | **2 / 2** | both tiers bake at 2 samples/tile to avoid a resolution switch | shipped; 4 near / 1 far is the post-worker target |
| `js/presentation/camera.js` `ENDLESS_ZOOM_MIN` | **0.18** | the far tier is the floor; 0.10 is not reachable | shipped; 0.10 needs the worker |

### 1.4.2 Branches that bypass the legacy limits

| Legacy limit | Endless branch | Shipped behavior |
|---|---|---|
| `clampCamera()` clamps to world pixels | `js/presentation/camera.js:103-114` | ±4,096 tiles; no legacy rectangle |
| Pointer, build and roads reject outside `0…W/H` | `js/presentation/input.js:396`, `js/presentation/build-mode.js:94`, `js/systems/roads.js:182` | negative coordinates accepted within ±4,096 |
| `getHeightAt()` returns 0 outside the array | `js/world/world.js:342` | frontier sample outside the arrays |
| `revealArea()` clamps to `0…W/H` | `js/world/world.js:436` | frontier explored Map outside |
| One full-world ground bake | `js/world/chunk-store.js`, `js/presentation/rendering/terrain.js` | per-chunk 64 × 64 bakes, 32 × 32 fog, endless bounds |
| Minimap loops every tile | `js/presentation/rendering/minimap.js:188` | camera-following local window and shared palette |
| Renderer loops clamp to `worldWidth()` | `js/presentation/rendering/renderer.js` | frontier branches; legacy loops stay for the founded realm |

### 1.5 Present, missing, rebuild

| Area | Present | Missing | Needed |
|---|---|---|---|
| Terrain | deterministic seed, 14 climates, palettes, hillshade | coordinate sampler without world normalization | **rebuild** `sampleHeight` into an endless core; old paths stay |
| Rivers | D8, lakes, banks, hydrology, 26 water classes | cross-chunk, order-independent source | **new** coarse catchment network plus local carve |
| Chunks | none | cache, lifecycle, budget | **new** `js/world/chunk-store.js` |
| Rendering | visible crop, detail layer, LOD, bake cache | chunk bakes, LOD bands, seam guarantee | **rebuild** `drawBakedGround` |
| Fog and minimap | present, world-sized | per-chunk masks, local window | **rebuild** |
| Resources | deterministic per tile, ledger | query without a `W × H` array | **rebuild** to `resourceAt()` plus ledger |
| Hydrology | derived grid | query per tile and chunk | **rebuild** to chunk grid plus coarse network |
| Pathfinding | collision, local steps, existing hierarchy | chunk-wide hierarchy without a world flood | **extend** the existing path |
| Persistence | schema 16, migrations, validation | world envelope, chunk deltas, offsets | **new** schema 17 |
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
| Roads and trade routes | `js/systems/roads.js`, `js/systems/world-map.js` | `"x:y"`, positive integers | negative key grammar plus existing caravans | 4 |
| Inhabitants and animals | `js/simulation/villagers.js`, `js/world/forest-fauna-ecology.js`, `js/systems/forest-fauna.js` | local movement, world flood fill | nav chunks; fauna stays per tile | 6 |
| Seasons and climate | `js/world/season.js`, `js/world/weather.js`, `js/systems/climate-drift.js` | no world size | unchanged; regional climate blend | 1 |
| Natural disasters | `js/systems/environmental-hazards.js`, `js/world/volcano-hazards.js`, `js/world/snow-hazards.js`, `js/systems/hazard-scars.js` | partly arrays, partly coordinates | coordinate ledger plus chunk sampler | 5 |
| Political provinces and kingdoms | `js/world/world-regions.js`, `js/systems/world-map.js` | `0…1` anchors | region (256) plus catalogue | 7 |
| Expeditions and discoveries | `js/systems/expeditions.js`, `js/systems/biome-resource-state.js`, `js/systems/special-biome-state.js` | fixed site count, array exploration | site rings around the start region, chunk exploration | 7 |
| Rare biomes and atlas | `js/systems/biome-resource-state.js`, `js/systems/special-biome-state.js` | one atlas per world | atlas per region | 5 |
| Map layers and UI | `js/presentation/rendering/renderer.js`, `js/presentation/rendering/ui.js` | `worldW` loops | visible chunks | 3 |
| Save and load | `js/core/save-runtime.js`, `js/core/save-validation.js`, `js/core/save-migrations.js` | rectangular world | world envelope, schema 17 | 7 |

### 1.7 Founding flow

The first screen still sells a finite map. That must change with the world
architecture, or the game opens with a false promise:

| Location | Today | Target |
|---|---|---|
| `js/app/main.js` `renderPreview()` | `renderWorldPreview()` paints the whole world and sets `world-preview-size` to `dims.w + " × " + dims.h + " TILES"` | paints the **start region** and writes `ENDLESS · START REGION 176 × 176` |
| `js/app/start-randomizer.js` | picks from `WORLD_SIZES` and `WORLD_SHAPES` | picks start climate, start biome style and a start point; no world size |
| `js/world/terrain-model.js` `WORLD_SIZES` | seven sizes from 128 to 576 | only start-region size (128 / 176 / 224) for the first map |
| `js/world/terrain-model.js` `WORLD_SHAPES`, `shapeField()` | five shapes normalized to `0…1` | five **regional styles** (continent, archipelago, coast, inland, valley) used as the start-region mask and as the neighbour-region rule |
| `js/world/terrain-model.js` `renderWorldPreview()` | draws the whole rectangle | takes `bounds` and draws only the start region plus a soft edge |

The player still sees a map they understand, but it is a view, not a promise of an
end. Size and shape remain style choices; they are simply no longer the world.

### 1.8 Prompt 1 coverage

| Prompt 1 item | Where it is answered |
|---|---|
| `world.js`, `terrain-model.js`, `biome-generation.js`, `water.js`, `world-regions.js` | §1.1 data flow, §1.2 owners, §1.4 limits, §1.6 preservation |
| `systems/world-map.js` | §1.2 (schematic), §2.10 politics |
| `renderer.js`, `state.js`, `config.js` | §1.1, §1.2, §1.4, §2.5 |
| `save-runtime.js`, `save-migrations.js`, `save-validation.js` | §1.2, §2.11, §3.2–§3.3, Phase 7 |
| `WORLD_W`, `WORLD_H`, `WORLD_SIZES`, `resolveWorldDimensions()`, `sampleHeight()`, `getWorldData()`, `initWorld()` | §1.4 |
| Camera, placement, exploration, hydrology, saves and global RNG limits | §1.4, §2.3, §2.6, §2.11 |
| Every existing system preserved | §1.6, §6.2 |
| Coordinate levels, chunk lifecycle, async/unload, persistence, deltas, cross-chunk systems, LOD, old saves | §2.1–§2.12, §3 |
| Files, modules, dependencies, data, migrations, tests, risks, acceptance | §5–§8 |
| Tabletop Atlas visual overhaul | §4, Phase 8.0 |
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
  Phase 1–2 guard is **±4,096 tiles** (`FRONTIER_LIMIT`); it is a safety stop far
  outside the surveyed area, not the final range. See §1.4.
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
| `biomeIds` | `Uint8Array(32 × 32)` |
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

Key grammar: every ledger uses `^-?\d+:-?\d+$`. `js/systems/geology.js` and
`js/systems/water.js` already allow negative values. `js/core/save-validation.js`
(roads), `js/systems/forest-succession.js` and `js/systems/forest-gathering.js` reject
them today; phase 2 changes the validators and migrates existing keys. Without that
change, the frontier west and north of the origin loses its roads, forest succession
and harvest times.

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
- The start region holds today's ten provinces and five crowns.
- Frontier regions get a small deterministic province list from the same catalogue
  (name, resource, yield) when needed. The `worldMap` cap stays; new regions become
  active only when the player enters them.
- `js/systems/world-map.js` stays a yearly, bounded task. It never iterates the whole
  world, only active regions.

### 2.11 Legacy saves

This is the most delicate part. An old save must stay **exactly the same inside**.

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

### 3.2 World envelope (save schema 17)

```js
world: {
  version: 1,
  mode: "endless" | "legacy",
  seed: 123456,
  chunkSize: 32,
  terrainVersion: 5,
  start: { x: 880, y: 880 },
  legacyBounds: { w: 176, h: 176 } | null,
  keyGrammar: "^-?\\d+:-?\\d+$",
  knownRegions: [ { rx, ry, climate, discovered } ],
  exploredChunks: [ { cx, cy, rle: [start, run, ...] } ],
  chunkIndex: [ { cx, cy, domains: ["forest", "geology", "water"] } ],
  limits: { maxChunks: 4096, maxExploredChunks: 8192 } // chunk counts
}
```

Rules:

- `maxChunks` and `maxExploredChunks` are **chunk counts**, not the 4,096-tile
  `FRONTIER_LIMIT`.
- `chunkIndex` is only an index. Data lives in the existing modules.
- Every domain ledger gets a coordinate-based form. Existing fields stay readable;
  migration is additive.
- Negative coordinates are valid. The key grammar is in the envelope so old and new
  saves stay distinguishable.
- No base64, no binary file. JSON with arrays, like today's saves.
- Caps are checked on save **and** on load.
- `knownRegions` is capped at 256 entries; older regions are re-derived from the
  deterministic catalogue.

### 3.3 Validation rules

- `cx, cy` are integers in ±31,250 (which is ±1,000,000 tiles).
- Ledger keys match `^-?\d+:-?\d+$`; leading zeros and `-0` are forbidden. Old saves
  with positive keys stay valid.
- `rle` is an even list of non-negative integers, sum exactly 1,024.
- `chunkIndex` has at most 4,096 **chunks** (entries).
- `exploredChunks` has at most 8,192 entries.
- Every coordinate in a ledger is checked against the play range.
- Unknown domains are ignored, not deleted.
- A save with `mode: "endless"` and no `seed` is rejected.

---

## 4. Visual overhaul — “Tabletop Atlas”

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
| `js/presentation/rendering/tabletop-palette.js` | **8.0 shipped:** shared ink/paper/material palette; later: 14 climate tables |
| `js/presentation/rendering/terrain.js` | bake call and LOD selection |
| `js/presentation/rendering/terrain-atlas.js` | seam and grain variant checks |
| `css/tabletop-atlas.css` | **8.0 shipped:** frame, cartouche, legend, paper texture, responsive rules |

### 4.9 Visual acceptance

- A contact sheet with six biomes at `NEAR` and `DETAIL`, all from real generated
  tiles.
- A settlement contact sheet at `NEAR` and `DETAIL`: hall, houses, market, roads,
  fields, dock, carts and villagers in the same finish.
- A player still at 600 × 900, DPR 2, with HUD and no clipped control.
- A before/after comparison of the same tile crop and seed.
- Proof that p95 and long tasks stay inside the budget; bake time in the log.
- No text outside its panel, no horizontal overflow, no dead controls.

---

## 5. Implementation sequence

Every phase is playable, testable and deployable on its own. Phases 1–7 are
sequential; no phase starts before the previous one meets its acceptance criteria.
Phase 8.0 was the exception: it used only the legacy bake and ran in parallel
with Phases 1–2 after Phase 0. It is shipped; Phase 8 proper remains planned.

### Phase 0 — Inventory (this order)

**Goal:** this file is the binding basis. No runtime change.
**Files:** `game/docs/INFINITE_WORLD_ARCHITECTURE.md`, index line in `docs/README.md`.
**Tests:** document check only.
**Risk:** the plan goes stale. Mitigation: every phase updates its rows here.
**Done when:** the plan is in the repository and every limit is cited by path and
symbol. **Met:** this file is linked from `docs/README.md`; Phases 1–2 are recorded
in §11–§12.

### Phase 1 — Coordinates and sampler

**Goal:** a pure endless terrain core that can reproduce old worlds byte-equal.
**New files:** `js/world/coords.js`, `js/world/infinite-terrain.js`,
`js/world/tabletop-palette.js` (data only).
**Changes:** `js/world/terrain-model.js` exports `sampleHeightV5` and `climateAt`;
`classifyTerrain` stays; `initNoise` stays for version 4.
**Measurement:** `sampleHeight()` costs 0.493 µs per point here; a 128² chunk costs
8.08 ms for height alone. Phase 1 measures the full v5 sampler and sets the chunk
budget from that value. Expect 18–25 ms per near chunk, which means worker
generation.
**Data:** no new save fields.
**Tests:** `tests/world/coords.test.js`, `tests/world/infinite-terrain.test.js`
(order, seam, negative coordinates, climate blend, version fidelity).
**Risk:** the old path changes. Mitigation: version 4 stays untouched; a parity test
over 10,000 random points.
**Done when:** version 5 samples at 1,000 random points without a world size, is
order independent, and version 4 returns exactly today's values.

### Phase 2 — Chunk store and query adapter

**Goal:** terrain queries go through chunks without changing the game.
**New files:** `js/world/chunk-store.js`, `js/world/world-extent.js`,
`js/world/chunk-worker.js`.
**Changes:** `js/world/world.js` `getHeightAt`, `getMoistureAt`, `getTemperatureAt`,
`getBiomeAt`, `isWaterAt` and `revealArea` delegate to the store; legacy arrays stay
as an adapter.
**Tests:** `tests/world/chunk-store.test.js` (LRU, cap, eviction, reload equality,
pin, memory budget).
**Consumers:** 25 files read `state.heightMap` / `moistureMap` / `temperatureMap`,
15 read `state.explored` (Appendix A). They get an adapter before `js/world/world.js`
changes. Without that step, phase 5 breaks in about 40 files at once.
**Worker:** `js/world/chunk-worker.js` generates and transfers arrays. Without a
worker: a 4 ms time slice with a loading veil, never a frame block above budget.
**Risk:** two paths for the same query. Mitigation: a guard test forbids direct
`state.heightMap` access outside the adapter, `js/world/world.js` and tests.
**Done when:** near and far tiers run, eviction and reload are byte-equal, the 40
consumer adapters are green, and every existing terrain test passes.

### Phase 3 — Chunk bake and camera

**Goal:** the player can pan without an edge; the image comes from chunk bakes.
**Camera:** replace the shipped `FRONTIER_LIMIT = 4,096` tile guard with the
±1,000,000 play range, then `clampCamera()` clamps only to that guard;
`ENDLESS_ZOOM_MIN` moves from 0.18 to the 0.10 target after the worker. The old
minimum stays for legacy realms.
**Changes:** `js/presentation/rendering/terrain.js` `drawBakedGround`, `getFogCanvas`,
`visibleTileBounds`; `js/presentation/camera.js` `clampCamera`, `centerCamera`,
`resize`; `js/presentation/rendering/minimap.js`; `js/presentation/rendering/renderer.js`
edge loops; `js/presentation/rendering/biome-identity-render.js`.
**Tests:** `tests/rendering/chunk-bake.test.js` (seam, LOD, visible chunks),
`tests/browser/infinite-frontier.mjs` (600 × 900, DPR 2, 4×, software canvas,
a 4,500-tile pan and a ±1,000,000 camera assertion, no console errors, p95 inside
budget).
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

**Goal:** schema 17, old saves as an island, new saves endless.
**Changes:** `js/core/save-validation.js`, `js/core/save-migrations.js`,
`js/core/save-runtime.js`, `js/world/world-extent.js`.
**Tests:** `tests/core/save-infinite.test.js`, `tests/core/save-legacy-island.test.js`,
`tests/core/save-migration-17.test.js`.
**Risk:** old saves lose terrain. Mitigation: version 4 stays, the island is built
from the same arrays, hash comparison before and after load.
**Done when:** a schema-16 save loads byte-equal inside, opens the frontier, and a
save/load round trip with 200 chunk deltas is exact.

### Phase 8 — Tabletop Atlas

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

---

## 6. Overall acceptance criteria

### 6.1 Measured baseline

So the targets do not come from nowhere, here is today's state:

| Measurement | Value | Source |
|---|---:|---|
| Frame p95, 600 × 900, DPR 2, 4× CPU, detail `default` | **33.3 ms** | `artifacts/player-session-final/summary.json`, six runs, 2026-12-09 |
| Long tasks in the same window | **7–16** | same file |
| Budget | 55 ms / 50 tasks | `AGENTS.md` |
| `sampleHeight()` | **0.493 µs per point** | Node run in this workspace, 2026-12-10, five runs, median |
| 128² chunk, height only | **8.08 ms** | same run |
| Near chunk, three fields | **about 24 ms** before hydrology, resources and bake | derived; phase 1 measures the full path |

The old values come from commit `db1f09e`; the architecture does not change them.
After each phase the same proof runs again. The targets below are acceptance limits,
not claimed measurements.

### 6.2 Acceptance list

The canonical current configuration is §1.4 (limits) and §2.3 (cache); the repeats
in §6.2, §7 and §8 must match it.

The endless world is done only when **every** point is proven:

1. **No artificial edge:** pan from the start region 4,500 tiles in four directions
   (past the shipped 4,096 guard) without a wall, a crash or a missing chunk, and
   assert that the ±1,000,000 camera guard does not overflow.
2. **Seam-free:** 100 random chunk borders with a maximum colour difference <= 2/255.
3. **Deterministic:** 1,000 random load orders produce byte-equal chunks; the same
   seed and coordinate always return the same value.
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
   borders; no system reads a `W × H` world array in endless mode.
9. **Politics:** the ten provinces stay; frontier regions appear deterministically
   and only when needed.
10. **Visual:** Tabletop Atlas ground, settlement kit and frame at `NEAR` and
    `DETAIL`, no clipped control, no text outside its panel.
11. **Documentation:** `docs/TECHNICAL_FOUNDATION.md`, `docs/WORLD_MAP.md` and
    `docs/TERRAIN_VISUAL_REFERENCE.md` describe the new state, not the old one.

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

---

## 8. Open decisions

| Question | Recommendation | Reason |
|---|---|---|
| Chunk size 32 or 64? | **32** | 128² sample bake; shipped 48 near + 180 far at 2 samples is about 4–6 MB; 25/120 is the post-worker target |
| Convert old saves or keep an island? | **island with a soft edge** | no data loss, no regeneration |
| Global or regional climate? | **start climate plus regional blend** | believable travel, no break at the start |
| Politics per region or per tile? | **per region (256)** | ten provinces stay readable, cost stays bounded |
| Maximum world size? | **±1,000,000 tiles** | floating-point safety, practically endless |
| Tabletop grid on by default? | **subtle on, switchable** | reference look, readability stays |
| Delete old docs or update them? | **update them** | `docs/TECHNICAL_FOUNDATION.md` is already stale |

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
```

Every proof must record commit, host, viewport, DPR, CPU throttle, detail level,
frame p95, long tasks and the real phase order. A green workflow alone is not proof;
`/version.json` on both hosts must carry the commit.

---

## 10. Documents to update

- `docs/TECHNICAL_FOUNDATION.md`: 160 × 160 and 3 samples are stale.
- `docs/WORLD_MAP.md`: separate the political map from the terrain map.
- `docs/TERRAIN_VISUAL_REFERENCE.md`: add the new Tabletop reference.
- `docs/WORLD_KINGDOMS.md`: bind province anchors to world regions.
- `docs/SAVE_LOAD_DERIVED_VIEWS.md`: schema 17 and chunk invalidation.
- `docs/TERRAIN_PERFORMANCE.md`: chunk budget and bake measurement.
- `docs/README.md`: link this plan.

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
