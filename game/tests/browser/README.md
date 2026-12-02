# Browser E2E

The browser suite drives the real game with Playwright and Chromium. It is not
part of `npm test`; the reproduction path is explicit so a missing browser can
never be mistaken for a game failure.

## Quick start

From `game/`:

```sh
npm install
npm run test:e2e:setup
npm run test:e2e
npm run test:keyboard
npm run test:forester-stewardship
npm run test:forester-stewardship-longrun
npm run test:forest-stewardship-ui
npm run test:tree-vegetation-ui
```

`test:water-ui` founds a real realm, opens the WATER deck, reads all
  twelve 1.5 points, jumps through river and wetland tiles, builds a real work
  through the visible button, opens the works and codex decks, turns on the
  water map layer and saves desktop plus smartphone references under
  `artifacts/water/`. It needs the same Chromium/shared-library setup as the
  other visual references.

`test:tree-vegetation-ui` founds a real realm, opens the Explore deck, reads all
fifteen 1.3 points on a wooded parcel, fells three named stems through the
buttons, checks stock/wood/stumps, plants saplings through the existing crew,
and saves the realm. It runs at 1440 × 900 and 390 × 844 and writes panel plus
before/after ground-zoom map references under `artifacts/tree-vegetation/`.

`test:keyboard` is the keyboard-only player proof: pause with `P` from a
focused control, arrow through both tablists, activate Bulk Repair and a market
order with `Enter`, close with `Escape`, and verify the rendered focus rings.
It is part of the explicit browser gate and needs no pointer input.
`test:jungle-raid` starts a real tropical realm, recruits local levies, launches the
production war front and plays the complete raid through `updateSimulation()`. It
verifies ambush, supply attrition, cover and the local guerrilla bonus against the
actual browser combat values, and writes `artifacts/jungle-raid/jungle-raid.json`.

`test:jungle-proof` is the broader jungle interior proof. The visual reference,
dense-forest occlusion proof and full-year audit are separate, explicit runs:

```sh
npm run test:terrain-reference
npm run test:season-year
npm run test:climate-reference
npm run test:desert-reference
npm run test:tundra-reference
npm run test:savanna-reference
npm run test:forest-reference
npm run test:regional-forest-reference
npm run test:conifer-reference
npm run test:mixed-reference
npm run test:forest-occlusion
npm run test:forest-detail
npm run test:ground-study
npm run test:terrain-stability
npm run test:device-benchmark
npm run test:atmosphere-reference
```

## Long campaign audit

The 25-year scripted campaign is separate from the legacy E2E suite:

```sh
cd game
npm run test:campaign                 # one seed, real simulation + player APIs
npm run test:campaign:sweep           # documented three-seed savanna sweep
python3 -m http.server 3000 --bind 127.0.0.1   # in another shell, from game/
E2E_BASE_URL=http://127.0.0.1:3000 npm run test:campaign:browser
```

The single-seed run uses seed `20261108` and 25 years by default. Set
`CAMPAIGN_YEARS` to shorten a run and `CAMPAIGN_SEED` to change the realm. The
sweep sets `CAMPAIGN_CLIMATE=savanna` and
`CAMPAIGN_SEEDS=20261106,20261143,20261152`: every seed must pass all real
campaign requirements, and at least one seed must contain a real
illness-to-fuel-backfill order. The full requirements and evidence are in
[docs/CAMPAIGN_VERIFICATION.md](../../docs/CAMPAIGN_VERIFICATION.md).

The browser audit starts
through the real start screen, verifies all 13 ambitions and the mature-realm
frame sample, and writes `artifacts/long-campaign-audit.json` plus three
responsive screenshots. It fails on a missed requirement, a stalled site, a
page/console error, horizontal overflow, a missing 13 / 13 ambition panel, FPS
below 50 or frame time above 20 ms.

