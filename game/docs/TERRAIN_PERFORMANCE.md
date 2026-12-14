# Terrain performance

The terrain layer is measured on its own page, so a result is not mixed with
UI rendering or simulation ticks:

```sh
cd game
python3 -m http.server 3000 --bind 0.0.0.0
```

Open <http://localhost:3000/tests/browser/terrain-perf.html>. Add
`?w=1600&h=900` to measure another viewport. The page:

1. forges a fixed standard realm (seed `20261104`, the same options the browser
   E2E uses),
2. warms the shader and texture uploads,
3. draws 60 frames per zoom level and calls `gl.finish()` after each draw so the
   measurement includes rasterisation,
4. records 60 `requestAnimationFrame` intervals while drawing every frame,
5. prints median, p95 and mean per level and exposes the same object as
   `window.__terrainPerf`.

| Level | Zoom | What the camera sees |
| --- | --- | --- |
| Landscape | 0.30 | Whole realm, material branches dominate |
| District | 0.95 | Regional detail, bicubic reconstruction |
| Rooftop | 2.40 | Full detail and close-detail noise |
| Interior | 4.20 | Maximum shader work per screen pixel |

## Shading pass costs

The surface shader carries four passes that are not free. Each one is bounded,
and most of the expensive work is amortised instead of running per pixel.

| Pass | Where it runs | Cost | Frequency |
| --- | --- | --- | --- |
| Detail atlas | fragment | up to 2 texture fetches for the four-variant cross-fade | every frame |
| Baked ambient occlusion | world upload | 16 height samples per output texel, half resolution | once per realm |
| Directional shadow | fragment | 3 bilinear height taps, land fragments only | every frame |
| Contours and hachures | fragment | `fwidth` and two noise fetches, no texture taps | every frame below zoom 1.15 |
| Wear field | frame | two typed-array passes and one encode | every frame, upload throttled to about 8 Hz |

Measured on the workspace CPU (Node 26, calling the same modules the browser
calls) for a standard realm with 704 × 704 height texels:

| Operation | Time |
| --- | --- |
| Ambient-occlusion bake, stride 2 (352 × 352 bytes) | 6.6 ms |
| Ambient-occlusion bake, stride 1 (704 × 704 bytes) | 30.8 ms |
| Wear advance, 352 × 352 cells | 0.28 ms per frame |
| Wear encode, 352 × 352 cells | 0.54 ms per upload |

The occlusion bake is the only visible hitch, and it runs once per realm load
inside `uploadWorldData`, never per frame. Half resolution is deliberate: the
term is low frequency and the shader samples it with `LINEAR`. The shadow march
sits inside the land branch, so deep water never pays for it.

Memory: the wear field and its targets are two `Float32Array`s of
`ceil(width × 2) × ceil(height × 2)` cells, about 1 MB together for a standard
realm, plus a 0.5 MB RGBA byte buffer for the upload. The occlusion texture is a
single `R8` at half resolution. The terrain detail atlas is a 2048 × 1024 RGBA
texture (8 MiB) uploaded once per WebGL context; it is not re-uploaded while
the realm runs. The atlas trades memory for 256 px detail tiles and four
seamless variants per material.

## Measured values

### Cloud sandbox browser (no GPU access)

The benchmark page runs in the cloud browser, but that browser reports only the
generic renderer string `WebKit WebGL`. `gl.finish()` returns without waiting
for rasterisation, and `EXT_disjoint_timer_query_webgl2` never returned a
result. The values below are therefore **command submission time only**; they
decrease with zoom instead of increasing, which is the opposite of real shader
cost. They prove the page and the draw path work, not how fast the terrain is.

| Level | Zoom | Draw median (submission) | Draw p95 | Frame median | Frame p95 |
| --- | --- | --- | --- | --- | --- |
| Landscape | 0.30 | _not captured_ | — | — | — |
| District | 0.95 | 0.08 ms | — | — | — |
| Rooftop | 2.40 | 0.05 ms | — | — | — |
| Interior | 4.20 | 0.02 ms | — | — | — |

