# World Content, Exploration and Visible Discoveries (Prompt 7)

This layer fills the infinite frontier with varied regional landscapes, rare
natural wonders, human traces, grounded settlements and persistent exploration.
It was added on save schema 19: old saves load with an empty exploration
ledger, the frontier chunk bitsets stay the single authority for explored
ground, and the legacy heartland keeps its exact terrain bake and pixel lock.
Save schema 20 keeps the exploration ledger as the single owner of expedition
state: the former top-level `expeditions` block now lives in
`state.exploration.royal` (migration 19), and the Explore panel can send royal
parties to known, unresolved frontier atlas sites.

## 1. Regional landscape variety

`js/world/world-content-data.js` defines 29 landscape variants:
old broadleaf forests, ancient conifer forests, light mixed woodlands, dense
primeval jungles, montane forests, alpine meadows, subalpine zones, high
plateaus, jagged mountains, rolling hill country, river valleys, lake
districts, moorlands, mangroves, salt marshes, dune fields, desert oases,
rocky deserts, steppes, savannas, tundras, ice fields, volcanic fields,
geothermal regions, island worlds, fjords, cliff coasts, tropical coasts and
fertile floodplains.

Each variant carries the base biomes, climate and height/moisture/temperature
ranges it can occupy, a palette tint, ecological ratings (soil, water, timber,
forage, game, hazard) and a short trait line. `landscapeVarietyAt` chooses the
variant on a jittered-cell Voronoi field (`LANDSCAPE_CELL_TILES = 26`) so
neighbouring tiles share one regional identity instead of per-pixel noise.

Selection runs in three steps and gives the same answer for a cell in any
query order:

1. **Candidate pool.** Every cell is read through five probes (its jittered
   centre and four inner corners). A variant enters the pool when it fits at
   least one land probe. The catalogue window stays each variant's core rule; a
   small tolerant table (`TOLERANT_CLIMATES`, `TOLERANT_WHERE`,
   `TOLERANT_BIOMES`) lets upland, moor, brackish, dune, coastal-meadow and
   lake pockets appear in a temperate inland world without loosening the
   biome, river, lake, cold or geothermal signals. Pool weight is the variant
   weight times the probes it fits, tilted toward variants that fit only one or
   two probes (a local pocket), with a small `POCKET_TILT` for the lake-shore
   and salt-marsh signals.
2. **Preference.** A weighted draw discounts each candidate by how many of the
   eight cells around it lead with the same label (1.6 per neighbour) and gives
   the cell's region landscape roll a 2.6x boost, so generalists thin out and
   pockets win the ground where they occur.
3. **Anti-repeat.** A cell keeps its preference unless a higher-priority cell
   among its eight neighbours already holds the same landscape; it then takes
   its heaviest free candidate, preferring a different landscape group.
   Priority comes from a fixed repeating 2x2 tile of the four parity classes
   (even-even yields to all three, even-odd yields to odd-even and odd-odd,
   odd-even yields to odd-odd, odd-odd takes its preference as is). Every
   touching pair has a different parity, so the rule is acyclic and
   deterministic, and two adjacent cells never share a landscape unless a
   cramped cell has no free candidate at all. Because the tile repeats, a cold
   cell resolves at most seventeen cells within three cells of it, four deep,
   instead of walking the map.

A 64-tile charted region has one **headline** landscape, built from five
weighted probes (heart 4, four edge middles 2) and resolved across touching
regions with the same priority tile, so touching regions rarely share a
headline (the only ties are cramped regions with no free candidate). Cells
inside a region boost the region's five-probe roll, so a region usually reads
as its headline on the map; the region card names that headline, while the
ground right at the region heart (where TRAVEL TO REGION lands) is the
landscape cell there, which can be a coast, river bend or lake pocket with its
own label. The cell rule reads only probe pools and that roll, never a
resolved headline.

The chunk bake stays bounded: `createLandscapeCellGrid` plans the centres of
the cells around a chunk and leaves their choices unresolved, and
`landscapeIndexFromCellGrid` resolves each cell the first time the sliced bake
loop asks for it. A cold chunk therefore resolves a few cells per slice instead
of one blocking grid call, and a single cell lookup never walks more than
seventeen cells within three cells of it, four deep. The live player proof
pins the real low-end budget on both hosts: its exploration window stayed
inside the 55 ms p95 / 50 long-task limit with the landscape bake running.
In the shipped seed 204 temperate inland world the player proof sweep (explored
ground after a wide keyboard sweep) meets 16 of the 29 authored labels, with no
contiguous run longer than two cells and one same-label neighbour pair, and ten
different headlines across the entered land regions.
`tests/world/world-content.test.js` pins the band at 15 or more labels, a
longest run of at most two cells and eight or more region headlines, and checks
that query order never changes a cell and that touching regions rarely share a
headline (only a cramped region with no free candidate can repeat a neighbour).
Sites, routes, names, cultures and kingdoms come from their own hashes and stay
byte-identical to 3.131.0, so existing saves keep every placed site; only the
landscape label, headline and tint refresh (section 9).

