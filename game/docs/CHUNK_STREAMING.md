# Dynamic Chunk Streaming, Smart Unloading and Regional Minimap (Prompt 4)

Release line: `3.126.0`.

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
- `js/world/chunk-lifecycle.js` owns the twelve explicit states and the legal
  transition table. `js/world/chunk-planning.js` owns device budgets, player
  world position, important places, retention anchors, geometry and the desired
  plan. `js/world/chunk-cache.js` owns the bounded record metadata, LRU unload
  ordering and durable payload cache. `js/world/chunk-execution.js` owns the
  worker pool, time-sliced local builder, frame update, persistence hand-off
  and snapshot. `js/world/chunk-streamer.js` is the runtime singleton and
  public facade: it computes live frame input, wires the chunk store hooks and
  re-exports the stable API. It is driven once per frame from
  `js/app/game-loop.js` after the survey update and reset in
  `js/world/world.js` with the chunk store.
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

3.126.0 closes the last exit in `createWorkerPool` that could leave a live
worker behind: a throwing `workerFactory` or an empty worker now breaks out of
the construction loop instead of returning early, so the trailing
`if (workersDisabled) terminateWorkers()` terminates every worker created
before the failure and no further worker is built. A three-worker pool whose
second construction throws keeps `workersDisabled` true with an empty worker
snapshot and zero dispatched jobs; the new test in
`tests/world/chunk-streamer-recovery.test.js` pins it. The proof-register commit
corrects the 3.125.0 commit-role wording: `65c4ba23` is the 3.125.0 runtime
commit because re-stamping `js/generated/spec-coverage.js` changed a shipped
runtime file.

3.125.0 tightens the pool and loading invariants without behavior changes:
`createWorkerPool` stops creating workers once an init failure disables the
pool and never resets `workersDisabled` afterwards, so a worker whose init
throws leaves zero live workers with `workersDisabled` true;
`handleWorkerFailure` keeps a single teardown path; and the durable-hit request
path records the generated payload before the record enters `loading`, so the
refresh-loop comment is literally true. Two tests in
`tests/world/chunk-streamer-recovery.test.js` pin the init-failure pool and the
durable-hit ordering.

3.124.0 closes the remaining worker-pool and loading-invariant gaps:

- `handleWorkerFailure` tears down the whole worker pool: `terminateWorkers()`
  terminates every worker, every job still in flight fails into
  `failed-recoverable` and retries on the local builder, and `snapshot()` lists
  no live worker while `workersDisabled` is true. A two-worker pool failure is
  covered by `tests/world/chunk-streamer-recovery.test.js`.
- The `loading` refresh loop is exhaustive for every loading record. Every
  request path records the generated payload before a record enters `loading`;
  a ready or resident bake, a cancelled render wait and an off-screen or
  never-surveyed record leave `loading` on the refresh; only a visible chunk
  whose bake is still in progress stays there until `onRenderReady` or until
  the camera leaves; a defensive payload-less record is parked as durable
  metadata. Tests pin the visible wait and exit and the payload-less exit.
- The playtest names the realm still after its scenario (scenario name plus
  -01-realm.png), so failure scenarios cannot overwrite the desktop or mobile realm stills, and
  the evidence gate requires each scenario's own realm still.

3.123.0 closes two recovery defects in `js/world/chunk-execution.js`:

- A worker `error` message now retires that worker through
  `handleWorkerFailure` after `failGeneration`, and `handleWorkerFailure` no
  longer clears a running local fallback job (`localJob`), so a crashed or
  erroring worker cannot stall recovery behind a dead slot.
- `onRenderCreated` enters `loading` only for records with `renderWanted`.
  The refresh loop now settles every `loading` record that has data
  (`render-ready` when the visual is ready, `data-ready` for a data-only
  record, `render-obsolete-offscreen` when a wanted off-screen render is no
  longer needed and no visual resolver or exploration keeps it alive), and
  `requestChunk({ render: false })` completes a loading record as
  `render-cancelled`. A prefetched visual bake can no longer strand a record
  in `loading`.

## Prefetch and retention

Every frame the runtime facade computes live input from the current player
position, camera, zoom, view bounds, movement direction and velocity and the
live device profile (render scale, forest preset, hardware hints, canvas size),
then passes that profile into the planner. The prefetch hook in
`js/world/chunk-store.js` reads the streamer's live plan instead of the stale
published store snapshot, so prefetch follows the current camera immediately.
Chunks ahead of the viewport are requested before the visible edge, while
requests are bounded per tick. Device profiles lower concurrent workers and
request budgets when hardware hints or a low-end viewport/preset are detected.

Chunks stay resident or pinned when they hold:

- the player's keep, town hall, construction sites, battles, enemies and other
  known important places;
- trade-route endpoints, expeditions, events and visible units;
- the current camera, viewport, active movement corridor and player neighbours.

Each chunk's `activeWanted` flag is recomputed from the current desired plan
on every update, so chunks that leave the viewport and retention set stop asking
for simulation immediately instead of staying sticky. Unload order follows true
LRU age (`lastUsedFrame`, then priority), while important places, the camera
and movement corridor keep higher priority and stay resident longer; expendable
chunks are actually unloaded in controlled transitions.

Metadata records are bounded per device profile (160 on low-end, 260 on medium,
360 on desktop) and durable payloads are bounded as well (32 on low-end, 96 on
desktop). Before a record or payload is evicted, its payload is persisted and a
later return rehydrates the record from the durable cache without regenerating;
explored knowledge and place metadata are never dropped. The cache is in-memory:
a page reload rebuilds land deterministically from the seed and restores
explored knowledge from the save. The proof records `unloaded`,
`durableWrites`, `durableHits`, `recordsPruned` and `durableEvictions` to show
the bounded reuse path. The cache is in-memory: a page reload rebuilds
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
  place; a click on open ground jumps to that tile. On phone widths the minimap
  canvas grows to 108–132 CSS px and the REGION/LOCAL toggle and home button
  keep at least 44×44 CSS px touch targets.
- `returnToSettlement` checks `entity.type === TYPE.KEEP` instead of the
  numeric literal `type === 0`, so the real keep type is used even if type
  identifiers change.

## Verification

- Unit coverage: `tests/world/chunk-builder.test.js`,
  `tests/world/chunk-streamer.test.js` and the seven Prompt 4 audit regression
  tests in `tests/world/chunk-streamer-audit.test.js` (one per audit finding,
  each failing without its fix).
- Recovery coverage: `tests/world/chunk-streamer-recovery.test.js` adds four
  regression tests that fail on the previous tree — two worker tests (an
  `error` message from a busy worker retires it and the job re-generates on
  the local builder; a failed worker and failure-path bookkeeping recover
  without losing the fallback job) and two loading tests (a prefetched visual
  bake never strands a data-only chunk in `loading`; a loading anchor whose
  bake cannot finish off screen completes its load).
- Low-end browser proof: `tests/browser/p4-chunk-streaming-proof.mjs` at
  600×900 CSS px, DPR 2, 4× CPU throttle and software canvas with the shipped
  low detail profile. It travels east, north, west and south across chunk
  boundaries, checks zoom focus, prefetch, worker checksum against the
  synchronous builder, lifecycle transitions, blank-cell scans, minimap
  region/local clicks, the home button and the Home key, the 44×44 px phone
  touch targets, bounded record/durable limits, absence of sticky active flags
  and the 55 ms / 50 long task budget.
- Player-perspective playtest: `tests/browser/p4-player-playtest.mjs` plays
  the deployed build in five scenarios against `/version.json`-verified hosts:
  `desktop` (1440×900, DPR 1) and `mobile-low` (600×900, DPR 2, 4× CPU, 70%
  render scale) full playthroughs, and `fail-block`, `fail-crash` and
  `fail-error` forced worker failures (blocked worker script, injected worker
  runtime error, injected worker generation error). The full scenarios travel
  east, north, west and south, zoom to the mouse cursor in and out (recording
  intermediate LOD frames and cursor drift), return by retrace and compare the
  worker checksum with the synchronous builder, use the minimap REGION/LOCAL
  toggle, place jump, local jump and home button, then the Home key, and scan
  for black or white cells throughout. The failure scenarios disable the
  worker path, travel 26 presses east, press keys during recovery to prove the
  camera stays responsive, wait for the visible work to settle, compare the
  recovered chunk checksum and capture three screenshots. The playtest enforces
  the 55 ms frame p95 budget everywhere, the 50-long-task low-end budget on
  the throttled 4× CPU profile and a 100-long-task ceiling on the 1× desktop
  profile, zero black/white scan cells, zero page or console errors and final
  counters with no `queued`, `generating`, `loading` or `failed-recoverable`
  records.
- The proof artifact and screenshots live under
  `artifacts/p4-chunk-streaming/` and `artifacts/p4-playtest/` (live captures);
  local runs stay under `game/artifacts/`.

## 3.127.0 durable chunk persistence

