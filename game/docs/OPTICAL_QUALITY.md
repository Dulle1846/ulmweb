# Optische Qualität 1.6

<!-- release-facts:start -->
**Release facts (generated from `release-manifest.json`):**

**Version:** `3.114.0` · **runtime commit:** [`ce72837`](https://github.com/Dulle1846/ulmweb/commit/ce7283733d0bed1404cc7fd972756a9ea7877b5a) · **full suite:** 2027/2027 passed

**Runtime deploy:** [run 47990634078](https://github.com/Dulle1846/ulmweb/actions/runs/47990634078) attempt 1 · **full browser matrix:** [run 47990634035](https://github.com/Dulle1846/ulmweb/actions/runs/47990634035) attempt 1

| Proof viewport | Coverage | Artifacts |
|---|---|---|
| desktop 1000×700 | 60 frames · p95 16.9 / 17.5 / 17.6 ms | [JSON](/proofs/optical-quality-live-3.114.0-1000x700.json) · [sheet](/proofs/optical-quality-live-3.114.0-1000x700.png) |
| portrait 390×844 | 60 frames · p95 17 / 17 / 17.3 ms | [JSON](/proofs/optical-quality-live-3.114.0-390x844.json) · [sheet](/proofs/optical-quality-live-3.114.0-390x844.png) |

`/version.json` is authoritative for the live docs/test head; `release-manifest.json` is the single source for version, proven runtime commit, test count, deploy/matrix identities and both proofs. The runtime deploy above is the deployment that first shipped this runtime; a later docs/test-head deployment serves the same runtime and is identified by the live receipt.
<!-- release-facts:end -->

**Status:** implemented and verified in Chromium Canvas2D and in the test-only WebGL2 reference path (the shipped game forces Canvas2D), and live in the current release. The generated block above is the only source for the version, runtime commit, test count, deploy/matrix identities and both proof p95 values. The release gate is the same-SHA full browser matrix (including the 4x-throttled cold-start comparison) and the Pages deploy; production is current only when `/version.json` names the deployed commit. Both the 1000×700 and 390×844 60-frame proofs come from the deployed origin, so the earlier desktop-only scope is closed; the current run recorded only the two known Canvas2D `willReadFrequently` diagnostics, with no autoplay or AudioContext warnings. The restored 0.52–0.58 band draws the complete authored tier: 2-tile base raster, full canopy and understory, with zero alpha wrappers per bake; the 0.49 transition bake creates at most eight wrappers and reuses each many times. Cached-vs-fresh bake parity is zero mismatches in both viewports. The ten `points` entries in `release-manifest.json` bind each 1.6.1–1.6.10 acceptance to the exact frames that measure it; `tests/presentation/optical-quality-live-proof.test.js` re-runs those measurements in both proofs instead of checking only that a frame exists.

### Live 3.114.0 proof

Both 60-frame proofs were captured from the production origin at runtime
`ce72837` after the Goblin Tide ambience shipped. Desktop p95 is
`16.9 / 17.5 / 17.6 ms` and portrait p95 is `17 / 17 / 17.3 ms` for the
restored 0.52/0.55/0.58 forest band, all inside the 33 ms budget. The tropical
understory probe retries only when a stale raster is still presenting; a missed
attempt is now removed from the proof instead of inflating the required
60-frame record, so a real retry cannot silently create a 61-frame artifact.


### Live 3.113.27 single-reading proof

The current deploy was measured twice through the same 60-frame harness, once at
1000×700 and once at 390×844, after water highlights and night windows were
switched to the frame's single daylight reading (the daylight overlay, aerial
wash and shadow painters still derive their own readings from the same state).
Both runs recorded the deployed marker and commit, captured all 60 frames and passed every browser assertion;
there were no page errors beyond the known AudioContext and Canvas2D warnings.
The 0.52/0.55/0.58 band drew 853/757/757 authored trees with 62 understory
passes on desktop and 548/498/471 with 32 in portrait, and cached-vs-fresh bake
parity was zero mismatches in both viewports. The measured p95 values are in the
generated block above; the point-to-frame evidence is the same ten-point set
that 3.113.26 proved.

### Live 3.113.26 dual-viewport proof (previous release)

The current deploy was measured twice through the same 60-frame optical harness,
once at 1000×700 and once at 390×844, with seed 20261104, render scale 1,
Canvas2D and the clock paused. Both runs recorded the deployed marker and commit
in their own metadata (`source.mode: deployed`), captured all 60 frames and
passed every browser assertion. There were no page errors; the only diagnostics
were the known AudioContext-until-gesture and Canvas2D `willReadFrequently`
warnings.

The player-visible measurements:

- **1.6.1 / 1.6.2, shadows and sun** — at 06:15 the exterior hull throws west
  (`shadow.x -56`) and at 17:45 east (`+56`); noon uses `elevation 1.02` and a
  short northward reach. Roof and body pools reach both canvases, and at 23:00
  the shadow alpha is zero while roof-anchored window lights take over (2 on
  desktop, 1 in the portrait crop). The four solar azimuths are distinct.
- **1.6.3, time-of-day light** — the composed night frame is measurably darker
  than noon: building-pixel mean 81.12 vs 114.27 on desktop and 89.63 vs 126.77
  in portrait.
- **1.6.4, fog** — six seeded banks lift the same-camera scene mean from 102.74
  to 110.04 luma on desktop and from 107.04 to 113.52 in portrait; the clear
  reference has zero banks.
- **1.6.5 / 1.6.6, wind and water** — the spring wind pair changes its composed
  hash. Both water frames sample five live hydrology ripples and change only
  blue-water pixels; the two crops keep their pixel count but change signature.
  Floodplain ground stays excluded.
- **1.6.7, particles** — pollen, firefly and leaf frames paint moving motes in
  both viewports; the snow-covered winter frame records `none`, because frost is
  the clear-air winter case and yields to snow.
- **1.6.8, haze** — the aerial wash measures 0.123 at 0.09×, 0.0388 at 2.4×,
  0.018 at 5.4× and 0.201 in fog in both viewports, so distance and fog
  strengthen it without a tier step.
- **1.6.9, zoom budget** — the 0.52/0.55/0.58 band stays inside the 33 ms p95
  budget in both viewports and draws 853/757/757 authored trees with 62
  understory passes on desktop, 548/498/471 with 32 in portrait. The 0.49
  transition creates wrappers; the full-detail bakes create none.
- **1.6.10, no abrupt changes** — every entity LOD boundary is sampled five
  times. Centre blends are 26/50/19/0 on desktop and 26/41/16/0 in portrait for
  the 0.14/0.55/1.55/4.4 boundaries; the largest luma delta stays below 2.5×
  its median. Both the manual camera and the real rAF path spend seven frames
  in every 1→2, 2→3 and 3→4 handoff, with a largest weight step of 0.18359375.
  Cached-vs-fresh bake parity is zero mismatches at all three bands in both
  viewports.

### Live 3.113.25 proof

On 2026-12-07 `/version.json` on `https://kings-and-cards.pages.dev` returned version
`3.113.25`, commit `6e323d22f34252a03d76e9f911c2c237258e982d`, branch
`ulmweb-branch`, `builtAt 2026-12-07T11:38:31.257Z`. The same 60-frame optical
proof then ran against that deployed origin (seed 20261104, 1000x700, render
scale 1, Canvas2D, clock paused) and recorded the deployed marker in its own
metadata as `source.mode: deployed`. All 60 frames were captured and every
browser assertion in the run passed; the ten `points` entries are the narrative
acceptance for those measurements, not ten separate boolean results. There were
no page errors; the only diagnostic entries were the known
AudioContext-until-gesture and Canvas2D `willReadFrequently` warnings.

The player-visible measurements from that live run:

- **1.6.1 / 1.6.2, shadows and sun** — 06:00 and 18:00 put the sun on the
  horizon (`elevation 0.02`); the 06:15 exterior throws its hull west
  (`shadow.x -56`) and 17:45 throws it east (`+56`), while noon has
  `elevation 1.02` and a short northward reach (`shadow.y -18.0`). Six rooftop
  hulls and six body pools reached the canvas at each of those sun positions.
  At 23:00 both counters are zero and the shadow alpha is zero; warm windows
  replace the solar footprint.
- **1.6.3, time-of-day light** — the same composed scene averaged 114.10 at
  noon, 114.86 at dusk and 81.01 at 23:00 luma. The 23:00 frame records two
  roof-anchored window lights.
- **1.6.4, fog** — the fog frame drew six seeded banks and lifted the scene
  mean from 102.70 to 110.05 luma at the same camera and zoom; the clear
  reference had zero banks.
- **1.6.5 / 1.6.6, wind and water** — the spring wind pair and the water pair
  each changed their composed frame hash at the same state. The water pair
  sampled five live hydrology ripples and changed only blue-water pixels:
  62,785 blue pixels kept the same count but changed signature from
  `3055120554` to `4227040021`. Floodplain ground is excluded by the sampler.
- **1.6.7, particles** — spring pollen (23), summer-night fireflies (23) and
  autumn leaves (23) reached the canvas. The winter reference frame is
  snow-covered and correctly records `none`; frost is the clear-air winter
  case and yields to falling snow.
- **1.6.8, haze** — the aerial wash measured 0.123 at 0.09x, 0.0388 at 2.4x,
  0.018 at 5.4x and 0.201 in fog, so distance and fog strengthen it without a
  tier step.
- **1.6.9, zoom budget** — from 0.09x to 5.4x the motes rose 7/14/21/27/32,
  water samples 66/97/126/149/170 and night lights 16/44/71/93/112. Fog banks
  stay at zero in clear weather. The counts are continuous and bounded.
- **1.6.10, no abrupt changes** — both the manual `updateCamera(1/60)` and the
  browser rAF path spent seven frames in every 1→2, 2→3 and 3→4 handoff with a
  largest weight step of 0.18359375. The centre frames painted 26, 50 and 19
  two-tier entities. Boundary luma medians/maxima were 10.12/10.23,
  15.19/16.46, 15.53/15.61 and 10.22/11.49, all well below the 2.5× limit. The
  seven-frame forest fade had a largest step of 6.97 luma. The 0.49 transition
  created 2 wrappers and reused them 783 times; 0.52/0.55/0.58 created none.
  Cached-vs-fresh bake parity was 0 mismatches over 586×481 pixels at each of
  those three bands, and the 0.49 partial-fog frame kept its centre at 83.6
  luma against a 15.2 fogged corner.
- **Performance** — presented-frame p95 at 0.52/0.55/0.58 was
  17.1/17.0/17.2 ms, with 853/757/757 authored tree draws and 62 understory
  passes; 0.55 and 0.58 remain under the 33 ms full-strength gate. This is
  software Canvas2D, not a hardware-GPU claim.

The run writes the same sheet and metadata as the committed reference. The live
metadata is preserved at
`docs/terrain-reference/optical-quality-live-3.113.25.json`; the reference
sheet is `docs/terrain-reference/optical-quality.png`. The measured runtime
tree `6e323d2` passed 1991/1991 tests and first-attempt matrix `47811490583`.
The `4d9a32a` deploy adds this documentation and its numeric regression and
removes one unused cached shadow from the building light path; its receipt names
1994/1994 tests, a passed `npm run test:e2e` job and first-attempt matrix
`47830475663`, including the 4x-throttled swamp cold-start comparison. The live
page was measured at `6e323d2`; the cleanup does not change a rendered pixel,
and `/version.json` is authoritative for the latest docs/test head. Scope: this visual
proof is a 1000x700 desktop viewport; low-end behavior is separately exercised
by the 4x-throttled cold-start gate, and portrait fog wrapping is covered by
the unit suite, not by a current 390x844 live capture.

### Live 3.113.24 proof (previous release)

On 2026-12-07 the live page `3.113.24` at `b94ffef` (its receipt names `aa5c4a0` as the proven runtime tree) rendered a founded realm (seed 20261104, 1000x700, render scale 1, Canvas2D) at the restored band. At 0.52/0.55/0.58 the live bake reported the same 2-tile base step as 0.95, `treeBlend 1` and `clusterLod "canopy"`. The 0.55 and 0.58 frames each drew 757 authored trees and 62 understory passes; 0.52 drew 853 because its wider view contains more tiles. The 0.55 bake reported **0 wrappers created and 0 reused**: at full detail the bake alpha is 1, so `fadingContext()` returns the raw context. The wrapper path is exercised by the 0.49 transition, which created 2 wrappers and reused them 768 times on this live run; the committed reference records the same order of magnitude. A tropical realm at 0.55 recorded a settled bake with 902 authored tree draws and 310 jungle-understory calls. Presented-frame p95 was 17.2/18.0/16.9 ms at 0.52/0.55/0.58. After the paused probe, resuming the simulation advanced the tick from 62 to 65, with zero page, console or failed-request errors. The evidence is `docs/terrain-reference/live-forest-055.json` plus the settled screenshots `live-forest-055.png` and `live-forest-055-tropical.png`.

A docs-only deploy can move `/version.json` to a newer commit without changing the runtime; `deployment-receipt.json` keeps `aa5c4a0` as `runtimeHeadSha` and names the docs commit as `headSha`. The live page that was measured was `b94ffef`; its runtime tree is the same `aa5c4a0` tree.

The realm already had a seasonal sun, a cached terrain layer, authored trees,
weather overlays and five zoom bands. 1.6 does not add a second renderer or a
second world model. It completes one **presentation-only optical layer** over
those existing seams. 3.113.16 gave roofs, trees and every visible body one
weather-aware sun footprint and made a sun change re-bake the canopy shade at
the control's quarter-hour step. 3.113.17 finished 1.6.1 and 1.6.2: the sun now
follows a real daily arc with the horizon at 06:00/18:00, the WebGL ground
shader reads the same vector and horizon ramp as the authored shadows, and
golden hour throws a readable long footprint on roofs, bodies, districts and
canopy pools instead of an almost-noon one.

- `js/presentation/rendering/daylight.js` owns the shared solar vector, the
  daylight veil, the projected `shadowHullInto()` / `expandShadowHullInto()`
  footprint and the `buildingShadowFor()` / `nightLightFactor()` reads.
- `js/presentation/rendering/optical-atmosphere.js` owns the bounded screen
  effects: fog banks, water highlights, seasonal motes, night windows and the
  aerial wash. It exposes pure samplers for the tests.
- `building-art.js`, `entities.js`, `terrain.js` and `renderer.js` call that one
  layer in their existing draw order. No simulation field, save field or tick is
  added.

The important invariant is **continuity**. Every new effect receives a
continuous budget derived from zoom, render scale, particle setting, forest
performance mode and reduced motion. There are no hard on/off zoom switches in
the optical path; `0.09x`, `0.3x`, `0.95x`, `2.4x` and `5.4x` are samples of the
same functions, not separate effect tables.

### 1.6.1/1.6.2 deep pass — one sun for every surface

The sun used to keep a seasonal base and add a small daily term, so a summer
sunrise was already about 47° above the horizon and its footprint looked almost
like noon. The solar arc is now `sin((hour - 6) / 24 × 2π)` scaled by a
continuous mid-season noon height (spring `0.78 rad`/45°, summer
`1.02 rad`/58°, autumn `0.72 rad`/41°, winter `0.5 rad`/29°): the sun sits on
the horizon at 06:00 and 18:00, highest at midsummer noon and below ground at
midnight. The seasonal height blends with smoothstep across season boundaries,
so shadows move over days instead of snapping when a season ends. Relative to
its own noon reach, a 06:15 roof reaches about 2.15× at midsummer, 1.5× in
spring, 1.4× in autumn and 1.1× in winter, whose noon is already a low sun; a
body reaches 2.8×, 1.9×, 1.8× and 1.4×. The roof reach caps at the same maximum
at the summer and winter dawn, so the winter dawn ties rather than exceeds the
summer dawn.

One horizon ramp (`(solar altitude + 0.01) / 0.09`) fades every caster at once.
It starts from a faint footprint at sunrise, is already at up to 85% by 06:15
and 17:45 at midsummer (47–68% in the other seasons), reaches full strength a
few minutes later, and reaches exactly zero by 18:10. The ground shader uses the
same ramp
and the same weather table, so a foggy noon diffuses the hill shadow by the
same gain as a roof, and at 23:00 the ground carries no cast shadow at all; a
small moonlit diffuse floor keeps the contours readable without pretending the
moon is the sun. The shader's cached close-view frame now keys its sun at the
control's quarter-hour step instead of a two-hour bucket, so the ground cannot
lag behind the roofs. A district footprint is projected along the light as a
rotated bar instead of a duplicated block; a body pool uses the same reach curve
and stays attached at the feet; a canopy pool stretches along the wide crown
axis while its near edge stays under the trunk. The automatic clock fades all of
this continuously; the settings control resolves the same ramp at its own
quarter-hour step, where 06:00→06:15 is the last visible shadow step.

### 3.113.19 deep pass — a cast hull, not a moved roof

The previous rooftop painter offset a same-size rounded rectangle along the
solar vector. The district band had already been fixed to a projected bar, but
at rooftop zoom a low sun still read as a second, slightly displaced roof. The
3.113.19 pass makes the rooftop use the same projection idea at full detail.
`shadowHullInto()` builds the convex hull of the footprint and the same
footprint swept along the light (at most eight vertices, written into a
caller-owned `Float64Array`, no per-building allocation).
`expandShadowHullInto()` grows that hull from its own centre for the penumbra.
The painter fills the soft hull first and the hard hull second, with the existing
along-the-light gradient keeping the near edge grounded. A narrow contact rim
under the wall stays at noon, when the projected hull is shortest.

Three further reads make the hull physical instead of decorative. A body-height
table gives every structure type its own caster height and cap (watch tower
`1.9`, royal keep `1.6`, cottage `0.95`, curtain wall `0.45`), so a tower no
longer throws a cottage-sized shadow at golden hour. `shadowTintFor()` lifts the
blue channel from 19 at a high sun to 30 at the horizon, so a dusk footprint
keeps the cool sky instead of reading as black paint; the body pool and the
district bar now read that same tint owner. `solarShadowSoftness()`
adds a continuous low-sun penumbra on top of the weather diffusion; the clear
noon keeps softness 0, 06:15 summer reaches 0.369 and the winter dawn 0.395.
Tree canopy pools now rotate with the light (`treeShadowFor()` returns an
`angle`) instead of keeping one fixed east-west axis, so a noon wood no longer
disagrees with the roofs beside it.

The measured 32-frame proof records the projected hulls that actually reached
the canvas: 6 on the 06:00/18:00 rooftop street, 14 in the noon ground study
and 0 at 23:00. The shared diagnostic footprint at scale 1 reaches 25.0 px at
noon and the 56 px cap at 06:15/17:45, with alpha 0.270 at noon and 0.157 at
golden hour. The enlarged 06:15 and 17:45 exterior frames show one continuous
west/east band attached to the wall; the old duplicate rectangle is gone.

### 3.113.20 deep pass — one continuous handoff, one shadow-style owner

Point 1.6.10 had one remaining hard switch: `drawEntity()` chose the district
bar or the authored roof from the integer tier, so a single frame at 0.55
replaced fifty flat blocks with fifty roofs, and the same happened to badges,
bodies, interiors and health bars at their thresholds. The entity pass now owns
a symmetric continuous-zoom window around each *entity* boundary (0.14, 0.55
and 1.55; 4.4 changes the optical ground treatment, not entity art).
`entityLodAt()` returns the lower tier, upper tier and a cubic-smoothstep
weight; `drawEntity()` paints the outgoing tier at `1 − weight` and the
incoming tier at `weight`, with a centre-anchored 0.965–1.035 scale so the
silhouettes hand over instead of merely dissolving. Health bars fade in with
the 2→3 weight. The five normal presets sit far outside every window, and the
window is a fixed 6% of its threshold, so it is a few wheel notches at every
level.

The transition path is bounded and allocation-free. One module-level probe and
five cached scalars are reused by every entity in a frame; there is no
per-entity blend state and no object allocation per caster. Only entities whose
art actually changes draw twice: buildings and people at 1→2/2→3/3→4, while
enemies and deer (identical on tiers 2–4) still paint once. A dense district at
a resting preset pays exactly the old cost; during a handoff the extra draw is
bounded by the existing viewport culling and by the narrow window. The browser
proof records 56, 50 and 19 double-drawn entities at the three centre frames.

`shadowFillStyle()` was building a tint array and a fresh rgba string for every
roof and every district bar, every frame. It now keys a 512-entry bounded cache
on the packed RGB and the alpha quantized to the same 0.001 precision as
`toFixed(3)`, and clears once on overflow. The returned string is byte-identical
to the old function (verified over 20,000 altitude/alpha combinations), so this
is a churn fix, not a visual change. Caster height also has one owner:
`building-shadow-height.js` exports `buildingShadowHeightFor()`, the rooftop
hull and the district bar both read it, and the old hardcoded `0.9` is gone. A
tower now throws the same long footprint in the district band as it does at
rooftop zoom.

### 3.113.21 deep pass — the camera cannot skip a window

The first pass made the blend continuous but did not own the camera that
traverses it. The exponential interpolation can cross the small 6% window in a
single frame on a preset jump: 0.09→5.4 skipped all three entity windows, and
0.3→0.95 and 0.95→2.4 crossed theirs in one or two frames. The static proof and
the endpoint live screenshots could not see this because they parked directly
at the window centre.

`core/entity-lod.js` is now the shared owner of the boundaries and the window.
It also exports `paceEntityLodZoom()`: the camera may move only to the next of
eight gates inside a window when the raw step would pass it. The gates follow
the direction of travel, never pass the requested target, and are skipped
entirely away from a boundary. The production path therefore spends at least
seven presented frames in each window even on a 0.09→5.4 preset click; at
60 fps the largest smoothstep weight step is 0.184, below the 0.2 target. A
focused test covers every ordered preset pair and the full jump at 60 and
30 fps in both directions. The browser proof drives `updateCamera(1/60)` for
the full range, then repeats the preset change through the real browser rAF
loop; both traces assert the same seven frames and maximum step per window.

The fog budget was the last whole-number switch. It moved from five-to-seven
banks to a continuous 4–7, gives every bank a fixed slot that does not depend
on the current count, and scales the last slot's alpha by the fractional
coverage. A zoom step now fades one bank while the others hold their exact
positions; the old normalised layout moved every bank by up to 11% of the
viewport when the count changed. A 100-step count sweep in the unit suite
holds position and caps the per-step alpha change at 0.02.

The software-Canvas low-end path has two deliberate call-count reductions.
Weather particles keep their positions and density but are grouped into 26
alpha steps, so a rain frame draws 24 strokes instead of 160 and snow draws
one fill per step instead of 170. Positions and the bucket plan live in fixed
typed arrays, so an unchanged weather frame allocates nothing; a unit test
caps the batches at 26 while requiring exactly all 160 rain drops and all 170
snowflakes. A* reads road speed and travel cost
from dense arrays rebuilt only when `state.roads.revision` changes, instead of
allocating two string keys and re-normalizing the road state for every
neighbour query. The warm-grid check now reads the live road object and its
revision before calling the normaliser; a focused test edits an invalid year
field, asks for two route costs, and proves the field is untouched. Weather
positions and the alpha plan also live in fixed typed arrays, so an unchanged
weather frame allocates no particles or buckets; the tests still require all
160 rain drops and all 170 snowflakes, not merely a capped batch count.
The derived values use Float64 and match the per-tile arithmetic exactly.

The district pose cache is now keyed by caster height. The shared-height change
had made a mixed district alternate heights through a one-slot cache; 60 mixed
bars re-solved the sun almost every bar. The bounded height map solves three
poses for that street and reuses all of them on the next unchanged frame. At
the 3→4 authored handoff, one solar hull is painted by the entity pass instead
of once per tier. The blend counter now requires both tiers to have actually
painted, which changes the 1→2 centre count from 56 to 26 without changing the
art.

### 3.113.22 deep pass — the 0.55 band is the authored forest

The 0.55 wood was the last visibly degraded band even though the cache work in
3.113.21 had already paid for its detail. It used the 4-tile base raster, an
impostor grid that quadrupled while the mass layer was half opaque, and no
jungle understory. The three changes now sit on one continuous tier:
`FOREST_TIER_START = 0.46` and `FOREST_TIER_FULL = 0.52`. The base raster
reaches its 2-tile step at 0.46 and keeps it through the restored band; the
authored canopy and the understory fade in through the same bake alpha from
0.46 to 0.52; the impostor lattice keeps its coarse step until the mass layer
is effectively gone (blend >= 0.98), then returns to the 2-tile base step and
the authored canopy owns the wood. At 0.52 the authored layer is alone. The understory gate is the fade itself, not a 0.50 threshold,
so the tropical fern storey fades in instead of appearing in one step.

Measured in the real 1000x700 Canvas2D reference on the founded realm's
ancient wood: 0.52 draws 853 authored trees on the same base tier as 0.95 and
62 understory passes; 0.55 draws 757 trees and 62 understory passes; 0.58
draws 757. The committed reference records 306 jungle-understory calls for a
tropical 0.55 bake; the live settled run recorded 310. The
seven fade frames measure 95.52, 88.77, 88.71, 95.68, 95.41, 94.58 and 94.48
luma at 0.46/0.49/0.50/0.52/0.55/0.58/0.60; the largest consecutive step is
6.97, inside the existing 12-luma continuity gate. Presented-frame p95 is
16.9 ms at 0.52, 16.9 ms at 0.55 and 17.1 ms at 0.58 in the committed local
reference, inside the unchanged 33 ms budget; the deployed 3.113.26 run is
recorded in the generated block above.

The diagnostics count wrappers on a completed bake, not in a benchmark. One
0.52, 0.55 or 0.58 bake creates zero wrappers; the 0.49 transition bake
creates 2 and reuses them about 770 times; the 0.46 bake creates 1 and reuses
it about 30 times. The old path allocated roughly one proxy per tile. The
committed reference JSON carries the exact counts and its generation timestamp,
so these numbers do not need to be hard-coded again. A pixel harness also
paints through `fadingContext(ctx, fade)` and through the raw context with
explicitly multiplied alphas at 0.52/0.55/0.58 (representative fades 0.35, 0.5
and 0.65) and at the real 0.49 fade. Every pair produces the same pixel hash
and the same leftover context alpha. The production cache itself is compared
at 0.52/0.55/0.58: a fresh visible build is captured with the content key
frozen, then the normal settled cache refresh paints the same view, and every
pixel and the full-layer hash match. The proof asserts that the second build
serial advanced and that the refresh used the staged path, so an unchanged
canvas cannot pass. The fog proof now covers both the partial
0.49 transition and a fully restored 0.52 bake with an explored pocket.

The proof caught a real context-lifetime defect on the way. A bake reuses its
staging canvas, and a partial fade left `globalAlpha` at the fade value on that
context. The first complete bake after 0.50 therefore drew the restored .52
wood at two-thirds alpha: 79.2 luma instead of 95.5, washed out until the next
rebuild. Both detail and overlay builds now reset alpha, composite, filter and
the clip/transform state before painting and before copying a completed stage.
The same .50 -> .52 step is back to 95.5 and agrees with 0.55 within 0.3 luma.

What remains: the browser proof is software Chromium in this container, so it
is a Canvas2D pixel and frame-time proof, not a hardware-GPU benchmark on a
specific low-end device. The real pixel-equivalence assertion runs in the
browser optical gate (`npm run test:optical-quality`), not the Node `npm test`
suite, which has no Canvas. The 0.46-0.52 approach still paints the mass and
authored layers together as the crossfade; the restored 0.52-0.58 band itself
uses the authored layer alone. No tier reduction remains at 0.55.

## The ten points

| Point | Player-visible result | Implementation | Evidence |
|---|---|---|---|
| **1.6.1 Dynamic shadows** | Rooftops, district footprints, trees, villagers, soldiers, deer and the WebGL ground share one daily sun. A roof casts the projected hull of its footprint, not a displaced copy of the roof, with its own type height, a contact rim, a low-sun penumbra and a sky-tinted fill. At midsummer golden hour it throws a footprint more than twice its noon reach (1.5× in spring, 1.4× in autumn, 1.1× in winter, whose noon is already low); noon keeps it short and northward. Fog, rain, snow and storms diffuse every roof and body footprint without switching it off or rotating it, while baked canopy pools follow the sun, season and azimuth (weather never forces a swamp re-bake). No solar footprint survives below the horizon, on the canvas or in the ground shader. | `solarVector()`, `solarHorizonFactor()`, `seasonalSunHeight()`, `shadowHullInto()`, `expandShadowHullInto()`, `shadowTintFor()`, `solarShadowSoftness()`, `buildingShadowFor()` and `entityShadowFor()` in `daylight.js`; the shared type height owner in `building-shadow-height.js` and the hull painter in `building-art.js`; projected district bars and `paintEntityShadow()` in `entities.js` (a one-pose body cache and a bounded per-height district cache, so a mixed district no longer re-solves the same sun); the turning tree pool in `terrain.js`; `terrainSunState()` in `terrain-webgl.js` drives the shader's slope, step and strength from the same curves. | `optical-quality.test.js` covers azimuth/length, weather gain, penumbra softness, the below-horizon cutoff, the drawn entity ellipse and a real rooftop hull that must paint one polygon path (never an offset rectangle). `terrain-sun.test.js` proves the shader reads the same vector, horizon and weather gain and reports zero strength at 23:00 and 18:10. `daylight.test.js` requires a horizon-level dawn sun in every season, a summer golden-hour roof/body reach of at least 1.8× noon, a convex hull that contains its footprint, a blue-shifting golden-hour tint, a full-day continuity sweep and a continuous seasonal height across every boundary; `optical-quality.test.js` draws a real district building and asserts its projected bar rotates from east at 17:45 to north at noon and disappears at night. The browser proof records a noon frame, the same noon in fog (alpha below half, reach unchanged, penumbra wider), a 17:45 villager, a 23:00 villager with none, a noon rooftop, exterior 06:15/12:00/17:45 frames, a winter-dawn frame, the same house at the district band at noon and 17:45, and the same wood at noon and 17:45. It counts the projected hulls that reached the canvas: 6 on the dawn/dusk street, 14 at noon and 0 at 23:00. The 06:15 exterior frame measures the dark-minority percentile on the west and east side of an open-ground building; the west side must be darker. Shadows live on the world canvas, outside the cached building sprite, so a long winter reach cannot be clipped. |
| **1.6.2 Sun position** | Dawn, noon, dusk and midnight produce different shadow directions, lengths and light; moving the control turns every roof, body, district footprint, tree pool and the ground shader, not only the rooftops. | `solarVector()` returns elevation, signed altitude, azimuth, direction, `shadowX`/`shadowY`, a bounded step and the horizon factor. `daylightState()` shares the same daily sine. `beginOpticalFrame()` records the reading once per frame. The terrain content key and the shader's close-view cache both quantise the hour at the control's quarter-hour step. | Four building frames at 06:00, 12:00, 18:00 and 23:00; JSON diagnostics record elevation, azimuth, direction and alpha. `daylight.test.js` proves a horizon-level dawn/dusk in every season, a higher summer noon than winter, a continuous seasonal height and a longer ground-march step at dawn; `terrain-sun.test.js` proves the shader moves with the same vector and does not jump at a season boundary. |
| **1.6.3 Time-of-day lighting** | Dawn/dusk warm the sun-facing side; night cools the map; warm windows fade through dusk instead of switching at midnight. | `daylightState()` returns a continuous `gradientStrength` and a mixed colour; `drawDaylightOverlay()` uses the same gradient mode at every hour, with all stops converging to the flat veil at strength 0. The night veil is `0.44 × night × season` (0.396 in summer, 0.519 in winter, blended across the calendar so late autumn does not step darker at the boundary). `nightLightFactor()` and `drawNightLights()` place two roof-anchored warm panes and a soft glow over real buildings; the winter window boost and the morning mist weight blend through the same continuous phase. | Unit tests sample the full 04:00–08:00 and 16:00–22:00 shoulders at one-minute steps and require no alpha step above 0.01, including the night-phase boundary at solar altitude −0.15; the calendar test checks every season boundary for the veil, window boost and mist; a recorder test proves the overlay stays in gradient mode across the 05:24–05:30 and 18:24–18:36 boundary samples, and the aerial colour is checked for a smooth channel change at both boundaries. The 23:00 frame requires `nightLights > 0`; every frame records phase and alpha. The calendar-boundary pair uses the seeded weather fog at 23:00; the separate seasonal morning-mist curve is covered by the calendar unit test, not by that pair. The player sheet includes the same founded realm at 23:00, where the corner sample falls to a moonlit blue and the windows are lit. |
| **1.6.4 Fog** | Fog weather becomes four to seven slow, seeded banks over the lit world instead of a flat green wash. The count is fractional with zoom, and each bank keeps a fixed slot identity so a budget change fades one bank instead of rearranging the field. The banks drift and wrap fully offscreen, so no bank teleports from one edge to the other. | `fogBanks()` / `drawFogBanks()`; a low per-frame veil (`0.008` core, `0.035` mid, `0.11` edge) plus four to seven seeded, stratified banks at `0.30–0.48` alpha. Each bank is a four-lobe radial sprite drawn at `2.1×` its `0.085–0.175` viewport-axis radius, so the core stays dense and the gaps stay green. Drift wraps per bank around the frame centre with a span that covers the square sprite's half-extent plus half the viewport (`0.7` x, `0.82` y minimum, wider on portrait and 16:9), so the jump happens with the whole sprite offscreen at every aspect. The count and size are budget-capped. | A same-camera, same-zoom, same-day clear reference frame and the `fog` frame require `fogBanks >= 3` and a measured scene-luminance lift; unit test proves deterministic drift, the seven-bank cap, 1,200 quarter-second steps with no visible bank jump above 0.02, and fully offscreen wrap endpoints at 390x844, 1000x700 and 1600x900. The player fog frame shows local banks over the village, not one uniform tint. A 100-step count sweep proves every surviving bank keeps its position and the fractional bank's alpha changes by at most 0.02 per step. |
| **1.6.5 Vegetation in wind** | Above 0.55×, grass, the forest understory and loose canopy leaves move every frame; exactly at 0.55× the overlay alpha is still zero, and it ramps to full strength by 0.77×. Below that the crowns are a baked landscape silhouette that refreshes on the settled season/tick path, not a per-frame layer. The live tufts are deliberately not drawn at 0.09×, where a cell is under three pixels. | Existing canopy wind; `drawGrasslandWindOverlay()` gains a bounded forest-understory pass plus two leaf clusters above each stable forest candidate, cached independently of the zoom fade. All loose leaves share one path and one fill per frame. The overlay advances on `performance.now()/1000` (or the explicit test clock), not `state.tick`, so it keeps moving between 750 ms simulation ticks; reduced motion still freezes it. `opticalWindMultiplier()` drives the seasonal motes. | Understory unit test checks the live stroke and asserts every loose leaf is batched into one fill, repeats the exact same clock, and proves the leaf x positions move on a later clock while `state.tick` is frozen; a zoom-through test proves the wind cache is not cleared by the fade. The leaf pass fades continuously with zoom instead of switching at a threshold. A tile-cache key change (weather, day bucket, wind step) keeps the previous generation for exactly two draw frames so the field does not blink, but never writes those old tuples into the new cache; after the bridge expires they are dropped and every tile is recomputed, with a test that proves the fallback reaches zero. The spring/wind hash pair is only a smoke check because pollen also moves. The crown silhouette itself stays baked, while the loose leaves visibly respond per frame. |
| **1.6.6 Water animation** | Rivers, lakes and other open water carry small highlights that rotate and breathe; floodplain ground is damp land and is deliberately excluded. Ice fades the highlights out continuously between 0.55 and 0.75 cover instead of switching them off at one value, and unexplored cells stay excluded. | `waterRippleSamples()` reads the live hydrology grid and excludes floodplain ground; `drawWaterMotion()` paints a capped sample of arcs over the cached water wash. Each arc advances its start angle with the presentation clock, so the highlight travels instead of ticking in place; a negative sweep is drawn anticlockwise so every arc keeps its short authored 0.78π span instead of running the long way round. | Water A/B frames show a shallow-sea surface; the proof requires a measured blue-water share plus a changed signature of only the blue water pixels in a 320×320 centre crop, so dust motes cannot fake the ripple proof. Unit test asserts live hydrology use, viewport clipping, floodplain exclusion, the 180-sample cap, the hard 6,000-cell examination cap for an empty-water viewport, a changed arc angle between two clock samples at the same hydrology, and the anticlockwise flag plus short span on a real negative-sweep arc. 3.113.25 adds a cold snowless snap: ice is evaluated from water temperature as well as snow cover, so warm water keeps highlights while a frozen river stops them. |
| **1.6.7 Particle effects** | Pollen in spring, dust in summer, leaves in autumn, sparse frost in clear snowless winter air and fireflies on summer nights that fade in and out over a one-hour shoulder. Rain, snow and fog stay owned by weather; snow cover suppresses airborne frost because the falling snow owns the winter layer. | `ambientKind()` / `ambientMotes()` / `drawAmbientMotes()`; deterministic positions and wind response, maximum 34 motes. | Four seasonal frames; unit tests cover kind selection, determinism, wind, the firefly fade, the aerial-colour boundary and the reduced-motion off path. The winter reference frame is snow-covered and records `none`, not frost; the test suite pins both that suppression and the clear-air frost case. |
| **1.6.8 View distance / aerial perspective** | The screen edge is hazier than the centre; the effect grows with distance and fog, and turns cool at night. | `aerialPerspectiveFor()` / `drawAerialPerspective()` use one cached screen-sized radial gradient and a maximum alpha of 0.28. | Every frame records `hazeAlpha`; the landscape frame is the strongest; unit test caps fog haze. |
| **1.6.9 Zoom-dependent optimisation** | Distant views use fewer motes, water samples, body shadows and window lights; close views get the full budget. The authored forest tier is complete before the 0.52 band. The mass/canopy art crossfades over 0.46–0.52, the base raster reaches its 2-tile step at 0.46, the impostor lattice stays coarse until the mass layer is effectively gone and then returns to the 2-tile base step, and the temperate and jungle understory fade with the same bake alpha. No tier reduction remains at 0.55. | `opticalBudgetFor()` derives counts continuously from zoom/render scale/particle settings; `paintEntityShadow()` accepts a continuous zoom fade instead of a tier switch. Caps: 34 motes, 180 water samples, 6,000 examined water cells, 7 fog banks, 120 night lights. | Seven fade frames and five budget frames record the tier; the test asserts the 0.52/0.55/0.58 bakes use the same base step as 0.95, draw the understory, create zero wrappers and stay under the 33 ms p95 gate. Unit tests prove the tier constants, the fade bands and that a zero-fade body pool paints nothing while a partial fade still reaches the canvas. |
| **1.6.10 No abrupt visual changes** | Preset changes and wheel zoom keep the old terrain raster while the next one is staged; the whole authored forest detail bakes through continuous ramps (forest detail 0.46–0.52, blossoms 0.60–0.66, mast 0.78–0.84, mist 0.82–0.88, close study 2.75–2.85), map contours fade over 0.52–0.58 and the coastal rim over 0.76–0.84; the optical budget is a continuous function, not a threshold table; district bars, authored roofs, badges, bodies, interiors and health bars cross-fade across every entity tier boundary; tree impostors cross-fade into authored crowns over 0.46–0.52 and the base raster reaches its 2-tile step at 0.46; miniature body shadows fade with the cell size instead of switching at a zoom tier; fog banks never teleport; moving the sun re-bakes the canopy shade in the same staged raster instead of flashing bare ground; sunrise and sunset shadows fade continuously instead of popping at a clock boundary. | Existing `updateCamera()` interpolation with shared per-window gates from `core/entity-lod.js`, so a preset jump spends at least seven frames in each handoff instead of crossing it in one frame; the symmetric ±6% window and complementary alpha/scale in `entityLodAt()` / `drawEntity()` (`entities.js`); continuous optical budgets; one continuous solar horizon ramp and solar penumbra shared by every caster; offscreen fog wrap; cached shadow fill strings and one `buildingShadowHeightFor()` owner. Both the detail and overlay settle probes also compare the live raster content key, so a stale canvas cannot pass as settled. | Real `updateCamera(1/60)` trace moves from 0.09 to 5.4, settles at the target, and spends seven consecutive frames in every entity window with a largest blend step of 0.184; a second trace waits on the browser's own rAF after a preset target change and records the same 113 samples. The fog field keeps fixed bank slots and fades a fractional last bank, so its 4–7 zoom budget cannot rearrange the banks. Five composed frames across each of the four boundaries prove the entity handoff: the centre frames record 26, 50 and 19 painted two-tier entities at 1→2, 2→3 and 3→4, the 4.4 optical boundary records zero, and the largest consecutive luma delta stays below 2.5× the median (10.13/9.96, 20.58/16.49, 15.82/15.72, 11.49/10.22). Unit tests prove the window halves are symmetric, weights are monotonic, the edges rest at one tier, presets do not double-draw, every ordered preset pair and the full jump at 60/30 fps keep their windows (at least six samples, maximum step 0.2), and a person, building and deer follow the intended path. Every effect owned by the optical layer changes its visible alpha continuously at a zoom tier; the miniature pool fades from cell size 4.5 to 8, the wind layer's early-return boundary coincides with an overlay alpha that is already zero, and the canopy leaves fade continuously from 0.45 to 0.95. Terrain's authored forest detail uses a bake-time fading context that multiplies every helper's own alpha, so soil, regional ground, wetness, floor, understorey, mast, blossoms and mist all fade instead of assigning through the ramp; a unit test proves the floor ramp is monotonic from 0 at 0.46 to 1 at 0.52, and a browser sequence frames the same wood at 0.46/0.49/0.50/0.52/0.55/0.58/0.60, requires seven distinct compositions and bounds each consecutive mean step below 12 luma. The measured largest step is 6.97. The restored 0.52-0.58 frames use the same 2-tile base step, full authored canopy and understory as 0.95; no residual tier remains there. The 0.46-0.52 approach paints both tree layers by design as the crossfade. A reused staging surface is reset before every bake and before every staged copy, so a partial fade cannot leak its alpha into the next complete wood (the first .52 bake after .50 used to render at two-thirds alpha). The finishing exploration fog is composed at full opacity inside a save/restore, because a reset there would clear the staged bitmap; a .49 bake with a six-tile explored pocket measures 15.2 luma in the fogged corner against 83.6 in the pocket, so a half-transparent mask cannot pass. Ice fades the water highlights from 0.55 to 0.75 cover, with a three-temperature test proving the alpha falls to zero without a step. The daylight overlay keeps one gradient mode through the twilight colour blend, and fireflies fade before their kind switches. A quarter-hour sun change only replaces the settled raster once the new one completes. |

## Point-by-point player acceptance (3.113.25, previous release)

This is the release walkthrough for the ten points, not a second effect table.
The automated reference drives the same production path and records the exact
frame names, hashes, counts and timestamp in
`docs/terrain-reference/optical-quality.json`; use that file for numbers rather
than copying a figure that a later run can change. The scenes below are the
ones a player can inspect from a founded realm with the clock paused.

### 1.6.1 Dynamic shadows

Open a founded realm on a clear noon and look at a street from rooftop zoom.
Every roof casts a short, northward footprint; the footprint is a tapered
projection of the roof and its sweep, not a second roof offset by a few pixels.
At 06:15 the same street throws a long west-pointing hull, and at 17:45 a long
east-pointing one, with the near edge still attached to the wall. A watch tower
throws a longer hull than a cottage, a wall the shortest; a foggy noon keeps the
same direction and reach but widens and weakens the footprint instead of
removing it. At 23:00 no roof, district, body or tree carries a solar
footprint, because the sun is below the horizon. The same hour rotates the
district bars, the villager and deer pools, and the baked tree canopy pool, so
no two surfaces disagree about where the light is. The optional WebGL2 ground
reads the same vector and horizon ramp; the shipped game still forces Canvas2D.

The browser reference captures the noon rooftop, the 06:15/12:00/17:45/winter
exteriors, the same district house at noon and 17:45, the same wood at noon and
17:45, and a 23:00 villager with no pool. It counts the projected hulls that
actually reached the canvas (not only the metadata) and measures the dawn-side
left/right luminance asymmetry. The unit suite additionally proves that the
hull contains its footprint, that the penumbra grows without moving the centre,
and that a tower, house and wall have distinct heights. This is an authored,
bounded shadow model, not a per-pixel ray march; a low-sun hull may cross a
neighbouring building, and the type heights are art multipliers rather than
surveyed storeys.

### 1.6.2 Sun position

Move the time control from dawn through noon, dusk and midnight. The shadow
direction and length turn with the sun, not only on the rooftops: the district
footprint, every visible person and animal, the canopy pool and the WebGL
ground move together. The sun is on the horizon at 06:00 and 18:00 in every
season and reaches its seasonal noon height; summer noon is higher than winter
noon. The control and the terrain cache quantise the hour at the same
quarter-hour step, so a ground shader cannot lag a quarter-hour behind the
roofs. The reference records elevation, azimuth, direction and alpha at four
building frames; `daylight.test.js` covers the continuous seasonal height and
the longer ground march at dawn.

### 1.6.3 Time-of-day lighting

At dawn and dusk the side facing the sun warms while the rest of the map stays
readable; at night the map cools to a moonlit blue and warm windows appear on
real roofs. The windows fade in through dusk rather than switching at
midnight, and the night veil, window boost and morning mist blend across the
calendar instead of stepping at a season boundary. Noon is the uninstrumented
baseline: alpha is zero, so the original artwork remains the default. The
reference records the 06:00/12:00/18:00/23:00 building frames and the 23:00
window count; the unit tests sample the 04:00–08:00 and 16:00–22:00 shoulders
at one-minute resolution and keep the overlay in one gradient mode through the
twilight colour blend.

### 1.6.4 Fog

In fog weather the flat green wash is replaced by seeded, stratified banks over
the lit world, with a low veil tying them together. The bank count follows a
continuous zoom budget; raising or lowering the budget adds or fades the last
bank without moving the banks already on screen. The banks drift slowly and
wrap while the whole sprite is offscreen, so a bank never teleports across the
viewport. A clear frame and a fog frame at the same camera, zoom and day prove a
measured luminance lift rather than metadata alone; the unit suite sweeps the
count and the wrap at portrait, 1000x700 and 16:9 sizes. Fog is presentation
only and does not change yields, weather or hydrology.

### 1.6.5 Vegetation in wind

At 0.55x and above, the forest understory and loose canopy leaves move every
frame, and grassland tufts sway with the same wind multiplier; at exactly 0.55x
the overlay has not yet gained visible alpha, and it ramps in continuously.
The animation uses the presentation clock, not the 750 ms simulation tick, so
the wood keeps moving between ticks. Reduced motion freezes the same geometry
instead of deleting it. The baked crown silhouette remains part of the terrain
raster; the live understory and leaf clusters are the per-frame layer above it.
A weather or day-cache change keeps the previous tuft generation for a bounded
bridge so the field does not blink while the new generation fills, and a zoom
sweep proves the fade does not clear that cache.

### 1.6.6 Water animation

Look at a river, lake or shallow sea: small highlights rotate and breathe over
the cached water wash, with a short authored arc rather than a field of static
ticks. Floodplain ground is damp land and is deliberately excluded, as are
unexplored cells. Ice does not switch the highlights off at a single value: the
overlay fades as cover closes and stops at the hard cutoff. The 3.113.25 audit
closed a cold-snap gap here: a shallow river can freeze from water temperature
even when snow cover is still below half, so the sampler now evaluates the ice
model for cold water as well as snowy water. Warm water keeps the fast path.
The reference records a blue-water crop signature and a changed ripple
signature at the same hydrology; the unit suite pins the viewport clip,
floodplain exclusion, sample and examination caps, the rotating arc, the
anticlockwise negative sweep, and the cold-snowless ice case.

### 1.6.7 Particle effects

Clear spring air carries pollen, summer carries dust, autumn carries leaves and
a clear winter can carry sparse frost; summer nights carry fireflies that fade
through a one-hour dusk shoulder. Rain, snow and fog own the weather
particles, and the ambient layer yields to them. The winter reference frame is
snow-covered and therefore records no airborne frost: once snow owns the
ground, falling snow is the winter particle layer, while `ambientKind()` keeps
the clear-air frost case for a dry, snowless winter. Every kind is deterministic,
bounded by the continuous optical budget, and reduced motion turns the count to
zero without changing the weather.

### 1.6.8 View distance and atmospheric perspective

At the landscape band the screen edge is hazier than the centre; the wash grows
with distance and fog and cools at night, with a capped maximum alpha. Zooming
in clears the centre while keeping the edge falloff continuous, so a tier
boundary cannot pop the haze. Every reference frame records `hazeAlpha`; the
landscape frame is the strongest, and the unit test checks the radial stops and
the cap. This is a screen-space atmospheric cue, not a change to vision,
discovery or sight radius.

### 1.6.9 Zoom-dependent optimisation

The five resting preset bands should keep the same world but spend less work
at distance: fewer motes, water samples and examination cells, fewer body
pools and window lights, and a smaller haze/particle budget. Close views get the
full budget. The authored forest tier is complete before 0.52: the base raster
uses the 2-tile step, the authored canopy and understory own the wood at 0.52–
0.58, the impostor lattice is coarse only while the mass layer is visible, and
no tier reduction remains at 0.55. Every count is a continuous function of
zoom, render scale, particle setting and forest performance mode, not a table
of hard switches. The reference records five budget frames and the forest
0.52/0.55/0.58 bake stats; the unit suite checks the caps and the monotonic
budget.

### 1.6.10 No abrupt visual changes

Click a far preset and then a close one. The camera passes through each entity
handoff rather than skipping it: district badges fade into bars, bars into
authored roofs, badges into bodies and bodies into top-down figures, with a
short centre-anchored scale and a maximum smoothstep step below 0.2. The old
terrain raster keeps serving the viewport while the next one is staged; moving
the sun re-bakes the canopy shade in the same staged raster instead of flashing
bare ground. Fog banks hold their slots while their count fades, and the
sunrise/sunset horizon ramp fades every caster continuously. The reference
records seven-frame traversals through every entity window in both the manual
update and the browser rAF path, five composed frames per boundary with luma
deltas below 2.5× their median, and the seven-frame forest fade with a largest
step below 12 luma. The full pixel-equivalence assertion lives in this browser
gate, not in the Node suite; the timings are software Chromium Canvas2D.

## Draw order and bounds

`drawWorld()` performs one `beginOpticalFrame()` reading per presented frame.
The new overlays sit in this order:

1. terrain, roads, fields, map layer and hazard marks;
2. live water highlights over the existing water wash;
3. entities, including authored building shadows;
4. forest visibility, aerial perspective, daylight, night windows, ambient
   motes and fog banks;
5. the existing weather overlay and vignette.

Every per-frame loop is capped before it runs. The water pass only scans the
visible hydrology window and stops at `waterCount` or at the continuous
`waterScan` examination cap (at most 6,000 cells), so an empty-water viewport
is bounded too; the night pass stops at `nightLightCount`; motes and fog banks
have fixed maxima. No pass allocates a world-sized array or scans the full
map. The terrain cache, save schema and deterministic simulation are untouched.

A late world-key change now stages its replacement offscreen while the old raster keeps serving the viewport; the previous path nulled the detail state and flashed the realm back to bare ground. The camera-settled probe also checks the raster's zoom and camera, so tests cannot accept a completed layer for the previous viewport. The low-coverage terrain fix is part of 1.6.10 as well: when a camera jump
leaves less than a quarter of the old detail raster on screen, the old DOM
layer is hidden and the baked underlay now paints the **whole viewport**. The
previous clipped underlay left the hidden layer's rectangle transparent, which
looked like a dark band after a preset jump or a fast zoom. The overlay also
overlaps the transformed edge by a few device pixels so compositor rounding
cannot leave a one-pixel seam.

## Verification

```bash
cd game
node --test tests/presentation/optical-quality.test.js \
  tests/presentation/daylight.test.js \
  tests/rendering/terrain-sun.test.js \
  tests/presentation/grassland-render.test.js \
  tests/rendering/terrain-detail-grid.test.js
npm run test:optical-quality
npm run test:webgl-ground
npm test
npm run test:campaign
```

`npm run test:coldstart:compare` exercises the 4x-throttled, 70%-scale
savanna/swamp profile separately; the loose canopy is batched into one fill so
the 44-tuft overlay adds one path, not 88 independent fills.

`npm run test:optical-quality` starts a real seed, pauses the clock and drives
the production Canvas2D path. It captures 60 frames: four solar positions, the
same noon in fog, a dusk villager shadow and a 23:00 villager frame with none,
a noon rooftop shadow, exterior dawn/noon/dusk shadow frames, a winter-dawn
long shadow, the same district house at noon and 17:45, the same wood at noon
and 17:45, a 23:00 fog pair on day 299 and day 301 that pins the continuous
night veil across the calendar boundary, an open-water pair, the same-scene
clear reference and fog frame, spring pollen/wind, a summer firefly night,
autumn leaves, a snow-covered winter frame, all five zoom bands and five frames across each
of the four tier boundaries (the entity handoff at 0.14/0.55/1.55 and the
optical-only 4.4 boundary). The water pair also carries a blue-only centre-crop signature,
and the shadow pair uses a same-hour left/right asymmetry instead of an absolute
luminance that the daylight veil could fake. Every frame records the number of
body shadows that actually reached the canvas, so a dropped entity path fails
the proof. It writes `optical-quality.png` and `optical-quality.json` to
`docs/terrain-reference/` by default. The proof also drives the real
`updateCamera(1/60)` interpolation and asserts an intermediate sample plus a
settled target. It also compares the composed clear and fog frames' sampled
luminance, so fog cannot pass on metadata alone.

The latest live desktop proof is `docs/terrain-reference/optical-quality-live-3.113.27-1000x700.json`
and the live portrait proof is `docs/terrain-reference/optical-quality-live-3.113.27-390x844.json`;
the previous dual-viewport proof remains at
`docs/terrain-reference/optical-quality-live-3.113.26-1000x700.json` and
`docs/terrain-reference/optical-quality-live-3.113.26-390x844.json`;
the previous forest-band live proof remains in `docs/terrain-reference/live-forest-055.json`
with its two settled screenshots. Running `OPTICAL_QUALITY_URL=https://kings-and-cards.pages.dev npm run test:optical-quality`
repeats the live proof and records the deployed `/version.json` marker.
The deterministic 25-year campaign is run separately from the optical changes
because the new layer reads the existing simulation without adding a tick path.
The generated release-facts block records the full suite count after the final run.

The deployed 3.113.20 build was also checked as a player at 1366×768 and
390×844. A real realm was founded through the start screen, all five zoom
presets were clicked and each threshold centre was parked with the production
`setZoomTarget()` camera path. Both viewports resolved tiers 1–5, painted both
entity tiers at 0.14/0.55/1.55 (52/52/29 desktop, 52/42/13 portrait), painted
none at 4.4, and recorded zero page or console errors. Production served
version 3.113.20 at the release commit.

The 3.113.20 run is green at 52 frames. The new assertions require a rooftop
hull on every lit building frame, zero at 23:00, a projected hull on the
06:15/12:00/17:45 and winter-dawn exterior frames, the dawn-side shadow
asymmetry, and two entity tiers on the centre frame of every real handoff. The
committed JSON records 6 hulls on the rooftop street, 14 in the noon ground
study and 0 at night, plus the per-boundary median/max pixel deltas and the
entity double-draw counts.

`npm run test:webgl-ground` is the player-view counterpart for the optional
WebGL2 ground. It starts a real realm at seed 20261205, keeps the shipped HUD,
and captures the same open building at 06:15, 12:00, 17:45, 23:00, 12:00 in
fog and winter noon with both the production Canvas2D floor and the WebGL2
floor. The two passes share the camera, weather, hour and scene; the script
records the mean and side luminance, green/blue colour balance, the shared sun
elevation, roof-shadow alpha, night alpha, fog-bank count and the decoration
tree count, and writes
`docs/terrain-reference/webgl-ground/webgl-ground-comparison.png`,
`webgl-ground-hero.png` and `webgl-ground.json`. Before this release the
summer WebGL floor was about 25 luma darker than the baked Canvas floor. The
seasonal palette now owns `groundExposureForPhase()` (1.28 at midsummer, 1.12
at the shoulders, 0.96 at midwinter), and `terrainSunState()` applies it to the
final colour only, never the sun direction, shadow or horizon. The winter snow
mix was also reduced so the shader keeps the Canvas winter's green and brown
ground instead of whiting out every pasture. The committed 3.113.19 run is
within 7.28 luma at every sampled frame (0.07 at night, 3.47 at noon, 7.14 in
winter) and
within 8 channel units of the Canvas green/blue balance (gate 10); every pair draws 326–
385 trees, and the low-sun side is darker on both renderers at dawn and dusk.
Sun elevation and roof-shadow alpha are identical because both renderers read
the same shared state. The luma gate is 10, below the 20 the first pass allowed.
The hero frame shows the same WebGL ground under the real HUD. This is a
software WebGL2 visual audit, not a hardware-GPU frame-time claim.

## Limits

- The browser proof uses software Chromium in this container. It proves the
  Canvas2D draw path and the rendered frames; it is **not** a GPU benchmark or
  a claim about a specific low-end device's FPS. The p95 values in this
  document come from that software Canvas2D run.
- The real pixel-equivalence assertion is the browser optical gate
  (`npm run test:optical-quality`, run by the browser matrix), not the Node
  `npm test` suite: Node has no Canvas and cannot compare composited pixels.
  The gate compares the cached wrapper with the raw context at 0.52/0.55/0.58
  and compares the real production cache with a fresh bake; all pairs are
  zero-mismatch. The live proof uses settled frames; continuous zoom
  continuity is covered by the browser reference's seven-frame fade.
- The cold-start comparison is a single-sample p95 gate. Its slow frames in
  the swamp are simulation spikes (13–16 ms of tick work at the 4x throttle)
  on top of the draw, not the optical layer; the same build measured 16.8 ms
  p95 with zero long tasks on two separate CI runs. The gate keeps its full
  threshold and is not retried for the swamp; only a savanna control whose
  sole failures are its own timing buckets is sampled a second time.
- 1.6.1/1.6.2 use authored, bounded cast shadows, not a per-pixel ray-marched
  shadow. A roof gets three fills (contact rim, penumbra hull and footprint
  hull); its silhouette is a convex projection of the footprint, so a long
  golden-hour hull can fall across a neighbouring building instead of being
  clipped per structure. The type heights are art-direction multipliers, not
  surveyed storey heights. Every body at rooftop zoom or closer gets one
  rotated ellipse; the district band gets one projected bar per building; the
  landscape band fades its miniature pool out continuously below a 4.5–8 px
  cell, and the cached rooftop badge no longer bakes a second fixed pill, so
  noon has exactly one body shadow and midnight has none.
  The daily arc is stylised to the realm clock (sunrise/sunset exactly at
  06:00/18:00, season sets the noon height); it is not an astronomical
  ephemeris. The ground shader keeps its fixed three-sample march; only the
  slope, step and strength inputs changed, so a GPU frame costs the same.
  Weather softens roof, body and ground shadows by the same gain; canopy pools
  are baked and follow the sun and season only, because keying the raster on
  weather re-rasterised a whole swamp viewport at every rain or fog transition.
  There is no world scan for either, so the cost is bounded by the entities the
  culling pass already keeps. The exterior dawn frame carries a dark-minority
  left/right assertion; the unit test covers the noon and dusk directions and
  lengths. The dusk frame is visual evidence because the warm gradient and the
  stand's own shade make a symmetric pixel assertion unstable. Weather
  attenuation is a fixed table (clear 1, snow 0.58, overcast 0.52, rain 0.42,
  storm 0.30, fog 0.24, unknown 0.85) applied to the same direction and length;
  fog never turns a shadow into a different shape. The cast shadow is painted
  outside the building sprite, so a long winter reach cannot be clipped; the
  06:15 winter frame records that capped reach.
- 1.6.5 moves ground vegetation, understory, loose canopy leaves and motes
  every frame. The baked crown silhouette keeps the existing canopy wind and
  does not sway independently between terrain-cache rebuilds, avoiding a
  second per-frame tree pass; the leaf clusters above it carry the visible
  per-frame crown motion at the same bounded 44-tuft overlay budget. They are
  one Canvas2D fill per frame, not one fill per tuft; that keeps the
  software-Canvas cold-start path inside its existing draw budget without
  changing the two-ellipse geometry or the continuous zoom fade. The batch is
  emitted after the understory, so overlapping leaves composite once rather
  than once per fill; the rendered proof is the visual check for that ordering.
- Fog banks, motes, water highlights and window lights are presentation only.
  They do not change yields, weather, hydrology, fire, growth or saves. The
  solar footprint fades to zero below the horizon; the warm window panes are
  the only light source on a building at night. Fireflies use a one-hour dusk
  and dawn shoulder so their count reaches zero before the kind changes.
- The aerial wash is deliberately capped at 0.28 alpha. A player who wants the
  clearest possible map can use reduced motion/particle settings; the wash
  remains readable but lighter.