`test:terrain-reference` writes the four-season, transition and grove sheets.
`test:season-year` writes `docs/terrain-reference/season-year.json` with a daily
weather and foliage log for a complete 400-day year plus a five-climate
comparison. `test:climate-reference` writes the same-grove 5 × 4 climate
matrix, five live 1280 × 800 climate screenshots and their JSON logs.
`test:regional-forest-reference` starts a real tropical realm, verifies that every
harvestable woodland tile resolves a regional type, opens a real Lumberyard
inspector, and writes `artifacts/regional-forests/regional-forests.json` plus
three rendered regional stands. It fails on an untyped forest tile, a missing
inspector value, identical stand frames, a console error or a page error.
`test:forest-reference` writes `forest-reference.png` with all fifteen broadleaf
formations and `forest-seasons.png` with one ancient wood on days 50, 150, 250
and 350, plus `forest-reference.json`. `test:tundra-reference` writes `tundra-reference.png`, `tundra-seasons.png`
and `tundra-reference.json`; `test:savanna-reference` writes
`savanna-reference.png`, `savanna-seasons.png` and `savanna-reference.json`
with ten formations and one seasonal pan on days 60, 145, 250 and 340.
`test:conifer-reference` and
`test:mixed-reference` reuse the same harness for the twelve conifer and twelve
mixed formations; they write `conifer-reference.png` / `conifer-seasons.png` /
`conifer-reference.json` and `mixed-reference.png` / `mixed-seasons.png` /
`mixed-reference.json`. `test:forest-detail` writes
`forest-detail-reference.png` with the thirteen native close-ups for the
formerly open checklist items, plus `forest-detail-reference.json`. Small
motifs carry a review ring; every frame is a real terrain render, and the
script waits for the decoration cache to rebuild before each capture. The
deepest close-up is selected from a tile with saved insects and a resident
simulated herd; its metadata records the rendered herd and the `faunaDrawn`
counters. `test:ground-study` is the maximum-zoom performance proof: it starts
the real fixed realm in Chromium WebGL2, picks a dry dense forest tile with
saved insects and a resident herd, measures the 5.40× and 7.40× ground views
with the close-detail cache active, and writes
`docs/terrain-reference/ground-study-performance.json`. It fails on visible
tile counts, missing fauna, cache churn, off-tick simulation work, an unsliced
build, or a p95 frame/draw above the low-end budget.
`test:terrain-stability` drives the live
Canvas2D cache through all four zoom levels, a long pan and a zoom, and asserts
that the decoration layer stays visible and rebuilds only after the view has
settled. `test:device-benchmark` opens the in-game Settings benchmark, runs it
on the landscape view and writes `device-benchmark.json` plus a screenshot.
`test:atmosphere-reference` writes the eight-frame dawn/noon/dusk/night
sheet and a 500 × 500 dawn mist close-up. The 60-point Laubwald audit is
documented in `docs/terrain-reference/laubwald-checklist.md`, with screenshot
references and an explicit status for every point. None of these commands is part of
`npm test`.

The forest run scans the fixed realm for a real forest resource node of every
formation, captures each at the same 0.95× camera, and fails on a missing
formation, a runtime page error or a fatal terrain/WebGL diagnostic. It also
captures an ancient wood through all four seasons. Set `FOREST_REFERENCE_OUT`
to write the forest artifacts somewhere other than `docs/terrain-reference/`.
`test:forest-occlusion` drives a real dense conifer wall and verifies that a
selected building behind it is absent from the `drawWorld()` entity set while
the same building at the same distance in open ground is present. It repeats
the contrast for a logistics carrier, a particle and a floating text marker,
and records the wall strength, anchor and equal-distance geometry.

The climate run starts five separate realms and drives 400 real
`updateWeather()` days in each. It writes `climate-reference.png`,
`climate-reference.json`, `climate-live.png`, `climate-live.json` and
`climate-live/<climate>.png`. The assertions cover summer snow, weather
variability, oak marcescence at day 330, northern versus arid snow days and
conifer-versus-birch snow retention at day 30. Set `CLIMATE_REFERENCE_OUT` to
write the climate artifacts somewhere other than `docs/terrain-reference/`.

`test:e2e:setup` installs Chromium for the pinned Playwright version. It then
opens a page containing a native text input, fills it, and verifies the value.
That preflight matters: Chromium can launch without fontconfig or fonts and
still crash as soon as an `<input>`, `<select>` or `<textarea>` is rendered.

On CI or any machine with root, `npm run test:e2e:setup -- --with-deps` adds the
shared libraries and fonts only when the browser probe fails. It retries the
apt install with refreshed indexes, and if a mirror cannot provide the optional
font packages it falls back to Playwright's runtime dependency set without
`fonts-*`/`xfonts-*`, then re-runs the same launch/input probe. A setup that
cannot render a native input still fails.