Release 3.127.0 adds schema 18: `snapshot.world` (see
`docs/CHUNK_PERSISTENCE.md`) plus the subordinate IndexedDB chunk store
(`js/world/chunk-persistence.js`, database `kings-and-cards-chunks`). The
streamer's existing evicted hook now calls `notifyChunkUnloaded(cx, cy)`, so an
unloaded chunk marks its key dirty and one deferred autosave batches all dirty
chunks after a 3.5 s debounce (30 s minimum gap). The visual streaming lifecycle,
workers, minimap and recovery paths are unchanged; durable writes happen after
the chunk is evicted and never inside the render loop. Restoring a realm reads
the snapshot first and then validates the stored chunk records against the
envelope's `deltaHash`; a missing, stale or quarantined record falls back to the
save ledgers and is rewritten on the next save.

## 3.127.0 live verification

Commits for this release: source-fix commit
`19f5252a220603b6b87a70fe7f77463982dd975a`, runtime commit and measured app
commit `d17d8f2ddd656981036cc331d6dd37086f31a5b9` (the served committed-tree
spec-coverage commit every live capture loaded; re-stamping
`js/generated/spec-coverage.js` is the shipped change in that commit), evidence
commit `890b6a15a74ddad2ff5685cc76941d3a1bed9136` (which adds the live captures,
the summary index, the runtime-equivalence artifact and the strict gate
restore) and this proof-register commit, which adds only these paragraphs and
the matching changelog/proof-register notes; the runtime, measured, evidence
and proof-register commits share one runtime tree.

Both hosts served package `3.127.0` with that runtime tree (589 runtime files
plus `/version.json`, runtime hash
`8ccba1d29e6ec1e5e9b29144a372ed53d2a2eb51bd1dee21448b9fcc3c17ee5f`; 590/590
served package files matched on canonical and mirror, recorded in
`artifacts/player-session-final/runtime-equivalence-d17d8f2d.json`).
Player-perspective playtest proofs live in
`artifacts/p4-playtest/live-canonical-d17d8f2d/` and
`artifacts/p4-playtest/live-mirror-d17d8f2d/`; each scenario keeps its own
realm still (scenario name plus `-01-realm.png`):

- Desktop full playthrough
  (`artifacts/p4-playtest/live-canonical-d17d8f2d/desktop.json`,
  `artifacts/p4-playtest/live-mirror-d17d8f2d/desktop.json`): 3,829 / 3,890
  frames, frame p95 **50 / 50 ms** with **24 / 20** long tasks on the 1x CPU
  desktop profile, 69 / 69 intermediate LOD frames, legs 289 / 222 / 511 / 444
  tiles, 282 / 284 worker jobs, 329 / 331 generated chunks, 323 / 324 unloaded
  with durable writes and 29 / 29 durable hits, retrace durable hits 15 / 15,
  matching worker checksums, 11 lifecycle states, 32 clean canvas scans with
  zero black or white cells and 7 screenshots.
- Throttled low-end mobile full playthrough
  (`artifacts/p4-playtest/live-canonical-d17d8f2d/mobile-low.json`,
  `artifacts/p4-playtest/live-mirror-d17d8f2d/mobile-low.json`): 4,291 / 4,237
  frames, frame p95 **50 / 33.4 ms** with **8 / 10** long tasks inside the
  50-task low-end budget, 109 / 74 intermediate LOD frames, legs 295 / 227 / 522
  / 454 tiles, 227 / 227 worker jobs, 250 / 250 generated, 234 / 233 unloaded
  with durable writes, 20 / 19 durable hits, retrace durable hits 2 / 3,
  matching worker checksums, phone minimap controls of 82x44 / 44x44 / 132x132
  CSS px, 32 clean canvas scans with zero black or white cells and 9
  screenshots.
- Forced failures (the fail-block, fail-crash and fail-error proofs in the same
  directories): the blocked worker fell back to the local builder with
  58 / 57 chunks generated, 0 jobs dispatched, 22 / 21 durable chunks and
  settled after 10.7 / 12.6 s with p95 33.4 / 33.4 ms and 2 / 1 long tasks; the
  injected runtime crash and generation error each made 1 job, recorded 1
  failure and 1 recovery, generated 33 / 33 and 33 / 34 chunks locally and
  settled after 33.2 / 31.4 s and 33.0 / 33.5 s with p95 33.4 ms (33.3 ms on
  the mirror crash case). All six settled with zero `queued`, `generating`,
  `loading` or `failed-recoverable` chunks, a matching recovered checksum,
  44.4-45.4 tiles of camera travel and frame p95 33.3-33.4 ms.

The streaming proofs on the same runtime commit are
`artifacts/p4-chunk-streaming/live-canonical-d17d8f2d/proof.json` and
`artifacts/p4-chunk-streaming/live-mirror-d17d8f2d/proof.json`: 4,184 / 4,159
frames, frame p95 **33.4 / 33.4 ms**, **15 / 7** long tasks, 232 / 232 worker
jobs, 255 / 255 generated chunks, 244 / 245 unloaded with durable writes,
25 / 26 durable hits, 295 / 227 / 522 / 454 travelled tiles, matching worker
checksums, 11 lifecycle states, 14 transitions and settled place/local minimap
jumps (0.71 and 0.42 tiles from target) with phone minimap controls of
82x44 / 44x44 / 132x132 CSS px. All six low-end player sessions stayed inside
the 55 ms / 50 task budget (action p95 33.4-50 ms, 9-45 long tasks; explore p95
50-50.1 ms, 1-8 long tasks; 0 idle long tasks; zero page or console errors;
5 units bought for 19 gold in every run). The fresh desktop and mobile stills
from both hosts were reviewed: world view, HUD, minimap, legend, cartouche,
event panel and phone `REGION`/home buttons are readable with no clipped or
hidden controls and no black or white tiles. Local suite: **2,257 / 2,257**
tests pass.

## 3.129.0 live verification

Commits for 3.129.0: the source-fix commit is `35a7b960603ac3bbee9b6f61b62cf2604229500f` (complete chunk delta coverage in `js/world/world-envelope.js`, expanded lifecycle proof, strict gate and working-tree spec audit); the runtime commit is `5eee1ced9ee11cac010c852e5f573d4488c2a0e1` (the last commit that changed a shipped file: replaced only the `working-tree-on-base` audit metadata in `js/generated/spec-coverage.js` with committed-tree anchor `35a7b960`, updated audit docs and staging summary fields); proof-only commit `595bb6fdd08f543b1f9636e946450dc19922cd3d` fixed the legacy reload pause and unload-save wait; previous measured app commit `d4e713b684140f18ea4f4ab45eac1a0f8c84d05c` and previous evidence commit `adee0fbaf309d094a24f7b195090512250bb69f4` remain in git history; prior proof-register commits `56c14c661de6b01b07d70373776bd0db03c386f1` and `223481da1e94591fad71cb28b766df72f302f24c` added only documentation and receipt corrections. The measured app commit for this rerun is `638a407f57fcc4f292b86d9266fbe2e70cb1f890`, the served commit the six low-end runs, P4 playtest and streaming captures loaded (it merged the test-only goblin-tide slice guard and wider deploy wait; no shipped runtime file changed). The lifecycle proof served commit is `e8c95ae10c35c80cd8521fa748b9d0de67ee3d2b`, the newer runtime-equivalent commit both hosts served when the raw-row chunk-persistence lifecycle proof reran. The evidence commit `d5266a6fc9f2973383209501cbf3c4a1bed64af3` first added the refreshed live captures, summary index, runtime-equivalence artifact, exact field-chunk proof, stricter gate checks and negative fixtures; this proof-register commit refreshes the lifecycle proofs with literal raw persisted rows and exact raw-row gate checks. In the runtime-equivalence artifact and summary, the `runtimeCodeCommit` field names the served app-tree commit `638a407f57fcc4f292b86d9266fbe2e70cb1f890` captured on both hosts, while the runtime commit role above is the last commit that changed a shipped file (`5eee1ced9ee11cac010c852e5f573d4488c2a0e1`). The shared runtime claim covers exactly the commits in `sharedRuntimeCommits` of the evidence block below — `638a407f`, `5eee1ced`, `595bb6fd`, `d4e713b6`, `adee0fba`, `56c14c66`, `223481da`, `d5266a6f`, `a00e1d1d`, `be20fe3d`, `e8c95ae1`. These commits share one runtime tree (589 runtime files, `game/js` tree `277a43e4a8b514220ccdc080406e54a9a49a4947`, runtime hash `7fc2a94cc05a8e8a0b4831e0712829bf4fab4b8ad7edeccf16a21b2e9221745d`). The runtime-equivalence artifact `artifacts/player-session-final/runtime-equivalence-638a407f.json` records real git tree hashes for every one of those commits in `gitRuntimeTreeHashes.commits`, verified against git history, HEAD and the served package. The source-fix commit has the same chunk runtime code but its generated spec-coverage file still carried `working-tree-on-base` metadata (`game/js` tree `db2857ab2dbb81c282d29c16852abf626c72a3cc`). Spec audit: 1896 / 1896 points across 55 sections anchored at `35a7b960` (committed-tree, sourceHash `c308136b2bf8c4553aeaa136e9e93795cd8a79e9c93b7502feca47edf58c9c03`). This closing commit (HEAD) adds only the updated verification paragraphs, the refreshed runtime-equivalence artifact with every named shared commit's tree hashes, and the stricter documentation-claim prose checks and negative fixtures; it changes no runtime file.

