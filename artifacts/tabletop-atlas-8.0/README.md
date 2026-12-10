# Tabletop Atlas — Phase 8.0 evidence

Shipped 2026-12-10 on `ulmweb-branch`.

## What the player sees

**Tabletop Atlas** is a visible switch in **Options → Map style**, on by default.
It paints the shipped terrain bake as a hand-drawn atlas sheet:

- parchment ground, ink coastlines, contours and hill hatching;
- a framed map with a title cartouche and a legend;
- district building plans with roof courses and ink keylines;
- pale inked roads, furrowed field parcels and cream-rimmed unit tokens.

Turning the switch off restores the previous green map and removes the frame,
cartouche and legend. The setting is persisted with the other display options
and never enters a save snapshot. An explicit off survives a reload and a new
realm; the frame and the terrain plate read the same switch.

## Files

| File | Role |
|---|---|
| `game/js/presentation/rendering/tabletop-palette.js` | shared ink/paper/road/field palette and the display switch |
| `game/js/presentation/rendering/tabletop-finish.js` | cached contour/coast plate over the legacy bake; bounded at 1024 px and reused as a Canvas compositor layer, with one cropped draw on the optional WebGL reference path |
| `game/js/presentation/map-chrome.js` | frame, cartouche, legend and CSS paper layer |
| `game/css/tabletop-atlas.css` | atlas chrome and paper texture |
| `game/js/presentation/rendering/renderer.js` | finish draw order, inked roads, furrowed fields |
| `game/js/presentation/rendering/entities.js` | district plans and unit tokens |
| `game/js/presentation/rendering/building-art.js` | stronger roof courses and eaves under the setting |
| `game/index.html` | visible Options row |
| `game/js/core/persistence.js` | persisted `tabletopFinish` setting |

## Stills

The world, region, settlement and legacy stills are real browser captures from
the preview build, 608 × 716 CSS px, DPR 1, render scale 100%, simulation
paused so the event toast cannot cover the map. The low-end still is 600 × 900,
DPR 2, render scale 70.

- `world-zoom.png` — landscape zoom 0.18: parchment terrain, contours, frame,
  cartouche, legend, settlement tokens.
- `region-zoom.png` — region zoom 0.30: district plans, roads, fields, units.
- `settlement-zoom.png` — rooftop zoom 0.95: keep, houses, towers, tokens. The
  landscape plate is skipped above 0.88, so the object kit and paper grain stay
  legible instead of washing the town into beige.
- `low-end-600x900.png` — 600 × 900, DPR 2, 4× CPU, Canvas2D, render scale 70.
- `legacy-off.png` — the same camera with the setting off: previous green map,
  no frame, cartouche or legend.

### Deployed player stills

These four stills are real captures of the production build at runtime commit
`c80a5ef` (608 × 716 CSS px, DPR 1, render scale 100%). The simulation was
live, so a realm event card sits over the bottom of the map; the cartouche,
legend and frame sides stay visible. The docs-only evidence commits that add
this README leave that runtime unchanged; `/version.json` on both hosts reports
the evidence head that serves it.

- `artifacts/tabletop-atlas-8.0/deployed-world-on.png` — Production build `c80a5ef`, world zoom 0.18: the cached 704 px plate draws parchment, ink contours and hachures under the frame, cartouche and legend.
- `artifacts/tabletop-atlas-8.0/deployed-region-on.png` — Production build `c80a5ef`, region zoom 0.30: district plans, ink roads and furrowed fields draw over the plate layer at alpha 0.82.
- `artifacts/tabletop-atlas-8.0/deployed-settlement-on.png` — Production build `c80a5ef`, rooftop zoom 0.95: the frame and object kit stay legible; the landscape plate is skipped above 0.88.
- `artifacts/tabletop-atlas-8.0/deployed-region-off.png` — Production build `c80a5ef`, region zoom 0.30 with the switch off: the previous green map returns, the frame and legend are gone, and the compositor layer is hidden at alpha 0.

## Low-end measurement

Measured in the shared cloud browser with a real 600 × 900 viewport, DPR 2,
4× CPU throttle, Canvas2D and the default render scale 100. The window includes
a wheel zoom, a drag pan and a second wheel step. The same browser and the same
window were sampled with the feature on and off. The on sample drew the plate
layer on every finish draw; the off sample drew none.

| Run | p50 | p95 | p99 | Long tasks | Max long task |
|---|---:|---:|---:|---:|---:|
| Tabletop Atlas on | 16.7 ms | 16.8 ms | 33.4 ms | 1 | 257 ms |
| Tabletop Atlas off | 16.7 ms | 16.8 ms | 33.2 ms | 0 | 0 ms |

The cached plate layer adds **no measurable p95** (0.0 ms difference). The
default 100% path is inside the documented 55 ms p95 budget in this shared
browser. The on window recorded one 257 ms long task and the off window recorded
none; that long task is the one-time synchronous plate build on the first
allowed 100% frame (`buildPlate`), not a per-frame cost. The sheet is cached
after it, and the 70% gate skips the build. The p95 gate is unaffected. The canonical repository low-end gate
(600 × 900, DPR 2, 4× CPU, render scale 70, plate skipped) remains **33 ms p95 /
0 long tasks** in CI. The table above is the default 100% path; the 70% gate is
the reduced-scale path. This is a same-browser comparison, not a hardware
guarantee.

At render scale below 85% the contour plate is skipped by design; the CSS paper
layer, frame, roads, fields, buildings and unit tokens remain. At 100% the plate
runs through region zoom and is skipped above 0.88. This is the low-end detail
degradation, not a dropped frame.

## Browser proof

The off → reload → Continue path is asserted in `game/tests/browser/e2e.mjs`,
including zero finish frames, zero plate builds and zero plate draws after
Continue, and a hidden compositor layer with its alpha reset. The shipped game
runs Canvas 2D; `game/tests/browser/tabletop-webgl.mjs` forces the optional
WebGL reference renderer and asserts the atlas takes one cropped plate draw on
the game canvas, never the compositor layer, then stops the plate when the
switch is off. Both run in the push browser gate.

## Scope

No gameplay, generation, save or simulation logic changed. The finish reads the
existing bake and existing entity/road/field records. The endless frontier keeps
the CSS paper layer and object kit; its own ink plate belongs to Phase 8 proper
when the chunk engine lands.