`js/world/chunk-store.js` mixes a smoothed 44% wash of the four nearest grid
samples into the frontier bake only, so neighbouring landscapes of the same
base biome still read as different ground at region zoom; legacy samples and
open water store 0 and stay pixel-identical. The 29 palette tints are spread
across the hue and value range (deep forest and pine greens, pale mixed
woodland, fresh rolling hills, blue-grey cliff coasts, slate subalpine, warm
sand dunefields, dry steppe and savanna golds, ice blue, basalt, lake and
fjord blues) so a temperate inland world already shows clearly different
ground between its dune, hill, mixed-woodland and cliff regions. The player
proof compares the clean-ground colour of its four landscape stills and
requires every pair to differ by at least 15 RGB units, and it travels to
four regions whose card headlines differ, whose landing ground at the region
heart differs too, and whose ground tints sit at least 45 RGB units apart (a
looser spread is accepted when fewer than three regions qualify).
`tests/world/world-content.test.js` observes all 29 variants across the
shipped climates.

## 2. Rare places and natural wonders

`NATURAL_WONDERS` defines 16 wonders with their own terrain rules, lore, reward
and permanent unlock: great waterfall, monumental massif, wondrous lake, vast
cave system, primordial grove, hidden valley, natural stone arch, rare crystal
formation, hot springs, geothermal field, wonder archipelago, ancient volcano
crater, great river delta, mysterious moor, rare resource outcrop and great
wildlife habitat. `generateWorldRegionContent` places up to two wonders per
64 x 64-tile region on dry frontier land after matching the wonder's terrain
rule (river strength, lake basin, elevation, temperature, coast, volcano or
wet ground signal). The rule window for each wonder is wide enough that every
wonder family appears in a 14-climate survey, and the draw is weighted: a
wonder named in `WONDER_LANDSCAPE_AFFINITY` for the region's landscape is three
times as likely and the generic wonders (`WONDER_GENERIC_IDS`) are half as
likely as the rest, so a volcanic field favours its crater, a coast favours its
archipelago and no single wonder dominates a wide sweep.

## 3. Human traces

`HUMAN_TRACES` defines 20 trace types: abandoned village, old castle ruin,
frontier fortress, watchtower, old trading post, forgotten mine, abandoned
quarry, old kingdom ruins, old highway, ruined bridge, pilgrimage site,
monastery, roadside shrine, ancient monument, old graveyard, old battlefield,
old boundary stone, sunken settlement, hidden camp and abandoned harbor. Each
trace carries a risk rating (0-3), a resource reward, an unlock and a story.
Three traces are placed per region on dry land with spacing.

## 4. Settlements and cultures

`SETTLEMENT_TYPES` defines 11 archetypes: small village, trading town,
fortified city, mining settlement, fishing village, harbor city, border
fortress, nomadic community, isolated mountain settlement, religious center and
regional capital. Every settlement stores its ground: terrain, water, local
resources, climate, trade, access, dangers, population range, culture and
economic focus. Placement filters archetypes by the sampled biome, prefers a
rare regional capital on water or rich meadow, and names the settlement, its
culture and its regional kingdom deterministically. Up to two settlements are
placed per region; each region also gets known or unknown route hints linking
its sites.

## 5. Exploration

`js/systems/exploration.js` owns the persistent ledger:

- **Regions** (2 x 2 frontier chunks = 64 x 64 tiles): explored tile count
  recounted from chunk bitsets, `farKnown`, `charted`, `surveyed`, `observed`
  and `scouted` flags, landscape, culture and kingdom metadata.
- **Progress**: explored frontier tiles plus heartland tiles against the 2,400
  tile royal survey bar; the bar repeats as a landmark because the frontier is
  endless, so the snapshot also reports `surveyLandmarks` (completed bars) and
  `tilesToNextLandmark`, and the Explore deck names the landmark the player is
  working toward; region, wonder, trace, settlement, route, kingdom and
  unlock counters.
- **Expeditions**: charting expedition (18 gold, 10 food), scout patrol
  (10 gold, 14 food) and observation watch (8 gold, 6 food). Parties travel
  one day per tick, up to four may be away, and arrival reveals ground,
  charts sites, opens routes and writes a report.