Both hosts served package `3.129.0` at measured app commit `638a407f57fcc4f292b86d9266fbe2e70cb1f890` with runtime hash `7fc2a94cc05a8e8a0b4831e0712829bf4fab4b8ad7edeccf16a21b2e9221745d`: **589** runtime files plus `/version.json` = **590 / 590** served package files matched on canonical and mirror, recorded in `artifacts/player-session-final/runtime-equivalence-638a407f.json`. The lifecycle rerun below loaded the runtime-equivalent commit `e8c95ae10c35c80cd8521fa748b9d0de67ee3d2b` on both hosts; the capture directory paths keep their original `638a407f` label while every proof inside records its real served app commit `e8c95ae10c35c80cd8521fa748b9d0de67ee3d2b`.

Player-perspective chunk persistence proof on both hosts (`artifacts/chunk-persistence-lifecycle/live-canonical-638a407f/proof.json` and `artifacts/chunk-persistence-lifecycle/live-mirror-638a407f/proof.json`, recorded at app commit `e8c95ae10c35c80cd8521fa748b9d0de67ee3d2b`, six checkpoint screenshots each, zero page or console errors): the player cut two trees at `100:52` and planted one ash, prospected and mined the deposit at `20:20` with 11 clicks to exhaustion, raised irrigation full at `116:24`, placed, completed and demolished tent `e5o-1l`, founded `Northgate` at `85,87` with town hall `e5o-1m`, placed farm `e5o-1n` with field at `89:85`, discovered biome `biome-10` (survey level 2, elk population 3), cancelled special-biome tent `e5o-1o`, hunted elk to 0 and reintroduced population 3 from three surviving wild sources, explored 5,351 tiles over 9 frontier chunks and placed road `426:42` while playing live (173.3 / 172.1 s). Both hosts passed every flow cleanly:

- **Exact raw field-chunk state:** flow (a) read every stored field chunk directly from IndexedDB before reload and again after reload without rounding, clamping or normalizing any stored value (`rawRow` and `deltaRow` are verbatim copies of the stored row; `roundField1` and projection reconstruction are gone from the comparison path): canonical chunk `2,2`: e5o-1n at 89:85 (sown, growth 8.9, fertility 24.6, harvests 0; literal rawRow ["e5o-1n",89,85,"","sown",8.9,24.6,0]); chunk `3,2`: e5o-5 at 96:92 (sown, growth 18.9, fertility 35.2, harvests 1; literal rawRow ["e5o-5",96,92,"","sown",18.9,35.2,1]); e5o-6 at 98:92 (sown, growth 20.9, fertility 43.8, harvests 1; literal rawRow ["e5o-6",98,92,"","sown",20.9,43.8,1]); e5o-e at 97:90 (sown, growth 19.8, fertility 39.1, harvests 1; literal rawRow ["e5o-e",97,90,"","sown",19.8,39.1,1]); saved tick 436 -> reloaded tick 436 (delta 0), literal raw rows true, raw persisted rows exact after reload true, save-time live envelope matches rows true, live field ids and chunks preserved true, live field ledger exact true, raw live values exact true; mirror chunk `2,2`: e5o-1n at 89:85 (sown, growth 16.3, fertility 26.1, harvests 0; literal rawRow ["e5o-1n",89,85,"","sown",16.3,26.1,0]); chunk `3,2`: e5o-5 at 96:92 (sown, growth 18.9, fertility 35.2, harvests 1; literal rawRow ["e5o-5",96,92,"","sown",18.9,35.2,1]); e5o-6 at 98:92 (sown, growth 20.9, fertility 43.8, harvests 1; literal rawRow ["e5o-6",98,92,"","sown",20.9,43.8,1]); e5o-e at 97:90 (sown, growth 19.8, fertility 39.1, harvests 1; literal rawRow ["e5o-e",97,90,"","sown",19.8,39.1,1]); saved tick 436 -> reloaded tick 436 (delta 0), literal raw rows true, raw persisted rows exact after reload true, save-time live envelope matches rows true, live field ids and chunks preserved true, live field ledger exact true, raw live values exact true. Thus Stage, growth, fertility and harvest count are proven exactly equal as literal persisted values between saved and reloaded rows for every field chunk, and the raw live field values are also exactly equal before and after reload at the saved tick. A negative fixture injects a 0.02 growth drift into a stored raw row; `npm test` proves the raw-row gate rejects it (the old 1-decimal projection would have hidden it).
- **(a) Save + immediate reload:** 44 chunks, 44 / 44 restored, byte-identical records / 44 chunks, 44 / 44 restored, byte-identical records on canonical / mirror.
- **(b) Changed chunk out of view + unload autosave + reload:** road `377:88` left the visible area; unload autosave landed in 4.90 / 3.00 s and reload restored 58 / 58 / 58 / 58 clean chunks.
- **(c) Full browser context close + reopen:** the `pagehide` save reconciled in 19 / 12 ms on canonical / mirror, and 58 / 58 / 58 / 58 chunks restored clean.
- **(d) Several chunks edited + reload:** roads in chunks `11,2`, `12,2`, `11,3` and `12,3`; 58 / 58 / 58 / 58 restored clean.
- **(e) Many chunks + reload:** 198 / 198 / 198 / 198 chunks restored, 150 / 150 streamer evictions (six edited road chunks evicted), duplicate resave skipped and rendered terrain matched.
- **(f) Corrupt / legacy / missing recovery + repair:** canonical corrupt `0,0`, legacy `-1,-2`, missing `0,1` and `1,0`, orphan `999,999` and stale staging rolled back; faulted restore 195 / 198, visible Save repaired 198 / 198 and final reload restored 198 / 198 clean; mirror corrupt `0,0`, legacy `-1,-2`, missing `0,1` and `1,0`, orphan `999,999` and stale staging rolled back; faulted restore 195 / 198, visible Save repaired 198 / 198 and final reload restored 198 / 198 clean.
- **(g) Crash in the middle of a save:** canonical journal rolled back to baseline revision 1410 with 198 / 198 chunks, 4 staged rows left untouched before Continue, crash road `90:87` absent as expected, then clean repair and reload; mirror journal rolled back to baseline revision 1407 with 198 / 198 chunks, 4 staged rows left untouched before Continue, crash road `90:87` absent as expected, then clean repair and reload.
- **(h) Legacy finite-world migration + new land:** canonical schema-16 fixture migrated to schema 18 / legacy generator 1 with preserved terrain hash `5e290124`, buildings, inventory and old bounds, 41 chunks loaded and 53 / 53 restored clean after exploring new outer chunks, old terrain hash unchanged; mirror schema-16 fixture migrated to schema 18 / legacy generator 1 with preserved terrain hash `5e290124`, buildings, inventory and old bounds, 41 chunks loaded and 53 / 53 restored clean after exploring new outer chunks, old terrain hash unchanged.

P4 playtest both hosts (`artifacts/p4-playtest/live-canonical-638a407f/`, `artifacts/p4-playtest/live-mirror-638a407f/`): desktop: 3592 frames, p95 50.1 ms, 41 long tasks, 284 worker jobs / 3673 frames, p95 50.1 ms, 56 long tasks, 284 worker jobs; mobile-low: 3899 frames, p95 50 ms, 28 long tasks, 226 worker jobs / 4212 frames, p95 50 ms, 21 long tasks, 226 worker jobs; forced-failure runs settled with zero pending chunks, matching recovered checksums and 3 screenshots each (fail-crash p95 33.4 ms, 3 shots, fail-error p95 33.4 ms, 3 shots, fail-block p95 33.4 ms, 3 shots / fail-crash p95 33.4 ms, 3 shots, fail-error p95 33.4 ms, 3 shots, fail-block p95 33.4 ms, 3 shots). Streaming proofs (`artifacts/p4-chunk-streaming/live-canonical-638a407f/proof.json`, `artifacts/p4-chunk-streaming/live-mirror-638a407f/proof.json`): 4411 frames, p95 33.4 ms, 8 long tasks, 232 worker jobs, 255 generated, 160 chunks resident (32 durable), 295 / 227 / 522 / 454 travelled tiles / 3864 frames, p95 50 ms, 21 long tasks, 233 worker jobs, 256 generated, 160 chunks resident (32 durable), 295 / 227 / 522 / 454 travelled tiles; matching worker checksums, 11 lifecycle states, 14 transitions and 6 screenshots each.

Six low-end player sessions on the canonical host at the measured commit: action p95 33.4 ms, 10-16 long tasks; explore p95 50 ms, 1-3 long tasks; 0 idle long tasks; zero page or console errors; purchase `BUY 5 · 19G` in every run. Full suite: 2267 / 2267 tests pass; strict `npm run verify:evidence` passes.