Viewport: 1200 × 700. Renderer: `WebKit WebGL`. The tab was not visible, so
`requestAnimationFrame` was suspended and frame intervals were unavailable.
These rows must not be quoted as GPU performance.

### Maximum-zoom ground study

The isolated shader page above is useful for comparing shading paths, but it does
not measure the actual ground-study frame the player holds. The dedicated harness
drives the real game through Chromium WebGL2, selects a dry dense ancient wood
with saved insects and a resident herd, waits for the staged decoration cache,
and samples the real `requestAnimationFrame` intervals and the game loop's own
draw/build counters:

```sh
cd game
npm run test:ground-study
```

It writes `docs/terrain-reference/ground-study-performance.json` (override the
directory with `GROUND_STUDY_OUT`). On the cloud runner the renderer string is
`WebKit WebGL` (software SwiftShader) at 1280 × 800, so these are presentation
intervals, not a hardware-GPU claim. The static ground cache means the shader is
not redrawn on a stationary dry crop; the close-detail raster is cached on the
Canvas2D overlay and built in bounded slices. These are therefore app-owned
measurements from the real game, not a synthetic draw loop.

| Zoom | Frame p50 | Frame p95 | Frame p99 | Active p95* | World draw p95 | Build | Close tiles |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 5.40× | 16.7 ms | 25.2 ms | 42.0 ms | 23.4 ms | **0.4 ms** | 70 ms / 17 slices, max 8.2 ms | 35 / 35 |
| 7.40× | 16.7 ms | 24.4 ms | 31.7 ms | 24.4 ms | **0.4 ms** | 35 ms / 10 slices, max 4.9 ms | 25 / 25 |

\*The 5.40× raw p99 includes two host presentation stalls (58–100 ms) whose
app draw was only 0.3–0.4 ms. Active p95 excludes those stalls; the raw values
remain in the JSON. The gate is frame p95 ≤ 33 ms and world draw p95 ≤ 16.7 ms,
and the close pass must stay at or below the visible-tile count, draw the
fauna herd, keep zero simulation samples while paused, avoid cache churn, and
keep the largest build slice under 16.7 ms.

### Hardware GPU

**Still to measure.** No real GPU is reachable from the cloud workspace, so
this table is intentionally empty until the page is opened on the target
machine. Run the page there (keep it in the foreground) and add a row with the
renderer string it reports. A browser at 60 Hz caps the frame median at about
16.7 ms; use the draw median and p95 to compare zoom levels, and the frame p95
to spot missed frames.

| Level | Draw median | Draw p95 | Frame median | Frame p95 |
| --- | --- | --- | --- | --- |
| Landscape | _pending_ | _pending_ | _pending_ | _pending_ |
| District | _pending_ | _pending_ | _pending_ | _pending_ |
| Rooftop | _pending_ | _pending_ | _pending_ | _pending_ |
| Interior | _pending_ | _pending_ | _pending_ | _pending_ |

#### Recording a hardware row

The cloud workspace has no GPU. Its browser reports only the generic software
renderer string and `gl.finish()` does not wait for rasterisation, so no
hardware numbers can be produced there. To record a row:

1. Open the page on the target machine in the foreground, at the resolution you
   want to document.
2. Save the report with the **Download JSON** button, or open the page with
   `?json=1`; the file contains the renderer string, viewport, WebGL version and
   the draw median/p95 for each level (`window.__terrainPerf` has the same
   object).
3. Add one row per level under a heading named after that renderer string and
   keep the viewport size in the caption.
4. Never compare software rows with hardware rows; they measure different
   things.

### Biome identity overlay (576 × 576)

The 1.2.22 identity layer draws a soft biome/season vignette and up to 36
landmark anchors. It was profiled on a colossal `576 × 576` realm (seed
`427919`, 36 anchors, one visible at both test cameras) with the layer toggled
off and on in the same settled view. Each arm drew 267 frames after warm-up.

Before 3.48.1 the haze created a full-screen radial gradient on every frame. It
now draws a cached offscreen sprite keyed by canvas size, biome and season.

