# Campaign verification

The reference campaign is a headless, deterministic 25-year run of the real
simulation and the real player APIs. It is not a scripted fixture and it does
not hand-place buildings, events, illness or workers.

## Commands

```sh
cd game
npm run test:campaign              # one seed (20261108 by default)
npm run test:campaign:sweep        # documented three-seed savanna sweep
npm run test:campaign:sweep:taiga  # documented three-seed taiga sweep
```

The single-seed runner accepts:

| Variable | Default | Purpose |
| --- | --- | --- |
| `CAMPAIGN_SEED` | `20261108` | One realm seed. |
| `CAMPAIGN_SEEDS` | empty | Comma-separated seed sweep; overrides `CAMPAIGN_SEED`. |
| `CAMPAIGN_CLIMATE` | `temperate` | Climate passed to the real world generator. |
| `CAMPAIGN_YEARS` | `25` | Campaign length. |
| `CAMPAIGN_ERA` | `common-weal` | Starting era. |
| `CAMPAIGN_MIN_AGENDA_STAGES` | `1` | Minimum completed era-agenda stages. |

`test:campaign:sweep` is the documented reference gate:

```sh
CAMPAIGN_CLIMATE=savanna \
CAMPAIGN_SEEDS=20261106,20261143,20261152 \
node scripts/long-campaign.mjs
```

It exits zero only when **all** of the following hold:

1. Every seed's complete `requirements` object is true.
2. No seed ends in game over or leaves a stalled construction site.
3. No worker/building phase receives more than one fuel-backfill order.
4. Across the whole sweep, at least one real illness-to-fuel-backfill order
   appears in the ordinary simulation diagnostics.

A single seed can therefore be honest about a rare random illness: the sweep
does not demand a rare event on every seed, but it does demand that every seed
still passes every real campaign requirement. The gate is deliberately
climate-agnostic. The Taiga sweep uses the same fail-closed checks; it does not
substitute a different, weaker order requirement.

## Real campaign requirements

The campaign driver builds through the real construction, logistics, royal,
court, diplomacy and ambition APIs. At the end of year 25 it requires:

- all 13 ambitions complete, including every intermediate ambition;
- an era chosen, at least one era-agenda stage complete, and a real agenda
  modifier applied to the economy;
- at least 55 living residents;
- at least 2,000 gold and morale at least 80;
- food positive and no food shortage in each of the last four years;
- firewood positive in each of the last four years;
- at least one tower, 16 houses, four farms, three bakeries and three mills;
- no active construction site, at least 12 buildings built and at least 12
  events resolved;
- no game over and no stalled construction site.

These requirements are never relaxed for a sweep. `game/scripts/long-campaign.mjs`
uses `game/tests/campaign/sweep-results.mjs`; a focused test covers the fail-closed
aggregation (`game/tests/campaign/sweep-results.test.js`).

## Fuel-backfill evidence

The diagnostic observes, after every real simulation tick, workers with an
active `fuelBackfillUntil` lease at a lumber camp or sawmill. The harness never
calls the order function, sets a lease, or moves a sick worker. An order is
counted only when a qualifying lease first appears; a changed lease on the same
worker/building is an illness extension, not a new order. `maxOrdersPerPhase`
must stay at one.

The illness originates in the ordinary annual health audit. Sanitation,
crowding, food shortage and household/community spread determine outbreaks;
healthy settlements therefore see this chain only occasionally. It is real,
not impossible:

### 1.2.11 savanna reference sweep (2026-11-14, current)

| Seed | Requirements | Ticks | Firewood | Population | Gold | Fuel orders | Max per phase |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| `20261106` | all true | 10,040 | 46 | 63 | 4,282.95 | **12** | **1** |
| `20261143` | all true | 10,040 | 42 | 74 | 4,369.28 | **6** | **1** |
| `20261152` | all true | 10,040 | 48 | 63 | 4,333.91 | **11** | **1** |

Sweep result: `ok:true`, 3/3 seeds green, **29** real orders in 29 phases, no
game over, no stalled sites. Every order is produced by the ordinary annual
health audit and the ordinary workforce tick; no illness or lease is placed by
the harness. Tick cost across the sweep was 0.634–0.892 ms/tick.

### 1.2.10 taiga sweep (2026-11-14)

The Taiga failure was not a missing campaign requirement. Seed `20261108`
reached all 13 ambitions with every requirement true, but produced no fuel
order: its sick fuel worker fell ill during summer with 45 firewood in store,
while the store only fell below the 18-load reserve during winter and spring.
The two conditions never overlapped. The settlement was working, but the
one-shot replacement was gated on a coincidence rather than on the real
staffing gap.

`fuelStaffingGap()` in `game/js/simulation/villagers.js` now treats a completed
lumber camp or sawmill with a sick worker and fewer healthy workers than its
capacity as a fuel emergency, even while the current store is healthy. The
low-reserve path remains in place. The replacement still receives the same
one-shot lease, the same illness guard prevents a second order for the same
phase, and the sweep gate itself was not changed.

| Seed | Requirements | Ticks | Firewood | Population | Gold | Fuel orders | Max per phase |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| `20261108` | all true | 10,040 | 50 | 74 | 4,686.99 | **1** | **1** |
| `20261110` | all true | 10,040 | 46 | 70 | 4,392.17 | **7** | **1** |
| `20261111` | all true | 10,040 | 47 | 74 | 4,727.48 | 0 | 0 |

Sweep result: `ok:true`, 3/3 seeds green, **8** real orders in 8 phases, no
game over, no stalled sites, 0.908–1.088 ms/tick. The accepted seed
`20261108` order is logged at **year 25, tick 9720**: the sawmill's sick
sawyer is replaced by a real resident, the replacement becomes `sawyer`, the
lease lasts to tick 9820, and the store holds **47 firewood** at the moment of
the order. The harness observed the lease after the real simulation tick; it
did not call the order or move the worker.

## Performance and determinism

The campaign is fixed-step and independent of wall-clock pacing. It runs the
real world generator with a canvas stub only for the one-off terrain prerender;
no simulation system is stubbed. Use the browser E2E and the low-end
performance profile for presentation budgets.

See `game/tests/browser/README.md` for the browser
campaign and low-end performance commands.

Verified on 2026-11-14: `npm run test:campaign:sweep` exits 0 with the three
documented savanna seeds, and `npm run test:campaign:sweep:taiga` exits 0 with
seeds `20261108`, `20261110` and `20261111`. Both sweeps have every campaign
requirement true, no game over, no stalled sites and no worker phase with more
than one order.

### Low-end daily maintenance profile (2026-12-08)

The same 25-year temperate realm (`20261108`, 74 residents, 55 buildings) was
loaded through the production CONTINUE path at **600×900**, mobile emulation,
render scale 70, software canvas and **4× CPU throttling**. The harness ran the
real game loop and crossed the day-200 season boundary during a 12-second quiet
window. Baseline is the deployed build at commit `da66b8b`; after is the same
fixture with the resumable daily passes.

```sh
PERF_VIEWPORT=600x900 PERF_MOBILE=1 PERF_CPU_THROTTLE=4 \
PERF_ADVANCED_SAVE=1 PERF_ADVANCED_YEARS=25 PERF_SEED=20261108 \
PERF_CLIMATE=temperate PERF_FORESTS=52 PERF_YEARS=1 PERF_RENDER_SCALE=70 \
PERF_QUIET_MS=12000 PERF_DENSE_MS=6000 PERF_PANEL_MS=3000 \
PERF_WAR_MS=3000 PERF_WARMUP_MS=2000 PERF_REPORT_ONLY=1 \
PERF_DEEP_BREAKDOWN=1 PERF_SOFTWARE_CANVAS=1 \
node tests/browser/low-end-performance.mjs
```

| Local quiet low-end window (instrumented) | Baseline `da66b8b` | After daily slices | After trade-board fix |
| --- | ---: | ---: | ---: |
| Frame interval p95 | 16.8 ms | 16.8 ms | 16.8 ms (vsync floor) |
| Frames >33 ms | 2.601% | 0.985% | 1.549% |
| Frames >50 ms | 0.434% | 0% | 0% |
| Long tasks (>50 ms) | 3 | 1 | **0** |
| Longest long task | 134 ms | 50 ms | **none** |
| App-work p95 | 15.2 ms | 10.7 ms | 10.0 ms |
| Tick work p95 | 11.7 ms | 8.9 ms | 0.3 ms |
| Layout / style recalcs | 41 / 47 | 29 / 37 | 28 / 36 |
| Longest daily land step | 129 ms fauna + 46 ms fields | 28.5 ms fauna + 9.3 ms fields | 28.5 ms fauna + 9.3 ms fields |
| Longest realm step | 53 ms health in the same frame | 15.7 ms health, isolated frame | 15.7 ms health, isolated frame |

The uninstrumented baseline run (the harness without the deep sub-step wrappers)
saw the same spike as **6** long tasks with a **149 ms** maximum; the table uses
the instrumented pair so both columns carry identical measurement overhead.
The material win is the removed season-boundary stack. Fields and forest fauna
now resume at farm/herd boundaries under a 5 ms slice; the daily realm settles
across pre-health, health and post-health frames. No simulation system, order
or save field was removed.

The player-session proof exposed one more consumer that the quiet fixture did
not isolate: the regional-exchange board was rebuilt on every simulation tick
because its cache signature included `state.tick`. The full partner board took
about 42 ms of main-thread self time at 4×. The signature now omits the tick, so
the board changes only when a price, partner stock or treasury changes. Stock
counts patch in place. Quotes and availability do not: the realm-wide quote
terms are primed by the full board, partner factors are cached for that same
board, and one partner's buttons are rolled forward per animation frame. A
one-partner frame stays under the long-task threshold. The gate now audits
stored counts, quotes and button labels against that primed book as well as
measuring frames.

The deterministic guard in `game/tests/simulation/daily-land-slice.test.js` forces
exhausted budgets and proves that one frame cannot run ahead by more than one
farm or one herd and that a save between realm slices resumes at the correct
seam. The browser low-end harness keeps the frame, long-task and DOM budgets.
The `Low-end frame and long-task guard` job runs the quiet phase and an open
regional-exchange phase on every game push at the same 600×900, 4×,
software-canvas profile and fails on the published frame, long-task, layout and
style-recalc budgets. Both gated phases report **16.7 ms p95 and 0 long tasks**;
the open exchange audit reads four partners with no count, quote, availability or label mismatch.

The separate **player run** is a live play session, not the quiet harness. It
runs the same **600×900 CSS pixels at DPR 2**, 4× CPU and software canvas. The
measured window now starts before the player-built site delivers and closes
after the Northmere battle resolves. It includes the full trade-panel open, the
four-partner quote/label audit, the construction completion and the battle.
Screenshots and deep reconciliation run after the window closes, so evidence
tooling is not counted as play.

| Run | Detail | Chart + notes | p95 | Long tasks | Longest |
| --- | --- | --- | ---: | ---: | ---: |
| Low 1 | Shipped low-end forest | Hidden, one note | 33.3 ms | 7 | 300 ms |
| Low 2 | Shipped low-end forest | Hidden, one note | 33.3 ms | 11 | 300 ms |
| Low 3 | Shipped low-end forest | Hidden, one note | 33.2 ms | 7 | 283 ms |
| Default 1 | Default forest detail | **Mounted** | 33.4 ms | 16 | 367 ms |
| Default 2 | Default forest detail | **Mounted** | 33.3 ms | 9 | 350 ms |
| Default 3 | Default forest detail | **Mounted** | 33.3 ms | 9 | 300 ms |

The published player-session budget is **p95 <= 55 ms and <= 50 long tasks**,
the same numbers in the committed guard and this document. All six runs are on
the measured app commit **db1f09e** and pass with 21.6 ms and 34 tasks of margin
at the slowest point. Each artifact records the commit, host, viewport, throttle,
detail setting, the phase marks in true order, frame stats, the attributed long
tasks, the 55/50 budget and a real `generatedAt`.

Every default run mounts the chart and notes after `trade-clicked` and before
`trade-partner-mounted`, through the shipped settings path. The measured
click-to-notes delay is **236, 222 and 104 ms**; chart-to-partner is **289, 239
and 347 ms**. The low-end click-to-partner delay is **527, 530 and 545 ms**.
Default minus low-end is **-2, -69 and -152 ms**, so the chart and notes add
no consistent positive time at the board level. The default setting absorbs
them inside the same budget; the low-end setting keeps the compact board and
one visible note.

| Player action | Before | After |
|---|---|---|
| Build a timber cottage | stage 0, 55 operational buildings | **stage 3 at tick 10,204**, 56 operational buildings |
| Click the still's Ironvale `BUY 5 · 19G` | 4,549.07 gold, 42 logs | **4,530.07 gold, 47 logs**, ledger charge 19 |
| Fight the Northmere forest battle | 0 battles, control 96 | **1 battle, 1 victory, control 100**, 1 wounded |
| Launch an expedition | no active party | **active party** |

The readable 600x900 evidence is
`artifacts/player-session-final/final-aed03-default-1/03-trade-600x900.png`
(the Ironvale Caravans header, eight price rows and enabled BUY controls above
the footer),
`artifacts/player-session-final/final-aed03-default-1/03b-trade-history-600x900.png`
(all three price-history rows: WOOD, STONE and FOOD),
`artifacts/player-session-final/final-aed03-default-1/03c-trade-note-1-600x900.png`
and
`artifacts/player-session-final/final-aed03-default-1/03c-trade-note-3-600x900.png`
(all three quote notes),
`artifacts/player-session-final/final-aed03-default-1/02b-city-completed-600x900.png`
(the completed red-roof house, map visible) and
`artifacts/player-session-final/final-aed03-default-1/purchase.json` (the exact
button label, box, gold, stock and ledger before/after the click).

The phone trade tab uses a 340 px scroll region. The empty selected-card block
is hidden only while Trade is open, and the pinned footer starts at y=797 in
the 900 px viewport. The committed still shows the partner header, all eight
rows and the gold BUY buttons with no footer overlap. The partner column is
taller than 340 px and scrolls inside the tab; the header and the first rows
remain reachable. The committed
`artifacts/player-session-final/final-aed03-default-1/purchase.json` records the Ironvale
`BUY 5 · 19G` control at x=448, y=512, 62x25 px. The realm is paused before the
still, so no market tick moves gold during the click. Playwright clicks the
control at the pointer after the still. Gold falls from 4,549.07 to 4,530.07
(exactly 19), held logs rise from 42 to 47 (exactly 5), and the market ledger
records the same 19 gold charge. The quote, the treasury delta, the stock delta
and the ledger reconcile. No store mutation or evaluated click is used.

The runtime-changing commit is **bd73957** (the phone trade-tab geometry).
The measured tree **db1f09e** and the evidence commit **c4b9411** both carry
that same app runtime; they differ only in docs, evidence and harness files.
This metadata commit carries the same runtime tree as well. The deployed commit
hash is reported by `/version.json` on both hosts; it carries this file and the
evidence directory.
The earlier deployed build at `046281ee` reported four long tasks up to 79 ms;
that evidence led to the stock split. The six final-commit runs and all
screenshots are kept in `artifacts/player-session-final/`, with a single
`artifacts/player-session-final/summary.json` index.

## Prompt 3 player proof (2026-12-11)

At the time of this run the release was version **3.119.4**; the current
release is named at the top of this file and by `/version.json`. The live release SHA is published
by `/version.json` as both `commit` and `releaseCommit`, and by the packaged
`/js/generated/spec-coverage.js` as `releaseCommit`. The committed audit JSON
instead names the evidence commit it was generated from. The six runs loaded
the canonical host at **00cd36b** (`00cd36b7e9e56a5e55430bb79f84e97583cc4821`),
before the release-metadata changes; gameplay and the measured source tree are
unchanged. The runs use
600x900 CSS pixels, DPR 2, a 4x CPU throttle and the shipped **low** detail
profile, the low-end path. The budget is 55 ms p95 and 50 long tasks. The
explore window is live play: it does not pause the realm.

| Run | Action p95 | Action LT | Action max | Explore p95 | Explore LT | Explore max | Idle p95 | Idle LT |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| final-p3-low-1 | 16.8 | 5 | 266.7 | 16.8 | 1 | 50.0 | 16.8 | 0 |
| final-p3-low-2 | 16.8 | 5 | 266.6 | 50.0 | 12 | 99.9 | 16.8 | 0 |
| final-p3-low-3 | 33.3 | 7 | 366.7 | 33.4 | 9 | 100.0 | 16.8 | 0 |
| final-p3-low-4 | 33.3 | 7 | 333.2 | 16.8 | 1 | 66.7 | 16.8 | 0 |
| final-p3-low-5 | 33.4 | 12 | 349.9 | 33.4 | 13 | 166.7 | 16.8 | 0 |
| final-p3-low-6 | 16.8 | 5 | 233.4 | 33.4 | 8 | 100.0 | 16.8 | 0 |

### Frontier pan/zoom guard (3.119.4)

The normal browser command now runs `tests/browser/frontier-pan-zoom-proof.mjs`.
It loads seed 351 at 600x900 CSS pixels, DPR 2, 4x CPU throttle and software
canvas with the shipped 50% render-scale, 60 FPS, reduced-forest weak-device
profile. It crosses at least eight chunk borders east, north and diagonally at
effective zooms 0.95, 0.3 and 0.18, changes tier in both directions, and scrolls
back to the start. It requires every visible frontier chunk to finish baking,
an identical terrain fingerprint after the return, boundary deltas below the
seam thresholds and an empty page/console error list.

The final local proof is `game/artifacts/frontier-pan-zoom/proof.json` with its
five stills and `game/artifacts/frontier-pan-zoom/history.json`, both paths
from the repository root. Three
consecutive runs of the normal `npm run test:e2e` at the weak profile passed;
across all twelve legs the worst p95 was 20.6 ms and the worst presented
interval 40.3 ms. No leg recorded a long task or a long animation frame. The
committed artifact is the third run: p95 presented-frame intervals 17.5 / 17.6 /
18.0 / 18.0 ms, maxima 23.8 / 18.3 / 32.3 / 22.8 ms, render work p95 1.2 / 1.8 /
1.3 / 2.7 ms in 1060 frames. It crossed 8 horizontal, 15 vertical and 15
diagonal chunk borders, kept the returned world identical, and recorded no page
or console error. The proof now counts long tasks and long animation frames
only inside the measured presented-frame window, so warm-up and the rest frame
cannot disagree with the frame metric.
The browser job uploads this proof as
`kings-and-cards-frontier-bake-proofs`. A visible-bake regression makes
`npm run test:e2e` fail; `npm run test:frontier-legacy` serves the old no-op
bake and must exit red with pending visible chunks.

The highest action and explore p95 is **50.0 ms**; the highest long-task count
is **13**. Every idle window has 0 long tasks. Each run recorded no page or
console errors. The run directories are under
`artifacts/player-session-final/`, with the index and commit roles in
`artifacts/player-session-final/summary.json`. A complete action receipt is in
`artifacts/player-session-final/final-p3-low-1/purchase.json`; the same
window stills are
`artifacts/player-session-final/final-p3-low-1/03-trade-600x900.png` and
`artifacts/player-session-final/final-p3-low-1/10-live-session-600x900.png`.

### Audit of the live tree

`npm run spec:audit` was regenerated from evidence commit **dc16198**:
**1,886 of 1,886** spec items implemented, **0 open**, across **53** sections.
The committed files name `evidenceCommit: dc16198...` with source state
`committed-tree` and source hash `bdddd4ea...`. The runtime build adds
`releaseCommit` to the packaged module and keeps the same evidence commit,
source state and source hash. The focused spec-audit test passes **3/3**.

`npm run verify:evidence` passes against the same head with **6** runs, the
55 ms / 50 task budget and all citations resolving. The gate also checks that
`summary.evidenceCommit`, `summary.auditRecordCommit` and its totals match the
generated spec audit. `npm test` passes **2,120/2,120** tests with **0**
failures; the syntax check covers 285 source files and 293 referenced UI ids.
The committed JSON and module name evidence commit `dc16198`; the packaged
module also names the live release commit. The generated audit files are
committed with the release record. They do not change the runtime or the six
measured runs.

### Rare landmarks

The seeded rare-region proof is kept in
`artifacts/rare-landmark-final/rare-landmark-100.png`,
`artifacts/rare-landmark-final/rare-landmark-zoomed-out.png` and
`artifacts/rare-landmark-final/ordinary-region-100.png`. Seed **351** places a
**Great wonder** at x=203.98, y=92.26 with radius 62.72. The renderer reports
one label at 100% and one label at zoom **0.18**; the ordinary region reports
none. The manifest is `artifacts/rare-landmark-final/manifest.json`. Both runs
recorded no page or console errors. The old unlabelled `p3-rare-*` stills were
removed; the named proof above replaces them.

### Geography and determinism

The re-check is `artifacts/p3-geography/geography-proof.json`. The three 1024-tile
boundary transects have zero biome flips and zero water flips. Their boundary
maxima are:

| Transect | Height | Moisture | Temperature |
|---|---:|---:|---:|
| Horizontal | 0.002988 | 0.011545 | 0.001071 |
| Vertical | 0.005302 | 0.015076 | 0.001878 |
| Diagonal | 0.015001 | 0.024424 | 0.005612 |

All maxima stay below their documented interior thresholds. Forward and reverse
sampling are equal. The RNG stream is unchanged by sampling. The byte checksums
are `b74193fa...` for the world samples, `745b3c92...` for the RNG stream, and
`9fbe8857...` for the save/reload frontier fingerprint; the save and reload
hashes are equal. Rare cells are 785 of 4,225 (rate 0.1858, area share 0.0352).
The nearest rare region is a Crystal cavern at 298.72 tiles. The three seed
tests keep distinct land and mountain shares; the pairwise biome distance stays
above 0.80.

### Fixes in this proof

- A frontier chunk bake now continues on every cache hit. Before this fix a
  staged bake received one slice at creation, then the cache returned the same
  half-painted chunk forever. The player proof panned to the frontier at 100%,
  waited, and found `frontierPendingBakes() === 0` with the forest fully
  painted.
- Rare landmarks now draw a named plaque in the world, at 100% and at the
  landscape zoom, from `js/world/chunk-store.js`.
- A paused phone player can pan and zoom without a full terrain-detail rebuild:
  the old raster is kept, gaps use a quarter-size underlay, static units are
  hidden while the map moves, and the paused loop is capped at 30 FPS.
- Frontier chunk baking is staged in 16-pixel slices, at most 4 chunks per frame,
  and only for visible chunks. Baked margin chunks still draw.
- The explore proof runs live, closes dialogs through their shipped buttons,
  and checks that no dialog is open before it finishes. Headless software
  compositing can replay a stale surface into a screenshot; the explore JSON and
  DOM check are the source of truth, and no explore still is committed. The
  rare-landmark proof owns the map stills.
- A card played outside the realm now says so instead of failing silently.

The deploy record is in `artifacts/player-session-final/summary.json`; both
`/version.json` endpoints must report the same hash before the release is done.
The evidence commit is the commit that carries this paragraph and the two
`terrain-sharpness-be066ddb` capture directories; the live release SHA is
published by `/version.json`. The runtime is `9cd840c3`; `2bf378b4` regenerates
the audit and `be066ddb` is the measured docs/index tree. The release record
does not change runtime behaviour, the six measured runs or the
rare/geography proofs.

### Frontier pan/zoom guard (3.119.5)

The weak pan profiler found a second allocating path. The cached-decoration
branch of the canvas terrain still rebuilt biome anchors, haze sprites, rare
frontier accents and a forest visibility profile on every moving frame, and it
built a new `Set` for every frontier ground draw. The branch now suspends those
settled-view passes, the passes themselves also return during a weak pan, and
the frontier set is reused. The forest wall is restored from one profile lookup
on the resting frame.