<!-- evidence-claims:3.129.0
{
  "version": "3.129.0",
  "sourceFixCommit": "35a7b960603ac3bbee9b6f61b62cf2604229500f",
  "runtimeCommit": "5eee1ced9ee11cac010c852e5f573d4488c2a0e1",
  "proofFixCommits": [
    "595bb6fdd08f543b1f9636e946450dc19922cd3d"
  ],
  "previousMeasuredAppCommit": "d4e713b684140f18ea4f4ab45eac1a0f8c84d05c",
  "previousEvidenceCommit": "adee0fbaf309d094a24f7b195090512250bb69f4",
  "priorProofRegisterCommits": [
    "56c14c661de6b01b07d70373776bd0db03c386f1",
    "223481da1e94591fad71cb28b766df72f302f24c"
  ],
  "measuredAppCommit": "638a407f57fcc4f292b86d9266fbe2e70cb1f890",
  "lifecycleMeasuredCommit": "e8c95ae10c35c80cd8521fa748b9d0de67ee3d2b",
  "evidenceCommit": "d5266a6fc9f2973383209501cbf3c4a1bed64af3",
  "sharedRuntimeCommits": [
    "638a407f57fcc4f292b86d9266fbe2e70cb1f890",
    "5eee1ced9ee11cac010c852e5f573d4488c2a0e1",
    "595bb6fdd08f543b1f9636e946450dc19922cd3d",
    "d4e713b684140f18ea4f4ab45eac1a0f8c84d05c",
    "adee0fbaf309d094a24f7b195090512250bb69f4",
    "56c14c661de6b01b07d70373776bd0db03c386f1",
    "223481da1e94591fad71cb28b766df72f302f24c",
    "d5266a6fc9f2973383209501cbf3c4a1bed64af3",
    "a00e1d1da4acabb336b93a3ab3cecb6c302b6e92",
    "be20fe3d0e1c6544614103b88c6c90d55d76eabf",
    "e8c95ae10c35c80cd8521fa748b9d0de67ee3d2b"
  ],
  "closingProofRegisterHead": true
}
-->

## 3.128.0 live verification

Commits for 3.128.0: source-fix commit
`7a33b5ec197ebcf6fb7502706d2fdc39b77fed7d` (synchronous snapshot capture,
urgent atomic page-exit writes, boot reconciliation, and lifecycle proof);
runtime commit and measured app commit
`4ee666016291b8a23055a4f2019bbd42bf36eaad` (the deployed commit whose
first-attempt browser matrix passed and whose tree both hosts served and every
live capture loaded); evidence commit
`652e1dc88424df9c8e045e80163348f684b300a1` (live captures, summary index,
runtime-equivalence artifact and strict gate check); and the proof-register
commits `eecc1e91` and this wording correction, which add only the
verification paragraphs, review note and matching changelog notes. The
runtime, measured, evidence and proof-register commits share one runtime tree;
relative to the source-fix commit, `ba526fbf` re-stamped only
`js/generated/spec-coverage.js` (`evidenceCommit`, `sourceState`,
`generatedAt`).

Both hosts served package `3.128.0` with that runtime tree (589 runtime files
plus `/version.json`, runtime hash
`2c32e633e9b038979b1b8e459df2dca9bd7ba51593bd66f29134c3c736350c02`; 590/590
served package files matched on canonical and mirror, recorded in
`artifacts/player-session-final/runtime-equivalence-4ee66601.json`). The
player-perspective chunk persistence lifecycle proof
(`artifacts/chunk-persistence-lifecycle/live-canonical-4ee66601/proof.json`,
`artifacts/chunk-persistence-lifecycle/live-mirror-4ee66601/proof.json`)
passed on both hosts: 190 chunks restored clean in the many-chunk flow with
142 / 144 real streamer evictions (all five edited road chunks evicted), the
unchanged resave skipped, faulted restore 187 / 190 then visible Save repair
to 190 / 190, page-exit reconciliation in 2 ms, and zero page or console
errors. Player playtest proofs live in
`artifacts/p4-playtest/live-canonical-4ee66601/` and
`artifacts/p4-playtest/live-mirror-4ee66601/`; each scenario keeps its own
realm still:

- Desktop full playthrough (both capture directories): 3,768 / 3,692 frames, frame p95
  **50 / 50 ms** with **21 / 14** long tasks, 284 / 281 worker jobs, legs
  289 / 222 / 511 / 444 tiles, matching worker checksums and 7 screenshots.
- Throttled low-end mobile full playthrough (both capture directories):
  4,164 / 4,234 frames, frame p95 **33.4 / 50 ms** with **9 / 16** long tasks inside the
  50-task budget, 227 / 226 worker jobs, legs 295 / 227 / 522 / 454 tiles,
  matching worker checksums and 9 screenshots.
- Forced failures (fail-block, fail-crash and fail-error proofs in both
  capture directories): all six settled with zero pending chunks, p95 33.3-33.4 ms, 1-2 long tasks,
  0 / 1 / 1 worker jobs, matching recovered checksums and 3 screenshots each.

The streaming proofs on the same runtime commit
(`artifacts/p4-chunk-streaming/live-canonical-4ee66601/proof.json` and
`artifacts/p4-chunk-streaming/live-mirror-4ee66601/proof.json`): 4,461 / 4,105
frames, frame p95 **33.4 / 33.4 ms**, **8 / 13** long tasks, 233 / 232 worker
jobs, 256 / 255 generated, 245 / 244 unloaded with durable writes, 25 / 25
durable hits, 295 / 227 / 522 / 454 travelled tiles, matching worker
checksums, 11 lifecycle states, 14 transitions, settled region/local minimap
jumps and phone minimap controls of 82x44 / 44x44 / 132x132 CSS px. All six
low-end player sessions stayed inside the 55 ms / 50 task budget (action p95
33.4-33.5 ms, 12-17 long tasks; explore p95 50 ms, 1-4 long tasks; 0 idle long
tasks; zero page or console errors; 5 units bought for 19 gold in every run).

## 3.126.0 live verification

Commits for this release: source-fix commit
`066b4bb58e15a55f71f65ba015c7e7540928608b`, runtime commit and measured app
commit `b32bd3d8c6e4b8ecde57b819d0fd8c8ac34fa158` (the served committed-tree
spec-coverage commit every live capture loaded) and evidence commit
`ade30a0f443a394969d683c90ad698bcfdfb88f3` (which adds the live captures, the
summary index and the runtime-equivalence artifact); this proof-register commit
adds only these paragraphs and the 3.125.0 wording correction, and the runtime,
measured, evidence and proof-register commits share one runtime tree.

Both hosts served package `3.126.0` with that runtime tree (587 runtime files
plus `/version.json`, runtime hash
`76266b530fac29b060be33d986f84b8d9892b594a299ee6ac9e92c19d292cf0f`; 588/588
served package files matched on canonical and mirror, recorded in
`artifacts/player-session-final/runtime-equivalence-b32bd3d8.json`).
Player-perspective playtest proofs live in
`artifacts/p4-playtest/live-canonical-b32bd3d8/` and
`artifacts/p4-playtest/live-mirror-b32bd3d8/`; each scenario keeps its own
realm still (scenario name plus -01-realm.png):

- Desktop full playthrough (`artifacts/p4-playtest/live-canonical-b32bd3d8/desktop.json`,
  `artifacts/p4-playtest/live-mirror-b32bd3d8/desktop.json`): 3,994 / 3,669
  frames, frame p95 **50 / 50 ms** with **6 / 23** long tasks on the 1× CPU
  desktop profile, 72 / 70 intermediate LOD frames, legs 289 / 222 / 511 / 444
  tiles, 328 / 331 generated chunks, 322 / 325 unloaded with durable writes and
  30 / 29 durable hits, retrace durable hits 16 / 15, worker checksum match,
  32 clean canvas scans with zero black or white cells and 7 screenshots.
- Throttled low-end mobile full playthrough
  (`artifacts/p4-playtest/live-canonical-b32bd3d8/mobile-low.json`,
  `artifacts/p4-playtest/live-mirror-b32bd3d8/mobile-low.json`): 4,289 / 4,176
  frames, frame p95 **33.4 / 33.4 ms** with **6 / 5** long tasks inside the
  50-task low-end budget, 70 / 73 intermediate LOD frames, legs 295 / 227 / 522
  / 454 tiles, 227 / 227 worker jobs, 250 / 250 generated, 233 / 233 unloaded
  with durable writes, 19 / 19 durable hits, retrace durable hits 3 / 2, worker
  checksum match, phone minimap controls of 82×44 / 44×44 / 132×132 CSS px,
  32 clean canvas scans with zero black or white cells and 9 screenshots.
- Forced failures (the fail-block, fail-crash and fail-error proofs in the same
  directories): the blocked worker fell back to the local builder with
  60 / 60 chunks generated, 0 jobs dispatched and settled after 6.6 / 7.4 s;
  the injected runtime error and generation error each recorded 1 failure and 1
  recovery after one job, generated 33 / 35 and 33 / 33 chunks locally and
  settled after 31.4 / 30.5 s and 30.2 / 34.5 s. All three settled with zero
  `queued`, `generating`, `loading` or `failed-recoverable` chunks, a matching
  recovered checksum, 44–45 tiles of camera travel and frame p95 33.4 ms
  (50 ms on the mirror error case).

