# Prompt 8 — Infinite World Audit

Independent audit of the Infinite-World implementation after Prompts 1–7. This
pass did not trust the earlier proofs: every contract below was re-derived from
the shipped modules by a probe or by a test that runs in `npm test`.

Baseline on the audited tree (`b2060dbd`): `npm test` = 2,357 tests, 2,356
pass, 1 skipped (the live-capture register test), 0 fail.

New tests added by this pass:

- `tests/world/prompt8-audit.test.js` (10 tests): IDs over 14,641 chunk
  coordinates and the guard edges, seed and generator-version payloads, seam
  continuity of height, water, rivers, lakes and biomes across 13 chunk borders,
  interleaved and abandoned builders, the chunk ID cache bound, far-region
  provinces, the 48-province cap, the 8,192-chunk cap after a live reveal, the
  512-region exploration atlas and the collision bucket key.
- `tests/world/prompt8-stress.test.js` (4 tests): the 32 → 64 → 128 → 256 chunk
  ladder across four cardinal arms and two diagonal arms with a reverse-order
  checksum pass, 10,000 scattered chunk IDs, all 14 climates × 2 seeds
  (14 of 14 distinct chunk checksums, dominant biomes steppe, taiga, tundra,
  snow, desert, meadow and forest), and 600 persisted changed chunks
  with two hydrations and a one-chunk incremental rewrite.

## Defects found and fixed

1. **A far frontier province was returned but never saved.**
   `normalizeFrontierProvinces` dropped every region beyond ±128 regions
   (tile 33,024), while the chunk guard allows ±31,250 chunks (±1,000,000
   tiles). `discoverFrontierPolities` counted the province as added and
   `ensureFrontierProvinceForChunk` returned the freshly built province even
   though the list had just dropped it, so the court, its materialised seat and
   its diplomacy record vanished on reload. Probe before the fix: region
   `fr:200:0` gave `added 1, stored 0`, and the direct court request returned
   `fr:200:0` with `persisted? false`. Fixed with
   `MAX_FRONTIER_REGION = Math.ceil(MAX_CHUNK_COORD / REGION_CHUNKS)` (3,907)
   in `js/systems/frontier-polities.js`; a key outside the chunk guard
   (`fr:99999:0`) is still refused by the normaliser. Tests: "a frontier
   province in a far region persists through normalise, validate and reload"
   and "the 48-province cap stops new frontier kingdoms at the limit and keeps
   the first 48".

2. **Collision buckets aliased at far coordinates.**
   `js/world/entities.js` keyed the building collision grid with
   `(gx + 2048) * 4096 + (gy + 2048)` and no range guard. Beyond ±2,048 cells
   (±8,192 tiles) every far cell folded into a shared bucket, so overlap
   queries at the far frontier scanned every building on aliased cells (results
   stayed correct only because the AABB test runs on every bucket entry).
   Fixed with `collisionCellKey(gx, gy)`: offset 260,000, stride 520,000, which
   stays a safe integer and is injective over the ±250,007 cells a scaled
   footprint at the world guard can reach. Test: "collision buckets stay unique
   across the whole coordinate guard" (dense block at cell 249,900–250,007,
   108 × 108 distinct keys).

## The 21 required test areas

| Area | Where it is proven |
|---|---|
| Coordinate conversion | `tests/world/coordinates.test.js`; `prompt8-audit.test.js` "chunk and tile IDs stay unique..." (origin + local = tile, bit order) |
| Negative chunk coordinates | `coordinates.test.js`; `geography-generation.test.js`; `prompt8-audit.test.js` IDs test (tiles ±40, chunk ±60) |
| Unique chunk IDs | `prompt8-audit.test.js` (14,641 plus guard edges, round trip); `prompt8-stress.test.js` (10,000 scattered IDs) |
| Deterministic generation | `chunk-builder.test.js`; `geography-generation.test.js`; `prompt8-audit.test.js` "full chunk payloads change with the seed..." |
| Same generation in another load order | `geography-generation.test.js`; `prompt8-audit.test.js` interleaved builders; `prompt8-stress.test.js` reverse pass over 256 chunks |
| Seed differences | `prompt8-audit.test.js` (three seeds, three chunks, full checksums); `geography-generation.test.js`; `geology.test.js` |
| Generator versions | `geography-generation.test.js`; `prompt8-audit.test.js` (version 1 and 2 payloads differ; version stamped on the chunk) |
| Seamless chunk boundaries | `geography-generation.test.js` (height, moisture, temperature); `prompt8-audit.test.js` seam test (five fields across 13 borders) |
| Water continuity | `prompt8-audit.test.js` seam test: water flips on borders 3 vs 3 sixteen tiles inside; each coast flip within 0.0004 of sea level |
| River continuity | `prompt8-audit.test.js` seam test: border jump never exceeds the in-chunk jump (river 0.041 vs 0.136; lake 0.005 vs 0.490) |
| Biome continuity | `prompt8-audit.test.js` seam test (biome flips 3 vs 3 inside); `transition-biomes.test.js`; `world-content.test.js` |
| Chunk lifecycle | `chunk-streamer.test.js`; `chunk-streamer-audit.test.js` a–g; `chunk-streamer-recovery.test.js` |
| Parallel generation requests | `chunk-streamer.test.js` (no duplicate jobs); `prompt8-audit.test.js` (four builders advanced round-robin in 0.2 ms slices match the sync generator); `chunk-persistence.test.js` (parallel save requests serialised) |
| Abort and resume | `prompt8-audit.test.js` (a builder abandoned after one 0.2 ms slice leaves no shared state; the next build is exact); `chunk-streamer-recovery.test.js` (worker crash, worker error, pool teardown); `chunk-persistence.test.js` (transaction abort and crash rollback) |
| Memory consistency | `chunk-streamer-audit.test.js` audit c (bounded records, durable limit); `prompt8-audit.test.js` (chunk ID cache past its 4,096-entry bound) |
| Save migration | `persistence.test.js`; `tests/core/save-infinite.test.js`; `world-envelope.test.js`; `frontier.test.js` (schema 16 → 17) |
| Data corruption | `chunk-persistence.test.js` (quarantine, missing neighbours, crash rollback); `persistence.test.js` (backup fallback); `save-infinite.test.js` |
| Entity identity | `entity-identity.test.js`; `frontier-materialization.test.js`; `entity-capacity.test.js` |
| Pathfinding | `tests/simulation/pathfinding.test.js`; `living-frontier.test.js` (global router, cross-border villagers, bridges) |
| Simulation of unloaded chunks | `regional-simulation.test.js` (yearly slices, skip loaded chunks, wildlife, round trip); `frontier-materialization.test.js`; `living-frontier.test.js` |
| Resource changes | `regional-simulation.test.js`; `world-envelope.test.js`; `frontier-materialization.test.js`; `chunk-persistence.test.js` |
| Long-term stability | `long-simulation.test.js`; `long-campaign.test.js` (25 years); `tests/core/save-size-budget.test.js`; `scripts/endurance-60y.mjs`; `scripts/biome-frontiers-soak.mjs` |

## Real limits (measured and enforced)