The proof now waits for visible frontier chunks and primes the moving path
before each measured leg. A diagnostic build collected setup garbage before
the pan; the final harness does not force it, so every pause is counted. The
standalone diagnostic run in `game/artifacts/frontier-pan-zoom/proof.json` (app commit
`21139e88`, captured
2026-12-12T06:59:34Z) recorded **1,020** frames with p95 presented intervals
**20.8 / 18.0 / 18.5 / 17.7 ms** and maxima **25.7 / 22.7 / 23.5 / 18.4 ms**.
No leg recorded a frame above 50 ms, a long task or a long animation frame.
The run crossed **9 horizontal, 15 vertical, 16 diagonal-X and 15 diagonal-Y**
chunk borders, kept the returned world identical and recorded no page or
console error. Those are standalone numbers. A normal `npm run test:e2e` run
on the same tree recorded `near` max **135.9 ms**, `district` max **58.8 ms**
and `rebake` max **53.0 ms**, all with draw under 12 ms. Those browser-level
stalls still miss the 50 ms line, so the three-run normal E2E acceptance is
**not met**, the full suite is not green, and this tree is **not deployed**.
The old-bake guard `npm run test:frontier-legacy` still exits red with a
pending visible chunk, as required.

### River single owner and drawn-water proof (3.119.6)

The 3.119.6 tree has one owner for river geometry. `paintWaterHydrology` no
longer stamps channel shapes. `drawRiverNetwork` in `renderer.js` owns every
reach and runs on the Terrain layer before roads and on the Water layer after
the wash. Each reach is one smoothed ribbon stroked three times: dark bank
`#182e21` at `waterWidth + max(6, tile * 0.12)`, rim `#35543a`, then water
`#5fb4bf` at `waterWidth`. Bridges and fords still draw above it.

The final runtime commit is **`057e0e70`**. Audit commit **`cee82042`** records
that runtime and is the live proof commit: both hosts served version `3.119.6`
and `cee820420486bc8cc0335d10e7c86c342ce0c779` from `/version.json` before and
after each capture. The evidence commit is **`cde6650f`**, which carries this section, the
summary index and both `terrain-sharpness-cee82042` capture directories. The six player
sessions in the index stay measured on app commit `b40704a`; this revision does
not claim new session frame numbers.

#### Far water stays open

Per-tile water decoration is gone. The terrain water branch no longer calls
`drawWaterGlint` or `drawShoreFoam`, and `drawCoastWater` no longer draws a surf
arc or a sine wave stroke on every shallow tile. Those marks repeated on the
hydrology and coast cell grids; on the DPR 2 bake they produced the pale V-glyph
lattice across the bay. The water wash, depth contour and dark bank ink remain.

`waterDetailVisibleAt(zoom, renderScale)` still divides the backing zoom by the
render scale and returns false below **1.6 CSS zoom**. The baked coast wildlife
and coast-water passes use `waterDetailVisibleForCell(cellPx)`, so their result
does not depend on when the phone cache settled its render scale.

Four independent guards fail when the rule is lost:

- `tests/presentation/water-detail-zoom.test.js` pins both the CSS threshold
  and the drawn-cell threshold at desktop, DPR 2 phone, close and bad input.
- `tests/presentation/water-detail-wiring.test.js` reads `terrain.js` and
  `coast-render.js`, rejects any `wavePath` stamp, and requires the coast and
  wildlife gates plus the shared helper calls.
- `scripts/build-runtime.mjs` checks the packaged terrain and coast modules for
  the same calls and requires exactly one `cssZoom` declaration.
- `tests/presentation/rest-sharpness-knowledge.test.js` and the packaged
  `revealArea(` grep keep the sharpening path free of world knowledge.

#### Live proof on the served commit

The proof ran `tests/browser/terrain-sharpness-proof.mjs` against both hosts
with `EXPECTED_COMMIT=cee820420486bc8cc0335d10e7c86c342ce0c779`. Navigation
uses real wheel zooms and mouse drags only. The run covers three seeds and a
long clean reach, excludes buildings and roads as occluders, and reads
`#canvas.toDataURL()` so DOM panels cannot count as water. Both hosts returned
`ok: true` with no page errors.

- Desktop at 1440x900, DPR 1: canvas and terrain backing **992x730** over CSS
  **991x730.4** on both hosts. Canonical sharpness was **5.04 / 4.44 / 4.47 /
  4.26**; mirror was **5.03 / 4.51 / 4.48 / 4.25**.
- Low-end phone at 600x900, DPR 2, 4x CPU: the settled paused still is
  **1200x1116** over CSS **599x558**, effective scale **2.00**. Canonical
  low-end sharpness **4.14 / 2.91 / 4.05 / 2.92** matches its sharp path
  exactly. Mirror low-end **4.19 / 2.91 / 4.06 / 2.94** matches its sharp path
  exactly. The phone keeps the full 2.00 still.
- The main river reach has **32** drawn samples in one chain, **22** adjacent
  pairs, centre water **1.0**, consecutive coverage **1.0**, left/right bank
  land **0.969/1.0** on canonical and **0.938/1.0** on mirror, bank runs **6/7**
  and **6/7**, median bank width **2 px**, water width **13 px**, longest
  sample gap **99.0 px** and cell image **70 px**.
- Seed 7 measured **15** samples, centre **1.0**, coverage **1.0**, banks
  **1.0/1.0**, runs **4/4**, with **6** building occluders excluded. Seed 99
  measured **22** samples, centre **1.0**, coverage **1.0**, banks
  **1.0/0.909**, runs **4/4**, with **7** building occluders excluded and two
  reported right-bank nulls at high-degree junctions.
- Phone water measured **37** samples, centre **1.0**, coverage **1.0**, banks
  **1.0/1.0**, runs **9/9**, median bank **2 px**, water width **13 px** and
  cell image **98 px**.
- The live coast has **18** land/sea edges. Canonical found **5** paired pads
  (**1** lattice pad) against **204** in the synthetic negative fixture, below
  the **14.28** repetition threshold; mirror found **9** (**2** lattice pads).
  The river detector found **2** lattice pads against its **9.8** threshold.
  Phone coast found **2** lattice pads and phone river **2** against **132**
  tiles. These are measured absences, not crops.

I viewed the full stills at both profiles on both hosts. Open coastal water is
clean: no pale wave, foam, glint or wildlife lattice. Each river reach is a
continuous blue ribbon with a dark bank on both sides. The desktop and phone
views contain several separate reaches; the points above follow one reach end
to end, so the result is not a single centre tile.

Canonical JSON and full player captures:
`artifacts/player-session-final/terrain-sharpness-cee82042/proof.json` and the
PNGs beside it. Mirror JSON and captures:
`artifacts/player-session-final/terrain-sharpness-mirror-cee82042/proof.json`
and the PNGs beside it. The captures are full 1440x900 and 600x900 player views,
not crops. Each proof names its host and commit.

#### Sharpening changes resolution only

`js/app/game-loop.js` no longer imports `revealArea`. The only survey it calls
is `revealFrontierAroundCamera`, under `!state.isPaused`, as a real unpaused
look at the map. `updateRestSharp` changes `state.renderScale`, the canvas
backing and the camera compensation; it does not touch fog or exploration.

The live proof records `exploredRevision`, `exploredTiles` and
`frontierExplored` five times: at the promoted rest still, after four view
actions, after the 100% switch, before the 70% promotion and after it. Every
snapshot was **2 / 3725 / 0** on both hosts. It also waits for the stable
promoted backing: **1200x1116** over **599x558**, render scale **2.00**, no
fallback and a visible terrain layer.

#### Gate and deploy record

The first-attempt Game Browser E2E run **`49256633920`** is green at
`cee82042`:

- Low-end frame and long-task guard passed. Quiet loaded advanced realm:
  **711** frames, median **16.7 ms**, p95 **16.8 ms**, **1.266%** over 33 ms,
  **0%** over 50 ms and **0** long tasks. The open trade-panel phase stayed at
  **55 ms** p95 with **2** long tasks. The published **55 ms / 50 task** budget
  is untouched.
- Drawn river, bank and tile-repetition proof passed.
- Chromium gameplay and Grove Atelier proof passed.

Push gate run **`49256632547`** is green. Canonical deploy run
**`49256633936`** and mirror deploy run **`49259846108`** are green on the same
hash. Both `/version.json` endpoints returned `3.119.6` and
`cee820420486bc8cc0335d10e7c86c342ce0c779` before the canonical proof, and
again before the mirror proof. No paused-view `revealArea` is used by the proof
or by promotion.

One earlier runtime head, `25720f45`, failed only the low-end quiet phase on a
runner that spent part of the window at 30 Hz: p95 33.4 ms, 18.15% over 33 ms
and 0 long tasks. The accepted run above kept the same budget and the same
settings path.

### Sparse coast ecology and paused-blur guard (3.119.7)

Version **3.119.7** keeps the one-owner river and the removed per-tile glint,
foam, surf and wave stamps. It restores the coast ecology that 3.119.6 removed
with them. Reefs, sandbanks and ice are sparse close-view marks, not a tile
stamp: `drawCoastWater` hashes each cell with `detailRoll < 0.22`, draws at most
one sparse ecology cluster (up to three overlapping reef lobes, two ice marks
and one sandbank ridge), and joins the three reef lobes into one coral patch.
Only the live ripple and the baked wildlife use `waterDetailVisibleAt` and
`waterDetailVisibleForCell`; the coast profile itself is not gated by the live
detail setting. The unused `drawWaterGlint`, `drawShoreFoam`,
`landWithinTiles`, `surfShore`, `waterVisible` and `wavePath` paths are deleted.

The live-proof runtime commit is
**`7ea84398b52371255ca3e0f9be433e43050975c0`**. It exports the coast detail
gates from `js/presentation/rendering/coast-render.js` and makes both the
painter and `tests/browser/terrain-sharpness-proof.mjs` use them:
`COAST_DETAIL_REEF_MIN=0.46`, `COAST_DETAIL_SANDBANK_MIN=0.48`,
`COAST_DETAIL_ICE_MIN=0.15` and `COAST_DETAIL_ROLL_MAX=0.22`. The proof target
selector now uses the painter's **0.15** ice gate instead of 0.25. The live
proof was captured on commit
**`2b54559507ea94374ced920ad74620256072e6bb`**, which carries the same runtime
tree and only stabilizes the CI browser proof and the generated audit metadata.
The generated audit records the runtime tree at source hash `edfa091d...`; the
final evidence commit adds this register, the stronger validator, its fixtures,
the index sync script and both live proof directories.

#### The guard fails when the leak returns

A deliberately re-added `revealArea()` call in `updateRestSharp` produced a
real red run:
`artifacts/player-session-final/reveal-guard/red-run.txt` records exit 1 with
`AssertionError: becoming sharp must change resolution only` and prints the
patched `revealArea(1,1,1);` body. `tests/presentation/rest-sharpness-knowledge.test.js`
also failed its shipped-module check. The file was then restored byte-identically
and `artifacts/player-session-final/reveal-guard/green-run.txt` records exit 0,
**2/2** tests passing. The packaged-runtime grep in `scripts/build-runtime.mjs`
carries the same rule for the shipped bundle.

`js/app/game-loop.js` imports no `revealArea`; the only survey is
`revealFrontierAroundCamera` under `!state.isPaused`. The live proof records
`exploredRevision`, `exploredTiles` and `frontierExplored` five times: at rest,
after four view actions, on the 100% switch, before promotion and after it.
Every snapshot was **2 / 3725 / 0** on both hosts. The promoted paused still
kept **1200x1116** backing over **599x558** CSS at effective scale **2.00**,
`restSharp:true`, no fallback and a visible terrain layer.

#### Guards on the real call sites

`tests/presentation/water-detail-wiring.test.js` reads the live
`drawWaterMotion` path and the live coast-water call, runs the real painter and
checks the wildlife gate and the sparse mark count. It also imports
`tests/browser/terrain-reef-ice-site.mjs` and requires the proof selector to
throw for an unknown seed and to use the painter's shared gate constants. The
packaged-runtime guard checks the same call sites in the shipped modules,
rejects the deleted glint and foam painters, the deleted `landWithinTiles`
helper and the `wavePath`/`waterVisible` path, requires the sparse `detailRoll`
gate and requires exactly one `cssZoom` declaration.
`tests/browser/terrain-sharpness-proof.mjs` adds a desktop close coast capture
using zoom preset 4, then returns to preset 2 for the river pass. The close
reef/ice site is looked up without a skip branch: a changed seed or a missing
reef, sandbank or ice gate now fails the proof loudly.

#### Live proof on both hosts

Both `/version.json` endpoints returned version `3.119.7` and
`2b54559507ea94374ced920ad74620256072e6bb` at the start of each run. The proof
reads `/version.json` once before it drives the page. The run used real wheel
zooms and mouse drags, read `#canvas.toDataURL()`, and recorded no page errors.
Both proof files record `ok:true`, `version:"3.119.7"` and the served commit.

- Desktop at 1440x900, DPR 1: canvas and terrain backing **992x730** over CSS
  **991x730.4** on both hosts. Canonical sharpness was **5.08 / 4.51 / 4.47 /
  4.25**; mirror was **5.09 / 4.41 / 4.50 / 4.26**. The close sandbank view
  scored **2.54** on canonical and **2.55** on mirror. The close reef/ice view
  scored **2.52** on both hosts.
- Low-end phone at 600x900, DPR 2, 4x CPU: the settled paused still was
  **1200x1116** over **599x558**, effective scale **2.00**. Canonical low-end
  sharpness was **4.18 / 2.91 / 4.07 / 2.94**; mirror was **4.18 / 2.91 / 4.05
  / 2.93**. The 100% paths scored **4.18 / 2.91 / 4.07 / 2.94** on canonical
  and **4.18 / 2.91 / 4.05 / 2.92** on mirror. The phone keeps the full 2.00
  still. The close sandbank view scored **1.54** on both hosts; the close
  reef/ice view scored **1.46** on canonical and **1.51** on mirror.
- The close reef/ice target is seed **20261214**, tile **(87, 84)**, day
  **350**, formation `reef` with reef **0.9923**, sandbank **0.7491**, ice
  **0.2** and detail roll **0.091**. Desktop close pixels were **211 reef /
  1016 sandbank / 278 ice** at cell size **115 px** on both hosts. Phone close
  pixels were **466 / 2281 / 625** on canonical and **480 / 2276 / 626** on
  mirror at cell size **173 px**.
- The main river reach has **37** drawn samples in one chain, **27** adjacent
  pairs, centre water **1.0**, consecutive coverage **1.0**, left/right bank
  land **0.946/1.0** on both hosts, bank runs **7/9**, median bank **2 px**,
  water width **13 px**, cell image **65.3 px**, **0** missed samples and only
  junction bank misses (**2**). Phone water had **39** samples, centre **1.0**,
  coverage **1.0**, banks **1.0/1.0** canonical and **0.974/1.0** mirror, bank
  runs **10/10** canonical and **9/10** mirror.
- Desktop seed 7 measured **24** samples, centre **1.0**, coverage **1.0**,
  banks **1.0/1.0**, **9** building occluders excluded and coast/river lattice
  pads **1 / 1**. Seed 99 measured **33** samples canonical and **30** mirror,
  centre **1.0**, coverage **1.0**, banks **1.0/0.913** mirror and
  **0.962/0.923** canonical, **7** building occluders excluded, coast/river
  pads **0 / 1**. Phone seed 7 measured **24** samples, banks **1.0/1.0**, **9**
  occluders, coast/river pads **1 / 2**. Phone seed 99 measured **38** samples,
  banks **0.967/0.967**, **8** occluders, coast/river pads **2 / 2**. All seeds
  had **0** missed samples; remaining bank misses sit at junctions.
- The tile-period detector found **0** desktop coast pads against threshold
  **14.28**, **1** desktop river pad against **11.55**, **1** phone coast pad
  against **7.70** and **1** phone river pad against **12.74**, with the same
  values on both hosts. These are measured absences of the old pale lattice.

I viewed the full fresh stills from both hosts:
`artifacts/player-session-final/terrain-sharpness-live-canonical-2b545595/live-coastal-close-reef-ice.png`,
`artifacts/player-session-final/terrain-sharpness-live-canonical-2b545595/live-coastal-close.png`,
`artifacts/player-session-final/terrain-sharpness-live-canonical-2b545595/phone-dpr2-lowend-live-coastal-close-reef-ice.png`,
`artifacts/player-session-final/terrain-sharpness-live-canonical-2b545595/phone-dpr2-lowend-live-coastal-close.png`,
`artifacts/player-session-final/terrain-sharpness-live-mirror-2b545595/live-coastal-close-reef-ice.png`,
`artifacts/player-session-final/terrain-sharpness-live-mirror-2b545595/live-coastal-close.png`,
`artifacts/player-session-final/terrain-sharpness-live-mirror-2b545595/phone-dpr2-lowend-live-coastal-close-reef-ice.png`
and
`artifacts/player-session-final/terrain-sharpness-live-mirror-2b545595/phone-dpr2-lowend-live-coastal-close.png`.

In the desktop and phone reef/ice stills on both hosts, the winter bay is
continuous teal water. A pale golden sandbar follows the shore with curved
sandbank hatch strokes and scattered pale grains. Several distinct dark grey
reef lobes sit in the water, each paired with distinct pale blue-white ice
strokes and slabs. The land side has a dark green and brown bank; dark reef
bases and shoreline edges frame the channel. No pale glyph lattice covers the
water and no event card covers the map. In the summer sandbank stills, the pale
sandbar and its curved strokes are clear against the green bank and blue water,
with dark rock outcrops in the water; ice is absent in summer, as expected.
The phone stills show the same detail at DPR 2 and clip the top of the header,
which predates this proof. Large translucent straight-edged patches over land
and water also predate this proof and appear in the old captures.

Canonical JSON and captures:
`artifacts/player-session-final/terrain-sharpness-live-canonical-2b545595/proof.json`
and the PNGs beside it. Mirror JSON and captures:
`artifacts/player-session-final/terrain-sharpness-live-mirror-2b545595/proof.json`
and the PNGs beside it. Each proof names its host, served commit and version.

#### Evidence index and validator

`scripts/update-live-terrain-proof.mjs` builds `liveTerrainProof` in
`artifacts/player-session-final/summary.json` from the two proof directories.
It refuses mismatched commits, versions or hosts and refuses a proof with a
skipped close reef/ice capture. `scripts/verify-evidence-index.mjs` now fails
on a missing `liveTerrainProof`, on either old live-proof commit, on a proof
whose recorded commit, version or host differs from the index, on a proof
commit that differs from `summary.runtimeCommit`, on a missing proof file or
close still, and on a skipped close reef/ice capture. The
negative fixtures in `tests/release/evidence-index.test.js` prove each named
failure: missing entry, stale commit, proof commit mismatch, missing proof,
skipped close capture and missing close still.

#### Gate and deploy record

The first-attempt Game Browser E2E run **`49426397139`** is green at
`2b545595`: the low-end guard, drawn-water proof and Chromium job all passed.
The low-end quiet phase recorded **715** frames, median **16.7 ms**, p95
**16.8 ms**, **0.979%** over 33 ms, **0%** over 50 ms and **0** long tasks.
The open trade-panel phase recorded **177** frames, median **16.7 ms**, p95
**16.8 ms**, **1.13%** over 33 ms, **0%** over 50 ms and **0** long tasks. The
published **55 ms / 50 task** budget is untouched. Canonical deploy run
**`49426397163`** passed the full suite (**2,137/2,137**), the evidence gate,
the runtime build and both package-boundary checks. Mirror Pages run
**`49429124744`** passed both jobs. Both hosts then served `3.119.7` and
`2b54559507ea94374ced920ad74620256072e6bb` for the live captures. Neither
the published **55 ms p95 / 50-long-task** budget nor any water gate changed.
The separate far-zoom landmark strip guard lowered its luminance-variance
floor from **120** to **45** so bright, coloured smooth grassland is not
rejected as an empty canvas; the dark-empty and flat cold-fill conditions still
fail. The CI visible-chunk bake wait was raised from **180 s** to **300 s** for
contended runners.

## Terrain floor lock fix

Players reported that zooming or dragging moved buildings while the terrain
ground stayed still. The zoom/detail gap painter in
`game/js/presentation/rendering/terrain.js` drew a full-screen static
quarter-size copy of the old raster on the main canvas above the DOM terrain
layer. The preserved resize fallback in `game/js/presentation/camera.js` kept
the old view at rest while the live camera moved.

The fix removes the static copies and the fixed pan backdrop.
`drawDetailLayerGaps()` now clips out the sharp transformed layer and paints
only exposed strips with live baked ground and fog. During a moving pan the
sharp layer is raised over the game canvas. The canvas paints live ground and
fog strips outside the previous detail rectangle and draws a cached
quarter-size copy of that detail raster inside its live camera-transformed
rectangle, so the whole canvas floor moves with the camera without the cost
of resampling the full baked ground every frame. The preserved fallback
records its source view, is transformed with the live camera and zoom while it
is visible, and is cleared when the sliced rebuild finishes. Feathering at the
sharp edge is 48 px.

`tests/browser/terrain-floor-lock.mjs` (`npm run test:terrain-floor-lock`)
verifies at 1000x700: wheel zoom-out transforms the sharp layer to
`translate(7.16104px, 5.8657px) scale(0.97556)` while the main-canvas centre
stays mostly transparent (alpha 62, not an opaque static copy); a real drag pan
raises the sharp layer (zIndex 2), gives `translate(-120px, 30px) scale(1)`
then `translate(-180px, 45px) scale(1)`, keeps the live floor opaque at the
centre (alpha 255) and changes sampled centre-row floor pixels between the two
drag positions; the fallback moves from `translateX -180` to `-240` for a
`-60 px` drag at DPR 2; no page errors. Result JSON:
`artifacts/player-session-final/terrain-floor-lock/terrain-floor-lock.json`.

The official low-end phone session (600x900, DPR 2, 4x CPU, software canvas,
detail low) passed on this code: the idle window had p95 **33.4 ms** and **0**
long tasks; the explore window ran **543** frames in **12.4 s**, p50 **16.7
ms**, p95 **33.4 ms**, max **83.3 ms**, **4** long tasks (max **66 ms**); the
**35.4 s** action window ran **1856** frames, p50 **16.7 ms**, p95 **33.4 ms**,
max **250 ms**, **4** long tasks (max **179 ms**), within the unchanged **55 ms
p95 / 50-task** budget. Purchase, trade and battle screenshots were captured
with no page errors.

### Frontier bake cadence on the floor-lock runtime

The runtime tree for the shipped floor lock and its follow-up fixes is
**`3ad708f75cd751179c3c09e59328b576c4bad375`**, and audit commit
**`fa33f03875a84e234c63cd8e1ab4d7550a5ca437`** carries that tree plus the
refreshed spec audit and evidence index. Both hosts served version `3.119.7`
and `fa33f03875a84e234c63cd8e1ab4d7550a5ca437` from `/version.json` before the
live captures below.

An earlier attempt blocked promotion to the reading raster until every visible
frontier chunk finished baking. That kept the reading raster unreadable on a
slow host: the Drawn river proof on the phone low-end zoomed-out view timed out
with `restSettled:false`. The final change leaves promotion immediate. In
`updateRestSharp`, a settled rest raster with pending visible frontier chunks
(`frontierVisibleBakeStats().pending > 0`) sets `restDrawGap = 0`, so the
normal draw cadence advances the staged bake queue while the player reads or is
paused. `tests/browser/rare-landmark-proof.mjs` keeps the realm paused while it
waits for the visible chunk set, because a live calendar can roll the
forty-day season bucket and requeue chunks before a slow host finishes; the
paused draw loop still advances the queue. That proof exits **0** locally in
**55 s**, and the local terrain sharpness proof exits **0** on the same phone
low-end profile. The browser smoke test also polls the tabletop plate layer
until it is displayed, and the deploy workflow's browser matrix job now has a
**35 min** timeout. A rerun of the identical tree on commit `d64054e3` hit a
contended runner: the Low-end quiet window spent part of its time at 30 Hz and
recorded p95 **33.4 ms**, **19.064%** over 33 ms and **1** long task (64 ms),
and the Drawn river phone hold reached `ready:true`, `restSettled:true` and
`restSharp:true` at the end of its 45 s window. The holdSharp window now allows
**60 s** for the same stable-backing rule; no frame budget or sharpness
assertion changed.