The GitHub workflow uses that command through the shared
`.github/actions/setup-game-e2e` action.

## Environment

- `E2E_PORT` - local static-server port, default `4173`.
- `E2E_BASE_URL` - run the same suite against a deployed origin instead of
  the local static server, for example `https://kings-and-cards.pages.dev`.
  The test-only `main.js` instrumentation is applied in flight; no local files
  are served for the page.
- `E2E_SCREENSHOT_DIR` - screenshot directory, default
  `$TMPDIR/kac-ui-viewport-review`.
- `E2E_CHROMIUM_EXECUTABLE` - explicit Chromium executable path.
- `E2E_HEADED=1` - run headed (requires a display server).
- `E2E_SOFTWARE_GL=1` - launch Chromium with SwiftShader so WebGL2 references
  can run on a rootless container or CI runner without a GPU.
- `FORESTER_AUDIT_OUT` - directory for the Forester browser evidence, default
  `docs/forester-stewardship`. The audit writes `forester-stewardship.json`
  plus cut-over/progress/grown map and management screenshots.
- `FORESTER_LONGTERM_OUT` - directory for the ten-year Forester evidence,
  default `docs/forester-stewardship-longrun`. The combined default run writes
  one `forester-stewardship-longrun.json` with a `seeds` array plus cut/grown
  map pairs for years 1, 5 and 10 and the stewardship panel captures. CI sets
  `FORESTER_SEED` (`20261108`, `7` or `99`) and writes one
  `forester-<seed>.json` per seed directory. `FORESTER_REPORT` changes the
  report filename and `FORESTER_TIME_BUDGET_MS` overrides the 240,000 ms
  default (CI gives each seed 330,000 ms).
- `CLIMATE_REFERENCE_OUT` - climate artifact directory, default
  `docs/terrain-reference`.
- `FOREST_DETAIL_OUT` - detail-sheet artifact directory, default
  `docs/terrain-reference`.
- `FOREST_DETAIL_FRAMES` - optional directory for the individual uncropped
  detail frames; useful when reviewing a single motif.
- `GROUND_STUDY_OUT` - output directory for the maximum-zoom performance
  report, default `docs/terrain-reference`. `GROUND_STUDY_SAMPLE_MS`, `GROUND_STUDY_SETTLE_MS`,
  `GROUND_STUDY_SEED` and the `GROUND_STUDY_*_MS` budget overrides are available
  for local diagnosis; the release gate uses the documented defaults (5.4×/7.4×,
  33 ms frame p95, 16.7 ms draw p95).
- `DEVICE_BENCHMARK_OUT` - benchmark artifact directory, default
  `docs/terrain-reference`.

## What the suite covers

- Realm founding, world forge, save/load, roads, resource depletion and the
  memorial archive.
- The forest-product action in a real Lumber Yard/Forester: opening the
  building record, gathering from a reachable forest tile, the confirmation
  toast, the persisted product ledger and the reduced forest-tile stock.
- Forester stewardship in a real realm: a staffed lodge in three cut-over
  stands, the dedicated range block and live DOM values across ticks, the
  red/amber/green map markers, the 6,512 → 6,866 stock rise, and the
  `Planting saplings` → `Forest is fully grown` transition without a false
  depletion status.
- Ten-year Forester stewardship across three seeds: 30 real years and 12,000
  days, with a rotating one-to-three freshly cut stands at the start of every
  year, two-to-four stands thinned every twenty days and one annual clear-cut
  on a variable day. The audit removed 14,256 stock against 13,473 saplings
  planted, with a 95.8 % low point and a 100 % end point in all 30 years. It
  samples the canvas to count the real red markers (one to three per cut, none
  after recovery), hashes the terrain raster on every cut/grown pair, and reads
  the stewardship DOM every year. The three seeds take about 420 s locally;
  CI runs them as three ~132 s steps under 330,000 ms each. Images and JSON are
  written under `docs/forester-stewardship-longrun/`.
- Legacy saves with missing logistics fields, legacy warehouse filters,
  fractional/negative stock, stale reservations and an oversized legacy job.
- Recovery from a corrupt primary save through the device-local backup.
- Very large haul orders and the 72-job queue limit, including source and
  destination reservations, cancellation and a serialize/restore round trip.
- Responsive layout and primary-dialog reachability across the viewport matrix.