| Zoom | Identity layer | Avg frame | p95 frame |
| --- | --- | --- | --- |
| 0.30 | off | 16.92 ms | 16.77 ms |
| 0.30 | on, before cache | 17.04 ms | 22.27 ms |
| 0.30 | on, after cache | 16.67 ms | 16.80 ms |
| 0.30 | off, after cache | 16.67 ms | 16.73 ms |
| 0.95 | on, after cache | 16.67 ms | 16.80 ms |
| 0.95 | off, after cache | 16.67 ms | 16.73 ms |

The 16.67 ms average is the 60 Hz frame cap, not a measurement floor of zero:
the important change is the removal of the 22.27 ms p95 outlier. After the
cache the on/off p95 difference is at most 0.07 ms at both distances. The
decoration raster is cached by the existing detail layer and is not in this
per-frame comparison; it is rebuilt only when the view or season bucket
settles.

### Weather overlay

The snowfall and rain are drawn in screen space after the terrain pass, so
they cost a flat amount per frame independent of zoom:

| Effect | Particles | Cost per frame |
| --- | --- | --- |
| Snow | 170 flakes | 0.40 ms |
| Rain | 160 streaks | 0.15 ms |
| Clear | — | 0 ms (early return) |

Viewport: 1440 × 900, software rendering (`WebKit WebGL`). The overlay only
touches a 2D canvas and is capped by the particle counts above, so it scales
with the frame area rather than with the terrain detail.

### Canvas device-pixel backing

The live map canvas and the terrain detail canvas are no longer pinned to one
backing pixel per CSS pixel. `renderScaleForSetting(setting, dpr)` in
`js/presentation/camera.js` expands the player's render-scale setting by the
part of the device density that setting has asked to keep:

```
base        = clamp(setting, 0.25, 1)
density     = min(max(dpr, 1), 2)
deviceShare = 1 + (density - 1) * clamp((base - 0.5) / 0.5, 0, 1)
effective   = clamp(base * deviceShare, 0.25, 2)
```

At DPR 2 the interaction scales are 2.00 at 100%, 1.445 at 85%, 0.98 at 70%,
0.50 at 50% and 0.25 at 25%. DPR 3 is capped at 2.0, so a phone never pays for
nine device pixels per CSS pixel. At DPR 1 every row is unchanged.

The 70% row is the cheap interaction raster, not the final still. When a
low-end camera, zoom and canvas stop changing for **700 ms while paused** (or
3 min during live play), the game loop promotes the live backing store to the
capped device density, reveals the small patch the camera is reading and
rebuilds the terrain progressively. The player's saved setting stays 70%; the
promoted backing is a still raster. Any drag, zoom, resize or content change
demotes it to 0.98 at once, and the next settle promotes it again. Paused
still frames draw every 2.5 s and live stills every 1 s, so the full-density
surface does not spend the weak frame budget on every vsync. The slow sun and
season bucket is frozen for the life of a paused still; roads, buildings and
exploration still refresh it.

The same rule sizes `state.canvas` and `state.terrainCanvasEl`, so rivers,
fields, units, buildings and text share one backing scale. The promoted
low-end still is **1200x1116** over **599x558** CSS pixels at DPR 2: an
effective scale of **2.00**, equal to the 100% path. Its terrain raster scored
**4.18 / 2.91 / 4.05 / 2.93** (default, zoomed in, zoomed out, panned) against
the same **4.18 / 2.91 / 4.05 / 2.93** for the four scenes after switching the
same page to 100% with the visible Settings control. A resize preserves
the last complete terrain raster in a sibling canvas, hides the cleared terrain
layer, builds the new detail offscreen and swaps it in whole; the tabletop plate
is not composited over that preserved ground. The proof waits for the live
`isTerrainDetailSettled()` key and also asserts the backing store is CSS ×
effective scale (within one CSS pixel for layout rounding).

```sh
cd game
npm run test:terrain-sharpness
```

`tests/browser/terrain-sharpness-proof.mjs` drives the visible start form and
zoom controls at 1440 × 900 DPR 1 and at 600 × 900 DPR 2 with a 4× CPU throttle.
It captures default, zoomed-in, zoomed-out and panned stills, a live coastal
view and a live river view; measures dark share and local sharpness; resizes
each viewport and zooms before the rebuild settles; and checks that no frame
shows the dark cold-build fill or a plate over the preserved ground.