#### Live proof on both hosts

`tests/browser/terrain-sharpness-proof.mjs` ran against both hosts with
`EXPECTED_COMMIT=fa33f03875a84e234c63cd8e1ab4d7550a5ca437`, real wheel zooms
and mouse drags only, `#canvas.toDataURL()` reads and no page errors. Both
proof files record `ok:true`, version `3.119.7` and the served commit.

- Desktop at 1440x900, DPR 1: canvas and terrain backing **992x730** over CSS
  **991x730.4** on both hosts. Canonical sharpness was **5.09 / 4.44 / 5.82 /
  4.26**; mirror was **5.09 / 4.52 / 5.82 / 4.25**. The close sandbank view
  scored **2.55** and the close reef/ice view **2.52** on both hosts.
- Low-end phone at 600x900, DPR 2, 4x CPU: the settled paused still was
  **1200x1116** over **599x558**, effective scale **2.00**, `restSharp:true`,
  no fallback and a visible terrain layer. Canonical low-end sharpness was
  **4.18 / 2.91 / 5.35 / 2.93** (sharp path **4.18 / 2.91 / 5.35 / 2.92**);
  mirror was **4.18 / 2.91 / 5.34 / 2.94** on both paths. The close sandbank
  view scored **1.54** and the close reef/ice view **1.44** on both hosts.
- The close reef/ice target is seed **20261214**, tile **(87, 84)**, day
  **350**, formation `reef` with reef **0.9923**, sandbank **0.7491**, ice
  **0.2** and detail roll **0.091**. Desktop close pixels were **211 reef /
  1016 sandbank / 278 ice** at cell size **115 px** on both hosts; phone close
  pixels were **466 / 2281 / 625** at cell size **173 px** on both hosts.
- The main river reach has **37** drawn samples in one chain, **27** adjacent
  pairs, centre water **1.0**, consecutive coverage **1.0**, left/right bank
  land **0.946/1.0** on both hosts, bank runs **7/9**, median bank **2 px**,
  water width **13 px**, cell image **65.3 px**, **0** missed samples and only
  **2** junction bank misses. Phone water had **39** samples, **30** adjacent
  pairs, centre **1.0**, coverage **1.0**; canonical banks were **0.974/0.974**
  with runs **9/8** and mirror banks **1.0/1.0** with runs **10/10**; **0**
  missed samples and **2** junction bank misses on canonical, **0** on mirror.
- Desktop seed 7 measured **15** river samples, banks **1.0/1.0**, **9**
  building occluders excluded, **0** misses, coast/river pads **1/1** and coast
  sharpness **2.37** on both hosts. Desktop seed 99 measured **26** samples
  canonical and **23** mirror, banks **0.962/0.923** canonical and **1.0/0.913**
  mirror, **7** occluders, **0** misses, coast/river pads **0/2** canonical and
  **0/1** mirror, and coast sharpness **2.47** on both. Phone seed 7 measured
  **15** samples, banks **1.0/1.0**, **9** occluders, **0** misses, coast/river
  pads **1/3** and coast sharpness **1.27**. Phone seed 99 measured **30**
  samples, banks **0.967/0.967**, **8** occluders, **0** misses, coast/river
  pads **2/3** canonical and **2/2** mirror, and coast sharpness **1.39**.

I viewed fresh stills from both hosts: the phone low-end zoomed-out view
(level 2), the phone low-end panned view (level 3) and the phone low-end live
coastal view on canonical and mirror. The zoomed-out still shows a continuous
green district with scattered woodland and labels; the panned still shows the
buildings, rocks, flowers and field texture sitting on the same green floor;
the coastal still shows the sand strip and land meeting continuous blue water,
with sparse rocks and no cut-out floor block. No page errors were recorded.

Canonical JSON and captures:
`artifacts/player-session-final/terrain-sharpness-live-canonical-fa33f038/`.
Mirror JSON and captures:
`artifacts/player-session-final/terrain-sharpness-live-mirror-fa33f038/`. The
earlier `2b545595` capture directories stay in the tree as historical proof;
`artifacts/player-session-final/summary.json` `liveTerrainProof` now points to
the two `fa33f038` directories, and `npm run verify:evidence` passes with the
new index.

#### Gate and deploy record

Game Browser E2E run **`49477303660`** is green at `fa33f038`: Low-end frame
and long-task guard passed, Drawn river bank and tile-repetition proof passed
and Chromium gameplay and Grove Atelier proof passed. Deploy run
**`49477303658`** passed Test and build runtime package and deployed production
to Cloudflare Pages; GitHub Pages mirror run **`49479338217`** passed both
jobs on the same hash. The generated spec audit records **1886/1886**
implemented, **0** open across **53** sections, and the evidence gate reports
**6** sessions at the unchanged **55 ms / 50-task** budget.

The artifact certification commit `7daececc` passed the full browser matrix in
run **`49489943748`**: Low-end frame and long-task guard, Drawn river proof and
Chromium proof all passed. Deploy run **`49489943713`** passed Test and build
runtime package, the first-attempt browser gate and the production Cloudflare
Pages deploy; GitHub Pages mirror run **`49492113105`** passed both jobs. Both
hosts served version `3.119.7` and `7daececc56654681a07f6dc187908b0906d215d4`.
An earlier artifact commit `d64054e3` failed the matrix on runner timing as
recorded above; the test-only commit `114fd99a` had a green matrix run
`49487103018`, but its deploy gate `49487102848` refused because the latest
runtime-changing ancestor was `d64054e3`. The fresh artifact certification at
`7daececc` passed the whole gate on the identical runtime tree.

## Terrain and entity pixel-lock proof, December 15, 2026 (runtime `e1e24730`, measured app `e5d1dd33`)

This mission proved that buildings and terrain stay pixel-locked on both
deployed hosts through wheel, drag, edge drag and keyboard pan and zoom at
city, wide and frontier views, including the throttled phone profile. It also
checked that no view shows a separated layer, a cut-out ground block or a flat
floor block. Edge-scroll is not implemented.

Runtime commits in this mission are `c3a785b0`, `20264d2e` and `e1e24730`.
They make the frontier chunk tier follow visual zoom, clip the terrain gap
strips under one even-odd pass with a small leading pad, clip preview crowns
to the gap strips, and draw ten small seasonal crowns per coarse anchor in
near previews. The near preview now uses a direct biome palette and a batched
fill per palette bucket instead of per-crown stand sampling and fills. Far
previews keep the flat fast path. The local near performance run measured
**p95 world draw 3.7 ms**, **max terrain draw 13.1 ms**, **max frame 29.2 ms**,
**0** slow frames, **0** scheduler gaps and **0** long tasks. The focused unit
suite passed **18/18** and the full local unit suite passed **2144/2144**.

### Live sharpness captures at `e5d1dd33`

Both hosts served `e5d1dd334a4036642eb967ad72c403105617a18c` (version
`3.119.7`, built `2026-12-15T15:19:09.542Z`) for the captures. The committed
audit is `10d2c585`, recorded as a committed-tree audit with **1886/1886**
implemented and **0** open across **53** sections. Game Browser E2E run
**`49571816518`** passed on `e5d1dd33` with the low-end guard, drawn river
proof and Chromium proof. Deploy run **`49571815993`** deployed that hash to
Cloudflare Pages, and GitHub Pages mirror run **`49575737550`** passed both
jobs on the same hash.

Canonical sharpness proof (seed `20261214`, zero page errors):

- Desktop sharpness **5.11 / 4.40 / 5.84 / 4.29**.
- Phone low-end sharpness **3.58 / 2.67 / 4.05 / 2.50**; sharp phone
  **3.57 / 2.67 / 4.05 / 2.50**.
- Close reef detail pixels **211 reef / 1016 sandbank / 278 ice**, sharpness
  **2.52**; phone close detail **466 / 2281 / 625**, sharpness **1.45**.
- River: **35** desktop samples and **39** phone samples, centre water ratio
  **1.0**, consecutive coverage **1.0**, desktop bank ratios **0.971 / 1.0**,
  phone bank ratios **1.0 / 1.0**.

Mirror sharpness proof (seed `20261214`, zero page errors):

- Desktop sharpness **5.08 / 4.51 / 5.82 / 4.24**.
- Phone low-end sharpness **3.49 / 2.68 / 4.03 / 2.58**; sharp phone
  **3.49 / 2.68 / 4.03 / 2.58**.
- Close reef detail pixels **211 reef / 1016 sandbank / 278 ice**, sharpness
  **2.52**; phone close detail **466 / 2281 / 625**, sharpness **1.45**.
- River: **37** desktop samples and **39** phone samples, centre water ratio
  **1.0**, consecutive coverage **1.0**, desktop bank ratios **0.946 / 1.0**,
  phone bank ratios **1.0 / 1.0**.

Canonical JSON and captures:
`artifacts/player-session-final/terrain-sharpness-live-canonical-e5d1dd33/`.
Mirror JSON and captures:
`artifacts/player-session-final/terrain-sharpness-live-mirror-e5d1dd33/`.

### Live entity-lock captures at `e5d1dd33`

The entity-lock proof ran the desktop profile and the 600x900 CSS, DPR 2,
4x CPU throttle software-canvas phone profile on both hosts with seed
`20261214`. Both scripts finished with **36 pairs**, **0 failures** and **0**
page errors. They covered city, wide and frontier views with wheel zoom, drag,
edge drag, keyboard pan and zoom, and interior city drag.

Canonical JSON and stills:
`artifacts/player-session-final/terrain-entity-lock-live-canonical-e5d1dd33/`.
Mirror JSON and stills:
`artifacts/player-session-final/terrain-entity-lock-live-mirror-e5d1dd33/`.
The phone live drag-during still on canonical shows the exposed right strip
filled with small mixed green crowns at the same scale as the interior, not
giant pale blobs, with the castle and markers locked to the terrain. The
desktop live drag-during still shows the same continuous ground and crown
scale across the view. The two phone zoom-preset transitions show up to
**2 px** terrain alignment, and the script still reports **0 failures** under
its thresholds.

`artifacts/player-session-final/summary.json` `liveTerrainProof` points to the
two `e5d1dd33` sharpness directories. `runtimeCommit` is `e5d1dd33` and
`measuredHostCommit` is `e5d1dd33`; audit record fields stay at `10d2c585`.
The evidence commit is the commit that adds this section and both live capture
sets. Edge-scroll is not implemented.

### Swap flash fix, merged tree audit and live proof at `ca693d91`

Remote `ulmweb-branch` advanced with `a944a194` (one shared affordability
rule) and `4531aa7a` (evidence alignment) while the terrain swap fix
`f46eed95` was local. Merge commit `f1c169bc` joined both lines without a
source conflict. The specification audit was regenerated on the clean merged
tree: evidence commit `f1c169bc`, sourceState `committed-tree`, source hash
`7b0243b281a40e9a088009b8c3caaf458e9cac64bd63617bcb8919ec242fb77d`,
**1886/1886** implemented and **0** open across **53** sections. Audit commit
`ca693d917b66e6b8ae6537ce7ffe3519e6d96b84` packages that audit with the summary
and serves version `3.119.7`.

The terrain swap fix keeps the old front layer visible below the new staged
front for two painted frames (`releaseDetailFrontAfterPaint`), gives the old
layer explicit geometry before its id is removed, and hides it only with
`hideDetachedDetailSurface` after the new canvas texture is painted. This
removes the one-frame flash of bare world-stage CSS, main-canvas buildings,
shadows and rain. `setDetailEdgeMask` also clears stale mask-composite values
when the edge mask turns off.

The entity-lock proof now covers 20 pairs per profile (40 per run): city
after-up, wheel, drag, interior drag, edge drag, keyboard pan, preset zoom in
and out, wide wheel and keyboard zoom-in, and frontier drag and wheel. The
tier-crossing preset steps keep a separate bounded check because the building
silhouette changes shape; each layer must stay within 3 CSS px of the camera
map and relative drift must stay within 4.5 CSS px. Same-tier pairs keep the
strict 1.6 CSS px drift budget. A local 70-drag desktop stress run recorded
**0** failures, and the full local unit suite passed **2144/2144**. The
focused `terrain-floor-lock.mjs` check printed `Terrain floor lock OK`.

CI on `ca693d91` passed: Game Browser E2E run **`49612437743`** (including
`Run terrain and building pixel-lock proof`), Deploy Kings & Cards after
green tests run **`49612437771`**, Push on ulmweb-branch run
**`49612435839`**, and GitHub Pages mirror run **`49617204610`**. Both hosts
served `ca693d917b66e6b8ae6537ce7ffe3519e6d96b84` (version `3.119.7`, built
`2026-12-15T18:22:07.476Z`) for the live captures.

Canonical sharpness proof (seed `20261214`, zero page errors):

- Desktop sharpness **5.09 / 4.41 / 5.84 / 4.26**.
- Phone low-end sharpness **3.55 / 2.67 / 4.06 / 2.51**; sharp phone
  **3.56 / 2.67 / 4.06 / 2.50**.
- Close reef detail pixels **211 reef / 1016 sandbank / 278 ice**, sharpness
  **2.52**; phone close detail **466 / 2281 / 625**, sharpness **1.44**.
- River: **37** desktop samples and **39** phone samples, centre water ratio
  **1.0**, consecutive coverage **1.0**, desktop bank ratios **0.946 / 1.0**,
  phone bank ratios **1.0 / 1.0**.

Mirror sharpness proof (seed `20261214`, zero page errors):

- Desktop sharpness **5.10 / 4.40 / 5.84 / 4.30**.
- Phone low-end sharpness **3.51 / 2.67 / 4.04 / 2.49**; sharp phone
  **3.51 / 2.67 / 4.04 / 2.49**.
- Close reef detail pixels **211 reef / 1016 sandbank / 278 ice**, sharpness
  **2.52**; phone close detail **466 / 2281 / 625**, sharpness **1.46**.
- River: **37** desktop samples and **39** phone samples, centre water ratio
  **1.0**, consecutive coverage **1.0**, desktop bank ratios **0.946 / 1.0**,
  phone bank ratios **1.0 / 1.0**.

Canonical entity-lock proof: **40 pairs**, **0 failures**, **0** page errors.
Desktop 20 pairs in 80.5 s; phone 20 pairs in 234.8 s. Mirror entity-lock
proof: **40 pairs**, **0 failures**, **0** page errors. Desktop 20 pairs in
93.6 s; phone 20 pairs in 275.5 s. On both hosts same-tier pairs stayed at
**1 CSS px** relative drift or less, and every terrain or building shift was
at most **2 CSS px**. Cross-tier preset drift was at most **2.83 CSS px** on
desktop and **2 CSS px** on phone. Both runs used the demo seed `20261214`,
the 1440x900 desktop profile and the 600x900 CSS, DPR 2, 4x CPU throttle
phone profile.

Capture directories:

- `artifacts/player-session-final/terrain-sharpness-live-canonical-ca693d91/`
- `artifacts/player-session-final/terrain-sharpness-live-mirror-ca693d91/`
- `artifacts/player-session-final/terrain-entity-lock-live-canonical-ca693d91/`
- `artifacts/player-session-final/terrain-entity-lock-live-mirror-ca693d91/`

`artifacts/player-session-final/summary.json` `liveTerrainProof` points to the
two `ca693d91` sharpness directories. `runtimeCommit` is `ca693d91` and
`measuredHostCommit` is `ca693d91`; audit record fields stay at `f1c169bc`.
The evidence commit adds this section, the four capture directories and the
cross-tier bound in the entity-lock proof. The existing
`terrain-stability.mjs` script fails at zoom level 3 (`no trees were drawn at
zoom level 3`) on both the baseline and fixed trees; that failure is older
and outside this change. Edge-scroll is not implemented.

### Edge pan, far-canopy trees and live proof at `f80d208c`

Runtime commit `cef3f06332d58b9ebcab2477fa638a67dc0dc47e` closes both gaps.
The far-zoom canopy painter `drawFarCanopyMottle()` already drew trees at zoom
level 3 but did not add them to `state.terrainTreeDraws`. It now adds
`points.length`, and `terrain-stability.mjs` keeps its `view.treeDraws > 0`
check unchanged. Local `npm run test:terrain-stability` passed in 21.4 s with
**625 / 739 / 560 / 104** tree draws at levels 1 / 2 / 3 / 4 (zoom 0.18 /
0.30 / 0.95 / 2.40). The local JSON and stills are in
`artifacts/player-session-final/terrain-stability-f80d208c/`; the level-3 still
shows the dense canopy over the town ground. CI on `f80d208c` passed the
`Run terrain stability proof` step in 16 s inside Game Browser E2E run
`49655577353`.

Edge pan moves the same `state.camera` with the same `clampCamera()` path as
wheel, drag and keyboard pan. A mouse pointer inside 26 CSS px of the map edge
pans at 420 CSS px/s scaled by `state.renderScale`; the loop stops when the
pointer leaves the edge, a drag starts, a modal opens, the map input is blocked
or the page is hidden. `centerCamera()` now retargets an active `zoomAnchor`,
so a zoom animation cannot pull a recentred camera back to an old anchor. The
help sheet names edge pan.

The entity-lock proof adds `wide-edge-pan`, `city-edge-pan` and
`frontier-edge-pan` settled pairs on both profiles, for **23 pairs per profile**
and **46 pairs per host**. Both hosts served `f80d208c` (version `3.119.7`,
built `2026-12-15T21:55:05.227Z`) with zero page errors. Both live runs reported
**0 failures**. Same-tier relative drift stayed at **1 CSS px** or less on both
profiles and hosts; terrain and building shifts stayed within **2 CSS px**.
Cross-tier preset drift was at most **2.83 CSS px** on desktop and **2.24 CSS
px** on phone, within the unchanged 1.6 / 4.5 / 1.5 CSS px thresholds. Flat
textureless tiles stayed at or below **37.3%** and dark cut-out share at or
below **0.18%**.

Edge-pan camera movement in CSS pixels:

- Canonical desktop: **-39.7** (wide), **+39.7** (city), **+39.7** (frontier);
  phone: **-43.4**, **+37.2**, **+43.4**. The phone render scale moved from 2
  to 0.98 during the pan.
- Mirror desktop: **-39.7**, **+39.7**, **+39.6**; phone: **-43.3**, **+43.3**,
  **+37.2**. The phone render scale moved from 2 to 0.98 during the pan.

`mapPanningDuring` was true, `mapPanningAfter` was false and
`cameraStaticAfterStop` was true for all 12 edge-pan cases. Desktop and phone
profile durations were 97.6 s / 238.1 s on canonical and 101.8 s / 237.6 s on
mirror.

The low-end performance gate failed in CI at `4b200a8a` while three browser
proofs shared the runner. Baseline `ca693d91` also failed the quiet-phase gate
locally at the same time (p95 33.4 ms, one long task). Workflow commit
`f80d208c` runs the low-end gate before the other browser proofs and gives the
later jobs `needs: low-end-performance`; budgets, durations, render scale and
CPU throttle are unchanged. On `f80d208c`, `Low-end frame and long-task guard`
passed before the other browser jobs started.

CI on `f80d208c` passed: Game Browser E2E run **`49655577353`** (including
`Run drawn-water and glyph-lattice proof`, `Run terrain and building pixel-lock
proof` and `Run terrain stability proof`), Deploy Kings & Cards after green
tests run **`49655577244`**, GitHub Pages mirror run **`49660249123`**, and
Push on ulmweb-branch run **`49655575345`**. Both hosts served `f80d208c` for
the live captures.

Canonical sharpness proof (seed `20261214`, zero page errors):

- Desktop sharpness **5.08 / 4.46 / 5.77 / 4.25**.
- Phone low-end sharpness **3.56 / 2.67 / 4.06 / 2.51**; sharp phone
  **3.56 / 2.67 / 4.06 / 2.51**.
- Close reef detail pixels **211 reef / 1016 sandbank / 278 ice**, sharpness
  **2.52**; phone close detail **466 / 2281 / 625**, sharpness **1.45**.
- River: **37** desktop samples and **39** phone samples, centre water ratio
  **1.0**, consecutive coverage **1.0**, desktop bank ratios **0.946 / 1.0**,
  phone bank ratios **0.974 / 1.0**.

Mirror sharpness proof (seed `20261214`, zero page errors):

- Desktop sharpness **5.06 / 4.43 / 5.84 / 4.25**.
- Phone low-end sharpness **3.64 / 2.67 / 4.05 / 2.49**; sharp phone
  **3.55 / 2.67 / 4.05 / 2.49**.
- Close reef detail pixels **211 reef / 1016 sandbank / 278 ice**, sharpness
  **2.52**; phone close detail **499 / 2250 / 614**, sharpness **1.54**.
- River: **37** desktop samples and **39** phone samples, centre water ratio
  **1.0**, consecutive coverage **1.0**, desktop bank ratios **0.946 / 1.0**,
  phone bank ratios **1.0 / 1.0**.

Capture directories:

- `artifacts/player-session-final/terrain-sharpness-live-canonical-f80d208c/`
- `artifacts/player-session-final/terrain-sharpness-live-mirror-f80d208c/`
- `artifacts/player-session-final/terrain-entity-lock-live-canonical-f80d208c/`
- `artifacts/player-session-final/terrain-entity-lock-live-mirror-f80d208c/`
- `artifacts/player-session-final/terrain-stability-f80d208c/`

`artifacts/player-session-final/summary.json` `liveTerrainProof` points to the
two `f80d208c` sharpness directories. `runtimeCommit` and `measuredHostCommit`
are `f80d208c`; the six low-end runs remain measured on `b40704af`. The audit
record packaged in `4b200a8a` stays at source commit `cef3f063` with source
hash `8898610df619092345bd3aedf1ae74d5bfda44147e968bf199e5902e5d5eed39`,
**1886/1886** implemented and **0** open across **53** sections. Local unit
suite on this tree passed **2144/2144**. The final evidence commit adds this
section, the five capture directories and the refreshed summary. One proof
gap remains unchanged: on the phone profile the zoom-in preset and following
interior drags have no building mask, so building relative drift is not
reported there; terrain alignment and the same-tier wide pan still run.

### Viewport-wide edge pan and live proofs, December 16, 2026 (runtime `1e806df4`, health-history follow-up `d165b3e4`)

Edge pan now starts anywhere in the viewport within 26 CSS px of a viewport
edge, including HUD overlays and the viewport edge outside the canvas. It moves
the same `state.camera` through `clampCamera()`. It stops cleanly and clears
`mapPanning` when the pointer leaves the edge, a drag starts, a modal opens,
map input is blocked, the page is hidden or the game is over. The shipped input
change and the endurance expectation fix are in `1e806df4`. The later
health-history save normalizer fix is in `d165b3e4`: annual audits store
`waste` and no `cases` field, so normalization now keeps that exact entry shape
and defaults legacy waste to zero. The live pan and sharpness captures below
ran before this save-only fix on the same input, camera, rendering and terrain
code.

`endurance-60y.mjs` now accepts the exact full-density rest raster while
`state.restSharp` is active, and keeps the shot's own scale equal to the
selected profile. This fixes the scheduled Game Endurance Nightly failure on
`0f5d7032` (`start: render scale must match the selected profile (1 !== 0.5)`).
The nightly workflow also runs the 60-year audit on the commit that adds fresh
live lock artifacts.

The terrain and entity lock proof adds vertical edge pan, top-left corner
diagonal edge pan with normalized speed, overlay top-edge pan and a mid-pan
stop when the help sheet opens. Each host ran 27 pairs per profile (**54 pairs**)
and **14** recorded edge-pan cases with **0** failures and **0** page errors.
Same-tier relative drift stayed at **1 CSS px** or less on both profiles and
hosts. Cross-tier preset drift was **1.75** desktop / **2.24** phone on
canonical and **1.97** desktop / **1.53** phone on mirror, within the unchanged
1.6 / 4.5 / 1.5 CSS px thresholds. Terrain shift was at most **1** desktop and
**2** phone CSS px on canonical and **1.07** / **1.52** on mirror; building
shift was at most **1 CSS px** everywhere. Flat textureless share stayed at or
below **31.5%** and dark cut-out share at or below **0.24%**.

