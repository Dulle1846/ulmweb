# Dynamic Chunk Streaming, Smart Unloading and Regional Minimap (Prompt 4)

Release line: `3.120.0`.

## Player result

The player can pan and zoom without a fixed camera wall, jump from the minimap
or with the Home key to the Crown Keep and other known places, and keep walking
into newly generated land. Frontier chunks prepare ahead of the camera, appear
without black or white gaps, and old land moves into a bounded session-durable
in-memory cache while
important places stay close to simulation.

## Architecture

The existing visual chunk store and legacy 176×176 map stay the single render
owner. The new `js/world/chunk-streamer.js` adds a data-lifecycle and planning
layer above it; it does not replace the renderer or the deterministic global
field.

- `js/world/chunk-generation.js` exposes a resumable builder
  (`advanceChunkBuilder`). The synchronous `generateChunk()` result stays
  byte-identical with the previous release and is covered by
  `tests/world/chunk-builder.test.js`.
- `js/world/chunk-worker.js` is a module worker for open-field chunks outside
  the 32-tile legacy blend ring. Chunks inside the ring use time-sliced local
  slices so the existing sharp legacy frame stays the same. A worker failure
  falls back to the local builder.
- `js/world/chunk-store.js` remains the visual store: 4×4 placeholder safety
  during a cold request, soft 220 ms reveal, prefetch plan, eviction helpers and
  the explored-chunk query used for streaming decisions.
- `js/world/chunk-streamer.js` owns the explicit lifecycle, duplicate-request
  prevention, device profile, velocity/direction prefetch, retention pins,
  durable LRU with bounded runtime memory, error backoff and recovery. It is
  driven once per frame from `js/app/game-loop.js` after the survey update and
  reset in `js/world/world.js` with the chunk store.
- `js/presentation/camera.js` adds `jumpCameraToTile`,
  `jumpCameraToKnownPlace` and `returnToSettlement`. The numeric safety guard
  stays at ±1,000,000 tiles; there is no regional camera wall.
- `js/presentation/rendering/minimap.js` draws a local window and a regional
  overview that includes the realm, every important place and the current
  camera. Unexplored land is hatched, surveyed terrain is cached and throttled,
  and markers use distinct shapes and labels. `js/presentation/input.js` and
  the minimap toolbar in `game/index.html` bind real click, REGION/LOCAL toggle
  and home controls. On narrow layouts the event bulletin sits on the left so
  the interactive minimap stays reachable.

## Lifecycle states

Every frontier chunk record has one of twelve explicit states from
`CHUNK_STATE`:

`not-generated`, `queued`, `generating`, `generated`, `loading`, `loaded`,
`active-simulated`, `partial-simulated`, `unloading`, `saved`, `durable` and
`failed-recoverable`.

Only legal transitions from `CHUNK_TRANSITIONS` are recorded. A chunk in
`queued`, `generating` or `loading` is never requested a second time. A failed
worker job returns to `failed-recoverable` with backoff and then retries through
the local builder.

## Prefetch and retention

The streamer builds a prefetch plan from the player position, camera, zoom,
view bounds, movement direction and velocity, plus the device profile. Chunks
ahead of the viewport are requested before the visible edge, while requests are
bounded per tick. Device profiles lower concurrent workers and request budgets
when hardware hints or a low-end viewport/preset are detected.

Chunks stay resident or pinned when they hold:

- the player's keep, town hall, construction sites, battles, enemies and other
  known important places;
- trade-route endpoints, expeditions, events and visible units;
- the current camera, viewport, active movement corridor and player neighbours.

Other chunks unload into a bounded durable cache for the active page session
(32 payloads on low-end profiles, 96 on desktop). Unloading does not drop
explored knowledge or place metadata; a later return reloads the payload from
that cache without regenerating. The cache is in-memory: a page reload rebuilds
land deterministically from the seed and restores explored knowledge from the
save. The proof records `unloaded`, `durableWrites` and `durableHits` to show the
in-session reuse path.

## Rendering and visual guarantees

- Existing terrain rendering, LOD tiers and the legacy map are unchanged.
- Frontier chunks render only after a bake is ready; placeholders remain
  covered during the cold request and fade out during the 220 ms reveal.
- Explored chunks stay visible while their session-durable payload loads, so a
  return trip does not flash empty terrain.
- The local minimap and the regional overview share one projection snapshot
  used by both drawing and hit testing. A click on a marker jumps to that known
  place; a click on open ground jumps to that tile.

## Verification

- Unit coverage: `tests/world/chunk-builder.test.js` and
  `tests/world/chunk-streamer.test.js`.
- Low-end browser proof: `tests/browser/p4-chunk-streaming-proof.mjs` at
  600×900 CSS px, DPR 2, 4× CPU throttle and software canvas with the shipped
  low detail profile. It travels east, north, west and south across chunk
  boundaries, checks zoom focus, prefetch, worker checksum against the
  synchronous builder, lifecycle transitions, blank-cell scans, minimap
  region/local clicks, the home button and the Home key, and the 55 ms / 50 long
  task budget.
- The proof artifact and screenshots live under
  `artifacts/p4-chunk-streaming/` (live captures) and the local proof under
  `game/artifacts/p4-chunk-streaming/proof/`.