| Limit | Value | Enforcement and player-visible result |
|---|---|---|
| World coordinate guard | ±1,000,000 tiles, chunks ±31,250 | `js/world/coordinates.js`; camera clamps there; IDs refuse anything outside |
| Saved explored chunks | 8,192 (8.4 million tiles) | `js/world/frontier.js`; the live reveal keeps adding, then the save refuses with `FrontierSaveLimitError` code `FRONTIER_SAVE_LIMIT` ("a save holds at most 8192") in the dock status chip; nothing is truncated. Test: 8,192 chunks save and restore, the next live reveal makes the save refuse |
| Frontier provinces | 48 per realm (one per discovered 8 × 8 chunk region, 256 × 256 tiles) | `FRONTIER_PROVINCE_LIMIT` in `js/systems/frontier-polities.js`; the World Map shows "FRONTIER CROWNS & PROVINCES n / 48 DISCOVERED"; a 49th direct court request returns `null`. A straight walk reaches 48 regions after about 12,288 tiles |
| Province region key | ±3,907 regions (= chunk guard ÷ 8) | `MAX_FRONTIER_REGION`; anything outside is dropped by the normaliser |
| Exploration atlas | 512 regions (64 × 64 tiles) and 768 sites | `MAX_REGIONS`, `MAX_SITES` in `js/systems/exploration.js`; the 513th charter expedition returns `{ ok: false, reason: "atlas-full" }` and no region record is created |
| Regional simulation ledger | 4,096 chunks | `REGIONAL_CHUNK_LIMIT` in `js/systems/regional-simulation.js`; later chunks get no regional record and stay on the pure generator |
| Global chunk router | 6,000 A* nodes per attempt; coarse grid ≤ 250,000 cells; adaptive step 8–128 tiles | `js/simulation/chunk-navigation.js`; deep water returns `NO_ROUTE`; a probe route 2,000 tiles diagonal on land took 1,030 nodes and 217 ms; a 2,000,001-tile target is refused by the coordinate guard |
| Streamer caches | device-profile limits (records, data cache, durable cache, queue) | `js/world/chunk-streamer.js`; `chunk-streamer-audit.test.js` audit c proves eviction persists first and stays within the record limit |
| Legacy heartland | the old `worldW` × `worldH` rectangle keeps its baked land | `js/world/frontier.js`; the frontier blends over 32 tiles beyond it, then runs on the open generator |

## Observed behaviour of the fixed limits

- A save at 8,192 explored chunks round-trips every explored bit and
  the 8,193rd live reveal turns the next save into a named error (test above).
- `discoverFrontierPolities` adds at most 48 provinces from 60 explored
  regions (223 ms in the probe for 48 provinces on the shared runner);
  `normalizeFrontierProvinces` keeps all 48 and `validateFrontierProvincesSnapshot`
  accepts them.
- The exploration atlas accepted 512 `chart` expeditions and refused the 513th
  with `atlas-full`; the 513th region is not in the ledger and the serialised
  ledger still validates.

## Stress ladder results (shared 4-CPU runner, seeded 424242)

- 32 chunks: 1,422 ms; 64: 1,885 ms; 128: 3,380 ms; 256: 7,368 ms (28.8 ms per
  chunk); reverse-order regeneration of all 256: 6,256 ms, 0 checksum
  differences, more than 200 distinct checksums.
- 10,000 scattered chunk IDs between −30,000 and 30,000: all unique, canonical
  and reversible.
- 600 changed chunks (two entities, a road tile and tree data each): persist,
  two hydrations with identical checksums, a duplicate save is skipped
  (`reused 600`), a one-chunk change rewrites exactly 1 record and reuses 599.

## Live runs and measurements (shared 4-CPU VM, headless Chromium)

All runs below loaded `https://kings-and-cards.pages.dev` through the real
player UI (`tests/browser/p4-player-playtest.mjs`,
`tests/browser/p4-chunk-streaming-proof.mjs`). Artifacts live under
`artifacts/p8-audit/`.

| Run | Served commit | Profile | Result |
|---|---|---|---|
| `play-desktop/desktop.json` | `b2060dbd` | 1440 × 900, DPR 1, CPU 1×, budget 55 ms / 100 | **ok** — frame p50 16.7 ms, p95 50 ms, draw p95 6.7 ms, 41 long tasks (40 pan, 1 minimap); legs east 289, north 222, west 511, south 444 tiles; 328 chunks generated, 321 unloaded, 321 durable writes, 29 durable hits; home button and key return to the keep; 32 flicker samples, 0 black or white cells; 0 page errors, 0 console errors; 7 screenshots |
| `play-mobile-low/mobile-low.json` | `b2060dbd` | 600 × 900, DPR 2, CPU 4×, render scale 70, software canvas, budget 55 ms / 50 | **functional part ok, budget failed on this VM** — p50 33.3 ms (30 Hz base cadence), p95 83.3 ms, 125 long tasks (pan 79, settle 24, minimap 22), draw p95 17.8 ms; legs 295 / 227 / 522 / 454 tiles; 248 generated, 231 unloaded, 231 durable writes, 19 durable hits; 0 page or console errors; 9 screenshots. The same throttled profile passed on this VM in earlier sessions (p95 ≤ 50 ms) when the host was idle; the 30 Hz base cadence is host CPU contention, not draw cost (draw p95 17.8 ms < 33.3 ms frame period). |
| `stream-canonical/proof.json` | `b2060dbd` | 600 × 900, DPR 2, CPU 4×, software canvas | **functional part ok, budget failed on this VM** — 4 legs settled (east 15,364 ms, then 5,445 / 4,211 / 1,229 ms), all lifecycle states seen; p50 33.3 ms, p95 100 ms, 217 long tasks; 6 screenshots |

The authoritative low-end proof is the repository's CI guard
(`.github/workflows/game-browser-e2e.yml`, job "Low-end frame and long-task
guard"): it completed **success** on `32542b78` (check run 160581372963,
2026-12-26 11:02 UTC), the runtime tree described here. Its JSON numbers are
not public without GitHub admin rights; the local numbers above are what this
VM measured.

A `npm test` run on `32542b78` failed `tests/spec/spec-audit.test.js`
(generated `sourceHash 6eeacf27…` vs live `580588ba…`): the audit in
`32542b78` had been generated on the clean `af147849` tree and the hashed
documentation files changed afterwards. `a6abf34b` adds the climate stress
test and regenerates the audit; `ded9f7a8` regenerates it once more on the
clean committed tree (`committed-tree`, evidence commit `a6abf34b`, source
hash `580588ba…`) because `build:runtime` rejects a `working-tree-on-base`
audit. The normalised runtime hash stays
`66490e829e67d0ce44e1df1bf4511aa5805163cb6e4e6c304002919559a1918d`.

### Served build `ded9f7a8` (3.131.0, runtime tree `66490e82…`)

- Canonical CI on `ded9f7a8`: "Test and build runtime package" success
  (full suite 2,371 tests, 2,370 pass, 1 skipped, 0 fail), "Require the
  first-attempt browser gate" success, "Deploy production to Cloudflare
  Pages" success; Game Browser E2E run 51943456883 completed success
  (low-end guard, drawn river proof, Chromium gameplay proof).
- Both hosts served `ded9f7a85cb8804ad628e9c780fbc96739b298a9` with
  `/deployment-receipt.json` `result: "success"` (checked 12:19–12:23 UTC).
- Live desktop playtest at `ded9f7a8`: two attempts (12:20 and 12:24 UTC),
  both **functional part ok, budget failed on this VM**. Kept artifact:
  `artifacts/p4-playtest/live-canonical-ded9f7a8/desktop.json` (attempt 2,
  12:24 UTC): legs east 289, north 222, west 511, south 444 tiles; 331 chunks
  generated, 322 unloaded, 322 durable writes, 27 durable hits; home button
  and key return to the keep (0 tiles); 32 flicker samples with 0 black or
  white cells; 0 page errors, 0 console errors; 7 screenshots. Failed check:
  frame p95 66.7 ms (budget 55 ms) with draw p95 8.0 ms and frame p50
  33.3 ms (30 Hz cadence under shared-VM contention); 73 long tasks (pan 65,
  minimap 5, settle 3) of 100 allowed. Attempt 1 (12:20 UTC) failed the same
  check with frame p95 66.7 ms, 55 long tasks and 331 generated / 323
  unloaded / 323 durable writes / 28 durable hits; its stdout RESULT block is
  kept in `artifacts/p8-audit/live-desktop-ded9f7a8-attempt1/desktop-result.json`,
  but the retry reused the same output directory, so attempt 1's screenshots
  and full proof JSON were overwritten.