Edge-pan movement stayed on the viewport edge. The diagonal run reported
**296.98 CSS px/s** per normalized axis and **420 CSS px/s** total on desktop,
with a **367.66 CSS px/s** total on phone. All **14** edge-pan cases had
`mapPanningDuring: true`, `mapPanningAfter: false` and
`cameraStaticAfterStop: true`. Both mid-pan help-sheet stops reported
`openedMidPan: true`, `closedAfterStop: true`, `panningBeforeStop: true` and a
static camera after the stop. Canonical desktop/phone profile durations were
**189.2 s / 394.3 s**; mirror durations were **187.5 s / 345.7 s**.

The canonical lock capture ran while both hosts served `e2d7b14b`
(version `3.119.7`, built `2026-12-16T01:41:50.119Z`). The mirror lock capture
and both sharpness captures read `6d10dbea` (version `3.119.7`) from
`/version.json`; those commits contain the same shipped runtime tree as
`e2d7b14b`.

Sharpness captures (seed `20261214`, 4x CPU throttle, zero page errors):

- Canonical desktop sharpness **5.08 / 4.51 / 5.83 / 4.26**; phone low-end
  **3.57 / 2.67 / 4.06 / 2.51**; sharp phone **3.57 / 2.67 / 4.06 / 2.72**.
  Close reef detail pixels **211 reef / 1016 sandbank / 278 ice**, sharpness
  **2.52**; phone close detail **466 / 2281 / 625**, sharpness **1.45**.
- Mirror desktop sharpness **5.10 / 4.43 / 5.77 / 4.30**; phone low-end
  **3.56 / 2.67 / 4.06 / 2.51**; sharp phone **3.56 / 2.67 / 4.06 / 2.50**.
  Close reef detail pixels **211 / 1016 / 278**, sharpness **2.52**; phone
  close detail **466 / 2281 / 625**, sharpness **1.45**.
- River on both hosts: **37** desktop and **39** phone samples, centre water
  ratio **1.0**, consecutive coverage **1.0**, desktop bank ratios **0.946 /
  1.0** with longest runs **7 / 9**, phone bank ratios **1.0 / 1.0** with
  longest runs **10 / 10**.
- Phone exploration knowledge stayed at **3725** explored tiles across rest,
  views, sharp view and promotion. Promotion reached DPR 2, render scale 2,
  1200x1116 canvas and terrain backing stores, `restSharp: true`,
  `restSharpSettled: true` and no fallback.

The stability capture records pan cache misses **6 / 6 / 7** across the pan
window and four zoom levels with **625 / 739 / 560 / 104** tree draws. Its
software-rendering peak draw times (96.8 / 13.6 / 13.7 / 12.9 ms) are
diagnostic, not device FPS claims.

Capture directories:

- `artifacts/player-session-final/terrain-entity-lock-live-canonical-e2d7b14b/`
- `artifacts/player-session-final/terrain-entity-lock-live-mirror-6d10dbea/`
- `artifacts/player-session-final/terrain-sharpness-live-canonical-6d10dbea/`
- `artifacts/player-session-final/terrain-sharpness-live-mirror-6d10dbea/`
- `artifacts/player-session-final/terrain-stability-6d10dbea/`

`artifacts/player-session-final/summary.json` `liveTerrainProof` points to the
two `6d10dbea` sharpness directories above; `runtimeCommit` and
`measuredHostCommit` are `6d10dbea`, the served tree measured by the sharpness
proofs. The earlier artifact commit `77cadc6f` passed Push CI run
`49712813194`, Game Browser E2E run `49712813925` (first attempt),
Deploy Kings & Cards after green tests run `49712814033`, and GitHub Pages
mirror run `49716804071`; both hosts served `77cadc6f` before this final
evidence commit. The audit record stays at source commit `d05e54d4`, source
hash `0be8535bc0a967124acab438eb169a218dde648b4e36b46f32432c9d1392be22`,
**1886/1886** implemented and **0** open across **53** sections. The earlier
local unit suite on this tree passed **2144/2144**; after the health-history
test was added, the focused health tests passed **15/15**. The evidence commit adds this
section, the five capture directories and the refreshed summary. A follow-up
test-only commit accepts only up to **0.5 CSS px** of camera x/y centering
rounding in every checkpoint, final performance and schema-8 legacy save/load
roundtrip, because the paused
rest-sharp scale change rounds the canvas backing height to whole pixels on an
odd stage height; zoom, entities, resources, simulation fields and all other
save fields still compare exactly. The following audit commit records that
test-only change. The phone zoom-in preset and following interior-drag building
mask gap named here is closed in the next section.


### Phone building lock and queue-safe live proof, December 16, 2026 (served tree `9388ff1e`)

The terrain and entity lock proof now measures phone building alignment through
the real player controls. It closes the help sheet and waits for queued court
notices to drain, opens the visible zoom preset `3` control and the visible
Center Realm control, then records the zoom-in preset and the interior drags
that follow. The mask must be present for every non-frontier pair. The same
proof drains queued notices before moving frames, because a court card that
appears during a drag covers building pixels and can hide a real lock result.
These are proof-only changes in `9495147b`, `a468eecd` and `9388ff1e`; no
shipped game code changed after the health-history runtime fix in `d165b3e4`.

A failed CI artifact on `a468eecd` showed a sparse building mask with a 3 px
cosine-score shift that had fewer overlapping building pixels than the zero
shift. Building shift selection now uses raw overlap, because the after-frame
building pixel count is constant across shifts. The score formula and every
threshold stay unchanged (`1.6` CSS px same-tier drift, `4.5` CSS px
cross-tier drift, `1.5` CSS px terrain shift, cross-tier shift limit `2.5` CSS
px, building score floors `0.18` same-tier and `0.12` cross-tier).

Fresh live lock runs read `/version.json` equal to the served commit
`9388ff1e` on both hosts (version `3.119.7`). Each host ran **27 pairs per
profile**, **54 pairs** total, and **14 edge-pan cases**, with **0 failures**
and **0 page errors**. Canonical desktop/phone durations were **144.6 s /
304.8 s**; mirror durations were **144.1 s / 304.1 s**.

- Same-tier relative drift was at most **1.414 CSS px** (one CSS px on each
  axis) on both hosts, inside the unchanged `1.6` threshold. Cross-tier
  relative drift was **1.93 CSS px** on canonical and **1.26 CSS px** on
  mirror, inside `4.5`.
- Same-tier terrain and building shifts were at most **1 CSS px** on each axis.
  Cross-tier zoom-out terrain shift was **1.65 CSS px** on canonical and
  **1.26 CSS px** on mirror, inside the `2.5` cross-tier shift limit; building
  shift was at most **1 CSS px**. The lowest building score was **0.2016**
  canonical and **0.2033** mirror, above the cross-tier floor `0.12`.
- Phone zoom-in preset `4` measured building shift **0,-1** with score
  **0.2016** and share **0.4385** on canonical, and **0.2033 / 0.4378** with
  shift **0,-1** on mirror; relative drift was **0.683 / 0.703 CSS px**.
  The following interior drag measured **0,0** building shift, score
  **0.8955 / 0.8968**, share **0.4826 / 0.4839** and **0** relative drift.
  The settled frame measured score **0.9276 / 0.9263**, share **0.5175 /
  0.5173** and **0** relative drift.
- Flat textureless share stayed at or below **29.3%** canonical and **28.5%**
  mirror, with a rise of at most **8.3** and **8.5** percentage points. Dark
  cut-out share stayed at or below **0.14%** canonical and **0.13%** mirror.
- All **14** edge-pan cases on each host had `mapPanningDuring: true`,
  `mapPanningAfter: false` and `cameraStaticAfterStop: true`. Nine of the
  fourteen points per host were outside the canvas and all fourteen targeted
  existing overlay chrome. The diagonal corner pan normalised to **296.98
  CSS px/s** per axis, inside the **341.53** limit, with **420 CSS px/s**
  total on both hosts. Both mid-pan help-sheet stops reported
  `openedMidPan: true`, `closedAfterStop: true`, `panningBeforeStop: true` and
  a static camera after the stop.

The terrain stability capture on the same product runtime (capture commit
`9495147b`, seed `20261108`, 1000x700 viewport) passed the unchanged tree
assertion at every zoom level, including level 3: tree draws **625 / 739 /
560 / 104** and cache misses **2 / 3 / 4 / 5** for levels 1 through 4. Pan
cache misses were **6 before / 6 during / 7 after**. Software-rendering peak
draw times **211.2 / 24.7 / 17.3 / 20.1 ms** are diagnostic, not device FPS
claims.

Capture directories:

- `artifacts/player-session-final/terrain-entity-lock-live-canonical-9388ff1e/`
- `artifacts/player-session-final/terrain-entity-lock-live-mirror-9388ff1e/`
- `artifacts/player-session-final/terrain-stability-9495147b/`

`artifacts/player-session-final/summary.json` adds `liveTerrainLock` with the
served commit, thresholds, per-host maxima, edge-pan results, phone building
measurements and stability numbers above; the existing `liveTerrainProof`
sharpness entry stays unchanged. Push CI run `49749865062`, Game Browser E2E
run `49749864662` (first attempt), Deploy Kings & Cards after green tests run
`49749864686` and GitHub Pages mirror run `49753670355` all passed on
`9388ff1e`; both hosts served `9388ff1e` when the live lock runs started. The
lock captures ran on `9388ff1e`; this evidence commit adds only docs and
artifacts and has the same shipped runtime tree. The final report must confirm
that both hosts serve this evidence commit after deployment.

### Dense fixed-norm live lock proof and strict evidence guard, December 16, 2026 (capture commit `1ec70be2`)

The terrain/building pixel lock now uses one shared measurement module,
`game/tests/browser/terrain-lock-measure.mjs`, for the browser proof, the
evidence gate and focused synthetic controls. Both layers use one dense CSS
pixel sample grid (`sampleStepCss: 1`) and one alignment score:
`overlap / sqrt(fixed before-mask norm * after-mask count)`. The before-mask
norm is counted once at zero shift. Counting it again per candidate shift let a
sparse building mask change its own denominator with sampling phase and prefer
a false 3 px shift. Both layer selection and acceptance use this score; equal
scores prefer the smaller shift, and cross-tier preset-zoom terrain plateaus
still use the centroid of near-best shifts under the same score. Every
threshold and budget is unchanged: same-tier drift `1.6` CSS px, cross-tier
drift `4.5` CSS px, terrain shift `1.5` CSS px, cross-tier terrain shift
limit `2.5` CSS px, cross-tier building shift allowance `3.0` CSS px, building
score floors `0.18` same-tier and `0.12` cross-tier, building share floor
`0.4%`, dark ground `4.5%` / `3.5` points rise, flat tile `42%` / `12` points
rise. The gate freezes this full set of twelve limits, not only the three
headline numbers, and checks every one of the seven edge-pan cases on both
profiles. The stability tree assertion `view.treeDraws > 0` at every
zoom level is unchanged.

The synthetic controls prove the rule still catches real regressions. The
legacy sparse-mask frame picks shift `3,0` with overlap `202`; the fixed-norm
rule picks `0,0`, reports `0` relative drift and passes acceptance. A real
3 CSS px building-layer slip measures building shift `3,0`, terrain shift
`0,0` and relative drift `3`, and the unchanged acceptance rules reject both
the building shift and relative drift. The proof's event drain now waits past
the shipped 1.4 s notice interval only after closing a card, and the neutral
map click that clears HUD focus is documented in `clearHudFocus` without
changing its timing. These proof-only changes are commit `1ec70be2`; no
shipped game code changed after the health-history runtime fix in `d165b3e4`.

`game/scripts/verify-evidence-index.mjs` now validates `liveTerrainLock`:
artifact paths, full commit equality with repo HEAD (the capture commit may
only be an ancestor whose descendant changes evidence, docs, gate workflows,
gate scripts and their tests or browser proofs, never shipped runtime code),
exact frozen thresholds and
measurement rule, 54 pairs and 14 edge-pan cases per host, desktop/phone
profile settings, zero failures and page errors, recomputed per-pair
acceptance and maxima, real non-skipped phone building numbers, stability
files and tree draws, host `/version.json` commit/version match, and both
shared synthetic controls. Its negative fixtures grow from 25 to 36 tests and
all 36 pass, including missing block, short duplicate hash, changed threshold,
stale commit, wrong canonical commit, fewer pairs, fewer edge cases, skipped
phone zoom-in building shift, a stored 3 px building slip, and a missing
stability capture. The summary metadata is unambiguous: top-level
`runtimeCodeCommit` is the full `d165b3e4...` shipped-runtime hash,
`measuredHostCommit` is the full `1ec70be2...` capture commit, the six-run
low-end proof index keeps `measuredAppCommit`, the audit record keeps
`evidenceCommit`/`auditRecordCommit`, the old sharpness capture moves to
`historicalProofs.liveTerrainSharpness` with `capturedCommit` `6d10dbea...`,
and duplicate `runtimeCommit` / short `liveTerrainLock.runtimeCodeCommit`
fields are removed.

The fresh live captures were taken on deployed commit
`1ec70be2eeab30b53013896b207347f39c3fd43e` while both
https://kings-and-cards.pages.dev/ and https://dulle1846.github.io/ulmweb/
served `/version.json` commit `1ec70be2eeab30b53013896b207347f39c3fd43e`
version `3.119.7`; the summary records this in
`liveTerrainLock.hostVersionMatch` and each host artifact records the same
`/version.json`. Each host ran the desktop 1440x900 DPR 1 profile and the
600x900 DPR 2 phone profile at 4x CPU throttle: **27 pairs per profile**,
**54 pairs** total and **14 edge-pan cases** (7 per profile), with **0
failures** and **0 page errors**. Canonical desktop/phone durations were
**295.1 s / 496.4 s**; mirror durations were **294.8 s / 491.0 s**.

- Same-tier relative drift was at most **1 CSS px** on both hosts (the exact
  limit, not a diagonal 1.414 reading): `desktop-wide-keyzoom-settled` terrain
  `-1,0` vs building `0,0` on both hosts, canonical
  `phone-wide-drag-during` terrain `1,0` vs building `0,0`, and mirror
  `phone-city-drag-during` terrain `0,0` vs building `1,0`. Cross-tier relative
  drift was **1.90 CSS px** canonical and **1.93 CSS px** mirror, inside `4.5`.
- Same-tier terrain and building shifts were at most **1 CSS px** on each axis.
  Cross-tier phone zoom-out terrain shift reached **1.85 CSS px** canonical
  and **1.83 CSS px** mirror, inside `2.5`; building shift was at most
  **1 CSS px**. The lowest building score was **0.1982** canonical and
  **0.2050** mirror on the phone zoom-in tier crossing, above the cross-tier
  floor `0.12`; the lowest same-tier building score was **0.3346 / 0.3309**.
- Phone zoom-in preset `4` measured building shift **1,0** with score
  **0.1982**, share **0.4417**, terrain shift **0.56,0** and relative drift
  **0.440 CSS px** on canonical, and building shift **0,0** with score
  **0.2050**, share **0.4426**, terrain shift **0.48,0.09** and relative
  drift **0.488 CSS px** on mirror. The following interior drag measured
  **0,0** building shift, score **0.8945 / 0.8950**, share **0.4815 /
  0.4813** and **0** relative drift. The settled frame measured score
  **0.9277 / 0.9287**, share **0.5217 / 0.5219** and **0** relative drift.
- Flat textureless share stayed at or below **29.0%** canonical and **28.0%**
  mirror, with a rise of at most **4.9** and **5.1** percentage points. Dark
  cut-out share stayed at or below **0.145%** canonical and **0.138%** mirror,
  with a rise below **0.003** points.
- All **14** edge-pan cases on each host had `mapPanningDuring: true`,
  `mapPanningAfter: false` and `cameraStaticAfterStop: true`. Nine of the
  fourteen points per host were outside the canvas and all fourteen targeted
  existing overlay chrome. The horizontal, vertical, diagonal-corner,
  viewport-edge-over-overlay and mid-pan-stop cases all passed; the diagonal
  corner normalised to **296.98 CSS px/s** per axis on both profiles and hosts,
  inside the **341.53** limit, with total **420 CSS px/s** (canonical phone
  **196.1 CSS px/s**). Both mid-pan help-sheet stops per host reported
  `openedMidPan: true`, `closedAfterStop: true`, `panningBeforeStop: true` and
  a static camera after the stop.

The terrain stability capture on the same product runtime (capture commit
`9495147b`, seed `20261108`, 1000x700 viewport) passed the unchanged tree
assertion at every zoom level: tree draws **625 / 739 / 560 / 104** and cache
misses **2 / 3 / 4 / 5** for levels 1 through 4. Pan cache misses were **6
before / 6 during / 7 after**. Software-rendering peak draw times **211.2 /
24.7 / 17.3 / 20.1 ms** are diagnostic, not device FPS claims.

Capture directories:

- `artifacts/player-session-final/terrain-entity-lock-live-canonical-1ec70be2/`
- `artifacts/player-session-final/terrain-entity-lock-live-mirror-1ec70be2/`
- `artifacts/player-session-final/terrain-stability-9495147b/`

`artifacts/player-session-final/summary.json` records `measuredHostCommit`
`1ec70be2...`, the exact thresholds and measurement rule, both host matches,
per-host maxima, edge-pan results, phone building measurements and the
unchanged stability numbers above. Push CI run `49768336955`, Game Browser E2E
run `49768337906` (including the 12-minute terrain/building pixel-lock step),
Deploy Kings & Cards after green tests run `49768337640` and GitHub Pages
mirror run `49773011838` all passed on `1ec70be2`; both hosts served
`1ec70be2` when the live lock runs started and finished. The captures ran on
`1ec70be2`; the captures and summary metadata landed in `c646ff6e`, and the
frozen full lock budget and per-profile edge validation landed in `20e54e8c`.
The final evidence commit adds only the deploy workflow step that fetches the
measured capture commit with a blobless shallow fetch so the ancestry guard
can verify it in CI, the matching guard allowlist entry, the full-clone
merge-base ancestry check, the longer 40-minute browser-gate wait for slow
shared runners, this wording and whitespace in one capture JSON to trigger
the final E2E and nightly runs. No shipped runtime code changed between the
capture commit and that evidence commit, so the runtime tree was identical to
the capture commit both hosts served. After this evidence commit deploys, both hosts report `/version.json`
commit equal to this evidence commit, which is the repository HEAD.

## Cold-start and live-lock refresh (capture `4d219093`)

The runtime commit `81bd5f12ed60797fe170ff9bc3cb8dde46af3635` keeps the day-64
goblin-tide slice and cuts terrain bake, ecotone and biome sampling cost with
exact allocation-free arithmetic and lookup tables; pixel goldens and sampled
bytes stay identical. The measured app commit
`4d219093cf356609156c1af612747ac488da70ae` serves `3.119.7` on both hosts; the
canonical host (`https://kings-and-cards.pages.dev/`) and the GitHub Pages
mirror (`https://dulle1846.github.io/ulmweb/`) both returned that exact commit
in `/version.json` when the live captures started and finished.

- Canonical capture: `artifacts/player-session-final/terrain-entity-lock-live-canonical-4d21909/`
  (54 pairs, desktop 1440x900 DPR 1 and phone 600x900 DPR 2 at 4x CPU
  throttle with software canvas; zero failures).
- Mirror capture: `artifacts/player-session-final/terrain-entity-lock-live-mirror-4d21909/`
  (54 pairs, same profiles; zero failures).
- Same-tier relative drift stayed at **1.0** CSS px on both hosts and
  cross-tier drift stayed at **1.88** canonical / **1.87** mirror CSS px,
  inside the unchanged **1.6 / 4.5** CSS px proof budgets and the **1** CSS px
  same-tier evidence ceiling. Terrain shift stayed at **1.78 / 1.81** CSS px per
  axis and building shift at **1.0** CSS px per axis.
- Building alignment score minimum was **0.2094 / 0.2084**; flat textureless
  share stayed at or below **27.88% / 27.98%** with a rise of at most **4.65 /
  5.12** percentage points; dark cut-out share stayed at or below **0.1406%**
  on both hosts. All edge-pan and mid-pan-stop checks were true on both hosts.
- Phone zoom-in preset `4` measured building shift **0,0** with score **0.2094
  / 0.2084**, share **0.4427 / 0.4428**, terrain shift **0.49,-0.12** on both
  hosts and relative drift **0.5045** CSS px. The interior drag measured
  **0,0** building shift, score **0.8964 / 0.8976**, share **0.4827 / 0.4837**
  and **0** relative drift. The settled frame measured shift **0,0**, score
  **0.9289 / 0.9279**, share **0.5223 / 0.5211** and **0** relative drift.

`artifacts/player-session-final/summary.json` records `measuredHostCommit`
`4d219093...`, `runtimeCodeCommit` `81bd5f12...`, the committed-tree spec audit
(`sourceHash` `5e3847621ac5b80f...`, 1886/1886 implemented, 0 open, 53 sections),
both host matches, all aggregate values and per-profile phone measurements. Push
CI CodeQL run `49919152093`, Game Browser E2E run `49919153171`, Deploy Kings &
Cards after green tests run `49919152972` and GitHub Pages mirror run
`49925095923` passed on `4d219093`; both hosts served `4d219093` when each
capture started and finished. The evidence commit after `4d219093` changes only
this proof register, `artifacts/player-session-final/summary.json`, the two
capture directories and the ancestry guard (which removes the temporary
staging allowlist): no shipped runtime code changed between the capture commit
and this evidence commit.

## Low-end movement reuse, cold-start matrix and live-lock refresh (capture `69f1e27d`)

The runtime commit `bd3062d47a858c78c28ff73f3aca034dd1311f5e` adds the low-end
presentation profile: at render scale below 0.85 or on the low-end performance
profile it skips full-screen atmosphere veils, caps weather particles at 16,
hides grain and blur, and trims the trade HUD. Runtime commit
`82a6b325554136948cfd0a3e6944be34b871a519` reuses villager movement buckets and
cached path versions so the quiet loaded advanced realm does not allocate
arrays and look-ahead objects in every movement pass; the day-170 tick `10170`
now stays a light simulation frame and produces no long task. Commit
`2139e6e0e80d94d0b9226cef5cfd92eb3daa6160` regenerates the spec coverage audit
for that runtime (`sourceHash`
`add7a6698bb9e122d125783541dca1ac5fe0ebbf9d7ee0b775098406abb8d708`, 1886/1886
implemented, 0 open, 53 sections); the generated coverage files do not change
the shipped runtime source. The measured app commit
`69f1e27dd8ae30461085587474d61c099bd03583` adds only the temporary staging entry
in the ancestry guard. Both hosts served `3.119.7` and returned that exact
commit in `/version.json` when the live captures started and finished, and the
same runtime `82a6b325...` is the shipped tree in this capture.

- Canonical capture: `artifacts/player-session-final/terrain-entity-lock-live-canonical-69f1e27/`
  (54 pairs, desktop 1440x900 DPR 1 and phone 600x900 DPR 2 at 4x CPU
  throttle with software canvas; zero failures).
- Mirror capture: `artifacts/player-session-final/terrain-entity-lock-live-mirror-69f1e27/`
  (54 pairs, same profiles; zero failures). One earlier mirror launch timed
  out at 90 s before the realm preview was ready and recorded 0 pairs; that
  run published no evidence. The fresh rerun passed all 54 pairs.
- Same-tier relative drift stayed at **1.0** CSS px on both hosts and
  cross-tier drift stayed at **2.07** canonical / **2.09** mirror CSS px, inside
  the unchanged **1.6 / 4.5** CSS px proof budgets and the **1** CSS px
  same-tier evidence ceiling. Terrain shift stayed at **2.0 / 2.0** CSS px per
  axis and building shift at **1.0** CSS px per axis.
- Building alignment score minimum was **0.2715 / 0.2719**; flat textureless
  share stayed at or below **26.84% / 26.18%** with a rise of at most **5.66 /
  5.66** percentage points; dark cut-out share stayed at or below **0.0611% /
  0.0633%** on both hosts. All edge-pan and mid-pan-stop checks were true on
  both hosts.
