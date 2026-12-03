# Optical 1.6 player evidence — 3.113.3

These frames were captured in Chromium (headless, software Canvas2D) after
founding realm seed `20261152` through the normal start screen. Map-only frames
use a 1000×700 viewport and the shipped canvas path; the first frame is the
untouched player UI before the map-only crop. Every frame of the 18-frame
contact sheet was taken after the detail layer reported settled for the live
camera and its content key matched the live state; the atlas is revealed for
the map-only review so the terrain and water path is visible, while the
starting realm keeps its real fog. The supplemental night frame was a
fixed-wait recapture from that same founded realm, not a settle-probe capture.

- `optical-player-proof-3.113.3.png` — 18-frame contact sheet: founded realm,
  05:30 / 06:00 / 12:00 / 18:15 / 23:00, zoom levels 1–4, a clear/fog pair at
  the same camera, autumn, winter with snow caps, rain over open water, a
  settled pan, lit night windows at close zoom and the forest floor.
- `player-night-shadow-proof-3.113.3.png` — the isolated 06:15/17:45 shadow
  pair from the canonical open-ground building, plus a fresh founded-realm
  23:00 frame under the final 0.44 veil with lit windows.
- The raw full-size frames stay out of Git; the sheet and this note are the
  versioned evidence. The capture harness is a one-off review tool and is not
  shipped; the reproducible gates are `npm run test:optical-quality`,
  `npm run test:terrain-stability` and the regular browser E2E suite.

The contact sheet is the reviewable summary. The numerical 23-frame proof is
`../optical-quality.png`; it carries the shadow, ripple, mote and zoom
assertions that a contact sheet cannot. One thumbnail (`night-house`) was
captured before the final night-veil increase and is superseded by the fresh
night frame in `player-night-shadow-proof-3.113.3.png`; the supplement's
shadow pair is the isolated open-ground pair from the canonical browser proof
(seed 20261104). The dawn side is measured as a west/east dark-percentile; the
dusk footprint is visual review only, because the warm dusk gradient dominates
that band. A 0.30x realm frame is too wide to make a low-sun footprint legible,
so the browser proof does not pretend the wide shot is the shadow test.

Verification context:

- `npm run test:optical-quality` — 23-frame Canvas2D proof, green; the
  composed 23:00 frame is now asserted darker than the same camera at noon and
  dusk, with lit windows still present.
- `npm run test:terrain-stability` — four zoom levels, pan and zoom rebuilds,
  green.
- 25-year deterministic campaign and 25-year save round-trip, green.
- GitHub Game Quality, Game Browser E2E and the Pages deploy succeeded for
  `eb281068ce477e3828fa2ab00430c81c602883d7`; live `version.json` reported
  `3.113.3` at that commit.