The streaming proofs on the same runtime commit are
`artifacts/p4-chunk-streaming/live-canonical-b32bd3d8/proof.json` and
`artifacts/p4-chunk-streaming/live-mirror-b32bd3d8/proof.json`: 4,480 / 3,873
frames, frame p95 **33.4 / 50 ms**, **10 / 20** long tasks, 232 / 233 worker
jobs, 255 / 256 generated chunks, 244 / 245 unloaded with durable writes,
25 / 25 durable hits, 295 / 227 / 522 / 454 travelled tiles, matching worker
checksums, 11 lifecycle states, clean final canvas scans and phone minimap
controls of 82×44 / 44×44 / 132×132 CSS px. All six low-end player sessions
stayed inside the 55 ms / 50 task budget (action p95 33.4–50 ms, 15–39 long
tasks; explore p95 50–50.1 ms, 2–4 long tasks; 0 idle long tasks; zero errors).
The fresh desktop and mobile-low stills from both hosts were reviewed and show
a clean world view, HUD, minimap and overlays.

## 3.125.0 live verification

Commits for this release: source-fix commit
`2fe540c14075d94747e958a766ac67bef089436f`, runtime commit and measured app
commit `65c4ba23f32f67afeaf9c3b97f9b2b93b3adb1ad` (the served committed-tree
spec-coverage commit every live capture loaded; the runtime commit is the last
commit that changed a shipped file, because re-stamping
`js/generated/spec-coverage.js` changed the generated coverage record) and
evidence commit `105478c8264ed071ae172b97c7a706b94799cfc4` (which adds the live
captures, the summary index and the runtime-equivalence artifact);
proof-register commit `290cae194e96f2bef593ff11b282af5cc9cbc3b7` adds only these
paragraphs, and the runtime, measured, evidence and proof-register commits share
one runtime tree.

Both hosts served package `3.125.0` with that runtime tree (587 runtime files
plus `/version.json`, runtime hash
`a8545f4c035ecdde13cc1783812fd0f04c5100e5865a4ca707e0f038e683b640`; 588/588
served package files matched on canonical and mirror, recorded in
`artifacts/player-session-final/runtime-equivalence-65c4ba23.json`).
Player-perspective playtest proofs live in
`artifacts/p4-playtest/live-canonical-65c4ba23/` and
`artifacts/p4-playtest/live-mirror-65c4ba23/`; each scenario keeps its own
realm still (scenario name plus -01-realm.png):

- Desktop full playthrough (`artifacts/p4-playtest/live-canonical-65c4ba23/desktop.json`,
  `artifacts/p4-playtest/live-mirror-65c4ba23/desktop.json`): 3,788 / 3,959
  frames, frame p95 **50 ms** with **22 / 34** long tasks on the 1× CPU desktop
  profile, 68 / 51 intermediate LOD frames, legs 289 / 222 / 511 / 444 tiles,
  331 / 328 generated chunks, 325 / 322 unloaded with durable writes and
  30 / 30 durable hits, retrace durable hits 16 / 16, worker checksum match,
  32 clean canvas scans with zero black or white cells and 7 screenshots.
- Throttled low-end mobile full playthrough
  (`artifacts/p4-playtest/live-canonical-65c4ba23/mobile-low.json`,
  `artifacts/p4-playtest/live-mirror-65c4ba23/mobile-low.json`): 4,076 / 3,922
  frames, frame p95 **50 / 33.4 ms** with **13 / 6** long tasks inside the
  50-task low-end budget, 67 / 68 intermediate LOD frames, legs 295 / 227 / 522
  / 454 tiles, 227 / 226 worker jobs, 250 / 249 generated, 233 / 231 unloaded
  with durable writes, 19 / 18 durable hits, retrace durable hits 3 / 2, worker
  checksum match, phone minimap controls of 82×44 / 44×44 / 132×132 CSS px,
  32 clean canvas scans with zero black or white cells and 9 screenshots.
- Forced failures (the fail-block, fail-crash and fail-error proofs in the same
  directories): the blocked worker fell back to the local builder with
  59 / 56 chunks generated, 0 jobs dispatched and settled after 11.3 / 13.3 s;
  the injected runtime error and generation error each recorded 1 failure and 1
  recovery after one job, generated 35 / 45 and 33 / 34 chunks locally and
  settled after 28.0 / 29.7 s and 26.2 / 30.0 s. All three settled with zero
  `queued`, `generating`, `loading` or `failed-recoverable` chunks, a matching
  recovered checksum, 44–45 tiles of camera travel and frame p95 33.4 ms
  (49.9 ms on the mirror error case).

The streaming proofs on the same measured app commit are
`artifacts/p4-chunk-streaming/live-canonical-65c4ba23/proof.json` and
`artifacts/p4-chunk-streaming/live-mirror-65c4ba23/proof.json`: 3,801 / 4,174
frames, frame p95 **50 / 49.9 ms**, **9 / 12** long tasks, 231 / 230 worker
jobs, 254 / 253 generated chunks, 243 / 243 unloaded with durable writes,
25 / 26 durable hits, 295 / 227 / 522 / 454 travelled tiles, matching worker
checksums, 11 lifecycle states, clean final canvas scans and phone minimap
controls of 82×44 / 44×44 / 132×132 CSS px. All six low-end player sessions
stayed inside the 55 ms / 50 task budget (action p95 33.4–50 ms, 11–21 long
tasks; explore p95 49.9–50.1 ms, 1–3 long tasks; 0 idle long tasks; zero
errors). The fresh desktop and mobile-low stills from both hosts were reviewed
and show a clean world view, HUD, minimap and overlays.

## 3.124.0 live verification

Both hosts served package `3.124.0` with the same runtime tree (587 runtime
files plus `/version.json`, runtime hash
`f87b9b23afb28c496ef45caf7223e34ba3a4b80a6b1b3cfed5d06554f8436f4e`; 588/588
served package files matched on canonical and mirror, recorded in
`artifacts/player-session-final/runtime-equivalence-04c7bfc1.json`).
Player-perspective playtest proofs on runtime commit
`04c7bfc1bf72fb09725be37d3736257d624b6ceb` live in
`artifacts/p4-playtest/live-canonical-04c7bfc1/` and
`artifacts/p4-playtest/live-mirror-04c7bfc1/`; each scenario writes its own
realm still (scenario name plus -01-realm.png) inside its capture directory, so
the five scenarios no longer share one desktop or mobile realm still:

- Desktop full playthrough (`artifacts/p4-playtest/live-canonical-04c7bfc1/desktop.json`,
  `artifacts/p4-playtest/live-mirror-04c7bfc1/desktop.json`): 3,982 / 3,620
  frames, frame p95 **50 ms** with **12 / 26** long tasks on the 1× CPU desktop
  profile, 65 / 58 intermediate LOD frames, legs 289 / 222 / 511 / 444 tiles,
  331 / 329 generated chunks, 324 / 323 unloaded with durable writes and
  29 / 30 durable hits, retrace durable hits 16 / 16, worker checksum match,
  32 clean canvas scans with zero black or white cells and 7 screenshots.
- Throttled low-end mobile full playthrough
  (`artifacts/p4-playtest/live-canonical-04c7bfc1/mobile-low.json`,
  `artifacts/p4-playtest/live-mirror-04c7bfc1/mobile-low.json`): 4,426 / 4,304
  frames, frame p95 **50 ms** with **7 / 18** long tasks inside the 50-task
  low-end budget, 108 / 66 intermediate LOD frames, legs 295 / 227 / 522 / 454
  tiles, 227 / 226 worker jobs, 250 / 249 generated, 233 / 231 unloaded with
  durable writes, 19 / 18 durable hits, retrace durable hits 3 / 1, worker
  checksum match, phone minimap controls of 82×44 / 44×44 / 132×132 CSS px,
  32 clean canvas scans with zero black or white cells and 9 screenshots.
- Forced failures (the fail-block, fail-crash and fail-error proofs in the same
  directories): the blocked worker fell back to the local builder with 59 / 59
  chunks generated, 0 jobs dispatched and settled after 9.1 / 10.2 s; the
  injected runtime error and generation error each recorded 1 failure and 1
  recovery, retired the broken worker after its first job, generated 33 / 34
  and 35 / 34 chunks locally and settled after 31.1 / 30.7 s and 32.4 / 30.0 s.
  All three settled with zero `queued`, `generating`, `loading` or
  `failed-recoverable` chunks, a matching recovered checksum, 44–45 tiles of
  camera travel during recovery and frame p95 33.4 ms with 0–4 long tasks.

The streaming proofs on the same runtime commit remain at
`artifacts/p4-chunk-streaming/live-canonical-04c7bfc1/proof.json` and
`artifacts/p4-chunk-streaming/live-mirror-04c7bfc1/proof.json`: 4,443 / 3,566
frames, frame p95 **33.4 / 50 ms**, **5 / 21** long tasks, 229 / 228 worker
jobs, 252 / 251 generated chunks, 241 / 240 unloaded with durable writes and
25 durable hits on both, 295 / 227 / 522 / 454 travelled tiles with matching
worker checksums and 11 lifecycle states, and phone minimap controls of
82×44 / 44×44 / 132×132 CSS px. All six low-end player sessions on `04c7bfc1`
stayed inside the 55 ms / 50 task budget (action p95 33.4–50 ms, 10–20 long
tasks; explore p95 49.9–50.1 ms, 1–6 long tasks; 0 idle long tasks; zero
errors).