- Phone zoom-in preset `4` measured building shift **0,-1** with score **0.2907
  / 0.2931**, share **0.4760 / 0.4755**, terrain shift **0.38,-0.33 / 0.34,-0.2**
  and relative drift **0.7703 / 0.8693** CSS px. The interior drag measured
  **0,0** building shift, score **0.9152 / 0.9157**, share **0.5256 / 0.5257**
  and **0** relative drift. The settled frame measured shift **0,0**, score
  **0.9420 / 0.9419**, share **0.5546 / 0.5539** and **0** relative drift.

Deep Game Browser E2E run `49983028498` ran on commit `2139e6e0`, whose shipped
runtime is `82a6b325...`; the later capture commit `69f1e27d` changes only the
gate script. The `Swamp cold-start comparison` job `154090688973` completed
success and ran the comparison step, not a skip. The published pair used
`pairAttempts` **1** with seed `20261152`, 85% forest cover, 2 years, 70% render
scale, 4x CPU throttle, software canvas, viewport 1366x768, warm-up **0** ms
and an 8000 ms quiet window. Savanna measured frame p95 **16.8 ms**, app-work
p95 **10.3 ms**, draw p95 **8.4 ms**, long tasks **0** and worst long task
**0 ms**. Swamp measured frame p95 **16.8 ms**, app-work p95 **9.7 ms**, draw
p95 **8.3 ms**, long tasks **0** and worst long task **0 ms**. The frame delta
was **0 ms**, and the run reported no failures. The low-end guard job
`154080023143` in the same run passed, and the push E2E run `49983020784` on
`2139e6e0` passed with its guard job `154068386649` green. Push deploy run
`49985947450` and GitHub Pages mirror run `49987193520` passed on `69f1e27d`.

`artifacts/player-session-final/summary.json` records `measuredHostCommit`
`69f1e27dd8ae30461085587474d61c099bd03583`, `runtimeCodeCommit`
`82a6b325554136948cfd0a3e6944be34b871a519`, the committed-tree spec audit
(`sourceHash` `add7a6698bb9e122d125783541dca1ac5fe0ebbf9d7ee0b775098406abb8d708`,
1886/1886 implemented, 0 open, 53 sections), both host matches, all aggregate
values and per-profile phone measurements. This evidence commit after
`69f1e27d` changes only this proof register,
`artifacts/player-session-final/summary.json`, the two capture directories and
the ancestry guard (which removes the temporary staging allowlist): no shipped
runtime file differs between the capture commit and this evidence commit. After
this evidence commit deploys, both hosts report `/version.json` commit equal to
this evidence commit, which is the repository HEAD.

## Prompt 3 endless trail, phone-pan fix and live-capture refresh (capture `38100bb6`)

The Prompt 3 runtime commits `c12e2c19de0329284a5c1772b5d7e9402a448dd6` and
`99748bac1ca2913c20695eb87809168f1875b4ff` make frontier exploration continuous
and chunk-seamless, stage chunk bakes, keep unexplored chunks out of the
frontier bake, use one opaque fog colour and slice the frontier survey into a
small per-frame budget. Runtime commit
`a4df04f48f7c7030a78ef5e565dad86a0e0a9b0a` keeps the full-DPR phone rest layer
visible during a drag: the weak-pan shortcut now follows the moving backing
store (`renderScale < 0.85`) instead of the saved low-end detail setting. The
older shortcut hid the sharp `DPR 2` terrain layer on a phone drag and replaced
textured ground with the flat pan copy; the live phone lock capture now shows
the textured ground and buildings together during the drag.

The committed player geography proof is
`artifacts/p3-geography/world-exploration/exploration-proof.json` with nine
screenshots in `artifacts/p3-geography/world-exploration/` (fresh capture on
source commit `700d7cdf0e163a1969b9fe41433884a4bf3b1ef0`, which carries the
fixed phone-pan runtime `a4df04f4`). It crosses 17 chunk boundaries and 351.5
tiles through meadow, lake, beach, taiga and river country on a 600x900 DPR 2
software canvas at 4x CPU throttle: 303 frames, frame p95 50 ms, draw p95
10.5 ms, 4 exploration long tasks (4 during pan), maximum height delta
0.00035 across boundaries, and zero page errors. Paused panning revealed 915
new tiles and settled with all seven visible chunks loaded and no pending fog.
Save and reload restored the exact camera (0 CSS px delta), matching field
hash `20fe9530` and chunk hash `3687b91d`, and 11,079 explored tiles; seed
205 produced a different snow-and-rock world with different field `e9f4dca7`
and chunk `c06fa725` hashes. Per-chunk generation work across 29 staged chunks
was 17.1 ms minimum, 29.2 ms median, 53.6 ms p95 and 54.9 ms maximum (1015.8
ms mean wall time at 4x CPU). `npm run verify:evidence` now checks this proof
for `ok`, version, budget, chunk timing, boundary count, pan distance and all
nine screenshot files.

The measured app commit `38100bb66a8bfb0b38ee0d8ad9adc4f8aef4a396` serves
`3.119.8` on both hosts; the canonical host
(`https://kings-and-cards.pages.dev/`) and the GitHub Pages mirror
(`https://dulle1846.github.io/ulmweb/`) both returned that exact commit in
`/version.json` (built at `2026-12-17T13:33:01.685Z`) before and after the
fresh live captures. Runtime commit
`a4df04f48f7c7030a78ef5e565dad86a0e0a9b0a` is the shipped browser runtime in
that tree; the later commits `9701677a`, `4ebb7f07`, `b9756fc0` and `38100bb6`
change only the committed-tree coverage audit, evidence summary, changelog and
Prompt 3 proof artifacts.

- Canonical lock capture:
  `artifacts/player-session-final/terrain-entity-lock-live-canonical-38100bb6/`
  (54 pairs, desktop 1440x900 DPR 1 and phone 600x900 DPR 2 at 4x CPU
  throttle with software canvas; zero failures, zero page errors).
- Mirror lock capture:
  `artifacts/player-session-final/terrain-entity-lock-live-mirror-38100bb6/`
  (54 pairs, same profiles; zero failures, zero page errors).
- Same-tier relative drift stayed at **1.0** CSS px on both hosts and
  cross-tier drift stayed at **2.07** CSS px on both hosts, inside the
  unchanged **1.6 / 4.5** CSS px proof budgets and the **1** CSS px same-tier
  evidence ceiling. Terrain shift stayed at **2.0** CSS px per axis and
  building shift at **1.0** CSS px per axis.
- Building alignment score minimum was **0.2623 / 0.2695**; flat textureless
  share stayed at or below **26.65% / 29.87%** with a rise of at most **5.66**
  percentage points on both hosts; dark cut-out share stayed at or below
  **0.0867% / 0.0355%**. All 14 edge-pan conditions and mid-pan-stop checks
  were true on both hosts.
- Phone zoom-in preset `4` measured building shift **0,0** with score **0.3111
  / 0.2926**, share **0.4798 / 0.4767**, terrain shift **0.49,-0.24** /
  **0.31,-0.26** and relative drift **0.5456 / 0.4046** CSS px. The interior
  drag measured **0,0** building shift, score **0.9181 / 0.9148**, share
  **0.5255 / 0.5254**, terrain shift **0,0** and **0** relative drift. The
  settled frame measured **0,0** building shift, score **0.9418 / 0.9420**,
  share **0.5514 / 0.5552** and **0** relative drift.
- Fresh terrain sharpness proofs:
  `artifacts/player-session-final/terrain-sharpness-live-canonical-38100bb6/`
  and `artifacts/player-session-final/terrain-sharpness-live-mirror-38100bb6/`
  (35 files each, zero page errors). Desktop sharpness was **5.10, 4.44, 5.82,
  4.26** canonical / **5.08, 4.52, 5.74, 4.26** mirror; phone low-end
  sharpness was **3.53, 2.71, 4.08, 2.60** / **3.48, 2.70, 4.11, 2.52**; phone
  sharp sharpness was **3.54, 2.71, 4.08, 2.60** / **3.59, 2.70, 4.11, 2.51**.
  Close reef/ice sharpness at seed 20261214, tile 87,84, day 350 was **2.52**
  desktop on both hosts and **1.43 / 1.44** phone; sandbank close sharpness
  was **2.54 / 2.55** desktop and **1.54 / 1.55** phone. Pale-glyph lattice
  pads stayed inside threshold on coast and river views: coast **0** pads
  against 14.28 on both hosts, river **1 / 2** pads against 11.55, phone coast
  **1** against 7.70 and phone river **2** against 12.74. Extra seeds 7 and 99
  passed river centreline coverage 1.0 and bank runs of at least **4** samples
  on desktop and **4 / 5** on phone. One earlier mirror sharpness attempt
  stopped at the 90 s realm-ready timeout while four captures shared the host,
  and a second mirror attempt read a seed-7 river bank run of 3 samples
  instead of 4; both partial directories were removed and the fresh full
  mirror run passed all 35 captures. An earlier lock launch was interrupted by
  a runner restart and was restarted from empty capture directories.
- Fresh terrain stability proof:
  `artifacts/player-session-final/terrain-stability-700d7cdf/terrain-stability.json`
  measured on the same source commit with the fixed runtime. Trees stayed
  present at every zoom level (**625 / 739 / 560 / 104** at zoom 0.18 / 0.3 /
  0.95 / 2.4); pan cache misses stayed **6 / 6 / 7** across a full pan. The
  summary's nested `liveTerrainLock.stability` block now points at this fresh
  capture instead of the old `9495147b` proof.

`artifacts/player-session-final/summary.json` records `measuredHostCommit`
`38100bb66a8bfb0b38ee0d8ad9adc4f8aef4a396`, `runtimeCodeCommit`
`a4df04f48f7c7030a78ef5e565dad86a0e0a9b0a`, `evidenceCommit`
`9701677a6df1cd28966b893fba6961fadd438332`, the committed-tree spec audit
recorded at `9701677a6df1cd28966b893fba6961fadd438332` (`sourceHash`
`651c499717fe14afd25b1cb23ee04fb013f6871b7dfef640500130e0b6823ebd`, 1886/1886
implemented, 0 open, 53 sections), both host matches, all aggregate values and
per-profile phone measurements. Push CI run `50061848997`, Game Browser E2E run
`50061849532` (including low-end guard job `154334380055`), Deploy Kings &
Cards after green tests run `50061849424` and GitHub Pages mirror run
`50066843141` passed on `38100bb6`; both hosts served `38100bb6` when each
fresh capture started and finished. Commits `700d7cdf` and the final evidence
commit after `38100bb6` change only this proof register,
`artifacts/player-session-final/summary.json`, the four live capture
directories, the fresh P3 geography and terrain stability proofs, the ancestry
guard (which removes the temporary staging allowlist), the P3 proof check in
`verify-evidence-index.mjs` and a unit guard for the phone-pan sharp-layer
rule: no shipped runtime file differs between the capture commit and final
HEAD. After the final evidence commit deploys, both hosts report `/version.json`
commit equal to the final HEAD.

## 3.119.9 sharp phone pan, exact settlement load memo and fresh live captures (runtime hash `a622c22d`, deployed `aa698db2`)

The 3.119.9 runtime splits sharp pan layer visibility (`isWeakPan`) from the
low-end shortcuts (`isLowEndPan`), reduces entity detail on low-end reduced
frames, and warms household water-store routes and service coverage behind the
loading gate. Runtime commit
`0ab13ad4b7bc89a212f0cf29a0040267ee22b912` keeps the 3.119.9 pan runtime and
carries the settlement load fix: `warmSettlementCaches()` restores the saved
`city.services` memo after warming route and workforce caches, so loading a
realm never changes the saved `lastTick` or service summary it just read. The
capture commit `842135c2deb52b58695ec7e51430b6059648fff2` and the deployed
commit `aa698db24865e49ee3c5671e996912407082096b` share one shipped runtime.
The live asset proof
`artifacts/player-session-final/runtime-equivalence-aa698db2.json` records the
identical Git trees for `game/index.html`, `game/css`, `game/js` and
`game/assets` at `0ab13ad4`, `842135c2` and `aa698db2` (`index.html`
`77c80f9e628332f545de142427041fac6eba4156`, `css`
`37f41b85c5beaf1d7c45e6c92c26e8becca324d5`, `js`
`e7006b0781fbca0b6c3ad1f4e6ff00422df5fd61`, `assets`
`4ceeaca209edfe6de4f90b6591164756db522d8d`), and a live fetch of all **582**
runtime package files from both hosts at `aa698db2` matched the local build
byte for byte. The canonical runtime hash over the **581** files excluding
`/version.json` is
`a622c22daef41f808b98276380ab08ae1a138fc4b4fa36d9a76f1960b5be44b0` on both
hosts and in the source tree; the only build-injected difference is the
`releaseCommit` line in `js/generated/spec-coverage.js` (`842135c2` in the
capture build, `aa698db2` live). Key module hashes are
`js/presentation/weak-pan.js`
`5b3c09e2148d63c3fa5f18ebacffc5933d5fb7237737468e5ba07d491f9be1c7`,
`js/world/chunk-generation.js`
`542741fee9d9acfc776d0f2cd66d9deb82aea28aa9bf29d6a2ffa0caf0a46e50`,
`js/world/chunk-store.js`
`b9c19bc3e55ba541064bcefbe8f0691c5e03ccfd9b654932120d873ea6741876`,
`js/world/world.js`
`d8babe1f06ae95059be7e39bd3679e47ef6381409a9fa5912c109de35323900a` and
`js/world/frontier.js`
`a82d4031e379d54c12d0375bfe3d2c062f115d040526991036c6087a3e7a3ee8`. Both
`/version.json` endpoints returned commit `aa698db2` and version `3.119.9`
during the live asset fetch and the fresh P3 captures; the six-run session,
terrain lock, sharpness and stability captures were taken on `842135c2`, whose
runtime hash is the same `a622c22d`.

- Fresh P3 exploration proofs captured directly on deployed `aa698db2`:
  `artifacts/p3-geography/world-exploration-live-canonical-aa698db2/exploration-proof.json`
  and
  `artifacts/p3-geography/world-exploration-live-mirror-aa698db2/exploration-proof.json`,
  **10** screenshots each including the zoomed biome-identity probe. Both
  crossed **17** chunk boundaries and moved **351.5** tiles on the 600x900 DPR 2
  software canvas at 4x CPU throttle. Canonical recorded 293 frames, p50
  **16.7 ms**, p95 **33.4 ms**, max **66.7 ms**, draw p95 **7.5 ms**, **0** pan
  long tasks and **2** exploration long tasks; mirror recorded 351 frames, p50
  **16.7 ms**, p95 **33.4 ms**, max **83.3 ms**, draw p95 **7.6 ms** and **1 /
  1** long tasks. Chunk bake samples (26 / 27) recorded min **17.9 / 11.2 ms**,
  median **27.4 / 28.6 ms**, p95 **56.3 / 54.0 ms**, max **71.9 / 71.5 ms**,
  mean **31.49 / 30.87 ms** (mean wall time **908.6 / 697.6 ms** at 4x CPU). All
  seven route legs reached **2,023** biome samples covering water, beach,
  meadow, rock, taiga, forest, river and lake features without boundary seams
  (maximum height delta **0.00035**). Biome-identity landmarks drew **4** on
  both hosts, including the zoom preset 2 probe at the starting capital
  (**4** drawn at effective zoom **0.3**, 36 atlas regions with 4 discovered).
  Save and reload restored the exact camera (**0** CSS px delta), 11,079
  explored tiles, seed 204 and the same field hash `20fe9530` and chunk hash
  `3687b91d`; seed 205 produced a clearly different world with field
  `e9f4dca7` and chunk `c06fa725`.
- Phone-pan proofs captured on runtime-equivalent `842135c2` (runtime hash
  `a622c22d`, identical to deployed `aa698db2`):
  `artifacts/phone-pan-fluidity/live-canonical-842135c2/proof.json` and
  `artifacts/phone-pan-fluidity/live-mirror-842135c2/proof.json`. Canonical
  recorded 192 frames (188 panning), p50 **16.7 ms**, p95 **33.3 ms**, max
  **66.6 ms**, draw p95 **7.1 ms**, **0** pan/exploration long tasks and **219**
  moved tiles; mirror recorded 184 frames (180 panning), p50 **16.7 ms**, p95
  **33.4 ms**, max **50.1 ms**, draw p95 **7.2 ms**, **0 / 1** long tasks and
  **219** moved tiles. The sharp layer stayed visible on every panning frame
  (**188 / 180**), `weakPanFrames` was **0**, every panning frame was decoupled
  and paused the simulation (**188 / 180**), and moving render scale stayed at
  **0.98**.
- Terrain lock proofs captured on runtime-equivalent `842135c2` (runtime hash `a622c22d`):
  `artifacts/player-session-final/terrain-entity-lock-live-canonical-842135c2/`
  and
  `artifacts/player-session-final/terrain-entity-lock-live-mirror-842135c2/`
  (54 pairs each, desktop 1440x900 DPR 1 and phone 600x900 DPR 2 at 4x CPU
  throttle with software canvas, zero failures, zero page errors; profile
  durations **140522 / 289525 ms** canonical and **236295 / 479085 ms** mirror).
  Same-tier relative drift stayed at **1.0** CSS px on both hosts and cross-tier
  drift stayed at **1.25 / 2.10** CSS px, inside the unchanged **1.6 / 4.5**
  CSS px proof budgets. Terrain shift stayed within **1.07 / 2.0** CSS px per
  axis and building shift within **1.0** CSS px; minimum building score was
  **0.2691 / 0.2763**; flat textureless share stayed at or below **27.98% /
  26.18%** with a rise of at most **5.89** percentage points on both hosts;
  dark cut-out share stayed at or below **0.239% / 0.087%**. All 14 edge-pan
  conditions and mid-pan-stop checks were true on both hosts, with 9
  outside-canvas edge cases and 14 overlay-target cases. Phone zoom-in preset 4
  measured score **0.3188 / 0.3013**, share **0.4824 / 0.4777** and relative
  drift **0.53 / 0.40** CSS px; interior drag measured score **0.9146 / 0.9155**,
  share **0.5254 / 0.5255** and **0** drift; the settled frame measured score
  **0.9423** on both hosts, share **0.5556 / 0.5543** and **0** drift.
- Terrain sharpness proofs captured on runtime-equivalent `842135c2` (runtime hash `a622c22d`):
  `artifacts/player-session-final/terrain-sharpness-live-canonical-842135c2/`
  and
  `artifacts/player-session-final/terrain-sharpness-live-mirror-842135c2/`
  (zero page errors). Desktop sharpness was **5.09, 4.51, 5.74, 4.27**
  canonical / **5.10, 4.42, 5.76, 4.28** mirror; phone low-end sharpness was
  **3.32, 2.70, 4.10, 2.51** / **3.37, 2.70, 4.12, 2.53**; phone sharp
  sharpness was **2.92, 1.60, 2.82, 2.12** / **2.95, 1.60, 2.82, 2.13**. Close
  reef/ice sharpness was **2.52** desktop and **1.43** phone on both hosts;
  sandbank close sharpness was **2.55 / 2.54** desktop and **1.54 / 1.56**
  phone. Extra seeds 7 and 99 passed river centreline coverage and bank-run
  checks. Pale-glyph lattice pads stayed inside threshold on coast and river
  views: coast **0** pads against 14.28 on both hosts, river **13 / 10**
  against 11.55, phone coast **4 / 3** against 7.70 and phone river **8**
  against 12.74.
- Terrain stability proof captured on runtime-equivalent `842135c2` (runtime hash `a622c22d`):
  `artifacts/player-session-final/terrain-stability-842135c2/terrain-stability.json`.
  Trees stayed present at every zoom level (**625 / 739 / 560 / 104** at zoom
  0.18 / 0.3 / 0.95 / 2.4); pan cache misses stayed **6 / 6 / 7** across a full
  pan.
- Six-run live player session on canonical `842135c2` (runtime hash `a622c22d`; 600x900, DPR 2, 4x CPU,
  low detail): action-window p95 **33.4 / 50.1 / 49.9 / 33.5 / 33.4 / 33.4 ms**
  with long tasks **16 / 37 / 21 / 19 / 11 / 14**; explore-window p95 **50.0 /
  50.1 / 50.0 / 50.0 / 50.0 / 33.4 ms** with long tasks **1 / 6 / 2 / 4 / 2 /
  1**; idle long tasks were **0** in all six runs. No run recorded a page or
  console error. All six runs stayed inside the unchanged **55 ms / 50 tasks**
  budget.

The committed summary records `measuredHostCommit` and `measuredAppCommit`
`842135c2deb52b58695ec7e51430b6059648fff2`, `runtimeCodeCommit`
`0ab13ad4b7bc89a212f0cf29a0040267ee22b912`, and the `runtimeEquivalence`
block with `liveCommit` `aa698db24865e49ee3c5671e996912407082096b`,
`runtimeHash`
`a622c22daef41f808b98276380ab08ae1a138fc4b4fa36d9a76f1960b5be44b0` and proof
`artifacts/player-session-final/runtime-equivalence-aa698db2.json`. The P3
block records `measuredHostCommit` `aa698db2` from the fresh live captures;
the phone block records `842135c2` under the same runtime hash. The summary
also records the committed-tree spec audit at the settlement load fix
(`sourceHash`
`5386007515e61558dff9a55d85ecfd8883dfa32ce34b062746b6232a26e1b0d6`,
1886/1886 implemented, 0 open, 53 sections, `evidenceCommit`
`d8b26ede8e9c122681798a174bcdc98d2c3dad96`), both host matches, the
p3Geography and phonePanFluidity blocks, the liveTerrainLock block with its
stability capture and the sharpness block in `historicalProofs`. Game Browser
E2E run `50175336136` on `842135c2` passed with low-end guard job
`154714080317`, Chromium job `154717557735` and Drawn river job
`154717557852`; push run `50175334178`, Deploy Kings & Cards after green tests
run `50175336160` (test build `154733854338`, wait gate `154733853890`,
Cloudflare deploy `154748760889`) and GitHub Pages mirror run `50180287440`
also passed. On the deployed `aa698db2` commit, Push run `50215383629`, Game
Browser E2E run `50215384243`, Deploy run `50215384180` and GitHub Pages mirror
run `50218804963` passed. The evidence commits after `842135c2`, including
`57e227618354139a187661e137a4b16278bd9a9d` and the final runtime-equivalence
commit after `aa698db2`, change only this proof register, `CHANGELOG.md`, the
summary index, the capture directories and proofs, the strict evidence gate
and its release tests: no shipped runtime file differs between the capture
commit and final HEAD. After the final evidence commit deploys, both hosts
report `/version.json` commit equal to final HEAD and the same runtime hash
`a622c22d`.

## 3.120.0 dynamic chunk streaming, smart unloading, unlimited camera and interactive minimap

The 3.120.0 release adds the Prompt 4 living-world streaming layer. See
`game/docs/CHUNK_STREAMING.md` for the twelve lifecycle states, predictive
prefetch, device profiles, durable retention and unload rules, resumable
builder, module worker, camera jump API and interactive minimap.

### Live capture on 805a8440 (3.120.0)

Both hosts served commit `805a8440381e8e7c05e7ff7a0869bc410d9e2372` with
version `3.120.0` during these captures. Runtime code, measured app and capture
commit are the same tree: `805a8440381e8e7c05e7ff7a0869bc410d9e2372`. The final
evidence commit only adds this proof register, the summary index, the live
artifacts, the strict gate restoration and proof tests; it does not change
shipped runtime files. After that final evidence commit deploys, both hosts
report its exact HEAD hash on `/version.json`.

The runtime-equivalence proof
`artifacts/player-session-final/runtime-equivalence-805a844.json` fetched all
**584** served package files (583 runtime files plus `/version.json`) from
both hosts: **584 / 584** matched on both hosts, with normalized runtime hash
`eb4bb55c91cf59714276e321f2b54e523f55bd633bd3bf3bf627ea3691138a92` and
identical runtime Git trees.

The durable cache is a bounded in-memory cache for the active page session
(32 payloads on low-end profiles, 96 on desktop); a page reload rebuilds land
deterministically from the seed and restores explored knowledge from the save.