`drawRiverNetwork` in `renderer.js` is the only owner of channel geometry. The
per-cell channel stamping was removed from `paintWaterHydrology`. The Terrain
layer draws the river before roads and the Water layer draws it after the wash,
so one smoothed ribbon supplies both views. It is stroked as a dark bank, a
rim and the water surface; bridges and fords draw above it. The live proof reads
the canvas bitmap rather than the page screenshot, excludes buildings and roads
as occluders, and requires centreline water, bank land on both sides and
adjacent-pair continuity over three seeds. On the accepted 3.119.7 commit the
main reach kept **37** samples, centre water **1.0**, coverage **1.0**, banks
**1.0/1.0** on canonical and mirror; the phone reach kept **37** samples with
**9/9** bank runs at the full 2.00 rest scale. The desktop
and phone stills each contain several separate reaches; every reach is
continuous and carries its own dark bank on both sides.

Far water has no stamped wave, foam, glint or surf lattice. The 3.119.7 tree
keeps one owner for river geometry and restores close-view reefs, sandbanks and
ice as sparse ecology. `drawCoastWater` hashes each cell with
`detailRoll < 0.22`, draws at most one sparse ecology cluster (up to three
overlapping reef lobes, two ice marks and one sandbank ridge), and joins the
three reef lobes into one coral patch. The deleted `drawWaterGlint`,
`drawShoreFoam`, `landWithinTiles`, `surfShore`, `waterVisible` and `wavePath`
paths stay deleted. `waterDetailVisibleAt(zoom, renderScale)` remains the **1.6
CSS zoom** gate for live detail, while baked wildlife uses
`waterDetailVisibleForCell(cellPx)` so its result cannot change with cache
timing. Coast ecology is drawn only by the live terrain detail pass; its sparse
hash is what prevents a tile grid, not the wildlife gate. The tile-period detector found **2** paired lattice pads in **204**
coast tiles on both hosts against **204** in the synthetic negative fixture,
below the **14.28** threshold; seed 7 and seed 99 each found **1**. The river
detector found **2** in **165** tiles against **11.55**. Phone coast and phone
river each found **2** in **132** tiles against **93** negative pads and the
**9.24** threshold. The full stills show clean open water at both profiles,
with no pale wave, foam, glint or wildlife lattice.
`tests/presentation/water-detail-zoom.test.js` pins both thresholds,
`water-detail-wiring.test.js` runs the real painter and pins the coast and
wildlife gates, and `scripts/build-runtime.mjs` checks the packaged live call
sites, the sparse gate and the absence of the deleted glint, foam and
`landWithinTiles` helpers and the wave/visibility paths. The same live
proof records `exploredRevision`, `exploredTiles` and `frontierExplored` before
and after promotion: **2 / 3725 / 0** in every snapshot.
`tests/presentation/rest-sharpness-knowledge.test.js` and the packaged-bundle
grep reject a `revealArea()` call on the paused or sharpening path; a
deliberately re-added call produced a captured red run in
`artifacts/player-session-final/reveal-guard/red-run.txt`.

### Low-end budget with the device backing

The 70% low-end profile was rerun at 600 × 900, DPR 2, 4× CPU throttle against
the mature 25-year fixture (seed 20261108). Effective render scale was 0.98.
The accepted first-attempt guard at `7e9a98ff` recorded:

| Phase | Frames | Median | p95 | Frames over 33 ms | Frames over 50 ms | Long tasks |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Quiet loaded advanced realm | 715 | 16.7 ms | 16.7 ms | 0.559% | 0% | 0 |

The open trade-panel phase also passed its published 55 ms p95 / 2-long-task
ceiling in the same run with **179** frames, **16.8 ms** p95 and **0** long
tasks. Both stay inside the shipped 55 ms p95 / 50-long-task
budget and the stricter 33 ms quiet threshold. After the pause settles, the
same 70% profile promotes to the full 2.0 backing store and the rest window is
measured separately against the same budget. The low-end preset pays for the
extra device pixels only on the still, never while the player drags or zooms.