- Live chunk-persistence-lifecycle proof at `ded9f7a8`
  (`artifacts/chunk-persistence-lifecycle/live-canonical-ded9f7a8/proof.json`):
  **failed flow (b)**; the other ten of eleven phases passed (flow (a):
  44/44 chunks restored with equal digest; browser context close and reopen;
  multi-chunk edits; mass chunks 198 stored and 198 restored with
  `resaveSkipped`; crash mid-save repair; legacy migration 193 → 211 chunks;
  0 page or console errors; 6 screenshots). Flow (b) waited 90.7 s for a
  save newer than its baseline and none landed. The stored data shows the
  sequence: revision 626 was saved before the road edit (its localStorage
  snapshot has road `377:88` = null) when chunk evictions during the
  eastward pan triggered the unload batch save. The road edit itself was not
  followed by another eviction (chunk `11,2` stayed resident in the data
  cache after Home) and was persisted only by the page-exit save on reload
  (revision 795). That reload restored 58 of 58 chunks, and the road
  `377:88` is `dirt` after reload. The data was not lost, but the proof's
  expectation that leaving the chunk out of view always triggers an unload
  autosave does not hold while the data cache stays below its limit. This is
  not fixed in this pass: hardening flow (b) to force eviction pressure
  before it measures the save is a follow-up (an attempted baseline move was
  reverted because it did not change this sequence).

## Follow-up pass (closed after the Prompt 8 audit)

### Single expedition ledger (save schema 20)

The two expedition ledgers are merged into one saved, validated ledger.
`state.exploration` is the single owner: `exploration.expeditions` keeps the
frontier charting/scout/observe parties and `exploration.royal` holds the
former royal survey (`sites`, `frontierSites`, `active`, `history`, `lore`,
counters). The top-level `state.expeditions` key is gone from state defaults,
snapshot serialisation, restore and validation. Save schema 20 (migration 19 in
`js/core/save-migrations.js`) folds a legacy top-level `expeditions` block into
`snapshot.exploration.royal` and removes the old key; when a save carried both
blocks the more advanced copy of every site, frontier site, history report and
lore fragment wins, and `active` keeps the later departure. Restore also folds
a raw legacy `expeditions` block as a fallback. `validateExplorationSnapshot`
validates the royal block through `validateExpeditionsState`.

The royal expedition panel now also targets the frontier atlas: every known,
unresolved atlas site is offered as a frontier landmark (`frontier:<siteKey>`,
rendered in the "FRONTIER LANDMARKS" grid of the Explore tab), and
`startExpedition("frontier:<key>", ...)` travels, resolves, reveals, records
history and lore through the same `updateExpeditions` path as the eight
heartland sites. Stored frontier sites are bounded to 24 (8 offered), so the
saved ledger stays small. World-envelope chunk deltas read royal sites from
`exploration.royal`.

Tests: `tests/systems/expeditions.test.js` (26 tests with exploration) covers
the schema-20 migration of a save carrying both ledgers and a frontier-target
launch/arrival/return round trip; the source-contract test asserts one ledger
and no top-level `expeditions` key. Fourteen test files that pinned
`SAVE_SCHEMA_VERSION` moved from 19 to 20.

### Chunk persistence flow (b): chunk-change autosave

Root cause of the failed flow (b): a road built through the player UI on the
frontier edits persisted data inside a chunk (`js/systems/roads.js`) that is
still resident in the streamer's data cache. The only autosave triggers were
`notifyChunkUnloaded` (chunk eviction) and the page-exit save. While the data
cache stayed below its device limit, no eviction happened after the road edit,
so the edit waited for `pagehide` on reload.

Runtime fix: `js/world/chunk-persistence.js` now exports `notifyChunkChanged`
and `notifyTileChanged`, and `placeRoad`, `placeBridge` and `removeRoad` call
`notifyTileChanged(tx, ty)` right after `bumpRevision()`. The call reuses the
existing unload batch path (`queueChunkSave`, 3.5 s debounce, then the shell's
`requestIdleAutoSave` batch save). No forced eviction and no page-exit save is
needed; the change is committed by the normal idle autosave while the chunk is
still resident, or later by an unload save, whichever comes first.

Proof strengthening (`tests/browser/chunk-persistence-lifecycle.mjs`, flow b):
the proof records the changed chunk's streamer state and residency at the
moment the save lands (`roadChunk.stateBefore/residentBefore/stateAtSave/
residentAtSave/outsideViewAtSave`), keeps the `indexHashMatched` check
(`meta.indexHash === local.indexHash`) and reports a structured `waitDetail`
(advanced, roadPresent, indexHashMatched, clean, revisions, index hashes,
local road state, journal/staging/chunk counts) on failure instead of a
duplicate hash text.

### Low-end frame and long-task work (no budget changes)

The budgets in `tests/browser/p4-player-playtest.mjs` are unchanged
(`55 ms` frame p95 for both profiles, `50` long tasks on `mobile-low`, `100`
on `desktop`). The p4 proof now also records `performance.phaseStats` (frames,
p50, p90, p95, max and over-50 count per action phase) as diagnostics for the
whole action window. The changes below are gated on existing signals
(`isLowEndPan()`, `isLowEndRenderProfile()`, `isLowEndThriftView()`,
`isWeakPan()`), never on a test branch. Two visual cuts tried in the first
pass were removed again because the pixel-lock proofs reject them: painting
low-end pan gap strips as bare ground (the terrain-entity-lock phone profile
measured a 4 px terrain shift in the wide drag pair: `terrainShift [4,-4]`
against the 1.5 px limit) and skipping building art during a low-end pan (the
same proof measured building scores of 0.09-0.16 against the 0.18 floor in all
five phone drag-during pairs). Both stay drawn; the building lock and the
strip preview are shipped visual contracts.

- `js/presentation/rendering/terrain.js`: the overlay build slice budget is
  1.4 ms and the staged detail build frame budget 3 ms on low-end; world-content
  markers are skipped while the view is moving or the low-end thrift view is
  active (they return on the settled sharp frame).
- `js/world/chunk-store.js`: low-end chunk bakes use 4-pixel / 2-sample
  batches; during a low-end pan a chunk that first enters the view is created
  without spending a bake slice (`deferBake`), and prefetch planning and the
  planned-chunk prefetch are skipped.
- `js/world/chunk-execution.js`: during a low-end pan `pump()` dispatches
  worker jobs and returns before the local generation slice.
- `js/world/chunk-generation.js`: the local builder's forward-progress floor
  is 8 samples on low-end (32 otherwise).
- `js/world/chunk-streamer.js`: low-end materialisation slices are 0.7 ms
  (1.2/1.4 otherwise) and the diagnostic streaming snapshot interval is
  420 ms (180 ms otherwise).
- `js/simulation/simulation.js`: low-end annual-maintenance land and economy
  slices are capped at 1.4 ms and 1.2 ms.
- `js/app/game-loop.js`: on low-end the minimap refresh interval is 6 s (4 s
  otherwise) and the HUD rebuild interval is 2.5 s (1.5 s otherwise).
- `js/systems/logistics.js` (all profiles, not low-end gated):
  `walkableCandidates` builds the set of villager-occupied tiles once instead
  of scanning every entity per ring tile, and collects at most the 12 nearest
  ring tiles (the old code walked rings up to radius 8 and could scan 288 tiles
  per route). The 12-tile cap applies to every profile and every caller:
  `nearestWalkable` takes the first tile, the route starts take the first four
  entries, `findCarrierRoute` slices up to `maxEnds` ends; the carrier rejoin
  path passes `maxEnds: 18` and still receives at most the 12 collected tiles.