P4 chunk-streaming live proofs:
`artifacts/p4-chunk-streaming/live-canonical-805a8440/proof.json` and
`artifacts/p4-chunk-streaming/live-mirror-805a8440/proof.json`.
Canonical recorded frame p95 **33.4 ms**, **7** long tasks, **247** worker jobs;
mirror recorded frame p95 **49.9 ms**, **22** long tasks, **248** worker jobs.
Both hosts traversed **295 / 227 / 522 / 454** tiles across the east, north,
west and south legs, observed **11** lifecycle states (14 canonical / 15 mirror
transitions), matched every worker checksum against the synchronous builder,
recorded **0** black and **0** white cells on every leg scan, moved **3** ahead
prefetch chunks (9 canonical / 10 mirror visual prefetches), jumped to the Crown
Keep marker from the regional minimap, clicked a local minimap tile 4.0 tiles
away, returned Home with the Home key, and reported zero page errors. The local
ignored low-end proof recorded p95 **33.4 ms**, **9** long tasks, 4385 frames, 3 ahead
chunks and 10 visual prefetches.

Six fresh live low-end player sessions on canonical
(`artifacts/player-session-final/final-p4-low-1/` through
`artifacts/player-session-final/final-p4-low-6/`):
action-window p95 **33.4 / 33.3 / 33.4 / 33.4 / 33.3 / 33.4 ms** with long tasks
**14 / 10 / 13 / 11 / 8 / 11**; explore-window p95 **49.9 / 33.5 / 50 / 50 / 50
/ 50 ms** with **2 / 1 / 1 / 1 / 1 / 2** long tasks; **0** idle long tasks in
all six runs; zero page or console errors in all six runs. Every run stayed
inside the unchanged **55 ms / 50 tasks** budget, with the same phase order,
trade purchase arithmetic and real visible controls.

P3 geography live proofs:
`artifacts/p3-geography/world-exploration-live-canonical-805a8440/exploration-proof.json`
and
`artifacts/p3-geography/world-exploration-live-mirror-805a8440/exploration-proof.json`.
Canonical recorded **313** frames, p95 **33.4 ms**, **2** pan and **5**
exploration long tasks; mirror recorded **331** frames, p95 **33.4 ms**, **0**
pan and **0** exploration long tasks. Both crossed 17 chunk boundaries,
351.5 tiles, covered 2,023 biome samples and kept exact save/reload hashes.

Phone-pan live proofs:
`artifacts/phone-pan-fluidity/live-canonical-805a8440/proof.json` and
`artifacts/phone-pan-fluidity/live-mirror-805a8440/proof.json`.
Canonical recorded **153** frames (**149** panning), p95 **50 ms**, **1** pan
and **2** exploration long tasks; mirror recorded **175** frames (**171**
panning), p95 **33.4 ms**, **2** pan and **2** exploration long tasks. Both
kept the sharp layer visible on every panning frame, **0** weak-pan frames and
219 moved tiles.

Terrain sharpness live proofs:
`artifacts/player-session-final/terrain-sharpness-live-canonical-805a8440/proof.json`
and
`artifacts/player-session-final/terrain-sharpness-live-mirror-805a8440/proof.json`.
Desktop sharpness was **5.11, 4.42, 5.79, 4.24** canonical / **5.11, 4.41,
5.86, 4.25** mirror; phone low-end sharpness was **3.32, 2.69, 4.01, 2.50** /
**3.35, 2.69, 4.04, 2.53**; phone sharp sharpness was **2.90, 1.60, 2.82, 2.37**
/ **2.94, 1.60, 2.82, 2.13**. Close reef/ice sharpness was **2.53** desktop and
**1.43** phone on both hosts; sandbank close sharpness was **2.53 / 2.53**
desktop and **1.55 / 1.54** phone. Extra seeds 7 and 99 passed river centreline
and bank checks; lattice pads were **0 / 2 / 1 / 2** (coast / river / phone
coast / phone river) on both hosts.

Terrain entity-lock live proofs:
`artifacts/player-session-final/terrain-entity-lock-live-canonical-805a8440/terrain-entity-lock.json`
and
`artifacts/player-session-final/terrain-entity-lock-live-mirror-805a8440/terrain-entity-lock.json`
(54 pairs and 14 edge-pan cases each; desktop 1440x900 DPR 1 and phone 600x900
DPR 2 at 4x CPU throttle with software canvas; zero failures and zero page
errors). Profile durations were **163948 / 328774 ms** canonical and **153299 /
289346 ms** mirror (desktop / phone). Same-tier relative drift stayed at **1.0**
CSS px and cross-tier drift at **2.05 / 2.10** CSS px, inside the unchanged
**1.6 / 4.5** CSS px budgets. Terrain shift stayed within **2.0 / 2.0** CSS px
per axis and building shift within **1.0** CSS px; minimum building score was
**0.2181 / 0.2272**; flat textureless share stayed at or below **28.38% /
26.58%** with a rise of at most **5.41 / 5.61** percentage points; dark cut-out
share stayed at or below **0.240% / 0.240%**. All 14 edge-pan conditions and
mid-pan-stop checks were true on both hosts, with 9 outside-canvas edge cases
and 14 overlay-target cases. Phone zoom-in preset 4 measured score **0.3096 /
0.3105**, share **0.4802 / 0.4822** and relative drift **0.54 / 0.51** CSS px;
interior drag measured score **0.9117 / 0.9104**, share **0.5284 / 0.5281** and
**0** drift; the settled frame measured score **0.9381 / 0.9384**, share
**0.5573 / 0.5586** and **0** drift.

Terrain stability capture on the same runtime tree:
`artifacts/player-session-final/terrain-stability-805a8440/terrain-stability.json`.
Trees stayed present at every zoom level (**625 / 739 / 560 / 104** at zoom
0.18 / 0.3 / 0.95 / 2.4); pan cache misses stayed **6 / 6 / 7**.

The committed-tree spec audit at capture source commit
`88e77a0fdbd2e87ca1b3f8b519e3bd933db10615` records source hash
`176fcbe5ad05f894ad83560f569a6bf269a77f886896c5532b284dd15e01f844`,
**1890 / 1890** implemented, **0** open, **54** sections. Full local suite on
the runtime tree passed **2185 / 2185** tests with zero failures.

CI on `805a8440`: Push run `50284860555`, Game Browser E2E run `50284861044`
(low-end guard, Chromium gameplay/Grove Atelier and Drawn river jobs all green),
Deploy Kings & Cards after green tests run `50284861236` (test/build and
Cloudflare deploy green) and GitHub Pages mirror run `50289498172` all passed.

## 3.121.0 chunk streaming audit fixes, bounded cache and phone minimap

Release `3.121.0` fixes the seven open Prompt 4 audit findings in the runtime.
Chunk records clear `activeWanted` whenever they leave the desired plan, unload
order uses true LRU age (`lastUsedFrame`) with priority tie-breaking, metadata
records are bounded per device profile (160 low-end / 260 medium / 360 desktop)
and durable payloads stay bounded (32 low-end / 96 desktop) with
persist-before-evict and rehydration from the durable cache. The chunk-store
prefetch hook reads the streamer's live plan computed every frame from the
player position, camera, zoom, view bounds, movement and live device profile.
The phone minimap keeps 44×44 CSS px toggle/home targets and a 132×132 CSS px
canvas at 600×900, `returnToSettlement` checks `TYPE.KEEP`, and
`chunk-streamer.js` is split into planning, lifecycle, cache and execution
modules behind the stable facade. Seven regression tests in
`game/tests/world/chunk-streamer-audit.test.js` cover each finding.

The pre-release live host capture ran on runtime commit
`e3c07577516821744f3f2abb67fcbdc4a90e7746` (package `3.121.0`). Both hosts
served the identical runtime tree: runtime hash
`9cd23d6e00c83c0dd954e31604fc8127a5af83d381076be36ca6804158ca825d`, **587**
runtime files plus `/version.json` = **588 / 588** served package files matched
on canonical and mirror, recorded in
`artifacts/player-session-final/runtime-equivalence-e3c0757.json`.

Live P4 streaming proofs:
`artifacts/p4-chunk-streaming/live-canonical-e3c07577/proof.json` and
`artifacts/p4-chunk-streaming/live-mirror-e3c07577/proof.json`. Canonical
recorded **4,529** frames, frame p95 **33.4 ms**, **4** long tasks, **232**
worker jobs, **255** generated chunks, **244** unloaded chunks, **244** durable
writes and **25** durable hits; mirror recorded **4,312** frames, p95
**33.4 ms**, **3** long tasks, **230** worker jobs, **253** generated chunks,
**242** unloaded chunks, **242** durable writes and **25** durable hits. Both
hosts observed **11** lifecycle states, matching worker/synchronous checksums,
zero black or white scan cells in all four travel legs (295 / 227 / 522 / 454
tiles), bounded records and durable payloads, no sticky `activeWanted` on
partial chunks, and working regional/local/home minimap controls. Phone
controls measured toggle **82×44**, home **44×44** CSS px and minimap canvas
**132×132** CSS px on both hosts.

Six fresh live low-end player sessions on canonical
(`artifacts/player-session-final/final-p4-low-1/` through
`artifacts/player-session-final/final-p4-low-6/`):
action-window p95 **33.3 / 33.3 / 33.4 / 33.3 / 33.4 / 33.3 ms** with long tasks
**10 / 7 / 15 / 9 / 13 / 13**; explore-window p95 **50 / 33.4 / 50 / 33.5 / 50
/ 50 ms** with **1 / 2 / 2 / 1 / 1 / 5** long tasks; **0** idle long tasks in
all six runs; zero page or console errors in all six runs. Every run stayed
inside the unchanged **55 ms / 50 tasks** budget, with the same phase order,
trade purchase arithmetic and real visible controls.

The 3.120.0 live blocks above (terrain entity-lock, terrain sharpness, P3
geography, phone-pan and stability on `805a8440`) remain in the index as
historical release evidence for that version and are validated against their
own served version and commit; the active 3.121.0 blocks are validated against
the served `3.121.0` host runtime on both hosts.

## 3.122.0 open trade board quote refresh

Release `3.122.0` closes the last open Prompt 4 player-facing gap in the
runtime. The trade panel's dynamic refresh signature now includes all live
quote terms, and pausing or resuming the simulation forces an immediate staged
refresh of the open board. The targeted regression test
`tests/ui/trade-quote-refresh.test.js` drives the real UI refresh path with a
minimal DOM and fails on the previous tree. The low-end player session keeps
the trade tab open through pause and performs one direct DOM audit of every
visible stored count, quote and button label without reopening the tab or
polling.

The pre-release live host capture ran on runtime commit
`9dffb90c8e94f11963c6080d92d622984ed0f217` (package `3.122.0`). Both hosts
served the identical runtime tree: runtime hash
`94d902b5de2051db3c3b11dc1bae4af053c4b744b7ef011d2f617c9ab24dfbd8`, **587**
runtime files plus `/version.json` = **588 / 588** served package files matched
on canonical and mirror, recorded in
`artifacts/player-session-final/runtime-equivalence-9dffb90.json`.

Live P4 streaming proofs:
`artifacts/p4-chunk-streaming/live-canonical-9dffb90c/proof.json` and
`artifacts/p4-chunk-streaming/live-mirror-9dffb90c/proof.json`. Canonical
recorded **4,314** frames, frame p95 **33.4 ms**, **6** long tasks, **232**
worker jobs, **255** generated chunks, **244** unloaded chunks, **244** durable
writes and **25** durable hits; mirror recorded **4,115** frames, p95
**33.4 ms**, **3** long tasks, **230** worker jobs, **253** generated chunks,
**242** unloaded chunks, **242** durable writes and **25** durable hits. Both
hosts observed **11** lifecycle states, matching worker/synchronous checksums,
zero black or white scan cells in all four travel legs (295 / 227 / 522 / 454
tiles), record counts held at the **160** low-end limit and durable payloads at
**32**, no sticky `activeWanted` flags, and working regional/local/home minimap
controls. Phone controls measured toggle **82×44**, home **44×44** CSS px and
minimap canvas **132×132** CSS px on both hosts; the minimap home button and
the Home key both returned to the keep.

Six fresh live low-end player sessions on canonical
(`artifacts/player-session-final/final-p4-low-1/` through
`artifacts/player-session-final/final-p4-low-6/`):
action-window p95 **33.3 / 33.4 / 33.4 / 33.4 / 33.3 / 33.3 ms** with long tasks
**8 / 14 / 12 / 11 / 9 / 9**; explore-window p95 **49.9 / 33.4 / 50 / 33.4 /
33.4 / 50 ms** with **1 / 1 / 1 / 1 / 1 / 2** long tasks; **0** idle long
tasks in all six runs; zero page or console errors in all six runs.
Every run stayed inside the unchanged **55 ms / 50 tasks** budget, kept the
trade panel open through pause, and compared all visible labels with the
current book in one direct DOM audit without reopening the tab or polling.

The full local suite on the final runtime tree passed **2197 / 2197** tests with
zero failures. The committed-tree spec audit at source commit
`efccd57bba00b1e3cc8b8cc082329427a01d2761` records source hash
`f522b02f7d153313be267e55bef386d74be138543b1da44f4f5e07fab6fb42cb`,
**1890 / 1890** implemented, **0** open, **54** sections. The 3.120.0 live blocks above
(terrain entity-lock, terrain sharpness, P3 geography, phone-pan and stability
on `805a8440`) remain in the index as historical release evidence for that
version and are validated against their own served version and commit. The
3.121.0 capture artifacts on `e3c07577` remain on disk as prior release
evidence. The active 3.122.0 blocks are validated against the served `3.122.0`
host runtime on both hosts.

## 3.123.0 worker failure and loading recovery

The player-perspective playtest of the deployed 3.122.0 build found two runtime
defects in `js/world/chunk-execution.js`, both fixed in 3.123.0:

- A worker `error` message left the broken worker in rotation, and
  `handleWorkerFailure` cleared a running local fallback job (`localJob =
  null`), so a forced worker crash or generation error could stall recovery
  behind a dead worker. Worker `error` messages now retire the worker through
  `handleWorkerFailure` after `failGeneration`, and the local fallback job slot
  is preserved.
- A data-only record (a prefetched visual bake with `renderWanted = false`) was
  forced into `loading` when its render was created, while the refresh loop
  only settled `loading` records that still wanted a render and were not ready,
  exempting desired anchors off screen. Such a record could stay in `loading`
  indefinitely and inflate settle waits and long tasks. `onRenderCreated` now
  enters `loading` only for render-wanted records, the refresh loop completes
  every `loading` record that has data (`render-ready`, `data-ready`,
  `render-obsolete-offscreen`), and `requestChunk({ render: false })` completes
  a loading record as `render-cancelled`.

`tests/world/chunk-streamer-recovery.test.js` adds four regression tests (two
worker failure/error tests and two loading-strand tests) that fail on the
previous tree and pass on 3.123.0. `css/tabletop-atlas.css` also moves the
centred "The Tabletop Atlas" cartouche below the view-chip row on 761–1700 px
viewports, where the map-layer picker covered the left half of the title on
desktop widths.

The new `tests/browser/p4-player-playtest.mjs` plays the deployed build as a
player in five scenarios: a full desktop playthrough (1440×900, DPR 1) and a
full throttled low-end mobile playthrough (600×900, DPR 2, 4× CPU, 70% render
scale), plus three forced worker failures — route-blocked worker
(`fail-block`), injected worker runtime error (`fail-crash`) and injected
worker generation error (`fail-error`). Full playthroughs travel far east,
north, west and south across chunk borders, zoom to the mouse cursor in and
out, retrace the trail with durable-cache hits, compare the worker checksum
with the synchronous generator, use the regional and local minimap with place,
local and home jumps, return by the Home key, and scan the canvas for black or
white cells at every step. Failure scenarios disable the worker path, travel
26 key presses east, press keys during recovery to prove the camera responds,
wait for the visible work to settle, compare a recovered chunk checksum and
capture three screenshots. The playtest enforces the 55 ms frame p95 budget on
every profile, the 50-long-task low-end budget on the throttled 4× CPU profile
and a 100-long-task desktop ceiling on the 1× profile, with zero page or
console errors.

The pre-release live host capture ran on runtime commit
`b9358be289136e7888052a24f0af8556497b4b0a` (package `3.123.0`). Both hosts
served the identical runtime tree: runtime hash
`3743e5d4283c8929a97db265a945176e6379a85522b1ab9a499ac028797462cc`, **587**
runtime files plus `/version.json` = **588 / 588** served package files matched
on canonical and mirror, recorded in
`artifacts/player-session-final/runtime-equivalence-b9358be.json`.

Player-perspective playtest on both hosts
(`artifacts/p4-playtest/live-canonical-b9358be2/` and
`artifacts/p4-playtest/live-mirror-b9358be2/`):

- **Desktop full playthrough**
  (`artifacts/p4-playtest/live-canonical-b9358be2/desktop.json`,
  `artifacts/p4-playtest/live-mirror-b9358be2/desktop.json`): 3,669 / 3,800
  frames, frame p95 **50 ms**, **23 / 13** long tasks on the 1× CPU desktop
  profile, 62 / 68 intermediate LOD frames while zooming to the cursor, zoom
  drift 0.013 / 0.013 tiles, four travel legs of 289 / 222 / 511 / 444 tiles on
  both hosts, 331 / 331 generated chunks, 325 / 324 unloaded with durable
  writes, 30 / 29 durable hits, retrace durable hits 16 / 15, worker checksum
  match, regional, place, local and home minimap jumps, home button and Home
  key return, 11 lifecycle states, 160 records and 32 durable payloads, 32
  canvas scans with zero black or white cells and 7 screenshots.
- **Throttled low-end mobile full playthrough**
  (`artifacts/p4-playtest/live-canonical-b9358be2/mobile-low.json`,
  `artifacts/p4-playtest/live-mirror-b9358be2/mobile-low.json`; 600×900, DPR 2,
  4× CPU, 70% render scale): 4,126 / 4,138 frames, frame p95 **50 ms**,
  **12 / 17** long tasks (inside the 50-task low-end budget), 69 / 116
  intermediate LOD frames, zoom drift 0.017 / 0.016 tiles, travel legs
  295 / 227 / 522 / 454 tiles, 224 / 223 worker jobs, 247 / 246 generated
  chunks, 230 / 228 unloaded with durable writes, 19 / 18 durable hits, retrace
  durable hits 2 / 2, worker checksum match, phone minimap controls of
  82×44 / 44×44 / 132×132 CSS px with region, place, local and home jumps, Home
  key return, 11 lifecycle states, 160 records and 32 durable payloads, 32
  canvas scans with zero black or white cells and 9 screenshots.
- **Forced worker failures**: route-blocked worker
  (`artifacts/p4-playtest/live-canonical-b9358be2/fail-block.json`,
  `artifacts/p4-playtest/live-mirror-b9358be2/fail-block.json`; desktop profile)
  settled after 11.9 / 10.3 s with 0 jobs dispatched, 59 / 59 chunks generated
  by the local builder, 44 / 44 tiles of camera travel during recovery and
  frame p95 33.4 ms with 0 long tasks; injected worker runtime error
  (`artifacts/p4-playtest/live-canonical-b9358be2/fail-crash.json`,
  `artifacts/p4-playtest/live-mirror-b9358be2/fail-crash.json`; mobile profile)
  recorded 1 failure and 1 recovery, retired the worker, generated 34 / 33
  chunks locally, settled after 30.7 / 31.4 s with 45 / 45 tiles of camera
  travel, frame p95 33.4 ms and 3 / 1 long tasks; injected worker generation
  error (`artifacts/p4-playtest/live-canonical-b9358be2/fail-error.json`,
  `artifacts/p4-playtest/live-mirror-b9358be2/fail-error.json`; mobile profile)
  recorded 1 failure and 1 recovery, retired the worker after its first error
  (1 job), generated 34 / 35 chunks locally, settled after 32.2 / 30.5 s with
  45 / 45 tiles of camera travel, frame p95 33.3 ms and 2 / 1 long tasks.
  Every failure scenario finished with zero `queued`, `generating`, `loading`
  or `failed-recoverable` chunks, a matching recovered chunk checksum, zero
  black or white scan cells and 3 screenshots.

Live P4 streaming proofs:
`artifacts/p4-chunk-streaming/live-canonical-b9358be2/proof.json` and
`artifacts/p4-chunk-streaming/live-mirror-b9358be2/proof.json`. Canonical
recorded **4,432** frames, frame p95 **33.4 ms**, **2** long tasks, **229**
worker jobs, **252** generated chunks, **241** unloaded chunks, **241** durable
writes and **25** durable hits; mirror recorded **4,541** frames, p95
**33.4 ms**, **11** long tasks, **228** worker jobs, **251** generated chunks,
**240** unloaded chunks, **240** durable writes and **25** durable hits. Both
hosts observed **11** lifecycle states, matching worker/synchronous checksums,
zero black or white scan cells in all four travel legs (295 / 227 / 522 / 454
tiles), record counts held at the **160** low-end limit and durable payloads at
**32**, no sticky `activeWanted` flags, and working regional/local/home minimap
controls. Phone controls measured toggle **82×44**, home **44×44** CSS px and
minimap canvas **132×132** CSS px on both hosts; the minimap home button and
the Home key both returned to the keep.

Six fresh live low-end player sessions on canonical
(`artifacts/player-session-final/final-p4-low-1/` through
`artifacts/player-session-final/final-p4-low-6/`): action-window p95
**33.4 / 33.4 / 33.4 / 33.4 / 33.4 / 33.4 ms** with long tasks **15 / 14 / 14 /
11 / 10 / 14**; explore-window p95 **50 / 50 / 50 / 50 / 50 / 50.1 ms** with
**3 / 1 / 3 / 2 / 2 / 7** long tasks; **0** idle long tasks in all six runs;
zero page or console errors in all six runs. Every run stayed inside the
unchanged **55 ms / 50 tasks** budget, bought 5 units for 19 gold on the open
trade board, and kept its recorded phase order.

The full local suite on the final runtime tree passed **2212 / 2212** tests with
zero failures. The committed-tree spec audit at source commit
`525cb276e8fc4acdbf84d96447df0c99751b9f77` records source hash
`f1d4564f1d5dccb922e3665336ed4b7fed2e4cb54a270bcb941b2510d58f656e`, **1890 / 1890**
implemented, **0** open, **54** sections. The earlier live blocks above
(3.120.0 terrain, 3.121.0 and 3.122.0 streaming and session evidence) remain in
the index as historical release evidence for their own versions and commits;
the active 3.123.0 blocks are validated against the served `3.123.0` host
runtime on both hosts.

## 3.124.0 worker-pool teardown, loading invariant and scenario stills

Three audit defects from 3.123.0 are fixed without gameplay changes.
`handleWorkerFailure` in `js/world/chunk-execution.js` now calls
`terminateWorkers()` and fails every job still in flight, so a failure in a
multi-worker pool leaves `snapshot().workers` empty while `workersDisabled` is
true and both in-flight chunks retry on the local builder; a 2-worker pool with
one erroring worker pins this. The `loading` refresh loop is exhaustive: a
payload-less loading record is parked as durable metadata, a ready or resident
bake and a cancelled render wait complete the load, an off-screen or
never-surveyed record stops waiting for its bake, and only a visible chunk
whose bake is still in progress stays in `loading` until `onRenderReady` or
until the camera leaves; the loop comment states exactly that guarantee and two
tests pin it. The player playtest (`tests/browser/p4-player-playtest.mjs`) now
writes its realm still as the scenario name plus -01-realm.png, so the failure scenarios
no longer overwrite the desktop-01-realm.png still or the mobile-01-realm.png still, and the
evidence gate requires each scenario's own realm still and unique screenshot
names across scenarios.

Regression coverage lives in `tests/world/chunk-streamer-recovery.test.js`
(seven tests: the two 3.123.0 worker-recovery cases, the two 3.123.0 loading
cases, the two-worker pool teardown, the visible loading bake wait and the
payload-less loading exit).