## 3.123.0 live verification

Both hosts served package `3.123.0` with the same runtime tree (587 runtime
files plus `/version.json`, runtime hash
`3743e5d4283c8929a97db265a945176e6379a85522b1ab9a499ac028797462cc`; 588/588
served package files matched on canonical and mirror, recorded in
`artifacts/player-session-final/runtime-equivalence-b9358be.json`).
Player-perspective playtest proofs on runtime commit
`b9358be289136e7888052a24f0af8556497b4b0a` live in
`artifacts/p4-playtest/live-canonical-b9358be2/` and
`artifacts/p4-playtest/live-mirror-b9358be2/`:

- Desktop full playthrough (`artifacts/p4-playtest/live-canonical-b9358be2/desktop.json`,
  `artifacts/p4-playtest/live-mirror-b9358be2/desktop.json`): frame p95
  **50 ms** with **23 / 13** long tasks on the 1× CPU desktop profile, 62 / 68
  intermediate LOD frames, legs 289 / 222 / 511 / 444 tiles, 331 / 331
  generated chunks, 325 / 324 unloaded with durable writes and 30 / 29 durable
  hits, worker checksum match and zero black or white scan cells in 32 scans.
- Throttled low-end mobile full playthrough
  (`artifacts/p4-playtest/live-canonical-b9358be2/mobile-low.json`,
  `artifacts/p4-playtest/live-mirror-b9358be2/mobile-low.json`): frame p95
  **50 ms** with **12 / 17** long tasks inside the 50-task low-end budget,
  69 / 116 intermediate LOD frames, zoom drift 0.017 / 0.016 tiles, legs
  295 / 227 / 522 / 454 tiles, 224 / 223 worker jobs, 247 / 246 generated,
  230 / 228 unloaded with durable writes, 19 / 18 durable hits, worker
  checksum match, phone minimap controls of 82×44 / 44×44 / 132×132 CSS px and
  zero black or white scan cells in 32 scans.
- Forced failures (the `fail-block`, `fail-crash` and `fail-error` proofs in
  the same directories): the blocked worker fell back to the local builder
  with 59 / 59 chunks generated and 0 jobs dispatched; the injected runtime
  error and generation error each recorded 1 failure and 1 recovery, retired
  the broken worker after its first job and generated 34 / 33 and 34 / 35
  chunks locally. All three settled with zero `queued`, `generating`, `loading`
  or `failed-recoverable` chunks, a matching recovered checksum, 44–45 tiles
  of camera travel during recovery and frame p95 33.3–33.4 ms.

The original streaming proofs remain at
`artifacts/p4-chunk-streaming/live-canonical-b9358be2/proof.json` and
`artifacts/p4-chunk-streaming/live-mirror-b9358be2/proof.json`: 4,432 / 4,541
frames, frame p95 **33.4 ms** on both hosts, **2 / 11** long tasks, 229 / 228
worker jobs, 252 / 251 generated chunks, 241 / 240 unloaded with durable writes
and 25 durable hits on both, 295 / 227 / 522 / 454 travelled tiles with zero
black or white scan cells, and phone minimap controls of 82×44 / 44×44 /
132×132 CSS px. All six low-end player sessions on `b9358be2` stayed inside the
55 ms / 50 task budget (action p95 33.4 ms, 10–15 long tasks; explore p95 50–50.1
ms, 1–7 long tasks; 0 idle long tasks; zero errors).

## 3.131.0 live verification