- **Staff**: Court Cartographer (20 gold) extends charting radius by four
  tiles and speeds charting travel by 25%; Frontier Scout (12 gold, 8 food)
  extends scout patrols and observation watches.
- **Reports, records and maps**: bounded reports (24), geographic records for
  regions, discoveries and kingdoms, known and unknown route lists, and a
  permanent unlock list.
- **Site actions**: study a wonder (12 gold), explore a trace (6 gold, 8 food)
  or contact a settlement (10 gold). Each resolves once, pays its reward,
  records insight, unlocks a named benefit, opens routes and writes a report.

Discovery sync is bounded: each pass recounts changed chunks and charts at most
a small budget of region rosters, so a long pan never triggers a multi-region
survey in one frame. Ground discovery is a separate bounded pass
(`GROUND_SITE_CHECK_BUDGET`, 8 regions per tick): only regions whose explored
tile count grew since their last check are visited, so a queued survey can
never starve it and a walking player sees each site under their feet revealed
on the next day tick. The daily tick calls `updateExploration()`; the annual
maintenance calls `updateExplorationAnnual()`, which pays bounded scholars'
fees for studied wonders and waystation trade along known routes.

## 6. Fog of war

`KNOWLEDGE_TIERS` defines six persistent tiers: unknown, far-known, once seen,
currently visible, long observed and scouted. `explorationFogTierAt` reads the
frontier chunk bitsets and the exploration ledger, never the render chunk
cache, so explored ground never returns to fog when a chunk is evicted or the
save is reloaded. `chunkFog` in `js/world/chunk-store.js` uses the tier colours:
opaque dark for unknown, a heavy veil for far-known, veils for observed and
scouted, and clear for explored tiles. Restoring a save forces one recount of
the restored frontier chunks.

## 7. Discoveries with consequences

Walking onto a site's tile reveals it even before its region is charted: the
site becomes known, writes a report with its lore, records the kingdom of a
settlement and announces `DISCOVERED · <NAME>` on the event log. A site that is
still hidden when its region roster is charted is revealed by that chart
(explored ground, a full survey of 1,024+ tiles or a region-wide scout)
instead. Wonders, traces and settlements grant real resources, permanent
unlocks, kingdom and culture records, known trade routes and insight. Contacting a
settlement opens its routes and adds an alliance envoy unlock. The annual pass
turns studied wonders into gold and known routes into food. Every effect is
recorded in reports and the geographic record; nothing is a decorative counter.

## 8. Visual presentation

Known sites draw as map markers through
`js/presentation/rendering/world-content-render.js`. Every one of the 47 site
types has its own pictogram (waterfall, massif, cave, flag, tower, mine, sail,
crown and so on), and the three families differ by colour: gold for wonders,
cool stone grey for human traces and warm cream for settlements. Markers draw
at every zoom a player uses, in three bands measured in canvas pixels per tile
(`48 * zoom`):

- **Close** (`cellPx >= 24`, zoom presets 3-5): the full pictogram of the site
  type inside a ring, with the resolved ring of earlier releases.
- **Landscape** (`12 <= cellPx < 24`, preset 2): a round kind badge in the
  family colour with a dark outline and a dark kind mark: a diamond for a
  wonder, a ring for a trace, a square for a settlement.
- **Overview** (`cellPx < 12`, preset 1): a small kind pip in the family
  colour with a dark outline and the same inner kind mark, sized in CSS pixels
  so it stays legible on a DPR 2 phone.

A dark outer ring marks a resolved site in every band; an unresolved site wears
a cream ring. Marker opacity follows the real fog tier of the site tile
(`visible` 1.0 down to `farKnown` 0.62), tiles that are still unknown draw
nothing, and the legacy heartland keeps no markers. Site names sit in dark
name plates beside the nearest markers in every band (up to 5 close, 3 at
landscape zoom, 4 at overview) and step aside while the map pans.

The painter and the summary share one layout pass,
`worldContentMarkerLayout(zoom, cam, canvas)`: it fixes each marker's ink
position and ring radius, measures each label with the same font string the
painter uses, and places plates nearest-first. A plate is accepted only when it
lies whole inside the canvas, clear of every opaque UI plate over the map
(zoom toolbar, world-map inset, atlas plaque and legend, map-layer legend,
placement status, hint box, event notice and dialogs) and clear of the plates
already placed; it tries the right side, the left side, above and below, and
is clamped inward near an edge instead of being clipped, and a plate that
slides over its own marker is rejected. Markers wholly inside the canvas and
not under an overlay plate are counted as on screen; markers that leave the
canvas or sit under an overlay are still painted where visible but are never
counted as drawn, labelled or named.