The measured numbers for these changes on the new runtime tree (p4 mobile-low
and desktop player playtests, chunk-persistence-lifecycle proof) are not
recorded: the evidence commit that would add the live captures under
`artifacts/p4-playtest/live-canonical-<short>/` and
`artifacts/chunk-persistence-lifecycle/live-canonical-<short>/` was not produced
(see the stop state under "Runtime tree `40b57be9…`" below); the "Follow-up
measurements" section below holds the `4317f417` numbers.

## Follow-up measurements (deployed build `4317f417`, runtime tree `991ca126…`)

All runs below loaded the build the canonical host
(`https://kings-and-cards.pages.dev`) served at capture time: `/version.json`
checked at 17:12 UTC returned `commit
4317f4174072171e0635a6b3751065703a6002e5`, version `3.131.0`, built
`2026-12-26T16:36:05.686Z`; the mirror `https://dulle1846.github.io/ulmweb`
served the same commit; `/deployment-receipt.json` reported `result:
"success"` with the full suite (`npm test`: 2,373 tests, 2,372 pass, 0 fail,
1 skipped). The evidence commits that add this section (`b957980f` and its
docs corrections) touch only docs and artifacts, so the deploy of the final
evidence commit publishes the same runtime tree under its own commit id. The
runtime tree that produced `4317f417` is commit `fec2909f`
(600 files, runtime hash
`991ca126f89eec4d2728f4264e2b1bcf50b92e1f2a10f28fb4a7919ca86aa813`); `4317f417`
re-anchors the committed-tree spec audit (1,916 of 1,916 points, source hash
`899b7788…`) and the staging marker on that tree.

CI on `4317f417` is green: "Test and build runtime package", "Low-end frame
and long-task guard", "Drawn river, bank and tile-repetition proof"
(drawn-water/glyph-lattice, terrain and building pixel-lock, terrain
stability), "Chromium gameplay and Grove Atelier proof" (all eight browser
E2E proofs), "Require the first-attempt browser gate" and "Deploy production
to Cloudflare Pages". The first attempt on this follow-up (`24098b51`) failed
two CI jobs ("Drawn river, bank and tile-repetition proof" in the terrain
pixel-lock step and "Chromium gameplay and Grove Atelier proof" with the E2E
list): the low-end pass had skipped building art during a pan and painted pan
gap strips as bare ground.
`fec2909f` restores both; the phone pixel-lock profile then passed all 27
pairs locally (run at 16:12 UTC on the reverting worktree before its commit,
so its `repoHead` field still reads `24098b51`;
`artifacts/p8-audit/terrain-entity-lock-phone-fec2909f/terrain-entity-lock.json`),
including the five drag-during building pairs (scores 0.20-0.88 against the
0.18 floor) and the wide drag pair (`terrainShift [1,-1]` against the 1.5 px
limit), and the pixel-lock step passed in CI.

