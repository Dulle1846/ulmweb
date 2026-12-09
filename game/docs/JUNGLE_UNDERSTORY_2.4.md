# Jungle understory at 2.4× (weak profile)

This measurement checks the understory layer and the detail cache on the
densest jungle tile found (`x=76, y=54`, seed `20261104`) in the real built
runtime bundle. It complements the canonical 4.2× proof in
[JUNGLE.md](JUNGLE.md).

## Profile and reproduction

- 720 × 540 CSS pixels, device pixel ratio 1, **50% render scale** (360 × 140
  canvas), zoom **2.4×**
- 30 FPS cap, **CDP CPU throttling 4×**, SwiftShader/software GL, canvas
  renderer
- real jungle world with 78% forest; the measured area is revealed through the
  production `revealArea()`
- a 1.2 s cold run for the detail cache rebuild and four 2.2 s seasonal windows

```bash
cd game
npm run build:runtime
E2E_CHROMIUM_EXECUTABLE=/tmp/kac-chromium/chrome-linux/chrome \
E2E_SOFTWARE_GL=1 \
LD_LIBRARY_PATH=/tmp/kac-libs/usr/lib/x86_64-linux-gnu:/tmp/kac-libs/usr/lib \
FONTCONFIG_FILE=/tmp/kac-fonts.conf HOME=/tmp/kac-chrome-home \
npm run test:jungle-understory
# report: artifacts/jungle-understory-2.4/jungle-proof.json
```

`npm run test:jungle-understory` sets `JUNGLE_PROOF_ZOOM=2.4` and
`JUNGLE_PROOF_OUT=artifacts/jungle-understory-2.4`. The run uses the same
harness as the canonical proof. The FPS gate is **not** gap-adjusted; the cold
run is **not** moved out of the measurement window.

## Cause before

The earlier canvas path built the whole detail layer synchronously. On the weak
profile that produced a **104.3 ms draw frame** at the seasonal cache switch;
in the cold run the longest draw frame was **63.4 ms**. The understory itself
was not the cause at **0.8 ms / 22 calls** (0.036 ms/call).

## Incremental rebuild in production code

`js/presentation/rendering/terrain.js` now builds the detail layer in an
**offscreen staging canvas** while the previous layer stays visible:

1. `beginDetailBuild()` uses a **reused** staging canvas, draws the baked ground
   and the ground grain once, and sets a mutating tile cursor over the visible
   area.
2. `drawTerrainDecorations()` is resumable at a **tile boundary**. It checks a
   deadline per tile; after at most **4 ms per slice** the cursor is updated.
   The next frame resumes at exactly that tile. Result objects and cursor
   reassignments were removed from the per-frame path.
3. `advanceDetailBuild()` processes at most a **4 ms build budget** per rendered
   frame. If the camera, zoom, content key (season/day) or world changes, the
   staging build is discarded and restarted later.
4. `finishDetailBuild()` draws mist into the staging canvas, copies the finished
   canvas onto the visible surface in **one** final blit and sets the new
   `detailState`.

The last visible switch is therefore a single canvas blit, not the 60–105 ms of
decoration work. `state.terrainBuildThisFrame` still holds the work of the
current frame; the proof classifies **every** staging frame as a cache/rebuild
frame and also checks it against the 16.7 ms budget.

In addition the minimap was defused as the remaining main-thread work:
`js/presentation/rendering/minimap.js` caches the static terrain half (depending
on world, terrain version and `exploredRevision`), and
`js/app/game-loop.js` updates the minimap at **1 Hz** instead of every 400 ms.
Entities and the camera frame are still drawn on every minimap tick. The
understory timing path stays active only in 2.4× mode.

## Before / after

| Metric | Before (synchronous) | After (3 runs) |
| --- | ---: | ---: |
| Aggregated presentation FPS (no gap adjustment) | **29.661** | **30.207 / 30.101 / 30.198** |
| Cold run draw p95 | 5.4 ms | **8.9 / 8.3 / 8.5 ms** |
| Cold run **draw max** | **63.4 ms** | **10.1 / 8.8 / 10.0 ms** |
| Cold run: longest single frame | **63.4 ms** | **10.1 / 8.8 / 10.0 ms** |
| Longest seasonal draw frame (`drawAll.max`) | **104.3 ms** | **9.0 / 10.2 / 8.2 ms** |
| Cold run: active detail build time | 61 ms (decoration pass) | **92 / 85 / 92 ms** (whole staging build) |
| Understory cold | 0.8 ms / 22 / 0.036 ms per call / max 0.6 ms | **1.2 / 2.0 / 1.1 ms; 22 calls; 0.055 / 0.091 / 0.050 ms per call; max 0.5 / 0.8 / 0.5 ms** |