`worldContentMarkerSummary(zoom, cam, canvas)` reads that same layout and
reports the band, the painted, on-screen, covered and off-screen counts, the
kinds and resolved split of the counted markers, the label names, the label
plate boxes, the overlay rectangles it read and one row per marker
(`onScreen`, `covered`, `visible`, `label`, `px`, `py`, `radius`). The player
proof asserts on this summary: only on-screen, uncovered markers are counted;
every label plate of the overview, landscape, close, returned-site and
reloaded-site stills lies inside the viewport and clear of the overlays; the
overview still is captured with no event card or dialog over the map; the
returned and reloaded stills (09 and 10) show the resolved site's marker, label
and resolved ring whole inside the map canvas, confirmed by a canvas pixel probe
on that exact marker. Still 09 is framed in the proof driver through the real
GO button and zoom preset 3; still 10 opens at the saved site view after import
and is framed again through GO and preset 3 only when that view does not
already hold the resolved site whole inside the canvas with its label. Before
zooming, the driver reads the camera back and confirms the GO landing centred
on the site, and it drains the queued realm notices until the stage reports no
card over the map before it asserts the overview overlay state or captures a
still. Before the overview still the driver
steps the real pan keys until the busiest cluster of known sites sits
mid-canvas, so still 01 always centres a real cluster of wonders, traces and
settlements. The proof also compares a clean-ground colour signature across
the four landscape stills.

The Explore deck section (`js/presentation/exploration-panel.js`, styles in
`css/exploration.css`) sits directly under the Royal expeditions intro and
summary: progress bar, six-tier legend, marker key, staff, nearby targets,
active expeditions, charted region cards with site actions, routes, reports,
records and unlocks. Resolved counters read `2 of 26 known` so the studied
count is never confused with the number of wonders the intro names. All
actions use visible buttons in the command deck
(`js/presentation/management-ui.js`).

## 9. Persistence and compatibility

`state.exploration` was added as an optional, additive block in the schema-19
save; schema 20 adds its `royal` block (the merged royal survey ledger, see
[EXPEDITIONS.md](EXPEDITIONS.md)) and migration 19 folds a legacy top-level
`expeditions` block into it. Serialize, normalize, restore and validation live
in `js/systems/exploration.js` and `js/systems/expeditions.js` and are wired
through `js/core/save-runtime.js` and `js/core/save-validation.js`.
Malformed, oversized or unsupported ledgers are rejected before restore; valid
ledgers are capped at 512 regions and 768 sites (`MAX_REGIONS`, `MAX_SITES` in
`js/systems/exploration.js`) and sanitised on load. A charter expedition to a
region past the cap is refused with reason `atlas-full` and creates no record. Older saves without the field open
with an empty ledger that recounts on the next pass. A save charted under an
older landscape rule keeps its sites, routes, names, cultures and progress:
`restoreExplorationState` refreshes only the derived `landscapeId`,
`landscapeLabel` and `ecologyTrait` of charted regions, so an old card shows
the same headline as the map.

## Tests

- `tests/world/world-content.test.js`: catalogue counts and fields, all 29
  landscapes across climates, deterministic coherent selection, legacy and
  water exclusion, deterministic dry-site region content, site families,
  wonder reachability and weighted share across 14 climates, route hints and
  region key alignment, the seed 204 temperate inland sweep (15+ labels, no
  run longer than two cells, lake and wetland pockets present), order
  independence, the touching-region headline repeat rate, the marker summary at
  overview, landscape and close zoom, and the shared marker layout: on-screen
  and overlay-covered counts, label plates kept whole inside the canvas and
  clear of overlays, edge labels flipping left, off-screen sites never counted
  or labelled, and labels stepping aside while panning.
- `tests/systems/exploration.test.js`: frontier sync, progress, all six fog
  tiers, unload-safe restore, malformed save rejection, staff, expedition
  costs/timing/reveals, once-only site payouts and unlocks, ground discovery of
  a hidden site, snapshot shape, bounded sync budget and annual rewards.
- `tests/browser/p7-world-content-proof.mjs`: player-visible proof on both
  hosts (wide keyboard sweep after dismissing the event card, landscape variety
  over explored cells, overview and landscape marker summaries that count only
  on-screen uncovered markers with plates clear of overlays and canvas pixels
  probed on a visible marker, Explore deck, STUDY/EXPLORE/CONTACT and GO
  travel, per-row resolution stills that must differ from each other, the
  Great Waterfall frontier-hamlet capture, landscape comparison shots whose
  ground colours must differ, on-screen containment and pixel probes for the
  returned-site still 09 and the reloaded-site still 10, staff, all three
  expeditions, six fog tiers, chunk unload, save export, reload and import)
  with low-end budget checks.
