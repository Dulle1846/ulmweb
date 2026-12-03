# Optische Qualität 1.6

**Status:** implemented and verified in Chromium Canvas2D for the 3.113.0 release; deployment follows the release gate.

The realm already had a seasonal sun, a cached terrain layer, authored trees,
weather overlays and five zoom bands. 1.6 does not add a second renderer or a
second world model. It completes one **presentation-only optical layer** over
those existing seams:

- `js/presentation/rendering/daylight.js` owns the shared solar vector, the
  daylight veil and the new `buildingShadowFor()` / `nightLightFactor()` reads.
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

## The ten points

| Point | Player-visible result | Implementation | Evidence |
|---|---|---|---|
| **1.6.1 Dynamic shadows** | Rooftops, district footprints, trees and canopy shafts share one sun direction. A low sun throws a longer shadow; noon keeps it short and northward. | `buildingShadowFor()` in `daylight.js`; authored sprites in `building-art.js`; district footprints in `entities.js`; the existing tree/shader shadow march keeps its solar vector. | `optical-quality.test.js` shadow azimuth/length tests; four solar frames, a noon rooftop shadow, exterior 06:00/12:00/18:00 frames and a winter-dawn frame. The dawn west-side patch must be measurably darker than the same patch at noon; the dusk and winter frames are visual evidence. Shadows now live on the world canvas, outside the cached building sprite. |
| **1.6.2 Sun position** | Dawn, noon, dusk and midnight produce different shadow directions and light. | `solarVector()` returns elevation, azimuth, direction, `shadowX`/`shadowY` and a bounded step. `beginOpticalFrame()` records the same reading once per frame. | Four building frames at 06:00, 12:00, 18:00 and 23:00; JSON diagnostics record azimuth, elevation and shadow signs. |
| **1.6.3 Time-of-day lighting** | Dawn/dusk warm the sun-facing side; night cools the map; warm windows fade through dusk instead of switching at midnight. | `daylightState()` + `drawDaylightOverlay()`; `nightLightFactor()` and `drawNightLights()` place two warm panes and a soft glow over real buildings. | Unit tests for the dusk curve and a sampled dawn/dusk envelope with no step above 0.02 alpha per minute; 23:00 frame requires `nightLights > 0`; every frame records phase and alpha. |
| **1.6.4 Fog** | Fog weather becomes five to seven slow, seeded banks over the lit world instead of a flat green wash. | `fogBanks()` / `drawFogBanks()`; a low per-frame veil plus three to seven seeded banks, each capped at `0.11–0.22` alpha, and the count is budget-capped. | `fog` frame requires `fogBanks >= 3` and a measured scene-luminance lift over the clear frame; unit test proves deterministic drift and the seven-bank cap. |
| **1.6.5 Vegetation in wind** | At rooftop/landscape zoom grass and the forest understory move every frame; the existing canopy wind remains in its authored/cached raster, which refreshes on the settled season/tick path rather than per frame. | Existing canopy wind; `drawGrasslandWindOverlay()` gains a bounded forest-understory pass whose stable forest candidates are cached independently of the zoom fade; `opticalWindMultiplier()` drives the seasonal motes. | Understory unit test; a zoom-through test proves the wind cache is not cleared by the fade; spring/wind frame pair has different hashes at the same camera. Tree crowns are deliberately **not** claimed as per-frame sway. |
| **1.6.6 Water animation** | Rivers, lakes and floodplains carry small moving highlights; ice and unexplored cells are skipped. | `waterRippleSamples()` reads the live hydrology grid and excludes floodplain ground; `drawWaterMotion()` paints a capped sample of arcs over the cached water wash. | Water A/B frames show a shallow-sea surface; the proof requires a measured blue-water share and moving hashes. Unit test asserts live hydrology use, viewport clipping, floodplain exclusion and the 180-sample cap. |
| **1.6.7 Particle effects** | Pollen in spring, dust in summer, leaves in autumn, sparse frost in winter and fireflies on summer nights. Rain, snow and fog stay owned by weather. | `ambientKind()` / `ambientMotes()` / `drawAmbientMotes()`; deterministic positions and wind response, maximum 34 motes. | Four seasonal frames; unit tests cover kind selection, determinism, wind and the reduced-motion off path. |
| **1.6.8 View distance / aerial perspective** | The screen edge is hazier than the centre; the effect grows with distance and fog, and turns cool at night. | `aerialPerspectiveFor()` / `drawAerialPerspective()` use one cached screen-sized radial gradient and a maximum alpha of 0.28. | Every frame records `hazeAlpha`; the landscape frame is the strongest; unit test caps fog haze. |
| **1.6.9 Zoom-dependent optimisation** | Distant views use fewer motes, water samples and window lights; close views get the full budget. Tree/canopy LOD remains the existing forest LOD. | `opticalBudgetFor()` derives counts continuously from zoom/render scale/particle settings. Caps: 34 motes, 180 water samples, 7 fog banks, 120 night lights. | Five zoom frames record the budget; test asserts distant `moteCount` is below ground-study; unit test checks continuity around the old thresholds. |
| **1.6.10 No abrupt visual changes** | Preset changes and wheel zoom keep the old terrain raster while the next one is staged; the optical budget is a continuous function, not a threshold table. | Existing `updateCamera()` interpolation; cached detail transform; full-viewport low-coverage underlay in `terrain.js`; continuous optical budgets. | Real `updateCamera(1/60)` trace moves from 0.3 to 2.4 and settles at the target; no optical function has a branch on a zoom tier. |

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
visible hydrology window and stops at `waterCount`; the night pass stops at
`nightLightCount`; motes and fog banks have fixed maxima. No pass allocates a
world-sized array or scans the full map. The terrain cache, save schema and
deterministic simulation are untouched.

