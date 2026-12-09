# Forest Presentation, Audio, UI and Accessibility 1.2.23.1.241–270

**Status: implemented, deepened, wired and checked in the browser (v3.87.1).**

The thirty points form one shared presentation, audio and accessibility layer
over the existing forest model. They change no simulation, no harvest, no
growth and no save schema. Every display reads the same `forestStandAt()` stand
and the same regional profiles that harvest, fauna and Atlas use.

## Architecture

| Module | Task |
| --- | --- |
| `js/world/forest-presentation.js` | 60 regional profiles, 30-point manifest, silhouettes, icons, patterns, instruments, soil and fog types. |
| `js/systems/forest-presentation.js` | Settings normalisation, render tuning, reference scene, filters, legend, guide rows, deterministic sound cues. |
| `js/core/forest-ambience.js` | Procedural WebAudio bed, birds/insects, wood instruments, silence, subtitle events. No audio file. |
| `js/presentation/rendering/terrain.js` | Parallax, silhouettes, colours, fog, light, wetness, deadwood, undergrowth, blossoms, fauna, insects, map icons and symbolic map. |
| `js/presentation/forest-atlas-panel.js` | Field guide, filters, legend, tooltips, settings summary. |
| `js/app/main.js` | Persisted settings, CSS classes, cache invalidation, subtitle live region. |
| `js/core/persistence.js` | Nine forest settings in `DEFAULT_SETTINGS` and `normalizeSettings`. |

All 60 profiles are derived deterministically from `REGIONAL_FOREST_TYPES`,
`render.silhouette`, climate and a stable hash. There is no second forest
generator and no per-frame scan. The reference scene is resampled every 1.8
seconds; render tuning and ambience read only this result.

## Atlas order (v3.87.1)

The sixty regional maps stand in the DOM directly after the live figures and
the ecology pulse; field guide, industry, culture, war, regional chronicle and
fauna follow below. The progressive renderer builds the tree in document order.
At 390×844 the first map therefore appears after 393 ms and all sixty after
863 ms (previously about eight seconds). The mobile test waits for the complete
guide and checks the order.

## Audit 241–270 (as of 3.86.2)

The classification came before the deep pass against the real code, not against
the CHANGELOG or this documentation. "Nominal" means: visibly present, but
without a real effect in the running game.

| Point | Audit before 3.86.0 | Proof after the deep pass |
| --- | --- | --- |
| 241 Canopy parallax | nominal (mass canopy only, three levels only UI) | `forestLayerOffset()` for ground, trunk and roof; Atlas value = render value |
| 242 Silhouettes | real | nine families in the renderer, screenshot forest edge |
| 243 Leaf colours/light | real | regional palette in canopy, ground and light |
| 244 Autumn staggering | nominal (tree jitter only) | `forestPhenologyAt()` shifts regionally; Atlas shows the same days |
| 245 Snow/bare canopy | nominal (UI) | regional snow retention and bare share in the raster |
| 246 Ground drifts | real | eight drifts per regional profile |
| 247 Light shafts | real | two shafts, solar vector, fog density |
| 248 Fog/visibility | real | nine fog types, performance gate measures 514 → 0 |
| 249 Rain/wetness | real | wet surface, puddles, droplets |
| 250 Wind stiffness | real | per-species amplitude and frequency |
| 251 Deadwood/root plates | real | windthrow and old growth on the ground |
| 252 Undergrowth | real | fern/grass/shrub weights per type |
| 253 Blossom/fruit | nominal (UI) | `drawBlossoms`/`drawMast` read the phenology windows |
| 254 Animals/birds | real | regional fauna + canopy birds |
| 255 Insects/butterflies | real | cloud and close pass from regional density |
| 256 Regional sound beds | real | procedural WebAudio beds |
| 257 Wood instruments | real | timbre, mode, motif and tempo per family |
| 258 Silence | real | old-growth silence and cue history |
| 259 Map icons | nominal (invisible in the forest tone) | dark backing, light glyph, pattern; screenshot 390×844 |
| 260 Legend | real | 23 ecological entries from the same tables |
| 261 Tooltips | real | species/good chips, touch and keyboard |
| 262 Protection filter | missing (dead branch) | survey classifies `sacredGrove`/`preserve`/`disturbance` |
| 263 Colour-blind patterns | nominal (CSS/legend only) | real family patterns in the map icon |
| 264 Canopy contrast | real | shadow, outline and fog wash separately switchable |
| 265 Forest font size | real | three levels on maps, notes and chips |
| 266 Reduced motion | nominal (not all paths) | insects, birds, fog and leaf moths freeze |
| 267 Subtitles | real | live region, cue history, mute case |
| 268 Performance mode | nominal (flags without measurement) | 2,594 → 2,080 decor passes, 514 → 0 fog, 24 → 0 distant animals |
| 269 Fewer particles | nominal (flag only) | 8 → 2.7 insects, no leaf moths, 34 % rain |
| 270 Symbolic map | real, but flat | contiguous regional area, type/use/hazard icons, 0 canopies |