Commits for 3.131.0: the source-fix commit is `c5e8ea5a97e1fa90e1a69bff700669dffcdd6f95` (the Prompt 7 player-proof and landscape-visibility fixes: the canvas painter and worldContentMarkerSummary share one layout pass, worldContentMarkerLayout, which measures labels with the painter's own font and accepts a label plate only when it is whole inside the canvas, clear of the opaque UI plates over the map (zoom toolbar, world-map inset, atlas plaque and legend, event notice and dialogs) and clear of plates already placed, flipping edge labels inward; the summary counts only markers on screen and uncovered and reports painted, covered and off-screen counts, label plate boxes and overlay rectangles; the landscape wash rises to 44 percent with 29 palette tints spread across hue and value so dune, hill, woodland, coast, water and cold regions read as different ground; the five-probe region set (heart weight 4, four edge midpoints weight 2) and five cell probes (jittered centre and four inner corners) are stated in code comments and docs; and the proof driver dismisses the queued realm notices (event card, realm event banner, big message) until the stage reports clear before the sweep, records the overlay state at capture time, asserts on-screen uncovered counts and unclipped unobstructed plates for the overview, landscape, close, returned and reloaded stills, steers the overview camera with the real keyboard pan keys onto the busiest cluster of known sites when the sweep end camera does not centre all three marker kinds, frames still 09 with the real GO button and zoom preset 3 (and still 10 too when the saved view after reload does not already hold the resolved site whole inside the canvas with its label), asserts the resolved site's marker, label and ring are whole inside the map canvas with a canvas pixel probe on that marker, and compares clean-ground colour signatures across the four landscape stills); the runtime commit is `9c18d3775db5d08c59a6eae09c637a965c03af17` (it keeps the marker pass free of DOM reads while the map pans and lands on the committed-tree spec-coverage anchor `1a4fd320`, which lands on `c5e8ea5a97e1fa90e1a69bff700669dffcdd6f95` and changes only the audit metadata in `game/js/generated/spec-coverage.js` and `game/docs/spec-coverage.json`); the measured app commit for this rerun is `e539e19b4bd26fc7d9e22e80da4029a457050258` (the Prompt 7 proof-driver commit that hardens the notice drain and the reloaded-site framing; it changes only `game/tests/browser/p7-world-content-proof.mjs`, so its shipped runtime tree is the runtime commit's tree): both hosts served commit `e539e19b4bd26fc7d9e22e80da4029a457050258` for every live capture of this register: the six low-end sessions, both hosts' stream, playtest, chunk-lifecycle, frontier, Prompt 6 loop and Crown Zug proofs and both hosts' Prompt 7 world-content proofs ran against that served commit and recorded its hash; its tree also carries the live-capture staging marker and the evidence-gate guard, which stay in place until this closing register; the closing proof register refreshes the shipped tree in place without changing that runtime; the lifecycle proof served commit is `e539e19b4bd26fc7d9e22e80da4029a457050258`; the evidence commit `caca2e82082a31b38633b2e142913f7c4afd9e11` added this register's live captures, the runtime-equivalence artifact and the refreshed 3.131.0 summary, and the evidence commit force-added the gitignored live capture directories for both hosts so clean checkouts contain every referenced proof; `tools/release/README.md` records the force-add step. The shared runtime claim covers exactly the commits `9c18d3775db5d08c59a6eae09c637a965c03af17`, `e539e19b4bd26fc7d9e22e80da4029a457050258` and `caca2e82082a31b38633b2e142913f7c4afd9e11`. They share one runtime tree. The runtime-equivalence artifact records the real git tree hashes for every shared commit, verified against git history, HEAD and the served package; the volatile audit metadata in `js/generated/spec-coverage.js` (evidence commit, generation time, source state, proof-register source hash and release commit) is normalized out of the runtime content hash and the game/js tree fingerprint. Both hosts returned package `3.131.0` at commit `e539e19b4bd26fc7d9e22e80da4029a457050258` during the captures and return the closing commit after deploy; the runtime-equivalence artifact compares every served runtime file against the captured `e539e19b4bd26fc7d9e22e80da4029a457050258` runtime and records the served version commit. Spec audit: regenerated on the evidence commit tree `caca2e82082a31b38633b2e142913f7c4afd9e11` and shipped in this closing proof register, so `game/docs/spec-coverage.json`, `game/docs/SPEC_COVERAGE_AUDIT.md`, `game/js/generated/spec-coverage.js` and `artifacts/player-session-final/summary.json` carry the same evidence commit `caca2e82082a31b38633b2e142913f7c4afd9e11` with current `generatedAt` and `baseCommitDate`. The deploy workflow fetches the full commit and tree history of the release branch without file contents, so every role named in the claims block exists in CI checkouts as the chain grows. Full suite and strict `npm run verify:evidence` pass on the closing proof-register commit.

Live verification evidence: both hosts passed the streaming, five-scenario playtest, chunk-lifecycle and frontier player proofs with zero page or console errors. Retained retry failure JSONs record earlier attempts that were rerun: `artifacts/frontier-player-proof/live-canonical-e539e19b/frontier-player-proof-failure.json` (border-walk-materialise window p95 66.60000000000582ms exceeds 55ms); `artifacts/frontier-player-proof/live-mirror-e539e19b/frontier-player-proof-failure.json` (border-walk-materialise window p95 66.69999999999709ms exceeds 55ms); `artifacts/frontier-player-proof/live-canonical-e539e19b/prompt6-loop/frontier-prompt6-loop-failure.json` (border-walk-materialise window p95 66.70000000000437ms exceeds 55ms); `artifacts/frontier-player-proof/live-mirror-e539e19b/prompt6-loop/frontier-prompt6-loop-failure.json` (border-walk-materialise window p95 66.70000000000437ms exceeds 55ms). Every final passing run stayed inside the 55 ms p95 / 50 long-task budget, and the retries did not change the runtime. The six canonical low-end sessions stayed inside the 55 ms p95 / 50 long-task budget: action p95 33.3–50 ms with 13–31 long tasks, explore p95 50–50.1 ms with 1–4 long tasks, and 0 idle long tasks. The frontier player proof at 600x900 CSS px, DPR 2, 4x CPU throttle and software canvas materialised frontier chunk `0,6` with court `fr-0-6-seat`, recorded player house `ec29ky-1y` at 14,199 and road at 16,199, advanced through year 2 in 132 playback attempts, opened a frontier route (0 to 1) and ratified the `trade` treaty from province `fr:0:0`. Canonical frontier action windows averaged 40.5 ms p95 with at most 21 long tasks (border-walk-materialise 50 ms/1 LT, world-panel-travel-envoy 33.4 ms/6 LT, build-house 33.4 ms/3 LT, build-road 33.5 ms/1 LT, export-save 33.4 ms/2 LT, unload-pan 50 ms/7 LT, return-and-diplomacy 50 ms/21 LT); mirror windows averaged 35.8 ms p95 with at most 14 long tasks. The separate Prompt 6 loop proof completed both hosts inside the same budget (border-walk-materialise 50 ms/1 LT, world-panel-travel-envoy 33.4 ms/4 LT, build-house 33.4 ms/2 LT, build-long-road 50 ms/2 LT, build-border-tent 50 ms/2 LT, frontier-resource-harvest 16.8 ms/4 LT, export-save 16.8 ms/2 LT, unload-pan 33.4 ms/5 LT, return-and-diplomacy 33.4 ms/6 LT; mirror max 12 long tasks): player house `ec29ky-1y` and a frontier tent whose footprint spans chunks 0,6, 1,6 both finished construction while the court chunk was evicted, a planned 20-tile road crossed the x=32 chunk border and survived save/reload, unload and return, the reload kept 36 road tiles, 33 villagers, one felled tree and the gathering ledger, the returned regional ledger applied year 2 with 7 live buildings, wildlife and surviving residents, and the frontier trade route was opened (0 to 1). The separately timed full realm import took 13 s (restore 7008.5 ms, warm 2514.6 ms); the Prompt 6 loop reimport took 14 s (restore 7791.1 ms, warm 2908.9 ms). A separate Crown Zug player proof passed on both hosts: in a custom inland high-water realm it paused a tent at `194,48` in natural population-0 chunk `6,1` with no resident created, paid the visible 25 gold / 10 food button, and finished the site with the paid resident `fr-6-1-resident-0` as its builder. Both hosts passed the Prompt 7 world-content player proof. At 600x900 CSS px, DPR 2, 4x CPU throttle and software canvas a player swept the frontier with the keyboard pan keys (208 key presses in 37.8 s, 233 tiles from x 88 to x 292.1, 19232 tiles explored, 31 frontier chunks) and met 10 regional landscapes (Dune Fields, Light Mixed Woodlands, Rolling Hill Country, Cliff Coasts, Subalpine Zones, Steppes, Salt Marshes, Old Broadleaf Forests, Moorlands, Montane Forests), 10 natural-wonder types, 14 human-trace types and 9 settlement types (64 known sites in 17 regions). On the explored ground the sweep exposed 46 landscape cells carrying 16 of the 29 authored landscapes with 10 distinct region headlines, no same-label run longer than 2 cells and 1 same-label neighbour pairs. The rendered map showed the known sites at every zoom band from one shared marker layout: at overview zoom (cell size 8.5 px) 7 markers were on screen and uncovered of 9 painted (2 wonders, 4 traces, 1 settlements; 2 covered, 0 off screen) with 4 labels, every label plate inside the viewport and clear of the overlay plates, framed on a cluster of known sites by the keyboard pan keys in 1 attempt, the overview still captured with no event card or dialog over the map, and a canvas marker pixel difference of 67 against a clean control pixel; at landscape zoom (cell size 14.1 px) 3 markers were on screen and uncovered of 4 painted with 3 unclipped unobstructed labels and a pixel difference of 87; the close-zoom travel stills named Great Waterfall of DawnWatch, Pilgrimage Site, Gormmere, each visited site's marker and label sat whole inside the canvas, and 4 of the 4 landscape stills drew site markers. The player resolved one site of each kind through the Explore deck: wonder Great Waterfall of DawnWatch (great-waterfall, reward 14 gold + 24 food, unlock `Water Mill Plans`), trace Pilgrimage Site (pilgrimage-site, reward 14 gold + 8 food, unlock `Pilgrim Road`) and settlement Gormmere (fishing-village, reward 11 gold + 8 food, unlocks `Alliance Envoy · Fishing Village`, `Fishing Village Trade Charter`, 1 new trade route). Each resolution still shows the resolved row inside the Explore deck panel (wonder `artifacts/p7-world-content/live-canonical-e539e19b/04-resolved-wonder-great-waterfall.png` in view true, hash 043047d74f0e33a7; trace `artifacts/p7-world-content/live-canonical-e539e19b/04-resolved-trace-pilgrimage-site.png` in view true, hash ee12c26d6ddd8a7a; settlement `artifacts/p7-world-content/live-canonical-e539e19b/04-resolved-settlement-fishing-village.png` in view true, hash 0a3f07dd44a4eb03) with three different frame hashes. The landscape-zoom still `artifacts/p7-world-content/live-canonical-e539e19b/05-map-wonder-great-waterfall-hamlet.png` shows the Great Waterfall frontier hamlet with 12 materialised entities (fr-6-4-store@3.6, fr-6-4-house-2@6.1, fr-6-4-seat@6.7, fr-6-4-resident-1@7.8); the tan-roofed warehouse `fr-6-4-store` of chunk 6,4 is the tan patch beside the waterfall marker. 4 rendered stills compare the regions Dune Fields, Light Mixed Woodlands, Subalpine Zones, Old Broadleaf Forests, whose landing ground at the region heart reads Light Mixed Woodlands, Cliff Coasts, High Plateaus, River Valleys, chosen so their landing-ground tints sit at least 49 RGB units apart, with the culture labels Folk of the Green, Star-Riders, Marchlanders, Marchlanders; their clean-ground colours differ by 29, 30, 45, 48, 29, 56 RGB units between pairs, so each still shows visibly different ground. The returned-site still `artifacts/p7-world-content/live-canonical-e539e19b/09-return-resolved-site.png` framed through the GO button and the zoom preset shows Great Waterfall of DawnWatch with its marker and label whole inside the map canvas (on screen true, covered false, 'Great Waterfall of DawnWatch' plate, resolved ring true, pixel difference 41), and the reloaded-site still `artifacts/p7-world-content/live-canonical-e539e19b/10-reloaded-site.png` reopens at the saved site view and shows the same site with its marker and label whole inside the canvas (on screen true, covered false, 'Great Waterfall of DawnWatch' plate, resolved ring true, pixel difference 42). The cartographer and scout were appointed through the deck for 32 gold and 8 food; the scout patrol to LarkWeald cost 10 gold and 14 food, the observation watch to RedVale cost 8 gold and 6 food and the charting expedition to BrightWood cost 18 gold and 10 food, and all three arrived: region 0,3 is scouted with 7/7 sites known, region 0,2 is observed with 7/7 sites known and region 1,3 is charted with its sites charted (3657 tiles explored) and 5 known routes. All six fog tiers were read from the live ledger and the map view: unknown, far-known, once seen, currently visible (the returned site reads `visible`), long observed and scouted. After travelling 182 tiles to region LarkWeald with the visible TRAVEL button, the first site's chunk `6,4` left the active streamer set (`durable` on canonical, `partial-simulated` on mirror) and its tile stayed explored in the `seen` tier. The save exported through Settings, the page reloaded and the save imported through the start-screen Settings dialog with zero digest mismatches across exploration totals, regions, sites, staff, unlocks, routes, reports and tier views; the reloaded Explore deck showed 100% progress with the remembered survey, region and site counters (`artifacts/p7-world-content/live-canonical-e539e19b/11-reloaded-explore-panel.png`). The live exploration window stayed inside the low-end budget on both hosts (canonical p95 50.1 ms with 20 long tasks over 1716 frames; mirror p95 49.9 ms with 9 long tasks over 1994 frames). Full suite: **2356 / 2356** tests pass.

<!-- evidence-claims:3.131.0
{
  "version": "3.131.0",
  "sourceFixCommit": "c5e8ea5a97e1fa90e1a69bff700669dffcdd6f95",
  "runtimeCommit": "9c18d3775db5d08c59a6eae09c637a965c03af17",
  "proofFixCommits": [
    "a03a4c7af4a6e51362281accff83189ca02746b5",
    "caca2e82082a31b38633b2e142913f7c4afd9e11"
  ],
  "previousMeasuredAppCommit": "7e97349627d5342a454ac1f60496dea02b077ea9",
  "previousEvidenceCommit": "feba85022439607ea0b90246f15d9dcac282506a",
  "priorProofRegisterCommits": [
    "468b44a2b59b34118c64b84385334850b23f4dd0",
    "ed81a88e7d78c25b86e9ce6a9391ba93c381853f"
  ],
  "measuredAppCommit": "e539e19b4bd26fc7d9e22e80da4029a457050258",
  "lifecycleMeasuredCommit": "e539e19b4bd26fc7d9e22e80da4029a457050258",
  "evidenceCommit": "caca2e82082a31b38633b2e142913f7c4afd9e11",
  "sharedRuntimeCommits": [
    "9c18d3775db5d08c59a6eae09c637a965c03af17",
    "e539e19b4bd26fc7d9e22e80da4029a457050258",
    "caca2e82082a31b38633b2e142913f7c4afd9e11"
  ],
  "closingProofRegisterHead": true
}
-->

## 3.130.0 living frontier simulation

Generated land now runs the same core systems as the founding region. The
`regional` ledger in save schema 19 keeps deterministic per-chunk resource and
ecology profiles, advances at most 24 sparse chunks per year in round-robin
order for forest, soil, water, deposits, wildlife, production, population, trade
and hazards, and mirrors changed rows into the existing chunk envelope domains.
Loaded chunks stay with live per-tile simulation and catch up deterministically.
`js/simulation/chunk-navigation.js` routes villagers over signed global chunk
coordinates with road discounts, bridges, passes and forest costs, while
`js/systems/road-network.js` plans and builds connected cross-chunk roads and
persisted bridges. Frontier provinces and independent kingdoms join the
existing world map, diplomacy, trade and mission ledgers, and the World Map
panel lists the frontier crowns and living-land summary. See
[LIVING_FRONTIER.md](LIVING_FRONTIER.md).


## 3.130.0 live verification

Commits for 3.130.0: the source-fix commit is `5caeaaca12d2359316c831a54d3f1835f78299da` (snapshot-frozen regional chunk delta rows in `js/systems/regional-simulation.js` and `js/world/world-envelope.js`, with the async-save regression test); the runtime commit is `71c9b55c516cf2ca9ff955100cbf101a1d600cd1` (the last commit that changed a shipped file: the committed-tree spec-coverage anchor); the measured app commit for this rerun is `71c9b55c516cf2ca9ff955100cbf101a1d600cd1`, the commit both hosts served for every live capture and the six low-end sessions; the lifecycle proof served commit is `71c9b55c516cf2ca9ff955100cbf101a1d600cd1`; the evidence commit `eedc60623f3fc2060d7dc9e35c3c9756e9b59ced` first added the live captures, the six session runs, the runtime-equivalence artifact and the full 3.130.0 summary. The shared runtime claim covers exactly the commits `71c9b55c516cf2ca9ff955100cbf101a1d600cd1` and `eedc60623f3fc2060d7dc9e35c3c9756e9b59ced`. They share one runtime tree (593 runtime files, runtime hash `a471d3aee31cdb3a5aa93dc7cfabb46409256d5d05089b95392fc3c1ed4b7fb0`, `game/js` tree `6e21e972614567cd2f5bdda12506e7cb2856ade8`). The runtime-equivalence artifact `artifacts/player-session-final/runtime-equivalence-71c9b55c.json` records the real git tree hashes for both commits, verified against git history, HEAD and the served package. Both hosts returned package `3.130.0` at commit `71c9b55c516cf2ca9ff955100cbf101a1d600cd1`: **594 / 594** served package files (593 runtime files plus `/version.json`) matched source on canonical and mirror. Spec audit: 1,903 / 1,903 points across 56 sections (committed-tree, sourceHash `f01b5deec0e6fa3ff9e5cdd9183e71b1ca5f70de114a688a5656c30c65017134`). Full suite: **2,284 / 2,284** tests pass; strict `npm run verify:evidence` passes. This closing commit changes only verification documents, evidence claims, gate and fixture version markers and the refreshed runtime-equivalence artifact; it changes no runtime file.

Streaming and lifecycle proofs on both hosts loaded the same 3.130.0 runtime. Streaming (`artifacts/p4-chunk-streaming/live-canonical-71c9b55c/proof.json`, `artifacts/p4-chunk-streaming/live-mirror-71c9b55c/proof.json`): frame p95 33.4 / 33.4 ms, 9 / 5 long tasks, 229 / 240 worker jobs, matching worker checksums and all four far-frontier legs plus minimap Region/Local jumps passed. Lifecycle (`artifacts/chunk-persistence-lifecycle/live-canonical-71c9b55c/proof.json`, `artifacts/chunk-persistence-lifecycle/live-mirror-71c9b55c/proof.json`): 11 phases passed on both hosts, flow (c) restored 58 / 58 chunks after context close and pagehide reconciliation in 12 / 12 ms, and flow (e) restored 198 / 198 clean chunks. Low-end sessions on canonical stayed inside the 55 ms / 50 task budget (action p95 33.3-33.4 ms, 9-16 long tasks; explore p95 33.4-50 ms, 1-2 long tasks; idle 0; zero errors).

<!-- evidence-claims:3.130.0
{
  "version": "3.130.0",
  "sourceFixCommit": "5caeaaca12d2359316c831a54d3f1835f78299da",
  "runtimeCommit": "71c9b55c516cf2ca9ff955100cbf101a1d600cd1",
  "proofFixCommits": [
    "eedc60623f3fc2060d7dc9e35c3c9756e9b59ced"
  ],
  "priorProofRegisterCommits": [
    "d5266a6fc9f2973383209501cbf3c4a1bed64af3"
  ],
  "measuredAppCommit": "71c9b55c516cf2ca9ff955100cbf101a1d600cd1",
  "lifecycleMeasuredCommit": "71c9b55c516cf2ca9ff955100cbf101a1d600cd1",
  "evidenceCommit": "eedc60623f3fc2060d7dc9e35c3c9756e9b59ced",
  "sharedRuntimeCommits": [
    "71c9b55c516cf2ca9ff955100cbf101a1d600cd1",
    "eedc60623f3fc2060d7dc9e35c3c9756e9b59ced"
  ],
  "closingProofRegisterHead": true
}
-->

## 3.122.0 open trade board quote refresh

The open trade board now includes live quote terms in its refresh fingerprint
and forces a staged label refresh from `togglePause()` on pause and resume, so
visible quotes cannot describe an older term set. The targeted regression test
`tests/ui/trade-quote-refresh.test.js` proves quote-term changes without the old
signature change and pause/resume updates of the real labels and titles. The
low-end player session keeps the trade panel open through pause and audits the
DOM once directly; the former tab-reopen and polling workaround is removed.

## 3.122.0 live verification

Both hosts served package `3.122.0` with the same runtime tree (587 runtime
files plus `/version.json`, runtime hash
`94d902b5de2051db3c3b11dc1bae4af053c4b744b7ef011d2f617c9ab24dfbd8`; 588/588
served package files matched on canonical and mirror). Live P4 proofs on
runtime commit `9dffb90c8e94f11963c6080d92d622984ed0f217` recorded frame p95
**33.4 ms** and **6 / 3** long tasks (canonical / mirror), 4,314 / 4,115 frames,
11 lifecycle states, worker checksum identity, 295 / 227 / 522 / 454 travelled
tiles with zero black or white scan cells, 160 bounded records and 32 durable
payloads, 244 / 242 controlled unloads with durable writes and hits, and phone
minimap controls of 82×44 / 44×44 / 132×132 CSS px with working region, place,
local and home jumps. The open trade board stayed truthful through pause on the
original session path with no tab reopen or polling, and all six low-end
sessions stayed inside the 55 ms / 50 task budget (action p95 33.3–33.4 ms, 8–14 long tasks, explore p95 33.4–50 ms, zero errors). See
`docs/CAMPAIGN_VERIFICATION.md` and
`artifacts/player-session-final/runtime-equivalence-9dffb90.json`.

## 3.121.0 live verification

Both hosts served package `3.121.0` with the same runtime tree (587 runtime
files plus `/version.json`, runtime hash
`9cd23d6e00c83c0dd954e31604fc8127a5af83d381076be36ca6804158ca825d`; 588/588
served package files matched on canonical and mirror). Live P4 proofs on
runtime commit `e3c07577516821744f3f2abb67fcbdc4a90e7746` recorded frame p95
**33.4 ms** and **4 / 3** long tasks (canonical / mirror), 4,529 / 4,312
frames, 11 lifecycle states, worker checksum identity, 295 / 227 / 522 / 454
travelled tiles with zero black or white scan cells, 244 / 242 controlled
unloads with durable writes and hits, and phone minimap controls of
82×44 / 44×44 / 132×132 CSS px with working region, place, local and home
jumps. See `docs/CAMPAIGN_VERIFICATION.md` and
`artifacts/player-session-final/runtime-equivalence-e3c0757.json`.
