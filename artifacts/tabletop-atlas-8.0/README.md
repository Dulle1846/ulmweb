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
| `game/js/presentation/rendering/tabletop-finish.js` | cached contour/coast plate over the legacy bake; bounded at 1024 px |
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

## Low-end measurement

Measured in the shared cloud browser with a real 600 × 900 viewport, DPR 2,
4× CPU throttle, Canvas2D and render scale 70. The window includes a wheel zoom,
a drag pan and a second wheel step.

| Run | p50 | p95 | p99 | Long tasks |
|---|---:|---:|---:|---:|
| Tabletop Atlas on | 33.3 ms | 66.7 ms | 100.0 ms | 22 |
| Tabletop Atlas off | 33.3 ms | 66.6 ms | 99.9 ms | 13 |

The finish adds **no measurable p95** (0.1 ms difference). The shared cloud
browser's own baseline is above the documented 55 ms budget even with the
feature off, so the absolute budget could not be confirmed in that environment.
The canonical repository low-end gate (600 × 900, DPR 2, 4× CPU, render scale
70, plate skipped) passed at **33 ms p95 / 0 long tasks** in CI. That gate does
not cover the 100% plate path; the table above is its only full-plate sample.

At render scale below 85% the contour plate is skipped by design; the CSS paper
layer, frame, roads, fields, buildings and unit tokens remain. At 100% the plate
runs through region zoom and is skipped above 0.88. This is the low-end detail
degradation, not a dropped frame.

## Scope

No gameplay, generation, save or simulation logic changed. The finish reads the
existing bake and existing entity/road/field records. The endless frontier keeps
the CSS paper layer and object kit; its own ink plate belongs to Phase 8 proper
when the chunk engine lands.