## Deep pass against the real code (v3.86.2)

The audit of the thirty points against renderer, ambience, Atlas and settings
found five nominal places. They are now real game mechanics of presentation:

- **Phenology instead of a calendar label.** `forestPhenologyAt()` supplies
  blossom, fruit and bare canopies from the regional climate curves.
  `drawBlossoms`, `drawMast` and the bare canopy read this window, no longer
  only the rough season. The Atlas and the map therefore show the same days.
- **Three canopy levels in the image.** `forestLayerOffset()` shifts ground,
  trunk and roof separately. Mass canopy, litter, undergrowth and fog use the
  matching factor; the Atlas value is the value actually drawn.
- **Protection filter with substance.** The survey classifies every sample from
  `sacredGroveTileAt()` and the disturbance matrix. `sacredGrove`, `preserve`
  and `disturbance` are reachable filter values, not dead branches.
- **A map you can read.** Every map icon has a dark backing, a light family
  glyph, a use and hazard mark and, in colour-blind mode, the real pattern. The
  symbolic map draws a contiguous, rounded regional area per sample and the
  same signs; it therefore stays cartographically readable even on a weak
  device.
- **Gates with measurement.** `terrainForestBuildStats` records the completed
  raster run. The desktop reference proves 2,594 decor passes in detail mode
  against 2,080 in performance mode, 514 against 0 fog passes, 24 against 0
  distant animals and 0 canopies in the symbolic map. Reduced motion stops
  insects, birds, fog and leaf moths.
- **Contrast.** The Atlas season heading uses dark ink on the light parchment;
  the map glyphs stand out against the forest tone.

## Forest lore extension (v3.85.1)

The thirty points were complete, but much of their depth was only passively
visible. The extension makes the same profile data readable, audible and
comparable in the Atlas — without a second generator, without a save field and
without a simulation change.

- **Dated annual course.** Each of the 60 types carries four seasons with leaf
  flush, canopy closure, blossom, fruit, autumn colour, leaf fall, first snow
  and deep winter. The days come from the same climate curves as `season.js`,
  shifted by the regional type hash. The Atlas marks the current season and
  shows blossom, fruit, snow and bare share.
- **Canopy depth.** The profile supplies undergrowth, trunk and canopy-roof
  level with their own parallax factor, opacity and tint. The roof level is
  exactly the factor that the landscape canopy uses in the renderer.
- **Field traits.** Three regional traits per type (growth form, soil, climate
  signature) stand on every Atlas map and make a stand recognisable even
  without colour.
- **Audible forest lore.** Eight real cue types — bird, insects, instrument,
  weather, droplets, crackle, snow silence and silence — can be played in the
  Atlas by tap or keyboard. The printed line is exactly the cue that the
  ambience receives; it therefore works even with the sound muted. The last
  eight cues stay visible in a history.
- **Deeper music.** Each family has a wood key (Dorian, Ionian, Lydian,
  Mixolydian, Aeolian, Phrygian or pentatonic), a stable three-note motif and
  its own tempo. The synthesiser also creates droplets, a creaking trunk and a
  snow silence.
- **Legend as filter.** A tap on a family sign filters the Atlas to that
  family; a second tap lifts the filter. `aria-pressed` makes the state visible
  to assistive technology, and the legend cannot drift from the filter bar.
- **Accessibility.** Cue row and filter counter are polite live regions; cue
  buttons are 44 px high on coarse pointers; annual course and canopy depth
  wrap into two columns without horizontal overflow.

## The thirty points

### Presentation

1. **Canopy-roof parallax (241).** Each type carries a parallax factor from
   silhouette and canopy depth. The mass canopy shifts against trunk and
   ground; in near LOD a fraction remains.
2. **Tree silhouettes (242).** Nine families (Spire, Dome, Emergent, Umbrella,
   Baobab, Stilt, Bamboo, Column, Scrub) determine canopy aspect, asymmetry and
   tiers; the type hash varies them a second time.
3. **Regional leaf colours and light moods (243).** Summer, autumn and spring
   tints as well as light colour flow into canopy, ground and light shafts.
4. **Autumn leaves (244).** Regional and per-species shift of the colour
   change; neighbouring stands do not colour on the same day.
5. **Snow loads and bare canopies (245).** Regional snow retention and bare
   share; conifers hold more, mangrove and palm almost nothing.
6. **Ground textures (246).** Eight drifts: conifer litter, leaf litter, deep
   litter, moss, mudflat, marsh, sand and volcanic ash, each with its own marks.
7. **Light shafts (247).** Two overlapping shafts per canopy gap, along the
   solar vector and damped by the regional fog density.
8. **Fog types and visibility (248).** Nine fog behaviours from coastal veil to
   ash fall; visibility affects fog, light and readability.