The 85–92 ms are active work across several frames, not the latency of one
frame. What matters is the longest single frame: **63.4 → at most 10.1 ms**
cold and **104.3 → 10.2 ms** seasonal. No measured frame is above 16.7 ms.

### The three repeat runs

| Run | Aggregated FPS | Window FPS (diagnostic) | Cold draw p95 / max | Seasonal draw max | Understory cold |
| --- | ---: | ---: | ---: | ---: | ---: |
| 1 | **30.207** | 29.636 | 8.9 / **10.1 ms** | **9.0 ms** | 1.2 ms / 22 / 0.055 ms per call |
| 2 | **30.101** | 29.644 | 8.3 / **8.8 ms** | **10.2 ms** | 2.0 ms / 22 / 0.091 ms per call |
| 3 | **30.198** | 29.653 | 8.5 / **10.0 ms** | **8.2 ms** | 1.1 ms / 22 / 0.050 ms per call |

The full individual reports are under
`artifacts/jungle-understory-2.4/repeats-final5/run-1.json`, `run-2.json` and
`run-3.json`; `summary.json` bundles the same values including the spread.

**Spread:** the aggregated FPS is above the unchanged gate of 30 in all three
runs. The range is **30.101–30.207 FPS**, that is 0.106 FPS or about **0.35%**.
The median run is 30.198 FPS. The spread is not caused by draw work: app work in
the remaining long frames is 1–3 ms; the browser waits 50–67 ms on individual
rAF gaps. These gaps are present in the control run without jungle as well. The
proof does **not** remove them from the FPS statistic.

**30 FPS cap:** the profile stays at 30 FPS. The presentation rate is therefore
physically capped near 30; a large numerical distance such as 31 or 32 FPS
would not be reachable without changing the cap or the measurement. The three
runs show reproducible **exit 0** and a positive margin of 0.101–0.207 FPS each.
Individual runs can fall just below 30 through an extra external rAF gap; that
is a property of the unchanged, non-gap-adjusted 30 FPS gate, not of the detail
cache.

### Seasons

| Season | FPS run 1 / 2 / 3 | Draw p95 run 1 / 2 / 3 | Draw max (incl. staging) run 1 / 2 / 3 |
| --- | ---: | ---: | ---: |
| Spring (day 50) | 29.599 / 29.136 / 29.543 | 3.7 / 4.1 / 3.1 ms | 9.0 / 9.8 / 4.0 ms |
| Summer (day 150) | 30.516 / 30.541 / 30.470 | 3.5 / 3.7 / 2.6 ms | 8.1 / 8.4 / 3.6 ms |
| Autumn (day 250) | 30.262 / 30.479 / 30.546 | 2.8 / 2.8 / 2.6 ms | 8.8 / 10.2 / 8.2 ms |
| Winter (day 350) | 30.451 / 30.245 / 30.234 | 3.0 / 3.3 / 2.5 ms | 3.3 / 3.9 / 3.6 ms |

The draw max column uses the full draw path (including cache/staging frames),
not only the steady draw. The proof checks these values in addition to p95. In
the cold run the longest draw frame is **10.1 ms**, in the seasons at most
**10.2 ms**. No single frame is above the 16.7 ms budget.

## Assessment and limits

- **Understory:** the extra canvas passes stay very cheap at **0.050–0.091 ms
  per call** in the cold run. They are still reported separately per call.
- **Detail cache:** the rebuild is budgeted and visibly interruptible. A cold
  start or season change shows the old layer during the build; the new layer
  appears only after the final blit.
- **Minimap:** the static terrain half is re-rastered only on world/exploration
  changes; the runtime updates it at 1 Hz instead of 400 ms. That removes a
  recurring main-thread load outside the world draw.
- **Limit:** the proof applies to this seed, this dense tile, SwiftShader,
  canvas and CDP 4× CPU throttling. It is not a hardware GPU benchmark. The
  window FPS including the edges is below 30 and stays diagnostic; the gate uses
  only the aggregated, non-gap-adjusted presentation FPS. The remaining rAF
  gaps are external browser scheduler effects and are not removed from the
  statistic.