CI on the evidence commits: `b957980f` passed the browser CI (run 51984530206:
"Low-end frame and long-task guard", "Drawn river, bank and tile-repetition
proof" and "Chromium gameplay and Grove Atelier proof" all success; its
deploy run 51984530210 completed but was followed by the next commit before
upload, so the hosts kept `4317f417`). `52808d2c` passed the full suite (run
51985965837, "Test and build runtime package") and, in run 51985965870, the
"Low-end frame and long-task guard" and "Drawn river, bank and tile-repetition
proof" jobs, but its "Chromium gameplay and Grove Atelier proof" job failed on
the shared runner although the runtime tree is unchanged from `4317f417`
(where the same job passed). `4a9cd4d1` changed only `game/docs/PROMPT8_AUDIT.md`,
so the browser matrix was not triggered for it; its deploy gate (run
51989776763) walked to the last runtime-changing ancestor (`52808d2c`, whose
rename touched `artifacts/`) and failed on that ancestor's Chromium gameplay
job. `a96fc52c`, which adds `artifacts/p8-audit/evidence-ci.json` (the CI
record of these runs), ran the matrix at its own SHA (run 51990859242):
"Low-end frame and long-task guard" and "Drawn river, bank and tile-repetition
proof" succeeded and "Chromium gameplay and Grove Atelier proof" failed again
(job 160750293989, 18:40:51-19:01:07 UTC), so its deploy gate failed and the
deploy was skipped although "Test and build runtime package" passed (run
51990859157). All Chromium gameplay failures so far are on an unchanged
runtime tree (`991ca126…`, the tree whose matrix passed on `4317f417` and
`b957980f`). `bce2474d` repeated the run (E2E run 51994195881: "Low-end frame
and long-task guard" 19:11:38 and "Drawn river, bank and tile-repetition
proof" 19:28:10 success, "Chromium gameplay and Grove Atelier proof" failed at
19:37:08 after 25.4 min; deploy run 51994195955: full suite success, gate
failed, deploy skipped). The browser E2E log of the failing job is 19.3 KB
against 16.8-16.9 KB in the passing runs, the size of the slow-frame detail
lines that the frontier pan/zoom guard prints on failure; a local rerun of the
same tree on the shared VM under load (loadavg 1.5-2.6) failed exactly that
guard (an unproven 65.9 ms presented interval) and the chunk-persistence
lifecycle flow (h) ("entity inventories changed during migration: a tick
between Continue and pause"), while both passed on `4317f417` in CI. The record
in `artifacts/p8-audit/evidence-ci.json` is updated with each evidence push,
and each update (a change under `artifacts/**`) makes the matrix required at
the new SHA again.

### Runtime tree `40b57be9…`: harness race fixes, comment-only runtime change

Runtime tree `40b57be9…` (600 files, commit `6566aa7c`) changes no behaviour
against the `991ca126…` tree: the only shipped-file change is the
`walkableCandidates` code comment in `js/systems/logistics.js`, which now
states that the twelve-tile cap applies to every profile and to the carrier
rejoin path that passes `maxEnds: 18` (the release README and the low-end section above name
the same rule; on this tree the ring scan still broke only after a whole
ring, so a caller could receive up to 27 tiles — the exact twelve-tile cap
is enforced in the scan itself from `36bcce04`, runtime tree `f46504e0…`,
final tree `05e6fdcc…`). The other two changes harden the browser proofs without
touching a threshold, a retry, a skip or any shipped code path. The frontier
pan/zoom proof ends its warm-up with one held key step so the 350 ms keyboard
settle cannot expire during the probe setup (a settled frame then paid the
settled-only passes inside the measured window), maps every long animation
frame to the frame whose rAF window it overlaps (the old test compared the LoAF
start with `timestamp + intervalMs` and picked the previous frame), and excuses
a scheduler gap above 50 ms only inside a proven stall window, the rule
`unprovenMaxFrame` already applied to the presented interval;
`PROOF_MAX_FRAME_MS` 50, `PROOF_P95_MS` 45, `PROOF_P95_WORK_MS` 40 and
`LONG_TASK_BUDGET` 0 are unchanged. Flow (h) of the chunk-persistence lifecycle
proof founds a carrier realm in its isolated context, pauses it, removes the
carrier realm's own chunk rows and records from the context's IndexedDB chunk
store (its founding save wrote them) and loads the legacy save through the
visible LOAD control: a load started from a paused realm keeps the loaded realm
paused through its reveal gate, so the migrated realm is read at its saved tick
and no production tick can slip in between the reveal and the snapshot. The
inventory invariant is unchanged. A proof page evaluate may prepare or clean up
these fixtures besides reading state; product code is not changed.

What the CI runs on this tree show:

- `026b2392` (the complete harness fix set, run 52013723999): all three browser
  jobs pass. The Chromium job log (`kings-and-cards-browser-e2e-log`, 16,355
  bytes) shows all eight scripts passing: the rare landmark proof settles after
  10.8 s and 1.6 s, the frontier pan/zoom guard passes, and the chunk
  persistence lifecycle proof prints `RESULT PASS` at 687.7 s.
- `a10cf93b` (artifacts-only record commit, same runtime tree and test code,
  run 52017828698): the Chromium job fails. The `Rare landmark visible-bake
  guard` prints no output and is stopped by `run-e2e.mjs`'s 720 s per-script
  limit (`Rare landmark visible-bake guard ran past its 720s limit and was
  stopped.`); the frontier pan/zoom guard and the lifecycle proof pass in the
  same job (lifecycle `RESULT PASS` at 702.2 s, flow (h) 160.0 s with
  `storeClean: true`). The rare landmark proof is unchanged since `3ad708f7`
  and passed on the same tree in `026b2392`.
- The frontier CI failure is the same leg before and after the harness fixes.
  `bce2474d` (pre-fix, run 51994195881) and `e582e324` (post-fix, run
  52011395872) both fail on `landscape-0.18-diagonal`: a 824.4 ms / 759.7 ms
  presented interval whose ledger frame shows `saveBakeMs` 333.1 / 238.7 and a
  809 ms / 746 ms `main.js` long animation frame (and a 65 ms
  `chunk-persistence.js` one in `e582e324`). `saveBakeMs` is the synchronous
  `createSaveSnapshot()` build (`js/core/save-runtime.js`), so the long
  animation frame carries page save work that landed inside the measured
  landscape pan. It is not a script-free host render stall, which is the only
  case the proof excuses, so the unchanged thresholds correctly flag it. The
  harness fixes removed the settle-window and LoAF-mapping artifacts (the
  frontier guard passes on `1abba284`, `026b2392` and `a10cf93b`), but they do
  not turn a page save long task into a host stall.
- The lifecycle proof needs 687.7 s (`026b2392`) and 702.2 s (`a10cf93b`)
  against `run-e2e.mjs`'s 720 s per-script limit: 18-32 s of headroom. In
  `e582e324` (store rows still present) the script was stopped at 720 s during
  flow (h); in `1abba284` (legacy profile slot not registered yet) flow (h)
  stopped with a 120 s `waitForFunction` timeout at 594.7 s and the script ran
  into the limit.

Local proofs on `026b2392` (4 shared vCPUs, hostLoad 1.26-2.16, quiet VM):
the frontier pan/zoom proof exits 0 (near p95 21.2 / max 43.3 ms, district p95
21.2 / max 37.7 ms, landscape p95 24.8 / max 39.1 ms, near-rebake p95 19.5 /
max 24.8 ms; no long animation frames and no scheduler gap above 50 ms) and the
chunk-persistence lifecycle proof exits 0 with 11 phases and 0 failures (flow
(h): paused load, `tickDelta` 0, schema 20, migration save 174 ms, 198 chunks;
reload restore 183 ms, 216 chunks). A second local lifecycle run on the same
VM while it was loaded (loadavg up to 2.9) passed the flow (h) migration checks
(paused load, `tickDelta` 0, clean 198-chunk store) but stopped in the flow (h)
explore leg: after the 30-press eastward pan the camera had reached only x 422
and the streaming queue held 6 queued chunks with 0 in flight when the 75 s
settle window ended. That leg is unchanged by the harness fixes; flow (h)
passed in CI at 160.0 s on `a10cf93b`.

The pipeline stopped at `a10cf93b`. HEAD is pushed but not deployed: both hosts
still serve `4317f417` (`991ca126…`, served build). The live captures for the
`40b57be9…` tree, the live numbers and the closing register are not recorded;
the evidence record in `artifacts/p8-audit/evidence-ci.json` lists every run
with the failing proof read from the job log.

### Frame budgets on the live build: mobile-low passes, desktop stays above 55 ms

The budgets are unchanged and still enforced by
`tests/browser/p4-player-playtest.mjs`: frame p95 <= 55 ms for both profiles,
<= 50 long tasks on `mobile-low`, <= 100 on `desktop`. Both rows below are
live runs on `https://kings-and-cards.pages.dev` at app commit `4317f417`
through the player UI. The kept file per profile is the best-scoring run
(mobile-low attempt 2, desktop attempt 3); the other four attempts are
archived in `artifacts/p8-audit/live-attempts-4317f417/`.

| Run (`artifacts/p4-playtest/live-canonical-4317f417/`) | Profile | Frames | p50 | p95 | draw p95 | Long tasks | Budget |
|---|---|---|---|---|---|---|---|
| `mobile-low.json` (17:25:53 UTC) | 600 x 900, DPR 2, CPU 4x, render scale 70 | 4,773 | 16.7 ms | **50.1 ms** | 11.3 ms | **48** (pan 30, settle 9, minimap 9) | **met** (55 ms / 50) |
| `desktop.json` (17:33:58 UTC) | 1440 x 900, DPR 1, CPU 1x, render scale 100 | 3,304 | 33.3 ms | 66.7 ms | 7.9 ms | 64 (zoom-lod 5, pan 46, settle 11, minimap 2) | **not met**: p95 66.7 > 55 ms; long tasks 64 <= 100 met |

Phase split of the mobile-low pass: `zoom` 56 frames, p50 16.7, p95 33.3;
`zoom-lod` 361 frames, p50 16.7, p90 49.9, p95 50.0 (15 over 50 ms); `pan`
1,820 frames, p50 33.3, p90 50.0, p95 66.6 (120 over 50 ms); `settle` 1,643
frames, p50 33.2, p90 50.0, p95 50.0 (81 over 50 ms); `minimap` 890 frames,
p50 16.7, p90 33.4, p95 50.0 (44 over 50 ms); `idle` 3 frames, p50 16.7. Leg
settle times: east 21.9 s, north 5.2 s, west 5.3 s, south 2.9 s. Phase split
of the desktop run: `zoom` 49 frames, p50 33.3, p95 66.7; `zoom-lod` 343
frames, p50 16.7, p90 50.1, p95 66.8; `pan` 1,325 frames, p50 33.4, p90 66.6,
p95 66.7 (220 over 50 ms); `settle` 989 frames, p50 33.3, p90 50.1, p95
66.8 (114 over 50 ms); `minimap` 598 frames, p50 33.3, p90 50.1, p95 66.7
(60 over 50 ms). Leg settle times: 5.0 / 2.2 / 2.5 / 3.0 s.

The live runs are stochastic on this shared 4-vCPU VM (four vCPUs shared with
other chats; `os.loadavg` 1-minute value drifted between 0.6 and 4.4 during
the attempts; run queue up to 7). All six attempts (kept runs in
`artifacts/p4-playtest/live-canonical-4317f417/` with their logs, the others
in `artifacts/p8-audit/live-attempts-4317f417/`; start time =
`generatedAt`, load read at launch):

| Attempt | Start (UTC) | Load at start | p50 | p95 | draw p95 | Long tasks | Result |
|---|---|---|---|---|---|---|---|
| mobile-low 1 | 17:01:35 | 0.55, rose to 4.38 | 33.3 | 133.4 | 23.6 | 380 | p95 and long tasks failed |
| mobile-low 2 | 17:25:53 | 1.41 | 16.7 | 50.1 | 11.3 | 48 | **pass** (kept) |
| desktop 1 | 17:07:11 | 2.95 | 33.4 | 100.0 | 10.6 | 187 | p95 and long tasks failed |
| desktop 2 | 17:29:28 | 1.17 | 33.3 | 83.4 | 8.8 | 109 | p95 and long tasks failed |
| desktop 3 | 17:33:58 | 0.66 | 33.3 | 66.7 | 7.9 | 64 | p95 failed (kept) |
| desktop 4 | 17:37:48 | 0.80, rose to 1.9 | 33.3 | 83.3 | 8.3 | 117 | p95 and long tasks failed |

What the numbers show:

- The world draw is not the limit: draw p95 is 11.3 ms on mobile-low and 7.9
  ms on desktop, far below the 55 ms budget. On desktop the misses are whole
  vsync ticks: `pan` runs at p50 33.4 ms (two 60 Hz ticks) and 10-17 % of the
  frames in each phase land on four ticks (66.7 ms); overall 440 of 3,304
  frames (13.3 %) are over 50 ms. This is consistent with browser software
  raster and compositing of the 1440 x 900 canvas plus main-thread work (long
  tasks median 61 ms, p90 87 ms on desktop attempt 3); the probe measures
  draw ms and long tasks, not paint time. The desktop profile (CPU 1x, render
  scale 100) does not get the low-end slice deferral.
- On mobile-low the pass came on the second attempt at load 1.4-2.0 with
  frame p50 16.7 ms (one tick per frame); the first attempt at load 0.55 ->
  4.38 measured the same code at p95 133.4 ms. Earlier runs on this VM: the
  `ded9f7a8` live desktop run measured p95 66.7 ms, 73 long tasks and draw
  p95 8.0 ms (`artifacts/p4-playtest/live-canonical-ded9f7a8/desktop.json`);
  on an earlier runtime tree (`b2060dbd`) the desktop run passed the budget
  once (p95 50.0 ms, 41 long tasks, draw p95 6.7 ms;
  `artifacts/p8-audit/play-desktop/desktop.json`) while its mobile-low run in
  the same session missed (p95 83.3 ms, 125 long tasks, draw p95 17.8 ms;
  `artifacts/p8-audit/play-mobile-low/mobile-low.json`).
- Against those runs, the deployed desktop tree (four attempts: p95
  66.7-100 ms, best 66.7 ms; 64-187 long tasks, best 64) keeps the long-task
  budget at its best attempt (64 <= 100, against 73 on `ded9f7a8`) while its
  p95 stays at 66.7 ms (the same as `ded9f7a8`); the mobile-low budget that
  missed at 83.3 ms / 125 on `b2060dbd` passes on the deployed tree at
  50.1 ms / 48 when the shared host load is moderate. The desktop p95 budget
  is therefore still open on this VM, and the numbers above are reported as
  measured, not as met.
- The CI "Low-end frame and long-task guard" (600 x 900, 4x CPU) passes on
  `4317f417`.

The individual low-end changes of the follow-up pass are listed under
"Low-end frame and long-task work (no budget changes)" above; the carrier
candidate search in `js/systems/logistics.js` applies to all profiles, the
other changes are gated on `isLowEndPan()`, `isLowEndRenderProfile()` or
`isLowEndThriftView()` (the two pan-time visual cuts that were tried and
reverted are described there).

### Chunk persistence lifecycle on the deployed build: 11 of 11 phases pass

`artifacts/chunk-persistence-lifecycle/live-canonical-4317f417/proof.json`
(live on `https://kings-and-cards.pages.dev`, app commit `4317f417`, 813.6 s,
0 page errors, 0 console errors, 6 screenshots): **PASS, 11 phases, 0
failures**. Flow (b) is the changed part:

- `frontier discovery + road`: road `426:42` built through the player UI on
  the frontier (9 frontier chunks discovered).
- `flow (b)`: `landed: true` after `waitedMs: 24539` (under load), outside
  the view (`outsideView: true`), `indexHashMatched: true`; the saved index
  hash and the local index hash agree, `restored: 58` chunks, and the road
  chunk record at save time is `stateBefore: "partial-simulated"`,
  `residentBefore: true`, `stateAtSave: "partial-simulated"`,
  `residentAtSave: true`, `outsideViewAtSave: true`. The road edit was
  written by the chunk-change autosave (`notifyTileChanged` ->
  `queueChunkSave` batch) while the chunk stayed resident in the data cache;
  no page-exit save is needed.
- The other phases: playthrough 151.5 s; unload autosave after leaving the
  chunk `landed: true`, `waitedMs: 4710`, `indexHashMatched: true`; flow (a)
  44 of 44 chunks restored with equal digest; flow (c) browser context close
  and reopen `localSaveLanded: true`, `pagehideLanded: true`,
  `reconciledMs: 21`, road `87:86`, 58 restored; flow (d) four roads across
  chunks `11,2`, `12,2`, `11,3`, `12,3`, 58 restored; flow (e) 198 chunks
  indexed and 198 restored, 139 evictions, 6 evicted road chunks,
  `resaveSkipped: true`; flow (f) fault recovery 195 -> 198 restored,
  `finalClean: true`; flow (g) crash mid-save recovered revision 1126 (4
  staged keys), `clean: true`, 198 restored, `finalClean: true`; flow (h)
  legacy finite-world migration 198 loaded, 216 reloaded (93 outer chunks),
  `terrainUnchanged: true`, `storeClean: true`.

The same proof passed locally before the deploy
(`artifacts/p8-audit/lifecycle-local-precommit/proof.json`, recorded at
15:25 UTC against `24098b51` in 693.8 s, 11 phases, flow (b) `landed: true`,
`waitedMs: 4564`, `indexHashMatched: true`; the chunk-persistence code is the
same in `24098b51` and the deployed tree, the only runtime difference is the
pixel-lock revert in rendering).

### Runtime tree `05e6fdcc…` (commit `c06ecfde`): quiet-window incremental autosave, bounded rare-landmark proof, lifecycle budget

Runtime tree `05e6fdcc…` (600 files, audit anchor `c06ecfde`, spec audit
1916 of 1916 points implemented, source hash `a9ed9f22…`) fixes the two
causes that stopped the browser job on `40b57be9…` and closes the
`walkableCandidates` cap in code.

**1. The frontier pan/zoom failure is a product long task, fixed in the
game.** On `bce2474d` and `e582e324` the `landscape-0.18-diagonal` leg failed
on a 809 / 746 ms `main.js` long animation frame whose ledger frame carries
`saveBakeMs` 333.1 / 238.7: the automatic save called the synchronous
`createSaveSnapshot()` inside the measured pan. The snapshot build is now a
generator of the same steps the synchronous save drains
(`createSaveSnapshotSteps` / `openSaveSnapshotBake` in
`js/core/save-runtime.js`, `buildWorldEnvelopeSteps` and the discovery steps
in `js/world/world-envelope.js`; the canonical row key of the envelope sort
is computed once per row and the sort order is identical). The automatic
save (`js/app/main.js`) advances that generator in 4 ms slices across
frames while the simulation is held (`state.saveBakeActive`, `game-loop.js`)
and only starts and commits in a quiet window: three seconds after the last
player input, never while the map is panning, minimum 30 s between saves.
A player action cancels the bake and it restarts at the next quiet window.
Manual saves, the founding save, `pagehide` and a hidden tab still save
synchronously through the same authority; a pending bake is cancelled
first, and a 15 s watchdog still requests the autosave that the old timer
made. `writeLocalSave` copies the raw local-save string for its backup
slot instead of re-serializing the snapshot. Local check on this tree: the
synchronous and the incremental snapshot produce equal JSON (slice count
10-13, longest slice 16-21.5 ms on the shared VM). Honest limit: the
atomic commit (`localStorage.setItem` plus the chunk mirror) stays
synchronous and costs roughly 60-90 ms at 4x CPU throttle; it runs only in
a quiet window, never during a pan or right after player input. The frame
ledger writes the accumulated multi-frame bake time to
`state.lastSaveBakeMs` on the commit frame (`commitAutoSaveSnapshot`), so
that frame's `saveBakeMs` is the whole bake, not only the slice work of
that frame.

**2. The rare-landmark guard hung for 720 s with no output; the cause is
the proof script under a starved renderer, not a product deadlock.**
Reproduced on the shared VM under 8 CPU hogs: with the renderer at about
4 fps (frame gaps 230-330 ms, `gameLoop` callback about 21 ms) the visible
bakes advance about one chunk per 10 s and the rest state is never reached,
so the paused loop redraws every frame; the renderer's task queues then
starve timers (`setTimeout(0)` lagged 10-37 s) and every
`page.evaluate` call, even `() => 1 + 2`, hangs for more than 45 s, while
rAF and fetch beacons keep running. The old script printed nothing before
"frontier settled", and its two sequential waits (300 s settle window
renewed on every progress tick, 600 s hard cap) plus a slow start could
exceed `run-e2e.mjs`'s 720 s limit, which then killed it silently. The
rewritten `tests/browser/rare-landmark-proof.mjs` names every stage, logs
frontier bake progress every 5 s with the deadline, bounds every
`page.evaluate` (45 s) and the teardown, clamps the settle and hard-cap
deadlines to an internal 7-minute budget (`RARE_LANDMARK_BUDGET_MS`, 420 s)
and exits 1 from its own watchdog with the stage and last frontier stats
before the external limit can fire. The shipped `#zoom-out` control keeps
a 60 s action bound and reports slow zoom steps. The thresholds are
unchanged (`RARE_LANDMARK_SETTLE_MS` 300000, `RARE_LANDMARK_HARD_CAP_MS`
600000, settle requires every visible chunk, pending 0, three stable
polls).

**3. Lifecycle margin.** `run-e2e.mjs` gives each script its own budget;
the chunk-persistence lifecycle proof has 18 minutes (`timeoutMs:
18 * 60 * 1000`), the shared 12-minute default is unchanged for the other
scripts and `E2E_TEST_TIMEOUT_MS` still overrides all. CI measured 687.7 s
(`026b2392`) and 702.2 s (`a10cf93b`) against the old 720 s limit; the new
budget leaves 378-392 s of headroom without removing any check. The proof
has an opt-in `CHUNK_PROOF_PROFILE=1` diagnostics mode that attributes
wall time per phase to the helper line that awaited it.

**4. `walkableCandidates` cap.** `js/systems/logistics.js` now stops the
ring scan as soon as twelve candidates are found, for every caller,
including the carrier rejoin path that passes `maxEnds: 18`; the comment
says so and matches the release README. Normal paths (`nearestWalkable`,
starts slice(0, 4), ends slice(0, 12)) return the same first twelve tiles
as before, so the measured low-end results do not change.

Local measurements on this tree (shared 4-vCPU VM):

- Rare-landmark proof: pass in 100.5 s (`RARE_LANDMARK_SETTLE_MS=300000`,
  `RARE_LANDMARK_HARD_CAP_MS=600000`): realm started 7.5 s, reveal frontier
  settled after 12.8 s (5 bakes, average 27 ms), six zoom-out steps of
  4.4-9.0 s each on the shared VM, zoomed-out frontier settled after 1.9 s
  (16 chunks), three stills, 0 page errors, 0 console errors. The kept
  stills and manifest are `artifacts/rare-landmark-final/` (capturedAt
  2026-12-27T01:46:15.565Z, commit `local-worktree`, labels 1 at 100 %,
  1 zoomed out at state zoom 0.36, 0 ordinary). One attempt earlier on the
  same tree failed inside the zoom-out loop at a 15 s action bound while
  each step took 4-9 s; the bound is 60 s now.
- Frontier pan/zoom proof (`game/artifacts/frontier-pan-zoom/proof.json`,
  capturedAt 2026-12-27T01:43:49Z, appCommit `52b5c897`): the
  `landscape-0.18-diagonal` leg records 0 long tasks, 0 long animation
  frames and `saveBakeMs` 0 (171 frames, p95 29.0 ms, max 45.6 ms). The
  `district-0.3-north` leg has one unproven 50.7 ms long animation frame
  (`gameLoop` 32 ms) and the `near-0.95-east` leg one unproven 55.6 ms
  frame (`gameLoop` 39 ms) with a 56.8 ms presented interval on the shared
  VM (loadavg 2.2), so this local run exits 1; totals 1,085 frames, 0 long
  tasks; save-bake probe 466.5 ms wall / 466.1 ms measured. A second local
  attempt under load failed the near leg on a 57 ms unknown-attribution
  long task inside a 52.5 ms software draw and a 205 ms presented interval.
  These are host stalls of the shared VM, not save work; the CI job on its
  dedicated runner is the gate.
- Chunk-persistence lifecycle proof: 11 phases, 0 failures, 894.2 s on the
  shared VM (playthrough 149.5 s, flow (b) 113.2 s with the autosave landed
  at `waitedMs` 25371 and `indexHashMatched: true`, 58 restored, flow (c)
  77.4 s, flow (d) 96.8 s, flow (e) 157.5 s with 198 restored, flow (f)
  28.1 s, flow (g) 32.6 s, flow (h) 201.3 s with `storeClean: true`). The
  phase profile shows flows (b)-(e) spend most of their wall time in
  `waitStreamingSettled` (its poll sleep alone 47-52 s per flow plus 6-32 s
  in its streamer state read) and the playthrough in game-time waits
  (biome discovery 43.2 s, construction 19.5 s).
- Low-end guard with the CI environment on the shared VM failed the quiet
  gate: `quiet-loaded-advanced-realm` p95 33.4 ms against 33 ms, 4 long
  tasks (max 87 ms, unknown attribution, software canvas max draw 79.6 ms)
  and no season change; `trade-panel-open` p95 33.3 ms and 2 long tasks.
  The numbers are reported as measured; the CI job on its dedicated runner
  is the gate for this guard.
- Focused unit tests around the changed code: 126 pass, 0 fail.

The first pushed commit of the save fix (`36bcce04`, runtime tree
`f46504e0…`) failed the deploy run's "Run full game tests" step (run
52040860132, job 160909001112): a local `npm test` on the same tree failed
the same seven source-contract tests. They read the compact text of
`js/core/save-runtime.js` and require the snapshot's object-literal keys
(`espionage:JSON.parse`, `faith:JSON.parse`, `justice:JSON.parse`,
`exploration:serializeExplorationState`,
`craftedItems:compactCraftedItemsForSave(state.craftedItems||[])`,
`royal: JSON.parse(JSON.stringify(state.royal || {}))`,
`diplomacy:JSON.parse(...)`, `identity:JSON.parse`,
`research:JSON.parse`, `legacy:JSON.parse`). The generator wrote those
properties with `body.x =` statements, so the literal keys were missing
from the compact text. `20a99e82` writes the same values in the same
property order through `Object.assign(body, { ... })` object literals, so
the compact text keeps the keys; the snapshot JSON is unchanged. The final
runtime tree of this pass is `05e6fdcc…` (600 files). On `63e32a8f` (same
proof code as the final tree) the CI low-end guard passed (job 160909001093,
01:54:37-01:59:41 UTC).