The final live capture ran on runtime commit
`04c7bfc1bf72fb09725be37d3736257d624b6ceb` (package `3.124.0`). Both hosts
served the identical runtime tree: runtime hash
`f87b9b23afb28c496ef45caf7223e34ba3a4b80a6b1b3cfed5d06554f8436f4e`, **587**
runtime files plus `/version.json` = **588 / 588** served package files matched
on canonical and mirror, recorded in
`artifacts/player-session-final/runtime-equivalence-04c7bfc1.json`.

Player-perspective playtest on both hosts
(`artifacts/p4-playtest/live-canonical-04c7bfc1/` and
`artifacts/p4-playtest/live-mirror-04c7bfc1/`), with each scenario's own realm
still (scenario name plus -01-realm.png) so no scenario overwrites another:

- **Desktop full playthrough**
  (`artifacts/p4-playtest/live-canonical-04c7bfc1/desktop.json`,
  `artifacts/p4-playtest/live-mirror-04c7bfc1/desktop.json`): 3,982 / 3,620
  frames, frame p95 **50 ms**, **12 / 26** long tasks on the 1× CPU desktop
  profile, 65 / 58 intermediate LOD frames while zooming to the cursor, travel
  legs 289 / 222 / 511 / 444 tiles on both hosts, 331 / 329 generated chunks,
  324 / 323 unloaded with durable writes, 29 / 30 durable hits, retrace
  durable hits 16 / 16, worker checksum match, 11 lifecycle states, 160
  records and 32 durable payloads, Home key and home button return, 32 clean
  canvas scans with zero black or white cells and 7 screenshots.
- **Throttled low-end mobile full playthrough**
  (`artifacts/p4-playtest/live-canonical-04c7bfc1/mobile-low.json`,
  `artifacts/p4-playtest/live-mirror-04c7bfc1/mobile-low.json`; 600×900, DPR 2,
  4× CPU, 70% render scale): 4,426 / 4,304 frames, frame p95 **50 ms**,
  **7 / 18** long tasks inside the 50-task low-end budget, 108 / 66
  intermediate LOD frames, travel legs 295 / 227 / 522 / 454 tiles, 227 / 226
  worker jobs, 250 / 249 generated chunks, 233 / 231 unloaded with durable
  writes, 19 / 18 durable hits, retrace durable hits 3 / 1, worker checksum
  match, phone minimap controls of 82×44 / 44×44 / 132×132 CSS px, 11
  lifecycle states, 160 records and 32 durable payloads, 32 clean canvas scans
  with zero black or white cells and 9 screenshots.
- **Forced worker failures**: route-blocked worker
  (`artifacts/p4-playtest/live-canonical-04c7bfc1/fail-block.json`,
  `artifacts/p4-playtest/live-mirror-04c7bfc1/fail-block.json`) settled after
  9.1 / 10.2 s with 0 jobs dispatched, 59 / 59 chunks generated by the local
  builder, 44 / 44 tiles of camera travel during recovery and frame p95
  33.4 ms with 0 long tasks; injected worker runtime error
  (`artifacts/p4-playtest/live-canonical-04c7bfc1/fail-crash.json`,
  `artifacts/p4-playtest/live-mirror-04c7bfc1/fail-crash.json`) recorded 1
  failure and 1 recovery, retired the worker after its first job (1 job),
  generated 33 / 34 chunks locally, settled after 31.1 / 30.7 s with 45 / 45
  tiles of camera travel, frame p95 33.4 ms and 2 / 3 long tasks; injected
  worker generation error (the `artifacts/p4-playtest/live-canonical-04c7bfc1/fail-error.json`
  and `artifacts/p4-playtest/live-mirror-04c7bfc1/fail-error.json` proofs)
  recorded 1 failure and 1 recovery, retired the worker after its first error
  (1 job), generated 35 / 34 chunks locally, settled after 32.4 / 30.0 s with
  45 / 45 tiles of camera travel, frame p95 33.4 ms and 1 / 4 long tasks.
  Every failure scenario finished with zero `queued`, `generating`, `loading`
  or `failed-recoverable` chunks, a matching recovered chunk checksum, zero
  black or white scan cells and 3 screenshots. The failure realm stills are
  fail-block-01-realm.png, fail-crash-01-realm.png and fail-error-01-realm.png
  in each capture directory, separate from desktop-01-realm.png and
  mobile-low-01-realm.png.

Live P4 streaming proofs:
`artifacts/p4-chunk-streaming/live-canonical-04c7bfc1/proof.json` and
`artifacts/p4-chunk-streaming/live-mirror-04c7bfc1/proof.json`. Canonical
recorded **4,443** frames, frame p95 **33.4 ms**, **5** long tasks, **229**
worker jobs, **252** generated chunks, **241** unloaded chunks, **241** durable
writes and **25** durable hits; mirror recorded **3,566** frames, p95
**50 ms**, **21** long tasks, **228** worker jobs, **251** generated chunks,
**240** unloaded chunks, **240** durable writes and **25** durable hits. Both
hosts observed **11** lifecycle states, matching worker/synchronous checksums,
zero black or white scan cells in all four travel legs (295 / 227 / 522 / 454
tiles), record counts held at the **160** low-end limit and durable payloads at
**32**, and working regional/local/home minimap controls; phone controls
measured toggle **82×44**, home **44×44** and minimap canvas **132×132** CSS px
on both hosts.

Six fresh live low-end player sessions on canonical
(`artifacts/player-session-final/final-p4-low-1/` through
`artifacts/player-session-final/final-p4-low-6/`): action-window p95
**33.4 / 50 / 33.4 / 33.4 / 33.4 / 33.4 ms** with long tasks **20 / 20 / 17 /
10 / 14 / 10**; explore-window p95 **50 / 50.1 / 50.1 / 49.9 / 50 / 50 ms**
with **1 / 2 / 6 / 3 / 1 / 1** long tasks; **0** idle long tasks in all six
runs; zero page or console errors in all six runs. Every run stayed inside the
unchanged **55 ms / 50 tasks** budget, bought 5 units for 19 gold on the open
trade board, and kept its recorded phase order.

The full local suite on the final tree passed **2217 / 2217** tests with zero
failures. The committed-tree spec audit at source commit
`9818420daa155fed3ef63aa86bff6b09c7a43948` records source hash
`adc74fd4b01058c8b9b69459d95f10b9f839eb24f2470ebab0df9829f355673c`, **1890 / 1890**
implemented, **0** open, **54** sections. The earlier live blocks above
(3.120.0 terrain, 3.121.0 to 3.123.0 streaming, playtest and session evidence)
remain in the index as historical release evidence for their own versions and
commits; the active 3.124.0 blocks are validated against the served `3.124.0`
host runtime on both hosts. Visual review of the recorded 3.124.0 desktop and
mobile-low screenshots from both hosts found the HUD, side bars, legend,
cartouche, minimap controls, event cards and failure-recovery views readable
with no clipped or hidden controls and no black or white tiles; the explored
far corridor renders as the soft far-tier bake against the dark unexplored
field, with a visible soft/sharp seam where a far chunk neighbours a crisp
one, and the parchment charted area shows contour lines.

## 3.125.0 pool init failure, durable-hit ordering and single teardown path

Small cleanups from the 3.124.0 audit tighten the worker-pool and loading
invariants in `js/world/chunk-execution.js` without gameplay changes or
observable behavior change:

- The durable-hit request path records the generated payload before the record
  enters `loading` (`recordChunkSummary` runs before the `durable-hit`
  transition in the same synchronous block), so the refresh-loop comment that
  every request path records the payload before a record enters `loading` is
  literally true.
- `createWorkerPool` checks `workersDisabled` before each worker, stops after an
  init failure and never resets `workersDisabled` once a failure has disabled
  the pool. A worker whose init `postMessage` throws therefore leaves zero live
  workers with `workersDisabled` true, and the pool does not create a second
  worker after the failure.
- `handleWorkerFailure` keeps a single teardown path: the redundant in-flight
  job block is removed, and the teardown loop fails every worker job into
  `failed-recoverable` exactly once.

