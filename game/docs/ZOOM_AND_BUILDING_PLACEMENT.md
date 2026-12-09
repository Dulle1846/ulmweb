# Zoom levels and map placement

**Status:** first implementation on the main branch `ulmweb-branch`  
**Game text:** English  
**Documentation:** English

## Five zoom levels

The camera has continuous zoom. The presentation switches between five
deliberately different detail levels depending on the actual zoom factor:

| Level | Range | Presentation |
|---|---:|---|
| 1 – Landscape | below 0.14 | Landscape and terrain; individual units and buildings are hidden |
| 2 – Districts | 0.14 to below 0.55 | Building areas as coloured zones with short function labels; no people |
| 3 – Rooftops | 0.55 to below 1.55 | Buildings in roof/top-down view; people and enemies as readable activity or unit symbols |
| 4 – Interiors | 1.55 to below 4.40 | Building areas with interior detail, furniture and visible people |
| 5 – Ground study | from 4.40 | Forest floor, forest goods with short labels, ants, beetles, butterflies, bees and the animals of the stand as a close study |

The presets sit at `0.09×`, `0.30×`, `0.95×`, `2.40×` and `5.40×`; the maximum
zoom is `7.40×`. The ground-study level is not a new renderer: it extends the
same cached terrain detail pass and the same WebGL ground surface.

The thresholds and zoom limits are defined in `core/config.js`. The pure
classification, clamping and interpolation live in `core/zoom-model.js`. The
presentation itself belongs to `presentation/rendering/entities.js`.

## Camera and zoom behaviour

- The mouse wheel zooms towards the pointer instead of the map centre.
- During the smooth zoom interpolation the same world point stays under the
  cursor.
- The interpolation is time-based and therefore less dependent on the frame
  rate.
- The camera is held at the world edges. If the world is smaller than the
  visible area, it is centred.
- The five preset buttons and the keys 1–5 jump to readable example values of
  the matching zoom level.
- The zoom range reaches far enough out to see the whole 160×160 world as
  landscape.

## Drag and drop for cards

The card in the side panel is dragged onto the world map with the left mouse
button held or by touch.

While dragging:
1. The screen position is converted to world coordinates with the current
   camera and zoom level.
2. The placement logic checks the full building area.
3. Terrain, world edges, building overlaps and available resources are checked.
4. A green preview signals a valid site; a red preview shows the refusal
   reason.
5. On release over the map the same check runs again. Only then are resources
   charged and the entity created.

A cancel outside the map changes neither resources nor game state. An invalid
drop site also costs no resources.

The preview is split:
- `systems/cards.js` decides whether the site is valid.
- `presentation/input.js` handles drag, release and touch.
- `presentation/rendering/placement-preview.js` draws the preview footprint.
- `presentation/effects.js` stays responsible for presenting feedback messages.

## Interface

The earlier Tailwind CDN markup was replaced by a standalone responsive
stylesheet: `css/game.css`. The HTML structure and all DOM IDs the game logic
needs live in `index.html`. The dynamic content for resources, cards, events,
statistics and research is produced in `presentation/rendering/ui.js`.

The visible game text stays English. Technical notes and documentation are
English.

## Verification

Automated coverage:
- boundaries and mapping of the five zoom levels.
- all five zoom presets and the ground-study threshold.
- zoom clamping and interpolation.
- camera anchor under the cursor.
- JavaScript syntax, relative module imports, HTML ID contracts and local
  frontend assets.
- building footprints and overlaps.
- complete relative module imports and JavaScript syntax.

The browser check of real operation and visual quality covers slow and fast
mouse wheel, all five zoom levels including ground study, cursor anchoring at
map edges, drag and drop on valid and invalid terrain, cancel outside the map,
and window size changes. A passing syntax or unit test does not replace this
visual check.