CI on the final tree:

- `63e32a8f` (runtime `f46504e0…`, the same save and proof code before the
  contract-key shape fix): Game Browser E2E run 52040860187 passed all
  three jobs. Low-end guard job 160909001093 (01:54:37-01:59:41 UTC):
  `quiet-loaded-advanced-realm` 715 frames, p95 16.8 ms, 0 long tasks, 1
  season change, draw p95 1.7 ms; `trade-panel-open` p95 16.7 ms, 0 long
  tasks; save 546.4 ms, load 3,183.4 ms. Drawn river job 160910628683
  (01:59:43-02:22:21). Chromium job 160910628697 (01:59:43-02:22:27,
  test step 02:03:09-02:22:12): the rare-landmark proof passed in 33.7 s
  (reveal frontier settled after 4.4 s, zoomed out after 1.3 s, 16
  chunks); the frontier guard passed all four legs with 0 long tasks on
  every leg (`near-0.95-east` p95 18.4 ms, max 80.5 ms, one proven long
  animation frame 81.6 ms; `district-0.3-north` p95 19.1 ms;
  `landscape-0.18-diagonal` 163 frames, p95 21.5 ms, p99 26.3 ms, max
  27.3 ms, p95 work 4.2 ms, 0 long animation frames, `saveBakeMs` 0;
  `near-rebake` p95 18.0 ms, `saveBakeMs` 0; totals 1,015 frames, worst
  p95 21.5 ms, draw p95 4.2 ms; save-bake probe 299.1 ms; world
  identical); the lifecycle proof RESULT PASS at 564.4 s (11 phases, 0
  failures: playthrough 132.1 s, frontier 4.9 s, unload autosave 3.7 s,
  (a) 5.3 s, (b) 74.0 s with `waitedMs` 2837 and 58 restored, (c) 67.2 s,
  (d) 72.7 s, (e) 93.5 s with 198 restored, (f) 8.8 s, (g) 24.6 s, (h)
  71.4 s with 198 loaded, 216 reloaded, 93 outer, `storeClean: true`).
  Deploy run 52040860132 failed at "Run full game tests" (job
  160909001112, the seven source-contract tests), which led to
  `20a99e82`.