The low-coverage terrain fix is part of 1.6.10 as well: when a camera jump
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
  tests/presentation/grassland-render.test.js \
  tests/rendering/terrain-detail-grid.test.js
npm run test:optical-quality
npm test
npm run test:campaign
```

`npm run test:optical-quality` starts a real seed, pauses the clock and drives
the production Canvas2D path. It captures 22 frames: four solar positions, a noon rooftop shadow, exterior
dawn/noon/dusk shadow frames, a winter-dawn long shadow, an open-water pair,
fog, spring pollen/wind, a summer firefly night, autumn leaves, winter frost
and all five zoom bands. It writes `optical-quality.png` and
`optical-quality.json` to `docs/terrain-reference/` by default. The proof also
drives the real `updateCamera(1/60)` interpolation and asserts an intermediate
sample plus a settled target. It also compares the composed clear and fog
frames' sampled luminance, so fog cannot pass on metadata alone.

The latest run is recorded in `docs/terrain-reference/optical-quality.json`.
The deterministic 25-year campaign is run separately from the optical changes
because the new layer reads the existing simulation without adding a tick path.
The full suite count is recorded in the release changelog after the final run.

## Limits

- The browser proof uses software Chromium in this container. It proves the
  Canvas2D draw path and the rendered frames; it is **not** a GPU benchmark or
  a claim about a specific low-end device's FPS.
- 1.6.1/1.6.2 use the authored building shadow, not a per-pixel ray-marched
  shadow. The exterior dawn frame carries the side-luminance assertion (dawn
  against noon); the dusk frame is visual evidence because the warm gradient
  and the stand's own shade make a symmetric assertion unstable. The cast
  shadow is painted outside the building sprite, so a long winter reach cannot
  be clipped; the 06:00 winter frame records that longest reach.
- 1.6.5 moves ground vegetation, understory and motes every frame. Baked tree
  crowns keep the existing canopy wind and do not sway independently between
  terrain-cache rebuilds, avoiding a second per-frame tree pass.
- Fog banks, motes, water highlights and window lights are presentation only.
  They do not change yields, weather, hydrology, fire, growth or saves.
- The aerial wash is deliberately capped at 0.28 alpha. A player who wants the
  clearest possible map can use reduced motion/particle settings; the wash
  remains readable but lighter.
