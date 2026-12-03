# Optical 1.6 player evidence — 3.113.3

These frames were captured in Chromium (headless, software Canvas2D) after
founding realm seed `20261152` through the normal start screen. Map-only frames
use a 1000×700 viewport and the shipped canvas path; the UI frame is the same
realm before the map-only crop. Every frame was taken after the detail layer
reported settled for the live camera.

- `optical-player-proof-3.113.3.png` — contact sheet: founded realm, 05:30 /
  06:00 / 12:00 / 18:15 / 23:00, zoom levels 1–4, fog weather, autumn, winter,
  rain over open water, a settled pan and the forest floor.
- `audit/`, `pan2/` — the original full-size frames used by the sheet.

The contact sheet is the reviewable summary. The raw frames stay out of Git
because the directory is 66 MB; the sheet and this note are versioned.

Verification context:

- `npm run test:optical-quality` — 23-frame Canvas2D proof, green.
- `npm run test:terrain-stability` — four zoom levels, pan and zoom rebuilds,
  green.
- 25-year deterministic campaign and 25-year save round-trip, green.
- The deployed-build re-check is recorded in `CHANGELOG.md` for this release.
