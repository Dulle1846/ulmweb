# Optical 1.6 player evidence — 3.113.3

These frames were captured in Chromium (headless, software Canvas2D) after
founding realm seed `20261152` through the normal start screen. Map-only frames
use a 1000×700 viewport and the shipped canvas path; the first frame is the
untouched player UI before the map-only crop. Every frame was taken after the
detail layer reported settled for the live camera and its content key matched
the live state; the atlas is revealed for the map-only review so the terrain
and water path is visible, while the starting realm keeps its real fog.

- `optical-player-proof-3.113.3.png` — 18-frame contact sheet: founded realm,
  05:30 / 06:00 / 12:00 / 18:15 / 23:00, zoom levels 1–4, a clear/fog pair at
  the same camera, autumn, winter with snow caps, rain over open water, a
  settled pan, lit night windows at close zoom and the forest floor.
- The raw full-size frames stay out of Git; the sheet and this note are the
  versioned evidence.

The contact sheet is the reviewable summary. The numerical 23-frame proof is
`../optical-quality.png`; it carries the shadow, ripple, mote and zoom
assertions that a contact sheet cannot.

Verification context:

- `npm run test:optical-quality` — 23-frame Canvas2D proof, green.
- `npm run test:terrain-stability` — four zoom levels, pan and zoom rebuilds,
  green.
- 25-year deterministic campaign and 25-year save round-trip, green.
- The deployed-build re-check is recorded in `CHANGELOG.md` for this release.
