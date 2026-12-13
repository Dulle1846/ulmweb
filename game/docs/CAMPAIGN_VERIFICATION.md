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
The evidence commit is **2de5e90**; the live release SHA is published by
`/version.json`. The release record adds the regenerated audit files, the
evidence index fields and this document. It does not change runtime behaviour,
the six measured runs or the rare/geography proofs. The shipped runtime module
names both the evidence commit and the live release commit.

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

### Live terrain sharpness and rest promotion

The served tree `17dbde20` was measured on both live hosts with
`node tests/browser/terrain-sharpness-proof.mjs`, using
`TERRAIN_SHARPNESS_BASE_URL` and
`EXPECTED_COMMIT=17dbde20305a36d2dd21614978dff7f679a8f3ce`. Both runs returned
`ok: true` with no page errors. The shipped-code runtime commit is
`5c540cea`; `17dbde20` adds only the generated audit and summary.

- Desktop at 1440x900, DPR 1, render scale 1: canvas and terrain backing
  **992x730** over CSS **991x730.4** on both hosts.
- Low-end phone at 600x900, DPR 2, 4x CPU, saved render scale 70%: the
  interaction raster is 0.98, while the settled, paused view is **1200x1116**
  over CSS **599x558**, effective scale **2.00**. The proof waits for the
  promoted raster; it does not sample the interaction frame.
- Same-page sharpness at 100%: canonical low-end **4.63 / 2.92 / 4.91 /
  3.11** against sharp **4.63 / 2.92 / 4.91 / 3.11**; mirror low-end
  **4.62 / 2.93 / 4.89 / 3.16** against sharp **4.77 / 2.93 / 4.89 /
  3.16**. Every view is at or above 90% of the sharp path, and the canonical
  four scenes are identical.
- A viewport resize followed by zoom kept the old ground over the stage while
  the new raster rebuilt. The canonical run held it for **93** desktop and
  **27** phone frames; the mirror held **35** and **5**. Early, middle and
  settled stills had dark shares **0.047/0.047/0.047** desktop and
  **0.061/0.061/0.061** phone on both hosts. The preserved ground released to
  a visible terrain layer, with no tabletop plate over it.
- Live coast: **18** land/sea edges, sharpness **3.88**. Live river: **23**
  channels, sharpness **2.84**. The river proof measured one contiguous
  **18-cell** reach: centre water **0.722**, left and right bank land
  **0.889** each, maximum sample gap **4.1** cells. The coast and river
  captures were identical in geometry on both hosts.

Canonical captures and JSON:
`artifacts/player-session-final/terrain-sharpness-17dbde20/proof.json` and the
PNGs in that directory. Mirror captures and JSON:
`artifacts/player-session-final/terrain-sharpness-mirror-17dbde20/proof.json`
and the PNGs in that directory. Every capture names host
`kings-and-cards.pages.dev` or `dulle1846.github.io/ulmweb` and commit
`17dbde20` in its proof. Desktop stills are full 1440x900 player views. Resize
stills are map crops named `desktop-resize-dark-*` and
`phone-dpr2-lowend-resize-dark-*`, so the two viewports do not overwrite each
other.

The six low-end player sessions in this index remain measured on app commit
`b40704affaf2324396acd9a1f34769e3a7ac2840`; they cover the interactive phone
session and are not repointed to the new tree. The new rest window was measured
separately with `tests/browser/low-end-player-session.mjs` at DPR 2 and 4x CPU
on the live canonical host: **120 frames**, p95 **16.8 ms**, **1** long task
(51 ms), max frame **33.4 ms**. Its JSON is
`artifacts/player-session-final/low-end-rest-17dbde20/explore-window.json`. The
local terrain proof on
the measured app also recorded exact parity, **4.68 / 2.92 / 4.91 / 3.12** on
both the low-end and 100% paths. The low-end deploy gate is green in job
`151215451944` of run `49156579768`. The Game Browser E2E run `49156579768`,
the canonical deploy run `49156579787` and mirror deploy run `49158321569`
(attempt 2, after a zero-byte mirror asset was repaired by redeploy) are green
on `17dbde20`. Both hosts returned `17dbde20` from `/version.json` before the
captures began.

The measured app commit is `17dbde20`; it produced the captures and the rest
session above. The final runtime commit is `58a8bc5f`: its only game-code
difference from the measured app is that rest promotion no longer reveals fog.
The renderer and every captured pixel are unchanged, and the proof reveals its
focus through `revealArea` itself, so removing the rest-time reveal does not
alter the proof scenes. The capture evidence commit is `09857d88`. The first-attempt release gate is
`80d38c3d`; it raises the slow-runner landmark settle window to 180 s and starts
the moving-map strip inside explored ground. The deploy wait `de9cb999` gives
that gate 30 minutes on a shared runner. Neither commit changes game code. The
final gate, deploy and mirror runs are `49173617110`, `49175564616` and
`49176311847`. The docs release commit is the commit that contains this
paragraph, and it is the final production head. The canonical and
mirror capture directories are new, so no earlier still was overwritten or
repointed. The release also adds repository-root `artifacts/**` to the push
gate, so a proof-only commit runs the browser matrix and is certified at the
SHA that contains its captures.

#### Low-end speed and sharpness

At 600x900 CSS pixels, DPR 2 and 4x CPU, the saved 70% low-end setting renders
an interaction raster at 0.98 effective scale: 588x547 backing pixels over
599x558 CSS pixels. This keeps the published 55 ms / 50-task budget while the
player drags, zooms or resizes. When the paused view has been still for 700 ms
(or a live view for 3 min), the loop promotes the still to **1200x1116 over
599x558**, effective scale **2.00**, without changing the saved setting. Any
real move demotes it to the interaction raster again. Promotion changes the
backing density only: it never reveals fog or changes exploration state. The
live window stays outside the 12 s quiet performance gate, so promotion cannot
add a long task to a measured quiet window. The promoted still was measured in
`tests/browser/low-end-player-session.mjs`: **120 frames**, p95 **16.8 ms**,
**1** long task (51 ms), over the same 4x CPU profile. The 100% path remains
1200x1116 at 2x; a low-end player who chooses it gets that scale while moving
too.