## Rootless Linux containers

`playwright install --with-deps` needs root. In a locked-down container, install
Chromium's shared libraries and a font package into a local prefix, then point
the runtime at them. A minimal setup has these parts:

1. A directory containing the extracted Debian/Ubuntu libraries, for example
   `~/.local/playwright-libs`.
2. Fonts such as DejaVu, for example `~/.local/playwright-fonts`.
3. A fontconfig file whose `<dir>` entry points at that font directory. Export
   `FONTCONFIG_FILE=/path/to/fonts.conf`.
4. `LD_LIBRARY_PATH` containing the extracted `usr/lib/x86_64-linux-gnu` and
   `lib/x86_64-linux-gnu` directories.

Example shape (adapt the paths to the packages available on the host):

```sh
export LD_LIBRARY_PATH="$HOME/.local/playwright-libs/usr/lib/x86_64-linux-gnu:$HOME/.local/playwright-libs/lib/x86_64-linux-gnu"
export FONTCONFIG_FILE="$HOME/.local/playwright-fonts/fonts.conf"
npm run test:e2e
npm run test:keyboard
```

If Chromium starts but the preflight crashes, inspect the launch error first;
missing `libnss3`, `libatk`, `libgbm`, `libasound` or fontconfig are the common
causes. `E2E_CHROMIUM_EXECUTABLE` can select a browser that is already present
in the environment.

## Responsive status

The former `390x844` card/dock blocker is resolved. The full suite now asserts
that the side panel scrolls where needed and that the selected card is fully
reachable above the action dock at every tested viewport. There is no known
viewport blocker in the current suite; screenshots are still written to the
configured directory for review.

## CI

`.github/workflows/game-browser-e2e.yml` runs on pull requests and on pushes to
`ulmweb-branch`, installs the pinned dependency, caches Chromium, runs the
verified `--with-deps` setup, and then runs `npm run test:e2e`. Screenshots from the
responsive review are uploaded even when the test fails. Documentation-only
pushes to `ulmweb-branch` skip this nine-minute browser matrix; the deploy
workflow still runs `npm test` and moves the production marker to that HEAD.

After a successful E2E run, the job runs one Forester stewardship step per
seed, each with its own six-minute timeout and 330,000 ms budget. A final
verifier reads all three reports, requires seeds `20261108`, `7` and `99` with
ten complete years each, a fully grown forest, no page/console errors, and at
least two distinct harvest totals; it writes a summary and fails the job if any
report is missing or partial. The reports, screenshots and logs are uploaded as
`kings-and-cards-forester-stewardship-longrun`.

After the E2E step, the same job generates the four-season, four-zoom terrain
reference, the 400-day season audit, the climate matrix/live check and the
forest formation/season reference into `$RUNNER_TEMP/terrain-reference`. It
uploads `contact-sheet.png`, `season-transition.png`, `tree-seasons.png`,
`reference.json`, `season-year.json`, `climate-reference.png`,
`climate-reference.json`, `climate-live.png`, `climate-live.json`,
`climate-live/*.png`, `forest-reference.png`, `forest-seasons.png` and
`forest-reference.json` as the `kings-and-cards-terrain-reference` artifact.
All four generation steps also run when the E2E step fails, so a failed
gameplay run still produces the visual surface report and the weather/foliage
records.


## Low-end performance audit

The low-end profile is the real realm at 1366×768, 4× CPU throttling, Auto
terrain (Canvas 2D on a software renderer), 70 % render scale and 60 FPS cap.
The harness preloads the settings before founding so the quiet phase measures
steady play rather than a settings/cache rebuild. It samples the quiet realm,
a mature realm, the population panel and the war/diplomacy panel, then times a
real save and load through the production controls. `PERF_SOFTWARE_CANVAS=1`
uses the software Canvas2D/compositor path, which is the relevant low-end path
when a device has no usable GPU; accelerated Canvas2D under SwiftShader
saturates Chromium's GPU process and is not a game-side computation.

```sh
npm run test:performance:eight-climate
```

The documented eight-climate scene uses savanna, forests 85 (savanna plus
woodland and forest clearings), a real settlement and seed `20261152`. The
budget is:

| Metric | Budget | 1.2.11 measurement |
| --- | ---: | ---: |
| Frame p95, quiet / dense | ≤ 33 ms | **16.8 / 16.8 ms** |
| Frames > 33 ms, quiet / dense | ≤ 15 % | **0.63 / 0 %** |
| Frames > 50 ms, quiet / dense | ≤ 3 % | **0 / 0 %** |
| Long tasks | 0 | **0 / 0** |
| Draw p95, quiet / dense | ≤ 16.7 ms | **7.8 / 7.6 ms** |
| Simulation p95, quiet / dense | ≤ 16.7 ms | **4.9 / 3.3 ms** |
| Save | ≤ 1000 ms | **170.1 ms** |
| Load | ≤ 2500 ms | **1048.8 ms** |
| Warm heap growth | ≤ 25 % | **2.12 %** |

The cold-start heap report is kept for visibility; the heap gate starts after
the bounded forest/terrain/pathing caches have warmed, so it measures retained
growth instead of one-time cache fill. Override seeds, climate, scale or budget
with the `PERF_*` environment variables documented at the top of
`tests/browser/low-end-performance.mjs`.

### Advanced loaded realm

`npm run test:performance:advanced` loads a real 25-year campaign save through
the visible CONTINUE control. The realm has a mature population and city, not
the opening village, and the harness refuses it unless the fixture reached at
least 50 residents and 40 buildings. It then advances another year at the same
low-end profile, so the sample crosses the deterministic year rollover and the
first daily tick after it.

The fixture is a real save, including its event chronicle, which is why the
chronicle retention cap is part of the save budget: 2,400 records made the
localStorage envelope exceed Chromium's origin quota and silently removed the
save. The cap is now 1,200 records; older and larger archives normalize on
load without breaking save compatibility.

| Metric | Budget | 3.29.0 advanced measurement |
| --- | ---: | ---: |
| Frame p95, quiet / dense | ≤ 33 ms | **16.8 / 16.7 ms** |
| Frames > 33 ms, quiet / dense | ≤ 15 % | **0.84 / 0.17 %** |
| Long tasks | 0 | **0 / 0** |
| Save | ≤ 1000 ms | **499 ms** |
| Load | ≤ 2500 ms | **2275 ms** |
| Warm heap growth | ≤ 25 % | **within budget** |

The loaded save is 62 residents, 54 buildings and 120 live entities at year
26. Its 25-year campaign fixture is built with the same campaign driver as the
endurance suite, then loaded only through the production UI. Annual maintenance
runs one system per frame; the year-start day is split into season/settlement,
population/citizen and daily-world frames, with a save flush that still
captures one complete tick. The craft calendar is offset only in the presented loop so the 90-day
workshop batch no longer lands on the same tick as economy, production and
logistics; headless campaigns keep the exact synchronous calendar.


### Taiga scenes

`npm run test:performance:taiga` sets `PERF_TAIGA_SCENES=1` and samples a real
generated Taiga realm in five additional views: a summer waterway, the same
waterway frozen in winter, the populated settlement after the staged detail
layer settles, the **camera + season jump** to that settlement sampled
immediately, and an immediate **wilderness fog jump** into a mostly unexplored
land tile with only a radius-4 island revealed. `PERF_TAIGA_SCENE_MS` controls
each steady sample, `PERF_TAIGA_TRANSITION_MS` controls both jump samples, and
`PERF_WARMUP_MS` lets startup caches settle. The steady scenes wait for
`isTerrainDetailSettled()`; both transitions deliberately do not, so the
rebuild is measured rather than skipped. The wilderness phase counts fogged
tiles in the viewport and fails when `fogTiles` is zero, which prevents the
fully-explored fog shortcut from producing a false green. The harness wraps the
real Canvas2D primitive methods while `drawWorld()` is active, so the reported
draw-call figures are actual canvas work in that frame, and it reads the
renderer's visible entity/carrier diagnostics. Taiga scene budgets are 1,500
draw calls p95, 120 visible entities p95 and 16.7 ms canvas draw p95 in
addition to the frame and long-task budgets. The measured Taiga results,
including the active-fog transition, are recorded in
[docs/TAIGA.md](../../docs/TAIGA.md#low-end-performance).

On a rootless Linux container, prefix the command with the browser paths from
the section below (`LD_LIBRARY_PATH` and `FONTCONFIG_FILE`); otherwise Chromium
cannot launch and the harness correctly reports the missing runtime instead of
producing a performance number.