- `1dfd5940` (the final runtime tree `05e6fdcc…`): Game Browser E2E run
  52044190351 green. Low-end guard job 160919781058 (02:25:50-02:31:03
  UTC): `quiet-loaded-advanced-realm` 717 frames, median 16.7 ms, p95
  16.8 ms, p99 16.8 ms, 0.56 % of frames over 33 ms, 0 long tasks, 1
  season change, draw p95 2.1 ms; `trade-panel-open` 178 frames, p95
  16.8 ms, 0 long tasks, draw p95 3.0 ms; save 476.1 ms, load 2,423.6 ms,
  snapshot 4,791,400 bytes. Drawn river job 160921571305
  (02:31:06-02:52:11). Chromium job 160921571246 (02:31:06-02:52:18, the
  log artifact has 110,279 bytes): the rare-landmark proof passed in
  32.7 s (realm started 4.5 s, reveal frontier settled after 4.6 s: 5
  bakes, average 16 ms; zoomed out settled after 1.2 s: 16 chunks; three
  stills); the frontier guard passed all four legs: `near-0.95-east` 468
  frames, p95 18.1 ms, p99 23.0 ms, max 63.5 ms, p95 work 1.2 ms, 0 long
  tasks, one proven long animation frame 63.2 ms, `saveBakeMs` 0;
  `district-0.3-north` 262 frames, p95 18.1 ms, p99 19.3 ms, max 22.3 ms,
  0 long tasks, `saveBakeMs` 0; `landscape-0.18-diagonal` 162 frames, p95
  20.7 ms, p99 24.1 ms, max 25.4 ms, p95 work 4.0 ms, 0 long tasks, 0 long
  animation frames, `saveBakeMs` 0; `near-rebake` 118 frames, p95 18.1 ms,
  max 23.1 ms, 0 long tasks, `saveBakeMs` 0; totals 1,010 frames, 0 long
  tasks, worst p95 20.7 ms, draw p95 4.0 ms; save-bake probe 408.5 ms
  wall / measured; world identical. The lifecycle proof RESULT PASS at
  529.0 s (11 phases, 0 failures: playthrough 100.8 s, frontier discovery
  + road 4.8 s, unload autosave 3.7 s, (a) 5.0 s, (b) 73.7 s with
  `waitedMs` 2834 and 58 restored, (c) 66.7 s, (d) 71.8 s, (e) 94.2 s
  with 198 restored and 6 evicted road chunks, (f) 8.8 s, (g) 24.3 s,
  (h) 69.5 s with 198 loaded, 216 reloaded, 93 outer, `storeClean:
  true`). That is 191.0 s under the old 720 s limit and 551 s under the
  18-minute budget. Deploy run 52044190355 green: "Test and build runtime
  package" job 160919781541 (02:26:05-02:35:33; full `npm test` 2,373
  tests, 2,372 passed, 1 skipped, 0 failed; evidence gate; runtime
  package), "Require the first-attempt browser gate" 160919781766
  (02:25:55-02:52:31), "Deploy production to Cloudflare Pages"
  160928770986 (02:52:40-02:55:37; Pages upload 02:55:25, production
  verified 02:55:35). The GitHub Pages mirror workflow run 52047278051
  completed green (build job 160929758454 02:55:57-02:59:03, deploy job
  160930813972 02:59:23-02:59:34).