Two regression tests in `tests/world/chunk-streamer-recovery.test.js` pin the
new guarantees. On the 3.124.0 tree the init-failure test fails ("an init
failure must disable the worker pool": actual false, expected true) and the
durable-hit ordering test fails ("the generated payload must be recorded before
the record enters loading": actual null). Both pass on 3.125.0, and the file
holds nine tests.

Commits for this release: the **source-fix commit** is
`2fe540c14075d94747e958a766ac67bef089436f` (`game/js/world/chunk-execution.js`,
the regression tests, the versioned manifest and the working-tree spec audit);
the **runtime commit** (the last commit that changed a shipped file) is also the
**measured app commit**, `65c4ba23f32f67afeaf9c3b97f9b2b93b3adb1ad`, the
committed-tree spec-coverage commit whose tree both hosts served and every live
capture below loaded, because re-stamping the shipped generated coverage record
`game/js/generated/spec-coverage.js` changed the runtime hash; the **evidence
commit** is `105478c8264ed071ae172b97c7a706b94799cfc4`, which adds the live
captures, `artifacts/player-session-final/summary.json`, the runtime-equivalence
artifact and the strict gate restore; proof-register commit
`290cae194e96f2bef593ff11b282af5cc9cbc3b7` adds only these live verification
paragraphs. The runtime, measured, evidence and proof-register commits share one
runtime tree. `summary.json.runtimeCodeCommit` and
`runtimeEquivalence.runtimeCodeCommit` name `65c4ba23`, while its
`evidenceCommit`/`auditRecordCommit` fields are the spec-audit anchor
(`2fe540c1` for 3.125.0), as checked by the gate.

Both hosts served package `3.125.0` at the measured app commit with runtime hash
`a8545f4c035ecdde13cc1783812fd0f04c5100e5865a4ca707e0f038e683b640`: **587**
runtime files plus `/version.json` = **588 / 588** served package files matched
on canonical and mirror, recorded in
`artifacts/player-session-final/runtime-equivalence-65c4ba23.json`.

Player-perspective playtest on both hosts
(`artifacts/p4-playtest/live-canonical-65c4ba23/` and
`artifacts/p4-playtest/live-mirror-65c4ba23/`):

- **Desktop full playthrough**
  (`artifacts/p4-playtest/live-canonical-65c4ba23/desktop.json`,
  `artifacts/p4-playtest/live-mirror-65c4ba23/desktop.json`): 3,788 / 3,959
  frames, frame p95 **50 ms**, **22 / 34** long tasks on the 1× CPU desktop
  profile, 68 / 51 intermediate LOD frames while zooming to the cursor, travel
  legs 289 / 222 / 511 / 444 tiles on both hosts, 284 / 281 worker jobs,
  331 / 328 generated chunks, 325 / 322 unloaded with durable writes,
  30 / 30 durable hits, retrace durable hits 16 / 16, worker checksum match,
  11 lifecycle states, 160 records and 32 durable payloads, Home key and home
  button return, 32 clean canvas scans with zero black or white cells and 7
  screenshots.
- **Throttled low-end mobile full playthrough**
  (`artifacts/p4-playtest/live-canonical-65c4ba23/mobile-low.json`,
  `artifacts/p4-playtest/live-mirror-65c4ba23/mobile-low.json`; 600×900, DPR 2,
  4× CPU, 70% render scale): 4,076 / 3,922 frames, frame p95 **50 / 33.4 ms**,
  **13 / 6** long tasks inside the 50-task low-end budget, 67 / 68
  intermediate LOD frames, travel legs 295 / 227 / 522 / 454 tiles, 227 / 226
  worker jobs, 250 / 249 generated chunks, 233 / 231 unloaded with durable
  writes, 19 / 18 durable hits, retrace durable hits 3 / 2, worker checksum
  match, phone minimap controls of 82×44 / 44×44 / 132×132 CSS px, 11
  lifecycle states, 160 records and 32 durable payloads, 32 clean canvas scans
  with zero black or white cells and 9 screenshots.
- **Forced worker failures**: route-blocked worker
  (`artifacts/p4-playtest/live-canonical-65c4ba23/fail-block.json`,
  `artifacts/p4-playtest/live-mirror-65c4ba23/fail-block.json`) settled after
  11.3 / 13.3 s with 0 jobs dispatched, 59 / 56 chunks generated by the local
  builder, 23 / 20 unloaded with durable writes, 44 / 44 tiles of camera travel
  during recovery and frame p95 33.4 ms with 0 / 1 long tasks; injected worker
  runtime error (`artifacts/p4-playtest/live-canonical-65c4ba23/fail-crash.json`,
  `artifacts/p4-playtest/live-mirror-65c4ba23/fail-crash.json`) recorded 1
  failure and 1 recovery, retired the worker after its first job (1 job),
  generated 35 / 45 chunks locally, settled after 28.0 / 29.7 s with 45 / 45
  tiles of camera travel, frame p95 33.4 ms and 6 / 13 long tasks (the mirror
  run saved 9 chunks as durable during its longer recovery; canonical 0);
  injected worker generation error (the
  `artifacts/p4-playtest/live-canonical-65c4ba23/fail-error.json` and
  `artifacts/p4-playtest/live-mirror-65c4ba23/fail-error.json` proofs) recorded
  1 failure and 1 recovery after one job, generated 33 / 34 chunks locally,
  settled after 26.2 / 30.0 s with 45 / 45 tiles of camera travel, frame p95
  33.4 / 49.9 ms and 3 / 5 long tasks. Every failure scenario finished with
  zero `queued`, `generating`, `loading` or `failed-recoverable` chunks, a
  matching recovered chunk checksum, zero black or white scan cells and 3
  screenshots. The scenario realm stills are fail-block-01-realm.png,
  fail-crash-01-realm.png and fail-error-01-realm.png, separate from
  desktop-01-realm.png and mobile-low-01-realm.png.

Live P4 streaming proofs:
`artifacts/p4-chunk-streaming/live-canonical-65c4ba23/proof.json` and
`artifacts/p4-chunk-streaming/live-mirror-65c4ba23/proof.json`. Canonical
recorded **3,801** frames, frame p95 **50 ms**, **9** long tasks, **231**
worker jobs, **254** generated chunks, **243** unloaded chunks, **243** durable
writes and **25** durable hits; mirror recorded **4,174** frames, p95
**49.9 ms**, **12** long tasks, **230** worker jobs, **253** generated chunks,
**243** unloaded chunks, **243** durable writes and **26** durable hits. Both
hosts observed **11** lifecycle states, matching worker/synchronous checksums,
clean final canvas scans with zero black or white cells, 295 / 227 / 522 / 454
travelled tiles, record counts held at the **160** low-end limit and durable
payloads at **32**, and working regional/local/home minimap controls; phone
controls measured toggle **82×44**, home **44×44** and minimap canvas **132×132**
CSS px on both hosts.

Six fresh live low-end player sessions on canonical
(`artifacts/player-session-final/final-p4-low-1/` through
`artifacts/player-session-final/final-p4-low-6/`): action-window p95
**50 / 33.4 / 33.4 / 33.4 / 33.4 / 33.4 ms** with long tasks **21 / 17 / 13 /
16 / 15 / 11**; explore-window p95 **50.1 / 50.1 / 49.9 / 50 / 49.9 / 50 ms**
with **3 / 3 / 1 / 2 / 1 / 1** long tasks; **0** idle long tasks in all six
runs; zero page or console errors in all six runs. Every run stayed inside the
unchanged **55 ms / 50 tasks** budget, bought 5 units for 19 gold on the open
trade board, and kept its recorded phase order.

The full local suite on the final tree passed **2219 / 2219** tests with zero
failures (syntax and relative imports: 295 source files). The committed-tree
spec audit at runtime commit `2fe540c14075d94747e958a766ac67bef089436f` records
source hash `d04e2e7b9b8cf48653b01a5cbb9470c15f4d036f45c4942e853bd9b2f7a59d2e`,
**1890 / 1890** implemented, **0** open, **54** sections. The earlier live
blocks above (3.120.0 terrain, 3.121.0 to 3.124.0 streaming, playtest and
session evidence) remain in the index as historical release evidence for their
own versions and commits; the active 3.125.0 blocks are validated against the
served `3.125.0` host runtime on both hosts. Visual review of the fresh 3.125.0
desktop and mobile-low screenshots from both hosts found the world view, HUD,
side bars, legend, cartouche, minimap controls, event cards and failure-recovery
views readable with no clipped or hidden controls and no black or white tiles;
the explored far corridor shows the soft far-tier bake against the dark
unexplored field with a visible soft/sharp seam where a far chunk neighbours a
crisp one, and the parchment charted area shows contour lines.

## 3.126.0 worker factory failure exit and 3.125.0 commit-role correction

The 3.125.0 audit found one remaining hole in the "a failed worker disables the
whole pool" guarantee. In `js/world/chunk-execution.js` the two early `return`
exits of `createWorkerPool` (a throwing `workerFactory` or an empty worker)
skipped the trailing `terminateWorkers()`, so a construction failure on a later
worker left the workers created before it alive. Both exits now `break` out of
the construction loop, so the single trailing
`if (workersDisabled) terminateWorkers()` retires every worker created so far
and no further worker is built after the failure. The new regression test "a
worker factory failure disables the pool and terminates every worker created
before it" in `tests/world/chunk-streamer-recovery.test.js` builds a
three-worker pool whose second construction throws and asserts `workersDisabled`
true, zero workers in the pool snapshot, created indexes 0 and 1 only, the
first worker terminated once, zero dispatched jobs and local-builder recovery of
the queued chunk. It fails on the 3.125.0 tree (the snapshot kept one live
worker). The file now holds ten tests.

The audit also showed that the 3.125.0 commit-role paragraphs named the code
change commit `2fe540c14075d94747e958a766ac67bef089436f` as the runtime commit,
but the committed-tree spec coverage commit
`65c4ba23f32f67afeaf9c3b97f9b2b93b3adb1ad` changed a shipped file
(`js/generated/spec-coverage.js`), so the normalized runtime hash
`a8545f4c035ecdde13cc1783812fd0f04c5100e5865a4ca707e0f038e683b640` belongs to
`65c4ba23` and matches `summary.json.runtimeCodeCommit`. The proof-register
commit corrects the 3.125.0 paragraphs in `CHANGELOG.md`,
`docs/CHUNK_STREAMING.md` and this file to name `65c4ba23` as the 3.125.0
runtime and measured app commit and `2fe540c1` as the 3.125.0 source-fix
commit. The `evidenceCommit`/`auditRecordCommit` fields in
`artifacts/player-session-final/summary.json` are the spec-audit anchor checked
by the gate; the 3.125.0 evidence commit is
`105478c8264ed071ae172b97c7a706b94799cfc4` (proof register `290cae19`), and the
3.126.0 live capture, evidence commit and commit roles follow here.

Commits for 3.126.0: the **source-fix commit** is
`066b4bb58e15a55f71f65ba015c7e7540928608b`; the **runtime commit** is also the
**measured app commit**, `b32bd3d8c6e4b8ecde57b819d0fd8c8ac34fa158` (the
committed-tree spec-coverage commit whose tree both hosts served and every live
capture below loaded; `summary.json.runtimeCodeCommit` and
`runtimeEquivalence.runtimeCodeCommit` name it); the **evidence commit** is
`ade30a0f443a394969d683c90ad698bcfdfb88f3`, which adds the live captures,
`artifacts/player-session-final/summary.json`, the runtime-equivalence artifact
and the strict gate restore; and this proof-register commit adds only these
live verification paragraphs and the 3.125.0 wording correction. The runtime,
measured, evidence and proof-register commits share one runtime tree.

Both hosts served package `3.126.0` at the runtime commit with runtime hash
`76266b530fac29b060be33d986f84b8d9892b594a299ee6ac9e92c19d292cf0f`: **587**
runtime files plus `/version.json` = **588 / 588** served package files matched
on canonical and mirror, recorded in
`artifacts/player-session-final/runtime-equivalence-b32bd3d8.json`.

Player-perspective playtest on both hosts
(`artifacts/p4-playtest/live-canonical-b32bd3d8/` and
`artifacts/p4-playtest/live-mirror-b32bd3d8/`):

- **Desktop full playthrough**
  (`artifacts/p4-playtest/live-canonical-b32bd3d8/desktop.json`,
  `artifacts/p4-playtest/live-mirror-b32bd3d8/desktop.json`): 3,994 / 3,669
  frames, frame p95 **50 / 50 ms**, **6 / 23** long tasks on the 1× CPU desktop
  profile, 72 / 70 intermediate LOD frames while zooming to the cursor, travel
  legs 289 / 222 / 511 / 444 tiles on both hosts, 281 / 284 worker jobs,
  328 / 331 generated chunks, 322 / 325 unloaded with durable writes,
  30 / 29 durable hits, retrace durable hits 16 / 15, worker checksum match,
  11 lifecycle states, 160 records and 32 durable payloads, Home key and home
  button return, 32 clean canvas scans with zero black or white cells and 7
  screenshots.
- **Throttled low-end mobile full playthrough**
  (`artifacts/p4-playtest/live-canonical-b32bd3d8/mobile-low.json`,
  `artifacts/p4-playtest/live-mirror-b32bd3d8/mobile-low.json`; 600×900, DPR 2,
  4× CPU, 70% render scale): 4,289 / 4,176 frames, frame p95 **33.4 / 33.4 ms**,
  **6 / 5** long tasks inside the 50-task low-end budget, 70 / 73 intermediate
  LOD frames, travel legs 295 / 227 / 522 / 454 tiles, 227 / 227 worker jobs,
  250 / 250 generated chunks, 233 / 233 unloaded with durable writes,
  19 / 19 durable hits, retrace durable hits 3 / 2, worker checksum match, phone
  minimap controls of 82×44 / 44×44 / 132×132 CSS px, 11 lifecycle states, 160
  records and 32 durable payloads, 32 clean canvas scans with zero black or
  white cells and 9 screenshots.
- **Forced worker failures**: route-blocked worker
  (`artifacts/p4-playtest/live-canonical-b32bd3d8/fail-block.json`,
  `artifacts/p4-playtest/live-mirror-b32bd3d8/fail-block.json`) settled after
  6.6 / 7.4 s with 0 jobs dispatched, 60 / 60 chunks generated by the local
  builder, 24 / 24 unloaded with durable writes, 44 / 44 tiles of camera travel
  during recovery and frame p95 33.4 ms with 0 / 0 long tasks; injected worker
  runtime error (`artifacts/p4-playtest/live-canonical-b32bd3d8/fail-crash.json`,
  `artifacts/p4-playtest/live-mirror-b32bd3d8/fail-crash.json`) recorded 1
  failure and 1 recovery, retired the worker after its first job (1 job),
  generated 33 / 35 chunks locally, settled after 31.4 / 30.5 s with 45 / 45
  tiles of camera travel, frame p95 33.3 / 33.4 ms and 1 / 0 long tasks;
  injected worker generation error (the
  `artifacts/p4-playtest/live-canonical-b32bd3d8/fail-error.json` and
  `artifacts/p4-playtest/live-mirror-b32bd3d8/fail-error.json` proofs) recorded
  1 failure and 1 recovery after one job, generated 33 / 33 chunks locally,
  settled after 30.2 / 34.5 s with 45 / 45 tiles of camera travel, frame p95
  33.4 / 50 ms and 2 / 5 long tasks. Every failure scenario finished with zero
  `queued`, `generating`, `loading` or `failed-recoverable` chunks, a matching
  recovered chunk checksum, zero black or white scan cells and 3 screenshots.
  The scenario realm stills are fail-block-01-realm.png, fail-crash-01-realm.png
  and fail-error-01-realm.png, separate from desktop-01-realm.png and
  mobile-low-01-realm.png.

Live P4 streaming proofs:
`artifacts/p4-chunk-streaming/live-canonical-b32bd3d8/proof.json` and
`artifacts/p4-chunk-streaming/live-mirror-b32bd3d8/proof.json`. Canonical
recorded **4,480** frames, frame p95 **33.4 ms**, **10** long tasks, **232**
worker jobs, **255** generated chunks, **244** unloaded chunks, **244** durable
writes and **25** durable hits; mirror recorded **3,873** frames, p95 **50 ms**,
**20** long tasks, **233** worker jobs, **256** generated chunks, **245**
unloaded chunks, **245** durable writes and **25** durable hits. Both hosts
observed **11** lifecycle states, matching worker/synchronous checksums, clean
final canvas scans with zero black or white cells, 295 / 227 / 522 / 454
travelled tiles, record counts held at the **160** low-end limit and durable
payloads at **32**, and working regional/local/home minimap controls; phone
controls measured toggle **82×44**, home **44×44** and minimap canvas **132×132**
CSS px on both hosts.

Six fresh live low-end player sessions on canonical
(`artifacts/player-session-final/final-p4-low-1/` through
`artifacts/player-session-final/final-p4-low-6/`): action-window p95
**49.9 / 33.4 / 33.5 / 33.4 / 50 / 33.4 ms** with long tasks **20 / 20 / 25 /
15 / 39 / 23**; explore-window p95 **50.1 / 50 / 50 / 50 / 50 / 50 ms** with
**3 / 4 / 4 / 2 / 4 / 2** long tasks; **0** idle long tasks in all six runs;
zero page or console errors in all six runs. Every run stayed inside the
unchanged **55 ms / 50 tasks** budget, bought 5 units for 19 gold on the open
trade board, and kept its recorded phase order.

The full local suite on the final tree passed **2220 / 2220** tests with zero
failures (syntax and relative imports: 295 source files). The committed-tree
spec audit at source-fix commit `066b4bb58e15a55f71f65ba015c7e7540928608b`
records source hash
`72dbc1a7fe9b26d7aaf7f7aef842e1d65ab1f9bc4e9bda8e64edfa402080d618`,
**1890 / 1890** implemented, **0** open, **54** sections. The earlier live blocks
above (3.120.0 terrain, 3.121.0 to 3.125.0 streaming, playtest and session
evidence) remain in the index as historical release evidence for their own
versions and commits; the active 3.126.0 blocks are validated against the served
`3.126.0` host runtime on both hosts. Visual review of the fresh 3.126.0 desktop
and mobile-low screenshots from both hosts found the world view, HUD, side
bars, legend, cartouche, minimap controls and event cards readable with no
clipped or hidden controls and no black or white tiles; the explored far
corridor shows the soft far-tier bake against the dark unexplored field with a
visible soft/sharp seam where a far chunk neighbours a crisp one, and the
parchment charted area shows contour lines.


## 3.127.0 durable chunk persistence, save integrity and 3.127.0 live verification

Prompt 5 ships schema **18**: every save carries a `snapshot.world` envelope and
a subordinate IndexedDB chunk store (`kings-and-cards-chunks`) mirrors compact
per-chunk delta records beneath it, while the existing save snapshot stays the
one central authority. `js/world/world-envelope.js` derives a global `worldId`
from seed, terrain version, generator version, the original finite region and
world options, indexes discovery plus tile-keyed deltas, hashes every chunk
with a keyed checksum, validates counts/identity and migrates schema-17 saves
without regenerating the old finite region. `js/world/chunk-persistence.js`
runs a two-phase staged write with atomic commit, restart rollback/roll-forward,
dedupe, per-chunk checksum reuse, quarantine of corrupt records (capped at 32),
orphan pruning, quota cleanup/retry, storage monitoring and a memory fallback
driver. `js/app/main.js` wires save/load, a 120 s periodic autosave, a 3.5 s
unload batch and immediate saves on road survey, special-biome change, manual
save, `pagehide` and a hidden tab; automatic saves wait for a 3 s quiet moment
after the last player input so held pans never pay for a save inside a frame.

The single audit pass found three worthwhile fixes, applied before the live
capture: the indexed chunk cap is **12,288** (the 8,192 explored frontier cap
plus 4,096 headroom) so a realm at the full frontier plus the legacy finite
region saves, migrates and loads (regression in the limit test); delta
extractors follow the real serializer shapes (water works ids, water flood and
history events by tile, active expedition placed through its `siteId`; lake
levels stay in the snapshot water block keyed by hydrology id, and
coordinate-less timeline/log entries stay in the chronicle); and invalid records
are never listed as committed chunk keys. `docs/CHUNK_PERSISTENCE.md` states
these limits and that the snapshot ledgers populate gameplay state on restore
while the store mirrors validated records.

Commits for 3.127.0: the final **source-fix commit** is
`19f5252a220603b6b87a70fe7f77463982dd975a` (chunk cap, real ledger deltas,
valid-only keys, docs and working-tree spec audit; the initial feature commit
`7af31029` and the autosave/E2E fixes precede it); the **runtime commit** is
also the **measured app commit**,
`d17d8f2ddd656981036cc331d6dd37086f31a5b9` (the committed-tree spec-coverage
commit whose re-stamped `js/generated/spec-coverage.js` both hosts served and
every live capture loaded; `summary.json.runtimeCodeCommit` and
`runtimeEquivalence.runtimeCodeCommit` name it); the **evidence commit** is
`890b6a15a74ddad2ff5685cc76941d3a1bed9136`, which adds the live captures,
`artifacts/player-session-final/summary.json`, the runtime-equivalence artifact
and the strict gate restore; and this proof-register commit adds only these
verification paragraphs. The runtime, measured, evidence and proof-register
commits share one runtime tree. The `evidenceCommit`/`auditRecordCommit` fields
in `artifacts/player-session-final/summary.json` name the spec-audit anchor
`19f5252a` checked by the gate.

Both hosts served package `3.127.0` at the runtime commit with runtime hash
`8ccba1d29e6ec1e5e9b29144a372ed53d2a2eb51bd1dee21448b9fcc3c17ee5f`: **589**
runtime files plus `/version.json` = **590 / 590** served package files matched
on canonical and mirror, recorded in
`artifacts/player-session-final/runtime-equivalence-d17d8f2d.json`.

Player-perspective playtest on both hosts
(`artifacts/p4-playtest/live-canonical-d17d8f2d/` and
`artifacts/p4-playtest/live-mirror-d17d8f2d/`):

- **Desktop full playthrough**
  (`artifacts/p4-playtest/live-canonical-d17d8f2d/desktop.json`,
  `artifacts/p4-playtest/live-mirror-d17d8f2d/desktop.json`): 3,829 / 3,890
  frames, frame p95 **50 / 50 ms** with **24 / 20** long tasks on the 1x CPU
  desktop profile (100-task ceiling), 69 / 69 intermediate LOD frames, legs
  289 / 222 / 511 / 444 tiles, 282 / 284 worker jobs, 329 / 331 generated
  chunks, 323 / 324 unloaded with durable writes, 29 / 29 durable hits, retrace
  durable hits 15 / 15, matching worker checksums, 11 lifecycle states, 32
  clean canvas scans with zero black or white cells and 7 screenshots.
- **Throttled low-end mobile full playthrough**
  (`artifacts/p4-playtest/live-canonical-d17d8f2d/mobile-low.json`,
  `artifacts/p4-playtest/live-mirror-d17d8f2d/mobile-low.json`): 4,291 / 4,237
  frames, frame p95 **50 / 33.4 ms** with **8 / 10** long tasks inside the
  50-task low-end budget, 109 / 74 intermediate LOD frames, legs
  295 / 227 / 522 / 454 tiles, 227 / 227 worker jobs, 250 / 250 generated
  chunks, 234 / 233 unloaded with durable writes, 20 / 19 durable hits, retrace
  durable hits 2 / 3, matching worker checksums, phone minimap controls of
  82x44 / 44x44 / 132x132 CSS px, 32 clean canvas scans with zero black or
  white cells and 9 screenshots.
- **Forced failures** (fail-block, fail-crash and fail-error proofs in the same
  directories): the blocked worker fell back to the local builder with
  58 / 57 chunks generated, 0 jobs dispatched, 22 / 21 durable chunks, settled
  after 10.7 / 12.6 s with p95 33.4 / 33.4 ms and 2 / 1 long tasks; the injected
  crash and generation error each made 1 job, recorded 1 failure and 1 recovery,
  generated 33 / 33 and 33 / 34 chunks locally, held durably 0 chunks, and
  settled after 33.2 / 31.4 s and 33.0 / 33.5 s with p95 33.4 ms (33.3 ms on the
  mirror crash case). All six settled with zero `queued`, `generating`,
  `loading` or `failed-recoverable` chunks, a matching recovered checksum,
  44.4-45.4 tiles of camera travel and p95 33.3-33.4 ms.

The streaming proofs on the same runtime commit are
`artifacts/p4-chunk-streaming/live-canonical-d17d8f2d/proof.json` and
`artifacts/p4-chunk-streaming/live-mirror-d17d8f2d/proof.json`: 4,184 / 4,159
frames, frame p95 **33.4 / 33.4 ms**, **15 / 7** long tasks, 232 / 232 worker
jobs, 255 / 255 generated chunks, 244 / 245 unloaded with durable writes,
25 / 26 durable hits, 295 / 227 / 522 / 454 travelled tiles, matching worker
checksums, 11 lifecycle states and 14 transitions, minimap region/local toggle
and place/local jumps settled (0.71 and 0.42 tiles from target) and phone
minimap controls of 82x44 / 44x44 / 132x132 CSS px. All six low-end player
sessions stayed inside the 55 ms / 50 task budget (action p95 33.4-50 ms,
9-45 long tasks; explore p95 50-50.1 ms, 1-8 long tasks; 0 idle long tasks;
zero page or console errors; 5 units bought for 19 gold in every run). The
fresh desktop stills
(`artifacts/p4-playtest/live-canonical-d17d8f2d/desktop-01-realm.png`,
`artifacts/p4-playtest/live-mirror-d17d8f2d/desktop-01-realm.png`) and mobile
stills (`artifacts/p4-playtest/live-canonical-d17d8f2d/mobile-02-zoom-lod.png`,
`artifacts/p4-playtest/live-mirror-d17d8f2d/mobile-02-zoom-lod.png`) from both
hosts were reviewed: world view, HUD, minimap, legend,
cartouche, event panel and phone `REGION`/home buttons are readable with no
clipped or hidden controls and no black or white tiles. Local suite:
**2,257 / 2,257** tests pass; `npm run spec:audit` covers 1,896 / 1,896 points
across 55 sections; strict `npm run verify:evidence` passes.


## 3.128.0 chunk persistence lifecycle and 3.128.0 live verification

Release 3.128.0 proves the durable chunk store across real browser
lifecycles and fixes the three lifecycle gaps it exposed: `persistWorldChunks`
now captures chunk records synchronously from the saved snapshot, `pagehide`
and hidden-tab saves commit through one atomic IndexedDB transaction with an
urgent sequence floor, and boot runs `reconcileWorldChunks` against the
localStorage save authority without touching a store whose marker already
matches (so injected faults stay observable). Tree PLANT availability now
uses the same 0.82 fill threshold and Manhattan reach as the action. The new
proof (`tests/browser/chunk-persistence-lifecycle.mjs`, registered in
`tests/browser/run-e2e.mjs`) drives one persistent Chromium profile through
visible controls only.

Commits for 3.128.0: the final **source-fix commit** is
`7a33b5ec197ebcf6fb7502706d2fdc39b77fed7d` (runtime fixes, lifecycle proof,
version bump, docs, staging gate and working-tree spec audit); the **runtime
commit** is also the **measured app commit**,
`4ee666016291b8a23055a4f2019bbd42bf36eaad` (the deployed commit whose
first-attempt browser matrix passed and whose tree both hosts served and every
live capture loaded; `summary.json.runtimeCodeCommit` and
`runtimeEquivalence.runtimeCodeCommit` name it); the **evidence commit** is
`652e1dc88424df9c8e045e80163348f684b300a1`, which adds the live captures,
`artifacts/player-session-final/summary.json`, the runtime-equivalence
artifact and the strict repaired-hydrate gate check; and the proof-register
commits `eecc1e91` and this final wording correction add only these
verification paragraphs, the review note and matching changelog notes. The
runtime, measured, evidence and proof-register commits share one runtime tree;
relative to the source-fix commit, `ba526fbf` re-stamped only
`js/generated/spec-coverage.js` (`evidenceCommit`, `sourceState`,
`generatedAt`). The lifecycle proof fixes `c14c701a`, `74db7ce8` and
`d7ab753c` and the staging commits `0539776d` and `4ee66601` carry the same
runtime tree. The
`evidenceCommit`/`auditRecordCommit` fields name the spec-audit anchor
`7a33b5ec` checked by the gate (1,896 / 1,896 points across 55 sections,
sourceHash `3cb3578547e4d7b69601cb1ceb9c27947da34e18e9bddd5d1c78eb4f98806164`,
committed-tree).

Both hosts served package `3.128.0` at the runtime commit with runtime hash
`2c32e633e9b038979b1b8e459df2dca9bd7ba51593bd66f29134c3c736350c02`: **589**
runtime files plus `/version.json` = **590 / 590** served package files matched
on canonical and mirror, recorded in
`artifacts/player-session-final/runtime-equivalence-4ee66601.json`.

Player-perspective chunk persistence proof on both hosts
(`artifacts/chunk-persistence-lifecycle/live-canonical-4ee66601/proof.json` and
`artifacts/chunk-persistence-lifecycle/live-mirror-4ee66601/proof.json`, six
checkpoint screenshots each): on seed 204
(`w1-204-t4-g2-176x176-6ddd7ec9`, 36 initial chunks) the player cut two trees
and planted three beech seedlings at `76:76`, prospected and mined six times
to exhaust the deposit at `92:100` to zero, raised an irrigation channel at
`116:24` (mode `full`), placed, completed and demolished tent `e5o-1l`,
founded `Northgate` at `85,87` with town hall `e5o-1m`, then panned to
x = 376.8 to discover 15 frontier chunks (4,321 explored) and placed road
`376:87` in chunk `11,2` (playthrough 34.85 / 40.79 s). Both hosts passed every
lifecycle with zero page or console errors:

- **(a) Save + immediate reload:** 49 chunks, 49 / 49 restored, byte-identical
  records on both hosts.
- **(b) Changed chunk out of view + unload autosave + reload:** road `377:88`
  left the visible area; the unload autosave landed with matching index hash
  (2.68 / 3.25 s) and reload restored 50 / 50 clean chunks.
- **(c) Full browser profile close + reopen:** the `pagehide` save landed
  (reconciled in 2 ms on both hosts), road `88:85` returned and 50 / 50 chunks
  restored clean from the reopened store.
- **(d) Several chunks edited + reload:** roads in chunks `11,2`, `12,2`,
  `11,3` and `12,3`; 50 / 50 restored clean with a stable record digest.
- **(e) Many chunks + reload:** five frontier legs reached 190 indexed chunks
  (156 frontier); 190 / 190 restored, 142 / 144 streamer evictions with all
  five edited road chunks evicted, unchanged resave skipped without revision
  growth, and rendered terrain comparison matched.
- **(f) Corrupt / legacy / missing recovery + repair:** corrupt `0,0`
  quarantined, legacy `-1,-2` upgraded in place, missing neighbours `0,1` and
  `1,0` rebuilt, orphan `999,999` pruned, stale staging and crashed journal
  rolled back; the faulted restore kept 187 / 190 valid chunks, the visible
  Save button repaired a clean 190-chunk store, and the final reload restored
  190 / 190.

Player playtest on both hosts (`artifacts/p4-playtest/live-canonical-4ee66601/`
and `artifacts/p4-playtest/live-mirror-4ee66601/`):

- **Desktop full playthrough** (both capture directories): 3,768 / 3,692 frames, frame
  p95 **50 / 50 ms** with **21 / 14** long tasks, 284 / 281 worker jobs, legs
  289 / 222 / 511 / 444 tiles, matching worker checksums, 7 screenshots.
- **Throttled low-end mobile full playthrough** (both capture directories):
  4,164 / 4,234 frames, frame p95 **33.4 / 50 ms** with **9 / 16** long tasks inside
  the 50-task low-end budget, 227 / 226 worker jobs, legs 295 / 227 / 522 / 454
  tiles, matching worker checksums, 9 screenshots.
- **Forced failures** (fail-block, fail-crash and fail-error proofs in both
  capture directories): all six settled with zero pending chunks, p95
  33.3-33.4 ms, 1-2 long tasks, 0 / 1 / 1 worker jobs, matching recovered
  checksums and 3 screenshots each.

The streaming proofs on the same runtime commit
(`artifacts/p4-chunk-streaming/live-canonical-4ee66601/proof.json` and
`artifacts/p4-chunk-streaming/live-mirror-4ee66601/proof.json`): 4,461 / 4,105
frames, frame p95 **33.4 / 33.4 ms**, **8 / 13** long tasks, 233 / 232 worker
jobs, 256 / 255 generated chunks, 245 / 244 unloaded with durable writes,
25 / 25 durable hits, 295 / 227 / 522 / 454 travelled tiles, matching worker
checksums, 11 lifecycle states, 14 transitions and settled region/local
minimap jumps with phone minimap controls of 82x44 / 44x44 / 132x132 CSS px and
6 screenshots each. All six low-end player sessions stayed inside the 55 ms /
50 task budget (action p95 33.4-33.5 ms, 12-17 long tasks; explore p95 50 ms,
1-4 long tasks; 0 idle long tasks; zero page or console errors; 5 units bought
for 19 gold in every run). The fresh desktop realm, mobile zoom, settlement
and fault-recovery stills from both hosts were reviewed: the HUD, minimap,
legend, cartouche and event panel are readable with no clipped or hidden
controls and no black or white tiles. Full suite: **2,260 / 2,260** tests
pass; spec audit covers 1,896 / 1,896 points across 55 sections; strict
`npm run verify:evidence` passes.

## 3.131.0 playable frontier and 3.131.0 live verification

The 3.131.0 runtime makes discovered frontier land playable: visible chunks
materialise into ordinary persisted courts, hamlets, buildings and roads with
deterministic ids, unloaded chunks fold live player works into the regional
ledger, and returning after a year re-applies the new year without duplicates.
Frontier court cards expose visible travel, envoy, negotiation, ratification
and route controls, and independent provinces trade with neighbours annually.
Crossing and opening the build UI stays inside the low-end 55 ms p95 budget
through shortlist court selection, per-tile frontier resource readings and a
legacy-only tabletop plate gate. The dedicated low-end mobile player proof
`tests/browser/frontier-player-proof.mjs` records the full flow on both hosts
and keeps the full realm import as a separately timed `importLoad` phase.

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

## 3.130.0 living frontier integration and 3.130.0 live verification

Prompt 6 integrates the core systems across chunk borders. The full design and
bounds are in [LIVING_FRONTIER.md](LIVING_FRONTIER.md). Focused proof lives in
`tests/world/regional-simulation.test.js` (7 tests: deterministic profiles,
bounded and idempotent annual slices, loaded-chunk exclusion, ecology, hazards,
wildlife conservation, migration, validation, reset and envelope rows) and
`tests/world/living-frontier.test.js` (9 tests: signed-coordinate routing and
caching, terrain classes and separate pass counts, bridge persistence and sea
refusal, shared lake-shore bridge crossing, multi-chunk road build, restore,
connectivity and oversized-route refusal, real river bridges, villager
cross-chunk paths and far building blocks, frontier building placement and far
settlement seats, frontier polity discovery, diplomacy missions, trade,
conflicts, world-map update and validation). Schema 19 round-trip and migration
coverage is in `tests/core/save-infinite.test.js`; the browser lifecycle proof
runs on schema 19. Live host and low-end verification for 3.130.0 follows the
release cycle.

Commits for 3.130.0: the source-fix commit is `5caeaaca12d2359316c831a54d3f1835f78299da` (snapshot-frozen regional chunk delta rows in `js/systems/regional-simulation.js` and `js/world/world-envelope.js`, with the async-save regression test); the runtime commit is `71c9b55c516cf2ca9ff955100cbf101a1d600cd1` (the last commit that changed a shipped file: the committed-tree spec-coverage anchor); the measured app commit for this rerun is `71c9b55c516cf2ca9ff955100cbf101a1d600cd1`, the commit both hosts served for every live capture and the six low-end sessions; the lifecycle proof served commit is `71c9b55c516cf2ca9ff955100cbf101a1d600cd1`; the evidence commit `eedc60623f3fc2060d7dc9e35c3c9756e9b59ced` first added the live captures, the six session runs, the runtime-equivalence artifact and the full 3.130.0 summary. The shared runtime claim covers exactly the commits `71c9b55c516cf2ca9ff955100cbf101a1d600cd1` and `eedc60623f3fc2060d7dc9e35c3c9756e9b59ced`. They share one runtime tree (593 runtime files, runtime hash `a471d3aee31cdb3a5aa93dc7cfabb46409256d5d05089b95392fc3c1ed4b7fb0`, `game/js` tree `6e21e972614567cd2f5bdda12506e7cb2856ade8`). The runtime-equivalence artifact `artifacts/player-session-final/runtime-equivalence-71c9b55c.json` records the real git tree hashes for both commits, verified against git history, HEAD and the served package. Both hosts returned package `3.130.0` at commit `71c9b55c516cf2ca9ff955100cbf101a1d600cd1`: **594 / 594** served package files (593 runtime files plus `/version.json`) matched source on canonical and mirror. Spec audit: 1,903 / 1,903 points across 56 sections (committed-tree, sourceHash `f01b5deec0e6fa3ff9e5cdd9183e71b1ca5f70de114a688a5656c30c65017134`). Full suite: **2,284 / 2,284** tests pass; strict `npm run verify:evidence` passes. This closing commit changes only verification documents, evidence claims, gate and fixture version markers and the refreshed runtime-equivalence artifact; it changes no runtime file.

Player-perspective chunk persistence proof on both hosts (`artifacts/chunk-persistence-lifecycle/live-canonical-71c9b55c/proof.json` and `artifacts/chunk-persistence-lifecycle/live-mirror-71c9b55c/proof.json`, six checkpoint screenshots each, zero page or console errors): both hosts passed every flow cleanly. Flow (a) save and immediate reload restored 44 / 44 chunks with byte-identical records; flow (b) left road `377:88` out of view, landed the unload autosave and restored 58 / 58; flow (c) closed the persistent browser context, reconciled the `pagehide` save in 12 / 12 ms and restored 58 / 58; flow (d) restored 58 / 58 after multi-chunk edits; flow (e) restored 198 / 198 chunks with matching terrain; flow (f) quarantined corrupt `0,0`, upgraded legacy `-1,-2`, rebuilt missing `0,1` and `1,0`, and finished with 198 / 198 clean chunks; flow (g) rolled the crashed mid-save write back to baseline revision 1406 / 1392 and restored 198 / 198 with the baseline byte-stable; flow (h) migrated the schema-16 fixture to schema 19 / legacy generator 1 and restored 53 / 53 after exploring new outer chunks, old terrain hash unchanged.

P4 playtest both hosts (`artifacts/p4-playtest/live-canonical-71c9b55c/` and `artifacts/p4-playtest/live-mirror-71c9b55c/`): desktop ran 3,858 / 3,811 frames at p95 50 / 50 ms with 6 / 8 long tasks, 282 / 281 worker jobs and 7 / 7 screenshots; mobile-low ran 4,179 / 4,259 frames at p95 33.4 / 33.4 ms with 2 / 8 long tasks, 227 / 226 worker jobs and 9 / 9 screenshots; fail-crash, fail-error and fail-block settled with zero pending chunks, p95 33.3-33.4 ms and 3 screenshots each. Streaming proofs (`artifacts/p4-chunk-streaming/live-canonical-71c9b55c/proof.json` and `artifacts/p4-chunk-streaming/live-mirror-71c9b55c/proof.json`): p95 33.4 / 33.4 ms with 9 / 5 long tasks, 229 / 240 worker jobs, matching worker checksums, and the minimap Region/Local jump checks passed on both hosts.

Six low-end player sessions on the canonical host (`artifacts/player-session-final/final-p4-low-1` through `final-p4-low-6`): action p95 33.3-33.4 ms with 9-16 long tasks; explore p95 33.4-50 ms with 1-2 long tasks; 0 idle long tasks; zero page or console errors; purchase `BUY 5 · 19G` in every run.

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

## 3.129.0 chunk persistence proof for every change and 3.129.0 live verification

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