9. **Rain, dripping water and wet surfaces (249).** Wet ground, puddles, leaf
   sheen and drip lines, tied to the real weather.
10. **Wind and stiffness (250).** Per-species stiffness table for amplitude and
    frequency; weather multiplies, direction stays the same.
11. **Deadwood, root plates and trunks (251).** Lying trunks, standing deadwood,
    stumps and windthrow root plates from the regional values.
12. **Undergrowth (252).** Fern, grass and shrub weights are added to the
    existing undergrowth values; a bounded motif per tile.
13. **Blossoms and fruits (253).** Regional blossom in spring, real fruits and
    cones in autumn, with bounded density.
14. **Animals and birds (254).** Regional fauna from the simulated stand, plus
    two to three canopy bird silhouettes in the distance.
15. **Insect clouds and butterflies (255).** Bounded cloud over sunny gaps, bees
    in nectar forests, butterflies in blossom forests.

### Audio

16. **Regional forest sounds (256).** Filtered noise per region, birds and
    insects from the fauna list, weather modulates the bed.
17. **Instruments from regional woods (257).** Three instruments per type (oak
    harp, beech flute, ash fiddle and so on) with timbre, brightness, decay and
    overtones; deterministic motif.
18. **Silence in the old forest (258).** Old wood lowers the bed, makes calls
    rare and stretches the motif; silence is an audible stylistic device.
19. **Subtitles (267).** Every bird, insect, instrument or weather cue writes a
    line into a polite live region above the map. Works with the sound off too.

### Map and Atlas

20. **Map icons (259).** Type, use and hazard as bounded symbols per sampled
    forest tile, in the cached detail raster.
21. **Ecological legend (260).** Nine families, three uses, four hazards plus
    protection and disturbance symbols, generated from the same tables.
22. **Tooltips (261).** Species chips name Latin name, form, wood and
    undergrowth role; good chips name category, use and season.
23. **Filters (262).** Three independent groups (family, resource, protection)
    combine; reset shows all 60 types.

### Accessibility and performance

24. **Colour-blind-safe coding (263).** Eight patterns (chevron, dots, diamond,
    rays, waves, cross, bars, rings) on legend, map and filter chip; name and
    glyph always stay visible.
25. **Contrast mode (264).** Brighter canopy roof, dark outline of the mass
    canopy, less fog and light veil; independent of the UI contrast.
26. **Font size (265).** Three levels (Normal, Large, Very large) scale Atlas
    maps, notes, chips and guide without changing the map.
27. **Reduced motion (266).** The existing `reduceMotion` setting lowers sway to
    18 %, stops light pulses and insect movement and suppresses falling leaves.
28. **Performance mode (268).** Halves canopy movement, draws one light shaft,
    skips the insect cloud and simplifies distant details.
29. **Reduced particles (269).** Rain and snow at 60 %, falling leaves and
    insect specks omitted; wetness and snow cover stay readable.
30. **Alternative map view (270).** Flat regional canopy area with type, use and
    hazard icon instead of individual trees, undergrowth, fauna, fog and light
    shafts. Same tile colours, same click targets.

## Persisted settings

`forestAmbience`, `forestAmbienceVolume`, `forestSubtitles`, `forestColorblind`,
`forestCanopyContrast`, `forestFontScale`, `forestPerformance`,
`forestReducedParticles` and `forestMapView` sit next to the existing interface
settings. They are normalised, survive save/load and never change the simulation
result. `reduceMotion` stays the shared setting for interface and forest.

## Verification

- `node --test tests/systems/forest-presentation.test.js` — 11 tests: profiles,
  guide, filters, legend, deterministic cues, protection status, settings
  normalisation, four seasons with dated days, canopy depth, field traits, keys/
  motifs and all eight cue previews.
- `npm run test:forest-presentation-ui` — real Chromium player path: starts a
  realm, opens the Atlas, checks 60 maps, 30 guide points, 18 filters, filter
  effect, four seasons, three canopy levels, eight cues, 60 map auditions, the
  real instrument preview with cue history, the legend filter, all settings, the
  combined colour-blind/contrast display, font enlargement, cache rebuild,
  symbolic map, ambience status and the subtitle live region.
- `npm run test:forest-presentation-mobile` — real touch player path at
  390×844 and 768×1024: founding, Atlas, all 30 guide points, each of the 18
  filters and the reset, 23 legend entries, tree and good tooltip by tap, four
  seasons, three canopy levels, eight cue targets with 44-px check and real
  touch audition, all nine forest settings plus reduced motion, subtitle cue,
  symbolic map, save/reload/continue as well as overflow and overlap checks.
  The same journey runs against both live hosts.
- `npm test` and the deterministic 25-year campaign are the release gate; the
  60-year soak stays nightly.

## Limits

The ambience starts only after a player interaction, because browsers block
audio otherwise. On devices without WebAudio the Atlas stays fully usable;
subtitles and guide work without sound. The symbolic map is a deliberately flat
view and not a replacement for the detail Atlas.