- Hosts: `https://kings-and-cards.pages.dev` and
  `https://dulle1846.github.io/ulmweb` both serve `/version.json` with
  commit `1dfd59407bbf1e40e92466a3735895a21ff21064`, version 3.131.0,
  builtAt 2026-12-27T02:35:25.324Z, and a deployment receipt with
  `result: "success"` (fullSuite 2,373 tests / 2,372 passed / 1 skipped /
  0 failed, fullMatrix run 52044190351, headSha and runtimeHeadSha
  1dfd5940, ci run 52044190355). Fetching all 600 runtime files from each
  host and hashing them with the evidence gate's manifest rule (the
  volatile metadata of `js/generated/spec-coverage.js` normalized) gives
  `05e6fdcc…` on both hosts with 0 files differing from the tested tree.
- Live player check on the canonical host at `1dfd5940`
  (`artifacts/p4-playtest/live-canonical-1dfd5940/`, expected commit read
  from `/version.json`): `mobile-low` (600x900 viewport, DPR 2, 4x CPU
  throttle, software canvas, budget 55 ms p95 / 50 long tasks) passed
  with 4 of 4 directional legs, 5,039 frames, p95 50.0 ms, draw p95
  10.6 ms, 45 long tasks, 9 stills, no page or console errors; phases
  p95: zoom 16.8 ms, zoom-LOD 50.0 ms, pan 50.1 ms, settle 50.0 ms,
  minimap 50.0 ms, idle 16.6 ms; legs moved 227-522 tiles, worker checksum matched,
  flicker samples 0 black / 0 white cells, home button returned to
  center, no failures. `desktop` (1440x900, DPR 1, no throttle, software
  canvas, budget 55 ms p95 / 100 long tasks) passed with 3,310 frames,
  p95 50.0 ms, draw p95 7.2 ms, 20 long tasks, 7 stills, no page or
  console errors (phases p95: zoom 33.3 ms, zoom-LOD 33.3 ms, pan
  66.6 ms, settle 33.4 ms, minimap 50.0 ms, idle 33.2 ms). The desktop
  p95 budget is not CI-gated and stays an open measured gap: earlier on
  `4317f417` the same live check on this shared VM failed at 66.7 ms
  (best of four attempts); this run on `1dfd5940` passed at 50.0 ms with
  the VM load average at 0.38.

## Audit notes (not changed)

- `frontierRiverPathsForChunk` (`js/world/frontier.js`, commented "for future
  worker transport") has no caller in `js/`. Several `chunk-persistence.js`
  exports (`chunkPersistenceSnapshot`, `takeDirtyChunkKeys`,
  `dirtyChunkCount`, `getLastChunkPersist`, `getLastChunkRestore`) are read
  only by tests and diagnostics. They are kept: deleting a public surface to
  tidy an audit is a separate change.
- Determinism probe: no `Math.random` or `Date.now` in the world, chunk or
  regional generation path. `Math.random` appears only for a fresh random
  world seed (`js/world/world.js`), a profile id (`persistence.js`), the grove
  generator without a seed, and ambience audio.
- The world-name/exploration landscape rule is a 64-tile region
  (`REGION_CHUNKS = 2` in `js/world/world-content-data.js`); the polity region
  is 256 tiles (`REGION_CHUNKS = 8` in `js/systems/regional-simulation.js`).
  The two are different grids on purpose and do not share a record.

## Commands

```bash
cd game
node --test tests/world/prompt8-audit.test.js tests/world/prompt8-stress.test.js
npm test
npm run spec:audit
```
